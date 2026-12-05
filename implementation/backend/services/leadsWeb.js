'use strict';
/**
 * EL AGENTE DE LEADS WEB (2026-12-05).
 *
 * Los que piden «Calcula tu ayuda» en la web (`datos_calculo.origen = 'landing_publica'`) se
 * quedaban en LEAD sin que nadie les escribiera. Este servicio les escribe UNA vez, pidiendo
 * SOLO lo que falta para el estudio, por email (o por WhatsApp si no dejaron email), les
 * recuerda dos veces si no contestan y, en cuanto dan señales (suben algo, contestan), se lo
 * pasa a Fran: llamar si el bono pasa de 1.000 €, o contestar por escrito.
 *
 * El porqué de cada texto y de cada caso (A–F, K, M, G, P, R, N, 0), las decisiones de Fran y la
 * simulación con los leads reales: docs/conocimiento/claude-automatizacion/el-agente-de-leads-web.md
 * La ficha del papel: .claude/agents/leads-web.md. Regla 246, letra (h).
 *
 * Lo que no se rompe:
 *  - Nace APAGADO (`LEADS_WEB_ENABLED`, solo `true` en el VPS): local escribe en la BD de producción.
 *  - Encendido, va en modo COPIA salvo `LEADS_WEB_MODO=real`: lo que le escribiría al lead se lo
 *    manda a Fran (o a `LEADS_WEB_PRUEBA`) con la marca «copia»; al lead no le llega nada y en la
 *    oportunidad no se escribe nada.
 *  - Topes: 20 al día, 5 a la hora, 2 por vuelta; solo de 7 a 21 h de lunes a viernes.
 *  - Claim atómico: la fila de `leads_web_contactos` se crea ANTES de enviar (única por oportunidad).
 *  - WhatsApp: enviado es SENT en la cola (el ACK), no «encolado» (regla 39).
 *  - El historial de la oportunidad se escribe con la RPC `oportunidad_historial_append`
 *    (un append atómico), nunca leyendo y reescribiendo `datos_calculo`.
 *  - Sin emojis, sin presentarse, sin «ya tenemos tus datos». Firma: BROKERGY.
 *  - Nunca lanza: una vuelta que falla se apunta y espera a la siguiente.
 */
const H = require('../utils/horarioWhatsapp');

const deps = { supabase: null, ws: null, email: null, uploads: null, esperas: null, ahora: () => new Date() };
const db = () => deps.supabase || require('./supabaseClient');
const wa = () => deps.ws || require('./whatsappService');
const mail = () => deps.email || require('./emailService');
const subidas = () => deps.uploads || require('./reformaUploadService');
const esperas = () => deps.esperas || require('./esperasWhatsapp');

const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
const CFG = {
    get topeDia() { return num(process.env.LEADS_WEB_TOPE_DIA, 20); },
    get topeHora() { return num(process.env.LEADS_WEB_TOPE_HORA, 5); },
    get topeVuelta() { return num(process.env.LEADS_WEB_TOPE_VUELTA, 2); },
    get cadaMin() { return num(process.env.LEADS_WEB_CADA_MIN, 15); },
    r1Habiles: 3,          // primer recordatorio, a los 3 días hábiles del primer mensaje
    r2Habiles: 5,          // el último, a los 5 días hábiles del primer recordatorio
    cierreHabiles: 5,      // y a los 5 del último, «sin respuesta»
    umbralLlamar: 1000,    // por debajo, se le contesta por escrito (decisión 5, con la cifra FM)
    umbralCeeAntes: 3000,  // por debajo, CEE inicial antes de la propuesta (regla 161)
    colaMaxMs: 45_000,     // lo que se espera al ACK de un WhatsApp antes de dejarlo PENDIENTE_ACK
    atascoMs: 60 * 60_000, // un ENVIANDO más viejo que esto se quedó a medias
};
const activo = () => process.env.LEADS_WEB_ENABLED === 'true';
const modo = () => (process.env.LEADS_WEB_MODO === 'real' ? 'real' : 'copia');
const destinoFran = () => process.env.LEADS_WEB_AVISOS || process.env.ASISTENTE_WHATSAPP_GRUPO || process.env.WHATSAPP_ADMIN_CHAT || null;
const TABLA = 'leads_web_contactos';

// Estados de la fila. VIVOS: el agente todavía tiene algo que hacer o vigilar.
const ESTADOS = ['ENVIANDO', 'PENDIENTE_ACK', 'ESCRITO', 'INTERES', 'RELEVO', 'PARA_FRAN', 'EN_OTRO', 'SIN_RESPUESTA', 'CERRADO', 'EXCLUIDO', 'ERROR'];
const ESPERANDO = ['ESCRITO', 'PENDIENTE_ACK'];
const SE_CIERRAN = ['ENVIANDO', 'PENDIENTE_ACK', 'ESCRITO', 'INTERES', 'RELEVO', 'PARA_FRAN', 'EN_OTRO'];
const MUERTOS = ['RECHAZADA', 'DESCARTADA', 'ANULADA', 'CERRADA', 'CANCELADA', 'BAJA'];
const SE_ESCRIBEN = ['A', 'B', 'C', 'D', 'E', 'F', 'R'];

// ─── Utilidades de texto ─────────────────────────────────────────────────────
const cap = (s) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '');
const diaMadrid = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(d));
const fmtF = (d) => new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit' }).format(new Date(d));
const miles = (n) => String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
const eur = (n) => `${miles(n)} €`;
const yJoin = (a) => (a.length > 1 ? `${a.slice(0, -1).join(', ')} y ${a[a.length - 1]}` : (a[0] || ''));
const diasNaturales = (iso, ahora) => Math.round((Date.parse(diaMadrid(ahora)) - Date.parse(diaMadrid(iso))) / 864e5);
const ult9 = (x) => { const d = String(x || '').replace(/\D/g, ''); return d.length >= 9 ? d.slice(-9) : null; };
const telBonito = (t) => (t ? `${t.slice(0, 3)} ${t.slice(3, 5)} ${t.slice(5, 7)} ${t.slice(7)}` : '');
const recorta = (s, n) => { const t = String(s || ''); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const rc14 = (rc) => { const r = String(rc || '').replace(/\s/g, '').toUpperCase(); return /^[0-9A-Z]{14}/.test(r) ? r.slice(0, 14) : null; };

/** Lo que dice el historial de la oportunidad de un contacto anterior. */
function contactoPrevio(historial) {
    const t = (Array.isArray(historial) ? historial : []).map(e => String(e?.texto || e?.descripcion || '')).join(' \n ');
    if (/Propuesta v\d+ enviada/i.test(t)) return 'propuesta enviada';
    if (/Documentación recibida por chat/i.test(t)) return 'conversación por WhatsApp (ha mandado documentación)';
    if (/Email al cliente/i.test(t)) return 'EMAIL_NUESTRO';
    return null;
}

// ─── La vía FM (decisión 5) ──────────────────────────────────────────────────
// Cuenta para el umbral de la llamada y para el consejo de las facturas de la luz. Nunca en
// reforma (RES080, regla 249), ni en segunda residencia, ni con la obra empezada antes del
// 22/03/2026, ni con caldera de biomasa.
function fmCuenta(c) {
    const v = c.fm || {};
    return c.ficha === 'RES060' && !!v.aplica && !!v.elegible && c.f.vivienda_habitual !== 'segunda'
        && c.f.obra_inicio_fm !== 'antes' && c.f.combustible_actual !== 'biomasa';
}
const bonoLlamada = (c) => (fmCuenta(c) ? Math.max(c.bono, Number(c.fm.eur_fm) || 0) : c.bono);

/** El invierno de las facturas de la luz para una obra que empieza a partir de `d`. */
function inviernoParaObraQueEmpieza(d) {
    const [Y, M] = diaMadrid(d).split('-').map(Number);
    const y = M >= 4 ? Y : Y - 1;
    return { y, desde: `1 de noviembre de ${y - 1}`, hasta: `31 de marzo de ${y}` };
}
function lineaFm(c, ahora) {
    if (!fmCuenta(c)) return null;
    const w = inviernoParaObraQueEmpieza(ahora);
    if (c.estadoObra === 'no_empezada') {
        return `Un consejo mientras tanto: descarga y guarda ya las facturas de la luz del ${w.desde} al ${w.hasta}, las del invierno pasado (no las de este invierno). Aún no sabemos seguro si te harán falta, pero si llega el caso y la obra empieza antes de abril de ${w.y + 1}, son esas las que piden, y las compañías solo dejan descargarlas durante un tiempo. Si la obra empezara más tarde, serían las de este invierno, y ya te lo diríamos.`;
    }
    if (c.f.obra_inicio_fm !== 'desde') return null;
    return `Un consejo mientras tanto: busca y guarda las facturas de la luz del invierno anterior a que empezara la obra, del 1 de noviembre al 31 de marzo (si empezó a partir de abril de 2026, son las del ${w.desde} al ${w.hasta}). Aún no sabemos seguro si te harán falta, pero si llega el caso son esas las que piden, y las compañías solo dejan descargarlas durante un tiempo.`;
}

// ─── El canal ────────────────────────────────────────────────────────────────
/**
 * Por dónde se le escribe. Manda lo que ELIGIÓ en el formulario (`datos_calculo.delivery_preference`,
 * decisión 7) si se le puede escribir por ahí: solo WhatsApp → WhatsApp; email → email. Sin elegir
 * (los leads de antes de guardarla) o con «que me llame un técnico»: email si lo tiene, si no WhatsApp.
 */
function canalDe(l) {
    const pref = Array.isArray(l.pref) ? l.pref : [];
    const wa = pref.includes('whatsapp'), em = pref.includes('email');
    if (wa && !em && l.tel9) return 'whatsapp';
    if (em && l.email) return 'email';
    if (wa && l.tel9) return 'whatsapp';
    return l.email ? 'email' : (l.tel9 ? 'whatsapp' : null);
}

// ─── Clasificar ──────────────────────────────────────────────────────────────
/**
 * El caso de un lead. `l` es el lead ya leído (ver `normalizar`); `ctx` trae lo que no está en
 * el lead: duplicados por referencia catastral (`dupRc`), mismo contacto (`mismoContacto`),
 * conversaciones por email que ve el buzón (`conversacionEmail`) y los excluidos a mano.
 */
function clasificar(l, ctx = {}) {
    const f = l.funnel || {};
    const up = l.up instanceof Set ? l.up : new Set(l.up || []);
    const re = f.reforma_elementos || {};
    const elems = Object.entries(re).filter(([, v]) => v).map(([k]) => k);
    const ficha = String(l.op || '').includes('RES080') ? 'RES080' : 'RES060';
    // Las placas solares con la caldera son el complemento del RES060, no una reforma.
    const esReforma = ficha === 'RES080' || elems.some(e => !['caldera', 'placas'].includes(e));
    const estadoObra = f.obra_estado || 'no_empezada';
    const canal = canalDe(l);
    const pref = Array.isArray(l.pref) ? l.pref : [];
    const c = {
        uuid: l.uuid, op: l.op, nombre: cap(l.nombre), fecha: l.created_at, ficha, elems, estadoObra,
        bono: Number(l.bono) || 0, fm: l.via_fm || {}, f, up, n: Number(l.n) || 0, canal,
        email: l.email || null, tel9: l.tel9 || null, tlf: !!l.tel9, partner: l.partner || null,
        estado: l.estado, municipio: l.municipio || null, rc: rc14(l.ref_catastral),
        // Pidió que le llamara un técnico (y nada más): se le escribe igual, y el aviso a Fran lo dice.
        prefiereLlamada: pref.includes('tecnico') && !pref.includes('email') && !pref.includes('whatsapp'),
    };
    const get = (m, k) => (m && typeof m.get === 'function' ? m.get(k) : (m || {})[k]);

    // 0 · no es del agente: ya lo lleva una persona, o se ha quitado a mano
    if (l.estado !== 'LEAD') return { ...c, caso: '0', motivo: `estado ${l.estado}` };
    if (get(ctx.excluidos, l.op)) return { ...c, caso: '0', motivo: get(ctx.excluidos, l.op) };
    if (get(ctx.conversacionEmail, l.op)) return { ...c, caso: '0', motivo: get(ctx.conversacionEmail, l.op) };
    const prev = contactoPrevio(l.historial);
    if (prev && prev !== 'EMAIL_NUESTRO') return { ...c, caso: '0', motivo: prev };
    // G · la misma vivienda que otra oportunidad VIVA: no se le escribe, se avisa
    if (get(ctx.dupRc, l.op)) return { ...c, caso: 'G', motivo: get(ctx.dupRc, l.op), dupRc: true };
    // P · los de un instalador, aparte (decisión 2); Miguelturra, con su partner (decisión 12)
    if (l.partner) return { ...c, caso: 'P', motivo: `lead de ${l.partner}` };
    if (/MIGUELTURRA/i.test(l.municipio || '')) return { ...c, caso: 'P', motivo: 'Miguelturra sin partner: con los de INSTALACIONES MIGUELTURRA' };
    if (prev === 'EMAIL_NUESTRO') return { ...c, caso: 'R' };
    if (!canal) return { ...c, caso: 'N', motivo: 'ni email ni teléfono' };
    if (get(ctx.mismoContacto, l.op)) return { ...c, caso: 'G', motivo: get(ctx.mismoContacto, l.op), mismoContacto: true };
    // M · obra terminada antes de 2024 (decisión 10): el «no» lo da Fran
    if (estadoObra === 'ejecutada' && f.reforma_ejec_fecha === 'antes2024') return { ...c, caso: 'M', motivo: 'obra terminada antes de 2024' };
    if (estadoObra === 'ejecutada') return { ...c, caso: esReforma ? 'E' : 'D' };
    if (estadoObra === 'a_medias') return { ...c, caso: 'F' };
    if (esReforma) return { ...c, caso: 'C' };
    const tienePpto = f.presupuesto_modo === 'tengo' || f.presupuesto_modo === 'documento' || up.has('DOC_PRESUPUESTO');
    return { ...c, caso: tienePpto ? 'A' : 'B' };
}

/** K · no falta nada que pedirle: no se le escribe, pasa al COMERCIAL (246 f) con aviso a Fran. */
function conK(c, ctx = {}) {
    if (!['A', 'B', 'C'].includes(c.caso)) return c;
    const r = redactar(c, ctx);
    return r && r.items.length === 0 ? { ...c, caso: 'K', motivo: 'no falta nada que pedirle: material completo' } : c;
}

// ─── Qué falta (solo lo que cambia el resultado y no se puede deducir) ───────
function faltaCalderaPlaca(c, yaQuitada) {
    const caldera = c.up.has('FOTO_CALDERA_ANTES');
    const placa = c.up.has('FOTO_PLACA_CALDERA_ANTES');
    if (caldera && placa) return [];
    if (yaQuitada) return ['Lo que había antes: una foto de la caldera antigua y de su placa de características, aunque sea del móvil y de antes de quitarla. Si no la tienes, dinos la marca, el modelo y el combustible.'];
    if (!caldera && !placa) return ['Una foto de la caldera en su cuarto y otra de su placa de características (la pegatina con la marca, el modelo y los datos técnicos; suele estar en un lateral o detrás de la tapa).'];
    if (!placa) return ['Una foto de la placa de características de la caldera (la pegatina con la marca, el modelo y los datos técnicos).'];
    return ['Una foto de la caldera en su cuarto, donde se vea entera.'];
}
function faltaPresupuesto(c) {
    if (c.up.has('DOC_PRESUPUESTO')) return [];
    if (c.f.presupuesto_modo === 'tengo' && Number(c.f.presupuesto_eur) > 0) return [`El presupuesto de la obra en PDF o en foto (el de ${eur(c.f.presupuesto_eur)} que nos indicas): ahí viene el equipo exacto, y con él el estudio sale con la cifra buena.`];
    if (c.f.presupuesto_modo === 'tengo') return ['El presupuesto de la obra en PDF o en foto: ahí viene el equipo exacto, y con él el estudio sale con la cifra buena.'];
    return ['El presupuesto de tu instalador. Si todavía no lo tienes, pídeselo y nos lo reenvías: el estudio se hace sobre el equipo que te vayan a poner.'];
}
const sinInstalador = (c) => !c.up.has('DOC_PRESUPUESTO') && c.f.presupuesto_modo !== 'tengo' && c.f.presupuesto_modo !== 'documento';
function faltaPatio(c) {
    if (c.bono >= CFG.umbralCeeAntes || c.up.has('FOTO_PATIOS_INTERIORES')) return [];
    return ['Si la casa tiene patio o corral, una foto de cada pared que da a él, donde se vean sus ventanas. Las de la calle no hacen falta: esas las vemos nosotros.'];
}
function faltaPlacas(c) {
    const f = c.f;
    if (f.placas_estado !== 'si') return [];
    if (f.placas_kwp_nose || !f.placas_kwp) return ['De las placas solares que ya tienes: la potencia (en kW). Si no la sabes, una foto de la pegatina del inversor nos vale.'];
    if (Number(f.placas_kwp) > 15) return [`Nos indicas ${String(f.placas_kwp).replace('.', ',')} kW de placas solares: ¿es correcto? En una vivienda lo normal es entre 3 y 10 kW. Si tienes a mano la pegatina del inversor o la factura de las placas, una foto nos vale.`];
    return [];
}
const ENV = ['ventanas', 'cubierta', 'paredes', 'suelo'];
const NOMBRE_ENV = { ventanas: 'las ventanas', cubierta: 'la cubierta', paredes: 'las paredes', suelo: 'el suelo' };
function faltaEnvolventeAntes(c) {
    const out = [];
    if ((c.elems.includes('ventanas') || c.elems.includes('paredes')) && !c.up.has('FOTO_VENTANAS_ANTES') && !c.up.has('FOTO_FACHADA_ANTES'))
        out.push('Una foto de cada fachada de la casa, también la de atrás y las que den al patio, donde se vean las ventanas como están ahora; y una de cerca de una ventana (marco y cristal).');
    if (c.elems.includes('cubierta') && !c.up.has('FOTO_CUBIERTA_ANTES')) out.push('Una foto de la cubierta (o del bajo cubierta) tal como está ahora.');
    if (c.elems.includes('suelo') && !c.up.has('FOTO_SUELO_ANTES')) out.push('Una foto del suelo que vais a aislar, como está ahora.');
    return out;
}
const PARTE = { caldera: 'la aerotermia', ventanas: 'las ventanas', paredes: 'el aislamiento', cubierta: 'la cubierta', suelo: 'el suelo', placas: 'las placas solares', aires: 'los aires' };
const NOMBRE_ELEM = { caldera: 'el cambio de la caldera por aerotermia', ventanas: 'las ventanas', paredes: 'el aislamiento de las paredes', cubierta: 'la cubierta', suelo: 'el suelo', placas: 'las placas solares', aires: 'los aires acondicionados' };
const obraTxt = (c) => yJoin(c.elems.map(x => NOMBRE_ELEM[x] || x)) || 'la aerotermia';

// ─── Los textos ──────────────────────────────────────────────────────────────
const LINEA_FACTURA = 'Un aviso importante: la obra puede empezar cuando quieras, pero hasta que no te avisemos de que el certificado energético de partida está presentado, que no te emitan la factura definitiva (un anticipo sí puede).';
const LINEA_FACTURA_F = 'Lo más urgente: que no te emitan ninguna factura más, ni la definitiva, hasta que te avisemos. Antes hay que hacer el certificado energético de cómo estaba la casa, y tiene que ir antes de la factura.';
const LINEA_TLF = 'Y si nos dejas un teléfono, te llamamos y lo vemos en cinco minutos.';
const LINEA_GRATIS = 'El estudio no tiene coste ni compromiso, y no tienes que adelantar nada.';
const LINEA_TARDE = 'Perdona que no te hayamos escrito antes.';
const FIRMA = 'Un saludo,\nBROKERGY';
const PREG_CESION = 'Y una pregunta importante: ¿has firmado ya con alguna empresa, o con tu instalador, algún documento para ceder o vender el ahorro de energía de esta obra (lo que se llama «certificados de ahorro energético» o CAE)? El ahorro de una obra solo se puede ceder una vez: si ya lo has firmado con otra entidad, nosotros no podemos tramitarlo, y es mejor saberlo ahora.';
const SIN_ENLACE = '[enlace de subida: se pone al enviar]';
// El enlace va en su línea en el email: `buildSolicitudEmail` lo convierte en el botón «Subir la documentación».
const lineaSubir = (canal, url) => (canal === 'email'
    ? `Puedes contestar a este correo con los archivos, o subirlos aquí:\n${url || SIN_ENLACE}`
    : `Puedes mandárnoslo por aquí mismo o subirlo en este enlace: ${url || SIN_ENLACE}`);
const lineaEscaparate = (url) => (url ? `Si todavía no tienes instalador, aquí puedes ver instaladores que trabajan con nosotros y elegir tú el que quieras: ${url}` : null);
const lista = (items) => items.map((t, i) => `${i + 1}. ${t}`).join('\n');
const hola = (c) => `Hola${c.nombre ? ` ${c.nombre}` : ''}:`;
function cuando(iso, ahora) {
    const d = diasNaturales(iso, ahora);
    return d <= 0 ? 'hoy' : d === 1 ? 'ayer' : `el ${fmtF(iso)}`;
}

function asuntoDe(c) {
    if (c.caso === 'D' || c.caso === 'E') return `Tu obra ya hecha: lo que necesitamos para ver si entra (${c.op})`;
    if (c.caso === 'F') return `Tu obra empezada: lo urgente y lo que necesitamos (${c.op})`;
    if (c.caso === 'C') return `Tu ayuda por la reforma: lo que necesitamos (${c.op})`;
    if (c.caso === 'R') return `Re: tu ayuda por la aerotermia (${c.op})`;
    return `Tu ayuda por la aerotermia: lo que necesitamos (${c.op})`;
}

/** Las otras solicitudes del mismo contacto, dicho en una frase. */
function fraseConOtras(c, otras) {
    if (!otras || !otras.length) return null;
    const n = otras.length + 1;
    const cuantas = n === 2 ? 'dos' : String(n);
    const mismoDia = otras.every(o => diaMadrid(o.fecha) === diaMadrid(c.fecha));
    return `Vemos que hiciste ${cuantas} solicitudes${mismoDia ? ' el mismo día' : ''}, cada una con una dirección distinta. Si son ${n === 2 ? 'dos' : 'varias'} viviendas, mándanos lo de cada una diciéndonos de cuál es; si es la misma casa, dínoslo y las juntamos.`;
}

/**
 * El primer mensaje. `ctx`: `ahora`, `enlace` (el de subida), `escaparate` (URL o null) y
 * `conOtra` (op → otras solicitudes del mismo contacto). Devuelve { asunto, cuerpo, items } o null.
 */
function redactar(c, ctx = {}) {
    const ahora = ctx.ahora || new Date();
    const canal = c.canal;
    if (!canal) return null;
    let intro;
    let items = [];
    const extra = [];
    const tarde = diasNaturales(c.fecha, ahora) > 21 ? ` ${LINEA_TARDE}` : '';
    const escaparate = lineaEscaparate(ctx.escaparate);
    switch (c.caso) {
        case 'A':
        case 'B': {
            const yaSubido = c.n > 0;
            intro = yaSubido
                ? `Gracias por las fotos que nos has subido para la ayuda de la aerotermia.${tarde} Para preparar tu estudio solo nos falta:`
                : `Sobre la solicitud que hiciste ${cuando(c.fecha, ahora)} en la web para la ayuda de la aerotermia.${tarde} Para prepararte el estudio necesitamos lo siguiente:`;
            items = [...faltaCalderaPlaca(c), ...faltaPresupuesto(c), ...faltaPatio(c), ...faltaPlacas(c)];
            if (yaSubido && items.length === 1 && c.f.presupuesto_modo === 'tengo' && !c.up.has('DOC_PRESUPUESTO'))
                extra.push('Si no lo encuentras, no te preocupes: con lo que nos has mandado te preparamos el estudio igualmente y lo ajustamos después.');
            if (sinInstalador(c) && escaparate) extra.push(escaparate);
            extra.push(LINEA_FACTURA);
            break;
        }
        case 'C': {
            intro = `Sobre la solicitud que hiciste ${cuando(c.fecha, ahora)} en la web para la ayuda por la reforma (${obraTxt(c)}).${tarde} Para prepararte el estudio necesitamos lo siguiente:`;
            if (c.elems.includes('caldera') && c.f.combustible_actual && c.f.combustible_actual !== 'electrica') items.push(...faltaCalderaPlaca(c));
            items.push(...faltaEnvolventeAntes(c));
            if (!c.up.has('DOC_PRESUPUESTO')) items.push(c.f.presupuesto_modo === 'tengo' && Number(c.f.presupuesto_eur) > 0
                ? `El presupuesto de la obra en PDF o en foto (el de ${eur(c.f.presupuesto_eur)} que nos indicas).`
                : `Los presupuestos de cada parte (${yJoin(c.elems.map(x => PARTE[x] || x))}). Si alguno aún no lo tienes, mándanos los que haya y el resto cuando lleguen.`);
            items.push(...faltaPlacas(c));
            if (sinInstalador(c) && escaparate) extra.push(escaparate);
            extra.push(LINEA_FACTURA);
            break;
        }
        case 'F': {
            intro = `Sobre la solicitud que hiciste ${cuando(c.fecha, ahora)} en la web para la ayuda por la obra (${obraTxt(c)}).${tarde} ${LINEA_FACTURA_F}\n\nPara eso necesitamos:`;
            if (c.elems.includes('caldera') || c.ficha === 'RES060') items.push(...faltaCalderaPlaca(c, false).map(t => t.replace(/^Una foto de la caldera en su cuarto/, 'Una foto de la caldera en su cuarto (si ya la habéis quitado, la que tengas de antes)')));
            items.push(...faltaEnvolventeAntes(c));
            items.push('Qué parte de la obra está ya hecha y qué falta.');
            items.push('Los presupuestos de cada parte y, si ya te han hecho alguna factura o te han pedido un anticipo, también, con su fecha.');
            extra.push(PREG_CESION);
            break;
        }
        case 'D':
        case 'E': {
            intro = `Sobre la solicitud que hiciste ${cuando(c.fecha, ahora)} en la web.${tarde} Como la obra (${obraTxt(c)}) ya está hecha, antes de nada tenemos que comprobar que se puede tramitar. Para eso necesitamos:`;
            if (!c.up.has('DOC_FACTURAS')) items.push('Las facturas de la obra, todas: con la primera y la última vemos las fechas.');
            const conAero = c.elems.includes('caldera') || c.caso === 'D';
            if (!c.up.has('DOC_RITE') && !c.up.has('DOC_FIN_OBRA')) items.push(conAero
                ? 'Cuándo terminó la obra. Si el instalador te dio el certificado de la instalación térmica (el «RITE»), mándanoslo: lleva la fecha.'
                : 'Cuándo terminó la obra (el día aproximado nos vale; si te dieron algún certificado de final de obra, mándanoslo).');
            if (conAero) {
                items.push(...faltaCalderaPlaca(c, true));
                const ext = c.up.has('FOTO_UNIDAD_EXTERIOR') && c.up.has('FOTO_UNIDAD_EXTERIOR_PLACA');
                const int = c.up.has('FOTO_UNIDAD_INTERIOR') || c.up.has('FOTO_ACS_DEPOSITO');
                if (!ext || !int) items.push(ext
                    ? 'Lo que se ha instalado: una foto de la unidad interior de la aerotermia (o del depósito), con su placa de características.'
                    : 'Lo que se ha instalado: fotos de la unidad exterior de la aerotermia y de la interior (o del depósito), con sus placas de características.');
            }
            const env = c.elems.filter(e => ENV.includes(e)).map(e => NOMBRE_ENV[e]);
            if (env.length && !c.up.has('OTROS_DESPUES'))
                items.push((c.f.reforma_fotos === 'si' ? `Las fotos de antes y de después de ${yJoin(env)} que nos dices que tienes.` : `Fotos de antes y de después de ${yJoin(env)}.`) + (c.elems.includes('paredes') ? ' Si tienes alguna de durante la obra del aislamiento, también.' : ''));
            const ceeA = c.up.has('DOC_CEE_EXISTENTE');
            const ceeD = c.up.has('DOC_CEE_POSTERIOR');
            if (ceeA && !ceeD) items.push('El certificado energético de después de la obra, si se hizo (el PDF y, si lo tienes, el fichero XML, con su justificante de registro).');
            else if (!ceeA && !ceeD) items.push(c.f.reforma_cee_ambos === 'si'
                ? 'Los dos certificados energéticos que nos dices que tienes, el de antes y el de después de la obra: los PDF y, si te los dieron, los ficheros XML, con el justificante de registro de cada uno.'
                : 'Si se hizo un certificado energético antes de la obra, o después, mándanoslo (el PDF y, si lo tienes, el fichero XML).');
            if (c.n > 0) intro = intro.replace('Sobre la solicitud que hiciste', 'Gracias por todo lo que nos has subido de la solicitud que hiciste');
            extra.push(PREG_CESION);
            break;
        }
        case 'R': {
            intro = `Te escribimos otra vez por lo de la aerotermia (${c.op}). Para prepararte el estudio nos sigue faltando:`;
            items = [...faltaCalderaPlaca(c), ...faltaPresupuesto(c), ...faltaPatio(c), ...faltaPlacas(c)];
            extra.push('En cuanto lo tengamos, te lo preparamos. Y si ya no te interesa, dínoslo sin problema y no te escribimos más.');
            break;
        }
        default: return null;
    }
    const otras = ctx.conOtra && (typeof ctx.conOtra.get === 'function' ? ctx.conOtra.get(c.op) : ctx.conOtra[c.op]);
    const frase = fraseConOtras(c, otras);
    if (frase) intro = intro.replace(/(\s)(Para prepararte|Para preparar|Para eso)/, `$1${frase} $2`);
    extra.unshift(lineaSubir(canal, ctx.enlace));
    if (canal === 'email' && !c.tlf) extra.push(LINEA_TLF);
    if (['A', 'B', 'C'].includes(c.caso)) extra.push(LINEA_GRATIS);
    const fm = lineaFm(c, ahora);
    if (fm && c.caso !== 'R') extra.push(fm);
    const cuerpo = [hola(c), '', intro, '', lista(items), '', ...extra.flatMap(x => [x, '']), FIRMA].join('\n');
    return { asunto: canal === 'email' ? asuntoDe(c) : null, cuerpo, items };
}

/** El primer recordatorio (R1): lo mismo que falta, otra vez. */
function redactarR1(c, ctx = {}) {
    const base = redactar({ ...c, caso: c.caso === 'R' ? 'A' : c.caso }, ctx);
    const items = base ? base.items : [];
    const urgente = c.caso === 'F';
    const intro = `Te escribimos otra vez por la solicitud que hiciste en la web (${c.op}).${urgente ? ` ${LINEA_FACTURA_F}\n\nPara eso nos falta:` : ' Para seguir nos falta:'}`;
    const cierre = `${['D', 'E', 'F'].includes(c.caso) ? 'En cuanto lo tengamos, te decimos cómo seguir.' : 'En cuanto lo tengamos, te preparamos el estudio.'} Y si ya no te interesa, dínoslo sin problema y no te escribimos más.`;
    const partes = [hola(c), '', intro, ''];
    if (items.length) partes.push(lista(items), '');
    partes.push(lineaSubir(c.canal, ctx.enlace), '', cierre, '', FIRMA);
    return { asunto: c.canal === 'email' ? `Re: ${asuntoDe(c).replace(/^Re: /, '')}` : null, cuerpo: partes.join('\n'), items };
}

/** El último recordatorio (R2, Anexo 2 del documento). */
function redactarR2(c, ctx = {}) {
    const enlace = ctx.enlace || SIN_ENLACE;
    const pide = c.canal === 'email'
        ? `Te escribimos por última vez por tu solicitud de la ayuda (${c.op}). Si todavía te interesa, contesta a este mensaje o sube lo que te pedíamos aquí:\n${enlace}`
        : `Te escribimos por última vez por tu solicitud de la ayuda (${c.op}). Si todavía te interesa, contesta a este mensaje o sube lo que te pedíamos aquí: ${enlace}`;
    const cuerpo = [hola(c), '', pide, '', 'Si no, damos tu solicitud por cerrada. Y si más adelante haces la obra, escríbenos antes de empezar y lo retomamos.', '', FIRMA].join('\n');
    return { asunto: c.canal === 'email' ? `Re: ${asuntoDe(c).replace(/^Re: /, '')}` : null, cuerpo, items: [] };
}

/** M · el «no podemos» de una obra de antes de 2024: borrador para Fran, no sale solo. */
function borradorNoPodemos(c) {
    return [hola(c), '', 'Gracias por tu solicitud. Nos indicas que la obra terminó antes de 2024, y por desgracia las ayudas por ahorro de energía solo se pueden pedir para obras terminadas desde 2024, así que esta no podemos tramitarla.', '',
        'Si más adelante haces otra obra en casa (ventanas, aislamiento, aerotermia), escríbenos antes de empezar y lo vemos.', '', FIRMA].join('\n');
}

// ─── Los avisos a Fran ───────────────────────────────────────────────────────
const NOMBRE_SLOT = { FOTO_CALDERA_ANTES: 'la caldera', FOTO_PLACA_CALDERA_ANTES: 'su placa', FOTO_FACHADA_PRINCIPAL: 'la fachada', FOTO_PATIOS_INTERIORES: 'el patio', DOC_PRESUPUESTO: 'el presupuesto', FOTO_VENTANAS_ANTES: 'las ventanas', FOTO_FACHADA_ANTES: 'otras fachadas', DOC_PLANOS: 'planos', FOTO_ACS_ANTES: 'el ACS', FOTO_SUELO_ANTES: 'el suelo', FOTO_CUBIERTA_ANTES: 'la cubierta', DOC_FACTURAS: 'las facturas', DOC_CEE_EXISTENTE: 'el CEE de antes', DOC_CEE_POSTERIOR: 'el CEE de después', FOTO_UNIDAD_EXTERIOR: 'la unidad exterior', FOTO_UNIDAD_INTERIOR: 'la unidad interior', FOTO_ACS_DEPOSITO: 'el depósito' };
function corto(t) {
    return /^Una foto de la caldera|^Lo que había antes/.test(t) ? 'la caldera y su placa' : /^Una foto de la placa/.test(t) ? 'la placa de la caldera'
        : /^El presupuesto|^Los presupuestos/.test(t) ? 'el presupuesto' : /^Si la casa tiene patio/.test(t) ? 'las paredes del patio'
            : /^De las placas/.test(t) ? 'los kW de las placas' : /^Nos indicas/.test(t) ? 'confirmar los kW de las placas'
                : t.split(/[:(.]/)[0].trim().replace(/^./, m => m.toLowerCase());
}
const haSubido = (c) => yJoin([...new Set(Object.keys(NOMBRE_SLOT).filter(k => c.up.has(k)).map(k => NOMBRE_SLOT[k]))]) || (c.n ? 'otros ficheros' : 'nada');
const FUEL = { gasoleo: 'gasóleo', gas: 'gas', glp: 'GLP', biomasa: 'biomasa', electrica: 'eléctrica' };
function cabecera(tipo, c) {
    return `${tipo} · ${c.op} · ${c.nombre || 'sin nombre'} · ${cap(c.municipio || '') || 'sin municipio'} · ${c.tel9 ? telBonito(c.tel9) : 'sin teléfono'}`;
}
function lineaObra(c) {
    const fuel = FUEL[c.f.combustible_actual] || c.f.combustible_actual || 'combustible sin decir';
    const pres = c.f.presupuesto_modo === 'tengo' ? (Number(c.f.presupuesto_eur) > 0 ? `presupuesto de ${eur(c.f.presupuesto_eur)} (dice que lo tiene)` : 'dice que tiene presupuesto') : 'sin presupuesto';
    const placas = c.f.placas_estado === 'si' ? (c.f.placas_kwp_nose || !c.f.placas_kwp ? ' Tiene placas solares (no sabe los kW).' : ` Tiene placas solares (${String(c.f.placas_kwp).replace('.', ',')} kW).`) : '';
    const obra = ['C', 'E', 'F'].includes(c.caso) || c.ficha === 'RES080'
        ? `Reforma: ${obraTxt(c)}${c.estadoObra === 'a_medias' ? ' (A MEDIAS)' : c.estadoObra === 'ejecutada' ? ' (YA HECHA)' : ''}`
        : `Caldera de ${fuel} por aerotermia${c.estadoObra === 'ejecutada' ? ' (YA CAMBIADA)' : ''}`;
    const emisor = c.f.emisor_tipo === 'suelo_radiante' ? 'suelo radiante' : 'radiadores';
    return `Pidió el ${fmtF(c.fecha)} por la web. ${obra}, ${emisor}, ${pres}.${placas}${c.f.bono_social === 'si' ? ' Dice que tiene bono social.' : ''}${c.f.titular_type === 'empresa' ? ' Titular EMPRESA.' : ''}${c.prefiereLlamada ? ' En el formulario: «que me llame un técnico» (o no eligió canal, que el formulario guarda igual).' : ''}`;
}
function lineaBono(c) {
    return `Bono estimado: ${eur(c.bono)}${fmCuenta(c) ? ` (por la vía FM, ${eur(c.fm.eur_fm)})` : ''}${c.bono < CFG.umbralCeeAntes ? '; por debajo de 3.000: CEE inicial antes de la propuesta' : ''}.`;
}
const QUE_HABLAR = {
    F: 'Qué hablar: que no le emitan ninguna factura más hasta tener el CEE inicial, qué parte está hecha, y si ha firmado la cesión del ahorro con otra entidad.',
    D: 'Qué hablar: cuándo terminó la obra, si ha firmado la cesión del ahorro con otra entidad y qué documentos tiene.',
    E: 'Qué hablar: cuándo terminó la obra, si ha firmado la cesión del ahorro con otra entidad y qué documentos tiene.',
};
/** El aviso de LLAMAR (o de contestar por escrito si el bono no llega a 1.000 €). */
function avisoLlamar(c, porque, { enviado, items } = {}) {
    const llamar = c.caso === 'F' || bonoLlamada(c) >= CFG.umbralLlamar;
    const via = c.canal === 'email' ? 'Email' : 'WhatsApp';
    const lineas = [
        cabecera(c.caso === 'F' ? 'LLAMAR URGENTE' : llamar ? 'LLAMAR' : 'CONTESTAR POR ESCRITO', c),
        lineaObra(c),
        lineaBono(c),
        `Ha subido: ${haSubido(c)} (${c.n} ficheros).`,
        `${via} del agente: ${enviado ? `${fmtF(enviado)}` : 'todavía no'}. Le pide: ${yJoin((items || []).map(corto)) || 'nada'}.`,
        `Por qué: ${porque}`,
    ];
    lineas.push(llamar
        ? (QUE_HABLAR[c.caso] || 'Qué hablar: si ya tiene instalador y presupuesto, cuándo quiere empezar, y que no le emitan la factura definitiva hasta tener el CEE inicial.')
        : `Con un bono de ${eur(bonoLlamada(c))} se le contesta por escrito; se le llama solo si lo pide.`);
    return lineas.join('\n');
}
function avisoRelevo(c) {
    return [
        cabecera('RELEVO AL COMERCIAL', c),
        lineaObra(c),
        lineaBono(c),
        `Material completo: ha subido ${haSubido(c)} (${c.n} ficheros) y no le falta nada que pedirle. No se le ha escrito la lista.`,
        `Siguiente: el comercial prepara la propuesta y la manda por ${c.canal === 'email' ? 'email' : 'WhatsApp'} (246 f)${c.bono < CFG.umbralCeeAntes ? ', tras el CEE inicial (regla 161)' : ''}.`,
    ].join('\n');
}
function avisoNoPodemos(c) {
    return [
        cabecera('OBRA DE ANTES DE 2024', c),
        lineaObra(c),
        `Un «no» lo das tú: no le ha salido nada. Borrador por ${c.canal === 'email' ? 'email' : 'WhatsApp'}:`,
        '---',
        borradorNoPodemos(c),
    ].join('\n');
}
function avisoDuplicado(c) {
    return [cabecera('DUPLICADO', c), `${c.motivo}.`, 'No se le ha escrito: únelas o cierra esta.'].join('\n');
}

// ─── Días hábiles ────────────────────────────────────────────────────────────
/** `n` días hábiles (L–V, en Madrid) después de `d`, a la primera hora en que se puede insistir. */
function sumarHabiles(d, n) {
    let t = new Date(new Date(d).getTime());
    let k = 0;
    while (k < n) {
        t = new Date(t.getTime() + 864e5);
        const { dia } = H.partesMadrid(t);
        if (dia !== 0 && dia !== 6) k++;
    }
    return H.siguienteApertura(t, { insistir: true });
}

// ─── Leer los leads ──────────────────────────────────────────────────────────
const SEL_DETALLE = [
    'id', 'id_oportunidad', 'created_at', 'prescriptor_id', 'cliente_id', 'ref_catastral',
    'estado:datos_calculo->>estado',
    'mun_in:datos_calculo->inputs->>municipio', 'mun_in2:datos_calculo->inputs->>localidad', 'mun_dc:datos_calculo->>municipio',
    'via_fm:datos_calculo->via_fm', 'funnel:datos_calculo->landing_funnel', 'historial:datos_calculo->historial',
    'bono:datos_calculo->result->financials->>caeBonus', 'bono080:datos_calculo->result->financialsRes080->>caeBonus',
    'ru:datos_calculo->reforma_uploads', 'pref:datos_calculo->delivery_preference',
].join(',');
const trozos = (a, n) => { const out = []; for (let i = 0; i < a.length; i += n) out.push(a.slice(i, i + n)); return out; };
const err = (e) => new Error(`la base de datos no responde (${e.message || e})`);

/** Todos los leads de la web, en ligero: id, número, alta y estado. */
async function listaLigera() {
    const { data, error } = await db().from('oportunidades')
        .select('id, id_oportunidad, created_at, estado:datos_calculo->>estado')
        .eq('datos_calculo->>origen', 'landing_publica').order('created_at', { ascending: false }).limit(3000);
    if (error) throw err(error);
    return data || [];
}

function contarSubidas(ru) {
    const slots = new Set();
    let n = 0;
    for (const [k, v] of Object.entries(ru || {})) {
        const k2 = Array.isArray(v) ? v.length : Array.isArray(v?.files) ? v.files.length : (v ? 1 : 0);
        if (k2 > 0) { slots.add(k); n += k2; }
    }
    return { slots, n };
}

/** El detalle de unos leads (por uuid), con su cliente y su partner. uuid → lead normalizado. */
async function cargarDetalle(ids) {
    const out = new Map();
    if (!ids.length) return out;
    const filas = [];
    for (const t of trozos(ids, 50)) {
        const { data, error } = await db().from('oportunidades').select(SEL_DETALLE).in('id', t);
        if (error) throw err(error);
        filas.push(...(data || []));
    }
    const cids = [...new Set(filas.map(d => d.cliente_id).filter(Boolean))];
    const clientes = new Map();
    for (const t of trozos(cids, 50)) {
        const { data, error } = await db().from('clientes').select('id_cliente, nombre_razon_social, email, tlf, municipio').in('id_cliente', t);
        if (error) throw err(error);
        (data || []).forEach(c => clientes.set(c.id_cliente, c));
    }
    const pids = [...new Set(filas.map(d => d.prescriptor_id).filter(Boolean))];
    const pres = new Map();
    for (const t of trozos(pids, 50)) {
        const { data, error } = await db().from('prescriptores').select('id_empresa, acronimo, razon_social').in('id_empresa', t);
        if (error) throw err(error);
        (data || []).forEach(p => pres.set(p.id_empresa, p.acronimo || p.razon_social || p.id_empresa));
    }
    for (const d of filas) out.set(d.id, normalizar(d, clientes.get(d.cliente_id), d.prescriptor_id ? (pres.get(d.prescriptor_id) || d.prescriptor_id) : null));
    return out;
}

function normalizar(d, cliente, partner) {
    const c = cliente || {};
    const { slots, n } = contarSubidas(d.ru);
    const email = String(c.email || '').trim().toLowerCase();
    return {
        uuid: d.id, op: d.id_oportunidad, created_at: d.created_at, estado: d.estado, ref_catastral: d.ref_catastral,
        partner, municipio: d.mun_in || d.mun_in2 || d.mun_dc || c.municipio || null,
        nombre: String(c.nombre_razon_social || '').trim().split(/\s+/)[0] || '',
        email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null,
        tel9: ult9(c.tlf), funnel: d.funnel || {}, historial: Array.isArray(d.historial) ? d.historial : [],
        via_fm: d.via_fm || null, bono: Number(d.bono080 || d.bono) || 0, up: slots, n,
        pref: Array.isArray(d.pref) ? d.pref.map(v => String(v).toLowerCase()) : [],
    };
}

/** G · misma referencia catastral (14 primeros caracteres) que otra oportunidad VIVA que no es un LEAD. */
async function duplicadosPorRc(leads) {
    const porRc = new Map();
    leads.forEach(l => { const r = rc14(l.ref_catastral); if (r) (porRc.get(r) || porRc.set(r, []).get(r)).push(l); });
    const out = new Map();
    for (const t of trozos([...porRc.keys()], 40)) {
        const { data, error } = await db().from('oportunidades')
            .select('id, id_oportunidad, ref_catastral, estado:datos_calculo->>estado')
            .or(t.map(r => `ref_catastral.ilike.${r}%`).join(','));
        if (error) throw err(error);
        for (const o of data || []) {
            const r = rc14(o.ref_catastral);
            if (!r || o.estado === 'LEAD' || MUERTOS.includes(o.estado)) continue;
            for (const l of porRc.get(r) || []) {
                if (l.uuid === o.id || out.has(l.op)) continue;
                out.set(l.op, `misma vivienda (referencia catastral) que ${o.id_oportunidad}, que ya está ${o.estado}`);
            }
        }
    }
    return out;
}

/**
 * Mismo teléfono o email entre los que se van a escribir: UN mensaje, en el más reciente, que
 * pregunta por las demás. Si el contacto ya tiene una fila viva (ya se le escribió), el nuevo
 * no se escribe aparte.
 */
function agruparContactos(cands, filasVivasPorContacto) {
    const mismoContacto = new Map();
    const conOtra = new Map();
    const grupos = new Map();
    const clave = (c) => [c.tel9 ? `t:${c.tel9}` : null, c.email ? `e:${c.email}` : null].filter(Boolean);
    // unión por cualquiera de las dos claves
    const padre = new Map();
    const raiz = (x) => { while (padre.get(x) !== x) x = padre.get(x); return x; };
    for (const c of cands) {
        padre.set(c.op, c.op);
        for (const k of clave(c)) {
            if (!grupos.has(k)) grupos.set(k, c.op);
            else padre.set(raiz(c.op), raiz(grupos.get(k)));
        }
    }
    const porRaiz = new Map();
    for (const c of cands) { const r = raiz(c.op); (porRaiz.get(r) || porRaiz.set(r, []).get(r)).push(c); }
    for (const g of porRaiz.values()) {
        const ya = g.flatMap(c => clave(c).map(k => filasVivasPorContacto.get(k)).filter(Boolean))[0];
        if (ya) {
            g.forEach(c => mismoContacto.set(c.op, `mismo contacto que ${ya}, a quien ya se le ha escrito: no se le escribe aparte`));
            continue;
        }
        if (g.length < 2) continue;
        g.sort((a, b) => (Date.parse(b.fecha) - Date.parse(a.fecha)));
        const [principal, ...resto] = g;
        const mismaCasa = resto.every(o => o.rc && o.rc === principal.rc);
        resto.forEach(o => mismoContacto.set(o.op, `mismo ${o.tel9 && o.tel9 === principal.tel9 ? 'teléfono' : 'email'} que ${principal.op}${mismaCasa ? ' y la misma vivienda: solicitud repetida' : ', otra referencia catastral (¿dos viviendas?): va en el mismo mensaje que esa'}`));
        if (!mismaCasa) conOtra.set(principal.op, resto.map(o => ({ op: o.op, fecha: o.fecha })));
    }
    return { mismoContacto, conOtra };
}

// ─── El buzón (opcional, solo lectura) ───────────────────────────────────────
/**
 * Quién nos ha escrito por email desde `desde`: email → ms del último correo suyo. Solo con
 * `LEADS_WEB_IMAP=true`; lanza si el buzón falla (y entonces no sale ningún email esa vuelta).
 */
async function correosRecibidos(emails, desde) {
    const out = new Map();
    if (!emails.length || process.env.LEADS_WEB_IMAP !== 'true') return out;
    if (deps.correos) return deps.correos(emails, desde);
    const user = process.env.SMTP_USER;
    const pass = process.env.SMTP_PASS;
    if (!user || !pass) throw new Error('faltan SMTP_USER / SMTP_PASS para leer el buzón');
    const { ImapFlow } = require('imapflow');
    const client = new ImapFlow({
        host: process.env.LEADS_WEB_IMAP_HOST || process.env.LOTE_SO_IMAP_HOST || 'imap.hostinger.com',
        port: 993, secure: true, auth: { user, pass }, logger: false,
    });
    await client.connect();
    try {
        const lock = await client.getMailboxLock('INBOX', { readOnly: true });
        try {
            for (const t of trozos(emails, 20)) {
                const q = t.length === 1 ? { since: desde, from: t[0] } : { since: desde, or: t.map(e => ({ from: e })) };
                const uids = await client.search(q, { uid: true });
                if (!uids || !uids.length) continue;
                for await (const m of client.fetch(uids, { uid: true, envelope: true }, { uid: true })) {
                    const de = String(m.envelope?.from?.[0]?.address || '').toLowerCase();
                    const ms = Date.parse(m.envelope?.date) || 0;
                    if (de && ms > (out.get(de) || 0)) out.set(de, ms);
                }
            }
        } finally {
            lock.release();
        }
    } finally {
        await client.logout().catch(() => {});
    }
    return out;
}

// ─── Enviar ──────────────────────────────────────────────────────────────────
async function esperarCola(id) {
    if (deps.esperarCola) return deps.esperarCola(id);
    const fin = Date.now() + CFG.colaMaxMs;
    while (Date.now() < fin) {
        const { data } = await db().from('whatsapp_queue').select('status, error').eq('id', id).maybeSingle();
        if (data?.status === 'SENT') return 'SENT';
        if (data?.status === 'FAILED') throw new Error(`el WhatsApp no ha salido: ${data.error || 'fallo de WhatsApp'}`);
        await new Promise(r => setTimeout(r, 3000));
    }
    return 'PENDING';
}

/** Al grupo de Fran. Nunca lanza: es un aviso, no puede tumbar lo demás. */
async function mandarAFran(texto) {
    const d = destinoFran();
    if (!d) return false;
    const marca = modo() === 'copia' ? 'LEADS WEB (copia: al lead no se le ha enviado nada)\n' : 'LEADS WEB\n';
    try {
        const r = await wa().sendText(d, `${marca}${texto}`);
        return r?.ok !== false;
    } catch (e) {
        console.warn('[leads-web] aviso a Fran:', e.message);
        return false;
    }
}

/** A dónde va un mensaje en modo copia: `LEADS_WEB_PRUEBA` (emails y/o teléfonos) o el grupo de Fran. */
function destinoCopia(canal) {
    const prueba = String(process.env.LEADS_WEB_PRUEBA || '').split(/[,;\s]+/).filter(Boolean);
    const email = prueba.find(x => x.includes('@'));
    const tel = prueba.filter(x => !x.includes('@')).map(ult9).find(Boolean);
    if (canal === 'email' && email) return { canal: 'email', to: email };
    if (canal === 'whatsapp' && tel) return { canal: 'whatsapp', to: `34${tel}` };
    const fran = destinoFran();
    return fran ? { canal: 'whatsapp', to: fran, grupo: true } : null;
}

/**
 * Manda un mensaje del agente. En modo real, al lead; en copia, a la prueba o a Fran, con la marca.
 * Devuelve { estado: 'ESCRITO'|'PENDIENTE_ACK', colaId, messageId, destino }. Lanza si no sale.
 */
async function enviarMensaje(c, msg, paso) {
    const real = modo() === 'real';
    const dest = real
        ? (c.canal === 'email' ? { canal: 'email', to: c.email } : { canal: 'whatsapp', to: `34${c.tel9}` })
        : destinoCopia(c.canal);
    if (!dest || !dest.to) throw new Error('no hay a quién mandarlo (sin destino de copia)');
    const marcaCopia = `COPIA de prueba: este ${c.canal === 'email' ? 'email' : 'WhatsApp'} iría a ${c.op} (${c.nombre || 'sin nombre'}), paso ${paso}, caso ${c.caso}. Al lead no se le ha enviado nada.`;
    if (dest.canal === 'email') {
        const asunto = real ? msg.asunto : `[COPIA LEADS WEB] ${msg.asunto}`;
        const texto = real ? msg.cuerpo : `${marcaCopia}\n\n${msg.cuerpo}`;
        const html = mail().buildSolicitudEmail({ asunto, mensaje: texto });
        const r = await mail().sendMail({ to: dest.to, subject: asunto, html, text: texto });
        return { estado: 'ESCRITO', messageId: r?.messageId || null, destino: real ? 'lead' : 'prueba' };
    }
    const texto = real ? msg.cuerpo
        : dest.grupo
            ? `LEADS WEB (copia: al lead no se le ha enviado nada)\n${c.op} · caso ${c.caso} · ${paso} · iría por ${c.canal === 'email' ? 'email' : 'WhatsApp'}${msg.asunto ? `\nAsunto: ${msg.asunto}` : ''}\n---\n${msg.cuerpo}`
            : `${marcaCopia}\n\n${msg.cuerpo}`;
    const out = await wa().sendText(dest.to, texto);
    if (out && out.ok === false) throw new Error(out.error || 'WhatsApp no lo ha aceptado');
    const cola = out?.id ? await esperarCola(out.id) : 'SENT';
    return { estado: cola === 'SENT' ? 'ESCRITO' : 'PENDIENTE_ACK', colaId: out?.id || null, destino: real ? 'lead' : (dest.grupo ? 'fran' : 'prueba') };
}

/** Una línea en el historial de la oportunidad (solo en modo real). Append atómico por RPC. */
async function anotar(uuid, texto) {
    if (modo() !== 'real' || !uuid) return false;
    try {
        const entrada = { id: `${Date.now()}_leads_web`, tipo: 'comentario', texto: `Leads web: ${texto}`, fecha: new Date().toISOString(), usuario: 'CLAUDE' };
        const { error } = await db().rpc('oportunidad_historial_append', { p_id: uuid, p_entrada: entrada });
        if (error) throw error;
        return true;
    } catch (e) {
        console.warn('[leads-web] historial:', e.message || e);
        return false;
    }
}

async function enlaceDe(uuid, { crear }) {
    try {
        return crear ? await subidas().ensureUploadLink(uuid) : await subidas().uploadLinkSiExiste(uuid);
    } catch (e) {
        console.warn('[leads-web] enlace de subida:', e.message);
        return null;
    }
}

// ─── La tabla ────────────────────────────────────────────────────────────────
const accion = (fila, a) => [...(Array.isArray(fila?.acciones) ? fila.acciones : []), { ...a, at: new Date().toISOString() }].slice(-12);

async function leerFilas() {
    const { data, error } = await db().from(TABLA)
        .select('id, oportunidad_id, numero, nombre, canal, tel9, caso, estado, paso, modo, enviado_at, ultimo_envio_at, proximo_at, intentos, wa_cola_id, n_subidas_al_enviar, acciones, motivo, created_at')
        .limit(5000);
    if (error) throw err(error);
    return data || [];
}

/** Claim atómico de un lead sin fila: la crea en ENVIANDO. null si ya la tenía otro. */
async function reclamarNuevo(c, extra = {}) {
    const fila = {
        oportunidad_id: c.uuid, numero: c.op, nombre: c.nombre || null, canal: c.canal, tel9: c.tel9 || null,
        caso: c.caso, estado: 'ENVIANDO', paso: extra.paso || null, modo: modo(), n_subidas_al_enviar: c.n, intentos: 0,
        motivo: c.motivo || null, ...extra,
    };
    const { data, error } = await db().from(TABLA).insert(fila).select('id, acciones').maybeSingle();
    if (error) {
        if (String(error.code) === '23505') return null;
        throw err(error);
    }
    return data;
}

/** Claim de una fila que ya existe, si sigue como se leyó (estado y paso). */
async function reclamarFila(fila, cambios = {}) {
    let q = db().from(TABLA).update({ estado: 'ENVIANDO', updated_at: new Date().toISOString(), ...cambios })
        .eq('id', fila.id).eq('estado', fila.estado).eq('modo', fila.modo);
    q = fila.paso ? q.eq('paso', fila.paso) : q.is('paso', null);
    const { data, error } = await q.select('id, acciones');
    if (error) throw err(error);
    return (data || [])[0] || null;
}

async function actualizar(id, cambios) {
    const { error } = await db().from(TABLA).update({ ...cambios, updated_at: new Date().toISOString() }).eq('id', id);
    if (error) console.warn('[leads-web] actualizar fila:', error.message);
}

async function enviadosDesde(ms) {
    const { count, error } = await db().from(TABLA).select('id', { count: 'exact', head: true })
        .gte('ultimo_envio_at', new Date(ms).toISOString());
    if (error) throw err(error);
    return count || 0;
}

// ─── Las señales: ha subido, ha contestado ───────────────────────────────────
/**
 * El lead ha dado señales: la fila pasa a INTERES (si seguía esperando) y se avisa a Fran.
 * Devuelve true si la ha pasado esta llamada.
 */
async function marcarInteres(fila, porque, lead) {
    const { data, error } = await db().from(TABLA)
        .update({ estado: 'INTERES', respuesta: recorta(porque, 300), proximo_at: null, updated_at: new Date().toISOString(), acciones: accion(fila, { accion: 'interes', texto: recorta(porque, 120) }) })
        .eq('id', fila.id).in('estado', ESPERANDO).select('id');
    if (error || !(data || []).length) return false;
    try {
        const l = lead || (await cargarDetalle([fila.oportunidad_id])).get(fila.oportunidad_id);
        if (l) {
            const c = { ...clasificar(l), caso: fila.caso || 'A' };
            const r = SE_ESCRIBEN.includes(c.caso) ? redactar(c, { ahora: new Date() }) : null;
            await mandarAFran(avisoLlamar(c, porque, { enviado: fila.enviado_at, items: r ? r.items : [] }));
        } else {
            await mandarAFran(`${fila.numero}: ${porque}`);
        }
    } catch (e) {
        console.warn('[leads-web] aviso de interés:', e.message);
    }
    await anotar(fila.oportunidad_id, `${porque} → aviso a Fran`);
    return true;
}

const lidDe = new Map();      // tel9 → «…@lid»
async function telDeChat(chatId, candidatos) {
    if (chatId.endsWith('@c.us')) return ult9(chatId);
    if (!chatId.endsWith('@lid')) return null;
    for (const [t, lid] of lidDe) if (lid === chatId && candidatos.includes(t)) return t;
    const faltan = candidatos.filter(t => !lidDe.has(t)).slice(0, 200);
    const client = wa().getClient?.();
    if (faltan.length && client?.getContactLidAndPhone) {
        try {
            const r = await Promise.race([
                client.getContactLidAndPhone(faltan.map(t => `34${t}@c.us`)),
                new Promise((_, rej) => setTimeout(() => rej(new Error('plazo')), 15_000)),
            ]);
            (r || []).forEach((x, i) => {
                const lid = x?.lid ? String(x.lid._serialized || x.lid) : null;
                const t = ult9(x?.pn?._serialized || x?.pn || '') || faltan[i];
                if (lid && t) lidDe.set(t, lid);
            });
        } catch { /* se reintenta con el siguiente mensaje */ }
    }
    for (const [t, lid] of lidDe) if (lid === chatId && candidatos.includes(t)) return t;
    return null;
}

let vivosCache = { at: 0, mapa: null };
async function telsEsperando() {
    if (vivosCache.mapa && Date.now() - vivosCache.at < 60_000) return vivosCache.mapa;
    const { data, error } = await db().from(TABLA).select('id, oportunidad_id, numero, caso, estado, tel9, enviado_at, ultimo_envio_at, acciones')
        .eq('modo', 'real').in('estado', ESPERANDO).not('tel9', 'is', null).limit(2000);
    if (error) throw err(error);
    const mapa = new Map();
    (data || []).forEach(f => (mapa.get(f.tel9) || mapa.set(f.tel9, []).get(f.tel9)).push(f));
    vivosCache = { at: Date.now(), mapa };
    return mapa;
}

/** Un WhatsApp que ENTRA. Si es de un lead al que le hemos escrito: INTERES y aviso. */
async function alMensajeEntrante(msg) {
    try {
        if (!activo() || modo() !== 'real' || !msg || msg.fromMe || msg.isStatus) return;
        const chatId = String(msg.from || '');
        if (!chatId.endsWith('@c.us') && !chatId.endsWith('@lid')) return;
        const vivos = await telsEsperando();
        if (!vivos.size) return;
        const tel9 = await telDeChat(chatId, [...vivos.keys()]);
        if (!tel9 || !vivos.has(tel9)) return;
        const filas = vivos.get(tel9);
        const ultimo = Math.max(0, ...filas.map(f => Date.parse(f.ultimo_envio_at) || 0));
        if (esperas().esAutomatica(msg, ultimo)) return;
        const dice = esperas().describirMensaje(msg);
        for (const f of filas) await marcarInteres(f, `ha contestado por WhatsApp: ${dice}`);
        vivosCache.at = 0;
    } catch (e) {
        console.warn('[leads-web] mensaje entrante:', e.message);
    }
}

/** Han subido por el ENLACE (uploadNotifier, al cerrar la tanda). Nunca lanza. */
async function cerrarPorSubida(oportunidadUuid, detalle = 'ha subido documentación por el enlace') {
    try {
        if (!activo() || modo() !== 'real' || !oportunidadUuid) return false;
        const { data } = await db().from(TABLA).select('id, oportunidad_id, numero, caso, estado, enviado_at, acciones')
            .eq('oportunidad_id', oportunidadUuid).eq('modo', 'real').in('estado', ESPERANDO).limit(1);
        const fila = (data || [])[0];
        if (!fila) return false;
        vivosCache.at = 0;
        return await marcarInteres(fila, detalle);
    } catch (e) {
        console.warn('[leads-web] subida:', e.message);
        return false;
    }
}

// ─── La vuelta ───────────────────────────────────────────────────────────────
let enCurso = false;

/**
 * Una pasada. `seco`: no escribe ni envía nada (ni la tabla): devuelve lo que haría, con los
 * textos. `todo` (solo en seco): sin topes ni horario, para ver el arranque entero.
 * Nunca lanza.
 */
async function vuelta({ seco = false, todo = false, ahora } = {}) {
    if (!seco && !activo()) return { ok: false, apagado: true, motivo: 'LEADS_WEB_ENABLED no está a true' };
    if (!seco && enCurso) return { ok: false, motivo: 'ya hay una vuelta en curso' };
    if (!seco) enCurso = true;
    const now = ahora ? new Date(ahora) : deps.ahora();
    const real = modo() === 'real';
    const inf = {
        ok: true, seco, modo: modo(), ahora: now.toISOString(), puedeInsistir: H.puedeInsistir(now),
        leads: 0, casos: {}, cerrados: [], interes: [], ack: [], recordatorios: [], nuevos: [], avisos: [], pendientes: [], omitidos: [], errores: [],
    };
    try {
        // 1 · La tabla (en seco puede no existir todavía)
        let filas = [];
        try { filas = await leerFilas(); } catch (e) {
            if (!seco) throw e;
            inf.tabla = `no se ha podido leer ${TABLA}: ${e.message}`;
        }
        const filaDe = new Map(filas.map(f => [f.oportunidad_id, f]));

        // 2 · Los leads, en ligero; los que han dejado de ser LEAD cierran su fila
        const ligeros = await listaLigera();
        inf.leads = ligeros.length;
        const estadoDe = new Map(ligeros.map(o => [o.id, o.estado]));
        for (const f of filas) {
            if (!SE_CIERRAN.includes(f.estado)) continue;
            const est = estadoDe.get(f.oportunidad_id);
            if (est === 'LEAD') continue;
            const motivo = est ? `pasó a ${est}` : 'la oportunidad ya no está';
            inf.cerrados.push({ op: f.numero, motivo });
            if (!seco) { await actualizar(f.id, { estado: 'CERRADO', motivo, proximo_at: null }); f.estado = 'CERRADO'; }
        }
        // Un ENVIANDO viejo se quedó a medias (se cayó el proceso): ERROR, que lo mire una persona.
        for (const f of filas) {
            if (f.estado !== 'ENVIANDO' || now - Date.parse(f.created_at) < CFG.atascoMs) continue;
            inf.errores.push({ op: f.numero, error: 'se quedó ENVIANDO: comprobar si salió' });
            if (!seco) { await actualizar(f.id, { estado: 'ERROR', motivo: 'se quedó ENVIANDO: comprobar si salió' }); f.estado = 'ERROR'; }
        }

        // 3 · El detalle de los que siguen en LEAD
        const idsLead = ligeros.filter(o => o.estado === 'LEAD').map(o => o.id);
        const leads = await cargarDetalle(idsLead);

        // 4 · Los WhatsApp que estaban en la cola sin ACK
        for (const f of filas.filter(x => x.estado === 'PENDIENTE_ACK' && x.wa_cola_id)) {
            const { data } = await db().from('whatsapp_queue').select('status, error').eq('id', f.wa_cola_id).maybeSingle();
            const st = data?.status;
            if (st === 'SENT') { inf.ack.push({ op: f.numero, estado: 'ESCRITO' }); if (!seco) { await actualizar(f.id, { estado: 'ESCRITO' }); f.estado = 'ESCRITO'; } }
            else if (st === 'FAILED') { inf.ack.push({ op: f.numero, estado: 'ERROR' }); if (!seco) { await actualizar(f.id, { estado: 'ERROR', motivo: `WhatsApp: ${data.error || 'falló'}` }); f.estado = 'ERROR'; } }
        }

        // 5 · El buzón: quién nos ha escrito (opcional; si falla, esta vuelta no sale ningún email)
        let correos = new Map();
        let sinEmails = false;
        const esperandoReales = filas.filter(f => f.modo === 'real' && ESPERANDO.includes(f.estado));
        const candidatosEmail = [...leads.values()].filter(l => l.email && (!filaDe.has(l.uuid) || esperandoReales.some(f => f.oportunidad_id === l.uuid)));
        if (process.env.LEADS_WEB_IMAP === 'true' && candidatosEmail.length) {
            try {
                const desde = new Date(Math.min(...candidatosEmail.map(l => Date.parse(l.created_at) || Date.now())));
                correos = await correosRecibidos([...new Set(candidatosEmail.map(l => l.email))], desde);
            } catch (e) {
                sinEmails = true;
                inf.errores.push({ op: '-', error: `buzón: ${e.message}; esta vuelta no sale ningún email` });
            }
        }

        // 6 · Señales de los que esperan respuesta: ha subido algo, o ha contestado al email
        for (const f of esperandoReales) {
            if (f.estado !== 'ESCRITO' && f.estado !== 'PENDIENTE_ACK') continue;
            const l = leads.get(f.oportunidad_id);
            if (!l) continue;
            let porque = null;
            if (l.n > (Number(f.n_subidas_al_enviar) || 0)) porque = `ha subido ${l.n - (Number(f.n_subidas_al_enviar) || 0)} fichero(s) por el enlace`;
            else if (l.email && (correos.get(l.email) || 0) > (Date.parse(f.enviado_at) || Infinity)) porque = 'ha contestado al email';
            if (!porque) continue;
            inf.interes.push({ op: f.numero, porque });
            if (!seco) await marcarInteres(f, porque, l);
            f.estado = 'INTERES';
        }

        // 7 · Clasificar los LEAD
        const excluidos = new Map();
        String(process.env.LEADS_WEB_EXCLUIR || '').split(/[,;\s]+/).filter(Boolean).forEach(op => excluidos.set(op.trim(), 'excluido a mano (LEADS_WEB_EXCLUIR)'));
        filas.filter(f => f.estado === 'EXCLUIDO').forEach(f => excluidos.set(f.numero, `excluido a mano${f.motivo ? `: ${f.motivo}` : ''}`));
        const conversacionEmail = new Map();
        for (const l of leads.values()) {
            const ms = l.email ? correos.get(l.email) : 0;
            if (ms && ms >= (Date.parse(l.created_at) || 0) && !filaDe.has(l.uuid)) conversacionEmail.set(l.op, 'ya nos ha escrito por email: lo lleva una persona');
        }
        const sinFila = [...leads.values()].filter(l => {
            const f = filaDe.get(l.uuid);
            return !f || (real && f.modo === 'copia' && f.estado === 'ESCRITO');
        });
        const dupRc = await duplicadosPorRc(sinFila);
        const ctx0 = { ahora: now, excluidos, conversacionEmail, dupRc };
        const pre = sinFila.map(l => clasificar(l, ctx0));
        const filasVivasPorContacto = new Map();
        for (const f of filas) {
            if (!['ESCRITO', 'PENDIENTE_ACK', 'INTERES', 'RELEVO', 'ENVIANDO'].includes(f.estado)) continue;
            if (!real && f.modo !== modo()) continue;
            if (real && f.modo === 'copia') continue;
            const l = leads.get(f.oportunidad_id);
            if (f.tel9) filasVivasPorContacto.set(`t:${f.tel9}`, f.numero);
            if (l && l.email) filasVivasPorContacto.set(`e:${l.email}`, f.numero);
        }
        const { mismoContacto, conOtra } = agruparContactos(pre.filter(c => ['A', 'B', 'C', 'D', 'E', 'F', 'M'].includes(c.caso)), filasVivasPorContacto);
        const ctx = { ...ctx0, mismoContacto, conOtra, escaparate: process.env.LEADS_WEB_ESCAPARATE_URL || null };
        const res = sinFila.map(l => conK(clasificar(l, ctx), ctx));
        res.forEach(c => { inf.casos[c.caso] = (inf.casos[c.caso] || 0) + 1; });
        const casoDe = new Map(res.map(c => [c.uuid, c]));

        // 8 · Lo que hay que hacer, por orden: F (urgente), recordatorios, y los nuevos del más reciente al más antiguo
        const tareas = [];
        for (const c of res.filter(x => x.caso === 'F')) tareas.push({ tipo: 'primero', c });
        for (const f of filas) {
            if (f.estado !== 'ESCRITO' || f.modo !== 'real' || !f.proximo_at || Date.parse(f.proximo_at) > now) continue;
            const l = leads.get(f.oportunidad_id);
            if (!l) continue;
            const c = { ...clasificar(l, {}), caso: f.caso, canal: f.canal };
            tareas.push({ tipo: f.paso === 'R2' ? 'cierre' : (f.paso === 'R1' ? 'R2' : 'R1'), c, fila: f });
        }
        for (const c of res.filter(x => SE_ESCRIBEN.includes(x.caso) && x.caso !== 'F').sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha))) tareas.push({ tipo: 'primero', c });
        for (const c of res.filter(x => ['K', 'M'].includes(x.caso) || (x.caso === 'G' && x.dupRc) || (x.caso === 'G' && x.mismoContacto))) tareas.push({ tipo: 'interno', c });

        // 9 · Topes y horario
        const enHorario = todo || H.puedeInsistir(now);
        let hechosVuelta = 0;
        let enDia = 0;
        let enHora = 0;
        if (!seco || !todo) {
            try { enDia = await enviadosDesde(now - 24 * 3600_000); enHora = await enviadosDesde(now - 3600_000); } catch (e) { if (!seco) throw e; }
        }
        const quedaCupo = () => todo || (hechosVuelta < CFG.topeVuelta && enHora < CFG.topeHora && enDia < CFG.topeDia);
        let cuotaEmail = sinEmails;

        for (const t of tareas) {
            const c = t.c;
            try {
                // Internos (K, M, G): aviso a Fran, sin escribir al lead. No cuentan para los topes.
                if (t.tipo === 'interno') {
                    const est = c.caso === 'K' ? 'RELEVO' : (c.caso === 'G' && c.mismoContacto ? 'EN_OTRO' : 'PARA_FRAN');
                    const aviso = c.caso === 'K' ? avisoRelevo(c) : c.caso === 'M' ? avisoNoPodemos(c) : (c.dupRc ? avisoDuplicado(c) : null);
                    inf.avisos.push({ op: c.op, caso: c.caso, estado: est, aviso });
                    if (seco) continue;
                    const fila = filaDe.get(c.uuid);
                    if (fila) continue;   // ya tratado
                    const claim = await reclamarNuevo(c, { estado: est });
                    if (!claim) continue;
                    if (aviso) await mandarAFran(aviso);
                    await anotar(c.uuid, c.caso === 'K' ? 'material completo → comercial (aviso a Fran)' : c.caso === 'M' ? 'obra de antes de 2024 → Fran (borrador de «no podemos»)' : c.mismoContacto ? c.motivo : `duplicado: ${c.motivo} → Fran`);
                    continue;
                }

                if (t.tipo === 'cierre') {
                    inf.recordatorios.push({ op: c.op, paso: 'cierre', estado: 'SIN_RESPUESTA' });
                    if (seco) continue;
                    const claim = await reclamarFila(t.fila, { estado: 'SIN_RESPUESTA', proximo_at: null });
                    if (!claim) continue;
                    await actualizar(t.fila.id, { estado: 'SIN_RESPUESTA', motivo: 'sin respuesta tras dos recordatorios', acciones: accion(t.fila, { accion: 'cierre' }) });
                    await anotar(c.uuid, 'sin respuesta (cerrado tras dos recordatorios)');
                    continue;
                }

                // Mensajes al lead (o su copia): topes, horario y pausas
                if (!enHorario) { inf.pendientes.push({ op: c.op, paso: t.tipo, por: 'fuera de horario (7–21 h, L–V)' }); continue; }
                if (!quedaCupo()) { inf.pendientes.push({ op: c.op, paso: t.tipo, por: 'topes (2 por vuelta, 5 a la hora, 20 al día)' }); continue; }
                if (c.canal === 'email' && cuotaEmail) { inf.pendientes.push({ op: c.op, paso: t.tipo, por: 'sin emails esta vuelta (buzón o cuota)' }); continue; }
                if (c.canal === 'whatsapp' && c.tel9) {
                    let pausa = null;
                    try { pausa = await esperas().pausaDe(c.tel9); } catch { /* sin pausas que mirar */ }
                    if (pausa) { inf.pendientes.push({ op: c.op, paso: t.tipo, por: `chat en pausa hasta ${pausa.toISOString()}` }); continue; }
                }
                const paso = t.tipo === 'primero' ? (c.caso === 'R' ? 'R1' : 'P1') : t.tipo;
                const enlace = await enlaceDe(c.uuid, { crear: real && !seco });
                const msgCtx = { ...ctx, enlace };
                const msg = t.tipo === 'R1' ? redactarR1(c, msgCtx) : t.tipo === 'R2' ? redactarR2(c, msgCtx) : redactar(c, msgCtx);
                if (!msg) continue;
                const plan = { op: c.op, caso: c.caso, paso, canal: c.canal, asunto: msg.asunto, texto: msg.cuerpo, items: msg.items.map(corto) };
                // Avisos que acompañan al primer mensaje: F urgente; ha subido ya algo → llamar (o por escrito)
                let aviso = null;
                if (t.tipo === 'primero') {
                    if (c.caso === 'F') aviso = avisoLlamar(c, 'obra a medias: hay que llegar antes de que le emitan la factura.', { enviado: now, items: msg.items });
                    else if (c.n > 0) aviso = avisoLlamar(c, `ya ha subido ${c.n} fichero(s) por el enlace: está caliente.${c.up.has('FOTO_CALDERA_ANTES') && c.up.has('FOTO_PLACA_CALDERA_ANTES') && ['A', 'B'].includes(c.caso) ? ' Con la caldera y su placa el comercial ya puede simular (246 f).' : ''}`, { enviado: now, items: msg.items });
                }
                plan.aviso = aviso;
                if (seco) { (t.tipo === 'primero' ? inf.nuevos : inf.recordatorios).push(plan); hechosVuelta++; continue; }

                // Claim
                let claim;
                const fila = t.fila || filaDe.get(c.uuid);
                if (t.tipo === 'primero') {
                    claim = fila ? await reclamarFila(fila, { modo: 'real', caso: c.caso, paso, canal: c.canal, tel9: c.tel9 || null, n_subidas_al_enviar: c.n }) : await reclamarNuevo(c, { paso });
                } else {
                    claim = await reclamarFila(fila);
                }
                if (!claim) continue;
                let r;
                try {
                    r = await enviarMensaje(c, msg, paso);
                } catch (e) {
                    if (e.isQuotaError) cuotaEmail = true;
                    await actualizar(claim.id, { estado: 'ERROR', motivo: recorta(e.message, 300), acciones: accion(claim, { accion: 'error', paso, texto: recorta(e.message, 120) }) });
                    inf.errores.push({ op: c.op, paso, error: e.message });
                    continue;
                }
                hechosVuelta++; enHora++; enDia++;
                const cuandoProximo = !real ? null
                    : paso === 'P1' ? sumarHabiles(now, CFG.r1Habiles)
                        : paso === 'R1' ? sumarHabiles(now, CFG.r2Habiles)
                            : sumarHabiles(now, CFG.cierreHabiles);
                await actualizar(claim.id, {
                    estado: r.estado, paso, enviado_at: t.tipo === 'primero' ? now.toISOString() : (fila?.enviado_at || now.toISOString()),
                    ultimo_envio_at: now.toISOString(), proximo_at: cuandoProximo ? cuandoProximo.toISOString() : null,
                    intentos: (Number(fila?.intentos) || 0) + 1, wa_cola_id: r.colaId || null, message_id: r.messageId || null,
                    asunto: msg.asunto || null, texto: msg.cuerpo, ...(t.tipo === 'primero' ? { n_subidas_al_enviar: c.n } : {}),
                    acciones: accion(claim, { accion: 'enviado', paso, canal: c.canal, destino: r.destino }),
                });
                (t.tipo === 'primero' ? inf.nuevos : inf.recordatorios).push({ ...plan, enviado: r.destino, estado: r.estado });
                if (aviso) await mandarAFran(aviso);
                await anotar(c.uuid, paso === 'P1'
                    ? `${c.canal === 'email' ? 'email' : 'WhatsApp'} enviado con lo que falta (${plan.items.join(', ') || 'nada'})`
                    : paso === 'R1' ? 'recordatorio enviado' : 'último recordatorio enviado');
            } catch (e) {
                inf.errores.push({ op: c.op, paso: t.tipo, error: e.message });
            }
        }
        // Lo que no es del agente, para el informe
        inf.omitidos = res.filter(c => ['0', 'P', 'N'].includes(c.caso)).map(c => ({ op: c.op, caso: c.caso, motivo: c.motivo }));
        inf.clasificacion = seco ? res.map(c => ({ op: c.op, caso: c.caso, canal: c.canal, motivo: c.motivo || null })) : undefined;
        inf.casoDe = undefined;
        void casoDe;
    } catch (e) {
        inf.ok = false;
        inf.error = e.message;
        console.warn('[leads-web] vuelta:', e.message);
    } finally {
        if (!seco) enCurso = false;
    }
    if (!seco && (inf.nuevos.length || inf.recordatorios.length || inf.interes.length || inf.errores.length)) {
        console.log(`[leads-web] vuelta (${inf.modo}): ${inf.nuevos.length} primeros, ${inf.recordatorios.length} recordatorios, ${inf.interes.length} con señales, ${inf.errores.length} errores`);
    }
    return inf;
}

// ─── Para la pantalla y las rutas ────────────────────────────────────────────
async function listar({ estado, limit = 300 } = {}) {
    let q = db().from(TABLA)
        .select('id, oportunidad_id, numero, nombre, canal, caso, estado, paso, modo, enviado_at, ultimo_envio_at, proximo_at, intentos, motivo, respuesta, updated_at')
        .order('updated_at', { ascending: false }).limit(Math.min(Number(limit) || 300, 1000));
    if (estado) q = q.eq('estado', String(estado).toUpperCase());
    const { data, error } = await q;
    if (error) throw err(error);
    return data || [];
}

async function resumen() {
    const filas = await listar({ limit: 1000 });
    const porEstado = {};
    const porCaso = {};
    filas.forEach(f => { porEstado[f.estado] = (porEstado[f.estado] || 0) + 1; porCaso[f.caso || '-'] = (porCaso[f.caso || '-'] || 0) + 1; });
    return { activo: activo(), modo: modo(), topes: { dia: CFG.topeDia, hora: CFG.topeHora, vuelta: CFG.topeVuelta }, cadaMin: CFG.cadaMin, total: filas.length, porEstado, porCaso };
}

/** Quitar un lead del agente a mano (ya está hablado, no quiere, lo lleva otro). */
async function excluir(numero, motivo = 'excluido a mano', quien = 'ADMIN') {
    const n = String(numero || '').trim().toUpperCase();
    if (!n) throw new Error('falta el número de la oportunidad');
    const { data: op, error } = await db().from('oportunidades').select('id, id_oportunidad').eq('id_oportunidad', n).maybeSingle();
    if (error) throw err(error);
    if (!op) throw new Error(`no existe la oportunidad ${n}`);
    const { error: e2 } = await db().from(TABLA).upsert({
        oportunidad_id: op.id, numero: op.id_oportunidad, estado: 'EXCLUIDO', motivo: recorta(`${motivo} (${quien})`, 300),
        proximo_at: null, modo: modo(), updated_at: new Date().toISOString(),
    }, { onConflict: 'oportunidad_id' });
    if (e2) throw err(e2);
    vivosCache.at = 0;
    return { ok: true, numero: op.id_oportunidad };
}

let handle = null;
function start() {
    if (handle) return;
    if (!activo()) {
        console.log('[leads-web] APAGADO (LEADS_WEB_ENABLED != true): a los leads de la web no les escribe nadie.');
        return;
    }
    try {
        wa().onMessage(alMensajeEntrante);
    } catch (e) {
        console.warn('[leads-web] sin sesión de WhatsApp:', e.message);
    }
    setTimeout(() => vuelta(), 3 * 60 * 1000);
    handle = setInterval(() => vuelta(), CFG.cadaMin * 60 * 1000);
    console.log(`[leads-web] activo en modo ${modo().toUpperCase()}: cada ${CFG.cadaMin} min, topes ${CFG.topeVuelta}/vuelta, ${CFG.topeHora}/hora, ${CFG.topeDia}/día, de 7 a 21 h L–V.`);
}

module.exports = {
    start, vuelta, listar, resumen, excluir, cerrarPorSubida, alMensajeEntrante, activo, modo, CFG, ESTADOS,
    // para las pruebas
    _deps: deps,
    clasificar, canalDe, conK, redactar, redactarR1, redactarR2, borradorNoPodemos, asuntoDe, avisoLlamar, avisoRelevo, avisoNoPodemos, avisoDuplicado,
    fmCuenta, bonoLlamada, lineaFm, inviernoParaObraQueEmpieza, contactoPrevio, sumarHabiles, agruparContactos, contarSubidas, normalizar, corto, destinoCopia,
    _reiniciar: () => { enCurso = false; vivosCache = { at: 0, mapa: null }; lidDe.clear(); },
};
