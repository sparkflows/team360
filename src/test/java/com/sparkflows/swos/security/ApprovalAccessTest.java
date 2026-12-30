package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Timesheets and leave are decided by the person's manager or an administrator, never by the person. */
class ApprovalAccessTest {

    private final CurrentUserResolver currentUser = mock(CurrentUserResolver.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AdminAccess admins = mock(AdminAccess.class);
    private final ApprovalAccess access = new ApprovalAccess(currentUser, users, admins);
    private final MockHttpServletRequest req = new MockHttpServletRequest();
    private final User ceo = user("ceo", null), lead = user("lead", "ceo"), otherLead = user("otherLead", "ceo"), member = user("member", "lead");

    private static User user(String id, String manager) {
        User u = new User();
        u.setId(id);
        u.setFirstName(id);
        u.setManager(manager);
        return u;
    }

    @BeforeEach
    void setUp() {
        List<User> all = List.of(ceo, lead, otherLead, member);
        when(users.findAll()).thenReturn(all);
        all.forEach(u -> when(users.findById(u.getId())).thenReturn(Optional.of(u)));
    }

    private List<String> approvedBy(User me) {
        when(currentUser.resolve(any())).thenReturn(Optional.of(me));
        List<String> out = users.findAll().stream().filter(access.approves(req)).map(User::getId).toList();
        assertEquals(!out.isEmpty(), access.approvesAnyone(req));
        for (User u : users.findAll()) {
            if (out.contains(u.getId())) assertSame(me, access.requireApprove(req, u.getId()));
            else assertEquals(403, assertThrows(ResponseStatusException.class, () -> access.requireApprove(req, u.getId())).getStatusCode().value());
        }
        return out;
    }

    @Test
    void directReportsOnly() {
        assertEquals(List.of("lead", "otherLead"), approvedBy(ceo));
        assertEquals(List.of("member"), approvedBy(lead));
        assertEquals(List.of(), approvedBy(otherLead));
        assertEquals(List.of(), approvedBy(member));
    }

    @Test
    void administratorAnyoneButThemselves() {
        when(admins.actingAsAdmin(any())).thenReturn(true);
        assertEquals(List.of("ceo", "otherLead", "member"), approvedBy(lead));
    }

    @Test
    void signedOut() {
        when(currentUser.resolve(any())).thenReturn(Optional.empty());
        assertFalse(access.canApprove(req, "member"));
        assertEquals(401, assertThrows(ResponseStatusException.class, () -> access.requireApprove(req, "member")).getStatusCode().value());
    }
}
