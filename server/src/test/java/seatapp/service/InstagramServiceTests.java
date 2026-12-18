package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doReturn;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.header;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withServerError;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.Callable;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.random.RandomGenerator;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseActions;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.result.MockMvcResultMatchers;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import seatapp.config.AppPaths;
import seatapp.config.SecurityConfig;
import seatapp.controller.EventsController;
import seatapp.controller.InstagramController;
import seatapp.controller.InstagramPhotoController;
import seatapp.entity.Account;
import seatapp.entity.InstagramPost;
import seatapp.entity.Seating;
import seatapp.repository.InstagramObservationRepository;
import seatapp.repository.InstagramPhotoRepository;
import seatapp.repository.InstagramPostRepository;
import seatapp.repository.SeatingRepository;

/** HTTP はすべてモックに限定。実際のアカウントや認証情報は使わない。 */
@DataJpaTest(showSql = false)
class InstagramServiceTests {
    private static final String IMAGE = "https://example.org/photo.jpg";
    private static final String DYNAMIC = "https://example.org/api/instagram/photo/{photo}.jpg";
    private static final String ME = "/me?fields=user_id,username";
    private static final String ASSIGNED = "/me/assigned_instagram_accounts?fields=id,username";
    private static final String PROFILE = "/123?fields=id,username";
    private static final String ACCOUNTS = """
            {"data":[{"id":"888","username":"other"},{"id":"123","username":"demo"}]}
            """;
    private static final String PRIMARY = "/789/insights?metric=reach,saved,shares,likes,comments";
    private static final String OPTIONAL = "/789/insights?metric=follows,profile_visits";
    private static final String STATUS = "/456?fields=status_code";
    private static final Instant NOON = Instant.parse("2026-12-15T03:00:00Z");
    private static final String START = "2026-12-15";
    private final InstagramWriter writer = mock(InstagramWriter.class);
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer graph = MockRestServiceServer.bindTo(builder).build();
    private final EventBus events = mock(EventBus.class);
    @Autowired SeatingRepository seating;
    @Autowired InstagramObservationRepository observations;
    @Autowired InstagramPostRepository history;
    @Autowired InstagramPhotoRepository photos;
    @Autowired TestEntityManager em;
    private InstagramService service;
    private String host;

    @BeforeEach
    void init() {
        host = "https://graph.instagram.com/v27.0";
        service = new InstagramService(true, "instagram", "123", "demo", IMAGE, "mock-token", history, observations, events, seating, () -> builder);
        when(writer.isReady()).thenReturn(true);
        when(writer.write(anyString(), anyInt(), anyList(), Mockito.nullable(Long.class))).thenReturn("テスト & +");
    }

    @AfterEach
    void verify() { graph.verify(); }

    private void unified() {
        host = "https://graph.facebook.com/v27.0";
        service = new InstagramService(true, "unified", "123", "demo", IMAGE, "mock-token", history, observations, events, seating, () -> builder);
    }

    private ResponseActions expect(HttpMethod method, String path) {
        return graph.expect(requestTo(host + path))
                .andExpect(method(method)).andExpect(header("Authorization", "Bearer mock-token"));
    }

    private InstagramAutomation job(String start, String limit, Instant now) {
        return new InstagramAutomation(service, history, photos, writer, start, limit, "", Clock.fixed(now, ZoneOffset.UTC));
    }

    private InstagramAutomation hourly(Instant now) {
        return new InstagramAutomation(service, history, photos, writer, START, "7", "9-17", Clock.fixed(now, ZoneOffset.UTC));
    }

    private InstagramAutomation photoJob(String target) {
        return new InstagramAutomation(service, history, photos, writer, START, "7", "9-17", target,
                Clock.fixed(NOON, ZoneOffset.UTC));
    }

    private InstagramAutomation job() {
        return job(START, "7", NOON);
    }

    private void expectAccount() {
        expect(HttpMethod.GET, ME).andRespond(withSuccess("{\"user_id\":\"123\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
    }

    private void expectLikes(String mediaId, long likes) {
        expect(HttpMethod.GET, "/" + mediaId + "?fields=id,owner,username,like_count").andRespond(withSuccess(
                "{\"id\":\"" + mediaId + "\",\"owner\":{\"id\":\"123\"},\"username\":\"demo\",\"like_count\":" + likes + "}",
                MediaType.APPLICATION_JSON));
    }

    private void expectCounts(int followers) {
        expect(HttpMethod.GET, ME + ",followers_count").andRespond(withSuccess(
                "{\"user_id\":\"123\",\"username\":\"demo\",\"followers_count\":" + followers + "}", MediaType.APPLICATION_JSON));
    }

    private void expectContainer() {
        expectAccount();
        expectImage(IMAGE);
    }

    private void expectImage(String imageUrl) {
        expectImage(imageUrl, "テスト & +");
    }

    private void expectImage(String imageUrl, String caption) {
        var form = new LinkedMultiValueMap<String, String>();
        form.add("image_url", imageUrl);
        form.add("caption", caption);
        expect(HttpMethod.POST, "/123/media").andExpect(content().formData(form))
                .andRespond(withSuccess("{\"id\":\"456\"}", MediaType.APPLICATION_JSON));
    }

    private void expectPublished(String imageUrl, String caption, int mediaId) {
        expectAccount();
        expectImage(imageUrl, caption);
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andExpect(content().string("creation_id=456"))
                .andRespond(withSuccess("{\"id\":\"" + mediaId + "\"}", MediaType.APPLICATION_JSON));
    }

    @Test
    void 確認画面では外部通信せず不正な値は拒否する() {
        assertThat(service.preview()).isEqualTo(new InstagramService.Preview(true, "demo", IMAGE));
        assertThat(job().status().enabled()).isTrue();
        assertThatThrownBy(() -> service.prepareImage("../invalid", "ok", null)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.prepareImage("ren", "  ", null)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> service.prepareImage("ren", "a".repeat(2201), null)).isInstanceOf(ApiException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "http://example.org/a.jpg", "https://example.org/a.png", "https://example.org/a.jpg?key=x",
            "https://{avatar}.org/a.jpg", "https://example.org/{avatar}/a.jpg", "https://example.org/{avatar}-{avatar}.jpg",
            "https://example.org/{photo}.jpg", "https://example.org/other/api/instagram/photo/{photo}.jpg"})
    void 画像の設定不備で無効になる(String image) {
        var disabled = new InstagramService(true, "instagram", "123", "demo", image, "mock-token", history, observations, events, seating, () -> builder);
        assertThat(disabled.preview()).isEqualTo(new InstagramService.Preview(false, "", ""));
        assertThat(disabled.posts()).isEmpty();
        assertThatThrownBy(() -> disabled.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-DISABLED");
        assertThatThrownBy(() -> disabled.insights("789", "demo")).hasFieldOrPropertyWithValue("code", "IG-DISABLED");
        disabled.refreshDue();
        service = disabled;
        assertThat(job().status().enabled()).isFalse();
        job().runDue();
        assertThat(history.count()).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"{\"user_id\":\"000\",\"username\":\"demo\"}", "{\"user_id\":\"123\",\"username\":\"other\"}",
            "{\"id\":\"123\",\"username\":\"demo\"}"})
    void アカウント不一致なら画像を送らない(String me) {
        expect(HttpMethod.GET, ME).andRespond(withSuccess(me, MediaType.APPLICATION_JSON));
        job().runDue();
        assertThat(job().status().status()).contains("エラー");
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 未対応のログイン方式で通信しない() {
        for (var login : List.of("", "unifed", "facebook", "https://example.org")) {
            service = new InstagramService(true, login, "123", "demo", IMAGE, "mock-token", history, observations, events, seating, () -> builder);
            assertThat(service.preview().enabled()).isFalse();
            assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-DISABLED");
            job().runDue();
        }
        assertThat(history.count()).isZero();
    }

    @Test
    void 統合ログインは次ページのURLを使わずカーソルだけを正規ホストへ送る() {
        unified();
        assertThatThrownBy(() -> service.verify("other")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess("""
                {"data":[{"id":"999","username":"other"}],"paging":{"cursors":{"after":"AB+=&cd"},
                "next":"https://example.org/other?access_token=mock-token"}}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED + "&after=AB%2B%3D%26cd").andRespond(withSuccess(ACCOUNTS, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, PROFILE).andRespond(withSuccess(
                "{\"id\":\"123\",\"username\":\"demo\",\"followers_count\":42}", MediaType.APPLICATION_JSON));
        assertThat(service.verify("demo")).isEqualTo(new InstagramService.Verification("demo", null));
        assertThat(history.count()).isZero();
    }

    @Test
    void 統合ログインで割当とプロフィールを照合してから投稿と分析を行う() {
        unified();
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(ACCOUNTS, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, PROFILE).andRespond(withSuccess(
                "{\"id\":\"123\",\"username\":\"demo\",\"followers_count\":120}", MediaType.APPLICATION_JSON));
        expectImage(IMAGE);
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"789\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(ACCOUNTS, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, PROFILE + ",followers_count").andRespond(withSuccess(
                "{\"id\":\"123\",\"username\":\"demo\",\"followers_count\":125}", MediaType.APPLICATION_JSON));
        expectLikes("789", 3);
        expect(HttpMethod.GET, PRIMARY).andRespond(withSuccess(
                "{\"data\":[{\"name\":\"reach\",\"values\":[{\"value\":200}]}]}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, OPTIONAL).andRespond(withSuccess("{\"data\":[]}", MediaType.APPLICATION_JSON));
        job().runDue();
        service.refreshDue(NOON.plus(Duration.ofDays(1)));
        var report = service.insights("789", "demo");
        assertThat(report.followersAtPublish()).isNull();
        assertThat(report.followersNow()).isEqualTo(125);
        assertThat(report.reach()).isEqualTo(200);
        // ログイン方式を切り替えても同じ利用者の同日の枠・履歴を引き継ぐ。
        init();
        job().runDue();
        assertThat(service.posts()).containsExactly(report);
    }

    @Test
    void 統合ログインで割当またはプロフィールが違えば投稿しない() {
        unified();
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess("""
                {"data":[{"id":"777","username":"demo"},{"id":"123","username":"other"}]}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(ACCOUNTS, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, PROFILE).andRespond(withSuccess("{\"id\":\"456\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(ACCOUNTS, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, PROFILE).andRespond(withSuccess("{\"id\":\"123\",\"username\":\"other\"}", MediaType.APPLICATION_JSON));
        assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        job().runDue();
        assertThat(job().status().status()).contains("エラー");
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 統合ログインで循環するカーソルや認証エラーの場合に他方式へ切り替えない() {
        unified();
        String loop = """
                {"data":[],"paging":{"cursors":{"after":"repeat"},"next":"https://example.org/?access_token=mock-token"}}
                """;
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(loop, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED + "&after=repeat").andRespond(withSuccess(loop, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED).andRespond(withSuccess(
                "{\"error\":{\"code\":190,\"message\":\"mock-token\"}}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ASSIGNED).andRespond(withServerError().body("mock-token"));
        for (int i = 0; i < 2; i++)
            assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-VERIFY")
                    .hasMessageNotContaining("mock-token");
        job().runDue();
        assertThat(job().status().status()).contains("エラー").doesNotContain("mock-token");
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 接続確認ではプロフィールだけを照合し投稿履歴は作らない() {
        assertThatThrownBy(() -> service.verify("other")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        expectAccount();
        expect(HttpMethod.GET, ME).andRespond(withSuccess("{\"user_id\":\"123\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ME).andRespond(withSuccess("{\"user_id\":\"999\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ME).andRespond(withSuccess("{\"user_id\":\"123\",\"username\":\"other\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ME).andRespond(withServerError().body("mock-token"));
        assertThat(service.verify("demo")).isEqualTo(new InstagramService.Verification("demo", null));
        assertThat(service.verify("demo")).isEqualTo(new InstagramService.Verification("demo", null));
        assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        assertThatThrownBy(() -> service.verify("demo")).hasFieldOrPropertyWithValue("code", "IG-VERIFY")
                .hasMessageNotContaining("mock-token");
        assertThat(history.count()).isZero();
    }

    @Test
    void 準備完了後に一度だけ投稿し再送を防ぐ() {
        expectContainer();
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"IN_PROGRESS\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andExpect(content().string("creation_id=456"))
                .andRespond(withSuccess("{\"id\":\"789\"}", MediaType.APPLICATION_JSON));
        var automation = job(START, "1", NOON);
        String author = automation.status().avatar();
        assertThat(author).isIn(AccountService.AVATARS);
        automation.runDue();
        var notices = Mockito.inOrder(events);
        for (String kind : List.of("CHECKING", "WRITING", "PREPARING", "PUBLISHING", "PUBLISHED"))
            notices.verify(events).social(author, kind);
        notices.verifyNoMoreInteractions();
        em.clear();
        init();
        var post = service.posts().getFirst();
        assertThat(post.mediaId()).isEqualTo("789");
        assertThat(post.caption()).isEqualTo("テスト & +");
        assertThat(post.avatar()).isEqualTo(author);
        assertThat(post.followersAtPublish()).isNull();
        assertThat(post.measuredAt()).isNull();
        assertThat(post.reach()).isNull();
        assertThat(automation.status().enabled()).isFalse();
        assertThat(automation.status().count()).isEqualTo(1);
        job().runDue();
        job("2026-12-13", "7", NOON.plusSeconds(60)).runDue();
        assertThat(history.count()).isEqualTo(1);
        assertThat(job().status().nextAt()).isEqualTo(NOON.plus(Duration.ofDays(1)).toEpochMilli());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void 複数サーバーが同じ枠を同時に処理しても実際の送信は一件だけ() throws Exception {
        // このテストだけはテスト用トランザクションで包まず、実際と同じく段階ごとにコミットさせる。
        expectContainer();
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"789\"}", MediaType.APPLICATION_JSON));
        var gate = new CyclicBarrier(4);
        Callable<Void> attempt = () -> {
            var scheduler = job();
            gate.await(5, TimeUnit.SECONDS);
            scheduler.runDue();
            return null;
        };
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (var result : pool.invokeAll(List.of(attempt, attempt, attempt, attempt))) result.get();
            assertThat(job().status().count()).isEqualTo(1);
            assertThat(service.posts()).hasSize(1);
            job().runDue();
        } finally {
            history.findByIgUserIdAndMediaId("123", "789").ifPresent(history::delete);
        }
    }

    @Test
    void 画像処理失敗なら公開しない() {
        expectContainer();
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"ERROR\"}", MediaType.APPLICATION_JSON));
        job().runDue();
        job().runDue();
        Mockito.verify(events).social(anyString(), eq("FAILED"));
        Mockito.verify(events, Mockito.never()).social(anyString(), eq("PUBLISHED"));
        assertThat(job().status().status()).contains("エラー");
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 公開結果が不明でも再送せずエラー本文は返さない() {
        expectContainer();
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withServerError().body("mock-token"));
        job().runDue();
        Mockito.verify(events).social(anyString(), eq("UNKNOWN"));
        Mockito.verify(events, Mockito.never()).social(anyString(), eq("PUBLISHED"));
        assertThat(job().status().status()).contains("不明").doesNotContain("mock-token");
        em.clear();
        init();
        assertThat(service.posts()).isEmpty();
        job().runDue();
        var nextHour = hourly(NOON.plus(Duration.ofHours(1)));
        nextHour.runDue();
        assertThat(nextHour.status().enabled()).isFalse();
        var tomorrow = job("2026-12-16", "7", NOON.plus(Duration.ofDays(1)));
        tomorrow.runDue();
        assertThat(tomorrow.status().enabled()).isFalse();
        assertThat(tomorrow.status().nextAt()).isNull();
        assertThat(history.count()).isEqualTo(1);
    }

    @Test
    void 日本時間の開始日と正午から十五分の枠を守り期間外の投稿は繰り越さない() {
        for (String invalid : List.of("", "0", "2", "8", "07", "unlimited")) {
            var unconfigured = job(START, invalid, NOON);
            assertThat(unconfigured.status().enabled()).isFalse();
            unconfigured.runDue();
        }
        for (String invalid : List.of("", "2026-02-30", "2026-1-1")) {
            var unconfigured = job(invalid, "1", NOON);
            assertThat(unconfigured.status().enabled()).isFalse();
            unconfigured.runDue();
        }
        assertThat(job(START, "1", NOON.minusSeconds(1)).status().nextAt()).isEqualTo(NOON.toEpochMilli());
        for (Instant now : List.of(NOON.minus(Duration.ofDays(1)), NOON.minusSeconds(1), NOON.plusSeconds(900),
                NOON.plus(Duration.ofDays(7)))) {
            job(START, "7", now).runDue();
        }
        assertThat(job(START, "1", NOON.plusSeconds(900)).status().enabled()).isFalse();
        var later = job(START, "7", NOON.plusSeconds(900)).status();
        assertThat(later.nextAt()).isEqualTo(NOON.plus(Duration.ofDays(1)).toEpochMilli());
        assertThat(later.avatar()).isEqualTo(job(START, "7", NOON.plus(Duration.ofDays(1))).status().avatar());
        when(writer.isReady()).thenReturn(false);
        assertThat(job().status().enabled()).isFalse();
        job().runDue();
        assertThat(history.count()).isZero();
    }

    @Test
    void 継続運用は開始日が必須で開始前は初回を待つ() {
        for (String invalid : List.of("", "2026-02-30", "2026-1-1")) {
            var job = job(invalid, "continuous", NOON);
            assertThat(job.status().enabled()).isFalse();
            job.runDue();
        }
        var before = job("2027-01-01", "continuous", NOON);
        assertThat(before.status().nextAt()).isEqualTo(Instant.parse("2027-01-01T03:00:00Z").toEpochMilli());
        before.runDue();
        assertThat(history.count()).isZero();
    }

    @Test
    void 継続運用は年をまたいでも初日だけ毎時で八日目以降も正午に一度だけ公開する() {
        var clock = mock(Clock.class);
        when(clock.withZone(ZoneId.of("Asia/Tokyo"))).thenReturn(clock);
        String start = "2026-12-31";
        var job = new InstagramAutomation(service, history, photos, writer, start, "continuous", "9-17", clock);
        var firstNoon = Instant.parse("2026-12-31T03:00:00Z");
        when(clock.millis()).thenReturn(firstNoon.minus(Duration.ofHours(3)).toEpochMilli());
        assertThat(job.status().nextAt()).isEqualTo(clock.millis());
        assertThat(job.status().limit()).isEqualTo(-1);
        assertThat(job.status().plannedCount()).isZero();
        when(clock.millis()).thenReturn(firstNoon.toEpochMilli());
        expectPublished(IMAGE, "テスト & +", 1000);
        job.runDue();
        assertThat(job.status().count()).isEqualTo(1);
        assertThat(job.status().nextAt()).isEqualTo(firstNoon.plus(Duration.ofHours(1)).toEpochMilli());
        graph.verify();
        graph.reset();
        // 同日正午を再起動・期間変更後に重複公開しない。
        job(start, "7", firstNoon).runDue();
        job(start, "continuous", firstNoon).runDue();
        var nextNoon = firstNoon.plus(Duration.ofDays(1));
        when(clock.millis()).thenReturn(nextNoon.minus(Duration.ofHours(12)).toEpochMilli());
        assertThat(job.status().count()).isZero();
        assertThat(job.status().nextAt()).isEqualTo(nextNoon.toEpochMilli());
        for (Instant noon : List.of(firstNoon.plus(Duration.ofDays(7)), Instant.parse("2028-02-29T03:00:00Z"))) {
            int day = 1 + (int) Duration.between(firstNoon, noon).toDays();
            when(clock.millis()).thenReturn(noon.minus(Duration.ofHours(3)).toEpochMilli());
            job.runDue();
            assertThat(job.status().nextAt()).isEqualTo(noon.toEpochMilli());
            when(clock.millis()).thenReturn(noon.toEpochMilli());
            when(writer.write(anyString(), eq(day), anyList(), Mockito.isNull())).thenReturn("原稿" + day);
            expectPublished(IMAGE, "原稿" + day, 1000 + day);
            job.runDue();
            assertThat(job.status().count()).isEqualTo(1);
            assertThat(job.status().nextAt()).isEqualTo(noon.plus(Duration.ofDays(1)).toEpochMilli());
            job(start, "continuous", noon).runDue();
            graph.verify();
            graph.reset();
        }
        assertThat(history.count()).isEqualTo(3);
    }

    @Test
    void 継続運用は八日目も撮影を受け付け再起動後に同じ写真を使って公開する() throws Exception {
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token", history, observations, events, seating, () -> builder);
        seat(5L, "shizuku");
        var noon = NOON.plus(Duration.ofDays(7));
        var open = noon.minusSeconds(300);
        var capture = job(START, "continuous", open);
        assertThat(capture.status().awaitingPhoto()).isTrue();
        capture.receive("demo", "shizuku", 5L, open.toEpochMilli(), jpeg(320, 320));
        var photo = photos.findAll().getFirst();
        expectPublished(DYNAMIC.replace("{photo}", photo.photoId.toString()), "テスト & +", 1000);
        var restarted = job(START, "continuous", noon);
        assertThat(restarted.status().awaitingPhoto()).isFalse();
        restarted.runDue();
        restarted.runDue();
        assertThat(restarted.status().nextAt()).isEqualTo(noon.plus(Duration.ofDays(1)).toEpochMilli());
        assertThat(history.count()).isEqualTo(1);
    }

    @Test
    void 初日の毎時運用は明示した場合だけ有効で未設定や範囲外では送信しない() {
        for (String hours : List.of("0-23", "8-17", "9-18", "17-9", "invalid")) {
            var invalid = new InstagramAutomation(service, history, photos, writer, START, "7", hours, Clock.fixed(NOON, ZoneOffset.UTC));
            assertThat(invalid.status().enabled()).isFalse();
            invalid.runDue();
        }
        var disabled = new InstagramAutomation(service, history, photos, writer, START, "0", "9-17", Clock.fixed(NOON, ZoneOffset.UTC));
        assertThat(disabled.status().enabled()).isFalse();
        disabled.runDue();
        var nine = NOON.minus(Duration.ofHours(3));
        var normal = job(START, "7", nine);
        assertThat(normal.status().firstDayHours()).isEmpty();
        assertThat(normal.status().plannedCount()).isEqualTo(7);
        assertThat(normal.status().nextAt()).isEqualTo(NOON.toEpochMilli());
        normal.runDue();
        var tomorrow = NOON.plus(Duration.ofDays(1));
        for (Instant time : List.of(nine.minusSeconds(1), nine.plusSeconds(900), NOON.plus(Duration.ofHours(6)),
                tomorrow.minus(Duration.ofHours(12)), tomorrow.minus(Duration.ofHours(3)), tomorrow.plus(Duration.ofHours(5)))) {
            hourly(time).runDue();
        }
        assertThat(hourly(nine.plusSeconds(900)).status().nextAt()).isEqualTo(nine.plus(Duration.ofHours(1)).toEpochMilli());
        assertThat(hourly(tomorrow.minus(Duration.ofHours(12))).status().nextAt()).isEqualTo(tomorrow.toEpochMilli());
        var end = new InstagramAutomation(service, history, photos, writer, START, "1", "9-17",
                Clock.fixed(NOON.plus(Duration.ofHours(5)).plusSeconds(900), ZoneOffset.UTC));
        assertThat(end.status().plannedCount()).isEqualTo(9);
        assertThat(end.status().enabled()).isFalse();
        assertThat(history.count()).isZero();
    }

    @Test
    void 初日の九枠と翌日以降の正午六枠で写真と担当を分け再起動や設定変更でも同じ枠に再送しない() throws IOException {
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token", history, observations, events, seating, () -> builder);
        seat(5L, "shizuku");
        seat(6L, "ren");
        when(writer.write(anyString(), anyInt(), anyList(), Mockito.anyLong())).thenAnswer(call -> {
            List<InstagramService.Post> recent = call.getArgument(2);
            assertThat((int) call.getArgument(1)).isEqualTo(Math.max(1, recent.size() - 7));
            return "原稿" + recent.size();
        });
        var nine = NOON.minus(Duration.ofHours(3));
        for (int i = 0; i < 15; i++) {
            var time = i < 9 ? nine.plus(Duration.ofHours(i)) : NOON.plus(Duration.ofDays(i - 8));
            var capture = hourly(time.minusSeconds(300));
            var state = capture.status();
            assertThat(state.firstDayHours()).isEqualTo("9-17");
            assertThat(state.plannedCount()).isEqualTo(15);
            assertThat(state.count()).isEqualTo(i);
            assertThat(state.nextAt()).isEqualTo(time.toEpochMilli());
            assertThat(state.photoOpenAt()).isEqualTo(time.minusSeconds(300).toEpochMilli());
            assertThat(state.photoCloseAt()).isEqualTo(time.plusSeconds(840).toEpochMilli());
            assertThat(state.awaitingPhoto()).isTrue();
            assertThat(state.seatId()).isNull();
            String avatar = i % 2 == 0 ? "shizuku" : "ren";
            long seatId = i % 2 == 0 ? 5L : 6L;
            if (i > 0) {
                int previous = i - 1;
                assertThatThrownBy(() -> capture.receive("demo", avatar, seatId, state.photoOpenAt(), distinctPhoto(previous)))
                        .hasFieldOrPropertyWithValue("code", "IG-DUPLICATE");
                assertThat(capture.status().awaitingPhoto()).isTrue();
            }
            capture.receive("demo", avatar, seatId, state.photoOpenAt(), distinctPhoto(i));
            assertThat(capture.status().awaitingPhoto()).isFalse();
            assertThat(capture.status().seatId()).isEqualTo(seatId);
            capture.runDue();
            var photo = photos.findAll().stream().filter(p -> capture.photo(p.photoId).isPresent()).findFirst().orElseThrow();
            assertThat(history.existsById(photo.slot)).isFalse();
            expectPublished(DYNAMIC.replace("{photo}", photo.photoId.toString()), "原稿" + i, 1000 + i);
            var due = hourly(time);
            due.runDue();
            hourly(time.plusSeconds(899)).runDue();
            if (time.equals(NOON)) {
                assertThat(job().status().count()).isEqualTo(1);
                job().runDue();
            }
            assertThat(due.status().count()).isEqualTo(i + 1);
            var row = history.findById(photo.slot).orElseThrow();
            assertThat(row.avatar).isEqualTo(avatar);
            assertThat(row.publishedAt).isEqualTo(time.toEpochMilli());
            assertThat(row.caption).isEqualTo("原稿" + i);
            graph.verify();
            graph.reset();
        }
        assertThat(history.count()).isEqualTo(15);
        assertThat(photos.count()).isEqualTo(15);
        // 撮り直しで却下した14枚と同じ枠の再実行は完了件数を増やさない。
        Mockito.verify(events, Mockito.times(15)).social(anyString(), eq("PHOTO"), Mockito.isNull(), Mockito.anyLong());
        Mockito.verify(events, Mockito.times(15)).social(anyString(), eq("CODEX_DONE"), Mockito.isNull(), Mockito.anyLong());
        assertThat(hourly(NOON.plus(Duration.ofDays(6))).status().nextAt()).isNull();
    }

    @Test
    void 毎時運用では枠を過ぎた画像や受付IDが違う画像は受け取らず次の枠を待つ() throws IOException {
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token", history, observations, events, seating, () -> builder);
        seat(5L, "shizuku");
        var nine = NOON.minus(Duration.ofHours(3));
        var original = hourly(nine).status().photoOpenAt();
        assertThat(hourly(nine.minusSeconds(301)).status().awaitingPhoto()).isFalse();
        assertThat(hourly(nine.plusSeconds(839)).status().awaitingPhoto()).isTrue();
        var missed = hourly(nine.plusSeconds(840));
        assertThat(missed.status().awaitingPhoto()).isFalse();
        assertThat(missed.status().nextAt()).isEqualTo(nine.plus(Duration.ofHours(1)).toEpochMilli());
        missed.runDue();
        var next = hourly(nine.plus(Duration.ofHours(1)));
        assertThat(next.status().awaitingPhoto()).isTrue();
        assertThatThrownBy(() -> next.receive("demo", "shizuku", 5L, original, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        assertThatThrownBy(() -> next.receive("demo", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        next.runDue();
        assertThat(history.count()).isZero();
        assertThat(photos.count()).isZero();
    }

    @Test
    void 前枠と同じ原稿なら公開せず同じ枠では再度生成しない() {
        expectPublished(IMAGE, "テスト & +", 1000);
        expectAccount();
        hourly(NOON).runDue();
        var next = hourly(NOON.plus(Duration.ofHours(1)));
        next.runDue();
        next.runDue();
        assertThat(next.status().status()).contains("エラー");
        assertThat(next.status().count()).isEqualTo(1);
        assertThat(next.status().nextAt()).isEqualTo(NOON.plus(Duration.ofHours(2)).toEpochMilli());
        assertThat(history.count()).isEqualTo(2);
    }

    @Test
    void 原稿生成中は担当を返し失敗したら再試行しない() {
        expectAccount();
        String author = job().status().avatar();
        when(writer.write(eq(author), eq(1), anyList(), Mockito.isNull())).thenAnswer(call -> {
            var active = job().status();
            assertThat(active.running()).isTrue();
            assertThat(active.avatar()).isEqualTo(author);
            throw new IllegalStateException("mock-token");
        });
        job().runDue();
        job().runDue();
        assertThat(job().status().running()).isFalse();
        assertThat(job().status().status()).contains("エラー").doesNotContain("mock-token");
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 公開送信中に再起動した場合も次の運用を停止する() {
        var old = new InstagramPost(UUID.randomUUID(), "123");
        old.stage = InstagramPost.Stage.PUBLISHING;
        history.saveAndFlush(old);
        em.clear();
        job().runDue();
        assertThat(job().status().enabled()).isFalse();
        assertThat(job().status().status()).contains("不明");
        assertThat(history.count()).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"nukumo", "komugi", "shizuku", "momone", "ren", "marin"})
    void 許可済みの担当キャラだけを画像ファイル名に展開する(String avatar) throws InterruptedException {
        String url = "https://example.org/static/pov-{avatar}.jpg";
        service = new InstagramService(true, "instagram", "123", "demo", url, "mock-token", history, observations, events, seating, () -> builder);
        assertThat(service.preview().imageUrl()).isEqualTo(url);
        expectImage("https://example.org/static/pov-" + avatar + ".jpg");
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        assertThat(service.prepareImage(avatar, "テスト & +", null)).isEqualTo("456");
    }

    @Test
    void 投稿時は保存済みの実績だけを翌日の担当へ渡す() {
        var prior = storedPost("123", "789", 1);
        prior.caption = "前日の投稿";
        prior.publishedAt = NOON.toEpochMilli();
        prior.reach = 200L;
        expectAccount();
        expectImage(IMAGE);
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"987\"}", MediaType.APPLICATION_JSON));
        String author = job(START, "7", NOON.plus(Duration.ofDays(1))).status().avatar();
        when(writer.write(eq(author), eq(2), anyList(), Mockito.isNull())).thenAnswer(call -> {
            List<InstagramService.Post> recent = call.getArgument(2);
            assertThat(recent).hasSize(1);
            assertThat(recent.getFirst().caption()).isEqualTo("前日の投稿");
            assertThat(recent.getFirst().reach()).isEqualTo(200);
            return "テスト & +";
        });
        var tomorrow = job(START, "7", NOON.plus(Duration.ofDays(1)).plusSeconds(899));
        tomorrow.runDue();
        assertThat(service.posts().getFirst().mediaId()).isEqualTo("987");
        assertThat(service.posts().getFirst().avatar()).isEqualTo(author);
    }

    private void seat(long id, String avatar) {
        var account = new Account("worker" + id, "unused", false);
        account.avatar = avatar;
        em.persist(account);
        em.persistAndFlush(new Seating(account.accountId, id, NOON));
    }

    // 投稿枠テストでは64通りの異なる画像を用意する。1色の差でも平均差が閾値を上回る。
    private ByteArrayInputStream distinctPhoto(int index) throws IOException {
        var image = new BufferedImage(320, 320, BufferedImage.TYPE_INT_RGB);
        var g = image.createGraphics();
        g.setColor(new java.awt.Color(index % 4 * 80, index / 4 % 4 * 80, index / 16 * 80));
        g.fillRect(0, 0, 320, 320);
        g.dispose();
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        return new ByteArrayInputStream(bytes.toByteArray());
    }

    private ByteArrayInputStream jpeg(int w, int h) throws IOException {
        var image = new BufferedImage(w, h, BufferedImage.TYPE_INT_RGB);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        bytes.write("trailing-test".getBytes(java.nio.charset.StandardCharsets.UTF_8));
        return new ByteArrayInputStream(bytes.toByteArray());
    }

    private void enablePhotoWriter() {
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token",
                history, observations, events, seating, () -> builder);
        when(writer.usesCodex()).thenReturn(true);
        seat(5L, "shizuku");
    }

    private void receivePhoto(InstagramAutomation automation) throws IOException {
        var state = automation.status();
        assertThat(state.awaitingPhoto()).isTrue();
        automation.receive("demo", "shizuku", 5L, state.photoOpenAt(), jpeg(400, 320));
        em.clear();
    }

    private static InstagramWriter.PhotoDraft draft(String caption) {
        return new InstagramWriter.PhotoDraft("窓際の机に青い丸がある", caption,
                "しずくの目線で投稿文を作成", "実測待ち。職場の様子を伝える。");
    }

    @Test
    void 写真原稿は投稿先の照合後に該当枠の検査済み画像を渡し同じ写真と生成文を一度だけ公開する() throws IOException {
        enablePhotoWriter();
        var due = photoJob("demo");
        due.runDue();
        assertThat(history.count()).isZero();
        var previous = storedPost("123", "777", 1);
        previous.caption = "前回の投稿";
        history.saveAndFlush(previous);
        receivePhoto(due);
        var photo = photos.findAll().getFirst();
        assertThat(new String(photo.jpeg, java.nio.charset.StandardCharsets.ISO_8859_1)).doesNotContain("trailing-test");
        String caption = "しずくです。\n窓の明かりでデスクが明るく見えるね。\n\n#バーチャルオフィス #しずく";
        when(writer.writeFromPhoto(eq("shizuku"), eq(1), anyList(), eq(5L), Mockito.any(byte[].class))).thenAnswer(call -> {
            assertThat(due.status().status()).contains("写真");
            List<InstagramService.Post> recent = call.getArgument(2);
            assertThat(recent).extracting(InstagramService.Post::caption).containsExactly("前回の投稿");
            assertThat(call.getArgument(4, byte[].class)).isEqualTo(photo.jpeg);
            return draft(caption);
        });
        expectPublished(DYNAMIC.replace("{photo}", photo.photoId.toString()), caption, 999);
        due.runDue();
        photoJob("demo").runDue();
        hourly(NOON).runDue();
        var post = history.findById(photo.slot).orElseThrow();
        assertThat(post.stage).isEqualTo(InstagramPost.Stage.PUBLISHED);
        assertThat(post.caption).isEqualTo(caption);
        assertThat(post.mediaId).isEqualTo("999");
        Mockito.verify(writer).writeFromPhoto(eq("shizuku"), eq(1), anyList(), eq(5L), eq(photo.jpeg));
        Mockito.verify(writer, Mockito.never()).write(anyString(), anyInt(), anyList(), Mockito.nullable(Long.class));
    }

    @Test
    void 署名付き中継ではCLIと同じ写真を渡し公開先にはAWSが発行したURLだけを使う() throws IOException {
        enablePhotoWriter();
        UUID publicId = UUID.randomUUID();
        var received = new java.util.concurrent.atomic.AtomicReference<byte[]>();
        service = new InstagramService(true, "instagram", "123", "demo", InstagramService.RELAY, "mock-token",
                history, observations, events, seating, () -> builder, jpeg -> {
                    assertThat(received.compareAndSet(null, jpeg)).isTrue();
                    return publicId;
                });
        var due = photoJob("demo");
        receivePhoto(due);
        var photo = photos.findAll().getFirst();
        assertThat(due.photo(photo.photoId)).isEmpty();
        String text = "しずくです。\n机の上に積まれた資料に付箋を貼ります。";
        when(writer.writeFromPhoto(eq("shizuku"), eq(1), anyList(), eq(5L), eq(photo.jpeg))).thenReturn(draft(text));
        expectPublished(InstagramService.RELAY.replace("{photo}", publicId.toString()), text, 999);
        due.runDue();
        due.runDue();
        assertThat(received.get()).isEqualTo(photo.jpeg);
        assertThat(service.posts().getFirst().caption()).isEqualTo(text);
        Mockito.verify(events, Mockito.never()).published(Mockito.any());
        Mockito.verify(events).social("shizuku", "PUBLISHED", null, 5L);
    }

    @Test
    void 常駐版はPCに着席者がいなくても8日目にAWSの分身だけを撮影し公開前に再照合する(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws IOException {
        var clock = Clock.fixed(NOON.plus(Duration.ofDays(7)), ZoneOffset.UTC);
        var office = Mockito.mock(InstagramOfficeClient.class);
        var camera = Mockito.mock(InstagramCamera.class);
        var worker = new InstagramOfficeClient.Worker(6L, "shizuku", "chef");
        when(office.enabled()).thenReturn(true);
        when(office.workers()).thenReturn(List.of(worker));
        when(camera.capture(worker, List.of(worker))).thenReturn(jpeg(640, 640).readAllBytes());
        when(writer.usesCodex()).thenReturn(true);
        when(writer.writeFromPhoto(eq("shizuku"), eq(8), anyList(), eq(6L), Mockito.any(byte[].class)))
                .thenReturn(draft("テスト & +"));
        UUID publicId = UUID.randomUUID();
        service = new InstagramService(true, "instagram", "123", "demo", InstagramService.RELAY, "mock-token",
                history, observations, events, seating, () -> builder, bytes -> publicId);
        service.connectOffice(office);
        var due = new InstagramAutomation(service, history, photos, writer, START, "continuous", "", "demo", clock);
        due.background = "publish";
        var workerJob = new InstagramBackground(office, camera, due, service, "publish", clock, dir);
        expectAccount();
        expectImage(InstagramService.RELAY.replace("{photo}", publicId.toString()));
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expectAccount();
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"982\"}", MediaType.APPLICATION_JSON));
        workerJob.tick();
        workerJob.tick();
        due.runDue();
        Mockito.verify(camera).capture(worker, List.of(worker));
        assertThat(service.posts()).hasSize(1);
        assertThat(service.posts().getFirst().mediaId()).isEqualTo("982");
        assertThat(service.posts().getFirst().avatar()).isEqualTo("shizuku");
        var expected = draft("テスト & +");
        Mockito.verify(events).social("shizuku", "PHOTO", null, 6L);
        Mockito.verify(events).social("shizuku", "CODEX_DONE", null, 6L);
        Mockito.verify(events).published(new InstagramOffice.Report(6L, "shizuku", clock.millis(),
                expected.observation(), expected.guidance(), expected.caption(), expected.instruction(), publicId));
        Mockito.verify(events, Mockito.never()).social("shizuku", "PUBLISHED", null, 6L);
    }

    private static final Instant FIRST_NINE = Instant.parse("2026-12-17T09:00:00+09:00");
    private static final InstagramOfficeClient.Worker REPORTER = new InstagramOfficeClient.Worker(6L, "shizuku", "chef");
    private static final UUID WEEK_RELAY = UUID.randomUUID();

    private InstagramOfficeClient weekOffice() {
        var office = mock(InstagramOfficeClient.class);
        when(office.enabled()).thenReturn(true);
        when(office.workers()).thenReturn(List.of(REPORTER));
        when(writer.usesCodex()).thenReturn(true);
        service = new InstagramService(true, "instagram", "123", "demo", InstagramService.RELAY, "mock-token",
                history, observations, events, seating, () -> builder, bytes -> WEEK_RELAY);
        service.connectOffice(office);
        return office;
    }

    private InstagramAutomation firstWeek(Clock clock) {
        var job = new InstagramAutomation(service, history, photos, writer, "2026-12-17", "continuous", "", "demo", clock);
        job.background = "publish";
        job.firstWeekHours = "9-17";
        return job;
    }

    @Test
    void 同じ時間の撮影と原稿と公開と二人の計測が全て別席になり公開は一回だけ(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws IOException {
        var office = weekOffice();
        var roster = List.of(REPORTER, new InstagramOfficeClient.Worker(2L, "nukumo", "none"),
                new InstagramOfficeClient.Worker(4L, "ren", "suit"), new InstagramOfficeClient.Worker(7L, "komugi", "none"),
                new InstagramOfficeClient.Worker(8L, "momone", "none"));
        var clock = Clock.fixed(FIRST_NINE, ZoneOffset.UTC);
        var team = InstagramTeam.forSlot(roster.stream().map(InstagramTeam.Member::new).toList(), clock.millis());
        var photo = team.photographer();
        var author = team.writer();
        var publisher = team.publisher();
        when(office.workers()).thenReturn(roster.reversed()).thenReturn(roster);
        var camera = mock(InstagramCamera.class);
        var shooter = roster.stream().filter(w -> w.seatId().equals(photo.seatId())).findFirst().orElseThrow();
        when(camera.capture(shooter, roster)).thenReturn(jpeg(320, 320).readAllBytes());
        var generated = draft("テスト & +");
        when(writer.writeForPhotographer(eq(photo.avatar()), eq(1), anyList(), eq(author), Mockito.any(byte[].class)))
                .thenReturn(generated);
        var due = firstWeek(clock);
        var worker = new InstagramBackground(office, camera, due, service, "publish", clock, dir);
        expectCounts(120);
        expectAccount();
        expectImage(InstagramService.RELAY.replace("{photo}", WEEK_RELAY.toString()));
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expectAccount();
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"995\"}", MediaType.APPLICATION_JSON));
        service.refreshDue(FIRST_NINE);
        worker.tick();
        worker.tick();
        var analysis = new EventBus.Analysis(team.analyst().avatar(), team.analyst().seatId(), team.partner().avatar(),
                team.partner().seatId(), clock.millis());
        var steps = Mockito.inOrder(events, camera);
        steps.verify(events).analysis(analysis, "ANALYZING", null);
        steps.verify(events).analysis(analysis, "MEASURED", null);
        steps.verify(events).social(photo.avatar(), "CAPTURING", null, photo.seatId());
        steps.verify(camera).capture(shooter, roster);
        steps.verify(events).social(photo.avatar(), "PHOTO", null, photo.seatId());
        steps.verify(events).social(publisher.avatar(), "CHECKING", null, publisher.seatId());
        steps.verify(events).social(author.avatar(), "WRITING", null, author.seatId());
        steps.verify(events).social(author.avatar(), "CODEX_DONE", null, author.seatId());
        steps.verify(events).social(publisher.avatar(), "PREPARING", null, publisher.seatId());
        steps.verify(events).social(publisher.avatar(), "PUBLISHING", null, publisher.seatId());
        steps.verify(events).published(new InstagramOffice.Report(publisher.seatId(), publisher.avatar(), clock.millis(),
                generated.observation(), generated.guidance(), generated.caption(), generated.instruction(), WEEK_RELAY, photo, author));
        Mockito.verifyNoMoreInteractions(events, camera);
        assertThat(service.posts()).hasSize(1);
        assertThat(service.posts().getFirst().avatar()).isEqualTo(photo.avatar());
    }

    @ParameterizedTest
    @ValueSource(strings = {"公開失敗", "結果不明", "通知失敗", "送信対象外"})
    void 公開が確定した業務だけを通知し通知失敗でも再投稿しない(String mode) throws IOException {
        weekOffice();
        var job = firstWeek(Clock.fixed(FIRST_NINE, ZoneOffset.UTC));
        long openAt = job.status().photoOpenAt();
        job.receive("demo", "shizuku", 6L, openAt, jpeg(320, 320));
        String caption = "テスト & +";
        var generated = mode.equals("送信対象外")
                ? new InstagramWriter.PhotoDraft("3番席の写真", caption, "原稿を作成", "実測待ち") : draft(caption);
        when(writer.writeFromPhoto(eq("shizuku"), eq(1), anyList(), eq(6L), Mockito.any(byte[].class)))
                .thenReturn(generated);
        expectAccount();
        if (!mode.equals("公開失敗")) {
            expectImage(InstagramService.RELAY.replace("{photo}", WEEK_RELAY.toString()), caption);
            expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
            expectAccount();
            var publish = expect(HttpMethod.POST, "/123/media_publish");
            if (mode.equals("結果不明")) publish.andRespond(withServerError());
            else publish.andRespond(withSuccess("{\"id\":\"991\"}", MediaType.APPLICATION_JSON));
        }
        if (mode.equals("通知失敗"))
            Mockito.doThrow(new IllegalStateException()).when(events).published(Mockito.any());
        var team = InstagramTeam.forSlot(List.of(new InstagramTeam.Member(REPORTER)), FIRST_NINE.toEpochMilli());
        job.runBackgroundDue(openAt, team, () -> !mode.equals("公開失敗"));
        job.runBackgroundDue(openAt, team, () -> true);
        var expected = switch (mode) {
            case "公開失敗" -> InstagramPost.Stage.SKIPPED;
            case "結果不明" -> InstagramPost.Stage.UNKNOWN;
            default -> InstagramPost.Stage.PUBLISHED;
        };
        assertThat(history.findAll()).extracting(p -> p.stage).containsExactly(expected);
        Mockito.verify(events).social("shizuku", "PHOTO", null, 6L);
        Mockito.verify(events, Mockito.times(mode.equals("公開失敗") ? 0 : 1)).social("shizuku", "CODEX_DONE", null, 6L);
        Mockito.verify(events, Mockito.times(mode.equals("通知失敗") ? 1 : 0)).published(Mockito.any());
        Mockito.verify(events, Mockito.times(mode.equals("送信対象外") ? 1 : 0))
                .social("shizuku", "PUBLISHED", null, 6L);
    }

    @Test
    void 業務記録は他の進捗と同じ順に送信し応答がなくても別の完了通知を重ねない() {
        var office = mock(InstagramOfficeClient.class);
        when(office.enabled()).thenReturn(true);
        var report = new InstagramOffice.Report(6L, "shizuku", System.currentTimeMillis(),
                "窓際の机", "実測待ち", "投稿本文", "しずくの目線で", WEEK_RELAY);
        Mockito.doThrow(new IllegalStateException()).when(office).report(report);
        var bus = new EventBus();
        try {
            bus.connectOffice(office);
            bus.social("shizuku", "PUBLISHING", null, 6L);
            bus.published(report);
            bus.social("ren", "PHOTO", null, 1L);
            var ordered = Mockito.inOrder(office);
            ordered.verify(office, Mockito.timeout(3000)).send("shizuku", 6L, "PUBLISHING", null, null, null, null);
            ordered.verify(office, Mockito.timeout(3000)).report(report);
            ordered.verify(office, Mockito.timeout(3000)).send("ren", 1L, "PHOTO", null, null, null, null);
            Mockito.verify(office, Mockito.never()).send("shizuku", 6L, "PUBLISHED", null, null, null, null);
        } finally {
            bus.close();
        }
    }

    @Test
    void 常駐版は十二月十七日から七日間だけ毎日九枠を一度ずつ公開し二十四日以降は正午だけに戻る(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws IOException {
        var office = weekOffice();
        var camera = mock(InstagramCamera.class);
        var eighthNoon = Instant.parse("2026-12-24T12:00:00+09:00");
        // 12/17～23の63枠と、12/24の正午。固定の開始日を保持したまま、各枠で常駐処理を作り直す。
        for (int i = 0; i < 64; i++) {
            when(camera.capture(REPORTER, List.of(REPORTER))).thenReturn(distinctPhoto(i).readAllBytes());
            int day = i / 9 + 1;
            var at = i == 63 ? eighthNoon : FIRST_NINE.plus(Duration.ofDays(day - 1)).plus(Duration.ofHours(i % 9));
            var clock = Clock.fixed(at, ZoneOffset.UTC);
            var job = firstWeek(clock);
            var state = job.status();
            assertThat(state.awaitingPhoto()).as("撮影枠 %s", at).isTrue();
            assertThat(state.photoOpenAt()).isEqualTo(at.minusSeconds(300).toEpochMilli());
            assertThat(state.count()).isEqualTo(i % 9);
            String caption = "今週のオフィス " + i;
            when(writer.writeFromPhoto(eq("shizuku"), eq(day), anyList(), eq(6L), Mockito.any(byte[].class)))
                    .thenReturn(draft(caption));
            expectAccount();
            expectImage(InstagramService.RELAY.replace("{photo}", WEEK_RELAY.toString()), caption);
            expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
            expectAccount();
            expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess(
                    "{\"id\":\"" + (5000 + i) + "\"}", MediaType.APPLICATION_JSON));
            var worker = new InstagramBackground(office, camera, job, service, "publish", clock, dir);
            worker.tick();
            worker.tick();
            graph.verify();
            graph.reset();
            assertThat(job.status().count()).isEqualTo(i % 9 + 1);
            if (i % 9 == 3 || i == 63) {
                // 正午は従来の日次設定で再起動しても同一枠。
                var daily = new InstagramAutomation(service, history, photos, writer, "2026-12-17", "continuous", "", "demo", clock);
                daily.background = "publish";
                assertThat(daily.status().awaitingPhoto()).isFalse();
                assertThat(daily.status().nextAt()).isEqualTo(at.plus(Duration.ofDays(1)).toEpochMilli());
            }
            if (i == 62) assertThat(job.status().nextAt()).isEqualTo(eighthNoon.toEpochMilli());
            if (i == 63) assertThat(job.status().nextAt()).isEqualTo(eighthNoon.plus(Duration.ofDays(1)).toEpochMilli());
        }
        Mockito.verify(camera, Mockito.times(64)).capture(REPORTER, List.of(REPORTER));
        assertThat(history.count()).isEqualTo(64);
    }

    @Test
    void AWSに出勤者がいない日や九時の欠席を繰り越さず初週の終了日も延ばさない(
            @org.junit.jupiter.api.io.TempDir java.nio.file.Path dir) throws IOException {
        var office = weekOffice();
        when(office.workers()).thenReturn(List.of());
        var camera = mock(InstagramCamera.class);
        for (int i = 0; i < 9; i++) {
            var clock = Clock.fixed(FIRST_NINE.plus(Duration.ofHours(i)), ZoneOffset.UTC);
            new InstagramBackground(office, camera, firstWeek(clock), service, "publish", clock, dir).tick();
        }
        var secondNine = FIRST_NINE.plus(Duration.ofDays(1));
        var nine = Clock.fixed(secondNine, ZoneOffset.UTC);
        new InstagramBackground(office, camera, firstWeek(nine), service, "publish", nine, dir).tick();
        Mockito.verify(office, Mockito.times(10)).workers();
        when(office.workers()).thenReturn(List.of(REPORTER));
        var deadline = Clock.fixed(secondNine.plusSeconds(840), ZoneOffset.UTC);
        var missed = firstWeek(deadline);
        new InstagramBackground(office, camera, missed, service, "publish", deadline, dir).tick();
        assertThat(missed.status().awaitingPhoto()).isFalse();
        assertThat(missed.status().nextAt()).isEqualTo(secondNine.plus(Duration.ofHours(1)).toEpochMilli());
        var eighthNine = Clock.fixed(FIRST_NINE.plus(Duration.ofDays(7)), ZoneOffset.UTC);
        var daily = firstWeek(eighthNine);
        new InstagramBackground(office, camera, daily, service, "publish", eighthNine, dir).tick();
        assertThat(daily.status().nextAt()).isEqualTo(Instant.parse("2026-12-24T12:00:00+09:00").toEpochMilli());
        Mockito.verifyNoInteractions(camera);
        assertThat(photos.count()).isZero();
        assertThat(history.count()).isZero();
    }

    @Test
    void 初週の時間帯や運用設定に矛盾があれば受領済みの正午の写真も公開しない() throws IOException {
        weekOffice();
        var clock = Clock.fixed(FIRST_NINE.plus(Duration.ofHours(3)), ZoneOffset.UTC);
        var noon = firstWeek(clock);
        long openAt = noon.status().photoOpenAt();
        noon.receive("demo", "shizuku", 6L, openAt, jpeg(320, 320));
        for (String[] config : new String[][] {
                {"publish", "continuous", "", "9-18"}, {"publish", "continuous", "", "8-17"},
                {"publish", "continuous", "", "invalid"}, {"publish", "continuous", "9-17", "9-17"},
                {"publish", "1", "", "9-17"}, {"publish", "7", "", "9-17"},
                {"publish", "0", "", "9-17"}, {"preview", "continuous", "", "9-17"},
                {"", "continuous", "", "9-17"}
        }) {
            var invalid = new InstagramAutomation(service, history, photos, writer, "2026-12-17", config[1], config[2], "demo", clock);
            invalid.background = config[0];
            invalid.firstWeekHours = config[3];
            assertThat(invalid.status().enabled()).as("運用設定 %s", String.join("/", config)).isFalse();
            invalid.runDue();
            invalid.runBackgroundDue(openAt, InstagramTeam.forSlot(List.of(new InstagramTeam.Member(REPORTER)), clock.millis()), () -> true);
        }
        assertThat(history.count()).isZero();
    }

    @Test
    void 中継先は鍵と写真原稿を必要とし転送失敗時には公開しない() throws IOException {
        enablePhotoWriter();
        service = new InstagramService(true, "instagram", "123", "demo", InstagramService.RELAY, "mock-token",
                history, observations, events, seating, () -> builder);
        assertThat(service.preview().enabled()).isFalse();
        service = new InstagramService(true, "instagram", "123", "demo", InstagramService.RELAY, "mock-token",
                history, observations, events, seating, () -> builder, jpeg -> { throw new IllegalStateException(); });
        assertThat(photoJob("").status().enabled()).isFalse();
        var due = photoJob("demo");
        receivePhoto(due);
        expectAccount();
        when(writer.writeFromPhoto(eq("shizuku"), eq(1), anyList(), eq(5L), Mockito.any(byte[].class))).thenReturn(draft("原稿"));
        due.runDue();
        assertThat(history.findAll().getFirst().stage).isEqualTo(InstagramPost.Stage.SKIPPED);
        assertThat(service.posts()).isEmpty();
    }

    @Test
    void 写真用の投稿先不一致やCLI無効や固定画像では受付と実行を止める() throws IOException {
        var fixed = service;
        enablePhotoWriter();
        var openAt = photoJob("demo").status().photoOpenAt();
        assertThatThrownBy(() -> photoJob("other").receive("demo", "shizuku", 5L, openAt, jpeg(400, 320)))
                .hasFieldOrPropertyWithValue("code", "IG-SLOT");
        assertThat(photos.count()).isZero();
        receivePhoto(photoJob("demo"));
        for (String target : List.of("other", "@demo", "DEMO", "demo ", "true", "false")) {
            var invalid = photoJob(target);
            assertThat(invalid.status().enabled()).isFalse();
            assertThat(invalid.status().awaitingPhoto()).isFalse();
            assertThat(invalid.status().status()).contains("停止中");
            invalid.runDue();
        }
        when(writer.usesCodex()).thenReturn(false);
        assertThat(photoJob("demo").status().enabled()).isFalse();
        photoJob("demo").runDue();
        when(writer.usesCodex()).thenReturn(true);
        service = fixed;
        assertThat(photoJob("demo").status().enabled()).isFalse();
        photoJob("demo").runDue();
        assertThat(history.count()).isZero();
        Mockito.verify(writer, Mockito.never()).writeFromPhoto(anyString(), anyInt(), anyList(), Mockito.nullable(Long.class),
                Mockito.nullable(byte[].class));
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  "})
    void 写真用の投稿先が空欄ならCLIを使っていても従来どおり画像なしで原稿を作る(String target) throws IOException {
        enablePhotoWriter();
        var due = photoJob(target);
        receivePhoto(due);
        var photo = photos.findAll().getFirst();
        expectPublished(DYNAMIC.replace("{photo}", photo.photoId.toString()), "テスト & +", 999);
        due.runDue();
        Mockito.verify(writer).write(eq("shizuku"), eq(1), anyList(), eq(5L));
        Mockito.verify(writer, Mockito.never()).writeFromPhoto(anyString(), anyInt(), anyList(), Mockito.nullable(Long.class),
                Mockito.nullable(byte[].class));
    }

    @ParameterizedTest
    @ValueSource(strings = {"照合失敗", "写真消失", "生成失敗", "本文重複", "空欄"})
    void 写真原稿の失敗時は別方式に切り替えず再送もしない(String reason) throws IOException {
        enablePhotoWriter();
        var due = photoJob("demo");
        var previous = storedPost("123", "777", 1);
        previous.caption = "前回の投稿";
        history.saveAndFlush(previous);
        receivePhoto(due);
        var photo = photos.findAll().getFirst();
        if (reason.equals("照合失敗")) {
            expect(HttpMethod.GET, ME).andRespond(withSuccess(
                    "{\"user_id\":\"123\",\"username\":\"other\"}", MediaType.APPLICATION_JSON));
        } else if (reason.equals("写真消失")) {
            expect(HttpMethod.GET, ME).andExpect(request -> photos.deleteAllInBatch()).andRespond(withSuccess(
                    "{\"user_id\":\"123\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
        } else {
            expectAccount();
        }
        when(writer.writeFromPhoto(anyString(), anyInt(), anyList(), Mockito.anyLong(), Mockito.any(byte[].class)))
                .thenAnswer(call -> switch (reason) {
                    case "生成失敗" -> throw new IllegalStateException("private");
                    case "本文重複" -> draft("前回の投稿");
                    case "空欄" -> draft(" ");
                    default -> throw new AssertionError("照合に成功した写真だけを送信");
                });
        due.runDue();
        photoJob("demo").runDue();
        hourly(NOON).runDue();
        var row = history.findById(photo.slot).orElseThrow();
        assertThat(row.stage).isEqualTo(InstagramPost.Stage.SKIPPED);
        assertThat(row.publishedAt).isNull();
        assertThat(due.status().status()).contains("エラー").doesNotContain("private");
        Mockito.verify(events).social("shizuku", "PHOTO", null, 5L);
        Mockito.verify(events, Mockito.never()).social("shizuku", "CODEX_DONE", null, 5L);
        Mockito.verify(writer, Mockito.never()).write(anyString(), anyInt(), anyList(), Mockito.nullable(Long.class));
        int calls = reason.equals("照合失敗") || reason.equals("写真消失") ? 0 : 1;
        Mockito.verify(writer, Mockito.times(calls)).writeFromPhoto(anyString(), anyInt(), anyList(),
                Mockito.nullable(Long.class), Mockito.nullable(byte[].class));
    }

    @Test
    void 当番の写真だけを受け付け再符号化して正午以降に限り投稿する() throws IOException {
        assertThat(job().status().awaitingPhoto()).isFalse();
        assertThatThrownBy(() -> job().receive("demo", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token", history, observations, events, seating, () -> builder);
        var early = job(START, "7", NOON.minusSeconds(301));
        assertThat(early.status().awaitingPhoto()).isFalse();
        var window = job(START, "7", NOON.minusSeconds(300));
        assertThat(window.status().awaitingPhoto()).isTrue();
        assertThat(window.status().avatar()).isNull();
        assertThatThrownBy(() -> window.receive("demo", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        seat(5L, "shizuku");
        seat(6L, "ren");
        assertThatThrownBy(() -> window.receive("other", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        assertThatThrownBy(() -> window.receive("demo", "ren", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        window.receive("demo", "shizuku", 5L, null, jpeg(1080, 1080));
        Mockito.verify(events).social("shizuku", "PHOTO", null, 5L);
        assertThat(window.status().avatar()).isEqualTo("shizuku");
        assertThat(window.status().seatId()).isEqualTo(5L);
        assertThatThrownBy(() -> window.receive("demo", "ren", 6L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        window.runDue();
        assertThat(history.count()).isZero();
        assertThat(window.status().awaitingPhoto()).isFalse();
        assertThatThrownBy(() -> window.receive("demo", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        em.clear();
        var photo = photos.findAll().getFirst();
        assertThat(photo.photoId).isNotEqualTo(photo.slot);
        assertThat(job().photo(UUID.randomUUID())).isEmpty();
        byte[] clean = job().photo(photo.photoId).orElseThrow();
        assertThat(ImageIO.read(new ByteArrayInputStream(clean)).getWidth()).isEqualTo(1080);
        assertThat(new String(clean, java.nio.charset.StandardCharsets.ISO_8859_1)).doesNotContain("trailing-test");
        expectAccount();
        expectImage(DYNAMIC.replace("{photo}", photo.photoId.toString()));
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"987\"}", MediaType.APPLICATION_JSON));
        job().runDue();
        job().runDue();
        assertThat(service.posts().getFirst().mediaId()).isEqualTo("987");
        assertThat(service.posts().getFirst().avatar()).isEqualTo("shizuku");
        Mockito.verify(writer).write(eq("shizuku"), eq(1), anyList(), eq(5L));
        Mockito.verify(events).social("shizuku", "PUBLISHED", null, 5L);
        assertThat(job().status().seatId()).isEqualTo(5L);
        var expired = job(START, "7", NOON.plusSeconds(1500));
        assertThat(expired.status().seatId()).isNull();
        assertThat(expired.photo(photo.photoId)).isEmpty();
        expired.purgePhotos();
        assertThat(photos.count()).isZero();
        assertThat(history.count()).isEqualTo(1);
    }

    @Test
    void 壊れた画像や過大な画像や期限外は拒否し写真なしで投稿しない() throws IOException {
        service = new InstagramService(true, "instagram", "123", "demo", DYNAMIC, "mock-token", history, observations, events, seating, () -> builder);
        seat(5L, "shizuku");
        for (var invalid : List.of(jpeg(319, 320), jpeg(1441, 1441), jpeg(1080, 320), jpeg(320, 1080),
                new ByteArrayInputStream(new byte[8]), new ByteArrayInputStream(new byte[2 * 1024 * 1024 + 1]))) {
            assertThatThrownBy(() -> job().receive("demo", "shizuku", 5L, null, invalid)).hasFieldOrPropertyWithValue("code", "IG-PHOTO");
        }
        assertThat(job(START, "1", NOON.plusSeconds(839)).status().awaitingPhoto()).isTrue();
        var late = job(START, "1", NOON.plusSeconds(840));
        assertThat(late.status().awaitingPhoto()).isFalse();
        assertThatThrownBy(() -> late.receive("demo", "shizuku", 5L, null, jpeg(320, 320))).hasFieldOrPropertyWithValue("code", "IG-SLOT");
        job().runDue();
        late.runDue();
        assertThat(history.count()).isZero();
        assertThat(photos.count()).isZero();
    }

    @Test
    void tvUsesOnlyConfirmedPhotosInPresenceAtMeasurementTimes() {
        service = new InstagramService(true, "instagram", "123", "nbstest_y", IMAGE, "mock-token",
                history, observations, events, seating, () -> builder);
        var client = mock(InstagramOfficeClient.class);
        when(client.enabled()).thenReturn(true);
        when(client.workers()).thenReturn(List.of(new InstagramOfficeClient.Worker(1L, "ren", "none")));
        service.connectOffice(client);
        var row = storedPost("123", "789", 0);
        row.stage = InstagramPost.Stage.PUBLISHED;
        var draft = storedPost("123", "790", 0);
        draft.stage = InstagramPost.Stage.UNKNOWN;
        draft.publishedAt = row.publishedAt - 12000;
        expect(HttpMethod.GET, ME + ",followers_count").andRespond(withSuccess(
                """
                {"user_id":"123","username":"nbstest_y","followers_count":7}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, "/789?fields=id,owner,username,like_count").andRespond(withSuccess("""
                {"id":"789","owner":{"id":"123"},"username":"nbstest_y","like_count":0}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, "/789/insights?metric=views,reach,likes,comments,saved,shares").andRespond(withSuccess("""
                {"data":[{"name":"views","values":[{"value":18}]},{"name":"reach","total_value":{"value":10}}]}
                """, MediaType.APPLICATION_JSON));
        Mockito.doThrow(new IllegalStateException()).when(client).updateTv(Mockito.any());
        service.refreshDue(NOON.minusSeconds(60));
        service.refreshDue(NOON);
        service.refreshDue(NOON.plusSeconds(2));
        Mockito.verify(client).updateTv(new OfficeTv.Batch("nbstest_y", NOON.toEpochMilli(), 7L, List.of(
                new OfficeTv.Post("PHOTO", row.publishedAt, "レンのオフィス写真", null, 18L, 10L, 0L, null, null, null))));
        assertThat(row.measuredAt).isNull();
        assertThat(service.metrics().followers()).isEqualTo(7L);
    }

    private InstagramPost storedPost(String owner, String mediaId, int daysAgo) {
        var post = new InstagramPost(UUID.randomUUID(), owner);
        post.mediaId = mediaId;
        post.avatar = "ren";
        post.publishedAt = NOON.minus(Duration.ofDays(daysAgo)).toEpochMilli();
        post.nextMeasureAt = post.publishedAt + Duration.ofDays(1).toMillis();
        post.followersAtPublish = 120L;
        return history.saveAndFlush(post);
    }

    @Test
    void 公開済みの自アカウントだけが履歴と集計の対象になる() {
        storedPost("123", "789", 0);
        storedPost("999", "777", 2);
        for (int i = 1; i <= 51; i++) storedPost("123", String.valueOf(i), i);
        var posts = service.posts();
        assertThat(posts).hasSize(50);
        assertThat(posts.getFirst().mediaId()).isEqualTo("789");
        assertThat(posts.getLast().mediaId()).isEqualTo("49");
        assertThatThrownBy(() -> service.insights("777", "demo")).hasFieldOrPropertyWithValue("code", "IG-NOT-FOUND");
        assertThatThrownBy(() -> service.insights("789", "other")).hasFieldOrPropertyWithValue("code", "IG-TARGET");
        assertThatThrownBy(() -> service.insights("789/anything", "demo")).hasFieldOrPropertyWithValue("code", "IG-NOT-FOUND");
        assertThat(service.insights("789", "demo").mediaId()).isEqualTo("789");
    }

    @Test
    void 投稿のフォローと全体の増減を分け未集計をゼロと混同しない() {
        storedPost("123", "789", 1);
        expectCounts(125);
        expectLikes("789", 10);
        expect(HttpMethod.GET, PRIMARY).andRespond(withSuccess("""
                {"data":[{"name":"reach","values":[{"value":213}]},{"name":"likes","values":[{"value":0}]},
                         {"name":"saved","values":[]},{"name":"shares","total_value":{"value":8}}]}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, OPTIONAL).andRespond(withSuccess("""
                {"data":[{"name":"follows","values":[{"value":2}]},{"name":"profile_visits","values":[{"value":12}]}]}
                """, MediaType.APPLICATION_JSON));
        service.refreshDue(NOON);
        var post = service.insights("789", "demo");
        assertThat(post.measuredAt()).isNotNull();
        assertThat(post.reach()).isEqualTo(213);
        assertThat(post.likes()).isZero();
        assertThat(post.saved()).isNull();
        assertThat(post.comments()).isNull();
        assertThat(post.shares()).isEqualTo(8);
        assertThat(post.follows()).isEqualTo(2);
        assertThat(post.profileVisits()).isEqualTo(12);
        assertThat(post.followersAtPublish()).isEqualTo(120);
        assertThat(post.followersNow()).isEqualTo(125);
        em.flush();
        em.clear();
        assertThat(service.posts()).containsExactly(post);
    }

    @Test
    void SSE通知の失敗で投稿の結果を変えない() {
        Mockito.doThrow(new IllegalStateException()).when(events).social(anyString(), anyString());
        expectContainer();
        expect(HttpMethod.GET, STATUS).andRespond(withSuccess("{\"status_code\":\"FINISHED\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.POST, "/123/media_publish").andRespond(withSuccess("{\"id\":\"789\"}", MediaType.APPLICATION_JSON));
        job().runDue();
        assertThat(service.posts().getFirst().mediaId()).isEqualTo("789");
    }

    @Test
    void 日本時間の三枠だけで測定し再起動を挟んでも前回からの増分だけを通知する() {
        var latest = storedPost("123", "789", 0);
        latest.publishedAt = NOON.minus(Duration.ofHours(4)).toEpochMilli();
        storedPost("999", "777", 0);
        Instant morning = NOON.minus(Duration.ofHours(3));
        Instant evening = NOON.plus(Duration.ofMinutes(350));
        expectCounts(100);
        expectLikes("789", 10);
        expectCounts(102);
        expectLikes("789", 13);
        expectCounts(101);
        expectLikes("789", 11);
        service.refreshDue(morning.minusSeconds(1));
        assertThat(observations.count()).isZero();
        service.refreshDue(morning);
        service.refreshDue(morning.plusSeconds(60));
        assertThat(service.metrics()).isEqualTo(
                new InstagramService.Metrics("789", 10L, morning.toEpochMilli(), 100L, morning.toEpochMilli()));
        em.clear();
        init();
        service.refreshDue(morning.plusSeconds(10));
        service.refreshDue(NOON.minusSeconds(1));
        service.refreshDue(NOON);
        service.refreshDue(NOON.plusSeconds(60));
        service.refreshDue(evening.minusSeconds(1));
        service.refreshDue(evening);
        service.refreshDue(evening.plusSeconds(60));
        assertThat(service.metrics()).isEqualTo(
                new InstagramService.Metrics("789", 11L, evening.toEpochMilli(), 101L, evening.toEpochMilli()));
        assertThat(service.posts().getFirst().likes()).isNull();
        for (Instant at : List.of(morning, NOON, evening)) {
            var team = new EventBus.Analysis("ren", null, null, null, at.toEpochMilli());
            Mockito.verify(events).analysis(team, "ANALYZING", null);
            Mockito.verify(events).analysis(team, "MEASURED", null);
        }
        var noonTeam = new EventBus.Analysis("ren", null, null, null, NOON.toEpochMilli());
        Mockito.verify(events).analysis(noonTeam, "LIKES", 3L);
        Mockito.verify(events).analysis(noonTeam, "FOLLOWERS", 2L);
        Mockito.verifyNoMoreInteractions(events);
    }

    @Test
    void 集計時には着席中の担当だけに通知する() {
        seat(4L, "momone");
        expectCounts(101);
        service.refreshDue(NOON);
        var team = new EventBus.Analysis("momone", 4L, null, null, NOON.toEpochMilli());
        Mockito.verify(events).analysis(team, "ANALYZING", null);
        Mockito.verify(events).analysis(team, "MEASURED", null);
        Mockito.verifyNoMoreInteractions(events);
    }

    @Test
    void 二席あっても単独の回とペアの回があり同じキャラ同士でも別の席を選び最後まで維持する() {
        seat(5L, "ren");
        seat(8L, "ren");
        var latest = storedPost("123", "789", 0);
        latest.publishedAt = NOON.minus(Duration.ofHours(4)).toEpochMilli();
        expectCounts(100);
        expectLikes("789", 4);
        expectCounts(102);
        expectLikes("789", 7);
        var random = mock(RandomGenerator.class);
        when(random.nextBoolean()).thenReturn(false, true);
        var morning = NOON.minus(Duration.ofHours(3));
        service.refreshDue(morning, random);
        service.refreshDue(NOON, random);
        var captor = org.mockito.ArgumentCaptor.forClass(EventBus.Analysis.class);
        Mockito.verify(events, Mockito.times(2)).analysis(captor.capture(), eq("ANALYZING"), Mockito.isNull());
        var single = captor.getAllValues().getFirst();
        assertThat(single.startedAt()).isEqualTo(morning.toEpochMilli());
        assertThat(single.seatId()).isIn(5L, 8L);
        assertThat(single.partnerAvatar()).isNull();
        assertThat(single.partnerSeatId()).isNull();
        Mockito.verify(events).analysis(single, "MEASURED", null);
        var pair = captor.getAllValues().getLast();
        assertThat(pair.startedAt()).isEqualTo(NOON.toEpochMilli());
        assertThat(List.of(pair.seatId(), pair.partnerSeatId())).containsExactlyInAnyOrder(5L, 8L);
        assertThat(pair.avatar()).isEqualTo("ren");
        assertThat(pair.partnerAvatar()).isEqualTo("ren");
        Mockito.verify(events).analysis(pair, "MEASURED", null);
        Mockito.verify(events).analysis(pair, "LIKES", 3L);
        Mockito.verify(events).analysis(pair, "FOLLOWERS", 2L);
        Mockito.verifyNoMoreInteractions(events);
    }

    @Test
    void 投稿が替わるといいね基準を取り直し所有者が異なる値や未取得を無視する() {
        var old = storedPost("123", "789", 0);
        old.publishedAt = NOON.minus(Duration.ofHours(4)).toEpochMilli();
        storedPost("123", "987", 0);
        expectCounts(100);
        expectLikes("789", 2);
        expectCounts(100);
        expectLikes("987", 80);
        expect(HttpMethod.GET, ME + ",followers_count").andRespond(withSuccess(
                "{\"user_id\":\"123\",\"username\":\"demo\"}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, "/987?fields=id,owner,username,like_count").andRespond(withSuccess("""
                {"id":"987","owner":{"id":"999"},"username":"demo","like_count":300}
                """, MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, ME + ",followers_count").andRespond(withSuccess(
                "{\"user_id\":\"999\",\"username\":\"demo\",\"followers_count\":500}", MediaType.APPLICATION_JSON));
        service.refreshDue(NOON.minus(Duration.ofHours(3)));
        service.refreshDue(NOON);
        service.refreshDue(NOON.plus(Duration.ofMinutes(350)));
        service.refreshDue(NOON.plus(Duration.ofDays(1)));
        assertThat(service.metrics()).isEqualTo(
                new InstagramService.Metrics("987", 80L, NOON.toEpochMilli(), 100L, NOON.toEpochMilli()));
        Mockito.verify(events, Mockito.never()).analysis(Mockito.any(), anyString(), Mockito.anyLong());
    }

    @Test
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    void 同時に集計しても実行は一枠一回で投稿前も全体フォロワー数を取得する() throws Exception {
        expectCounts(100);
        var gate = new CyclicBarrier(4);
        Callable<Void> attempt = () -> {
            gate.await(5, TimeUnit.SECONDS);
            service.refreshDue(NOON);
            return null;
        };
        try (var pool = Executors.newVirtualThreadPerTaskExecutor()) {
            for (var result : pool.invokeAll(List.of(attempt, attempt, attempt, attempt))) result.get();
            assertThat(service.metrics()).isEqualTo(
                    new InstagramService.Metrics(null, null, null, 100L, NOON.toEpochMilli()));
            Mockito.verify(events).analysis(new EventBus.Analysis("nukumo", null, null, null, NOON.toEpochMilli()), "MEASURED", null);
        } finally {
            observations.deleteById("123");
        }
    }

    @Test
    void 七日目の集計後も原稿には初日のリーチと投稿経由フォローを渡す() {
        var post = storedPost("123", "789", 1);
        storedPost("999", "777", 1);
        for (int i = 1; i <= 2; i++) {
            expectCounts(121);
            expectLikes("789", i);
            expect(HttpMethod.GET, PRIMARY).andRespond(withSuccess(
                    "{\"data\":[{\"name\":\"reach\",\"values\":[{\"value\":" + (i * 100) + "}]}," +
                    "{\"name\":\"saved\",\"values\":[{\"value\":" + i + "}]}," +
                    "{\"name\":\"likes\",\"values\":[{\"value\":" + (i * 10) + "}]}]}", MediaType.APPLICATION_JSON));
            if (i == 1) {
                expect(HttpMethod.GET, OPTIONAL).andRespond(withSuccess(
                        "{\"data\":[{\"name\":\"follows\",\"values\":[{\"value\":2}]}]}", MediaType.APPLICATION_JSON));
            } else {
                expect(HttpMethod.GET, OPTIONAL).andRespond(withServerError().body("mock-token"));
            }
        }
        service.refreshDue(NOON);
        assertThat(post.reach).isEqualTo(100);
        assertThat(post.nextMeasureAt).isEqualTo(post.publishedAt + Duration.ofDays(7).toMillis());
        service.refreshDue(NOON.plus(Duration.ofDays(6)));
        assertThat(post.nextMeasureAt).isNull();
        assertThat(post.reach).isEqualTo(200);
        assertThat(post.follows).isNull();
        em.clear();
        var source = service.writerHistory().getFirst();
        assertThat(source.measuredAt()).isEqualTo(NOON.toEpochMilli());
        assertThat(source.reach()).isEqualTo(100);
        assertThat(source.likes()).isEqualTo(10);
        assertThat(source.saved()).isEqualTo(1);
        assertThat(source.follows()).isEqualTo(2);
    }

    @Test
    void 取得失敗でも保存済みの実績を維持し手動や同じ枠で再試行しない() {
        var post = storedPost("123", "789", 1);
        post.reach = 17L;
        expectCounts(121);
        expectLikes("789", 7);
        expect(HttpMethod.GET, PRIMARY).andRespond(withServerError().body("mock-token"));
        expectCounts(121);
        expectLikes("789", 7);
        expect(HttpMethod.GET, PRIMARY).andRespond(withSuccess("{\"data\":[]}", MediaType.APPLICATION_JSON));
        expect(HttpMethod.GET, OPTIONAL).andRespond(withSuccess("{\"data\":[]}", MediaType.APPLICATION_JSON));
        service.refreshDue(NOON);
        service.refreshDue(NOON.plusSeconds(15));
        service.refreshDue(NOON.plusSeconds(60));
        assertThat(service.insights("789", "demo").reach()).isEqualTo(17L);
        service.refreshDue(NOON.plus(Duration.ofMinutes(350)));
        assertThat(post.reach).isEqualTo(17);
    }
}

@WebMvcTest(controllers = {InstagramController.class, InstagramPhotoController.class, EventsController.class}, properties = "SEAT_IG_TEST_ENABLED=false")
@Import({AppPaths.class, SecurityConfig.class, EventBus.class, InstagramService.class, InstagramAutomation.class, InstagramOfficeClient.class})
class InstagramAccessTests {
    private static final String URL = "/api/admin/instagram";
    @Autowired MockMvc mvc;
    @Autowired EventBus events;
    @MockitoBean SeatingRepository seating;
    @MockitoBean InstagramObservationRepository observations;
    @MockitoBean InstagramPostRepository history;
    @MockitoBean InstagramPhotoRepository photos;
    @MockitoBean InstagramWriter writer;
    @MockitoSpyBean InstagramAutomation automation;

    @Test
    void ログイン済みの利用者だけに匿名の作業イベントを届け座席変更の連番を進めない() throws Exception {
        mvc.perform(get("/api/events")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/events").with(user("guest").roles("GUEST"))).andExpect(status().isForbidden());
        var session = new MockHttpSession();
        var result = mvc.perform(get("/api/events").with(user("member")).session(session))
                .andExpect(MockMvcResultMatchers.request().asyncStarted()).andReturn();
        var response = result.getResponse();
        events.social("account-name", "WRITING");
        events.social("nukumo", "untrusted");
        events.social("nukumo", "LIKES", 0L);
        events.social("nukumo", "CHECKING");
        events.social("nukumo", "CODEX_ANALYZING");
        long started = System.currentTimeMillis();
        var photoId = UUID.randomUUID();
        events.published(new InstagramOffice.Report(6L, "nukumo", started, "private-observation",
                "private-guidance", "private-caption", "private-instruction", photoId));
        events.analysis(new EventBus.Analysis("ren", 5L, "ren", 5L, started), "ANALYZING", null);
        events.analysis(new EventBus.Analysis("ren", 5L, "account-name", 6L, started), "ANALYZING", null);
        events.analysis(new EventBus.Analysis("ren", 5L, null, null, started), "ANALYZING", null);
        events.analysis(new EventBus.Analysis("ren", 5L, "komugi", 6L, started), "FOLLOWERS", 3L);
        org.awaitility.Awaitility.await().atMost(3, TimeUnit.SECONDS)
                .until(() -> response.getContentAsString().contains("\"delta\":3"));
        var body = response.getContentAsString();
        assertThat(body).doesNotContain("account-name", "untrusted", "member", "LIKES", "private-", photoId.toString());
        assertThat(body.lines().filter("event:office-social"::equals).count()).isEqualTo(5);
        var messages = body.lines().filter(l -> l.startsWith("data:{")).toList();
        var json = new ObjectMapper();
        for (var line : messages) {
            var event = json.readTree(line.substring(5));
            switch (event.path("kind").asText()) {
                case "FOLLOWERS" -> {
                    assertThat(event.size()).isEqualTo(9);
                    assertThat(event.path("seatId").asLong()).isEqualTo(5L);
                    assertThat(event.path("partnerAvatar").asText()).isEqualTo("komugi");
                    assertThat(event.path("partnerSeatId").asLong()).isEqualTo(6L);
                    assertThat(event.path("analysisStartedAt").asLong()).isEqualTo(started);
                }
                case "ANALYZING" -> {
                    assertThat(event.size()).isEqualTo(7);
                    assertThat(event.path("analysisStartedAt").asLong()).isEqualTo(started);
                    assertThat(event.has("partnerAvatar")).isFalse();
                    assertThat(event.has("partnerSeatId")).isFalse();
                }
                case "PUBLISHED" -> {
                    assertThat(event.size()).isEqualTo(6);
                    assertThat(event.path("seatId").asLong()).isEqualTo(6L);
                }
                default -> assertThat(event.size()).isEqualTo(5);
            }
            assertThat(UUID.fromString(event.path("id").asText()).version()).isEqualTo(4);
            assertThat(event.path("avatar").asText()).isIn("nukumo", "ren");
            assertThat(event.path("kind").asText()).isIn("CHECKING", "CODEX_ANALYZING", "PUBLISHED", "ANALYZING", "FOLLOWERS");
            assertThat(event.path("at").asLong()).isPositive();
            assertThat(event.has("delta")).isTrue();
        }
        assertThat(messages).hasSize(5);
        events.changed();
        var versions = response.getContentAsString().lines().filter(l -> l.matches("data:[0-9]+"))
                .map(l -> Long.parseLong(l.substring(5))).toList();
        assertThat(versions).hasSize(2);
        assertThat(versions.getLast()).isEqualTo(versions.getFirst() + 1);
        session.invalidate();
        events.heartbeat();
        assertThat(events.clientCount()).isZero();
    }

    @Test
    void 有効な画像URLに対してだけキャッシュ禁止のJPEGを返す() throws Exception {
        var key = UUID.randomUUID();
        var url = "/api/instagram/photo/" + key + ".jpg";
        byte[] bytes = {(byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xd9};
        doReturn(Optional.of(bytes)).when(automation).photo(key);
        mvc.perform(get(url)).andExpect(status().isOk()).andExpect(MockMvcResultMatchers.content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG))
                .andExpect(MockMvcResultMatchers.header().string("Cache-Control", "no-store"))
                .andExpect(MockMvcResultMatchers.content().bytes(bytes));
        mvc.perform(head(url)).andExpect(status().isOk()).andExpect(MockMvcResultMatchers.content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG));
    }

    @Test
    void 写真の受付は管理者とCSRFが必要で匿名取得できるのは限定URLだけ() throws Exception {
        var admin = user("admin").roles("ADMIN");
        var url = "/api/instagram/photo/" + UUID.randomUUID() + ".jpg";
        mvc.perform(get(url)).andExpect(status().isNotFound());
        mvc.perform(head(url)).andExpect(status().isNotFound());
        mvc.perform(post(url).with(csrf())).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/instagram/photo/other.jpg")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/instagram/photo")).andExpect(status().isUnauthorized());
        mvc.perform(post(URL + "/photo").with(user("member")).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/photo").with(admin)).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/photo").with(admin).with(csrf()).contentType(MediaType.IMAGE_PNG))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("IG-PHOTO"));
        mvc.perform(post(URL + "/photo").with(admin).with(csrf()).contentType(MediaType.IMAGE_JPEG))
                .andExpect(status().isConflict()).andExpect(jsonPath("$.error").value("IG-SLOT"));
    }

    @Test
    void 管理者のみが利用でき手動公開の経路は存在しない() throws Exception {
        var admin = user("admin").roles("ADMIN");
        mvc.perform(get(URL)).andExpect(status().isUnauthorized());
        mvc.perform(get(URL).with(user("member"))).andExpect(status().isForbidden());
        mvc.perform(post(URL).with(user("member")).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(post(URL).with(admin)).andExpect(status().isForbidden());
        mvc.perform(get(URL).with(admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false)).andExpect(jsonPath("$.username").value(""))
                .andExpect(jsonPath("$.imageUrl").value("")).andExpect(jsonPath("$.token").doesNotExist());
        mvc.perform(post(URL).with(admin).with(csrf())).andExpect(status().isMethodNotAllowed());
        mvc.perform(get(URL + "/automation").with(user("member"))).andExpect(status().isForbidden());
        mvc.perform(get(URL + "/automation").with(admin)).andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false)).andExpect(jsonPath("$.running").value(false))
                .andExpect(jsonPath("$.status").isNotEmpty()).andExpect(jsonPath("$.count").value(0));
        mvc.perform(post(URL + "/verify").with(user("member")).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/verify").with(admin)).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/verify").with(admin).with(csrf())).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("IG-DISABLED"));
        mvc.perform(get(URL + "/posts")).andExpect(status().isUnauthorized());
        mvc.perform(get(URL + "/posts").with(user("member"))).andExpect(status().isForbidden());
        mvc.perform(get(URL + "/posts").with(admin)).andExpect(status().isOk()).andExpect(jsonPath("$.posts").isEmpty());
        mvc.perform(post(URL + "/insights").with(user("member")).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/insights").with(admin)).andExpect(status().isForbidden());
        mvc.perform(post(URL + "/insights").with(admin).with(csrf())).andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.error").value("IG-DISABLED"));
    }
}
