package ec.udla.mediturno.seguridad;

import ec.udla.mediturno.dominio.Rol;
import ec.udla.mediturno.dominio.Usuario;
import io.jsonwebtoken.Claims;
import io.jsonwebtoken.JwtException;
import io.jsonwebtoken.Jwts;
import io.jsonwebtoken.security.Keys;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;

import javax.crypto.SecretKey;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.util.Date;
import java.util.Optional;

/**
 * Emite y valida tokens JWT firmados con HMAC-SHA256.
 * Todas las instancias comparten el mismo secreto (variable JWT_SECRET), por
 * eso un token emitido por app1 es válido en app2 y app3: no hace falta
 * replicar sesiones entre instancias detrás del balanceador.
 */
@Service
public class JwtService {

    private static final String EMISOR = "mediturno";

    private final SecretKey clave;
    private final Duration vigencia;

    public JwtService(@Value("${mediturno.jwt.secreto}") String secreto,
                      @Value("${mediturno.jwt.vigencia-minutos:120}") long minutos) {
        byte[] bytes = secreto.getBytes(StandardCharsets.UTF_8);
        if (bytes.length < 32) {
            throw new IllegalStateException("JWT_SECRET debe tener al menos 32 caracteres (256 bits)");
        }
        this.clave = Keys.hmacShaKeyFor(bytes);
        this.vigencia = Duration.ofMinutes(minutos);
    }

    public String emitir(Usuario usuario) {
        Instant ahora = Instant.now();
        return Jwts.builder()
                .issuer(EMISOR)
                .subject(String.valueOf(usuario.getId()))
                .claim("email", usuario.getEmail())
                .claim("nombre", usuario.getNombre())
                .claim("rol", usuario.getRol().name())
                .issuedAt(Date.from(ahora))
                .expiration(Date.from(ahora.plus(vigencia)))
                .signWith(clave, Jwts.SIG.HS256)
                .compact();
    }

    public long vigenciaSegundos() {
        return vigencia.toSeconds();
    }

    /** Devuelve vacío si el token está adulterado, expirado o mal formado. */
    public Optional<UsuarioAutenticado> validar(String token) {
        try {
            Claims c = Jwts.parser()
                    .verifyWith(clave)
                    .requireIssuer(EMISOR)
                    .build()
                    .parseSignedClaims(token)
                    .getPayload();
            return Optional.of(new UsuarioAutenticado(
                    Long.valueOf(c.getSubject()),
                    c.get("email", String.class),
                    c.get("nombre", String.class),
                    Rol.valueOf(c.get("rol", String.class))));
        } catch (JwtException | IllegalArgumentException e) {
            return Optional.empty();
        }
    }
}
