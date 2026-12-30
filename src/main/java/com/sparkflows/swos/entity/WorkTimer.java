package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/**
 * Someone's running (or paused) stopwatch on a work item: at most one per person. Stopping it logs the measured time
 * as a normal time entry; the timer row is then removed.
 */
@Entity
@Data
@Table(name = "work_timers", uniqueConstraints = @UniqueConstraint(name = "uk_work_timer_user", columnNames = "userId"))
public class WorkTimer {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false)
    private String userId;

    @Column(nullable = false)
    private String workItemId;

    @Column(length = 500)
    private String note;

    /** The activity to log it as, when the project uses activities. */
    private String activityId;

    /** When it was first started: the time is logged on this day. */
    @Column(nullable = false)
    private LocalDateTime startedAt;

    /** Set while running; null while paused. */
    private LocalDateTime runningSince;

    /** Seconds counted before the current run (sum of earlier runs). */
    @Column(nullable = false)
    private long accumulatedSeconds;
}
