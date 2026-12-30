package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.LeadAccess;
import com.sparkflows.swos.service.TestCaseImportService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/requirements/case-import")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class TestCaseImportController {

    private final TestCaseImportService service;
    private final LeadAccess leadAccess;
    private final com.sparkflows.swos.security.ModuleAccess moduleAccess;

    private static final String WHAT = "import test cases";

    /** Team leads and administrators only (see LeadAccess). Body: {"text", "projectId", "fileName"?}. Returns proposed requirements with work items; saves nothing. */
    @RequiresPermission(module = {"Requirements"}, action = "create")
    @PostMapping("/plan")
    public ResponseEntity<Map<String, Object>> plan(@RequestBody Map<String, String> body, HttpServletRequest req) {
        leadAccess.requireLead(req, WHAT);   // checked before the (paid) AI call
        return ResponseEntity.ok(service.plan(body.get("text"), body.get("projectId"), body.get("fileName")));
    }

    public record CreateBody(String projectId, String status, List<TestCaseImportService.ImportRow> rows) {}

    /** Creates the reviewed requirements and their work items, all-or-nothing. */
    @RequiresPermission(module = {"Requirements"}, action = "create")
    @PostMapping
    public ResponseEntity<List<TestCaseImportService.Created>> create(@RequestBody CreateBody body, HttpServletRequest req) {
        leadAccess.requireLead(req, WHAT);
        moduleAccess.require(req, "create", "Work Items");   // creates work items as well as requirements
        return ResponseEntity.ok(service.create(body.projectId(), body.status(), body.rows()));
    }
}
