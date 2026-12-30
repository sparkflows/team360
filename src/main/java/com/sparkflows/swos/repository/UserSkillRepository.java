package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.UserSkill;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface UserSkillRepository extends JpaRepository<UserSkill, String> {
    Optional<UserSkill> findByUserIdAndSkillId(String userId, String skillId);
    void deleteBySkillId(String skillId);
}
