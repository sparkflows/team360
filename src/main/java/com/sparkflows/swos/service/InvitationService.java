package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Invitation;
import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.InvitationRepository;
import com.sparkflows.swos.repository.RoleRepository;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.SessionService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.security.SecureRandom;
import java.time.LocalDateTime;
import java.util.*;

/**
 * Invitations: an administrator invites someone (one at a time or in bulk); they open the link, set a password and
 * get an account with the profile and roles chosen in the invitation. Links expire after 7 days and are single-use;
 * only the token's hash is stored, so a lost link is replaced with "regenerate" rather than looked up.
 */
@Service
@RequiredArgsConstructor
public class InvitationService {

    public static final int VALID_DAYS = 7, MAX_BULK = 500;
    public static final String PENDING = "Pending", ACCEPTED = "Accepted", REVOKED = "Revoked", EXPIRED = "Expired";

    private final InvitationRepository repository;
    private final UserRepository userRepository;
    private final RoleRepository roleRepository;
    private final SessionService sessions;
    private final AuthService authService;
    private final SecureRandom random = new SecureRandom();

    public record Input(String email, String firstName, String lastName, String team, String department, String region,
                        List<String> roleIds, List<String> roleNames, String engineerId) {}
    public record RoleRef(String id, String name) {}
    public record View(String id, String email, String firstName, String lastName, String team, String department, String region,
                       List<RoleRef> roles, String status, LocalDateTime expiresAt, String invitedByName, LocalDateTime createdAt,
                       LocalDateTime acceptedAt, String engineerId) {}
    /** token is returned only when an invitation is created or its link regenerated. */
    public record Created(View invitation, String token) {}
    public record RowResult(int row, String email, List<String> errors, Created created) {}
    public record BulkResult(boolean ok, int created, List<RowResult> rows) {}

    @Transactional(readOnly = true)
    public List<View> list() {
        Map<String, Role> roles = roleMap();
        return repository.findAll().stream().sorted(Comparator.comparing(Invitation::getCreatedAt, Comparator.nullsLast(Comparator.reverseOrder())))
                .map(i -> view(i, roles)).toList();
    }

    @Transactional
    public Created create(Input in, User by) {
        Map<String, Role> roles = roleMap();
        List<String> errors = new ArrayList<>();
        Invitation inv = build(in, roles, errors, Set.of(), userEmails());
        if (!errors.isEmpty()) bad(String.join("; ", errors));
        return issue(inv, by, roles);
    }

    /** All-or-nothing: if any row has problems nothing is created and every row's problems are returned. */
    @Transactional
    public BulkResult bulk(List<Input> rows, boolean dryRun, User by) {
        if (rows == null || rows.isEmpty()) bad("Add at least one row");
        if (rows.size() > MAX_BULK) bad("At most " + MAX_BULK + " invitations at a time");
        Map<String, Role> roles = roleMap();
        Set<String> seen = new HashSet<>(), taken = userEmails();
        List<Invitation> built = new ArrayList<>();
        List<List<String>> errs = new ArrayList<>();
        for (Input in : rows) {
            List<String> e = new ArrayList<>();
            Invitation inv = build(in, roles, e, seen, taken);
            if (inv != null && inv.getEmail() != null) seen.add(inv.getEmail().toLowerCase(Locale.ROOT));
            built.add(inv);
            errs.add(e);
        }
        boolean ok = errs.stream().allMatch(List::isEmpty);
        List<RowResult> out = new ArrayList<>();
        int created = 0;
        for (int i = 0; i < rows.size(); i++) {
            Created c = null;
            if (ok && !dryRun) { c = issue(built.get(i), by, roles); created++; }
            out.add(new RowResult(i + 1, rows.get(i) == null ? null : rows.get(i).email(), errs.get(i), c));
        }
        return new BulkResult(ok, created, out);
    }

    /** New link (the old one stops working) and a fresh 7 days. Not for accepted invitations. */
    @Transactional
    public Created regenerate(String id, User by) {
        Invitation inv = find(id);
        if (ACCEPTED.equals(inv.getStatus())) bad("Already accepted: " + inv.getEmail() + " has an account");
        if (userRepository.findByEmail(inv.getEmail()).isPresent()) bad(inv.getEmail() + " already has an account");
        return issue(inv, by, roleMap());
    }

    @Transactional
    public void revoke(String id) {
        Invitation inv = find(id);
        if (ACCEPTED.equals(inv.getStatus())) bad("Already accepted; deactivate the user instead");
        inv.setStatus(REVOKED);
        repository.save(inv);
    }

    /** What the accept page shows for a link (public). */
    @Transactional(readOnly = true)
    public Map<String, Object> peek(String token) {
        Invitation inv = byToken(token);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("email", inv.getEmail());
        m.put("firstName", inv.getFirstName());
        m.put("lastName", inv.getLastName());
        m.put("invitedByName", inv.getInvitedByName());
        m.put("status", statusOf(inv));
        m.put("expiresAt", inv.getExpiresAt());
        return m;
    }

    /** Creates the account from the invitation and signs the person in. Returns the session. */
    @Transactional
    public SessionService.Issued accept(String token, String password, String firstName, String lastName, String userAgent) {
        Invitation inv = byToken(token);
        String st = statusOf(inv);
        if (!PENDING.equals(st)) bad(switch (st) {
            case ACCEPTED -> "This invitation was already used. Sign in instead.";
            case REVOKED -> "This invitation was cancelled. Ask an administrator for a new one.";
            default -> "This invitation has expired. Ask an administrator to send a new link.";
        });
        if (userRepository.findByEmail(inv.getEmail()).isPresent()) bad("An account for " + inv.getEmail() + " already exists. Sign in instead.");
        String first = text(firstName) != null ? text(firstName) : inv.getFirstName();
        if (first == null) bad("Enter your first name");
        User u = newUser(inv, first, text(lastName) != null ? text(lastName) : inv.getLastName());
        authService.setPassword(u, password);
        return sessions.create(complete(inv, u), false, userAgent);
    }

    /**
     * Accepts the pending invitation for an email the caller has already proven to own (Google sign-in), without a
     * password. Empty if there is none.
     */
    @Transactional
    public Optional<User> acceptVerified(String email, String firstName, String lastName) {
        return repository.findByEmailIgnoreCaseAndStatus(email, PENDING).stream().filter(i -> PENDING.equals(statusOf(i))).findFirst()
                .map(inv -> complete(inv, newUser(inv,
                        text(inv.getFirstName()) != null ? inv.getFirstName() : firstName,
                        text(inv.getLastName()) != null ? inv.getLastName() : lastName)));
    }

    // ---------- helpers ----------

    private User newUser(Invitation inv, String firstName, String lastName) {
        User u = new User();
        u.setEmail(inv.getEmail());
        u.setFirstName(firstName);
        u.setLastName(lastName);
        u.setTeam(inv.getTeam());
        u.setDepartment(inv.getDepartment());
        u.setRegion(inv.getRegion());
        u.setStatus("Active");
        List<String> ids = inv.getRoleIds() == null ? List.of() : inv.getRoleIds();
        u.setRoles(new ArrayList<>(roleRepository.findAllById(ids)));   // roles deleted since the invite are skipped
        u.setLastActive(new Date());
        return u;
    }

    private User complete(Invitation inv, User u) {
        u = userRepository.save(u);
        inv.setStatus(ACCEPTED);
        inv.setAcceptedAt(LocalDateTime.now());
        inv.setAcceptedUserId(u.getId());
        repository.save(inv);
        return u;
    }

    private Invitation build(Input in, Map<String, Role> roles, List<String> errors, Set<String> batchEmails, Set<String> taken) {
        if (in == null) { errors.add("Empty row"); return null; }
        String email = text(in.email());
        if (email == null) errors.add("Email is required");
        else if (email.contains(" ") || email.length() > 200 || !email.contains("@")) errors.add("\"" + email + "\" isn't a valid email");
        else {
            String key = email.toLowerCase(Locale.ROOT);
            if (batchEmails.contains(key)) errors.add(email + " appears twice in this list");
            if (taken.contains(key))
                errors.add(email + " already has an account");
            else if (repository.findByEmailIgnoreCaseAndStatus(email, PENDING).stream().anyMatch(i -> PENDING.equals(statusOf(i))))
                errors.add(email + " already has a pending invitation (regenerate its link instead)");
        }
        for (String[] f : new String[][]{{"First name", in.firstName()}, {"Last name", in.lastName()}, {"Team", in.team()}, {"Department", in.department()}, {"Region", in.region()}}) {
            if (f[1] != null && f[1].length() > 120) errors.add(f[0] + " is too long");
        }
        List<String> roleIds = new ArrayList<>();
        for (String id : Optional.ofNullable(in.roleIds()).orElse(List.of())) {
            if (id == null || id.isBlank()) continue;
            if (roles.containsKey(id)) roleIds.add(id); else errors.add("Unknown role id " + id);
        }
        for (String name : Optional.ofNullable(in.roleNames()).orElse(List.of())) {
            if (name == null || name.isBlank()) continue;
            Optional<Role> r = roles.values().stream().filter(x -> x.getName().equalsIgnoreCase(name.strip())).findFirst();
            if (r.isPresent()) { if (!roleIds.contains(r.get().getId())) roleIds.add(r.get().getId()); }
            else errors.add("Unknown role \"" + name.strip() + "\"");
        }
        Invitation inv = new Invitation();
        inv.setEmail(email);
        inv.setFirstName(text(in.firstName()));
        inv.setLastName(text(in.lastName()));
        inv.setTeam(text(in.team()));
        inv.setDepartment(text(in.department()));
        inv.setRegion(text(in.region()));
        inv.setRoleIds(roleIds);
        inv.setEngineerId(text(in.engineerId()));
        return inv;
    }

    private Created issue(Invitation inv, User by, Map<String, Role> roles) {
        byte[] raw = new byte[32];
        random.nextBytes(raw);
        String token = "inv_" + Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        inv.setTokenHash(SessionService.hash(token));
        inv.setStatus(PENDING);
        inv.setExpiresAt(LocalDateTime.now().plusDays(VALID_DAYS));
        inv.setInvitedById(by.getId());
        inv.setInvitedByName(CurrentUserResolver.displayName(by));
        if (inv.getCreatedAt() == null) inv.setCreatedAt(LocalDateTime.now());
        inv = repository.save(inv);
        return new Created(view(inv, roles), token);
    }

    private Invitation byToken(String token) {
        if (token == null || !token.startsWith("inv_") || token.length() > 100)
            throw new ResponseStatusException(HttpStatus.NOT_FOUND, "This invitation link isn't valid");
        return repository.findByTokenHash(SessionService.hash(token))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "This invitation link isn't valid (it may have been replaced by a newer one)"));
    }

    static String statusOf(Invitation i) {
        if (PENDING.equals(i.getStatus()) && i.getExpiresAt() != null && i.getExpiresAt().isBefore(LocalDateTime.now())) return EXPIRED;
        return i.getStatus();
    }

    private View view(Invitation i, Map<String, Role> roles) {
        List<RoleRef> rs = Optional.ofNullable(i.getRoleIds()).orElse(List.of()).stream().filter(roles::containsKey)
                .map(id -> new RoleRef(id, roles.get(id).getName())).toList();
        return new View(i.getId(), i.getEmail(), i.getFirstName(), i.getLastName(), i.getTeam(), i.getDepartment(), i.getRegion(), rs,
                statusOf(i), i.getExpiresAt(), i.getInvitedByName(), i.getCreatedAt(), i.getAcceptedAt(), i.getEngineerId());
    }

    private Set<String> userEmails() {
        Set<String> s = new HashSet<>();
        userRepository.findAll().forEach(u -> { if (u.getEmail() != null) s.add(u.getEmail().toLowerCase(Locale.ROOT)); });
        return s;
    }

    private Map<String, Role> roleMap() {
        Map<String, Role> m = new HashMap<>();
        roleRepository.findAll().forEach(r -> m.put(r.getId(), r));
        return m;
    }

    private Invitation find(String id) {
        return repository.findById(id == null ? "" : id).orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Invitation not found"));
    }

    private static String text(String s) { return s == null || s.isBlank() ? null : s.strip(); }
    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
