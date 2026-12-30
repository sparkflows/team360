package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** A dated delivery checkpoint in a project. Work items link to it via WorkItem.milestoneId. */
@Entity
@Data
@Table(name = "milestones", indexes = @Index(name = "idx_milestone_project", columnList = "projectId"))
public class Milestone {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String projectId;

    @Column(nullable = false, length = 120)
    private String name;

    @Column(length = 1000)
    private String description;

    @Column(nullable = false)
    private LocalDate targetDate;

    /** Set when someone marks it reached; null while open. */
    private LocalDateTime reachedAt;
    private String reachedByName;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
