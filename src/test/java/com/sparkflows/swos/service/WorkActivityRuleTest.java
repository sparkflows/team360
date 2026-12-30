package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.WorkActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.repository.*;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.*;

/** When a time entry needs an activity, and which ones a project may choose. */
class WorkActivityRuleTest {

    private final WorkActivityRepository activities = mock(WorkActivityRepository.class);
    private final ProjectRepository projects = mock(ProjectRepository.class);
    private final WorkActivityService service = new WorkActivityService(activities, projects, mock(WorkItemTimeEntryRepository.class), mock(WorkTimerRepository.class), mock(AppSettingRepository.class));
    private final Project project = new Project();
    private final WorkItem item = new WorkItem();

    @BeforeEach
    void setUp() {
        WorkActivity coding = activity("coding", true), old = activity("old", false), testing = activity("testing", true);
        when(activities.findAll()).thenReturn(List.of(coding, old, testing));
        when(activities.findById(anyString())).thenAnswer(i -> activities.findAll().stream().filter(a -> a.getId().equals(i.getArgument(0))).findFirst());
        project.setId("p");
        project.setName("Portal");
        project.setActivityIds(List.of("coding"));
        when(projects.findById("p")).thenReturn(Optional.of(project));
        item.setProjectId("p");
        item.setCode("WI-1");
    }

    private static WorkActivity activity(String id, boolean active) {
        WorkActivity a = new WorkActivity();
        a.setId(id);
        a.setName(id);
        a.setCategory("c");
        a.setActive(active);
        return a;
    }

    @Test
    void aProjectWithActivitiesNeedsOneOfThem() {
        assertEquals("coding", service.forEntry(item, "coding", null).getId());
        for (String bad : new String[]{null, " ", "testing", "unknown"}) assertThrows(ResponseStatusException.class, () -> service.forEntry(item, bad, null), String.valueOf(bad));
    }

    @Test
    void anEntryMayKeepAnActivityTheProjectDropped() {
        assertEquals("testing", service.forEntry(item, "testing", "testing").getId());
        project.setActivityIds(List.of());
        assertEquals("testing", service.forEntry(item, "testing", "testing").getId());
    }

    @Test
    void otherProjectsAndGeneralActivitiesWorkAsBefore() {
        item.setGeneral(true);
        assertNull(service.forEntry(item, null, null));
        item.setGeneral(false);
        project.setActivityIds(null);
        assertNull(service.forEntry(item, null, null));
        assertThrows(ResponseStatusException.class, () -> service.forEntry(item, "coding", null));
    }

    @Test
    void projectsCanOnlyAddActiveOnes() {
        assertEquals(List.of("coding", "testing"), service.forProject(List.of("coding", "testing", "coding"), null));
        assertThrows(ResponseStatusException.class, () -> service.forProject(List.of("old"), List.of()));
        assertEquals(List.of("old"), service.forProject(List.of("old"), List.of("old")), "already on the project");
        assertThrows(ResponseStatusException.class, () -> service.forProject(List.of("unknown"), null));
    }
}
