package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.entity.WorkItem;
import com.sparkflows.swos.entity.WorkItemAttachment;
import com.sparkflows.swos.entity.WorkItemAttachmentData;
import com.sparkflows.swos.entity.WorkItemComment;
import com.sparkflows.swos.repository.WorkItemAttachmentDataRepository;
import com.sparkflows.swos.repository.WorkItemAttachmentRepository;
import com.sparkflows.swos.security.CurrentUserResolver;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.server.ResponseStatusException;

import java.io.IOException;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

/** Screenshots and other files on work items. Stored in the database, with the same limits as requirement attachments. */
@Service
@RequiredArgsConstructor
public class WorkItemAttachmentService {

    public static final long MAX_FILE_BYTES = RequirementAttachmentService.MAX_FILE_BYTES;
    public static final int MAX_PER_ITEM = 20;

    private final WorkItemService workItemService;
    private final WorkItemAttachmentRepository attachmentRepository;
    private final WorkItemAttachmentDataRepository dataRepository;
    private final ProjectActivityService activityService;

    public record Content(WorkItemAttachment meta, byte[] data) {}

    public List<WorkItemAttachment> list(String workItemIdOrCode) {
        return attachmentRepository.findByWorkItemIdAndCommentIdIsNullOrderByCreatedAtAsc(workItemService.findById(workItemIdOrCode).getId());
    }

    /** Adds all files or none, and logs it. */
    @Transactional
    public List<WorkItemAttachment> add(String workItemIdOrCode, List<MultipartFile> files, Optional<User> who) {
        WorkItem w = workItemService.findById(workItemIdOrCode);
        if (WorkItemService.isGeneral(w)) bad("Files can't be attached to a general activity");
        List<WorkItemAttachment> saved = store(w, files, null, who);
        if (saved.isEmpty()) bad("Choose at least one non-empty file");
        List<String> names = saved.stream().map(WorkItemAttachment::getFileName).toList();
        activityService.record(w.getProjectId(), "WORK_ITEM_ATTACHMENT_ADDED", w.getId(),
                "Attached " + (names.size() == 1 ? names.get(0) : names.size() + " files") + " to " + w.getCode(),
                Map.of("workItem", Map.of("code", w.getCode()), "files", names));
        return saved;
    }

    /** Validates and saves without an activity entry (a new bug's screenshots are part of creating it, a comment's of posting it). */
    @Transactional
    public List<WorkItemAttachment> store(WorkItem w, List<MultipartFile> files, String commentId, Optional<User> who) {
        List<MultipartFile> real = files == null ? List.of() : files.stream().filter(f -> f != null && !f.isEmpty()).toList();
        if (real.isEmpty()) return List.of();
        // Each comment has its own allowance, so a long discussion can't use up the item's.
        long existing = commentId != null ? 0 : attachmentRepository.countByWorkItemIdAndCommentIdIsNull(w.getId());
        if (existing + real.size() > MAX_PER_ITEM)
            bad((commentId != null ? "A comment" : "A work item") + " can have at most " + MAX_PER_ITEM + " attachments" + (commentId != null ? "" : " (it has " + existing + ")"));

        List<WorkItemAttachment> saved = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now();
        for (MultipartFile f : real) {
            String name = RequirementAttachmentService.cleanName(f.getOriginalFilename());
            if (f.getSize() > MAX_FILE_BYTES) bad("\"" + name + "\" is larger than " + (MAX_FILE_BYTES / 1024 / 1024) + " MB");
            byte[] bytes;
            try { bytes = f.getBytes(); } catch (IOException e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read \"" + name + "\""); }
            WorkItemAttachment a = new WorkItemAttachment();
            a.setWorkItemId(w.getId());
            a.setCommentId(commentId);
            a.setFileName(name);
            a.setContentType(RequirementAttachmentService.cleanType(f.getContentType()));
            a.setSizeBytes(bytes.length);
            who.ifPresent(u -> { a.setUploadedById(u.getId()); a.setUploadedByName(CurrentUserResolver.displayName(u)); });
            a.setCreatedAt(now);
            WorkItemAttachment meta = attachmentRepository.save(a);
            WorkItemAttachmentData d = new WorkItemAttachmentData();
            d.setId(meta.getId());
            d.setData(bytes);
            dataRepository.save(d);
            saved.add(meta);
        }
        return saved;
    }

    public Content content(String workItemIdOrCode, String attachmentId) {
        WorkItemAttachment a = find(workItemService.findById(workItemIdOrCode), attachmentId);
        byte[] data = dataRepository.findById(a.getId()).map(WorkItemAttachmentData::getData)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment contents not found"));
        return new Content(a, data);
    }

    @Transactional
    public void delete(String workItemIdOrCode, String attachmentId) {
        WorkItem w = workItemService.findById(workItemIdOrCode);
        WorkItemAttachment a = find(w, attachmentId);
        if (a.getCommentId() != null) bad("This file belongs to a comment. Delete the comment to remove it");
        dataRepository.deleteById(a.getId());
        attachmentRepository.delete(a);
        activityService.record(w.getProjectId(), "WORK_ITEM_ATTACHMENT_REMOVED", w.getId(),
                "Removed attachment " + a.getFileName() + " from " + w.getCode(),
                Map.of("workItem", Map.of("code", w.getCode()), "files", List.of(a.getFileName())));
    }

    // ---------- posted in comments ----------

    /** Puts each comment's files on it. */
    public void fillIn(List<WorkItemComment> comments) {
        if (comments.isEmpty()) return;
        Map<String, List<WorkItemAttachment>> byComment = attachmentRepository.findByCommentIdInOrderByCreatedAtAsc(comments.stream().map(WorkItemComment::getId).toList())
                .stream().collect(Collectors.groupingBy(WorkItemAttachment::getCommentId));
        comments.forEach(c -> c.setFiles(byComment.getOrDefault(c.getId(), List.of())));
    }

    @Transactional
    public void deleteForComment(String commentId) {
        List<WorkItemAttachment> files = attachmentRepository.findByCommentIdInOrderByCreatedAtAsc(List.of(commentId));
        dataRepository.deleteAllById(files.stream().map(WorkItemAttachment::getId).toList());
        attachmentRepository.deleteAll(files);
    }

    private WorkItemAttachment find(WorkItem w, String attachmentId) {
        return attachmentRepository.findById(attachmentId).filter(a -> a.getWorkItemId().equals(w.getId()))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
    }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
