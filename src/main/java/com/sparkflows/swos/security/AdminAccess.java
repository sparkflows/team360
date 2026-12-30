package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;

/**
 * Who may change Administration settings. A role is an admin role when it's active and its permission row for the
 * "Administration" module allows create, edit or delete. Enforcement starts once at least one active user holds such
 * a role; until then every signed-in user keeps access, so nobody can be locked out of setting it up. Changes that
 * would remove the last administrator are refused.
 */
@Component
@RequiredArgsConstructor
public class AdminAccess {

    public static final String ADMIN_MODULE = "Administration";

    private final CurrentUserResolver currentUser;
    private final UserRepository userRepository;

    /** isAdmin: may change settings right now (acting in an admin role, or nobody is admin yet). holdsAdmin: has an admin role at all. */
    public record Status(boolean signedIn, boolean isAdmin, boolean holdsAdmin, boolean enforced, List<String> admins, String activeRole) {}

    public static boolean isAdminRole(Role r) {
        if (r == null || "Inactive".equalsIgnoreCase(r.getStatus()) || r.getPermissions() == null) return false;
        for (Map<String, Object> p : r.getPermissions()) {
            if (p != null && ADMIN_MODULE.equalsIgnoreCase(String.valueOf(p.get("module")))
                    && (truthy(p.get("create")) || truthy(p.get("edit")) || truthy(p.get("delete")))) return true;
        }
        return false;
    }

    public static boolean isAdmin(User u) {
        return u != null && !"Inactive".equalsIgnoreCase(u.getStatus()) && u.getRoles() != null && u.getRoles().stream().anyMatch(AdminAccess::isAdminRole);
    }

    public List<User> admins() { return userRepository.findAll().stream().filter(AdminAccess::isAdmin).toList(); }

    public boolean enforced() { return !admins().isEmpty(); }

    public Status status(HttpServletRequest req) {
        Optional<User> me = currentUser.resolve(req);
        List<User> admins = admins();
        Optional<Role> role = currentUser.activeRole(req);
        boolean acting = role.map(AdminAccess::isAdminRole).orElse(false);
        return new Status(me.isPresent(), me.isPresent() && (acting || admins.isEmpty()), me.map(AdminAccess::isAdmin).orElse(false),
                !admins.isEmpty(), admins.stream().map(CurrentUserResolver::displayName).sorted().toList(), role.map(Role::getName).orElse(null));
    }

    /** Acting as an administrator now (active role is an admin role), or nobody is admin yet. */
    public boolean actingAsAdmin(HttpServletRequest req) {
        return currentUser.resolve(req).isPresent() && (!enforced() || currentUser.activeRole(req).map(AdminAccess::isAdminRole).orElse(false));
    }

    /** The signed-in user, if they may change admin settings: 401 when signed out, 403 when not an administrator. */
    public User requireAdmin(HttpServletRequest req) {
        User me = currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to change administration settings"));
        if (enforced() && !currentUser.activeRole(req).map(AdminAccess::isAdminRole).orElse(false)) {
            if (isAdmin(me)) throw new ResponseStatusException(HttpStatus.FORBIDDEN,
                    "Switch to your administrator role to change this (you're acting as " + currentUser.activeRole(req).map(Role::getName).orElse("no role") + ").");
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Only administrators can change this. Ask "
                    + String.join(", ", admins().stream().map(CurrentUserResolver::displayName).limit(3).toList()) + " for access.");
        }
        return me;
    }

    /** Refuses a change if, after it, no active administrator would remain (only while enforcement is on). */
    public void assertAdminRemains(java.util.function.Predicate<User> isAdminAfter) {
        List<User> before = admins();
        if (before.isEmpty()) return;
        boolean any = userRepository.findAll().stream().anyMatch(isAdminAfter);
        if (!any) throw new ResponseStatusException(HttpStatus.BAD_REQUEST,
                "At least one active administrator is required. Give another user an admin role first.");
    }

    private static boolean truthy(Object o) { return Boolean.TRUE.equals(o) || "true".equals(String.valueOf(o)); }
}
