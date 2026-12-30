package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.Role;
import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.Optional;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

/** Who gets past the filter: nobody signed out, and without a role only /api/auth. */
class AuthFilterTest {

    private final CurrentUserResolver currentUser = mock(CurrentUserResolver.class);
    private final AdminAccess admins = mock(AdminAccess.class);

    private int status(String path, boolean signedIn, boolean hasRole, boolean adminExists) throws Exception {
        when(currentUser.resolve(any())).thenReturn(signedIn ? Optional.of(new User()) : Optional.empty());
        when(currentUser.activeRole(any())).thenReturn(hasRole ? Optional.of(new Role()) : Optional.empty());
        when(admins.enforced()).thenReturn(adminExists);
        MockHttpServletResponse res = new MockHttpServletResponse();
        MockFilterChain chain = new MockFilterChain();
        new AuthFilter(currentUser, admins).doFilter(new MockHttpServletRequest("GET", path), res, chain);
        assertEquals(res.getStatus() == 200, chain.getRequest() != null, "only a 200 may reach the API");
        return res.getStatus();
    }

    @Test
    void signedOut() throws Exception {
        assertEquals(401, status("/api/projects", false, false, true));
        assertEquals(401, status("/api/auth/signup", false, false, true));   // public sign-up is gone
        assertEquals(200, status("/api/auth/login", false, false, true));
        assertEquals(200, status("/api/auth/google", false, false, true));
        assertEquals(200, status("/api/invitations/accept", false, false, true));
    }

    @Test
    void withoutARoleOnlyOwnAccount() throws Exception {
        assertEquals(403, status("/api/projects", true, false, true));
        assertEquals(403, status("/api/authors", true, false, true));
        assertEquals(200, status("/api/auth/me", true, false, true));
        assertEquals(200, status("/api/projects", true, true, true));
        assertEquals(200, status("/api/projects", true, false, false));   // first set-up: no administrator yet
    }
}
