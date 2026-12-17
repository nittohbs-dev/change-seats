package seatapp.entity;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.UUID;

/** 一覧取得時に写真データやアカウント情報を読み出さないための射影。 */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record OfficeWorkItem(UUID id, long at, String kind, Long delta, String partnerAvatar,
                             String observation, String guidance, String caption, String instruction,
                             boolean photo) {}
