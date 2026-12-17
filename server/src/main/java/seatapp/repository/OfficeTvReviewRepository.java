package seatapp.repository;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import seatapp.entity.OfficeTvReview;

public interface OfficeTvReviewRepository extends JpaRepository<OfficeTvReview, String> {
    List<OfficeTvReview> findByMeasuredAtGreaterThanEqual(long since);
    void deleteByMeasuredAtLessThan(long since);
}
