package seatapp.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** この投稿用に起動した1プロセスのイベントだけを読む。ログや他の会話は参照しない。 */
final class InstagramCodex {
    private static final ObjectMapper JSON = new ObjectMapper().enable(
            DeserializationFeature.FAIL_ON_READING_DUP_TREE_KEY, DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final Set<String> ENV = Set.of("PATH", "HOME", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
            "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "APPDATA", "LOCALAPPDATA", "CODEX_HOME",
            "LANG", "LC_ALL", "TEMP", "TMP", "TMPDIR");
    private static final String BINARY = File.separatorChar == '\\' ? "codex.exe" : "codex";

    @FunctionalInterface
    interface Launcher { Process start(ProcessBuilder builder) throws IOException; }

    private final EventBus events;
    private final Launcher launcher;
    private final Duration timeout;

    InstagramCodex(EventBus events) {
        this(events, InstagramCodex::start, Duration.ofMinutes(3));
    }

    InstagramCodex(EventBus events, Launcher launcher, Duration timeout) {
        this.events = events;
        this.launcher = launcher;
        this.timeout = timeout;
    }

    // サーバーのカレントディレクトリや相対パスから同名ファイルを実行しない。
    private static Process start(ProcessBuilder builder) throws IOException {
        String path = System.getenv("PATH"); // Windowsでは実際の変数名がPathでも取得する。
        if (path == null) throw new IOException();
        for (String entry : path.split(File.pathSeparator)) {
            Path binary = Path.of(entry).resolve(BINARY);
            if (binary.isAbsolute() && Files.isRegularFile(binary) && Files.isExecutable(binary)) {
                builder.command().set(0, binary.toString());
                return builder.start();
            }
        }
        throw new IOException();
    }

    String choose(String avatar, Long seatId, String prompt, String schema) throws IOException {
        return request(avatar, seatId, prompt, schema, null);
    }

    String describe(String avatar, Long seatId, String prompt, String schema, byte[] jpeg) throws IOException {
        if (jpeg == null || jpeg.length == 0) throw new IOException();
        return request(avatar, seatId, prompt, schema, jpeg);
    }

    private String request(String avatar, Long seatId, String prompt, String schema, byte[] jpeg) throws IOException {
        Path base = Files.createTempDirectory("seat-ig-");
        Path work = base.resolve("work"), format = base.resolve("schema.json");
        Path photo = base.resolve("photo.jpg");
        try {
            Files.createDirectory(work);
            Files.writeString(format, schema);
            var builder = new ProcessBuilder(BINARY, "exec", "--json", "--ephemeral", "--skip-git-repo-check",
                    "--ignore-user-config", "--model", "gpt-6.3-astra", "-c", "model_reasoning_effort=\"medium\"",
                    "--sandbox", "read-only", "--output-schema", format.toString(),
                    "--disable", "shell_tool", "--disable", "shell_snapshot", "--disable", "apps",
                    "--disable", "plugins", "--disable", "hooks", "--disable", "multi_agent",
                    "--disable", "view_image", "--disable", "image_generation",
                    "-c", "web_search='disabled'", "-c", "mcp_servers={}", "-")
                    .directory(work.toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
            // 画像付き原稿のときだけ、今回の写真1枚を添付する。
            if (jpeg != null) {
                Files.write(photo, jpeg);
                var args = builder.command();
                int index = args.indexOf("--output-schema");
                args.add(index, "--image");
                args.add(index + 1, photo.toString());
            }
            // CLI自身の保存済みログインを使う。サーバーの鍵・DB設定・Instagramの認証情報は継承しない。
            builder.environment().keySet().removeIf(key -> !ENV.contains(key.toUpperCase(Locale.ROOT)));
            // 席番号は吹き出しの宛先にだけ使い、CLIには渡さない。
            return run(launcher.start(builder), prompt, () -> {
                if (seatId == null) events.social(avatar, "CODEX_ANALYZING");
                else events.social(avatar, "CODEX_ANALYZING", null, seatId);
            });
        } finally {
            Files.deleteIfExists(photo);
            Files.deleteIfExists(format);
            Files.deleteIfExists(work);
            Files.deleteIfExists(base);
        }
    }

    // 標準入力への書き込み・JSONLの読み取り・終了待ちを合わせて時間制限する。
    private String run(Process process, String prompt, Runnable onStart) throws IOException {
        var job = new FutureTask<>(() -> {
            try (var stdin = process.getOutputStream()) {
                stdin.write(prompt.getBytes(StandardCharsets.UTF_8));
            }
            String message;
            try (var out = new BufferedInputStream(process.getInputStream())) {
                message = readEvents(out, onStart);
            }
            if (process.waitFor() != 0) throw new IOException();
            return message;
        });
        try {
            Thread.ofPlatform().daemon().start(job);
            return job.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException();
        } catch (ExecutionException | TimeoutException e) {
            throw new IOException();
        } finally {
            job.cancel(true);
            if (process.isAlive()) {
                try {
                    process.descendants().forEach(ProcessHandle::destroyForcibly);
                } finally {
                    process.destroyForcibly();
                    try {
                        process.waitFor(1, TimeUnit.SECONDS); // Windowsで作業ディレクトリの解放を待つ。
                    } catch (InterruptedException e) {
                        Thread.currentThread().interrupt();
                    }
                }
            }
        }
    }

    private String readEvents(BufferedInputStream out, Runnable onStart) throws IOException {
        // 改行なしの巨大な出力も含めて合計64 KiBまで。CLIのメッセージ本文は画面に流さない。
        byte[] line = new byte[64 * 1024];
        int size = 0;
        boolean started = false, completed = false;
        String answer = null;
        for (int total = 0; ; total++) {
            int b = out.read();
            if (b != -1 && total >= line.length) throw new IOException();
            if (b != -1 && b != '\n') {
                line[size++] = (byte) b;
                continue;
            }
            if (size > 0) {
                if (completed) throw new IOException();
                var event = JSON.readTree(line, 0, size);
                size = 0;
                String type = event.path("type").asText();
                switch (type) {
                    case "thread.started" -> { if (started) throw new IOException(); }
                    case "turn.started" -> {
                        if (started || Thread.currentThread().isInterrupted()) throw new IOException();
                        started = true;
                        onStart.run();
                    }
                    case "item.started", "item.updated", "item.completed" -> {
                        if (!started) throw new IOException();
                        var item = event.path("item");
                        String kind = item.path("type").asText();
                        boolean message = "agent_message".equals(kind);
                        if (!message && !"reasoning".equals(kind)) throw new IOException();
                        if (message && "item.completed".equals(type)) {
                            if (answer != null || !item.path("text").isTextual()) throw new IOException();
                            answer = item.get("text").textValue();
                        }
                    }
                    case "turn.completed" -> {
                        if (answer == null || answer.isBlank()) throw new IOException();
                        completed = true;
                    }
                    default -> throw new IOException();
                }
            }
            if (b == -1) break;
        }
        if (!completed) throw new IOException();
        return answer;
    }
}
