package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.content;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.method;
import static org.springframework.test.web.client.match.MockRestRequestMatchers.requestTo;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withStatus;
import static org.springframework.test.web.client.response.MockRestResponseCreators.withSuccess;

import java.awt.image.BufferedImage;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.Signature;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Set;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.client.MockRestServiceServer;
import org.springframework.test.web.client.ResponseActions;
import org.springframework.web.client.RestClient;

/** 署名鍵はテストごとに生成。接続先はすべてモック。 */
class InstagramRelayClientTests {
    private static final String URL = "https://seats.nittohbs.com/api/instagram/relay";
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-17T00:00:00Z"), ZoneOffset.UTC);
    private final RestClient.Builder builder = RestClient.builder();
    private final MockRestServiceServer server = MockRestServiceServer.bindTo(builder).build();
    private final RestClient http = builder.build();
    private final Set<UUID> nonces = new HashSet<>();
    private KeyPair keys;
    private String privateKey;
    private byte[] jpeg;
    private String hash;

    @BeforeEach
    void init() throws Exception {
        keys = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
        privateKey = Base64.getEncoder().encodeToString(keys.getPrivate().getEncoded());
        var bytes = new ByteArrayOutputStream();
        try (var out = new MemoryCacheImageOutputStream(bytes)) {
            ImageIO.write(new BufferedImage(320, 320, BufferedImage.TYPE_INT_RGB), "jpeg", out);
        }
        jpeg = InstagramJpeg.read(new ByteArrayInputStream(bytes.toByteArray()));
        hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(jpeg));
    }

    @AfterEach
    void verifyRequests() { server.verify(); }

    private ResponseActions upload() {
        return server.expect(requestTo(URL)).andExpect(method(HttpMethod.POST))
                .andExpect(content().contentType(MediaType.IMAGE_JPEG)).andExpect(content().bytes(jpeg))
                .andExpect(request -> {
                    var headers = request.getHeaders();
                    assertThat(headers).doesNotContainKeys(HttpHeaders.AUTHORIZATION, HttpHeaders.COOKIE, "X-XSRF-TOKEN");
                    assertThat(headers.toString()).doesNotContain(privateKey);
                    String time = headers.getFirst("X-Office-Time");
                    String nonce = headers.getFirst("X-Office-Nonce");
                    assertThat(time).isEqualTo(Long.toString(CLOCK.instant().getEpochSecond()));
                    UUID id = UUID.fromString(nonce);
                    assertThat(nonce).isEqualTo(id.toString());
                    assertThat(nonces.add(id)).isTrue();
                    try {
                        var verifier = Signature.getInstance("Ed25519");
                        verifier.initVerify(keys.getPublic());
                        String signed = "office-relay-v1\n" + time + "\n" + nonce + "\n" + hash;
                        verifier.update(signed.getBytes(StandardCharsets.UTF_8));
                        assertThat(verifier.verify(Base64.getDecoder().decode(headers.getFirst("X-Office-Signature")))).isTrue();
                    } catch (GeneralSecurityException unexpected) {
                        throw new AssertionError(unexpected);
                    }
                });
    }

    private String receipt(String id, String digest, long expiry) {
        return "{\"photoId\":\"" + id + "\",\"sha256\":\"" + digest + "\",\"expiresAt\":" + expiry + "}";
    }

    private ResponseActions publishAndRead(UUID id) {
        upload().andRespond(withSuccess(receipt(id.toString(), hash, CLOCK.millis() + 900_000), MediaType.APPLICATION_JSON));
        return server.expect(requestTo(URL + "/" + id + ".jpg")).andExpect(method(HttpMethod.GET))
                .andExpect(request -> {
                    var headers = request.getHeaders();
                    assertThat(headers.getCacheControl()).isEqualTo("no-cache");
                    assertThat(headers).doesNotContainKeys(HttpHeaders.AUTHORIZATION, HttpHeaders.COOKIE, "X-Office-Time",
                            "X-Office-Nonce", "X-Office-Signature");
                });
    }

    private void reject(String key, byte[] image) {
        assertThatThrownBy(() -> InstagramRelayClient.upload(http, CLOCK, key, image))
                .isInstanceOf(IllegalStateException.class).hasMessage("IG-RELAY").hasNoCause();
    }

    @Test
    void 毎回異なる署名用IDで送信し匿名で取得できた同じJPEGのIDだけを返す() {
        UUID first = UUID.randomUUID(), second = UUID.randomUUID();
        publishAndRead(first).andRespond(withSuccess(jpeg, MediaType.IMAGE_JPEG).header(HttpHeaders.CACHE_CONTROL, "no-store"));
        publishAndRead(second).andRespond(withSuccess(jpeg, MediaType.parseMediaType("image/jpeg;charset=UTF-8"))
                .header(HttpHeaders.CACHE_CONTROL, "no-store"));
        assertThat(InstagramRelayClient.upload(http, CLOCK, privateKey, jpeg)).isEqualTo(first);
        assertThat(InstagramRelayClient.upload(http, CLOCK, privateKey, jpeg)).isEqualTo(second);
        assertThat(nonces).hasSize(2);
    }

    @Test
    void 鍵の形式や画像の検査に失敗したときは送信しない() {
        reject(null, jpeg);
        reject("bad-key", jpeg);
        reject(Base64.getEncoder().encodeToString(keys.getPublic().getEncoded()), jpeg);
        reject(privateKey, new byte[0]);
        reject(privateKey, new byte[2 * 1024 * 1024 + 1]);
        reject(privateKey, Arrays.copyOf(jpeg, jpeg.length + 1));
    }

    @ParameterizedTest
    @ValueSource(strings = {"redirect", "digest", "id", "expired", "malformed", "oversized"})
    void 中継先の応答に問題があれば取得も再送もしない(String mode) {
        String id = UUID.randomUUID().toString();
        long later = CLOCK.millis() + 900_000;
        if (mode.equals("redirect")) {
            upload().andRespond(withStatus(HttpStatus.TEMPORARY_REDIRECT).header(HttpHeaders.LOCATION, "https://example.org/"));
        } else {
            String body = switch (mode) {
                case "digest" -> receipt(id, "0".repeat(64), later);
                case "id" -> receipt("../other", hash, later);
                case "expired" -> receipt(id, hash, CLOCK.millis());
                case "oversized" -> " ".repeat(4096) + receipt(id, hash, later);
                default -> "sensitive error";
            };
            upload().andRespond(withSuccess(body, MediaType.APPLICATION_JSON));
        }
        reject(privateKey, jpeg);
    }

    @ParameterizedTest
    @ValueSource(strings = {"changed", "extra", "cached", "missing", "type", "redirect"})
    void 画像の改変やキャッシュや転送は拒否する(String mode) {
        var get = publishAndRead(UUID.randomUUID());
        if (mode.equals("redirect")) {
            get.andRespond(withStatus(HttpStatus.FOUND).header(HttpHeaders.LOCATION, "https://example.org/"));
        } else {
            byte[] data = Arrays.copyOf(jpeg, jpeg.length + (mode.equals("extra") ? 1 : 0));
            if (mode.equals("changed")) data[20] ^= 1;
            var response = withSuccess(data, mode.equals("type") ? MediaType.TEXT_HTML : MediaType.IMAGE_JPEG);
            if (!mode.equals("missing")) response.header(HttpHeaders.CACHE_CONTROL, "no-store");
            if (mode.equals("cached")) response.header(HttpHeaders.AGE, "5");
            get.andRespond(response);
        }
        reject(privateKey, jpeg);
    }
}
