package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * A kind of work time can be logged as (Coding, Bug fixing, Test planning…), grouped by category. A project picks the ones
 * its team may use (Project.activityIds). Archived ones aren't offered to more projects; projects using them keep them.
 */
@Entity
@Data
@Table(name = "work_activities")
public class WorkActivity {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 80)
    private String name;

    @Column(nullable = false, length = 60)
    private String category;

    @Column(length = 500)
    private String description;

    @Column(nullable = false)
    private boolean active = true;

    private LocalDateTime createdAt;
}
