package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

/** The bytes of a {@link RequirementAttachment}, kept apart so listing attachments never loads file contents. */
@Entity
@Data
@Table(name = "requirement_attachment_data")
public class RequirementAttachmentData {
    /** Same id as the attachment it belongs to. */
    @Id
    private String id;

    @Lob
    @Column(nullable = false, columnDefinition = "LONGBLOB")
    private byte[] data;
}
