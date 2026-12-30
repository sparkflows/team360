package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * A configured AI provider connection (Anthropic / Claude). The API key is stored encrypted (SecretCipher) and never
 * returned by the API; only its last four characters are shown. The enabled default provider powers AI features.
 */
@Entity
@Data
@Table(name = "ai_providers")
public class AiProvider {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 80)
    private String name;

    /** Only "anthropic" is supported by the app's AI features. */
    @Column(nullable = false, length = 20)
    private String providerType;

    @Column(nullable = false, length = 80)
    private String model;

    /** AES-GCM ciphertext (base64, iv-prefixed). */
    @Column(nullable = false, length = 2000)
    private String apiKeyEncrypted;

    @Column(length = 8)
    private String apiKeyLast4;

    @Column(length = 300)
    private String baseUrl;

    private boolean enabled = true;
    private boolean isDefault;

    /** Untested | Connected | Failing */
    @Column(length = 12)
    private String testStatus;
    @Column(length = 500)
    private String testMessage;
    private LocalDateTime testedAt;

    private long requestCount;
    private long inputTokens;
    private long outputTokens;
    private LocalDateTime lastUsedAt;
    @Column(length = 500)
    private String lastError;
    private LocalDateTime lastErrorAt;

    private String createdByName;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
