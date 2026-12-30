package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.WorkTimerService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;

/** My work timer (one per person). Every endpoint acts on the signed-in user's own timer. */
@RestController
@RequestMapping("/api/timer")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class WorkTimerController {

    private final WorkTimerService timerService;
    private final CurrentUserResolver currentUser;

    /** My timer, or 204 when none is running. */
    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping
    public ResponseEntity<WorkTimerService.TimerView> current(HttpServletRequest req) {
        return timerService.current(me(req)).map(ResponseEntity::ok).orElseGet(() -> ResponseEntity.noContent().build());
    }

    /** Body: {"workItemId": "WI-12", "note": "optional", "activityId": "needed when the project uses activities"}. 409 if I already have one. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PostMapping("/start")
    public ResponseEntity<WorkTimerService.TimerView> start(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(timerService.start(me(req), str(body, "workItemId"), str(body, "note"), str(body, "activityId")));
    }

    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PostMapping("/pause")
    public ResponseEntity<WorkTimerService.TimerView> pause(HttpServletRequest req) {
        return ResponseEntity.ok(timerService.pause(me(req)));
    }

    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PostMapping("/resume")
    public ResponseEntity<WorkTimerService.TimerView> resume(HttpServletRequest req) {
        return ResponseEntity.ok(timerService.resume(me(req)));
    }

    /** Body: {"note": "…", "activityId": "optional"}. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PutMapping("/note")
    public ResponseEntity<WorkTimerService.TimerView> note(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(timerService.setNote(me(req), str(body, "note"), str(body, "activityId")));
    }

    /** Body (optional): {"note": "…", "activityId": "…"}. Logs the time on the day the timer started and removes the timer. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PostMapping("/stop")
    public ResponseEntity<WorkTimerService.StopResult> stop(@RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(timerService.stop(me(req), body == null ? null : str(body, "note"), body == null ? null : str(body, "activityId")));
    }

    /** Throws the timer away without logging anything. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @DeleteMapping
    public ResponseEntity<Void> discard(HttpServletRequest req) {
        timerService.discard(me(req));
        return ResponseEntity.noContent().build();
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use the timer"));
    }

    private static String str(Map<String, Object> body, String key) {
        return body.get(key) instanceof String s ? s : null;
    }
}
