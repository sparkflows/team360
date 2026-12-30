package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemEstimateVote;
import com.sparkflows.swos.entity.WorkItemEstimationRound;
import com.sparkflows.swos.repository.WorkItemEstimateVoteRepository;
import com.sparkflows.swos.repository.WorkItemEstimationRoundRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.server.ResponseStatusException;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.*;
import java.util.stream.Collectors;

/**
 * Planning poker per work item: hidden votes, reveal, re-vote, accept.
 * Votes stay hidden from everyone but their author until the round is revealed.
 */
@Service
@RequiredArgsConstructor
public class WorkItemEstimationService {

    private static final double MIN_HOURS = 0.5, MAX_HOURS = 1000;

    private final WorkItemService workItemService;
    private final WorkItemEstimateVoteRepository voteRepository;
    private final WorkItemEstimationRoundRepository roundRepository;
    private final ProjectActivityService activityService;

    public record VoteView(String voterId, String voterName, Double hours, boolean mine, LocalDateTime updatedAt) {}
    public record Accepted(Double hours, LocalDateTime at, String byName) {}
    public record Stats(double min, double max, double median, double mean, double spreadPct) {}
    public record RoundView(String workItemId, String code, Double currentEstimate, boolean revealed, int voteCount,
                            List<VoteView> votes, Double myVote, Stats stats, Accepted accepted) {}
    public record Summary(String workItemId, int votes, boolean revealed, Double acceptedHours) {}

    /** What the caller may see of an item's round. */
    public RoundView view(String itemIdOrCode, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        return view(item, caller);
    }

    private RoundView view(WorkItem item, Optional<User> caller) {
        WorkItemEstimationRound round = roundRepository.findById(item.getId()).orElse(null);
        boolean revealed = round != null && round.isRevealed();
        String me = caller.map(User::getId).orElse(null);
        List<WorkItemEstimateVote> votes = voteRepository.findByWorkItemIdOrderByCreatedAtAsc(item.getId());
        List<VoteView> views = votes.stream().map(v -> {
            boolean mine = v.getVoterId().equals(me);
            return new VoteView(v.getVoterId(), v.getVoterName(), revealed || mine ? v.getHours() : null, mine, v.getUpdatedAt());
        }).toList();
        Double myVote = votes.stream().filter(v -> v.getVoterId().equals(me)).map(WorkItemEstimateVote::getHours).findFirst().orElse(null);
        Accepted accepted = round != null && round.getAcceptedHours() != null
                ? new Accepted(round.getAcceptedHours(), round.getAcceptedAt(), round.getAcceptedByName()) : null;
        return new RoundView(item.getId(), item.getCode(), item.getEstimateHours(), revealed, votes.size(), views, myVote,
                revealed ? stats(votes.stream().map(WorkItemEstimateVote::getHours).toList()) : null, accepted);
    }

    /** Vote counts per item with an active round, for queues. */
    public List<Summary> summaries() {
        Map<String, Long> counts = voteRepository.findAll().stream()
                .collect(Collectors.groupingBy(WorkItemEstimateVote::getWorkItemId, Collectors.counting()));
        Map<String, WorkItemEstimationRound> rounds = roundRepository.findAll().stream()
                .collect(Collectors.toMap(WorkItemEstimationRound::getWorkItemId, r -> r));
        Set<String> ids = new HashSet<>(counts.keySet());
        ids.addAll(rounds.keySet());
        return ids.stream().map(id -> {
            WorkItemEstimationRound r = rounds.get(id);
            return new Summary(id, counts.getOrDefault(id, 0L).intValue(), r != null && r.isRevealed(), r == null ? null : r.getAcceptedHours());
        }).toList();
    }

    /** Cast or change your vote. Not allowed once revealed (re-vote first) so late votes can't anchor on others. */
    @Transactional
    public RoundView vote(String itemIdOrCode, Double hours, Optional<User> caller) {
        User u = requireUser(caller);
        WorkItem item = workItemService.findById(itemIdOrCode);
        if (hours == null || hours.isNaN() || hours < MIN_HOURS || hours > MAX_HOURS) {
            bad("Estimate must be between " + MIN_HOURS + " and " + (int) MAX_HOURS + " hours");
        }
        WorkItemEstimationRound round = roundFor(item.getId());
        if (round.isRevealed()) bad("Votes are revealed. Start a re-vote to estimate again.");
        LocalDateTime now = LocalDateTime.now();
        WorkItemEstimateVote v = voteRepository.findByWorkItemIdAndVoterId(item.getId(), u.getId()).orElseGet(() -> {
            WorkItemEstimateVote nv = new WorkItemEstimateVote();
            nv.setWorkItemId(item.getId());
            nv.setVoterId(u.getId());
            nv.setCreatedAt(now);
            return nv;
        });
        v.setVoterName(CurrentUserResolver.displayName(u));
        v.setHours(round2(hours));
        v.setUpdatedAt(now);
        voteRepository.save(v);
        round.setUpdatedAt(now);
        roundRepository.save(round);
        return view(item, caller);
    }

    @Transactional
    public RoundView retract(String itemIdOrCode, Optional<User> caller) {
        User u = requireUser(caller);
        WorkItem item = workItemService.findById(itemIdOrCode);
        if (roundFor(item.getId()).isRevealed()) bad("Votes are revealed. Start a re-vote to change estimates.");
        voteRepository.findByWorkItemIdAndVoterId(item.getId(), u.getId()).ifPresent(voteRepository::delete);
        return view(item, caller);
    }

    @Transactional
    public RoundView reveal(String itemIdOrCode, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        List<WorkItemEstimateVote> votes = voteRepository.findByWorkItemIdOrderByCreatedAtAsc(item.getId());
        if (votes.isEmpty()) bad("No votes to reveal yet");
        WorkItemEstimationRound round = roundFor(item.getId());
        if (round.isRevealed()) return view(item, caller);
        round.setRevealed(true);
        round.setRevealedAt(LocalDateTime.now());
        round.setUpdatedAt(LocalDateTime.now());
        roundRepository.save(round);
        Stats s = stats(votes.stream().map(WorkItemEstimateVote::getHours).toList());
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("votes", votes.stream().map(v -> Map.of("voter", Objects.toString(v.getVoterName(), "?"), "hours", v.getHours())).toList());
        details.put("median", s.median());
        activityService.record(item.getProjectId(), "WORK_ITEM_ESTIMATES_REVEALED", item.getId(),
                "Revealed " + votes.size() + " estimate" + (votes.size() == 1 ? "" : "s") + " for " + item.getCode() + ": "
                        + TimesheetService.hrs(s.min()) + (s.min() == s.max() ? "" : "–" + TimesheetService.hrs(s.max())) + " (median " + TimesheetService.hrs(s.median()) + ")", details);
        return view(item, caller);
    }

    /** Clears all votes and hides the round again. A previously accepted estimate stays on the item. */
    @Transactional
    public RoundView reset(String itemIdOrCode, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        int n = voteRepository.findByWorkItemIdOrderByCreatedAtAsc(item.getId()).size();
        voteRepository.deleteByWorkItemId(item.getId());
        WorkItemEstimationRound round = roundFor(item.getId());
        round.setRevealed(false);
        round.setRevealedAt(null);
        round.setUpdatedAt(LocalDateTime.now());
        roundRepository.save(round);
        if (n > 0) {
            activityService.record(item.getProjectId(), "WORK_ITEM_ESTIMATE_REVOTE", item.getId(),
                    "Started a re-vote on " + item.getCode() + " (" + n + " vote" + (n == 1 ? "" : "s") + " cleared)", Map.of("cleared", n));
        }
        return view(item, caller);
    }

    /** Sets the item's estimate from a revealed round (through the normal edit path, so it's validated and logged). */
    @Transactional
    public RoundView accept(String itemIdOrCode, Double hours, Optional<User> caller) {
        WorkItem item = workItemService.findById(itemIdOrCode);
        WorkItemEstimationRound round = roundFor(item.getId());
        if (!round.isRevealed()) bad("Reveal the votes before accepting an estimate");
        if (hours == null || hours.isNaN() || hours < MIN_HOURS || hours > MAX_HOURS) {
            bad("Estimate must be between " + MIN_HOURS + " and " + (int) MAX_HOURS + " hours");
        }
        double h = round2(hours);
        workItemService.setEstimate(item.getId(), h);
        round.setAcceptedHours(h);
        round.setAcceptedAt(LocalDateTime.now());
        round.setAcceptedByName(caller.map(CurrentUserResolver::displayName).orElse(null));
        round.setUpdatedAt(LocalDateTime.now());
        roundRepository.save(round);
        List<Double> votes = voteRepository.findByWorkItemIdOrderByCreatedAtAsc(item.getId()).stream().map(WorkItemEstimateVote::getHours).toList();
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("hours", h);
        if (!votes.isEmpty()) details.put("median", stats(votes).median());
        activityService.record(item.getProjectId(), "WORK_ITEM_ESTIMATE_ACCEPTED", item.getId(),
                "Accepted a " + TimesheetService.hrs(h) + " estimate for " + item.getCode() + " from " + votes.size() + " vote" + (votes.size() == 1 ? "" : "s"), details);
        return view(workItemService.findById(item.getId()), caller);
    }

    // ---------- helpers ----------

    static Stats stats(List<Double> hours) {
        List<Double> s = hours.stream().sorted().toList();
        int n = s.size();
        double median = n % 2 == 1 ? s.get(n / 2) : (s.get(n / 2 - 1) + s.get(n / 2)) / 2;
        double mean = s.stream().mapToDouble(Double::doubleValue).average().orElse(0);
        double min = s.get(0), max = s.get(n - 1);
        // Spread relative to the median: (max − min) / median. 0% = full agreement.
        double spread = median > 0 ? (max - min) / median * 100 : 0;
        return new Stats(min, max, round2(median), round2(mean), Math.round(spread * 10) / 10.0);
    }

    private WorkItemEstimationRound roundFor(String itemId) {
        return roundRepository.findById(itemId).orElseGet(() -> {
            WorkItemEstimationRound r = new WorkItemEstimationRound();
            r.setWorkItemId(itemId);
            r.setUpdatedAt(LocalDateTime.now());
            return r;
        });
    }

    private static User requireUser(Optional<User> caller) {
        return caller.orElseThrow(() -> new ResponseStatusException(HttpStatus.UNAUTHORIZED, "Sign in to vote"));
    }

    private static double round2(double d) { return BigDecimal.valueOf(d).setScale(2, RoundingMode.HALF_UP).doubleValue(); }
    private static String fmt(double d) { return BigDecimal.valueOf(d).stripTrailingZeros().toPlainString(); }
    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
