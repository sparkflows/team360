package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Milestone;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface MilestoneRepository extends JpaRepository<Milestone, String> {
    List<Milestone> findByProjectIdOrderByTargetDateAsc(String projectId);
    void deleteByProjectId(String projectId);
}
