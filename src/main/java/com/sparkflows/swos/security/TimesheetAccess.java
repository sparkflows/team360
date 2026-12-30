package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.function.Predicate;

/**
 * Whose timesheets the caller may see. Administrators: everyone's. Managers: those of the people who report to them
 * ({@link ApprovalAccess}). Team leads (Assign on Work Items, see
 * {@link LeadAccess}): also those of people with the same team on their user record. Everyone: their own.
 * Seeing a timesheet doesn't allow approving it.
 */
@Component
@RequiredArgsConstructor
public class TimesheetAccess {

    private final CurrentUserResolver currentUser;
    private final ApprovalAccess approvals;
    private final LeadAccess leadAccess;

    public Predicate<User> visibleTo(HttpServletRequest req) {
        User me = currentUser.resolve(req).orElse(null);
        if (me == null) return u -> false;
        Predicate<User> approves = approvals.approves(req);
        String team = leadAccess.canLead(req) ? team(me) : "";
        return u -> me.getId().equals(u.getId()) || approves.test(u) || (!team.isEmpty() && team.equalsIgnoreCase(team(u)));
    }

    /** Whether the caller may see anyone's besides their own (shows the team tabs). */
    public boolean seesOthers(HttpServletRequest req) {
        return currentUser.resolve(req).map(me -> approvals.approvesAnyone(req) || (leadAccess.canLead(req) && !team(me).isEmpty())).orElse(false);
    }

    private static String team(User u) { return u.getTeam() == null ? "" : u.getTeam().strip(); }
}
