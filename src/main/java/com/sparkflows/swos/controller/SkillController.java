package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.SkillService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Map;

/** Skills catalog, proficiency ratings and the matrix. Signed-in users only. */
@RestController
@RequestMapping("/api/skills")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class SkillController {

    private final SkillService skillService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.HoursAccess hours;

    @RequiresPermission(module = {"Skills Matrix", "Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<SkillService.SkillView>> catalog(HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(skillService.catalog());
    }

    /** Body: {"name": "Kafka", "category": "Data", "description": "...", "active": true}. */
    @RequiresPermission(module = {"Skills Matrix"}, action = "create")
    @PostMapping
    public ResponseEntity<SkillService.SkillView> create(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(skillService.create(body));
    }

    /** Only keys present are changed. */
    @RequiresPermission(module = {"Skills Matrix"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<SkillService.SkillView> update(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(skillService.update(id, body));
    }

    /** Also removes everyone's rating for it. */
    @RequiresPermission(module = {"Skills Matrix"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, HttpServletRequest req) {
        me(req);
        skillService.delete(id);
        return ResponseEntity.noContent().build();
    }

    /** Creates catalog skills for project tech tags not yet in the catalog. */
    @RequiresPermission(module = {"Skills Matrix"}, action = "create")
    @PostMapping("/import-project-tags")
    public ResponseEntity<List<SkillService.SkillView>> importTags(HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(skillService.importProjectTags());
    }

    @RequiresPermission(module = {"Skills Matrix"}, action = "view")
    @GetMapping("/matrix")
    public ResponseEntity<SkillService.Matrix> matrix(HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(skillService.matrix(hours.of(req)));
    }

    /** Body: {"userId": "...", "skillId": "...", "level": 1-5 | 0 to clear, "note": "optional"}. Returns the rating (empty when cleared). */
    @RequiresPermission(module = {"Skills Matrix"}, action = "edit")
    @PutMapping("/ratings")
    public ResponseEntity<SkillService.Rating> rate(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User by = me(req);
        Integer level = body.get("level") instanceof Number n ? n.intValue() : null;
        SkillService.Rating r = skillService.rate(body.get("userId") instanceof String u ? u : null, body.get("skillId") instanceof String s ? s : null,
                level, body.get("note") instanceof String n ? n : null, by);
        return r == null ? ResponseEntity.noContent().build() : ResponseEntity.ok(r);
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use skills"));
    }
}
