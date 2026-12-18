package seatapp.repository;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.Seating;

public interface SeatingRepository extends JpaRepository<Seating, String> {
    Optional<Seating> findBySeatId(Long seatId);

    // 写真の担当は両オフィスの一般席。報告先の専用席や名前・社員IDは撮影PCに渡さない。
    interface Worker {
        Long getSeatId();
        String getAvatar();
        String getCostume();
    }

    @Query("""
            select s.seatId as seatId, coalesce(a.avatar, 'nukumo') as avatar, coalesce(a.costume, 'none') as costume
            from Seating s, Account a where s.accountId = a.accountId
                and (s.seatId between 1 and 24 or s.seatId between 101 and 124)
            order by s.seatId
            """)
    List<Worker> workers();
}
