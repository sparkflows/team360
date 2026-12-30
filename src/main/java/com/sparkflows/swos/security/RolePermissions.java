package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;

import java.util.*;

/** Reading a role's permission matrix. Modules match Roles & Permissions; actions are view/create/edit/delete/assign/approve. */
public final class RolePermissions {

    public static final String TIMESHEETS = "Timesheets", LEAVE = "Leave", ADMINISTRATION = "Administration",
            COMPANY_TRACKER = "Company Tracker";
    public static final List<String> MODULES = List.of("Dashboard", COMPANY_TRACKER, "Projects", "Requirements", "Work Items", "My Work", "Timesheets", "Leave",
            "Companies", "Departments", "Teams", "Employees", "Skills Matrix", "Calendars", "Capacity", "Reports", "AI Capture", ADMINISTRATION);
    public static final String DEFAULT_HOME = "/dashboard";

    private RolePermissions() {}

    public static boolean active(Role r) { return r != null && !"Inactive".equalsIgnoreCase(r.getStatus()); }

    public static boolean can(Role r, String module, String action) {
        if (!active(r) || r.getPermissions() == null) return false;
        for (Map<String, Object> p : r.getPermissions()) {
            if (p != null && module.equalsIgnoreCase(String.valueOf(p.get("module")))) {
                Object v = p.get(action);
                return Boolean.TRUE.equals(v) || "true".equals(String.valueOf(v));
            }
        }
        return false;
    }

    /** Modules the role may view. */
    public static List<String> viewable(Role r) {
        return MODULES.stream().filter(m -> can(r, m, "view")).toList();
    }

    /** The user's active roles, sorted by name. */
    public static List<Role> rolesOf(User u) {
        if (u == null || u.getRoles() == null) return List.of();
        return u.getRoles().stream().filter(RolePermissions::active).sorted(Comparator.comparing(Role::getName, String.CASE_INSENSITIVE_ORDER)).toList();
    }

    public static String home(Role r) {
        return r != null && r.getHomePage() != null && r.getHomePage().startsWith("/") ? r.getHomePage() : DEFAULT_HOME;
    }
}
