package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;

/** アカウントごとの定時集計枠と直近の実測。投稿別のインサイトとは独立して保持する。 */
@Entity
@Table(name = "instagram_observations")
public class InstagramObservation {
    @Id
    @Column(length = 32)
    public String igUserId;
    @Version
    public Long version;
    public long slotAt;
    @Column(length = 32)
    public String mediaId;
    public Long likes;
    public Long likesMeasuredAt;
    public Long followers;
    public Long followersMeasuredAt;

    protected InstagramObservation() {}

    public InstagramObservation(String userId) { igUserId = userId; }
}
