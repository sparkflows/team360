package com.sparkflows.swos;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.scheduling.annotation.EnableScheduling;

@SpringBootApplication
@EnableScheduling
public class SwosApplication {

	public static void main(String[] args) {
		SpringApplication.run(SwosApplication.class, args);
	}

}
