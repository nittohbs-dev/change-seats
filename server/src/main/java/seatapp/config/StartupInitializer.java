package seatapp.config;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.security.SecureRandom;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.stereotype.Component;
import seatapp.entity.Seat;
import seatapp.repository.AccountRepository;
import seatapp.repository.SeatRepository;
import seatapp.service.AccountService;
import seatapp.service.DailyResetJob;
import seatapp.service.LineWorksClient;
import seatapp.service.SeatingService;
import seatapp.service.TopicService;

/**
 * 起動時の準備。
 * 1. 席：web/office-seats.json の席（ID とグループ）を DB に入れる（足りない分だけ）。
 * 2. 管理者：app.admin.id のアカウントがなければ作る。パスワードが未指定なら乱数で作り、コンソールに1回だけ表示する。
 * 3. お題：1件もなければサンプルを入れる。
 * 4. 0時の処理の補正：今日のお題がまだない（0時をまたいで止まっていた・初回）なら、強制帰社＋今日のお題を選ぶ。
 */
@Component
@ConditionalOnProperty(name = "seat.instagram.worker-only", havingValue = "false", matchIfMissing = true)
public class StartupInitializer implements ApplicationRunner {
    private static final Logger log = LoggerFactory.getLogger(StartupInitializer.class);
    private static final String CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

    private final AppPaths paths;
    private final ObjectMapper json;
    private final SeatRepository seats;
    private final AccountRepository accountRepo;
    private final AccountService accounts;
    private final TopicService topics;
    private final DailyResetJob daily;
    private final String adminId;
    private final String adminPassword;
    private final boolean lineWorksEnabled;
    private final String crownSubject;
    private final SeatingService seating;

    public StartupInitializer(AppPaths paths, ObjectMapper json, SeatRepository seats, AccountRepository accountRepo,
                              AccountService accounts, TopicService topics, DailyResetJob daily, Optional<LineWorksClient> lineWorks,
                              SeatingService seating,
                              @Value("${app.admin.id:admin}") String adminId, @Value("${app.admin.password:}") String adminPassword) {
        this.paths = paths;
        this.json = json;
        this.seats = seats;
        this.accountRepo = accountRepo;
        this.accounts = accounts;
        this.topics = topics;
        this.daily = daily;
        this.adminId = adminId;
        this.adminPassword = adminPassword;
        this.lineWorksEnabled = lineWorks.isPresent();
        this.crownSubject = lineWorks.map(LineWorksClient::crownSubject).orElse(null);
        this.seating = seating;
    }

    @Override
    public void run(ApplicationArguments args) throws IOException {
        seedSeats();
        if (crownSubject != null) seating.configureCrown(crownSubject);
        if (!lineWorksEnabled) seedAdmin();
        topics.seedIfEmpty();
        if (!topics.hasToday()) {
            log.info("今日のお題がまだないので、0時の処理を行う（強制帰社＋今日のお題）");
            daily.reset();
        }
    }

    void seedSeats() throws IOException {
        JsonNode root = json.readTree(paths.seatsJson().toFile());
        int added = 0;
        for (JsonNode s : root.path("seats")) {
            long id = s.path("id").asLong();
            if (seats.existsById(id)) continue;
            seats.save(new Seat(id, s.path("group").asText("")));
            added++;
        }
        log.info("席: {} 席（今回追加 {}）", seats.count(), added);
    }

    void seedAdmin() {
        if (accountRepo.existsById(adminId)) return;
        boolean generated = adminPassword == null || adminPassword.isBlank();
        String pw = generated ? randomPassword(12) : adminPassword;
        accounts.register(adminId, pw, true);
        if (generated) {
            String line = "=".repeat(60);
            System.out.println("\n" + line
                    + "\n 管理者アカウントを作りました。この表示は1回だけです。控えてください。"
                    + "\n   ID: " + adminId + "\n   パスワード: " + pw
                    + "\n（決めたパスワードを使うなら、初回の起動前に環境変数 SEAT_ADMIN_PASSWORD を設定する）\n" + line + "\n");
        } else {
            log.info("管理者アカウントを作りました: id={}（パスワードは SEAT_ADMIN_PASSWORD）", adminId);
        }
    }

    private static String randomPassword(int len) {
        SecureRandom r = new SecureRandom();
        StringBuilder b = new StringBuilder(len);
        for (int i = 0; i < len; i++) b.append(CHARS.charAt(r.nextInt(CHARS.length())));
        return b.toString();
    }
}
