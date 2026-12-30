package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.ReportService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;

/** Data behind the Reports page. */
@RestController
@RequestMapping("/api/reports")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class ReportController {

    private final ReportService reportService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.BudgetAccess budgets;
    private final com.sparkflows.swos.security.HoursAccess hours;

    /** ?from=2026-10-01&to=2026-12-31 (inclusive, at most 400 days). */
    @RequiresPermission(module = {"Reports", "Projects"}, action = "view")
    @GetMapping("/dataset")
    public ResponseEntity<ReportService.Dataset> dataset(@RequestParam String from, @RequestParam String to, HttpServletRequest req) {
        if (currentUser.resolve(req).isEmpty()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to see reports");
        return ResponseEntity.ok(reportService.dataset(date(from), date(to), budgets.canSee(req), hours.of(req)));
    }

    private static LocalDate date(String s) {
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Dates must be YYYY-MM-DD");
        }
    }
}
