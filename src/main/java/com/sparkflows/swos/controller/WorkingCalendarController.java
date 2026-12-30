package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.WorkingCalendar;
import com.sparkflows.swos.service.WorkingCalendarService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/working-calendars")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class WorkingCalendarController {

    private final WorkingCalendarService service;
    private final com.sparkflows.swos.security.AdminAccess adminAccess;

    @RequiresPermission(module = {"Calendars", "Administration", "Employees"}, action = "view")
    @GetMapping
    public ResponseEntity<List<WorkingCalendar>> getAll() {
        return ResponseEntity.ok(service.findAll());
    }

    @RequiresPermission(module = {"Calendars", "Administration"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<WorkingCalendar> getById(@PathVariable String id) {
        return ResponseEntity.ok(service.findById(id));
    }

    @PostMapping
    public ResponseEntity<WorkingCalendar> create(@RequestBody WorkingCalendar calendar, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.create(calendar));
    }

    @PutMapping("/{id}")
    public ResponseEntity<WorkingCalendar> update(@PathVariable String id, @RequestBody WorkingCalendar calendar, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.update(id, calendar));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.delete(id);
        return ResponseEntity.ok().build();
    }
}
