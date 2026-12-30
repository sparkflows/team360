package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.entity.WorkItem;
import org.springframework.beans.BeanUtils;

import java.util.*;
import java.util.function.Supplier;
import java.util.stream.Collectors;

/**
 * Logged time as one person may see it: everyone's, or only their own. Entities are never changed; where hours have to
 * be left out, copies are returned (the originals are managed by JPA and would be saved).
 */
public final class HoursView {

    private final String only;                          // null = everyone's
    private final Supplier<Map<String, Double>> load;   // work item id → that person's hours on it
    private Map<String, Double> mine;

    private HoursView(String only, Supplier<Map<String, Double>> load) {
        this.only = only;
        this.load = load;
    }

    public static HoursView everyone() { return new HoursView(null, Map::of); }

    public static HoursView only(String userId, Supplier<Map<String, Double>> hoursByItem) {
        return new HoursView(Objects.requireNonNull(userId), hoursByItem);
    }

    public boolean all() { return only == null; }

    /** May this person's time be shown? */
    public boolean shows(String userId) { return all() || only.equals(userId); }

    /** Hours on an item: its total, or the person's own (null when there are none). */
    public Double logged(WorkItem w) { return all() ? w.getLoggedHours() : own(w.getId()); }

    /** The person's own hours on an item, null when there are none. */
    public Double own(String workItemId) {
        if (mine == null) mine = load.get();
        return mine.get(workItemId);
    }

    public double hours(WorkItem w) {
        Double h = logged(w);
        return h == null ? 0 : h;
    }

    /**
     * What an estimated item adds to "work left" in team totals. Without everyone's hours that is the whole estimate:
     * estimate minus logged would give the logged hours away.
     */
    public double left(WorkItem w) {
        if (w.getEstimateHours() == null) return 0;
        return all() ? Math.max(0, w.getEstimateHours() - hours(w)) : w.getEstimateHours();
    }

    public WorkItem item(WorkItem w) {
        if (all() || w == null) return w;
        WorkItem copy = new WorkItem();
        BeanUtils.copyProperties(w, copy);
        copy.setLoggedHours(own(w.getId()));
        return copy;
    }

    /**
     * History without time entries and item totals. Time events don't say whose time it was (only their text does), so
     * all of them go; people find their own in My Work, in their timesheets and on the item.
     */
    public List<ProjectActivity> activity(List<ProjectActivity> entries) {
        if (all()) return entries;
        List<ProjectActivity> out = new ArrayList<>();
        for (ProjectActivity a : entries) {
            if (a.getType().startsWith("WORK_ITEM_TIME_")) continue;
            if (a.getDetails() == null || !(a.getDetails().get("changes") instanceof Map<?, ?> m) || !m.containsKey("loggedHours")) { out.add(a); continue; }
            Map<Object, Object> kept = new LinkedHashMap<>(m);
            kept.remove("loggedHours");
            if (kept.isEmpty()) continue;   // only the hours changed
            Map<String, Object> details = new LinkedHashMap<>(a.getDetails());
            details.put("changes", kept);
            ProjectActivity copy = new ProjectActivity();
            BeanUtils.copyProperties(a, copy);
            copy.setDetails(details);
            copy.setSummary(withoutLabel(a.getSummary()));
            out.add(copy);
        }
        return out;
    }

    /** "Edited WI-1 (Status, Logged hours)" → "Edited WI-1 (Status)". */
    private static String withoutLabel(String summary) {
        int open = summary.lastIndexOf('('), close = summary.lastIndexOf(')');
        if (open < 0 || close < open) return summary;
        return summary.substring(0, open + 1) + Arrays.stream(summary.substring(open + 1, close).split(", "))
                .filter(f -> !"Logged hours".equals(f)).collect(Collectors.joining(", ")) + summary.substring(close);
    }
}
