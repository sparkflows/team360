package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.TimesheetService;
import com.sparkflows.swos.service.WorkItemCollabService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.List;
import java.util.Map;

/** Weekly timesheets. Every endpoint needs the Authorization header (who is submitting / approving). */
@RestController
@RequestMapping("/api/timesheets")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class TimesheetController {

    private final com.sparkflows.swos.security.ApprovalAccess approvals;

    private final com.sparkflows.swos.security.TimesheetAccess access;
    private final TimesheetService timesheetService;
    private final WorkItemCollabService collabService;
    private final CurrentUserResolver currentUser;

    /** My week containing ?date= (default today). */
    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/me/week")
    public ResponseEntity<TimesheetService.WeekView> myWeek(@RequestParam(required = false) String date, HttpServletRequest req) {
        User me = me(req);
        return ResponseEntity.ok(timesheetService.myWeek(me, date == null ? null : date(date)));
    }

    /** Body: {"workItemId": "WI-1", "activityId": "…", "date": "2026-11-18", "hours": 3.5}. Sets my total for that item and day (0 clears). */
    @RequiresPermission(module = {"Timesheets"}, action = "edit")
    @PutMapping("/me/cell")
    public ResponseEntity<WorkItem> setCell(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        Object id = body.get("workItemId");
        if (!(id instanceof String s) || s.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "workItemId is required");
        Double hours = body.get("hours") instanceof Number n ? n.doubleValue() : null;
        return ResponseEntity.ok(collabService.setDayHours(s, str(body, "activityId"), body.get("date") instanceof String d ? date(d) : null, hours, me));
    }

    /** Body: {"weekStart": "2026-11-16", "fromWorkItemId": "…", "fromActivityId": "…", "toWorkItemId": "…", "toActivityId": "…"}. Moves my week's time on one item and activity to another. */
    @RequiresPermission(module = {"Timesheets"}, action = "edit")
    @PostMapping("/me/row/move")
    public ResponseEntity<WorkItem> moveRow(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        Object from = body.get("fromWorkItemId");
        if (!(from instanceof String f) || f.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "fromWorkItemId is required");
        return ResponseEntity.ok(collabService.moveWeekRow(f, str(body, "fromActivityId"), str(body, "toWorkItemId"), str(body, "toActivityId"), weekStart(body), me));
    }

    /** Body: {"weekStart": "2026-11-16", "workItemId": "…", "activityId": "…"}. Deletes my week's time on that item and activity. */
    @RequiresPermission(module = {"Timesheets"}, action = "edit")
    @PostMapping("/me/row/clear")
    public ResponseEntity<WorkItem> clearRow(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        Object id = body.get("workItemId");
        if (!(id instanceof String s) || s.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "workItemId is required");
        return ResponseEntity.ok(collabService.clearWeekRow(s, str(body, "activityId"), weekStart(body), me));
    }

    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/me/history")
    public ResponseEntity<List<TimesheetService.WeekSummary>> history(HttpServletRequest req) {
        return ResponseEntity.ok(timesheetService.history(me(req)));
    }

    /** Body: {"weekStart": "2026-11-16", "note": "optional", "attested": true}. */
    @RequiresPermission(module = {"Timesheets"}, action = "edit")
    @PostMapping("/me/submit")
    public ResponseEntity<TimesheetService.WeekView> submit(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        return ResponseEntity.ok(timesheetService.submit(me, weekStart(body), body.get("note") instanceof String n ? n : null,
                Boolean.TRUE.equals(body.get("attested"))));
    }

    /** Body: {"weekStart": "2026-11-16"}. */
    @RequiresPermission(module = {"Timesheets"}, action = "edit")
    @PostMapping("/me/recall")
    public ResponseEntity<TimesheetService.WeekView> recall(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        return ResponseEntity.ok(timesheetService.recall(me, weekStart(body)));
    }

    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/inbox")
    public ResponseEntity<TimesheetService.Inbox> inbox(HttpServletRequest req) {
        return ResponseEntity.ok(timesheetService.inbox(me(req), access.visibleTo(req), approvals.approves(req)));
    }

    /** ?week= any day of the week (default this week); optional ?department= &team=. */
    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/team")
    public ResponseEntity<TimesheetService.TeamWeek> team(@RequestParam(required = false) String week,
                                                          @RequestParam(required = false) String department,
                                                          @RequestParam(required = false) String team, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(timesheetService.team(week == null ? null : date(week), department, team, access.visibleTo(req)));
    }

    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/exceptions")
    public ResponseEntity<List<TimesheetService.Finding>> exceptions(@RequestParam(required = false) String week, HttpServletRequest req) {
        me(req);
        return ResponseEntity.ok(timesheetService.exceptions(week == null ? null : date(week), access.visibleTo(req)));
    }

    @RequiresPermission(module = {"Timesheets"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<TimesheetService.WeekView> get(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(week(id, me(req), req));
    }

    /** Body: {"note": "optional"}. */
    @PermissionCheckedInCode("The person's manager or an administrator: ApprovalAccess.requireApprove")
    @PostMapping("/{id}/approve")
    public ResponseEntity<TimesheetService.WeekView> approve(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        User me = approvals.requireApprove(req, timesheetService.ownerOf(id));
        timesheetService.approve(id, me, note(body));
        return ResponseEntity.ok(week(id, me, req));
    }

    /** Body: {"note": "what to fix"} (required). */
    @PermissionCheckedInCode("The person's manager or an administrator: ApprovalAccess.requireApprove")
    @PostMapping("/{id}/reject")
    public ResponseEntity<TimesheetService.WeekView> reject(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        User me = approvals.requireApprove(req, timesheetService.ownerOf(id));
        timesheetService.reject(id, me, note(body));
        return ResponseEntity.ok(week(id, me, req));
    }

    /** Approved → Draft. Body: {"note": "why"} (required). */
    @PermissionCheckedInCode("The person's manager or an administrator: ApprovalAccess.requireApprove")
    @PostMapping("/{id}/reopen")
    public ResponseEntity<TimesheetService.WeekView> reopen(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        User me = approvals.requireApprove(req, timesheetService.ownerOf(id));
        timesheetService.reopen(id, me, note(body));
        return ResponseEntity.ok(week(id, me, req));
    }

    /** The type of someone's leave is for them and for whoever may approve it. */
    private TimesheetService.WeekView week(String id, User me, HttpServletRequest req) {
        java.util.function.Predicate<User> approves = approvals.approves(req);
        return timesheetService.byId(id, access.visibleTo(req), owner -> approves.test(owner) || me.getId().equals(owner.getId()));
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to use timesheets"));
    }

    private static String note(Map<String, Object> body) {
        return body != null && body.get("note") instanceof String n ? n : null;
    }

    private static LocalDate weekStart(Map<String, Object> body) {
        return body.get("weekStart") instanceof String s ? date(s) : null;
    }

    private static LocalDate date(String s) {
        try {
            return LocalDate.parse(s);
        } catch (DateTimeParseException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Dates must be YYYY-MM-DD");
        }
    }

    private static String str(Map<String, Object> body, String key) { return body.get(key) instanceof String s ? s : null; }
}
