// ─── La OFERTA DE MANTENIMIENTO de un expediente FM, marcada «NO ACEPTO» ─────
// Ficha RES060_FM, punto 8: «copia de la oferta del contrato de mantenimiento …
// con firma de aceptación o el DESISTIMIENTO por parte del propietario». Fran,
// 05/12/2026: «Se firmará siempre con el rechazo del cliente. Quien tenga firma
// manuscrita, con la firma (nos han autorizado). Quien tenga firma electrónica se
// solicitará».
//
//   prepararOfertaMantenimiento(id, { escribir, outDir, forzar })
//
// 1. Genera la oferta con «NO ACEPTO» marcado (el mismo `buildOfertaMantenimientoHtml`
//    del panel) y la guarda como BORRADOR en «6. ANEXOS CAE» (`fm_docs`), igual que
//    `POST /:id/via-fm/documento/oferta_mantenimiento`.
// 2. Si el titular tiene la firma a mano GUARDADA (`firmas_guardadas.propietario`,
//    regla 258), la estampa en la casilla de la oferta (`cajaFirmaFmPt`), sube el
//    firmado a su apartado del gestor (`FM_OFERTA_MANTENIMIENTO`) y apunta el reuso
//    en el historial. Es la ÚNICA excepción a «la firma guardada no se reutiliza
//    sola» (regla 258), y la autorizó Fran para este documento.
//    Sin firma guardada, pero con el Convenio firmado A MANO y un solo cedente, la
//    RECORTA de la casilla del cedente (`recortarFirmaDePdf`), la guarda como firma
//    del titular (origen `convenio_firmado`) y la estampa igual. En seco deja el PNG
//    al lado del PDF: se mira SIEMPRE antes de `--escribir`.
// 3. Si no la tiene (firmó con certificado o aún no ha firmado nada), el borrador
//    queda para que la firme en su enlace de `/firmar-anexos`.
//
// Nunca pisa una decisión EXPLÍCITA: con `via_fm.mantenimiento = 'acepta'` no hace
// nada. Lo ya firmado y vigente no se regenera sin `forzar`. No envía nada a nadie.
// Ver docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md

const path = require('path');
const { pathToFileURL } = require('url');
const supabase = require('./supabaseClient');
const { anadirAlHistorial } = require('../utils/historialExpediente');

const front = (p) => import(pathToFileURL(path.join(__dirname, '../../frontend/src/features', p)).href);
const SUBCARPETA = '6. ANEXOS CAE';
const GENERA = 'oferta_mantenimiento';
const sanear = (s) => String(s).replace(/[\\/<>:"|?*]/g, '_');
const QUIEN = 'SISTEMA (oferta FM: NO ACEPTO)';

/**
 * @returns {Promise<{numero, ok, firmada, motivo?, firmante?, ficheros?, escrito?}>}
 */
async function prepararOfertaMantenimiento(expId, { escribir = false, outDir = null, forzar = false } = {}) {
    const viaFm = require('../utils/viaFm');
    const { cargarViaFm, respuestaViaFm } = require('./viaFmExpediente');
    const { loadExpedientePayload } = require('./cifoService');
    const { documentoAPdf } = require('./pdfService');
    const firmas = require('./firmasGuardadas');
    const { buildOfertaMantenimientoHtml, usaAnexoA } = await front('expedientes/logic/documentosFm.js');
    const { cajaFirmaFmPt } = await front('expedientes/logic/signBoxes.js');

    const r = await loadExpedientePayload(expId);
    if (!r?.exp) return { numero: null, ok: false, firmada: false, motivo: 'expediente no encontrado' };
    const { exp, op } = r;
    exp.oportunidades = op;
    const num = exp.numero_expediente;
    if (!usaAnexoA(exp)) return { numero: num, ok: false, firmada: false, motivo: 'no es un expediente FM' };

    const cargado = await cargarViaFm(exp.id);
    if (!cargado) return { numero: num, ok: false, firmada: false, motivo: 'expediente no encontrado' };
    const via = respuestaViaFm(cargado);
    const d = (via.documentos || []).find((x) => x.genera === GENERA);
    if (!d) return { numero: num, ok: false, firmada: false, motivo: 'la ficha no le pide la oferta de mantenimiento' };

    const datos = exp.documentacion?.via_fm || {};
    if (datos.mantenimiento === 'acepta') {
        return { numero: num, ok: false, firmada: false, motivo: 'el panel dice ACEPTO: no se toca (decisión explícita)' };
    }
    if (d.estado === 'firmado' && !forzar) {
        return { numero: num, ok: false, firmada: false, motivo: 'ya está firmada (usa --forzar para rehacerla)' };
    }

    // La firma a mano guardada del titular (regla 258). Sin ella, la del Convenio
    // firmado A MANO (un solo cedente), recortada de su casilla. Si no, a su enlace.
    let png = null;
    let ficha = null;
    let recortada = false;
    try {
        ({ buffer: png, ficha } = await firmas.leerPng(exp.id, 'propietario'));
    } catch (e) {
        if (e.status !== 404 && e.status !== 400) throw e;
    }
    const docu = exp.documentacion || {};
    let titular = '';
    if (!png && String(docu.anexo_cesion_firma_tipo || '').toLowerCase() === 'manuscrita' && docu.anexo_cesion_signed_link) {
        const { cedentesDe } = await front('expedientes/logic/cedentes.js');
        const { SIGN_BOXES } = await front('expedientes/logic/signBoxes.js');
        const ced = cedentesDe(exp.clientes);
        const link = String(docu.anexo_cesion_signed_link);
        const fid = (link.match(/\/d\/([^/?#]+)/) || link.match(/[?&]id=([^&#]+)/) || [])[1];
        // Con varios cedentes, ¿de quién es la oferta? No se adivina: a su enlace.
        if (ced.length === 1 && fid) {
            const drive = require('./driveService');
            const conv = await drive.getFileContent(fid);
            const b = SIGN_BOXES.anexo_cesion; // casilla del CEDENTE (pág. 2); se encoge para dejar fuera la raya y el rótulo
            png = await firmas.recortarFirmaDePdf(conv, { page: b.page, llx: b.llx + 3, lly: b.lly + 5, urx: b.urx - 3, ury: b.ury - 10 });
            if (png) {
                recortada = true;
                titular = [ced[0].nombre_razon_social, ced[0].apellidos].filter(Boolean).join(' ').trim();
                ficha = { firmante: titular || 'Propietario', documento: 'Convenio de Cesión firmado a mano', fecha: docu.anexo_cesion_signed_at || null };
            }
        }
    }

    const html = buildOfertaMantenimientoHtml(exp, via.contexto, datos, { decision: 'desiste' });
    const pdf = await documentoAPdf({ html });
    let firmado = null;
    if (png) {
        const c = cajaFirmaFmPt(1);
        firmado = await firmas.estamparEnPdf(pdf, png, { page: 1, x: c.llx, y: c.lly, width: c.urx - c.llx, height: c.ury - c.lly });
    }
    const meta = viaFm.GENERADOS_FM[GENERA];
    const driveName = sanear(`${num} - ${meta.fichero}.pdf`);
    const firmante = ficha?.firmante || null;
    const resumen = {
        numero: num, ok: true, firmada: !!firmado, firmante,
        firma_de: ficha ? `${ficha.documento || ficha.origen || 'firma'}${ficha.fecha ? ` (${String(ficha.fecha).slice(0, 10)})` : ''}` : null,
        motivo: !firmado ? 'NO ACEPTO, pendiente de que la firme en su enlace'
            : recortada ? 'NO ACEPTO, firmada con la firma de su Convenio firmado a mano'
                : 'NO ACEPTO, firmada con su firma guardada',
    };

    if (!escribir) {
        if (outDir) {
            const fs = require('fs');
            fs.mkdirSync(outDir, { recursive: true });
            fs.writeFileSync(path.join(outDir, driveName), pdf);
            if (firmado) fs.writeFileSync(path.join(outDir, driveName.replace(/\.pdf$/, '_fdo.pdf')), firmado);
            if (recortada) fs.writeFileSync(path.join(outDir, `${sanear(num)} - FIRMA PROPIETARIO.png`), png);
            resumen.ficheros = [driveName, ...(firmado ? [driveName.replace(/\.pdf$/, '_fdo.pdf')] : [])];
        }
        return { ...resumen, seco: true };
    }

    // ── De verdad: el borrador a Drive y su sello; después, el firmado ──────────
    const drive = require('./driveService');
    const raiz = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id;
    if (!raiz) return { ...resumen, ok: false, firmada: false, motivo: 'el expediente no tiene carpeta de Drive' };
    const carpeta = await drive.getOrCreateSubfolder(raiz, SUBCARPETA);
    try {
        for (const fid of (await drive.findFilesByName(carpeta, driveName)) || []) {
            await drive.archiveExistingToOld(carpeta, fid, driveName);
        }
    } catch (e) { console.warn('[oferta FM] no se pudo archivar la anterior:', e.message); }
    const g = await drive.saveFileToFolder(carpeta, driveName, 'application/pdf', pdf);
    if (!g?.link) throw new Error('No se pudo guardar la oferta en Drive');

    const previo = (exp.documentacion?.fm_docs || {})[GENERA] || {};
    const ahora = new Date().toISOString();
    const entrada = {
        ...previo,
        drive_link: g.link, drive_id: g.id || null, drive_at: ahora, por: QUIEN,
        variantes: null, decision_cliente: null, signed_at: null, signed_por: null, firma_origen: null,
    };
    const merge = async (valor) => {
        const { error } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: exp.id, p_field: 'fm_docs', p_value: { [GENERA]: valor },
        });
        if (error) throw new Error(`fm_docs: ${error.message}`);
    };
    await merge(entrada);

    if (!firmado) {
        await anadirAlHistorial(supabase, exp.id, {
            id: `${Date.now()}_oferta_fm`, tipo: 'sistema', fecha: ahora, usuario: QUIEN,
            texto: `Oferta de mantenimiento FM generada marcada «NO ACEPTO» (${SUBCARPETA} / ${driveName}). Sin firma a mano guardada: la firma el cliente en su enlace de firma.`,
        }).catch((e) => console.warn('[oferta FM] historial:', e.message));
        return { ...resumen, escrito: true };
    }

    // La firma recortada del Convenio se GUARDA primero (regla 258: queda su ficha y
    // su PNG en «6. ANEXOS CAE»), y así el reuso se apunta como cualquier otro.
    if (recortada) {
        await firmas.guardar(exp.id, {
            buffer: png, nombre: titular, indice: 0, origen: 'convenio_firmado',
            documento: 'Convenio de Cesión firmado a mano', driveFolderId: raiz, numero: num,
        });
    }

    // El firmado, a su apartado del gestor (slot único: sustituye al anterior). Va
    // DESPUÉS del borrador: `firmadoVigente` solo da por buena una subida posterior.
    const reformaUploadService = require('./reformaUploadService');
    const subidoPor = recortada
        ? 'Firma del titular de su Convenio firmado a mano (autorizado por Fran)'
        : 'Firma guardada del titular (autorizado por Fran)';
    const { subidas, fallidas } = await reformaUploadService.subirFicherosASlot({
        oportunidadUuid: op.id,
        datosCalculo: { reforma_uploads: cargado.op.uploads || {} },
        slotDef: { key: meta.slot, multiple: false },
        archivos: [{ originalname: `${meta.slot}.pdf`, mimetype: 'application/pdf', buffer: firmado }],
        subidoPor,
    });
    if (!subidas.length) throw new Error(fallidas[0]?.error || 'No se pudo subir la oferta firmada');
    await merge({ ...entrada, signed_at: new Date().toISOString(), signed_por: subidoPor, firma_origen: recortada ? 'convenio_manuscrito' : 'firma_guardada', decision_cliente: 'desiste' });
    await firmas.registrarReuso(exp.id, {
        clave: 'propietario', documento: 'Oferta de mantenimiento FM (NO ACEPTO)', usuario: QUIEN,
    });
    return { ...resumen, escrito: true };
}

module.exports = { prepararOfertaMantenimiento };
