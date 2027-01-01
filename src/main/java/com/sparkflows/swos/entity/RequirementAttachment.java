package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A file (screenshot, image, document) attached to a requirement. The bytes live in {@link RequirementAttachmentData}. */
@Entity
@Data
@Table(name = "requirement_attachments", indexes = {@Index(name = "idx_req_attachments_req", columnList = "requirementId, createdAt"),
        @Index(name = "idx_req_attachments_comment", columnList = "commentId")})
public class RequirementAttachment {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String requirementId;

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
