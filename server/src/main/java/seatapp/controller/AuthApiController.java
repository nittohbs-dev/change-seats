package seatapp.controller;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpHeaders;
import org.springframework.http.ResponseEntity;
import org.springframework.security.authentication.UsernamePasswordAuthenticationToken;
import org.springframework.security.core.authority.SimpleGrantedAuthority;
import org.springframework.security.core.context.SecurityContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import seatapp.entity.Account;
import seatapp.service.AccountService;
import seatapp.service.AppUser;
import seatapp.service.EventBus;
import seatapp.service.LineWorksClient;
import seatapp.service.SeatingService;

/** 登録・ログイン・ログアウト・サーバーの有無の確認 */
@RestController
@RequestMapping("/api")
public class AuthApiController {
    private final AccountService accounts;
    private final SeatingService seating;
    private final SecurityContextRepository contextRepository;
    private final Optional<LineWorksClient> lineWorks;
    private final EventBus events;
    private static final String CHALLENGE = AuthApiController.class.getName() + ".lineworks";
    private static final SecureRandom RANDOM = new SecureRandom();
    private record Challenge(String state, String nonce, Instant expires) {}

    public AuthApiController(AccountService accounts, SeatingService seating, SecurityContextRepository contextRepository,
                             Optional<LineWorksClient> lineWorks, EventBus events) {
        this.accounts = accounts;
        this.seating = seating;
        this.contextRepository = contextRepository;
        this.lineWorks = lineWorks;
        this.events = events;
    }

    /** 画面が「サーバーがあるか（ローカル版か、サーバーのないデモ版か）」を判定するための応答 */
    @GetMapping("/ping")
    Map<String, Object> ping() { return Map.of("ok", true, "lineWorksEnabled", lineWorks.isPresent()); }

    @PostMapping("/register")
    Map<String, Object> register(@RequestParam(defaultValue = "") String id, @RequestParam(defaultValue = "") String password) {
        accounts.register(id, password, false);
        return Map.of("redirect", "/");
    }

    @PostMapping("/login")
    Map<String, Object> login(@RequestParam(defaultValue = "") String id, @RequestParam(defaultValue = "") String password,
                              HttpServletRequest req, HttpServletResponse res) {
        Account a = accounts.authenticate(id, password);
        return Map.of("redirect", signIn(new AppUser(a.accountId, a.admin, null, null), req, res));
    }

    @GetMapping("/auth/lineworks/start")
    ResponseEntity<Void> start(HttpServletRequest req) {
        if (lineWorks.isEmpty() || req.getUserPrincipal() != null) return redirect("/");
        HttpSession session = req.getSession();
        var pending = new Challenge(random(), random(), Instant.now().plusSeconds(600));
        session.setMaxInactiveInterval(600);
        session.setAttribute(CHALLENGE, pending);
        return redirect(lineWorks.get().authorize(pending.state(), pending.nonce()));
    }

    private static String random() {
        byte[] bytes = new byte[32];
        RANDOM.nextBytes(bytes);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** 同じブラウザに発行した state だけを、外部通信の前に一度だけ消費する。 */
    private static Challenge consume(HttpSession session, String state) {
        if (session == null || state == null) return null;
        synchronized (session) {
            Challenge pending = (Challenge) session.getAttribute(CHALLENGE);
            if (pending == null || !pending.state().equals(state)) return null;
            session.removeAttribute(CHALLENGE);
            return Instant.now().isBefore(pending.expires()) ? pending : null;
        }
    }

    @GetMapping("/auth/lineworks/callback")
    ResponseEntity<Void> callback(HttpServletRequest req, HttpServletResponse res) {
        if (lineWorks.isEmpty() || req.getUserPrincipal() != null) return redirect("/");
        Challenge pending = consume(req.getSession(false), req.getParameter("state"));
        if (pending == null) return redirect("/?lineworks=expired");
        String error = req.getParameter("error");
        if ("access_denied".equals(error)) return redirect("/?lineworks=cancelled");
        String code = req.getParameter("code");
        if (error != null || code == null || code.isBlank() || code.length() > 4096) return redirect("/?lineworks=failed");
        LineWorksClient client = lineWorks.get();
        LineWorksClient.Member member;
        try {
            member = client.authenticate(code, pending.nonce());
        } catch (RuntimeException failure) {
            // HTTP 例外の本文やトークンをログ・URL に残さない。
            return redirect("/?lineworks=failed");
        }
        if (member == null) return redirect("/?lineworks=denied");
        Account account = accounts.lineWorksAccount(member);
        if (seating.confirmCrown(account, member, client.crownSubject())) events.changed();
        // 管理者は毎回設定から判定。従来のパスワード用の権限は引き継がない。
        var user = new AppUser(account.accountId, client.isAdmin(member.userId()), member.userId(),
                Instant.now().plusSeconds(8 * 3600));
        req.getSession().setMaxInactiveInterval(8 * 3600);
        return redirect(signIn(user, req, res));
    }

    private static ResponseEntity<Void> redirect(String location) {
        return ResponseEntity.status(303).header(HttpHeaders.LOCATION, location)
                .header("Referrer-Policy", "no-referrer").cacheControl(CacheControl.noStore()).build();
    }

    private String signIn(AppUser user, HttpServletRequest req, HttpServletResponse res) {
        String target = PageController.homeOf(user, !user.admin() && seating.isSeated(user.accountId()));
        if (req.getSession(false) != null) req.changeSessionId();   // セッション固定化攻撃の対策
        SecurityContext ctx = SecurityContextHolder.createEmptyContext();
        ctx.setAuthentication(UsernamePasswordAuthenticationToken.authenticated(user, null,
                List.of(new SimpleGrantedAuthority(user.admin() ? "ROLE_ADMIN" : "ROLE_USER"))));
        SecurityContextHolder.setContext(ctx);
        contextRepository.saveContext(ctx, req, res);
        return target;
    }

    @PostMapping("/logout")
    Map<String, Object> logout(HttpServletRequest req) {
        endSession(req);
        return Map.of("redirect", "/");
    }

    /** ログイン状態を破棄する（ログアウトと帰社で使う） */
    static void endSession(HttpServletRequest req) {
        HttpSession s = req.getSession(false);
        if (s != null) s.invalidate();
        SecurityContextHolder.clearContext();
    }
}
