package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.ProjectRisk;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface ProjectRiskRepository extends JpaRepository<ProjectRisk, String> {
    List<ProjectRisk> findByProjectId(String projectId);
    void deleteByProjectId(String projectId);
}
