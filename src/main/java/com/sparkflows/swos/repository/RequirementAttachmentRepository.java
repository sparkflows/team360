package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.RequirementAttachment;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.Collection;
import java.util.List;

public interface RequirementAttachmentRepository extends JpaRepository<RequirementAttachment, String> {
    // The requirement's own files, without those posted in comments.
    List<RequirementAttachment> findByRequirementIdAndCommentIdIsNullOrderByCreatedAtAsc(String requirementId);

    List<RequirementAttachment> findByCommentIdInOrderByCreatedAtAsc(Collection<String> commentIds);
    long countByRequirementIdAndCommentIdIsNull(String requirementId);

    @Modifying
    @Query("delete from RequirementAttachment a where a.requirementId = :requirementId")
    int deleteForRequirement(String requirementId);

    @Modifying
    @Query("delete from RequirementAttachment a where a.requirementId in (select r.id from Requirement r where r.projectId = :projectId)")
    int deleteForProject(String projectId);
}
