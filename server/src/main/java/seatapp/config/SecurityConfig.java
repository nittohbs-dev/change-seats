package seatapp.config;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.annotation.Order;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configurers.AbstractHttpConfigurer;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.www.BasicAuthenticationFilter;
import org.springframework.security.web.context.DelegatingSecurityContextRepository;
import org.springframework.security.web.context.HttpSessionSecurityContextRepository;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.security.web.context.SecurityContextRepository;
import org.springframework.security.web.csrf.CookieCsrfTokenRepository;
import org.springframework.security.web.csrf.CsrfException;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.csrf.CsrfTokenRequestAttributeHandler;
import org.springframework.security.web.util.matcher.RegexRequestMatcher;
import org.springframework.web.filter.OncePerRequestFilter;
import seatapp.service.Messages;

/**
 * ログインと権限・CSRF 対策。
 * - ログインは自前の API（/api/login）。ログイン状態はセッションに入れる（AuthApiController が SecurityContextRepository で保存）。
 * - 画面（HTML）は誰でも取りに来られる。出し分けは PageController が行う。
 * - API は、登録・ログイン・ping と有効期限付きの投稿写真以外はログインが必要。/api/admin/** は管理者だけ。
 * - CSRF：サーバーが Cookie（XSRF-TOKEN、JS から読める）に入れたトークンを、画面が書き込みのたびに X-XSRF-TOKEN ヘッダーで返す。
 * - エラーは他の API と同じ {error, message} の JSON（未ログイン 401 AUTH、CSRF 403 CSRF、権限なし 403 FORBIDDEN）。
 */
@Configuration
public class SecurityConfig {

    @Bean
    PasswordEncoder passwordEncoder() { return new BCryptPasswordEncoder(); }

    @Bean
    SecurityContextRepository securityContextRepository() {
        return new DelegatingSecurityContextRepository(
                new RequestAttributeSecurityContextRepository(), new HttpSessionSecurityContextRepository());
    }

    // PC用の経路だけはセッションを使わず、各サービスで本体の署名・時刻・nonceを照合する。
    @Bean
    @Order(1)
    SecurityFilterChain relayUpload(HttpSecurity http) throws Exception {
        return http.securityMatcher(new RegexRequestMatcher("/api/instagram/(?:relay|office/(?:workers|event|report|tv))", "POST"))
                .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
                .csrf(AbstractHttpConfigurer::disable)
                .requestCache(AbstractHttpConfigurer::disable)
                .authorizeHttpRequests(a -> a.anyRequest().permitAll())
                .build();
    }

    @Bean
    SecurityFilterChain filterChain(HttpSecurity http, SecurityContextRepository contextRepository) throws Exception {
        CsrfTokenRequestAttributeHandler csrfHandler = new CsrfTokenRequestAttributeHandler();
        String relayPhoto = "/api/instagram/relay/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\\.jpg";
        csrfHandler.setCsrfRequestAttributeName(null);   // トークンを毎回読み込む（Cookie を必ず出す）
        http
            .securityContext((c) -> c.securityContextRepository(contextRepository))
            .csrf((c) -> c.csrfTokenRepository(CookieCsrfTokenRepository.withHttpOnlyFalse()).csrfTokenRequestHandler(csrfHandler))
            .addFilterAfter(new CsrfCookieFilter(), BasicAuthenticationFilter.class)
            .authorizeHttpRequests((a) -> a
                .dispatcherTypeMatchers(DispatcherType.ASYNC, DispatcherType.ERROR).permitAll()   // SSE の続き・エラー画面
                .requestMatchers("/api/ping", "/api/register", "/api/login", "/api/logout").permitAll()
                .requestMatchers(new RegexRequestMatcher("/api/instagram/photo/[0-9a-f-]{36}\\.jpg", "GET"),
                        new RegexRequestMatcher("/api/instagram/photo/[0-9a-f-]{36}\\.jpg", "HEAD")).permitAll()
                .requestMatchers(new RegexRequestMatcher(relayPhoto, "GET"),
                        new RegexRequestMatcher(relayPhoto, "HEAD")).permitAll()
                .requestMatchers("/api/admin/**").hasRole("ADMIN")
                .requestMatchers("/api/events", "/api/office/tv", "/api/office/tv/**").hasAnyRole("USER", "ADMIN")
                .requestMatchers("/api/**").authenticated()
                .anyRequest().permitAll())                                                         // 画面と /static/**
            .exceptionHandling((e) -> e
                .authenticationEntryPoint((req, res, ex) -> json(res, 401, "AUTH"))
                .accessDeniedHandler((req, res, ex) -> json(res, 403, ex instanceof CsrfException ? "CSRF" : "FORBIDDEN")))
            .formLogin(AbstractHttpConfigurer::disable)
            .httpBasic(AbstractHttpConfigurer::disable)
            .logout(AbstractHttpConfigurer::disable)          // ログアウトは /api/logout（自前）
            .requestCache(AbstractHttpConfigurer::disable);
        return http.build();
    }

    private static void json(HttpServletResponse res, int status, String code) throws IOException {
        res.setStatus(status);
        res.setContentType(MediaType.APPLICATION_JSON_VALUE);
        res.setCharacterEncoding(StandardCharsets.UTF_8.name());
        String message = code.equals("FORBIDDEN") ? "この操作をする権限がありません" : Messages.of(code);
        res.getWriter().write("{\"error\":\"" + code + "\",\"message\":\"" + message.replace("\"", "\\\"") + "\"}");
    }

    /** CSRF トークンは、使われるまで Cookie に出ないため、毎回読み出して Cookie（XSRF-TOKEN）を必ず出す */
    static final class CsrfCookieFilter extends OncePerRequestFilter {
        @Override
        protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
                throws ServletException, IOException {
            CsrfToken token = (CsrfToken) req.getAttribute(CsrfToken.class.getName());
            if (token != null) token.getToken();
            chain.doFilter(req, res);
        }
    }
}
