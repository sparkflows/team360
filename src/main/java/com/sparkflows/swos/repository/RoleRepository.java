package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.Role;
import org.springframework.data.jpa.repository.JpaRepository;
import java.util.Optional;

public interface RoleRepository extends JpaRepository<Role, String> {
    Optional<Role> findByNameIgnoreCase(String name);
}
