package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.ProjectService;
import com.sparkflows.swos.service.RiskService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/** Risk register of a project. {projectId} accepts the UUID or code. Signed-in users only. */
@RestController
@RequestMapping("/api/projects/{projectId}/risks")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class RiskController {

    private final ProjectService projectService;
    private final RiskService riskService;
    private final CurrentUserResolver currentUser;

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping
    public ResponseEntity<List<RiskService.RiskView>> list(@PathVariable String projectId, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(riskService.list(resolve(projectId)));
    }

    /** Body: {"title", "description", "category", "probability" 1–5, "impact" 1–5, "status", "ownerId", "mitigation", "reviewDate", "milestoneId"}. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PostMapping
    public ResponseEntity<RiskService.RiskView> create(@PathVariable String projectId, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(riskService.create(resolve(projectId), body, me(req)));
    }

    /** Only keys present are changed. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<RiskService.RiskView> update(@PathVariable String projectId, @PathVariable String id,
                                                      @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(riskService.update(resolve(projectId), id, body, me(req)));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String projectId, @PathVariable String id, HttpServletRequest req) {
        riskService.delete(resolve(projectId), id, me(req));
        return ResponseEntity.noContent().build();
    }

    private String resolve(String projectIdOrCode) { return projectService.findById(projectIdOrCode).getId(); }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to manage risks"));
    }
}
