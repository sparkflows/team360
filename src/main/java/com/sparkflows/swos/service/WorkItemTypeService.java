package com.sparkflows.swos.service;

import com.sparkflows.swos.entity.WorkItemType;
import com.sparkflows.swos.repository.WorkItemTypeRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.util.List;
import java.util.Optional;

@Service
public class WorkItemTypeService {

    @Autowired
    private WorkItemTypeRepository workItemTypeRepository;

    public List<WorkItemType> getAllWorkItemTypes() {
        return workItemTypeRepository.findAll();
    }

    public WorkItemType createWorkItemType(WorkItemType type) {
        return workItemTypeRepository.save(type);
    }

    public Optional<WorkItemType> getWorkItemTypeById(String id) {
        return workItemTypeRepository.findById(id);
    }
    
    public WorkItemType updateWorkItemType(String id, WorkItemType updatedType) {
        return workItemTypeRepository.findById(id).map(type -> {
            type.setName(updatedType.getName());
            type.setCode(updatedType.getCode());
            type.setDescription(updatedType.getDescription());
            type.setIcon(updatedType.getIcon());
            type.setDefaultWf(updatedType.getDefaultWf());
            return workItemTypeRepository.save(type);
        }).orElseThrow(() -> new RuntimeException("WorkItemType not found"));
    }
    
    public void deleteWorkItemType(String id) {
        workItemTypeRepository.deleteById(id);
    }
}
