package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.WorkingCalendar;
import com.sparkflows.swos.repository.WorkingCalendarRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.time.DateTimeException;
import java.time.LocalTime;
import java.time.ZoneId;
import java.util.*;

/**
 * Working calendars: a timezone and working hours per weekday, optionally a core overlap window, linked to the teams,
 * departments or companies that follow it. Used for shared working hours on the Calendars page. Holidays are not
 * part of a calendar: they're Calendar events, applied by each user's holiday region.
 */
@Service
@RequiredArgsConstructor
public class WorkingCalendarService {

    public static final List<String> DAYS = List.of("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday");
    /** Short codes older calendars use; anything else must be an IANA zone id (e.g. Asia/Kolkata). */
    private static final Set<String> SHORT_ZONES = Set.of("UTC", "GMT", "EST", "IST");

    private final WorkingCalendarRepository repository;

    public List<WorkingCalendar> findAll() {
        return repository.findAll();
    }

    public WorkingCalendar findById(String id) {
        return repository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Working calendar not found"));
    }

    public WorkingCalendar create(WorkingCalendar calendar) {
        validate(calendar, null);
        calendar.setId(null);
        calendar.setCreatedAt(new Date());
        calendar.setUpdatedAt(calendar.getCreatedAt());
        return repository.save(calendar);
    }

    public WorkingCalendar update(String id, WorkingCalendar calendar) {
        WorkingCalendar existing = findById(id);
        validate(calendar, id);
        existing.setName(calendar.getName());
        existing.setType(calendar.getType());
        existing.setLinkedEntities(calendar.getLinkedEntities());
        existing.setTimezone(calendar.getTimezone());
        existing.setWorkingDays(calendar.getWorkingDays());
        existing.setWeekendOvertime(calendar.getWeekendOvertime());
        existing.setCoreOverlapEnabled(calendar.getCoreOverlapEnabled());
        existing.setCoreOverlapStart(calendar.getCoreOverlapStart());
        existing.setCoreOverlapEnd(calendar.getCoreOverlapEnd());
        if (calendar.getLinkedHolidayPolicy() != null) existing.setLinkedHolidayPolicy(calendar.getLinkedHolidayPolicy());
        if (calendar.getAllowRegionalOverrides() != null) existing.setAllowRegionalOverrides(calendar.getAllowRegionalOverrides());
        existing.setUpdatedAt(new Date());
        return repository.save(existing);
    }

    public void delete(String id) {
        repository.delete(findById(id));
    }

    private void validate(WorkingCalendar c, String selfId) {
        if (c == null) bad("Body is required");
        String name = c.getName() == null ? "" : c.getName().strip();
        if (name.isEmpty()) bad("Name is required");
        if (name.length() > 120) bad("Name must be at most 120 characters");
        if (repository.findAll().stream().anyMatch(o -> !o.getId().equals(selfId) && name.equalsIgnoreCase(o.getName())))
            bad("A working calendar called \"" + name + "\" already exists");
        c.setName(name);
        if (c.getType() == null || c.getType().isBlank()) c.setType("Regional / Entity");

        String tz = c.getTimezone() == null ? "" : c.getTimezone().strip();
        if (!SHORT_ZONES.contains(tz)) {
            try { ZoneId.of(tz); } catch (DateTimeException e) { bad("Timezone must be a zone like Asia/Kolkata or America/New_York"); }
        }
        c.setTimezone(tz);

        Map<String, Object> days = c.getWorkingDays();
        if (days == null) bad("Working days are required");
        int active = 0;
        Map<String, Object> clean = new LinkedHashMap<>();
        for (String d : DAYS) {
            Object raw = days.get(d);
            if (!(raw instanceof Map<?, ?> m)) { clean.put(d, Map.of("name", d, "active", false, "start", "09:00", "end", "17:00")); continue; }
            boolean on = Boolean.TRUE.equals(m.get("active"));
            String start = Objects.toString(m.get("start"), "09:00"), end = Objects.toString(m.get("end"), "17:00");
            LocalTime s = time(start, d + " start"), e = time(end, d + " end");
            if (on && !e.isAfter(s)) bad(d + ": end must be after start");
            if (on) active++;
            clean.put(d, Map.of("name", d, "active", on, "start", start, "end", end));
        }
        if (active == 0) bad("At least one working day is required");
        c.setWorkingDays(clean);

        if (Boolean.TRUE.equals(c.getCoreOverlapEnabled())) {
            LocalTime s = time(c.getCoreOverlapStart(), "Core hours start"), e = time(c.getCoreOverlapEnd(), "Core hours end");
            if (!e.isAfter(s)) bad("Core hours end must be after their start");
        }
        if (c.getLinkedEntities() != null) {
            List<String> links = c.getLinkedEntities().stream().filter(Objects::nonNull).map(String::strip).filter(x -> !x.isEmpty()).distinct().toList();
            if (links.size() > 50) bad("Link at most 50 teams/departments");
            c.setLinkedEntities(new ArrayList<>(links));
        }
    }

    private static LocalTime time(String s, String field) {
        try { return LocalTime.parse(s == null ? "" : s.strip()); }
        catch (Exception e) { bad(field + " must be a time like 09:00"); return null; }
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
