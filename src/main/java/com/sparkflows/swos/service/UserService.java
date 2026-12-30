package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.repository.RoleRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.CurrentUserResolver;

import jakarta.persistence.criteria.Predicate;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import java.util.List;
import java.util.Optional;
import java.util.Date;
import java.util.Objects;

@Service
public class UserService {

    @Autowired
    private UserRepository userRepository;

    @Autowired
    private RoleRepository roleRepository;

    @Autowired
    private AdminAccess adminAccess;

    @Autowired
    private AuthService authService;

    @Autowired
    private com.sparkflows.swos.security.SessionService sessions;

    @Autowired
    private com.sparkflows.swos.repository.WorkTimerRepository timerRepository;

    @Autowired
    private com.sparkflows.swos.repository.WorkItemMemberRepository memberRepository;

    @Autowired
    private com.sparkflows.swos.repository.NotificationRepository notificationRepository;

    public Page<User> getUsers(String search, Pageable pageable) {
        Specification<User> spec = (root, query, cb) -> {
            if (search == null || search.trim().isEmpty()) {
                return cb.conjunction();
            }
            String pattern = "%" + search.trim().toLowerCase() + "%";
            List<Predicate> predicates = new ArrayList<>();
            predicates.add(cb.like(cb.lower(root.get("firstName")), pattern));
            predicates.add(cb.like(cb.lower(root.get("lastName")), pattern));
            predicates.add(cb.like(cb.lower(root.get("email")), pattern));
            predicates.add(cb.like(cb.lower(root.get("department")), pattern));
            return cb.or(predicates.toArray(new Predicate[0]));
        };
        return userRepository.findAll(spec, pageable);
    }

    public User createUser(User user) {
        validate(user);
        userRepository.findByEmail(user.getEmail().strip()).ifPresent(o -> bad("A user with this email already exists"));
        user.setId(null);
        user.setEmail(user.getEmail().strip());
        user.setStatus("Active");
        user.setLastActive(null);   // set on first sign-in
        user.setRegion(region(user.getRegion()));
        user.setManager(manager(user.getManager(), user));
        user.setRoles(user.getRoles() == null ? new ArrayList<>() : resolveRoles(user.getRoles()));
        // A user needs a password to sign in; the administrator sets the first one.
        authService.setPassword(user, user.getNewPassword());
        return userRepository.save(user);
    }

    public Optional<User> getUserById(String id) {
        return userRepository.findById(id);
    }

    public User updateUser(String id, User updatedUser) {
        User user = find(id);
        validate(updatedUser);
        String email = updatedUser.getEmail().strip();
        userRepository.findByEmail(email).filter(o -> !o.getId().equals(id)).ifPresent(o -> bad("A user with this email already exists"));
        user.setFirstName(updatedUser.getFirstName().strip());
        user.setLastName(updatedUser.getLastName() == null ? null : updatedUser.getLastName().strip());
        // A new address may belong to someone else: the old Google account must not keep signing in.
        if (!email.equalsIgnoreCase(user.getEmail())) user.setGoogleSub(null);
        user.setEmail(email);
        user.setDepartment(updatedUser.getDepartment());
        user.setTeam(updatedUser.getTeam());
        // Left out = unchanged; empty = no manager.
        if (updatedUser.getManager() != null) user.setManager(manager(updatedUser.getManager(), user));
        user.setRegion(region(updatedUser.getRegion()));
        // Only replace roles when the caller sends them.
        if (updatedUser.getRoles() != null) {
            List<Role> roles = resolveRoles(updatedUser.getRoles());
            boolean adminAfter = !"Inactive".equalsIgnoreCase(user.getStatus()) && roles.stream().anyMatch(AdminAccess::isAdminRole);
            adminAccess.assertAdminRemains(u -> u.getId().equals(id) ? adminAfter : AdminAccess.isAdmin(u));
            user.setRoles(roles);
        }
        if (updatedUser.getNewPassword() != null && !updatedUser.getNewPassword().isEmpty()) authService.setPassword(user, updatedUser.getNewPassword());
        return userRepository.save(user);
    }

    public void deleteUser(String id) {
        User user = find(id);
        adminAccess.assertAdminRemains(u -> !u.getId().equals(id) && AdminAccess.isAdmin(u));
        sessions.revokeAll(id, null);
        timerRepository.findByUserId(id).ifPresent(timerRepository::delete);
        memberRepository.deleteByUserId(id);
        notificationRepository.deleteByUserId(id);
        List<User> managed = userRepository.findAll().stream().filter(u -> id.equals(u.getManager())).toList();
        managed.forEach(u -> u.setManager(null));
        userRepository.saveAll(managed);
        userRepository.delete(user);
    }

    /** Active ↔ Inactive. A missing status counts as Active. */
    public User toggleStatus(String id) {
        User user = find(id);
        boolean active = !"Inactive".equalsIgnoreCase(user.getStatus());
        if (active) adminAccess.assertAdminRemains(u -> !u.getId().equals(id) && AdminAccess.isAdmin(u));
        user.setStatus(active ? "Inactive" : "Active");
        if (active) sessions.revokeAll(id, null);   // deactivated: signed out everywhere
        return userRepository.save(user);
    }

    private User find(String id) {
        return userRepository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "User not found"));
    }

    private List<Role> resolveRoles(List<Role> sent) {
        List<String> ids = sent.stream().map(r -> r == null ? null : r.getId()).filter(Objects::nonNull).distinct().toList();
        List<Role> found = roleRepository.findAllById(ids);
        if (found.size() != ids.size()) bad("Unknown role");
        return new ArrayList<>(found);
    }

    private static void validate(User u) {
        if (u == null) bad("Body is required");
        if (u.getFirstName() == null || u.getFirstName().isBlank()) bad("First name is required");
        // The login may be an email or a plain username (e.g. "admin"), so only require something without spaces.
        if (u.getEmail() == null || u.getEmail().isBlank() || u.getEmail().strip().contains(" ")) bad("Email / login is required and can't contain spaces");
    }

    /** A user's id (what the form sends); older values may be an email or a name. */
    private String manager(String m, User of) {
        String manager = m == null || m.isBlank() ? null : m.strip();
        if (manager == null) return null;
        if (manager.length() > 255) bad("Manager must be at most 255 characters");
        if (manager.equals(of.getId()) || manager.equalsIgnoreCase(of.getEmail())) bad("Someone can't be their own manager");
        // Only when it changes, so people in a loop saved earlier can still be edited.
        if (of.getId() != null && !manager.equals(of.getManager())) refuseLoop(manager, of, userRepository.findAll());
        return manager;
    }

    /** Refuses a manager who (through their own managers) reports to this person. */
    static void refuseLoop(String manager, User of, List<User> all) {
        User first = managerIn(manager, all), at = first;
        Set<String> seen = new HashSet<>();
        while (at != null && seen.add(at.getId())) {
            if (at.getId().equals(of.getId())) {
                bad(at == first ? "Someone can't be their own manager"
                        : CurrentUserResolver.displayName(first) + " reports to " + CurrentUserResolver.displayName(of) + ", so can't be their manager too");
            }
            at = managerIn(at.getManager(), all);
        }
    }

    /** The user a manager value (an id; in older data an email or name) points to, or null. */
    private static User managerIn(String manager, List<User> all) {
        User probe = new User();
        probe.setManager(manager);
        return all.stream().filter(u -> TimesheetService.isManagedBy(probe, u)).findFirst().orElse(null);
    }

    private static String region(String r) {
        String region = r == null || r.isBlank() ? null : r.strip();
        if (region != null && region.length() > 120) bad("Region must be at most 120 characters");
        return region;
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
