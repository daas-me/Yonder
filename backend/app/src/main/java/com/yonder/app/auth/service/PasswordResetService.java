package com.yonder.app.auth.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.UUID;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.util.UriComponentsBuilder;

import com.yonder.app.auth.entity.PasswordResetTokenEntity;
import com.yonder.app.auth.entity.UserEntity;
import com.yonder.app.auth.repository.PasswordResetTokenRepository;
import com.yonder.app.auth.repository.UserRepository;

@Service
public class PasswordResetService {
    private static final Duration TOKEN_LIFETIME = Duration.ofMinutes(30);
    private static final Duration REQUEST_COOLDOWN = Duration.ofMinutes(1);
    private static final SecureRandom SECURE_RANDOM = new SecureRandom();

    private final PasswordResetTokenRepository resetTokens;
    private final UserRepository users;
    private final PasswordEncoder passwordEncoder;
    private final ApplicationEventPublisher eventPublisher;
    private final JdbcTemplate jdbc;
    private final String resetUrl;

    public PasswordResetService(
            PasswordResetTokenRepository resetTokens,
            UserRepository users,
            PasswordEncoder passwordEncoder,
            ApplicationEventPublisher eventPublisher,
            JdbcTemplate jdbc,
            @Value("${yonder.password-reset.url}") String resetUrl) {
        this.resetTokens = resetTokens;
        this.users = users;
        this.passwordEncoder = passwordEncoder;
        this.eventPublisher = eventPublisher;
        this.jdbc = jdbc;
        this.resetUrl = resetUrl;
    }

    @Transactional
    public void requestReset(String email) {
        UserEntity user = users.findByEmailIgnoreCase(email.trim())
                .orElse(null);
        if (user == null) {
            return;
        }

        Instant now = Instant.now();
        resetTokens.deleteByExpiresAtBefore(now);
        if (resetTokens.existsByUserIdAndCreatedAtAfter(user.getId(), now.minus(REQUEST_COOLDOWN))) {
            return;
        }

        resetTokens.deleteByUserId(user.getId());
        byte[] tokenBytes = new byte[32];
        SECURE_RANDOM.nextBytes(tokenBytes);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(tokenBytes);
        String tokenHash = hashToken(token);

        PasswordResetTokenEntity entity = new PasswordResetTokenEntity();
        entity.setId(UUID.randomUUID().toString());
        entity.setUserId(user.getId());
        entity.setTokenHash(tokenHash);
        entity.setCreatedAt(now);
        entity.setExpiresAt(now.plus(TOKEN_LIFETIME));
        resetTokens.save(entity);

        String link = UriComponentsBuilder.fromUriString(resetUrl)
                .queryParam("token", token)
                .build()
                .toUriString();
        eventPublisher.publishEvent(new PasswordResetRequestedEvent(
                user.getEmail(), link, "password-reset-" + tokenHash));
    }

    @Transactional
    public void confirmReset(String token, String newPassword) {
        Instant now = Instant.now();
        PasswordResetTokenEntity resetToken = resetTokens.findValidTokenForUpdate(hashToken(token), now)
                .orElseThrow(() -> new IllegalArgumentException("This password reset link is invalid or expired."));
        UserEntity user = users.findById(resetToken.getUserId())
                .orElseThrow(() -> new IllegalArgumentException("This password reset link is invalid or expired."));
        user.setPasswordHash(passwordEncoder.encode(newPassword));
        resetTokens.deleteByUserId(user.getId());
        jdbc.update("DELETE FROM yonder.spring_session WHERE principal_name = ?", user.getEmail());
    }

    static String hashToken(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException exception) {
            throw new IllegalStateException("SHA-256 is unavailable", exception);
        }
    }
}
