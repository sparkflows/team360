package com.sparkflows.swos.repository;

import com.sparkflows.swos.entity.GlobalEvent;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.stereotype.Repository;

@Repository
public interface GlobalEventRepository extends JpaRepository<GlobalEvent, String> {
}
