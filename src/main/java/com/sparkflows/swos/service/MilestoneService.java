package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Milestone;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemDependency;
import com.sparkflows.swos.repository.MilestoneRepository;
import com.sparkflows.swos.repository.WorkItemDependencyRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeParseException;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Project milestones and which work items deliver them. Status is derived, never stored:
 * Reached (marked), Missed (target passed, not reached), No work (nothing linked), At risk (a linked open item is
 * overdue, blocked, waiting on an unfinished dependency, or due after the target), otherwise On track.
 * Every change is written to the project activity log.
 */
@Service
@RequiredArgsConstructor
public class MilestoneService {

    public static final int MAX_NAME = 120, MAX_DESCRIPTION = 1000;

    private final MilestoneRepository milestoneRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemDependencyRepository dependencyRepository;
    private final ProjectActivityService activityService;
    private final com.sparkflows.swos.repository.ProjectRiskRepository riskRepository;

    public record MilestoneView(String id, String projectId, String name, String description, LocalDate targetDate,
                                LocalDateTime reachedAt, String reachedByName, String status, List<String> reasons,
                                int items, int doneItems, int openItems, double estimateHours, double loggedHours,
                                double remainingHours, int unestimated, LocalDate lastItemDue, int daysToTarget,
                                LocalDateTime createdAt) {}

    @Transactional(readOnly = true)
    public List<MilestoneView> list(String projectId, com.sparkflows.swos.security.HoursView hours) {
        List<WorkItem> items = workItemRepository.findByProjectIdOrderByCreatedAtDesc(projectId);
        Set<String> waiting = waitingIds(items);
        return milestoneRepository.findByProjectIdOrderByTargetDateAsc(projectId).stream()
                .map(m -> view(m, items.stream().filter(w -> m.getId().equals(w.getMilestoneId())).toList(), waiting, hours)).toList();
    }

    @Transactional
    public MilestoneView create(String projectId, Map<String, Object> body, User by) {
        Milestone m = new Milestone();
        m.setProjectId(projectId);
        apply(m, body, true);
        m.setCreatedAt(LocalDateTime.now());
        m.setUpdatedAt(m.getCreatedAt());
        m = milestoneRepository.save(m);
        activityService.record(projectId, "MILESTONE_CREATED", m.getId(), "Added milestone " + m.getName() + " (target " + m.getTargetDate() + ")",
                Map.of("milestone", Map.of("name", m.getName(), "targetDate", m.getTargetDate().toString()), "by", who(by)));
        return viewOf(m);
    }

    @Transactional
    public MilestoneView update(String projectId, String id, Map<String, Object> body, User by) {
        Milestone m = find(projectId, id);
        Map<String, String> before = snapshot(m);
        apply(m, body, false);
        Map<String, String> after = snapshot(m);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String k : after.keySet()) if (!Objects.equals(before.get(k), after.get(k))) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("from", before.get(k));
            c.put("to", after.get(k));
            changes.put(k, c);
        }
        if (changes.isEmpty()) return viewOf(m);
        m.setUpdatedAt(LocalDateTime.now());
        m = milestoneRepository.save(m);
        activityService.record(projectId, "MILESTONE_UPDATED", m.getId(), "Edited milestone " + m.getName() + " (" + String.join(", ", changes.keySet()) + ")",
                Map.of("changes", changes, "by", who(by)));
        return viewOf(m);
    }

    /** reached=true marks it reached now; false reopens it. */
    @Transactional
    public MilestoneView setReached(String projectId, String id, boolean reached, User by) {
        Milestone m = find(projectId, id);
        if (reached == (m.getReachedAt() != null)) return viewOf(m);
        m.setReachedAt(reached ? LocalDateTime.now() : null);
        m.setReachedByName(reached ? who(by) : null);
        m.setUpdatedAt(LocalDateTime.now());
        m = milestoneRepository.save(m);
        activityService.record(projectId, reached ? "MILESTONE_REACHED" : "MILESTONE_REOPENED", m.getId(),
                (reached ? "Marked milestone " + m.getName() + " reached" : "Reopened milestone " + m.getName()), Map.of("by", who(by)));
        return viewOf(m);
    }

    /** Unlinks its work items, then deletes it. */
    @Transactional
    public void delete(String projectId, String id, User by) {
        Milestone m = find(projectId, id);
        List<WorkItem> linked = workItemRepository.findByProjectIdOrderByCreatedAtDesc(projectId).stream()
                .filter(w -> m.getId().equals(w.getMilestoneId())).toList();
        linked.forEach(w -> w.setMilestoneId(null));
        workItemRepository.saveAll(linked);
        List<com.sparkflows.swos.entity.ProjectRisk> risks = riskRepository.findByProjectId(projectId).stream()
                .filter(r -> m.getId().equals(r.getMilestoneId())).toList();
        risks.forEach(r -> r.setMilestoneId(null));
        riskRepository.saveAll(risks);
        milestoneRepository.delete(m);
        activityService.record(projectId, "MILESTONE_DELETED", m.getId(), "Deleted milestone " + m.getName()
                + (linked.isEmpty() ? "" : " (unlinked " + linked.size() + " work " + (linked.size() == 1 ? "item" : "items") + ")"), Map.of("by", who(by)));
    }

    /**
     * Sets exactly which work items deliver this milestone. Items must belong to the project; an item linked to
     * another milestone moves here. Returns the updated milestone.
     */
    @Transactional
    public MilestoneView setItems(String projectId, String id, List<String> workItemIds, User by) {
        Milestone m = find(projectId, id);
        if (workItemIds == null) bad("workItemIds is required");
        Set<String> wanted = new LinkedHashSet<>(workItemIds);
        List<WorkItem> items = workItemRepository.findByProjectIdOrderByCreatedAtDesc(projectId);
        Map<String, WorkItem> byId = items.stream().collect(Collectors.toMap(WorkItem::getId, w -> w));
        for (String wid : wanted) if (!byId.containsKey(wid)) bad("Work item " + wid + " isn't in this project");
        List<String> added = new ArrayList<>(), removed = new ArrayList<>();
        List<WorkItem> dirty = new ArrayList<>();
        for (WorkItem w : items) {
            boolean linked = m.getId().equals(w.getMilestoneId()), want = wanted.contains(w.getId());
            if (linked && !want) { w.setMilestoneId(null); removed.add(w.getCode()); dirty.add(w); }
            else if (!linked && want) { w.setMilestoneId(m.getId()); added.add(w.getCode()); dirty.add(w); }
        }
        if (!dirty.isEmpty()) {
            workItemRepository.saveAll(dirty);
            List<String> parts = new ArrayList<>();
            if (!added.isEmpty()) parts.add("linked " + String.join(", ", added));
            if (!removed.isEmpty()) parts.add("unlinked " + String.join(", ", removed));
            activityService.record(projectId, "MILESTONE_ITEMS", m.getId(), "Milestone " + m.getName() + ": " + String.join("; ", parts),
                    Map.of("added", added, "removed", removed, "by", who(by)));
        }
        return viewOf(m);
    }

    // ---------- helpers ----------

    private MilestoneView viewOf(Milestone m) {
        List<WorkItem> items = workItemRepository.findByProjectIdOrderByCreatedAtDesc(m.getProjectId());
        return view(m, items.stream().filter(w -> m.getId().equals(w.getMilestoneId())).toList(), waitingIds(items), com.sparkflows.swos.security.HoursView.everyone());
    }

    /** Open items waiting on an unfinished blocker. */
    private Set<String> waitingIds(List<WorkItem> items) {
        Map<String, WorkItem> byId = items.stream().collect(Collectors.toMap(WorkItem::getId, w -> w));
        List<String> open = items.stream().filter(w -> !"Done".equals(w.getStatus())).map(WorkItem::getId).toList();
        Set<String> out = new HashSet<>();
        if (open.isEmpty()) return out;
        for (WorkItemDependency d : dependencyRepository.findByBlockedIdIn(open)) {
            WorkItem b = byId.get(d.getBlockerId());
            if (b == null || !"Done".equals(b.getStatus())) out.add(d.getBlockedId());   // blocker elsewhere: assume unfinished unless known
        }
        return out;
    }

    private static MilestoneView view(Milestone m, List<WorkItem> items, Set<String> waiting, com.sparkflows.swos.security.HoursView hours) {
        LocalDate today = LocalDate.now();
        List<WorkItem> open = items.stream().filter(w -> !"Done".equals(w.getStatus())).toList();
        double est = items.stream().filter(w -> w.getEstimateHours() != null).mapToDouble(WorkItem::getEstimateHours).sum();
        double logged = items.stream().mapToDouble(hours::hours).sum();
        double remaining = open.stream().mapToDouble(hours::left).sum();
        LocalDate lastDue = items.stream().map(WorkItem::getDueDate).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(null);

        List<String> reasons = new ArrayList<>();
        long overdue = open.stream().filter(w -> w.getDueDate() != null && w.getDueDate().isBefore(today)).count();
        long blocked = open.stream().filter(w -> "Blocked".equals(w.getStatus()) || waiting.contains(w.getId())).count();
        long late = open.stream().filter(w -> w.getDueDate() != null && w.getDueDate().isAfter(m.getTargetDate())).count();
        long undated = open.stream().filter(w -> w.getDueDate() == null).count();
        if (overdue > 0) reasons.add(overdue + " overdue " + plural(overdue));
        if (blocked > 0) reasons.add(blocked + " blocked " + plural(blocked));
        if (late > 0) reasons.add(late + " " + plural(late) + " due after the target");
        String status;
        if (m.getReachedAt() != null) { status = "Reached"; reasons.clear(); if (!open.isEmpty()) reasons.add(open.size() + " linked " + plural(open.size()) + " still open"); }
        else if (m.getTargetDate().isBefore(today)) { status = "Missed"; reasons.add(0, "Target passed " + m.getTargetDate()); }
        else if (items.isEmpty()) { status = "No work"; reasons.add("No work items linked"); }
        else if (!reasons.isEmpty()) status = "At risk";
        else status = "On track";
        if (undated > 0 && m.getReachedAt() == null) reasons.add(undated + " open " + plural(undated) + " without a due date");

        return new MilestoneView(m.getId(), m.getProjectId(), m.getName(), m.getDescription(), m.getTargetDate(), m.getReachedAt(),
                m.getReachedByName(), status, reasons, items.size(), items.size() - open.size(), open.size(), round1(est), round1(logged),
                round1(remaining), (int) items.stream().filter(w -> w.getEstimateHours() == null).count(), lastDue,
                (int) java.time.temporal.ChronoUnit.DAYS.between(today, m.getTargetDate()), m.getCreatedAt());
    }

    private void apply(Milestone m, Map<String, Object> body, boolean creating) {
        if (body == null) bad("Body is required");
        if (creating || body.containsKey("name")) {
            String name = body.get("name") instanceof String s ? s.strip() : "";
            if (name.isEmpty()) bad("Milestone name is required");
            if (name.length() > MAX_NAME) bad("Name must be at most " + MAX_NAME + " characters");
            m.setName(name);
        }
        if (creating || body.containsKey("targetDate")) {
            if (!(body.get("targetDate") instanceof String s) || s.isBlank()) { bad("Target date is required"); return; }
            try { m.setTargetDate(LocalDate.parse(((String) body.get("targetDate")).strip().substring(0, 10))); }
            catch (DateTimeParseException | StringIndexOutOfBoundsException e) { bad("Target date must be YYYY-MM-DD"); }
        }
        if (body.containsKey("description")) {
            String d = body.get("description") instanceof String s && !s.isBlank() ? s.strip() : null;
            if (d != null && d.length() > MAX_DESCRIPTION) bad("Description must be at most " + MAX_DESCRIPTION + " characters");
            m.setDescription(d);
        }
    }

    private static Map<String, String> snapshot(Milestone m) {
        Map<String, String> s = new LinkedHashMap<>();
        s.put("name", m.getName());
        s.put("target date", m.getTargetDate() == null ? null : m.getTargetDate().toString());
        s.put("description", m.getDescription());
        return s;
    }

    private Milestone find(String projectId, String id) {
        return milestoneRepository.findById(id == null ? "" : id).filter(m -> m.getProjectId().equals(projectId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Milestone not found"));
    }

    private static String who(User u) { return u == null ? "Unknown" : CurrentUserResolver.displayName(u); }
    private static String plural(long n) { return n == 1 ? "item" : "items"; }
    private static double round1(double d) { return Math.round(d * 10.0) / 10.0; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
