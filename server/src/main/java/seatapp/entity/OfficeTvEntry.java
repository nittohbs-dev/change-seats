package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;

/** 公開済みのリールまたは写真の最新の集計。Meta のメディアID・コメント本文・個人情報は持たない。 */
@Entity
@Table(name = "office_tv_entries")
public class OfficeTvEntry {
    @Id @Column(length = 25)
    public String id;
    @Column(length = 5, nullable = false)
    public String kind;
    public long publishedAt;
    public long measuredAt;
    @Column(length = 160, nullable = false)
    public String title;
    public Long views;
    public Long reach;
    public Long likes;
    public Long comments;
    public Long saved;
    public Long shares;
    @Column(length = 4)
    public String series;
    public Integer avgWatchMs;
    public Integer durationMs;
    public Integer skipRateBps;
    @Column(length = 100 * 1024)
    public byte[] thumbnail;
}
