package seatapp.repository;

import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import seatapp.entity.Seating;

public interface SeatingRepository extends JpaRepository<Seating, String> {
    Optional<Seating> findBySeatId(Long seatId);

    // 撮影と実況に使う座席・分身・服装だけを取得し、名前や社員IDを持ち出さない。
    interface Worker {
        Long getSeatId();
        String getAvatar();
        String getCostume();
    }

    @Query("""
            select s.seatId as seatId, coalesce(a.avatar, 'nukumo') as avatar, coalesce(a.costume, 'none') as costume
            from Seating s, Account a where s.accountId = a.accountId order by s.seatId
            """)
    List<Worker> workers();
}
