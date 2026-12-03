package ec.udla.mediturno.config;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.event.ApplicationReadyEvent;
import org.springframework.context.event.EventListener;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

import java.net.InetAddress;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Detección de fallos por latidos (heartbeat): cada instancia escribe en la
 * tabla "instancias" cada 2 segundos. El monitor del administrador considera
 * caída a una instancia cuyo último latido tiene más de 6 segundos.
 * Se usa el reloj de PostgreSQL (LOCALTIMESTAMP) para que la comparación no
 * dependa de que los relojes de los servidores estén sincronizados.
 */
@Component
public class InstanciaLatido {

    private static final Logger log = LoggerFactory.getLogger(InstanciaLatido.class);

    private final JdbcTemplate jdbc;
    private final Instancia instancia;
    private final AtomicLong pendientes = new AtomicLong();
    private volatile boolean registrada;

    public InstanciaLatido(JdbcTemplate jdbc, Instancia instancia) {
        this.jdbc = jdbc;
        this.instancia = instancia;
    }

    /** Llamado por el filtro HTTP en cada solicitud a la API. */
    public void contarSolicitud() {
        pendientes.incrementAndGet();
    }

    @EventListener(ApplicationReadyEvent.class)
    public void registrar() {
        try {
            String host = InetAddress.getLocalHost().getHostName();
            jdbc.update("""
                    INSERT INTO instancias (id, iniciada_en, ultimo_latido, solicitudes, host)
                    VALUES (?, LOCALTIMESTAMP, LOCALTIMESTAMP, 0, ?)
                    ON CONFLICT (id) DO UPDATE
                       SET iniciada_en = EXCLUDED.iniciada_en,
                           ultimo_latido = EXCLUDED.ultimo_latido,
                           solicitudes = 0,
                           host = EXCLUDED.host
                    """, instancia.id(), host);
            registrada = true;
            log.info("Instancia {} registrada en el monitor (host {})", instancia.id(), host);
        } catch (Exception e) {
            log.warn("No se pudo registrar la instancia: {}", e.getMessage());
        }
    }

    @Scheduled(fixedRate = 2000, initialDelay = 2000)
    public void latir() {
        if (!registrada) {
            registrar();
            return;
        }
        long n = pendientes.getAndSet(0);
        try {
            int filas = jdbc.update(
                    "UPDATE instancias SET ultimo_latido = LOCALTIMESTAMP, solicitudes = solicitudes + ? WHERE id = ?",
                    n, instancia.id());
            if (filas == 0) {
                registrada = false;
            }
        } catch (Exception e) {
            pendientes.addAndGet(n);   // no se pierden las solicitudes contadas
            log.debug("Latido no enviado (¿BD caída?): {}", e.getMessage());
        }
    }
}
