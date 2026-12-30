package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;

import static com.sparkflows.swos.service.TeamService.key;
import static com.sparkflows.swos.service.TeamService.names;
import static com.sparkflows.swos.service.TeamService.sorted;

/** What the Companies, Departments and Employees pages show, worked out from projects, people and work items. */
@Service
@RequiredArgsConstructor
public class OrganizationService {

    private final TeamService teamService;
    private final CapacityService capacityService;
    private final CompanyRepository companies;
    private final DepartmentRepository departments;
    private final TeamRepository teams;
    private final ProjectRepository projects;
    private final WorkItemRepository workItems;
    private final EngineerRepository employees;
    private final UserRepository users;
    private final SkillRepository skills;
    private final UserSkillRepository userSkills;

    /** Unfinished work items. */
    public record Work(int open, int late, int blocked) {}

    private List<WorkItem> openItems() {
        return workItems.findAll().stream().filter(w -> !WorkItemService.isGeneral(w) && !"Done".equals(w.getStatus())).toList();
    }

    private static Work work(Stream<WorkItem> items) {
        LocalDate today = LocalDate.now();
        List<WorkItem> l = items.toList();
        return new Work(l.size(), (int) l.stream().filter(w -> CompanyTrackerService.isLate(w, today)).count(), (int) l.stream().filter(w -> "Blocked".equals(w.getStatus())).count());
    }

    // ---------- companies ----------

    public record CompanyRow(String id, String name, String type, String description, String headName, String headTitle, String jurisdiction,
                             String taxNexus, String currency, String compliance, List<TeamService.ProjectRef> projects, List<String> teams, Work work) {}
    public record Companies(List<CompanyRow> companies, List<String> people) {}

    @Transactional(readOnly = true)
    public Companies companies() {
        List<Project> allProjects = projects.findAll();
        List<Team> allTeams = teams.findAll();
        List<WorkItem> open = openItems();
        List<CompanyRow> rows = companies.findAll().stream().map(c -> {
            List<TeamService.ProjectRef> ps = allProjects.stream().filter(p -> c.getId().equals(p.getCompanyId())).map(p -> new TeamService.ProjectRef(p.getId(), p.getCode(), p.getName()))
                    .sorted(Comparator.comparing(p -> Objects.toString(p.name(), ""), String.CASE_INSENSITIVE_ORDER)).toList();
            Set<String> ids = ps.stream().map(TeamService.ProjectRef::id).collect(Collectors.toSet());
            Map<?, ?> head = c.getPersonnel() != null && c.getPersonnel().get("unitHead") instanceof Map<?, ?> m ? m : Map.of();
            Map<String, Object> meta = c.getMeta() == null ? Map.of() : c.getMeta();
            return new CompanyRow(c.getId(), c.getName(), text(c.getType()), text(c.getDescription()), text(head.get("name")), text(head.get("title")), text(meta.get("jurisdiction")),
                    text(meta.get("taxNexus")), text(meta.get("primaryCurrency")), text(meta.get("auditStatus")), ps,
                    sorted(allTeams.stream().filter(t -> !key(c.getName()).isEmpty() && key(t.getEntity()).equals(key(c.getName()))).map(Team::getName)),
                    work(open.stream().filter(w -> ids.contains(w.getProjectId()))));
        }).sorted(Comparator.comparing(c -> Objects.toString(c.name(), ""), String.CASE_INSENSITIVE_ORDER)).toList();
        return new Companies(rows, names(teamService.people()).stream().distinct().toList());
    }

    // ---------- departments ----------

    /** work: unfinished items assigned to its people. */
    public record DepartmentRow(String id, String name, String code, String category, String description, String leadName, String leadTitle,
                                List<String> people, List<String> teams, Work work) {}
    /** people: suggestions for the form. withoutDepartment: not in any department listed. */
    public record Departments(List<DepartmentRow> departments, int peopleInDepartments, List<String> withoutDepartment, List<String> people) {}

    @Transactional(readOnly = true)
    public Departments departments() {
        List<TeamService.Person> people = teamService.people();
        List<Team> allTeams = teams.findAll();
        List<WorkItem> open = openItems();
        List<Department> all = departments.findAll();
        List<DepartmentRow> rows = all.stream().map(d -> {
            String k = key(d.getName());
            List<TeamService.Person> in = people.stream().filter(p -> !k.isEmpty() && key(p.department()).equals(k)).toList();
            Set<String> ids = in.stream().map(TeamService.Person::userId).filter(Objects::nonNull).collect(Collectors.toSet());
            // Older departments were saved with "Unassigned" when no head was given.
            String lead = d.getLead() == null || "Unassigned".equals(d.getLead().get("name")) ? null : text(d.getLead().get("name"));
            return new DepartmentRow(d.getId(), d.getName(), text(d.getCode()), text(d.getCategory()), text(d.getDescription()), lead, lead == null ? null : text(d.getLead().get("title")),
                    names(in), sorted(allTeams.stream().filter(t -> !k.isEmpty() && key(t.getDepartment()).equals(k)).map(Team::getName)),
                    work(open.stream().filter(w -> w.getAssigneeId() != null && ids.contains(w.getAssigneeId()))));
        }).sorted(Comparator.comparing(d -> Objects.toString(d.name(), ""), String.CASE_INSENSITIVE_ORDER)).toList();
        Set<String> known = all.stream().map(d -> key(d.getName())).filter(k -> !k.isEmpty()).collect(Collectors.toSet());
        List<TeamService.Person> without = people.stream().filter(p -> !known.contains(key(p.department()))).toList();
        return new Departments(rows, people.size() - without.size(), names(without), names(people).stream().distinct().toList());
    }

    // ---------- employees ----------

    /** Hours booked against working hours; from the Capacity page's numbers. */
    public record Load(double booked, double hours) {}
    /**
     * account: "active", "inactive" or null when they can't sign in. Department, team and manager come from the user account when it has
     * them (fromAccount names those fields): they decide who sees and approves someone's timesheets, so only Users may change them.
     * week is null when the viewer may not see Capacity, or the person has no active account.
     */
    public record EmployeeRow(String id, String name, String email, String role, String employmentType, String department, String team, String manager,
                              List<String> fromAccount, String account, Work work, Load week) {}
    /** Someone who can sign in but has no employee record. */
    public record AccountOnly(String name, String email, String department, String team) {}
    /** departments, teams and people are suggestions for the forms. */
    public record Employees(List<EmployeeRow> employees, List<AccountOnly> accountsOnly, List<String> departments, List<String> teams, List<String> people) {}

    /** What the viewer may see beyond the employee records themselves. */
    public record Sees(boolean capacity, boolean workItems, boolean skills, boolean create) {}

    @Transactional(readOnly = true)
    public Employees employees(Sees sees) {
        List<User> accounts = users.findAll();
        CapacityService.Snapshot snap = sees.capacity() ? capacityService.snapshot(1, 0) : null;
        List<WorkItem> open = openItems();
        List<Engineer> all = employees.findAll();
        List<EmployeeRow> rows = all.stream().map(e -> row(e, accounts, open, snap)).sorted(Comparator.comparing(EmployeeRow::name, String.CASE_INSENSITIVE_ORDER)).toList();
        Set<String> emails = all.stream().map(e -> key(e.getEmail())).collect(Collectors.toSet());
        List<AccountOnly> only = !sees.create() ? List.of() : accounts.stream().filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()) && !emails.contains(key(u.getEmail())))
                .map(u -> new AccountOnly(CurrentUserResolver.displayName(u), u.getEmail(), text(u.getDepartment()), text(u.getTeam())))
                .sorted(Comparator.comparing(AccountOnly::name, String.CASE_INSENSITIVE_ORDER)).toList();
        return new Employees(rows, only, sorted(departments.findAll().stream().map(Department::getName)), sorted(teams.findAll().stream().map(Team::getName)),
                names(teamService.people()).stream().distinct().toList());
    }

    private static User account(Engineer e, List<User> accounts) {
        return key(e.getEmail()).isEmpty() ? null : accounts.stream().filter(u -> key(u.getEmail()).equals(key(e.getEmail()))).findFirst().orElse(null);
    }

    private static EmployeeRow row(Engineer e, List<User> accounts, List<WorkItem> open, CapacityService.Snapshot snap) {
        User u = account(e, accounts);
        List<String> from = new ArrayList<>();
        String department = text(e.getDepartment()), team = text(e.getSquad()), manager = e.getManager() == null ? null : text(e.getManager().getName());
        if (u != null && text(u.getDepartment()) != null) { department = text(u.getDepartment()); from.add("department"); }
        if (u != null && text(u.getTeam()) != null) { team = text(u.getTeam()); from.add("team"); }
        if (u != null && text(u.getManager()) != null) { manager = managerName(u.getManager(), accounts); from.add("manager"); }
        boolean active = u != null && !"Inactive".equalsIgnoreCase(u.getStatus());
        Load week = snap == null || !active ? null : snap.loads().stream().filter(l -> l.userId().equals(u.getId())).findFirst()
                .map(l -> new Load(l.planned().get(0), l.capacity().get(0))).orElse(null);
        return new EmployeeRow(e.getId(), Objects.toString(text(e.getName()), "No name"), text(e.getEmail()), text(e.getRole()), text(e.getEmploymentType()), department, team, manager, from,
                u == null ? null : active ? "active" : "inactive", work(u == null ? Stream.empty() : open.stream().filter(w -> u.getId().equals(w.getAssigneeId()))), week);
    }

    /** User.manager is free text: a user's id, email or name (see TimesheetService.isManagedBy). */
    static String managerName(String raw, List<User> accounts) {
        String m = key(raw);
        return accounts.stream().filter(a -> key(a.getId()).equals(m) || key(a.getEmail()).equals(m)).findFirst().map(CurrentUserResolver::displayName).orElse(raw.strip());
    }

    // ---------- one employee ----------

    public record Ref(String id, String name) {}
    public record Task(String id, String code, String title, String status, String priority, LocalDate dueDate, boolean late, String projectName) {}
    public record SkillLevel(String name, int level) {}
    public record Week(LocalDate start, double booked, double hours) {}
    /** managerId: the manager's own employee record, if any. tasks, skills and weeks are null when the viewer may not see that module. */
    public record Profile(EmployeeRow employee, String managerId, List<Ref> reports, List<Task> tasks, List<SkillLevel> skills, List<Week> weeks) {}

    @Transactional(readOnly = true)
    public Profile profile(Engineer e, Sees sees) {
        LocalDate today = LocalDate.now();
        List<User> accounts = users.findAll();
        List<WorkItem> open = openItems();
        CapacityService.Snapshot snap = sees.capacity() ? capacityService.snapshot(TeamService.WEEKS, 0) : null;
        List<EmployeeRow> all = employees.findAll().stream().map(x -> row(x, accounts, open, snap)).toList();
        EmployeeRow me = all.stream().filter(r -> r.id().equals(e.getId())).findFirst().orElseThrow();
        User u = account(e, accounts);
        List<Task> tasks = !sees.workItems() ? null : u == null ? List.of() : open.stream().filter(w -> u.getId().equals(w.getAssigneeId()))
                .sorted(Comparator.comparing(WorkItem::getDueDate, Comparator.nullsLast(Comparator.naturalOrder())))
                .map(w -> new Task(w.getId(), w.getCode(), w.getTitle(), w.getStatus(), w.getPriority(), w.getDueDate(), CompanyTrackerService.isLate(w, today), w.getProjectName())).toList();
        Map<String, String> skillNames = skills.findAll().stream().filter(Skill::isActive).collect(Collectors.toMap(Skill::getId, Skill::getName));
        List<SkillLevel> levels = !sees.skills() ? null : u == null ? List.of() : userSkills.findAll().stream().filter(s -> u.getId().equals(s.getUserId()) && skillNames.containsKey(s.getSkillId()))
                .map(s -> new SkillLevel(skillNames.get(s.getSkillId()), s.getLevel())).sorted(Comparator.comparing(SkillLevel::level).reversed().thenComparing(SkillLevel::name)).toList();
        List<Week> weeks = me.week() == null ? null : snap.loads().stream().filter(l -> l.userId().equals(u.getId())).findFirst().map(l -> {
            List<Week> out = new ArrayList<>();
            for (int i = 0; i < snap.weeks().size(); i++) out.add(new Week(snap.weeks().get(i), l.planned().get(i), l.capacity().get(i)));
            return out;
        }).orElse(null);
        return new Profile(me, me.manager() == null ? null : all.stream().filter(r -> key(r.name()).equals(key(me.manager())) && !r.id().equals(me.id())).map(EmployeeRow::id).findFirst().orElse(null),
                all.stream().filter(r -> key(r.manager()).equals(key(me.name())) && !r.id().equals(me.id())).map(r -> new Ref(r.id(), r.name())).sorted(Comparator.comparing(Ref::name, String.CASE_INSENSITIVE_ORDER)).toList(),
                tasks, levels, weeks);
    }

    private static String text(Object o) { String s = o == null ? "" : o.toString().strip(); return s.isEmpty() ? null : s; }
}
