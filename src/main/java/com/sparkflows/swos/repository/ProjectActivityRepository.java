package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.ProjectActivity;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ProjectActivityRepository extends JpaRepository<ProjectActivity, String> {
    List<ProjectActivity> findByProjectIdOrderByAtDesc(String projectId, Pageable pageable);

    List<ProjectActivity> findBySubjectIdOrderByAtDesc(String subjectId, Pageable pageable);

    void deleteByProjectId(String projectId);

    List<ProjectActivity> findTop20ByOrderByAtDesc();

    List<ProjectActivity> findBySubjectIdInAndAtAfter(java.util.Collection<String> subjectIds, java.time.LocalDateTime after);
}
