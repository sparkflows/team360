package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.RiskService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** Open-risk counts per project, for the portfolio. */
@RestController
@RequestMapping("/api/risks/summary")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class RiskSummaryController {

    private final RiskService riskService;

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping
    public ResponseEntity<List<RiskService.ProjectRiskSummary>> summary() {
        return ResponseEntity.ok(riskService.summary());
    }
}
