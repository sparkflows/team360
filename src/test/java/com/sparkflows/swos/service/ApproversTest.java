package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.PersonalLeave;
import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** Who is asked to approve leave (timesheets pick approvers the same way), and how the leave is described. */
class ApproversTest {

    private static User user(String id, String team, String... modules) {
        User u = new User();
        u.setId(id);
        u.setFirstName(id);
        u.setEmail(id + "@example.invalid");
        u.setTeam(team);
        Role r = new Role();
        r.setName("r-" + id);
        r.setPermissions(new ArrayList<>(List.of(modules).stream().map(m -> Map.<String, Object>of("module", m, "approve", true, "edit", true)).toList()));
        u.setRoles(new ArrayList<>(List.of(r)));
        return u;
    }

    private static List<String> told(User owner, User... others) {
        List<User> all = new ArrayList<>(List.of(others));
        all.add(owner);
        return NotificationService.approvers(owner, all).stream().map(User::getId).toList();
    }

    @Test
    void onlyTheManager() {
        User owner = user("owner", "Platform", "Leave");
        owner.setManager("MGR@example.invalid");
        assertEquals(List.of("mgr"), told(owner, user("mgr", "Ops"), user("mate", "Platform", "Leave"), user("admin", null, "Administration")));
    }

    @Test
    void administratorsWithoutAnActiveManager() {
        User owner = user("owner", "X"), gone = user("gone", null), admin = user("admin", null, "Administration"), other = user("x", "X", "Leave");
        assertEquals(List.of("admin"), told(owner, admin, other, gone));
        owner.setManager("gone");
        gone.setStatus("Inactive");
        assertEquals(List.of("admin"), told(owner, admin, other, gone));
    }

    @Test
    void description() {
        PersonalLeave l = new PersonalLeave();
        l.setType("vacation");
        l.setStartDate(LocalDate.of(2027, 1, 5));
        l.setEndDate(LocalDate.of(2027, 1, 9));
        assertEquals("Vacation, 5 Jan 2027 – 9 Jan 2027", NotificationService.describe(l));
        l.setType("late");
        l.setEndDate(l.getStartDate());
        l.setHours(2.0);
        assertEquals("Late arrival, 5 Jan 2027 (part day)", NotificationService.describe(l));
    }
}
