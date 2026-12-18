package seatapp.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import seatapp.service.InstagramOfficeClient.Worker;

/** Node と独立プロファイルの Edge は撮影中のみ起動。入力は座席と分身、出力はJPEGのみ。 */
@Component
@ConditionalOnProperty(name = "seat.instagram.worker-only", havingValue = "true")
class InstagramCamera {
    private static final int MAX = 2 * 1024 * 1024;
    static final long LOOKBACK = Duration.ofHours(1).toMillis();
    private static final Set<String> ENV = Set.of("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "LOCALAPPDATA",
            "PROGRAMFILES", "PROGRAMFILES(X86)", "PROGRAMW6432", "TEMP", "TMP", "USERPROFILE", "SEAT_IG_THREE_DIR");
    private static final ObjectMapper JSON = new ObjectMapper();
    static final int MAX_RETAKES = 3;
    private record Frame(Long seatId, String avatar, List<Worker> workers, long fromMs, long nowMs,
                         @JsonInclude(JsonInclude.Include.NON_DEFAULT) int retake) {}
    private final Path node;
    private final Path renderer;

    InstagramCamera(@Value("${SEAT_IG_NODE}") String node, @Value("${SEAT_IG_RENDERER}") String script) {
        this.node = Path.of(node);
        this.renderer = Path.of(script);
        if (!this.node.isAbsolute() || !Files.isRegularFile(this.node) ||
                !renderer.isAbsolute() || !Files.isRegularFile(renderer))
            throw new IllegalArgumentException("撮影プログラムが見つかりません");
    }

    ProcessBuilder command() {
        var pb = new ProcessBuilder(node.toString(), renderer.toString())
                .directory(renderer.getParent().toFile()).redirectError(ProcessBuilder.Redirect.DISCARD);
        pb.environment().keySet().removeIf(key -> !ENV.contains(key.toUpperCase(Locale.ROOT)));
        return pb;
    }

    byte[] capture(Worker actor, List<Worker> workers) throws IOException {
        long now = System.currentTimeMillis();
        return capture(actor, workers, now, now);
    }

    byte[] capture(Worker actor, List<Worker> workers, long fromMs, long nowMs) throws IOException {
        return capture(actor, workers, fromMs, nowMs, 0);
    }

    byte[] capture(Worker actor, List<Worker> workers, long fromMs, long nowMs, int retake) throws IOException {
        byte[] request = frame(actor, workers, fromMs, nowMs, retake);
        return render(command().start(), request, Duration.ofSeconds(85));
    }

    static byte[] frame(Worker actor, List<Worker> workers, long fromMs, long nowMs) throws IOException {
        return frame(actor, workers, fromMs, nowMs, 0);
    }

    static byte[] frame(Worker actor, List<Worker> workers, long fromMs, long nowMs, int retake) throws IOException {
        if (retake < 0 || retake > MAX_RETAKES || actor == null
                || !InstagramOfficeClient.validRoster(workers) || !workers.contains(actor)
                || fromMs < 0 || fromMs > nowMs || nowMs > System.currentTimeMillis()
                || nowMs - fromMs > LOOKBACK) throw new IOException();
        return JSON.writeValueAsBytes(new Frame(actor.seatId(), actor.avatar(), workers, fromMs, nowMs, retake));
    }

    static byte[] render(Process process, byte[] request, Duration timeout) throws IOException {
        var task = new FutureTask<>(() -> {
            try (var out = process.getOutputStream()) { out.write(request); }
            try (var in = process.getInputStream()) {
                byte[] jpeg = in.readNBytes(MAX + 1);
                if (jpeg.length == 0 || jpeg.length > MAX || process.waitFor() != 0) throw new IOException();
                return jpeg;
            }
        });
        try {
            Thread.ofPlatform().daemon().start(task);
            return task.get(timeout.toMillis(), TimeUnit.MILLISECONDS);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException();
        } catch (ExecutionException | TimeoutException e) {
            throw new IOException();
        } finally {
            task.cancel(true);
            if (process.isAlive()) {
                try { process.descendants().forEach(ProcessHandle::destroyForcibly); }
                finally { process.destroyForcibly(); }
            }
        }
    }
}
