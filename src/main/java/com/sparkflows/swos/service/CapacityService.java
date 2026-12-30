package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.ProjectRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Capacity vs load, derived from existing data:
 * - capacity: the working-day policy (8h by default) per working day per person, so 40h a week minus holidays/closures for that person's region
 *   and their personal leave (DaysOffService);
 * - planned: each open item's remaining estimate (estimate − logged), spread evenly over the working days from
 *   max(start, today) to its due date, skipping the assignee's days off. Overdue work lands in the current week; items without a due date or estimate
 *   are reported as unscheduled / unestimated rather than guessed;
 * - logged: time entries per person per week;
 * - experience: hours each person logged per project and per project tech tag (there is no skills data).
 */
@Service
@RequiredArgsConstructor
public class CapacityService {

    public static final int MAX_WEEKS = 26, MAX_PAST_WEEKS = 26;

    private final UserRepository userRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final ProjectRepository projectRepository;
    private final DaysOffService daysOffService;
    private final PolicyService policies;

    public record Person(String userId, String name, String email, String department, String team, String region) {}

    /** One open work item with its remaining effort and how much of it falls in each horizon week. */
    public record Item(String id, String code, String title, String type, String status, String priority,
                       String projectId, String projectCode, String projectName, List<String> techTags,
                       String assigneeId, String assigneeName, Double estimateHours, double loggedHours, Double remainingHours,
                       LocalDate startDate, LocalDate dueDate, boolean overdue, boolean scheduled,
                       List<Double> perWeek, double beyondHorizon) {}

    /** hours[i] for weeks[i]; capacity[i] is that person's working hours after days off. */
    public record Load(String userId, List<Double> planned, List<Double> logged, List<Double> capacity) {}

    public record Experience(String userId, String key, String label, double hours, LocalDate lastLogged) {}

    /** weeklyCapacity is a full week with no days off; per-person, per-week capacity is in Load.capacity. */
    public record Snapshot(LocalDate today, LocalDate currentWeek, List<LocalDate> weeks, int pastWeeks, double weeklyCapacity,
                           List<DaysOffService.DayOff> daysOff, List<Person> people, List<Item> items, List<Load> loads,
                           List<Experience> projectExperience, List<Experience> tagExperience) {}

    /**
     * @param weeks     horizon weeks starting with the current one (1–26)
     * @param pastWeeks weeks before the current one to include for actuals (0–26)
     */
    @Transactional(readOnly = true)
    public Snapshot snapshot(int weeks, int pastWeeks) {
        if (weeks < 1 || weeks > MAX_WEEKS) bad("weeks must be between 1 and " + MAX_WEEKS);
        if (pastWeeks < 0 || pastWeeks > MAX_PAST_WEEKS) bad("pastWeeks must be between 0 and " + MAX_PAST_WEEKS);
        LocalDate today = LocalDate.now();
        LocalDate current = TimesheetLock.weekStart(today);
        List<LocalDate> allWeeks = new ArrayList<>();
        for (int i = -pastWeeks; i < weeks; i++) allWeeks.add(current.plusWeeks(i));
        LocalDate horizonStart = current, horizonEnd = current.plusWeeks(weeks).minusDays(1);

        List<WorkItem> open = workItemRepository.findAll().stream().filter(w -> !"Done".equals(w.getStatus()) && !WorkItemService.isGeneral(w)).toList();
        Map<String, Project> projects = projectRepository.findAll().stream().collect(Collectors.toMap(Project::getId, Function.identity()));

        // People: active users, plus anyone (even inactive) with open work assigned.
        Set<String> assigned = open.stream().map(WorkItem::getAssigneeId).filter(Objects::nonNull).collect(Collectors.toSet());
        List<User> users = userRepository.findAll().stream()
                .filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()) || assigned.contains(u.getId()))
                .sorted(Comparator.comparing(CurrentUserResolver::displayName, String.CASE_INSENSITIVE_ORDER)).toList();
        List<Person> people = users.stream().map(u -> new Person(u.getId(), CurrentUserResolver.displayName(u), u.getEmail(),
                blankToNull(u.getDepartment()), blankToNull(u.getTeam()), blankToNull(u.getRegion()))).toList();
        Map<String, String> regionOf = new HashMap<>();
        people.forEach(p -> regionOf.put(p.userId(), p.region()));
        // Due dates can sit past the horizon; load days off far enough to spread over them too.
        LocalDate lastDue = open.stream().map(WorkItem::getDueDate).filter(Objects::nonNull).max(Comparator.naturalOrder()).orElse(horizonEnd);
        DaysOffService.Days off = daysOffService.between(allWeeks.get(0), lastDue.isAfter(horizonEnd) ? lastDue : horizonEnd);
        Map<LocalDate, Integer> weekIndex = new HashMap<>();
        for (int i = 0; i < allWeeks.size(); i++) weekIndex.put(allWeeks.get(i), i);

        // Planned load per open item.
        Map<String, double[]> planned = new HashMap<>();
        List<Item> items = new ArrayList<>();
        for (WorkItem w : open) {
            double logged = w.getLoggedHours() == null ? 0 : w.getLoggedHours();
            Double remaining = w.getEstimateHours() == null ? null : Math.max(0, w.getEstimateHours() - logged);
            boolean overdue = w.getDueDate() != null && w.getDueDate().isBefore(today);
            double[] perWeek = new double[weeks];
            double beyond = 0;
            boolean scheduled = remaining != null && w.getDueDate() != null;
            if (scheduled && remaining > 0) {
                Map<LocalDate, Double> byDay = spread(remaining, w.getStartDate(), w.getDueDate(), today, off.offFor(w.getAssigneeId(), regionOf.get(w.getAssigneeId())));
                for (var e : byDay.entrySet()) {
                    LocalDate wk = TimesheetLock.weekStart(e.getKey());
                    if (e.getKey().isAfter(horizonEnd)) beyond += e.getValue();
                    else if (!wk.isBefore(horizonStart)) perWeek[(int) java.time.temporal.ChronoUnit.WEEKS.between(horizonStart, wk)] += e.getValue();
                }
            }
            List<Double> pw = Arrays.stream(perWeek).map(CapacityService::round2).boxed().toList();
            Project p = projects.get(w.getProjectId());
            items.add(new Item(w.getId(), w.getCode(), w.getTitle(), w.getType(), w.getStatus(), w.getPriority(),
                    w.getProjectId(), w.getProjectCode(), w.getProjectName(), p == null || p.getTechTags() == null ? List.of() : p.getTechTags(),
                    w.getAssigneeId(), w.getAssigneeName(), w.getEstimateHours(), round2(logged), remaining == null ? null : round2(remaining),
                    w.getStartDate(), w.getDueDate(), overdue, scheduled, pw, round2(beyond)));
            if (w.getAssigneeId() != null) {
                double[] acc = planned.computeIfAbsent(w.getAssigneeId(), k -> new double[weeks]);
                for (int i = 0; i < weeks; i++) acc[i] += perWeek[i];
            }
        }
        items.sort(Comparator.comparing((Item i) -> i.priority() == null ? "P9" : i.priority())
                .thenComparing(Item::dueDate, Comparator.nullsLast(Comparator.naturalOrder())));

        // Logged per person per week (past weeks and the current one).
        List<WorkItemTimeEntry> entries = timeRepository.findByDateBetween(allWeeks.get(0), horizonEnd);
        Map<String, double[]> loggedBy = new HashMap<>();
        for (WorkItemTimeEntry e : entries) {
            if (e.getUserId() == null) continue;
            Integer idx = weekIndex.get(TimesheetLock.weekStart(e.getDate()));
            if (idx == null) continue;
            loggedBy.computeIfAbsent(e.getUserId(), k -> new double[allWeeks.size()])[idx] += e.getHours();
        }
        List<Load> loads = people.stream().map(p -> {
            double[] pl = planned.getOrDefault(p.userId(), new double[weeks]);
            double[] lg = loggedBy.getOrDefault(p.userId(), new double[allWeeks.size()]);
            List<Double> plannedAll = new ArrayList<>();
            for (int i = 0; i < pastWeeks; i++) plannedAll.add(0.0);
            for (double v : pl) plannedAll.add(round2(v));
            List<Double> cap = allWeeks.stream().map(wk -> off.weekHours(p.userId(), p.region(), wk)).toList();
            return new Load(p.userId(), plannedAll, Arrays.stream(lg).map(CapacityService::round2).boxed().toList(), cap);
        }).toList();

        // Experience: all-time hours per person per project and per project tech tag.
        Map<String, WorkItem> entryItems = new HashMap<>();
        List<WorkItemTimeEntry> allEntries = timeRepository.findAll();
        Set<String> needed = allEntries.stream().map(WorkItemTimeEntry::getWorkItemId).collect(Collectors.toSet());
        workItemRepository.findAllById(needed).forEach(w -> entryItems.put(w.getId(), w));
        Map<String, Map<String, double[]>> projExp = new HashMap<>(), tagExp = new HashMap<>();
        Map<String, Map<String, LocalDate>> projLast = new HashMap<>(), tagLast = new HashMap<>();
        Set<String> peopleIds = people.stream().map(Person::userId).collect(Collectors.toSet());
        for (WorkItemTimeEntry e : allEntries) {
            if (e.getUserId() == null || !peopleIds.contains(e.getUserId())) continue;
            WorkItem w = entryItems.get(e.getWorkItemId());
            if (w == null) continue;
            projExp.computeIfAbsent(e.getUserId(), k -> new HashMap<>()).computeIfAbsent(w.getProjectId(), k -> new double[1])[0] += e.getHours();
            projLast.computeIfAbsent(e.getUserId(), k -> new HashMap<>()).merge(w.getProjectId(), e.getDate(), (a, b) -> a.isAfter(b) ? a : b);
            Project p = projects.get(w.getProjectId());
            if (p != null && p.getTechTags() != null) for (String tag : p.getTechTags()) {
                if (tag == null || tag.isBlank()) continue;
                tagExp.computeIfAbsent(e.getUserId(), k -> new HashMap<>()).computeIfAbsent(tag, k -> new double[1])[0] += e.getHours();
                tagLast.computeIfAbsent(e.getUserId(), k -> new HashMap<>()).merge(tag, e.getDate(), (a, b) -> a.isAfter(b) ? a : b);
            }
        }
        List<Experience> projectExperience = new ArrayList<>(), tagExperience = new ArrayList<>();
        projExp.forEach((uid, m) -> m.forEach((pid, h) -> {
            Project p = projects.get(pid);
            projectExperience.add(new Experience(uid, pid, p == null ? pid : p.getName(), round2(h[0]), projLast.get(uid).get(pid)));
        }));
        tagExp.forEach((uid, m) -> m.forEach((tag, h) -> tagExperience.add(new Experience(uid, tag, tag, round2(h[0]), tagLast.get(uid).get(tag)))));

        List<DaysOffService.DayOff> offInRange = off.list().stream().filter(d -> !d.date().isAfter(horizonEnd)).toList();
        return new Snapshot(today, current, allWeeks, pastWeeks, policies.weeklyHours(), offInRange, people, items, loads, projectExperience, tagExperience);
    }

    /** Even split over working days (Mon–Fri minus days off) from max(start, today) to due; overdue → today; no working day in the window → the due day. */
    static Map<LocalDate, Double> spread(double hours, LocalDate start, LocalDate due, LocalDate today, Set<LocalDate> off) {
        Map<LocalDate, Double> out = new LinkedHashMap<>();
        LocalDate from = start == null || start.isBefore(today) ? today : start;
        if (due.isBefore(today)) {
            out.put(today, hours);   // overdue: it's all due now
            return out;
        }
        if (from.isAfter(due)) from = due;
        List<LocalDate> days = new ArrayList<>();
        for (LocalDate d = from; !d.isAfter(due); d = d.plusDays(1)) {
            if (d.getDayOfWeek() != DayOfWeek.SATURDAY && d.getDayOfWeek() != DayOfWeek.SUNDAY && !off.contains(d)) days.add(d);
        }
        if (days.isEmpty()) days.add(due);   // window is only weekend/days off: book it on the due day
        double each = hours / days.size();
        days.forEach(d -> out.put(d, each));
        return out;
    }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s; }
    private static double round2(double d) { return Math.round(d * 100.0) / 100.0; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
