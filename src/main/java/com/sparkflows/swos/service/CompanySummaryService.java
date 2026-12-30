package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.AppSetting;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.AppSettingRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.RolePermissions;
import jakarta.mail.MessagingException;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.mail.MailException;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.support.CronExpression;
import org.springframework.stereotype.Service;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.*;
import java.util.stream.Stream;

/**
 * The weekly summary email: the company overview, for everyone with Approve on the company tracker (the Leadership role).
 * It checks every few minutes whether a summary is due instead of running at that exact moment, so one that couldn't be sent
 * (server restarting, mail server down) still goes out later that day. What each person got last is kept in app_settings.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class CompanySummaryService {

    static final String KEY = "company.summary.", SINCE = KEY + "since";
    private static final int MAX_LISTED = 10, LATE_HOURS = 24, GIVE_UP_HOURS = 2;
    private static final DateTimeFormatter DAY = DateTimeFormatter.ofPattern("d MMM", Locale.ENGLISH);

    private final CompanyTrackerService tracker;
    private final NotificationMailer mailer;
    private final MailSettings mail;
    private final UserRepository users;
    private final AppSettingRepository settings;

    @Value("${swos.company.summary-cron:0 0 8 * * MON}")
    private String cron;

    @Scheduled(initialDelayString = "${swos.company.summary-poll-ms:300000}", fixedDelayString = "${swos.company.summary-poll-ms:300000}")
    public void sendDue() {
        if (!mail.enabled() || Scheduled.CRON_DISABLED.equals(cron.strip())) return;
        LocalDateTime now = LocalDateTime.now(), due = lastDue(cron, now);
        String since = read(SINCE);
        if (since == null) mark(SINCE, now.toString());   // first run: wait for the next one instead of sending a missed one
        if (due == null || since == null || due.isBefore(LocalDateTime.parse(since))) return;
        List<User> to = users.findAll().stream().filter(u -> receives(u) && !due.toString().equals(read(KEY + u.getId()))).toList();
        if (to.isEmpty()) return;
        try {
            mail.sender().testConnection();
        } catch (MessagingException e) {
            log.warn("Can't connect or sign in to the mail server; the weekly summary will be retried: {}", e.getMessage());
            return;
        }
        CompanyTrackerService.Overview o = tracker.overview(null);
        int sent = 0;
        for (User u : to) {
            String key = KEY + u.getId(), before = read(key);
            mark(key, due.toString());   // first, so a crash midway can't send it twice
            if (isEmpty(o)) continue;
            try {
                send(u, o);
                sent++;
            } catch (MailException e) {
                boolean giveUp = due.isBefore(now.minusHours(GIVE_UP_HOURS));
                log.warn("Couldn't email the weekly summary to user {}{}: {}", u.getId(), giveUp ? ", giving up" : ", will retry", e.getMessage());
                if (!giveUp) mark(key, before == null ? "" : before);
            }
        }
        if (sent > 0) log.info("Weekly summary emails sent: {}", sent);
    }

    /** Sends it now; throws MailException if the server refuses it. */
    public void send(User u) { send(u, tracker.overview(u)); }

    private void send(User u, CompanyTrackerService.Overview o) {
        mailer.send(u.getEmail().strip(), subject(o), text(o, mail.appUrl()), html(o, mail.appUrl()));
    }

    /** When it was last due, if that was within a day. */
    static LocalDateTime lastDue(String cron, LocalDateTime now) {
        CronExpression c = CronExpression.parse(cron.strip());
        LocalDateTime due = null;
        for (LocalDateTime t = c.next(now.minusHours(LATE_HOURS)); t != null && !t.isAfter(now); t = c.next(t)) due = t;
        return due;
    }

    static boolean receives(User u) {
        return NotificationMailer.wantsEmail(u) && RolePermissions.rolesOf(u).stream().anyMatch(r ->
                RolePermissions.can(r, RolePermissions.COMPANY_TRACKER, "approve") && RolePermissions.can(r, RolePermissions.COMPANY_TRACKER, "view"));
    }

    private String read(String key) { return settings.findById(key).map(AppSetting::getValue).orElse(null); }

    private void mark(String key, String value) {
        AppSetting s = new AppSetting();
        s.setSettingKey(key);
        s.setValue(value);
        s.setUpdatedAt(LocalDateTime.now());
        settings.save(s);
    }

    // ---------- content ----------

    /** bold is the title, detail the line under it. */
    private record Line(String bold, String detail) {}
    private record Section(String title, int count, List<Line> lines) {}

    /** Nobody uses the tracker yet. */
    static boolean isEmpty(CompanyTrackerService.Overview o) {
        return o.projectCount() == 0 && o.jobCount() == 0 && Stream.of(o.late(), o.blocked(), o.dueThisWeek(), o.doneLastWeek()).allMatch(List::isEmpty);
    }

    static String subject(CompanyTrackerService.Overview o) {
        String s = counts(o);
        return "Company summary, week of " + DAY.format(o.week()) + ": " + (s.isEmpty() ? "nothing needs attention" : s);
    }

    private static String counts(CompanyTrackerService.Overview o) {
        List<String> l = new ArrayList<>();
        if (!o.late().isEmpty()) l.add(o.late().size() + " late");
        if (!o.blocked().isEmpty()) l.add(o.blocked().size() + " blocked");
        if (!o.projects().isEmpty()) l.add(o.projects().size() + (o.projects().size() == 1 ? " project" : " projects") + " at risk");
        if (!o.missedJobs().isEmpty()) l.add(o.missedJobs().size() + (o.missedJobs().size() == 1 ? " missed job" : " missed jobs"));
        return String.join(", ", l);
    }

    private static List<Section> sections(CompanyTrackerService.Overview o) {
        LocalDate today = o.today();
        return Stream.of(
                section("Projects at risk", o.projects(), p -> new Line(p.name(), join(
                        p.tracking().getHealth() == null ? null : "Marked " + p.tracking().getHealth(), String.join(", ", p.warnings()),
                        p.tracking().getManagerName(), p.tracking().getNextStep() == null ? null : "Next: " + cut(p.tracking().getNextStep())))),
                section("Late", o.late(), i -> new Line(i.title(), join(who(i), "due " + date(i.dueDate(), today), i.projectName()))),
                section("Blocked", o.blocked(), i -> new Line(i.title(), join(who(i), i.dueDate() == null ? null : "due " + date(i.dueDate(), today), i.projectName()))),
                section("Missed regular jobs", o.missedJobs(), j -> new Line(j.job().getTitle(), join(
                        j.job().getOwnerName() == null ? "Nobody" : j.job().getOwnerName(), RecurringJobService.every(j.job()),
                        j.job().getLastRunOn() == null ? "never done" : "last done " + date(j.job().getLastRunOn(), today)))),
                section("Due this week", o.dueThisWeek(), i -> new Line(i.title(), join(who(i), "due " + date(i.dueDate(), today), i.projectName()))),
                section("Finished last week", o.doneLastWeek(), i -> new Line(i.title(), join(who(i), i.projectName())))
        ).filter(s -> s.count() > 0).toList();
    }

    private static <T> Section section(String title, List<T> all, java.util.function.Function<T, Line> f) {
        return new Section(title, all.size(), all.stream().limit(MAX_LISTED).map(f).map(l -> new Line(NotificationMailer.oneLine(l.bold()), NotificationMailer.oneLine(l.detail()))).toList());
    }

    private static String join(String... parts) { return String.join(" · ", Stream.of(parts).filter(p -> p != null && !p.isBlank()).toList()); }
    private static String cut(String s) { return s.length() > 200 ? s.substring(0, 197) + "..." : s; }
    private static String date(LocalDate d, LocalDate today) { return DAY.format(d) + (d.getYear() == today.getYear() ? "" : " " + d.getYear()); }
    private static String who(CompanyTrackerService.Item i) {
        List<String> l = new ArrayList<>(i.team());
        if (i.assigneeName() != null && !i.assigneeName().isBlank()) l.add(0, i.assigneeName());
        return l.isEmpty() ? "Nobody" : String.join(", ", l);
    }

    static String text(CompanyTrackerService.Overview o, String url) {
        StringBuilder b = new StringBuilder(intro(o)).append("\n\n");
        for (Section s : sections(o)) {
            b.append(s.title()).append(" (").append(s.count()).append(")\n");
            for (Line l : s.lines()) b.append("- ").append(l.bold()).append("\n  ").append(l.detail()).append('\n');
            if (s.count() > s.lines().size()) b.append("  And ").append(s.count() - s.lines().size()).append(" more.\n");
            b.append('\n');
        }
        return b.append("Open the overview: ").append(url).append("/company/overview\n\nTo stop emails from the app, turn them off on your account page: ")
                .append(url).append("/account\n").toString();
    }

    static String html(CompanyTrackerService.Overview o, String url) {
        StringBuilder b = new StringBuilder("<div style=\"font-family:Arial,sans-serif;font-size:14px;color:#1e293b;max-width:600px\"><p style=\"margin:0 0 4px\">")
                .append(NotificationMailer.esc(intro(o))).append("</p>");
        for (Section s : sections(o)) {
            b.append("<h2 style=\"font-size:16px;margin:24px 0 4px\">").append(s.title()).append(" (").append(s.count()).append(")</h2>");
            for (Line l : s.lines()) b.append("<div style=\"padding:8px 0;border-bottom:1px solid #e2e8f0\"><strong>").append(NotificationMailer.esc(l.bold()))
                    .append("</strong><div style=\"margin-top:2px;color:#475569\">").append(NotificationMailer.esc(l.detail())).append("</div></div>");
            if (s.count() > s.lines().size()) b.append("<p style=\"margin:8px 0;color:#475569\">And ").append(s.count() - s.lines().size()).append(" more.</p>");
        }
        String u = NotificationMailer.esc(url);
        return b.append("<p style=\"margin:24px 0\"><a href=\"").append(u).append("/company/overview\" style=\"background:#4f46e5;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none\">Open the overview</a></p>")
                .append("<p style=\"font-size:12px;color:#64748b\">To stop emails from the app, turn them off on your <a href=\"").append(u).append("/account\">account page</a>.</p></div>").toString();
    }

    private static String intro(CompanyTrackerService.Overview o) {
        String s = counts(o);
        int n = o.doneLastWeek().size();
        return (s.isEmpty() ? "Nothing is late, blocked, at risk or missed." : "Needs attention: " + s + ".")
                + " Finished last week: " + n + (n == 1 ? " item." : " items.");
    }
}
