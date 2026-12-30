package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.AiProviderService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/** AI provider connections. API keys are write-only: responses carry only the last four characters. */
@PermissionCheckedInCode("Administration only: AdminAccess.requireAdmin")
@RestController
@RequestMapping("/api/ai/providers")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class AiProviderController {

    private final AiProviderService service;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.AdminAccess adminAccess;

    @RequiresPermission(module = {"Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<AiProviderService.Overview> overview(HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(service.overview());
    }

    /** Body: {"name", "model", "apiKey", "baseUrl" (optional), "enabled"}. */
    @PostMapping
    public ResponseEntity<AiProviderService.ProviderView> create(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(service.create(body, adminAccess.requireAdmin(req)));
    }

    /** Only keys present change; omit or blank "apiKey" to keep the stored key. */
    @PutMapping("/{id}")
    public ResponseEntity<AiProviderService.ProviderView> update(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.update(id, body));
    }

    @PostMapping("/{id}/default")
    public ResponseEntity<AiProviderService.ProviderView> makeDefault(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.makeDefault(id));
    }

    /** Checks key + model via the Models API (no tokens used). "environment" tests the ANTHROPIC_API_KEY fallback. */
    @PostMapping("/{id}/test")
    public ResponseEntity<AiProviderService.ProviderView> test(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        return ResponseEntity.ok(service.test(id));
    }

    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, HttpServletRequest req) {
        adminAccess.requireAdmin(req);
        service.delete(id);
        return ResponseEntity.noContent().build();
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to manage AI providers"));
    }
}
