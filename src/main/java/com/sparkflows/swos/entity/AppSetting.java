package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

import java.time.LocalDateTime;

/** One admin-editable policy value (Administration → Policies). Missing rows mean the default applies. */
@Entity
@Data
@Table(name = "app_settings")
public class AppSetting {
    @Id
    @Column(length = 64)
    private String settingKey;

    @Column(nullable = false, length = 200)
    private String value;

    private String updatedByName;
    private LocalDateTime updatedAt;
}
