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
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import seatapp.entity.Account;
import seatapp.repository.SeatingRepository;
import seatapp.service.InstagramOfficeClient.Worker;

/** 撮影PCからの署名付き要求。業務の詳細は公開後の専用経路でのみ受け取り、SSEに載せない。 */
@Service
public class InstagramOffice {
    public static final String WORKERS = "/api/instagram/office/workers";
    public static final String EVENT = "/api/instagram/office/event";
    public static final String REPORT = "/api/instagram/office/report";
    public static final String TV = "/api/instagram/office/tv";
    static final int TV_LIMIT = 1024 * 1024;
    static final int REPORT_LIMIT = 16 * 1024;
    static final JsonMapper JSON = JsonMapper.builder()
            .enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
            .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
            .disable(DeserializationFeature.ACCEPT_FLOAT_AS_INT)
            .disable(MapperFeature.ALLOW_COERCION_OF_SCALARS).build();
    private static final byte[] EMPTY = "{}".getBytes(StandardCharsets.UTF_8);
    // 旧撮影PCとリールPCは {} を署名し、姫路の一般席だけを受け取る。
    static final byte[] ALL_OFFICES = "{\"office\":\"all\"}".getBytes(StandardCharsets.UTF_8);
    private static final int SKEW = 90;
    private static final Set<String> POSTING = Set.of("CAPTURING", "PHOTO", "CHECKING", "WRITING", "CODEX_ANALYZING", "CODEX_DONE",
            "PREPARING", "PUBLISHING", "PUBLISHED", "FAILED", "UNKNOWN");
    static final Set<String> REEL_STEPS = Set.of("REEL_SCRIPT", "REEL_CREATING", "REEL_EDITING",
            "REEL_PUBLISHING", "REEL_ANALYZING");
    static final Set<String> REEL_RESULTS = Set.of("REEL_PUBLISHED", "REEL_FAILED", "REEL_STOPPED", "REEL_ANALYZED");
    private static final Set<String> ANALYSIS = Set.of("ANALYZING", "MEASURED", "LIKES", "FOLLOWERS");
    private final Clock clock;
    private final PublicKey key;
    private final SeatingRepository seating;
    private final EventBus events;
    private final OfficeWorkJournal journal;
    private final InstagramRelay relay;
    private final Map<String, Long> nonces = new HashMap<>();

    public record Headers(String time, String nonce, String signature) {}
    // CLIの標準出力や実行環境を受け取らない。画像は公開に使った一時配信IDから一度だけ縮小する。
    public record Report(Long seatId, String avatar, long publishedAt, String observation,
                         String guidance, String caption, String instruction, UUID photoId,
                         InstagramTeam.Member photographer, InstagramTeam.Member writer) {
        // 旧PCおよび一人勤務では、公開担当だけで全工程を完了する。
        Report(Long seatId, String avatar, long publishedAt, String observation,
               String guidance, String caption, String instruction, UUID photoId) {
            this(seatId, avatar, publishedAt, observation, guidance, caption, instruction, photoId, null, null);
        }
        private boolean contributor(InstagramTeam.Member member) {
            return member == null || (workerId(member.seatId(), member.avatar()) && !member.seatId().equals(seatId));
        }
        private static final Pattern UNSAFE = Pattern.compile(
                "(?iu)[\\p{Cc}&&[^\\n\\r]]|[\\p{Cf}]|[@＠]|https?[:：]|www[.．]|BEGIN .*PRIVATE KEY|bearer\\s+|access_token[=:]");
        private static boolean field(String value, int max) {
            return value != null && !value.isBlank() && value.length() <= max && !UNSAFE.matcher(value).find();
        }
        boolean valid(long now) {
            return workerId(seatId, avatar) && publishedAt >= now - 900_000 && publishedAt <= now + SKEW * 1000L
                    && contributor(photographer) && contributor(writer)
                    && (writer == null || photographer != null && !writer.seatId().equals(photographer.seatId()))
                    && photoId != null && field(observation, 600)
                    && !observation.matches("(?s).*(席番号|[0-9０-９]+番席).*") && field(guidance, 1000)
                    && field(caption, 600) && field(instruction, 2000);
        }
    }
    record Progress(String avatar, Long seatId, String kind, Long delta,
                    Long partnerSeatId, String partnerAvatar, Long analysisStartedAt) {
        boolean valid(long now) {
            if (!workerId(seatId, avatar) || kind == null) return false;
            boolean reel = REEL_STEPS.contains(kind) || REEL_RESULTS.contains(kind);
            if (reel && !himejiSeat(seatId)) return false;
            if (POSTING.contains(kind) || reel)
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
                           SeatingRepository seating, EventBus events, OfficeWorkJournal journal, InstagramRelay relay) {
        this.clock = Clock.systemUTC();
        this.seating = seating;
        this.events = events;
        this.journal = journal;
        this.relay = relay;
        this.key = decode(encoded.equals(relayKey) ? "" : encoded);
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
            int limit = TV.equals(path) ? TV_LIMIT : REPORT.equals(path) ? REPORT_LIMIT : 512;
            byte[] body = in.readNBytes(limit + 1);
            if (body.length > limit) throw denied();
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

    static boolean himejiSeat(Long id) {
        return id != null && id >= 1 && id <= 24;
    }

    static boolean workerId(Long seatId, String avatar) {
        return (himejiSeat(seatId) || seatId != null && seatId >= 101 && seatId <= 124)
                && avatar != null && AccountService.AVATARS.contains(avatar);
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
        byte[] request = verify(WORKERS, headers, body);
        if (Arrays.equals(ALL_OFFICES, request)) return current();
        if (Arrays.equals(EMPTY, request)) return current().stream().filter(w -> himejiSeat(w.seatId())).toList();
        throw denied();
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
        journal.record(p);
        if (p.analysisStartedAt() == null) {
            events.social(p.avatar(), p.kind(), null, p.seatId());
        } else {
            events.analysis(new EventBus.Analysis(p.avatar(), p.seatId(), p.partnerAvatar(),
                    p.partnerSeatId(), p.analysisStartedAt()), p.kind(), p.delta());
        }
    }

    public OfficeTv.Batch tv(Headers headers, InputStream body) {
        try {
            return JSON.readValue(verify(TV, headers, body), OfficeTv.Batch.class);
        } catch (IOException e) {
            throw denied();
        }
    }

    public void report(Headers headers, InputStream body) {
        Report report;
        try {
            report = JSON.readValue(verify(REPORT, headers, body), Report.class);
        } catch (IOException e) {
            throw denied();
        }
        if (report == null || !report.valid(clock.millis())) throw denied();
        var workers = current();
        if (!present(workers, report.seatId(), report.avatar())) throw new ApiException(409, "IG-SLOT");
        // 写真の一時URLは延長しない。ログイン後にのみ取得できる縮小版を履歴へ保存する。
        byte[] thumbnail = relay.photo(report.photoId()).map(InstagramJpeg::thumbnail).orElse(null);
        var linked = journal.report(report, thumbnail);
        events.social(report.avatar(), "PUBLISHED", null, report.seatId());
        linked.forEach((member, kind) -> events.social(member.avatar(), kind, null, member.seatId()));
    }
}
