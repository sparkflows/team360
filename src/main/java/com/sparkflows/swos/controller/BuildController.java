package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.BuildService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.util.List;
import java.util.Map;

/** Builds under test, and quick bug logging against them. */
@RestController
@RequestMapping("/api/builds")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class BuildController {

    private final BuildService buildService;
    private final CurrentUserResolver currentUser;

    /** Newest first. Narrow with ?projectId= (UUID or code). */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping
    public ResponseEntity<List<BuildService.BuildView>> list(@RequestParam(required = false) String projectId) {
        return ResponseEntity.ok(buildService.list(projectId));
    }

    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<BuildService.BuildView> get(@PathVariable String id) {
        return ResponseEntity.ok(buildService.get(id));
    }

    /** Body: {"projectId": "PRJ-1001", "version": "3.2.0-rc1", "environment": "Staging", "sourceRef": "optional", "notes": "optional"}. */
    @RequiresPermission(module = {"Work Items"}, action = "create")
    @PostMapping
    public ResponseEntity<BuildService.BuildView> create(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(buildService.create(body, currentUser.resolve(req)));
    }

    /** Only keys present are changed: version, environment, sourceRef, notes, status (Testing | Passed | Rejected). */
    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PatchMapping("/{id}")
    public ResponseEntity<BuildService.BuildView> update(@PathVariable String id, @RequestBody Map<String, Object> body) {
        return ResponseEntity.ok(buildService.update(id, body));
    }

    /** Its bugs are kept, without the link, unless ?withBugs=true. */
    @RequiresPermission(module = {"Work Items"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, @RequestParam(defaultValue = "false") boolean withBugs) {
        buildService.delete(id, withBugs);
        return ResponseEntity.noContent().build();
    }

    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}/bugs")
    public ResponseEntity<List<BuildService.BugView>> bugs(@PathVariable String id) {
        return ResponseEntity.ok(buildService.bugs(id));
    }

    /** multipart/form-data: title, and optionally description, priority (P2 when absent) and "files". All stored or nothing. */
    @RequiresPermission(module = {"Work Items"}, action = "create")
    @PostMapping(value = "/{id}/bugs", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<BuildService.BugView> addBug(@PathVariable String id, @RequestParam(required = false) String title,
                                                       @RequestParam(required = false) String description,
                                                       @RequestParam(required = false) String priority,
                                                       @RequestParam(value = "files", required = false) List<MultipartFile> files,
                                                       HttpServletRequest req) {
        return ResponseEntity.ok(buildService.addBug(id, title, description, priority, files, currentUser.resolve(req)));
    }
}
