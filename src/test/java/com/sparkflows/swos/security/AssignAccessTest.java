package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.repository.UserRepository;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Leads reassign work only within their team; people who run projects reassign anyone's. */
class AssignAccessTest {

    private final ModuleAccess modules = mock(ModuleAccess.class);
    private final TimesheetAccess team = mock(TimesheetAccess.class);
    private final UserRepository users = mock(UserRepository.class);
    private final AssignAccess access = new AssignAccess(modules, team, users);
    private final MockHttpServletRequest req = new MockHttpServletRequest();

    @BeforeEach
    void setUp() {
        List<User> all = List.of(user("mine1"), user("mine2"), user("other"));
        when(users.findAll()).thenReturn(all);
        all.forEach(u -> when(users.findById(u.getId())).thenReturn(Optional.of(u)));
        Predicate<User> mine = u -> u.getId().startsWith("mine");
        when(team.visibleTo(any())).thenReturn(mine);
    }

    private static User user(String id) {
        User u = new User();
        u.setId(id);
        u.setFirstName(id);
        return u;
    }

    private static WorkItem of(String assignee) {
        WorkItem w = new WorkItem();
        w.setCode("WI-1");
        w.setAssigneeId(assignee);
        w.setAssigneeName(assignee);
        return w;
    }

    private void allowed(String from, String to) { assertDoesNotThrow(() -> access.requireReassign(req, List.of(of(from)), to)); }

    private void refused(String from, String to) {
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> access.requireReassign(req, List.of(of(from)), to)).getStatusCode().value());
    }

    @Test
    void leadsStayWithinTheirTeam() {
        allowed("mine1", "mine2");
        allowed("mine1", null);
        allowed(null, "mine1");
        allowed("other", "other");   // nothing changes
        allowed("deleted", "mine1");
        refused("other", "mine1");
        refused("other", null);
        refused("other", " ");
        refused("mine1", "other");
        refused(null, "other");
        assertEquals(List.of("mine1", "mine2"), access.people(req));
    }

    @Test
    void oneForeignItemStopsTheBatch() {
        assertThrows(ResponseStatusException.class, () -> access.requireReassign(req, List.of(of("mine1"), of("other")), "mine2"));
    }

    @Test
    void whoeverRunsProjectsReassignsAnyone() {
        when(modules.can(any(), eq("edit"), eq("Projects"))).thenReturn(true);
        allowed("other", "mine1");
        allowed("mine1", "other");
        assertNull(access.people(req));
    }
}
