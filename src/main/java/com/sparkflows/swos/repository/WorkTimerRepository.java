package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkTimer;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface WorkTimerRepository extends JpaRepository<WorkTimer, String> {
    Optional<WorkTimer> findByUserId(String userId);
    boolean existsByActivityId(String activityId);
}
