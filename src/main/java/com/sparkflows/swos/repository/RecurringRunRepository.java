package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.RecurringRun;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface RecurringRunRepository extends JpaRepository<RecurringRun, String> {
    List<RecurringRun> findTop30ByJobIdOrderByDateDesc(String jobId);
    Optional<RecurringRun> findByJobIdAndDate(String jobId, LocalDate date);
    Optional<RecurringRun> findFirstByJobIdOrderByDateDesc(String jobId);
    void deleteByJobId(String jobId);
}
