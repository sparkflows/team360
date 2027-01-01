package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A file (usually a bug's screenshot) attached to a work item. The bytes live in {@link WorkItemAttachmentData}. */
@Entity
@Data
@Table(name = "work_item_attachments", indexes = {@Index(name = "idx_wi_attachments_item", columnList = "workItemId, createdAt"),
        @Index(name = "idx_wi_attachments_comment", columnList = "commentId")})
public class WorkItemAttachment {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String workItemId;

    /** Set when it was posted in a comment: it then shows only there, and goes when the comment does. */
    private String commentId;

    @Column(nullable = false, length = 255)
    private String fileName;

    @Column(nullable = false, length = 150)
    private String contentType;

    private long sizeBytes;

    private String uploadedById;
    private String uploadedByName;

    private LocalDateTime createdAt;
}
