package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDateTime;
import java.util.Map;

/**
 * Append-only audit entry for something that happened on a project.
 * Written in the same transaction as the change it describes.
 */
@Entity
@Data
@Table(name = "project_activity", indexes = {
        @Index(name = "idx_project_activity_project_at", columnList = "projectId, at"),
        @Index(name = "idx_project_activity_subject_at", columnList = "subjectId, at")
})
public class ProjectActivity {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String projectId;

    @Column(nullable = false)
    private LocalDateTime at;

    /** e.g. EXPENSE_CREATED, EXPENSE_UPDATED, EXPENSE_DELETED */
    @Column(nullable = false, length = 64)
    private String type;

    /** Id of the thing acted on (e.g. the expense id); kept even after it is deleted. */
    private String subjectId;

    /** Who made the change, when known. The API has no authenticated user yet, so this is null for now. */
    private String actor;

    @Column(nullable = false, length = 500)
    private String summary;

    /**
     * Structured detail. For creates/deletes: {"expense": {...snapshot}}.
     * For updates: {"changes": {field: {"from": x, "to": y}}, "expense": {...snapshot after}}.
     */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> details;
}
