package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Project;
import com.sparkflows.swos.entity.ProjectActivity;
import org.junit.jupiter.api.Test;

import java.math.BigDecimal;
import java.util.List;
import java.util.Map;

import static org.junit.jupiter.api.Assertions.*;

/** What people who may not see budgets get. The originals stay as they are: they may be attached to the database session. */
class HiddenBudgetTest {

    private static ProjectActivity entry(String type, String summary, Map<String, Object> details) {
        ProjectActivity a = new ProjectActivity();
        a.setType(type);
        a.setSummary(summary);
        a.setDetails(details);
        return a;
    }

    @Test
    void project() {
        Project p = new Project();
        p.setName("Portal");
        p.setBudget(50000.0);
        p.setSpent(BigDecimal.TEN);
        Project seen = ProjectService.withoutBudget(p);
        assertEquals("Portal", seen.getName());
        assertNull(seen.getBudget());
        assertNull(seen.getSpent());
        assertEquals(50000.0, p.getBudget());
    }

    @Test
    void activity() {
        Map<String, Object> change = Map.of("from", "1", "to", "2");
        ProjectActivity both = entry("PROJECT_UPDATED", "Edited project details (Name, Budget)", Map.of("changes", Map.of("name", change, "budget", change)));
        List<ProjectActivity> seen = ProjectActivityService.withoutBudget(List.of(
                entry("EXPENSE_CREATED", "$40,000.00 Travel expense on 2026-12-25", Map.of()),
                entry("PROJECT_UPDATED", "Edited project details (Budget)", Map.of("changes", Map.of("budget", change))),
                both,
                entry("PROJECT_CREATED", "Created project PRJ-1", Map.of("project", Map.of("name", "Portal", "budget", "50000.00"))),
                entry("RISK_CREATED", "Added a risk", Map.of("budget", "kept"))));
        assertEquals(List.of("Edited project details (Name)", "Created project PRJ-1", "Added a risk"), seen.stream().map(ProjectActivity::getSummary).toList());
        assertEquals(Map.of("changes", Map.of("name", change)), seen.get(0).getDetails());
        assertEquals(Map.of("project", Map.of("name", "Portal")), seen.get(1).getDetails());
        assertEquals("Edited project details (Name, Budget)", both.getSummary());
        assertTrue(((Map<?, ?>) both.getDetails().get("changes")).containsKey("budget"));
    }
}
