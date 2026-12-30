package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** One person's planning-poker estimate (hours) for a work item. Hidden from others until the round is revealed. */
@Entity
@Data
@Table(name = "work_item_estimate_votes",
        uniqueConstraints = @UniqueConstraint(name = "uk_wi_vote", columnNames = {"workItemId", "voterId"}),
        indexes = @Index(name = "idx_wi_vote_item", columnList = "workItemId"))
public class WorkItemEstimateVote {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String workItemId;

    @Column(nullable = false)
    private String voterId;
    private String voterName;

    @Column(nullable = false)
    private Double hours;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
