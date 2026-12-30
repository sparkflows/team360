package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;
import java.util.stream.Collectors;

/** Companies. Projects point to one by id and keep a copy of its name; teams and calendars name it, so a rename updates them. */
@Service
@RequiredArgsConstructor
public class CompanyService {

    private final CompanyRepository companyRepository;
    private final ProjectRepository projects;
    private final RequirementRepository requirements;
    private final TeamRepository teams;
    private final WorkingCalendarRepository calendars;
    private final DepartmentRepository departments;

    public List<Company> findAll() { return companyRepository.findAll(); }

    public Company findById(String id) {
        return companyRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Company not found"));
    }

    @Transactional
    public Company create(Company in) {
        in.setId(null);
        in.setName(name(in.getName(), null));
        return companyRepository.save(in);
    }

    /** Fields left out (null) keep their value; meta and personnel are merged key by key. */
    @Transactional
    public Company update(String id, Company in) {
        Company c = findById(id);
        if (in.getName() != null) {
            String to = name(in.getName(), id);
            if (!to.equals(c.getName())) rename(c, to);
            c.setName(to);
        }
        if (in.getType() != null) c.setType(in.getType());
        if (in.getDescription() != null) c.setDescription(in.getDescription());
        if (in.getInfrastructure() != null) c.setInfrastructure(in.getInfrastructure());
        c.setMeta(merge(c.getMeta(), in.getMeta()));
        c.setPersonnel(merge(c.getPersonnel(), in.getPersonnel()));
        return companyRepository.save(c);
    }

    @Transactional
    public void delete(String id) {
        Company c = findById(id);
        List<String> used = projectsOf(id).stream().map(Project::getName).sorted(String.CASE_INSENSITIVE_ORDER).toList();
        if (!used.isEmpty()) throw new ResponseStatusException(HttpStatus.CONFLICT,
                c.getName() + " still has " + (used.size() == 1 ? "a project" : used.size() + " projects") + ": " + String.join(", ", used) + ". Move or delete " + (used.size() == 1 ? "it" : "them") + " first.");
        companyRepository.delete(c);
    }

    private List<Project> projectsOf(String id) { return projects.findAll().stream().filter(p -> id.equals(p.getCompanyId())).toList(); }

    private void rename(Company c, String to) {
        List<Project> ps = projectsOf(c.getId());
        ps.forEach(p -> p.setCompanyName(to));
        projects.saveAll(ps);
        Set<String> ids = ps.stream().map(Project::getId).collect(Collectors.toSet());
        List<Requirement> rs = requirements.findAll().stream().filter(r -> ids.contains(r.getProjectId())).toList();
        rs.forEach(r -> r.setCompanyName(to));
        requirements.saveAll(rs);
        String from = TeamService.key(c.getName());
        if (from.isEmpty()) return;
        List<Team> ts = teams.findAll().stream().filter(t -> TeamService.key(t.getEntity()).equals(from)).toList();
        ts.forEach(t -> t.setEntity(to));
        teams.saveAll(ts);
        // A calendar's link is only a name; leave it when a department has the same one.
        if (departments.findAll().stream().noneMatch(d -> TeamService.key(d.getName()).equals(from))) renameLinks(calendars, from, to);
    }

    static void renameLinks(WorkingCalendarRepository calendars, String from, String to) {
        List<WorkingCalendar> cs = calendars.findAll().stream().filter(x -> x.getLinkedEntities() != null && x.getLinkedEntities().stream().anyMatch(l -> TeamService.key(l).equals(from))).toList();
        cs.forEach(x -> x.setLinkedEntities(new ArrayList<>(x.getLinkedEntities().stream().map(l -> TeamService.key(l).equals(from) ? to : l).distinct().toList())));
        calendars.saveAll(cs);
    }

    private static Map<String, Object> merge(Map<String, Object> old, Map<String, Object> in) {
        if (in == null) return old;
        Map<String, Object> m = new HashMap<>(old == null ? Map.of() : old);
        m.putAll(in);
        return m;
    }

    private String name(String raw, String id) {
        String n = checkName(raw, "company");
        if (companyRepository.findAll().stream().anyMatch(c -> TeamService.key(c.getName()).equals(TeamService.key(n)) && !c.getId().equals(id)))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "There's already a company called " + n);
        return n;
    }

    static String checkName(String raw, String what) {
        String n = raw == null ? "" : raw.strip();
        if (n.isEmpty() || n.length() > 120) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Give the " + what + " a name of up to 120 characters");
        return n;
    }
}
