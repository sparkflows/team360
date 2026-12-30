package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.service.ProjectActivityService;
import com.sparkflows.swos.service.ProjectService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** Read-only audit log for a project, newest first. {projectId} accepts the UUID or code. */
@RestController
@RequestMapping("/api/projects/{projectId}/activity")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class ProjectActivityController {

    private final ProjectService projectService;
    private final ProjectActivityService activityService;
    private final com.sparkflows.swos.security.BudgetAccess budgets;

    @RequiresPermission(module = {"Projects", "Requirements", "Work Items"}, action = "view")
    @GetMapping
    public ResponseEntity<List<ProjectActivity>> list(@PathVariable String projectId,
                                                      @RequestParam(required = false) Integer limit, HttpServletRequest req) {
        String id = projectService.findById(projectId).getId(); // 404s for unknown projects
        return ResponseEntity.ok(budgets.canSee(req) ? activityService.recent(id, limit) : ProjectActivityService.withoutBudget(activityService.recent(id, limit)));
    }
}
