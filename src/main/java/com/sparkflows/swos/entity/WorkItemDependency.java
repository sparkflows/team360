package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** "blocker must finish before blocked can": a directed edge between two work items. */
@Entity
@Data
@Table(name = "work_item_dependencies",
        uniqueConstraints = @UniqueConstraint(name = "uk_wi_dep_pair", columnNames = {"blockerId", "blockedId"}),
        indexes = { @Index(name = "idx_wi_dep_blocker", columnList = "blockerId"), @Index(name = "idx_wi_dep_blocked", columnList = "blockedId") })
public class WorkItemDependency {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String blockerId;

    @Column(nullable = false)
    private String blockedId;

    private String createdById;
    private String createdByName;
    private LocalDateTime createdAt;
}
