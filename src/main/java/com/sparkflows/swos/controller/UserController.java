package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.service.UserService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import jakarta.servlet.http.HttpServletRequest;
import com.sparkflows.swos.security.AdminAccess;

/** Users. Reading needs no role; creating, editing, (de)activating and deleting need an administrator (AdminAccess). */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/users")
@CrossOrigin(origins = "*", maxAge = 3600)
public class UserController {

    @Autowired
    private UserService userService;

    @Autowired
    private AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration", "Employees", "Projects", "Requirements", "Work Items"}, action = "view")
    @GetMapping
    public ResponseEntity<Page<User>> getUsers(@RequestParam(required = false) String search, Pageable pageable) {
        return ResponseEntity.ok(userService.getUsers(search, pageable));
    }

    @PostMapping
    public ResponseEntity<User> createUser(@RequestBody User user, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(userService.createUser(user));
    }

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<User> getUser(@PathVariable String id) {
        return userService.getUserById(id).map(ResponseEntity::ok).orElse(ResponseEntity.notFound().build());
    }

    @PutMapping("/{id}")
    public ResponseEntity<User> updateUser(@PathVariable String id, @RequestBody User user, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(userService.updateUser(id, user));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteUser(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        userService.deleteUser(id);
        return ResponseEntity.ok().build();
    }

    /** Toggles Active ↔ Inactive. */
    @PutMapping("/{id}/activate")
    public ResponseEntity<User> toggleStatus(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(userService.toggleStatus(id));
    }
}
