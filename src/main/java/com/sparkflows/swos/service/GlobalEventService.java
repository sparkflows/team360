package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.GlobalEvent;
import com.sparkflows.swos.repository.GlobalEventRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Optional;
import java.util.Set;

/** Organisation-wide calendar events: holidays, closures, code freezes and sprint boundaries. Dates are whole days (UTC). */
@Service
@RequiredArgsConstructor
public class GlobalEventService {

    public static final Set<String> TYPES = Set.of("holiday", "freeze", "sprint", "closure");
    private static final int MAX_TITLE = 200, MAX_REGION = 120, MAX_IMPACT = 500;

    private final GlobalEventRepository globalEventRepository;

    public List<GlobalEvent> getAllEvents() {
        return globalEventRepository.findAll();
    }

    public Optional<GlobalEvent> getEventById(String id) {
        return globalEventRepository.findById(id);
    }

    public GlobalEvent createEvent(GlobalEvent event) {
        event.setId(null);
        validate(event);
        return globalEventRepository.save(event);
    }

    public GlobalEvent updateEvent(String id, GlobalEvent updatedInfo) {
        GlobalEvent existing = globalEventRepository.findById(id)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Event not found"));
        validate(updatedInfo);
        existing.setTitle(updatedInfo.getTitle());
        existing.setType(updatedInfo.getType());
        existing.setStartDate(updatedInfo.getStartDate());
        existing.setEndDate(updatedInfo.getEndDate());
        existing.setRegion(updatedInfo.getRegion());
        existing.setImpact(updatedInfo.getImpact());
        existing.setMultiDayAllDay(updatedInfo.isMultiDayAllDay());
        return globalEventRepository.save(existing);
    }

    public void deleteEvent(String id) {
        if (!globalEventRepository.existsById(id)) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Event not found");
        globalEventRepository.deleteById(id);
    }

    /** Normalises in place: trims text, defaults region to Global, end to start. */
    private static void validate(GlobalEvent e) {
        String title = e.getTitle() == null ? "" : e.getTitle().strip();
        if (title.isEmpty()) bad("Title is required");
        if (title.length() > MAX_TITLE) bad("Title must be at most " + MAX_TITLE + " characters");
        e.setTitle(title);
        if (e.getType() == null || !TYPES.contains(e.getType())) bad("Type must be one of holiday, freeze, sprint, closure");
        if (e.getStartDate() == null) bad("Start date is required");
        if (e.getEndDate() == null) e.setEndDate(e.getStartDate());
        if (e.getEndDate().before(e.getStartDate())) bad("End date can't be before the start date");
        if (e.getEndDate().getTime() - e.getStartDate().getTime() > 366L * 86_400_000) bad("An event can span at most a year");
        String region = e.getRegion() == null || e.getRegion().isBlank() ? "Global" : e.getRegion().strip();
        if (region.length() > MAX_REGION) bad("Region must be at most " + MAX_REGION + " characters");
        e.setRegion(region);
        String impact = e.getImpact() == null || e.getImpact().isBlank() ? null : e.getImpact().strip();
        if (impact != null && impact.length() > MAX_IMPACT) bad("Impact must be at most " + MAX_IMPACT + " characters");
        e.setImpact(impact);
        e.setMultiDayAllDay(!e.getEndDate().equals(e.getStartDate()));
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
