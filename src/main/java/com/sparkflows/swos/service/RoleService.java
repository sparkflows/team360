package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.RoleRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.AdminAccess;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;

/** Roles and their permission matrix. userCount is computed from assignments on every read, never stored. */
@Service
@RequiredArgsConstructor
public class RoleService {

    private final RoleRepository roleRepository;
    private final UserRepository userRepository;
    private final AdminAccess adminAccess;

    public List<Role> findAll() {
        Map<String, Integer> counts = counts();
        List<Role> roles = roleRepository.findAll();
        roles.forEach(r -> r.setUserCount(counts.getOrDefault(r.getId(), 0)));
        return roles;
    }

    public Role findById(String id) {
        Role r = roleRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Role not found"));
        r.setUserCount(counts().getOrDefault(r.getId(), 0));
        return r;
    }

    @Transactional
    public Role create(Role data) {
        String name = name(data.getName());
        if (roleRepository.findByNameIgnoreCase(name).isPresent()) bad("A role with this name already exists");
        data.setId(null);
        data.setName(name);
        if (data.getStatus() == null) data.setStatus("Active");
        if (data.getType() == null) data.setType("Custom Role");
        data.setHomePage(home(data.getHomePage()));
        data.setUserCount(0);
        data.setCreatedAt(new Date());
        data.setUpdatedAt(new Date());
        return roleRepository.save(data);
    }

    @Transactional
    public Role update(String id, Role data) {
        Role existing = roleRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Role not found"));
        String newName = null;
        if (data.getName() != null) {
            newName = name(data.getName());
            String n = newName;
            roleRepository.findByNameIgnoreCase(n).filter(o -> !o.getId().equals(id)).ifPresent(o -> bad("A role with this name already exists"));
        }
        // Check the last-administrator rule BEFORE touching the managed entity: users hold the same Role instance, so
        // mutating it first would make the "who is admin now" side of the check see the new state too.
        Role preview = new Role();
        preview.setStatus(data.getStatus() != null ? data.getStatus() : existing.getStatus());
        preview.setPermissions(data.getPermissions() != null ? data.getPermissions() : existing.getPermissions());
        boolean adminAfter = AdminAccess.isAdminRole(preview);
        if (AdminAccess.isAdminRole(existing) && !adminAfter) {
            adminAccess.assertAdminRemains(u -> !"Inactive".equalsIgnoreCase(u.getStatus()) && u.getRoles() != null
                    && u.getRoles().stream().anyMatch(r -> !r.getId().equals(id) && AdminAccess.isAdminRole(r)));
        }
        if (newName != null) existing.setName(newName);
        if (data.getHomePage() != null) existing.setHomePage(home(data.getHomePage()));
        if (data.getDescription() != null) existing.setDescription(data.getDescription());
        if (data.getType() != null) existing.setType(data.getType());
        if (data.getStatus() != null) existing.setStatus(data.getStatus());
        if (data.getPermissions() != null) existing.setPermissions(data.getPermissions());
        existing.setUpdatedAt(new Date());
        Role saved = roleRepository.save(existing);
        saved.setUserCount(counts().getOrDefault(saved.getId(), 0));
        return saved;
    }

    @Transactional
    public void delete(String id) {
        Role existing = roleRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Role not found"));
        if ("System Role".equals(existing.getType())) bad("System roles cannot be deleted");
        int assigned = counts().getOrDefault(id, 0);
        if (assigned > 0) bad("This role is assigned to " + assigned + (assigned == 1 ? " user" : " users") + "; unassign it first");
        roleRepository.delete(existing);
    }

    /** Active users per role id. */
    private Map<String, Integer> counts() {
        Map<String, Integer> m = new HashMap<>();
        for (User u : userRepository.findAll()) {
            if ("Inactive".equalsIgnoreCase(u.getStatus()) || u.getRoles() == null) continue;
            u.getRoles().forEach(r -> m.merge(r.getId(), 1, Integer::sum));
        }
        return m;
    }

    private static String name(String n) {
        if (n == null || n.isBlank()) bad("Role name is required");
        if (n.strip().length() > 80) bad("Role name must be at most 80 characters");
        return n.strip();
    }

    /** An app path like /my-work (null = the dashboard). */
    private static String home(String h) {
        if (h == null || h.isBlank()) return null;
        String v = h.strip();
        if (!v.matches("^/[a-z0-9/-]{0,79}$") || v.startsWith("//") || v.startsWith("/login")) bad("Home page must be an app path such as /my-work");
        return v;
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
