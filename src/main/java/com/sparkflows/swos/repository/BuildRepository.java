package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Build;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface BuildRepository extends JpaRepository<Build, String> {
    List<Build> findAllByOrderByCreatedAtDesc();
    List<Build> findByProjectIdOrderByCreatedAtDesc(String projectId);
    void deleteByProjectId(String projectId);
}
