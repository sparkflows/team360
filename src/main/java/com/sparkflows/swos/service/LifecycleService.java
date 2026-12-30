package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * The status lifecycles the app actually enforces, described from the code (not configurable), with live counts.
 * Powers Administration → Workflows and → Statuses.
 */
@Service
@RequiredArgsConstructor
public class LifecycleService {

    private final WorkItemRepository workItemRepository;
    private final RequirementRepository requirementRepository;
    private final ProjectRepository projectRepository;
    private final TimesheetRepository timesheetRepository;
    private final PersonalLeaveRepository leaveRepository;
    private final ProjectRiskRepository riskRepository;

    /** stage: start | active | waiting | done | stopped. terminal = work is finished in this status. */
    public record Status(String name, String stage, boolean terminal, String meaning, long count) {}
    public record Transition(String from, String to, String who, String effect) {}
    public record Lifecycle(String key, String entity, String link, String summary, boolean enforced, List<Status> statuses,
                            List<Transition> transitions, List<String> rules, long total) {}

    @Transactional(readOnly = true)
    public List<Lifecycle> all() {
        List<Lifecycle> out = new ArrayList<>();

        Map<String, Long> wi = count(workItemRepository.findAll().stream().filter(w -> !WorkItemService.isGeneral(w)).toList(), WorkItem::getStatus);
        out.add(new Lifecycle("work-item", "Work item", "/work-items/kanban",
                "Tasks, stories and bugs. Any status can move to any other (e.g. on the Kanban board).", false,
                List.of(st("To Do", "start", false, "Not started", wi), st("In Progress", "active", false, "Being worked on", wi),
                        st("In Review", "active", false, "Waiting for review", wi), st("Blocked", "waiting", false, "Can't proceed; flagged as blocked", wi),
                        st("Done", "done", true, "Finished; completion time is stamped", wi)),
                List.of(new Transition("Any", "Any", "Anyone", "Free movement between statuses"),
                        new Transition("Any", "Done", "Anyone", "Stamps completedAt (used by throughput, burn-up, My Work)"),
                        new Transition("Done", "Any", "Anyone", "Clears completedAt")),
                List.of("New items start as To Do unless another status is chosen",
                        "Open items waiting on an unfinished dependency count as blocked in reports, even if their status isn't Blocked",
                        "Every status change is written to the project activity log"), sum(wi)));

        Map<String, Long> rq = count(requirementRepository.findAll(), Requirement::getStatus);
        List<Transition> rqT = new ArrayList<>();
        new TreeMap<>(RequirementService.TRANSITIONS).forEach((from, tos) -> tos.stream().sorted().forEach(to ->
                rqT.add(new Transition(from, to, "Anyone", switch (to) {
                    case "In Review" -> "Approved".equals(from) ? "Reopen for changes" : "Submit for review";
                    case "Approved" -> "Approve";
                    case "Declined" -> "Decline";
                    default -> "Declined".equals(from) ? "Rework as a draft" : "Back to draft";
                }))));
        out.add(new Lifecycle("requirement", "Requirement", "/requirements",
                "Requirements move through review before work starts. Only the transitions listed are allowed.", true,
                List.of(st("Draft", "start", false, "Being written", rq), st("In Review", "waiting", false, "Submitted for review", rq),
                        st("Approved", "done", true, "Accepted; acceptance criteria can be verified", rq),
                        st("Declined", "stopped", true, "Rejected; can be reworked as a draft", rq)),
                rqT, List.of("New requirements start as Draft or In Review", "Other transitions are refused by the server (400)"), sum(rq)));

        Map<String, Long> ts = count(timesheetRepository.findAll(), Timesheet::getStatus);
        out.add(new Lifecycle("timesheet", "Timesheet", "/timesheets/manager-approval",
                "One per person per week. Submitted and approved weeks are locked against time changes.", true,
                List.of(st("Draft", "start", false, "Open for logging time (also weeks with no timesheet yet)", ts),
                        st("Submitted", "waiting", false, "Locked; waiting for approval", ts), st("Approved", "done", true, "Locked; final", ts),
                        st("Rejected", "stopped", false, "Unlocked to fix and resubmit", ts)),
                List.of(new Transition("Draft", "Submitted", "Owner", "Needs time logged and the attestation; locks the week"),
                        new Transition("Submitted", "Draft", "Owner", "Recall before a decision; unlocks"),
                        new Transition("Submitted", "Approved", "Their manager or an administrator", "Approve"),
                        new Transition("Submitted", "Rejected", "Their manager or an administrator", "Reject with a reason; unlocks"),
                        new Transition("Rejected", "Submitted", "Owner", "Resubmit"),
                        new Transition("Approved", "Draft", "Their manager or an administrator", "Reopen; unlocks")),
                List.of("Time entries can't be added or removed in Submitted/Approved weeks (409)",
                        "People without an active manager are approved by an administrator"), sum(ts)));

        Map<String, Long> lv = count(leaveRepository.findAll(), l -> LeaveService.statusOf(l));
        out.add(new Lifecycle("leave", "Personal leave", "/leave",
                "Only approved leave reduces capacity, timesheet standards and targets.", true,
                List.of(st("Pending", "waiting", false, "Requested; not counted yet", lv), st("Approved", "done", true, "Counted as days off", lv),
                        st("Rejected", "stopped", true, "Not counted; the days can be requested again", lv)),
                List.of(new Transition("(new)", "Pending", "The person themselves", "Own request"),
                        new Transition("(new)", "Approved", "Their manager or an administrator", "Recorded on someone's behalf counts as approved"),
                        new Transition("Pending", "Approved", "Their manager or an administrator", "Approve"),
                        new Transition("Pending", "Rejected", "Their manager or an administrator", "Reject with a reason"),
                        new Transition("Approved", "Pending", "The person themselves", "Editing your own leave sends it back")),
                List.of("A person's leave can't overlap their other non-rejected leave"), sum(lv)));

        Map<String, Long> pr = count(projectRepository.findAll(), Project::getStatus);
        out.add(new Lifecycle("project", "Project", "/projects", "Projects are drafted, then activated.", true,
                List.of(st("Draft", "start", false, "Being set up", pr), st("Active", "active", false, "In delivery; shown on the dashboard", pr)),
                List.of(new Transition("Draft", "Active", "Anyone", "Activate"), new Transition("Active", "Draft", "Anyone", "Back to draft")),
                List.of(), sum(pr)));

        Map<String, Long> rk = count(riskRepository.findAll(), ProjectRisk::getStatus);
        out.add(new Lifecycle("risk", "Project risk", "/projects", "Risk register entries on each project's Risks tab.", false,
                List.of(st("Open", "start", false, "Identified, no response yet", rk), st("Mitigating", "active", false, "Mitigation under way", rk),
                        st("Accepted", "stopped", false, "Consciously accepted", rk), st("Closed", "done", true, "No longer a risk; close time stamped", rk)),
                List.of(new Transition("Any", "Any", "Anyone", "Free movement; closing stamps closedAt, reopening clears it")),
                List.of(), sum(rk)));
        return out;
    }

    private static <T> Map<String, Long> count(List<T> rows, Function<T, String> status) {
        return rows.stream().collect(Collectors.groupingBy(r -> Objects.toString(status.apply(r), ""), Collectors.counting()));
    }
    private static long sum(Map<String, Long> m) { return m.values().stream().mapToLong(Long::longValue).sum(); }
    private static Status st(String name, String stage, boolean terminal, String meaning, Map<String, Long> counts) {
        return new Status(name, stage, terminal, meaning, counts.getOrDefault(name, 0L));
    }
}
