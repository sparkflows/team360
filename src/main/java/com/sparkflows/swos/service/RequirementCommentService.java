package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.entity.RequirementComment;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.RequirementCommentRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Remarks on a requirement. Posting one is also logged in the project's activity, like work item comments. */
@Service
@RequiredArgsConstructor
public class RequirementCommentService {

    private static final int MAX_COMMENT = 5000;

    private final RequirementService requirementService;
    private final RequirementCommentRepository repository;
    private final RequirementAttachmentService attachments;
    private final ProjectActivityService activityService;
    private final NotificationService notifications;
    private final com.sparkflows.swos.repository.NotificationRepository notificationRepository;

    public List<RequirementComment> list(String requirementIdOrCode) {
        List<RequirementComment> list = repository.findByRequirementIdOrderByCreatedAtAsc(requirementService.findById(requirementIdOrCode).getId());
        attachments.fillIn(list);
        return list;
    }

    /** The comment and its files are saved together or not at all. */
    @Transactional
    public RequirementComment add(String requirementIdOrCode, String body, List<MultipartFile> files, User author) {
        Requirement r = requirementService.findById(requirementIdOrCode);
        String text = body == null ? "" : body.strip();
        if (text.isEmpty()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Comment can't be empty");
        if (text.length() > MAX_COMMENT) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Comment must be at most " + MAX_COMMENT + " characters");
        RequirementComment c = new RequirementComment();
        c.setRequirementId(r.getId());
        c.setAuthorId(author.getId());
        c.setAuthorName(CurrentUserResolver.displayName(author));
        c.setBody(text);
        c.setCreatedAt(LocalDateTime.now());
        c = repository.save(c);
        c.setFiles(attachments.store(r, files, c.getId(), Optional.of(author)));
        activityService.record(r.getProjectId(), "REQUIREMENT_COMMENTED", r.getId(), c.getAuthorName() + " commented on " + r.getCode(),
                Map.of("comment", CommentText.preview(text), "requirement", Map.of("code", r.getCode())));
        notifications.commented(r, c);
        return c;
    }

    /** Only the author can delete a comment. */
    @Transactional
    public void delete(String requirementIdOrCode, String commentId, User caller) {
        String requirementId = requirementService.findById(requirementIdOrCode).getId();
        RequirementComment c = repository.findById(commentId).filter(x -> x.getRequirementId().equals(requirementId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Comment not found"));
        if (!caller.getId().equals(c.getAuthorId())) throw new ResponseStatusException(HttpStatus.FORBIDDEN, "You can only delete your own comments");
        notificationRepository.deleteByCommentId(c.getId());
        attachments.deleteForComment(c.getId());
        repository.delete(c);
    }
}
