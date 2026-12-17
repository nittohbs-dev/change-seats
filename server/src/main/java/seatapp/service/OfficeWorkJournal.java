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
import seatapp.repository.OfficeWorkRepository;
import seatapp.repository.OfficeWorkRepository.Actor;

/** AWS内だけで座席を利用者と対応付ける。PCや履歴APIに氏名・社員IDを含めない。 */
@Service
public class OfficeWorkJournal {
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final long KEEP = Duration.ofDays(30).toMillis();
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
        if (p.partnerSeatId() != null) {
            var partner = check(p.partnerSeatId(), p.partnerAvatar(), start);
            entries.save(new OfficeWorkEntry(partner.getAccountId(), p.partnerAvatar(), now, p.kind(), p.delta(), p.avatar()));
        }
        entries.save(new OfficeWorkEntry(actor.getAccountId(), p.avatar(), now, p.kind(), p.delta(), p.partnerAvatar()));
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
