package ec.udla.mediturno;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.autoconfigure.security.servlet.UserDetailsServiceAutoConfiguration;
import org.springframework.scheduling.annotation.EnableScheduling;

// Sin usuarios en memoria: la autenticación es propia (JWT + tabla usuarios)
@SpringBootApplication(exclude = UserDetailsServiceAutoConfiguration.class)
@EnableScheduling
public class MediTurnoApplication {
    public static void main(String[] args) {
        SpringApplication.run(MediTurnoApplication.class, args);
    }
}
