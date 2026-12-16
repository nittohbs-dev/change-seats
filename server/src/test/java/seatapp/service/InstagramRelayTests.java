package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.head;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import seatapp.config.AppPaths;
import seatapp.config.SecurityConfig;
import seatapp.controller.InstagramRelayController;

class InstagramRelayTests {
    static final KeyPair KEYS = keys();
    static final String PUBLIC_KEY = Base64.getEncoder().encodeToString(KEYS.getPublic().getEncoded());
    private final Clock clock = mock(Clock.class);
    private final InstagramRelay relay = new InstagramRelay(PUBLIC_KEY, clock);

    private static KeyPair keys() {
        try {
            return KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        } catch (Exception e) {
            throw new AssertionError(e);
        }
    }

    static String sign(String time, String nonce, byte[] bytes) throws Exception {
        var signer = Signature.getInstance("Ed25519");
        signer.initSign(KEYS.getPrivate());
        String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        signer.update(String.join("\n", "office-relay-v1", time, nonce, hash).getBytes(StandardCharsets.UTF_8));
        return Base64.getEncoder().encodeToString(signer.sign());
    }

    private InstagramRelay.Receipt send(byte[] bytes) throws Exception {
        String time = String.valueOf(clock.millis() / 1000);
        String nonce = UUID.randomUUID().toString();
        return relay.upload(time, nonce, sign(time, nonce, bytes), new ByteArrayInputStream(bytes));
    }

    @Test
    void 鍵未設定と不正設定と異なる鍵は画像を受け付けない() throws Exception {
        byte[] bytes = jpeg(320, 320);
        String nonce = UUID.randomUUID().toString();
        String signature = sign("0", nonce, bytes);
        for (String key : List.of("", "invalid", "!".repeat(60), Base64.getEncoder().encodeToString(keys().getPublic().getEncoded()))) {
            var disabled = new InstagramRelay(key, clock);
            assertThatThrownBy(() -> disabled.upload("0", nonce, signature, new ByteArrayInputStream(bytes)))
                    .hasFieldOrPropertyWithValue("status", 403);
        }
    }

    @Test
    void 時刻の前後九十秒まで受け付け署名の使い回しや本文や時刻の変更を拒否する() throws Exception {
        byte[] bytes = jpeg(320, 320);
        when(clock.millis()).thenReturn(1000000L);
        for (String time : List.of("909", "1091")) {
            String nonce = UUID.randomUUID().toString();
            assertThatThrownBy(() -> relay.upload(time, nonce, sign(time, nonce, bytes), new ByteArrayInputStream(bytes)))
                    .hasFieldOrPropertyWithValue("status", 403);
        }
        for (String time : List.of("910", "1090")) {
            String nonce = UUID.randomUUID().toString();
            var signature = sign(time, nonce, bytes);
            assertThatThrownBy(() -> relay.upload("1000", nonce, signature, new ByteArrayInputStream(bytes)))
                    .hasFieldOrPropertyWithValue("status", 403);
            assertThatThrownBy(() -> relay.upload(time, nonce, signature, new ByteArrayInputStream(new byte[3])))
                    .hasFieldOrPropertyWithValue("status", 403);
            relay.upload(time, nonce, signature, new ByteArrayInputStream(bytes));
            assertThatThrownBy(() -> relay.upload(time, nonce, signature, new ByteArrayInputStream(bytes)))
                    .hasFieldOrPropertyWithValue("status", 403);
            assertThatThrownBy(() -> relay.upload("1000", nonce, sign("1000", nonce, bytes), new ByteArrayInputStream(bytes)))
                    .hasFieldOrPropertyWithValue("status", 403);
        }
    }

    static byte[] jpeg(int width, int height) throws IOException {
        var image = new BufferedImage(width, height, BufferedImage.TYPE_INT_RGB);
        for (int y = 0; y < 80; y++)
            for (int x = 0; x < 120; x++) image.setRGB(x, y, x * 17343 + y * 37921);
        var bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", bytes);
        return bytes.toByteArray();
    }

    @Test
    void 検査済みの写真とハッシュが一致し十五分経過した瞬間から読めない() throws Exception {
        byte[] bytes = InstagramJpeg.read(new ByteArrayInputStream(jpeg(1080, 1080)));
        when(clock.millis()).thenReturn(100L);
        var receipt = send(bytes);
        assertThat(receipt.photoId().version()).isEqualTo(4);
        assertThat(receipt.sha256()).isEqualTo(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes)));
        assertThat(receipt.expiresAt()).isEqualTo(100L + Duration.ofMinutes(15).toMillis());
        assertThat(relay.photo(UUID.randomUUID())).isEmpty();
        byte[] first = relay.photo(receipt.photoId()).orElseThrow();
        assertThat(first).isEqualTo(bytes);
        first[0] = 0;
        when(clock.millis()).thenReturn(receipt.expiresAt() - 1);
        assertThat(relay.photo(receipt.photoId()).orElseThrow()).isEqualTo(bytes);
        when(clock.millis()).thenReturn(receipt.expiresAt());
        assertThat(relay.photo(receipt.photoId())).isEmpty();
    }

    @Test
    void 五枚を超えると有効な写真を残して受付を止め期限切れ分だけ再利用できる() throws Exception {
        byte[] bytes = jpeg(400, 320);
        var first = send(bytes);
        when(clock.millis()).thenReturn(10L);
        var second = send(bytes);
        assertThat(first.photoId()).isNotEqualTo(second.photoId());
        for (int i = 0; i < 3; i++) send(bytes);
        assertThatThrownBy(() -> send(bytes))
                .isInstanceOf(ApiException.class).hasFieldOrPropertyWithValue("status", 429);
        assertThat(relay.photo(first.photoId())).isPresent();
        when(clock.millis()).thenReturn(first.expiresAt());
        relay.purgeExpired();
        assertThat(relay.photo(first.photoId())).isEmpty();
        assertThat(relay.photo(second.photoId())).isPresent();
        send(bytes);
        assertThatThrownBy(() -> send(bytes)).hasFieldOrPropertyWithValue("status", 429);
    }

    private static byte[] insert(byte[] bytes, int offset, String hex) {
        var changed = new ByteArrayOutputStream();
        changed.write(bytes, 0, offset);
        changed.writeBytes(HexFormat.of().parseHex(hex));
        changed.write(bytes, offset, bytes.length - offset);
        return changed.toByteArray();
    }

    @Test
    void 壊れた画像や不正な寸法やコメントやEXIFや末尾の追加データを拒否する() throws IOException {
        byte[] bytes = jpeg(320, 320);
        for (var invalid : List.of(new byte[0], HexFormat.of().parseHex("ffd8ffd9"),
                jpeg(319, 320), jpeg(1441, 1441), jpeg(1080, 320),
                insert(bytes, 20, "fffe00046162"), insert(bytes, 20, "ffe10008457869660000"),
                insert(bytes, bytes.length - 2, "fffe00046162"),
                insert(bytes, bytes.length, "01"), insert(bytes, bytes.length, "ffd9"))) {
            assertThatThrownBy(() -> send(invalid)).isInstanceOf(ApiException.class)
                    .hasFieldOrPropertyWithValue("status", 400).hasFieldOrPropertyWithValue("code", "IG-PHOTO");
        }
        var oversize = new ByteArrayInputStream(new byte[2 * 1024 * 1024 + 2]);
        String nonce = UUID.randomUUID().toString();
        assertThatThrownBy(() -> relay.upload("0", nonce, sign("0", nonce, bytes), oversize))
                .hasFieldOrPropertyWithValue("status", 413);
        assertThat(oversize.available()).isEqualTo(1);
    }
}

@WebMvcTest(InstagramRelayController.class)
@Import({AppPaths.class, SecurityConfig.class, InstagramRelay.class})
class InstagramRelayAccessTests {
    private static final String UPLOAD = "/api/instagram/relay";
    private static final String PUBLIC = "/api/instagram/relay/";
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;

    @DynamicPropertySource
    static void relayKey(DynamicPropertyRegistry registry) {
        registry.add("SEAT_IG_RELAY_PUBLIC_KEY", () -> InstagramRelayTests.PUBLIC_KEY);
    }

    private MockHttpServletRequestBuilder signed(byte[] bytes) throws Exception {
        String time = Long.toString(Instant.now().getEpochSecond());
        String nonce = UUID.randomUUID().toString();
        return post(UPLOAD).header("X-Office-Time", time).header("X-Office-Nonce", nonce)
                .header("X-Office-Signature", InstagramRelayTests.sign(time, nonce, bytes))
                .contentType(MediaType.IMAGE_JPEG).content(bytes);
    }

    @Test
    void 管理者セッションやCSRFでは署名を代替できず他のAPIの保護も維持する() throws Exception {
        var admin = user("admin").roles("ADMIN");
        byte[] jpeg = InstagramRelayTests.jpeg(320, 320);
        mvc.perform(post(UPLOAD).contentType(MediaType.IMAGE_JPEG).content(jpeg)).andExpect(status().isForbidden());
        mvc.perform(post(UPLOAD).with(admin).with(csrf()).contentType(MediaType.IMAGE_JPEG).content(jpeg))
                .andExpect(status().isForbidden());
        mvc.perform(post("/api/admin/instagram/photo").with(admin)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.error").value("CSRF"));
        mvc.perform(signed(jpeg).header("X-Office-Nonce", UUID.randomUUID().toString())).andExpect(status().isForbidden());
        mvc.perform(signed(jpeg).contentType(MediaType.IMAGE_PNG)).andExpect(status().isUnsupportedMediaType());
        mvc.perform(signed(new byte[3]))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("IG-PHOTO"));
        String url = PUBLIC + UUID.randomUUID() + ".jpg";
        mvc.perform(get(url)).andExpect(status().isNotFound());
        mvc.perform(head(url)).andExpect(status().isNotFound());
        mvc.perform(get(PUBLIC)).andExpect(status().isUnauthorized());
        mvc.perform(get(PUBLIC + "other.jpg")).andExpect(status().isUnauthorized());
        mvc.perform(post(url).with(csrf())).andExpect(status().isUnauthorized());
    }

    @Test
    void 署名だけでアップロードできセッションを作らず匿名で同じバイト列を取得できる() throws Exception {
        var bytes = InstagramRelayTests.jpeg(320, 320);
        var request = signed(bytes);
        var result = mvc.perform(request)
                .andExpect(status().isOk()).andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().doesNotExist("Set-Cookie"))
                .andExpect(jsonPath("$.sha256").value(HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes))))
                .andExpect(jsonPath("$.expiresAt").isNumber()).andReturn();
        assertThat(result.getRequest().getSession(false)).isNull();
        mvc.perform(request).andExpect(status().isForbidden());
        var body = json.readTree(result.getResponse().getContentAsByteArray());
        assertThat(body.size()).isEqualTo(3);
        String url = PUBLIC + UUID.fromString(body.path("photoId").asText()) + ".jpg";
        mvc.perform(get(url)).andExpect(status().isOk()).andExpect(content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andExpect(header().string("X-Robots-Tag", "noindex, nofollow"))
                .andExpect(content().bytes(bytes));
        mvc.perform(head(url)).andExpect(status().isOk()).andExpect(content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().longValue("Content-Length", bytes.length)).andExpect(content().bytes(new byte[0]));
    }
}
