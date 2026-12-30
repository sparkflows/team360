package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemMember;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.util.List;
import java.util.Optional;

public interface WorkItemMemberRepository extends JpaRepository<WorkItemMember, String> {
    List<WorkItemMember> findByWorkItemIdOrderByAddedAtAsc(String workItemId);
    List<WorkItemMember> findByUserId(String userId);
    Optional<WorkItemMember> findByWorkItemIdAndUserId(String workItemId, String userId);

    @Transactional
    void deleteByWorkItemId(String workItemId);

    @Transactional
    void deleteByUserId(String userId);

    @Modifying
    @Transactional
    @Query("delete from WorkItemMember m where m.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
