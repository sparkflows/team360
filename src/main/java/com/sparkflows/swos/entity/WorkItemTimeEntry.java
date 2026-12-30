package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** Hours someone spent on a work item on a given day. Adds to the item's loggedHours. */
@Entity
@Data
@Table(name = "work_item_time_entries", indexes = @Index(name = "idx_wi_time_item", columnList = "workItemId, date"))
public class WorkItemTimeEntry {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String workItemId;

    private String userId;
    private String userName;

    @Column(nullable = false)
    private LocalDate date;

    @Column(nullable = false)
    private Double hours;

    @Column(length = 500)
    private String note;

    /** What kind of work it was (WorkActivity), when the project uses activities. Name and category are copies, kept up to date on rename. */
    private String activityId;
    private String activityName;
    private String activityCategory;

    private LocalDateTime createdAt;
}
