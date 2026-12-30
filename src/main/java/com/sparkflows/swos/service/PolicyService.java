package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.AppSetting;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.AppSettingRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

/**
 * Admin-editable rules the app enforces (Administration → Policies). Each has a default, bounds and the screens it
 * affects; values are cached in memory and refreshed on every change.
 */
@Service
@RequiredArgsConstructor
public class PolicyService {

    public static final String HOURS_PER_DAY = "work.hoursPerDay", LONG_DAY = "timesheet.longDayHours", DAILY_CAP = "timesheet.dailyCapHours",
            LEAVE_MAX_SPAN = "leave.maxSpanDays", IDLE_DAYS = "users.idleDays";

    public record Definition(String key, String category, String label, String description, String unit, double defaultValue,
                             double min, double max, double step, List<String> affects) {}
    public record PolicyView(String key, String category, String label, String description, String unit, double value,
                             double defaultValue, double min, double max, double step, List<String> affects,
                             boolean customised, String updatedByName, LocalDateTime updatedAt) {}

    public static final List<Definition> DEFINITIONS = List.of(
            new Definition(HOURS_PER_DAY, "Working time", "Working hours per day",
                    "Length of a working day. A full week is five of these, less holidays, closures and approved leave.", "hours", 8, 1, 24, 0.5,
                    List.of("Capacity", "Timesheet standard week", "My Work targets", "Utilization reports", "Dashboard capacity")),
            new Definition(LONG_DAY, "Timesheets", "Long-day warning",
                    "A day with more hours than this is flagged on timesheets and in exceptions.", "hours", 10, 1, 24, 0.5,
                    List.of("Timesheet checks", "Timesheet exceptions")),
            new Definition(DAILY_CAP, "Timesheets", "Daily hours cap",
                    "A day over this is flagged as critical. Must be at least the long-day warning.", "hours", 12, 1, 24, 0.5,
                    List.of("Timesheet checks", "Timesheet exceptions")),
            new Definition(LEAVE_MAX_SPAN, "Leave", "Longest single leave",
                    "One leave request can't span more calendar days than this; longer absences are split.", "days", 120, 1, 366, 1,
                    List.of("Leave requests")),
            new Definition(IDLE_DAYS, "Accounts", "Idle account threshold",
                    "Active users who haven't signed in for this many days are flagged on the admin overview.", "days", 90, 7, 730, 1,
                    List.of("Admin overview")));

    private final AppSettingRepository repository;
    private final Map<String, Double> cache = new ConcurrentHashMap<>();
    private volatile boolean loaded;

    // ---------- typed accessors ----------
    public double hoursPerDay() { return get(HOURS_PER_DAY); }
    public double weeklyHours() { return hoursPerDay() * 5; }
    public double longDayHours() { return get(LONG_DAY); }
    public double dailyCapHours() { return get(DAILY_CAP); }
    public int leaveMaxSpanDays() { return (int) get(LEAVE_MAX_SPAN); }
    public int idleDays() { return (int) get(IDLE_DAYS); }

    public double get(String key) {
        if (!loaded) reload();
        Double v = cache.get(key);
        return v != null ? v : def(key).defaultValue();
    }

    @Transactional(readOnly = true)
    public List<PolicyView> all() {
        Map<String, AppSetting> rows = new HashMap<>();
        repository.findAll().forEach(r -> rows.put(r.getSettingKey(), r));
        return DEFINITIONS.stream().map(d -> {
            AppSetting r = rows.get(d.key());
            double v = r == null ? d.defaultValue() : parse(r.getValue(), d.defaultValue());
            return new PolicyView(d.key(), d.category(), d.label(), d.description(), d.unit(), v, d.defaultValue(), d.min(), d.max(),
                    d.step(), d.affects(), r != null && v != d.defaultValue(), r == null ? null : r.getUpdatedByName(), r == null ? null : r.getUpdatedAt());
        }).toList();
    }

    /** Body: {key: number | null}. null resets to the default. Validated together (e.g. cap ≥ warning). */
    @Transactional
    public List<PolicyView> update(Map<String, Object> changes, User by) {
        if (changes == null || changes.isEmpty()) bad("Nothing to change");
        Map<String, Double> next = new HashMap<>();
        for (Definition d : DEFINITIONS) next.put(d.key(), get(d.key()));
        for (var e : changes.entrySet()) {
            Definition d = def(e.getKey());
            if (e.getValue() == null) { next.put(d.key(), d.defaultValue()); continue; }
            if (!(e.getValue() instanceof Number n)) { bad(d.label() + " must be a number"); return List.of(); }
            double v = n.doubleValue();
            if (Double.isNaN(v) || v < d.min() || v > d.max()) bad(d.label() + " must be between " + fmt(d.min()) + " and " + fmt(d.max()) + " " + d.unit());
            if (Math.abs(v / d.step() - Math.rint(v / d.step())) > 1e-9) bad(d.label() + " must be in steps of " + fmt(d.step()));
            next.put(d.key(), v);
        }
        if (next.get(DAILY_CAP) < next.get(LONG_DAY)) bad("The daily hours cap can't be below the long-day warning");
        if (next.get(LONG_DAY) < next.get(HOURS_PER_DAY)) bad("The long-day warning can't be below the working day length");
        LocalDateTime now = LocalDateTime.now();
        for (String key : changes.keySet()) {
            Definition d = def(key);
            double v = next.get(key);
            if (v == d.defaultValue()) { repository.deleteById(key); continue; }   // default: no row
            AppSetting s = repository.findById(key).orElseGet(AppSetting::new);
            s.setSettingKey(key);
            s.setValue(fmt(v));
            s.setUpdatedByName(CurrentUserResolver.displayName(by));
            s.setUpdatedAt(now);
            repository.save(s);
        }
        reload();
        return all();
    }

    private synchronized void reload() {
        cache.clear();
        for (AppSetting s : repository.findAll()) {
            DEFINITIONS.stream().filter(d -> d.key().equals(s.getSettingKey())).findFirst()
                    .ifPresent(d -> cache.put(d.key(), parse(s.getValue(), d.defaultValue())));
        }
        loaded = true;
    }

    private static Definition def(String key) {
        return DEFINITIONS.stream().filter(d -> d.key().equals(key)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Unknown policy: " + key));
    }
    private static double parse(String s, double fallback) { try { return Double.parseDouble(s); } catch (Exception e) { return fallback; } }
    private static String fmt(double d) { return d == Math.rint(d) ? String.valueOf((long) d) : String.valueOf(d); }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
