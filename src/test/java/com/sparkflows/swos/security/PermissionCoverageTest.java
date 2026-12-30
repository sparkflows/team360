package com.sparkflows.swos.security;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.config.BeanDefinition;
import org.springframework.context.annotation.ClassPathScanningCandidateComponentProvider;
import org.springframework.core.type.filter.AnnotationTypeFilter;
import org.springframework.web.bind.annotation.*;

import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;

import static org.junit.jupiter.api.Assertions.assertTrue;

/** Every endpoint must declare how it is authorised, so a new endpoint can't slip through unchecked. */
class PermissionCoverageTest {

    private static final Set<String> ACTIONS = Set.copyOf(ModuleAccess.ACTIONS);

    @Test
    void everyEndpointDeclaresItsPermission() throws Exception {
        var scanner = new ClassPathScanningCandidateComponentProvider(false);
        scanner.addIncludeFilter(new AnnotationTypeFilter(RestController.class));
        List<String> problems = new ArrayList<>();
        int checked = 0;
        for (BeanDefinition bd : scanner.findCandidateComponents("com.sparkflows.swos")) {
            Class<?> c = Class.forName(bd.getBeanClassName());
            boolean classLevel = c.isAnnotationPresent(PermissionCheckedInCode.class);
            for (Method m : c.getDeclaredMethods()) {
                boolean write = m.isAnnotationPresent(PostMapping.class) || m.isAnnotationPresent(PutMapping.class)
                        || m.isAnnotationPresent(PatchMapping.class) || m.isAnnotationPresent(DeleteMapping.class);
                boolean read = m.isAnnotationPresent(GetMapping.class);
                if (m.isAnnotationPresent(RequestMapping.class)) problems.add(c.getSimpleName() + "." + m.getName() + ": use @GetMapping, @PostMapping, … so its permission can be checked");
                if (!write && !read) continue;
                checked++;
                RequiresPermission p = m.getAnnotation(RequiresPermission.class);
                if (p != null) {
                    if (!ACTIONS.contains(p.action())) problems.add(c.getSimpleName() + "." + m.getName() + ": unknown action " + p.action());
                    for (String mod : p.module())
                        if (!RolePermissions.MODULES.contains(mod)) problems.add(c.getSimpleName() + "." + m.getName() + ": unknown module " + mod);
                } else if ((read || !classLevel) && !m.isAnnotationPresent(PermissionCheckedInCode.class)) {
                    problems.add(c.getSimpleName() + "." + m.getName() + " has no @RequiresPermission or @PermissionCheckedInCode");
                }
            }
        }
        assertTrue(checked > 120, "expected to find the endpoints, found " + checked);
        assertTrue(problems.isEmpty(), String.join("\n", problems));
    }

    @Test
    void messagesReadNaturally() {
        assertTrue(ModuleAccess.describe("delete", "Requirements").equals("delete from requirements"));
        assertTrue(ModuleAccess.describe("view", "Projects", "Work Items").equals("view projects"));
        assertTrue(ModuleAccess.describe("create", "Timesheets", "My Work").equals("add to timesheets or my work"));
    }
}
