package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemDependency;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.entity.WorkItemComment;
import com.sparkflows.swos.repository.ProjectActivityRepository;
import com.sparkflows.swos.repository.WorkItemCommentRepository;
import com.sparkflows.swos.repository.WorkItemDependencyRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.transaction.annotation.Transactional;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.TemporalAdjusters;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The caller's personal view: work items assigned to them, the time they logged, and what blocks them.
 * Everything is derived from existing data; there is no sprint entity, so "this week" (Mon–Fri) is the planning window.
 */
@Service
@RequiredArgsConstructor
public class MyWorkService {

    // Daily target = the "Working hours per day" policy; days off count as 0 (DaysOffService).

    private static final List<String> ACTIVE_ORDER = List.of("In Progress", "In Review", "To Do");

    private final WorkItemRepository workItemRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final WorkItemDependencyRepository dependencyRepository;
    private final WorkItemCommentRepository commentRepository;
    private final ProjectActivityRepository activityRepository;
    private final DaysOffService daysOffService;
    private final PolicyService policies;
    private final com.sparkflows.swos.repository.WorkItemMemberRepository memberRepository;

    public static final int MAX_RANGE_DAYS = 370;
    public static final int MAX_ACTIVITY_DAYS = 180;

    public record Me(String id, String name, String department, String team) {}

    /** A short reference to a work item (e.g. something mine waits on). */
    public record Ref(String id, String code, String title, String status, String assigneeName, String projectCode) {
        static Ref of(WorkItem w) {
            return new Ref(w.getId(), w.getCode(), w.getTitle(), w.getStatus(), w.getAssigneeName(), w.getProjectCode());
        }
    }

    public record Item(String id, String code, String title, String description, String type, String status, String priority,
                       String projectId, String projectCode, String projectName,
                       Double estimateHours, Double loggedHours, LocalDate startDate, LocalDate dueDate,
                       boolean overdue, List<Ref> waitingOn, List<Ref> blocking,
                       LocalDateTime createdAt, LocalDateTime updatedAt, LocalDateTime completedAt,
                       boolean team) {}

    /** Mon–Sun; weekend days carry weekend=true so clients can hide them when empty. */
    public record Day(LocalDate date, double hours, boolean today, boolean future, boolean weekend, String dayOff) {}

    public record Week(LocalDate start, LocalDate end, List<Day> days, double loggedHours, double targetHours) {}

    public record Counts(int open, int inProgress, int inReview, int toDo, int blocked, int waiting,
                         int overdue, int dueToday, int dueThisWeek, int completedThisWeek, double remainingEstimateHours,
                         int unestimated) {}

    public record TimeLine(LocalDate date, String workItemId, String code, String title, double hours, String note) {}

    public record Standup(LocalDate previousDay, List<TimeLine> previousWork, List<Ref> completed,
                          List<Ref> today, List<Ref> blockers) {}

    /** todayOff: today's holiday/closure title when today is a day off for this user, else null. */
    public record Dashboard(Me me, LocalDate today, double dailyTargetHours, double todayHours, Week week, Counts counts,
                            List<Item> queue, List<Item> blocked, Standup standup, String todayOff) {}

    @Transactional(readOnly = true)
    public Dashboard dashboard(User user, com.sparkflows.swos.security.HoursView hours) {
        LocalDate today = LocalDate.now();
        LocalDate weekStart = today.with(TemporalAdjusters.previousOrSame(DayOfWeek.MONDAY));
        LocalDate weekEnd = weekStart.plusDays(4);
        LocalDate prevDay = previousWorkday(today);

        List<WorkItem> mine = workItemRepository.findByAssigneeId(user.getId());
        List<WorkItem> open = mine.stream().filter(w -> !"Done".equals(w.getStatus())).toList();

        List<Item> views = views(open, today, Set.of(), hours);
        List<Item> blocked = views.stream()
                .filter(i -> "Blocked".equals(i.status()) || !i.waitingOn().isEmpty())
                .sorted(byPriorityThenDue())
                .toList();
        List<Item> queue = views.stream()
                .filter(i -> ACTIVE_ORDER.contains(i.status()))
                .sorted(Comparator.<Item>comparingInt(i -> ACTIVE_ORDER.indexOf(i.status()))
                        .thenComparing(i -> !i.waitingOn().isEmpty())   // workable items before ones still waiting
                        .thenComparing(byPriorityThenDue()))
                .toList();

        // My time: this week plus the previous workday (it can fall in last week on a Monday).
        LocalDate from = prevDay.isBefore(weekStart) ? prevDay : weekStart;
        List<WorkItemTimeEntry> entries = timeRepository.findByUserIdAndDateBetween(user.getId(), from, today);
        Map<String, WorkItem> entryItems = workItemRepository.findAllById(
                        entries.stream().map(WorkItemTimeEntry::getWorkItemId).collect(Collectors.toSet()))
                .stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
        Map<LocalDate, Double> perDay = entries.stream()
                .collect(Collectors.groupingBy(WorkItemTimeEntry::getDate, Collectors.summingDouble(WorkItemTimeEntry::getHours)));

        DaysOffService.Days off = daysOffService.between(weekStart, weekStart.plusDays(6));
        List<Day> days = new ArrayList<>();
        for (LocalDate d = weekStart; !d.isAfter(weekStart.plusDays(6)); d = d.plusDays(1)) {
            LocalDate day = d;
            String offTitle = off.titleOn(day, user.getId(), user.getRegion());
            days.add(new Day(d, round2(perDay.getOrDefault(d, 0.0)), d.equals(today), d.isAfter(today), d.isAfter(weekEnd), offTitle));
        }
        double weekLogged = round2(perDay.entrySet().stream()
                .filter(e -> !e.getKey().isBefore(weekStart)).mapToDouble(Map.Entry::getValue).sum());
        Week week = new Week(weekStart, weekEnd, days, weekLogged, off.weekHours(user.getId(), user.getRegion(), weekStart));

        int completedThisWeek = (int) mine.stream()
                .filter(w -> "Done".equals(w.getStatus()) && w.getCompletedAt() != null
                        && !w.getCompletedAt().toLocalDate().isBefore(weekStart))
                .count();
        LocalDate fridayOrToday = weekEnd.isBefore(today) ? today : weekEnd;
        Counts counts = new Counts(
                open.size(),
                countStatus(open, "In Progress"), countStatus(open, "In Review"), countStatus(open, "To Do"),
                countStatus(open, "Blocked"),
                (int) views.stream().filter(i -> !"Blocked".equals(i.status()) && !i.waitingOn().isEmpty()).count(),
                (int) views.stream().filter(Item::overdue).count(),
                (int) open.stream().filter(w -> today.equals(w.getDueDate())).count(),
                (int) open.stream().filter(w -> w.getDueDate() != null && !w.getDueDate().isBefore(today)
                        && !w.getDueDate().isAfter(fridayOrToday)).count(),
                completedThisWeek,
                round2(open.stream().filter(w -> w.getEstimateHours() != null)
                        .mapToDouble(w -> Math.max(0, w.getEstimateHours() - hours.hours(w))).sum()),
                (int) open.stream().filter(w -> w.getEstimateHours() == null || w.getEstimateHours() <= 0).count());

        List<TimeLine> previousWork = entries.stream()
                .filter(e -> e.getDate().equals(prevDay))
                .sorted(Comparator.comparing(WorkItemTimeEntry::getCreatedAt, Comparator.nullsLast(Comparator.naturalOrder())))
                .map(e -> {
                    WorkItem w = entryItems.get(e.getWorkItemId());
                    return new TimeLine(e.getDate(), e.getWorkItemId(), w == null ? null : w.getCode(),
                            w == null ? "(deleted work item)" : w.getTitle(), e.getHours(), e.getNote());
                })
                .toList();
        List<Ref> completed = mine.stream()
                .filter(w -> "Done".equals(w.getStatus()) && w.getCompletedAt() != null
                        && !w.getCompletedAt().toLocalDate().isBefore(prevDay))
                .sorted(Comparator.comparing(WorkItem::getCompletedAt))
                .map(Ref::of).toList();
        List<Ref> todayRefs = open.stream().filter(w -> "In Progress".equals(w.getStatus()))
                .sorted(Comparator.comparing(WorkItem::getPriority)).map(Ref::of).toList();
        Map<String, WorkItem> openById = open.stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
        List<Ref> blockerRefs = blocked.stream().map(i -> Ref.of(openById.get(i.id()))).toList();

        return new Dashboard(
                new Me(user.getId(), CurrentUserResolver.displayName(user), user.getDepartment(), user.getTeam()),
                today, policies.hoursPerDay(), round2(perDay.getOrDefault(today, 0.0)), week, counts, queue, blocked,
                new Standup(prevDay, previousWork, completed, todayRefs, blockerRefs),
                days.stream().filter(Day::today).map(Day::dayOff).filter(Objects::nonNull).findFirst().orElse(null));
    }

    /**
     * Everything assigned to me plus items I've joined as a member (team=true, e.g. a production incident the whole team
     * works on). Done included, newest first, with dependency context.
     */
    @Transactional(readOnly = true)
    public List<Item> items(User user, com.sparkflows.swos.security.HoursView hours) {
        List<WorkItem> mine = new ArrayList<>(workItemRepository.findByAssigneeId(user.getId()));
        Set<String> assigned = mine.stream().map(WorkItem::getId).collect(Collectors.toSet());
        Set<String> joined = memberRepository.findByUserId(user.getId()).stream()
                .map(com.sparkflows.swos.entity.WorkItemMember::getWorkItemId).filter(id -> !assigned.contains(id)).collect(Collectors.toSet());
        mine.addAll(workItemRepository.findAllById(joined));
        mine.sort(Comparator.comparing(WorkItem::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())));
        return views(mine, LocalDate.now(), joined, hours);
    }

    public record TimeEntryView(String id, LocalDate date, double hours, String note, LocalDateTime createdAt,
                                String workItemId, String code, String title, String status, String projectId, String projectCode, String activityId, String activity) {}

    /** My time entries between two dates (inclusive), newest first, labelled with their work item. */
    @Transactional(readOnly = true)
    public List<TimeEntryView> timeEntries(User user, LocalDate from, LocalDate to) {
        if (from == null || to == null) bad("from and to are required (YYYY-MM-DD)");
        if (to.isBefore(from)) bad("'to' must not be before 'from'");
        if (from.plusDays(MAX_RANGE_DAYS).isBefore(to)) bad("Range can be at most " + MAX_RANGE_DAYS + " days");
        List<WorkItemTimeEntry> entries = timeRepository.findByUserIdAndDateBetween(user.getId(), from, to);
        Map<String, WorkItem> items = itemsById(entries.stream().map(WorkItemTimeEntry::getWorkItemId).collect(Collectors.toSet()));
        return entries.stream()
                .sorted(Comparator.comparing(WorkItemTimeEntry::getDate).reversed()
                        .thenComparing(WorkItemTimeEntry::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .map(e -> {
                    WorkItem w = items.get(e.getWorkItemId());
                    return new TimeEntryView(e.getId(), e.getDate(), e.getHours(), e.getNote(), e.getCreatedAt(), e.getWorkItemId(),
                            w == null ? null : w.getCode(), w == null ? "(deleted work item)" : w.getTitle(),
                            w == null ? null : w.getStatus(), w == null ? null : w.getProjectId(), w == null ? null : w.getProjectCode(),
                            e.getActivityId(), e.getActivityName());
                }).toList();
    }

    /**
     * One line of my activity feed. kind: TIME (I logged time), COMMENT (I commented), or the project-activity type of a
     * change to an item assigned to me (WORK_ITEM_UPDATED, WORK_ITEM_CREATED, …). mine = I'm known to have done it.
     */
    public record Event(String id, String kind, LocalDateTime at, boolean mine, String workItemId, String code, String title,
                        String projectCode, String summary, Double hours, String note, Map<String, Object> changes) {}

    /**
     * What I did (time logged, comments: these carry who did them) plus what happened to items assigned to me. The
     * project activity log doesn't record who made a change yet, so those rows say what changed, not who changed it.
     */
    @Transactional(readOnly = true)
    public List<Event> activity(User user, int days, com.sparkflows.swos.security.HoursView hours) {
        if (days < 1 || days > MAX_ACTIVITY_DAYS) bad("days must be between 1 and " + MAX_ACTIVITY_DAYS);
        LocalDate today = LocalDate.now();
        LocalDateTime since = today.minusDays(days - 1L).atStartOfDay();
        List<WorkItem> mine = workItemRepository.findByAssigneeId(user.getId());
        Set<String> mineIds = mine.stream().map(WorkItem::getId).collect(Collectors.toSet());

        List<WorkItemTimeEntry> entries = timeRepository.findByUserIdAndDateBetween(user.getId(), since.toLocalDate(), today);
        List<WorkItemComment> comments = commentRepository.findByAuthorIdAndCreatedAtAfter(user.getId(), since);
        List<ProjectActivity> changes = mineIds.isEmpty() ? List.of() : hours.activity(activityRepository.findBySubjectIdInAndAtAfter(mineIds, since));

        Set<String> refIds = new HashSet<>(mineIds);
        entries.forEach(e -> refIds.add(e.getWorkItemId()));
        comments.forEach(c -> refIds.add(c.getWorkItemId()));
        Map<String, WorkItem> items = itemsById(refIds);

        List<Event> out = new ArrayList<>();
        for (WorkItemTimeEntry e : entries) {
            WorkItem w = items.get(e.getWorkItemId());
            // Entries are dated, not timed: place them at the time they were recorded when it was that day.
            LocalDateTime at = e.getCreatedAt() != null && e.getCreatedAt().toLocalDate().equals(e.getDate())
                    ? e.getCreatedAt() : e.getDate().atTime(12, 0);
            out.add(new Event("time-" + e.getId(), "TIME", at, true, e.getWorkItemId(), code(w), title(w), projectCode(w),
                    "Logged " + TimesheetService.hrs(e.getHours()) + " on " + Objects.toString(code(w), "a deleted item"), e.getHours(), e.getNote(), null));
        }
        for (WorkItemComment c : comments) {
            WorkItem w = items.get(c.getWorkItemId());
            out.add(new Event("comment-" + c.getId(), "COMMENT", c.getCreatedAt(), true, c.getWorkItemId(), code(w), title(w),
                    projectCode(w), "Commented on " + Objects.toString(code(w), "a deleted item"), null, CommentText.plain(c.getBody()), null));
        }
        Set<String> skip = Set.of("WORK_ITEM_TIME_LOGGED", "WORK_ITEM_TIME_REMOVED", "WORK_ITEM_TIME_UPDATED", "WORK_ITEM_COMMENTED");
        for (ProjectActivity a : changes) {
            if (skip.contains(a.getType())) continue;   // my own are listed above; others' time/comments aren't "my activity"
            WorkItem w = items.get(a.getSubjectId());
            Object ch = a.getDetails() == null ? null : a.getDetails().get("changes");
            @SuppressWarnings("unchecked") Map<String, Object> chMap = ch instanceof Map<?, ?> m ? (Map<String, Object>) m : null;
            out.add(new Event("activity-" + a.getId(), a.getType(), a.getAt(), false, a.getSubjectId(), code(w), title(w),
                    projectCode(w), a.getSummary(), null, null, chMap));
        }
        out.sort(Comparator.comparing(Event::at, Comparator.nullsLast(Comparator.reverseOrder())));
        return out;
    }

    private Map<String, WorkItem> itemsById(Collection<String> ids) {
        if (ids.isEmpty()) return Map.of();
        return workItemRepository.findAllById(ids).stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
    }

    private static String code(WorkItem w) { return w == null ? null : w.getCode(); }
    private static String title(WorkItem w) { return w == null ? "(deleted work item)" : w.getTitle(); }
    private static String projectCode(WorkItem w) { return w == null ? null : w.getProjectCode(); }
    private static String fmt(double h) { return h == Math.rint(h) ? String.valueOf((long) h) : String.valueOf(round2(h)); }

    private static void bad(String message) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, message);
    }

    /**
     * Items with their dependency context: waitingOn = unfinished items they depend on; blocking = unfinished items
     * (anyone's) that depend on them. Done items wait on nothing.
     */
    private List<Item> views(List<WorkItem> items, LocalDate today, Set<String> team, com.sparkflows.swos.security.HoursView hours) {
        if (items.isEmpty()) return List.of();
        Set<String> ids = items.stream().map(WorkItem::getId).collect(Collectors.toSet());
        List<WorkItemDependency> deps = new ArrayList<>(dependencyRepository.findByBlockedIdIn(ids));
        deps.addAll(dependencyRepository.findByBlockerIdIn(ids));
        Set<String> otherIds = new HashSet<>();
        deps.forEach(d -> { otherIds.add(d.getBlockerId()); otherIds.add(d.getBlockedId()); });
        Map<String, WorkItem> byId = workItemRepository.findAllById(otherIds).stream()
                .collect(Collectors.toMap(WorkItem::getId, Function.identity()));
        Map<String, List<Ref>> waitingOn = new HashMap<>(), blocking = new HashMap<>();
        Set<String> seen = new HashSet<>();
        for (WorkItemDependency d : deps) {
            if (!seen.add(d.getId())) continue;   // an edge between two of my items comes back twice
            WorkItem blocker = byId.get(d.getBlockerId()), blocked = byId.get(d.getBlockedId());
            if (blocker == null || blocked == null || "Done".equals(blocker.getStatus()) || "Done".equals(blocked.getStatus())) continue;
            if (ids.contains(blocked.getId())) waitingOn.computeIfAbsent(blocked.getId(), k -> new ArrayList<>()).add(Ref.of(blocker));
            if (ids.contains(blocker.getId())) blocking.computeIfAbsent(blocker.getId(), k -> new ArrayList<>()).add(Ref.of(blocked));
        }
        return items.stream().map(w -> new Item(w.getId(), w.getCode(), w.getTitle(), w.getDescription(), w.getType(),
                w.getStatus(), w.getPriority(), w.getProjectId(), w.getProjectCode(), w.getProjectName(),
                w.getEstimateHours(), hours.logged(w), w.getStartDate(), w.getDueDate(),
                !"Done".equals(w.getStatus()) && w.getDueDate() != null && w.getDueDate().isBefore(today),
                waitingOn.getOrDefault(w.getId(), List.of()), blocking.getOrDefault(w.getId(), List.of()),
                w.getCreatedAt(), w.getUpdatedAt(), w.getCompletedAt(), team.contains(w.getId()))).toList();
    }

    private static Comparator<Item> byPriorityThenDue() {
        return Comparator.comparing((Item i) -> i.priority() == null ? "P9" : i.priority())
                .thenComparing(Item::dueDate, Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparing(Item::code, Comparator.nullsLast(Comparator.naturalOrder()));
    }

    /** The last Mon–Fri before today. */
    static LocalDate previousWorkday(LocalDate today) {
        LocalDate d = today.minusDays(1);
        while (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) d = d.minusDays(1);
        return d;
    }

    private static int countStatus(List<WorkItem> items, String status) {
        return (int) items.stream().filter(w -> status.equals(w.getStatus())).count();
    }


    private static double round2(double d) { return Math.round(d * 100.0) / 100.0; }
}
