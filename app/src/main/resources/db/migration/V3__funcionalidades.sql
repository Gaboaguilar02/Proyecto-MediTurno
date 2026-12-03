-- =====================================================================
-- MediTurno - V3: administración, monitor de instancias, bitácora de
-- seguridad, lista de espera, notificaciones y estados de atención.
-- =====================================================================

-- Rol de administrador del consultorio -----------------------------------
ALTER TABLE usuarios DROP CONSTRAINT usuarios_rol_valido;
ALTER TABLE usuarios ADD CONSTRAINT usuarios_rol_valido CHECK (rol IN ('PACIENTE', 'MEDICO', 'ADMIN'));

-- Estados de la cita: una cita ATENDIDA o NO_ASISTIO sigue ocupando su
-- horario; solo la CANCELADA lo libera. Se recrean las restricciones con
-- el mismo nombre, ahora sobre "toda cita no cancelada".
ALTER TABLE citas DROP CONSTRAINT citas_estado_valido;
ALTER TABLE citas ADD CONSTRAINT citas_estado_valido
    CHECK (estado IN ('CONFIRMADA', 'CANCELADA', 'ATENDIDA', 'NO_ASISTIO'));

ALTER TABLE citas DROP CONSTRAINT citas_sin_superposicion_medico;
ALTER TABLE citas ADD CONSTRAINT citas_sin_superposicion_medico
    EXCLUDE USING gist (medico_id WITH =, tsrange(inicio, fin, '[)') WITH &&)
    WHERE (estado <> 'CANCELADA');

ALTER TABLE citas DROP CONSTRAINT citas_sin_superposicion_paciente;
ALTER TABLE citas ADD CONSTRAINT citas_sin_superposicion_paciente
    EXCLUDE USING gist (paciente_id WITH =, tsrange(inicio, fin, '[)') WITH &&)
    WHERE (estado <> 'CANCELADA');

DROP INDEX citas_turno_unico_confirmado;
CREATE UNIQUE INDEX citas_turno_unico_confirmado ON citas (turno_id) WHERE estado <> 'CANCELADA';

-- Trazabilidad de la reprogramación (cita anterior -> cita nueva)
ALTER TABLE citas ADD COLUMN reprogramada_desde BIGINT REFERENCES citas (id);

-- El médico puede bloquear un turno libre (p. ej. una emergencia)
ALTER TABLE turnos ADD COLUMN bloqueado BOOLEAN NOT NULL DEFAULT FALSE;

-- Monitor de instancias: cada réplica publica un latido cada 2 s --------
CREATE TABLE instancias (
    id            VARCHAR(40) PRIMARY KEY,
    iniciada_en   TIMESTAMP NOT NULL,
    ultimo_latido TIMESTAMP NOT NULL,
    solicitudes   BIGINT    NOT NULL DEFAULT 0,
    host          VARCHAR(120)
);

-- Bitácora de seguridad y operación ------------------------------------
CREATE TABLE auditoria (
    id         BIGSERIAL PRIMARY KEY,
    fecha      TIMESTAMP    NOT NULL DEFAULT clock_timestamp()::timestamp,
    usuario_id BIGINT,
    email      VARCHAR(160),
    accion     VARCHAR(40)  NOT NULL,
    detalle    VARCHAR(400),
    instancia  VARCHAR(40),
    ip         VARCHAR(64)
);
CREATE INDEX idx_auditoria_fecha ON auditoria (fecha DESC);
CREATE INDEX idx_auditoria_accion ON auditoria (accion);

-- Lista de espera: "avísenme si se libera un turno de este médico ese día"
CREATE TABLE lista_espera (
    id          BIGSERIAL PRIMARY KEY,
    paciente_id BIGINT    NOT NULL REFERENCES usuarios (id),
    medico_id   BIGINT    NOT NULL REFERENCES medicos (id),
    fecha       DATE      NOT NULL,
    creada_en   TIMESTAMP NOT NULL DEFAULT LOCALTIMESTAMP,
    CONSTRAINT lista_espera_unica UNIQUE (paciente_id, medico_id, fecha)
);
CREATE INDEX idx_lista_espera_medico_fecha ON lista_espera (medico_id, fecha);

-- Notificaciones dentro de la aplicación --------------------------------
CREATE TABLE notificaciones (
    id         BIGSERIAL PRIMARY KEY,
    usuario_id BIGINT       NOT NULL REFERENCES usuarios (id),
    mensaje    VARCHAR(300) NOT NULL,
    turno_id   BIGINT REFERENCES turnos (id),
    leida      BOOLEAN      NOT NULL DEFAULT FALSE,
    creada_en  TIMESTAMP    NOT NULL DEFAULT clock_timestamp()::timestamp
);
CREATE INDEX idx_notificaciones_usuario ON notificaciones (usuario_id, leida);

-- Administrador de demostración (contraseña: MediTurno2026!) -----------
INSERT INTO usuarios (nombre, email, telefono, password_hash, rol) VALUES
 ('Administración Consultorio', 'admin@mediturno.test', '022222222',
  '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'ADMIN');

-- Historial de demostración: citas de ayer (ya atendidas) y de hoy temprano
-- (para que el médico pueda registrar la atención durante la demo).
INSERT INTO turnos (medico_id, inicio, fin)
SELECT m.id, x.inicio, x.inicio + INTERVAL '30 minutes'
FROM medicos m
JOIN usuarios u ON u.id = m.usuario_id
JOIN (VALUES
  ('ana.morales@mediturno.test', CURRENT_DATE - 1 + TIME '10:00'),
  ('carlos.vega@mediturno.test', CURRENT_DATE - 1 + TIME '11:00'),
  ('ana.morales@mediturno.test', CURRENT_DATE + TIME '07:00'),
  ('ana.morales@mediturno.test', CURRENT_DATE + TIME '07:30')
) AS x(email, inicio) ON x.email = u.email;

INSERT INTO citas (turno_id, medico_id, paciente_id, inicio, fin, estado, motivo, instancia)
SELECT t.id, t.medico_id, p.id, t.inicio, t.fin, x.estado, x.motivo, 'datos-demo'
FROM (VALUES
  ('ana.morales@mediturno.test', CURRENT_DATE - 1 + TIME '10:00', 'juan.perez@mediturno.test',  'ATENDIDA',   'Control general'),
  ('carlos.vega@mediturno.test', CURRENT_DATE - 1 + TIME '11:00', 'maria.lopez@mediturno.test', 'NO_ASISTIO', 'Vacunación'),
  ('ana.morales@mediturno.test', CURRENT_DATE + TIME '07:00',     'juan.perez@mediturno.test',  'CONFIRMADA', 'Dolor de cabeza'),
  ('ana.morales@mediturno.test', CURRENT_DATE + TIME '07:30',     'maria.lopez@mediturno.test', 'CONFIRMADA', 'Chequeo anual')
) AS x(medico_email, inicio, paciente_email, estado, motivo)
JOIN usuarios um ON um.email = x.medico_email
JOIN medicos m ON m.usuario_id = um.id
JOIN turnos t ON t.medico_id = m.id AND t.inicio = x.inicio
JOIN usuarios p ON p.email = x.paciente_email;
