// Los ANEXOS de la vía FM salen SOLOS cuando el cliente dice «sí» en el formulario
// «¿Te interesa?» (regla 267): el Anexo A y el Convenio de cesión FM (las dos cifras),
// con el enlace para firmarlos en el móvil y el de subir las facturas de la luz.
// Fran, 04/12/2026: «Cuando acepta, le debe llegar un wsp automático con el nuevo
// Anexo A … y el Anexo de Cesión nuevo … el proceso debe ser lo más ágil y con los
// menos pasos posibles».
//
// Es el MISMO envío que el botón «Enviar anexos» (EnviarAnexosModal), hecho por el
// servidor: los mismos generadores (`fuenteAnexoIoA`, `buildAnexoCesionHtml`), el
// mismo PDF (`documentoAPdf`), el mismo sitio en Drive («6. ANEXOS CAE», el anterior a
// OLD) y los mismos sellos (`{doc}_drive_at`, `_sent_at`, el enlace el ÚLTIMO).
// Regla 24: el enlace de firma sirve `{doc}_drive_link`, así que un documento cuyo
// guardado en Drive falla NO se anuncia.
//
// Lo que NO hace solo (y lo dice en el aviso al equipo):
//  - Convenio sin cifra FM o sin IBAN (y no es cesión previa) → no sale NADA.
//  - Anexo A sin los nº de serie → sale el Convenio solo y el mensaje dice que el
//    Anexo A va después.
//  - Un Anexo I ya firmado sigue valiendo (regla 200.c): el Anexo A no se manda.
//  - Un Convenio firmado antes (el de la vía vigente) pide otra firma: se sella
//    `anexo_cesion_refirma_at` y `/firmar-anexos` lo vuelve a pedir.
//
// El WhatsApp sale de 7 a 21 h (Madrid). Fuera de esa franja se programa para la
// siguiente apertura en `app_settings.fm_anexos_programados`, y la vuelta de cada
// 5 minutos lo manda. Interruptor: FM_ANEXOS_AUTO_ENABLED (apagado en local).
const path = require('path');
const { pathToFileURL } = require('url');
const supabase = require('./supabaseClient');
const { anadirAlHistorial } = require('../utils/historialExpediente');
const { puedeContestar, siguienteApertura } = require('../utils/horarioWhatsapp');
const { firmaVigente } = require('../utils/docValidacion');

const front = (p) => import(pathToFileURL(path.join(__dirname, '../../frontend/src/features', p)).href);

const CLAVE_COLA = 'fm_anexos_programados';
const SUBCARPETA = '6. ANEXOS CAE';
const FACTURAS_LUZ = 'las facturas de la luz del invierno anterior a la obra (o las del gas, si te calientas con gas): '
    + 'todas las del 1 de noviembre al 31 de marzo, sin que falte ninguna y todas del mismo suministro, '
    + 'con el CUPS (el código que empieza por ES) y la dirección de la casa';

const activo = () => process.env.FM_ANEXOS_AUTO_ENABLED === 'true';
const enCurso = new Set();

const sanear = (s) => String(s).replace(/[\\/<>:"|?*]/g, '_');
const conParam = (url, param) => `${url}${url.includes('?') ? '&' : '?'}${param}`;
const frontendUrl = () => String(process.env.FRONTEND_URL || 'https://app.brokergy.es').replace(/\/+$/, '');

// ── Cifras: las de la pestaña Económico (mismo cálculo que viaFmCribado) ──────
async function resultsDelExpediente(exp, op) {
    const { calculateFinancials, CAE_PRECIO_CLIENTE_ANTERIOR } = await front('calculator/logic/calculation.js');
    const { computeSavingsKwh, computeFmResult } = require('./cifoService');
    const inst = exp.instalacion || {};
    const opIn = op?.datos_calculo?.inputs || {};
    const ov = inst.economico_override || {};
    const inclCom = ov.include_commission ?? !!opIn.include_commission;
    const rate = ov.cae_client_rate ?? (parseFloat(opIn.cae_client_rate) || CAE_PRECIO_CLIENTE_ANTERIOR.estandar);
    const finArgs = {
        presupuesto: ov.presupuesto ?? (parseFloat(inst.presupuesto_final) || parseFloat(opIn.presupuesto || opIn.importe_total) || 0),
        caePriceClient: rate, caePriceSO: ov.cae_so_rate ?? (parseFloat(opIn.cae_so_rate) || 160),
        caePricePrescriptor: inclCom ? (parseFloat(ov.cae_prescriptor_rate ?? opIn.cae_prescriptor_rate) || 0) : 0,
        prescriptorMode: ov.cae_prescriptor_mode ?? opIn.cae_prescriptor_mode ?? 'brokergy',
        discountCertificates: ov.discount_certificates ?? !!opIn.discount_certificates,
        certificatesCost: ov.certificates_cost ?? opIn.certificates_cost ?? 250,
        includeLegalization: ov.include_legalization ?? !!opIn.include_legalization,
        legalizationMode: ov.legalization_mode ?? opIn.legalization_mode ?? 'client', includeIrpf: true,
    };
    const rateFm = parseFloat(opIn.cae_client_rate_fm) || 0;
    const conRateFm = rateFm > 0 ? { caePriceClient: rateFm } : {};
    const savingsKwh = await computeSavingsKwh(exp, op);
    const financials = calculateFinancials({ ...finArgs, savingsKwh });
    const res060fc = await computeFmResult(exp, op);
    const financialsRes060FC = res060fc?.cae > 0 ? calculateFinancials({ ...finArgs, ...conRateFm, savingsKwh: res060fc.cae }) : null;
    return { savingsKwh, ...financials, res060fc, financialsRes060FC };
}

// ── Lo que frena cada documento (copia de `anexoBlockers` de EnviarAnexosModal) ──
async function bloqueosDe(exp, results) {
    const { unidadesSinSerie, acsEsOtraMaquina } = await front('expedientes/logic/aerotermiaUnits.js');
    const { tieneCuentaBancaria, esCesionPrevia } = await front('expedientes/utils/docGenerators.js');
    const inst = exp.instalacion || {};
    const opIn = exp.oportunidades?.datos_calculo?.inputs || {};
    const hayAcs = inst.cambio_acs != null
        ? (inst.cambio_acs === true || String(inst.cambio_acs).toLowerCase() === 'si')
        : !!(opIn.changeAcs === true || opIn.incluir_acs === true);
    const sinSerie = [...unidadesSinSerie(inst.aerotermia_cal).map((n) => `calefacción ${n}`)];
    if (hayAcs && acsEsOtraMaquina(inst)) sinSerie.push(...unidadesSinSerie(inst.aerotermia_acs).map((n) => `ACS ${n}`));
    const anexoA = sinSerie.length ? `faltan los nº de serie (${sinSerie.join(', ')})` : null;
    let cesion = null;
    if (!(results?.res060fc?.cae > 0)) cesion = 'no hay cifra FM (la pestaña Económico no la calcula)';
    else if (!tieneCuentaBancaria(exp.clientes) && !esCesionPrevia(exp)) cesion = 'falta el IBAN del cliente';
    return { anexo_i: anexoA, anexo_cesion: cesion };
}

// ── El mensaje al cliente (sin emojis, sin presentarse) ───────────────────────
function textoMensajeAnexosFm({ saludo, numero, firmaUrl, facturasUrl, soloConvenio = false, motivoSinAnexoA = null }) {
    const hola = saludo ? `Hola ${saludo}, gracias por confirmarlo.` : 'Hola, gracias por confirmarlo.';
    const lineas = [hola, ''];
    if (soloConvenio) {
        lineas.push(`Te dejo aquí abajo el Convenio de cesión del ahorro de tu obra ${numero}, con las dos cifras: la del factor multiplicador y la de la vía actual, que es la que se aplicaría si la nueva no se pudiera justificar.`);
        if (motivoSinAnexoA) lineas.push('', motivoSinAnexoA);
    } else {
        lineas.push(`Te dejo aquí abajo los dos documentos de la nueva vía para tu obra ${numero}:`,
            '- Anexo A: los datos de la actuación.',
            '- Convenio de cesión del ahorro: con las dos cifras, la del factor multiplicador y la de la vía actual (la que se aplicaría si la nueva no se pudiera justificar).');
    }
    lineas.push('', `Para firmar${soloConvenio ? 'lo' : 'los'} desde el móvil: ${firmaUrl}`);
    if (facturasUrl) lineas.push('', `Y aquí puedes subir ${FACTURAS_LUZ}: ${facturasUrl}`);
    lineas.push('', 'Cualquier duda me dices.');
    return lineas.join('\n');
}

async function leerFormulario(expId) {
    const { data, error } = await supabase.from('expedientes')
        .select('id, oportunidad_id, numero_expediente, formulario:documentacion->via_fm_formulario')
        .eq('id', expId).maybeSingle();
    if (error) throw new Error(`BD: ${error.message}`);
    return data;
}

async function anotarFormulario(expId, anexosAuto) {
    const { error } = await supabase.rpc('merge_expediente_doc_json', {
        p_expediente_id: expId, p_field: 'via_fm_formulario', p_value: { anexos_auto: anexosAuto },
    });
    if (error) console.warn('[fm-anexos] no se pudo anotar en via_fm_formulario:', error.message);
}

/**
 * Genera el Anexo A y el Convenio FM, los guarda en Drive y los deja listos para firma.
 * `seco`: no escribe nada (ni Drive ni BD); con `outDir` deja allí los PDF.
 * `numeroSimulado`: para probar en seco un expediente que aún no es FM.
 * Devuelve { ok, docs, bloqueos, mensaje, telefono, firmaUrl, facturasUrl, motivo? }.
 */
async function prepararAnexosFm(expId, { seco = false, numeroSimulado = null, outDir = null, forzar = false } = {}) {
    const { loadExpedientePayload } = require('./cifoService');
    const { primerNombre, contactoCliente } = require('./cobroService');
    const { documentoAPdf } = require('./pdfService');
    const { usaAnexoA, fuenteAnexoIoA } = await front('expedientes/logic/documentosFm.js');
    const { buildAnexoCesionHtml } = await front('expedientes/utils/docGenerators.js');

    const r = await loadExpedientePayload(expId);
    if (!r?.exp) return { ok: false, motivo: 'expediente no encontrado' };
    const { exp, op } = r;
    if (numeroSimulado) exp.numero_expediente = numeroSimulado;
    exp.oportunidades = op;
    const num = exp.numero_expediente;
    if (!usaAnexoA(exp)) return { ok: false, motivo: `${num} no es un expediente FM` };
    const doc = exp.documentacion || {};

    const previo = doc.via_fm_formulario?.anexos_auto;
    const activada = doc.via_fm?.activada_at || null;
    if (!forzar && !seco) {
        if (previo?.at) return { ok: false, motivo: 'ya se prepararon', ya: previo };
        if (doc.anexo_cesion_sent_at && activada && String(doc.anexo_cesion_sent_at) >= String(activada)) {
            return { ok: false, motivo: 'el Convenio FM ya se envió desde la app' };
        }
    }

    const results = await resultsDelExpediente(exp, op);
    const bloqueos = await bloqueosDe(exp, results);
    const anexoIFirmado = firmaVigente(doc, 'anexo_i');
    if (bloqueos.anexo_cesion) {
        const res = { ok: false, motivo: `no se envía nada: ${bloqueos.anexo_cesion}`, bloqueos };
        if (!seco) await anotarFormulario(exp.id, { at: new Date().toISOString(), docs: [], bloqueos, error: res.motivo });
        return res;
    }

    const quiere = [];
    if (!anexoIFirmado && !bloqueos.anexo_i) {
        quiere.push({ key: 'anexo_i', etiqueta: 'Anexo A', waName: `${num}_Anexo_A.pdf`, driveName: `${num} - Anexo A.pdf`,
            fuente: fuenteAnexoIoA(exp, {}, () => { throw new Error('no es FM'); }) });
    }
    quiere.push({ key: 'anexo_cesion', etiqueta: 'Convenio de cesión', waName: `${num}_Anexo_Cesion.pdf`, driveName: `${num} - Anexo Cesion ahorro.pdf`,
        fuente: { html: buildAnexoCesionHtml(exp, results) } });

    for (const d of quiere) d.pdf = await documentoAPdf(d.fuente);

    const saludo = primerNombre(exp) || '';
    const telefono = contactoCliente(exp)?.tlf || null;
    const firmaUrl = `${frontendUrl()}/firmar-anexos/${exp.id}`;
    let facturasUrl = null;
    if (!seco) {
        try {
            const { ensureUploadLink } = require('./reformaUploadService');
            const base = await ensureUploadLink(exp.oportunidad_id);
            if (base) facturasUrl = conParam(base, 'need=FM_VIVIENDA_HABITUAL');
        } catch (e) { console.warn('[fm-anexos] enlace de subida:', e.message); }
    } else {
        try {
            const { uploadLinkSiExiste } = require('./reformaUploadService');
            const base = await uploadLinkSiExiste(exp.oportunidad_id);
            facturasUrl = base ? conParam(base, 'need=FM_VIVIENDA_HABITUAL') : `${frontendUrl()}/subir-docs/…?need=FM_VIVIENDA_HABITUAL`;
        } catch { facturasUrl = `${frontendUrl()}/subir-docs/…?need=FM_VIVIENDA_HABITUAL`; }
    }
    const soloConvenio = !quiere.some((d) => d.key === 'anexo_i');
    const motivoSinAnexoA = soloConvenio && !anexoIFirmado
        ? 'El Anexo A te lo mando en cuanto tengamos los números de serie del equipo.' : null;
    const mensaje = textoMensajeAnexosFm({ saludo, numero: num, firmaUrl, facturasUrl, soloConvenio, motivoSinAnexoA });

    if (seco) {
        if (outDir) {
            const fs = require('fs');
            fs.mkdirSync(outDir, { recursive: true });
            for (const d of quiere) fs.writeFileSync(path.join(outDir, d.waName), d.pdf);
        }
        return { ok: true, seco: true, numero: num, docs: quiere.map((d) => ({ key: d.key, etiqueta: d.etiqueta, fileName: d.waName, bytes: d.pdf.length })),
            bloqueos, anexoIFirmado, mensaje, telefono, saludo, firmaUrl, facturasUrl, cifras: {
                fm: { kwh: results.res060fc?.cae, eur: results.financialsRes060FC?.caeBonus },
                vigente: { kwh: results.savingsKwh, eur: results.caeBonus } } };
    }

    // ── De verdad: Drive primero (regla 24), luego los sellos, el enlace el último ──
    const drive = require('./driveService');
    const raiz = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id;
    const ahora = new Date().toISOString();
    const hechos = [];
    const errores = [];
    if (!raiz) errores.push('el expediente no tiene carpeta de Drive');
    let carpeta = null;
    if (raiz) {
        try { carpeta = await drive.getOrCreateSubfolder(raiz, SUBCARPETA); } catch (e) { errores.push(`Drive: ${e.message}`); }
    }
    for (const d of quiere) {
        if (!carpeta) break;
        try {
            const nombre = sanear(d.driveName);
            const previos = await drive.findFilesByName(carpeta, nombre);
            for (const fid of previos || []) await drive.archiveExistingToOld(carpeta, fid, nombre);
            const g = await drive.saveFileToFolder(carpeta, nombre, 'application/pdf', d.pdf);
            if (!g?.id) { errores.push(`${d.etiqueta}: Drive no lo guardó`); continue; }
            const campos = [[`${d.key}_drive_at`, ahora], [`${d.key}_sent_at`, ahora]];
            if (d.key === 'anexo_cesion' && doc.anexo_cesion_signed_link) campos.push(['anexo_cesion_refirma_at', ahora]);
            if (d.key === 'anexo_i' && doc.anexo_i_signed_link) campos.push(['anexo_i_refirma_at', ahora]);
            campos.push([`${d.key}_drive_link`, g.link || `https://drive.google.com/file/d/${g.id}/view`]);
            for (const [campo, valor] of campos) {
                const { error } = await supabase.rpc('set_expediente_doc_field', { p_oportunidad_id: exp.oportunidad_id, p_field: campo, p_value: valor });
                if (error) throw new Error(`${campo}: ${error.message}`);
            }
            hechos.push({ key: d.key, etiqueta: d.etiqueta, driveId: g.id, fileName: d.waName });
        } catch (e) {
            errores.push(`${d.etiqueta}: ${e.message}`);
        }
    }
    // Sin el Convenio en su enlace no se anuncia nada (el Anexo A solo no sirve).
    const conConvenio = hechos.some((h) => h.key === 'anexo_cesion');
    const listos = conConvenio ? hechos : [];
    if (listos.length) {
        const texto = `Formulario FM: ${listos.map((h) => h.etiqueta).join(' y ')} preparado${listos.length > 1 ? 's' : ''} para firma y guardado${listos.length > 1 ? 's' : ''} en Drive (${SUBCARPETA}); el WhatsApp con el enlace sale solo.`;
        const { error } = await anadirAlHistorial(supabase, exp.id, {
            id: `${Date.now()}_fm_anexos_auto`, tipo: 'sistema', fecha: ahora, usuario: 'SISTEMA (formulario FM)', texto,
        });
        if (error) console.warn('[fm-anexos] historial:', error.message);
    }
    const anexosAuto = { at: ahora, docs: listos, bloqueos, anexo_i_firmado: !!anexoIFirmado, mensaje, telefono_fin: telefono ? String(telefono).slice(-3) : null };
    if (errores.length) anexosAuto.errores = errores;
    if (!conConvenio) anexosAuto.error = errores[0] || 'el Convenio no se pudo preparar';
    await anotarFormulario(exp.id, anexosAuto);
    return { ok: conConvenio, docs: listos, bloqueos, errores, mensaje, telefono, firmaUrl, facturasUrl, anexoIFirmado,
        motivo: conConvenio ? null : anexosAuto.error };
}

// ── El WhatsApp: el texto (con su ACK) y debajo los PDF ──────────────────────
async function enviarWhatsAppAnexosFm(expId) {
    const fila = await leerFormulario(expId);
    const aa = fila?.formulario?.anexos_auto;
    if (!aa?.docs?.length) return { ok: false, motivo: 'no hay anexos preparados' };
    if (aa.whatsapp_at) return { ok: false, motivo: 'ya se envió', ya: aa.whatsapp_at };
    const { loadExpedientePayload } = require('./cifoService');
    const { contactoCliente } = require('./cobroService');
    const r = await loadExpedientePayload(expId);
    const tel = r?.exp ? contactoCliente(r.exp)?.tlf : null;
    if (!tel) {
        await anotarFormulario(expId, { ...aa, whatsapp_error: 'el cliente no tiene teléfono' });
        return { ok: false, motivo: 'el cliente no tiene teléfono' };
    }
    const wa = require('./whatsappService');
    const drive = require('./driveService');
    const pdfs = [];
    for (const d of aa.docs) {
        const buf = await drive.getFileContent(d.driveId);
        pdfs.push({ ...d, base64: Buffer.from(buf).toString('base64') });
    }
    // El primero lleva el mensaje: con saltos de línea, el servicio lo manda antes
    // como texto aparte y espera su ACK; luego el PDF.
    // Regla 39: lo que ya puede estar en el chat NO se reintenta (lo duplicaría).
    // Solo vuelve a la cola un «WhatsApp no listo» antes de mandar nada; cualquier
    // otro fallo queda anotado y el aviso al equipo dice que se mande a mano.
    let enviados = 0;
    try {
        for (let i = 0; i < pdfs.length; i++) {
            const p = pdfs[i];
            await wa.sendMedia(tel, { base64: p.base64, mimetype: 'application/pdf', filename: p.fileName },
                { caption: i === 0 ? aa.mensaje : undefined, asDocument: true, linkPreview: false });
            enviados += 1;
        }
    } catch (e) {
        if (enviados === 0 && /no listo|deshabilitado/i.test(e.message || '')) throw e;
        const motivo = `${enviados ? `salió a medias (${enviados} de ${pdfs.length} PDF)` : 'no se pudo entregar'}: ${e.message}. No se reintenta para no duplicarlo: revisar el chat y completarlo a mano.`;
        await anotarFormulario(expId, { ...aa, whatsapp_at: new Date().toISOString(), whatsapp_error: motivo });
        return { ok: false, motivo };
    }
    const at = new Date().toISOString();
    await anotarFormulario(expId, { ...aa, whatsapp_at: at, whatsapp_error: null });
    const { error } = await anadirAlHistorial(supabase, expId, {
        id: `${Date.now()}_fm_anexos_wa`, tipo: 'whatsapp', fecha: at, usuario: 'SISTEMA (formulario FM)',
        texto: `WhatsApp al cliente con ${aa.docs.map((d) => d.etiqueta).join(' y ')} y los enlaces de firma y de subida de las facturas de la luz o del gas.`,
    });
    if (error) console.warn('[fm-anexos] historial WhatsApp:', error.message);
    return { ok: true, at };
}

// ── La cola de los que esperan a la franja 7–21 h ────────────────────────────
async function leerCola() {
    const { data, error } = await supabase.from('app_settings').select('value').eq('key', CLAVE_COLA).maybeSingle();
    if (error) throw new Error(`BD: ${error.message}`);
    let v = data?.value ?? [];
    if (typeof v === 'string') { try { v = JSON.parse(v); } catch { v = []; } }
    return Array.isArray(v) ? v : [];
}
async function escribirCola(lista) {
    const { error } = await supabase.from('app_settings')
        .upsert({ key: CLAVE_COLA, value: JSON.stringify(lista), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw new Error(`BD: ${error.message}`);
}
async function programarEnvio(expId, at) {
    const cola = (await leerCola()).filter((x) => x.id !== expId);
    cola.push({ id: expId, at: new Date(at).toISOString() });
    await escribirCola(cola);
    await anotarFormulario(expId, { ...((await leerFormulario(expId))?.formulario?.anexos_auto || {}), whatsapp_programado: new Date(at).toISOString() });
    return { programado: new Date(at).toISOString() };
}

// Ahora si es hora de escribir; si no, a la siguiente apertura. Nunca se pierde.
async function enviarOProgramar(expId) {
    const ahora = new Date();
    if (!puedeContestar(ahora)) return programarEnvio(expId, siguienteApertura(ahora));
    try {
        return await enviarWhatsAppAnexosFm(expId);
    } catch (e) {
        // WhatsApp caído o sin conectar: se reintenta en la vuelta (10 min).
        console.warn('[fm-anexos] envío fallido, se reintenta:', e.message);
        return programarEnvio(expId, new Date(Date.now() + 10 * 60 * 1000));
    }
}

async function vuelta() {
    if (!activo()) return;
    let cola;
    try { cola = await leerCola(); } catch (e) { console.warn('[fm-anexos] cola:', e.message); return; }
    if (!cola.length) return;
    const ahora = new Date();
    if (!puedeContestar(ahora)) return;
    const quedan = [];
    for (const x of cola) {
        if (new Date(x.at) > ahora || enCurso.has(x.id)) { quedan.push(x); continue; }
        enCurso.add(x.id);
        try {
            await enviarWhatsAppAnexosFm(x.id);
        } catch (e) {
            console.warn(`[fm-anexos] ${x.id}: ${e.message}; se reintenta en 10 min`);
            quedan.push({ id: x.id, at: new Date(Date.now() + 10 * 60 * 1000).toISOString(), intentos: (x.intentos || 0) + 1 });
        } finally { enCurso.delete(x.id); }
    }
    // Lo que se programó MIENTRAS (otro «sí» en estos segundos) no se pisa.
    try {
        const vistos = new Set(cola.map((x) => x.id));
        const nuevos = (await leerCola()).filter((x) => !vistos.has(x.id));
        await escribirCola([...quedan, ...nuevos]);
    } catch (e) { console.warn('[fm-anexos] cola:', e.message); }
}

// Lo que dispara la respuesta «sí» del formulario: preparar y mandar (o programar).
// Devuelve lo que pasó, para el aviso al equipo.
async function alAceptar(expId) {
    if (!activo()) return null;
    if (enCurso.has(expId)) return { ok: false, motivo: 'ya en curso' };
    enCurso.add(expId);
    try {
        const prep = await prepararAnexosFm(expId);
        if (!prep.ok) return { ...prep, enviado: null };
        enCurso.delete(expId);
        const env = await enviarOProgramar(expId);
        return { ...prep, enviado: env };
    } catch (e) {
        console.warn('[fm-anexos] al aceptar:', e.message);
        await anotarFormulario(expId, { at: new Date().toISOString(), docs: [], error: e.message });
        return { ok: false, motivo: e.message };
    } finally { enCurso.delete(expId); }
}

let arrancado = false;
function start() {
    if (arrancado || !activo()) return;
    arrancado = true;
    setTimeout(() => {
        vuelta().catch((e) => console.warn('[fm-anexos] vuelta:', e.message));
        setInterval(() => vuelta().catch((e) => console.warn('[fm-anexos] vuelta:', e.message)), 5 * 60 * 1000);
    }, 90 * 1000);
    console.log('[fm-anexos] activo: anexos FM automáticos al aceptar el formulario');
}

module.exports = {
    activo, prepararAnexosFm, enviarWhatsAppAnexosFm, enviarOProgramar, programarEnvio,
    textoMensajeAnexosFm, alAceptar, vuelta, start,
};
