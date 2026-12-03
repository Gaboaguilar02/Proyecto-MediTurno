package ec.udla.mediturno.repositorio;

import ec.udla.mediturno.dominio.Cita;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;

public interface CitaRepository extends JpaRepository<Cita, Long> {

    List<Cita> findByPacienteIdOrderByInicioDesc(Long pacienteId);

    /** Citas activas (no canceladas) de un médico en un rango. */
    @Query("""
            SELECT c FROM Cita c
             WHERE c.medico.id = :medicoId
               AND c.estado <> ec.udla.mediturno.dominio.EstadoCita.CANCELADA
               AND c.inicio >= :desde AND c.inicio < :hasta
             ORDER BY c.inicio
            """)
    List<Cita> activasDeMedico(@Param("medicoId") Long medicoId,
                               @Param("desde") LocalDateTime desde,
                               @Param("hasta") LocalDateTime hasta);

    List<Cita> findByInicioGreaterThanEqualAndInicioLessThanOrderByInicio(LocalDateTime desde, LocalDateTime hasta);

    /** Verificación previa (amigable) de que el médico tiene libre TODO el intervalo. */
    @Query("""
            SELECT CASE WHEN COUNT(c) > 0 THEN true ELSE false END FROM Cita c
             WHERE c.medico.id = :medicoId
               AND c.estado <> ec.udla.mediturno.dominio.EstadoCita.CANCELADA
               AND c.inicio < :fin AND c.fin > :inicio
            """)
    boolean medicoOcupado(@Param("medicoId") Long medicoId,
                          @Param("inicio") LocalDateTime inicio,
                          @Param("fin") LocalDateTime fin);

    @Query("""
            SELECT CASE WHEN COUNT(c) > 0 THEN true ELSE false END FROM Cita c
             WHERE c.turno.id = :turnoId
               AND c.estado <> ec.udla.mediturno.dominio.EstadoCita.CANCELADA
            """)
    boolean turnoTieneCitaActiva(@Param("turnoId") Long turnoId);
}
