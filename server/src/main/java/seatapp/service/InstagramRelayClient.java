package seatapp.service;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.net.http.HttpClient;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.Signature;
import java.security.spec.PKCS8EncodedKeySpec;
import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

/** Windows 側で検証済みの写真を1枚だけ署名して転送する。鍵、画像、取得 URL は保存しない。 */
public final class InstagramRelayClient {
    private static final String RELAY = "https://seats.nittohbs.com/api/instagram/relay";
    private static final ObjectMapper JSON = new ObjectMapper()
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);

    private InstagramRelayClient() {}

    /** jpeg は InstagramJpeg.read の出力。公開 URL の匿名取得と照合が済んだ場合だけ ID を返す。 */
    public static UUID upload(String privateKeyBase64, byte[] jpeg) {
        try (var client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build()) {
            var factory = new JdkClientHttpRequestFactory(client);
            factory.setReadTimeout(Duration.ofSeconds(15));
            return upload(RestClient.builder().requestFactory(factory).build(), Clock.systemUTC(), privateKeyBase64, jpeg);
        }
    }

    static UUID upload(RestClient http, Clock clock, String privateKeyBase64, byte[] jpeg) {
        try {
            if (jpeg == null || jpeg.length > 2 * 1024 * 1024) throw failed();
            byte[] photo = jpeg.clone();
            InstagramRelay.validate(photo);
            String hash = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(photo));
            String time = Long.toString(clock.instant().getEpochSecond());
            String nonce = UUID.randomUUID().toString();
            String signature = sign(privateKeyBase64, "office-relay-v1\n" + time + "\n" + nonce + "\n" + hash);
            var receipt = http.post().uri(RELAY).contentType(MediaType.IMAGE_JPEG).accept(MediaType.APPLICATION_JSON)
                    .header("X-Office-Time", time).header("X-Office-Nonce", nonce)
                    .header("X-Office-Signature", signature)
                    .contentLength(photo.length).body(out -> out.write(photo))
                    .exchange((request, response) -> {
                        if (response.getStatusCode().value() != 200
                                || !MediaType.APPLICATION_JSON.isCompatibleWith(response.getHeaders().getContentType()))
                            throw failed();
                        byte[] json = response.getBody().readNBytes(4097);
                        if (json.length > 4096) throw failed();
                        return JSON.readTree(json);
                    });
            if (receipt == null || !receipt.isObject() || receipt.has("error")) throw failed();
            String key = receipt.path("photoId").textValue();
            UUID id = UUID.fromString(key);
            var expiry = receipt.path("expiresAt");
            if (!id.toString().equals(key) || id.version() != 4 || id.variant() != 2
                    || !expiry.isIntegralNumber() || !expiry.canConvertToLong() || expiry.longValue() <= clock.millis()
                    || !hash.equals(receipt.path("sha256").textValue())) throw failed();

            // Meta が匿名で取得するものと同じ URL。署名情報も Cookie も付けない。
            byte[] served = http.get().uri(RELAY + "/" + id + ".jpg").accept(MediaType.IMAGE_JPEG)
                    .header(HttpHeaders.CACHE_CONTROL, "no-cache").exchange((request, response) -> {
                        var headers = response.getHeaders();
                        if (response.getStatusCode().value() != 200 || !MediaType.IMAGE_JPEG.includes(headers.getContentType())
                                || !headers.getValuesAsList(HttpHeaders.CACHE_CONTROL).contains("no-store")
                                || headers.getValuesAsList(HttpHeaders.AGE).stream().anyMatch(age -> !"0".equals(age))
                                || headers.containsKey(HttpHeaders.CONTENT_RANGE)) throw failed();
                        return response.getBody().readNBytes(photo.length + 1);
                    });
            if (!Arrays.equals(photo, served) || expiry.longValue() <= clock.millis()) throw failed();
            return id;
        } catch (GeneralSecurityException | RuntimeException ex) {
            // 通信や鍵の例外に含まれる応答本文・署名などを呼び出し元に渡さない。
            throw failed();
        }
    }

    private static String sign(String privateKeyBase64, String message) throws GeneralSecurityException {
        if (privateKeyBase64 == null || privateKeyBase64.length() > 1024) throw failed();
        byte[] encoded = Base64.getDecoder().decode(privateKeyBase64);
        try {
            var key = KeyFactory.getInstance("Ed25519").generatePrivate(new PKCS8EncodedKeySpec(encoded));
            var signature = Signature.getInstance("Ed25519");
            signature.initSign(key);
            signature.update(message.getBytes(StandardCharsets.UTF_8));
            return Base64.getEncoder().encodeToString(signature.sign());
        } finally {
            Arrays.fill(encoded, (byte) 0);
        }
    }

    private static IllegalStateException failed() { return new IllegalStateException("IG-RELAY"); }
}
