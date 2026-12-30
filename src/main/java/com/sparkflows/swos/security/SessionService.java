package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.AuthSession;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.AuthSessionRepository;
import com.sparkflows.swos.repository.UserRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Optional;

/**
 * Server-side sessions behind opaque bearer tokens ("swos_" + 32 random bytes). The database keeps only the token's
 * SHA-256, so a leaked table can't be replayed. Sessions last 12 hours, or 30 days with "remember me", and end on
 * logout, password change, deactivation or deletion of the user.
 */
@Service
@RequiredArgsConstructor
public class SessionService {

    public static final Duration SHORT = Duration.ofHours(12), REMEMBER = Duration.ofDays(30);
    private static final Duration TOUCH_EVERY = Duration.ofMinutes(5);

    private final AuthSessionRepository sessions;
    private final UserRepository users;
    private final SecureRandom random = new SecureRandom();

    public record Issued(String token, LocalDateTime expiresAt) {}

    public Issued create(User user, boolean remember, String userAgent) {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = "swos_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        LocalDateTime now = LocalDateTime.now();
        AuthSession s = new AuthSession();
        s.setTokenHash(hash(token));
        s.setUserId(user.getId());
        s.setCreatedAt(now);
        s.setLastUsedAt(now);
        s.setExpiresAt(now.plus(remember ? REMEMBER : SHORT));
        s.setUserAgent(userAgent == null ? null : userAgent.substring(0, Math.min(200, userAgent.length())));
        sessions.save(s);
        if (random.nextInt(20) == 0) sessions.deleteByExpiresAtBefore(now.minusDays(1));   // occasional cleanup
        return new Issued(token, s.getExpiresAt());
    }

    public record Live(AuthSession session, User user) {}

    /** The active user behind a token, if the session is live and the account active. */
    public Optional<User> resolve(String token) { return live(token).map(Live::user); }

    /** The live session and its user, if any. */
    public Optional<Live> live(String token) {
        if (token == null || !token.startsWith("swos_") || token.length() > 100) return Optional.empty();
        Optional<AuthSession> found = sessions.findByTokenHash(hash(token));
        if (found.isEmpty()) return Optional.empty();
        AuthSession s = found.get();
        LocalDateTime now = LocalDateTime.now();
        if (s.getRevokedAt() != null || s.getExpiresAt() == null || s.getExpiresAt().isBefore(now)) return Optional.empty();
        Optional<User> user = users.findById(s.getUserId()).filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()));
        if (user.isPresent() && (s.getLastUsedAt() == null || s.getLastUsedAt().plus(TOUCH_EVERY).isBefore(now))) {
            s.setLastUsedAt(now);
            sessions.save(s);
        }
        return user.map(u -> new Live(s, u));
    }

    public void setActiveRole(AuthSession s, String roleId) {
        s.setActiveRoleId(roleId);
        sessions.save(s);
    }

    public void revoke(String token) {
        if (token == null) return;
        sessions.findByTokenHash(hash(token)).filter(s -> s.getRevokedAt() == null).ifPresent(s -> {
            s.setRevokedAt(LocalDateTime.now());
            sessions.save(s);
        });
    }

    /** Ends every session of a user, optionally keeping one (the caller's own, after a password change). */
    public int revokeAll(String userId, String exceptToken) {
        String keep = exceptToken == null ? null : hash(exceptToken);
        int n = 0;
        for (AuthSession s : sessions.findByUserIdAndRevokedAtIsNull(userId)) {
            if (s.getTokenHash().equals(keep)) continue;
            s.setRevokedAt(LocalDateTime.now());
            sessions.save(s);
            n++;
        }
        return n;
    }

    public static String hash(String token) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
