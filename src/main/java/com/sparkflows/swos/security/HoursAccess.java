package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;

import java.util.HashMap;
import java.util.Map;

/**
 * Who sees everyone's logged hours: roles that open Reports or Capacity (leadership, team leads and managers), anyone
 * who is someone's manager, and administrators. Everyone else sees only the hours they logged themselves.
 */
@Component
@RequiredArgsConstructor
public class HoursAccess {

    private final ModuleAccess modules;
    private final ApprovalAccess approvals;
    private final CurrentUserResolver currentUser;
    private final WorkItemTimeEntryRepository time;

    public boolean seesAll(HttpServletRequest req) {
        return modules.can(req, "view", "Reports", "Capacity") || approvals.approvesAnyone(req);
    }

    public HoursView of(HttpServletRequest req) {
        if (seesAll(req)) return HoursView.everyone();
        String me = currentUser.resolve(req).map(User::getId).orElse(null);
        return me == null ? HoursView.only("", HashMap::new) : HoursView.only(me, () -> byItem(me));
    }

    private Map<String, Double> byItem(String userId) {
        Map<String, Double> out = new HashMap<>();
        for (WorkItemTimeEntry e : time.findByUserIdOrderByDateDesc(userId)) {
            if (e.getHours() != null) out.merge(e.getWorkItemId(), e.getHours(), (a, b) -> Math.round((a + b) * 10000) / 10000.0);
        }
        return out;
    }
}
