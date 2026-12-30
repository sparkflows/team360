package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Skill;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface SkillRepository extends JpaRepository<Skill, String> {
    Optional<Skill> findByNameIgnoreCase(String name);
}
