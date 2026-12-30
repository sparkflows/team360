package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.GlobalEvent;
import com.sparkflows.swos.entity.PersonalLeave;
import com.sparkflows.swos.repository.GlobalEventRepository;
import com.sparkflows.swos.repository.PersonalLeaveRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;

import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.*;

/**
 * Working days lost to holidays, closures (Calendars page) and approved personal leave. An event in region "Global" applies to
 * everyone; any other region applies to people whose User.region matches it (case-insensitive). Leave applies only to
 * its person. Only weekdays count. A working day is the "Working hours per day" policy (8h by default), so a normal
 * week is 40h and a week with one day off is 32h.
 */
@Service
@RequiredArgsConstructor
public class DaysOffService {

    public static final String GLOBAL = "Global";
    public static final String LEAVE = "leave";
    private static final Set<String> OFF_TYPES = Set.of("holiday", "closure");

    private final GlobalEventRepository eventRepository;
    private final PersonalLeaveRepository leaveRepository;
    private final PolicyService policies;

    /**
     * One lost weekday. Company events: userId null, region set. Leave: userId set, region null, type "leave" and title
     * "Leave" (the leave type and note stay on the leave list, not on capacity screens).
     */
    public record DayOff(LocalDate date, String title, String type, String region, String userId) {}

    /** Approved part-day leave (late arrival, personal break…): the day stays a working day, minus these hours. */
    public record PartLeave(LocalDate date, String userId, double hours, String type) {}

    /** Days off between two dates (inclusive), weekdays only, one row per event/leave per day. */
    public Days between(LocalDate from, LocalDate to) {
        List<DayOff> out = new ArrayList<>();
        for (GlobalEvent e : eventRepository.findAll()) {
            if (e.getType() == null || !OFF_TYPES.contains(e.getType()) || e.getStartDate() == null) continue;
            LocalDate s = day(e.getStartDate()), en = e.getEndDate() == null ? s : day(e.getEndDate());
            String region = e.getRegion() == null || e.getRegion().isBlank() ? GLOBAL : e.getRegion();
            each(s, en, from, to, d -> out.add(new DayOff(d, e.getTitle(), e.getType(), region, null)));
        }
        List<PartLeave> parts = new ArrayList<>();
        for (PersonalLeave l : leaveRepository.findByStartDateLessThanEqualAndEndDateGreaterThanEqual(to, from)) {
            if (!LeaveService.APPROVED.equals(LeaveService.statusOf(l))) continue;   // pending/rejected don't count
            if (l.getHours() != null) {   // part of a day: not a day off
                each(l.getStartDate(), l.getEndDate(), from, to, d -> parts.add(new PartLeave(d, l.getUserId(), l.getHours(), l.getType())));
                continue;
            }
            each(l.getStartDate(), l.getEndDate(), from, to, d -> out.add(new DayOff(d, "Leave", LEAVE, null, l.getUserId())));
        }
        out.sort(Comparator.comparing(DayOff::date).thenComparing(DayOff::title, Comparator.nullsLast(String::compareTo)));
        return new Days(out, parts, policies.hoursPerDay());
    }

    private static void each(LocalDate s, LocalDate e, LocalDate from, LocalDate to, java.util.function.Consumer<LocalDate> f) {
        LocalDate a = s.isBefore(from) ? from : s, b = e.isAfter(to) ? to : e;
        for (LocalDate d = a; !d.isAfter(b); d = d.plusDays(1)) if (isWeekday(d)) f.accept(d);
    }

    /** Stored event dates are UTC midnight. */
    static LocalDate day(Date d) {
        return new Date(d.getTime()).toInstant().atZone(ZoneOffset.UTC).toLocalDate();
    }

    static boolean isWeekday(LocalDate d) {
        return d.getDayOfWeek() != DayOfWeek.SATURDAY && d.getDayOfWeek() != DayOfWeek.SUNDAY;
    }

    /** Does this day off apply to this person? */
    public static boolean applies(DayOff d, String userId, String userRegion) {
        if (d.userId() != null) return d.userId().equals(userId);
        return GLOBAL.equalsIgnoreCase(d.region())
                || (userRegion != null && !userRegion.isBlank() && d.region().equalsIgnoreCase(userRegion.strip()));
    }

    public static final class Days {
        private final List<DayOff> list;
        private final List<PartLeave> parts;
        private final double hoursPerDay;
        private final Map<String, Set<LocalDate>> cache = new HashMap<>();

        Days(List<DayOff> list, List<PartLeave> parts, double hoursPerDay) {
            this.list = List.copyOf(list); this.parts = List.copyOf(parts); this.hoursPerDay = hoursPerDay;
        }

        public List<DayOff> list() { return list; }

        /** Approved part-day leave in range (all people). */
        public List<PartLeave> parts() { return parts; }

        /** This person's part-day leave on working days in [from, to] (a holiday/closure already takes the whole day). */
        public List<PartLeave> partsFor(String userId, String region, LocalDate from, LocalDate to) {
            if (userId == null) return List.of();
            Set<LocalDate> off = offFor(userId, region);
            return parts.stream().filter(p -> userId.equals(p.userId()) && !p.date().isBefore(from) && !p.date().isAfter(to)
                    && !off.contains(p.date())).toList();
        }

        /** Weekdays off for this person (null userId = nobody's leave; null region = only Global events). */
        public Set<LocalDate> offFor(String userId, String region) {
            String key = userId + "|" + (region == null ? "" : region.strip().toLowerCase(Locale.ROOT));
            return cache.computeIfAbsent(key, k -> {
                Set<LocalDate> s = new TreeSet<>();
                for (DayOff d : list) if (applies(d, userId, region)) s.add(d.date());
                return s;
            });
        }

        public boolean isOff(LocalDate d, String userId, String region) { return offFor(userId, region).contains(d); }

        /** What the day is for this person ("Leave", or the holiday's title), or null when it's a working day. */
        public String titleOn(LocalDate d, String userId, String region) {
            String event = null;
            for (DayOff x : list) {
                if (!x.date().equals(d) || !applies(x, userId, region)) continue;
                if (x.userId() != null) return x.title();   // leave wins: it's the person's own
                if (event == null) event = x.title();
            }
            return event;
        }

        /** Working days (Mon–Fri, minus days off) in [from, to]. */
        public int workingDays(String userId, String region, LocalDate from, LocalDate to) {
            Set<LocalDate> off = offFor(userId, region);
            int n = 0;
            for (LocalDate d = from; !d.isAfter(to); d = d.plusDays(1)) if (isWeekday(d) && !off.contains(d)) n++;
            return n;
        }

        /** Available hours: working days × hours per day, minus approved part-day leave. */
        public double hours(String userId, String region, LocalDate from, LocalDate to) {
            double partial = partsFor(userId, region, from, to).stream().mapToDouble(PartLeave::hours).sum();
            return Math.max(0, workingDays(userId, region, from, to) * hoursPerDay - partial);
        }

        /** Capacity of the week starting on this Monday. */
        public double weekHours(String userId, String region, LocalDate monday) { return hours(userId, region, monday, monday.plusDays(6)); }
    }
}
