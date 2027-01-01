package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** A unit of delivery work (task, story, bug…) in a project, optionally broken out of a requirement. */
@Entity
@Data
@Table(name = "work_items", indexes = {
        @Index(name = "idx_work_items_project", columnList = "projectId"),
        @Index(name = "idx_work_items_requirement", columnList = "requirementId"),
        @Index(name = "idx_work_items_build", columnList = "foundInBuildId")
})
public class WorkItem {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(unique = true, nullable = false)
    private String code; // e.g. WI-1042, auto-generated

    @Column(nullable = false)
    private String projectId;
    // Denormalized for display; refreshed on every save.
    private String projectCode;
    private String projectName;

    private String requirementId;
    private String requirementCode;

    @Column(nullable = false, length = 200)
    private String title;

    @Column(columnDefinition = "TEXT")
    private String description;

    /** Task, Story, Bug, or a type configured under Administration → Work Item Types. */
    @Column(nullable = false, length = 60)
    private String type;

    /** To Do | In Progress | In Review | Blocked | Done */
    @Column(nullable = false, length = 20)
    private String status;

    /** P0 (blocker) .. P3 (low) */
    @Column(nullable = false, length = 2)
    private String priority;

    private String assigneeId;
    private String assigneeName;

    private Double estimateHours;
    private Double loggedHours;
    /** Optional planned start; with dueDate it gives the item's bar on the timeline. */
    /** Milestone in the same project (set only via the milestones API; cleared when the item changes project). */
    private String milestoneId;

    /** Who logged it and the build it was found in. Set only when a bug is logged on a build; see BuildService. */
    private String reporterId;
    private String reporterName;
    private String foundInBuildId;

    /**
     * A standing non-project activity (meetings, team building, …) that anyone can log time against. Lives in the
     * built-in "General Activities" project, is managed in Administration → General Activities, and is left out of
     * planning views (work item lists, capacity, dashboard counts). Null = false.
     */
    private Boolean general;

    /** Company tracker: the plan area it's under and the Monday it was first planned for. Null = not in the plan. Set only via the tracker. */
    private String areaId;
    private LocalDate planWeek;

    private LocalDate startDate;
    private LocalDate dueDate;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
    /** Set when the item moves to Done; cleared if it is reopened. */
    private LocalDateTime completedAt;
}
