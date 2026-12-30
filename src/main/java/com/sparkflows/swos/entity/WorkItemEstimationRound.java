package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** Planning-poker round state for a work item (one row per item that has been voted on). */
@Entity
@Data
@Table(name = "work_item_estimation_rounds")
public class WorkItemEstimationRound {
    @Id
    private String workItemId;

    private boolean revealed;
    private LocalDateTime revealedAt;

    /** Set when an estimate is accepted from this round. */
    private Double acceptedHours;
    private LocalDateTime acceptedAt;
    private String acceptedByName;

    private LocalDateTime updatedAt;
}
