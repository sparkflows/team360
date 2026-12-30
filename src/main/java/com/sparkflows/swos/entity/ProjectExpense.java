package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;

/** A single actual spend entry recorded against a project's budget. */
@Entity
@Data
@Table(name = "project_expenses", indexes = @Index(name = "idx_project_expenses_project", columnList = "projectId"))
public class ProjectExpense {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String projectId;

    @Column(nullable = false)
    private LocalDate date;

    /** Money: exact decimal, never floating point. */
    @Column(nullable = false, precision = 15, scale = 2)
    private BigDecimal amount;

    @Column(nullable = false)
    private String category;

    private String vendor;

    @Column(length = 500)
    private String description;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
