package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.AiProvider;
import org.springframework.data.jpa.repository.JpaRepository;

import java.util.Optional;

public interface AiProviderRepository extends JpaRepository<AiProvider, String> {
    Optional<AiProvider> findByNameIgnoreCase(String name);
    Optional<AiProvider> findFirstByIsDefaultTrue();
}
