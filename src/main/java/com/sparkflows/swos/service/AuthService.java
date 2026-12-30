package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.SessionService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.Date;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Sign-in and passwords. Accounts come from administrators, invitations or Google sign-in; there is no public sign-up. Logins are the user's email (or a plain username such as "admin"). Five wrong
 * passwords for a login within 15 minutes lock it for 15 minutes. Changing a password ends the user's other sessions.
 */
@Service
@RequiredArgsConstructor
public class AuthService {

    public static final int MIN_PASSWORD = 8, MAX_PASSWORD = 200;
    public static final String DEFAULT_ADMIN_LOGIN = "admin", DEFAULT_ADMIN_PASSWORD = "admin";
    private static final int MAX_FAILURES = 5;
    private static final long WINDOW_MS = 15 * 60 * 1000;

    private final UserRepository userRepository;
    private final PasswordEncoder passwordEncoder;
    private final SessionService sessions;

    private record Failures(int count, long firstAt) {}
    private final Map<String, Failures> failures = new ConcurrentHashMap<>();

    public record LoginResult(String token, java.time.LocalDateTime expiresAt, User user, boolean defaultPassword) {}

    @Transactional
    public LoginResult login(String login, String rawPassword, boolean remember, String userAgent) {
        String key = login == null ? "" : login.strip().toLowerCase();
        if (key.isEmpty() || rawPassword == null || rawPassword.isEmpty()) bad("Enter your login and password");
        Failures f = failures.get(key);
        long now = System.currentTimeMillis();
        if (f != null && now - f.firstAt() > WINDOW_MS) { failures.remove(key); f = null; }
        if (f != null && f.count() >= MAX_FAILURES) {
            long mins = Math.max(1, (WINDOW_MS - (now - f.firstAt())) / 60000);
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "Too many failed attempts. Try again in " + mins + " min.");
        }
        User user = userRepository.findByEmail(login.strip()).orElse(null);
        if (user == null || user.getPasswordHash() == null || !passwordEncoder.matches(rawPassword, user.getPasswordHash())) {
            failures.merge(key, new Failures(1, now), (a, b) -> new Failures(a.count() + 1, a.firstAt()));
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Wrong login or password");
        }
        failures.remove(key);
        if ("Inactive".equalsIgnoreCase(user.getStatus()))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "This account is deactivated. Ask an administrator.");
        user.setLastActive(new Date());
        userRepository.save(user);
        SessionService.Issued s = sessions.create(user, remember, userAgent);
        return new LoginResult(s.token(), s.expiresAt(), user, isDefaultPassword(user));
    }

    public void logout(String token) { sessions.revoke(token); }

    /** Changes the caller's password (current one required) and signs out their other sessions. */
    @Transactional
    public int changePassword(User me, String current, String next, String keepToken) {
        if (me.getPasswordHash() == null) bad("You sign in with Google, so there's no password to change");
        if (current == null || !passwordEncoder.matches(current, me.getPasswordHash()))
            bad("Current password is wrong");
        checkPassword(next);
        if (passwordEncoder.matches(next, me.getPasswordHash())) bad("Choose a password different from the current one");
        me.setPasswordHash(passwordEncoder.encode(next));
        userRepository.save(me);
        return sessions.revokeAll(me.getId(), keepToken);
    }

    /** Admin-set password (new user or reset): signs the user out everywhere. */
    public void setPassword(User user, String next) {
        checkPassword(next);
        user.setPasswordHash(passwordEncoder.encode(next));
        if (user.getId() != null) sessions.revokeAll(user.getId(), null);
    }

    /** True while the seeded admin still uses the well-known default password. */
    public boolean isDefaultPassword(User u) {
        return u != null && DEFAULT_ADMIN_LOGIN.equals(u.getEmail()) && u.getPasswordHash() != null
                && passwordEncoder.matches(DEFAULT_ADMIN_PASSWORD, u.getPasswordHash());
    }

    public static void checkPassword(String p) {
        if (p == null || p.length() < MIN_PASSWORD) bad("Password must be at least " + MIN_PASSWORD + " characters");
        if (p.length() > MAX_PASSWORD) bad("Password is too long");
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
