package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Company;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CompanyRepository extends JpaRepository<Company, String> {
    java.util.Optional<Company> findFirstByNameIgnoreCase(String name);
}
