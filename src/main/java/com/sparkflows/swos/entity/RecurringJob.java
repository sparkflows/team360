package com.sparkflows.swos.entity;

import com.fasterxml.jackson.annotation.JsonIgnore;
import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDate;
import java.time.LocalDateTime;

/** Something that has to be done again and again: a deployment, a security scan, checking an inbox. */
@Entity
@Data
@Table(name = "recurring_jobs")
public class RecurringJob {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 200)
    private String title;
    private String areaId;

    private String ownerId;
    private String ownerName;
    private String backupId;
    private String backupName;

    /** Every {@code everyCount} {@code everyUnit}s (day, week or month). */
    @Column(nullable = false)
    private int everyCount;
    @Column(nullable = false, length = 10)
    private String everyUnit;

    @Column(length = 1000)
    private String link;
    @Column(columnDefinition = "TEXT")
    private String note;
    @Column(nullable = false)
    private boolean active;

    /** First due date, used until it has been done once. */
    @Column(nullable = false)
    private LocalDate startsOn;
    /** From the latest run; kept here so lists don't need the history. */
    private LocalDate lastRunOn;
    private Boolean lastOk;

    /** The due dates the owner and the managers were last told about, so each miss is reported once. */
    @JsonIgnore
    private LocalDate remindedFor;
    @JsonIgnore
    private LocalDate escalatedFor;

    private LocalDateTime createdAt;
}
