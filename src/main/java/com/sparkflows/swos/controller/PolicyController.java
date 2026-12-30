package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.service.PolicyService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** Administration → Policies. Anyone can read them; changing them needs an administrator. */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/admin/policies")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class PolicyController {

    private final PolicyService service;
    private final AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration", "My Work"}, action = "view")
    @GetMapping
    public ResponseEntity<List<PolicyService.PolicyView>> all() {
        return ResponseEntity.ok(service.all());
    }

    /** Body: {"work.hoursPerDay": 7.5, "timesheet.longDayHours": null (reset), ...}. */
    @PutMapping
    public ResponseEntity<List<PolicyService.PolicyView>> update(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(service.update(body, adminAccess.requireAdmin(req)));
    }
}
