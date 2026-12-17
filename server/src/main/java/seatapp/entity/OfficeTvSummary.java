package seatapp.entity;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;

/** テレビの一覧では縮小画像のバイト列を読み出さない。 */
public record OfficeTvSummary(String kind, long publishedAt, long measuredAt, String title,
                              Long views, Long reach, Long likes, Long comments, Long saved, Long shares,
                              @JsonIgnore boolean hasThumbnail) {
    @JsonProperty("thumbnailUrl")
    public String thumbnailUrl() {
        return hasThumbnail ? "/api/office/tv/" + kind + "/" + publishedAt + ".jpg" : null;
    }
}
