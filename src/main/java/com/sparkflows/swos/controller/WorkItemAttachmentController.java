package com.sparkflows.swos.controller;

import com.sparkflows.swos.security.RequiresPermission;
import com.sparkflows.swos.entity.WorkItemAttachment;
import com.sparkflows.swos.security.CurrentUserResolver;
import com.sparkflows.swos.service.WorkItemAttachmentService;
import jakarta.servlet.http.HttpServletRequest;
import lombok.RequiredArgsConstructor;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

import java.nio.charset.StandardCharsets;
import java.util.List;

@RestController
@RequestMapping("/api/work-items/{id}/attachments")
@CrossOrigin(origins = "*", maxAge = 3600)
@RequiredArgsConstructor
public class WorkItemAttachmentController {

    private final WorkItemAttachmentService attachmentService;
    private final CurrentUserResolver currentUser;

    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @GetMapping
    public ResponseEntity<List<WorkItemAttachment>> list(@PathVariable String id) {
        return ResponseEntity.ok(attachmentService.list(id));
    }

    /** multipart/form-data with one or more "files" parts. All are stored or none. */
    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @PostMapping(consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    public ResponseEntity<List<WorkItemAttachment>> upload(@PathVariable String id, @RequestParam("files") List<MultipartFile> files,
                                                              HttpServletRequest req) {
        return ResponseEntity.ok(attachmentService.add(id, files, currentUser.resolve(req)));
    }

    /** Always served as a download and never sniffed, so an uploaded HTML/SVG file can't run in the API's origin. */
    @RequiresPermission(module = {"Work Items", "My Work"}, action = "view")
    @GetMapping("/{attachmentId}")
    public ResponseEntity<byte[]> download(@PathVariable String id, @PathVariable String attachmentId) {
        WorkItemAttachmentService.Content c = attachmentService.content(id, attachmentId);
        return ResponseEntity.ok()
                .contentType(MediaType.parseMediaType(c.meta().getContentType()))
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment().filename(c.meta().getFileName(), StandardCharsets.UTF_8).build().toString())
                .header("X-Content-Type-Options", "nosniff")
                .header("Content-Security-Policy", "default-src 'none'; sandbox")
                .header(HttpHeaders.CACHE_CONTROL, "private, max-age=3600")
                .body(c.data());
    }

    @RequiresPermission(module = {"Work Items"}, action = "edit")
    @DeleteMapping("/{attachmentId}")
    public ResponseEntity<Void> delete(@PathVariable String id, @PathVariable String attachmentId) {
        attachmentService.delete(id, attachmentId);
        return ResponseEntity.ok().build();
    }
}
