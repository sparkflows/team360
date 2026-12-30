package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.service.WorkItemMemberService;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;

import java.time.LocalDate;
import java.util.*;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Leads, managers and leadership see everyone's hours; employees only their own. */
class HoursAccessTest {

    private final ModuleAccess modules = mock(ModuleAccess.class);
    private final ApprovalAccess approvals = mock(ApprovalAccess.class);
    private final CurrentUserResolver currentUser = mock(CurrentUserResolver.class);
    private final WorkItemTimeEntryRepository time = mock(WorkItemTimeEntryRepository.class);
    private final HoursAccess access = new HoursAccess(modules, approvals, currentUser, time);
    private final MockHttpServletRequest req = new MockHttpServletRequest();
    private final HoursView mine = HoursView.only("me", () -> Map.of("w1", 3.0));

    private static WorkItem item(String id, Double estimate, Double logged) {
        WorkItem w = new WorkItem();
        w.setId(id);
        w.setEstimateHours(estimate);
        w.setLoggedHours(logged);
        return w;
    }

    private static ProjectActivity event(String type, String summary, Map<String, Object> details) {
        ProjectActivity a = new ProjectActivity();
        a.setType(type);
        a.setSummary(summary);
        a.setDetails(details);
        return a;
    }

    private static WorkItemTimeEntry entry(String item, double hours) {
        WorkItemTimeEntry e = new WorkItemTimeEntry();
        e.setWorkItemId(item);
        e.setHours(hours);
        return e;
    }

    @Test
    void whoSeesEveryonesHours() {
        assertFalse(access.seesAll(req));
        when(approvals.approvesAnyone(any())).thenReturn(true);   // a manager, whatever the role
        assertTrue(access.seesAll(req));
        when(approvals.approvesAnyone(any())).thenReturn(false);
        when(modules.can(any(), eq("view"), any(String[].class))).thenReturn(true);
        assertTrue(access.of(req).all());
    }

    @Test
    void employeesGetTheirOwnSum() {
        User me = new User();
        me.setId("me");
        when(currentUser.resolve(any())).thenReturn(Optional.of(me));
        when(time.findByUserIdOrderByDateDesc("me")).thenReturn(List.of(entry("w1", 1.5), entry("w1", 2), entry("w2", 1)));
        HoursView v = access.of(req);
        assertFalse(v.all());
        assertEquals(3.5, v.own("w1"));
        assertNull(v.own("w9"));
        assertTrue(v.shows("me"));
        assertFalse(v.shows("you"));
        assertFalse(v.shows(null));
    }

    @Test
    void itemsAreCopiedNeverChanged() {
        WorkItem w = item("w1", 10.0, 8.0), other = item("w2", 10.0, 8.0);
        assertEquals(3, mine.item(w).getLoggedHours());
        assertNull(mine.item(other).getLoggedHours());
        assertEquals(10, mine.item(other).getEstimateHours());
        assertEquals(8, w.getLoggedHours());
        assertSame(w, HoursView.everyone().item(w));
        assertEquals(2, HoursView.everyone().left(w));
        assertEquals(10, mine.left(w));   // 10 - 8 would tell the total
    }

    @Test
    void historyLosesTimeButNothingElse() {
        ProjectActivity time = event("WORK_ITEM_TIME_LOGGED", "Someone logged 8h on WI-1", Map.of("hours", 8)),
                status = event("WORK_ITEM_UPDATED", "Moved WI-1 to Done", Map.of("changes", Map.of("status", "x"))),
                only = event("WORK_ITEM_UPDATED", "Edited WI-1 (Logged hours)", Map.of("changes", Map.of("loggedHours", "x"))),
                both = event("WORK_ITEM_UPDATED", "Edited WI-1 (Status, Logged hours)", Map.of("changes", Map.of("status", "x", "loggedHours", "y"))),
                bare = event("PROJECT_UPDATED", "Edited", null);
        List<ProjectActivity> all = List.of(time, status, only, both, bare), out = mine.activity(all);
        assertEquals(List.of("Moved WI-1 to Done", "Edited WI-1 (Status)", "Edited"), out.stream().map(ProjectActivity::getSummary).toList());
        assertEquals(Map.of("status", "x"), out.get(1).getDetails().get("changes"));
        assertEquals("Edited WI-1 (Status, Logged hours)", both.getSummary());
        assertSame(all, HoursView.everyone().activity(all));
    }

    @Test
    void adviceCoversItemsListsAndBulkResults() {
        WorkItem w = item("w1", 10.0, 8.0);
        assertTrue(HoursAdvice.carriesHours(w));
        assertTrue(HoursAdvice.carriesHours(List.of(w)));
        assertTrue(HoursAdvice.carriesHours(Map.of("updated", 1, "items", List.of(w))));
        assertFalse(HoursAdvice.carriesHours(List.of()));
        assertFalse(HoursAdvice.carriesHours(Map.of("a", "b")));
        assertFalse(HoursAdvice.carriesHours(null));
        Map<?, ?> bulk = (Map<?, ?>) HoursAdvice.limit(Map.of("updated", 1, "items", List.of(w)), mine);
        assertEquals(3, ((WorkItem) ((List<?>) bulk.get("items")).get(0)).getLoggedHours());
        assertEquals(1, bulk.get("updated"));
    }

    @Test
    void membersKeepTheirNamesOnly() {
        var day = LocalDate.of(2026, 12, 1);
        var team = new WorkItemMemberService.Team("w1", "WI-1", true, false, 8, List.of(
                new WorkItemMemberService.Person("me", "Me", "Member", 3, day, null, null),
                new WorkItemMemberService.Person("you", "You", "Assignee", 5, day, null, null)));
        var seen = team.withHours(mine);
        assertEquals(3, seen.totalHours());
        assertEquals(3, seen.people().get(0).hours());
        assertEquals("You", seen.people().get(1).name());
        assertEquals(0, seen.people().get(1).hours());
        assertNull(seen.people().get(1).lastLogged());
        assertSame(team, team.withHours(HoursView.everyone()));
    }
}
