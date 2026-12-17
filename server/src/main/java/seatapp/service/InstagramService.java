package seatapp.service;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.net.http.HttpClient;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ThreadLocalRandom;
import java.util.function.Function;
import java.util.function.Supplier;
import java.util.random.RandomGenerator;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.http.MediaType;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientException;
import seatapp.entity.InstagramObservation;
import seatapp.entity.InstagramPost;
import seatapp.repository.InstagramObservationRepository;
import seatapp.repository.InstagramPostRepository;
import seatapp.repository.SeatingRepository;

/** テスト用の1アカウントに限定。ログイン方式・投稿先・画像・認証情報はサーバー設定で固定する。 */
@Service
public class InstagramService {
    public record Preview(boolean enabled, String username, String imageUrl) {}
    public record Verification(String username, Long followers) {}
    public record Metrics(String mediaId, Long likes, Long likesMeasuredAt, Long followers, Long followersMeasuredAt) {}
    public record Post(String mediaId, String caption, String avatar, long publishedAt, Long measuredAt,
                       Long reach, Long saved, Long shares, Long likes, Long comments, Long follows,
                       Long profileVisits, Long followersAtPublish, Long followersNow) {
        static Post from(InstagramPost p) {
            return new Post(p.mediaId, p.caption, p.avatar, p.publishedAt, p.measuredAt,
                    p.reach, p.saved, p.shares, p.likes, p.comments, p.follows,
                    p.profileVisits, p.followersAtPublish, p.followersNow);
        }

        static Post forWriter(InstagramPost p) {
            if (p.dayOneMeasuredAt == null) return from(p);
            return new Post(p.mediaId, p.caption, p.avatar, p.publishedAt, p.dayOneMeasuredAt,
                    p.dayOneReach, p.dayOneSaved, null, p.dayOneLikes, null, p.dayOneFollows, null, null, null);
        }
    }

    private static final long DAY = Duration.ofDays(1).toMillis();
    private static final String PHOTO_PATH = "/api/instagram/photo/{photo}.jpg";
    static final String RELAY = "https://seats.nittohbs.com/api/instagram/relay/{photo}.jpg";
    private final Function<byte[], UUID> relay;
    private static final String ASSIGNED = "/me/assigned_instagram_accounts?fields=id,username";
    private final boolean unified;
    private final Preview preview;
    private final String userId;
    private final RestClient graph;
    private final InstagramPostRepository history;
    private final InstagramObservationRepository observations;
    private final EventBus events;
    private final SeatingRepository seating;
    private InstagramOfficeClient office;
    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(InstagramService.class);

    @Autowired
    void connectOffice(InstagramOfficeClient office) {
        if (office.enabled()) this.office = office;
    }

    @Autowired
    public InstagramService(@Value("${SEAT_IG_TEST_ENABLED:false}") String enabled,
                            @Value("${SEAT_IG_TEST_LOGIN:instagram}") String login,
                            @Value("${SEAT_IG_TEST_USER_ID:}") String userId,
                            @Value("${SEAT_IG_TEST_USERNAME:}") String username,
                            @Value("${SEAT_IG_TEST_IMAGE_URL:}") String imageUrl,
                            @Value("${SEAT_IG_TEST_TOKEN:}") String token,
                            @Value("${SEAT_IG_RELAY_PRIVATE_KEY:}") String relayKey,
                            InstagramPostRepository history, InstagramObservationRepository observations, EventBus events,
                            SeatingRepository seating) {
        this("true".equalsIgnoreCase(enabled), login, userId, username, imageUrl, token, history, observations, events, seating,
                InstagramService::networkClient, relayKey.isBlank() ? null : jpeg -> InstagramRelayClient.upload(relayKey, jpeg));
    }

    private static RestClient.Builder networkClient() {
        HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5))
                .followRedirects(HttpClient.Redirect.NEVER).build();
        var factory = new JdkClientHttpRequestFactory(client);
        factory.setReadTimeout(Duration.ofSeconds(10));
        return RestClient.builder().requestFactory(factory);
    }

    InstagramService(boolean enabled, String login, String userId, String username, String imageUrl, String token,
                     InstagramPostRepository history, InstagramObservationRepository observations, EventBus events,
                     SeatingRepository seating, Supplier<RestClient.Builder> builder) {
        this(enabled, login, userId, username, imageUrl, token, history, observations, events, seating, builder, null);
    }

    InstagramService(boolean enabled, String login, String userId, String username, String imageUrl, String token,
                     InstagramPostRepository history, InstagramObservationRepository observations, EventBus events,
                     SeatingRepository seating, Supplier<RestClient.Builder> builder, Function<byte[], UUID> relay) {
        this.history = history;
        this.observations = observations;
        this.events = events;
        this.seating = seating;
        this.userId = userId;
        this.unified = "unified".equals(login);
        this.relay = RELAY.equals(imageUrl) ? relay : null;
        boolean ready = enabled && (unified || "instagram".equals(login))
                && userId.matches("[0-9]{1,32}") && username.matches("[a-zA-Z0-9_.]{1,30}")
                && (RELAY.equals(imageUrl) ? relay != null : validImage(imageUrl)) && token.matches("[!-~]+");
        this.preview = ready ? new Preview(true, username, imageUrl) : new Preview(false, "", "");
        this.graph = ready ? builder.get().baseUrl(unified ? "https://graph.facebook.com/v27.0" : "https://graph.instagram.com/v27.0")
                .defaultHeaders(headers -> headers.setBearerAuth(token))
                .defaultStatusHandler(status -> !status.is2xxSuccessful(), (req, res) -> { throw failed(); })
                .build() : null;
    }

    private static boolean validImage(String url) {
        try {
            boolean dynamic = url.endsWith(PHOTO_PATH);
            if (dynamic) url = url.replace(PHOTO_PATH, "/api/instagram/photo/id.jpg");
            int marker = url.indexOf("{avatar}");
            if (marker >= 0 && (marker < url.lastIndexOf('/') || marker != url.lastIndexOf("{avatar}"))) return false;
            URI uri = URI.create(url.replace("{avatar}", "nukumo"));
            if (!"https".equalsIgnoreCase(uri.getScheme()) || uri.getHost() == null || uri.getUserInfo() != null
                    || uri.getQuery() != null || uri.getFragment() != null) return false;
            if (dynamic) return "/api/instagram/photo/id.jpg".equals(uri.getRawPath());
            String path = uri.getPath().toLowerCase(Locale.ROOT);
            return path.endsWith(".jpg") || path.endsWith(".jpeg");
        } catch (IllegalArgumentException e) {
            return false;
        }
    }

    public Preview preview() { return preview; }
    String userId() { return userId; }
    boolean dynamicPhoto() { return usesRelay() || preview.imageUrl().endsWith(PHOTO_PATH); }
    boolean usesRelay() { return preview.enabled() && relay != null; }

    UUID relayImage(byte[] jpeg) {
        if (!usesRelay() || jpeg == null || jpeg.length == 0) throw failed();
        return relay.apply(jpeg);
    }

    boolean active(String avatar, Long seatId) {
        return avatar != null && AccountService.AVATARS.contains(avatar) && seatId != null
                && workers().stream().anyMatch(w -> seatId.equals(w.seatId()) && avatar.equals(w.avatar()));
    }

    // AWS連携時にPC内の座席へ切り替えない。取得できない場合も集計のみ継続する。
    private List<InstagramTeam.Member> workers() {
        if (office == null)
            return seating.workers().stream().map(w -> new InstagramTeam.Member(w.getSeatId(), w.getAvatar())).toList();
        try {
            return office.workers().stream().map(InstagramTeam.Member::new).toList();
        } catch (RuntimeException unavailable) {
            return List.of();
        }
    }

    void announce(String avatar, Long seatId, String kind) {
        // 画面側の切断・通知の失敗で、投稿や保存の成否を変えない。
        try {
            if (seatId == null) events.social(avatar, kind);
            else events.social(avatar, kind, null, seatId);
        } catch (RuntimeException ignored) { }
    }

    void announcePublished(InstagramOffice.Report report, long now) {
        // 送信に適さないメモ等があるときは従来の定型通知のみ。通知の失敗は公開処理に戻さない。
        if (office == null || !report.valid(now)) {
            announce(report.avatar(), report.seatId(), "PUBLISHED");
            return;
        }
        try {
            events.published(report);
        } catch (RuntimeException ignored) {
            log.warn("オフィスへの公開済み業務記録の通知を見送りました");
        }
    }

    private void announce(EventBus.Analysis team, String kind, Long delta) {
        try {
            events.analysis(team, kind, delta);
        } catch (RuntimeException ignored) { }
    }

    private EventBus.Analysis analysts(InstagramPost latest, RandomGenerator random, long startedAt) {
        var workers = workers();
        if (workers.isEmpty()) {
            String avatar = latest == null || latest.avatar == null ? "nukumo" : latest.avatar;
            return new EventBus.Analysis(avatar, null, null, null, startedAt);
        }
        if (office != null) {
            var team = InstagramTeam.forSlot(workers, startedAt);
            var lead = team.analyst();
            var partner = team.partner();
            return new EventBus.Analysis(lead.avatar(), lead.seatId(), partner == null ? null : partner.avatar(),
                    partner == null ? null : partner.seatId(), startedAt);
        }
        var lead = workers.get(random.nextInt(workers.size()));
        if (workers.size() > 1 && random.nextBoolean()) {
            // 同じキャラクターを使う人同士でも座席番号は別。相棒は開始時に一度だけ選ぶ。
            var others = workers.stream().filter(w -> !lead.seatId().equals(w.seatId())).toList();
            if (!others.isEmpty()) {
                var partner = others.get(random.nextInt(others.size()));
                return new EventBus.Analysis(lead.avatar(), lead.seatId(), partner.avatar(), partner.seatId(), startedAt);
            }
        }
        return new EventBus.Analysis(lead.avatar(), lead.seatId(), null, null, startedAt);
    }

    /** 管理者の接続確認と自動投稿前の照合で、対象アカウントの情報だけを読み取る。 */
    public Verification verify(String username) {
        if (!preview.enabled()) throw new ApiException(503, "IG-DISABLED");
        if (!preview.username().equals(username)) throw new ApiException(409, "IG-TARGET");
        verifyProfile(false);
        return new Verification(username, null);
    }

    private Long verifyProfile(boolean measure) {
        try {
            // Unified Login の /me はシステムユーザー。共有されたInstagramアカウントを先に確認する。
            if (unified && !assigned()) throw new ApiException(409, "IG-TARGET");
            String counts = measure ? ",followers_count" : "";
            JsonNode profile = unified ? json(graph.get().uri("/{id}?fields=id,username" + counts, userId))
                    : json(graph.get().uri("/me?fields=user_id,username" + counts));
            if (!userId.equals(profile.path(unified ? "id" : "user_id").asText())
                    || !preview.username().equals(profile.path("username").textValue()))
                throw new ApiException(409, "IG-TARGET");
            return measure ? count(profile.path("followers_count")) : null;
        } catch (ApiException e) {
            if ("IG-TARGET".equals(e.code)) throw e;
            throw new ApiException(502, "IG-VERIFY");
        } catch (RestClientException e) {
            throw new ApiException(502, "IG-VERIFY");
        }
    }

    private boolean assigned() {
        String after = null;
        var seen = new HashSet<String>();
        for (int i = 0; i < 10; i++) {
            // paging.next はURLとして使わない。固定のホストとパスにカーソルだけをエンコードして送る。
            JsonNode page = json(after == null ? graph.get().uri(ASSIGNED) : graph.get().uri(ASSIGNED + "&after={after}", after));
            if (!page.path("data").isArray()) throw failed();
            for (var account : page.path("data")) {
                if (userId.equals(account.path("id").asText()))
                    return preview.username().equals(account.path("username").textValue());
            }
            var paging = page.path("paging");
            if (!paging.hasNonNull("next")) return false;
            after = paging.path("cursors").path("after").textValue();
            if (after == null || !after.matches("[!-~]{1,4096}") || !seen.add(after)) throw failed();
        }
        throw failed();
    }

    String prepareImage(String avatar, String caption, UUID photoId) throws InterruptedException {
        if (!preview.enabled()) throw new ApiException(503, "IG-DISABLED");
        if (avatar == null || !AccountService.AVATARS.contains(avatar)) throw new ApiException(400, "E-13");
        if (caption == null || caption.isBlank() || caption.indexOf(0) >= 0 || caption.codePointCount(0, caption.length()) > 2200)
            throw new ApiException(400, "IG-INVALID");
        var media = new LinkedMultiValueMap<String, String>();
        if (dynamicPhoto() && photoId == null) throw new ApiException(409, "IG-SLOT");
        media.add("image_url", dynamicPhoto() ? preview.imageUrl().replace("{photo}", photoId.toString())
                : preview.imageUrl().replace("{avatar}", avatar));
        media.add("caption", caption);
        String containerId = postForm("/{id}/media", media);

        for (int i = 0; i < 20; i++) {
            if (i > 0) Thread.sleep(1000);
            String status = json(graph.get().uri("/{id}?fields=status_code", containerId)).path("status_code").asText();
            if ("FINISHED".equals(status)) return containerId;
            if (!"IN_PROGRESS".equals(status)) break;
        }
        throw failed();
    }

    String publishPrepared(String containerId) {
        if (!preview.enabled()) throw new ApiException(503, "IG-DISABLED");
        var publish = new LinkedMultiValueMap<String, String>();
        publish.add("creation_id", containerId);
        return postForm("/{id}/media_publish", publish);
    }

    public List<Post> posts() {
        if (!preview.enabled()) return List.of();
        return history.findTop50ByIgUserIdAndPublishedAtIsNotNullOrderByPublishedAtDesc(userId)
                .stream().map(Post::from).toList();
    }

    List<Post> writerHistory() {
        if (!preview.enabled()) return List.of();
        return history.findTop50ByIgUserIdAndPublishedAtIsNotNullOrderByPublishedAtDesc(userId)
                .stream().map(Post::forWriter).toList();
    }

    public Metrics metrics() {
        var last = preview.enabled() ? observations.findById(userId).orElse(null) : null;
        return last == null ? new Metrics(null, null, null, null, null)
                : new Metrics(last.mediaId, last.likes, last.likesMeasuredAt, last.followers, last.followersMeasuredAt);
    }

    public Post insights(String mediaId, String username) {
        if (!preview.enabled()) throw new ApiException(503, "IG-DISABLED");
        if (!preview.username().equals(username)) throw new ApiException(409, "IG-TARGET");
        if (!mediaId.matches("[0-9]{1,32}")) throw new ApiException(400, "IG-NOT-FOUND");
        InstagramPost row = history.findByIgUserIdAndMediaId(userId, mediaId)
                .orElseThrow(() -> new ApiException(404, "IG-NOT-FOUND"));
        return Post.from(row);
    }

    // 反応の照会は日本時間のこの3枠のみ。接続中の画面数には依存しない。
    @Scheduled(cron = "0 0 9,12 * * *", zone = "Asia/Tokyo")
    @Scheduled(cron = "0 50 17 * * *", zone = "Asia/Tokyo")
    public void refreshDue() {
        if (office != null && java.nio.file.Files.exists(java.nio.file.Path.of("STOP"))) return;
        refreshDue(Instant.now());
    }

    void refreshDue(Instant instant) {
        refreshDue(instant, ThreadLocalRandom.current());
    }

    void refreshDue(Instant instant, RandomGenerator random) {
        if (!preview.enabled()) return;
        var slot = instant.atZone(ZoneId.of("Asia/Tokyo")).truncatedTo(ChronoUnit.MINUTES);
        LocalTime time = slot.toLocalTime();
        if (!time.equals(LocalTime.of(9, 0)) && !time.equals(LocalTime.NOON) && !time.equals(LocalTime.of(17, 50))) return;
        long now = slot.toInstant().toEpochMilli();
        var sample = observations.findById(userId).orElseGet(() -> new InstagramObservation(userId));
        if (sample.slotAt >= now) return;
        sample.slotAt = now;
        try {
            // 外部通信より先に実行枠を確定する。再起動・別サーバーと競合しても1度だけ。
            sample = observations.saveAndFlush(sample);
        } catch (DataIntegrityViolationException | OptimisticLockingFailureException claimed) {
            return;
        }
        var latest = history.findFirstByIgUserIdAndPublishedAtLessThanEqualOrderByPublishedAtDesc(userId, now).orElse(null);
        var team = analysts(latest, random, instant.toEpochMilli());
        announce(team, "ANALYZING", null);
        Long followers;
        try {
            followers = verifyProfile(true);
        } catch (ApiException unavailable) {
            log.warn("Instagram定時計測を見送りました。接続と認証を確認してください");
            return;
        }
        Long likes = latest == null ? null : readLikes(latest.mediaId);
        if (latest != null && !latest.mediaId.equals(sample.mediaId)) {
            sample.mediaId = latest.mediaId;
            sample.likes = null;
            sample.likesMeasuredAt = null;
        }
        long newLikes = likes == null || sample.likes == null ? 0 : likes - sample.likes;
        long newFollowers = followers == null || sample.followers == null ? 0 : followers - sample.followers;
        if (likes != null) {
            sample.likes = likes;
            sample.likesMeasuredAt = now;
        }
        if (followers != null) {
            sample.followers = followers;
            sample.followersMeasuredAt = now;
        }
        observations.saveAndFlush(sample);

        boolean measured = likes != null || followers != null;
        for (var row : history.findTop10ByIgUserIdAndNextMeasureAtLessThanEqualOrderByNextMeasureAt(userId, now)) {
            try {
                measure(row, now, followers);
                history.saveAndFlush(row);
                measured = true;
            } catch (ApiException unavailable) {
                // 未取得はゼロにせず、次の定時集計で確認する。
                if (now >= row.publishedAt + DAY * 9) {
                    row.nextMeasureAt = null;
                    history.save(row);
                }
            }
        }
        if (measured) announce(team, "MEASURED", null);
        if (office != null) log.info("Instagram定時計測 {}", measured ? "完了" : "未取得");
        if (newLikes > 0) announce(team, "LIKES", newLikes);
        if (newFollowers > 0) announce(team, "FOLLOWERS", newFollowers);
        if (office != null && team.seatId() != null && "nbstest_y".equals(preview.username())) {
            try {
                shareTvSnapshot(now, followers, latest, likes);
            } catch (RuntimeException unavailable) {
                log.warn("会議室テレビの写真集計を送信できませんでした");
            }
        }
    }

    // 3つの既存の集計枠だけで更新する。日次・週次の比較用データは上書きしない。
    private void shareTvSnapshot(long now, Long followers, InstagramPost latest, Long latestLikes) {
        var posts = new java.util.ArrayList<OfficeTv.Post>();
        var recent = history.findTop50ByIgUserIdAndPublishedAtIsNotNullOrderByPublishedAtDesc(userId)
                .stream().filter(p -> p.stage == InstagramPost.Stage.PUBLISHED && p.publishedAt <= now
                        && p.publishedAt > now - 7 * DAY && p.mediaId != null && p.mediaId.matches("[0-9]{1,32}"))
                .limit(3).toList();
        for (var row : recent) {
            var counts = new HashMap<String, Long>();
            boolean justMeasured = Long.valueOf(now).equals(row.measuredAt);
            try {
                readMetrics(row.mediaId, justMeasured ? "views" : "views,reach,likes,comments,saved,shares", counts);
            } catch (RestClientException | ApiException ignored) {
                // 未対応の指標は補完しない。取得できた最新のいいね等だけを利用する。
            }
            if (justMeasured) {
                counts.put("reach", row.reach);
                counts.put("likes", row.likes);
                counts.put("comments", row.comments);
                counts.put("saved", row.saved);
                counts.put("shares", row.shares);
            }
            if (latest != null && row.mediaId.equals(latest.mediaId) && latestLikes != null)
                counts.put("likes", latestLikes);
            if (counts.values().stream().noneMatch(java.util.Objects::nonNull)) continue;
            // 投稿時のAWS側の縮小画像を再利用し、本文やMetaの識別子は送信しない。
            posts.add(new OfficeTv.Post("PHOTO", row.publishedAt, InstagramWriter.photoTitle(row.avatar), null,
                    counts.get("views"), counts.get("reach"), counts.get("likes"), counts.get("comments"),
                    counts.get("saved"), counts.get("shares")));
        }
        if (followers != null || !posts.isEmpty())
            office.updateTv(new OfficeTv.Batch(preview.username(), now, followers, posts));
    }

    private Long readLikes(String mediaId) {
        try {
            JsonNode media = json(graph.get().uri("/{id}?fields=id,owner,username,like_count", mediaId));
            if (mediaId.equals(media.path("id").asText()) && userId.equals(media.path("owner").path("id").asText())
                    && preview.username().equals(media.path("username").textValue())) return count(media.path("like_count"));
        } catch (RestClientException | ApiException ignored) { }
        return null;
    }

    private void measure(InstagramPost row, long now, Long followers) {
        Map<String, Long> metrics = new HashMap<>();
        try {
            readMetrics(row.mediaId, "reach,saved,shares,likes,comments", metrics);
        } catch (ApiException | RestClientException e) {
            throw new ApiException(502, "IG-INSIGHTS");
        }
        // 投稿別のフォロー等が未対応でもリーチを残す。アカウント全体の増減とは区別する。
        try {
            readMetrics(row.mediaId, "follows,profile_visits", metrics);
        } catch (RestClientException | ApiException ignored) { }
        if (metrics.isEmpty()) throw new ApiException(409, "IG-PENDING");
        long age = now - row.publishedAt;
        if (age >= 7 * DAY && row.dayOneMeasuredAt == null && row.measuredAt != null) {
            row.dayOneMeasuredAt = row.measuredAt;
            row.dayOneReach = row.reach;
            row.dayOneSaved = row.saved;
            row.dayOneLikes = row.likes;
            row.dayOneFollows = row.follows;
        }
        row.reach = metrics.get("reach");
        row.saved = metrics.get("saved");
        row.shares = metrics.get("shares");
        row.likes = metrics.get("likes");
        row.comments = metrics.get("comments");
        row.follows = metrics.get("follows");
        row.profileVisits = metrics.get("profile_visits");
        row.followersNow = followers;
        row.measuredAt = now;
        row.nextMeasureAt = age < 7 * DAY ? row.publishedAt + 7 * DAY : null;
    }

    private void readMetrics(String mediaId, String metrics, Map<String, Long> result) {
        JsonNode data = json(graph.get().uri("/{id}/insights?metric=" + metrics, mediaId)).path("data");
        if (!data.isArray()) throw failed();
        for (JsonNode item : data) {
            Long value = count(item.path("values").path(0).path("value"));
            if (value == null) value = count(item.path("total_value").path("value"));
            if (value != null) result.put(item.path("name").asText(), value);
        }
    }

    private static Long count(JsonNode node) {
        return node.isIntegralNumber() && node.canConvertToLong() && node.longValue() >= 0 ? node.longValue() : null;
    }

    private String postForm(String path, LinkedMultiValueMap<String, String> form) {
        JsonNode response = json(graph.post().uri(path, userId)
                .contentType(MediaType.APPLICATION_FORM_URLENCODED).body(form));
        String id = response.path("id").asText();
        if (!id.matches("[0-9]{1,32}")) throw failed();
        return id;
    }

    private static JsonNode json(RestClient.RequestHeadersSpec<?> request) {
        JsonNode body = request.retrieve().body(JsonNode.class);
        if (body == null || !body.isObject() || body.has("error")) throw failed();
        return body;
    }

    private static ApiException failed() { return new ApiException(502, "IG-FAILED"); }
}
