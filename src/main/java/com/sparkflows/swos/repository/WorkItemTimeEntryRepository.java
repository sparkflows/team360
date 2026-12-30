package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.WorkItemTimeEntry;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.LocalDate;
import java.util.List;

public interface WorkItemTimeEntryRepository extends JpaRepository<WorkItemTimeEntry, String> {
    List<WorkItemTimeEntry> findByWorkItemIdOrderByDateDescCreatedAtDesc(String workItemId);
    void deleteByWorkItemId(String workItemId);
    List<WorkItemTimeEntry> findByUserIdAndDateBetween(String userId, LocalDate from, LocalDate to);
    List<WorkItemTimeEntry> findByDateBetween(LocalDate from, LocalDate to);
    List<WorkItemTimeEntry> findByWorkItemIdAndUserIdAndDate(String workItemId, String userId, LocalDate date);
    List<WorkItemTimeEntry> findByUserIdOrderByDateDesc(String userId);

    boolean existsByActivityId(String activityId);

    /** [activityId, hours] for every activity with time. */
    @Query("select t.activityId, sum(t.hours) from WorkItemTimeEntry t where t.activityId is not null group by t.activityId")
    List<Object[]> hoursByActivity();

    @Modifying
    @Query("update WorkItemTimeEntry t set t.activityName = :name, t.activityCategory = :category where t.activityId = :id")
    int renameActivity(String id, String name, String category);

    @Modifying
    @Query("delete from WorkItemTimeEntry t where t.workItemId in (select w.id from WorkItem w where w.projectId = :projectId)")
    int deleteForProject(String projectId);
}
