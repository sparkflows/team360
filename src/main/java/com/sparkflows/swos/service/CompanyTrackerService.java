package com.sparkflows.swos.service;

import com.sparkflows.swos.config.DataSeeder;
import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;
import java.util.stream.Collectors;

import static com.sparkflows.swos.service.RecurringJobService.blankToNull;

/**
 * The company tracker (replaces the Excel one): the weekly plan by area, the project board and the overview built from
 * them. Plan entries are ordinary work items with an area and the week they were first planned for, so an unfinished one
 * shows up in every later week by itself; nothing is copied.
 */
@Service
@RequiredArgsConstructor
public class CompanyTrackerService {

    public static final String PROJECT_KEY = "company.projectId", PROJECT_NAME = "Company Activities";
    private static final String AREA_SEED = "seed.planAreas";
    private static final List<String> AREAS = List.of("Sales", "Customer Projects", "Solutions", "Engineering", "QA", "Operations", "Marketing");
    static final List<String> KINDS = List.of("POC", "Customer", "Internal"), HEALTH = List.of("Green", "Yellow", "Red");
    /** A project's health needs confirming at least this often. */
    static final int STALE_DAYS = 14;
    private static final int MAX_IMPORT = 500;

    private final PlanAreaRepository areas;
    private final ProjectTrackingRepository tracking;
    private final ProjectRepository projects;
    private final WorkItemRepository workItems;
    private final WorkItemMemberRepository members;
    private final UserRepository users;
    private final AppSettingRepository settings;
    private final CompanyRepository companies;
    private final RecurringJobRepository jobs;
    private final ProjectService projectService;
    private final WorkItemService workItemService;
    private final WorkItemMemberService memberService;
    private final RecurringJobService jobService;
    private final ProjectActivityService activity;

    public record Item(String id, String code, String title, String status, String priority, String assigneeId, String assigneeName, List<String> team,
                       String projectCode, String projectName, String areaId, String areaName, LocalDate dueDate, LocalDate completedOn, LocalDate planWeek, long weeksCarried) {}
    public record Plan(LocalDate week, LocalDate currentWeek, List<PlanArea> areas, List<Item> items) {}
    /** flagged: needs attention. misleading: its health says fine (or nothing) but the facts don't. */
    public record ProjectRow(String id, String code, String name, LocalDate endDate, ProjectTracking tracking, int open, int late, int blocked,
                             List<String> warnings, boolean flagged, boolean misleading) {}
    public record AreaSummary(String id, String name, String ownerName, int open, int late, int blocked, int doneThisWeek) {}
    public record Overview(LocalDate today, LocalDate week, List<Item> late, List<Item> blocked, List<Item> dueThisWeek, int doneThisWeek, List<Item> doneLastWeek,
                           List<ProjectRow> projects, int projectCount, List<RecurringJobService.View> missedJobs, int jobCount, List<AreaSummary> areas) {}
    public record Person(String id, String name) {}

    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void seed() {
        if (settings.existsById(AREA_SEED)) return;
        if (areas.count() == 0) for (String a : AREAS) newArea(a);
        mark(AREA_SEED, "done");
    }

    // ---------- areas ----------

    @Transactional(readOnly = true)
    public List<PlanArea> areas() { return areas.findAllByOrderByPositionAscNameAsc(); }

    @Transactional
    public PlanArea saveArea(String id, String name, String ownerId) {
        String n = blankToNull(name);
        if (n == null || n.length() > 80) bad("Give the area a name of up to 80 characters");
        if (areas().stream().anyMatch(a -> a.getName().equalsIgnoreCase(n) && !a.getId().equals(id))) bad("There's already an area called " + n);
        String[] owner = RecurringJobService.person(users, ownerId, null);
        PlanArea a = id == null ? newArea(n) : areas.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Area not found"));
        a.setName(n);
        a.setOwnerId(owner[0]);
        a.setOwnerName(owner[1]);
        return areas.save(a);
    }

    @Transactional
    public void deleteArea(String id) {
        long used = workItems.countByAreaId(id) + jobs.countByAreaId(id);
        if (used > 0) throw new ResponseStatusException(HttpStatus.CONFLICT, "This area still has " + used + " plan items or regular jobs. Move them first, or rename the area.");
        areas.deleteById(id);
    }

    private PlanArea newArea(String name) {
        PlanArea a = new PlanArea();
        a.setName(name);
        a.setPosition(areas().stream().mapToInt(PlanArea::getPosition).max().orElse(0) + 1);
        return areas.save(a);
    }

    // ---------- weekly plan ----------

    /** This week or an earlier one: what was planned by then and not finished before it. A later one: only what's planned for it. */
    @Transactional(readOnly = true)
    public Plan plan(LocalDate anyDay) {
        LocalDate current = TimesheetLock.weekStart(LocalDate.now()), week = anyDay == null ? current : TimesheetLock.weekStart(anyDay);
        List<WorkItem> in = workItems.findByPlanWeekIsNotNull().stream().filter(w -> inWeek(w, week, current)).toList();
        return new Plan(week, current, areas(), items(in, week));
    }

    static boolean inWeek(WorkItem w, LocalDate week, LocalDate current) {
        if (week.isAfter(current)) return week.equals(w.getPlanWeek()) && w.getCompletedAt() == null;
        return !w.getPlanWeek().isAfter(week) && (w.getCompletedAt() == null || !w.getCompletedAt().toLocalDate().isBefore(week));
    }

    public record NewItem(String title, String areaId, String assigneeId, LocalDate dueDate, String projectId, LocalDate week) {}

    @Transactional
    public Item add(NewItem n) {
        WorkItem w = new WorkItem();
        w.setTitle(n.title());
        w.setType("Task");
        w.setPriority("P2");
        w.setAssigneeId(blankToNull(n.assigneeId()));
        w.setDueDate(n.dueDate());
        w.setProjectId(blankToNull(n.projectId()) == null ? builtInProject().getId() : n.projectId());
        requireArea(n.areaId());
        WorkItem saved = workItemService.create(w);
        LocalDate week = place(saved, n.areaId(), n.week());
        return items(List.of(saved), week).get(0);
    }

    /** Puts an existing work item in the plan, or moves it to another area. The week it was first planned for is kept. */
    @Transactional
    public Item put(String itemId, String areaId, LocalDate week) {
        WorkItem w = workItemService.findById(itemId);
        if (WorkItemService.isGeneral(w)) bad("General activities can't be planned");
        if (w.getPlanWeek() == null && "Done".equals(w.getStatus())) bad(w.getCode() + " is already done");
        requireArea(areaId);
        return items(List.of(w), place(w, areaId, w.getPlanWeek() != null ? w.getPlanWeek() : week)).get(0);
    }

    @Transactional
    public void takeOut(String itemId) {
        WorkItem w = workItemService.findById(itemId);
        w.setAreaId(null);
        w.setPlanWeek(null);
        workItems.save(w);
    }

    private LocalDate place(WorkItem w, String areaId, LocalDate day) {
        LocalDate week = TimesheetLock.weekStart(day == null ? LocalDate.now() : day);
        w.setAreaId(areaId);
        w.setPlanWeek(week);
        workItems.save(w);
        return week;
    }

    private void requireArea(String id) { if (id == null || !areas.existsById(id)) bad("Choose an area"); }

    private List<Item> items(List<WorkItem> list, LocalDate week) {
        Map<String, String> names = areas().stream().collect(Collectors.toMap(PlanArea::getId, PlanArea::getName));
        Set<String> ids = list.stream().map(WorkItem::getId).collect(Collectors.toSet());
        Map<String, List<String>> team = new HashMap<>();
        for (WorkItemMember m : members.findAll()) if (ids.contains(m.getWorkItemId())) team.computeIfAbsent(m.getWorkItemId(), k -> new ArrayList<>()).add(m.getUserId() + "\n" + m.getUserName());
        return list.stream().sorted(Comparator.comparing((WorkItem w) -> "Done".equals(w.getStatus()))
                        .thenComparing(WorkItem::getDueDate, Comparator.nullsLast(Comparator.naturalOrder())).thenComparing(WorkItem::getTitle, String.CASE_INSENSITIVE_ORDER))
                .map(w -> new Item(w.getId(), w.getCode(), w.getTitle(), w.getStatus(), w.getPriority(), w.getAssigneeId(), w.getAssigneeName(),
                        team.getOrDefault(w.getId(), List.of()).stream().filter(m -> !m.startsWith(w.getAssigneeId() + "\n")).map(m -> m.substring(m.indexOf('\n') + 1)).toList(),
                        w.getProjectCode(), w.getProjectName(), w.getAreaId(), names.get(w.getAreaId()), w.getDueDate(),
                        w.getCompletedAt() == null ? null : w.getCompletedAt().toLocalDate(), w.getPlanWeek(),
                        w.getPlanWeek() == null ? 0 : Math.max(0, ChronoUnit.WEEKS.between(w.getPlanWeek(), week)))).toList();
    }

    /** Holds plan items that don't belong to a project. Made when first needed. */
    private Project builtInProject() {
        Optional<Project> found = settings.findById(PROJECT_KEY).flatMap(s -> projects.findById(Objects.toString(s.getValue(), "")));
        if (found.isPresent()) return found.get();
        Project p = blankProject(PROJECT_NAME);
        p.setDescription("Built-in project for company tracker items that don't belong to another project.");
        Project saved = projectService.create(p);
        mark(PROJECT_KEY, saved.getId());
        return saved;
    }

    private Project blankProject(String name) {
        Project p = new Project();
        p.setName(name);
        p.setStatus("Active");
        settings.findById(DataSeeder.DEFAULT_COMPANY_KEY).flatMap(s -> companies.findById(Objects.toString(s.getValue(), ""))).ifPresent(c -> {
            p.setCompanyId(c.getId());
            p.setCompanyName(c.getName());
        });
        return p;
    }

    // ---------- projects ----------

    @Transactional(readOnly = true)
    public List<ProjectRow> projects(boolean closed) { return projectRows(realItems()).stream().filter(p -> Boolean.TRUE.equals(p.tracking().getClosed()) == closed).toList(); }

    private List<WorkItem> realItems() { return workItems.findAll().stream().filter(w -> !WorkItemService.isGeneral(w)).toList(); }

    private List<ProjectRow> projectRows(List<WorkItem> all) {
        LocalDate today = LocalDate.now();
        Set<String> builtIn = new HashSet<>();
        for (String k : List.of(PROJECT_KEY, WorkItemService.GENERAL_PROJECT_KEY)) settings.findById(k).ifPresent(s -> builtIn.add(s.getValue()));
        Map<String, ProjectTracking> tracked = tracking.findAll().stream().collect(Collectors.toMap(ProjectTracking::getProjectId, t -> t));
        Map<String, List<WorkItem>> open = all.stream().filter(w -> !"Done".equals(w.getStatus())).collect(Collectors.groupingBy(WorkItem::getProjectId));
        return projects.findAll().stream().filter(p -> !builtIn.contains(p.getId()))
                .map(p -> row(p, tracked.getOrDefault(p.getId(), new ProjectTracking()), open.getOrDefault(p.getId(), List.of()), today))
                .sorted(Comparator.comparing(ProjectRow::flagged).reversed().thenComparing(ProjectRow::name, String.CASE_INSENSITIVE_ORDER)).toList();
    }

    static ProjectRow row(Project p, ProjectTracking t, List<WorkItem> open, LocalDate today) {
        int late = (int) open.stream().filter(w -> isLate(w, today)).count(), blocked = (int) open.stream().filter(w -> "Blocked".equals(w.getStatus())).count();
        List<String> w = new ArrayList<>();
        if (late > 0) w.add(late + (late == 1 ? " late item" : " late items"));
        if (blocked > 0) w.add(blocked + (blocked == 1 ? " blocked item" : " blocked items"));
        if (p.getEndDate() != null && p.getEndDate().isBefore(today)) w.add("Past its end date");
        long days = t.getUpdatedAt() == null ? 0 : ChronoUnit.DAYS.between(t.getUpdatedAt().toLocalDate(), today);
        if (t.getHealth() != null && days > STALE_DAYS) w.add("No update for " + days + " days");
        boolean closed = Boolean.TRUE.equals(t.getClosed()), admitted = "Yellow".equals(t.getHealth()) || "Red".equals(t.getHealth());
        return new ProjectRow(p.getId(), p.getCode(), p.getName(), p.getEndDate(), t, open.size(), late, blocked, w,
                !closed && (admitted || !w.isEmpty()), !closed && !admitted && !w.isEmpty());
    }

    static boolean isLate(WorkItem w, LocalDate today) { return !"Done".equals(w.getStatus()) && w.getDueDate() != null && w.getDueDate().isBefore(today); }

    /** Saving counts as confirming it's still right, even when nothing changed. */
    @Transactional
    public ProjectRow track(String projectId, ProjectTracking in, User by) {
        Project p = projectService.findById(projectId);
        if (blankToNull(in.getKind()) != null && !KINDS.contains(in.getKind())) bad("Type must be one of " + KINDS);
        if (blankToNull(in.getHealth()) != null && !HEALTH.contains(in.getHealth())) bad("Health must be one of " + HEALTH);
        if (in.getRegion() != null && in.getRegion().length() > 60) bad("The region can have at most 60 characters");
        if (in.getNextStep() != null && in.getNextStep().length() > 5000) bad("The next step can have at most 5000 characters");
        String[] manager = RecurringJobService.person(users, in.getManagerId(), in.getManagerName()), lead = RecurringJobService.person(users, in.getLeadId(), in.getLeadName()),
                reviewer = RecurringJobService.person(users, in.getReviewerId(), in.getReviewerName());
        ProjectTracking t = tracking.findById(p.getId()).orElseGet(ProjectTracking::new);
        Map<String, Object> changes = new LinkedHashMap<>();
        change(changes, "Health", t.getHealth(), blankToNull(in.getHealth()));
        change(changes, "Next step", t.getNextStep(), blankToNull(in.getNextStep()));
        change(changes, "Project manager", t.getManagerName(), manager[1]);
        change(changes, "Lead", t.getLeadName(), lead[1]);
        change(changes, "Reviewer", t.getReviewerName(), reviewer[1]);
        change(changes, "Type", t.getKind(), blankToNull(in.getKind()));
        change(changes, "Region", t.getRegion(), blankToNull(in.getRegion()));
        change(changes, "Closed", Boolean.TRUE.equals(t.getClosed()) ? "Yes" : "No", Boolean.TRUE.equals(in.getClosed()) ? "Yes" : "No");
        t.setProjectId(p.getId());
        t.setKind(blankToNull(in.getKind()));
        t.setRegion(blankToNull(in.getRegion()));
        t.setManagerId(manager[0]);
        t.setManagerName(manager[1]);
        t.setLeadId(lead[0]);
        t.setLeadName(lead[1]);
        t.setReviewerId(reviewer[0]);
        t.setReviewerName(reviewer[1]);
        t.setHealth(blankToNull(in.getHealth()));
        t.setNextStep(blankToNull(in.getNextStep()));
        t.setClosed(Boolean.TRUE.equals(in.getClosed()) ? true : null);
        t.setUpdatedAt(LocalDateTime.now());
        t.setUpdatedByName(CurrentUserResolver.displayName(by));
        tracking.save(t);
        if (!changes.isEmpty()) activity.record(p.getId(), "PROJECT_TRACKING_UPDATED", p.getId(),
                t.getUpdatedByName() + " updated the company tracker (" + String.join(", ", changes.keySet()) + ")", Map.of("changes", changes));
        return row(p, t, workItems.findByProjectIdOrderByCreatedAtDesc(p.getId()).stream().filter(w -> !"Done".equals(w.getStatus())).toList(), LocalDate.now());
    }

    private static void change(Map<String, Object> out, String field, String from, String to) {
        if (Objects.equals(from, to)) return;
        Map<String, Object> c = new LinkedHashMap<>();
        c.put("from", shorten(from));
        c.put("to", shorten(to));
        out.put(field, c);
    }
    private static String shorten(String s) { return s != null && s.length() > 1000 ? s.substring(0, 997) + "..." : s; }

    // ---------- overview ----------

    @Transactional(readOnly = true)
    public Overview overview(User me) {
        LocalDate today = LocalDate.now(), week = TimesheetLock.weekStart(today), end = week.plusDays(6);
        List<WorkItem> all = realItems(), open = all.stream().filter(w -> !"Done".equals(w.getStatus())).toList();
        List<WorkItem> late = open.stream().filter(w -> isLate(w, today)).toList(), blocked = open.stream().filter(w -> "Blocked".equals(w.getStatus())).toList();
        List<WorkItem> now = doneIn(all, week), before = doneIn(all, week.minusWeeks(1));
        List<ProjectRow> board = projectRows(all).stream().filter(p -> !Boolean.TRUE.equals(p.tracking().getClosed())).toList();
        List<RecurringJobService.View> regular = jobService.list(me, false).stream().filter(j -> j.job().isActive()).toList();
        List<AreaSummary> sums = areas().stream().map(a -> new AreaSummary(a.getId(), a.getName(), a.getOwnerName(), in(a, open), in(a, late), in(a, blocked), in(a, now))).toList();
        return new Overview(today, week, items(late, week), items(blocked, week),
                items(open.stream().filter(w -> w.getDueDate() != null && !w.getDueDate().isBefore(today) && !w.getDueDate().isAfter(end)).toList(), week),
                now.size(), items(before, week), board.stream().filter(ProjectRow::flagged).toList(), board.size(),
                regular.stream().filter(j -> j.state().equals("Missed")).toList(), regular.size(), sums);
    }

    private static int in(PlanArea a, List<WorkItem> list) { return (int) list.stream().filter(w -> a.getId().equals(w.getAreaId())).count(); }
    private static List<WorkItem> doneIn(List<WorkItem> all, LocalDate week) {
        return all.stream().filter(w -> "Done".equals(w.getStatus()) && w.getCompletedAt() != null && TimesheetLock.weekStart(w.getCompletedAt().toLocalDate()).equals(week)).toList();
    }

    /** Active users, for pickers. */
    @Transactional(readOnly = true)
    public List<Person> people() {
        return users.findAll().stream().filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus())).map(u -> new Person(u.getId(), CurrentUserResolver.displayName(u)))
                .sorted(Comparator.comparing(Person::name, String.CASE_INSENSITIVE_ORDER)).toList();
    }

    // ---------- import from the Excel tracker ----------

    public record ImportProject(String name, String description, LocalDate endDate, ProjectTracking tracking) {}
    /** area: a name, created when new. projectName: a project here or in the same import; none = the built-in one. */
    public record ImportItem(String title, String area, String projectName, List<String> people, LocalDate dueDate, String status, String description, LocalDate week) {}
    public record ImportJob(String area, RecurringJob job) {}
    public record Import(List<ImportProject> projects, List<ImportItem> items, List<ImportJob> jobs) {}
    public record Imported(int projects, int projectsUpdated, int items, int jobs, List<String> skipped) {}

    /** All or nothing. Whatever is already here (by name, or by title within an area) is skipped, so running it twice adds nothing twice. */
    @Transactional
    public Imported importAll(Import in, User by) {
        List<ImportProject> ps = in.projects() == null ? List.of() : in.projects();
        List<ImportItem> is = in.items() == null ? List.of() : in.items();
        List<ImportJob> js = in.jobs() == null ? List.of() : in.jobs();
        if (ps.isEmpty() && is.isEmpty() && js.isEmpty()) bad("Choose something to import");
        if (ps.size() + is.size() + js.size() > MAX_IMPORT) bad("At most " + MAX_IMPORT + " rows at once");
        List<String> skipped = new ArrayList<>();
        int np = 0, nu = 0, ni = 0, nj = 0;

        Map<String, String> projectIds = new HashMap<>();
        projects.findAll().forEach(p -> projectIds.put(key(p.getName()), p.getId()));
        for (ImportProject p : ps) {
            String existing = projectIds.get(key(p.name()));
            if (existing != null) {   // already here: only fill in what the tracker follows, and only if nobody has yet
                if (tracking.existsById(existing) || p.tracking() == null) skipped.add("Project " + p.name());
                else { at("Project " + p.name(), () -> track(existing, p.tracking(), by)); nu++; }
                continue;
            }
            Project n = blankProject(p.name());
            n.setDescription(blankToNull(p.description()));
            n.setEndDate(p.endDate());
            String id = at("Project " + p.name(), () -> {
                String made = projectService.create(n).getId();
                track(made, p.tracking() == null ? new ProjectTracking() : p.tracking(), by);
                return made;
            });
            projectIds.put(key(p.name()), id);
            np++;
        }

        Map<String, String> areaIds = new HashMap<>();
        areas().forEach(a -> areaIds.put(key(a.getName()), a.getId()));
        Set<String> have = new HashSet<>();
        workItems.findByPlanWeekIsNotNull().forEach(w -> have.add(w.getAreaId() + "|" + key(w.getTitle())));
        for (ImportItem i : is) {
            String area = areaId(areaIds, i.area());
            if (area == null) bad("\"" + i.title() + "\" has no area");
            if (!have.add(area + "|" + key(i.title()))) { skipped.add("Item " + i.title()); continue; }
            String project = blankToNull(i.projectName()) == null ? null : projectIds.get(key(i.projectName()));
            if (project == null && blankToNull(i.projectName()) != null) bad("\"" + i.title() + "\": there's no project called " + i.projectName());
            at(i.title(), () -> {
                WorkItem w = new WorkItem();
                w.setTitle(i.title());
                w.setDescription(blankToNull(i.description()));
                w.setType("Task");
                w.setPriority("P2");
                w.setStatus(i.status());
                w.setDueDate(i.dueDate());
                w.setProjectId(project == null ? builtInProject().getId() : project);
                List<String> people = i.people() == null ? List.of() : i.people().stream().filter(Objects::nonNull).distinct().toList();
                w.setAssigneeId(people.isEmpty() ? null : people.get(0));
                WorkItem saved = workItemService.create(w);
                LocalDate week = place(saved, area, i.week());
                if (saved.getCompletedAt() != null) {   // finished in its own week, not today
                    LocalDateTime then = week.plusDays(4).atTime(17, 0);
                    if (then.isBefore(saved.getCompletedAt())) saved.setCompletedAt(then);
                }
                for (String person : people.stream().skip(1).toList()) memberService.add(saved.getId(), person, by);
                return null;
            });
            ni++;
        }

        Set<String> haveJobs = new HashSet<>();
        jobs.findAll().forEach(j -> haveJobs.add(key(j.getTitle())));
        for (ImportJob j : js) {
            String title = j.job() == null ? null : j.job().getTitle();
            if (j.job() == null) bad("A regular job is empty");
            if (!haveJobs.add(key(title))) { skipped.add("Regular job " + title); continue; }
            at("Regular job " + title, () -> {
                LocalDate last = j.job().getLastRunOn();
                Boolean ok = j.job().getLastOk();
                j.job().setAreaId(areaId(areaIds, j.area()));
                j.job().setActive(true);
                RecurringJob saved = jobService.save(null, j.job());
                if (last != null) jobService.done(saved.getId(), last, !Boolean.FALSE.equals(ok), "From the Excel tracker", by);
                return null;
            });
            nj++;
        }
        return new Imported(np, nu, ni, nj, skipped);
    }

    private String areaId(Map<String, String> ids, String name) {
        String n = blankToNull(name);
        if (n == null) return null;
        if (n.length() > 80) bad("The area name \"" + n + "\" is too long");
        return ids.computeIfAbsent(key(n), k -> newArea(n).getId());
    }

    /** Runs one row, naming it if it fails. */
    private static <T> T at(String what, java.util.function.Supplier<T> row) {
        try { return row.get(); }
        catch (ResponseStatusException e) { throw new ResponseStatusException(e.getStatusCode(), what + ": " + e.getReason()); }
    }

    private static String key(String s) { return s == null ? "" : s.strip().toLowerCase(Locale.ROOT); }

    private void mark(String key, String value) {
        AppSetting s = new AppSetting();
        s.setSettingKey(key);
        s.setValue(value);
        s.setUpdatedByName("startup");
        s.setUpdatedAt(LocalDateTime.now());
        settings.save(s);
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
