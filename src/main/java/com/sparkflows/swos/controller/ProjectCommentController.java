package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.ProjectCommentService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

/** All comments on a project's requirements and work items, newest first. {projectId} accepts the UUID or code. */
@RestController
@RequestMapping("/api/projects/{projectId}/comments")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class ProjectCommentController {

    private final ProjectCommentService service;

    @RequiresPermission(module = {"Projects"}, action = "view")
    @GetMapping
    public ResponseEntity<List<ProjectCommentService.Entry>> list(@PathVariable String projectId) {
        return ResponseEntity.ok(service.list(projectId));
    }
}
