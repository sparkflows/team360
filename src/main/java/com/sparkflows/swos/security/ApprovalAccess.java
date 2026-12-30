package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.service.TimesheetService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.function.Predicate;

/**
 * Who may approve someone's timesheets and leave: the person's manager (User.manager), whatever role the manager is
 * acting as, and anyone acting as an administrator (for when the manager is away, or there is none). Nobody approves
 * their own. "Approve" on Timesheets or Leave in Roles &amp; Permissions plays no part.
 */
@Component
@RequiredArgsConstructor
public class ApprovalAccess {

    private final CurrentUserResolver currentUser;
    private final UserRepository userRepository;
    private final AdminAccess adminAccess;

    /** The people whose timesheets and leave the caller may decide. */
    public Predicate<User> approves(HttpServletRequest req) {
        User me = currentUser.resolve(req).orElse(null);
        if (me == null) return u -> false;
        boolean admin = adminAccess.actingAsAdmin(req);
        return u -> u != null && !me.getId().equals(u.getId()) && (admin || TimesheetService.isManagedBy(u, me));
    }

    /** Whether there is anyone whose timesheets and leave the caller may decide. */
    public boolean approvesAnyone(HttpServletRequest req) {
        return adminAccess.actingAsAdmin(req) || userRepository.findAll().stream().anyMatch(approves(req));
    }

    public boolean canApprove(HttpServletRequest req, String ownerId) {
        return userRepository.findById(ownerId == null ? "" : ownerId).map(u -> approves(req).test(u)).orElseGet(() -> adminAccess.actingAsAdmin(req));
    }

    /** The caller, if they may decide this person's timesheets and leave: 401 when signed out, 403 otherwise. */
    public User requireApprove(HttpServletRequest req, String ownerId) {
        User me = currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        if (me.getId().equals(ownerId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can't approve or reject your own timesheet or leave");
        if (!canApprove(req, ownerId)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, AdminAccess.isAdmin(me)
                ? "Switch to your administrator role to decide this (you're acting as " + currentUser.activeRole(req).map(Role::getName).orElse("no role") + ")."
                : "Only this person's manager or an administrator can decide this.");
        return me;
    }
}
