package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.CapacityService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Capacity planning data: people, open work spread over the coming weeks, logged time, experience. */
@RestController
@RequestMapping("/api/capacity")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class CapacityController {

    private final CapacityService capacityService;
    private final CurrentUserResolver currentUser;

    /** ?weeks= horizon incl. this week (default 6), ?pastWeeks= history for actuals (default 4). */
    @RequiresPermission(module = {"Capacity"}, action = "view")
    @GetMapping
    public ResponseEntity<CapacityService.Snapshot> snapshot(@RequestParam(defaultValue = "6") int weeks,
                                                             @RequestParam(defaultValue = "4") int pastWeeks,
                                                             HttpServletRequest req) {
        if (currentUser.resolve(req).isEmpty()) throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to see capacity");
        return ResponseEntity.ok(capacityService.snapshot(weeks, pastWeeks));
    }
}
