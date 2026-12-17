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
