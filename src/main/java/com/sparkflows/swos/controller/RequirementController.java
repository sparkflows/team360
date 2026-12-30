package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.service.RequirementService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;
import com.sparkflows.swos.entity.ProjectActivity;

@RestController
@RequestMapping("/api/requirements")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class RequirementController {

    private final RequirementService requirementService;

    /** All requirements, newest first; ?projectId= (UUID or code) narrows to one project. */
    @RequiresPermission(module = {"Requirements", "Projects", "Work Items"}, action = "view")
    @GetMapping
    public ResponseEntity<List<Requirement>> list(@RequestParam(required = false) String projectId) {
        return ResponseEntity.ok(requirementService.findAll(projectId));
    }

    @RequiresPermission(module = {"Requirements", "Work Items", "My Work"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Requirement> get(@PathVariable String id) {
        return ResponseEntity.ok(requirementService.findById(id));
    }

    @RequiresPermission(module = {"Requirements"}, action = "create")
    @PostMapping
    public ResponseEntity<Requirement> create(@RequestBody Requirement requirement) {
        return ResponseEntity.ok(requirementService.create(requirement));
    }

    /** Body: a JSON array of requirements. Creates all or none. */
    @RequiresPermission(module = {"Requirements"}, action = "create")
    @PostMapping("/batch")
    public ResponseEntity<List<Requirement>> createBatch(@RequestBody List<Requirement> requirements) {
        return ResponseEntity.ok(requirementService.createBatch(requirements));
    }

    @RequiresPermission(module = {"Requirements"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<Requirement> update(@PathVariable String id, @RequestBody Requirement requirement) {
        return ResponseEntity.ok(requirementService.update(id, requirement));
    }

    /** Body: {"status": "Approved", "note": "optional reason"}. Enforces the stage workflow. */
    @RequiresPermission(module = {"Requirements"}, action = "edit")
    @PatchMapping("/{id}/status")
    public ResponseEntity<Requirement> changeStatus(@PathVariable String id, @RequestBody Map<String, String> body) {
        return ResponseEntity.ok(requirementService.changeStatus(id, body.get("status"), body.get("note")));
    }

    /** Body: {"index": 0, "text": "exact criterion text", "verified": true, "note": "optional"}. */
    @RequiresPermission(module = {"Requirements"}, action = "edit")
    @PatchMapping("/{id}/criteria/verify")
    public ResponseEntity<Requirement> verifyCriterion(@PathVariable String id, @RequestBody Map<String, Object> body) {
        Object idx = body.get("index"), verified = body.get("verified");
        return ResponseEntity.ok(requirementService.verifyCriterion(id,
                idx instanceof Number num ? num.intValue() : null,
                body.get("text") instanceof String t ? t : null,
                verified instanceof Boolean b ? b : null,
                body.get("note") instanceof String note ? note : null));
    }

    @RequiresPermission(module = {"Requirements"}, action = "view")
    @GetMapping("/{id}/activity")
    public ResponseEntity<List<ProjectActivity>> history(@PathVariable String id, @RequestParam(required = false) Integer limit) {
        return ResponseEntity.ok(requirementService.history(id, limit));
    }

    @RequiresPermission(module = {"Requirements"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id) {
        requirementService.delete(id);
        return ResponseEntity.ok().build();
    }
}
