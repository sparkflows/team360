package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Works out who is calling from the "Authorization: Bearer <token>" header, using server-side sessions
 * (SessionService), and which of their roles they're acting as. Cached on the request; User.lastActive is kept
 * current (at most every 10 min).
 */
@Component
@RequiredArgsConstructor
public class CurrentUserResolver {

    private static final String ATTR = CurrentUserResolver.class.getName() + ".live";
    private static final long TOUCH_EVERY_MS = 10 * 60 * 1000;

    private final SessionService sessions;
    private final UserRepository userRepository;

    public Optional<User> resolve(HttpServletRequest request) { return live(request).map(SessionService.Live::user); }

    @SuppressWarnings("unchecked")
    public Optional<SessionService.Live> live(HttpServletRequest request) {
        if (request == null) return Optional.empty();
        Object cached = request.getAttribute(ATTR);
        if (cached instanceof Optional<?> o) return (Optional<SessionService.Live>) o;
        Optional<SessionService.Live> live = sessions.live(token(request));
        live.ifPresent(l -> touch(l.user()));
        request.setAttribute(ATTR, live);
        return live;
    }

    /**
     * The role the caller is acting as: the session's choice if they still hold it, else their preferred role, else
     * their first role by name. Empty when they hold no active role.
     */
    public Optional<Role> activeRole(HttpServletRequest request) {
        return live(request).flatMap(l -> {
            List<Role> roles = RolePermissions.rolesOf(l.user());
            if (roles.isEmpty()) return Optional.empty();
            String chosen = l.session().getActiveRoleId();
            Optional<Role> r = roles.stream().filter(x -> x.getId().equals(chosen)).findFirst();
            if (r.isPresent()) return r;
            Role pick = roles.stream().filter(x -> x.getId().equals(l.user().getPreferredRoleId())).findFirst().orElse(roles.get(0));
            sessions.setActiveRole(l.session(), pick.getId());
            return Optional.of(pick);
        });
    }

    /** The bearer token on the request, or null. */
    public static String token(HttpServletRequest request) {
        String header = request == null ? null : request.getHeader("Authorization");
        if (header == null || !header.startsWith("Bearer ")) return null;
        String t = header.substring("Bearer ".length()).trim();
        return t.isEmpty() ? null : t;
    }

    /** Keeps User.lastActive current, writing at most once every 10 minutes per user. */
    private void touch(User u) {
        long now = System.currentTimeMillis();
        if (u.getLastActive() != null && now - u.getLastActive().getTime() < TOUCH_EVERY_MS) return;
        try {
            u.setLastActive(new java.util.Date(now));
            userRepository.save(u);
        } catch (RuntimeException e) {
            // Best effort: activity tracking must never fail the request.
        }
    }

    public static String displayName(User u) {
        String name = String.join(" ", Objects.toString(u.getFirstName(), ""), Objects.toString(u.getLastName(), "")).trim();
        return name.isEmpty() ? u.getEmail() : name;
    }
}
