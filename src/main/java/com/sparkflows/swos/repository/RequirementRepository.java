package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Requirement;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;
import java.util.Optional;

public interface RequirementRepository extends JpaRepository<Requirement, String> {
    List<Requirement> findAllByOrderByCreatedAtDesc();

    List<Requirement> findByProjectIdOrderByCreatedAtDesc(String projectId);

    Optional<Requirement> findByCode(String code);

    boolean existsByCode(String code);

    void deleteByProjectId(String projectId);
}
