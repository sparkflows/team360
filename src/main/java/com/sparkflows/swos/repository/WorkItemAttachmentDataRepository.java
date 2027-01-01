package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemAttachmentData;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface WorkItemAttachmentDataRepository extends JpaRepository<WorkItemAttachmentData, String> {
    // Run these BEFORE deleting the attachment rows they look up.
    @Modifying
    @Query("delete from WorkItemAttachmentData d where d.id in (select a.id from WorkItemAttachment a where a.workItemId = :workItemId)")
    int deleteForWorkItem(String workItemId);

    @Modifying
    @Query("delete from WorkItemAttachmentData d where d.id in (select a.id from WorkItemAttachment a where a.workItemId in "
            + "(select w.id from WorkItem w where w.projectId = :projectId))")
    int deleteForProject(String projectId);
}
