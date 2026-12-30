package com.sparkflows.swos.controller;

import com.sparkflows.swos.controller.dto.BulkAssignManagerRequest;
import com.sparkflows.swos.controller.dto.BulkAssignSquadRequest;
import com.sparkflows.swos.entity.Engineer;
import com.sparkflows.swos.security.ModuleAccess;
import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.service.EngineerService;
import com.sparkflows.swos.service.OrganizationService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

import java.util.List;

@RestController
@RequestMapping("/api/engineers")
@RequiredArgsConstructor
public class EngineerController {

    private final EngineerService engineerService;
    private final OrganizationService organizationService;
    private final ModuleAccess access;

    @RequiresPermission(module = {"Employees"}, action = "view")
    @GetMapping
    public List<Engineer> getAllEngineers() { return engineerService.getAllEngineers(); }

    /** The Employees page. */
    @RequiresPermission(module = {"Employees"}, action = "view")
    @GetMapping("/overview")
    public OrganizationService.Employees overview(HttpServletRequest req) { return organizationService.employees(sees(req)); }

    @RequiresPermission(module = {"Employees"}, action = "view")
    @GetMapping("/{id}")
    public Engineer getEngineerById(@PathVariable String id) { return engineerService.getEngineerById(id); }

    /** One employee's page. */
    @RequiresPermission(module = {"Employees"}, action = "view")
    @GetMapping("/{id}/profile")
    public OrganizationService.Profile profile(@PathVariable String id, HttpServletRequest req) {
        return organizationService.profile(engineerService.getEngineerById(id), sees(req));
    }

    private OrganizationService.Sees sees(HttpServletRequest req) {
        return new OrganizationService.Sees(access.can(req, "view", "Capacity"), access.can(req, "view", "Work Items"), access.can(req, "view", "Skills Matrix"), access.can(req, "create", "Employees"));
    }

    @RequiresPermission(module = {"Employees"}, action = "create")
    @PostMapping
    public Engineer createEngineer(@RequestBody Engineer engineer) { return engineerService.createEngineer(engineer); }

    @RequiresPermission(module = {"Employees"}, action = "edit")
    @PutMapping("/{id}")
    public Engineer updateEngineer(@PathVariable String id, @RequestBody Engineer engineer) { return engineerService.updateEngineer(id, engineer); }

    @RequiresPermission(module = {"Employees"}, action = "edit")
    @PutMapping("/squads")
    public ResponseEntity<Void> bulkAssignSquad(@RequestBody BulkAssignSquadRequest request) {
        engineerService.bulkAssignSquad(request.getEmployeeIds(), request.getSquadName(), request.getDepartmentName());
        return ResponseEntity.noContent().build();
    }

    @RequiresPermission(module = {"Employees"}, action = "edit")
    @PutMapping("/manager")
    public ResponseEntity<Void> bulkAssignManager(@RequestBody BulkAssignManagerRequest request) {
        engineerService.bulkAssignManager(request.getEmployeeIds(), request.getManagerName());
        return ResponseEntity.noContent().build();
    }

    @RequiresPermission(module = {"Employees"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteEngineer(@PathVariable String id) {
        engineerService.deleteEngineer(id);
        return ResponseEntity.noContent().build();
    }
}
