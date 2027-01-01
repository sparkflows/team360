package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemComment;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.WorkItemCommentRepository;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Comments and time logging on a work item. */
@Service
@RequiredArgsConstructor
public class WorkItemCollabService {

    private static final int MAX_COMMENT = 5000;
    private static final int MAX_NOTE = 500;
    /** One minute is the smallest entry (e.g. a 5-minute call from the timer); hours are kept to 4 decimals (minute precision). */
    private static final double MIN_HOURS = 1.0 / 60, MAX_HOURS_PER_ENTRY = 24;

    private final WorkItemService workItemService;
    private final WorkItemRepository workItemRepository;
    private final WorkItemCommentRepository commentRepository;
    private final com.sparkflows.swos.repository.NotificationRepository notificationRepository;
    private final WorkItemAttachmentService attachments;
    private final WorkItemTimeEntryRepository timeRepository;
    private final ProjectActivityService activityService;
    private final NotificationService notifications;
    private final TimesheetLock timesheetLock;
    private final WorkActivityService activities;

    // ---------- comments ----------

    public List<WorkItemComment> comments(String itemIdOrCode) {
        List<WorkItemComment> list = commentRepository.findByWorkItemIdOrderByCreatedAtAsc(workItemService.findById(itemIdOrCode).getId());
        attachments.fillIn(list);
        return list;
    }

    /** The comment and its files are saved together or not at all. */
    @Transactional
    public WorkItemComment addComment(String itemIdOrCode, String body, List<MultipartFile> files, Optional<User> author) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        String text = body == null ? "" : body.strip();
        if (text.isEmpty()) bad("Comment can't be empty");
        if (text.length() > MAX_COMMENT) bad("Comment must be at most " + MAX_COMMENT + " characters");
        WorkItemComment c = new WorkItemComment();
        c.setWorkItemId(item.getId());
        author.ifPresent(u -> { c.setAuthorId(u.getId()); c.setAuthorName(CurrentUserResolver.displayName(u)); });
        c.setBody(text);
        c.setCreatedAt(LocalDateTime.now());
        WorkItemComment saved = commentRepository.save(c);
        saved.setFiles(attachments.store(item, files, saved.getId(), author));
        activityService.record(item.getProjectId(), "WORK_ITEM_COMMENTED", item.getId(),
                (c.getAuthorName() != null ? c.getAuthorName() : "Someone") + " commented on " + item.getCode(),
                Map.of("comment", CommentText.preview(text), "workItem", Map.of("code", item.getCode())));
        notifications.commented(item, saved);
        return saved;
    }

    /** Only the author can delete a comment (as far as the placeholder token can tell). */
    @Transactional
    public void deleteComment(String itemIdOrCode, String commentId, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        WorkItemComment c = commentRepository.findById(commentId)
                .filter(x -> x.getWorkItemId().equals(item.getId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Comment not found"));
        requireOwner(c.getAuthorId(), caller, "comments");
        notificationRepository.deleteByCommentId(c.getId());
        attachments.deleteForComment(c.getId());
        commentRepository.delete(c);
    }

    // ---------- time entries ----------

    public List<WorkItemTimeEntry> timeEntries(String itemIdOrCode) {
        return timeRepository.findByWorkItemIdOrderByDateDescCreatedAtDesc(workItemService.findById(itemIdOrCode).getId());
    }

    /** Logs time and adds it to the item's loggedHours, in one transaction. activityId is needed when the project uses activities. */
    @Transactional
    public WorkItem logTime(String itemIdOrCode, LocalDate date, Double hours, String note, String activityId, Optional<User> who) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        if (date == null) bad("Date is required");
        if (date.isAfter(LocalDate.now())) bad("You can't log time in the future");
        if (hours == null || hours.isNaN() || hours < MIN_HOURS || hours > MAX_HOURS_PER_ENTRY) {
            bad("Time must be between 1 minute and " + (int) MAX_HOURS_PER_ENTRY + " hours");
        }
        double h = round2(hours);
        String cleanNote = note == null || note.isBlank() ? null : note.strip();
        if (cleanNote != null && cleanNote.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        timesheetLock.assertEditable(who.map(User::getId).orElse(null), date);
        WorkActivity activity = activities.forEntry(item, activityId, null);

        WorkItemTimeEntry e = new WorkItemTimeEntry();
        e.setWorkItemId(item.getId());
        who.ifPresent(u -> { e.setUserId(u.getId()); e.setUserName(CurrentUserResolver.displayName(u)); });
        e.setDate(date);
        e.setHours(h);
        e.setNote(cleanNote);
        setActivity(e, activity);
        e.setCreatedAt(LocalDateTime.now());
        timeRepository.save(e);

        double before = item.getLoggedHours() == null ? 0 : item.getLoggedHours();
        item.setLoggedHours(round2(before + h));
        item.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(item);

        Map<String, Object> details = new LinkedHashMap<>();
        details.put("hours", h);
        details.put("date", date.toString());
        if (activity != null) details.put("activity", activity.getName());
        if (cleanNote != null) details.put("note", cleanNote);
        details.put("changes", Map.of("loggedHours", change(fmt(before), fmt(saved.getLoggedHours()))));
        activityService.record(item.getProjectId(), "WORK_ITEM_TIME_LOGGED", item.getId(),
                (e.getUserName() != null ? e.getUserName() : "Someone") + " logged " + TimesheetService.hrs(h) + " on " + item.getCode(), details);
        return saved;
    }

    /** Removes an entry and takes its hours back off loggedHours (never below zero). */
    @Transactional
    public WorkItem deleteTimeEntry(String itemIdOrCode, String entryId, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        WorkItemTimeEntry e = timeRepository.findById(entryId)
                .filter(x -> x.getWorkItemId().equals(item.getId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Time entry not found"));
        requireOwner(e.getUserId(), caller, "time entries");
        timesheetLock.assertEditable(e.getUserId(), e.getDate());
        timeRepository.delete(e);

        double before = item.getLoggedHours() == null ? 0 : item.getLoggedHours();
        item.setLoggedHours(round2(Math.max(0, before - e.getHours())));
        item.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(item);
        activityService.record(item.getProjectId(), "WORK_ITEM_TIME_REMOVED", item.getId(),
                "Removed a " + TimesheetService.hrs(e.getHours()) + " time entry (" + e.getDate() + ") from " + item.getCode(),
                Map.of("changes", Map.of("loggedHours", change(fmt(before), fmt(saved.getLoggedHours())))));
        return saved;
    }

    /**
     * Corrects one of the caller's entries: only its hours, note and activity (null activityId keeps it). The date and work item stay as logged (to change
     * those, delete the entry and log it again). The entry's week must be editable. Returns the updated item.
     */
    @Transactional
    public WorkItem updateTimeEntry(String itemIdOrCode, String entryId, Double hours, String note, String activityId, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        WorkItemTimeEntry e = timeRepository.findById(entryId)
                .filter(x -> x.getWorkItemId().equals(item.getId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Time entry not found"));
        if (e.getUserId() != null && (caller.isEmpty() || !e.getUserId().equals(caller.get().getId()))) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can only edit your own time entries");
        }
        if (hours == null || hours.isNaN() || hours < MIN_HOURS || hours > MAX_HOURS_PER_ENTRY) {
            bad("Time must be between 1 minute and " + (int) MAX_HOURS_PER_ENTRY + " hours");
        }
        double h = round2(hours);
        String cleanNote = note == null || note.isBlank() ? null : note.strip();
        if (cleanNote != null && cleanNote.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        timesheetLock.assertEditable(e.getUserId(), e.getDate());
        WorkActivity activity = activities.forEntry(item, activityId == null ? e.getActivityId() : activityId, e.getActivityId());

        double oldHours = e.getHours() == null ? 0 : e.getHours();
        String oldNote = e.getNote(), oldActivity = e.getActivityName(), newActivity = activity == null ? null : activity.getName();
        boolean sameActivity = java.util.Objects.equals(e.getActivityId(), activity == null ? null : activity.getId());
        if (oldHours == h && java.util.Objects.equals(oldNote, cleanNote) && sameActivity) return item;
        e.setHours(h);
        e.setNote(cleanNote);
        setActivity(e, activity);
        timeRepository.save(e);

        double before = item.getLoggedHours() == null ? 0 : item.getLoggedHours();
        item.setLoggedHours(round2(Math.max(0, before - oldHours + h)));
        item.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(item);

        Map<String, Object> changes = new LinkedHashMap<>();
        if (oldHours != h) changes.put("hours", change(fmt(oldHours), fmt(h)));
        if (!java.util.Objects.equals(oldNote, cleanNote)) changes.put("note", change(oldNote, cleanNote));
        if (!sameActivity) changes.put("activity", change(oldActivity, newActivity));
        changes.put("loggedHours", change(fmt(before), fmt(saved.getLoggedHours())));
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("date", e.getDate().toString());
        details.put("changes", changes);
        activityService.record(item.getProjectId(), "WORK_ITEM_TIME_UPDATED", item.getId(),
                (e.getUserName() != null ? e.getUserName() : "Someone") + " edited a time entry on " + item.getCode()
                        + " (" + e.getDate() + ": " + TimesheetService.hrs(oldHours) + " → " + TimesheetService.hrs(h) + ")", details);
        return saved;
    }

    /**
     * Sets the caller's total on one item and activity for one day (the weekly grid's cell): their entries for those are
     * replaced by a single entry carrying the new total and their notes. 0 removes them. Returns the updated item.
     */
    @Transactional
    public WorkItem setDayHours(String itemIdOrCode, String activityId, LocalDate date, Double hours, User who) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        if (date == null) bad("Date is required");
        if (date.isAfter(LocalDate.now())) bad("You can't log time in the future");
        if (hours == null || hours.isNaN() || hours < 0 || hours > MAX_HOURS_PER_ENTRY) bad("Hours must be between 0 and " + (int) MAX_HOURS_PER_ENTRY);
        double h = round2(hours);
        if (h > 0 && h < MIN_HOURS - 1e-9) bad("Time must be at least 1 minute");
        timesheetLock.assertEditable(who.getId(), date);

        List<WorkItemTimeEntry> existing = timeRepository.findByWorkItemIdAndUserIdAndDate(item.getId(), who.getId(), date).stream()
                .filter(e -> sameActivity(e, activityId)).toList();
        double current = round2(existing.stream().mapToDouble(WorkItemTimeEntry::getHours).sum());
        if (current == h && existing.size() <= 1) return item;   // nothing to do
        WorkActivity activity = h > 0 ? activities.forEntry(item, activityId, existing.isEmpty() ? null : activityId) : null;

        String notes = existing.stream().map(WorkItemTimeEntry::getNote).filter(n -> n != null && !n.isBlank())
                .distinct().collect(java.util.stream.Collectors.joining("; "));
        if (notes.length() > MAX_NOTE) notes = notes.substring(0, MAX_NOTE - 1) + "…";
        timeRepository.deleteAll(existing);
        if (h > 0) {
            WorkItemTimeEntry e = new WorkItemTimeEntry();
            e.setWorkItemId(item.getId());
            e.setUserId(who.getId());
            e.setUserName(CurrentUserResolver.displayName(who));
            e.setDate(date);
            e.setHours(h);
            e.setNote(notes.isEmpty() ? null : notes);
            setActivity(e, activity);
            e.setCreatedAt(LocalDateTime.now());
            timeRepository.save(e);
        }

        double before = item.getLoggedHours() == null ? 0 : item.getLoggedHours();
        item.setLoggedHours(round2(Math.max(0, before - current + h)));
        item.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(item);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("date", date.toString());
        details.put("dayHours", change(fmt(current), fmt(h)));
        if (activity != null) details.put("activity", activity.getName());
        details.put("changes", Map.of("loggedHours", change(fmt(before), fmt(saved.getLoggedHours()))));
        activityService.record(item.getProjectId(), "WORK_ITEM_TIME_LOGGED", item.getId(),
                CurrentUserResolver.displayName(who) + " set " + date + " to " + TimesheetService.hrs(h) + " on " + item.getCode()
                        + " (was " + TimesheetService.hrs(current) + ")", details);
        return saved;
    }

    // ---------- weekly grid rows ----------

    /**
     * Moves all of the caller's time on one item and activity in one week to another (the weekly grid's "change work item"
     * and its activity picker), in one transaction. Returns the target item.
     */
    @Transactional
    public WorkItem moveWeekRow(String fromIdOrCode, String fromActivityId, String toIdOrCode, String toActivityId, LocalDate anyDay, User who) {
        if (anyDay == null) bad("weekStart is required");
        if (toIdOrCode == null || toIdOrCode.isBlank()) bad("Choose the work item to move the time to");
        WorkItem from = workItemService.findById(fromIdOrCode);
        WorkItem to = workItemService.findById(toIdOrCode);
        boolean sameItem = from.getId().equals(to.getId());
        if (sameItem && java.util.Objects.equals(blankToNull(fromActivityId), blankToNull(toActivityId))) return to;
        LocalDate week = TimesheetLock.weekStart(anyDay);
        timesheetLock.assertEditable(who.getId(), week);
        List<WorkItemTimeEntry> entries = rowEntries(from.getId(), fromActivityId, who, week);
        if (entries.isEmpty()) bad("You have no time on " + from.getCode() + " that week");
        WorkActivity activity = activities.forEntry(to, toActivityId, null);

        double moved = round2(entries.stream().mapToDouble(e -> e.getHours() == null ? 0 : e.getHours()).sum());
        String oldActivity = entries.get(0).getActivityName();
        entries.forEach(e -> { e.setWorkItemId(to.getId()); setActivity(e, activity); });
        timeRepository.saveAll(entries);
        if (sameItem) {
            activityService.record(to.getProjectId(), "WORK_ITEM_TIME_UPDATED", to.getId(),
                    CurrentUserResolver.displayName(who) + " changed the activity of " + TimesheetService.hrs(moved) + " (week of " + week + ") on " + to.getCode(),
                    Map.of("changes", Map.of("activity", change(oldActivity, activity == null ? null : activity.getName()))));
            return to;
        }

        double beforeFrom = from.getLoggedHours() == null ? 0 : from.getLoggedHours();
        from.setLoggedHours(round2(Math.max(0, beforeFrom - moved)));
        from.setUpdatedAt(LocalDateTime.now());
        workItemRepository.save(from);
        double beforeTo = to.getLoggedHours() == null ? 0 : to.getLoggedHours();
        to.setLoggedHours(round2(beforeTo + moved));
        to.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(to);

        String name = CurrentUserResolver.displayName(who);
        String summary = name + " moved " + TimesheetService.hrs(moved) + " (week of " + week + ") from " + from.getCode() + " to " + to.getCode();
        activityService.record(from.getProjectId(), "WORK_ITEM_TIME_REMOVED", from.getId(), summary,
                Map.of("changes", Map.of("loggedHours", change(fmt(beforeFrom), fmt(from.getLoggedHours())))));
        Map<String, Object> changes = new LinkedHashMap<>();
        changes.put("workItem", change(from.getCode(), to.getCode()));
        changes.put("loggedHours", change(fmt(beforeTo), fmt(saved.getLoggedHours())));
        activityService.record(to.getProjectId(), "WORK_ITEM_TIME_LOGGED", to.getId(), summary, Map.of("changes", changes));
        return saved;
    }

    /** Deletes all of the caller's time on one item and activity in one week (the weekly grid's "remove row"). Returns the item. */
    @Transactional
    public WorkItem clearWeekRow(String itemIdOrCode, String activityId, LocalDate anyDay, User who) {
        if (anyDay == null) bad("weekStart is required");
        WorkItem item = workItemService.findById(itemIdOrCode);
        LocalDate week = TimesheetLock.weekStart(anyDay);
        timesheetLock.assertEditable(who.getId(), week);
        List<WorkItemTimeEntry> entries = rowEntries(item.getId(), activityId, who, week);
        if (entries.isEmpty()) return item;

        double removed = round2(entries.stream().mapToDouble(e -> e.getHours() == null ? 0 : e.getHours()).sum());
        timeRepository.deleteAll(entries);
        double before = item.getLoggedHours() == null ? 0 : item.getLoggedHours();
        item.setLoggedHours(round2(Math.max(0, before - removed)));
        item.setUpdatedAt(LocalDateTime.now());
        WorkItem saved = workItemRepository.save(item);
        activityService.record(item.getProjectId(), "WORK_ITEM_TIME_REMOVED", item.getId(),
                CurrentUserResolver.displayName(who) + " removed " + TimesheetService.hrs(removed) + " (week of " + week + ") from " + item.getCode(),
                Map.of("changes", Map.of("loggedHours", change(fmt(before), fmt(saved.getLoggedHours())))));
        return saved;
    }

    private List<WorkItemTimeEntry> rowEntries(String itemId, String activityId, User who, LocalDate week) {
        return timeRepository.findByUserIdAndDateBetween(who.getId(), week, week.plusDays(6)).stream()
                .filter(e -> itemId.equals(e.getWorkItemId()) && sameActivity(e, activityId)).toList();
    }

    /** No activity (null or empty) matches entries logged without one. */
    private static boolean sameActivity(WorkItemTimeEntry e, String activityId) {
        return java.util.Objects.equals(blankToNull(e.getActivityId()), blankToNull(activityId));
    }

    private static void setActivity(WorkItemTimeEntry e, WorkActivity a) {
        e.setActivityId(a == null ? null : a.getId());
        e.setActivityName(a == null ? null : a.getName());
        e.setActivityCategory(a == null ? null : a.getCategory());
    }

    private static String blankToNull(String s) { return s == null || s.isBlank() ? null : s; }

    // ---------- helpers ----------

    /** Entries/comments made without a known user can be removed by anyone; otherwise only by their author. */
    private static void requireOwner(String ownerId, Optional<User> caller, String what) {
        if (ownerId == null) return;
        if (caller.isEmpty() || !ownerId.equals(caller.get().getId())) {
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can only delete your own " + what);
        }
    }

    private static Map<String, Object> change(String from, String to) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("from", from);
        m.put("to", to);
        return m;
    }

    /** Hours to 4 decimals: keeps minute precision (5 min = 0.0833h) without float noise. */
    private static double round2(double d) { return BigDecimal.valueOf(d).setScale(4, RoundingMode.HALF_UP).doubleValue(); }
    private static String fmt(Double d) { return d == null ? "0" : BigDecimal.valueOf(d).stripTrailingZeros().toPlainString(); }
    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
