package seatapp.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.user;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.annotation.Transactional;
import seatapp.entity.Account;
import seatapp.entity.OfficeWorkEntry;
import seatapp.entity.Seat;
import seatapp.entity.Seating;
import seatapp.repository.AccountRepository;
import seatapp.repository.OfficeWorkRepository;
import seatapp.repository.SeatRepository;
import seatapp.repository.SeatingRepository;
import seatapp.service.InstagramOffice.Progress;

/** H2の専用DBとMockMvcで、通知を保存してからログイン済みのブラウザーで開くところまでを確認。 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:officejournal;DB_CLOSE_DELAY=-1",
        "app.admin.password=testadmin123", "SEAT_IG_TEST_ENABLED=false"
})
@AutoConfigureMockMvc
@Transactional
class OfficeWorkJournalTests {
    private static final String COUNTS = "/api/office/work-counts";
    private static final String PATH = "/api/seats/1/work";
    private static final byte[] PHOTO = new byte[] { (byte) 0xff, (byte) 0xd8, (byte) 0xff, (byte) 0xd9 };
    private final Instant since = Instant.now().minusSeconds(300).truncatedTo(ChronoUnit.MILLIS);
    @Autowired OfficeWorkJournal journal;
    @Autowired OfficeWorkRepository entries;
    @Autowired AccountRepository accounts;
    @Autowired SeatRepository desks;
    @Autowired SeatingRepository seats;
    @Autowired MockMvc mvc;

    @BeforeEach
    void setUp() {
        for (long id : new long[] {1, 2}) {
            var a = new Account("staff" + id, "not-a-secret", false);
            a.name = "プロフィールの氏名";
            a.avatar = id == 1 ? null : "nukumo";
            accounts.save(a);
            seats.save(new Seating(a.accountId, id, since));
        }
    }

    private void published(long at) {
        journal.report(new InstagramOffice.Report(1L, "nukumo", at, "窓辺に仲間が2人", "前回好評だった書き出しを試す",
                "公開されたキャプション", "仲間のしぐさに注目", UUID.randomUUID()), PHOTO);
    }

    private void progress(long seat, String kind) {
        journal.record(new Progress("nukumo", seat, kind, null, null, null, null));
    }

    private void totals(long... expected) {
        assertThat(journal.counts().counts()).extracting(OfficeWorkJournal.Count::completed)
                .containsExactly(java.util.Arrays.stream(expected).boxed().toArray(Long[]::new));
    }

    @Test
    void 撮影原稿公開を兼務しても完了ごとに一件ずつ数える() {
        progress(1, "CAPTURING");
        totals();
        progress(1, "PHOTO");
        progress(1, "WRITING");
        totals(1);
        progress(1, "CODEX_DONE");
        totals(2);
        long at = System.currentTimeMillis();
        published(at);
        published(at);
        totals(3);
    }

    @Test
    void リールは次の工程に渡した時点で前の担当に加算し写真の通知や同じ開始の再送は干渉しない() {
        progress(1, "REEL_SCRIPT");
        progress(2, "CAPTURING");
        totals();
        progress(2, "REEL_CREATING");
        progress(2, "REEL_CREATING");
        totals(2);
        assertThat(journal.history(1).items()).extracting(i -> i.kind())
                .containsExactly("REEL_SCRIPTED", "REEL_PLANNED", "REEL_SCRIPT");
        progress(1, "REEL_EDITING");
        totals(2, 1);
        progress(2, "REEL_PUBLISHING");
        totals(3, 1);
        progress(2, "REEL_PUBLISHED");
        totals(3, 2);
        assertThat(journal.history(1).items().getFirst().kind()).isEqualTo("REEL_EDITED");
        assertThat(journal.history(2).items()).extracting(i -> i.kind()).containsOnlyOnce("REEL_CREATED");
    }

    @Test
    void 姫路とこもれびで同じキャラがリールを分担しても担当者ごとに履歴と完了件数を分ける() throws Exception {
        seats.findBySeatId(2L).orElseThrow().seatId = 101L;
        progress(1, "REEL_SCRIPT");
        progress(101, "REEL_CREATING");
        progress(1, "REEL_EDITING");
        progress(101, "REEL_PUBLISHING");
        progress(101, "REEL_PUBLISHED");
        progress(101, "REEL_ANALYZING");
        progress(101, "REEL_ANALYZED");
        totals(3, 3);
        assertThat(journal.history(1).items()).extracting(i -> i.kind())
                .containsExactly("REEL_EDITED", "REEL_EDITING", "REEL_SCRIPTED", "REEL_PLANNED", "REEL_SCRIPT");
        mvc.perform(get("/api/seats/101/work").with(user("reader"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[*].kind").value(org.hamcrest.Matchers.contains(
                        "REEL_ANALYZED", "REEL_ANALYZING", "REEL_PUBLISHED", "REEL_PUBLISHING", "REEL_CREATED", "REEL_CREATING")));
    }

    @Test
    void 一人で制作したリールは企画から公開まで五件で承認済み動画の公開だけなら一件() {
        for (var kind : new String[] {"REEL_SCRIPT", "REEL_CREATING", "REEL_EDITING", "REEL_PUBLISHING", "REEL_PUBLISHED"}) {
            progress(1, kind);
        }
        progress(2, "REEL_PUBLISHING");
        progress(2, "REEL_PUBLISHED");
        totals(5, 1);
    }

    @Test
    void 中断した工程や前の投稿枠から完了を作らない() {
        progress(1, "REEL_SCRIPT");
        progress(1, "REEL_FAILED");
        progress(2, "REEL_CREATING");
        progress(2, "REEL_STOPPED");
        progress(1, "REEL_EDITING");
        progress(1, "REEL_FAILED");
        progress(2, "REEL_PUBLISHING");
        entries.save(new OfficeWorkEntry("staff1", "nukumo", System.currentTimeMillis() - 3600000,
                "REEL_EDITING", null, null));
        progress(2, "REEL_PUBLISHING");
        totals();
    }

    @Test
    void 王冠本人の出勤中だけ集計と報告を各担当に一件ずつ記録する() {
        var boss = new Account("boss", "not-a-secret", false);
        boss.lineWorksSubject = "test-subject";
        accounts.save(boss);
        var desk = new Seat(Seat.CROWN_SEAT, "test");
        desk.reservedFor = boss.accountId;
        desks.save(desk);
        progress(1, "REEL_ANALYZED");
        totals(1);
        seats.save(new Seating(boss.accountId, Seat.CROWN_SEAT, since));
        long start = System.currentTimeMillis();
        journal.record(new Progress("nukumo", 1L, "ANALYZING", null, 2L, "nukumo", start));
        journal.record(new Progress("nukumo", 1L, "MEASURED", null, 2L, "nukumo", start));
        journal.record(new Progress("nukumo", 1L, "LIKES", 2L, 2L, "nukumo", start));
        totals(3, 2);
        for (long id : new long[] {1, 2}) {
            assertThat(journal.history(id).items()).extracting(i -> i.kind()).containsOnlyOnce("PHOTO_REPORTED");
        }
        progress(2, "REEL_ANALYZING");
        progress(2, "REEL_ANALYZED");
        totals(3, 4);
        assertThat(journal.history(2).items().getFirst().kind()).isEqualTo("REEL_REPORTED");
        assertThat(journal.history(Seat.CROWN_SEAT).items()).isEmpty();
        desks.findById(Seat.CROWN_SEAT).orElseThrow().reservedFor = "other";
        progress(2, "REEL_ANALYZED");
        totals(3, 5);
    }

    @Test
    void 日本時間の当日だけ成果を数え進捗や反応を除き本人の履歴は返さない() throws Exception {
        var zone = ZoneId.of("Asia/Tokyo");
        var day = LocalDate.now(zone);
        long start = day.atStartOfDay(zone).toInstant().toEpochMilli();
        long end = day.plusDays(1).atStartOfDay(zone).toInstant().toEpochMilli();
        for (long at : new long[] {start - 1, start, end - 1, end}) {
            entries.save(new OfficeWorkEntry("staff1", "nukumo", at, "REEL_ANALYZED", null, null));
        }
        for (var kind : new String[] {"PHOTO_USED", "DRAFT_USED", "PUBLISHED", "REEL_PUBLISHED", "MEASURED",
                "PHOTO", "CODEX_DONE", "REEL_EDITING", "LIKES", "FOLLOWERS", "FAILED", "UNKNOWN", "REEL_STOPPED"}) {
            entries.save(new OfficeWorkEntry("staff1", "nukumo", start + 1, kind, null, null));
        }
        // 履歴の表示件数（60件）に埋もれた分も数える。
        for (int i = 0; i < 61; i++) {
            entries.save(new OfficeWorkEntry("staff1", "nukumo", start + 2, "WRITING", null, null));
        }
        entries.save(new OfficeWorkEntry("staff1", "ren", start, "MEASURED", null, null));
        mvc.perform(get(COUNTS)).andExpect(status().isUnauthorized());
        var json = mvc.perform(get(COUNTS).with(user("reader"))).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.day").value(day.toString()))
                .andExpect(jsonPath("$.counts.length()").value(1))
                .andExpect(jsonPath("$.counts[0].seatId").value(1))
                .andExpect(jsonPath("$.counts[0].avatar").value("nukumo"))
                .andExpect(jsonPath("$.counts[0].since").value(since.toEpochMilli()))
                .andExpect(jsonPath("$.counts[0].completed").value(7))
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(json).doesNotContain("accountId", "staff1", "プロフィールの氏名", "kind", "items", "caption");
    }

    @Test
    void 公開の再送は一度だけ数え共同分析の件数は席替え後も各人に付く() {
        long at = System.currentTimeMillis();
        published(at);
        published(at);
        journal.record(new Progress("nukumo", 1L, "MEASURED", null, 2L, "nukumo", at));
        var first = seats.findBySeatId(1L).orElseThrow();
        first.seatId = 3L;
        seats.saveAndFlush(first);
        assertThat(journal.counts().counts()).containsExactly(
                new OfficeWorkJournal.Count(2, "nukumo", since.toEpochMilli(), 1),
                new OfficeWorkJournal.Count(3, "nukumo", since.toEpochMilli(), 2));
        accounts.findById("staff1").orElseThrow().avatar = "ren";
        seats.deleteById("staff2");
        assertThat(journal.counts().counts()).isEmpty();
    }

    @Test
    void 公開後は同じ写真を各担当から本人の履歴IDでのみ参照する() {
        var a = new Account("staff3", "not-a-secret", false);
        a.avatar = "ren";
        accounts.save(a);
        seats.save(new Seating(a.accountId, 3L, since));
        var photo = new InstagramTeam.Member(2L, "nukumo");
        var writer = new InstagramTeam.Member(3L, "ren");
        progress(2, "PHOTO");
        journal.record(new Progress("ren", 3L, "CODEX_DONE", null, null, null, null));
        totals(1, 1);
        var report = new InstagramOffice.Report(1L, "nukumo", System.currentTimeMillis(), "写った仲間", "方針",
                "公開済み", "指示", UUID.randomUUID(), photo, writer);
        assertThat(journal.report(report, PHOTO)).containsEntry(photo, "PHOTO_USED").containsEntry(writer, "DRAFT_USED");
        assertThat(journal.report(report, PHOTO)).isEmpty();
        totals(1, 1, 1);
        assertThat(entries.findAll().stream().filter(e -> e.thumbnail != null)).hasSize(1);
        var kinds = new String[] {"PUBLISHED", "PHOTO_USED", "DRAFT_USED"};
        for (int i = 0; i < kinds.length; i++) {
            long seat = i + 1L;
            var items = journal.history(seat).items();
            assertThat(items).hasSize(seat == 1 ? 1 : 2);
            var item = items.getFirst();
            assertThat(item.kind()).isEqualTo(kinds[i]);
            assertThat(item.caption()).isEqualTo("公開済み");
            assertThat(item.photo()).isTrue();
            assertThat(journal.photo(seat, item.id())).isEqualTo(PHOTO);
            assertThatThrownBy(() -> journal.photo(seat % 3 + 1, item.id())).isInstanceOf(ApiException.class);
        }
    }

    private static String photoUrl(long seatId, UUID id) {
        return "/api/seats/" + seatId + "/work/" + id + "/photo.jpg";
    }

    @Test
    void 公開前は進捗だけで公開済みの内容と写真はログイン後に別々に読める() throws Exception {
        journal.record(new Progress("nukumo", 1L, "CODEX_ANALYZING", null, null, null, null));
        mvc.perform(get(PATH)).andExpect(status().isUnauthorized());
        mvc.perform(get(PATH).with(user("reader"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].kind").value("CODEX_ANALYZING"))
                .andExpect(jsonPath("$.items[0].caption").doesNotExist())
                .andExpect(jsonPath("$.items[0].observation").doesNotExist())
                .andExpect(jsonPath("$.items[0].photo").value(false));
        long at = System.currentTimeMillis();
        published(at);
        published(at);
        var id = journal.history(1L).items().getFirst().id();
        String json = mvc.perform(get(PATH).with(user("reader")))
                .andExpect(status().isOk()).andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.avatar").value("nukumo"))
                .andExpect(jsonPath("$.since").value(since.toEpochMilli()))
                .andExpect(jsonPath("$.items.length()").value(2))
                .andExpect(jsonPath("$.items[0].kind").value("PUBLISHED"))
                .andExpect(jsonPath("$.items[0].id").value(id.toString()))
                .andExpect(jsonPath("$.items[0].instruction").value("仲間のしぐさに注目"))
                .andExpect(jsonPath("$.items[0].observation").value("窓辺に仲間が2人"))
                .andExpect(jsonPath("$.items[0].guidance").value("前回好評だった書き出しを試す"))
                .andExpect(jsonPath("$.items[0].caption").value("公開されたキャプション"))
                .andExpect(jsonPath("$.items[0].photo").value(true))
                .andReturn().getResponse().getContentAsString(java.nio.charset.StandardCharsets.UTF_8);
        assertThat(json).doesNotContain("accountId", "staff1", "プロフィールの氏名", "thumbnail", "seatId");
        mvc.perform(get(photoUrl(1, id))).andExpect(status().isUnauthorized());
        mvc.perform(get(photoUrl(1, id)).with(user("reader"))).andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(content().contentTypeCompatibleWith(MediaType.IMAGE_JPEG)).andExpect(content().bytes(PHOTO));
        mvc.perform(get(photoUrl(2, id)).with(user("reader"))).andExpect(status().isNotFound());
        mvc.perform(get(PATH + "/bad-id/photo.jpg").with(user("reader"))).andExpect(status().isNotFound());
    }

    @Test
    void こもれびの三桁の席でも公開後の業務履歴と写真はログインした人だけに返す() throws Exception {
        var actor = seats.findBySeatId(1L).orElseThrow();
        actor.seatId = 124L;
        seats.saveAndFlush(actor);
        journal.report(new InstagramOffice.Report(124L, "nukumo", System.currentTimeMillis(),
                "木の席", "方針", "原稿", "指示", UUID.randomUUID()), PHOTO);
        var id = journal.history(124L).items().getFirst().id();
        String path = "/api/seats/124/work";
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        mvc.perform(get(path).with(user("reader"))).andExpect(status().isOk())
                .andExpect(jsonPath("$.items[0].kind").value("PUBLISHED"));
        mvc.perform(get(photoUrl(124, id))).andExpect(status().isUnauthorized());
        mvc.perform(get(photoUrl(124, id)).with(user("reader"))).andExpect(status().isOk())
                .andExpect(content().bytes(PHOTO));
        mvc.perform(get(COUNTS).with(user("reader"))).andExpect(jsonPath("$.counts[0].seatId").value(124));
    }

    @Test
    void 席替え後も同じ分身にだけ表示し同席の別人や着替えた別キャラに移さない() {
        published(System.currentTimeMillis());
        var id = journal.history(1L).items().getFirst().id();
        var first = seats.findBySeatId(1L).orElseThrow();
        first.seatId = 3L;
        seats.saveAndFlush(first);
        var other = seats.findBySeatId(2L).orElseThrow();
        other.seatId = 1L;
        seats.saveAndFlush(other);
        assertThat(journal.history(1L).items()).isEmpty();
        assertThat(journal.history(3L).items().getFirst().id()).isEqualTo(id);
        assertThat(journal.photo(3L, id)).isEqualTo(PHOTO);
        var account = accounts.findById(first.accountId).orElseThrow();
        account.avatar = "ren";
        accounts.saveAndFlush(account);
        assertThat(journal.history(3L).items()).isEmpty();
        assertThatThrownBy(() -> journal.photo(3L, id)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> journal.history(2L)).isInstanceOf(ApiException.class);
    }

    @Test
    void 同種の二人で分析した場合もそれぞれの履歴に記録する() {
        journal.record(new Progress("nukumo", 1L, "LIKES", 3L, 2L, "nukumo", System.currentTimeMillis()));
        for (long seatId : new long[] {1, 2}) {
            var items = journal.history(seatId).items();
            assertThat(items).hasSize(1);
            assertThat(items.getFirst().kind()).isEqualTo("LIKES");
            assertThat(items.getFirst().delta()).isEqualTo(3L);
            assertThat(items.getFirst().partnerAvatar()).isEqualTo("nukumo");
        }
    }

    @Test
    void 着席する前の結果や別キャラの通知は記録しない() {
        assertThatThrownBy(() -> published(since.toEpochMilli() - 1)).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> journal.record(new Progress("ren", 1L, "PHOTO", null, null, null, null)))
                .isInstanceOf(ApiException.class);
        assertThat(entries.count()).isZero();
    }

    @Test
    void 期限切れは清掃前から非表示で最新六十件に制限する() {
        long now = System.currentTimeMillis();
        var old = new OfficeWorkEntry("staff1", "nukumo", now - 31 * 86400000L, "PUBLISHED", null, null);
        old.publishedAt = old.occurredAt;
        old.thumbnail = PHOTO;
        entries.saveAndFlush(old);
        assertThat(journal.history(1L).items()).isEmpty();
        journal.purge();
        assertThat(entries.count()).isZero();
        for (int i = 0; i < 65; i++) {
            entries.save(new OfficeWorkEntry("staff1", "nukumo", now - i, "LIKES", (long) i + 1, null));
        }
        var items = journal.history(1L).items();
        assertThat(items).hasSize(60);
        assertThat(items.getFirst().delta()).isEqualTo(1L);
        assertThat(items.getLast().delta()).isEqualTo(60L);
    }
}
