package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The home dashboard: one organisation-wide snapshot built from existing data (projects, work items, time, timesheets,
 * leave, calendar events, project activity). No new data of its own. "This week" is Monday–Sunday of today.
 */
@Service
@RequiredArgsConstructor
public class DashboardService {

    public static final int UPCOMING_DAYS = 14;

    private final UserRepository userRepository;
    private final ProjectRepository projectRepository;
    private final ProjectExpenseRepository expenseRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemDependencyRepository dependencyRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final TimesheetRepository timesheetRepository;
    private final PersonalLeaveRepository leaveRepository;
    private final GlobalEventRepository eventRepository;
    private final ProjectActivityRepository activityRepository;
    private final DaysOffService daysOffService;

    /** Things waiting on the caller. The two approval counts are 0 for people who can't approve. */
    public record Attention(int leaveToApprove, int timesheetsToApprove, int myOverdue, int myBlocked, int myDueThisWeek,
                            int myOpen, String myTimesheetLastWeek) {}

    /** flags: "Overdue work", "Over budget", "Near budget", "Past end date", "Unassigned work", "Blocked work". */
    public record ProjectHealth(String id, String code, String name, String companyName, String status, LocalDate endDate,
                                Double budget, double spent, int openItems, int doneItems, int overdueItems, int blockedItems,
                                int unassignedItems, double remainingHours, List<String> flags) {}

    /** blockedStatus = status "Blocked"; blocked also counts open items waiting on an unfinished dependency. */
    public record Work(int open, int inProgress, int inReview, int toDo, int blockedStatus, int blocked, int overdue, int dueThisWeek,
                       int unassigned, int unestimated, int completedThisWeek, int createdThisWeek, double remainingHours) {}

    /**
     * Hours logged this week vs capacity (8h/working day less holidays and approved leave) for active people.
     * lastWeekDue: timesheets that are in or still missing. People who can't submit, or were off all week, don't count, and
     * neither do their hours in loggedLastWeek and capacityLastWeek (TimesheetReminderService.expected).
     */
    public record Time(double loggedThisWeek, double capacityThisWeek, double capacitySoFar, double loggedLastWeek,
                       double capacityLastWeek, int people, int lastWeekSubmitted, int lastWeekApproved, int lastWeekMissing, int lastWeekDue) {}

    public record Out(String userId, String name, String reason) {}

    /** kind: holiday | closure | freeze | sprint | leave | due. */
    public record Upcoming(LocalDate date, LocalDate endDate, String kind, String title, String detail, String link) {}

    public record Activity(LocalDateTime at, String projectId, String projectName, String type, String summary, String actor) {}

    public record Dashboard(String meId, String meName, LocalDate today, LocalDate weekStart, Attention attention,
                            Work work, Time time, List<ProjectHealth> projects, int draftProjects, List<Out> outToday,
                            List<Upcoming> upcoming, List<Activity> activity) {}

    /**
     * Without budgets: no budget or spending, no budget flags, and no expenses in the activity. Without everyone's hours:
     * the time figures (logged, capacity, last week's timesheets) are the reader's own, and work left is estimates only.
     */
    @Transactional(readOnly = true)
    public Dashboard build(User me, boolean budgets, java.util.function.Predicate<User> approves, com.sparkflows.swos.security.HoursView hours) {
        LocalDate today = LocalDate.now(), weekStart = TimesheetLock.weekStart(today), weekEnd = weekStart.plusDays(6);
        LocalDate lastWeek = weekStart.minusWeeks(1), horizon = today.plusDays(UPCOMING_DAYS);

        List<User> users = userRepository.findAll();
        Map<String, User> userById = users.stream().collect(Collectors.toMap(User::getId, Function.identity()));
        List<User> active = users.stream().filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus())).toList();
        List<Project> projects = projectRepository.findAll();
        Map<String, Project> projectById = projects.stream().collect(Collectors.toMap(Project::getId, Function.identity()));
        List<WorkItem> items = workItemRepository.findAll().stream().filter(w -> !WorkItemService.isGeneral(w)).toList(); // general activities aren't planned work
        List<WorkItem> open = items.stream().filter(w -> !"Done".equals(w.getStatus())).toList();

        // Open items waiting on an unfinished blocker count as blocked too.
        Map<String, WorkItem> itemById = items.stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
        Set<String> waiting = new HashSet<>();
        if (!open.isEmpty()) {
            for (WorkItemDependency d : dependencyRepository.findByBlockedIdIn(open.stream().map(WorkItem::getId).toList())) {
                WorkItem blocker = itemById.get(d.getBlockerId());
                if (blocker != null && !"Done".equals(blocker.getStatus())) waiting.add(d.getBlockedId());
            }
        }
        java.util.function.Predicate<WorkItem> blocked = w -> "Blocked".equals(w.getStatus()) || waiting.contains(w.getId());
        java.util.function.Predicate<WorkItem> overdue = w -> w.getDueDate() != null && w.getDueDate().isBefore(today);

        // ---- attention ----
        List<WorkItem> mine = open.stream().filter(w -> me.getId().equals(w.getAssigneeId())).toList();
        int leaveToApprove = (int) leaveRepository.findByStatus(LeaveService.PENDING).stream().filter(l -> approves.test(userById.get(l.getUserId()))).count();
        int tsToApprove = (int) timesheetRepository.findByStatusOrderBySubmittedAtAsc("Submitted").stream().filter(t -> approves.test(userById.get(t.getUserId()))).count();
        String myLastWeek = timesheetRepository.findByUserIdAndWeekStart(me.getId(), lastWeek).map(Timesheet::getStatus).orElse("Not submitted");
        if ("Draft".equals(myLastWeek)) myLastWeek = "Not submitted";
        Attention attention = new Attention(leaveToApprove, tsToApprove, (int) mine.stream().filter(overdue).count(),
                (int) mine.stream().filter(blocked).count(),
                (int) mine.stream().filter(w -> w.getDueDate() != null && !w.getDueDate().isBefore(today) && !w.getDueDate().isAfter(weekEnd)).count(),
                mine.size(), myLastWeek);

        // ---- work ----
        double remaining = open.stream().mapToDouble(hours::left).sum();
        Work work = new Work(open.size(), count(open, "In Progress"), count(open, "In Review"), count(open, "To Do"), count(open, "Blocked"),
                (int) open.stream().filter(blocked).count(), (int) open.stream().filter(overdue).count(),
                (int) open.stream().filter(w -> w.getDueDate() != null && !w.getDueDate().isBefore(today) && !w.getDueDate().isAfter(weekEnd)).count(),
                (int) open.stream().filter(w -> w.getAssigneeId() == null).count(),
                (int) open.stream().filter(w -> w.getEstimateHours() == null).count(),
                (int) items.stream().filter(w -> "Done".equals(w.getStatus()) && w.getCompletedAt() != null && !w.getCompletedAt().toLocalDate().isBefore(weekStart)).count(),
                (int) items.stream().filter(w -> w.getCreatedAt() != null && !w.getCreatedAt().toLocalDate().isBefore(weekStart)).count(),
                round1(remaining));

        // ---- time ----
        DaysOffService.Days off = daysOffService.between(lastWeek, horizon.isAfter(weekEnd) ? horizon : weekEnd);
        List<User> counted = active.stream().filter(u -> hours.shows(u.getId())).toList();
        double logged = 0, loggedLast = 0;
        Map<String, Double> lastByPerson = new HashMap<>();
        for (WorkItemTimeEntry e : timeRepository.findByDateBetween(lastWeek, weekEnd)) {
            if (!hours.shows(e.getUserId())) continue;
            if (e.getDate().isBefore(weekStart)) { if (e.getUserId() != null) lastByPerson.merge(e.getUserId(), e.getHours(), Double::sum); } else logged += e.getHours();
        }
        double cap = 0, capSoFar = 0, capLast = 0;
        for (User u : counted) {
            cap += off.weekHours(u.getId(), u.getRegion(), weekStart);
            capSoFar += off.hours(u.getId(), u.getRegion(), weekStart, today.isAfter(weekEnd) ? weekEnd : today);
        }
        Map<String, Timesheet> lastSheets = timesheetRepository.findByWeekStart(lastWeek).stream().collect(Collectors.toMap(Timesheet::getUserId, Function.identity()));
        int submitted = 0, approved = 0, missing = 0;
        for (User u : counted) {
            Timesheet t = lastSheets.get(u.getId());
            String s = t == null ? "Draft" : t.getStatus();
            double worked = lastByPerson.getOrDefault(u.getId(), 0.0), standard = off.weekHours(u.getId(), u.getRegion(), lastWeek);
            if (!TimesheetReminderService.expected(u, s, worked, standard)) continue;
            loggedLast += worked;
            capLast += standard;
            if ("Approved".equals(s)) approved++;
            else if ("Submitted".equals(s)) submitted++;
            else missing++;
        }
        Time time = new Time(round1(logged), cap, capSoFar, round1(loggedLast), capLast, counted.size(), submitted, approved, missing, submitted + approved + missing);

        // ---- projects ----
        Map<String, Double> spent = new HashMap<>();
        if (budgets) for (ProjectExpense x : expenseRepository.findAll()) spent.merge(x.getProjectId(), x.getAmount() == null ? 0 : x.getAmount().doubleValue(), Double::sum);
        Map<String, List<WorkItem>> byProject = items.stream().filter(w -> w.getProjectId() != null).collect(Collectors.groupingBy(WorkItem::getProjectId));
        List<ProjectHealth> health = new ArrayList<>();
        int drafts = 0;
        for (Project p : projects) {
            if (!"Active".equals(p.getStatus())) { drafts++; continue; }
            List<WorkItem> all = byProject.getOrDefault(p.getId(), List.of());
            List<WorkItem> po = all.stream().filter(w -> !"Done".equals(w.getStatus())).toList();
            int od = (int) po.stream().filter(overdue).count(), bl = (int) po.stream().filter(blocked).count();
            int un = (int) po.stream().filter(w -> w.getAssigneeId() == null).count();
            double sp = spent.getOrDefault(p.getId(), 0.0);
            // Same rule as the project's Budget tab: warning from 75% spent, over above 100%.
            List<String> flags = new ArrayList<>();
            if (od > 0) flags.add("Overdue work");
            if (p.getBudget() != null && p.getBudget() > 0 && sp > p.getBudget()) flags.add("Over budget");
            else if (p.getBudget() != null && p.getBudget() > 0 && sp >= p.getBudget() * 0.75) flags.add("Near budget");
            if (p.getEndDate() != null && p.getEndDate().isBefore(today) && !po.isEmpty()) flags.add("Past end date");
            if (bl > 0) flags.add("Blocked work");
            if (un > 0) flags.add("Unassigned work");
            double rem = po.stream().mapToDouble(hours::left).sum();
            health.add(new ProjectHealth(p.getId(), p.getCode(), p.getName(), p.getCompanyName(), p.getStatus(), p.getEndDate(),
                    budgets ? p.getBudget() : null, round2(sp), po.size(), all.size() - po.size(), od, bl, un, round1(rem), flags));
        }
        health.sort(Comparator.comparingInt((ProjectHealth h) -> -severity(h.flags())).thenComparing(ProjectHealth::name, String.CASE_INSENSITIVE_ORDER));

        // ---- who's out today ----
        List<Out> outToday = new ArrayList<>();
        if (DaysOffService.isWeekday(today)) for (User u : active) {
            String why = off.titleOn(today, u.getId(), u.getRegion());
            if (why != null) outToday.add(new Out(u.getId(), CurrentUserResolver.displayName(u), why));
        }
        outToday.sort(Comparator.comparing(Out::name, String.CASE_INSENSITIVE_ORDER));

        // ---- upcoming (today .. +14 days) ----
        List<Upcoming> upcoming = new ArrayList<>();
        for (GlobalEvent e : eventRepository.findAll()) {
            if (e.getStartDate() == null) continue;
            LocalDate s = DaysOffService.day(e.getStartDate()), en = e.getEndDate() == null ? s : DaysOffService.day(e.getEndDate());
            if (en.isBefore(today) || s.isAfter(horizon)) continue;
            upcoming.add(new Upcoming(s, en, e.getType(), e.getTitle(), e.getRegion() == null ? "Global" : e.getRegion(), "/calendars"));
        }
        for (PersonalLeave l : leaveRepository.findByStartDateLessThanEqualAndEndDateGreaterThanEqual(horizon, today)) {
            if (!LeaveService.APPROVED.equals(LeaveService.statusOf(l))) continue;
            User u = userById.get(l.getUserId());
            upcoming.add(new Upcoming(l.getStartDate(), l.getEndDate(), "leave", (u == null ? "Someone" : CurrentUserResolver.displayName(u)) + " on leave",
                    u == null ? null : u.getTeam(), "/leave"));
        }
        open.stream().filter(w -> w.getDueDate() != null && !w.getDueDate().isBefore(today) && !w.getDueDate().isAfter(today.plusDays(7)))
                .forEach(w -> upcoming.add(new Upcoming(w.getDueDate(), w.getDueDate(), "due", w.getCode() + " " + w.getTitle(),
                        (w.getAssigneeName() == null ? "Unassigned" : w.getAssigneeName()) + " · " + Objects.toString(w.getProjectName(), ""),
                        "/work-items/item/" + w.getCode())));
        upcoming.sort(Comparator.comparing(Upcoming::date).thenComparing(u -> "due".equals(u.kind())).thenComparing(Upcoming::title));

        // ---- activity ----
        List<ProjectActivity> recent = hours.activity(activityRepository.findTop20ByOrderByAtDesc());
        List<Activity> activity = (budgets ? recent : ProjectActivityService.withoutBudget(recent)).stream().map(a -> {
            Project p = projectById.get(a.getProjectId());
            return new Activity(a.getAt(), a.getProjectId(), p == null ? null : p.getName(), a.getType(), a.getSummary(), a.getActor());
        }).toList();

        return new Dashboard(me.getId(), CurrentUserResolver.displayName(me), today, weekStart, attention, work, time,
                health, drafts, outToday, upcoming.size() > 40 ? upcoming.subList(0, 40) : upcoming, activity);
    }

    private static int severity(List<String> flags) {
        int s = 0;
        for (String f : flags) s += switch (f) { case "Over budget", "Overdue work" -> 10; case "Past end date", "Blocked work" -> 5; default -> 1; };
        return s;
    }

    private static int count(List<WorkItem> l, String status) { return (int) l.stream().filter(w -> status.equals(w.getStatus())).count(); }
    private static double round1(double d) { return Math.round(d * 10.0) / 10.0; }
    private static double round2(double d) { return Math.round(d * 100.0) / 100.0; }
}
