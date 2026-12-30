package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.Timesheet;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.ProjectRepository;
import com.sparkflows.swos.repository.TimesheetRepository;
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
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.TextStyle;
import java.util.*;
import java.util.function.Function;
import java.util.function.Predicate;
import java.util.stream.Collectors;

/**
 * Weekly timesheets built from work-item time entries: the week view with pre-submit checks, the
 * Draft → Submitted → Approved/Rejected workflow, history, the approval inbox, a team roll-up and exception rules.
 *
 * A person's manager (User.manager) or an administrator decides (ApprovalAccess). Team leads also see their team's
 * timesheets (TimesheetAccess); canDecide in the inbox marks the ones the caller may approve.
 */
@Service
@RequiredArgsConstructor
public class TimesheetService {

    // Standard week, long-day warning and daily cap come from Administration → Policies (PolicyService).
    public static final int MAX_NOTE = 1000;
    private static final int HISTORY_WEEKS = 104;
    private static final DateTimeFormatter LABEL = DateTimeFormatter.ofPattern("MMM d");

    private final TimesheetRepository timesheetRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final WorkItemRepository workItemRepository;
    private final ProjectRepository projectRepository;
    private final UserRepository userRepository;
    private final DaysOffService daysOffService;
    private final PolicyService policies;
    private final NotificationService notifications;
    private final com.sparkflows.swos.repository.PersonalLeaveRepository leaveRepository;

    // ---------- views ----------

    /** One line of logged time (live entry, or a row of a submission snapshot). */
    public record Line(String entryId, String workItemId, String code, String title, String projectId, String projectCode,
                       String projectName, LocalDate date, double hours, String note, String activityId, String activity) {}

    /** One work item, or one of its activities when the time names one. */
    public record Row(String workItemId, String code, String title, String itemStatus, String projectId, String projectCode,
                      String projectName, String classification, Double estimateHours, Double itemLoggedHours,
                      List<Double> days, double total, int entriesWithoutNote, List<String> notes, String activityId, String activity) {}

    /**
     * dayOff: the holiday/closure title (or "Leave") when this weekday is off for the person, else null.
     * hours includes leaveHours (approved leave counts as time on the timesheet).
     */
    public record DayTotal(LocalDate date, double hours, boolean weekend, boolean future, boolean today, String dayOff, double leaveHours) {}

    /** A day of approved leave shown as time: type is "Vacation", "Sick", "Personal" or "Leave". */
    public record LeaveDay(LocalDate date, String type, double hours) {}

    /** level: ok | warn | error. Errors block submission. */
    public record Check(String key, String level, String title, String detail) {}

    public record WeekView(String userId, String userName, String manager, LocalDate weekStart, LocalDate weekEnd,
                           String status, String timesheetId, boolean locked, boolean fromSnapshot,
                           double totalHours, double standardHours, double leaveHours, List<LeaveDay> leave,
                           Map<String, Double> byClassification,
                           List<DayTotal> days, List<Row> rows, List<Line> lines, List<Check> checks, boolean canSubmit,
                           LocalDateTime submittedAt, String submitNote, String decidedByName, LocalDateTime decidedAt,
                           String decisionNote, List<Map<String, Object>> trail) {

        /** The same week, with each item's logged hours as the reader may see them (all, or only their own). */
        public WeekView withItemHours(com.sparkflows.swos.security.HoursView hours) {
            List<Row> r = rows.stream().map(x -> new Row(x.workItemId(), x.code(), x.title(), x.itemStatus(), x.projectId(), x.projectCode(),
                    x.projectName(), x.classification(), x.estimateHours(), hours.all() ? x.itemLoggedHours() : hours.own(x.workItemId()),
                    x.days(), x.total(), x.entriesWithoutNote(), x.notes(), x.activityId(), x.activity())).toList();
            return new WeekView(userId, userName, manager, weekStart, weekEnd, status, timesheetId, locked, fromSnapshot, totalHours, standardHours,
                    leaveHours, leave, byClassification, days, r, lines, checks, canSubmit, submittedAt, submitNote, decidedByName, decidedAt,
                    decisionNote, trail);
        }
    }

    @Transactional(readOnly = true)
    public WeekView myWeek(User me, LocalDate anyDay) {
        return weekFor(me, TimesheetLock.weekStart(anyDay == null ? LocalDate.now() : anyDay));
    }

    @Transactional(readOnly = true)
    public WeekView byId(String id) {
        Timesheet t = find(id);
        User owner = userRepository.findById(t.getUserId()).orElseGet(() -> ghost(t));
        return weekFor(owner, t.getWeekStart());
    }

    /** One timesheet, if its owner is someone the caller may see (TimesheetAccess); 403 otherwise. */
    @Transactional(readOnly = true)
    public WeekView byId(String id, Predicate<User> visible, Predicate<User> seesLeaveType) {
        Timesheet t = find(id);
        User owner = userRepository.findById(t.getUserId()).orElseGet(() -> ghost(t));
        if (!visible.test(owner))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can only open your own timesheets, or those of your team or people who report to you");
        return weekFor(owner, t.getWeekStart(), seesLeaveType.test(owner));
    }

    private WeekView weekFor(User user, LocalDate weekStart) { return weekFor(user, weekStart, true); }

    /** Without leaveType, approved leave is just "Leave", not "Sick leave" etc. */
    private WeekView weekFor(User user, LocalDate weekStart, boolean leaveType) {
        LocalDate today = LocalDate.now(), weekEnd = weekStart.plusDays(6);
        Optional<Timesheet> ts = timesheetRepository.findByUserIdAndWeekStart(user.getId(), weekStart);
        String status = ts.map(Timesheet::getStatus).orElse("Draft");
        boolean snapshot = ts.isPresent() && isLocked(status) && ts.get().getSnapshot() != null;

        List<Line> lines = snapshot ? fromSnapshot(ts.get().getSnapshot()) : liveLines(user.getId(), weekStart, weekEnd);
        Map<String, WorkItem> items = itemsById(lines.stream().map(Line::workItemId).collect(Collectors.toSet()));
        Map<String, Project> projects = projectsById(lines.stream().map(Line::projectId).filter(Objects::nonNull).collect(Collectors.toSet()));

        List<Row> rows = rows(lines, weekStart, items, projects);
        DaysOffService.Days off = daysOffService.between(weekStart, weekEnd);
        // Approved leave counts as time: each leave weekday adds a working day's hours to the day, the week and the standard
        // (so 32h worked + 8h leave = 40h of 40h). Holidays and closures still just lower the standard.
        List<LeaveDay> leave = leaveTime(user.getId(), user.getRegion(), weekStart, weekEnd, off).stream()
                .map(l -> leaveType ? l : new LeaveDay(l.date(), "Leave", l.hours())).toList();
        double leaveHours = round2(leave.stream().mapToDouble(LeaveDay::hours).sum());
        double standard = round2(off.weekHours(user.getId(), user.getRegion(), weekStart) + leaveHours);
        List<DayTotal> days = new ArrayList<>();
        for (int i = 0; i < 7; i++) {
            LocalDate d = weekStart.plusDays(i);
            double lh = round2(leaveOn(leave, d));
            double h = round2(lines.stream().filter(l -> l.date().equals(d)).mapToDouble(Line::hours).sum() + lh);
            days.add(new DayTotal(d, h, i >= 5, d.isAfter(today), d.equals(today), off.titleOn(d, user.getId(), user.getRegion()), lh));
        }
        double total = round2(lines.stream().mapToDouble(Line::hours).sum() + leaveHours);
        Map<String, Double> byClass = new LinkedHashMap<>();
        for (String c : List.of("Billable", "CapEx", "OpEx", "Unclassified")) byClass.put(c, 0.0);
        rows.forEach(r -> byClass.merge(r.classification(), r.total(), (a, b) -> round2(a + b)));
        byClass.put("Leave", leaveHours);

        List<Check> checks = checks(weekStart, days, lines, items, total, today, standard);
        if (!snapshot) activityCheck(lines, items, projects).ifPresent(checks::add);
        boolean canSubmit = ("Draft".equals(status) || "Rejected".equals(status))
                && !weekStart.isAfter(today) && checks.stream().noneMatch(c -> "error".equals(c.level()));

        Timesheet t = ts.orElse(null);
        return new WeekView(user.getId(), CurrentUserResolver.displayName(user), managerName(user, userRepository.findAll()), weekStart, weekEnd, status,
                t == null ? null : t.getId(), isLocked(status), snapshot, total, standard, leaveHours, leave, byClass, days, rows,
                lines.stream().sorted(Comparator.comparing(Line::date).thenComparing(l -> Objects.toString(l.code(), ""))).toList(),
                checks, canSubmit,
                t == null ? null : t.getSubmittedAt(), t == null ? null : t.getSubmitNote(),
                t == null ? null : t.getDecidedByName(), t == null ? null : t.getDecidedAt(), t == null ? null : t.getDecisionNote(),
                t == null || t.getTrail() == null ? List.of() : t.getTrail());
    }

    private List<Row> rows(List<Line> lines, LocalDate weekStart, Map<String, WorkItem> items, Map<String, Project> projects) {
        Map<String, List<Line>> byItem = lines.stream().collect(Collectors.groupingBy(l -> l.workItemId() + '|' + Objects.toString(l.activityId(), ""), LinkedHashMap::new, Collectors.toList()));
        List<Row> rows = new ArrayList<>();
        byItem.forEach((key, ls) -> {
            Line first = ls.get(0);
            String itemId = first.workItemId();
            WorkItem w = items.get(itemId);
            List<Double> days = new ArrayList<>();
            for (int i = 0; i < 7; i++) {
                LocalDate d = weekStart.plusDays(i);
                days.add(round2(ls.stream().filter(l -> l.date().equals(d)).mapToDouble(Line::hours).sum()));
            }
            String projectId = w != null ? w.getProjectId() : first.projectId();
            rows.add(new Row(itemId, w != null ? w.getCode() : first.code(), w != null ? w.getTitle() : first.title(),
                    w == null ? null : w.getStatus(), projectId,
                    w != null ? w.getProjectCode() : first.projectCode(), w != null ? w.getProjectName() : first.projectName(),
                    classify(projects.get(projectId)), w == null ? null : w.getEstimateHours(), w == null ? null : w.getLoggedHours(),
                    days, round2(ls.stream().mapToDouble(Line::hours).sum()),
                    (int) ls.stream().filter(l -> l.note() == null || l.note().isBlank()).count(),
                    ls.stream().map(Line::note).filter(n -> n != null && !n.isBlank()).distinct().toList(),
                    first.activityId(), first.activity()));
        });
        rows.sort(Comparator.comparing((Row r) -> Objects.toString(r.projectCode(), "")).thenComparing(r -> Objects.toString(r.code(), ""))
                .thenComparing(r -> Objects.toString(r.activity(), "")));
        return rows;
    }

    /** Time logged without an activity on a project that asks for one (logged before the project did) has to be fixed first. */
    private static Optional<Check> activityCheck(List<Line> lines, Map<String, WorkItem> items, Map<String, Project> projects) {
        List<Line> missing = lines.stream().filter(l -> l.activityId() == null && WorkActivityService.needsActivity(items.get(l.workItemId()), projects.get(l.projectId()))).toList();
        return missing.isEmpty() ? Optional.empty() : Optional.of(new Check("activity", "error",
                missing.size() == 1 ? "1 entry needs an activity" : missing.size() + " entries need an activity",
                missing.stream().map(l -> dow(l.date()) + " " + l.code()).distinct().collect(Collectors.joining(", ")) + ". Choose one in the week grid or by editing the entry."));
    }

    /** Pre-submit checks. Only "error" blocks submitting. */
    private List<Check> checks(LocalDate weekStart, List<DayTotal> days, List<Line> lines, Map<String, WorkItem> items,
                               double total, LocalDate today, double standard) {
        List<Check> out = new ArrayList<>();
        List<String> offDays = days.stream().filter(d -> d.dayOff() != null && d.leaveHours() == 0).map(d -> dow(d.date()) + " " + d.dayOff()).toList();
        String offNote = offDays.isEmpty() ? "" : " (" + String.join(", ", offDays) + " off)";
        if (total <= 0) out.add(new Check("total", "error", "No time logged", "Log time on work items before submitting."));
        else if (total < standard) out.add(new Check("total", "warn", hrs(total) + " of " + hrs(standard) + " standard",
                hrs(standard - total) + " short of this week's standard" + offNote + "."));
        else out.add(new Check("total", total > standard ? "warn" : "ok", hrs(total) + " logged",
                total > standard ? hrs(total - standard) + " over the " + hrs(standard) + " standard" + offNote + " (overtime)." : "Meets this week's " + hrs(standard) + " standard" + offNote + "."));

        List<String> missing = days.stream().filter(d -> !d.weekend() && !d.future() && d.dayOff() == null && d.hours() == 0).map(d -> dow(d.date())).toList();
        out.add(missing.isEmpty() ? new Check("missing", "ok", "Every working day has time", "")
                : new Check("missing", "warn", missing.size() + " working " + (missing.size() == 1 ? "day" : "days") + " with no time", String.join(", ", missing)));

        List<String> longDays = days.stream().filter(d -> d.hours() > policies.longDayHours()).map(d -> dow(d.date()) + " " + hrs(d.hours())).toList();
        boolean overCap = days.stream().anyMatch(d -> d.hours() > policies.dailyCapHours());
        out.add(longDays.isEmpty() ? new Check("daily", "ok", "No day over " + hrs(policies.longDayHours()), "")
                : new Check("daily", "warn", overCap ? "Day over the " + hrs(policies.dailyCapHours()) + " cap" : "Long " + (longDays.size() == 1 ? "day" : "days"), String.join(", ", longDays)));

        long noNote = lines.stream().filter(l -> l.note() == null || l.note().isBlank()).count();
        out.add(noNote == 0 ? new Check("notes", "ok", "Every entry has a note", "")
                : new Check("notes", "warn", noNote + " of " + lines.size() + " entries have no note", "Notes help your approver."));

        List<String> afterDone = lines.stream().filter(l -> {
            WorkItem w = items.get(l.workItemId());
            return w != null && w.getCompletedAt() != null && "Done".equals(w.getStatus()) && l.date().isAfter(w.getCompletedAt().toLocalDate());
        }).map(Line::code).distinct().toList();
        if (!afterDone.isEmpty()) out.add(new Check("afterDone", "warn", "Time after an item was finished", String.join(", ", afterDone)));

        double weekend = days.stream().filter(DayTotal::weekend).mapToDouble(DayTotal::hours).sum();
        if (weekend > 0) out.add(new Check("weekend", "warn", hrs(weekend) + " on the weekend", ""));

        if (weekStart.isAfter(today)) out.add(new Check("future", "error", "This week hasn't started", ""));
        else if (weekStart.plusDays(4).isAfter(today)) out.add(new Check("early", "warn", "The week isn't over yet",
                "You can still submit; you won't be able to log more time this week until it's recalled."));
        return out;
    }

    // ---------- workflow ----------

    @Transactional
    public WeekView submit(User me, LocalDate anyDay, String note, boolean attested) {
        if (anyDay == null) bad("weekStart is required");
        LocalDate weekStart = TimesheetLock.weekStart(anyDay);
        WeekView view = weekFor(me, weekStart);
        if (!"Draft".equals(view.status()) && !"Rejected".equals(view.status())) bad("This timesheet is already " + view.status().toLowerCase());
        if (!attested) bad("Confirm the hours are accurate before submitting");
        view.checks().stream().filter(c -> "error".equals(c.level())).findFirst().ifPresent(c -> bad(c.title()));
        String cleanNote = clean(note);

        Timesheet t = timesheetRepository.findByUserIdAndWeekStart(me.getId(), weekStart).orElseGet(() -> create(me, weekStart));
        t.setStatus("Submitted");
        t.setTotalHours(view.totalHours());
        t.setSubmittedAt(LocalDateTime.now());
        t.setSubmitNote(cleanNote);
        t.setDecidedById(null);
        t.setDecidedByName(null);
        t.setDecidedAt(null);
        t.setDecisionNote(null);
        t.setSnapshot(view.lines().stream().map(TimesheetService::snapshotRow).toList());
        trail(t, "Submitted", me, (cleanNote == null ? "" : cleanNote + " · ") + hrs(view.totalHours()));
        timesheetRepository.save(t);
        notifications.timesheetSubmitted(t, me);
        return weekFor(me, weekStart);
    }

    /** Owner pulls a submitted (not yet decided) timesheet back to Draft. */
    @Transactional
    public WeekView recall(User me, LocalDate anyDay) {
        if (anyDay == null) bad("weekStart is required");
        LocalDate weekStart = TimesheetLock.weekStart(anyDay);
        Timesheet t = timesheetRepository.findByUserIdAndWeekStart(me.getId(), weekStart)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "This week hasn't been submitted"));
        if (!"Submitted".equals(t.getStatus())) bad("Only a submitted timesheet can be recalled (this one is " + t.getStatus().toLowerCase() + ")");
        t.setStatus("Draft");
        t.setSnapshot(new ArrayList<>());
        trail(t, "Recalled", me, null);
        timesheetRepository.save(t);
        notifications.timesheetRecalled(t);
        return weekFor(me, weekStart);
    }

    @Transactional
    public WeekView approve(String id, User approver, String note) {
        Timesheet t = decide(id, approver, "Submitted", "approve");
        t.setStatus("Approved");
        t.setDecisionNote(clean(note));
        trail(t, "Approved", approver, t.getDecisionNote());
        timesheetRepository.save(t);
        notifications.timesheetDecided(t, approver, "TIMESHEET_APPROVED");
        return byId(id);
    }

    @Transactional
    public WeekView reject(String id, User approver, String note) {
        String reason = clean(note);
        if (reason == null) bad("Say what needs fixing so it can be corrected");
        Timesheet t = decide(id, approver, "Submitted", "reject");
        t.setStatus("Rejected");
        t.setDecisionNote(reason);
        t.setSnapshot(new ArrayList<>());   // editable again: show live entries
        trail(t, "Rejected", approver, reason);
        timesheetRepository.save(t);
        notifications.timesheetDecided(t, approver, "TIMESHEET_REJECTED");
        return byId(id);
    }

    /** Approved → Draft so the owner can correct it. */
    @Transactional
    public WeekView reopen(String id, User approver, String note) {
        String reason = clean(note);
        if (reason == null) bad("Say why it's being reopened");
        Timesheet t = decide(id, approver, "Approved", "reopen");
        t.setStatus("Draft");
        t.setDecisionNote(reason);
        t.setSnapshot(new ArrayList<>());
        trail(t, "Reopened", approver, reason);
        timesheetRepository.save(t);
        notifications.timesheetDecided(t, approver, "TIMESHEET_REOPENED");
        return byId(id);
    }

    private Timesheet decide(String id, User approver, String expected, String verb) {
        Timesheet t = find(id);
        if (approver.getId().equals(t.getUserId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can't " + verb + " your own timesheet");
        }
        if (!expected.equals(t.getStatus())) bad("Only a " + expected.toLowerCase() + " timesheet can be " + verb + (verb.endsWith("e") ? "d" : "ed")
                + " (this one is " + t.getStatus().toLowerCase() + ")");
        t.setDecidedById(approver.getId());
        t.setDecidedByName(CurrentUserResolver.displayName(approver));
        t.setDecidedAt(LocalDateTime.now());
        return t;
    }

    // ---------- history & inbox ----------

    public record WeekSummary(LocalDate weekStart, LocalDate weekEnd, String status, String timesheetId, double totalHours,
                              int entries, LocalDateTime submittedAt, LocalDateTime decidedAt, String decidedByName) {}

    /** My weeks: any with a timesheet or logged time, plus the current week. Newest first. */
    @Transactional(readOnly = true)
    public List<WeekSummary> history(User me) {
        LocalDate current = TimesheetLock.weekStart(LocalDate.now());
        Map<LocalDate, List<WorkItemTimeEntry>> byWeek = timeRepository.findByUserIdOrderByDateDesc(me.getId()).stream()
                .collect(Collectors.groupingBy(e -> TimesheetLock.weekStart(e.getDate())));
        Map<LocalDate, Timesheet> sheets = timesheetRepository.findByUserIdOrderByWeekStartDesc(me.getId()).stream()
                .collect(Collectors.toMap(Timesheet::getWeekStart, Function.identity()));
        TreeSet<LocalDate> weeks = new TreeSet<>(Comparator.reverseOrder());
        weeks.addAll(byWeek.keySet());
        weeks.addAll(sheets.keySet());
        weeks.add(current);
        return weeks.stream().filter(w -> !w.isAfter(current)).limit(HISTORY_WEEKS).map(w -> {
            Timesheet t = sheets.get(w);
            List<WorkItemTimeEntry> es = byWeek.getOrDefault(w, List.of());
            boolean snap = t != null && isLocked(t.getStatus()) && t.getTotalHours() != null;
            double total = snap ? t.getTotalHours() : round2(es.stream().mapToDouble(WorkItemTimeEntry::getHours).sum()
                    + leaveTime(me.getId(), me.getRegion(), w, w.plusDays(6), daysOffService.between(w, w.plusDays(6))).stream().mapToDouble(LeaveDay::hours).sum());
            return new WeekSummary(w, w.plusDays(6), t == null ? "Draft" : t.getStatus(), t == null ? null : t.getId(), total,
                    snap && t.getSnapshot() != null ? t.getSnapshot().size() : es.size(),
                    t == null ? null : t.getSubmittedAt(), t == null ? null : t.getDecidedAt(), t == null ? null : t.getDecidedByName());
        }).toList();
    }

    public record InboxItem(String id, String userId, String userName, String department, String team, boolean directReport,
                            LocalDate weekStart, String status, double totalHours, LocalDateTime submittedAt, String submitNote,
                            String decidedByName, LocalDateTime decidedAt, String decisionNote, List<String> warnings, boolean canDecide) {}

    public record Inbox(List<InboxItem> pending, List<InboxItem> recent) {}

    /** Others' submitted timesheets (oldest first), and ones decided in the last 14 days. Never the caller's own; only people in `visible`. */
    @Transactional(readOnly = true)
    public Inbox inbox(User approver, Predicate<User> visible, Predicate<User> approves) {
        String me = approver.getId();
        List<Timesheet> pending = timesheetRepository.findByStatusOrderBySubmittedAtAsc("Submitted").stream()
                .filter(t -> !me.equals(t.getUserId())).toList();
        List<Timesheet> recent = timesheetRepository.findByDecidedAtAfterOrderByDecidedAtDesc(LocalDateTime.now().minusDays(14)).stream()
                .filter(t -> !me.equals(t.getUserId()) && !"Submitted".equals(t.getStatus())).toList();
        Map<String, User> users = userRepository.findAllById(
                        concat(pending, recent).stream().map(Timesheet::getUserId).collect(Collectors.toSet()))
                .stream().collect(Collectors.toMap(User::getId, Function.identity()));
        Predicate<Timesheet> shown = t -> visible.test(users.getOrDefault(t.getUserId(), ghost(t)));
        Function<Timesheet, InboxItem> toItem = t -> {
            User u = users.getOrDefault(t.getUserId(), ghost(t));
            List<String> warnings = "Submitted".equals(t.getStatus())
                    ? weekFor(u, t.getWeekStart()).checks().stream().filter(c -> !"ok".equals(c.level()) && !"early".equals(c.key()))
                        .map(c -> c.title() + (c.detail().isEmpty() || c.key().equals("total") ? "" : ": " + c.detail())).toList()
                    : List.of();
            return new InboxItem(t.getId(), t.getUserId(), CurrentUserResolver.displayName(u), u.getDepartment(), u.getTeam(),
                    isManagedBy(u, approver), t.getWeekStart(), t.getStatus(), t.getTotalHours() == null ? 0 : t.getTotalHours(),
                    t.getSubmittedAt(), t.getSubmitNote(), t.getDecidedByName(), t.getDecidedAt(), t.getDecisionNote(), warnings, approves.test(u));
        };
        return new Inbox(pending.stream().filter(shown).map(toItem).toList(), recent.stream().filter(shown).map(toItem).toList());
    }

    // ---------- team & exceptions ----------

    /** expected: false when there is nothing to submit (can't submit timesheets, or off all week). */
    public record TeamRow(String userId, String userName, String department, String team, String manager,
                          List<Double> days, double totalHours, double billableHours, String status, String timesheetId,
                          int exceptions, double standardHours, List<String> daysOff, boolean expected) {}

    public record Finding(String id, String severity, String rule, String userId, String userName, String title,
                            String detail, LocalDate date, String workItemCode, String timesheetId) {}

    /** standardHours is the full 40h week; each row carries its own standard after days off. */
    public record TeamWeek(LocalDate weekStart, LocalDate weekEnd, double standardHours, List<TeamRow> rows,
                           List<String> departments, List<String> teams) {}

    @Transactional(readOnly = true)
    public TeamWeek team(LocalDate anyDay, String department, String team, Predicate<User> visible) {
        LocalDate weekStart = TimesheetLock.weekStart(anyDay == null ? LocalDate.now() : anyDay);
        WeekData data = weekData(weekStart);
        List<User> people = data.people().stream().filter(visible).toList(), accounts = userRepository.findAll();
        List<TeamRow> rows = new ArrayList<>();
        for (User u : people) {
            if (!blank(department) && !department.equals(u.getDepartment())) continue;
            if (!blank(team) && !team.equals(u.getTeam())) continue;
            List<Line> ls = data.lines().getOrDefault(u.getId(), List.of());
            Timesheet t = data.sheets().get(u.getId());
            List<LeaveDay> uLeave = leaveTime(u.getId(), u.getRegion(), weekStart, weekStart.plusDays(6), data.off());
            double leaveHours = uLeave.stream().mapToDouble(LeaveDay::hours).sum();
            List<Double> days = new ArrayList<>();
            for (int i = 0; i < 7; i++) {
                LocalDate d = weekStart.plusDays(i);
                days.add(round2(ls.stream().filter(l -> l.date().equals(d)).mapToDouble(Line::hours).sum() + leaveOn(uLeave, d)));
            }
            double billable = round2(ls.stream().filter(l -> "Billable".equals(classify(data.projects().get(l.projectId())))).mapToDouble(Line::hours).sum());
            rows.add(new TeamRow(u.getId(), CurrentUserResolver.displayName(u), u.getDepartment(), u.getTeam(), managerName(u, accounts), days,
                    round2(ls.stream().mapToDouble(Line::hours).sum() + leaveHours), billable, t == null ? "Draft" : t.getStatus(),
                    t == null ? null : t.getId(), exceptionsFor(u, ls, t, weekStart, data).size(),
                    round2(data.off().weekHours(u.getId(), u.getRegion(), weekStart) + leaveHours), offList(data.off(), weekStart, u.getId(), u.getRegion()),
                    TimesheetReminderService.expected(u, t == null ? "Draft" : t.getStatus(), ls.stream().mapToDouble(Line::hours).sum(),
                            data.off().weekHours(u.getId(), u.getRegion(), weekStart))));
        }
        rows.sort(Comparator.comparing(TeamRow::userName, String.CASE_INSENSITIVE_ORDER));
        return new TeamWeek(weekStart, weekStart.plusDays(6), policies.weeklyHours(), rows,
                people.stream().map(User::getDepartment).filter(s -> !blank(s)).distinct().sorted().toList(),
                people.stream().map(User::getTeam).filter(s -> !blank(s)).distinct().sorted().toList());
    }

    @Transactional(readOnly = true)
    public List<Finding> exceptions(LocalDate anyDay, Predicate<User> visible) {
        LocalDate weekStart = TimesheetLock.weekStart(anyDay == null ? LocalDate.now() : anyDay);
        WeekData data = weekData(weekStart);
        List<Finding> out = new ArrayList<>();
        for (User u : data.people()) {
            if (!visible.test(u)) continue;
            out.addAll(exceptionsFor(u, data.lines().getOrDefault(u.getId(), List.of()), data.sheets().get(u.getId()), weekStart, data));
        }
        Map<String, Integer> rank = Map.of("critical", 0, "warning", 1, "info", 2);
        out.sort(Comparator.comparing((Finding e) -> rank.get(e.severity())).thenComparing(Finding::userName, String.CASE_INSENSITIVE_ORDER));
        return out;
    }

    private List<Finding> exceptionsFor(User u, List<Line> ls, Timesheet t, LocalDate weekStart, WeekData data) {
        LocalDate today = LocalDate.now(), friday = weekStart.plusDays(4);
        String uid = u.getId(), name = CurrentUserResolver.displayName(u), tid = t == null ? null : t.getId();
        String status = t == null ? "Draft" : t.getStatus();
        String key = uid + ":" + weekStart + ":";
        List<Finding> out = new ArrayList<>();
        double total = round2(ls.stream().mapToDouble(Line::hours).sum());
        double std = data.off().weekHours(u.getId(), u.getRegion(), weekStart);
        Set<LocalDate> off = data.off().offFor(u.getId(), u.getRegion());

        if (total > std) {
            double ot = round2(total - std);
            out.add(new Finding(key + "overtime", total > std * 1.2 ? "critical" : "warning", "Overtime", uid, name,
                    hrs(ot) + " overtime", hrs(total) + " logged against a " + hrs(std) + " week", null, null, tid));
        }
        Map<LocalDate, Double> perDay = ls.stream().collect(Collectors.groupingBy(Line::date, TreeMap::new, Collectors.summingDouble(Line::hours)));
        perDay.forEach((d, h) -> {
            if (h > policies.longDayHours()) out.add(new Finding(key + "day:" + d, h > policies.dailyCapHours() ? "critical" : "warning", "Long day", uid, name,
                    hrs(round2(h)) + " on " + dow(d), "Over the " + hrs(h > policies.dailyCapHours() ? policies.dailyCapHours() : policies.longDayHours()) + " "
                    + (h > policies.dailyCapHours() ? "daily cap" : "long-day threshold"), d, null, tid));
            if (d.getDayOfWeek() == DayOfWeek.SATURDAY || d.getDayOfWeek() == DayOfWeek.SUNDAY) {
                out.add(new Finding(key + "weekend:" + d, "info", "Weekend work", uid, name, hrs(round2(h)) + " on " + dow(d), "", d, null, tid));
            }
        });
        boolean weekOver = friday.isBefore(today);
        if (weekOver && total == 0) {
            // Not for people with nothing to submit: their role can't, an administrator, or off all week.
            if (TimesheetReminderService.expected(u, status, total, std)) out.add(new Finding(key + "none", "warning", "No time logged", uid, name, "No time logged this week", "", null, null, tid));
        } else if (weekOver && total < std) {
            out.add(new Finding(key + "under", total < std / 2 ? "critical" : "warning", "Under-logged", uid, name,
                    hrs(round2(std - total)) + " short", hrs(total) + " of " + hrs(std), null, null, tid));
        }
        if (total > 0) {
            List<String> gaps = new ArrayList<>();
            for (int i = 0; i < 5; i++) {
                LocalDate d = weekStart.plusDays(i);
                if (d.isBefore(today) && !perDay.containsKey(d) && !off.contains(d)) gaps.add(dow(d));
            }
            if (!gaps.isEmpty()) out.add(new Finding(key + "gaps", "info", "Missing days", uid, name,
                    gaps.size() + " working " + (gaps.size() == 1 ? "day" : "days") + " with no time", String.join(", ", gaps), null, null, tid));
        }
        if (weekOver && total > 0 && ("Draft".equals(status) || "Rejected".equals(status))) {
            out.add(new Finding(key + "unsubmitted", "Rejected".equals(status) ? "warning" : "info", "Not submitted", uid, name,
                    "Rejected".equals(status) ? "Rejected and not yet resubmitted" : "Week ended, timesheet not submitted",
                    "Rejected".equals(status) && t.getDecisionNote() != null ? t.getDecisionNote() : "", null, null, tid));
        }
        ls.stream().filter(l -> {
            WorkItem w = data.items().get(l.workItemId());
            return w != null && "Done".equals(w.getStatus()) && w.getCompletedAt() != null && l.date().isAfter(w.getCompletedAt().toLocalDate());
        }).map(Line::code).distinct().forEach(code -> out.add(new Finding(key + "afterDone:" + code, "warning", "Time after completion",
                uid, name, "Time on " + code + " after it was finished", "", null, code, tid)));
        double unclassified = round2(ls.stream().filter(l -> "Unclassified".equals(classify(data.projects().get(l.projectId())))).mapToDouble(Line::hours).sum());
        if (unclassified > 0) out.add(new Finding(key + "unclassified", "info", "Unclassified time", uid, name,
                hrs(unclassified) + " on projects without an accounting model", "Set the project's accounting model to classify it", null, null, tid));
        return out;
    }

    private record WeekData(List<User> people, Map<String, List<Line>> lines, Map<String, Timesheet> sheets,
                            Map<String, WorkItem> items, Map<String, Project> projects, DaysOffService.Days off) {}

    /** Active users plus anyone with time or a timesheet that week; lines per user (snapshots for locked weeks). */
    private WeekData weekData(LocalDate weekStart) {
        LocalDate weekEnd = weekStart.plusDays(6);
        Map<String, Timesheet> sheets = timesheetRepository.findByWeekStart(weekStart).stream()
                .collect(Collectors.toMap(Timesheet::getUserId, Function.identity()));
        List<WorkItemTimeEntry> entries = timeRepository.findByDateBetween(weekStart, weekEnd).stream().filter(e -> e.getUserId() != null).toList();
        Map<String, WorkItem> items = itemsById(entries.stream().map(WorkItemTimeEntry::getWorkItemId).collect(Collectors.toSet()));
        Set<String> involved = new HashSet<>(sheets.keySet());
        entries.forEach(e -> involved.add(e.getUserId()));
        List<User> people = userRepository.findAll().stream()
                .filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()) || involved.contains(u.getId())).toList();

        Map<String, List<Line>> lines = new HashMap<>();
        Map<String, List<WorkItemTimeEntry>> byUser = entries.stream().collect(Collectors.groupingBy(WorkItemTimeEntry::getUserId));
        for (User u : people) {
            Timesheet t = sheets.get(u.getId());
            if (t != null && isLocked(t.getStatus()) && t.getSnapshot() != null) lines.put(u.getId(), fromSnapshot(t.getSnapshot()));
            else lines.put(u.getId(), byUser.getOrDefault(u.getId(), List.of()).stream().map(e -> line(e, items.get(e.getWorkItemId()))).toList());
        }
        Set<String> moreItems = lines.values().stream().flatMap(List::stream).map(Line::workItemId).filter(id -> !items.containsKey(id)).collect(Collectors.toSet());
        Map<String, WorkItem> allItems = new HashMap<>(items);
        allItems.putAll(itemsById(moreItems));
        Map<String, Project> projects = projectsById(lines.values().stream().flatMap(List::stream).map(Line::projectId)
                .filter(Objects::nonNull).collect(Collectors.toSet()));
        return new WeekData(people, lines, sheets, allItems, projects, daysOffService.between(weekStart, weekEnd));
    }

    // ---------- helpers ----------

    private static List<String> offList(DaysOffService.Days off, LocalDate weekStart, String userId, String region) {
        List<String> out = new ArrayList<>();
        for (int i = 0; i < 5; i++) {
            String t = off.titleOn(weekStart.plusDays(i), userId, region);
            if (t != null) out.add(dow(weekStart.plusDays(i)) + " " + t);
        }
        return out;
    }

    private List<Line> liveLines(String userId, LocalDate from, LocalDate to) {
        List<WorkItemTimeEntry> es = timeRepository.findByUserIdAndDateBetween(userId, from, to);
        Map<String, WorkItem> items = itemsById(es.stream().map(WorkItemTimeEntry::getWorkItemId).collect(Collectors.toSet()));
        return es.stream().map(e -> line(e, items.get(e.getWorkItemId()))).toList();
    }

    private static Line line(WorkItemTimeEntry e, WorkItem w) {
        return new Line(e.getId(), e.getWorkItemId(), w == null ? null : w.getCode(), w == null ? "(deleted work item)" : w.getTitle(),
                w == null ? null : w.getProjectId(), w == null ? null : w.getProjectCode(), w == null ? null : w.getProjectName(),
                e.getDate(), e.getHours(), e.getNote(), e.getActivityId(), e.getActivityName());
    }

    private static Map<String, Object> snapshotRow(Line l) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("entryId", l.entryId());
        m.put("workItemId", l.workItemId());
        m.put("code", l.code());
        m.put("title", l.title());
        m.put("projectId", l.projectId());
        m.put("projectCode", l.projectCode());
        m.put("projectName", l.projectName());
        m.put("date", l.date().toString());
        m.put("hours", l.hours());
        m.put("note", l.note());
        m.put("activityId", l.activityId());
        m.put("activity", l.activity());
        return m;
    }

    private static List<Line> fromSnapshot(List<Map<String, Object>> rows) {
        return rows.stream().map(m -> new Line(str(m.get("entryId")), str(m.get("workItemId")), str(m.get("code")), str(m.get("title")),
                str(m.get("projectId")), str(m.get("projectCode")), str(m.get("projectName")), LocalDate.parse(str(m.get("date"))),
                m.get("hours") instanceof Number n ? n.doubleValue() : 0, str(m.get("note")), str(m.get("activityId")), str(m.get("activity")))).toList();
    }

    /** Billable | CapEx | OpEx | Unclassified, from the project's accounting model. */
    static String classify(Project p) {
        String m = p == null ? null : p.getAccountingModel();
        if (m == null || m.isBlank()) return "Unclassified";
        if (m.contains("Billable")) return "Billable";
        if (m.contains("CapEx")) return "CapEx";
        if (m.contains("OpEx")) return "OpEx";
        return "Unclassified";
    }

    /** The manager's name for display (User.manager may hold an id). */
    private static String managerName(User u, List<User> accounts) {
        return blank(u.getManager()) ? null : OrganizationService.managerName(u.getManager(), accounts);
    }

    /** User.manager is free text: match the approver's id, email or display name. */
    public static boolean isManagedBy(User u, User approver) {
        String m = u.getManager();
        if (blank(m)) return false;
        String s = m.trim();
        return s.equalsIgnoreCase(approver.getId()) || s.equalsIgnoreCase(Objects.toString(approver.getEmail(), ""))
                || s.equalsIgnoreCase(CurrentUserResolver.displayName(approver));
    }

    private Timesheet create(User me, LocalDate weekStart) {
        Timesheet t = new Timesheet();
        t.setUserId(me.getId());
        t.setUserName(CurrentUserResolver.displayName(me));
        t.setWeekStart(weekStart);
        t.setStatus("Draft");
        t.setCreatedAt(LocalDateTime.now());
        return t;
    }

    private static void trail(Timesheet t, String action, User by, String note) {
        List<Map<String, Object>> trail = new ArrayList<>(t.getTrail() == null ? List.of() : t.getTrail());
        Map<String, Object> e = new LinkedHashMap<>();
        e.put("at", LocalDateTime.now().toString());
        e.put("action", action);
        e.put("byId", by.getId());
        e.put("byName", CurrentUserResolver.displayName(by));
        if (note != null && !note.isBlank()) e.put("note", note);
        trail.add(e);
        t.setTrail(trail);
        t.setUpdatedAt(LocalDateTime.now());
    }

    /** Whose timesheet this is (404 if it doesn't exist). */
    public String ownerOf(String id) { return find(id).getUserId(); }

    private Timesheet find(String id) {
        return timesheetRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Timesheet not found"));
    }

    /** Stand-in for a deleted user so old timesheets still render. */
    private static User ghost(Timesheet t) {
        User u = new User();
        u.setId(t.getUserId());
        u.setFirstName(t.getUserName() == null ? "Deleted user" : t.getUserName());
        return u;
    }

    private Map<String, WorkItem> itemsById(Collection<String> ids) {
        if (ids.isEmpty()) return Map.of();
        return workItemRepository.findAllById(ids).stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
    }

    private Map<String, Project> projectsById(Collection<String> ids) {
        if (ids.isEmpty()) return Map.of();
        return projectRepository.findAllById(ids).stream().collect(Collectors.toMap(Project::getId, Function.identity()));
    }

    private static boolean isLocked(String status) { return "Submitted".equals(status) || "Approved".equals(status); }

    private static String clean(String note) {
        if (note == null || note.isBlank()) return null;
        String s = note.strip();
        if (s.length() > MAX_NOTE) bad("Notes must be at most " + MAX_NOTE + " characters");
        return s;
    }

    private static <T> List<T> concat(List<T> a, List<T> b) {
        List<T> out = new ArrayList<>(a);
        out.addAll(b);
        return out;
    }

    private static String dow(LocalDate d) {
        return d.getDayOfWeek().getDisplayName(TextStyle.SHORT, Locale.ENGLISH) + " " + d.format(LABEL);
    }

    private static boolean blank(String s) { return s == null || s.isBlank(); }
    private static String str(Object o) { return o == null ? null : o.toString(); }
    /** 4 decimals so minute-sized entries (timer) add up exactly. */
    private static double round2(double d) { return Math.round(d * 10000.0) / 10000.0; }
    /**
     * Approved personal leave as time: each weekday in [from, to] the person is on approved leave, unless it's also a
     * holiday/closure for them (that day is simply off), mapped to the leave's label (Vacation, Sick, Personal, Leave).
     */
    /** All leave time for the person in [from, to]: whole leave days (hours per day each) plus approved part-day leave. */
    private List<LeaveDay> leaveTime(String userId, String region, LocalDate from, LocalDate to, DaysOffService.Days off) {
        double perDay = policies.hoursPerDay();
        List<LeaveDay> out = new ArrayList<>();
        leaveDays(userId, region, from, to, off).forEach((d, type) -> out.add(new LeaveDay(d, type, perDay)));
        for (var p : off.partsFor(userId, region, from, to)) out.add(new LeaveDay(p.date(), leaveLabel(p.type()), round2(p.hours())));
        out.sort(Comparator.comparing(LeaveDay::date).thenComparing(LeaveDay::type));
        return out;
    }

    private static double leaveOn(List<LeaveDay> leave, LocalDate d) {
        return leave.stream().filter(l -> l.date().equals(d)).mapToDouble(LeaveDay::hours).sum();
    }

    private Map<LocalDate, String> leaveDays(String userId, String region, LocalDate from, LocalDate to, DaysOffService.Days off) {
        Map<LocalDate, String> out = new TreeMap<>();
        if (userId == null) return out;
        for (var l : leaveRepository.findByStartDateLessThanEqualAndEndDateGreaterThanEqual(to, from)) {
            if (!userId.equals(l.getUserId()) || !LeaveService.APPROVED.equals(LeaveService.statusOf(l)) || l.getHours() != null) continue;
            LocalDate a = l.getStartDate().isBefore(from) ? from : l.getStartDate(), b = l.getEndDate().isAfter(to) ? to : l.getEndDate();
            for (LocalDate d = a; !d.isAfter(b); d = d.plusDays(1)) {
                if (d.getDayOfWeek().getValue() >= 6) continue;
                LocalDate day = d;
                boolean holiday = off.list().stream().anyMatch(x -> x.userId() == null && x.date().equals(day) && DaysOffService.applies(x, userId, region));
                if (!holiday) out.put(d, leaveLabel(l.getType()));
            }
        }
        return out;
    }

    static String leaveLabel(String type) {
        if (type == null) return "Leave";
        return switch (type.toLowerCase(Locale.ROOT)) {
            case "vacation" -> "Vacation";
            case "sick" -> "Sick leave";
            case "personal" -> "Personal leave";
            case "late" -> "Late arrival";
            case "break" -> "Personal break";
            default -> "Leave";
        };
    }

    /** Same as the UI (F.hours): "8h", "1h 30m", "45m", "2h 05m"; 0 → "0h". */
    static String hrs(double h) {
        long total = Math.round(Math.abs(h) * 60);
        if (total == 0) return "0h";
        long hh = total / 60, mm = total % 60;
        String sign = h < 0 ? "-" : "";
        if (hh == 0) return sign + mm + "m";
        return sign + String.format("%,d", hh) + "h" + (mm == 0 ? "" : String.format(" %02dm", mm));
    }

    private static String fmt(double h) { return h == Math.rint(h) ? String.valueOf((long) h) : String.valueOf(round2(h)); }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
