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
        if (marcador) {
            marcador.textContent = instancia;
            const chip = marcador.closest<HTMLElement>(".chip-app");
            if (chip) { chip.classList.remove("flash"); void chip.offsetWidth; chip.classList.add("flash"); }
        }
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

const icono = (id: string): string => `<svg class="icono" aria-hidden="true"><use href="#${id}"/></svg>`;
const ICONO_AVISO = { ok: "i-check", error: "i-alerta", info: "i-info" } as const;

/** Iniciales para los avatares: "Dra. Ana Morales" -> "AM". */
const iniciales = (nombre: string): string =>
    nombre.replace(/^(Dra?|Lcda?)\.\s+/i, "").split(/\s+/).filter(Boolean).slice(0, 2)
        .map(p => p.charAt(0)).join("").toUpperCase();

function aviso(mensaje: string, tipo: "ok" | "error" | "info" = "info"): void {
    const div = document.createElement("div");
    div.className = `toast ${tipo}`;
    div.innerHTML = `${icono(ICONO_AVISO[tipo])}<span></span>`;
    (div.querySelector("span") as HTMLElement).textContent = mensaje;
    $("avisos").appendChild(div);
    setTimeout(() => div.remove(), 6500);
}

/** "viernes, 4 de diciembre" -> "Viernes, 4 de diciembre" (solo la primera letra). */
const capitalizar = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Aplica el ancho de cada barra desde JavaScript. La CSP (style-src 'self') bloquea
 * los atributos style="" escritos en el HTML, pero permite asignar element.style.
 */
function pintarBarras(contenedor: HTMLElement): void {
    contenedor.querySelectorAll<HTMLElement>(".barra-valor[data-pct]").forEach(b => {
        b.style.width = `${Math.min(100, Math.max(0, Number(b.dataset.pct)))}%`;
    });
}

/** Cambia el HTML solo si cambió: los refrescos periódicos no roban el foco del teclado. */
function pintar(id: string, html: string): void {
    const el = $(id);
    if (el.dataset.html !== html) { el.innerHTML = html; el.dataset.html = html; }
}

// ---------------------------------------------------------------------
// Esqueletos de carga: rayas que laten mientras llegan los datos y,
// cuando llegan, el contenido real aparece con un fundido suave.
// ---------------------------------------------------------------------
type Esqueleto = "tarjetas" | "tabla" | "lineas";

function htmlEsqueleto(tipo: Esqueleto, n: number, columnas: number, etiqueta: string): string {
    const raya = (c = "") => `<span class="esq-raya${c}"></span>`;
    const veces = (k: number, f: (i: number) => string) => Array.from({ length: k }, (_, i) => f(i)).join("");
    if (tipo === "tabla")
        return veces(n, i => `<tr class="esq-fila">${veces(columnas, j =>
            `<td>${i === 0 && j === 0 ? `<span class="sr">Cargando…</span>` : ""}${raya()}</td>`)}</tr>`);
    if (tipo === "tarjetas")
        return veces(n, i => `<div class="esq-tarjeta" aria-hidden="${i > 0}">${i === 0 ? `<span class="sr">Cargando…</span>` : ""}
            <span class="esq-circulo"></span>${raya(" larga")}${raya()}${raya(" corta")}</div>`);
    return veces(n, i => `<${etiqueta} class="esq-linea" aria-hidden="${i > 0}">${i === 0 ? `<span class="sr">Cargando…</span>` : ""}${raya(" larga")}${raya(" corta")}</${etiqueta}>`);
}

/** Pone esqueletos en los contenedores y revela el contenido la primera vez que cambia. */
function ponerEsqueletos(lista: [id: string, tipo: Esqueleto, n: number][]): void {
    const revelar = new MutationObserver(cambios => cambios.forEach(c => {
        const el = c.target as HTMLElement;
        if (!el.hasAttribute("data-esq") || el.querySelector(".esq-raya")) return;
        el.removeAttribute("data-esq");
        el.removeAttribute("aria-busy");
        el.classList.add("revela");
        el.addEventListener("animationend", () => el.classList.remove("revela"), { once: true });
    }));
    for (const [id, tipo, n] of lista) {
        const el = document.getElementById(id);
        if (!el) continue;
        const columnas = el.closest("table")?.querySelectorAll("thead th").length ?? 1;
        el.innerHTML = htmlEsqueleto(tipo, n, columnas, /^(UL|OL)$/.test(el.tagName) ? "li" : "div");
        el.setAttribute("data-esq", "");
        el.setAttribute("aria-busy", "true");
        revelar.observe(el, { childList: true });
    }
}

/** Pestaña de la barra que se desliza hasta la sección activa (aria-current). */
function pestanaDeslizante(nav: HTMLElement): void {
    const enlaces = [...nav.querySelectorAll<HTMLAnchorElement>("a")];
    const pestana = document.createElement("span");
    pestana.className = "nav-pestana";
    nav.classList.add("con-pestana");
    pestana.setAttribute("aria-hidden", "true");
    nav.prepend(pestana);
    const activo = () => enlaces.find(a => a.getAttribute("aria-current") === "page") ?? enlaces[0];
    const mover = (a: HTMLAnchorElement, animar: boolean) => {
        if (!animar) pestana.style.transition = "none";
        pestana.style.transform = `translate(${a.offsetLeft}px, ${a.offsetTop}px)`;
        pestana.style.width = `${a.offsetWidth}px`;
        pestana.style.height = `${a.offsetHeight}px`;
        if (!animar) { void pestana.offsetWidth; pestana.style.transition = ""; }
    };
    const elegir = (a: HTMLAnchorElement) => {
        enlaces.forEach(x => x === a ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current"));
        mover(a, true);
    };
    enlaces.forEach(a => a.addEventListener("click", () => elegir(a)));
    const inicial = enlaces.find(a => a.hash && a.hash === location.hash);
    if (inicial) enlaces.forEach(x => x === inicial ? x.setAttribute("aria-current", "page") : x.removeAttribute("aria-current"));
    requestAnimationFrame(() => mover(activo(), false));
    document.fonts.ready.then(() => mover(activo(), false));
    addEventListener("resize", () => mover(activo(), false));
}

const mensajeDe = (e: unknown): string => e instanceof Error ? e.message : String(e);

function exigirSesion(rol: Rol): Usuario | null {
    const u = Sesion.usuario();
    if (!u || !Sesion.token()) { location.href = "/login"; return null; }
    if (u.rol !== rol) { irSegunRol(u); return null; }
    const nombresRol: Record<Rol, string> = { PACIENTE: "Paciente", MEDICO: "Médico", ADMIN: "Administración" };
    const etiquetaRol = nombresRol[u.rol];
    // "Administración Consultorio" ya dice el rol: no repetirlo debajo
    $("usuario-actual").innerHTML = `${esc(u.nombre)}${u.nombre.includes(etiquetaRol) ? "" : `<span class="rol">${etiquetaRol}</span>`}`;
    $("usuario-ini").textContent = iniciales(u.nombre);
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

/** Botón del ojo: muestra u oculta la contraseña. */
function alternarClave(clave: HTMLInputElement, boton: HTMLButtonElement): void {
    boton.addEventListener("click", () => {
        const ver = clave.type === "password";
        clave.type = ver ? "text" : "password";
        boton.setAttribute("aria-pressed", String(ver));
        boton.setAttribute("aria-label", ver ? "Ocultar contraseña" : "Mostrar contraseña");
    });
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
    const email = form.elements.namedItem("email") as HTMLInputElement;
    const clave = form.elements.namedItem("password") as HTMLInputElement;
    const boton = $<HTMLButtonElement>("btn-ingresar");
    const error = $("error-login");

    form.addEventListener("submit", async ev => {
        ev.preventDefault();
        error.textContent = "";
        if (!email.value.trim() || !clave.value) {
            error.textContent = "Ingrese su correo y su contraseña.";
            (email.value.trim() ? clave : email).focus();
            return;
        }
        boton.disabled = true;
        boton.textContent = "Ingresando…";
        try {
            const t = await api<TokenResponse>("POST", "/api/auth/login", datosFormulario(form));
            Sesion.guardar(t);
            irSegunRol(t.usuario);
        } catch (e) {
            error.textContent = mensajeDe(e);
            boton.disabled = false;
            boton.textContent = "Ingresar";
        }
    });

    alternarClave(clave, $<HTMLButtonElement>("ver-clave"));

    // Cuentas de demostración: completan correo y contraseña
    const claveDemo = document.querySelector<HTMLElement>(".demos")?.dataset.clave ?? "";
    const cuentas = document.querySelectorAll<HTMLButtonElement>("[data-cuenta]");
    cuentas.forEach(b => b.addEventListener("click", () => {
        email.value = b.dataset.cuenta ?? "";
        clave.value = claveDemo;
        error.textContent = "";
        cuentas.forEach(x => x.setAttribute("aria-pressed", String(x === b)));
        boton.focus();
    }));
}

// ---------------------------------------------------------------------
// Página: registro
// ---------------------------------------------------------------------
function paginaRegistro(): void {
    const u = Sesion.usuario();
    if (u && Sesion.token()) { irSegunRol(u); return; }
    const form = $<HTMLFormElement>("form-registro");
    const campo = (n: string) => form.elements.namedItem(n) as HTMLInputElement;
    const nombre = campo("nombre"), email = campo("email"), telefono = campo("telefono"), clave = campo("password");
    const boton = $<HTMLButtonElement>("btn-registrar");
    const error = $("error-registro");
    alternarClave(clave, $<HTMLButtonElement>("ver-clave"));

    // Mismas reglas que valida el servidor (RegistroRequest)
    const largoOk = () => clave.value.length >= 8 && clave.value.length <= 72;
    const mezclaOk = () => /[A-Za-z]/.test(clave.value) && /\d/.test(clave.value);
    const requisitos = document.querySelectorAll<HTMLElement>("[data-req]");
    const pintarRequisitos = () => requisitos.forEach(li => {
        li.dataset.ok = String(li.dataset.req === "largo" ? largoOk() : mezclaOk());
    });
    clave.addEventListener("input", pintarRequisitos);

    /** Primer problema del formulario, con el campo que hay que corregir. */
    function problema(): [string, HTMLInputElement] | null {
        if (nombre.value.trim().length < 3) return ["Escriba su nombre completo.", nombre];
        if (!email.value.trim()) return ["Escriba su correo electrónico.", email];
        if (!email.validity.valid) return ["Revise el correo: debe tener la forma nombre@correo.com.", email];
        if (telefono.value.trim() && !/^[0-9+ ]{7,20}$/.test(telefono.value.trim()))
            return ["El teléfono solo puede tener números, entre 7 y 20 dígitos.", telefono];
        if (!largoOk() || !mezclaOk()) return ["La contraseña necesita al menos 8 caracteres, con letras y números.", clave];
        return null;
    }

    form.addEventListener("input", ev => {
        (ev.target as HTMLElement).removeAttribute("aria-invalid");
        if (error.textContent) error.textContent = "";
    });

    form.addEventListener("submit", async ev => {
        ev.preventDefault();
        error.textContent = "";
        const p = problema();
        if (p) {
            error.textContent = p[0];
            p[1].setAttribute("aria-invalid", "true");
            p[1].focus();
            pintarRequisitos();
            return;
        }
        boton.disabled = true;
        boton.textContent = "Creando cuenta…";
        try {
            const datos = datosFormulario(form);
            datos.nombre = datos.nombre.trim();
            datos.email = datos.email.trim();
            datos.telefono = datos.telefono.trim();
            const t = await api<TokenResponse>("POST", "/api/auth/registro", datos);
            Sesion.guardar(t);
            irSegunRol(t.usuario);
        } catch (e) {
            error.textContent = mensajeDe(e);
            boton.disabled = false;
            boton.textContent = "Crear cuenta";
        }
    });
}

// ---------------------------------------------------------------------
// Página: paciente
// ---------------------------------------------------------------------
type Casilla = { id: number; inicio: string; tipo: "libre" | "mia" | "recien"; entra?: boolean };

function paginaPaciente(): void {
    if (!exigirSesion("PACIENTE")) return;
    ponerEsqueletos([["lista-medicos", "tarjetas", 4], ["tabla-citas", "tabla", 3], ["lista-espera", "lineas", 2]]);
    let medicos: Medico[] = [];
    let proximo = new Map<number, string>();      // médico -> inicio de su próximo turno libre
    let filtro = "Todas";
    let medicoActual: Medico | null = null;
    let turnos: Turno[] = [];
    let medicoDeTurnos = 0;
    let diaElegido = "";
    let misCitas: Cita[] = [];
    let turnoElegido: Turno | null = null;
    let reprogramando: Cita | null = null;
    let cancelando: Cita | null = null;
    let htmlDias = "";
    let htmlTurnos = "";
    // Turnos que desaparecieron entre dos lecturas: otro paciente los reservó
    const recienTomados = new Map<number, { turno: Turno; hasta: number; visto: boolean }>();
    const propios = new Set<number>();            // turnos que este paciente acaba de reservar
    const dialogo = $<HTMLDialogElement>("dialogo-reserva");
    const dlgCancelar = $<HTMLDialogElement>("dialogo-cancelar");

    const cap = capitalizar;
    const fmtCorto = new Intl.DateTimeFormat("es-EC", { weekday: "short", day: "numeric" });
    const fmtMes = new Intl.DateTimeFormat("es-EC", { month: "long" });
    const corto = (d: Date): string => cap(fmtCorto.format(d).replace(".", ""));
    const largo = (iso: string): string => cap(fechaLarga(iso));
    const diaDe = (iso: string): string => iso.substring(0, 10);
    const alMediodia = (dia: string): string => `${dia}T12:00:00`;

    function diasHabiles(n: number): string[] {
        const out: string[] = [];
        const d = new Date(); d.setHours(12, 0, 0, 0);
        while (out.length < n) {
            if (d.getDay() !== 0 && d.getDay() !== 6) out.push(isoDia(d));
            d.setDate(d.getDate() + 1);
        }
        return out;
    }

    // ---------- Especialidades y médicos ----------
    function renderFiltros(): void {
        const especialidades = [...new Set(medicos.map(m => m.especialidad))];
        $("filtros").innerHTML = (especialidades.length > 1 ? ["Todas", ...especialidades] : []).map(f =>
            `<button class="filtro" type="button" data-filtro="${esc(f)}" aria-pressed="${f === filtro}">${esc(f)}</button>`).join("");
    }

    function renderMedicos(): void {
        const visibles = medicos.filter(m => filtro === "Todas" || m.especialidad === filtro);
        $("lista-medicos").innerHTML = visibles.map(m => {
            const prox = proximo.get(m.id);
            const libres = m.turnosDisponibles;
            return `
            <article class="medico"${medicoActual?.id === m.id ? ` aria-current="true"` : ""}>
                <span class="elegido">Elegido</span>
                <div class="cara">
                    <div class="avatar" aria-hidden="true">${esc(iniciales(m.nombre))}</div>
                    <p class="especialidad">${esc(m.especialidad)}</p>
                    <h3 class="nombre">${esc(m.nombre)}</h3>
                    ${m.consultorio ? `<p class="dato">${icono("i-lugar")}Consultorio ${esc(m.consultorio)}</p>` : ""}
                    <p class="libres num${libres ? "" : " sin"}">${libres ? `${libres} horarios libres` : "Sin horarios libres"}</p>
                    <div class="accion"><button class="pildora" type="button" data-medico="${m.id}">${icono("i-cal")}Agendar cita</button></div>
                </div>
                <div class="reverso" aria-hidden="true">
                    <p class="especialidad">${esc(m.especialidad)}</p>
                    <p class="nombre">${esc(m.nombre)}</p>
                    <dl>
                        <div><dt>Próximo horario libre</dt><dd class="num">${prox ? `${corto(new Date(prox))} · ${hora(prox)}` : "Sin horarios"}</dd></div>
                        <div><dt>Consultorio</dt><dd>${esc(m.consultorio || "—")}</dd></div>
                        <div><dt>Horarios libres</dt><dd class="num">${libres}</dd></div>
                    </dl>
                    <div class="accion"><button class="pildora blanca" type="button" tabindex="-1" data-medico="${m.id}">${icono("i-cal")}Agendar cita</button></div>
                </div>
            </article>`;
        }).join("") || `<p class="cargando tenue">No hay médicos de esa especialidad.</p>`;
    }

    async function cargarMedicos(): Promise<void> {
        try {
            medicos = await api<Medico[]>("GET", "/api/medicos");
            const primeros = await Promise.all(medicos.map(m =>
                api<Turno[]>("GET", `/api/medicos/${m.id}/turnos-disponibles`)
                    .then(ts => [m.id, ts[0]?.inicio] as const)
                    .catch(() => [m.id, undefined] as const)));
            proximo = new Map(primeros.filter(([, i]) => i).map(([id, i]) => [id, i as string]));
            if (medicoActual) medicoActual = medicos.find(m => m.id === medicoActual?.id) ?? medicoActual;
            renderFiltros();
            renderMedicos();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    $("filtros").addEventListener("click", ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-filtro]");
        if (!b) return;
        filtro = b.dataset.filtro ?? "Todas";
        renderFiltros();
        renderMedicos();
    });
    $("lista-medicos").addEventListener("click", ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-medico]");
        if (b) elegirMedico(Number(b.dataset.medico), true);
    });

    function elegirMedico(id: number, desplazar: boolean): void {
        const m = medicos.find(x => x.id === id);
        if (!m) return;
        if (medicoActual?.id !== id) { diaElegido = ""; htmlDias = ""; htmlTurnos = ""; }
        medicoActual = m;
        renderMedicos();
        $("seccion-turnos").classList.remove("oculto");
        void cargarTurnos().then(() => {
            if (!desplazar) return;
            $("seccion-turnos").scrollIntoView({ behavior: "smooth", block: "start" });
            $("lista-turnos").querySelector<HTMLButtonElement>(".hora:not(:disabled)")?.focus({ preventScroll: true });
        });
    }

    // ---------- Días y horarios (se refrescan solos cada 5 s) ----------
    async function cargarTurnos(): Promise<void> {
        const m = medicoActual;
        if (!m) return;
        try {
            const nuevos = await api<Turno[]>("GET", `/api/medicos/${m.id}/turnos-disponibles`);
            if (medicoActual?.id !== m.id) return;            // cambió de médico mientras llegaba
            const ids = new Set(nuevos.map(t => t.id));
            const ahora = Date.now();
            if (medicoDeTurnos === m.id) {
                turnos.forEach(t => {
                    if (!ids.has(t.id) && !propios.has(t.id) && new Date(t.inicio).getTime() > ahora && !recienTomados.has(t.id)) {
                        recienTomados.set(t.id, { turno: t, hasta: ahora + 12000, visto: false });
                    }
                });
            } else {
                recienTomados.clear();
            }
            recienTomados.forEach((r, id) => { if (r.hasta < ahora || ids.has(id) || r.turno.medicoId !== m.id) recienTomados.delete(id); });
            turnos = nuevos;
            medicoDeTurnos = m.id;
            $("actualizado").textContent = `Actualizado a las ${horaSeg(new Date().toISOString())}`;
            renderTurnos();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    function renderTurnos(): void {
        const m = medicoActual;
        if (!m) return;
        $("avatar-elegido").textContent = iniciales(m.nombre);
        $("medico-elegido").textContent = m.nombre;
        $("detalle-elegido").textContent = [m.especialidad, m.consultorio ? `Consultorio ${m.consultorio}` : ""].filter(Boolean).join(" · ");

        const porDia = new Map<string, Turno[]>();
        turnos.forEach(t => { const k = diaDe(t.inicio); porDia.set(k, [...(porDia.get(k) ?? []), t]); });
        const dias = [...new Set([...diasHabiles(10), ...porDia.keys()])].sort();
        if (!diaElegido || !dias.includes(diaElegido)) diaElegido = dias.find(d => porDia.has(d)) ?? dias[0];

        const nuevoDias = dias.map(k => {
            const n = porDia.get(k)?.length ?? 0;
            const d = new Date(alMediodia(k));
            return `<button class="dia" type="button" role="tab" data-dia="${k}" aria-selected="${k === diaElegido}">` +
                `<b>${corto(d)} <span class="sr">de ${fmtMes.format(d)}</span></b>` +
                `<small class="num">${n ? `${n} libres` : "Sin horarios"}</small></button>`;
        }).join("");
        if (nuevoDias !== htmlDias) { $("lista-dias").innerHTML = nuevoDias; htmlDias = nuevoDias; }

        // Casillas del día: libres + la propia + las que otro paciente acaba de tomar
        const casillas = new Map<number, Casilla>();
        recienTomados.forEach(r => {
            if (diaDe(r.turno.inicio) !== diaElegido) return;
            casillas.set(r.turno.id, { id: r.turno.id, inicio: r.turno.inicio, tipo: "recien", entra: !r.visto });
            r.visto = true;
        });
        misCitas.filter(c => c.estado === "CONFIRMADA" && c.medicoId === m.id && diaDe(c.inicio) === diaElegido)
            .forEach(c => casillas.set(c.turnoId, { id: c.turnoId, inicio: c.inicio, tipo: "mia" }));
        (porDia.get(diaElegido) ?? []).forEach(t => casillas.set(t.id, { id: t.id, inicio: t.inicio, tipo: "libre" }));
        const orden = [...casillas.values()].sort((a, b) => a.inicio.localeCompare(b.inicio));

        const boton = (c: Casilla): string => {
            const h = hora(c.inicio);
            if (c.tipo === "libre") {
                return `<button class="hora" type="button" data-turno="${c.id}" aria-label="Reservar a las ${h}"><span>${h}</span></button>`;
            }
            const txt = c.tipo === "mia" ? "Su cita" : "Recién tomado";
            return `<button class="hora ${c.tipo}${c.entra ? " entra" : ""}" type="button" disabled aria-label="${h}, ${txt}"><span>${h}</span><small>${txt}</small></button>`;
        };
        const franjas: [string, Casilla[]][] = [
            ["Mañana", orden.filter(c => new Date(c.inicio).getHours() < 12)],
            ["Tarde", orden.filter(c => new Date(c.inicio).getHours() >= 12)],
        ];
        const nuevoTurnos = franjas.filter(([, cs]) => cs.length).map(([titulo, cs]) =>
            `<div class="franja"><h3>${titulo}</h3><div class="horas">${cs.map(boton).join("")}</div></div>`).join("")
            || `<p class="sin-turnos">Este día no tiene horarios libres. Elija otro día o pida que le avisemos si se libera uno.</p>`;
        if (nuevoTurnos !== htmlTurnos) { $("lista-turnos").innerHTML = nuevoTurnos; htmlTurnos = nuevoTurnos; }

        $("texto-espera").textContent = `¿No le sirve ningún horario del ${fechaLarga(alMediodia(diaElegido))}? Le avisamos si se libera uno.`;
    }

    $("lista-dias").addEventListener("click", ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-dia]");
        if (!b) return;
        diaElegido = b.dataset.dia ?? "";
        renderTurnos();
    });
    $("lista-turnos").addEventListener("click", ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-turno]");
        if (b) abrirConfirmacion(Number(b.dataset.turno));
    });

    // ---------- Confirmar reserva o reprogramación ----------
    function abrirConfirmacion(turnoId: number): void {
        turnoElegido = turnos.find(t => t.id === turnoId) ?? null;
        const m = medicoActual;
        if (!turnoElegido || !m) return;
        let html = `<span class="hora-grande">${hora(turnoElegido.inicio)}</span>` +
            `<b>${esc(largo(turnoElegido.inicio))}</b>` +
            `<span>${esc(m.nombre)}${m.consultorio ? ` · <span class="sin-corte">Consultorio ${esc(m.consultorio)}</span>` : ""}</span>`;
        if (reprogramando) {
            html += `<span class="antes">Reemplaza su cita del ${esc(fechaLarga(reprogramando.inicio))} a las ${hora(reprogramando.inicio)}.</span>`;
        }
        $("titulo-dialogo").textContent = reprogramando ? "Confirme el nuevo horario" : "Confirme su cita";
        $("detalle-reserva").innerHTML = html;
        $("campo-motivo").classList.toggle("oculto", reprogramando !== null);
        $("nota-reprogramar").classList.toggle("oculto", reprogramando === null);
        $("btn-confirmar").innerHTML = `${icono("i-check")}${reprogramando ? "Reprogramar" : "Confirmar cita"}`;
        $<HTMLFormElement>("form-reserva").reset();
        dialogo.returnValue = "";
        dialogo.showModal();
    }

    dialogo.addEventListener("close", async () => {
        const t = turnoElegido;
        if (dialogo.returnValue !== "confirmar" || !t) return;
        const motivo = String(new FormData($<HTMLFormElement>("form-reserva")).get("motivo") ?? "").trim() || null;
        try {
            if (reprogramando) {
                const c = await api<Cita>("PATCH", `/api/citas/${reprogramando.id}/reprogramar`, { turnoId: t.id });
                propios.add(t.id);
                aviso(`Listo. Su cita pasó al ${fechaLarga(c.inicio)} a las ${hora(c.inicio)}.`, "ok");
                terminarReprogramacion();
            } else {
                const c = await api<Cita>("POST", "/api/citas", { turnoId: t.id, motivo });
                propios.add(t.id);
                aviso(`Listo. Su cita quedó confirmada para el ${fechaLarga(c.inicio)} a las ${hora(c.inicio)}. La registró ${c.instancia}.`, "ok");
            }
        } catch (e) {
            if (e instanceof ApiError && e.codigo === "TURNO_OCUPADO") {
                recienTomados.set(t.id, { turno: t, hasta: Date.now() + 12000, visto: false });
                aviso("Lo sentimos, otro paciente acaba de reservar ese horario. Elija otro.", "error");
            } else {
                aviso(mensajeDe(e), "error");
            }
        }
        await refrescarTodo();
    });

    // ---------- Reprogramación ----------
    function iniciarReprogramacion(c: Cita): void {
        reprogramando = c;
        $("banner-reprogramar").classList.remove("oculto");
        $("texto-reprogramar").innerHTML =
            `Está cambiando su cita con <b>${esc(c.medicoNombre)}</b> del ${esc(fechaLarga(c.inicio))} a las ${hora(c.inicio)}. Elija el nuevo horario.`;
        filtro = "Todas";
        renderFiltros();
        elegirMedico(c.medicoId, true);
    }
    function terminarReprogramacion(): void {
        reprogramando = null;
        $("banner-reprogramar").classList.add("oculto");
    }
    $("btn-cancelar-reprogramar").addEventListener("click", terminarReprogramacion);

    // ---------- Mis citas ----------
    async function cargarCitas(): Promise<void> {
        try {
            misCitas = await api<Cita[]>("GET", "/api/citas/mias");
            const vigente = (c: Cita): boolean => c.estado === "CONFIRMADA" && esFuturo(c.inicio);
            const orden = [...misCitas].sort((a, b) =>
                Number(vigente(b)) - Number(vigente(a))
                || (vigente(a) ? a.inicio.localeCompare(b.inicio) : b.inicio.localeCompare(a.inicio)));
            $("tabla-citas").innerHTML = orden.length === 0
                ? `<tr><td colspan="6" class="vacia">Aún no tiene citas. Elija un médico arriba para agendar la primera.</td></tr>`
                : orden.map(c => `
                <tr class="${vigente(c) ? "" : "pasada"}">
                    <td class="fecha"><b class="num">${esc(largo(c.inicio))}</b><span class="num">${hora(c.inicio)}${c.consultorio ? ` · Consultorio ${esc(c.consultorio)}` : ""}</span></td>
                    <td data-label="Médico"><div class="medico-celda">${esc(c.medicoNombre)}<span>${esc(c.especialidad)}</span></div></td>
                    <td data-label="Estado">${estadoHtml(c.estado)}${c.reprogramadaDesde ? ` <small class="tenue">reprogramada</small>` : ""}</td>
                    <td data-label="Motivo">${c.motivo ? esc(c.motivo) : "—"}</td>
                    <td data-label="Registrada por"><span class="chip-app">${icono("i-servidor")}${esc(c.instancia)}</span></td>
                    <td class="acciones-celda">${vigente(c) ? `
                        <button class="pildora borde chica" data-reprogramar="${c.id}" type="button">Reprogramar</button>
                        <button class="pildora borde chica" data-cancelar="${c.id}" type="button">Cancelar</button>` : ""}</td>
                </tr>`).join("");
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    $("tabla-citas").addEventListener("click", ev => {
        const el = ev.target as HTMLElement;
        const rep = el.closest<HTMLButtonElement>("[data-reprogramar]");
        const can = el.closest<HTMLButtonElement>("[data-cancelar]");
        const cita = (id: string | undefined): Cita | undefined => misCitas.find(x => x.id === Number(id));
        if (rep) { const c = cita(rep.dataset.reprogramar); if (c) iniciarReprogramacion(c); }
        if (can) { const c = cita(can.dataset.cancelar); if (c) pedirCancelar(c); }
    });

    function pedirCancelar(c: Cita): void {
        cancelando = c;
        $("texto-cancelar").textContent =
            `${largo(c.inicio)} a las ${hora(c.inicio)} con ${c.medicoNombre}. El horario quedará libre para otro paciente.`;
        dlgCancelar.returnValue = "";
        dlgCancelar.showModal();
    }
    dlgCancelar.addEventListener("close", async () => {
        const c = cancelando;
        cancelando = null;
        if (dlgCancelar.returnValue !== "si" || !c) return;
        try {
            await api<Cita>("PATCH", `/api/citas/${c.id}/cancelar`);
            aviso("Su cita fue cancelada. El horario quedó libre.", "ok");
            if (reprogramando?.id === c.id) terminarReprogramacion();
        } catch (e) { aviso(mensajeDe(e), "error"); }
        await refrescarTodo();
    });

    // ---------- Lista de espera ----------
    async function cargarEsperas(): Promise<void> {
        try {
            const esperas = await api<ListaEspera[]>("GET", "/api/lista-espera/mias");
            $("lista-espera").innerHTML = esperas.length === 0
                ? `<li class="vacio">No está esperando ningún horario. Si un día no le sirve, use «Avisarme si se libera».</li>`
                : esperas.map(e => `
                <li>${icono("i-campana")}<span><b>${esc(e.medicoNombre)}</b> · ${esc(largo(alMediodia(e.fecha)))}</span>
                    <span class="${e.turnosLibres > 0 ? "hay" : "tenue"}">${e.turnosLibres > 0 ? `${e.turnosLibres} libres ahora` : "Sin horarios libres por ahora"}</span>
                    <button class="pildora borde chica" data-salir="${e.id}" type="button">Salir de la lista</button></li>`).join("");
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }
    $("lista-espera").addEventListener("click", async ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-salir]");
        if (!b) return;
        try { await api<void>("DELETE", `/api/lista-espera/${b.dataset.salir}`); await cargarEsperas(); }
        catch (e) { aviso(mensajeDe(e), "error"); }
    });

    $("btn-espera").addEventListener("click", async () => {
        if (!medicoActual || !diaElegido) return;
        try {
            await api<ListaEspera>("POST", "/api/lista-espera", { medicoId: medicoActual.id, fecha: diaElegido });
            aviso(`Listo. Le avisaremos si se libera un horario el ${fechaLarga(alMediodia(diaElegido))}.`, "ok");
            await cargarEsperas();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    });

    // ---------- Avisos (campana) ----------
    let noLeidasPrevias = -1;
    async function cargarNotificaciones(): Promise<void> {
        try {
            const n = await api<Notificaciones>("GET", "/api/notificaciones");
            $("btn-notif").classList.remove("oculto");
            $("notif-count").textContent = n.noLeidas > 0 ? String(n.noLeidas) : "";
            $("notif-count").classList.toggle("oculto", n.noLeidas === 0);
            $("panel-notif-lista").innerHTML = n.items.length === 0
                ? `<p class="vacio-pop">No tiene avisos.</p>`
                : n.items.map(i => `<div class="aviso-item${i.leida ? "" : " nuevo"}">${icono("i-campana")}<div>
                    <p>${esc(i.mensaje)}</p><time>${esc(fecha(i.creadaEn))} · ${hora(i.creadaEn)}</time></div></div>`).join("");
            if (noLeidasPrevias >= 0 && n.noLeidas > noLeidasPrevias && n.items[0]) aviso(n.items[0].mensaje, "info");
            noLeidasPrevias = n.noLeidas;
        } catch { /* silencioso */ }
    }
    const campana = $("btn-notif");
    const panelNotif = $("panel-notif");
    const mostrarPanel = (ver: boolean): void => {
        panelNotif.classList.toggle("oculto", !ver);
        campana.setAttribute("aria-expanded", String(ver));
    };
    campana.addEventListener("click", ev => { ev.stopPropagation(); mostrarPanel(panelNotif.classList.contains("oculto")); });
    document.addEventListener("click", ev => {
        if (!panelNotif.classList.contains("oculto") && !panelNotif.contains(ev.target as Node)) mostrarPanel(false);
    });
    document.addEventListener("keydown", ev => {
        if (ev.key === "Escape" && !panelNotif.classList.contains("oculto")) { mostrarPanel(false); campana.focus(); }
    });
    $("btn-leidas").addEventListener("click", async () => {
        try { await api<void>("PATCH", "/api/notificaciones/leidas"); await cargarNotificaciones(); }
        catch (e) { aviso(mensajeDe(e), "error"); }
    });

    // Sección activa en la barra: la pestaña se desliza hasta ella
    const nav = document.querySelector<HTMLElement>(".nav");
    if (nav) pestanaDeslizante(nav);

    async function refrescarTodo(): Promise<void> {
        await Promise.all([cargarMedicos(), cargarCitas(), cargarEsperas()]);
        await cargarTurnos();
    }

    $("btn-refrescar").addEventListener("click", () => void cargarCitas());
    void (async () => {
        await Promise.all([cargarMedicos(), cargarCitas(), cargarEsperas()]);
        const primero = medicos.find(m => m.turnosDisponibles > 0) ?? medicos[0];
        if (primero && !medicoActual) elegirMedico(primero.id, false);
    })();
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
    ponerEsqueletos([["lista-agenda", "lineas", 6]]);
    const fechaAgenda = $<HTMLInputElement>("fecha-agenda");
    fechaAgenda.value = hoyIso();
    const formTurnos = $<HTMLFormElement>("form-turnos");
    (formTurnos.elements.namedItem("fecha") as HTMLInputElement).value = hoyIso(1);
    const dlgCancelar = $<HTMLDialogElement>("dialogo-cancelar");
    let items: AgendaItem[] = [];
    let cancelando: AgendaItem | null = null;

    const estadoDe = (i: AgendaItem): string => i.estadoCita ?? (i.bloqueado ? "BLOQUEADO" : "LIBRE");
    const LEYENDA: [string, string][] = [
        ["CONFIRMADA", "confirmadas"], ["ATENDIDA", "atendidas"], ["NO_ASISTIO", "no asistió"],
        ["LIBRE", "libres"], ["BLOQUEADO", "bloqueados"],
    ];

    async function accion(promesa: Promise<unknown>, ok: string): Promise<void> {
        try { await promesa; aviso(ok, "ok"); } catch (e) { aviso(mensajeDe(e), "error"); }
        await cargarAgenda();
    }

    async function cargarAgenda(): Promise<void> {
        const dia = fechaAgenda.value;
        if (!dia) return;
        try {
            const datos = await api<AgendaItem[]>("GET", `/api/medico/agenda?fecha=${dia}`);
            if (dia !== fechaAgenda.value) return;              // cambió de día mientras llegaba
            items = datos;
            $("titulo-dia").textContent = capitalizar(fechaLarga(`${dia}T12:00:00`)) + (dia === hoyIso() ? " · hoy" : "");
            $("actualizado-agenda").textContent = `Actualizado a las ${horaSeg(new Date().toISOString())}`;
            renderAgenda();
        } catch (e) { aviso(mensajeDe(e), "error"); }
    }

    function renderAgenda(): void {
        const cuenta = (e: string): number => items.filter(i => estadoDe(i) === e).length;
        pintar("resumen-agenda", items.length === 0 ? "" : LEYENDA.map(([e, et]) =>
            `<span class="leyenda"><i class="seg ${e.toLowerCase()}"></i><b class="num">${cuenta(e)}</b> ${et}</span>`).join(""));

        // El día de un vistazo: un segmento por turno, en orden
        pintar("linea-dia", items.length === 0 ? "" :
            `<div class="segmentos">${items.map(i => `<span class="seg ${estadoDe(i).toLowerCase()}"></span>`).join("")}</div>` +
            `<div class="extremos num"><span>${hora(items[0].inicio)}</span><span>${hora(items[items.length - 1].fin)}</span></div>`);

        const ahora = Date.now();
        const confirmada = (i: AgendaItem): boolean => i.estadoCita === "CONFIRMADA";
        const enCurso = items.find(i => confirmada(i) && new Date(i.inicio).getTime() <= ahora && new Date(i.fin).getTime() > ahora);
        const siguiente = items.find(i => confirmada(i) && new Date(i.inicio).getTime() > ahora);

        const fila = (i: AgendaItem): string => {
            const e = estadoDe(i);
            const pasado = !esFuturo(i.fin);
            const marca = i === enCurso ? "Ahora" : i === siguiente ? "Siguiente" : "";
            let acciones = "";
            if (confirmada(i) && !esFuturo(i.inicio)) {
                acciones = `<button class="pildora chica" data-atencion="ATENDIDA" data-cita="${i.citaId}" type="button">${icono("i-check")}Atendida</button>` +
                    `<button class="pildora borde chica" data-atencion="NO_ASISTIO" data-cita="${i.citaId}" type="button">No asistió</button>`;
            } else if (confirmada(i)) {
                acciones = `<button class="pildora borde chica rojo" data-cancelar="${i.turnoId}" type="button">Cancelar cita</button>`;
            } else if (!i.ocupado && esFuturo(i.inicio)) {
                acciones = `<button class="pildora borde chica" data-bloqueo="${!i.bloqueado}" data-turno="${i.turnoId}" type="button">` +
                    `${icono(i.bloqueado ? "i-abierto" : "i-candado")}${i.bloqueado ? "Desbloquear" : "Bloquear"}</button>`;
            }
            const conPaciente = i.pacienteNombre !== null;
            const titulo = conPaciente ? esc(i.pacienteNombre) : e === "BLOQUEADO" ? "Bloqueado" : "Libre";
            const datos = conPaciente
                ? (i.pacienteTelefono ? `<span>${icono("i-telefono")}${esc(i.pacienteTelefono)}</span>` : "") +
                  (i.motivo ? `<span>${esc(i.motivo)}</span>` : "")
                : `<span>${e === "BLOQUEADO" ? "No se ofrece a los pacientes" : pasado ? "Nadie lo reservó" : "Disponible para reservar"}</span>`;
            return `
            <li class="turno-fila ${e.toLowerCase()}${marca ? " destacado" : ""}${pasado ? " pasado" : ""}">
                <div class="t-hora num"><b>${hora(i.inicio)}</b><span>${hora(i.fin)}</span></div>
                <div class="t-cuerpo">
                    <div class="t-info">
                        <p class="t-nombre">${e === "BLOQUEADO" ? icono("i-candado") : ""}${titulo}${marca ? `<span class="marca-tiempo">${marca}</span>` : ""}</p>
                        <p class="t-datos">${datos}</p>
                    </div>
                    ${conPaciente ? estadoHtml(e) : ""}
                    ${acciones ? `<div class="t-acciones">${acciones}</div>` : ""}
                </div>
            </li>`;
        };
        pintar("lista-agenda", items.length === 0
            ? `<li class="agenda-vacia">No hay turnos publicados para este día. Puede publicarlos abajo.</li>`
            : items.map(fila).join(""));
    }

    $("lista-agenda").addEventListener("click", ev => {
        const el = ev.target as HTMLElement;
        const atencion = el.closest<HTMLButtonElement>("[data-atencion]");
        const cancelar = el.closest<HTMLButtonElement>("[data-cancelar]");
        const bloqueo = el.closest<HTMLButtonElement>("[data-bloqueo]");
        if (atencion) {
            const asistio = atencion.dataset.atencion === "ATENDIDA";
            void accion(api("PATCH", `/api/medico/citas/${atencion.dataset.cita}/atencion`, { estado: atencion.dataset.atencion }),
                asistio ? "Cita marcada como atendida." : "Cita marcada como «no asistió».");
        }
        if (cancelar) {
            cancelando = items.find(i => i.turnoId === Number(cancelar.dataset.cancelar)) ?? null;
            if (!cancelando) return;
            $("texto-cancelar").textContent = `${cancelando.pacienteNombre ?? "Paciente"} · ${hora(cancelando.inicio)}. ` +
                "El horario quedará libre y se avisará a quienes esperan un turno ese día.";
            dlgCancelar.returnValue = "";
            dlgCancelar.showModal();
        }
        if (bloqueo) {
            const bloquear = bloqueo.dataset.bloqueo === "true";
            void accion(api("PATCH", `/api/medico/turnos/${bloqueo.dataset.turno}/bloqueo`, { bloqueado: bloquear }),
                bloquear ? "Turno bloqueado: ya no se ofrece a los pacientes." : "Turno disponible de nuevo.");
        }
    });
    dlgCancelar.addEventListener("close", () => {
        const c = cancelando;
        cancelando = null;
        if (dlgCancelar.returnValue !== "si" || !c?.citaId) return;
        void accion(api("PATCH", `/api/medico/citas/${c.citaId}/cancelar`), "Cita cancelada; el turno quedó libre.");
    });

    // ---------- Publicar turnos, con vista previa ----------
    const minutosDe = (hhmm: string): number => { const [h, m] = hhmm.split(":").map(Number); return h * 60 + m; };
    function vistaPrevia(): void {
        const d = datosFormulario(formTurnos);
        const dur = Number(d.duracionMinutos);
        const rango = d.desde && d.hasta ? minutosDe(d.hasta) - minutosDe(d.desde) : 0;
        const n = dur > 0 && rango > 0 ? Math.floor(rango / dur) : 0;
        $("vista-previa").textContent = !d.fecha ? "Elija la fecha."
            : n === 0 ? "Revise el horario: la hora final debe ser posterior a la inicial y caber al menos un turno."
            : `Se publicarán ${n} ${n === 1 ? "turno" : "turnos"} de ${dur} min el ${fechaLarga(`${d.fecha}T12:00:00`)}, de ${d.desde} a ${d.hasta}.`;
    }
    formTurnos.addEventListener("input", vistaPrevia);
    vistaPrevia();

    formTurnos.addEventListener("submit", async ev => {
        ev.preventDefault();
        const d = datosFormulario(formTurnos);
        const boton = $<HTMLButtonElement>("btn-publicar");
        boton.disabled = true;
        try {
            const creados = await api<Turno[]>("POST", "/api/medico/turnos", { ...d, duracionMinutos: Number(d.duracionMinutos) });
            aviso(`Se publicaron ${creados.length} turnos para el ${fechaLarga(`${d.fecha}T12:00:00`)}.`, "ok");
            fechaAgenda.value = d.fecha;
            await cargarAgenda();
        } catch (e) { aviso(mensajeDe(e), "error"); }
        finally { boton.disabled = false; }
    });

    const irA = (dia: string): void => { fechaAgenda.value = dia; void cargarAgenda(); };
    $("dia-anterior").addEventListener("click", () => irA(sumarDias(fechaAgenda.value, -1)));
    $("dia-siguiente").addEventListener("click", () => irA(sumarDias(fechaAgenda.value, 1)));
    $("dia-hoy").addEventListener("click", () => irA(hoyIso()));
    fechaAgenda.addEventListener("change", () => void cargarAgenda());
    void cargarAgenda();
    cadaCierto(10000, async () => { if (!dlgCancelar.open) await cargarAgenda(); });
}

// ---------------------------------------------------------------------
// Página: administración (monitor del sistema distribuido)
// ---------------------------------------------------------------------
function paginaAdmin(): void {
    if (!exigirSesion("ADMIN")) return;
    ponerEsqueletos([["monitor", "tarjetas", 3], ["balanceo", "lineas", 3], ["citas-instancia", "lineas", 3],
        ["integridad", "lineas", 3], ["kpis", "lineas", 4], ["tabla-auditoria", "tabla", 8],
        ["tabla-cuentas", "tabla", 2], ["tabla-citas-dia", "tabla", 4]]);

    const barras = (datos: [string, number][], base: number): string => datos.map(([k, v]) => `
        <div class="barra-fila"><span>${esc(k)}</span>
            <div class="barra-fondo"><div class="barra-valor" data-pct="${(v / base * 100).toFixed(0)}"></div></div>
            <span class="num">${v}</span></div>`).join("");

    async function cargarInstancias(): Promise<void> {
        try {
            const lista = await api<Instancia[]>("GET", "/api/admin/instancias");
            const activas = lista.filter(i => i.estado === "ACTIVA").length;
            $("monitor").innerHTML = lista.map(i => {
                const viva = i.estado === "ACTIVA";
                return `
                <article class="replica ${viva ? "viva" : "caida"}">
                    <div class="replica-cab">
                        <span class="latido" aria-hidden="true"></span>
                        <h3>${esc(i.id)}</h3>
                        <span class="estado ${viva ? "estado-activa" : "estado-cancelada-fuerte"}">${viva ? "Activa" : "Sin respuesta"}</span>
                    </div>
                    <dl>
                        <div><dt>Último latido</dt><dd>hace ${i.segundosDesdeLatido.toFixed(1)} s</dd></div>
                        <div><dt>${viva ? "En línea desde hace" : "Estado"}</dt><dd>${viva ? duracion(i.segundosActiva) : "Nginx la retiró"}</dd></div>
                        <div><dt>Solicitudes atendidas</dt><dd>${i.solicitudes.toLocaleString("es-EC")}</dd></div>
                    </dl>
                    <p class="contenedor-id">contenedor ${esc(i.host ?? "")}</p>
                </article>`;
            }).join("") || `<p class="vacio">Aún no hay réplicas registradas.</p>`;
            const todas = lista.length > 0 && activas === lista.length;
            const resumen = $("resumen-replicas");
            resumen.className = `pastilla ${todas ? "ok" : "mal"}`;
            resumen.innerHTML = `${icono("i-servidor")}${activas} de ${lista.length} réplicas activas`;
            const bd = $("estado-bd");
            bd.className = "pastilla ok";
            bd.innerHTML = `${icono("i-base")}PostgreSQL respondiendo`;
        } catch (e) {
            const err = e as ApiError;
            const bd = $("estado-bd");
            bd.className = "pastilla mal";
            bd.innerHTML = `${icono("i-alerta")}${err.codigo === "BD_NO_DISPONIBLE" ? "PostgreSQL no disponible" : esc(mensajeDe(e))}`;
        }
        // Distribución observada por este navegador (últimas 60 respuestas)
        const conteo: Record<string, number> = {};
        instanciasVistas.forEach(x => { conteo[x] = (conteo[x] ?? 0) + 1; });
        pintar("balanceo", barras(Object.keys(conteo).sort().map(k => [k, conteo[k]]), instanciasVistas.length || 1));
        pintarBarras($("balanceo"));
    }

    async function cargarResumen(): Promise<void> {
        try {
            const r = await api<Resumen>("GET", "/api/admin/resumen");
            const dato = (et: string, v: number): string => `<div><dt>${et}</dt><dd>${v.toLocaleString("es-EC")}</dd></div>`;
            pintar("kpis", dato("Pacientes", r.pacientes) + dato("Médicos", r.medicos) + dato("Turnos libres", r.turnos_libres)
                + dato("Citas confirmadas", r.confirmadas) + dato("Citas canceladas", r.canceladas)
                + dato("Atendidas o no asistió", r.atendidas) + dato("En lista de espera", r.en_lista_espera)
                + dato("Eventos de seguridad (24 h)", r.eventos_seguridad_24h));
            const cheque = (v: number, et: string, siHay: "mal" | "alerta"): string =>
                `<li class="${v === 0 ? "ok" : siHay}">${icono(v === 0 ? "i-check" : "i-alerta")}<b class="num">${v}</b><span>${et}</span></li>`;
            pintar("integridad", cheque(r.turnos_duplicados, "turnos con más de una cita activa", "mal")
                + cheque(r.citas_superpuestas, "pares de citas superpuestas para un mismo médico", "mal")
                + cheque(r.cuentas_bloqueadas, "cuentas bloqueadas por fuerza bruta", "alerta"));
            const pi = r.citas_por_instancia;
            pintar("citas-instancia", barras(Object.keys(pi).sort().map(k => [k, pi[k]]), Math.max(1, ...Object.values(pi))));
            pintarBarras($("citas-instancia"));
        } catch { /* el monitor ya muestra el estado */ }
    }

    async function cargarAuditoria(): Promise<void> {
        const filtro = $<HTMLSelectElement>("filtro-accion").value;
        try {
            const ev = await api<EventoAuditoria[]>("GET", `/api/admin/auditoria?limite=40${filtro ? "&accion=" + filtro : ""}`);
            pintar("tabla-auditoria", ev.map(e => `
                <tr class="ev-${e.accion.toLowerCase()}">
                    <td class="num">${horaSeg(e.fecha)}</td><td><span class="accion">${esc(e.accion)}</span></td>
                    <td>${esc(e.email ?? "—")}</td><td>${esc(e.detalle ?? "")}</td>
                    <td><span class="chip">${esc(e.instancia)}</span></td><td class="tenue num">${esc(e.ip ?? "")}</td>
                </tr>`).join("") || `<tr><td colspan="6" class="tenue">Sin eventos.</td></tr>`);
        } catch { /* reintenta en el próximo ciclo */ }
    }

    async function cargarCuentas(): Promise<void> {
        try {
            const cuentas = await api<CuentaIntentos[]>("GET", "/api/admin/cuentas");
            pintar("tabla-cuentas", cuentas.map(c => {
                const bloqueada = c.bloqueadoHasta !== null && esFuturo(c.bloqueadoHasta);
                return `<tr><td>${esc(c.nombre)}<span class="sub">${esc(c.email)}</span></td>
                    <td class="num">${c.intentosFallidos}</td>
                    <td>${bloqueada ? `<span class="estado estado-cancelada-fuerte">Bloqueada hasta ${hora(c.bloqueadoHasta as string)}</span>` : `<span class="estado estado-activa">Activa</span>`}</td>
                    <td class="acciones-celda"><button class="pildora borde chica" data-desbloquear="${c.id}" type="button">Restablecer</button></td></tr>`;
            }).join("") || `<tr><td colspan="4" class="tenue">Ninguna cuenta con intentos fallidos.</td></tr>`);
        } catch { /* nada */ }
    }
    $("tabla-cuentas").addEventListener("click", async ev => {
        const b = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-desbloquear]");
        if (!b) return;
        try { await api<void>("POST", `/api/admin/cuentas/${b.dataset.desbloquear}/desbloquear`); aviso("Cuenta restablecida.", "ok"); }
        catch (e) { aviso(mensajeDe(e), "error"); }
        await cargarCuentas();
    });

    const fechaCitas = $<HTMLInputElement>("fecha-citas");
    fechaCitas.value = hoyIso(1);
    async function cargarCitasDia(): Promise<void> {
        try {
            const citas = await api<Cita[]>("GET", `/api/admin/citas?fecha=${fechaCitas.value}`);
            pintar("tabla-citas-dia", citas.map(c => `
                <tr><td class="num">${hora(c.inicio)}</td><td>${esc(c.medicoNombre)}</td><td>${esc(c.pacienteNombre)}</td>
                <td>${estadoHtml(c.estado)}</td><td><span class="chip">${esc(c.instancia)}</span></td></tr>`).join("")
                || `<tr><td colspan="5" class="tenue">No hay citas el ${esc(fechaLarga(`${fechaCitas.value}T12:00:00`))}.</td></tr>`);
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
