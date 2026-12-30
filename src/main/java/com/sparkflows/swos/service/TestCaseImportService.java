package com.sparkflows.swos.service;

import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.entity.WorkItem;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.util.*;

/**
 * Turns uploaded test cases / use cases into requirements, each broken down into work items.
 *
 * {@link #plan} asks Claude for a proposal and saves nothing; the page lets a lead edit it and pick assignees.
 * {@link #create} then saves the reviewed plan in one transaction: every requirement and work item goes through
 * the normal create paths (validation, codes, activity log), and any bad row rolls the whole import back.
 */
@Service
@RequiredArgsConstructor
public class TestCaseImportService {

    public static final int MIN_TEXT = 20;
    public static final int MAX_TEXT = 200_000;
    public static final int MAX_REQUIREMENTS = 50;
    public static final int MAX_WORK_ITEMS = 300;
    private static final int MAX_EXISTING_IN_PROMPT = 300;
    private static final double MAX_ESTIMATE = 200;

    private final AiCaptureService ai;
    private final AiProviderService providers;
    private final ProjectService projectService;
    private final RequirementService requirementService;
    private final WorkItemService workItemService;

    // ---------- structured output shape ----------

    public enum Priority { P0, P1, P2, P3 }

    public record PlannedWorkItem(
            @JsonPropertyDescription("Short imperative title of one piece of work a single person can pick up, at most 120 characters")
            String title,
            @JsonPropertyDescription("What to build or change and how to know it's done, in one to three sentences")
            String description,
            @JsonPropertyDescription("Work item type; must be one of the allowed types listed in the message")
            String type,
            Priority priority,
            @JsonPropertyDescription("Realistic effort in hours for one engineer (0.5 to 40); 0 if there is no basis to estimate")
            double estimateHours,
            @JsonPropertyDescription("IDs (or titles, when there is no ID) of the source test cases / use cases this work satisfies")
            List<String> sourceCases) {}

    public record PlannedRequirement(
            @JsonPropertyDescription("Short title of the capability the system must provide, at most 120 characters")
            String title,
            @JsonPropertyDescription("What the system must do and for whom, in two to four sentences, based only on the source")
            String description,
            @JsonPropertyDescription("P0 = blocker / legal, P1 = high, P2 = normal, P3 = nice to have; follow the source's priority/severity if given")
            Priority priority,
            @JsonPropertyDescription("Testable acceptance criteria, one sentence each, taken from the expected results of the test cases")
            List<String> acceptanceCriteria,
            @JsonPropertyDescription("IDs (or titles) of every source test case / use case this requirement covers")
            List<String> sourceCases,
            @JsonPropertyDescription("Code of an existing requirement (from the list provided) that already covers this; empty string if none")
            String duplicateOf,
            @JsonPropertyDescription("Work needed to deliver this requirement, including writing/automating its tests")
            List<PlannedWorkItem> workItems) {}

    public record Plan(
            List<PlannedRequirement> requirements,
            @JsonPropertyDescription("Ambiguities, gaps or contradictions in the test cases worth asking about")
            List<String> openQuestions) {}

    // ---------- plan (AI, saves nothing) ----------

    public Map<String, Object> plan(String text, String projectIdOrCode, String fileName) {
        AiProviderService.Resolved resolved = providers.resolve();   // 503 with a fix-it message when nothing is configured
        String source = text == null ? "" : text.strip();
        if (source.length() < MIN_TEXT) bad("The file has too little text to work from");
        if (source.length() > MAX_TEXT) bad("The text is too long (" + source.length() + " characters, max " + MAX_TEXT + "); split the file");
        Project project = project(projectIdOrCode);
        List<Requirement> existing = requirementService.findAll(project.getId());
        List<String> types = workItemService.types();

        AiCaptureService.Result<Plan> res = ai.structured(resolved, SYSTEM_PROMPT, userMessage(source, fileName, project, existing, types),
                Plan.class, 32000L, "The file produced more work than fits in one pass; split it (for example by module) and import each part");
        Plan plan = res.value();

        Map<String, String> existingByCode = new HashMap<>();
        existing.forEach(r -> existingByCode.put(r.getCode(), r.getTitle()));
        List<Map<String, Object>> requirements = new ArrayList<>();
        for (PlannedRequirement r : Optional.ofNullable(plan.requirements()).orElse(List.of())) {
            Map<String, Object> d = clean(r, existingByCode, types);
            if (d != null) requirements.add(d);
        }
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("requirements", requirements);
        out.put("openQuestions", Optional.ofNullable(plan.openQuestions()).orElse(List.of()).stream()
                .map(AiCaptureService::trim).filter(Objects::nonNull).distinct().limit(20).toList());
        res.describeInto(out);
        return out;
    }

    private static final String SYSTEM_PROMPT = """
            You turn test cases and use cases (exported from a spreadsheet or test-management tool, or written as \
            prose) into requirements and work items for a project-tracking tool. A team lead reviews and edits \
            everything and assigns the work before anything is saved.

            Requirements: group the cases by the capability they exercise (usually one requirement per feature, \
            module or use case, not one per test case). Each requirement states what the system must do; its \
            acceptance criteria come from the cases' expected results, as checkable sentences with the concrete \
            values from the source. List every case the requirement covers in sourceCases, using the case's ID \
            when it has one. Every source case should be covered by some requirement.

            Work items: break each requirement into the work a team needs to deliver and verify it: typically \
            implementation tasks (backend, UI, data, integration as relevant) plus a task to write or automate its \
            tests. Each item should be something one person can finish in roughly half a day to a week. Use only \
            the allowed types. Don't invent scope the cases don't imply; if something is unclear, add it to \
            openQuestions instead.

            If an existing requirement in the list already covers a capability, still return it but set \
            duplicateOf to that requirement's code.""";

    private static String userMessage(String source, String fileName, Project project, List<Requirement> existing, List<String> types) {
        StringBuilder sb = new StringBuilder();
        sb.append("Today's date: ").append(LocalDate.now()).append("\n");
        sb.append("Project: ").append(project.getCode()).append(" ").append(project.getName());
        if (project.getCompanyName() != null) sb.append(" (client: ").append(project.getCompanyName()).append(")");
        sb.append("\nAllowed work item types: ").append(String.join(", ", types)).append("\n");
        sb.append("\nExisting requirements in this project:\n");
        if (existing.isEmpty()) sb.append("(none)\n");
        existing.stream().limit(MAX_EXISTING_IN_PROMPT)
                .forEach(r -> sb.append("- ").append(r.getCode()).append(": ").append(r.getTitle()).append("\n"));
        sb.append("\n<test_cases");
        if (fileName != null && !fileName.isBlank()) sb.append(" file=\"").append(fileName.replace("\"", "")).append("\"");
        sb.append(">\n").append(source).append("\n</test_cases>");
        return sb.toString();
    }

    private static Map<String, Object> clean(PlannedRequirement r, Map<String, String> existingByCode, List<String> types) {
        if (r == null) return null;
        String title = cut(AiCaptureService.trim(r.title()), 200);
        if (title == null) return null;
        String dup = AiCaptureService.trim(r.duplicateOf());
        if (dup != null && !existingByCode.containsKey(dup)) dup = null;

        List<Map<String, Object>> items = new ArrayList<>();
        for (PlannedWorkItem w : Optional.ofNullable(r.workItems()).orElse(List.of())) {
            String wt = cut(AiCaptureService.trim(w == null ? null : w.title()), 200);
            if (wt == null) continue;
            String type = types.stream().filter(t -> t.equalsIgnoreCase(Objects.toString(w.type(), "").trim())).findFirst()
                    .orElse(types.contains("Task") ? "Task" : types.get(0));
            double est = Math.round(Math.max(0, Math.min(MAX_ESTIMATE, w.estimateHours())) * 2) / 2.0; // half hours
            Map<String, Object> m = new LinkedHashMap<>();
            m.put("title", wt);
            m.put("description", AiCaptureService.trim(w.description()));
            m.put("type", type);
            m.put("priority", w.priority() == null ? (r.priority() == null ? "P2" : r.priority().name()) : w.priority().name());
            m.put("estimateHours", est > 0 ? est : null);
            m.put("sourceCases", cases(w.sourceCases()));
            items.add(m);
        }

        Map<String, Object> d = new LinkedHashMap<>();
        d.put("title", title);
        d.put("description", AiCaptureService.trim(r.description()));
        d.put("priority", r.priority() == null ? "P2" : r.priority().name());
        d.put("acceptanceCriteria", Optional.ofNullable(r.acceptanceCriteria()).orElse(List.of()).stream()
                .map(AiCaptureService::trim).filter(Objects::nonNull).map(c -> cut(c, 500)).distinct().limit(50).toList());
        d.put("sourceCases", cases(r.sourceCases()));
        d.put("duplicateOf", dup);
        d.put("duplicateTitle", dup == null ? null : existingByCode.get(dup));
        d.put("workItems", items);
        return d;
    }

    private static List<String> cases(List<String> in) {
        return Optional.ofNullable(in).orElse(List.of()).stream()
                .map(AiCaptureService::trim).filter(Objects::nonNull).map(c -> cut(c, 120)).distinct().limit(100).toList();
    }

    // ---------- create (one transaction) ----------

    /** One reviewed requirement and the work items to create under it. */
    public record ImportRow(Requirement requirement, List<WorkItem> workItems) {}

    public record Created(Requirement requirement, List<WorkItem> workItems) {}

    @Transactional
    public List<Created> create(String projectIdOrCode, String status, List<ImportRow> rows) {
        Project project = project(projectIdOrCode);
        if (rows == null || rows.isEmpty()) bad("Add at least one requirement");
        if (rows.size() > MAX_REQUIREMENTS) bad("At most " + MAX_REQUIREMENTS + " requirements per import");
        long items = rows.stream().filter(Objects::nonNull).mapToLong(r -> r.workItems() == null ? 0 : r.workItems().size()).sum();
        if (items > MAX_WORK_ITEMS) bad("At most " + MAX_WORK_ITEMS + " work items per import (this has " + items + ")");

        List<Created> out = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            ImportRow row = rows.get(i);
            String where = "Requirement " + (i + 1);
            if (row == null || row.requirement() == null) bad(where + " is empty");
            Requirement r = row.requirement();
            r.setProjectId(project.getId());
            r.setStatus(status == null || status.isBlank() ? "Draft" : status);
            Requirement saved;
            try {
                saved = requirementService.create(r);
            } catch (ResponseStatusException e) {
                throw new ResponseStatusException(e.getStatusCode(), where + ": " + e.getReason());
            }
            List<WorkItem> made = new ArrayList<>();
            List<WorkItem> ws = row.workItems() == null ? List.of() : row.workItems();
            for (int j = 0; j < ws.size(); j++) {
                WorkItem w = ws.get(j);
                if (w == null) bad(where + ", work item " + (j + 1) + " is empty");
                w.setProjectId(project.getId());
                w.setRequirementId(saved.getId());
                w.setStatus("To Do");
                w.setLoggedHours(null);
                w.setMilestoneId(null);
                try {
                    made.add(workItemService.create(w));
                } catch (ResponseStatusException e) {
                    throw new ResponseStatusException(e.getStatusCode(), where + ", work item " + (j + 1) + ": " + e.getReason());
                }
            }
            out.add(new Created(saved, made));
        }
        return out;
    }

    // ---------- helpers ----------

    private Project project(String idOrCode) {
        if (idOrCode == null || idOrCode.isBlank()) bad("Choose the project to import into");
        try {
            return projectService.findById(idOrCode);
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Project not found: " + idOrCode);
        }
    }

    private static String cut(String s, int max) {
        return s == null || s.length() <= max ? s : s.substring(0, max - 1).trim() + "…";
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
