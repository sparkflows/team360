package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.AppSetting;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.WorkActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.repository.AppSettingRepository;
import com.sparkflows.swos.repository.ProjectRepository;
import com.sparkflows.swos.repository.WorkActivityRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.repository.WorkTimerRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Timesheet activities. Administrators keep the list; whoever creates or edits a project ticks the ones its team may use.
 * Once a project has any, every time entry on its work items must name one of them ({@link #forEntry}). Projects without
 * any, and general activities (meetings, training…), work as before.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class WorkActivityService {

    private static final String SEED = "seed.workActivities";
    private static final int MAX_NAME = 80, MAX_CATEGORY = 60, MAX_DESCRIPTION = 500;

    /** Starter list, added once: category, then its activities. */
    private static final List<List<String>> DEFAULTS = List.of(
            List.of("Development", "Requirement analysis", "Technical design", "Coding", "Code review", "Unit testing", "Bug fixing", "Deployment & release", "Technical documentation"),
            List.of("Testing", "Test planning", "Test case writing", "Manual testing", "Test automation", "Bug verification"),
            List.of("Design", "User research", "Wireframes & prototypes", "Visual design", "Design review"),
            List.of("Project management", "Project planning", "Project meetings", "Client communication", "Status reporting"),
            List.of("Support & maintenance", "Issue investigation", "Customer support", "Monitoring & maintenance"));

    private final WorkActivityRepository activities;
    private final ProjectRepository projects;
    private final WorkItemTimeEntryRepository time;
    private final WorkTimerRepository timers;
    private final AppSettingRepository settings;

    /** projects: how many use it. used: it has time or a project, so it can only be archived. */
    public record View(String id, String name, String category, String description, boolean active, int projects, double loggedHours, boolean used) {}
    public record Choice(String id, String name, String category) {}

    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void seed() {
        if (settings.existsById(SEED)) return;
        if (activities.count() == 0) {
            for (List<String> c : DEFAULTS) for (String name : c.subList(1, c.size())) save(new WorkActivity(), name, c.get(0), null);
            log.info("Added the starter timesheet activities.");
        }
        AppSetting s = new AppSetting();
        s.setSettingKey(SEED);
        s.setValue("done");
        s.setUpdatedByName("startup");
        s.setUpdatedAt(LocalDateTime.now());
        settings.save(s);
    }

    // ---------- the list ----------

    /** The hours are everyone's, so they're 0 for readers who may only see their own. */
    @Transactional(readOnly = true)
    public List<View> list(boolean everyonesHours) {
        Map<String, Long> inProjects = projects.findAll().stream().flatMap(p -> idsOf(p).stream()).collect(Collectors.groupingBy(Function.identity(), Collectors.counting()));
        Map<String, Double> hours = new HashMap<>();
        for (Object[] r : time.hoursByActivity()) hours.put((String) r[0], ((Number) r[1]).doubleValue());
        return sorted(activities.findAll()).map(a -> {
            int n = inProjects.getOrDefault(a.getId(), 0L).intValue();
            return new View(a.getId(), a.getName(), a.getCategory(), a.getDescription(), a.isActive(), n, everyonesHours ? hours.getOrDefault(a.getId(), 0.0) : 0, n > 0 || hours.containsKey(a.getId()));
        }).toList();
    }

    /** Project id → what its team may log time as. Projects without activities aren't in it. */
    @Transactional(readOnly = true)
    public Map<String, List<Choice>> byProject() {
        List<WorkActivity> all = sorted(activities.findAll()).toList();
        String general = settings.findById(WorkItemService.GENERAL_PROJECT_KEY).map(AppSetting::getValue).map(Object::toString).orElse("");
        Map<String, List<Choice>> out = new HashMap<>();
        for (Project p : projects.findAll()) {
            if (p.getId().equals(general)) continue;   // general activities never need one
            Set<String> ids = Set.copyOf(idsOf(p));
            List<Choice> c = all.stream().filter(a -> ids.contains(a.getId())).map(a -> new Choice(a.getId(), a.getName(), a.getCategory())).toList();
            if (!c.isEmpty()) out.put(p.getId(), c);
        }
        return out;
    }

    @Transactional
    public void create(String name, String category, String description) { save(new WorkActivity(), name, category, description); }

    /** Null keeps a field. A new name or category also shows on time already logged, except on submitted timesheets. */
    @Transactional
    public void update(String id, String name, String category, String description, Boolean active) {
        WorkActivity a = find(id);
        if (active != null) a.setActive(active);
        save(a, name == null ? a.getName() : name, category == null ? a.getCategory() : category, description == null ? a.getDescription() : description);
        time.renameActivity(a.getId(), a.getName(), a.getCategory());
    }

    @Transactional
    public void delete(String id) {
        WorkActivity a = find(id);
        if (projects.findAll().stream().anyMatch(p -> idsOf(p).contains(id)) || time.existsByActivityId(id) || timers.existsByActivityId(id)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "\"" + a.getName() + "\" is used by a project or has time logged; archive it instead");
        }
        activities.delete(a);
    }

    // ---------- projects ----------

    /** The ids to store for a project: known and not repeated. An archived one is only accepted if the project already had it. */
    public List<String> forProject(List<String> wanted, List<String> before) {
        if (wanted == null) return List.of();
        Map<String, WorkActivity> known = activities.findAll().stream().collect(Collectors.toMap(WorkActivity::getId, Function.identity()));
        List<String> out = wanted.stream().filter(Objects::nonNull).distinct().toList();
        for (String id : out) {
            WorkActivity a = known.get(id);
            if (a == null) bad("One of the chosen activities no longer exists. Reload the page and choose again.");
            if (!a.isActive() && (before == null || !before.contains(id))) bad("\"" + a.getName() + "\" is archived and can't be added to a project");
        }
        return out;
    }

    /** Names for the project's history. */
    public String names(List<String> ids) {
        if (ids == null || ids.isEmpty()) return null;
        return sorted(activities.findAllById(ids)).map(WorkActivity::getName).collect(Collectors.joining(", "));
    }

    // ---------- time entries ----------

    /**
     * The activity to store on a time entry for this item, or null when its project doesn't use them. 400 when one is
     * needed and missing, or isn't the project's. kept: the entry's own activity, still fine after the project dropped it.
     */
    @Transactional(readOnly = true)
    public WorkActivity forEntry(WorkItem item, String activityId, String kept) {
        String id = activityId == null || activityId.isBlank() ? null : activityId;
        if (!needsActivity(item, projects.findById(Objects.toString(item.getProjectId(), "")).orElse(null))) {
            if (id == null) return null;
            if (!id.equals(kept)) bad(item.getCode() + " doesn't take an activity: its project has none");
            return find(id);
        }
        Project p = projects.findById(item.getProjectId()).orElseThrow();
        if (id == null) bad("Choose an activity: time on " + p.getName() + " must be logged against one of its activities");
        if (!id.equals(kept) && !idsOf(p).contains(id)) bad("That activity isn't one of " + p.getName() + "'s activities. Choose another.");
        return find(id);
    }

    static boolean needsActivity(WorkItem item, Project p) {
        return item != null && !WorkItemService.isGeneral(item) && p != null && !idsOf(p).isEmpty();
    }

    static List<String> idsOf(Project p) { return p.getActivityIds() == null ? List.of() : p.getActivityIds(); }

    // ---------- helpers ----------

    private void save(WorkActivity a, String name, String category, String description) {
        String n = text(name, "Name", MAX_NAME), c = text(category, "Category", MAX_CATEGORY), d = description == null ? "" : description.strip();
        if (d.length() > MAX_DESCRIPTION) bad("Description must be at most " + MAX_DESCRIPTION + " characters");
        List<WorkActivity> others = activities.findAll().stream().filter(x -> !x.getId().equals(a.getId())).toList();
        // Same category typed in another case joins the existing one.
        String cat = others.stream().map(WorkActivity::getCategory).filter(c::equalsIgnoreCase).findFirst().orElse(c);
        if (others.stream().anyMatch(x -> x.getName().equalsIgnoreCase(n) && x.getCategory().equalsIgnoreCase(cat))) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "There's already an activity called \"" + n + "\" in " + cat);
        }
        a.setName(n);
        a.setCategory(cat);
        a.setDescription(d.isEmpty() ? null : d);
        if (a.getCreatedAt() == null) a.setCreatedAt(LocalDateTime.now());
        activities.saveAndFlush(a);
    }

    private WorkActivity find(String id) {
        return activities.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Activity not found"));
    }

    /** By category, then in the order they were added (the order the work usually happens in the starter list). */
    private static java.util.stream.Stream<WorkActivity> sorted(Collection<WorkActivity> l) {
        return l.stream().sorted(Comparator.comparing(WorkActivity::getCategory, String.CASE_INSENSITIVE_ORDER)
                .thenComparing(WorkActivity::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())).thenComparing(WorkActivity::getName, String.CASE_INSENSITIVE_ORDER));
    }

    private static String text(String s, String what, int max) {
        String t = s == null ? "" : s.strip();
        if (t.isEmpty()) bad(what + " is required");
        if (t.length() > max) bad(what + " must be at most " + max + " characters");
        return t;
    }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
