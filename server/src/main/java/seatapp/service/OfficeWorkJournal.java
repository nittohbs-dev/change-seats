package seatapp.service;

import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.data.domain.PageRequest;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import seatapp.entity.Account;
import seatapp.entity.OfficeWorkEntry;
import seatapp.entity.OfficeWorkItem;
import seatapp.entity.Seat;
import seatapp.repository.OfficeWorkRepository;
import seatapp.repository.OfficeWorkRepository.Actor;

/** AWS内だけで座席を利用者と対応付ける。PCや履歴APIに氏名・社員IDを含めない。 */
@Service
public class OfficeWorkJournal {
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final long KEEP = Duration.ofDays(30).toMillis();
    // 制作の最長工程（音声・構成・描画）は計340秒。後続の別の投稿枠とは結び付けない。
    private static final long REEL_STEP_LIMIT = Duration.ofMinutes(10).toMillis();
    // 企画と台本は同じ担当がまとめて仕上げる。編集には書き出し後の公開前チェックも含む。
    private record Handoff(String previous, List<String> completed) {}
    private static final Map<String, Handoff> REEL_HANDOFFS = Map.of(
            "REEL_CREATING", new Handoff("REEL_SCRIPT", List.of("REEL_PLANNED", "REEL_SCRIPTED")),
            "REEL_EDITING", new Handoff("REEL_CREATING", List.of("REEL_CREATED")),
            "REEL_PUBLISHING", new Handoff("REEL_EDITING", List.of("REEL_EDITED")));
    private static final PageRequest LATEST = PageRequest.of(0, 60);
    private final OfficeWorkRepository entries;

    public OfficeWorkJournal(OfficeWorkRepository entries) {
        this.entries = entries;
    }

    public record History(String avatar, long since, List<OfficeWorkItem> items) {}
    public record Count(long seatId, String avatar, long since, long completed) {}
    public record WorkCounts(LocalDate day, List<Count> counts) {}

    @Transactional(readOnly = true)
    public WorkCounts counts() {
        var day = LocalDate.now(JST);
        long start = day.atStartOfDay(JST).toInstant().toEpochMilli();
        long end = day.plusDays(1).atStartOfDay(JST).toInstant().toEpochMilli();
        var counts = entries.completions(start, end, AccountService.AVATARS, Account.DEFAULT_AVATAR).stream()
                .map(c -> new Count(c.getSeatId(), c.getAvatar(), c.getSeatedAt().toEpochMilli(), c.getCompleted()))
                .toList();
        return new WorkCounts(day, counts);
    }

    private static String avatarOf(Actor actor) {
        String avatar = actor.getAvatar();
        return avatar != null && AccountService.AVATARS.contains(avatar) ? avatar : Account.DEFAULT_AVATAR;
    }

    private static ApiException missing() { return new ApiException(404, "IG-NOT-FOUND"); }
    private static ApiException changed() { return new ApiException(409, "IG-SLOT"); }

    private Actor check(long seatId, String avatar, long startedAt) {
        var actor = entries.actor(seatId).orElseThrow(OfficeWorkJournal::changed);
        if (!avatarOf(actor).equals(avatar) || actor.getSeatedAt().toEpochMilli() > startedAt) throw changed();
        return actor;
    }

    @Transactional
    public void record(InstagramOffice.Progress p) {
        long now = System.currentTimeMillis();
        long start = p.analysisStartedAt() == null ? now : p.analysisStartedAt();
        var actor = check(p.seatId(), p.avatar(), start);
        finishPreviousReelStep(p.kind(), now);
        // 王冠本人の在席中に届いた集計結果を報告として記録する。訪問演出は端末ごとに再生される。
        String report = switch (p.kind()) {
            case "MEASURED" -> "PHOTO_REPORTED";
            case "REEL_ANALYZED" -> "REEL_REPORTED";
            default -> null;
        };
        if (report != null && !entries.reportRecipientPresent(Seat.CROWN_SEAT)) report = null;
        if (p.partnerSeatId() != null) {
            var partner = check(p.partnerSeatId(), p.partnerAvatar(), start);
            recordFor(partner, p.avatar(), p, now, report);
        }
        recordFor(actor, p.partnerAvatar(), p, now, report);
    }

    private void recordFor(Actor actor, String partner, InstagramOffice.Progress p, long now, String report) {
        entries.save(new OfficeWorkEntry(actor.getAccountId(), avatarOf(actor), now, p.kind(), p.delta(), partner));
        if (report != null) {
            entries.save(new OfficeWorkEntry(actor.getAccountId(), avatarOf(actor), now, report, null, partner));
        }
    }

    // 常駐PCはリールを1本ずつ処理し、前工程の成功後にだけ次の開始を送る。
    // 写真の通知が間に入っても、直前のリールの履歴から担当者を特定する。
    private void finishPreviousReelStep(String next, long now) {
        var handoff = REEL_HANDOFFS.get(next);
        if (handoff == null) return;
        var previous = entries.findFirstByKindStartingWithOrderBySequenceIdDesc("REEL_").orElse(null);
        if (previous == null || !handoff.previous().equals(previous.kind)
                || previous.occurredAt > now || now - previous.occurredAt > REEL_STEP_LIMIT) return;
        for (var task : handoff.completed()) {
            entries.save(new OfficeWorkEntry(previous.accountId, previous.avatar, now, task, null, null));
        }
    }

    @Transactional
    public Map<InstagramTeam.Member, String> report(InstagramOffice.Report report, byte[] thumbnail) {
        var actor = check(report.seatId(), report.avatar(), report.publishedAt());
        if (entries.existsByPublishedAt(report.publishedAt())) return Map.of();
        // 通知の表示順はAWSの受信時刻で統一し、投稿PCとの時計のずれで完了が前後しないようにする。
        var row = new OfficeWorkEntry(actor.getAccountId(), report.avatar(), System.currentTimeMillis(), "PUBLISHED", null, null);
        row.publishedAt = report.publishedAt();
        row.observation = report.observation();
        row.guidance = report.guidance();
        row.caption = report.caption();
        row.instruction = report.instruction();
        row.thumbnail = thumbnail;
        entries.save(row);
        var linked = new LinkedHashMap<InstagramTeam.Member, String>();
        link(row, report.photographer(), "PHOTO_USED", linked);
        link(row, report.writer(), "DRAFT_USED", linked);
        return linked;
    }

    private void link(OfficeWorkEntry report, InstagramTeam.Member member, String kind,
                      Map<InstagramTeam.Member, String> linked) {
        if (member == null) return;
        // 送信中に退席した人には紐付けず、他の人の確定した成果物は残す。
        var actor = entries.actor(member.seatId()).orElse(null);
        if (actor == null || !avatarOf(actor).equals(member.avatar())
                || actor.getSeatedAt().toEpochMilli() > report.publishedAt) return;
        var item = new OfficeWorkEntry(actor.getAccountId(), member.avatar(), report.occurredAt, kind, null, report.avatar);
        item.reportItemId = report.itemId;
        entries.save(item);
        linked.put(member, kind);
    }

    @Transactional(readOnly = true)
    public History history(long seatId) {
        var actor = entries.actor(seatId).orElseThrow(OfficeWorkJournal::missing);
        var avatar = avatarOf(actor);
        return new History(avatar, actor.getSeatedAt().toEpochMilli(),
                entries.recent(actor.getAccountId(), avatar, System.currentTimeMillis() - KEEP, LATEST));
    }

    @Transactional(readOnly = true)
    public byte[] photo(long seatId, UUID itemId) {
        var actor = entries.actor(seatId).orElseThrow(OfficeWorkJournal::missing);
        return entries.photo(itemId, actor.getAccountId(), avatarOf(actor), System.currentTimeMillis() - KEEP)
                .orElseThrow(OfficeWorkJournal::missing);
    }

    // 保持期限を過ぎた行は、次回清掃を待たず一覧・画像のいずれからも読めなくする。
    @Scheduled(cron = "0 20 3 * * *", zone = "Asia/Tokyo")
    @Transactional
    public void purge() {
        entries.deleteExpired(System.currentTimeMillis() - KEEP);
    }
}
