package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Timesheet;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.TimesheetRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.RolePermissions;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;

/**
 * Reminds people whose timesheet for last week isn't submitted (never sent, recalled, rejected or reopened). Same rule as
 * the dashboard's "not submitted" count: whole weeks off are skipped. When it runs: swos.timesheets.reminder-cron.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class TimesheetReminderService {

    private final UserRepository users;
    private final TimesheetRepository timesheets;
    private final WorkItemTimeEntryRepository time;
    private final DaysOffService daysOff;
    private final NotificationService notifications;

    @Scheduled(cron = "${swos.timesheets.reminder-cron:0 0 9 * * MON,WED}")
    @Transactional
    public void remindLastWeek() {
        LocalDate week = TimesheetLock.weekStart(LocalDate.now()).minusWeeks(1), end = week.plusDays(6);
        Map<String, Timesheet> sheets = new HashMap<>();
        timesheets.findByWeekStart(week).forEach(t -> sheets.put(t.getUserId(), t));
        Map<String, Double> logged = new HashMap<>();
        for (WorkItemTimeEntry e : time.findByDateBetween(week, end)) {
            if (e.getUserId() != null) logged.merge(e.getUserId(), e.getHours() == null ? 0 : e.getHours(), Double::sum);
        }
        DaysOffService.Days off = daysOff.between(week, end);
        int sent = 0;
        for (User u : users.findAll()) {
            Timesheet t = sheets.get(u.getId());
            double hours = logged.getOrDefault(u.getId(), 0.0), standard = off.weekHours(u.getId(), u.getRegion(), week);
            if (!due(u, t == null ? "Draft" : t.getStatus(), hours, standard)) continue;
            notifications.timesheetMissing(u, week, (t != null && "Rejected".equals(t.getStatus()) ? "Rejected, needs submitting again · " : "")
                    + (hours > 0 ? TimesheetService.hrs(hours) + " of " + TimesheetService.hrs(standard) + " logged" : "No time logged yet"));
            sent++;
        }
        log.info("Timesheet reminders for the week of {}: {}", week, sent);
    }

    /** Counts towards "x of y timesheets are in": it's in, or it's still due from someone who can submit it. */
    static boolean expected(User u, String status, double hours, double standard) {
        return "Submitted".equals(status) || "Approved".equals(status) || due(u, status, hours, standard);
    }

    /** Administrator-only accounts are left alone unless they logged time that week. */
    static boolean due(User u, String status, double hours, double standard) {
        if ("Inactive".equalsIgnoreCase(u.getStatus()) || "Submitted".equals(status) || "Approved".equals(status) || standard <= 0) return false;
        return RolePermissions.rolesOf(u).stream().anyMatch(r -> RolePermissions.can(r, RolePermissions.TIMESHEETS, "edit")
                && RolePermissions.can(r, RolePermissions.TIMESHEETS, "view") && (hours > 0 || !AdminAccess.isAdminRole(r)));
    }
}
