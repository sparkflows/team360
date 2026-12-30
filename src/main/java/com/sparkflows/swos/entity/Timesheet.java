package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

/**
 * One person's week (Monday–Sunday) of logged time and where it is in approval: Draft → Submitted → Approved, or
 * Rejected (editable again). While Submitted or Approved, that person's time entries in the week are locked.
 * A week with no row yet is an implicit Draft.
 */
@Entity
@Data
@Table(name = "timesheets",
        uniqueConstraints = @UniqueConstraint(name = "uk_timesheet_user_week", columnNames = {"userId", "weekStart"}),
        indexes = @Index(name = "idx_timesheet_status", columnList = "status"))
public class Timesheet {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String userId;
    private String userName;

    /** Always a Monday. */
    @Column(nullable = false)
    private LocalDate weekStart;

    /** Draft | Submitted | Approved | Rejected */
    @Column(nullable = false, length = 20)
    private String status;

    /** Hours at submission time. */
    private Double totalHours;

    private LocalDateTime submittedAt;
    @Column(length = 1000)
    private String submitNote;

    private String decidedById;
    private String decidedByName;
    private LocalDateTime decidedAt;
    @Column(length = 1000)
    private String decisionNote;

    /** The entries as submitted: [{workItemId, code, title, projectCode, projectName, date, hours, note}]. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<Map<String, Object>> snapshot = new ArrayList<>();

    /** Audit trail, oldest first: [{at, action, byId, byName, note}]. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<Map<String, Object>> trail = new ArrayList<>();

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
