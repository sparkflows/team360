package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;

/**
 * Module permissions (create / edit / delete / assign …) of the role the caller is ACTING as.
 *
 * <ul>
 *   <li>Acting as an administrator: everything.</li>
 *   <li>No role at all: nothing (once an administrator exists; AuthFilter refuses their calls too). Admin → Overview
 *       flags them.</li>
 *   <li>Otherwise: the active role's permission matrix. Holding another role that could do it is not enough — the
 *       403 tells the user which role to switch to.</li>
 * </ul>
 */
@Component
@RequiredArgsConstructor
public class ModuleAccess {

    public static final List<String> ACTIONS = List.of("view", "create", "edit", "delete", "assign", "approve");

    private final CurrentUserResolver currentUser;
    private final AdminAccess adminAccess;

    /** May the caller do {@code action} in at least one of {@code modules}? */
    public boolean can(HttpServletRequest req, String action, String... modules) {
        if (currentUser.resolve(req).isEmpty()) return false;
        if (adminAccess.actingAsAdmin(req)) return true;
        Optional<Role> active = currentUser.activeRole(req);
        if (active.isEmpty()) return !adminAccess.enforced();
        return Arrays.stream(modules).anyMatch(m -> RolePermissions.can(active.get(), m, action));
    }

    /** The caller, if they may; 401 when signed out, 403 with a reason (and which role to switch to) otherwise. */
    public User require(HttpServletRequest req, String action, String... modules) {
        User me = currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        if (can(req, action, modules)) return me;
        String what = describe(action, modules);
        Optional<Role> other = RolePermissions.rolesOf(me).stream()
                .filter(r -> Arrays.stream(modules).anyMatch(m -> RolePermissions.can(r, m, action))).findFirst();
        String acting = currentUser.activeRole(req).map(Role::getName).orElse("no role");
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, other.isPresent()
                ? "Switch to your " + other.get().getName() + " role to " + what + " (you're acting as " + acting + ")."
                : "Your role (" + acting + ") can't " + what + ". Ask an administrator if you need to.");
    }

    /** Module → allowed actions for the caller's active role (drives which buttons the UI shows). */
    public Map<String, List<String>> actions(HttpServletRequest req) {
        Map<String, List<String>> out = new LinkedHashMap<>();
        for (String m : RolePermissions.MODULES) {
            List<String> allowed = ACTIONS.stream().filter(a -> can(req, a, m)).toList();
            if (!allowed.isEmpty()) out.put(m, allowed);
        }
        return out;
    }

    /** "delete requirements", "log time" … for error messages. */
    static String describe(String action, String... modules) {
        String m = String.join(" or ", Arrays.stream(modules).map(x -> x.toLowerCase(Locale.ROOT)).toList());
        return switch (action) {
            case "create" -> "add to " + m;
            case "edit" -> "change " + m;
            case "delete" -> "delete from " + m;
            case "assign" -> "assign " + m;
            case "approve" -> "approve " + m;
            case "view" -> "view " + modules[0].toLowerCase(Locale.ROOT);   // the owner; the others only borrow the data
            default -> action + " " + m;
        };
    }
}
