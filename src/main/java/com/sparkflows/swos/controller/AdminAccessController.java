package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.PermissionCheckedInCode;
import com.sparkflows.swos.security.AdminAccess;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/** Whether the caller may change Administration settings (for the admin pages' banner and disabled buttons). */
@RestController
@RequestMapping("/api/admin/access")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class AdminAccessController {

    private final AdminAccess adminAccess;

    @PermissionCheckedInCode("Open: the caller's own administrator status")
    @GetMapping
    public ResponseEntity<AdminAccess.Status> get(HttpServletRequest req) {
        return ResponseEntity.ok(adminAccess.status(req));
    }
}
