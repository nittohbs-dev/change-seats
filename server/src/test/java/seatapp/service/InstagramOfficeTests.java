package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static seatapp.service.InstagramOffice.EVENT;
import static seatapp.service.InstagramOffice.REPORT;
import static seatapp.service.InstagramOffice.WORKERS;

import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Clock;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.mock.http.client.MockClientHttpRequest;
import org.springframework.mock.http.client.MockClientHttpResponse;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.client.RestClient;
import seatapp.config.AppPaths;
import seatapp.config.SecurityConfig;
import seatapp.controller.InstagramOfficeController;
import seatapp.controller.EventsController;
import seatapp.repository.SeatingRepository;
import seatapp.service.InstagramOfficeClient.Worker;

@WebMvcTest(InstagramOfficeController.class)
@Import({AppPaths.class, SecurityConfig.class, InstagramOffice.class})
class InstagramOfficeTests {
    private static final String HOST = "https://seats.nittohbs.com";
    private static final KeyPair KEYS = keys();
    private static final String PRIVATE = Base64.getEncoder().encodeToString(KEYS.getPrivate().getEncoded());
    private static final String PUBLIC = Base64.getEncoder().encodeToString(KEYS.getPublic().getEncoded());

    @Autowired MockMvc mvc;
    @MockitoBean SeatingRepository seating;
    @MockitoBean EventBus events;
    @MockitoBean OfficeWorkJournal journal;
    @MockitoBean InstagramRelay relay;
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final InstagramOfficeClient client = new InstagramOfficeClient(PRIVATE, Clock.systemUTC(), builder.build());

    @DynamicPropertySource
    static void officeKey(DynamicPropertyRegistry registry) {
        registry.add("SEAT_IG_OFFICE_PUBLIC_KEY", () -> PUBLIC);
        registry.add("SEAT_IG_RELAY_PUBLIC_KEY", () -> InstagramRelayTests.PUBLIC_KEY);
    }

    private static KeyPair keys() {
        try {
            return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    private static SeatingRepository.Worker worker(long id, String avatar, String costume) {
        var worker = mock(SeatingRepository.Worker.class);
        when(worker.getSeatId()).thenReturn(id);
        when(worker.getAvatar()).thenReturn(avatar);
        when(worker.getCostume()).thenReturn(costume);
        return worker;
    }

    // 実クライアントの署名済みリクエストをMockMvcへ直送し、AWSと外部通信せず双方の仕様を検証。
    private void bridge(String path) {
        server.expect(requestTo(HOST + path)).andExpect(method(HttpMethod.POST)).andRespond(request -> {
            assertThat(request.getHeaders()).doesNotContainKeys(HttpHeaders.COOKIE, HttpHeaders.AUTHORIZATION, "X-XSRF-TOKEN");
            var signed = post(path).headers(request.getHeaders())
                    .content(((MockClientHttpRequest) request).getBodyAsBytes());
            try {
                var result = mvc.perform(signed).andExpect(status().is2xxSuccessful())
                        .andExpect(header().doesNotExist("Set-Cookie"))
                        .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store")).andReturn();
                assertThat(result.getRequest().getSession(false)).isNull();
                mvc.perform(signed).andExpect(status().isForbidden()).andExpect(header().doesNotExist("X-Office-Strategy"));
                var received = result.getResponse();
                assertThat(received.getHeader("X-Office-Strategy")).isEqualTo(WORKERS.equals(path) ? "1" : null);
                var response = new MockClientHttpResponse(received.getContentAsByteArray(), HttpStatus.valueOf(received.getStatus()));
                received.getHeaderNames().forEach(name -> response.getHeaders().addAll(name, received.getHeaders(name)));
                return response;
            } catch (Exception e) {
                throw new AssertionError(e);
            }
        });
    }

    @Test
    void 分身の三項目だけを取得し同種キャラのペアも席で区別して通知する() {
        var workers = List.of(worker(1, "ren", "suit"), worker(24, "ren", "chef"),
                worker(3, "unexpected", "unexpected"));
        when(seating.workers()).thenReturn(workers);
        bridge(WORKERS);
        bridge(EVENT);
        bridge(EVENT);
        assertThat(client.workers()).containsExactly(new Worker(1L, "ren", "suit"),
                new Worker(24L, "ren", "chef"), new Worker(3L, "nukumo", "none"));
        client.send("ren", 1L, "PHOTO", null, null, null, null);
        long time = System.currentTimeMillis();
        client.send("ren", 24L, "LIKES", 2L, 1L, "ren", time);
        verify(events).social("ren", "PHOTO", null, 1L);
        verify(events).analysis(new EventBus.Analysis("ren", 24L, "ren", 1L, time), "LIKES", 2L);
        server.verify();
    }

    private static MockHttpServletRequestBuilder signed(String path, String payload, long offset, KeyPair keys)
            throws Exception {
        String time = Long.toString(Instant.now().getEpochSecond() + offset);
        String nonce = UUID.randomUUID().toString();
        var signer = Signature.getInstance("Ed25519");
        signer.initSign(keys.getPrivate());
        signer.update(("office-scene-v1\nPOST\n" + path + "\n" + time + "\n" + nonce + "\n" + payload)
                .getBytes(StandardCharsets.UTF_8));
        return post(path).contentType(MediaType.APPLICATION_JSON).content(payload)
                .header("X-Office-Time", time).header("X-Office-Nonce", nonce)
                .header("X-Office-Signature", Base64.getEncoder().encodeToString(signer.sign()));
    }

    @Test
    void 両オフィス指定で一般席を取得し従来の空オブジェクト指定には姫路だけを返す() throws Exception {
        var staff = new java.util.ArrayList<SeatingRepository.Worker>();
        for (long base : new long[] {0, 100}) {
            for (long i = 1; i <= 24; i++) staff.add(worker(base + i, "shizuku", "ninja"));
        }
        when(seating.workers()).thenReturn(staff);
        var legacy = mvc.perform(signed(WORKERS, "{}", 0, KEYS)).andExpect(status().isOk())
                .andExpect(header().string("X-Office-Strategy", "1")).andReturn().getResponse();
        var oldRoster = InstagramOffice.JSON.readValue(legacy.getContentAsByteArray(), Worker[].class);
        assertThat(oldRoster).hasSize(24).allSatisfy(w -> assertThat(w.seatId()).isBetween(1L, 24L));
        bridge(WORKERS);
        var roster = client.workers();
        assertThat(roster).hasSize(48).contains(new Worker(101L, "shizuku", "ninja"), new Worker(124L, "shizuku", "ninja"));
        assertThat(roster).extracting(Worker::seatId).doesNotHaveDuplicates().doesNotContain(25L);
        server.verify();
        mvc.perform(signed(WORKERS, "{}", 0, KEYS).content(InstagramOffice.ALL_OFFICES)).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{\"office\":\"other\"}", 0, KEYS)).andExpect(status().isForbidden());
    }

    @Test
    void こもれびでの撮影と両オフィス合同の分析と投稿記録を署名付きで受け取れる() throws Exception {
        var staff = List.of(worker(1, "ren", "chef"), worker(101, "ren", "suit"), worker(124, "komugi", "none"));
        when(seating.workers()).thenReturn(staff);
        bridge(EVENT);
        bridge(EVENT);
        bridge(REPORT);
        long now = System.currentTimeMillis();
        client.send("ren", 101L, "CAPTURING", null, null, null, null);
        client.send("ren", 1L, "MEASURED", null, 101L, "ren", now);
        var report = new InstagramOffice.Report(124L, "komugi", now, "木の席に仲間", "方針", "原稿", "指示",
                UUID.randomUUID(), new InstagramTeam.Member(101L, "ren"), new InstagramTeam.Member(1L, "ren"));
        client.report(report);
        verify(events).social("ren", "CAPTURING", null, 101L);
        verify(events).analysis(new EventBus.Analysis("ren", 1L, "ren", 101L, now), "MEASURED", null);
        verify(journal).report(report, null);
        verify(events).social("komugi", "PUBLISHED", null, 124L);
        server.verify();
        for (long id : new long[] {0, 25, 26, 100, 125}) {
            assertThatThrownBy(() -> client.send("ren", id, "CAPTURING", null, null, null, null))
                    .isInstanceOf(IllegalStateException.class);
            mvc.perform(signed(EVENT, "{\"avatar\":\"ren\",\"seatId\":" + id + ",\"kind\":\"PHOTO\"}", 0, KEYS))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(signed(EVENT, "{\"avatar\":\"ren\",\"seatId\":102,\"kind\":\"PHOTO\"}", 0, KEYS))
                .andExpect(status().isConflict());
    }

    @Test
    void 三人の業務通知と公開時の署名を照合し未公開の素材を進捗に含めない() {
        var staff = List.of(worker(1, "ren", "suit"), worker(2, "ren", "none"), worker(3, "komugi", "none"));
        when(seating.workers()).thenReturn(staff);
        var photographer = new InstagramTeam.Member(1L, "ren");
        var writer = new InstagramTeam.Member(2L, "ren");
        var report = new InstagramOffice.Report(3L, "komugi", System.currentTimeMillis(), "窓辺に仲間", "方針",
                "原稿", "指示", UUID.randomUUID(), photographer, writer);
        when(journal.report(report, null)).thenReturn(java.util.Map.of(photographer, "PHOTO_USED", writer, "DRAFT_USED"));
        bridge(EVENT);
        bridge(EVENT);
        bridge(REPORT);
        client.send("ren", 1L, "CAPTURING", null, null, null, null);
        client.send("ren", 2L, "CODEX_DONE", null, null, null, null);
        client.report(report);
        verify(events).social("ren", "CAPTURING", null, 1L);
        verify(events).social("ren", "CODEX_DONE", null, 2L);
        verify(events).social("komugi", "PUBLISHED", null, 3L);
        verify(events).social("ren", "PHOTO_USED", null, 1L);
        verify(events).social("ren", "DRAFT_USED", null, 2L);
        assertThatThrownBy(() -> client.send("ren", 1L, "PHOTO_USED", null, null, null, null))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> client.report(new InstagramOffice.Report(3L, "komugi", System.currentTimeMillis(),
                "窓辺に仲間", "方針", "原稿", "指示", UUID.randomUUID(), photographer, photographer)))
                .isInstanceOf(IllegalStateException.class);
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(longs = {1, 101, 124})
    void 両オフィスでリール制作と分析の担当者と定型通知だけを記録して配信する(long seat) throws Exception {
        var staff = List.of(worker(seat, "ren", "suit"));
        when(seating.workers()).thenReturn(staff);
        for (String kind : List.of("REEL_SCRIPT", "REEL_CREATING", "REEL_EDITING", "REEL_PUBLISHING",
                "REEL_PUBLISHED", "REEL_FAILED", "REEL_STOPPED", "REEL_ANALYZING", "REEL_ANALYZED")) {
            var json = "{\"avatar\":\"ren\",\"seatId\":" + seat + ",\"kind\":\"" + kind + "\"}";
            mvc.perform(signed(EVENT, json, 0, KEYS)).andExpect(status().isNoContent());
            verify(journal).record(new InstagramOffice.Progress("ren", seat, kind, null, null, null, null));
            verify(events).social("ren", kind, null, seat);
        }
        verifyNoInteractions(relay);
    }

    @Test
    void リールの任意の原稿や計測値や相棒や未着席の担当は受け付けない() throws Exception {
        var staff = List.of(worker(1, "ren", "suit"));
        when(seating.workers()).thenReturn(staff);
        var actor = "{\"avatar\":\"ren\",\"seatId\":1,";
        for (String bad : List.of("\"kind\":\"REEL_RAW\"}", "\"kind\":\"REEL_SCRIPT\",\"caption\":\"未公開\"}",
                "\"kind\":\"REEL_FAILED\",\"delta\":2}", "\"kind\":\"REEL_EDITING\",\"partnerSeatId\":2}",
                "\"kind\":\"REEL_CREATING\",\"analysisStartedAt\":" + System.currentTimeMillis() + "}")) {
            mvc.perform(signed(EVENT, actor + bad, 0, KEYS)).andExpect(status().isForbidden());
        }
        for (long id : new long[] {0, 25, 26, 100, 125}) {
            mvc.perform(signed(EVENT, "{\"avatar\":\"ren\",\"seatId\":" + id + ",\"kind\":\"REEL_SCRIPT\"}", 0, KEYS))
                    .andExpect(status().isForbidden());
        }
        mvc.perform(signed(EVENT, "{\"avatar\":\"ren\",\"seatId\":101,\"kind\":\"REEL_ANALYZING\"}", 0, KEYS))
                .andExpect(status().isConflict());
        mvc.perform(signed(EVENT, actor.replace("ren", "nukumo") + "\"kind\":\"REEL_CREATING\"}", 0, KEYS))
                .andExpect(status().isConflict());
        verifyNoInteractions(journal, events, relay);
    }

    @Test
    void リールの途中で接続した社員には現在の一工程だけを再送し終了後は再送しない() throws Exception {
        var bus = new EventBus();
        try {
            var stream = MockMvcBuilders.standaloneSetup(new EventsController(bus)).build();
            bus.social("ren", "REEL_SCRIPT", null, 1L);
            bus.social("ren", "REEL_CREATING", null, 124L);
            bus.social("ren", "REEL_EDITING", null, 25L);  // 専用席は無視
            bus.social("ren", "REEL_EDITING");  // 席なしは無視
            bus.social("ren", "REEL_PUBLISHED", 1L, 2L);
            bus.social("ren", "WRITING", null, 1L);
            var data = stream.perform(get("/api/events")).andReturn().getResponse().getContentAsString();
            assertThat(data).contains("office-social", "REEL_CREATING", "\"seatId\":124")
                    .doesNotContain("REEL_SCRIPT", "WRITING", "caption", "partnerAvatar", "analysisStartedAt");
        } finally {
            bus.close();
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"REEL_PUBLISHED", "REEL_FAILED", "REEL_STOPPED", "UNKNOWN", "REEL_ANALYZED"})
    void リールの終了後は工程を再送しない(String result) throws Exception {
        var bus = new EventBus();
        try {
            var stream = MockMvcBuilders.standaloneSetup(new EventsController(bus)).build();
            bus.social("ren", result.equals("REEL_ANALYZED") ? "REEL_ANALYZING" : "REEL_PUBLISHING", null, 2L);
            bus.social("ren", result, null, 2L);
            var after = stream.perform(get("/api/events")).andReturn().getResponse().getContentAsString();
            assertThat(after).doesNotContain("office-social");
        } finally {
            bus.close();
        }
    }

    @Test
    void 業務記録は署名を確認して保存し通知には詳細を含めない() throws Exception {
        var id = UUID.randomUUID();
        var image = new java.awt.image.BufferedImage(1080, 1080, java.awt.image.BufferedImage.TYPE_INT_RGB);
        var bytes = new java.io.ByteArrayOutputStream();
        javax.imageio.ImageIO.write(image, "jpeg", bytes);
        when(relay.photo(id)).thenReturn(java.util.Optional.of(bytes.toByteArray()));
        var actor = worker(4, "ren", "suit");
        when(seating.workers()).thenReturn(List.of(actor));
        long now = System.currentTimeMillis();
        var report = new InstagramOffice.Report(4L, "ren", now, "窓際に椅子が並ぶ。", "挨拶を短めに。",
                "レンです。窓の先には遠くの山が見えます。", "座席や席番号を出さないこと。".repeat(30), id);
        bridge(REPORT);
        client.report(report);
        var thumbnail = org.mockito.ArgumentCaptor.forClass(byte[].class);
        var order = org.mockito.Mockito.inOrder(journal, events);
        order.verify(journal).report(eq(report), thumbnail.capture());
        order.verify(events).social("ren", "PUBLISHED", null, 4L);
        var result = javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(thumbnail.getValue()));
        assertThat(result.getWidth()).isEqualTo(384);
        assertThat(result.getHeight()).isEqualTo(384);
        assertThat(thumbnail.getValue().length).isLessThanOrEqualTo(86 * 1024);
        server.verify();
    }

    @Test
    void 業務記録は詳細専用の経路で署名と項目と担当者の一致を要求する() throws Exception {
        var actor = worker(1, "ren", "suit");
        when(seating.workers()).thenReturn(List.of(actor));
        long now = System.currentTimeMillis();
        var id = UUID.randomUUID();
        var good = new InstagramOffice.Report(1L, "ren", now, "窓際に椅子", "改善案", "投稿済み", "指示", id);
        String payload = InstagramOffice.JSON.writeValueAsString(good);
        mvc.perform(post(REPORT).contentType(MediaType.APPLICATION_JSON).content(payload)
                .with(user("admin").roles("ADMIN")).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(signed(REPORT, payload, 0, InstagramRelayTests.KEYS)).andExpect(status().isForbidden());
        mvc.perform(signed(EVENT, payload, 0, KEYS).with(r -> { r.setRequestURI(REPORT); return r; }))
                .andExpect(status().isForbidden());
        mvc.perform(signed(REPORT, payload.replace("ren", "momone"), 0, KEYS)).andExpect(status().isConflict());
        for (String bad : List.of(
                payload.replace("窓際に椅子", "1番席"),
                payload.replace("窓際に椅子", "https://example.org"),
                payload.replace("窓際に椅子", "x".repeat(601)),
                payload.replace("窓際に椅子", "@tester"),
                payload.replace("投稿済み", ""),
                payload.replace("instruction", "rawLog"),
                payload.replace(Long.toString(now), "0"),
                payload.replace("改善案", "x".repeat(InstagramOffice.REPORT_LIMIT)))) {
            mvc.perform(signed(REPORT, bad, 0, KEYS)).andExpect(status().isForbidden());
        }
        verifyNoInteractions(journal, relay, events);
    }

    @Test
    void 写真用の鍵も管理者ログインも使えず時刻と経路と本文に署名が必要() throws Exception {
        mvc.perform(get(WORKERS)).andExpect(status().isUnauthorized());
        mvc.perform(post(WORKERS).contentType(MediaType.APPLICATION_JSON).with(user("admin").roles("ADMIN")).with(csrf()))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/instagram/office/other")).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", 0, InstagramRelayTests.KEYS)).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", -100, KEYS)).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", 110, KEYS)).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", 0, KEYS).header("X-Office-Time", "0")).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "other", 0, KEYS).content("{}")).andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", 0, KEYS).with(r -> { r.setRequestURI(EVENT); return r; }))
                .andExpect(status().isForbidden());
        mvc.perform(signed(WORKERS, "{}", 0, KEYS).contentType(MediaType.TEXT_PLAIN))
                .andExpect(status().isUnsupportedMediaType());
        verifyNoInteractions(seating, events);
    }

    @Test
    void 着席状況に合わない通知や任意の文と数値を受け付けない() throws Exception {
        var seated = worker(1, "nukumo", "none");
        when(seating.workers()).thenReturn(List.of(seated));
        String actor = "{\"avatar\":\"nukumo\",\"seatId\":1,";
        String team = actor + "\"analysisStartedAt\":" + System.currentTimeMillis() + ",";
        for (String invalid : List.of("x".repeat(513), actor + "\"kind\":\"free text\"}",
                actor + "\"kind\":\"PHOTO\",\"name\":\"secret\"}", actor + "\"kind\":\"PHOTO\",\"kind\":\"PHOTO\"}",
                actor + "\"kind\":\"PHOTO\",\"delta\":4}", team + "\"kind\":\"LIKES\",\"delta\":-2}",
                team + "\"kind\":\"ANALYZING\",\"partnerSeatId\":1,\"partnerAvatar\":\"nukumo\"}")) {
            mvc.perform(signed(EVENT, invalid, 0, KEYS)).andExpect(status().isForbidden());
        }
        mvc.perform(signed(EVENT, actor.replace("nukumo", "ren") + "\"kind\":\"WRITING\"}", 0, KEYS))
                .andExpect(status().isConflict());
        mvc.perform(signed(EVENT, team + "\"kind\":\"ANALYZING\",\"partnerSeatId\":2,\"partnerAvatar\":\"ren\"}", 0, KEYS))
                .andExpect(status().isConflict());
        verifyNoInteractions(events);
    }

    @Test
    void 別用途の鍵や不正な設定では通信しない() {
        assertThat(new InstagramOfficeClient(PRIVATE, PRIVATE, "").enabled()).isFalse();
        assertThat(new InstagramOfficeClient(PRIVATE, "", PUBLIC).enabled()).isFalse();
        var invalid = new InstagramOfficeClient("bad", Clock.systemUTC(), builder.build());
        assertThatThrownBy(invalid::workers).isInstanceOf(IllegalStateException.class).hasMessage("IG-OFFICE");
        client.send("nukumo", null, "ANALYZING", null, null, null, System.currentTimeMillis());
        assertThatThrownBy(() -> client.send("nukumo", 1L, "INVALID", null, null, null, null))
                .isInstanceOf(IllegalStateException.class);
        server.verify();
    }

    @ParameterizedTest
    @ValueSource(strings = {"redirect", "nonce", "cached", "extra", "duplicate", "oversized", "unknown"})
    void 古い応答や不正な応答では撮影しない(String test) {
        String a = "{\"seatId\":1,\"avatar\":\"nukumo\",\"costume\":\"none\"}";
        server.expect(requestTo(HOST + WORKERS)).andRespond(request -> {
            String body = switch (test) {
                case "extra" -> "[" + a.replace("}", ",\"name\":\"secret\"}") + "]";
                case "duplicate" -> "[" + a + "," + a + "]";
                case "oversized" -> " ".repeat(4096) + "[]";
                case "unknown" -> "[" + a.replace("nukumo", "unknown") + "]";
                default -> "[]";
            };
            String nonce = request.getHeaders().getFirst("X-Office-Nonce");
            var response = test.equals("redirect") ? withStatus(HttpStatus.TEMPORARY_REDIRECT)
                    .header(HttpHeaders.LOCATION, "https://example.org/") : withSuccess(body, MediaType.APPLICATION_JSON);
            return response.header("X-Office-Nonce", test.equals("nonce") ? "old" : nonce)
                    .header(HttpHeaders.CACHE_CONTROL, test.equals("cached") ? "public" : "no-store")
                    .createResponse(request);
        });
        assertThatThrownBy(client::workers).isInstanceOf(IllegalStateException.class)
                .hasMessage("IG-OFFICE").hasNoCause();
        server.verify();
    }
}
