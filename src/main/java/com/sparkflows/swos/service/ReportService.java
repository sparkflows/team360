package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * One compact, denormalised dataset for the reports pages. Every report is computed client-side from it, so the
 * numbers on different tabs always agree. Work items, projects, requirements, people and expenses are returned in
 * full (they're small); time entries and timesheets are limited to the requested range.
 */
@Service
@RequiredArgsConstructor
public class ReportService {

    public static final int MAX_RANGE_DAYS = 400;

    private final ProjectRepository projectRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final ProjectExpenseRepository expenseRepository;
    private final RequirementRepository requirementRepository;
    private final TimesheetRepository timesheetRepository;
    private final UserRepository userRepository;
    private final DaysOffService daysOffService;
    private final PolicyService policies;

    public record P(String id, String code, String name, String companyId, String companyName, String status, String tier,
                    String accountingModel, String classification, Double budget, double spent, Integer estimatedHours,
                    LocalDate startDate, LocalDate endDate, LocalDateTime createdAt) {}

    public record W(String id, String code, String title, String type, String status, String priority, String projectId,
                    String requirementId, String assigneeId, Double estimateHours, double loggedHours,
                    LocalDate startDate, LocalDate dueDate, LocalDateTime createdAt, LocalDateTime completedAt) {}

    public record T(String userId, String workItemId, String projectId, LocalDate date, double hours, boolean hasNote, String activity, String activityCategory) {}

    public record E(String projectId, LocalDate date, double amount, String category) {}

    public record R(String id, String projectId, String status, String priority, LocalDate targetDate, LocalDateTime createdAt,
                    int criteria, int verified) {}

    public record S(String userId, LocalDate weekStart, String status, Double totalHours, LocalDateTime submittedAt,
                    LocalDateTime decidedAt) {}

    public record U(String id, String name, String team, String department, String status, String region) {}

    /**
     * weeklyCapacity is a full week; daysOff (holidays/closures and whole-day leave in range, weekdays) reduce it per
     * person by region; partLeave (approved part-day leave: late arrival, personal break…) takes off just its hours.
     */
    public record Dataset(LocalDate from, LocalDate to, LocalDate today, double weeklyCapacity, List<DaysOffService.DayOff> daysOff,
                          List<DaysOffService.PartLeave> partLeave,
                          List<P> projects, List<W> workItems,
                          List<T> timeEntries, List<E> expenses, List<R> requirements, List<S> timesheets, List<U> people) {}

    /**
     * Without budgets, projects come without budget and spending, and there are no expenses. Time entries, timesheets and
     * items' logged hours are limited to what the reader may see (all, or only their own).
     */
    @Transactional(readOnly = true)
    public Dataset dataset(LocalDate from, LocalDate to, boolean budgets, com.sparkflows.swos.security.HoursView hours) {
        if (from == null || to == null) bad("from and to are required (YYYY-MM-DD)");
        if (to.isBefore(from)) bad("'to' must not be before 'from'");
        if (from.plusDays(MAX_RANGE_DAYS).isBefore(to)) bad("Range can be at most " + MAX_RANGE_DAYS + " days");

        List<WorkItem> items = workItemRepository.findAll();
        Map<String, String> itemProject = items.stream().collect(Collectors.toMap(WorkItem::getId, WorkItem::getProjectId));
        Map<String, Double> spent = new HashMap<>();
        List<E> expenses = new ArrayList<>();
        if (budgets) for (ProjectExpense x : expenseRepository.findAll()) {
            double amt = x.getAmount() == null ? 0 : x.getAmount().doubleValue();
            spent.merge(x.getProjectId(), amt, Double::sum);
            expenses.add(new E(x.getProjectId(), x.getDate(), amt, x.getCategory()));
        }
        List<P> projects = projectRepository.findAll().stream().map(p -> new P(p.getId(), p.getCode(), p.getName(), p.getCompanyId(),
                p.getCompanyName(), p.getStatus(), p.getTier(), p.getAccountingModel(), TimesheetService.classify(p), budgets ? p.getBudget() : null,
                round2(spent.getOrDefault(p.getId(), 0.0)), p.getEstimatedHours(), p.getStartDate(), p.getEndDate(), p.getCreatedAt())).toList();
        // General activities keep their time (attributed to the General Activities project) but aren't work to report on.
        List<W> work = items.stream().filter(w -> !WorkItemService.isGeneral(w)).map(w -> new W(w.getId(), w.getCode(), w.getTitle(), w.getType(), w.getStatus(), w.getPriority(),
                w.getProjectId(), w.getRequirementId(), w.getAssigneeId(), w.getEstimateHours(),
                hours.hours(w), w.getStartDate(), w.getDueDate(), w.getCreatedAt(), w.getCompletedAt())).toList();
        List<T> time = timeRepository.findByDateBetween(from, to).stream().filter(e -> hours.shows(e.getUserId())).map(e -> new T(e.getUserId(), e.getWorkItemId(),
                itemProject.get(e.getWorkItemId()), e.getDate(), e.getHours(), e.getNote() != null && !e.getNote().isBlank(),
                e.getActivityName(), e.getActivityCategory())).toList();
        List<R> reqs = requirementRepository.findAll().stream().map(r -> {
            int criteria = r.getAcceptanceCriteria() == null ? 0 : r.getAcceptanceCriteria().size();
            // Verifications are keyed by the criterion's exact text; only current criteria count.
            Map<String, Map<String, Object>> v = r.getCriteriaVerifications();
            int verified = v == null || r.getAcceptanceCriteria() == null ? 0
                    : (int) r.getAcceptanceCriteria().stream().filter(v::containsKey).count();
            return new R(r.getId(), r.getProjectId(), r.getStatus(), r.getPriority(), r.getTargetDate(), r.getCreatedAt(), criteria, verified);
        }).toList();
        LocalDate firstWeek = TimesheetLock.weekStart(from);
        List<S> sheets = timesheetRepository.findAll().stream()
                .filter(t -> hours.shows(t.getUserId()) && !t.getWeekStart().isBefore(firstWeek) && !t.getWeekStart().isAfter(to))
                .map(t -> new S(t.getUserId(), t.getWeekStart(), t.getStatus(), t.getTotalHours(), t.getSubmittedAt(), t.getDecidedAt())).toList();
        List<U> people = userRepository.findAll().stream().map(u -> new U(u.getId(), CurrentUserResolver.displayName(u),
                blankToNull(u.getTeam()), blankToNull(u.getDepartment()), u.getStatus(), blankToNull(u.getRegion()))).toList();
        DaysOffService.Days off = daysOffService.between(from, to);
        return new Dataset(from, to, LocalDate.now(), policies.weeklyHours(), off.list(),
                // Reports only need the hours, not what kind of leave it was.
                off.parts().stream().map(p -> new DaysOffService.PartLeave(p.date(), p.userId(), p.hours(), DaysOffService.LEAVE)).toList(), projects, work, time, expenses, reqs, sheets, people);
    }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s; }
    private static double round2(double d) { return Math.round(d * 100.0) / 100.0; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
