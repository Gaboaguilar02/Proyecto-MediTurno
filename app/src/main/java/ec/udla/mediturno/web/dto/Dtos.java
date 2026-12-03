package ec.udla.mediturno.web.dto;

import ec.udla.mediturno.dominio.Cita;
import ec.udla.mediturno.dominio.Medico;
import ec.udla.mediturno.dominio.Turno;
import ec.udla.mediturno.dominio.Usuario;
import jakarta.validation.constraints.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.List;

/** Objetos de transferencia (JSON) de la API REST. */
public final class Dtos {

    private Dtos() { }

    // ------------------------------------------------------------ Autenticación
    public record LoginRequest(
            @NotBlank @Email String email,
            @NotBlank String password) { }

    public record RegistroRequest(
            @NotBlank @Size(min = 3, max = 120) String nombre,
            @NotBlank @Email @Size(max = 160) String email,
            @Pattern(regexp = "^$|^[0-9+ ]{7,20}$", message = "teléfono inválido") String telefono,
            @NotBlank
            @Size(min = 8, max = 72, message = "la contraseña debe tener entre 8 y 72 caracteres")
            @Pattern(regexp = "^(?=.*[A-Za-z])(?=.*\\d).+$", message = "la contraseña debe tener letras y números")
            String password) { }

    public record UsuarioDto(Long id, String nombre, String email, String rol) {
        public static UsuarioDto de(Usuario u) {
            return new UsuarioDto(u.getId(), u.getNombre(), u.getEmail(), u.getRol().name());
        }
    }

    public record TokenResponse(String token, String tipo, long expiraEnSegundos, UsuarioDto usuario) { }

    // ------------------------------------------------------------ Médicos y turnos
    public record MedicoDto(Long id, String nombre, String especialidad, String consultorio, long turnosDisponibles) {
        public static MedicoDto de(Medico m, long disponibles) {
            return new MedicoDto(m.getId(), m.getUsuario().getNombre(), m.getEspecialidad(), m.getConsultorio(), disponibles);
        }
    }

    public record TurnoDto(Long id, Long medicoId, LocalDateTime inicio, LocalDateTime fin, boolean bloqueado) {
        public static TurnoDto de(Turno t) {
            return new TurnoDto(t.getId(), t.getMedico().getId(), t.getInicio(), t.getFin(), t.isBloqueado());
        }
    }

    // ------------------------------------------------------------ Citas
    public record ReservaRequest(
            @NotNull(message = "turnoId es obligatorio") Long turnoId,
            @Size(max = 255) String motivo) { }

    public record ReprogramarRequest(@NotNull(message = "turnoId es obligatorio") Long turnoId) { }

    public record EstadoCitaRequest(
            @NotBlank @Pattern(regexp = "ATENDIDA|NO_ASISTIO", message = "estado debe ser ATENDIDA o NO_ASISTIO")
            String estado) { }

    public record CitaDto(Long id, Long turnoId, Long medicoId, String medicoNombre, String especialidad,
                          String consultorio, Long pacienteId, String pacienteNombre, LocalDateTime inicio,
                          LocalDateTime fin, String estado, String motivo, String instancia, LocalDateTime creadaEn,
                          LocalDateTime canceladaEn, Long reprogramadaDesde) {
        public static CitaDto de(Cita c) {
            Medico m = c.getMedico();
            return new CitaDto(c.getId(), c.getTurno().getId(), m.getId(), m.getUsuario().getNombre(),
                    m.getEspecialidad(), m.getConsultorio(), c.getPaciente().getId(), c.getPaciente().getNombre(),
                    c.getInicio(), c.getFin(), c.getEstado().name(), c.getMotivo(), c.getInstancia(),
                    c.getCreadaEn(), c.getCanceladaEn(), c.getReprogramadaDesde());
        }
    }

    // ------------------------------------------------------------ Agenda del médico
    public record AgendaItemDto(Long turnoId, LocalDateTime inicio, LocalDateTime fin, boolean bloqueado,
                                boolean ocupado, Long citaId, String estadoCita, String pacienteNombre,
                                String pacienteTelefono, String motivo) { }

    public record CrearTurnosRequest(
            @NotNull LocalDate fecha,
            @NotNull LocalTime desde,
            @NotNull LocalTime hasta,
            @NotNull @Min(10) @Max(120) Integer duracionMinutos) { }

    public record BloqueoRequest(@NotNull Boolean bloqueado) { }

    // ------------------------------------------------------------ Lista de espera y notificaciones
    public record ListaEsperaRequest(@NotNull Long medicoId, @NotNull LocalDate fecha) { }

    public record ListaEsperaDto(Long id, Long medicoId, String medicoNombre, String especialidad,
                                 LocalDate fecha, long turnosLibres) { }

    public record NotificacionDto(Long id, String mensaje, Long turnoId, boolean leida, LocalDateTime creadaEn) { }

    public record NotificacionesDto(long noLeidas, List<NotificacionDto> items) { }

    // ------------------------------------------------------------ Administración
    public record CrearMedicoRequest(
            @NotBlank @Size(min = 3, max = 120) String nombre,
            @NotBlank @Email @Size(max = 160) String email,
            @Pattern(regexp = "^$|^[0-9+ ]{7,20}$", message = "teléfono inválido") String telefono,
            @NotBlank @Size(min = 8, max = 72)
            @Pattern(regexp = "^(?=.*[A-Za-z])(?=.*\\d).+$", message = "la contraseña debe tener letras y números")
            String password,
            @NotBlank @Size(max = 80) String especialidad,
            @Size(max = 40) String consultorio) { }

    public record InstanciaDto(String id, String host, String estado, double segundosDesdeLatido,
                               double segundosActiva, long solicitudes, LocalDateTime iniciadaEn) { }

    public record AuditoriaDto(Long id, LocalDateTime fecha, String email, String accion, String detalle,
                               String instancia, String ip) { }

    public record UsuarioBloqueadoDto(Long id, String nombre, String email, int intentosFallidos,
                                      LocalDateTime bloqueadoHasta) { }

    public record ErrorDto(String codigo, String mensaje, String instancia) { }
}
