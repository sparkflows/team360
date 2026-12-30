package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.MilestoneService;
import com.sparkflows.swos.service.ProjectService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/** Milestones of a project. {projectId} accepts the UUID or code. Signed-in users only. */
@RestController
@RequestMapping("/api/projects/{projectId}/milestones")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class MilestoneController {

    private final ProjectService projectService;
    private final MilestoneService milestoneService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.HoursAccess hours;

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping
    public ResponseEntity<List<MilestoneService.MilestoneView>> list(@PathVariable String projectId, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(milestoneService.list(resolve(projectId), hours.of(req)));
    }

    /** Body: {"name": "...", "targetDate": "2026-12-15", "description": "optional"}. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PostMapping
    public ResponseEntity<MilestoneService.MilestoneView> create(@PathVariable String projectId, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(seen(milestoneService.create(resolve(projectId), body, me(req)), req));
    }

    /** Only keys present are changed. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<MilestoneService.MilestoneView> update(@PathVariable String projectId, @PathVariable String id,
                                                                 @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(seen(milestoneService.update(resolve(projectId), id, body, me(req)), req));
    }

    /** Body: {"reached": true | false}. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PostMapping("/{id}/reached")
    public ResponseEntity<MilestoneService.MilestoneView> reached(@PathVariable String projectId, @PathVariable String id,
                                                                  @RequestBody Map<String, Object> body, HttpServletRequest req) {
        if (body == null || !(body.get("reached") instanceof Boolean b)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "reached (true/false) is required");
        return ResponseEntity.ok(seen(milestoneService.setReached(resolve(projectId), id, b, me(req)), req));
    }

    /** Body: {"workItemIds": [...]} — exactly the items that deliver this milestone. */
    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PutMapping("/{id}/items")
    public ResponseEntity<MilestoneService.MilestoneView> items(@PathVariable String projectId, @PathVariable String id,
                                                                @RequestBody Map<String, Object> body, HttpServletRequest req) {
        List<String> ids = body != null && body.get("workItemIds") instanceof List<?> l
                ? l.stream().map(x -> x instanceof String s ? s : null).toList() : null;
        if (ids != null && ids.contains(null)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "workItemIds must be strings");
        return ResponseEntity.ok(seen(milestoneService.setItems(resolve(projectId), id, ids, me(req)), req));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String projectId, @PathVariable String id, HttpServletRequest req) {
        milestoneService.delete(resolve(projectId), id, me(req));
        return ResponseEntity.noContent().build();
    }

    /** A changed milestone, with the hours its reader may see. */
    private MilestoneService.MilestoneView seen(MilestoneService.MilestoneView v, HttpServletRequest req) {
        var view = hours.of(req);
        return view.all() ? v : milestoneService.list(v.projectId(), view).stream().filter(m -> m.id().equals(v.id())).findFirst().orElseThrow();
    }

    private String resolve(String projectIdOrCode) { return projectService.findById(projectIdOrCode).getId(); }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to manage milestones"));
    }
}
