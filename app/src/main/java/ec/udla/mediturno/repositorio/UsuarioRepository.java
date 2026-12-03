package ec.udla.mediturno.repositorio;

import ec.udla.mediturno.dominio.Usuario;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.time.LocalDateTime;
import java.util.Optional;

public interface UsuarioRepository extends JpaRepository<Usuario, Long> {

    Optional<Usuario> findByEmailIgnoreCase(String email);

    boolean existsByEmailIgnoreCase(String email);

    /**
     * Incremento ATÓMICO en la base de datos: funciona aunque los intentos
     * fallidos lleguen a instancias distintas de la aplicación.
     * Al llegar al máximo, la cuenta se bloquea temporalmente.
     */
    @Modifying
    @Query(value = """
            UPDATE usuarios
               SET intentos_fallidos = intentos_fallidos + 1,
                   bloqueado_hasta = CASE WHEN intentos_fallidos + 1 >= :maximo
                                          THEN CAST(:hasta AS timestamp)
                                          ELSE bloqueado_hasta END
             WHERE id = :id
            """, nativeQuery = true)
    int registrarIntentoFallido(@Param("id") Long id,
                                @Param("maximo") int maximo,
                                @Param("hasta") LocalDateTime hasta);

    @Modifying
    @Query(value = "UPDATE usuarios SET intentos_fallidos = 0, bloqueado_hasta = NULL WHERE id = :id",
           nativeQuery = true)
    int reiniciarIntentos(@Param("id") Long id);
}
