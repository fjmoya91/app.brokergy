// ─── Los TOPES del asistente de la envolvente (2026-11-30) ───────────────────
//
// Fran: «Se hace con créditos míos de mi API; de alguna manera limitar el
// consumo para que el cliente no se vuelva loco haciendo peticiones.»
//
// REGLA — tres topes, y los dos que importan sobreviven a un reinicio:
//   · por CUENTA y DÍA (Madrid) para el certificador de la app (`origen=ext`):
//     ASISTENTE_ENV_MAX_DIA peticiones de texto (150) y ASISTENTE_ENV_MAX_VOZ_DIA
//     audios (60);
//   · por CUENTA y HORA, el freno de siempre: ASISTENTE_ENV_MAX_HORA (60) y
//     ASISTENTE_ENV_MAX_VOZ_HORA (40), contados igual (ya no se pierden);
//   · GASTO del MES, global, en dólares: ASISTENTE_ENV_TOPE_USD_MES (15). Al
//     externo se le corta («no está disponible por hoy: sigue con los botones»);
//     al equipo interno NO, pero queda en el log.
// Se cuentan en `certapp_asistente_uso` —la tabla del cupo del asistente capado de
// la app—, con el modelo prefijado: `envolvente:<modelo>` (texto) y
// `envolvente-voz:<modelo>` (audio). Así no hace falta tabla nueva y el asistente
// capado los aparta de SU cupo (`not like 'envolvente%'`). Las peticiones del
// equipo interno se apuntan también (con `cuenta_id` null): cuentan para el gasto
// del mes, que es la factura de Fran.
//
// REGLA — la plaza se RESERVA antes de llamar (como el capado): contar en la BD y
// llamar después dejaba pasar N peticiones a la vez con una plaza libre. La
// reserva vive en memoria (por cuenta, tipo y día) hasta que la fila está en la
// BD; se SUMA a lo de la BD, y se devuelve si la llamada falla. Si el apunte en la
// BD falla, la reserva se queda: hoy sigue contando.
//
// REGLA — con la BD caída, al externo 503 (regla 38): nunca un contador a cero
// que deje pasar. Al equipo interno se le deja seguir (no tiene tope) y se anota.
// ─────────────────────────────────────────────────────────────────────────────

const HORA_MS = 60 * 60 * 1000;
const PREFIJO = { texto: 'envolvente:', voz: 'envolvente-voz:' };
const TABLA = 'certapp_asistente_uso';

const numEnv = (nombre, def) => {
    const v = Number(process.env[nombre]);
    return Number.isFinite(v) && v >= 0 ? v : def;
};

/** Los valores, leídos en cada llamada (un cambio del .env vale al reiniciar). */
function limites() {
    return {
        maxDia: numEnv('ASISTENTE_ENV_MAX_DIA', 150),
        maxVozDia: numEnv('ASISTENTE_ENV_MAX_VOZ_DIA', 60),
        maxHora: numEnv('ASISTENTE_ENV_MAX_HORA', 60),
        maxVozHora: numEnv('ASISTENTE_ENV_MAX_VOZ_HORA', 40),
        topeMesUsd: numEnv('ASISTENTE_ENV_TOPE_USD_MES', 15),
        maxChars: numEnv('ASISTENTE_ENV_MAX_CHARS', 600),
        // Lo que compone la ventana: la respuesta a una pregunta lleva delante lo
        // pedido y la pregunta; un fallo del motor, su motivo.
        maxCharsCompuesto: 2000,
    };
}

/** Medianoche de hoy en Madrid (la misma cuenta que el cupo del capado). */
function inicioDiaMadrid(ahora = new Date()) {
    return require('./certapp/comun').inicioDiaMadrid(ahora);
}
function inicioMes(ahora = new Date()) {
    return new Date(Date.UTC(ahora.getUTCFullYear(), ahora.getUTCMonth(), 1)).toISOString();
}

// ─── Dónde se cuenta (Supabase, o uno falso en las pruebas) ──────────────────

function almacenSupabase() {
    const supabase = require('./supabaseClient');
    return {
        /** Las peticiones de hoy de la cuenta (texto y voz). Lanza si la BD falla. */
        async usosDe(cuentaId, desde) {
            const { data, error } = await supabase.from(TABLA).select('created_at, modelo')
                .eq('cuenta_id', cuentaId).like('modelo', 'envolvente%').gte('created_at', desde).limit(5000);
            if (error) throw new Error(error.message);
            return data || [];
        },
        /** Lo gastado este mes por el asistente de la envolvente, en $. */
        async gastoDesde(desde) {
            const { data, error } = await supabase.from(TABLA).select('coste_usd')
                .like('modelo', 'envolvente%').gte('created_at', desde).limit(100000);
            if (error) throw new Error(error.message);
            return (data || []).reduce((s, r) => s + Number(r.coste_usd || 0), 0);
        },
        async apuntar(fila) {
            const { error } = await supabase.from(TABLA).insert(fila);
            if (error) throw new Error(error.message);
        },
    };
}
let almacen = null;
const bd = () => (almacen ||= almacenSupabase());

// ─── Lo que va en memoria ─────────────────────────────────────────────────────

const reservas = new Map();   // `${cuenta}|${tipo}` → [instantes] de HOY en este proceso
let gastoMes = null;          // { mes, usd, leido } — se relee cada minuto
let avisadoMes = 0;           // último aviso en el log del equipo interno

function _reiniciar({ almacen: a = null } = {}) {
    reservas.clear(); gastoMes = null; avisadoMes = 0; almacen = a;
}

async function gastadoEsteMes(ahora) {
    const mes = inicioMes(ahora);
    if (gastoMes && gastoMes.mes === mes && ahora - gastoMes.leido < 60_000) return gastoMes.usd;
    const usd = await bd().gastoDesde(mes);
    gastoMes = { mes, usd, leido: ahora.getTime() };
    return usd;
}

/** La frase, antes de gastar nada: vacía, sin letras o demasiado larga. */
function frasePrevia(texto) {
    const L = limites();
    const t = String(texto ?? '').trim();
    if (!t) return { status: 400, code: 'SIN_TEXTO', error: 'No has dicho nada: escribe o dicta qué quieres cambiar del plano.' };
    if (!/\p{L}/u.test(t)) {
        return { status: 400, code: 'SIN_LETRAS', error: 'Eso no se entiende: dime con palabras qué quieres cambiar del plano.' };
    }
    const compuesto = /^(LO QUE PIDIÓ:|Al generar el \.cex ha fallado:)/.test(t);
    const max = compuesto ? L.maxCharsCompuesto : L.maxChars;
    if (t.length > max) {
        return { status: 400, code: 'FRASE_LARGA',
                 error: `Es demasiado largo para el asistente (${t.length} caracteres; como mucho ${max}). `
                      + 'Dilo en frases más cortas, una cosa cada vez.' };
    }
    return null;
}

/** Lo que se le enseña al certificador de su cupo de hoy. */
function cupoPublico(L, dia) {
    return {
        restantes: Math.max(0, L.maxDia - dia.texto),
        max_dia: L.maxDia,
        audios_restantes: Math.max(0, L.maxVozDia - dia.voz),
        max_audios_dia: L.maxVozDia,
        vuelve: 'mañana',
    };
}

const NO_DISPONIBLE = 'El asistente no está disponible por hoy. Puedes seguir corrigiendo el plano con los botones, '
    + 'como siempre.';

/**
 * ¿Puede pedir? Reserva la plaza si sí.
 * `cuentaId`: la del certificador de la app; null = equipo interno (sin tope).
 * @returns {Promise<{ ok: true, reserva, cupo }|{ ok: false, status, code, error, cupo?, reintentarS? }>}
 */
async function entrar({ tipo = 'texto', cuentaId = null, ahora = new Date() } = {}) {
    if (!PREFIJO[tipo]) throw new Error(`Tipo desconocido: ${tipo}`);
    const L = limites();
    const t = ahora.getTime();

    // El gasto del mes: al externo se le corta; al equipo, se anota.
    let gastado = null;
    try { gastado = await gastadoEsteMes(ahora); } catch (e) {
        if (cuentaId) {
            console.error('[asistente-envolvente] no se puede leer el gasto del mes:', e.message);
            return { ok: false, status: 503, code: 'CUPO_NO_DISPONIBLE',
                     error: 'No podemos comprobar tu cupo del asistente ahora mismo. Vuelve a intentarlo en unos segundos; '
                          + 'mientras, puedes seguir con los botones del plano.' };
        }
        console.warn('[asistente-envolvente] equipo interno: sin poder leer el gasto del mes, se sigue:', e.message);
    }
    if (gastado != null && gastado >= L.topeMesUsd) {
        if (cuentaId) {
            return { ok: false, status: 503, code: 'ASISTENTE_ENV_TOPE_MES', error: NO_DISPONIBLE };
        }
        if (t - avisadoMes > HORA_MS) {
            avisadoMes = t;
            console.warn(`[asistente-envolvente] el gasto del mes (${gastado.toFixed(3)} $) supera el tope de `
                       + `${L.topeMesUsd} $: al certificador externo ya no se le contesta; al equipo interno, sí.`);
        }
    }
    if (!cuentaId) return { ok: true, reserva: null, cupo: null };

    // Lo de hoy de esta cuenta: lo de la BD y lo reservado aquí, el MAYOR.
    const desde = inicioDiaMadrid(ahora);
    let filas;
    try { filas = await bd().usosDe(cuentaId, desde); } catch (e) {
        console.error('[asistente-envolvente] no se puede leer el cupo:', e.message);
        return { ok: false, status: 503, code: 'CUPO_NO_DISPONIBLE',
                 error: 'No podemos comprobar tu cupo del asistente ahora mismo. Vuelve a intentarlo en unos segundos; '
                      + 'mientras, puedes seguir con los botones del plano.' };
    }
    const desdeMs = new Date(desde).getTime();
    const cuenta = (tp) => {
        const bdTp = filas.filter(f => String(f.modelo || '').startsWith(PREFIJO[tp])).map(f => new Date(f.created_at).getTime());
        const k = `${cuentaId}|${tp}`;
        // En memoria solo lo que AÚN no está en la BD (en vuelo, o con el apunte
        // fallido): se SUMA a lo de la BD, nunca se cuenta dos veces.
        const mem = (reservas.get(k) || []).filter(x => x >= desdeMs);
        reservas.set(k, mem);
        const lista = [...bdTp, ...mem];
        return { dia: lista.length, hora: lista.filter(x => t - x < HORA_MS).length, lista };
    };
    const c = { texto: cuenta('texto'), voz: cuenta('voz') };
    const dia = { texto: c.texto.dia, voz: c.voz.dia };
    const yo = c[tipo];
    const maxDia = tipo === 'voz' ? L.maxVozDia : L.maxDia;
    const maxHora = tipo === 'voz' ? L.maxVozHora : L.maxHora;
    if (yo.dia >= maxDia) {
        return { ok: false, status: 429, code: 'ASISTENTE_CUPO_DIA', cupo: cupoPublico(L, dia),
                 error: tipo === 'voz'
                     ? `Has usado los ${maxDia} audios de hoy. Puedes seguir escribiéndole, o con los botones del plano; `
                     + 'mañana vuelves a tener audios.'
                     : `Has usado las ${maxDia} peticiones de hoy al asistente. Puedes seguir corrigiendo el plano con `
                     + 'los botones; mañana vuelve a estar disponible.' };
    }
    if (yo.hora >= maxHora) {
        const primero = yo.lista.filter(x => t - x < HORA_MS).sort((a, b) => a - b)[0] ?? t;
        const reintentarS = Math.max(60, Math.ceil((primero + HORA_MS - t) / 1000));
        const min = Math.ceil(reintentarS / 60);
        return { ok: false, status: 429, code: 'ASISTENTE_CUPO_HORA', reintentarS, cupo: cupoPublico(L, dia),
                 error: `Llevas ${maxHora} ${tipo === 'voz' ? 'audios' : 'peticiones'} al asistente en una hora: es un `
                      + `freno para que no se dispare. Vuelve a probar en ${min > 1 ? `${min} minutos` : 'un minuto'}; `
                      + 'mientras, puedes seguir con los botones del plano.' };
    }
    const k = `${cuentaId}|${tipo}`;
    reservas.get(k).push(t);
    dia[tipo] += 1;
    return { ok: true, reserva: { k, t }, cupo: cupoPublico(L, dia) };
}

/** La petición no ha llegado a contestarse: no cuenta. */
function soltar(reserva) {
    if (!reserva) return;
    const l = reservas.get(reserva.k);
    const i = l ? l.indexOf(reserva.t) : -1;
    if (i >= 0) l.splice(i, 1);
}

/**
 * Apunta lo gastado (la petición ya contestada). Nunca lanza: si la BD falla, la
 * reserva en memoria sigue contando hoy, y se anota.
 */
async function apuntar({ reserva = null, tipo = 'texto', cuentaId = null, modelo = '', tokensIn = 0, tokensOut = 0,
                         costeUsd = 0 }) {
    const coste = Math.round(Number(costeUsd || 0) * 1e5) / 1e5;
    if (gastoMes) gastoMes.usd += coste;
    try {
        await bd().apuntar({ cuenta_id: cuentaId || null, modelo: `${PREFIJO[tipo] || PREFIJO.texto}${modelo || '?'}`,
                             tokens_in: tokensIn || 0, tokens_out: tokensOut || 0, coste_usd: coste });
        soltar(reserva);   // ya la cuenta la BD
    } catch (e) {
        console.error('[asistente-envolvente] consumo sin apuntar en la BD (hoy lo cuenta la memoria):', e.message);
    }
}

module.exports = { limites, entrar, soltar, apuntar, frasePrevia, NO_DISPONIBLE, PREFIJO, _reiniciar };
