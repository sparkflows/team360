package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;
import java.util.List;

/** A remark on a requirement. */
@Entity
@Data
@Table(name = "requirement_comments", indexes = @Index(name = "idx_req_comments_req", columnList = "requirementId, createdAt"))
public class RequirementComment {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String requirementId;

    private String authorId;
    private String authorName;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String body;

    private LocalDateTime createdAt;

    /** Files posted with it; filled in by the service. */
    @Transient
    private List<RequirementAttachment> files = List.of();
}
