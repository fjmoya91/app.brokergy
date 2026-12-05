// El formulario «¿te interesa el factor multiplicador?» de punta a punta (regla 267):
// a quién se le ofrece, a quién se le ha preparado y mandado, qué ha contestado y,
// con el SÍ, qué documentos le faltan al expediente FM y cuáles se pueden generar ya.
//
//   node scripts/fm_formularios.mjs cribado [--json salida.json]
//        Expedientes RES060/RES093 desde el 01/03/2026, sin lote ni presentar y con ACS
//        por la bomba: cifra vigente, FM y PRUDENTE, lo que bloquea y si ya tienen
//        formulario. Solo lee.
//   node scripts/fm_formularios.mjs lista
//        El SEGUIMIENTO: cada formulario preparado, en qué punto está (sin enviar,
//        enviado, visto, le interesa, no le interesa…), los envíos y el paso a FM.
//   node scripts/fm_formularios.mjs preparar <nº…> | --candidatos  [--escribir]
//        Prepara el enlace con la cifra PRUDENTE («hasta X €») y la vigente. Solo si
//        gana y nada bloquea. Sin --escribir no toca nada. NO envía.
//   node scripts/fm_formularios.mjs prueba <nº> [--front http://192.168.x.x:5181]
//        El enlace del MODO PRUEBA (utils/fmPrueba.js): la obra real, sin guardar nada.
//        Solo funciona con FM_PRUEBA_ENABLED=true en el .env del backend que lo sirve.
//   node scripts/fm_formularios.mjs enviado <nº> --a "Nombre (tlf)" [--canal whatsapp|email|otro] [--escribir]
//        Apunta un envío hecho POR FUERA de la app (la app lo apunta sola al enviar).
//   node scripts/fm_formularios.mjs documentos <nº> [--escribir]
//        Auditoría de la documentación FM del expediente (lo mismo que el panel «Vía FM»)
//        y estado del CIFO. Con --escribir genera el CIFO FM si toca y se puede
//        (`cifoService.generarCifo`: Drive «6. ANEXOS CAE» + slot). El Anexo A y el
//        Convenio FM se generan desde la pantalla: imprime la orden de `justificar.js`.
//        Con FM_ANEXOS_AUTO_ENABLED (04/12/2026) salen SOLOS al contestar el cliente «sí»
//        (services/fmAnexosAuto.js), con su WhatsApp: lo hecho queda en
//        `via_fm_formulario.anexos_auto`.
//   node scripts/fm_formularios.mjs oferta <nº…> | --todos [--escribir] [--forzar] [--out dir]
//        La OFERTA DE MANTENIMIENTO marcada «NO ACEPTO» (Fran, 05/12/2026: se firma
//        siempre con el rechazo). Con la firma a mano GUARDADA del titular, la estampa
//        y la sube firmada; si no, queda para su enlace de firma. Con `via_fm.mantenimiento
//        = 'acepta'` no toca nada. services/fmOfertaMantenimiento.js
//   node scripts/fm_formularios.mjs convenio <nº…> | --todos [--con-declaracion] [--mensajes] [--escribir] [--out dir]
//        El CONVENIO que no recoge la vía FM (Fran, 05/12/2026: «En el convenio deberá
//        reflejar 060FM… se debe firmar de nuevo»): firmado antes de pasar a FM, sin la
//        cláusula del punto 13 o con un borrador viejo. Lo regenera para firma
//        (`prepararAnexosFm` origen 'refirma') y deja el WhatsApp en borrador (--mensajes).
//        --con-declaracion incluye los firmados ya en FM pero antes de la declaración octava.
//   node scripts/fm_formularios.mjs vivienda <nº…> | --todos [--mensajes] [--escribir]
//        Las FACTURAS DE LA LUZ del punto 4 (Fran, 05/12/2026: «se deben pedir a los
//        clientes, con el enlace para subirlas todas»): completas, subidas sin leer o por
//        pedir, con el WhatsApp en borrador y su enlace `?need=FM_VIVIENDA_HABITUAL`.
//        --escribir solo crea el enlace de subida que falte. NO envía.
//
// ⚠️ Local escribe en la Supabase y el Drive de PRODUCCIÓN: todo en seco por defecto.
// Nada de este script manda un mensaje al cliente.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'backend/package.json'));
require('dotenv').config({ path: path.join(ROOT, 'backend/.env'), quiet: true });
const supabase = require(path.join(ROOT, 'backend/services/supabaseClient'));
const viaFm = require(path.join(ROOT, 'backend/utils/viaFm'));
const cifoService = require(path.join(ROOT, 'backend/services/cifoService'));
const viaFmExp = require(path.join(ROOT, 'backend/services/viaFmExpediente'));
const viaFmCribado = require(path.join(ROOT, 'backend/services/viaFmCribado'));

const args = process.argv.slice(2);
const orden = args[0];
const ESCRIBIR = args.includes('--escribir');
const opt = (k) => { const i = args.indexOf(k); return i > 0 ? args[i + 1] : null; };
const CON_VALOR = new Set(['--a', '--canal', '--json', '--front', '--out']);
const posicionales = args.slice(1).filter((a, i, arr) => !a.startsWith('--') && !(i > 0 && CON_VALOR.has(arr[i - 1])));
const n0 = (v) => (v == null ? '—' : Math.round(v).toLocaleString('es-ES'));
const dia = (s) => (s ? String(s).slice(0, 10) : '—');
const POR = 'CLAUDE (fm_formularios)';

// nº tal cual o su versión FM (26RES060_268 → 26RES060FM_268 si ya pasó). Al pasar a
// FM no siempre se conserva el número (si el FM_N está ocupado, toma el siguiente de
// la serie: 26RES060_261 → 26RES060FM_330), así que, si no aparece, se busca el nº
// antiguo en el historial de los FM («… 26RES060_261 pasa a 26RES060FM_330»).
async function buscarExpediente(num) {
    const n = String(num || '').trim().toUpperCase();
    const candidatos = [n, n.replace(/^(\d{2})(RES060|RES093|RES080)_/, '$1$2FM_')];
    const { data, error } = await supabase.from('expedientes').select('id, numero_expediente').in('numero_expediente', [...new Set(candidatos)]);
    if (error) throw new Error(`La base de datos no responde: ${error.message}`);
    if (data?.length) return data[0];
    const { data: fms, error: fErr } = await supabase.from('expedientes')
        .select('id, numero_expediente, historial:documentacion->historial').like('numero_expediente', '%FM%');
    if (fErr) throw new Error(`La base de datos no responde: ${fErr.message}`);
    const pasa = new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} pasa a `);
    const hallado = (fms || []).find((x) => Array.isArray(x.historial) && x.historial.some((h) => pasa.test(String(h?.texto || ''))));
    if (!hallado) throw new Error(`No existe el expediente ${n}`);
    console.log(`  ${n} es ahora ${hallado.numero_expediente} (pasó a la vía FM con otro número).`);
    return { id: hallado.id, numero_expediente: hallado.numero_expediente };
}

// El cribado (y el motivo de cada descarte) vive en services/viaFmCribado.js: lo usa
// también el filtro «Vía FM» del listado de Expedientes.
const { cribado } = viaFmCribado;

async function ordenCribado() {
    const { filas, fuera } = await cribado();
    const salida = opt('--json');
    if (salida) fs.writeFileSync(salida, JSON.stringify({ hoy: new Date().toISOString().slice(0, 10), filas, fuera }, null, 1));
    console.log(`Candidatos ${filas.length} · descartados ${fuera.length}${salida ? ` · JSON en ${salida}` : ''}`);
    // «gana(prud.)» es lo que gana el CLIENTE; «nos(prud.)», lo que gana BROKERGY (el umbral de
    // 1.000 € para pedir el FM en una obra ya ejecutada se mira en esta).
    console.log('nº               cliente                     ficha      CEE      vigente €   FM €   prud. €  gana(prud.)  nos(prud.)  formulario');
    for (const f of filas.sort((a, b) => (b.ganaPru ?? -1e9) - (a.ganaPru ?? -1e9))) {
        console.log([f.num.padEnd(16), f.cliente.slice(0, 26).padEnd(27), f.ficha.padEnd(10), f.cee.padEnd(8),
            n0(f.eurVig).padStart(9), n0(f.eurFm).padStart(7), n0(f.eurPru).padStart(8),
            (f.ganaPru == null ? '—' : (f.ganaPru >= 0 ? '+' : '') + n0(f.ganaPru)).padStart(11),
            (f.ganaNos == null ? '—' : (f.ganaNos >= 0 ? '+' : '') + n0(f.ganaNos)).padStart(10),
            '', f.formulario ? f.formulario.etiqueta : (f.ya_fm ? 'ya es FM' : '—'),
            f.bloquea.length ? ` · BLOQUEA: ${f.bloquea[0].slice(0, 60)}` : ''].join(' '));
    }
    const mot = {};
    for (const x of fuera) { const k = x.motivo.replace(/\(.*\)/, '(…)'); mot[k] = (mot[k] || 0) + 1; }
    console.log('Descartes:', mot);
}

// ─── lista (el seguimiento) ─────────────────────────────────────────────────
async function ordenLista() {
    const lista = await viaFmExp.listarFormulariosFm();
    if (!lista.length) { console.log('Aún no hay ningún formulario preparado.'); return; }
    const porEtapa = {};
    for (const x of lista) (porEtapa[x.seguimiento.etapa] ||= []).push(x);
    for (const etapa of viaFm.ETAPAS_FORMULARIO_FM) {
        const grupo = porEtapa[etapa];
        if (!grupo?.length) continue;
        console.log(`\n■ ${grupo[0].seguimiento.etiqueta} (${grupo.length})${grupo[0].seguimiento.quien ? ` — le toca: ${grupo[0].seguimiento.quien}` : ''}`);
        for (const x of grupo) {
            const ult = x.envios.filter((e) => e?.at).sort((a, b) => String(a.at).localeCompare(String(b.at))).pop();
            console.log(`  ${x.numero_expediente.padEnd(16)} ${(x.cliente || '—').slice(0, 30).padEnd(31)}`
                + ` hasta ${n0(x.oferta?.hasta_eur)} € (vig. ${n0(x.oferta?.vigente_eur)} €)`
                + ` · envíos ${x.envios.length}${ult ? ` (último ${dia(ult.at)} por ${ult.canal}${x.seguimiento.dias != null ? `, hace ${x.seguimiento.dias} d` : ''})` : ''}`
                + `${x.visto_at ? ` · visto ${dia(x.visto_at)}` : ''}`
                + `${x.paso_fm && !x.paso_fm.ok ? ` · ⚠ no pasó a FM: ${x.paso_fm.error}` : ''}`);
            console.log(`  ${''.padEnd(16)} → ${x.seguimiento.siguiente}`);
        }
    }
    console.log(`\nTotal ${lista.length}.`);
}

// ─── preparar ───────────────────────────────────────────────────────────────
async function ordenPreparar() {
    let ids = null;
    if (!args.includes('--candidatos')) {
        if (!posicionales.length) throw new Error('Uso: preparar <nº…> | --candidatos [--escribir]');
        ids = [];
        for (const n of posicionales) ids.push((await buscarExpediente(n)).id);
    }
    const { filas } = await cribado({ solo: ids });
    let n = 0;
    for (const f of filas) {
        const motivo = f.bloqueoVia ? f.bloqueoVia
            : f.ya_fm ? 'ya es FM'
            : f.bloquea.length ? `bloquea: ${f.bloquea[0]}`
            : !(f.eurPru > 0) || f.eurVig == null ? 'sin cifra prudente o vigente'
            : !(f.ganaPru > 0) ? `no gana con la cifra prudente (${n0(f.eurPru)} € frente a ${n0(f.eurVig)} €)`
            : f.formulario && !ids ? `ya tiene formulario (${f.formulario.etiqueta})`
            : null;
        if (motivo) { console.log(`· ${f.num}: NO — ${motivo}`); continue; }
        const hasta = Math.round(f.eurPru), vigente = Math.round(f.eurVig);
        if (!ESCRIBIR) { console.log(`· ${f.num} ${f.cliente}: prepararía «hasta ${n0(hasta)} €» (vigente ${n0(vigente)} €)`); n++; continue; }
        const r = await viaFmExp.prepararFormularioFm(f.id, { hasta_eur: hasta, vigente_eur: vigente, por: POR });
        console.log(`· ${f.num} ${f.cliente}: preparado «hasta ${n0(hasta)} €» → ${r.url}`);
        n++;
    }
    console.log(ESCRIBIR ? `\n${n} preparados. No se ha enviado nada.` : `\nEn seco: ${n} se prepararían. Añade --escribir para hacerlo.`);
}

// ─── prueba (enlace que no guarda nada) ─────────────────────────────────────
// El enlace del MODO PRUEBA (utils/fmPrueba.js): enseña la obra real con su cifra y
// no escribe nada. Solo vale donde el backend tiene FM_PRUEBA_ENABLED=true.
async function ordenPrueba() {
    const num = posicionales[0];
    if (!num) throw new Error('Uso: prueba <nº> [--front http://192.168.x.x:5181]');
    const fmPrueba = require(path.join(ROOT, 'backend/utils/fmPrueba'));
    const { id } = await buscarExpediente(num);
    const { filas, fuera } = await cribado({ solo: [id] });
    const f = filas[0];
    if (!f) throw new Error(`No sale en el cribado: ${fuera[0]?.motivo || 'sin motivo'}`);
    if (!(f.eurPru > 0) || f.eurVig == null) throw new Error('Sin cifra prudente o vigente.');
    const front = opt('--front') || process.env.FRONTEND_URL || 'http://localhost:5173';
    console.log(`${f.num} ${f.cliente}: «hasta ${n0(f.eurPru)} €» (vigente ${n0(f.eurVig)} €)${f.bloquea.length ? ` · BLOQUEA: ${f.bloquea[0]}` : ''}`);
    console.log(fmPrueba.urlPrueba(front, id, f.eurPru, f.eurVig));
    console.log(fmPrueba.activo() ? 'MODO PRUEBA: no se guarda nada.' : '⚠ FM_PRUEBA_ENABLED no está a true en este .env: el enlace dará «enlace no válido».');
}

// ─── enviado (por fuera de la app) ──────────────────────────────────────────
async function ordenEnviado() {
    const num = posicionales[0];
    const a = opt('--a');
    const canal = opt('--canal') || 'whatsapp';
    if (!num || !a) throw new Error('Uso: enviado <nº> --a "Nombre (tlf)" [--canal whatsapp|email|otro] [--escribir]');
    const exp = await buscarExpediente(num);
    const envio = { canal, a: [a] };
    if (!ESCRIBIR) { console.log(`En seco: apuntaría en ${exp.numero_expediente} un envío por ${canal} a ${a}. Añade --escribir.`); return; }
    const r = await viaFmExp.registrarEnvioFormularioFm(exp.id, envio, POR);
    console.log(`Apuntado en ${exp.numero_expediente}: ${r.envio.canal} a ${r.envio.a.join(', ')} (${r.envios.length} envío/s en total).`);
}

// ─── documentos (con el SÍ) ─────────────────────────────────────────────────
const ICONO = { firmado: '✔', aportado: '✔', registrado: '✔', borrador: '◐', pendiente: '✘', sin_clausula: '⚠', sin_ficha_fm: '⚠' };
async function ordenDocumentos() {
    const num = posicionales[0];
    if (!num) throw new Error('Uso: documentos <nº> [--escribir]');
    const { id } = await buscarExpediente(num);
    const cargado = await viaFmExp.cargarViaFm(id);
    const v = viaFmExp.respuestaViaFm(cargado);
    console.log(`${v.numero_expediente} · ${v.activa ? 'VÍA FM' : 'vía VIGENTE (vista previa de lo que pediría la FM)'}${v.bloqueo ? ` · bloqueo: ${v.bloqueo}` : ''}`);
    if (v.formulario) console.log(`Formulario: ${v.formulario.seguimiento.etiqueta}${v.formulario.respuesta ? ` (contestó ${dia(v.formulario.respuesta.at)})` : ''}${v.formulario.paso_fm && !v.formulario.paso_fm.ok ? ` · ⚠ no pasó a FM: ${v.formulario.paso_fm.error}` : ''}`);
    for (const d of v.documentos) {
        console.log(`  ${ICONO[d.estado] || '·'} ${String(d.punto ?? '').padStart(5)} ${d.label || d.key} — ${d.estado}${d.firma ? ` (firma: ${d.firma})` : ''}${d.quien ? ` · ${d.quien}` : ''}`);
    }
    if (v.vivienda_habitual) console.log(`Vivienda habitual: ${v.vivienda_habitual.ok ? 'acreditada' : `falta — ${(v.vivienda_habitual.avisos || []).join(' ')}`}`);
    if (v.facturas_fuera_de_plazo?.length) console.log(`⚠ Facturas fuera de plazo: ${v.facturas_fuera_de_plazo.length}`);

    // El CIFO FM: se genera si es FM, falta (o el firmado es de la ficha vieja) y no le falta nada.
    const cifoDoc = v.documentos.find((d) => ['cifo', 'cifo_tipologia', 'cifo_preinstalacion', 'cifo_bt'].includes(d.cubre));
    const estadoCifo = cifoDoc ? viaFmExp.estadoDocCubierto('cifo', cargado.exp, {}) : null;
    const ec = await cifoService.getEstadoCifo(id);
    console.log(`\nCIFO: ${estadoCifo || '—'} · ${ec.ok ? (ec.puede_generar ? 'se puede generar' : `NO se puede generar: ${ec.datos_faltan.join(' | ')}`) : ec.message}`);
    for (const a of (ec.avisos || [])) console.log(`   aviso: ${a}`);
    const tocaCifo = v.activa && ['pendiente', 'sin_ficha_fm'].includes(estadoCifo);
    if (tocaCifo && ec.puede_generar) {
        if (!ESCRIBIR) console.log(`   En seco: generaría el CIFO FM${estadoCifo === 'sin_ficha_fm' ? ' (sustituye al firmado de la ficha vigente: el instalador lo vuelve a firmar)' : ''}. Añade --escribir.`);
        else {
            const r = await cifoService.generarCifo(id, { force: estadoCifo === 'sin_ficha_fm' });
            console.log(r.ok ? `   ✔ ${r.message}` : `   ✘ ${r.message}`);
        }
    } else if (!v.activa) console.log('   Aún no es FM: el CIFO FM se genera cuando pase a la vía.');

    // Anexo A y Convenio FM: se generan desde la pantalla (maqueta del frontend).
    const conv = v.documentos.find((d) => d.cubre === 'convenio');
    if (v.activa && conv && conv.estado !== 'firmado') {
        console.log(`\nConvenio FM + Anexo A: ${conv.estado}. Se generan con:\n   node scripts/justificar.js anexos ${v.numero_expediente} anexo1,cesion --escribir`);
    }
    const generables = v.documentos.filter((d) => d.genera && d.estado === 'pendiente');
    if (v.activa && generables.length) console.log(`\nPara firmar desde el panel «Vía FM» → «Generar para firmar»: ${generables.map((d) => d.label || d.genera).join(', ')}.`);
    console.log('\nNo se ha enviado nada.');
}

// ─── oferta: la oferta de mantenimiento, NO ACEPTO + firma guardada ─────────
// Fran, 05/12/2026: «Se firmará siempre con el rechazo del cliente. Quien tenga
// firma manuscrita, con la firma (nos han autorizado). Quien tenga firma
// electrónica se solicitará». services/fmOfertaMantenimiento.js
async function ordenOferta() {
    const { prepararOfertaMantenimiento } = require(path.join(ROOT, 'backend/services/fmOfertaMantenimiento'));
    const FORZAR = args.includes('--forzar');
    let ids = [];
    if (args.includes('--todos')) {
        // Todos los números FM vivos (sin lote ni rechazados).
        const { data, error } = await supabase.from('expedientes')
            .select('id, numero_expediente, estado, lote_id')
            .like('numero_expediente', '%FM\\_%');
        if (error) throw new Error(error.message);
        ids = (data || []).filter((e) => !e.lote_id && e.estado !== 'RECHAZADO').map((e) => e.id);
    } else {
        if (!posicionales.length) throw new Error('Uso: oferta <nº…> | --todos [--escribir] [--forzar] [--out carpeta]');
        for (const n of posicionales) ids.push((await buscarExpediente(n)).id);
    }
    const outDir = opt('--out');
    const filas = [];
    for (const id of ids) {
        try {
            filas.push(await prepararOfertaMantenimiento(id, { escribir: ESCRIBIR, outDir, forzar: FORZAR }));
        } catch (e) { filas.push({ numero: id, ok: false, firmada: false, motivo: `error: ${e.message}` }); }
    }
    for (const f of filas.sort((a, b) => String(a.numero).localeCompare(String(b.numero)))) {
        const marca = !f.ok ? '·' : f.firmada ? '✔' : '◐';
        console.log(`  ${marca} ${String(f.numero).padEnd(20)} ${f.motivo}${f.firmante ? ` · firma de ${f.firmante}, guardada en ${f.firma_de}` : ''}`);
    }
    const hechas = filas.filter((f) => f.ok);
    console.log(`\n${hechas.length} oferta(s): ${hechas.filter((f) => f.firmada).length} con la firma guardada, ${hechas.filter((f) => !f.firmada).length} a su enlace de firma.`);
    if (!ESCRIBIR) console.log(`En seco: no se ha tocado nada${outDir ? ` (PDF en ${outDir})` : ''}. Añade --escribir.`);
    console.log('No se ha enviado nada.');
}

// ─── convenio: el Convenio de cesión que no recoge la vía FM, a volver a firmar ─
// Fran, 05/12/2026: «En el convenio deberá reflejar 060FM. Es decir se debe firmar
// de nuevo un anexo de cesión». Lo regenera (`prepararAnexosFm`, origen 'refirma':
// Drive «6. ANEXOS CAE» con el anterior a OLD, y `anexo_cesion_refirma_at` para que
// /firmar-anexos lo vuelva a pedir) y deja el WhatsApp en borrador. NO envía.
// La firma guardada NO vale aquí: es un documento con contenido nuevo (regla 258).
const DECLARACION_DESDE = '2026-12-04T12:11:00Z'; // la declaración octava (15ae5464)

function motivoConvenio(v, d, activada) {
    const conv = v.documentos.find((x) => x.cubre === 'convenio');
    const fg = v.documentos.find((x) => x.cubre === 'convenio_fg');
    const signed = d.anexo_cesion_signed_at || null;
    const sent = d.anexo_cesion_sent_at || null;
    const refirma = d.anexo_cesion_refirma_at || null;
    const desde = [activada, DECLARACION_DESDE].filter(Boolean).sort().at(-1);
    // Ya regenerado DESPUÉS de lo que pide y a falta de que lo firme: no se repite.
    const yaPedido = sent && String(sent) >= desde && (!d.anexo_cesion_signed_link || (refirma && (!signed || String(refirma) > String(signed))));
    if (conv?.estado === 'firmado' && fg?.estado !== 'sin_clausula') {
        if (signed && String(signed) < DECLARACION_DESDE) return { pide: true, por: `firmado el ${dia(signed)}, sin la declaración octava (residencia habitual, oferta)` , leve: true };
        return { pide: false, por: `firmado el ${dia(signed)}, ya con la vía FM` };
    }
    if (yaPedido) return { pide: false, por: `ya preparado el ${dia(sent)}, a falta de la firma del cliente`, esperaFirma: true };
    if (conv?.estado === 'sin_clausula') return { pide: true, por: signed ? `firmado el ${dia(signed)}, ANTES de pasar a FM (${dia(activada)})` : d.anexo_cesion_signed_link ? `firmado antes de pasar a FM (${dia(activada)})` : 'sin la cláusula FM' };
    if (fg?.estado === 'sin_clausula') return { pide: true, por: `firmado el ${dia(signed)}, sin la cláusula del punto 13 (prestaciones de la bomba)` };
    // Nunca preparado: no es una re-firma. Saldrá ya con la vía FM cuando se justifique.
    if (!sent) return { pide: false, por: 'sin preparar aún: saldrá ya con la vía FM al justificar', sinPreparar: true };
    return { pide: true, por: `borrador del ${dia(sent)}, anterior a la vía FM o a la declaración octava` };
}

async function ordenConvenio() {
    const { prepararAnexosFm } = require(path.join(ROOT, 'backend/services/fmAnexosAuto'));
    const LEVES = args.includes('--con-declaracion');
    let exps = [];
    if (args.includes('--todos')) {
        const { data, error } = await supabase.from('expedientes')
            .select('id, numero_expediente, estado, lote_id')
            .like('numero_expediente', '%FM\\_%');
        if (error) throw new Error(error.message);
        exps = (data || []).filter((e) => !e.lote_id && e.estado !== 'RECHAZADO');
    } else {
        if (!posicionales.length) throw new Error('Uso: convenio <nº…> | --todos [--con-declaracion] [--escribir] [--out carpeta]');
        for (const n of posicionales) exps.push(await buscarExpediente(n));
    }
    const outDir = opt('--out');
    const filas = [];
    for (const e of exps) {
        try {
            const cargado = await viaFmExp.cargarViaFm(e.id);
            if (!cargado) { filas.push({ numero: e.numero_expediente, marca: '·', texto: 'no encontrado' }); continue; }
            const v = viaFmExp.respuestaViaFm(cargado);
            if (!v.activa) { filas.push({ numero: e.numero_expediente, marca: '·', texto: 'la vía FM no está activa' }); continue; }
            const { data: d, error } = await supabase.from('expedientes')
                .select('s:documentacion->>anexo_cesion_signed_at, l:documentacion->>anexo_cesion_signed_link, e:documentacion->>anexo_cesion_sent_at, r:documentacion->>anexo_cesion_refirma_at')
                .eq('id', e.id).maybeSingle();
            if (error) throw new Error(error.message);
            const docC = { anexo_cesion_signed_at: d?.s, anexo_cesion_signed_link: d?.l, anexo_cesion_sent_at: d?.e, anexo_cesion_refirma_at: d?.r };
            const m = motivoConvenio(v, docC, cargado.exp.via_fm?.activada_at);
            if (!m.pide || (m.leve && !LEVES)) {
                filas.push({ numero: v.numero_expediente, marca: m.esperaFirma ? '◐' : m.leve ? '?' : m.sinPreparar ? '○' : '✔', texto: m.por + (m.leve ? ' (con --con-declaracion se regenera)' : '') });
                continue;
            }
            const r = await prepararAnexosFm(e.id, { seco: !ESCRIBIR, outDir, origen: 'refirma', usuario: POR, sinFacturas: !!v.vivienda_habitual?.ok });
            filas.push({ numero: v.numero_expediente, marca: r.ok ? '↻' : '✘', texto: `${m.por} → ${r.ok ? (ESCRIBIR ? 'regenerado' : 'se regeneraría') : `NO: ${r.motivo}`}`, r });
        } catch (err) { filas.push({ numero: e.numero_expediente, marca: '✘', texto: `error: ${err.message}` }); }
    }
    filas.sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
    for (const f of filas) {
        const c = f.r?.cifras;
        console.log(`  ${f.marca} ${String(f.numero).padEnd(20)} ${f.texto}${c ? ` · FM ${n0(c.fm?.eur)} € / vigente ${n0(c.vigente?.eur)} €` : ''}${f.r?.docs?.length ? ` · ${f.r.docs.map((x) => x.etiqueta || x.key).join(' + ')}` : ''}`);
    }
    const hechos = filas.filter((f) => f.r?.ok);
    console.log(`\n${hechos.length} Convenio(s) ${ESCRIBIR ? 'regenerados' : 'por regenerar'} · ${filas.filter((f) => f.marca === '◐').length} ya preparados a falta de firma · ${filas.filter((f) => f.marca === '?').length} firmados sin la declaración octava · ${filas.filter((f) => f.marca === '✔').length} firmados con la vía FM · ${filas.filter((f) => f.marca === '○').length} sin preparar aún (saldrán con FM al justificar).`);
    if (args.includes('--mensajes')) {
        for (const f of hechos) console.log(`\n──── ${f.numero} · tlf …${String(f.r.telefono || '').slice(-3) || '—'}\n${f.r.mensaje}`);
    }
    if (!ESCRIBIR) console.log(`En seco: no se ha tocado nada${outDir ? ` (PDF en ${outDir})` : ''}. Añade --escribir.`);
    console.log('No se ha enviado nada.');
}

// Las FACTURAS DE LA LUZ (punto 4, vivienda habitual) de cada FM: quién las ha subido, si
// cubren el invierno y, a quien le faltan, el WhatsApp con SU enlace de subida
// (`?need=FM_VIVIENDA_HABITUAL`). Sin --escribir no crea enlaces que no existan.
async function ordenVivienda() {
    const { textoMensajeFacturasLuzFm } = require(path.join(ROOT, 'backend/services/fmAnexosAuto'));
    const { loadExpedientePayload } = require(path.join(ROOT, 'backend/services/cifoService'));
    const { primerNombre, contactoCliente, esTercero } = require(path.join(ROOT, 'backend/services/cobroService'));
    const { capitalizar } = require(path.join(ROOT, 'backend/services/recordatorios'));
    const { ensureUploadLink, uploadLinkSiExiste } = require(path.join(ROOT, 'backend/services/reformaUploadService'));
    const base = String(process.env.FRONTEND_URL || 'https://app.brokergy.es').replace(/\/+$/, '');
    const fechaEs = (s) => { const [y, m, d] = String(s).split('-'); return `${+d}/${+m}/${y}`; };
    let exps = [];
    if (args.includes('--todos')) {
        const { data, error } = await supabase.from('expedientes').select('id, numero_expediente, estado, lote_id').like('numero_expediente', '%FM\\_%');
        if (error) throw new Error(error.message);
        exps = (data || []).filter((e) => !e.lote_id && e.estado !== 'RECHAZADO');
    } else {
        if (!posicionales.length) throw new Error('Uso: vivienda <nº…> | --todos [--escribir]');
        for (const n of posicionales) exps.push(await buscarExpediente(n));
    }
    const filas = [];
    for (const e of exps) {
        try {
            const cargado = await viaFmExp.cargarViaFm(e.id);
            if (!cargado) { filas.push({ numero: e.numero_expediente, marca: '·', texto: 'no encontrado' }); continue; }
            const v = viaFmExp.respuestaViaFm(cargado);
            if (!v.activa) { filas.push({ numero: v.numero_expediente, marca: '·', texto: 'la vía FM no está activa' }); continue; }
            const d = v.documentos.find((x) => x.key === 'FM_VIVIENDA_HABITUAL');
            if (!d) { filas.push({ numero: v.numero_expediente, marca: '·', texto: 'no se pide (bloque o centralizado)' }); continue; }
            const n = (cargado.op.uploads?.FM_VIVIENDA_HABITUAL || []).length;
            const vh = v.vivienda_habitual;
            const resp = v.formulario?.respuesta;
            const dice = resp?.interesa ? ({ si: 'dijo que las tiene', buscar: 'dijo que las buscaría', no: 'dijo que NO las tiene' }[resp.facturas] || '') : '';
            if (vh?.ok) { filas.push({ numero: v.numero_expediente, marca: '✔', texto: `${n} subidas, cubren el invierno ${fechaEs(vh.periodo.desde)}–${fechaEs(vh.periodo.hasta)}` }); continue; }
            const leidas = (cargado.exp.via_fm?.facturas_luz || []).length;
            if (n && !leidas) { filas.push({ numero: v.numero_expediente, marca: '◐', texto: `${n} subidas, SIN LEER (hay que apuntar periodos, kWh y CUPS en el panel)${dice ? ` · ${dice}` : ''}` }); continue; }
            // Leídas y el invierno cubierto, pero sin «ok»: lo que falla no se arregla subiendo
            // más facturas (la dirección distinta de la del Catastro, dos CUPS, consumo bajo).
            // Lo decide una persona: no sale borrador de «súbelas».
            if (leidas && vh?.cubierto) { filas.push({ numero: v.numero_expediente, marca: '⚠', texto: `${leidas} leídas, cubren el invierno; a decidir: ${(vh.avisos || []).join(' ')}` }); continue; }
            const faltan = n && vh?.huecos?.length ? vh.huecos.map((h) => `${fechaEs(h.desde)} al ${fechaEs(h.hasta)}`).join(', ') : null;
            const ademas = leidas ? (vh?.avisos || []).filter((a) => !/periodo|invierno|cubr/i.test(a)) : [];
            const r = await loadExpedientePayload(e.id);
            const exp = r.exp; exp.oportunidades = r.op;
            const link = ESCRIBIR ? await ensureUploadLink(exp.oportunidad_id) : await uploadLinkSiExiste(exp.oportunidad_id);
            const url = link ? `${link}${link.includes('?') ? '&' : '?'}need=FM_VIVIENDA_HABITUAL` : `${base}/subir-docs/…?need=FM_VIVIENDA_HABITUAL (se crea con --escribir)`;
            // Lo lee su persona de contacto y no el titular: «la obra N de X … su vivienda».
            const c = exp.clientes || {};
            const titular = esTercero(c) ? capitalizar(`${c.nombre_razon_social || ''} ${c.apellidos || ''}`.trim()) || null : null;
            const obra = { numero: v.numero_expediente, facturasUrl: url, faltan, inquilino: !!cargado.exp.via_fm?.inquilino, titular };
            filas.push({ numero: v.numero_expediente, marca: '✉', texto: `${n ? `${n} subidas, faltan: ${faltan || (vh?.avisos || []).join(' ')}` : 'ninguna subida'}${ademas.length ? ` · además: ${ademas.join(' ')}` : ''}${titular ? ` · lo lee su contacto` : ''}${dice ? ` · ${dice}` : ''}`,
                obra, saludo: primerNombre(exp) || '', telefono: contactoCliente(exp)?.tlf || null });
        } catch (err) { filas.push({ numero: e.numero_expediente, marca: '✘', texto: `error: ${err.message}` }); }
    }
    filas.sort((a, b) => String(a.numero).localeCompare(String(b.numero)));
    for (const f of filas) console.log(`  ${f.marca} ${String(f.numero).padEnd(20)} ${f.texto}`);
    const piden = filas.filter((f) => f.obra);
    // Un mensaje por TELÉFONO: el mismo contacto con varias obras recibe uno, con un enlace por obra.
    const porTlf = new Map();
    for (const f of piden) { const k = f.telefono || `sin-tlf-${f.numero}`; if (!porTlf.has(k)) porTlf.set(k, []); porTlf.get(k).push(f); }
    console.log(`\n${piden.length} por pedir (${porTlf.size} mensajes) · ${filas.filter((f) => f.marca === '◐').length} subidas sin leer · ${filas.filter((f) => f.marca === '⚠').length} cubiertas a decidir (dirección, CUPS o consumo) · ${filas.filter((f) => f.marca === '✔').length} completas.`);
    if (args.includes('--mensajes')) {
        for (const [tlf, fs] of porTlf) {
            const mensaje = textoMensajeFacturasLuzFm({ saludo: fs[0].saludo, obras: fs.map((f) => f.obra) });
            console.log(`\n──── ${fs.map((f) => f.numero).join(' + ')} · tlf …${String(tlf).startsWith('sin-tlf') ? '—' : String(tlf).slice(-3)}\n${mensaje}`);
        }
    }
    if (!ESCRIBIR) console.log('En seco: no se ha creado ningún enlace. Añade --escribir.');
    console.log('No se ha enviado nada.');
}

try {
    if (orden === 'cribado') await ordenCribado();
    else if (orden === 'lista') await ordenLista();
    else if (orden === 'preparar') await ordenPreparar();
    else if (orden === 'enviado') await ordenEnviado();
    else if (orden === 'prueba') await ordenPrueba();
    else if (orden === 'documentos') await ordenDocumentos();
    else if (orden === 'oferta') await ordenOferta();
    else if (orden === 'convenio') await ordenConvenio();
    else if (orden === 'vivienda') await ordenVivienda();
    else { console.log('Uso: cribado [--json f] | lista | preparar <nº…>|--candidatos [--escribir] | enviado <nº> --a X [--canal c] [--escribir] | documentos <nº> [--escribir] | oferta <nº…>|--todos [--escribir] [--forzar] [--out dir] | convenio <nº…>|--todos [--con-declaracion] [--mensajes] [--escribir] [--out dir]'); process.exitCode = 2; }
} catch (e) {
    console.error(`✘ ${e.message}`);
    process.exitCode = 1;
}
// Con salida diferida: un process.exit() inmediato con los módulos del servidor
// cargados (wwa, correo) dispara un assert de libuv en Windows al cerrar.
setTimeout(() => process.exit(), 100);
