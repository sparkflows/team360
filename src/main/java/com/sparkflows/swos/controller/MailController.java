package com.sparkflows.swos.controller;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.MailSettings;
import com.sparkflows.swos.service.NotificationMailer;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.mail.MailException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/** Administration → Notifications: whether email is set up, and a test message. The settings themselves are on the server. */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/admin/mail")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class MailController {

    private final MailSettings mail;
    private final NotificationMailer mailer;
    private final AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<Map<String, Object>> status() {
        return ResponseEntity.ok(Map.of("enabled", mail.enabled(), "host", mail.host(), "from", mail.from(), "appUrl", mail.appUrl()));
    }

    /** Emails the caller. */
    @PostMapping("/test")
    public ResponseEntity<Map<String, Object>> test(HttpServletRequest req) {
        User me = adminAccess.requireAdmin(req);
        if (!mail.enabled()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email isn't set up on the server yet");
        if (!MailSettings.isAddress(me.getEmail())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Your login isn't an email address, so there's nowhere to send the test");
        try {
            mailer.sendTest(me.getEmail().strip());
        } catch (MailException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The mail server didn't accept it: " + e.getMessage());
        }
        return ResponseEntity.ok(Map.of("to", me.getEmail().strip()));
    }
}
