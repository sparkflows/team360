package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.PersonalLeave;
import com.sparkflows.swos.entity.User;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;

import static org.junit.jupiter.api.Assertions.*;

/** The kind of leave and its notes are for the person and for people who may approve leave. */
class LeaveDetailsTest {

    private static LeaveService.LeaveView seenBy(String viewer, boolean mayApprove) {
        PersonalLeave l = new PersonalLeave();
        l.setId("l");
        l.setUserId("owner");
        l.setStartDate(LocalDate.of(2027, 1, 4));
        l.setEndDate(l.getStartDate());
        l.setType("sick");
        l.setNote("Flu");
        l.setStatus("Rejected");
        l.setDecisionNote("Send the certificate");
        User me = new User();
        me.setId(viewer);
        return LeaveService.view(l, null, me, mayApprove);
    }

    @Test
    void hiddenFromColleagues() {
        LeaveService.LeaveView v = seenBy("other", false);
        assertNull(v.type());
        assertNull(v.note());
        assertNull(v.decisionNote());
        assertEquals(LocalDate.of(2027, 1, 4), v.startDate());
        assertEquals("Rejected", v.status());
    }

    @Test
    void shownToOwnerAndApprover() {
        for (LeaveService.LeaveView v : new LeaveService.LeaveView[]{seenBy("owner", false), seenBy("other", true)}) {
            assertEquals("sick", v.type());
            assertEquals("Flu", v.note());
            assertEquals("Send the certificate", v.decisionNote());
        }
    }
}
