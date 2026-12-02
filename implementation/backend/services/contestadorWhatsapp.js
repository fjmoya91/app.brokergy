// =============================================================================
// contestadorWhatsapp — el CONTESTADOR de WhatsApp: contesta como Fran a quien
// tiene algo vivo con nosotros (fase 2 del agente autónomo, 10/11/2026).
//
// Fran (08-09/11/2026): «que antes de contestar busque en la base de datos y en la
// conversación», «que sea como si estuviese contestando yo realmente». Este
// módulo decide CUÁNDO y A QUIÉN; lo que se dice, `contestadorCerebro`.
//
// Cómo va:
//  1. ENTRA un mensaje 1:1 (listener de la sesión) de un teléfono con obra viva
//     (cliente, persona de contacto o instalador; el universo de la ronda) → se
//     apunta en `wa_contestador` (una fila ABIERTA por chat) con `responder_after`
//     = 15 min de SILENCIO (`CONTESTADOR_SILENCIO_MIN`), o la apertura de la franja
//     (7:00) si es de noche. Cada mensaje suyo nuevo empuja el plazo: se contesta
//     a la RÁFAGA entera, no al «Buenas».
//  2. La VUELTA (cada minuto, en la franja de la casa de 7 a 21 h, todos los días)
//     coge lo vencido, LEE el chat y, si sigue sin contestar, hace lo de la ronda
//     con ese chat (`rondaWhatsapp.procesarChat`: adjuntos, obra, dossier) con
//     Claude como redactor.
//  3. Con la decisión: RESPONDER → se le contesta; ESCALAR → a Fran (y, si hay, una
//     frase de acuse al cliente); CALLAR → nada.
//
// REGLAS:
//  - NACE APAGADO (`CONTESTADOR_ENABLED`): local escribe en producción y la sesión
//    de WhatsApp es la del VPS.
//  - MODO COPIA mientras `CONTESTADOR_MODO` no sea `real`: a nadie de fuera le llega
//    nada; lo que se le habría contestado va al grupo de Fran («BROKERGY - CHAT»)
//    con su número (C12), y «C12» lo envía tal cual (POST /contestador/:id/enviar; con cambios,
//    «C12, dile además…», lo termina de redactar el asistente).
//  - Si ha escrito una PERSONA de la casa en ese chat (`wa_chat_pausas`, la regla de las
//    esperas) NO se calla 24 h: si el otro vuelve a escribir y en `relevoMin` (30) nadie
//    le contesta, contesta el contestador (Fran, 10/11/2026: «aunque yo conteste, no estés
//    24 h sin contestar; si yo estoy un tiempo, sé proactivo, no llego a todo»). Y si ya
//    le ha contestado alguien, no se contesta.
//  - Topes en el CÓDIGO: 6 respuestas al día por chat (un bot del otro lado no puede
//    hacer ping-pong), 120 al día en total, 2 por vuelta; pasado un tope, a Fran.
//  - Certificadores: no se les contesta (un técnico se lleva como a un compañero). Un
//    número que escribe por PRIMERA vez es de la bienvenida. Un cliente sin obra viva, no.
//  - INSTALADORES SIN OBRA (16/11/2026): un partner instalador sin obra en marcha, o un
//    número que no está en la app y ya habló con nosotros, SÍ: si es un instalador se le
//    dice qué necesitamos y el vídeo; si no lo es, se calla (lo decide el cerebro).
//  - El chat de Fran y el de administración no se contestan nunca.
// =============================================================================

const supabase = require('./supabaseClient');
const Memoria = require('./memoriaWhatsapp');
const { ordenNota, limpiarHecho } = require('../utils/memoriaWhatsapp');
const horario = require('../utils/horarioWhatsapp');
const Ronda = require('./rondaWhatsapp');
const IA = require('./rondaWhatsappIA');
const cerebro = require('./contestadorCerebro');
const Docs = require('./contestadorDocumentos');
const Promesas = require('./contestadorPromesas');
const Notas = require('./notasObra');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n >= 0 && v !== '' && v != null ? n : d; };
const CFG = {
    silencioMin: num(process.env.CONTESTADOR_SILENCIO_MIN, 15),
    // Con la conversación VIVA (le escribimos hace menos de `vivoMin`), se espera más: quien está
    // contestando a lo nuestro suele mandar varias cosas seguidas, y una persona no responde a cada
    // una (24/11/2026: Lucía, 26RES060_308, cinco mensajes nuestros en tres horas).
    silencioVivoMin: num(process.env.CONTESTADOR_SILENCIO_VIVO_MIN, 30),
    vivoMin: num(process.env.CONTESTADOR_VIVO_MIN, 60),
    // Lo que le dijimos en estas horas no se le repite (contestadorCerebro.sinLoYaDicho).
    dichoHoras: num(process.env.CONTESTADOR_DICHO_HORAS, 6),
    // Con una persona de la casa en el chat: lo que se le deja para contestar ella antes de relevarla.
    relevoMin: num(process.env.CONTESTADOR_RELEVO_MIN, 30),
    // Eran 40 al día y 3 por chat: del 18 al 20/11/2026 el tope del día se comió 20 respuestas ya
    // redactadas y buenas («tope del día (40) alcanzado (iba a decirle: …)»), que acabaron en Fran y
    // sin enviar; y los acuses también cuentan. Siguen siendo un freno (un bucle con el bot de otro
    // WhatsApp Business, un día desbocado), no el ritmo normal.
    topeDia: num(process.env.CONTESTADOR_TOPE_DIA, 120),
    topeChatDia: num(process.env.CONTESTADOR_TOPE_CHAT_DIA, 6),
    porVuelta: num(process.env.CONTESTADOR_POR_VUELTA, 2),
    diasContexto: 10,
    // Lo suyo más antiguo que esto ya no se contesta solo: a Fran. Era 48 h y mandaba a Fran,
    // sin borrador, todo lo atrasado (11/11/2026: 31 de 63 chats de la semana). Ahora se
    // contesta con «Perdona la tardanza» (el cerebro sabe cuánto lleva esperando) hasta 8 días.
    maxHorasSinContestar: num(process.env.CONTESTADOR_MAX_HORAS, 192),
    // Con algo ya escalado y su acuse mandado, lo nuevo del chat no lleva otro acuse durante
    // este tiempo (17/11/2026, 26RES060_OP376: cuatro «lo miro y te digo» en una hora).
    acuseHoras: num(process.env.CONTESTADOR_ACUSE_HORAS, 6),
    // Si le hemos escrito en estas horas, la respuesta va sin saludo (C795–C800, 22/11/2026: cuatro
    // «Buenos días, María» en dos horas).
    saludoHoras: num(process.env.CONTESTADOR_SALUDO_HORAS, 4),
    // Altas que se encargan solas al asistente en 24 h (cada una es un trabajo de Claude con la
    // suscripción, dentro de su tope de 40). Pasado el tope, a Fran.
    altasDia: num(process.env.CONTESTADOR_ALTAS_DIA, 10),
    // Encargos de COLOCAR lo que se queda sin apartado (25/11/2026): cada uno es un trabajo del asistente.
    documentarDia: num(process.env.CONTESTADOR_DOCUMENTAR_DIA, 8),
    purgaDias: 90,
};
// La PETICIÓN NUEVA se da de alta sola (20/11/2026, Fran: «cuando nos pasan catastro, foto de caldera
// y/o presupuesto es para eso, e incluso ponerse en marcha sin que yo lo tenga que hacer»).
const altaActiva = () => process.env.CONTESTADOR_ALTA !== 'false';
// «Que me llame» a la lista de las 9:00 y no un aviso suelto; y las promesas vencidas, a Fran cada
// hora. Las dos apagadas por defecto: se encienden con el «sí» de Fran (26/11/2026).
const llamadasEnLista = () => process.env.CONTESTADOR_LLAMADAS_EN_LISTA === 'true';
const promesasAviso = () => process.env.CONTESTADOR_PROMESAS_AVISO === 'true';

/**
 * ¿Es un «que me llame»? Puro. Un ESCALAR «PERSONA» cuyo motivo es una llamada (pide que le
 * llamen, «cuando puedas hablamos», «hablar por teléfono»): un tercio de lo que va a Fran
 * (C854, C940, C955, C1018, C1086, C1099, C1124, C1134).
 */
const ES_LLAMADA = /(?:^|[^a-záéíóúñ])ll[aá]m(?:a|e|o|á|é)[a-záéíóúñ]*|\bhablamos\b|\bhablar (?:con [eé]l|por tel[eé]fono|contigo)|\bpor tel[eé]fono\b/i;
function esLlamada(d) {
    // Desde el 30/11/2026 (Fran) se le CONTESTA «llámame y, si no te lo cojo, te devuelvo la llamada»:
    // es un RESPONDER cuyo aviso dice que quiere hablar por teléfono, y Fran tiene que saberlo igual.
    if (d?.accion === 'RESPONDER') return ES_LLAMADA.test(String(d?.aviso || '').replace(/\bse llama\b/gi, ''));
    if (d?.accion !== 'ESCALAR') return false;
    const por = String(d?.detalle?.por || d?.por || '').toUpperCase();
    if (por && por !== 'PERSONA') return false;
    const t = String(d?.motivo || '').replace(/\bse llama\b/gi, '');
    return ES_LLAMADA.test(t);
}
/** ¿La bienvenida se ha quedado con este número? Solo si su fila está apuntada o salió. Puro. */
const bienvenidaLoTiene = (fila) => !!fila && ['PENDIENTE', 'ENVIANDO', 'ENVIADA'].includes(String(fila.estado || ''));
const activo = () => process.env.CONTESTADOR_ENABLED === 'true';
const modo = () => (process.env.CONTESTADOR_MODO === 'real' ? 'real' : 'copia');
// GUARDAR lo que manda: de verdad con el modo real o con `CONTESTADOR_GUARDAR=real` (se puede
// guardar solo mientras las respuestas siguen en copia). Nunca al revés: una respuesta real
// dice «ya lo tengo en el expediente», y eso tiene que ser verdad cuando le llega.
const modoGuardar = () => (modo() === 'real' || process.env.CONTESTADOR_GUARDAR === 'real' ? 'real' : 'copia');
const destino = () => process.env.CONTESTADOR_DESTINO || process.env.ASISTENTE_WHATSAPP_GRUPO || process.env.WHATSAPP_ADMIN_CHAT || null;
const TIPOS = new Set(['chat', 'image', 'document', 'ptt', 'audio', 'video', 'location', 'vcard', 'multi_vcard']);
const ult9 = (t) => { const d = String(t || '').replace(/@.*/, '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : null; };
const recorta = (s, n) => { const v = String(s || '').replace(/\s+/g, ' ').trim(); return v.length > n ? `${v.slice(0, n - 1)}…` : v; };
const horaCorta = (t) => new Date(t * 1000).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' });
const log = (...a) => console.log('[contestador]', ...a);

/**
 * La obra del último turno que el contestador CONTESTÓ en ese chat en las últimas 72 h (02/12/2026,
 * C1721: a las 12:15 se le habló de 26RES060_203 y a las 18:45 se le preguntó «¿de qué obra son?»).
 * Es la pista de último recurso de `Ronda.obraDeLoNuestro`. Nunca lanza: sin ella, null.
 */
async function obraDelTurnoAnterior(tel9) {
    try {
        const { data, error } = await supabase.from('wa_contestador').select('obra')
            .eq('tel9', tel9).eq('accion', 'RESPONDER').not('obra', 'is', null).not('enviado_at', 'is', null)
            .gte('enviado_at', new Date(Date.now() - 72 * 3600 * 1000).toISOString())
            .order('enviado_at', { ascending: false }).limit(1);
        if (error) throw new Error(error.message);
        return data?.[0]?.obra || null;
    } catch (e) { log(`obra del turno anterior de ${tel9}: ${e.message}`); return null; }
}

/** Los teléfonos de la casa: el chat de Fran y el de administración no se contestan nunca. */
function esDeLaCasa(tel9) {
    return [process.env.ASISTENTE_WHATSAPP_TEL, process.env.WHATSAPP_ADMIN_CHAT, process.env.ADMIN_WHATSAPP]
        .map(ult9).filter(Boolean).includes(tel9);
}

// ─── El universo de la ronda (quién tiene algo vivo), en memoria 10 min ──────
let universo = null;
let universoAt = 0;
let enviosApp = null;
let instaladoresSinObra = null;
async function cargar() {
    if (!universo || Date.now() - universoAt > 10 * 60_000) {
        const ahora = Math.floor(Date.now() / 1000);
        let partners;
        [universo, enviosApp, partners] = await Promise.all([
            Ronda.cargarUniverso(),
            Ronda.cargarEnviosApp(ahora - (CFG.diasContexto + 1) * 86400),
            supabase.from('prescriptores').select('id_empresa, razon_social, acronimo, tipo_empresa, tlf, tlf_responsable, tlf_contacto, landing_telefono_contacto, nombre_responsable, contactos_notificacion')
                .then(r => { if (r.error) throw new Error(r.error.message); return r.data || []; }),
        ]);
        instaladoresSinObra = mapaSinObra(partners, universo.porTel);
        universoAt = Date.now();
    }
    return { u: universo, envios: enviosApp, sinObra: instaladoresSinObra };
}

// ─── Instaladores SIN obra viva (16/11/2026, Fran: «sí, amplíalo») ───────────
// Un instalador que nos escribe sin tener ninguna obra en marcha no lo cogía nadie: ni el
// contestador (no estaba en el universo) ni la bienvenida (no es la primera vez, o es una cuenta
// de empresa, o dice «soy instalador»). Caso: Alejandro MultiServicios, días sin respuesta.
const TIPOS_INSTALADOR = new Set(['INSTALADOR', 'DISTRIBUIDOR', 'OTRO']);

/** Teléfono → [persona] de los partners instaladores que NO están en el universo. Puro. */
function mapaSinObra(partners, porTel) {
    const m = new Map();
    for (const p of partners || []) {
        const tipo = String(p.tipo_empresa || '').toUpperCase();
        if (!TIPOS_INSTALADOR.has(tipo)) continue;
        const tels = [p.tlf, p.tlf_responsable, p.tlf_contacto, p.landing_telefono_contacto,
            ...(Array.isArray(p.contactos_notificacion) ? p.contactos_notificacion.map(x => x?.tlf) : [])];
        for (const t of tels) {
            const n = ult9(t);
            if (!n || porTel?.has(n)) continue;
            if (!m.has(n)) m.set(n, []);
            const l = m.get(n);
            if (!l.some(x => x.id === p.id_empresa)) l.push({ tipo: 'partner', id: p.id_empresa, nombre: p.acronimo || p.razon_social, rol: tipo, persona: p.nombre_responsable || null });
        }
    }
    return m;
}

/**
 * ¿Es de los que no tienen obra y se contestan? { tipo, personas } o null. Puro.
 * `conocido`: dónde lo conoce la app (`bienvenida._telefonosConocidos`), o undefined.
 *  - partner instalador sin obra → 'registrado';
 *  - solo una solicitud de instalador → 'solicitud';
 *  - en ningún sitio y móvil español → 'desconocido' (el cerebro mira si es un instalador; si no, calla);
 *  - un cliente sin obra viva, un certificador, un usuario, un descartado… → null (como antes).
 */
function clasificarSinObra(tel9, { porTel, sinObra, conocido, esMovil }) {
    if (!tel9 || porTel?.has(tel9)) return null;
    if (sinObra?.has(tel9)) return { tipo: 'registrado', personas: sinObra.get(tel9) };
    if (conocido === 'solicitud de instalador') return { tipo: 'solicitud', personas: [] };
    if (conocido) return null;
    return esMovil ? { tipo: 'desconocido', personas: [] } : null;
}

async function sinObraDe(tel9) {
    const { u, sinObra } = await cargar();
    if (u.porTel.has(tel9)) return null;
    const B = require('./bienvenidaWhatsapp');
    const conocido = sinObra.has(tel9) ? undefined : (await B._telefonosConocidos()).get(tel9);
    return clasificarSinObra(tel9, { porTel: u.porTel, sinObra, conocido, esMovil: require('../utils/bienvenidaWhatsapp').esMovilEspanol(tel9) });
}

// ─── 1. Lo que ENTRA ─────────────────────────────────────────────────────────
const candados = new Map();
function conCandado(clave, tarea) {
    const previo = candados.get(clave) || Promise.resolve();
    const siguiente = previo.catch(() => {}).then(tarea);
    candados.set(clave, siguiente);
    siguiente.finally(() => { if (candados.get(clave) === siguiente) candados.delete(clave); }).catch(() => {});
    return siguiente;
}

/** Con una persona de la casa en el chat (`pausa`), ¿se le sigue dejando a ella lo que el otro
 *  escribió desde `primeroSeg`? Pasados `relevoMin`, no: contesta el contestador. Puro. */
const dejarleAElla = (pausa, primeroSeg, ahoraSeg = Date.now() / 1000) => !!pausa && ahoraSeg - primeroSeg < CFG.relevoMin * 60 - 30;

const plazoDesde = (d = new Date()) => horario.siguienteApertura(new Date(d.getTime() + CFG.silencioMin * 60_000));

async function encolar(chatId, msg) {
    const ahora = new Date();
    const tel9 = chatId.endsWith('@c.us') ? ult9(chatId) : null;
    const campos = {
        ultimo_at: ahora.toISOString(), responder_after: plazoDesde(ahora).toISOString(),
        ultimo_msg_id: msg?.id?._serialized || null, updated_at: ahora.toISOString(),
    };
    const { data: abierta, error } = await supabase.from('wa_contestador').select('id, mensajes')
        .eq('chat_id', chatId).eq('estado', 'PENDIENTE').maybeSingle();
    if (error) throw new Error(error.message);
    if (abierta) {
        await supabase.from('wa_contestador').update({ ...campos, mensajes: (abierta.mensajes || 0) + 1 }).eq('id', abierta.id);
        return;
    }
    const { error: e2 } = await supabase.from('wa_contestador').insert({
        chat_id: chatId, tel9, nombre: recorta(msg?._data?.notifyName || '', 60) || null,
        primero_at: ahora.toISOString(), mensajes: 1, ...campos,
    });
    // Dos mensajes en el mismo instante: el índice único deja entrar a uno y el otro actualiza.
    if (e2 && e2.code === '23505') {
        await supabase.from('wa_contestador').update(campos).eq('chat_id', chatId).eq('estado', 'PENDIENTE');
    } else if (e2) throw new Error(e2.message);
}

/** El listener de la sesión. No hace trabajo: apunta y se va. Nunca lanza. */
async function alMensajeEntrante(msg) {
    try {
        if (!activo() || !msg || msg.fromMe || msg.isStatus) return;
        const chatId = String(msg.from || '');
        if (!chatId.endsWith('@c.us') && !chatId.endsWith('@lid')) return;
        if (!TIPOS.has(String(msg.type || 'chat'))) return;
        if (chatId.endsWith('@c.us')) {
            const t = ult9(chatId);
            if (!t || esDeLaCasa(t)) return;
            // Un número sin nada vivo no se apunta siquiera (el @lid se mira en la vuelta), salvo
            // que sea un instalador sin obra o alguien que no está en la app (16/11/2026).
            const { u } = await cargar();
            if (!u.porTel.has(t) && !(await sinObraDe(t))) return;
        }
        await conCandado(chatId, () => encolar(chatId, msg));
    } catch (e) {
        console.warn('[contestador] mensaje entrante:', e.message);
    }
}

// ─── 2. Mirar UN chat y decidir (sin escribir nada) ──────────────────────────
// `fuente`: { leer, descargarAdjunto, transcribir }. En el VPS, la sesión de aquí;
// en la prueba en seco del PC, las rutas de solo lectura del VPS.
function fuenteLocal() {
    const wc = require('./whatsappConversacion');
    return { leer: (q) => wc.leerConversacion(q), descargarAdjunto: (id) => wc.descargarAdjunto(id), transcribir: (id) => wc.transcribir(id) };
}

/**
 * ¿Qué haría con este chat ahora? No escribe nada (ni en la BD ni por WhatsApp).
 * @param {{ chatId?: string, telefono?: string, enVivo?: boolean, fuente?: object }} q
 *   `enVivo`: lo llama la vuelta (respeta el silencio: si acaba de escribir, ESPERAR).
 * @returns {Promise<object>} { estado: 'DECIDIDO'|'DESCARTADA'|'ESPERAR', accion, texto, acuse, motivo, … }
 */
async function decidir({ chatId = null, telefono = null, enVivo = false, fuente = fuenteLocal() } = {}) {
    const conv = await fuente.leer({ ...(chatId ? { chatId } : { telefono }), dias: CFG.diasContexto });
    const tel9 = ult9(conv.telefono);
    const base = { chat_id: conv.chatId, tel9, nombre: conv.nombre || null };
    const fuera = (motivo) => ({ ...base, estado: 'DESCARTADA', motivo });
    if (conv.grupo) return fuera('es un grupo');
    if (!tel9) return fuera('no se sabe el teléfono del chat');
    if (esDeLaCasa(tel9)) return fuera('es un chat de la casa');

    const pausa = await pausaDe(conv.chatId, tel9);

    const { u, envios } = await cargar();
    const ms = conv.mensajes || [];
    // Lo SUYO pendiente: lo de después de lo último NUESTRO, sea lo que sea. También cuenta lo
    // que salió por la app: ahí van los WhatsApp que manda el asistente por Fran y los de los
    // popups. Seco del 10/11/2026 (un instalador): el asistente le había contestado a las 20:31 por la
    // app y, si eso no contaba, el contestador le volvía a contestar lo mismo. Lo que se pierde
    // (una pregunta y, detrás, un aviso de plantilla) lo recoge la ronda del día siguiente.
    let i = ms.length - 1;
    while (i >= 0 && !ms[i].de_mi) i -= 1;
    const suyos = ms.slice(i + 1);
    if (!suyos.length) return fuera('ya le hemos contestado');
    // La respuesta AUTOMÁTICA de su WhatsApp Business («¡Gracias por escribirnos! Si es algo
    // urgente…») no es suya. Por el texto, sin reloj: la de un instalador llegó 12 min después.
    const esperas = require('./esperasWhatsapp');
    const pendientes = suyos.filter(m => !(m.tipo === 'chat' && esperas.pareceAutomatica(m.texto)));
    if (!pendientes.length) return fuera('lo único suyo es la respuesta automática de su WhatsApp');
    const ultimo = pendientes[pendientes.length - 1];
    const ahoraSeg = Date.now() / 1000;
    // Lo lleva una persona de la casa: se le deja `relevoMin` para contestar ella a lo que el
    // otro ha escrito DESPUÉS de su último mensaje; si no, contesta el contestador (con toda la
    // conversación delante, lo suyo incluido). Antes se callaba 24 h.
    if (dejarleAElla(pausa, pendientes[0].t, ahoraSeg)) {
        return { ...base, estado: 'ESPERAR', motivo: `lo lleva una persona de la casa: le dejo ${CFG.relevoMin} min para contestar` };
    }
    const silencio = silencioPara(ms, ahoraSeg, { variar: true });
    if (enVivo && ahoraSeg - ultimo.t < silencio * 60 - 30) return { ...base, estado: 'ESPERAR', motivo: silencio > CFG.silencioMin ? 'sigue escribiendo (le contestamos hace poco: espero más)' : 'sigue escribiendo' };

    let personas = u.porTel.get(tel9) || [];
    let sinObra = null;
    if (!personas.length) {
        sinObra = await sinObraDe(tel9);
        if (!sinObra) return fuera('no tiene nada vivo con nosotros');
        if (sinObra.tipo !== 'registrado') {
            // La primera vez es de la bienvenida SOLO si la bienvenida lo ha COGIDO: su fila está
            // apuntada o ya salió. Antes bastaba con «no hay nada nuestro en el chat» y se descartaba
            // también a quien la bienvenida había dejado fuera (está en la agenda, «ya nos conoce»…):
            // del 17/11 al 01/12/2026, 35 teléfonos descartados así y NINGUNO tenía fila en
            // wa_bienvenidas; a nadie se le contestó (01/12/2026). La bienvenida decide a los 90 s de la
            // ráfaga: si a los `silencioMin` no hay fila, es que no es suyo.
            const { data: bv, error } = await supabase.from('wa_bienvenidas').select('id, estado').eq('tel9', tel9).limit(1);
            if (error) throw new Error(`la base de datos no responde (${error.message})`);
            if (bienvenidaLoTiene(bv?.[0])) return fuera('es de la bienvenida (ya se le dio o se le va a dar)');
            if (!ms.some(m => m.de_mi) && ms.length && ahoraSeg - ms[0].t < 5 * 60) return { ...base, estado: 'ESPERAR', motivo: 'acaba de escribir por primera vez: primero decide la bienvenida' };
        }
        personas = sinObra.personas;
    }
    const rol = sinObra ? 'instalador' : Ronda.rolDe(personas);
    if (rol === 'certificador') return fuera('es un técnico certificador: se le contesta a mano');

    // El último mensaje DEL CHAT (sea de quien sea): «C12» solo sale si sigue siéndolo.
    const titulo = sinObra && !personas.length
        ? `${conv.nombre || 'sin nombre'} (no está en la app${sinObra.tipo === 'solicitud' ? ': pidió entrar como instalador' : ''})`
        : `${Ronda.tituloDe(personas, null)}${sinObra ? ' (sin obra en marcha)' : ''}`;
    const comun = { ...base, rol, titulo, sin_obra: sinObra?.tipo || null, pendientes: resumenPendientes(pendientes), ultimo_msg_id: ms[ms.length - 1].id };
    if (ahoraSeg - pendientes[0].t > CFG.maxHorasSinContestar * 3600) {
        return { ...comun, estado: 'DECIDIDO', accion: 'ESCALAR', motivo: `lleva ${Math.round((ahoraSeg - pendientes[0].t) / 3600)} h sin contestar: mejor que lo veas tú` };
    }
    const desdeSeg = pendientes[0].t;
    if (Ronda.soloCortesia(ms, desdeSeg)) return { ...comun, estado: 'DECIDIDO', accion: 'CALLAR', motivo: 'solo es cortesía' };

    const c = {
        ref: '', telefono: tel9, titulo: comun.titulo, rol, obras: Ronda.obrasDeChat(personas, u),
        filas: [], sinLeer: [], adjuntosObra: 0, obrasTocadas: [],
        // Los instaladores de este chat (de la BD): a su carpeta van sus carnés (contestadorDocumentos).
        instaladores: [...new Map(personas.filter(p => p.tipo === 'partner' && p.id).map(p => [p.id, { id: p.id, nombre: p.nombre || null }])).values()],
    };
    const cont = { fotos: 0, documentos: 0, audios: 0, videos: 0, yaColocadas: 0 };
    const cuenta = { llamadas: 0, in: 0, out: 0, think: 0, reintentos: 0, usd: 0 };
    // Lo que manda se GUARDA donde lo habría guardado la app antes de contestar
    // (contestadorDocumentos, 10/11/2026). Aquí solo se PLANEA: decidir no escribe nada.
    let plan = null;
    const alClasificar = async ({ c: chat, adjuntos }) => { plan = await Docs.planear({ c: chat, adjuntos }); };
    // Al cerebro, además del dossier: cómo está lo del instalador (RITE, CIFO) y lo que ya le
    // pedimos antes, para que lo que le vuelva a pedir suene a lo de entonces.
    // Las NOTAS recientes de todas sus obras (las de una persona: lo que Fran ha hablado con él). Deciden
    // de qué obra es lo que manda si dice poco, y van en el prompt por delante del dossier (30/11/2026).
    const notasObras = await Notas.deObras(c.obras, { dias: 5 });
    const redactar = async (ch, obra, dossier, llegado, cuentaR, opts) => {
        const extra = { notas: notasObras };
        if (obra?.expediente_id) {
            try {
                extra.instalador = await Docs.situacionInstalador(obra);
                // Lo que se guarda ahora ya cuenta: si acaba de mandar el RITE, no se le vuelve a pedir.
                const ahora = (plan?.items || []).filter(x => x.guardar && x.obra === obra.codigo);
                if (extra.instalador && ahora.some(x => x.slot === 'DOC_RITE')) extra.instalador.rite.certificado = true;
                if (extra.instalador) extra.instalador.facturas += ahora.filter(x => x.slot === 'DOC_FACTURAS').length;
                if (extra.instalador && dossier && (rol === 'instalador' || rol === 'ambos')) {
                    dossier.enlaces = { ...(dossier.enlaces || {}), subir_instalador: extra.instalador.enlace };
                }
            } catch (e) { log(`situación del instalador ${obra.codigo}: ${e.message}`); }
        }
        if (obra) {
            const ultimoT = ms[ms.length - 1]?.t;
            try { extra.pedidos = await Docs.pedidosAnteriores(tel9, obra, { unica: (c.obras || []).length === 1, hasta: ultimoT ? new Date(ultimoT * 1000) : null }); }
            catch (e) { /* sin lo de antes también se contesta */ }
        }
        // Un PRESUPUESTO del instalador de una obra cuya simulación va SIN ACS: se le dice cuánto más
        // saldría con él (24/11/2026, Fran). Solo el subcampo `via_fm` (regla 22), solo si ha llegado un
        // presupuesto de ESA obra y solo a un instalador; sin él también se contesta.
        if (obra?.oportunidad_id && (rol === 'instalador' || rol === 'ambos')
            && (plan?.items || []).some(x => x.tipo === 'PRESUPUESTO' && x.obra === obra.codigo)) {
            try {
                const { data, error } = await supabase.from('oportunidades').select('via_fm:datos_calculo->via_fm').eq('id', obra.oportunidad_id).maybeSingle();
                if (error) throw error;
                extra.fmSinAcs = cerebro.fmSinAcs(data?.via_fm);
            } catch (e) { log(`FM sin ACS de ${obra.codigo}: ${e.message}`); }
        }
        // «Perdona la tardanza» solo si lo ÚLTIMO suyo lleva de verdad un día (30/11/2026: salía a los
        // 16 min porque quedaba un mensaje viejo sin contestar y acababa de escribir otra cosa).
        extra.tardeHoras = (Date.now() / 1000 - pendientes[pendientes.length - 1].t) / 3600;
        extra.audioSinOir = audioSinOir(pendientes);
        extra.yaDijoPropuesta = yaDijoPropuesta(ms);
        if (sinObra) extra.sinObra = sinObra.tipo;
        // «Buenos días, Fran.»: el nombre con el que le saludamos nosotros, y si no, la agenda.
        extra.nombrePila = pilaValida(nombrePilaDe(ms), personas) || pilaValida(nombreDeAgenda(conv.nombre, personas), personas);
        extra.agenda = conv.nombre || null;
        // Los nombres que puede llevar el saludo: otro (un apellido, la empresa) se quita (C1403, «Fernández»).
        extra.nombresPermitidos = nombresPermitidos(personas, extra.nombrePila);
        extra.sinSaludo = yaLeEscribimos(ms);
        // Lo que ya le dijimos hace poco no se repite; salvo que pregunte por ello (lo suyo).
        extra.dichos = loQueLeDijimos(ms);
        extra.suyos = pendientes.filter(m => m.tipo === 'chat' && m.texto).map(m => m.texto);
        // La MEMORIA del chat (wa_memoria, 22/11/2026): una fila, por su clave. Sin ella también se contesta.
        const mem = await Memoria.leer(tel9);
        if (mem.error) log(`memoria de ${tel9}: ${mem.error}`);
        extra.memoria = mem.hechos;
        // Lo que le hemos preguntado en el SEGUIMIENTO (propuestas, CEE inicial): para que entienda
        // a qué contesta y diga qué ha contestado (services/seguimientoWhatsapp.js; nunca lanza).
        extra.seguimientos = await require('./seguimientoWhatsapp').paraContestador(tel9);
        return cerebro.redactar(ch, obra, dossier, llegado, cuentaR, { ...(opts || {}), ...extra });
    };
    await Ronda.procesarChat(c, { ms, personas }, {
        cont, cuenta, envios, desdeSeg, fuente,
        modelo: Ronda.CONFIG.modelo(), modeloBorrador: Ronda.CONFIG.modeloBorrador(), redactar, alClasificar,
        siempreRedactar: true, exigirRespaldo: true, obraDeLasNotas: Notas.obraDeLasNotas(notasObras),
        obraTurnoAnterior: await obraDelTurnoAnterior(tel9),
    });
    const b = c.borrador;
    const detalle = {
        rol, obras: c.obras.length, adjuntos: c.filas.length, gemini_usd: Math.round((cuenta.usd || 0) * 1000) / 1000,
        enlaces: (b?.enlaces || []).map(e => e.marca), problemas_enlaces: b?.problemas_enlaces || [],
    };
    // `guardar`: lo planeado (sin ficheros, va a la fila); `_ficheros`: los ya bajados, para no
    // volver a pedírselos a WhatsApp si se guarda en esta misma vuelta.
    const g = { guardar: plan ? Docs.paraFila(plan.items) : [], _ficheros: plan?.ficheros || null };
    if (!b) return { ...comun, ...g, estado: 'DECIDIDO', accion: 'CALLAR', motivo: 'no espera respuesta', obra: null, detalle };
    if (b.accion === 'MANO') return { ...comun, ...g, estado: 'DECIDIDO', accion: 'ESCALAR', motivo: b.motivo, obra: c.obraBorrador || null, detalle };
    // Lo del INVESTIGADOR (contestadorCerebro.investigar): qué ha mirado, lo que le diría si Fran da
    // el visto bueno (`borrador`, lo manda «C12») y lo que tiene que HACER Fran aunque ya se le haya
    // contestado (`aviso`).
    if (b.investigado) detalle.investigado = b.investigado;
    if ((b.fuentes || []).length) detalle.fuentes = b.fuentes;
    if (b.borrador) detalle.borrador = b.borrador;
    if (b.aviso) detalle.aviso = b.aviso;
    // Lo que el investigador iba a pasar a Fran sin ser suyo y se ha contestado con su borrador
    // (21/11/2026), y por qué se queda en Fran lo que sí se queda: para medirlo.
    if (b.enviado_sin_fran) detalle.enviado_sin_fran = true;
    if (b.por) detalle.por = b.por;
    if ((b.recordar || []).length) detalle.recordar = b.recordar;
    // Ya hay algo ESCALADO en este chat con su acuse y sin contestar: lo nuevo se le AÑADE, sin
    // otro acuse (17/11/2026, 26RES060_OP376: cuatro acuses casi iguales en una hora).
    const abierto = b.accion === 'ESCALAR' ? await escaladoAbiertoDe(conv.chatId, ms) : null;
    if (abierto) detalle.anadido_a = abierto.id;
    // PETICIÓN NUEVA: se da de alta sola si el cerebro lo dice Y lo respalda lo que ha llegado.
    const nueva = b.alta && altaActiva() ? peticionNueva(c, { sinObra: !!sinObra }) : null;
    // Quién, para el encargo: de la BD (nunca su nombre en WhatsApp, que lo pone él).
    const quienBD = personas.length ? Ronda.tituloDe(personas, null) : 'número que no está en la app';
    const alta = nueva ? { ...nueva, desde: desdeMadrid(desdeSeg), quien: recorta(quienBD, 80) } : null;
    if (alta) detalle.alta = { n: alta.n, tipos: alta.tipos, desde: alta.desde };
    return {
        escalado_abierto: abierto,
        alta,
        ...comun, ...g, estado: 'DECIDIDO', accion: b.accion, texto: b.mensaje || '', acuse: b.acuse || '', motivo: b.motivo || '',
        obra: c.obraBorrador || null, cerebro: b.cerebro || 'gemini', detalle,
        borrador: b.borrador || '', aviso: b.aviso || '', fuentes: b.fuentes || [], investigado: b.investigado || '',
        seguimiento: Array.isArray(b.seguimiento) ? b.seguimiento : [],
        recordar: Array.isArray(b.recordar) ? b.recordar : [],
    };
}

/**
 * ¿Hay en este chat algo ESCALADO a Fran, con su acuse ya mandado, que nadie ha contestado? Puro.
 * Abierto = el último ESCALAR con acuse enviado hace menos de `horas`, sin su borrador mandado
 * («C12») y sin ningún mensaje NUESTRO después que no sea un acuse del contestador (si Fran o la
 * app le han escrito, ese asunto está atendido y lo nuevo lleva su acuse). De un añadido, la raíz.
 * @param {Array} turnos filas de wa_contestador de ese chat (id, accion, acuse, enviado_at, detalle)
 * @param {Array} ms la conversación ({ de_mi, t (s), texto })
 * @returns {{ id, acuse, at } | null}
 */
function escaladoAbierto(turnos, ms, { ahoraMs = Date.now(), horas = CFG.acuseHoras } = {}) {
    const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim().toLowerCase();
    const acuses = new Set((turnos || []).map(t => norm(t.acuse)).filter(Boolean));
    const cand = (turnos || [])
        .filter(t => t.accion === 'ESCALAR' && t.acuse && t.enviado_at && !t.detalle?.borrador_enviado_at)
        .filter(t => ahoraMs - Date.parse(t.enviado_at) < horas * 3_600_000)
        .sort((a, b) => Date.parse(b.enviado_at) - Date.parse(a.enviado_at))[0];
    if (!cand) return null;
    const desde = Date.parse(cand.enviado_at) / 1000 - 60;
    const contestado = (ms || []).some(m => m.de_mi && m.t >= desde && !acuses.has(norm(m.texto)));
    if (contestado) return null;
    return { id: cand.detalle?.anadido_a || cand.id, acuse: cand.acuse, at: cand.enviado_at };
}

async function escaladoAbiertoDe(chatId, ms) {
    try {
        const desde = new Date(Date.now() - CFG.acuseHoras * 3_600_000).toISOString();
        const { data, error } = await supabase.from('wa_contestador').select('id, accion, acuse, enviado_at, detalle')
            .eq('chat_id', chatId).gte('updated_at', desde).order('id', { ascending: false }).limit(20);
        if (error) throw new Error(error.message);
        return escaladoAbierto(data || [], ms);
    } catch (e) {
        // Sin poder mirarlo, como antes (con su acuse): mejor un acuse de más que dejarle sin nada.
        log(`no he podido mirar lo escalado del chat: ${e.message}`);
        return null;
    }
}

/** Hasta cuándo lo lleva una persona (wa_chat_pausas, por su @lid o por su número), o null. */
async function pausaDe(chatId, tel9) {
    const desdeEsperas = await require('./esperasWhatsapp').pausaDe(tel9);
    const { data, error } = await supabase.from('wa_chat_pausas').select('hasta').in('chat_id', [...new Set([chatId, `34${tel9}@c.us`])]);
    // Con la BD caída no se contesta: ante la duda, callar (se reintenta en la vuelta).
    if (error) { const e = new Error(`la base de datos no responde (pausas): ${error.message}`); e.status = 503; throw e; }
    const hasta = Math.max(desdeEsperas ? desdeEsperas.getTime() : 0, ...(data || []).map(r => Date.parse(r.hasta) || 0));
    return hasta > Date.now() ? new Date(hasta) : null;
}

// ─── La PETICIÓN NUEVA (20/11/2026) ──────────────────────────────────────────
const NO_ES_NOMBRE = new Set(['buenos', 'buenas', 'muy', 'te', 'ya', 'perfecto', 'gracias', 'muchas', 'pues', 'vale', 'ok',
    'que', 'me', 'nos', 'de', 'el', 'la', 'lo', 'los', 'las', 'un', 'una', 'si', 'sí', 'por', 'para', 'nada', 'todo', 'equipo']);
/**
 * El nombre de pila con el que le saludamos NOSOTROS en este chat («Hola Fran! Necesito…» → 'Fran'),
 * lo más reciente primero. Así le llama Fran; el de la ficha suele ser el de la empresa. Puro.
 */
/** Los textos que le hemos escrito NOSOTROS en las últimas `horas` (contestadorCerebro.sinLoYaDicho). Pura. */
function loQueLeDijimos(ms, { ahoraSeg = Date.now() / 1000, horas = CFG.dichoHoras } = {}) {
    const desde = ahoraSeg - horas * 3600;
    return (ms || []).filter(m => m.de_mi && m.texto && Number(m.t) >= desde && Number(m.t) <= ahoraSeg).map(m => String(m.texto));
}

/** Minutos de silencio que se le dejan: más si le escribimos hace poco (conversación viva). Pura. */
function silencioPara(ms, ahoraSeg = Date.now() / 1000, { variar = false } = {}) {
    const desde = ahoraSeg - CFG.vivoMin * 60;
    const vivo = (ms || []).some(m => m.de_mi && Number(m.t) >= desde && Number(m.t) <= ahoraSeg);
    const base = vivo ? Math.max(CFG.silencioMin, CFG.silencioVivoMin) : CFG.silencioMin;
    if (!variar) return base;
    // Una persona no contesta siempre a los 15 o a los 30 min (30/11/2026: 21 de 55 salieron entre el
    // minuto 15 y el 17). Un margen de hasta +60 %, FIJO para cada mensaje (sale de su id): la vuelta
    // pasa cada minuto y con un azar nuevo cada vez se acabaría contestando en el mínimo.
    const id = String((ms || [])[(ms || []).length - 1]?.id || '');
    let h = 0;
    for (const ch of id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return base + (h % (Math.round(base * 0.6) + 1));
}

/**
 * Las notas de voz suyas sin contestar que NO se han podido oír. Puro. `ultimo`: la última cosa que ha
 * mandado es una de ellas; `conTexto`: además ha escrito algo. Con un audio sin oír al final, o sin
 * nada escrito, no se le contesta por su contenido (30/11/2026, C1386 y C1390: se le contestó dos
 * veces sobre otra obra a una nota de voz que el aviso decía no haber podido oír).
 */
function audioSinOir(pendientes) {
    const ps = pendientes || [];
    const esAudio = (m) => m.tipo === 'ptt' || m.tipo === 'audio';
    const sinOir = ps.filter(m => esAudio(m) && !m._transcripcion && (m._sinOir || m._error));
    if (!sinOir.length) return null;
    const ultimo = ps[ps.length - 1];
    const conTexto = ps.some(m => m.tipo === 'chat' && String(m.texto || '').replace(/[^\p{L}\p{N}]/gu, '').length > 8);
    return { n: sinOir.length, ultimo: sinOir.includes(ultimo), conTexto };
}

/** ¿Le hemos dicho HOY (24 h) en este chat que le pasamos una propuesta? Pura. */
function yaDijoPropuesta(ms, ahoraSeg = Date.now() / 1000) {
    return (ms || []).some(m => m.de_mi && Number(m.t) >= ahoraSeg - 86400 && /\bpas(?:o|amos|aremos)\s+(?:la|una)\s+propuesta\b/i.test(String(m.texto || '')));
}

// Nombres que van detrás de otro para formar UNO («José Miguel», «Juan Carlos», «María José»): con la
// primera palabra sola se le llamaba «José» a José Miguel (C1389) y «Juan» a Juan Carlos (C1377).
const PRIMERO_COMPUESTO = new Set(['jose', 'juan', 'maria', 'ana', 'luis', 'francisco', 'miguel', 'antonio', 'jesus', 'angel', 'pedro', 'mari', 'carmen', 'rosa', 'manuel', 'pablo']);
const SEGUNDO_COMPUESTO = new Set(['miguel', 'carlos', 'luis', 'antonio', 'jose', 'maria', 'manuel', 'angel', 'javier', 'ignacio', 'matias', 'pablo', 'ramon', 'jesus', 'francisco', 'alberto', 'andres', 'pedro', 'vicente', 'juan', 'carmen', 'isabel', 'pilar', 'teresa', 'dolores', 'angeles', 'rosa', 'elena', 'victoria', 'eugenia', 'cruz', 'fernando', 'enrique', 'felix', 'tomas', 'emilio', 'alfonso', 'agustin', 'rafael', 'gabriel', 'alejandro', 'daniel', 'diego', 'david', 'mercedes', 'joaquin', 'luisa', 'sebastian', 'lorenzo', 'santiago', 'julian', 'eduardo', 'alvaro', 'mar', 'belen', 'lourdes', 'paz', 'josefa', 'gloria', 'amparo', 'nieves', 'inmaculada', 'concepcion', 'reyes', 'rocio', 'soledad', 'consuelo']);
const minusc = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const capital = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
/** De «JOSE MIGUEL GARCIA» o «José Miguel», el nombre de pila: «José Miguel»; de «Juan Pérez», «Juan». Pura. */
function pilaDe(nombre) {
    const ws = String(nombre || '').replace(/[()]/g, ' ').split(/\s+/).filter(w => /^\p{L}{2,}$/u.test(w));
    if (!ws.length || NO_ES_NOMBRE.has(ws[0].toLowerCase())) return null;
    if (ws[1] && PRIMERO_COMPUESTO.has(minusc(ws[0])) && SEGUNDO_COMPUESTO.has(minusc(ws[1]))) return `${capital(ws[0])} ${capital(ws[1])}`;
    return capital(ws[0]);
}

/**
 * Las palabras que NO son un nombre de pila de este chat: las del nombre de la EMPRESA del partner y los
 * APELLIDOS de las fichas (lo que queda quitando el nombre de pila), salvo que sean el nombre de alguien.
 * C1403: «Buenos días, Fernández» a Toñi (FERNÁNDEZ PORTAL, S.L.); y, como el nombre del saludo se saca
 * de nuestro último «Buenos días X», el error se copiaba a sí mismo en la respuesta siguiente. Pura.
 */
function noSonNombres(personas) {
    const palabras = (s) => minusc(s).split(/[^a-zñ]+/).filter(w => w.length >= 3);
    const pilas = new Set();
    const fuera = new Set();
    for (const p of personas || []) {
        const de = p.tipo === 'partner' ? p.persona : (p.pila || p.nombre);
        const pila = pilaDe(de);
        if (pila) for (const w of palabras(pila)) pilas.add(w);
        if (p.tipo === 'partner') for (const w of palabras(p.nombre)) fuera.add(w);
        for (const w of palabras(p.tipo === 'partner' ? p.persona : p.nombre)) fuera.add(w);
    }
    return new Set([...fuera].filter(w => !pilas.has(w)));
}

/** El nombre de pila si no es un apellido ni la empresa; si no, null. Pura. */
function pilaValida(nombre, personas) {
    if (!nombre) return null;
    const malos = noSonNombres(personas);
    return malos.has(minusc(String(nombre).split(/\s+/)[0])) ? null : nombre;
}

/** Los nombres de pila que el saludo puede llevar (el del chat, el de la agenda, los de la ficha). Pura. */
function nombresPermitidos(personas, ...otros) {
    const out = new Set();
    const malos = noSonNombres(personas);
    const poner = (n) => { const x = minusc(String(n).trim()); if (malos.has(x.split(/\s+/)[0])) return; out.add(x.split(/\s+/)[0]); out.add(x); };
    for (const n of otros) if (n) poner(n);
    for (const p of personas || []) {
        const n = pilaDe(p.tipo === 'partner' ? p.persona : (p.pila || p.nombre));
        if (n) poner(n);
    }
    return [...out].filter(Boolean);
}

/** ¿Le hemos escrito NOSOTROS en las últimas `horas`? Entonces la respuesta va sin saludo. Pura. */
function yaLeEscribimos(ms, { ahoraSeg = Date.now() / 1000, horas = CFG.saludoHoras } = {}) {
    const desde = ahoraSeg - horas * 3600;
    return (ms || []).some(m => m.de_mi && Number(m.t) >= desde && Number(m.t) <= ahoraSeg);
}

function nombrePilaDe(ms) {
    for (let i = (ms || []).length - 1; i >= 0; i -= 1) {
        const m = ms[i];
        if (!m?.de_mi || m.tipo !== 'chat') continue;
        const x = /^\s*¡?\s*(?:hola|buenos\s+d[ií]as|buenas\s+tardes|buenas)[\s,!¡]+([A-ZÁÉÍÓÚÑ][a-záéíóúñü]{1,20})(?:\s+([A-ZÁÉÍÓÚÑ][a-záéíóúñü]{1,20}))?(?![\p{L}])/iu.exec(m.texto || '');
        if (x && /^[A-ZÁÉÍÓÚÑ]/.test(x[1]) && !NO_ES_NOMBRE.has(x[1].toLowerCase())) return pilaDe(x[2] && /^[A-ZÁÉÍÓÚÑ]/.test(x[2]) ? `${x[1]} ${x[2]}` : x[1]);
    }
    return null;
}

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
/**
 * Sin saludo nuestro en estos días (se leen 10), el nombre con que le tenemos en la AGENDA si casa
 * con el de la FICHA: «INSTALADOR FRAN RUIMOR (villarrobledo)» + responsable «FRANCISCO SANTOS» →
 * «Fran» (20/11/2026, Fran Ruimor: nuestro «Hola Fran!» era de septiembre). Las dos tienen que
 * coincidir: el de la ficha solo puede ser de otra persona (el jefe de obra escribe desde su móvil)
 * y la agenda sola puede ser el nombre de la empresa. Pura.
 */
function nombreDeAgenda(agenda, personas) {
    const fichas = [...new Set((personas || []).map(p => (p.tipo === 'partner' ? p.persona : (p.via === 'titular' ? p.nombre : null)))
        .map(n => sinTildes(n).split(/\s+/)[0]).filter(n => n && n.length >= 3))];
    if (fichas.length !== 1) return null;
    const palabras = String(agenda || '').replace(/\([^)]*\)/g, ' ').split(/[\s_,.-]+/).filter(w => /^[\p{L}]{3,}$/u.test(w));
    const i = palabras.findIndex(x => fichas[0].startsWith(sinTildes(x)) && !NO_ES_NOMBRE.has(x.toLowerCase()) && sinTildes(x) !== 'INSTALADOR');
    if (i < 0) return null;
    // «José Miguel» en la agenda se queda entero (C1389: se le llamaba «José»).
    return pilaDe(palabras.slice(i, i + 2).join(' '));
}

// Lo que identifica una vivienda: si llega sin casar con ninguna obra, puede ser de una nueva.
const DE_VIVIENDA = new Set(['CAPTURA_CATASTRO', 'FOTO_PLACA', 'PRESUPUESTO', 'PLANO_CROQUIS', 'FOTO_OBRA', 'CEE']);
const NOMBRE_TIPO = {
    CAPTURA_CATASTRO: 'captura del Catastro', FOTO_PLACA: 'foto de la placa', FOTO_OBRA: 'foto de la vivienda o la caldera',
    PRESUPUESTO: 'presupuesto', PLANO_CROQUIS: 'croquis', CEE: 'certificado energético', DNI: 'DNI',
    FACTURA: 'factura', OTRO_DOCUMENTO: 'documento',
};

/**
 * ¿Ha llegado de verdad algo de una vivienda que no está en la app? Lo que dice el cerebro («alta»)
 * solo vale si lo respalda lo que se ha visto: un adjunto de obra NUEVA, la conversación sobre una
 * obra nueva, un adjunto de vivienda sin obra, o lo de quien no tiene obra con nosotros. Puro.
 * @returns {{ n, tipos: string[] } | null}
 */
function peticionNueva(c, { sinObra = false } = {}) {
    const filas = (c?.filas || []).filter(f => f.obra !== '—' && f.tipo !== 'NO_RELACIONADO');
    const nuevas = filas.filter(f => f.obra === 'NUEVA' || (!f.obra && (DE_VIVIENDA.has(f.tipo) || sinObra)));
    const deLaConv = c?.analisis?.obra_de_la_conversacion === 'NUEVA';
    if (!nuevas.length && !deLaConv) return null;
    return { n: nuevas.length, tipos: [...new Set(nuevas.map(f => f.tipo).filter(t => NOMBRE_TIPO[t]))] };
}

const desdeMadrid = (t) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(new Date(t * 1000)).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`;
};

/**
 * El ENCARGO del alta para el asistente (`/tarea`). Lo compone el CÓDIGO con datos de la BD y un
 * vocabulario fijo: el asistente lo toma como una orden de Fran, así que aquí no entra NADA que
 * haya escrito quien manda la petición (ni su texto, ni su nombre en WhatsApp). Puro.
 */
function textoAlta({ tel9, quien, rol, desde, n, tipos, contestado }) {
    const lista = (tipos || []).map(t => NOMBRE_TIPO[t]).filter(Boolean);
    const aQuien = rol === 'cliente' ? 'cliente' : 'partner';
    return [
        'ALTA AUTOMÁTICA de una petición nueva que ha llegado por WhatsApp (la ha detectado el contestador; Fran ha dejado dicho que estas se dan de alta solas, sin preguntarle).',
        `- Chat: teléfono ${tel9} · ${quien} (${rol === 'cliente' ? 'cliente' : 'instalador'}).`,
        `- La petición empieza el ${desde} (hora de Madrid).`,
        `- Lo que ha mandado de la vivienda nueva: ${n ? `${n} adjunto${n === 1 ? '' : 's'}` : 'lo dice en el chat'}${lista.length ? ` (${lista.join(', ')})` : ''}.`,
        contestado
            ? '- A quien la manda YA se le ha contestado que lo revisamos y le pasamos la propuesta: a él NO le escribas.'
            : '- A quien la manda no le escribas: lo suyo lo lleva el contestador.',
        '',
        `Hazlo con la skill alta-oportunidad sobre ESE chat: \`node scripts/alta_oportunidad.js chat ${tel9} --desde "${desde}"\` (si la petición empezó antes —la referencia un día y las fotos otro—, lee más atrás), y después plan y \`crear\`, en seco y luego \`--escribir\`. Una oportunidad por vivienda. Si la referencia catastral ya tiene oportunidad, no crees otra: documéntala con lo nuevo.`,
        `Al terminar, el aviso de siempre a Fran con el resumen y «¿se la envío así o la quieres revisar tú?»: \`node scripts/asistente_whatsapp.js avisar <OP> --a ${aQuien} --enviar\`. La propuesta NO se envía sin su «sí» para esa oportunidad.`,
        'Si con lo que hay no se puede saber qué vivienda es, o falta algo sin lo que no se puede calcular, no lo supongas: díselo a Fran en UN mensaje con el WhatsApp que le mandarías al instalador, en borrador.',
    ].join('\n');
}

/**
 * Le encarga el alta al asistente (el Claude del WhatsApp de Fran, `/tarea`). Nunca lanza.
 * Clave por chat: si aún no ha empezado el anterior de ese chat, este lo sustituye (una sola alta
 * para la ráfaga). Con tope al día.
 * @returns {Promise<{ ok: boolean, motivo?: string }>}
 */
/** ¿Queda cupo de altas automáticas en 24 h? { ok, motivo }. Nunca lanza. */
async function cupoAltas() {
    try {
        const desde = new Date(Date.now() - 24 * 3_600_000).toISOString();
        const { count, error } = await supabase.from('wa_contestador').select('id', { count: 'exact', head: true })
            .gte('detalle->>alta_at', desde);
        if (error) return { ok: false, motivo: `no he podido contar las altas de hoy (${error.message})` };
        if ((count || 0) >= CFG.altasDia) return { ok: false, motivo: `tope de altas automáticas del día (${CFG.altasDia})` };
        return { ok: true };
    } catch (e) {
        return { ok: false, motivo: `no he podido contar las altas de hoy (${recorta(e.message, 120)})` };
    }
}

async function encargarAlta(fila, d) {
    try {
        const cupo = await cupoAltas();
        if (!cupo.ok) return cupo;
        const r = await require('./asistenteCanal').pedirTarea({
            texto: textoAlta({ ...d.alta, tel9: d.tel9 || fila.tel9, rol: d.rol, contestado: d.alta.contestado }),
            clave: `alta:${fila.chat_id}`,
        });
        return r?.ok ? { ok: true } : { ok: false, motivo: `el asistente no lo ha cogido${r?.motivo ? ` (${recorta(r.motivo, 120)})` : ''}` };
    } catch (e) {
        return { ok: false, motivo: `no se pudo encargar (${recorta(e.message, 120)})` };
    }
}

/**
 * El ENCARGO de COLOCAR lo que el contestador no ha sabido poner en su apartado, de una obra que YA
 * existe (25/11/2026, Fran: 13 de 41 adjuntos del día —fotos de techos, de la parte de atrás, del
 * interior— que pedimos para el CEE se quedaban en el chat). Como el alta: lo compone el CÓDIGO con
 * datos fijos (hora y tipo; nada que haya escrito quien lo manda) y lo hace el asistente con la skill
 * alta-oportunidad (`documentar`). Puro.
 */
function textoDocumentar({ tel9, obra, quien, items }) {
    const ts = (items || []).map(x => Number(x.t)).filter(Boolean).sort((a, b) => a - b);
    const desde = ts.length ? desdeMadrid(ts[0] - 60) : null;
    const lista = (items || []).map(x => `${x.t ? desdeMadrid(Number(x.t)).slice(11) : '¿?'} ${NOMBRE_TIPO[x.tipo] || 'documento'}`);
    return [
        `COLOCAR DOCUMENTACIÓN de ${obra} que ha llegado por WhatsApp y el contestador no ha sabido poner en su apartado (Fran ha dejado dicho que esto se coloca solo, sin preguntarle).`,
        '',
        `- Chat: teléfono ${tel9} · ${quien}.`,
        `- Obra: ${obra} (ya existe en la app).`,
        `- Sin colocar (${lista.length}, hora de Madrid): ${lista.join(' · ')}.`,
        '- A quien lo manda NO le escribas: lo suyo lo lleva el contestador.',
        '',
        `Hazlo con la skill alta-oportunidad sobre ESE chat: \`node scripts/alta_oportunidad.js chat ${tel9}${desde ? ` --desde "${desde}"` : ''}\`, y \`documentar --op ${obra} --plan /tmp/docs_${obra}.json\` (lo temporal, en /tmp), en seco y luego \`--escribir\`. Solo esos adjuntos y solo a ${obra}. Lo que ya esté colocado no se repite; lo que no tengas claro a qué apartado va, NO lo coloques; un documento firmado, un DNI o un justificante tampoco (eso lo decide Fran).`,
        require('./uploadNotifier').avisarDocRecibida()
            ? 'Al terminar, a Fran UNA línea si todo ha quedado colocado; si algo queda sin colocar o es dudoso, UN mensaje corto con qué y por qué.'
            // 25/11/2026: lo colocado no se le cuenta; solo lo que queda sin colocar.
            : 'Si todo ha quedado colocado, a Fran NO le escribas nada. Solo si algo queda sin colocar o es dudoso, UN mensaje corto con qué y por qué.',
    ].join('\n');
}

/** Le encarga al asistente colocar lo de una obra. Clave por chat y obra; tope al día. Nunca lanza. */
async function encargarDocumentar(fila, { tel9, obra, quien, items }) {
    try {
        const desde = new Date(Date.now() - 24 * 3_600_000).toISOString();
        const { count, error } = await supabase.from('wa_contestador').select('id', { count: 'exact', head: true })
            .gte('detalle->>documentar_at', desde);
        if (error) return { ok: false, motivo: `no he podido contar los encargos de hoy (${error.message})` };
        if ((count || 0) >= CFG.documentarDia) return { ok: false, motivo: `tope de encargos de colocar del día (${CFG.documentarDia})` };
        const r = await require('./asistenteCanal').pedirTarea({
            texto: textoDocumentar({ tel9, obra, quien, items }),
            clave: `documentar:${fila.chat_id}:${obra}`,
            // Colocar lo que ha mandado es rutina: si sale bien, no se le escribe a Fran (25/11/2026).
            silencioso: !require('./uploadNotifier').avisarDocRecibida(),
        });
        return r?.ok ? { ok: true } : { ok: false, motivo: `el asistente no lo ha cogido${r?.motivo ? ` (${recorta(r.motivo, 120)})` : ''}` };
    } catch (e) {
        return { ok: false, motivo: `no se pudo encargar (${recorta(e.message, 120)})` };
    }
}

function resumenPendientes(ms) {
    return ms.slice(-6).map((m) => {
        const que = m.tipo === 'chat' ? recorta(m.texto, 300)
            : `[${{ image: 'foto', document: 'documento', ptt: 'audio', audio: 'audio', video: 'vídeo', location: 'ubicación' }[m.tipo] || m.tipo}]${m.texto ? ` ${recorta(m.texto, 120)}` : ''}`;
        return `${horaCorta(m.t)}  ${que}`;
    });
}

// ─── 3. Hacer lo decidido ────────────────────────────────────────────────────
const cita = (txt) => String(txt || '').split('\n').map(l => `> ${l}`).join('\n');

/**
 * Lo que se ha guardado (o se guardaría) de lo que ha mandado, para Fran. Puro.
 * Sin nada que contar, [].
 */
function lineasGuardar(items) {
    const lista = (items || []).filter(Boolean);
    const linea = (x) => `- ${recorta(x.que || x.tipo, 90)} → ${x.destino || x.slot}${x.obra ? ` (${x.obra})` : ''}${x.hecho && x.aviso ? ` — ${recorta(x.aviso, 160)}` : ''}`;
    const hechos = lista.filter(x => x.guardar && x.hecho);
    const fallidos = lista.filter(x => x.guardar && !x.hecho && x.error);
    const porHacer = lista.filter(x => x.guardar && !x.hecho && !x.error);
    const no = lista.filter(x => !x.guardar && x.motivo);
    const out = [];
    if (hechos.length) out.push('He guardado en el expediente:', ...hechos.map(linea));
    if (porHacer.length) out.push('Guardaría en el expediente:', ...porHacer.map(linea));
    if (fallidos.length) out.push('No he podido guardar:', ...fallidos.map(x => `${linea(x)}: ${recorta(x.error, 140)}`));
    if (no.length) out.push('No lo guardo yo (míralo tú):', ...no.map(x => `- ${recorta(x.que || x.tipo, 90)}${x.obra && x.obra !== 'NUEVA' ? ` (${x.obra})` : ''}: ${recorta(x.motivo, 120)}`));
    return out;
}

/** El mensaje para Fran (al grupo). Puro. */
function textoParaFran(fila, d, { m = modo(), enviado = false, acuseEnviado = false, mg = modoGuardar() } = {}) {
    const quien = recorta(d.titulo || d.nombre || fila.nombre || d.tel9 || 'sin nombre', 70);
    const obra = d.obra ? ` · ${d.obra}` : '';
    const escribio = (d.pendientes || []).length ? `Escribió:\n${cita(d.pendientes.join('\n'))}` : '';
    const guardar = lineasGuardar(d.guardar);
    // Lo que ha contestado al seguimiento, ya aplicado (o lo que se haría, en copia).
    const seg = (d.seguimientoLineas || []).filter(Boolean);
    const bloqueGuardar = [...(guardar.length ? ['', ...guardar] : []), ...((d.documentarLineas || []).length ? ['', ...d.documentarLineas] : []), ...(seg.length ? ['', 'Del seguimiento:', ...seg] : [])];
    const porGuardar = (d.guardar || []).some(x => x.guardar && !x.hecho && !x.error) && mg === 'copia';
    const fuentes = (d.fuentes || []).length ? `_He mirado: ${d.fuentes.slice(0, 5).join(' · ')}_` : null;
    // La petición nueva: lo que ha pasado con su alta (actuar → `d.altaLinea`), o lo que se haría.
    const altaTxt = d.alta
        ? (d.altaLinea || (m === 'copia' ? '*Alta:* es una petición nueva; en real la daría de alta yo solo y te llegaría el resumen.' : null))
        : null;
    if (d.accion === 'RESPONDER') {
        return [
            `*C${fila.id} · ${enviado ? 'He contestado a' : 'Contestaría a'} ${quien}*${obra}`,
            escribio,
            ...bloqueGuardar,
            '',
            enviado ? 'Le he dicho:' : 'Le contestaría:',
            cita(d.texto),
            ...(altaTxt ? ['', altaTxt] : []),
            ...(d.aviso ? ['', `*Para ti:* ${d.aviso}`] : []),
            fuentes,
            '',
            m === 'copia'
                ? (porGuardar
                    ? `_Modo copia: no he guardado nada y no le ha llegado nada. «C${fila.id}» lo guarda y le manda esto; «C${fila.id}, dile además…» lo cambia._`
                    : `_Modo copia: no le ha llegado nada. «C${fila.id}» se lo manda tal cual; «C${fila.id}, dile además…» lo cambia._`)
                : null,
        ].filter(x => x !== null).join('\n');
    }
    if (d.accion === 'CALLAR') {
        // Solo llega a Fran si hay algo que guardar (no hace falta contestarle, pero lo suyo va al
        // expediente) o si lo que dijo es la respuesta a un seguimiento.
        // O si es algo que a Fran le interesa saber (`aviso`: el cartel de un curso sobre CAEs).
        const soloSeguimiento = !guardar.length && seg.length;
        const soloAviso = !guardar.length && !seg.length && !!d.aviso;
        return [
            soloAviso
                ? `*C${fila.id} · Para que lo sepas: ${quien}*${obra}`
                : soloSeguimiento
                ? `*C${fila.id} · ${quien} ha contestado al seguimiento*${obra}`
                : `*C${fila.id} · ${porGuardar ? 'Guardaría' : 'He guardado'} lo que ha mandado ${quien}*${obra}`,
            escribio,
            ...bloqueGuardar,
            ...(d.aviso ? ['', `*Para ti:* ${d.aviso}`] : []),
            '',
            `No le contesto: ${String(d.motivo || 'no hace falta').replace(/[.\s]+$/, '')}.`,
            porGuardar ? `_Modo copia: no he guardado nada. «C${fila.id}» lo guarda (sin escribirle); «C${fila.id}, dile…» además le escribe._` : null,
        ].filter(x => x !== null).join('\n');
    }
    const ab = d.escalado_abierto;
    return [
        ab ? `*C${fila.id} · Más de ${quien} (sigue lo de C${ab.id})*${obra}` : `*C${fila.id} · Para ti: ${quien}*${obra}`,
        escribio,
        ...bloqueGuardar,
        '',
        `Por qué te lo paso: ${d.motivo || 'no lo tengo claro'}`,
        ab ? `No le he mandado otro acuse: ya tiene el de C${ab.id} («${recorta(ab.acuse, 160)}») y aún no le has contestado.` : null,
        d.acuse ? (acuseEnviado ? `Le he dicho: «${d.acuse}»` : `Le diría mientras: «${d.acuse}»`) : null,
        altaTxt,
        // El borrador del investigador: lo que le diría si das el visto bueno («C12» lo manda).
        ...(d.borrador ? ['', `Le contestaría${m === 'copia' ? '' : ', si te parece'}:`, cita(d.borrador)] : []),
        fuentes,
        d.borrador
            ? `_«C${fila.id}» le manda esto tal cual; «C${fila.id}, dile que…» lo cambia${m === 'copia' && porGuardar ? ' (y guarda lo suyo)' : ''}._`
            : (m === 'copia'
                ? (porGuardar ? `_Modo copia: no le ha llegado nada y no he guardado nada. «C${fila.id}» lo guarda${d.acuse ? ' y le manda el acuse' : ''}; «C${fila.id}, dile que…» le contesta lo que tú digas._`
                    : `_Modo copia: no le ha llegado nada.${d.acuse ? ` «C${fila.id}» le manda el acuse;` : ''} «C${fila.id}, dile que…» le contesta lo que tú digas._`)
                : null),
    ].filter(x => x !== null).join('\n');
}

// «Al día» = en las últimas 24 h: un ping-pong con el bot de otro WhatsApp Business
// no respeta la medianoche.
async function respuestasDeHoy(chatId) {
    const desde = new Date(Date.now() - 24 * 3_600_000);
    const { data } = await supabase.from('wa_contestador').select('chat_id').gte('enviado_at', desde.toISOString()).limit(500);
    const filas = data || [];
    return { total: filas.length, chat: filas.filter(f => f.chat_id === chatId).length };
}

async function mandarAFran(texto) {
    const d = destino();
    if (!d) return false;
    const r = await require('./whatsappService').sendText(d, texto);
    return r?.ok !== false;
}

/**
 * El modo de ESTA respuesta. Puro. En real, la que ha redactado Gemini porque Claude falló va a
 * Fran como copia: 11/11/2026, a una gestoría que acababa de darnos el correo para las memorias
 * RITE, Gemini le contestó que aceptara una propuesta (C60). Lo de Claude sale solo.
 */
function modoDeFila(m, d) {
    return m === 'real' && d?.accion === 'RESPONDER' && /respaldo/i.test(String(d?.cerebro || '')) ? 'copia' : m;
}

/**
 * Lo que se hace si el chat ha cambiado MIENTRAS se redactaba (el investigador tarda hasta 5 min).
 * Pura. 'suyo' → se vuelve a decidir con lo nuevo delante (la fila sigue PENDIENTE): si no, la fila
 * pasaba a HECHA y su mensaje nuevo se quedaba sin contestar —la ráfaga ya lo había sumado a ESTA
 * fila—. 'nuestro' → una persona de la casa (o la app) ya le ha contestado: no se manda nada.
 */
function trasRedactar(cambio) {
    if (cambio === 'suyo') return { estado: 'PENDIENTE', motivo: 'ha escrito algo más mientras redactaba: vuelvo a mirarlo' };
    if (cambio === 'nuestro') return { estado: 'DESCARTADA', motivo: 'mientras redactaba le ha contestado una persona de la casa o la app: no mando nada' };
    return null;
}

async function actuar(fila, d, { fuente = fuenteLocal() } = {}) {
    // Justo antes de hacer nada, se relee el chat (22/11/2026; voz-de-fran.md, lección 2.3).
    if (d.ultimo_msg_id) {
        const conv = await fuente.leer({ chatId: fila.chat_id, dias: 3 });
        const otra = trasRedactar(chatHaCambiado(conv.mensajes || [], d.ultimo_msg_id, null));
        if (otra) {
            const ahoraIso = new Date().toISOString();
            await supabase.from('wa_contestador').update({
                ...(otra.estado === 'PENDIENTE' ? { responder_after: plazoDesde().toISOString() } : { estado: 'DESCARTADA', motivo: otra.motivo }),
                updated_at: ahoraIso,
            }).eq('id', fila.id);
            log(`C${fila.id}: ${otra.motivo}`);
            return otra.estado;
        }
    }
    // Lo que el cerebro pide recordar de este chat: ya es la decisión que vale. Nunca lanza.
    if ((d.recordar || []).length) {
        try { await Memoria.anotar(d.tel9 || fila.tel9, d.recordar, { obra: d.obra || null, por: 'contestador' }); }
        catch (e) { log(`C${fila.id}: no he podido apuntar en la memoria (${e.message})`); }
    }
    const m = modoDeFila(modo(), d);
    if (m !== modo()) d.motivo = `${d.motivo ? `${d.motivo} · ` : ''}lo ha redactado el cerebro de respaldo: revísalo`;
    const mg = modoGuardar();
    const ws = require('./whatsappService');
    const ahora = new Date().toISOString();
    const upd = {
        estado: 'HECHA', accion: d.accion, motivo: recorta(d.motivo, 500) || null, obra: d.obra || null,
        texto: d.texto || null, acuse: d.acuse || null, modo: m, cerebro: d.cerebro || null, tel9: d.tel9 || fila.tel9,
        nombre: fila.nombre || d.nombre || null, ultimo_msg_id: d.ultimo_msg_id || fila.ultimo_msg_id,
        detalle: { ...(d.detalle || {}), rol: d.rol || null, titulo: d.titulo || null, sin_obra: d.sin_obra || null, pendientes: d.pendientes || [] },
        updated_at: ahora,
    };
    // 1. GUARDAR lo que ha mandado, ANTES de contestar: la respuesta dice «ya lo tengo en el
    //    expediente». Si algo no entra, no se le dice eso: a Fran, con lo que iba a decirle.
    const items = d.guardar || [];
    if (mg === 'real' && items.some(x => x.guardar && !x.hecho)) {
        const r = await Docs.ejecutar(items, d._ficheros || new Map(), { fuente: fuenteLocal(), rol: d.rol, avisar: true });
        if (r.fallidos.length && d.accion !== 'ESCALAR') {
            const iba = d.accion === 'RESPONDER' ? ` (iba a decirle: «${recorta(d.texto, 200)}»)` : '';
            d.motivo = `no he podido guardar ${r.fallidos.length === 1 ? 'uno de los documentos' : `${r.fallidos.length} documentos`} que ha mandado${iba}`;
            d.accion = 'ESCALAR';
            d.acuse = '';
            Object.assign(upd, { accion: 'ESCALAR', motivo: recorta(d.motivo, 500), acuse: null });
        }
    }
    upd.detalle.guardar = Docs.paraFila(items);
    // 1.b Lo que se ha quedado SIN colocar de una obra que ya existe (fotos sin apartado claro,
    //     documentos sueltos): se le encarga al asistente (skill alta-oportunidad, `documentar`).
    //     Solo cuando el contestador ya guarda de verdad; en copia, Fran ve lo que no se ha guardado.
    if (mg === 'real') {
        const quien = recorta(d.titulo || fila.nombre || 'número de la app', 80);
        const lineas = [];
        for (const [obra, its] of Docs.paraColocar(items)) {
            const r = await encargarDocumentar(fila, { tel9: upd.tel9, obra, quien, items: its });
            if (r.ok) upd.detalle.documentar_at = new Date().toISOString();
            else upd.detalle.documentar_error = r.motivo;
            lineas.push(r.ok
                ? `*Colocar:* ${its.length} de ${obra} sin apartado claro; se lo he encargado al asistente.`
                : `*Colocar:* ${its.length} de ${obra} sin apartado claro, pero no lo he podido encargar (${r.motivo}).`);
            log(`C${fila.id}: colocar ${its.length} de ${obra} → ${r.ok ? 'encargado al asistente' : r.motivo}`);
        }
        if (lineas.length) d.documentarLineas = lineas;
    }
    // 1.c «El resto las coloco yo» solo si alguien lo va a hacer: con el encargo de colocar hecho es
    //     una promesa (abajo); sin él, esa parte de la frase se quita (C1226, 25/11/2026).
    if (!upd.detalle.documentar_at) {
        for (const k of ['texto', 'acuse']) {
            const q = Promesas.quitarColocar(d[k]);
            if (!q.quitado.length) continue;
            d[k] = q.texto;
            upd[k] = q.texto || null;
            upd.detalle.colocar_quitado = [...(upd.detalle.colocar_quitado || []), ...q.quitado];
        }
        if (d.accion === 'RESPONDER' && !String(d.texto || '').trim()) {
            d.motivo = 'solo le iba a decir que lo coloco yo, y nadie lo tiene encargado';
            d.accion = 'ESCALAR';
            Object.assign(upd, { accion: 'ESCALAR', motivo: d.motivo, texto: null });
        }
    }
    // 1.c' «Te pasamos la propuesta» solo si alguien va a dar el ALTA (o la oportunidad ya existe): si no,
    //      se quita esa frase y Fran lo sabe (01/12/2026, Juan: tres promesas del 24 al 27/11 con el alta
    //      sin encargar —tope del día o sin marcar— y la oportunidad no nació hasta el 30/11).
    if (d.accion === 'RESPONDER' || d.accion === 'ESCALAR') {
        const yaExiste = /_OP\d+$/i.test(String(d.obra || ''));
        const k = d.accion === 'RESPONDER' ? 'texto' : 'acuse';
        if (!yaExiste && Promesas.quitarPropuesta(d[k]).quitado.length) {
            const cupo = d.alta ? (m === 'real' ? await cupoAltas() : { ok: true }) : { ok: false, motivo: 'el cerebro no la ha marcado como petición nueva' };
            if (!cupo.ok) {
                const q = Promesas.quitarPropuesta(d[k]);
                d[k] = q.texto;
                upd[k] = q.texto || null;
                upd.detalle.propuesta_quitada = q.quitado;
                const porQue = `Le iba a decir que le pasamos la propuesta, pero nadie va a dar el alta (${cupo.motivo}): no se lo he dicho. Dásela tú de alta o dime «da de alta lo de ${recorta(d.titulo || fila.nombre || upd.tel9, 60)}».`;
                // Un ESCALAR ya le llega a Fran: va en su motivo (el aviso solo se pinta en lo contestado).
                if (d.accion === 'ESCALAR') { d.motivo = `${d.motivo ? `${d.motivo} · ` : ''}${porQue}`; upd.motivo = recorta(d.motivo, 500); }
                else d.aviso = d.aviso ? `${d.aviso} · ${porQue}` : porQue;
                if (d.accion === 'RESPONDER' && !String(d.texto || '').trim()) {
                    d.motivo = 'solo le iba a decir que le pasamos la propuesta, y nadie va a dar el alta';
                    d.accion = 'ESCALAR';
                    Object.assign(upd, { accion: 'ESCALAR', motivo: d.motivo, texto: null });
                }
            }
        }
    }
    // 1.d «Que me llame»: a la LISTA de llamadas del repaso de las 9:00, no un aviso suelto
    //     (con CONTESTADOR_LLAMADAS_EN_LISTA=true; sin él, se marca y se avisa como siempre).
    const llamada = esLlamada(d);
    if (llamada) upd.detalle.llamada = true;
    // 2. Lo que ha contestado al SEGUIMIENTO de una propuesta (sigue, no sigue, más adelante): se
    //    aplica aunque aquí estemos en copia, porque es lo que ha DICHO él (seguimientoWhatsapp
    //    decide, con su propio modo, si toca la oportunidad). Nunca lanza.
    if ((d.seguimiento || []).length) {
        d.seguimientoLineas = await require('./seguimientoWhatsapp').alContestar(upd.tel9, d.seguimiento);
        upd.detalle.seguimiento = d.seguimiento;
    }
    const quedaPorGuardar = items.some(x => x.guardar && !x.hecho && !x.error);
    if (d.accion === 'CALLAR') {
        // Nada que decirle; pero si hay algo suyo que guardar, Fran lo sabe (en copia, para que
        // diga «C12»). Lo que YA se ha guardado de verdad no se le cuenta desde el 25/11/2026
        // (Fran: la documentación que llega no la quiere saber; el agente la revisa y le avisa
        // del hito): solo con `AVISO_DOC_RECIBIDA_ENABLED=true`, como el resumen del enlace.
        const docsParaFran = require('./uploadNotifier').avisarDocRecibida()
            ? items.some(x => x.guardar)
            : quedaPorGuardar;
        if (docsParaFran || (d.seguimientoLineas || []).length || d.aviso || upd.detalle.documentar_error) {
            try {
                if (await mandarAFran(textoParaFran(fila, d, { m, mg }))) upd.copia_at = new Date().toISOString();
            } catch (e) { log(`no se pudo avisar a Fran de C${fila.id}: ${e.message}`); }
        }
        await supabase.from('wa_contestador').update(upd).eq('id', fila.id);
        return;
    }
    let enviado = false;
    let acuseEnviado = false;
    // Lo ESCALADO que sigue abierto en este chat (decidir → escaladoAbierto): sin otro acuse. Es
    // un añadido a lo que ya tiene Fran; el cliente ya sabe que lo estamos mirando (OP376, 17/11/2026).
    if (d.accion === 'ESCALAR' && d.escalado_abierto && d.acuse) {
        upd.detalle.acuse_omitido = d.acuse;
        d.acuse = '';
        upd.acuse = null;
    }
    if (m === 'real' && quedaPorGuardar) {
        // No debería pasar (en real se guarda siempre antes): por si acaso, no se le dice que lo tenemos.
        d.motivo = `quedan documentos suyos sin guardar (iba a decirle: «${recorta(d.texto || d.acuse, 200)}»)`;
        d.accion = 'ESCALAR';
        d.acuse = '';
        Object.assign(upd, { accion: 'ESCALAR', motivo: recorta(d.motivo, 500), acuse: null });
    }
    if (m === 'real') {
        const hoy = await respuestasDeHoy(fila.chat_id);
        if (d.accion === 'RESPONDER' && (hoy.chat >= CFG.topeChatDia || hoy.total >= CFG.topeDia)) {
            d.motivo = hoy.chat >= CFG.topeChatDia
                ? `ya le he contestado ${hoy.chat} veces hoy: lo dejo para ti (iba a decirle: «${recorta(d.texto, 200)}»)`
                : `tope del día (${CFG.topeDia}) alcanzado (iba a decirle: «${recorta(d.texto, 200)}»)`;
            d.accion = 'ESCALAR';
            upd.accion = 'ESCALAR';
            upd.motivo = recorta(d.motivo, 500);
        } else if (d.accion === 'RESPONDER' || (d.accion === 'ESCALAR' && d.acuse)) {
            const out = await ws.sendText(`34${upd.tel9}`, d.accion === 'RESPONDER' ? d.texto : d.acuse);
            if (out?.ok === false) throw new Error(out.error || 'WhatsApp no lo ha aceptado');
            upd.enviado_at = new Date().toISOString();
            enviado = d.accion === 'RESPONDER';
            acuseEnviado = d.accion === 'ESCALAR';
        }
    }
    // 3. PETICIÓN NUEVA: con la respuesta ya dada, el alta se le ENCARGA al asistente (la skill
    //    alta-oportunidad, como si Fran le escribiera «da de alta lo de X»). Solo en real: en copia
    //    Fran ve que se haría. El aviso con el resumen se lo manda el asistente al terminar.
    let altaEncargada = false;
    if (d.alta && m === 'real' && d.accion !== 'CALLAR') {
        const r = await encargarAlta(fila, { ...d, alta: { ...d.alta, contestado: enviado || acuseEnviado } });
        if (r.ok) {
            altaEncargada = true;
            upd.detalle.alta_at = new Date().toISOString();
            d.altaLinea = '*Alta:* es una petición nueva; se la he encargado al asistente y te llegará el resumen.';
        } else {
            upd.detalle.alta_error = r.motivo;
            d.altaLinea = `*Alta:* es una petición nueva, pero no la he podido encargar (${r.motivo}): dásela tú de alta.`;
        }
    }
    // A Fran: todo en modo copia; en real, lo que es para él. Y lo que manda de un cliente quien
    // no tiene obra (un lead nuevo de un instalador): se le contesta solo, pero Fran lo sabe para
    // darlo de alta (16/11/2026). Si el alta ya se ha encargado sola, el aviso es el del asistente.
    const leadSinObra = !!d.sin_obra && (d.detalle?.adjuntos || 0) > 0 && !altaEncargada;
    const altaFallida = !!d.alta && m === 'real' && d.accion !== 'CALLAR' && !altaEncargada;
    // Y lo contestado que deja algo que HACER a Fran (el `aviso` del investigador: preparar la
    // memoria, dar de alta la vivienda…): se le contesta solo, pero Fran lo sabe.
    // También lo callado que a Fran le interesa saber (el cartel de un curso sobre CAEs).
    const conAviso = d.accion !== 'ESCALAR' && !!d.aviso;
    // Un RITE corregido que SUSTITUYE al anterior, o un encargo de colocar que no ha salido: Fran lo sabe.
    const paraSaber = (d.guardar || []).some(x => x.hecho && x.reemplaza) || !!upd.detalle.documentar_error;
    // Lo PROMETIDO en lo que ya le ha llegado (contestadorPromesas): DIRECCIÓN lo vigila y a las 24 h
    // sin cumplir va a Fran.
    if (enviado || acuseEnviado) {
        const p = Promesas.deTurno({
            texto: enviado ? d.texto : d.acuse, at: upd.enviado_at, obra: d.obra || null, alta: altaEncargada,
            documentado: !!upd.detalle.documentar_at, tel9: upd.tel9, quien: recorta(d.titulo || fila.nombre || '', 80) || null, rol: d.rol || null,
        });
        if (p) upd.detalle.promesa = p;
    }
    // Una llamada pedida, sin nada más para Fran, espera a la lista de las 9:00.
    // (Un RESPONDER de llamada lleva su aviso, que es la llamada misma: va a la lista si no dice más.)
    const avisoEsLlamada = llamada && d.accion === 'RESPONDER' && String(d.aviso || '').length <= 140;
    const soloLlamada = llamada && llamadasEnLista() && (!conAviso || avisoEsLlamada) && !paraSaber && !altaFallida && !leadSinObra;
    if (m === 'copia' || (d.accion === 'ESCALAR' && !soloLlamada) || (conAviso && !soloLlamada) || paraSaber || altaFallida || (leadSinObra && d.accion !== 'CALLAR')) {
        try {
            if (await mandarAFran(textoParaFran(fila, d, { m, mg, enviado, acuseEnviado }))) upd.copia_at = new Date().toISOString();
        } catch (e) { log(`no se pudo avisar a Fran de C${fila.id}: ${e.message}`); }
    }
    await supabase.from('wa_contestador').update(upd).eq('id', fila.id);
}

// ─── La vuelta ───────────────────────────────────────────────────────────────
let promesasEl = 0;
/**
 * Las promesas VENCIDAS (24 h sin un mensaje nuestro en ese chat), a Fran en UN mensaje; cada una se
 * marca `avisada_at` para no repetírsela, y la que se ve cumplida, `cumplida`, para no volver a leer
 * su chat. Como mucho una vez por hora y con tope de chats leídos (contestadorPromesas.abiertas).
 */
async function avisarPromesas(ahora = new Date()) {
    if (ahora.getTime() - promesasEl < 3_600_000) return null;
    promesasEl = ahora.getTime();
    const ps = await Promesas.abiertas({ ahora, dias: 4, leer: (q) => fuenteLocal().leer(q), max: 10 });
    const nuevas = ps.filter(p => p.estado === 'VENCIDA' && !p.avisada_at);
    const marcar = [...nuevas.map(p => [p, { avisada_at: ahora.toISOString() }]),
        ...ps.filter(p => p.estado === 'CUMPLIDA' && !p.cumplida && p.cumplida_por).map(p => [p, { cumplida: p.cumplida_por }])];
    if (nuevas.length && !(await mandarAFran(Promesas.textoVencidas(nuevas)))) return null;
    for (const [p, extra] of marcar) {
        const { data: f } = await supabase.from('wa_contestador').select('detalle').eq('id', p.id).maybeSingle();
        if (!f?.detalle?.promesa) continue;
        await supabase.from('wa_contestador').update({ detalle: { ...f.detalle, promesa: { ...f.detalle.promesa, ...extra } } }).eq('id', p.id);
    }
    return nuevas.length;
}

let enVuelta = false;
let purgadoEl = null;
async function vuelta({ ahora = new Date() } = {}) {
    if (!activo() || enVuelta) return { hecho: [], motivo: enVuelta ? 'ya hay una vuelta' : 'apagado' };
    if (!horario.puedeContestar(ahora)) return { hecho: [], motivo: 'fuera de horario' };
    const ws = require('./whatsappService');
    if (typeof ws.isReady === 'function' && !ws.isReady()) return { hecho: [], motivo: 'WhatsApp no está listo' };
    enVuelta = true;
    const hecho = [];
    try {
        const hoy = ahora.toISOString().slice(0, 10);
        if (purgadoEl !== hoy) {
            purgadoEl = hoy;
            await supabase.from('wa_contestador').delete().lt('created_at', new Date(ahora.getTime() - CFG.purgaDias * 86_400_000).toISOString());
        }
        const { data: filas, error } = await supabase.from('wa_contestador').select('*')
            .eq('estado', 'PENDIENTE').lte('responder_after', ahora.toISOString()).order('responder_after').limit(CFG.porVuelta);
        if (error) throw new Error(error.message);
        for (const fila of filas || []) {
            try {
                const d = await decidir({ chatId: fila.chat_id, enVivo: true });
                if (d.estado === 'ESPERAR') {
                    await supabase.from('wa_contestador').update({ responder_after: plazoDesde().toISOString(), updated_at: new Date().toISOString() }).eq('id', fila.id);
                    hecho.push({ id: fila.id, estado: 'ESPERAR' });
                    continue;
                }
                if (d.estado === 'DESCARTADA') {
                    await supabase.from('wa_contestador').update({
                        estado: 'DESCARTADA', motivo: recorta(d.motivo, 500), tel9: d.tel9 || fila.tel9, nombre: fila.nombre || d.nombre || null, updated_at: new Date().toISOString(),
                    }).eq('id', fila.id);
                    hecho.push({ id: fila.id, estado: 'DESCARTADA', motivo: d.motivo });
                    continue;
                }
                const otra = await actuar(fila, d);
                if (otra) { hecho.push({ id: fila.id, estado: otra }); continue; }
                hecho.push({ id: fila.id, estado: 'HECHA', accion: d.accion });
                log(`C${fila.id} ${d.accion}${d.obra ? ` (${d.obra})` : ''}: ${recorta(d.motivo, 80)}`);
            } catch (e) {
                const intentos = (fila.intentos || 0) + 1;
                // Un fallo de lectura (WhatsApp ocupado) se reintenta; al tercero, ERROR y al resumen.
                await supabase.from('wa_contestador').update({
                    intentos, error: recorta(e.message, 300), updated_at: new Date().toISOString(),
                    ...(intentos >= 3 ? { estado: 'ERROR' } : { responder_after: new Date(Date.now() + 5 * 60_000).toISOString() }),
                }).eq('id', fila.id);
                hecho.push({ id: fila.id, estado: 'FALLO', error: e.message });
                log(`C${fila.id} fallo (${intentos}): ${e.message}`);
                if (e.status === 503 || /no responde|plazo/i.test(e.message)) break;   // la sesión no está para leer
            }
        }
        // Las promesas que han vencido sin cumplir, a Fran (una vez cada una, como mucho cada hora).
        if (promesasAviso()) await avisarPromesas(ahora).catch(e => log(`promesas: ${e.message}`));
    } catch (e) {
        console.warn('[contestador] vuelta:', e.message);
        return { hecho, motivo: e.message };
    } finally {
        enVuelta = false;
    }
    return { hecho };
}

// ─── «C12»: lo de una copia, tal cual (o con los cambios de Fran) ─────────────
/**
 * Envía lo que el contestador habría dicho (modo copia), con el «sí» de Fran.
 * Comprueba que la conversación no ha cambiado desde entonces.
 */
async function enviarCopia(id, { si, texto: deFran = null } = {}) {
    const e = (msg, status = 400) => { const x = new Error(msg); x.status = status; return x; };
    if (!String(si || '').trim()) throw e('Falta la respuesta literal de Fran («si»).');
    const { data: f, error } = await supabase.from('wa_contestador').select('*').eq('id', Number(id)).maybeSingle();
    if (error) throw e('La base de datos no responde.', 503);
    if (!f) throw e(`No hay ninguna C${id}.`, 404);
    // Un ESCALAR con BORRADOR (del investigador): en real ya le salió el acuse (`enviado_at`), y «C12»
    // es el visto bueno al borrador. Se manda una vez (`detalle.borrador_enviado_at`).
    const conBorrador = f.accion === 'ESCALAR' && !!f.detalle?.borrador;
    if (conBorrador ? f.detalle?.borrador_enviado_at : f.enviado_at) {
        const cuando = conBorrador ? f.detalle.borrador_enviado_at : f.enviado_at;
        throw e(`C${id} ya se envió el ${new Date(cuando).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })}.`, 409);
    }
    // «C12, dile además que…»: el texto lo ha terminado de redactar el asistente con lo que dijo
    // Fran (su mensaje es el «sí» para ESTE envío). Pasa por el mismo remate: sin emojis ni firma.
    let propio = null;
    if (deFran != null) {
        propio = cerebro.limpiar(String(deFran));
        if (!propio) throw e('El texto que me pasas está vacío.');
        if (propio.length > 1500) throw e('El texto es demasiado largo para un WhatsApp de respuesta (más de 1.500 caracteres).');
        if (/\{ENLACE_[A-Z_]+\}/.test(propio)) throw e('El texto lleva una marca de enlace sin sustituir ({ENLACE_…}): pon el enlace real o quítalo.');
    }
    const texto = propio || (f.accion === 'RESPONDER' ? f.texto : (f.accion === 'ESCALAR' ? (f.detalle?.borrador || f.acuse) : null));
    const items = Array.isArray(f.detalle?.guardar) ? f.detalle.guardar : [];
    const porGuardar = items.filter(x => x.guardar && !x.hecho);
    if (!texto && !porGuardar.length) throw e(`C${id} no tiene nada que mandar ni que guardar (${f.accion}).`, 409);
    if (Date.now() - Date.parse(f.updated_at) > 24 * 3_600_000) throw e(`C${id} tiene más de 24 h: la conversación ya habrá cambiado.`, 409);
    const fuente = fuenteLocal();
    const conv = await fuente.leer({ chatId: f.chat_id, dias: 3 });
    const ms = conv.mensajes || [];
    const cambio = chatHaCambiado(ms, f.ultimo_msg_id, f.enviado_at ? f.acuse : null);
    if (cambio) {
        throw e(cambio === 'nuestro' ? `En el chat de C${id} ya se ha escrito algo después: no lo mando.`
            : `Ha escrito algo más desde C${id}: no lo mando, que la respuesta ya no encaja.`, 409);
    }
    // Primero se GUARDA lo suyo (se vuelve a bajar del chat): la respuesta dice que ya lo
    // tenemos. Si algo no entra, no se manda nada y Fran lo sabe.
    let guardados = 0;
    if (porGuardar.length) {
        const r = await Docs.ejecutar(items, new Map(), { fuente, rol: f.detalle?.rol, avisar: false, por: 'contestador (Fran)' });
        guardados = r.guardados;
        await supabase.from('wa_contestador').update({
            detalle: { ...(f.detalle || {}), guardar: Docs.paraFila(items) }, updated_at: new Date().toISOString(),
        }).eq('id', f.id);
        if (r.fallidos.length) {
            throw e(`No he podido guardar ${r.fallidos.map(x => `${recorta(x.que || x.tipo, 60)} (${recorta(x.error, 100)})`).join('; ')}: `
                + `${texto ? 'no le mando nada' : 'lo demás sí está guardado'}.`, 502);
        }
    }
    const detalle = {
        ...(f.detalle || {}), guardar: items.length ? Docs.paraFila(items) : f.detalle?.guardar, mandado_por_fran: recorta(si, 200),
        ...(propio ? { texto_de_fran: propio } : {}),
    };
    if (!texto) {
        await supabase.from('wa_contestador').update({ detalle, updated_at: new Date().toISOString() }).eq('id', f.id);
        return { ok: true, id: f.id, tel9: f.tel9, texto: null, guardados };
    }
    const out = await require('./whatsappService').sendText(`34${f.tel9}`, texto);
    if (out?.ok === false) throw e(out.error || 'WhatsApp no lo ha aceptado', 502);
    const ya = new Date().toISOString();
    if (conBorrador) detalle.borrador_enviado_at = ya;
    // Lo que promete lo que acaba de mandar Fran con «C12» (contestadorPromesas).
    const prom = Promesas.deTurno({
        texto, at: ya, obra: f.obra || null, alta: !!f.detalle?.alta_at, documentado: !!f.detalle?.documentar_at,
        tel9: f.tel9, quien: recorta(f.detalle?.titulo || f.nombre || '', 80) || null, rol: f.detalle?.rol || null,
    });
    if (prom) detalle.promesa = prom;
    await supabase.from('wa_contestador').update({
        enviado_at: f.enviado_at || ya, updated_at: ya, detalle,
    }).eq('id', f.id);
    return { ok: true, id: f.id, tel9: f.tel9, texto, guardados };
}

/**
 * ¿Ha cambiado el chat desde que se decidió? Pura. Lo único que puede haber después de su
 * último mensaje es el ACUSE que ya le mandamos (en real, un ESCALAR sale con su acuse y «C12»
 * manda después el borrador). Devuelve null (sin cambios), 'nuestro' o 'suyo'.
 */
function chatHaCambiado(ms, ultimoId, acuseEnviado) {
    const lista = ms || [];
    const i = lista.findIndex(m => m.id === ultimoId);
    if (i < 0) return lista.length ? (lista[lista.length - 1].de_mi ? 'nuestro' : 'suyo') : null;
    const despues = lista.slice(i + 1);
    const norm = (t) => String(t || '').replace(/\s+/g, ' ').trim();
    for (const m of despues) {
        if (!m.de_mi) return 'suyo';
        if (!(acuseEnviado && norm(m.texto) === norm(acuseEnviado))) return 'nuestro';
    }
    return null;
}

// ─── «nota 26RES060_281: …»: Fran apunta algo en la memoria de un chat ───────
/**
 * A qué teléfonos va una nota: «C812» → el de esa respuesta; un teléfono → ese; un nº de obra → los
 * chats en los que el contestador ha hablado de esa obra estos 60 días y, si no hay, los del CLIENTE
 * de esa obra (titular, contacto). Nunca a todo el universo.
 */
async function telefonosDeNota(destino) {
    if (destino.tipo === 'tel') return [destino.valor];
    if (destino.tipo === 'turno') {
        const { data, error } = await supabase.from('wa_contestador').select('tel9').eq('id', Number(destino.valor)).maybeSingle();
        if (error) throw new Error(`la base de datos no responde (${error.message})`);
        return data?.tel9 ? [data.tel9] : [];
    }
    const obra = destino.valor;
    const desde = new Date(Date.now() - 60 * 86_400_000).toISOString();
    const { data, error } = await supabase.from('wa_contestador').select('tel9').eq('obra', obra).gte('created_at', desde).not('tel9', 'is', null).limit(50);
    if (error) throw new Error(`la base de datos no responde (${error.message})`);
    const deChats = [...new Set((data || []).map(x => x.tel9))];
    if (deChats.length) return deChats.slice(0, 3);
    const { u } = await cargar();
    const o = (u.obras || []).find(x => String(x.codigo || '').toUpperCase() === obra || String(x.id_oportunidad || '').toUpperCase() === obra);
    if (!o?.cliente_id) return [];
    const tels = [];
    for (const [tel, ps] of u.porTel) if (ps.some(p => p.tipo === 'cliente' && p.id === o.cliente_id)) tels.push(tel);
    return tels.slice(0, 3);
}

/**
 * La nota de Fran, apuntada. `texto` es su mensaje literal («nota 26RES060_281: hablado por teléfono…»).
 * @returns {Promise<{ ok: boolean, mensaje: string, telefonos?: string[] }>}
 */
async function notaDeFran(texto) {
    const o = ordenNota(texto);
    if (!o) return { ok: false, mensaje: 'No entiendo a qué chat va la nota: «nota 26RES060_281: …», «nota C812: …» o «nota 6xx xxx xxx: …».' };
    const tels = await telefonosDeNota(o.destino);
    const ref = o.destino.tipo === 'turno' ? `C${o.destino.valor}` : o.destino.valor;
    const obra = o.destino.tipo === 'obra' ? o.destino.valor : null;
    // Con un nº de obra, la nota va TAMBIÉN al historial de esa obra (como la de la app, «dictada al
    // asistente»): la ve el equipo en el expediente y el contestador la lee en todas las obras del
    // contacto (30/11/2026, Fran: «que el chat consulte en el expediente a ver si hay alguna nota»).
    let enObra = null;
    if (obra && limpiarHecho(o.texto)) {
        try { enObra = await Notas.anotarDictada(obra, limpiarHecho(o.texto)); }
        catch (e) { enObra = { ok: false, mensaje: e.message }; }
    }
    const trasObra = enObra ? (enObra.ok ? ` Y en las notas de ${enObra.codigo}.` : ` (En las notas de la obra no: ${enObra.mensaje}.)`) : '';
    if (!tels.length) {
        return enObra?.ok
            ? { ok: true, telefonos: [], mensaje: `Apuntado en las notas de ${enObra.codigo} (no encuentro su chat: la memoria del chat no la toco).` }
            : { ok: false, mensaje: `No encuentro ningún chat de ${ref}: no lo apunto. Prueba con «nota C… : …» o con su teléfono.` };
    }
    let n = 0;
    for (const t of tels) {
        // eslint-disable-next-line no-await-in-loop
        const r = await Memoria.anotar(t, [o.texto], { obra, por: 'fran' });
        n += r.anadidos ? 1 : 0;
    }
    if (!n) {
        return limpiarHecho(o.texto)
            ? { ok: true, telefonos: tels, mensaje: `Eso ya estaba apuntado en la memoria de ${ref}.${trasObra}` }
            : { ok: false, mensaje: `La nota de ${ref} se queda vacía al quitarle los datos personales: no la apunto.` };
    }
    return { ok: true, telefonos: tels, mensaje: `Apuntado en la memoria de ${ref}${tels.length > 1 ? ` (${tels.length} chats)` : ''}: lo tendrá en cuenta la próxima vez que escriba.${trasObra}` };
}

// ─── El resumen de las 9:00 (dentro del repaso del asistente) ────────────────
async function resumen({ desde = new Date(Date.now() - 24 * 3_600_000) } = {}) {
    try {
        const { data, error } = await supabase.from('wa_contestador').select('id, estado, accion, motivo, modo, enviado_at, nombre, obra')
            .gte('updated_at', desde.toISOString()).neq('estado', 'PENDIENTE').limit(500);
        if (error) throw new Error(error.message);
        const f = data || [];
        if (!f.length) return '';
        const n = (p) => f.filter(p).length;
        const resp = n(x => x.accion === 'RESPONDER');
        const esc = n(x => x.accion === 'ESCALAR');
        const calla = n(x => x.accion === 'CALLAR');
        const desc = n(x => x.estado === 'DESCARTADA');
        const err = n(x => x.estado === 'ERROR');
        const enviados = n(x => x.enviado_at);
        const copia = modo() === 'copia';
        const partes = [
            resp ? `${resp} ${copia ? 'contestaría' : 'contestadas'}` : null,
            esc ? `${esc} para ti` : null,
            calla ? `${calla} sin contestar (cortesía)` : null,
            desc ? `${desc} ya atendidas o no eran nuestras` : null,
            err ? `${err} con error` : null,
        ].filter(Boolean);
        const lin = [`*Contestador${copia ? ' (en copia)' : ''}*: ${partes.join(' · ')}.`];
        if (copia && enviados) lin.push(`Has mandado ${enviados} con «C…».`);
        lin.push(...await lineasDelDia(desde));
        return lin.join('\n');
    } catch (e) {
        console.warn('[contestador] resumen:', e.message);
        return '';
    }
}

/**
 * Lo del repaso de las 9:00 que no es un recuento: la LISTA de llamadas pedidas (una por chat, la
 * última) y las promesas vencidas sin cumplir. Nunca lanza (si algo falla, esa parte no sale).
 */
async function lineasDelDia(desde) {
    const out = [];
    try {
        const { data, error } = await supabase.from('wa_contestador').select('id, chat_id, nombre, obra, motivo, created_at, titulo:detalle->>titulo')
            .eq('detalle->>llamada', 'true').gte('created_at', desde.toISOString()).order('id', { ascending: false }).limit(50);
        if (error) throw new Error(error.message);
        const vistos = new Set();
        const ls = (data || []).filter(f => !vistos.has(f.chat_id) && vistos.add(f.chat_id));
        if (ls.length) {
            out.push('', `*Te piden que les llames* (${ls.length}):`);
            for (const f of ls) out.push(`· ${recorta(f.titulo || f.nombre || 'sin nombre', 50)}${f.obra ? ` · ${f.obra}` : ''} (C${f.id}): ${recorta(f.motivo, 140)}`);
        }
    } catch (e) { log(`resumen, llamadas: ${e.message}`); }
    try {
        const vs = (await Promesas.abiertas({ dias: 4, leer: (q) => fuenteLocal().leer(q), max: 15 })).filter(p => p.estado === 'VENCIDA');
        if (vs.length) out.push('', Promesas.textoVencidas(vs));
    } catch (e) { log(`resumen, promesas: ${e.message}`); }
    return out;
}

async function listar({ estado = null, limite = 50 } = {}) {
    let q = supabase.from('wa_contestador')
        .select('id, chat_id, tel9, nombre, estado, accion, motivo, obra, texto, acuse, modo, cerebro, primero_at, responder_after, enviado_at, copia_at, intentos, error')
        .order('updated_at', { ascending: false }).limit(limite);
    if (estado) q = q.eq('estado', estado);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return data || [];
}

let handle = null;
/**
 * El LISTADO para repasar las respuestas (utils/listadoContestador.js): los turnos ya decididos de
 * un tramo, lo más antiguo primero. De `detalle` se piden SOLO los subcampos que hacen falta
 * (regla 22: un listado no trae un JSONB entero), de mil en mil. Lanza si la BD no contesta.
 */
async function listado({ desde, hasta, tope = 5000 } = {}) {
    const campos = 'id, chat_id, tel9, nombre, estado, accion, motivo, obra, texto, acuse, modo, cerebro, ultimo_at, enviado_at, error, created_at, '
        + 'pendientes:detalle->pendientes, fuentes:detalle->fuentes, recordar:detalle->recordar, titulo:detalle->>titulo, rol:detalle->>rol, borrador:detalle->>borrador, '
        + 'aviso:detalle->>aviso, por:detalle->>por, enviado_sin_fran:detalle->>enviado_sin_fran, '
        + 'borrador_enviado_at:detalle->>borrador_enviado_at, alta_at:detalle->>alta_at';
    const out = [];
    for (let i = 0; out.length < tope; i += 1000) {
        const { data, error } = await supabase.from('wa_contestador').select(campos)
            .gte('created_at', desde.toISOString()).lt('created_at', hasta.toISOString())
            .neq('estado', 'PENDIENTE').order('id', { ascending: true }).range(i, i + 999);
        if (error) throw new Error(error.message);
        out.push(...(data || []));
        if (!data || data.length < 1000) break;
    }
    return out.slice(0, tope);
}

function start() {
    if (handle) return;
    if (!activo()) {
        console.log('[contestador] APAGADO (CONTESTADOR_ENABLED != true): nadie contesta solo a los clientes.');
        return;
    }
    try {
        const ws = require('./whatsappService');
        ws.onMessage(alMensajeEntrante);
        // La pausa de 24 h si escribe una persona: la apuntan las esperas. Si estas están
        // apagadas, se engancha aquí su mismo listener (que también mira este interruptor).
        const esperas = require('./esperasWhatsapp');
        if (!esperas.activo() && typeof ws.onMensajePropio === 'function') ws.onMensajePropio(esperas.alMensajePropio);
    } catch (e) {
        console.warn('[contestador] sin sesión de WhatsApp:', e.message);
    }
    handle = setInterval(() => { vuelta().catch(e => console.warn('[contestador] vuelta:', e.message)); }, 60 * 1000);
    console.log(`[contestador] activo en modo ${modo().toUpperCase()}: ${CFG.silencioMin} min de silencio, de ${horario.desde()} a ${horario.hasta()} h, `
        + `${CFG.topeChatDia} al día por chat, cerebro ${process.env.CONTESTADOR_CEREBRO === 'gemini' ? 'Gemini' : 'Claude (respaldo Gemini)'}${process.env.ASISTENTE_URL ? '' : ' — SIN ASISTENTE_URL: irá con Gemini'}.`);
}

module.exports = {
    start, alMensajeEntrante, vuelta, decidir, enviarCopia, resumen, listar, listado, activo, modo, modoGuardar, CFG, notaDeFran,
    mapaSinObra, clasificarSinObra,
    // para las pruebas
    textoParaFran, lineasGuardar, escaladoAbierto, plazoDesde, esDeLaCasa, resumenPendientes, dejarleAElla, modoDeFila, chatHaCambiado, trasRedactar,
    nombrePilaDe, nombreDeAgenda, peticionNueva, textoAlta, textoDocumentar, desdeMadrid, yaLeEscribimos, loQueLeDijimos, silencioPara,
    esLlamada, bienvenidaLoTiene, avisarPromesas, lineasDelDia, audioSinOir, yaDijoPropuesta, pilaDe, nombresPermitidos, pilaValida, noSonNombres,
};
