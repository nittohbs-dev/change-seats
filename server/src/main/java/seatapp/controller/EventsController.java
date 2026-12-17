package seatapp.controller;

import jakarta.servlet.http.HttpSession;
import java.time.Duration;
import java.time.Instant;
import org.springframework.http.MediaType;
import org.springframework.security.core.Authentication;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import seatapp.service.AppUser;
import seatapp.service.EventBus;

/** 全員の画面への即時の通知（SSE）。ログイン中の人だけが接続できる。 */
@RestController
public class EventsController {
    private final EventBus events;

    public EventsController(EventBus events) { this.events = events; }

    @GetMapping(value = "/api/events", produces = MediaType.TEXT_EVENT_STREAM_VALUE)
    SseEmitter events(HttpSession session, Authentication auth) {
        // 非表示のタブでも定期的に再接続して在籍を確認し、認証期限を越えて配信しない。
        long timeout = 0;
        if (auth != null && auth.getPrincipal() instanceof AppUser user && user.expiresAt() != null) {
            timeout = Math.clamp(Duration.between(Instant.now(), user.expiresAt()).toMillis(), 1L, 300_000L);
        }
        return events.subscribe(session, timeout);
    }
}
