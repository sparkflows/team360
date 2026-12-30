package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.MyWorkService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;

/** The signed-in user's own work. Needs the Authorization header to know who "me" is. */
@RestController
@RequestMapping("/api/my-work")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class MyWorkController {

    private final MyWorkService myWorkService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.HoursAccess hours;

    @RequiresPermission(module = {"My Work"}, action = "view")
    @GetMapping("/dashboard")
    public ResponseEntity<MyWorkService.Dashboard> dashboard(HttpServletRequest req) {
        return ResponseEntity.ok(myWorkService.dashboard(me(req), hours.of(req)));
    }

    /** Every work item assigned to me, Done included, with what each waits on and what waits on it. */
    @RequiresPermission(module = {"My Work", "Timesheets"}, action = "view")
    @GetMapping("/items")
    public ResponseEntity<List<MyWorkService.Item>> items(HttpServletRequest req) {
        return ResponseEntity.ok(myWorkService.items(me(req), hours.of(req)));
    }

    /** ?from=2026-11-16&to=2026-11-22 (inclusive). */
    @RequiresPermission(module = {"My Work"}, action = "view")
    @GetMapping("/time-entries")
    public ResponseEntity<List<MyWorkService.TimeEntryView>> timeEntries(@RequestParam String from, @RequestParam String to,
                                                                         HttpServletRequest req) {
        User user = me(req);
        return ResponseEntity.ok(myWorkService.timeEntries(user, date(from), date(to)));
    }

    /** My feed for the last ?days= days (default 14). */
    @RequiresPermission(module = {"My Work"}, action = "view")
    @GetMapping("/activity")
    public ResponseEntity<List<MyWorkService.Event>> activity(@RequestParam(defaultValue = "14") int days, HttpServletRequest req) {
        return ResponseEntity.ok(myWorkService.activity(me(req), days, hours.of(req)));
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to see your work"));
    }

    private static LocalDate date(String s) {
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Dates must be YYYY-MM-DD");
        }
    }
}
