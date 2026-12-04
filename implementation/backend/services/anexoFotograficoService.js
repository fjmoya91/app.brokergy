/**
 * anexoFotograficoService.js
 *
 * Generación AUTOMÁTICA (server-side) del Anexo Fotográfico, para que un agente
 * (skill de Cowork / herramienta MCP) o la propia app puedan dejar el documento
 * listo para firma sin abrir el modal.
 *
 * Reutiliza el MISMO diseño que el modal del frontend a través del módulo espejo
 * `anexoFotograficoDoc.js`. Recopila las fotos ya nombradas por slot en Drive
 * ("12. DOCUMENTOS PARA CEE"), construye el HTML, lo renderiza con Puppeteer y lo
 * guarda en "6. ANEXOS CAE", dejando el enlace en
 * `expedientes.documentacion.anexo_fotografico_drive_link`.
 */
const fs = require('fs');
const path = require('path');
const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const reformaUploadService = require('./reformaUploadService');
const docsAlcance = require('./docsAlcance');
const { buildAnexoFullHtml, groupRowsIntoActuaciones } = require('./anexoFotograficoDoc');
const { resolveCcaaInstalacion, COD_A_CCAA } = require('./geoCcaa');

const SUBCARPETA_DOCS = '12. DOCUMENTOS PARA CEE';
const SUBCARPETA_ANEXOS = '6. ANEXOS CAE';

// Logo del pie/portada. El contenedor del backend NO tiene el public/ del
// frontend, así que servimos una copia propia (implementation/backend/assets).
let _logoDataUri = null;
function getLogoDataUri() {
    if (_logoDataUri !== null) return _logoDataUri;
    try {
        const buf = fs.readFileSync(path.join(__dirname, '..', 'assets', 'logo_brokergy_doc.png'));
        _logoDataUri = `data:image/png;base64,${buf.toString('base64')}`;
    } catch (e) {
        console.warn('[AnexoFoto] No se pudo leer el logo:', e.message);
        _logoDataUri = '';
    }
    return _logoDataUri;
}

const extToMime = (filename) => {
    const ext = (String(filename).split('.').pop() || '').toLowerCase();
    const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif', gif: 'image/gif', bmp: 'image/bmp' };
    return map[ext] || 'image/jpeg';
};

/**
 * Conceptos fotografiables del expediente: todas las actuaciones (DESPUÉS) + el
 * estado inicial de cada una (ANTES), excluyendo las fotos de CONTEXTO (fachada
 * de la calle, patios), que no son actuación. Sin vídeos/docs/otros.
 *
 * FUENTE ÚNICA de `collectPhotoGroups` (el generador) y `getAnexoStatus` (lo que
 * la skill/MCP consulta para saber qué falta). Antes cada uno lo derivaba por su
 * cuenta y el parche legacy de FOTO_UNIDAD_INTERIOR solo estaba en el primero:
 * el estado no listaba un slot que el generador SÍ recogía.
 */
function anexoConcepts(datosCalculo = {}, opts = {}) {
    const ANTES_CONTEXTO = new Set(['FOTO_FACHADA_PRINCIPAL', 'FOTO_PATIOS_INTERIORES', 'FOTO_PATIO_LUCES']);
    const concepts = reformaUploadService.buildDocChecklist(datosCalculo || {}, opts)
        .filter(s => !/^(VIDEO_|DOC_|OTROS_)/.test(s.key) && (s.fase === 'DESPUES' || !ANTES_CONTEXTO.has(s.key)))
        .map(s => ({ key: s.key, label: s.label, fase: s.fase, multiple: !!s.multiple, fullRes: !!s.fullRes }));
    // (Antes había aquí un parche que inyectaba FOTO_UNIDAD_INTERIOR porque el
    //  checklist no lo emitía. Ya lo emite buildDocChecklist, así que el slot es
    //  también un destino de subida válido y no hace falta el parche.)
    return concepts;
}

/**
 * Recopila las fotos del Anexo Fotográfico desde Drive, agrupadas por concepto
 * (mismo criterio que GET /api/public/anexo-photos). Un concepto sin foto no
 * aparece. Orden ANTES→DESPUÉS.
 *
 * @returns {Promise<{ groups: Array<{key,label,fase,photos:[{name,data}]}> }>}
 */
async function collectPhotoGroups(datosCalculo = {}) {
    const dc = datosCalculo || {};
    const driveFolderId = dc.drive_folder_id || dc.inputs?.drive_folder_id;
    if (!driveFolderId) return { groups: [] };
    const subfolderId = await driveService.findSubfolderByName(driveFolderId, SUBCARPETA_DOCS);
    if (!subfolderId) return { groups: [] };

    const driveFiles = await driveService.listFiles(subfolderId);
    const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i;
    const isImg = (f) => (f.mimeType || '').startsWith('image/') || IMG_EXT.test(f.name || '');

    // Con la carpeta ya listada: un apartado que se deja de pedir (la unidad interior
    // de una MONOBLOC, regla 268) sigue entrando si tiene fotos en Drive.
    const concepts = anexoConcepts(dc, {
        enDrive: (key) => driveFiles.some(f => isImg(f) && reformaUploadService.fileBelongsToSlot(f.name, key)),
    });

    const toB64 = async (file) => {
        const buffer = await driveService.getFileContent(file.id);
        if (!buffer) return null;
        let mt = file.mimeType;
        if (!mt || !mt.startsWith('image/')) mt = extToMime(file.name);
        return { name: file.name, data: `data:${mt};base64,${buffer.toString('base64')}` };
    };

    const groups = [];
    for (const c of concepts) {
        const matches = driveFiles
            .filter(f => isImg(f) && reformaUploadService.fileBelongsToSlot(f.name, c.key))
            .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es', { numeric: true }));
        if (!matches.length) continue;
        const photos = [];
        for (const f of matches) {
            // eslint-disable-next-line no-await-in-loop
            const p = await toB64(f);
            if (p) photos.push(p);
        }
        if (photos.length) groups.push({ key: c.key, label: c.label, fase: c.fase, photos });
    }

    // VENTANAS: cada foto con su ventana y en orden de ventana, rotulada igual en
    // el antes y en el después ("Ventana 2 · Cocina"). Así el anexo las enseña
    // emparejadas en vez de en dos montones. El nombre vigente sale de los DOS
    // apartados, para que una ventana no se llame distinto en cada bloque.
    const vo = await reformaUploadService.ventanasObra();
    const uploads = dc.reforma_uploads || {};
    const nombres = vo.nombresDeVentanas(uploads.FOTO_VENTANAS_ANTES || [], uploads.FOTO_VENTANAS_DESPUES || []);
    for (const g of groups) {
        if (!vo.esPorVentana(g.key)) continue;
        const porNombre = new Map((uploads[g.key] || []).map(it => [it.name, it]));
        const anotadas = g.photos.map(ph => ({
            ...ph,
            ventana: porNombre.get(ph.name)?.ventana || null,
            ventana_nombre: porNombre.get(ph.name)?.ventana_nombre || null,
        }));
        if (anotadas.some(ph => ph.ventana)) g.photos = vo.ordenarPorVentana(anotadas, nombres);
    }
    return { groups };
}

/**
 * Ordena las fotos de un concepto según el orden manual guardado
 * (`documentacion.anexo_orden[SLOT] = [nombre de fichero, …]`). Lo que no esté
 * en la lista (fotos subidas después de ordenar) va al final, en su orden natural.
 */
function applyOrden(photos, ordenSlot) {
    if (!Array.isArray(ordenSlot) || !ordenSlot.length) return photos;
    const pos = new Map(ordenSlot.map((name, i) => [name, i]));
    return [...photos].sort((a, b) => {
        const pa = pos.has(a.name) ? pos.get(a.name) : Number.MAX_SAFE_INTEGER;
        const pb = pos.has(b.name) ? pos.get(b.name) : Number.MAX_SAFE_INTEGER;
        return pa - pb;
    });
}

/**
 * Aplana los grupos en las filas que consume buildAnexoFullHtml.
 * Etiqueta cada foto con su slotKey/fase y numera los duplicados: "Label (2)".
 * El ORDEN de las filas es el orden en el documento.
 */
function buildRowsFromGroups(groups, orden = {}) {
    const rows = [];
    for (const g of groups) {
        applyOrden(g.photos || [], orden?.[g.key]).forEach((ph, i) => {
            rows.push({
                id: `drive_${ph.name}`,
                // Una foto de ventana se rotula con SU ventana (ver collectPhotoGroups).
                label: ph.rotulo || (i === 0 ? g.label : `${g.label} (${i + 1})`),
                groupLabel: g.label, // etiqueta del CONCEPTO (la usa el bloque de comentario)
                slotKey: g.key,
                fase: g.fase,
                file: { name: ph.name, data: ph.data },
            });
        });
    }
    return rows;
}

// Nombre de provincia por su código INE (subconjunto para el pie/portada). Si no
// está, no pasa nada: la portada usa CCAA + dirección completa.
const PROV_NOMBRE = {
    '02': 'Albacete', '03': 'Alicante', '04': 'Almería', '05': 'Ávila', '06': 'Badajoz',
    '07': 'Baleares', '08': 'Barcelona', '09': 'Burgos', '10': 'Cáceres', '11': 'Cádiz',
    '12': 'Castellón', '13': 'Ciudad Real', '14': 'Córdoba', '15': 'A Coruña', '16': 'Cuenca',
    '17': 'Girona', '18': 'Granada', '19': 'Guadalajara', '20': 'Guipúzcoa', '21': 'Huelva',
    '22': 'Huesca', '23': 'Jaén', '24': 'León', '25': 'Lleida', '26': 'La Rioja', '27': 'Lugo',
    '28': 'Madrid', '29': 'Málaga', '30': 'Murcia', '31': 'Navarra', '32': 'Ourense',
    '33': 'Asturias', '34': 'Palencia', '35': 'Las Palmas', '36': 'Pontevedra', '37': 'Salamanca',
    '38': 'S.C. de Tenerife', '39': 'Cantabria', '40': 'Segovia', '41': 'Sevilla', '42': 'Soria',
    '43': 'Tarragona', '44': 'Teruel', '45': 'Toledo', '46': 'Valencia', '47': 'Valladolid',
    '48': 'Vizcaya', '49': 'Zamora', '50': 'Zaragoza', '01': 'Álava', '51': 'Ceuta', '52': 'Melilla',
};

/**
 * Datos de la portada/pies. Prioriza la dirección de la INSTALACIÓN, nunca la
 * del cliente (regla de oro de documentos).
 */
function buildDocMeta(exp, cliente, op) {
    const inst = exp.instalacion || {};
    const dc = op?.datos_calculo || {};
    const opIn = { ...dc, ...(dc.inputs || {}) };
    const isNum = (v) => /^\d+$/.test(String(v ?? '').trim());

    // Dirección de instalación. Espejo de `buildInstalacionAddress` y de
    // logic/direccionInstalacion.js (frontend): con «misma dirección = Sí» MANDA la
    // ficha del cliente, en vivo; con «No», la propia de la instalación.
    const md = String(inst.misma_direccion ?? '').trim().toUpperCase();
    const usaCli = !(inst.misma_direccion === false || md === 'NO' || md === 'FALSE');
    const cliAddr = usaCli ? (cliente || {}) : {};
    const sigue = usaCli && String(cliAddr.direccion || '').trim() ? cliAddr : null;
    const calle = sigue?.direccion || inst.direccion || opIn.direccion || opIn.address || '';
    const num = sigue ? '' : (inst.num || '');
    const cp = sigue?.codigo_postal || inst.codigo_postal || opIn.cp || opIn.codigo_postal || cliAddr.codigo_postal || '';
    const municipio = sigue?.municipio || inst.municipio || opIn.municipio || cliAddr.municipio || '';

    const provCode = (inst.provincia_cod || opIn.provincia_cod
        || (isNum(inst.provincia) ? inst.provincia : '')
        || (isNum(opIn.provincia) ? opIn.provincia : '')
        || (cp ? String(cp).substring(0, 2) : '')) || '';
    const provCodePad = provCode ? String(provCode).padStart(2, '0') : '';
    const provincia = [sigue?.provincia, inst.provincia, opIn.provincia_nombre, dc.provincia, cliAddr.provincia]
        .find(v => v && !isNum(v)) || PROV_NOMBRE[provCodePad] || '';

    const calleFull = [calle, num].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const full = /\b\d{5}\b/.test(calleFull)
        ? calleFull
        : [calleFull, cp, municipio, provincia ? `(${provincia})` : ''].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

    const ccaa = inst.ccaa || dc.ccaa || opIn.ccaa
        || resolveCcaaInstalacion(exp, cliente, op)
        || (provCodePad ? COD_A_CCAA[provCodePad] : '') || '';

    const refCatastral = inst.ref_catastral || op?.ref_catastral || opIn.rc || opIn.ref_catastral || '';
    const utmX = inst.coord_x || opIn.coordX || opIn.coord_x || '';
    const utmY = inst.coord_y || opIn.coordY || opIn.coord_y || '';

    return {
        ca: ccaa,
        direccion: full,
        refCatastral,
        utmX,
        utmY,
        municipioLine: [municipio, provincia ? `(${provincia})` : ''].filter(Boolean).join(' '),
        numexpte: exp.numero_expediente || '',
        logoSrc: getLogoDataUri(),
        clienteNombre: [cliente?.nombre_razon_social, cliente?.apellidos].filter(Boolean).join(' '),
        clienteDni: cliente?.dni || cliente?.nif || '',
        hibridacion: !!inst.hibridacion || /RES093|TER173/i.test(exp.numero_expediente || ''),
    };
}

// ───────────────────────────────────────────────────────────────────────────
// REDUCCIÓN DE LAS FOTOS PARA EL PDF
// ---------------------------------------------------------------------------
// Chrome embebe los JPEG en el PDF casi a resolución original, así que un anexo
// de 67 fotos de móvil daba un PDF de 88 MB: imposible de enviar por email (el
// límite habitual son 25 MB) y absurdo de descargar o de mandar al verificador.
//
// En el documento cada foto se imprime en una celda de 60-85 mm, o sea unos
// 500-700 px a 200 ppp. Con 1400 px va sobrada, y con eso el mismo anexo baja a
// una fracción sin diferencia visible. Las PLACAS van a 2200 px porque de ellas
// se lee el nº de serie ampliando el PDF (y son 2-4 fotos, apenas pesan).
//
// Se hace con la propia instancia de Chrome que ya se lanza para el PDF: nada de
// dependencias nativas nuevas (sharp) en la imagen Docker.
const PDF_MAX_LADO = 1400;
const PDF_MAX_LADO_PLACA = 2200;
const PDF_CALIDAD = 0.82;

async function reducirFotosParaPdf(browser, rows) {
    const { FULL_RES_SLOTS } = reformaUploadService;
    const page = await browser.newPage();
    let ahorrado = 0;
    try {
        await page.setContent('<!doctype html><html><body></body></html>');
        for (const r of rows) {
            const original = r.file?.data;
            if (typeof original !== 'string' || !original.startsWith('data:image/')) continue;
            const esPlaca = FULL_RES_SLOTS?.has?.(r.slotKey);
            const max = esPlaca ? PDF_MAX_LADO_PLACA : PDF_MAX_LADO;
            try {
                // eslint-disable-next-line no-await-in-loop
                const reducida = await page.evaluate(async (dataUrl, maxLado, calidad) => {
                    const img = new Image();
                    img.src = dataUrl;
                    try { await img.decode(); } catch { return null; }
                    const lado = Math.max(img.naturalWidth, img.naturalHeight);
                    if (!lado || lado <= maxLado) return null;      // ya es pequeña
                    const k = maxLado / lado;
                    const c = document.createElement('canvas');
                    c.width = Math.round(img.naturalWidth * k);
                    c.height = Math.round(img.naturalHeight * k);
                    const ctx = c.getContext('2d');
                    if (!ctx) return null;
                    ctx.drawImage(img, 0, 0, c.width, c.height);
                    return c.toDataURL('image/jpeg', calidad);
                }, original, max, PDF_CALIDAD);

                if (reducida && reducida.length < original.length) {
                    ahorrado += original.length - reducida.length;
                    r.file = { ...r.file, data: reducida };
                }
            } catch (e) {
                // Una foto que no se pueda reducir se embebe tal cual: el documento
                // pesará más, pero nunca se queda sin generar por esto.
                console.warn('[Anexo] no se pudo reducir', r.file?.name, e.message);
            }
        }
    } finally {
        try { await page.close(); } catch (_) {}
    }
    if (ahorrado > 0) {
        console.log(`[Anexo] fotos reducidas para el PDF: ${(ahorrado / 1024 / 1024).toFixed(1)} MB menos`);
    }
}

/**
 * Auto-reparación del alcance antes de leer las fotos: si la pestaña Envolvente
 * del expediente declara actuaciones (ventanas / cubierta / fachada) que el
 * checklist todavía no ofrece, las habilita y devuelve el `datos_calculo` ya
 * actualizado. Sin esto, un RES080 migrado (sin `inputs.reforma*`) no tiene slot
 * de ventanas y sus fotos —aunque estén bien nombradas en Drive— son invisibles
 * para el generador y para la tool MCP.
 *
 * Nunca hace fallar la generación: ante cualquier error sigue con lo que había.
 */
async function syncEnvolventeAndReload(exp, op) {
    let dc = op?.datos_calculo || {};
    const envolvente = exp?.documentacion?.envolvente;
    if (op?.id && envolvente) {
        try {
            const nuevos = await reformaUploadService.syncEnvolventeConcepts(op.id, envolvente, dc);
            if (nuevos.length) {
                const { data } = await supabase.from('oportunidades').select('datos_calculo').eq('id', op.id).maybeSingle();
                dc = data?.datos_calculo || dc;
            }
        } catch (e) {
            console.warn('[Anexo] sync envolvente:', e.message);
        }
    }
    // Y el ALCANCE DEL EXPEDIENTE encima, que es lo que decide qué apartados pide
    // este expediente en concreto.
    //
    // Sin esto, la skill y el MCP veían una lista de slots DISTINTA de la que ve
    // el modal de la app: aquélla salía de `buildDocChecklist(datos_calculo)` a
    // pelo, que cae a los `inputs` y al funnel de la OPORTUNIDAD, y en un RES080
    // la envolvente vive en el EXPEDIENTE. Medido en 26RES080_44 (RES080 de
    // ventanas): el anexo generado por la skill se dejaba fuera
    // FOTO_VENTANAS_ANTES y FOTO_VENTANAS_DESPUES, o sea las 20 fotos de la
    // actuación principal, que sí estaban en Drive con su nombre canónico. Y en
    // 26RES080_54, la cubierta y la fachada.
    //
    // Es la regla del checklist llevada hasta aquí: las superficies que deciden
    // qué documenta un expediente comparten alcance. `public.js` (el modal) ya lo
    // hacía; estas dos, no.
    try {
        if (op?.id) return docsAlcance.conAlcance(dc, await docsAlcance.resolver({ ...op, datos_calculo: dc }));
    } catch (e) {
        console.warn('[Anexo] resolver alcance:', e.message);
    }
    return dc;
}

/**
 * Genera el Anexo Fotográfico de un expediente y lo guarda en Drive
 * ("6. ANEXOS CAE"), dejando el enlace en documentacion.anexo_fotografico_drive_link.
 *
 * También es el camino que usa el MODAL (descargar / firmar / guardar en Drive).
 * Antes el navegador construía el HTML con TODAS las fotos en base64 y lo subía al
 * backend: con 67 fotos son 64 MB de payload y Express (límite 50 MB) devolvía 413,
 * así que no se podía ni descargar, ni firmar, ni archivar. Las fotos ya están en
 * Drive y el servidor las tiene a mano: no hace falta que bajen al navegador y
 * vuelvan a subir. Ahora el navegador solo manda sus AJUSTES (unos pocos KB).
 *
 * @param {string} expedienteId  UUID del expediente (columna id).
 * @param {object} opts
 *   - devolverPdf   {boolean} incluir el PDF en base64 en la respuesta (descargar/firmar)
 *   - guardarEnDrive{boolean} subirlo a "6. ANEXOS CAE" y enlazarlo (por defecto sí)
 *   - photoSizes    {object}  { [rowId]: 30..100 } tamaño por foto (slider del modal),
 *                             encima de los guardados en `documentacion.anexo_tamanos`
 *   - recortes      {object}  { [nombreFichero]: dataUrl } fotos recortadas a mano
 * @returns {Promise<{ ok, link?, pdf?, numPhotos, numActuaciones, groups, message? }>}
 */
async function generateAndSaveAnexo(expedienteId, opts = {}) {
    const {
        devolverPdf = false,
        guardarEnDrive = true,
        photoSizes = {},
        recortes = {},
    } = opts;
    // 1. Cargar expediente + oportunidad + cliente.
    const { data: exp, error } = await supabase
        .from('expedientes')
        .select('id, numero_expediente, instalacion, documentacion, cliente_id, oportunidad_id')
        .eq('id', expedienteId)
        .maybeSingle();
    if (error || !exp) return { ok: false, message: 'Expediente no encontrado' };

    const [{ data: op }, { data: cliente }] = await Promise.all([
        exp.oportunidad_id
            ? supabase.from('oportunidades').select('id, ref_catastral, datos_calculo').eq('id', exp.oportunidad_id).maybeSingle()
            : Promise.resolve({ data: null }),
        exp.cliente_id
            ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle()
            : Promise.resolve({ data: null }),
    ]);

    const dc = await syncEnvolventeAndReload(exp, op);
    const driveFolderId = dc.drive_folder_id || dc.inputs?.drive_folder_id;
    if (!driveFolderId) return { ok: false, message: 'El expediente no tiene carpeta Drive configurada' };

    // 2. Recopilar fotos de Drive, quitando las que se hayan excluido del anexo.
    // `anexo_excluidas` son nombres de fichero: la foto sigue en Drive (es
    // documentación del expediente), simplemente no entra en ESTE documento.
    const excluidas = new Set(exp.documentacion?.anexo_excluidas || []);
    const { groups } = await collectPhotoGroups(dc);
    const rows = buildRowsFromGroups(groups, exp.documentacion?.anexo_orden || {})
        .filter(r => !excluidas.has(r.file?.name));
    if (!rows.length) {
        return { ok: false, message: 'No hay fotos nombradas por slot en "12. DOCUMENTOS PARA CEE". Sube/renombra las fotos antes de generar el anexo.' };
    }

    // 2b. Recortes hechos a mano en el modal: sustituyen la imagen de esa fila.
    // Solo viajan los ficheros recortados (no todos), así el payload sigue siendo
    // pequeño. El recorte no se persiste: vale para ESTA generación.
    if (recortes && typeof recortes === 'object') {
        for (const r of rows) {
            const dataUrl = recortes[r.file?.name];
            if (typeof dataUrl === 'string' && dataUrl.startsWith('data:image/')) {
                r.file = { ...r.file, data: dataUrl };
            }
        }
    }

    // 3. Renderizar PDF con Puppeteer (mismo pipeline que /api/pdf/*). Las fotos se
    // reducen ANTES de montar el HTML: con muchas fotos, embeberlas a resolución de
    // móvil daba un PDF imposible de enviar (88 MB con 67 fotos).
    const meta = buildDocMeta(exp, cliente, op);
    const { getBrowser } = require('./pdfService');
    let browser = null, page = null, pdfBuffer;
    try {
        browser = await getBrowser();
        await reducirFotosParaPdf(browser, rows);

        // Los tamaños GUARDADOS (`anexo_tamanos`, por nombre de fichero) son la
        // base: así el anexo que se genera sin modal (MCP, skill) sale igual que
        // el del modal. Lo que mande el modal en esta petición manda encima.
        const tamanosGuardados = Object.fromEntries(
            Object.entries(exp.documentacion?.anexo_tamanos || {}).map(([nombre, pct]) => [`drive_${nombre}`, pct])
        );
        const html = buildAnexoFullHtml(rows, meta, {
            comentarios: exp.documentacion?.anexo_comentarios || {},
            photoSizes: { ...tamanosGuardados, ...(photoSizes || {}) },
        });

        page = await browser.newPage();
        await page.setViewport({ width: 794, height: 1123, deviceScaleFactor: 2 });
        await page.setContent(html, { waitUntil: 'domcontentloaded', timeout: 60000 });
        await new Promise(r => setTimeout(r, 1000));
        try { await page.evaluate(() => document.fonts.ready); } catch (_) {}
        pdfBuffer = await page.pdf({
            format: 'A4', printBackground: true,
            margin: { top: 0, right: 0, bottom: 0, left: 0 },
        });
    } finally {
        if (page) { try { await page.close(); } catch (_) {} }
        if (browser) { try { await browser.close(); } catch (_) {} }
    }

    // 5. Guardar en Drive "6. ANEXOS CAE" (sustituye la versión previa).
    // Al descargar o preparar la firma NO se archiva: el usuario solo quiere el PDF
    // en la mano, y guardarlo pisaría el que ya hay enlazado en el expediente.
    let link = null;
    if (guardarEnDrive) {
        const numexpte = exp.numero_expediente || 'DRAFT';
        const fileName = `${numexpte} - Anexo Fotografico`.replace(/[\\/<>:"|?*]/g, '_') + '.pdf';
        const targetFolderId = await driveService.getOrCreateSubfolder(driveFolderId, SUBCARPETA_ANEXOS);
        try {
            const existing = await driveService.findFileByName(targetFolderId, fileName);
            if (existing) await driveService.deleteFile(existing);
        } catch (_) {}
        const saved = await driveService.saveFileToFolder(targetFolderId, fileName, 'application/pdf', pdfBuffer);
        if (!saved?.link) return { ok: false, message: 'No se pudo guardar el anexo en Drive' };
        try { if (saved.id) await driveService.setFolderPublic(saved.id, 'reader'); } catch (_) {}
        link = saved.link;

        // 6. Enlazar en el expediente (documentacion.anexo_fotografico_drive_link).
        const docUpdate = { ...(exp.documentacion || {}), anexo_fotografico_drive_link: link };
        await supabase.from('expedientes')
            .update({ documentacion: docUpdate, updated_at: new Date().toISOString() })
            .eq('id', expedienteId);
    }

    return {
        ok: true,
        link,
        // `page.pdf()` devuelve un Uint8Array (Puppeteer 24), NO un Buffer de Node:
        // llamar a .toString('base64') sobre él ignora el argumento y devuelve los
        // bytes separados por comas ("37,80,68,70,…"), que el navegador no puede
        // decodificar. De ahí el "Failed to execute 'atob'". Igual que en routes/pdf.js.
        ...(devolverPdf ? { pdfBuffer: Buffer.from(pdfBuffer) } : {}),
        numPhotos: rows.length,
        numActuaciones: groupRowsIntoActuaciones(rows).length,
        groups: groups.map(g => ({ key: g.key, label: g.label, fase: g.fase, count: g.photos.length })),
    };
}

// Actuación a la que pertenece un slot (para orientar a la skill/agente).
const { ANEXO_ACTUACIONES } = require('./anexoFotograficoDoc');
function actuacionForSlot(slotKey) {
    for (const a of ANEXO_ACTUACIONES) {
        if (a.antes.includes(slotKey) || a.despues.includes(slotKey)) return a.id;
    }
    return 'otros';
}

/**
 * Estado LIGERO del anexo (no descarga imágenes): qué slots de foto espera este
 * expediente (según sus actuaciones) y cuáles ya tienen fotos en Drive
 * ("12. DOCUMENTOS PARA CEE"). Pensado para que la skill sepa con qué nombre de
 * slot renombrar cada foto y qué falta.
 *
 * @returns {Promise<{ drive_folder_id, slots, presentes, faltan, anexo_link_actual? }>}
 */
async function getAnexoStatus(datosCalculo = {}) {
    const dc = datosCalculo || {};
    const driveFolderId = dc.drive_folder_id || dc.inputs?.drive_folder_id || null;

    // Slots de foto esperados (excluye vídeos/docs/otros y las fotos de contexto).
    const slots = anexoConcepts(dc).map(s => ({ ...s, actuacion: actuacionForSlot(s.key) }));

    let presentes = [];
    if (driveFolderId) {
        const subfolderId = await driveService.findSubfolderByName(driveFolderId, SUBCARPETA_DOCS);
        if (subfolderId) {
            const files = await driveService.listFiles(subfolderId);
            const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i;
            const imgs = (files || []).filter(f => (f.mimeType || '').startsWith('image/') || IMG_EXT.test(f.name || ''));
            presentes = slots
                .map(s => {
                    const suyos = imgs.filter(f => reformaUploadService.fileBelongsToSlot(f.name, s.key));
                    // `nombres` + `siguiente_indice` para que quien copie ficheros a
                    // mano (la skill, vía Drive MCP) no reutilice un índice ocupado:
                    // Drive ADMITE dos ficheros con el mismo nombre en una carpeta, y
                    // el duplicado saldría dos veces en el anexo. `count` no sirve para
                    // esto: los índices de Drive pueden tener huecos (_1, _2, _5).
                    let maxIdx = 0;
                    const re = new RegExp(`^${s.key}_(\\d+)\\.`, 'i');
                    for (const f of suyos) {
                        const m = re.exec(f.name || '');
                        if (m) maxIdx = Math.max(maxIdx, parseInt(m[1], 10));
                    }
                    return {
                        key: s.key,
                        label: s.label,
                        fase: s.fase,
                        count: suyos.length,
                        nombres: suyos.map(f => f.name),
                        siguiente_indice: Math.max(maxIdx, suyos.length) + 1,
                    };
                })
                .filter(s => s.count > 0);
        }
    }
    const presentesKeys = new Set(presentes.map(p => p.key));
    const faltan = slots.filter(s => !presentesKeys.has(s.key)).map(s => s.key);

    return { drive_folder_id: driveFolderId, slots, presentes, faltan };
}

module.exports = {
    anexoConcepts,
    collectPhotoGroups,
    buildRowsFromGroups,
    buildDocMeta,
    generateAndSaveAnexo,
    getAnexoStatus,
    syncEnvolventeAndReload,
    actuacionForSlot,
    SUBCARPETA_DOCS,
    SUBCARPETA_ANEXOS,
};
