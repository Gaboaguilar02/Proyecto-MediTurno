package ec.udla.mediturno.config;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** Identificador de la réplica (app1, app2, app3) para evidenciar el balanceo. */
@Component
public class Instancia {

    private final String id;

    public Instancia(@Value("${mediturno.instancia:local}") String id) {
        this.id = id;
    }

    public String id() {
        return id;
    }
}
