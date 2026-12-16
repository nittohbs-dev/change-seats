package seatapp.service;

import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.MapperFeature;
import com.fasterxml.jackson.databind.json.JsonMapper;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.SignatureException;
import java.security.spec.X509EncodedKeySpec;
import java.time.Clock;
import java.util.Arrays;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import seatapp.entity.Account;
import seatapp.repository.SeatingRepository;
import seatapp.service.InstagramOfficeClient.Worker;

/** 撮影PCの専用署名でのみ、匿名の分身一覧の取得と定型の進捗通知を許す。 */
@Service
public class InstagramOffice {
    public static final String WORKERS = "/api/instagram/office/workers";
    public static final String EVENT = "/api/instagram/office/event";
    static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS).build();
    static final byte[] EMPTY = "{}".getBytes(StandardCharsets.UTF_8);
    private static final int SKEW = 90;
    private static final Set<String> POSTING = Set.of("PHOTO", "CHECKING", "WRITING", "CODEX_ANALYZING",
            "PREPARING", "PUBLISHING", "PUBLISHED", "FAILED", "UNKNOWN");
    private static final Set<String> ANALYSIS = Set.of("ANALYZING", "MEASURED", "LIKES", "FOLLOWERS");
    private final Clock clock;
    private final PublicKey key;
    private final SeatingRepository seating;
    private final EventBus events;
    private final Map<String, Long> nonces = new HashMap<>();

    public record Headers(String time, String nonce, String signature) {}
    record Progress(String avatar, Long seatId, String kind, Long delta,
                    Long partnerSeatId, String partnerAvatar, Long analysisStartedAt) {
        boolean valid(long now) {
            if (!workerId(seatId, avatar) || kind == null) return false;
            if (POSTING.contains(kind))
                return delta == null && partnerSeatId == null && partnerAvatar == null && analysisStartedAt == null;
            if (!ANALYSIS.contains(kind) || analysisStartedAt == null
                    || analysisStartedAt < now - 900_000L || analysisStartedAt > now + SKEW * 1000L) return false;
            if (partnerSeatId != null || partnerAvatar != null) {
                if (!workerId(partnerSeatId, partnerAvatar) || partnerSeatId.equals(seatId)) return false;
            }
            return kind.equals("LIKES") || kind.equals("FOLLOWERS")
                    ? delta != null && delta > 0 && delta <= Integer.MAX_VALUE : delta == null;
        }
    }

    @Autowired
    public InstagramOffice(@Value("${SEAT_IG_OFFICE_PUBLIC_KEY:}") String encoded,
                           @Value("${SEAT_IG_RELAY_PUBLIC_KEY:}") String relayKey,
                           SeatingRepository seating, EventBus events) {
        this(encoded.equals(relayKey) ? "" : encoded, seating, events, Clock.systemUTC());
    }

    InstagramOffice(String encoded, SeatingRepository seating, EventBus events, Clock clock) {
        this.clock = clock;
        this.seating = seating;
        this.events = events;
        this.key = decode(encoded);
    }

    private static PublicKey decode(String encoded) {
        if (encoded.length() != 60) return null;
        try {
            var spec = new X509EncodedKeySpec(Base64.getDecoder().decode(encoded));
            var key = KeyFactory.getInstance("Ed25519").generatePublic(spec);
            return Base64.getEncoder().encodeToString(key.getEncoded()).equals(encoded) ? key : null;
        } catch (GeneralSecurityException | IllegalArgumentException e) {
            return null;
        }
    }

    // 本文をそのまま署名。経路を含めることで通知用の署名を分身一覧に転用できない。
    static void message(Signature signature, String path, String time, String nonce, byte[] body) throws SignatureException {
        signature.update(("office-scene-v1\nPOST\n" + path + "\n" + time + "\n" + nonce + "\n")
                .getBytes(StandardCharsets.US_ASCII));
        signature.update(body);
    }

    private static ApiException denied() { return new ApiException(403, "FORBIDDEN"); }

    private byte[] verify(String path, Headers h, InputStream in) {
        if (key == null || h.time() == null || !h.time().matches("[0-9]{1,12}")
                || h.nonce() == null || !h.nonce().matches("[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}")
                || h.signature() == null || h.signature().length() != 88) throw denied();
        long time = Long.parseLong(h.time());
        if (Math.abs(clock.instant().getEpochSecond() - time) > SKEW) throw denied();
        try {
            byte[] body = in.readNBytes(513);
            if (body.length > 512) throw denied();
            var verifier = Signature.getInstance("Ed25519");
            verifier.initVerify(key);
            message(verifier, path, h.time(), h.nonce(), body);
            byte[] sig = Base64.getDecoder().decode(h.signature());
            if (sig.length != 64 || !verifier.verify(sig)) throw denied();
            synchronized (nonces) {
                long now = clock.instant().getEpochSecond();
                nonces.values().removeIf(expires -> expires < now);
                if (Math.abs(now - time) > SKEW || nonces.size() >= 256
                        || nonces.putIfAbsent(h.nonce(), time + SKEW) != null) throw denied();
            }
            return body;
        } catch (GeneralSecurityException | IllegalArgumentException | IOException e) {
            throw denied();
        }
    }

    static boolean workerId(Long seatId, String avatar) {
        return seatId != null && seatId >= 1 && seatId <= 24 && avatar != null && AccountService.AVATARS.contains(avatar);
    }

    private List<Worker> current() {
        return seating.workers().stream().map(w -> {
            String avatar = w.getAvatar(), costume = w.getCostume();
            return new Worker(w.getSeatId(),
                    avatar != null && AccountService.AVATARS.contains(avatar) ? avatar : Account.DEFAULT_AVATAR,
                    costume != null && AccountService.COSTUMES.contains(costume) ? costume : "none");
        }).toList();
    }

    public List<Worker> workers(Headers headers, InputStream body) {
        if (!Arrays.equals(EMPTY, verify(WORKERS, headers, body))) throw denied();
        return current();
    }

    private static boolean present(List<Worker> workers, Long seat, String avatar) {
        return workers.stream().anyMatch(w -> seat.equals(w.seatId()) && avatar.equals(w.avatar()));
    }

    public void notifyActivity(Headers headers, InputStream body) {
        Progress p;
        try {
            p = JSON.readValue(verify(EVENT, headers, body), Progress.class);
        } catch (IOException e) {
            throw denied();
        }
        if (p == null || !p.valid(clock.millis())) throw denied();
        // 撮影後に帰社・変更があった場合、別のキャラクターに吹き出しを出さない。
        List<Worker> now = current();
        if (!present(now, p.seatId(), p.avatar())
                || p.partnerSeatId() != null && !present(now, p.partnerSeatId(), p.partnerAvatar()))
            throw new ApiException(409, "IG-SLOT");
        if (p.analysisStartedAt() == null) {
            events.social(p.avatar(), p.kind(), null, p.seatId());
        } else {
            events.analysis(new EventBus.Analysis(p.avatar(), p.seatId(), p.partnerAvatar(),
                    p.partnerSeatId(), p.analysisStartedAt()), p.kind(), p.delta());
        }
    }
}
