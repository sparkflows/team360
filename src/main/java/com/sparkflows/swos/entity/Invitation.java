package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDateTime;
import java.util.List;

/**
 * An invitation to create a user account. The link carries an opaque token; only its SHA-256 is stored. Accepting
 * it creates the user (with the profile and roles chosen here) and signs them in.
 */
@Entity
@Data
@Table(name = "invitations", indexes = {
        @Index(name = "uk_invitation_token", columnList = "tokenHash", unique = true),
        @Index(name = "idx_invitation_email", columnList = "email")})
public class Invitation {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 64)
    private String tokenHash;

    @Column(nullable = false)
    private String email;
    private String firstName;
    private String lastName;
    private String team;
    private String department;
    private String region;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<String> roleIds;

    /** Employees-directory record this came from, if any. */
    private String engineerId;

    /** Pending | Accepted | Revoked (Expired is derived from expiresAt). */
    @Column(length = 12)
    private String status;

    private LocalDateTime expiresAt;
    private String invitedById;
    private String invitedByName;
    private LocalDateTime createdAt;
    private LocalDateTime acceptedAt;
    private String acceptedUserId;
}
