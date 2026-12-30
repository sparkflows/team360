package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Notification;
import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;

import java.util.Collections;
import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** What notification emails say, and who gets them. */
class NotificationMailerTest {

    private static Notification note(String kind, String title, String preview) {
        Notification n = new Notification();
        n.setKind(kind);
        n.setSubjectCode("WI-1");
        n.setSubjectTitle(title);
        n.setActorName("Asha");
        n.setPreview(preview);
        return n;
    }

    @Test
    void subjectStaysOnOneLine() {
        assertEquals("Asha commented on WI-1 Fix Bcc: x@example.invalid", NotificationMailer.subject(List.of(note("COMMENT", "Fix\r\nBcc: x@example.invalid", ""))));
        assertEquals(150, NotificationMailer.subject(List.of(note("COMMENT", "x".repeat(400), ""))).length());
    }

    @Test
    void htmlIsEscaped() {
        String html = NotificationMailer.html(List.of(note("COMMENT", "<b>T</b>", "<script>alert(1)</script>")), "https://app.example.invalid");
        assertFalse(html.contains("<script>") || html.contains("<b>"));
        assertTrue(html.contains("&lt;script&gt;") && html.contains("https://app.example.invalid/notifications"));
    }

    @Test
    void longListsAreCut() {
        List<Notification> many = Collections.nCopies(25, note("ASSIGNED", "T", null));
        assertEquals("25 new notifications", NotificationMailer.subject(many));
        assertTrue(NotificationMailer.text(many, "u").contains("And 5 more."));
    }

    @Test
    void recipients() {
        User u = new User();
        u.setEmail("a@example.invalid");
        assertTrue(NotificationMailer.wantsEmail(u));
        u.setEmailOptOut(true);
        assertFalse(NotificationMailer.wantsEmail(u));
        u.setEmailOptOut(null);
        u.setEmail("admin");
        assertFalse(NotificationMailer.wantsEmail(u));
        u.setEmail("a@example.invalid");
        u.setStatus("Inactive");
        assertFalse(NotificationMailer.wantsEmail(u));
    }
}
