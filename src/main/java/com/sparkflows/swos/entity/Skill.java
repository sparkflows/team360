package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A competency in the catalog (e.g. "Kafka", "Angular"). Matched to project tech tags by name, case-insensitively. */
@Entity
@Data
@Table(name = "skills", uniqueConstraints = @UniqueConstraint(name = "uk_skill_name", columnNames = "name"))
public class Skill {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 80)
    private String name;

    @Column(length = 60)
    private String category;

    @Column(length = 500)
    private String description;

    /** Inactive skills stay on people's profiles but are hidden from the matrix by default. */
    private boolean active = true;

    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
