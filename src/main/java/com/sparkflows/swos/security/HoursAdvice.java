package com.sparkflows.swos.security;

import com.sparkflows.swos.entity.ProjectActivity;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.service.TimesheetService;
import lombok.RequiredArgsConstructor;
import org.springframework.core.MethodParameter;
import org.springframework.http.MediaType;
import org.springframework.http.converter.HttpMessageConverter;
import org.springframework.http.server.ServerHttpRequest;
import org.springframework.http.server.ServerHttpResponse;
import org.springframework.http.server.ServletServerHttpRequest;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.servlet.mvc.method.annotation.ResponseBodyAdvice;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Applies {@link HoursAccess} to every response that carries work items, their history or a timesheet week, so an
 * endpoint returning them can't forget to. Other places with logged hours (reports, dashboard, milestones, skills,
 * members, time entries) take a {@link HoursView}.
 */
@RestControllerAdvice
@RequiredArgsConstructor
public class HoursAdvice implements ResponseBodyAdvice<Object> {

    private final HoursAccess hours;

    @Override
    public boolean supports(MethodParameter returnType, Class<? extends HttpMessageConverter<?>> converterType) { return true; }

    @Override
    public Object beforeBodyWrite(Object body, MethodParameter returnType, MediaType contentType, Class<? extends HttpMessageConverter<?>> converterType,
                                  ServerHttpRequest request, ServerHttpResponse response) {
        if (!carriesHours(body) || !(request instanceof ServletServerHttpRequest r)) return body;
        HoursView view = hours.of(r.getServletRequest());
        return view.all() ? body : limit(body, view);
    }

    static boolean carriesHours(Object body) {
        if (body instanceof Map<?, ?> m) return m.values().stream().anyMatch(v -> v instanceof List<?> && carriesHours(v));
        Object o = body instanceof List<?> l && !l.isEmpty() ? l.get(0) : body;
        return o instanceof WorkItem || o instanceof ProjectActivity || o instanceof TimesheetService.WeekView;
    }

    @SuppressWarnings("unchecked")
    static Object limit(Object body, HoursView view) {
        if (body instanceof WorkItem w) return view.item(w);
        if (body instanceof TimesheetService.WeekView w) return w.withItemHours(view);
        if (body instanceof Map<?, ?> m) {
            Map<Object, Object> out = new LinkedHashMap<>(m);
            out.replaceAll((k, v) -> v instanceof List<?> && carriesHours(v) ? limit(v, view) : v);
            return out;
        }
        if (body instanceof List<?> l) {
            if (l.get(0) instanceof ProjectActivity) return view.activity((List<ProjectActivity>) l);
            return l.stream().map(x -> limit(x, view)).toList();
        }
        return body;
    }
}
