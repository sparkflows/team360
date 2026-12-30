package com.sparkflows.swos.controller;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.security.*;
import com.sparkflows.swos.service.CompanySummaryService;
import com.sparkflows.swos.service.CompanyTrackerService;
import com.sparkflows.swos.service.MailSettings;
import com.sparkflows.swos.service.RecurringJobService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.mail.MailException;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** The company tracker: overview, weekly plan, project board, regular jobs and the import from Excel. */
@RestController
@RequestMapping("/api/company")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class CompanyTrackerController {

    private static final String TRACKER = RolePermissions.COMPANY_TRACKER;

    private final CompanyTrackerService service;
    private final RecurringJobService jobs;
    private final CompanySummaryService summary;
    private final MailSettings mail;
    private final ModuleAccess access;
    private final CurrentUserResolver currentUser;

    @RequiresPermission(module = TRACKER, action = "view")
    @GetMapping("/overview")
    public CompanyTrackerService.Overview overview(HttpServletRequest req) { return service.overview(me(req)); }

    /** Emails the weekly summary to the caller now. */
    @RequiresPermission(module = TRACKER, action = "view")
    @PostMapping("/summary-email")
    public Map<String, String> emailSummary(HttpServletRequest req) {
        User me = me(req);
        if (!mail.enabled()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Email isn't set up on the server yet");
        if (!MailSettings.isAddress(me.getEmail())) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Your login isn't an email address, so there's nowhere to send it");
        try {
            summary.send(me);
        } catch (MailException e) {
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The mail server didn't accept it. Try again later.");
        }
        return Map.of("to", me.getEmail().strip());
    }

    @RequiresPermission(module = TRACKER, action = "view")
    @GetMapping("/people")
    public List<CompanyTrackerService.Person> people() { return service.people(); }

    // ---------- areas ----------

    public record AreaBody(String name, String ownerId) {}

    @RequiresPermission(module = TRACKER, action = "view")
    @GetMapping("/areas")
    public List<PlanArea> areas() { return service.areas(); }

    @RequiresPermission(module = TRACKER, action = "create")
    @PostMapping("/areas")
    public PlanArea addArea(@RequestBody AreaBody b) { return service.saveArea(null, b.name(), b.ownerId()); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @PutMapping("/areas/{id}")
    public PlanArea changeArea(@PathVariable String id, @RequestBody AreaBody b) { return service.saveArea(id, b.name(), b.ownerId()); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @DeleteMapping("/areas/{id}")
    public void deleteArea(@PathVariable String id) { service.deleteArea(id); }

    // ---------- weekly plan ----------

    public record PlaceBody(String areaId, LocalDate week) {}

    @RequiresPermission(module = TRACKER, action = "view")
    @GetMapping("/plan")
    public CompanyTrackerService.Plan plan(@RequestParam(required = false) LocalDate week) { return service.plan(week); }

    @RequiresPermission(module = TRACKER, action = "create")
    @PostMapping("/plan")
    public CompanyTrackerService.Item add(@RequestBody CompanyTrackerService.NewItem b) { return service.add(b); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @PutMapping("/plan/{itemId}")
    public CompanyTrackerService.Item put(@PathVariable String itemId, @RequestBody PlaceBody b) { return service.put(itemId, b.areaId(), b.week()); }

    /** Takes it out of the plan; the work item stays. */
    @RequiresPermission(module = TRACKER, action = "edit")
    @DeleteMapping("/plan/{itemId}")
    public void takeOut(@PathVariable String itemId) { service.takeOut(itemId); }

    // ---------- projects ----------

    @RequiresPermission(module = TRACKER, action = "view")
    @GetMapping("/projects")
    public List<CompanyTrackerService.ProjectRow> projects(@RequestParam(defaultValue = "false") boolean closed) { return service.projects(closed); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @PutMapping("/projects/{id}")
    public CompanyTrackerService.ProjectRow track(@PathVariable String id, @RequestBody ProjectTracking b, HttpServletRequest req) { return service.track(id, b, me(req)); }

    // ---------- regular jobs ----------

    /** Everyone's for the tracker; only the caller's own from My Work. */
    @RequiresPermission(module = {TRACKER, "My Work"}, action = "view")
    @GetMapping("/jobs")
    public List<RecurringJobService.View> jobs(@RequestParam(defaultValue = "false") boolean mine, HttpServletRequest req) {
        return jobs.list(me(req), mine || !access.can(req, "view", TRACKER));
    }

    @RequiresPermission(module = TRACKER, action = "create")
    @PostMapping("/jobs")
    public RecurringJob addJob(@RequestBody RecurringJob b) { return jobs.save(null, b); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @PutMapping("/jobs/{id}")
    public RecurringJob changeJob(@PathVariable String id, @RequestBody RecurringJob b) { return jobs.save(id, b); }

    @RequiresPermission(module = TRACKER, action = "edit")
    @DeleteMapping("/jobs/{id}")
    public void deleteJob(@PathVariable String id) { jobs.delete(id); }

    public record RunBody(LocalDate date, Boolean ok, String note) {}

    @PermissionCheckedInCode("Company Tracker view, or the job's owner or backup")
    @GetMapping("/jobs/{id}/runs")
    public List<RecurringRun> runs(@PathVariable String id, HttpServletRequest req) {
        if (!RecurringJobService.isMine(jobs.find(id), me(req))) access.require(req, "view", TRACKER);
        return jobs.history(id);
    }

    @PermissionCheckedInCode("The job's owner or backup, or Company Tracker edit")
    @PostMapping("/jobs/{id}/runs")
    public RecurringJob done(@PathVariable String id, @RequestBody RunBody b, HttpServletRequest req) {
        return jobs.done(id, b.date(), !Boolean.FALSE.equals(b.ok()), b.note(), mayRecord(id, req));
    }

    @PermissionCheckedInCode("The job's owner or backup, or Company Tracker edit")
    @DeleteMapping("/jobs/{id}/runs/{runId}")
    public RecurringJob undo(@PathVariable String id, @PathVariable String runId, HttpServletRequest req) {
        mayRecord(id, req);
        return jobs.undo(id, runId);
    }

    private User mayRecord(String id, HttpServletRequest req) {
        User me = me(req);
        return RecurringJobService.isMine(jobs.find(id), me) ? me : access.require(req, "edit", TRACKER);
    }

    // ---------- import ----------

    @RequiresPermission(module = TRACKER, action = "create")
    @PostMapping("/import")
    public CompanyTrackerService.Imported importAll(@RequestBody CompanyTrackerService.Import b, HttpServletRequest req) { return service.importAll(b, me(req)); }

    private User me(HttpServletRequest req) {
        return currentUser.resolve(req).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
    }
}
