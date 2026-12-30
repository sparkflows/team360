package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;

/**
 * Skills catalog, people's proficiency ratings (1–5), and the data behind the matrix: demand comes from open work on
 * projects whose tech tags match a skill's name; evidence is the hours each person logged on those projects.
 */
@Service
@RequiredArgsConstructor
public class SkillService {

    public static final int MAX_NAME = 80, MAX_CATEGORY = 60, MAX_DESCRIPTION = 500, MAX_NOTE = 500;

    private final SkillRepository skillRepository;
    private final UserSkillRepository userSkillRepository;
    private final UserRepository userRepository;
    private final ProjectRepository projectRepository;
    private final WorkItemRepository workItemRepository;
    private final WorkItemTimeEntryRepository timeRepository;

    // ---------- catalog ----------

    public record SkillView(String id, String name, String category, String description, boolean active,
                            int rated, int proficient, LocalDateTime createdAt) {}

    @Transactional(readOnly = true)
    public List<SkillView> catalog() {
        Map<String, List<UserSkill>> bySkill = userSkillRepository.findAll().stream().collect(Collectors.groupingBy(UserSkill::getSkillId));
        return skillRepository.findAll().stream()
                .sorted(Comparator.comparing((Skill s) -> Objects.toString(s.getCategory(), "~")).thenComparing(Skill::getName, String.CASE_INSENSITIVE_ORDER))
                .map(s -> view(s, bySkill.getOrDefault(s.getId(), List.of()))).toList();
    }

    @Transactional
    public SkillView create(Map<String, Object> body) {
        Skill s = new Skill();
        apply(s, body, true);
        s.setCreatedAt(LocalDateTime.now());
        s.setUpdatedAt(s.getCreatedAt());
        return view(skillRepository.save(s), List.of());
    }

    @Transactional
    public SkillView update(String id, Map<String, Object> body) {
        Skill s = find(id);
        apply(s, body, false);
        s.setUpdatedAt(LocalDateTime.now());
        return view(skillRepository.save(s), userSkillRepository.findAll().stream().filter(u -> u.getSkillId().equals(id)).toList());
    }

    /** Deletes the skill and everyone's rating for it. */
    @Transactional
    public void delete(String id) {
        Skill s = find(id);
        userSkillRepository.deleteBySkillId(s.getId());
        skillRepository.delete(s);
    }

    /** Adds a catalog skill for every project tech tag that isn't one yet. Returns the skills created. */
    @Transactional
    public List<SkillView> importProjectTags() {
        Set<String> existing = skillRepository.findAll().stream().map(s -> s.getName().toLowerCase(Locale.ROOT)).collect(Collectors.toSet());
        Map<String, String> tags = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (Project p : projectRepository.findAll()) {
            if (p.getTechTags() == null) continue;
            for (String t : p.getTechTags()) if (t != null && !t.isBlank() && t.strip().length() <= MAX_NAME) tags.putIfAbsent(t.strip(), t.strip());
        }
        List<SkillView> created = new ArrayList<>();
        for (String name : tags.values()) {
            if (existing.contains(name.toLowerCase(Locale.ROOT))) continue;
            Skill s = new Skill();
            s.setName(name);
            s.setCategory("From projects");
            s.setCreatedAt(LocalDateTime.now());
            s.setUpdatedAt(s.getCreatedAt());
            created.add(view(skillRepository.save(s), List.of()));
            existing.add(name.toLowerCase(Locale.ROOT));
        }
        return created;
    }

    private void apply(Skill s, Map<String, Object> body, boolean creating) {
        if (body == null) bad("Body is required");
        if (creating || body.containsKey("name")) {
            String name = str(body.get("name"));
            if (name == null) bad("Skill name is required");
            if (name.length() > MAX_NAME) bad("Name must be at most " + MAX_NAME + " characters");
            skillRepository.findByNameIgnoreCase(name).filter(o -> !o.getId().equals(s.getId()))
                    .ifPresent(o -> bad("A skill called \"" + o.getName() + "\" already exists"));
            s.setName(name);
        }
        if (body.containsKey("category")) {
            String c = str(body.get("category"));
            if (c != null && c.length() > MAX_CATEGORY) bad("Category must be at most " + MAX_CATEGORY + " characters");
            s.setCategory(c);
        }
        if (body.containsKey("description")) {
            String d = str(body.get("description"));
            if (d != null && d.length() > MAX_DESCRIPTION) bad("Description must be at most " + MAX_DESCRIPTION + " characters");
            s.setDescription(d);
        }
        if (body.containsKey("active")) s.setActive(!Boolean.FALSE.equals(body.get("active")));
    }

    private static SkillView view(Skill s, List<UserSkill> ratings) {
        return new SkillView(s.getId(), s.getName(), s.getCategory(), s.getDescription(), s.isActive(), ratings.size(),
                (int) ratings.stream().filter(r -> r.getLevel() >= 3).count(), s.getCreatedAt());
    }

    // ---------- ratings ----------

    public record Rating(String userId, String skillId, int level, String note, String ratedByName, boolean self, LocalDateTime updatedAt) {
        static Rating of(UserSkill u) {
            return new Rating(u.getUserId(), u.getSkillId(), u.getLevel(), u.getNote(), u.getRatedByName(),
                    u.getUserId().equals(u.getRatedById()), u.getUpdatedAt());
        }
    }

    /** Sets a person's level for a skill (1–5); level 0 removes the rating. Returns the rating, or null when removed. */
    @Transactional
    public Rating rate(String userId, String skillId, Integer level, String note, User by) {
        if (userId == null || userRepository.findById(userId).isEmpty()) bad("Person not found");
        Skill s = find(skillId);
        if (level == null || level < 0 || level > 5) bad("Level must be 1–5 (or 0 to clear)");
        Optional<UserSkill> existing = userSkillRepository.findByUserIdAndSkillId(userId, s.getId());
        if (level == 0) {
            existing.ifPresent(userSkillRepository::delete);
            return null;
        }
        String cleanNote = str(note);
        if (cleanNote != null && cleanNote.length() > MAX_NOTE) bad("Note must be at most " + MAX_NOTE + " characters");
        UserSkill u = existing.orElseGet(UserSkill::new);
        u.setUserId(userId);
        u.setSkillId(s.getId());
        u.setLevel(level);
        u.setNote(cleanNote);
        u.setRatedById(by.getId());
        u.setRatedByName(CurrentUserResolver.displayName(by));
        u.setUpdatedAt(LocalDateTime.now());
        return Rating.of(userSkillRepository.save(u));
    }

    // ---------- matrix ----------

    public record Person(String id, String name, String team, String department) {}

    /** Open work needing a skill: items on projects tagged with it. */
    public record Demand(String skillId, int openItems, double remainingHours, int unestimated, List<String> projects) {}

    /** Hours a person logged on projects tagged with a skill (all time), and when last. */
    public record Evidence(String userId, String skillId, double hours, LocalDate lastLogged) {}

    public record Matrix(List<SkillView> skills, List<Person> people, List<Rating> ratings, List<Demand> demand, List<Evidence> evidence) {}

    @Transactional(readOnly = true)
    public Matrix matrix(com.sparkflows.swos.security.HoursView hours) {
        List<SkillView> skills = catalog();
        Map<String, String> skillByName = new HashMap<>();
        skills.forEach(s -> skillByName.put(s.name().toLowerCase(Locale.ROOT), s.id()));

        List<Person> people = userRepository.findAll().stream().filter(u -> !"Inactive".equalsIgnoreCase(u.getStatus()))
                .map(u -> new Person(u.getId(), CurrentUserResolver.displayName(u), blank(u.getTeam()), blank(u.getDepartment())))
                .sorted(Comparator.comparing(Person::name, String.CASE_INSENSITIVE_ORDER)).toList();

        // Project → skill ids via tech tags.
        Map<String, Project> projects = projectRepository.findAll().stream().collect(Collectors.toMap(Project::getId, Function.identity()));
        Map<String, Set<String>> projectSkills = new HashMap<>();
        projects.values().forEach(p -> {
            if (p.getTechTags() == null) return;
            Set<String> ids = p.getTechTags().stream().filter(Objects::nonNull).map(t -> skillByName.get(t.strip().toLowerCase(Locale.ROOT)))
                    .filter(Objects::nonNull).collect(Collectors.toSet());
            if (!ids.isEmpty()) projectSkills.put(p.getId(), ids);
        });

        Map<String, int[]> openCount = new HashMap<>();
        Map<String, double[]> remaining = new HashMap<>();
        Map<String, Set<String>> demandProjects = new HashMap<>();
        List<WorkItem> items = workItemRepository.findAll().stream().filter(w -> !WorkItemService.isGeneral(w)).toList();
        for (WorkItem w : items) {
            if ("Done".equals(w.getStatus())) continue;
            for (String sid : projectSkills.getOrDefault(w.getProjectId(), Set.of())) {
                int[] c = openCount.computeIfAbsent(sid, k -> new int[2]);
                c[0]++;
                if (w.getEstimateHours() == null) c[1]++;
                else remaining.computeIfAbsent(sid, k -> new double[1])[0] += hours.left(w);
                demandProjects.computeIfAbsent(sid, k -> new TreeSet<>()).add(projects.get(w.getProjectId()).getName());
            }
        }
        List<Demand> demand = skills.stream().map(s -> {
            int[] c = openCount.getOrDefault(s.id(), new int[2]);
            return new Demand(s.id(), c[0], round2(remaining.getOrDefault(s.id(), new double[1])[0]), c[1],
                    List.copyOf(demandProjects.getOrDefault(s.id(), Set.of())));
        }).toList();

        Map<String, String> itemProject = items.stream().collect(Collectors.toMap(WorkItem::getId, WorkItem::getProjectId));
        Map<String, double[]> evHours = new HashMap<>();
        Map<String, LocalDate> evLast = new HashMap<>();
        for (WorkItemTimeEntry e : timeRepository.findAll()) {
            if (e.getUserId() == null || !hours.shows(e.getUserId())) continue;
            for (String sid : projectSkills.getOrDefault(itemProject.get(e.getWorkItemId()), Set.of())) {
                String key = e.getUserId() + "|" + sid;
                evHours.computeIfAbsent(key, k -> new double[1])[0] += e.getHours();
                evLast.merge(key, e.getDate(), (a, b) -> a.isAfter(b) ? a : b);
            }
        }
        List<Evidence> evidence = evHours.entrySet().stream().map(en -> {
            String[] k = en.getKey().split("\\|", 2);
            return new Evidence(k[0], k[1], round2(en.getValue()[0]), evLast.get(en.getKey()));
        }).toList();

        List<Rating> ratings = userSkillRepository.findAll().stream().map(Rating::of).toList();
        return new Matrix(skills, people, ratings, demand, evidence);
    }

    // ---------- helpers ----------

    private Skill find(String id) {
        return skillRepository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Skill not found"));
    }

    private static String str(Object o) {
        if (!(o instanceof String s) || s.isBlank()) return null;
        return s.strip();
    }

    private static String blank(String s) { return s == null || s.isBlank() ? null : s; }
    private static double round2(double d) { return Math.round(d * 100.0) / 100.0; }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
