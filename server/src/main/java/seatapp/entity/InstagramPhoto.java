package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.util.UUID;

/** 当日の写真だけを短時間保持する。投稿履歴と違い、期限後は削除する。 */
@Entity
@Table(name = "instagram_photos")
public class InstagramPhoto {
    @Id
    public UUID slot;
    @Version
    public Long version;
    @Column(nullable = false, unique = true)
    public UUID photoId;
    @Column(nullable = false, length = 24)
    public String avatar;
    public Long seatId;
    public long expiresAt;
    @Column(nullable = false, length = 2 * 1024 * 1024)
    public byte[] jpeg;

    protected InstagramPhoto() { }

    public InstagramPhoto(UUID slot, String avatar, Long seatId, long expiresAt, byte[] jpeg) {
        this.slot = slot;
        this.photoId = UUID.randomUUID();
        this.avatar = avatar;
        this.seatId = seatId;
        this.expiresAt = expiresAt;
        this.jpeg = jpeg;
    }
}
