package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.repository.RequirementRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.ThreadLocalRandom;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class RequirementService {

    public static final Set<String> PRIORITIES = Set.of("P0", "P1", "P2", "P3");
    public static final Set<String> STATUSES = Set.of("Draft", "In Review", "Approved", "Declined");
    /** New requirements start as a draft or go straight to review; approval happens later. */
    private static final Set<String> CREATE_STATUSES = Set.of("Draft", "In Review");
    private static final int MAX_CRITERIA = 50;

    private final RequirementRepository requirementRepository;
    private final ProjectService projectService;
    private final ProjectActivityService activityService;
    // Repository, not WorkItemService: that service depends on this one.
    private final WorkItemRepository workItemRepository;
    private final com.sparkflows.swos.repository.RequirementAttachmentRepository attachmentRepository;
    private final com.sparkflows.swos.repository.RequirementAttachmentDataRepository attachmentDataRepository;
    private final com.sparkflows.swos.repository.NotificationRepository notificationRepository;
    private final com.sparkflows.swos.repository.RequirementCommentRepository commentRepository;

    public List<Requirement> findAll(String projectIdOrCode) {
        if (projectIdOrCode == null || projectIdOrCode.isBlank()) return requirementRepository.findAllByOrderByCreatedAtDesc();
        return requirementRepository.findByProjectIdOrderByCreatedAtDesc(projectService.findById(projectIdOrCode).getId());
    }

    /** By UUID or code (e.g. REQ-1042). */
    public Requirement findById(String idOrCode) {
        return requirementRepository.findById(idOrCode)
                .or(() -> requirementRepository.findByCode(idOrCode))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Requirement not found: " + idOrCode));
    }

    @Transactional
    public Requirement create(Requirement payload) {
        payload.setId(null);
        if (payload.getStatus() == null || payload.getStatus().isBlank()) payload.setStatus("Draft");
        if (!CREATE_STATUSES.contains(payload.getStatus())) bad("A new requirement must be Draft or In Review");
        Project project = resolveProject(payload.getProjectId());
        normalizeAndValidate(payload, project);
        payload.setCode(generateCode());
        payload.setCriteriaVerifications(new LinkedHashMap<>()); // nothing is verified at creation
        LocalDateTime now = LocalDateTime.now();
        payload.setCreatedAt(now);
        payload.setUpdatedAt(now);
        Requirement saved = requirementRepository.save(payload);
        activityService.record(project.getId(), "REQUIREMENT_CREATED", saved.getId(),
                "Added requirement " + saved.getCode() + ": " + saved.getTitle(),
                Map.of("requirement", Map.of("code", saved.getCode(), "priority", saved.getPriority(), "status", saved.getStatus())));
        return saved;
    }

    public static final int MAX_BATCH_CREATE = 50;

    /** Create several requirements at once (e.g. reviewed AI-capture drafts); all or nothing. */
    @Transactional
    public List<Requirement> createBatch(List<Requirement> rows) {
        if (rows == null || rows.isEmpty()) bad("Add at least one requirement");
        if (rows.size() > MAX_BATCH_CREATE) bad("At most " + MAX_BATCH_CREATE + " requirements per batch");
        List<Requirement> created = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Requirement row = rows.get(i);
            if (row == null) bad("Requirement " + (i + 1) + " is empty");
            try {
                created.add(create(row));
            } catch (ResponseStatusException e) {
                throw new ResponseStatusException(e.getStatusCode(), "Requirement " + (i + 1) + ": " + e.getReason());
            }
        }
        return created;
    }

    /**
     * Full replacement of editable fields. Moving to another project is allowed.
     * Status is NOT editable here: it only changes through {@link #changeStatus} so the workflow is enforced.
     */
    @Transactional
    public Requirement update(String idOrCode, Requirement payload) {
        Requirement existing = findById(idOrCode);
        String oldProjectId = existing.getProjectId();
        Map<String, Object> beforeKeys = compareKeys(existing);
        Map<String, String> beforeDisplay = display(existing);

        // Validate the detached payload BEFORE touching the managed entity (see WorkItemService.update:
        // a query during validation would auto-flush half-applied changes and 500 on a missing title).
        payload.setStatus(existing.getStatus()); // status changes only via changeStatus
        Project project = resolveProject(payload.getProjectId());
        normalizeAndValidate(payload, project);

        existing.setProjectId(payload.getProjectId());
        existing.setProjectCode(payload.getProjectCode());
        existing.setProjectName(payload.getProjectName());
        existing.setCompanyName(payload.getCompanyName());
        existing.setTitle(payload.getTitle());
        existing.setDescription(payload.getDescription());
        existing.setPriority(payload.getPriority());
        existing.setSource(payload.getSource());
        existing.setTargetDate(payload.getTargetDate());
        existing.setAcceptanceCriteria(payload.getAcceptanceCriteria());

        // Verification is keyed by text: drop entries for criteria that were removed or reworded.
        List<String> cleared = new ArrayList<>();
        Map<String, Map<String, Object>> verifications = existing.getCriteriaVerifications();
        if (verifications != null && !verifications.isEmpty()) {
            Set<String> current = Set.copyOf(existing.getAcceptanceCriteria());
            Map<String, Map<String, Object>> kept = new LinkedHashMap<>();
            verifications.forEach((text, v) -> { if (current.contains(text)) kept.put(text, v); else cleared.add(text); });
            existing.setCriteriaVerifications(kept);
        }

        Map<String, Object> afterKeys = compareKeys(existing);
        Map<String, String> afterDisplay = display(existing);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String field : afterKeys.keySet()) {
            if (!Objects.equals(beforeKeys.get(field), afterKeys.get(field))) {
                Map<String, Object> c = new LinkedHashMap<>();
                c.put("from", beforeDisplay.get(field)); // may be null; Map.of() would reject it
                c.put("to", afterDisplay.get(field));
                changes.put(field, c);
            }
        }
        if (changes.isEmpty()) return existing; // nothing changed: no bump, no log entry

        existing.setUpdatedAt(LocalDateTime.now());
        Requirement saved = requirementRepository.save(existing);
        String fields = changes.keySet().stream().map(k -> FIELD_LABELS.getOrDefault(k, k)).collect(Collectors.joining(", "));
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("changes", changes);
        details.put("requirement", Map.of("code", saved.getCode()));
        if (!cleared.isEmpty()) details.put("verificationsCleared", cleared);
        activityService.record(project.getId(), "REQUIREMENT_UPDATED", saved.getId(),
                "Edited requirement " + saved.getCode() + " (" + fields + ")", details);
        if (!project.getId().equals(oldProjectId)) {
            activityService.record(oldProjectId, "REQUIREMENT_MOVED", saved.getId(),
                    "Moved requirement " + saved.getCode() + " to " + project.getCode(),
                    Map.of("requirement", Map.of("code", saved.getCode(), "to", project.getCode())));
        }
        return saved;
    }

    /** Allowed stage transitions. */
    public static final Map<String, Set<String>> TRANSITIONS = Map.of(
            "Draft", Set.of("In Review"),
            "In Review", Set.of("Approved", "Declined", "Draft"),
            "Approved", Set.of("In Review"),   // reopen for changes
            "Declined", Set.of("Draft")        // rework and resubmit
    );
    private static final int MAX_NOTE = 1000;

    @Transactional
    public Requirement changeStatus(String idOrCode, String to, String note) {
        Requirement existing = findById(idOrCode);
        String from = existing.getStatus();
        if (to == null || !STATUSES.contains(to)) bad("Status must be one of " + STATUSES);
        if (to.equals(from)) return existing; // no-op
        if (!TRANSITIONS.getOrDefault(from, Set.of()).contains(to)) {
            bad("Can't move a requirement from " + from + " to " + to);
        }
        String cleanNote = trimToNull(note);
        if (cleanNote != null && cleanNote.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");

        existing.setStatus(to);
        existing.setUpdatedAt(LocalDateTime.now());
        Requirement saved = requirementRepository.save(existing);

        String code = saved.getCode();
        String summary = switch (to) {
            case "In Review" -> "Approved".equals(from) ? "Reopened " + code + " for review" : "Submitted " + code + " for review";
            case "Approved" -> "Approved " + code;
            case "Declined" -> "Declined " + code;
            default -> "Declined".equals(from) ? "Reopened " + code + " as a draft" : "Moved " + code + " back to draft";
        };
        Map<String, Object> change = new LinkedHashMap<>();
        change.put("from", from);
        change.put("to", to);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("changes", Map.of("status", change));
        details.put("requirement", Map.of("code", saved.getCode()));
        if (cleanNote != null) details.put("note", cleanNote);
        activityService.record(saved.getProjectId(), "REQUIREMENT_STATUS_CHANGED", saved.getId(),
                summary, details);
        return saved;
    }

    private static final int MAX_VERIFY_NOTE = 500;

    /**
     * Marks one acceptance criterion verified (or not). The caller sends the criterion's index AND text;
     * if the text at that index no longer matches (someone edited the criteria), we refuse with 409 rather
     * than verify the wrong thing. Only approved requirements can have criteria verified.
     */
    @Transactional
    public Requirement verifyCriterion(String idOrCode, Integer index, String text, Boolean verified, String note) {
        Requirement r = findById(idOrCode);
        if (!"Approved".equals(r.getStatus())) bad("Criteria can be verified once the requirement is approved");
        if (index == null || verified == null || text == null) bad("index, text and verified are required");
        List<String> ac = r.getAcceptanceCriteria() == null ? List.of() : r.getAcceptanceCriteria();
        if (index < 0 || index >= ac.size() || !ac.get(index).equals(text)) {
            throw new ResponseStatusException(HttpStatus.CONFLICT,
                    "This criterion changed since the page was loaded. Reload and try again.");
        }
        String cleanNote = trimToNull(note);
        if (cleanNote != null && cleanNote.length() > MAX_VERIFY_NOTE) bad("Note must be at most " + MAX_VERIFY_NOTE + " characters");

        Map<String, Map<String, Object>> map = r.getCriteriaVerifications() == null
                ? new LinkedHashMap<>() : new LinkedHashMap<>(r.getCriteriaVerifications());
        Map<String, Object> existing = map.get(text);
        String type;
        if (verified) {
            if (existing != null && Objects.equals(existing.get("note"), cleanNote)) return r; // no-op
            Map<String, Object> v = new LinkedHashMap<>();
            // Editing only the note keeps the original verification time.
            v.put("verifiedAt", existing != null ? existing.get("verifiedAt") : LocalDateTime.now().toString());
            v.put("note", cleanNote);
            map.put(text, v);
            type = existing == null ? "REQUIREMENT_CRITERION_VERIFIED" : "REQUIREMENT_CRITERION_NOTE";
        } else {
            if (existing == null) return r; // no-op
            map.remove(text);
            type = "REQUIREMENT_CRITERION_UNVERIFIED";
        }
        r.setCriteriaVerifications(map);
        r.setUpdatedAt(LocalDateTime.now());
        Requirement saved = requirementRepository.save(r);

        int n = index + 1;
        String shortText = text.length() > 80 ? text.substring(0, 77) + "..." : text;
        String summary = switch (type) {
            case "REQUIREMENT_CRITERION_VERIFIED" -> "Verified criterion " + n + " of " + saved.getCode() + ": " + shortText;
            case "REQUIREMENT_CRITERION_NOTE" -> "Updated the verification note on criterion " + n + " of " + saved.getCode();
            default -> "Un-verified criterion " + n + " of " + saved.getCode() + ": " + shortText;
        };
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("criterion", text);
        details.put("index", index);
        details.put("verifiedCount", saved.getVerifiedCount());
        details.put("criteriaCount", ac.size());
        if (cleanNote != null) details.put("note", cleanNote);
        activityService.record(saved.getProjectId(), type, saved.getId(), summary, details);
        return saved;
    }

    /** This requirement's history, newest first (follows it across project moves). */
    public List<com.sparkflows.swos.entity.ProjectActivity> history(String idOrCode, Integer limit) {
        return activityService.forSubject(findById(idOrCode).getId(), limit);
    }

    @Transactional
    public void delete(String idOrCode) {
        Requirement existing = findById(idOrCode);
        int unlinked = workItemRepository.unlinkRequirement(existing.getId()); // keep the work, drop the link
        attachmentDataRepository.deleteForRequirement(existing.getId()); // contents first: the query reads the attachment rows
        attachmentRepository.deleteForRequirement(existing.getId());
        notificationRepository.deleteBySubjectId(existing.getId());
        commentRepository.deleteByRequirementId(existing.getId());
        requirementRepository.delete(existing);
        activityService.record(existing.getProjectId(), "REQUIREMENT_DELETED", existing.getId(),
                "Deleted requirement " + existing.getCode() + ": " + existing.getTitle()
                        + (unlinked > 0 ? " (" + unlinked + " work item" + (unlinked == 1 ? "" : "s") + " unlinked)" : ""),
                Map.of("requirement", Map.of("code", existing.getCode())));
    }

    private Project resolveProject(String projectIdOrCode) {
        if (projectIdOrCode == null || projectIdOrCode.isBlank()) bad("Project is required");
        try {
            return projectService.findById(projectIdOrCode);
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Project not found: " + projectIdOrCode);
        }
    }

    private void normalizeAndValidate(Requirement r, Project project) {
        r.setProjectId(project.getId());
        r.setProjectCode(project.getCode());
        r.setProjectName(project.getName());
        r.setCompanyName(project.getCompanyName());

        r.setTitle(trimToNull(r.getTitle()));
        if (r.getTitle() == null) bad("Title is required");
        if (r.getTitle().length() > 200) bad("Title must be at most 200 characters");
        r.setDescription(trimToNull(r.getDescription()));
        r.setSource(trimToNull(r.getSource()));
        if (r.getSource() != null && r.getSource().length() > 200) bad("Source must be at most 200 characters");
        if (r.getPriority() == null || !PRIORITIES.contains(r.getPriority())) bad("Priority must be one of P0, P1, P2, P3");
        if (r.getStatus() == null || !STATUSES.contains(r.getStatus())) bad("Status must be one of " + STATUSES);

        List<String> criteria = new ArrayList<>();
        if (r.getAcceptanceCriteria() != null) {
            for (String c : r.getAcceptanceCriteria()) {
                String t = trimToNull(c);
                if (t == null) continue;
                if (t.length() > 500) bad("Each acceptance criterion must be at most 500 characters");
                criteria.add(t);
            }
        }
        if (criteria.size() > MAX_CRITERIA) bad("At most " + MAX_CRITERIA + " acceptance criteria");
        if (Set.copyOf(criteria).size() != criteria.size()) bad("Each acceptance criterion must be unique");
        r.setAcceptanceCriteria(criteria);
    }

    private static final Map<String, String> FIELD_LABELS = new LinkedHashMap<>();
    static {
        FIELD_LABELS.put("project", "Project");
        FIELD_LABELS.put("title", "Title");
        FIELD_LABELS.put("description", "Description");
        FIELD_LABELS.put("priority", "Priority");
        FIELD_LABELS.put("source", "Requested by");
        FIELD_LABELS.put("targetDate", "Target date");
        FIELD_LABELS.put("acceptanceCriteria", "Acceptance criteria");
    }

    /** Values that decide whether a field changed (project by id). */
    private static Map<String, Object> compareKeys(Requirement r) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("project", r.getProjectId());
        m.put("title", r.getTitle());
        m.put("description", r.getDescription());
        m.put("priority", r.getPriority());
        m.put("source", r.getSource());
        m.put("targetDate", r.getTargetDate());
        m.put("acceptanceCriteria", r.getAcceptanceCriteria() == null ? List.of() : List.copyOf(r.getAcceptanceCriteria()));
        return m;
    }

    /** Human-readable values for the log (project by code + name, criteria as a numbered list). */
    private static Map<String, String> display(Requirement r) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("project", r.getProjectCode() == null ? r.getProjectId() : r.getProjectCode() + " " + r.getProjectName());
        m.put("title", r.getTitle());
        m.put("description", r.getDescription());
        m.put("priority", r.getPriority());
        m.put("source", r.getSource());
        m.put("targetDate", r.getTargetDate() == null ? null : r.getTargetDate().toString());
        List<String> ac = r.getAcceptanceCriteria() == null ? List.of() : r.getAcceptanceCriteria();
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < ac.size(); i++) sb.append(i == 0 ? "" : "\n").append(i + 1).append(". ").append(ac.get(i));
        m.put("acceptanceCriteria", ac.isEmpty() ? null : sb.toString());
        return m;
    }

    private static String trimToNull(String s) {
        return s == null || s.isBlank() ? null : s.trim();
    }

    private String generateCode() {
        String code;
        do {
            code = "REQ-" + ThreadLocalRandom.current().nextInt(1000, 10000);
        } while (requirementRepository.existsByCode(code));
        return code;
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
