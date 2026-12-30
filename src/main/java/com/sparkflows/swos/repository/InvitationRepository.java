package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Invitation;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface InvitationRepository extends JpaRepository<Invitation, String> {
    Optional<Invitation> findByTokenHash(String tokenHash);
    List<Invitation> findByEmailIgnoreCaseAndStatus(String email, String status);
}
