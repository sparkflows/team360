package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.LeaveService;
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

/** Personal leave. Signed-in users only. */
@RestController
@RequestMapping("/api/leave")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class LeaveController {

    private final LeaveService leaveService;
    private final CurrentUserResolver currentUser;
    private final com.sparkflows.swos.security.ApprovalAccess approvals;
    private final com.sparkflows.swos.security.ModuleAccess moduleAccess;
    private static final String LEAVE = com.sparkflows.swos.security.RolePermissions.LEAVE;

    @RequiresPermission(module = {"Leave", "Calendars", "Timesheets"}, action = "view")
    @GetMapping
    public ResponseEntity<List<LeaveService.LeaveView>> list(@RequestParam String from, @RequestParam String to,
                                                             @RequestParam(required = false) String userId, HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.list(parse(from, "from"), parse(to, "to"), userId, me(req), approvals.approves(req)));
    }

    /** Every pending request (canDecide marks the ones the caller may decide: their reports', or anyone's for administrators). */
    @RequiresPermission(module = {"Leave", "Calendars", "Timesheets"}, action = "view")
    @GetMapping("/pending")
    public ResponseEntity<List<LeaveService.LeaveView>> pending(HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.pending(me(req), approvals.approves(req)));
    }

    /** Body: {"note": "optional"}. 403 for your own leave, 409 when not pending. */
    @PermissionCheckedInCode("The person's manager or an administrator: ApprovalAccess.requireApprove")
    @PostMapping("/{id}/approve")
    public ResponseEntity<LeaveService.LeaveView> approve(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.approve(id, note(body), approvals.requireApprove(req, leaveService.ownerOf(id))));
    }

    /** Body: {"note": "reason (required)"}. */
    @PermissionCheckedInCode("The person's manager or an administrator: ApprovalAccess.requireApprove")
    @PostMapping("/{id}/reject")
    public ResponseEntity<LeaveService.LeaveView> reject(@PathVariable String id, @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.reject(id, note(body), approvals.requireApprove(req, leaveService.ownerOf(id))));
    }

    private static String note(Map<String, Object> body) { return body != null && body.get("note") instanceof String s ? s : null; }

    @RequiresPermission(module = {"Leave", "Calendars", "Timesheets", "Work Items"}, action = "view")
    @GetMapping("/people")
    public ResponseEntity<LeaveService.People> people(HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.people(me(req)));
    }

    /** Body: {"userId": "... (default: me)", "startDate": "2026-12-01", "endDate": "2026-12-05", "type": "vacation", "note": ""}. */
    @RequiresPermission(module = {"Leave"}, action = "create")
    @PostMapping
    public ResponseEntity<LeaveService.LeaveView> create(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(leaveService.create(body, me(req), approvals.approves(req)));
    }

    /** Only keys present are changed. Someone else's leave can only be changed by their manager or an administrator. */
    @RequiresPermission(module = {"Leave"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<LeaveService.LeaveView> update(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        User me = me(req);
        String owner = leaveService.ownerOf(id), to = body != null && body.get("userId") instanceof String s && !s.isBlank() ? s : owner;
        for (String person : List.of(owner, to)) if (!me.getId().equals(person) && !approvals.canApprove(req, person))
            throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can only change your own leave, or that of people who report to you.");
        return ResponseEntity.ok(leaveService.update(id, body, me, approvals.approves(req)));
    }

    @PermissionCheckedInCode("Own leave: Leave edit; someone else's: Leave delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id, HttpServletRequest req) {
        User me = me(req);
        moduleAccess.require(req, me.getId().equals(leaveService.ownerOf(id)) ? "edit" : "delete", LEAVE);
        leaveService.delete(id, me);
        return ResponseEntity.noContent().build();
    }

    private static LocalDate parse(String s, String field) {
        try { return LocalDate.parse(s); }
        catch (DateTimeParseException e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, field + " must be YYYY-MM-DD"); }
    }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to manage leave"));
    }
}
