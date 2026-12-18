package seatapp.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.annotation.PreDestroy;
import jakarta.servlet.http.HttpSession;
import java.io.IOException;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.springframework.beans.factory.annotation.Autowired;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * 全員の画面へ「席の状況などが変わった」と即座に知らせる（SSE）。
 * 座席の変更は連番だけを送る。キャラクターの動きは座席と別のイベントで知らせる。
 */
@Component
public class EventBus {
    private static final Logger log = LoggerFactory.getLogger(EventBus.class);
    private final Map<SseEmitter, HttpSession> clients = new ConcurrentHashMap<>();
    private final AtomicLong version = new AtomicLong(System.currentTimeMillis());
    private InstagramOfficeClient office;

    @Autowired
    void connectOffice(InstagramOfficeClient office) {
        if (office.enabled()) this.office = office;
    }
    private static final Set<String> SOCIAL = Set.of("CAPTURING", "PHOTO", "CHECKING", "WRITING", "CODEX_DONE",
            "PHOTO_USED", "DRAFT_USED", "PREPARING", "PUBLISHING",
            "PUBLISHED", "FAILED", "UNKNOWN", "ANALYZING", "MEASURED", "LIKES", "FOLLOWERS", "CODEX_ANALYZING");
    record Analysis(String avatar, Long seatId, String partnerAvatar, Long partnerSeatId, long startedAt) {}

    @JsonInclude(JsonInclude.Include.NON_NULL)
    private record Social(String id, String avatar, String kind, @JsonInclude(JsonInclude.Include.ALWAYS) Long delta,
                          long at, Long seatId, String partnerAvatar, Long partnerSeatId, Long analysisStartedAt) {}

    // 1台のPCでリールを1本ずつ制作。画面を後から開いた社員にも、進行中の1工程だけを伝える。
    private volatile Social currentReel;

    // 遅い接続で投稿や分析を止めない。順序を保ち、通知が滞留した時は古い分を破棄する。
    private final ThreadPoolExecutor notifications = new ThreadPoolExecutor(0, 1, 1, TimeUnit.MINUTES,
            new ArrayBlockingQueue<>(64), Thread.ofVirtual().name("office-social").factory(),
            new ThreadPoolExecutor.DiscardOldestPolicy());

    @PreDestroy
    void close() { notifications.shutdownNow(); }

    /** 画面が接続してきた時。再接続でも追いつけるよう、最初に今の連番を送る。 */
    public SseEmitter subscribe(HttpSession session, long timeout) {
        SseEmitter emitter = new SseEmitter(timeout);   // 切れたらブラウザが自動で再接続する
        clients.put(emitter, session);
        emitter.onCompletion(() -> clients.remove(emitter));
        emitter.onTimeout(() -> { clients.remove(emitter); emitter.complete(); });
        emitter.onError((e) -> clients.remove(emitter));
        try {
            emitter.send(SseEmitter.event().reconnectTime(3000).name("changed").data(version.get()));
            var reel = currentReel;
            if (reel != null && System.currentTimeMillis() - reel.at() <
                    TimeUnit.MINUTES.toMillis(reel.kind().equals("REEL_PUBLISHING") ? 8 : 5)) {
                emitter.send(SseEmitter.event().name("office-social").data(reel, MediaType.APPLICATION_JSON));
            }
        } catch (IOException | IllegalStateException e) {
            clients.remove(emitter);
        }
        return emitter;
    }

    /** 変化があった時に、接続中の全員へ知らせる */
    public void changed() {
        long v = version.incrementAndGet();
        broadcast(SseEmitter.event().name("changed").data(v));
    }

    // 表示中の社員だけが更新分を読み直す。画像・投稿本文・集計値はイベントに含めない。
    void television(long measuredAt) {
        if (!clients.isEmpty()) notifications.execute(() -> broadcast(
                SseEmitter.event().name("instagram-tv").data(Map.of("measuredAt", measuredAt), MediaType.APPLICATION_JSON)));
    }

    public void social(String avatar, String kind) {
        social(avatar, kind, null);
    }

    void social(String avatar, String kind, Long delta) {
        social(avatar, kind, delta, null);
    }

    void social(String avatar, String kind, Long delta, Long seatId) {
        send(avatar, kind, delta, seatId, null, null);
    }

    void published(InstagramOffice.Report report) {
        send(report.avatar(), "PUBLISHED", null, report.seatId(), null, report);
    }

    void analysis(Analysis team, String kind, Long delta) {
        if ((team.partnerSeatId() == null) != (team.partnerAvatar() == null)) return;
        if (team.partnerSeatId() != null && (team.seatId() == null || team.partnerSeatId().equals(team.seatId())
                || !AccountService.AVATARS.contains(team.partnerAvatar()))) return;
        send(team.avatar(), kind, delta, team.seatId(), team, null);
    }

    private void send(String avatar, String kind, Long delta, Long seatId, Analysis team, InstagramOffice.Report report) {
        if (kind == null || avatar == null || !AccountService.AVATARS.contains(avatar)) return;
        boolean reel = InstagramOffice.REEL_STEPS.contains(kind) || InstagramOffice.REEL_RESULTS.contains(kind);
        if (reel ? team != null || !InstagramOffice.workerId(seatId, avatar) : !SOCIAL.contains(kind)) return;
        boolean increase = "LIKES".equals(kind) || "FOLLOWERS".equals(kind);
        if (increase ? delta == null || delta <= 0 : delta != null) return;
        var data = new Social(UUID.randomUUID().toString(), avatar, kind, delta, System.currentTimeMillis(), seatId,
                team == null ? null : team.partnerAvatar(), team == null ? null : team.partnerSeatId(),
                team == null ? null : team.startedAt());
        var previous = currentReel;
        if (reel) currentReel = InstagramOffice.REEL_STEPS.contains(kind) ? data : null;
        else if (kind.equals("UNKNOWN") && previous != null && previous.kind().equals("REEL_PUBLISHING")
                && previous.seatId().equals(seatId) && previous.avatar().equals(avatar)) currentReel = null;
        if (clients.isEmpty() && office == null) return;
        notifications.execute(() -> {
            broadcast(SseEmitter.event().name("office-social").data(data, MediaType.APPLICATION_JSON));
            if (office != null && seatId != null) {
                try {
                    // 公開完了は業務記録と1件にまとめる。SSEには従来の進捗だけを流す。
                    if (report != null) office.report(report);
                    else office.send(avatar, seatId, kind, delta, data.partnerSeatId(), data.partnerAvatar(), data.analysisStartedAt());
                } catch (RuntimeException ignored) {
                    log.warn("オフィスへの進捗通知を見送りました");
                }
            }
        });
    }

    /** 15秒ごとの空信号（途中の機器に接続を切られないように）。接続が切れた画面はここで取り除く。 */
    @Scheduled(fixedRate = 15000)
    public void heartbeat() {
        broadcast(SseEmitter.event().comment("ping"));
    }

    public int clientCount() { return clients.size(); }

    private void broadcast(SseEmitter.SseEventBuilder event) {
        clients.forEach((c, session) -> {
            try {
                session.getCreationTime(); // ログアウト等で無効になったセッションへは配信しない。
            } catch (IllegalStateException expired) {
                clients.remove(c);
                c.complete();
                return;
            }
            try {
                c.send(event);
            } catch (IOException | RuntimeException e) {
                clients.remove(c);
                log.debug("接続が切れた画面を取り除いた");
            }
        });
    }
}
