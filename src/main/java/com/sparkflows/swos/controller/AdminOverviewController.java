package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.AdminOverviewService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Administration overview snapshot. */
@RestController
@RequestMapping("/api/admin/overview")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class AdminOverviewController {

    private final AdminOverviewService service;
    private final CurrentUserResolver currentUser;

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<AdminOverviewService.Overview> get(HttpServletRequest req) {
        if (currentUser.resolve(req).isEmpty()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to see the admin overview");
        return ResponseEntity.ok(service.build());
    }
}
