package com.sparkflows.swos.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import java.util.Map;

@Entity
@Table(name = "teams")
public class Team {

    @Id
    private String id;

    @Column(nullable = false)
    private String name;

    @Column(nullable = false)
    private String badge;

    @Column(nullable = false)
    private String badgeColor;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(name = "`lead`", columnDefinition = "json")
    private Map<String, Object> lead;

    @Column(nullable = false)
    private String department;

    @Column(nullable = false)
    private String entity;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> headcount;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> capacity;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> velocity;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> reliability;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> workMix;

    @JdbcTypeCode(SqlTypes.JSON)
    @Column(columnDefinition = "json")
    private Map<String, Object> attention;

    // Getters and Setters

    public String getId() {
        return id;
    }

    public void setId(String id) {
        this.id = id;
    }

    public String getName() {
        return name;
    }

    public void setName(String name) {
        this.name = name;
    }

    public String getBadge() {
        return badge;
    }

    public void setBadge(String badge) {
        this.badge = badge;
    }

    public String getBadgeColor() {
        return badgeColor;
    }

    public void setBadgeColor(String badgeColor) {
        this.badgeColor = badgeColor;
    }

    public Map<String, Object> getLead() {
        return lead;
    }

    public void setLead(Map<String, Object> lead) {
        this.lead = lead;
    }

    public String getDepartment() {
        return department;
    }

    public void setDepartment(String department) {
        this.department = department;
    }

    public String getEntity() {
        return entity;
    }

    public void setEntity(String entity) {
        this.entity = entity;
    }

    public Map<String, Object> getHeadcount() {
        return headcount;
    }

    public void setHeadcount(Map<String, Object> headcount) {
        this.headcount = headcount;
    }

    public Map<String, Object> getCapacity() {
        return capacity;
    }

    public void setCapacity(Map<String, Object> capacity) {
        this.capacity = capacity;
    }

    public Map<String, Object> getVelocity() {
        return velocity;
    }

    public void setVelocity(Map<String, Object> velocity) {
        this.velocity = velocity;
    }

    public Map<String, Object> getReliability() {
        return reliability;
    }

    public void setReliability(Map<String, Object> reliability) {
        this.reliability = reliability;
    }

    public Map<String, Object> getWorkMix() {
        return workMix;
    }

    public void setWorkMix(Map<String, Object> workMix) {
        this.workMix = workMix;
    }

    public Map<String, Object> getAttention() {
        return attention;
    }

    public void setAttention(Map<String, Object> attention) {
        this.attention = attention;
    }
}
