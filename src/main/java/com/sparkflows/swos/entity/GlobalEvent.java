package com.sparkflows.swos.entity;

import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.Data;
import java.util.Date;

@Entity
@Table(name = "global_events")
@Data
public class GlobalEvent {
    @Id
    @GeneratedValue(strategy = GenerationType.UUID)
    private String id;
    
    private String title;
    private String type; // holiday, freeze, sprint, closure
    private Date startDate;
    private Date endDate;
    private String region;
    private String impact;
    private boolean multiDayAllDay;
}
