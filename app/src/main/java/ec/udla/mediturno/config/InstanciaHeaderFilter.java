package ec.udla.mediturno.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

import java.io.IOException;

/** Agrega el encabezado X-Instance a TODAS las respuestas (incluidos 401/403). */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class InstanciaHeaderFilter extends OncePerRequestFilter {

    private final Instancia instancia;
    private final InstanciaLatido latido;

    public InstanciaHeaderFilter(Instancia instancia, InstanciaLatido latido) {
        this.instancia = instancia;
        this.latido = latido;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res, FilterChain chain)
            throws ServletException, IOException {
        res.setHeader("X-Instance", instancia.id());
        if (req.getRequestURI().startsWith("/api/")) {
            latido.contarSolicitud();
        }
        chain.doFilter(req, res);
    }
}
