package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.repository.UserRepository;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * Whose work the caller may reassign. Administrators and roles that change projects (e.g. Project Manager): anyone's.
 * Team leads and everyone else: only within their own team, meaning themselves, the people who report to them and the
 * people in their team ({@link TimesheetAccess}). Both the person losing the work and the one getting it must be in it.
 * Creating new work for someone isn't limited.
 */
@Component
@RequiredArgsConstructor
public class AssignAccess {

    private final ModuleAccess modules;
    private final TimesheetAccess team;
    private final UserRepository users;

    public boolean anyone(HttpServletRequest req) { return modules.can(req, "edit", "Projects"); }

    /** The people the caller may move work between, or null when that's everyone. */
    public List<String> people(HttpServletRequest req) {
        return anyone(req) ? null : users.findAll().stream().filter(team.visibleTo(req)).map(User::getId).toList();
    }

    /** 403 when giving any of these items to this person (null or blank = nobody) goes outside the caller's team. */
    public void requireReassign(HttpServletRequest req, List<WorkItem> items, String to) {
        String target = to == null || to.isBlank() ? null : to.strip();
        List<WorkItem> moving = items.stream().filter(w -> !Objects.equals(w.getAssigneeId(), target)).toList();
        if (moving.isEmpty() || anyone(req)) return;
        var mine = team.visibleTo(req);
        for (WorkItem w : moving) {
            if (outside(w.getAssigneeId(), mine).isPresent()) refuse(w.getCode() + " belongs to " + w.getAssigneeName() + ", who isn't in your team.");
        }
        outside(target, mine).ifPresent(u -> refuse(CurrentUserResolver.displayName(u) + " isn't in your team."));
    }

    /** The person, if they exist and aren't in the team (work of deleted people is free to take). */
    private Optional<User> outside(String id, java.util.function.Predicate<User> mine) {
        return id == null ? Optional.empty() : users.findById(id).filter(mine.negate());
    }

    private static void refuse(String why) {
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, why + " You can only reassign work within your team; ask a project manager or administrator.");
    }
}
