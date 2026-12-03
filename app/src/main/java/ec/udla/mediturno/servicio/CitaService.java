package ec.udla.mediturno.servicio;

import ec.udla.mediturno.config.Instancia;
import ec.udla.mediturno.dominio.*;
import ec.udla.mediturno.repositorio.CitaRepository;
import ec.udla.mediturno.repositorio.MedicoRepository;
import ec.udla.mediturno.repositorio.TurnoRepository;
import ec.udla.mediturno.repositorio.UsuarioRepository;
import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import ec.udla.mediturno.web.dto.Dtos.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Objects;

@Service
public class CitaService {

    private static final Logger log = LoggerFactory.getLogger(CitaService.class);

    private final CitaRepository citas;
    private final TurnoRepository turnos;
    private final UsuarioRepository usuarios;
    private final MedicoRepository medicos;
    private final NotificacionService notificaciones;
    private final AuditoriaService auditoria;
    private final Instancia instancia;

    public CitaService(CitaRepository citas, TurnoRepository turnos, UsuarioRepository usuarios,
                       MedicoRepository medicos, NotificacionService notificaciones,
                       AuditoriaService auditoria, Instancia instancia) {
        this.citas = citas;
        this.turnos = turnos;
        this.usuarios = usuarios;
        this.medicos = medicos;
        this.notificaciones = notificaciones;
        this.auditoria = auditoria;
        this.instancia = instancia;
    }

    // ------------------------------------------------------------------ Consultas
    @Transactional(readOnly = true)
    public List<MedicoDto> listarMedicos() {
        LocalDateTime ahora = LocalDateTime.now();
        return medicos.findAll().stream()
                .map(m -> MedicoDto.de(m, turnos.contarDisponibles(m.getId(), ahora)))
                .toList();
    }

    @Transactional(readOnly = true)
    public List<TurnoDto> turnosDisponibles(Long medicoId, LocalDate fecha) {
        LocalDateTime ahora = LocalDateTime.now();
        LocalDateTime desde = fecha == null ? ahora : fecha.atStartOfDay();
        if (desde.isBefore(ahora)) desde = ahora;
        LocalDateTime hasta = fecha == null ? ahora.plusDays(30) : fecha.plusDays(1).atStartOfDay();
        return turnos.disponibles(medicoId, desde, hasta).stream().map(TurnoDto::de).toList();
    }

    @Transactional(readOnly = true)
    public List<CitaDto> misCitas(UsuarioAutenticado actual) {
        return citas.findByPacienteIdOrderByInicioDesc(actual.id()).stream().map(CitaDto::de).toList();
    }

    // ------------------------------------------------------------------ Reservar
    /**
     * Reserva de un turno.
     * Paso 1 (amigable): se verifica que el turno exista, sea futuro, no esté
     *   bloqueado y que el médico tenga libre el intervalo.
     * Paso 2 (garantía): el INSERT se ejecuta en una transacción ACID. Si otra
     *   instancia confirmó el mismo turno un instante antes, PostgreSQL rechaza
     *   la fila (índice único / restricción de exclusión), la transacción se
     *   revierte y el paciente recibe 409 "turno ocupado".
     * La verificación del paso 1 por sí sola NO basta (carrera "verificar y
     * luego actuar"); la restricción de la BD es la que garantiza 0 % duplicados.
     */
    @Transactional
    public CitaDto reservar(UsuarioAutenticado actual, ReservaRequest req) {
        Turno turno = turnoReservable(req.turnoId());
        Usuario paciente = usuarios.getReferenceById(actual.id());
        Cita cita = citas.saveAndFlush(new Cita(turno, paciente, limpiar(req.motivo()), instancia.id()));
        log.info("Cita {} confirmada: turno={} paciente={} instancia={}",
                cita.getId(), turno.getId(), actual.id(), instancia.id());
        auditoria.registrar("RESERVA", "cita " + cita.getId() + " · turno " + turno.getId() + " · " + turno.getInicio());
        return CitaDto.de(cita);
    }

    /**
     * Reprogramación ATÓMICA: en una sola transacción se cancela la cita
     * anterior y se reserva el nuevo turno. Si el nuevo turno ya fue tomado,
     * se revierte todo y la cita original sigue confirmada (nunca queda el
     * paciente sin ninguna de las dos).
     */
    @Transactional
    public CitaDto reprogramar(UsuarioAutenticado actual, Long citaId, ReprogramarRequest req) {
        Cita anterior = buscar(citaId);
        if (!anterior.getPaciente().getId().equals(actual.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "Esta cita no le pertenece.");
        }
        if (anterior.getEstado() != EstadoCita.CONFIRMADA || !anterior.getInicio().isAfter(LocalDateTime.now())) {
            throw new ApiException(HttpStatus.CONFLICT, "NO_REPROGRAMABLE", "Solo se pueden reprogramar citas confirmadas futuras.");
        }
        if (Objects.equals(anterior.getTurno().getId(), req.turnoId())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "MISMO_TURNO", "Elija un horario distinto al actual.");
        }
        // 1) liberar el horario anterior (aún dentro de la transacción)
        anterior.cancelar();
        citas.saveAndFlush(anterior);
        // 2) tomar el nuevo; cualquier conflicto revierte también el paso 1
        Turno nuevoTurno = turnoReservable(req.turnoId());
        Cita nueva = new Cita(nuevoTurno, anterior.getPaciente(), anterior.getMotivo(), instancia.id());
        nueva.setReprogramadaDesde(anterior.getId());
        nueva = citas.saveAndFlush(nueva);
        int avisados = notificaciones.avisarTurnoLiberado(anterior);
        auditoria.registrar("REPROGRAMACION", "cita " + anterior.getId() + " → " + nueva.getId()
                + " · " + nuevoTurno.getInicio() + " · avisos lista de espera: " + avisados);
        return CitaDto.de(nueva);
    }

    private Turno turnoReservable(Long turnoId) {
        Turno turno = turnos.leerConBloqueoCompartido(turnoId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "TURNO_NO_EXISTE", "El turno no existe."));
        if (!turno.getInicio().isAfter(LocalDateTime.now())) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "TURNO_PASADO", "No se puede reservar un turno pasado.");
        }
        if (turno.isBloqueado()) {
            throw new ApiException(HttpStatus.CONFLICT, "TURNO_BLOQUEADO", "El médico bloqueó este horario.");
        }
        if (citas.medicoOcupado(turno.getMedico().getId(), turno.getInicio(), turno.getFin())) {
            throw turnoOcupado();
        }
        return turno;
    }

    // ------------------------------------------------------------------ Cancelar
    /** El paciente solo puede cancelar SUS citas (control de acceso a nivel de registro). */
    @Transactional
    public CitaDto cancelarComoPaciente(UsuarioAutenticado actual, Long citaId) {
        Cita cita = buscar(citaId);
        if (!cita.getPaciente().getId().equals(actual.id())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "Esta cita no le pertenece.");
        }
        return cancelar(cita, "paciente");
    }

    /** El médico solo puede cancelar citas de SU agenda. */
    @Transactional
    public CitaDto cancelarComoMedico(UsuarioAutenticado actual, Long citaId) {
        Cita cita = citaDeMiAgenda(actual, citaId);
        return cancelar(cita, "médico");
    }

    private CitaDto cancelar(Cita cita, String quien) {
        if (cita.getEstado() != EstadoCita.CONFIRMADA) {
            throw new ApiException(HttpStatus.CONFLICT, "NO_CANCELABLE",
                    "La cita está " + cita.getEstado().name().toLowerCase() + " y no se puede cancelar.");
        }
        cita.cancelar();
        citas.saveAndFlush(cita);
        int avisados = notificaciones.avisarTurnoLiberado(cita);
        log.info("Cita {} cancelada por {}; turno {} liberado; {} avisos (instancia={})",
                cita.getId(), quien, cita.getTurno().getId(), avisados, instancia.id());
        auditoria.registrar("CANCELACION", "cita " + cita.getId() + " por " + quien
                + " · turno " + cita.getTurno().getId() + " liberado · avisos lista de espera: " + avisados);
        return CitaDto.de(cita);
    }

    // ------------------------------------------------------------------ Atención (médico)
    @Transactional
    public CitaDto marcarAtencion(UsuarioAutenticado actual, Long citaId, EstadoCitaRequest req) {
        Cita cita = citaDeMiAgenda(actual, citaId);
        if (cita.getEstado() != EstadoCita.CONFIRMADA) {
            throw new ApiException(HttpStatus.CONFLICT, "ESTADO_INVALIDO", "La cita ya no está confirmada.");
        }
        if (cita.getInicio().isAfter(LocalDateTime.now())) {
            throw new ApiException(HttpStatus.CONFLICT, "CITA_FUTURA",
                    "Solo se registra la atención cuando la hora de la cita ya llegó.");
        }
        cita.marcar(EstadoCita.valueOf(req.estado()));
        citas.saveAndFlush(cita);
        auditoria.registrar("CITA_" + req.estado(), "cita " + cita.getId());
        return CitaDto.de(cita);
    }

    // ------------------------------------------------------------------ Utilidades
    private Cita citaDeMiAgenda(UsuarioAutenticado actual, Long citaId) {
        Medico medico = medicos.findByUsuarioId(actual.id())
                .orElseThrow(() -> new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "Perfil médico no encontrado."));
        Cita cita = buscar(citaId);
        if (!cita.getMedico().getId().equals(medico.getId())) {
            throw new ApiException(HttpStatus.FORBIDDEN, "ACCESO_DENEGADO", "La cita no pertenece a su agenda.");
        }
        return cita;
    }

    private Cita buscar(Long id) {
        return citas.findById(id)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "CITA_NO_EXISTE", "La cita no existe."));
    }

    private static String limpiar(String s) {
        return (s == null || s.isBlank()) ? null : s.trim();
    }

    public static ApiException turnoOcupado() {
        return new ApiException(HttpStatus.CONFLICT, "TURNO_OCUPADO",
                "Lo sentimos, otro paciente acaba de reservar este horario. Elija otro turno.");
    }
}
