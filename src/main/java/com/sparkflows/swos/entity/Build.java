package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A build handed to QA. Bugs found while testing it are work items linked by WorkItem.foundInBuildId. */
@Entity
@Data
@Table(name = "builds", indexes = @Index(name = "idx_builds_project", columnList = "projectId"))
public class Build {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String projectId;

    /** e.g. 3.2.0-rc1. Unique per project and environment (checked in BuildService). */
    @Column(nullable = false, length = 80)
    private String version;

    /** Where it was tested, e.g. Staging. */
    @Column(length = 80)
    private String environment;

    /** Branch, tag or commit it was built from. */
    @Column(length = 200)
    private String sourceRef;

    @Column(columnDefinition = "TEXT")
    private String notes;

    /** Testing | Passed | Rejected */
    @Column(nullable = false, length = 20)
    private String status;

    private String createdById;
    private String createdByName;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
