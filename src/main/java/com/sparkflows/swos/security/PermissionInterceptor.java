package com.sparkflows.swos.security;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.RequiredArgsConstructor;
import org.springframework.context.annotation.Configuration;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

/** Enforces {@link RequiresPermission} on API handlers (after AuthFilter has checked the session). */
@Configuration
@RequiredArgsConstructor
public class PermissionInterceptor implements HandlerInterceptor, WebMvcConfigurer {

    private final ModuleAccess moduleAccess;

    @Override
    public boolean preHandle(HttpServletRequest req, HttpServletResponse res, Object handler) {
        if (handler instanceof HandlerMethod hm && !"OPTIONS".equalsIgnoreCase(req.getMethod())) {
            RequiresPermission p = hm.getMethodAnnotation(RequiresPermission.class);
            if (p != null) moduleAccess.require(req, p.action(), p.module());
        }
        return true;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/**");
    }
}
