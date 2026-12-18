package seatapp.service;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.function.BooleanSupplier;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import seatapp.entity.InstagramPhoto;
import seatapp.entity.InstagramPost;
import seatapp.entity.InstagramPost.Stage;
import seatapp.repository.InstagramPhotoRepository;
import seatapp.repository.InstagramPostRepository;

/** 東京の正午に1日1枠。明示した場合だけ初日または常駐版の最初の7暦日に毎時の枠を追加する。 */
@Service
public class InstagramAutomation {
    // 継続運用は limit = -1、plannedCount = 0。count は日本時間の当日分だけを返す。
    public record Status(boolean enabled, String status, Long nextAt, int limit, int count, String avatar, Long seatId,
                         boolean running, boolean awaitingPhoto, String firstDayHours, int plannedCount,
                         Long photoOpenAt, Long photoCloseAt) {}

    private static final ZoneId TOKYO = ZoneId.of("Asia/Tokyo");
    private static final List<String> ACTORS = AccountService.AVATARS.stream().sorted().toList();
    private static final long WINDOW = Duration.ofMinutes(15).toMillis();
    private static final long PHOTO_START = -Duration.ofMinutes(5).toMillis();
    private static final long PHOTO_END = Duration.ofMinutes(14).toMillis();
    private static final String HOURLY = "9-17";
    private static final int CONTINUOUS = -1;

    private record Slot(UUID id, int day, long at) {
        long openAt() { return at + PHOTO_START; }
        long closeAt() { return at + PHOTO_END; }
        boolean due(long now) { return at <= now && now < at + WINDOW; }
    }

    private final InstagramService instagram;
    private final InstagramPostRepository history;
    private final InstagramPhotoRepository photos;
    private final InstagramWriter writer;
    private final Clock clock;
    private final int limit;
    private final String firstDayHours;
    private final String photoTarget;
    @Value("${SEAT_IG_BACKGROUND:}")
    String background = "";
    @Value("${SEAT_IG_FIRST_WEEK_HOURS:}")
    String firstWeekHours = "";
    private final LocalDate start;
    private final List<Slot> fixedSlots;

    @Autowired
    public InstagramAutomation(InstagramService instagram, InstagramPostRepository history, InstagramPhotoRepository photos,
                               InstagramWriter writer,
                               @Value("${SEAT_IG_AUTO_START:}") String start, @Value("${SEAT_IG_AUTO_LIMIT:0}") String limit,
                               @Value("${SEAT_IG_FIRST_DAY_HOURS:}") String firstDayHours,
                               @Value("${SEAT_IG_CODEX_PHOTO:}") String photoTarget) {
        this(instagram, history, photos, writer, start, limit, firstDayHours, photoTarget, Clock.system(TOKYO));
    }

    public InstagramAutomation(InstagramService instagram, InstagramPostRepository history, InstagramPhotoRepository photos,
                               InstagramWriter writer, String start, String limit, String firstDayHours) {
        this(instagram, history, photos, writer, start, limit, firstDayHours, "");
    }

    InstagramAutomation(InstagramService instagram, InstagramPostRepository history, InstagramPhotoRepository photos,
                        InstagramWriter writer, String start, String limit, String firstDayHours, Clock clock) {
        this(instagram, history, photos, writer, start, limit, firstDayHours, "", clock);
    }

    InstagramAutomation(InstagramService instagram, InstagramPostRepository history, InstagramPhotoRepository photos,
                        InstagramWriter writer, String start, String limit, String firstDayHours, String photoTarget,
                        Clock clock) {
        this.instagram = instagram;
        this.history = history;
        this.photos = photos;
        this.writer = writer;
        this.clock = clock.withZone(TOKYO);
        this.limit = switch (limit) {
            case "1" -> 1;
            case "7" -> 7;
            case "continuous" -> CONTINUOUS;
            default -> 0;
        };
        this.firstDayHours = firstDayHours.trim();
        this.photoTarget = photoTarget;
        this.start = parseDate(start);
        this.fixedSlots = this.limit > 0 ? schedule(this.start, this.limit) : List.of();
    }

    private boolean writesFromPhoto() {
        return !photoTarget.isBlank();
    }

    // 設定ミスで別の生成方式や別のアカウントに切り替えない。受付と定期実行で同じ条件を使う。
    private boolean photoConfigValid() {
        return !writesFromPhoto() ? !instagram.usesRelay() : (writer.usesCodex() && instagram.dynamicPhoto()
                && photoTarget.equals(instagram.preview().username()));
    }

    private static LocalDate parseDate(String date) {
        try {
            return date.length() == 10 ? LocalDate.parse(date) : null;
        } catch (DateTimeParseException invalid) {
            return null;
        }
    }

    private static LocalDate tokyoDate(long at) {
        return LocalDate.ofInstant(Instant.ofEpochMilli(at), TOKYO);
    }

    private boolean validWeekSetting() {
        return firstWeekHours.isEmpty() || (HOURLY.equals(firstWeekHours) && firstDayHours.isEmpty()
                && "publish".equals(background) && limit == CONTINUOUS);
    }

    LocalDate hourlyThrough() {
        return start != null && validWeekSetting() && HOURLY.equals(firstWeekHours) ? start.plusDays(6) : null;
    }

    // 継続運用は当日・翌日だけを作る。開始日前は初日・翌日を表示し、過ぎた枠の補完はしない。
    private List<Slot> slots(long now) {
        if (!validWeekSetting()) return List.of();
        if (limit != CONTINUOUS || start == null) return fixedSlots;
        LocalDate today = tokyoDate(now);
        return schedule(today.isBefore(start) ? start : today, 2);
    }

    private List<Slot> schedule(LocalDate first, int days) {
        if (first == null || (!firstDayHours.isEmpty() && !HOURLY.equals(firstDayHours))) return List.of();
        var result = new ArrayList<Slot>();
        LocalDate through = hourlyThrough();
        for (int offset = 0; offset < days; offset++) {
            LocalDate date = first.plusDays(offset);
            int day = Math.toIntExact(date.toEpochDay() - start.toEpochDay() + 1);
            // 無人・未起動の日も経過日数に含める。投稿実績やプロセスの起動日で期間を延ばさない。
            boolean hourly = (day == 1 && HOURLY.equals(firstDayHours))
                    || (through != null && day >= 1 && !date.isAfter(through));
            for (int hour = hourly ? 9 : 12; hour <= (hourly ? 17 : 12); hour++) {
                // 正午のIDは旧バージョンと共通。途中で設定を切り替えても二重に投稿しない。
                String key = "instagram:" + instagram.userId() + ":" + date + (hour == 12 ? "" : ":" + hour);
                UUID id = UUID.nameUUIDFromBytes(key.getBytes(StandardCharsets.UTF_8));
                long at = date.atTime(hour, 0).atZone(TOKYO).toInstant().toEpochMilli();
                result.add(new Slot(id, day, at));
            }
        }
        return List.copyOf(result);
    }

    private Slot currentSlot(long now) {
        return currentSlot(slots(now), now);
    }

    private static Slot currentSlot(List<Slot> slots, long now) {
        long midnight = tokyoDate(now).atStartOfDay(TOKYO).toInstant().toEpochMilli();
        return slots.reversed().stream().filter(s -> s.at() >= midnight && s.openAt() <= now).findFirst().orElse(null);
    }

    private String actor(Slot slot) {
        // 同じ枠なら固定画像の担当は再起動後も同じ。
        return ACTORS.get(Math.floorMod(slot.id().hashCode(), ACTORS.size()));
    }

    private boolean unresolved() {
        return history.existsByIgUserIdAndStageIn(instagram.userId(), List.of(Stage.PUBLISHING, Stage.UNKNOWN));
    }

    private Status stopped(String message, int count) {
        return new Status(false, message, null, limit, count, null, null, false, false,
                HOURLY.equals(firstDayHours) ? HOURLY : "", fixedSlots.size(), null, null);
    }

    /** 読み取りだけ。継続運用中は2日分、最大18枠だけを確認する。 */
    public Status status() {
        if (!instagram.preview().enabled()) return stopped("Instagram未接続", 0);
        if (!validWeekSetting()) return stopped("停止中。初週の毎時投稿は常駐版の継続運用専用で、初日設定と併用できません", 0);
        if (!photoConfigValid()) return stopped("停止中。写真からの原稿作成にはCodex CLI、当日撮影、指定のテスト用投稿先が必要です", 0);
        if (!firstDayHours.isEmpty() && !HOURLY.equals(firstDayHours)) return stopped("停止中。初日の設定は空欄または9-17です", 0);
        long now = clock.millis();
        var slots = slots(now);
        if (slots.isEmpty()) return stopped("停止中。開始日と運用期間の設定が必要です", 0);
        var rows = history.findAllById(slots.stream().map(Slot::id).toList());
        int count = (int) rows.stream().filter(r -> r.publishedAt != null)
                .filter(r -> limit != CONTINUOUS || tokyoDate(r.publishedAt).equals(tokyoDate(now))).count();
        Slot slot = currentSlot(slots, now);
        boolean dynamic = instagram.dynamicPhoto();
        var assignment = dynamic && slot != null ? photos.findBySlotAndExpiresAtGreaterThan(slot.id(), now).orElse(null) : null;
        Long seatId = assignment == null ? null : assignment.getSeatId();
        var current = slot == null ? null : rows.stream().filter(r -> r.requestId.equals(slot.id())).findFirst().orElse(null);
        if (current != null && slot.due(now)) {
            String active = switch (current.stage) {
                case CHECKING -> "アカウントを照合中";
                case WRITING -> writesFromPhoto() ? "写真と過去の反応を確認し、投稿文を生成中" : "過去の反応を確認し、投稿文を生成中";
                case PREPARING -> "画像を準備中";
                case PUBLISHING -> "Instagramに投稿中";
                default -> null;
            };
            if (active != null) return new Status(true, active, null, limit, count, current.avatar, seatId, true, false,
                    firstDayHours, fixedSlots.size(), null, null);
        }
        if (unresolved()) return stopped("公開結果が不明のため停止中。Instagramの履歴を確認してください", count);
        if (!writer.isReady()) return stopped("停止中。文章生成AIの設定を確認してください", count);
        Slot next = slots.stream()
                .filter(s -> now < s.at() + WINDOW)
                .filter(s -> !dynamic || now < s.closeAt() || (s == slot && assignment != null))
                .filter(s -> rows.stream().noneMatch(r -> r.requestId.equals(s.id())))
                .findFirst().orElse(null);
        boolean pending = next != null;
        boolean shooting = dynamic && pending && next == slot;
        String message = pending ? "次の投稿を待っています" : "自動運用を終了しました";
        if (current != null) {
            if (current.publishedAt != null) message = pending ? "投稿済み。次の投稿を待っています" : "投稿済み。自動運用を終了しました";
            else message = "公開前にエラー。この枠は再送しません";
        } else if (shooting) {
            message = assignment != null ? "今回の写真を受け取りました" : "オフィスで撮影待ち";
        } else if (dynamic && slot != null && now >= slot.closeAt()) {
            message = "時間内に投稿できなかったため、この枠は見送りました";
        }
        String avatar = current != null ? current.avatar : assignment != null ? assignment.getAvatar()
                : pending && !dynamic ? actor(next) : null;
        return new Status(pending, message, pending ? Math.max(now, next.at()) : null, limit, count, avatar, seatId, false,
                shooting && assignment == null, firstDayHours, fixedSlots.size(), dynamic && pending ? next.openAt() : null,
                dynamic && pending ? next.closeAt() : null);
    }

    private String checkComposition(byte[] jpeg) {
        var grid = InstagramPhotoGrid.compute(jpeg);
        InstagramPhotoGrid.rejectSimilar(grid, history.publishedPhotoGrids(instagram.userId()));
        if ("publish".equals(background)) {
            InstagramPhotoGrid.checkImported(grid, java.nio.file.Path.of("photo-history-" + instagram.userId() + ".txt"));
        }
        return java.util.Base64.getEncoder().encodeToString(grid);
    }

    /** 画像の受け取りで投稿は開始しない。スケジューラだけが公開する。 */
    public void receive(String username, String avatar, Long seatId, Long photoOpenAt, InputStream jpeg) {
        Status state = status();
        if (!state.awaitingPhoto() || ((photoOpenAt != null || !firstDayHours.isEmpty()) && !state.photoOpenAt().equals(photoOpenAt))
                || !instagram.preview().username().equals(username) || !instagram.active(avatar, seatId))
            throw new ApiException(409, "IG-SLOT");
        byte[] cleaned = InstagramJpeg.read(jpeg);
        checkComposition(cleaned);
        long now = clock.millis();
        Slot slot = currentSlot(now);
        if (slot == null || slot.openAt() != state.photoOpenAt() || now >= slot.closeAt() || unresolved()
                || history.existsById(slot.id()) || !instagram.active(avatar, seatId))
            throw new ApiException(409, "IG-SLOT");
        try {
            photos.saveAndFlush(new InstagramPhoto(slot.id(), avatar, seatId, now + Duration.ofMinutes(30).toMillis(), cleaned));
        } catch (DataIntegrityViolationException otherAdmin) {
            throw new ApiException(409, "IG-SLOT");
        }
        instagram.announce(avatar, seatId, "PHOTO");
    }

    public Optional<byte[]> photo(UUID id) {
        long now = clock.millis();
        Slot slot = currentSlot(now);
        if (!instagram.dynamicPhoto() || instagram.usesRelay() || slot == null) return Optional.empty();
        return photos.findBySlotAndPhotoIdAndExpiresAtGreaterThan(slot.id(), id, now)
                .map(p -> p.jpeg);
    }

    @Scheduled(cron = "0 */15 * * * *")
    public void purgePhotos() {
        photos.deleteExpired(clock.millis());
    }

    @Scheduled(cron = "0 0-14 9-17 * * *", zone = "Asia/Tokyo")
    public void runDue() {
        // 常駐モードではAWSから現在の席を再確認できる撮影処理だけが公開に進める。
        if (background.isEmpty()) runSlot(null, null, null);
    }

    void runBackgroundDue(long photoOpenAt, InstagramTeam team, BooleanSupplier stillCurrent) {
        if ("publish".equals(background) && team != null && stillCurrent != null && writesFromPhoto() && instagram.usesRelay())
            runSlot(photoOpenAt, team, stillCurrent);
    }

    private void runSlot(Long photoOpenAt, InstagramTeam team, BooleanSupplier stillCurrent) {
        long now = clock.millis();
        Slot slot = slots(now).stream().filter(s -> s.due(now)).findFirst().orElse(null);
        if (slot == null || !instagram.preview().enabled() || !photoConfigValid() || !writer.isReady()
                || history.existsById(slot.id()) || unresolved()) return;
        if (photoOpenAt != null && slot.openAt() != photoOpenAt) return;
        var assignment = instagram.dynamicPhoto()
                ? photos.findBySlotAndExpiresAtGreaterThan(slot.id(), now).orElse(null) : null;
        if (instagram.dynamicPhoto() && (assignment == null || assignment.getSeatId() == null)) return;
        Long seatId = assignment == null ? null : assignment.getSeatId();
        UUID photoId = assignment == null ? null : assignment.getPhotoId();

        // 同じアカウント・同じ日時の行は全サーバーで1つ。確定した実行枠は削除・再利用しない。
        var row = new InstagramPost(slot.id(), instagram.userId());
        row.avatar = assignment == null ? actor(slot) : assignment.getAvatar();
        var source = new InstagramTeam.Member(seatId, row.avatar);
        if (team != null && !source.equals(team.photographer())) return;
        var author = team == null ? source : team.writer();
        var publisher = team == null ? source : team.publisher();
        var responsible = publisher;
        row.stage = Stage.CHECKING;
        try {
            row = history.saveAndFlush(row);
        } catch (DataIntegrityViolationException otherServer) {
            return;
        }
        InstagramWriter.PhotoDraft draft = null;
        UUID publicPhoto = null;
        try {
            instagram.announce(publisher.avatar(), publisher.seatId(), "CHECKING");
            instagram.verify(writesFromPhoto() ? photoTarget : instagram.preview().username());
            responsible = author;
            row.stage = Stage.WRITING;
            row = history.saveAndFlush(row);
            instagram.announce(author.avatar(), author.seatId(), "WRITING");
            var posts = instagram.writerHistory();
            String caption;
            byte[] jpeg = null;
            if (assignment != null) {
                // 投稿先の照合後、公開する写真と同じ受付枠・写真IDの検査済みJPEGだけを渡す。
                var photo = photos.findBySlotAndPhotoIdAndExpiresAtGreaterThan(slot.id(), photoId, clock.millis())
                        .orElseThrow(IllegalStateException::new);
                if (!row.avatar.equals(photo.avatar) || !seatId.equals(photo.seatId)
                        || photo.jpeg == null || photo.jpeg.length == 0)
                    throw new IllegalStateException();
                jpeg = photo.jpeg;
                row.photoGrid = checkComposition(jpeg);
            }
            if (writesFromPhoto()) {
                draft = author.equals(source) ? writer.writeFromPhoto(row.avatar, slot.day(), posts, seatId, jpeg)
                        : writer.writeForPhotographer(row.avatar, slot.day(), posts, author, jpeg);
                caption = draft.caption();
            } else {
                caption = writer.write(row.avatar, slot.day(), posts, seatId);
            }
            if (caption == null || caption.isBlank() || !slot.due(clock.millis())
                    || posts.stream().anyMatch(p -> caption.equals(p.caption())))
                throw new IllegalStateException();
            if (stillCurrent != null && !stillCurrent.getAsBoolean()) throw new IllegalStateException();
            // 撮影者が原稿も書く場合を含め、担当席のある原稿は公開とは別に完了を伝える。
            if (author.seatId() != null) instagram.announce(author.avatar(), author.seatId(), "CODEX_DONE");
            responsible = publisher;
            row.stage = Stage.PREPARING;
            row = history.saveAndFlush(row);
            instagram.announce(publisher.avatar(), publisher.seatId(), "PREPARING");
            publicPhoto = instagram.usesRelay() ? instagram.relayImage(jpeg) : photoId;
            String container = instagram.prepareImage(row.avatar, caption, publicPhoto);
            if (stillCurrent != null) {
                instagram.verify(photoTarget);
                if (!stillCurrent.getAsBoolean()) throw new IllegalStateException();
            }
            // 公開リクエストの直前に記録。応答が途切れたりサーバーが停止しても次枠以降の公開を止める。
            row.stage = Stage.PUBLISHING;
            row = history.saveAndFlush(row);
            if (!slot.due(clock.millis())) {
                row.stage = Stage.SKIPPED;
            } else {
                instagram.announce(publisher.avatar(), publisher.seatId(), "PUBLISHING");
                row.mediaId = instagram.publishPrepared(container);
                row.caption = caption;
                row.publishedAt = clock.millis();
                row.nextMeasureAt = row.publishedAt + Duration.ofDays(1).toMillis();
                row.stage = Stage.PUBLISHED;
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            row.stage = Stage.SKIPPED;
        } catch (RuntimeException e) {
            // 外部APIの応答や生成失敗の詳細は、画面にもログにも渡さない。
            row.stage = row.stage == Stage.PUBLISHING ? Stage.UNKNOWN : Stage.SKIPPED;
        }
        try {
            history.saveAndFlush(row);
        } catch (RuntimeException failed) {
            instagram.announce(responsible.avatar(), responsible.seatId(), row.stage == Stage.SKIPPED ? "FAILED" : "UNKNOWN");
            throw failed;
        }
        // Instagramの公開結果がDBに確定した後、常駐版だけが公開済みの1枚と原稿の作成内容を共有する。
        if (stillCurrent != null && row.stage == Stage.PUBLISHED && draft != null && publicPhoto != null) {
            instagram.announcePublished(new InstagramOffice.Report(publisher.seatId(), publisher.avatar(), row.publishedAt,
                    draft.observation(), draft.guidance(), row.caption, draft.instruction(), publicPhoto,
                    source.equals(publisher) ? null : source, author.equals(publisher) ? null : author), clock.millis());
        } else {
            instagram.announce(responsible.avatar(), responsible.seatId(), row.stage == Stage.SKIPPED ? "FAILED" : row.stage.name());
        }
        if (stillCurrent != null)
            org.slf4j.LoggerFactory.getLogger(InstagramAutomation.class).info("Instagram自動投稿の結果 {}", row.stage);
    }

}
