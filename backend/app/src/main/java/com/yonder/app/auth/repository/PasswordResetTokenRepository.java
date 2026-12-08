package com.yonder.app.auth.repository;

import java.time.Instant;
import java.util.Optional;

import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import com.yonder.app.auth.entity.PasswordResetTokenEntity;

import jakarta.persistence.LockModeType;

public interface PasswordResetTokenRepository extends JpaRepository<PasswordResetTokenEntity, String> {
    boolean existsByUserIdAndCreatedAtAfter(String userId, Instant createdAfter);

    void deleteByUserId(String userId);

    void deleteByExpiresAtBefore(Instant expiresBefore);

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select token from PasswordResetTokenEntity token
            where token.tokenHash = :tokenHash and token.expiresAt > :now
            """)
    Optional<PasswordResetTokenEntity> findValidTokenForUpdate(
            @Param("tokenHash") String tokenHash,
            @Param("now") Instant now);
}
