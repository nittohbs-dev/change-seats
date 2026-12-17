package seatapp.service;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonUnwrapped;
import com.fasterxml.jackson.core.JsonProcessingException;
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
import seatapp.entity.OfficeTvReview;
import seatapp.entity.OfficeTvSummary;
import seatapp.repository.OfficeTvFollowersRepository;
import seatapp.repository.OfficeTvRepository;
import seatapp.repository.OfficeTvReviewRepository;
import seatapp.repository.OfficeWorkRepository;

/** 署名を確認した公開済み投稿の集計のみ。閲覧時に外部サービスへ問い合わせない。 */
@Service
public class OfficeTv {
    private static final String ACCOUNT = "nbstest_y";
    private static final ZoneId JST = ZoneId.of("Asia/Tokyo");
    private static final long KEEP = Duration.ofDays(30).toMillis();
    private static final Set<String> KINDS = Set.of("REEL", "PHOTO");
    private static final Set<String> SERIES = Set.of("lab", "help", "idea");
    private static final Set<String> REASONS = Set.of("FOLLOWS", "SHARES", "SAVES", "WATCH", "BASELINE");
    private static final Set<String> ACTIONS = Set.of("OPENING", "PACE", "KEEP", "COMPARE");
    private static final String LATEST = "latest", MEETING = "meeting";
    private static final Pattern UNSAFE = Pattern.compile(
            "(?iu)[\\p{Cc}\\p{Cf}<>@＠]|https?[:：]|www[.．]|bearer\\s|access_token|[a-z0-9_\\-]{20,}|席番号|[0-9０-９]+番席");

    // 旧サーバーは未知の項目を拒否するため、写真用の署名本文に新しいキーを追加しない。
    public record Batch(String account, long measuredAt, Long followers, List<Post> posts,
                        @JsonInclude(JsonInclude.Include.NON_NULL) Strategy strategy,
                        @JsonInclude(JsonInclude.Include.NON_DEFAULT) boolean meeting) {
        public Batch(String account, long measuredAt, Long followers, List<Post> posts) {
            this(account, measuredAt, followers, posts, null, false);
        }
    }
    public record Post(String kind, long publishedAt, String title, String thumbnail,
                       Long views, Long reach, Long likes, Long comments, Long saved, Long shares,
                       @JsonInclude(JsonInclude.Include.NON_NULL) String series,
                       @JsonInclude(JsonInclude.Include.NON_NULL) Integer avgWatchMs,
                       @JsonInclude(JsonInclude.Include.NON_NULL) Integer durationMs,
                       @JsonInclude(JsonInclude.Include.NON_NULL) Integer skipRateBps) {
        public Post(String kind, long publishedAt, String title, String thumbnail,
                    Long views, Long reach, Long likes, Long comments, Long saved, Long shares) {
            this(kind, publishedAt, title, thumbnail, views, reach, likes, comments, saved, shares, null, null, null, null);
        }
    }
    public record Series(String id, Integer count, Integer samples, Integer score) {}
    public record Strategy(Integer reels, Integer measured, String favorite, String reason, String action, List<Series> series) {}
    public record Review(long measuredAt, @JsonUnwrapped Strategy strategy) {}
    public record Point(long measuredAt, long followers) {}
    public record Board(String account, Long measuredAt, Long followers, Long previousFollowers,
                        List<Point> history, List<OfficeTvSummary> posts, Review strategy, Review meeting) {}

    private final OfficeTvRepository posts;
    private final OfficeTvFollowersRepository audience;
    private final OfficeTvReviewRepository reviews;
    private final OfficeWorkRepository work;
    private final EventBus events;
    private final TransactionTemplate writes;

    public OfficeTv(OfficeTvRepository posts, OfficeTvFollowersRepository audience, OfficeTvReviewRepository reviews,
                    OfficeWorkRepository work, EventBus events, PlatformTransactionManager transactions) {
        this.posts = posts;
        this.audience = audience;
        this.reviews = reviews;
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

    private static void validateStrategy(Strategy plan) {
        if (plan.reels() == null || plan.reels() < 0 || plan.reels() > 22
                || plan.measured() == null || plan.measured() < 0 || plan.measured() > plan.reels()
                || plan.reason() == null || !REASONS.contains(plan.reason())
                || plan.action() == null || !ACTIONS.contains(plan.action())
                || plan.series() == null || plan.series().size() != SERIES.size()) throw invalid();
        boolean baseline = "BASELINE".equals(plan.reason());
        if (baseline != (plan.favorite() == null)) throw invalid();
        var seen = new HashSet<String>();
        int total = 0, favorite = -1, other = -1;
        for (var row : plan.series()) {
            if (row == null || row.id() == null || !SERIES.contains(row.id()) || !seen.add(row.id())
                    || row.count() == null || row.count() < 0 || row.count() > plan.reels()
                    || row.samples() == null || row.samples() < 0 || row.samples() > row.count()
                    || row.score() != null && (baseline || row.samples() < 2 || row.score() < 0)) throw invalid();
            if (row.score() != null) {
                if (row.id().equals(plan.favorite())) favorite = row.score();
                else other = Math.max(other, row.score());
            }
            total += row.count();
        }
        // 未分類も reels に含む。過去の比較時点の samples と今回の measured は別の値。
        // 2系列以上で単独首位のときだけ推奨。再視聴も含むため視聴時間比は100%を上限にしない。
        if (total > plan.reels() || !baseline && (other < 0 || favorite <= other)) throw invalid();
    }

    private static List<OfficeTvEntry> validate(Batch batch) {
        long now = System.currentTimeMillis();
        if (batch == null || !ACCOUNT.equals(batch.account()) || batch.measuredAt() < now - 900_000
                || batch.measuredAt() > now + 90_000 || batch.posts() == null || batch.posts().size() > 6
                || batch.posts().isEmpty() && batch.followers() == null && batch.strategy() == null
                || batch.meeting() && batch.strategy() == null) throw invalid();
        if (batch.strategy() != null) validateStrategy(batch.strategy());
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
            if ("PHOTO".equals(post.kind()) && (batch.strategy() != null || post.series() != null
                    || post.avgWatchMs() != null || post.durationMs() != null || post.skipRateBps() != null)) throw invalid();
            if (post.series() != null && !SERIES.contains(post.series())
                    || post.avgWatchMs() != null && post.avgWatchMs() < 0
                    || post.durationMs() != null && post.durationMs() <= 0
                    || post.skipRateBps() != null && (post.skipRateBps() < 0 || post.skipRateBps() > 10_000)) throw invalid();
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
            entry.series = post.series();
            entry.avgWatchMs = post.avgWatchMs();
            entry.durationMs = post.durationMs();
            entry.skipRateBps = post.skipRateBps();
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
            if (batch.strategy() != null) {
                saveReview(LATEST, batch);
                if (batch.meeting()) saveReview(MEETING, batch);
            }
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

    // 週次会議の後に通常の計測が届いても、会議の結論を独立に残す。
    private void saveReview(String slot, Batch batch) {
        var previous = reviews.findById(slot);
        if (previous.isPresent() && previous.get().measuredAt >= batch.measuredAt()) return;
        try {
            String data = InstagramOffice.JSON.writeValueAsString(batch.strategy());
            reviews.save(new OfficeTvReview(slot, batch.measuredAt(), data));
        } catch (JsonProcessingException e) {
            throw invalid();
        }
    }

    private static Review review(OfficeTvReview row) {
        try {
            return new Review(row.measuredAt, InstagramOffice.JSON.readValue(row.strategy, Strategy.class));
        } catch (JsonProcessingException e) {
            return null;
        }
    }

    private void replace(List<OfficeTvEntry> entries) {
        var first = entries.getFirst();
        var old = new HashMap<String, OfficeTvEntry>();
        for (var item : posts.findByKind(first.kind)) {
            if (item.measuredAt >= first.measuredAt) return;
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
        Review strategy = null, meeting = null;
        for (var row : reviews.findByMeasuredAtGreaterThanEqual(cutoff)) {
            if (LATEST.equals(row.slot)) strategy = review(row);
            if (MEETING.equals(row.slot)) meeting = review(row);
        }
        if (strategy != null) at = Math.max(at, strategy.measuredAt());
        LocalDate start = Instant.ofEpochMilli(at).atZone(JST).toLocalDate().minusDays(6);
        var days = new TreeMap<LocalDate, Point>();
        for (var row : readings) {
            var date = Instant.ofEpochMilli(row.measuredAt).atZone(JST).toLocalDate();
            if (!date.isBefore(start)) days.putIfAbsent(date, new Point(row.measuredAt, row.followers));
        }
        return new Board(ACCOUNT, at == 0 ? null : at, readings.isEmpty() ? null : readings.getFirst().followers,
                readings.size() < 2 ? null : readings.get(1).followers, List.copyOf(days.values()), items, strategy, meeting);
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
        reviews.deleteByMeasuredAtLessThan(cutoff);
    }
}
