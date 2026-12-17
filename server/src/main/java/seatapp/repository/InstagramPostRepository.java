package seatapp.repository;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.InstagramPost;

public interface InstagramPostRepository extends JpaRepository<InstagramPost, UUID> {
    @Query("select p.photoGrid from InstagramPost p where p.igUserId = ?1 and p.publishedAt is not null and p.photoGrid is not null")
    List<String> publishedPhotoGrids(String igUserId);

    boolean existsByIgUserIdAndStageIn(String igUserId, List<InstagramPost.Stage> stages);
    Optional<InstagramPost> findFirstByIgUserIdAndPublishedAtLessThanEqualOrderByPublishedAtDesc(String igUserId, long at);
    List<InstagramPost> findTop50ByIgUserIdAndPublishedAtIsNotNullOrderByPublishedAtDesc(String igUserId);
    Optional<InstagramPost> findByIgUserIdAndMediaId(String igUserId, String mediaId);
    List<InstagramPost> findTop10ByIgUserIdAndNextMeasureAtLessThanEqualOrderByNextMeasureAt(String igUserId, long now);
}
