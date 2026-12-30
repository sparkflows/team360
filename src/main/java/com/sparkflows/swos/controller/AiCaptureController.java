package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.AiCaptureService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.Map;

@RestController
@RequestMapping("/api/requirements/ai-capture")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class AiCaptureController {

    private final AiCaptureService aiCaptureService;

    /** {"configured": bool, "model": "..."} so the page can say whether extraction is available. */
    @RequiresPermission(module = {"AI Capture", "Requirements"}, action = "view")
    @GetMapping("/status")
    public ResponseEntity<Map<String, Object>> status() {
        return ResponseEntity.ok(aiCaptureService.status());
    }

    /** Body: {"text": "...notes...", "projectId": "id or code"}. Returns draft requirements; saves nothing. */
    @RequiresPermission(module = {"Requirements"}, action = "create")
    @PostMapping("/extract")
    public ResponseEntity<Map<String, Object>> extract(@RequestBody Map<String, String> body) {
        return ResponseEntity.ok(aiCaptureService.extract(body.get("text"), body.get("projectId")));
    }
}
