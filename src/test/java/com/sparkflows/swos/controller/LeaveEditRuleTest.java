package com.sparkflows.swos.controller;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.security.ApprovalAccess;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.security.ModuleAccess;
import com.sparkflows.swos.service.LeaveService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.web.server.ResponseStatusException;

import java.util.Map;
import java.util.Optional;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

/** Leave is changed by the person it belongs to, or by someone who may approve that person's leave. */
class LeaveEditRuleTest {

    private final LeaveService leave = mock(LeaveService.class);
    private final CurrentUserResolver currentUser = mock(CurrentUserResolver.class);
    private final ApprovalAccess approvals = mock(ApprovalAccess.class);
    private final LeaveController controller = new LeaveController(leave, currentUser, approvals, mock(ModuleAccess.class));
    private final MockHttpServletRequest req = new MockHttpServletRequest();

    @BeforeEach
    void setUp() {
        User me = new User();
        me.setId("me");
        when(currentUser.resolve(any())).thenReturn(Optional.of(me));
        when(leave.ownerOf("mine")).thenReturn("me");
        when(leave.ownerOf("theirs")).thenReturn("other");
    }

    private void refused(String id, Map<String, Object> body) {
        assertEquals(403, assertThrows(ResponseStatusException.class, () -> controller.update(id, body, req)).getStatusCode().value());
        verify(leave, never()).update(any(), any(), any(), any());
    }

    @Test
    void ownLeave() {
        controller.update("mine", Map.of("userId", "me", "note", "x"), req);
        verify(leave).update(eq("mine"), any(), any(), any());
    }

    @Test
    void notAColleaguesLeave() { refused("theirs", Map.of("note", "x")); }

    @Test
    void notHandedToAColleague() { refused("mine", Map.of("userId", "other")); }

    @Test
    void approverMayChangeTheirPeoples() {
        when(approvals.canApprove(any(), eq("other"))).thenReturn(true);
        controller.update("theirs", Map.of("note", "x"), req);
        verify(leave).update(eq("theirs"), any(), any(), any());
    }

    @Test
    void notHandedToSomeoneTheyDontApprove() {
        when(approvals.canApprove(any(), eq("other"))).thenReturn(true);
        refused("theirs", Map.of("userId", "third"));
    }
}
