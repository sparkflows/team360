package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemAttachment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;

public interface WorkItemAttachmentRepository extends JpaRepository<WorkItemAttachment, String> {
    // The work item's own files, without those posted in comments.
    List<WorkItemAttachment> findByWorkItemIdAndCommentIdIsNullOrderByCreatedAtAsc(String workItemId);
    List<WorkItemAttachment> findByWorkItemIdInAndCommentIdIsNull(Collection<String> workItemIds);
    List<WorkItemAttachment> findByCommentIdInOrderByCreatedAtAsc(Collection<String> commentIds);
    long countByWorkItemIdAndCommentIdIsNull(String workItemId);

    @Modifying
    @Query("delete from WorkItemAttachment a where a.workItemId = :workItemId")
    int deleteForWorkItem(String workItemId);

    @Modifying
    @Query("delete from WorkItemAttachment a where a.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
