package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

/** Who gets the "timesheet not submitted" reminder. */
class TimesheetReminderTest {

    private static User user(boolean editTimesheets, boolean admin) {
        Role r = new Role();
        r.setName("r");
        r.setPermissions(new ArrayList<>(List.of(Map.of("module", "Timesheets", "view", true, "edit", editTimesheets),
                Map.of("module", "Administration", "edit", admin))));
        User u = new User();
        u.setRoles(new ArrayList<>(List.of(r)));
        return u;
    }

    @Test
    void byStatus() {
        for (String s : List.of("Draft", "Rejected")) assertTrue(TimesheetReminderService.due(user(true, false), s, 0, 40), s);
        for (String s : List.of("Submitted", "Approved")) assertFalse(TimesheetReminderService.due(user(true, false), s, 40, 40), s);
    }

    @Test
    void notWhenItCannotApply() {
        assertFalse(TimesheetReminderService.due(user(true, false), "Draft", 0, 0), "whole week off");
        assertFalse(TimesheetReminderService.due(user(false, false), "Draft", 0, 40), "can't submit timesheets");
        assertFalse(TimesheetReminderService.due(new User(), "Draft", 0, 40), "no role");
        User gone = user(true, false);
        gone.setStatus("Inactive");
        assertFalse(TimesheetReminderService.due(gone, "Draft", 0, 40), "deactivated");
    }

    @Test
    void administratorsOnlyWhenTheyLoggedTime() {
        assertFalse(TimesheetReminderService.due(user(true, true), "Draft", 0, 40));
        assertTrue(TimesheetReminderService.due(user(true, true), "Draft", 3, 40));
    }

    @Test
    void expectedCountsWhatIsInAndWhatIsDue() {
        assertTrue(TimesheetReminderService.expected(user(true, false), "Draft", 0, 40), "missing");
        assertTrue(TimesheetReminderService.expected(user(false, false), "Approved", 40, 40), "already in, whatever the role is now");
        assertFalse(TimesheetReminderService.expected(user(false, false), "Draft", 8, 40), "can't submit");
        assertFalse(TimesheetReminderService.expected(user(true, false), "Draft", 0, 0), "off all week");
    }
}
