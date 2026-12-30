package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Administration overview: what's configured, what needs attention (computed checks, each with where to fix it),
 * who signed in recently and which settings changed last. Everything comes from stored data; there's no separate
 * admin audit log, so "recent changes" are the last-modified times of records that keep one.
 */
@Service
@RequiredArgsConstructor
public class AdminOverviewService {


    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final TeamRepository teamRepository;
    private final DepartmentRepository departmentRepository;
    private final CompanyRepository companyRepository;
    private final WorkItemTypeRepository workItemTypeRepository;
    private final LifecycleService lifecycleService;
    private final WorkingCalendarRepository calendarRepository;
    private final SkillRepository skillRepository;
    private final GlobalEventRepository eventRepository;
    private final WorkItemRepository workItemRepository;
    private final PersonalLeaveRepository leaveRepository;
    private final TimesheetRepository timesheetRepository;
    private final AiProviderService aiProviderService;
    private final PolicyService policies;

    public record Users(int total, int active, int inactive, int signedIn7d, int signedIn30d, int neverSignedIn, int stale,
                       int withoutRole, int withoutTeam, int withRegion) {}
    /** lifecycles / statuses: the status flows the app enforces (defined in code, see LifecycleService). */
    public record Config(int roles, int rolesInUse, int teams, int departments, int companies, int workItemTypes,
                         int lifecycles, int statuses, int workingCalendars, int skills, int upcomingEvents, int admins) {}
    public record Ai(String activeName, String activeModel, String testStatus, String testMessage, int providers) {}
    /** severity: critical | warning | info. */
    public record Check(String key, String severity, String title, String detail, String link, String linkLabel) {}
    public record SignIn(String userId, String name, String email, String team, String status, LocalDateTime lastActive) {}
    public record Change(String area, String name, LocalDateTime at, String link) {}
    public record Count(String label, int count) {}

    public record Overview(LocalDate today, Users users, Config config, Ai ai, List<Check> checks, List<SignIn> recentSignIns,
                           List<Change> recentChanges, List<Count> roleCounts, List<Count> teamCounts,
                           int leavePending, int timesheetsPending) {}

    @Transactional(readOnly = true)
    public Overview build() {
        LocalDate today = LocalDate.now();
        LocalDateTime now = LocalDateTime.now();
        final int STALE_DAYS = policies.idleDays();
        List<User> users = userRepository.findAll();
        List<User> active = users.stream().filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus())).toList();
        Set<String> inactiveIds = users.stream().filter(u -> "Inactive".equalsIgnoreCase(u.getStatus())).map(User::getId).collect(Collectors.toSet());

        java.util.function.Function<User, LocalDateTime> seen = u -> u.getLastActive() == null ? null
                : LocalDateTime.ofInstant(u.getLastActive().toInstant(), ZoneId.systemDefault());
        int signed7 = (int) active.stream().filter(u -> seen.apply(u) != null && seen.apply(u).isAfter(now.minusDays(7))).count();
        int signed30 = (int) active.stream().filter(u -> seen.apply(u) != null && seen.apply(u).isAfter(now.minusDays(30))).count();
        int never = (int) active.stream().filter(u -> u.getLastActive() == null).count();
        List<User> stale = active.stream().filter(u -> seen.apply(u) != null && seen.apply(u).isBefore(now.minusDays(STALE_DAYS))).toList();
        List<User> noRole = active.stream().filter(u -> u.getRoles() == null || u.getRoles().isEmpty()).toList();
        List<User> noTeam = active.stream().filter(u -> blank(u.getTeam()) && blank(u.getDepartment())).toList();
        int withRegion = (int) active.stream().filter(u -> !blank(u.getRegion())).count();
        Users userStats = new Users(users.size(), active.size(), inactiveIds.size(), signed7, signed30, never, stale.size(),
                noRole.size(), noTeam.size(), withRegion);

        // Roles in use (via user assignments).
        Map<String, Integer> roleUse = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        List<Role> roles = roleRepository.findAll();
        roles.forEach(r -> roleUse.put(r.getName(), 0));
        for (User u : active) if (u.getRoles() != null) for (Role r : u.getRoles()) roleUse.merge(r.getName(), 1, Integer::sum);
        int rolesInUse = (int) roleUse.values().stream().filter(n -> n > 0).count();

        List<GlobalEvent> events = eventRepository.findAll();
        int upcomingEvents = (int) events.stream().filter(e -> e.getEndDate() != null
                && !DaysOffService.day(e.getEndDate()).isBefore(today)).count();
        List<WorkingCalendar> calendars = calendarRepository.findAll();
        List<LifecycleService.Lifecycle> lifecycles = lifecycleService.all();
        List<User> admins = active.stream().filter(AdminAccess::isAdmin).toList();
        Config config = new Config(roles.size(), rolesInUse, (int) teamRepository.count(), (int) departmentRepository.count(),
                (int) companyRepository.count(), (int) workItemTypeRepository.count(), lifecycles.size(),
                lifecycles.stream().mapToInt(l -> l.statuses().size()).sum(), calendars.size(), (int) skillRepository.count(), upcomingEvents,
                admins.size());

        AiProviderService.Overview aiOverview = aiProviderService.overview();
        AiProviderService.ProviderView activeAi = aiOverview.providers().stream().filter(AiProviderService.ProviderView::active).findFirst().orElse(null);
        Ai ai = new Ai(aiOverview.activeName(), aiOverview.activeModel(), activeAi == null ? null : activeAi.testStatus(),
                activeAi == null ? null : activeAi.testMessage(), (int) aiOverview.providers().stream().filter(p -> !p.environment()).count());

        int leavePending = leaveRepository.findByStatus(LeaveService.PENDING).size();
        int tsPending = timesheetRepository.findByStatusOrderBySubmittedAtAsc("Submitted").size();

        // ---- checks ----
        List<Check> checks = new ArrayList<>();
        if (!active.isEmpty() && admins.isEmpty())
            checks.add(new Check("no-admin", "critical", "No administrator",
                    "No active user has a role with Administration create/edit/delete permission, so anyone signed in can change admin settings, roles and AI keys. "
                            + "Give a role that permission and assign it to someone; from then on only they can.",
                    "/administration/roles", "Roles & permissions"));
        if (!active.isEmpty() && rolesInUse == 0)
            checks.add(new Check("no-roles", "warning", "No one has a role", "Roles exist but none is assigned to anyone.",
                    "/administration/users", "Assign roles"));
        else if (!noRole.isEmpty())
            checks.add(new Check("users-no-role", "warning", noRole.size() + " active " + plural(noRole.size(), "user has", "users have") + " no role and can't open anything",
                    names(noRole), "/administration/users", "Users"));
        List<WorkItem> openOfInactive = workItemRepository.findAll().stream().filter(w -> !WorkItemService.isGeneral(w))
                .filter(w -> !"Done".equals(w.getStatus()) && w.getAssigneeId() != null && inactiveIds.contains(w.getAssigneeId())).toList();
        if (!openOfInactive.isEmpty())
            checks.add(new Check("inactive-work", "warning", openOfInactive.size() + " open work " + plural(openOfInactive.size(), "item is", "items are") + " assigned to inactive users",
                    openOfInactive.stream().map(WorkItem::getCode).limit(8).collect(Collectors.joining(", ")) + (openOfInactive.size() > 8 ? "…" : "") + ". Reassign them.",
                    "/work-items/bulk-assign", "Bulk assign"));
        if (!stale.isEmpty())
            checks.add(new Check("stale", "warning", stale.size() + " active " + plural(stale.size(), "user hasn't", "users haven't") + " signed in for " + STALE_DAYS + "+ days",
                    names(stale) + ". Deactivate accounts that are no longer needed.", "/administration/users", "Users"));
        if (!noTeam.isEmpty())
            checks.add(new Check("no-team", "info", noTeam.size() + " " + plural(noTeam.size(), "user has", "users have") + " no team or department",
                    names(noTeam) + ". Capacity, reports and timesheets group them under \"No team\".", "/administration/users", "Users"));
        Set<String> userRegions = active.stream().map(User::getRegion).filter(r -> !blank(r)).map(r -> r.strip().toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
        Set<String> eventRegions = events.stream().filter(e -> ("holiday".equals(e.getType()) || "closure".equals(e.getType())) && e.getEndDate() != null
                        && !DaysOffService.day(e.getEndDate()).isBefore(today))
                .map(GlobalEvent::getRegion).filter(r -> !blank(r) && !"Global".equalsIgnoreCase(r)).collect(Collectors.toCollection(TreeSet::new));
        List<String> orphanRegions = eventRegions.stream().filter(r -> !userRegions.contains(r.toLowerCase(Locale.ROOT))).toList();
        if (!orphanRegions.isEmpty())
            checks.add(new Check("regions", "warning", "Regional holidays apply to nobody",
                    "Upcoming holidays/closures for " + String.join(", ", orphanRegions) + " don't reduce anyone's capacity: no user has that holiday region.",
                    "/administration/users", "Set holiday regions"));
        if (calendars.isEmpty())
            checks.add(new Check("calendars", "info", "No working calendars", "Shared working-hours overlap on the Calendars page needs at least one.",
                    "/administration/calendars", "Working calendars"));
        if (ai.activeName() == null)
            checks.add(new Check("ai-none", "info", "No AI provider", "Requirements AI Capture is unavailable until a Claude provider is added.",
                    "/administration/ai-providers", "AI providers"));
        else if ("Failing".equals(ai.testStatus()))
            checks.add(new Check("ai-failing", "critical", "AI provider is failing", ai.activeName() + ": " + Objects.toString(ai.testMessage(), "last test failed"),
                    "/administration/ai-providers", "AI providers"));
        else if ("Untested".equals(ai.testStatus()))
            checks.add(new Check("ai-untested", "info", "AI provider hasn't been tested", ai.activeName() + " has no successful connection test yet.",
                    "/administration/ai-providers", "AI providers"));
        if (leavePending > 0)
            checks.add(new Check("leave", "info", leavePending + " leave " + plural(leavePending, "request awaits", "requests await") + " approval", "",
                    "/leave", "Leave"));
        if (tsPending > 0)
            checks.add(new Check("timesheets", "info", tsPending + " " + plural(tsPending, "timesheet awaits", "timesheets await") + " approval", "",
                    "/timesheets/manager-approval", "Approvals"));
        Map<String, Integer> rank = Map.of("critical", 0, "warning", 1, "info", 2);
        checks.sort(Comparator.comparing(c -> rank.get(c.severity())));

        // ---- recent sign-ins ----
        List<SignIn> signIns = users.stream().filter(u -> u.getLastActive() != null)
                .sorted(Comparator.comparing(User::getLastActive).reversed()).limit(8)
                .map(u -> new SignIn(u.getId(), CurrentUserResolver.displayName(u), u.getEmail(), blank(u.getTeam()) ? null : u.getTeam(),
                        u.getStatus() == null ? "Active" : u.getStatus(), seen.apply(u))).toList();

        // ---- recent changes (records that keep a last-modified time) ----
        List<Change> changes = new ArrayList<>();
        for (Role r : roles) if (r.getUpdatedAt() != null) changes.add(new Change("Role", r.getName(), at(r.getUpdatedAt()), "/administration/roles"));
        for (WorkingCalendar c : calendars) if (c.getUpdatedAt() != null) changes.add(new Change("Working calendar", c.getName(), at(c.getUpdatedAt()), "/administration/calendars"));
        for (Skill s : skillRepository.findAll()) if (s.getUpdatedAt() != null) changes.add(new Change("Skill", s.getName(), s.getUpdatedAt(), "/administration/skills"));
        for (AiProviderService.ProviderView p : aiOverview.providers()) if (p.updatedAt() != null) changes.add(new Change("AI provider", p.name(), p.updatedAt(), "/administration/ai-providers"));
        changes.sort(Comparator.comparing(Change::at).reversed());

        List<Count> roleCounts = roleUse.entrySet().stream().map(e -> new Count(e.getKey(), e.getValue())).toList();
        Map<String, Integer> teams = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (User u : active) teams.merge(!blank(u.getTeam()) ? u.getTeam() : !blank(u.getDepartment()) ? u.getDepartment() : "No team", 1, Integer::sum);
        List<Count> teamCounts = teams.entrySet().stream().map(e -> new Count(e.getKey(), e.getValue()))
                .sorted(Comparator.comparing(Count::count).reversed()).toList();

        return new Overview(today, userStats, config, ai, checks, signIns, changes.size() > 10 ? changes.subList(0, 10) : changes,
                roleCounts, teamCounts, leavePending, tsPending);
    }

    private static LocalDateTime at(Date d) { return LocalDateTime.ofInstant(new Date(d.getTime()).toInstant(), ZoneId.systemDefault()); }
    private static boolean blank(String s) { return s == null || s.isBlank(); }
    private static String plural(int n, String one, String many) { return n == 1 ? one : many; }
    private static String names(List<User> us) {
        String s = us.stream().limit(6).map(CurrentUserResolver::displayName).collect(Collectors.joining(", "));
        return us.size() > 6 ? s + " and " + (us.size() - 6) + " more" : s;
    }
}
