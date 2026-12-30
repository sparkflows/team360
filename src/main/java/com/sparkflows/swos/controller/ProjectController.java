package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.service.ProjectService;
import com.sparkflows.swos.service.TeamService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/projects")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class ProjectController {

    private final ProjectService projectService;
    private final TeamService teamService;
    private final com.sparkflows.swos.security.BudgetAccess budgets;

    @RequiresPermission(module = {"Projects", "Requirements", "Work Items", "AI Capture"}, action = "view")
    @GetMapping
    public ResponseEntity<List<Project>> getAllProjects(HttpServletRequest req) {
        List<Project> all = projectService.findAll();
        return ResponseEntity.ok(budgets.canSee(req) ? all : all.stream().map(ProjectService::withoutBudget).toList());
    }

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Project> getProjectById(@PathVariable String id, HttpServletRequest req) {
        Project p = projectService.getWithSpend(id);
        return ResponseEntity.ok(budgets.canSee(req) ? p : ProjectService.withoutBudget(p));
    }

    /** The project's teams: how many people, how booked they are, and their work on this project. */
    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping("/{id}/teams")
    public TeamService.ProjectTeams teams(@PathVariable String id) { return teamService.forProject(id); }

    @RequiresPermission(module = {"Projects"}, action = "create")
    @PostMapping
    public ResponseEntity<Project> createProject(@RequestBody Project project) {
        return ResponseEntity.ok(projectService.create(project));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<Project> updateProject(@PathVariable String id, @RequestBody Project project) {
        return ResponseEntity.ok(projectService.update(id, project));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PatchMapping("/{id}/status")
    public ResponseEntity<Project> updateStatus(@PathVariable String id, @RequestBody Map<String, String> body) {
        return ResponseEntity.ok(projectService.updateStatus(id, body.get("status")));
    }

    @RequiresPermission(module = {"Projects"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteProject(@PathVariable String id) {
        projectService.delete(id);
        return ResponseEntity.ok().build();
    }
}
