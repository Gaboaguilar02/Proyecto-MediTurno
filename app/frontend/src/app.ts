// =====================================================================
// MediTurno - Frontend (TypeScript)
// Consume la API REST enviando el JWT en el encabezado Authorization.
// Compilar con:  npm install && npm run build   (genera static/js/app.js)
// =====================================================================

type Rol = "PACIENTE" | "MEDICO" | "ADMIN";
type EstadoCita = "CONFIRMADA" | "CANCELADA" | "ATENDIDA" | "NO_ASISTIO";

interface Usuario { id: number; nombre: string; email: string; rol: Rol; }
interface TokenResponse { token: string; tipo: string; expiraEnSegundos: number; usuario: Usuario; }
interface ErrorApi { codigo: string; mensaje: string; instancia?: string; }
interface Medico { id: number; nombre: string; especialidad: string; consultorio: string; turnosDisponibles: number; }
interface Turno { id: number; medicoId: number; inicio: string; fin: string; bloqueado: boolean; }
interface Cita {
    id: number; turnoId: number; medicoId: number; medicoNombre: string; especialidad: string;
    consultorio: string; pacienteId: number; pacienteNombre: string; inicio: string; fin: string;
    estado: EstadoCita; motivo: string | null; instancia: string; creadaEn: string;
    canceladaEn: string | null; reprogramadaDesde: number | null;
}
interface AgendaItem {
    turnoId: number; inicio: string; fin: string; bloqueado: boolean; ocupado: boolean; citaId: number | null;
    estadoCita: EstadoCita | null; pacienteNombre: string | null; pacienteTelefono: string | null; motivo: string | null;
}
interface ListaEspera { id: number; medicoId: number; medicoNombre: string; especialidad: string; fecha: string; turnosLibres: number; }
interface Notificacion { id: number; mensaje: string; turnoId: number | null; leida: boolean; creadaEn: string; }
interface Notificaciones { noLeidas: number; items: Notificacion[]; }
interface Instancia {
    id: string; host: string; estado: "ACTIVA" | "SIN_RESPUESTA"; segundosDesdeLatido: number;
    segundosActiva: number; solicitudes: number; iniciadaEn: string;
}
interface EventoAuditoria { id: number; fecha: string; email: string | null; accion: string; detalle: string | null; instancia: string; ip: string | null; }
interface CuentaIntentos { id: number; nombre: string; email: string; intentosFallidos: number; bloqueadoHasta: string | null; }
type Resumen = Record<string, number> & { citas_por_instancia: Record<string, number> };

class ApiError extends Error {
    constructor(public status: number, public codigo: string, mensaje: string) { super(mensaje); }
}

// ---------------------------------------------------------------------
// Sesión: el token se guarda en sessionStorage (se borra al cerrar la pestaña)
// ---------------------------------------------------------------------
const Sesion = {
    guardar(t: TokenResponse): void {
        sessionStorage.setItem("mt_token", t.token);
        sessionStorage.setItem("mt_usuario", JSON.stringify(t.usuario));
    },
    token(): string | null { return sessionStorage.getItem("mt_token"); },
    usuario(): Usuario | null {
        const u = sessionStorage.getItem("mt_usuario");
        return u ? (JSON.parse(u) as Usuario) : null;
    },
    cerrar(): void { sessionStorage.clear(); location.href = "/login"; },
};

// ---------------------------------------------------------------------
// Cliente HTTP (registra qué instancia respondió cada llamada)
// ---------------------------------------------------------------------
const instanciasVistas: string[] = [];

async function api<T>(metodo: string, ruta: string, cuerpo?: unknown): Promise<T> {
    const headers: Record<string, string> = { "Accept": "application/json" };
    const token = Sesion.token();
    if (token) headers["Authorization"] = `Bearer ${token}`;
    if (cuerpo !== undefined) headers["Content-Type"] = "application/json";

    let resp: Response;
    try {
        resp = await fetch(ruta, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
    } catch {
        throw new ApiError(0, "SIN_CONEXION", "No hay conexión con el servidor.");
    }
    const instancia = resp.headers.get("X-Instance");
    if (instancia) {
        const marcador = document.getElementById("ultima-instancia");
        if (marcador) marcador.textContent = instancia;
        instanciasVistas.push(instancia);
        if (instanciasVistas.length > 60) instanciasVistas.shift();
    }
    const texto = await resp.text();
    let datos: unknown = null;
    try { datos = texto ? JSON.parse(texto) : null; } catch { datos = null; }
    if (!resp.ok) {
        if (resp.status === 401 && token) { Sesion.cerrar(); }
        const e = (datos ?? {}) as Partial<ErrorApi>;
        const mensaje = resp.status === 429 ? "Demasiadas solicitudes. Espere un momento."
            : resp.status === 502 || resp.status === 504 ? "El servicio no está disponible en este momento."
            : (e.mensaje ?? `Error ${resp.status}`);
        throw new ApiError(resp.status, e.codigo ?? "ERROR", mensaje);
    }
    return datos as T;
}

// ---------------------------------------------------------------------
// Utilidades de interfaz
// ---------------------------------------------------------------------
const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;

function esc(s: unknown): string {
    return String(s ?? "").replace(/[&<>"']/g, c =>
        ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c] as string));
}

const fmtFecha = new Intl.DateTimeFormat("es-EC", { weekday: "short", day: "2-digit", month: "short" });
const fmtFechaLarga = new Intl.DateTimeFormat("es-EC", { weekday: "long", day: "numeric", month: "long" });
const fmtHora = new Intl.DateTimeFormat("es-EC", { hour: "2-digit", minute: "2-digit", hour12: false });
const fmtHoraSeg = new Intl.DateTimeFormat("es-EC", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
const fecha = (iso: string): string => fmtFecha.format(new Date(iso));
const fechaLarga = (iso: string): string => fmtFechaLarga.format(new Date(iso));
const hora = (iso: string): string => fmtHora.format(new Date(iso));
const horaSeg = (iso: string): string => fmtHoraSeg.format(new Date(iso));
const isoDia = (d: Date): string =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const hoyIso = (dias = 0): string => { const d = new Date(); d.setDate(d.getDate() + dias); return isoDia(d); };
const sumarDias = (dia: string, n: number): string => { const d = new Date(`${dia}T12:00:00`); d.setDate(d.getDate() + n); return isoDia(d); };
const esFuturo = (iso: string): boolean => new Date(iso) > new Date();

function duracion(seg: number): string {
    const s = Math.max(0, Math.floor(seg));
    if (s < 60) return `${s} s`;
    if (s < 3600) return `${Math.floor(s / 60)} min ${s % 60} s`;
    return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
}

const ETIQUETA_ESTADO: Record<string, string> = {
    CONFIRMADA: "Confirmada", CANCELADA: "Cancelada", ATENDIDA: "Atendida", NO_ASISTIO: "No asistió",
    LIBRE: "Libre", BLOQUEADO: "Bloqueado",
};
const estadoHtml = (e: string): string =>
    `<span class="estado estado-${e.toLowerCase()}">${ETIQUETA_ESTADO[e] ?? e}</span>`;

function aviso(mensaje: string, tipo: "ok" | "error" | "info" = "info"): void {
    const div = document.createElement("div");
    div.className = `aviso aviso-${tipo}`;
    div.textContent = mensaje;
    $("avisos").appendChild(div);
    setTimeout(() => div.remove(), 6500);
}

const mensajeDe = (e: unknown): string => e instanceof Error ? e.message : String(e);

function exigirSesion(rol: Rol): Usuario | null {
    const u = Sesion.usuario();
    if (!u || !Sesion.token()) { location.href = "/login"; return null; }
    if (u.rol !== rol) { irSegunRol(u); return null; }
    const nombresRol: Record<Rol, string> = { PACIENTE: "Paciente", MEDICO: "Médico", ADMIN: "Administración" };
    $("usuario-actual").textContent = `${u.nombre} · ${nombresRol[u.rol]}`;
    const salir = $("btn-salir");
    salir.classList.remove("oculto");
    salir.addEventListener("click", () => Sesion.cerrar());
    return u;
}

function irSegunRol(u: Usuario): void {
    location.href = u.rol === "MEDICO" ? "/medico" : u.rol === "ADMIN" ? "/admin" : "/paciente";
}

function datosFormulario(form: HTMLFormElement): Record<string, string> {
    return Object.fromEntries(new FormData(form).entries()) as Record<string, string>;
}

/** Ejecuta una tarea periódica solo si la pestaña está visible. */
function cadaCierto(ms: number, tarea: () => Promise<void> | void): void {
    setInterval(() => { if (!document.hidden) void tarea(); }, ms);
}

// ---------------------------------------------------------------------
// Página: login
// ---------------------------------------------------------------------
function paginaLogin(): void {
    const u = Sesion.usuario();
    if (u && Sesion.token()) { irSegunRol(u); return; }
    const form = $<HTMLFormElement>("form-login");
    form.addEventListener("submit", async ev => {
        ev.preventDefault();
        $("error-login").textContent = "";
        try {
            const t = await api<TokenResponse>("POST", "/api/auth/login", datosFormulario(form));
            Sesion.guardar(t);
            irSegunRol(t.usuario);
        } catch (e) {
            $("error-login").textContent = mensajeDe(e);
        }
    });
    document.querySelectorAll<HTMLElement>("[data-cuenta]").forEach(el =>
        el.addEventListener("click", () => {
            (form.elements.namedItem("email") as HTMLInputElement).value = el.dataset.cuenta ?? "";
            (form.elements.namedItem("password") as HTMLInputElement).focus();
        }));
}

// ---------------------------------------------------------------------
// Página: registro
// ---------------------------------------------------------------------
function paginaRegistro(): void {
    const form = $<HTMLFormElement>("form-registro");
    form.addEventListener("submit", async ev => {
        ev.preventDefault();
        $("error-registro").textContent = "";
        try {
            const t = await api<TokenResponse>("POST", "/api/auth/registro", datosFormulario(form));
            Sesion.guardar(t);
            irSegunRol(t.usuario);
        } catch (e) {
            $("error-registro").textContent = mensajeDe(e);
        }
    });
}

// ---------------------------------------------------------------------
// Página: paciente
// ---------------------------------------------------------------------
function paginaPaciente(): void {
    if (!exigirSesion("PACIENTE")) return;
    let medicos: Medico[] = [];
    let medicoActual: Medico | null = null;
    let turnos: Turno[] = [];
    let turnoElegido: Turno | null = null;
    let reprogramando: Cita | null = null;
    const dialogo = $<HTMLDialogElement>("dialogo-reserva");
    const filtroFecha = $<HTMLInputElement>("filtro-fecha");
    filtroFecha.min = hoyIso();

    // ---------- Médicos ----------
    async function cargarMedicos(): Promise<void> {
        try {
            medicos = await api<Medico[]>("GET", "/api/medicos");
            $("lista-medicos").innerHTML = medicos.map(m => `
                <button class="medico ${medicoActual?.id === m.id ? "activo" : ""}" data-id="${m.id}" type="button">
                    <span class="medico-nombre">${esc(m.nombre)}</span>
                    <span class="tenue">${esc(m.especialidad)}${m.consultorio ? " · " + esc(m.consultorio) : ""}</span>
                    <span class="badge">${m.turnosDisponibles} turnos libres</span>
                </button>`).join("");
            $("lista-medicos").querySelectorAll<HTMLButtonElement>(".medico").forEach(b =>
                b.addEventListener("click", () => elegirMedico(Number(b.dataset.id))));
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    function elegirMedico(id: number): void {
        medicoActual = medicos.find(m => m.id === id) ?? null;
        $("lista-medicos").querySelectorAll<HTMLButtonElement>(".medico").forEach(x =>
            x.classList.toggle("activo", Number(x.dataset.id) === id));
        void cargarTurnos();
    }

    // ---------- Turnos (se refrescan solos cada 5 s) ----------
    async function cargarTurnos(): Promise<void> {
        if (!medicoActual) return;
        $("seccion-turnos").classList.remove("oculto");
        $("medico-elegido").textContent = medicoActual.nombre;
        $<HTMLButtonElement>("btn-espera").disabled = !filtroFecha.value;
        const q = filtroFecha.value ? `?fecha=${filtroFecha.value}` : "";
        try {
            turnos = await api<Turno[]>("GET", `/api/medicos/${medicoActual.id}/turnos-disponibles${q}`);
            $("actualizado").textContent = `Actualizado ${horaSeg(new Date().toISOString())}`;
            if (turnos.length === 0) {
                $("lista-turnos").innerHTML = `<p class="tenue">No hay turnos disponibles para esta selección.
                    ${filtroFecha.value ? "Puede unirse a la lista de espera y le avisaremos si alguien cancela." : "Elija una fecha para unirse a la lista de espera."}</p>`;
                return;
            }
            const grupos = new Map<string, Turno[]>();
            turnos.slice(0, 160).forEach(t => {
                const k = t.inicio.substring(0, 10);
                grupos.set(k, [...(grupos.get(k) ?? []), t]);
            });
            $("lista-turnos").innerHTML = [...grupos.values()].map(ts => `
                <div class="dia">
                    <h4>${esc(fecha(ts[0].inicio))}</h4>
                    <div class="horas">${ts.map(t =>
                        `<button class="turno" data-id="${t.id}" type="button">${hora(t.inicio)}</button>`).join("")}
                    </div>
                </div>`).join("");
            $("lista-turnos").querySelectorAll<HTMLButtonElement>(".turno").forEach(b =>
                b.addEventListener("click", () => abrirConfirmacion(Number(b.dataset.id))));
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    function abrirConfirmacion(turnoId: number): void {
        turnoElegido = turnos.find(t => t.id === turnoId) ?? null;
        if (!turnoElegido || !medicoActual) return;
        const nuevo = `<b>${esc(medicoActual.nombre)}</b> (${esc(medicoActual.especialidad)})<br>` +
            `${esc(fechaLarga(turnoElegido.inicio))}, ${hora(turnoElegido.inicio)} – ${hora(turnoElegido.fin)}`;
        if (reprogramando) {
            $("titulo-dialogo").textContent = "Confirmar reprogramación";
            $("detalle-reserva").innerHTML = `Su cita del <b>${esc(fechaLarga(reprogramando.inicio))} a las ${hora(reprogramando.inicio)}</b>
                se moverá a:<br>${nuevo}<br><small class="tenue">Se hace en una sola operación: si el nuevo horario ya no está libre, su cita actual se mantiene.</small>`;
            $("campo-motivo").classList.add("oculto");
            $("btn-confirmar").textContent = "Reprogramar";
        } else {
            $("titulo-dialogo").textContent = "Confirmar reserva";
            $("detalle-reserva").innerHTML = nuevo;
            $("campo-motivo").classList.remove("oculto");
            $("btn-confirmar").textContent = "Reservar cita";
        }
        ($("form-reserva") as HTMLFormElement).reset();
        dialogo.showModal();
    }

    dialogo.addEventListener("close", async () => {
        if (dialogo.returnValue !== "confirmar" || !turnoElegido) return;
        const motivo = (new FormData($("form-reserva") as HTMLFormElement).get("motivo") as string) || null;
        try {
            if (reprogramando) {
                const c = await api<Cita>("PATCH", `/api/citas/${reprogramando.id}/reprogramar`, { turnoId: turnoElegido.id });
                aviso(`Cita reprogramada para el ${fecha(c.inicio)} a las ${hora(c.inicio)}.`, "ok");
                terminarReprogramacion();
            } else {
                const c = await api<Cita>("POST", "/api/citas", { turnoId: turnoElegido.id, motivo });
                aviso(`Cita confirmada para el ${fecha(c.inicio)} a las ${hora(c.inicio)} (registrada por ${c.instancia}).`, "ok");
            }
        } catch (e) {
            aviso(mensajeDe(e), "error");     // p. ej. 409 TURNO_OCUPADO
        }
        await refrescarTodo();
    });

    // ---------- Reprogramación ----------
    function iniciarReprogramacion(c: Cita): void {
        reprogramando = c;
        $("banner-reprogramar").classList.remove("oculto");
        $("texto-reprogramar").innerHTML =
            `Reprogramando su cita con <b>${esc(c.medicoNombre)}</b> del ${esc(fechaLarga(c.inicio))} a las ${hora(c.inicio)}. Elija el nuevo horario.`;
        elegirMedico(c.medicoId);
        $("seccion-turnos").scrollIntoView({ behavior: "smooth" });
    }
    function terminarReprogramacion(): void {
        reprogramando = null;
        $("banner-reprogramar").classList.add("oculto");
    }
    $("btn-cancelar-reprogramar").addEventListener("click", terminarReprogramacion);

    // ---------- Mis citas ----------
    async function cargarCitas(): Promise<void> {
        try {
            const citas = await api<Cita[]>("GET", "/api/citas/mias");
            $("tabla-citas").innerHTML = citas.length === 0
                ? `<tr><td colspan="6" class="tenue">Aún no tiene citas.</td></tr>`
                : citas.map(c => {
                    const accionable = c.estado === "CONFIRMADA" && esFuturo(c.inicio);
                    return `
                <tr class="${c.estado === "CANCELADA" ? "cancelada" : ""}">
                    <td>${esc(fecha(c.inicio))} · ${hora(c.inicio)}</td>
                    <td>${esc(c.medicoNombre)}<br><small class="tenue">${esc(c.especialidad)}</small></td>
                    <td>${estadoHtml(c.estado)}${c.reprogramadaDesde ? ` <small class="tenue">reprogramada</small>` : ""}</td>
                    <td>${esc(c.motivo ?? "")}</td>
                    <td><span class="chip">${esc(c.instancia)}</span></td>
                    <td class="acciones-celda">${accionable ? `
                        <button class="btn btn-sec btn-peq" data-reprogramar="${c.id}" type="button">Reprogramar</button>
                        <button class="btn btn-peligro btn-peq" data-cancelar="${c.id}" type="button">Cancelar</button>` : ""}</td>
                </tr>`; }).join("");
            $("tabla-citas").querySelectorAll<HTMLButtonElement>("[data-cancelar]").forEach(b =>
                b.addEventListener("click", async () => {
                    if (!confirm("¿Cancelar esta cita? El horario quedará libre para otro paciente.")) return;
                    try {
                        await api<Cita>("PATCH", `/api/citas/${b.dataset.cancelar}/cancelar`);
                        aviso("Cita cancelada. El horario volvió a estar disponible.", "ok");
                        await refrescarTodo();
                    } catch (e) { aviso(mensajeDe(e), "error"); }
                }));
            $("tabla-citas").querySelectorAll<HTMLButtonElement>("[data-reprogramar]").forEach(b =>
                b.addEventListener("click", () => {
                    const c = citas.find(x => x.id === Number(b.dataset.reprogramar));
                    if (c) iniciarReprogramacion(c);
                }));
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    // ---------- Lista de espera ----------
    async function cargarEsperas(): Promise<void> {
        try {
            const esperas = await api<ListaEspera[]>("GET", "/api/lista-espera/mias");
            $("seccion-espera").classList.toggle("oculto", esperas.length === 0);
            $("lista-espera").innerHTML = esperas.map(e => `
                <li><b>${esc(e.medicoNombre)}</b> · ${esc(fechaLarga(e.fecha + "T12:00:00"))}
                    <span class="badge ${e.turnosLibres > 0 ? "badge-ok" : ""}">${e.turnosLibres} libres</span>
                    <button class="btn btn-sec btn-peq" data-salir="${e.id}" type="button">Salir</button></li>`).join("");
            $("lista-espera").querySelectorAll<HTMLButtonElement>("[data-salir]").forEach(b =>
                b.addEventListener("click", async () => {
                    try { await api<void>("DELETE", `/api/lista-espera/${b.dataset.salir}`); await cargarEsperas(); }
                    catch (e) { aviso(mensajeDe(e), "error"); }
                }));
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    $("btn-espera").addEventListener("click", async () => {
        if (!medicoActual || !filtroFecha.value) { aviso("Elija una fecha para la lista de espera.", "info"); return; }
        try {
            await api<ListaEspera>("POST", "/api/lista-espera", { medicoId: medicoActual.id, fecha: filtroFecha.value });
            aviso("Listo: le avisaremos si se libera un turno ese día.", "ok");
            await cargarEsperas();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    });

    // ---------- Notificaciones ----------
    let noLeidasPrevias = -1;
    async function cargarNotificaciones(): Promise<void> {
        try {
            const n = await api<Notificaciones>("GET", "/api/notificaciones");
            const campana = $("btn-notif");
            campana.classList.remove("oculto");
            $("notif-count").textContent = n.noLeidas > 0 ? String(n.noLeidas) : "";
            $("notif-count").classList.toggle("oculto", n.noLeidas === 0);
            $("panel-notif-lista").innerHTML = n.items.length === 0
                ? `<p class="tenue">Sin avisos.</p>`
                : n.items.map(i => `<div class="notif ${i.leida ? "" : "nueva"}"><p>${esc(i.mensaje)}</p>
                    <small class="tenue">${esc(fecha(i.creadaEn))} · ${hora(i.creadaEn)}</small></div>`).join("");
            if (noLeidasPrevias >= 0 && n.noLeidas > noLeidasPrevias && n.items[0]) {
                aviso(n.items[0].mensaje, "info");
            }
            noLeidasPrevias = n.noLeidas;
        } catch { /* silencioso */ }
    }
    $("btn-notif").addEventListener("click", () => $("panel-notif").classList.toggle("oculto"));
    $("btn-leidas").addEventListener("click", async () => {
        try { await api<void>("PATCH", "/api/notificaciones/leidas"); await cargarNotificaciones(); }
        catch (e) { aviso(mensajeDe(e), "error"); }
    });

    async function refrescarTodo(): Promise<void> {
        await Promise.all([cargarMedicos(), cargarTurnos(), cargarCitas(), cargarEsperas()]);
    }

    filtroFecha.addEventListener("change", () => void cargarTurnos());
    $("btn-limpiar-fecha").addEventListener("click", () => { filtroFecha.value = ""; void cargarTurnos(); });
    $("btn-refrescar").addEventListener("click", () => void cargarCitas());
    void refrescarTodo();
    void cargarNotificaciones();
    // Agenda "en vivo": los turnos que otro paciente toma desaparecen solos
    cadaCierto(5000, async () => { if (!dialogo.open) await cargarTurnos(); });
    cadaCierto(8000, cargarNotificaciones);
}

// ---------------------------------------------------------------------
// Página: médico
// ---------------------------------------------------------------------
function paginaMedico(): void {
    if (!exigirSesion("MEDICO")) return;
    const fechaAgenda = $<HTMLInputElement>("fecha-agenda");
    fechaAgenda.value = hoyIso();
    const formTurnos = $<HTMLFormElement>("form-turnos");
    (formTurnos.elements.namedItem("fecha") as HTMLInputElement).value = hoyIso(1);

    async function accion(promesa: Promise<unknown>, ok: string): Promise<void> {
        try { await promesa; aviso(ok, "ok"); } catch (e) { aviso(mensajeDe(e), "error"); }
        await cargarAgenda();
    }

    async function cargarAgenda(): Promise<void> {
        try {
            const items = await api<AgendaItem[]>("GET", `/api/medico/agenda?fecha=${fechaAgenda.value}`);
            const cuenta = (f: (i: AgendaItem) => boolean): number => items.filter(f).length;
            $("titulo-dia").textContent = fechaLarga(`${fechaAgenda.value}T12:00:00`);
            $("resumen-agenda").innerHTML =
                `<span class="badge">${items.length} turnos</span>` +
                `<span class="badge badge-ok">${cuenta(i => i.estadoCita === "CONFIRMADA")} confirmadas</span>` +
                `<span class="badge">${cuenta(i => i.estadoCita === "ATENDIDA")} atendidas</span>` +
                `<span class="badge">${cuenta(i => !i.ocupado && !i.bloqueado)} libres</span>` +
                `<span class="badge">${cuenta(i => i.bloqueado)} bloqueados</span>`;
            $("tabla-agenda").innerHTML = items.length === 0
                ? `<tr><td colspan="6" class="tenue">No hay turnos publicados para este día.</td></tr>`
                : items.map(i => {
                    const estado = i.estadoCita ?? (i.bloqueado ? "BLOQUEADO" : "LIBRE");
                    let botones = "";
                    if (i.estadoCita === "CONFIRMADA" && !esFuturo(i.inicio)) {
                        botones = `<button class="btn btn-peq" data-atencion="ATENDIDA" data-cita="${i.citaId}" type="button">Atendida</button>
                                   <button class="btn btn-sec btn-peq" data-atencion="NO_ASISTIO" data-cita="${i.citaId}" type="button">No asistió</button>`;
                    } else if (i.estadoCita === "CONFIRMADA") {
                        botones = `<button class="btn btn-peligro btn-peq" data-cancelar="${i.citaId}" type="button">Cancelar cita</button>`;
                    } else if (!i.ocupado && esFuturo(i.inicio)) {
                        botones = `<button class="btn btn-sec btn-peq" data-bloqueo="${i.bloqueado ? "false" : "true"}" data-turno="${i.turnoId}" type="button">${i.bloqueado ? "Desbloquear" : "Bloquear"}</button>`;
                    }
                    return `
                <tr class="${i.bloqueado ? "cancelada" : ""}">
                    <td>${hora(i.inicio)} – ${hora(i.fin)}</td>
                    <td>${estadoHtml(estado)}</td>
                    <td>${esc(i.pacienteNombre)}</td>
                    <td>${esc(i.pacienteTelefono)}</td>
                    <td>${esc(i.motivo)}</td>
                    <td class="acciones-celda">${botones}</td>
                </tr>`; }).join("");
            const tabla = $("tabla-agenda");
            tabla.querySelectorAll<HTMLButtonElement>("[data-cancelar]").forEach(b =>
                b.addEventListener("click", () => {
                    if (!confirm("¿Cancelar la cita de este paciente? Se avisará a la lista de espera.")) return;
                    void accion(api("PATCH", `/api/medico/citas/${b.dataset.cancelar}/cancelar`), "Cita cancelada; el turno quedó libre.");
                }));
            tabla.querySelectorAll<HTMLButtonElement>("[data-atencion]").forEach(b =>
                b.addEventListener("click", () => void accion(
                    api("PATCH", `/api/medico/citas/${b.dataset.cita}/atencion`, { estado: b.dataset.atencion }),
                    "Atención registrada.")));
            tabla.querySelectorAll<HTMLButtonElement>("[data-bloqueo]").forEach(b =>
                b.addEventListener("click", () => void accion(
                    api("PATCH", `/api/medico/turnos/${b.dataset.turno}/bloqueo`, { bloqueado: b.dataset.bloqueo === "true" }),
                    b.dataset.bloqueo === "true" ? "Turno bloqueado." : "Turno disponible de nuevo.")));
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    formTurnos.addEventListener("submit", async ev => {
        ev.preventDefault();
        const d = datosFormulario(formTurnos);
        try {
            const creados = await api<Turno[]>("POST", "/api/medico/turnos", { ...d, duracionMinutos: Number(d.duracionMinutos) });
            aviso(`Se publicaron ${creados.length} turnos.`, "ok");
            fechaAgenda.value = d.fecha;
            await cargarAgenda();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    });

    $("dia-anterior").addEventListener("click", () => { fechaAgenda.value = sumarDias(fechaAgenda.value, -1); void cargarAgenda(); });
    $("dia-siguiente").addEventListener("click", () => { fechaAgenda.value = sumarDias(fechaAgenda.value, 1); void cargarAgenda(); });
    $("dia-hoy").addEventListener("click", () => { fechaAgenda.value = hoyIso(); void cargarAgenda(); });
    fechaAgenda.addEventListener("change", () => void cargarAgenda());
    void cargarAgenda();
    cadaCierto(10000, cargarAgenda);
}

// ---------------------------------------------------------------------
// Página: administración (monitor del sistema distribuido)
// ---------------------------------------------------------------------
function paginaAdmin(): void {
    if (!exigirSesion("ADMIN")) return;

    async function cargarInstancias(): Promise<void> {
        try {
            const lista = await api<Instancia[]>("GET", "/api/admin/instancias");
            $("monitor").innerHTML = lista.map(i => `
                <div class="instancia ${i.estado === "ACTIVA" ? "viva" : "caida"}">
                    <div class="instancia-cab"><span class="punto"></span><h3>${esc(i.id)}</h3>
                        <span class="estado ${i.estado === "ACTIVA" ? "estado-confirmada" : "estado-cancelada-fuerte"}">${i.estado === "ACTIVA" ? "ACTIVA" : "SIN RESPUESTA"}</span></div>
                    <p>Último latido: <b>hace ${i.segundosDesdeLatido.toFixed(1)} s</b></p>
                    <p>${i.estado === "ACTIVA" ? `En línea desde hace <b>${duracion(i.segundosActiva)}</b>` : "Nginx la retiró del balanceo"}</p>
                    <p>Solicitudes atendidas: <b>${i.solicitudes.toLocaleString("es-EC")}</b></p>
                    <p class="tenue small">contenedor ${esc(i.host ?? "")}</p>
                </div>`).join("") || `<p class="tenue">Aún no hay instancias registradas.</p>`;
            $("estado-bd").innerHTML = `<span class="punto verde"></span> PostgreSQL respondiendo`;
        } catch (e) {
            const err = e as ApiError;
            $("estado-bd").innerHTML = err.codigo === "BD_NO_DISPONIBLE"
                ? `<span class="punto rojo"></span> PostgreSQL NO disponible` : `<span class="punto rojo"></span> ${esc(mensajeDe(e))}`;
        }
        // Distribución observada por este navegador (últimas 60 respuestas)
        const conteo: Record<string, number> = {};
        instanciasVistas.forEach(x => { conteo[x] = (conteo[x] ?? 0) + 1; });
        const total = instanciasVistas.length || 1;
        $("balanceo").innerHTML = Object.keys(conteo).sort().map(k => `
            <div class="barra-fila"><span>${esc(k)}</span>
            <div class="barra-fondo"><div class="barra-valor" style="width:${(conteo[k] / total * 100).toFixed(0)}%"></div></div>
            <span>${conteo[k]}</span></div>`).join("");
    }

    async function cargarResumen(): Promise<void> {
        try {
            const r = await api<Resumen>("GET", "/api/admin/resumen");
            const kpi = (v: number, et: string): string => `<div class="kpi"><b>${v.toLocaleString("es-EC")}</b><span>${et}</span></div>`;
            $("kpis").innerHTML = kpi(r.pacientes, "pacientes") + kpi(r.medicos, "médicos") + kpi(r.turnos_libres, "turnos libres")
                + kpi(r.confirmadas, "citas confirmadas") + kpi(r.canceladas, "canceladas") + kpi(r.atendidas, "atendidas / no asistió")
                + kpi(r.en_lista_espera, "en lista de espera") + kpi(r.eventos_seguridad_24h, "eventos de seguridad (24 h)");
            const chequeo = (v: number, et: string): string =>
                `<li class="${v === 0 ? "ok" : "mal"}"><b>${v}</b> ${et} ${v === 0 ? "✔" : "✘"}</li>`;
            $("integridad").innerHTML = chequeo(r.turnos_duplicados, "turnos con más de una cita activa")
                + chequeo(r.citas_superpuestas, "pares de citas superpuestas para un mismo médico")
                + `<li class="${r.cuentas_bloqueadas === 0 ? "ok" : "alerta"}"><b>${r.cuentas_bloqueadas}</b> cuentas bloqueadas por fuerza bruta</li>`;
            const pi = r.citas_por_instancia;
            const max = Math.max(1, ...Object.values(pi));
            $("citas-instancia").innerHTML = Object.keys(pi).map(k => `
                <div class="barra-fila"><span>${esc(k)}</span>
                <div class="barra-fondo"><div class="barra-valor" style="width:${(pi[k] / max * 100).toFixed(0)}%"></div></div>
                <span>${pi[k]}</span></div>`).join("");
        } catch { /* el monitor ya muestra el estado */ }
    }

    async function cargarAuditoria(): Promise<void> {
        const filtro = $<HTMLSelectElement>("filtro-accion").value;
        try {
            const ev = await api<EventoAuditoria[]>("GET", `/api/admin/auditoria?limite=40${filtro ? "&accion=" + filtro : ""}`);
            $("tabla-auditoria").innerHTML = ev.map(e => `
                <tr class="ev-${e.accion.toLowerCase()}">
                    <td>${horaSeg(e.fecha)}</td><td><span class="accion">${esc(e.accion)}</span></td>
                    <td>${esc(e.email ?? "—")}</td><td>${esc(e.detalle ?? "")}</td>
                    <td><span class="chip">${esc(e.instancia)}</span></td><td class="tenue">${esc(e.ip ?? "")}</td>
                </tr>`).join("") || `<tr><td colspan="6" class="tenue">Sin eventos.</td></tr>`;
        } catch { /* reintenta en el próximo ciclo */ }
    }

    async function cargarCuentas(): Promise<void> {
        try {
            const cuentas = await api<CuentaIntentos[]>("GET", "/api/admin/cuentas");
            $("tabla-cuentas").innerHTML = cuentas.map(c => {
                const bloqueada = c.bloqueadoHasta !== null && esFuturo(c.bloqueadoHasta);
                return `<tr><td>${esc(c.nombre)}<br><small class="tenue">${esc(c.email)}</small></td>
                    <td>${c.intentosFallidos}</td>
                    <td>${bloqueada ? `<span class="estado estado-cancelada-fuerte">Bloqueada hasta ${hora(c.bloqueadoHasta as string)}</span>` : "Activa"}</td>
                    <td><button class="btn btn-sec btn-peq" data-desbloquear="${c.id}" type="button">Restablecer</button></td></tr>`;
            }).join("") || `<tr><td colspan="4" class="tenue">Ninguna cuenta con intentos fallidos.</td></tr>`;
            $("tabla-cuentas").querySelectorAll<HTMLButtonElement>("[data-desbloquear]").forEach(b =>
                b.addEventListener("click", async () => {
                    try { await api<void>("POST", `/api/admin/cuentas/${b.dataset.desbloquear}/desbloquear`); aviso("Cuenta restablecida.", "ok"); }
                    catch (e) { aviso(mensajeDe(e), "error"); }
                    await cargarCuentas();
                }));
        } catch { /* nada */ }
    }

    const fechaCitas = $<HTMLInputElement>("fecha-citas");
    fechaCitas.value = hoyIso(1);
    async function cargarCitasDia(): Promise<void> {
        try {
            const citas = await api<Cita[]>("GET", `/api/admin/citas?fecha=${fechaCitas.value}`);
            $("tabla-citas-dia").innerHTML = citas.map(c => `
                <tr><td>${hora(c.inicio)}</td><td>${esc(c.medicoNombre)}</td><td>${esc(c.pacienteNombre)}</td>
                <td>${estadoHtml(c.estado)}</td><td><span class="chip">${esc(c.instancia)}</span></td></tr>`).join("")
                || `<tr><td colspan="5" class="tenue">No hay citas ese día.</td></tr>`;
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }
    fechaCitas.addEventListener("change", () => void cargarCitasDia());

    const formMedico = $<HTMLFormElement>("form-medico");
    formMedico.addEventListener("submit", async ev => {
        ev.preventDefault();
        try {
            const m = await api<Medico>("POST", "/api/admin/medicos", datosFormulario(formMedico));
            aviso(`Médico ${m.nombre} creado. Ya puede iniciar sesión y publicar su agenda.`, "ok");
            formMedico.reset();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    });

    $("filtro-accion").addEventListener("change", () => void cargarAuditoria());
    void cargarInstancias(); void cargarResumen(); void cargarAuditoria(); void cargarCuentas(); void cargarCitasDia();
    cadaCierto(2000, cargarInstancias);
    cadaCierto(5000, async () => { await Promise.all([cargarResumen(), cargarAuditoria(), cargarCuentas()]); });
}

// ---------------------------------------------------------------------
// Arranque según la página
// ---------------------------------------------------------------------
const paginas: Record<string, () => void> = {
    login: paginaLogin,
    registro: paginaRegistro,
    paciente: paginaPaciente,
    medico: paginaMedico,
    admin: paginaAdmin,
};
paginas[document.body.dataset.pagina ?? ""]?.();
