package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemComment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface WorkItemCommentRepository extends JpaRepository<WorkItemComment, String> {
    List<WorkItemComment> findByWorkItemIdOrderByCreatedAtAsc(String workItemId);
    void deleteByWorkItemId(String workItemId);
    List<WorkItemComment> findByAuthorIdAndCreatedAtAfter(String authorId, java.time.LocalDateTime after);

    @Query("select c from WorkItemComment c where c.workItemId in (select w.id from WorkItem w where w.projectId = :projectId) order by c.createdAt desc")
    List<WorkItemComment> findForProject(String projectId, org.springframework.data.domain.Pageable page);

    @Modifying
    @Query("delete from WorkItemComment c where c.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
