package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.SessionService;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.oauth2.core.DelegatingOAuth2TokenValidator;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.util.*;
import java.util.stream.Collectors;

/**
 * "Sign in with Google". The browser gets a signed ID token from Google; here its signature, issuer, audience and
 * expiry are checked, then it is exchanged for a normal session. The person is matched by their linked Google account,
 * then by email. Otherwise a pending invitation is accepted, or (if auto-create-users is on, for
 * the company's own Workspace domains) an account without roles is created. Off until swos.google.client-id is set.
 */
@Service
@Slf4j
public class GoogleSignInService {

    private static final Set<String> ISSUERS = Set.of("https://accounts.google.com", "accounts.google.com");

    private final UserRepository users;
    private final InvitationService invitations;
    private final SessionService sessions;
    private final String clientId;
    private final Set<String> domains;
    private final boolean autoCreate;
    private final JwtDecoder decoder;

    public GoogleSignInService(UserRepository users, InvitationService invitations, SessionService sessions,
                               @Value("${swos.google.client-id:}") String clientId,
                               @Value("${swos.google.allowed-domains:}") String allowedDomains,
                               @Value("${swos.google.auto-create-users:false}") boolean autoCreate,
                               @Value("${swos.google.jwks-uri:https://www.googleapis.com/oauth2/v3/certs}") String jwksUri) {
        this.users = users;
        this.invitations = invitations;
        this.sessions = sessions;
        this.clientId = clientId.strip();
        this.domains = Arrays.stream(allowedDomains.split(",")).map(d -> d.strip().toLowerCase(Locale.ROOT))
                .filter(d -> !d.isEmpty()).collect(Collectors.toUnmodifiableSet());
        this.autoCreate = autoCreate;
        NimbusJwtDecoder d = NimbusJwtDecoder.withJwkSetUri(jwksUri).build();   // keys are fetched on first use and cached
        d.setJwtValidator(new DelegatingOAuth2TokenValidator<>(
                new JwtTimestampValidator(),
                new JwtClaimValidator<Object>(JwtClaimNames.EXP, Objects::nonNull),
                new JwtClaimValidator<Object>(JwtClaimNames.ISS, iss -> iss != null && ISSUERS.contains(iss.toString())),
                new JwtClaimValidator<Collection<String>>(JwtClaimNames.AUD, aud -> aud != null && aud.contains(this.clientId))));
        this.decoder = d;
    }

    public boolean enabled() { return !clientId.isEmpty(); }

    /** Public OAuth client id for the browser (not a secret); empty when Google sign-in is off. */
    public String clientId() { return clientId; }

    @Transactional
    public SessionService.Issued signIn(String credential, boolean remember, String userAgent) {
        if (!enabled()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "Google sign-in isn't set up");
        if (credential == null || credential.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Google credential is required");
        Jwt jwt = verify(credential);

        String sub = jwt.getSubject(), email = jwt.getClaimAsString("email"), hd = jwt.getClaimAsString("hd");
        if (sub == null || email == null || !"true".equals(String.valueOf(jwt.getClaims().get("email_verified"))))
            throw forbidden("Google hasn't verified this account's email address.");
        // Google vouches for the current owner of an address only for Gmail and Workspace accounts. Other addresses were
        // merely confirmed once, so they mustn't unlock an account here.
        if (hd == null && !email.toLowerCase(Locale.ROOT).endsWith("@gmail.com"))
            throw forbidden("Use your Gmail or Google Workspace account to sign in.");

        User user = users.findByGoogleSub(sub).or(() -> users.findByEmail(email)).orElseGet(() -> provision(jwt, email, hd));
        if ("Inactive".equalsIgnoreCase(user.getStatus())) throw forbidden("This account is deactivated. Ask an administrator.");
        if (user.getGoogleSub() == null) user.setGoogleSub(sub);
        else if (!user.getGoogleSub().equals(sub)) throw forbidden("This user is linked to a different Google account. Ask an administrator.");
        user.setLastActive(new Date());
        user = users.save(user);
        return sessions.create(user, remember, userAgent);
    }

    private Jwt verify(String credential) {
        try {
            return decoder.decode(credential);
        } catch (BadJwtException e) {
            log.info("Rejected a Google credential: {}", e.getMessage());
            throw new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Google sign-in failed. Try again.");
        } catch (JwtException e) {
            log.warn("Couldn't check a Google credential", e);
            throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Can't reach Google to check the sign-in. Try again shortly.");
        }
    }

    private User provision(Jwt jwt, String email, String hd) {
        String first = jwt.getClaimAsString("given_name"), last = jwt.getClaimAsString("family_name");
        if (first == null || first.isBlank()) first = email.substring(0, email.indexOf('@'));
        Optional<User> invited = invitations.acceptVerified(email, first, last);
        if (invited.isPresent()) return invited.get();
        if (!autoCreate || hd == null || !domains.contains(hd.toLowerCase(Locale.ROOT)))
            throw forbidden("There's no account for " + email + ". Ask an administrator to invite you.");
        User u = new User();
        u.setEmail(email);
        u.setFirstName(first);
        u.setLastName(last);
        u.setStatus("Active");
        u.setRoles(new ArrayList<>());
        log.info("Created a user on first Google sign-in (domain {}).", hd);
        return u;
    }

    private static ResponseStatusException forbidden(String m) { return new ResponseStatusException(HttpStatus.FORBIDDEN, m); }
}
