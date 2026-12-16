package seatapp.service;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.MessageDigest;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.HexFormat;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;

/** 管理PCで検査済みのJPEGを短時間だけ中継する。画像も取得用IDも永続化しない。 */
@Service
public class InstagramRelay {
    public record Receipt(UUID photoId, String sha256, long expiresAt) {}
    private record Photo(byte[] jpeg, long expiresAt) {}
    private static final int MAX_BYTES = 2 * 1024 * 1024;
    private static final int MAX_PHOTOS = 5;
    private static final long TTL = Duration.ofMinutes(15).toMillis();
    private static final int SKEW_SECONDS = 90;
    private final PublicKey key;
    private final Clock clock;
    private final Map<UUID, Photo> photos = new HashMap<>();
    private final Map<String, Long> nonces = new HashMap<>();

    @Autowired
    public InstagramRelay(@Value("${SEAT_IG_RELAY_PUBLIC_KEY:}") String encoded) {
        this(encoded, Clock.systemUTC());
    }

    InstagramRelay(String encoded, Clock clock) {
        this.key = publicKey(encoded);
        this.clock = clock;
    }

    private static PublicKey publicKey(String encoded) {
        if (encoded == null || encoded.length() != 60) return null;
        try {
            var spec = new X509EncodedKeySpec(Base64.getDecoder().decode(encoded));
            var key = KeyFactory.getInstance("Ed25519").generatePublic(spec);
            return Base64.getEncoder().encodeToString(key.getEncoded()).equals(encoded) ? key : null;
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return null;
        }
    }

    public Receipt upload(String time, String nonce, String signature, InputStream input) {
        if (key == null || time == null || !time.matches("0|[1-9][0-9]{0,11}") ||
                nonce == null || !nonce.matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}") ||
                signature == null || signature.length() != 88) throw forbidden();
        long seconds = Long.parseLong(time);
        if (!current(seconds)) throw forbidden();
        byte[] jpeg;
        try {
            jpeg = input.readNBytes(MAX_BYTES + 1);
        } catch (IOException e) {
            throw new ApiException(400, "IG-PHOTO");
        }
        if (jpeg.length > MAX_BYTES) throw new ApiException(413, "IG-PHOTO");
        String sha256;
        try {
            sha256 = HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(jpeg));
            var verifier = Signature.getInstance("Ed25519");
            verifier.initVerify(key);
            verifier.update(("office-relay-v1\n" + time + "\n" + nonce + "\n" + sha256).getBytes(StandardCharsets.UTF_8));
            byte[] signed = Base64.getDecoder().decode(signature);
            if (signed.length != 64 || !Base64.getEncoder().encodeToString(signed).equals(signature)
                    || !verifier.verify(signed)) throw forbidden();
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            throw forbidden();
        }
        acceptNonce(nonce, seconds);
        validate(jpeg);
        return store(jpeg, sha256);
    }

    private static ApiException forbidden() { return new ApiException(403, "FORBIDDEN"); }

    private boolean current(long seconds) {
        return Math.abs(clock.millis() / 1000 - seconds) <= SKEW_SECONDS;
    }

    // ボディの受信中に期限切れになった署名も拒否し、同時に届いた同じ署名は一度しか使えない。
    private synchronized void acceptNonce(String nonce, long seconds) {
        purgeExpired();
        if (!current(seconds) || nonces.size() >= 256 || nonces.putIfAbsent(nonce, clock.millis() + TTL) != null)
            throw forbidden();
    }

    static void validate(byte[] jpeg) {
        // 寸法・形式・デコードを既存の処理で検査。再符号化した画像は標準ヘッダーの照合のみに使う。
        byte[] clean = InstagramJpeg.read(new ByteArrayInputStream(jpeg));
        int start = 2; // SOIの直後から、Java ImageIOが生成した各セグメントをSOSまでたどる。
        while (true) {
            int marker = clean[start + 1] & 0xff;
            int length = ((clean[start + 2] & 0xff) << 8) | (clean[start + 3] & 0xff);
            start += 2 + length;
            if (marker == 0xda) break;
        }
        // 標準のJFIF情報だけを許可し、EXIF・コメント・埋め込みサムネイル等の追加を拒否する。
        if (jpeg.length <= start + 2 || !Arrays.equals(jpeg, 0, start, clean, 0, start)
                || (jpeg[jpeg.length - 2] & 0xff) != 0xff || (jpeg[jpeg.length - 1] & 0xff) != 0xd9)
            throw new ApiException(400, "IG-PHOTO");
        // 単一スキャンの圧縮データ内ではFFの直後は00。途中のEOIや追加セグメントを通さない。
        for (int i = start; i < jpeg.length - 2; i++) {
            if ((jpeg[i] & 0xff) == 0xff && jpeg[++i] != 0) throw new ApiException(400, "IG-PHOTO");
        }
    }

    private synchronized Receipt store(byte[] jpeg, String sha256) {
        purgeExpired();
        if (photos.size() >= MAX_PHOTOS) throw new ApiException(429, "IG-SLOT");
        UUID id = UUID.randomUUID();
        long expiresAt = clock.millis() + TTL;
        photos.put(id, new Photo(jpeg, expiresAt));
        return new Receipt(id, sha256, expiresAt);
    }

    public synchronized Optional<byte[]> photo(UUID id) {
        purgeExpired();
        Photo photo = photos.get(id);
        return photo == null ? Optional.empty() : Optional.of(photo.jpeg().clone());
    }

    @Scheduled(fixedDelay = 30000)
    public synchronized void purgeExpired() {
        long now = clock.millis();
        photos.values().removeIf(photo -> now >= photo.expiresAt());
        nonces.values().removeIf(expiresAt -> now >= expiresAt);
    }
}
