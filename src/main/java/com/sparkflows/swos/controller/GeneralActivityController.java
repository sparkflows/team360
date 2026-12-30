package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.service.GeneralActivityService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** General activities (meetings, team building, …): anyone signed in can list them; administrators manage them. */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/general-activities")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class GeneralActivityController {

    private final GeneralActivityService service;
    private final AdminAccess adminAccess;
    private final com.sparkflows.swos.security.HoursAccess hours;

    /** Active activities; ?all=true also returns archived ones. */
    @RequiresPermission(module = {"Administration", "Timesheets"}, action = "view")
    @GetMapping
    public ResponseEntity<List<GeneralActivityService.Activity>> list(@RequestParam(defaultValue = "false") boolean all, HttpServletRequest req) {
        return ResponseEntity.ok(service.list(all, hours.of(req)));
    }

    @PostMapping
    public ResponseEntity<GeneralActivityService.Activity> create(@RequestBody Map<String, String> body, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.create(body.get("title"), body.get("description")));
    }

    /** Body: any of {"title", "description", "active"}. */
    @PutMapping("/{id}")
    public ResponseEntity<GeneralActivityService.Activity> update(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.update(id,
                body.get("title") instanceof String t ? t : null,
                body.get("description") instanceof String d ? d : (body.containsKey("description") && body.get("description") == null ? "" : null),
                body.get("active") instanceof Boolean a ? a : null));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.delete(id);
        return ResponseEntity.noContent().build();
    }
}
