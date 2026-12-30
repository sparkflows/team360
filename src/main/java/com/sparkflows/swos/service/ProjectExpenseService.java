package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.ProjectExpense;
import com.sparkflows.swos.repository.ProjectExpenseRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.text.NumberFormat;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.Objects;
import java.util.List;
import java.util.Map;
import java.util.Set;

@Service
@RequiredArgsConstructor
public class ProjectExpenseService {

    public static final Set<String> CATEGORIES = Set.of(
            "Labor", "Contractors", "Infrastructure", "Software & Licenses", "Hardware", "Travel", "Other");
    private static final BigDecimal MAX_AMOUNT = new BigDecimal("9999999999999.99");

    private final ProjectExpenseRepository expenseRepository;
    private final ProjectActivityService activityService;

    public List<ProjectExpense> findByProject(String projectId) {
        return expenseRepository.findByProjectIdOrderByDateDescCreatedAtDesc(projectId);
    }

    public BigDecimal totalForProject(String projectId) {
        return expenseRepository.sumByProjectId(projectId);
    }

    /** projectId -> total spent, for every project with at least one expense. */
    public Map<String, BigDecimal> totalsByProject() {
        Map<String, BigDecimal> totals = new HashMap<>();
        for (Object[] row : expenseRepository.sumGroupedByProject()) {
            totals.put((String) row[0], (BigDecimal) row[1]);
        }
        return totals;
    }

    @Transactional
    public ProjectExpense create(String projectId, ProjectExpense payload) {
        payload.setId(null);
        payload.setProjectId(projectId);
        normalizeAndValidate(payload);
        LocalDateTime now = LocalDateTime.now();
        payload.setCreatedAt(now);
        payload.setUpdatedAt(now);
        ProjectExpense saved = expenseRepository.save(payload);
        activityService.record(projectId, "EXPENSE_CREATED", saved.getId(),
                "Recorded " + label(saved),
                Map.of("expense", snapshot(saved)));
        return saved;
    }

    @Transactional
    public ProjectExpense update(String projectId, String expenseId, ProjectExpense payload) {
        ProjectExpense existing = find(projectId, expenseId);
        Map<String, Object> before = snapshot(existing);
        existing.setDate(payload.getDate());
        existing.setAmount(payload.getAmount());
        existing.setCategory(payload.getCategory());
        existing.setVendor(payload.getVendor());
        existing.setDescription(payload.getDescription());
        normalizeAndValidate(existing);

        Map<String, Object> after = snapshot(existing);
        Map<String, Object> changes = new LinkedHashMap<>();
        for (String field : SNAPSHOT_FIELDS) {
            Object from = before.get(field), to = after.get(field);
            if (!Objects.equals(from, to)) {
                Map<String, Object> diff = new LinkedHashMap<>();
                diff.put("from", from); // may be null; Map.of() would reject that
                diff.put("to", to);
                changes.put(field, diff);
            }
        }
        if (changes.isEmpty()) return existing; // nothing changed: no write, no log entry

        existing.setUpdatedAt(LocalDateTime.now());
        ProjectExpense saved = expenseRepository.save(existing);
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("changes", changes);
        details.put("expense", after);
        activityService.record(projectId, "EXPENSE_UPDATED", saved.getId(),
                "Edited " + label(saved) + " (" + String.join(", ", changes.keySet()) + ")", details);
        return saved;
    }

    @Transactional
    public void delete(String projectId, String expenseId) {
        ProjectExpense existing = find(projectId, expenseId);
        expenseRepository.delete(existing);
        activityService.record(projectId, "EXPENSE_DELETED", existing.getId(),
                "Deleted " + label(existing),
                Map.of("expense", snapshot(existing)));
    }

    private static final List<String> SNAPSHOT_FIELDS = List.of("date", "amount", "category", "vendor", "description");

    /** Plain, JSON-safe copy of an expense. Amount as an exact string; nulls kept. */
    private static Map<String, Object> snapshot(ProjectExpense e) {
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("date", e.getDate() == null ? null : e.getDate().toString());
        m.put("amount", e.getAmount() == null ? null : e.getAmount().setScale(2, RoundingMode.HALF_UP).toPlainString());
        m.put("category", e.getCategory());
        m.put("vendor", e.getVendor());
        m.put("description", e.getDescription());
        return m;
    }

    /** e.g. "$1,234.50 Labor expense (Acme) on 2026-11-01" */
    private static String label(ProjectExpense e) {
        String amt = NumberFormat.getCurrencyInstance(Locale.US).format(e.getAmount());
        return amt + " " + e.getCategory() + " expense" + (e.getVendor() != null ? " (" + e.getVendor() + ")" : "") + " on " + e.getDate();
    }

    @Transactional
    public void deleteAllForProject(String projectId) {
        expenseRepository.deleteByProjectId(projectId);
    }

    /** Scoped lookup: an expense id from another project is treated as not found. */
    private ProjectExpense find(String projectId, String expenseId) {
        return expenseRepository.findById(expenseId)
                .filter(e -> e.getProjectId().equals(projectId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Expense not found"));
    }

    private void normalizeAndValidate(ProjectExpense e) {
        if (e.getDate() == null) bad("Expense date is required");
        if (e.getAmount() == null || e.getAmount().signum() <= 0) bad("Amount must be greater than zero");
        if (e.getAmount().scale() > 2) bad("Amount can have at most 2 decimal places");
        if (e.getAmount().compareTo(MAX_AMOUNT) > 0) bad("Amount is too large");
        e.setAmount(e.getAmount().setScale(2, RoundingMode.UNNECESSARY));
        if (e.getCategory() == null || !CATEGORIES.contains(e.getCategory())) bad("Category must be one of " + CATEGORIES);
        e.setVendor(blankToNull(e.getVendor(), 200, "Vendor"));
        e.setDescription(blankToNull(e.getDescription(), 500, "Description"));
    }

    private static String blankToNull(String s, int max, String field) {
        if (s == null || s.isBlank()) return null;
        String t = s.trim();
        if (t.length() > max) bad(field + " must be at most " + max + " characters");
        return t;
    }

    private static void bad(String msg) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg);
    }
}
