package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.service.NotificationService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/** The caller's own notifications. */
@PermissionCheckedInCode("Only ever the caller's own notifications")
@RestController
@RequestMapping("/api/notifications")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class NotificationController {

    private final NotificationService service;
    private final CurrentUserResolver currentUser;

    /** Latest first, with the unread count. */
    @PermissionCheckedInCode("Only the caller's own notifications")
    @GetMapping
    public ResponseEntity<NotificationService.Mine> mine(HttpServletRequest req) {
        return ResponseEntity.ok(service.mine(me(req)));
    }

    /** Just the count, for the sidebar badge. */
    @PermissionCheckedInCode("Only the caller's own notifications")
    @GetMapping("/unread")
    public ResponseEntity<Map<String, Long>> unread(HttpServletRequest req) {
        return ResponseEntity.ok(Map.of("unread", service.unread(me(req))));
    }

    @PostMapping("/{id}/read")
    public ResponseEntity<Void> read(@PathVariable String id, HttpServletRequest req) {
        service.markRead(id, me(req));
        return ResponseEntity.noContent().build();
    }

    @PostMapping("/read-all")
    public ResponseEntity<Void> readAll(HttpServletRequest req) {
        service.markAllRead(me(req));
        return ResponseEntity.noContent().build();
    }

    private String me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue")).getId();
    }
}
