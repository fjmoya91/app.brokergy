// Las NOTAS de las obras (el historial «comentario» de la oportunidad y del expediente) para el
// contestador, y la nota que Fran le dicta al asistente (30/11/2026).
//
// Fran: «cuando me llame un instalador, si puedo, anoto en notas que acabo de hablar en el expediente
// […] Y así que el chat consulte en el expediente a ver si hay alguna nota puesta». Caso: C1428, fotos
// de una obra guardadas en otra del mismo instalador; una nota en la buena habría bastado.
//
// - Se leen las notas recientes de TODAS las obras del contacto, con el subcampo del historial y nunca
//   el JSONB entero (regla 22), una consulta por tabla.
// - Solo cuentan las de una PERSONA (la app: «_comment», «_quick»; o dictadas al asistente: «_dictada»).
//   Las del sistema, de CLAUDE o de un agente no son «Fran ha hablado con él».
// - La dictada se escribe en la OPORTUNIDAD (la tiene tanto una oportunidad como un expediente), igual
//   que las demás notas de la casa: se relee `datos_calculo` justo antes de escribir.

const supabase = require('./supabaseClient');

const NO_PERSONA = /^(sistema|claude|asistente|agente|bot|contestador)\b/i;
const ID_SISTEMA = /_(alta_whatsapp|cee_inicial|agente_ia|prop_prog|propuesta_v\d+|requerimiento|verificacion)$/i;

/** ¿La ha escrito una persona (o el asistente en nombre de Fran)? Pura. */
function esDePersona(n) {
    const id = String(n?.id || '');
    if (/_dictada$/.test(id)) return true;
    if (/_(comment|quick)$/.test(id)) return true;
    if (ID_SISTEMA.test(id)) return false;
    const u = String(n?.usuario || '').trim();
    return !!u && !NO_PERSONA.test(u) && u.toUpperCase() !== 'SISTEMA';
}

// Lo que dice que se ha HABLADO con alguien o lo que va a mandar: solo eso decide de qué obra es algo.
// «FALTA FOTO DE LA PLACA» es una nota de trabajo, no de una llamada.
const DE_CONVERSACION = /habl|llam|tel[eé]fono|me\s+(?:manda|env[ií]a|pasa|ha\s+dicho|dice)|va\s+a\s+(?:mandar|enviar|pasar)|mandar[aá]|enviar[aá]|pasar[aá]|son\s+de|es\s+de\s+la\s+obra/i;

/** Las notas de una lista de historiales, ya filtradas. Pura. */
function filtrar(filas, { desde, ahora = Date.now() } = {}) {
    const out = [];
    for (const f of filas || []) {
        for (const n of Array.isArray(f.hist) ? f.hist : []) {
            if (n?.tipo !== 'comentario' || !n.texto) continue;
            const t = new Date(n.fecha || 0).getTime();
            if (!Number.isFinite(t) || t < desde || t > ahora + 60_000) continue;
            if (!esDePersona(n)) continue;
            out.push({
                codigo: f.codigo, fecha: new Date(t).toISOString(), horas: Math.round(((ahora - t) / 3_600_000) * 10) / 10,
                usuario: n.usuario || null, texto: String(n.texto).replace(/\s+/g, ' ').trim().slice(0, 400),
                dictada: /_dictada$/.test(String(n.id || '')), conversacion: DE_CONVERSACION.test(String(n.texto)),
            });
        }
    }
    return out.sort((a, b) => b.fecha.localeCompare(a.fecha));
}

/**
 * Las notas de PERSONA de los últimos `dias` en las obras de la lista (oportunidad y expediente). Nunca
 * lanza: sin notas también se contesta (y sin ellas la regla de no adivinar sigue mandando).
 */
async function deObras(obras, { dias = 5, ahora = Date.now() } = {}) {
    const lista = (obras || []).filter(o => o && o.tipo !== 'cee');
    const ops = [...new Map(lista.filter(o => o.oportunidad_id).map(o => [o.oportunidad_id, o.codigo])).entries()];
    const exps = [...new Map(lista.filter(o => o.expediente_id).map(o => [o.expediente_id, o.codigo])).entries()];
    const filas = [];
    try {
        if (ops.length) {
            const { data, error } = await supabase.from('oportunidades').select('id, hist:datos_calculo->historial').in('id', ops.map(x => x[0]));
            if (error) throw error;
            const cod = new Map(ops);
            for (const r of data || []) filas.push({ codigo: cod.get(r.id), hist: r.hist });
        }
        if (exps.length) {
            const { data, error } = await supabase.from('expedientes').select('id, hist:documentacion->historial').in('id', exps.map(x => x[0]));
            if (error) throw error;
            const cod = new Map(exps);
            for (const r of data || []) filas.push({ codigo: cod.get(r.id), hist: r.hist });
        }
    } catch (e) {
        console.warn('[notasObra] no se han podido leer las notas:', e.message);
        return [];
    }
    return filtrar(filas, { desde: ahora - dias * 86_400_000, ahora });
}

/**
 * La obra que dicen las notas para decidir de qué obra es lo recibido: una nota de conversación (o
 * dictada) de las últimas `horas`, y en UNA sola de sus obras. Si no, null. Pura.
 */
function obraDeLasNotas(notas, { horas = 24 } = {}) {
    const cods = [...new Set((notas || []).filter(n => n.horas <= horas && (n.dictada || n.conversacion)).map(n => n.codigo))];
    return cods.length === 1 ? cods[0] : null;
}

/** El bloque del prompt. Pura. */
function paraPrompt(notas) {
    if (!(notas || []).length) return '';
    const d = (iso) => new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    return notas.slice(0, 8).map(n => `- [${d(n.fecha)}] ${n.codigo}${n.dictada ? ' (Fran, dictada)' : ` (${n.usuario || 'la casa'})`}: ${n.texto}`).join('\n');
}

/**
 * La nota que Fran dicta al asistente, en el historial de la oportunidad de esa obra. Devuelve
 * { ok, codigo, id } o { ok: false, mensaje }. `seco` no escribe.
 */
async function anotarDictada(codigo, texto, { quien = 'Fran', seco = false, ahora = new Date() } = {}) {
    const limpio = String(texto || '').replace(/\s+/g, ' ').trim();
    if (!limpio) return { ok: false, mensaje: 'nota vacía' };
    const cod = String(codigo || '').trim().toUpperCase();
    let opId = null;
    if (/OP\d+$/.test(cod)) {
        const { data, error } = await supabase.from('oportunidades').select('id').eq('id_oportunidad', cod).maybeSingle();
        if (error) throw new Error(error.message);
        opId = data?.id || null;
    } else {
        const { data, error } = await supabase.from('expedientes').select('oportunidad_id').eq('numero_expediente', cod).maybeSingle();
        if (error) throw new Error(error.message);
        opId = data?.oportunidad_id || null;
    }
    if (!opId) return { ok: false, mensaje: `no encuentro la obra ${cod}` };
    const entrada = { id: `${ahora.getTime()}_dictada`, tipo: 'comentario', texto: `📞 ${limpio}`, fecha: ahora.toISOString(), usuario: `${quien} (dictada al asistente)` };
    if (seco) return { ok: true, codigo: cod, id: entrada.id, seco: true, entrada };
    const { data, error } = await supabase.from('oportunidades').select('datos_calculo').eq('id', opId).maybeSingle();
    if (error) throw new Error(error.message);
    const dc = data?.datos_calculo || {};
    const hist = Array.isArray(dc.historial) ? dc.historial : [];
    const { error: e2 } = await supabase.from('oportunidades').update({ datos_calculo: { ...dc, historial: [...hist, entrada] } }).eq('id', opId);
    if (e2) throw new Error(e2.message);
    return { ok: true, codigo: cod, id: entrada.id };
}

module.exports = { deObras, filtrar, esDePersona, obraDeLasNotas, paraPrompt, anotarDictada, DE_CONVERSACION };
