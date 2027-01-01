package com.sparkflows.swos.controller;

import com.sparkflows.swos.entity.RequirementComment;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.RequirementCommentService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/** Comments on a requirement. Anyone who can view requirements can comment; {id} accepts the UUID or code. */
@RestController
@RequestMapping("/api/requirements/{id}/comments")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class RequirementCommentController {

    private final RequirementCommentService service;
    private final CurrentUserResolver currentUser;

    /** Oldest first. */
    @RequiresPermission(module = {"Requirements"}, action = "view")
    @GetMapping
    public ResponseEntity<List<RequirementComment>> list(@PathVariable String id) {
        return ResponseEntity.ok(service.list(id));
    }

    /** Body: {"body": "text"}. The author is the caller. */
    @RequiresPermission(module = {"Requirements"}, action = "view")
    @PostMapping
    public ResponseEntity<RequirementComment> add(@PathVariable String id, @RequestBody Map<String, String> body, HttpServletRequest req) {
        return ResponseEntity.ok(service.add(id, body.get("body"), List.of(), me(req)));
    }

    /** The same with files: multipart/form-data with "body" and "files". */
    @RequiresPermission(module = {"Requirements"}, action = "view")
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<RequirementComment> addWithFiles(@PathVariable String id, @RequestParam(required = false) String body,
                                                           @RequestParam(value = "files", required = false) List<MultipartFile> files, HttpServletRequest req) {
        return ResponseEntity.ok(service.add(id, body, files, me(req)));
    }

    @RequiresPermission(module = {"Requirements"}, action = "view")
    @DeleteMapping("/{commentId}")
    public ResponseEntity<Void> delete(@PathVariable String id, @PathVariable String commentId, HttpServletRequest req) {
        service.delete(id, commentId, me(req));
        return ResponseEntity.noContent().build();
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to comment"));
    }
}
