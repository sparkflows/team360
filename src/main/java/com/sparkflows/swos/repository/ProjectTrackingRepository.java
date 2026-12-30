package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.ProjectTracking;
import org.springframework.data.jpa.repository.JpaRepository;


public interface ProjectTrackingRepository extends JpaRepository<ProjectTracking, String> {
    
}
