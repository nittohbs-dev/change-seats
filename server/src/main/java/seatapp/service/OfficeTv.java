package seatapp.service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Pattern;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import seatapp.entity.OfficeTvEntry;
import seatapp.entity.OfficeTvFollowers;
import seatapp.entity.OfficeTvSummary;
import seatapp.repository.OfficeTvFollowersRepository;
import seatapp.repository.OfficeTvRepository;
import seatapp.repository.OfficeWorkRepository;

/** 署名を確認した公開済み投稿の集計のみ。閲覧時に外部サービスへ問い合わせない。 */
@Service
public class OfficeTv {
    private static final String ACCOUNT = "nbstest_y";
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final long KEEP = Duration.ofDays(30).toMillis();
    private static final Set<String> KINDS = Set.of("REEL", "PHOTO");
    private static final Pattern UNSAFE = Pattern.compile(
            "(?iu)[\\p{Cc}\\p{Cf}<>@＠]|https?[:：]|www[.．]|bearer\\s|access_token|[a-z0-9_\\-]{20,}|席番号|[0-9０-９]+番席");

    public record Batch(String account, long measuredAt, Long followers, List<Post> posts) {}
    public record Post(String kind, long publishedAt, String title, String thumbnail,
                       Long views, Long reach, Long likes, Long comments, Long saved, Long shares) {}
    public record Point(long measuredAt, long followers) {}
    public record Board(String account, Long measuredAt, Long followers, Long previousFollowers,
                        List<Point> history, List<OfficeTvSummary> posts) {}

    private final OfficeTvRepository posts;
    private final OfficeTvFollowersRepository audience;
    private final OfficeWorkRepository work;
    private final EventBus events;
    private final TransactionTemplate writes;

    public OfficeTv(OfficeTvRepository posts, OfficeTvFollowersRepository audience, OfficeWorkRepository work,
                    EventBus events, PlatformTransactionManager transactions) {
        this.posts = posts;
        this.audience = audience;
        this.work = work;
        this.events = events;
        this.writes = new TransactionTemplate(transactions);
    }

    private static ApiException invalid() { return new ApiException(400, "IG-TV"); }

    private static Long count(Long value) {
        if (value != null && (value < 0 || value > Integer.MAX_VALUE)) throw invalid();
        return value;
    }

    private static byte[] image(String base64) {
        if (base64 == null) return null;
        if (base64.length() > 136536) throw invalid();
        try {
            return InstagramJpeg.forTv(Base64.getDecoder().decode(base64));
        } catch (IllegalArgumentException | ApiException e) {
            throw invalid();
        }
    }

    private static List<OfficeTvEntry> validate(Batch batch) {
        long now = System.currentTimeMillis();
        if (batch == null || !ACCOUNT.equals(batch.account()) || batch.measuredAt() < now - 900_000
                || batch.measuredAt() > now + 90_000 || batch.posts() == null || batch.posts().size() > 6
                || (batch.posts().isEmpty() && batch.followers() == null)) throw invalid();
        count(batch.followers());
        var seen = new HashSet<Long>();
        var result = new ArrayList<OfficeTvEntry>();
        for (Post post : batch.posts()) {
            if (post == null || post.kind() == null || !KINDS.contains(post.kind())
                    || !result.isEmpty() && !result.getFirst().kind.equals(post.kind())
                    || post.publishedAt() <= 0 || post.publishedAt() > batch.measuredAt()
                    || !seen.add(post.publishedAt()) || post.title() == null || post.title().isBlank()
                    || post.title().codePointCount(0, post.title().length()) > 80
                    || UNSAFE.matcher(post.title()).find()) throw invalid();
            var entry = new OfficeTvEntry();
            entry.id = post.kind() + ":" + post.publishedAt();
            entry.kind = post.kind();
            entry.publishedAt = post.publishedAt();
            entry.measuredAt = batch.measuredAt();
            entry.title = post.title();
            entry.views = count(post.views());
            entry.reach = count(post.reach());
            entry.likes = count(post.likes());
            entry.comments = count(post.comments());
            entry.saved = count(post.saved());
            entry.shares = count(post.shares());
            entry.thumbnail = image(post.thumbnail());
            result.add(entry);
        }
        return result;
    }

    // 計測枠は日本時間。二つの担当が数分ずれて報告しても同じ枠の最後の値だけ残す。
    static long period(long at) {
        var now = Instant.ofEpochMilli(at).atZone(JST);
        var time = now.toLocalTime();
        var evening = LocalTime.of(17, 50);
        if (time.isBefore(LocalTime.of(9, 0))) return now.minusDays(1).with(evening).toInstant().toEpochMilli();
        var start = time.isBefore(LocalTime.NOON) ? LocalTime.of(9, 0) : time.isBefore(evening) ? LocalTime.NOON : evening;
        return now.with(start).toInstant().toEpochMilli();
    }

    // 1台のAWSアプリへの同時到着を直列化。確定後にだけブラウザーへ更新を知らせる。
    public synchronized void receive(Batch batch) {
        var entries = validate(batch);
        writes.executeWithoutResult(status -> {
            if (!entries.isEmpty()) replace(entries);
            if (batch.followers() != null) {
                long slot = period(batch.measuredAt());
                var previous = audience.findById(slot);
                if (previous.isEmpty() || previous.get().measuredAt < batch.measuredAt()) {
                    audience.save(new OfficeTvFollowers(slot, batch.measuredAt(), batch.followers()));
                }
            }
        });
        events.television(batch.measuredAt());
    }

    private void replace(List<OfficeTvEntry> entries) {
        var first = entries.getFirst();
        var old = new HashMap<String, OfficeTvEntry>();
        for (var item : posts.findByKind(first.kind)) {
            if (item.measuredAt > first.measuredAt) return;
            old.put(item.id, item);
        }
        for (var entry : entries) {
            var before = old.remove(entry.id);
            if (entry.thumbnail == null && before != null && before.title.equals(entry.title))
                entry.thumbnail = before.thumbnail;
            if (entry.thumbnail == null && entry.kind.equals("PHOTO")) {
                // AWSに既にある公開済みの縮小版だけを利用。再送や元の一時配信URLは不要。
                entry.thumbnail = work.publishedThumbnail(entry.publishedAt).orElse(null);
            }
        }
        posts.deleteAll(old.values());
        posts.saveAll(entries);
    }

    @Transactional(readOnly = true)
    public Board board() {
        long cutoff = System.currentTimeMillis() - KEEP;
        var items = posts.summaries(cutoff);
        var readings = audience.findByMeasuredAtGreaterThanEqualOrderByMeasuredAtDesc(cutoff);
        long at = items.stream().mapToLong(OfficeTvSummary::measuredAt).max().orElse(0);
        if (!readings.isEmpty()) at = Math.max(at, readings.getFirst().measuredAt);
        LocalDate start = Instant.ofEpochMilli(at).atZone(JST).toLocalDate().minusDays(6);
        var days = new TreeMap<LocalDate, Point>();
        for (var row : readings) {
            var date = Instant.ofEpochMilli(row.measuredAt).atZone(JST).toLocalDate();
            if (!date.isBefore(start)) days.putIfAbsent(date, new Point(row.measuredAt, row.followers));
        }
        return new Board(ACCOUNT, at == 0 ? null : at, readings.isEmpty() ? null : readings.getFirst().followers,
                readings.size() < 2 ? null : readings.get(1).followers, List.copyOf(days.values()), items);
    }

    @Transactional(readOnly = true)
    public byte[] thumbnail(String kind, String publishedAt) {
        return posts.thumbnail(kind + ":" + publishedAt, System.currentTimeMillis() - KEEP)
                .orElseThrow(() -> new ApiException(404, "IG-NOT-FOUND"));
    }

    @Scheduled(cron = "0 25 3 * * *", zone = "Asia/Tokyo")
    @Transactional
    public void clean() {
        long cutoff = System.currentTimeMillis() - KEEP;
        posts.deleteExpired(cutoff);
        audience.deleteExpired(cutoff);
    }
}
