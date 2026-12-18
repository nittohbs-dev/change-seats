package seatapp.repository;

import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.UUID;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.OfficeWorkEntry;
import seatapp.entity.OfficeWorkItem;

public interface OfficeWorkRepository extends JpaRepository<OfficeWorkEntry, Long> {
    interface Actor {
        String getAccountId();
        String getAvatar();
        Instant getSeatedAt();
    }

    @Query("""
            select s.accountId as accountId, a.avatar as avatar, s.seatedAt as seatedAt
            from Seating s, Account a where a.accountId = s.accountId and s.seatId = ?1
            """)
    Optional<Actor> actor(long seatId);

    @Query("""
            select count(s) > 0 from Seating s, Account a, Seat d
            where s.seatId = ?1 and d.seatId = s.seatId and s.accountId = d.reservedFor
                and a.accountId = s.accountId and a.lineWorksSubject is not null
            """)
    boolean reportRecipientPresent(long seatId);

    Optional<OfficeWorkEntry> findFirstByKindStartingWithOrderBySequenceIdDesc(String prefix);

    interface Completion {
        Long getSeatId();
        String getAvatar();
        Instant getSeatedAt();
        long getCompleted();
    }

    // 席替え前の成果も本人の同じ分身に集約する。進捗や反応の通知は成果に含めない。
    @Query("""
            select s.seatId as seatId, e.avatar as avatar, s.seatedAt as seatedAt, count(e) as completed
            from OfficeWorkEntry e join Seating s on s.accountId = e.accountId
                join Account a on a.accountId = s.accountId
            where e.occurredAt >= ?1 and e.occurredAt < ?2
                and e.avatar = case when a.avatar in ?3 then a.avatar else ?4 end
                and e.kind in ('PHOTO', 'CODEX_DONE', 'PUBLISHED', 'MEASURED', 'PHOTO_REPORTED',
                    'REEL_PLANNED', 'REEL_SCRIPTED', 'REEL_CREATED', 'REEL_EDITED',
                    'REEL_PUBLISHED', 'REEL_ANALYZED', 'REEL_REPORTED')
            group by s.seatId, e.avatar, s.seatedAt order by s.seatId
            """)
    List<Completion> completions(long start, long end, Set<String> avatars, String defaultAvatar);

    @Query("""
            select new seatapp.entity.OfficeWorkItem(e.itemId, e.occurredAt, e.kind, e.delta, e.partnerAvatar,
                r.observation, r.guidance, r.caption, r.instruction,
                case when r.thumbnail is null then false else true end)
            from OfficeWorkEntry e left join OfficeWorkEntry r
                on r.itemId = coalesce(e.reportItemId, e.itemId) and r.publishedAt is not null and r.occurredAt >= ?3
            where e.accountId = ?1 and e.avatar = ?2 and e.occurredAt >= ?3
            order by e.occurredAt desc, e.sequenceId desc
            """)
    List<OfficeWorkItem> recent(String accountId, String avatar, long since, Pageable page);

    @Query("""
            select r.thumbnail from OfficeWorkEntry e join OfficeWorkEntry r on r.itemId = coalesce(e.reportItemId, e.itemId)
            where e.itemId = ?1 and e.accountId = ?2 and e.avatar = ?3 and e.occurredAt >= ?4
                and r.occurredAt >= ?4 and r.publishedAt is not null
            """)
    Optional<byte[]> photo(UUID itemId, String accountId, String avatar, long since);

    boolean existsByPublishedAt(long publishedAt);

    @Query("select e.thumbnail from OfficeWorkEntry e where e.kind = 'PUBLISHED' and e.publishedAt = ?1 and e.thumbnail is not null")
    Optional<byte[]> publishedThumbnail(long publishedAt);

    @Modifying
    @Query("delete from OfficeWorkEntry e where e.occurredAt < ?1")
    void deleteExpired(long cutoff);
}
