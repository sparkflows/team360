package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Engineer;
import com.sparkflows.swos.entity.EngineeringManager;
import com.sparkflows.swos.repository.EngineerRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

/** Employee records. Someone may also have a user account (same email); see OrganizationService for how the two combine. */
@Service
@RequiredArgsConstructor
public class EngineerService {

    private final EngineerRepository engineerRepository;

    public List<Engineer> getAllEngineers() { return engineerRepository.findAll(); }

    public Engineer getEngineerById(String id) {
        return engineerRepository.findById(id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Employee not found"));
    }

    @Transactional
    public Engineer createEngineer(Engineer in) {
        in.setId(null);
        check(in, null);
        in.setManager(manager(in.getManager() == null ? null : in.getManager().getName()));
        in.setAvatarInitials(initials(in.getName()));
        return engineerRepository.save(in);
    }

    /** Replaces the whole record: fields left out are cleared. */
    @Transactional
    public Engineer updateEngineer(String id, Engineer in) {
        Engineer e = getEngineerById(id);
        check(in, id);
        String from = TeamService.key(e.getName());
        if (!from.equals(TeamService.key(in.getName()))) {
            // Managers are stored by name.
            List<Engineer> reports = engineerRepository.findAll().stream().filter(x -> x.getManager() != null && TeamService.key(x.getManager().getName()).equals(from)).toList();
            reports.forEach(x -> x.setManager(manager(in.getName())));
            engineerRepository.saveAll(reports);
        }
        e.setName(in.getName());
        e.setEmail(in.getEmail());
        e.setRole(in.getRole());
        e.setEmploymentType(in.getEmploymentType());
        e.setDepartment(in.getDepartment());
        e.setSquad(in.getSquad());
        e.setManager(manager(in.getManager() == null ? null : in.getManager().getName()));
        e.setAvatarInitials(initials(in.getName()));
        return engineerRepository.save(e);
    }

    @Transactional
    public void deleteEngineer(String id) { engineerRepository.delete(getEngineerById(id)); }

    @Transactional
    public void bulkAssignSquad(List<String> ids, String squad, String department) {
        List<Engineer> es = engineerRepository.findAllById(ids);
        for (Engineer e : es) {
            if (squad != null) e.setSquad(squad.strip());
            if (department != null) e.setDepartment(department.strip());
        }
        engineerRepository.saveAll(es);
    }

    /** A blank name clears the manager. */
    @Transactional
    public void bulkAssignManager(List<String> ids, String managerName) {
        List<Engineer> es = engineerRepository.findAllById(ids);
        es.forEach(e -> e.setManager(manager(managerName)));
        engineerRepository.saveAll(es);
    }

    private void check(Engineer in, String id) {
        in.setName(CompanyService.checkName(in.getName(), "employee"));
        String email = in.getEmail() == null ? "" : in.getEmail().strip();
        if (!email.isEmpty() && !email.matches("[^@\\s]+@[^@\\s]+")) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "That email address doesn't look right");
        // An employee and their user account are matched by email, so two records can't share one.
        if (!email.isEmpty() && engineerRepository.findAll().stream().anyMatch(e -> TeamService.key(e.getEmail()).equals(TeamService.key(email)) && !e.getId().equals(id)))
            throw new ResponseStatusException(HttpStatus.CONFLICT, "Another employee already has the email " + email);
        in.setEmail(email.isEmpty() ? null : email);
    }

    private static EngineeringManager manager(String name) { return name == null || name.isBlank() ? null : new EngineeringManager(name.strip(), initials(name)); }

    static String initials(String name) {
        String[] parts = name.strip().split("\\s+");
        String s = parts.length > 1 ? parts[0].substring(0, 1) + parts[parts.length - 1].charAt(0) : parts[0].substring(0, Math.min(2, parts[0].length()));
        return s.toUpperCase();
    }
}
