package com.sparkflows.swos.entity;

import jakarta.persistence.*;
import lombok.Data;

/** A part of the company in the weekly plan (Sales, Engineering, …), with whoever answers for it. */
@Entity
@Data
@Table(name = "plan_areas")
public class PlanArea {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;

    @Column(nullable = false, length = 80)
    private String name;

    private String ownerId;
    private String ownerName;

    /** Order in the plan. */
    @Column(nullable = false)
    private int position;
}
