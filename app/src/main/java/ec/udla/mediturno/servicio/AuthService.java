package ec.udla.mediturno.servicio;

import ec.udla.mediturno.dominio.Rol;
import ec.udla.mediturno.dominio.Usuario;
import ec.udla.mediturno.repositorio.UsuarioRepository;
import ec.udla.mediturno.seguridad.JwtService;
import ec.udla.mediturno.web.dto.Dtos.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.time.LocalDateTime;
import java.util.Locale;

@Service
public class AuthService {

    private final UsuarioRepository usuarios;
    private final PasswordEncoder encoder;
    private final JwtService jwt;
    private final AuditoriaService auditoria;
    private final int maxIntentos;
    private final int minutosBloqueo;
    /** Hash ficticio: se compara aunque el correo no exista, para no revelar por tiempo de respuesta qué cuentas existen. */
    private final String hashFicticio;

    public AuthService(UsuarioRepository usuarios, PasswordEncoder encoder, JwtService jwt, AuditoriaService auditoria,
                       @Value("${mediturno.seguridad.max-intentos:5}") int maxIntentos,
                       @Value("${mediturno.seguridad.minutos-bloqueo:5}") int minutosBloqueo) {
        this.usuarios = usuarios;
        this.encoder = encoder;
        this.jwt = jwt;
        this.auditoria = auditoria;
        this.maxIntentos = maxIntentos;
        this.minutosBloqueo = minutosBloqueo;
        this.hashFicticio = encoder.encode("contraseña-ficticia-para-tiempo-constante");
    }

    @Transactional(noRollbackFor = ApiException.class)
    public TokenResponse login(LoginRequest req) {
        String email = req.email().trim().toLowerCase(Locale.ROOT);
        Usuario u = usuarios.findByEmailIgnoreCase(email).orElse(null);

        if (u == null) {
            encoder.matches(req.password(), hashFicticio);
            auditoria.registrar("LOGIN_FALLIDO", null, email, "correo no registrado");
            throw credencialesInvalidas();
        }
        if (u.getBloqueadoHasta() != null && u.getBloqueadoHasta().isAfter(LocalDateTime.now())) {
            auditoria.registrar("LOGIN_RECHAZADO", u.getId(), email, "intento con la cuenta bloqueada");
            throw new ApiException(HttpStatus.LOCKED, "CUENTA_BLOQUEADA",
                    "Cuenta bloqueada temporalmente por intentos fallidos. Intente de nuevo en "
                            + minutosBloqueo + " minutos.");
        }
        if (!encoder.matches(req.password(), u.getPasswordHash())) {
            usuarios.registrarIntentoFallido(u.getId(), maxIntentos, LocalDateTime.now().plusMinutes(minutosBloqueo));
            int intento = u.getIntentosFallidos() + 1;
            auditoria.registrar("LOGIN_FALLIDO", u.getId(), email, "contraseña incorrecta (intento " + intento + ")");
            if (intento >= maxIntentos) {
                auditoria.registrar("CUENTA_BLOQUEADA", u.getId(), email,
                        "bloqueada " + minutosBloqueo + " min tras " + intento + " intentos fallidos");
            }
            throw credencialesInvalidas();
        }
        if (u.getIntentosFallidos() > 0 || u.getBloqueadoHasta() != null) {
            usuarios.reiniciarIntentos(u.getId());
        }
        auditoria.registrar("LOGIN_OK", u.getId(), email, "rol " + u.getRol());
        return new TokenResponse(jwt.emitir(u), "Bearer", jwt.vigenciaSegundos(), UsuarioDto.de(u));
    }

    @Transactional
    public TokenResponse registrar(RegistroRequest req) {
        String email = req.email().trim().toLowerCase(Locale.ROOT);
        if (usuarios.existsByEmailIgnoreCase(email)) {
            throw new ApiException(HttpStatus.CONFLICT, "EMAIL_REGISTRADO", "Ya existe una cuenta con ese correo.");
        }
        String telefono = (req.telefono() == null || req.telefono().isBlank()) ? null : req.telefono().trim();
        // Solo se pueden auto-registrar PACIENTES; los médicos los crea el consultorio.
        Usuario u = usuarios.saveAndFlush(new Usuario(req.nombre().trim(), email, telefono,
                encoder.encode(req.password()), Rol.PACIENTE));
        auditoria.registrar("REGISTRO", u.getId(), email, "nuevo paciente");
        return new TokenResponse(jwt.emitir(u), "Bearer", jwt.vigenciaSegundos(), UsuarioDto.de(u));
    }

    private ApiException credencialesInvalidas() {
        return new ApiException(HttpStatus.UNAUTHORIZED, "CREDENCIALES_INVALIDAS", "Correo o contraseña incorrectos.");
    }
}
