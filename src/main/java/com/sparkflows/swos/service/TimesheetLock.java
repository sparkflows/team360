package com.sparkflows.swos.service;

import com.sparkflows.swos.repository.TimesheetRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.TemporalAdjusters;
import java.util.Locale;

/** Refuses changes to someone's time in a week whose timesheet is Submitted or Approved. */
@Component
@RequiredArgsConstructor
public class TimesheetLock {

    private static final DateTimeFormatter LABEL = DateTimeFormatter.ofPattern("MMM d", Locale.ENGLISH);

    private final TimesheetRepository timesheetRepository;

    public static LocalDate weekStart(LocalDate date) {
        return date.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
    }

    /** Entries without a known user don't belong to any timesheet, so they're never locked. */
    public void assertEditable(String userId, LocalDate date) {
        if (userId == null || date == null) return;
        LocalDate week = weekStart(date);
        timesheetRepository.findByUserIdAndWeekStart(userId, week).ifPresent(t -> {
            if ("Submitted".equals(t.getStatus())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "Your timesheet for the week of " + week.format(LABEL)
                        + " is submitted. Recall it to change its time.");
            }
            if ("Approved".equals(t.getStatus())) {
                throw new ResponseStatusException(HttpStatus.CONFLICT, "The timesheet for the week of " + week.format(LABEL)
                        + " is approved and locked. Ask an approver to reopen it.");
            }
        });
    }
}
