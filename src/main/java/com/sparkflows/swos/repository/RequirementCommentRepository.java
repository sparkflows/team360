package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.RequirementComment;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;

public interface RequirementCommentRepository extends JpaRepository<RequirementComment, String> {
    List<RequirementComment> findByRequirementIdOrderByCreatedAtAsc(String requirementId);
    void deleteByRequirementId(String requirementId);

    @Query("select c from RequirementComment c where c.requirementId in (select r.id from Requirement r where r.projectId = :projectId) order by c.createdAt desc")
    List<RequirementComment> findForProject(String projectId, Pageable page);

    @Modifying
    @Query("delete from RequirementComment c where c.requirementId in (select r.id from Requirement r where r.projectId = :projectId)")
    int deleteForProject(String projectId);
}
