package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemEstimateVote;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

public interface WorkItemEstimateVoteRepository extends JpaRepository<WorkItemEstimateVote, String> {
    List<WorkItemEstimateVote> findByWorkItemIdOrderByCreatedAtAsc(String workItemId);
    Optional<WorkItemEstimateVote> findByWorkItemIdAndVoterId(String workItemId, String voterId);
    void deleteByWorkItemId(String workItemId);

    @Modifying
    @Query("delete from WorkItemEstimateVote v where v.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
