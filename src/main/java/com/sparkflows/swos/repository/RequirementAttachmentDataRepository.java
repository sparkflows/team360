package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.RequirementAttachmentData;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface RequirementAttachmentDataRepository extends JpaRepository<RequirementAttachmentData, String> {
    // Run these BEFORE deleting the attachment rows they look up.
    @Modifying
    @Query("delete from RequirementAttachmentData d where d.id in (select a.id from RequirementAttachment a where a.requirementId = :requirementId)")
    int deleteForRequirement(String requirementId);

    @Modifying
    @Query("delete from RequirementAttachmentData d where d.id in (select a.id from RequirementAttachment a where a.requirementId in "
            + "(select r.id from Requirement r where r.projectId = :projectId))")
    int deleteForProject(String projectId);
}
