package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.*;

/**
 * Regular jobs: who does what how often, and when it was last done. A missed one is reported to its owner, and to the
 * managers if it's still not done a few days later (see {@link #remind}).
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class RecurringJobService {

    public static final List<String> UNITS = List.of("day", "week", "month");

    private final RecurringJobRepository jobs;
    private final RecurringRunRepository runs;
    private final PlanAreaRepository areas;
    private final UserRepository users;
    private final NotificationService notifications;
    private final NotificationRepository notificationRepository;

    /** Days a job may stay missed before the managers are told. */
    @Value("${swos.jobs.escalate-after-days:3}")
    private int escalateAfterDays;

    /** state: Missed | Due today | OK | Paused. mine: the caller is its owner or backup. */
    public record View(RecurringJob job, String areaName, LocalDate nextDue, String state, long daysLate, boolean mine) {}

    @Transactional(readOnly = true)
    public List<View> list(User me, boolean onlyMine) {
        LocalDate today = LocalDate.now();
        Map<String, String> names = new HashMap<>();
        areas.findAll().forEach(a -> names.put(a.getId(), a.getName()));
        return jobs.findAll().stream().map(j -> view(j, names.get(j.getAreaId()), today, me)).filter(v -> !onlyMine || v.mine())
                .sorted(Comparator.comparing((View v) -> v.state().equals("Paused")).thenComparing(View::nextDue).thenComparing(v -> v.job().getTitle(), String.CASE_INSENSITIVE_ORDER))
                .toList();
    }

    private static View view(RecurringJob j, String area, LocalDate today, User me) {
        LocalDate due = nextDue(j);
        String state = !j.isActive() ? "Paused" : due.isBefore(today) ? "Missed" : due.equals(today) ? "Due today" : "OK";
        return new View(j, area, due, state, state.equals("Missed") ? ChronoUnit.DAYS.between(due, today) : 0, isMine(j, me));
    }

    public static boolean isMine(RecurringJob j, User u) { return u != null && (u.getId().equals(j.getOwnerId()) || u.getId().equals(j.getBackupId())); }

    /** Counted from the last run; one that falls on a weekend moves to Monday. */
    static LocalDate nextDue(RecurringJob j) {
        LocalDate last = j.getLastRunOn(), due = last == null ? j.getStartsOn() : switch (j.getEveryUnit()) {
            case "day" -> last.plusDays(j.getEveryCount());
            case "week" -> last.plusWeeks(j.getEveryCount());
            default -> last.plusMonths(j.getEveryCount());
        };
        return due.getDayOfWeek() == DayOfWeek.SATURDAY ? due.plusDays(2) : due.getDayOfWeek() == DayOfWeek.SUNDAY ? due.plusDays(1) : due;
    }

    static String every(RecurringJob j) {
        if (j.getEveryCount() == 1) return switch (j.getEveryUnit()) { case "day" -> "Daily"; case "week" -> "Weekly"; default -> "Monthly"; };
        return "Every " + j.getEveryCount() + " " + j.getEveryUnit() + "s";
    }

    public RecurringJob find(String id) {
        return jobs.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Job not found"));
    }

    // ---------- writes ----------

    @Transactional
    public RecurringJob save(String id, RecurringJob in) {
        RecurringJob j = id == null ? new RecurringJob() : find(id);
        String title = in.getTitle() == null ? "" : in.getTitle().strip();
        if (title.isEmpty() || title.length() > 200) bad("Give the job a title of up to 200 characters");
        if (!UNITS.contains(in.getEveryUnit()) || in.getEveryCount() < 1 || in.getEveryCount() > 365) bad("Say how often: every 1 to 365 days, weeks or months");
        if (in.getAreaId() != null && !in.getAreaId().isBlank() && !areas.existsById(in.getAreaId())) bad("Area not found");
        if (in.getLink() != null && in.getLink().length() > 1000) bad("The link is too long");
        // Resolved before touching the entity: a lookup would flush a half-filled one.
        String[] owner = person(users, in.getOwnerId(), in.getOwnerName()), backup = person(users, in.getBackupId(), in.getBackupName());
        if (id == null) {
            j.setCreatedAt(LocalDateTime.now());
            j.setStartsOn(in.getStartsOn() == null ? LocalDate.now() : in.getStartsOn());
        } else if (in.getStartsOn() != null) j.setStartsOn(in.getStartsOn());
        j.setTitle(title);
        j.setAreaId(blankToNull(in.getAreaId()));
        j.setOwnerId(owner[0]);
        j.setOwnerName(owner[1]);
        j.setBackupId(backup[0]);
        j.setBackupName(backup[1]);
        j.setEveryCount(in.getEveryCount());
        j.setEveryUnit(in.getEveryUnit());
        j.setLink(blankToNull(in.getLink()));
        j.setNote(blankToNull(in.getNote()));
        j.setActive(in.isActive());
        return jobs.save(j);
    }

    @Transactional
    public void delete(String id) {
        RecurringJob j = find(id);
        runs.deleteByJobId(j.getId());
        notificationRepository.deleteBySubjectId(j.getId());
        jobs.delete(j);
    }

    @Transactional(readOnly = true)
    public List<RecurringRun> history(String id) { return runs.findTop30ByJobIdOrderByDateDesc(find(id).getId()); }

    /** Records that it was done (today by default). A second entry for the same day replaces the first. */
    @Transactional
    public RecurringJob done(String id, LocalDate date, boolean ok, String note, User by) {
        RecurringJob j = find(id);
        LocalDate day = date == null ? LocalDate.now() : date;
        if (day.isAfter(LocalDate.now())) bad("The date can't be in the future");
        if (note != null && note.length() > 1000) bad("The note can have at most 1000 characters");
        RecurringRun r = runs.findByJobIdAndDate(id, day).orElseGet(RecurringRun::new);
        r.setJobId(id);
        r.setDate(day);
        r.setOk(ok);
        r.setNote(blankToNull(note));
        r.setById(by.getId());
        r.setByName(CurrentUserResolver.displayName(by));
        r.setAt(LocalDateTime.now());
        runs.saveAndFlush(r);
        return refresh(j);
    }

    @Transactional
    public RecurringJob undo(String id, String runId) {
        RecurringJob j = find(id);
        RecurringRun r = runs.findById(runId).filter(x -> x.getJobId().equals(id)).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Entry not found"));
        runs.delete(r);
        runs.flush();
        return refresh(j);
    }

    private RecurringJob refresh(RecurringJob j) {
        RecurringRun last = runs.findFirstByJobIdOrderByDateDesc(j.getId()).orElse(null);
        j.setLastRunOn(last == null ? null : last.getDate());
        j.setLastOk(last == null ? null : last.isOk());
        return jobs.save(j);
    }

    // ---------- reminders ----------

    @Scheduled(cron = "${swos.jobs.reminder-cron:0 30 9 * * MON-FRI}")
    @Transactional
    public void remind() { remind(LocalDate.now()); }

    /**
     * Each miss is reported once to the owner (or the backup, when the owner has no account) and, if it stays missed for
     * escalateAfterDays, once to the managers. Everyone gets one notification covering all the missed jobs they need to know about.
     */
    void remind(LocalDate today) {
        List<RecurringJob> missed = jobs.findAll().stream().filter(j -> j.isActive() && nextDue(j).isBefore(today)).sorted(Comparator.comparing(RecurringJobService::nextDue)).toList();
        Map<String, List<RecurringJob>> byPerson = new LinkedHashMap<>();
        for (RecurringJob j : missed) {
            String who = j.getOwnerId() != null ? j.getOwnerId() : j.getBackupId();
            if (who != null) byPerson.computeIfAbsent(who, k -> new ArrayList<>()).add(j);
        }
        byPerson.forEach((who, list) -> {
            if (list.stream().anyMatch(j -> !nextDue(j).equals(j.getRemindedFor()))) notifications.jobsMissed(who, "owner", list.get(0), list.size(), describe(list));
        });
        List<RecurringJob> late = missed.stream().filter(j -> ChronoUnit.DAYS.between(nextDue(j), today) >= escalateAfterDays).toList();
        if (late.stream().anyMatch(j -> !nextDue(j).equals(j.getEscalatedFor())))
            for (User m : notifications.companyManagers()) notifications.jobsMissed(m.getId(), "approver", late.get(0), late.size(), describe(late));
        missed.forEach(j -> j.setRemindedFor(nextDue(j)));
        late.forEach(j -> j.setEscalatedFor(nextDue(j)));
        jobs.saveAll(missed);
        if (!missed.isEmpty()) log.info("Regular jobs missed: {} ({} long enough to tell the managers)", missed.size(), late.size());
    }

    private static String describe(List<RecurringJob> list) {
        RecurringJob j = list.get(0);
        return every(j) + " · " + (j.getLastRunOn() == null ? "never done" : "last done " + j.getLastRunOn()) + (j.getOwnerName() == null ? "" : " · " + j.getOwnerName());
    }

    // ---------- shared ----------

    /** {id, name}: the user's current name, or just the typed name when there's no account. */
    static String[] person(UserRepository users, String id, String name) {
        String n = blankToNull(name);
        if (blankToNull(id) != null) {
            User u = users.findById(id).orElse(null);
            if (u != null) return new String[]{id, CurrentUserResolver.displayName(u)};
            if (n == null) bad("Person not found");   // with a name: the account was deleted since, so only the name is left
        }
        return new String[]{null, n != null && n.length() > 200 ? n.substring(0, 200) : n};
    }
    static String blankToNull(String s) { return s == null || s.isBlank() ? null : s.strip(); }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
