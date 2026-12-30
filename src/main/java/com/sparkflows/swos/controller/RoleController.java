package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.service.RoleService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/roles")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class RoleController {

    private final RoleService roleService;
    private final com.sparkflows.swos.security.AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration", "Employees"}, action = "view")
    @GetMapping
    public ResponseEntity<List<Role>> getAllRoles() {
        return ResponseEntity.ok(roleService.findAll());
    }

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Role> getRoleById(@PathVariable String id) {
        return ResponseEntity.ok(roleService.findById(id));
    }

    @PostMapping
    public ResponseEntity<Role> createRole(@RequestBody Role role, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(roleService.create(role));
    }

    @PutMapping("/{id}")
    public ResponseEntity<Role> updateRole(@PathVariable String id, @RequestBody Role role, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(roleService.update(id, role));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteRole(@PathVariable String id, jakarta.servlet.http.HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        roleService.delete(id);
        return ResponseEntity.ok().build();
    }
}
