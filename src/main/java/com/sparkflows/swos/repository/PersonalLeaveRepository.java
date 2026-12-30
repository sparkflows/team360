package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.PersonalLeave;
import org.springframework.data.jpa.repository.JpaRepository;

import java.time.LocalDate;
import java.util.List;

public interface PersonalLeaveRepository extends JpaRepository<PersonalLeave, String> {
    /** Leave overlapping [from, to]. */
    List<PersonalLeave> findByStartDateLessThanEqualAndEndDateGreaterThanEqual(LocalDate to, LocalDate from);
    List<PersonalLeave> findByUserId(String userId);
    List<PersonalLeave> findByStatus(String status);
}
