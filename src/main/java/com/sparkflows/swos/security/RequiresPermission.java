package com.sparkflows.swos.security;

import java.lang.annotation.*;

/**
 * The caller's ACTIVE role must have {@link #action()} on at least one of {@link #module()} (Roles &amp; Permissions
 * names, see {@link RolePermissions#MODULES}). Checked by {@link PermissionInterceptor} before the handler runs.
 * Acting as an administrator always passes; a user with no role is refused.
 *
 * <p>Reads need "view". Many screens load data from other areas (a project picker, a list of people), so a read lists
 * every module whose screens use it, the owning module first. When a screen starts using another area's data, add its
 * module there.
 *
 * <p>Every handler carries this or {@link PermissionCheckedInCode}; a test enforces that.
 */
@Target(ElementType.METHOD)
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface RequiresPermission {
    /** Any one of these modules is enough. */
    String[] module();

    /** One of view, create, edit, delete, assign, approve. */
    String action();
}
