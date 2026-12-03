# MediTurno: prototipo funcional

**Sistema distribuido de gestión de citas médicas.** Proyecto integrador de Sistemas Distribuidos, UDLA.
Integrantes: Gabriel Aguilar, Juan Choca, Gabriel González, Estefano López y Ferdinand Toapanta.

Este repositorio contiene el prototipo de la **alternativa C** del documento de diseño: una aplicación monolítica replicada con balanceo de carga. Todo se despliega en la infraestructura local (on-premise), sin servicios en la nube.

```
                       ┌──────────────────────────────────────────────┐
  Navegador / JMeter   │              Red interna Docker              │
  ───── HTTPS ───────► │  Nginx ──► app1 (Spring Boot) ─┐             │
   :8443 (TLS 1.2/1.3) │ (balanceo, ├► app2 (Spring Boot) ─┼──► PostgreSQL│
                       │ rate limit)└► app3 (Spring Boot) ─┘   (único) │
                       └──────────────────────────────────────────────┘
```

| Componente | Tecnología | Función |
|---|---|---|
| Balanceador | Nginx 1.28 | Punto de entrada único, HTTPS, round-robin, conmutación ante fallos y límite de peticiones |
| Aplicación (×3) | Java 21, Spring Boot 3.3, Spring MVC, Spring Security, Spring Data JPA | Módulos de pacientes, médicos, horarios y citas |
| Frontend | Thymeleaf + TypeScript | Vistas para el paciente y el médico |
| Base de datos | PostgreSQL 16 + Flyway | Datos y **control de concurrencia** (transacciones ACID y restricciones) |
| Contenedores | Docker / Docker Compose | Despliegue local reproducible |
| Pruebas | Script de Python (incluido) + Apache JMeter | Validación de la sección 7 del documento de diseño |

---

## 1. Guía de habilitación del ambiente (paso a paso)

### Paso 1. Requisitos

| Requisito | Versión | Cómo verificarlo |
|---|---|---|
| Docker Desktop (Windows/Mac) o Docker Engine (Linux) | 24 o superior, con Compose v2 | `docker --version` y `docker compose version` |
| RAM libre | ≥ 4 GB | |
| Puertos libres | 8080 y 8443 | |
| Internet (solo la primera vez) | | Para descargar las imágenes y las dependencias de Maven |

> No se necesita instalar Java, Maven, Node ni PostgreSQL: todo se compila y ejecuta dentro de contenedores.

**Windows:** instale Docker Desktop desde <https://www.docker.com/products/docker-desktop/>. Active la opción *Use WSL 2 based engine*, reinicie el equipo y abra Docker Desktop hasta que diga **Engine running**.

### Paso 2. Obtener el proyecto

Descomprima `mediturno.zip` (o clone el repositorio) y abra una terminal en la carpeta `mediturno`:

```powershell
cd C:\ruta\a\mediturno
```

### Paso 3. (Opcional) Revisar la configuración

`config/app.env` contiene las variables comunes de las tres instancias: la conexión a PostgreSQL y el secreto `JWT_SECRET`. **Las tres réplicas usan el mismo secreto**, por eso un token emitido por `app1` es válido en `app2` y `app3`.

### Paso 4. Construir y levantar el sistema

```powershell
# Windows (PowerShell)
.\scripts\iniciar.ps1
```
```bash
# Linux / macOS
./scripts/iniciar.sh
```

Ambos scripts ejecutan `docker compose up -d --build`. La **primera vez tarda entre 3 y 6 minutos**, porque descarga las imágenes y compila con Maven. Las siguientes veces tarda unos segundos.

Qué ocurre al levantar el sistema:
1. `postgres` arranca y pasa su *healthcheck*.
2. `app1`, `app2` y `app3` arrancan. La primera en conectarse ejecuta las migraciones de Flyway, que crean el esquema, las restricciones y los datos de demostración. Flyway usa un bloqueo, así que las otras dos instancias esperan y no duplican nada.
3. `nginx` publica `https://localhost:8443` y reparte las solicitudes entre las tres instancias.

Si PowerShell bloquea el script, ejecute una sola vez `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`.

### Paso 5. Verificar que todo está arriba

```powershell
docker compose ps                      # 5 contenedores "running" / "healthy"
curl.exe -k https://localhost:8443/api/info   # repetir: la "instancia" cambia (app1, app2, app3)
```

### Paso 6. Usar la aplicación

Abra **https://localhost:8443**. El navegador avisará que el certificado es autofirmado: elija *Avanzado → Continuar*.

| Rol | Correo | Contraseña |
|---|---|---|
| Paciente | `juan.perez@mediturno.test` | `MediTurno2026!` |
| Paciente | `maria.lopez@mediturno.test` | `MediTurno2026!` |
| Médico | `ana.morales@mediturno.test` | `MediTurno2026!` |
| Médico | `carlos.vega@mediturno.test` | `MediTurno2026!` |
| Administración | `admin@mediturno.test` | `MediTurno2026!` |
| Pacientes de carga | `paciente1` … `paciente150` `@mediturno.test` | `MediTurno2026!` |

En la pantalla de inicio de sesión, un clic en una cuenta de demostración llena el correo.

### Funcionalidades por rol

| Rol | Puede |
|---|---|
| **Paciente** | Registrarse; ver médicos y turnos libres (la agenda se actualiza sola cada 5 s); reservar; **reprogramar** (operación atómica); cancelar; unirse a la **lista de espera** de un médico para un día y recibir **avisos** cuando alguien cancela |
| **Médico** | Ver su agenda por día; publicar turnos (rechazados si se cruzan); **bloquear o desbloquear** turnos libres; cancelar citas; registrar **atendida / no asistió** cuando llega la hora |
| **Administración** | **Monitor del sistema distribuido**: estado de app1, app2 y app3 por latidos, solicitudes de cada una y balanceo observado; indicadores; **verificación de integridad en vivo** (duplicados y superposiciones = 0); **bitácora de seguridad**; restablecer cuentas bloqueadas; registrar médicos; ver las citas del día |

El pie de cada página indica **qué instancia generó la página** y **cuál respondió la última llamada a la API**. Así se ve el balanceo en vivo.

### Paso 7. Ejecutar la validación

```powershell
.\scripts\validar.ps1                 # todos los escenarios (~3 minutos)
.\scripts\validar.ps1 concurrencia    # solo la reserva simultánea (100 pacientes)
```

El validador corre dentro de un contenedor de Python (no hace falta instalar nada). Escribe el informe en `validacion/resultados/resultados-<fecha>.md`, junto con un `.json` de métricas.

### Paso 8. Apagar, reiniciar y respaldar

```powershell
docker compose stop                  # detener sin borrar datos
docker compose up -d                 # volver a encender
.\scripts\reiniciar-datos.ps1        # borrar la BD y empezar con los datos de demostración
.\scripts\respaldo.ps1               # respaldo pg_dump en .\respaldos\
docker compose down -v               # eliminar todo (contenedores y datos)
```

---

## 2. Cómo resuelve MediTurno el problema de las citas duplicadas

1. El paciente elige un turno. Nginx envía la solicitud a una de las tres instancias.
2. Esa instancia abre una **transacción ACID** y comprueba que el médico tenga libre el intervalo (verificación amigable).
3. Hace el `INSERT` de la cita. **PostgreSQL** garantiza la regla con tres restricciones, aunque dos solicitudes lleguen a instancias distintas en el mismo milisegundo:
   - `citas_turno_unico_confirmado`: índice único parcial. Un turno admite **una sola** cita confirmada.
   - `citas_sin_superposicion_medico`: `EXCLUDE USING gist`. Un médico no puede tener dos citas confirmadas cuyos intervalos se crucen.
   - `citas_sin_superposicion_paciente`: un paciente no puede tener dos citas a la misma hora.
4. La transacción que pierde la carrera se **revierte completa** y el paciente recibe un `409 TURNO_OCUPADO` con un mensaje claro.
5. Al cancelar, la cita pasa a `CANCELADA` y deja de ocupar el horario. Las restricciones son parciales (`WHERE estado='CONFIRMADA'`), así que el turno queda libre **al instante**.

> ¿Por qué no basta con la verificación del paso 2? Porque es del tipo *verificar y luego actuar*: dos instancias pueden ver el turno libre al mismo tiempo. Solo la restricción de la base de datos es atómica.

## 3. Estrategia de seguridad (requisito obligatorio)

| Capa | Mecanismo | Dónde está |
|---|---|---|
| Autenticación | **JWT** firmado con HMAC-SHA256, vigencia de 2 h y sin estado en el servidor, de modo que cualquier instancia lo valida | `seguridad/JwtService.java` |
| Autorización | **RBAC**: `PACIENTE` (reservar, ver y cancelar **sus** citas), `MEDICO` (agenda, publicar turnos, cancelar citas **de su agenda**) y `ADMIN` (monitor, bitácora, gestión) | `seguridad/SecurityConfig.java`, `servicio/CitaService.java` |
| Contraseñas | **BCrypt** (costo 10, con sal). Política mínima: 8 caracteres con letras y números | `SecurityConfig`, `Dtos.RegistroRequest` |
| Fuerza bruta | **Bloqueo de 5 min tras 5 intentos fallidos**. El contador vive en PostgreSQL y se comparte entre instancias | `servicio/AuthService.java` |
| Enumeración de usuarios | Mensaje genérico y tiempo de respuesta constante (BCrypt ficticio) | `AuthService` |
| Cifrado en tránsito | **HTTPS (TLS 1.2/1.3)** en Nginx; HTTP redirige a HTTPS y se envía HSTS | `nginx/nginx.conf` |
| Abuso / DoS | `limit_req` de Nginx (429 al exceder el límite) | `nginx/nginx.conf` |
| Encabezados | CSP, X-Frame-Options DENY, nosniff, Referrer-Policy | Spring Security + Nginx |
| Superficie de ataque | PostgreSQL y las instancias **no exponen puertos**; `/actuator` está bloqueado en Nginx; los contenedores de la app corren **sin root** | `docker-compose.yml`, `app/Dockerfile` |
| Inyección SQL | Consultas parametrizadas (JPA y JdbcTemplate) y validación de entrada | Repositorios |
| Trazabilidad | **Bitácora de seguridad** en PostgreSQL: logins, fallidos, bloqueos, tokens inválidos, accesos denegados, reservas y cancelaciones, con la instancia y la IP | `servicio/AuditoriaService.java` |

> El certificado TLS y los secretos de `config/app.env` son **de demostración**. En producción se usaría un certificado emitido por una CA interna y secretos fuera del repositorio.

## 4. Escenarios de validación (sección 7 del diseño)

| Escenario del diseño | Qué hace el validador | Criterio |
|---|---|---|
| Reserva simultánea | 100 pacientes reservan el mismo turno a la vez (barrera de hilos) y se cuenta lo que quedó en la BD | 1 confirmación, 99 avisos, 1 fila en la BD, PCD = 0 % |
| Reprogramación | Mover una cita a un turno ocupado y luego a uno libre; bloqueo de turnos por el médico | La cita original no se pierde (atomicidad) |
| Superposición | Turnos superpuestos del médico, `INSERT` directo en la BD y un paciente con dos citas a la misma hora | 0 % de citas superpuestas |
| Alta demanda | 50 pacientes consultan y reservan horarios distintos al mismo tiempo | < 2 s de respuesta, 100 % de consistencia |
| Cancelación | Cancela, mide cuánto tarda el horario en aparecer libre y si llega el aviso a la lista de espera | < 5 s |
| Fallo de una instancia | Detiene `app2` con tráfico en curso y la vuelve a arrancar; consulta el monitor del administrador | Disponibilidad ≥ 99,5 %, el monitor la detecta, se mide el MTTR |
| Fallo de la BD | Detiene PostgreSQL durante una reserva | Aviso 503 y 0 registros parciales |
| Balanceo de carga | 90 solicitudes; muestra qué instancia atendió cada una | Las 3 instancias participan |
| Seguridad | 16 pruebas: HTTPS, JWT adulterado, RBAC, BCrypt, bloqueo, bitácora, etc. | Todas rechazadas o protegidas |
| Recursos | `docker stats` de cada contenedor | Dentro de la capacidad local |

Prueba equivalente con **JMeter** (opcional), con el `TURNO_ID` de un turno libre:

```powershell
jmeter -n -t validacion\jmeter\reserva_simultanea.jmx -JTURNO_ID=25 -l resultados.jtl -e -o reporte_jmeter
```

Para ver en qué instancia cayó cada solicitud: `docker logs mediturno-nginx --tail 30`.

## 5. API REST

| Método | Ruta | Rol | Descripción |
|---|---|---|---|
| POST | `/api/auth/registro` | público | Registra un paciente y devuelve un JWT |
| POST | `/api/auth/login` | público | Inicia sesión y devuelve un JWT |
| GET | `/api/info` | público | Instancia que atendió (demostración del balanceo) |
| GET | `/api/medicos` | autenticado | Médicos con el número de turnos libres |
| GET | `/api/medicos/{id}/turnos-disponibles?fecha=` | autenticado | Turnos libres |
| POST | `/api/citas` `{turnoId, motivo}` | PACIENTE | Reservar (201) / turno ocupado (409) |
| GET | `/api/citas/mias` | PACIENTE | Mis citas |
| PATCH | `/api/citas/{id}/cancelar` | PACIENTE (dueño) | Cancelar |
| PATCH | `/api/citas/{id}/reprogramar` `{turnoId}` | PACIENTE (dueño) | Reprogramar (atómico) |
| POST / GET / DELETE | `/api/lista-espera`, `/api/lista-espera/mias`, `/api/lista-espera/{id}` | PACIENTE | Lista de espera |
| GET / PATCH | `/api/notificaciones`, `/api/notificaciones/leidas` | autenticado | Avisos |
| GET | `/api/medico/agenda?fecha=` | MEDICO | Agenda del día |
| POST | `/api/medico/turnos` | MEDICO | Publicar turnos |
| PATCH | `/api/medico/turnos/{id}/bloqueo` `{bloqueado}` | MEDICO (su agenda) | Bloquear / desbloquear |
| PATCH | `/api/medico/citas/{id}/cancelar` | MEDICO (su agenda) | Cancelar una cita |
| PATCH | `/api/medico/citas/{id}/atencion` `{estado}` | MEDICO (su agenda) | ATENDIDA / NO_ASISTIO |
| GET | `/api/admin/instancias`, `/api/admin/resumen` | ADMIN | Monitor e indicadores |
| GET | `/api/admin/auditoria?accion=&limite=` | ADMIN | Bitácora |
| GET / POST | `/api/admin/cuentas`, `/api/admin/cuentas/{id}/desbloquear` | ADMIN | Cuentas bloqueadas |
| POST | `/api/admin/medicos` | ADMIN | Registrar médico |
| GET | `/api/admin/citas?fecha=` | ADMIN | Citas del día |

## 6. Estructura del proyecto

```
mediturno/
├── docker-compose.yml          # postgres + app1..app3 + nginx (+ validador)
├── config/app.env              # variables comunes de las instancias
├── nginx/nginx.conf, certs/    # balanceo, TLS y límites
├── app/                        # Spring Boot
│   ├── Dockerfile              # compilación Maven multi-etapa, ejecución sin root
│   ├── frontend/src/app.ts     # TypeScript (npm run build → static/js/app.js)
│   └── src/main/
│       ├── java/ec/udla/mediturno/{dominio,repositorio,servicio,seguridad,web,config}
│       └── resources/{db/migration, templates, static, application.yml}
├── validacion/validar.py       # pruebas automáticas
├── validacion/jmeter/          # plan de JMeter
└── scripts/                    # iniciar, validar, respaldo, reiniciar (ps1 / sh)
```

## 7. Solución de problemas

| Síntoma | Solución |
|---|---|
| `port is already allocated` | Otro programa usa 8080 u 8443. Cambie los puertos en `docker-compose.yml` (sección `nginx.ports`) |
| La página da 502 recién levantado | Las instancias aún arrancan; espere de 30 a 60 s |
| `docker: command not found` / el engine no responde | Abra Docker Desktop y espere a que diga *Engine running* |
| Los turnos aparecen vacíos | Los datos de demostración cubren 21 días desde el primer arranque; ejecute `reiniciar-datos` |
| Cuenta bloqueada | Espere 5 minutos o ejecute `docker exec mediturno-postgres psql -U mediturno -c "UPDATE usuarios SET intentos_fallidos=0, bloqueado_hasta=NULL"` |
| Cambié el TypeScript | `cd app/frontend && npm install && npm run build`, y luego `docker compose up -d --build` |
