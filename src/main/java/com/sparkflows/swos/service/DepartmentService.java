package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

/** Departments. People, teams and calendars belong to one by its name, so renaming it renames it on them too. */
@Service
@RequiredArgsConstructor
public class DepartmentService {

    private final DepartmentRepository departmentRepository;
    private final UserRepository users;
    private final EngineerRepository employees;
    private final TeamRepository teams;
    private final InvitationRepository invitations;
    private final WorkingCalendarRepository calendars;
    private final CompanyRepository companies;

    public List<Department> findAll() { return departmentRepository.findAll(); }

    public Department findById(String id) {
        return departmentRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Department not found"));
    }

    @Transactional
    public Department create(Department in) {
        in.setId(null);
        in.setName(name(in.getName(), null));
        return departmentRepository.save(in);
    }

    /** Fields left out (null) keep their value. */
    @Transactional
    public Department update(String id, Department in) {
        Department d = findById(id);
        if (in.getName() != null) {
            String to = name(in.getName(), id);
            if (!to.equals(d.getName())) rename(TeamService.key(d.getName()), to);
            d.setName(to);
        }
        if (in.getCode() != null) d.setCode(in.getCode());
        if (in.getDescription() != null) d.setDescription(in.getDescription());
        if (in.getCategory() != null) d.setCategory(in.getCategory());
        if (in.getLead() != null) d.setLead(in.getLead());
        return departmentRepository.save(d);
    }

    @Transactional
    public void delete(String id) { departmentRepository.delete(findById(id)); }

    private String name(String raw, String id) {
        String n = CompanyService.checkName(raw, "department");
        if (departmentRepository.findAll().stream().anyMatch(d -> TeamService.key(d.getName()).equals(TeamService.key(n)) && !d.getId().equals(id)))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "There's already a department called " + n);
        return n;
    }

    private void rename(String from, String to) {
        if (from.isEmpty()) return;
        List<User> us = users.findAll().stream().filter(u -> TeamService.key(u.getDepartment()).equals(from)).toList();
        us.forEach(u -> u.setDepartment(to));
        users.saveAll(us);
        List<Engineer> es = employees.findAll().stream().filter(e -> TeamService.key(e.getDepartment()).equals(from)).toList();
        es.forEach(e -> e.setDepartment(to));
        employees.saveAll(es);
        List<Team> ts = teams.findAll().stream().filter(t -> TeamService.key(t.getDepartment()).equals(from)).toList();
        ts.forEach(t -> t.setDepartment(to));
        teams.saveAll(ts);
        List<Invitation> is = invitations.findAll().stream().filter(i -> i.getAcceptedAt() == null && TeamService.key(i.getDepartment()).equals(from)).toList();
        is.forEach(i -> i.setDepartment(to));
        invitations.saveAll(is);
        // A calendar's link is only a name; leave it when a company has the same one.
        if (companies.findAll().stream().noneMatch(c -> TeamService.key(c.getName()).equals(from))) CompanyService.renameLinks(calendars, from, to);
    }
}
