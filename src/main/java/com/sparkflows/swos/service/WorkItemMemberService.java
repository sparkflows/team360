package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemMember;
import com.sparkflows.swos.entity.WorkItemTimeEntry;
import com.sparkflows.swos.repository.UserRepository;
import com.sparkflows.swos.repository.WorkItemMemberRepository;
import com.sparkflows.swos.repository.WorkItemTimeEntryRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.*;

/**
 * Who is working on a work item: its assignee plus anyone who joined or was added (e.g. a team swarming a production
 * incident). Members get the item in their own My Work / timesheet / timer pickers; anyone may log time on any item.
 */
@Service
@RequiredArgsConstructor
public class WorkItemMemberService {

    private static final int MAX_MEMBERS = 200;

    private final WorkItemService workItemService;
    private final WorkItemMemberRepository memberRepository;
    private final WorkItemTimeEntryRepository timeRepository;
    private final UserRepository userRepository;
    private final ProjectActivityService activityService;
    private final NotificationService notifications;

    /**
     * role: Assignee | Member | Logged time (logged on the item without being a member). hours = all their time on it,
     * lastLogged = their latest entry's date.
     */
    public record Person(String userId, String name, String role, double hours, LocalDate lastLogged,
                         String addedByName, LocalDateTime addedAt) {}

    public record Team(String workItemId, String code, boolean meMember, boolean meAssignee, double totalHours, List<Person> people) {

        /** Without everyone's hours: only the reader's own, and the total is theirs. */
        public Team withHours(com.sparkflows.swos.security.HoursView hours) {
            if (hours.all()) return this;
            List<Person> p = people.stream().map(x -> hours.shows(x.userId()) ? x
                    : new Person(x.userId(), x.name(), x.role(), 0, null, x.addedByName(), x.addedAt())).toList();
            return new Team(workItemId, code, meMember, meAssignee, p.stream().mapToDouble(Person::hours).sum(), p);
        }
    }

    /** Someone added to an item (or who joined it), with their current name. */
    public record Membership(String workItemId, String userId, String name) {}

    /** Everyone added to any work item, for lists. Assignees aren't included unless they were also added. */
    @Transactional(readOnly = true)
    public List<Membership> all() {
        Map<String, String> names = new HashMap<>();
        userRepository.findAll().forEach(u -> names.put(u.getId(), CurrentUserResolver.displayName(u)));
        return memberRepository.findAll().stream()
                .map(m -> new Membership(m.getWorkItemId(), m.getUserId(), names.getOrDefault(m.getUserId(), m.getUserName())))
                .sorted(Comparator.comparing(Membership::name, Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER))).toList();
    }

    @Transactional(readOnly = true)
    public Team team(String itemIdOrCode, Optional<User> me) {
        WorkItem w = workItemService.findById(itemIdOrCode);
        List<WorkItemMember> members = memberRepository.findByWorkItemIdOrderByAddedAtAsc(w.getId());
        Map<String, double[]> hours = new HashMap<>();
        Map<String, LocalDate> last = new HashMap<>();
        Map<String, String> names = new HashMap<>();
        for (WorkItemTimeEntry e : timeRepository.findByWorkItemIdOrderByDateDescCreatedAtDesc(w.getId())) {
            if (e.getUserId() == null) continue;
            hours.computeIfAbsent(e.getUserId(), k -> new double[1])[0] += e.getHours() == null ? 0 : e.getHours();
            last.merge(e.getUserId(), e.getDate(), (a, b) -> a.isAfter(b) ? a : b);
            names.putIfAbsent(e.getUserId(), e.getUserName());
        }
        List<Person> people = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        if (w.getAssigneeId() != null) {
            seen.add(w.getAssigneeId());
            people.add(person(w.getAssigneeId(), w.getAssigneeName(), "Assignee", hours, last, null, null));
        }
        for (WorkItemMember m : members) {
            if (!seen.add(m.getUserId())) continue;
            people.add(person(m.getUserId(), m.getUserName(), "Member", hours, last, m.getAddedByName(), m.getAddedAt()));
        }
        for (String uid : hours.keySet()) {
            if (seen.add(uid)) people.add(person(uid, names.get(uid), "Logged time", hours, last, null, null));
        }
        String meId = me.map(User::getId).orElse(null);
        double total = Math.round(hours.values().stream().mapToDouble(h -> h[0]).sum() * 10000) / 10000.0;
        return new Team(w.getId(), w.getCode(), meId != null && members.stream().anyMatch(m -> m.getUserId().equals(meId)),
                meId != null && meId.equals(w.getAssigneeId()), total, people);
    }

    /** Adds a person (default: the caller, i.e. "Join"). Idempotent. */
    @Transactional
    public Team add(String itemIdOrCode, String userId, User by) {
        WorkItem w = workItemService.findById(itemIdOrCode);
        if (WorkItemService.isGeneral(w)) bad("General activities are open to everyone; there's no one to add");
        String uid = userId == null || userId.isBlank() ? by.getId() : userId;
        User u = userRepository.findById(uid).orElseThrow(() -> new ResponseStatusException(HttpStatus.BAD_REQUEST, "Person not found"));
        if (memberRepository.findByWorkItemIdAndUserId(w.getId(), uid).isEmpty()) {
            if (memberRepository.findByWorkItemIdOrderByAddedAtAsc(w.getId()).size() >= MAX_MEMBERS) bad("A work item can have at most " + MAX_MEMBERS + " people");
            WorkItemMember m = new WorkItemMember();
            m.setWorkItemId(w.getId());
            m.setUserId(uid);
            m.setUserName(CurrentUserResolver.displayName(u));
            m.setAddedById(by.getId());
            m.setAddedByName(CurrentUserResolver.displayName(by));
            m.setAddedAt(LocalDateTime.now());
            memberRepository.save(m);
            boolean self = uid.equals(by.getId());
            activityService.record(w.getProjectId(), "WORK_ITEM_MEMBER_ADDED", w.getId(),
                    self ? m.getUserName() + " joined " + w.getCode() : m.getAddedByName() + " added " + m.getUserName() + " to " + w.getCode(),
                    Map.of("member", m.getUserName()));
            notifications.memberAdded(w, uid);
        }
        return team(w.getId(), Optional.of(by));
    }

    /** Removes a person (their logged time stays). Removing yourself = "Leave". */
    @Transactional
    public Team remove(String itemIdOrCode, String userId, User by) {
        WorkItem w = workItemService.findById(itemIdOrCode);
        memberRepository.findByWorkItemIdAndUserId(w.getId(), userId).ifPresent(m -> {
            memberRepository.delete(m);
            notifications.memberRemoved(w, userId);
            boolean self = userId.equals(by.getId());
            activityService.record(w.getProjectId(), "WORK_ITEM_MEMBER_REMOVED", w.getId(),
                    self ? m.getUserName() + " left " + w.getCode() : CurrentUserResolver.displayName(by) + " removed " + m.getUserName() + " from " + w.getCode(),
                    Map.of("member", m.getUserName()));
        });
        return team(w.getId(), Optional.of(by));
    }

    private static Person person(String uid, String name, String role, Map<String, double[]> hours, Map<String, LocalDate> last,
                                 String addedBy, LocalDateTime addedAt) {
        double h = hours.containsKey(uid) ? Math.round(hours.get(uid)[0] * 10000) / 10000.0 : 0;
        return new Person(uid, name == null ? "Unknown" : name, role, h, last.get(uid), addedBy, addedAt);
    }

    private static void bad(String m) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, m); }
}
