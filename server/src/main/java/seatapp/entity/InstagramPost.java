package seatapp.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.util.UUID;

/** 自アプリの公開履歴。外部 API を呼ぶ前に依頼 ID を確保し、公開結果が不明でも再送しない。 */
@Entity
@Table(name = "instagram_posts")
public class InstagramPost {
    public enum Stage { CHECKING, WRITING, PREPARING, PUBLISHING, PUBLISHED, SKIPPED, UNKNOWN }

    @Id
    public UUID requestId;
    @Version
    public Long version;
    @Column(nullable = false, length = 32)
    public String igUserId;
    @Enumerated(EnumType.STRING)
    public Stage stage;
    @Column(unique = true, length = 32)
    public String mediaId;
    // 文字数は API 側で 2200 コードポイントに制限。H2 の UTF-16 でも絵文字を保存できる長さ。
    @Column(length = 4400)
    public String caption;
    @Column(length = 24)
    public String avatar;
    // 公開済み写真との比較用。元のJPEGは従来通り期限切れで削除する。
    @Column(length = 1024)
    public String photoGrid;
    public Long publishedAt;
    public Long measuredAt;
    public Long nextMeasureAt;
    // 原稿作成時は公開後の経過時間が近い投稿を比較する。7日集計後も初日の実測を残す。
    public Long dayOneMeasuredAt;
    public Long dayOneReach;
    public Long dayOneSaved;
    public Long dayOneLikes;
    public Long dayOneFollows;
    public Long reach;
    public Long saved;
    public Long shares;
    public Long likes;
    public Long comments;
    public Long follows;
    public Long profileVisits;
    public Long followersAtPublish;
    public Long followersNow;

    protected InstagramPost() { }

    public InstagramPost(UUID requestId, String igUserId) {
        this.requestId = requestId;
        this.igUserId = igUserId;
    }
}
