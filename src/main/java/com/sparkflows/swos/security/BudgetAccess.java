package com.sparkflows.swos.security;

import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * Who sees project budgets and spending: roles that can open Reports (which include cost), and roles that create or
 * change projects. Everyone else with View on Projects sees the project without its money.
 */
@Component
@RequiredArgsConstructor
public class BudgetAccess {

    private final ModuleAccess modules;

    public boolean canSee(HttpServletRequest req) {
        return modules.can(req, "view", "Reports") || modules.can(req, "create", "Projects")
                || modules.can(req, "edit", "Projects") || modules.can(req, "delete", "Projects");
    }

    public void require(HttpServletRequest req) {
        if (!canSee(req)) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "Your role can't see project budgets and spending.");
    }
}
