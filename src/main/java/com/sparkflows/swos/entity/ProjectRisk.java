package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** A project risk register entry. Exposure (score) = probability × impact, both 1–5. */
@Entity
@Data
@Table(name = "project_risks", indexes = @Index(name = "idx_risk_project", columnList = "projectId"))
public class ProjectRisk {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String projectId;

    /** Short code per project, e.g. R-3. */
    private Integer number;

    @Column(nullable = false, length = 200)
    private String title;

    @Column(length = 2000)
    private String description;

    /** Schedule | Budget | Scope | Technical | Resource | External | Other */
    @Column(length = 20)
    private String category;

    private int probability;
    private int impact;

    /** Open | Mitigating | Accepted | Closed */
    @Column(length = 12)
    private String status;

    private String ownerId;
    private String ownerName;

    @Column(length = 2000)
    private String mitigation;

    /** When it should next be reviewed. */
    private LocalDate reviewDate;

    /** Optional: the milestone it threatens. */
    private String milestoneId;

    private String createdByName;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
    private LocalDateTime closedAt;
}
