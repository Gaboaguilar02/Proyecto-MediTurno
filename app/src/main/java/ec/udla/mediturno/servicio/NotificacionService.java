package ec.udla.mediturno.servicio;

import ec.udla.mediturno.dominio.Cita;
import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import ec.udla.mediturno.web.dto.Dtos.*;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.List;
import java.util.Locale;

/**
 * Lista de espera y notificaciones (hipótesis H4 del diseño: aprovechar los
 * turnos cancelados). Cuando una cita se cancela, en la MISMA transacción se
 * crea un aviso para cada paciente que espera un turno de ese médico ese día.
 */
@Service
public class NotificacionService {

    private static final Locale ES = Locale.of("es", "EC");
    private static final DateTimeFormatter FECHA = DateTimeFormatter.ofPattern("EEEE d 'de' MMMM", ES);
    private static final DateTimeFormatter HORA = DateTimeFormatter.ofPattern("HH:mm", ES);

    private final JdbcTemplate jdbc;
    private final AuditoriaService auditoria;

    public NotificacionService(JdbcTemplate jdbc, AuditoriaService auditoria) {
        this.jdbc = jdbc;
        this.auditoria = auditoria;
    }

    // ------------------------------------------------------------------ Lista de espera
    @Transactional
    public ListaEsperaDto unirse(UsuarioAutenticado actual, ListaEsperaRequest req) {
        if (req.fecha().isBefore(LocalDate.now())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "FECHA_PASADA", "La fecha ya pasó.");
        }
        Integer medicos = jdbc.queryForObject("SELECT COUNT(*) FROM medicos WHERE id = ?", Integer.class, req.medicoId());
        if (medicos == null || medicos == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "MEDICO_NO_EXISTE", "El médico no existe.");
        }
        try {
            jdbc.update("INSERT INTO lista_espera (paciente_id, medico_id, fecha) VALUES (?, ?, ?)",
                    actual.id(), req.medicoId(), req.fecha());
        } catch (DuplicateKeyException e) {
            throw new ApiException(HttpStatus.CONFLICT, "YA_EN_ESPERA", "Ya está en la lista de espera para ese día.");
        }
        auditoria.registrar("LISTA_ESPERA", "médico " + req.medicoId() + " fecha " + req.fecha());
        return misEsperas(actual).stream()
                .filter(e -> e.medicoId().equals(req.medicoId()) && e.fecha().equals(req.fecha()))
                .findFirst().orElseThrow();
    }

    @Transactional(readOnly = true)
    public List<ListaEsperaDto> misEsperas(UsuarioAutenticado actual) {
        return jdbc.query("""
                SELECT le.id, le.medico_id, u.nombre, m.especialidad, le.fecha,
                       (SELECT COUNT(*) FROM turnos t
                         WHERE t.medico_id = le.medico_id AND t.inicio::date = le.fecha
                           AND t.inicio > LOCALTIMESTAMP AND NOT t.bloqueado
                           AND NOT EXISTS (SELECT 1 FROM citas c WHERE c.turno_id = t.id AND c.estado <> 'CANCELADA')
                       ) AS libres
                  FROM lista_espera le
                  JOIN medicos m ON m.id = le.medico_id
                  JOIN usuarios u ON u.id = m.usuario_id
                 WHERE le.paciente_id = ? AND le.fecha >= CURRENT_DATE
                 ORDER BY le.fecha
                """, (rs, i) -> new ListaEsperaDto(rs.getLong(1), rs.getLong(2), rs.getString(3), rs.getString(4),
                rs.getObject(5, LocalDate.class), rs.getLong(6)), actual.id());
    }

    @Transactional
    public void salir(UsuarioAutenticado actual, Long id) {
        int filas = jdbc.update("DELETE FROM lista_espera WHERE id = ? AND paciente_id = ?", id, actual.id());
        if (filas == 0) {
            throw new ApiException(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", "No está en esa lista de espera.");
        }
    }

    /**
     * Se llama dentro de la transacción que cancela la cita: si la cancelación
     * se revierte, tampoco se envían los avisos.
     */
    public int avisarTurnoLiberado(Cita cita) {
        LocalDateTime inicio = cita.getInicio();
        if (!inicio.isAfter(LocalDateTime.now())) {
            return 0;
        }
        List<Long> pacientes = jdbc.queryForList(
                "SELECT paciente_id FROM lista_espera WHERE medico_id = ? AND fecha = ? AND paciente_id <> ?",
                Long.class, cita.getMedico().getId(), inicio.toLocalDate(), cita.getPaciente().getId());
        String mensaje = "Se liberó un turno con " + cita.getMedico().getUsuario().getNombre() + " el "
                + inicio.format(FECHA) + " a las " + inicio.format(HORA) + ". ¡Resérvelo antes que otro paciente!";
        for (Long pacienteId : pacientes) {
            jdbc.update("INSERT INTO notificaciones (usuario_id, mensaje, turno_id) VALUES (?, ?, ?)",
                    pacienteId, mensaje, cita.getTurno().getId());
        }
        return pacientes.size();
    }

    // ------------------------------------------------------------------ Notificaciones
    @Transactional(readOnly = true)
    public NotificacionesDto mias(UsuarioAutenticado actual) {
        Long noLeidas = jdbc.queryForObject(
                "SELECT COUNT(*) FROM notificaciones WHERE usuario_id = ? AND NOT leida", Long.class, actual.id());
        List<NotificacionDto> items = jdbc.query("""
                SELECT id, mensaje, turno_id, leida, creada_en FROM notificaciones
                 WHERE usuario_id = ? ORDER BY id DESC LIMIT 20
                """, (rs, i) -> new NotificacionDto(rs.getLong(1), rs.getString(2),
                (Long) rs.getObject(3, Long.class), rs.getBoolean(4), rs.getObject(5, LocalDateTime.class)), actual.id());
        return new NotificacionesDto(noLeidas == null ? 0 : noLeidas, items);
    }

    @Transactional
    public void marcarLeidas(UsuarioAutenticado actual) {
        jdbc.update("UPDATE notificaciones SET leida = TRUE WHERE usuario_id = ? AND NOT leida", actual.id());
    }
}
