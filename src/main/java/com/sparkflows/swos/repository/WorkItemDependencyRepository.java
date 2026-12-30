package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemDependency;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface WorkItemDependencyRepository extends JpaRepository<WorkItemDependency, String> {
    List<WorkItemDependency> findByBlockedId(String blockedId);
    List<WorkItemDependency> findByBlockerId(String blockerId);
    List<WorkItemDependency> findByBlockedIdIn(java.util.Collection<String> blockedIds);
    List<WorkItemDependency> findByBlockerIdIn(java.util.Collection<String> blockerIds);
    boolean existsByBlockerIdAndBlockedId(String blockerId, String blockedId);

    @Modifying
    @Query("delete from WorkItemDependency d where d.blockerId = :itemId or d.blockedId = :itemId")
    int deleteForItem(String itemId);

    /** Edges touching any work item of the project (including cross-project ones). */
    @Modifying
    @Query("delete from WorkItemDependency d where d.blockerId in (select w.id from WorkItem w where w.projectId = :projectId)"
            + " or d.blockedId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
