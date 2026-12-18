package seatapp.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Duration;
import java.time.Instant;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import seatapp.entity.Account;
import seatapp.repository.AccountRepository;

/** アカウントの登録・ログインの確認・プロフィールの保存 */
@Service
public class AccountService {
    private static final Logger log = LoggerFactory.getLogger(AccountService.class);

    private final AccountRepository accounts;
    private final PasswordEncoder encoder;
    private final int maxFailures;
    private final Duration lockTime;
    // 存在しないIDでも本物と同じ時間をかけて確認するための、使い道のないハッシュ（IDの有無を時間の差で知られないように）
    private final String dummyHash;
    // キャラクターコードを入れた人だけが選べる分身（ID → コード）。コードが空欄のものは誰も選べない
    private final Map<String, String> avatarCodes;

    public AccountService(AccountRepository accounts, PasswordEncoder encoder,
                          @Value("${app.lock.max-failures}") int maxFailures,
                          @Value("${app.lock.minutes}") long lockMinutes,
                          @Value("${app.avatars.marin-code:}") String marinCode) {
        this.accounts = accounts;
        this.encoder = encoder;
        this.maxFailures = maxFailures;
        this.lockTime = Duration.ofMinutes(lockMinutes);
        this.dummyHash = encoder.encode("dummy-password-not-used");
        this.avatarCodes = marinCode == null || marinCode.isBlank() ? Map.of() : Map.of("marin", marinCode.strip());
    }

    /** アカウントを作る（admin=true なら管理者）。IDの重複は E-02。パスワードは BCrypt でハッシュ化して保存する。 */
    @Transactional
    public Account register(String id, String password, boolean admin) {
        Validators.accountId(id);
        Validators.password(password);
        if (accounts.existsById(id)) throw new ApiException(409, "E-02");
        Account a = accounts.save(new Account(id, encoder.encode(password), admin));
        log.info("アカウントを登録した: id={} admin={}", id, admin);
        return a;
    }

    /** 本人の識別にはテナントとユーザーIDのみを使用。初回だけ氏名を設定し、再ログインでは編集結果を維持する。 */
    public Account lineWorksAccount(LineWorksClient.Member member) {
        String subject = member.tenantId() + ":" + member.userId();
        return accounts.findByLineWorksSubject(subject).orElseGet(() -> {
            // 通常の登録では使えない接頭辞。内部IDは既存の座席テーブルと同じ20文字以内にする。
            String id = "lw_" + UUID.randomUUID().toString().replace("-", "").substring(0, 17);
            Account account = new Account(id, "!", false);
            account.lineWorksSubject = subject;
            String name = member.name();
            account.name = name.substring(0, name.offsetByCodePoints(0,
                    Math.min(Validators.NAME_MAX, name.codePointCount(0, name.length()))));
            try {
                return accounts.saveAndFlush(account);
            } catch (DataIntegrityViolationException duplicate) {
                // 別端末からの同時初回ログインは、一意制約で先に作られた行を採用する。
                return accounts.findByLineWorksSubject(subject).orElseThrow(() -> duplicate);
            }
        });
    }

    /** ログインの確認。対象外のアカウントも存在しないIDと同じ E-01。 */
    @Transactional(noRollbackFor = ApiException.class)
    public Account authenticate(String id, String password) {
        Account a = id == null ? null : accounts.findById(id).orElse(null);
        if (a == null || a.lineWorksSubject != null) {
            encoder.matches(password == null ? "" : password, dummyHash);
            log.warn("ログイン失敗（IDなし）");
            throw new ApiException(401, "E-01");
        }
        Instant now = Instant.now();
        if (a.lockedUntil != null && a.lockedUntil.isAfter(now)) {
            log.warn("ログイン失敗（ロック中）: id={}", id);
            throw new ApiException(423, "E-09");
        }
        if (password == null || !encoder.matches(password, a.passwordHash)) {
            a.failedCount++;
            boolean locked = a.failedCount >= maxFailures;
            if (locked) {
                a.lockedUntil = now.plus(lockTime);
                a.failedCount = 0;
            }
            accounts.save(a);   // 失敗の回数は、エラーを返す場合でも保存する（noRollbackFor）
            log.warn("ログイン失敗: id={} ロックした={}", id, locked);
            throw new ApiException(locked ? 423 : 401, locked ? "E-09" : "E-01");
        }
        a.failedCount = 0;
        a.lockedUntil = null;
        accounts.save(a);
        log.info("ログイン成功: id={}", id);
        return a;
    }

    public Account get(String id) {
        return accounts.findById(id).orElseThrow(() -> new ApiException(401, "AUTH"));
    }

    /** 選べるコスチュームとキャラクター（画面の office-avatar.js と同じにする） */
    public static final Set<String> COSTUMES = Set.of("none", "suit", "chef", "ninja");
    public static final Set<String> AVATARS = Set.of(Account.DEFAULT_AVATAR, "komugi", "shizuku", "momone", "ren", "marin");
    /** マイページの一覧に出さず、キャラクターコードを入れた時だけ選べるキャラクター */
    public static final Set<String> SECRET_AVATARS = Set.of("marin");
    private static final Pattern MBTI = Pattern.compile("[EI][SN][TF][JP]", Pattern.CASE_INSENSITIVE);
    private static final Set<String> MBTI_VARIANTS = Set.of("A", "T");

    /** 保存されたコスチューム（前からあるアカウント・知らない値は none） */
    public static String costumeOf(Account a) {
        return a.costume != null && COSTUMES.contains(a.costume) ? a.costume : "none";
    }

    public static String avatarOf(Account a) {
        return a != null && a.avatar != null && AVATARS.contains(a.avatar) ? a.avatar : Account.DEFAULT_AVATAR;
    }

    public static String officeOf(Account a) {
        return Account.KOMOREBI.equals(a.office) ? Account.KOMOREBI : Account.HIMEJI;
    }

    public static String mbtiOf(Account a) {
        return a != null && a.mbti != null && MBTI.matcher(a.mbti).matches() ? a.mbti.toUpperCase(Locale.ROOT) : "";
    }

    public static String mbtiVariantOf(Account a) {
        if (mbtiOf(a).isEmpty() || a.mbtiVariant == null) return "";
        return MBTI_VARIANTS.contains(a.mbtiVariant) ? a.mbtiVariant : "";
    }

    /** 4文字とA・Tはそれぞれ未送信なら維持、空欄なら解除。4文字を解除したらA・Tも外す。 */
    private static void setNameAndMbti(Account a, String name, String mbti, String mbtiVariant) {
        a.name = Validators.required(name, Validators.NAME_MAX);
        if (mbti != null) {
            String type = mbti.strip();
            if (!type.isEmpty() && !MBTI.matcher(type).matches()) throw new ApiException(400, "E-14");
            a.mbti = type.toUpperCase(Locale.ROOT);
            if (type.isEmpty()) a.mbtiVariant = "";
        }
        if (mbtiVariant != null) {
            String variant = mbtiVariant.strip().toUpperCase(Locale.ROOT);
            if (!variant.isEmpty() && (mbtiOf(a).isEmpty() || !MBTI_VARIANTS.contains(variant))) {
                throw new ApiException(400, "E-15");
            }
            a.mbtiVariant = variant;
        }
    }

    /** 名前・課題・取り組みを保存する（変更するまで残る）。課題と取り組みは任意。 */
    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort) {
        return saveProfile(id, name, issue, effort, null);
    }

    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort, String costume) {
        return saveProfile(id, name, issue, effort, costume, null);
    }

    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort, String costume, String avatar) {
        return saveProfile(id, name, issue, effort, costume, avatar, null);
    }

    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort, String costume, String avatar, String mbti) {
        return saveProfile(id, name, issue, effort, costume, avatar, mbti, null);
    }

    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort, String costume, String avatar,
                               String mbti, String mbtiVariant) {
        return saveProfile(id, name, issue, effort, costume, avatar, mbti, mbtiVariant, null);
    }

    /**
     * コスチュームとキャラクターは独立して保存する。空欄・未指定の項目は以前の選択を維持する。
     * シークレットのキャラクターに替える時は、合うキャラクターコードが要る（E-16）。すでにそのキャラなら要らない。
     */
    @Transactional
    public Account saveProfile(String id, String name, String issue, String effort, String costume, String avatar,
                               String mbti, String mbtiVariant, String avatarCode) {
        Account a = get(id);
        setNameAndMbti(a, name, mbti, mbtiVariant);
        a.issue = Validators.optional(issue, Validators.LONG_MAX);
        a.effort = Validators.optional(effort, Validators.LONG_MAX);
        if (costume != null && !costume.isBlank()) {
            if (!COSTUMES.contains(costume.trim())) throw new ApiException(400, "E-12");
            a.costume = costume.trim();
        }
        if (avatar != null && !avatar.isBlank()) {
            String chosen = avatar.trim();
            if (!AVATARS.contains(chosen)) throw new ApiException(400, "E-13");
            if (SECRET_AVATARS.contains(chosen) && !chosen.equals(a.avatar) && !unlock(avatarCode).contains(chosen)) {
                throw new ApiException(400, "E-16");
            }
            a.avatar = chosen;
        }
        return accounts.save(a);
    }

    /** キャラクターコードに合う、シークレットのキャラクターの ID（合わなければ空） */
    public Set<String> unlock(String code) {
        String c = code == null ? "" : code.strip();
        Set<String> out = new TreeSet<>();
        if (c.isEmpty()) return out;
        byte[] given = c.getBytes(StandardCharsets.UTF_8);
        avatarCodes.forEach((avatar, secret) -> {
            if (MessageDigest.isEqual(secret.getBytes(StandardCharsets.UTF_8), given)) out.add(avatar);
        });
        return out;
    }

    /** 出勤だけの場合は保存済みの名前・MBTIを使う。従来の席決め画面からの入力にも対応する。 */
    @Transactional
    public Account saveNameAndMbti(String id, String name, String mbti, String mbtiVariant) {
        Account a = get(id);
        setNameAndMbti(a, name == null ? a.name : name, mbti, mbtiVariant);
        return accounts.save(a);
    }
}
