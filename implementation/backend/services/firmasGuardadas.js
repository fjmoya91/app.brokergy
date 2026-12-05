/**
 * La FIRMA a mano (el trazo PNG) que se guarda para poder REUTILIZARLA (regla 258,
 * 02/12/2026). Fran: «la firma png también quiero que se guarde por si la podemos
 * reusar luego para otros documentos cuando nos hagan un requerimiento».
 *
 *   guardar(id, {...})          → el PNG a «6. ANEXOS CAE» y su ficha en `firmas_guardadas`
 *   listar(id)                  → las firmas guardadas del expediente (sin enlaces: eso lo decide la ruta)
 *   leerPng(id, clave)          → los bytes del PNG, desde Drive
 *   estamparEnPdf(pdf, png, caja)→ la firma dentro de un recuadro de un PDF (pdf-lib)
 *   registrarReuso(id, {...})   → la entrada del historial «firma reutilizada de … en …»
 *
 * Qué NO hace: reutilizarla sola. Se estampa solo con un gesto explícito del equipo
 * (botón «Firmas guardadas» → confirmar), y cada uso queda en el historial.
 * ÚNICA excepción: la oferta de mantenimiento FM marcada «NO ACEPTO»
 * (`fmOfertaMantenimiento.js`, Fran 05/12/2026: «Quien tenga firma manuscrita, con la
 * firma (nos han autorizado)»), que además la RECORTA del Convenio firmado a mano si no
 * hay PNG guardado (`recortarFirmaDePdf`). También queda en el historial.
 *
 * En la BD solo va la ficha (enlace, id de Drive, quién, cuándo, en qué documento):
 * nunca la imagen (regla 21). `documentacion.firmas_guardadas` es un OBJETO por
 * firmante (`propietario`, `cedente_1`…), así que `merge_expediente_doc_json`
 * (mezcla de un nivel) sustituye la de ese firmante sin tocar las demás. Está en
 * `CLAVES_PROTEGIDAS` y en la BLACKLIST de `normalizeData`.
 */

const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const { anadirAlHistorial } = require('../utils/historialExpediente');

const MAX_BYTES = 1024 * 1024; // un trazo recortado pesa decenas de KB
const CARPETA = '6. ANEXOS CAE';

const esPng = (buf) => Buffer.isBuffer(buf) && buf.length > 8
    && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47;

/** «José Pérez» → «JOSE PEREZ» (para el nombre del fichero). */
const nombreFichero = (s) => String(s || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase().slice(0, 60);

/** La clave del firmante: el titular es `propietario`; los demás cedentes, `cedente_{i}`. */
const claveDe = (indice) => (!indice ? 'propietario' : `cedente_${Number(indice)}`);
const CLAVE_RE = /^(propietario|cedente_[1-9])$/;

function err(msg, status) { const e = new Error(msg); e.status = status; return e; }

async function datosExpediente(expedienteId) {
    const { data, error } = await supabase.from('expedientes')
        .select('id, numero_expediente, oportunidad_id')
        .eq('id', expedienteId).maybeSingle();
    if (error) throw err('No se pudo leer el expediente', 503);
    if (!data) throw err('Expediente no encontrado', 404);
    return data;
}

/**
 * Guarda el PNG del trazo. Un fallo aquí NUNCA debe tumbar la firma que lo trajo:
 * quien llama lo hace en `setImmediate` y con `.catch`.
 *
 * @param {string} expedienteId
 * @param {object} o
 * @param {Buffer} o.buffer      el PNG (fondo transparente, recortado)
 * @param {string} [o.nombre]    nombre del firmante, tal cual
 * @param {number} [o.indice=0]  0 = titular; 1.. = los demás cedentes
 * @param {string} o.origen      'anexos' | 'registro_ccaa'
 * @param {string} o.documento   en qué documento se firmó («Convenio de Cesión», «Acta de visita IVACE»…)
 * @param {string} [o.driveFolderId] carpeta raíz del expediente, si quien llama ya la tiene
 * @param {string} [o.numero]    nº de expediente, si quien llama ya lo tiene
 */
async function guardar(expedienteId, o = {}) {
    const { buffer, nombre = '', indice = 0, origen, documento } = o;
    if (!esPng(buffer)) throw err('La firma no es un PNG', 400);
    if (buffer.length > MAX_BYTES) throw err('La firma pesa demasiado', 413);

    let numero = o.numero;
    let raiz = o.driveFolderId;
    if (!numero || !raiz) {
        const exp = await datosExpediente(expedienteId);
        numero = numero || exp.numero_expediente;
        if (!raiz) {
            const ceeUploadService = require('./ceeUploadService');
            raiz = await ceeUploadService.resolveDriveFolderId(exp);
        }
    }
    if (!raiz) throw err('El expediente no tiene carpeta de Drive', 409);

    const clave = claveDe(indice);
    const quien = !indice ? 'PROPIETARIO' : (nombreFichero(nombre) || `CEDENTE ${indice + 1}`);
    const fichero = `${numero} - FIRMA ${quien}.png`;

    const carpeta = await driveService.getOrCreateSubfolder(raiz, CARPETA);
    try {
        const prev = await driveService.findFileByName(carpeta, fichero);
        if (prev) await driveService.archiveExistingToOld(carpeta, prev, fichero);
    } catch (e) { console.warn('[firmas-guardadas] no se pudo archivar la anterior:', e.message); }
    // NO se hace pública: es la firma de una persona.
    const r = await driveService.saveFileToFolder(carpeta, fichero, 'image/png', buffer);
    if (!r?.id) throw err('No se pudo guardar la firma en Drive', 502);

    const ficha = {
        firmante: String(nombre || '').trim() || (indice ? `Cedente ${indice + 1}` : 'Propietario'),
        rol: !indice ? 'propietario' : 'cedente',
        fecha: new Date().toISOString(),
        origen: origen || null,
        documento: documento || null,
        fichero,
        drive_id: r.id,
        link: r.link || null,
    };
    const { error } = await supabase.rpc('merge_expediente_doc_json', {
        p_expediente_id: expedienteId, p_field: 'firmas_guardadas', p_value: { [clave]: ficha },
    });
    if (error) throw err(`No se pudo anotar la firma: ${error.message}`, 500);

    await anadirAlHistorial(supabase, expedienteId, {
        fecha: ficha.fecha, tipo: 'firma_guardada', usuario: 'Sistema',
        accion: `Firma de ${ficha.firmante} guardada (${documento || origen}) en ${CARPETA} / ${fichero}`,
    }).catch(e => console.warn('[firmas-guardadas] historial:', e.message));

    return { clave, ...ficha };
}

/** Las fichas guardadas, como lista. Sin la BD → 503 (regla 38). */
async function listar(expedienteId) {
    const { data, error } = await supabase.from('expedientes')
        .select('id, numero_expediente, firmas:documentacion->firmas_guardadas')
        .eq('id', expedienteId).maybeSingle();
    if (error) throw err('No se pudo leer el expediente', 503);
    if (!data) throw err('Expediente no encontrado', 404);
    const obj = data.firmas && typeof data.firmas === 'object' && !Array.isArray(data.firmas) ? data.firmas : {};
    const firmas = Object.entries(obj)
        .filter(([k, v]) => CLAVE_RE.test(k) && v && v.drive_id)
        .map(([clave, v]) => ({ clave, ...v }))
        .sort((a, b) => (a.clave === 'propietario' ? -1 : b.clave === 'propietario' ? 1 : a.clave.localeCompare(b.clave)));
    return { numero: data.numero_expediente, firmas };
}

async function ficha(expedienteId, clave) {
    if (!CLAVE_RE.test(String(clave || ''))) throw err('Firma no válida', 400);
    const { firmas, numero } = await listar(expedienteId);
    const f = firmas.find(x => x.clave === clave);
    if (!f) throw err('Ese firmante no tiene firma guardada', 404);
    return { ...f, numero };
}

/** Los bytes del PNG (solo el de ESTA ficha: el id sale de la BD, no de la petición). */
async function leerPng(expedienteId, clave) {
    const f = await ficha(expedienteId, clave);
    const buf = await driveService.getFileContent(f.drive_id);
    if (!esPng(buf)) throw err('La firma ya no está en Drive', 404);
    return { buffer: buf, ficha: f };
}

/**
 * Estampa el PNG dentro de una caja de un PDF, centrado y sin deformar (como
 * `firmarYEscanear` y `registroCeeCcaa`). `caja` en PUNTOS PDF: {page (1..n), x, y, width, height}.
 */
async function estamparEnPdf(pdfBuffer, pngBuffer, caja) {
    const { PDFDocument } = require('pdf-lib');
    if (!esPng(pngBuffer)) throw err('La firma no es un PNG', 400);
    const pdf = await PDFDocument.load(pdfBuffer, { ignoreEncryption: true });
    const n = pdf.getPageCount();
    const page = Math.min(Math.max(1, Number(caja?.page) || n), n);
    const [x, y, width, height] = ['x', 'y', 'width', 'height'].map(k => Number(caja?.[k]));
    if (![x, y, width, height].every(Number.isFinite) || width <= 0 || height <= 0) throw err('Recuadro de firma no válido', 400);
    const png = await pdf.embedPng(pngBuffer);
    const k = Math.min(width / png.width, (height * 0.95) / png.height);
    const w = png.width * k, h = png.height * k;
    pdf.getPage(page - 1).drawImage(png, { x: x + (width - w) / 2, y, width: w, height: h });
    return Buffer.from(await pdf.save());
}

// mupdf es ESM puro: desde CommonJS, import() dinámico y una sola vez (como pdfDelExpediente.js).
let _mupdf = null;
const cargarMupdf = () => { if (!_mupdf) _mupdf = import('mupdf'); return _mupdf; };

/**
 * Saca el TRAZO de una firma a mano de un PDF ya firmado (el Convenio escaneado o
 * firmado con el dedo): renderiza la página, recorta la casilla, vuelve transparente
 * el papel (alfa según lo oscuro del píxel, para conservar el suavizado), y se queda
 * con la caja de la tinta. `caja` en PUNTOS PDF: {page (1..n), llx, lly, urx, ury}.
 * Devuelve el PNG, o null si en la casilla no hay tinta suficiente para ser una firma.
 * Lo usa la oferta de mantenimiento FM (autorización de Fran, 05/12/2026): siempre se
 * mira el resultado antes de escribirlo.
 */
async function recortarFirmaDePdf(pdfBuffer, caja, { escala = 4, umbral = 215, tintaMin = 300 } = {}) {
    const mupdf = await cargarMupdf();
    const { PNG } = require('pngjs');
    const doc = mupdf.Document.openDocument(pdfBuffer, 'application/pdf');
    const n = doc.countPages();
    const page = doc.loadPage(Math.min(Math.max(1, Number(caja?.page) || 1), n) - 1);
    const [bx0, by0, , by1] = page.getBounds();
    const altoPt = by1 - by0;
    const pix = page.toPixmap(mupdf.Matrix.scale(escala, escala), mupdf.ColorSpace.DeviceRGB, false, true);
    const W = pix.getWidth(), H = pix.getHeight(), stride = pix.getStride(), nc = pix.getNumberOfComponents();
    const px = pix.getPixels();
    const lim = (v, max) => Math.min(Math.max(0, Math.round(v)), max);
    const x0 = lim((caja.llx - bx0) * escala, W), x1 = lim((caja.urx - bx0) * escala, W);
    const y0 = lim((altoPt - caja.ury) * escala, H), y1 = lim((altoPt - caja.lly) * escala, H);
    const w = x1 - x0, h = y1 - y0;
    if (w < 10 || h < 10) return null;

    const rgba = Buffer.alloc(w * h * 4);
    const filas = new Array(h).fill(0), cols = new Array(w).fill(0);
    let tinta = 0;
    for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
            const o = (y0 + y) * stride + (x0 + x) * nc;
            const r = px[o], g = px[o + 1], b = px[o + 2];
            const L = 0.299 * r + 0.587 * g + 0.114 * b;
            const a = L >= umbral ? 0 : Math.min(255, Math.round(((umbral - L) / (umbral - 60)) * 255));
            const d = (y * w + x) * 4;
            rgba[d] = r; rgba[d + 1] = g; rgba[d + 2] = b; rgba[d + 3] = a;
            if (a > 90) { tinta++; filas[y]++; cols[x]++; }
        }
    }
    if (tinta < tintaMin) return null;
    // La caja de la tinta: filas y columnas con al menos 2 píxeles (fuera motas sueltas).
    const primero = (arr) => arr.findIndex(v => v >= 2);
    const ultimo = (arr) => arr.length - 1 - [...arr].reverse().findIndex(v => v >= 2);
    const m = 4 * escala;
    const tx0 = Math.max(0, primero(cols) - m), tx1 = Math.min(w, ultimo(cols) + 1 + m);
    const ty0 = Math.max(0, primero(filas) - m), ty1 = Math.min(h, ultimo(filas) + 1 + m);
    const ow = tx1 - tx0, oh = ty1 - ty0;
    const out = new PNG({ width: ow, height: oh });
    for (let y = 0; y < oh; y++) {
        rgba.copy(out.data, y * ow * 4, ((ty0 + y) * w + tx0) * 4, ((ty0 + y) * w + tx1) * 4);
    }
    const buf = PNG.sync.write(out);
    return buf.length <= MAX_BYTES ? buf : null;
}

/** El uso queda en el historial: «firma reutilizada de {fecha} en {documento}». */
async function registrarReuso(expedienteId, { clave, documento, usuario }) {
    const f = await ficha(expedienteId, clave);
    const doc = String(documento || '').trim().slice(0, 120);
    if (!doc) throw err('Falta en qué documento se va a usar', 400);
    const fecha = new Date(f.fecha).toLocaleDateString('es-ES', { timeZone: 'Europe/Madrid' });
    const accion = `Firma de ${f.firmante} reutilizada (firmada el ${fecha}) en ${doc}`;
    await anadirAlHistorial(supabase, expedienteId, {
        fecha: new Date().toISOString(), tipo: 'firma_reutilizada', usuario: usuario || 'Equipo', accion,
    });
    return { accion, ficha: f };
}

module.exports = { guardar, listar, leerPng, estamparEnPdf, recortarFirmaDePdf, registrarReuso, claveDe, esPng, nombreFichero, CLAVE_RE };
