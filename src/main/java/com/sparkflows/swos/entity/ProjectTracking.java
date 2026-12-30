package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * What the company tracker follows about a project, beside the project's own details. People can be a user (id and name)
 * or just a name, e.g. imported from the old Excel tracker for someone who has no account.
 */
@Entity
@Data
@Table(name = "project_tracking")
public class ProjectTracking {
    @Id
    private String projectId;

    /** POC | Customer | Internal */
    @Column(length = 20)
    private String kind;
    @Column(length = 60)
    private String region;

    private String managerId;
    private String managerName;
    private String leadId;
    private String leadName;
    private String reviewerId;
    private String reviewerName;

    /** Green | Yellow | Red, or null when nobody has said. */
    @Column(length = 10)
    private String health;
    @Column(columnDefinition = "TEXT")
    private String nextStep;
    /** Finished or dropped: off the board. */
    private Boolean closed;

    /** Last time someone confirmed the above, even if nothing changed. */
    private LocalDateTime updatedAt;
    private String updatedByName;
}
