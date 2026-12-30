package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.ProjectExpense;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.math.BigDecimal;
import java.util.List;

public interface ProjectExpenseRepository extends JpaRepository<ProjectExpense, String> {

    List<ProjectExpense> findByProjectIdOrderByDateDescCreatedAtDesc(String projectId);

    @Query("select coalesce(sum(e.amount), 0) from ProjectExpense e where e.projectId = :projectId")
    BigDecimal sumByProjectId(String projectId);

    /** Rows of [projectId, total] for every project that has expenses. */
    @Query("select e.projectId, sum(e.amount) from ProjectExpense e group by e.projectId")
    List<Object[]> sumGroupedByProject();

    void deleteByProjectId(String projectId);
}
