package ec.udla.mediturno.web;

import ec.udla.mediturno.config.Instancia;
import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import ec.udla.mediturno.servicio.AuthService;
import ec.udla.mediturno.servicio.CitaService;
import ec.udla.mediturno.servicio.NotificacionService;
import ec.udla.mediturno.web.dto.Dtos.*;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;

/** API REST (JSON sobre HTTP): autenticación, consultas y operaciones del paciente. */
@RestController
@RequestMapping("/api")
public class ApiController {

    private final AuthService auth;
    private final CitaService citas;
    private final NotificacionService notificaciones;
    private final Instancia instancia;

    public ApiController(AuthService auth, CitaService citas, NotificacionService notificaciones, Instancia instancia) {
        this.auth = auth;
        this.citas = citas;
        this.notificaciones = notificaciones;
        this.instancia = instancia;
    }

    // ---------- Público ----------
    @GetMapping("/info")
    public Map<String, Object> info() {
        return Map.of("aplicacion", "MediTurno", "instancia", instancia.id(), "hora", LocalDateTime.now().toString());
    }

    @PostMapping("/auth/login")
    public TokenResponse login(@Valid @RequestBody LoginRequest req) {
        return auth.login(req);
    }

    @PostMapping("/auth/registro")
    @ResponseStatus(HttpStatus.CREATED)
    public TokenResponse registro(@Valid @RequestBody RegistroRequest req) {
        return auth.registrar(req);
    }

    // ---------- Cualquier usuario autenticado ----------
    @GetMapping("/yo")
    public UsuarioAutenticado yo(@AuthenticationPrincipal UsuarioAutenticado actual) {
        return actual;
    }

    @GetMapping("/medicos")
    public List<MedicoDto> medicos() {
        return citas.listarMedicos();
    }

    @GetMapping("/medicos/{medicoId}/turnos-disponibles")
    public List<TurnoDto> disponibles(@PathVariable Long medicoId,
                                      @RequestParam(required = false)
                                      @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fecha) {
        return citas.turnosDisponibles(medicoId, fecha);
    }

    @GetMapping("/notificaciones")
    public NotificacionesDto notificaciones(@AuthenticationPrincipal UsuarioAutenticado actual) {
        return notificaciones.mias(actual);
    }

    @PatchMapping("/notificaciones/leidas")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void marcarLeidas(@AuthenticationPrincipal UsuarioAutenticado actual) {
        notificaciones.marcarLeidas(actual);
    }

    // ---------- Rol PACIENTE ----------
    @PostMapping("/citas")
    @ResponseStatus(HttpStatus.CREATED)
    public CitaDto reservar(@AuthenticationPrincipal UsuarioAutenticado actual, @Valid @RequestBody ReservaRequest req) {
        return citas.reservar(actual, req);
    }

    @GetMapping("/citas/mias")
    public List<CitaDto> misCitas(@AuthenticationPrincipal UsuarioAutenticado actual) {
        return citas.misCitas(actual);
    }

    @PatchMapping("/citas/{id}/cancelar")
    public CitaDto cancelar(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id) {
        return citas.cancelarComoPaciente(actual, id);
    }

    @PatchMapping("/citas/{id}/reprogramar")
    public CitaDto reprogramar(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id,
                               @Valid @RequestBody ReprogramarRequest req) {
        return citas.reprogramar(actual, id, req);
    }

    @PostMapping("/lista-espera")
    @ResponseStatus(HttpStatus.CREATED)
    public ListaEsperaDto unirseListaEspera(@AuthenticationPrincipal UsuarioAutenticado actual,
                                           @Valid @RequestBody ListaEsperaRequest req) {
        return notificaciones.unirse(actual, req);
    }

    @GetMapping("/lista-espera/mias")
    public List<ListaEsperaDto> misEsperas(@AuthenticationPrincipal UsuarioAutenticado actual) {
        return notificaciones.misEsperas(actual);
    }

    @DeleteMapping("/lista-espera/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void salirListaEspera(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id) {
        notificaciones.salir(actual, id);
    }
}
