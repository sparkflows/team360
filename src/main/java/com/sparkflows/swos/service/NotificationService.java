package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.LeadAccess;
import com.sparkflows.swos.security.RolePermissions;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;

/**
 * In-app notifications about comments, assigned work, leave and timesheets. Nobody is told about their own actions.
 * <p>Assigned work: the new assignee, or whoever was added to the item; one bulk action gives each person one notification.
 * <p>Leave: a request goes to the approvers who are the person's manager or in their team, or to every approver when there
 * are none; its owner is told when someone else approves, rejects, records, changes or removes it.
 * <p>Timesheets: a submitted one goes to approvers picked the same way; its owner is told when it's approved, rejected or reopened,
 * and reminded when last week's isn't submitted (see TimesheetReminderService).
 * <p>Comments. Told: whoever is working on the item (assignee and members; for a requirement,
 * the assignees of its work items), people who commented before, team leads of the author's and assignee's teams, and the
 * project's sponsor. Never the author, deactivated users, or people none of whose roles can see the comment.
 */
@Service
@RequiredArgsConstructor
public class NotificationService {

    public static final int LIST = 100;
    private static final int PREVIEW = 200;

    private final NotificationRepository repository;
    private final UserRepository users;
    private final ProjectRepository projects;
    private final WorkItemRepository workItems;
    private final WorkItemMemberRepository members;
    private final WorkItemCommentRepository workItemComments;
    private final RequirementCommentRepository requirementComments;
    private final CurrentUserResolver currentUser;
    private final MailSettings mail;

    public record Mine(long unread, List<Notification> items) {}

    @Transactional(readOnly = true)
    public Mine mine(String userId) {
        return new Mine(unread(userId), repository.findByUserIdOrderByCreatedAtDesc(userId, PageRequest.of(0, LIST)));
    }

    public long unread(String userId) { return repository.countByUserIdAndReadAtIsNull(userId); }

    /** Marks one of the caller's notifications read; someone else's id does nothing. */
    @Transactional
    public void markRead(String id, String userId) {
        repository.findByIdAndUserId(id, userId).filter(n -> n.getReadAt() == null).ifPresent(n -> {
            n.setReadAt(LocalDateTime.now());
            repository.save(n);
        });
    }

    public void markAllRead(String userId) { repository.markAllRead(userId, LocalDateTime.now()); }

    // ---------- assigned work (in the caller's transaction) ----------

    private static final String BATCH = NotificationService.class.getName() + ".batch";
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM yyyy", Locale.ENGLISH);

    /** The item's assignee was set or changed (possibly to nobody). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void assigned(WorkItem w) {
        repository.deleteStale(w.getId(), "ASSIGNED");
        tellAssigned(w, w.getAssigneeId(), "assigned");
    }

    /** Someone was added to the people working on the item. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void memberAdded(WorkItem w, String userId) {
        if (!userId.equals(w.getAssigneeId())) tellAssigned(w, userId, "member");
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void memberRemoved(WorkItem w, String userId) {
        if (!userId.equals(w.getAssigneeId())) repository.deleteStaleFor(w.getId(), userId, "ASSIGNED");
    }

    @SuppressWarnings("unchecked")
    private void tellAssigned(WorkItem w, String userId, String reason) {
        if (userId == null || "Done".equals(w.getStatus()) || WorkItemService.isGeneral(w)) return;
        ServletRequestAttributes req = RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes a ? a : null;
        User actor = req == null ? null : currentUser.resolve(req.getRequest()).orElse(null);
        if (actor != null && actor.getId().equals(userId)) return;
        // Items assigned by the same request share one notification per person.
        Map<String, Notification> batch = req == null ? new HashMap<>() : (Map<String, Notification>) req.getAttribute(BATCH, ServletRequestAttributes.SCOPE_REQUEST);
        if (batch == null) req.setAttribute(BATCH, batch = new HashMap<>(), ServletRequestAttributes.SCOPE_REQUEST);
        Notification first = batch.get(userId);
        if (first != null) {
            first.setItemCount(first.getItemCount() + 1);
            repository.save(first);
            return;
        }
        User u = users.findById(userId).orElse(null);
        if (u == null || inactive(u) || RolePermissions.rolesOf(u).stream().noneMatch(r -> AdminAccess.isAdminRole(r)
                || RolePermissions.can(r, "Work Items", "view") || RolePermissions.can(r, "My Work", "view"))) return;
        Notification n = make(userId, "ASSIGNED", reason, "workItem", w.getId(), w.getTitle(), actor,
                w.getPriority() + (w.getDueDate() == null ? "" : " · due " + w.getDueDate().format(DAY)));
        n.setSubjectCode(w.getCode());
        n.setProjectId(w.getProjectId());
        batch.put(userId, save(n));
    }

    // ---------- leave (in the caller's transaction) ----------

    /** Leave was requested, or changed so that it needs a decision (again). */
    @Transactional(propagation = Propagation.MANDATORY)
    public void leaveRequested(PersonalLeave l, User by) {
        repository.deleteStale(l.getId(), "LEAVE_REQUEST");
        List<User> all = users.findAll();
        User owner = all.stream().filter(u -> u.getId().equals(l.getUserId())).findFirst().orElse(null);
        if (owner == null) return;
        for (User u : approvers(owner, all)) {
            if (u.getId().equals(by.getId())) continue;
            // Named after the person whose leave it is, who may not be the one who entered it.
            save(make(u.getId(), "LEAVE_REQUEST", "approver", "leave", l.getId(), describe(l), owner, l.getNote()));
        }
        tellOwner(l, by, "LEAVE_RECORDED", "Waiting for approval");
    }

    /** Leave was approved, rejected, or recorded/changed by an approver. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void leaveSettled(PersonalLeave l, User by, String kind) {
        repository.deleteStale(l.getId(), "LEAVE_REQUEST");
        tellOwner(l, by, kind, "LEAVE_RECORDED".equals(kind) ? "Approved" : l.getDecisionNote());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void leaveRemoved(PersonalLeave l, User by) {
        repository.deleteBySubjectId(l.getId());
        tellOwner(l, by, "LEAVE_REMOVED", null);
    }

    private void tellOwner(PersonalLeave l, User by, String kind, String preview) {
        if (l.getUserId().equals(by.getId())) return;
        users.findById(l.getUserId()).filter(u -> !inactive(u))
                .ifPresent(u -> save(make(u.getId(), kind, "owner", "leave", l.getId(), describe(l), by, preview)));
    }

    // ---------- timesheets (in the caller's transaction) ----------

    /** The owner submitted their week. Unread news about an earlier decision on it no longer matters. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void timesheetSubmitted(Timesheet t, User owner) {
        for (String k : List.of("TIMESHEET_SUBMITTED", "TIMESHEET_REJECTED", "TIMESHEET_REOPENED")) repository.deleteStale(t.getId(), k);
        repository.deleteStale(missingKey(owner.getId(), t.getWeekStart()), "TIMESHEET_MISSING");
        String hours = TimesheetService.hrs(t.getTotalHours() == null ? 0 : t.getTotalHours());
        for (User u : approvers(owner, users.findAll())) {
            save(timesheet(t, u.getId(), "TIMESHEET_SUBMITTED", "approver", owner, hours + (t.getSubmitNote() == null ? "" : " · " + t.getSubmitNote())));
        }
    }

    /** Reminder that this week isn't submitted; replaces an earlier unread one. There may be no timesheet row yet. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void timesheetMissing(User owner, LocalDate weekStart, String preview) {
        String subject = missingKey(owner.getId(), weekStart);
        repository.deleteStale(subject, "TIMESHEET_MISSING");
        Notification n = make(owner.getId(), "TIMESHEET_MISSING", "owner", "timesheet", subject, "Week of " + weekStart.format(DAY), null, preview);
        n.setWeekStart(weekStart);
        save(n);
    }

    private static String missingKey(String userId, LocalDate weekStart) { return userId + ":" + weekStart; }

    @Transactional(propagation = Propagation.MANDATORY)
    public void timesheetRecalled(Timesheet t) { repository.deleteStale(t.getId(), "TIMESHEET_SUBMITTED"); }

    /** kind: TIMESHEET_APPROVED | TIMESHEET_REJECTED | TIMESHEET_REOPENED. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void timesheetDecided(Timesheet t, User by, String kind) {
        for (String k : List.of("TIMESHEET_SUBMITTED", "TIMESHEET_APPROVED")) repository.deleteStale(t.getId(), k);
        users.findById(t.getUserId()).filter(u -> !inactive(u))
                .ifPresent(u -> save(timesheet(t, u.getId(), kind, "owner", by, t.getDecisionNote())));
    }

    private static Notification timesheet(Timesheet t, String userId, String kind, String reason, User actor, String preview) {
        Notification n = make(userId, kind, reason, "timesheet", t.getId(), "Week of " + t.getWeekStart().format(DAY), actor, preview);
        n.setWeekStart(t.getWeekStart());
        return n;
    }

    /** Who is asked to decide on the person's leave and timesheets: their manager, or the administrators when they have none who is active. */
    static List<User> approvers(User owner, List<User> all) {
        List<User> others = all.stream().filter(u -> !inactive(u) && !u.getId().equals(owner.getId())).toList();
        List<User> managers = others.stream().filter(u -> TimesheetService.isManagedBy(owner, u)).toList();
        return managers.isEmpty() ? others.stream().filter(AdminAccess::isAdmin).toList() : managers;
    }

    /** E.g. "Vacation, 5 Jan 2027 – 9 Jan 2027" or "Personal, 5 Jan 2027 (part day)". */
    static String describe(PersonalLeave l) {
        String type = switch (l.getType() == null ? "" : l.getType()) {
            case "late" -> "Late arrival";
            case "break" -> "Personal break";
            case "" -> "Leave";
            default -> Character.toUpperCase(l.getType().charAt(0)) + l.getType().substring(1);
        };
        LocalDate a = l.getStartDate(), b = l.getEndDate();
        return type + ", " + a.format(DAY) + (a.equals(b) ? "" : " – " + b.format(DAY)) + (l.getHours() == null ? "" : " (part day)");
    }

    // ---------- regular jobs ----------

    /** One notification for all the jobs someone needs to know about; replaces their earlier unread one. */
    @Transactional(propagation = Propagation.MANDATORY)
    public void jobsMissed(String userId, String reason, RecurringJob first, int count, String preview) {
        if (users.findById(userId).filter(u -> !inactive(u)).isEmpty()) return;
        repository.deleteUnread(userId, "JOB_MISSED", reason);
        Notification n = make(userId, "JOB_MISSED", reason, "job", first.getId(), first.getTitle(), null, preview);
        n.setItemCount(count);
        save(n);
    }

    /** Who hears about jobs that stay missed: roles with Approve on Company Tracker, or administrators when there are none. */
    public List<User> companyManagers() {
        List<User> all = users.findAll().stream().filter(u -> !inactive(u)).toList();
        List<User> out = all.stream().filter(u -> RolePermissions.rolesOf(u).stream().anyMatch(r -> RolePermissions.can(r, RolePermissions.COMPANY_TRACKER, "approve"))).toList();
        return out.isEmpty() ? all.stream().filter(AdminAccess::isAdmin).toList() : out;
    }

    /** Saves a new notification and queues its email. */
    private Notification save(Notification n) {
        if (mail.enabled()) n.setEmailNextAt(n.getCreatedAt().plusSeconds(mail.delaySeconds()));
        return repository.save(n);
    }

    private static Notification make(String userId, String kind, String reason, String subjectType, String subjectId, String title, User actor, String preview) {
        Notification n = new Notification();
        n.setUserId(userId);
        n.setKind(kind);
        n.setReason(reason);
        n.setSubjectType(subjectType);
        n.setSubjectId(subjectId);
        n.setSubjectTitle(title);
        n.setActorName(actor == null ? null : CurrentUserResolver.displayName(actor));
        n.setPreview(shorten(preview));
        n.setCreatedAt(LocalDateTime.now());
        return n;
    }

    // ---------- called by the comment services, in their transaction ----------

    @Transactional(propagation = Propagation.MANDATORY)
    public void commented(WorkItem w, WorkItemComment c) {
        Map<String, String> why = new LinkedHashMap<>();   // user id → first (strongest) reason
        add(why, w.getAssigneeId(), "assigned");
        members.findByWorkItemIdOrderByAddedAtAsc(w.getId()).forEach(m -> add(why, m.getUserId(), "member"));
        workItemComments.findByWorkItemIdOrderByCreatedAtAsc(w.getId()).forEach(x -> add(why, x.getAuthorId(), "commented"));
        send(why, w.getAssigneeId() == null ? Set.of() : Set.of(w.getAssigneeId()), c.getAuthorId(), c.getAuthorName(), c.getBody(), c.getId(),
                "workItem", w.getId(), w.getCode(), w.getTitle(), w.getProjectId());
    }

    @Transactional(propagation = Propagation.MANDATORY)
    public void commented(Requirement r, RequirementComment c) {
        Map<String, String> why = new LinkedHashMap<>();
        Set<String> assignees = new LinkedHashSet<>();
        workItems.findByRequirementIdOrderByCreatedAtDesc(r.getId()).stream().map(WorkItem::getAssigneeId).filter(Objects::nonNull).forEach(assignees::add);
        assignees.forEach(id -> add(why, id, "assigned"));
        requirementComments.findByRequirementIdOrderByCreatedAtAsc(r.getId()).forEach(x -> add(why, x.getAuthorId(), "commented"));
        send(why, assignees, c.getAuthorId(), c.getAuthorName(), c.getBody(), c.getId(), "requirement", r.getId(), r.getCode(), r.getTitle(), r.getProjectId());
    }

    private void send(Map<String, String> why, Set<String> assignees, String authorId, String authorName, String body, String commentId,
                      String type, String subjectId, String code, String title, String projectId) {
        List<User> all = users.findAll();
        Set<String> teams = new HashSet<>();
        for (User u : all) if ((u.getId().equals(authorId) || assignees.contains(u.getId())) && !team(u).isEmpty()) teams.add(team(u));
        for (User u : all) if (teams.contains(team(u)) && RolePermissions.rolesOf(u).stream().anyMatch(LeadAccess::isLeadRole)) add(why, u.getId(), "lead");
        projects.findById(projectId).ifPresent(p -> add(why, p.getSponsorId(), "sponsor"));

        String preview = shorten(CommentText.plain(body));
        List<Notification> out = new ArrayList<>();
        for (User u : all) {
            String reason = why.get(u.getId());
            if (reason == null || u.getId().equals(authorId) || inactive(u) || !maySee(u, type, reason)) continue;
            Notification n = new Notification();
            n.setUserId(u.getId());
            n.setKind("COMMENT");
            n.setReason(reason);
            n.setSubjectType(type);
            n.setSubjectId(subjectId);
            n.setSubjectCode(code);
            n.setSubjectTitle(title != null && title.length() > 500 ? title.substring(0, 500) : title);
            n.setProjectId(projectId);
            n.setCommentId(commentId);
            n.setActorName(authorName);
            n.setPreview(preview);
            n.setCreatedAt(LocalDateTime.now());
            out.add(n);
        }
        out.forEach(this::save);
    }

    /** One of their roles shows the comment: on the item itself, in the project's Comments tab, or (own work items) in My Work. */
    static boolean maySee(User u, String type, String reason) {
        List<String> modules = new ArrayList<>(List.of(type.equals("requirement") ? "Requirements" : "Work Items", "Projects"));
        if (type.equals("workItem") && (reason.equals("assigned") || reason.equals("member"))) modules.add("My Work");
        return RolePermissions.rolesOf(u).stream().anyMatch(r -> AdminAccess.isAdminRole(r) || modules.stream().anyMatch(m -> RolePermissions.can(r, m, "view")));
    }

    private static void add(Map<String, String> why, String userId, String reason) { if (userId != null) why.putIfAbsent(userId, reason); }
    private static boolean inactive(User u) { return "Inactive".equalsIgnoreCase(u.getStatus()); }
    private static String shorten(String s) { return s != null && s.length() > PREVIEW ? s.substring(0, PREVIEW - 3) + "..." : s; }
    private static String team(User u) { return u.getTeam() == null ? "" : u.getTeam().strip().toLowerCase(Locale.ROOT); }
}
