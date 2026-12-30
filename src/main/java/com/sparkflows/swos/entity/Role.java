package com.sparkflows.swos.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Column;
import lombok.Data;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

import java.util.Date;
import java.util.List;
import java.util.Map;

@Entity
@Data
public class Role {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;
    
    private String name;
    
    @Column(columnDefinition = "TEXT")
    private String description;
    
    private String type; // 'System Role' | 'Custom Role'
    
    private String status; // 'Active' | 'Inactive'
    
    private Integer userCount;

    /** Where people land after signing in or switching to this role (an app path such as /my-work). */
    @jakarta.persistence.Column(length = 80)
    private String homePage;
    
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<Map<String, Object>> permissions;
    
    private Date createdAt;
    
    private Date updatedAt;
}
