package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** Tells one person about a comment, work assigned to them, or leave and timesheets (one to decide, or what happened to their own). */
@Entity
@Data
@org.hibernate.annotations.DynamicUpdate   // marking one read must not undo the mailer's change to emailNextAt
@Table(name = "notifications", indexes = {
        @Index(name = "idx_notification_user", columnList = "userId, createdAt"),
        @Index(name = "idx_notification_comment", columnList = "commentId"),
        @Index(name = "idx_notification_email", columnList = "emailNextAt"),
        @Index(name = "idx_notification_subject", columnList = "subjectId")})
public class Notification {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    /** Who it's for. */
    @Column(nullable = false)
    private String userId;

    /** COMMENT | ASSIGNED | LEAVE_REQUEST (to approvers) | LEAVE_APPROVED | LEAVE_REJECTED | LEAVE_RECORDED | LEAVE_REMOVED (to its owner)
     *  | TIMESHEET_SUBMITTED (to approvers) | TIMESHEET_APPROVED | TIMESHEET_REJECTED | TIMESHEET_REOPENED
     *  | TIMESHEET_MISSING (to its owner) | JOB_MISSED (to the job's owner, later the managers). */
    @Column(nullable = false, length = 20)
    private String kind;

    /** Why they got it: assigned | member | commented | lead | sponsor | approver | owner. */
    @Column(nullable = false, length = 20)
    private String reason;

    /** What it is about: "requirement", "workItem", "leave", "timesheet" or "job". */
    @Column(nullable = false, length = 20)
    private String subjectType;
    @Column(nullable = false)
    private String subjectId;
    private String subjectCode;
    @Column(length = 500)
    private String subjectTitle;
    /** Timesheets only: the Monday of the week, to link to it. */
    private java.time.LocalDate weekStart;
    /** Null for leave and timesheets. */
    private String projectId;
    /** Only for comments; the notification goes when the comment does. */
    private String commentId;
    /** Above 1 when one action (bulk edit, import) assigned several items: the subject is the first of them. */
    @Column(nullable = false)
    private int itemCount = 1;
    private String actorName;
    @Column(length = 200)
    private String preview;

    private LocalDateTime createdAt;
    /** Null while unread. */
    private LocalDateTime readAt;

    /** When to email it (see NotificationMailer); null when there's nothing to send. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private LocalDateTime emailNextAt;
}
