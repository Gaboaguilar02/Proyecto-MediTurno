package ec.udla.mediturno.servicio;

import ec.udla.mediturno.dominio.Medico;
import ec.udla.mediturno.dominio.Rol;
import ec.udla.mediturno.dominio.Usuario;
import ec.udla.mediturno.repositorio.CitaRepository;
import ec.udla.mediturno.repositorio.MedicoRepository;
import ec.udla.mediturno.repositorio.UsuarioRepository;
import ec.udla.mediturno.web.dto.Dtos.*;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowCallbackHandler;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;

/** Panel del administrador: monitor del sistema distribuido, integridad, bitácora y gestión. */
@Service
public class AdminService {

    /** Una instancia sin latido durante más de este tiempo se considera caída. */
    private static final double SEGUNDOS_SIN_LATIDO = 6.0;

    private final JdbcTemplate jdbc;
    private final UsuarioRepository usuarios;
    private final MedicoRepository medicos;
    private final CitaRepository citas;
    private final PasswordEncoder encoder;
    private final AuditoriaService auditoria;

    public AdminService(JdbcTemplate jdbc, UsuarioRepository usuarios, MedicoRepository medicos,
                        CitaRepository citas, PasswordEncoder encoder, AuditoriaService auditoria) {
        this.jdbc = jdbc;
        this.usuarios = usuarios;
        this.medicos = medicos;
        this.citas = citas;
        this.encoder = encoder;
        this.auditoria = auditoria;
    }

    /** Estado de cada réplica según su último latido (reloj de PostgreSQL). */
    @Transactional(readOnly = true)
    public List<InstanciaDto> instancias() {
        return jdbc.query("""
                SELECT id, host, solicitudes, iniciada_en,
                       EXTRACT(EPOCH FROM (LOCALTIMESTAMP - ultimo_latido)) AS sin_latido,
                       EXTRACT(EPOCH FROM (LOCALTIMESTAMP - iniciada_en))   AS activa
                  FROM instancias ORDER BY id
                """, (rs, i) -> {
            double sinLatido = rs.getDouble("sin_latido");
            return new InstanciaDto(rs.getString("id"), rs.getString("host"),
                    sinLatido <= SEGUNDOS_SIN_LATIDO ? "ACTIVA" : "SIN_RESPUESTA",
                    sinLatido, rs.getDouble("activa"), rs.getLong("solicitudes"),
                    rs.getObject("iniciada_en", LocalDateTime.class));
        });
    }

    /** Indicadores y verificaciones de integridad calculadas en vivo sobre la BD. */
    @Transactional(readOnly = true)
    public Map<String, Object> resumen() {
        Map<String, Object> r = new LinkedHashMap<>(jdbc.queryForMap("""
                SELECT
                  (SELECT COUNT(*) FROM usuarios WHERE rol = 'PACIENTE')                  AS pacientes,
                  (SELECT COUNT(*) FROM medicos)                                          AS medicos,
                  (SELECT COUNT(*) FROM turnos t
                    WHERE t.inicio > LOCALTIMESTAMP AND NOT t.bloqueado
                      AND NOT EXISTS (SELECT 1 FROM citas c
                                       WHERE c.turno_id = t.id AND c.estado <> 'CANCELADA')) AS turnos_libres,
                  (SELECT COUNT(*) FROM citas WHERE estado = 'CONFIRMADA')                AS confirmadas,
                  (SELECT COUNT(*) FROM citas WHERE estado = 'CANCELADA')                 AS canceladas,
                  (SELECT COUNT(*) FROM citas WHERE estado IN ('ATENDIDA', 'NO_ASISTIO')) AS atendidas,
                  (SELECT COUNT(*) FROM (SELECT turno_id FROM citas WHERE estado <> 'CANCELADA'
                                          GROUP BY turno_id HAVING COUNT(*) > 1) x)       AS turnos_duplicados,
                  (SELECT COUNT(*) FROM citas a JOIN citas b
                       ON a.medico_id = b.medico_id AND a.id < b.id
                      AND a.estado <> 'CANCELADA' AND b.estado <> 'CANCELADA'
                      AND a.inicio < b.fin AND b.inicio < a.fin)                          AS citas_superpuestas,
                  (SELECT COUNT(*) FROM usuarios WHERE bloqueado_hasta > LOCALTIMESTAMP)  AS cuentas_bloqueadas,
                  (SELECT COUNT(*) FROM lista_espera WHERE fecha >= CURRENT_DATE)         AS en_lista_espera,
                  (SELECT COUNT(*) FROM auditoria
                    WHERE accion IN ('LOGIN_FALLIDO', 'ACCESO_DENEGADO', 'TOKEN_INVALIDO', 'CUENTA_BLOQUEADA')
                      AND fecha > LOCALTIMESTAMP - INTERVAL '24 hours')                   AS eventos_seguridad_24h
                """));
        Map<String, Long> porInstancia = new LinkedHashMap<>();
        jdbc.query("SELECT COALESCE(instancia, '?') AS inst, COUNT(*) AS n FROM citas GROUP BY 1 ORDER BY 1",
                (RowCallbackHandler) rs -> porInstancia.put(rs.getString("inst"), rs.getLong("n")));
        r.put("citas_por_instancia", porInstancia);
        return r;
    }

    @Transactional(readOnly = true)
    public List<AuditoriaDto> auditoria(String accion, int limite) {
        int lim = Math.max(1, Math.min(limite, 200));
        String filtro = (accion == null || accion.isBlank()) ? null : accion.trim().toUpperCase(Locale.ROOT);
        return jdbc.query("""
                SELECT id, fecha, email, accion, detalle, instancia, ip FROM auditoria
                 WHERE (CAST(? AS VARCHAR) IS NULL OR accion = CAST(? AS VARCHAR))
                 ORDER BY id DESC LIMIT ?
                """, (rs, i) -> new AuditoriaDto(rs.getLong("id"), rs.getObject("fecha", LocalDateTime.class),
                rs.getString("email"), rs.getString("accion"), rs.getString("detalle"),
                rs.getString("instancia"), rs.getString("ip")), filtro, filtro, lim);
    }

    @Transactional(readOnly = true)
    public List<UsuarioBloqueadoDto> cuentasConIntentos() {
        return jdbc.query("""
                SELECT id, nombre, email, intentos_fallidos, bloqueado_hasta FROM usuarios
                 WHERE intentos_fallidos > 0 OR bloqueado_hasta > LOCALTIMESTAMP
                 ORDER BY bloqueado_hasta DESC NULLS LAST, intentos_fallidos DESC LIMIT 50
                """, (rs, i) -> new UsuarioBloqueadoDto(rs.getLong("id"), rs.getString("nombre"),
                rs.getString("email"), rs.getInt("intentos_fallidos"),
                rs.getObject("bloqueado_hasta", LocalDateTime.class)));
    }

    @Transactional
    public void desbloquear(Long usuarioId) {
        Usuario u = usuarios.findById(usuarioId)
                .orElseThrow(() -> new ApiException(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", "Usuario no encontrado."));
        usuarios.reiniciarIntentos(usuarioId);
        auditoria.registrar("DESBLOQUEO", "cuenta " + u.getEmail());
    }

    @Transactional
    public MedicoDto crearMedico(CrearMedicoRequest req) {
        String email = req.email().trim().toLowerCase(Locale.ROOT);
        if (usuarios.existsByEmailIgnoreCase(email)) {
            throw new ApiException(HttpStatus.CONFLICT, "EMAIL_REGISTRADO", "Ya existe una cuenta con ese correo.");
        }
        String tel = (req.telefono() == null || req.telefono().isBlank()) ? null : req.telefono().trim();
        Usuario u = usuarios.saveAndFlush(new Usuario(req.nombre().trim(), email, tel,
                encoder.encode(req.password()), Rol.MEDICO));
        String consultorio = (req.consultorio() == null || req.consultorio().isBlank()) ? null : req.consultorio().trim();
        Medico m = medicos.saveAndFlush(new Medico(u, req.especialidad().trim(), consultorio));
        auditoria.registrar("MEDICO_CREADO", u.getNombre() + " · " + email + " · " + m.getEspecialidad());
        return MedicoDto.de(m, 0);
    }

    @Transactional(readOnly = true)
    public List<CitaDto> citasDelDia(LocalDate fecha) {
        return citas.findByInicioGreaterThanEqualAndInicioLessThanOrderByInicio(
                fecha.atStartOfDay(), fecha.plusDays(1).atStartOfDay()).stream().map(CitaDto::de).toList();
    }
}
