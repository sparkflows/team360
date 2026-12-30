package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** A person's proficiency in a skill: 1 Novice, 2 Developing, 3 Proficient, 4 Advanced, 5 Expert. */
@Entity
@Data
@Table(name = "user_skills",
        uniqueConstraints = @UniqueConstraint(name = "uk_user_skill", columnNames = {"userId", "skillId"}),
        indexes = @Index(name = "idx_user_skill_skill", columnList = "skillId"))
public class UserSkill {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String userId;

    @Column(nullable = false)
    private String skillId;

    @Column(nullable = false)
    private int level;

    @Column(length = 500)
    private String note;

    private String ratedById;
    private String ratedByName;
    private LocalDateTime updatedAt;
}
