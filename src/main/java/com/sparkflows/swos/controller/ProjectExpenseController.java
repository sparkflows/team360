package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.ProjectExpense;
import com.sparkflows.swos.service.ProjectExpenseService;
import com.sparkflows.swos.service.ProjectService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** Expenses (actual spend) recorded against a project. {projectId} accepts the UUID or code. */
@RestController
@RequestMapping("/api/projects/{projectId}/expenses")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class ProjectExpenseController {

    private final ProjectService projectService;
    private final ProjectExpenseService expenseService;
    private final com.sparkflows.swos.security.BudgetAccess budgets;

    private String resolve(String projectIdOrCode) {
        return projectService.findById(projectIdOrCode).getId(); // 404s for unknown projects
    }

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping
    public ResponseEntity<List<ProjectExpense>> list(@PathVariable String projectId, HttpServletRequest req) {
        budgets.require(req);
        return ResponseEntity.ok(expenseService.findByProject(resolve(projectId)));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PostMapping
    public ResponseEntity<ProjectExpense> create(@PathVariable String projectId, @RequestBody ProjectExpense expense) {
        return ResponseEntity.ok(expenseService.create(resolve(projectId), expense));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @PutMapping("/{expenseId}")
    public ResponseEntity<ProjectExpense> update(@PathVariable String projectId, @PathVariable String expenseId,
                                                 @RequestBody ProjectExpense expense) {
        return ResponseEntity.ok(expenseService.update(resolve(projectId), expenseId, expense));
    }

    @RequiresPermission(module = {"Projects"}, action = "edit")
    @DeleteMapping("/{expenseId}")
    public ResponseEntity<Void> delete(@PathVariable String projectId, @PathVariable String expenseId) {
        expenseService.delete(resolve(projectId), expenseId);
        return ResponseEntity.ok().build();
    }
}
