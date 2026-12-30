package com.sparkflows.swos.controller.dto;

import lombok.Data;
import java.util.List;

@Data
public class BulkAssignManagerRequest {
    private List<String> employeeIds;
    private String managerName;
    private String managerInitials;
}
