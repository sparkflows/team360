package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.WorkActivityService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

/** Timesheet activities: anyone who logs time or sees projects can read them; administrators change the list. */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/work-activities")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class WorkActivityController {

    private final WorkActivityService service;
    private final AdminAccess adminAccess;
    private final com.sparkflows.swos.security.HoursAccess hours;

    /** Every activity, archived ones too. */
    @RequiresPermission(module = {"Administration", "Projects"}, action = "view")
    @GetMapping
    public List<WorkActivityService.View> list(HttpServletRequest req) { return service.list(hours.seesAll(req)); }

    /** Project id → the activities its team can log time as. */
    @RequiresPermission(module = {"Timesheets", "My Work", "Work Items", "Projects"}, action = "view")
    @GetMapping("/by-project")
    public Map<String, List<WorkActivityService.Choice>> byProject() { return service.byProject(); }

    /** Body: {"name", "category", "description"}. */
    @PostMapping
    public ResponseEntity<Void> create(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.create(str(body, "name"), str(body, "category"), str(body, "description"));
        return ResponseEntity.noContent().build();
    }

    /** Body: any of {"name", "category", "description", "active"}. */
    @PutMapping("/{id}")
    public ResponseEntity<Void> update(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.update(id, str(body, "name"), str(body, "category"), str(body, "description"), body.get("active") instanceof Boolean b ? b : null);
        return ResponseEntity.noContent().build();
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    private static String str(Map<String, Object> body, String key) { return body.get(key) instanceof String s ? s : null; }
}
