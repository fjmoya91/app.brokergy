// El CONTESTADOR de WhatsApp (services/contestadorWhatsapp.js), visto desde un PC o
// desde el asistente.
//
//   node scripts/contestador.js seco [--tel 6xxxxxxxx,7xxxxxxxx] [--de fichero.json] [--max 8]
//                                    [--cerebro claude|gemini] [--api https://app.brokergy.es]
//       EN SECO: para cada chat, lee la conversación en el WhatsApp del VPS (rutas de SOLO
//       LECTURA, de una en una y con pausa), mira la BD SIN escribir (candado, dossier en
//       soloLectura) y dice qué contestaría y por qué, con el mensaje que le llegaría a
//       Fran al grupo. Redacta con el Claude Code de este PC (la suscripción) o con Gemini.
//       Sin --tel ni --de: los chats que han contestado a una espera estas 72 h.
//       `--de` es un JSON { "<tel9>": { "ultimo_es_suyo": true, … } } (el de un triaje).
//       `--antes --quitar N`: y además sin los N mensajes de antes de esos (un momento anterior).
//       `--sin-relevo`: redacta también lo que está llevando a mano una persona de la casa.
//       `--antes`: el chat COMO ESTABA antes de nuestra última respuesta (se quitan nuestros
//       mensajes del final), para repetir un caso ya contestado. Con lo que ha mandado, dice
//       también qué GUARDARÍA en el expediente (en seco no se guarda nada).
//       Deja el informe en backend/scratch/contestador/ (fuera de git: conversaciones reales).
//   node scripts/contestador.js estado [--api …]
//       Los últimos turnos en el servidor (GET /api/whatsapp/contestador).
//   node scripts/contestador.js resumen [--api …]
//       Su línea del repaso de las 9:00, tal y como saldría hoy.
//   node scripts/contestador.js listado [--dias 7 | --desde AAAA-MM-DD --hasta AAAA-MM-DD] [--salida fichero.xlsx]
//       El EXCEL para repasar las respuestas: una fila por turno (qué escribió, qué se hizo, qué se le
//       dijo, por qué, qué miró y qué escribió después) y dos columnas para valorarlas. Solo lee.
//       Por defecto va a Descargas (lleva conversaciones reales: nunca al repositorio).
//   node scripts/contestador.js memoria --tel 6xxxxxxxx [--api …]
//       La MEMORIA de ese chat (wa_memoria): lo que el contestador tiene apuntado de él. Solo lee.
//   node scripts/contestador.js nota "nota 26RES060_281: hablado por teléfono, ya lo tiene claro" [--api …]
//       Apunta en la memoria de ese chat lo que diga Fran (también «nota C812: …» o «nota 6xx…: …»). Es lo
//       mismo que escribir esa línea en su grupo. Solo con lo que Fran ha dicho: nunca de cosecha propia.
//   node scripts/contestador.js promesas [--dias 4] [--json]
//       Lo PROMETIDO en lo ya mandado (`detalle.promesa`: PROPUESTA, CONFIRMAR, COLOCAR) con su estado
//       (VENCIDA a las 24 h sin un mensaje nuestro después · EN_PLAZO · CUMPLIDA). Solo lee la BD.
//   node scripts/contestador.js guardar [--dias 2]
//       Lo que se quedó «sin guardar», con lo que pasó luego con cada adjunto (GUARDADO_DESPUES,
//       CON_EL_ALTA, A_PROPOSITO, SIN_COLOCAR). Solo lee.
//   node scripts/contestador.js enviar C12 --si "<respuesta literal de Fran>" [--api …]
//       «C12»: guarda lo suyo y envía tal cual lo que el contestador habría dicho (modo copia).
//       Solo con el «C12» de Fran, que va LITERAL en --si. Con --texto, ese texto en su lugar
//       («C12, dile además…»: lo redacta el asistente con lo que dijo Fran). El servidor comprueba que el chat no
//       ha cambiado desde entonces.
const path = require('path');
const fs = require('fs');
require(path.join(__dirname, '../node_modules/dotenv')).config({ path: path.join(__dirname, '../.env'), quiet: true });

const args = process.argv.slice(2);
const orden = args[0];
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : d; };
const API = String(opt('api', process.env.BROKERGY_API_URL || process.env.RONDA_API_URL || 'https://app.brokergy.es')).replace(/\/$/, '');
const KEY = process.env.INTERNAL_API_KEY;
const DIR = path.join(__dirname, '..', 'scratch', 'contestador');
const PAUSA_MS = 2000;   // entre lecturas: es la sesión de PRODUCCIÓN
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

async function api(ruta, { method = 'GET', body, binario = false, plazo = 150_000 } = {}) {
    if (!KEY) throw new Error('Falta INTERNAL_API_KEY en el .env del backend.');
    const r = await fetch(`${API}/api/whatsapp${ruta}`, {
        method, signal: AbortSignal.timeout(plazo),
        headers: { 'x-internal-key': KEY, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    if (binario && r.ok) {
        return {
            buffer: Buffer.from(await r.arrayBuffer()),
            mimetype: String(r.headers.get('content-type') || '').split(';')[0].trim(),
            nombre: decodeURIComponent(r.headers.get('x-nombre-archivo') || 'adjunto'),
        };
    }
    const j = await r.json().catch(() => ({}));
    if (!r.ok) { const e = new Error(j.error || `HTTP ${r.status}`); e.status = r.status; throw e; }
    return j;
}

// La conversación y los adjuntos, del WhatsApp del VPS (aquí no hay sesión).
const fuenteVps = {
    leer: (q) => api('/conversacion', { method: 'POST', body: q }),
    descargarAdjunto: (id) => api(`/conversacion/adjunto?msg=${encodeURIComponent(id)}`, { binario: true }),
    transcribir: (id) => api('/conversacion/transcribir', { method: 'POST', body: { msg: id } }),
};

// `--antes`: el chat sin NUESTROS mensajes del final (como estaba antes de contestarle).
const fuenteAntes = {
    ...fuenteVps,
    leer: async (q) => {
        const conv = await fuenteVps.leer(q);
        const ms = [...(conv.mensajes || [])];
        while (ms.length && ms[ms.length - 1].de_mi) ms.pop();
        // `--quitar N`: además, los N últimos (suyos o nuestros), para volver a un momento anterior.
        for (let i = Number(opt('quitar', 0)) || 0; i > 0 && ms.length; i -= 1) ms.pop();
        return { ...conv, mensajes: ms };
    },
};

// ── Candado: en seco este proceso no escribe en la BD (utils/candadoBd.js) ────
const { candado } = require('../utils/candadoBd');

async function candidatos() {
    const tels = opt('tel', '');
    if (tels) return tels.split(',').map(t => t.replace(/\D/g, '').slice(-9)).filter(t => t.length === 9);
    const de = opt('de', '');
    if (de) {
        const j = JSON.parse(fs.readFileSync(de, 'utf8'));
        return Object.entries(j).filter(([, v]) => v && v.ultimo_es_suyo).map(([t]) => t);
    }
    const supabase = require('../services/supabaseClient');
    const { data, error } = await supabase.from('wa_esperas').select('tel9')
        .eq('estado', 'CONTESTADA').gte('cerrado_at', new Date(Date.now() - 72 * 3_600_000).toISOString()).limit(50);
    if (error) throw new Error(`wa_esperas: ${error.message}`);
    return [...new Set((data || []).map(r => r.tel9))];
}

async function seco() {
    const bloqueadas = candado();
    if (opt('cerebro', 'claude') === 'gemini') process.env.CONTESTADOR_CEREBRO = 'gemini';
    else { process.env.CONTESTADOR_CEREBRO = 'claude'; process.env.CONTESTADOR_CLAUDE_LOCAL = 'true'; delete process.env.ASISTENTE_URL; }
    // --sin-relevo: redactar también lo que está llevando a mano una persona de la casa (para comparar).
    if (args.includes('--sin-relevo')) process.env.CONTESTADOR_RELEVO_MIN = '0';
    // --horas 720: redactar también lo que lleva días sin contestar (en vivo, pasadas 48 h va a Fran).
    if (opt('horas', '')) process.env.CONTESTADOR_MAX_HORAS = opt('horas', '');
    const C = require('../services/contestadorWhatsapp');
    const max = Number(opt('max', 8));
    const tels = (await candidatos()).slice(0, max);
    if (!tels.length) { console.log('No hay chats que probar (usa --tel o --de).'); return; }
    console.log(`EN SECO · ${tels.length} chat(s) · cerebro ${process.env.CONTESTADOR_CEREBRO} · leyendo de ${API}\n`);
    const out = [];
    let n = 0;
    for (const tel of tels) {
        n += 1;
        const t0 = Date.now();
        let d;
        try { d = await C.decidir({ telefono: tel, fuente: args.includes('--antes') ? fuenteAntes : fuenteVps }); }
        catch (e) { d = { estado: 'FALLO', motivo: e.message, tel9: tel }; }
        d.segundos = Math.round((Date.now() - t0) / 1000);
        out.push(d);
        console.log(`──── ${n}. ${tel} · ${d.estado}${d.accion ? ` · ${d.accion}` : ''}${d.obra ? ` · ${d.obra}` : ''} · ${d.segundos} s${d.cerebro ? ` · ${d.cerebro}` : ''}`);
        // Callar con algo que guardar también llega a Fran («Guardaría lo que ha mandado…»).
        if (d.estado === 'DECIDIDO' && (d.accion !== 'CALLAR' || d.aviso || (d.guardar || []).some(x => x.guardar))) console.log(C.textoParaFran({ id: `S${n}` }, d, { m: 'copia' }));
        if ((d.guardar || []).length) console.log(`   (en seco no se ha guardado nada: ${d.guardar.filter(x => x.guardar).length} se guardarían con «C…»)`);
        else console.log(`   ${d.motivo || ''}${d.pendientes?.length ? `\n   escribió: ${d.pendientes.join(' | ').slice(0, 300)}` : ''}`);
        if (d.detalle?.problemas_enlaces?.length) console.log(`   ⚠ enlaces: ${d.detalle.problemas_enlaces.join('; ')}`);
        console.log('');
        await sleep(PAUSA_MS);
    }
    fs.mkdirSync(DIR, { recursive: true });
    const fichero = path.join(DIR, `seco_${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(fichero, JSON.stringify(out, null, 2));
    const cuenta = (p) => out.filter(p).length;
    console.log(`Resumen: ${cuenta(d => d.accion === 'RESPONDER')} contestaría · ${cuenta(d => d.accion === 'ESCALAR')} para Fran · `
        + `${cuenta(d => d.accion === 'CALLAR')} callaría · ${cuenta(d => d.estado === 'DESCARTADA')} descartados · ${cuenta(d => d.estado === 'FALLO')} fallos.`);
    console.log(`Escrituras bloqueadas por el candado: ${bloqueadas.length ? bloqueadas.join(', ') : 'ninguna'}.`);
    console.log(`Informe: ${fichero}`);
}

(async () => {
    if (orden === 'seco') return seco();
    if (orden === 'estado') {
        const r = await api('/contestador');
        console.log(`Activo: ${r.activo} · modo ${r.modo}`);
        for (const t of r.turnos || []) console.log(`C${t.id}  ${t.estado.padEnd(10)} ${(t.accion || '').padEnd(9)} ${t.tel9 || ''}  ${t.obra || ''}  ${(t.motivo || t.error || '').slice(0, 90)}`);
        return;
    }
    if (orden === 'resumen') { console.log((await api('/contestador/resumen')).texto || '(nada que contar)'); return; }
    if (orden === 'bandeja') {
        // La bandeja de la app («sin contestar»: el último mensaje es del otro), sin la cortesía.
        const dias = Number(opt('dias', 7));
        const r = await api(`/bandeja/sin-contestar?horas=${Number(opt('horas', 2))}`);
        const corte = Date.now() / 1000 - dias * 86400;
        const vivos = (r.chats || []).filter(c => !c.cortesia && c.desde >= corte);
        const quien = (c) => (c.clientes?.[0] ? `${c.clientes[0].nombre || ''} ${(c.clientes[0].obras || []).map(o => o.codigo || o).slice(0, 2).join(', ')}`.trim()
            : c.partner ? `instalador ${c.partner.acronimo || c.partner.razon_social || c.partner.nombre || ''}`.trim() : 'no está en la app');
        console.log(`Sin contestar estos ${dias} días: ${vivos.length} (y ${(r.chats || []).filter(c => c.cortesia && c.desde >= corte).length} de cortesía)${r.sinCargar ? ` · ${r.sinCargar} chats sin cargar` : ''}`);
        for (const c of vivos) {
            const h = c.horas >= 48 ? `${Math.round(c.horas / 24)} d` : `${Math.round(c.horas)} h`;
            console.log(`- ${h.padStart(5)} · ${String(c.nombre_whatsapp || c.telefono || '').slice(0, 28).padEnd(28)} · ${quien(c).slice(0, 50)} · ${String(c.texto || `[${c.tipo}]`).replace(/\s+/g, ' ').slice(0, 70)}`);
        }
        if (args.includes('--json')) fs.writeFileSync(path.join(DIR, 'bandeja.json'), JSON.stringify(vivos, null, 2));
        return;
    }
    if (orden === 'listado') {
        // El Excel para repasar las respuestas (una fila por turno). Solo lee. Lleva conversaciones
        // reales: por defecto va a Descargas, nunca al repositorio.
        const q = new URLSearchParams({ formato: 'xlsx' });
        for (const k of ['dias', 'desde', 'hasta']) if (opt(k, '')) q.set(k, opt(k, ''));
        const r = await api(`/contestador/listado?${q}`, { binario: true });
        const descargas = path.join(require('os').homedir(), 'Downloads');
        const nombre = `contestador_${opt('desde', '') || `ultimos_${opt('dias', 7)}_dias`}${opt('hasta', '') ? `_a_${opt('hasta', '')}` : ''}_${new Date().toISOString().slice(0, 10)}.xlsx`;
        const salida = opt('salida', path.join(fs.existsSync(descargas) ? descargas : DIR, nombre));
        fs.mkdirSync(path.dirname(salida), { recursive: true });
        fs.writeFileSync(salida, r.buffer);
        const j = await api(`/contestador/listado?${new URLSearchParams([...q].filter(([k]) => k !== 'formato'))}`);
        const s = j.resumen || {};
        console.log(`Listado: ${s.total ?? '?'} turnos · pedían respuesta ${s.pedian_respuesta ?? '?'} · contestados ${s.contestadas ?? '?'}`);
        for (const x of s.resultados || []) console.log(`  ${String(x.n).padStart(4)}  ${x.resultado}`);
        if ((s.motivos_fran || []).length) console.log(`Se quedó en Fran por: ${s.motivos_fran.map(x => `${x.motivo} (${x.n})`).join(' · ')}`);
        console.log(`Excel: ${salida}`);
        return;
    }
    if (orden === 'enviar') {
        const id = String(args[1] || '').replace(/^C/i, '');
        const si = opt('si', '');
        const texto = opt('texto', '');
        if (!id || !si) throw new Error('Uso: enviar C12 --si "<respuesta literal de Fran>" [--texto "<el texto final, si Fran pidió cambios>"]');
        const r = await api(`/contestador/${id}/enviar`, { method: 'POST', body: { si, ...(texto ? { texto } : {}) }, plazo: 240_000 });
        const g = r.guardados ? ` · ${r.guardados} documento(s) guardado(s) en el expediente` : '';
        console.log(r.texto ? `✓ C${r.id} enviado a ${r.tel9}${g}:\n${r.texto}` : `✓ C${r.id}${g} (sin escribirle)`);
        return;
    }
    if (orden === 'memoria') {
        const tel = String(opt('tel', '')).replace(/\D/g, '').slice(-9);
        if (tel.length !== 9) throw new Error('Uso: memoria --tel 6xxxxxxxx');
        const r = await api(`/contestador/memoria?tel=${tel}`);
        const L = require('../utils/memoriaWhatsapp').paraPrompt(r.hechos);
        console.log(L ? `Memoria de ${tel}:
${L}` : `La memoria de ${tel} está vacía.`);
        return;
    }
    if (orden === 'nota') {
        const texto = args.slice(1).filter((a, i, l) => !a.startsWith('--') && !(l[i - 1] || '').startsWith('--')).join(' ').trim();
        if (!texto) throw new Error('Uso: nota "nota 26RES060_281: lo que ha dicho Fran"');
        const r = await api('/contestador/memoria/nota', { method: 'POST', body: { texto: /^\s*(nota|apunta|recuerda|memoria)\b/i.test(texto) ? texto : `nota ${texto}` } });
        console.log(`${r.ok ? '✓' : '✗'} ${r.mensaje}`);
        return;
    }
    if (orden === 'promesas' || orden === 'guardar') {
        // Lo que vigila DIRECCIÓN. Solo lee, directo de la BD (no pasa por el servidor): las promesas
        // con su estado, o lo que se quedó «sin guardar» con lo que pasó luego con cada adjunto.
        const P = require('../services/contestadorPromesas');
        const dias = Number(opt('dias', orden === 'promesas' ? 4 : 2));
        if (orden === 'promesas') {
            const ps = await P.abiertas({ dias });
            const json = args.includes('--json');
            if (json) { console.log(JSON.stringify(ps, null, 2)); return; }
            const n = (e) => ps.filter(p => p.estado === e).length;
            console.log(`Promesas de estos ${dias} días: ${ps.length} · vencidas ${n('VENCIDA')} · en plazo ${n('EN_PLAZO')} · cumplidas ${n('CUMPLIDA')} (sin leer los chats: lo cumplido por teléfono o desde el móvil no se ve aquí)`);
            for (const p of ps.filter(x => x.estado !== 'CUMPLIDA')) console.log(`  C${p.id}  ${p.estado.padEnd(8)} ${p.tipo.padEnd(9)} ${String(p.horas).padStart(3)} h  ${(p.obra || '').padEnd(16)} ${String(p.a?.quien || p.nombre || '').slice(0, 28).padEnd(28)} «${String(p.que).slice(0, 90)}»`);
            return;
        }
        const supabase = require('../services/supabaseClient');
        const { data, error } = await supabase.from('wa_contestador').select('id, obra, nombre, guardar:detalle->guardar')
            .gte('created_at', new Date(Date.now() - dias * 86_400_000).toISOString()).order('id').limit(1000);
        if (error) throw new Error(error.message);
        const filas = await P.conciliar((data || []).filter(f => Array.isArray(f.guardar) && f.guardar.length));
        const cuenta = {};
        for (const f of filas) for (const it of f.guardar) cuenta[it.luego] = (cuenta[it.luego] || 0) + 1;
        console.log(`Adjuntos de estos ${dias} días: ${Object.entries(cuenta).map(([k, v]) => `${k} ${v}`).join(' · ')}`);
        for (const f of filas) for (const it of f.guardar.filter(x => x.luego === 'SIN_COLOCAR')) console.log(`  C${f.id}  ${(it.obra || '').padEnd(16)} ${String(it.tipo || '').padEnd(14)} ${String(it.motivo || '').slice(0, 80)}`);
        return;
    }
    console.log('Órdenes: promesas [--dias 4] [--json] · guardar [--dias 2] · seco [--tel …|--de …] [--max 8] [--cerebro claude|gemini] · estado · resumen · bandeja [--dias 7] · listado [--dias 7] · memoria --tel … · nota "…" · enviar C12 --si "…" [--texto "…"]');
})().catch((e) => { console.error(`✗ ${e.message}`); process.exitCode = 1; });
