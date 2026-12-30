package com.sparkflows.swos.service;

import com.anthropic.client.AnthropicClient;
import com.anthropic.client.okhttp.AnthropicOkHttpClient;
import com.anthropic.errors.AnthropicIoException;
import com.anthropic.errors.AnthropicServiceException;
import com.anthropic.errors.NotFoundException;
import com.anthropic.errors.PermissionDeniedException;
import com.anthropic.errors.RateLimitException;
import com.anthropic.errors.UnauthorizedException;
import com.anthropic.models.models.ModelInfo;
import com.sparkflows.swos.entity.AiProvider;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.AiProviderRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.SecretCipher;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.net.URI;
import java.time.Duration;
import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;

/**
 * AI provider connections (Anthropic / Claude only: that's what the app's AI features call). The enabled default
 * provider is used by AI features; if there is none, the backend's ANTHROPIC_API_KEY (or swos.ai.anthropic.api-key)
 * is used as an "Environment" provider. Keys are encrypted at rest and never returned.
 */
@Service
@Slf4j
@RequiredArgsConstructor
public class AiProviderService {

    public static final String ENV_ID = "environment";
    public static final List<String> SUGGESTED_MODELS = List.of("claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5", "claude-fable-5-2");
    private static final Pattern MODEL = Pattern.compile("^[a-z0-9][a-z0-9.\\-@:]{2,79}$");

    private final AiProviderRepository repository;
    private final SecretCipher cipher;

    @Value("${swos.ai.anthropic.api-key:${ANTHROPIC_API_KEY:}}")
    private String envApiKey;
    @Value("${swos.ai.anthropic.base-url:}")
    private String envBaseUrl;
    @Value("${swos.ai.model:claude-opus-5-5}")
    private String envModel;

    /** Clients keyed by provider id + last update, so edits take effect immediately. */
    private final Map<String, AnthropicClient> clients = new ConcurrentHashMap<>();

    // Environment provider test results live in memory (there's no row to store them on).
    private volatile String envTestStatus, envTestMessage;
    private volatile LocalDateTime envTestedAt;

    public record ProviderView(String id, String name, String providerType, String model, String apiKeyHint, String baseUrl,
                               boolean enabled, boolean isDefault, boolean active, boolean environment,
                               String testStatus, String testMessage, LocalDateTime testedAt,
                               long requestCount, long inputTokens, long outputTokens, LocalDateTime lastUsedAt,
                               String lastError, LocalDateTime lastErrorAt, String createdByName, LocalDateTime createdAt,
                               LocalDateTime updatedAt) {}

    public record Overview(List<ProviderView> providers, String activeId, String activeName, String activeModel,
                           List<String> suggestedModels, List<Map<String, String>> features) {}

    /** What an AI call should use right now. providerId is null for the environment provider. */
    public record Resolved(String providerId, String name, String model, AnthropicClient client) {}

    // ---------- read ----------

    @Transactional(readOnly = true)
    public Overview overview() {
        List<AiProvider> rows = repository.findAll().stream()
                .sorted(Comparator.comparing(AiProvider::isDefault).reversed().thenComparing(AiProvider::getName, String.CASE_INSENSITIVE_ORDER)).toList();
        AiProvider active = activeRow(rows);
        List<ProviderView> views = new ArrayList<>(rows.stream().map(p -> view(p, active != null && active.getId().equals(p.getId()))).toList());
        boolean envActive = active == null && envConfigured();
        if (envConfigured()) views.add(envView(envActive));
        String activeName = active != null ? active.getName() : envActive ? "Environment (ANTHROPIC_API_KEY)" : null;
        String activeModel = active != null ? active.getModel() : envActive ? envModel : null;
        return new Overview(views, active != null ? active.getId() : envActive ? ENV_ID : null, activeName, activeModel, SUGGESTED_MODELS,
                List.of(Map.of("name", "Requirements AI Capture", "path", "/requirements/ai-capture",
                        "description", "Turns meeting notes, emails and chat threads into draft requirements")));
    }

    /** The provider AI features use, or 503 with a fix-it message when none is configured. */
    @Transactional(readOnly = true)
    public Resolved resolve() {
        AiProvider active = activeRow(repository.findAll());
        if (active != null) {
            String key;
            try { key = cipher.decrypt(active.getApiKeyEncrypted()); }
            catch (IllegalStateException e) {
                throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "The API key for \"" + active.getName()
                        + "\" can't be decrypted (the secrets key changed); re-enter it in Administration → AI Providers");
            }
            return new Resolved(active.getId(), active.getName(), active.getModel(),
                    client(active.getId() + "|" + active.getUpdatedAt(), key, active.getBaseUrl()));
        }
        if (envConfigured()) return new Resolved(null, "Environment", envModel, client(ENV_ID, envApiKey.strip(), envBaseUrl));
        throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE,
                "No AI provider is set up: add one in Administration → AI Providers (or set ANTHROPIC_API_KEY for the backend)");
    }

    public boolean isConfigured() {
        return activeRow(repository.findAll()) != null || envConfigured();
    }

    // ---------- write ----------

    @Transactional
    public ProviderView create(Map<String, Object> body, User by) {
        AiProvider p = new AiProvider();
        p.setProviderType("anthropic");
        p.setTestStatus("Untested");
        apply(p, body, true);
        p.setCreatedByName(CurrentUserResolver.displayName(by));
        p.setCreatedAt(LocalDateTime.now());
        p.setUpdatedAt(p.getCreatedAt());
        if (repository.findFirstByIsDefaultTrue().isEmpty()) p.setDefault(true);   // the first provider becomes the default
        p = repository.save(p);
        return view(p, isActive(p));
    }

    @Transactional
    public ProviderView update(String id, Map<String, Object> body) {
        AiProvider p = find(id);
        String before = p.getModel() + "|" + p.getBaseUrl() + "|" + p.getApiKeyEncrypted();
        apply(p, body, false);
        if (!before.equals(p.getModel() + "|" + p.getBaseUrl() + "|" + p.getApiKeyEncrypted())) {
            p.setTestStatus("Untested");   // connection details changed: the old result no longer applies
            p.setTestMessage(null);
            p.setTestedAt(null);
        }
        p.setUpdatedAt(LocalDateTime.now());
        p = repository.save(p);
        return view(p, isActive(p));
    }

    @Transactional
    public ProviderView makeDefault(String id) {
        AiProvider p = find(id);
        if (!p.isEnabled()) bad("Enable \"" + p.getName() + "\" before making it the default");
        for (AiProvider o : repository.findAll()) if (o.isDefault() && !o.getId().equals(p.getId())) { o.setDefault(false); repository.save(o); }
        p.setDefault(true);
        p.setUpdatedAt(LocalDateTime.now());
        return view(repository.save(p), true);
    }

    @Transactional
    public void delete(String id) {
        AiProvider p = find(id);
        repository.delete(p);
        if (p.isDefault()) {   // hand the default to another enabled provider, if any
            repository.findAll().stream().filter(AiProvider::isEnabled).min(Comparator.comparing(AiProvider::getCreatedAt))
                    .ifPresent(o -> { o.setDefault(true); repository.save(o); });
        }
    }

    // ---------- test ----------

    /** Checks the key and model with a Models API lookup (no tokens used). Records the result. */
    @Transactional
    public ProviderView test(String id) {
        if (ENV_ID.equals(id)) {
            if (!envConfigured()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "No environment API key is set");
            String[] r = probe(client(ENV_ID, envApiKey.strip(), envBaseUrl), envModel);
            envTestStatus = r[0]; envTestMessage = r[1]; envTestedAt = LocalDateTime.now();
            return envView(activeRow(repository.findAll()) == null);
        }
        AiProvider p = find(id);
        String[] r;
        try { r = probe(client(p.getId() + "|" + p.getUpdatedAt(), cipher.decrypt(p.getApiKeyEncrypted()), p.getBaseUrl()), p.getModel()); }
        catch (IllegalStateException e) { r = new String[]{"Failing", "Stored key can't be decrypted (the secrets key changed); re-enter the API key"}; }
        p.setTestStatus(r[0]);
        p.setTestMessage(r[1]);
        p.setTestedAt(LocalDateTime.now());
        return view(repository.save(p), isActive(p));
    }

    private static String[] probe(AnthropicClient client, String model) {
        try {
            ModelInfo info = client.models().retrieve(model);
            return new String[]{"Connected", "Model available: " + info.displayName()};
        } catch (UnauthorizedException e) {
            return new String[]{"Failing", "API key rejected (401)"};
        } catch (PermissionDeniedException e) {
            return new String[]{"Failing", "API key isn't allowed to use this model (403)"};
        } catch (NotFoundException e) {
            return new String[]{"Failing", "Model \"" + model + "\" not found for this key (404)"};
        } catch (RateLimitException e) {
            return new String[]{"Connected", "Key accepted but rate limited right now (429)"};
        } catch (AnthropicServiceException e) {
            return new String[]{"Failing", "API error " + e.statusCode()};
        } catch (AnthropicIoException e) {
            return new String[]{"Failing", "Couldn't reach the API: " + Objects.toString(e.getMessage(), "network error")};
        }
    }

    // ---------- usage (called by AI features) ----------

    @Transactional
    public void recordUsage(String providerId, long inputTokens, long outputTokens) {
        if (providerId == null) return;
        repository.findById(providerId).ifPresent(p -> {
            p.setRequestCount(p.getRequestCount() + 1);
            p.setInputTokens(p.getInputTokens() + inputTokens);
            p.setOutputTokens(p.getOutputTokens() + outputTokens);
            p.setLastUsedAt(LocalDateTime.now());
            repository.save(p);
        });
    }

    @Transactional
    public void recordFailure(String providerId, String message) {
        if (providerId == null) return;
        repository.findById(providerId).ifPresent(p -> {
            p.setLastError(message == null ? null : message.substring(0, Math.min(500, message.length())));
            p.setLastErrorAt(LocalDateTime.now());
            repository.save(p);
        });
    }

    // ---------- helpers ----------

    private void apply(AiProvider p, Map<String, Object> body, boolean creating) {
        if (body == null) bad("Body is required");
        if (creating || body.containsKey("name")) {
            String name = text(body.get("name"));
            if (name == null) bad("Name is required");
            if (name.length() > 80) bad("Name must be at most 80 characters");
            repository.findByNameIgnoreCase(name).filter(o -> !o.getId().equals(p.getId()))
                    .ifPresent(o -> bad("A provider called \"" + o.getName() + "\" already exists"));
            p.setName(name);
        }
        if (body.containsKey("providerType") && !"anthropic".equals(body.get("providerType")))
            bad("Only Anthropic (Claude) is supported by the app's AI features");
        if (creating || body.containsKey("model")) {
            String m = text(body.get("model"));
            if (m == null || !MODEL.matcher(m).matches()) bad("Model must be a model ID such as claude-opus-5-5");
            p.setModel(m);
        }
        String key = text(body.get("apiKey"));
        if (creating && key == null) bad("API key is required");
        if (key != null) {
            if (key.length() < 10 || key.length() > 500 || key.chars().anyMatch(Character::isWhitespace)) bad("That doesn't look like an API key");
            p.setApiKeyEncrypted(cipher.encrypt(key));
            p.setApiKeyLast4(key.substring(key.length() - 4));
        }
        if (body.containsKey("baseUrl")) {
            String u = text(body.get("baseUrl"));
            if (u != null) {
                if (u.length() > 300) bad("Base URL must be at most 300 characters");
                try {
                    URI uri = URI.create(u);
                    if (!"https".equals(uri.getScheme()) && !"http".equals(uri.getScheme()) || uri.getHost() == null) throw new IllegalArgumentException();
                } catch (IllegalArgumentException e) { bad("Base URL must be an http(s) URL"); }
            }
            p.setBaseUrl(u);
        }
        if (body.containsKey("enabled")) {
            if (!(body.get("enabled") instanceof Boolean b)) { bad("enabled must be true or false"); return; }
            p.setEnabled(b);
        }
    }

    private AnthropicClient client(String cacheKey, String apiKey, String baseUrl) {
        return clients.computeIfAbsent(cacheKey, k -> {
            AnthropicOkHttpClient.Builder b = AnthropicOkHttpClient.builder().apiKey(apiKey).timeout(Duration.ofMinutes(5)).maxRetries(2);
            if (baseUrl != null && !baseUrl.isBlank()) b.baseUrl(baseUrl.strip());
            return b.build();
        });
    }

    private static AiProvider activeRow(List<AiProvider> rows) {
        return rows.stream().filter(p -> p.isDefault() && p.isEnabled()).findFirst().orElse(null);
    }

    private boolean isActive(AiProvider p) { return p.isDefault() && p.isEnabled(); }
    private boolean envConfigured() { return envApiKey != null && !envApiKey.isBlank(); }

    private static ProviderView view(AiProvider p, boolean active) {
        return new ProviderView(p.getId(), p.getName(), p.getProviderType(), p.getModel(), "••••" + Objects.toString(p.getApiKeyLast4(), ""),
                p.getBaseUrl(), p.isEnabled(), p.isDefault(), active, false, p.getTestStatus(), p.getTestMessage(), p.getTestedAt(),
                p.getRequestCount(), p.getInputTokens(), p.getOutputTokens(), p.getLastUsedAt(), p.getLastError(), p.getLastErrorAt(),
                p.getCreatedByName(), p.getCreatedAt(), p.getUpdatedAt());
    }

    private ProviderView envView(boolean active) {
        String k = envApiKey.strip();
        return new ProviderView(ENV_ID, "Environment (ANTHROPIC_API_KEY)", "anthropic", envModel, "••••" + k.substring(Math.max(0, k.length() - 4)),
                envBaseUrl == null || envBaseUrl.isBlank() ? null : envBaseUrl, true, false, active, true,
                envTestStatus == null ? "Untested" : envTestStatus, envTestMessage, envTestedAt, 0, 0, 0, null, null, null, null, null, null);
    }

    private AiProvider find(String id) {
        return repository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Provider not found"));
    }

    private static String text(Object o) { return o instanceof String s && !s.isBlank() ? s.strip() : null; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
