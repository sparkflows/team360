package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Project;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface ProjectRepository extends JpaRepository<Project, String> {
    boolean existsByCode(String code);

    Optional<Project> findByCode(String code);
}
