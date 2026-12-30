package com.sparkflows.swos.service;

import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertEquals;

/** A team's load on a project page: every project counts towards how booked it is, only this project towards its open work. */
class TeamLoadTest {

    private static final LocalDate MON = LocalDate.of(2026, 12, 28);

    private static CapacityService.Item item(String who, String project, String status, boolean late, boolean scheduled) {
        return new CapacityService.Item("i", "WI-1", "t", "Task", status, "P1", project, "P", "P", List.of(), who, who, null, 0, null,
                null, null, late, scheduled, List.of(0.0, 0.0), 0);
    }

    private static final CapacityService.Snapshot SNAP = new CapacityService.Snapshot(MON, MON, List.of(MON.minusWeeks(1), MON, MON.plusWeeks(1)), 1, 40, List.of(), List.of(),
            List.of(item("a", "p", "Blocked", true, true), item("a", "other", "To Do", true, true), item("b", "p", "To Do", false, false),
                    item("x", "p", "To Do", true, true), item(null, "p", "To Do", true, false)),
            List.of(new CapacityService.Load("a", List.of(0.0, 30.0, 10.0), List.of(), List.of(40.0, 32.0, 40.0)),
                    new CapacityService.Load("b", List.of(0.0, 5.25, 0.0), List.of(), List.of(40.0, 40.0, 40.0)),
                    new CapacityService.Load("x", List.of(0.0, 99.0, 99.0), List.of(), List.of(40.0, 40.0, 40.0))), List.of(), List.of());

    @Test
    void countsOnlyMembersAndFutureWeeks() {
        assertEquals(new TeamService.TeamLoad(2, 35.3, 72, 45.3, 152, 1, 2, 1, 1), TeamService.load(Set.of("a", "b"), SNAP, "p"));
    }

    @Test
    void nobodyInTheTeam() {
        assertEquals(new TeamService.TeamLoad(0, 0, 0, 0, 0, 0, 0, 0, 0), TeamService.load(Set.of(), SNAP, "p"));
    }
}
