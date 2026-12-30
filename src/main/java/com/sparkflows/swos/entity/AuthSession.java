package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A signed-in session. Only a SHA-256 hash of the bearer token is stored, so the table can't be used to log in. */
@Entity
@Data
@Table(name = "auth_sessions", indexes = {
        @Index(name = "uk_session_token", columnList = "tokenHash", unique = true),
        @Index(name = "idx_session_user", columnList = "userId")})
public class AuthSession {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 64)
    private String tokenHash;

    @Column(nullable = false)
    private String userId;

    private LocalDateTime createdAt;
    private LocalDateTime lastUsedAt;
    private LocalDateTime expiresAt;
    /** Set on logout, password change or deactivation. */
    private LocalDateTime revokedAt;

    @Column(length = 200)
    private String userAgent;

    /** The role the user is acting as in this session (one of their roles). */
    private String activeRoleId;
}
