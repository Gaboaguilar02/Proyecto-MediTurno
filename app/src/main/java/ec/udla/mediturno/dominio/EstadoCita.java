package ec.udla.mediturno.dominio;

/** Solo CANCELADA libera el horario; las demás lo siguen ocupando. */
public enum EstadoCita { CONFIRMADA, CANCELADA, ATENDIDA, NO_ASISTIO }
