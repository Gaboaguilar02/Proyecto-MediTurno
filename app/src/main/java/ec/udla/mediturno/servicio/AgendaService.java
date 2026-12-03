package ec.udla.mediturno.servicio;

import ec.udla.mediturno.dominio.Cita;
import ec.udla.mediturno.dominio.Medico;
import ec.udla.mediturno.dominio.Turno;
import ec.udla.mediturno.repositorio.CitaRepository;
import ec.udla.mediturno.repositorio.MedicoRepository;
import ec.udla.mediturno.repositorio.TurnoRepository;
import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import ec.udla.mediturno.web.dto.Dtos.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;

/** Gestión de la agenda por parte del médico. */
@Service
public class AgendaService {

    private final MedicoRepository medicos;
    private final TurnoRepository turnos;
    private final CitaRepository citas;
    private final AuditoriaService auditoria;

    public AgendaService(MedicoRepository medicos, TurnoRepository turnos, CitaRepository citas,
                         AuditoriaService auditoria) {
        this.medicos = medicos;
        this.turnos = turnos;
        this.citas = citas;
        this.auditoria = auditoria;
    }

    @Transactional(readOnly = true)
    public List<AgendaItemDto> agenda(UsuarioAutenticado actual, LocalDate fecha) {
        Medico m = medicoActual(actual);
        LocalDateTime desde = fecha.atStartOfDay();
        LocalDateTime hasta = desde.plusDays(1);
        Map<Long, Cita> porTurno = citas.activasDeMedico(m.getId(), desde, hasta).stream()
                .collect(Collectors.toMap(c -> c.getTurno().getId(), Function.identity(), (a, b) -> a));
        return turnos.findByMedicoIdAndInicioGreaterThanEqualAndInicioLessThanOrderByInicio(m.getId(), desde, hasta)
                .stream()
                .map(t -> {
                    Cita c = porTurno.get(t.getId());
                    return c == null
                            ? new AgendaItemDto(t.getId(), t.getInicio(), t.getFin(), t.isBloqueado(), false,
                                null, null, null, null, null)
                            : new AgendaItemDto(t.getId(), t.getInicio(), t.getFin(), t.isBloqueado(), true,
                                c.getId(), c.getEstado().name(), c.getPaciente().getNombre(),
                                c.getPaciente().getTelefono(), c.getMotivo());
                })
                .toList();
    }

    /**
     * Publica turnos en un rango horario. Si alguno se superpone con turnos
     * existentes, la restricción de exclusión de PostgreSQL rechaza el lote
     * completo (atomicidad) y se responde 409.
     */
    @Transactional
    public List<TurnoDto> crearTurnos(UsuarioAutenticado actual, CrearTurnosRequest req) {
        Medico m = medicoActual(actual);
        if (!req.hasta().isAfter(req.desde())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "RANGO_INVALIDO", "La hora final debe ser mayor a la inicial.");
        }
        LocalDateTime inicio = req.fecha().atTime(req.desde());
        LocalDateTime limite = req.fecha().atTime(req.hasta());
        if (!inicio.isAfter(LocalDateTime.now())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "FECHA_PASADA", "No se pueden publicar turnos en el pasado.");
        }
        List<Turno> nuevos = new ArrayList<>();
        while (!inicio.plusMinutes(req.duracionMinutos()).isAfter(limite)) {
            LocalDateTime fin = inicio.plusMinutes(req.duracionMinutos());
            nuevos.add(new Turno(m, inicio, fin));
            inicio = fin;
        }
        if (nuevos.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "RANGO_INVALIDO", "El rango no alcanza para un turno.");
        }
        List<TurnoDto> creados = turnos.saveAllAndFlush(nuevos).stream().map(TurnoDto::de).toList();
        auditoria.registrar("TURNOS_PUBLICADOS", creados.size() + " turnos el " + req.fecha()
                + " de " + req.desde() + " a " + req.hasta());
        return creados;
    }

    /**
     * Bloquea o desbloquea un turno libre. Usa SELECT ... FOR UPDATE sobre el
     * turno: una reserva concurrente (que lo lee FOR SHARE) espera a que el
     * bloqueo termine, así nunca queda una cita en un turno bloqueado.
     */
    @Transactional
    public TurnoDto cambiarBloqueo(UsuarioAutenticado actual, Long turnoId, BloqueoRequest req) {
        Medico m = medicoActual(actual);
        Turno t = turnos.leerConBloqueoExclusivo(turnoId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "TURNO_NO_EXISTE", "El turno no existe."));
        if (!t.getMedico().getId().equals(m.getId())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "El turno no pertenece a su agenda.");
        }
        if (req.bloqueado() && citas.turnoTieneCitaActiva(turnoId)) {
            throw new ApiException(HttpStatus.CONFLICT, "TURNO_CON_CITA",
                    "El turno tiene una cita; cancélela antes de bloquearlo.");
        }
        t.setBloqueado(req.bloqueado());
        turnos.saveAndFlush(t);
        auditoria.registrar(req.bloqueado() ? "TURNO_BLOQUEADO" : "TURNO_DESBLOQUEADO",
                "turno " + t.getId() + " · " + t.getInicio());
        return TurnoDto.de(t);
    }

    private Medico medicoActual(UsuarioAutenticado actual) {
        return medicos.findByUsuarioId(actual.id())
                .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "Perfil médico no encontrado."));
    }
}
