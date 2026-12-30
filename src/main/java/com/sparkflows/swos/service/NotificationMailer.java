package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Notification;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.NotificationRepository;
import com.sparkflows.swos.repository.UserRepository;
import jakarta.mail.MessagingException;
import jakarta.mail.internet.InternetAddress;
import jakarta.mail.internet.MimeMessage;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.data.domain.PageRequest;
import org.springframework.mail.MailException;
import org.springframework.mail.MailPreparationException;
import org.springframework.mail.javamail.MimeMessageHelper;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.web.util.HtmlUtils;

import java.io.UnsupportedEncodingException;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Emails notifications that are still unread shortly after they were created: one email per person with everything due.
 * Runs in the background, so mail trouble never affects the action that caused the notification. A notification waiting
 * to be emailed has emailNextAt set; it's cleared once sent or given up on.
 */
@Slf4j
@Service
@RequiredArgsConstructor
public class NotificationMailer {

    private static final int MAX_PER_RUN = 500, MAX_LISTED = 20, GIVE_UP_HOURS = 24;

    private final MailSettings mail;
    private final NotificationRepository repository;
    private final UserRepository users;

    @Scheduled(fixedDelayString = "${swos.mail.poll-ms:15000}")
    public void sendDue() {
        if (!mail.enabled()) return;
        LocalDateTime now = LocalDateTime.now();
        repository.dropOldEmails(now.minusHours(GIVE_UP_HOURS));
        List<Notification> due = repository.findByEmailNextAtLessThanEqualOrderByCreatedAtAsc(now, PageRequest.of(0, MAX_PER_RUN));
        if (due.isEmpty()) return;
        try {
            mail.sender().testConnection();
        } catch (MessagingException e) {
            log.warn("Can't connect or sign in to the mail server; {} notification emails will be retried: {}", due.size(), e.getMessage());
            repository.setEmailNextAt(ids(due), now.plusSeconds(mail.retrySeconds()));
            return;
        }
        due.stream().collect(Collectors.groupingBy(Notification::getUserId, LinkedHashMap::new, Collectors.toList())).forEach(this::sendTo);
    }

    private void sendTo(String userId, List<Notification> list) {
        List<String> ids = ids(list);
        List<Notification> unread = list.stream().filter(n -> n.getReadAt() == null).toList();
        User u = users.findById(userId).orElse(null);
        if (unread.isEmpty() || u == null || !wantsEmail(u)) {
            repository.setEmailNextAt(ids, null);
            return;
        }
        // Claim them first, so a second server or a crash midway can't send the same email again straight away.
        LocalDateTime now = LocalDateTime.now();
        if (repository.claimEmails(ids, now, now.plusMinutes(10)) != ids.size()) return;
        try {
            send(u.getEmail().strip(), subject(unread), text(unread, mail.appUrl()), html(unread, mail.appUrl()));
            repository.setEmailNextAt(ids, null);
        } catch (MailException e) {
            boolean giveUp = list.get(0).getCreatedAt().isBefore(now.minusHours(2));
            log.warn("Couldn't email user {}{}: {}", userId, giveUp ? ", giving up" : ", will retry", e.getMessage());
            repository.setEmailNextAt(ids, giveUp ? null : now.plusMinutes(30));
        }
    }

    /** Sends a test message now; throws MailException if the server refuses it. */
    public void sendTest(String to) {
        send(to, mail.fromName() + " test email", "Email notifications are working.\n\n" + mail.appUrl(),
                "<p>Email notifications are working.</p><p><a href=\"" + esc(mail.appUrl()) + "\">" + esc(mail.appUrl()) + "</a></p>");
    }

    void send(String to, String subject, String text, String html) {
        try {
            MimeMessage m = mail.sender().createMimeMessage();
            MimeMessageHelper h = new MimeMessageHelper(m, true, "UTF-8");
            h.setFrom(new InternetAddress(mail.from(), mail.fromName(), "UTF-8"));
            h.setTo(to);
            h.setSubject(subject);
            h.setText(text, html);
            m.setHeader("Auto-Submitted", "auto-generated");   // so out-of-office replies aren't sent back
            mail.sender().send(m);
        } catch (MessagingException | UnsupportedEncodingException e) {
            throw new MailPreparationException(e);
        }
    }

    static boolean wantsEmail(User u) {
        return !"Inactive".equalsIgnoreCase(u.getStatus()) && !Boolean.TRUE.equals(u.getEmailOptOut()) && MailSettings.isAddress(u.getEmail());
    }

    // ---------- content ----------

    static String sentence(Notification n) {
        String what = ((n.getSubjectCode() == null ? "" : n.getSubjectCode() + " ") + Objects.toString(n.getSubjectTitle(), ""))
                + (n.getItemCount() > 1 ? " and " + (n.getItemCount() - 1) + " more" : "");
        if ("TIMESHEET_MISSING".equals(n.getKind())) return oneLine("Your timesheet isn't submitted: " + what);
        if ("JOB_MISSED".equals(n.getKind())) return oneLine((n.getItemCount() > 1 ? "Regular jobs missed: " : "Regular job missed: ") + what);
        String did = switch (n.getKind()) {
            case "ASSIGNED" -> "member".equals(n.getReason()) ? "added you to" : "assigned you";
            case "LEAVE_REQUEST" -> "requested leave:";
            case "LEAVE_APPROVED" -> "approved your leave:";
            case "LEAVE_REJECTED" -> "rejected your leave:";
            case "LEAVE_RECORDED" -> "entered or changed your leave:";
            case "LEAVE_REMOVED" -> "removed your leave:";
            case "TIMESHEET_SUBMITTED" -> "submitted a timesheet:";
            case "TIMESHEET_APPROVED" -> "approved your timesheet:";
            case "TIMESHEET_REJECTED" -> "rejected your timesheet:";
            case "TIMESHEET_REOPENED" -> "reopened your timesheet:";
            default -> "commented on";
        };
        return oneLine(Objects.toString(n.getActorName(), "Someone") + " " + did + " " + what);
    }

    static String subject(List<Notification> list) {
        if (list.size() > 1) return list.size() + " new notifications";
        String s = sentence(list.get(0));
        return s.length() > 150 ? s.substring(0, 147) + "..." : s;
    }

    static String text(List<Notification> list, String url) {
        StringBuilder b = new StringBuilder();
        for (Notification n : list.subList(0, Math.min(MAX_LISTED, list.size()))) {
            b.append(sentence(n)).append('\n');
            if (n.getPreview() != null && !n.getPreview().isBlank()) b.append("  ").append(n.getPreview().replace("\n", "\n  ")).append('\n');
            b.append('\n');
        }
        if (list.size() > MAX_LISTED) b.append("And ").append(list.size() - MAX_LISTED).append(" more.\n\n");
        return b.append("Open notifications: ").append(url).append("/notifications\n\nTo stop these emails, turn them off on your account page: ")
                .append(url).append("/account\n").toString();
    }

    static String html(List<Notification> list, String url) {
        StringBuilder b = new StringBuilder("<div style=\"font-family:Arial,sans-serif;font-size:14px;color:#1e293b;max-width:600px\">");
        for (Notification n : list.subList(0, Math.min(MAX_LISTED, list.size()))) {
            b.append("<div style=\"padding:12px 0;border-bottom:1px solid #e2e8f0\"><strong>").append(esc(sentence(n))).append("</strong>");
            if (n.getPreview() != null && !n.getPreview().isBlank()) {
                b.append("<div style=\"margin-top:4px;color:#475569;white-space:pre-wrap\">").append(esc(n.getPreview())).append("</div>");
            }
            b.append("</div>");
        }
        if (list.size() > MAX_LISTED) b.append("<p>And ").append(list.size() - MAX_LISTED).append(" more.</p>");
        return b.append("<p style=\"margin:20px 0\"><a href=\"").append(esc(url)).append("/notifications\" style=\"background:#4f46e5;color:#ffffff;padding:10px 16px;border-radius:6px;text-decoration:none\">Open notifications</a></p>")
                .append("<p style=\"font-size:12px;color:#94a3b8\">To stop these emails, turn them off on your <a href=\"").append(esc(url)).append("/account\">account page</a>.</p></div>").toString();
    }

    /** Titles are typed by people: no line breaks or control characters may reach the subject. */
    static String oneLine(String s) { return s.replaceAll("[\\p{Cntrl}\\s]+", " ").strip(); }
    static String esc(String s) { return HtmlUtils.htmlEscape(s, "UTF-8"); }
    private static List<String> ids(List<Notification> l) { return l.stream().map(Notification::getId).toList(); }
}
