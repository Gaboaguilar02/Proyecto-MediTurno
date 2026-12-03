package ec.udla.mediturno.web;

import ec.udla.mediturno.config.Instancia;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.ModelAttribute;

/** Vistas Thymeleaf (Spring MVC). Los datos se cargan desde la API con el token JWT. */
@Controller
public class PaginaController {

    private final Instancia instancia;

    public PaginaController(Instancia instancia) {
        this.instancia = instancia;
    }

    @ModelAttribute("instancia")
    public String instancia() {
        return instancia.id();
    }

    @GetMapping("/")
    public String inicio() { return "redirect:/login"; }

    @GetMapping("/login")
    public String login() { return "login"; }

    @GetMapping("/registro")
    public String registro() { return "registro"; }

    @GetMapping("/paciente")
    public String paciente() { return "paciente"; }

    @GetMapping("/medico")
    public String medico() { return "medico"; }

    @GetMapping("/admin")
    public String admin() { return "admin"; }
}
