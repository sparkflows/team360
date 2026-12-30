package com.sparkflows.swos.service;

import com.nimbusds.jose.JWSAlgorithm;
import com.nimbusds.jose.JWSHeader;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.JWKSet;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.JWTClaimsSet;
import com.nimbusds.jwt.SignedJWT;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.security.SessionService;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.*;
import org.mockito.ArgumentCaptor;
import org.springframework.web.server.ResponseStatusException;

import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.time.Instant;
import java.time.LocalDateTime;
import java.util.Date;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Which Google ID tokens are accepted, and whose account they open. Google's keys are replaced by a local key server. */
class GoogleSignInServiceTest {

    private static final String CLIENT = "client-1";
    private static RSAKey key, otherKey;
    private static HttpServer server;

    private final UserRepository users = mock(UserRepository.class);
    private final InvitationService invitations = mock(InvitationService.class);
    private final SessionService sessions = mock(SessionService.class);

    @BeforeAll
    static void keys() throws Exception {
        key = new RSAKeyGenerator(2048).keyID("k1").generate();
        otherKey = new RSAKeyGenerator(2048).keyID("k1").generate();
        byte[] jwks = new JWKSet(key.toPublicJWK()).toString().getBytes();
        server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
        server.createContext("/", x -> {
            x.getResponseHeaders().add("Content-Type", "application/json");
            x.sendResponseHeaders(200, jwks.length);
            x.getResponseBody().write(jwks);
            x.close();
        });
        server.start();
    }

    @AfterAll
    static void stop() { server.stop(0); }

    @BeforeEach
    void stubs() {
        when(users.save(any())).thenAnswer(i -> i.getArgument(0));
        when(users.findByGoogleSub(any())).thenReturn(Optional.empty());
        when(users.findByEmail(any())).thenReturn(Optional.empty());
        when(invitations.acceptVerified(any(), any(), any())).thenReturn(Optional.empty());
        when(sessions.create(any(), anyBoolean(), any())).thenReturn(new SessionService.Issued("swos_x", LocalDateTime.now()));
    }

    private GoogleSignInService service(String clientId, boolean autoCreate) {
        return new GoogleSignInService(users, invitations, sessions, clientId, "acme.test, other.test", autoCreate,
                "http://" + server.getAddress().getAddress().getHostAddress() + ":" + server.getAddress().getPort() + "/");
    }

    private static JWTClaimsSet.Builder claims() {
        return new JWTClaimsSet.Builder().issuer("https://accounts.google.com").audience(CLIENT).subject("sub-1")
                .expirationTime(Date.from(Instant.now().plusSeconds(600))).issueTime(new Date())
                .claim("email", "ann@acme.test").claim("email_verified", true).claim("hd", "acme.test")
                .claim("given_name", "Ann").claim("family_name", "Lee");
    }

    private static String sign(JWTClaimsSet.Builder c, RSAKey k) throws Exception {
        SignedJWT jwt = new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("k1").build(), c.build());
        jwt.sign(new RSASSASigner(k));
        return jwt.serialize();
    }

    private void refused(int status, String token) {
        var e = assertThrows(ResponseStatusException.class, () -> service(CLIENT, true).signIn(token, false, null));
        assertEquals(status, e.getStatusCode().value(), e.getReason());
        verify(sessions, never()).create(any(), anyBoolean(), any());
        verify(users, never()).save(any());
    }

    private static User user(String status, String sub) {
        User u = new User();
        u.setId("u1");
        u.setEmail("ann@acme.test");
        u.setStatus(status);
        u.setGoogleSub(sub);
        return u;
    }

    private User signedIn() {
        ArgumentCaptor<User> c = ArgumentCaptor.forClass(User.class);
        verify(sessions).create(c.capture(), anyBoolean(), any());
        return c.getValue();
    }

    @Test
    void badTokensAreRefused() throws Exception {
        refused(401, "not-a-token");
        refused(401, sign(claims(), otherKey));
        refused(401, sign(claims().audience("another-app"), key));
        refused(401, sign(claims().issuer("https://evil.test"), key));
        refused(401, sign(claims().issueTime(Date.from(Instant.now().minusSeconds(7200))).expirationTime(Date.from(Instant.now().minusSeconds(600))), key));
        refused(401, sign(claims().expirationTime(null), key));
    }

    @Test
    void emailsGoogleDoesNotVouchForAreRefused() throws Exception {
        when(users.findByEmail("ann@acme.test")).thenReturn(Optional.of(user("Active", null)));
        refused(403, sign(claims().claim("email_verified", false), key));
        refused(403, sign(claims().claim("hd", null), key));
    }

    @Test
    void existingUserIsLinkedOnFirstSignIn() throws Exception {
        User u = user("Active", null);
        when(users.findByEmail("ann@acme.test")).thenReturn(Optional.of(u));
        service(CLIENT, true).signIn(sign(claims(), key), true, null);
        assertSame(u, signedIn());
        assertEquals("sub-1", u.getGoogleSub());
    }

    @Test
    void linkedAccountWinsOverEmail() throws Exception {
        User u = user("Active", "sub-1");
        when(users.findByGoogleSub("sub-1")).thenReturn(Optional.of(u));
        service(CLIENT, true).signIn(sign(claims().claim("email", "renamed@acme.test"), key), false, null);
        assertSame(u, signedIn());
    }

    @Test
    void inactiveOrDifferentlyLinkedUsersAreRefused() throws Exception {
        when(users.findByEmail("ann@acme.test")).thenReturn(Optional.of(user("Inactive", null)));
        refused(403, sign(claims(), key));
        when(users.findByEmail("ann@acme.test")).thenReturn(Optional.of(user("Active", "someone-else")));
        refused(403, sign(claims(), key));
    }

    @Test
    void newPersonFromCompanyDomainGetsAnAccountWithoutRoles() throws Exception {
        service(CLIENT, true).signIn(sign(claims(), key), false, null);
        User u = signedIn();
        assertEquals("Ann", u.getFirstName());
        assertEquals("sub-1", u.getGoogleSub());
        assertTrue(u.getRoles().isEmpty());
        assertNull(u.getPasswordHash());
    }

    @Test
    void strangersNeedAnInvitation() throws Exception {
        refused(403, sign(claims().claim("email", "x@stranger.test").claim("hd", "stranger.test"), key));
        refused(403, sign(claims().claim("email", "x@gmail.com").claim("hd", null), key));
        var e = assertThrows(ResponseStatusException.class, () -> service(CLIENT, false).signIn(sign(claims(), key), false, null));
        assertEquals(403, e.getStatusCode().value());

        User invited = user("Active", null);
        when(invitations.acceptVerified(eq("x@gmail.com"), any(), any())).thenReturn(Optional.of(invited));
        service(CLIENT, true).signIn(sign(claims().claim("email", "x@gmail.com").claim("hd", null), key), false, null);
        assertSame(invited, signedIn());
    }

    @Test
    void offWithoutAClientId() {
        var e = assertThrows(ResponseStatusException.class, () -> service("", true).signIn("x", false, null));
        assertEquals(404, e.getStatusCode().value());
    }
}
