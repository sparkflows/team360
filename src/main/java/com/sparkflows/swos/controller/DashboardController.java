package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.DashboardService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Home dashboard snapshot for the signed-in user. */
@RestController
@RequestMapping("/api/dashboard")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class DashboardController {

    private final DashboardService dashboardService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.BudgetAccess budgets;
    private final com.sparkflows.swos.security.ApprovalAccess approvals;
    private final com.sparkflows.swos.security.HoursAccess hours;

    @RequiresPermission(module = {"Dashboard"}, action = "view")
    @GetMapping
    public ResponseEntity<DashboardService.Dashboard> get(HttpServletRequest req) {
        return ResponseEntity.ok(dashboardService.build(currentUser.resolve(req)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to see the dashboard")), budgets.canSee(req),
                approvals.approves(req), hours.of(req)));
    }
}
