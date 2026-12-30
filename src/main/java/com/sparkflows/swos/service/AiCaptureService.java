package com.sparkflows.swos.service;

import com.anthropic.core.JsonValue;
import com.anthropic.errors.AnthropicIoException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.errors.PermissionDeniedException;
import com.anthropic.errors.RateLimitException;
import com.anthropic.errors.UnauthorizedException;
import com.anthropic.models.messages.MessageCreateParams;
import com.anthropic.models.messages.OutputConfig;
import com.anthropic.models.messages.StopReason;
import com.anthropic.models.messages.StructuredMessage;
import com.anthropic.models.messages.StructuredMessageCreateParams;
import com.anthropic.models.messages.StructuredOutputConfig;
import com.fasterxml.jackson.annotation.JsonPropertyDescription;
import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.Requirement;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.*;

/**
 * Turns unstructured notes (meeting transcripts, emails, chat threads) into draft requirements using Claude.
 * Nothing is saved here: the drafts go back to the page for review, and only the ones the user keeps are
 * created through {@link RequirementService#createBatch}.
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class AiCaptureService {

    public static final int MIN_TEXT = 20;
    public static final int MAX_TEXT = 200_000;
    private static final int MAX_EXISTING_IN_PROMPT = 300;

    private final ProjectService projectService;
    private final RequirementService requirementService;
    private final AiProviderService providers;

    /** Models that accept the server-side refusal fallback ("default" routing). Others (e.g. Haiku) don't send it. */
    private static final Set<String> FALLBACK_MODELS = Set.of("claude-fable-5-2", "claude-fable-5-1", "claude-opus-5-5", "claude-opus-5", "claude-sonnet-5-5");

    // ---------- structured output shape (the JSON schema is derived from these records) ----------

    public enum Priority { P0, P1, P2, P3 }

    public record ExtractedRequirement(
            @JsonPropertyDescription("Short imperative title, at most 120 characters")
            String title,
            @JsonPropertyDescription("What is needed and why, in two to four sentences, using only facts from the notes")
            String description,
            @JsonPropertyDescription("P0 = blocker / contractual or legal exposure, P1 = high, P2 = normal, P3 = nice to have")
            Priority priority,
            @JsonPropertyDescription("Person, team or customer who asked for it, as named in the notes; empty string if not stated")
            String requestedBy,
            @JsonPropertyDescription("Deadline as yyyy-MM-dd if the notes state one; empty string otherwise")
            String targetDate,
            @JsonPropertyDescription("Testable acceptance criteria, one short sentence each, with concrete numbers from the notes")
            List<String> acceptanceCriteria,
            @JsonPropertyDescription("The sentence(s) from the notes this requirement comes from, quoted verbatim")
            String evidence,
            @JsonPropertyDescription("Code of an existing requirement (from the list provided) that already covers this; empty string if none")
            String duplicateOf) {}

    public record Extraction(
            List<ExtractedRequirement> requirements,
            @JsonPropertyDescription("Ambiguities or missing information worth asking the stakeholders about")
            List<String> openQuestions) {}

    // ---------- API ----------

    public Map<String, Object> status() {
        var o = providers.overview();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("configured", o.activeId() != null);
        m.put("model", o.activeModel());
        m.put("provider", o.activeName());
        return m;
    }

    public Map<String, Object> extract(String text, String projectIdOrCode) {
        AiProviderService.Resolved ai = providers.resolve();   // 503 with a fix-it message when nothing is configured
        String notes = text == null ? "" : text.strip();
        if (notes.length() < MIN_TEXT) bad("Paste at least a few sentences of notes to extract from");
        if (notes.length() > MAX_TEXT) bad("Notes are too long (" + notes.length() + " characters, max " + MAX_TEXT + "); split them up");
        if (projectIdOrCode == null || projectIdOrCode.isBlank()) bad("Choose the project these notes are about");
        Project project;
        try {
            project = projectService.findById(projectIdOrCode);
        } catch (ResponseStatusException e) {
            throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Project not found: " + projectIdOrCode);
        }
        List<Requirement> existing = requirementService.findAll(project.getId());

        Result<Extraction> res = structured(ai, SYSTEM_PROMPT, userMessage(notes, project, existing), Extraction.class, 16000L,
                "The notes produced more requirements than fit in one pass; split them into smaller parts");
        Extraction extraction = res.value();

        Map<String, String> existingByCode = new HashMap<>();
        existing.forEach(r -> existingByCode.put(r.getCode(), r.getTitle()));

        List<Map<String, Object>> drafts = new ArrayList<>();
        for (ExtractedRequirement r : Optional.ofNullable(extraction.requirements()).orElse(List.of())) {
            Map<String, Object> d = clean(r, existingByCode);
            if (d != null) drafts.add(d);
        }
        List<String> questions = Optional.ofNullable(extraction.openQuestions()).orElse(List.of()).stream()
                .map(AiCaptureService::trim).filter(Objects::nonNull).distinct().limit(20).toList();

        Map<String, Object> out = new LinkedHashMap<>();
        out.put("drafts", drafts);
        out.put("openQuestions", questions);
        res.describeInto(out);
        return out;
    }

    // ---------- shared Claude call (also used by TestCaseImportService) ----------

    /** A structured result plus what the run cost, for the page to show. */
    public record Result<T>(T value, String model, long tookMs, long inputTokens, long outputTokens) {
        public void describeInto(Map<String, Object> out) {
            out.put("model", model);
            out.put("tookMs", tookMs);
            out.put("inputTokens", inputTokens);
            out.put("outputTokens", outputTokens);
        }
    }

    /**
     * Sends one message and parses the reply into {@code type} (the JSON schema is derived from the record).
     * API failures become 4xx/5xx with a readable message and are recorded on the provider.
     */
    public <T> Result<T> structured(AiProviderService.Resolved ai, String system, String user, Class<T> type,
                                    long maxTokens, String tooLongMessage) {
        MessageCreateParams.Builder builder = MessageCreateParams.builder()
                .model(ai.model())
                .maxTokens(maxTokens)
                .system(system)
                .addUserMessage(user);
        StructuredMessageCreateParams.Builder<T> sb = builder.outputConfig(StructuredOutputConfig.<T>builder()
                .format(type).effort(OutputConfig.Effort.MEDIUM).build());
        if (FALLBACK_MODELS.contains(ai.model())) {
            // If a safety classifier declines, retry server-side on Anthropic's recommended fallback model.
            sb.putAdditionalHeader("anthropic-beta", "server-side-fallback-2026-07-01")
              .putAdditionalBodyProperty("fallbacks", JsonValue.from("default"));
        }
        StructuredMessageCreateParams<T> params = sb.build();

        long started = System.currentTimeMillis();
        StructuredMessage<T> response;
        try {
            response = ai.client().messages().create(params);
        } catch (UnauthorizedException | PermissionDeniedException e) {
            providers.recordFailure(ai.providerId(), "API key rejected (" + e.statusCode() + ")");
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The Anthropic API rejected the API key of \"" + ai.name() + "\"");
        } catch (RateLimitException e) {
            providers.recordFailure(ai.providerId(), "Rate limited (429)");
            throw new ResponseStatusException(HttpStatus.TOO_MANY_REQUESTS, "The AI service is busy (rate limited); try again in a minute");
        } catch (AnthropicServiceException e) {
            log.warn("AI call failed: {} {}", e.statusCode(), e.getMessage());
            providers.recordFailure(ai.providerId(), "API error " + e.statusCode());
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The AI service returned an error (" + e.statusCode() + "); try again");
        } catch (AnthropicIoException e) {
            log.warn("AI call could not reach the API: {}", e.getMessage());
            providers.recordFailure(ai.providerId(), "Couldn't reach the API");
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "Couldn't reach the AI service; check the backend's network connection");
        }
        long in = response.rawMessage().usage().inputTokens(), outTok = response.rawMessage().usage().outputTokens();
        providers.recordUsage(ai.providerId(), in, outTok);

        StopReason stop = response.rawMessage().stopReason().orElse(null);
        if (StopReason.REFUSAL.equals(stop)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, "The AI declined to process this text");
        }
        if (StopReason.MAX_TOKENS.equals(stop)) {
            throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, tooLongMessage);
        }
        T value;
        try {
            value = response.content().stream()
                    .flatMap(b -> b.text().stream())
                    .map(t -> t.text())
                    .findFirst()
                    .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The AI returned no result; try again"));
        } catch (com.anthropic.errors.AnthropicInvalidDataException e) {
            log.warn("AI reply didn't match the expected shape: {}", e.getMessage());
            providers.recordFailure(ai.providerId(), "Unreadable reply");
            throw new ResponseStatusException(HttpStatus.BAD_GATEWAY, "The AI returned a result that couldn't be read; try again");
        }
        return new Result<>(value, response.rawMessage().model().asString(), System.currentTimeMillis() - started, in, outTok);
    }

    // ---------- helpers ----------

    private static final String SYSTEM_PROMPT = """
            You turn raw project notes (meeting transcripts, emails, chat threads, RFP excerpts) into draft \
            software requirements for a project-tracking tool. A person reviews every draft before anything is saved.

            Extract each distinct thing the stakeholders need delivered. Merge statements about the same need into \
            one requirement rather than splitting hairs; leave out chit-chat, status updates and decisions that \
            don't ask for anything. Use only what the notes say: don't invent numbers, names, dates or scope. If a \
            need is stated but its details are unclear, still extract it and put the gap in openQuestions.

            Acceptance criteria should be checkable by a tester, carry over the concrete figures from the notes \
            (throughput, latency, deadlines, limits), and be plain sentences. Resolve relative dates ("next \
            Friday") against the date given in the message; leave targetDate empty if there's no stated deadline.

            If an existing requirement in the list already covers a need, still return it but set duplicateOf \
            to that requirement's code. Return an empty requirements list if the notes contain no requirements.""";

    private static String userMessage(String notes, Project project, List<Requirement> existing) {
        StringBuilder sb = new StringBuilder();
        sb.append("Today's date: ").append(LocalDate.now()).append("\n");
        sb.append("Project: ").append(project.getCode()).append(" ").append(project.getName());
        if (project.getCompanyName() != null) sb.append(" (client: ").append(project.getCompanyName()).append(")");
        sb.append("\n\nExisting requirements in this project:\n");
        if (existing.isEmpty()) sb.append("(none)\n");
        existing.stream().limit(MAX_EXISTING_IN_PROMPT)
                .forEach(r -> sb.append("- ").append(r.getCode()).append(": ").append(r.getTitle()).append("\n"));
        sb.append("\n<notes>\n").append(notes).append("\n</notes>");
        return sb.toString();
    }

    /** Normalise one extracted requirement to what the create form accepts; null if it has no usable title. */
    private static Map<String, Object> clean(ExtractedRequirement r, Map<String, String> existingByCode) {
        if (r == null) return null;
        String title = trim(r.title());
        if (title == null) return null;
        if (title.length() > 200) title = title.substring(0, 197).trim() + "…";

        List<String> criteria = new ArrayList<>();
        for (String c : Optional.ofNullable(r.acceptanceCriteria()).orElse(List.of())) {
            String t = trim(c);
            if (t == null || criteria.contains(t)) continue;
            criteria.add(t.length() > 500 ? t.substring(0, 497).trim() + "…" : t);
            if (criteria.size() == 50) break;
        }

        String target = trim(r.targetDate());
        if (target != null) {
            try { LocalDate.parse(target); } catch (DateTimeParseException e) { target = null; }
        }
        String requestedBy = trim(r.requestedBy());
        if (requestedBy != null && requestedBy.length() > 200) requestedBy = requestedBy.substring(0, 200).trim();
        String dup = trim(r.duplicateOf());
        if (dup != null && !existingByCode.containsKey(dup)) dup = null; // only trust codes that really exist

        Map<String, Object> d = new LinkedHashMap<>();
        d.put("title", title);
        d.put("description", trim(r.description()));
        d.put("priority", r.priority() == null ? "P2" : r.priority().name());
        d.put("source", requestedBy);
        d.put("targetDate", target);
        d.put("acceptanceCriteria", criteria);
        d.put("evidence", trim(r.evidence()));
        d.put("duplicateOf", dup);
        d.put("duplicateTitle", dup == null ? null : existingByCode.get(dup));
        return d;
    }


    static String trim(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
