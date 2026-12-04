package ec.udla.mediturno.seguridad;

import com.fasterxml.jackson.databind.ObjectMapper;
import ec.udla.mediturno.config.Instancia;
import ec.udla.mediturno.servicio.AuditoriaService;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.config.annotation.web.configuration.EnableWebSecurity;
import org.springframework.security.config.http.SessionCreationPolicy;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.authentication.UsernamePasswordAuthenticationFilter;

import java.io.IOException;
import java.util.Map;

/**
 * Estrategia de seguridad de MediTurno:
 *  1. Autenticación sin estado con JWT (válido en cualquier instancia).
 *  2. Autorización basada en roles (RBAC): PACIENTE, MEDICO y ADMIN.
 *  3. Contraseñas con BCrypt (hash con sal, costo 10).
 *  4. Bloqueo temporal de cuenta tras intentos fallidos (ver AuthService).
 *  5. Cifrado en tránsito con HTTPS/TLS y límite de peticiones en Nginx.
 *  6. Bitácora de seguridad (tabla auditoria) compartida por las instancias.
 */
@Configuration
@EnableWebSecurity
public class SecurityConfig {

    private final JwtAuthFilter jwtAuthFilter;
    private final ObjectMapper mapper;
    private final Instancia instancia;
    private final AuditoriaService auditoria;

    public SecurityConfig(JwtAuthFilter jwtAuthFilter, ObjectMapper mapper, Instancia instancia,
                          AuditoriaService auditoria) {
        this.jwtAuthFilter = jwtAuthFilter;
        this.mapper = mapper;
        this.instancia = instancia;
        this.auditoria = auditoria;
    }

    @Bean
    public PasswordEncoder passwordEncoder() {
        return new BCryptPasswordEncoder(10);
    }

    /** El filtro JWT solo debe ejecutarse dentro de la cadena de Spring Security. */
    @Bean
    public FilterRegistrationBean<JwtAuthFilter> noRegistrarJwtComoFiltroServlet(JwtAuthFilter filtro) {
        FilterRegistrationBean<JwtAuthFilter> registro = new FilterRegistrationBean<>(filtro);
        registro.setEnabled(false);
        return registro;
    }

    @Bean
    public SecurityFilterChain filterChain(HttpSecurity http) throws Exception {
        http
            // API sin cookies de sesión: el token viaja en el encabezado Authorization,
            // por lo que un sitio externo no puede forzar peticiones autenticadas (CSRF).
            .csrf(csrf -> csrf.disable())
            .sessionManagement(s -> s.sessionCreationPolicy(SessionCreationPolicy.STATELESS))
            .formLogin(f -> f.disable())
            .httpBasic(b -> b.disable())
            .headers(h -> h
                .frameOptions(f -> f.deny())
                .contentSecurityPolicy(csp -> csp.policyDirectives(
                    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; frame-ancestors 'none'")))
            .authorizeHttpRequests(auth -> auth
                // Páginas (las vistas no contienen datos; los datos se piden a la API con el token)
                .requestMatchers("/", "/login", "/registro", "/paciente", "/medico", "/admin", "/error").permitAll()
                .requestMatchers("/css/**", "/js/**", "/img/**", "/fonts/**", "/favicon.ico").permitAll()
                .requestMatchers("/actuator/health", "/api/info").permitAll()
                .requestMatchers(HttpMethod.POST, "/api/auth/login", "/api/auth/registro").permitAll()
                // Autorización por rol
                .requestMatchers("/api/admin/**").hasRole("ADMIN")
                .requestMatchers("/api/medico/**").hasRole("MEDICO")
                .requestMatchers("/api/citas/**", "/api/lista-espera/**").hasRole("PACIENTE")
                .requestMatchers("/api/**").authenticated()
                .anyRequest().denyAll())
            .exceptionHandling(e -> e
                .authenticationEntryPoint((req, res, ex) -> {
                    if (req.getHeader("Authorization") != null) {
                        auditoria.registrar("TOKEN_INVALIDO", null, null,
                            "token rechazado (firma, formato o vigencia) en " + req.getMethod() + " " + req.getRequestURI());
                    }
                    escribirError(res, HttpServletResponse.SC_UNAUTHORIZED, "NO_AUTENTICADO",
                        "Debe iniciar sesión (token ausente, inválido o expirado).");
                })
                .accessDeniedHandler((req, res, ex) -> {
                    auditoria.registrar("ACCESO_DENEGADO", "rol sin permiso para " + req.getMethod() + " " + req.getRequestURI());
                    escribirError(res, HttpServletResponse.SC_FORBIDDEN, "ACCESO_DENEGADO",
                        "Su rol no tiene permiso para esta operación.");
                }))
            .addFilterBefore(jwtAuthFilter, UsernamePasswordAuthenticationFilter.class);
        return http.build();
    }

    private void escribirError(HttpServletResponse res, int status, String codigo, String mensaje) throws IOException {
        res.setStatus(status);
        res.setContentType(MediaType.APPLICATION_JSON_VALUE);
        res.setCharacterEncoding("UTF-8");
        mapper.writeValue(res.getOutputStream(),
            Map.of("codigo", codigo, "mensaje", mensaje, "instancia", instancia.id()));
    }
}
