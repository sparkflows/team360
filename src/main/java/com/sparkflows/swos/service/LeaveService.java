package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.PersonalLeave;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.PersonalLeaveRepository;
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
import java.util.function.Predicate;

/**
 * Personal leave: whole days, inclusive, one person per record. Approval workflow:
 * - requesting your own leave → Pending; your manager or an administrator approves or rejects it (ApprovalAccess,
 *   same rule as timesheets); rejecting needs a reason;
 * - recording leave for someone you approve for → Approved by you (a manager entering known absence); for anyone else → Pending;
 * - the owner editing their leave sends it back to Pending; someone else editing it approves it as edited.
 * The type, note and decision note are shown only to the person and to those who may approve it; everyone else just
 * sees who is away and when.
 * Only Approved leave counts as days off. A person's leave may not overlap their other non-rejected leave.
 */
@Service
@RequiredArgsConstructor
public class LeaveService {

    public static final Set<String> TYPES = Set.of("vacation", "sick", "personal", "late", "break", "other");
    public static final int MAX_NOTE = 500, MAX_RANGE_DAYS = 800;
    public static final String PENDING = "Pending", APPROVED = "Approved", REJECTED = "Rejected";

    private final PersonalLeaveRepository leaveRepository;
    private final UserRepository userRepository;
    private final PolicyService policies;
    private final NotificationService notifications;

    public record LeaveView(String id, String userId, String userName, String team, String department, String region,
                            LocalDate startDate, LocalDate endDate, String type, String note, int workingDays, Double hours,
                            String status, String decidedByName, LocalDateTime decidedAt, String decisionNote,
                            boolean mine, boolean canDecide, String createdByName, LocalDateTime createdAt, boolean canApprove) {}

    public record Person(String id, String name, String team, String region) {}
    public record People(String meId, List<Person> people) {}

    /** Active people for the picker, plus who's asking (the default person). */
    @Transactional(readOnly = true)
    public People people(User me) {
        return new People(me.getId(), userRepository.findAll().stream()
                .filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()) || u.getId().equals(me.getId()))
                .map(u -> new Person(u.getId(), CurrentUserResolver.displayName(u), blank(u.getTeam()), blank(u.getRegion())))
                .sorted(Comparator.comparing(Person::name, String.CASE_INSENSITIVE_ORDER)).toList());
    }

    @Transactional(readOnly = true)
    public List<LeaveView> list(LocalDate from, LocalDate to, String userId, User me, Predicate<User> approves) {
        if (from == null || to == null) bad("from and to are required (YYYY-MM-DD)");
        if (to.isBefore(from)) bad("'to' must not be before 'from'");
        if (from.plusDays(MAX_RANGE_DAYS).isBefore(to)) bad("Range can be at most " + MAX_RANGE_DAYS + " days");
        Map<String, User> users = new HashMap<>();
        userRepository.findAll().forEach(u -> users.put(u.getId(), u));
        return leaveRepository.findByStartDateLessThanEqualAndEndDateGreaterThanEqual(to, from).stream()
                .filter(l -> userId == null || userId.isBlank() || userId.equals(l.getUserId()))
                .sorted(Comparator.comparing(PersonalLeave::getStartDate).thenComparing(PersonalLeave::getUserId))
                .map(l -> view(l, users.get(l.getUserId()), me, approves.test(users.get(l.getUserId())))).toList();
    }

    /** All pending requests, oldest first (any date), for approvers. */
    @Transactional(readOnly = true)
    public List<LeaveView> pending(User me, Predicate<User> approves) {
        Map<String, User> users = new HashMap<>();
        userRepository.findAll().forEach(u -> users.put(u.getId(), u));
        return leaveRepository.findByStatus(PENDING).stream()
                .sorted(Comparator.comparing(PersonalLeave::getCreatedAt, Comparator.nullsFirst(Comparator.naturalOrder())))
                .map(l -> view(l, users.get(l.getUserId()), me, approves.test(users.get(l.getUserId())))).toList();
    }

    @Transactional
    public LeaveView approve(String id, String note, User by) {
        return decide(id, APPROVED, note, by);
    }

    @Transactional
    public LeaveView reject(String id, String note, User by) {
        if (note == null || note.isBlank()) bad("Give a reason for rejecting");
        return decide(id, REJECTED, note, by);
    }

    private LeaveView decide(String id, String status, String note, User by) {
        PersonalLeave l = find(id);
        if (l.getUserId().equals(by.getId())) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can't approve or reject your own leave");
        if (!PENDING.equals(statusOf(l))) throw new ResponseStatusException(HttpStatus.CONFLICT, "This leave is already " + statusOf(l).toLowerCase(Locale.ROOT));
        String clean = note == null || note.isBlank() ? null : note.strip();
        if (clean != null && clean.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        if (APPROVED.equals(status)) assertNoOverlap(l.getUserId(), l.getStartDate(), l.getEndDate(), l.getHours(), l.getId());
        l.setStatus(status);
        l.setDecidedById(by.getId());
        l.setDecidedByName(CurrentUserResolver.displayName(by));
        l.setDecidedAt(LocalDateTime.now());
        l.setDecisionNote(clean);
        l.setUpdatedAt(l.getDecidedAt());
        l = leaveRepository.save(l);
        notifications.leaveSettled(l, by, APPROVED.equals(status) ? "LEAVE_APPROVED" : "LEAVE_REJECTED");
        return view(l, userRepository.findById(l.getUserId()).orElse(null), by, true);
    }

    static String statusOf(PersonalLeave l) { return l.getStatus() == null ? APPROVED : l.getStatus(); }

    /**
     * Sets the status for a create/edit: own → Pending; someone else's → Approved by the editor when they may
     * approve that person's leave, otherwise Pending (a request on that person's behalf).
     */
    private void settle(PersonalLeave l, User by, boolean mayApprove) {
        if (l.getUserId().equals(by.getId()) || !mayApprove) {
            l.setStatus(PENDING);
            l.setDecidedById(null);
            l.setDecidedByName(null);
            l.setDecidedAt(null);
            l.setDecisionNote(null);
        } else {
            l.setStatus(APPROVED);
            l.setDecidedById(by.getId());
            l.setDecidedByName(CurrentUserResolver.displayName(by));
            l.setDecidedAt(LocalDateTime.now());
            l.setDecisionNote("Recorded by " + CurrentUserResolver.displayName(by));
        }
    }

    @Transactional
    public LeaveView create(Map<String, Object> body, User by, Predicate<User> approves) {
        PersonalLeave l = new PersonalLeave();
        apply(l, body, by);
        l.setCreatedById(by.getId());
        l.setCreatedByName(CurrentUserResolver.displayName(by));
        l.setCreatedAt(LocalDateTime.now());
        l.setUpdatedAt(l.getCreatedAt());
        User owner = userRepository.findById(l.getUserId()).orElse(null);
        boolean mayApprove = approves.test(owner);
        settle(l, by, mayApprove);
        l = leaveRepository.save(l);
        tell(l, by);
        return view(l, owner, by, mayApprove);
    }

    @Transactional
    public LeaveView update(String id, Map<String, Object> body, User by, Predicate<User> approves) {
        PersonalLeave l = find(id);
        Map<String, Object> merged = new HashMap<>();
        merged.put("userId", l.getUserId());
        merged.put("startDate", l.getStartDate().toString());
        merged.put("endDate", l.getEndDate().toString());
        merged.put("type", l.getType());
        merged.put("note", l.getNote());
        merged.put("hours", l.getHours());
        if (body != null) merged.putAll(body);
        apply(l, merged, by);
        l.setUpdatedAt(LocalDateTime.now());
        User owner = userRepository.findById(l.getUserId()).orElse(null);
        boolean mayApprove = approves.test(owner);
        settle(l, by, mayApprove);
        l = leaveRepository.save(l);
        tell(l, by);
        return view(l, owner, by, mayApprove);
    }

    /** After a create or edit: ask the approvers, or tell the owner it was entered for them. */
    private void tell(PersonalLeave l, User by) {
        if (PENDING.equals(l.getStatus())) notifications.leaveRequested(l, by);
        else notifications.leaveSettled(l, by, "LEAVE_RECORDED");
    }

    /** Whose leave this is (404 if it doesn't exist). */
    public String ownerOf(String id) {
        return find(id).getUserId();
    }

    @Transactional
    public void delete(String id, User by) {
        PersonalLeave l = find(id);
        leaveRepository.delete(l);
        notifications.leaveRemoved(l, by);
    }

    private void apply(PersonalLeave l, Map<String, Object> body, User by) {
        if (body == null) bad("Body is required");
        String userId = body.get("userId") instanceof String s && !s.isBlank() ? s : by.getId();
        if (userRepository.findById(userId).isEmpty()) bad("Person not found");
        LocalDate start = date(body.get("startDate"), "startDate");
        LocalDate end = body.get("endDate") == null || "".equals(body.get("endDate")) ? start : date(body.get("endDate"), "endDate");
        if (end.isBefore(start)) bad("End date can't be before the start date");
        int maxSpan = policies.leaveMaxSpanDays();
        if (start.plusDays(maxSpan).isBefore(end)) bad("One leave can span at most " + maxSpan + " days; split longer absences");
        String type = body.get("type") instanceof String t ? t.strip().toLowerCase(Locale.ROOT) : "";
        if (!TYPES.contains(type)) bad("Type must be one of vacation, sick, personal, late, break, other");
        String note = body.get("note") instanceof String n && !n.isBlank() ? n.strip() : null;
        if (note != null && note.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        Double hours = null;
        if (body.get("hours") instanceof Number n && n.doubleValue() > 0) {
            double perDay = policies.hoursPerDay();
            double h = Math.round(n.doubleValue() * 10000) / 10000.0;
            if (!end.equals(start)) bad("Part-day leave is for a single day: set only the date");
            if (!DaysOffService.isWeekday(start)) bad("Part-day leave must be on a weekday");
            if (h < 1.0 / 60 - 1e-9) bad("Part-day leave must be at least 1 minute");
            if (h >= perDay) bad("Part-day leave must be less than a working day (" + TimesheetService.hrs(perDay) + "); book a full day instead");
            hours = h;
        } else if (body.get("hours") != null && !(body.get("hours") instanceof Number)) {
            bad("hours must be a number");
        }
        assertNoOverlap(userId, start, end, hours, l.getId());
        l.setUserId(userId);
        l.setStartDate(start);
        l.setEndDate(end);
        l.setType(type);
        l.setNote(note);
        l.setHours(hours);
    }

    /**
     * Rejected leave doesn't block new requests for the same days. Part-day leaves may share a day as long as together
     * they stay under a working day; a full day can't overlap anything.
     */
    private void assertNoOverlap(String userId, LocalDate start, LocalDate end, Double hours, String selfId) {
        double sameDayParts = hours == null ? 0 : hours;
        for (PersonalLeave o : leaveRepository.findByUserId(userId)) {
            if (o.getId().equals(selfId) || REJECTED.equals(statusOf(o))) continue;
            if (!o.getStartDate().isAfter(end) && !o.getEndDate().isBefore(start)) {
                if (hours != null && o.getHours() != null) { sameDayParts += o.getHours(); continue; }
                bad("Overlaps existing leave " + o.getStartDate() + (o.getEndDate().equals(o.getStartDate()) ? "" : " – " + o.getEndDate())
                        + " (" + statusOf(o).toLowerCase(Locale.ROOT) + ")");
            }
        }
        if (hours != null && sameDayParts >= policies.hoursPerDay()) {
            bad("Part-day leave on " + start + " would add up to " + TimesheetService.hrs(sameDayParts)
                    + ", a full working day or more; book a full day instead");
        }
    }

    static LeaveView view(PersonalLeave l, User u, User me, boolean mayApprove) {
        boolean mine = me != null && l.getUserId().equals(me.getId()), details = mine || mayApprove;
        int wd = 0;
        for (LocalDate d = l.getStartDate(); !d.isAfter(l.getEndDate()); d = d.plusDays(1)) if (DaysOffService.isWeekday(d)) wd++;
        return new LeaveView(l.getId(), l.getUserId(), u == null ? "Unknown" : CurrentUserResolver.displayName(u),
                u == null ? null : blank(u.getTeam()), u == null ? null : blank(u.getDepartment()), u == null ? null : blank(u.getRegion()),
                l.getStartDate(), l.getEndDate(), details ? l.getType() : null, details ? l.getNote() : null, l.getHours() != null ? 0 : wd, l.getHours(),
                statusOf(l), l.getDecidedByName(), l.getDecidedAt(), details ? l.getDecisionNote() : null,
                mine, mayApprove && me != null && !mine && PENDING.equals(statusOf(l)),
                l.getCreatedByName(), l.getCreatedAt(), mayApprove && !mine);
    }

    private PersonalLeave find(String id) {
        return leaveRepository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Leave not found"));
    }

    private static LocalDate date(Object o, String field) {
        if (!(o instanceof String s) || s.isBlank()) bad(field + " is required (YYYY-MM-DD)");
        try { return LocalDate.parse(((String) o).strip().substring(0, Math.min(10, ((String) o).strip().length()))); }
        catch (DateTimeParseException e) { bad(field + " must be a date (YYYY-MM-DD)"); return null; }
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
