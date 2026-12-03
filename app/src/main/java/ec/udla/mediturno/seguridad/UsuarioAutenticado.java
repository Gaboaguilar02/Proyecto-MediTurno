package ec.udla.mediturno.seguridad;

import ec.udla.mediturno.dominio.Rol;

/** Identidad extraída del JWT. No requiere consultar sesión ni base de datos. */
public record UsuarioAutenticado(Long id, String email, String nombre, Rol rol) { }
