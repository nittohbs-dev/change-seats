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
import java.util.stream.LongStream;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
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
    // web/komorebi-layout.js と同じ席。旧版の抽選に混入しないよう、姫路の席マスターは変更しない。
    // 着席状況は両オフィスとも seatings に保存し、1人1席の制約を共有する。
    private static final long KOMOREBI_FIRST = 101, KOMOREBI_LAST = 124;
    private static final List<Seat> KOMOREBI_SEATS = LongStream.rangeClosed(KOMOREBI_FIRST, KOMOREBI_LAST)
            .mapToObj(id -> new Seat(id, id <= 108 ? "tree" : id <= 120 ? "desk" : "window")).toList();
    private final SeatRepository seats;
    private final SeatingRepository seatings;
    private final AccountRepository accounts;
    private final AccountService accountService;
    private final Random random = new Random();

    @PersistenceContext
    private EntityManager em;

    public SeatingService(SeatRepository seats, SeatingRepository seatings, AccountRepository accounts,
                          AccountService accountService) {
        this.seats = seats;
        this.seatings = seatings;
        this.accounts = accounts;
        this.accountService = accountService;
    }

    public boolean isSeated(String accountId) { return seatings.existsById(accountId); }

    /** 実際に着席しているオフィスを判定する。 */
    private static boolean isKomorebiSeat(Seating s) {
        return s.seatId >= KOMOREBI_FIRST && s.seatId <= KOMOREBI_LAST;
    }

    public boolean inKomorebi(String accountId) {
        return seatings.findById(accountId).filter(SeatingService::isKomorebiSeat).isPresent();
    }

    public boolean isCrowned(Account account) {
        return account.lineWorksSubject != null && seats.findById(Seat.CROWN_SEAT)
                .filter(s -> account.accountId.equals(s.reservedFor)).isPresent();
    }

    // 必ず存在する専用席の行を、両オフィス共通の着席変更ロックにする。
    // 空席の確認から確定までをDB上で順番に行い、出勤・移動・帰社の競合を防ぐ。
    private Seat lockSeats() {
        return em.find(Seat.class, Seat.CROWN_SEAT, LockModeType.PESSIMISTIC_WRITE);
    }

    /** LINE WORKS の名簿上の氏名だけで初回の紐付けを行う。以降は同姓同名でも持ち主を変えない。 */
    @Transactional
    public boolean confirmCrown(Account account, LineWorksClient.Member member, String configuredSubject) {
        if (account.lineWorksSubject == null || !(configuredSubject != null
                ? configuredSubject.equals(account.lineWorksSubject)
                : "前海雄斗".equals(member.name().replaceAll("(?U)\\s+", "")))) return false;
        Seat desk = lockSeats();
        if (desk.reservedFor != null && !desk.reservedFor.equals(account.accountId)) return false;
        desk.reservedFor = account.accountId;
        return moveToDesk(account.accountId);
    }

    /** ID の明示設定を変更した場合は、起動時に以前の紐付けを見直す。 */
    @Transactional
    public void configureCrown(String subject) {
        Seat desk = lockSeats();
        String owner = accounts.findByLineWorksSubject(subject).map(a -> a.accountId).orElse(null);
        desk.reservedFor = owner;
        Seating previous = seatings.findBySeatId(Seat.CROWN_SEAT).orElse(null);
        if (previous != null && !previous.accountId.equals(owner)) {
            // 明示設定で持ち主が変わった場合のみ、元の利用者を一般席へ戻す。
            seatings.delete(previous);
            em.flush();
            if (owner != null) moveToDesk(owner);
            freeSeats(seats.findAll()).stream().findFirst().ifPresent(id ->
                    em.persist(new Seating(previous.accountId, id, previous.seatedAt)));
        } else if (owner != null) {
            moveToDesk(owner);
        }
    }

    /** 初回ログインの時点で一般席にいたら、着席時刻は変えずに移動。未着席なら席決め時に入室する。 */
    private boolean moveToDesk(String accountId) {
        Seating current = seatings.findById(accountId).orElse(null);
        if (current == null || current.seatId == Seat.CROWN_SEAT || isKomorebiSeat(current)) return false;
        current.seatId = Seat.CROWN_SEAT;
        return true;
    }

    private List<Long> freeSeats(List<Seat> candidates) {
        Set<Long> taken = seatings.findAll().stream().map(s -> s.seatId).collect(Collectors.toSet());
        List<Long> tree = new ArrayList<>();
        List<Long> free = new ArrayList<>();
        for (Seat s : candidates) {
            if (s.seatId == Seat.CROWN_SEAT || taken.contains(s.seatId)) continue;
            if ("tree".equals(s.group)) tree.add(s.seatId);
            else free.add(s.seatId);
        }
        return tree.isEmpty() ? free : tree;
    }

    @Transactional
    public void assign(String accountId, String name) {
        assign(accountId, name, null);
    }

    @Transactional
    public void assign(String accountId, String name, String mbti) {
        assign(accountId, name, mbti, null);
    }

    /** 出勤と移動で同じ規則を使う。満席の場合に別のオフィスへ振り替えない。 */
    private long chooseSeat(Account account, Seat desk, String fullError) {
        boolean komorebi = Account.KOMOREBI.equals(AccountService.officeOf(account));
        if (!komorebi && account.lineWorksSubject != null && account.accountId.equals(desk.reservedFor)) {
            return Seat.CROWN_SEAT;
        }
        List<Long> free = freeSeats(komorebi ? KOMOREBI_SEATS : seats.findAll());
        if (free.isEmpty()) throw new ApiException(409, fullError);
        return free.get(random.nextInt(free.size()));
    }

    /** 名前とMBTIを保存し、勤務場所の空席から1席を選ぶ。二重送信時は元の席を維持する。 */
    @Transactional
    public void assign(String accountId, String name, String mbti, String mbtiVariant) {
        Seat desk = lockSeats();
        Account account = accountService.saveNameAndMbti(accountId, name, mbti, mbtiVariant);
        if (seatings.existsById(accountId)) return;
        em.persist(new Seating(accountId, chooseSeat(account, desk, "E-03"), Instant.now()));
        log.info("席決め: id={}", accountId);
    }

    /** 勤務場所とプロフィールを一括で保存。移動先の確保に失敗したら全項目をロールバックする。 */
    @Transactional
    public void saveProfile(String id, String name, String issue, String effort, String costume, String avatar,
                            String mbti, String mbtiVariant, String avatarCode, String office) {
        if (office != null && !Account.HIMEJI.equals(office) && !Account.KOMOREBI.equals(office)) {
            throw new ApiException(400, "E-17");
        }
        Seat desk = lockSeats();
        Account account = accountService.saveProfile(id, name, issue, effort, costume, avatar, mbti, mbtiVariant, avatarCode);
        if (office == null || office.equals(AccountService.officeOf(account))) return;
        account.office = office;
        Seating current = seatings.findById(id).orElse(null);
        if (current == null || isKomorebiSeat(current) == Account.KOMOREBI.equals(office)) return;
        current.seatId = chooseSeat(account, desk, "E-18");
        current.seatedAt = Instant.now();
    }

    /** 帰社。着席情報を削除する。 */
    @Transactional
    public void leave(String accountId) {
        lockSeats();
        seatings.findById(accountId).ifPresent(seatings::delete);
        log.info("帰社: id={}", accountId);
    }

    /** 全員を強制帰社にする（午前0時の処理） */
    @Transactional
    public void resetAll() {
        lockSeats();
        seatings.deleteAllInBatch();
        log.info("全員を強制帰社にした");
    }

    /** 席の図の元になるデータ。viewer が座っている席は mine、他の人は taken、空席は free。 */
    public Map<String, Object> seatMap(String viewer) {
        return seatMap(viewer, false);
    }

    public Map<String, Object> seatMap(String viewer, boolean allOffices) {
        Map<Long, Seating> bySeat = new HashMap<>();
        for (Seating s : seatings.findAll()) {
            if (allOffices || !isKomorebiSeat(s)) bySeat.put(s.seatId, s);
        }
        Map<String, Account> acc = accounts.findAllById(bySeat.values().stream().map((s) -> s.accountId).toList())
                .stream().collect(Collectors.toMap((a) -> a.accountId, (a) -> a));
        List<Seat> all = new ArrayList<>(seats.findAll());
        String owner = all.stream().filter(s -> s.seatId == Seat.CROWN_SEAT)
                .findFirst().map(s -> s.reservedFor).orElse(null);
        if (allOffices) all.addAll(KOMOREBI_SEATS);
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
                seat.put("crowned", a != null && a.lineWorksSubject != null && a.accountId.equals(owner));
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
