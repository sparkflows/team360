package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.SessionService;
import com.sparkflows.swos.service.InvitationService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Invitations. Creating, bulk-inviting, regenerating and revoking need an administrator; GET/POST /accept are public
 * (the invitation token is the credential).
 */
@PermissionCheckedInCode("Administration (AdminAccess.requireAdmin); /accept is public by design")
@RestController
@RequestMapping("/api/invitations")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class InvitationController {

    private final InvitationService service;
    private final AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration", "Employees"}, action = "view")
    @GetMapping
    public ResponseEntity<List<InvitationService.View>> list() {
        return ResponseEntity.ok(service.list());
    }

    @PostMapping
    public ResponseEntity<InvitationService.Created> create(@RequestBody InvitationService.Input body, HttpServletRequest req) {
        return ResponseEntity.ok(service.create(body, adminAccess.requireAdmin(req)));
    }

    /** Body: {"rows": [Input...], "dryRun": true|false}. All-or-nothing; per-row problems are returned. */
    @PostMapping("/bulk")
    public ResponseEntity<InvitationService.BulkResult> bulk(@RequestBody BulkRequest body, HttpServletRequest req) {
        return ResponseEntity.ok(service.bulk(body == null ? null : body.rows(), body != null && Boolean.TRUE.equals(body.dryRun()), adminAccess.requireAdmin(req)));
    }

    @PostMapping("/{id}/regenerate")
    public ResponseEntity<InvitationService.Created> regenerate(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(service.regenerate(id, adminAccess.requireAdmin(req)));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> revoke(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.revoke(id);
        return ResponseEntity.noContent().build();
    }

    /** Public: what the invitation is for. */
    @PermissionCheckedInCode("Public by design: the invitation token is the credential")
    @GetMapping("/accept")
    public ResponseEntity<Map<String, Object>> peek(@RequestParam String token) {
        return ResponseEntity.ok(service.peek(token));
    }

    /** Public: {"token", "password", "firstName"?, "lastName"?} → account created and signed in. */
    @PostMapping("/accept")
    public ResponseEntity<Map<String, Object>> accept(@RequestBody Map<String, String> body, HttpServletRequest req) {
        SessionService.Issued s = service.accept(body.get("token"), body.get("password"), body.get("firstName"), body.get("lastName"), req.getHeader("User-Agent"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", s.token());
        out.put("expiresAt", s.expiresAt());
        return ResponseEntity.ok(out);
    }

    public record BulkRequest(List<InvitationService.Input> rows, Boolean dryRun) {}
}
