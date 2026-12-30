package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Team-lead actions (importing test cases into requirements + assigned work items). Allowed when acting as an
 * administrator, or when the active role has "Assign" on Work Items in Roles &amp; Permissions (e.g. Team Lead).
 * Always enforced: an administrator always exists (DataSeeder), so this can't dead-end.
 */
@Component
@RequiredArgsConstructor
public class LeadAccess {

    public static final String MODULE = "Work Items";

    private final CurrentUserResolver currentUser;
    private final AdminAccess adminAccess;

    public static boolean isLeadRole(Role r) {
        return RolePermissions.can(r, MODULE, "assign");
    }

    public boolean canLead(HttpServletRequest req) {
        if (currentUser.resolve(req).isEmpty()) return false;
        return adminAccess.actingAsAdmin(req) || currentUser.activeRole(req).map(LeadAccess::isLeadRole).orElse(false);
    }

    /** The caller, if they may act as a team lead: 401 when signed out, 403 otherwise. */
    public User requireLead(HttpServletRequest req, String what) {
        User me = currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        if (!canLead(req)) {
            boolean holds = RolePermissions.rolesOf(me).stream().anyMatch(r -> isLeadRole(r) || AdminAccess.isAdminRole(r));
            String acting = currentUser.activeRole(req).map(Role::getName).orElse("no role");
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, holds
                    ? "Switch to your team lead or administrator role to " + what + " (you're acting as " + acting + ")."
                    : "Only team leads and administrators can " + what + ".");
        }
        return me;
    }
}
