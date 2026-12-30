package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Timesheet;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

public interface TimesheetRepository extends JpaRepository<Timesheet, String> {
    Optional<Timesheet> findByUserIdAndWeekStart(String userId, LocalDate weekStart);
    List<Timesheet> findByUserIdOrderByWeekStartDesc(String userId);
    List<Timesheet> findByWeekStart(LocalDate weekStart);
    List<Timesheet> findByStatusOrderBySubmittedAtAsc(String status);
    List<Timesheet> findByDecidedAtAfterOrderByDecidedAtDesc(java.time.LocalDateTime after);
}
