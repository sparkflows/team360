package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.RecurringJob;
import org.springframework.data.jpa.repository.JpaRepository;


public interface RecurringJobRepository extends JpaRepository<RecurringJob, String> {
    long countByAreaId(String areaId);
}
