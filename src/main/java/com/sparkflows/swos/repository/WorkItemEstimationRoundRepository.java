package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemEstimationRound;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface WorkItemEstimationRoundRepository extends JpaRepository<WorkItemEstimationRound, String> {
    @Modifying
    @Query("delete from WorkItemEstimationRound r where r.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
