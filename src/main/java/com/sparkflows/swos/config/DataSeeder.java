package com.sparkflows.swos.config;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.RoleRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.service.AuthService;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;

/**
 * Startup data: a default administrator so a fresh install can be signed into.
 * - user "admin" with password "admin" if no such login exists (the UI asks to change it while it's the default);
 * - a system role "Administrator" (every permission, including Administration) if missing;
 * - if no active user holds an administrator role, "admin" gets the Administrator role;
 * - once, a default operating company ("Sparkflows", or swos.seed.company-name) when no company exists yet, so
 *   projects can be created on a fresh install.
 * Never overwrites an existing admin's password or roles otherwise.
 */
@Component
@Slf4j
@RequiredArgsConstructor
public class DataSeeder implements ApplicationRunner {

    public static final String ADMIN_ROLE = "Administrator";
    private static final List<String> MODULES = com.sparkflows.swos.security.RolePermissions.MODULES;
    private static final String ROLES_MIGRATION = "seed.roles.v2";
    private static final String TEAM_LEAD_SEED = "seed.roles.teamLead";
    private static final String RM_LEAVE_EDIT = "seed.roles.rmLeaveEdit";
    private static final String COMPANY_TRACKER_SEED = "seed.roles.companyTracker";
    private static final String EMPLOYEE_SEED = "seed.roles.employee";
    private static final String PROJECT_MANAGER_SEED = "seed.roles.projectManager";
    private static final String COMPANY_SEED = "seed.defaultCompany";
    /** app_settings key holding the default company's id (used e.g. for the built-in General Activities project). */
    public static final String DEFAULT_COMPANY_KEY = "default.companyId";

    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final PasswordEncoder passwordEncoder;
    private final com.sparkflows.swos.repository.AppSettingRepository settings;
    private final com.sparkflows.swos.repository.CompanyRepository companyRepository;

    @org.springframework.beans.factory.annotation.Value("${swos.seed.company-name:Sparkflows}")
    private String defaultCompanyName;

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        User admin = userRepository.findByEmail(AuthService.DEFAULT_ADMIN_LOGIN).orElseGet(() -> {
            User u = new User();
            u.setFirstName("Admin");
            u.setLastName("User");
            u.setEmail(AuthService.DEFAULT_ADMIN_LOGIN);
            u.setPasswordHash(passwordEncoder.encode(AuthService.DEFAULT_ADMIN_PASSWORD));
            u.setTeamFunction("System Administrator");
            u.setStatus("Active");
            log.warn("Created the default administrator: login \"admin\", password \"admin\". Change it after signing in.");
            return userRepository.save(u);
        });

        Role role = roleRepository.findByNameIgnoreCase(ADMIN_ROLE).orElseGet(() -> {
            Role r = new Role();
            r.setName(ADMIN_ROLE);
            r.setDescription("Full access, including Administration settings");
            r.setType("System Role");
            r.setStatus("Active");
            r.setUserCount(0);
            List<Map<String, Object>> perms = new ArrayList<>();
            for (String m : MODULES) {
                Map<String, Object> p = new LinkedHashMap<>();
                p.put("module", m);
                for (String a : List.of("view", "create", "edit", "delete", "assign", "approve")) p.put(a, true);
                perms.add(p);
            }
            r.setPermissions(perms);
            r.setHomePage("/dashboard");
            r.setCreatedAt(new Date());
            r.setUpdatedAt(r.getCreatedAt());
            return roleRepository.save(r);
        });

        migrateRoles();
        seedTeamLead();
        grantReportingManagerLeaveEdit();
        seedCompanyTracker();
        seedEmployee();
        seedProjectManager();
        seedDefaultCompany();

        boolean anyAdmin = userRepository.findAll().stream().anyMatch(AdminAccess::isAdmin);
        if (!anyAdmin && !"Inactive".equalsIgnoreCase(admin.getStatus())) {
            List<Role> roles = admin.getRoles() == null ? new ArrayList<>() : new ArrayList<>(admin.getRoles());
            if (roles.stream().noneMatch(r -> r.getId().equals(role.getId()))) roles.add(role);
            admin.setRoles(roles);
            userRepository.save(admin);
            log.info("Gave \"admin\" the {} role (no active administrator existed).", ADMIN_ROLE);
        }
    }

    /**
     * One-time (flag in app_settings): roles saved before newer modules existed get rows for them — View on My Work
     * and Leave (personal pages everyone needs), nothing else; "AI Assistant" becomes "AI Capture"; a home page per
     * role; and a "Reporting Manager" starter role (approves timesheets and leave). Never changes a permission an
     * admin already set.
     */
    private void migrateRoles() {
        if (settings.existsById(ROLES_MIGRATION)) return;
        for (Role r : roleRepository.findAll()) {
            List<Map<String, Object>> perms = r.getPermissions() == null ? new ArrayList<>() : new ArrayList<>(r.getPermissions());
            for (Map<String, Object> p : perms) if (p != null && "AI Assistant".equals(p.get("module"))) p.put("module", "AI Capture");
            Set<String> have = new HashSet<>();
            perms.forEach(p -> { if (p != null) have.add(String.valueOf(p.get("module"))); });
            for (String m : MODULES) {
                if (have.contains(m)) continue;
                boolean personal = m.equals("My Work") || m.equals("Leave");
                perms.add(perm(m, personal, false, false, false, false, false));
            }
            r.setPermissions(perms);
            if (r.getHomePage() == null) r.setHomePage(switch (r.getName().toLowerCase(Locale.ROOT)) {
                case "software engineer" -> "/my-work";
                case "project manager" -> "/projects";
                case "product manager" -> "/requirements";
                case "reporting manager" -> "/timesheets/manager-approval";
                default -> "/dashboard";
            });
            r.setUpdatedAt(new Date());
            roleRepository.save(r);
        }
        if (roleRepository.findByNameIgnoreCase("Reporting Manager").isEmpty()) {
            Role r = new Role();
            r.setName("Reporting Manager");
            r.setDescription("Line manager: approves timesheets and leave, follows team capacity and reports");
            r.setType("Custom Role");
            r.setStatus("Active");
            r.setUserCount(0);
            r.setHomePage("/timesheets/manager-approval");
            List<Map<String, Object>> perms = new ArrayList<>();
            Set<String> view = Set.of("Dashboard", "Projects", "Work Items", "My Work", "Timesheets", "Leave", "Teams", "Employees", "Skills Matrix", "Calendars", "Capacity", "Reports");
            for (String m : MODULES) {
                boolean v = view.contains(m), approve = m.equals("Timesheets") || m.equals("Leave");
                boolean ownLeave = m.equals("Leave") || m.equals("Timesheets");
                perms.add(perm(m, v, ownLeave, ownLeave, false, m.equals("Work Items"), approve));
            }
            r.setPermissions(perms);
            r.setCreatedAt(new Date());
            r.setUpdatedAt(r.getCreatedAt());
            roleRepository.save(r);
            log.info("Added the Reporting Manager starter role.");
        }
        com.sparkflows.swos.entity.AppSetting flag = new com.sparkflows.swos.entity.AppSetting();
        flag.setSettingKey(ROLES_MIGRATION);
        flag.setValue("done");
        flag.setUpdatedByName("startup");
        flag.setUpdatedAt(java.time.LocalDateTime.now());
        settings.save(flag);
    }

    /**
     * One-time starter "Team Lead" role: plans and assigns the team's work (imports test cases, creates requirements and
     * work items, assigns them) and sees the team's capacity; no approvals or administration. Admins can edit or delete it.
     */
    private void seedTeamLead() {
        if (settings.existsById(TEAM_LEAD_SEED)) return;
        if (roleRepository.findByNameIgnoreCase("Team Lead").isEmpty()) {
            Role r = new Role();
            r.setName("Team Lead");
            r.setDescription("Leads a team: imports test cases, creates requirements and work items, and assigns work");
            r.setType("Custom Role");
            r.setStatus("Active");
            r.setUserCount(0);
            r.setHomePage("/work-items");
            Set<String> view = Set.of("Dashboard", "Projects", "Requirements", "Work Items", "My Work", "Timesheets", "Leave",
                    "Teams", "Employees", "Skills Matrix", "Calendars", "Capacity", "Reports", "AI Capture");
            List<Map<String, Object>> perms = new ArrayList<>();
            for (String m : MODULES) {
                boolean plan = m.equals("Requirements") || m.equals("Work Items");
                boolean own = m.equals("My Work") || m.equals("Timesheets") || m.equals("Leave");
                perms.add(perm(m, view.contains(m), plan || own, plan || own, false, m.equals("Work Items"), false));
            }
            r.setPermissions(perms);
            r.setCreatedAt(new Date());
            r.setUpdatedAt(r.getCreatedAt());
            roleRepository.save(r);
            log.info("Added the Team Lead starter role.");
        }
        com.sparkflows.swos.entity.AppSetting flag = new com.sparkflows.swos.entity.AppSetting();
        flag.setSettingKey(TEAM_LEAD_SEED);
        flag.setValue("done");
        flag.setUpdatedByName("startup");
        flag.setUpdatedAt(java.time.LocalDateTime.now());
        settings.save(flag);
    }

    /**
     * One-time (2026-12-22): the Reporting Manager role gets Edit on Leave, so managers can change and withdraw their own
     * leave requests (and adjust others'); deleting someone else's leave still needs Delete. Admins can untick it later.
     */
    private void grantReportingManagerLeaveEdit() {
        if (settings.existsById(RM_LEAVE_EDIT)) return;
        roleRepository.findByNameIgnoreCase("Reporting Manager").ifPresent(r -> {
            List<Map<String, Object>> perms = new ArrayList<>();
            boolean found = false;
            for (Map<String, Object> p : r.getPermissions() == null ? List.<Map<String, Object>>of() : r.getPermissions()) {
                if (p == null) continue;
                Map<String, Object> copy = new LinkedHashMap<>(p);
                if (com.sparkflows.swos.security.RolePermissions.LEAVE.equalsIgnoreCase(String.valueOf(p.get("module")))) {
                    copy.put("edit", true);
                    found = true;
                }
                perms.add(copy);
            }
            if (!found) perms.add(perm(com.sparkflows.swos.security.RolePermissions.LEAVE, true, true, true, false, false, true));
            r.setPermissions(perms);
            r.setUpdatedAt(new Date());
            roleRepository.save(r);
            log.info("Gave the Reporting Manager role Edit on Leave.");
        });
        com.sparkflows.swos.entity.AppSetting flag = new com.sparkflows.swos.entity.AppSetting();
        flag.setSettingKey(RM_LEAVE_EDIT);
        flag.setValue("done");
        flag.setUpdatedByName("startup");
        flag.setUpdatedAt(java.time.LocalDateTime.now());
        settings.save(flag);
    }

    /**
     * One-time: a "Leadership" starter role that opens on the company overview and hears about regular jobs that stay
     * missed; and the company tracker for the roles that run the work. Admins can change either later.
     */
    private void seedCompanyTracker() {
        if (settings.existsById(COMPANY_TRACKER_SEED)) return;
        String tracker = com.sparkflows.swos.security.RolePermissions.COMPANY_TRACKER;
        for (String name : List.of("Team Lead", "Project Manager", "Reporting Manager")) roleRepository.findByNameIgnoreCase(name).ifPresent(r -> {
            List<Map<String, Object>> perms = new ArrayList<>(r.getPermissions() == null ? List.of() : r.getPermissions());
            perms.removeIf(p -> p != null && tracker.equals(p.get("module")));
            perms.add(perm(tracker, true, true, true, false, false, false));
            r.setPermissions(perms);
            r.setUpdatedAt(new Date());
            roleRepository.save(r);
        });
        if (roleRepository.findByNameIgnoreCase("Leadership").isEmpty()) {
            Role r = new Role();
            r.setName("Leadership");
            r.setDescription("Follows the whole company: overview, weekly plan, projects and regular jobs. Mostly read-only.");
            r.setType("Custom Role");
            r.setStatus("Active");
            r.setUserCount(0);
            r.setHomePage("/company");
            List<Map<String, Object>> perms = new ArrayList<>();
            for (String m : MODULES) {
                boolean own = m.equals("My Work") || m.equals("Leave");
                perms.add(perm(m, !m.equals("Administration") && !m.equals("AI Capture"), own, own, false, false, m.equals(tracker)));
            }
            r.setPermissions(perms);
            r.setCreatedAt(new Date());
            r.setUpdatedAt(r.getCreatedAt());
            roleRepository.save(r);
            log.info("Added the Leadership starter role.");
        }
        setting(COMPANY_TRACKER_SEED, "done");
    }

    /**
     * One-time "Employee" starter role: their own work, timesheets and leave; projects, work items, skills and calendars
     * to look at. No Reports and no changing projects, so no budgets (BudgetAccess); no Approve on Leave, so no leave
     * types of colleagues. An existing Employee role is left as it is; admins can edit or delete this one.
     */
    private void seedEmployee() {
        starterRole(EMPLOYEE_SEED, "Employee", "Does their own work: logs time, submits timesheets and requests leave. Can look at projects, without budgets.", "/my-work",
                Map.of("My Work", "vce", "Timesheets", "vce", "Leave", "vce",
                        "Dashboard", "v", "Projects", "v", "Work Items", "v", "Skills Matrix", "v", "Calendars", "v"));
    }

    /**
     * One-time "Project Manager" starter role: runs projects (budget, requirements, work items, assigning) and the company
     * tracker, and looks at the organization, capacity and reports. No approvals or administration. An existing Project
     * Manager role is left as it is; admins can edit or delete this one.
     */
    private void seedProjectManager() {
        starterRole(PROJECT_MANAGER_SEED, "Project Manager", "Runs projects: budget, requirements, work items and who does them. Sees capacity and reports.", "/projects",
                Map.ofEntries(Map.entry("Projects", "vced"), Map.entry("Requirements", "vced"), Map.entry("Work Items", "vceda"),
                        Map.entry(com.sparkflows.swos.security.RolePermissions.COMPANY_TRACKER, "vce"),
                        Map.entry("My Work", "vce"), Map.entry("Timesheets", "vce"), Map.entry("Leave", "vce"),
                        Map.entry("Dashboard", "v"), Map.entry("Companies", "v"), Map.entry("Departments", "v"), Map.entry("Teams", "v"),
                        Map.entry("Employees", "v"), Map.entry("Skills Matrix", "v"), Map.entry("Calendars", "v"),
                        Map.entry("Capacity", "v"), Map.entry("Reports", "v"), Map.entry("AI Capture", "v")));
    }

    /** Adds a role once, unless one with that name exists. can: module → v(iew) c(reate) e(dit) d(elete) a(ssign); never approve. */
    private void starterRole(String flag, String name, String description, String home, Map<String, String> can) {
        if (settings.existsById(flag)) return;
        if (roleRepository.findByNameIgnoreCase(name).isEmpty()) {
            Role r = new Role();
            r.setName(name);
            r.setDescription(description);
            r.setType("Custom Role");
            r.setStatus("Active");
            r.setUserCount(0);
            r.setHomePage(home);
            List<Map<String, Object>> perms = new ArrayList<>();
            for (String m : MODULES) {
                String a = can.getOrDefault(m, "");
                perms.add(perm(m, a.contains("v"), a.contains("c"), a.contains("e"), a.contains("d"), a.contains("a"), false));
            }
            r.setPermissions(perms);
            r.setCreatedAt(new Date());
            r.setUpdatedAt(r.getCreatedAt());
            roleRepository.save(r);
            log.info("Added the {} starter role.", name);
        }
        setting(flag, "done");
    }

    /**
     * One-time default operating company. Only added when the company table is empty (an install that already has
     * companies is left alone); admins can rename or delete it afterwards and it won't come back.
     */
    private void seedDefaultCompany() {
        String name = defaultCompanyName == null || defaultCompanyName.isBlank() ? "Sparkflows" : defaultCompanyName.trim();
        if (!settings.existsById(COMPANY_SEED)) {
            if (companyRepository.count() == 0) {
                com.sparkflows.swos.entity.Company c = new com.sparkflows.swos.entity.Company();
                c.setName(name);
                c.setType("Operating company");
                c.setDescription("Default company created at first startup. Rename or edit it under Organization → Companies.");
                c.setSlaPercent(100.0);
                c.setSlaStatus("Healthy");
                c = companyRepository.save(c);
                setting(DEFAULT_COMPANY_KEY, c.getId());
                log.info("Added the default company \"{}\".", name);
            }
            setting(COMPANY_SEED, "done");
        }
        // Installs that already had companies: the default is the one with the configured name, if any.
        if (!settings.existsById(DEFAULT_COMPANY_KEY))
            companyRepository.findFirstByNameIgnoreCase(name).ifPresent(c -> setting(DEFAULT_COMPANY_KEY, c.getId()));
    }

    private void setting(String key, String value) {
        com.sparkflows.swos.entity.AppSetting s = new com.sparkflows.swos.entity.AppSetting();
        s.setSettingKey(key);
        s.setValue(value);
        s.setUpdatedByName("startup");
        s.setUpdatedAt(java.time.LocalDateTime.now());
        settings.save(s);
    }

    private static Map<String, Object> perm(String module, boolean view, boolean create, boolean edit, boolean delete, boolean assign, boolean approve) {
        Map<String, Object> p = new LinkedHashMap<>();
        p.put("module", module); p.put("view", view); p.put("create", create); p.put("edit", edit);
        p.put("delete", delete); p.put("assign", assign); p.put("approve", approve);
        return p;
    }
}
