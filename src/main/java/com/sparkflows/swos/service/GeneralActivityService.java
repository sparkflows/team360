package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.AppSetting;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.repository.AppSettingRepository;
import com.sparkflows.swos.repository.ProjectRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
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

/**
 * General activities: standing, non-project tasks (meetings, team building, training, …) that everyone can log time
 * against on their timesheet. Each is a work item flagged {@code general} in the built-in "General Activities" project
 * (accounting model OpEx), so timesheets, approvals, history and reports handle the time like any other. They're
 * unassigned, have no estimate, and are left out of planning views. Archiving (status Done) hides one from pickers
 * while keeping its logged time.
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class GeneralActivityService {

    public static final String PROJECT_NAME = "General Activities";
    private static final String SEED_KEY = "seed.generalActivities";
    private static final String COMPANY_LINK_KEY = "seed.generalActivities.company";
    private static final int MAX_TITLE = 120, MAX_DESCRIPTION = 1000;

    /** Starter activities, created once. Admins can rename, archive or add more. */
    private static final List<String[]> DEFAULTS = List.of(
            new String[]{"Meetings", "Stand-ups, planning, reviews, retrospectives and other internal meetings"},
            new String[]{"Team building", "Team building exercises, offsites and social events"},
            new String[]{"Training & learning", "Courses, workshops, conferences and self-study"},
            new String[]{"Hiring & interviews", "Interviews, take-home reviews and hiring discussions"},
            new String[]{"Administration", "Internal admin, email, tooling and other non-project work"});

    private final AppSettingRepository settings;
    private final ProjectRepository projectRepository;
    private final ProjectService projectService;
    private final WorkItemService workItemService;
    private final WorkItemRepository workItemRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final com.sparkflows.swos.repository.CompanyRepository companyRepository;

    public record Activity(String id, String code, String title, String description, boolean active, double loggedHours,
                           LocalDateTime createdAt) {}

    // ---------- startup ----------

    @EventListener(ApplicationReadyEvent.class)
    @Transactional
    public void seed() {
        Project p = project();
        linkDefaultCompany(p);
        if (settings.existsById(SEED_KEY)) return;
        for (String[] d : DEFAULTS) {
            boolean exists = workItemRepository.findByProjectIdOrderByCreatedAtDesc(p.getId()).stream()
                    .anyMatch(w -> WorkItemService.isGeneral(w) && w.getTitle().equalsIgnoreCase(d[0]));
            if (!exists) newActivity(p, d[0], d[1]);
        }
        mark(SEED_KEY, "done");
        log.info("Added the default general activities.");
    }

    /** The built-in project, created on first use (and again if someone removed it from the database). */
    @Transactional
    public Project project() {
        Optional<Project> existing = settings.findById(WorkItemService.GENERAL_PROJECT_KEY)
                .flatMap(s -> projectRepository.findById(Objects.toString(s.getValue(), "")));
        if (existing.isPresent()) return existing.get();
        Project p = new Project();
        p.setName(PROJECT_NAME);
        Optional<com.sparkflows.swos.entity.Company> company = defaultCompany();
        p.setCompanyId(company.map(com.sparkflows.swos.entity.Company::getId).orElse(null));
        p.setCompanyName(company.map(com.sparkflows.swos.entity.Company::getName).orElse("Internal"));
        p.setDescription("Built-in project for non-project time: meetings, team building, training and other general "
                + "activities. Managed in Administration → General Activities.");
        p.setStatus("Active");
        p.setAccountingModel("OpEx");
        Project saved = projectService.create(p);
        mark(WorkItemService.GENERAL_PROJECT_KEY, saved.getId());
        return saved;
    }

    /** The default company (DataSeeder stores its id in app_settings), if it still exists. */
    private Optional<com.sparkflows.swos.entity.Company> defaultCompany() {
        return settings.findById(com.sparkflows.swos.config.DataSeeder.DEFAULT_COMPANY_KEY)
                .flatMap(s -> companyRepository.findById(Objects.toString(s.getValue(), "")));
    }

    /**
     * One-time: a General Activities project created before companies were linked (no company id) gets the default
     * company. Runs once, so an admin's later change of the project's company is kept.
     */
    private void linkDefaultCompany(Project p) {
        if (settings.existsById(COMPANY_LINK_KEY)) return;
        Optional<com.sparkflows.swos.entity.Company> company = defaultCompany();
        if (company.isEmpty()) return; // try again next startup, once a default company exists
        if (p.getCompanyId() == null || p.getCompanyId().isBlank()) {
            p.setCompanyId(company.get().getId());
            p.setCompanyName(company.get().getName());
            p.setUpdatedAt(LocalDateTime.now());
            projectRepository.save(p);
            log.info("Linked the {} project to the default company \"{}\".", PROJECT_NAME, company.get().getName());
        }
        mark(COMPANY_LINK_KEY, "done");
    }

    // ---------- reads ----------

    @Transactional
    public List<Activity> list(boolean includeArchived, com.sparkflows.swos.security.HoursView hours) {
        Project p = project();
        List<WorkItem> items = workItemRepository.findByProjectIdOrderByCreatedAtDesc(p.getId()).stream()
                .filter(WorkItemService::isGeneral)
                .filter(w -> includeArchived || !"Done".equals(w.getStatus()))
                .sorted(Comparator.comparing((WorkItem w) -> "Done".equals(w.getStatus())).thenComparing(w -> w.getTitle().toLowerCase(Locale.ROOT)))
                .toList();
        return items.stream().map(hours::item).map(GeneralActivityService::view).toList();
    }

    // ---------- writes (admin only; checked by the controller) ----------

    @Transactional
    public Activity create(String title, String description) {
        Project p = project();
        String t = cleanTitle(title);
        assertUnique(p, t, null);
        return view(newActivity(p, t, cleanDescription(description)));
    }

    @Transactional
    public Activity update(String id, String title, String description, Boolean active) {
        WorkItem w = find(id);
        if (title != null) {
            String t = cleanTitle(title);
            assertUnique(project(), t, w.getId());
            w.setTitle(t);
        }
        if (description != null) w.setDescription(cleanDescription(description));
        if (active != null) {
            boolean wasActive = !"Done".equals(w.getStatus());
            if (active != wasActive) {
                w.setStatus(active ? "To Do" : "Done");
                w.setCompletedAt(active ? null : LocalDateTime.now());
            }
        }
        w.setUpdatedAt(LocalDateTime.now());
        return view(workItemRepository.save(w));
    }

    /** Only an activity nobody has logged time on can be deleted; otherwise archive it to keep the history. */
    @Transactional
    public void delete(String id) {
        WorkItem w = find(id);
        if (!timeRepository.findByWorkItemIdOrderByDateDescCreatedAtDesc(w.getId()).isEmpty()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Time has been logged on \"" + w.getTitle() + "\"; archive it instead");
        }
        workItemRepository.delete(w);
    }

    // ---------- helpers ----------

    private WorkItem newActivity(Project p, String title, String description) {
        WorkItem w = new WorkItem();
        w.setProjectId(p.getId());
        w.setTitle(title);
        w.setDescription(description);
        w.setType("Task");
        w.setPriority("P3");
        w.setStatus("To Do");
        return workItemService.createGeneral(w);
    }

    private WorkItem find(String idOrCode) {
        WorkItem w = workItemService.findById(idOrCode);
        if (!WorkItemService.isGeneral(w)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "General activity not found: " + idOrCode);
        return w;
    }

    private void assertUnique(Project p, String title, String exceptId) {
        boolean clash = workItemRepository.findByProjectIdOrderByCreatedAtDesc(p.getId()).stream()
                .anyMatch(w -> WorkItemService.isGeneral(w) && !w.getId().equals(exceptId) && w.getTitle().equalsIgnoreCase(title));
        if (clash) throw new ResponseStatusException(HttpStatus.CONFLICT, "There's already a general activity called \"" + title + "\"");
    }

    private static String cleanTitle(String title) {
        String t = title == null ? "" : title.strip();
        if (t.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name is required");
        if (t.length() > MAX_TITLE) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Name must be at most " + MAX_TITLE + " characters");
        return t;
    }

    private static String cleanDescription(String d) {
        String t = d == null ? "" : d.strip();
        if (t.length() > MAX_DESCRIPTION) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Description must be at most " + MAX_DESCRIPTION + " characters");
        return t.isEmpty() ? null : t;
    }

    private void mark(String key, String value) {
        AppSetting s = settings.findById(key).orElseGet(AppSetting::new);
        s.setSettingKey(key);
        s.setValue(value);
        s.setUpdatedByName("startup");
        s.setUpdatedAt(LocalDateTime.now());
        settings.save(s);
    }

    private static Activity view(WorkItem w) {
        return new Activity(w.getId(), w.getCode(), w.getTitle(), w.getDescription(), !"Done".equals(w.getStatus()),
                w.getLoggedHours() == null ? 0 : w.getLoggedHours(), w.getCreatedAt());
    }
}
