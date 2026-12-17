package seatapp.repository;

import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.OfficeTvFollowers;

public interface OfficeTvFollowersRepository extends JpaRepository<OfficeTvFollowers, Long> {
    List<OfficeTvFollowers> findByMeasuredAtGreaterThanEqualOrderByMeasuredAtDesc(long since);

    @Modifying
    @Query("delete from OfficeTvFollowers f where f.measuredAt < ?1")
    void deleteExpired(long since);
}
