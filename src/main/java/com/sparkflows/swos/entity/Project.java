package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

@Entity
@Data
@Table(name = "projects")
public class Project {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(unique = true)
    private String code; // e.g. PRJ-1001, auto-generated

    @Column(nullable = false)
    private String name;

    private String companyId;
    private String companyName;

    private String sponsorId;
    private String sponsorName;

    private String tier; // T1 | T2 | T3

    @Column(columnDefinition = "TEXT")
    private String description;

    private String methodology; // Scrum | Kanban | Hybrid
    private Integer sprintWeeks;

    private LocalDate startDate;
    private LocalDate endDate;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<String> techTags;

    private Double budget;
    private String accountingModel;
    private Integer estimatedHours;
    private Double overrunThresholdPercent;

    // [{id, name}] of squads bound to the project
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<Map<String, Object>> teams;

    /** Activities (WorkActivity ids) the team may log time as. With any set, every time entry must name one of them. */
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<String> activityIds;

    private String status; // Draft | Active

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;

    /** Total of recorded expenses. Computed on read, never stored or accepted from clients. */
    @Transient
    private BigDecimal spent;
}
