package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.PlanArea;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.List;

public interface PlanAreaRepository extends JpaRepository<PlanArea, String> {
    List<PlanArea> findAllByOrderByPositionAscNameAsc();
}
