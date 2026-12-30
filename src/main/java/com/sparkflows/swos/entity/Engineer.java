package com.sparkflows.swos.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import lombok.Data;

@Entity
@Data
public class Engineer {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    private String name;
    private String email;
    private String role;
    private String employmentType;
    private String department;
    private String squad;

    // Fields required for UI rendering completeness based on mock structure
    private String avatarInitials;
    private String scimStatus = "active";
    
    @jakarta.persistence.Embedded
    @jakarta.persistence.AttributeOverrides({
        @jakarta.persistence.AttributeOverride(name = "name", column = @jakarta.persistence.Column(name = "manager_name")),
        @jakarta.persistence.AttributeOverride(name = "initials", column = @jakarta.persistence.Column(name = "manager_initials"))
    })
    private EngineeringManager manager;
}
