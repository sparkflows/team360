package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.AdminAccess;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.AuthService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.Data;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;

/** Sign-in, sign-out, who am I, and password change. Login, Google sign-in and /config are public. */
@PermissionCheckedInCode("Sign-in, sign-out and the caller's own account: open to the caller")
@RestController
@RequestMapping("/api/auth")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class AuthController {

    private final AuthService authService;
    private final com.sparkflows.swos.service.GoogleSignInService google;
    private final CurrentUserResolver currentUserResolver;
    private final com.sparkflows.swos.security.SessionService sessions;
    private final com.sparkflows.swos.security.ApprovalAccess approvals;
    private final com.sparkflows.swos.security.TimesheetAccess timesheetAccess;
    private final com.sparkflows.swos.security.AdminAccess adminAccess;
    private final com.sparkflows.swos.security.LeadAccess leadAccess;
    private final com.sparkflows.swos.security.ModuleAccess moduleAccess;
    private final com.sparkflows.swos.security.BudgetAccess budgets;
    private final com.sparkflows.swos.security.HoursAccess hours;
    private final com.sparkflows.swos.security.AssignAccess assigning;
    private final com.sparkflows.swos.repository.UserRepository userRepository;
    private final com.sparkflows.swos.service.MailSettings mail;

    /** Body: {"email": login, "password": "...", "remember": true}. Returns the bearer token and who signed in. */
    @PostMapping("/login")
    public ResponseEntity<Map<String, Object>> login(@RequestBody LoginRequest request, HttpServletRequest http) {
        AuthService.LoginResult r = authService.login(request.getEmail(), request.getPassword(), Boolean.TRUE.equals(request.getRemember()),
                http.getHeader("User-Agent"));
        Map<String, Object> out = new LinkedHashMap<>();
        out.put("token", r.token());
        out.put("expiresAt", r.expiresAt());
        out.put("user", Map.of("id", r.user().getId(), "defaultPassword", r.defaultPassword()));   // the client then loads /me
        return ResponseEntity.ok(out);
    }

    /** Public: which sign-in options the login page offers. googleClientId is empty when Google sign-in is off. */
    @PermissionCheckedInCode("Public: sign-in options for the login page")
    @GetMapping("/config")
    public ResponseEntity<Map<String, Object>> config() {
        return ResponseEntity.ok(Map.of("googleClientId", google.clientId()));
    }

    /** Public. Body: {"credential": Google ID token, "remember": true}. Returns the bearer token, like /login. */
    @PostMapping("/google")
    public ResponseEntity<Map<String, Object>> google(@RequestBody GoogleRequest request, HttpServletRequest http) {
        var s = google.signIn(request.credential(), Boolean.TRUE.equals(request.remember()), http.getHeader("User-Agent"));
        return ResponseEntity.ok(Map.of("token", s.token(), "expiresAt", s.expiresAt()));
    }

    /** Ends the caller's session. Always succeeds. */
    @PostMapping("/logout")
    public ResponseEntity<Void> logout(HttpServletRequest http) {
        authService.logout(CurrentUserResolver.token(http));
        return ResponseEntity.noContent().build();
    }

    @PermissionCheckedInCode("Open: the caller's own profile")
    @GetMapping("/me")
    public ResponseEntity<Map<String, Object>> me(HttpServletRequest request) {
        User me = currentUserResolver.resolve(request).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        return ResponseEntity.ok(profile(me, request));
    }

    /** Body: {"roleId": "..."} — one of the caller's roles. Remembered as their preferred role for new sessions. */
    @PostMapping("/active-role")
    public ResponseEntity<Map<String, Object>> switchRole(@RequestBody Map<String, String> body, HttpServletRequest request) {
        var live = currentUserResolver.live(request).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        String roleId = body == null ? null : body.get("roleId");
        com.sparkflows.swos.entity.Role role = com.sparkflows.swos.security.RolePermissions.rolesOf(live.user()).stream()
                .filter(r -> r.getId().equals(roleId)).findFirst()
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "That isn't one of your roles"));
        sessions.setActiveRole(live.session(), role.getId());
        User u = live.user();
        u.setPreferredRoleId(role.getId());
        userRepository.save(u);
        return ResponseEntity.ok(profile(u, request));
    }

    /** Body: {"enabled": false}: whether the caller gets their notifications by email too. */
    @PutMapping("/email-notifications")
    public ResponseEntity<Map<String, Object>> emailNotifications(@RequestBody Map<String, Object> body, HttpServletRequest request) {
        User me = currentUserResolver.resolve(request).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        if (body == null || !(body.get("enabled") instanceof Boolean on)) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "enabled must be true or false");
        me.setEmailOptOut(on ? null : Boolean.TRUE);
        userRepository.save(me);
        return ResponseEntity.ok(profile(me, request));
    }

    /** Body: {"currentPassword": "...", "newPassword": "..."}. Signs out the caller's other sessions. */
    @PostMapping("/password")
    public ResponseEntity<Map<String, Object>> changePassword(@RequestBody Map<String, String> body, HttpServletRequest request) {
        User me = currentUserResolver.resolve(request).orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to continue"));
        int ended = authService.changePassword(me, body == null ? null : body.get("currentPassword"), body == null ? null : body.get("newPassword"),
                CurrentUserResolver.token(request));
        return ResponseEntity.ok(Map.of("signedOutOtherSessions", ended));
    }

    /**
     * Who's signed in and what their active role allows. With no role they can do nothing until an administrator
     * gives them one (unless no administrator exists yet).
     */
    private Map<String, Object> profile(User u, HttpServletRequest request) {
        var active = currentUserResolver.activeRole(request).orElse(null);
        boolean waiting = active == null && adminAccess.enforced();
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("id", u.getId());
        m.put("name", CurrentUserResolver.displayName(u));
        m.put("email", Objects.toString(u.getEmail(), ""));
        m.put("roles", com.sparkflows.swos.security.RolePermissions.rolesOf(u).stream().map(r -> Map.of("id", r.getId(), "name", r.getName())).toList());
        m.put("activeRole", active == null ? null : Map.of("id", active.getId(), "name", active.getName(), "homePage", com.sparkflows.swos.security.RolePermissions.home(active)));
        m.put("modules", active == null
                ? (waiting ? java.util.List.<String>of() : com.sparkflows.swos.security.RolePermissions.MODULES)
                : com.sparkflows.swos.security.RolePermissions.viewable(active));
        m.put("isAdmin", adminAccess.actingAsAdmin(request));
        m.put("holdsAdmin", AdminAccess.isAdmin(u));
        boolean approves = approvals.approvesAnyone(request);   // their reports', or anyone's for administrators
        m.put("canApproveTimesheets", !waiting && approves);
        m.put("canSeeOthersTimesheets", !waiting && timesheetAccess.seesOthers(request));   // administrators: everyone's; managers: their reports'; team leads: their team's
        m.put("canApproveLeave", !waiting && approves);
        m.put("canSeeBudgets", budgets.canSee(request));   // project budgets and spending
        m.put("canSeeAllHours", !waiting && hours.seesAll(request));   // everyone's logged hours; others see only their own
        m.put("canLead", leadAccess.canLead(request));   // team lead actions, e.g. importing test cases
        m.put("reassignWithin", waiting ? java.util.List.of() : assigning.people(request));   // people they may move work between; null = everyone
        m.put("permissions", moduleAccess.actions(request));   // module → actions the active role may take
        m.put("hasPassword", u.getPasswordHash() != null);   // false for people who only sign in with Google
        m.put("emailAvailable", mail.enabled() && com.sparkflows.swos.service.MailSettings.isAddress(u.getEmail()));
        m.put("emailNotifications", !Boolean.TRUE.equals(u.getEmailOptOut()));
        m.put("defaultPassword", authService.isDefaultPassword(u));
        return m;
    }

    public record GoogleRequest(String credential, Boolean remember) {}

    @Data
    public static class LoginRequest {
        private String email;
        private String password;
        private Boolean remember;
    }
}
