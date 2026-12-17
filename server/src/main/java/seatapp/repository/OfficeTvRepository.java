package seatapp.repository;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.OfficeTvEntry;
import seatapp.entity.OfficeTvSummary;

public interface OfficeTvRepository extends JpaRepository<OfficeTvEntry, String> {
    List<OfficeTvEntry> findByKind(String kind);

    @Query("""
        select new seatapp.entity.OfficeTvSummary(e.kind, e.publishedAt, e.measuredAt, e.title, e.views,
          e.reach, e.likes, e.comments, e.saved, e.shares, e.series, e.avgWatchMs, e.durationMs, e.skipRateBps,
          case when e.thumbnail is null then false else true end)
        from OfficeTvEntry e where e.measuredAt >= ?1 order by e.publishedAt desc, e.kind asc
        """)
    List<OfficeTvSummary> summaries(long since);

    @Query("select e.thumbnail from OfficeTvEntry e where e.id = ?1 and e.measuredAt >= ?2")
    Optional<byte[]> thumbnail(String id, long since);

    @Modifying
    @Query("delete from OfficeTvEntry e where e.measuredAt < ?1")
    void deleteExpired(long since);
}
