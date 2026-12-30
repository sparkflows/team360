package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** One time a recurring job was done. One per job and day. */
@Entity
@Data
@Table(name = "recurring_runs", uniqueConstraints = @UniqueConstraint(name = "uk_recurring_run", columnNames = {"jobId", "date"}))
public class RecurringRun {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String jobId;
    @Column(nullable = false)
    private LocalDate date;
    @Column(nullable = false)
    private boolean ok;
    @Column(length = 1000)
    private String note;
    private String byId;
    private String byName;
    private LocalDateTime at;
}
