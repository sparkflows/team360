package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Collections;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** When the weekly summary is due, who gets it and what it says. */
class CompanySummaryTest {

    private static final LocalDate MON = LocalDate.of(2026, 12, 28);
    private static final String CRON = "0 0 8 * * MON";

    @Test
    void dueForADayAfterTheTime() {
        LocalDateTime at = MON.atTime(8, 0);
        assertNull(CompanySummaryService.lastDue(CRON, at.minusMinutes(1)));
        assertEquals(at, CompanySummaryService.lastDue(CRON, at));
        assertEquals(at, CompanySummaryService.lastDue(CRON, at.plusHours(23)));
        assertNull(CompanySummaryService.lastDue(CRON, at.plusHours(25)));
        assertEquals(at.plusHours(2), CompanySummaryService.lastDue("0 0 * * * *", at.plusHours(2).plusMinutes(5)));
    }

    private static User user(boolean view, boolean approve) {
        Role r = new Role();
        r.setName("R");
        r.setStatus("Active");
        r.setPermissions(List.of(Map.of("module", "Company Tracker", "view", view, "approve", approve)));
        User u = new User();
        u.setEmail("a@example.invalid");
        u.setRoles(List.of(r));
        return u;
    }

    @Test
    void recipients() {
        assertTrue(CompanySummaryService.receives(user(true, true)));
        assertFalse(CompanySummaryService.receives(user(true, false)));
        assertFalse(CompanySummaryService.receives(user(false, true)));
        User off = user(true, true);
        off.setEmailOptOut(true);
        assertFalse(CompanySummaryService.receives(off));
    }

    private static CompanyTrackerService.Item item(String title) {
        return new CompanyTrackerService.Item("1", "WI-1", title, "To Do", "P2", null, null, List.of(), "P", "Proj", null, null, MON.minusDays(3), null, null, 0);
    }
    private static CompanyTrackerService.Overview overview(List<CompanyTrackerService.Item> late, int projects) {
        return new CompanyTrackerService.Overview(MON, MON, late, List.of(), List.of(), 0, List.of(), List.of(), projects, List.of(), 0, List.of());
    }

    @Test
    void content() {
        var o = overview(Collections.nCopies(12, item("Fix\r\n<b>it</b>")), 1);
        assertEquals("Company summary, week of 28 Dec: 12 late", CompanySummaryService.subject(o));
        String html = CompanySummaryService.html(o, "https://app.example.invalid"), text = CompanySummaryService.text(o, "https://app.example.invalid");
        assertTrue(html.contains("Fix &lt;b&gt;it&lt;/b&gt;") && !html.contains("<b>") && html.contains("And 2 more.") && html.contains("/company/overview"));
        assertTrue(text.contains("- Fix <b>it</b>\n  Nobody · due 25 Dec · Proj") && !text.contains("Blocked ("));
        assertTrue(CompanySummaryService.subject(overview(List.of(), 1)).endsWith("nothing needs attention"));
        assertTrue(CompanySummaryService.isEmpty(overview(List.of(), 0)) && !CompanySummaryService.isEmpty(overview(List.of(), 1)));
    }
}
