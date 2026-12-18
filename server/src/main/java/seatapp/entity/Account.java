package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** アカウント。名前・課題・取り組みは、変更するまで保存され続ける。 */
@Entity
@Table(name = "accounts")
public class Account {
    public static final String DEFAULT_AVATAR = "nukumo";
    public static final String HIMEJI = "himeji";
    public static final String KOMOREBI = "komorebi";

    @Id
    @Column(name = "account_id", length = 20)
    public String accountId;

    @Column(name = "password_hash", length = 100, nullable = false)
    public String passwordHash;

    /** LINE WORKS 専用アカウントの識別子。既存の ID 登録者は null。 */
    @Column(name = "lineworks_subject", unique = true, updatable = false)
    public String lineWorksSubject;

    @Column(name = "is_admin", nullable = false)
    public boolean admin;

    @Column(length = 100)
    public String name = "";

    /** 勤務場所。列を追加する前のアカウントは null ＝ 姫路。 */
    @Column(length = 16)
    public String office = HIMEJI;

    /** 分身のMBTI（任意）。列を追加する前のアカウントの null も未設定として扱う。 */
    @Column(length = 4)
    public String mbti = "";

    /** 4文字のタイプに任意で付けるA・T。既存の行の null は未設定。 */
    @Column(name = "mbti_variant", length = 1)
    public String mbtiVariant = "";

    /** 現状の個人の課題（任意） */
    @Column(length = 200)
    public String issue = "";

    /** 課題解決にむけて取り組んでいること（任意） */
    @Column(length = 200)
    public String effort = "";

    /** 分身のコスチューム（none・suit・chef・ninja。AccountService.COSTUMES）。前からあるアカウントは null ＝ none */
    @Column(length = 20)
    public String costume = "none";

    /** 分身のキャラクター。既存の行は null のままでも「ぬくも」として表示する。 */
    @Column(length = 20)
    public String avatar = DEFAULT_AVATAR;

    @Column(name = "created_at", nullable = false)
    public Instant createdAt = Instant.now();

    /** 連続したログイン失敗の回数と、ロックが解ける時刻 */
    @Column(name = "failed_count", nullable = false)
    public int failedCount;

    @Column(name = "locked_until")
    public Instant lockedUntil;

    protected Account() { }

    public Account(String accountId, String passwordHash, boolean admin) {
        this.accountId = accountId;
        this.passwordHash = passwordHash;
        this.admin = admin;
    }
}
