package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.AuthSession;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface AuthSessionRepository extends JpaRepository<AuthSession, String> {
    Optional<AuthSession> findByTokenHash(String tokenHash);
    List<AuthSession> findByUserIdAndRevokedAtIsNull(String userId);
    @Transactional
    void deleteByExpiresAtBefore(LocalDateTime cutoff);
}
