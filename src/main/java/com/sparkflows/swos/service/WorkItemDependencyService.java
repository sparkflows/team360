package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemDependency;
import com.sparkflows.swos.repository.WorkItemDependencyRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Blocking dependencies between work items. The graph is kept acyclic. */
@Service
@RequiredArgsConstructor
public class WorkItemDependencyService {

    private final WorkItemDependencyRepository dependencyRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemService workItemService;
    private final ProjectService projectService;
    private final ProjectActivityService activityService;

    /** An edge with both ends summarised, so clients can render cross-project links without extra lookups. */
    public record ItemRef(String id, String code, String title, String status, String priority, String type,
                          String projectId, String projectCode, String assigneeName, String dueDate) {
        static ItemRef of(WorkItem w) {
            return new ItemRef(w.getId(), w.getCode(), w.getTitle(), w.getStatus(), w.getPriority(), w.getType(),
                    w.getProjectId(), w.getProjectCode(), w.getAssigneeName(), w.getDueDate() == null ? null : w.getDueDate().toString());
        }
    }
    public record Edge(String id, ItemRef blocker, ItemRef blocked, String createdByName, LocalDateTime createdAt) {}

    /** All edges, or those touching a project's items (either end). */
    public List<Edge> list(String projectIdOrCode) {
        List<WorkItemDependency> deps = dependencyRepository.findAll();
        Map<String, WorkItem> items = itemsFor(deps);
        String projectId = projectIdOrCode == null || projectIdOrCode.isBlank() ? null : projectService.findById(projectIdOrCode).getId();
        return deps.stream()
                .filter(d -> items.containsKey(d.getBlockerId()) && items.containsKey(d.getBlockedId()))
                .filter(d -> projectId == null || projectId.equals(items.get(d.getBlockerId()).getProjectId())
                        || projectId.equals(items.get(d.getBlockedId()).getProjectId()))
                .map(d -> toEdge(d, items))
                .sorted(Comparator.comparing(e -> e.blocked().code()))
                .toList();
    }

    /** For one item: what it waits on, and what waits on it. */
    public Map<String, List<Edge>> forItem(String idOrCode) {
        WorkItem item = workItemService.findById(idOrCode);
        List<WorkItemDependency> deps = new ArrayList<>(dependencyRepository.findByBlockedId(item.getId()));
        deps.addAll(dependencyRepository.findByBlockerId(item.getId()));
        Map<String, WorkItem> items = itemsFor(deps);
        List<Edge> blockedBy = new ArrayList<>(), blocks = new ArrayList<>();
        for (WorkItemDependency d : deps) {
            if (!items.containsKey(d.getBlockerId()) || !items.containsKey(d.getBlockedId())) continue;
            (d.getBlockedId().equals(item.getId()) ? blockedBy : blocks).add(toEdge(d, items));
        }
        return Map.of("blockedBy", blockedBy, "blocks", blocks);
    }

    /** blocker must be done before blocked. Refuses self-links, duplicates and anything that would create a cycle. */
    @Transactional
    public Edge add(String blockerRef, String blockedRef, Optional<User> who) {
        if (blockerRef == null || blockerRef.isBlank() || blockedRef == null || blockedRef.isBlank()) bad("Both work items are required");
        WorkItem blocker = find(blockerRef), blocked = find(blockedRef);
        if (blocker.getId().equals(blocked.getId())) bad("A work item can't depend on itself");
        if (dependencyRepository.existsByBlockerIdAndBlockedId(blocker.getId(), blocked.getId())) {
            bad(blocker.getCode() + " already blocks " + blocked.getCode());
        }
        List<String> cycle = pathBetween(blocked.getId(), blocker.getId());
        if (cycle != null) {
            Map<String, String> codes = workItemRepository.findAllById(cycle).stream()
                    .collect(Collectors.toMap(WorkItem::getId, WorkItem::getCode));
            String chain = cycle.stream().map(id -> codes.getOrDefault(id, id)).collect(Collectors.joining(" → "));
            bad("That would create a loop: " + chain + " → " + blocked.getCode());
        }

        WorkItemDependency d = new WorkItemDependency();
        d.setBlockerId(blocker.getId());
        d.setBlockedId(blocked.getId());
        who.ifPresent(u -> { d.setCreatedById(u.getId()); d.setCreatedByName(CurrentUserResolver.displayName(u)); });
        d.setCreatedAt(LocalDateTime.now());
        WorkItemDependency saved = dependencyRepository.save(d);

        Map<String, Object> details = Map.of("blocker", blocker.getCode(), "blocked", blocked.getCode());
        activityService.record(blocked.getProjectId(), "WORK_ITEM_DEPENDENCY_ADDED", blocked.getId(),
                blocked.getCode() + " is now blocked by " + blocker.getCode() + ": " + blocker.getTitle(), details);
        activityService.record(blocker.getProjectId(), "WORK_ITEM_DEPENDENCY_ADDED", blocker.getId(),
                blocker.getCode() + " now blocks " + blocked.getCode() + ": " + blocked.getTitle(), details);
        return toEdge(saved, Map.of(blocker.getId(), blocker, blocked.getId(), blocked));
    }

    @Transactional
    public void remove(String dependencyId) {
        WorkItemDependency d = dependencyRepository.findById(dependencyId)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Dependency not found"));
        dependencyRepository.delete(d);
        Optional<WorkItem> blocker = workItemRepository.findById(d.getBlockerId());
        Optional<WorkItem> blocked = workItemRepository.findById(d.getBlockedId());
        if (blocker.isPresent() && blocked.isPresent()) {
            Map<String, Object> details = Map.of("blocker", blocker.get().getCode(), "blocked", blocked.get().getCode());
            activityService.record(blocked.get().getProjectId(), "WORK_ITEM_DEPENDENCY_REMOVED", blocked.get().getId(),
                    blocked.get().getCode() + " is no longer blocked by " + blocker.get().getCode(), details);
            activityService.record(blocker.get().getProjectId(), "WORK_ITEM_DEPENDENCY_REMOVED", blocker.get().getId(),
                    blocker.get().getCode() + " no longer blocks " + blocked.get().getCode(), details);
        }
    }

    // ---------- helpers ----------

    /**
     * Breadth-first search along blocker→blocked edges from `from`; returns the item ids on a path to `to`
     * (inclusive), or null. Adding to→… → from would close that path into a cycle.
     */
    private List<String> pathBetween(String from, String to) {
        Map<String, List<String>> next = new HashMap<>();
        for (WorkItemDependency d : dependencyRepository.findAll()) {
            next.computeIfAbsent(d.getBlockerId(), k -> new ArrayList<>()).add(d.getBlockedId());
        }
        Map<String, String> cameFrom = new HashMap<>();
        Deque<String> queue = new ArrayDeque<>(List.of(from));
        Set<String> seen = new HashSet<>(List.of(from));
        while (!queue.isEmpty()) {
            String cur = queue.poll();
            if (cur.equals(to)) {
                LinkedList<String> path = new LinkedList<>();
                for (String at = to; at != null; at = cameFrom.get(at)) path.addFirst(at);
                return path;
            }
            for (String n : next.getOrDefault(cur, List.of())) {
                if (seen.add(n)) { cameFrom.put(n, cur); queue.add(n); }
            }
        }
        return null;
    }

    private WorkItem find(String ref) {
        try {
            return workItemService.findById(ref.trim());
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Work item not found: " + ref);
        }
    }

    private Map<String, WorkItem> itemsFor(Collection<WorkItemDependency> deps) {
        Set<String> ids = new HashSet<>();
        deps.forEach(d -> { ids.add(d.getBlockerId()); ids.add(d.getBlockedId()); });
        return workItemRepository.findAllById(ids).stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
    }

    private static Edge toEdge(WorkItemDependency d, Map<String, WorkItem> items) {
        return new Edge(d.getId(), ItemRef.of(items.get(d.getBlockerId())), ItemRef.of(items.get(d.getBlockedId())),
                d.getCreatedByName(), d.getCreatedAt());
    }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
