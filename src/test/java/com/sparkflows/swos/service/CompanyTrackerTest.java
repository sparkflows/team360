package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

class CompanyTrackerTest {

    private static final LocalDate MON = LocalDate.of(2026, 12, 14);

    private static RecurringJob job(int n, String unit, LocalDate last) {
        RecurringJob j = new RecurringJob();
        j.setEveryCount(n);
        j.setEveryUnit(unit);
        j.setStartsOn(MON);
        j.setLastRunOn(last);
        return j;
    }

    @Test
    void nextDueSkipsWeekends() {
        assertEquals(MON, RecurringJobService.nextDue(job(1, "day", null)));
        assertEquals(MON.plusDays(1), RecurringJobService.nextDue(job(1, "day", MON)));
        assertEquals(MON.plusDays(7), RecurringJobService.nextDue(job(1, "day", MON.plusDays(4))));   // Friday → Monday
        assertEquals(MON.plusDays(7), RecurringJobService.nextDue(job(2, "day", MON.plusDays(4))));   // Sunday → Monday
        assertEquals(MON.plusDays(14), RecurringJobService.nextDue(job(2, "week", MON)));
        assertEquals(LocalDate.of(2027, 1, 14), RecurringJobService.nextDue(job(1, "month", MON)));
    }

    @Test
    void unfinishedItemsCarryOver() {
        WorkItem w = new WorkItem();
        w.setPlanWeek(MON.minusWeeks(1));
        assertTrue(CompanyTrackerService.inWeek(w, MON, MON));
        assertTrue(CompanyTrackerService.inWeek(w, MON.minusWeeks(1), MON));
        assertFalse(CompanyTrackerService.inWeek(w, MON.minusWeeks(2), MON));
        assertFalse(CompanyTrackerService.inWeek(w, MON.plusWeeks(1), MON));
        w.setCompletedAt(MON.minusDays(3).atTime(10, 0));   // last week
        assertTrue(CompanyTrackerService.inWeek(w, MON.minusWeeks(1), MON));
        assertFalse(CompanyTrackerService.inWeek(w, MON, MON));
    }

    private static CompanyTrackerService.ProjectRow row(String health, LocalDate updated, LocalDate end, WorkItem... open) {
        Project p = new Project();
        p.setEndDate(end);
        ProjectTracking t = new ProjectTracking();
        t.setHealth(health);
        t.setUpdatedAt(updated == null ? null : updated.atStartOfDay());
        return CompanyTrackerService.row(p, t, List.of(open), MON);
    }

    @Test
    void healthWarnings() {
        WorkItem late = new WorkItem();
        late.setStatus("To Do");
        late.setDueDate(MON.minusDays(1));
        assertFalse(row("Green", MON, null).flagged());
        assertFalse(row(null, null, null).flagged());
        assertTrue(row("Green", MON, null, late).misleading());
        assertTrue(row(null, null, null, late).misleading());
        assertEquals(List.of("No update for 15 days"), row("Green", MON.minusDays(15), null).warnings());
        assertTrue(row("Green", MON, MON.minusDays(1)).misleading());
        assertTrue(row("Red", MON, null).flagged());
        assertFalse(row("Red", MON, null, late).misleading());
    }
}
