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
public class WorkingCalendar {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;
    
    private String name;
    
    // Regional/Entity, Departmental/Squad, Project/Vendor
    private String type;
    
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private List<String> linkedEntities;
    
    private String timezone;
    
    // JSON mapping of day names to shift details, e.g. {"Monday": {"start":"09:00", ...}}
    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> workingDays;
    
    private Boolean weekendOvertime;
    
    private Boolean coreOverlapEnabled;
    private String coreOverlapStart;
    private String coreOverlapEnd;
    
    private String linkedHolidayPolicy;
    private Boolean allowRegionalOverrides;
    
    private Date createdAt;
    private Date updatedAt;
}
