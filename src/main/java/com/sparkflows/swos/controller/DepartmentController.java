package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.Department;
import com.sparkflows.swos.service.DepartmentService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("/api/departments")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class DepartmentController {

    private final DepartmentService departmentService;
    private final com.sparkflows.swos.service.OrganizationService organizationService;

    /** The Departments page. */
    @RequiresPermission(module = {"Departments"}, action = "view")
    @GetMapping("/overview")
    public com.sparkflows.swos.service.OrganizationService.Departments overview() { return organizationService.departments(); }

    @RequiresPermission(module = {"Departments", "Teams", "Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<Department>> getAllDepartments() {
        return ResponseEntity.ok(departmentService.findAll());
    }

    @RequiresPermission(module = {"Departments"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Department> getDepartmentById(@PathVariable String id) {
        return ResponseEntity.ok(departmentService.findById(id));
    }

    @RequiresPermission(module = {"Departments"}, action = "create")
    @PostMapping
    public ResponseEntity<Department> createDepartment(@RequestBody Department department) {
        return ResponseEntity.ok(departmentService.create(department));
    }

    @RequiresPermission(module = {"Departments"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<Department> updateDepartment(@PathVariable String id, @RequestBody Department department) {
        return ResponseEntity.ok(departmentService.update(id, department));
    }

    @RequiresPermission(module = {"Departments"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteDepartment(@PathVariable String id) {
        departmentService.delete(id);
        return ResponseEntity.ok().build();
    }
}
