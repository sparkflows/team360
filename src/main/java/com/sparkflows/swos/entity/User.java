package com.sparkflows.swos.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.ManyToMany;
import jakarta.persistence.JoinTable;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.FetchType;
import lombok.Data;
import java.util.Date;
import java.util.List;

@Entity
@Data
public class User {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;
    
    private String firstName;
    private String lastName;
    
    private String email;
    /** Never serialised: the API must not expose password hashes (and clients can't set one through it). */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String passwordHash;

    /** Google account id ("sub"), linked on the first Google sign-in; null if never used. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    @jakarta.persistence.Column(unique = true)
    private String googleSub;

    /** Write-only: a new password sent by an administrator when creating a user or resetting theirs. Never stored as is. */
    @jakarta.persistence.Transient
    @com.fasterxml.jackson.annotation.JsonProperty(access = com.fasterxml.jackson.annotation.JsonProperty.Access.WRITE_ONLY)
    private String newPassword;
    
    private String organizationName;
    private String teamFunction;
    
    private String department;
    private String team;
    private String manager;

    /** Holiday region (matches GlobalEvent.region); null = only Global holidays apply. */
    private String region;

    /** Last role the user switched to; new sessions start in it. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private String preferredRoleId;
    
    /** True when they turned notification emails off. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    private Boolean emailOptOut;
    
    private String status; // 'Active' or 'Inactive'
    
    private Date lastActive;
    
    @ManyToMany(fetch = FetchType.EAGER)
    @JoinTable(name = "user_roles", 
        joinColumns = @JoinColumn(name = "user_id"), 
        inverseJoinColumns = @JoinColumn(name = "role_id"))
    private List<Role> roles;
}
