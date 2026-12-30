package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.ProjectRisk;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.MilestoneRepository;
import com.sparkflows.swos.repository.ProjectRiskRepository;
import com.sparkflows.swos.repository.UserRepository;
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

/**
 * Project risk register. Score = probability × impact (1–25): ≥15 high, ≥8 medium, else low.
 * Closing stamps closedAt; reopening clears it. Every change goes to the project activity log (before → after).
 */
@Service
@RequiredArgsConstructor
public class RiskService {

    public static final List<String> CATEGORIES = List.of("Schedule", "Budget", "Scope", "Technical", "Resource", "External", "Other");
    public static final List<String> STATUSES = List.of("Open", "Mitigating", "Accepted", "Closed");
    public static final int MAX_TITLE = 200, MAX_TEXT = 2000;

    private final ProjectRiskRepository riskRepository;
    private final UserRepository userRepository;
    private final MilestoneRepository milestoneRepository;
    private final ProjectActivityService activityService;

    public record RiskView(String id, String projectId, String code, String title, String description, String category,
                           int probability, int impact, int score, String level, String status, String ownerId,
                           String ownerName, String mitigation, LocalDate reviewDate, boolean reviewOverdue,
                           String milestoneId, String createdByName, LocalDateTime createdAt, LocalDateTime updatedAt,
                           LocalDateTime closedAt) {}

    @Transactional(readOnly = true)
    public List<RiskView> list(String projectId) {
        return riskRepository.findByProjectId(projectId).stream().map(RiskService::view)
                .sorted(Comparator.comparing((RiskView r) -> "Closed".equals(r.status())).thenComparing(RiskView::score, Comparator.reverseOrder())
                        .thenComparing(RiskView::createdAt, Comparator.nullsLast(Comparator.naturalOrder()))).toList();
    }

    /** Per project: open (not Closed) risks, how many are High (score ≥ 15), and the top level. Projects without risks are absent. */
    public record ProjectRiskSummary(String projectId, int open, int high, int medium, String topLevel) {}

    @Transactional(readOnly = true)
    public List<ProjectRiskSummary> summary() {
        Map<String, List<RiskView>> byProject = new HashMap<>();
        for (ProjectRisk r : riskRepository.findAll()) {
            if ("Closed".equals(r.getStatus())) continue;
            byProject.computeIfAbsent(r.getProjectId(), k -> new ArrayList<>()).add(view(r));
        }
        return byProject.entrySet().stream().map(e -> {
            int high = (int) e.getValue().stream().filter(v -> "High".equals(v.level())).count();
            int med = (int) e.getValue().stream().filter(v -> "Medium".equals(v.level())).count();
            return new ProjectRiskSummary(e.getKey(), e.getValue().size(), high, med, high > 0 ? "High" : med > 0 ? "Medium" : "Low");
        }).toList();
    }

    @Transactional
    public RiskView create(String projectId, Map<String, Object> body, User by) {
        ProjectRisk r = new ProjectRisk();
        r.setProjectId(projectId);
        r.setStatus("Open");
        r.setCategory("Other");
        r.setProbability(3);
        r.setImpact(3);
        apply(r, body, true);
        r.setNumber(riskRepository.findByProjectId(projectId).stream().map(ProjectRisk::getNumber).filter(Objects::nonNull).max(Integer::compare).orElse(0) + 1);
        r.setCreatedByName(who(by));
        r.setCreatedAt(LocalDateTime.now());
        r.setUpdatedAt(r.getCreatedAt());
        if ("Closed".equals(r.getStatus())) r.setClosedAt(r.getCreatedAt());
        r = riskRepository.save(r);
        activityService.record(projectId, "RISK_CREATED", r.getId(), "Logged risk R-" + r.getNumber() + ": " + r.getTitle()
                + " (score " + r.getProbability() * r.getImpact() + ")", Map.of("by", who(by)));
        return view(r);
    }

    @Transactional
    public RiskView update(String projectId, String id, Map<String, Object> body, User by) {
        ProjectRisk r = find(projectId, id);
        Map<String, String> before = snapshot(r);
        String oldStatus = r.getStatus();
        apply(r, body, false);
        Map<String, String> after = snapshot(r);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String k : after.keySet()) if (!Objects.equals(before.get(k), after.get(k))) {
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("from", before.get(k));
            c.put("to", after.get(k));
            changes.put(k, c);
        }
        if (changes.isEmpty()) return view(r);
        LocalDateTime now = LocalDateTime.now();
        if (!Objects.equals(oldStatus, r.getStatus())) r.setClosedAt("Closed".equals(r.getStatus()) ? now : null);
        r.setUpdatedAt(now);
        r = riskRepository.save(r);
        String summary = changes.size() == 1 && changes.containsKey("status")
                ? "Moved risk R-" + r.getNumber() + " to " + r.getStatus()
                : "Edited risk R-" + r.getNumber() + " (" + String.join(", ", changes.keySet()) + ")";
        activityService.record(projectId, "RISK_UPDATED", r.getId(), summary, Map.of("changes", changes, "by", who(by)));
        return view(r);
    }

    @Transactional
    public void delete(String projectId, String id, User by) {
        ProjectRisk r = find(projectId, id);
        riskRepository.delete(r);
        activityService.record(projectId, "RISK_DELETED", r.getId(), "Deleted risk R-" + r.getNumber() + ": " + r.getTitle(), Map.of("by", who(by)));
    }

    private void apply(ProjectRisk r, Map<String, Object> body, boolean creating) {
        if (body == null) bad("Body is required");
        if (creating || body.containsKey("title")) {
            String t = text(body.get("title"));
            if (t == null) bad("Risk title is required");
            if (t.length() > MAX_TITLE) bad("Title must be at most " + MAX_TITLE + " characters");
            r.setTitle(t);
        }
        if (body.containsKey("description")) r.setDescription(limited(body.get("description"), "Description"));
        if (body.containsKey("mitigation")) r.setMitigation(limited(body.get("mitigation"), "Mitigation"));
        if (body.containsKey("category")) {
            String c = text(body.get("category"));
            if (c == null || !CATEGORIES.contains(c)) bad("Category must be one of " + CATEGORIES);
            r.setCategory(c);
        }
        if (body.containsKey("status")) {
            String s = text(body.get("status"));
            if (s == null || !STATUSES.contains(s)) bad("Status must be one of " + STATUSES);
            r.setStatus(s);
        }
        if (body.containsKey("probability")) r.setProbability(scale(body.get("probability"), "Probability"));
        if (body.containsKey("impact")) r.setImpact(scale(body.get("impact"), "Impact"));
        if (body.containsKey("ownerId")) {
            String o = text(body.get("ownerId"));
            if (o == null) { r.setOwnerId(null); r.setOwnerName(null); }
            else {
                User u = userRepository.findById(o).orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Owner not found"));
                r.setOwnerId(u.getId());
                r.setOwnerName(CurrentUserResolver.displayName(u));
            }
        }
        if (body.containsKey("reviewDate")) {
            String d = text(body.get("reviewDate"));
            try { r.setReviewDate(d == null ? null : LocalDate.parse(d.substring(0, Math.min(10, d.length())))); }
            catch (DateTimeParseException e) { bad("Review date must be YYYY-MM-DD"); }
        }
        if (body.containsKey("milestoneId")) {
            String m = text(body.get("milestoneId"));
            if (m != null && milestoneRepository.findById(m).filter(x -> x.getProjectId().equals(r.getProjectId())).isEmpty())
                bad("Milestone not found in this project");
            r.setMilestoneId(m);
        }
    }

    static RiskView view(ProjectRisk r) {
        int score = r.getProbability() * r.getImpact();
        boolean closed = "Closed".equals(r.getStatus());
        return new RiskView(r.getId(), r.getProjectId(), "R-" + r.getNumber(), r.getTitle(), r.getDescription(), r.getCategory(),
                r.getProbability(), r.getImpact(), score, score >= 15 ? "High" : score >= 8 ? "Medium" : "Low", r.getStatus(),
                r.getOwnerId(), r.getOwnerName(), r.getMitigation(), r.getReviewDate(),
                !closed && r.getReviewDate() != null && r.getReviewDate().isBefore(LocalDate.now()),
                r.getMilestoneId(), r.getCreatedByName(), r.getCreatedAt(), r.getUpdatedAt(), r.getClosedAt());
    }

    private static Map<String, String> snapshot(ProjectRisk r) {
        Map<String, String> s = new LinkedHashMap<>();
        s.put("title", r.getTitle());
        s.put("description", r.getDescription());
        s.put("category", r.getCategory());
        s.put("probability", String.valueOf(r.getProbability()));
        s.put("impact", String.valueOf(r.getImpact()));
        s.put("status", r.getStatus());
        s.put("owner", r.getOwnerName());
        s.put("mitigation", r.getMitigation());
        s.put("review date", r.getReviewDate() == null ? null : r.getReviewDate().toString());
        s.put("milestone", r.getMilestoneId());
        return s;
    }

    private ProjectRisk find(String projectId, String id) {
        return riskRepository.findById(id == null ? "" : id).filter(r -> r.getProjectId().equals(projectId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Risk not found"));
    }

    private static int scale(Object o, String field) {
        if (!(o instanceof Number n) || n.doubleValue() != Math.rint(n.doubleValue()) || n.intValue() < 1 || n.intValue() > 5) bad(field + " must be 1–5");
        return ((Number) o).intValue();
    }

    private static String limited(Object o, String field) {
        String t = text(o);
        if (t != null && t.length() > MAX_TEXT) bad(field + " must be at most " + MAX_TEXT + " characters");
        return t;
    }

    private static String text(Object o) { return o instanceof String s && !s.isBlank() ? s.strip() : null; }
    private static String who(User u) { return u == null ? "Unknown" : CurrentUserResolver.displayName(u); }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
