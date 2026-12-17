package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.Table;
import java.util.UUID;

/** 署名済みのInstagram業務通知を分身ごとに記録。席替え後も本人と分身の組み合わせで引く。 */
@Entity
@Table(name = "office_work_entries", indexes = {
        @Index(name = "office_work_owner", columnList = "account_id,avatar,occurred_at"),
        @Index(name = "office_work_expiry", columnList = "occurred_at")
})
public class OfficeWorkEntry {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    public Long sequenceId;
    @Column(nullable = false, unique = true)
    public UUID itemId = UUID.randomUUID();
    @Column(name = "account_id", length = 20, nullable = false)
    public String accountId;
    @Column(length = 20, nullable = false)
    public String avatar;
    @Column(name = "occurred_at", nullable = false)
    public long occurredAt;
    @Column(length = 24, nullable = false)
    public String kind;
    public Long delta;
    @Column(length = 20)
    public String partnerAvatar;

    // 1台の投稿PCが同じ公開結果を再送しても保存は1回だけ。未公開原稿は保存しない。
    @Column(unique = true)
    public Long publishedAt;
    // 撮影・執筆担当の履歴は公開担当が持つ成果物を参照し、本文や画像は複製しない。
    public UUID reportItemId;
    @Column(length = 1200)
    public String observation;
    @Column(length = 2000)
    public String guidance;
    @Column(length = 1200)
    public String caption;
    @Column(length = 4000)
    public String instruction;
    @Column(length = 128 * 1024)
    public byte[] thumbnail;

    protected OfficeWorkEntry() {}

    public OfficeWorkEntry(String accountId, String avatar, long occurredAt, String kind, Long delta, String partnerAvatar) {
        this.accountId = accountId;
        this.avatar = avatar;
        this.occurredAt = occurredAt;
        this.kind = kind;
        this.delta = delta;
        this.partnerAvatar = partnerAvatar;
    }
}
