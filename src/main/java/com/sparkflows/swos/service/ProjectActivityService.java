package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.repository.ProjectActivityRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.beans.BeanUtils;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

@Service
@RequiredArgsConstructor
public class ProjectActivityService {

    public static final int DEFAULT_LIMIT = 100;
    public static final int MAX_LIMIT = 500;

    private final ProjectActivityRepository activityRepository;

    public List<ProjectActivity> recent(String projectId, Integer limit) {
        int size = limit == null ? DEFAULT_LIMIT : Math.max(1, Math.min(limit, MAX_LIMIT));
        return activityRepository.findByProjectIdOrderByAtDesc(projectId, PageRequest.of(0, size));
    }

    /** For people who may not see budgets: no expense entries, and no budget values or mentions in project edits. Returns copies. */
    public static List<ProjectActivity> withoutBudget(List<ProjectActivity> entries) {
        List<ProjectActivity> out = new ArrayList<>();
        for (ProjectActivity a : entries) {
            if (a.getType().startsWith("EXPENSE_")) continue;
            if (!a.getType().startsWith("PROJECT_") || a.getDetails() == null) { out.add(a); continue; }
            Map<String, Object> details = new LinkedHashMap<>(a.getDetails());
            boolean edited = false;
            for (String part : List.of("changes", "project")) {
                if (!(details.get(part) instanceof Map<?, ?> m)) continue;
                Map<Object, Object> kept = new LinkedHashMap<>(m);
                if (!kept.keySet().removeAll(MONEY_FIELDS.keySet())) continue;
                if ("changes".equals(part)) {
                    if (kept.isEmpty()) { edited = false; details = null; break; }   // only the budget changed
                    edited = true;
                }
                details.put(part, kept);
            }
            if (details == null) continue;
            ProjectActivity copy = new ProjectActivity();
            BeanUtils.copyProperties(a, copy);
            copy.setDetails(details);
            if (edited) copy.setSummary(withoutLabels(a.getSummary()));
            out.add(copy);
        }
        return out;
    }

    /** "Edited project details (Name, Budget)" → "Edited project details (Name)". */
    private static String withoutLabels(String summary) {
        int open = summary.indexOf('('), close = summary.lastIndexOf(')');
        if (open < 0 || close < open) return summary;
        return summary.substring(0, open + 1) + Arrays.stream(summary.substring(open + 1, close).split(", "))
                .filter(f -> !MONEY_FIELDS.containsValue(f)).collect(Collectors.joining(", ")) + summary.substring(close);
    }

    /** Project fields about money, with their label in ProjectService. */
    private static final Map<String, String> MONEY_FIELDS = Map.of("budget", "Budget", "overrunThresholdPercent", "Overrun threshold");

    public List<ProjectActivity> forSubject(String subjectId, Integer limit) {
        int size = limit == null ? DEFAULT_LIMIT : Math.max(1, Math.min(limit, MAX_LIMIT));
        return activityRepository.findBySubjectIdOrderByAtDesc(subjectId, PageRequest.of(0, size));
    }

    /**
     * Records an entry. MANDATORY: must join the caller's transaction so the log entry
     * and the change it describes commit or roll back together.
     */
    @Transactional(propagation = Propagation.MANDATORY)
    public ProjectActivity record(String projectId, String type, String subjectId, String summary, Map<String, Object> details) {
        ProjectActivity a = new ProjectActivity();
        a.setProjectId(projectId);
        a.setAt(LocalDateTime.now());
        a.setType(type);
        a.setSubjectId(subjectId);
        a.setSummary(summary.length() > 500 ? summary.substring(0, 497) + "..." : summary);
        a.setDetails(details);
        return activityRepository.save(a);
    }

    @Transactional
    public void deleteAllForProject(String projectId) {
        activityRepository.deleteByProjectId(projectId);
    }
}
