package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface WorkItemTypeRepository extends JpaRepository<WorkItemType, String> {
}
