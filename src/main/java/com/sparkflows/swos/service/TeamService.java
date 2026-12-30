package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.*;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Teams. People belong to one by its name (User.team, Engineer.squad), so renaming a team renames it on them too. */
@Service
@RequiredArgsConstructor
public class TeamService {

    private final TeamRepository teamRepository;
    private final UserRepository users;
    private final EngineerRepository employees;
    private final InvitationRepository invitations;
    private final WorkItemRepository workItems;
    private final ProjectRepository projects;
    private final DepartmentRepository departments;
    private final CompanyRepository companies;
    private final ProjectService projectService;
    private final CapacityService capacityService;

    public Page<Team> getAllTeams(Pageable pageable) { return teamRepository.findAll(pageable); }

    public Optional<Team> getTeamById(String id) { return teamRepository.findById(id); }

    // ---------- the Teams page ----------

    public record ProjectRef(String id, String code, String name) {}
    /** open, late, blocked: unfinished work items assigned to its members. */
    public record Row(String id, String name, String badge, String badgeColor, String leadName, String leadRole, String department, String entity,
                      List<String> members, List<ProjectRef> projects, int open, int late, int blocked) {}
    /** people, departments and companies are suggestions for the form. */
    public record Overview(List<Row> teams, int peopleInTeams, List<String> withoutTeam, List<String> people, List<String> departments, List<String> companies) {}

    /** A person with an account, on the Employees page, or both (same email). */
    record Person(String userId, String name, String team, String department) {}

    @Transactional(readOnly = true)
    public Overview overview() {
        LocalDate today = LocalDate.now();
        List<Person> people = people();
        Map<String, List<Person>> byTeam = people.stream().collect(Collectors.groupingBy(p -> key(p.team())));
        Map<String, List<WorkItem>> open = workItems.findAll().stream().filter(w -> !WorkItemService.isGeneral(w) && !"Done".equals(w.getStatus()) && w.getAssigneeId() != null)
                .collect(Collectors.groupingBy(WorkItem::getAssigneeId));
        List<Project> allProjects = projects.findAll();
        List<Team> teams = teamRepository.findAll();
        List<Row> rows = teams.stream().map(t -> {
            List<Person> members = byTeam.getOrDefault(key(t.getName()), List.of());
            List<WorkItem> work = members.stream().filter(p -> p.userId() != null).flatMap(p -> open.getOrDefault(p.userId(), List.of()).stream()).toList();
            List<ProjectRef> in = allProjects.stream().filter(p -> p.getTeams() != null && p.getTeams().stream().anyMatch(x -> x != null && t.getId().equals(x.get("id"))))
                    .map(p -> new ProjectRef(p.getId(), p.getCode(), p.getName())).sorted(Comparator.comparing(ProjectRef::name, String.CASE_INSENSITIVE_ORDER)).toList();
            return new Row(t.getId(), t.getName(), t.getBadge(), t.getBadgeColor(), lead(t, "name"), lead(t, "role"), t.getDepartment(), t.getEntity(),
                    names(members), in, work.size(), (int) work.stream().filter(w -> CompanyTrackerService.isLate(w, today)).count(),
                    (int) work.stream().filter(w -> "Blocked".equals(w.getStatus())).count());
        }).sorted(Comparator.comparing(Row::name, String.CASE_INSENSITIVE_ORDER)).toList();
        Set<String> known = teams.stream().map(t -> key(t.getName())).collect(Collectors.toSet());
        List<Person> without = people.stream().filter(p -> !known.contains(key(p.team()))).toList();
        return new Overview(rows, people.size() - without.size(), names(without), names(people).stream().distinct().toList(),
                sorted(departments.findAll().stream().map(Department::getName)), sorted(companies.findAll().stream().map(Company::getName)));
    }

    // ---------- a project's teams ----------

    /** Team id to number of people. A person is in one team at most, so sizes of different teams add up. */
    @Transactional(readOnly = true)
    public Map<String, Long> sizes() {
        Map<String, Long> byName = people().stream().collect(Collectors.groupingBy(p -> key(p.team()), Collectors.counting()));
        return teamRepository.findAll().stream().collect(Collectors.toMap(Team::getId, t -> byName.getOrDefault(key(t.getName()), 0L)));
    }

    /** Weeks looked ahead, the current one included; the same as the Capacity page starts with. */
    static final int WEEKS = 6;

    /**
     * weekBooked/weekHours: this week; booked/hours: the next WEEKS weeks. Booked is planned work from every project, hours are working
     * hours after days off, both for members with an account (withAccount). notPlanned: their open items with no due date or estimate,
     * so not in booked. open, late, blocked: their unfinished items on this project.
     */
    public record TeamLoad(int withAccount, double weekBooked, double weekHours, double booked, double hours, int notPlanned, int open, int late, int blocked) {}
    /** missing: the team was deleted but is still listed on the project; load is null then. */
    public record ProjectTeam(String id, String name, boolean missing, String leadName, String leadRole, String department, int people, TeamLoad load) {}
    /** outside, unassigned: the project's unfinished items held by someone in none of these teams, or by nobody. */
    public record ProjectTeams(int weeks, List<ProjectTeam> teams, int outside, int unassigned) {}

    /** Totals per team only: who is how busy stays on the Capacity page, which has its own permission. */
    @Transactional(readOnly = true)
    public ProjectTeams forProject(String idOrCode) {
        Project project = projectService.findById(idOrCode);
        CapacityService.Snapshot snap = capacityService.snapshot(WEEKS, 0);
        Map<String, List<Person>> byTeam = people().stream().collect(Collectors.groupingBy(p -> key(p.team())));
        Set<String> inTeams = new HashSet<>(), seen = new HashSet<>();
        List<ProjectTeam> out = new ArrayList<>();
        for (Map<String, Object> ref : project.getTeams() == null ? List.<Map<String, Object>>of() : project.getTeams()) {
            String id = ref == null ? null : Objects.toString(ref.get("id"), null);
            if (id == null || !seen.add(id)) continue;
            Team t = teamRepository.findById(id).orElse(null);
            if (t == null) {
                out.add(new ProjectTeam(id, Objects.toString(ref.get("name"), id), true, null, null, null, 0, null));
                continue;
            }
            List<Person> members = byTeam.getOrDefault(key(t.getName()), List.of());
            Set<String> ids = members.stream().map(Person::userId).filter(Objects::nonNull).collect(Collectors.toSet());
            inTeams.addAll(ids);
            out.add(new ProjectTeam(id, t.getName(), false, lead(t, "name"), lead(t, "role"), t.getDepartment(), members.size(), load(ids, snap, project.getId())));
        }
        List<CapacityService.Item> items = snap.items().stream().filter(i -> project.getId().equals(i.projectId())).toList();
        return new ProjectTeams(WEEKS, out, (int) items.stream().filter(i -> i.assigneeId() != null && !inTeams.contains(i.assigneeId())).count(),
                (int) items.stream().filter(i -> i.assigneeId() == null).count());
    }

    static TeamLoad load(Set<String> members, CapacityService.Snapshot snap, String projectId) {
        double weekBooked = 0, weekHours = 0, booked = 0, hours = 0;
        for (CapacityService.Load l : snap.loads()) {
            if (!members.contains(l.userId())) continue;
            for (int i = snap.pastWeeks(); i < l.capacity().size(); i++) {
                booked += l.planned().get(i);
                hours += l.capacity().get(i);
                if (i == snap.pastWeeks()) { weekBooked += l.planned().get(i); weekHours += l.capacity().get(i); }
            }
        }
        List<CapacityService.Item> theirs = snap.items().stream().filter(i -> i.assigneeId() != null && members.contains(i.assigneeId())).toList();
        List<CapacityService.Item> here = theirs.stream().filter(i -> projectId.equals(i.projectId())).toList();
        return new TeamLoad(members.size(), round(weekBooked), round(weekHours), round(booked), round(hours), (int) theirs.stream().filter(i -> !i.scheduled()).count(),
                here.size(), (int) here.stream().filter(CapacityService.Item::overdue).count(), (int) here.stream().filter(i -> "Blocked".equals(i.status())).count());
    }

    private static double round(double d) { return Math.round(d * 10) / 10.0; }

    List<Person> people() {
        List<Person> out = new ArrayList<>();
        List<User> accounts = users.findAll();
        Map<String, Engineer> byEmail = new HashMap<>();
        for (Engineer e : employees.findAll()) {
            boolean account = !key(e.getEmail()).isEmpty() && accounts.stream().anyMatch(u -> key(u.getEmail()).equals(key(e.getEmail())));
            if (account) byEmail.put(key(e.getEmail()), e);
            else if (!key(e.getName()).isEmpty()) out.add(new Person(null, e.getName().strip(), e.getSquad(), e.getDepartment()));
        }
        for (User u : accounts) {
            if ("Inactive".equalsIgnoreCase(u.getStatus())) continue;
            Engineer e = byEmail.get(key(u.getEmail()));
            out.add(new Person(u.getId(), CurrentUserResolver.displayName(u), key(u.getTeam()).isEmpty() && e != null ? e.getSquad() : u.getTeam(),
                    key(u.getDepartment()).isEmpty() && e != null ? e.getDepartment() : u.getDepartment()));
        }
        return out;
    }

    static List<String> names(List<Person> l) { return l.stream().map(Person::name).filter(Objects::nonNull).sorted(String.CASE_INSENSITIVE_ORDER).toList(); }
    static List<String> sorted(Stream<String> s) { return s.filter(x -> x != null && !x.isBlank()).distinct().sorted(String.CASE_INSENSITIVE_ORDER).toList(); }
    /** Older teams were saved with "Unassigned" when no lead was given. */
    private static String lead(Team t, String field) {
        String name = t.getLead() == null ? null : Objects.toString(t.getLead().get("name"), "");
        return name == null || name.isBlank() || "Unassigned".equals(name) ? null : Objects.toString(t.getLead().get(field), null);
    }
    static String key(String s) { return s == null ? "" : s.strip().toLowerCase(Locale.ROOT); }

    // ---------- writes ----------

    @Transactional
    public Team createTeam(Team team) {
        team.setName(name(team.getName(), null));
        if (team.getBadge() == null) team.setBadge("");
        if (team.getBadgeColor() == null) team.setBadgeColor("indigo");
        if (team.getDepartment() == null) team.setDepartment("");
        if (team.getEntity() == null) team.setEntity("");
        // Never the id of an existing team: saving would overwrite it.
        team.setId("pod-" + UUID.randomUUID().toString().substring(0, 8));
        return teamRepository.save(team);
    }

    @Transactional
    public Team updateTeam(String id, Team in) {
        Team t = teamRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Team not found"));
        if (in.getName() != null) {
            String to = name(in.getName(), id), from = key(t.getName());
            if (!to.equals(t.getName())) rename(from, to);
            t.setName(to);
        }
        if (in.getBadge() != null) t.setBadge(in.getBadge());
        if (in.getBadgeColor() != null) t.setBadgeColor(in.getBadgeColor());
        if (in.getLead() != null) t.setLead(in.getLead());
        if (in.getDepartment() != null) t.setDepartment(in.getDepartment());
        if (in.getEntity() != null) t.setEntity(in.getEntity());
        if (in.getHeadcount() != null) t.setHeadcount(in.getHeadcount());
        if (in.getCapacity() != null) t.setCapacity(in.getCapacity());
        if (in.getVelocity() != null) t.setVelocity(in.getVelocity());
        if (in.getReliability() != null) t.setReliability(in.getReliability());
        if (in.getWorkMix() != null) t.setWorkMix(in.getWorkMix());
        if (in.getAttention() != null) t.setAttention(in.getAttention());
        return teamRepository.save(t);
    }

    public void deleteTeam(String id) { teamRepository.deleteById(id); }

    private String name(String raw, String id) {
        String n = raw == null ? "" : raw.strip();
        if (n.isEmpty() || n.length() > 120) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Give the team a name of up to 120 characters");
        if (teamRepository.findAll().stream().anyMatch(t -> key(t.getName()).equals(key(n)) && !t.getId().equals(id)))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "There's already a team called " + n);
        return n;
    }

    private void rename(String from, String to) {
        if (from.isEmpty()) return;
        List<User> us = users.findAll().stream().filter(u -> key(u.getTeam()).equals(from)).toList();
        us.forEach(u -> u.setTeam(to));
        users.saveAll(us);
        List<Engineer> es = employees.findAll().stream().filter(e -> key(e.getSquad()).equals(from)).toList();
        es.forEach(e -> e.setSquad(to));
        employees.saveAll(es);
        List<Invitation> is = invitations.findAll().stream().filter(i -> i.getAcceptedAt() == null && key(i.getTeam()).equals(from)).toList();
        is.forEach(i -> i.setTeam(to));
        invitations.saveAll(is);
    }
}
