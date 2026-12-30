package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.GlobalEvent;
import com.sparkflows.swos.service.GlobalEventService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/global-events")
@RequiredArgsConstructor
public class GlobalEventController {

    private final GlobalEventService globalEventService;

    @RequiresPermission(module = {"Calendars", "Employees", "Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<GlobalEvent>> getAllEvents() {
        return ResponseEntity.ok(globalEventService.getAllEvents());
    }

    @RequiresPermission(module = {"Calendars"}, action = "create")
    @PostMapping
    public ResponseEntity<GlobalEvent> createEvent(@RequestBody GlobalEvent event) {
        return ResponseEntity.ok(globalEventService.createEvent(event));
    }

    @RequiresPermission(module = {"Calendars"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<GlobalEvent> updateEvent(@PathVariable String id, @RequestBody GlobalEvent event) {
        return ResponseEntity.ok(globalEventService.updateEvent(id, event));
    }

    @RequiresPermission(module = {"Calendars"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteEvent(@PathVariable String id) {
        globalEventService.deleteEvent(id);
        return ResponseEntity.noContent().build();
    }
}
