package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.repository.ProjectRepository;
import com.sparkflows.swos.repository.RequirementRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import java.util.stream.Collectors;
import java.util.Objects;
import java.util.LinkedHashMap;
import java.math.RoundingMode;
import java.util.Map;
import java.util.concurrent.ThreadLocalRandom;

@Service
@RequiredArgsConstructor
public class ProjectService {

    private final ProjectRepository projectRepository;
    private final com.sparkflows.swos.repository.AppSettingRepository appSettingRepository;
    private final com.sparkflows.swos.repository.ProjectTrackingRepository trackingRepository;
    private final ProjectExpenseService expenseService;
    private final ProjectActivityService activityService;
    private final WorkActivityService workActivities;
    // Repository, not RequirementService: that service depends on this one.
    private final RequirementRepository requirementRepository;
    private final WorkItemRepository workItemRepository;
    private final com.sparkflows.swos.repository.MilestoneRepository milestoneRepository;
    private final com.sparkflows.swos.repository.ProjectRiskRepository riskRepository;
    private final com.sparkflows.swos.repository.WorkItemCommentRepository workItemCommentRepository;
    private final com.sparkflows.swos.repository.NotificationRepository notificationRepository;
    private final com.sparkflows.swos.repository.RequirementCommentRepository requirementCommentRepository;
    private final com.sparkflows.swos.repository.WorkItemTimeEntryRepository workItemTimeEntryRepository;
    private final com.sparkflows.swos.repository.WorkItemMemberRepository workItemMemberRepository;
    private final com.sparkflows.swos.repository.WorkItemDependencyRepository workItemDependencyRepository;
    private final com.sparkflows.swos.repository.WorkItemEstimateVoteRepository workItemEstimateVoteRepository;
    private final com.sparkflows.swos.repository.WorkItemEstimationRoundRepository workItemEstimationRoundRepository;
    private final com.sparkflows.swos.repository.WorkItemAttachmentRepository workItemAttachmentRepository;
    private final com.sparkflows.swos.repository.WorkItemAttachmentDataRepository workItemAttachmentDataRepository;
    private final com.sparkflows.swos.repository.BuildRepository buildRepository;
    private final com.sparkflows.swos.repository.RequirementAttachmentRepository requirementAttachmentRepository;
    private final com.sparkflows.swos.repository.RequirementAttachmentDataRepository requirementAttachmentDataRepository;

    /** All projects, each with its spend total (one grouped query, not one per project). */
    public List<Project> findAll() {
        List<Project> projects = projectRepository.findAll();
        Map<String, BigDecimal> totals = expenseService.totalsByProject();
        projects.forEach(p -> p.setSpent(totals.getOrDefault(p.getId(), BigDecimal.ZERO.setScale(2))));
        return projects;
    }

    /** Single project for API responses, with its spend total. */
    public Project getWithSpend(String idOrCode) {
        return withSpend(findById(idOrCode));
    }

    /** A copy without the money, for people who may not see it. A copy, so the loaded project can't be saved without it. */
    public static Project withoutBudget(Project p) {
        Project copy = new Project();
        org.springframework.beans.BeanUtils.copyProperties(p, copy);
        copy.setBudget(null);
        copy.setSpent(null);
        copy.setOverrunThresholdPercent(null);
        return copy;
    }

    private Project withSpend(Project p) {
        p.setSpent(expenseService.totalForProject(p.getId()).setScale(2));
        return p;
    }

    /** Looks a project up by its UUID or by its human-readable code (e.g. PRJ-1234). */
    public Project findById(String id) {
        return projectRepository.findById(id)
                .or(() -> projectRepository.findByCode(id))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Project not found with ID " + id));
    }

    @Transactional
    public Project create(Project payload) {
        payload.setId(null);
        validate(payload);
        payload.setName(payload.getName().trim());
        payload.setCode(generateCode());
        if (payload.getStatus() == null || payload.getStatus().isBlank()) payload.setStatus("Draft");
        LocalDateTime now = LocalDateTime.now();
        payload.setCreatedAt(now);
        payload.setUpdatedAt(now);
        payload.setActivityIds(workActivities.forProject(payload.getActivityIds(), null));
        payload.setSpent(null); // never trust a client-sent total
        Project saved = projectRepository.save(payload);
        activityService.record(saved.getId(), "PROJECT_CREATED", saved.getId(),
                "Created project " + saved.getCode() + (isDraft(saved) ? " as a draft" : ""),
                Map.of("project", snapshot(saved)));
        saved.setSpent(BigDecimal.ZERO.setScale(2));
        return saved;
    }

    /**
     * Full replacement of the editable fields (PUT semantics): a null in the payload clears the field.
     * id, code and createdAt are never changed; status and the timesheet activities are kept if the payload omits them.
     */
    @Transactional
    public Project update(String id, Project payload) {
        Project existing = findById(id);
        Map<String, String> before = snapshot(existing);
        Map<String, Object> beforeKeys = compareKeys(existing);
        existing.setName(payload.getName() == null ? null : payload.getName().trim());
        existing.setCompanyId(payload.getCompanyId());
        existing.setCompanyName(payload.getCompanyName());
        existing.setSponsorId(payload.getSponsorId());
        existing.setSponsorName(payload.getSponsorName());
        existing.setTier(payload.getTier());
        existing.setDescription(payload.getDescription());
        existing.setMethodology(payload.getMethodology());
        existing.setSprintWeeks(payload.getSprintWeeks());
        existing.setStartDate(payload.getStartDate());
        existing.setEndDate(payload.getEndDate());
        existing.setTechTags(payload.getTechTags());
        existing.setBudget(payload.getBudget());
        existing.setAccountingModel(payload.getAccountingModel());
        existing.setEstimatedHours(payload.getEstimatedHours());
        existing.setOverrunThresholdPercent(payload.getOverrunThresholdPercent());
        existing.setTeams(payload.getTeams());
        if (payload.getActivityIds() != null) existing.setActivityIds(workActivities.forProject(payload.getActivityIds(), existing.getActivityIds()));
        if (payload.getStatus() != null && !payload.getStatus().isBlank()) existing.setStatus(payload.getStatus());
        validate(existing);

        Map<String, Object> changes = diff(before, beforeKeys, existing);
        if (changes.isEmpty()) return withSpend(existing); // nothing changed: no bump, no log entry

        existing.setUpdatedAt(LocalDateTime.now());
        Project saved = projectRepository.save(existing);
        String fields = changes.keySet().stream().map(k -> FIELD_LABELS.getOrDefault(k, k)).collect(Collectors.joining(", "));
        activityService.record(saved.getId(), "PROJECT_UPDATED", saved.getId(),
                "Edited project details (" + fields + ")", Map.of("changes", changes));
        return withSpend(saved);
    }

    @Transactional
    public Project updateStatus(String id, String status) {
        if (!"Draft".equals(status) && !"Active".equals(status)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Status must be Draft or Active");
        }
        Project existing = findById(id);
        String previous = existing.getStatus();
        if (status.equals(previous)) return withSpend(existing); // no-op: no bump, no log entry
        existing.setStatus(status);
        existing.setUpdatedAt(LocalDateTime.now());
        Project saved = projectRepository.save(existing);
        Map<String, Object> change = new LinkedHashMap<>();
        change.put("from", previous);
        change.put("to", status);
        activityService.record(saved.getId(), "PROJECT_STATUS_CHANGED", saved.getId(),
                "Active".equals(status) ? "Activated project" : "Moved project back to Draft",
                Map.of("changes", Map.of("status", change)));
        return withSpend(saved);
    }

    @Transactional
    public void delete(String id) {
        Project p = findById(id);
        if (appSettingRepository.findById(WorkItemService.GENERAL_PROJECT_KEY).map(x -> p.getId().equals(x.getValue())).orElse(false)) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "The General Activities project is built in and can't be deleted; archive activities in Administration → General Activities instead");
        }
        expenseService.deleteAllForProject(p.getId());
        trackingRepository.findById(p.getId()).ifPresent(trackingRepository::delete);
        workItemDependencyRepository.deleteForProject(p.getId());
        workItemEstimateVoteRepository.deleteForProject(p.getId());
        workItemEstimationRoundRepository.deleteForProject(p.getId());
        notificationRepository.deleteForProject(p.getId());
        workItemCommentRepository.deleteForProject(p.getId());
        workItemTimeEntryRepository.deleteForProject(p.getId());
        workItemMemberRepository.deleteForProject(p.getId());
        milestoneRepository.deleteByProjectId(p.getId());
        riskRepository.deleteByProjectId(p.getId());
        workItemAttachmentDataRepository.deleteForProject(p.getId()); // before the attachment and work item rows it looks up
        workItemAttachmentRepository.deleteForProject(p.getId());
        buildRepository.deleteByProjectId(p.getId());
        workItemRepository.deleteByProjectId(p.getId());
        requirementAttachmentDataRepository.deleteForProject(p.getId()); // before the attachment and requirement rows it looks up
        requirementAttachmentRepository.deleteForProject(p.getId());
        requirementCommentRepository.deleteForProject(p.getId());
        requirementRepository.deleteByProjectId(p.getId());
        activityService.deleteAllForProject(p.getId());
        projectRepository.delete(p);
    }

    private void validate(Project p) {
        if (p.getName() == null || p.getName().isBlank()) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Project name is required");
        }
        if (p.getStartDate() != null && p.getEndDate() != null && p.getEndDate().isBefore(p.getStartDate())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "End date must be on or after start date");
        }
        if (p.getStatus() != null && !"Draft".equals(p.getStatus()) && !"Active".equals(p.getStatus())) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Status must be Draft or Active");
        }
        if (p.getBudget() != null && p.getBudget() < 0) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Budget cannot be negative");
        }
    }

    private String generateCode() {
        String code;
        do {
            code = "PRJ-" + ThreadLocalRandom.current().nextInt(1000, 10000);
        } while (projectRepository.existsByCode(code));
        return code;
    }

    // ---------- activity logging helpers ----------

    private static final int MAX_LOGGED_TEXT = 1000;

    /** Logged field -> human label (used in summaries; the UI has its own copy). */
    private static final Map<String, String> FIELD_LABELS = new LinkedHashMap<>();
    static {
        FIELD_LABELS.put("name", "Name");
        FIELD_LABELS.put("status", "Status");
        FIELD_LABELS.put("company", "Company");
        FIELD_LABELS.put("sponsor", "Sponsor");
        FIELD_LABELS.put("tier", "Tier");
        FIELD_LABELS.put("description", "Description");
        FIELD_LABELS.put("methodology", "Methodology");
        FIELD_LABELS.put("sprintWeeks", "Sprint length");
        FIELD_LABELS.put("startDate", "Kickoff date");
        FIELD_LABELS.put("endDate", "Target completion");
        FIELD_LABELS.put("techTags", "Tech tags");
        FIELD_LABELS.put("budget", "Budget");
        FIELD_LABELS.put("accountingModel", "Accounting model");
        FIELD_LABELS.put("estimatedHours", "Estimated hours");
        FIELD_LABELS.put("overrunThresholdPercent", "Overrun threshold");
        FIELD_LABELS.put("teams", "Teams");
        FIELD_LABELS.put("activities", "Timesheet activities");
    }

    private static boolean isDraft(Project p) { return "Draft".equals(p.getStatus()); }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s; }

    private static String num(Number n) {
        return n == null ? null : new BigDecimal(n.toString()).stripTrailingZeros().toPlainString();
    }

    private static List<Map<String, Object>> teamsOf(Project p) {
        return p.getTeams() == null ? List.of() : p.getTeams();
    }

    /**
     * Values that decide whether a field changed. References (company, sponsor, teams) compare
     * by id so a renamed team isn't reported as a change; text compares with blank == null.
     */
    private static Map<String, Object> compareKeys(Project p) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("name", blankToNull(p.getName()));
        m.put("status", p.getStatus());
        m.put("company", blankToNull(p.getCompanyId()));
        m.put("sponsor", blankToNull(p.getSponsorId()));
        m.put("tier", blankToNull(p.getTier()));
        m.put("description", blankToNull(p.getDescription()));
        m.put("methodology", blankToNull(p.getMethodology()));
        m.put("sprintWeeks", p.getSprintWeeks());
        m.put("startDate", p.getStartDate());
        m.put("endDate", p.getEndDate());
        m.put("techTags", p.getTechTags() == null || p.getTechTags().isEmpty() ? null : List.copyOf(p.getTechTags()));
        m.put("budget", p.getBudget() == null ? null : new BigDecimal(p.getBudget().toString()).stripTrailingZeros());
        m.put("accountingModel", blankToNull(p.getAccountingModel()));
        m.put("estimatedHours", p.getEstimatedHours());
        m.put("overrunThresholdPercent", p.getOverrunThresholdPercent() == null ? null
                : new BigDecimal(p.getOverrunThresholdPercent().toString()).stripTrailingZeros());
        m.put("teams", teamsOf(p).stream().map(t -> String.valueOf(t.get("id"))).sorted().toList());
        m.put("activities", WorkActivityService.idsOf(p).stream().sorted().toList());
        return m;
    }

    /** Human-readable values as they should appear in the log (names, not ids). */
    private Map<String, String> snapshot(Project p) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("name", p.getName());
        m.put("status", p.getStatus());
        m.put("company", blankToNull(p.getCompanyName()) != null ? p.getCompanyName() : blankToNull(p.getCompanyId()));
        m.put("sponsor", blankToNull(p.getSponsorName()) != null ? p.getSponsorName() : blankToNull(p.getSponsorId()));
        m.put("tier", blankToNull(p.getTier()));
        String d = blankToNull(p.getDescription());
        m.put("description", d != null && d.length() > MAX_LOGGED_TEXT ? d.substring(0, MAX_LOGGED_TEXT - 3) + "..." : d);
        m.put("methodology", blankToNull(p.getMethodology()));
        m.put("sprintWeeks", num(p.getSprintWeeks()));
        m.put("startDate", p.getStartDate() == null ? null : p.getStartDate().toString());
        m.put("endDate", p.getEndDate() == null ? null : p.getEndDate().toString());
        m.put("techTags", p.getTechTags() == null || p.getTechTags().isEmpty() ? null : String.join(", ", p.getTechTags()));
        m.put("budget", p.getBudget() == null ? null : new BigDecimal(p.getBudget().toString()).setScale(2, RoundingMode.HALF_UP).toPlainString());
        m.put("accountingModel", blankToNull(p.getAccountingModel()));
        m.put("estimatedHours", num(p.getEstimatedHours()));
        m.put("overrunThresholdPercent", num(p.getOverrunThresholdPercent()));
        String teams = teamsOf(p).stream().map(t -> String.valueOf(t.getOrDefault("name", t.get("id")))).sorted()
                .collect(Collectors.joining(", "));
        m.put("teams", teams.isEmpty() ? null : teams);
        m.put("activities", workActivities.names(p.getActivityIds()));
        return m;
    }

    /** field -> {from, to} (display values) for every field whose compare key changed. */
    private Map<String, Object> diff(Map<String, String> before, Map<String, Object> beforeKeys, Project after) {
        Map<String, Object> afterKeys = compareKeys(after);
        Map<String, String> afterDisplay = snapshot(after);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String field : FIELD_LABELS.keySet()) {
            if (!Objects.equals(beforeKeys.get(field), afterKeys.get(field))) {
                Map<String, Object> c = new LinkedHashMap<>();
                c.put("from", before.get(field)); // may be null; Map.of() would reject it
                c.put("to", afterDisplay.get(field));
                changes.put(field, c);
            }
        }
        return changes;
    }
}
