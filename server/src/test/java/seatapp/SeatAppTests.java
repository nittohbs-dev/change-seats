package seatapp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.web.servlet.MockMvc;
import seatapp.entity.Account;
import seatapp.repository.AccountRepository;
import seatapp.repository.SeatingRepository;
import seatapp.service.AccountService;
import seatapp.service.ApiException;
import seatapp.service.DailyResetJob;
import seatapp.service.KaijuService;
import seatapp.service.LineWorksClient.Member;
import seatapp.service.SeatingService;
import seatapp.service.TopicService;

/** 業務ロジックの単体試験（DB は試験用のメモリ上の H2）。画面を含めた確認は tools/ の Node の試験で行う。 */
@SpringBootTest(properties = {
        "spring.datasource.url=jdbc:h2:mem:seattest;DB_CLOSE_DELAY=-1",
        "app.admin.password=testadmin123",
        "app.kaiju.allowed-ids=treeuser",
        "app.lock.max-failures=3"
})
@AutoConfigureMockMvc
class SeatAppTests {
    @Autowired MockMvc mvc;
    @Autowired AccountService accounts;
    @Autowired AccountRepository accountRepo;
    @Autowired SeatingService seating;
    @Autowired SeatingRepository seatings;
    @Autowired TopicService topics;
    @Autowired DailyResetJob daily;

    @BeforeEach
    void clear() { seating.resetAll(); }

    private static String code(Runnable r) {
        try { r.run(); return "OK"; } catch (ApiException e) { return e.code; }
    }

    @Test
    void 登録の入力条件() {
        assertThat(code(() -> accounts.register("abc", "password1", false))).isEqualTo("E-10");
        assertThat(code(() -> accounts.register("ab-cd", "password1", false))).isEqualTo("E-10");
        assertThat(code(() -> accounts.register("a".repeat(21), "password1", false))).isEqualTo("E-10");
        assertThat(code(() -> accounts.register("userok1", "short", false))).isEqualTo("E-11");
        assertThat(code(() -> accounts.register("", "", false))).isEqualTo("E-05");
        assertThat(code(() -> accounts.register("userok1", "password1", false))).isEqualTo("OK");
        assertThat(code(() -> accounts.register("userok1", "password1", false))).isEqualTo("E-02");
    }

    @Test
    void パスワードはハッシュ化して保存される() {
        accounts.register("hashuser", "password1", false);
        Account a = accountRepo.findById("hashuser").orElseThrow();
        assertThat(a.passwordHash).isNotEqualTo("password1").startsWith("$2");   // BCrypt
    }

    @Test
    void 連続して失敗するとロックされ_成功すると回数が戻る() {
        accounts.register("lockuser", "password1", false);
        assertThat(code(() -> accounts.authenticate("lockuser", "wrongpass1"))).isEqualTo("E-01");
        assertThat(code(() -> accounts.authenticate("lockuser", "wrongpass1"))).isEqualTo("E-01");
        assertThat(code(() -> accounts.authenticate("lockuser", "password1"))).isEqualTo("OK");   // 成功で戻る
        for (int i = 0; i < 2; i++) assertThat(code(() -> accounts.authenticate("lockuser", "wrongpass1"))).isEqualTo("E-01");
        assertThat(code(() -> accounts.authenticate("lockuser", "wrongpass1"))).isEqualTo("E-09");   // 3回目でロック
        assertThat(code(() -> accounts.authenticate("lockuser", "password1"))).isEqualTo("E-09");    // ロック中は正しくても不可
        assertThat(code(() -> accounts.authenticate("nobody123", "password1"))).isEqualTo("E-01");
    }

    @Test
    void 席決めは先着順で_同じ席は1人だけ_24人まで() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 30; i++) {
            String id = "seatuser" + i;
            accounts.register(id, "password1", false);
            ids.add(id);
        }
        ExecutorService pool = Executors.newFixedThreadPool(30);
        List<Callable<String>> jobs = new ArrayList<>();
        for (String id : ids) jobs.add(() -> { try { seating.assign(id, "名前" + id); return "OK"; } catch (ApiException e) { return e.code; } });
        List<String> results = new ArrayList<>();
        for (Future<String> f : pool.invokeAll(jobs)) results.add(f.get());
        pool.shutdown();

        assertThat(results.stream().filter("OK"::equals).count()).isEqualTo(24);        // 24席ぶんだけ座れる
        assertThat(results.stream().filter("E-03"::equals).count()).isEqualTo(6);         // 残りは満席
        Map<String, Object> map = seating.seatMap(ids.get(0));
        @SuppressWarnings("unchecked") List<Map<String, Object>> list = (List<Map<String, Object>>) map.get("seats");
        assertThat(list.stream().filter((s) -> !"free".equals(s.get("state"))).count()).isEqualTo(24);
        assertThat(list.stream().map((s) -> s.get("name")).filter(java.util.Objects::nonNull).distinct().count()).isEqualTo(24);
    }

    @Test
    void 保存済みの名前とMBTIで出勤し_勤務場所の変更時だけ即座に移動する() throws Exception {
        String id = "treeuser";
        Account legacy = accounts.register(id, "password1", false);
        legacy.office = null;
        accountRepo.save(legacy);
        var session = (MockHttpSession) mvc.perform(post("/api/login").with(csrf()).param("id", id).param("password", "password1"))
                .andExpect(status().isOk()).andReturn().getRequest().getSession();
        String assign = "/api/seat-change/assign";
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.office").value("himeji"));
        mvc.perform(post(assign).session(session).with(csrf()))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-05"));
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "木陰")
                        .param("office", "komorebi").param("mbti", "ENFP").param("mbtiVariant", "A"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "木陰"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "変更").param("office", "all"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-17"));
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.office").value("komorebi"))
                .andExpect(jsonPath("$.seated").value(false));
        mvc.perform(post(assign).session(session).with(csrf())).andExpect(status().isOk());
        long seat = seatings.findById(id).orElseThrow().seatId;
        assertThat(seat).isBetween(101L, 108L);
        mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats.length()").value(24))
                .andExpect(jsonPath("$.seats[*].name").isEmpty());
        mvc.perform(get("/api/seat-map").session(session).param("office", "all"))
                .andExpect(jsonPath("$.seats.length()").value(48))
                .andExpect(jsonPath("$.seats[?(@.state == 'mine')].group", contains("tree")))
                .andExpect(jsonPath("$.seats[*].name", contains("木陰")))
                .andExpect(jsonPath("$.seats[*].mbti", contains("ENFP")))
                .andExpect(jsonPath("$.seats[*].mbtiVariant", contains("A")))
                .andExpect(jsonPath("$.canKaiju").value(false));
        mvc.perform(get("/api/seats/" + seat + "/person").session(session)).andExpect(jsonPath("$.name").value("木陰"));
        var since = seatings.findById(id).orElseThrow().seatedAt;
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "木陰").param("office", "komorebi"))
                .andExpect(status().isOk());
        mvc.perform(post(assign).session(session).with(csrf())).andExpect(status().isOk());
        assertThat(seatings.findById(id).orElseThrow().seatId).isEqualTo(seat);
        assertThat(seatings.findById(id).orElseThrow().seatedAt).isEqualTo(since);
        assertThat(seatings.workers()).extracting(SeatingRepository.Worker::getSeatId).containsExactly(seat);
        mvc.perform(post("/api/kaiju").session(session).with(csrf())).andExpect(status().isForbidden());
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "木陰").param("office", "himeji"))
                .andExpect(status().isOk());
        assertThat(seatings.findById(id).orElseThrow().seatId).isBetween(1L, 24L);
        assertThat(seatings.findById(id).orElseThrow().seatedAt).isAfter(since);
        assertThat(seating.person(seat)).isNull();
        assertThat(seatings.workers()).hasSize(1);
        seating.leave(id);
        mvc.perform(post(assign).session(session).with(csrf()).param("office", "komorebi").param("seatId", "105"))
                .andExpect(status().isOk());
        assertThat(seatings.findById(id).orElseThrow().seatId).isBetween(1L, 24L);
        mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.canKaiju").value(true));
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "木陰").param("office", "komorebi"))
                .andExpect(status().isOk());
        assertThat(seatings.findById(id).orElseThrow().seatId).isBetween(101L, 108L);
        assertThat(seatings.workers()).singleElement().satisfies(w -> assertThat(w.getSeatId()).isBetween(101L, 108L));
    }

    @Test
    void 移動先の最後の一席を同時に希望しても_満席になった側はプロフィールごと元のまま() throws Exception {
        for (int i = 0; i < 23; i++) {
            Account account = accounts.lineWorksAccount(new Member("busy", "worker" + i, "同僚" + i));
            account.office = Account.KOMOREBI;
            accountRepo.save(account);
            seating.assign(account.accountId, null);
        }
        List<Callable<String>> jobs = new ArrayList<>();
        for (String id : List.of("moveOne", "moveTwo")) {
            accounts.register(id, "password1", false);
            seating.assign(id, "変更前", "ISTJ");
            var original = seatings.findById(id).orElseThrow();
            jobs.add(() -> {
                String result = code(() -> seating.saveProfile(id, "変更後", "新しい課題", "", "", "", "ENFP", "", "", "komorebi"));
                var account = accounts.get(id);
                var current = seatings.findById(id).orElseThrow();
                if ("OK".equals(result)) {
                    assertThat(current.seatId).isBetween(109L, 124L);
                    assertThat(account.office).isEqualTo("komorebi");
                    assertThat(account.name).isEqualTo("変更後");
                } else {
                    assertThat(current.seatId).isEqualTo(original.seatId);
                    assertThat(current.seatedAt).isEqualTo(original.seatedAt);
                    assertThat(account.office).isEqualTo("himeji");
                    assertThat(account.name).isEqualTo("変更前");
                    assertThat(account.issue).isEmpty();
                    assertThat(account.mbti).isEqualTo("ISTJ");
                }
                return result;
            });
        }
        try (var pool = Executors.newFixedThreadPool(2)) {
            var results = pool.invokeAll(jobs);
            assertThat(List.of(results.get(0).get(), results.get(1).get())).containsExactlyInAnyOrder("OK", "E-18");
        }
        assertThat(seatings.count()).isEqualTo(25L);
    }

    @Test
    void こもれびは木の席を優先し_同時出勤で満席になっても姫路に割り当てない() throws Exception {
        List<String> ids = new ArrayList<>();
        for (int i = 0; i < 25; i++) {
            Account account = accounts.lineWorksAccount(new Member("tree", "worker" + i, "分身" + i));
            account.office = Account.KOMOREBI;
            accountRepo.save(account);
            ids.add(account.accountId);
        }
        for (String id : ids.subList(0, 8)) {
            seating.assign(id, null);
            assertThat(seatings.findById(id).orElseThrow().seatId).isBetween(101L, 108L);
        }
        List<Callable<String>> jobs = new ArrayList<>();
        for (String id : ids.subList(8, 25)) jobs.add(() -> code(() -> seating.assign(id, null)));
        try (var pool = Executors.newFixedThreadPool(17)) {
            List<String> results = new ArrayList<>();
            for (var result : pool.invokeAll(jobs)) results.add(result.get());
            assertThat(results).containsOnly("OK", "E-03").containsOnlyOnce("E-03");
        }
        assertThat(seatings.findAll()).hasSize(24).allSatisfy(s -> assertThat(s.seatId).isBetween(101L, 124L));
        assertThat(seatings.workers()).hasSize(24).allSatisfy(w -> assertThat(w.getSeatId()).isBetween(101L, 124L));
        seating.leave(ids.getFirst());
        try (var pool = Executors.newFixedThreadPool(8)) {
            jobs.clear();
            for (int i = 0; i < 8; i++) jobs.add(() -> code(() -> seating.assign(ids.getFirst(), null)));
            for (var result : pool.invokeAll(jobs)) assertThat(result.get()).isEqualTo("OK");
        }
        assertThat(seatings.findById(ids.getFirst()).orElseThrow().seatId).isBetween(101L, 108L);
        daily.reset();
        assertThat(seatings.count()).isZero();
        assertThat(accounts.get(ids.getFirst()).office).isEqualTo("komorebi");
    }

    @Test
    void 固定席の本人もこもれびに出勤でき_再認証や再起動でも席は移らない() {
        var member = new Member("tree", "owner", "専用席の人");
        var owner = accounts.lineWorksAccount(member);
        String id = owner.accountId;
        String subject = owner.lineWorksSubject;
        seating.configureCrown(subject);
        owner.office = Account.KOMOREBI;
        accountRepo.save(owner);
        seating.assign(id, null);
        long first = seatings.findById(id).orElseThrow().seatId;
        assertThat(first).isBetween(101L, 108L);
        assertThat(seating.confirmCrown(owner, member, subject)).isFalse();
        seating.configureCrown(subject);
        seating.assign(id, null);
        assertThat(seatings.findById(id).orElseThrow().seatId).isEqualTo(first);
        assertThat(seating.person(25L)).isNull();
        seating.saveProfile(id, owner.name, "", "", "", "", null, null, "", "himeji");
        assertThat(seatings.findById(id).orElseThrow().seatId).isEqualTo(25L);
        seating.saveProfile(id, owner.name, "", "", "", "", null, null, "", "komorebi");
        assertThat(seatings.findById(id).orElseThrow().seatId).isBetween(101L, 108L);
        assertThat(seating.person(25L)).isNull();
    }

    @Test
    void ID設定は名簿より優先してテナントも照合し一般アカウントの名前からは判定しない() {
        var local = accounts.register("crownLocal", "password1", false);
        seating.assign(local.accountId, "前海 雄斗");
        assertThat(seating.isCrowned(accounts.get(local.accountId))).isFalse();
        String subject = "123:target";
        seating.configureCrown(subject);
        var sameName = new Member("456", "target", "前海雄斗");
        var wrong = accounts.lineWorksAccount(sameName);
        seating.confirmCrown(wrong, sameName, subject);
        assertThat(seating.isCrowned(wrong)).isFalse();
        var designated = new Member("123", "target", "別の表記");
        var owner = accounts.lineWorksAccount(designated);
        seating.confirmCrown(owner, designated, subject);
        assertThat(seating.isCrowned(owner)).isTrue();
        assertThat(seating.isSeated(owner.accountId)).isFalse();
        seating.assign(owner.accountId, "別名");
        seating.assign(wrong.accountId, "同姓同名");
        seating.configureCrown("456:target");
        assertThat(seating.isCrowned(owner)).isFalse();
        assertThat(seating.isSeated(owner.accountId)).isTrue();
        assertThat(seating.person(25L)).containsEntry("name", "同姓同名");
    }

    @Test
    void 二重着席しない() {
        accounts.register("dupseat", "password1", false);
        seating.assign("dupseat", "一人");
        seating.assign("dupseat", "一人");
        @SuppressWarnings("unchecked") List<Map<String, Object>> list = (List<Map<String, Object>>) seating.seatMap("dupseat").get("seats");
        assertThat(list.stream().filter((s) -> "mine".equals(s.get("state"))).count()).isEqualTo(1);
    }

    @Test
    void 帰社と0時の処理() {
        accounts.register("leaver1", "password1", false);
        seating.assign("leaver1", "帰る人");
        assertThat(seating.isSeated("leaver1")).isTrue();
        seating.leave("leaver1");
        assertThat(seating.isSeated("leaver1")).isFalse();

        accounts.register("leaver2", "password1", false);
        seating.assign("leaver2", "強制帰社の人");
        accounts.saveProfile("leaver2", "強制帰社の人", "残る課題", "残る取り組み");
        daily.reset();
        assertThat(seating.isSeated("leaver2")).isFalse();                                  // 全員が強制帰社
        Account a = accountRepo.findById("leaver2").orElseThrow();
        assertThat(a.name).isEqualTo("強制帰社の人");                                          // 名前・課題・取り組みは消えない
        assertThat(a.issue).isEqualTo("残る課題");
        assertThat(a.effort).isEqualTo("残る取り組み");
        assertThat(topics.todayText()).isNotNull();                                          // 今日のお題が選ばれる
    }

    @Test
    void 文字数の上限() {
        accounts.register("limituser", "password1", false);
        assertThatThrownBy(() -> accounts.saveProfile("limituser", "あ".repeat(101), "", "")).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> accounts.saveProfile("limituser", "名前", "い".repeat(201), "")).isInstanceOf(ApiException.class);
        assertThat(accounts.saveProfile("limituser", "名前", "", "").issue).isEmpty();   // 課題・取り組みは任意
    }

    @Test
    void 席決めとアカウントのMBTIは共通で_省略なら維持し空欄なら解除する() throws Exception {
        String id = "mbtiuser";
        Account old = accounts.register(id, "password1", false);
        old.mbti = null;   // 列の追加前からあるアカウント
        old.mbtiVariant = null;
        accountRepo.save(old);
        var session = (MockHttpSession) mvc.perform(post("/api/login").with(csrf()).param("id", id).param("password", "password1"))
                .andExpect(status().isOk()).andReturn().getRequest().getSession();
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.mbti").value(""))
                .andExpect(jsonPath("$.mbtiVariant").value(""));
        mvc.perform(post("/api/seat-change/assign").session(session).with(csrf()).param("name", "名前").param("mbti", " enfp "))
                .andExpect(status().isOk());
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.mbti").value("ENFP"))
                .andExpect(jsonPath("$.mbtiVariant").value(""));
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "名前").param("mbti", "ISTJ"))
                .andExpect(status().isOk());
        for (String path : List.of("/api/account", "/api/seat-change/assign")) {
            mvc.perform(post(path).session(session).with(csrf()).param("name", "変更").param("mbti", "XXXX"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-14"));
            assertThat(accounts.get(id).name).isEqualTo("名前");
            mvc.perform(post(path).session(session).with(csrf()).param("name", "名前")).andExpect(status().isOk());
            mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats[*].mbti", contains("ISTJ")));
        }
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "名前").param("mbti", ""))
                .andExpect(status().isOk());
        mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats[*].mbti", contains("")));
    }

    @Test
    void AとTは任意で_席決めとプロフィールで変更でき_4文字を解除すると一緒に消える() throws Exception {
        String id = "mbtivariant";
        assertThat(accounts.register(id, "password1", false).mbtiVariant).isEmpty();
        var session = (MockHttpSession) mvc.perform(post("/api/login").with(csrf()).param("id", id).param("password", "password1"))
                .andExpect(status().isOk()).andReturn().getRequest().getSession();
        String assign = "/api/seat-change/assign";
        mvc.perform(post(assign).session(session).with(csrf()).param("name", "名前").param("mbtiVariant", "T"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-15"));
        assertThat(seating.isSeated(id)).isFalse();
        mvc.perform(post(assign).session(session).with(csrf()).param("name", "名前")
                        .param("mbti", "ENFP").param("mbtiVariant", " a "))
                .andExpect(status().isOk());
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.mbti").value("ENFP"))
                .andExpect(jsonPath("$.mbtiVariant").value("A"));
        for (String path : List.of("/api/account", assign)) {
            mvc.perform(post(path).session(session).with(csrf()).param("name", "変更")
                            .param("mbti", "ISTJ").param("mbtiVariant", "AT"))
                    .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-15"));
            mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.name").value("名前"))
                    .andExpect(jsonPath("$.mbti").value("ENFP")).andExpect(jsonPath("$.mbtiVariant").value("A"));
            mvc.perform(post(path).session(session).with(csrf()).param("name", "名前").param("mbti", "ENFP"))
                    .andExpect(status().isOk());
            mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats[*].mbtiVariant", contains("A")));
        }
        mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "名前").param("mbtiVariant", "T"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats[*].mbti", contains("ENFP")))
                .andExpect(jsonPath("$.seats[*].mbtiVariant", contains("T")));
        mvc.perform(post(assign).session(session).with(csrf()).param("name", "名前").param("mbti", ""))
                .andExpect(status().isOk());
        assertThat(accounts.get(id).mbtiVariant).isEmpty();
    }

    @Test
    void AとTだけを解除しても4文字のタイプは残る() {
        String id = "clearvariant";
        accounts.register(id, "password1", false);
        seating.assign(id, "名前", "ISFP", "T");
        assertThat(code(() -> seating.assign(id, "名前", "", "A"))).isEqualTo("E-15");
        accounts.saveProfile(id, "名前", "", "", "", "", null, "");
        Account saved = accounts.get(id);
        assertThat(saved.mbti).isEqualTo("ISFP");
        assertThat(saved.mbtiVariant).isEmpty();
    }

    @Test
    void MBTIは16タイプのみ保存でき_不正な値では着席しない() {
        String id = "mbtitypes";
        accounts.register(id, "password1", false);
        for (String type : List.of("ISTJ", "ISFJ", "INFJ", "INTJ", "ISTP", "ISFP", "INFP", "INTP",
                                   "ESTP", "ESFP", "ENFP", "ENTP", "ESTJ", "ESFJ", "ENFJ", "ENTJ")) {
            assertThat(accounts.saveProfile(id, "名前", "", "", "", "", type).mbti).isEqualTo(type);
        }
        for (String invalid : List.of("INT", "EITJ", "INTJ-A", "ＩＮＦＰ")) {
            assertThat(code(() -> seating.assign(id, "名前", invalid))).isEqualTo("E-14");
        }
        assertThat(seating.isSeated(id)).isFalse();
        assertThat(accounts.get(id).mbti).isEqualTo("ENTJ");
        seating.assign(id, "名前", "  ");
        assertThat(accounts.get(id).mbti).isEmpty();
    }

    @Test
    void コスチュームを選んで保存でき_座席図にも出る() {
        accounts.register("dressuser", "password1", false);
        seating.assign("dressuser", "着替える人");
        assertThat(AccountService.costumeOf(accountRepo.findById("dressuser").orElseThrow())).isEqualTo("none");   // 最初はいつもの
        accounts.saveProfile("dressuser", "着替える人", "", "", "ninja");
        accounts.saveProfile("dressuser", "着替える人", "", "");                                                 // 送られなければ、そのまま
        assertThat(accountRepo.findById("dressuser").orElseThrow().costume).isEqualTo("ninja");
        assertThat(code(() -> accounts.saveProfile("dressuser", "着替える人", "", "", "pirate"))).isEqualTo("E-12");   // 一覧にないもの
        @SuppressWarnings("unchecked") List<Map<String, Object>> list = (List<Map<String, Object>>) seating.seatMap("dressuser").get("seats");
        assertThat(list.stream().filter((s) -> "mine".equals(s.get("state"))).findFirst().orElseThrow().get("costume")).isEqualTo("ninja");
    }

    @Test
    void キャラクターは服と別々に保存でき一般と管理の座席図に出る() {
        String id = "avataruser";
        Account a = accounts.register(id, "password1", false);
        assertThat(a.avatar).isEqualTo("nukumo");
        seating.assign(id, "分身を選ぶ人");
        accounts.saveProfile(id, "分身を選ぶ人", "", "", "chef");
        for (String avatar : List.of("komugi", "shizuku", "momone", "ren", "marin", "nukumo")) {
            // マリンはキャラクターコードを入れた時だけ選べる
            accounts.saveProfile(id, "分身を選ぶ人", "", "", "", avatar, null, null, "marin".equals(avatar) ? "xxxxx" : null);
            Account saved = accounts.get(id);
            assertThat(saved.avatar).isEqualTo(avatar);
            assertThat(saved.costume).isEqualTo("chef");
            for (String viewer : new String[] { id, null }) {
                @SuppressWarnings("unchecked") List<Map<String, Object>> list = (List<Map<String, Object>>) seating.seatMap(viewer).get("seats");
                String state = viewer == null ? "taken" : "mine";
                assertThat(list.stream().filter((s) -> state.equals(s.get("state"))).findFirst().orElseThrow())
                        .containsEntry("avatar", avatar).containsEntry("costume", "chef");
            }
        }
    }

    @Test
    void シークレットのマリンはキャラクターコードを入れた時だけ選べる() throws Exception {
        String id = "secretuser";
        accounts.register(id, "password1", false);
        seating.assign(id, "コードを持つ人");
        // コードなし・違うコードでは選べず、前のキャラクターのまま
        assertThat(code(() -> accounts.saveProfile(id, "コードを持つ人", "", "", "", "marin"))).isEqualTo("E-16");
        assertThat(code(() -> accounts.saveProfile(id, "コードを持つ人", "", "", "", "marin", null, null, "xxxx"))).isEqualTo("E-16");
        assertThat(code(() -> accounts.saveProfile(id, "コードを持つ人", "", "", "", "marin", null, null, " "))).isEqualTo("E-16");
        assertThat(accounts.get(id).avatar).isEqualTo("nukumo");
        assertThat(accounts.unlock("xxxxx")).containsExactly("marin");
        assertThat(accounts.unlock(" xxxxx ")).containsExactly("marin");
        assertThat(accounts.unlock("XXXXX")).isEmpty();
        assertThat(accounts.unlock("")).isEmpty();
        assertThat(accounts.unlock(null)).isEmpty();
        // 合うコードなら選べる。選んだ後は、コードなしで名前などを保存してもマリンのまま
        accounts.saveProfile(id, "コードを持つ人", "", "", "", "marin", null, null, "xxxxx");
        assertThat(accounts.get(id).avatar).isEqualTo("marin");
        accounts.saveProfile(id, "名前を変えた人", "", "", "", "marin");
        assertThat(accounts.get(id).avatar).isEqualTo("marin");
        // 別のキャラに替えたら、戻すにはまたコードが要る
        accounts.saveProfile(id, "名前を変えた人", "", "", "", "komugi");
        assertThat(code(() -> accounts.saveProfile(id, "名前を変えた人", "", "", "", "marin"))).isEqualTo("E-16");

        // API：ログインした人だけがコードを確かめられる。違うコードは E-16、合えば選べるキャラを返す
        mvc.perform(post("/api/avatar-code").with(csrf()).param("code", "xxxxx")).andExpect(status().isUnauthorized());
        var s = (MockHttpSession) mvc.perform(post("/api/login").with(csrf()).param("id", id).param("password", "password1"))
                .andExpect(status().isOk()).andReturn().getRequest().getSession();
        mvc.perform(post("/api/avatar-code").with(csrf()).session(s).param("code", "nope"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-16"));
        mvc.perform(post("/api/avatar-code").with(csrf()).session(s).param("code", "xxxxx"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.avatars", contains("marin")));
        mvc.perform(post("/api/account").with(csrf()).session(s).param("name", "名前を変えた人").param("avatar", "marin"))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.error").value("E-16"));
        mvc.perform(post("/api/account").with(csrf()).session(s).param("name", "名前を変えた人").param("avatar", "marin")
                .param("avatarCode", "xxxxx")).andExpect(status().isOk());
        assertThat(accounts.get(id).avatar).isEqualTo("marin");
    }

    @Test
    void 既存のキャラクターは未指定や不正な入力で変わらない() {
        String id = "oldavatar";
        Account old = accounts.register(id, "password1", false);
        old.avatar = null;   // キャラクター列を追加する前のアカウント
        accountRepo.save(old);
        assertThat(AccountService.avatarOf(accounts.get(id))).isEqualTo("nukumo");
        accounts.saveProfile(id, "名前", "", "", "", "komugi");
        accounts.saveProfile(id, "名前", "", "", "ninja");
        accounts.saveProfile(id, "名前", "", "", "", "  ");
        assertThat(code(() -> accounts.saveProfile(id, "名前", "", "", "suit", "unknown"))).isEqualTo("E-13");
        Account saved = accounts.get(id);
        assertThat(saved.avatar).isEqualTo("komugi");
        assertThat(saved.costume).isEqualTo("ninja");
    }

    @Test
    void 怪獣ボタンは決められたアカウントだけが押せて_暴れている間は押し直せない() {
        KaijuService k = new KaijuService("boss1, boss2", seating);
        assertThat(k.activeSince()).isNull();
        assertThat(code(() -> k.start("someone"))).isEqualTo("KAIJU-FORBIDDEN");
        assertThat(code(() -> k.start("boss1"))).isEqualTo("OK");
        assertThat(k.activeSince()).isNotNull();
        assertThat(code(() -> k.start("boss2"))).isEqualTo("KAIJU-ACTIVE");
        assertThat(new KaijuService("", seating).allowed("")).isFalse();
    }
}
