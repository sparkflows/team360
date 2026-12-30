package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

import java.util.List;

import static org.junit.jupiter.api.Assertions.*;

/** Nobody can end up reporting to someone who reports to them, directly or further down. */
class ManagerLoopTest {

    private final User ceo = user("Ceo", null), lead = user("Lead", "Ceo"), member = user("Member", "Lead@example.invalid"), other = user("Other", "Ceo");
    private final List<User> all = List.of(ceo, lead, member, other);

    private static User user(String id, String manager) {
        User u = new User();
        u.setId(id);
        u.setFirstName(id);
        u.setEmail(id + "@example.invalid");
        u.setManager(manager);
        return u;
    }

    private String refused(String manager, User of) {
        ResponseStatusException e = assertThrows(ResponseStatusException.class, () -> UserService.refuseLoop(manager, of, all));
        assertEquals(400, e.getStatusCode().value());
        return e.getReason();
    }

    @Test
    void loopsAreRefused() {
        assertEquals("Lead reports to Ceo, so can't be their manager too", refused("Lead", ceo));
        assertEquals("Member reports to Ceo, so can't be their manager too", refused("Member", ceo));
        assertEquals("Someone can't be their own manager", refused("Ceo", ceo));   // by name
    }

    @Test
    void otherChangesAreFine() {
        assertDoesNotThrow(() -> UserService.refuseLoop("Other", member, all));
        assertDoesNotThrow(() -> UserService.refuseLoop("Lead", other, all));
        assertDoesNotThrow(() -> UserService.refuseLoop("someone who left", ceo, all));
    }

    @Test
    void anOldLoopAboveDoesNotHang() {
        ceo.setManager("Lead");
        assertDoesNotThrow(() -> UserService.refuseLoop("Lead", other, all));
    }
}
