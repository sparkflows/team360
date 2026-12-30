package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/**
 * A person's time off (vacation, sick, …), whole days, inclusive. Pending → Approved / Rejected. Only Approved leave
 * counts as days off (capacity, timesheet standard, targets).
 */
@Entity
@Data
@Table(name = "personal_leave", indexes = @Index(name = "idx_leave_user", columnList = "userId"))
public class PersonalLeave {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String userId;

    @Column(nullable = false)
    private LocalDate startDate;

    @Column(nullable = false)
    private LocalDate endDate;

    /** vacation | sick | personal | late | break | other */
    @Column(nullable = false, length = 20)
    private String type;

    /**
     * Part-day leave (arriving late, a personal break): hours on the single day startDate (= endDate), less than a
     * working day. Null = whole days from startDate to endDate.
     */
    private Double hours;

    @Column(length = 500)
    private String note;

    /** Pending | Approved | Rejected (null on old rows = Approved). */
    @Column(length = 12)
    private String status;

    private String decidedById;
    private String decidedByName;
    private LocalDateTime decidedAt;

    @Column(length = 500)
    private String decisionNote;

    private String createdById;
    private String createdByName;
    private LocalDateTime createdAt;
    private LocalDateTime updatedAt;
}
