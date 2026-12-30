package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * Someone "working on" a work item besides (or as well as) its assignee: e.g. everyone swarming a production incident.
 * Members see the item in their own My Work, timesheet and timer pickers so they can log time on it.
 */
@Entity
@Data
@Table(name = "work_item_members",
        uniqueConstraints = @UniqueConstraint(name = "uk_wi_member", columnNames = {"workItemId", "userId"}),
        indexes = @Index(name = "idx_wi_member_user", columnList = "userId"))
public class WorkItemMember {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String workItemId;

    @Column(nullable = false)
    private String userId;

    private String userName;
    private String addedById;
    private String addedByName;
    private LocalDateTime addedAt;
}
