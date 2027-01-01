package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItem;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;

public interface WorkItemRepository extends JpaRepository<WorkItem, String> {
    List<WorkItem> findAllByOrderByCreatedAtDesc();
    List<WorkItem> findByProjectIdOrderByCreatedAtDesc(String projectId);
    List<WorkItem> findByRequirementIdOrderByCreatedAtDesc(String requirementId);
    Optional<WorkItem> findByCode(String code);
    List<WorkItem> findByAssigneeId(String assigneeId);
    boolean existsByCode(String code);
    void deleteByProjectId(String projectId);

    /** Deleting a requirement keeps its work items but unlinks them. */
    @Modifying
    @Query("update WorkItem w set w.requirementId = null, w.requirementCode = null where w.requirementId = :requirementId")
    int unlinkRequirement(String requirementId);

    List<WorkItem> findByFoundInBuildIdIn(java.util.Collection<String> buildIds);

    /** Deleting a build keeps its bugs but unlinks them. */
    @Modifying
    @Query("update WorkItem w set w.foundInBuildId = null where w.foundInBuildId = :buildId")
    int unlinkBuild(String buildId);

    java.util.List<WorkItem> findByPlanWeekIsNotNull();
    long countByAreaId(String areaId);
}
