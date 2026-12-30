package com.sparkflows.swos.security;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;
import java.util.Set;

/**
 * Every /api call needs a live session, except signing in and accepting an invitation. Unauthenticated calls get
 * 401 JSON, which the frontend turns into a redirect to the login page. Someone signed in without an active role may only
 * use /api/auth (who am I, password, sign out) until an administrator gives them one.
 */
@Component
@Order(10)
@RequiredArgsConstructor
public class AuthFilter extends OncePerRequestFilter {

    private static final Set<String> PUBLIC = Set.of("/api/auth/login", "/api/auth/google", "/api/auth/config", "/api/invitations/accept");

    private final CurrentUserResolver currentUser;
    private final AdminAccess adminAccess;

    @Override
    protected boolean shouldNotFilter(HttpServletRequest req) {
        String path = req.getRequestURI().substring(req.getContextPath().length());
        return "OPTIONS".equalsIgnoreCase(req.getMethod()) || !path.startsWith("/api/") || PUBLIC.contains(path);
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain) throws ServletException, IOException {
        if (currentUser.resolve(req).isEmpty()) {
            refuse(res, HttpServletResponse.SC_UNAUTHORIZED, "Sign in to continue");
            return;
        }
        String path = req.getRequestURI().substring(req.getContextPath().length());
        if (!path.startsWith("/api/auth/") && currentUser.activeRole(req).isEmpty() && adminAccess.enforced()) {
            refuse(res, HttpServletResponse.SC_FORBIDDEN, "Your account has no role yet. Ask an administrator to give you one.");
            return;
        }
        chain.doFilter(req, res);
    }

    private static void refuse(HttpServletResponse res, int status, String message) throws IOException {
        res.setStatus(status);
        res.setContentType("application/json");
        res.getWriter().write("{\"status\":" + status + ",\"message\":\"" + message + "\"}");
    }
}
