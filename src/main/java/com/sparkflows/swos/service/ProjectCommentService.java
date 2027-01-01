package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.*;
import com.sparkflows.swos.repository.*;
import lombok.RequiredArgsConstructor;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;

/** Every comment on a project's requirements and work items in one list, so leads can follow what's going on. */
@Service
@RequiredArgsConstructor
public class ProjectCommentService {

    public static final int MAX = 300;

    private final ProjectService projectService;
    private final RequirementCommentRepository requirementComments;
    private final WorkItemCommentRepository workItemComments;
    private final RequirementRepository requirements;
    private final WorkItemRepository workItems;
    private final RequirementAttachmentService requirementFiles;
    private final WorkItemAttachmentService workItemFiles;

    /** on: "requirement" | "workItem"; subjectId, code, title and status are those of the thing commented on. */
    public record Entry(String id, String on, String subjectId, String code, String title, String status, String authorId, String authorName,
                        String body, LocalDateTime createdAt, List<?> files) {}

    /** Newest first, at most {@link #MAX}. */
    @Transactional(readOnly = true)
    public List<Entry> list(String projectIdOrCode) {
        String projectId = projectService.findById(projectIdOrCode).getId();
        PageRequest page = PageRequest.of(0, MAX);
        List<RequirementComment> rc = requirementComments.findForProject(projectId, page);
        List<WorkItemComment> wc = workItemComments.findForProject(projectId, page);
        requirementFiles.fillIn(rc);
        workItemFiles.fillIn(wc);
        Map<String, Requirement> rs = requirements.findAllById(rc.stream().map(RequirementComment::getRequirementId).collect(Collectors.toSet()))
                .stream().collect(Collectors.toMap(Requirement::getId, Function.identity()));
        Map<String, WorkItem> ws = workItems.findAllById(wc.stream().map(WorkItemComment::getWorkItemId).collect(Collectors.toSet()))
                .stream().collect(Collectors.toMap(WorkItem::getId, Function.identity()));
        return Stream.concat(
                        rc.stream().filter(c -> rs.containsKey(c.getRequirementId())).map(c -> {
                            Requirement r = rs.get(c.getRequirementId());
                            return new Entry(c.getId(), "requirement", r.getId(), r.getCode(), r.getTitle(), r.getStatus(), c.getAuthorId(), c.getAuthorName(), c.getBody(), c.getCreatedAt(), c.getFiles());
                        }),
                        wc.stream().filter(c -> ws.containsKey(c.getWorkItemId())).map(c -> {
                            WorkItem w = ws.get(c.getWorkItemId());
                            return new Entry(c.getId(), "workItem", w.getId(), w.getCode(), w.getTitle(), w.getStatus(), c.getAuthorId(), c.getAuthorName(), c.getBody(), c.getCreatedAt(), c.getFiles());
                        }))
                .sorted(Comparator.comparing(Entry::createdAt, Comparator.nullsFirst(Comparator.naturalOrder())).reversed()).limit(MAX).toList();
    }
}
