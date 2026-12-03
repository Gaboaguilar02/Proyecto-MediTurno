package ec.udla.mediturno.repositorio;

import ec.udla.mediturno.dominio.Turno;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.List;
import java.util.Optional;

public interface TurnoRepository extends JpaRepository<Turno, Long> {

    /** Turnos futuros, no bloqueados y sin una cita activa (no cancelada). */
    @Query("""
            SELECT t FROM Turno t
             WHERE t.medico.id = :medicoId
               AND t.inicio >= :desde AND t.inicio < :hasta
               AND t.bloqueado = false
               AND NOT EXISTS (SELECT 1 FROM Cita c
                                WHERE c.turno = t
                                  AND c.estado <> ec.udla.mediturno.dominio.EstadoCita.CANCELADA)
             ORDER BY t.inicio
            """)
    List<Turno> disponibles(@Param("medicoId") Long medicoId,
                            @Param("desde") LocalDateTime desde,
                            @Param("hasta") LocalDateTime hasta);

    @Query("""
            SELECT COUNT(t) FROM Turno t
             WHERE t.medico.id = :medicoId AND t.inicio >= :desde AND t.bloqueado = false
               AND NOT EXISTS (SELECT 1 FROM Cita c
                                WHERE c.turno = t
                                  AND c.estado <> ec.udla.mediturno.dominio.EstadoCita.CANCELADA)
            """)
    long contarDisponibles(@Param("medicoId") Long medicoId, @Param("desde") LocalDateTime desde);

    List<Turno> findByMedicoIdAndInicioGreaterThanEqualAndInicioLessThanOrderByInicio(
            Long medicoId, LocalDateTime desde, LocalDateTime hasta);

    /**
     * SELECT ... FOR SHARE: varias reservas pueden leer el turno a la vez
     * (la carrera la resuelve la restricción única), pero esperan si el
     * médico lo está bloqueando en ese instante.
     */
    @Lock(LockModeType.PESSIMISTIC_READ)
    @Query("SELECT t FROM Turno t WHERE t.id = :id")
    Optional<Turno> leerConBloqueoCompartido(@Param("id") Long id);

    /** SELECT ... FOR UPDATE: usado al bloquear/desbloquear un turno. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("SELECT t FROM Turno t WHERE t.id = :id")
    Optional<Turno> leerConBloqueoExclusivo(@Param("id") Long id);
}
