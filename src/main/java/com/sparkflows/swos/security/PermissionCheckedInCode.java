package com.sparkflows.swos.security;

import java.lang.annotation.*;

/**
 * Marks a handler (or all write handlers of a controller; reads need their own) whose access check lives in its body, because it depends on the
 * request (whose record it is, what is being changed) or uses another gate (AdminAccess, ApprovalAccess, LeadAccess),
 * or because it is deliberately open (sign-in, accepting an invitation). Say which in {@link #value()}.
 */
@Target({ElementType.METHOD, ElementType.TYPE})
@Retention(RetentionPolicy.RUNTIME)
@Documented
public @interface PermissionCheckedInCode {
    String value();
}
