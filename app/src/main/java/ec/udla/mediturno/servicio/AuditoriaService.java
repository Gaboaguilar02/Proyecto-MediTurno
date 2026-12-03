package ec.udla.mediturno.servicio;

import ec.udla.mediturno.config.Instancia;
import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import jakarta.servlet.http.HttpServletRequest;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

/**
 * Bitácora de seguridad y operación (tabla auditoria).
 * Se guarda en PostgreSQL, por lo que el administrador ve en un solo lugar
 * los eventos de las tres instancias. Nunca interrumpe la operación
 * principal: si no puede escribir, solo deja un aviso en el log.
 */
@Service
public class AuditoriaService {

    private static final Logger log = LoggerFactory.getLogger(AuditoriaService.class);

    private final JdbcTemplate jdbc;
    private final Instancia instancia;

    public AuditoriaService(JdbcTemplate jdbc, Instancia instancia) {
        this.jdbc = jdbc;
        this.instancia = instancia;
    }

    /** Registra un evento del usuario autenticado en la petición actual (si lo hay). */
    public void registrar(String accion, String detalle) {
        UsuarioAutenticado u = usuarioActual();
        registrar(accion, u == null ? null : u.id(), u == null ? null : u.email(), detalle);
    }

    public void registrar(String accion, Long usuarioId, String email, String detalle) {
        try {
            jdbc.update("INSERT INTO auditoria (usuario_id, email, accion, detalle, instancia, ip) VALUES (?, ?, ?, ?, ?, ?)",
                    usuarioId, recortar(email, 160), accion, recortar(detalle, 400), instancia.id(), ipActual());
        } catch (Exception e) {
            log.warn("No se pudo registrar el evento de auditoría {}: {}", accion, e.getMessage());
        }
    }

    public static UsuarioAutenticado usuarioActual() {
        Authentication a = SecurityContextHolder.getContext().getAuthentication();
        return (a != null && a.getPrincipal() instanceof UsuarioAutenticado u) ? u : null;
    }

    private static String ipActual() {
        if (RequestContextHolder.getRequestAttributes() instanceof ServletRequestAttributes attrs) {
            HttpServletRequest req = attrs.getRequest();
            return recortar(req.getRemoteAddr(), 64);
        }
        return null;
    }

    private static String recortar(String s, int max) {
        return (s == null || s.length() <= max) ? s : s.substring(0, max);
    }
}
