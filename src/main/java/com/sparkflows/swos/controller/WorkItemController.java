package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemComment;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.ProjectActivityService;
import com.sparkflows.swos.service.WorkItemCollabService;
import com.sparkflows.swos.service.WorkItemDependencyService;
import com.sparkflows.swos.service.WorkItemEstimationService;
import jakarta.servlet.http.HttpServletRequest;
import java.time.LocalDate;
import com.sparkflows.swos.service.WorkItemService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;
import java.util.Map;

@RestController
@RequestMapping("/api/work-items")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class WorkItemController {

    private final WorkItemService workItemService;
    private final WorkItemCollabService collabService;
    private final ProjectActivityService activityService;
    private final CurrentUserResolver currentUser;
    private final WorkItemDependencyService dependencyService;
    private final WorkItemEstimationService estimationService;
    private final com.sparkflows.swos.service.WorkItemMemberService memberService;
    private final com.sparkflows.swos.security.ModuleAccess moduleAccess;
    private final com.sparkflows.swos.repository.WorkItemMemberRepository memberRepository;
    private final com.sparkflows.swos.security.HoursAccess hours;
    private final com.sparkflows.swos.security.AssignAccess assigning;

    /** Newest first. Narrow with ?projectId= or ?requirementId= (UUID or code). */
    @RequiresPermission(module = {"Work Items", "Projects", "Requirements", "Calendars", "Timesheets", "Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<WorkItem>> list(@RequestParam(required = false) String projectId,
                                               @RequestParam(required = false) String requirementId) {
        return ResponseEntity.ok(workItemService.findAll(projectId, requirementId));
    }

    /** Body: {"items": [ {work item}, ... ]}. All-or-nothing; errors name the row. */
    @RequiresPermission(module = {"Work Items"}, action = "create")
    @PostMapping("/batch")
    public ResponseEntity<List<WorkItem>> createBatch(@RequestBody Map<String, List<WorkItem>> body) {
        return ResponseEntity.ok(workItemService.createBatch(body.get("items")));
    }

    /**
     * Body: {"ids": ["WI-1", ...], "changes": {"assigneeId": "user-id" | null, "status": "...", "priority": "P1", "dueDate": "2026-12-01" | null}}.
     * Only keys present in "changes" are applied. All-or-nothing.
     */
    @SuppressWarnings("unchecked")
    @PermissionCheckedInCode("Assign for assignee changes (within the caller's team: AssignAccess), Edit for any other change")
    @PostMapping("/bulk")
    public ResponseEntity<Map<String, Object>> bulk(@RequestBody Map<String, Object> body, HttpServletRequest req) {
        Object ids = body.get("ids"), changes = body.get("changes");
        if (changes instanceof Map<?, ?> c) {
            if (c.containsKey("assigneeId")) moduleAccess.require(req, "assign", "Work Items");
            if (c.keySet().stream().anyMatch(k -> !"assigneeId".equals(k))) moduleAccess.require(req, "edit", "Work Items");
            if (c.containsKey("assigneeId") && ids instanceof List<?> l && l.size() <= WorkItemService.MAX_BULK) {
                assigning.requireReassign(req, l.stream().map(id -> workItemService.findById(String.valueOf(id))).toList(),
                        c.get("assigneeId") instanceof String to ? to : null);
            }
        }
        return ResponseEntity.ok(workItemService.bulkUpdate(
                ids instanceof List<?> l ? l.stream().map(String::valueOf).toList() : null,
                changes instanceof Map<?, ?> m ? (Map<String, Object>) m : null));
    }

    // ---------- planning poker ----------

    /** Vote counts / reveal state for every item with a round (for queues). */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/estimation/summary")
    public ResponseEntity<List<WorkItemEstimationService.Summary>> estimationSummary() {
        return ResponseEntity.ok(estimationService.summaries());
    }

    /** The caller's view of the round: others' hours are hidden until revealed. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}/estimation")
    public ResponseEntity<WorkItemEstimationService.RoundView> estimation(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.view(id, currentUser.resolve(req)));
    }

    /** Body: {"hours": 8}. One vote per person; changing it replaces it. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @PutMapping("/{id}/estimation/vote")
    public ResponseEntity<WorkItemEstimationService.RoundView> vote(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.vote(id, body.get("hours") instanceof Number n ? n.doubleValue() : null, currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items"}, action = "view")
    @DeleteMapping("/{id}/estimation/vote")
    public ResponseEntity<WorkItemEstimationService.RoundView> retract(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.retract(id, currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PostMapping("/{id}/estimation/reveal")
    public ResponseEntity<WorkItemEstimationService.RoundView> reveal(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.reveal(id, currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PostMapping("/{id}/estimation/reset")
    public ResponseEntity<WorkItemEstimationService.RoundView> resetRound(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.reset(id, currentUser.resolve(req)));
    }

    /** Body: {"hours": 12}. Requires revealed votes; sets the item's estimate. */
    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PostMapping("/{id}/estimation/accept")
    public ResponseEntity<WorkItemEstimationService.RoundView> accept(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        return ResponseEntity.ok(estimationService.accept(id, body.get("hours") instanceof Number n ? n.doubleValue() : null, currentUser.resolve(req)));
    }

    /** All blocking links (or those touching a project's items), each with both ends summarised. */
    @RequiresPermission(module = {"Work Items", "Projects", "Requirements"}, action = "view")
    @GetMapping("/dependencies")
    public ResponseEntity<List<WorkItemDependencyService.Edge>> dependencies(@RequestParam(required = false) String projectId) {
        return ResponseEntity.ok(dependencyService.list(projectId));
    }

    /** Body: {"blockerId": "WI-1", "blockedId": "WI-2"} (UUIDs or codes). */
    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PostMapping("/dependencies")
    public ResponseEntity<WorkItemDependencyService.Edge> addDependency(@RequestBody Map<String, String> body, HttpServletRequest req) {
        return ResponseEntity.ok(dependencyService.add(body.get("blockerId"), body.get("blockedId"), currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @DeleteMapping("/dependencies/{dependencyId}")
    public ResponseEntity<Void> removeDependency(@PathVariable String dependencyId) {
        dependencyService.remove(dependencyId);
        return ResponseEntity.ok().build();
    }

    /** {"blockedBy": [...], "blocks": [...]} for one item. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}/dependencies")
    public ResponseEntity<Map<String, List<WorkItemDependencyService.Edge>>> itemDependencies(@PathVariable String id) {
        return ResponseEntity.ok(dependencyService.forItem(id));
    }

    /** Allowed values for the form: types (built-in + admin-configured) and statuses. */
    @RequiresPermission(module = {"Work Items", "Projects", "Requirements"}, action = "view")
    @GetMapping("/options")
    public ResponseEntity<Map<String, Object>> options() {
        return ResponseEntity.ok(Map.of("types", workItemService.types(), "statuses", WorkItemService.STATUSES));
    }

    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<WorkItem> get(@PathVariable String id) {
        return ResponseEntity.ok(workItemService.findById(id));
    }

    @RequiresPermission(module = {"Work Items"}, action = "create")
    @PostMapping
    public ResponseEntity<WorkItem> create(@RequestBody WorkItem item) {
        return ResponseEntity.ok(workItemService.create(item));
    }

    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<WorkItem> update(@PathVariable String id, @RequestBody WorkItem item, HttpServletRequest req) {
        assigning.requireReassign(req, List.of(workItemService.findById(id)), item.getAssigneeId());
        // Someone who sees only their own hours sends those back; the item keeps its real total.
        if (!hours.seesAll(req)) item.setLoggedHours(workItemService.findById(id).getLoggedHours());
        return ResponseEntity.ok(workItemService.update(id, item));
    }

    /** Body: {"status": "In Progress"} */
    @PermissionCheckedInCode("Work Items edit, or My Work edit on an item you're assigned to or working on")
    @PatchMapping("/{id}/status")
    public ResponseEntity<WorkItem> changeStatus(@PathVariable String id, @RequestBody Map<String, String> body, HttpServletRequest req) {
        if (!moduleAccess.can(req, "edit", "Work Items")) {
            com.sparkflows.swos.entity.User me = currentUser.resolve(req).orElse(null);
            WorkItem w = workItemService.findById(id);
            boolean mine = me != null && (me.getId().equals(w.getAssigneeId()) || memberRepository.findByWorkItemIdAndUserId(w.getId(), me.getId()).isPresent());
            if (mine) moduleAccess.require(req, "edit", "My Work");
            else moduleAccess.require(req, "edit", "Work Items");
        }
        return ResponseEntity.ok(workItemService.changeStatus(id, body.get("status")));
    }

    // ---------- history, comments, time ----------

    /** This item's history, newest first. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}/activity")
    public ResponseEntity<List<ProjectActivity>> activity(@PathVariable String id, @RequestParam(required = false) Integer limit) {
        return ResponseEntity.ok(activityService.forSubject(workItemService.findById(id).getId(), limit));
    }

    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @GetMapping("/{id}/comments")
    public ResponseEntity<List<WorkItemComment>> comments(@PathVariable String id) {
        return ResponseEntity.ok(collabService.comments(id));
    }

    /** Body: {"body": "text"}. Author comes from the caller's token. */
    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @PostMapping("/{id}/comments")
    public ResponseEntity<WorkItemComment> addComment(@PathVariable String id, @RequestBody Map<String, String> body, HttpServletRequest req) {
        return ResponseEntity.ok(collabService.addComment(id, body.get("body"), List.of(), currentUser.resolve(req)));
    }

    /** The same with files: multipart/form-data with "body" and "files". Commenting is enough; no edit permission needed. */
    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @PostMapping(value = "/{id}/comments", consumes = org.springframework.http.MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<WorkItemComment> addCommentWithFiles(@PathVariable String id, @RequestParam(required = false) String body,
            @RequestParam(value = "files", required = false) List<org.springframework.web.multipart.MultipartFile> files, HttpServletRequest req) {
        return ResponseEntity.ok(collabService.addComment(id, body, files, currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @DeleteMapping("/{id}/comments/{commentId}")
    public ResponseEntity<Void> deleteComment(@PathVariable String id, @PathVariable String commentId, HttpServletRequest req) {
        collabService.deleteComment(id, commentId, currentUser.resolve(req));
        return ResponseEntity.ok().build();
    }

    /** Who has been added to which item, across all items: [{workItemId, userId, name}]. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/members")
    public ResponseEntity<List<com.sparkflows.swos.service.WorkItemMemberService.Membership>> allMembers() {
        return ResponseEntity.ok(memberService.all());
    }

    /** Who is working on it: assignee, members, and anyone else who logged time, with their hours. */
    @RequiresPermission(module = {"Work Items"}, action = "view")
    @GetMapping("/{id}/members")
    public ResponseEntity<com.sparkflows.swos.service.WorkItemMemberService.Team> members(@PathVariable String id, HttpServletRequest req) {
        return ResponseEntity.ok(memberService.team(id, currentUser.resolve(req)).withHours(hours.of(req)));
    }

    /** Body (optional): {"userId": "…"}; without one the caller joins. */
    @PermissionCheckedInCode("Joining yourself: My Work or Work Items edit; adding someone else: Work Items assign")
    @PostMapping("/{id}/members")
    public ResponseEntity<com.sparkflows.swos.service.WorkItemMemberService.Team> addMember(@PathVariable String id,
            @RequestBody(required = false) Map<String, Object> body, HttpServletRequest req) {
        com.sparkflows.swos.entity.User me = currentUser.resolve(req).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Sign in first"));
        String userId = body != null && body.get("userId") instanceof String s && !s.isBlank() ? s : null;
        requireTeamChange(req, userId == null || userId.equals(me.getId()));
        return ResponseEntity.ok(memberService.add(id, userId, me).withHours(hours.of(req)));
    }

    @PermissionCheckedInCode("Leaving yourself: My Work or Work Items edit; removing someone else: Work Items assign")
    @DeleteMapping("/{id}/members/{userId}")
    public ResponseEntity<com.sparkflows.swos.service.WorkItemMemberService.Team> removeMember(@PathVariable String id, @PathVariable String userId, HttpServletRequest req) {
        com.sparkflows.swos.entity.User me = currentUser.resolve(req).orElseThrow(() -> new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.UNAUTHORIZED, "Sign in first"));
        requireTeamChange(req, userId.equals(me.getId()));
        return ResponseEntity.ok(memberService.remove(id, userId, me).withHours(hours.of(req)));
    }

    /** Joining/leaving yourself is your own work (My Work or Work Items edit); adding or removing others is assigning. */
    private void requireTeamChange(HttpServletRequest req, boolean self) {
        if (self) moduleAccess.require(req, "edit", "My Work", "Work Items");
        else moduleAccess.require(req, "assign", "Work Items");
    }

    /** Everyone's entries, or only the caller's (HoursAccess). */
    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @GetMapping("/{id}/time-entries")
    public ResponseEntity<List<WorkItemTimeEntry>> timeEntries(@PathVariable String id, HttpServletRequest req) {
        var view = hours.of(req);
        return ResponseEntity.ok(collabService.timeEntries(id).stream().filter(e -> view.shows(e.getUserId())).toList());
    }

    /** Body: {"date": "2026-11-20", "hours": 2.5, "note": "optional", "activityId": "needed when the project uses activities"}. Returns the updated work item. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "create")
    @PostMapping("/{id}/time-entries")
    public ResponseEntity<WorkItem> logTime(@PathVariable String id, @RequestBody Map<String, Object> body, HttpServletRequest req) {
        LocalDate date;
        try {
            date = body.get("date") instanceof String s ? LocalDate.parse(s) : null;
        } catch (Exception e) {
            date = null;
        }
        Double hours = body.get("hours") instanceof Number n ? n.doubleValue() : null;
        return ResponseEntity.ok(collabService.logTime(id, date, hours, body.get("note") instanceof String n ? n : null,
                body.get("activityId") instanceof String a ? a : null, currentUser.resolve(req)));
    }

    /**
     * Body: {"hours": 2.5, "note": "optional", "activityId": "optional, kept when absent"}. The date and work item can't be changed.
     * Returns the updated work item.
     */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "edit")
    @PutMapping("/{id}/time-entries/{entryId}")
    public ResponseEntity<WorkItem> updateTimeEntry(@PathVariable String id, @PathVariable String entryId,
                                                    @RequestBody Map<String, Object> body, HttpServletRequest req) {
        if (body.containsKey("date") || body.containsKey("workItemId")) {
            throw new org.springframework.web.server.ResponseStatusException(org.springframework.http.HttpStatus.BAD_REQUEST, "Only the hours, note and activity of a time entry can be changed");
        }
        Double hours = body.get("hours") instanceof Number n ? n.doubleValue() : null;
        return ResponseEntity.ok(collabService.updateTimeEntry(id, entryId, hours,
                body.get("note") instanceof String n ? n : null, body.get("activityId") instanceof String a ? a : null, currentUser.resolve(req)));
    }

    /** Returns the updated work item. */
    @RequiresPermission(module = {"Timesheets", "My Work"}, action = "edit")
    @DeleteMapping("/{id}/time-entries/{entryId}")
    public ResponseEntity<WorkItem> deleteTimeEntry(@PathVariable String id, @PathVariable String entryId, HttpServletRequest req) {
        return ResponseEntity.ok(collabService.deleteTimeEntry(id, entryId, currentUser.resolve(req)));
    }

    @RequiresPermission(module = {"Work Items"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> delete(@PathVariable String id) {
        workItemService.delete(id);
        return ResponseEntity.ok().build();
    }
}
