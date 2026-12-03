#!/usr/bin/env python3
# =====================================================================
# MediTurno - Validación automática del prototipo
# Ejecuta los escenarios de la sección 7 del documento de diseño y las
# pruebas de la estrategia de seguridad. Solo usa la biblioteca estándar
# de Python (no requiere pip).
#
#   docker compose --profile pruebas run --rm validador          (todo)
#   docker compose --profile pruebas run --rm validador python validar.py concurrencia seguridad
#
# Escenarios: balanceo, seguridad, concurrencia, superposicion,
#             alta_demanda, cancelacion, fallo_instancia, fallo_bd, recursos
# =====================================================================
import base64
import http.client as httpclient
import json
import os
import socket
import ssl
import statistics
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

BASE = os.environ.get("BASE_URL", "https://localhost:8443").rstrip("/")
BASE_HTTP = os.environ.get("BASE_HTTP_URL", BASE.replace("https://", "http://").replace(":8443", ":8080"))
CLAVE = "MediTurno2026!"
MODO = "docker" if os.path.exists("/var/run/docker.sock") and os.environ.get("CTRL_MODE") != "local" else "local"
SALIDA = os.path.join(os.path.dirname(os.path.abspath(__file__)), "resultados")
N_CONCURRENTES = int(os.environ.get("N_CONCURRENTES", "100"))

# El certificado es autofirmado (prototipo on-premise): se cifra igual,
# pero no se valida la cadena de confianza.
SSL_CTX = ssl.create_default_context()
SSL_CTX.check_hostname = False
SSL_CTX.verify_mode = ssl.CERT_NONE

RESULTADOS = []          # filas de la tabla final
METRICAS = {}            # datos crudos para gráficos


# ---------------------------------------------------------------------
# Utilidades de salida
# ---------------------------------------------------------------------
def titulo(t):
    print("\n" + "=" * 72 + f"\n  {t}\n" + "=" * 72, flush=True)


def registrar(escenario, criterio, esperado, obtenido, cumple, detalle=""):
    RESULTADOS.append(dict(escenario=escenario, criterio=criterio, esperado=esperado,
                           obtenido=str(obtenido), cumple=bool(cumple), detalle=detalle))
    marca = "✔ CUMPLE" if cumple else "✘ NO CUMPLE"
    print(f"  [{marca}] {criterio}: {obtenido}  (esperado: {esperado})", flush=True)


def percentil(datos, p):
    if not datos:
        return 0.0
    s = sorted(datos)
    k = max(0, min(len(s) - 1, int(round(p / 100 * len(s) + 0.5)) - 1))
    return s[k]


# ---------------------------------------------------------------------
# Cliente HTTP
# ---------------------------------------------------------------------
class Resp:
    def __init__(self, status, datos, headers, ms):
        self.status, self.datos, self.headers, self.ms = status, datos, headers, ms

    @property
    def instancia(self):
        return self.headers.get("X-Instance") or "?"


def http(metodo, ruta, cuerpo=None, token=None, base=None, timeout=20, seguir=True):
    url = (base or BASE) + ruta
    datos = json.dumps(cuerpo).encode() if cuerpo is not None else None
    req = urllib.request.Request(url, data=datos, method=metodo)
    req.add_header("Accept", "application/json")
    if datos is not None:
        req.add_header("Content-Type", "application/json")
    if token:
        req.add_header("Authorization", "Bearer " + token)
    handlers = [urllib.request.HTTPSHandler(context=SSL_CTX)]
    if not seguir:
        class SinRedir(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *a, **k):
                return None
        handlers.append(SinRedir())
    abridor = urllib.request.build_opener(*handlers)
    t0 = time.perf_counter()
    try:
        with abridor.open(req, timeout=timeout) as r:
            cuerpo_r = r.read()
            status, headers = r.status, dict(r.headers)
    except urllib.error.HTTPError as e:
        cuerpo_r = e.read()
        status, headers = e.code, dict(e.headers)
    except Exception as e:  # conexión rechazada, timeout, etc.
        return Resp(0, {"codigo": "SIN_CONEXION", "mensaje": str(e)}, {}, (time.perf_counter() - t0) * 1000)
    ms = (time.perf_counter() - t0) * 1000
    try:
        d = json.loads(cuerpo_r) if cuerpo_r else None
    except ValueError:
        d = cuerpo_r.decode(errors="replace")
    return Resp(status, d, headers, ms)


def login(email, clave=CLAVE):
    for intento in range(5):
        r = http("POST", "/api/auth/login", {"email": email, "password": clave})
        if r.status == 200:
            return r.datos["token"]
        if r.status in (0, 429, 502, 503):
            time.sleep(1 + intento)
            continue
        raise RuntimeError(f"login {email} -> {r.status} {r.datos}")
    raise RuntimeError(f"login {email} falló")


def logins_paralelos(emails, hilos=20):
    with ThreadPoolExecutor(hilos) as ex:
        return list(ex.map(login, emails))


# ---------------------------------------------------------------------
# Control de la infraestructura (Docker Engine API por socket Unix)
# ---------------------------------------------------------------------
class UnixHTTP(httpclient.HTTPConnection):
    def __init__(self):
        super().__init__("localhost", timeout=120)

    def connect(self):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(120)
        self.sock.connect("/var/run/docker.sock")


def docker_api(metodo, ruta, cuerpo=None):
    c = UnixHTTP()
    c.request(metodo, ruta, body=json.dumps(cuerpo) if cuerpo is not None else None,
              headers={"Content-Type": "application/json"})
    r = c.getresponse()
    data = r.read()
    c.close()
    return r.status, data


def docker_exec(contenedor, cmd):
    st, data = docker_api("POST", f"/containers/{contenedor}/exec",
                          {"AttachStdout": True, "AttachStderr": True, "Cmd": cmd})
    exec_id = json.loads(data)["Id"]
    st, data = docker_api("POST", f"/exec/{exec_id}/start", {"Detach": False, "Tty": False})
    salida, i = b"", 0
    while i + 8 <= len(data):        # flujo multiplexado de Docker
        n = int.from_bytes(data[i + 4:i + 8], "big")
        salida += data[i + 8:i + 8 + n]
        i += 8 + n
    return salida.decode(errors="replace").strip()


SERVICIOS = {"app1": "mediturno-app1", "app2": "mediturno-app2", "app3": "mediturno-app3",
             "postgres": "mediturno-postgres", "nginx": "mediturno-nginx"}


def detener(servicio):
    if MODO == "docker":
        docker_api("POST", f"/containers/{SERVICIOS[servicio]}/stop?t=2")
    else:
        subprocess.run(os.environ[f"LOCAL_STOP_{servicio.upper()}"], shell=True, check=False)


def iniciar(servicio):
    if MODO == "docker":
        docker_api("POST", f"/containers/{SERVICIOS[servicio]}/start")
    else:
        subprocess.Popen(os.environ[f"LOCAL_START_{servicio.upper()}"], shell=True)


def sql(consulta):
    if MODO == "docker":
        return docker_exec(SERVICIOS["postgres"], ["psql", "-U", "mediturno", "-d", "mediturno", "-tAc", consulta])
    r = subprocess.run(os.environ.get("LOCAL_PSQL", "psql") + ' -tAc "' + consulta.replace('"', '\\"') + '"',
                       shell=True, capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()


# ---------------------------------------------------------------------
# Datos de apoyo
# ---------------------------------------------------------------------
_lock_turnos = threading.Lock()
_pool_turnos = []


def medicos(token):
    return http("GET", "/api/medicos", token=token).datos


def tomar_turnos(token, n, medico_idx=None):
    """Entrega n turnos libres distintos (no reutilizados entre escenarios)."""
    global _pool_turnos
    with _lock_turnos:
        if len(_pool_turnos) < n:
            ms = medicos(token)
            orden = ms if medico_idx is None else [ms[medico_idx]]
            for m in orden:
                ts = http("GET", f"/api/medicos/{m['id']}/turnos-disponibles", token=token).datos
                _pool_turnos += [t for t in ts if t["id"] not in {x["id"] for x in _pool_turnos}]
        sel, _pool_turnos = _pool_turnos[:n], _pool_turnos[n:]
        return sel


# ---------------------------------------------------------------------
# Escenario 0: esperar a que el sistema esté arriba
# ---------------------------------------------------------------------
def esperar_sistema(max_seg=240):
    titulo("Esperando a que Nginx y las 3 instancias estén disponibles")
    vistas, t0 = set(), time.time()
    while time.time() - t0 < max_seg:
        r = http("GET", "/api/info", timeout=5)
        if r.status == 200:
            vistas.add(r.datos["instancia"])
            if len(vistas) >= 3:
                print(f"  Sistema listo ({sorted(vistas)}) en {time.time() - t0:.0f} s")
                return True
        time.sleep(0.5)
    print(f"  Advertencia: solo se detectaron {sorted(vistas)}")
    return False


# ---------------------------------------------------------------------
# Escenario: balanceo de carga
# ---------------------------------------------------------------------
def esc_balanceo():
    titulo("Balanceo de carga (Nginx round-robin)")
    conteo = {}
    def una(_):
        return http("GET", "/api/info").datos.get("instancia", "?")
    with ThreadPoolExecutor(10) as ex:
        for inst in ex.map(una, range(90)):
            conteo[inst] = conteo.get(inst, 0) + 1
    METRICAS["balanceo"] = conteo
    print("  Solicitudes por instancia:", conteo)
    activas = [k for k in conteo if k.startswith("app")]
    registrar("Balanceo de carga", "Solicitudes repartidas entre instancias",
              "3 instancias atienden", f"{len(activas)} instancias: {conteo}", len(activas) >= 3)


# ---------------------------------------------------------------------
# Escenario: seguridad
# ---------------------------------------------------------------------
def esc_seguridad():
    titulo("Estrategia de seguridad (HTTPS, JWT, RBAC, BCrypt, bloqueo)")
    E = "Seguridad"

    # 1. HTTP -> HTTPS
    r = http("GET", "/login", base=BASE_HTTP, seguir=False)
    ubic = r.headers.get("Location", "")
    registrar(E, "HTTP redirige a HTTPS", "301 → https://", f"{r.status} → {ubic}", r.status == 301 and ubic.startswith("https://"))

    # 2. Versión de TLS negociada
    host = BASE.split("://")[1].split("/")[0]
    h, p = (host.split(":") + ["443"])[:2]
    with socket.create_connection((h, int(p)), timeout=5) as s:
        with SSL_CTX.wrap_socket(s, server_hostname=h) as ss:
            version = ss.version()
    registrar(E, "Tráfico cifrado con TLS", "TLSv1.2 o TLSv1.3", version, version in ("TLSv1.2", "TLSv1.3"))

    # 3. Encabezados de seguridad
    r = http("GET", "/login")
    req = ["Strict-Transport-Security", "X-Content-Type-Options", "X-Frame-Options", "Content-Security-Policy"]
    faltan = [x for x in req if x not in r.headers]
    registrar(E, "Encabezados de seguridad HTTP", "HSTS, nosniff, X-Frame, CSP",
              "todos presentes" if not faltan else f"faltan {faltan}", not faltan)

    # 4. Sin token
    r = http("GET", "/api/citas/mias")
    registrar(E, "Acceso a API sin token", "401", r.status, r.status == 401)

    tok_juan = login("juan.perez@mediturno.test")
    tok_maria = login("maria.lopez@mediturno.test")
    tok_medico = login("ana.morales@mediturno.test")

    # 5. Token adulterado: se cambia el rol a MEDICO sin conocer la clave
    cab, carga, firma = tok_juan.split(".")
    pad = carga + "=" * (-len(carga) % 4)
    claims = json.loads(base64.urlsafe_b64decode(pad))
    claims["rol"] = "MEDICO"
    carga2 = base64.urlsafe_b64encode(json.dumps(claims).encode()).decode().rstrip("=")
    r = http("GET", "/api/medico/agenda?fecha=2030-01-01", token=f"{cab}.{carga2}.{firma}")
    registrar(E, "JWT adulterado (rol cambiado a MEDICO)", "401 (firma inválida)", r.status, r.status == 401)

    # 6-7. Control de acceso por rol
    r = http("GET", "/api/medico/agenda?fecha=2030-01-01", token=tok_juan)
    registrar(E, "Paciente intenta ver agenda médica", "403", r.status, r.status == 403)
    r = http("POST", "/api/citas", {"turnoId": 1}, token=tok_medico)
    registrar(E, "Médico intenta reservar como paciente", "403", r.status, r.status == 403)
    r = http("GET", "/api/admin/resumen", token=tok_juan)
    registrar(E, "Paciente intenta abrir el panel de administración", "403", r.status, r.status == 403)

    # 8. Un paciente intenta cancelar la cita de otro
    turno = tomar_turnos(tok_juan, 1)[0]
    cita = http("POST", "/api/citas", {"turnoId": turno["id"], "motivo": "prueba seguridad"}, token=tok_juan).datos
    r = http("PATCH", f"/api/citas/{cita['id']}/cancelar", token=tok_maria)
    registrar(E, "Paciente cancela cita ajena", "403", r.status, r.status == 403)
    http("PATCH", f"/api/citas/{cita['id']}/cancelar", token=tok_juan)

    # 9. Contraseña débil
    sufijo = datetime.now().strftime("%H%M%S%f")
    r = http("POST", "/api/auth/registro", {"nombre": "Débil", "email": f"debil{sufijo}@mediturno.test", "password": "123"})
    registrar(E, "Registro con contraseña débil", "400", r.status, r.status == 400)

    # 10. Registro y almacenamiento con BCrypt
    email = f"seguridad{sufijo}@mediturno.test"
    clave = "ClaveSegura2026"
    r = http("POST", "/api/auth/registro", {"nombre": "Usuario Seguridad", "email": email, "password": clave})
    hash_bd = sql(f"SELECT password_hash FROM usuarios WHERE email='{email}'")
    ok = r.status == 201 and hash_bd.startswith("$2a$10$") and clave not in hash_bd
    registrar(E, "Contraseña guardada con BCrypt", "hash $2a$10$…", hash_bd[:20] + "…", ok)

    # 11. Fuerza bruta: el bloqueo se comparte entre instancias (estado en la BD)
    estados, instancias = [], set()
    for _ in range(5):
        r = http("POST", "/api/auth/login", {"email": email, "password": "incorrecta1"})
        estados.append(r.status)
        instancias.add(r.instancia)
    r = http("POST", "/api/auth/login", {"email": email, "password": clave})
    registrar(E, "Bloqueo tras 5 intentos fallidos", "5×401 y luego 423 aun con la clave correcta",
              f"{estados} → {r.status} (intentos atendidos por {sorted(instancias)})",
              estados == [401] * 5 and r.status == 423)
    eventos = sql(f"SELECT accion || ':' || COUNT(*) FROM auditoria WHERE email='{email}' "
                  "AND accion IN ('LOGIN_FALLIDO','CUENTA_BLOQUEADA','LOGIN_RECHAZADO') GROUP BY accion ORDER BY accion")
    eventos = eventos.replace("\n", ", ")
    registrar(E, "Bitácora registra el ataque de fuerza bruta", "fallidos + bloqueo + rechazo",
              eventos, "CUENTA_BLOQUEADA" in eventos and "LOGIN_FALLIDO:5" in eventos)

    # 12. JWT emitido por una instancia válido en todas
    vistas, codigos = set(), set()
    for _ in range(15):
        r = http("GET", "/api/citas/mias", token=tok_juan)
        vistas.add(r.instancia)
        codigos.add(r.status)
    registrar(E, "Mismo JWT aceptado por todas las instancias", "200 en app1, app2 y app3",
              f"{sorted(codigos)} en {sorted(vistas)}", codigos == {200} and len(vistas) >= 3)

    # 13. Endpoints internos no expuestos
    r = http("GET", "/actuator/health")
    registrar(E, "Endpoints internos ocultos por Nginx", "404", r.status, r.status == 404)

    # 14. Inyección SQL en el login
    r = http("POST", "/api/auth/login", {"email": "' OR '1'='1' --@x.com", "password": "x"})
    registrar(E, "Inyección SQL en login", "rechazada (400/401)", r.status, r.status in (400, 401))


# ---------------------------------------------------------------------
# Escenario: 100 reservas simultáneas del MISMO turno
# ---------------------------------------------------------------------
def esc_concurrencia():
    n = N_CONCURRENTES
    titulo(f"Reserva simultánea: {n} pacientes, mismo médico y mismo horario")
    print(f"  Iniciando sesión de {n} pacientes…")
    tokens = logins_paralelos([f"paciente{i}@mediturno.test" for i in range(1, n + 1)])
    turno = tomar_turnos(tokens[0], 1)[0]
    print(f"  Turno objetivo: id={turno['id']} médico={turno['medicoId']} inicio={turno['inicio']}")

    barrera = threading.Barrier(n)
    resultados = [None] * n

    def reservar(i):
        barrera.wait()                         # todos disparan al mismo instante
        resultados[i] = http("POST", "/api/citas", {"turnoId": turno["id"]}, token=tokens[i])

    hilos = [threading.Thread(target=reservar, args=(i,)) for i in range(n)]
    for h in hilos: h.start()
    for h in hilos: h.join()

    creadas = [r for r in resultados if r.status == 201]
    ocupado = [r for r in resultados if r.status == 409]
    otros = [r for r in resultados if r.status not in (201, 409)]
    por_inst = {}
    for r in resultados:
        por_inst[r.instancia] = por_inst.get(r.instancia, 0) + 1
    tiempos = [r.ms for r in resultados]
    en_bd = int(sql(f"SELECT COUNT(*) FROM citas WHERE turno_id={turno['id']} AND estado='CONFIRMADA'") or -1)
    mensaje = ocupado[0].datos.get("mensaje") if ocupado else ""

    METRICAS["concurrencia"] = dict(n=n, confirmadas=len(creadas), rechazadas=len(ocupado), otros=len(otros),
                                    por_instancia=por_inst, en_bd=en_bd, prom_ms=statistics.mean(tiempos),
                                    p95_ms=percentil(tiempos, 95), max_ms=max(tiempos))
    print(f"  Respuestas por instancia: {por_inst}")
    print(f"  Aviso mostrado a los rechazados: \"{mensaje}\"")
    if otros:
        print("  Otras respuestas:", [(r.status, r.datos) for r in otros[:3]])
    E = "Reserva simultánea"
    registrar(E, "Confirmaciones enviadas", "1", len(creadas), len(creadas) == 1)
    registrar(E, "Avisos de turno ocupado (409)", n - 1, len(ocupado), len(ocupado) == n - 1)
    registrar(E, "Citas registradas en PostgreSQL", "1", en_bd, en_bd == 1)
    registrar(E, "Porcentaje de citas duplicadas (PCD)", "0 %", f"{max(0, en_bd - 1) / max(en_bd, 1) * 100:.0f} %", en_bd == 1)
    registrar(E, f"Soporta {n} solicitudes simultáneas", "0 errores de servidor",
              f"{len(otros)} errores; prom {statistics.mean(tiempos):.0f} ms, máx {max(tiempos):.0f} ms", not otros)
    return creadas


# ---------------------------------------------------------------------
# Escenario: superposición de horarios
# ---------------------------------------------------------------------
def esc_superposicion():
    titulo("Superposición de horarios")
    E = "Superposición"
    tok_med = login("carlos.vega@mediturno.test")
    tok_juan = login("juan.perez@mediturno.test")

    # a) El médico intenta publicar turnos que chocan con su agenda existente (08:15-09:15)
    ms = medicos(tok_juan)
    carlos = next(m for m in ms if "Carlos" in m["nombre"])
    t = http("GET", f"/api/medicos/{carlos['id']}/turnos-disponibles", token=tok_juan).datos[0]
    fecha = t["inicio"][:10]
    r = http("POST", "/api/medico/turnos", {"fecha": fecha, "desde": "08:15", "hasta": "09:15", "duracionMinutos": 30}, token=tok_med)
    registrar(E, "Médico publica turnos superpuestos", "409", f"{r.status} {r.datos.get('codigo')}", r.status == 409)

    # b) Inserción directa en la BD de una cita que se cruza con otra confirmada
    fila = sql("SELECT id, turno_id, medico_id, paciente_id, inicio FROM citas WHERE estado='CONFIRMADA' ORDER BY id LIMIT 1")
    if fila:
        cid, tid, mid, pid, ini = fila.split("|")
        otro_turno = sql(f"SELECT id FROM turnos t WHERE medico_id={mid} AND id<>{tid} AND NOT EXISTS "
                         f"(SELECT 1 FROM citas c WHERE c.turno_id=t.id AND c.estado='CONFIRMADA') LIMIT 1")
        salida = sql(
            "INSERT INTO citas (turno_id, medico_id, paciente_id, inicio, fin) "
            f"SELECT {otro_turno}, {mid}, id, TIMESTAMP '{ini}' + INTERVAL '15 min', TIMESTAMP '{ini}' + INTERVAL '45 min' "
            f"FROM usuarios WHERE rol='PACIENTE' AND id<>{pid} LIMIT 1")
        ok = "citas_sin_superposicion" in salida
        registrar(E, "INSERT directo de cita superpuesta (sin pasar por la app)", "rechazado por la BD",
                  "rechazado: citas_sin_superposicion_medico" if ok else salida[:80], ok)

    # c) Un mismo paciente intenta dos citas a la misma hora con médicos distintos
    ms = medicos(tok_juan)
    t_a = http("GET", f"/api/medicos/{ms[2]['id']}/turnos-disponibles", token=tok_juan).datos
    t_b = http("GET", f"/api/medicos/{ms[3]['id']}/turnos-disponibles", token=tok_juan).datos
    comunes = {x["inicio"]: x for x in t_b}
    par = next(((a, comunes[a["inicio"]]) for a in t_a[5:] if a["inicio"] in comunes), None)
    if par:
        r1 = http("POST", "/api/citas", {"turnoId": par[0]["id"]}, token=tok_juan)
        r2 = http("POST", "/api/citas", {"turnoId": par[1]["id"]}, token=tok_juan)
        registrar(E, "Paciente con dos citas a la misma hora", "201 y luego 409",
                  f"{r1.status} y {r2.status} {r2.datos.get('codigo', '')}", r1.status == 201 and r2.status == 409)
        if r1.status == 201:
            http("PATCH", f"/api/citas/{r1.datos['id']}/cancelar", token=tok_juan)

    total_sup = int(sql(
        "SELECT COUNT(*) FROM citas a JOIN citas b ON a.medico_id=b.medico_id AND a.id<b.id "
        "AND a.estado='CONFIRMADA' AND b.estado='CONFIRMADA' AND a.inicio<b.fin AND b.inicio<a.fin") or -1)
    registrar(E, "Citas superpuestas para un mismo médico (BD)", "0", total_sup, total_sup == 0)


# ---------------------------------------------------------------------
# Escenario: reprogramación atómica y bloqueo de turnos por el médico
# ---------------------------------------------------------------------
def esc_reprogramacion():
    titulo("Reprogramación atómica y bloqueo de turnos")
    E = "Reprogramación"
    tok_a = login("paciente140@mediturno.test")
    tok_b = login("paciente141@mediturno.test")
    t_a, t_b, t_c = tomar_turnos(tok_a, 3)
    cita_a = http("POST", "/api/citas", {"turnoId": t_a["id"]}, token=tok_a).datos
    http("POST", "/api/citas", {"turnoId": t_b["id"]}, token=tok_b)

    # 1) Intentar moverse a un turno ocupado: debe fallar SIN perder la cita original
    r = http("PATCH", f"/api/citas/{cita_a['id']}/reprogramar", {"turnoId": t_b["id"]}, token=tok_a)
    estado = sql(f"SELECT estado FROM citas WHERE id={cita_a['id']}")
    registrar(E, "Reprogramar a un turno ocupado", "409 y la cita original sigue CONFIRMADA",
              f"{r.status} {r.datos.get('codigo', '') if isinstance(r.datos, dict) else ''} · original {estado}",
              r.status == 409 and estado == "CONFIRMADA")

    # 2) Reprogramar a un turno libre: una cancela y la otra se crea en la misma transacción
    r = http("PATCH", f"/api/citas/{cita_a['id']}/reprogramar", {"turnoId": t_c["id"]}, token=tok_a)
    fila = sql(f"SELECT (SELECT estado FROM citas WHERE id={cita_a['id']}) || '|' || "
               f"COALESCE((SELECT estado || '|' || reprogramada_desde FROM citas WHERE turno_id={t_c['id']} "
               "AND estado<>'CANCELADA'), 'ninguna')")
    registrar(E, "Reprogramar a un turno libre", "200 · original CANCELADA · nueva CONFIRMADA enlazada",
              f"{r.status} · {fila}", r.status == 200 and fila == f"CANCELADA|CONFIRMADA|{cita_a['id']}")

    # 3) El médico bloquea un turno libre y nadie puede reservarlo
    medico_id = t_a["medicoId"]
    email_medico = sql(f"SELECT u.email FROM medicos m JOIN usuarios u ON u.id=m.usuario_id WHERE m.id={medico_id}")
    tok_med = login(email_medico)
    t_d = tomar_turnos(tok_a, 1)[0]
    if t_d["medicoId"] == medico_id:
        rb = http("PATCH", f"/api/medico/turnos/{t_d['id']}/bloqueo", {"bloqueado": True}, token=tok_med)
        rr = http("POST", "/api/citas", {"turnoId": t_d["id"]}, token=tok_b)
        registrar(E, "Reservar un turno bloqueado por el médico", "409 TURNO_BLOQUEADO",
                  f"bloqueo {rb.status} → reserva {rr.status} {rr.datos.get('codigo', '')}",
                  rb.status == 200 and rr.status == 409)
        http("PATCH", f"/api/medico/turnos/{t_d['id']}/bloqueo", {"bloqueado": False}, token=tok_med)


# ---------------------------------------------------------------------
# Escenario: alta demanda (distintos horarios al mismo tiempo)
# ---------------------------------------------------------------------
def esc_alta_demanda():
    n = 50
    titulo(f"Alta demanda: {n} pacientes consultan y reservan horarios distintos a la vez")
    tokens = logins_paralelos([f"paciente{i}@mediturno.test" for i in range(101, 101 + n)])
    turnos = tomar_turnos(tokens[0], n)
    barrera = threading.Barrier(n)
    tiempos, errores, citas = [], [], []
    lock = threading.Lock()

    def flujo(i):
        barrera.wait()
        pasos = [
            http("GET", "/api/medicos", token=tokens[i]),
            http("GET", f"/api/medicos/{turnos[i]['medicoId']}/turnos-disponibles", token=tokens[i]),
            http("POST", "/api/citas", {"turnoId": turnos[i]["id"]}, token=tokens[i]),
            http("GET", "/api/citas/mias", token=tokens[i]),
        ]
        with lock:
            tiempos.extend(p.ms for p in pasos)
            errores.extend(p for p in pasos if p.status >= 500 or p.status == 0)
            if pasos[2].status == 201:
                citas.append(pasos[2].datos)

    t0 = time.perf_counter()
    with ThreadPoolExecutor(n) as ex:
        list(ex.map(flujo, range(n)))
    dur = time.perf_counter() - t0

    ids = ",".join(str(c["id"]) for c in citas) or "0"
    en_bd = int(sql(f"SELECT COUNT(*) FROM citas WHERE id IN ({ids}) AND estado='CONFIRMADA'") or -1)
    duplicadas = int(sql("SELECT COUNT(*) FROM (SELECT turno_id FROM citas WHERE estado='CONFIRMADA' "
                         "GROUP BY turno_id HAVING COUNT(*)>1) x") or -1)
    # ¿los turnos reservados dejaron de mostrarse como disponibles?
    visibles = 0
    for m in {t["medicoId"] for t in turnos}:
        disp = {x["id"] for x in http("GET", f"/api/medicos/{m}/turnos-disponibles", token=tokens[0]).datos}
        visibles += sum(1 for c in citas if c["turnoId"] in disp)

    prom, p95 = statistics.mean(tiempos), percentil(tiempos, 95)
    METRICAS["alta_demanda"] = dict(solicitudes=len(tiempos), segundos=dur, rps=len(tiempos) / dur,
                                    prom_ms=prom, p95_ms=p95, max_ms=max(tiempos), citas=len(citas))
    E = "Alta demanda"
    registrar(E, "Reservas confirmadas", f"{n}", len(citas), len(citas) == n)
    registrar(E, "Consistencia: confirmadas = registradas en BD", "100 %",
              f"{en_bd}/{len(citas)} ({en_bd / max(len(citas), 1) * 100:.0f} %)", en_bd == len(citas))
    registrar(E, "Turnos con más de una cita confirmada (BD)", "0", duplicadas, duplicadas == 0)
    registrar(E, "Turnos reservados que siguen apareciendo libres", "0", visibles, visibles == 0)
    registrar(E, "Tiempo de respuesta promedio", "< 2000 ms", f"{prom:.0f} ms (p95 {p95:.0f} ms)", prom < 2000)
    registrar(E, "Errores de servidor", "0", len(errores), not errores,
              f"{len(tiempos)} solicitudes en {dur:.1f} s ({len(tiempos) / dur:.0f} req/s)")


# ---------------------------------------------------------------------
# Escenario: cancelación y redistribución del turno
# ---------------------------------------------------------------------
def esc_cancelacion():
    titulo("Cancelación de cita y redistribución del turno")
    tok_juan = login("juan.perez@mediturno.test")
    tok_maria = login("maria.lopez@mediturno.test")
    turno = tomar_turnos(tok_juan, 1)[0]
    cita = http("POST", "/api/citas", {"turnoId": turno["id"]}, token=tok_juan).datos
    ruta = f"/api/medicos/{turno['medicoId']}/turnos-disponibles"
    # María se anota en la lista de espera de ese médico para ese día
    http("POST", "/api/lista-espera", {"medicoId": turno["medicoId"], "fecha": turno["inicio"][:10]}, token=tok_maria)
    avisos_antes = http("GET", "/api/notificaciones", token=tok_maria).datos["noLeidas"]
    antes = turno["id"] in {t["id"] for t in http("GET", ruta, token=tok_maria).datos}

    t0 = time.perf_counter()
    r = http("PATCH", f"/api/citas/{cita['id']}/cancelar", token=tok_juan)
    visible = False
    while time.perf_counter() - t0 < 10:
        if turno["id"] in {t["id"] for t in http("GET", ruta, token=tok_maria).datos}:
            visible = True
            break
    seg = time.perf_counter() - t0
    avisada, seg_aviso = False, None
    while time.perf_counter() - t0 < 10:
        if http("GET", "/api/notificaciones", token=tok_maria).datos["noLeidas"] > avisos_antes:
            avisada, seg_aviso = True, time.perf_counter() - t0
            break
    r2 = http("POST", "/api/citas", {"turnoId": turno["id"]}, token=tok_maria)
    METRICAS["cancelacion_seg"] = seg
    E = "Cancelación"
    registrar(E, "Turno ocupado antes de cancelar", "no visible", "no visible" if not antes else "visible", not antes)
    registrar(E, "Tiempo hasta que el horario aparece libre", "< 5 s",
              f"{seg * 1000:.0f} ms (cancelación atendida por {r.instancia})", visible and seg < 5)
    registrar(E, "Aviso a la lista de espera", "< 5 s",
              f"{seg_aviso * 1000:.0f} ms" if avisada else "sin aviso", avisada and seg_aviso < 5)
    registrar(E, "El paciente avisado reserva el horario liberado", "201", r2.status, r2.status == 201)


# ---------------------------------------------------------------------
# Escenario: fallo de una instancia (disponibilidad)
# ---------------------------------------------------------------------
def esc_fallo_instancia(duracion=45, caida_en=8, vuelta_en=22):
    titulo("Fallo de una instancia: se detiene app2 con tráfico en curso")
    tokens = logins_paralelos([f"paciente{i}@mediturno.test" for i in range(1, 9)], 8)
    turnos = tomar_turnos(tokens[0], 400)
    idx = {"i": 0}
    lock = threading.Lock()
    registro = []           # (t, ok, instancia, status)
    fin = time.time() + duracion
    t_inicio = time.time()

    def trabajador(k):
        tok = tokens[k]
        n = 0
        while time.time() < fin:
            n += 1
            if n % 4 == 0:
                with lock:
                    t = turnos[idx["i"] % len(turnos)]
                    idx["i"] += 1
                r = http("POST", "/api/citas", {"turnoId": t["id"]}, token=tok, timeout=10)
                ok = r.status in (201, 409)       # 409 = respuesta válida de negocio
            else:
                r = http("GET", "/api/medicos" if n % 2 else "/api/citas/mias", token=tok, timeout=10)
                ok = r.status == 200
            with lock:
                registro.append((time.time() - t_inicio, ok, r.instancia, r.status))
            time.sleep(0.12)   # ~60 req/s en total, por debajo del límite de Nginx

    hilos = [threading.Thread(target=trabajador, args=(k,)) for k in range(len(tokens))]
    for h in hilos: h.start()
    time.sleep(caida_en)
    t_caida = time.time() - t_inicio
    print(f"  t={t_caida:.1f}s  >>> Deteniendo app2")
    detener("app2")
    tok_admin = login("admin@mediturno.test")
    time.sleep(8)
    monitor = {i["id"]: i["estado"] for i in http("GET", "/api/admin/instancias", token=tok_admin).datos}
    print(f"  Monitor del administrador con app2 detenida: {monitor}")
    time.sleep(max(0, vuelta_en - caida_en - 8))
    t_vuelta = time.time() - t_inicio
    print(f"  t={t_vuelta:.1f}s  >>> Arrancando app2 de nuevo")
    iniciar("app2")
    for h in hilos: h.join()

    # Esperar a que app2 vuelva a recibir tráfico (tiempo de recuperación)
    t_recuperada = None
    limite = time.time() + 90
    while time.time() < limite:
        if http("GET", "/api/info").datos.get("instancia") == "app2":
            t_recuperada = time.time() - t_inicio
            break
        time.sleep(0.3)

    total = len(registro)
    oks = sum(1 for x in registro if x[1])
    disp = oks / total * 100
    durante = [x for x in registro if t_caida + 1 < x[0] < t_vuelta]
    inst_durante = sorted({x[2] for x in durante if x[1]})
    fallidas = [x for x in registro if not x[1]]
    # Serie por segundo para el gráfico
    serie = {}
    for t, ok, inst, st in registro:
        s = int(t)
        d = serie.setdefault(s, {"ok": 0, "error": 0, "app1": 0, "app2": 0, "app3": 0})
        d["ok" if ok else "error"] += 1
        if inst in d: d[inst] += 1
    mttr = (t_recuperada - t_vuelta) if t_recuperada else None
    METRICAS["fallo_instancia"] = dict(total=total, ok=oks, disponibilidad=disp, t_caida=t_caida,
                                       t_vuelta=t_vuelta, t_recuperada=t_recuperada, serie=serie,
                                       fallidas=[(round(a, 1), c, d) for a, _, c, d in fallidas[:10]])
    if fallidas:
        print("  Solicitudes fallidas (t, instancia, status):", METRICAS["fallo_instancia"]["fallidas"])
    E = "Fallo de instancia"
    registrar(E, "Disponibilidad durante la prueba", "≥ 99,5 %", f"{disp:.2f} % ({oks}/{total})", disp >= 99.5)
    registrar(E, "Instancias que atendieron con app2 caída", "solo app1 y app3", inst_durante,
              "app2" not in inst_durante and len(inst_durante) >= 1)
    registrar(E, "Monitor detecta la caída por latidos", "app2 SIN_RESPUESTA, app1/app3 ACTIVA",
              monitor, monitor.get("app2") == "SIN_RESPUESTA" and monitor.get("app1") == "ACTIVA")
    registrar(E, "app2 se reincorpora al balanceo", "sí",
              f"sí, {mttr:.1f} s después de arrancarla (MTTR)" if mttr else "no", t_recuperada is not None)
    # MTTF observado en la ventana de prueba: tiempo operativo / número de fallos
    operativo = duracion * 3 - (t_vuelta - t_caida)        # segundos-instancia operativos
    registrar(E, "MTTF observado (ventana de prueba, 3 instancias)", "se determina",
              f"{operativo:.0f} s-instancia / 1 fallo = {operativo:.0f} s", True,
              "Fallo inyectado intencionalmente; en producción se mide con el historial de operación.")


# ---------------------------------------------------------------------
# Escenario: fallo de la base de datos
# ---------------------------------------------------------------------
def esc_fallo_bd():
    titulo("Fallo de la base de datos durante una reserva")
    tok = login("maria.lopez@mediturno.test")
    turno = tomar_turnos(tok, 1)[0]
    print("  >>> Deteniendo PostgreSQL")
    detener("postgres")
    time.sleep(2)
    r = http("POST", "/api/citas", {"turnoId": turno["id"]}, token=tok, timeout=30)
    print(f"  Respuesta: {r.status} {r.datos}")
    info = http("GET", "/api/info")
    print("  >>> Arrancando PostgreSQL")
    iniciar("postgres")
    t0 = time.time()
    while time.time() - t0 < 90:
        if http("GET", "/api/medicos", token=tok, timeout=10).status == 200:
            break
        time.sleep(1)
    recuperacion = time.time() - t0
    parciales = int(sql(f"SELECT COUNT(*) FROM citas WHERE turno_id={turno['id']}") or -1)
    r2 = http("POST", "/api/citas", {"turnoId": turno["id"]}, token=tok)
    E = "Fallo de BD"
    registrar(E, "Aviso al paciente con la BD caída", "503 BD_NO_DISPONIBLE",
              f"{r.status} {r.datos.get('codigo') if isinstance(r.datos, dict) else ''} en {r.ms:.0f} ms",
              r.status == 503)
    registrar(E, "Las instancias siguen respondiendo", "200 en /api/info", info.status, info.status == 200)
    registrar(E, "Registros parciales del intento fallido", "0", parciales, parciales == 0)
    registrar(E, "Reserva exitosa tras recuperar la BD", "201",
              f"{r2.status} (servicio restablecido en {recuperacion:.1f} s)", r2.status == 201)


# ---------------------------------------------------------------------
# Escenario: consumo de recursos
# ---------------------------------------------------------------------
def esc_recursos():
    titulo("Consumo de recursos (docker stats)")
    if MODO != "docker":
        print("  (solo disponible en modo Docker)")
        return
    filas = {}
    for nombre, cont in SERVICIOS.items():
        st, data = docker_api("GET", f"/containers/{cont}/stats?stream=false")
        if st != 200:
            continue
        s = json.loads(data)
        cpu_d = s["cpu_stats"]["cpu_usage"]["total_usage"] - s["precpu_stats"]["cpu_usage"]["total_usage"]
        sis_d = s["cpu_stats"].get("system_cpu_usage", 0) - s["precpu_stats"].get("system_cpu_usage", 0)
        ncpu = s["cpu_stats"].get("online_cpus", 1)
        cpu = (cpu_d / sis_d * ncpu * 100) if sis_d > 0 else 0.0
        mem = s["memory_stats"].get("usage", 0) - s["memory_stats"].get("stats", {}).get("inactive_file", 0)
        lim = s["memory_stats"].get("limit", 0)
        filas[nombre] = dict(cpu=round(cpu, 1), mem_mb=round(mem / 2**20, 1), limite_mb=round(lim / 2**20))
        print(f"  {nombre:9s} CPU {cpu:5.1f} %   RAM {mem / 2**20:7.1f} MB")
    tam = sql("SELECT pg_size_pretty(pg_database_size('mediturno'))")
    METRICAS["recursos"] = dict(contenedores=filas, tam_bd=tam)
    total = sum(f["mem_mb"] for f in filas.values())
    registrar("Recursos", "Memoria total del sistema", "dentro de la capacidad local",
              f"{total:.0f} MB; BD {tam}", total < 3000)


# ---------------------------------------------------------------------
# Informe
# ---------------------------------------------------------------------
def informe():
    os.makedirs(SALIDA, exist_ok=True)
    marca = datetime.now().strftime("%Y%m%d-%H%M%S")
    ok = sum(1 for r in RESULTADOS if r["cumple"])
    lineas = [f"# MediTurno - Resultados de validación ({datetime.now():%Y-%m-%d %H:%M})", "",
              f"Entorno: `{BASE}` · modo `{MODO}` · **{ok}/{len(RESULTADOS)} criterios cumplidos**", "",
              "| Escenario | Criterio | Esperado | Obtenido | Resultado |", "|---|---|---|---|---|"]
    for r in RESULTADOS:
        lineas.append(f"| {r['escenario']} | {r['criterio']} | {r['esperado']} | {r['obtenido']} | "
                      f"{'✅ Cumple' if r['cumple'] else '❌ No cumple'} |")
    with open(os.path.join(SALIDA, f"resultados-{marca}.md"), "w", encoding="utf-8") as f:
        f.write("\n".join(lineas) + "\n")
    with open(os.path.join(SALIDA, f"resultados-{marca}.json"), "w", encoding="utf-8") as f:
        json.dump({"resultados": RESULTADOS, "metricas": METRICAS}, f, ensure_ascii=False, indent=2, default=str)
    titulo(f"RESUMEN: {ok}/{len(RESULTADOS)} criterios cumplidos")
    for r in RESULTADOS:
        print(f"  {'✔' if r['cumple'] else '✘'} {r['escenario']}: {r['criterio']} → {r['obtenido']}")
    print(f"\n  Informe guardado en validacion/resultados/resultados-{marca}.md")


ESCENARIOS = {
    "balanceo": esc_balanceo,
    "seguridad": esc_seguridad,
    "concurrencia": esc_concurrencia,
    "superposicion": esc_superposicion,
    "reprogramacion": esc_reprogramacion,
    "alta_demanda": esc_alta_demanda,
    "cancelacion": esc_cancelacion,
    "fallo_instancia": esc_fallo_instancia,
    "fallo_bd": esc_fallo_bd,
    "recursos": esc_recursos,
}

if __name__ == "__main__":
    pedidos = sys.argv[1:] or list(ESCENARIOS)
    print(f"MediTurno · validación · BASE={BASE} · modo={MODO} · escenarios={pedidos}")
    esperar_sistema()
    for nombre in pedidos:
        try:
            ESCENARIOS[nombre]()
        except Exception as e:  # un escenario fallido no detiene los demás
            registrar(nombre, "Ejecución del escenario", "sin errores", f"excepción: {e}", False)
            import traceback; traceback.print_exc()
    informe()
