package seatapp.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** 写真とリールの担当が同じ時間帯に計測してもフォロワー数は一枠に集約する。 */
@Entity
@Table(name = "office_tv_followers")
public class OfficeTvFollowers {
    @Id
    public long periodStart;
    public long measuredAt;
    public long followers;

    protected OfficeTvFollowers() {}

    public OfficeTvFollowers(long periodStart, long measuredAt, long followers) {
        this.periodStart = periodStart;
        this.measuredAt = measuredAt;
        this.followers = followers;
    }
}
