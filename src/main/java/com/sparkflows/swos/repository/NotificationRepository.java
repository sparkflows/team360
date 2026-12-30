package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Notification;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface NotificationRepository extends JpaRepository<Notification, String> {
    List<Notification> findByUserIdOrderByCreatedAtDesc(String userId, Pageable page);
    long countByUserIdAndReadAtIsNull(String userId);
    Optional<Notification> findByIdAndUserId(String id, String userId);

    @Modifying
    @Transactional
    @Query("update Notification n set n.readAt = :now where n.userId = :userId and n.readAt is null")
    int markAllRead(String userId, LocalDateTime now);

    // ---------- email (NotificationMailer) ----------

    List<Notification> findByEmailNextAtLessThanEqualOrderByCreatedAtAsc(LocalDateTime now, Pageable page);

    @Modifying
    @Transactional
    @Query("update Notification n set n.emailNextAt = :at where n.id in :ids")
    int setEmailNextAt(List<String> ids, LocalDateTime at);

    @Modifying
    @Transactional
    @Query("update Notification n set n.emailNextAt = :until where n.id in :ids and n.emailNextAt <= :now")
    int claimEmails(List<String> ids, LocalDateTime now, LocalDateTime until);

    @Modifying
    @Transactional
    @Query("update Notification n set n.emailNextAt = null where n.emailNextAt is not null and n.createdAt < :before")
    int dropOldEmails(LocalDateTime before);

    @Transactional
    void deleteByCommentId(String commentId);

    // These look the rows up first and delete by id. Deleting by subject directly makes MySQL lock the index gap around it even
    // when nothing matches, so people submitting at the same moment would deadlock on the inserts that follow.

    /** A notification covering several items outlives any one of them. */
    default void deleteBySubjectId(String subjectId) { deleteIds(idsOf(subjectId)); }

    /** Drops unread ones that no longer apply (reassigned, already decided); read ones stay as history. */
    default void deleteStale(String subjectId, String kind) { deleteIds(staleIds(subjectId, kind)); }

    default void deleteStaleFor(String subjectId, String userId, String kind) { deleteIds(staleIdsFor(subjectId, userId, kind)); }

    default void deleteUnread(String userId, String kind, String reason) { deleteIds(unreadIds(userId, kind, reason)); }

    @Query("select n.id from Notification n where n.userId = :userId and n.kind = :kind and n.reason = :reason and n.readAt is null")
    List<String> unreadIds(String userId, String kind, String reason);

    private void deleteIds(List<String> ids) { if (!ids.isEmpty()) deleteByIds(ids); }

    @Query("select n.id from Notification n where n.subjectId = :subjectId and n.itemCount = 1")
    List<String> idsOf(String subjectId);

    @Query("select n.id from Notification n where n.subjectId = :subjectId and n.kind = :kind and n.readAt is null and n.itemCount = 1")
    List<String> staleIds(String subjectId, String kind);

    @Query("select n.id from Notification n where n.subjectId = :subjectId and n.userId = :userId and n.kind = :kind and n.readAt is null and n.itemCount = 1")
    List<String> staleIdsFor(String subjectId, String userId, String kind);

    @Modifying
    @Transactional
    @Query("delete from Notification n where n.id in :ids")
    int deleteByIds(List<String> ids);

    @Transactional
    void deleteByUserId(String userId);

    /** Run before the project's requirements and work items are deleted: it looks them up (they may have moved here). */
    @Modifying
    @Transactional
    @Query("delete from Notification n where n.projectId = :projectId or n.subjectId in (select r.id from Requirement r where r.projectId = :projectId) or n.subjectId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
