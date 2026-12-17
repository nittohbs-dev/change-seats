package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.verify;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.Base64;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.annotation.Transactional;
import seatapp.entity.OfficeTvFollowers;
import seatapp.entity.OfficeWorkEntry;
import seatapp.repository.OfficeTvFollowersRepository;
import seatapp.repository.OfficeTvReviewRepository;
import seatapp.repository.OfficeWorkRepository;
import seatapp.service.OfficeTv.Batch;
import seatapp.service.OfficeTv.Post;

@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:officetv;DB_CLOSE_DELAY=-1",
        "app.admin.password=testadmin123", "SEAT_IG_TEST_ENABLED=false"
})
@AutoConfigureMockMvc
@Transactional
class OfficeTvTests {
    private static final String DISPLAY = "/api/office/tv";
    private static final KeyPair KEYS = keys();
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private final long now = System.currentTimeMillis();
    @Autowired MockMvc mvc;
    @Autowired OfficeTv tv;
    @Autowired OfficeWorkRepository work;
    @Autowired OfficeTvFollowersRepository followers;
    @Autowired OfficeTvReviewRepository reviews;
    @MockitoBean EventBus events;

    private static KeyPair keys() {
        try {
            return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    @DynamicPropertySource
    static void settings(DynamicPropertyRegistry registry) {
        registry.add("SEAT_IG_OFFICE_PUBLIC_KEY", () -> Base64.getEncoder().encodeToString(KEYS.getPublic().getEncoded()));
    }

    private MockHttpServletRequestBuilder signed(String json) throws Exception {
        String time = Long.toString(Instant.now().getEpochSecond());
        String nonce = UUID.randomUUID().toString();
        var signature = Signature.getInstance("Ed25519");
        signature.initSign(KEYS.getPrivate());
        InstagramOffice.message(signature, InstagramOffice.TV, time, nonce, json.getBytes(StandardCharsets.UTF_8));
        return post(InstagramOffice.TV).contentType(MediaType.APPLICATION_JSON).content(json)
                .header("X-Office-Time", time).header("X-Office-Nonce", nonce)
                .header("X-Office-Signature", Base64.getEncoder().encodeToString(signature.sign()));
    }

    private String json(Post... posts) throws Exception {
        return InstagramOffice.JSON.writeValueAsString(new Batch("nbstest_y", now, 15L, List.of(posts)));
    }

    private static byte[] jpg(int width) throws Exception {
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(new BufferedImage(width, 480, BufferedImage.TYPE_INT_RGB), "jpg", bytes);
        return bytes.toByteArray();
    }

    private Post reel(Long views, String thumbnail) {
        return new Post("REEL", now - 1000, "紙を折って宇宙へ", thumbnail, views, null, 0L, 2L, 3L, 4L);
    }

    private String report(long at, boolean meeting) {
        return """
                {"account":"nbstest_y","measuredAt":%d,"followers":null,"meeting":%s,
                 "posts":[{"kind":"REEL","publishedAt":%d,"title":"紙を折って宇宙へ","series":"lab",
                           "avgWatchMs":15000,"durationMs":12000,"skipRateBps":3225}],
                 "strategy":{"reels":7,"measured":5,"favorite":"lab","reason":"WATCH","action":"OPENING","series":[
                    {"id":"lab","count":3,"samples":3,"score":1250},
                    {"id":"idea","count":2,"samples":2,"score":0},
                    {"id":"help","count":1,"samples":0,"score":null}]}}
                """.formatted(at, meeting, now - 1000);
    }

    @Test
    void 視聴データと連載別の判断を表示して会議の結論を通常の計測と分ける() throws Exception {
        mvc.perform(signed(report(now - 200, true))).andExpect(status().isNoContent());
        mvc.perform(signed(report(now - 100, false).replace("OPENING", "PACE").replace("\"measured\":5", "\"measured\":1")
                .replace("Ms\":15000", "Ms\":0").replace("Bps\":3225", "Bps\":10000"))).andExpect(status().isNoContent());
        // 遅れて届いた会議の結果も、写真側の旧形式の報告も、直近の結論を変えない。
        mvc.perform(signed(report(now - 300, true).replace("OPENING", "KEEP"))).andExpect(status().isNoContent());
        String legacy = json(new Post("PHOTO", now - 2000, "オフィスの一枚", null, null, null, null, null, null, null));
        assertThat(legacy).doesNotContain("strategy", "meeting", "series", "avgWatchMs", "durationMs", "skipRateBps");
        mvc.perform(signed(legacy)).andExpect(status().isNoContent());
        mvc.perform(get(DISPLAY).with(user("staff"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.measuredAt").value(now))
                .andExpect(jsonPath("$.posts[0].series").value("lab"))
                .andExpect(jsonPath("$.posts[0].avgWatchMs").value(0))
                .andExpect(jsonPath("$.posts[0].durationMs").value(12000))
                .andExpect(jsonPath("$.posts[0].skipRateBps").value(10000))
                .andExpect(jsonPath("$.posts[1].avgWatchMs").isEmpty())
                .andExpect(jsonPath("$.strategy.measuredAt").value(now - 100))
                .andExpect(jsonPath("$.strategy.action").value("PACE"))
                .andExpect(jsonPath("$.strategy.reels").value(7))
                .andExpect(jsonPath("$.strategy.measured").value(1))
                .andExpect(jsonPath("$.strategy.reason").value("WATCH"))
                .andExpect(jsonPath("$.strategy.favorite").value("lab"))
                .andExpect(jsonPath("$.strategy.series[0].score").value(1250))
                .andExpect(jsonPath("$.strategy.series[1].score").value(0))
                .andExpect(jsonPath("$.strategy.series[2].score").isEmpty())
                .andExpect(jsonPath("$.meeting.measuredAt").value(now - 200))
                .andExpect(jsonPath("$.meeting.action").value("OPENING"));
        assertThat(reviews.count()).isEqualTo(2);
    }

    @Test
    void 比較保留と未計測を表示し期限を過ぎた会議と分析を除去する() throws Exception {
        String baseline = report(now, true).replace("WATCH", "BASELINE").replace("OPENING", "COMPARE")
                .replace("\"favorite\":\"lab\"", "\"favorite\":null")
                .replace("\"score\":1250", "\"score\":null").replace("\"score\":0", "\"score\":null")
                .replace("Ms\":15000", "Ms\":null").replace("Bps\":3225", "Bps\":null");
        mvc.perform(signed(baseline)).andExpect(status().isNoContent());
        mvc.perform(get(DISPLAY).with(user("staff"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts[0].avgWatchMs").isEmpty())
                .andExpect(jsonPath("$.posts[0].skipRateBps").isEmpty())
                .andExpect(jsonPath("$.strategy.favorite").isEmpty())
                .andExpect(jsonPath("$.meeting.reason").value("BASELINE"));
        for (var row : reviews.findAll()) row.measuredAt = now - 31L * 86400000;
        assertThat(tv.board().strategy()).isNull();
        assertThat(tv.board().meeting()).isNull();
        tv.clean();
        assertThat(reviews.count()).isZero();
    }

    @Test
    void 連載と会議に任意の文字列や矛盾した集計を受け付けない() throws Exception {
        var payload = report(now, true);
        for (String bad : List.of(payload.replace("WATCH", "外部の話題"), payload.replace("OPENING", "https://example.org"),
                payload.replace("REEL", "PHOTO"), payload.replace("lab", "name"), payload.replace("help", "idea"),
                payload.replace("WATCH", "BASELINE"), payload.replace("\"favorite\":\"lab\"", "\"favorite\":null"),
                payload.replace("\"reels\":7", "\"reels\":23"), payload.replace("\"reels\":7", "\"reels\":5"),
                payload.replace("\"measured\":5", "\"measured\":8"), payload.replace("\"score\":1250", "\"score\":0"),
                payload.replace("\"score\":0", "\"score\":null"), payload.replace("\"favorite\":\"lab\"", "\"favorite\":\"idea\""),
                payload.replace("\"samples\":3", "\"samples\":4"), payload.replace("\"samples\":2", "\"samples\":1"),
                payload.replace("\"score\":1250", "\"score\":-1"), payload.replace("Ms\":15000", "Ms\":-1"),
                payload.replace("Ms\":12000", "Ms\":0"), payload.replace("Bps\":3225", "Bps\":-1"),
                payload.replace("Bps\":3225", "Bps\":10001"),
                json(reel(1L, null)).replace("\"posts\"", "\"meeting\":true,\"posts\""))) {
            mvc.perform(signed(bad)).andExpect(status().isBadRequest());
        }
        mvc.perform(signed(payload.replace("\"reason\"", "\"caption\":\"本文\",\"reason\"")))
                .andExpect(status().isForbidden());
        mvc.perform(signed(payload.replace("Bps\":3225", "Bps\":32.25"))).andExpect(status().isForbidden());
        assertThat(tv.board().posts()).isEmpty();
        assertThat(reviews.count()).isZero();
    }

    @Test
    void 集計と画像はログイン必須で署名やnonceや非公開項目を返さない() throws Exception {
        String url = DISPLAY + "/REEL/" + (now - 1000) + ".jpg";
        mvc.perform(get(DISPLAY)).andExpect(status().isUnauthorized());
        mvc.perform(get(url)).andExpect(status().isUnauthorized());
        mvc.perform(get(DISPLAY).with(user("staff"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.posts").isEmpty()).andExpect(jsonPath("$.followers").isEmpty());
        mvc.perform(post(InstagramOffice.TV).with(user("staff")).contentType(MediaType.APPLICATION_JSON)
                .content(json())).andExpect(status().isForbidden());

        var signed = signed(json(reel(9L, Base64.getEncoder().encodeToString(jpg(270)))));
        var sent = mvc.perform(signed).andExpect(status().isNoContent()).andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(header().string("Cache-Control", "no-store")).andReturn();
        assertThat(sent.getResponse().getHeader("X-Office-Nonce")).isEqualTo(sent.getRequest().getHeader("X-Office-Nonce"));
        mvc.perform(signed).andExpect(status().isForbidden());
        mvc.perform(get(DISPLAY).with(user("staff"))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.account").value("nbstest_y"))
                .andExpect(jsonPath("$.followers").value(15))
                .andExpect(jsonPath("$.previousFollowers").isEmpty())
                .andExpect(jsonPath("$.posts[0].thumbnailUrl").value(url))
                .andExpect(jsonPath("$.posts[0].thumbnail").doesNotExist())
                .andExpect(jsonPath("$.posts[0].title").value("紙を折って宇宙へ"))
                .andExpect(jsonPath("$.posts[0].views").value(9))
                .andExpect(jsonPath("$.posts[0].likes").value(0))
                .andExpect(jsonPath("$.posts[0].reach").isEmpty());
        mvc.perform(get(url).with(user("staff"))).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG));
        verify(events).television(now);
    }

    @Test
    void 署名のある誤送信も拒否する() throws Exception {
        mvc.perform(signed(json()).content("{}")).andExpect(status().isForbidden());
        mvc.perform(signed(json().replace("nbstest_y", "other"))).andExpect(status().isBadRequest());
        mvc.perform(signed(json().replace("nbstest_y", "nbstest_y\",\"caption\":\"secret"))).andExpect(status().isForbidden());
        mvc.perform(signed(json().replace(Long.toString(now), "0"))).andExpect(status().isBadRequest());
        mvc.perform(signed(json(reel(-1L, null)))).andExpect(status().isBadRequest());
        mvc.perform(signed(json(reel(1L, "jpeg")))).andExpect(status().isBadRequest());
        mvc.perform(signed(json(reel(1L, Base64.getEncoder().encodeToString(jpg(641)))))).andExpect(status().isBadRequest());
        mvc.perform(signed(json(reel(1L, null), reel(2L, null)))).andExpect(status().isBadRequest());
        mvc.perform(signed(json(reel(1L, null)).replace("紙を折って宇宙へ", "@name")))
                .andExpect(status().isBadRequest());
        mvc.perform(signed(" ".repeat(InstagramOffice.TV_LIMIT + 1))).andExpect(status().isForbidden());
        assertThat(tv.board().posts()).isEmpty();
        assertThat(tv.board().history()).isEmpty();
    }

    @Test
    void 同じ枠の再送をまとめて日別の最新値だけを表示する() {
        long slot = OfficeTv.period(now);
        var base = Instant.ofEpochMilli(slot).atZone(JST);
        assertThat(OfficeTv.period(base.with(LocalTime.of(17, 49)).toInstant().toEpochMilli()))
                .isEqualTo(base.with(LocalTime.NOON).toInstant().toEpochMilli());
        assertThat(OfficeTv.period(base.with(LocalTime.of(17, 50)).toInstant().toEpochMilli()))
                .isEqualTo(base.with(LocalTime.of(17, 50)).toInstant().toEpochMilli());
        for (int i = 1; i <= 9; i++) {
            long old = Instant.ofEpochMilli(now).atZone(JST).minusDays(i).toInstant().toEpochMilli();
            followers.save(new OfficeTvFollowers(OfficeTv.period(old), old, 40 - i));
        }
        tv.receive(new Batch("nbstest_y", now, 40L, List.of()));
        tv.receive(new Batch("nbstest_y", now, 41L, List.of()));
        assertThat(tv.board().followers()).isEqualTo(40L);
        assertThat(tv.board().previousFollowers()).isEqualTo(39L);
        assertThat(tv.board().history()).extracting(OfficeTv.Point::followers).containsExactly(34L, 35L, 36L, 37L, 38L, 39L, 40L);
    }

    @Test
    void 写真は公開の記録から取得しリールとの差し替えを独立に扱う() throws Exception {
        var entry = new OfficeWorkEntry("staff", "nukumo", now - 2500, "PUBLISHED", null, null);
        entry.publishedAt = now - 2500;
        entry.thumbnail = jpg(360);
        work.save(entry);
        var photo = new Post("PHOTO", entry.publishedAt, "ぬくもの写真", null, null, null, null, null, null, null);
        tv.receive(new Batch("nbstest_y", now - 300, 0L, List.of(photo)));
        tv.receive(new Batch("nbstest_y", now - 200, null, List.of(reel(4L, Base64.getEncoder().encodeToString(jpg(270))))));
        tv.receive(new Batch("nbstest_y", now - 100, null, List.of(reel(6L, null))));
        tv.receive(new Batch("nbstest_y", now - 150, null, List.of(reel(2L, null))));
        var report = tv.board();
        assertThat(report.followers()).isZero();
        assertThat(report.posts()).hasSize(2);
        assertThat(report.posts().getFirst().views()).isEqualTo(6);
        assertThat(report.posts().getFirst().thumbnailUrl()).isNotNull();
        assertThat(tv.thumbnail("PHOTO", entry.publishedAt.toString())).isEqualTo(entry.thumbnail);
        var next = new Post("REEL", now - 20, "別のリール", null, null, null, null, null, null, null);
        tv.receive(new Batch("nbstest_y", now, null, List.of(next)));
        mvc.perform(get(DISPLAY + "/REEL/" + (now - 1000) + ".jpg").with(user("staff"))).andExpect(status().isNotFound());
        assertThat(tv.board().posts()).hasSize(2);
    }
}
