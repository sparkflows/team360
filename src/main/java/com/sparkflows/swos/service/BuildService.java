package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Build;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemAttachment;
import com.sparkflows.swos.repository.BuildRepository;
import com.sparkflows.swos.repository.WorkItemAttachmentRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Builds under test and the bugs found in them. A bug is an ordinary work item of type Bug: the tester gives a title,
 * a description, a priority and screenshots; the project, build and reporter come from the build and the session.
 */
@Service
@RequiredArgsConstructor
public class BuildService {

    public static final List<String> STATUSES = List.of("Testing", "Passed", "Rejected");
    private static final int MAX_NOTES = 5000;

    private final BuildRepository buildRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemAttachmentRepository attachmentRepository;
    private final WorkItemService workItemService;
    private final WorkItemAttachmentService attachmentService;
    private final ProjectService projectService;
    private final ProjectActivityService activityService;

    public record BuildView(String id, String projectId, String projectCode, String projectName, String version, String environment,
                            String sourceRef, String notes, String status, String createdByName, LocalDateTime createdAt,
                            int bugs, int openBugs) {}

    public record BugView(String id, String code, String title, String description, String status, String priority, String assigneeId, String assigneeName,
                          String reporterName, LocalDateTime createdAt, List<WorkItemAttachment> attachments) {}

    // ---------- reads ----------

    /** Newest first; optionally one project's (UUID or code). */
    @Transactional(readOnly = true)
    public List<BuildView> list(String projectIdOrCode) {
        List<Build> builds = projectIdOrCode == null || projectIdOrCode.isBlank() ? buildRepository.findAllByOrderByCreatedAtDesc()
                : buildRepository.findByProjectIdOrderByCreatedAtDesc(projectService.findById(projectIdOrCode).getId());
        if (builds.isEmpty()) return List.of();
        Map<String, Project> projects = projectService.findAll().stream().collect(Collectors.toMap(Project::getId, p -> p));
        Map<String, List<WorkItem>> bugs = workItemRepository.findByFoundInBuildIdIn(builds.stream().map(Build::getId).toList()).stream()
                .collect(Collectors.groupingBy(WorkItem::getFoundInBuildId));
        return builds.stream().map(b -> view(b, projects.get(b.getProjectId()), bugs.getOrDefault(b.getId(), List.of()))).toList();
    }

    @Transactional(readOnly = true)
    public BuildView get(String id) { return viewOf(find(id)); }

    /** In the order they were logged, like a thread. */
    @Transactional(readOnly = true)
    public List<BugView> bugs(String id) {
        List<WorkItem> items = workItemRepository.findByFoundInBuildIdIn(List.of(find(id).getId()));
        if (items.isEmpty()) return List.of();
        Map<String, List<WorkItemAttachment>> files = attachmentRepository.findByWorkItemIdInAndCommentIdIsNull(items.stream().map(WorkItem::getId).toList()).stream()
                .sorted(Comparator.comparing(WorkItemAttachment::getCreatedAt))
                .collect(Collectors.groupingBy(WorkItemAttachment::getWorkItemId));
        return items.stream().sorted(Comparator.comparing(WorkItem::getCreatedAt))
                .map(w -> bug(w, files.getOrDefault(w.getId(), List.of()))).toList();
    }

    // ---------- writes ----------

    /** Body: projectId, version, and optionally environment, sourceRef, notes. */
    @Transactional
    public BuildView create(Map<String, Object> body, Optional<User> who) {
        String ref = text(body, "projectId", "Project", 100);
        if (ref == null) bad("Project is required");
        Project p = projectService.findById(ref);
        if (workItemService.isGeneralProject(p.getId())) bad("The General Activities project can't have builds");
        Build b = new Build();
        b.setProjectId(p.getId());
        b.setStatus("Testing");
        apply(b, body, true);
        who.ifPresent(u -> { b.setCreatedById(u.getId()); b.setCreatedByName(CurrentUserResolver.displayName(u)); });
        b.setCreatedAt(LocalDateTime.now());
        b.setUpdatedAt(b.getCreatedAt());
        Build saved = buildRepository.save(b);
        activityService.record(p.getId(), "BUILD_CREATED", saved.getId(), "Added build " + label(saved), Map.of("build", Map.of("version", saved.getVersion())));
        return view(saved, p, List.of());
    }

    /** Only keys present are changed; a build stays in its project. */
    @Transactional
    public BuildView update(String id, Map<String, Object> body) {
        Build b = find(id);
        Map<String, String> before = snapshot(b);
        // Checked on a copy: the lookups in apply() would otherwise flush a half-changed build.
        Build next = copy(b);
        apply(next, body, false);
        Map<String, String> after = snapshot(next);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String k : after.keySet()) if (!Objects.equals(before.get(k), after.get(k))) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("from", before.get(k));
            c.put("to", after.get(k));
            changes.put(k, c);
        }
        if (changes.isEmpty()) return viewOf(b);
        b.setVersion(next.getVersion());
        b.setEnvironment(next.getEnvironment());
        b.setSourceRef(next.getSourceRef());
        b.setNotes(next.getNotes());
        b.setStatus(next.getStatus());
        b.setUpdatedAt(LocalDateTime.now());
        Build saved = buildRepository.save(b);
        boolean onlyStatus = changes.size() == 1 && changes.containsKey("status");
        activityService.record(saved.getProjectId(), "BUILD_UPDATED", saved.getId(),
                onlyStatus ? "Marked build " + label(saved) + " " + saved.getStatus()
                        : "Edited build " + label(saved) + " (" + String.join(", ", changes.keySet()) + ")", Map.of("changes", changes));
        return viewOf(saved);
    }

    /** withBugs: its bugs are deleted too, all or nothing. Otherwise they stay as work items and just lose the link. */
    @Transactional
    public void delete(String id, boolean withBugs) {
        Build b = find(id);
        List<String> bugIds = workItemRepository.findByFoundInBuildIdIn(List.of(b.getId())).stream().map(WorkItem::getId).toList();
        if (withBugs) bugIds.forEach(workItemService::delete);
        else workItemRepository.unlinkBuild(b.getId());
        int n = bugIds.size();
        buildRepository.delete(b);
        activityService.record(b.getProjectId(), "BUILD_DELETED", b.getId(), "Deleted build " + label(b)
                + (n == 0 ? "" : (withBugs ? " and its " : " (kept its ") + n + (n == 1 ? " bug" : " bugs") + (withBugs ? "" : ")")), Map.of("build", Map.of("version", b.getVersion())));
    }

    /** Logs a bug with its screenshots, all or nothing. */
    @Transactional
    public BugView addBug(String id, String title, String description, String priority, List<MultipartFile> files, Optional<User> who) {
        Build b = find(id);
        WorkItem w = new WorkItem();
        w.setProjectId(b.getProjectId());
        w.setTitle(title);
        w.setDescription(description);
        w.setType("Bug");
        w.setPriority(priority);
        WorkItem saved = workItemService.createBug(w, b.getId(), who);
        return bug(saved, attachmentService.store(saved, files, null, who));
    }

    // ---------- helpers ----------

    private void apply(Build b, Map<String, Object> body, boolean creating) {
        if (creating || body.containsKey("version")) {
            b.setVersion(text(body, "version", "Version", 80));
            if (b.getVersion() == null) bad("Version is required");
        }
        if (creating || body.containsKey("environment")) b.setEnvironment(text(body, "environment", "Environment", 80));
        if (creating || body.containsKey("sourceRef")) b.setSourceRef(text(body, "sourceRef", "Branch or commit", 200));
        if (creating || body.containsKey("notes")) b.setNotes(text(body, "notes", "Notes", MAX_NOTES));
        if (!creating && body.containsKey("status")) {
            if (!(body.get("status") instanceof String s) || !STATUSES.contains(s)) bad("Status must be one of " + STATUSES);
            b.setStatus((String) body.get("status"));
        }
        boolean taken = buildRepository.findByProjectIdOrderByCreatedAtDesc(b.getProjectId()).stream()
                .anyMatch(o -> !o.getId().equals(b.getId()) && o.getVersion().equalsIgnoreCase(b.getVersion())
                        && Objects.toString(o.getEnvironment(), "").equalsIgnoreCase(Objects.toString(b.getEnvironment(), "")));
        if (taken) bad("This project already has build " + label(b));
    }

    private static String text(Map<String, Object> body, String key, String label, int max) {
        Object v = body == null ? null : body.get(key);
        if (v == null) return null;
        if (!(v instanceof String s)) { bad(label + " must be text"); return null; }
        String t = s.strip();
        if (t.length() > max) bad(label + " must be at most " + max + " characters");
        return t.isEmpty() ? null : t;
    }

    private static Build copy(Build b) {
        Build c = new Build();
        c.setId(b.getId());
        c.setProjectId(b.getProjectId());
        c.setVersion(b.getVersion());
        c.setEnvironment(b.getEnvironment());
        c.setSourceRef(b.getSourceRef());
        c.setNotes(b.getNotes());
        c.setStatus(b.getStatus());
        return c;
    }

    private static Map<String, String> snapshot(Build b) {
        Map<String, String> s = new LinkedHashMap<>();
        s.put("version", b.getVersion());
        s.put("environment", b.getEnvironment());
        s.put("branch or commit", b.getSourceRef());
        s.put("notes", b.getNotes() != null && b.getNotes().length() > 1000 ? b.getNotes().substring(0, 997) + "..." : b.getNotes());
        s.put("status", b.getStatus());
        return s;
    }

    private BuildView viewOf(Build b) {
        return view(b, projectService.findById(b.getProjectId()), workItemRepository.findByFoundInBuildIdIn(List.of(b.getId())));
    }

    private static BuildView view(Build b, Project p, List<WorkItem> bugs) {
        return new BuildView(b.getId(), b.getProjectId(), p == null ? null : p.getCode(), p == null ? null : p.getName(), b.getVersion(),
                b.getEnvironment(), b.getSourceRef(), b.getNotes(), b.getStatus(), b.getCreatedByName(), b.getCreatedAt(),
                bugs.size(), (int) bugs.stream().filter(w -> !"Done".equals(w.getStatus())).count());
    }

    private static BugView bug(WorkItem w, List<WorkItemAttachment> attachments) {
        return new BugView(w.getId(), w.getCode(), w.getTitle(), w.getDescription(), w.getStatus(), w.getPriority(), w.getAssigneeId(), w.getAssigneeName(), w.getReporterName(),
                w.getCreatedAt(), attachments);
    }

    private Build find(String id) {
        return buildRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Build not found"));
    }

    private static String label(Build b) { return b.getVersion() + (b.getEnvironment() == null ? "" : " (" + b.getEnvironment() + ")"); }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
