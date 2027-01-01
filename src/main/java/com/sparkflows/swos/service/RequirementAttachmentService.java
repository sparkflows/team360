package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.Requirement;
import com.sparkflows.swos.entity.RequirementAttachment;
import com.sparkflows.swos.entity.RequirementAttachmentData;
import com.sparkflows.swos.entity.RequirementComment;
import com.sparkflows.swos.entity.User;
import com.sparkflows.swos.repository.RequirementAttachmentDataRepository;
import com.sparkflows.swos.repository.RequirementAttachmentRepository;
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
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.stream.Collectors;

/** Screenshots, images and other files attached to requirements. Stored in the database. */
@Service
@RequiredArgsConstructor
public class RequirementAttachmentService {

    public static final long MAX_FILE_BYTES = 10L * 1024 * 1024;
    public static final int MAX_PER_REQUIREMENT = 20;

    private final RequirementService requirementService;
    private final RequirementAttachmentRepository attachmentRepository;
    private final RequirementAttachmentDataRepository dataRepository;
    private final ProjectActivityService activityService;

    public record Content(RequirementAttachment meta, byte[] data) {}

    public List<RequirementAttachment> list(String requirementIdOrCode) {
        return attachmentRepository.findByRequirementIdAndCommentIdIsNullOrderByCreatedAtAsc(requirementService.findById(requirementIdOrCode).getId());
    }

    /** Adds all files or none. */
    @Transactional
    public List<RequirementAttachment> add(String requirementIdOrCode, List<MultipartFile> files, Optional<User> who) {
        Requirement r = requirementService.findById(requirementIdOrCode);
        List<RequirementAttachment> saved = store(r, files, null, who);
        if (saved.isEmpty()) bad("Choose at least one non-empty file");
        List<String> names = saved.stream().map(RequirementAttachment::getFileName).toList();
        String what = names.size() == 1 ? names.get(0) : names.size() + " files";
        Map<String, Object> details = new LinkedHashMap<>();
        details.put("requirement", Map.of("code", r.getCode()));
        details.put("files", names);
        activityService.record(r.getProjectId(), "REQUIREMENT_ATTACHMENT_ADDED", r.getId(),
                "Attached " + what + " to requirement " + r.getCode(), details);
        return saved;
    }

    /** Validates and saves without an activity entry (a comment's files are part of posting it). */
    @Transactional
    public List<RequirementAttachment> store(Requirement r, List<MultipartFile> files, String commentId, Optional<User> who) {
        List<MultipartFile> real = files == null ? List.of() : files.stream().filter(f -> f != null && !f.isEmpty()).toList();
        if (real.isEmpty()) return List.of();
        // Each comment has its own allowance, so a long discussion can't use up the requirement's.
        long existing = commentId != null ? 0 : attachmentRepository.countByRequirementIdAndCommentIdIsNull(r.getId());
        if (existing + real.size() > MAX_PER_REQUIREMENT)
            bad((commentId != null ? "A comment" : "A requirement") + " can have at most " + MAX_PER_REQUIREMENT + " attachments" + (commentId != null ? "" : " (it has " + existing + ")"));

        List<RequirementAttachment> saved = new ArrayList<>();
        LocalDateTime now = LocalDateTime.now();
        for (MultipartFile f : real) {
            String name = cleanName(f.getOriginalFilename());
            if (f.getSize() > MAX_FILE_BYTES) bad("\"" + name + "\" is larger than " + (MAX_FILE_BYTES / 1024 / 1024) + " MB");
            byte[] bytes;
            try { bytes = f.getBytes(); } catch (IOException e) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "Could not read \"" + name + "\""); }
            RequirementAttachment a = new RequirementAttachment();
            a.setRequirementId(r.getId());
            a.setCommentId(commentId);
            a.setFileName(name);
            a.setContentType(cleanType(f.getContentType()));
            a.setSizeBytes(bytes.length);
            who.ifPresent(u -> { a.setUploadedById(u.getId()); a.setUploadedByName(CurrentUserResolver.displayName(u)); });
            a.setCreatedAt(now);
            RequirementAttachment meta = attachmentRepository.save(a);
            RequirementAttachmentData d = new RequirementAttachmentData();
            d.setId(meta.getId());
            d.setData(bytes);
            dataRepository.save(d);
            saved.add(meta);
        }
        return saved;
    }

    public Content content(String requirementIdOrCode, String attachmentId) {
        RequirementAttachment a = find(requirementIdOrCode, attachmentId);
        byte[] data = dataRepository.findById(a.getId()).map(RequirementAttachmentData::getData)
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment contents not found"));
        return new Content(a, data);
    }

    @Transactional
    public void delete(String requirementIdOrCode, String attachmentId) {
        RequirementAttachment a = find(requirementIdOrCode, attachmentId);
        if (a.getCommentId() != null) bad("This file belongs to a comment. Delete the comment to remove it");
        Requirement r = requirementService.findById(a.getRequirementId());
        dataRepository.deleteById(a.getId());
        attachmentRepository.delete(a);
        activityService.record(r.getProjectId(), "REQUIREMENT_ATTACHMENT_REMOVED", r.getId(),
                "Removed attachment " + a.getFileName() + " from requirement " + r.getCode(),
                Map.of("requirement", Map.of("code", r.getCode()), "files", List.of(a.getFileName())));
    }

    // ---------- posted in comments ----------

    /** Puts each comment's files on it. */
    public void fillIn(List<RequirementComment> comments) {
        if (comments.isEmpty()) return;
        Map<String, List<RequirementAttachment>> byComment = attachmentRepository.findByCommentIdInOrderByCreatedAtAsc(comments.stream().map(RequirementComment::getId).toList())
                .stream().collect(Collectors.groupingBy(RequirementAttachment::getCommentId));
        comments.forEach(c -> c.setFiles(byComment.getOrDefault(c.getId(), List.of())));
    }

    @Transactional
    public void deleteForComment(String commentId) {
        List<RequirementAttachment> files = attachmentRepository.findByCommentIdInOrderByCreatedAtAsc(List.of(commentId));
        dataRepository.deleteAllById(files.stream().map(RequirementAttachment::getId).toList());
        attachmentRepository.deleteAll(files);
    }

    private RequirementAttachment find(String requirementIdOrCode, String attachmentId) {
        String reqId = requirementService.findById(requirementIdOrCode).getId();
        return attachmentRepository.findById(attachmentId).filter(a -> a.getRequirementId().equals(reqId))
                .orElseThrow(() -> new ResponseStatusException(HttpStatus.NOT_FOUND, "Attachment not found"));
    }

    /** Keep only the last path segment, drop control characters, cap the length (keeping the extension). */
    static String cleanName(String raw) {
        String n = raw == null ? "" : raw.replace('\\', '/');
        n = n.substring(n.lastIndexOf('/') + 1).replaceAll("[\\p{Cntrl}\"]", "").strip();
        if (n.isEmpty() || n.equals(".") || n.equals("..")) n = "file";
        if (n.length() > 200) {
            int dot = n.lastIndexOf('.');
            String ext = dot > 0 && n.length() - dot <= 12 ? n.substring(dot) : "";
            n = n.substring(0, 200 - ext.length()) + ext;
        }
        return n;
    }

    static String cleanType(String raw) {
        if (raw == null || !raw.matches("[\\w.+-]+/[\\w.+-]+") || raw.length() > 150) return "application/octet-stream";
        return raw.toLowerCase();
    }

    private static void bad(String msg) { throw new ResponseStatusException(HttpStatus.BAD_REQUEST, msg); }
}
