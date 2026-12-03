-- =====================================================================
-- MediTurno - Datos de demostración
-- Contraseña de TODOS los usuarios de prueba: MediTurno2026!
-- (hash BCrypt, costo 10; nunca se guarda la contraseña en texto plano)
-- =====================================================================

-- Médicos ---------------------------------------------------------------
INSERT INTO usuarios (nombre, email, telefono, password_hash, rol) VALUES
 ('Dra. Ana Morales',     'ana.morales@mediturno.test',     '0991111111', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'MEDICO'),
 ('Dr. Carlos Vega',      'carlos.vega@mediturno.test',     '0992222222', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'MEDICO'),
 ('Dra. Lucía Paredes',   'lucia.paredes@mediturno.test',   '0993333333', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'MEDICO'),
 ('Dr. Andrés Salazar',   'andres.salazar@mediturno.test',  '0994444444', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'MEDICO');

INSERT INTO medicos (usuario_id, especialidad, consultorio)
SELECT u.id, d.especialidad, d.consultorio
FROM usuarios u
JOIN (VALUES
  ('ana.morales@mediturno.test',    'Medicina general', 'C-101'),
  ('carlos.vega@mediturno.test',    'Pediatría',        'C-102'),
  ('lucia.paredes@mediturno.test',  'Dermatología',     'C-201'),
  ('andres.salazar@mediturno.test', 'Cardiología',      'C-202')
) AS d(email, especialidad, consultorio) ON d.email = u.email;

-- Pacientes de demostración --------------------------------------------
INSERT INTO usuarios (nombre, email, telefono, password_hash, rol) VALUES
 ('Juan Pérez',  'juan.perez@mediturno.test',  '0981234567', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'PACIENTE'),
 ('María López', 'maria.lopez@mediturno.test', '0987654321', '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS', 'PACIENTE');

-- 150 pacientes sintéticos para las pruebas de carga (paciente1 ... paciente150)
INSERT INTO usuarios (nombre, email, password_hash, rol)
SELECT 'Paciente de prueba ' || g,
       'paciente' || g || '@mediturno.test',
       '$2a$10$iQuje0ckMJ/CCVx7EWPW2ettqcnEpx3X216bEtfK.UD6o9YvSBEkS',
       'PACIENTE'
FROM generate_series(1, 150) AS g;

-- Agenda: próximos 21 días, lunes a viernes, 08:00-12:00 y 14:00-18:00,
-- turnos de 30 minutos para cada médico.
INSERT INTO turnos (medico_id, inicio, fin)
SELECT m.id, d + h, d + h + INTERVAL '30 minutes'
FROM medicos m
CROSS JOIN generate_series(CURRENT_DATE + 1, CURRENT_DATE + 21, INTERVAL '1 day') AS d
CROSS JOIN (
    SELECT make_interval(mins => x) AS h
    FROM generate_series(8 * 60, 11 * 60 + 30, 30) AS x
    UNION ALL
    SELECT make_interval(mins => x)
    FROM generate_series(14 * 60, 17 * 60 + 30, 30) AS x
) AS horas
WHERE EXTRACT(ISODOW FROM d) < 6;
