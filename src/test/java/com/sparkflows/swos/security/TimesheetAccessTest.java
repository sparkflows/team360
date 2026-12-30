package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.util.Optional;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Own timesheets always; the team's for its lead; the reports' for their manager; everyone's for administrators. */
class TimesheetAccessTest {

    private final CurrentUserResolver currentUser = mock(CurrentUserResolver.class);
    private final ApprovalAccess approvals = mock(ApprovalAccess.class);
    private final LeadAccess leads = mock(LeadAccess.class);
    private final TimesheetAccess access = new TimesheetAccess(currentUser, approvals, leads);
    private final MockHttpServletRequest req = new MockHttpServletRequest();

    @org.junit.jupiter.api.BeforeEach
    void approvesNobody() { when(approvals.approves(any())).thenReturn(u -> false); }

    private static User user(String id, String team) {
        User u = new User();
        u.setId(id);
        u.setTeam(team);
        return u;
    }

    private void check(String myTeam, boolean teammate, boolean otherTeam, boolean noTeam) {
        when(currentUser.resolve(any())).thenReturn(Optional.of(user("me", myTeam)));
        Predicate<User> p = access.visibleTo(req);
        assertTrue(p.test(user("me", myTeam)));
        assertEquals(teammate, p.test(user("a", "platform ")));
        assertEquals(otherTeam, p.test(user("b", "QA")));
        assertEquals(noTeam, p.test(user("c", null)));
        assertEquals(teammate, access.seesOthers(req));
    }

    @Test
    void ordinaryPerson() { check("Platform", false, false, false); }

    @Test
    void teamLead() {
        when(leads.canLead(any())).thenReturn(true);
        check("Platform", true, false, false);
        check(null, false, false, false);   // a lead without a team doesn't lead everyone else without one
        check(" ", false, false, false);
    }

    @Test
    void administrator() {
        when(approvals.approves(any())).thenReturn(u -> true);
        when(approvals.approvesAnyone(any())).thenReturn(true);
        check(null, true, true, true);
    }

    @Test
    void managerSeesReportsInAnyTeam() {
        when(currentUser.resolve(any())).thenReturn(Optional.of(user("me", null)));
        when(approvals.approves(any())).thenReturn(u -> u.getId().equals("b"));
        when(approvals.approvesAnyone(any())).thenReturn(true);
        assertTrue(access.visibleTo(req).test(user("b", "QA")));
        assertFalse(access.visibleTo(req).test(user("a", "QA")));
        assertTrue(access.seesOthers(req));
    }

    @Test
    void signedOut() {
        when(currentUser.resolve(any())).thenReturn(Optional.empty());
        assertFalse(access.visibleTo(req).test(user("a", "Platform")));
        assertFalse(access.seesOthers(req));
    }
}
