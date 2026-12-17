package seatapp.repository;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import seatapp.entity.Account;

public interface AccountRepository extends JpaRepository<Account, String> {
    Optional<Account> findByLineWorksSubject(String lineWorksSubject);
}
