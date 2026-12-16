package seatapp.repository;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;
import seatapp.entity.InstagramPhoto;

public interface InstagramPhotoRepository extends JpaRepository<InstagramPhoto, UUID> {
    interface Assignment {
        UUID getPhotoId();
        String getAvatar();
        Long getSeatId();
    }

    Optional<Assignment> findBySlotAndExpiresAtGreaterThan(UUID slot, long now);

    Optional<InstagramPhoto> findBySlotAndPhotoIdAndExpiresAtGreaterThan(UUID slot, UUID photoId, long now);

    @Modifying
    @Transactional
    @Query("delete from InstagramPhoto p where p.expiresAt <= ?1")
    void deleteExpired(long now);
}
