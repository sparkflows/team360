package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.LifecycleService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** The status lifecycles the app enforces (read-only; defined in code). */
@RestController
@RequestMapping("/api/admin/lifecycles")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class LifecycleController {

    private final LifecycleService service;

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<LifecycleService.Lifecycle>> all() {
        return ResponseEntity.ok(service.all());
    }
}
