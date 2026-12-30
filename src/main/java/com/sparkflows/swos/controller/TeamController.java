package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.Team;
import com.sparkflows.swos.service.TeamService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;

import java.util.List;

@RestController
@RequestMapping("/api/teams")
public class TeamController {

    @Autowired
    private TeamService teamService;

    @RequiresPermission(module = {"Teams", "Projects", "Employees", "Administration"}, action = "view")
    @GetMapping
    public Page<Team> getAllTeams(Pageable pageable) {
        return teamService.getAllTeams(pageable);
    }

    /** The Teams page: every team with its people, projects and open work. */
    @RequiresPermission(module = {"Teams"}, action = "view")
    @GetMapping("/overview")
    public TeamService.Overview overview() { return teamService.overview(); }

    /** Number of people per team id, for the projects list. */
    @RequiresPermission(module = {"Teams", "Projects"}, action = "view")
    @GetMapping("/sizes")
    public java.util.Map<String, Long> sizes() { return teamService.sizes(); }

    @RequiresPermission(module = {"Teams", "Projects"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Team> getTeamById(@PathVariable String id) {
        return teamService.getTeamById(id)
                .map(ResponseEntity::ok)
                .orElse(ResponseEntity.notFound().build());
    }

    @RequiresPermission(module = {"Teams"}, action = "create")
    @PostMapping
    public Team createTeam(@RequestBody Team team) {
        return teamService.createTeam(team);
    }

    @RequiresPermission(module = {"Teams"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<Team> updateTeam(@PathVariable String id, @RequestBody Team team) {
        return ResponseEntity.ok(teamService.updateTeam(id, team));
    }

    @RequiresPermission(module = {"Teams"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteTeam(@PathVariable String id) {
        teamService.deleteTeam(id);
        return ResponseEntity.noContent().build();
    }
}
