package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.WorkItemType;
import com.sparkflows.swos.service.WorkItemTypeService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/work-item-types")
@CrossOrigin(origins = "*", maxAge = 3600)
public class WorkItemTypeController {

    @Autowired
    private WorkItemTypeService workItemTypeService;

    @Autowired
    private com.sparkflows.swos.security.AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<WorkItemType>> getAllWorkItemTypes() {
        return ResponseEntity.ok(workItemTypeService.getAllWorkItemTypes());
    }

    @PostMapping
    public ResponseEntity<WorkItemType> createWorkItemType(@RequestBody WorkItemType type, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(workItemTypeService.createWorkItemType(type));
    }

    @PutMapping("/{id}")
    public ResponseEntity<WorkItemType> updateWorkItemType(@PathVariable String id, @RequestBody WorkItemType type, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(workItemTypeService.updateWorkItemType(id, type));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteWorkItemType(@PathVariable String id, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        workItemTypeService.deleteWorkItemType(id);
        return ResponseEntity.noContent().build();
    }
}
