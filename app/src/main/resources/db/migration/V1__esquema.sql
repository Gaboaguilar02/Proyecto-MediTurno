-- =====================================================================
-- MediTurno - Esquema de base de datos (PostgreSQL 16)
-- El control de concurrencia se resuelve AQUÍ, en un solo lugar
-- compartido por todas las instancias de la aplicación.
-- =====================================================================

-- Necesaria para combinar "=" (médico) y "&&" (rango de tiempo) en una
-- restricción de exclusión GiST.
CREATE EXTENSION IF NOT EXISTS btree_gist;

-- ---------------------------------------------------------------------
-- Usuarios (pacientes y médicos). La contraseña se guarda con BCrypt.
-- ---------------------------------------------------------------------
CREATE TABLE usuarios (
    id                BIGSERIAL PRIMARY KEY,
    nombre            VARCHAR(120) NOT NULL,
    email             VARCHAR(160) NOT NULL,
    telefono          VARCHAR(20),
    password_hash     VARCHAR(100) NOT NULL,
    rol               VARCHAR(20)  NOT NULL,
    intentos_fallidos INTEGER      NOT NULL DEFAULT 0,
    bloqueado_hasta   TIMESTAMP,
    creado_en         TIMESTAMP    NOT NULL DEFAULT LOCALTIMESTAMP,
    CONSTRAINT usuarios_rol_valido CHECK (rol IN ('PACIENTE', 'MEDICO')),
    CONSTRAINT usuarios_email_unico UNIQUE (email)
);

-- ---------------------------------------------------------------------
-- Médicos (perfil profesional asociado a un usuario con rol MEDICO)
-- ---------------------------------------------------------------------
CREATE TABLE medicos (
    id           BIGSERIAL PRIMARY KEY,
    usuario_id   BIGINT      NOT NULL UNIQUE REFERENCES usuarios (id),
    especialidad VARCHAR(80) NOT NULL,
    consultorio  VARCHAR(40)
);

-- ---------------------------------------------------------------------
-- Turnos publicados en la agenda de cada médico.
-- Un médico no puede publicar dos turnos que se superpongan.
-- ---------------------------------------------------------------------
CREATE TABLE turnos (
    id        BIGSERIAL PRIMARY KEY,
    medico_id BIGINT    NOT NULL REFERENCES medicos (id),
    inicio    TIMESTAMP NOT NULL,
    fin       TIMESTAMP NOT NULL,
    CONSTRAINT turnos_intervalo_valido CHECK (fin > inicio),
    CONSTRAINT turnos_sin_superposicion
        EXCLUDE USING gist (medico_id WITH =, tsrange(inicio, fin, '[)') WITH &&)
);
CREATE INDEX idx_turnos_medico_inicio ON turnos (medico_id, inicio);

-- ---------------------------------------------------------------------
-- Citas. Solo las CONFIRMADAS ocupan el horario: al cancelar, el
-- horario queda libre de inmediato para otra reserva.
-- ---------------------------------------------------------------------
CREATE TABLE citas (
    id           BIGSERIAL PRIMARY KEY,
    turno_id     BIGINT      NOT NULL REFERENCES turnos (id),
    medico_id    BIGINT      NOT NULL REFERENCES medicos (id),
    paciente_id  BIGINT      NOT NULL REFERENCES usuarios (id),
    inicio       TIMESTAMP   NOT NULL,
    fin          TIMESTAMP   NOT NULL,
    estado       VARCHAR(20) NOT NULL DEFAULT 'CONFIRMADA',
    motivo       VARCHAR(255),
    instancia    VARCHAR(40),          -- instancia de Spring Boot que registró la cita
    creada_en    TIMESTAMP   NOT NULL DEFAULT clock_timestamp()::timestamp,
    cancelada_en TIMESTAMP,
    CONSTRAINT citas_estado_valido CHECK (estado IN ('CONFIRMADA', 'CANCELADA')),
    CONSTRAINT citas_intervalo_valido CHECK (fin > inicio),

    -- (1) 0 % de superposición: un médico no puede tener dos citas
    --     confirmadas cuyos intervalos se crucen, aunque las solicitudes
    --     lleguen al mismo tiempo desde instancias distintas.
    CONSTRAINT citas_sin_superposicion_medico
        EXCLUDE USING gist (medico_id WITH =, tsrange(inicio, fin, '[)') WITH &&)
        WHERE (estado = 'CONFIRMADA'),

    -- (2) Un paciente no puede tener dos citas a la misma hora.
    CONSTRAINT citas_sin_superposicion_paciente
        EXCLUDE USING gist (paciente_id WITH =, tsrange(inicio, fin, '[)') WITH &&)
        WHERE (estado = 'CONFIRMADA')
);

-- (3) 0 % de duplicación: un turno solo puede tener UNA cita confirmada.
CREATE UNIQUE INDEX citas_turno_unico_confirmado ON citas (turno_id) WHERE estado = 'CONFIRMADA';
CREATE INDEX idx_citas_paciente ON citas (paciente_id);
CREATE INDEX idx_citas_medico_inicio ON citas (medico_id, inicio);
