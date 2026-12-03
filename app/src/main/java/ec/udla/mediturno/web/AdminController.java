package ec.udla.mediturno.web;

import ec.udla.mediturno.servicio.AdminService;
import ec.udla.mediturno.web.dto.Dtos.*;
import jakarta.validation.Valid;
import org.springframework.format.annotation.DateTimeFormat;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

import java.time.LocalDate;
import java.util.List;
import java.util.Map;

/** Panel del administrador del consultorio (rol ADMIN). */
@RestController
@RequestMapping("/api/admin")
public class AdminController {

    private final AdminService admin;

    public AdminController(AdminService admin) {
        this.admin = admin;
    }

    @GetMapping("/instancias")
    public List<InstanciaDto> instancias() {
        return admin.instancias();
    }

    @GetMapping("/resumen")
    public Map<String, Object> resumen() {
        return admin.resumen();
    }

    @GetMapping("/auditoria")
    public List<AuditoriaDto> auditoria(@RequestParam(required = false) String accion,
                                        @RequestParam(defaultValue = "40") int limite) {
        return admin.auditoria(accion, limite);
    }

    @GetMapping("/cuentas")
    public List<UsuarioBloqueadoDto> cuentas() {
        return admin.cuentasConIntentos();
    }

    @PostMapping("/cuentas/{id}/desbloquear")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void desbloquear(@PathVariable Long id) {
        admin.desbloquear(id);
    }

    @PostMapping("/medicos")
    @ResponseStatus(HttpStatus.CREATED)
    public MedicoDto crearMedico(@Valid @RequestBody CrearMedicoRequest req) {
        return admin.crearMedico(req);
    }

    @GetMapping("/citas")
    public List<CitaDto> citas(@RequestParam @DateTimeFormat(iso = DateTimeFormat.ISO.DATE) LocalDate fecha) {
        return admin.citasDelDia(fecha);
    }
}
