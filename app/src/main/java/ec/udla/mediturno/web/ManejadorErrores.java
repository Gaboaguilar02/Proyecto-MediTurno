package ec.udla.mediturno.web;

import ec.udla.mediturno.config.Instancia;
import ec.udla.mediturno.servicio.ApiException;
import ec.udla.mediturno.servicio.AuditoriaService;
import ec.udla.mediturno.servicio.CitaService;
import ec.udla.mediturno.web.dto.Dtos.ErrorDto;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.jdbc.CannotGetJdbcConnectionException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.servlet.resource.NoResourceFoundException;

import java.util.stream.Collectors;

/** Traduce excepciones a respuestas JSON claras para el paciente. */
@RestControllerAdvice
public class ManejadorErrores {

    private static final Logger log = LoggerFactory.getLogger(ManejadorErrores.class);
    private final Instancia instancia;
    private final AuditoriaService auditoria;

    public ManejadorErrores(Instancia instancia, AuditoriaService auditoria) {
        this.instancia = instancia;
        this.auditoria = auditoria;
    }

    /** Las transacciones ya se revirtieron aquí: la auditoría se guarda aparte. */
    @ExceptionHandler(ApiException.class)
    public ResponseEntity<ErrorDto> negocio(ApiException e) {
        if (e.getStatus() == HttpStatus.FORBIDDEN) {
            auditoria.registrar("ACCESO_DENEGADO", e.getMessage());
        } else if ("TURNO_OCUPADO".equals(e.getCodigo())) {
            auditoria.registrar("RESERVA_RECHAZADA", "turno ocupado (verificación previa)");
        }
        return respuesta(e.getStatus(), e.getCodigo(), e.getMessage());
    }

    /**
     * Violación de restricción en PostgreSQL. Aquí termina la "carrera" entre
     * dos pacientes que reservaron el mismo turno: la transacción perdedora ya
     * fue revertida por completo (no quedan registros parciales).
     */
    @ExceptionHandler(DataIntegrityViolationException.class)
    public ResponseEntity<ErrorDto> integridad(DataIntegrityViolationException e) {
        String detalle = String.valueOf(e.getMostSpecificCause().getMessage());
        if (detalle.contains("citas_turno_unico_confirmado") || detalle.contains("citas_sin_superposicion_medico")) {
            log.info("Reserva rechazada por la BD (turno ocupado) en {}", instancia.id());
            auditoria.registrar("RESERVA_RECHAZADA", "turno ocupado (restricción de PostgreSQL)");
            ApiException ocupado = CitaService.turnoOcupado();
            return respuesta(ocupado.getStatus(), ocupado.getCodigo(), ocupado.getMessage());
        }
        if (detalle.contains("citas_sin_superposicion_paciente")) {
            return respuesta(HttpStatus.CONFLICT, "PACIENTE_OCUPADO", "Ya tiene otra cita confirmada en ese horario.");
        }
        if (detalle.contains("turnos_sin_superposicion")) {
            return respuesta(HttpStatus.CONFLICT, "TURNOS_SUPERPUESTOS",
                    "Los turnos se superponen con otros ya publicados en su agenda.");
        }
        if (detalle.contains("usuarios_email_unico")) {
            return respuesta(HttpStatus.CONFLICT, "EMAIL_REGISTRADO", "Ya existe una cuenta con ese correo.");
        }
        log.warn("Violación de integridad no mapeada: {}", detalle);
        return respuesta(HttpStatus.CONFLICT, "CONFLICTO", "La operación entra en conflicto con datos existentes.");
    }

    /** PostgreSQL caído o inalcanzable: se informa al paciente que la reserva no se completó. */
    @ExceptionHandler({CannotCreateTransactionException.class, CannotGetJdbcConnectionException.class,
            DataAccessResourceFailureException.class})
    public ResponseEntity<ErrorDto> baseDatosCaida(Exception e) {
        log.error("Base de datos no disponible: {}", e.getMessage());
        return respuesta(HttpStatus.SERVICE_UNAVAILABLE, "BD_NO_DISPONIBLE",
                "No se pudo completar la operación porque la base de datos no está disponible. Intente nuevamente.");
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    public ResponseEntity<ErrorDto> validacion(MethodArgumentNotValidException e) {
        String msg = e.getBindingResult().getFieldErrors().stream()
                .map(f -> f.getField() + ": " + f.getDefaultMessage())
                .collect(Collectors.joining("; "));
        return respuesta(HttpStatus.BAD_REQUEST, "DATOS_INVALIDOS", msg);
    }

    @ExceptionHandler({HttpMessageNotReadableException.class, MethodArgumentTypeMismatchException.class})
    public ResponseEntity<ErrorDto> malFormado(Exception e) {
        return respuesta(HttpStatus.BAD_REQUEST, "SOLICITUD_INVALIDA", "La solicitud no tiene el formato esperado.");
    }

    @ExceptionHandler(NoResourceFoundException.class)
    public ResponseEntity<ErrorDto> noEncontrado(NoResourceFoundException e) {
        return respuesta(HttpStatus.NOT_FOUND, "NO_ENCONTRADO", "Recurso no encontrado.");
    }

    @ExceptionHandler(Exception.class)
    public ResponseEntity<ErrorDto> inesperado(Exception e) {
        if (e instanceof ErrorResponse er) {      // 405, 415, etc. generados por Spring MVC
            HttpStatus st = HttpStatus.valueOf(er.getStatusCode().value());
            return respuesta(st, "SOLICITUD_INVALIDA", st.getReasonPhrase());
        }
        log.error("Error inesperado", e);
        return respuesta(HttpStatus.INTERNAL_SERVER_ERROR, "ERROR_INTERNO", "Ocurrió un error inesperado.");
    }

    private ResponseEntity<ErrorDto> respuesta(HttpStatus status, String codigo, String mensaje) {
        return ResponseEntity.status(status).body(new ErrorDto(codigo, mensaje, instancia.id()));
    }
}
