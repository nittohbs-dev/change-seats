package seatapp.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import seatapp.entity.InstagramObservation;

public interface InstagramObservationRepository extends JpaRepository<InstagramObservation, String> {}
