package ec.udla.mediturno.web;

import ec.udla.mediturno.seguridad.UsuarioAutenticado;
import ec.udla.mediturno.servicio.AgendaService;
import ec.udla.mediturno.servicio.CitaService;
import ec.udla.mediturno.web.dto.Dtos.*;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;

/** Operaciones del rol MEDICO sobre su propia agenda. */
@RestController
@RequestMapping("/api/medico")
public class MedicoController {

    private final AgendaService agenda;
    private final CitaService citas;

    public MedicoController(AgendaService agenda, CitaService citas) {
        this.agenda = agenda;
        this.citas = citas;
    }

    @GetMapping("/agenda")
    public List<AgendaItemDto> agenda(@AuthenticationPrincipal UsuarioAutenticado actual,
                                      @RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fecha) {
        return agenda.agenda(actual, fecha);
    }

    @PostMapping("/turnos")
    @ResponseStatus(HttpStatus.CREATED)
    public List<TurnoDto> crearTurnos(@AuthenticationPrincipal UsuarioAutenticado actual,
                                      @Valid @RequestBody CrearTurnosRequest req) {
        return agenda.crearTurnos(actual, req);
    }

    @PatchMapping("/turnos/{id}/bloqueo")
    public TurnoDto bloqueo(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id,
                            @Valid @RequestBody BloqueoRequest req) {
        return agenda.cambiarBloqueo(actual, id, req);
    }

    @PatchMapping("/citas/{id}/cancelar")
    public CitaDto cancelar(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id) {
        return citas.cancelarComoMedico(actual, id);
    }

    @PatchMapping("/citas/{id}/atencion")
    public CitaDto atencion(@AuthenticationPrincipal UsuarioAutenticado actual, @PathVariable Long id,
                            @Valid @RequestBody EstadoCitaRequest req) {
        return citas.marcarAtencion(actual, id, req);
    }
}
