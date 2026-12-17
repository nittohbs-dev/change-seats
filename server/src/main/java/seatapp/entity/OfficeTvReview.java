package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** テレビに表示する最新の分析と直近の週次会議の2行だけを保つ。 */
@Entity
@Table(name = "office_tv_reviews")
public class OfficeTvReview {
    @Id @Column(length = 8)
    public String slot;
    public long measuredAt;
    // 元のリクエストや自由記述を保存せず、検証済みの数値と選択肢から再構成する。
    @Column(length = 1024, nullable = false)
    public String strategy;

    protected OfficeTvReview() {}

    public OfficeTvReview(String slot, long measuredAt, String strategy) {
        this.slot = slot;
        this.measuredAt = measuredAt;
        this.strategy = strategy;
    }
}
