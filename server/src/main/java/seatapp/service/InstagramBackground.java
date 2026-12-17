package seatapp.service;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import seatapp.service.InstagramOfficeClient.Worker;

/** AWSの出勤中の分身を撮影するWindows常駐ジョブ。管理画面・ログインセッションに依存しない。 */
@Component
@ConditionalOnProperty(name = "seat.instagram.worker-only", havingValue = "true")
class InstagramBackground {
    private static final Logger log = LoggerFactory.getLogger(InstagramBackground.class);
    private static final ZoneId TOKYO = ZoneId.of("Asia/Tokyo");
    private static final long POLL = Duration.ofMinutes(2).toMillis();
    private static final long MAX_GAP = Duration.ofMinutes(3).toMillis();
    // 最後に確認できた席・分身・衣装の組合せと時刻だけ。変化する前の名簿は残さない。
    private record Observation(long slot, Set<Worker> workers, long fromMs, long atMs) {}
    private Observation observed;
    private long lastPollAt;
    private final InstagramOfficeClient office;
    private final InstagramCamera camera;
    private final InstagramAutomation automation;
    private final InstagramService instagram;
    private final String mode;
    private final Clock clock;
    private final Path dir;
    private LocalDate previewDay;
    private boolean waiting;
    private long retryPreviewAt;
    private Long skippedPhotoSlot;

    @Autowired
    InstagramBackground(InstagramOfficeClient office, InstagramCamera camera, InstagramAutomation automation,
                        InstagramService instagram, @Value("${SEAT_IG_BACKGROUND}") String mode) {
        this(office, camera, automation, instagram, mode, Clock.systemUTC(), Path.of("."));
    }

    InstagramBackground(InstagramOfficeClient office, InstagramCamera camera, InstagramAutomation automation,
                        InstagramService instagram, String mode, Clock clock, Path dir) {
        this.office = office;
        this.camera = camera;
        this.automation = automation;
        this.instagram = instagram;
        this.mode = mode;
        this.clock = clock.withZone(TOKYO);
        this.dir = dir;
        if (!office.enabled() || !mode.equals(automation.background) ||
                !(mode.equals("preview") && !instagram.preview().enabled()
                || mode.equals("publish") && instagram.usesRelay()))
            throw new IllegalStateException("バックグラウンド撮影の構成を確認してください");
    }

    @Scheduled(initialDelay = 15000, fixedDelay = 45000)
    void tick() {
        try {
            if (Files.exists(dir.resolve("STOP"))) {
                observed = null;
                return;
            }
            if (mode.equals("preview")) {
                int hour = clock.instant().atZone(TOKYO).getHour();
                if (hour < 9 || hour > 17 || clock.millis() < retryPreviewAt) return;
                retryPreviewAt = clock.millis() + 900_000;
                LocalDate today = LocalDate.now(clock);
                if (!today.equals(previewDay) && shoot(null)) previewDay = today;
                return;
            }
            // スリープ復帰時も受付中の枠だけを処理。過去の枠は取り戻さない。
            var local = clock.instant().atZone(TOKYO);
            if (local.getHour() < 8 || local.getHour() > 17) {
                observed = null;
                return;
            }
            var state = automation.status();
            long now = clock.millis();
            if (!state.enabled() || state.nextAt() == null || state.photoOpenAt() == null || state.photoCloseAt() == null
                    || state.photoCloseAt() <= now || state.nextAt() - now > InstagramCamera.LOOKBACK) {
                observed = null;
                return;
            }
            if (state.nextAt() > now) {
                observe(state.photoOpenAt(), now);
            } else if (state.awaitingPhoto() && local.getHour() >= 9 && local.getMinute() < 14) {
                if (!state.photoOpenAt().equals(skippedPhotoSlot)) shoot(state.photoOpenAt());
            } else {
                observed = null;
            }
        } catch (IOException | RuntimeException e) {
            observed = null;
            log.warn("AWSの出勤状況または撮影処理を確認できませんでした。未確定の枠だけ受付時間内に再確認します");
        }
    }

    private void observe(long slot, long now) {
        if (observed != null && observed.slot() != slot) observed = null;
        if (now >= lastPollAt && now - lastPollAt < POLL) return;
        lastPollAt = now;
        Set<Worker> workers = Set.copyOf(office.workers());
        long at = clock.millis();
        if (workers.isEmpty() || Files.exists(dir.resolve("STOP"))) {
            observed = null;
            return;
        }
        observed = new Observation(slot, workers, from(slot, workers, at), at);
    }

    private long from(long slot, Set<Worker> workers, long now) {
        if (observed == null || observed.slot() != slot || now < observed.atMs()
                || now - observed.atMs() > MAX_GAP || !observed.workers().equals(workers)) return now;
        return Math.max(observed.fromMs(), now - InstagramCamera.LOOKBACK);
    }

    @EventListener(ApplicationReadyEvent.class)
    void ready() {
        try {
            int count = office.workers().size();
            log.info("AWSオフィス接続確認済み。出勤者数 {}", count);
        } catch (RuntimeException unavailable) {
            log.warn("AWSオフィスに接続できません。撮影時に再確認します");
        }
        if ("publish".equals(mode)) {
            try {
                instagram.verify(instagram.preview().username());
                var state = automation.status();
                LocalDate through = automation.hourlyThrough();
                if (state.enabled() && through != null && !LocalDate.now(clock).isAfter(through))
                    log.info("{}まで9時から17時の毎時、以降は毎日正午。AWSに出勤者がいない枠は見送ります", through);
                log.info("Instagramの接続確認済み。{} 次回 {}",
                        state.status(), state.nextAt() == null ? "-" :
                        java.time.Instant.ofEpochMilli(state.nextAt()).atZone(TOKYO).toLocalDateTime());
            } catch (RuntimeException unavailable) {
                log.warn("Instagramの接続を確認できません。ネットワークと認証の有効期限を確認してください");
            }
        }
    }

    private boolean shoot(Long openAt) throws IOException {
        List<Worker> workers = List.copyOf(office.workers());
        if (workers.isEmpty()) {
            observed = null;
            if (!waiting) log.info("AWSオフィスの出勤者を待っています");
            waiting = true;
            return false;
        }
        waiting = false;
        long now = clock.millis();
        var team = InstagramTeam.forSlot(workers.stream().map(InstagramTeam.Member::new).toList(), now);
        Worker actor = workers.stream().filter(w -> w.seatId().equals(team.photographer().seatId())).findFirst().orElseThrow();
        long fromMs = openAt == null ? now : from(openAt, Set.copyOf(workers), now);
        observed = null;
        if (openAt != null) instagram.announce(actor.avatar(), actor.seatId(), "CAPTURING");
        byte[] jpeg = fromMs < now ? camera.capture(actor, workers, fromMs, now) : camera.capture(actor, workers);
        if (!current(workers)) return false;
        if (openAt == null) {
            Files.write(dir.resolve("preview.jpg"), InstagramJpeg.read(new ByteArrayInputStream(jpeg)));
            log.info("バックグラウンドの試写を保存しました。投稿は行いません");
            return true;
        }
        // 重複判定だけを撮り直す。観測した時間・担当者を固定し、原稿作成や公開を再試行しない。
        for (int retake = 0; ; retake++) {
            if (retake > 0) {
                if (!current(workers)) return false;
                var state = automation.status();
                if (!state.awaitingPhoto() || !openAt.equals(state.photoOpenAt())) return false;
                jpeg = camera.capture(actor, workers, fromMs, now, retake);
                if (!current(workers)) return false;
            }
            try {
                automation.receive(instagram.preview().username(), actor.avatar(), actor.seatId(), openAt,
                        new ByteArrayInputStream(jpeg));
                break;
            } catch (ApiException e) {
                if (e.status != 409 || !"IG-DUPLICATE".equals(e.code)) throw e;
                if (retake == InstagramCamera.MAX_RETAKES) {
                    skippedPhotoSlot = openAt;
                    log.info("撮り直した写真も公開済みの写真に似ていたため、今回の投稿を見送りました");
                    return false;
                }
            }
        }
        automation.runBackgroundDue(openAt, team, () -> current(workers));
        return true;
    }

    private boolean current(List<Worker> original) {
        if (Files.exists(dir.resolve("STOP"))) return false;
        var latest = office.workers();
        return !Files.exists(dir.resolve("STOP")) && latest.size() == original.size()
                && new HashSet<>(original).containsAll(latest);
    }
}
