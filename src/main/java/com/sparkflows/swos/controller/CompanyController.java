package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.Company;
import com.sparkflows.swos.service.CompanyService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import java.util.List;

@RestController
@RequestMapping("/api/companies")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class CompanyController {

    private final CompanyService companyService;
    private final com.sparkflows.swos.service.OrganizationService organizationService;

    /** The Companies page. */
    @RequiresPermission(module = {"Companies"}, action = "view")
    @GetMapping("/overview")
    public com.sparkflows.swos.service.OrganizationService.Companies overview() { return organizationService.companies(); }

    @RequiresPermission(module = {"Companies", "Projects", "Administration"}, action = "view")
    @GetMapping
    public ResponseEntity<List<Company>> getAllCompanies() {
        return ResponseEntity.ok(companyService.findAll());
    }

    @RequiresPermission(module = {"Companies"}, action = "view")
    @GetMapping("/{id}")
    public ResponseEntity<Company> getCompanyById(@PathVariable String id) {
        return ResponseEntity.ok(companyService.findById(id));
    }

    @RequiresPermission(module = {"Companies"}, action = "create")
    @PostMapping
    public ResponseEntity<Company> createCompany(@RequestBody Company company) {
        return ResponseEntity.ok(companyService.create(company));
    }

    @RequiresPermission(module = {"Companies"}, action = "edit")
    @PutMapping("/{id}")
    public ResponseEntity<Company> updateCompany(@PathVariable String id, @RequestBody Company company) {
        return ResponseEntity.ok(companyService.update(id, company));
    }

    @RequiresPermission(module = {"Companies"}, action = "delete")
    @DeleteMapping("/{id}")
    public ResponseEntity<Void> deleteCompany(@PathVariable String id) {
        companyService.delete(id);
        return ResponseEntity.ok().build();
    }
}
