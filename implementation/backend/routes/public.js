const express = require('express');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const emailService = require('../services/emailService');
const expedienteService = require('../services/expedienteService');
const whatsappService = require('../services/whatsappService');
const driveService = require('../services/driveService');
const reformaUploadService = require('../services/reformaUploadService');
const docsAlcance = require('../services/docsAlcance');
const facturaAutoOcr = require('../services/facturaAutoOcr');
const ceeUploadService = require('../services/ceeUploadService');
const anexoFotograficoService = require('../services/anexoFotograficoService');
const uploadNotifier = require('../services/uploadNotifier');
const { buildCertClienteData } = require('../services/certClienteData');
const cobroService = require('../services/cobroService');
const { marcarSiElPartnerLoPide } = require('../services/avisosAlPartner');
const { normalizeCliente, fundirCopropietarios } = require('../utils/normalization');
// El nombre llega del formulario del cliente: puede traer espacios (que rompen
// la *negrita* de WhatsApp: "*JESÚS *" no se marca) y va en MAYÚSCULAS.
const { nombreSaludo } = require('../services/recordatorios');
// Una versión NUEVA de un documento ya validado lo devuelve a "pendiente de revisar".
const { invalidarValidacionDocs, invalidarValidacionCee, rechazoBorrador, refirmaPendiente, BORRADORES_CLIENTE } = require('../utils/docValidacion');
const { requireAuth, isStaff } = require('../middleware/auth');
const { esFicheroDeLaObra, BdNoDisponible } = require('../utils/ficheroDeLaObra');
const { escribirSubidaEnDocumentacion } = require('../utils/documentacionAtomica');
const {
    imageToPdf, imagesToPdf, dniTwoSidesOnePage, readRepresentanteDni, mergePdfs,
} = require('../utils/dniAnexo');
const axios = require('axios');
const multer = require('multer');

// Qué le falta al INSTALADOR (CIFO por firmar / RITE por registrar). FUENTE
// ÚNICA con el popup de envío de la app: se importa el módulo ESM del frontend,
// igual que hace cifoService con cifoDoc.js.
let _instaladorPendientesPromise = null;
function loadInstaladorPendientes() {
    if (!_instaladorPendientesPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/instaladorPendientes.js')
        ).href;
        _instaladorPendientesPromise = import(url);
    }
    return _instaladorPendientesPromise;
}

// La forma canónica del autoconsumo fotovoltaico. La respuesta del formulario de
// cobro es la MISMA pregunta de la captación, así que se normaliza igual.
let _fotovoltaicaPromise = null;
function loadFotovoltaica() {
    if (!_fotovoltaicaPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/fotovoltaica.js')
        ).href;
        _fotovoltaicaPromise = import(url);
    }
    return _fotovoltaicaPromise;
}

// Lo que el cliente CONFIRMA de su vivienda al aceptar (emisores y placas).
// Fuente única de las preguntas y del contraste con la simulación: el mismo
// módulo que pinta la página pública y el aviso del expediente.
let _confirmacionPromise = null;
function loadConfirmacion() {
    if (!_confirmacionPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/confirmacionCliente.js')
        ).href;
        _confirmacionPromise = import(url);
    }
    return _confirmacionPromise;
}

// QUIÉN CEDE el ahorro (titular + copropietarios que pagan la obra). Fuente
// única con los documentos: si la página de firma decidiera por su cuenta
// quién firma, pediría firmas que el convenio no tiene casilla para recibir.
let _cedentesPromise = null;
function loadCedentes() {
    if (!_cedentesPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/cedentes.js')
        ).href;
        _cedentesPromise = import(url);
    }
    return _cedentesPromise;
}

// ── VÍA DEL FACTOR MULTIPLICADOR: los documentos que GENERA la app para firmar ──
// (utils/viaFm.js · GENERADOS_FM). Los del CLIENTE se firman en /firmar-anexos,
// junto al Anexo A y al Convenio; la declaración de la tipología, el INSTALADOR en
// /instalador/:id. El borrador vive en `documentacion.fm_docs[genera]` y el firmado
// acaba en su apartado del gestor, como si se hubiera subido desde ahí.
// Devuelve { exp, op, docs } — docs vacío si el expediente no va por la vía FM.
async function fmParaFirmar(expedienteId, quien) {
    const viaFm = require('../utils/viaFm');
    const { esNumeroFm } = require('../utils/fichas');
    const { data: exp, error } = await supabase.from('expedientes')
        .select([
            'id', 'numero_expediente', 'oportunidad_id',
            'via_fm:documentacion->via_fm', 'fm_docs:documentacion->fm_docs',
            'lf_e:cee->cee_final->>emisionesLetra', 'lf_c:cee->cee_final->>epnrLetra',
            'li_e:cee->cee_inicial->>emisionesLetra', 'li_c:cee->cee_inicial->>epnrLetra',
            'li_zona:cee->cee_inicial->>zonaClimatica',
        ].join(', '))
        .eq('id', expedienteId).maybeSingle();
    if (error) throw Object.assign(new Error(error.message), { status: 503 });
    if (!exp || !esNumeroFm(exp.numero_expediente)) return { exp, op: null, docs: [] };
    const { data: op } = await supabase.from('oportunidades')
        .select('id, zona:datos_calculo->>zona, inputs:datos_calculo->inputs, uploads:datos_calculo->reforma_uploads')
        .eq('id', exp.oportunidad_id).maybeSingle();
    const inputs = op?.inputs || {};
    const ctx = viaFm.contextoFm({
        numero: exp.numero_expediente, datos: exp.via_fm || {}, inputs,
        zona: op?.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c], letrasInicial: [exp.li_e, exp.li_c],
    });
    const docs = viaFm.generadosParaFirmar(ctx, { quien, fmDocs: exp.fm_docs || {}, uploads: op?.uploads || {} });
    return { exp, op, docs };
}

// Guarda el FIRMADO de un documento FM en su apartado del gestor (slot único: el
// firmado sustituye al anterior) y sella `fm_docs[genera].signed_at`.
// `sellar: false` cuando la ruta reescribe `documentacion` entera después (la de
// /anexos-upload): el sello lo pone ella en su copia, o lo borraría al guardar.
async function guardarFirmadoFm({ exp, op, doc, buffer, subidoPor, sellar = true }) {
    const { subidas, fallidas } = await reformaUploadService.subirFicherosASlot({
        oportunidadUuid: op.id,
        datosCalculo: { reforma_uploads: op.uploads || {} },
        slotDef: { key: doc.slot, multiple: false },
        archivos: [{ originalname: `${doc.slot}.pdf`, mimetype: 'application/pdf', buffer }],
        subidoPor,
    });
    if (!subidas.length) throw new Error(fallidas[0]?.error || 'No se pudo guardar en Drive');
    const entrada = { ...((exp.fm_docs || {})[doc.genera] || {}), signed_at: new Date().toISOString(), signed_por: subidoPor };
    if (sellar) {
        const { error } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: exp.id, p_field: 'fm_docs', p_value: { [doc.genera]: entrada },
        });
        if (error) console.warn('[vía FM] sello del firmado:', error.message);
    }
    return { subida: subidas[0], entrada };
}

// Los campos de fichero de los documentos FM que firma el CLIENTE: `fm_<genera>`.
const CAMPOS_FM_CLIENTE = Object.entries(require('../utils/viaFm').GENERADOS_FM)
    .filter(([, m]) => m.firma === 'cliente').map(([k]) => k);

/**
 * La confirmación del cliente, lista para guardar en la oportunidad, o null si
 * no llegó (un navegador con la versión anterior de la página no la manda, y
 * eso NO puede impedir aceptar). Lleva al lado lo que se SUPUSO al simular:
 * sin eso, dentro de tres meses no se sabe si el dato cambió o ya era así.
 *
 * El BONO SOCIAL solo se guarda si se le podía preguntar (`opts.programa` y
 * `opts.nif`, cuando se pasan): ni en el terciario ni con el CIF de una empresa.
 */
async function confirmacionDeLaAceptacion(raw, datosCalculo, opts = {}) {
    if (!raw) return null;
    let obj = raw;
    if (typeof raw === 'string') {
        try { obj = JSON.parse(raw); } catch (_) { return null; }
    }
    const { sanearConfirmacion, CONFIRMACION_VERSION, preguntaBonoSocial, esNifDeEmpresa, sinBonoSocial } = await loadConfirmacion();
    let saneada = sanearConfirmacion(obj);
    if (saneada && ('programa' in opts || 'nif' in opts)
        && (!preguntaBonoSocial(opts.programa) || esNifDeEmpresa(opts.nif))) {
        saneada = sinBonoSocial(saneada);
    }
    if (!saneada) return null;
    const { normalizarFotovoltaica, fotovoltaicaDesdeFunnel } = await loadFotovoltaica();
    const inputs = datosCalculo?.inputs || {};
    const version = /^[\w.-]{1,10}$/.test(String(obj.version || '')) ? String(obj.version) : CONFIRMACION_VERSION;
    return {
        ...saneada,
        fecha: new Date().toISOString(),
        version,
        supuesto: {
            tipo_emisor: inputs.emitterType || null,
            fotovoltaica: inputs.fotovoltaica
                ? normalizarFotovoltaica(inputs.fotovoltaica)
                : fotovoltaicaDesdeFunnel(datosCalculo?.landing_funnel),
            // Los aires apuntados en la oportunidad (`{ tiene, num }`), si se apuntaron.
            ...(inputs.aires && typeof inputs.aires === 'object' ? { aires: inputs.aires } : {}),
        },
    };
}

/** Qué se le pregunta del bono social en la aceptación (logic/confirmacionCliente.js). */
async function preguntaBonoDeOportunidad(opp) {
    try {
        const { preguntaBonoSocial } = await loadConfirmacion();
        return preguntaBonoSocial(require('../utils/fichas').detectPrograma({}, opp));
    } catch (e) {
        console.warn('[Public] pregunta del bono social:', e.message);
        return null;
    }
}

// Configuración de multer (memoria para subida directa a Drive)
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024 }, // 20MB para justificante
});

// Multer dedicado a la documentación del expediente: admite vídeos del recorrido
// de la vivienda, que pesan bastante más que una foto (móvil 1080p ≈ 30-150MB).
const DOCS_MAX_MB = 120;
const uploadDocs = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: DOCS_MAX_MB * 1024 * 1024 },
});
// Envuelve multer para devolver un error claro (413) si el archivo excede el límite,
// en lugar de un 500 genérico.
function uploadDocsSingle(req, res, next) {
    uploadDocs.single('file')(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(413).json({ error: `El archivo es demasiado grande (máximo ${DOCS_MAX_MB} MB). Si es un vídeo, grábalo más corto o en menor calidad.` });
            }
            console.error('[Reforma] multer upload error:', err.message);
            return res.status(400).json({ error: 'No se pudo procesar el archivo. Inténtalo de nuevo.' });
        }
        next();
    });
}
// Subida en TANDA: varias fotos del mismo apartado en una sola petición. El tope
// de 25 es el de una carpeta de móvil seleccionada de golpe; por encima, el
// navegador parte la tanda.
const DOCS_MAX_FICHEROS = 25;
function uploadDocsArray(req, res, next) {
    uploadDocs.array('files', DOCS_MAX_FICHEROS)(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') {
                return res.status(413).json({ error: `Alguno de los archivos es demasiado grande (máximo ${DOCS_MAX_MB} MB).` });
            }
            if (err.code === 'LIMIT_UNEXPECTED_FILE') {
                return res.status(400).json({ error: `Demasiados archivos de una vez (máximo ${DOCS_MAX_FICHEROS}).` });
            }
            console.error('[Reforma] multer upload error:', err.message);
            return res.status(400).json({ error: 'No se pudieron procesar los archivos. Inténtalo de nuevo.' });
        }
        next();
    });
}

// Helpers de PDF/DNI: fuente ÚNICA en utils/dniAnexo.js. El montaje del Anexo de
// Cesión manuscrito (escaneo + DNI del cliente + DNI del representante) lo comparten
// esta subida pública y la subida desde la app, y tiene que dar EL MISMO documento.



// Helper para que el link público pueda usar tanto id_oportunidad (inicial) como numero_expediente (trazabilidad) o el ID único (UUID)
const resolveOportunidadId = async (idParam) => {
    if (!idParam) return null;
    
    // 1. Intentar resolver por UUID directamente (más seguro y no predecible)
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idParam);
    if (isUuid) {
        const { data: oppByUuid } = await supabase.from('oportunidades').select('id_oportunidad').eq('id', idParam).maybeSingle();
        if (oppByUuid) return oppByUuid.id_oportunidad;
    }

    // 2. Intentar resolver como numero_expediente
    const { data: exp } = await supabase.from('expedientes').select('id_oportunidad_ref').eq('numero_expediente', idParam).maybeSingle();
    if (exp && exp.id_oportunidad_ref) {
        return exp.id_oportunidad_ref;
    }
    
    // 3. Por defecto, asumir que es el id_oportunidad legible
    return idParam;
};

// GET /api/public/propuesta/:id
router.get('/propuesta/:id', async (req, res) => {
    try {
        const { id } = req.params;
        const { data: opp, error } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id_oportunidad', id)
            .maybeSingle();
            
        if (error || !opp) {
            return res.status(404).send(`
                <div style="font-family: sans-serif; text-align: center; padding: 50px;">
                    <h2>Oportunidad no encontrada</h2>
                    <p>La propuesta a la que intentas acceder no existe o es inválida.</p>
                </div>
            `);
        }
        
        const html = opp.datos_calculo?.html_propuesta;
        if (!html) {
             return res.status(404).send(`
                <div style="font-family: sans-serif; text-align: center; padding: 50px;">
                    <h2>Vista no disponible</h2>
                    <p>Esta propuesta aún no tiene una versión web generada. Pide a tu asesor que la vuelva a enviar.</p>
                </div>
             `);
        }

        res.send(html);
    } catch(e) {
        console.error('Error serving public html:', e);
        res.status(500).send('Error interno del servidor');
    }
});

/**
 * EMPRESA en la aceptación (Fran, 10/11/2026, 26TER100_OP389): la razón social va
 * entera y SIN apellidos, y el formulario pide su REPRESENTANTE LEGAL (quien firma
 * el Anexo I y el Convenio), para no tener que pedírselo después. Empresa = la
 * ficha ya lo dice (`es_empresa`) o el NIF tecleado es un CIF. Solo se escribe lo
 * que llega relleno: un navegador con la página anterior no borra nada.
 * Detalle: docs/conocimiento/clientes/la-empresa-acepta-con-su-representante.md
 */
function camposEmpresaAceptacion(f = {}, esNifDeEmpresa = () => false) {
    const esEmpresa = String(f.es_empresa) === 'true' || esNifDeEmpresa(f.dni_cif);
    if (!esEmpresa) return {};
    const out = { es_empresa: true, apellidos: null };
    for (const k of ['representante_nombre', 'representante_apellidos', 'representante_dni']) {
        const v = String(f[k] ?? '').trim();
        if (v) out[k] = k === 'representante_dni' ? v.replace(/[\s.-]/g, '') : v;
    }
    return normalizeCliente(out);
}

// GET /api/public/cliente/:id
router.get('/cliente/:id', async (req, res) => {
    try {
        const paramId = req.params.id;
        const id = await resolveOportunidadId(paramId);

        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select(`
                id,
                cliente_id,
                referencia_cliente,
                prescriptor_id,
                ficha,
                datos_calculo,
                expedientes (
                    numero_expediente
                )
            `)
            .eq('id_oportunidad', id)
            .maybeSingle();

        if (oppErr || !opp) {
            return res.status(404).json({ error: 'Oportunidad no encontrada' });
        }

        let clienteStr = opp.referencia_cliente; 
        let foundCliente = null;

        if (opp.cliente_id) {
            const { data: c } = await supabase.from('clientes').select('*').eq('id_cliente', opp.cliente_id).maybeSingle();
            if (c) foundCliente = c;
        }

        // Búsqueda alternativa por nombre si no hay cliente_id
        if (!foundCliente && clienteStr) {
            console.log(`[Public] Intentando fallback search para cliente: "${clienteStr}"`);
            const { data: cList } = await supabase.from('clientes').select('*');
            if (cList) {
                const normalize = (str) => (str || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
                const target = normalize(clienteStr);
                
                foundCliente = cList.find(c => {
                    const fullName = normalize(`${c.nombre_razon_social || ''} ${c.apellidos || ''}`);
                    const soloNombre = normalize(c.nombre_razon_social);
                    return fullName === target || soloNombre === target || fullName.includes(target) || target.includes(soloNombre);
                });
                console.log(`[Public] Fallback search result: ${foundCliente ? 'ENCONTRADO' : 'NO ENCONTRADO'}`);
            }
        }

        // Fallback variables for name/surname parsing if client not found.
        // Solo SIN ficha y solo si no es una sociedad: «AUTOSERVICIO RODRIGUEZ SL»
        // salía como nombre «AUTOSERVICIO» y apellidos «RODRIGUEZ SL» (26TER100_OP389).
        let nombre = clienteStr || '';
        let apellidos = '';
        const pareceSociedad = /(^|[\s,.])(s\.?\s?l\.?\s?u?|s\.?\s?a\.?\s?u?|s\.?\s?c\.?\s?p?|c\.?\s?b|s\.?\s?coop|slne?|sll)\.?\s*$/i.test(nombre.trim());
        if (!foundCliente && !pareceSociedad && nombre.includes(' ')) {
            const parts = nombre.split(' ');
            nombre = parts[0];
            apellidos = parts.slice(1).join(' ');
        }

        const historial = opp.datos_calculo?.historial || [];
        const acceptanceEntry = historial.find(h => h.tipo === 'cambio_estado' && h.estado === 'ACEPTADA');

        // Versión de la propuesta que este enlace está sirviendo. El enlace es
        // el mismo siempre, así que quien recibió la v1 y entra hoy ve la v2:
        // hay que decírselo antes de que firme, no después.
        const { vigente: versionVigente } = require('../services/propuestaVersiones');
        const vProp = versionVigente(opp.datos_calculo);

        // Con el PARTNER como persona de contacto, el formulario enseña los datos
        // del TITULAR: quien lo rellena es el cliente, y el teléfono de Paloma
        // (JOSE VICENTE RUIZ SL) en "tu teléfono" no es suyo.
        const useContact = foundCliente?.notificaciones_contacto_activas && !foundCliente?.contacto_es_partner;

        return res.json({
            id_oportunidad: id,
            id_cliente: foundCliente?.id_cliente || null,
            nombre_razon_social: foundCliente?.nombre_razon_social || nombre,
            apellidos: foundCliente ? (foundCliente.es_empresa ? '' : (foundCliente.apellidos || '')) : apellidos,
            dni_cif: foundCliente?.dni || '',
            // Empresa: su representante legal, para que venga relleno (o se pida).
            es_empresa: !!foundCliente?.es_empresa || pareceSociedad,
            representante_nombre: foundCliente?.representante_nombre || '',
            representante_apellidos: foundCliente?.representante_apellidos || '',
            representante_dni: foundCliente?.representante_dni || '',
            email: (useContact && foundCliente?.persona_contacto_email) ? foundCliente.persona_contacto_email : (foundCliente?.email || ''),
            telefono: (useContact && foundCliente?.persona_contacto_tlf) ? foundCliente.persona_contacto_tlf : (foundCliente?.tlf || ''),
            iban: foundCliente?.numero_cuenta || '',
            // Los OTROS propietarios, para que el formulario los traiga rellenos.
            // Sin el enlace del justificante (no lo necesita el cliente): solo
            // si ya lo tenemos, para no volver a pedírselo.
            // Varios propietarios SOLO si se ha habilitado desde la ficha del
            // cliente (o la ficha ya los tiene). Si no, acepta una única persona.
            permite_varios_propietarios: !!foundCliente?.aceptacion_varios_propietarios
                || (Array.isArray(foundCliente?.copropietarios) && foundCliente.copropietarios.length > 0),
            copropietarios: (Array.isArray(foundCliente?.copropietarios) ? foundCliente.copropietarios : []).map(p => ({
                id: p.id, es_empresa: !!p.es_empresa, nombre: p.nombre || '', apellidos: p.apellidos || '',
                dni: p.dni || '', email: p.email || '', tlf: p.tlf || '', iban: p.iban || '',
                cedente: p.cedente === true, cuota_pct: p.cuota_pct ?? null,
                tiene_justificante: !!p.justificante_link,
            })),
            estado: opp.datos_calculo?.estado || 'BORRADOR',
            numero_expediente: opp.expedientes?.[0]?.numero_expediente || opp.expedientes?.numero_expediente || null,
            tiene_instalador: true,
            fecha_aceptacion: acceptanceEntry?.fecha || null,
            aceptado_por: acceptanceEntry?.usuario || null,
            propuesta_version: vProp?.v || null,
            propuesta_version_fecha: vProp?.fecha || null,
            // Qué versión firmó, si ya está aceptada. Puede ser ANTERIOR a la
            // vigente: se le reenvió una revisión después de aceptar.
            propuesta_version_aceptada: acceptanceEntry?.propuesta_version || null,
            // «Perfil exigente»: el compromiso de cesión en exclusiva y la cifra de la
            // compensación SELLADOS en la versión que tiene delante (utils/importesPropuesta.js).
            // Una propuesta enviada antes de activarlo no los lleva: se acepta lo que se envió.
            condiciones_reforzadas: vProp?.importes?.reforzadas
                ? { ...vProp.importes.reforzadas, tarifa: 702.78 } : null,
            // El cliente aportó un CEE inicial → la firma ofrecerá elegir usarlo o hacer uno nuevo.
            cee_aportado: !!(opp.datos_calculo?.cee_previo || opp.datos_calculo?.inputs?.cee_previo),
            cee_decision: opp.datos_calculo?.cee_decision || null,
            // ¿Se le pregunta por el BONO SOCIAL al aceptar? Por la ficha: null en el
            // terciario, 'anexo' en RES080 (solo cuál), 'fm' en RES060/RES093 (también
            // si es familia numerosa, por la -S). La página lo quita con un CIF.
            bono_social_pregunta: await preguntaBonoDeOportunidad(opp),
        });

    } catch (e) {
        console.error('Error public cliente details:', e);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// La aceptación admite, además del justificante del titular, uno por cada
// OTRO propietario que cobre en su propia cuenta: `justificante_cop_<id>`. Los
// nombres son dinámicos (el id lo pone el navegador), así que se aceptan solo
// esos dos patrones y como mucho 6 ficheros; lo demás se rechaza.
const RE_FICHERO_ACEPTACION = /^(justificante|justificante_cop_[\w-]{1,40})$/;
const uploadAceptacion = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 20 * 1024 * 1024, files: 6 },
    fileFilter: (req, file, cb) => cb(null, RE_FICHERO_ACEPTACION.test(file.fieldname)),
});
function uploadAceptacionAny(req, res, next) {
    uploadAceptacion.any()(req, res, (err) => {
        if (err) return res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? 'Algún archivo pesa más de 20 MB.' : 'No se han podido leer los archivos adjuntos.' });
        const files = Array.isArray(req.files) ? req.files : [];
        req.file = files.find(f => f.fieldname === 'justificante') || null;
        req.filesCop = files.filter(f => f.fieldname.startsWith('justificante_cop_'));
        next();
    });
}

// La aceptación la puede rellenar el PARTNER por su cliente (03/12/2026). La
// ruta sigue siendo pública: la sesión solo se MIRA para sellar quién la rellenó,
// y un token caducado o una BD lenta nunca impiden aceptar (se sigue sin nombre).
function identificarSinBloquear(req, res, next) {
    let hecho = false;
    const seguir = () => { if (!hecho) { hecho = true; next(); } };
    const resMudo = { status: () => ({ json: () => { req.user = null; seguir(); } }) };
    Promise.resolve(requireAuth(req, resMudo, seguir)).catch(() => { req.user = null; seguir(); });
}
function quienRellena(user) {
    if (!user) return null;
    const p = user.perfilCompleto || {};
    const persona = [p.nombre, p.apellidos].filter(Boolean).join(' ').trim();
    const empresa = user.acronimo || user.razon_social || '';
    if (persona && empresa) return `${persona} (${empresa})`;
    return persona || empresa || 'el partner';
}

// POST /api/public/aceptar/:id_oportunidad
router.post('/aceptar/:id', identificarSinBloquear, uploadAceptacionAny, async (req, res) => {
    try {
        const paramId = req.params.id;
        const id = await resolveOportunidadId(paramId);

        const formFields = req.body;
        
        // Find opportunity
        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select('*')
            .eq('id_oportunidad', id)
            .maybeSingle();

        if (oppErr || !opp) {
            return res.status(404).json({ error: 'Oportunidad no encontrada' });
        }

        let id_cliente = opp.cliente_id;

        const clienteData = {
            nombre_razon_social: formFields.nombre_razon_social,
            apellidos: formFields.apellidos,
            dni: formFields.dni_cif,
            numero_cuenta: formFields.iban || null,
            prescriptor_id: opp.prescriptor_id // Mantenemos el partner asociado a la oportunidad
        };
        // Empresa: sin apellidos y con su representante legal (camposEmpresaAceptacion).
        Object.assign(clienteData, camposEmpresaAceptacion(formFields, (await loadConfirmacion()).esNifDeEmpresa));

        // 1. Resolver si debemos actualizar datos principales o de contacto
        if (id_cliente) {
            const { data: currentCli } = await supabase.from('clientes').select('notificaciones_contacto_activas, contacto_es_partner').eq('id_cliente', id_cliente).single();
            if (currentCli?.contacto_es_partner) {
                // La persona de contacto es el PARTNER (copia de su ficha, la mantiene
                // el backend) y no se pisa. Lo que teclea el cliente es SUYO: va a los
                // campos del titular. Antes se descartaba y se perdía (26RES060_202).
                clienteData.email = formFields.email;
                clienteData.tlf = formFields.telefono;
            } else if (currentCli?.notificaciones_contacto_activas) {
                // Si el modo contacto está activo, guardamos email/tlf en los campos de contacto
                clienteData.persona_contacto_email = formFields.email;
                clienteData.persona_contacto_tlf = formFields.telefono;
            } else {
                // Si no, actualizamos los datos principales del titular
                clienteData.email = formFields.email;
                clienteData.tlf = formFields.telefono;
            }
        } else {
            // Si es un cliente nuevo, por defecto usamos los campos principales
            clienteData.email = formFields.email;
            clienteData.tlf = formFields.telefono;
        }


        // «Perfil exigente»: sin la casilla del compromiso se para AQUÍ, antes de
        // tocar la ficha del cliente (más abajo se sella; ver `reforzadasVigentes`).
        {
            const vig = require('../services/propuestaVersiones').vigente(opp.datos_calculo);
            if (vig?.importes?.reforzadas && (opp.datos_calculo?.estado || 'BORRADOR') !== 'ACEPTADA'
                && formFields.compromiso_exclusiva !== 'si') {
                return res.status(400).json({ error: 'Falta marcar la casilla del compromiso de cesión en exclusiva.' });
            }
        }

        // 1. Si no hay id_cliente en la oportunidad, buscamos si ya existe alguien con este DNI
        if (!id_cliente && clienteData.dni) {
            const { data: existingClient } = await supabase
                .from('clientes')
                .select('id_cliente')
                .eq('dni', clienteData.dni)
                .maybeSingle();
            
            if (existingClient) {
                id_cliente = existingClient.id_cliente;
                console.log(`[Public] Identificado cliente previo por DNI ${clienteData.dni}: ${id_cliente}`);
            }
        }

        // OTROS PROPIETARIOS de la vivienda (con su cuenta, si cobran aparte). Solo
        // se tocan si el formulario los manda: un navegador con la versión
        // anterior de la página no los trae, y eso no puede vaciar los que ya
        // constan. Se funden con lo guardado para no perder sus justificantes.
        // Y SOLO si se ha habilitado desde la ficha del cliente (o ya los tiene):
        // sin eso, la aceptación es de una única persona y lo que llegue se ignora.
        let copropietariosNuevos = null;
        if (formFields.copropietarios !== undefined && id_cliente) {
            const { data: cliPrev } = await supabase.from('clientes')
                .select('copropietarios, aceptacion_varios_propietarios').eq('id_cliente', id_cliente).maybeSingle();
            const previos = Array.isArray(cliPrev?.copropietarios) ? cliPrev.copropietarios : [];
            if (cliPrev?.aceptacion_varios_propietarios || previos.length > 0) {
                copropietariosNuevos = fundirCopropietarios(formFields.copropietarios, previos);
                clienteData.copropietarios = copropietariosNuevos;
            }
        }

        if (id_cliente) {
            // 2. Actualizar datos del cliente (siempre actualizamos para tener lo más reciente: tlf, email, iban...)
            console.log(`[Public] Actualizando datos de cliente ${id_cliente}`);
            const { error: updErr } = await supabase.from('clientes')
                .update(clienteData)
                .eq('id_cliente', id_cliente);
            if (updErr) console.error("[Public] Error al actualizar cliente:", updErr.message);
            
            // Garantizar vinculación en la oportunidad
            const updatePayload = { cliente_id: id_cliente };
            
            // Solo sobreescribimos la referencia si está vacía o es nula (siguiendo política de integridad de datos)
            if (!opp.referencia_cliente || opp.referencia_cliente.trim() === '') {
                updatePayload.referencia_cliente = formFields.nombre_razon_social + ' ' + (formFields.apellidos || '');
            }

            await supabase.from('oportunidades').update(updatePayload).eq('id_oportunidad', id);
        } else {
            // 3. Crear nuevo cliente solo si no existe por ID ni por DNI
            // El `id_cliente` es un uuid y lo pone la BD, como en cualquier otra alta
            // de cliente (routes/clientes.js). Hasta el 01/12/2026 aquí se inventaba
            // 'CL' + 6 cifras: Postgres lo rechazaba, el error solo iba al log y la
            // aceptación seguía SIN cliente ni expediente, perdiendo el DNI, el email
            // y el IBAN que había tecleado (26RES060_OP45 Ignacio, OP11 Elpidio, OP184).
            // Regla 253.
            console.log(`[Public] Creando nuevo cliente para DNI ${clienteData.dni}`);
            const { data: newCli, error: createErr } = await supabase.from('clientes')
                .insert(normalizeCliente(clienteData))
                .select().maybeSingle();

            if (createErr || !newCli) {
                // Se para AQUÍ, antes de marcar la oportunidad como ACEPTADA: el cliente
                // ve el aviso y puede reintentar con sus datos aún en la página.
                console.error("[Public] Error creando nuevo cliente:", createErr?.message || 'sin fila devuelta');
                return res.status(500).json({ error: 'No hemos podido guardar tus datos. Vuelve a intentarlo en unos minutos; si sigue fallando, escríbenos.' });
            }
            id_cliente = newCli.id_cliente;

            const updatePayload = { cliente_id: id_cliente };
            if (!opp.referencia_cliente || opp.referencia_cliente.trim() === '') {
                updatePayload.referencia_cliente = formFields.nombre_razon_social + ' ' + (formFields.apellidos || '');
            }

            // Vincular oportunidad
            await supabase.from('oportunidades').update(updatePayload).eq('id_oportunidad', id);
        }

        // Si el partner de la oportunidad pide TODOS los avisos de sus clientes,
        // este también (antes del acuse de aceptación, que ya debe ir a él).
        if (id_cliente) await marcarSiElPartnerLoPide(id_cliente);

        // 1. Marcar la oportunidad como ACEPTADA (si no lo está ya)
        const currentHistorial = opp.datos_calculo?.historial || [];
        const prevEstado = opp.datos_calculo?.estado || 'BORRADOR';
        
        console.log(`[Public] Procesando aceptación para ${id}. Estado previo: ${prevEstado}`);

        // Decisión del cliente sobre el CEE inicial (solo si aportó uno): 'aportado' | 'nuevo'.
        const ceeChoice = formFields.cee_choice;
        const ceeDecision = ceeChoice === 'aportado' ? 'usar_cee_aportado'
            : (ceeChoice === 'nuevo' ? 'calcular_cee_nuevo' : null);

        // Fechas que el cliente dice que le ha dado su instalador. Son OPCIONALES.
        // La de inicio marca el plazo del CEE inicial: debe registrarse antes de que
        // empiece la obra. Se guardan en la oportunidad y `createExpediente` las hereda.
        const esFechaIso = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
        const fechaInicio = esFechaIso(formFields.fecha_prevista_inicio) ? formFields.fecha_prevista_inicio : null;
        const fechaFinRaw = esFechaIso(formFields.fecha_prevista_fin) ? formFields.fecha_prevista_fin : null;
        // Una obra no puede terminar antes de empezar: si llega incoherente, se ignora el fin.
        const fechaFin = (fechaInicio && fechaFinRaw && fechaFinRaw < fechaInicio) ? null : fechaFinRaw;
        const fechasPrevistas = (fechaInicio || fechaFin)
            ? { fecha_prevista_inicio: fechaInicio, fecha_prevista_fin: fechaFin }
            : null;

        // QUÉ VERSIÓN de la propuesta está aceptando. El enlace público sirve
        // siempre la vigente, así que un cliente que recibió la v1 y entra hoy
        // acepta la v2 sin saberlo. Sin este sello, después no hay forma de
        // saber sobre qué documento dio su conformidad.
        const propuestaVersiones = require('../services/propuestaVersiones');
        const vAceptada = propuestaVersiones.vigente(opp.datos_calculo)?.v || null;
        // Y con QUÉ condiciones y autorizaciones (CEE, tratamiento de datos…): el
        // texto vive en frontend/src/features/public/logic/condicionesAceptacion.js
        // y cada retoque sube su versión. Llega del navegador, así que se acota.
        const condicionesVersion = /^[\w.-]{1,20}$/.test(String(formFields.condiciones_version || ''))
            ? String(formFields.condiciones_version) : null;

        // «Perfil exigente»: si la versión vigente selló las condiciones reforzadas,
        // la casilla del compromiso es OBLIGATORIA (se comprueba arriba, antes de
        // tocar el cliente) y se sella con la cifra que se aceptó. El inicio
        // anticipado (art. 108.3 TRLGDCU) es opcional. Solo en la PRIMERA
        // aceptación: editar los datos de una ya aceptada no lo vuelve a pedir.
        const reforzadasVigentes = vAceptada ? (propuestaVersiones.vigente(opp.datos_calculo)?.importes?.reforzadas || null) : null;
        const selloReforzadas = reforzadasVigentes && formFields.compromiso_exclusiva === 'si'
            ? { compromiso_exclusiva: { ...reforzadasVigentes, aceptado: true }, inicio_anticipado: formFields.inicio_anticipado === 'si' }
            : {};

        // Lo que el cliente CONFIRMA de su vivienda (cómo le llega el calor y si
        // tiene placas). Se guarda en la oportunidad y `createExpediente` lo
        // hereda: las placas se aplican, el emisor se AVISA si no casa con la
        // simulación (ver logic/confirmacionCliente.js). Un fallo aquí no puede
        // tumbar la aceptación.
        let confirmacion = null;
        try {
            confirmacion = await confirmacionDeLaAceptacion(formFields.confirmacion, opp.datos_calculo, {
                programa: require('../utils/fichas').detectPrograma({}, opp),
                nif: formFields.dni_cif,
            });
        } catch (e) {
            console.warn('[Public] confirmación de la vivienda:', e.message);
        }
        const conConfirmacion = confirmacion ? { confirmacion_cliente: confirmacion } : {};

        if (prevEstado !== 'ACEPTADA') {
            const clienteNombre = [formFields.nombre_razon_social, formFields.apellidos].filter(Boolean).join(' ');
            // La ha rellenado el partner por el cliente: se sella con SU sesión
            // verificada, nunca con lo que diga el formulario.
            const porPartner = formFields.en_nombre_del_cliente === '1' ? quienRellena(req.user) : null;
            const firma = porPartner
                ? `Aceptada por ${porPartner} en nombre del cliente (${clienteNombre})`
                : `Firma Cliente (${clienteNombre})`;
            const newHistorial = [...currentHistorial, {
                id: Date.now().toString() + '_aceptacion',
                tipo: 'cambio_estado',
                estado: 'ACEPTADA',
                fecha: new Date().toISOString(),
                usuario: firma,
                ...(porPartner ? { aceptada_por_partner: porPartner } : {}),
                ...(vAceptada ? { propuesta_version: vAceptada } : {}),
                ...(condicionesVersion ? { condiciones_version: condicionesVersion } : {}),
                ...selloReforzadas,
                ...(ceeDecision ? { cee_decision: ceeDecision } : {})
            }];

            const newData = { ...(opp.datos_calculo || {}), estado: 'ACEPTADA', historial: newHistorial, ...(ceeDecision ? { cee_decision: ceeDecision } : {}), ...(fechasPrevistas || {}), ...conConfirmacion };
            await supabase.from('oportunidades')
                .update({ datos_calculo: newData })
                .eq('id_oportunidad', id);
            opp.datos_calculo = newData; // reflejar para createExpediente
            // Sello en la propia versión (RPC de MERGE): el historial dice
            // "aceptó la v2" y la v2 dice "fue aceptada". Las dos caras hacen
            // falta — el listado de versiones se lee sin el historial delante.
            try { await propuestaVersiones.sellarAceptacion(opp, { aceptadoPor: firma }); } catch (_) { }
            console.log(`[Public] Oportunidad ${id} marcada como ACEPTADA${vAceptada ? ` (propuesta v${vAceptada})` : ''}${ceeDecision ? ` (CEE: ${ceeDecision})` : ''}${fechaInicio ? ` (inicio obra: ${fechaInicio})` : ''}`);
        } else if ((ceeDecision && opp.datos_calculo?.cee_decision !== ceeDecision) || fechasPrevistas || confirmacion) {
            // Re-aceptación, cambio de decisión CEE o fechas nuevas cuando ya estaba ACEPTADA.
            const newData = { ...(opp.datos_calculo || {}), ...(ceeDecision ? { cee_decision: ceeDecision } : {}), ...(fechasPrevistas || {}), ...conConfirmacion };
            await supabase.from('oportunidades').update({ datos_calculo: newData }).eq('id_oportunidad', id);
            opp.datos_calculo = newData; // reflejar para createExpediente
            console.log(`[Public] Oportunidad ${id}: datos de aceptación actualizados`);
        } else {
            console.log(`[Public] La oportunidad ${id} ya estaba en estado ACEPTADA`);
        }

        // Crear expediente de forma síncrona para devolver el número al cliente
        let numeroExpediente = null;
        // Enlace UNIFICADO de subida (mismo que validamos en el popup de fotos):
        // /subir-docs/:uuid?token=  (antes era /firma/:uuid)
        const uploadLink = await reformaUploadService.ensureUploadLink(opp.id);
        try {
            console.log(`[Public] Solicitando creación de expediente para OP UUID: ${opp.id}`);
            const newExp = await expedienteService.createExpediente(opp.id, id_cliente);
            numeroExpediente = newExp?.numero_expediente;
            console.log(`[Public] Resultado expediente: ${numeroExpediente || 'NO GENERADO/ERROR'}`);
        } catch (expErr) {
            console.error("[Public] Error crítico creando expediente automático:", expErr.message);
        }

        // Subir justificante a Drive (antes de responder para incluirlo en notif)
        const justificanteAdjunto = !!req.file;
        const justificanteBuffer = req.file ? { buffer: req.file.buffer, mimeType: req.file.mimetype } : null;
        // Justificantes de los OTROS propietarios: solo los de alguien que de
        // verdad consta en la lista (el id llega del navegador).
        const justificantesCop = (req.filesCop || [])
            .map(f => ({ id: f.fieldname.slice('justificante_cop_'.length), buffer: f.buffer, mimeType: f.mimetype }))
            .filter(j => (copropietariosNuevos || []).some(p => p.id === j.id));

        // Responder con el número de expediente real
        res.json({ success: true, message: 'Propuesta procesada correctamente.', numeroExpediente, justificanteAdjunto });

        // Background: emails + WhatsApp + Drive justificante (no bloquea la respuesta HTTP)
        setImmediate(async () => {

            // 0. Subir justificante bancario a Drive
            if (justificanteBuffer) {
                try {
                    const driveFolderId = opp.datos_calculo?.drive_folder_id || opp.datos_calculo?.inputs?.drive_folder_id;
                    if (driveFolderId) {
                        let fileBuffer = justificanteBuffer.buffer;
                        if (justificanteBuffer.mimeType !== 'application/pdf') {
                            fileBuffer = await imageToPdf(fileBuffer, justificanteBuffer.mimeType);
                        }
                        await driveService.saveFileToFolder(
                            driveFolderId,
                            'justificante de titularidad bancaria.pdf',
                            'application/pdf',
                            fileBuffer
                        );
                        console.log(`[Public] Justificante bancario subido a Drive para ${id}`);
                    }
                } catch (jErr) {
                    console.error('[Public] Error subiendo justificante a Drive:', jErr.message);
                }
            }

            // 0.b Justificantes de los otros propietarios que cobran en SU cuenta.
            // Cada uno con su nombre en el fichero (dos "justificante de
            // titularidad bancaria.pdf" en la misma carpeta no se distinguen) y
            // su enlace en la entrada del copropietario, que es lo que enseña la
            // ficha del cliente. Uno a uno y sin tumbar nada si falla.
            if (justificantesCop.length && id_cliente) {
                const driveFolderId = opp.datos_calculo?.drive_folder_id || opp.datos_calculo?.inputs?.drive_folder_id;
                for (const j of justificantesCop) {
                    try {
                        if (!driveFolderId) break;
                        const prop = copropietariosNuevos.find(p => p.id === j.id);
                        const quien = [prop?.nombre, prop?.apellidos].filter(Boolean).join(' ').replace(/[\\/:*?"<>|]/g, '').trim() || j.id;
                        let buf = j.buffer;
                        if (j.mimeType !== 'application/pdf') buf = await imageToPdf(buf, j.mimeType);
                        const r = await driveService.saveFileToFolder(driveFolderId, `justificante de titularidad bancaria - ${quien}.pdf`, 'application/pdf', buf);
                        const link = r?.link || r?.webViewLink || null;
                        if (!link) continue;
                        const { data: cli } = await supabase.from('clientes').select('copropietarios').eq('id_cliente', id_cliente).maybeSingle();
                        const lista = (cli?.copropietarios || []).map(p => p.id === j.id ? { ...p, justificante_link: link } : p);
                        await supabase.from('clientes').update({ copropietarios: lista }).eq('id_cliente', id_cliente);
                        console.log(`[Public] Justificante del copropietario ${j.id} subido a Drive para ${id}`);
                    } catch (e) {
                        console.error('[Public] Error subiendo justificante de copropietario:', e.message);
                    }
                }
            }

            // A QUIÉN va el acuse: lo dice la FICHA, no el formulario. Con los avisos
            // desviados a su persona de contacto (o al partner, como Paloma de JOSE
            // VICENTE RUIZ SL) le llega a ella, aunque el cliente haya escrito su
            // propio móvil al aceptar — medido en 26RES060_202: salió al 649396849
            // del titular. Sin desvío, lo de siempre: lo que tecleó el cliente.
            const aceptacionAgente = require('../services/aceptacionAgente');
            let dest = {
                tlf: formFields.telefono || null,
                email: formFields.email || null,
                saludo: formFields.nombre_razon_social,
                titular: null,
            };
            try {
                dest = await aceptacionAgente.destinatarioCliente(id_cliente, dest);
            } catch (e) { console.warn('[Public] resolviendo destinatario del acuse:', e.message); }

            // La DOCUMENTACIÓN la revisa el agente (decisión de Fran, 22/10/2026):
            // mira lo que ya tenemos y pide solo lo que falte, o hace el CEE inicial.
            // Solo en la primera aceptación. Si no se le ha podido encargar (apagado,
            // CEE aportado, Claude del WhatsApp caído), el acuse lleva la lista de siempre.
            // ¿El CEE inicial es el que aportó el cliente? (regla 256). Sin `cee_choice`
            // (la página ya no lo pregunta) manda el mismo criterio que la propuesta.
            const ceeApBase = require('../utils/ceeAportado').ceeAportadoDe({
                ...(opp.datos_calculo || {}),
                ...(ceeDecision ? { cee_decision: ceeDecision } : {}),
            });
            // En una reforma (RES080) se piden además las fotos de la envolvente que cambia.
            const ceeAp = ceeApBase && { ...ceeApBase, reforma: /RES080/.test(String(numeroExpediente || opp.ficha || '')) };
            const agente = prevEstado !== 'ACEPTADA'
                ? await aceptacionAgente.encargarTrasAceptacion(numeroExpediente, { ceeAportado: !!ceeAp })
                : { ok: false, motivo: 'reaceptación' };
            console.log(`[Public] Revisión de la documentación por el agente: ${agente.ok ? 'encargada' : `no (${agente.motivo})`}`);

            // La foto de la caldera y la de su placa se piden al SIMULAR: si ya
            // están en Drive no se vuelven a pedir. `null` = no se pudo comprobar
            // → se pide "si no nos la has enviado ya".
            const caldera = agente.ok ? null : await reformaUploadService.calderaPendiente(opp);
            const listaDocs = (tu) => emailService.documentacionAceptacionTexto(tu, caldera);
            // Con el CEE del cliente no se piden fachadas ni vídeo: lo del EXPEDIENTE.
            const listaAportado = (tu) => emailService.documentacionCeeAportadoTexto(tu, caldera, '•', { reforma: !!ceeAp?.reforma });
            const bloqueDocs = (tu) => (ceeAp
                ? `📁 *Para ${tu ? 'tu' : 'el'} expediente necesitamos ahora:*
${listaAportado(tu).ahora}

*Al terminar la obra:*
${listaAportado(tu).despues}

🔗 *${tu ? 'Puedes subirlo aquí' : 'Se puede subir aquí'}:*
${uploadLink}`
                : agente.ok
                ? `📁 ${aceptacionAgente.acuseRevision(tu)}

🔗 Si ya ${tu ? 'tienes' : 'tenéis'} algo a mano, ${tu ? 'puedes subirlo' : 'se puede subir'} aquí:
${uploadLink}`
                : `📁 *Para poder hacer el CEE inicial necesitamos:*
${listaDocs(tu).necesarios}

Además, nos sirve de ayuda si ${tu ? 'los tienes' : 'los tenéis'}:
${listaDocs(tu).ayuda}

🔗 *${tu ? 'Puedes subir tu documentación aquí' : 'Se puede subir aquí'}:*
${uploadLink}`);

            // 3. Email
            if (dest.email) try {
                await emailService.sendAcceptanceNotificationEmail({
                    to: dest.email,
                    userName: nombreSaludo(dest.saludo),
                    numeroExpediente,
                    uploadLink,
                    titular: dest.titular,
                    caldera,
                    revisaAgente: agente.ok,
                    ceeAportado: ceeAp,
                });
                console.log(`[Public] Email de aceptación enviado${dest.titular ? ' (a la persona de contacto)' : ''}.`);
            } catch (emailErr) {
                console.error("[Public] Error email cliente:", emailErr.message);
            }

            // 4. WhatsApp
            if (dest.tlf && dest.titular) {
                // Versión para la persona de contacto: de QUIÉN es la propuesta.
                const msgTercero =
`¡Hola *${nombreSaludo(dest.saludo)}*!

*${dest.titular}* ha aceptado la propuesta.

El número de expediente asignado es: *${numeroExpediente || 'Pte. confirmar'}*

${ceeAp ? emailService.introCeeAportado(false, ceeAp) : 'A partir de este momento, nuestro equipo técnico comenzará a preparar el *Certificado de Eficiencia Energética (CEE) inicial*. Es fundamental que quede presentado *antes de que se presente ninguna factura de la obra*: os avisaremos en cuanto lo esté.'}

${bloqueDocs(false)}

¡Quedamos a vuestra disposición para cualquier duda!
*¡Muchas gracias por confiar en nosotros!*
*BROKERGY — Ingeniería Energética*`;
                whatsappService.sendText(dest.tlf, msgTercero)
                    .catch(err => console.warn(`[Public] Error WhatsApp contacto:`, err.message));
            } else if (dest.tlf) {
                const whatsappMsg =
`¡Hola *${nombreSaludo(dest.saludo)}*!

Hemos recibido correctamente la aceptación de tu propuesta.

Tu número de expediente asignado es: *${numeroExpediente || 'Pte. confirmar'}*

${ceeAp ? emailService.introCeeAportado(true, ceeAp) : 'A partir de este momento, nuestro equipo técnico comenzará a preparar el *Certificado de Eficiencia Energética (CEE) inicial*. Es fundamental que quede presentado *antes de que te presenten ninguna factura de la obra*: te avisaremos en cuanto lo esté.'}

${bloqueDocs(true)}

¡Quedamos a tu disposición para cualquier duda!
*¡Muchas gracias por confiar en nosotros!*
*BROKERGY — Ingeniería Energética*`;
                whatsappService.sendText(dest.tlf, whatsappMsg)
                    .catch(err => console.warn(`[Public] Error WhatsApp cliente:`, err.message));
            }

            // 5. Notificación administración
            try {
                let installerName = 'No asignado';
                const installerId = opp.instalador_asociado_id || opp.prescriptor_id;
                if (installerId) {
                    const { data: inst } = await supabase.from('prescriptores').select('razon_social, acronimo').eq('id_empresa', installerId).maybeSingle();
                    if (inst) installerName = inst.razon_social || inst.acronimo || 'No asignado';
                }
                const dc = opp.datos_calculo || {};
                const notesList = dc.historial?.filter(h => h.tipo === 'comentario') || [];
                const notesStr = notesList.length > 0
                    ? notesList.map(n => `- ${n.texto} (${n.usuario})`).join('\n')
                    : 'Aceptado por el cliente desde el portal público.';

                const justificanteStr = justificanteAdjunto ? '✅ Justificante bancario adjunto' : '⚠️ Sin justificante bancario';
                // Lo que confirmó de su vivienda, con la diferencia frente a lo
                // supuesto al simular: es el momento de verlo, antes de encargar
                // el CEE y de que el expediente arrastre un emisor equivocado.
                let viviendaStr = '';
                if (confirmacion) {
                    try {
                        const { resumenConfirmacion, etiquetaBonoSocial, vulnerableFmDeBono, preguntaBonoSocial, PREGUNTA_BONO } = await loadConfirmacion();
                        const lineas = resumenConfirmacion(confirmacion);
                        // El bono social, solo en este aviso al staff (no viaja al
                        // certificador): lo declarado y, en RES060/RES093 (las que
                        // tienen la -S), si marca el vulnerable de la vía FM.
                        const bono = etiquetaBonoSocial(confirmacion.bono_social);
                        if (bono) {
                            const conS = preguntaBonoSocial(require('../utils/fichas').detectPrograma({}, opp)) === PREGUNTA_BONO.FM;
                            const v = vulnerableFmDeBono(confirmacion.bono_social);
                            lineas.push({ tema: 'Bono social', valor: bono,
                                aviso: !conS ? null : v.vulnerable ? 'Consumidor vulnerable de la vía FM (× 1,5): queda marcado en la pestaña «Vía FM».' : v.pendiente });
                        }
                        if (lineas.length) {
                            viviendaStr = '\n\n🏠 *Confirmado por el cliente:*\n' + lineas
                                .map(l => `• ${l.tema}: *${l.valor}*${l.aviso ? `\n  ⚠️ ${l.aviso}` : ''}`)
                                .join('\n');
                        }
                    } catch (e) { console.warn('[Public] resumen de la confirmación:', e.message); }
                }
                // Los OTROS propietarios, y si alguno cobra en su propia cuenta:
                // eso cambia cómo se hace la transferencia del bono, y se tiene
                // que saber ya, no el día de pagar. Del IBAN, solo los 4 últimos.
                let propietariosStr = '';
                if (copropietariosNuevos && copropietariosNuevos.length) {
                    propietariosStr = '\n\n👥 *Otros propietarios:*\n' + copropietariosNuevos.map(p => {
                        const nom = [p.nombre, p.apellidos].filter(Boolean).join(' ');
                        // Quien paga la obra es CEDENTE: firma el convenio y su
                        // Anexo I, y la factura tiene que ir también a su nombre.
                        const ced = p.cedente
                            ? ` · 💶 PAGA LA OBRA${p.cuota_pct ? ` (${String(p.cuota_pct).replace('.', ',')} %)` : ' (a partes iguales)'} → firma convenio y Anexo A; factura también a su nombre`
                            : ' · solo propietario (no paga la obra)';
                        const cuenta = p.iban
                            ? ` · 🏦 cobra en SU cuenta (…${p.iban.slice(-4)})${justificantesCop.some(j => j.id === p.id) ? ' ✅ justificante' : ' ⚠️ sin justificante'}`
                            : '';
                        return `• ${nom}${p.dni ? ` (${p.dni})` : ''}${ced}${cuenta}`;
                    }).join('\n');
                }
                // Si la ha rellenado el partner por el cliente, se dice: el cliente no ha
                // visto el formulario y conviene saberlo antes de escribirle.
                const rellenaPartner = formFields.en_nombre_del_cliente === '1' ? quienRellena(req.user) : null;
                const partnerStr = rellenaPartner ? `\n🤝 *Rellenada por el partner:* ${rellenaPartner} (en nombre del cliente)` : '';
                const adminMsg = `🚀 *ACEPTACIÓN (PORTAL PÚBLICO)*\n\nOportunidad *${id}*\n👤 *Cliente:* ${formFields.nombre_razon_social} ${formFields.apellidos || ''}${partnerStr}\n📍 ${opp.datos_calculo?.inputs?.direccion || 'S/N'}\n👷 *Instalador:* ${installerName}\n📋 Expediente: *${numeroExpediente || 'Pte.'}*\n🏦 ${justificanteStr}${agente.ok ? '\n🤖 La documentación la revisa Claude: pedirá lo que falte o hará el CEE inicial.' : ''}${propietariosStr}${viviendaStr}\n\n${notesStr}\n\n${process.env.FRONTEND_URL || 'https://app.brokergy.es'}?exp=${numeroExpediente || ''}`;
                whatsappService.sendText(process.env.WHATSAPP_ADMIN_CHAT || '34623926179', adminMsg).catch(e => console.warn('[Public] Error WhatsApp Admin:', e.message));

                await emailService.sendAdminNotificationEmail({
                    numeroExpediente,
                    clientName: `${formFields.nombre_razon_social} ${formFields.apellidos || ''}`,
                    address: opp.datos_calculo?.inputs?.direccion,
                    distributorName: 'Firma del Cliente (Portal Público)',
                    installerName,
                    notes: notesStr,
                    expedienteId: numeroExpediente
                });
            } catch (adminErr) {
                console.error("[Public] Error notificando administración:", adminErr.message);
            }
        });

    } catch(e) {
        console.error('Error public aceptar propuesta:', e);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// PATCH /api/public/datos/:id — Actualiza datos del cliente sin reenviar notificaciones
router.patch('/datos/:id', async (req, res) => {
    try {
        const id = await resolveOportunidadId(req.params.id);
        const { nombre_razon_social, apellidos, dni_cif, email, telefono, iban, copropietarios } = req.body;

        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select('cliente_id, prescriptor_id')
            .eq('id_oportunidad', id)
            .maybeSingle();

        if (oppErr || !opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        if (!opp.cliente_id) return res.status(400).json({ error: 'Esta oportunidad no tiene cliente vinculado aún' });

        const updates = {};
        if (nombre_razon_social !== undefined) updates.nombre_razon_social = nombre_razon_social;

        if (apellidos !== undefined) updates.apellidos = apellidos;
        if (dni_cif !== undefined) updates.dni = dni_cif;
        if (iban !== undefined) updates.numero_cuenta = iban || null;
        // Empresa: sin apellidos y con su representante legal.
        if (dni_cif !== undefined || req.body.es_empresa !== undefined) {
            Object.assign(updates, camposEmpresaAceptacion(req.body, (await loadConfirmacion()).esNifDeEmpresa));
        }

        // Distinguir entre actualizar titular o contacto alternativo
        const { data: currentCli } = await supabase.from('clientes').select('notificaciones_contacto_activas, contacto_es_partner, copropietarios, aceptacion_varios_propietarios').eq('id_cliente', opp.cliente_id).single();
        // Otros propietarios: se funden con lo guardado para no perder sus
        // justificantes. Solo si están habilitados desde la ficha (o ya los hay).
        const variosPermitidos = !!currentCli?.aceptacion_varios_propietarios
            || (Array.isArray(currentCli?.copropietarios) && currentCli.copropietarios.length > 0);
        if (copropietarios !== undefined && variosPermitidos) updates.copropietarios = fundirCopropietarios(copropietarios, currentCli?.copropietarios || []);
        
        if (currentCli?.contacto_es_partner) {
            // Persona de contacto = el partner: no se pisa. Lo tecleado es del titular.
            if (email !== undefined) updates.email = email;
            if (telefono !== undefined) updates.tlf = telefono;
        } else if (currentCli?.notificaciones_contacto_activas) {
            if (email !== undefined) updates.persona_contacto_email = email;
            if (telefono !== undefined) updates.persona_contacto_tlf = telefono;
        } else {
            if (email !== undefined) updates.email = email;
            if (telefono !== undefined) updates.tlf = telefono;
        }

        const { error: updErr } = await supabase.from('clientes').update(normalizeCliente(updates)).eq('id_cliente', opp.cliente_id);

        if (updErr) return res.status(500).json({ error: 'Error al actualizar datos del cliente' });

        res.json({ success: true });
    } catch (e) {
        console.error('Error PATCH /public/datos:', e);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Extrae la extensión de un nombre, tomando el último punto. Si no hay punto, infiere desde mimeType.
function inferExtension(originalName, mimeType) {
    const name = String(originalName || '');
    const lastDot = name.lastIndexOf('.');
    if (lastDot >= 0 && lastDot < name.length - 1) {
        const ext = name.substring(lastDot + 1).toLowerCase().replace(/[^a-z0-9]/g, '');
        if (ext) return ext;
    }
    const mt = String(mimeType || '').toLowerCase();
    if (mt.includes('jpeg') || mt.includes('jpg')) return 'jpg';
    if (mt.includes('png')) return 'png';
    if (mt.includes('webp')) return 'webp';
    if (mt.includes('heic')) return 'heic';
    if (mt.includes('heif')) return 'heif';
    if (mt.includes('pdf')) return 'pdf';
    if (mt.includes('mp4')) return 'mp4';
    return 'jpg';
}

// POST /api/public/upload-docs/:id
// Body multipart:
//   files: file[]
//   canonical_names (opcional): JSON string array — un nombre canónico por fichero (alineado por índice).
//     Si se proporciona para el fichero i, el backend lo guarda con ese nombre (+ extensión inferida).
//     Si no, conserva el nombre original.
router.post('/upload-docs/:id', upload.array('files', 50), async (req, res) => {
    try {
        const paramId = req.params.id;
        const id = await resolveOportunidadId(paramId); // id_oportunidad

        const files = req.files;

        if (!files || files.length === 0) {
            return res.status(400).json({ error: 'No se han recibido archivos' });
        }

        // Parseo defensivo de canonical_names (puede venir como JSON string o como array)
        let canonicalNames = [];
        if (req.body.canonical_names) {
            try {
                const raw = req.body.canonical_names;
                canonicalNames = Array.isArray(raw) ? raw : JSON.parse(raw);
                if (!Array.isArray(canonicalNames)) canonicalNames = [];
            } catch (e) {
                console.warn('[Upload] canonical_names inválido, se ignora:', e.message);
                canonicalNames = [];
            }
        }

        // 1. Buscar la oportunidad para obtener la carpeta de Drive
        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select('id, datos_calculo')
            .eq('id_oportunidad', id)
            .maybeSingle();

        if (oppErr || !opp) {
            return res.status(404).json({ error: 'Oportunidad no encontrada' });
        }

        const driveFolderId = opp.datos_calculo?.drive_folder_id || opp.datos_calculo?.inputs?.drive_folder_id;

        if (!driveFolderId) {
            console.error(`[Upload] Oportunidad ${id} no tiene carpeta de Drive vinculada.`);
            return res.status(500).json({ error: 'La oportunidad no tiene una carpeta de Drive configurada. Contacta con soporte.' });
        }

        // 2. Asegurar que existe la subcarpeta "12. DOCUMENTOS PARA CEE"
        console.log(`[Upload] Preparando subcarpeta en ${driveFolderId}...`);
        const subfolderId = await driveService.getOrCreateSubfolder(driveFolderId, "12. DOCUMENTOS PARA CEE");

        // 3. Resolver nombres finales con DOS fuentes:
        //    a) canonical_names[i] (campo body, parseado arriba) — prioridad alta
        //    b) file.originalname si ya empieza por FOTO_ (frontend lo renombró vía Content-Disposition)
        //    c) file.originalname tal cual (sin convención canónica)
        const resolveFileName = (file, i) => {
            const canonical = (canonicalNames[i] || '').trim();
            if (canonical) {
                const hasExt = /\.[a-z0-9]{2,5}$/i.test(canonical);
                if (hasExt) return canonical;
                const ext = inferExtension(file.originalname, file.mimetype);
                return `${canonical}.${ext}`;
            }
            return file.originalname;
        };

        // Log de diagnóstico para detectar problemas de parseo de canonical_names
        const finalNames = files.map((f, i) => resolveFileName(f, i));
        console.log(`[Upload] id=${id} canonical_names=${JSON.stringify(canonicalNames)} originalnames=${JSON.stringify(files.map(f => f.originalname))} finalnames=${JSON.stringify(finalNames)}`);

        // 4. Dedup: para cada fichero cuyo nombre final empiece por FOTO_ (canónico, vengan
        //    de canonical_names o de Content-Disposition), borrar versiones previas del mismo slot.
        await Promise.all(finalNames.map(async (finalName) => {
            if (!/^FOTO_/i.test(finalName)) return;
            const baseNoExt = finalName.replace(/\.[a-z0-9]{2,5}$/i, '');
            const existing = await driveService.listFilesByPrefix(subfolderId, baseNoExt);
            await Promise.all(existing.map(async (f) => {
                const fBase = f.name.replace(/\.[a-z0-9]{2,5}$/i, '');
                if (fBase.toUpperCase() === baseNoExt.toUpperCase()) {
                    console.log(`[Upload] Reemplazando archivo previo del slot: ${f.name} (${f.id})`);
                    await driveService.deleteFile(f.id);
                }
            }));
        }));

        // 5. Subir archivos en paralelo a Drive con el nombre resuelto
        const uploadPromises = files.map((file, i) => {
            return driveService.saveFileToFolder(
                subfolderId,
                finalNames[i],
                file.mimetype,
                file.buffer
            );
        });

        const results = await Promise.all(uploadPromises);
        const successCount = results.filter(r => r && r.id).length;

        console.log(`[Upload] Éxito: ${successCount}/${files.length} archivos subidos a Drive.`);

        if (successCount === 0) {
            return res.status(500).json({ error: 'Error al subir los archivos a Google Drive' });
        }

        res.json({
            success: true,
            message: `${successCount} archivos subidos correctamente.`,
            count: successCount
        });

        // Aviso al staff (agrupado). Esta pantalla sube TODO de golpe, así que la
        // ventana solo sirve para fusionarlo con lo que llegue por /subir-docs.
        // Se agrupa por nombre canónico (FOTO_CALDERA_ANTES_2 → FOTO_CALDERA_ANTES).
        const porSlot = new Map();
        finalNames.forEach((n, i) => {
            if (!results[i]?.id) return; // solo lo que se subió de verdad
            const base = String(n).replace(/\.[a-z0-9]{2,5}$/i, '').replace(/_\d+$/, '');
            porSlot.set(base, (porSlot.get(base) || 0) + 1);
        });
        for (const [base, n] of porSlot) {
            uploadNotifier.registrarSubida({
                oportunidadUuid: opp.id,
                slotKey: base,
                slotLabel: /^FOTO_/i.test(base) ? base.replace(/^FOTO_/i, '').replace(/_/g, ' ').toLowerCase() : base,
                subidoPor: 'cliente',
                cantidad: n,
            });
        }

    } catch (e) {
        console.error('Error public upload docs:', e);
        res.status(500).json({ error: 'Error interno al procesar la subida' });
    }
});

// ===========================================================================
// FLUJO /reforma — subida guiada por slots con enlace único + token
// ===========================================================================

// GET /api/public/reforma-thumb/:uuid/:driveId?token=&sz=400
// Proxy de miniatura: el navegador NO puede hotlinkear las URLs de Drive
// (lh3/thumbnail) de forma fiable desde la app, pero el backend sí. Servimos la
// imagen desde nuestro propio origen → el navegador siempre la carga. Cacheable.
/**
 * La miniatura de un fichero de Drive, pedida por el servidor (el navegador no
 * puede hotlinkear las de Drive de forma fiable, regla 18). Con `bytesSiNo`, si
 * Drive no da miniatura se devuelven los bytes originales (solo para imágenes).
 */
async function miniaturaDeDrive(driveId, size = '400', { bytesSiNo = true } = {}) {
    const tryFetch = async (url) => {
        try {
            const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 9000, maxRedirects: 5, validateStatus: s => s === 200 });
            return { buf: Buffer.from(r.data), type: r.headers['content-type'] || 'image/jpeg' };
        } catch { return null; }
    };
    let img = await tryFetch(`https://lh3.googleusercontent.com/d/${driveId}=w${size}`);
    if (!img) img = await tryFetch(`https://drive.google.com/thumbnail?id=${driveId}&sz=w${size}`);
    if (!img && bytesSiNo) {
        // Último recurso: bytes originales por la API de Drive (autenticada)
        const buf = await driveService.getFileContent(driveId);
        if (buf) img = { buf, type: 'image/jpeg' };
    }
    return img;
}

router.get('/reforma-thumb/:uuid/:driveId', async (req, res) => {
    try {
        const { uuid, driveId } = req.params;
        const { token, sz } = req.query;
        // Solo el token, no `datos_calculo` entero: esta ruta se pide una vez por foto.
        const { data: opp, error } = await supabase
            .from('oportunidades').select('upload_token:datos_calculo->>upload_token').eq('id', uuid).maybeSingle();
        if (error) return res.status(503).end();
        if (!opp || !token || opp.upload_token !== token) return res.status(403).end();
        // El token vale para ESTA obra: solo se sirve un fichero suyo (en su
        // `reforma_uploads` o colgando de su carpeta de Drive, regla 20). Fuente única
        // con la app del instalador: utils/ficheroDeLaObra.js.
        if (!(await esFicheroDeLaObra(uuid, driveId))) return res.status(404).end();

        const size = /^\d+$/.test(String(sz)) ? String(sz) : '400';
        const img = await miniaturaDeDrive(driveId, size);
        if (!img) return res.status(404).end();
        res.set('Content-Type', img.type);
        res.set('Cache-Control', 'private, max-age=86400');
        return res.send(img.buf);
    } catch (e) {
        console.error('[reforma-thumb]', e.message);
        return res.status(e instanceof BdNoDisponible ? 503 : 500).end();
    }
});

// GET /api/public/reforma-docs/:uuid?token= → valida token y devuelve slots+estado
router.get('/reforma-docs/:uuid', async (req, res) => {
    try {
        const { uuid } = req.params;
        const { token } = req.query;
        const { data: opp } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, referencia_cliente, datos_calculo')
            .eq('id', uuid)
            .maybeSingle();
        if (!opp) return res.status(404).json({ error: 'Solicitud no encontrada' });
        if (!token || opp.datos_calculo?.upload_token !== token) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        // Vista unificada (checklist + estado por foto + miniaturas + flag aceptada).
        // `audience: 'cliente'` → en un expediente en curso no se le enseñan los
        // apartados prescindibles (vídeos, planos, "Otros", CEE posterior).
        // Salvo lo que se le haya PEDIDO en el enlace (`?need=`): eso se enseña siempre.
        const pedidos = String(req.query.need || '').split(',').map(s => s.trim()).filter(Boolean);
        return res.json(await reformaUploadService.buildDocsView(opp, { audience: 'cliente', pedidos }));
    } catch (e) {
        console.error('Error reforma-docs GET:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/public/reforma-docs/:uuid/fin-obra?token=
// El cliente/instalador comunica que la obra está TERMINADA desde el enlace de
// subida (el mensaje del CEE inicial se lo pide, pero hasta ahora no había dónde
// pulsar). Avisa al staff y deja fecha en el expediente.
// OJO: se declara ANTES de '/:uuid/:slot' o Express lo tomaría por un slot.
router.post('/reforma-docs/:uuid/fin-obra', requireAuth, async (req, res) => {
    try {
        const { uuid } = req.params;
        const { token } = req.query;
        const { data: opp } = await supabase
            .from('oportunidades')
            .select('id, upload_token:datos_calculo->>upload_token')
            .eq('id', uuid)
            .maybeSingle();
        if (!opp) return res.status(404).json({ error: 'Solicitud no encontrada' });
        if (!isStaff(req) && (!token || opp.upload_token !== token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        const quien = req.body?.rol === 'instalador' ? 'instalador' : 'cliente';
        const comentario = String(req.body?.comentario || '').trim().slice(0, 300);

        // Anti-doble-pulsación: si ya se comunicó en las últimas 24 h, no volvemos
        // a molestar al grupo (el usuario ve el mismo acuse).
        const { data: exp } = await supabase
            .from('expedientes')
            .select('fin:documentacion->>fecha_fin_obra_comunicada')
            .eq('oportunidad_id', uuid)
            .maybeSingle();
        const yaAvisado = exp?.fin && (Date.now() - new Date(exp.fin).getTime()) < 24 * 60 * 60 * 1000;
        if (yaAvisado) return res.json({ success: true, ya_comunicado: true, at: exp.fin });

        res.json({ success: true, at: new Date().toISOString() });
        setImmediate(() => {
            uploadNotifier.notificarFinObra({ oportunidadUuid: uuid, quien, comentario })
                .catch(e => console.error('[Fin obra] notificación:', e.message));
        });
    } catch (e) {
        console.error('Error fin-obra:', e);
        if (!res.headersSent) res.status(500).json({ error: 'No se pudo registrar el fin de obra' });
    }
});

// ---------------------------------------------------------------------------
// JUSTIFICANTE DE TITULARIDAD BANCARIA desde el enlace de subida (/subir-docs).
// ---------------------------------------------------------------------------
// 26RES060FM_258 (04/12/2026): el contestador le pidió el justificante con el
// enlace de subida, que no tenía dónde ponerlo, y el cliente lo subió en «el
// depósito de la calefacción». Ahora la página tiene su propio apartado cuando
// el expediente no lo tiene, y se guarda por el ÚNICO camino del justificante
// (`justificanteCliente.subirJustificante`: carpeta raíz de Drive + enlace en
// `documentacion` + lectura), NUNCA en `reforma_uploads`.
// OJO: se declaran ANTES de '/:uuid/:slot' o Express tomaría «justificante» por un slot.

const CERRADOS_JUSTIFICANTE = new Set(['FINALIZADO', 'RECHAZADO']);

/** Credencial del enlace + el expediente de esa oportunidad. Devuelve `{ opp, exp }` o responde el error. */
async function expedienteDelEnlace(req, res) {
    const { uuid } = req.params;
    const { token } = req.query;
    const { data: opp } = await supabase
        .from('oportunidades')
        .select('id, cliente_id, upload_token:datos_calculo->>upload_token')
        .eq('id', uuid)
        .maybeSingle();
    if (!opp) { res.status(404).json({ error: 'Solicitud no encontrada' }); return null; }
    if (!isStaff(req) && (!token || opp.upload_token !== token)) {
        res.status(403).json({ error: 'Enlace inválido o caducado.' }); return null;
    }
    const { data: exps } = await supabase
        .from('expedientes')
        .select('id, numero_expediente, estado, cliente_id, oportunidad_id, link:documentacion->>justificante_titularidad_link')
        .eq('oportunidad_id', uuid)
        .order('created_at', { ascending: false })
        .limit(1);
    return { opp, exp: exps?.[0] || null };
}

// GET /api/public/reforma-docs/:uuid/justificante?token= → { aplica, falta }
// Solo «aplica» con un expediente abierto: en la oportunidad aún no se pide.
router.get('/reforma-docs/:uuid/justificante', requireAuth, async (req, res) => {
    try {
        const r = await expedienteDelEnlace(req, res);
        if (!r) return;
        const aplica = !!r.exp && !CERRADOS_JUSTIFICANTE.has(r.exp.estado);
        return res.json({ aplica, falta: aplica && !r.exp.link });
    } catch (e) {
        console.error('Error reforma-docs justificante GET:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/public/reforma-docs/:uuid/justificante?token= (campo `justificante`, PDF o foto)
router.post('/reforma-docs/:uuid/justificante', requireAuth, upload.single('justificante'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });
        const mime = String(req.file.mimetype || '');
        if (mime !== 'application/pdf' && !mime.startsWith('image/')) {
            return res.status(400).json({ error: 'Sube el justificante en PDF o como foto.' });
        }
        const r = await expedienteDelEnlace(req, res);
        if (!r) return;
        const { opp, exp } = r;
        if (!exp || CERRADOS_JUSTIFICANTE.has(exp.estado)) {
            return res.status(409).json({ error: 'Este expediente no admite ya el justificante por aquí. Escríbenos, por favor.' });
        }
        const { carpetaDeOportunidad, subirJustificante } = require('../services/justificanteCliente');
        const driveFolderId = await carpetaDeOportunidad(opp.id);
        if (!driveFolderId) return res.status(409).json({ error: 'No hemos podido guardarlo. Escríbenos, por favor.' });

        await subirJustificante({
            driveFolderId,
            expedientes: [exp],
            clienteId: exp.cliente_id || opp.cliente_id || null,
            base64: req.file.buffer.toString('base64'),
            mimeType: mime,
            usuario: isStaff(req) ? (req.user?.email || 'staff') : 'cliente (enlace de subida)',
        });

        // Aviso al staff, agrupado con el resto de lo que suba en esta tanda.
        uploadNotifier.registrarSubida({
            oportunidadUuid: opp.id,
            slotKey: 'JUSTIFICANTE_TITULARIDAD',
            slotLabel: 'Justificante de titularidad bancaria',
            subidoPor: isStaff(req) ? 'admin' : 'cliente',
        });
        return res.json({ success: true });
    } catch (e) {
        console.error('Error reforma-docs justificante POST:', e);
        if (!res.headersSent) res.status(e.status || 500).json({ error: 'No se ha podido guardar el justificante. Inténtalo de nuevo.' });
    }
});

// ---------------------------------------------------------------------------
// SUBIDA DE DOCUMENTACIÓN — un fichero o una tanda, por el MISMO camino.
// ---------------------------------------------------------------------------
// `/:slot`       sube UN fichero (contrato de siempre: lo usan los navegadores
//                que aún no se han refrescado y cualquier integración externa).
// `/:slot/batch` sube VARIOS de una vez, que es el caso normal cuando alguien
//                suelta media carpeta del móvil sobre un apartado.
//
// Los dos delegan en `subirFicherosASlot`, que es quien decide el nombre en
// Drive y escribe en `reforma_uploads`: si cada ruta lo resolviera por su
// cuenta, la misma foto acabaría con un nombre distinto según por dónde entre.
//
// requireAuth es NO bloqueante: si hay sesión (admin/instalador) marca
// `subido_por` en consecuencia; si solo hay token (cliente), 'cliente'.

/** Comprueba credencial y slot. Devuelve `{ opp, slotDef }` o responde el error. */
async function resolverDestinoSubida(req, res) {
    const { uuid, slot } = req.params;
    const { token } = req.query;
    const { data: opp } = await supabase
        .from('oportunidades')
        .select('id, id_oportunidad, datos_calculo')
        .eq('id', uuid)
        .maybeSingle();
    if (!opp) { res.status(404).json({ error: 'Solicitud no encontrada' }); return null; }
    // El token es la credencial del canal PÚBLICO (cliente/instalador por enlace).
    // Una sesión interna (ADMIN/TRABAJADOR) vale igual: el gestor de fotos del
    // Anexo Fotográfico sube por aquí sin tener que pedir antes el token.
    if (!isStaff(req) && (!token || opp.datos_calculo?.upload_token !== token)) {
        res.status(403).json({ error: 'Enlace inválido o caducado.' }); return null;
    }
    // MISMO checklist que ve el cliente: con el alcance del expediente resuelto.
    // Si la vista poda un apartado (ACS fuera de alcance, CEE inicial ya
    // registrado…), aquí tampoco es un destino válido.
    const checklist = await reformaUploadService.checklistForOportunidad(opp);
    const slotDef = checklist.find(s => s.key === slot);
    if (!slotDef) { res.status(400).json({ error: 'Tipo de documento no válido' }); return null; }
    return { opp, slotDef };
}

/** `ventanas` llega del formulario como JSON: ['V3','V4',…], una por fichero. */
function leerVentanasPorFichero(txt) {
    if (!txt) return null;
    try {
        const arr = JSON.parse(String(txt));
        return Array.isArray(arr) ? arr.slice(0, 60).map(x => String(x || '')) : null;
    } catch { return null; }
}

/** Quién sube, para el sello `subido_por` de cada foto. */
function quienSube(req) {
    return req.user ? (req.user.rol_nombre === 'ADMIN' ? 'admin' : 'instalador') : 'cliente';
}

/**
 * Lo que pasa DESPUÉS de que el fichero esté en Drive: avisar al staff, reflejar
 * el RITE en el expediente y dar de alta (y leer) las facturas. Nada de esto
 * puede hacer fallar la subida — el fichero ya está guardado.
 */
function efectosPostSubida({ req, uuid, slotDef, subidas, label }) {
    const slot = slotDef.key;
    for (const s of subidas) {
        // Aviso al staff: se agrupa en una ventana de silencio (el enlace sube foto
        // a foto) y sale UN resumen por tanda. No avisa si lo sube el propio staff.
        uploadNotifier.registrarSubida({
            oportunidadUuid: uuid,
            slotKey: slot,
            slotLabel: slotDef.named && label ? `${slotDef.label}: ${label}` : slotDef.label,
            fase: slotDef.fase || null,
            // Cualquier subida desde dentro (ADMIN o TRABAJADOR) no genera aviso:
            // `quienSube` marca 'instalador' a un TRABAJADOR y avisaría en falso.
            subidoPor: isStaff(req) ? 'admin' : quienSube(req),
        });
        // RITE unificado: si es el Certificado RITE, refleja el enlace en el expediente
        // (cert_rite_drive_link) para que Documentación, CIFO y el agente lo vean.
        if (slot === 'DOC_RITE') reformaUploadService.syncRiteToExpediente(uuid, s.link);
        // FACTURAS unificadas: crea la entrada en documentacion.facturas del expediente.
        if (slot === 'DOC_FACTURAS') {
            reformaUploadService.addFacturaToExpediente(uuid, s.link, s.driveId);
            // …y la LEE en segundo plano para que la fila no llegue al admin con el
            // nº, la fecha y el importe en blanco. El cliente no espera ni lo ve:
            // la respuesta ya se está devolviendo. Ver services/facturaAutoOcr.
            const f = s.file;
            setImmediate(() => {
                facturaAutoOcr.leerYCompletar({
                    oportunidadId: uuid,
                    driveId: s.driveId,
                    buffer: f.buffer,
                    originalname: f.originalname,
                    mimetype: f.mimetype,
                }).catch(e => console.warn('[facturaAutoOcr] subida pública:', e.message));
            });
        }
    }
}

// PATCH /api/public/reforma-docs/:uuid/ventanas?token= → nombre de una ventana,
// o de qué ventana es una foto. Lo usan el cliente (enlace), el instalador y el
// panel interno (con sesión, sin token), igual que la subida. Ver
// reformaUploadService.actualizarVentanas y frontend .../docs/logic/ventanasObra.js.
router.patch('/reforma-docs/:uuid/ventanas', requireAuth, async (req, res) => {
    try {
        const { uuid } = req.params;
        const { data: opp } = await supabase
            .from('oportunidades')
            .select('id, datos_calculo')
            .eq('id', uuid)
            .maybeSingle();
        if (!opp) return res.status(404).json({ error: 'Solicitud no encontrada' });
        const token = req.query.token;
        if (!isStaff(req) && (!token || opp.datos_calculo?.upload_token !== token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }
        const r = await reformaUploadService.actualizarVentanas(opp.id, opp.datos_calculo || {}, req.body || {});
        if (!r.ok) return res.status(400).json({ error: r.error });
        return res.json(r);
    } catch (e) {
        console.error('Error reforma-docs ventanas:', e);
        res.status(500).json({ error: 'No se pudo guardar.' });
    }
});

// POST /api/public/reforma-docs/:uuid/:slot?token= → sube 1 fichero al slot
router.post('/reforma-docs/:uuid/:slot', requireAuth, uploadDocsSingle, async (req, res) => {
    try {
        const { uuid, slot } = req.params;
        if (!req.file) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });
        const destino = await resolverDestinoSubida(req, res);
        if (!destino) return;
        const { opp, slotDef } = destino;

        const label = (req.body?.label || '').toString().trim() || null;
        const dc = opp.datos_calculo || {};
        const prev = Array.isArray(dc.reforma_uploads?.[slot]) ? dc.reforma_uploads[slot] : [];
        const { subidas, fallidas } = await reformaUploadService.subirFicherosASlot({
            oportunidadUuid: uuid,
            datosCalculo: dc,
            slotDef,
            archivos: [req.file],
            label,
            subidoPor: quienSube(req),
            ventana: { ventana: req.body?.ventana, nombre: req.body?.ventanaNombre },
        });
        if (!subidas.length) {
            return res.status(500).json({ error: fallidas[0]?.error || 'Error al subir a Google Drive' });
        }
        efectosPostSubida({ req, uuid, slotDef, subidas, label });

        const s = subidas[0];
        return res.json({
            success: true, slot, name: s.name, link: s.link,
            label: s.label, driveId: s.driveId, thumb: s.thumb,
            ventana: s.ventana, ventana_nombre: s.ventana_nombre,
            estado: 'subida', count: (slotDef.multiple ? prev.length + 1 : 1)
        });
    } catch (e) {
        console.error('Error reforma-docs POST:', e);
        res.status(500).json({ error: 'Error interno al subir el archivo' });
    }
});

// POST /api/public/reforma-docs/:uuid/:slot/batch?token= → sube VARIOS al slot
router.post('/reforma-docs/:uuid/:slot/batch', requireAuth, uploadDocsArray, async (req, res) => {
    try {
        const { uuid, slot } = req.params;
        const archivos = req.files || [];
        if (!archivos.length) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });
        const destino = await resolverDestinoSubida(req, res);
        if (!destino) return;
        const { opp, slotDef } = destino;

        const label = (req.body?.label || '').toString().trim() || null;
        const { subidas, fallidas } = await reformaUploadService.subirFicherosASlot({
            oportunidadUuid: uuid,
            datosCalculo: opp.datos_calculo || {},
            slotDef,
            archivos,
            label,
            subidoPor: quienSube(req),
            // De qué ventana son (solo en los apartados de ventanas; si no, se ignora).
            ventana: { ventana: req.body?.ventana, nombre: req.body?.ventanaNombre },
            // …o una distinta para cada foto («Subir todas a la vez» del antes).
            ventanasPorFichero: leerVentanasPorFichero(req.body?.ventanas),
        });
        efectosPostSubida({ req, uuid, slotDef, subidas, label });

        // Ninguna ha entrado: es un error de verdad y se dice como tal. Con alguna
        // dentro se responde 200 con el parcial — lo que ya está subido no puede
        // presentarse como si no hubiera pasado nada.
        if (!subidas.length) {
            return res.status(500).json({ error: fallidas[0]?.error || 'No se pudo subir ningún archivo.' });
        }
        return res.json({
            success: true, slot,
            items: subidas.map(({ file, ...resto }) => resto),
            fallidas,
        });
    } catch (e) {
        console.error('Error reforma-docs BATCH:', e);
        res.status(500).json({ error: 'Error interno al subir los archivos' });
    }
});

/**
 * ¿Se puede borrar este fichero desde el enlace de ESTA obra y ESTE apartado?
 * Devuelve `{ driveId }` (el fichero a borrar; null si solo está apuntado en la BD) o
 * null si no es suyo → 404 sin tocar nada.
 *
 * Es suyo si:
 *   · está apuntado en `reforma_uploads[slot]` de esta obra (por `driveId`, o por
 *     nombre si no llega) — el mismo criterio que el DELETE de la app del instalador;
 *   · o, porque Drive manda (regla 20) y el gestor enseña también lo que está en Drive
 *     y no en la BD, es un fichero de la subcarpeta de ESTA obra que corresponde a ESTE
 *     apartado por su nombre (`fileBelongsToSlot`; en «Otros existentes», cualquier
 *     fichero suelto de la subcarpeta, que es lo que ese cajón enseña).
 */
async function ficheroBorrableDelApartado({ dc, slot, list, driveId, name }) {
    const enLista = list.find(it => (driveId ? it?.driveId === driveId : (name && it?.name === name)));
    if (enLista && (driveId || enLista.driveId)) return { driveId: driveId || enLista.driveId };

    const folderId = dc.drive_folder_id || dc.inputs?.drive_folder_id;
    if (!folderId) return enLista ? { driveId: null } : null;
    const esFacturas = slot === 'DOC_FACTURAS';
    const subName = esFacturas ? reformaUploadService.SUBCARPETA_FACTURAS : reformaUploadService.SUBCARPETA_DOCS;
    const subId = esFacturas
        ? await driveService.findSubfolderByNameNormalized(folderId, subName)
        : await driveService.findSubfolderByName(folderId, subName);
    if (!subId) return enLista ? { driveId: null } : null;
    const deEsteApartado = (nombre) => !!enLista || slot === 'OTROS_EXISTENTES' || reformaUploadService.fileBelongsToSlot(nombre, slot);

    if (driveId) {
        const meta = await driveService.getFileMetadata(driveId, 'id, name, mimeType, parents');
        const ok = meta && (meta.parents || []).includes(subId)
            && meta.mimeType !== 'application/vnd.google-apps.folder'
            && deEsteApartado(meta.name);
        return ok ? { driveId } : null;
    }
    // Solo nombre (navegadores antiguos): se busca en la subcarpeta de ESTA obra.
    if (!deEsteApartado(name)) return null;
    const fid = await driveService.findFileByName(subId, name);
    if (fid) return { driveId: fid };
    return enLista ? { driveId: null } : null;
}

// DELETE /api/public/reforma-docs/:uuid/:slot?token=&name= → borra un fichero del slot
router.delete('/reforma-docs/:uuid/:slot', async (req, res) => {
    try {
        const { uuid, slot } = req.params;
        const { token, name, driveId } = req.query;
        if (!name && !driveId) return res.status(400).json({ error: 'Falta el identificador del archivo' });

        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select('id, datos_calculo')
            .eq('id', uuid)
            .maybeSingle();
        if (oppErr) return res.status(503).json({ error: 'No hemos podido comprobarlo ahora. Inténtalo en un momento.' });
        if (!opp) return res.status(404).json({ error: 'Solicitud no encontrada' });
        if (!token || opp.datos_calculo?.upload_token !== token) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        const dc = opp.datos_calculo || {};
        const list = Array.isArray(dc.reforma_uploads?.[slot]) ? dc.reforma_uploads[slot] : [];

        // El token vale para ESTA obra y ESTE apartado: solo se borra un fichero que es
        // suyo. Antes se borraba en Drive cualquier `driveId` que llegara.
        const objetivo = await ficheroBorrableDelApartado({ dc, slot, list, driveId, name });
        if (!objetivo) return res.status(404).json({ error: 'Archivo no encontrado' });

        try {
            if (objetivo.driveId) await driveService.deleteFile(objetivo.driveId);
        } catch (dErr) { console.warn('[Reforma] DELETE drive:', dErr.message); }

        // Filtrar la entrada de la BD por driveId (preferente) o por nombre
        const remaining = list.filter(it => (driveId ? it.driveId !== driveId : it.name !== name));

        // Escritura ATÓMICA por slot
        const { error: rpcErr } = await supabase.rpc('reforma_replace_slot', {
            p_id: uuid, p_slot: slot, p_array: remaining
        });
        if (rpcErr) {
            console.error('[Reforma] rpc reforma_replace_slot (delete):', rpcErr.message);
            return res.status(500).json({ error: 'No se pudo borrar el archivo.' });
        }

        // RITE unificado: al borrar el Certificado RITE, refleja el cambio en el
        // expediente (queda el siguiente si lo hubiera, o se limpia el campo).
        if (slot === 'DOC_RITE') reformaUploadService.syncRiteToExpediente(uuid, remaining[0]?.link || null);
        // FACTURAS unificadas: al borrar una factura del popup, quítala del expediente.
        if (slot === 'DOC_FACTURAS') {
            reformaUploadService.removeFacturaFromExpediente(uuid, objetivo.driveId);
        }

        return res.json({ success: true, slot, count: remaining.length, estado: remaining.length ? 'subida' : 'pendiente' });
    } catch (e) {
        console.error('Error reforma-docs DELETE:', e);
        res.status(500).json({ error: 'Error interno al borrar el archivo' });
    }
});

// ─── SUBIDA PÚBLICA DEL CEE REGISTRADO POR EL CERTIFICADOR ────────────────────
// Popup "similar al de fotos" con los slots del CEE (.xml/.cex/pdf firmado/
// registro/etiqueta). El enlace se envía en el "visto bueno" (approve-cee):
// una vez presentado en Industria, el certificador sube aquí el CEE registrado.
// Token = firma HMAC stateless (ceeUploadService.ceeUploadSignature).

// GET /api/public/cee-upload/:expedienteId?token=&phase=inicial|final → estado + slots
router.get('/cee-upload/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { token, phase } = req.query;
        const ph = phase === 'final' ? 'final' : 'inicial';
        if (!ceeUploadService.ceeUploadSignatureValid(expedienteId, ph, token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        const { data: exp } = await supabase.from('expedientes').select('*').eq('id', expedienteId).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const driveFolderId = await ceeUploadService.resolveDriveFolderId(exp);
        const current = driveFolderId ? await ceeUploadService.scanCeeSection(driveFolderId, ph) : {};

        let cliente = '';
        if (exp.cliente_id) {
            const { data: cli } = await supabase.from('clientes')
                .select('nombre_razon_social, apellidos').eq('id_cliente', exp.cliente_id).maybeSingle();
            if (cli) cliente = `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim();
        }

        res.json({
            numero_expediente: exp.numero_expediente || expedienteId,
            phase: ph,
            phaseLabel: ph === 'final' ? 'CEE Final' : 'CEE Inicial',
            cliente,
            registrado: (exp.seguimiento?.[ph === 'final' ? 'cee_final' : 'cee_inicial']) === 'REGISTRADO',
            slots: ceeUploadService.CEE_SLOTS.map(s => ({
                id: s.id, label: s.label, accept: s.accept, current: current[s.id] || null
            })),
        });
    } catch (e) {
        console.error('[cee-upload GET]', e.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/public/cee-prerevision/:expedienteId?token=&phase= → la REVISIÓN
// PREVIA de lo que el técnico acaba de subir por su enlace. Es la misma que ve
// dentro de la app (`revisionTecnico.preRevisar`): el juicio de la lupa de Fran,
// guardado donde siempre, pero devolviendo solo la parte del técnico.
// ⚠️ Prefijo propio y no `/cee-upload/:id/…`: colgando de ahí, la ruta de subida
// `/:slot` la tomaría por un tipo de documento.
// El enlace no caduca y cada revisión baja ficheros y llama al motor: dentro de
// una ventana corta se devuelve la última en vez de rehacerla (`frenar`).
router.post('/cee-prerevision/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { token, phase } = req.query;
        const ph = phase === 'final' ? 'final' : 'inicial';
        if (!ceeUploadService.ceeUploadSignatureValid(expedienteId, ph, token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }
        const { preRevisar } = require('../services/cee/revisionTecnico');
        const out = await preRevisar({ id: expedienteId, fase: ph, usuario: 'al subir · enlace del técnico', frenar: true });
        res.json(out);
    } catch (e) {
        console.error('[cee-prerevision]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'No se ha podido revisar ahora mismo. Tu fichero sí se ha guardado.' });
    }
});

// POST /api/public/cee-upload/:expedienteId/:slot?token=&phase= → sube 1 fichero
// La subida (y el hito del REGISTRO) vive en `services/cee/subidaCeePublica.js`:
// la comparte con el enlace de quien PRESENTA el certificado. Con el XML, el
// servidor hace además el PDF oficial (`pdfDelXml`); si el XML no valida, 422 con
// sus `motivos` y no se guarda.
router.post('/cee-upload/:expedienteId/:slot', uploadDocsSingle, async (req, res) => {
    try {
        const { expedienteId, slot } = req.params;
        const { token, phase } = req.query;
        const ph = phase === 'final' ? 'final' : 'inicial';
        if (!ceeUploadService.ceeUploadSignatureValid(expedienteId, ph, token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }
        const { subirCae } = require('../services/cee/subidaCeePublica');
        res.json(await subirCae({
            expedienteId, fase: ph, slot, buffer: req.file?.buffer, mimetype: req.file?.mimetype, pdfDelXml: true,
        }));
    } catch (e) {
        console.error('[cee-upload POST]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno al subir el archivo', ...(e.motivos ? { codigo: e.codigo, motivos: e.motivos } : {}) });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// PRESENTAR EL CEE — la página del certificador (/presentar-cee/:id)
// ---------------------------------------------------------------------------
// Lo que le queda al técnico cuando Brokergy le da el visto bueno: FIRMAR el
// certificado y PRESENTARLO en el Registro. Las dos cosas se hacían fuera de la
// app, y de ahí salían los dos fallos que esto corrige — la fecha de firma
// equivocada y el recuadro puesto a ojo. Ver `services/ceeFirmaService.js`.
//
// Usan el MISMO token que /subir-cee (`ceeUploadSignature`): es el mismo técnico,
// el mismo expediente y la misma fase, y así el enlace del visto bueno vale para
// todo sin repartir dos secretos distintos.
// ═══════════════════════════════════════════════════════════════════════════

function tokenCeeValido(req, res) {
    const { expedienteId } = req.params;
    const ph = req.query.phase === 'final' ? 'final' : 'inicial';
    if (!ceeUploadService.ceeUploadSignatureValid(expedienteId, ph, req.query.token)) {
        res.status(403).json({ error: 'Enlace inválido o caducado.' });
        return null;
    }
    return ph;
}

// GET /api/public/cee-firma/:expedienteId?token=&phase= → qué le queda por hacer
router.get('/cee-firma/:expedienteId', async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        const ceeFirmaService = require('../services/ceeFirmaService');
        res.json(await ceeFirmaService.estadoFirma(req.params.expedienteId, ph));
    } catch (e) {
        console.error('[cee-firma GET]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno' });
    }
});

// GET /api/public/cee-firma/:expedienteId/pdf?token=&phase= → el PDF a firmar
router.get('/cee-firma/:expedienteId/pdf', async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        const ceeFirmaService = require('../services/ceeFirmaService');
        const { pdf } = await ceeFirmaService.pdfParaFirmar(req.params.expedienteId, ph);
        res.json({ pdf });
    } catch (e) {
        console.error('[cee-firma/pdf]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno' });
    }
});

// POST /api/public/cee-firma/:expedienteId?token=&phase= → guarda el certificado
// (venga firmado desde aquí o subido ya firmado desde su propio Autofirma) y
// devuelve lo que declara su firma.
router.post('/cee-firma/:expedienteId', uploadDocsSingle, async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        if (!req.file?.buffer?.length) return res.status(400).json({ error: 'No llegó ningún fichero.' });
        const ceeFirmaService = require('../services/ceeFirmaService');
        const out = await ceeFirmaService.guardarCertificado(
            req.params.expedienteId, ph, req.file.buffer,
            { mimeType: req.file.mimetype || 'application/pdf' }
        );
        res.json(out);
    } catch (e) {
        console.error('[cee-firma POST]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno' });
    }
});

// GET /api/public/cee-firma/:expedienteId/borrador?token=&phase= → el Paso 2.
// El MISMO borrador que ve el equipo interno: no expone nada nuevo —el NIF, el
// teléfono y la dirección del cliente ya viajan en el encargo— y es quien
// presenta el que necesita tenerlo delante.
router.get('/cee-firma/:expedienteId/borrador-cee', async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        res.json(await borradorCeeService.componer('expediente', req.params.expedienteId, ph));
    } catch (e) {
        console.error('[cee-firma/borrador]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno' });
    }
});

// GET /api/public/cee-firma/:expedienteId/borrador-cee/pdf?token=&phase= → el borrador
// en PDF. En la vía pública no vale `/api/pdf/generate`, que pide sesión.
router.get('/cee-firma/:expedienteId/borrador-cee/pdf', async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        const doc = await require('../services/borradorCeeService').pdf('expediente', req.params.expedienteId, ph);
        if (!doc) return res.status(404).json({ error: 'No hay borrador para este registro.' });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${doc.filename.replace(/[^\x20-\x7E]/g, '_')}"`);
        res.send(doc.buffer);
    } catch (e) {
        console.error('[cee-firma/borrador pdf]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno' });
    }
});

// GET /api/public/cee-firma/:expedienteId/fichero?token=&phase=&doc= → uno de los
// cuatro documentos que se anexan, ya renombrado con el NIF del titular delante.
router.get('/cee-firma/:expedienteId/borrador-cee/fichero', async (req, res) => {
    const ph = tokenCeeValido(req, res);
    if (!ph) return;
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const { buffer, filename, mimeType } =
            await borradorCeeService.fichero('expediente', req.params.expedienteId, ph, req.query.doc);
        res.setHeader('Content-Type', mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition',
            `attachment; filename="${filename.replace(/[^\x20-\x7E]/g, '_')}"; `
            + `filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.send(buffer);
    } catch (e) {
        console.error('[cee-firma/fichero]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error descargando el fichero' });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// PRESENTAR EL CEE — la página de quien PRESENTA (/presentar/:negocio/:id)
// ---------------------------------------------------------------------------
// Una persona de fuera, sin cuenta, a la que se le encarga presentar el CEE en
// el Registro (services/presentacionCeeService.js). Token revocable: un nonce en
// `cee.presentacion[fase]`. Solo ve el borrador y los TRES ficheros (.cex, .xml y
// PDF firmado): ni un importe. `:negocio` es 'cae' o 'cee'.
// ═══════════════════════════════════════════════════════════════════════════

function errorPresentacion(res, e, etiqueta) {
    if (!e.status || e.status >= 500) console.error(`[presentar ${etiqueta}]`, e.message);
    res.status(e.status || 500).json({ error: e.status ? e.message : 'Error interno' });
}

const descargaComo = (filename) => `attachment; filename="${String(filename).replace(/[^\x20-\x7E]/g, '_')}"; `
    + `filename*=UTF-8''${encodeURIComponent(filename)}`;

// La BANDEJA: todo lo pendiente de quien presenta. Prefijo propio para no
// confundirse con `/presentar/:negocio/:id`.
router.get('/presentar-pendientes', async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        res.json(await svc.bandejaPublica(req.query.token));
    } catch (e) { errorPresentacion(res, e, 'bandeja'); }
});

router.get('/presentar/:negocio/:id', async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        res.json(await svc.vistaPublica(req.params.negocio, req.params.id, req.query.fase, req.query.token));
    } catch (e) { errorPresentacion(res, e, 'vista'); }
});

// El MISMO popup del borrador que usa el equipo (BorradorCeeModal) llama a
// `${apiBase}/${id}/borrador-cee`, `…/borrador-cee/fichero` y `…/borrador-cee/pdf`.
router.get('/presentar/:negocio/:id/borrador-cee', async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        res.json(await svc.borradorPublico(req.params.negocio, req.params.id, req.query.fase, req.query.token));
    } catch (e) { errorPresentacion(res, e, 'borrador'); }
});

router.get('/presentar/:negocio/:id/borrador-cee/pdf', async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        const doc = await svc.borradorPdfPublico(req.params.negocio, req.params.id, req.query.fase, req.query.token);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', descargaComo(doc.filename));
        res.send(doc.buffer);
    } catch (e) { errorPresentacion(res, e, 'borrador pdf'); }
});

router.get('/presentar/:negocio/:id/borrador-cee/fichero', async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        const { buffer, filename, mimeType } = await svc.ficheroPublico(
            req.params.negocio, req.params.id, req.query.fase, req.query.token, req.query.doc);
        res.setHeader('Content-Type', mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', descargaComo(filename));
        res.send(buffer);
    } catch (e) { errorPresentacion(res, e, 'fichero'); }
});

// Lo que devuelve la sede: `tipo` = 'registro' (cierra la fase) | 'tasa'.
router.post('/presentar/:negocio/:id/devuelto', uploadDocsSingle, async (req, res) => {
    try {
        const svc = require('../services/presentacionCeeService');
        const nombreOriginal = req.file?.originalname
            ? Buffer.from(req.file.originalname, 'latin1').toString('utf8') : '';
        res.json(await svc.subirDevuelto(req.params.negocio, req.params.id, req.query.fase, req.query.token, {
            tipo: req.body?.tipo || req.query.tipo,
            buffer: req.file?.buffer, mimetype: req.file?.mimetype, nombreOriginal,
        }));
    } catch (e) { errorPresentacion(res, e, 'devuelto'); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ACUSE DEL ENCARGO — CEE contratados sueltos
// ---------------------------------------------------------------------------
// El técnico contesta desde el email o el WhatsApp: lo cojo / no puedo. Sin esto
// solo se sabía llamándole por teléfono a los diez días, con el expediente
// parado y nadie enterado.
//
// Es PÚBLICA a propósito (el técnico no tiene por qué estar logueado para decir
// que no puede) y va protegida por el token de un solo uso de `cee.ack_token`.
// ═══════════════════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════════════════
// OFERTA DE CEE — el cliente la ve y la acepta en /aceptar-cee/:token
// ---------------------------------------------------------------------------
// Gemelo pequeño de /firma/:id de la propuesta CAE: completa su ficha y, al
// aceptar, nace el expediente {AAAA}CEE_{n}. El token (32 hex) es el acceso; la
// vista no enseña nada interno (ni partner, ni historial). Ver ceeOfertaService.
// ═══════════════════════════════════════════════════════════════════════════
router.get('/oferta-cee/:token', async (req, res) => {
    try {
        const svc = require('../services/ceeOfertaService');
        const o = await svc.cargarPorToken(req.params.token);
        if (!o) return res.status(404).json({ error: 'Esta oferta no existe o el enlace no es correcto.' });
        svc.marcarVisto(o);
        res.json(await svc.vistaPublica(o));
    } catch (err) {
        console.error('[oferta-cee vista]', err.message);
        res.status(500).json({ error: 'No se pudo cargar la oferta.' });
    }
});

router.get('/oferta-cee/:token/pdf', async (req, res) => {
    try {
        const svc = require('../services/ceeOfertaService');
        const o = await svc.cargarPorToken(req.params.token);
        if (!o) return res.status(404).json({ error: 'Esta oferta no existe.' });
        const { buffer, filename } = await svc.pdfDe(o);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
        res.send(buffer);
    } catch (err) {
        console.error('[oferta-cee pdf]', err.message);
        res.status(500).json({ error: 'No se pudo preparar el PDF.' });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// DOCUMENTACIÓN DEL CEE DIRECTO — fachada, patios, vídeo, planos
// ---------------------------------------------------------------------------
// Gemelas de /reforma-docs y /reforma-thumb (CAE) sobre `cee_directos`, con el
// `portal_token` del expediente. Mismas formas de respuesta: las pinta el MISMO
// DocsManager (ver ceeDirectoDocsService).
// ═══════════════════════════════════════════════════════════════════════════
async function ceeDirectoConToken(req, res) {
    const docs = require('../services/ceeDirectoDocsService');
    const row = await require('../services/ceeDirectoService').cargar(req.params.id);
    if (!row) { res.status(404).json({ error: 'Expediente no encontrado' }); return null; }
    if (!docs.tokenValido(row, req.query.token)) { res.status(403).json({ error: 'Enlace inválido o caducado.' }); return null; }
    return row;
}

router.get('/cee-directo-docs/:id', async (req, res) => {
    try {
        const row = await ceeDirectoConToken(req, res); if (!row) return;
        // `conPago`: el enlace es del CLIENTE (o del equipo), que sí ve su justificante de pago.
        res.json(await require('../services/ceeDirectoDocsService').vista(row, { need: req.query.need || null, conPago: true }));
    } catch (e) {
        console.error('[cee-directo-docs GET]', e.message);
        res.status(500).json({ error: 'No se pudo cargar la documentación.' });
    }
});

router.post('/cee-directo-docs/:id/:slot/batch', requireAuth, uploadDocsArray, async (req, res) => {
    try {
        const row = await ceeDirectoConToken(req, res); if (!row) return;
        const archivos = req.files || [];
        if (!archivos.length) return res.status(400).json({ error: 'No se ha recibido ningún archivo.' });
        const { subidas, fallidas } = await require('../services/ceeDirectoDocsService').subir(row, req.params.slot, archivos, {
            label: req.body?.label || null,
            subidoPor: isStaff(req) ? 'admin' : 'cliente',
        });
        if (!subidas.length) return res.status(500).json({ error: fallidas[0]?.error || 'No se pudo subir ningún archivo.', fallidas });
        // El justificante de pago y la factura de la instalación mueven el
        // procedimiento del encargo: aviso al equipo con el siguiente gesto.
        require('../services/ceeDirectoProceso').alSubirCliente(row.id, req.params.slot,
            subidas.map(s => ({ name: s.name, link: s.link })), { porEquipo: isStaff(req) });
        res.json({
            success: true, slot: req.params.slot, fallidas,
            items: subidas.map(({ file, ...it }) => it), // eslint-disable-line no-unused-vars
        });
    } catch (e) {
        console.error('[cee-directo-docs batch]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error al subir.' });
    }
});

router.delete('/cee-directo-docs/:id/:slot', async (req, res) => {
    try {
        const row = await ceeDirectoConToken(req, res); if (!row) return;
        const { name, driveId } = req.query;
        if (!name && !driveId) return res.status(400).json({ error: 'Falta el identificador del archivo' });
        await require('../services/ceeDirectoDocsService').borrar(row, req.params.slot, { name, driveId });
        res.json({ success: true });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message || 'No se pudo borrar el archivo.' });
    }
});

// Miniatura por proxy (mismo origen), igual que /reforma-thumb.
router.get('/cee-directo-thumb/:id/:driveId', async (req, res) => {
    try {
        const row = await ceeDirectoConToken(req, res); if (!row) return;
        const { driveId } = req.params;
        const size = /^\d+$/.test(String(req.query.sz)) ? String(req.query.sz) : '400';
        const tryFetch = async (url) => {
            try {
                const r = await axios.get(url, { responseType: 'arraybuffer', timeout: 9000, maxRedirects: 5, validateStatus: s => s === 200 });
                return { buf: Buffer.from(r.data), type: r.headers['content-type'] || 'image/jpeg' };
            } catch { return null; }
        };
        let img = await tryFetch(`https://lh3.googleusercontent.com/d/${driveId}=w${size}`);
        if (!img) img = await tryFetch(`https://drive.google.com/thumbnail?id=${driveId}&sz=w${size}`);
        if (!img) {
            const buf = await driveService.getFileContent(driveId);
            if (!buf) return res.status(404).end();
            img = { buf, type: 'image/jpeg' };
        }
        res.set('Content-Type', img.type);
        res.set('Cache-Control', 'private, max-age=86400');
        res.send(img.buf);
    } catch (e) {
        console.error('[cee-directo-thumb]', e.message);
        res.status(500).end();
    }
});

// El cliente ha terminado con las fotos (o las deja para luego): se le manda la
// confirmación de la aceptación, con el enlace si falta algo por adjuntar.
router.post('/oferta-cee/:token/terminar', express.json(), async (req, res) => {
    try {
        const r = await require('../services/ceeOfertaService').confirmarAlCliente(req.params.token, { motivo: 'cliente' });
        res.json(r);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo completar.' });
    }
});

router.post('/oferta-cee/:token/aceptar', express.json(), async (req, res) => {
    try {
        const svc = require('../services/ceeOfertaService');
        res.json(await svc.aceptar(req.params.token, req.body || {}));
    } catch (err) {
        console.error('[oferta-cee aceptar]', err.message);
        res.status(err.status || 500).json({ error: err.status ? err.message : 'No se pudo registrar la aceptación. Inténtalo de nuevo en unos minutos.' });
    }
});

// GET /api/public/cee-ack/:id?token=  → datos para pintar la página
router.get('/cee-ack/:id', async (req, res) => {
    try {
        const ceeAck = require('../services/ceeDirectoAck');
        const r = await ceeAck.leer(req.params.id, req.query.token);
        if (!r.ok) {
            return res.status(r.motivo === 'YA_CONTESTADO' ? 409 : 403).json({
                error: r.motivo === 'YA_CONTESTADO'
                    ? 'Ya nos diste tu respuesta a este encargo. Gracias.'
                    : 'Este enlace ya no es válido. Puede que se haya enviado un encargo más reciente.',
                motivo: r.motivo
            });
        }
        res.json(r.datos);
    } catch (e) {
        console.error('[cee-ack GET]', e.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/public/cee-ack/:id  { token, respuesta: 'acepta'|'rechaza', motivo? }
router.post('/cee-ack/:id', async (req, res) => {
    try {
        const ceeAck = require('../services/ceeDirectoAck');
        const { token, respuesta, motivo } = req.body || {};
        if (respuesta !== 'acepta' && respuesta !== 'rechaza') {
            return res.status(400).json({ error: 'Respuesta no válida' });
        }

        const r = await ceeAck.responder(req.params.id, token, { respuesta, motivo });
        if (!r.ok) {
            return res.status(r.motivo === 'YA_CONTESTADO' ? 409 : 403).json({
                error: r.motivo === 'YA_CONTESTADO'
                    ? 'Ya nos diste tu respuesta a este encargo. Gracias.'
                    : 'Este enlace ya no es válido.',
                motivo: r.motivo
            });
        }

        // El aviso al equipo va FUERA de la respuesta: el técnico ya ha contestado
        // y no puede quedarse esperando a que salga un WhatsApp.
        setImmediate(async () => {
            try {
                const svcCee = require('../services/ceeDirectoService');
                const row = await svcCee.cargar(req.params.id);
                const num = row?.numero_expediente || req.params.id;
                const APP = process.env.FRONTEND_URL || 'https://app.brokergy.es';
                const enlace = `${APP}/?cee=${row.id}`;

                let texto;
                if (r.respuesta === 'acepta') {
                    texto = `✅ *${r.certNombre}* ha ACEPTADO el encargo de ${num}.\n\n${enlace}`;
                } else {
                    // Al rechazo se le acompañan candidatos: el aviso sirve para
                    // decidir, no solo para enterarse. Sin ellos hay que entrar,
                    // abrir el desplegable y acordarse de a quién no ofrecérselo.
                    const sug = await require('../services/ceeDirectoAck').sugerirCertificadores(row, 3);
                    const lista = sug.length
                        ? `\n\nPuedes probar con:\n${sug.map(c => `· ${c.razon_social || c.acronimo}${c.abiertos ? ` (${c.abiertos} abiertos)` : ' (sin carga)'}`).join('\n')}`
                        : '';
                    texto = `⚠️ *${r.certNombre}* NO puede coger ${num}.\n\nEl expediente vuelve a *pendiente de encargar* y se le ha retirado como técnico.${lista}\n\nReasígnalo aquí:\n${enlace}`;
                }

                const wa = process.env.WHATSAPP_ADMIN_CHAT;
                if (wa) await require('../services/whatsappService').sendText(wa, texto);
                if (process.env.ADMIN_EMAIL) {
                    await require('../services/emailService').sendMail({
                        to: process.env.ADMIN_EMAIL,
                        subject: `${num} — ${r.respuesta === 'acepta' ? 'encargo aceptado' : 'el técnico NO puede'}`,
                        text: texto.replace(/\*/g, ''),
                        html: `<pre style="font-family:inherit;white-space:pre-wrap">${texto.replace(/\*/g, '')}</pre>`
                    });
                }
            } catch (e) { console.error('[cee-ack aviso]', e.message); }
        });

        res.json({ ok: true, respuesta: r.respuesta });
    } catch (e) {
        console.error('[cee-ack POST]', e.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// ═══════════════════════════════════════════════════════════════════════════
// Subida del CEE registrado — CEE contratados SUELTOS (tabla cee_directos)
// ---------------------------------------------------------------------------
// Gemelo de /cee-upload de arriba. Existe porque el visto bueno de un CEE
// directo manda al certificador el enlace `/subir-cee-directo/:id`, y sin estas
// dos rutas ese enlace sería un 404 en el móvil del técnico. La página que lo
// pinta es la MISMA (SubirCeeView), montada con otro endpoint.
//
// La firma HMAC lleva un prefijo distinto al del CAE ('cee-directo-upload:'):
// los dos ids son UUID, y sin esa separación una firma válida en un negocio
// abriría la puerta del otro.
// ═══════════════════════════════════════════════════════════════════════════

// GET /api/public/cee-directo-upload/:id?token=&phase=inicial|final
router.get('/cee-directo-upload/:id', async (req, res) => {
    try {
        const ceeDirectoUploads = require('../services/ceeDirectoUploadService');
        const svcCeeDirecto = require('../services/ceeDirectoService');
        const { id } = req.params;
        const { token, phase } = req.query;
        const ph = phase === 'final' ? 'final' : 'inicial';
        if (!ceeDirectoUploads.uploadSignatureValid(id, ph, token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        const row = await svcCeeDirecto.cargar(id);
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });

        const current = await ceeDirectoUploads.scanSection(row, ph);
        const cli = row.cliente;

        res.json({
            numero_expediente: row.numero_expediente,
            phase: ph,
            // En un encargo de un solo certificado no se le llama "inicial": el
            // técnico no tiene que preguntarse dónde está el final.
            phaseLabel: ceeDirectoUploads.sectionLabel(row, ph) === 'CEE' ? 'CEE' : (ph === 'final' ? 'CEE Final' : 'CEE Inicial'),
            cliente: cli ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() : '',
            registrado: (row.seguimiento?.[ph === 'final' ? 'cee_final' : 'cee_inicial']) === 'REGISTRADO',
            slots: ceeDirectoUploads.CEE_SLOTS.map(sl => ({
                id: sl.id, label: sl.label, accept: sl.accept, current: current[sl.id] || null
            })),
        });
    } catch (e) {
        console.error('[cee-directo-upload GET]', e.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/public/cee-directo-upload/:id/:slot?token=&phase=
// Misma subida que la del CAE, en `services/cee/subidaCeePublica.js`.
router.post('/cee-directo-upload/:id/:slot', uploadDocsSingle, async (req, res) => {
    try {
        const ceeDirectoUploads = require('../services/ceeDirectoUploadService');
        const { id, slot } = req.params;
        const { token, phase } = req.query;
        const ph = phase === 'final' ? 'final' : 'inicial';
        if (!ceeDirectoUploads.uploadSignatureValid(id, ph, token)) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }
        const { subirCeeDirecto } = require('../services/cee/subidaCeePublica');
        res.json(await subirCeeDirecto({
            id, fase: ph, slot, buffer: req.file?.buffer, mimetype: req.file?.mimetype, pdfDelXml: true,
        }));
    } catch (e) {
        console.error('[cee-directo-upload POST]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'Error interno al subir el archivo', ...(e.motivos ? { codigo: e.codigo, motivos: e.motivos } : {}) });
    }
});

// POST /api/public/reforma-docs/:uuid/:slot/merge-pdf?token=
// Une las imágenes subidas en un slot (p.ej. las páginas fotografiadas del CEE
// existente) en un ÚNICO PDF (una imagen por página), lo sube a Drive con el
// nombre canónico {slot}.pdf y elimina las fotos sueltas. Idempotente: si se
// vuelve a pulsar, regenera el PDF con las imágenes que haya en ese momento.
// requireAuth NO bloqueante: marca subido_por (admin/instalador) o 'cliente' por token.
router.post('/reforma-docs/:uuid/:slot/merge-pdf', requireAuth, async (req, res) => {
    try {
        const { uuid, slot } = req.params;
        const { token } = req.query;

        const { data: opp } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, datos_calculo')
            .eq('id', uuid)
            .maybeSingle();
        if (!opp) return res.status(404).json({ error: 'Solicitud no encontrada' });
        if (!token || opp.datos_calculo?.upload_token !== token) {
            return res.status(403).json({ error: 'Enlace inválido o caducado.' });
        }

        const dc = opp.datos_calculo || {};
        const checklist = await reformaUploadService.checklistForOportunidad(opp);
        const slotDef = checklist.find(s => s.key === slot);
        if (!slotDef) return res.status(400).json({ error: 'Tipo de documento no válido' });
        if (!slotDef.mergePdf) return res.status(400).json({ error: 'Este apartado no admite unir fotos en un PDF.' });

        // Fuente de verdad = Drive (regla nº 20). Listar las imágenes del slot en
        // "12. DOCUMENTOS PARA CEE" y ordenarlas por su sufijo numérico (_1, _2…).
        const folderId = await reformaUploadService.ensureDriveFolder(uuid);
        const subId = await driveService.getOrCreateSubfolder(folderId, reformaUploadService.SUBCARPETA_DOCS);
        const driveFiles = await driveService.listFiles(subId);
        const IMG_EXT = /\.(jpe?g|png|gif|webp|heic|heif|bmp|tiff?)$/i;
        const isImg = (f) => (f.mimeType || '').startsWith('image/') || IMG_EXT.test(f.name || '');
        const images = driveFiles
            .filter(f => reformaUploadService.fileBelongsToSlot(f.name, slot) && isImg(f))
            .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es', { numeric: true }));

        if (images.length < 1) {
            return res.status(400).json({ error: 'No hay fotos que unir en este apartado.' });
        }

        // Descargar y construir el PDF (una imagen por página).
        const buffers = [];
        for (const f of images) {
            // eslint-disable-next-line no-await-in-loop
            const buf = await driveService.getFileContent(f.id);
            if (buf && buf.length) buffers.push({ name: f.name, buffer: buf });
        }
        const { pdf, added, skipped } = await imagesToPdf(buffers);
        if (added === 0) {
            return res.status(422).json({ error: 'No pudimos leer las fotos (formato no compatible). Súbelas en JPG o PNG, o sube directamente el PDF.' });
        }

        // Subir el PDF unificado con nombre canónico (slot único → sin sufijo)
        const canonicalPdf = `${slot}.pdf`;
        const saved = await driveService.saveFileToFolder(subId, canonicalPdf, 'application/pdf', pdf);
        if (!saved?.id) return res.status(500).json({ error: 'No se pudo guardar el PDF en Drive.' });

        // Borrar las imágenes recién unidas + cualquier PDF canónico previo (re-merge),
        // pero nunca el que acabamos de subir.
        const toDelete = driveFiles.filter(f =>
            (reformaUploadService.fileBelongsToSlot(f.name, slot) && isImg(f)) ||
            (f.name === canonicalPdf && f.id !== saved.id)
        );
        await Promise.all(toDelete.map(f => driveService.deleteFile(f.id)
            .catch(e => console.warn('[Merge] borrar', f.name, e.message))));

        // Actualizar reforma_uploads del slot: conservar lo que NO hemos borrado + el nuevo PDF.
        const deletedSet = new Set(toDelete.map(f => f.id));
        const prev = Array.isArray(dc.reforma_uploads?.[slot]) ? dc.reforma_uploads[slot] : [];
        const kept = prev.filter(it => it.driveId && !deletedSet.has(it.driveId) && it.driveId !== saved.id);
        const subidoPor = req.user ? (req.user.rol_nombre === 'ADMIN' ? 'admin' : 'instalador') : 'cliente';
        const pdfEntry = {
            name: canonicalPdf, link: saved.link, driveId: saved.id, mimeType: 'application/pdf',
            at: new Date().toISOString(), estado: 'subida', subido_por: subidoPor, motivo: null
        };
        const { error: rpcErr } = await supabase.rpc('reforma_replace_slot', {
            p_id: uuid, p_slot: slot, p_array: [...kept, pdfEntry]
        });
        if (rpcErr) console.warn('[Merge] reforma_replace_slot:', rpcErr.message);

        return res.json({
            success: true, slot, name: canonicalPdf, link: saved.link, driveId: saved.id,
            pages: added, skipped,
            message: skipped > 0
                ? `Unidas ${added} foto(s) en un PDF. ${skipped} no se pudieron incluir (formato no compatible).`
                : `Unidas ${added} foto(s) en un único PDF.`
        });
    } catch (e) {
        console.error('Error reforma-docs merge-pdf:', e);
        res.status(500).json({ error: 'Error interno al unir las fotos en un PDF' });
    }
});

/**
 * Escanea la carpeta "12. DOCUMENTOS PARA CEE" buscando las fotos pre-cargadas
 * y devuelve su contenido en base64 para el Anexo Fotográfico.
 *
 * Matching por slot EXACTO o con sufijo numérico `_N` (vía fileBelongsToSlot), NO por
 * prefijo suelto. Así `FOTO_UNIDAD_EXTERIOR` no captura `FOTO_UNIDAD_EXTERIOR_PLACA*`.
 * Devuelve TODAS las fotos de cada slot: `photos[slot] = [{ name, data(base64) }, ...]`.
 *  - Nombres canónicos exactos: `FOTO_CALDERA_ANTES.jpeg`
 *  - Variantes con sufijo numérico: `FOTO_UNIDAD_EXTERIOR_1.jpg`, `FOTO_UNIDAD_EXTERIOR_2.jpg`
 *
 * Param opcional `?slots=KEY1,KEY2,...` para añadir/restringir slots a escanear.
 */
router.get('/scan-photos/:id', async (req, res) => {
    const { id: paramId } = req.params;
    try {
        const id = await resolveOportunidadId(paramId);

        const { data: opp, error: oppErr } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id_oportunidad', id)
            .maybeSingle();

        if (oppErr || !opp) {
            return res.status(404).json({ error: 'Oportunidad no encontrada' });
        }

        const driveFolderId = opp.datos_calculo?.drive_folder_id || opp.datos_calculo?.inputs?.drive_folder_id;
        if (!driveFolderId) return res.json({ success: true, photos: {} });

        const subfolderId = await driveService.findSubfolderByName(driveFolderId, "12. DOCUMENTOS PARA CEE");
        if (!subfolderId) return res.json({ success: true, photos: {} });

        // Slots por defecto (legacy + nuevos canónicos para los 6 huecos del Anexo Fotográfico)
        const DEFAULT_SLOTS = [
            'FOTO_CALDERA_ANTES',
            'FOTO_PLACA_CALDERA_ANTES',
            'FOTO_UNIDAD_EXTERIOR',
            'FOTO_UNIDAD_EXTERIOR_PLACA',
            'FOTO_UNIDAD_INTERIOR',
            'FOTO_UNIDAD_INTERIOR_PLACA'
        ];
        const extraSlots = String(req.query.slots || '')
            .split(',').map(s => s.trim()).filter(Boolean);
        const targetSlots = [...new Set([...DEFAULT_SLOTS, ...extraSlots])];

        const foundPhotos = {};

        const extToMime = (filename) => {
            const lastDot = filename.lastIndexOf('.');
            const ext = lastDot >= 0 ? filename.substring(lastDot + 1).toLowerCase() : '';
            const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp', heic: 'image/heic', heif: 'image/heif' };
            return map[ext] || 'image/jpeg';
        };

        // Búsqueda paralela por slot. Por cada slot devolvemos TODAS sus fotos como ARRAY.
        // Filtramos con fileBelongsToSlot (nombre exacto o sufijo _N) para evitar el cruce
        // por prefijo: FOTO_UNIDAD_EXTERIOR NO debe capturar FOTO_UNIDAD_EXTERIOR_PLACA*.
        await Promise.all(targetSlots.map(async (slot) => {
            try {
                const candidates = await driveService.listFilesByPrefix(subfolderId, slot);
                const matches = (candidates || [])
                    .filter(f => reformaUploadService.fileBelongsToSlot(f.name, slot))
                    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'es', { numeric: true }));
                if (!matches.length) return;
                const photos = [];
                for (const file of matches) {
                    // eslint-disable-next-line no-await-in-loop
                    const buffer = await driveService.getFileContent(file.id);
                    if (!buffer) continue;
                    let mimeType = file.mimeType;
                    if (!mimeType || !mimeType.startsWith('image/')) mimeType = extToMime(file.name);
                    photos.push({ name: file.name, data: `data:${mimeType};base64,${buffer.toString('base64')}` });
                }
                if (photos.length) {
                    console.log(`[ScanPhotos] Slot ${slot} -> ${photos.length} foto(s): ${matches.map(m => m.name).join(', ')}`);
                    foundPhotos[slot] = photos;
                }
            } catch (slotErr) {
                console.warn(`[ScanPhotos] Error procesando slot ${slot}:`, slotErr.message);
            }
        }));

        // Respuesta: photos[slot] = [{ name, data }, ...] (array; antes era un único objeto).
        res.json({ success: true, photos: foundPhotos });

    } catch (e) {
        console.error('Error scanning photos from Drive:', e);
        res.status(500).json({ error: 'Error al escanear fotos en Drive' });
    }
});

/**
 * GET /api/public/anexo-photos/:id
 * Fotos del Anexo Fotográfico, DINÁMICAS: una entrada por concepto que REALMENTE
 * tiene imagen en Drive (un concepto sin foto no aparece). En orden antes→después.
 *
 * Fuente única: los conceptos salen de buildDocChecklist(datos_calculo) (mismas
 * etiquetas/orden que el popup). Se incluyen los de la fase DESPUÉS (las actuaciones:
 * unidad exterior, placas, depósito ACS, caldera desmontada…) + el equipo de ANTES
 * (caldera, placa de caldera, ACS previo) para documentar el estado inicial. Se
 * omiten vídeos, documentos y catch-alls "otros". Imágenes en base64 listas para PDF.
 *
 * Además de los conceptos CON foto, devuelve los que el expediente ESPERA y aún
 * están vacíos (`pendientes`) y el catálogo de apartados añadibles
 * (`addableConcepts`): el gestor de fotos del Anexo pinta esos huecos para poder
 * subir la foto que falta directamente a su slot de Drive, en vez de obligar a
 * inventarse un "campo personalizado" que nunca llega a Drive.
 *
 * Respuesta: { success, oportunidad_id, groups: [{ key, label, fase, photos }],
 *              pendientes: [{ key, label, fase }], addableConcepts }
 */
router.get('/anexo-photos/:id', async (req, res) => {
    try {
        const id = await resolveOportunidadId(req.params.id);
        const { data: opp, error } = await supabase
            .from('oportunidades')
            .select('id, datos_calculo')
            .eq('id_oportunidad', id)
            .maybeSingle();
        if (error || !opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        // Con el alcance del expediente resuelto: el Anexo no puede seguir
        // listando como "pendiente" una foto de ACS en un expediente sin ACS, ni
        // los apartados de envolvente en una ficha que no los contempla. Mismo
        // criterio que el popup de documentación.
        const { datosCalculo: dc } = await docsAlcance.enriquecer(opp);

        // Recopilación centralizada (misma lógica que usa la generación automática
        // server-side del anexo, en anexoFotograficoService).
        const { groups } = await anexoFotograficoService.collectPhotoGroups(dc);

        // Huecos: conceptos esperados por el alcance del expediente que aún no
        // tienen ninguna foto en "12. DOCUMENTOS PARA CEE".
        // `fullRes` viaja con cada concepto: dice al navegador si esa foto debe
        // subirse intacta (placas) o puede reducirla antes de enviarla.
        const conceptos = anexoFotograficoService.anexoConcepts(dc);
        const fullResDe = new Map(conceptos.map(c => [c.key, !!c.fullRes]));
        for (const g of groups) g.fullRes = fullResDe.get(g.key) === true;

        const conFoto = new Set(groups.map(g => g.key));
        const pendientes = conceptos
            .filter(c => !conFoto.has(c.key))
            .map(c => ({ key: c.key, label: c.label, fase: c.fase, fullRes: !!c.fullRes }));

        // Catálogo de apartados de obra que el admin puede activar (ventanas,
        // cubierta, fachada…) con su estado actual, igual que en DocsManager.
        const visibles = new Set(reformaUploadService.buildDocChecklist(dc).map(s => s.key));
        const addableConcepts = reformaUploadService.ADDABLE_CONCEPTS.map(c => ({
            id: c.id,
            label: c.label,
            slots: c.slots,
            shown: c.slots.some(k => visibles.has(k)),
        }));

        console.log(`[AnexoPhotos] ${id}: ${groups.length} concepto(s) con foto, ${pendientes.length} pendiente(s)`);
        res.json({ success: true, oportunidad_id: opp.id, groups, pendientes, addableConcepts });
    } catch (e) {
        console.error('[AnexoPhotos] error:', e);
        res.status(500).json({ error: 'Error al recopilar fotos del anexo' });
    }
});

/**
 * GET /api/public/cifo-upload/:expedienteId
 * Devuelve info básica del expediente para la página pública de subida del CIFO firmado.
 */
router.get('/cifo-upload/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, instalacion, documentacion, clientes!cliente_id(nombre_razon_social, apellidos)')
            .eq('id', expedienteId)
            .maybeSingle();

        if (error || !exp) {
            console.error('[CIFO upload info] Query error:', error);
            return res.status(404).json({ error: 'Expediente no encontrado' });
        }

        // Resolver nombre del instalador desde el JSONB instalacion.instalador_id
        let instaladorNombre = '—';
        const instaladorId = exp.instalacion?.instalador_id;
        if (instaladorId) {
            const { data: pres } = await supabase
                .from('prescriptores')
                .select('razon_social')
                .eq('id_empresa', instaladorId)
                .maybeSingle();
            if (pres?.razon_social) instaladorNombre = pres.razon_social;
        }

        // CIFO rechazado y todavía sin corregir: la página no ofrece la firma. Si no,
        // el instalador vuelve al enlace del email y firma otra vez el mismo PDF malo.
        const rechazo = rechazoBorrador(exp.documentacion || {}, 'cert_cifo');
        // El enlace suelto sigue vivo (viaja en mensajes ya enviados), así que tiene
        // que decir lo MISMO que /instalador/:id: si le hemos vuelto a pedir la
        // firma, aquí también se avisa de que la versión anterior queda anulada.
        const { estadoInstalador } = await loadInstaladorPendientes();
        const estCifo = estadoInstalador(exp.documentacion || {}).cifo;

        res.json({
            numero_expediente: exp.numero_expediente,
            cliente: [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—',
            instalador: instaladorNombre,
            refirma: estCifo.refirma,
            bloqueado: !!rechazo?.obsoleto,
            rechazo: rechazo ? { label: rechazo.label, motivo: rechazo.motivo, at: rechazo.at, preparando: rechazo.obsoleto } : null,
        });
    } catch (e) {
        console.error('[CIFO upload info] Error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

/**
 * GET /api/public/cifo-upload/:expedienteId/pdf
 * Devuelve el PDF BORRADOR del CIFO (documentacion.cert_cifo_drive_link) en base64
 * para que el instalador lo firme EN EL NAVEGADOR con Autofirma, sin descargarlo.
 */
router.get('/cifo-upload/:expedienteId/pdf', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, documentacion')
            .eq('id', expedienteId)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const draftLink = exp.documentacion?.cert_cifo_drive_link;
        if (!draftLink) return res.status(404).json({ error: 'Este expediente aún no tiene un CIFO generado para firmar' });

        // Mismo criterio que los anexos del cliente: mientras el CIFO rechazado no se
        // haya regenerado y reenviado no se sirve, ni siquiera desde una pestaña vieja.
        const rechazoCifo = rechazoBorrador(exp.documentacion || {}, 'cert_cifo');
        if (rechazoCifo?.obsoleto) {
            return res.status(409).json({
                error: 'Este certificado tenía un error y lo estamos corrigiendo. Te enviaremos la versión corregida para que la firmes.',
                motivo: rechazoCifo.motivo || null,
            });
        }

        const m = String(draftLink).match(/\/file\/d\/([A-Za-z0-9_-]+)/) || String(draftLink).match(/[?&]id=([A-Za-z0-9_-]+)/);
        const fileId = m ? m[1] : null;
        if (!fileId) return res.status(422).json({ error: 'No se pudo resolver el fichero del CIFO en Drive' });

        const { getFileContent } = require('../services/driveService');
        const buffer = await getFileContent(fileId);
        if (!buffer || !buffer.length) return res.status(502).json({ error: 'No se pudo descargar el CIFO desde Drive' });

        res.json({ pdf: Buffer.from(buffer).toString('base64') });
    } catch (e) {
        console.error('[cifo-upload/pdf] Error:', e);
        res.status(500).json({ error: 'Error interno al obtener el CIFO' });
    }
});

/**
 * POST /api/public/cifo-upload/:expedienteId
 * Recibe el PDF firmado del instalador, lo sube a Drive "6. ANEXOS CAE"
 * y guarda el link en expediente.documentacion.cifo_fdo_link.
 * Envía notificación al admin.
 */
router.post('/cifo-upload/:expedienteId', upload.single('cifo'), async (req, res) => {
    try {
        const { expedienteId } = req.params;

        if (!req.file) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });

        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, instalacion, clientes!cliente_id(nombre_razon_social, apellidos), oportunidades!oportunidad_id(datos_calculo)')
            .eq('id', expedienteId)
            .maybeSingle();

        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Resolver nombre del instalador desde el JSONB instalacion.instalador_id
        let instaladorNombre = '—';
        const instaladorId = exp.instalacion?.instalador_id;
        if (instaladorId) {
            const { data: pres } = await supabase
                .from('prescriptores')
                .select('razon_social')
                .eq('id_empresa', instaladorId)
                .maybeSingle();
            if (pres?.razon_social) instaladorNombre = pres.razon_social;
        }

        if (!exp.oportunidad_id) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });
        const driveFolderId = exp.oportunidades?.drive_folder_id || exp.oportunidades?.datos_calculo?.drive_folder_id || exp.oportunidades?.datos_calculo?.inputs?.drive_folder_id;
        if (!driveFolderId) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });

        const numexpte = exp.numero_expediente || expedienteId;
        const subfolderId = await driveService.getOrCreateSubfolder(driveFolderId, '6. ANEXOS CAE');
        const currentDoc = exp.documentacion || {};

        // ── VERSIONADO (requerimientos → re-firma) ────────────────────────────
        // Si YA había un CIFO firmado, se ARCHIVA el anterior en la subcarpeta "OLD"
        // y el nuevo se nombra `_rev{N}_fdo` (N = nº de versión). La 1ª firma va sin
        // sufijo (`_fdo`). Cubre: 1ª firma, re-firma por requerimiento y sucesivas.
        const prevSignedLink = currentDoc.cert_cifo_signed_link;
        // `cert_cifo_rev` se guarda como TEXTO (`set_expediente_doc_field`): «2», no 2.
        const prevRev = Number(currentDoc.cert_cifo_rev) || (prevSignedLink ? 1 : 0);
        let rev, fileName;
        if (prevSignedLink) {
            rev = prevRev + 1;
            fileName = `${numexpte} - Certificado_CIFO_rev${rev}_fdo.pdf`;
            const prevId = (String(prevSignedLink).match(/[-\w]{25,}/) || [])[0];
            if (prevId) {
                const prevName = `${numexpte} - Certificado_CIFO${prevRev > 1 ? `_rev${prevRev}` : ''}_fdo.pdf`;
                try { await driveService.archiveExistingToOld(subfolderId, prevId, prevName); }
                catch (e) { console.warn('[CIFO upload] no se pudo archivar el firmado anterior a OLD:', e.message); }
            }
        } else {
            rev = 1;
            fileName = `${numexpte} - Certificado_CIFO_fdo.pdf`;
        }

        const driveFile = await driveService.saveFileToFolder(subfolderId, fileName, req.file.mimetype, req.file.buffer);
        const fileLink = driveFile?.link || null;

        // Guardar link + versión (mismo campo cert_cifo_signed_link que usa DocumentacionModule).
        // Si el CIFO anterior ya estaba validado (verde), esta versión nueva lo devuelve
        // a ámbar: hay que revisarla y validarla para que sustituya a la de auditoría.
        // `cert_cifo_signed_at` sella CUÁNDO nos llegó esta firma y
        // `cert_cifo_refirma_at: null` cierra la petición de volver a firmar: si se
        // quedara puesta, la página seguiría pidiendo una firma que ya tenemos.
        //
        // Clave a clave con las RPC atómicas (regla 19), nunca `update({ documentacion })`
        // con la copia leída ANTES de subir a Drive: lo que otra ruta escribiera en esos
        // segundos se perdía. El enlace va el último. Ver utils/documentacionAtomica.js.
        await escribirSubidaEnDocumentacion(supabase, {
            expedienteId, oportunidadId: exp.oportunidad_id, docLeida: currentDoc,
            subidos: ['cert_cifo_signed_link'],
            quien: { usuario: instaladorNombre !== '—' ? instaladorNombre : 'INSTALADOR', origen: 'subida por el instalador' },
            campos: {
                cert_cifo_rev: rev,
                cert_cifo_signed_at: new Date().toISOString(),
                cert_cifo_refirma_at: null,
                cert_cifo_signed_link: fileLink,
            },
        });

        // Sin el enlace de Drive: esta respuesta la lee el instalador (regla 1).
        res.json({ success: true, rev });

        // Si contesta una INEXACTITUD abierta, va solo a su E{n} y al requerimiento.
        setImmediate(() => require('../services/inexactitudesLote')
            .colocarCorregidosExpediente(expedienteId, ['cert_cifo_signed_link']).catch(() => {}));

        // Notificaciones en background
        setImmediate(async () => {
            const instalador = instaladorNombre;
            const clienteNombre = [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—';
            const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
            const adminEmail = 'franciscojavier.moya.s2e2@gmail.com';

            const adminMsg = `✅ *CIFO firmado recibido*\nExpediente: *${numexpte}*\nInstalador: ${instalador}\nCliente: ${clienteNombre}${fileLink ? `\n\n🔗 ${fileLink}` : ''}`;

            try {
                if (adminPhone) await whatsappService.sendText(adminPhone, adminMsg);
            } catch (e) { console.error('[CIFO upload] WhatsApp notify error:', e.message); }

            try {
                await emailService.sendDocumentEmail({
                    to: adminEmail,
                    subject: `✅ CIFO firmado recibido — ${numexpte}`,
                    title: 'Nuevo CIFO firmado recibido',
                    message: `El instalador *${instalador}* ha subido el *Certificado CIFO firmado* del expediente *${numexpte}*.\n\nCliente: *${clienteNombre}*\n\nQueda pendiente de revisión por vuestra parte.`,
                    primaryLink: fileLink || null,
                    primaryLabel: '📄 Ver documento en Drive',
                    secondaryLink: `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${expedienteId}`,
                    secondaryLabel: '📂 Abrir expediente en la app',
                    pill: { tone: 'success', text: 'CIFO firmado', emoji: '✅' },
                });
            } catch (e) { console.error('[CIFO upload] Email notify error:', e.message); }
        });

    } catch (e) {
        console.error('[CIFO upload] Error:', e);
        res.status(500).json({ error: 'Error al procesar la subida', message: e.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// GET /api/public/instalador/:expedienteId
// ─────────────────────────────────────────────────────────────────────────────
// Lo que el INSTALADOR tiene pendiente en esta obra: firmar el CIFO y/o
// devolvernos la legalización RITE. Es lo que alimenta /instalador/:id, el
// enlace ÚNICO que va en el mensaje cuando se le mandan las dos cosas juntas.
//
// El cálculo NO se reimplementa aquí: sale de la misma función que usa el popup
// de envío de la app (logic/instaladorPendientes.js). Si divergieran, el mensaje
// prometería un documento que la página no pide — o al revés.
router.get('/instalador/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, instalacion, documentacion, clientes!cliente_id(nombre_razon_social, apellidos, direccion, codigo_postal, municipio, provincia)')
            .eq('id', expedienteId)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        let instaladorNombre = '—';
        const instaladorId = exp.instalacion?.instalador_id;
        if (instaladorId) {
            const { data: pres } = await supabase.from('prescriptores').select('razon_social').eq('id_empresa', instaladorId).maybeSingle();
            if (pres?.razon_social) instaladorNombre = pres.razon_social;
        }

        const { estadoInstalador } = await loadInstaladorPendientes();
        const doc = exp.documentacion || {};
        const est = estadoInstalador(doc);
        const rechazo = rechazoBorrador(doc, 'cert_cifo');

        const tareas = [];
        // El CIFO solo se ofrece si hay un borrador que firmar. Sin él, la página
        // pediría una firma sobre un documento que todavía no existe.
        if (est.cifo.borrador || est.cifo.firmado) {
            tareas.push({
                key: 'cifo',
                hecho: est.cifo.recibido,
                bloqueado: !!rechazo?.obsoleto,
                rechazo: rechazo ? { label: rechazo.label, motivo: rechazo.motivo, at: rechazo.at } : null,
                // Ya nos firmó una versión y le hemos pedido la firma otra vez: se
                // le dice, o la página parece estar pidiéndole algo que ya hizo.
                refirma: est.cifo.refirma,
                aviso: rechazo?.obsoleto
                    ? 'Lo estamos corrigiendo — te avisaremos'
                    : est.cifo.refirma
                        ? 'Ya nos firmaste una versión anterior. Este documento se ha actualizado y hay que firmarlo de nuevo.'
                        : null,
            });
        }
        // El RITE se le pide siempre: es suyo por definición. La memoria firmada
        // solo si alguna vez le mandamos una — si no, es un papel que no tiene.
        tareas.push({
            key: 'rite',
            hecho: est.rite.recibido,
            pide_memoria: est.rite.memoriaGenerada,
            memoria_subida: est.rite.memoriaRecibida,
            certificado_subido: est.rite.certificadoRecibido,
        });
        // Vía FM: la declaración responsable de la TIPOLOGÍA (punto 1), si su ficha
        // la pide y ya está generada. Se firma aquí mismo, como el CIFO.
        try {
            const fm = await fmParaFirmar(expedienteId, 'instalador');
            for (const d of fm.docs) tareas.push({ key: 'fm_decl', genera: d.genera, hecho: d.firmado, titulo: d.label });
        } catch (e) { console.warn('[instalador info] vía FM:', e.message); }

        // Dónde está la obra. Va aquí solo para que el instalador reconozca de qué
        // expediente le hablamos: la dirección de la INSTALACIÓN no es el domicilio
        // del cliente, salvo cuando el propio expediente declara `misma_direccion`
        // (mismo criterio que `buildInstalacionAddress`).
        const ins = exp.instalacion || {};
        const c = exp.clientes || {};
        const usaCliente = !ins.direccion || ins.misma_direccion === true || String(ins.misma_direccion).toUpperCase() === 'SI';
        const direccion = usaCliente
            ? [c.direccion, c.codigo_postal, c.municipio, c.provincia && `(${c.provincia})`].filter(Boolean).join(', ')
            : [ins.direccion, ins.codigo_postal, ins.municipio, ins.provincia && `(${ins.provincia})`].filter(Boolean).join(', ');

        res.json({
            numero_expediente: exp.numero_expediente,
            cliente: [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—',
            instalador: instaladorNombre,
            direccion: direccion || null,
            tareas,
        });
    } catch (e) {
        console.error('[instalador] Error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// ─── CONSEJO DE FACTURA: la página «Copiar el concepto» (Fran, 11/11/2026) ────
// GET /api/public/consejo-factura/:expedienteId?token=…
// El texto recomendado para la factura del instalador, con un botón para copiarlo.
// Sale del MISMO sitio que el WhatsApp y el email (utils/consejoFactura.js). Lleva
// el NIF del titular, así que no basta el UUID: se exige el `upload_token` de la
// oportunidad, el mismo del enlace de subida que ya tiene el instalador (/subir-docs).
// 403 sin token o con otro; 404 si no existe o es un RES080 (no hay consejo).
router.get('/consejo-factura/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const token = String(req.query.token || '');
        if (!token) return res.status(403).json({ error: 'Enlace no válido' });
        if (!/^[0-9a-f-]{36}$/i.test(expedienteId)) return res.status(404).json({ error: 'Expediente no encontrado' });
        const cf = require('../utils/consejoFactura');
        const r = await cf.cargarConsejoFactura(expedienteId);
        if (!r) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!r.token || r.token !== token) return res.status(403).json({ error: 'Enlace no válido' });
        if (!r.consejo) return res.status(404).json({ error: 'Esta obra no necesita texto recomendado para la factura' });
        // Si el instalador tiene su plantilla en la app, la página le ofrece hacer la
        // factura ahí mismo (/factura-obra, routes/facturaInstalador.js). Si no se puede
        // mirar, la página sale igual, sin ese botón.
        let facturaApp = null;
        let facturaWord = null; // su factura en Word pre-rellena, para descargar (18/11/2026)
        try {
            const plantilla = await require('../services/facturaInstaladorService').plantillaDe(r.instaladorId);
            if (plantilla) facturaApp = `/factura-obra/${expedienteId}?token=${encodeURIComponent(token)}`;
            if (plantilla?.word) facturaWord = `/api/public/factura-instalador/${expedienteId}/word?token=${encodeURIComponent(token)}`;
        } catch (e) { console.warn('[consejo-factura] plantilla:', e.message); }
        res.json({
            numero_expediente: r.consejo.numero_expediente,
            consejo: r.consejo,
            facturaApp,
            facturaWord,
            copiar: r.copiar,
            motivo: r.decision.motivo,
            correcciones: cf.correccionesPorFactura(r.decision, r.consejo),
        });
    } catch (e) {
        console.error('[consejo-factura] Error:', e);
        // BD caída: 503, nunca una página vacía con pinta de buena (regla 38).
        res.status(503).json({ error: 'No hemos podido cargar el texto. Inténtalo en un momento.' });
    }
});

// ─── Vía FM: la DECLARACIÓN DE LA TIPOLOGÍA que firma el instalador ──────────
// GET  /api/public/instalador/:id/fm-declaracion/pdf → { pdf } (base64), para firmar
// POST /api/public/instalador/:id/fm-declaracion     → el firmado (campo `documento`)
// El id del expediente (UUID) es el secreto del enlace, como /cifo-upload. Solo se
// sirve y se acepta si la ficha FM del expediente lo pide y el borrador existe.
router.get('/instalador/:expedienteId/fm-declaracion/pdf', async (req, res) => {
    try {
        const fm = await fmParaFirmar(req.params.expedienteId, 'instalador');
        const d = fm.docs[0];
        const fid = d?.drive_id || (String(d?.drive_link || '').match(/[-\w]{25,}/) || [])[0];
        if (!fid) return res.status(404).json({ error: 'Este expediente no tiene una declaración preparada para firmar' });
        const buf = await driveService.getFileContent(fid);
        if (!buf || !buf.length) return res.status(502).json({ error: 'No se pudo descargar el documento' });
        res.json({ pdf: Buffer.from(buf).toString('base64'), nombre: `${fm.exp.numero_expediente} - ${d.fichero}.pdf` });
    } catch (e) {
        console.error('[instalador fm-declaracion/pdf] Error:', e.message);
        res.status(e.status || 500).json({ error: 'Error interno al obtener el documento' });
    }
});

router.post('/instalador/:expedienteId/fm-declaracion', upload.single('documento'), async (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });
        const fm = await fmParaFirmar(req.params.expedienteId, 'instalador');
        const d = fm.docs[0];
        if (!d || !fm.op) return res.status(404).json({ error: 'Este expediente no tiene una declaración preparada para firmar' });
        const buffer = req.file.mimetype === 'application/pdf' ? req.file.buffer
            : (req.file.mimetype || '').startsWith('image/') ? await imageToPdf(req.file.buffer, req.file.mimetype) : req.file.buffer;
        const { subida } = await guardarFirmadoFm({ exp: fm.exp, op: fm.op, doc: d, buffer, subidoPor: 'instalador' });
        res.json({ success: true });

        setImmediate(async () => {
            const numexpte = fm.exp.numero_expediente;
            const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
            const msg = `✅ *Declaración de la tipología firmada*\nExpediente: *${numexpte}* (vía FM)\nLa ha subido el instalador desde su enlace. Está en su apartado del gestor (FM 1).`;
            try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) { console.error('[fm-declaracion] WA notify:', e.message); }
            try {
                await emailService.sendDocumentEmail({
                    to: process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com',
                    subject: `✅ Declaración de la tipología firmada — ${numexpte}`,
                    title: 'Declaración del instalador firmada',
                    message: `El instalador ha firmado la *declaración responsable de la tipología* (punto 1 de la ficha FM) del expediente *${numexpte}*.\n\nQueda pendiente de revisión por vuestra parte.`,
                    primaryLink: subida?.link || null,
                    primaryLabel: '📄 Ver documento en Drive',
                    secondaryLink: `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${fm.exp.id}`,
                    secondaryLabel: '📂 Abrir expediente en la app',
                    pill: { tone: 'success', text: 'Declaración firmada', emoji: '✅' },
                });
            } catch (e) { console.error('[fm-declaracion] Email notify:', e.message); }
        });
    } catch (e) {
        console.error('[instalador fm-declaracion] Error:', e);
        res.status(e.status || 500).json({ error: 'Error al procesar la subida', message: e.message });
    }
});

// ─── RITE: subida pública por el instalador (memoria firmada + certificado) ───
// GET  /api/public/rite-upload/:expedienteId  → info del expediente para la página
// POST /api/public/rite-upload/:expedienteId  → sube memoria firmada y/o certificado RITE
router.get('/rite-upload/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion, instalacion, clientes!cliente_id(nombre_razon_social, apellidos)')
            .eq('id', expedienteId)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        let instaladorNombre = '—';
        const instaladorId = exp.instalacion?.instalador_id;
        if (instaladorId) {
            const { data: pres } = await supabase.from('prescriptores').select('razon_social').eq('id_empresa', instaladorId).maybeSingle();
            if (pres?.razon_social) instaladorNombre = pres.razon_social;
        }
        // Mismo criterio que /instalador/:id (fuente única): `cert_rite_drive_link`
        // NO cuenta como certificado aportado cuando lo que guarda es la Memoria
        // que generamos nosotros. Sin esto, esta página decía "ya subido" de un
        // certificado que nunca llegó, y la página unificada decía lo contrario.
        const { estadoInstalador } = await loadInstaladorPendientes();
        const estRite = estadoInstalador(exp.documentacion || {}).rite;
        res.json({
            numero_expediente: exp.numero_expediente,
            cliente: [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—',
            instalador: instaladorNombre,
            memoria_subida: estRite.memoriaRecibida,
            certificado_subido: estRite.certificadoRecibido,
            // La memoria firmada solo se le pide a quien alguna vez recibió una:
            // pedirle "la memoria que os enviamos, firmada" a quien no ha recibido
            // ninguna es pedirle un documento que no existe — y, peor, es ofrecerle
            // una segunda casilla en la que dejar el CERTIFICADO, que es como acaba
            // el RITE guardado en el campo de la memoria (26RES060_119). Mismo dato
            // que ya usa /instalador/:id: aquí no puede decidirse distinto.
            pide_memoria: estRite.memoriaGenerada,
        });
    } catch (e) {
        console.error('[RITE upload info] Error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

router.post('/rite-upload/:expedienteId',
    upload.fields([{ name: 'memoria', maxCount: 1 }, { name: 'certificado', maxCount: 1 }]),
    async (req, res) => {
        try {
            const { expedienteId } = req.params;
            const memFile = req.files?.memoria?.[0] || null;
            const certFile = req.files?.certificado?.[0] || null;
            if (!memFile && !certFile) return res.status(400).json({ error: 'No se ha recibido ningún archivo' });

            const { data: exp, error } = await supabase
                .from('expedientes')
                .select('id, oportunidad_id, numero_expediente, documentacion, instalacion, clientes!cliente_id(nombre_razon_social, apellidos), oportunidades!oportunidad_id(datos_calculo)')
                .eq('id', expedienteId)
                .maybeSingle();
            if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

            let instaladorNombre = '—';
            const instaladorId = exp.instalacion?.instalador_id;
            if (instaladorId) {
                const { data: pres } = await supabase.from('prescriptores').select('razon_social').eq('id_empresa', instaladorId).maybeSingle();
                if (pres?.razon_social) instaladorNombre = pres.razon_social;
            }

            const driveFolderId = exp.oportunidades?.drive_folder_id || exp.oportunidades?.datos_calculo?.drive_folder_id || exp.oportunidades?.datos_calculo?.inputs?.drive_folder_id;
            if (!driveFolderId) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });

            const numexpte = exp.numero_expediente || expedienteId;
            const subfolderId = await driveService.getOrCreateSubfolder(driveFolderId, '7. LEGALIZACION RITE');

            // Reemplaza el fichero si ya existía con ese nombre (evita duplicados al re-subir).
            const saveReplacing = async (name, mime, buffer) => {
                try {
                    const existing = await driveService.findFileByName(subfolderId, name);
                    if (existing) await driveService.deleteFile(existing);
                } catch (e) { console.warn('[RITE upload] no se pudo reemplazar previo:', e.message); }
                return driveService.saveFileToFolder(subfolderId, name, mime, buffer);
            };

            // Sin `setFolderPublic` (2026-11-21): nada de la app lee estos PDF por un
            // enlace anónimo —el OCR, el portal, el gestor y el paquete van por la API de
            // Drive con su id— y la subida del CIFO, gemela de esta, nunca lo hizo. Abrir
            // el fichero a «cualquiera con el enlace» solo servía para que el enlace,
            // que viajaba en la respuesta, se pudiera abrir fuera (regla 1).
            const camposDoc = {};
            const camposSubidos = [];
            let memoriaLink = null;
            let certLink = null;
            if (memFile) {
                const r = await saveReplacing(`${numexpte} - Memoria RITE_fdo.pdf`, memFile.mimetype, memFile.buffer);
                memoriaLink = r?.link || null;
                camposDoc.cert_rite_signed_link = memoriaLink;
                camposSubidos.push('cert_rite_signed_link');
            }
            if (certFile) {
                const r = await saveReplacing(`${numexpte} - Certificado RITE.pdf`, certFile.mimetype, certFile.buffer);
                certLink = r?.link || null;
                // Sello de "este enlace ES el certificado, no la Memoria". En los
                // expedientes anteriores al 27/08/2026 no hay `memoria_rite_docx_link`
                // y la heurística de `esMemoriaRiteEnDriveLink` tomaba por la Memoria
                // lo que acababa de subir el instalador: el certificado no constaba y
                // el CIFO seguía bloqueado. Aquí no hay que adivinar nada.
                camposDoc.cert_rite_aportado_at = new Date().toISOString();
                camposDoc.cert_rite_drive_link = certLink;   // → slot "Certificado RITE" (validación del agente)
                camposSubidos.push('cert_rite_drive_link');
            }

            // Clave a clave con las RPC atómicas (regla 19): versión nueva ⇒ el slot
            // vuelve a ámbar aunque ya estuviera validado, y el enlace va el último.
            const docUpdate = { ...(exp.documentacion || {}), ...camposDoc };
            await escribirSubidaEnDocumentacion(supabase, {
                expedienteId, oportunidadId: exp.oportunidad_id, docLeida: exp.documentacion || {},
                subidos: camposSubidos, campos: camposDoc,
                quien: { usuario: instaladorNombre !== '—' ? instaladorNombre : 'INSTALADOR', origen: 'subida por el instalador' },
            });

            // Sin los enlaces de Drive: esta respuesta la lee el instalador (regla 1).
            res.json({ success: true, memoria: !!memoriaLink, certificado: !!certLink });

            // Notificación al admin (background)
            setImmediate(async () => {
                // El certificado que acaba de entrar se LEE aquí mismo: de él salen la
                // fecha de pruebas y la de firma del Certificado de Instalación —las que
                // fijan el inicio y el fin de actuación del CIFO— y la comprobación de
                // que el emplazamiento es el de este expediente. El instalador no espera
                // ni ve nada: la respuesta ya ha salido. Lo leído viaja en el MISMO aviso
                // al staff, que es donde hace falta: sin eso, la señal de que la
                // referencia catastral no casaba habría que ir a buscarla.
                let lecturaRite = null;
                if (certFile) {
                    try {
                        const { procesarCertificadoRite } = require('../services/riteCertificado');
                        lecturaRite = await procesarCertificadoRite({
                            exp: { ...exp, documentacion: docUpdate },
                            pdf: certFile.buffer,
                            origen: 'instalador',
                        });
                    } catch (e) { console.error('[RITE upload] lectura del certificado:', e.message); }
                }
                const esES = (f) => (f ? String(f).split('-').reverse().join('/') : null);
                const lineasLectura = [];
                if (lecturaRite) {
                    if (lecturaRite.fechas?.pruebas) lineasLectura.push(`Fecha de pruebas: ${esES(lecturaRite.fechas.pruebas)}${lecturaRite.escrito.includes('fecha_pruebas_cert_instalacion') ? ' (anotada en el expediente)' : ''}`);
                    for (const c of lecturaRite.conflictos || []) lineasLectura.push(`⚠️ ${c.label}: en la app ${esES(c.en_app)} y en el certificado ${esES(c.en_certificado)}`);
                    for (const c of (lecturaRite.comprobaciones || []).filter(x => x.estado === 'revisar')) lineasLectura.push(`⚠️ ${c.campo}: "${c.leido}" no cuadra con "${c.esperado}"`);
                }

                const clienteNombre = [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—';
                const partes = [memFile ? 'Memoria firmada' : null, certFile ? 'Certificado RITE' : null].filter(Boolean).join(' + ');
                const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
                const adminEmail = process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com';
                const msg = `✅ *Documentación RITE recibida*\nExpediente: *${numexpte}*\nInstalador: ${instaladorNombre}\nCliente: ${clienteNombre}\nRecibido: ${partes}` + (lineasLectura.length ? `\n\n${lineasLectura.join('\n')}` : '');
                try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) { console.error('[RITE upload] WA notify:', e.message); }
                try {
                    await emailService.sendMail({
                        to: adminEmail,
                        subject: `✅ Documentación RITE recibida — ${numexpte}`,
                        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
                            <div style="background:linear-gradient(135deg,#f59e0b,#ea580c);padding:20px 28px;"><h2 style="margin:0;color:#fff;font-size:16px;">BROKERGY · Documentación RITE</h2></div>
                            <div style="padding:24px;background:#fff;">
                              <p>El instalador <strong>${instaladorNombre}</strong> ha subido <strong>${partes}</strong> del expediente <strong>${numexpte}</strong> (${clienteNombre}).</p>
                              ${lineasLectura.length ? `<ul style="padding-left:18px;color:#374151;font-size:13px;">${lineasLectura.map(l => `<li>${l}</li>`).join('')}</ul>` : ''}
                              ${certLink ? `<p><a href="${certLink}" style="color:#f59e0b;font-weight:bold;">Certificado RITE en Drive</a></p>` : ''}
                              ${memoriaLink ? `<p><a href="${memoriaLink}" style="color:#f59e0b;font-weight:bold;">Memoria firmada en Drive</a></p>` : ''}
                            </div></div>`
                    });
                } catch (e) { console.error('[RITE upload] Email notify:', e.message); }
            });
        } catch (e) {
            console.error('[RITE upload] Error:', e);
            res.status(500).json({ error: 'Error al procesar la subida', message: e.message });
        }
    });

// ─────────────────────────────────────────────────────────────────────────────
// FIRMA DE ANEXOS (cliente): el cliente sube el Anexo I firmado, el Anexo de
// Cesión de Ahorros firmado y la foto del DNI por ambas caras.
// Regla clave: si el Anexo de Cesión NO va firmado electrónicamente (es decir,
// firmado a mano y escaneado), el DNI (delantera + trasera) se ANEXA directamente
// al final del PDF de la Cesión. Si va firmado electrónicamente, el DNI se guarda
// aparte (la firma electrónica ya acredita la identidad).
// ─────────────────────────────────────────────────────────────────────────────
// Construye el bloque de datos del cliente + qué falta (mismo set que la propuesta:
// email, DNI/CIF, IBAN/nº de cuenta y justificante de titularidad bancaria).
function buildDatosCliente(cli, doc) {
    cli = cli || {}; doc = doc || {};
    const notif = cli.notificaciones_contacto_activas === true;
    // Prefill: el campo "efectivo" según preferencia, con fallback al otro.
    const email = (notif ? cli.persona_contacto_email : cli.email) || cli.email || cli.persona_contacto_email || '';
    const tlf = (notif ? cli.persona_contacto_tlf : cli.tlf) || cli.tlf || cli.persona_contacto_tlf || '';
    const dni = cli.dni || '';
    const iban = cli.numero_cuenta || '';
    const justificante = doc.justificante_titularidad_link || '';
    const ibanIncompleto = !iban || String(iban).includes('_');
    return {
        nombre_razon_social: cli.nombre_razon_social || '',
        apellidos: cli.apellidos || '',
        email,
        telefono: tlf,
        dni,
        iban,
        notificaciones_contacto_activas: notif,
        // Falta solo si NO hay dato en ninguno de los campos posibles.
        falta_email: !(cli.email || cli.persona_contacto_email),
        falta_dni: !dni,
        falta_iban: ibanIncompleto,
        justificante_subido: !!justificante,
        falta_justificante: !justificante,
    };
}

// ═════════════════════════════════════════════════════════════════════════════
// CONFIRMACIÓN DE COBRO — /cobro/:expedienteId?token=
// ─────────────────────────────────────────────────────────────────────────────
// El enlace que se le manda al cliente cuando su CAE está concedido y vamos a
// ingresarle el bono. Confirma sus datos de cobro (el IBAN, sobre todo) y de paso
// contesta tres preguntas de venta cruzada. Fuente única de QUÉ se pregunta:
// frontend/features/cobro/logic/cobroForm.js; de a quién y con qué datos:
// services/cobroService.js.
//
// REGLA — el token se comprueba en las DOS rutas y en tiempo constante. Detrás de
// este enlace hay un IBAN que se puede reescribir: es la superficie pública más
// sensible de la app después de la firma de los anexos.
// ═════════════════════════════════════════════════════════════════════════════

router.get('/cobro/:expedienteId', async (req, res) => {
    try {
        const exp = await cobroService.cargarExpediente(req.params.expedienteId);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const guardado = exp.documentacion?.cobro?.token;
        if (!guardado || !cobroService.tokenValido(guardado, req.query.token)) {
            return res.status(403).json({ error: 'Enlace no válido o caducado' });
        }
        res.json(await cobroService.buildVista(exp));
    } catch (e) {
        console.error('[cobro GET]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// ─── Enlace CORTO — /r/:codigo (enlaceCorto.js) ───────────────────────────────
// El código ES el secreto (lleva a la página con su token), así que se frena a quien
// pruebe códigos: 30 intentos fallidos por IP cada 10 minutos.
const _cortoFallos = new Map();
router.get('/r/:codigo', async (req, res) => {
    try {
        const ip = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip || '?';
        const ahora = Date.now();
        const fallos = (_cortoFallos.get(ip) || []).filter(t => ahora - t < 10 * 60e3);
        if (fallos.length >= 30) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
        const destino = await require('../services/enlaceCorto').resolver(String(req.params.codigo || '').toUpperCase());
        if (!destino) {
            fallos.push(ahora);
            _cortoFallos.set(ip, fallos);
            if (_cortoFallos.size > 5000) _cortoFallos.clear();
            return res.status(404).json({ error: 'Este enlace no existe o ha caducado.' });
        }
        res.set('Cache-Control', 'no-store');
        res.json({ destino });
    } catch (e) {
        console.error('[enlace corto]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// ─── AUTOFACTURA de una EMPRESA — /factura-ahorro/:expedienteId?token= ──────────
// La empresa acepta el ACUERDO de facturación por el destinatario (art. 5 RD
// 1619/2012), se le EXPIDE la factura en ese momento y la ACEPTA o dice qué está
// mal (services/facturaVentaAhorro.js). Mismo token que el formulario de cobro,
// comparado en tiempo constante.
async function expedienteVenta(req, res) {
    const exp = await cobroService.cargarExpediente(req.params.expedienteId);
    if (!exp) { res.status(404).json({ error: 'Expediente no encontrado' }); return null; }
    const guardado = exp.documentacion?.cobro?.token;
    if (!guardado || !cobroService.tokenValido(guardado, req.query.token || req.body?.token)) {
        res.status(403).json({ error: 'Enlace no válido o caducado' });
        return null;
    }
    return exp;
}
const ipDe = (req) => String(req.headers['x-forwarded-for'] || req.ip || '').split(',')[0].trim() || null;

router.get('/factura-ahorro/:expedienteId', async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const v = await require('../services/facturaVentaAhorro').vistaPublica(exp);
        if (!v) return res.status(409).json({ error: 'Esta factura no está preparada para aceptarse aquí. Escríbenos y lo vemos.' });
        res.json(v);
    } catch (e) {
        console.error('[factura-ahorro GET]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

router.get('/factura-ahorro/:expedienteId/pdf', async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const fv = require('../services/facturaVentaAhorro');
        if (!(await fv.vistaPublica(exp))) return res.status(409).json({ error: 'No hay factura' });
        const { buffer, filename } = await fv.pdfDe(exp);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename)}"`);
        res.send(buffer);
    } catch (e) {
        console.error('[factura-ahorro PDF]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Body: { token, nombre, dni } — acepta el acuerdo y se expide la factura.
router.post('/factura-ahorro/:expedienteId/acuerdo', async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const fv = require('../services/facturaVentaAhorro');
        await fv.aceptarAcuerdo(exp, { nombre: req.body?.nombre, dni: req.body?.dni, ip: ipDe(req), ua: req.headers['user-agent'] });
        res.json(await fv.vistaPublica(await cobroService.cargarExpediente(exp.id)));
    } catch (e) {
        console.error('[factura-ahorro acuerdo]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

// Body: { token, modo: 'autofactura'|'cliente' } — elige (o cambia) quién hace la
// factura, mientras no haya nada expedido ni recibido.
router.post('/factura-ahorro/:expedienteId/elegir', async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const fv = require('../services/facturaVentaAhorro');
        await fv.elegir(exp, { modo: req.body?.modo, origen: 'pagina' });
        res.json(await fv.vistaPublica(await cobroService.cargarExpediente(exp.id)));
    } catch (e) {
        console.error('[factura-ahorro elegir]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

// multipart: factura (PDF), numero, total — SU factura (camino «la emito yo»).
router.post('/factura-ahorro/:expedienteId/subir', upload.single('factura'), async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const fv = require('../services/facturaVentaAhorro');
        await fv.subirFacturaCliente(exp, {
            buffer: req.file?.buffer, mimetype: req.file?.mimetype, nombreFichero: req.file?.originalname,
            numero: req.body?.numero, total: req.body?.total, ip: ipDe(req),
        });
        res.json(await fv.vistaPublica(await cobroService.cargarExpediente(exp.id)));
    } catch (e) {
        console.error('[factura-ahorro subir]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

// Body: { token, accion: 'aceptar'|'rechazar', nombre, dni, motivo }
router.post('/factura-ahorro/:expedienteId/responder', async (req, res) => {
    try {
        const exp = await expedienteVenta(req, res);
        if (!exp) return;
        const fv = require('../services/facturaVentaAhorro');
        await fv.responderFactura(exp, { accion: req.body?.accion, nombre: req.body?.nombre, dni: req.body?.dni, motivo: req.body?.motivo, ip: ipDe(req) });
        res.json(await fv.vistaPublica(await cobroService.cargarExpediente(exp.id)));
    } catch (e) {
        console.error('[factura-ahorro responder]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

// ─── ¿Le ha LLEGADO el ingreso? — /cobro/:expedienteId/recibido?token= ─────────
// La página del recordatorio que sale a los 2 días hábiles de la carta de pago:
// confirma el ingreso, pide la reseña y da su documentación (recepcionCobroService).
// Mismo token que el formulario de cobro, comparado en tiempo constante.
async function expedienteRecibido(req, res) {
    const exp = await cobroService.cargarExpediente(req.params.expedienteId);
    if (!exp) { res.status(404).json({ error: 'Expediente no encontrado' }); return null; }
    const guardado = exp.documentacion?.cobro?.token;
    if (!guardado || !cobroService.tokenValido(guardado, req.query.token || req.body?.token)) {
        res.status(403).json({ error: 'Enlace no válido o caducado' });
        return null;
    }
    if (!exp.documentacion?.cobro?.transferencia?.at) {
        res.status(409).json({ error: 'Todavía no hemos hecho la transferencia: te avisaremos en cuanto salga.' });
        return null;
    }
    return exp;
}

router.get('/cobro/:expedienteId/recibido', async (req, res) => {
    try {
        const exp = await expedienteRecibido(req, res);
        if (!exp) return;
        res.json(await require('../services/recepcionCobroService').vista(exp));
    } catch (e) {
        console.error('[cobro recibido GET]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Body: { token, accion: 'recibido' | 'no_llegado' | 'resena' }
router.post('/cobro/:expedienteId/recibido', async (req, res) => {
    try {
        const exp = await expedienteRecibido(req, res);
        if (!exp) return;
        const recepcion = require('../services/recepcionCobroService');
        const { apuntarHistorial } = require('../services/pagoClientesService');
        await recepcion.registrar(exp, String(req.body?.accion || ''), { apuntarHistorial });
        const fresco = await cobroService.cargarExpediente(exp.id);
        res.json(await recepcion.vista(fresco));
    } catch (e) {
        console.error('[cobro recibido POST]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

// ─── ¿Te interesa el FACTOR MULTIPLICADOR? — /fm/:expedienteId?token= ──────────
// (regla 267) El formulario que se le manda a un cliente cuyo expediente va por la
// vía vigente y GANA con la FM: la cifra («hasta X €»), lo que pide en sencillo y
// «¿te interesa?». Con el «sí», el enlace de subida de las facturas de la luz y la
// respuesta (mantenimiento, facturas) en `documentacion.via_fm_formulario.respuesta`.
// Con el «SÍ», el expediente PASA A LA VÍA FM solo (Fran, 03/12/2026), por
// `viaFmExpediente.pasarAFmPorFormulario`: mismo correlativo con «FM», carpeta
// renombrada e historial; si no se puede (lote, presentado…) queda apuntado en
// `via_fm_formulario.paso_fm` para el equipo. Un «no» posterior NO lo devuelve.
// Token propio (`via_fm_formulario.token`), comparado en tiempo constante; nunca
// devuelve el margen, el via_fm ni enlaces de Drive.
async function cargarFmInteres(req, res) {
    const { data: exp, error } = await supabase.from('expedientes')
        .select([
            'id', 'numero_expediente', 'estado', 'lote_id', 'oportunidad_id', 'cliente_id',
            'formulario:documentacion->via_fm_formulario', 'via_fm:documentacion->via_fm',
            'cesion_sent_at:documentacion->>anexo_cesion_sent_at',
            'lf_e:cee->cee_final->>emisionesLetra', 'lf_c:cee->cee_final->>epnrLetra',
            'li_e:cee->cee_inicial->>emisionesLetra', 'li_c:cee->cee_inicial->>epnrLetra',
            'li_zona:cee->cee_inicial->>zonaClimatica',
        ].join(', '))
        .eq('id', req.params.expedienteId).maybeSingle();
    if (error) { res.status(503).json({ error: 'Ahora mismo no podemos cargar tu expediente. Prueba en unos minutos.' }); return null; }
    if (!exp) { res.status(404).json({ error: 'Expediente no encontrado' }); return null; }
    // MODO PRUEBA (utils/fmPrueba.js): datos reales, nada se escribe. Se le quita la
    // respuesta y el seguimiento reales: la prueba empieza siempre de cero.
    const prueba = require('../utils/fmPrueba')
        .leerPrueba(exp.id, req.query.prueba || req.body?.prueba, req.query.token || req.body?.token);
    if (prueba) {
        return { ...exp, prueba: true, formulario: { oferta: { ...prueba, at: null }, respuesta: null } };
    }
    const guardado = exp.formulario?.token;
    if (!guardado || !cobroService.tokenValido(guardado, req.query.token || req.body?.token)) {
        res.status(403).json({ error: 'Enlace no válido o caducado' });
        return null;
    }
    return exp;
}

async function vistaFmInteres(exp) {
    const viaFm = require('../utils/viaFm');
    const { esNumeroFm } = require('../utils/fichas');
    const { nombrePila } = require('../services/recordatorios');
    const yaFm = esNumeroFm(exp.numero_expediente);
    const [{ data: op }, { data: cli }] = await Promise.all([
        supabase.from('oportunidades')
            .select('id, zona:datos_calculo->>zona, inputs:datos_calculo->inputs')
            .eq('id', exp.oportunidad_id).maybeSingle(),
        exp.cliente_id
            ? supabase.from('clientes')
                .select('nombre_razon_social, es_empresa, representante_nombre')
                .eq('id_cliente', exp.cliente_id).maybeSingle()
            : Promise.resolve({ data: null }),
    ]);
    const inputs = op?.inputs || {};
    // El contexto se calcula COMO SI ya fuera FM: lo que pide la ficha depende del
    // número (RES060FM, RES093FM…), y el cliente aún está en la vigente.
    const numeroFm = yaFm ? exp.numero_expediente
        : String(exp.numero_expediente || '').replace(/(RES060|RES093|RES080)_/, '$1FM_');
    const ctx = viaFm.contextoFm({
        numero: numeroFm, datos: exp.via_fm || {}, inputs,
        zona: op?.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c], letrasInicial: [exp.li_e, exp.li_c],
    });
    const f = exp.formulario || {};
    const hasta = Number(f.oferta?.hasta_eur) || 0;
    const vigente = Number(f.oferta?.vigente_eur) || 0;
    const nombre = cli?.es_empresa ? nombrePila(cli?.representante_nombre) : nombrePila(cli?.nombre_razon_social);
    let subida = null;
    // En prueba no se da el enlace REAL de subida: lo que se subiera iría al expediente.
    if (exp.prueba) subida = f.respuesta?.interesa === true ? '#prueba' : null;
    else if (f.respuesta?.interesa === true && op?.id) {
        const base = await reformaUploadService.uploadLinkSiExiste(op.id);
        subida = base ? `${base}&need=FM_VIVIENDA_HABITUAL` : null;
    }
    const FRONTEND = process.env.FRONTEND_URL || 'https://app.brokergy.es';
    // El botón de firmar, solo cuando el Convenio de la vía (con la cláusula del IRPF)
    // ya se le ha MANDADO a firmar: recién pasado a FM, el enlace aún tendría el de
    // antes. Hasta entonces: «te avisamos cuando estén listos».
    const activada = exp.via_fm?.activada_at || null;
    const convenioListo = yaFm && !!exp.cesion_sent_at && (!activada || String(exp.cesion_sent_at) >= String(activada));
    // Con FM_ANEXOS_AUTO_ENABLED el «sí» prepara SOLO el Anexo A y el Convenio
    // (services/fmAnexosAuto.js) en unos segundos: mientras, la página dice
    // «preparando» y vuelve a preguntar. Diez minutos sin nada = algo falló: deja de
    // esperar (el equipo tiene el aviso) y sale el «te avisamos» de siempre.
    const sinAnexosAun = !f.anexos_auto?.at && f.respuesta?.at && Date.now() - Date.parse(f.respuesta.at) < 10 * 60 * 1000;
    const anexosPreparando = exp.prueba
        ? f.respuesta?.interesa === true
        : require('../services/fmAnexosAuto').activo() && yaFm && f.respuesta?.interesa === true && !convenioListo && !!sinAnexosAun;
    return {
        numero: exp.numero_expediente,
        nombre,
        hasta_eur: hasta,
        mejora_eur: hasta && vigente ? Math.max(0, Math.round(hasta - vigente)) : null,
        requisitos: viaFm.requisitosClienteFm(ctx),
        // El vídeo para clientes (brokergy-marketing, 2026-12), servido por la propia app
        // (relativo: la página /fm la sirve el mismo frontend); es el que sale detrás del
        // WhatsApp. FM_VIDEO_URL lo cambia (vacío = sin vídeo).
        video_url: (process.env.FM_VIDEO_URL ?? '/videos/factor-multiplicador.mp4').trim() || null,
        // La IP se guarda como prueba, pero no se le devuelve.
        respuesta: f.respuesta ? { ...f.respuesta, ip: undefined } : null,
        subida_url: subida,
        firma_url: convenioListo && !exp.prueba ? `${FRONTEND}/firmar-anexos/${exp.id}` : null,
        // En prueba, la página simula el «preparando» y luego enseña el botón sin enlace.
        anexos_preparando: !!anexosPreparando,
        ya_fm: yaFm,
        ...(exp.prueba ? { prueba: true } : {}),
    };
}

router.get('/fm-interes/:expedienteId', async (req, res) => {
    try {
        const exp = await cargarFmInteres(req, res);
        if (!exp) return;
        const vista = await vistaFmInteres(exp);
        // La primera vez que lo abre se sella (para el panel: «lo ha visto»). Merge
        // superficial sobre la clave: no pisa la respuesta ni la oferta.
        if (!exp.prueba && !exp.formulario?.visto_at) {
            const { error } = await supabase.rpc('merge_expediente_doc_json', {
                p_expediente_id: exp.id, p_field: 'via_fm_formulario',
                p_value: { visto_at: new Date().toISOString() },
            });
            if (error) console.warn('[fm-interes visto_at]', error.message);
        }
        res.json(vista);
    } catch (e) {
        console.error('[fm-interes GET]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Body: { token, interesa: bool, facturas: 'si'|'no'|'buscar', mantenimiento: 'no'|'si', comentario }
router.post('/fm-interes/:expedienteId', async (req, res) => {
    try {
        const exp = await cargarFmInteres(req, res);
        if (!exp) return;
        const b = req.body || {};
        if (typeof b.interesa !== 'boolean') return res.status(400).json({ error: 'Dinos si te interesa o no.' });
        const respuesta = {
            interesa: b.interesa,
            facturas: b.interesa && ['si', 'no', 'buscar'].includes(b.facturas) ? b.facturas : null,
            mantenimiento: b.interesa && ['no', 'si'].includes(b.mantenimiento) ? b.mantenimiento : (b.interesa ? 'no' : null),
            comentario: String(b.comentario || '').trim().slice(0, 500) || null,
            at: new Date().toISOString(),
            ip: ipDe(req),
        };
        // MODO PRUEBA: no se guarda la respuesta, ni el historial, ni el enlace de
        // subida, ni se pasa a FM. Se enseña lo que vería el cliente con el «sí».
        if (exp.prueba) {
            const numeroFm = b.interesa && !require('../utils/fichas').esNumeroFm(exp.numero_expediente)
                ? String(exp.numero_expediente).replace(/(RES060|RES093|RES080)_/, '$1FM_') : exp.numero_expediente;
            console.log(`[fm-interes PRUEBA] ${exp.numero_expediente}: respuesta ${b.interesa ? 'SÍ' : 'NO'} (no se guarda nada)`);
            return res.json(await vistaFmInteres({ ...exp, numero_expediente: numeroFm, formulario: { ...exp.formulario, respuesta } }));
        }
        const { error } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: exp.id, p_field: 'via_fm_formulario', p_value: { respuesta },
        });
        if (error) {
            console.error('[fm-interes POST merge]', error.message);
            return res.status(503).json({ error: 'No hemos podido guardar tu respuesta. Prueba en unos minutos.' });
        }
        const viaFmExpediente = require('../services/viaFmExpediente');
        await viaFmExpediente.historialRespuestaFormularioFm(exp.id, respuesta);
        // Con el «sí» se garantiza el enlace de subida (crea el token si falta):
        // las facturas de la luz salen en su checklist (alcance.fm_facturas_luz).
        if (b.interesa && exp.oportunidad_id) {
            await reformaUploadService.ensureUploadLink(exp.oportunidad_id);
        }
        // …y el expediente pasa a la vía FM (si ya lo es, no se toca). Sin lanzar: si
        // no se puede, el motivo queda en `paso_fm` y el cliente ve lo mismo.
        let numero = exp.numero_expediente;
        let viaFmDatos = exp.via_fm;
        let paso = null;
        if (b.interesa && !require('../utils/fichas').esNumeroFm(numero)) {
            paso = await viaFmExpediente.pasarAFmPorFormulario(exp.id);
            if (paso.ok && paso.numero) {
                numero = paso.numero;
                viaFmDatos = { ...(exp.via_fm || {}), activada_at: paso.at };
            }
        }
        const vista = await vistaFmInteres({ ...exp, numero_expediente: numero, via_fm: viaFmDatos, formulario: { ...(exp.formulario || {}), respuesta } });
        res.json(vista);
        // Aviso al equipo por WhatsApp (WHATSAPP_ADMIN_CHAT), en segundo plano. En
        // MODO PRUEBA no se llega aquí: la prueba no avisa a nadie.
        const aviso = {
            numero: exp.numero_expediente === numero ? numero : `${exp.numero_expediente} → ${numero}`,
            cliente: vista?.nombre || null,
            respuesta, paso, hastaEur: exp.formulario?.oferta?.hasta_eur,
        };
        // Con el «sí» y el expediente ya en FM, los anexos salen SOLOS (regla 267,
        // FM_ANEXOS_AUTO_ENABLED): Anexo A + Convenio a Drive y a firma, y el WhatsApp
        // con los dos PDF y los enlaces. El aviso al equipo espera y cuenta qué pasó.
        const fmAnexosAuto = require('../services/fmAnexosAuto');
        if (vista?.anexos_preparando) {
            fmAnexosAuto.alAceptar(exp.id)
                .then((anexos) => viaFmExpediente.avisarRespuestaFormularioFm({ ...aviso, anexos }))
                .catch((e) => {
                    console.warn('[fm-interes anexos]', e.message);
                    viaFmExpediente.avisarRespuestaFormularioFm({ ...aviso, anexos: { ok: false, motivo: e.message } });
                });
        } else {
            viaFmExpediente.avisarRespuestaFormularioFm(aviso);
        }
    } catch (e) {
        console.error('[fm-interes POST]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'Error del servidor' });
    }
});

router.post('/cobro/:expedienteId', upload.single('justificante'), async (req, res) => {
    try {
        const exp = await cobroService.cargarExpediente(req.params.expedienteId);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const guardado = exp.documentacion?.cobro?.token;
        if (!guardado || !cobroService.tokenValido(guardado, req.query.token || req.body?.token)) {
            return res.status(403).json({ error: 'Enlace no válido o caducado' });
        }

        const f = req.body || {};
        const limpio = (v) => String(v ?? '').trim();
        // El IBAN se compara solo con letras y números, en mayúsculas: el cliente lo
        // escribe como se lo enseña su banco ("ES91 2100 …") y el que consta viene de
        // otro formulario, a veces con guiones ("ES49-…") o una coma suelta. Un cambio
        // de formato no es un cambio de cuenta. MISMO criterio que `normalizarIban`
        // (frontend/features/cobro/logic/cobroForm.js): si divergen, «Sí, es correcta»
        // manda la cuenta sin guiones, aquí no se le quitan a la guardada y se le pide
        // justificante a quien no ha cambiado nada (16/10/2026, 20 clientes con guiones).
        const normIban = (v) => limpio(v).replace(/[^A-Za-z0-9]+/g, '').toUpperCase();

        const ibanNuevo = normIban(f.iban);
        if (ibanNuevo.length < 20) return res.status(400).json({ error: 'El número de cuenta no parece completo.' });
        const anterior = normIban(exp.clientes?.numero_cuenta);
        const ibanCambiado = !!anterior && anterior !== ibanNuevo;

        // REGLA — si el IBAN CAMBIA hace falta justificante de titularidad. El que
        // consta va impreso en el Convenio de Cesión que el cliente ya firmó, así
        // que cambiarlo sin acreditar de quién es la cuenta nueva es exactamente el
        // error de ingreso que este formulario viene a evitar. Si repite el que ya
        // teníamos no se le pide nada: ese ya se acreditó al aceptar la propuesta.
        if (ibanCambiado && !req.file) {
            return res.status(400).json({
                error: 'Has cambiado el número de cuenta: necesitamos un justificante de titularidad (un recibo o una captura del banco donde se vea tu nombre junto al IBAN).',
                requiere_justificante: true,
            });
        }
        // Y si NO teníamos cuenta (convenio firmado sin IBAN) y tampoco hay
        // justificante en el expediente, la que escribe hay que acreditarla igual:
        // es el caso para el que el convenio dice "se acredita con justificante".
        const sinCuentaPrevia = !anterior && !cobroService.tieneJustificante(exp);
        if (sinCuentaPrevia && !req.file) {
            return res.status(400).json({
                error: 'Necesitamos un justificante de que la cuenta es tuya (un recibo o una captura del banco donde se vea tu nombre junto al IBAN).',
                requiere_justificante: true,
            });
        }

        // 1. Datos del cliente — la MISMA tabla que rellena la firma de la propuesta.
        if (exp.cliente_id) {
            const notif = exp.clientes?.notificaciones_contacto_activas === true;
            const datos = {
                nombre_razon_social: limpio(f.nombre_razon_social) || exp.clientes?.nombre_razon_social,
                apellidos: limpio(f.apellidos) || exp.clientes?.apellidos,
                dni: limpio(f.dni) || exp.clientes?.dni,
                numero_cuenta: ibanNuevo,
            };
            // Con el modo "persona de contacto" activo, el email y el teléfono que
            // escribe quien abre el enlace son los de ESA persona, no los del titular.
            if (exp.clientes?.contacto_es_partner) {
                // Persona de contacto = el partner: no se pisa. Lo tecleado es del titular.
                datos.email = limpio(f.email) || exp.clientes?.email;
                datos.tlf = limpio(f.telefono) || exp.clientes?.tlf;
            } else if (notif) {
                datos.persona_contacto_email = limpio(f.email) || exp.clientes?.persona_contacto_email;
                datos.persona_contacto_tlf = limpio(f.telefono) || exp.clientes?.persona_contacto_tlf;
            } else {
                datos.email = limpio(f.email) || exp.clientes?.email;
                datos.tlf = limpio(f.telefono) || exp.clientes?.tlf;
            }
            const { error: cErr } = await supabase.from('clientes').update(normalizeCliente(datos)).eq('id_cliente', exp.cliente_id);
            if (cErr) console.warn('[cobro POST] cliente:', cErr.message);
        }

        // 2. Respuestas + sello. Solo metadatos en el JSONB (regla 21).
        let respuestas = {};
        try { respuestas = typeof f.respuestas === 'string' ? JSON.parse(f.respuestas) : (f.respuestas || {}); }
        catch (e) { respuestas = {}; }

        await cobroService.sellar(exp.id, {
            completado_at: new Date().toISOString(),
            respuestas,
            iban_anterior: anterior || null,
            iban_cambiado: ibanCambiado,
        });

        // La respuesta sobre placas es la MISMA pregunta de la captación: se vuelca
        // a `instalacion.fotovoltaica`, que es de donde la leen el CEE y el CE3X. Sin
        // esto, el expediente seguiría diciendo lo que el cliente dijo hace meses.
        if (respuestas.solar) {
            try {
                const { normalizarFotovoltaica } = await loadFotovoltaica();
                const fv = normalizarFotovoltaica({
                    estado: respuestas.solar,
                    // La potencia no se le vuelve a preguntar aquí: se conserva la que
                    // ya constaba si sigue diciendo que tiene placas.
                    potencia_kwp: exp.instalacion?.fotovoltaica?.potencia_kwp,
                });
                await supabase.from('expedientes')
                    .update({ instalacion: { ...(exp.instalacion || {}), fotovoltaica: fv } })
                    .eq('id', exp.id);
            } catch (e) { console.warn('[cobro POST] fotovoltaica:', e.message); }
        }

        // Una EMPRESA: lo que eligió para la factura de venta (regla 194), ANTES de
        // responder, para que su página ya lo encuentre al pulsar el botón.
        if (exp.clientes?.es_empresa && respuestas.factura_venta) {
            try {
                await require('../services/facturaVentaAhorro').elegir(exp, { modo: respuestas.factura_venta, origen: 'formulario' });
            } catch (e) { console.warn('[cobro POST] factura venta:', e.message); }
        }

        res.json({ ok: true, iban_cambiado: ibanCambiado });

        // 3. Fondo: justificante a Drive + aviso al staff. No bloquea al cliente.
        setImmediate(async () => {
            if (req.file) {
                try {
                    const folderId = exp.oportunidades?.datos_calculo?.drive_folder_id
                        || exp.oportunidades?.datos_calculo?.inputs?.drive_folder_id;
                    if (folderId) {
                        let buf = req.file.buffer;
                        if (req.file.mimetype !== 'application/pdf') buf = await imageToPdf(buf, req.file.mimetype);
                        const r = await driveService.saveFileToFolder(
                            folderId, 'justificante de titularidad bancaria.pdf', 'application/pdf', buf);
                        if (r?.id) {
                            try { await driveService.setFolderPublic(r.id, 'reader'); } catch (e) {}
                            // El slot es el MISMO que usa la aceptación de la propuesta:
                            // el barrido de "qué falta" ya lo mira ahí y no hay que
                            // enseñarle un sitio nuevo.
                            await supabase.rpc('set_expediente_doc_field', {
                                p_oportunidad_id: exp.oportunidad_id,
                                p_field: 'justificante_titularidad_link',
                                p_value: r.webViewLink || r.id,
                            });
                            await cobroService.sellar(exp.id, { justificante_link: r.webViewLink || r.id });
                        }
                    }
                } catch (e) { console.error('[cobro POST] justificante:', e.message); }
            }

            try {
                const fresco = await cobroService.cargarExpediente(exp.id);
                const { lineas, leads, forma_pago } = await cobroService.resumenRespuestas(fresco);
                const c = cobroService.contactoCliente(fresco);
                const nombre = `${fresco.clientes?.nombre_razon_social || ''} ${fresco.clientes?.apellidos || ''}`.trim();
                // ¿Era el ÚLTIMO del lote? Es el momento de preparar la remesa SEPA,
                // y hay que decirlo: si no, se descubre entrando a mirar el lote.
                let todosLote = '';
                if (fresco.lote_id) {
                    try {
                        const [{ data: lote }, { data: hermanos }] = await Promise.all([
                            supabase.from('lotes').select('codigo').eq('id', fresco.lote_id).maybeSingle(),
                            supabase.from('expedientes').select('id, completado:documentacion->cobro->>completado_at').eq('lote_id', fresco.lote_id),
                        ]);
                        const lista = hermanos || [];
                        const hechos = lista.filter(h => h.completado).length;
                        todosLote = lista.length && hechos === lista.length
                            ? `\n\n✅ *Con este ya han confirmado TODOS los clientes del ${lote?.codigo || 'lote'}* (${hechos}). Ya puedes generar la remesa SEPA en la fase 7 del lote.`
                            : (lista.length ? `\n\n${lote?.codigo || 'Lote'}: ${hechos} de ${lista.length} han confirmado.` : '');
                    } catch (e) { console.warn('[cobro POST] lote:', e.message); }
                }
                const aviso = [
                    '🏦 *DATOS DE COBRO CONFIRMADOS*',
                    `Expediente *${fresco.numero_expediente || exp.id}* · ${nombre || 'Cliente'}`,
                    '',
                    // El cambio de cuenta va PRIMERO y marcado: es lo único de este
                    // aviso que hay que revisar antes de ordenar la transferencia.
                    ibanCambiado
                        ? `⚠️ *HA CAMBIADO EL Nº DE CUENTA* (antes ${anterior})\nNuevo: ${ibanNuevo}\n${req.file ? '✅ Con justificante de titularidad' : '⚠️ SIN justificante'}`
                        : (anterior
                            ? `✅ Confirma el mismo nº de cuenta que ya teníamos (${ibanNuevo})`
                            : `🆕 *No teníamos cuenta*: nos da ${ibanNuevo}\n${req.file ? '✅ Con justificante de titularidad' : '⚠️ SIN justificante'}`),
                    // Lo segundo que hay que hacer antes de transferir: la factura se
                    // emite y se cobra ANTES, o se acaba ingresando el bono entero.
                    forma_pago ? `\n${forma_pago.tono === 'aviso' ? '🧾' : '✂️'} *${forma_pago.texto}*` : '',
                    // Una EMPRESA: cómo se hace su factura de venta (sin ella no entra en la remesa).
                    respuestas.factura_venta === 'autofactura' ? '\n✍️ *Factura de venta: AUTOFACTURA.* Falta que acepte el acuerdo y la factura en su enlace.'
                        : respuestas.factura_venta === 'cliente' ? '\n🧾 *Factura de venta: LA EMITE ÉL.* Falta que la suba en su enlace.' : '',
                    '',
                    lineas.length ? `Respuestas: ${lineas.join(' · ')}` : 'Sin respuestas de venta cruzada.',
                    leads.length ? `\n🎯 *Interesado en:* ${leads.map(l => l.texto).join(' · ')}` : '',
                    c.tlf ? `\n📞 ${c.tlf}` : '',
                    todosLote,
                ].filter(Boolean).join('\n');

                const chat = process.env.WHATSAPP_ADMIN_CHAT;
                if (chat) { try { await whatsappService.sendText(chat, aviso); } catch (e) {} }
                if (process.env.ADMIN_EMAIL) {
                    try {
                        await emailService.sendMail({
                            to: process.env.ADMIN_EMAIL,
                            subject: `🏦 Datos de cobro confirmados — ${fresco.numero_expediente || ''}${ibanCambiado ? ' (Nº DE CUENTA CAMBIADO)' : ''}${forma_pago?.tono === 'aviso' ? ' (QUIERE FACTURA)' : ''}${todosLote.includes('TODOS') ? ' — LOTE COMPLETO: GENERAR REMESA' : ''}`,
                            text: aviso,
                            html: `<pre style="font-family:Arial,sans-serif;font-size:14px">${aviso.replace(/[&<>]/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[ch]))}</pre>`,
                        });
                    } catch (e) {}
                }
            } catch (e) { console.error('[cobro POST] aviso:', e.message); }

            // Empresa: con FACTURA_VENTA_ENVIO_AUTO=true le llega por WhatsApp y email
            // lo suyo (el enlace de la autofactura, o los datos y el modelo).
            if (exp.clientes?.es_empresa && respuestas.factura_venta) {
                try {
                    await require('../services/facturaVentaAhorro').alConfirmarCobro(await cobroService.cargarExpediente(exp.id), { avisar: false });
                } catch (e) { console.warn('[cobro POST] factura venta envío:', e.message); }
            }
        });
    } catch (e) {
        console.error('[cobro POST]', e.message);
        if (!res.headersSent) res.status(500).json({ error: 'Error del servidor' });
    }
});

router.get('/anexos-upload/:expedienteId', async (req, res) => {
    try {
        const { expedienteId } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion, clientes!cliente_id(nombre_razon_social, apellidos, email, tlf, dni, numero_cuenta, notificaciones_contacto_activas, persona_contacto_email, persona_contacto_tlf, es_empresa, representado, representante_nombre, representante_apellidos, copropietarios)')
            .eq('id', expedienteId)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const doc = exp.documentacion || {};
        // Quiénes firman: todos los cedentes, en el orden de las casillas del
        // convenio y de los Anexos I. Solo el nombre — es lo que la página enseña.
        let cedentes = [];
        try {
            const { cedentesDe } = await loadCedentes();
            cedentes = cedentesDe(exp.clientes || {}).map(c => ({
                // Empresa o particular representado: firma su representante.
                nombre: (c.es_empresa || c.representado) ? ([c.representante_nombre, c.representante_apellidos].filter(Boolean).join(' ') || c.nombre) : c.nombre,
            }));
        } catch (e) { console.warn('[anexos-upload info] cedentes:', e.message); }
        // Anexos rechazados por Brokergy. Mientras el borrador corregido no esté
        // regenerado y enviado, el anexo se retira de la página: si no, el cliente
        // se descarga el mismo PDF erróneo y lo vuelve a firmar mal.
        const rechazoI = rechazoBorrador(doc, 'anexo_i');
        const rechazoC = rechazoBorrador(doc, 'anexo_cesion');
        const bloqI = !!rechazoI?.obsoleto;
        const bloqC = !!rechazoC?.obsoleto;
        // Re-firma pendiente: tenemos su firma, pero es de una versión que ya no vale
        // (típicamente un requerimiento que cambió el importe de la ayuda). El anexo
        // NO puede salir como "ya recibido": si lo hiciera, el cliente abriría el
        // enlace de nuestro propio mensaje y leería que no falta nada por su parte.
        const refirmaI = refirmaPendiente(doc, 'anexo_i');
        const refirmaC = refirmaPendiente(doc, 'anexo_cesion');
        const req0 = doc.requerimiento_firma || null;
        // Vía FM: el «Anexo I» es el ANEXO A, y los documentos generados que firma
        // el cliente (informado F/G, oferta de mantenimiento, Anexo B) van aquí.
        let fmDocs = [];
        try {
            fmDocs = (await fmParaFirmar(expedienteId, 'cliente')).docs
                .map(d => ({ key: d.genera, label: d.label, corto: d.corto, firmado: d.firmado, elige: !!d.variantes }));
        } catch (e) { console.warn('[anexos-upload info] vía FM:', e.message); }
        res.json({
            numero_expediente: exp.numero_expediente,
            cliente: [exp.clientes?.nombre_razon_social, exp.clientes?.apellidos].filter(Boolean).join(' ') || '—',
            cedentes,
            anexo_a: true, // desde el 03/12/2026 todos los expedientes firman el Anexo A
            fm_docs: fmDocs,
            // qué documentos se enviaron / esperamos de vuelta
            anexo_i_pedido: !!(doc.anexo_i_drive_link || doc.anexo_i_sent_at),
            anexo_cesion_pedido: !!(doc.anexo_cesion_drive_link || doc.anexo_cesion_sent_at),
            // anexos YA generados (borrador en Drive) → descargables
            anexo_i_disponible: !!doc.anexo_i_drive_link && !bloqI,
            anexo_cesion_disponible: !!doc.anexo_cesion_drive_link && !bloqC,
            // anexos ENVIADOS al cliente → habilitan la fase de firma (aunque no estén en Drive)
            anexo_i_enviado: !!doc.anexo_i_sent_at && !bloqI,
            anexo_cesion_enviado: !!doc.anexo_cesion_sent_at && !bloqC,
            // rechazos: motivo + si estamos preparando ya la versión corregida
            rechazos: [rechazoI, rechazoC].filter(Boolean).map(r => ({
                doc: r.doc, label: r.label, motivo: r.motivo, at: r.at, preparando: r.obsoleto,
            })),
            // qué ya hemos recibido firmado (un firmado RECHAZADO, o uno del que hemos
            // vuelto a pedir la firma, no cuenta como recibido)
            anexo_i_firmado: !!doc.anexo_i_signed_link && !rechazoI && !refirmaI,
            anexo_cesion_firmado: !!doc.anexo_cesion_signed_link && !rechazoC && !refirmaC,
            // Requerimiento en curso: por qué se le vuelve a pedir la firma, con el
            // cambio de importe y el plazo. Sin esto, el cliente recibe otra vez los
            // mismos papeles y no entiende que no es un error nuestro.
            refirma: [refirmaI, refirmaC].filter(Boolean).map(r => ({ doc: r.doc, label: r.label, at: r.at })),
            requerimiento: (refirmaI || refirmaC) && req0 ? {
                at: req0.at || null,
                motivo: req0.motivo || '',
                importe_anterior: req0.importe_anterior ?? null,
                importe_nuevo: req0.importe_nuevo ?? null,
                plazo_dias: req0.plazo_dias ?? null,
                fecha_limite: req0.fecha_limite || null,
            } : null,
            dni_subido: !!(doc.dni_frontal_link && doc.dni_trasero_link),
            // datos del cliente + qué falta por completar
            datos_cliente: buildDatosCliente(exp.clientes, doc),
        });
    } catch (e) {
        console.error('[anexos-upload info] Error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// El cliente completa sus datos (email, DNI/CIF, IBAN) y sube el justificante de
// titularidad bancaria. Misma información que se pide al aceptar la propuesta,
// para los casos en que no se rellenó entonces.
router.post('/anexos-datos/:expedienteId',
    upload.single('justificante'),
    async (req, res) => {
        try {
            const { expedienteId } = req.params;
            const b = req.body || {};
            const { data: exp, error } = await supabase
                .from('expedientes')
                .select('id, numero_expediente, oportunidad_id, cliente_id, documentacion, instalacion, clientes!cliente_id(id_cliente, notificaciones_contacto_activas, contacto_es_partner), oportunidades!oportunidad_id(datos_calculo, ref_catastral, referencia_cliente)')
                .eq('id', expedienteId)
                .maybeSingle();
            if (error) console.error('[anexos-datos] select error:', error.message);
            if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
            const idCliente = exp.clientes?.id_cliente || exp.cliente_id;
            if (!idCliente) return res.status(400).json({ error: 'El expediente no tiene cliente asociado.' });

            // Email/teléfono van a los campos principales o a los de "persona de
            // contacto" según la preferencia del cliente (igual que la propuesta).
            const notif = exp.clientes?.notificaciones_contacto_activas === true;
            // Persona de contacto = el partner: su email y su teléfono no se pisan
            // desde el enlace; lo que se teclea aquí va a los del titular.
            const esPartner = exp.clientes?.contacto_es_partner === true;
            const clienteUpdate = {};
            if (b.nombre_razon_social != null && b.nombre_razon_social !== '') clienteUpdate.nombre_razon_social = b.nombre_razon_social.trim();
            if (b.apellidos != null) clienteUpdate.apellidos = b.apellidos.trim() || null;
            if (b.dni_cif != null && b.dni_cif !== '') clienteUpdate.dni = b.dni_cif.trim().toUpperCase();
            if (b.iban != null && b.iban !== '') clienteUpdate.numero_cuenta = b.iban.replace(/\s+/g, '').toUpperCase();
            // Con el partner de contacto, lo tecleado es del TITULAR (no se pierde).
            if (b.email != null && b.email !== '') {
                if (notif && !esPartner) clienteUpdate.persona_contacto_email = b.email.trim().toLowerCase();
                else clienteUpdate.email = b.email.trim().toLowerCase();
            }
            if (b.telefono != null && b.telefono !== '') {
                if (notif && !esPartner) clienteUpdate.persona_contacto_tlf = b.telefono.trim();
                else clienteUpdate.tlf = b.telefono.trim();
            }

            if (Object.keys(clienteUpdate).length) {
                const { error: upErr } = await supabase.from('clientes').update(normalizeCliente(clienteUpdate)).eq('id_cliente', idCliente);
                if (upErr) {
                    if (upErr.code === '23505') return res.status(409).json({ error: 'Ese DNI/CIF ya está registrado con otro cliente.' });
                    console.error('[anexos-datos] update cliente:', upErr.message);
                    return res.status(500).json({ error: 'No se pudieron guardar los datos.' });
                }
            }

            // Justificante de titularidad bancaria → carpeta raíz del expediente en Drive.
            // Se puede subir SOLO (sin ningún otro dato): el cliente que ya dio el IBAN
            // al aceptar también lo sube aquí (26RES060_328, 02/12/2026).
            const docUpdate = { ...(exp.documentacion || {}) };
            if (req.file) {
                const driveFolderId = exp.oportunidades?.datos_calculo?.drive_folder_id || exp.oportunidades?.datos_calculo?.inputs?.drive_folder_id;
                if (!driveFolderId) {
                    console.error(`[anexos-datos] ${exp.numero_expediente}: sin carpeta de Drive, el justificante no se puede guardar`);
                    return res.status(409).json({ error: 'No hemos podido guardar el justificante. Mándanoslo por WhatsApp y lo subimos nosotros.' });
                }
                {
                    let buf = req.file.buffer;
                    if (req.file.mimetype !== 'application/pdf') buf = await imageToPdf(buf, req.file.mimetype);
                    try {
                        const existing = await driveService.findFileByName(driveFolderId, 'justificante de titularidad bancaria.pdf');
                        if (existing) await driveService.deleteFile(existing);
                    } catch (e) {}
                    const r = await driveService.saveFileToFolder(driveFolderId, 'justificante de titularidad bancaria.pdf', 'application/pdf', buf);
                    if (r?.link) {
                        docUpdate.justificante_titularidad_link = r.link;
                        if (r?.id) { try { await driveService.setFolderPublic(r.id, 'reader'); } catch (e) {} }
                    }
                }
            }
            // Campo a campo por la RPC de merge (regla 22): reescribir `documentacion`
            // entera pisaba lo que otra ruta hubiera guardado entre medias.
            if (docUpdate.justificante_titularidad_link !== (exp.documentacion || {}).justificante_titularidad_link) {
                const { error: rpcErr } = await supabase.rpc('set_expediente_doc_field', {
                    p_oportunidad_id: exp.oportunidad_id,
                    p_field: 'justificante_titularidad_link',
                    p_value: docUpdate.justificante_titularidad_link,
                });
                if (rpcErr) {
                    console.error('[anexos-datos] guardar justificante:', rpcErr.message);
                    return res.status(503).json({ error: 'No se ha podido guardar el justificante. Inténtalo de nuevo en un momento.' });
                }
            } else if (req.file) {
                return res.status(500).json({ error: 'No hemos podido guardar el justificante. Mándanoslo por WhatsApp y lo subimos nosotros.' });
            }

            // Releer cliente para devolver el estado actualizado de "qué falta".
            const { data: cliFresh } = await supabase
                .from('clientes')
                .select('nombre_razon_social, apellidos, email, tlf, dni, numero_cuenta, notificaciones_contacto_activas, persona_contacto_email, persona_contacto_tlf, direccion, codigo_postal, municipio, provincia')
                .eq('id_cliente', idCliente)
                .maybeSingle();
            res.json({ success: true, datos_cliente: buildDatosCliente(cliFresh, docUpdate) });

            // Notificación al admin (background)
            setImmediate(async () => {
                const numexpte = exp.numero_expediente || expedienteId;
                const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
                const adminEmail = process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com';
                const partes = [
                    clienteUpdate.email || clienteUpdate.persona_contacto_email ? 'email' : null,
                    clienteUpdate.tlf || clienteUpdate.persona_contacto_tlf ? 'teléfono' : null,
                    clienteUpdate.dni ? 'DNI/CIF' : null,
                    clienteUpdate.numero_cuenta ? 'IBAN' : null,
                    req.file ? 'justificante bancario' : null,
                ].filter(Boolean).join(' + ') || 'datos';
                // El nº de expediente solo no dice de quién es: se manda la ficha
                // (titular + dirección de la instalación), igual que en el resto
                // de avisos (encargo al certificador, entrega de CIFO…).
                const { data: clienteData } = buildCertClienteData(exp, exp.oportunidades, cliFresh);
                const portalLink = `https://app.brokergy.es/?exp=${exp.id}`;
                const msg = [
                    '📝 *Datos del cliente completados*',
                    `Expediente: *${numexpte}*`,
                    clienteData.nombre ? `Cliente: *${clienteData.nombre}*` : null,
                    clienteData.direccionInstalacion ? `Instalación: ${clienteData.direccionInstalacion}` : null,
                    clienteData.direccionCliente ? `Domicilio: ${clienteData.direccionCliente}` : null,
                    `Actualizado: ${partes}`,
                    '',
                    '👉 Ya puedes *generar y enviar los anexos* al cliente para que los firme.',
                ].filter(v => v !== null).join('\n');
                try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) {}
                try {
                    await emailService.sendDatosClienteCompletadosEmail({
                        to: adminEmail,
                        numExp: numexpte,
                        partes,
                        clienteData,
                        portalLink,
                    });
                } catch (e) { console.warn('[anexos-datos] email admin:', e.message); }
            });
        } catch (e) {
            console.error('[anexos-datos] Error:', e);
            res.status(500).json({ error: 'Error al guardar los datos', message: e.message });
        }
    });

// ─── Firmar desde el MÓVIL lo que se está tramitando en el ORDENADOR ─────────
//
// Una firma hecha con el ratón es una mala imitación de la de uno: el pulso va
// en la muñeca, no en la mano. Quien abre el enlace en el PC pide aquí un enlace
// corto, lo enseña como QR, firma con el dedo en su teléfono y la firma vuelve.
// Al móvil NO viaja el documento: solo el nombre de lo que se firma.
//
// Las tres rutas son públicas a propósito —quien firma no tiene cuenta— y el
// token (16 bytes, un solo uso, 10 minutos) es toda la autorización que hay. Por
// eso no llevan NI un dato del expediente: con el token en la mano, lo único que
// se puede hacer es mandar un PNG.
const firmaMovil = require('../services/firmaMovil');

router.post('/firma-movil', async (req, res) => {
    try {
        const enlace = firmaMovil.abrir({
            etiqueta: req.body?.etiqueta,
            caja: req.body?.caja,
            origen: req.get('origin') || req.get('referer'),
        });
        // El QR se dibuja AQUÍ y no en el navegador: la alternativa es meter una
        // librería de QR en un bundle que ya avisa por tamaño, para pintar dos
        // imágenes que solo ve quien firma desde un ordenador. Van también los de
        // las direcciones alternativas —son 3 KB cada uno— para que elegir otra
        // en "¿no conecta?" sea instantáneo y no otra vuelta al servidor.
        const QRCode = require('qrcode');
        const pintar = (u) => QRCode.toDataURL(u, { margin: 1, width: 460 });
        enlace.qr = await pintar(enlace.url);
        enlace.qrAlternativas = await Promise.all(enlace.alternativas.map(pintar));
        res.json(enlace);
    } catch (e) {
        res.status(503).json({ error: e.message });
    }
});

// Lo que ve el TELÉFONO al abrir el enlace. No consume el enlace.
router.get('/firma-movil/:token', (req, res) => {
    const datos = firmaMovil.info(req.params.token);
    if (!datos) return res.status(410).json({ error: 'Este enlace de firma ya no vale. Pide otro desde el ordenador.' });
    res.json(datos);
});

// El TELÉFONO manda la firma.
router.post('/firma-movil/:token', (req, res) => {
    const r = firmaMovil.recibir(req.params.token, req.body?.dataUrl);
    if (r.ok) return res.json({ ok: true });
    const motivos = {
        caducado: [410, 'Este enlace de firma ya no vale. Pide otro desde el ordenador.'],
        usado: [409, 'Con este enlace ya se ha firmado. Pide otro desde el ordenador.'],
        formato: [400, 'La firma no ha llegado bien. Vuelve a intentarlo.'],
        'tamaño': [413, 'La firma ha llegado demasiado grande.'],
    };
    const [codigo, mensaje] = motivos[r.motivo] || [400, 'No se pudo recibir la firma.'];
    res.status(codigo).json({ error: mensaje });
});

// El ORDENADOR pregunta si ya ha llegado. Al entregarla, el enlace se cierra.
router.get('/firma-movil/:token/esperar', (req, res) => {
    res.json(firmaMovil.recoger(req.params.token));
});

// ─── La PÁGINA DEL ENCARGO del certificador (/encargo/:id) ───────────────────
// Todo el encargo en una página para el móvil: qué le toca, a quién llamar,
// dónde es, qué hay y qué se instala, lo que confirmó el cliente, sus fotos y
// los enlaces para subir, firmar y presentar. Ver `services/encargoTecnico.js`.
// El token lleva el TÉCNICO asignado: si el encargo pasa a otro, este deja de valer.
const encargoTecnico = require('../services/encargoTecnico');

router.get('/encargo/:id', async (req, res) => {
    try {
        const e = await encargoTecnico.cargarEncargo({
            negocio: req.query.origen, id: req.params.id, fase: req.query.phase, token: req.query.token,
        });
        res.set('Cache-Control', 'no-store');
        res.json(e);
    } catch (e) {
        if (!e.status) console.error('[encargo]', e.message);
        res.status(e.status || 500).json({ error: e.status ? e.message : 'No se ha podido abrir el encargo ahora mismo.' });
    }
});

// Una foto (o documento) del encargo. Solo de los que la página enseña: nunca
// un fichero cualquiera de Drive por su id.
//   ?sz=400|1600 → la miniatura (también de un PDF o un vídeo)
//   sin sz       → el fichero; un VÍDEO no se descarga por aquí (pesa): se va a Drive.
router.get('/encargo/:id/fichero/:driveId', async (req, res) => {
    try {
        const f = await encargoTecnico.ficheroPermitido({
            negocio: req.query.origen, id: req.params.id, fase: req.query.phase,
            token: req.query.token, driveId: req.params.driveId,
        });
        if (!f) return res.status(404).end();
        const sz = /^\d{2,4}$/.test(String(req.query.sz || '')) ? String(req.query.sz) : null;
        if (sz) {
            const img = await miniaturaDeDrive(req.params.driveId, sz, { bytesSiNo: f.tipo === 'imagen' });
            if (!img) return res.status(404).end();
            res.set('Content-Type', img.type);
            res.set('Cache-Control', 'private, max-age=86400');
            return res.send(img.buf);
        }
        if (f.tipo === 'video') {
            if (!f.enlace) return res.status(404).end();
            return res.redirect(302, f.enlace);
        }
        const buf = await driveService.getFileContent(req.params.driveId);
        if (!buf) return res.status(404).end();
        res.set('Content-Type', f.mime || 'application/octet-stream');
        res.set('Cache-Control', 'private, max-age=3600');
        if (f.nombre) res.set('Content-Disposition', `inline; filename="${encodeURIComponent(f.nombre)}"`);
        res.send(buf);
    } catch (e) {
        console.error('[encargo fichero]', e.message);
        res.status(500).end();
    }
});

// ─── Pintar el CROQUIS de la envolvente desde el MÓVIL ───────────────────────
// Ver `services/croquisMovil.js`. Públicas a propósito —el teléfono no tiene
// sesión— y el token (16 bytes, 30 min de silencio mientras el ordenador no lo
// mire, 12 h como mucho) es toda la autorización. Lo que cambia algo admite un
// `id_local`: sin cobertura el teléfono reintenta, y un reintento de algo que
// sí llegó no puede hacerlo dos veces.
// Al teléfono solo viaja la GEOMETRÍA de la planta (paredes, cartografía del
// Catastro, m² por uso): ni un dato del titular ni del expediente.
const croquisMovil = require('../services/croquisMovil');
const CROQUIS_CERRADO = 'Este enlace ya no vale. Pide otro QR desde el ordenador.';

router.get('/croquis-movil/:token', (req, res) => {
    const datos = croquisMovil.paraMovil(req.params.token);
    if (!datos) return res.status(410).json({ error: CROQUIS_CERRADO });
    res.json(datos);
});

router.get('/croquis-movil/:token/estado', (req, res) => {
    res.json(croquisMovil.estadoMovil(req.params.token));
});

// El TELÉFONO manda lo pintado: el estado ENTERO, terminado y a medias.
router.post('/croquis-movil/:token', (req, res) => {
    const r = croquisMovil.actualizar(req.params.token, req.body || {});
    if (!r.ok) return res.status(410).json({ error: CROQUIS_CERRADO });
    res.json(r);
});

// El TELÉFONO pide que se ajuste a Catastro (o que se aplique tal cual). Lo
// hace el ORDENADOR, que es quien tiene el plano y guarda el trabajo.
router.post('/croquis-movil/:token/ajustar', (req, res) => {
    const r = croquisMovil.pedirAjuste(req.params.token, req.body || {});
    if (r.ok) return res.json(r);
    if (r.motivo === 'vacio') return res.status(400).json({ error: 'No hay nada pintado todavía.' });
    res.status(410).json({ error: CROQUIS_CERRADO });
});

// El TELÉFONO pide que se DELIMITE la vivienda con el contorno que ha dibujado
// (o que se quite el que hay). Lo hace el ORDENADOR, por el mismo camino que su
// botón «Delimitar adosado». Con `id_local`, un reenvío no lo pide dos veces.
router.post('/croquis-movil/:token/vivienda', (req, res) => {
    const r = croquisMovil.pedirVivienda(req.params.token, req.body || {});
    if (r.ok) return res.json(r);
    if (r.motivo === 'vacio') return res.status(400).json({ error: 'El contorno necesita al menos tres esquinas.' });
    if (r.motivo === 'pequeno') return res.status(400).json({ error: 'Ese contorno es demasiado pequeño para ser una vivienda.' });
    res.status(410).json({ error: CROQUIS_CERRADO });
});

// El TELÉFONO dice contra qué da una pared (exterior · vecino · local). Lo
// aplica el ORDENADOR, que es quien guarda el trabajo del plano.
router.post('/croquis-movil/:token/contra', (req, res) => {
    const r = croquisMovil.pedirContra(req.params.token, req.body || {});
    if (r.ok) return res.json(r);
    if (r.motivo === 'pared') return res.status(400).json({ error: 'Esa pared no es de esta planta.' });
    if (r.motivo === 'tipo') return res.status(400).json({ error: 'Una pared da al exterior, al vecino o a un local.' });
    res.status(410).json({ error: CROQUIS_CERRADO });
});

// La PIZARRA del teléfono: lo dibujado a mano (un muro, una ventana, la goma…)
// ya interpretado allí. Lo aplica el ORDENADOR, en orden, con su misma pizarra.
router.post('/croquis-movil/:token/pizarra', express.json({ limit: '64kb' }), (req, res) => {
    const r = croquisMovil.pedirPizarra(req.params.token, req.body || {});
    if (r.ok) return res.json(r);
    if (r.motivo === 'accion') return res.status(400).json({ error: 'No se ha entendido lo dibujado (o esa pared ya no está).' });
    res.status(410).json({ error: CROQUIS_CERRADO });
});

// ── Las FOTOS de las paredes, desde el mismo enlace ──────────────────────────
// El técnico está delante de la fachada con la planta en el teléfono: toca la
// pared, le hace la foto y se leen sus huecos. Se usan LAS MISMAS funciones que
// la ventana del ordenador (`paredFotoService`, `paredOcrService`), así que una
// foto hecha aquí es idéntica a una subida allí. Solo sobre las paredes de ESTA
// planta, y con tope de subidas y de lecturas por sesión.
const uploadFotoMovil = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 12 * 1024 * 1024, files: 1 },
});
const fotosPared = require('../services/paredFotoService');

async function contextoFotos(req, res) {
    const f = croquisMovil.paraFotos(req.params.token);
    if (!f) { res.status(410).json({ error: CROQUIS_CERRADO }); return null; }
    const ctx = await require('../services/ceeEnvolventeCex').cargarExpediente(f.expediente, f.negocio);
    if (!ctx) { res.status(404).json({ error: 'El expediente ya no existe.' }); return null; }
    return { ...f, expediente: ctx.expediente };
}

// Las fotos que ya tiene cada pared de esta planta (reconciliadas con Drive).
router.get('/croquis-movil/:token/fotos', async (req, res) => {
    try {
        const c = await contextoFotos(req, res);
        if (!c) return;
        const todas = await fotosPared.estado(c.expediente);
        const ids = new Set(c.paredes.map(p => p.id));
        const salida = {};
        for (const [clave, lista] of Object.entries(todas)) {
            if (!ids.has(clave)) continue;   // ni huecos ni paredes de otra planta
            salida[clave] = (lista || []).map(x => ({
                drive_id: x.drive_id, nombre: x.nombre, origen: x.origen, roto: !!x.roto,
                lectura: x.lectura ? { ventanas: x.lectura.ventanas ?? null, puertas: x.lectura.puertas ?? null } : null,
            }));
        }
        res.json({ fotos: salida });
    } catch (e) {
        console.error('[croquis-movil] fotos:', e.message);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Los bytes de UNA foto de una pared de esta planta (para verla en el teléfono).
router.get('/croquis-movil/:token/fotos/:driveId', async (req, res) => {
    try {
        const c = await contextoFotos(req, res);
        if (!c) return;
        const guardadas = fotosPared.fotosDe(c.expediente);
        const es = c.paredes.some(p => (guardadas[p.id] || []).some(x => x.drive_id === req.params.driveId));
        if (!es) return res.status(404).json({ error: 'Esa foto no es de esta planta.' });
        const f = await fotosPared.bytesDe(c.expediente, req.params.driveId);
        res.setHeader('Content-Type', f.mimeType);
        res.setHeader('Cache-Control', 'private, max-age=3600');
        res.send(f.buffer);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Sube UNA foto y la pega a esa pared.
//
// Con `id_local` (la foto que el teléfono tenía en cola sin cobertura), un
// reenvío de una subida que SÍ llegó —se perdió la respuesta— devuelve la de
// entonces en vez de pegar la misma foto dos veces.
router.post('/croquis-movil/:token/fotos', uploadFotoMovil.single('file'), async (req, res) => {
    try {
        const idLocal = req.query.id_local || req.body?.id_local;
        const antes = croquisMovil.yaHecho(req.params.token, 'subida', idLocal);
        if (antes) return res.json(antes);
        const c = await contextoFotos(req, res);
        if (!c) return;
        const muro = croquisMovil.pared(req.params.token, req.query.pared || req.body?.pared);
        if (!muro) return res.status(400).json({ error: 'Esa pared no es de esta planta.' });
        if (!croquisMovil.puedeSubir(req.params.token)) {
            return res.status(429).json({ error: `Ya se han subido ${croquisMovil.MAX_SUBIDAS} fotos desde este enlace. Pide otro QR.` });
        }
        if (!req.file) return res.status(400).json({ error: 'No ha llegado ninguna foto.' });
        const puesta = await fotosPared.subir(c.expediente, muro.id, req.file, 'móvil (croquis)');
        croquisMovil.apuntarFoto(req.params.token, { subida: true });
        const salida = { ok: true, puesta: { drive_id: puesta.drive_id, nombre: puesta.nombre, origen: puesta.origen } };
        croquisMovil.apuntarHecho(req.params.token, 'subida', idLocal, salida);
        res.json(salida);
    } catch (e) {
        console.error('[croquis-movil] subir foto:', e.message);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Lee los huecos de UNA foto de esa pared. PROPONE: no toca el plano.
// Con `id_local`, un reenvío tras perder la respuesta no paga otra lectura.
router.post('/croquis-movil/:token/fotos/leer', async (req, res) => {
    try {
        const { pared: id, drive_id: driveId, aspecto, id_local: idLocal } = req.body || {};
        const antes = croquisMovil.yaHecho(req.params.token, 'lectura', idLocal);
        if (antes) return res.json(antes);
        const c = await contextoFotos(req, res);
        if (!c) return;
        const muro = croquisMovil.pared(req.params.token, id);
        if (!muro) return res.status(400).json({ error: 'Esa pared no es de esta planta.' });
        if (muro.admite === false) {
            return res.status(400).json({ error: 'Esta pared no es una fachada: aquí no se cuentan ventanas.' });
        }
        const lista = fotosPared.fotosDe(c.expediente)[muro.id] || [];
        if (!lista.some(x => x.drive_id === driveId)) {
            return res.status(404).json({ error: 'Esa foto no está en esta pared.' });
        }
        if (!croquisMovil.gastaLectura(req.params.token)) {
            return res.status(429).json({ error: `Ya se han leído ${croquisMovil.MAX_LECTURAS} fotos desde este enlace. Pide otro QR.` });
        }
        const f = await fotosPared.bytesDe(c.expediente, driveId);
        // La PARED la pone la sesión —lo que midió el ordenador—, nunca el teléfono:
        // de su largo sale la escala con la que se estiman las medidas.
        const lectura = await require('../services/paredOcrService').leerFachada(
            [{ name: f.nombre, buffer: f.buffer, mimeType: f.mimeType }],
            { nombre: muro.nombre || muro.id, orientacion: muro.orientacion, largo: muro.largo, alto: muro.alto },
            { aspecto: Number(aspecto) || null });
        try { await fotosPared.sellarLectura(c.expediente, muro.id, [driveId], lectura); }
        catch (e) { console.warn('[croquis-movil] sellar lectura:', e.message); }
        croquisMovil.apuntarFoto(req.params.token);
        croquisMovil.apuntarHecho(req.params.token, 'lectura', idLocal, lectura);
        res.json(lectura);
    } catch (e) {
        console.error('[croquis-movil] leer foto:', e.message);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// Lo revisado en el teléfono, para que lo ponga en el plano el ORDENADOR.
router.post('/croquis-movil/:token/huecos', (req, res) => {
    const r = croquisMovil.pedirHuecos(req.params.token, req.body || {});
    if (r.ok) return res.json(r);
    const errores = {
        pared: [400, 'Esa pared no es de esta planta.'],
        no_admite: [400, 'Esta pared no es una fachada: aquí no van ventanas.'],
        vacio: [400, 'No hay ningún hueco marcado.'],
        pendiente: [409, 'El ordenador aún está poniendo los anteriores. Espera un momento.'],
    };
    const [st, msg] = errores[r.motivo] || [410, CROQUIS_CERRADO];
    res.status(st).json({ error: msg });
});

// Cómo están las paredes ahora (huecos, nombre…), sin la geometría.
router.get('/croquis-movil/:token/paredes', (req, res) => {
    const r = croquisMovil.paredesMovil(req.params.token);
    if (!r) return res.status(410).json({ error: CROQUIS_CERRADO });
    res.json(r);
});

router.post('/anexos-upload/:expedienteId',
    upload.fields([
        { name: 'anexo_i', maxCount: 1 },
        { name: 'anexo_cesion', maxCount: 1 },
        { name: 'dni_frontal', maxCount: 1 },
        { name: 'dni_trasero', maxCount: 1 },
        // Un ÚNICO fichero con el documento de identidad entero (lo normal cuando
        // el cliente ya lo tiene escaneado: un PDF con las dos caras). Es una
        // alternativa a las dos fotos, no un añadido.
        { name: 'dni_pdf', maxCount: 1 },
        // VARIOS CEDENTES: el DNI de cada uno de los demás (índices 1..4), con
        // las mismas dos vías que el del titular.
        ...[1, 2, 3, 4].flatMap(i => [
            { name: `dni_frontal_${i}`, maxCount: 1 },
            { name: `dni_trasero_${i}`, maxCount: 1 },
            { name: `dni_pdf_${i}`, maxCount: 1 },
        ]),
        // Vía FM: los documentos generados que firma el cliente (fm_informado_fg…).
        ...CAMPOS_FM_CLIENTE.map(k => ({ name: `fm_${k}`, maxCount: 1 })),
        // El TRAZO de la firma a mano (PNG transparente, recortado), del titular y
        // de cada cedente, para poder reutilizarlo en un requerimiento (regla 258).
        { name: 'firma_png', maxCount: 1 },
        ...[1, 2, 3, 4].map(i => ({ name: `firma_png_${i}`, maxCount: 1 })),
    ]),
    async (req, res) => {
        try {
            const { expedienteId } = req.params;
            const cesionFirma = (req.body?.cesion_firma || '').toLowerCase() === 'electronica' ? 'electronica' : 'manuscrita';
            // De dónde sale la firma manuscrita: 'asistente' = la trazó el cliente
            // con el dedo sobre el borrador que le servimos nosotros; sin valor =
            // el escaneo de un papel, como hasta ahora. No cambia el documento,
            // pero es lo que después nadie puede reconstruir mirando el PDF.
            const firmaOrigen = (req.body?.firma_origen || '').toLowerCase() === 'asistente' ? 'asistente' : null;
            // Oferta de mantenimiento firmada en digital: lo que el cliente ELIGIÓ
            // (la versión marcada que ha firmado). En papel no viene: lo marca a mano.
            const decisionMant = ['acepta', 'desiste'].includes(String(req.body?.mantenimiento_decision || '')) ? String(req.body.mantenimiento_decision) : null;
            const anexoIFile   = req.files?.anexo_i?.[0] || null;
            const cesionFile   = req.files?.anexo_cesion?.[0] || null;
            const dniFrontFile = req.files?.dni_frontal?.[0] || null;
            const dniBackFile  = req.files?.dni_trasero?.[0] || null;
            const dniPdfFile   = req.files?.dni_pdf?.[0] || null;
            // DNI de los demás cedentes: { i, frontal, trasero, pdf }.
            const dnisExtra = [1, 2, 3, 4].map(i => ({
                i,
                frontal: req.files?.[`dni_frontal_${i}`]?.[0] || null,
                trasero: req.files?.[`dni_trasero_${i}`]?.[0] || null,
                pdf: req.files?.[`dni_pdf_${i}`]?.[0] || null,
            })).filter(d => d.frontal || d.trasero || d.pdf);
            const fmFiles = CAMPOS_FM_CLIENTE
                .map(k => ({ genera: k, file: req.files?.[`fm_${k}`]?.[0] || null }))
                .filter(x => x.file);

            if (!anexoIFile && !cesionFile && !dniFrontFile && !dniBackFile && !dniPdfFile && !fmFiles.length) {
                return res.status(400).json({ error: 'No se ha recibido ningún archivo' });
            }
            // Si la Cesión es manuscrita, necesitamos el DNI para anexarlo: las dos
            // caras, o el documento entero en un solo fichero.
            if (cesionFile && cesionFirma === 'manuscrita' && !dniPdfFile && (!dniFrontFile || !dniBackFile)) {
                return res.status(400).json({ error: 'Para una firma manuscrita del Anexo de Cesión necesitamos la foto del DNI por la cara delantera y la trasera (o el PDF con las dos caras).' });
            }

            const { data: exp, error } = await supabase
                .from('expedientes')
                .select('id, numero_expediente, documentacion, instalacion, clientes!cliente_id(nombre_razon_social, apellidos, dni, tlf, email, direccion, codigo_postal, municipio, provincia, copropietarios), oportunidades!oportunidad_id(datos_calculo, ref_catastral, referencia_cliente)')
                .eq('id', expedienteId)
                .maybeSingle();
            if (error) console.error('[anexos-upload] select error:', error.message);
            if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

            // VARIOS CEDENTES: con la Cesión firmada a mano, el DNI de TODOS se anexa
            // (es lo que identifica a cada uno de los que comparecen).
            let nCedentes = 1;
            try { nCedentes = (await loadCedentes()).cedentesDe(exp.clientes || {}).length; } catch (_) { /* uno */ }
            if (cesionFile && cesionFirma === 'manuscrita' && nCedentes > 1) {
                const faltan = [];
                for (let i = 1; i < nCedentes; i++) {
                    const d = dnisExtra.find(x => x.i === i);
                    if (!d || (!d.pdf && (!d.frontal || !d.trasero))) faltan.push(i + 1);
                }
                if (faltan.length) return res.status(400).json({ error: `Falta el DNI (las dos caras o el PDF) del firmante ${faltan.join(', ')}: con varios propietarios que firman, se anexa el de cada uno.` });
            }

            const driveFolderId = exp.oportunidades?.datos_calculo?.drive_folder_id || exp.oportunidades?.datos_calculo?.inputs?.drive_folder_id;
            if (!driveFolderId) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });

            const numexpte = exp.numero_expediente || expedienteId;
            const subfolderId = await driveService.getOrCreateSubfolder(driveFolderId, '6. ANEXOS CAE');

            // PDF de un fichero subido (los anexos/DNI pueden venir como imagen o PDF).
            const toPdfBuffer = async (file) => {
                if (!file) return null;
                if (file.mimetype === 'application/pdf') return file.buffer;
                if ((file.mimetype || '').startsWith('image/')) return imageToPdf(file.buffer, file.mimetype);
                // Desconocido: intentamos tratarlo como PDF.
                return file.buffer;
            };
            // El fichero anterior NO se borra: se archiva en "6. ANEXOS CAE/OLD" como
            // `{nombre}_OLD`. Cuando esta subida es la corrección de un anexo RECHAZADO,
            // el PDF que se rechazó es justo el que queda archivado — sin eso, el motivo
            // del rechazo quedaba en el historial pero la versión mala desaparecía.
            // Mismo versionado que el alta desde la app (POST /documents/upload).
            const saveReplacing = async (name, buffer) => {
                try {
                    const existing = await driveService.findFileByName(subfolderId, name);
                    if (existing) await driveService.archiveExistingToOld(subfolderId, existing, name);
                } catch (e) { console.warn('[anexos-upload] no se pudo archivar el previo:', e.message); }
                const r = await driveService.saveFileToFolder(subfolderId, name, 'application/pdf', buffer);
                if (r?.id) { try { await driveService.setFolderPublic(r.id, 'reader'); } catch (e) {} }
                return r;
            };

            let docUpdate = { ...(exp.documentacion || {}) };
            const recibido = [];
            const camposSubidos = [];

            // Anexo A firmado (antes Anexo I: mismo hueco, otro nombre; desde el 03/12/2026 en todos)
            if (anexoIFile) {
                const buf = await toPdfBuffer(anexoIFile);
                const r = await saveReplacing(`${numexpte} - Anexo A_fdo.pdf`, buf);
                if (r?.link) {
                    docUpdate.anexo_i_signed_link = r.link; camposSubidos.push('anexo_i_signed_link'); recibido.push(`Anexo A firmado`);
                    if (firmaOrigen) docUpdate.anexo_i_firma_origen = firmaOrigen;
                }
            }

            // Vía FM: informado F/G, oferta de mantenimiento, Anexo B. Van a su
            // apartado del gestor; el sello, en la copia que se guarda al final
            // (esta ruta reescribe `documentacion` entera: un RPC aparte se perdería).
            if (fmFiles.length) {
                const fm = await fmParaFirmar(expedienteId, 'cliente');
                for (const { genera, file } of fmFiles) {
                    const d = fm.docs.find(x => x.genera === genera);
                    if (!d || !fm.op) { console.warn(`[anexos-upload] ${genera}: no se le ha pedido`); continue; }
                    const { entrada } = await guardarFirmadoFm({
                        exp: { ...fm.exp, fm_docs: docUpdate.fm_docs || fm.exp.fm_docs }, op: fm.op, doc: d,
                        buffer: await toPdfBuffer(file), subidoPor: 'cliente', sellar: false,
                    });
                    const eligio = genera === 'oferta_mantenimiento' && d.variantes && decisionMant ? decisionMant : null;
                    docUpdate.fm_docs = { ...(docUpdate.fm_docs || {}), [genera]: { ...entrada, ...(firmaOrigen ? { firma_origen: firmaOrigen } : {}), decision_cliente: eligio } };
                    recibido.push(eligio ? `${d.corto} firmada (${eligio === 'acepta' ? 'la acepta' : 'no la acepta'})` : `${d.corto} firmado`);
                }
            }

            // DNI (delantera + trasera) → UNA sola página (delante arriba, detrás abajo).
            let dniOnePage = null, dniFrontPdf = null, dniBackPdf = null;
            // Un solo fichero con el documento entero manda sobre las caras: si lo
            // ha subido es porque es lo que tiene, y ya viene montado.
            if (dniPdfFile) dniOnePage = await toPdfBuffer(dniPdfFile);
            else if (dniFrontFile && dniBackFile) {
                dniOnePage = await dniTwoSidesOnePage(dniFrontFile.buffer, dniBackFile.buffer);
            }
            if (dniOnePage) {
                const r = await saveReplacing(`${numexpte} - DNI.pdf`, dniOnePage);
                if (r?.link) { docUpdate.dni_link = r.link; }
                // Borrar posibles ficheros antiguos con las caras sueltas.
                try {
                    for (const old of [`${numexpte} - DNI_frontal.pdf`, `${numexpte} - DNI_trasero.pdf`]) {
                        const ex = await driveService.findFileByName(subfolderId, old);
                        if (ex) await driveService.deleteFile(ex);
                    }
                } catch (e) { }
                recibido.push('Foto del DNI');
            } else {
                // Fallback (p. ej. si una cara viene como PDF/HEIC): caras sueltas como antes.
                if (dniFrontFile) { dniFrontPdf = await toPdfBuffer(dniFrontFile); const r = await saveReplacing(`${numexpte} - DNI_frontal.pdf`, dniFrontPdf); if (r?.link) docUpdate.dni_frontal_link = r.link; }
                if (dniBackFile) { dniBackPdf = await toPdfBuffer(dniBackFile); const r = await saveReplacing(`${numexpte} - DNI_trasero.pdf`, dniBackPdf); if (r?.link) docUpdate.dni_trasero_link = r.link; }
                if (dniFrontFile || dniBackFile) recibido.push('Foto del DNI');
            }

            // DNI de los demás cedentes: una página cada uno, en el orden de las firmas.
            const dniExtraPaginas = [];
            for (const d of dnisExtra.sort((a, b) => a.i - b.i)) {
                let una = null;
                if (d.pdf) una = await toPdfBuffer(d.pdf);
                else if (d.frontal && d.trasero) una = await dniTwoSidesOnePage(d.frontal.buffer, d.trasero.buffer);
                if (!una) continue;
                const r = await saveReplacing(`${numexpte} - DNI ${d.i + 1}.pdf`, una);
                if (r?.link) docUpdate[`dni_${d.i + 1}_link`] = r.link;
                dniExtraPaginas.push(una);
            }
            if (dniExtraPaginas.length) recibido.push(`DNI de ${dniExtraPaginas.length} propietario(s) más`);

            // Anexo de Cesión firmado
            if (cesionFile) {
                let cesionPdf = await toPdfBuffer(cesionFile);
                docUpdate.anexo_cesion_firma_tipo = cesionFirma;
                if (firmaOrigen) docUpdate.anexo_cesion_firma_origen = firmaOrigen;
                if (cesionFirma === 'manuscrita') {
                    // Anexar: DNI del cliente (1 página) + DNI del representante de Brokergy.
                    const annexes = [];
                    if (dniOnePage) annexes.push(dniOnePage);
                    else { if (dniFrontPdf) annexes.push(dniFrontPdf); if (dniBackPdf) annexes.push(dniBackPdf); }
                    annexes.push(...dniExtraPaginas);
                    const rep = readRepresentanteDni();
                    if (rep) {
                        try {
                            annexes.push(rep.ext === 'pdf' ? rep.buffer : await imageToPdf(rep.buffer, rep.ext === 'png' ? 'image/png' : 'image/jpeg'));
                        } catch (e) { console.warn('[anexos-upload] DNI representante no anexable:', e.message); }
                    }
                    if (annexes.length) cesionPdf = await mergePdfs(cesionPdf, annexes);
                }
                const r = await saveReplacing(`${numexpte} - Anexo Cesión ahorro_fdo.pdf`, cesionPdf);
                if (r?.link) {
                    docUpdate.anexo_cesion_signed_link = r.link;
                    camposSubidos.push('anexo_cesion_signed_link');
                    // Firma electrónica: el cliente firma primero, falta la contrafirma de
                    // Brokergy (segunda firma digital) antes de poder validar/auditar.
                    // Firma manuscrita: el PDF escaneado ya lleva ambas firmas físicas (más el
                    // DNI anexado) — no hace falta ninguna firma digital adicional de Brokergy.
                    docUpdate.cesion_firmado_brokergy = cesionFirma !== 'electronica';
                    recibido.push(cesionFirma === 'manuscrita' ? 'Anexo de Cesión firmado (con DNI anexado)' : 'Anexo de Cesión firmado (firma electrónica)');
                }
            }

            // Re-firma (p. ej. tras un requerimiento): el slot vuelve a ámbar aunque el
            // anexo anterior estuviera validado, para que se revise la versión nueva.
            docUpdate = invalidarValidacionDocs(docUpdate, camposSubidos, {
                usuario: 'CLIENTE',
                origen: 'firmado por el cliente',
            });

            // Ha llegado la firma nueva: se cierra la petición de volver a firmar y se
            // sella cuándo llegó. Esta ruta NO pasa por mergeDocumentacion (escribe
            // `documentacion` directamente), así que el cierre hay que hacerlo aquí o
            // el expediente seguiría reclamando una firma que ya tiene.
            const ahoraFirma = new Date().toISOString();
            for (const spec of Object.values(BORRADORES_CLIENTE)) {
                if (!camposSubidos.includes(spec.signed)) continue;
                docUpdate[spec.signedAt] = ahoraFirma;
                if (spec.refirma) docUpdate[spec.refirma] = null;
            }

            await supabase.from('expedientes').update({ documentacion: docUpdate }).eq('id', expedienteId);

            res.json({ success: true, recibido });

            // El TRAZO de la firma (PNG) de cada firmante, a «6. ANEXOS CAE» para poder
            // reutilizarlo en un requerimiento (regla 258). Solo la firmada con el dedo
            // en el asistente; aparte, y un fallo no toca lo ya guardado.
            if (firmaOrigen === 'asistente') {
                const pngs = [0, 1, 2, 3, 4]
                    .map(i => ({ i, f: req.files?.[i ? `firma_png_${i}` : 'firma_png']?.[0] }))
                    .filter(x => x.f?.buffer);
                if (pngs.length) setImmediate(async () => {
                    let cedentes = [];
                    try { cedentes = (await loadCedentes()).cedentesDe(exp.clientes || {}); } catch (_) { /* sin nombres */ }
                    const firmasGuardadas = require('../services/firmasGuardadas');
                    for (const { i, f } of pngs) {
                        await firmasGuardadas.guardar(expedienteId, {
                            buffer: f.buffer, indice: i, nombre: cedentes[i]?.nombre || '',
                            origen: 'anexos', documento: recibido.join(' + ') || 'Anexos',
                            driveFolderId, numero: numexpte,
                        }).catch(e => console.warn(`[anexos-upload] firma PNG ${i}:`, e.message));
                    }
                });
            }

            // Si contesta una INEXACTITUD abierta, va solo a su E{n} y al requerimiento
            // (la incidencia sigue abierta). Aparte: el cliente no espera a Drive.
            setImmediate(() => require('../services/inexactitudesLote')
                .colocarCorregidosExpediente(expedienteId, camposSubidos).catch(() => {}));

            // Notificación al admin (background)
            setImmediate(async () => {
                const partes = recibido.join(' + ') || 'documentación';
                const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
                const adminEmail = process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com';
                // Misma ficha (titular + dirección de la instalación) que el resto de avisos.
                const { data: clienteData } = buildCertClienteData(exp, exp.oportunidades, exp.clientes);
                const portalLink = `https://app.brokergy.es/?exp=${exp.id}`;
                // Enlace de CONTRAFIRMA: abre el expediente y lanza ya el popup de
                // Autofirma sobre el Anexo de Cesión firmado por el cliente (igual que
                // el enlace de firma de las fichas del lote: un click y a firmar). Al
                // firmar, el propio flujo lo sube a Drive y lo deja validado.
                const firmaLink = `${portalLink}&firmar=cesion`;
                // Firma electrónica del cliente ⇒ el Convenio de Cesión espera aún la
                // contrafirma de Brokergy (con firma manuscrita el PDF ya va completo).
                const pendienteContrafirma = !!docUpdate.anexo_cesion_signed_link
                    && docUpdate.anexo_cesion_firma_tipo === 'electronica'
                    && !docUpdate.cesion_firmado_brokergy;
                const msg = [
                    pendienteContrafirma ? '✍️ *Anexos firmados — falta tu firma*' : '✅ *Anexos firmados recibidos*',
                    `Expediente: *${numexpte}*`,
                    clienteData.nombre ? `Cliente: *${clienteData.nombre}*` : null,
                    clienteData.direccionInstalacion ? `Instalación: ${clienteData.direccionInstalacion}` : null,
                    `Recibido: ${partes}`,
                    firmaOrigen === 'asistente' ? '✍️ Firmado a mano DESDE EL MÓVIL, sobre el borrador que le servimos.' : null,
                    ...(pendienteContrafirma
                        ? ['', `El cliente firmó *electrónicamente*: falta la firma de Brokergy en el Anexo de Cesión.\nAbre este enlace y se lanza directamente la firma con Autofirma:\n${firmaLink}`]
                        : []),
                ].filter(v => v !== null).join('\n');
                try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) { console.error('[anexos-upload] WA notify:', e.message); }
                try {
                    await emailService.sendAnexosFirmadosEmail({
                        to: adminEmail,
                        numExp: numexpte,
                        partes,
                        clienteData,
                        cesionLink: docUpdate.anexo_cesion_signed_link || null,
                        anexoILink: docUpdate.anexo_i_signed_link || null,
                        portalLink,
                        firmaLink,
                        pendienteContrafirma,
                    });
                } catch (e) { console.error('[anexos-upload] Email notify:', e.message); }
            });
        } catch (e) {
            console.error('[anexos-upload] Error:', e);
            res.status(500).json({ error: 'Error al procesar la subida', message: e.message });
        }
    });

// Descarga (proxy) del PDF del anexo generado para que el cliente lo firme.
// Sirve el contenido desde Drive vía la cuenta de servicio (no depende de que el
// fichero sea público). doc ∈ anexo_i | cesion.
router.get('/anexos-upload/:expedienteId/descargar/:doc', async (req, res) => {
    try {
        const { expedienteId, doc } = req.params;
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('numero_expediente, documentacion')
            .eq('id', expedienteId)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const d = exp.documentacion || {};
        // Vía FM: un documento generado que firma el cliente (solo si su ficha lo
        // pide y el borrador existe: `fmParaFirmar`).
        if (CAMPOS_FM_CLIENTE.includes(doc)) {
            const fm = await fmParaFirmar(expedienteId, 'cliente');
            const f = fm.docs.find(x => x.genera === doc);
            // Oferta de mantenimiento: la versión MARCADA que ha elegido el cliente
            // (`?decision=acepta|desiste`); sin elegir, la de papel.
            const decision = String(req.query.decision || '');
            const v = f?.variantes && ['acepta', 'desiste'].includes(decision) ? f.variantes[decision] : null;
            const fid = v ? (v.drive_id || (String(v.drive_link || '').match(/[-\w]{25,}/) || [])[0])
                : (f?.drive_id || (String(f?.drive_link || '').match(/[-\w]{25,}/) || [])[0]);
            if (!fid) return res.status(404).json({ error: 'Documento no disponible' });
            const buf = await require('../services/driveService').getFileContent(fid);
            if (!buf || !buf.length) return res.status(404).json({ error: 'No se pudo obtener el documento' });
            res.setHeader('Content-Type', 'application/pdf');
            res.setHeader('Content-Disposition', `attachment; filename="${exp.numero_expediente} - ${f.fichero}.pdf"`);
            return res.send(buf);
        }
        const link = doc === 'anexo_i' ? d.anexo_i_drive_link : doc === 'cesion' ? d.anexo_cesion_drive_link : null;
        if (!link) return res.status(404).json({ error: 'Documento no disponible' });
        // Anexo rechazado y todavía sin corregir: no se sirve. La página ya no lo
        // ofrece, pero una pestaña abierta de antes o el enlace del email seguirían
        // bajando el PDF erróneo — y firmarlo otra vez es justo lo que evitamos.
        const rechazo = rechazoBorrador(d, doc === 'anexo_i' ? 'anexo_i' : 'anexo_cesion');
        if (rechazo?.obsoleto) {
            return res.status(409).json({
                error: 'Este documento tenía un error y lo estamos corrigiendo. Te enviaremos la versión corregida para que la firmes.',
                motivo: rechazo.motivo || null,
            });
        }
        const fileId = (String(link).match(/[-\w]{25,}/) || [])[0];
        if (!fileId) return res.status(400).json({ error: 'Enlace no válido' });
        const { getFileContent } = require('../services/driveService');
        const buf = await getFileContent(fileId);
        if (!buf || !buf.length) return res.status(404).json({ error: 'No se pudo obtener el documento' });
        const anexoI = 'Anexo A';
        const fname = doc === 'anexo_i' ? `${exp.numero_expediente} - ${anexoI}.pdf` : `${exp.numero_expediente} - Anexo Cesion.pdf`;
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
        res.send(buf);
    } catch (e) {
        console.error('[anexos descargar] Error:', e.message);
        res.status(500).json({ error: 'Error al descargar el documento' });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// REGISTRO DEL CEE EN LA COMUNIDAD — /firmar-registro-cee/:id (regla 255)
// Los papeles que el PROPIETARIO firma para que el técnico registre el CEE donde la
// comunidad los pide (Valencia: delegación + acta de visita; Andalucía: Anexo II),
// con el MISMO asistente de firma a mano que el Convenio. El UUID del expediente es
// la credencial del enlace (mismo patrón que /firmar-anexos). No se devuelve ni un
// enlace de Drive ni un dato personal más que el nombre para saludar.
// ─────────────────────────────────────────────────────────────────────────────
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const registroCcaa = () => require('../services/registroCeeCcaa');

router.get('/registro-ccaa/:id', async (req, res) => {
    if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Enlace no válido' });
    try {
        const ctx = await registroCcaa().contexto(req.params.id);
        if (!ctx.comunidad) return res.status(404).json({ error: 'Este expediente no necesita documentos para registrar el certificado' });
        res.json({
            numero_expediente: ctx.numero,
            cliente_nombre: String(ctx.cli?.nombre_razon_social || '').split(/\s+/)[0] || '',
            comunidad: ctx.comunidad,
            docs: ctx.docs.map(d => ({ clave: d.clave, titulo: d.titulo, corto: d.corto, enMensaje: d.enMensaje, firmado: d.firmado || d.omitido, disponible: !d.problema })),
            pendientes: ctx.pendientes.filter(d => !d.problema).map(d => d.clave),
            dni_tenemos: ctx.dniTenemos,
            firmado_at: ctx.registro.firmado_at || null,
        });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo cargar' });
    }
});

// El PDF relleno con la fecha de HOY, para leerlo y firmarlo.
router.get('/registro-ccaa/:id/descargar/:doc', async (req, res) => {
    if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Enlace no válido' });
    try {
        const r = registroCcaa();
        const ctx = await r.contexto(req.params.id);
        if (!ctx.comunidad) return res.status(404).json({ error: 'Documento no disponible' });
        const buf = await r.generarPdf(ctx, req.params.doc);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${ctx.numero} - ${req.params.doc}.pdf"`);
        res.setHeader('Cache-Control', 'no-store');
        res.send(buf);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo generar el documento' });
    }
});

// Lo firmado (los PDF ya estampados por el navegador) + el DNI.
router.post('/registro-ccaa/:id',
    upload.fields([
        { name: 'delegacion', maxCount: 1 }, { name: 'acta', maxCount: 1 }, { name: 'anexo_ii', maxCount: 1 },
        { name: 'representacion', maxCount: 1 },
        { name: 'dni_frontal', maxCount: 1 }, { name: 'dni_trasero', maxCount: 1 }, { name: 'dni_pdf', maxCount: 1 },
        { name: 'firma_png', maxCount: 1 },
    ]),
    async (req, res) => {
        if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Enlace no válido' });
        try {
            const r = registroCcaa();
            const ctx = await r.contexto(req.params.id);
            if (!ctx.comunidad) return res.status(404).json({ error: 'Este expediente no necesita documentos' });
            const f = req.files || {};
            const firmados = {};
            for (const d of ctx.docs) {
                const x = f[d.clave]?.[0];
                if (!x) continue;
                if (x.mimetype !== 'application/pdf' && !/\.pdf$/i.test(x.originalname || '')) return res.status(400).json({ error: `${d.corto}: tiene que ser un PDF` });
                firmados[d.clave] = x.buffer;
            }
            const out = await r.guardarFirmados(ctx, firmados, {
                pdf: f.dni_pdf?.[0]?.buffer || null,
                frontal: f.dni_frontal?.[0] || null,
                trasero: f.dni_trasero?.[0] || null,
            }, { origen: req.body?.firma_origen === 'asistente' ? 'asistente' : 'papel' });
            res.json({ ok: true, recibido: out.recibido });

            // El trazo (PNG) de la firma con el dedo, para reutilizarlo (regla 258).
            const png = f.firma_png?.[0]?.buffer;
            if (png && req.body?.firma_origen === 'asistente') setImmediate(() => {
                const documento = ctx.docs.filter(d => firmados[d.clave]).map(d => d.corto || d.titulo).join(' + ') || 'Registro del CEE';
                require('../services/firmasGuardadas').guardar(ctx.exp?.id || req.params.id, {
                    buffer: png, indice: 0, nombre: ctx.cli?.es_empresa
                        ? [ctx.cli?.representante_nombre, ctx.cli?.representante_apellidos].filter(Boolean).join(' ')
                        : [ctx.cli?.nombre_razon_social, ctx.cli?.apellidos].filter(Boolean).join(' '),
                    origen: 'registro_ccaa', documento, numero: ctx.numero,
                }).catch(e => console.warn('[registro-ccaa] firma PNG:', e.message));
            });
        } catch (e) {
            console.error('[registro-ccaa upload]', e.message);
            res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo guardar. Inténtalo de nuevo.' });
        }
    });

// ─────────────────────────────────────────────────────────────────────────────
// FIRMA EN CADENA DEL LOTE POR EL SUJETO OBLIGADO — /firmar-lote/:loteId
// El S.O. recibe el enlace en el email de "Enviar al S.O." y firma en cadena con
// su certificado (Autofirma) los documentos del lote (Anexo I + fichas RES +
// Solicitud de Verificación). Los borradores viven en la carpeta del lote en Drive
// (lotes.documentos_so). El id del lote (UUID) es el secreto del enlace (mismo
// patrón que /firmar-anexos y /subir-cifo). Cada firma se guarda al instante.
// ─────────────────────────────────────────────────────────────────────────────

// Extrae el fileId de Drive de un enlace o lo devuelve tal cual si ya es un id.
function driveFileIdFrom(entry) {
    if (entry?.draft_file_id) return entry.draft_file_id;
    const m = String(entry?.draft_link || '').match(/[-\w]{25,}/);
    return m ? m[0] : null;
}

// ─── La «Vista S.O.» para el propio Sujeto Obligado — /so/:token (03/11/2026) ───
// Solo lectura y calculada en el momento: su obligación y cómo van nuestros lotes.
// El token (128 bits) lo crea el ADMIN desde la Vista S.O. y es todo el acceso; lo
// que sale lo recorta `vistaParaElSo` (sin clientes, ni importes nuestros, ni el
// detalle de lo que no está en un lote). Ver docs/conocimiento/lotes/la-vista-del-sujeto-obligado.md.
router.get('/so/:token', async (req, res) => {
    try {
        const obligacionSo = require('../services/obligacionSo');
        const soId = await obligacionSo.soDelToken(req.params.token);
        if (!soId) return res.status(404).json({ error: 'Enlace no válido o retirado' });
        const { vistaDeSo } = require('./lotes');
        res.set('Cache-Control', 'no-store');
        res.json(await vistaDeSo(soId, req.query.anio, { conDisponible: true }));
    } catch (err) {
        console.error('[GET /public/so]', err.message);
        res.status(err.status === 404 ? 404 : 503).json({ error: err.status === 404 ? 'Enlace no válido o retirado' : 'No se ha podido calcular ahora mismo' });
    }
});

// GET estado de firma del lote (documentos + flags de disponible/firmado).
router.get('/lote-firma/:loteId', async (req, res) => {
    try {
        const { data: lote, error } = await supabase
            .from('lotes').select('id, codigo, sujeto_obligado_id, documentos_so').eq('id', req.params.loteId).maybeSingle();
        if (error || !lote) return res.status(404).json({ error: 'Lote no encontrado' });

        let soNombre = null, representante = null;
        if (lote.sujeto_obligado_id) {
            const { data: so } = await supabase.from('prescriptores')
                .select('razon_social, nombre_responsable, apellidos_responsable').eq('id_empresa', lote.sujeto_obligado_id).maybeSingle();
            if (so) {
                soNombre = so.razon_social || null;
                representante = [so.nombre_responsable, so.apellidos_responsable].filter(Boolean).join(' ') || null;
            }
        }
        // `?r=` acota la página a la RONDA de un requerimiento: solo los documentos
        // que se regeneraron y se mandaron a firmar de nuevo en ese envío. El resto
        // del papeleo del lote (y lo que quedó pendiente de envíos anteriores) no
        // sale aquí. Filtro en services/loteDocs.docsParaFirma.
        const ronda = String(req.query.r || '').trim() || null;
        const { docsParaFirma } = require('../services/loteDocs');
        const paraFirma = docsParaFirma(lote.documentos_so, { ronda });
        // Con VARIOS apoderados, quien firma este envío es el que se selló al
        // mandarlo (`rep_nombre`) y es el que va impreso en los documentos: decir
        // aquí otro nombre confunde justo a quien está a punto de firmar. Solo se
        // usa si todos los documentos de la ronda coinciden.
        const repsEnRonda = [...new Set(paraFirma.map(d => (d.rep_nombre || '').trim()).filter(Boolean))];
        if (repsEnRonda.length === 1) representante = repsEnRonda[0];
        const docs = paraFirma.map(d => ({
            key: d.key, label: d.label, tipo: d.tipo, expediente_id: d.expediente_id || null,
            anchor: d.anchor || null,
            fixedBox: d.fixedBox || null,
            disponible: !!driveFileIdFrom(d),
            firmado: !!d.signed_link,
        }));
        const total = docs.length;
        const firmados = docs.filter(d => d.firmado).length;
        res.json({
            codigo: lote.codigo, sujeto_obligado: soNombre, representante,
            docs, total, firmados, todos_firmados: total > 0 && firmados === total,
            requerimiento: !!ronda,
        });
    } catch (e) {
        console.error('[lote-firma estado] Error:', e.message);
        res.status(500).json({ error: 'Error al cargar el lote' });
    }
});

// GET descarga (proxy) del borrador de un documento del lote desde Drive.
router.get('/lote-firma/:loteId/descargar/:docKey', async (req, res) => {
    try {
        const { loteId, docKey } = req.params;
        const { data: lote, error } = await supabase
            .from('lotes').select('documentos_so').eq('id', loteId).maybeSingle();
        if (error || !lote) return res.status(404).json({ error: 'Lote no encontrado' });
        const entry = (lote.documentos_so || []).find(d => d.key === docKey);
        if (!entry) return res.status(404).json({ error: 'Documento no encontrado' });
        const fileId = driveFileIdFrom(entry);
        if (!fileId) return res.status(404).json({ error: 'Documento no disponible' });
        const buf = await driveService.getFileContent(fileId);
        if (!buf || !buf.length) return res.status(404).json({ error: 'No se pudo obtener el documento' });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${(entry.file_name || 'documento.pdf').replace(/"/g, '')}"`);
        res.send(buf);
    } catch (e) {
        console.error('[lote-firma descargar] Error:', e.message);
        res.status(500).json({ error: 'Error al descargar el documento' });
    }
});

// POST recibe UN documento firmado (base64) y lo guarda en la carpeta del lote.
// La firma en cadena del frontend llama a este endpoint tras cada firma → progreso
// parcial guardado (si el S.O. firma 4 de 7 y para, esos 4 quedan guardados).
router.post('/lote-firma/:loteId/firmar', async (req, res) => {
    try {
        const { loteId } = req.params;
        const { docKey, signedPdfBase64 } = req.body || {};
        if (!docKey || !signedPdfBase64) return res.status(400).json({ error: 'Faltan docKey o el PDF firmado' });

        const { data: lote, error } = await supabase
            .from('lotes').select('id, codigo, drive_folder_id, documentos_so, historial, sujeto_obligado_id').eq('id', loteId).maybeSingle();
        if (error || !lote) return res.status(404).json({ error: 'Lote no encontrado' });
        if (!lote.drive_folder_id) return res.status(409).json({ error: 'El lote no tiene carpeta de Drive' });

        // Guardar el firmado es la MISMA operación venga del enlace público o del
        // panel: services/loteDocs.guardarDocFirmado (misma carpeta, mismo nombre,
        // y retira el visto bueno anterior porque hay que revisar el nuevo).
        const buf = Buffer.from(signedPdfBase64, 'base64');
        let docsSo, idx, saved, todosFirmados, nFirmables, nFirmados;
        try {
            const r = await require('../services/loteDocs').guardarDocFirmado(lote, docKey, buf);
            docsSo = r.docsSo; saved = r.saved; todosFirmados = r.todosFirmados;
            // Se cuentan los documentos que se le PIDIERON al S.O., no todas las
            // entradas del lote: los informes y las facturas del verificador no los
            // firma nadie y hacían que el aviso contara papeles que él nunca vio.
            nFirmables = r.firmables; nFirmados = r.firmados;
            idx = docsSo.findIndex(d => d.key === docKey);
        } catch (e) {
            return res.status(400).json({ error: e.message });
        }
        const historial = Array.isArray(lote.historial) ? [...lote.historial] : [];
        historial.push({
            id: `${Date.now()}_firma_so`, tipo: 'sistema',
            texto: `S.O. firmó "${docsSo[idx].label || docKey}"${todosFirmados ? ' — TODOS los documentos firmados' : ` (${nFirmados}/${nFirmables})`}.`,
            fecha: new Date().toISOString(), usuario: 'Sujeto Obligado',
        });
        await supabase.from('lotes').update({ documentos_so: docsSo, historial, updated_at: new Date().toISOString() }).eq('id', lote.id);

        // Cada firma puede completar un hito: cuando el S.O. termina el Anexo I + las
        // fichas el lote pasa a esperar la oferta, y cuando devuelve la oferta firmada
        // pasa a ENVIADO A VERIFICADOR (que ya sí mueve la carpeta a "07").
        await require('../services/loteDocs').sincronizarEstadoLote(lote.id, {
            docs: docsSo, usuario: 'Sujeto Obligado', motivo: 'firma del S.O.',
        });
        // Re-firmado por un requerimiento → sustituye en la E{n} y va a la carpeta
        // del requerimiento. Aparte: la firma en cadena no espera a Drive.
        if (docsSo[idx]?.requerimiento_at) {
            setImmediate(() => require('../services/inexactitudesLote')
                .colocarRefirmados(lote.id, [docKey], { usuario: 'Sujeto Obligado' }).catch(() => {}));
        }

        // La OFERTA DE VERIFICACIÓN se avisa aparte y siempre: es el hito que
        // desbloquea la verificación, y llega tanto si el S.O. la firma con su
        // certificado como si sube el PDF firmado a mano desde el mismo enlace.
        if (docKey === 'oferta_verificacion') {
            const label = docsSo[idx].label || 'Oferta de verificación';
            const link = saved.link;
            setImmediate(async () => {
                const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
                const adminEmail = process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com';
                const msg = `✍️ *Oferta de verificación firmada*\nLote: *${lote.codigo || lote.id}*\nEl Sujeto Obligado ha firmado la oferta. Ya está en la carpeta del lote en Drive.`;
                try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) {}
                try {
                    await emailService.sendMail({
                        to: adminEmail,
                        subject: `✍️ Oferta de verificación firmada — lote ${lote.codigo || ''}`,
                        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;"><div style="background:linear-gradient(135deg,#f59e0b,#ea580c);padding:20px 28px;"><h2 style="margin:0;color:#fff;font-size:16px;">BROKERGY · Oferta firmada</h2></div><div style="padding:24px;background:#fff;"><p>El Sujeto Obligado ha firmado <strong>${label}</strong> del lote <strong>${lote.codigo || lote.id}</strong>.</p><p style="margin-top:12px;">El PDF firmado está en la carpeta del lote en Drive${link ? `: <a href="${link}">abrir documento</a>` : ''}.</p></div></div>`,
                    });
                } catch (e) {}
            });
        }

        // Al completar todas las firmas, avisar al admin (background).
        if (todosFirmados) {
            setImmediate(async () => {
                const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
                const adminEmail = process.env.ADMIN_EMAIL || 'franciscojavier.moya.s2e2@gmail.com';
                const msg = `✅ *Lote firmado por el S.O.*\nLote: *${lote.codigo || lote.id}*\nEl Sujeto Obligado ha firmado los ${nFirmables} documentos que le mandamos. Ya están en la carpeta del lote en Drive.`;
                try { if (adminPhone) await whatsappService.sendText(adminPhone, msg); } catch (e) {}
                try {
                    await emailService.sendMail({
                        to: adminEmail,
                        subject: `✅ Lote ${lote.codigo || ''} firmado por el S.O.`,
                        html: `<div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;"><div style="background:linear-gradient(135deg,#f59e0b,#ea580c);padding:20px 28px;"><h2 style="margin:0;color:#fff;font-size:16px;">BROKERGY · Lote firmado</h2></div><div style="padding:24px;background:#fff;"><p>El Sujeto Obligado ha firmado <strong>todos</strong> los documentos del lote <strong>${lote.codigo || lote.id}</strong> (${nFirmables} documentos).</p><p style="margin-top:12px;">Los firmados están en la carpeta del lote en Drive. Ya puedes continuar con el envío al verificador.</p></div></div>`,
                    });
                } catch (e) {}
            });
        }

        res.json({ ok: true, todos_firmados: todosFirmados, firmados: nFirmados, total: nFirmables });
    } catch (e) {
        console.error('[lote-firma firmar] Error:', e.message);
        res.status(500).json({ error: e.message || 'Error al guardar el documento firmado' });
    }
});

module.exports = router;
// Para scripts/test_confirmacion_cliente.mjs: la confirmación que se guarda al aceptar.
module.exports.confirmacionDeLaAceptacion = confirmacionDeLaAceptacion;
