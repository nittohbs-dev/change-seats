package seatapp;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.csrf;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.redirectedUrl;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.mock.web.MockHttpSession;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import seatapp.repository.AccountRepository;
import seatapp.repository.SeatingRepository;
import seatapp.service.AccountService;
import seatapp.service.ApiException;
import seatapp.service.LineWorksClient;
import seatapp.service.LineWorksClient.Member;
import seatapp.service.SeatingService;

@SpringBootTest(properties = "spring.datasource.url=jdbc:h2:mem:lwtest;DB_CLOSE_DELAY=-1")
@AutoConfigureMockMvc
class LineWorksLoginTests {
    private static final String START = "/api/auth/lineworks/start";
    private static final String CALLBACK = "/api/auth/lineworks/callback";
    @Autowired MockMvc mvc;
    @Autowired AccountService accounts;
    @Autowired AccountRepository repo;
    @Autowired SeatingRepository seatings;
    @Autowired SeatingService seating;
    @MockitoBean LineWorksClient provider;
    private String state, nonce;
    private MockHttpSession session;

    @BeforeEach
    void start() throws Exception {
        when(provider.authorize(anyString(), anyString())).thenAnswer(call -> {
            state = call.getArgument(0);
            nonce = call.getArgument(1);
            return "https://auth.worksmobile.com/oauth2/v2.0/authorize";
        });
        session = (MockHttpSession) mvc.perform(get(START)).andExpect(status().isSeeOther())
                .andExpect(header().string("Referrer-Policy", "no-referrer"))
                .andReturn().getRequest().getSession(false);
        assertThat(state).hasSize(43).isNotEqualTo(nonce);
        assertThat(nonce).hasSize(43);
    }

    private ResultActions callback() throws Exception {
        return mvc.perform(get(CALLBACK).session(session).param("state", state).param("code", "test-code"));
    }

    private void login(String id, boolean admin, String page) throws Exception {
        login(new Member("123", id, "姫路 花子"), admin, page);
    }

    private void login(Member member, boolean admin, String page) throws Exception {
        String id = member.userId();
        when(provider.authenticate("test-code", nonce)).thenReturn(member);
        when(provider.isAdmin(id)).thenReturn(admin);
        when(provider.profile(id)).thenReturn(member);
        String oldSession = session.getId();
        callback().andExpect(status().isSeeOther()).andExpect(redirectedUrl(page));
        assertThat(session.getId()).isNotEqualTo(oldSession);
    }

    @Test
    void 名簿で本人を固定して旧席から移動し改名やキャラ変更や帰社後も専用席に座れる() throws Exception {
        var member = new Member("123", "owner", " 前海　 雄斗 ");
        var owner = accounts.lineWorksAccount(member);
        seating.assign(owner.accountId, "本人のニックネーム");
        var old = seatings.findById(owner.accountId).orElseThrow();
        assertThat(old.seatId).isBetween(1L, 24L);
        login(member, false, "/seat");
        assertThat(seatings.findById(owner.accountId).orElseThrow().seatedAt).isEqualTo(old.seatedAt);
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.crowned").value(true))
                .andExpect(jsonPath("$.name").value("本人のニックネーム"));
        for (String avatar : AccountService.AVATARS) {
            // シークレットのキャラクター（マリン）はキャラクターコードを入れた時だけ選べる。ほかのキャラでは使われない
            mvc.perform(post("/api/account").session(session).with(csrf()).param("name", "別名")
                    .param("avatar", avatar).param("costume", "chef").param("avatarCode", "xxxxx")).andExpect(status().isOk());
            mvc.perform(get("/api/seat-map").session(session))
                    .andExpect(jsonPath("$.seats[24].id").value(25))
                    .andExpect(jsonPath("$.seats[24].state").value("mine"))
                    .andExpect(jsonPath("$.seats[24].crowned").value(true))
                    .andExpect(jsonPath("$.seats[24].reserved").value(true))
                    .andExpect(jsonPath("$.seats[24].avatar").value(avatar))
                    .andExpect(jsonPath("$.seats[24].lineWorksSubject").doesNotExist())
                    .andExpect(jsonPath("$.seats[24].reservedFor").doesNotExist());
        }
        assertThat(seatings.workers()).noneMatch(worker -> worker.getSeatId() == 25L);
        mvc.perform(post("/api/seat/leave").session(session).with(csrf())).andExpect(status().isOk());

        start();
        login(new Member("123", "another", "前海雄斗"), false, "/seat-change");
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.crowned").value(false));
        mvc.perform(get("/api/seat-map").session(session)).andExpect(jsonPath("$.seats.length()").value(24));
        mvc.perform(post("/api/seat-change/assign").session(session).with(csrf()).param("name", "前海 雄斗")
                .param("crowned", "true")).andExpect(status().isOk());
        assertThat(seatings.findBySeatId(25L)).isEmpty();
        var other = session;

        start();
        login(new Member("123", "owner", "名簿の表示変更"), false, "/seat-change");
        for (int i = 0; i < 2; i++) {
            mvc.perform(post("/api/seat-change/assign").session(session).with(csrf()).param("name", "別名"))
                    .andExpect(status().isOk());
        }
        mvc.perform(get("/api/seat-map").session(other)).andExpect(jsonPath("$.seats[24].state").value("taken"))
                .andExpect(jsonPath("$.seats[24].crowned").value(true));
        assertThat(seatings.findBySeatId(25L).orElseThrow().accountId).isEqualTo(owner.accountId);
    }

    @Test
    void 全員LINEWORKSのみで管理者を含む従来のログインと登録を拒否する() throws Exception {
        assertThat(repo.existsById("admin")).isFalse();
        accounts.register("localadmin", "password1", true);
        mvc.perform(get("/api/ping")).andExpect(jsonPath("$.lineWorksEnabled").value(true));
        mvc.perform(get("/register")).andExpect(redirectedUrl("/"));
        for (String path : new String[]{"/api/login", "/api/register"}) {
            mvc.perform(post(path).with(csrf()).param("id", "localadmin").param("password", "password1"))
                    .andExpect(status().is4xxClientError());
        }
        mvc.perform(get("/api/me")).andExpect(status().isUnauthorized());
    }

    @Test
    void 他のブラウザと異なるstateでは認証せず正しいstateも一度だけ() throws Exception {
        mvc.perform(get(CALLBACK).param("state", state).param("code", "test-code"))
                .andExpect(redirectedUrl("/?lineworks=expired"));
        mvc.perform(get(CALLBACK).session(session).param("state", "wrong").param("code", "test-code"))
                .andExpect(redirectedUrl("/?lineworks=expired"));
        mvc.perform(get(CALLBACK).session(session).param("state", state).param("error", "access_denied"))
                .andExpect(redirectedUrl("/?lineworks=cancelled"));
        callback().andExpect(redirectedUrl("/?lineworks=expired"));
        verify(provider, never()).authenticate(anyString(), anyString());
    }

    @Test
    void 対象外と接続障害でログインせず外部のエラーを公開しない() throws Exception {
        callback().andExpect(redirectedUrl("/?lineworks=denied"));
        mvc.perform(get("/api/me").session(session)).andExpect(status().isUnauthorized());
        start();
        when(provider.authenticate("test-code", nonce)).thenThrow(new IllegalStateException("sensitive"));
        callback().andExpect(redirectedUrl("/?lineworks=failed"));
        mvc.perform(get("/api/me").session(session)).andExpect(status().isUnauthorized());
    }

    @Test
    void 既存IDとは分離し再ログインでも同じ席とプロフィールを使う() throws Exception {
        accounts.register("member1", "password1", true);
        login("member1", false, "/seat-change");
        var a = repo.findByLineWorksSubject("123:member1").orElseThrow();
        assertThat(a.accountId).startsWith("lw_").hasSize(20);
        assertThatThrownBy(() -> accounts.authenticate(a.accountId, "!")).isInstanceOf(ApiException.class);
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.admin").value(false))
                .andExpect(jsonPath("$.name").value("姫路 花子")).andExpect(jsonPath("$.id").value(a.accountId));
        mvc.perform(get("/api/admin/data").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/api/seat-change/assign").session(session)).andExpect(status().isForbidden());
        mvc.perform(post("/api/seat-change/assign").session(session).with(csrf()).param("name", "花子").param("mbti", "ISFP"))
                .andExpect(status().isOk());
        mvc.perform(post("/api/logout").session(session).with(csrf())).andExpect(status().isOk());
        assertThat(session.isInvalid()).isTrue();
        start();
        login("member1", false, "/seat");
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.id").value(a.accountId))
                .andExpect(jsonPath("$.name").value("花子")).andExpect(jsonPath("$.mbti").value("ISFP"));
        assertThat(accounts.lineWorksAccount(new Member("456", "member1", "姫路 花子")).accountId)
                .isNotEqualTo(a.accountId);
    }

    @Test
    void 管理者も自分の席に移動できるがパスワード管理者は作れない() throws Exception {
        login("boss", true, "/admin");
        mvc.perform(get("/api/me").session(session)).andExpect(jsonPath("$.admin").value(true));
        mvc.perform(get("/api/admin/data").session(session)).andExpect(status().isOk());
        mvc.perform(post("/api/admin/admins").session(session).with(csrf()).param("id", "otheradmin")
                .param("password", "password1")).andExpect(status().isForbidden());
        mvc.perform(get("/seat").session(session)).andExpect(redirectedUrl("/seat-change"));
        mvc.perform(get("/seat-change").session(session)).andExpect(status().isOk());
        mvc.perform(post("/api/seat-change/assign").session(session).with(csrf()).param("name", "姫路"))
                .andExpect(status().isOk());
        mvc.perform(get("/office").session(session)).andExpect(status().isOk());
        mvc.perform(get("/admin").session(session)).andExpect(status().isOk());
    }

    @Test
    void 接続障害時はアクセスを保留し退職後はセッションを破棄する() throws Exception {
        login("member2", false, "/seat-change");
        when(provider.profile("member2")).thenThrow(new IllegalStateException("secret")).thenReturn(null);
        mvc.perform(get("/api/me").session(session)).andExpect(status().isServiceUnavailable());
        mvc.perform(get("/api/me").session(session)).andExpect(status().isUnauthorized());
        assertThat(session.isInvalid()).isTrue();
    }
}
