package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

@Entity
@Data
@Table(name = "work_item_comments", indexes = @Index(name = "idx_wi_comments_item", columnList = "workItemId, createdAt"))
public class WorkItemComment {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String workItemId;

    /** From the caller's token (unsigned placeholder auth; see CurrentUserResolver). */
    private String authorId;
    private String authorName;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String body;

    private LocalDateTime createdAt;

    /** Files posted with it; filled in by the service. */
    @Transient
    private List<WorkItemAttachment> files = List.of();
}
