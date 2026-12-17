package seatapp.service;

import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import jakarta.persistence.PersistenceContext;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.Set;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import seatapp.entity.Account;
import seatapp.entity.Seat;
import seatapp.entity.Seating;
import seatapp.repository.AccountRepository;
import seatapp.repository.SeatRepository;
import seatapp.repository.SeatingRepository;

/** 席決め（先着順）・帰社・席の図の元になるデータ */
@Service
public class SeatingService {
    private static final Logger log = LoggerFactory.getLogger(SeatingService.class);
    private final SeatRepository seats;
    private final SeatingRepository seatings;
    private final AccountRepository accounts;
    private final AccountService accountService;
    private final TransactionTemplate tx;
    private final Random random = new Random();

    @PersistenceContext
    private EntityManager em;

    public SeatingService(SeatRepository seats, SeatingRepository seatings, AccountRepository accounts,
                          AccountService accountService, PlatformTransactionManager txManager) {
        this.seats = seats;
        this.seatings = seatings;
        this.accounts = accounts;
        this.accountService = accountService;
        this.tx = new TransactionTemplate(txManager);
    }

    public boolean isSeated(String accountId) { return seatings.existsById(accountId); }

    public boolean isCrowned(Account account) {
        return account.lineWorksSubject != null && seats.findById(Seat.CROWN_SEAT)
                .filter(s -> account.accountId.equals(s.reservedFor)).isPresent();
    }

    /** LINE WORKS の名簿上の氏名だけで初回の紐付けを行う。以降は同姓同名でも持ち主を変えない。 */
    @Transactional
    public boolean confirmCrown(Account account, LineWorksClient.Member member, String configuredSubject) {
        if (account.lineWorksSubject == null || !(configuredSubject != null
                ? configuredSubject.equals(account.lineWorksSubject)
                : "前海雄斗".equals(member.name().replaceAll("(?U)\\s+", "")))) return false;
        Seat desk = em.find(Seat.class, Seat.CROWN_SEAT, LockModeType.PESSIMISTIC_WRITE);
        if (desk.reservedFor != null && !desk.reservedFor.equals(account.accountId)) return false;
        desk.reservedFor = account.accountId;
        return moveToDesk(account.accountId, false);
    }

    /** ID の明示設定を変更した場合は、起動時に以前の紐付けを見直す。 */
    @Transactional
    public void configureCrown(String subject) {
        Seat desk = em.find(Seat.class, Seat.CROWN_SEAT, LockModeType.PESSIMISTIC_WRITE);
        String owner = accounts.findByLineWorksSubject(subject).map(a -> a.accountId).orElse(null);
        desk.reservedFor = owner;
        Seating previous = seatings.findBySeatId(Seat.CROWN_SEAT).orElse(null);
        if (previous != null && !previous.accountId.equals(owner)) {
            // 明示設定で持ち主が変わった場合のみ、元の利用者を一般席へ戻す。
            seatings.delete(previous);
            em.flush();
            if (owner != null) moveToDesk(owner, false);
            freeSeats().stream().findFirst().ifPresent(id ->
                    em.persist(new Seating(previous.accountId, id, previous.seatedAt)));
        } else if (owner != null) {
            moveToDesk(owner, false);
        }
    }

    /** 初回ログインの時点で一般席にいたら、着席時刻は変えずに移動。未着席なら席決め時に入室する。 */
    private boolean moveToDesk(String accountId, boolean enter) {
        Seating current = seatings.findById(accountId).orElse(null);
        if (current != null) {
            if (current.seatId == Seat.CROWN_SEAT) return false;
            current.seatId = Seat.CROWN_SEAT;
        } else if (enter) {
            em.persist(new Seating(accountId, Seat.CROWN_SEAT, Instant.now()));
        } else return false;
        return true;
    }

    private List<Long> freeSeats() {
        Set<Long> taken = seatings.findAll().stream().map(s -> s.seatId).collect(Collectors.toSet());
        List<Long> free = new ArrayList<>();
        for (Seat s : seats.findAll()) {
            if (s.seatId != Seat.CROWN_SEAT && !taken.contains(s.seatId)) free.add(s.seatId);
        }
        return free;
    }

    public void assign(String accountId, String name) {
        assign(accountId, name, null);
    }

    public void assign(String accountId, String name, String mbti) {
        assign(accountId, name, mbti, null);
    }

    /**
     * 名前とMBTIを保存し、空席からランダムに1席を選ぶ。すでに着席していれば席を変えない。
     * 同時に同じ席を選んだ人がいて追加に失敗したら（一意制約違反）、残りの空席から選び直す。空席がなければ E-03。
     * 先着順は、DB（seatings の seat_id の一意制約）が保証する。
     */
    public void assign(String accountId, String name, String mbti, String mbtiVariant) {
        Account account = accountService.saveNameAndMbti(accountId, name, mbti, mbtiVariant);
        if (isCrowned(account)) {
            tx.executeWithoutResult(status -> {
                em.find(Seat.class, Seat.CROWN_SEAT, LockModeType.PESSIMISTIC_WRITE);
                moveToDesk(accountId, true);
            });
            return;
        }
        int attempts = (int) seats.count() + 1;   // 選び直しは、席の数だけ繰り返せば必ず終わる
        for (int i = 0; i < attempts; i++) {
            if (seatings.existsById(accountId)) return;
            Outcome r = tx.execute((status) -> {
                List<Long> free = freeSeats();
                if (free.isEmpty()) return Outcome.FULL;
                Long seatId = free.get(random.nextInt(free.size()));
                try {
                    em.persist(new Seating(accountId, seatId, Instant.now()));
                    em.flush();
                    return Outcome.OK;
                } catch (DataIntegrityViolationException | jakarta.persistence.PersistenceException e) {
                    status.setRollbackOnly();
                    return Outcome.RETRY;
                }
            });
            if (r == Outcome.OK) { log.info("席決め: id={}", accountId); return; }
            if (r == Outcome.FULL) throw new ApiException(409, "E-03");
        }
        throw new ApiException(409, "E-03");
    }

    private enum Outcome { OK, FULL, RETRY }

    /** 帰社。着席情報を削除する。 */
    public void leave(String accountId) {
        tx.executeWithoutResult((s) -> seatings.findById(accountId).ifPresent(seatings::delete));
        log.info("帰社: id={}", accountId);
    }

    /** 全員を強制帰社にする（午前0時の処理） */
    public void resetAll() {
        tx.executeWithoutResult((s) -> seatings.deleteAllInBatch());
        log.info("全員を強制帰社にした");
    }

    /** 席の図の元になるデータ。viewer が座っている席は mine、他の人は taken、空席は free。 */
    public Map<String, Object> seatMap(String viewer) {
        Map<Long, Seating> bySeat = new HashMap<>();
        for (Seating s : seatings.findAll()) bySeat.put(s.seatId, s);
        Map<String, Account> acc = accounts.findAllById(bySeat.values().stream().map((s) -> s.accountId).toList())
                .stream().collect(Collectors.toMap((a) -> a.accountId, (a) -> a));
        List<Seat> all = new ArrayList<>(seats.findAll());
        all.sort((a, b) -> Long.compare(a.seatId, b.seatId));
        List<Object> list = new ArrayList<>();
        for (Seat s : all) {
            Seating st = bySeat.get(s.seatId);
            // 空いていても一般席の空き数に含めない。
            if (s.seatId == Seat.CROWN_SEAT && st == null) continue;
            Map<String, Object> seat = new LinkedHashMap<>();
            seat.put("id", s.seatId);
            seat.put("group", s.group);
            seat.put("state", st == null ? "free" : st.accountId.equals(viewer) ? "mine" : "taken");
            if (st != null) {
                Account a = acc.get(st.accountId);
                String shown = a == null || a.name == null || a.name.isEmpty() ? st.accountId : a.name;
                seat.put("name", shown);
                seat.put("initial", new String(Character.toChars(shown.codePointAt(0))).toUpperCase());
                seat.put("since", st.seatedAt.toEpochMilli());   // 着席時刻（分身の動きを全端末でそろえるため）
                seat.put("costume", a == null ? "none" : AccountService.costumeOf(a));   // 分身のコスチューム
                seat.put("avatar", AccountService.avatarOf(a));
                seat.put("crowned", s.seatId == Seat.CROWN_SEAT && a != null && a.lineWorksSubject != null
                        && a.accountId.equals(s.reservedFor));
                if (s.seatId == Seat.CROWN_SEAT) seat.put("reserved", true);
                seat.put("mbti", AccountService.mbtiOf(a));
                seat.put("mbtiVariant", AccountService.mbtiVariantOf(a));
            }
            list.add(seat);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("seats", list);
        out.put("now", System.currentTimeMillis());               // サーバーの時刻（端末の時計のずれを補正するため）
        return out;
    }

    /** 席の人のプロフィール（名前・課題・取り組み）。空席なら null。 */
    public Map<String, Object> person(long seatId) {
        return seatings.findBySeatId(seatId).flatMap((s) -> accounts.findById(s.accountId)).map((a) -> {
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("name", a.name);
            m.put("issue", a.issue == null ? "" : a.issue);
            m.put("effort", a.effort == null ? "" : a.effort);
            return m;
        }).orElse(null);
    }
}
