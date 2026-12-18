package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.concurrent.atomic.AtomicReference;
import java.util.stream.Stream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.Mockito;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseActions;
import org.springframework.web.client.RestClient;
import seatapp.entity.Account;
import seatapp.service.InstagramService.Post;

/** OpenAIへの接続を使わず、送る項目と受理できる本文を検証する。 */
class InstagramWriterTests {
    private static final String KEY = "mock-key";
    private static final String OPEN = "バーチャルオフィス、どこから見てみたい？";
    private static final String SCENE = "くつろぎ部屋のソファでは、分身がごろんと横になってひと休み。";
    private static final String END = "バーチャルオフィスの日常をもっと見たい方はフォローを。";
    private final ObjectMapper json = new ObjectMapper();
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final InstagramWriter writer = new InstagramWriter(KEY, "test-model", () -> builder);

    @AfterEach
    void verify() { server.verify(); }

    private ResponseActions expect() {
        return server.expect(requestTo("https://api.openai.com/v1/responses"))
                .andExpect(method(HttpMethod.POST)).andExpect(header("Authorization", "Bearer " + KEY));
    }

    private String response(String scene) throws Exception {
        String output = json.writeValueAsString(Map.of("opening", OPEN, "scene", scene, "ending", END));
        return json.writeValueAsString(Map.of("status", "completed", "output", List.of(Map.of("type", "reasoning"),
                Map.of("type", "message", "role", "assistant", "status", "completed",
                        "content", List.of(Map.of("type", "output_text", "text", output))))));
    }

    private Post sample(long at, long elapsed, long reach, Long follows, String caption) {
        return new Post("private-media-id", caption, "private-actor", at, at + elapsed, reach,
                null, null, null, null, follows, null, 7654321L, 9876543L);
    }

    @Test
    void 設定不足や不明なキャラや不正な運用日は通信しない() {
        assertThat(new InstagramWriter("", "model", () -> builder).isReady()).isFalse();
        var incomplete = new InstagramWriter(KEY, "", () -> builder);
        assertThat(incomplete.isReady()).isFalse();
        assertThatThrownBy(() -> incomplete.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class);
        assertThat(writer.isReady()).isTrue();
        assertThat(writer.usesOpenAI()).isTrue();
        assertThatThrownBy(() -> writer.write("本人の氏名", 1, List.of())).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> writer.write("ren", 0, List.of())).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void 設定がどちらもなければ外部AIを使わず七日分の文を重複なく作る() {
        var local = new InstagramWriter("", "", () -> { throw new AssertionError("通信不要"); });
        assertThat(local.isReady()).isTrue();
        assertThat(local.usesOpenAI()).isFalse();
        var history = new ArrayList<Post>();
        var scenes = new HashSet<String>();
        var openings = new HashSet<String>();
        var endings = new HashSet<String>();
        for (String avatar : List.of("nukumo", "komugi", "shizuku", "momone", "ren", "nukumo", "komugi")) {
            int day = history.size() + 1;
            String caption = local.write(avatar, day, history);
            assertThat(caption).contains("私の目線でバーチャルオフィス", "フォロー").doesNotContain("https", "@");
            var lines = caption.lines().filter(line -> !line.isBlank()).toList();
            openings.add(lines.get(0));
            scenes.add(lines.get(2));
            endings.add(lines.get(3));
            history.add(sample(day, 24, day * 200L, day * 2L, caption));
        }
        assertThat(openings).hasSize(7);
        assertThat(scenes).hasSize(7);
        assertThat(endings).hasSize(7);
    }

    @Test
    void ローカルでも担当キャラと直近のリーチとフォロー率から内容を変える() {
        var local = new InstagramWriter("", "", () -> builder);
        var baseline = sample(1, 24, 700, 8L, "前の投稿");
        var lowReach = List.of(baseline, sample(2, 24, 300, null, "社外秘"));
        var lowFollow = List.of(baseline, sample(2, 24, 900, 1L, "社外秘"));
        assertThat(local.write("momone", 3, lowReach)).contains("？\n\nももねです。").doesNotContain("社外秘");
        assertThat(local.write("ren", 3, lowFollow)).contains("レンです。")
                .containsAnyOf("見比べ", "仕事と休憩", "小さな発見", "景色").doesNotContain("社外秘");
    }

    @Test
    void 投稿原文や識別子は送らず経過時間を揃えた実測値だけで改善する() throws Exception {
        var history = List.of(sample(1, 24, 700, 8L, "社員の氏名"), sample(2, 168, 12345, 612L, "private"),
                sample(3, 25, 300, null, "社外秘 https://example.org"));
        expect().andExpect(request -> {
            var body = json.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
            assertThat(body.path("model").textValue()).isEqualTo("test-model");
            assertThat(body.path("store").asBoolean(true)).isFalse();
            assertThat(body.at("/text/format/type").textValue()).isEqualTo("json_schema");
            assertThat(body.at("/text/format/strict").asBoolean()).isTrue();
            assertThat(body.toString()).doesNotContain(KEY, "社員の氏名", "社外秘", "private", "example.org",
                    "12345", "612", "7654321", "9876543");
            assertThat(body.path("input").asText()).contains("ぬくも", "運用5日目", "300", "未取得", "700", "問い");
        }).andRespond(withSuccess(response(SCENE), MediaType.APPLICATION_JSON));
        assertThat(writer.write("nukumo", 5, history)).contains(OPEN, "ぬくもです。", SCENE, END, "#ぬくも")
                .doesNotContain("集合写真");
    }

    @Test
    void フォロー率が下がったときは結びを改善する() throws Exception {
        var history = List.of(sample(1, 24, 600, 12L, ""), sample(2, 24, 1000, 4L, ""));
        expect().andExpect(request -> {
            var body = json.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
            assertThat(body.path("input").asText()).contains("投稿経由フォロー4", "結び");
        }).andRespond(withSuccess(response(SCENE), MediaType.APPLICATION_JSON));
        assertThat(writer.write("ren", 3, history)).contains("レンです。");
    }

    @Test
    void 直近の投稿の場面は候補から外し宣言外の応答も拒否する() throws Exception {
        var history = List.of(sample(2, 24, 300, 3L, "別の書き出し\n" + SCENE.replace("。", "！")));
        expect().andExpect(request -> {
            var body = json.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
            assertThat(body.toString()).doesNotContain(SCENE);
        }).andRespond(withSuccess(response(SCENE), MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> writer.write("ren", 2, history)).isInstanceOf(IllegalStateException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"社員募集中！", "https://example.org", "企業名や氏名", "contact@example.org", ""})
    void 許可した文以外は投稿しない(String bad) throws Exception {
        expect().andRespond(withSuccess(response(bad), MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> writer.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void 生成中断とAPI失敗は機密情報を含まないエラーにする() throws Exception {
        expect().andRespond(withSuccess(response(SCENE).replace("completed", "incomplete"), MediaType.APPLICATION_JSON));
        expect().andRespond(withServerError().body("private " + KEY));
        for (int i = 0; i < 2; i++) {
            assertThatThrownBy(() -> writer.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class)
                    .hasNoCause().hasMessageNotContaining("private").hasMessageNotContaining(KEY);
        }
    }

    private final EventBus events = Mockito.mock(EventBus.class);
    private final ByteArrayOutputStream stdin = new ByteArrayOutputStream();

    private Process fixture(String lines, int exitCode) throws Exception {
        Process process = Mockito.mock(Process.class);
        Mockito.when(process.getInputStream()).thenReturn(new ByteArrayInputStream(lines.getBytes(StandardCharsets.UTF_8)));
        Mockito.when(process.getOutputStream()).thenReturn(stdin);
        Mockito.when(process.waitFor()).thenReturn(exitCode);
        return process;
    }

    private InstagramWriter cli(InstagramCodex.Launcher launcher, Duration timeout) {
        return new InstagramWriter("", "", () -> { throw new AssertionError("APIに転送しない"); },
                "true", new InstagramCodex(events, launcher, timeout));
    }

    private String events(String scene) throws Exception {
        return replyEvents(Map.of("opening", OPEN, "scene", scene, "ending", END));
    }

    private String replyEvents(Map<String, String> fields) throws Exception {
        var reply = json.writeValueAsString(fields);
        var message = Map.of("type", "item.completed", "item", Map.of("type", "agent_message", "text", reply));
        return """
                {"type":"thread.started","thread_id":"private-thread"}
                {"type":"turn.started"}
                {"type":"item.completed","item":{"type":"reasoning","text":"private"}}
                """ + json.writeValueAsString(message) + "\r\n{\"type\":\"turn.completed\"}";
    }

    private static final String OBSERVATION = "暗い背景の左側に赤い四角が見えます。";
    private static final String BODY = "左にちょこんと浮かぶ赤い四角。いつも見ているバーチャルオフィスも、近づくとまるで一枚の絵みたい。みんなは何に見える？";

    private ByteArrayInputStream photo() throws IOException {
        var image = new BufferedImage(400, 320, BufferedImage.TYPE_INT_RGB);
        for (int x = 32; x < 160; x++)
            for (int y = 96; y < 224; y++) image.setRGB(x, y, 0xff0000);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        return new ByteArrayInputStream(bytes.toByteArray());
    }

    @Test
    void 撮影者が名乗り進捗は執筆を担当した別席へ送る() throws Exception {
        var process = fixture(replyEvents(Map.of("observation", OBSERVATION, "body", BODY)), 0);
        var codex = cli(command -> process, Duration.ofSeconds(3));
        var draft = codex.writeForPhotographer("nukumo", 2, List.of(), new InstagramTeam.Member(9L, "ren"),
                InstagramJpeg.read(photo()));
        assertThat(draft.caption()).startsWith("ぬくもです。").doesNotContain("レンです。");
        assertThat(draft.instruction()).contains("ぬくも").doesNotContain("レン", "9番席");
        Mockito.verify(events).social("ren", "CODEX_ANALYZING", null, 9L);
        Mockito.verifyNoMoreInteractions(events);
    }

    @Test
    void 自動原稿では公開する写真と同じバイトを渡し履歴は集計だけに絞る() throws Exception {
        var jpeg = InstagramJpeg.read(photo());
        var process = fixture(replyEvents(Map.of("observation", OBSERVATION, "body", BODY)), 0);
        var codex = cli(command -> {
            var args = command.command();
            assertThat(args).containsOnlyOnce("--image");
            assertThat(Files.readAllBytes(Path.of(args.get(args.indexOf("--image") + 1)))).isEqualTo(jpeg);
            return process;
        }, Duration.ofSeconds(3));
        var past = sample(1, 24, 42, 2L, "private-history?\n高橋です。");
        var draft = codex.writeFromPhoto("nukumo", 2, List.of(past), 314159L, jpeg);
        assertThat(draft.caption()).isEqualTo("ぬくもです。\n" + BODY + "\n\n#バーチャルオフィス #ぬくも");
        assertThat(draft.observation()).isEqualTo(OBSERVATION);
        assertThat(draft.instruction()).contains("ぬくも", "添付写真").doesNotContain("運用2日目", "リーチ42");
        assertThat(draft.guidance()).contains("運用2日目", "リーチ42", "質問型");
        assertThat(draft.instruction() + draft.guidance()).isEqualTo(stdin.toString(StandardCharsets.UTF_8));
        assertThat(draft.toString()).doesNotContain("private", "高橋", "314159", "7654321", "9876543");
        assertThat(stdin.toString(StandardCharsets.UTF_8)).contains("運用2日目", "リーチ42", "質問型")
                .doesNotContain("private-", "高橋", "314159", "7654321", "9876543", OBSERVATION, BODY);
        Mockito.verify(events).social("nukumo", "CODEX_ANALYZING", null, 314159L);
    }

    @Test
    void 自動原稿では他キャラの本文再利用や席番号の混入を拒否し写真なしで起動しない() throws Exception {
        byte[] jpeg = InstagramJpeg.read(photo());
        var past = sample(1, 24, 1, 0L, "レンです。\n" + BODY + "\n\n#バーチャルオフィス #レン");
        for (String body : List.of(BODY + "！", "12番席から。" + BODY, "席番号は内緒。" + BODY, BODY + " sample.jp")) {
            var process = fixture(replyEvents(Map.of("observation", OBSERVATION, "body", body)), 0);
            var cli = cli(command -> process, Duration.ofSeconds(3));
            assertThatThrownBy(() -> cli.writeFromPhoto("nukumo", 1, List.of(past), 1L, jpeg))
                    .isInstanceOf(IllegalStateException.class);
        }
        var cli = cli(command -> { throw new AssertionError("起動禁止"); }, Duration.ofSeconds(1));
        assertThatThrownBy(() -> cli.writeFromPhoto("nukumo", 1, List.of(), 1L, null)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> cli.writeFromPhoto("nukumo", 1, List.of(), null, jpeg)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> writer.writeFromPhoto("nukumo", 1, List.of(), 1L, jpeg)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void 写真プレビューはJPEG一枚を添付し観察結果を本文から分けてキャラ名とタグを加える() throws Exception {
        var process = fixture(replyEvents(Map.of("observation", OBSERVATION, "body", BODY)), 0);
        var attachment = new AtomicReference<Path>();
        var directory = new AtomicReference<Path>();
        var codex = cli(command -> {
            var args = command.command();
            assertThat(args).containsOnlyOnce("--image", "--model").doesNotContain("-i")
                    .containsSequence("--ignore-user-config", "--model", "gpt-6.3-astra", "-c", "model_reasoning_effort=\"medium\"");
            Path path = Path.of(args.get(args.indexOf("--image") + 1));
            attachment.set(path);
            directory.set(command.directory().toPath().getParent());
            assertThat(Files.readAllBytes(path)).startsWith((byte) 0xff, (byte) 0xd8);
            var image = ImageIO.read(path.toFile());
            assertThat(image.getWidth()).isEqualTo(400);
            assertThat(image.getHeight()).isEqualTo(320);
            assertThat((image.getRGB(96, 160) >> 16) & 255).isGreaterThan(240);
            assertThat((image.getRGB(304, 160) >> 16) & 255).isLessThan(15);
            var schema = json.readTree(Files.readString(Path.of(args.get(args.indexOf("--output-schema") + 1))));
            assertThat(schema.path("additionalProperties").asBoolean(true)).isFalse();
            assertThat(schema.path("properties").size()).isEqualTo(2);
            assertThat(json.treeToValue(schema.path("required"), String[].class))
                    .containsExactlyInAnyOrder("observation", "body");
            for (String key : List.of("observation", "body")) {
                var field = schema.path("properties").path(key);
                assertThat(field.path("type").asText()).isEqualTo("string");
                assertThat(field.has("enum")).isFalse();
            }
            return process;
        }, Duration.ofSeconds(3));
        var draft = codex.previewFromPhoto("nukumo", photo());
        assertThat(draft.observation()).isEqualTo(OBSERVATION);
        assertThat(draft.caption()).isEqualTo("ぬくもです。\n" + BODY + "\n\n#バーチャルオフィス #ぬくも");
        assertThat(stdin.toString(StandardCharsets.UTF_8)).isNotBlank()
                .doesNotContain(OPEN, SCENE, END, OBSERVATION, BODY, "data:image", "/9j/");
        assertThat(attachment.get()).doesNotExist();
        assertThat(directory.get()).doesNotExist();
    }

    @Test
    void 写真プレビューはCLI未設定や未知のキャラや壊れた画像では起動しない() {
        var local = new InstagramWriter("", "", () -> builder);
        var codex = cli(command -> { throw new AssertionError("起動禁止"); }, Duration.ofSeconds(1));
        for (var provider : List.of(local, writer))
            assertThatThrownBy(() -> provider.previewFromPhoto("nukumo", photo())).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> codex.previewFromPhoto("unknown", photo())).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> codex.previewFromPhoto("nukumo", new ByteArrayInputStream(new byte[]{1, 2, 3})))
                .isInstanceOfAny(ApiException.class, IllegalStateException.class);
        Mockito.verifyNoInteractions(events);
    }

    @Test
    void 写真プレビューは余分な項目や欠落や空欄やメンションやリンクやタグを拒否する() throws Exception {
        for (var reply : List.of(
                Map.of("observation", OBSERVATION, "body", BODY, "extra", "x"),
                Map.of("observation", OBSERVATION), Map.of("body", BODY),
                Map.of("observation", "  ", "body", BODY), Map.of("observation", OBSERVATION, "body", " "),
                Map.of("observation", OBSERVATION, "body", BODY + " @example"),
                Map.of("observation", OBSERVATION, "body", BODY + " https://example.org"),
                Map.of("observation", OBSERVATION, "body", BODY + " #追加タグ"))) {
            var process = fixture(replyEvents(reply), 0);
            var codex = cli(command -> process, Duration.ofSeconds(3));
            assertThatThrownBy(() -> codex.previewFromPhoto("nukumo", photo()))
                    .as("応答 %s", reply).isInstanceOf(IllegalStateException.class);
        }
    }

    @Test
    void 写真プレビューはCLI起動失敗でも添付を消す() {
        var attachment = new AtomicReference<Path>();
        var codex = cli(command -> {
            var args = command.command();
            attachment.set(Path.of(args.get(args.indexOf("--image") + 1)));
            assertThat(attachment.get()).isRegularFile();
            throw new IOException("private");
        }, Duration.ofSeconds(1));
        assertThatThrownBy(() -> codex.previewFromPhoto("nukumo", photo()))
                .isInstanceOf(IllegalStateException.class).hasMessageNotContaining("private");
        assertThat(attachment.get()).doesNotExist();
    }

    @Test
    void CLIの不正設定とAPI併用は投稿停止() {
        var codex = new InstagramCodex(events, command -> { throw new AssertionError("起動禁止"); }, Duration.ofSeconds(1));
        for (var invalid : List.of(new InstagramWriter("", "", () -> builder, "1", codex),
                new InstagramWriter("", "model", () -> builder, "true", codex),
                new InstagramWriter(KEY, "", () -> builder, "true", codex),
                new InstagramWriter(KEY, "model", () -> builder, "true", codex))) {
            assertThat(invalid.isReady() || invalid.usesCodex() || invalid.usesOpenAI()).isFalse();
            assertThatThrownBy(() -> invalid.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class);
        }
        assertThat(writer.usesCodex()).isFalse();
        Mockito.verifyNoInteractions(events);
    }

    @Test
    void CLIは匿名の材料だけを標準入力に渡し実際の開始だけを通知する() throws Exception {
        Process process = fixture(events(SCENE), 0);
        var directory = new AtomicReference<Path>();
        var cli = cli(command -> {
            Mockito.verifyNoInteractions(events);
            var args = command.command();
            assertThat(args.getFirst()).isIn("codex", "codex.exe");
            assertThat(args).containsSubsequence("exec", "--json", "--ephemeral", "--skip-git-repo-check",
                    "--ignore-user-config", "--model", "gpt-6.3-astra", "-c", "model_reasoning_effort=\"medium\"",
                    "--sandbox", "read-only", "--output-schema")
                    .containsOnlyOnce("--model")
                    .contains("shell_tool", "apps", "plugins", "hooks", "web_search='disabled'", "mcp_servers={}")
                    .doesNotContain("--trust", "--dangerously-bypass-approvals-and-sandbox", "--cloud", "--remote",
                            "--image", "-i");
            assertThat(args.getLast()).isEqualTo("-");
            assertThat(String.join(" ", args)).doesNotContain(OPEN, "private-actor");
            assertThat(command.redirectError()).isEqualTo(ProcessBuilder.Redirect.DISCARD);
            assertThat(command.environment()).doesNotContainKeys("OPENAI_API_KEY", "CODEX_API_KEY", "SEAT_IG_AI_KEY",
                    "SEAT_IG_TOKEN", "SEAT_DB_PASSWORD", "JAVA_TOOL_OPTIONS");
            Path work = command.directory().toPath();
            directory.set(work.getParent());
            try (var files = Files.list(work)) {
                assertThat(files).isEmpty();
            }
            var schema = json.readTree(Files.readString(Path.of(args.get(args.indexOf("--output-schema") + 1))));
            assertThat(schema.at("/properties/scene/enum").toString()).contains(SCENE);
            assertThat(schema.path("additionalProperties").asBoolean(true)).isFalse();
            return process;
        }, Duration.ofSeconds(3));
        assertThat(cli.isReady() && cli.usesCodex() && !cli.usesOpenAI()).isTrue();
        var history = List.of(sample(1, 24, 700, 8L, "社員の氏名"), sample(2, 168, 12345, 612L, "private"),
                sample(3, 25, 300, 2L, "社外秘 https://example.org"));
        assertThat(cli.write("ren", 4, history)).contains(OPEN, "レンです。", SCENE, END);
        assertThat(stdin.toString(StandardCharsets.UTF_8)).contains("レン", "運用4日目", "300", "700", SCENE)
                .doesNotContain("社員の氏名", "社外秘", "example.org", "private", "12345", "7654321", "9876543");
        Mockito.verify(events).social("ren", "CODEX_ANALYZING");
        Mockito.verifyNoMoreInteractions(events);
        assertThat(directory.get()).doesNotExist();
    }

    @Test
    void 撮影席をCLIに送らず分析開始の吹き出しだけに使う() throws Exception {
        Process process = fixture(events(SCENE), 0);
        var cli = cli(command -> {
            var args = command.command();
            assertThat(String.join(" ", args)).doesNotContain("seatId");
            assertThat(Files.readString(Path.of(args.get(args.indexOf("--output-schema") + 1))))
                    .doesNotContain("314159", "seatId");
            return process;
        }, Duration.ofSeconds(2));
        assertThat(cli.write("ren", 1, List.of(), 314159L)).contains(SCENE);
        assertThat(stdin.toString(StandardCharsets.UTF_8)).doesNotContain("314159", "seatId");
        Mockito.verify(events).social("ren", "CODEX_ANALYZING", null, 314159L);
        Mockito.verifyNoMoreInteractions(events);
    }

    @ParameterizedTest
    @CsvSource({"nukumo,ぬくも,高橋", "komugi,こむぎ,木村", "shizuku,しずく,佐藤", "momone,ももね,田中", "ren,レン,鈴木", "marin,マリン,山本"})
    void 全方式で氏名や席番号を出さず担当キャラだけが一度名乗る(String avatar, String name, String loginName) throws Exception {
        var account = new Account("private-account", "unused", false);
        account.name = loginName;
        account.avatar = avatar;
        long seatId = 314159;
        var history = List.of(sample(1, 24, 42, null, account.name + "です。席番号" + seatId + " " + account.accountId));
        String[] privateValues = { account.name, account.accountId, "席番号", Long.toString(seatId) };
        var local = new InstagramWriter("", "", () -> builder);
        var process = fixture(events(SCENE), 0);
        var codex = cli(c -> process, Duration.ofSeconds(2));
        expect().andExpect(request -> assertThat(((MockClientHttpRequest) request).getBodyAsString(StandardCharsets.UTF_8))
                .doesNotContain(privateValues)).andRespond(withSuccess(response(SCENE), MediaType.APPLICATION_JSON));
        for (var provider : List.of(local, writer, codex)) {
            assertThatThrownBy(() -> provider.write(account.name, 2, history, seatId)).isInstanceOf(IllegalStateException.class);
            String caption = provider.write(account.avatar, 2, history, seatId);
            assertThat(caption).doesNotContain(privateValues).endsWith("#" + name);
            String body = caption.split("\n\n#", 2)[0];
            assertThat(body).containsOnlyOnce(name).containsOnlyOnce(name + "です。");
            assertThat(body.lines().toList().get(2)).startsWith(name + "です。今日は私の目線で");
            if (provider != local) assertThat(caption).startsWith(OPEN + "\n\n" + name + "です。");
        }
        assertThat(stdin.toString(StandardCharsets.UTF_8)).doesNotContain(privateValues);
    }

    @Test
    void CLIの失敗や候補外や想定しないツール実行は通常案に差し替えない() throws Exception {
        String valid = events(SCENE);
        for (String lines : List.of("", "private", "x".repeat(65537), "{\"type\":\"turn.failed\"}",
                valid.replace("turn.completed", "turn.failed"), valid.replace("turn.started", "error"),
                valid.replace("reasoning", "mcp_tool_call"), valid.replace("agent_message", "command_execution"),
                valid + "\n" + valid, events("秘密の原稿"), events(""), valid.substring(0, valid.lastIndexOf('\n')))) {
            var bad = fixture(lines, 0);
            assertThatThrownBy(() -> cli(c -> bad, Duration.ofSeconds(2)).write("nukumo", 1, List.of()))
                    .isInstanceOf(IllegalStateException.class).hasNoCause().hasMessage("投稿案を準備できませんでした");
        }
        var nonzero = fixture(valid, 1);
        assertThatThrownBy(() -> cli(c -> nonzero, Duration.ofSeconds(2)).write("ren", 1, List.of()))
                .isInstanceOf(IllegalStateException.class);
        var used = fixture(valid, 0);
        assertThatThrownBy(() -> cli(c -> used, Duration.ofSeconds(2)).write("ren", 2, List.of(sample(1, 24, 5, 1L, SCENE))))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void CLI起動失敗と時間超過は通知せず一時ファイルとプロセスを片付ける() throws Exception {
        var directory = new AtomicReference<Path>();
        var missing = cli(c -> {
            directory.set(c.directory().toPath().getParent());
            throw new IOException("private");
        }, Duration.ofSeconds(2));
        assertThatThrownBy(() -> missing.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class)
                .hasNoCause().hasMessageNotContaining("private");
        assertThat(directory.get()).doesNotExist();

        var slow = fixture("", 0);
        Mockito.when(slow.getOutputStream()).thenReturn(new ByteArrayOutputStream() {
            @Override public void write(byte[] data) throws IOException {
                try {
                    Thread.sleep(5000);
                } catch (InterruptedException e) {
                    throw new IOException();
                }
            }
        });
        Mockito.when(slow.isAlive()).thenReturn(true);
        Mockito.when(slow.descendants()).thenReturn(Stream.empty());
        var timeout = cli(c -> {
            directory.set(c.directory().toPath().getParent());
            return slow;
        }, Duration.ofMillis(100));
        assertThatThrownBy(() -> timeout.write("ren", 1, List.of())).isInstanceOf(IllegalStateException.class);
        Mockito.verify(slow).destroyForcibly();
        Mockito.verifyNoInteractions(events);
        assertThat(directory.get()).doesNotExist();
    }

    private Post reaction(long at, long elapsed, long reach, Long saves, Long likes, Long follows, String caption) {
        return new Post("private-id", caption, "private-actor", at, at + elapsed, reach,
                saves, null, likes, null, follows, null, 7654321L, 9876543L);
    }

    @Test
    void 投稿ごとの保存率中央値を優先し直近の反応を匿名で伝える() throws Exception {
        var history = List.of(
                reaction(1, 111, 100, 99L, 30L, null, "期間外？"),
                reaction(2, 100, 0, 90L, 70L, null, "分母なし？"),
                reaction(3, 90, 100, 80L, 90L, null, "社外秘？"),
                reaction(4, 110, 100, 12L, 80L, null, "社外秘? 解説"),
                reaction(5, 100, 100, 15L, 1L, null, "社外秘\n疑問文？"),
                reaction(6, 100, 100, 14L, 1L, null, "社外秘"),
                reaction(7, 100, 200, 20L, 50L, null, "社外秘？ 続き"));
        String statement = "画面の中の小さな職場から、今日のひとこま。";
        expect().andExpect(request -> {
            var body = json.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
            assertThat(body.toString()).doesNotContain("private", "社外秘", "7654321", "9876543");
            assertThat(body.path("input").asText()).contains("保存20（対リーチ10.00%）", "いいね50（対リーチ25.00%）",
                    "冒頭は質問型", "保存数÷リーチの中央値", "質問型3件で12.00%", "説明型2件で14.50%");
            var options = body.at("/text/format/schema/properties/opening/enum");
            assertThat(options.toString()).contains(statement).doesNotContain("？");
        }).andRespond(withSuccess(response(SCENE).replace(OPEN, statement), MediaType.APPLICATION_JSON));
        assertThat(writer.write("ren", 8, history)).startsWith(statement);
        var local = new InstagramWriter("", "", () -> builder);
        for (int day = 1; day <= 5; day++)
            assertThat(local.write("ren", day, history).lines().findFirst().orElseThrow()).doesNotContain("？");
    }

    @Test
    void 保存数が不足したらいいね率を使いCLIも同じ候補だけ選べる() throws Exception {
        var history = List.of(
                reaction(1, 100, 100, 0L, 10L, null, "未公開？"),
                reaction(2, 100, 100, 0L, 30L, null, "未公開?"),
                reaction(3, 100, 100, 90L, 2L, null, "未公開"),
                reaction(4, 100, 100, null, 4L, null, "未公開\n問い？"));
        var process = fixture(events(SCENE), 0);
        assertThat(cli(c -> process, Duration.ofSeconds(2)).write("ren", 5, history)).startsWith(OPEN);
        assertThat(stdin.toString(StandardCharsets.UTF_8)).contains("保存未取得", "冒頭は説明型",
                "いいね数÷リーチの中央値", "質問型2件で20.00%", "説明型2件で3.00%")
                .doesNotContain("未公開", "private", "画面の中の小さな職場から、今日のひとこま。");
    }

    @Test
    void 各二件に満たないときと同率のときは形式を限定しない() throws Exception {
        var history = List.of(
                reaction(1, 100, 100, 0L, 10L, null, "質問？"),
                reaction(2, 100, 100, 0L, 30L, null, "質問?"),
                reaction(3, 100, 100, 0L, 2L, null, "説明"),
                reaction(4, 100, 100, 0L, 4L, null, "説明"));
        for (int i = 0; i < 2; i++) {
            expect().andExpect(request -> {
                var body = json.readTree(((MockClientHttpRequest) request).getBodyAsBytes());
                assertThat(body.at("/text/format/schema/properties/opening/enum").toString())
                        .contains(OPEN, "画面の中の小さな職場から、今日のひとこま。");
            }).andRespond(withSuccess(response(SCENE), MediaType.APPLICATION_JSON));
        }
        assertThat(writer.write("ren", 4, history.subList(0, 3))).startsWith(OPEN);
        assertThat(writer.write("ren", 5, history)).startsWith(OPEN);
    }

    @Test
    void 保存率の傾向よりリーチとフォローを優先し候補が尽きても直近の文は使わない() {
        var local = new InstagramWriter("", "", () -> builder);
        var reachDown = List.of(
                reaction(1, 100, 100, 1L, null, 1L, "質問？"),
                reaction(2, 100, 100, 1L, null, 1L, "質問?"),
                reaction(3, 100, 100, 20L, null, 1L, "説明"),
                reaction(4, 100, 80, 16L, null, 1L, "説明"));
        var followsUp = List.of(
                reaction(1, 100, 100, 30L, null, 1L, "質問？"),
                reaction(2, 100, 100, 30L, null, 1L, "質問?"),
                reaction(3, 100, 100, 1L, null, 1L, "説明"),
                reaction(4, 100, 100, 1L, null, 4L, "説明"));
        for (int day = 1; day <= 5; day++) {
            assertThat(local.write("ren", day, reachDown).lines().findFirst().orElseThrow()).contains("？");
            assertThat(local.write("ren", day, followsUp).lines().findFirst().orElseThrow()).doesNotContain("？");
        }
        var exhausted = new ArrayList<>(reachDown);
        exhausted.add(sample(5, 100, 50, 0L, OPEN + "いつもは上から眺めているフロア。中に入ってみると？"
                + "デスクの向こうで何が起きている？画面の中で一日を過ごすなら、何をしてみたい？"));
        assertThat(local.write("ren", 6, exhausted).lines().findFirst().orElseThrow()).isNotBlank().doesNotContain("？");
    }
}
