package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkTimer;
import com.sparkflows.swos.repository.WorkItemRepository;
import com.sparkflows.swos.repository.WorkTimerRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.Optional;

/**
 * One stopwatch per person, kept on the server so it survives reloads and other devices. Start → pause/resume → stop
 * (logs the time, to the minute, on the start day through the normal logging path, so validation and week locks apply) or discard.
 */
@Service
@RequiredArgsConstructor
public class WorkTimerService {

    private static final int MAX_NOTE = 500;
    /** Logged time: rounded to the nearest minute, at least 1 minute, at most 24h (one entry's limit). */
    private static final int MAX_MINUTES = 24 * 60;

    private final WorkTimerRepository timerRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemService workItemService;
    private final WorkItemCollabService collabService;
    private final TimesheetLock timesheetLock;
    private final WorkActivityService activities;

    public record TimerView(String workItemId, String code, String title, String projectId, String projectName, boolean general, String activityId,
                            String note, LocalDateTime startedAt, LocalDate logDate, boolean running,
                            long elapsedSeconds, double hoursToLog, LocalDateTime serverNow) {}

    public record StopResult(String workItemId, String code, String title, LocalDate date, double hours, String note) {}

    public Optional<TimerView> current(User me) {
        return timerRepository.findByUserId(me.getId()).map(this::view);
    }

    @Transactional
    public TimerView start(User me, String workItemIdOrCode, String note, String activityId) {
        if (workItemIdOrCode == null || workItemIdOrCode.isBlank()) bad("Choose a work item");
        if (timerRepository.findByUserId(me.getId()).isPresent()) {
            throw new ResponseStatusException(HttpStatus.CONFLICT, "You already have a timer. Stop or discard it first.");
        }
        WorkItem item = workItemService.findById(workItemIdOrCode);
        if ("Done".equals(item.getStatus())) bad(item.getCode() + " is Done. Reopen it to track time on it.");
        timesheetLock.assertEditable(me.getId(), LocalDate.now());   // the time would land in a locked week
        WorkActivity activity = activities.forEntry(item, activityId, null);
        WorkTimer t = new WorkTimer();
        t.setActivityId(activity == null ? null : activity.getId());
        t.setUserId(me.getId());
        t.setWorkItemId(item.getId());
        t.setNote(cleanNote(note));
        LocalDateTime now = LocalDateTime.now();
        t.setStartedAt(now);
        t.setRunningSince(now);
        t.setAccumulatedSeconds(0);
        return view(timerRepository.save(t));
    }

    @Transactional
    public TimerView pause(User me) {
        WorkTimer t = mine(me);
        if (t.getRunningSince() != null) {
            t.setAccumulatedSeconds(elapsed(t, LocalDateTime.now()));
            t.setRunningSince(null);
            timerRepository.save(t);
        }
        return view(t);
    }

    @Transactional
    public TimerView resume(User me) {
        WorkTimer t = mine(me);
        if (t.getRunningSince() == null) {
            t.setRunningSince(LocalDateTime.now());
            timerRepository.save(t);
        }
        return view(t);
    }

    @Transactional
    public TimerView setNote(User me, String note, String activityId) {
        WorkTimer t = mine(me);
        setActivity(t, activityId);
        t.setNote(cleanNote(note));
        return view(timerRepository.save(t));
    }

    /** Logs the measured time (note and activity from the body if given, else the timer's) and removes the timer, in one transaction. */
    @Transactional
    public StopResult stop(User me, String note, String activityId) {
        WorkTimer t = mine(me);
        setActivity(t, activityId);
        long seconds = elapsed(t, LocalDateTime.now());
        double hours = hoursFor(seconds);
        String finalNote = note != null ? cleanNote(note) : t.getNote();
        LocalDate date = t.getStartedAt().toLocalDate();
        WorkItem item = collabService.logTime(t.getWorkItemId(), date, hours, finalNote, t.getActivityId(), Optional.of(me));
        timerRepository.delete(t);
        return new StopResult(item.getId(), item.getCode(), item.getTitle(), date, hours, finalNote);
    }

    @Transactional
    public void discard(User me) {
        timerRepository.findByUserId(me.getId()).ifPresent(timerRepository::delete);
    }

    // ---------- helpers ----------

    /** Null keeps the timer's activity. */
    private void setActivity(WorkTimer t, String activityId) {
        if (activityId == null || activityId.isBlank() || activityId.equals(t.getActivityId())) return;
        t.setActivityId(activities.forEntry(workItemService.findById(t.getWorkItemId()), activityId, null).getId());
    }

    private WorkTimer mine(User me) {
        return timerRepository.findByUserId(me.getId())
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "You have no timer running"));
    }

    private static long elapsed(WorkTimer t, LocalDateTime now) {
        long running = t.getRunningSince() == null ? 0 : Math.max(0, Duration.between(t.getRunningSince(), now).getSeconds());
        return t.getAccumulatedSeconds() + running;
    }

    static double hoursFor(long seconds) {
        long minutes = Math.min(MAX_MINUTES, Math.max(1, Math.round(seconds / 60.0)));
        return java.math.BigDecimal.valueOf(minutes / 60.0).setScale(4, java.math.RoundingMode.HALF_UP).doubleValue();
    }

    private TimerView view(WorkTimer t) {
        LocalDateTime now = LocalDateTime.now();
        long secs = elapsed(t, now);
        Optional<WorkItem> item = workItemRepository.findById(t.getWorkItemId());
        return new TimerView(t.getWorkItemId(),
                item.map(WorkItem::getCode).orElse(null),
                item.map(WorkItem::getTitle).orElse("(deleted work item)"),
                item.map(WorkItem::getProjectId).orElse(null),
                item.map(WorkItem::getProjectName).orElse(null),
                item.map(w -> Boolean.TRUE.equals(w.getGeneral())).orElse(false), t.getActivityId(),
                t.getNote(), t.getStartedAt(), t.getStartedAt().toLocalDate(), t.getRunningSince() != null,
                secs, hoursFor(secs), now);
    }

    private static String cleanNote(String note) {
        if (note == null || note.isBlank()) return null;
        String n = note.strip();
        if (n.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        return n;
    }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
