// Lo que el contestador PROMETE al mandar un WhatsApp, y lo que se quedó «sin guardar».
//
// 1. PROMESAS (26/11/2026, Sistema agéntico multirol): 53 respuestas mandadas en una semana
//    prometían algo («Lo vamos a revisar y te pasamos la propuesta», «lo confirmo y te digo») y nadie
//    lo vigilaba. Cada turno que lo promete guarda `detalle.promesa`
//    { tipo, que, obra, alta, a: { tel9, quien, rol }, at, vence }; DIRECCIÓN la lee con
//    `node scripts/contestador.js promesas` (o `abiertas()`), y a las 24 h sin cumplir va a Fran.
//    Cumplida = después de prometerla hay un mensaje NUESTRO en ese chat (la propuesta también sale
//    por WhatsApp), o una respuesta posterior del contestador.
// 2. «LAS COLOCO YO» solo si alguien lo va a hacer de verdad: con el encargo `documentar` hecho es
//    una promesa COLOCAR; sin él, la frase se quita (C1226, 26RES080_108, 25/11/2026).
// 3. «SIN GUARDAR» no es «perdido»: de 282 adjuntos sin guardar del 22 al 26/11, 157 entraron
//    después (por el asistente o a mano: `whatsapp_media_importada`), 41 eran de una obra NUEVA (van
//    con el alta) y ~35 no se guardan solos a propósito (firmados, DNI, justificantes). `conciliar()`
//    le pone a cada uno su `luego`.
const supabase = require('./supabaseClient');

const H = 3_600_000;
const PLAZO_H = 24;

// ─── 1. Qué promete un texto (puro) ──────────────────────────────────────────
const RE = {
    PROPUESTA: /\b(?:te|os|le|les)\s+(?:pasamos|paso|mandamos|mando|enviamos|env[ií]o|preparamos|preparo|hacemos|hago)\s+(?:la|una|las|el)\s+(?:propuesta|simulaci[oó]n|presupuesto|estudio)s?\b/i,
    CONFIRMAR: /\b(?:lo|la|los|las|eso|esto)\s+(?:confirmo|confirmamos|valoro|valoramos|cuadro|cuadramos|miro|miramos|reviso|revisamos|compruebo|comprobamos|consulto|consultamos|veo|vemos|estudio|estudiamos)\b[^.!?\n]{0,40}?\by\s+(?:te|os|le|les)\s+(?:digo|decimos|cuento|contamos|comento|comentamos|confirmo|confirmamos|aviso|avisamos|escribo|escribimos)\b/i,
    CONFIRMAR_SUELTO: /\b(?:te|os|le|les)\s+(?:digo|decimos|confirmo|confirmamos|aviso|avisamos)\s+(?:algo\s+)?(?:en\s+cuanto|ma[ñn]ana|luego|enseguida|esta\s+tarde|lo\s+antes)\b/i,
    COLOCAR: /\b(?:el\s+resto|lo\s+dem[aá]s|los\s+dem[aá]s|las\s+dem[aá]s|las|los|lo)\s+(?:las\s+|los\s+|lo\s+)?(?:coloco|pongo|subo|guardo|colocamos|ponemos|subimos|guardamos)\s+(?:yo|nosotros)\b/i,
};

const frases = (t) => String(t || '').split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(Boolean);

/** Las promesas de un texto: [{ tipo, que }] (la frase entera, recortada). Pura. */
function detectar(texto) {
    const out = [];
    for (const f of frases(texto)) {
        const tipo = RE.PROPUESTA.test(f) ? 'PROPUESTA'
            : (RE.CONFIRMAR.test(f) || RE.CONFIRMAR_SUELTO.test(f)) ? 'CONFIRMAR'
            : RE.COLOCAR.test(f) ? 'COLOCAR' : null;
        if (tipo && !out.some(p => p.tipo === tipo)) out.push({ tipo, que: f.slice(0, 240) });
    }
    return out;
}

/**
 * «El resto las coloco yo» sin nadie encargado: se quita ESA frase (lo demás se queda). Pura.
 * @returns {{ texto: string, quitado: string[] }}
 */
function quitarColocar(texto) {
    const t = String(texto || '');
    const quitado = [];
    // Se quita la PARTE de la frase que lo promete («…ya están en el expediente y el resto las
    // coloco yo.» → «…ya están en el expediente.»); si es la frase entera, la frase. Sin tocar los
    // saltos de párrafo del resto.
    const limpio = t.replace(/[^.!?\n]*[.!?]?/g, (f) => {
        if (!f.trim() || !RE.COLOCAR.test(f)) return f;
        const fin = (f.match(/[.!?]\s*$/) || ['.'])[0].trim();
        const trozos = f.replace(/[.!?]\s*$/, '').split(/(,|;|:|\s+y\s+)/);
        const i = trozos.findIndex((x, k) => k % 2 === 0 && RE.COLOCAR.test(x));
        quitado.push(trozos[i].trim());
        const resto = [...trozos.slice(0, Math.max(0, i - 1)), ...trozos.slice(i + 1)].join('').replace(/^[\s,;:]+|[\s,;:]+$/g, '');
        const lead = f.match(/^\s*/)[0];
        return resto ? `${lead}${resto}${fin}` : '';
    }).replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    return { texto: quitado.length ? limpio : t, quitado };
}

/**
 * «Te pasamos la propuesta» sin nadie que vaya a dar el alta: se quita la FRASE entera (01/12/2026,
 * Juan, 26RES060: «lo vamos a revisar y te pasamos la propuesta» tres veces del 24 al 27/11 con el alta
 * sin encargar —tope del día, o el cerebro sin marcarla— y la oportunidad no nació hasta el 30/11). Pura.
 * @returns {{ texto: string, quitado: string[] }}
 */
function quitarPropuesta(texto) {
    const t = String(texto || '');
    const quitado = [];
    const parrafos = t.split(/\n{2,}/).map(p => p.split(/(?<=[.!?])\s+/).filter((f) => {
        if (!RE.PROPUESTA.test(f)) return true;
        quitado.push(f.trim());
        return false;
    }).join(' ').trim()).filter(Boolean);
    return quitado.length ? { texto: parrafos.join('\n\n'), quitado } : { texto: t, quitado };
}

/**
 * La promesa de un turno YA MANDADO (o null). Pura.
 * Con alta encargada, siempre PROPUESTA (es lo que se le dice: «te pasamos la propuesta»). COLOCAR
 * solo si el encargo de colocar ha salido (si no, `quitarColocar` ya quitó la frase).
 */
function deTurno({ texto = '', at, obra = null, alta = false, documentado = false, tel9 = null, quien = null, rol = null } = {}) {
    if (!at) return null;
    let ps = detectar(texto).filter(p => p.tipo !== 'COLOCAR' || documentado);
    if (alta && !ps.some(p => p.tipo === 'PROPUESTA')) ps = [{ tipo: 'PROPUESTA', que: 'alta nueva: pasarle la propuesta' }, ...ps];
    if (!ps.length) return null;
    // Una por turno, la que más compromete: la propuesta, luego la confirmación, luego colocar.
    const orden = { PROPUESTA: 0, CONFIRMAR: 1, COLOCAR: 2 };
    const p = [...ps].sort((a, b) => orden[a.tipo] - orden[b.tipo])[0];
    const atIso = new Date(at).toISOString();
    return {
        tipo: p.tipo, que: p.que, obra: obra || (alta ? 'NUEVA' : null), alta: !!alta,
        a: { tel9, quien, rol }, at: atIso, vence: new Date(Date.parse(atIso) + PLAZO_H * H).toISOString(),
        ...(ps.length > 1 ? { otras: ps.filter(x => x !== p).map(x => x.tipo) } : {}),
    };
}

/**
 * ¿Cumplida? Puro. `ms`: los mensajes del chat (de_mi, t en segundos o ISO); `posteriores`: otras
 * filas del contestador de ese chat con su `enviado_at`. Cuenta lo NUESTRO después de prometerla
 * (con un minuto de margen: el propio mensaje de la promesa no vale).
 */
function cumplida(promesa, { ms = [], posteriores = [] } = {}) {
    const desde = Date.parse(promesa.at) + 60_000;
    const tMs = (m) => (typeof m.t === 'number' ? m.t * 1000 : Date.parse(m.t || m.at || 0));
    const nuestro = ms.find(m => m.de_mi && tMs(m) > desde && String(m.texto || '').trim());
    if (nuestro) return { por: 'chat', at: new Date(tMs(nuestro)).toISOString() };
    const otra = posteriores.find(f => f.enviado_at && Date.parse(f.enviado_at) > desde);
    if (otra) return { por: `C${otra.id}`, at: otra.enviado_at };
    return null;
}

// ─── 2. Las abiertas (lee la BD; el chat, si se le da con qué leerlo) ────────
/**
 * Las promesas de estos `dias`, con su estado: CUMPLIDA · EN_PLAZO · VENCIDA. Solo lee.
 * `leer({ chatId, dias })` → { mensajes } (la fuente del contestador); sin ella, solo las filas.
 * De `detalle` pide solo `promesa` (regla 22).
 */
async function abiertas({ ahora = new Date(), dias = 7, leer = null, max = 40 } = {}) {
    const desde = new Date(ahora.getTime() - dias * 24 * H).toISOString();
    const { data, error } = await supabase.from('wa_contestador')
        .select('id, chat_id, tel9, nombre, obra, enviado_at, promesa:detalle->promesa')
        .not('detalle->promesa', 'is', null).gte('created_at', desde).order('id', { ascending: false }).limit(200);
    if (error) throw new Error(error.message);
    const filas = (data || []).filter(f => f.promesa && f.promesa.at);
    const chats = [...new Set(filas.map(f => f.chat_id))];
    const post = new Map();
    for (let i = 0; i < chats.length; i += 100) {
        const { data: ps, error: e2 } = await supabase.from('wa_contestador').select('id, chat_id, enviado_at')
            .in('chat_id', chats.slice(i, i + 100)).not('enviado_at', 'is', null).gte('enviado_at', desde).limit(1000);
        if (e2) throw new Error(e2.message);
        for (const p of ps || []) { if (!post.has(p.chat_id)) post.set(p.chat_id, []); post.get(p.chat_id).push(p); }
    }
    const out = [];
    let leidos = 0;
    for (const f of filas) {
        const p = f.promesa;
        let hecho = p.cumplida || cumplida(p, { posteriores: (post.get(f.chat_id) || []).filter(x => x.id !== f.id) });
        // El chat solo se lee si hace falta (la promesa ya ha vencido y nada de la BD la cumple),
        // de uno en uno y con tope: no se carga el WhatsApp del VPS.
        const vencida = Date.parse(p.vence) <= ahora.getTime();
        if (!hecho && vencida && leer && leidos < max) {
            leidos++;
            try { hecho = cumplida(p, { ms: (await leer({ chatId: f.chat_id, dias: Math.min(dias + 1, 10) }))?.mensajes || [] }); }
            catch (e) { p._sin_chat = e.message; }
        }
        out.push({
            id: f.id, chat_id: f.chat_id, tel9: f.tel9, nombre: f.nombre, obra: p.obra || f.obra || null, ...p,
            estado: hecho ? 'CUMPLIDA' : (vencida ? 'VENCIDA' : 'EN_PLAZO'), cumplida_por: hecho || null,
            horas: Math.round((ahora.getTime() - Date.parse(p.at)) / H),
        });
    }
    return out;
}

/** El bloque para Fran con las VENCIDAS que aún no se le han contado. Puro. */
function textoVencidas(vs) {
    if (!vs.length) return '';
    const TIPO = { PROPUESTA: 'pasarle la propuesta', CONFIRMAR: 'confirmarle algo', COLOCAR: 'colocar lo que mandó' };
    return [
        `*Promesas sin cumplir (más de ${PLAZO_H} h)*: ${vs.length}`,
        ...vs.map(v => `· C${v.id} · ${String(v.a?.quien || v.nombre || v.tel9 || '').slice(0, 40)}${v.obra ? ` · ${v.obra}` : ''} · ${TIPO[v.tipo] || v.tipo} (${v.horas} h): «${String(v.que || '').slice(0, 140)}»`),
    ].join('\n');
}

// ─── 3. «Sin guardar»: qué pasó luego con cada adjunto ───────────────────────
const A_PROPOSITO = /firmado|el DNI|justificante|presupuesto: no|certificado energ|Memoria RITE|ya tiene (?:su foto|un justificante|un certificado)|no lo piso|captura del Catastro/i;

/**
 * Qué es, HOY, un adjunto del turno. Puro.
 * GUARDADO (lo guardó el contestador) · GUARDADO_DESPUES (entró luego: asistente, Fran) ·
 * CON_EL_ALTA (de una obra nueva) · A_PROPOSITO (no se guarda solo: firmados, DNI…) ·
 * SIN_COLOCAR (sigue pendiente de verdad).
 */
function luegoDe(it, importados = new Set()) {
    if (it.hecho) return 'GUARDADO';
    if (it.msg && importados.has(it.msg)) return 'GUARDADO_DESPUES';
    if (it.obra === 'NUEVA') return 'CON_EL_ALTA';
    if (A_PROPOSITO.test(String(it.motivo || ''))) return 'A_PROPOSITO';
    return 'SIN_COLOCAR';
}

/**
 * Le pone `luego` a cada adjunto de `detalle.guardar` de esas filas, mirando
 * `whatsapp_media_importada` por el id del mensaje (de cien en cien). Solo lee; no cambia las filas.
 * @param {Array<{ guardar: object[] }>} filas
 */
async function conciliar(filas) {
    const msgs = [...new Set(filas.flatMap(f => (f.guardar || []).filter(x => !x.hecho && x.msg).map(x => x.msg)))];
    const importados = new Set();
    for (let i = 0; i < msgs.length; i += 100) {
        const { data, error } = await supabase.from('whatsapp_media_importada').select('wa_msg_id').in('wa_msg_id', msgs.slice(i, i + 100));
        if (error) throw new Error(error.message);
        for (const r of data || []) importados.add(r.wa_msg_id);
    }
    for (const f of filas) for (const it of f.guardar || []) it.luego = luegoDe(it, importados);
    return filas;
}

module.exports = { detectar, quitarColocar, quitarPropuesta, deTurno, cumplida, abiertas, textoVencidas, luegoDe, conciliar, PLAZO_H, _RE: RE };
