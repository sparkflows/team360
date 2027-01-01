package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemType;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkItemTypeRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class WorkItemService {

    public static final List<String> BUILT_IN_TYPES = List.of("Task", "Story", "Bug");
    public static final List<String> STATUSES = List.of("To Do", "In Progress", "In Review", "Blocked", "Done");
    public static final Set<String> PRIORITIES = Set.of("P0", "P1", "P2", "P3");
    private static final double MAX_HOURS = 10_000;

    private final WorkItemRepository workItemRepository;
    private final com.sparkflows.swos.repository.WorkItemMemberRepository memberRepository;
    private final WorkItemTypeRepository workItemTypeRepository;
    private final UserRepository userRepository;
    private final ProjectService projectService;
    private final RequirementService requirementService;
    private final ProjectActivityService activityService;
    private final com.sparkflows.swos.repository.MilestoneRepository milestoneRepository;
    private final com.sparkflows.swos.repository.NotificationRepository notificationRepository;
    private final NotificationService notifications;
    private final com.sparkflows.swos.repository.WorkItemCommentRepository commentRepository;
    private final com.sparkflows.swos.repository.WorkItemTimeEntryRepository timeRepository;
    private final com.sparkflows.swos.repository.WorkItemDependencyRepository dependencyRepository;
    private final com.sparkflows.swos.repository.WorkItemEstimateVoteRepository voteRepository;
    private final com.sparkflows.swos.repository.WorkItemEstimationRoundRepository roundRepository;
    private final com.sparkflows.swos.repository.AppSettingRepository appSettingRepository;
    private final com.sparkflows.swos.repository.WorkItemAttachmentRepository attachmentRepository;
    private final com.sparkflows.swos.repository.WorkItemAttachmentDataRepository attachmentDataRepository;

    // ---------- reads ----------

    public List<WorkItem> findAll(String projectIdOrCode, String requirementIdOrCode) {
        List<WorkItem> all;
        if (requirementIdOrCode != null && !requirementIdOrCode.isBlank()) {
            all = workItemRepository.findByRequirementIdOrderByCreatedAtDesc(requirementService.findById(requirementIdOrCode).getId());
        } else if (projectIdOrCode != null && !projectIdOrCode.isBlank()) {
            all = workItemRepository.findByProjectIdOrderByCreatedAtDesc(projectService.findById(projectIdOrCode).getId());
        } else {
            all = workItemRepository.findAllByOrderByCreatedAtDesc();
        }
        return all.stream().filter(w -> !isGeneral(w)).toList();   // general activities aren't planned work
    }

    /** A standing non-project activity (see WorkItem.general). */
    public static boolean isGeneral(WorkItem w) {
        return w != null && Boolean.TRUE.equals(w.getGeneral());
    }

    /** Key of the app setting holding the built-in General Activities project's id. */
    public static final String GENERAL_PROJECT_KEY = "general.projectId";

    public boolean isGeneralProject(String projectId) {
        return projectId != null && appSettingRepository.findById(GENERAL_PROJECT_KEY).map(s -> projectId.equals(s.getValue())).orElse(false);
    }

    private static final String GENERAL_MANAGED = "This is a general activity; manage it in Administration → General Activities";

    private void refuseGeneral(WorkItem w) {
        if (isGeneral(w)) bad(GENERAL_MANAGED);
    }

    public WorkItem findById(String idOrCode) {
        return workItemRepository.findById(idOrCode)
                .or(() -> workItemRepository.findByCode(idOrCode))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Work item not found: " + idOrCode));
    }

    /** Built-in types plus any configured under Administration → Work Item Types (by name, de-duplicated). */
    public List<String> types() {
        LinkedHashSet<String> out = new LinkedHashSet<>(BUILT_IN_TYPES);
        Set<String> lower = BUILT_IN_TYPES.stream().map(String::toLowerCase).collect(Collectors.toSet());
        for (WorkItemType t : workItemTypeRepository.findAll()) {
            String name = t.getName() == null ? null : t.getName().trim();
            if (name != null && !name.isEmpty() && lower.add(name.toLowerCase())) out.add(name);
        }
        return new ArrayList<>(out);
    }

    // ---------- writes ----------

    @Transactional
    public WorkItem create(WorkItem payload) {
        return create(payload, false);
    }

    /** Only for GeneralActivityService: creates a general activity in the General Activities project. */
    @Transactional
    public WorkItem createGeneral(WorkItem payload) {
        return create(payload, true);
    }

    /** Only for BuildService: a bug found while testing a build (which must be in the payload's project). */
    @Transactional
    public WorkItem createBug(WorkItem payload, String buildId, Optional<User> reporter) {
        WorkItem saved = create(payload, false);
        saved.setFoundInBuildId(buildId);
        reporter.ifPresent(u -> {
            saved.setReporterId(u.getId());
            saved.setReporterName(com.sparkflows.swos.security.CurrentUserResolver.displayName(u));
        });
        return workItemRepository.save(saved);
    }

    private WorkItem create(WorkItem payload, boolean general) {
        payload.setId(null);
        payload.setGeneral(general ? Boolean.TRUE : null);
        payload.setAreaId(null);   // managed by the company tracker
        payload.setPlanWeek(null);
        payload.setReporterId(null);   // set by createBug, never by the client
        payload.setReporterName(null);
        payload.setFoundInBuildId(null);
        if (payload.getStatus() == null || payload.getStatus().isBlank()) payload.setStatus("To Do");
        Project project = resolveProject(payload.getProjectId());
        if (!general && isGeneralProject(project.getId())) bad("The General Activities project only holds general activities; add them in Administration → General Activities");
        normalizeAndValidate(payload, project);
        if (payload.getMilestoneId() != null && !payload.getMilestoneId().isBlank()) {
            if (milestoneRepository.findById(payload.getMilestoneId()).filter(m -> m.getProjectId().equals(project.getId())).isEmpty())
                bad("Milestone not found in this project");
        } else payload.setMilestoneId(null);
        payload.setCode(generateCode());
        LocalDateTime now = LocalDateTime.now();
        payload.setCreatedAt(now);
        payload.setUpdatedAt(now);
        payload.setCompletedAt("Done".equals(payload.getStatus()) ? now : null);
        WorkItem saved = workItemRepository.save(payload);
        activityService.record(project.getId(), "WORK_ITEM_CREATED", saved.getId(),
                "Added " + saved.getType().toLowerCase() + " " + saved.getCode() + ": " + saved.getTitle()
                        + (saved.getRequirementCode() != null ? " (for " + saved.getRequirementCode() + ")" : ""),
                Map.of("workItem", Map.of("code", saved.getCode(), "status", saved.getStatus(), "priority", saved.getPriority())));
        if (saved.getAssigneeId() != null) notifications.assigned(saved);
        return saved;
    }

    /** Full replacement of editable fields (including status). */
    @Transactional
    public WorkItem update(String idOrCode, WorkItem payload) {
        WorkItem existing = findById(idOrCode);
        refuseGeneral(existing);
        String oldProjectId = existing.getProjectId();
        Map<String, Object> beforeKeys = compareKeys(existing);
        Map<String, String> beforeDisplay = display(existing);

        // Validate the detached payload BEFORE touching the managed entity: the lookups in
        // normalizeAndValidate run queries, and Hibernate auto-flushes a half-updated managed
        // entity first, turning a missing required field into a 500 instead of a clear 400.
        if (payload.getStatus() == null || payload.getStatus().isBlank()) payload.setStatus(existing.getStatus());
        Project project = resolveProject(payload.getProjectId());
        if (isGeneralProject(project.getId())) bad("Work items can't be moved into the General Activities project");
        normalizeAndValidate(payload, project);

        existing.setProjectId(payload.getProjectId());
        existing.setProjectCode(payload.getProjectCode());
        existing.setProjectName(payload.getProjectName());
        existing.setRequirementId(payload.getRequirementId());
        existing.setRequirementCode(payload.getRequirementCode());
        existing.setTitle(payload.getTitle());
        existing.setDescription(payload.getDescription());
        existing.setType(payload.getType());
        existing.setStatus(payload.getStatus());
        existing.setPriority(payload.getPriority());
        existing.setAssigneeId(payload.getAssigneeId());
        existing.setAssigneeName(payload.getAssigneeName());
        existing.setEstimateHours(payload.getEstimateHours());
        existing.setLoggedHours(payload.getLoggedHours());
        existing.setStartDate(payload.getStartDate());
        existing.setDueDate(payload.getDueDate());
        // milestoneId isn't part of the full replacement (it's managed by the milestones API), but a milestone
        // belongs to one project, so moving the item drops the link. Same for the build a bug was found in.
        if (!project.getId().equals(oldProjectId)) {
            existing.setMilestoneId(null);
            existing.setFoundInBuildId(null);
        }
        return saveChanges(existing, beforeKeys, beforeDisplay, oldProjectId, project);
    }

    public static final int MAX_BULK = 500;
    public static final int MAX_BATCH_CREATE = 100;

    /**
     * Creates several work items at once, all-or-nothing: each row goes through the normal create path
     * (validation, codes, activity log); any invalid row rolls back the whole batch and the error says which row.
     */
    @Transactional
    public List<WorkItem> createBatch(List<WorkItem> rows) {
        if (rows == null || rows.isEmpty()) bad("Add at least one work item");
        if (rows.size() > MAX_BATCH_CREATE) bad("At most " + MAX_BATCH_CREATE + " work items per batch");
        List<WorkItem> created = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            WorkItem row = rows.get(i);
            if (row == null) bad("Row " + (i + 1) + " is empty");
            try {
                created.add(create(row));
            } catch (ResponseStatusException e) {
                throw new ResponseStatusException(e.getStatusCode(), "Row " + (i + 1) + ": " + e.getReason());
            }
        }
        return created;
    }

    /**
     * Applies the same changes to many items, all-or-nothing (one transaction: any invalid item rolls back
     * everything). Only keys present in `changes` are applied: "assigneeId" (null = unassign), "status",
     * "priority", "dueDate" (null = clear). Each item goes through the normal update path, so validation,
     * completion stamps and per-item activity entries (before → after) behave exactly like a single edit;
     * items that already match are left untouched. Returns {updated, unchanged, items}.
     */
    @Transactional
    public Map<String, Object> bulkUpdate(List<String> ids, Map<String, Object> changes) {
        if (ids == null || ids.isEmpty()) bad("Select at least one work item");
        List<String> distinct = ids.stream().filter(Objects::nonNull).distinct().toList();
        if (distinct.size() > MAX_BULK) bad("At most " + MAX_BULK + " work items per bulk update");
        if (changes == null || changes.isEmpty()) bad("Choose at least one change to apply");
        Set<String> allowed = Set.of("assigneeId", "status", "priority", "dueDate");
        for (String k : changes.keySet()) if (!allowed.contains(k)) bad("Can't bulk-change '" + k + "'");

        String status = changes.containsKey("status") ? (String) changes.get("status") : null;
        if (changes.containsKey("status") && (status == null || !STATUSES.contains(status))) bad("Status must be one of " + STATUSES);
        String priority = changes.containsKey("priority") ? (String) changes.get("priority") : null;
        if (changes.containsKey("priority") && (priority == null || !PRIORITIES.contains(priority))) bad("Priority must be one of P0, P1, P2, P3");
        java.time.LocalDate due = null;
        if (changes.get("dueDate") != null) {
            try { due = java.time.LocalDate.parse(String.valueOf(changes.get("dueDate"))); }
            catch (Exception e) { bad("Due date must be YYYY-MM-DD"); }
        }

        int updated = 0;
        List<WorkItem> result = new ArrayList<>();
        for (String id : distinct) {
            WorkItem w = findById(id);
            WorkItem p = copyOf(w);
            if (changes.containsKey("assigneeId")) p.setAssigneeId((String) changes.get("assigneeId"));
            if (status != null) p.setStatus(status);
            if (priority != null) p.setPriority(priority);
            if (changes.containsKey("dueDate")) p.setDueDate(due);
            LocalDateTime before = w.getUpdatedAt();
            try {
                WorkItem saved = update(w.getId(), p);
                if (!Objects.equals(before, saved.getUpdatedAt())) updated++;
                result.add(saved);
            } catch (ResponseStatusException e) {
                // Name the item so the user knows which one stopped the batch; the whole batch rolls back.
                throw new ResponseStatusException(e.getStatusCode(), w.getCode() + ": " + e.getReason());
            }
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("updated", updated);
        out.put("unchanged", distinct.size() - updated);
        out.put("items", result);
        return out;
    }

    /** Sets just the estimate, through the normal update path (validation, diff, activity log). */
    @Transactional
    public WorkItem setEstimate(String idOrCode, double hours) {
        WorkItem w = findById(idOrCode);
        WorkItem p = copyOf(w);
        p.setEstimateHours(hours);
        return update(w.getId(), p);
    }

    /** Detached copy of the editable fields (what a client would PUT). */
    private static WorkItem copyOf(WorkItem w) {
        WorkItem p = new WorkItem();
        p.setProjectId(w.getProjectId());
        p.setRequirementId(w.getRequirementId());
        p.setTitle(w.getTitle());
        p.setDescription(w.getDescription());
        p.setType(w.getType());
        p.setStatus(w.getStatus());
        p.setPriority(w.getPriority());
        p.setAssigneeId(w.getAssigneeId());
        p.setEstimateHours(w.getEstimateHours());
        p.setLoggedHours(w.getLoggedHours());
        p.setStartDate(w.getStartDate());
        p.setDueDate(w.getDueDate());
        return p;
    }

    /** Quick status change (e.g. from the list). */
    @Transactional
    public WorkItem changeStatus(String idOrCode, String status) {
        WorkItem existing = findById(idOrCode);
        refuseGeneral(existing);
        if (status == null || !STATUSES.contains(status)) bad("Status must be one of " + STATUSES);
        Map<String, Object> beforeKeys = compareKeys(existing);
        Map<String, String> beforeDisplay = display(existing);
        existing.setStatus(status);
        return saveChanges(existing, beforeKeys, beforeDisplay, existing.getProjectId(), resolveProject(existing.getProjectId()));
    }

    @Transactional
    public void delete(String idOrCode) {
        WorkItem existing = findById(idOrCode);
        refuseGeneral(existing);
        notificationRepository.deleteBySubjectId(existing.getId());
        commentRepository.deleteByWorkItemId(existing.getId());
        timeRepository.deleteByWorkItemId(existing.getId());
        memberRepository.deleteByWorkItemId(existing.getId());
        dependencyRepository.deleteForItem(existing.getId());
        voteRepository.deleteByWorkItemId(existing.getId());
        roundRepository.deleteById(existing.getId());
        attachmentDataRepository.deleteForWorkItem(existing.getId()); // before the attachment rows it looks up
        attachmentRepository.deleteForWorkItem(existing.getId());
        workItemRepository.delete(existing);
        activityService.record(existing.getProjectId(), "WORK_ITEM_DELETED", existing.getId(),
                "Deleted " + existing.getType().toLowerCase() + " " + existing.getCode() + ": " + existing.getTitle(),
                Map.of("workItem", Map.of("code", existing.getCode())));
    }

    private WorkItem saveChanges(WorkItem w, Map<String, Object> beforeKeys, Map<String, String> beforeDisplay,
                                 String oldProjectId, Project project) {
        Map<String, Object> afterKeys = compareKeys(w);
        Map<String, String> afterDisplay = display(w);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String field : afterKeys.keySet()) {
            if (!Objects.equals(beforeKeys.get(field), afterKeys.get(field))) {
                Map<String, Object> c = new LinkedHashMap<>();
                c.put("from", beforeDisplay.get(field)); // may be null; Map.of() would reject it
                c.put("to", afterDisplay.get(field));
                changes.put(field, c);
            }
        }
        if (changes.isEmpty()) return w; // nothing changed: no bump, no log entry

        LocalDateTime now = LocalDateTime.now();
        if (changes.containsKey("status")) {
            // Track completion: stamp on entering Done, clear on leaving it.
            w.setCompletedAt("Done".equals(w.getStatus()) ? now : null);
        }
        w.setUpdatedAt(now);
        WorkItem saved = workItemRepository.save(w);

        String summary;
        if (changes.size() == 1 && changes.containsKey("status")) {
            summary = "Moved " + saved.getCode() + " to " + saved.getStatus();
        } else {
            summary = "Edited " + saved.getCode() + " ("
                    + changes.keySet().stream().map(k -> FIELD_LABELS.getOrDefault(k, k)).collect(Collectors.joining(", ")) + ")";
        }
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("changes", changes);
        details.put("workItem", Map.of("code", saved.getCode()));
        activityService.record(project.getId(), "WORK_ITEM_UPDATED", saved.getId(), summary, details);
        if (changes.containsKey("assignee")) notifications.assigned(saved);
        if (!project.getId().equals(oldProjectId)) {
            activityService.record(oldProjectId, "WORK_ITEM_MOVED", saved.getId(),
                    "Moved " + saved.getCode() + " to " + project.getCode(),
                    Map.of("workItem", Map.of("code", saved.getCode(), "to", project.getCode())));
        }
        return saved;
    }

    // ---------- validation ----------

    private Project resolveProject(String projectIdOrCode) {
        if (projectIdOrCode == null || projectIdOrCode.isBlank()) bad("Project is required");
        try {
            return projectService.findById(projectIdOrCode);
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Project not found: " + projectIdOrCode);
        }
    }

    private void normalizeAndValidate(WorkItem w, Project project) {
        w.setProjectId(project.getId());
        w.setProjectCode(project.getCode());
        w.setProjectName(project.getName());

        w.setTitle(trimToNull(w.getTitle()));
        if (w.getTitle() == null) bad("Title is required");
        if (w.getTitle().length() > 200) bad("Title must be at most 200 characters");
        w.setDescription(trimToNull(w.getDescription()));

        String type = trimToNull(w.getType());
        if (type == null) bad("Type is required");
        String canonical = types().stream().filter(t -> t.equalsIgnoreCase(type)).findFirst().orElse(null);
        if (canonical == null) bad("Type must be one of " + types());
        w.setType(canonical);

        if (w.getStatus() == null || !STATUSES.contains(w.getStatus())) bad("Status must be one of " + STATUSES);
        if (w.getPriority() == null || w.getPriority().isBlank()) w.setPriority("P2");
        if (!PRIORITIES.contains(w.getPriority())) bad("Priority must be one of P0, P1, P2, P3");

        if (w.getStartDate() != null && w.getDueDate() != null && w.getStartDate().isAfter(w.getDueDate())) {
            bad("Start date must be on or before the due date");
        }
        w.setEstimateHours(hours(w.getEstimateHours(), "Estimate"));
        w.setLoggedHours(hours(w.getLoggedHours(), "Logged hours"));

        // Linked requirement must exist and belong to the same project.
        String reqRef = trimToNull(w.getRequirementId());
        if (reqRef == null) {
            w.setRequirementId(null);
            w.setRequirementCode(null);
        } else {
            Requirement r;
            try {
                r = requirementService.findById(reqRef);
            } catch (ResponseStatusException e) {
                throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Requirement not found: " + reqRef);
            }
            if (!r.getProjectId().equals(project.getId())) bad("Requirement " + r.getCode() + " belongs to a different project");
            w.setRequirementId(r.getId());
            w.setRequirementCode(r.getCode());
        }

        // Assignee name always comes from the user record, never from the client.
        String assignee = trimToNull(w.getAssigneeId());
        if (assignee == null) {
            w.setAssigneeId(null);
            w.setAssigneeName(null);
        } else {
            User u = userRepository.findById(assignee).orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Assignee not found"));
            String name = String.join(" ", Objects.toString(u.getFirstName(), ""), Objects.toString(u.getLastName(), "")).trim();
            w.setAssigneeId(u.getId());
            w.setAssigneeName(name.isEmpty() ? u.getEmail() : name);
        }
    }

    private static Double hours(Double h, String label) {
        if (h == null) return null;
        if (h.isNaN() || h < 0) bad(label + " can't be negative");
        if (h > MAX_HOURS) bad(label + " must be at most " + (int) MAX_HOURS + " hours");
        return BigDecimal.valueOf(h).setScale(2, java.math.RoundingMode.HALF_UP).doubleValue();
    }

    // ---------- activity helpers ----------

    private static final Map<String, String> FIELD_LABELS = new LinkedHashMap<>();
    static {
        FIELD_LABELS.put("title", "Title");
        FIELD_LABELS.put("status", "Status");
        FIELD_LABELS.put("type", "Type");
        FIELD_LABELS.put("priority", "Priority");
        FIELD_LABELS.put("assignee", "Assignee");
        FIELD_LABELS.put("project", "Project");
        FIELD_LABELS.put("requirement", "Requirement");
        FIELD_LABELS.put("estimateHours", "Estimate");
        FIELD_LABELS.put("loggedHours", "Logged hours");
        FIELD_LABELS.put("startDate", "Start date");
        FIELD_LABELS.put("dueDate", "Due date");
        FIELD_LABELS.put("description", "Description");
    }

    private static Map<String, Object> compareKeys(WorkItem w) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("title", w.getTitle());
        m.put("status", w.getStatus());
        m.put("type", w.getType());
        m.put("priority", w.getPriority());
        m.put("assignee", w.getAssigneeId());
        m.put("project", w.getProjectId());
        m.put("requirement", w.getRequirementId());
        m.put("estimateHours", w.getEstimateHours());
        m.put("loggedHours", w.getLoggedHours());
        m.put("startDate", w.getStartDate());
        m.put("dueDate", w.getDueDate());
        m.put("description", w.getDescription());
        return m;
    }

    private static Map<String, String> display(WorkItem w) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("title", w.getTitle());
        m.put("status", w.getStatus());
        m.put("type", w.getType());
        m.put("priority", w.getPriority());
        m.put("assignee", w.getAssigneeName());
        m.put("project", w.getProjectCode() == null ? w.getProjectId() : w.getProjectCode() + " " + w.getProjectName());
        m.put("requirement", w.getRequirementCode());
        m.put("estimateHours", num(w.getEstimateHours()));
        m.put("loggedHours", num(w.getLoggedHours()));
        m.put("startDate", w.getStartDate() == null ? null : w.getStartDate().toString());
        m.put("dueDate", w.getDueDate() == null ? null : w.getDueDate().toString());
        String d = w.getDescription();
        m.put("description", d != null && d.length() > 1000 ? d.substring(0, 997) + "..." : d);
        return m;
    }

    private static String num(Double d) {
        return d == null ? null : BigDecimal.valueOf(d).stripTrailingZeros().toPlainString();
    }

    private static String trimToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private String generateCode() {
        String code;
        do {
            code = "WI-" + ThreadLocalRandom.current().nextInt(1000, 100000);
        } while (workItemRepository.existsByCode(code));
        return code;
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
