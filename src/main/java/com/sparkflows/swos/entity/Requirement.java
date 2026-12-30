package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonProperty;

/** A requirement belonging to a project. */
@Entity
@Data
@Table(name = "requirements", indexes = @Index(name = "idx_requirements_project", columnList = "projectId"))
public class Requirement {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(unique = true, nullable = false)
    private String code; // e.g. REQ-1042, auto-generated

    @Column(nullable = false)
    private String projectId;

    // Denormalized for display; refreshed from the project on every save.
    private String projectCode;
    private String projectName;
    private String companyName;

    @Column(nullable = false, length = 200)
    private String title;

    @Column(columnDefinition = "TEXT")
    private String description;

    /** P0 (blocker) .. P3 (low) */
    @Column(nullable = false, length = 2)
    private String priority;

    /** Draft | In Review | Approved | Declined */
    @Column(nullable = false, length = 20)
    private String status;

    /** Who asked for it: a customer, team or person. Free text. */
    @Column(length = 200)
    private String source;

    private LocalDate targetDate;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<String> acceptanceCriteria;

    /**
     * Verification state keyed by the criterion's exact text: {"verifiedAt": "...", "note": "..."}.
     * Keyed by text so reordering keeps verification but rewording a criterion clears it.
     * Server-managed: never read from request bodies; exposed through {@link #getCriteria()}.
     */
    @JsonIgnore
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Map<String, Object>> criteriaVerifications;

    /** Read model: each criterion with its verification state, in display order. */
    @Transient
    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    public List<Map<String, Object>> getCriteria() {
        List<Map<String, Object>> out = new ArrayList<>();
        List<String> ac = acceptanceCriteria == null ? List.of() : acceptanceCriteria;
        for (int i = 0; i < ac.size(); i++) {
            Map<String, Object> v = criteriaVerifications == null ? null : criteriaVerifications.get(ac.get(i));
            Map<String, Object> c = new LinkedHashMap<>();
            c.put("index", i);
            c.put("text", ac.get(i));
            c.put("verified", v != null);
            c.put("verifiedAt", v == null ? null : v.get("verifiedAt"));
            c.put("note", v == null ? null : v.get("note"));
            out.add(c);
        }
        return out;
    }

    @Transient
    @JsonProperty(access = JsonProperty.Access.READ_ONLY)
    public int getVerifiedCount() {
        if (acceptanceCriteria == null || criteriaVerifications == null) return 0;
        return (int) acceptanceCriteria.stream().filter(criteriaVerifications::containsKey).count();
    }

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
