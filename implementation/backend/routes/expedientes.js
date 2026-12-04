const express = require('express');
const router = express.Router();
const crypto = require('crypto');
const axios = require('axios');
const supabase = require('../services/supabaseClient');
const { enforceAuth, adminOnly, staffOnly, internalOnly, isStaff, staffOClaveInterna } = require('../middleware/auth');
const { stripDatosCalculoMargin } = require('../utils/financialScrub');
const { getCoordinatesByRC } = require('../services/catastroService');
const { normalizeData, fotosSinBase64 } = require('../utils/normalization');
const { unidadesSinSerie, countUnidades: countUnidadesAero, acsEsOtraMaquina } = require('../utils/aerotermiaUnits');
const {
    validateMemoriaRite, resolvePotenciasCatalogo,
    potenciasCatalogoPendientes, situadoEnPendiente, SITUADO_EN_OPCIONES,
    resolveFechasRite, fechaPruebasPendiente
} = require('../utils/riteValidation');
const { resolveFincaInputs } = require('../utils/fincaInputs');
const { buildRitePayloads, generarRiteFiles } = require('../services/riteGenerador');
const { resolveInstaladorFirmante, aplicarTecnicoRite } = require('../utils/instaladorFirmante');
const emailService = require('../services/emailService');
const whatsappService = require('../services/whatsappService');
const reformaUploadService = require('../services/reformaUploadService');
const botVinculos = require('../services/botVinculos');
const docsAlcance = require('../services/docsAlcance');
const revisionPendienteNotifier = require('../services/revisionPendienteNotifier');
const recordatorios = require('../services/recordatorios');
const { mergeDocumentacion } = require('../utils/mergeDocumentacion');
const anexoFotograficoService = require('../services/anexoFotograficoService');
const cifoService = require('../services/cifoService');
const { applyStatus, stampSeguimientoTimestamps, markCertContact } = require('../services/seguimientoTracking');
const { partnerNotifyTargets, partnerNotifyTarget, contactosDePartner, repartoPartner,
        normalizeContactos, saludoPartner, rolDeDocumento,
        PARTNER_CONTACT_FIELDS,
        CLIENTE_CONTACT_FIELDS, contactosDeCliente, conComercialDeObra } = require('../services/notifyContacts');
const { capitalizar: capitalizarNombre } = require('../services/recordatorios');
const { buildCertClienteData } = require('../services/certClienteData');
const cobroService = require('../services/cobroService');
const { getCertificadorNombre } = require('../services/certificadorLookup');
const { avanzarEstado, ESTADO_RECHAZADO, RECHAZADO_POR, MOTIVOS_RECHAZO, MOTIVO_RECHAZO_MIN } = require('../utils/expedienteEstados');
const { FICHAS } = require('../utils/fichas');
const { syncExpedienteFolderAsync } = require('../services/expedienteFolderSync');

// Qué fichas técnicas pide el CIFO de un expediente (una por MODELO distinto de
// bomba de calor). FUENTE ÚNICA con la app y con cifoService: se importa el módulo
// ESM del frontend, igual que hace cifoService.js con cifoDoc.js. Si esta decisión
// se duplicara aquí, subir a un hueco que el modal ya no enseña respondería 200.
const { asegurarFichaTecnica } = require('../services/fichaTecnicaSlot');

let _fichasTecnicasPromise = null;
function loadFichasTecnicas() {
    if (!_fichasTecnicasPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/fichasTecnicas.js')
        ).href;
        _fichasTecnicasPromise = import(url);
    }
    return _fichasTecnicasPromise;
}

// Qué le falta al INSTALADOR (CIFO por firmar / RITE por registrar) y con qué
// texto se le pide. FUENTE ÚNICA con los dos popups de la app y con la página
// pública del instalador: si se duplicara, el mensaje prometería un documento
// que la página no pide — o al revés.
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

// Lo que confirmó el cliente al aceptar (emisores, placas, aires): el encargo del
// CEE se lo cuenta al certificador. Fuente única con la página de aceptación.
let _confirmacionPromise = null;
function loadConfirmacionCliente() {
    if (!_confirmacionPromise) {
        const url = require('url').pathToFileURL(
            require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/confirmacionCliente.js')
        ).href;
        _confirmacionPromise = import(url);
    }
    return _confirmacionPromise;
}

// ─── Guard global del módulo Expedientes (INTERNO de Brokergy) ────────────────
// Los expedientes son datos internos: VER y gestionar expedientes está reservado a
// ADMIN y CERTIFICADOR (sus asignados). Los partners (PRESCRIPTOR / INSTALADOR /
// DISTRIBUIDOR) quedan fuera de todo el módulo (lista, detalle, gestión), no solo
// de la UI. Cualquier ruta nueva queda protegida por defecto.
//
// Dos tipos de excepción:
//  1) PÚBLICAS: enlaces firmados de email / acuse del certificador y servido de
//     contenido de ficheros vía Drive. No llevan sesión y validan por su cuenta.
//  2) PARTNER: el único punto donde un partner toca este módulo es "aceptar su
//     oportunidad", que crea el expediente (POST /). El propio handler valida la
//     pertenencia de la oportunidad. NO puede ver ni gestionar el expediente luego.
const PUBLIC_EXPEDIENTE_ROUTES = [
    { method: 'POST', re: /^\/[^/]+\/cert-ack\/?$/ },
    // `GET /:id/fichas-tecnicas/:type` y `GET /:id/anexos-cifo/:driveId/content`
    // estuvieron aquí y servían los PDF a cualquiera sin sesión. Solo los piden los
    // modales del CIFO y del RES080, con sesión: les aplica el `internalOnly` de abajo.
    { method: 'GET',  re: /^\/[^/]+\/notify-client\/?$/ },
    { method: 'GET',  re: /^\/[^/]+\/approve-cee-from-email\/?$/ },
    // "Abrir carpeta local del expediente": página pública firmada con HMAC que se
    // pincha desde el email de revisión (sin sesión). Su propio handler valida el token.
    { method: 'GET',  re: /^\/[^/]+\/open-local-folder\/?$/ },
    // Anexo fotográfico (generar/estado): su propio middleware (internalKeyOrAuth)
    // exige sesión interna O la clave interna del MCP.
    { method: 'POST', re: /^\/[^/]+\/anexo-fotografico\/generar\/?$/ },
    { method: 'GET',  re: /^\/[^/]+\/anexo-fotografico\/estado\/?$/ },
    // CIFO (generar/estado): mismo patrón: su propio middleware (internalKeyOrAuth)
    // exige sesión interna O la clave interna del MCP.
    { method: 'POST', re: /^\/[^/]+\/cifo\/generar\/?$/ },
    { method: 'GET',  re: /^\/[^/]+\/cifo\/estado\/?$/ },
    // Solicitud de documentación (info + envío WhatsApp/email): también accesible
    // por el MCP con la clave interna (flujo "revisar → pedir al cliente/instalador").
    { method: 'GET',  re: /^\/[^/]+\/solicitud-info\/?$/ },
    { method: 'POST', re: /^\/[^/]+\/solicitar-faltantes\/?$/ },
    // Recordatorio al certificador: mismo patrón. Lo llama la página de acción del
    // parte diario de seguimiento (routes/acciones.js) con la clave interna, para no
    // duplicar el envío ni el sellado del historial. Su middleware es internalKeyOrAuth.
    { method: 'POST', re: /^\/[^/]+\/notify-certificador\/?$/ },
    // «Pendiente de revisión»: además del certificador con sesión, la app de
    // certificadores al firmar un encargo (services/certapp/crm.js), con la clave
    // interna. Su middleware propio es internalKeyOrAuth.
    { method: 'POST', re: /^\/[^/]+\/notify-review\/?$/ },
    // El visto bueno («Validar»): además del equipo con sesión, la app de
    // certificadores al firmar un encargo al que BROKERGY ya dio el visto bueno en
    // la envolvente (certapp/vistoBueno.js), sin aviso. Su middleware propio es
    // staffOClaveInterna.
    { method: 'POST', re: /^\/[^/]+\/approve-cee\/?$/ },
    // Lo que devuelve la sede cuando presenta la casa (skill presentar-cee): lo sube
    // un script con la clave interna. Su middleware propio es staffOClaveInterna.
    { method: 'POST', re: /^\/[^/]+\/presentacion-cee\/devuelto\/?$/ },
    // Enviar al cliente sus CEE firmados + la guía del IRPF: el WhatsApp solo vive
    // en el backend, así que un script o el MCP entra con la clave interna. Su
    // middleware propio es staffOClaveInterna (guiaIrpfRutas.js).
    { method: 'POST', re: /^\/[^/]+\/guia-irpf\/enviar\/?$/ },
    // El enlace de firma para registrar el CEE en la comunidad (regla 255): el
    // WhatsApp solo vive en el backend. Su middleware propio es staffOClaveInterna.
    { method: 'POST', re: /^\/[^/]+\/registro-ccaa\/enviar\/?$/ },
];
const PARTNER_ALLOWED_ROUTES = [
    { method: 'POST', re: /^\/?$/ }, // POST /api/expedientes → aceptar oportunidad (crea expediente)
];
router.use((req, res, next) => {
    const matches = (list) => list.some(r => r.method === req.method && r.re.test(req.path));
    // Públicas y "aceptar oportunidad": dejamos que el middleware propio de cada
    // ruta (ninguno / enforceAuth con check de pertenencia) resuelva el acceso.
    if (matches(PUBLIC_EXPEDIENTE_ROUTES) || matches(PARTNER_ALLOWED_ROUTES)) return next();
    // Resto del módulo: interno (ADMIN / CERTIFICADOR).
    return internalOnly(req, res, next);
});

// ─── Guard: interno, pero el CERTIFICADOR solo sobre SUS expedientes ─────────
//
// El módulo entero es `internalOnly`, y las rutas que además llevan importes se
// aprietan a `staffOnly`. Pero hay trabajo que es del CERTIFICADOR —leer la placa
// de la caldera, que es su herramienta— y que con `staffOnly` le devolvía un 403
// sobre un botón que sí veía.
//
// Abrirlo no puede significar abrirlo a TODOS los expedientes: el criterio es el
// mismo que ya aplica el detalle (`cee.certificador_id === prescriptor_id`), y se
// comprueba aquí para no repetirlo dentro de cada handler.
const suyoSiCertificador = (req, res, next) => {
    if (isStaff(req)) return next();
    supabase.from('expedientes').select('cee').eq('id', req.params.id).maybeSingle()
        .then(({ data, error }) => {
            if (error || !data) return res.status(404).json({ error: 'Expediente no encontrado' });
            if (String(data.cee?.certificador_id || '') !== String(req.user?.prescriptor_id || '·')) {
                console.warn(`[Expedientes] ${req.user?.rol_nombre} (${req.user?.prescriptor_id}) `
                             + `sobre expediente ajeno ${req.params.id}`);
                return res.status(403).json({ error: 'No autorizado sobre este expediente' });
            }
            next();
        })
        .catch(() => res.status(503).json({ error: 'No se ha podido comprobar el acceso.' }));
};

// ─── Guard mixto: sesión interna O clave interna del MCP ──────────────────────
// Permite el acceso a una ruta tanto al equipo interno (sesión ADMIN/CERTIFICADOR/
// TRABAJADOR) como al servidor MCP (cabecera x-internal-key === INTERNAL_API_KEY).
// Definido aquí arriba (antes que las rutas que lo usan) porque es un `const` y no
// se hoista. Marca req.internalCall = true cuando entra por la clave del MCP.
const internalKeyOrAuth = (req, res, next) => {
    const key = req.headers['x-internal-key'];
    if (key && process.env.INTERNAL_API_KEY && key === process.env.INTERNAL_API_KEY) {
        req.internalCall = true;
        return next();
    }
    return internalOnly(req, res, next);
};

// ─── Ocultar IMPORTES a quien no sea ADMIN ────────────────────────────────────
// Los importes (PRECIO CAE, BENEFICIO BROKERGY, presupuestos…) son SOLO ADMIN.
// El CERTIFICADOR accede al expediente para certificar, pero NO debe ver cifras
// económicas — y no basta con ocultarlas en la UI: hay que sacarlas del payload
// (si no, se ven por DevTools). `datos_calculo` es el estado completo de la
// calculadora y lleva dinero a nivel raíz, en `inputs`, en `result` y en
// `html_propuesta`. Quitamos SOLO las claves de dinero; la energía/demanda
// (surface, Q_net, zona…), la dirección y el estado quedan intactos.
const MONEY_KEYS_DATOS = [
    'caePriceClient', 'caePriceClientRes080', 'caePriceClientFm', 'caePriceSO', 'caePricePrescriptor', 'prescriptorMode',
    'presupuesto', 'presupuestoEnvolvente', 'presupuestoFotovoltaica',
    'discountCertificates', 'includeCommission', 'includeIrpf', 'includeItp',
    'includeIVA', 'includeLegalization', 'legalizationPrice', 'itpPercent',
    'participation', 'aplicarIrpfCae', 'fuelPrice', 'gastoAnualReal',
    'result', 'html_propuesta',
];
const MONEY_KEYS_INPUTS = [
    'cae_client_rate', 'cae_client_rate_res080', 'cae_client_rate_fm', 'cae_so_rate', 'cae_prescriptor_rate', 'cae_prescriptor_mode',
    'include_commission', 'discount_certificates', 'certificates_cost',
    'include_legalization', 'legalization_mode', 'presupuesto', 'importe_total',
];
function stripFinancials(exp) {
    if (!exp || typeof exp !== 'object') return exp;
    const out = { ...exp };
    // instalacion: override económico + presupuesto del expediente.
    if (out.instalacion && typeof out.instalacion === 'object') {
        const inst = { ...out.instalacion };
        delete inst.economico_override;
        delete inst.presupuesto_final;
        delete inst.verificacion; // ahorro verificado = base del margen → solo ADMIN
        out.instalacion = inst;
    }
    // datos_calculo: puede venir como objeto anidado en `oportunidades` (detalle)
    // o directamente en la fila (lista RPC). Cubrimos ambos.
    const scrubDatos = (dc) => {
        if (!dc || typeof dc !== 'object') return dc;
        const clean = { ...dc };
        MONEY_KEYS_DATOS.forEach(k => { delete clean[k]; });
        if (clean.inputs && typeof clean.inputs === 'object') {
            const inp = { ...clean.inputs };
            MONEY_KEYS_INPUTS.forEach(k => { delete inp[k]; });
            clean.inputs = inp;
        }
        return clean;
    };
    if (out.oportunidades?.datos_calculo) {
        out.oportunidades = { ...out.oportunidades, datos_calculo: scrubDatos(out.oportunidades.datos_calculo) };
    }
    if (out.datos_calculo) {
        out.datos_calculo = scrubDatos(out.datos_calculo);
    }
    return out;
}

// ─── Ocultar SOLO el MARGEN BROKERGY (para el rol TRABAJADOR) ─────────────────
// El TRABAJADOR opera como ADMIN pero NO debe saber lo que gana Brokergy. A
// diferencia de `stripFinancials` (que quita TODAS las cifras y usa el
// CERTIFICADOR), aquí se CONSERVA lo de cara al cliente (bono CAE del cliente,
// presupuesto de la obra, energía/demanda, propuesta) y se quita únicamente el
// margen: precio CAE de venta al S.O., comisión de prescriptor y beneficio
// Brokergy. Mismas claves que `stripPartnerMargin` de oportunidades.
function stripBrokergyMargin(exp) {
    if (!exp || typeof exp !== 'object') return exp;
    const out = { ...exp };
    // instalacion: override económico manual y ahorro VERIFICADO (base del
    // margen — lleva beneficio Brokergy) → fuera. El presupuesto de la obra
    // (presupuesto_final) es de cara al cliente y se conserva.
    if (out.instalacion && typeof out.instalacion === 'object') {
        const inst = { ...out.instalacion };
        delete inst.economico_override;
        delete inst.verificacion;
        out.instalacion = inst;
    }
    // Capado PROFUNDO del margen en el datos_calculo (raíz y anidado en la
    // oportunidad). Conserva bono del cliente + presupuesto.
    if (out.oportunidades?.datos_calculo) {
        out.oportunidades = { ...out.oportunidades, datos_calculo: stripDatosCalculoMargin(out.oportunidades.datos_calculo) };
    }
    if (out.datos_calculo) out.datos_calculo = stripDatosCalculoMargin(out.datos_calculo);
    return out;
}

// Capa el expediente según el rol del usuario:
//   ADMIN       → completo (ve el margen)
//   TRABAJADOR  → sin margen Brokergy (conserva bono cliente + presupuesto)
//   resto (CERTIFICADOR) → sin ninguna cifra económica
function scrubExpedienteForUser(exp, req) {
    const rol = req.user?.rol_nombre;
    if (rol === 'ADMIN') return exp;
    if (rol === 'TRABAJADOR') return stripBrokergyMargin(exp);
    // CERTIFICADOR (u otros): sin ninguna cifra. Aplicamos también el capado
    // PROFUNDO del margen para que no escape por el snapshot anidado que
    // stripFinancials (borrado plano) no alcanza.
    return revisionParaTecnico(stripBrokergyMargin(stripFinancials(exp)));
}

// La REVISIÓN del CEE guardada (`cee.revision_{fase}`) lleva las comprobaciones
// «frente a la propuesta» —la demanda y la superficie que se le presupuestaron
// al cliente—, y esas no son para el técnico (ver `revisionTecnico.js`). A quien
// no es staff se le entrega SU versión: la misma que ve al subir el fichero.
function revisionParaTecnico(exp) {
    if (!exp?.cee || (!exp.cee.revision_inicial && !exp.cee.revision_final)) return exp;
    const { guardadaParaTecnico } = require('../services/cee/revisionTecnico');
    const cee = { ...exp.cee };
    for (const k of ['revision_inicial', 'revision_final']) {
        if (cee[k]) cee[k] = guardadaParaTecnico(cee[k]);
    }
    return { ...exp, cee };
}

// Firma HMAC para el enlace "Dar visto bueno" del email de revisión.
// STATELESS a propósito: NO guardamos el token en `seguimiento` porque el
// autoguardado del módulo (PUT /:id) reemplaza la columna completa desde una copia
// en memoria obsoleta y pisaba el token (race con la subida del .CEX). El endpoint
// recomputa la firma y la compara; la idempotencia (no re-aprobar si ya REVISADO)
// hace innecesario el uso único.
function approveCeeSignature(expId, phase) {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.JWT_SECRET || 'brokergy-approve-cee';
    return crypto.createHmac('sha256', secret).update(`approve-cee:${expId}:${phase}`).digest('hex');
}
function approveCeeSignatureValid(expId, phase, token) {
    if (!token) return false;
    const expected = approveCeeSignature(expId, phase);
    const a = Buffer.from(String(token));
    const b = Buffer.from(expected);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Firma HMAC para el enlace público "abrir carpeta local" de los emails.
// Evita que se pueda enumerar /open-local-folder para expedientes arbitrarios.
// Fuente única en utils/carpetaLocalEnlace.js (la usa también el Agente IA).
const { firmaCarpeta: openFolderSignature, firmaCarpetaValida, enlaceVolver } = require('../utils/carpetaLocalEnlace');
const openFolderSignatureValid = (expId, token, carpetaId = null) => firmaCarpetaValida(expId, token, carpetaId);

// Resuelve el expediente (por UUID o nº) + el id/enlace de su carpeta raíz de Drive.
// La carpeta vive SIEMPRE dentro de datos_calculo de la oportunidad (JSONB).
// Vive en expedienteFolderSync porque el sincronizador de carpetas por estado la
// necesita también; aquí solo se re-exporta el nombre para no tocar los usos.
const { resolveExpedienteDriveFolder } = require('../services/expedienteFolderSync');

// Reconstruye la ruta LOCAL de Windows (espejo de Google Drive para escritorio) de
// una carpeta de Drive, saneando los nombres como hace Google al espejar.
async function resolveLocalPathFromDriveFolder(driveFolderId) {
    const { getFolderPathSegments, sanitizeWindowsSegment } = require('../services/driveService');
    const rawSegments = await getFolderPathSegments(driveFolderId);
    if (!rawSegments.length) return null;
    const segments = rawSegments.map(sanitizeWindowsSegment);
    const base = (process.env.LOCAL_DRIVE_BASE || 'C:\\Users\\Usuario\\Mi unidad').replace(/[\\/]+$/, '');
    return { path: [base, ...segments].join('\\'), segments, folderName: segments[segments.length - 1] };
}


// ─── Aviso de CEE registrado ──────────────────────────────────────────────────
// Vive en services/ceeRegistradoAviso.js: lo dispara también la presentación
// AUTOMÁTICA del CEE inicial (presentacionCeeService), que no puede tirar de una ruta.
const ceeRegistradoAviso = require('../services/ceeRegistradoAviso');
const { nombreParaSaludo, avisoCliente, notifyCeeInicialRegistrado, notifyCeeFinalRegistrado } = ceeRegistradoAviso;

// ─── Alertas: CEE entregados y sin revisar ───────────────────────────────────
// El certificador factura al ENTREGAR, no al revisar. Estas dos rutas exponen lo
// que el vigilante (`revisionPendienteNotifier`) manda cada día por WhatsApp y
// email, para poder consultarlo en la app y para probar el aviso a demanda.

// GET /api/expedientes/alertas/revision-pendiente?dias=2
router.get('/alertas/revision-pendiente', staffOnly, async (req, res) => {
    try {
        const dias = req.query.dias !== undefined ? Number(req.query.dias) : undefined;
        if (dias !== undefined && (!Number.isFinite(dias) || dias < 0)) {
            return res.status(400).json({ error: 'El umbral de días no es válido.' });
        }
        const pendientes = await revisionPendienteNotifier.pendientesDeRevision(dias);
        res.json({ umbral_dias: dias ?? revisionPendienteNotifier.DIAS_UMBRAL, total: pendientes.length, pendientes });
    } catch (err) {
        console.error('[GET alertas/revision-pendiente]', err);
        res.status(500).json({ error: err.message || 'No se pudieron calcular los CEE pendientes de revisión' });
    }
});

// POST /api/expedientes/alertas/revision-pendiente/enviar
// Fuerza el aviso ahora (salta el guard de "una vez al día" y la franja horaria).
router.post('/alertas/revision-pendiente/enviar', adminOnly, async (req, res) => {
    try {
        const out = await revisionPendienteNotifier.comprobarYAvisar({ force: true });
        res.json(out);
    } catch (err) {
        console.error('[POST alertas/revision-pendiente/enviar]', err);
        res.status(500).json({ error: err.message || 'No se pudo enviar el aviso' });
    }
});

// ─── GET /api/expedientes ─────────────────────────────────────────────────────
// Lista todos los expedientes usando RPC (1 sola query con JOIN en BD, sin documentacion)
router.get('/', enforceAuth, async (req, res) => {
    try {
        // El guard global del módulo ya garantiza que aquí solo llegan ADMIN,
        // TRABAJADOR y CERTIFICADOR (los expedientes son internos de Brokergy).
        const rol = req.user.rol_nombre;
        const canViewAll   = rol === 'ADMIN' || rol === 'TRABAJADOR';
        const isCertificador = rol === 'CERTIFICADOR';

        // RPC: un solo JOIN en BD — evita 3 round-trips y el timeout por documentacion pesada.
        // v3 (2026-07-22) además NO trae el XML crudo del CEE ni los blobs anidados de
        // `datos_calculo.inputs`, y ya devuelve agregados los contadores de incidencias:
        // el payload bajó de 21 MB a 1,7 MB y se eliminó un segundo query que recorría
        // toda la tabla. v4 (2026-09-15) añade lo que piden las columnas elegibles del
        // listado (lote, instalador y las fases del CEE, esto último podado); ver
        // scripts/get_expedientes_list_v4.sql.
        const { data: rpcData, error: rpcErr } = await supabase.rpc('get_expedientes_list_v4');
        if (rpcErr) throw rpcErr;

        let data = rpcData || [];

        // ── Rechazados: el motivo del tooltip ────────────────────────────────
        // La RPC no trae las columnas del rechazo (se añadieron después y
        // cambiar su firma obliga a un DROP). Son pocas filas, así que va una
        // consulta aparte, solo de escalares y solo de los RECHAZADO.
        if (data.some(r => r.estado === ESTADO_RECHAZADO)) {
            const { data: rech, error: rechErr } = await supabase
                .from('expedientes')
                .select('id, rechazado_por, motivo_rechazo_cat, motivo_rechazo, rechazo_adjunto_url, fecha_rechazo, estado_previo_rechazo')
                .eq('estado', ESTADO_RECHAZADO);
            if (rechErr) {
                // Sin el motivo el badge sigue diciendo RECHAZADO: no tumba el listado.
                console.warn('[GET expedientes] rechazos:', rechErr.message);
            } else {
                const porId = new Map((rech || []).map(r => [r.id, r]));
                data = data.map(r => (porId.has(r.id) ? { ...r, ...porId.get(r.id) } : r));
            }
        }

        // ── Comisionista: la PERSONA que trajo la obra (aparte del partner) ──
        // Solo el equipo interno; el importe pactado, solo ADMIN. Igual que los
        // rechazos: la firma de la RPC v4 no lo trae y cambiarla obliga a un
        // DROP, así que va una consulta aparte de ESCALARES y solo de las
        // oportunidades que tienen uno (regla 22). Si falla, el listado sale
        // igual, sin la columna rellena.
        if (canViewAll) {
            const { data: conCom, error: comErr } = await supabase
                .from('oportunidades')
                .select('id, comisionista_id, comisionista_importe, comisionistas(nombre)')
                .not('comisionista_id', 'is', null);
            if (comErr) {
                console.warn('[GET expedientes] comisionistas:', comErr.message);
            } else if (conCom?.length) {
                const admin = rol === 'ADMIN';
                const porOp = new Map(conCom.map(o => [String(o.id), o]));
                data = data.map(r => {
                    const c = r.oportunidad_id ? porOp.get(String(r.oportunidad_id)) : null;
                    if (!c || !r.oportunidades) return r;
                    return {
                        ...r,
                        oportunidades: {
                            ...r.oportunidades,
                            comisionista_id: c.comisionista_id,
                            comisionista_nombre: c.comisionistas?.nombre || null,
                            ...(admin ? { comisionista_importe: c.comisionista_importe } : {}),
                        },
                    };
                });
            }
        }

        // ── Filtros por rol ──────────────────────────────────────────────────
        if (isCertificador) {
            if (!req.user.prescriptor_id) return res.json([]);
            data = data.filter(r => String(r.cee?.certificador_id) === String(req.user.prescriptor_id));
            // Quién ejecuta la obra es dato COMERCIAL y no le corresponde (regla 48.d:
            // "lo que el certificador no tiene que ver ni tocar"). La columna Instalador
            // ya no se le pinta; esto es la segunda capa, para que tampoco viaje.
            data = data.map(({ instalador_asociado_id, ...r }) => ({
                ...r,
                instalacion: r.instalacion
                    ? (({ instalador_id, ...inst }) => inst)(r.instalacion)
                    : r.instalacion,
                oportunidades: r.oportunidades
                    ? (({ prescriptor_id, instalador_asociado_id: _i, ...o }) => o)(r.oportunidades)
                    : r.oportunidades,
            }));
        }

        // Capado de cifras por rol: ADMIN completo; TRABAJADOR sin margen
        // Brokergy; CERTIFICADOR sin ninguna cifra económica.
        if (rol !== 'ADMIN') {
            data = data.map(r => scrubExpedienteForUser(r, req));
        }

        // Contador de incidencias ABIERTAS por expediente (el badge rojo neón del listado).
        // Lo agrega ya la RPC: antes esto era un segundo query `select('id,
        // documentacion->incidencias')` SIN filtro, y para leer ese subcampo Postgres
        // descomprimía la columna `documentacion` ENTERA de todas las filas — 1,5 s de
        // media y una de las causas de las caídas del 21/07. Aquí solo se capa por rol:
        // las incidencias son cosa del equipo interno, el certificador no las ve.
        if (!canViewAll) {
            data = data.map(({ incidencias_abiertas, incidencias_graves_abiertas, ...r }) => r);
        }

        res.json(data);
    } catch (err) {
        console.error('Error GET expedientes (RPC):', err);
        res.status(500).json({ error: 'Error al recuperar expedientes', details: err.message });
    }
});

// ─── GET /api/expedientes/:id ─────────────────────────────────────────────────
router.get('/:id', enforceAuth, async (req, res) => {
    try {
        // Obtenemos solo el expediente primero (sin JOINs para evitar errores de ambiguedad de claves foráneas)
        const { data: simple, error } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (error || !simple) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Control de acceso: ADMIN y TRABAJADOR ven todo; el CERTIFICADOR solo los
        // expedientes que tiene asignados (mismo criterio que el listado). Los
        // partners ya quedaron fuera por el guard global del módulo.
        if (req.user.rol_nombre !== 'ADMIN' && req.user.rol_nombre !== 'TRABAJADOR') {
            const ownsIt = String(simple.cee?.certificador_id) === String(req.user.prescriptor_id);
            if (!ownsIt) {
                console.warn(`[Expedientes] Acceso denegado a ${req.user.rol_nombre} (${req.user.prescriptor_id}) sobre expediente ${req.params.id}`);
                return res.status(403).json({ error: 'No autorizado para ver este expediente' });
            }
        }

        // Recuperamos los datos relacionados
        const [{ data: cli }, { data: op }] = await Promise.all([
            supabase.from('clientes').select('*').eq('id_cliente', simple.cliente_id).single(),
            supabase.from('oportunidades').select('id, id_oportunidad, referencia_cliente, ficha, ref_catastral, datos_calculo, demanda_calefaccion, prescriptor_id').eq('id', simple.oportunidad_id).single()
        ]);

        // Recuperamos el instalador asignado (desde Instalacion o el genérico de Oportunidades)
        let assignedPrescriptor = null;
        // Instalador que FIRMA los documentos técnicos. Solo se rellena cuando el
        // asignado no está habilitado en Industria y delega en otro: los
        // generadores (CIFO, RES080, RITE) usan este; los envíos y la atribución
        // comercial siguen usando `prescriptores`. Ver utils/instaladorFirmante.js.
        let firmantePrescriptor = null;
        const targetInstId = simple.instalacion?.instalador_id || op?.prescriptor_id;

        if (targetInstId) {
            const { data: presInfo } = await supabase
                .from('prescriptores')
                .select('*')
                .eq('id_empresa', targetInstId)
                .single();
            if (presInfo) assignedPrescriptor = presInfo;
            const r = await resolveInstaladorFirmante(assignedPrescriptor, supabase);
            if (r.delegado) firmantePrescriptor = r.firmante;
        }

        // Lote al que pertenece el expediente (solo-lectura en la ficha): SO y Verificador.
        let lote = null;
        if (simple.lote_id) {
            const { data: loteRow } = await supabase.from('lotes').select('*').eq('id', simple.lote_id).maybeSingle();
            if (loteRow) {
                const presIds = [loteRow.sujeto_obligado_id, loteRow.verificador_id].filter(Boolean);
                let presMap = {};
                if (presIds.length) {
                    const { data: pres } = await supabase.from('prescriptores')
                        .select('id_empresa, razon_social, acronimo, nombre_responsable, apellidos_responsable, nif_responsable')
                        .in('id_empresa', presIds);
                    presMap = Object.fromEntries((pres || []).map(p => [p.id_empresa, p]));
                }
                lote = {
                    id: loteRow.id, codigo: loteRow.codigo, estado: loteRow.estado,
                    anio_actuacion: loteRow.anio_actuacion, ccaa: loteRow.ccaa,
                    sujeto_obligado: presMap[loteRow.sujeto_obligado_id] || null,
                    verificador: presMap[loteRow.verificador_id] || null,
                };
            }
        }

        const payload = {
            ...simple,
            clientes: cli || null,
            oportunidades: op || null,
            prescriptores: assignedPrescriptor,
            prescriptores_firmante: firmantePrescriptor,
            lote
        };
        // Capado de cifras por rol: ADMIN completo; TRABAJADOR sin margen
        // Brokergy; CERTIFICADOR sin ninguna cifra económica.
        return res.json(scrubExpedienteForUser(payload, req));
    } catch (err) {
        console.error('Error GET expedientes/:id:', err);
        res.status(500).json({ error: 'Error al obtener el expediente' });
    }
});

// ─── GET /api/expedientes/:id/checklist ───────────────────────────────────────
// "Barrido" del expediente: qué falta y quién lo aporta (CLIENTE / INSTALADOR /
// CUALQUIERA), más dos objetivos: poder generar los anexos y el expediente final.
// Solo lectura. Las fotos salen de los slots REALES de la app (buildDocChecklist).
// Cómputo reutilizable del barrido. Devuelve { numero_expediente, grupos, objetivos }.
// Lo usan GET /:id/checklist y la lógica de "solicitar lo que falta".
// `soloLectura` (2026-10-19, la ronda de WhatsApp en seco): consultar no escribe
// nada — se salta el backfill del justificante de más abajo.
async function buildChecklistData(exp, cli, op, { soloLectura = false } = {}) {
    const c = cli || {};
    const doc = exp.documentacion || {};
    const datos = op?.datos_calculo || {};
    const uploads = datos.reforma_uploads || {};
    const overrides = datos.docs_overrides || {}; // { <slot>: { waived, enabled } }

    const present = (v) => {
        if (v == null) return false;
        if (typeof v === 'string') { const t = v.trim(); return !!t && !t.includes('___') && t !== '—'; }
        if (Array.isArray(v)) return v.length > 0;
        return true;
    };
    const mk = (key, label, responsable, presente, obj, detalle, link, extra) => ({
        key, label, responsable, presente: !!presente, objetivos: obj || [], detalle: detalle || null, link: link || null, ...(extra || {}),
    });

    // ── Eje temporal: emitido → enviado → firmado ────────────────────────────
    // El `estado` del expediente es UN valor lineal y no puede representar que a
    // la vez esté el CEE final en el certificador, los anexos en casa del cliente
    // y el CIFO en la del instalador. Esas tres cosas avanzan EN PARALELO, así que
    // el "qué falta" se responde por PISTAS, cada una con su propio ciclo y su
    // propio reloj (desde cuándo estamos esperando).
    const DIA_MS = 86400000;
    const diasDesde = (iso) => {
        if (!iso) return null;
        const t = new Date(iso).getTime();
        if (!Number.isFinite(t)) return null;
        return Math.max(0, Math.floor((Date.now() - t) / DIA_MS));
    };
    // Fecha+hora de envío en horario de España, para que el detalle diga CUÁNDO se
    // envió (más útil que "esperando 0 d" el mismo día del envío).
    const fmtEnvio = (iso) => {
        if (!iso) return null;
        const dt = new Date(iso);
        if (isNaN(dt.getTime())) return null;
        try {
            return dt.toLocaleString('es-ES', {
                timeZone: 'Europe/Madrid',
                day: '2-digit', month: '2-digit', year: 'numeric',
                hour: '2-digit', minute: '2-digit',
            });
        } catch { return dt.toISOString().slice(0, 16).replace('T', ' '); }
    };

    // Situaciones, de peor a mejor. El orden IMPORTA: la situación de una pista es
    // la peor de sus ítems (lo que de verdad la bloquea).
    const SITUACIONES = ['SIN_EMITIR', 'SIN_ENVIAR', 'ESPERANDO', 'OK'];
    const peorSituacion = (lista) => {
        const idx = lista.map(s => SITUACIONES.indexOf(s)).filter(i => i >= 0);
        return idx.length ? SITUACIONES[Math.min(...idx)] : 'OK';
    };

    // Ciclo de un documento con el modelo de 3 columnas de `documentacion`
    // (borrador en Drive → marcado como enviado → PDF firmado subido).
    const cicloDoc = (emitido, enviadoAt, firmado) => {
        if (firmado) return { situacion: 'OK', enviado_at: enviadoAt || null, dias_esperando: null, detalle: null };
        if (enviadoAt) {
            const d = diasDesde(enviadoAt);
            const cuando = fmtEnvio(enviadoAt);
            // "Enviado el 23/07/2026 15:16 · pte. firma" — y solo si ya lleva días
            // esperando se añade el contador, para no poner "0 d" el mismo día.
            const detalle = cuando
                ? `Enviado ${cuando} · pte. firma${d > 0 ? ` (${d} d)` : ''}`
                : (d === null ? 'Enviado, pendiente de firma' : `Enviado — esperando ${d} d`);
            return { situacion: 'ESPERANDO', enviado_at: enviadoAt, dias_esperando: d, detalle };
        }
        if (emitido) return { situacion: 'SIN_ENVIAR', enviado_at: null, dias_esperando: null, detalle: 'Generado, pendiente de enviar' };
        return { situacion: 'SIN_EMITIR', enviado_at: null, dias_esperando: null, detalle: 'Pendiente de generar' };
    };

    // ── CLIENTE ──
    const camposPers = [['Nombre', c.nombre_razon_social], ['DNI', c.dni || c.dni_nie], ['Dirección', c.direccion], ['CP', c.codigo_postal], ['Municipio', c.municipio], ['Provincia', c.provincia]];
    const faltanPers = camposPers.filter(([, v]) => !present(v)).map(([l]) => l);
    const datosPersOk = faltanPers.length === 0;
    const ibanOk = present(c.numero_cuenta);

    // Justificante bancario: el campo puede estar vacío aunque el PDF YA esté en Drive
    // (p.ej. lo adjuntó el cliente al aceptar y el flujo /aceptar no rellenó el link).
    // Reconciliamos con Drive: si existe el fichero "justificante de titularidad bancaria",
    // lo damos por presente, persistimos el enlace (para poder abrirlo) y no se vuelve a pedir.
    let justifLink = doc.justificante_titularidad_link || null;
    let justifOk = present(justifLink);
    if (!justifOk) {
        const driveFolderId = datos.drive_folder_id || datos.inputs?.drive_folder_id;
        if (driveFolderId) {
            try {
                const driveService = require('../services/driveService');
                const files = await driveService.listFiles(driveFolderId);
                const match = (files || []).find(f => {
                    const n = (f.name || '').toLowerCase();
                    return n.includes('justificante') && n.includes('titularidad');
                });
                if (match) {
                    justifLink = match.webViewLink || match.link || null;
                    justifOk = !!justifLink;
                    // Backfill atómico del campo (self-healing): la próxima vez ya no se escanea Drive.
                    if (justifLink && exp.oportunidad_id && !soloLectura) {
                        supabase.rpc('set_expediente_doc_field', {
                            p_oportunidad_id: exp.oportunidad_id,
                            p_field: 'justificante_titularidad_link',
                            p_value: justifLink,
                        }).then(({ error }) => { if (error) console.warn('[checklist] backfill justificante:', error.message); }, () => {});
                    }
                }
            } catch (e) { console.warn('[checklist] reconciliación justificante Drive:', e.message); }
        }
    }

    const anexoIFirmado = present(doc.anexo_i_signed_link);
    const cesionClienteFirmo = present(doc.anexo_cesion_signed_link);
    const cesionBrokergyFirmo = !!doc.cesion_firmado_brokergy;
    const cesionFirmado = cesionClienteFirmo && cesionBrokergyFirmo;
    const anexoFotoFirmado = present(doc.anexo_fotografico_signed_link);

    const cicloAnexoI  = cicloDoc(present(doc.anexo_i_drive_link),           doc.anexo_i_sent_at,           anexoIFirmado);
    const cicloCesion  = cicloDoc(present(doc.anexo_cesion_drive_link),      doc.anexo_cesion_sent_at,      cesionFirmado);
    const cicloFoto    = cicloDoc(present(doc.anexo_fotografico_drive_link), doc.anexo_fotografico_sent_at, anexoFotoFirmado);
    // Matiz propio de la Cesión: la firma es a dos manos y puede faltar la nuestra.
    if (cesionClienteFirmo && !cesionBrokergyFirmo) {
        cicloCesion.situacion = 'ESPERANDO';
        cicloCesion.detalle = 'Cliente firmó — pendiente firma Brokergy';
    }

    // ── Las fotos tienen un DESTINO: el Anexo Fotográfico ─────────────────────
    // Las fotos del expediente no son un fin en sí mismo: se piden para montar el
    // Anexo Fotográfico (y, las del ANTES, para que el certificador haga el CEE).
    // Una vez el Anexo está emitido y FIRMADO, ese material ya cumplió su función:
    // seguir listándolo como "falta" mandaba a reclamar al cliente fotos que no se
    // van a usar. Un rechazo del Anexo lo reabre (habrá que rehacerlo, y puede que
    // con material nuevo).
    const anexoFotoRechazado = !!doc.docs_rechazados?.anexo_fotografico_signed_link;
    const anexoFotoValidado  = !!doc.docs_validados?.anexo_fotografico_signed_link;
    const fotosCerradas = anexoFotoFirmado && !anexoFotoRechazado;
    const motivoFotosCerradas = fotosCerradas
        ? `Cubierta por el Anexo Fotográfico ${anexoFotoValidado ? 'validado' : 'firmado'}`
        : null;

    const grupoCliente = [
        mk('datos_personales', 'Datos personales', 'CLIENTE', datosPersOk, ['anexos', 'final'], datosPersOk ? null : 'Faltan: ' + faltanPers.join(', ')),
        mk('numero_cuenta', 'Nº de cuenta (IBAN)', 'CLIENTE', ibanOk, ['anexos', 'final'], ibanOk ? c.numero_cuenta : 'Sin IBAN'),
        mk('justificante', 'Justificante titularidad bancaria', 'CLIENTE', justifOk, ['final'], null, justifLink),
        mk('anexo_i_firmado', 'Anexo A firmado', 'CLIENTE', anexoIFirmado, ['final'], cicloAnexoI.detalle, doc.anexo_i_signed_link, cicloAnexoI),
        mk('cesion_firmado', 'Anexo Cesión firmado', 'CLIENTE', cesionFirmado, ['final'], cicloCesion.detalle, doc.anexo_cesion_signed_link, cicloCesion),
    ];

    // ── BROKERGY ──
    // El Anexo Fotográfico lo montamos NOSOTROS con las fotos del expediente y
    // después se manda a firmar. Mientras no exista, no hay nada que el cliente
    // pueda aportar: colgarlo de su grupo hacía que un expediente con el Anexo I
    // y la Cesión ya firmados siguiera diciendo "al cliente le falta algo".
    const grupoBrokergy = [
        mk('anexo_fotografico_firmado', 'Anexo Fotográfico firmado', 'BROKERGY', anexoFotoFirmado, ['final'], cicloFoto.detalle, doc.anexo_fotografico_signed_link, cicloFoto),
    ];

    // ── INSTALADOR ──
    // Conteo de facturas DEDUPLICADO por driveId: una factura subida por el instalador
    // queda registrada en documentacion.facturas[] (vía addFacturaToExpediente) Y en
    // reforma_uploads.DOC_FACTURAS; sumar ambas la contaría dos veces. Las del admin
    // solo tienen drive_link (sin drive_id), de ahí el fallback drive_id || drive_link.
    // Fuente única con el consejo de factura (utils/consejoFactura.js): «falta la
    // factura» tiene que significar lo mismo en el barrido y en lo que se le manda.
    const nFacturas = require('../utils/consejoFactura').facturasAportadas(doc, uploads);
    const cifoOk = present(doc.cert_cifo_signed_link);
    // El RITE está aportado si nos ha llegado el certificado tramitado o la memoria
    // firmada. `cert_rite_drive_link` NO cuenta cuando lo que guarda es la Memoria
    // que generamos nosotros (fuente única: logic/instaladorPendientes.js): con la
    // regla anterior, generar la memoria daba el RITE por recibido y desbloqueaba
    // la emisión del CIFO sin tener ni un papel del instalador.
    const { estadoInstalador } = await loadInstaladorPendientes();
    const estadoInst = estadoInstalador(doc);
    const riteOk = estadoInst.rite.recibido || (Array.isArray(uploads.DOC_RITE) && uploads.DOC_RITE.length > 0);
    const facturaOk = nFacturas > 0;
    const cicloCifo = cicloDoc(present(doc.cert_cifo_drive_link), doc.cert_cifo_sent_at, cifoOk);
    const grupoInstalador = [
        mk('cifo', 'Certificado CIFO (firmado)', 'INSTALADOR', cifoOk, ['final'], cicloCifo.detalle, doc.cert_cifo_signed_link, cicloCifo),
        // RITE y factura no viajan para firma: o los tenemos o no. Sin eje temporal.
        mk('rite', 'Certificado RITE', 'INSTALADOR', riteOk, ['final'], null, (estadoInst.rite.certificadoRecibido ? doc.cert_rite_drive_link : null) || doc.cert_rite_signed_link, { situacion: riteOk ? 'OK' : 'SIN_EMITIR' }),
        mk('factura', 'Factura de obra', 'INSTALADOR', facturaOk, ['final'], facturaOk ? `${nFacturas} factura(s)` : 'Sin facturas', null, { situacion: facturaOk ? 'OK' : 'SIN_EMITIR' }),
    ];

    // ── CERTIFICADOR ──
    // Aquí el eje temporal no son los `_sent_at` sino el subestado del CEE final y
    // su sello de tiempo (`seguimiento.cee_final_ts`), que ya registra cada salto.
    const ESPERA_CEE_FINAL = {
        ASIGNADO:         'Encargo aceptado — pendiente de visita',
        EN_TRABAJO:       'Técnico trabajando',
        PTE_PRESENTACION: 'Pendiente de que suba el .cex',
        PRESENTADO:       '.cex subido — pendiente de revisar',
        PTE_REVISION:     'Pendiente de nuestra revisión',
        REVISADO:         'Visto bueno dado — pendiente de registrar en Industria',
    };
    const ceeFinalOk = present(doc.fecha_registro_cee_final) || (exp.seguimiento?.cee_final === 'REGISTRADO');
    const segFinal = exp.seguimiento?.cee_final || null;
    let cicloCeeFinal;
    if (ceeFinalOk) {
        cicloCeeFinal = { situacion: 'OK', enviado_at: null, dias_esperando: null,
            detalle: doc.fecha_registro_cee_final ? `Registrado ${doc.fecha_registro_cee_final}` : 'Registrado' };
    } else if (!segFinal || segFinal === 'PTE_ENVIO_CERT') {
        cicloCeeFinal = { situacion: 'SIN_ENVIAR', enviado_at: null, dias_esperando: null,
            detalle: 'Sin enviar el encargo al certificador' };
    } else {
        const enviadoAt = exp.seguimiento?.[`cee_final_ts`]?.[segFinal] || null;
        const d = diasDesde(enviadoAt);
        const base = ESPERA_CEE_FINAL[segFinal] || 'En el certificador';
        cicloCeeFinal = { situacion: 'ESPERANDO', enviado_at: enviadoAt, dias_esperando: d,
            detalle: d === null ? base : `${base} — ${d} d` };
    }
    const grupoCertificador = [
        mk('cee_final', 'CEE Final registrado', 'CERTIFICADOR', ceeFinalOk, ['final'], cicloCeeFinal.detalle, null, cicloCeeFinal),
    ];

    // ── CUALQUIERA (fotos) — slots REALES de la app, excluyendo RITE/Facturas (ya en Instalador).
    let slots = [];
    // `estado: 'ACEPTADA'` forzado: si hay expediente, la oportunidad está aceptada
    // por definición (lo garantiza el trigger de BD), pero en los MIGRADOS la
    // oportunidad es sintética y su `datos_calculo.estado` puede no decirlo. Sin
    // esto, buildDocChecklist devolvía TODOS los slots como opcionales y el barrido
    // de un migrado no exigía ninguna foto.
    // Apartados que declara la pestaña INSTALACIÓN (emisor, piscina) computados
    // ON-READ: `syncInstalacionConcepts` los persiste al GUARDAR el expediente, y
    // sin esto un expediente que no se ha vuelto a tocar desde entonces no vería
    // la foto de su unidad terminal. Se fusionan por slot para no pisar `waived`.
    const overridesInst = reformaUploadService.overridesFromInstalacion(exp.instalacion);
    const overridesConInst = { ...(datos.docs_overrides || {}) };
    for (const [k, v] of Object.entries(overridesInst)) overridesConInst[k] = { ...(overridesConInst[k] || {}), ...v };
    // ALCANCE del expediente (ficha, ACS, emisor, envolvente, CEE inicial
    // registrado). Es la MISMA función que usan el enlace del cliente y el panel
    // del admin: el barrido no puede pedir cosas distintas de las que la app
    // ofrece, o "lo que falta" deja de casar con lo que hay dónde subir.
    // Se calcula sin volver a la BD: el expediente ya está en la mano.
    const alcanceExp = docsAlcance.alcanceFromExpediente(exp, { datos_calculo: datos });
    const datosChecklist = docsAlcance.conAlcance(
        { ...datos, docs_overrides: overridesConInst, estado: 'ACEPTADA' },
        alcanceExp
    );
    try {
        slots = reformaUploadService.buildDocChecklist(datosChecklist) || [];
    } catch (e) { console.warn('[checklist] buildDocChecklist:', e.message); }
    // Reconciliación con Drive, IGUAL que hacen el popup de fotos (buildDocsView) y
    // el Anexo Fotográfico (collectPhotoGroups). Sin esto el barrido solo miraba
    // `reforma_uploads`, así que una foto que llegó a Drive por otra vía —expediente
    // migrado, o la skill del anexo copiando con el MCP de Drive— seguía saliendo
    // como pendiente aunque el anexo ya la estuviera usando. Drive manda (regla 20).
    const enDrive = await reformaUploadService.driveSlotsPresentes(datosChecklist);
    const grupoFotos = slots
        .filter(s => s.key !== 'DOC_RITE' && s.key !== 'DOC_FACTURAS')
        .map(s => {
            const waived = !!overrides[s.key]?.waived;
            const arr = uploads[s.key] || [];
            const subida = (Array.isArray(arr) && arr.length > 0) || enDrive.has(s.key);
            // Un slot `optionalAlways` (CEE previo, vídeos, "Otros antes/después")
            // NUNCA se exige: buildDocChecklist no lo pasa a required ni al ACEPTAR.
            const opcional = !s.required;
            const requerida = !waived && !opcional && !fotosCerradas;
            // NO PROCEDE = falta, pero no hay que pedirlo. Se distingue de "waived"
            // (decisión manual del admin) porque aquí lo decide el propio expediente:
            // o el slot es opcional por naturaleza, o el Anexo Fotográfico ya cerró
            // el capítulo. Ninguno de los dos debe salir en la lista de pendientes.
            const noProcede = !subida && !waived && !requerida;
            const motivo = !noProcede ? null
                : (s.noRequeridoMotivo || (opcional ? 'Opcional — no se pide' : motivoFotosCerradas));
            const obj = requerida ? ['final'] : [];
            // El recuento sale de la BD; si la foto solo está en Drive (arr vacío) no
            // sabemos cuántas son sin volver a listar, así que se dice de dónde viene.
            const detalle = waived
                ? 'No necesario'
                : (subida
                    ? (arr.length > 0 ? `${arr.length} archivo(s)` : 'Aportada (en Drive)')
                    : (requerida ? 'Requerida — sin subir' : motivo));
            // `fase`, `required` y `subida` se exponen para "solicitar lo que falta"
            // (presente mezcla subida||waived y no basta para saber si hay fichero).
            // `required` es el EFECTIVO (ya descontado el cierre por Anexo Fotográfico),
            // que es lo que decide qué viene premarcado en la solicitud.
            return mk(s.key, s.label || s.key, 'CUALQUIERA', subida || waived, obj, detalle, null,
                { waived, fase: s.fase, required: requerida, subida, opcional, no_procede: noProcede, motivo_no_procede: motivo });
        });

    const todos = [...grupoCliente, ...grupoBrokergy, ...grupoInstalador, ...grupoCertificador, ...grupoFotos];
    const faltanPara = (objetivo) => todos.filter(i => i.objetivos.includes(objetivo) && !i.presente).map(i => i.label);

    // ── ¿Lo hemos pedido ya? ─────────────────────────────────────────────────
    // "Falta la factura" no dice lo mismo que "falta la factura y se la pedimos hace
    // 12 días": lo primero es trabajo nuestro, lo segundo es insistir. Cada solicitud
    // enviada queda en `documentacion.historial` (tipo 'solicitud_docs', ver
    // POST /:id/solicitar-faltantes) con la lista de lo pedido; aquí se cruza con el
    // barrido para que cada pendiente diga cuándo se pidió por última vez y cuántas
    // veces. Un documento que ENVIAMOS nosotros (Anexo I, Cesión, CIFO) ya lleva su
    // propio reloj en `{doc}_sent_at` vía cicloDoc: eso es "enviado", esto es "pedido".
    const historialDocs = Array.isArray(doc.historial) ? doc.historial : [];
    // Las solicitudes anteriores a 2026-08 solo guardaban los TEXTOS de lo pedido;
    // desde entonces se guarda también `solicitado_keys` (las claves del barrido).
    // Para las viejas se cruza por etiqueta, con alias donde la solicitud la reescribe.
    const ALIAS_PETICION = {
        'certificado rite (y memoria firmada)': 'rite',
        'factura(s) de la obra': 'factura',
    };
    // ⚠️ TODO se compara en minúsculas. El historial guardado NO conserva la caja:
    // cuando el detalle del expediente autoguarda, `normalizeData` pasa a MAYÚSCULAS
    // el objeto entero, así que en BD conviven entradas `solicitud_docs` y
    // `SOLICITUD_DOCS`, con sus textos y sus claves igual de gritadas. Comparar por
    // igualdad exacta se comía la mayoría de las solicitudes.
    const normLabel = (s) => String(s || '').trim().toLowerCase();
    const peticiones = new Map(); // id (en minúsculas) → { fecha, target, veces }
    const anotaPeticion = (id, s) => {
        if (!id) return;
        const k = normLabel(id);
        const prev = peticiones.get(k);
        peticiones.set(k, { fecha: s.fecha, target: s.target || null, veces: (prev?.veces || 0) + 1 });
    };
    const solicitudes = historialDocs
        .filter(h => h && normLabel(h.tipo) === 'solicitud_docs' && h.fecha)
        .sort((a, b) => Date.parse(a.fecha) - Date.parse(b.fecha));
    for (const s of solicitudes) {
        const keys = Array.isArray(s.solicitado_keys) ? s.solicitado_keys.filter(Boolean) : [];
        if (keys.length) { keys.forEach(k => anotaPeticion(String(k), s)); continue; }
        // Registro legacy: solo textos.
        (Array.isArray(s.solicitado) ? s.solicitado : []).filter(Boolean).forEach(l => {
            const n = normLabel(l);
            anotaPeticion(ALIAS_PETICION[n] || `label:${n}`, s);
        });
    }
    for (const it of todos) {
        if (it.presente || it.no_procede) continue;
        const p = peticiones.get(normLabel(it.key)) || peticiones.get(`label:${normLabel(it.label)}`);
        if (p) it.peticion = { ...p, dias: diasDesde(p.fecha), cuando: fmtEnvio(p.fecha) };
    }
    const ultimaSolicitud = solicitudes.length ? solicitudes[solicitudes.length - 1] : null;

    // ── PISTAS PARALELAS ─────────────────────────────────────────────────────
    // Las tres cosas que pueden estar en la calle A LA VEZ, cada una en manos de
    // alguien distinto. Esto es lo que responde "dime qué falta" sin tener que
    // exprimir un único `estado` lineal que no da para tanto.
    // `enEspera` = de quién dependemos CUANDO el documento ya está en su tejado.
    // Mientras no se ha generado ni enviado, el trabajo es NUESTRO: poner ahí al
    // cliente/instalador ("CLIENTE · sin generar") se leía como si tuviera que
    // generarlo él.
    const armarPista = (id, label, enEspera, items) => {
        const pendientes = items.filter(i => !i.presente);
        const situacion = pendientes.length === 0 ? 'OK' : peorSituacion(pendientes.map(i => i.situacion || 'SIN_EMITIR'));
        const responsable = (situacion === 'SIN_EMITIR' || situacion === 'SIN_ENVIAR') ? 'BROKERGY' : enEspera;
        const esperas = pendientes.map(i => i.dias_esperando).filter(d => typeof d === 'number');
        return {
            id, label, responsable, situacion,
            listo: pendientes.length === 0,
            // Días que llevamos esperando a que nos devuelvan lo más antiguo.
            dias_esperando: esperas.length ? Math.max(...esperas) : null,
            pendientes: pendientes.map(i => ({
                key: i.key, label: i.label, situacion: i.situacion || 'SIN_EMITIR',
                dias_esperando: i.dias_esperando ?? null, detalle: i.detalle || null,
                enviado_at: i.enviado_at ?? null, peticion: i.peticion || null,
            })),
        };
    };

    const pistas = [
        armarPista('cee_final', 'CEE final', 'CERTIFICADOR', grupoCertificador),
        // Anexo I + Cesión: los dos que firma el cliente. El Anexo Fotográfico va
        // en su propia pista porque lo montamos nosotros y no depende de él.
        armarPista('anexos_cliente', 'Anexos para firma', 'CLIENTE',
            grupoCliente.filter(i => ['anexo_i_firmado', 'cesion_firmado'].includes(i.key))),
        armarPista('anexo_fotografico', 'Anexo fotográfico', 'CLIENTE', grupoBrokergy),
        armarPista('cifo_instalador', 'CIFO', 'INSTALADOR',
            grupoInstalador.filter(i => i.key === 'cifo')),
    ];

    return {
        numero_expediente: exp.numero_expediente,
        // El "no necesario" (waive) de una foto se guarda en docs_overrides de la
        // OPORTUNIDAD, así que el barrido expone su id para poder marcarlo desde aquí.
        oportunidad_id: exp.oportunidad_id,
        grupos: [
            { responsable: 'CLIENTE', label: 'Cliente', items: grupoCliente },
            { responsable: 'BROKERGY', label: 'Brokergy', items: grupoBrokergy },
            { responsable: 'INSTALADOR', label: 'Instalador', items: grupoInstalador },
            { responsable: 'CERTIFICADOR', label: 'Certificador', items: grupoCertificador },
            { responsable: 'CUALQUIERA', label: 'Cualquiera (fotos)', items: grupoFotos },
        ],
        pistas,
        // Por qué el bloque de fotos deja de pedir cosas (si es el caso). Se dice en
        // la UI: un barrido que de repente no lista ninguna foto tiene que explicarse.
        fotos: {
            cerradas: fotosCerradas,
            validado: anexoFotoValidado,
            motivo: motivoFotosCerradas,
        },
        // Última solicitud de documentación enviada (a quién y cuándo), para el pie
        // del barrido. El detalle por ítem va en `item.peticion`.
        ultima_solicitud: ultimaSolicitud ? {
            fecha: ultimaSolicitud.fecha,
            cuando: fmtEnvio(ultimaSolicitud.fecha),
            dias: diasDesde(ultimaSolicitud.fecha),
            target: ultimaSolicitud.target || null,
            solicitado: Array.isArray(ultimaSolicitud.solicitado) ? ultimaSolicitud.solicitado : [],
        } : null,
        objetivos: {
            anexos: { listo: faltanPara('anexos').length === 0, faltan: faltanPara('anexos') },
            expediente_final: { listo: faltanPara('final').length === 0, faltan: faltanPara('final') },
        },
    };
}

router.get('/:id/checklist', enforceAuth, async (req, res) => {
    try {
        const { data: exp, error } = await supabase.from('expedientes').select('*').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const [{ data: cli }, { data: op }] = await Promise.all([
            supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).single(),
            supabase.from('oportunidades').select('id, ficha, datos_calculo').eq('id', exp.oportunidad_id).single(),
        ]);
        return res.json(await buildChecklistData(exp, cli, op));
    } catch (err) {
        console.error('[checklist] Error:', err);
        res.status(500).json({ error: 'Error al construir el checklist' });
    }
});

// Construye las ACCIONES a solicitar por destinatario, mapeando cada ítem que falta
// a su flujo público correcto (firma anexos, subir RITE/CIFO, subir fotos/facturas).
// Solo incluye lo que realmente falta. Los enlaces de /subir-docs llevan ?rol=&need=
// para que el destinatario vea ÚNICAMENTE los slots pendientes.
function buildSolicitudAcciones(checklist, { expId, uploadBase, bloqueos = {} }) {
    const FRONTEND = process.env.FRONTEND_URL || 'https://app.brokergy.es';
    const items = (r) => (checklist.grupos.find(g => g.responsable === r)?.items || []);
    const fotos = items('CUALQUIERA');
    const cliPend = items('CLIENTE').filter(i => !i.presente);
    const insPend = items('INSTALADOR').filter(i => !i.presente);
    const fotosAntes = fotos.filter(i => !i.presente && !i.waived && i.fase === 'ANTES' && i.required);
    // Solo lo OBLIGATORIO por defecto (lo opcional —vídeo, "otros"— se puede añadir
    // a mano desde el modal de solicitar, que trabaja sobre `pendientes`).
    const fotosDespues = fotos.filter(i => !i.presente && !i.waived && i.fase === 'DESPUES' && i.required);

    // ── CLIENTE ── (owner=CLIENTE; tituloRelay/notaRelay = 3ª persona para cuando
    // se le pide al instalador en nombre del cliente).
    //
    // SECUENCIA: los anexos (Anexo I / Cesión) se GENERAN con el nº de cuenta y el
    // justificante; no existen hasta tenerlos. Por eso:
    //   · Si faltan datos (IBAN / justificante) → se piden SOLO los datos (no se
    //     menciona la firma todavía: carece de sentido).
    //   · Cuando los datos están → se pide la firma del Anexo I y la Cesión.
    const cliente = [];
    const ibanFalta = cliPend.find(i => i.key === 'numero_cuenta');
    const justifFalta = cliPend.find(i => i.key === 'justificante');
    // Una firma BLOQUEADA no se pide: su borrador todavía no se puede emitir bien
    // (Anexo I sin nº de serie, Cesión sin IBAN) y el firmante devolvería un PDF
    // para tirar. Ver `bloqueosDeFirma`.
    const anexoIFalta = !bloqueos.anexo_i_firmado && cliPend.find(i => i.key === 'anexo_i_firmado');
    const cesionFalta = !bloqueos.cesion_firmado && cliPend.find(i => i.key === 'cesion_firmado');
    const datosFaltan = ibanFalta || justifFalta;

    if (datosFaltan) {
        // FASE A — solo los datos que alimentan los anexos.
        const dataItems = [ibanFalta, justifFalta].filter(Boolean).map(i => i.label);
        cliente.push({
            owner: 'CLIENTE',
            titulo: 'Completa los datos que faltan',
            tituloRelay: 'El cliente debe aportar los datos que faltan',
            url: `${FRONTEND}/firmar-anexos/${expId}`,
            items: dataItems,
            nota: 'Con estos datos preparamos tus anexos; después te llegará el enlace para firmarlos.',
            notaRelay: 'Con estos datos se preparan los anexos; después le llegará al cliente el enlace para firmarlos.',
        });
    } else if (anexoIFalta || cesionFalta) {
        // FASE B — ya hay datos: a firmar.
        cliente.push({
            owner: 'CLIENTE',
            titulo: 'Firma los anexos',
            tituloRelay: 'El cliente debe firmar los anexos',
            url: `${FRONTEND}/firmar-anexos/${expId}`,
            items: [anexoIFalta, cesionFalta].filter(Boolean).map(i => i.label),
            nota: null,
            notaRelay: null,
        });
    }
    if (fotosAntes.length && uploadBase) {
        cliente.push({
            owner: 'CLIENTE',
            titulo: 'Sube las fotos del estado ANTES de la obra',
            tituloRelay: 'Fotos del estado ANTES de la obra',
            url: `${uploadBase}&rol=cliente&need=${fotosAntes.map(i => i.key).join(',')}`,
            items: fotosAntes.map(i => i.label),
            nota: null,
            notaRelay: null,
        });
    }

    // ── INSTALADOR ──
    const instalador = [];
    const riteFalta = !!insPend.find(i => i.key === 'rite');
    const facturaFalta = !!insPend.find(i => i.key === 'factura');
    const cifoFalta = !!insPend.find(i => i.key === 'cifo');
    if (riteFalta) instalador.push({ owner: 'INSTALADOR', titulo: 'Sube el Certificado RITE', url: `${FRONTEND}/subir-rite/${expId}`, items: ['Certificado RITE (y memoria firmada)'], nota: null });
    // El CIFO se GENERA con los datos del RITE y de las facturas: no se pide hasta
    // tenerlos. Si aún faltan, el CIFO llegará después en otro mensaje.
    if (cifoFalta && !riteFalta && !facturaFalta) {
        instalador.push({ owner: 'INSTALADOR', titulo: 'Sube el Certificado CIFO firmado', url: `${FRONTEND}/subir-cifo/${expId}`, items: ['Certificado CIFO firmado'], nota: null });
    }
    const subidaIns = [];
    if (insPend.find(i => i.key === 'factura')) subidaIns.push({ key: 'DOC_FACTURAS', label: 'Factura(s) de la obra' });
    fotosDespues.forEach(i => subidaIns.push({ key: i.key, label: i.label }));
    if (subidaIns.length && uploadBase) {
        instalador.push({
            owner: 'INSTALADOR',
            titulo: 'Sube la factura y las fotos de la instalación terminada',
            url: `${uploadBase}&rol=instalador&need=${subidaIns.map(s => s.key).join(',')}`,
            items: subidaIns.map(s => s.label),
            nota: null,
        });
    }

    // Ítems sin enlace público (los completa Brokergy internamente): se informan aparte.
    const adminCliente = cliPend.filter(i => i.key === 'datos_personales').map(i => i.label);
    return { cliente, instalador, adminCliente };
}

// Lista PLANA de TODO lo pendiente para el modal "Solicitar lo que falta": lo
// obligatorio (incluido por defecto), lo opcional (visible, desmarcado) y lo
// marcado "no necesario" (waived, desmarcado pero reactivable). El frontend
// compone el mensaje a partir de esta lista según lo que el admin marque.
//   { key, label, tipo:'dato'|'firma'|'doc'|'foto', fase, required, waived,
//     ownerDefault, flujo, slot?, defaultIncluido, nota? }
// Nº de serie que le faltan al Anexo I, unidad por unidad (espejo de la
// validación de `validateExpediente('anexo1')` en DocumentacionModule).
// Solo cuenta las unidades DECLARADAS: un RES080 de envolvente no tiene bomba de
// calor y su Anexo I no lleva ninguna serie.
function seriesPendientesAnexoI(exp, op) {
    const inst = exp.instalacion || {};
    const faltan = [];
    const nCal = countUnidadesAero(inst.aerotermia_cal);
    for (const n of unidadesSinSerie(inst.aerotermia_cal)) {
        faltan.push(nCal > 1 ? `el nº de serie de la ud. exterior (equipo ${n})` : 'el nº de serie de la unidad exterior');
    }
    const inputs = op?.datos_calculo?.inputs || {};
    // `normalizeData` sube los strings a MAYÚSCULAS antes de persistir: el valor
    // en BD es 'SI', no 'si'.
    const hayAcs = inst.cambio_acs != null
        ? (inst.cambio_acs === true || String(inst.cambio_acs).toLowerCase() === 'si')
        : !!(inputs.changeAcs === true || inputs.incluir_acs === true);
    // Solo se pide la serie del ACS cuando es OTRA máquina: un conjunto deja los
    // dos nodos con el mismo equipo y la misma serie, ya declarada arriba.
    if (hayAcs && acsEsOtraMaquina(inst)) {
        const nAcs = countUnidadesAero(inst.aerotermia_acs);
        for (const n of unidadesSinSerie(inst.aerotermia_acs)) {
            faltan.push(nAcs > 1 ? `el nº de serie de la ud. interior/ACS (equipo ${n})` : 'el nº de serie de la unidad interior (ACS)');
        }
    }
    return faltan;
}

// Firmas que NO se pueden pedir todavía porque el documento que hay que firmar
// aún no se puede emitir bien. No es una preferencia de redacción: mandar a
// firmar un Anexo I sin nº de serie o una Cesión sin IBAN devuelve un PDF
// firmado que hay que rechazar y rehacer (ver `rechazoBorrador`, 26RES060_142).
// { <key del pendiente>: 'motivo' }
function bloqueosDeFirma(exp, op, { faltaIban, faltaJustificante }) {
    const out = {};
    const series = seriesPendientesAnexoI(exp, op);
    if (series.length) out.anexo_i_firmado = `Falta ${series.join(', ')} — el Anexo A ${series.length > 1 ? 'los' : 'lo'} declara`;
    const datos = [faltaIban && 'el nº de cuenta (IBAN)', faltaJustificante && 'el justificante de titularidad'].filter(Boolean);
    if (datos.length) out.cesion_firmado = `Falta ${datos.join(' y ')} — la Cesión se redacta con ${datos.length > 1 ? 'esos datos' : 'ese dato'}`;
    return out;
}

function buildSolicitudPendientes(checklist, { hayInstalador, bloqueos = {} }) {
    const items = (r) => (checklist.grupos.find(g => g.responsable === r)?.items || []);
    const out = [];
    const cliPend = items('CLIENTE').filter(i => !i.presente);
    const insPend = items('INSTALADOR').filter(i => !i.presente);
    // Huella de reclamación del barrido, por clave. La arrastramos hasta aquí para
    // que quien redacta el mensaje —persona o agente— sepa si esto es la primera vez
    // que se pide o la tercera, y con qué tono escribir.
    const huella = new Map();
    for (const g of checklist.grupos || []) {
        for (const i of g.items || []) {
            if (i.peticion || i.enviado_at) huella.set(i.key, { peticion: i.peticion || null, enviado_at: i.enviado_at || null });
        }
    }
    const conHuella = (o) => ({ ...o, ...(huella.get(o.key) || { peticion: null, enviado_at: null }) });

    // Los anexos se GENERAN con IBAN+justificante y con los nº de serie: mientras
    // falte ese material, la firma no se puede pedir (`bloqueos`) — no es que no
    // venga premarcada, es que pedirla produce un PDF firmado para tirar.
    for (const i of cliPend) {
        if (i.key === 'datos_personales') continue; // los completa Brokergy (adminPendiente)
        // El Anexo Fotográfico ya no está en este grupo: es del grupo BROKERGY
        // (lo generamos nosotros), y BROKERGY no se "solicita" a nadie.
        const tipo = (i.key === 'numero_cuenta' || i.key === 'justificante') ? 'dato' : 'firma';
        const bloqueo = tipo === 'firma' ? (bloqueos[i.key] || null) : null;
        out.push(conHuella({ key: i.key, label: i.label, tipo, fase: null, required: true, waived: false, ownerDefault: 'CLIENTE', flujo: 'firmar-anexos', bloqueado: !!bloqueo, defaultIncluido: !bloqueo, nota: bloqueo || (i.detalle || null) }));
    }

    const riteFalta = insPend.some(i => i.key === 'rite');
    const factFalta = insPend.some(i => i.key === 'factura');
    for (const i of insPend) {
        if (i.key === 'rite') out.push(conHuella({ key: 'rite', label: 'Certificado RITE (y memoria firmada)', tipo: 'doc', fase: 'DESPUES', required: true, waived: false, ownerDefault: 'INSTALADOR', flujo: 'subir-rite', defaultIncluido: true }));
        if (i.key === 'factura') out.push(conHuella({ key: 'factura', label: 'Factura(s) de la obra', tipo: 'doc', fase: 'DESPUES', required: true, waived: false, ownerDefault: 'INSTALADOR', flujo: 'subir-docs', slot: 'DOC_FACTURAS', defaultIncluido: true }));
        if (i.key === 'cifo') {
            // El CIFO se GENERA con los datos del RITE y de las facturas: hasta
            // tenerlos no se incluye por defecto (el admin puede forzarlo).
            const listo = !riteFalta && !factFalta;
            out.push(conHuella({ key: 'cifo', label: i.label, tipo: 'firma', fase: 'DESPUES', required: true, waived: false, ownerDefault: 'INSTALADOR', flujo: 'subir-cifo', bloqueado: !listo, defaultIncluido: listo, nota: listo ? null : `Falta ${[riteFalta && 'el RITE', factFalta && 'la factura'].filter(Boolean).join(' y ')} — el CIFO se genera con esos datos` }));
        }
    }

    for (const f of items('CUALQUIERA')) {
        if (f.subida) continue; // ya aportada
        const ownerDefault = (f.fase === 'DESPUES' && hayInstalador) ? 'INSTALADOR' : 'CLIENTE';
        // Lo que "no procede" (slot opcional, o fotos ya cubiertas por el Anexo
        // Fotográfico firmado) SIGUE listándose aquí: este modal es justo la
        // superficie donde se decide qué pedir, y el admin puede querer forzarlo.
        // Lo que no hace es venir premarcado — `required` ya es el efectivo.
        out.push(conHuella({ key: f.key, label: f.label, tipo: 'foto', fase: f.fase || null, required: !!f.required, waived: !!f.waived, ownerDefault, flujo: 'subir-docs', slot: f.key, defaultIncluido: !!f.required && !f.waived, noProcede: !!f.no_procede, nota: f.motivo_no_procede || null }));
    }
    return out;
}

// ─── GET /api/expedientes/:id/solicitud-info ──────────────────────────────────
// Contactos (cliente/instalador) + ACCIONES a solicitar (solo lo que falta), cada
// una con su enlace público correcto. Asegura el token de subida (idempotente).
router.get('/:id/solicitud-info', internalKeyOrAuth, async (req, res) => {
    try {
        const { data: exp, error } = await supabase.from('expedientes').select('*').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const [{ data: cli }, { data: op }, cliente, instalador] = await Promise.all([
            exp.cliente_id ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle() : Promise.resolve({ data: null }),
            exp.oportunidad_id ? supabase.from('oportunidades').select('id, ficha, datos_calculo').eq('id', exp.oportunidad_id).maybeSingle() : Promise.resolve({ data: null }),
            resolveSolicitudContacto(exp, 'CLIENTE'),
            // Lo que se le pide aquí es documentación de la obra: asunto COMERCIAL.
            resolveSolicitudContacto(exp, 'INSTALADOR', 'comercial'),
        ]);

        let uploadBase = null;
        if (exp.oportunidad_id) {
            try { uploadBase = await reformaUploadService.ensureUploadLink(exp.oportunidad_id); }
            catch (e) { console.warn('[solicitud-info] ensureUploadLink:', e.message); }
        }

        const checklist = await buildChecklistData(exp, cli, op);
        // Firmas que no se pueden pedir todavía (Anexo I sin nº de serie, Cesión
        // sin IBAN/justificante). Se leen del propio barrido para no duplicar el
        // criterio de "presente".
        const itemsCliente = checklist.grupos.find(g => g.responsable === 'CLIENTE')?.items || [];
        const noPresente = (k) => !itemsCliente.find(i => i.key === k)?.presente;
        const bloqueos = bloqueosDeFirma(exp, op, {
            faltaIban: noPresente('numero_cuenta'),
            faltaJustificante: noPresente('justificante'),
        });
        const acciones = buildSolicitudAcciones(checklist, { expId: exp.id, uploadBase, bloqueos });

        // Datos de la OBRA (cliente + dirección) para personalizar el mensaje al
        // instalador, que puede llevar varias obras a la vez.
        const obra = {
            cliente: cli ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() : null,
            direccion: cli
                ? [cli.direccion, [cli.codigo_postal, cli.municipio].filter(Boolean).join(' '), cli.provincia ? `(${cli.provincia})` : null].filter(Boolean).join(', ')
                : null,
        };

        const FRONTEND = process.env.FRONTEND_URL || 'https://app.brokergy.es';
        const hayInstalador = !!(instalador?.nombre || instalador?.tlf || instalador?.email || (instalador?.contactos || []).length);

        // El CONSEJO DE FACTURA (utils/consejoFactura.js): el texto recomendado para
        // el concepto, si falta la factura o la que hay tiene una GRAVE que tumba la
        // auditoría. El popup lo enseña y lo ofrece marcado; quien lo ENVÍA es
        // `solicitar-faltantes`, que lo vuelve a calcular. Un fallo aquí no tumba la
        // solicitud: sale sin consejo.
        let consejoFactura = null;
        try {
            const facturaItem = (checklist.grupos.find(g => g.responsable === 'INSTALADOR')?.items || []).find(i => i.key === 'factura');
            const r = await require('../utils/consejoFactura').cargarConsejoFactura(exp, {
                cliente: cli, faltaFactura: facturaItem ? !facturaItem.presente : null,
            });
            if (r?.consejo) {
                // El token de la página es el de subida, que ya se ha asegurado arriba.
                const token = uploadBase ? new URL(uploadBase).searchParams.get('token') : null;
                const cfMod = require('../utils/consejoFactura');
                const url = cfMod.enlaceConsejo(exp.id, token);
                consejoFactura = {
                    ...r.decision,
                    correcciones: cfMod.correccionesPorFactura(r.decision, r.consejo),
                    consejo: r.consejo,
                    url,
                    copiar: r.copiar,
                    whatsapp: cfMod.textosWhatsapp(r.consejo, r.decision, { url }),
                };
            }
        } catch (e) { console.warn('[solicitud-info] consejo de factura:', e.message); }

        res.json({
            numero_expediente: exp.numero_expediente,
            obra,
            cliente: { ...cliente, acciones: acciones.cliente, adminPendiente: acciones.adminCliente },
            instalador: { ...instalador, acciones: acciones.instalador },
            // ── Datos para el checklist interactivo del modal ──
            oportunidad_id: exp.oportunidad_id || null,
            uploadBase,
            urls: {
                firmarAnexos: `${FRONTEND}/firmar-anexos/${exp.id}`,
                subirRite: `${FRONTEND}/subir-rite/${exp.id}`,
                subirCifo: `${FRONTEND}/subir-cifo/${exp.id}`,
            },
            pendientes: buildSolicitudPendientes(checklist, { hayInstalador, bloqueos }),
            // { mandar, motivo: 'FALTA'|'GRAVE'|null, graves, correcciones, consejo, url, copiar, whatsapp } | null (RES080)
            consejo_factura: consejoFactura,
        });
    } catch (err) {
        console.error('[solicitud-info]', err.message);
        res.status(500).json({ error: 'Error obteniendo datos de solicitud' });
    }
});

// ─── Helper: resuelve el contacto (cliente/instalador) de un expediente ───────
// Resuelve el contacto al que dirigir la solicitud, RESPETANDO la persona de
// notificaciones (mismo criterio que el resto de avisos del sistema):
//   · Cliente: si notificaciones_contacto_activas → persona_contacto_* (nombre/tlf/email)
//   · Instalador: si contacto_notificaciones_activas → nombre_contacto / tlf_contacto / email_contacto
async function resolveSolicitudContacto(exp, target, rol = null) {
    if (target === 'INSTALADOR') {
        const { data: op } = await supabase
            .from('oportunidades')
            .select('instalador_asociado_id, prescriptor_id, comercial_contacto_id')
            .eq('id', exp.oportunidad_id).maybeSingle();
        const insId = op?.instalador_asociado_id || op?.prescriptor_id || null;
        if (!insId) return { nombre: null, tlf: null, email: null, contactos: [] };
        // OJO: prescriptores NO tiene columnas telefono/movil.
        const { data: pFicha, error: pErr } = await supabase.from('prescriptores')
            .select(PARTNER_CONTACT_FIELDS)
            .eq('id_empresa', insId).maybeSingle();
        if (pErr) console.warn('[solicitud contacto INSTALADOR]', pErr.message);
        // Con el comercial de ESTA obra marcado, lo comercial le llega a él.
        const p = conComercialDeObra(pFicha, op);

        // Quién recibe ESTE asunto. `rol` ('comercial'|'tecnico') es lo que evita
        // que la Memoria RITE acabe en el móvil del comercial: fuente única en
        // services/notifyContacts. `sinRol`/`general` viajan para que el popup
        // pueda DECIR que no hay nadie marcado, en vez de desviar en silencio.
        const elegido = partnerNotifyTarget(p, rol);

        return {
            ...elegido,
            // La lista completa para el selector del popup, con los roles de cada
            // uno: es lo que permite enseñar "Jesús · Técnico" y, en el canal
            // general, decir que es de la empresa y no de una persona.
            contactos: contactosDePartner(p).map(c => ({
                id: c.id, nombre: c.etiqueta, tlf: c.tlf, email: c.email,
                roles: c.roles, general: c.general, asignado: !!c.asignado,
                tipo: c.general ? c.cargo : (c.asignado ? 'Comercial de esta obra' : (c.cargo || 'Persona de contacto')),
            })),
            reparto: repartoPartner(p),
        };
    }
    // CLIENTE — la tabla clientes NO tiene columna `telefono`, solo `tlf`.
    if (!exp.cliente_id) return { nombre: null, tlf: null, email: null };
    const { data: cli, error: cErr } = await supabase.from('clientes')
        .select(CLIENTE_CONTACT_FIELDS)
        .eq('id_cliente', exp.cliente_id).maybeSingle();
    if (cErr) console.warn('[solicitud contacto CLIENTE]', cErr.message);
    const notif = cli?.notificaciones_contacto_activas === true || cli?.notificaciones_contacto_activas === 'true';
    const nombreCli = cli ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() : null;
    // Quien lo lee NO es el titular (su persona de contacto, o el partner): el
    // popup le escribe en tercera persona, diciéndole de qué cliente es.
    const tercero = !!(notif && cli?.persona_contacto_nombre && (cli?.persona_contacto_tlf || cli?.persona_contacto_email));
    return {
        nombre: (notif ? (cli?.persona_contacto_nombre || nombreCli) : nombreCli) || null,
        tlf: (notif ? (cli?.persona_contacto_tlf || cli?.tlf) : (cli?.tlf || cli?.persona_contacto_tlf)) || null,
        // Al contacto, solo SU email: el del titular le llegaría a otro (avisoCliente).
        email: (tercero ? cli?.persona_contacto_email
            : notif ? (cli?.persona_contacto_email || cli?.email) : (cli?.email || cli?.persona_contacto_email)) || null,
        tercero,
        // La lista completa para el selector del popup (titular · otros
        // propietarios · persona de contacto), igual que se hace con el partner.
        // El destinatario AUTOMÁTICO no cambia: sigue siendo el de arriba, o sea
        // el titular salvo que la ficha tenga el desvío activado. Un copropietario
        // no recibe nada por su cuenta — se le manda porque alguien lo marca.
        contactos: contactosDeCliente(cli),
    };
}

// ═════════════════════════════════════════════════════════════════════════════
// AVISO AL CLIENTE AL ENCARGAR SU CEE
// ─────────────────────────────────────────────────────────────────────────────
// Sale a la vez que el encargo al certificador, por el MISMO botón. Hasta ahora
// el primer movimiento visible del expediente era invisible para el cliente:
// firmaba la propuesta y la siguiente noticia que tenía era la llamada de un
// técnico al que nadie le había anunciado.
//
// REGLA — el texto lo redacta el BACKEND y lo enseña el popup, no al revés. Es el
// mismo criterio que el resto de recordatorios (fuente única en recordatorios.js):
// si el navegador lo compusiera, un envío desde otra superficie diría otra cosa.
//
// REGLA — al cliente se le avisa UNA vez por fase. Reasignar técnico es el caso
// normal (el primero no puede, se pasa a otro) y el cliente no tiene por qué
// enterarse dos veces de que su trámite ha arrancado. El sello vive en
// `documentacion.aviso_cliente_cee[fase]` y el popup lo dice: no lo bloquea
// —puede hacer falta reenviarlo—, pero deja de venir marcado.
// ═════════════════════════════════════════════════════════════════════════════

/** Señales de que la obra YA está ejecutada (mismo criterio que el radar). */
function obraYaEjecutada(exp) {
    const d = exp.documentacion || {};
    return !!d.fecha_fin_obra_comunicada
        || (Array.isArray(d.facturas) && d.facturas.length > 0)
        || !!d.cert_cifo_drive_link || !!d.cert_cifo_signed_link || !!d.cert_rite_drive_link;
}

/**
 * Borrador del aviso al cliente + a quién iría. No envía nada.
 * @param {object} exp expediente completo
 * @param {'initial'|'final'|'inicial'} phase
 */
/**
 * Titular y dirección de la obra, para los mensajes que lee un INTERMEDIARIO (la
 * persona de contacto del cliente, o el partner): sin ellos no sabe de qué obra le
 * hablamos. Mismo formato que el `obra` de `solicitud-info`.
 */
async function obraDelExpediente(exp) {
    if (!exp?.cliente_id) return { cliente: null, direccion: null };
    const { data: cli } = await supabase.from('clientes')
        .select('nombre_razon_social, apellidos, direccion, codigo_postal, municipio, provincia')
        .eq('id_cliente', exp.cliente_id).maybeSingle();
    if (!cli) return { cliente: null, direccion: null };
    return {
        cliente: `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() || null,
        direccion: [cli.direccion, [cli.codigo_postal, cli.municipio].filter(Boolean).join(' '), cli.provincia ? `(${cli.provincia})` : null].filter(Boolean).join(', ') || null,
    };
}

async function buildAvisoClienteCee(exp, phase) {
    const fase = phase === 'final' ? 'final' : 'inicial';
    const contacto = await resolveSolicitudContacto(exp, 'CLIENTE');
    const numExp = exp.numero_expediente || '';
    const mensaje = recordatorios.encargoCeeClienteMsg({
        destinatario: contacto.nombre,
        numExp,
        fase,
        obraHecha: obraYaEjecutada(exp),
        tercero: !!contacto.tercero,
        obra: contacto.tercero ? await obraDelExpediente(exp) : null,
    });
    const suyo = contacto.tercero ? 'del expediente' : 'de tu expediente';
    const asunto = fase === 'final'
        ? `Certificado energético final ${suyo} ${numExp}`.trim()
        : `Hemos iniciado el trámite ${suyo} ${numExp}`.trim();
    const sello = (exp.documentacion?.aviso_cliente_cee || {})[fase] || null;
    return { fase, ...contacto, mensaje, asunto, avisadoEn: sello?.at || null, avisadoA: sello?.to || null };
}

// ─── GET /api/expedientes/:id/enlace-encargo?phase=inicial|final ──────────────
// La PÁGINA DEL ENCARGO del técnico ASIGNADO (`services/encargoTecnico.js`): los
// popups de aviso al certificador la meten en el mensaje. staffOnly: el enlace
// abre el teléfono y la dirección del cliente. Si el técnico usa la app de
// certificadores, también el enlace de la app que pondrá el envío (en un encargo
// y en un recordatorio), para que el popup enseñe lo que sale.
router.get('/:id/enlace-encargo', staffOnly, async (req, res) => {
    try {
        const { data: exp } = await supabase.from('expedientes')
            .select('id, cert:cee->>certificador_id').eq('id', req.params.id).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { enlaceEncargo } = require('../services/encargoTecnico');
        const certId = req.query.certificador_id || exp.cert || null;
        const app = await require('../services/certapp/crm')
            .enlaceAppPrevisto({ negocio: 'cae', id: exp.id, fase: req.query.phase, certId })
            .catch((e) => { console.warn('[enlace-encargo] app:', e.message); return null; });
        res.json({ url: enlaceEncargo({ negocio: 'cae', id: exp.id, fase: req.query.phase, certId }),
                   url_app_encargo: app?.encargo || null, url_app_recordatorio: app?.recordatorio || null });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ─── GET /api/expedientes/:id/aviso-cliente-cee?phase=initial ─────────────────
// Lo que el popup de "Notificar certificador" necesita para enseñar el aviso al
// cliente antes de mandarlo: destinatario, canales disponibles y el texto.
router.get('/:id/aviso-cliente-cee', staffOnly, async (req, res) => {
    try {
        const { data: exp, error } = await supabase.from('expedientes')
            .select('id, numero_expediente, cliente_id, oportunidad_id, documentacion, '
                    + 'cert:cee->>certificador_id, '
                    + 'confirmacion:instalacion->confirmacion_cliente, aires:instalacion->aires, '
                    + 'oportunidades(confirmacion:datos_calculo->confirmacion_cliente, aires:datos_calculo->inputs->aires)')
            .eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        // Lo que confirmó el cliente al aceptar, para el mensaje del ENCARGO al
        // certificador (el popup lo añade a su plantilla). Un fallo aquí no puede
        // dejar el popup sin su aviso al cliente.
        let bloqueCertificador = '';
        try {
            const { bloqueConfirmacionCertificador, conAiresDeOportunidad } = await loadConfirmacionCliente();
            // Sin respuesta del cliente sobre los aires, los apuntados en la oportunidad.
            bloqueCertificador = bloqueConfirmacionCertificador({
                confirmacion: conAiresDeOportunidad(exp.confirmacion || exp.oportunidades?.confirmacion || null,
                                                    exp.aires || exp.oportunidades?.aires),
                cae: true });
        } catch (e) { console.warn('[aviso-cliente-cee] confirmación:', e.message); }
        // La PÁGINA DEL ENCARGO del técnico que se acaba de elegir (su firma lo
        // lleva): el popup la mete en el mensaje en lugar del enlace a la app.
        // Si usa la app de certificadores, el de su app (`enlace_en_app`): es el
        // que pondrá el envío, y el popup tiene que enseñar lo que sale.
        const { enlaceEncargo } = require('../services/encargoTecnico');
        const certId = req.query.certificador_id || exp.cert || null;
        const app = await require('../services/certapp/crm')
            .enlaceAppPrevisto({ negocio: 'cae', id: exp.id, fase: req.query.phase, certId })
            .catch((e) => { console.warn('[aviso-cliente-cee] app:', e.message); return null; });
        res.json({ ...(await buildAvisoClienteCee(exp, req.query.phase)),
                   bloque_certificador: bloqueCertificador,
                   enlace_encargo: app?.encargo
                       || enlaceEncargo({ negocio: 'cae', id: exp.id, fase: req.query.phase, certId }),
                   enlace_en_app: !!app?.encargo });
    } catch (err) {
        console.error('[aviso-cliente-cee]', err.message);
        res.status(500).json({ error: 'Error preparando el aviso al cliente' });
    }
});

/**
 * Envía el aviso al cliente por los canales pedidos y devuelve qué salió.
 * Best-effort por canal: el encargo al certificador ya se ha mandado y no puede
 * caerse porque el cliente no tenga email.
 * @returns {{canales: string[], to: string|null, mensaje: string|null}}
 */
async function enviarAvisoClienteCee(exp, { phase, channels, mensaje, asunto }) {
    const borrador = await buildAvisoClienteCee(exp, phase);
    const texto = (mensaje || '').trim() || borrador.mensaje;
    const subject = (asunto || '').trim() || borrador.asunto;
    const canales = [];
    const quiereWa = channels.includes('whatsapp');
    const quiereEmail = channels.includes('email');

    if (quiereWa && borrador.tlf) {
        botVinculos.sembrarEnDiferido(borrador.tlf, exp.oportunidad_id);
        try { await whatsappService.sendText(borrador.tlf, texto); canales.push('WhatsApp'); }
        catch (e) { console.warn('[aviso-cliente-cee] WA:', e.message); canales.push('WhatsApp (encolado)'); }
    }
    if (quiereEmail && borrador.email) {
        // Los saltos van en <br>: Outlook ignora `white-space:pre-wrap` (mismo
        // motivo que en solicitar-faltantes) y el mensaje llegaba de una pieza.
        const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;font-size:15px;line-height:24px">${texto.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '<br>')}</div>`;
        try { await emailService.sendMail({ to: borrador.email, subject, text: texto, html }); canales.push('Email'); }
        catch (e) { console.warn('[aviso-cliente-cee] Email:', e.message); }
    }
    return {
        canales,
        to: borrador.email || borrador.tlf || null,
        nombre: borrador.nombre || null,
        fase: borrador.fase,
        mensaje: canales.length ? texto : null,
    };
}

// ═════════════════════════════════════════════════════════════════════════════
// CONFIRMACIÓN DE COBRO — el enlace que se le manda al cliente para confirmar
// sus datos de pago (y de paso cualificarlo para la venta cruzada).
// ─────────────────────────────────────────────────────────────────────────────
// El envío NO es automático del todo: el lote lo propone (bloque `COBRO` del
// parte diario) y una persona da el visto bueno. Es dinero y es el último
// mensaje que el cliente recibe de nosotros antes de cobrar: no puede salir sin
// que nadie lo mire.
// ═════════════════════════════════════════════════════════════════════════════

// ─── La BANDEJA de respuestas del formulario de cobro ────────────────────────
// Sin esto, las respuestas se quedan enterradas en un JSONB que nadie abre —que
// es exactamente lo que pasaba teniéndolas en una herramienta externa—. Devuelve
// TODAS las contestadas; quién es un lead lo marca `leadsDe` y lo filtra la
// pantalla, no la consulta: "ya tengo quien me lleve la renta" no es una llamada
// que hacer, pero sí un dato que ahorra hacerla.
router.get('/cobro/respuestas', staffOnly, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('expedientes')
            // Campos CONCRETOS del JSONB (regla 22): `documentacion` entera puede
            // llegar a 2 MB y aquí se leen TODOS los expedientes contestados.
            .select('id, numero_expediente, documentacion->cobro, clientes!cliente_id(nombre_razon_social, apellidos, tlf, email)')
            .not('documentacion->cobro->completado_at', 'is', null)
            .limit(1000);
        if (error) throw new Error(error.message);

        const { leadsDe, etiquetaRespuesta, BLOQUES } = await cobroService.loadCobroForm();
        const filas = (data || [])
            .map(e => {
                const c = e.cobro || {};
                const r = c.respuestas || {};
                return {
                    id: e.id,
                    numero_expediente: e.numero_expediente,
                    cliente: `${e.clientes?.nombre_razon_social || ''} ${e.clientes?.apellidos || ''}`.trim(),
                    tlf: e.clientes?.tlf || null,
                    email: e.clientes?.email || null,
                    fecha: c.completado_at,
                    respuestas: r,
                    // Cada respuesta ya redactada: la pantalla y el CSV la enseñan
                    // tal cual, sin volver a traducir códigos en dos sitios.
                    etiquetas: Object.fromEntries(
                        Object.keys(r).map(k => [k, etiquetaRespuesta(k, r[k])]).filter(([, v]) => v)
                    ),
                    leads: leadsDe(r),
                    // El cambio de cuenta viaja aquí porque es lo que hay que mirar
                    // antes de pagarle, y quien abre esta lista está mirando pagos.
                    iban_cambiado: !!c.iban_cambiado,
                    contactado: c.contactado || null,
                };
            })
            .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

        res.json({
            total: filas.length,
            interesados: filas.filter(f => f.leads.length).length,
            // Los rótulos de las columnas salen de la MISMA fuente que las preguntas:
            // una cabecera escrita a mano aquí envejece en cuanto cambie un bloque.
            bloques: BLOQUES.map(b => ({ id: b.id, titulo: b.titulo, icono: b.icono })),
            filas,
        });
    } catch (e) {
        console.error('[cobro respuestas]', e.message);
        res.status(500).json({ error: 'Error leyendo las respuestas' });
    }
});

// Marca (o desmarca) que ya se ha llamado a este cliente. Es lo que separa una
// bandeja de trabajo de una lista que se relee entera cada semana.
router.post('/:id/cobro/contactado', staffOnly, async (req, res) => {
    try {
        const quitar = req.body?.quitar === true;
        const usuario = req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR'
            : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');
        await cobroService.sellar(req.params.id, {
            // `null` desmarca: la RPC funde, así que borrar la clave no basta.
            contactado: quitar ? null : { at: new Date().toISOString(), por: usuario },
        });
        res.json({ ok: true });
    } catch (e) {
        console.error('[cobro contactado]', e.message);
        res.status(500).json({ error: 'No se pudo marcar' });
    }
});

// Estado para la ficha del expediente: si se ha mandado, si ha contestado y qué.
router.get('/:id/cobro', staffOnly, async (req, res) => {
    try {
        const exp = await cobroService.cargarExpediente(req.params.id);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const cobro = exp.documentacion?.cobro || {};
        const { lineas, leads, forma_pago } = await cobroService.resumenRespuestas(exp);
        const contacto = cobroService.contactoCliente(exp);
        const link = cobroService.enlaceCobro(exp.id, await cobroService.ensureToken(exp));
        res.json({
            enviado_at: cobro.enviado_at || null,
            enviado_por: cobro.enviado_por || null,
            canales: cobro.canales || [],
            completado_at: cobro.completado_at || null,
            respuestas: cobro.respuestas || {},
            resumen: lineas,
            leads,
            iban_cambiado: !!cobro.iban_cambiado,
            iban_anterior: cobro.iban_anterior || null,
            iban_actual: exp.clientes?.numero_cuenta || null,
            justificante_link: cobro.justificante_link || exp.documentacion?.justificante_titularidad_link || null,
            contacto,
            // El enlace se enseña para poder pasárselo a mano por donde sea (mismo
            // criterio que el de aceptación de la propuesta): staffOnly, nunca público.
            link,
            forma_pago,
            // El borrador del mensaje, para que el popup lo enseñe antes de enviar.
            mensaje: await cobroService.mensajeCobro(exp, link),
            asunto: cobroService.asuntoCobro(exp),
        });
    } catch (e) {
        console.error('[cobro estado]', e.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

// Envía la solicitud. Body: { channels: ['whatsapp','email'], mensaje?, tlf?, email? }
router.post('/:id/cobro/enviar', staffOnly, async (req, res) => {
    try {
        const channels = Array.isArray(req.body?.channels) ? req.body.channels : [];
        if (!channels.length) return res.status(400).json({ error: 'Selecciona al menos un canal' });

        const exp = await cobroService.cargarExpediente(req.params.id);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const token = await cobroService.ensureToken(exp);
        const link = cobroService.enlaceCobro(exp.id, token);
        const contacto = cobroService.contactoCliente(exp);
        const tlf = String(req.body?.tlf || '').trim() || contacto.tlf;
        const email = String(req.body?.email || '').trim() || contacto.email;
        // El mensaje se puede editar en el popup; si no viene, el de fuente única.
        const mensaje = String(req.body?.mensaje || '').trim() || await cobroService.mensajeCobro(exp, link);

        const sent = [];
        if (channels.includes('whatsapp')) {
            if (!tlf) return res.status(400).json({ error: 'No hay teléfono del cliente. Indica uno.' });
            botVinculos.sembrarEnDiferido(tlf, exp.oportunidad_id);
            // Dos mensajes: el texto y, aparte, el enlace (solo, con su vista previa).
            const { separarEnlaceCobro } = await cobroService.loadCobroForm();
            const { texto, enlace } = separarEnlaceCobro(mensaje, link);
            try {
                await whatsappService.sendText(tlf, texto);
                if (enlace) await whatsappService.sendText(tlf, enlace);
                sent.push('WhatsApp');
            } catch (e) { console.warn('[cobro enviar] WA:', e.message); sent.push('WhatsApp (encolado)'); }
        }
        if (channels.includes('email')) {
            if (!email) return res.status(400).json({ error: 'No hay email del cliente. Indica uno.' });
            const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;font-size:15px;line-height:24px">${
                mensaje.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '<br>')
            }</div>`;
            await emailService.sendMail({
                to: email,
                subject: cobroService.asuntoCobro(exp),
                text: mensaje,
                html,
            });
            sent.push('Email');
        }
        if (!sent.length) return res.status(400).json({ error: 'No se pudo enviar por los canales elegidos' });

        const usuario = req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR'
            : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');

        // Historial del expediente — la misma trazabilidad que el resto de envíos.
        // Va ANTES del sello y con lectura FRESCA: es un read-modify-write de toda
        // `documentacion`, y escrito después con la copia de `exp` (leída antes de
        // `ensureToken`) pisaba el sello del envío. Pasó el 15/10/2026 en los cinco
        // de LOTE con 25RES060_57…73: salieron, pero `cobro` se quedó solo con el
        // token y la fila seguía ofreciendo «Pedir» como si no se hubiera mandado.
        const { data: fresco } = await supabase.from('expedientes')
            .select('documentacion').eq('id', exp.id).maybeSingle();
        const docObj = fresco?.documentacion || exp.documentacion || {};
        const historial = Array.isArray(docObj.historial) ? [...docObj.historial] : [];
        historial.push({
            id: Date.now().toString() + '_cobro',
            tipo: 'solicitud_cobro',
            texto: `Solicitud de confirmación de datos de cobro enviada al Cliente${contacto.nombre ? ` (${contacto.nombre})` : ''} vía ${sent.join(' + ')}`,
            fecha: new Date().toISOString(),
            usuario,
        });
        await supabase.from('expedientes')
            .update({ documentacion: { ...docObj, historial }, updated_at: new Date().toISOString() })
            .eq('id', exp.id);

        // Se sella con MERGE y lo ÚLTIMO: el envío y la respuesta del cliente caen
        // en momentos distintos sobre la misma clave, y un reemplazo borraría el token.
        await cobroService.sellar(exp.id, {
            enviado_at: new Date().toISOString(),
            enviado_por: usuario,
            canales: sent,
            // Cuántas veces se le ha pedido: lo mira el parte diario para no
            // repetir el mismo mensaje cada mañana.
            veces: Number(docObj.cobro?.veces || 0) + 1,
        });

        res.json({ ok: true, channels: sent, link, sentTo: email || tlf || null });
    } catch (e) {
        console.error('[cobro enviar]', e.message);
        res.status(500).json({ error: 'Error enviando la solicitud de cobro' });
    }
});

// ─── POST /api/expedientes/:id/solicitar-faltantes ────────────────────────────
// Envía (WhatsApp / Email) la solicitud de documentación al cliente o instalador
// y registra la comunicación en el historial del expediente.
// Body: { target: 'CLIENTE'|'INSTALADOR', channels: ['whatsapp','email'], mensaje, asunto? }
router.post('/:id/solicitar-faltantes', internalKeyOrAuth, async (req, res) => {
    try {
        const target = String(req.body?.target || '').toUpperCase();
        const channels = Array.isArray(req.body?.channels) ? req.body.channels : [];
        const mensaje = String(req.body?.mensaje || '').trim();
        const asunto = String(req.body?.asunto || '').trim() || 'Documentación pendiente de tu expediente';
        if (!['CLIENTE', 'INSTALADOR'].includes(target)) return res.status(400).json({ error: 'target inválido' });
        if (!mensaje) return res.status(400).json({ error: 'El mensaje no puede estar vacío' });
        if (!channels.length) return res.status(400).json({ error: 'Selecciona al menos un canal' });

        const { data: exp, error } = await supabase.from('expedientes').select('*').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Se reclama documentación de la obra: al COMERCIAL del instalador.
        const contacto = await resolveSolicitudContacto(exp, target, 'comercial');
        // Overrides del admin: puede dirigir el mensaje a otro teléfono/email/persona.
        const tlf = (String(req.body?.tlf || '').trim()) || contacto.tlf;
        const email = (String(req.body?.email || '').trim()) || contacto.email;
        const nombreDest = (String(req.body?.nombre || '').trim()) || contacto.nombre;
        const sent = [];

        // ── CONSEJO DE FACTURA (utils/consejoFactura.js, Fran 11/11/2026) ──
        // Al INSTALADOR, cuando se le pide la factura (clave `factura` del barrido) o
        // quien llama lo pide (`consejo_factura: true`: el popup con la casilla
        // marcada, el «¿cómo va la obra?» del parte). `false` lo apaga. Se vuelve a
        // calcular AQUÍ —nunca se fía del navegador— y solo sale si la regla lo dice:
        // falta la factura, o la que hay tiene una GRAVE que tumba la auditoría.
        let consejoEnvio = null;
        const keysPedidas = Array.isArray(req.body?.solicitado_keys) ? req.body.solicitado_keys.map(String) : [];
        if (target === 'INSTALADOR' && req.body?.consejo_factura !== false
            && (req.body?.consejo_factura === true || keysPedidas.includes('factura'))) {
            try {
                // `conFactura`: con la plantilla del instalador en la app, su factura en
                // Word pre-rellena (adjunto del email) y el enlace para poner los importes.
                const r = await require('../utils/consejoFactura').cargarConsejoFactura(exp, { crearToken: true, conFactura: channels.includes('email') });
                if (r?.consejo && r.decision.mandar) consejoEnvio = r;
            } catch (e) { console.warn('[solicitar-faltantes] consejo de factura:', e.message); }
        }

        if (channels.includes('whatsapp')) {
            if (!tlf) return res.status(400).json({ error: 'No hay teléfono para enviar el WhatsApp. Indica uno.' });
            botVinculos.sembrarEnDiferido(tlf, exp.oportunidad_id);
            try { await whatsappService.sendText(tlf, mensaje); sent.push('WhatsApp'); }
            catch (e) { console.warn('[solicitar-faltantes] WA:', e.message); sent.push('WhatsApp (encolado)'); }
            // Dos mensajes INDEPENDIENTES justo detrás: el consejo y, aparte, solo el
            // concepto (mantener pulsado → Copiar copia exactamente eso).
            if (consejoEnvio) {
                for (const t of consejoEnvio.whatsapp) {
                    try { await whatsappService.sendText(tlf, t); }
                    catch (e) { console.warn('[solicitar-faltantes] WA consejo:', e.message); }
                }
            }
        }
        if (channels.includes('email')) {
            if (!email) return res.status(400).json({ error: 'No hay email para enviar. Indica uno.' });
            const cfMod = consejoEnvio ? require('../utils/consejoFactura') : null;
            // Con consejo, el texto lo ANUNCIA y el recuadro va al final del correo.
            const textoEmail = consejoEnvio ? cfMod.anunciarEnTexto(mensaje) : mensaje;
            // Con la plantilla de marca de todos los avisos (cabecera, pie, párrafos y
            // los enlaces como botón): antes salía en un <div> suelto.
            const html = emailService.buildSolicitudEmail({
                asunto, mensaje: textoEmail,
                extraHtml: consejoEnvio ? cfMod.htmlEmailConsejo(consejoEnvio.consejo, consejoEnvio.decision, cfMod.opcionesEmail(consejoEnvio)) : '',
            });
            const preparada = consejoEnvio && (consejoEnvio.facturaWord || consejoEnvio.facturaApp)
                ? `\n\nTu factura, ya preparada:${consejoEnvio.facturaWord ? ` te adjuntamos tu factura en Word (${consejoEnvio.facturaWord.filename}) con el cliente y el concepto ya escritos; solo te falta poner el número, la fecha y los importes.` : ''}${consejoEnvio.facturaApp ? ` ${consejoEnvio.facturaWord ? 'O pon' : 'Pon'} los importes aquí y te la devolvemos hecha: ${consejoEnvio.facturaApp}` : ''}`
                : '';
            const textoPlano = consejoEnvio
                ? `${textoEmail}${preparada}\n\nTexto recomendado para la factura${consejoEnvio.url ? ` (con botón para copiarlo: ${consejoEnvio.url})` : ''}:\n\n${consejoEnvio.copiar}`
                : mensaje;
            const adjuntos = consejoEnvio?.facturaWord ? [consejoEnvio.facturaWord] : undefined;
            // Copia REAL: quien lo recibe ve quién más está en el hilo. `sendMail`
            // descarta los vacíos y los que ya van en `to`.
            const cc = (Array.isArray(req.body?.cc) ? req.body.cc : [])
                .map(e => String(e || '').trim()).filter(Boolean);
            await emailService.sendMail({ to: email, cc, subject: asunto, text: textoPlano, html, attachments: adjuntos });
            sent.push(cc.length ? `Email (+${cc.length} en copia)` : 'Email');
        }
        if (!sent.length) return res.status(400).json({ error: 'No se pudo enviar por los canales elegidos' });

        // Registro en el historial del expediente (trazabilidad)
        const docObj = exp.documentacion || {};
        const historial = docObj.historial || [];
        const userName = req.internalCall ? 'AGENTE IA'
            : (req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA'));
        const ccHist = (Array.isArray(req.body?.cc) ? req.body.cc : []).map(e => String(e || '').trim()).filter(Boolean);
        const destLabel = (nombreDest ? ` (${nombreDest}${tlf ? ` · ${tlf}` : ''})` : (tlf ? ` (${tlf})` : ''))
            + (ccHist.length ? ` · en copia: ${ccHist.join(', ')}` : '');
        // Lista concreta de lo solicitado (para que el agente sepa QUÉ se pidió, no solo a quién).
        const solicitado = Array.isArray(req.body?.solicitado) ? req.body.solicitado.filter(Boolean).map(String) : [];
        // Y las CLAVES del barrido de esos mismos ítems: es lo que permite al barrido
        // decir "la factura se pidió el 21/07" sin tener que casar textos, que cambian
        // (el modal reescribe algunas etiquetas al redactar el mensaje).
        const solicitadoKeys = Array.isArray(req.body?.solicitado_keys) ? req.body.solicitado_keys.filter(Boolean).map(String) : [];
        const solicitadoTxt = solicitado.length ? `. Pedido: ${solicitado.join('; ')}` : '';
        historial.push({
            id: Date.now().toString() + '_solicitud',
            tipo: 'solicitud_docs',
            texto: `Solicitud de documentación enviada a ${target === 'CLIENTE' ? 'Cliente' : 'Instalador'}${destLabel} vía ${sent.join(' + ')}${solicitadoTxt}${consejoEnvio ? `. Con el texto recomendado para la factura${consejoEnvio.decision.motivo === 'GRAVE' ? ' (y qué corregir de la que hay)' : ''}${consejoEnvio.facturaWord ? ' y su factura en Word pre-rellena' : ''}` : ''}`,
            solicitado,
            solicitado_keys: solicitadoKeys,
            consejo_factura: consejoEnvio ? consejoEnvio.decision.motivo : null,
            target,
            fecha: new Date().toISOString(),
            usuario: userName,
        });
        await supabase.from('expedientes')
            .update({ documentacion: { ...docObj, historial }, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);

        // Lo pedido por WhatsApp queda ESPERANDO respuesta: si contesta se cierra
        // sola y, si no, se le recuerda a su hora (esperasWhatsapp; apagado por
        // defecto). Nunca lanza ni retrasa la respuesta.
        if (sent.includes('WhatsApp') || sent.includes('WhatsApp (encolado)')) {
            void require('../services/esperasWhatsapp').abrir({
                tel: tlf, quien: target, nombre: nombreDest,
                expedienteId: exp.id, oportunidadId: exp.oportunidad_id, numero: exp.numero_expediente,
                motivo: 'DOCUMENTACION', pedido: solicitado,
                enlace: (mensaje.match(/https?:\/\/\S+/) || [null])[0], texto: mensaje, origen: 'solicitar-faltantes',
            });
        }

        res.json({ ok: true, channels: sent, sentTo: email || tlf || null, consejo_factura: consejoEnvio ? consejoEnvio.decision.motivo : null });
    } catch (err) {
        console.error('[solicitar-faltantes]', err.message);
        res.status(500).json({ error: 'Error enviando la solicitud' });
    }
});

// ─── POST /api/expedientes/:id/documentos/rechazar ────────────────────────────
// Rechaza un documento (firmado/factura) marcándolo en documentacion.docs_rechazados,
// limpia su validación previa, registra el rechazo en el historial y —si se elige un
// destinatario— avisa por WhatsApp/Email para que lo corrijan. TODO en una sola
// escritura (read-modify-write de documentacion) para no pisar el historial.
//
// El MISMO gesto sirve para un REQUERIMIENTO del verificador (`tipo:'requerimiento'`),
// que no es un fallo del firmante sino un cambio sobrevenido -- típicamente el importe
// de la ayuda -- por el que hay que volver a firmar lo ya firmado. Diferencias:
//   - afecta a VARIOS documentos a la vez (`fields[]`): el Anexo I y el Convenio de
//     Cesión se firman juntos y el requerimiento invalida los dos;
//   - sella `{doc}_refirma_at`, que es lo que hace que un firmado que EXISTE deje de
//     contar como recibido (fuente única: utils/docValidacion);
//   - guarda el contexto en `documentacion.requerimiento_firma` (importes, plazo), que
//     es lo que la página pública del cliente y el mensaje necesitan para explicar
//     POR QUÉ se le vuelve a pedir una firma que ya dio.
// Body: { field | fields[], label?, motivo, tipo?, requerimiento?,
//         target:'CLIENTE'|'INSTALADOR'|'NINGUNO', channels?, mensaje?, tlf?, email?, nombre? }
router.post('/:id/documentos/rechazar', enforceAuth, async (req, res) => {
    try {
        const fieldsIn = Array.isArray(req.body?.fields) && req.body.fields.length
            ? [...new Set(req.body.fields.map(f => String(f || '').trim()).filter(Boolean))]
            : [String(req.body?.field || '').trim()].filter(Boolean);
        const field = fieldsIn[0] || '';
        const label = String(req.body?.label || '').trim() || field;
        const motivo = String(req.body?.motivo || '').trim();
        const target = String(req.body?.target || 'NINGUNO').toUpperCase();
        const channels = Array.isArray(req.body?.channels) ? req.body.channels : [];
        const mensaje = String(req.body?.mensaje || '').trim();
        const esRequerimiento = String(req.body?.tipo || '').toLowerCase() === 'requerimiento';
        const datosReq = req.body?.requerimiento || {};
        if (!field) return res.status(400).json({ error: 'field es obligatorio' });
        if (!motivo) return res.status(400).json({ error: `El motivo del ${esRequerimiento ? 'requerimiento' : 'rechazo'} es obligatorio` });

        const { data: exp, error } = await supabase.from('expedientes').select('*').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Aviso al destinatario (si procede). No bloquea el rechazo: si falta el dato
        // de un canal, ese canal se omite (el rechazo se registra igualmente).
        const sent = [];
        let sentTo = null;
        if ((target === 'CLIENTE' || target === 'INSTALADOR') && mensaje) {
            // El rol lo pide el DOCUMENTO: un CIFO o un RITE rechazados los tiene
            // que rehacer el TÉCNICO, no quien lleva la obra.
            const contacto = await resolveSolicitudContacto(exp, target, rolDeDocumento(field));
            const tlf = (String(req.body?.tlf || '').trim()) || contacto.tlf;
            const email = (String(req.body?.email || '').trim()) || contacto.email;
            if (channels.includes('whatsapp') && tlf) {
                try { await whatsappService.sendText(tlf, mensaje); sent.push('WhatsApp'); }
                catch (e) { console.warn('[rechazar-doc] WA:', e.message); sent.push('WhatsApp (encolado)'); }
            }
            if (channels.includes('email') && email) {
                const html = `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;font-size:15px;line-height:24px">${mensaje.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '<br>')}</div>`;
                try { await emailService.sendMail({ to: email, subject: `Documento a revisar · Expediente ${exp.numero_expediente || ''}`.trim(), text: mensaje, html }); sent.push('Email'); }
                catch (e) { console.warn('[rechazar-doc] Email:', e.message); }
            }
            sentTo = email || tlf || null;
        }

        // Persistir estado de rechazo + historial (una sola escritura).
        const ahoraIso = new Date().toISOString();
        const docObj = exp.documentacion || {};
        const docsRechazados = { ...(docObj.docs_rechazados || {}) };
        const docsValidados = { ...(docObj.docs_validados || {}) };
        for (const f of fieldsIn) {
            docsRechazados[f] = { motivo, at: ahoraIso, target, ...(esRequerimiento ? { tipo: 'requerimiento' } : {}) };
            delete docsValidados[f];
        }
        const historial = Array.isArray(docObj.historial) ? [...docObj.historial] : [];
        const userName = req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');
        const avisoTxt = sent.length ? ` · avisado a ${target === 'CLIENTE' ? 'Cliente' : 'Instalador'} vía ${sent.join(' + ')}` : ' · sin aviso';
        const newDoc = { ...docObj, docs_rechazados: docsRechazados, docs_validados: docsValidados };

        // -- REQUERIMIENTO: volver a pedir la firma de lo que YA está firmado --------
        // El sello va SOLO en los documentos de los que ya tenemos firma: en uno que
        // todavía no ha vuelto no hay ninguna firma que anular, y marcarlo dejaría una
        // re-firma pendiente que el parte diario reclamaría eternamente.
        const refirmados = [];
        if (esRequerimiento) {
            for (const f of fieldsIn) {
                const which = SLOT_A_BORRADOR[f];
                const spec = which && BORRADORES_CLIENTE[which];
                if (!spec || !spec.refirma || !docObj[spec.signed]) continue;
                newDoc[spec.refirma] = ahoraIso;
                refirmados.push(which);
            }
            newDoc.requerimiento_firma = {
                at: ahoraIso,
                motivo,
                docs: fieldsIn.map(f => SLOT_A_BORRADOR[f]).filter(Boolean),
                importe_anterior: numOrNull(datosReq.importe_anterior),
                importe_nuevo: numOrNull(datosReq.importe_nuevo),
                ahorro_anterior_kwh: numOrNull(datosReq.ahorro_anterior_kwh),
                ahorro_nuevo_kwh: numOrNull(datosReq.ahorro_nuevo_kwh),
                plazo_dias: numOrNull(datosReq.plazo_dias),
                fecha_limite: datosReq.fecha_limite || null,
                usuario: userName,
            };
        }

        const etiquetas = fieldsIn.map(f => DOCUMENTO_VALIDABLE_LABELS[f] || f).join(' + ');
        const cambioImporte = (esRequerimiento && numOrNull(datosReq.importe_nuevo) != null)
            ? ` · ayuda ${eur(datosReq.importe_anterior)} -> ${eur(datosReq.importe_nuevo)}`
            : '';
        historial.push({
            id: Date.now().toString() + (esRequerimiento ? '_requerimiento_doc' : '_rechazo_doc'),
            tipo: esRequerimiento ? 'requerimiento_doc' : 'rechazo_doc',
            texto: esRequerimiento
                ? `Requerimiento: se vuelve a pedir la firma de ${etiquetas}${cambioImporte} · Motivo: ${motivo}${avisoTxt}`
                : `Documento rechazado: ${label} · Motivo: ${motivo}${avisoTxt}`,
            campo: field, campos: fieldsIn, motivo, target,
            fecha: ahoraIso,
            usuario: userName,
        });
        newDoc.historial = historial;

        const { error: updErr } = await supabase.from('expedientes')
            .update({ documentacion: newDoc, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (updErr) throw updErr;

        res.json({
            ok: true, channels: sent, sentTo,
            docs_rechazados: docsRechazados, docs_validados: docsValidados, historial,
            refirmados, requerimiento_firma: newDoc.requerimiento_firma || null,
        });
    } catch (err) {
        console.error('[rechazar-doc]', err.message);
        res.status(500).json({ error: 'Error al rechazar el documento' });
    }
});

// ─── POST /api/expedientes/:id/documentos/validar ─────────────────────────────
// Marca un documento firmado como VALIDADO (documentacion.docs_validados[field]) y
// copia el fichero a la carpeta de auditoría "10. EXPEDIENTE CAE" (creándola si no
// existe), dejando el original intacto en su carpeta habitual (6. ANEXOS CAE /
// 7. LEGALIZACION RITE). Así toda la documentación validada del CAE queda reunida
// en un único sitio listo para auditoría posterior.
// Body: { field }
// Etiquetas (nombre del fichero en "10. EXPEDIENTE CAE") y helpers de invalidación:
// fuente única en utils/docValidacion.js, compartida con las subidas públicas.
const { DOCUMENTO_VALIDABLE_LABELS, invalidarValidacionDocs, BORRADORES_CLIENTE, SLOT_A_BORRADOR } = require('../utils/docValidacion');
// Qué dicen las firmas de un PDF y si cubren el documento: fuente única.
const { leerFirmasPdf } = require('../utils/firmasPdf');

// Helpers del requerimiento de re-firma: un importe que no llega no es 0.
const numOrNull = (v) => { const n = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(n) ? n : null; };
const eur = (v) => { const n = numOrNull(v); return n == null ? 'sin dato' : `${Math.round(n).toLocaleString('es-ES')} EUR`; };


// Los dos únicos documentos que firma Brokergy con su certificado. Al firmarlos
// quedan VALIDADOS automáticamente (verde) y se copian a "10. EXPEDIENTE CAE" — no
// necesitan un click de validación aparte, porque si los firmamos nosotros es que ya
// los hemos dado por buenos. Del resto no somos firmantes: se revisan y se validan a
// mano. Mismo conjunto que FIRMABLES_CON_CERTIFICADO en el DocumentacionModule.
const AUTO_VALIDATE_ON_SIGN = new Set(['anexo_fotografico_signed_link', 'anexo_cesion_signed_link']);

function extractDriveFileId(link) {
    if (!link) return null;
    const s = String(link);
    const m = s.match(/\/file\/d\/([A-Za-z0-9_-]+)/) || s.match(/[?&]id=([A-Za-z0-9_-]+)/) || s.match(/\/folders\/([A-Za-z0-9_-]+)/);
    return m ? m[1] : null;
}

// Nombre con el que se copiaba antes un slot SIN etiqueta en DOCUMENTO_VALIDABLE_LABELS
// ("25RES060_93 - cert rite drive link.pdf"). Ya no se genera ninguno así, pero los que
// se validaron entonces siguen en la carpeta: al re-validar se archivan en OLD, o
// quedarían los dos ficheros —el del nombre feo y el bueno— como si fueran dos
// documentos distintos. Se puede retirar cuando no quede ninguno.
const nombreHeredado = (field) => field.replace(/_/g, ' ');

router.post('/:id/documentos/validar', enforceAuth, async (req, res) => {
    try {
        const field = String(req.body?.field || '').trim();
        if (!field) return res.status(400).json({ error: 'field es obligatorio' });

        const { data: exp, error } = await supabase.from('expedientes').select('*, oportunidades(*)').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const docObj = exp.documentacion || {};
        const link = docObj[field];
        if (!link) return res.status(400).json({ error: 'El documento aún no tiene un fichero firmado que copiar' });

        // ── Filtro previo: la firma tiene que CUBRIR el documento ────────────────
        // Validar no es marcar un verde: es copiar el fichero a "10. EXPEDIENTE CAE",
        // que es la carpeta que audita el verificador. Un PDF que enseña una firma
        // pero cuyo resumen ya no cuadra —porque se tocó después de firmar, o llegó
        // truncado— se ve perfecto en el visor (pdf.js reconstruye el índice) y solo
        // se cae cuando alguien lo abre con un lector que la valida, semanas después.
        // Por eso se mira AQUÍ, que es el último momento en que hay una persona
        // delante pudiendo pedir otra copia.
        //
        // REGLA — bloquea solo lo que se ha PODIDO comprobar y NO cuadra. Lo que no
        // se sabe leer pasa (`ok: null`): un falso positivo aquí para un expediente
        // que está bien, y el aviso que salta sin motivo es el que enseña a ignorar
        // los avisos. `forzar` es la salida cuando la persona lo da por bueno, y
        // queda escrita en el historial con su nombre.
        const forzar = req.body?.forzar === true;
        let firmaForzada = null;
        try {
            const fileIdComprobar = extractDriveFileId(link);
            if (fileIdComprobar) {
                const buf = await require('../services/driveService').getFileContent(fileIdComprobar);
                const firmas = leerFirmasPdf(buf);
                if (firmas.integridad.rota) {
                    if (!forzar) {
                        return res.status(409).json({
                            error: 'La firma de este documento no cubre el documento: no se puede dar por bueno.',
                            firma_rota: true,
                            problemas: firmas.integridad.problemas,
                            firmantes: firmas.firmantes.map(f => f.nombre).filter(Boolean),
                        });
                    }
                    firmaForzada = firmas.integridad.problemas;
                }
            }
        } catch (e) {
            // Si el fichero no se puede bajar no se para la validación: el filtro es
            // una red, no un peaje — y Drive falla por su cuenta.
            console.warn('[validar-doc] No se pudo comprobar la firma:', e.message);
        }

        let auditLink = null;
        try {
            const op = exp.oportunidades;
            let normalizedDatos = op?.datos_calculo || {};
            if (typeof normalizedDatos === 'string') { try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; } }
            const driveFolderId = normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
            const fileId = extractDriveFileId(link);

            if (driveFolderId && fileId) {
                const driveService = require('../services/driveService');
                const auditFolderId = await driveService.getOrCreateSubfolderNormalized(driveFolderId, '10. EXPEDIENTE CAE');
                const baseName = DOCUMENTO_VALIDABLE_LABELS[field] || nombreHeredado(field);
                const copyName = `${exp.numero_expediente || ''} - ${baseName}.pdf`.trim();
                // Re-validación (versión nueva del documento): la copia anterior NO se
                // borra, se archiva en "OLD" como {nombre}_OLD, _OLD1… — igual que
                // /documentos/validar-cee. Si el archivado falla, se borra para no dejar
                // dos ficheros homónimos en la carpeta de auditoría. Se busca también con
                // el nombre heredado, o la copia vieja se quedaría al lado de la nueva.
                const nombresPrevios = [copyName];
                const heredado = `${exp.numero_expediente || ''} - ${nombreHeredado(field)}.pdf`.trim();
                if (heredado !== copyName) nombresPrevios.push(heredado);
                for (const nombre of nombresPrevios) {
                    const prevId = await driveService.findFileByName(auditFolderId, nombre);
                    if (!prevId) continue;
                    const archived = await driveService.archiveExistingToOld(auditFolderId, prevId, nombre);
                    if (!archived) await driveService.deleteFile(prevId);
                }
                const copied = await driveService.copyFile(fileId, auditFolderId, copyName);
                if (copied?.link) auditLink = copied.link;
            }
        } catch (copyErr) {
            console.warn('[validar-doc] No se pudo copiar a "10. EXPEDIENTE CAE":', copyErr.message);
        }

        const docsValidados = { ...(docObj.docs_validados || {}), [field]: new Date().toISOString() };
        const docsRechazados = { ...(docObj.docs_rechazados || {}) };
        delete docsRechazados[field];
        const newDoc = { ...docObj, docs_validados: docsValidados, docs_rechazados: docsRechazados };

        // Dar por bueno un documento cuya firma no cuadra es una decisión de una
        // persona, y como tal se escribe: el sello de validación es solo una fecha y
        // dentro de tres meses nadie sabría que se validó sabiéndolo.
        if (firmaForzada) {
            const quien = req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');
            newDoc.historial = [...(Array.isArray(docObj.historial) ? docObj.historial : []), {
                id: `${Date.now()}_firma_forzada_${field}`,
                tipo: 'doc_firma_forzada',
                texto: `${(DOCUMENTO_VALIDABLE_LABELS[field] || field).toUpperCase()}: VALIDADO PESE A QUE SU FIRMA NO CUBRE EL DOCUMENTO — ${firmaForzada.join(' · ')}`,
                campo: field,
                fecha: new Date().toISOString(),
                usuario: quien,
            }];
        }
        const { error: updErr } = await supabase.from('expedientes')
            .update({ documentacion: newDoc, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (updErr) throw updErr;

        res.json({ ok: true, docs_validados: docsValidados, docs_rechazados: docsRechazados, audit_link: auditLink });
    } catch (err) {
        console.error('[validar-doc]', err.message);
        res.status(500).json({ error: 'Error al validar el documento' });
    }
});

// ─── POST /api/expedientes/:id/documentos/validar-cee ─────────────────────────
// Igual que /documentos/validar pero para los documentos del CEE (viven en la
// columna `cee` del expediente, no en `documentacion`): el .XML, el PDF firmado
// (slot "pdf", suffix _fdo.pdf), el Registro (slot "registro") y la Etiqueta
// (slot "etiqueta"), tanto de la fase INICIAL como de la FINAL. Ninguno de ellos
// salvo el PDF lleva firma digital — solo hace falta que exista y sea correcto.
// Copia a "10. EXPEDIENTE CAE" igual que el resto.
// Body: { field: '{inicial|final}_{xml|pdf|registro|etiqueta}' }
// OJO: las etiquetas de inicial_pdf/inicial_registro NO se cambian: son el nombre
// del fichero en la carpeta de auditoría y renombrarlas duplicaría las copias ya
// hechas en expedientes antiguos.
const CEE_VALIDABLE = {
    inicial_xml: { section: 'inicial', slot: 'xml', label: 'CEE Inicial XML', ext: '.xml' },
    inicial_pdf: { section: 'inicial', slot: 'pdf', label: 'CEE Inicial Firmado', ext: '.pdf' },
    inicial_registro: { section: 'inicial', slot: 'registro', label: 'CEE Inicial Registro', ext: '.pdf' },
    inicial_etiqueta: { section: 'inicial', slot: 'etiqueta', label: 'CEE Inicial Etiqueta', ext: '.pdf' },
    final_xml: { section: 'final', slot: 'xml', label: 'CEE Final XML', ext: '.xml' },
    final_pdf: { section: 'final', slot: 'pdf', label: 'CEE Final Firmado', ext: '.pdf' },
    final_registro: { section: 'final', slot: 'registro', label: 'CEE Final Registro', ext: '.pdf' },
    final_etiqueta: { section: 'final', slot: 'etiqueta', label: 'CEE Final Etiqueta', ext: '.pdf' },
};

router.post('/:id/documentos/validar-cee', enforceAuth, async (req, res) => {
    try {
        const field = String(req.body?.field || '').trim();
        const spec = CEE_VALIDABLE[field];
        if (!spec) return res.status(400).json({ error: `field inválido (esperado uno de: ${Object.keys(CEE_VALIDABLE).join(', ')})` });

        const { data: exp, error } = await supabase.from('expedientes').select('*, oportunidades(*)').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const ceeObj = exp.cee || {};
        const link = ceeObj.cee_files?.[spec.section]?.[spec.slot];
        if (!link) return res.status(400).json({ error: 'El documento aún no tiene un fichero que copiar' });

        let auditLink = null;
        try {
            const op = exp.oportunidades;
            let normalizedDatos = op?.datos_calculo || {};
            if (typeof normalizedDatos === 'string') { try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; } }
            const driveFolderId = normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
            const fileId = extractDriveFileId(link);

            if (driveFolderId && fileId) {
                const driveService = require('../services/driveService');
                const auditFolderId = await driveService.getOrCreateSubfolderNormalized(driveFolderId, '10. EXPEDIENTE CAE');
                // La extensión real manda (un .xml copiado como .pdf sería ilegible);
                // si Drive no responde, caemos a la esperada por el slot.
                let ext = spec.ext;
                try {
                    const meta = await driveService.getFileMetadata(fileId);
                    const dotIdx = (meta?.name || '').lastIndexOf('.');
                    if (dotIdx > 0) ext = meta.name.substring(dotIdx);
                } catch { /* nos quedamos con spec.ext */ }
                const copyName = `${exp.numero_expediente || ''} - ${spec.label}${ext}`.trim();
                // Re-validación: la copia anterior NO se borra, se archiva en "OLD"
                // como {nombre}_OLD, _OLD1, _OLD2… (trazabilidad de qué se validó antes).
                // Si el archivado falla, borramos para no dejar dos ficheros homónimos.
                const prevId = await driveService.findFileByName(auditFolderId, copyName);
                if (prevId) {
                    const archived = await driveService.archiveExistingToOld(auditFolderId, prevId, copyName);
                    if (!archived) await driveService.deleteFile(prevId);
                }
                const copied = await driveService.copyFile(fileId, auditFolderId, copyName);
                if (copied?.link) auditLink = copied.link;
            }
        } catch (copyErr) {
            console.warn('[validar-cee] No se pudo copiar a "10. EXPEDIENTE CAE":', copyErr.message);
        }

        // A diferencia de /documentos/validar, aquí NO persistimos docs_validados
        // directamente: el frontend (CeeDocumentsGrid) lo hace vía el mismo flujo de
        // guardado que ya usa para el resto del estado `cee` (onManualUpdate + onSave),
        // para no abrir un segundo camino de escritura sobre esa columna.
        res.json({ ok: true, audit_link: auditLink });
    } catch (err) {
        console.error('[validar-cee]', err.message);
        res.status(500).json({ error: 'Error al validar el documento' });
    }
});

// ─── POST /api/expedientes/:id/documentos/firmar-subir ────────────────────────
// Recibe un PDF ya firmado con certificado electrónico (Autofirma, formato PAdES)
// desde el frontend, lo sube a la carpeta de Drive del documento y deja el enlace
// en documentacion[field] (p. ej. ficha_res060_signed_link para el RES080).
// Body: { field, signedPdfBase64, fileName?, subfolderName? }
const FIRMABLE_FIELDS = new Set(Object.keys(DOCUMENTO_VALIDABLE_LABELS));
router.post('/:id/documentos/firmar-subir', enforceAuth, async (req, res) => {
    try {
        console.log(`[firmar-subir] Petición recibida: exp=${req.params.id} field=${req.body?.field} pdf=${Math.round((req.body?.signedPdfBase64?.length || 0) / 1024)}KB`);
        const field = String(req.body?.field || '').trim();
        const signedPdfBase64 = req.body?.signedPdfBase64;
        const subfolderName = String(req.body?.subfolderName || '6. ANEXOS CAE').trim();

        if (!FIRMABLE_FIELDS.has(field)) {
            return res.status(400).json({ error: `field inválido (esperado uno de: ${[...FIRMABLE_FIELDS].join(', ')})` });
        }
        if (!signedPdfBase64 || typeof signedPdfBase64 !== 'string') {
            return res.status(400).json({ error: 'signedPdfBase64 es obligatorio' });
        }

        const { data: exp, error } = await supabase.from('expedientes').select('*, oportunidades(*)').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const op = exp.oportunidades;
        let datos = op?.datos_calculo || {};
        if (typeof datos === 'string') { try { datos = JSON.parse(datos); } catch (_) { datos = {}; } }
        const driveFolderId = datos?.drive_folder_id || datos?.inputs?.drive_folder_id || exp.drive_folder_id;
        if (!driveFolderId) return res.status(422).json({ error: 'El expediente no tiene carpeta de Drive asociada' });

        const pdfBuffer = Buffer.from(signedPdfBase64, 'base64');
        if (!pdfBuffer.length || pdfBuffer[0] !== 0x25 || pdfBuffer[1] !== 0x50) {
            return res.status(400).json({ error: 'El contenido recibido no es un PDF válido' });
        }

        // ── La firma que acaba de volver de Autofirma tiene que CUBRIR el documento ──
        // Es la lección de la vía del servidor intermedio (ver regla 55 y
        // features/firma/autofirma.js): el PDF volvía alterado por el camino, la
        // pantalla lo daba por firmado, Drive lo guardaba y el daño solo se veía al
        // abrirlo con un lector que valida la firma, semanas después. Aquí no hay
        // escape ni "subirlo igualmente": acabamos de firmarlo nosotros, así que si
        // no cuadra lo que procede es volver a firmar, no archivar una firma inválida.
        const firmas = leerFirmasPdf(pdfBuffer);
        if (firmas.integridad.rota) {
            console.warn(`[firmar-subir] Firma ROTA, no se sube: ${firmas.integridad.problemas.join(' · ')}`);
            return res.status(422).json({
                error: 'El documento firmado ha llegado dañado y no se ha guardado. Vuelve a firmarlo.',
                firma_rota: true,
                problemas: firmas.integridad.problemas,
            });
        }

        const driveService = require('../services/driveService');
        const targetFolderId = await driveService.getOrCreateSubfolder(driveFolderId, subfolderName);

        const baseName = (req.body?.fileName || `${exp.numero_expediente || ''} - ${DOCUMENTO_VALIDABLE_LABELS[field] || field} (FIRMADO)`).trim();
        const safeName = baseName.replace(/[\\/<>:"|?*]/g, '_').replace(/\.pdf$/i, '') + '.pdf';

        // Versiona la firma previa: si ya existe una con el mismo nombre, la MUEVE a la
        // subcarpeta "OLD" (renombrada `_OLD`) en vez de borrarla, para conservar el
        // histórico de firmas (re-firmas / re-generaciones del anexo).
        const prevId = await driveService.findFileByName(targetFolderId, safeName);
        if (prevId) {
            try { await driveService.archiveExistingToOld(targetFolderId, prevId, safeName); }
            catch (_) {}
        }

        const saved = await driveService.saveFileToFolder(targetFolderId, safeName, 'application/pdf', pdfBuffer);
        if (!saved?.link) throw new Error('No se pudo guardar el PDF firmado en Drive');

        // Marca el campo firmado y anula la validación/rechazo previos: el fichero es
        // otro, así que el slot vuelve a ámbar (pendiente de revisar) salvo que lo
        // firmemos nosotros (AUTO_VALIDATE_ON_SIGN, más abajo).
        const docObj = exp.documentacion || {};
        const newDoc = invalidarValidacionDocs(
            { ...docObj, [field]: saved.link },
            field,
            { usuario: req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA'), origen: 'firmada con certificado' }
        );
        // Si Brokergy firma el Anexo de Cesión (contrafirma tras el cliente), marcar
        // la firma de Brokergy como completada.
        if (field === 'anexo_cesion_signed_link') newDoc.cesion_firmado_brokergy = true;

        // Auto-validación (verde) + copia a auditoría "10. EXPEDIENTE CAE" en el mismo
        // paso, igual que /documentos/validar.
        let auditLink = null;
        const autoValidated = AUTO_VALIDATE_ON_SIGN.has(field);
        if (autoValidated) {
            newDoc.docs_validados = { ...(newDoc.docs_validados || {}), [field]: new Date().toISOString() };
            try {
                const auditFolderId = await driveService.getOrCreateSubfolderNormalized(driveFolderId, '10. EXPEDIENTE CAE');
                const baseLabel = DOCUMENTO_VALIDABLE_LABELS[field] || field.replace(/_/g, ' ');
                const copyName = `${exp.numero_expediente || ''} - ${baseLabel}.pdf`.trim();
                // La copia anterior se archiva en OLD (no se pierde la versión validada
                // previa), y la nueva la sustituye — igual que /documentos/validar.
                const prevAudit = await driveService.findFileByName(auditFolderId, copyName);
                if (prevAudit) {
                    try {
                        const archived = await driveService.archiveExistingToOld(auditFolderId, prevAudit, copyName);
                        if (!archived) await driveService.deleteFile(prevAudit);
                    } catch (_) { try { await driveService.deleteFile(prevAudit); } catch (__) {} }
                }
                const copied = await driveService.copyFile(saved.id, auditFolderId, copyName);
                if (copied?.link) auditLink = copied.link;
            } catch (copyErr) {
                console.warn('[firmar-subir] No se pudo copiar a "10. EXPEDIENTE CAE":', copyErr.message);
            }
        }

        const { error: updErr } = await supabase.from('expedientes')
            .update({ documentacion: newDoc, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (updErr) throw updErr;

        console.log(`[firmar-subir] Exp ${exp.numero_expediente}: ${field} firmado → ${saved.link}${autoValidated ? ' (validado + auditoría)' : ''}`);
        res.json({ ok: true, field, signed_link: saved.link, validated: autoValidated, audit_link: auditLink });
    } catch (err) {
        console.error('[firmar-subir]', err.message);
        res.status(500).json({ error: 'Error al subir el PDF firmado', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/documentos/cesion-manuscrita ───────────────────
// Monta y sube el Anexo de Cesión firmado A MANO desde la app, igual que ya hacía
// la página pública /firmar-anexos: [escaneo firmado] + [DNI del cliente, las dos
// caras en UNA página] + [DNI del representante de Brokergy como ÚLTIMA página].
//
// Por qué existe: cuando el cliente devuelve el anexo por correo/en mano, el escaneo
// se subía al slot TAL CUAL y quedaba un anexo manuscrito sin identificar a las dos
// partes — el mismo documento que por el enlace público salía completo. El montaje es
// fuente única (utils/dniAnexo.js), así que los dos caminos producen el MISMO PDF.
//
// El DNI del cliente no se pide dos veces: si el expediente ya tiene la página montada
// (`documentacion.dni_link`, típico de un cliente que ya subió el DNI por el enlace),
// se reutiliza y basta con soltar el escaneo. Subir caras nuevas manda sobre ella.
//
// Multipart: cesion (obligatorio) · dni_frontal · dni_trasero (imágenes)
//            · dni_frontal_{i} · dni_trasero_{i} (i = 1..4): VARIOS CEDENTES, el DNI
//              de cada uno de los demás que firman (logic/cedentes.js)
const cesionUpload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 30 * 1024 * 1024, files: 11 },
});

router.post('/:id/documentos/cesion-manuscrita', enforceAuth, (req, res, next) => {
    cesionUpload.fields([
        { name: 'cesion', maxCount: 1 },
        { name: 'dni_frontal', maxCount: 1 },
        { name: 'dni_trasero', maxCount: 1 },
        ...[1, 2, 3, 4].flatMap(i => [
            { name: `dni_frontal_${i}`, maxCount: 1 },
            { name: `dni_trasero_${i}`, maxCount: 1 },
        ]),
    ])(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Algún fichero supera los 30 MB.' });
            console.error('[cesion-manuscrita] multer:', err.message);
            return res.status(400).json({ error: 'No se pudieron procesar los ficheros.' });
        }
        next();
    });
}, async (req, res) => {
    try {
        const cesionFile = req.files?.cesion?.[0];
        const frontFile = req.files?.dni_frontal?.[0] || null;
        const backFile = req.files?.dni_trasero?.[0] || null;
        if (!cesionFile) return res.status(400).json({ error: 'Falta el Anexo de Cesión firmado (campo "cesion").' });
        if ((frontFile && !backFile) || (!frontFile && backFile)) {
            return res.status(400).json({ error: 'El DNI se anexa por las DOS caras: faltan la delantera o la trasera.' });
        }

        // OJO: `expedientes` NO tiene columna drive_folder_id (la carpeta vive en
        // oportunidades.datos_calculo). Nombrarla aquí hacía que PostgREST devolviera
        // error y la ruta respondiera "Expediente no encontrado" en TODOS los casos.
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion, oportunidades!oportunidad_id(datos_calculo), clientes!cliente_id(nombre_razon_social, apellidos, dni, es_empresa, representante_nombre, representante_apellidos, representante_dni, numero_cuenta, copropietarios)')
            .eq('id', req.params.id)
            .maybeSingle();
        if (error) {
            console.error('[cesion-manuscrita] select:', error.message);
            return res.status(500).json({ error: 'No se pudo leer el expediente', details: error.message });
        }
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        let datos = exp.oportunidades?.datos_calculo || {};
        if (typeof datos === 'string') { try { datos = JSON.parse(datos); } catch (_) { datos = {}; } }
        const driveFolderId = datos?.drive_folder_id || datos?.inputs?.drive_folder_id;
        if (!driveFolderId) return res.status(422).json({ error: 'El expediente no tiene carpeta de Drive asociada' });

        const driveService = require('../services/driveService');
        const { buildCesionManuscrita } = require('../utils/dniAnexo');
        const docObj = exp.documentacion || {};
        const numexpte = exp.numero_expediente || exp.id;

        // DNI que ya tuviera el expediente: se baja de Drive solo si no llegan caras
        // nuevas (una petición menos en el caso rápido, que es el habitual).
        // `dni_link` es la página con las dos caras; los expedientes antiguos guardaron
        // las caras SUELTAS (`dni_frontal_link` / `dni_trasero_link`) y ahí se
        // concatenan las dos — el objetivo es no volver a pedir un DNI que ya tenemos.
        const bajarDrive = async (link) => {
            const id = link && extractDriveFileId(link);
            if (!id) return null;
            const buf = await driveService.getFileContent(id);
            return buf?.length ? Buffer.from(buf) : null;
        };
        let dniPdfPrevio = null;
        if (!frontFile) {
            try {
                if (docObj.dni_link) {
                    dniPdfPrevio = await bajarDrive(docObj.dni_link);
                } else if (docObj.dni_frontal_link && docObj.dni_trasero_link) {
                    const { mergePdfs } = require('../utils/dniAnexo');
                    const [f, b] = await Promise.all([bajarDrive(docObj.dni_frontal_link), bajarDrive(docObj.dni_trasero_link)]);
                    if (f && b) dniPdfPrevio = await mergePdfs(f, [b]);
                }
            } catch (e) { console.warn('[cesion-manuscrita] DNI previo no descargable:', e.message); }
        }

        // VARIOS CEDENTES: el DNI de cada uno de los demás que firman. Las caras que
        // lleguen mandan; si no, la página que ya tuviera el expediente (dni_{n}_link).
        const { dniTwoSidesOnePage } = require('../utils/dniAnexo');
        let cedentes = [];
        try {
            const mod = await import(require('url').pathToFileURL(require('path').join(__dirname, '../../frontend/src/features/expedientes/logic/cedentes.js')).href);
            cedentes = mod.cedentesDe(exp.clientes || {});
        } catch (e) { console.warn('[cesion-manuscrita] cedentes:', e.message); }
        const dnisExtra = [];
        const paginasExtraNuevas = [];
        for (let i = 1; i < cedentes.length; i++) {
            const f = req.files?.[`dni_frontal_${i}`]?.[0] || null;
            const b = req.files?.[`dni_trasero_${i}`]?.[0] || null;
            let pdfI = null;
            if (f && b) {
                pdfI = await dniTwoSidesOnePage(f.buffer, b.buffer);
                paginasExtraNuevas.push({ i, pdf: pdfI });
            } else if (docObj[`dni_${i + 1}_link`]) {
                try { pdfI = await bajarDrive(docObj[`dni_${i + 1}_link`]); }
                catch (e) { console.warn(`[cesion-manuscrita] DNI ${i + 1} previo no descargable:`, e.message); }
            }
            dnisExtra.push({ nombre: cedentes[i].nombre, pdf: pdfI });
        }

        const { pdf, dniPage, incluidos, faltan } = await buildCesionManuscrita(
            cesionFile.buffer,
            cesionFile.mimetype,
            { dniFront: frontFile?.buffer, dniBack: backFile?.buffer, dniPdf: dniPdfPrevio, dnisExtra },
        );

        const subfolderId = await driveService.getOrCreateSubfolder(driveFolderId, '6. ANEXOS CAE');
        // El anexo anterior se ARCHIVA en OLD, no se borra (mismo versionado que el
        // resto de firmados): si esta subida corrige una que rechazamos, la mala queda.
        const guardar = async (name, buffer) => {
            const prev = await driveService.findFileByName(subfolderId, name);
            if (prev) {
                try { await driveService.archiveExistingToOld(subfolderId, prev, name); }
                catch (e) { console.warn('[cesion-manuscrita] no se pudo archivar el previo:', e.message); }
            }
            const saved = await driveService.saveFileToFolder(subfolderId, name, 'application/pdf', buffer);
            if (saved?.id) { try { await driveService.setFolderPublic(saved.id, 'reader'); } catch (e) {} }
            return saved;
        };

        const saved = await guardar(`${numexpte} - Anexo Cesión ahorro_fdo.pdf`, pdf);
        if (!saved?.link) throw new Error('No se pudo guardar el anexo montado en Drive');

        // La página de DNI recién montada se guarda aparte: es la que reutilizarán las
        // siguientes subidas (y la que ya usaba el flujo público).
        let dniLink = docObj.dni_link || null;
        if (dniPage) {
            const savedDni = await guardar(`${numexpte} - DNI.pdf`, dniPage);
            if (savedDni?.link) dniLink = savedDni.link;
        }
        const dnisExtraLinks = {};
        for (const { i, pdf: p } of paginasExtraNuevas) {
            const s = await guardar(`${numexpte} - DNI ${i + 1}.pdf`, p);
            if (s?.link) dnisExtraLinks[`dni_${i + 1}_link`] = s.link;
        }

        const usuario = req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');
        let newDoc = invalidarValidacionDocs(
            {
                ...docObj,
                anexo_cesion_signed_link: saved.link,
                anexo_cesion_firma_tipo: 'manuscrita',
                // El escaneo ya lleva las dos firmas físicas: no falta contrafirma digital.
                cesion_firmado_brokergy: true,
                ...(dniLink ? { dni_link: dniLink } : {}),
                ...dnisExtraLinks,
            },
            'anexo_cesion_signed_link',
            { usuario, origen: 'firma manuscrita montada desde la app' },
        );
        const historial = Array.isArray(newDoc.historial) ? [...newDoc.historial] : [];
        historial.push({
            id: `${Date.now()}_cesion_manuscrita`,
            tipo: 'doc_montado',
            texto: `Anexo de Cesión manuscrito montado y subido: ${incluidos.join(' + ')}`
                + (faltan.length ? ` · SIN: ${faltan.join(', ')}` : ''),
            campo: 'anexo_cesion_signed_link',
            fecha: new Date().toISOString(),
            usuario,
        });
        newDoc = { ...newDoc, historial };

        const { error: updErr } = await supabase.from('expedientes')
            .update({ documentacion: newDoc, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (updErr) throw updErr;

        res.json({
            ok: true,
            signed_link: saved.link,
            dni_link: dniLink,
            incluidos,
            faltan,
            documentacion: newDoc,
        });
        // Si contesta una INEXACTITUD abierta, va solo a su E{n} y al requerimiento.
        setImmediate(() => require('../services/inexactitudesLote')
            .colocarCorregidosExpediente(req.params.id, ['anexo_cesion_signed_link'], { usuario }).catch(() => {}));
    } catch (err) {
        console.error('[cesion-manuscrita]', err.message);
        res.status(500).json({ error: 'No se pudo montar el Anexo de Cesión', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/documento-b64/:field ────────────────────────────
// Devuelve en base64 el PDF actual de un documento (por su campo en documentacion)
// para firmarlo con certificado desde la app (p. ej. Brokergy contrafirma el Anexo
// de Cesión ya firmado por el cliente). Si el campo no tiene fichero, 404.
router.get('/:id/documento-b64/:field', enforceAuth, async (req, res) => {
    try {
        const field = String(req.params.field || '').trim();
        if (!FIRMABLE_FIELDS.has(field) && !field.endsWith('_drive_link')) {
            return res.status(400).json({ error: 'field no permitido' });
        }
        const { data: exp, error } = await supabase.from('expedientes').select('documentacion').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const link = (exp.documentacion || {})[field];
        if (!link) return res.status(404).json({ error: 'El documento no existe todavía' });
        const fileId = extractDriveFileId(link);
        if (!fileId) return res.status(422).json({ error: 'Enlace de Drive no válido' });
        const { getFileContent } = require('../services/driveService');
        const buf = await getFileContent(fileId);
        if (!buf || !buf.length) return res.status(502).json({ error: 'No se pudo descargar el documento' });
        res.json({ pdf: Buffer.from(buf).toString('base64') });
    } catch (err) {
        console.error('[documento-b64]', err.message);
        res.status(500).json({ error: 'Error al obtener el documento' });
    }
});

// ─── POST /api/expedientes/:id/anexo-fotografico/generar ──────────────────────
// Genera el Anexo Fotográfico DESDE las fotos ya nombradas por slot en Drive
// ("12. DOCUMENTOS PARA CEE"), lo guarda en "6. ANEXOS CAE" y deja el enlace en
// documentacion.anexo_fotografico_drive_link. Pensado para el flujo AUTOMÁTICO
// (skill de Cowork vía herramienta MCP) y también accesible por el equipo interno.
//
// Guard: sesión interna (ADMIN/CERTIFICADOR/TRABAJADOR) O la clave interna
// compartida con el servidor MCP. `internalKeyOrAuth` se define arriba (junto al
// guard global del módulo), porque estas rutas lo referencian antes de este punto.
//
// El MODAL del anexo usa esta misma ruta para descargar / firmar / guardar en Drive
// (body: { devolverPdf, guardarEnDrive, photoSizes, recortes }). Antes subía el HTML
// con todas las fotos en base64 y con expedientes grandes daba 413 (64 MB > 50 MB).
// Sin body, el comportamiento es el de siempre: generar y archivar (lo que usa el MCP).
router.post('/:id/anexo-fotografico/generar', internalKeyOrAuth, async (req, res) => {
    try {
        const { devolverPdf, guardarEnDrive, photoSizes, recortes } = req.body || {};
        const result = await anexoFotograficoService.generateAndSaveAnexo(req.params.id, {
            devolverPdf: devolverPdf === true,
            guardarEnDrive: guardarEnDrive !== false,
            photoSizes: photoSizes || {},
            recortes: recortes || {},
        });
        if (!result.ok) return res.status(422).json(result);

        // El PDF se devuelve BINARIO, no en base64 dentro del JSON: un anexo de 67
        // fotos son 20 MB, que en base64 se convierten en 27 MB de texto y obligan al
        // navegador a parsear ese JSON y decodificarlo entero en memoria. Los datos
        // que acompañan al documento viajan en cabeceras.
        if (result.pdfBuffer) {
            res.set({
                'Content-Type': 'application/pdf',
                'Content-Length': result.pdfBuffer.length,
                'X-Num-Photos': String(result.numPhotos ?? ''),
                'X-Num-Actuaciones': String(result.numActuaciones ?? ''),
                'X-Drive-Link': result.link || '',
                // Sin esto el navegador no ve las X-* (petición de distinto origen en dev).
                'Access-Control-Expose-Headers': 'X-Num-Photos, X-Num-Actuaciones, X-Drive-Link',
            });
            return res.send(result.pdfBuffer);
        }
        res.json(result);
    } catch (e) {
        console.error('[anexo-fotografico/generar]', e);
        res.status(500).json({ ok: false, message: 'Error interno al generar el anexo fotográfico', error: e.message });
    }
});

// ─── PUT /api/expedientes/:id/anexo-fotografico/config ────────────────────────
// Ajustes del Anexo Fotográfico que NO son ficheros:
//   · `comentarios` { <SLOT>: 'texto' } — explicación de un concepto; se imprime
//     bajo la banda de su fase, y solo si tiene texto.
//   · `excluidas`   [ 'FOTO_X_1.jpg', … ] — fotos que NO entran en el documento.
//     La foto SIGUE en Drive: es documentación del expediente, solo se omite aquí.
//   · `orden`       { <SLOT>: ['FOTO_X_3.jpg', 'FOTO_X_1.jpg', …] } — orden manual
//     de las fotos dentro de un concepto. El orden de las filas ES el orden del PDF.
//   · `tamanos`     { 'FOTO_X_1.jpg': 60, … } — tamaño de la foto en el PDF (30–99 %;
//     sin entrada = 100 %). Antes vivía solo en el modal y se perdía al reabrirlo.
// Viven en `documentacion` para que el PDF salga igual por el modal y por el MCP.
// Escritura acotada: relee `documentacion` y toca SOLO estas dos claves, así un
// guardado en paralelo del detalle del expediente no las pisa ni las borra.
// GET: los ajustes VIGENTES en BD. El modal los relee al abrirse en vez de fiarse
// del objeto `expediente` que el frontend tiene en memoria: ese se cargó al entrar
// en el expediente y no se entera de lo que guardó el propio anexo, así que las
// fotos quitadas "reaparecían" y el orden y los comentarios se veían vacíos.
router.get('/:id/anexo-fotografico/config', staffOnly, async (req, res) => {
    try {
        const { data: exp, error } = await supabase
            .from('expedientes').select('documentacion').eq('id', req.params.id).maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const doc = exp.documentacion || {};
        res.json({
            comentarios: doc.anexo_comentarios || {},
            excluidas: doc.anexo_excluidas || [],
            orden: doc.anexo_orden || {},
            tamanos: doc.anexo_tamanos || {},
        });
    } catch (e) {
        console.error('[anexo-fotografico/config GET]', e);
        res.status(500).json({ error: 'No se pudieron leer los ajustes del anexo' });
    }
});

router.put('/:id/anexo-fotografico/config', staffOnly, async (req, res) => {
    try {
        const { comentarios, excluidas, orden, tamanos } = req.body || {};
        const { data: exp, error } = await supabase
            .from('expedientes').select('documentacion').eq('id', req.params.id).maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const docObj = exp.documentacion || {};
        if (comentarios !== undefined) {
            // Se descartan los vacíos: un comentario borrado no debe dejar rastro
            // (si no, el bloque se imprimiría con una caja vacía).
            docObj.anexo_comentarios = Object.fromEntries(
                Object.entries(comentarios || {})
                    .map(([k, v]) => [k, String(v ?? '').trim()])
                    .filter(([, v]) => v)
            );
        }
        if (excluidas !== undefined) {
            docObj.anexo_excluidas = [...new Set((excluidas || []).filter(Boolean).map(String))];
        }
        if (orden !== undefined) {
            docObj.anexo_orden = Object.fromEntries(
                Object.entries(orden || {})
                    .map(([slot, lista]) => [slot, [...new Set((lista || []).filter(Boolean).map(String))]])
                    .filter(([, lista]) => lista.length)
            );
        }
        if (tamanos !== undefined) {
            // Solo números de 30 a 99: el 100 es el de siempre y no deja rastro.
            docObj.anexo_tamanos = Object.fromEntries(
                Object.entries(tamanos || {})
                    .map(([nombre, pct]) => [String(nombre), Math.round(Number(pct))])
                    .filter(([nombre, pct]) => nombre && Number.isFinite(pct) && pct >= 30 && pct < 100)
            );
        }

        const { error: upErr } = await supabase
            .from('expedientes')
            .update({ documentacion: docObj, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (upErr) throw upErr;

        res.json({
            success: true,
            comentarios: docObj.anexo_comentarios || {},
            excluidas: docObj.anexo_excluidas || [],
            orden: docObj.anexo_orden || {},
            tamanos: docObj.anexo_tamanos || {},
        });
    } catch (e) {
        console.error('[anexo-fotografico/config]', e);
        res.status(500).json({ error: 'No se pudieron guardar los ajustes del anexo' });
    }
});

// ─── GET /api/expedientes/:id/anexo-fotografico/estado ─────────────────────────
// Estado ligero (sin descargar imágenes): qué slots de foto espera el expediente
// según sus actuaciones, cuáles ya tienen fotos en "12. DOCUMENTOS PARA CEE" y
// cuáles faltan. Orienta a la skill sobre con qué nombre renombrar cada foto.
router.get('/:id/anexo-fotografico/estado', internalKeyOrAuth, async (req, res) => {
    try {
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion, oportunidad_id')
            .eq('id', req.params.id)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ ok: false, message: 'Expediente no encontrado' });

        const { data: op } = exp.oportunidad_id
            ? await supabase.from('oportunidades').select('id, datos_calculo').eq('id', exp.oportunidad_id).maybeSingle()
            : { data: null };

        // Mismo saneado de alcance que la generación: la Envolvente del RES080
        // habilita sus apartados de foto antes de decir qué falta. Si no, la skill
        // recibiría una lista de slots que no incluye ventanas/cubierta/fachada.
        const dc = await anexoFotograficoService.syncEnvolventeAndReload(exp, op);
        const status = await anexoFotograficoService.getAnexoStatus(dc);
        res.json({
            ok: true,
            numero_expediente: exp.numero_expediente,
            anexo_link_actual: exp.documentacion?.anexo_fotografico_drive_link || null,
            ...status,
        });
    } catch (e) {
        console.error('[anexo-fotografico/estado]', e);
        res.status(500).json({ ok: false, message: 'Error interno', error: e.message });
    }
});

// ─── POST /api/expedientes/:id/hitos/aclaracion-ia ───────────────────────────
// Redacta con la IA la «Aclaración sobre las fechas» que se imprime en el CIFO
// (bloque «Hitos de la actuación»). NO guarda: devuelve el texto al popup, donde
// una persona lo lee y decide. Lee del expediente solo lo que hace falta —la
// documentación y las fechas de visita y firma de los dos CEE, por ruta JSON:
// `cee` entero trae los XML de los certificados (regla 22)— y aplica encima lo
// que el popup tiene marcado sin guardar (qué facturas no abren la actuación y
// las fechas fijadas a mano). Ver services/aclaracionFechasService.js.
// staffOnly: es una llamada de pago y el texto va a un documento firmado.
router.post('/:id/hitos/aclaracion-ia', staffOnly, async (req, res) => {
    try {
        const { data: row, error } = await supabase.from('expedientes')
            .select(`id, numero_expediente, documentacion,
                vis_ini:cee->>fecha_visita_cee_inicial, fir_ini:cee->>fecha_firma_cee_inicial,
                vis_fin:cee->>fecha_visita_cee_final, fir_fin:cee->>fecha_firma_cee_final,
                xvis_ini:cee->cee_inicial->>fechaVisita, xfir_ini:cee->cee_inicial->>fechaFirma,
                xvis_fin:cee->cee_final->>fechaVisita, xfir_fin:cee->cee_final->>fechaFirma`)
            .eq('id', req.params.id).maybeSingle();
        if (error) throw error;
        if (!row) return res.status(404).json({ error: 'Expediente no encontrado' });
        const expediente = {
            id: row.id, numero_expediente: row.numero_expediente,
            documentacion: row.documentacion || {},
            cee: {
                fecha_visita_cee_inicial: row.vis_ini, fecha_firma_cee_inicial: row.fir_ini,
                fecha_visita_cee_final: row.vis_fin, fecha_firma_cee_final: row.fir_fin,
                cee_inicial: { fechaVisita: row.xvis_ini, fechaFirma: row.xfir_ini },
                cee_final: { fechaVisita: row.xvis_fin, fechaFirma: row.xfir_fin },
            },
        };
        const { redactar } = require('../services/aclaracionFechasService');
        const r = await redactar({ expediente, borrador: req.body?.borrador || {}, contexto: req.body?.contexto || '' });
        res.json(r);
    } catch (e) {
        console.error('[hitos/aclaracion-ia]', e);
        res.status(500).json({ error: e.message || 'No se pudo redactar la aclaración' });
    }
});

// ─── POST /api/expedientes/:id/cifo/generar ──────────────────────────────────
// Genera el Certificado CIFO (RES060/RES093/TER100/TER173) con el MISMO builder que el modal
// (features/expedientes/logic/cifoDoc.js), fusiona las fichas técnicas, lo guarda
// en "6. ANEXOS CAE" y enlaza documentacion.cert_cifo_drive_link. Registra
// incidencias LEVE por lo que falte (y GRAVE, sin generar, si es imposible).
// Flujo AUTOMÁTICO (skill de Cowork vía MCP) y también accesible por el equipo.
router.post('/:id/cifo/generar', internalKeyOrAuth, async (req, res) => {
    try {
        const force = req.body?.force === true;
        const result = await cifoService.generarCifo(req.params.id, { force });
        if (!result.ok) return res.status(422).json(result);
        res.json(result);
    } catch (e) {
        console.error('[cifo/generar]', e);
        res.status(500).json({ ok: false, message: 'Error interno al generar el CIFO', error: e.message });
    }
});

// ─── GET /api/expedientes/:id/cifo/estado ─────────────────────────────────────
// Estado del CIFO: tipología, si puede generarse, qué falta (bloqueante) y avisos.
router.get('/:id/cifo/estado', internalKeyOrAuth, async (req, res) => {
    try {
        const result = await cifoService.getEstadoCifo(req.params.id);
        if (!result.ok && result.message && !result.tipologia) return res.status(404).json(result);
        res.json(result);
    } catch (e) {
        console.error('[cifo/estado]', e);
        res.status(500).json({ ok: false, message: 'Error interno', error: e.message });
    }
});

// ─── POST /api/expedientes/:id/justificante ───────────────────────────────────
// Sube el justificante de titularidad bancaria desde admin (barrido o ficha de
// cliente). Escribe EXACTAMENTE donde la subida pública del cliente: carpeta raíz
// del expediente en Drive (justificante de titularidad bancaria.pdf) y el campo
// documentacion.justificante_titularidad_link. Acepta PDF o imagen (base64).
// Además lo LEE (justificanteOcrService, 1ª página, ~0,0003 €): si la ficha no
// tiene IBAN lo rellena, y si lo tiene comprueba número y titular
// (utils/justificanteBancario.js). La comprobación AVISA, nunca bloquea la subida.
router.post('/:id/justificante', enforceAuth, async (req, res) => {
    try {
        const { base64, mimeType, cliente: clienteForm } = req.body;
        if (!base64 || String(base64).trim() === '') return res.status(400).json({ error: 'Archivo requerido' });
        const { data: exp, error } = await supabase.from('expedientes').select('id, oportunidad_id, cliente_id').eq('id', req.params.id).maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { data: op } = await supabase.from('oportunidades').select('drive_folder_id:datos_calculo->>drive_folder_id, drive_folder_id_in:datos_calculo->inputs->>drive_folder_id').eq('id', exp.oportunidad_id).single();
        const driveFolderId = op?.drive_folder_id || op?.drive_folder_id_in;
        if (!driveFolderId) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });
        // Mismo camino que la ficha del cliente (services/justificanteCliente.js).
        const { subirJustificante } = require('../services/justificanteCliente');
        const r = await subirJustificante({
            driveFolderId, expedientes: [exp], clienteId: exp.cliente_id,
            base64, mimeType, clienteForm, usuario: req.user?.email || null,
        });
        res.json({ success: true, ...r });
    } catch (e) {
        console.error('[justificante upload] Error:', e);
        res.status(e.status || 500).json({ error: 'Error al subir el justificante', message: e.message });
    }
});

const expedienteService = require('../services/expedienteService');

// ─── POST /api/expedientes/:id/comunicar-cee-inicial ──────────────────────────
// Envía un mensaje automático al cliente informando de la presentación del CEE Inicial
router.post('/:id/comunicar-cee-inicial', enforceAuth, async (req, res) => {
    // Esta ruta ha sido desactivada en favor del endpoint manual /notify-registration.
    // Se mantiene como placeholder para no romper posibles disparadores externos (webhooks).
    console.log(`[Deprecation] Intento de llamada a comunicar-cee-inicial para expediente ${req.params.id}. Ignorado.`);
    res.json({ success: true, message: 'Endpoint deprecado. Use /notify-registration en su lugar.' });
});

// ─── POST /api/expedientes/:id/notify-registration ────────────────────────────
// Envía notificaciones manuales (seleccionadas por el usuario) al registrar un CEE
router.post('/:id/notify-registration', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;
        // `notifyStaff`: copia del aviso de "registro presentado" al staff. El PUT ya
        // NO lo manda cuando el registro lo sube un admin desde el panel (`notify_staff:
        // false`), así que la decisión es de este popup: si el admin pulsa "Enviar
        // notificaciones", se queda constancia en el buzón; si pulsa "Omitir", no llega
        // nada a nadie — que era justo la queja.
        const { target, type, channels = ['email', 'whatsapp'], notifyStaff = false } = req.body;

        const sendEmail = channels.includes('email');
        const sendWA = channels.includes('whatsapp');

        const { data: exp, error: expErr } = await supabase.from('expedientes').select('*').eq('id', id).single();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const [{ data: cli }, { data: op }] = await Promise.all([
            supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).single(),
            supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).single()
        ]);

        if (!cli || !op) return res.status(404).json({ error: 'Datos de cliente u oportunidad no encontrados' });

        const numExp = (exp.numero_expediente || op.id_oportunidad || '—').trim();
        // Se saluda a quien RECIBE el mensaje, no siempre al titular.
        const clienteName = nombreParaSaludo(cli);
        const clienteFull = `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim();
        const ubicacion = `${cli.direccion || ''} - ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})`.trim();
        // Enlace UNIFICADO de subida de fotos/docs (/subir-docs/:uuid?token=)
        const uploadLink = await reformaUploadService.ensureUploadLink(op.id);
        const labelType = type === 'final' ? 'Final' : 'Inicial';

        // Las fotos: SOLO lo que falta de la obra, como en el aviso automático
        // (ceeRegistradoAviso.bloqueFotos). Al cliente en lenguaje de casa; al
        // instalador, con las facturas y su enlace.
        const pend = type === 'final' ? null : await ceeRegistradoAviso.pendientesObra(op.id);
        const linkFotos = pend?.link || uploadLink;
        const fotos = (para, wa) => ceeRegistradoAviso.bloqueFotos(pend, {
            para, wa, link: para === 'instalador' ? ceeRegistradoAviso.enlaceInstalador(linkFotos) : linkFotos,
        }).texto;
        const photoTextEmail = fotos('cliente', false);
        const photoTextWA = fotos('cliente', true);
        const photoTextEmailInst = fotos('instalador', false);
        const photoTextWAInst = fotos('instalador', true);

        const closingTextEmail = `Una vez finalizada la obra, debes comunicárnoslo por aquí para proceder con el CEE Final y el resto de la documentación.\n\n¡Muchas gracias!\nBROKERGY — Ingeniería Energética`;
        const closingTextWA = `Una vez finalizada la obra, debes comunicárnoslo por aquí para proceder con el CEE Final y el resto de la documentación.\n\n¡Muchas gracias!\n*BROKERGY — Ingeniería Energética*`;

        // ─── NOTIFICACIÓN AL CLIENTE ───────────────────────────────────────────
        if (target === 'CLIENTE' || target === 'AMBOS') {
            const subject = `Certificado de Eficiencia Energética ${labelType} presentado - Expediente ${numExp}`;
            
            // Quien lo lee: el titular, o su persona de contacto (a veces el partner).
            const av = avisoCliente(cli);
            const delExpTxt = av.tercero ? `del expediente ${numExp} de ${av.titular}` : `de tu expediente ${numExp}`;
            const pasos = av.tercero ? 'del expediente' : 'de tu expediente';
            // Email (Normal) — al del contacto si tiene el desvío, no al del titular.
            if (sendEmail && av.email) {
                const intro = `¡Hola ${clienteName}!\n\nTe escribimos para comunicarte que ya ha sido presentado el Certificado de Eficiencia Energética ${labelType} ${delExpTxt}.`;
                const body = type === 'inicial'
                    ? `${intro}\n\n${photoTextEmail}\n\n${closingTextEmail}`
                    : `${intro}\n\nYa se puede proceder con los siguientes pasos ${pasos}.\n\n¡Muchas gracias!\nBROKERGY — Ingeniería Energética`;
                await emailService.sendMail({ to: av.email, subject, text: body }).catch(e => console.error('Error Email Cliente:', e.message));
            }

            // WhatsApp (Negritas)
            const cliWaPhone = (cli.notificaciones_contacto_activas && cli.persona_contacto_tlf) ? cli.persona_contacto_tlf : cli.tlf;
            if (sendWA && cliWaPhone && whatsappService) {
                const waIntro = `¡Hola *${clienteName}*!\n\nTe escribimos para comunicarte que ya ha sido presentado el *Certificado de Eficiencia Energética ${labelType.toUpperCase()}* ${av.tercero ? `del expediente *${numExp}* de *${av.titular}*` : `de tu expediente *${numExp}*`}.`;
                const waBody = type === 'inicial'
                    ? `${waIntro}\n\n${photoTextWA}\n\n${closingTextWA}`
                    : `${waIntro}\n\nYa se puede proceder con los siguientes pasos ${pasos}.\n\n¡Muchas gracias!\n*BROKERGY — Ingeniería Energética*`;
                await whatsappService.sendText(cliWaPhone, waBody).catch(e => console.error('Error WA Cliente:', e.message));
            }
        }

        // ─── NOTIFICACIÓN AL PARTNER ───────────────────────────────────────────
        if (target === 'PARTNER' || target === 'AMBOS') {
            if (op.prescriptor_id) {
                const { data: partner } = await supabase.from('prescriptores').select('*').eq('id_empresa', op.prescriptor_id).maybeSingle();
                if (partner) {
                    // Lista de destinatarios: los contactos COMERCIALES del partner, todos
                    // (el CEE registrado es asunto comercial, como en ceeRegistradoAviso),
                    // o solo el comercial de ESTA obra si la oportunidad lo tiene marcado.
                    const targets = partnerNotifyTargets(conComercialDeObra(partner, op), 'comercial');
                    console.log(`[Notify] Partner ${partner.id_empresa} → ${targets.length} destinatario(s)`,
                        targets.map(t => ({ email: t.email, tlf: t.tlf })));

                    const partnerSubject = `${numExp} - ${clienteFull} · CEE ${labelType.toUpperCase()} Presentado`;

                    for (const c of targets) {
                        const partnerName = (c.nombre || partner.acronimo || partner.razon_social || 'Partner').trim();

                        // Email (Normal)
                        if (sendEmail && c.email) {
                            const intro = `¡Hola ${partnerName}!\n\nTe informamos que ya se ha presentado el Certificado de Eficiencia Energética ${labelType} de tu cliente:`;
                            const info = `Cliente: ${clienteFull}\nDirección: ${ubicacion}\nExpediente: ${numExp}`;
                            const body = type === 'inicial'
                                ? `${intro}\n\n${info}\n\n${photoTextEmailInst}\n\n${closingTextEmail}`
                                : `${intro}\n\n${info}\n\nEl proceso continúa según lo previsto.\n\n¡Muchas gracias!\nBROKERGY — Ingeniería Energética`;
                            await emailService.sendMail({ to: c.email, subject: partnerSubject, text: body }).catch(e => console.error('Error Email Partner:', e.message));
                        }

                        // WhatsApp (Negritas)
                        if (sendWA && c.tlf && whatsappService) {
                            const waIntro = `¡Hola *${partnerName}*!\n\nTe informamos que ya se ha presentado el *Certificado de Eficiencia Energética ${labelType.toUpperCase()}* de tu cliente:`;
                            const waInfo = `*Cliente:* *${clienteFull}*\n*Dirección:* ${ubicacion}\n*Expediente:* ${numExp}`;
                            const waBody = type === 'inicial'
                                ? `${waIntro}\n\n${waInfo}\n\n${photoTextWAInst}\n\n${closingTextWA}`
                                : `${waIntro}\n\n${waInfo}\n\nEl proceso continúa según lo previsto.\n\n¡Muchas gracias!\n*BROKERGY — Ingeniería Energética*`;
                            await whatsappService.sendText(c.tlf, waBody).catch(e => console.error('Error WA Partner:', e.message));
                        }
                    }
                }
            }
        }

        // ─── COPIA AL STAFF ────────────────────────────────────────────────────
        // Sin `notifyClientLink`: el cliente acaba de ser avisado desde aquí, ofrecer
        // el botón de "Notificar al Cliente" solo invitaría a duplicar el aviso.
        if (notifyStaff) {
            const certNombre = await getCertificadorNombre(exp).catch(() => '');
            await emailService.sendCeeRegistradoStaffEmail(
                'franciscojavier.moya.s2e2@gmail.com', false, numExp, clienteFull, ubicacion,
                certNombre, `CEE ${labelType.toUpperCase()}`, `https://app.brokergy.es/expedientes/${id}`
            ).catch(e => console.error('[notify-registration] Email Staff:', e.message));
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error notify-registration:', err);
        res.status(500).json({ error: 'Error al enviar notificaciones' });
    }
});

// ─── POST /api/expedientes ────────────────────────────────────────────────────
// Crea un nuevo expediente. Requiere oportunidad_id y cliente_id.
// Este endpoint es usado por el panel de administración y por la calculadora (aceptar)
router.post('/', enforceAuth, async (req, res) => {
    try {
        const { oportunidad_id, cliente_id, numero_expediente } = req.body;

        if (!oportunidad_id) return res.status(400).json({ error: 'oportunidad_id es obligatorio' });
        if (!cliente_id)     return res.status(400).json({ error: 'cliente_id es obligatorio' });

        // 1. Obtener la oportunidad para validar pertenencia y obtener datos para notificación
        const { data: op, error: opErr } = await supabase
            .from('oportunidades')
            .select('*, clientes(*)')
            .eq('id', oportunidad_id)
            .single();

        if (opErr || !op) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        // 2. Si no es ADMIN, validar que sea su oportunidad
        if (req.user.rol_nombre !== 'ADMIN') {
            if (String(op.prescriptor_id) !== String(req.user.prescriptor_id)) {
                return res.status(403).json({ error: 'No tienes permiso para aceptar esta oportunidad' });
            }
        }

        // 3. Llamar al servicio centralizado para crear el expediente
        const newExp = await expedienteService.createExpediente(oportunidad_id, cliente_id, numero_expediente);

        // 3b. Registrar aceptación en historial de la oportunidad
        if (op.datos_calculo?.estado !== 'ACEPTADA') {
            const usuarioLabel = req.user.rol_nombre === 'ADMIN'
                ? `Firma Administrador (${req.user.email})`
                : `Firma Partner (${req.user.razon_social || req.user.acronimo || req.user.email})`;
            const historialEntry = {
                id: Date.now().toString() + '_aceptacion',
                tipo: 'cambio_estado',
                estado: 'ACEPTADA',
                fecha: new Date().toISOString(),
                usuario: usuarioLabel,
            };
            const newHistorial = [...(op.datos_calculo?.historial || []), historialEntry];
            supabase.from('oportunidades').update({
                datos_calculo: { ...(op.datos_calculo || {}), estado: 'ACEPTADA', historial: newHistorial }
            }).eq('id', oportunidad_id).then(({ error: hErr }) => {
                if (hErr) console.error('[Expedientes] Error actualizando historial:', hErr.message);
            });
        }

        // 4. Si es una aceptación por parte de un Distribuidor/Instalador, notificar a administración
        if (req.user.rol_nombre !== 'ADMIN') {
            console.log(`[POST /api/expedientes] Notificando aceptación por parte de ${req.user.acronimo || req.user.email}`);
            
            try {
                const client = op.clientes;
                const dc = op.datos_calculo || {};
                const address = dc.inputs?.direccion || 'No especificada';
                const usuarioName = req.user.acronimo || req.user.razon_social || req.user.email || 'DISTRIBUIDOR';
                const finalNumExp = newExp?.numero_expediente || numero_expediente || op.id_oportunidad;
                
                // --- EXTRACCIÓN DE NOTAS ---
                const notesList = dc.historial?.filter(h => h.tipo === 'comentario') || [];
                const notesStr = notesList.length > 0 
                    ? notesList.map(n => `- ${n.texto} (${n.usuario})`).join('\n')
                    : 'Sin notas adicionales.';

                // Deep link para administración
                const deepLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}?exp=${finalNumExp}`;

                // --- WHATSAPP A ADMIN ---
                const adminMsg = 
`*${op.id_oportunidad || 'EXP'} – ACEPTACIÓN (CALCULADORA)*

¡Hola BROKERGY!
Te informamos que el Distribuidor (*${usuarioName}*) ha aceptado un expediente desde la calculadora:

*Cliente:* ${client?.nombre_razon_social || op.referencia_cliente} ${client?.apellidos || ''}
*Dirección:* ${address}
*Expediente:* ${finalNumExp}
*Origen:* Calculadora de Resultados

*NOTAS:*
${notesStr}

🔗 *Acceso Directo:* ${deepLink}

¡Muchas gracias!
*BROKERGY — Ingeniería Energética*`;

                whatsappService.sendText(process.env.WHATSAPP_ADMIN_CHAT || '34623926179', adminMsg)
                    .catch(e => console.warn('[Expedientes POST] Error WhatsApp Admin:', e.message));

                // --- EMAIL A ADMIN ---
                await emailService.sendAdminNotificationEmail({
                    numeroExpediente: finalNumExp,
                    clientName: `${client?.nombre_razon_social || op.referencia_cliente} ${client?.apellidos || ''}`.trim(),
                    address,
                    distributorName: usuarioName,
                    installerName: 'Ver expediente',
                    notes: notesStr,
                    expedienteId: finalNumExp
                }).catch(e => console.warn('[Expedientes POST] Error Email Admin:', e.message));

            } catch (notifErr) {
                console.error('[Expedientes POST] Error en proceso de notificación:', notifErr.message);
            }
        }


        res.status(201).json(newExp);
    } catch (err) {
        console.error('Error POST expedientes:', err);
        res.status(500).json({
            error: 'Error al crear el expediente',
            details: err.message
        });
    }
});

// ─── POST /api/expedientes/migrate-from-xml ───────────────────────────────────
// Crea un expediente "ya en curso" a partir de sus XML de CEE, SIN pasar por
// oportunidades. El servicio crea internamente una oportunidad oculta
// (datos_calculo.origen = 'migracion_xml') de la que cuelga el expediente.
// NOTA: no se aplica normalizeData para no corromper los objetos parseados del XML.
router.post('/migrate-from-xml', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre === 'CERTIFICADOR') {
            return res.status(403).json({ error: 'No autorizado' });
        }

        const {
            ficha,
            cliente_id,
            numero_expediente = null,
            cee_inicial = null,
            cee_final = null,
            ref_catastral = '',
            fechas = {},
            combustibles = {},
            xml_inicial_base64 = null,
            xml_final_base64 = null
        } = req.body || {};

        if (!FICHAS.includes(ficha)) {
            return res.status(400).json({ error: `ficha inválida (debe ser una de: ${FICHAS.join(', ')})` });
        }
        if (!cliente_id) return res.status(400).json({ error: 'cliente_id es obligatorio' });
        if (!cee_inicial && !cee_final) {
            return res.status(400).json({ error: 'Se requiere al menos un XML (inicial o final)' });
        }

        const newExp = await expedienteService.migrateExpedienteFromXml({
            ficha,
            cliente_id,
            manualNumber: numero_expediente || null,
            ceeInicial: cee_inicial,
            ceeFinal: cee_final,
            refCatastral: ref_catastral,
            fechas,
            combustibles,
            xmlInicialBase64: xml_inicial_base64,
            xmlFinalBase64: xml_final_base64,
            usuario: req.user
        });

        // Devolver con joins para que el front abra el detalle directamente
        const [{ data: cli }, { data: op }] = await Promise.all([
            supabase.from('clientes').select('*').eq('id_cliente', newExp.cliente_id).maybeSingle(),
            supabase.from('oportunidades')
                .select('id, id_oportunidad, referencia_cliente, ficha, ref_catastral, datos_calculo, prescriptor_id')
                .eq('id', newExp.oportunidad_id).maybeSingle()
        ]);

        res.status(201).json({ ...newExp, clientes: cli || null, oportunidades: op || null });
    } catch (err) {
        console.error('Error POST expedientes/migrate-from-xml:', err);
        res.status(500).json({ error: 'Error al migrar el expediente', details: err.message });
    }
});

// Actualizar parcialmente un expediente (cee, instalacion, documentacion)
// ─── RECHAZADO: entrar y salir ────────────────────────────────────────────────
// Un rechazo es una SALIDA del ciclo, desde cualquier estado. Se escribe en UNA
// sentencia (RPC `expediente_rechazar`, scripts/expedientes_rechazo.sql): estado,
// quién, por qué, cuándo, el estado del que venía y el asiento del historial, a
// la vez o nada. Reabrir hace lo contrario con `expediente_reabrir`.
const usuarioEstado = (req) => (req.user?.rol_nombre === 'ADMIN'
    ? 'ADMINISTRADOR'
    : (req.user?.acronimo || req.user?.razon_social || req.user?.nombre || 'STAFF'));

router.post('/:id/rechazar', staffOnly, async (req, res) => {
    try {
        const b = req.body || {};
        const rechazadoPor = String(b.rechazado_por || '').trim().toUpperCase();
        const motivoCat = String(b.motivo_rechazo_cat || '').trim().toUpperCase();
        const motivo = String(b.motivo_rechazo || '').trim();
        const adjunto = String(b.rechazo_adjunto_url || '').trim();

        if (!RECHAZADO_POR.includes(rechazadoPor)) {
            return res.status(400).json({ error: 'Indica quién rechaza el expediente.' });
        }
        if (!MOTIVOS_RECHAZO.includes(motivoCat)) {
            return res.status(400).json({ error: 'Indica la categoría del motivo.' });
        }
        if (motivo.length < MOTIVO_RECHAZO_MIN) {
            return res.status(400).json({ error: `Explica el motivo con al menos ${MOTIVO_RECHAZO_MIN} caracteres.` });
        }
        if (adjunto && !/^https?:\/\/\S+$/i.test(adjunto)) {
            return res.status(400).json({ error: 'El adjunto tiene que ser un enlace (http/https).' });
        }

        const { data: rows, error } = await supabase.rpc('expediente_rechazar', {
            p_id: req.params.id,
            p_rechazado_por: rechazadoPor,
            p_motivo_cat: motivoCat,
            p_motivo: motivo,
            p_adjunto_url: adjunto || null,
            p_usuario: usuarioEstado(req),
        });
        if (error) throw error;
        const data = Array.isArray(rows) ? rows[0] : rows;
        if (!data) {
            const { data: ex } = await supabase.from('expedientes').select('estado').eq('id', req.params.id).maybeSingle();
            if (!ex) return res.status(404).json({ error: 'Expediente no encontrado' });
            return res.status(409).json({ error: 'El expediente ya estaba RECHAZADO.' });
        }

        syncExpedienteFolderAsync(data, { motivo: 'expediente rechazado' });
        res.json(data);
    } catch (err) {
        console.error('[POST /expedientes/:id/rechazar]', err.message);
        res.status(500).json({ error: 'No se pudo rechazar el expediente.' });
    }
});

router.post('/:id/reabrir', staffOnly, async (req, res) => {
    try {
        const { data: rows, error } = await supabase.rpc('expediente_reabrir', {
            p_id: req.params.id,
            p_usuario: usuarioEstado(req),
        });
        if (error) throw error;
        const data = Array.isArray(rows) ? rows[0] : rows;
        if (!data) {
            const { data: ex } = await supabase.from('expedientes').select('estado').eq('id', req.params.id).maybeSingle();
            if (!ex) return res.status(404).json({ error: 'Expediente no encontrado' });
            return res.status(409).json({ error: 'El expediente no está RECHAZADO.' });
        }

        syncExpedienteFolderAsync(data, { motivo: 'expediente reabierto' });
        res.json(data);
    } catch (err) {
        console.error('[POST /expedientes/:id/reabrir]', err.message);
        res.status(500).json({ error: 'No se pudo reabrir el expediente.' });
    }
});

router.put('/:id', enforceAuth, async (req, res) => {
    try {
        const body = normalizeData(req.body);
        const { cee, instalacion, documentacion, seguimiento } = body;
        let { estado } = body;

        const { data: existing, error: fetchErr } = await supabase
            .from('expedientes')
            .select('id, cee, instalacion, documentacion, estado, seguimiento, cliente_id, oportunidad_id, numero_expediente, prioridad')

            .eq('id', req.params.id)
            .single();

        if (fetchErr || !existing) return res.status(404).json({ error: 'Expediente no encontrado' });

        // RECHAZADO solo se pone y se quita por sus rutas (/rechazar, /reabrir):
        // exigen quién, por qué y guardan el estado previo, y nada de eso llega
        // por aquí. Ponerlo por el PUT es un error (400). Sacarlo por el PUT se
        // IGNORA en silencio, sin tumbar el resto del guardado: lo intentan los
        // automatismos (el registro del CEE manda `estado` junto a su fecha) y
        // esos datos sí tienen que guardarse. Mismo blindaje que `cee.estado`.
        if (estado !== undefined && estado !== existing.estado) {
            if (estado === ESTADO_RECHAZADO) {
                return res.status(400).json({ error: 'Para rechazar un expediente usa el botón de rechazo: hay que indicar quién lo rechaza y por qué.' });
            }
            if (existing.estado === ESTADO_RECHAZADO) {
                console.warn(`[PUT expediente ${req.params.id}] Ignorado cambio de estado sobre un RECHAZADO → ${estado}. Se sale con /reabrir.`);
                estado = undefined;
            }
        }

        const updates = { updated_at: new Date().toISOString() };
        if (cee !== undefined) {
            updates.cee = { ...existing.cee, ...cee };
            // `cee.estado` es un campo DERIVADO por el servidor (notify-review / approve-cee /
            // cert-ack lo actualizan vía update directo). El módulo del frontend arrastra una
            // copia que puede estar OBSOLETA y la reenviaría en cada guardado, pisando el avance
            // real del estado (bug: quedaba "EN TRABAJO" tras re-subir el XML estando ya en
            // "PENDIENTE REVISIÓN"). Lo preservamos siempre: el módulo NUNCA debe cambiarlo.
            if (existing.cee && 'estado' in existing.cee) {
                updates.cee.estado = existing.cee.estado;
            }
            // La REVISIÓN del CEE (`revision_inicial` / `revision_final`) la
            // escribe SOLO su ruta (`/:id/revisar-cee`). La copia que el detalle
            // reenvía en cada autoguardado se hidrató al abrir la vista y no la
            // trae al día: sin esto, el primer guardado borraría la revisión
            // recién hecha (mismo fallo que `docs_validados`).
            // Y el sello del AGENTE IA (`agente_ia`), por lo mismo: lo escribe la
            // skill desde el PC mientras la ficha puede estar abierta.
            // Y el encargo de PRESENTACIÓN (`presentacion`): lleva el nonce del
            // enlace de quien presenta, y lo escribe solo su ruta.
            // Y la revisión HUMANA del plano («Así es como está»,
            // `envolvente_revision`): la escribe solo su ruta de la envolvente.
            // Y el TRABAJO de la envolvente con sus fotos e imágenes
            // (`envolvente`, `envolvente_fotos`, `envolvente_imagenes`): los
            // escribe solo `/api/cee-envolvente`, desde OTRA pestaña. Con la ficha
            // abierta desde antes, encargar el CEE al certificador reenviaba la
            // envolvente de cuando se abrió y borraba las ventanas recién
            // puestas (26RES060_222, 07/10/2026).
            // Y el SELLO del `.cex` (`cex_sello`): qué lleva el de Drive y si
            // está por calificar en el PC; lo escriben la ventana y la skill.
            // Y su HISTORIAL de versiones (`cex_versiones`), idem (2026-11-30).
            for (const k of ['revision_inicial', 'revision_final', 'agente_ia', 'presentacion', 'envolvente_revision',
                             'envolvente', 'envolvente_fotos', 'envolvente_imagenes', 'cex_sello', 'cex_versiones']) {
                if (existing.cee && k in existing.cee) updates.cee[k] = existing.cee[k];
                else delete updates.cee[k];
            }
            // Un CERTIFICADOR no se retira a sí mismo del expediente ni se lo
            // pasa a otro. Dejarlo «sin asignar» lo devuelve a la cola, le quita
            // su propio acceso —deja de verlo— y nadie se entera: en la ficha
            // sigue pareciendo que está en marcha. Si no puede con la obra lo
            // dice, y reasigna el equipo interno. Mismo blindaje que `cee.estado`.
            if (req.user?.rol_nombre === 'CERTIFICADOR' && existing.cee?.certificador_id
                && String(updates.cee.certificador_id || '')
                   !== String(existing.cee.certificador_id)) {
                console.warn(`[PUT expediente ${req.params.id}] Ignorado intento del `
                             + 'certificador de cambiar quién tiene asignado el expediente.');
                updates.cee.certificador_id = existing.cee.certificador_id;
            }
            // El AGENTE IA no se guarda como certificador: elegirlo en la barra es
            // encargárselo (lo sella `notify-certificador`) y queda el de la casa.
            if (updates.cee.certificador_id) {
                const ag = await require('../services/agenteIa').agente().catch(() => null);
                updates.cee.certificador_id = require('../utils/certificadorCasa')
                    .normalizarCertificador(updates.cee.certificador_id, ag?.id_empresa);
            }
        }
        if (instalacion !== undefined)   updates.instalacion   = { ...existing.instalacion,   ...instalacion };
        // El SCOP se GUARDA con dos decimales (redondeaScop, fuente única con las
        // fórmulas y los documentos): lo guardado es lo que se imprime y se calcula.
        if (updates.instalacion) updates.instalacion = await require('../utils/scopRedondeo').redondearScopsInstalacion(updates.instalacion);
        if (seguimiento !== undefined) {
            updates.seguimiento = { ...existing.seguimiento, ...seguimiento };

            // REGISTRADO es TERMINAL: el CEE ya está inscrito en Industria. Varios
            // módulos reenvían una copia completa de `seguimiento` que puede estar
            // OBSOLETA (o rellenan el hueco con el default 'ASIGNADO' cuando la clave
            // no existía) y degradaban el subestado sin que nadie lo pidiera — así
            // aparecieron expedientes con fecha de registro pero seguimiento en
            // 'ASIGNADO'. Mismo blindaje que `cee.estado` justo arriba.
            //
            // Para corregir un registro erróneo hay que pedirlo explícitamente:
            // el módulo de Seguimiento manda `seguimiento_manual: true`.
            if (body.seguimiento_manual !== true) {
                for (const clave of ['cee_inicial', 'cee_final']) {
                    if (existing.seguimiento?.[clave] === 'REGISTRADO' && updates.seguimiento[clave] !== 'REGISTRADO') {
                        console.warn(`[PUT expediente ${req.params.id}] Ignorado intento de degradar ${clave}: REGISTRADO → ${updates.seguimiento[clave]}`);
                        updates.seguimiento[clave] = 'REGISTRADO';
                    }
                }
            }

            // Sellar timestamps de transición de subestado (cee_inicial/cee_final/anexos).
            // Es el chokepoint por el que pasan los auto-status de subida de .CEX/registro
            // y los cambios manuales del módulo de Seguimiento.
            stampSeguimientoTimestamps(existing.seguimiento, updates.seguimiento);
        }

        // RETIRAR los datos de un CEE (vaciar la fase desde la rejilla) también lo
        // saca de «pendiente de TU revisión». Si no, el subestado se quedaba en
        // PTE_REVISION con el certificado ya borrado, y el parte diario lo seguía
        // pidiendo revisar: medido en 26RES060_177, un «CEE final» subido por error
        // el 03/09 —antes incluso de registrarse el inicial—, retirado después y
        // un mes en la cola con la obra sin empezar. Solo en la TRANSICIÓN (había
        // datos y ahora no): un inicial en revisión sin `.xml` todavía es normal.
        if (cee !== undefined) {
            for (const fase of ['inicial', 'final']) {
                const clave = `cee_${fase}`;
                const habia = existing.cee?.[clave] && typeof existing.cee[clave] === 'object';
                if (!habia || !(clave in cee) || cee[clave] !== null) continue;
                const segActual = (updates.seguimiento || existing.seguimiento || {});
                if (!['PRESENTADO', 'PTE_REVISION'].includes(segActual[clave])) continue;
                // Vuelve a donde estaba ANTES de la entrega (el último paso del
                // certificador que conste sellado), o a «pendiente de encargar».
                const tsMap = segActual[`${clave}_ts`] || {};
                const previo = ['PTE_PRESENTACION', 'EN_TRABAJO', 'ASIGNADO']
                    .filter(s => tsMap[s])
                    .sort((a, b) => Date.parse(tsMap[b]) - Date.parse(tsMap[a]))[0] || 'PTE_ENVIO_CERT';
                if (!updates.seguimiento) updates.seguimiento = { ...(existing.seguimiento || {}) };
                updates.seguimiento[clave] = previo;
                stampSeguimientoTimestamps(existing.seguimiento, updates.seguimiento);
                console.log(`[PUT expediente ${req.params.id}] CEE ${fase} retirado: ${segActual[clave]} → ${previo}`);
            }
        }

        // Aviso al staff de "registro presentado": tiene sentido cuando lo sube OTRO
        // (el certificador por su enlace público) — al admin le llega el email con el
        // botón de "Notificar al Cliente". Cuando lo sube el propio admin desde el
        // panel, él ya lo sabe y además tiene delante el popup que le pregunta a quién
        // avisar: mandarle el email igualmente le petaba el buzón y contradecía su
        // "Omitir notificación". Por eso el panel manda `notify_staff: false` y el
        // aviso sale solo si pulsa "Enviar notificaciones" (notify-registration).
        const staffNotify = body.notify_staff !== false;

        // ─── AUTOMATIZACIÓN REGISTRO CEE INICIAL ────────────────────────────────
        // Cuando el CEE Inicial pasa a REGISTRADO:
        //   1. Avanzar estado global a PTE. FIN OBRA (si procede)
        //   2. Generar token de un solo uso para que el admin notifique al cliente
        //      pulsando el enlace que recibirá por WA/email
        let _notifyAdminCeeInicial = null;
        if (seguimiento?.cee_inicial === 'REGISTRADO' && existing.seguimiento?.cee_inicial !== 'REGISTRADO') {
            // Avance desde CUALQUIER estado anterior a la obra, no solo desde
            // 'PTE. CEE INICIAL': cuando el CEE se registra el expediente suele
            // estar ya en 'REVISADO Y LISTO (INICIAL)' y el avance no ocurría.
            const conObra = avanzarEstado(existing.estado, 'PTE. FIN OBRA');
            if (conObra !== existing.estado) updates.estado = conObra;
            const notifyToken = crypto.randomBytes(32).toString('hex');
            if (!updates.seguimiento) updates.seguimiento = { ...existing.seguimiento };
            updates.seguimiento.notify_client_token_inicial = notifyToken;
            updates.seguimiento.notify_client_token_inicial_exp = Date.now() + 7 * 24 * 60 * 60 * 1000; // 7 días
            _notifyAdminCeeInicial = { token: notifyToken, expId: req.params.id, exp: existing };
            console.log(`[Automation] Exp ${req.params.id}: CEE INICIAL → REGISTRADO, token generado`);
        }

        // ─── AUTOMATIZACIÓN REGISTRO CEE FINAL ──────────────────────────────────
        let _notifyAdminCeeFinal = null;
        if (seguimiento?.cee_final === 'REGISTRADO' && existing.seguimiento?.cee_final !== 'REGISTRADO') {
            // Registrado el CEE final ya no queda nada del ciclo del certificado:
            // todo lo que falta es documentación que viaja en paralelo (anexos al
            // cliente, CIFO al instalador). Una sola fase macro; el desglose, en las
            // pistas del barrido.
            const conDoc = avanzarEstado(updates.estado || existing.estado, 'PTE FIN EXPTE');
            if (conDoc !== (updates.estado || existing.estado)) updates.estado = conDoc;
            const notifyToken = crypto.randomBytes(32).toString('hex');
            if (!updates.seguimiento) updates.seguimiento = { ...existing.seguimiento };
            updates.seguimiento.notify_client_token_final = notifyToken;
            updates.seguimiento.notify_client_token_final_exp = Date.now() + 7 * 24 * 60 * 60 * 1000;
            _notifyAdminCeeFinal = { token: notifyToken, expId: req.params.id, exp: existing };
            console.log(`[Automation] Exp ${req.params.id}: CEE FINAL → REGISTRADO, token generado`);
        }

        // La etiqueta URGENTE existe para que certificador y admin prioricen el
        // registro del CEE. Una vez registrado, deja de tener sentido.
        if ((_notifyAdminCeeInicial || _notifyAdminCeeFinal) && existing.prioridad === 'URGENTE') {
            updates.prioridad = 'NORMAL';
        }

        // Fusión con las claves protegidas (cifo_extra_annexes + ajustes del Anexo
        // Fotográfico): las escribe su endpoint dedicado, y la copia que reenvía el
        // detalle del expediente al autoguardar es más vieja. Ver utils/mergeDocumentacion.
        let docObj = mergeDocumentacion(existing.documentacion, documentacion);
        
        // Log de historial si cambia el estado (incluyendo el forzado por la automatización superior)
        const activeEstado = updates.estado || estado;
        if (activeEstado !== undefined && activeEstado !== existing.estado) {
            updates.estado = activeEstado;
            const hist = docObj.historial || [];
            const usuarioName = req.user.rol_nombre === 'ADMIN' 
                ? 'ADMINISTRADOR' 
                : (req.user.acronimo || req.user.razon_social || 'PARTNER');
            
            hist.push({
                id: Date.now().toString() + '_status',
                estado: activeEstado,
                fecha: new Date().toISOString(),
                usuario: usuarioName
            });
            docObj.historial = hist;
        }

        // ── Traza de "documento enviado a firmar" ───────────────────────────────
        // `{doc}_sent_at` guarda SOLO la última fecha: si se reenvía un anexo
        // corregido, la anterior se pierde y no queda constancia de que se mandó dos
        // veces. Este es el chokepoint por el que pasan todos los "marcar como
        // enviado" (botón de Documentación, EnviarAnexosModal, CIFO…), así que aquí
        // se deja una entrada en el historial por cada envío. El campo sigue siendo
        // la fuente para el reloj del barrido; esto es la trazabilidad.
        const DOCS_ENVIABLES = {
            anexo_i_sent_at: 'Anexo A',
            anexo_cesion_sent_at: 'Anexo de Cesión de Ahorros',
            anexo_fotografico_sent_at: 'Anexo Fotográfico',
            cert_cifo_sent_at: 'Certificado de Instalación / CIFO',
            cert_rite_sent_at: 'Certificado RITE',
            ficha_res060_sent_at: 'Ficha RES',
            borrador_cert_sent_at: 'Borrador del certificado (instalador)',
        };
        const enviadosAhora = Object.entries(DOCS_ENVIABLES).filter(([campo]) => {
            const antes = existing.documentacion?.[campo] || null;
            const ahora = docObj?.[campo] || null;
            return !!ahora && ahora !== antes;   // null→fecha o fecha→fecha nueva (reenvío)
        });
        if (enviadosAhora.length) {
            const hist = Array.isArray(docObj.historial) ? docObj.historial : [];
            const usuarioName = req.user?.rol_nombre === 'ADMIN'
                ? 'ADMINISTRADOR'
                : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA');
            enviadosAhora.forEach(([campo, label], i) => {
                const reenvio = !!existing.documentacion?.[campo];
                hist.push({
                    id: `${Date.now()}_${i}_envio`,
                    tipo: 'doc_enviado',
                    texto: `${label} ${reenvio ? 'REENVIADO' : 'enviado'} para firma.`,
                    campo,
                    fecha: docObj[campo],
                    usuario: usuarioName,
                });
            });
            docObj.historial = hist;
        }

        // No persistir los blobs base64 de las fotos del Anexo Fotográfico que
        // provienen de Drive (id `drive_*`): la fuente de verdad es Drive y el
        // modal las recarga vía /api/public/anexo-photos. Guardarlas engordaba la
        // fila JSONB con ~MB de base64 y, sobre todo, normalizeData las corrompía
        // (base64 a MAYÚSCULAS → imagen rota). Mismo criterio que cifo_attachments.
        // Las filas manuales (`custom_*`) SÍ se conservan: su base64 es la única copia.
        //
        // 2026-07-22: se descarta además cualquier data-url ya corrupto (`DATA:` en
        // mayúsculas), venga del id que venga. Los 47 MB de fotos que tumbaron la BD
        // eran exactamente eso: base64 en mayúsculas, indescifrable, reescrito una y
        // otra vez por el autoguardado. Ver scripts/purge_corrupt_blobs.sql.
        //
        // 2026-10-18: ningún base64 NUEVO entra, venga del id que venga (regla 21):
        // los huecos fijos del modelo viejo (`caldera_anterior`…) lo colaban porque
        // no empiezan por `drive_`. Lo ya guardado bajo el mismo id se respeta hasta
        // subirlo a Drive (es la única copia). Fuente única: `fotosSinBase64`.
        if (Array.isArray(docObj.photo_attachments)) {
            docObj.photo_attachments = fotosSinBase64(docObj.photo_attachments, existing.documentacion?.photo_attachments);
        }

        // `cifo_attachments` son las fichas técnicas del CIFO, que viven en Drive
        // (ft_aerotermia_*_id) desde 2026-05-25. El frontend ya las descarta al cargar
        // (DocumentacionModule.jsx), pero sobrevivían en BD porque el spread de arriba
        // conserva las claves que el cliente no manda: 18 MB de base64 fantasma.
        delete docObj.cifo_attachments;

        updates.documentacion = docObj;


        //
        // 2026-10-18: ningún base64 NUEVO entra, venga del id que venga (regla 21):
        // los huecos fijos del modelo viejo (`caldera_anterior`…) lo colaban porque
        // no empiezan por `drive_`. Lo ya guardado bajo el mismo id se respeta hasta
        // subirlo a Drive (es la única copia). Fuente única: `fotosSinBase64`.
        const { data, error } = await supabase
            .from('expedientes')
            .update(updates)
            .eq('id', req.params.id)
            .select()
            .single();

        if (error) throw error;

        // ── Carpeta de Drive según el estado ─────────────────────────────────
        // Este PUT es el chokepoint del desplegable de estado y del guardado del
        // módulo CEE (donde se asigna el certificador), que son los dos hechos que
        // cambian la carpeta: 03. ACEPTADO → 04. EN CURSO → 05 / 13. Ver driveFolders.js.
        const estadoCambio = data.estado !== existing.estado;
        const certAsignado = !existing.cee?.certificador_id && !!data.cee?.certificador_id;
        if (estadoCambio || certAsignado) {
            syncExpedienteFolderAsync(data, { motivo: certAsignado ? 'certificador asignado' : 'cambio de estado' });
        }

        // ── Firmado que contesta una INEXACTITUD abierta → su E{n} y el requerimiento ──
        // Subidas de DocsManager y la contrafirma de la cesión pasan por aquí. La
        // contrafirma puede dejar el MISMO enlace (Drive reemplaza el fichero), así que
        // también cuenta que `cesion_firmado_brokergy` acabe de ponerse a true.
        {
            const inex = require('../services/inexactitudesLote');
            const campos = inex.firmadosCambiados(existing.documentacion, docObj);
            if (docObj?.cesion_firmado_brokergy && !existing.documentacion?.cesion_firmado_brokergy
                && !campos.includes('anexo_cesion_signed_link')) campos.push('anexo_cesion_signed_link');
            if (campos.length) {
                const quien = req.user?.esRobot ? 'CLAUDE' : (req.user?.acronimo || req.user?.razon_social || 'Sistema');
                setImmediate(() => inex.colocarCorregidosExpediente(req.params.id, campos, { usuario: quien }).catch(() => {}));
            }
        }

        // ── Envolvente → apartados de foto (RES080) ──────────────────────────
        // Guardar la pestaña Envolvente declara el ALCANCE de la obra. Habilitamos
        // los apartados de foto correspondientes (ventanas / cubierta / fachada) en
        // el checklist de la oportunidad, que es de donde beben DocsManager, el
        // Anexo Fotográfico y las tools MCP. Solo añade; para quitar un apartado
        // está el toggle "Añadir apartado de obra" del gestor de documentación.
        if (documentacion?.envolvente && existing.oportunidad_id) {
            setImmediate(() => {
                reformaUploadService
                    .syncEnvolventeConcepts(existing.oportunidad_id, docObj.envolvente)
                    .catch(e => console.warn('[Envolvente] sync apartados:', e.message));
            });
        }

        // ── Instalación → apartados de foto (emisor) ─────────────────────────
        // Mismo mecanismo: marcar SUELO RADIANTE en Instalación habilita el
        // apartado del armario de colectores en el gestor de fotos. Solo añade.
        if (instalacion !== undefined && existing.oportunidad_id) {
            setImmediate(() => {
                reformaUploadService
                    .syncInstalacionConcepts(existing.oportunidad_id, data.instalacion)
                    .catch(e => console.warn('[Instalacion] sync apartados:', e.message));
            });
        }

        // ── Notificaciones admin con enlace one-tap (fire-and-forget post-save) ──
        // `staffNotify === false` (subida desde el panel por un ADMIN): el token queda
        // generado, pero el email NO sale de aquí. Ver comentario en `staffNotify`.
        if (_notifyAdminCeeInicial && staffNotify) {
            const { token, expId, exp: capturedExp } = _notifyAdminCeeInicial;
            setImmediate(async () => {
                try {
                    const [{ data: cli }, { data: op }] = await Promise.all([
                        supabase.from('clientes').select('nombre_razon_social, apellidos, municipio, provincia, codigo_postal, direccion').eq('id_cliente', capturedExp.cliente_id).maybeSingle(),
                        supabase.from('oportunidades').select('id_oportunidad').eq('id', capturedExp.oportunidad_id).maybeSingle()
                    ]);
                    const numExp = capturedExp.numero_expediente || op?.id_oportunidad || expId;
                    const clienteFull = cli ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() : '';
                    const expedienteLink = `https://app.brokergy.es/expedientes/${expId}`;
                    const notifyLink = `https://app.brokergy.es/api/expedientes/${expId}/notify-client?token=${token}&phase=inicial`;

                    const ubicacion = cli ? `${cli.direccion || ''} - ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})` : '';
                    const certNombre = await getCertificadorNombre(capturedExp);
                    await emailService.sendCeeRegistradoStaffEmail(
                        'franciscojavier.moya.s2e2@gmail.com', false, numExp, clienteFull, ubicacion, certNombre, 'CEE INICIAL', expedienteLink, notifyLink
                    ).catch(e => console.error('[Automation CEE_INI] Email Admin:', e.message));
                } catch (notifErr) {
                    console.error('[Automation CEE_INI REGISTRADO] Admin notification error:', notifErr.message);
                }
            });
        }

        if (_notifyAdminCeeFinal && staffNotify) {
            const { token, expId, exp: capturedExp } = _notifyAdminCeeFinal;
            setImmediate(async () => {
                try {
                    const [{ data: cli }, { data: op }] = await Promise.all([
                        supabase.from('clientes').select('nombre_razon_social, apellidos, municipio, provincia, codigo_postal, direccion').eq('id_cliente', capturedExp.cliente_id).maybeSingle(),
                        supabase.from('oportunidades').select('id_oportunidad').eq('id', capturedExp.oportunidad_id).maybeSingle()
                    ]);
                    const numExp = capturedExp.numero_expediente || op?.id_oportunidad || expId;
                    const clienteFull = cli ? `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim() : '';
                    const expedienteLink = `https://app.brokergy.es/expedientes/${expId}`;
                    const notifyLink = `https://app.brokergy.es/api/expedientes/${expId}/notify-client?token=${token}&phase=final`;

                    const ubicacion = cli ? `${cli.direccion || ''} - ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})` : '';
                    const certNombre = await getCertificadorNombre(capturedExp);
                    await emailService.sendCeeRegistradoStaffEmail(
                        'franciscojavier.moya.s2e2@gmail.com', false, numExp, clienteFull, ubicacion, certNombre, 'CEE FINAL', expedienteLink, notifyLink
                    ).catch(e => console.error('[Automation CEE_FIN] Email Admin:', e.message));
                } catch (notifErr) {
                    console.error('[Automation CEE_FIN REGISTRADO] Admin notification error:', notifErr.message);
                }
            });
        }

        res.json(data);
    } catch (err) {
        console.error('Error PUT expedientes/:id:', err);
        res.status(500).json({ error: 'Error al actualizar el expediente', details: err.message });
    }
});

// Cambiar cliente vinculado (PATCH /api/expedientes/:id/vincular-cliente)
router.patch('/:id/vincular-cliente', enforceAuth, async (req, res) => {
    const { id } = req.params;
    const { cliente_id } = req.body;
    try {
        if (!cliente_id) return res.status(400).json({ error: 'cliente_id requerido.' });

        const { data: cli, error: cliErr } = await supabase
            .from('clientes')
            .select('id_cliente, nombre_razon_social, apellidos')
            .eq('id_cliente', cliente_id)
            .single();
        if (cliErr || !cli) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const { error: upErr } = await supabase
            .from('expedientes')
            .update({ cliente_id })
            .eq('id', id);
        if (upErr) return res.status(500).json({ error: upErr.message });

        res.json({ success: true, cliente: cli });
    } catch (err) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Actualizar estado (PATCH /api/expedientes/:id/estado)
router.patch('/:id/estado', enforceAuth, async (req, res) => {
    const { id } = req.params;
    const { nuevo_estado } = req.body;
    try {
        const { data: exp, error: getErr } = await supabase
            .from('expedientes')
            .select('id, estado, documentacion')
            .eq('id', id)
            .single();
            
        if (getErr || !exp) return res.status(404).json({ error: 'No encontrado.' });

        const docObj = exp.documentacion || {};
        const hist = docObj.historial || [];
        
        const usuarioName = req.user.rol_nombre === 'ADMIN' 
            ? 'ADMINISTRADOR' 
            : (req.user.acronimo || req.user.razon_social || 'PARTNER');

        hist.push({
            id: Date.now().toString() + '_status',
            estado: nuevo_estado,
            fecha: new Date().toISOString(),
            usuario: usuarioName
        });
        
        docObj.historial = hist;

        const { data: upData, error: upErr } = await supabase
            .from('expedientes')
            .update({ 
                estado: nuevo_estado,
                documentacion: docObj,
                updated_at: new Date().toISOString()
            })
            .eq('id', id)
            .select()
            .single();

        if (upErr) return res.status(500).json({ error: 'Error al actualizar estado.' });
        if (upData.estado !== exp.estado) {
            syncExpedienteFolderAsync(upData, { motivo: 'cambio de estado' });
        }
        res.status(200).json(upData);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Añadir un comentario (POST /api/expedientes/:id/comentarios)
router.post('/:id/comentarios', enforceAuth, async (req, res) => {
    const { id } = req.params;
    try {
        const body = normalizeData(req.body);
        const { comentario } = body;
        if (!comentario) return res.status(400).json({ error: 'Comentario vacío.' });
        
        const { data: exp, error: getErr } = await supabase
            .from('expedientes')
            .select('id, documentacion')
            .eq('id', id)
            .single();
            
        if (getErr || !exp) return res.status(404).json({ error: 'No encontrado.' });

        const docObj = exp.documentacion || {};
        const hist = docObj.historial || [];
        
        const usuarioName = req.user.rol_nombre === 'ADMIN' 
            ? 'ADMINISTRADOR' 
            : (req.user.acronimo || req.user.razon_social || 'PARTNER');

        hist.push({
            id: Date.now().toString() + '_comment',
            tipo: 'comentario',
            texto: comentario,
            fecha: new Date().toISOString(),
            usuario: usuarioName
        });
        
        docObj.historial = hist;

        const { data: upData, error: upErr } = await supabase
            .from('expedientes')
            .update({ 
                documentacion: docObj,
                updated_at: new Date().toISOString()
            })
            .eq('id', id)
            .select()
            .single();

        if (upErr) return res.status(500).json({ error: 'Error al añadir comentario.' });
        res.status(200).json(upData);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Borrar historial completo (DELETE /api/expedientes/:id/historial)
router.delete('/:id/historial', adminOnly, async (req, res) => {
    const { id } = req.params;
    try {
        const { data: exp, error: getErr } = await supabase.from('expedientes').select('documentacion').eq('id', id).single();
        if (getErr || !exp) return res.status(404).json({ error: 'No encontrado.' });

        const docObj = exp.documentacion || {};
        docObj.historial = [];
        
        const { data: upData, error: upErr } = await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', id).select().single();
        if (upErr) return res.status(500).json({ error: 'Error al borrar historial.' });
        res.status(200).json(upData);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Borrar entrada específica (DELETE /api/expedientes/:id/historial/:entryId)
router.delete('/:id/historial/:entryId', adminOnly, async (req, res) => {
    const { id, entryId } = req.params;
    try {
        const { data: exp, error: getErr } = await supabase.from('expedientes').select('documentacion').eq('id', id).single();
        if (getErr || !exp) return res.status(404).json({ error: 'No encontrado.' });

        const docObj = exp.documentacion || {};
        const hist = docObj.historial || [];
        docObj.historial = hist.filter(h => h.id !== entryId);

        const { data: upData, error: upErr } = await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', id).select().single();
        if (upErr) return res.status(500).json({ error: 'Error al borrar entrada.' });
        res.status(200).json(upData);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Actualizar entrada específica (PUT /api/expedientes/:id/historial/:entryId)
router.put('/:id/historial/:entryId', adminOnly, async (req, res) => {
    const { id, entryId } = req.params;
    const { texto } = req.body;
    try {
        if (!texto) return res.status(400).json({ error: 'El texto es obligatorio.' });

        const { data: exp, error: getErr } = await supabase.from('expedientes').select('documentacion').eq('id', id).single();
        if (getErr || !exp) return res.status(404).json({ error: 'No encontrado.' });

        const docObj = exp.documentacion || {};
        const hist = docObj.historial || [];
        
        const entryIndex = hist.findIndex(h => h.id === entryId);
        if (entryIndex === -1) return res.status(404).json({ error: 'Entrada no encontrada.' });

        // Solo permitir editar comentarios
        if (hist[entryIndex].tipo !== 'comentario') {
            return res.status(403).json({ error: 'Solo se pueden editar notas manuales.' });
        }

        hist[entryIndex].texto = texto;
        hist[entryIndex].updated_at = new Date().toISOString();
        
        docObj.historial = hist;

        const { data: upData, error: upErr } = await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', id).select().single();
        if (upErr) return res.status(500).json({ error: 'Error al actualizar entrada.' });
        res.status(200).json(upData);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// ─── Incidencias del expediente (control de calidad — SOLO ADMIN) ─────────────
// Viven en documentacion.incidencias[] (mismo patrón JSONB read-modify-write que
// el historial). Cada incidencia:
//   { id, texto, estado:'ABIERTA'|'SUBSANADA', fecha, usuario, resuelta_at, resuelta_por,
//     resolucion, comentarios[] }
// `comentarios[]` es el HILO de seguimiento de la incidencia — lo que permite que un
// tercero entienda cómo se resolvió sin preguntarle a nadie. Cada entrada:
//   { id, texto, autor, tipo:'NOTA'|'RESOLUCION'|'REAPERTURA'|'SEVERIDAD', fecha }
// Lo escriben tanto la app como el MCP (mcp-brokergy/server.js), así que lo que hace
// el agente por chat y lo que se hace a mano acaban en el mismo sitio.

const incidenciaUsuario = (req) =>
    req.user?.rol_nombre === 'ADMIN'
        ? 'ADMINISTRADOR'
        : (req.user?.acronimo || req.user?.razon_social || 'PARTNER');

// Procedencia (origen) de la incidencia. Valor desconocido → REVISION_INTERNA.
const PROCEDENCIAS_VALIDAS = ['REVISION_INTERNA', 'VERIFICACION', 'GESTOR_AUTONOMICO', 'AGENTE_IA'];
const normProcedencia = (p) => PROCEDENCIAS_VALIDAS.includes(p) ? p : 'REVISION_INTERNA';

// Severidad: GRAVE (hay que tomar acción sí o sí) | LEVE (pasable, solo observación).
// Valor desconocido → GRAVE (más seguro: no dejar pasar algo como leve por error).
const SEVERIDADES_VALIDAS = ['LEVE', 'GRAVE'];
const normSeveridad = (s) => SEVERIDADES_VALIDAS.includes(s) ? s : 'GRAVE';

// A qué DOCUMENTO se refiere la incidencia. Sin esto solo se podía enseñar el
// contador de la cabecera ("3 GRAVES") y había que adivinar cuál de los ocho
// documentos falla; con ello, cada fila de Documentación pinta la suya y se
// subsana desde donde está el problema. Fuente única de la lista:
// frontend/src/features/expedientes/logic/incidenciaSlots.js (SLOTS_INCIDENCIA).
// Un valor desconocido se guarda como null: una incidencia colgada del documento
// equivocado manda a corregir donde no toca, y la que sí falla se queda en verde.
const SLOTS_INCIDENCIA = ['facturas', 'anexo_i', 'anexo_cesion', 'cert_cifo', 'ficha_res', 'anexo_fotografico', 'cert_rite', 'cee'];
const normSlot = (s) => (SLOTS_INCIDENCIA.includes(s) ? s : null);
// `tipo` es el código del detector (FECHA, SOBREFINANCIACION, FECHAS_CIFO…). Se
// guarda tal cual porque de él se deduce el slot de las que no lo traigan.
const normTipo = (t) => {
    const v = String(t || '').trim().toUpperCase();
    return /^[A-Z_]{3,40}$/.test(v) ? v : null;
};
// `ref` señala a QUÉ ELEMENTO del slot se refiere la incidencia, cuando el slot
// tiene varios. Un expediente tiene UN Anexo I pero VARIAS facturas: sin esto,
// las cinco incidencias de tres facturas distintas caen todas en el mismo montón
// y hay que leerlas una a una para saber cuál corregir. Es el `drive_id` de la
// factura; `ref_label` es cómo se la llama en pantalla ("Factura 202631").
// Opaco a propósito: el día que un slot con varios elementos sea otro (una unidad
// de la cascada, una foto del anexo), vale igual.
const normRef = (r) => {
    const v = String(r || '').trim();
    return /^[A-Za-z0-9_-]{6,120}$/.test(v) ? v : null;
};
const normRefLabel = (l) => {
    const v = String(l || '').trim().replace(/\s+/g, ' ');
    return v ? v.slice(0, 80) : null;
};

// Tipos válidos de entrada del hilo. NOTA la escribe una persona; el resto las
// genera el sistema al subsanar / reabrir / reclasificar.
const TIPOS_COMENTARIO = ['NOTA', 'RESOLUCION', 'REAPERTURA', 'SEVERIDAD'];

// ── Topes de tamaño del hilo (protección de la BD) ────────────────────────────
// Las incidencias viven dentro de `expedientes.documentacion` (JSONB). Hoy son 720
// bytes de media y toda la columna suma 756 kB en 230 expedientes, así que el hilo
// no es un problema de volumen. El riesgo es OTRO: que alguien (o un agente) pegue
// ahí un log, un XML o un base64 y dispare el trigger de 2 MB por fila — y, sobre
// todo, que Postgres tenga que descomprimir esa columna entera en cada consulta que
// la toque (fue una de las causas de las caídas del 21/07/2026; ver reglas 21 y 22).
// Por eso: texto acotado, número de entradas acotado y nada que huela a fichero.
const MAX_TEXTO_INCIDENCIA = 4000;
const MAX_TEXTO_COMENTARIO = 2000;
const MAX_COMENTARIOS      = 50;

// Devuelve un mensaje de error si el texto no es apto para guardar en el JSONB, o null.
function validarTextoIncidencia(texto, max, que = 'texto') {
    if (texto.length > max) {
        return `El ${que} es demasiado largo (${texto.length} caracteres, máximo ${max}). Resume; los documentos y capturas van a Drive, no a la incidencia.`;
    }
    if (/;base64,|^data:[a-z]+\//i.test(texto)) {
        return `No se pueden guardar ficheros ni imágenes dentro de una incidencia. Súbelo a Drive y pon aquí el enlace.`;
    }
    return null;
}

// Crea una entrada del hilo y la añade a la incidencia (siempre al final: orden
// cronológico). Si se llega al tope, se descarta la NOTA más antigua — las entradas
// de sistema (RESOLUCION/REAPERTURA/SEVERIDAD) no se pierden nunca: son la traza.
function pushComentario(inc, texto, autor, tipo = 'NOTA') {
    const entrada = {
        id: `${Date.now()}_c${Math.random().toString(36).slice(2, 7)}`,
        texto: (texto || '').trim(),
        autor: autor || 'Sistema',
        tipo: TIPOS_COMENTARIO.includes(tipo) ? tipo : 'NOTA',
        fecha: new Date().toISOString(),
    };
    let hilo = [...(inc.comentarios || []), entrada];
    while (hilo.length > MAX_COMENTARIOS) {
        const i = hilo.findIndex(c => c.tipo === 'NOTA');
        hilo.splice(i === -1 ? 0 : i, 1);
    }
    inc.comentarios = hilo;
    return entrada;
}

// Lee documentacion + array de incidencias de un expediente (o null si no existe).
async function loadIncidencias(id) {
    const { data: exp, error } = await supabase
        .from('expedientes').select('documentacion').eq('id', id).single();
    if (error || !exp) return null;
    const docObj = exp.documentacion || {};
    return { docObj, incidencias: docObj.incidencias || [] };
}

// Persiste el array de incidencias y devuelve la lista actualizada.
async function saveIncidencias(id, docObj, incidencias) {
    docObj.incidencias = incidencias;
    const { data: upData, error } = await supabase
        .from('expedientes')
        .update({ documentacion: docObj, updated_at: new Date().toISOString() })
        .eq('id', id)
        .select('documentacion')
        .single();
    if (error) return null;
    return upData.documentacion?.incidencias || [];
}

// GET lista de incidencias (ligero — lo usa el modal para refrescar)
router.get('/:id/incidencias', staffOnly, async (req, res) => {
    try {
        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        res.status(200).json(loaded.incidencias);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Una entrada de `documentacion.incidencias[]` a partir de lo que llega por la
// ruta. Fuente única del shape: lo usan el alta suelta y el alta en lote.
function nuevaIncidencia(body, req, sufijo = 0) {
    return {
        // El sufijo evita que dos altas del MISMO milisegundo compartan id, que es
        // justo lo que pasa registrando un lote: el id es la clave con la que luego
        // se subsana o se borra, y con dos iguales se actuaría sobre la otra.
        id: `${Date.now()}_${sufijo}_inc`,
        texto: (body.texto || '').trim(),
        procedencia: normProcedencia(body.procedencia),
        severidad: normSeveridad(body.severidad),
        slot: normSlot(body.slot),
        tipo: normTipo(body.tipo),
        // De qué factura (o de qué elemento del slot) habla, cuando el slot
        // tiene varios. Ver normRef.
        ref: normRef(body.ref),
        ref_label: normRefLabel(body.ref_label),
        estado: 'ABIERTA',
        fecha: new Date().toISOString(),
        usuario: incidenciaUsuario(req),
        resuelta_at: null,
        resuelta_por: null,
    };
}

// Alta EN LOTE. Las incidencias de una factura se registran juntas —y soltando
// varias facturas de golpe salen cinco o seis de una vez—, y una petición por
// incidencia es una relectura y una reescritura de `documentacion` ENTERA cada
// vez: lento, y con una ventana en la que el autoguardado del módulo se puede
// colar entre el read y el write. Además es atómico: o entran todas o ninguna, en
// vez de dejar dos registradas y un error en pantalla.
//
// Se declara ANTES que las rutas con `:incId` para que "lote" no se tome por un id.
const MAX_INCIDENCIAS_LOTE = 50;

router.post('/:id/incidencias/lote', staffOnly, async (req, res) => {
    try {
        // Sin normalizeData: el texto de la incidencia debe conservar mayúsculas/minúsculas tal cual.
        const items = Array.isArray(req.body?.incidencias) ? req.body.incidencias : null;
        if (!items || !items.length) return res.status(400).json({ error: 'No se recibió ninguna incidencia.' });
        if (items.length > MAX_INCIDENCIAS_LOTE) {
            return res.status(400).json({ error: `Demasiadas incidencias de una vez (máximo ${MAX_INCIDENCIAS_LOTE}).` });
        }
        for (const it of items) {
            const texto = (it?.texto || '').trim();
            if (!texto) return res.status(400).json({ error: 'El texto de la incidencia es obligatorio.' });
            const mal = validarTextoIncidencia(texto, MAX_TEXTO_INCIDENCIA, 'texto de la incidencia');
            if (mal) return res.status(400).json({ error: mal });
        }

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });

        items.forEach((it, i) => loaded.incidencias.push(nuevaIncidencia(it, req, i)));

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al registrar las incidencias.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Crear incidencia
router.post('/:id/incidencias', staffOnly, async (req, res) => {
    try {
        // Sin normalizeData: el texto de la incidencia debe conservar mayúsculas/minúsculas tal cual.
        const body = req.body || {};
        const texto = (body.texto || '').trim();
        if (!texto) return res.status(400).json({ error: 'El texto de la incidencia es obligatorio.' });
        const malTexto = validarTextoIncidencia(texto, MAX_TEXTO_INCIDENCIA, 'texto de la incidencia');
        if (malTexto) return res.status(400).json({ error: malTexto });

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });

        loaded.incidencias.push(nuevaIncidencia(body, req));

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al registrar la incidencia.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Marcar como SUBSANADA (botón OK).
// Body opcional { resolucion } → CÓMO se ha subsanado. Se guarda en inc.resolucion y
// además se apunta en el hilo, que es lo que lee un tercero para entenderlo.
router.patch('/:id/incidencias/:incId/resolver', staffOnly, async (req, res) => {
    try {
        // Sin normalizeData: el texto de la resolución se conserva tal cual se escribe.
        const resolucion = (req.body?.resolucion || '').trim();
        const malResolucion = validarTextoIncidencia(resolucion, MAX_TEXTO_COMENTARIO, 'texto de la resolución');
        if (malResolucion) return res.status(400).json({ error: malResolucion });

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        const inc = loaded.incidencias.find(i => i.id === req.params.incId);
        if (!inc) return res.status(404).json({ error: 'Incidencia no encontrada.' });

        const usuario = incidenciaUsuario(req);
        inc.estado = 'SUBSANADA';
        inc.resuelta_at = new Date().toISOString();
        inc.resuelta_por = usuario;
        inc.resolucion = resolucion || null;
        pushComentario(inc, resolucion, usuario, 'RESOLUCION');

        // Si viene de una INEXACTITUD del verificador, el documento corregido se
        // copia a la carpeta "{ronda}. REQUERIMIENTO" del lote, con el nombre del
        // paquete, y lo que pase queda en el hilo (services/inexactitudesLote.js).
        // DESCARTAR no copia: no hay nada corregido que contestar.
        if (inc.inexactitud?.lote_id) {
            const descartada = req.body?.descartada === true || /^descartada/i.test(resolucion);
            inc.inexactitud = { ...inc.inexactitud, descartada };
            if (!descartada) {
                const { copiarAlSubsanar } = require('../services/inexactitudesLote');
                const copia = await copiarAlSubsanar({ expedienteId: req.params.id, inc });
                inc.inexactitud.copia = { at: new Date().toISOString(), ficheros: copia.copiados.map(c => c.nombre) };
                pushComentario(inc, copia.texto, 'Sistema', 'NOTA');
            }
        }

        // Se RELEE justo antes de escribir: la copia a Drive tarda unos segundos y
        // en ese rato se ha podido registrar o subsanar otra incidencia.
        if (inc.inexactitud?.copia) {
            const fresh = await loadIncidencias(req.params.id);
            if (fresh) {
                const i = fresh.incidencias.findIndex(x => x.id === inc.id);
                if (i >= 0) fresh.incidencias[i] = inc;
                loaded.docObj = fresh.docObj;
                loaded.incidencias = fresh.incidencias;
            }
        }

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al actualizar la incidencia.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Reabrir (volver a ABIERTA). Body opcional { motivo } → por qué se reabre.
// La resolución anterior NO se borra del hilo: la traza tiene que quedar completa.
router.patch('/:id/incidencias/:incId/reabrir', staffOnly, async (req, res) => {
    try {
        const motivo = (req.body?.motivo || '').trim();
        const malMotivo = validarTextoIncidencia(motivo, MAX_TEXTO_COMENTARIO, 'motivo');
        if (malMotivo) return res.status(400).json({ error: malMotivo });

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        const inc = loaded.incidencias.find(i => i.id === req.params.incId);
        if (!inc) return res.status(404).json({ error: 'Incidencia no encontrada.' });

        const usuario = incidenciaUsuario(req);
        inc.estado = 'ABIERTA';
        inc.resuelta_at = null;
        inc.resuelta_por = null;
        inc.resolucion = null;
        pushComentario(inc, motivo || 'Se reabre: la incidencia sigue sin estar resuelta.', usuario, 'REAPERTURA');

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al reabrir la incidencia.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Reclasificar severidad GRAVE ⇄ LEVE (clic en la propia etiqueta del modal).
// Body { severidad } opcional; si no viene, alterna. Deja traza en el hilo porque
// bajar una GRAVE a LEVE es una decisión que alguien tiene que poder justificar.
router.patch('/:id/incidencias/:incId/severidad', staffOnly, async (req, res) => {
    try {
        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        const inc = loaded.incidencias.find(i => i.id === req.params.incId);
        if (!inc) return res.status(404).json({ error: 'Incidencia no encontrada.' });

        const anterior = normSeveridad(inc.severidad);
        const destino = req.body?.severidad !== undefined
            ? normSeveridad(req.body.severidad)
            : (anterior === 'GRAVE' ? 'LEVE' : 'GRAVE');

        if (destino !== anterior) {
            const usuario = incidenciaUsuario(req);
            inc.severidad = destino;
            inc.updated_at = new Date().toISOString();
            const motivo = (req.body?.motivo || '').trim();
            pushComentario(
                inc,
                `Reclasificada de ${anterior} a ${destino}.${motivo ? ` ${motivo}` : ''}`,
                usuario,
                'SEVERIDAD'
            );
        }

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al cambiar la severidad.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Añadir una nota al hilo de la incidencia (seguimiento, sin cambiar su estado).
router.post('/:id/incidencias/:incId/comentarios', staffOnly, async (req, res) => {
    try {
        // Sin normalizeData: el texto del hilo se conserva tal cual se escribe.
        const texto = (req.body?.texto || '').trim();
        if (!texto) return res.status(400).json({ error: 'El texto de la nota es obligatorio.' });
        const malNota = validarTextoIncidencia(texto, MAX_TEXTO_COMENTARIO, 'texto de la nota');
        if (malNota) return res.status(400).json({ error: malNota });

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        const inc = loaded.incidencias.find(i => i.id === req.params.incId);
        if (!inc) return res.status(404).json({ error: 'Incidencia no encontrada.' });

        pushComentario(inc, texto, incidenciaUsuario(req), 'NOTA');

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al añadir la nota.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Editar texto de una incidencia
router.put('/:id/incidencias/:incId', staffOnly, async (req, res) => {
    try {
        // Sin normalizeData: el texto de la incidencia debe conservar mayúsculas/minúsculas tal cual.
        const body = req.body || {};
        const texto = (body.texto || '').trim();
        if (!texto) return res.status(400).json({ error: 'El texto es obligatorio.' });
        const malEdicion = validarTextoIncidencia(texto, MAX_TEXTO_INCIDENCIA, 'texto de la incidencia');
        if (malEdicion) return res.status(400).json({ error: malEdicion });

        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });
        const inc = loaded.incidencias.find(i => i.id === req.params.incId);
        if (!inc) return res.status(404).json({ error: 'Incidencia no encontrada.' });

        inc.texto = texto;
        if (body.procedencia !== undefined) inc.procedencia = normProcedencia(body.procedencia);
        // Recolocar una incidencia en otro documento. Se admite `null` a
        // propósito: la que no se sepa encajar debe poder volver a la cabecera,
        // que es donde no estorba, en vez de quedarse en la fila equivocada.
        if (body.slot !== undefined) inc.slot = normSlot(body.slot);
        if (body.severidad !== undefined) {
            // Mismo criterio que el toggle de la etiqueta: un cambio de severidad deja traza.
            const anterior = normSeveridad(inc.severidad);
            const destino = normSeveridad(body.severidad);
            inc.severidad = destino;
            if (destino !== anterior) {
                pushComentario(inc, `Reclasificada de ${anterior} a ${destino}.`, incidenciaUsuario(req), 'SEVERIDAD');
            }
        }
        inc.updated_at = new Date().toISOString();

        const saved = await saveIncidencias(req.params.id, loaded.docObj, loaded.incidencias);
        if (!saved) return res.status(500).json({ error: 'Error al actualizar la incidencia.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Borrar incidencia
router.delete('/:id/incidencias/:incId', adminOnly, async (req, res) => {
    try {
        const loaded = await loadIncidencias(req.params.id);
        if (!loaded) return res.status(404).json({ error: 'No encontrado.' });

        const next = loaded.incidencias.filter(i => i.id !== req.params.incId);
        const saved = await saveIncidencias(req.params.id, loaded.docObj, next);
        if (!saved) return res.status(500).json({ error: 'Error al borrar la incidencia.' });
        res.status(200).json(saved);
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// ─── POST /api/expedientes/:id/facturas/upload ────────────────────────────────
// Sube una factura PDF a la carpeta "5. FACTURAS" de la oportunidad en Drive.
// Body JSON: { base64, fileName, mimeType? }
router.post('/:id/facturas/upload', enforceAuth, async (req, res) => {
    try {
        const { base64, fileName, mimeType = 'application/pdf' } = req.body;
        if (!base64 || !fileName) {
            return res.status(400).json({ error: 'base64 y fileName son obligatorios' });
        }

        // Obtener el expediente para encontrar la oportunidad
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id')
            .eq('id', req.params.id)
            .single();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Obtener el drive_folder_id de la oportunidad
        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();

        const driveFolderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
        if (!driveFolderId) {
            return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada' });
        }

        const { getOrCreateSubfolderNormalized, saveFileToFolder } = require('../services/driveService');

        // Buscar/crear la subcarpeta "5. FACTURAS" de forma TOLERANTE a espacios/puntos
        // (la plantilla trae "5. FACTURAS" con espacio; el código antiguo pedía
        // "5.FACTURAS" sin espacio y creaba una carpeta DUPLICADA).
        const facturasFolderId = await getOrCreateSubfolderNormalized(driveFolderId, reformaUploadService.SUBCARPETA_FACTURAS);

        const fileBuffer = Buffer.from(base64, 'base64');
        const result = await saveFileToFolder(facturasFolderId, fileName, mimeType, fileBuffer);

        if (!result) return res.status(500).json({ error: 'Error al subir el archivo a Drive' });

        res.json({ drive_link: result.link, drive_id: result.id });
    } catch (err) {
        console.error('Error POST expedientes/:id/facturas/upload:', err);
        res.status(500).json({ error: 'Error al subir la factura', details: err.message });
    }
});

// ─── Facturas — helpers comunes ───────────────────────────────────────────────
// Id de Drive de una factura. Las facturas antiguas se guardaron solo con
// `drive_link`, así que hay que saber sacarlo del enlace.
function driveIdFromLink(link) {
    const s = String(link || '');
    const m = /\/file\/d\/([A-Za-z0-9_-]{10,})/.exec(s) || /[?&]id=([A-Za-z0-9_-]{10,})/.exec(s);
    return m ? m[1] : null;
}
const facturaDriveId = (f) => (f && (f.drive_id || driveIdFromLink(f.drive_link))) || null;

// Orden del PDF combinado: por fecha de factura y, a igualdad, por nº. Es el orden
// en el que un verificador espera leerlas; no el alfabético del nombre del fichero.
function ordenarFacturas(facturas) {
    return [...facturas].sort((a, b) => {
        const fa = String(a?.fecha_factura || '9999-12-31');
        const fb = String(b?.fecha_factura || '9999-12-31');
        if (fa !== fb) return fa.localeCompare(fb);
        return String(a?.numero_factura || '').localeCompare(String(b?.numero_factura || ''), 'es', { numeric: true });
    });
}

// Resuelve la carpeta "5. FACTURAS" del expediente (tolerante a "5.FACTURAS").
async function carpetaFacturas(op) {
    const driveService = require('../services/driveService');
    const driveFolderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
    if (!driveFolderId) return { driveFolderId: null, facturasFolderId: null };
    const facturasFolderId = await driveService.getOrCreateSubfolderNormalized(
        driveFolderId, reformaUploadService.SUBCARPETA_FACTURAS);
    return { driveFolderId, facturasFolderId };
}

// ─── POST /api/expedientes/:id/facturas/generar-pdf ───────────────────────────
// Combina las facturas REGISTRADAS Y VALIDADAS del expediente en un único PDF
// "{numero_expediente} - FACTURAS.pdf" (conservando los originales).
//
// ⚠️ La fuente es `documentacion.facturas[]`, NO el contenido de la carpeta. Antes
// se listaba "5. FACTURAS" entera y cualquier fichero suelto (una factura subida
// dos veces por dos vías, o la versión vieja de un "Reemplazar") acababa dentro del
// combinado: con UNA factura salían DOS copias, y esa inversión duplicada es la que
// viaja al verificador. Lo que no está en la lista validada no entra en el PDF; los
// ficheros sobrantes se devuelven en `huerfanos` para que la app los enseñe.
const generandoCombinado = new Set(); // lock por expediente (evita el doble POST)

router.post('/:id/facturas/generar-pdf', enforceAuth, async (req, res) => {
    const expId = req.params.id;
    // Sin este lock, dos peticiones solapadas listan Drive antes de que ninguna haya
    // escrito y acaban creando DOS ficheros con el mismo nombre (Drive lo permite).
    if (generandoCombinado.has(expId)) {
        return res.status(409).json({ error: 'Ya se está generando el PDF único de este expediente.' });
    }
    generandoCombinado.add(expId);
    try {
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion, oportunidad_id')
            .eq('id', expId)
            .maybeSingle();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // Solo las que COMPUTAN para el CAE: una factura entera de placas en un RES060
        // se guarda (estudio de precios) pero no va al verificador. Una mixta sí va:
        // es la factura de la aerotermia, y lo que no computa se descuenta en la cifra.
        const { facturaComputa } = require('../utils/facturasCae');
        const facturas = (Array.isArray(exp.documentacion?.facturas) ? exp.documentacion.facturas : [])
            .filter(facturaComputa);
        if (!facturas.length) return res.status(400).json({ error: 'El expediente no tiene facturas que computen para el CAE.' });
        if (!facturas.every(f => f && f.validada)) {
            return res.status(400).json({ error: 'Todas las facturas deben estar validadas antes de generar el PDF único.' });
        }

        const { data: op } = await supabase
            .from('oportunidades').select('datos_calculo, id_oportunidad').eq('id', exp.oportunidad_id).single();

        const driveService = require('../services/driveService');
        const { combineFilesToPdf } = require('../services/facturasCombineService');
        const { facturasFolderId, driveFolderId } = await carpetaFacturas(op);
        if (!facturasFolderId) return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada.' });

        const numExp = (exp.numero_expediente || op?.id_oportunidad || 'EXPEDIENTE').trim();
        const outName = `${numExp} - FACTURAS.pdf`;

        // Ficheros VIVOS de la carpeta (listFiles ya excluye la papelera).
        const enCarpeta = (await driveService.listFiles(facturasFolderId))
            .filter(f => f.mimeType !== 'application/vnd.google-apps.folder' && f.name !== outName);
        const vivosPorId = new Map(enCarpeta.map(f => [f.id, f]));

        // Origen = las facturas de la lista, en su orden, deduplicadas por id de Drive.
        // Si el id apuntado ya no está vivo (alguien vació el fichero a la papelera y
        // quedó otra copia buena en la carpeta), se REPARA por nombre en vez de fallar.
        const sinPdf = [];
        const reparadas = [];
        const vistos = new Set();
        const sources = [];
        for (const f of ordenarFacturas(facturas)) {
            const etiqueta = f.numero_factura || '(sin nº)';
            let id = facturaDriveId(f);
            if (id && !vivosPorId.has(id)) {
                let nombre = null;
                try { nombre = (await driveService.getFileMetadata(id, 'id, name, trashed'))?.name || null; } catch { /* borrado */ }
                const gemelo = nombre ? enCarpeta.find(x => x.name === nombre) : null;
                if (gemelo) { id = gemelo.id; reparadas.push(`${etiqueta} → ${nombre}`); }
                else id = null;
            }
            if (!id) { sinPdf.push(etiqueta); continue; }
            if (vistos.has(id)) continue;
            vistos.add(id);
            sources.push({ id, name: etiqueta });
        }
        if (sinPdf.length) {
            return res.status(400).json({
                error: `No se encuentra en Drive el PDF de ${sinPdf.length} factura(s): ${sinPdf.join(', ')}. Vuelve a subirlas.`
            });
        }
        if (!sources.length) return res.status(400).json({ error: 'Ninguna factura tiene PDF asociado.' });

        const combined = await combineFilesToPdf(sources);
        if (!combined) return res.status(500).json({ error: 'No se pudo generar el PDF (formatos no soportados).' });

        // Borra TODOS los combinados previos con ese nombre (no solo el primero: si
        // una regeneración anterior dejó dos, hay que llevarse los dos por delante).
        try {
            const previos = await driveService.findFilesByName(facturasFolderId, outName);
            for (const prev of previos) await driveService.deleteFile(prev);
        } catch (e) { /* no bloquear la regeneración */ }

        const saved = await driveService.saveFileToFolder(facturasFolderId, outName, 'application/pdf', combined.buffer);
        if (!saved?.link) return res.status(500).json({ error: 'No se pudo guardar el PDF en Drive.' });

        // Copia también a la carpeta de auditoría "10. EXPEDIENTE CAE" (todas las
        // facturas están validadas para llegar aquí): deja el original en
        // "5. FACTURAS" y reúne el combinado junto al resto de documentación validada.
        let auditLink = null;
        try {
            const auditFolderId = await driveService.getOrCreateSubfolderNormalized(driveFolderId, '10. EXPEDIENTE CAE');
            const previosAudit = await driveService.findFilesByName(auditFolderId, outName);
            for (const prev of previosAudit) await driveService.deleteFile(prev);
            const copied = await driveService.copyFile(saved.id, auditFolderId, outName);
            if (copied?.link) auditLink = copied.link;
        } catch (copyErr) {
            console.warn('[facturas/generar-pdf] No se pudo copiar a "10. EXPEDIENTE CAE":', copyErr.message);
        }

        // Huérfanos: ficheros de "5. FACTURAS" que no son de ninguna factura registrada
        // ni el propio combinado. Son los que antes se colaban en el PDF.
        // Las registradas que no computan no son huérfanas: están fuera a propósito.
        const registradas = new Set((exp.documentacion?.facturas || []).map(facturaDriveId).filter(Boolean));
        const huerfanos = enCarpeta
            .filter(f => !vistos.has(f.id) && !registradas.has(f.id))
            .map(f => ({ id: f.id, name: f.name }));

        res.json({
            success: true,
            drive_link: saved.link,
            drive_id: saved.id,
            name: outName,
            count: sources.length,
            pages: combined.pages,
            skipped: combined.skipped,
            audit_link: auditLink,
            huerfanos,
            reparadas
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/facturas/generar-pdf:', err);
        res.status(500).json({ error: 'Error al generar el PDF de facturas', details: err.message });
    } finally {
        generandoCombinado.delete(expId);
    }
});

// ─── DELETE /api/expedientes/:id/facturas/:driveId ────────────────────────────
// Quita una factura del expediente Y archiva su PDF en "5. FACTURAS/OLD".
//
// Antes, borrar la fila en el modal solo la quitaba del JSON: el PDF seguía en la
// carpeta y volvía a entrar en el combinado. Se ARCHIVA en vez de borrar (mismo
// criterio que el resto de la app: nada se pierde, pero deja de contar).
router.delete('/:id/facturas/:driveId', staffOnly, async (req, res) => {
    try {
        const { id, driveId } = req.params;
        const { data: exp, error: expErr } = await supabase
            .from('expedientes').select('id, oportunidad_id, documentacion').eq('id', id).maybeSingle();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const { data: op } = await supabase
            .from('oportunidades').select('datos_calculo').eq('id', exp.oportunidad_id).single();

        // 1) Archivar el fichero en OLD (best-effort: si Drive falla, la fila se quita igual;
        //    el combinado ya no lo mira porque va por la lista, no por la carpeta).
        let archivado = null;
        try {
            const driveService = require('../services/driveService');
            const { facturasFolderId } = await carpetaFacturas(op);
            if (facturasFolderId) {
                const meta = await driveService.getFileMetadata(driveId, 'id, name');
                if (meta?.name) archivado = await driveService.archiveExistingToOld(facturasFolderId, driveId, meta.name);
            }
        } catch (e) {
            console.warn('[facturas/delete] no se pudo archivar en OLD:', e.message);
        }

        // 2) Quitar la fila (RPC atómica por oportunidad: no reescribe `documentacion` entera).
        const { error: rpcErr } = await supabase.rpc('remove_expediente_factura_by_driveid', {
            p_oportunidad_id: exp.oportunidad_id, p_drive_id: driveId
        });
        if (rpcErr) return res.status(500).json({ error: 'No se pudo quitar la factura', details: rpcErr.message });

        res.json({ success: true, archivado });
    } catch (err) {
        console.error('Error DELETE expedientes/:id/facturas/:driveId:', err);
        res.status(500).json({ error: 'Error al eliminar la factura', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/facturas/ocr ───────────────────────────────────
// Sueltas las facturas y la app hace el resto: las sube a "5. FACTURAS", las LEE
// con el mismo OCR multimodal que ya usamos para los CEE, y pasa un FILTRO PREVIO
// de incidencias cruzando cada una con el expediente (facturaIncidencias.js).
//
// Devuelve una fila por factura + sus incidencias PROPUESTAS. No registra ninguna:
// las confirma una persona. La IA solo lee; el criterio es de las reglas.
//
// REGLA — cada PDF es UNA factura; las imágenes sueltas son páginas de UNA.
// `normalizeToPdf` está escrita para el caso de las fotos ("varias páginas de un
// mismo documento") y ante DOS PDF se queda con el primero — `files.find(isPdf)`.
// Soltando dos facturas a la vez, la segunda no se leía, no se subía a Drive y no
// dejaba rastro: desaparecía en silencio. Un PDF ya es un documento entero, así
// que dos PDF son dos facturas; una foto no lo es, así que las fotos se agrupan.
//
// REGLA — cada factura se cruza con las ANTERIORES de la misma tanda. Si no, dos
// copias del mismo PDF soltadas juntas no se detectan como DUPLICADA y la
// sobrefinanciación se calcula ignorando lo que se acaba de leer.
//
// ADMIN-only: aquí se leen importes (regla de dinero del módulo).
const facturaUpload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 20 },
});

// Nombre libre en la carpeta: nunca dos ficheros con el mismo nombre (Drive lo
// permite, y son justo los homónimos los que despistan al reconciliar).
async function nombreLibreEnCarpeta(driveService, folderId, base, ext) {
    let candidate = `${base}${ext}`;
    let n = 2;
    while (await driveService.findFileByName(folderId, candidate)) {
        candidate = `${base}_${n}${ext}`;
        n++;
    }
    return candidate;
}

// Uno por PDF, y todas las imágenes juntas. Fuente única (y probada) en
// utils/agruparFacturas.js; el frontend aplica el mismo criterio.
const { agruparDocumentosFactura } = require('../utils/agruparFacturas');

// Lee UN documento (el grupo de ficheros que forman una factura), lo archiva en
// "5. FACTURAS" y devuelve la fila lista para el modal + sus incidencias.
async function leerYArchivarFactura(grupo, ctx) {
    const ceeOcrService = require('../services/ceeOcrService');
    const facturaOcrService = require('../services/facturaOcrService');
    const driveService = require('../services/driveService');

    // 1) Normalizar a PDF (una foto o varias páginas sueltas se unen antes de leer).
    const { pdf } = await ceeOcrService.normalizeToPdf(grupo);

    // 2) Leer la factura.
    const ocr = await facturaOcrService.extractFacturaFromPdf(pdf);

    // 3) Guardar en "5. FACTURAS" con un nombre que identifique la factura.
    const numLimpio = String(ocr.numero_factura || '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^-+|-+$/g, '');
    const base = numLimpio ? `FACTURA_${numLimpio}` : (grupo[0].originalname || 'FACTURA').replace(/\.[a-z0-9]+$/i, '');
    const fileName = await nombreLibreEnCarpeta(driveService, ctx.facturasFolderId, base, '.pdf');
    const saved = await driveService.saveFileToFolder(ctx.facturasFolderId, fileName, 'application/pdf', pdf);
    if (!saved?.link) throw new Error('La factura se ha leído pero no se pudo guardar en Drive.');

    // 4) Filtro previo de incidencias (determinista, sobre el JSON del OCR).
    const { detectarIncidenciasFactura, desgloseFactura } = require('../services/facturaIncidencias');
    const incidencias = detectarIncidenciasFactura({
        ocr,
        exp: ctx.exp,
        op: ctx.op,
        cliente: ctx.cliente,
        instalador: ctx.instalador,
        facturasExistentes: ctx.facturasExistentes,
        caeEstimado: ctx.caeEstimado,
    });

    const factura = {
        numero_factura: ocr.numero_factura || '',
        fecha_factura: ocr.fecha_factura || null,
        importe_sin_iva: ocr.totales?.base_imponible ?? 0,
        // El total CON IVA y quién la emite: los pide la deducción del IRPF del
        // cliente (`guiaIrpf`: «cantidades satisfechas» van con IVA, y el NIF de
        // quien ha realizado las obras). La inversión del Anexo sigue siendo la base.
        ...(ocr.totales?.total > 0 ? { importe_con_iva: ocr.totales.total } : {}),
        ...(ocr.totales?.iva_pct != null ? { iva_pct: ocr.totales.iva_pct } : {}),
        ...(ocr.emisor?.nombre ? { emisor_nombre: ocr.emisor.nombre } : {}),
        ...(ocr.emisor?.nif ? { emisor_nif: ocr.emisor.nif } : {}),
        drive_link: saved.link,
        drive_id: saved.id,
        origen: 'ocr',
        validada: false,
        // Partidas presentes en la factura (AEROTERMIA, VENTANAS, …). Se
        // persisten porque en una REFORMA hay varias facturas y hace falta
        // saber CUÁL es la de la instalación térmica: de ella sale la fecha
        // de pruebas de la Memoria RITE (ver resolveFechasRite). Son unas
        // pocas etiquetas cortas, no el desglose completo.
        partidas: [...new Set((ocr.lineas || [])
            .map(l => String(l?.partida || '').trim().toUpperCase())
            .filter(Boolean))],
        // Importe POR PARTIDA y si computa para el CAE: la fotovoltaica de un RES060
        // se registra pero sale de la inversión (logic/facturasCae.js).
        desglose: desgloseFactura({ ocr, exp: ctx.exp, op: ctx.op }),
    };

    return { factura, incidencias, ocr };
}

router.post('/:id/facturas/ocr', adminOnly, (req, res, next) => {
    facturaUpload.array('files', 20)(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Algún fichero supera los 25 MB.' });
            console.error('[facturaOcr] multer:', err.message);
            return res.status(400).json({ error: 'No se pudieron procesar los ficheros.' });
        }
        next();
    });
}, async (req, res) => {
    try {
        const files = req.files || [];
        if (!files.length) return res.status(400).json({ error: 'No se recibió ningún fichero (campo "files").' });

        const { CEE_ECO_SELECT, rebuildCee } = require('../utils/ceeEcoFields');
        const { data: expRaw, error: expErr } = await supabase
            .from('expedientes')
            // La FIRMA del CEE inicial decide si la factura es anterior al certificado
            // de partida (facturaIncidencias): va aparte porque `CEE_ECO_SELECT` es el
            // contrato de los LISTADOS y esto solo hace falta aquí.
            .select(`id, numero_expediente, documentacion, instalacion, oportunidad_id, instalador_asociado_id, ceef_firma_ini:cee->fecha_firma_cee_inicial, ${CEE_ECO_SELECT}`)
            .eq('id', req.params.id)
            .maybeSingle();
        if (expErr || !expRaw) return res.status(404).json({ error: 'Expediente no encontrado' });
        const exp = rebuildCee(expRaw);   // nunca traemos cee.xml_* (regla 22)
        if (exp.ceef_firma_ini) exp.cee = { ...(exp.cee || {}), fecha_firma_cee_inicial: exp.ceef_firma_ini };
        delete exp.ceef_firma_ini;

        const { data: op } = await supabase
            .from('oportunidades')
            .select('id, ficha, datos_calculo, cliente_id, instalador_asociado_id, prescriptor_id')
            .eq('id', exp.oportunidad_id).single();

        const { facturasFolderId } = await carpetaFacturas(op);
        if (!facturasFolderId) return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada.' });

        const [{ data: cliente }, { data: instalador }] = await Promise.all([
            op?.cliente_id
                ? supabase.from('clientes').select('nombre_razon_social, apellidos, dni, direccion, municipio, codigo_postal, copropietarios').eq('id_cliente', op.cliente_id).maybeSingle()
                : Promise.resolve({ data: null }),
            (exp.instalador_asociado_id || op?.instalador_asociado_id || op?.prescriptor_id)
                ? supabase.from('prescriptores').select('razon_social, cif').eq('id_empresa', exp.instalador_asociado_id || op.instalador_asociado_id || op.prescriptor_id).maybeSingle()
                : Promise.resolve({ data: null }),
        ]);

        // Bono CAE del cliente para el control de sobrefinanciación (best-effort: si no
        // se puede calcular, esa regla sencillamente no se aplica).
        let caeEstimado = null;
        try {
            const { computeExpedienteFinancialsNode } = require('../services/expedienteFinancialsNode');
            const fin = await computeExpedienteFinancialsNode(exp, op);
            caeEstimado = fin?.cae ?? null;
        } catch (e) { console.warn('[facturaOcr] CAE estimado:', e.message); }

        // Las ya registradas en el expediente, MÁS las que se vayan leyendo en esta
        // tanda: sin acumular, dos copias del mismo PDF soltadas juntas no se
        // detectan como DUPLICADA y la sobrefinanciación ignora lo recién leído.
        const facturasExistentes = Array.isArray(exp.documentacion?.facturas)
            ? [...exp.documentacion.facturas] : [];

        const grupos = agruparDocumentosFactura(files);
        const leidas = [];
        const fallos = [];
        for (const grupo of grupos) {
            const fichero = grupo.map(f => f.originalname).filter(Boolean).join(' + ') || 'documento';
            try {
                const r = await leerYArchivarFactura(grupo, {
                    exp, op, cliente, instalador, caeEstimado, facturasExistentes, facturasFolderId,
                });
                leidas.push({ ...r, fichero });
                facturasExistentes.push(r.factura);
            } catch (e) {
                // Una factura ilegible NO tumba a las demás: se dice cuál ha fallado y
                // las otras quedan leídas y archivadas.
                console.error(`[facturaOcr] "${fichero}" falló:`, e.message);
                fallos.push({ fichero, error: e.message });
            }
        }

        // Ninguna se pudo leer: eso sí es un error de la petición, no un parcial.
        if (!leidas.length) {
            const detalle = fallos.map(f => `${f.fichero}: ${f.error}`).join(' · ');
            const cuota = fallos.some(f => /\b429\b|cuota|quota/i.test(f.error || ''));
            return res.status(cuota ? 429 : 502).json({ error: 'La lectura de la factura falló: ' + (detalle || 'sin detalle') });
        }

        // 5) Filas listas para el modal. NO se persisten aquí: las añade el frontend
        //    con el resto de la documentación (una sola forma de guardar el expediente).
        const facturaOcrService = require('../services/facturaOcrService');
        res.json({
            success: true,
            provider: facturaOcrService.PROVIDER,
            // Una entrada por factura leída, cada una con SUS incidencias.
            facturas: leidas,
            fallos,
            // Compatibilidad con un navegador que aún no se haya refrescado: sigue
            // encontrando la primera factura donde la esperaba.
            factura: leidas[0].factura,
            incidencias: leidas[0].incidencias,
            ocr: leidas[0].ocr,
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/facturas/ocr:', err);
        res.status(500).json({ error: 'Error procesando la factura', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/rite/ocr ───────────────────────────────────────
// Sueltas el CERTIFICADO DE INSTALACIÓN TÉRMICA y la app hace el resto: lo archiva
// en "7. LEGALIZACION RITE", lo enlaza en el slot del certificado y lo LEE — de ahí
// salen la fecha de PRUEBAS y la de FIRMA, que es lo que se tecleaba mirando el PDF
// y de lo que cuelgan las fechas de inicio y fin de actuación del CIFO (`calcCifo`).
//
// De paso comprueba que el emplazamiento del certificado (dirección + referencia
// catastral) es el del expediente: el certificado llega por correo entre otros
// muchos, y uno del expediente de al lado se detecta aquí o no se detecta.
//
// staffOnly: no hay importes por medio (misma regla que el resto del RITE), pero el
// documento es del expediente y la lectura cuesta una llamada de pago a Gemini.
const riteUpload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 20 },
});

router.post('/:id/rite/ocr', staffOnly, (req, res, next) => {
    riteUpload.array('files', 20)(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Algún fichero supera los 25 MB.' });
            console.error('[riteOcr] multer:', err.message);
            return res.status(400).json({ error: 'No se pudieron procesar los ficheros.' });
        }
        next();
    });
}, async (req, res) => {
    try {
        const files = req.files || [];

        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, instalacion')
            .eq('id', req.params.id)
            .maybeSingle();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const driveService = require('../services/driveService');
        let pdf, saved = null;

        if (files.length) {
            // 1) Normalizar a PDF (una foto del certificado, o varias páginas sueltas).
            const ceeOcrService = require('../services/ceeOcrService');
            try {
                ({ pdf } = await ceeOcrService.normalizeToPdf(files));
            } catch (e) {
                return res.status(400).json({ error: e.message });
            }

            // 2) Archivar en Drive con el nombre canónico y enlazarlo en el slot del
            //    certificado. Es el MISMO nombre y la MISMA carpeta que usa la subida
            //    del instalador desde su enlace: da igual por dónde entre el documento.
            const { carpetaDeExpediente } = require('../services/expedienteFolderSync');
            const folderId = await carpetaDeExpediente(exp);
            if (!folderId) return res.status(400).json({ error: 'El expediente no tiene carpeta de Drive configurada.' });

            const subfolderId = await driveService.getOrCreateSubfolderNormalized(folderId, '7. LEGALIZACION RITE');
            const fileName = `${exp.numero_expediente || exp.id} - Certificado RITE.pdf`;
            try {
                const previo = await driveService.findFileByName(subfolderId, fileName);
                if (previo) await driveService.deleteFile(previo);
            } catch (e) { console.warn('[riteOcr] no se pudo reemplazar el previo:', e.message); }
            saved = await driveService.saveFileToFolder(subfolderId, fileName, 'application/pdf', pdf);
            if (!saved?.link) return res.status(500).json({ error: 'El certificado no se pudo guardar en Drive.' });
            try { if (saved.id) await driveService.setFolderPublic(saved.id, 'reader'); } catch (e) { /* noop */ }

            // Se escribe de una vez el enlace, el SELLO de "esto es el certificado" y
            // la invalidación del slot (una versión nueva vuelve a ámbar aunque
            // estuviera validada), igual que hace la subida del instalador.
            //
            // El sello no es adorno: sin él, en un expediente cuya Memoria se generó
            // antes del 27/08/2026 la heurística de `esMemoriaRiteEnDriveLink` toma
            // este enlace por la Memoria y el certificado recién subido no consta
            // (26RES060_127). Aquí no hay nada que adivinar: lo acabamos de archivar.
            const aportadoAt = new Date().toISOString();
            const docUpdate = invalidarValidacionDocs(
                { ...(exp.documentacion || {}), cert_rite_drive_link: saved.link, cert_rite_aportado_at: aportadoAt },
                ['cert_rite_drive_link'],
                { usuario: req.user?.perfilCompleto?.nombre || 'STAFF', origen: 'certificado RITE subido en Documentación' },
            );
            const { error: linkErr } = await supabase
                .from('expedientes').update({ documentacion: docUpdate }).eq('id', exp.id);
            if (linkErr) console.warn('[riteOcr] no se pudo enlazar el certificado:', linkErr.message);
            else exp.documentacion = docUpdate;   // la lectura decide sobre lo ya escrito
        } else {
            // SIN fichero: se lee el que YA está enlazado en el expediente. Es el caso
            // de los que se subieron antes de que la app supiera leerlos y el de quien
            // sigue pegando el enlace de Drive a mano: obligarles a descargar el PDF
            // para volver a subirlo sería pasear un fichero que ya tenemos.
            const link = exp.documentacion?.cert_rite_drive_link;
            // Mismo extractor que el resto de descargas de Drive (/file/d/… o ?id=…),
            // más el de Docs: hay certificados enlazados como documento de Google.
            const m = String(link || '').match(new RegExp('/(?:file|document)/d/([A-Za-z0-9_-]+)'))
                || String(link || '').match(/[?&]id=([A-Za-z0-9_-]+)/);
            if (!m) return res.status(400).json({ error: 'No se recibió ningún fichero y el expediente no tiene un Certificado RITE enlazado en Drive.' });
            try {
                pdf = await driveService.getFileContent(m[1]);
            } catch (e) {
                return res.status(400).json({ error: 'No se pudo descargar de Drive el certificado enlazado: ' + e.message });
            }
            if (!pdf) return res.status(400).json({ error: 'No se pudo descargar de Drive el certificado enlazado.' });
        }

        // 3) Leer, cruzar con el expediente y rellenar las fechas que falten.
        //    Si la lectura falla, el certificado YA está archivado y enlazado: eso es
        //    lo importante, y las fechas se pueden teclear. No se devuelve un error
        //    que haga pensar que no ha subido nada.
        const { procesarCertificadoRite } = require('../services/riteCertificado');
        let resultado = null, lecturaError = null;
        try {
            resultado = await procesarCertificadoRite({ exp, pdf, origen: 'admin' });
        } catch (e) {
            console.error('[riteOcr] lectura fallida:', e.message);
            lecturaError = e.message;
        }

        res.json({
            success: true,
            drive_link: saved?.link || exp.documentacion?.cert_rite_drive_link || null,
            drive_id: saved?.id || null,
            // Lo devuelve para que la fila pase a "Aportado" sin esperar al refetch.
            cert_rite_aportado_at: exp.documentacion?.cert_rite_aportado_at || null,
            lectura_error: lecturaError,
            ...(resultado || { lectura: null, fechas: null, escrito: [], conflictos: [], comprobaciones: [] }),
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/rite/ocr:', err);
        res.status(500).json({ error: 'Error procesando el certificado RITE', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/placa-caldera/ocr ──────────────────────────────
// Lee la PLACA DE CARACTERÍSTICAS de la caldera existente y rellena con ella la
// instalación: marca, modelo, nº de serie y POTENCIA.
//
// La potencia es el motivo de que esto exista. Sin ella, `instalacionExistente()`
// no escribe el equipo en el `.cex` y el certificador acaba abriendo la foto y
// tecleándola — teniéndola nosotros en Drive desde que el instalador subió la
// etiqueta al slot `FOTO_PLACA_CALDERA_ANTES`, que precisamente se sube a
// resolución original para que ese número se lea.
//
// Las fotos NO llegan del navegador: se cogen de la carpeta del expediente, que
// es la fuente de verdad de qué ficheros hay (regla 20). Se admite además soltar
// una foto suelta (multipart `files[]`) para el caso en que la placa se fotografíe
// en la visita y todavía no esté subida.
//
// REGLA — se PROPONE, y al aplicar solo se rellenan HUECOS. Lo que hay escrito lo
// puso una persona con la caldera delante; una máquina que lee una foto movida no
// puede pisarlo. Y el COMBUSTIBLE no se escribe NUNCA: de él cuelgan el
// rendimiento de la tabla, el ahorro y la propuesta que el cliente ya firmó, así
// que una discrepancia es un hallazgo que mira una persona, no una corrección.
//
// ACCESO — la usa el CERTIFICADOR, que es quien tiene el edificio delante. Iba
// `staffOnly` y en la ventana de la envolvente —que es SUYA (`internalOnly`)— el
// botón «Leer la placa» le devolvía un 403. Se acota a SUS expedientes: la
// lectura cuesta una llamada de pago a Gemini (~0,001 € y ~4 s) y escribe en la
// instalación, así que no puede hacerse sobre el expediente de otro.
const placaUpload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 6 },
});

router.post('/:id/placa-caldera/ocr', suyoSiCertificador, (req, res, next) => {
    placaUpload.array('files', 6)(req, res, (err) => {
        if (err) {
            if (err.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'Alguna foto supera los 25 MB.' });
            return res.status(400).json({ error: 'No se pudieron procesar las fotos.' });
        }
        next();
    });
}, async (req, res) => {
    try {
        const aplicar = req.body?.aplicar === true || req.body?.aplicar === 'true';

        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, instalacion')
            .eq('id', req.params.id)
            .maybeSingle();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const placaOcr = require('../services/placaOcrService');
        const files = req.files || [];

        // Con qué funciona la caldera. No es un adorno: las calderas antiguas de
        // fundición son POLICOMBUSTIBLE y su placa declara una potencia por
        // combustible, así que sin este dato no se puede elegir la buena. Se pide
        // solo el subcampo, nunca `datos_calculo` entero (regla 22).
        let fuelType = null;
        if (exp.oportunidad_id) {
            const { data: op } = await supabase
                .from('oportunidades')
                .select('fuel:datos_calculo->inputs->>fuelType')
                .eq('id', exp.oportunidad_id).maybeSingle();
            fuelType = op?.fuel || null;
        }
        const combustible = placaOcr.combustibleDeclarado(exp.instalacion, { fuelType });

        let lectura;
        if (files.length) {
            lectura = await placaOcr.leerPlacaCaldera(files, { combustible });
        } else {
            // La carpeta se resuelve con el MISMO camino que el resto del expediente,
            // en vez de traerse `datos_calculo` entero (86 KB de media — regla 22).
            const { carpetaDeExpediente } = require('../services/expedienteFolderSync');
            const folderId = await carpetaDeExpediente(exp);
            if (!folderId) return res.status(400).json({ error: 'El expediente no tiene carpeta de Drive.' });
            lectura = await placaOcr.leerPlacaCaldera(
                { datos_calculo: { drive_folder_id: folderId } }, { combustible });
        }

        if (lectura.sin_fotos) {
            return res.status(404).json({
                error: 'No hay fotos de la caldera ni de su placa en el expediente.',
                avisos: lectura.avisos,
            });
        }

        const inst = exp.instalacion || {};
        const cal = { ...(inst.caldera_antigua_cal || {}) };
        const vacio = (v) => v === null || v === undefined || String(v).trim() === '';
        const leido = lectura.leido || {};

        // Qué se escribiría: solo los huecos. Lo que ya está puesto se devuelve
        // igualmente para que se vean las dos versiones y se decida a la vista.
        const propuesta = [];
        const conflictos = [];
        const proponer = (campo, etiqueta, actual, nuevo) => {
            if (vacio(nuevo)) return;
            if (vacio(actual)) propuesta.push({ campo, etiqueta, valor: nuevo });
            else if (String(actual).trim().toUpperCase() !== String(nuevo).trim().toUpperCase()) {
                conflictos.push({ campo, etiqueta, actual, leido: nuevo });
            }
        };
        proponer('marca', 'Marca', cal.marca, leido.marca);
        proponer('modelo', 'Modelo', cal.modelo, leido.modelo);
        // Un nº de serie DUDOSO (las dos lecturas no coinciden) no se escribe desde
        // aquí: su aviso ya va en `lectura.avisos` con las dos versiones, y se elige
        // en «Leer placas» de Instalación, que sí ofrece escoger entre las dos.
        if (!leido.serie_dudosa) proponer('numero_serie', 'Nº de serie', cal.numero_serie, leido.numero_serie);
        // Un CERO no es una potencia: `potencia_caldera` nace en '' y se guarda
        // como 0 en cuanto alguien abre y guarda Instalación sin tocarlo. Si
        // contara como valor puesto, la placa saldría como «conflicto» contra un
        // dato que no existe y no se rellenaría el hueco que sí hay.
        const potActual = [inst.potencia_caldera_kw, inst.potencia_caldera]
            .map(Number).find((n) => n > 0) || null;
        proponer('potencia_caldera_kw', 'Potencia (kW)', potActual, lectura.potencia_kw);

        let escrito = [];
        if (aplicar && propuesta.length) {
            const nueva = { ...inst, caldera_antigua_cal: cal };
            for (const p of propuesta) {
                if (p.campo === 'potencia_caldera_kw') nueva.potencia_caldera_kw = p.valor;
                else cal[p.campo] = p.valor;
                escrito.push(p.campo);
            }
            // La app CLONA la caldera de calefacción en la de ACS mientras sea la
            // misma (`misma_caldera_acs`): si no se hiciera aquí, el CIFO imprimiría
            // la marca en un servicio y un hueco en el otro.
            if (inst.misma_caldera_acs !== false) {
                const acs = { ...(inst.caldera_antigua_acs || {}) };
                for (const p of propuesta) {
                    if (p.campo !== 'potencia_caldera_kw' && vacio(acs[p.campo])) acs[p.campo] = p.valor;
                }
                nueva.caldera_antigua_acs = acs;
            }
            // Huella de qué leyó la máquina y de dónde: una comprobación que se ve
            // una vez y se pierde al cerrar el popup no sirve de nada. Solo
            // metadatos (regla 21).
            nueva.placa_ocr = {
                at: new Date().toISOString(),
                por: req.user?.email || null,
                leido, potencia_kw: lectura.potencia_kw, potencia_base: lectura.potencia_base,
                fotos: (lectura.fotos || []).map((f) => f.name),
                escrito,
            };

            const { error: upErr } = await supabase
                .from('expedientes')
                .update({ instalacion: nueva, updated_at: new Date().toISOString() })
                .eq('id', exp.id);
            if (upErr) return res.status(500).json({ error: 'No se pudo guardar en el expediente.', details: upErr.message });
        }

        res.json({
            success: true,
            leido,
            potencia_kw: lectura.potencia_kw,
            potencia_base: lectura.potencia_base,
            potencia_candidatos: lectura.potencia_candidatos,
            fotos: lectura.fotos,
            propuesta, conflictos,
            escrito: aplicar ? escrito : [],
            avisos: lectura.avisos || [],
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/placa-caldera/ocr:', err.message);
        res.status(err.status && err.status < 500 ? err.status : 500)
           .json({ error: err.message || 'No se ha podido leer la placa.' });
    }
});

// ─── POST /api/expedientes/:id/series-repetidas ───────────────────────────────
// ¿Algún nº de serie de este expediente (caldera que se retira, aerotermia que se
// pone) consta ya en OTRO expediente? Lo pide el módulo Instalación con lo que hay
// EN PANTALLA (`body.instalacion`), antes del autoguardado, para avisar mientras se
// teclea. Solo AVISA: no escribe ni bloquea. Qué es serie y cómo se compara:
// `utils/seriesEquipos.js`.
//
// ACCESO — staffOnly: la respuesta nombra expedientes ajenos, y un certificador
// solo ve los suyos. A él el aviso no le sale (403 y el frontend calla).
router.post('/:id/series-repetidas', staffOnly, async (req, res) => {
    try {
        const { buscarSeriesRepetidas } = require('../services/seriesRepetidas');
        const inst = req.body?.instalacion;
        if (!inst || typeof inst !== 'object') return res.status(400).json({ error: 'Falta la instalación.' });
        res.json(await buscarSeriesRepetidas(inst, req.params.id));
    } catch (err) {
        console.error('Error POST expedientes/:id/series-repetidas:', err.message);
        // Con la BD caída no se contesta «no hay repetidas» (regla 38).
        res.status(503).json({ error: 'No se han podido comprobar los nº de serie.' });
    }
});

// ─── POST /api/expedientes/:id/placas/ocr ─────────────────────────────────────
// Lee de una vez las TRES placas de la obra y rellena con ellas la Instalación:
// la de la CALDERA que se retira y las de la bomba de calor que se pone (unidad
// exterior y unidad interior).
//
// Es el botón de la cabecera del módulo Instalación. Existe porque todos esos
// datos llevan meses en Drive —el instalador sube cada etiqueta a su slot, y los
// tres están en `FULL_RES_SLOTS` precisamente para que esos caracteres se lean—
// y se seguían tecleando a mano abriendo las fotos una a una. El que más duele
// es el nº de serie de la unidad exterior: va impreso en el CIFO, en el Anexo I
// y en la memoria RITE, y sin él no se tramita la ayuda.
//
// ── Qué hace y qué NO hace ───────────────────────────────────────────────────
// · Una lectura POR PLACA, nunca todas juntas: el slot del que sale cada foto ya
//   dice de qué aparato es, así que el modelo solo transcribe y no tiene que
//   decidir cuál es cuál (confundirlas escribiría en el CIFO el nº de serie del
//   aparato que no es). Una placa sin fotos no se manda a leer.
// · El EQUIPO lo decide el catálogo, no el modelo: `casarConCatalogo()` compara
//   códigos normalizados y con dos candidatos NO elige ninguno.
// · El SCOP NO se calcula aquí: se resuelve con las MISMAS funciones del
//   desplegable (`getScopFromModel` / `getScopSeason` de `calculation.js`,
//   importadas por ESM como ya hace `cifoService`), para que un equipo rellenado
//   por la placa y otro elegido a mano no puedan dar números distintos.
//
// REGLA — se PROPONE, y al aplicar solo se rellenan HUECOS. Lo que hay escrito lo
// puso una persona con el aparato delante; una máquina que lee una foto movida no
// puede pisarlo. Lo que difiere sale como CONFLICTO, con las dos versiones a la
// vista, y lo mira una persona.
//
// ACCESO — igual que la de la caldera: la usa también el CERTIFICADOR y se acota
// a SUS expedientes. Cada lectura cuesta una llamada de pago a Gemini (~0,001 €
// por placa) y escribe en la instalación.
router.post('/:id/placas/ocr', suyoSiCertificador, async (req, res) => {
    try {
        const aplicar = req.body?.aplicar === true || req.body?.aplicar === 'true';

        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, instalacion')
            .eq('id', req.params.id)
            .maybeSingle();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const placaOcr = require('../services/placaOcrService');
        const placaEquipoOcr = require('../services/placaEquipoOcrService');

        // Zona climática y combustible salen de la oportunidad. Se piden los
        // subcampos, nunca `datos_calculo` entero (86 KB de media — regla 22).
        let zona = 'D3';
        let fuelType = null;
        if (exp.oportunidad_id) {
            const { data: op } = await supabase
                .from('oportunidades')
                .select('zona:datos_calculo->>zona, zona_in:datos_calculo->inputs->>zona, fuel:datos_calculo->inputs->>fuelType')
                .eq('id', exp.oportunidad_id).maybeSingle();
            zona = String(op?.zona || op?.zona_in || 'D3').toUpperCase();
            fuelType = op?.fuel || null;
        }

        const { carpetaDeExpediente } = require('../services/expedienteFolderSync');
        const folderId = await carpetaDeExpediente(exp);
        if (!folderId) return res.status(400).json({ error: 'El expediente no tiene carpeta de Drive.' });

        // ── Se escribe lo REVISADO, no una lectura nueva ─────────────────────
        // Al aplicar, el popup devuelve la lectura que el usuario ha tenido
        // delante. Volver a leer tendría dos problemas y el segundo es el grave:
        // se pagaría una segunda llamada, y sobre todo el resultado podría no ser
        // el mismo —basta con que alguien haya subido otra foto entre medias—, así
        // que se escribiría algo que nadie ha visto. Mismo criterio que
        // `overrides.cesion` en el Anexo I: se manda exactamente lo revisado.
        const revisado = (aplicar && req.body?.lectura && typeof req.body.lectura === 'object')
            ? req.body.lectura : null;

        // Las dos lecturas van EN PARALELO: son llamadas independientes a Gemini
        // sobre fotos distintas, y en serie el usuario espera el doble mirando un
        // popup quieto. Ninguna puede tumbar a la otra: un expediente sin fotos de
        // la caldera tiene que poder rellenar igual su bomba de calor.
        const combustible = placaOcr.combustibleDeclarado(exp.instalacion, { fuelType });
        const [caldera, equipos] = revisado ? [
            {
                leido: revisado.caldera?.leido || null,
                potencia_kw: revisado.caldera?.potencia_kw ?? null,
                potencia_base: revisado.caldera?.potencia_base ?? null,
                sin_fotos: !!revisado.caldera?.sin_fotos,
                fotos: revisado.fotos || [], avisos: [],
            },
            {
                unidades: {
                    ...(revisado.unidad_exterior ? { exterior: revisado.unidad_exterior } : {}),
                    ...(revisado.unidad_interior ? { interior: revisado.unidad_interior } : {}),
                },
                fotos: [], avisos: [],
                sin_fotos: !revisado.unidad_exterior && !revisado.unidad_interior,
            },
        ] : await Promise.all([
            placaOcr.leerPlacaCaldera({ datos_calculo: { drive_folder_id: folderId } }, { combustible })
                .catch((e) => ({
                    leido: null, potencia_kw: null, fotos: [], sin_fotos: true,
                    avisos: [`No se ha podido leer la placa de la caldera: ${e.message}`],
                })),
            placaEquipoOcr.leerPlacasAerotermia(folderId)
                .catch((e) => ({
                    unidades: {}, fotos: [], sin_fotos: true,
                    avisos: [`No se han podido leer las placas del equipo nuevo: ${e.message}`],
                })),
        ]);

        const avisos = [...(caldera.avisos || []), ...(equipos.avisos || [])];
        if (caldera.sin_fotos && equipos.sin_fotos) {
            return res.status(404).json({ error: 'No hay fotos de placas en el expediente.', avisos });
        }

        // Qué equipo dicen las placas, qué se escribiría (solo huecos), qué choca
        // con lo escrito y qué nº de serie es dudoso: TODO eso vive en
        // `services/placasInstalacion.js`, que usa también la skill
        // `generar-cee-inicial` — una placa leída por la skill y otra por este
        // botón tienen que escribir lo mismo.
        const { proponerPlacas } = require('../services/placasInstalacion');
        const r = await proponerPlacas({
            exp, zona, caldera, equipos, aplicar,
            equipoId: req.body?.equipo_id ?? null,
            seriesElegidas: req.body?.series_elegidas,
            ponerEquipo: req.body?.aplicar_equipo !== false,
            por: req.user?.email || null,
        });
        // La instalación compuesta no viaja al navegador: el popup recarga el
        // expediente tras aplicar.
        const { instalacion: _nueva, ...respuesta } = r;
        res.json({ success: true, ...respuesta });
    } catch (err) {
        console.error('Error POST expedientes/:id/placas/ocr:', err.message);
        res.status(err.status && err.status < 500 ? err.status : 500)
           .json({ error: err.message || 'No se han podido leer las placas.' });
    }
});


// ─── LA PLACA DE LA UNIDAD EXTERIOR QUE IMPRIME EL CIFO ───────────────────────
// Solo cuando el SCOP_dhw se justifica por el ANEXO VI (`metodo_scop:
// 'independiente'`): ahí el certificado declara SCOP_dhw = COP · F_c y el COP a
// A7/W55 NO lo publican todas las fichas técnicas — está en la placa. Sin
// enseñarla, el verificador ve un COP que no encuentra en la documentación
// aportada y abre una inexactitud (medido el 16/09/2026).
//
// La foto no se sube otra vez: ya está en Drive, en «la pegatina de la máquina de
// fuera», que es la misma de la que el lector de placas saca el nº de serie.
// Aquí solo se dice CUÁL de las que hay se imprime.

// GET → qué placa se va a imprimir, qué otras hay y la imagen para la vista previa.
router.get('/:id/placa-scop-acs', staffOnly, async (req, res) => {
    try {
        const { placaDeExpediente } = require('../services/placaScopAcs');
        const { exp, placa } = await placaDeExpediente(req.params.id, { conImagen: true });
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        res.json(placa);
    } catch (err) {
        console.error('Error GET expedientes/:id/placa-scop-acs:', err.message);
        res.status(500).json({ error: 'No se ha podido leer la placa del expediente.' });
    }
});

// PUT → elegir cuál de las fotos del slot es la que lleva el COP. Se guarda solo
// el driveId y su nombre (regla 21); la foto sigue siendo la de Drive.
router.put('/:id/placa-scop-acs', staffOnly, async (req, res) => {
    const driveId = String(req.body?.driveId || '').trim();
    try {
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, instalacion')
            .eq('id', req.params.id)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const { candidatas, sanearRecorte } = require('../services/placaScopAcs');
        const { carpetaDeExpediente } = require('../services/expedienteFolderSync');
        const folderId = await carpetaDeExpediente(exp).catch(() => null);
        const lista = await candidatas(folderId);

        // Solo se puede elegir una foto que esté en el slot de ESTE expediente: la
        // ruta no vale para apuntar a un fichero cualquiera de Drive.
        const elegida = driveId ? lista.find((c) => c.driveId === driveId) : null;
        if (driveId && !elegida) return res.status(404).json({ error: 'Esa foto no está en el expediente.' });

        // El RECORTE es de ESA foto: se guarda con ella y se pierde al cambiar de
        // foto, que es lo correcto — un encuadre no vale para otra imagen.
        // `recorte: null` explícito es «quitar el recorte»; no mandarlo, conservarlo.
        const previo = exp.instalacion?.placa_scop_acs || {};
        const mismaFoto = elegida && previo.driveId === elegida.driveId;
        const recorte = Object.prototype.hasOwnProperty.call(req.body || {}, 'recorte')
            ? sanearRecorte(req.body.recorte)
            : (mismaFoto ? sanearRecorte(previo.recorte) : null);

        const inst = { ...(exp.instalacion || {}) };
        inst.placa_scop_acs = elegida
            ? {
                driveId: elegida.driveId, name: elegida.name,
                at: new Date().toISOString(), por: req.user?.email || null,
                ...(recorte ? { recorte } : {}),
            }
            : null;

        const { error: upErr } = await supabase
            .from('expedientes')
            .update({ instalacion: inst, updated_at: new Date().toISOString() })
            .eq('id', exp.id);
        if (upErr) return res.status(500).json({ error: 'No se pudo guardar la elección.', details: upErr.message });

        res.json({ ok: true, elegida: inst.placa_scop_acs });
    } catch (err) {
        console.error('Error PUT expedientes/:id/placa-scop-acs:', err.message);
        res.status(500).json({ error: 'No se ha podido guardar la placa elegida.' });
    }
});


// ─── POST /api/expedientes/:id/cee/fecha-registro/leer ────────────────────────
// Relee el JUSTIFICANTE DE REGISTRO que ya está en Drive y dice qué fecha pone.
//
// Existe por los expedientes que se sellaron ANTES de que la app supiera leerlo: su
// `fecha_registro_cee_*` es el día en que alguien subió el papel, no el día en que
// se registró el certificado. Obligar a descargar el PDF y volverlo a subir sería
// pasear un fichero que ya tenemos.
//
// Por defecto solo PROPONE (`aplicar: false`): la fecha que hay puesta puede
// haberla corregido una persona a mano y de ella cuelgan el plazo de la obra y la
// facturación del certificador — misma regla que el OCR del RITE (se rellenan
// huecos, no se pisa lo escrito). Con `aplicar: true` la escribe, que es lo que
// hace el botón cuando el usuario ve las dos fechas delante.
//
// staffOnly: no hay importes, pero es documentación del expediente y cada lectura
// cuesta una llamada de pago.
router.post('/:id/cee/fecha-registro/leer', staffOnly, async (req, res) => {
    try {
        const phase = req.body?.phase === 'final' ? 'final' : 'inicial';
        const aplicar = req.body?.aplicar === true;
        const fechaKey = phase === 'final' ? 'fecha_registro_cee_final' : 'fecha_registro_cee_inicial';

        const { data: exp } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, cee')
            .eq('id', req.params.id)
            .maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const ceeUploadService = require('../services/ceeUploadService');
        const driveService = require('../services/driveService');

        // El enlace del slot es lo primero; si no está (migrados, subidas a mano),
        // se barre la carpeta de la fase, que es la fuente de verdad (regla 20).
        let link = exp.cee?.cee_files?.[phase]?.registro || null;
        if (!link) {
            const folderId = await ceeUploadService.resolveDriveFolderId(exp);
            const enCarpeta = folderId ? await ceeUploadService.scanCeeSection(folderId, phase) : {};
            link = enCarpeta?.registro?.link || null;
        }
        const fileId = driveIdFromLink(link);
        if (!fileId) {
            return res.status(400).json({ error: `No hay justificante de registro del CEE ${phase === 'final' ? 'final' : 'inicial'} en Drive.` });
        }

        let pdf;
        try { pdf = await driveService.getFileContent(fileId); }
        catch (e) { return res.status(400).json({ error: 'No se pudo descargar el justificante de Drive: ' + e.message }); }
        if (!pdf?.length) return res.status(400).json({ error: 'No se pudo descargar el justificante de Drive.' });

        const { resolverFechaRegistro } = require('../services/registroCeeOcrService');
        const lectura = await resolverFechaRegistro(pdf);
        const actual = exp.documentacion?.[fechaKey] || null;

        // Sin fecha legible no hay nada que proponer: la que hay se queda como está.
        if (lectura.origen !== 'justificante') {
            return res.json({ ok: false, phase, actual, leida: null, aviso: lectura.aviso, frase: lectura.frase, aplicada: false });
        }

        let aplicada = false;
        if (aplicar && lectura.fecha !== actual) {
            const doc = { ...(exp.documentacion || {}), [fechaKey]: lectura.fecha };
            const historial = Array.isArray(doc.historial) ? [...doc.historial] : [];
            historial.push({
                id: Date.now().toString() + '_reg_fecha',
                tipo: 'informativo',
                texto: `Fecha de registro del CEE ${phase === 'final' ? 'FINAL' : 'INICIAL'} corregida a ${lectura.fecha}`
                    + `${actual ? ` (antes ${actual})` : ''} leyéndola del justificante`
                    + `${lectura.frase ? `: «${lectura.frase}»` : '.'}`,
                fecha: new Date().toISOString(),
                usuario: req.user?.perfilCompleto?.nombre || 'STAFF',
            });
            doc.historial = historial;
            const { error } = await supabase.from('expedientes').update({ documentacion: doc, updated_at: new Date().toISOString() }).eq('id', exp.id);
            if (error) return res.status(500).json({ error: 'No se pudo guardar la fecha: ' + error.message });
            aplicada = true;
        }

        res.json({
            ok: true, phase, actual,
            leida: lectura.fecha,
            coincide: actual === lectura.fecha,
            numero_registro: lectura.numero_registro,
            frase: lectura.frase,
            aplicada,
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/cee/fecha-registro/leer:', err);
        res.status(500).json({ error: 'Error leyendo el justificante de registro', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/documents/upload ───────────────────────────────
// Sube un documento genérico a una ruta de subcarpetas en Drive.
// Body JSON: { base64, fileName, mimeType, subfolders: ["1.CEE", "CEE INICIAL"] }
router.post('/:id/documents/upload', enforceAuth, async (req, res) => {
    try {
        const { base64, fileName, mimeType, subfolders = [], slotId } = req.body;
        if (!base64 || base64.trim() === '' || !fileName) {
            return res.status(400).json({ error: 'base64 y fileName son obligatorios y no pueden estar vacíos' });
        }

        let { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .maybeSingle();

        // Fallback: Si no se encuentra por UUID, intentar por numero_expediente (para robustez)
        if (!exp) {
            const { data: expSeq } = await supabase
                .from('expedientes')
                .select('*')
                .eq('numero_expediente', req.params.id)
                .maybeSingle();
            exp = expSeq;
        }

        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const { data: op } = await supabase
            .from('oportunidades')
            .select('*')
            .eq('id', exp.oportunidad_id)
            .single();

        // Asegurar que datos_calculo es un objeto (si viene como string de la DB)
        let normalizedDatos = op?.datos_calculo || {};
        if (typeof normalizedDatos === 'string') {
            try { normalizedDatos = JSON.parse(normalizedDatos); } catch(e) { normalizedDatos = {}; }
        }

        const driveFolderId = normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
        console.log(`[POST /documents/upload] ExpID: ${req.params.id}, OpID: ${exp.oportunidad_id}`);
        console.log(`[POST /documents/upload] driveFolderId identified: ${driveFolderId}`);

        if (!driveFolderId) {
            console.error(`[POST /documents/upload] Drive folder missing for opportunity ${exp.oportunidad_id}`);
            return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada' });
        }

        const { getOrCreateSubfolder, saveFileToFolder, findFileByName, archiveExistingToOld } = require('../services/driveService');

        // Navegar/Crear la estructura de subcarpetas
        let currentFolderId = driveFolderId;
        for (const sub of subfolders) {
            console.log(`[POST /documents/upload] Navigating to subfolder: ${sub} (parent: ${currentFolderId})`);
            currentFolderId = await getOrCreateSubfolder(currentFolderId, sub);
        }
        console.log(`[POST /documents/upload] Final target FolderID: ${currentFolderId}`);

        // Versionado: si ya existe un archivo con el mismo nombre, moverlo a "OLD"
        // como `{base}_OLD`, `{base}_OLD1`, `{base}_OLD2`…
        const existingId = await findFileByName(currentFolderId, fileName);
        if (existingId) {
            const archived = await archiveExistingToOld(currentFolderId, existingId, fileName);
            if (archived) console.log(`[POST /documents/upload] Versionado: '${fileName}' → OLD/'${archived}'`);
        }

        const fileBuffer = Buffer.from(base64, 'base64');
        let result;
        try {
            result = await saveFileToFolder(currentFolderId, fileName, mimeType || 'application/octet-stream', fileBuffer, { throwOnError: true });
        } catch (driveErr) {
            console.error(`[POST /documents/upload] Fallo al subir '${fileName}' a Drive (folder ${currentFolderId}): ${driveErr.message}`);
            return res.status(502).json({ error: `Error al subir el archivo a Drive: ${driveErr.message}` });
        }

        if (!result) return res.status(500).json({ error: 'Error al subir el archivo a Drive' });

        // Hacer el archivo público (anyone with link → reader). Necesario para que el iframe
        // /preview funcione desde el navegador del usuario aunque no esté logueado con la cuenta de Brokergy.
        try {
            const { setFolderPublic } = require('../services/driveService');
            await setFolderPublic(result.id, 'reader');
        } catch (permErr) {
            console.warn(`[POST /documents/upload] No se pudo hacer público el archivo ${result.id}: ${permErr.message}`);
        }

        // El JUSTIFICANTE DE REGISTRO del CEE trae impresa su fecha, y es la que hay
        // que sellar: hasta ahora se sellaba el día de la subida, y un registro de
        // hace semanas —lo normal cuando alguien pone un expediente al día— quedaba
        // fechado hoy. Se devuelve leída para que la rejilla la use en lugar de
        // `today`; si no se puede leer, `fecha_registro` viene a null y la rejilla
        // sigue haciendo lo de siempre.
        const { fechaRegistroDeSubida } = require('../services/registroCeeOcrService');
        const lectura = await fechaRegistroDeSubida({ slotId, fileName, buffer: fileBuffer });

        res.json({
            drive_link: result.link,
            drive_id: result.id,
            ...(lectura ? {
                fecha_registro: lectura.fecha,
                fecha_registro_origen: lectura.origen,
                fecha_registro_aviso: lectura.aviso,
                fecha_registro_frase: lectura.frase,
            } : {}),
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/documents/upload:', err);
        res.status(500).json({ error: 'Error al subir el documento', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/memoria-rite/generate ──────────────────────────
// Genera la MEMORIA TÉCNICA RITE (.docx) + la GUÍA DE ALTA JE6 (.pdf) llamando al
// microservicio `rite-generator`, sube ambos ficheros a la subcarpeta Drive
// "7. LEGALIZACION RITE" del expediente (con el OAuth propio de la app) y devuelve
// los enlaces. El frontend persiste cert_rite_drive_link (igual que el CIFO).
//
// El microservicio es un generador puro (sin BD ni Drive): este backend le pasa
// los datos ya resueltos (expediente + cliente + oportunidad + instalador) en la
// misma forma que espera lib/supabase_client.normalizar.

// buildRitePayloads (el payload exp + instalador del microservicio): vive en
// services/riteGenerador.js, fuente única con la app RITE (memoria suelta).

// Carga expediente + cliente + oportunidad + instalador (misma resolución que GET /:id).
async function loadRiteContext(idOrNum) {
    let { data: exp } = await supabase.from('expedientes').select('*').eq('id', idOrNum).maybeSingle();
    if (!exp) {
        const { data: bySeq } = await supabase.from('expedientes').select('*').eq('numero_expediente', idOrNum).maybeSingle();
        exp = bySeq;
    }
    if (!exp) return null;
    const [{ data: cli }, { data: op }] = await Promise.all([
        supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle(),
        supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle()
    ]);
    let normalizedDatos = op?.datos_calculo || {};
    if (typeof normalizedDatos === 'string') { try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; } }
    let pres = null, presReal = null, firmanteDelegado = false;
    const targetInstId = exp.instalacion?.instalador_id || op?.prescriptor_id || exp.instalador_asociado_id;
    if (targetInstId) {
        const { data: p } = await supabase.from('prescriptores').select('*').eq('id_empresa', targetInstId).maybeSingle();
        // Si el instalador asignado no está habilitado en Industria, la memoria y
        // el certificado van a nombre del instalador habilitado que firma por él.
        // `presReal` conserva el asignado: es a QUIEN se avisa (ver /send).
        const r = await resolveInstaladorFirmante(p, supabase);
        // Si la empresa tiene VARIOS técnicos habilitados y en este expediente se
        // eligió otro que el de por defecto, la memoria sale a nombre de ESE.
        pres = aplicarTecnicoRite(r.firmante, exp.documentacion?.memoria_rite_tecnico?.dni);
        presReal = r.real;
        firmanteDelegado = r.delegado;
    }
    // Potencias que no se guardaron en el expediente pero constan en el catálogo del
    // modelo. Se resuelven ANTES de validar y de construir el payload para que el
    // barrido y el documento vean exactamente el mismo dato.
    exp.instalacion = await resolvePotenciasCatalogo(exp.instalacion, supabase);
    // Superficie / zona climática / nº de plantas: los expedientes MIGRADOS no
    // pasan por la calculadora, así que sus `inputs` vienen vacíos. Se rescatan
    // del CEE del propio expediente y del Catastro (con la RC que ya tenemos) y
    // se persisten, en vez de pedírselos al usuario en "DATOS FALTANTES".
    ({ datosCalculo: normalizedDatos } = await resolveFincaInputs(
        { exp, op, datosCalculo: normalizedDatos }, supabase));
    return { exp, cli, op, normalizedDatos, pres, presReal, firmanteDelegado };
}

// ─── GET /api/expedientes/:id/memoria-rite/check ───────────────────────────────
// Barrido de datos faltantes para la Memoria RITE. Es la MISMA función que usa
// /generate, así que el popup del frontend y el 422 del backend nunca divergen:
// el frontend no reimplementa las reglas, las pregunta.
router.get('/:id/memoria-rite/check', enforceAuth, async (req, res) => {
    try {
        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { exp, cli, op, normalizedDatos, pres, presReal } = ctx;
        const missing = validateMemoriaRite({ exp, cli, op: { ...op, datos_calculo: normalizedDatos }, pres, presReal });
        // Datos que el frontend pide en un popup antes de generar: las potencias
        // son del MODELO y van al catálogo; el emplazamiento va al expediente.
        const potencias = await potenciasCatalogoPendientes(exp.instalacion, supabase);
        res.json({
            missing, potencias,
            situadoEn: situadoEnPendiente(exp) ? { opciones: SITUADO_EN_OPCIONES } : null,
            // Fecha de pruebas: null si el dato es fiable; si es ambiguo (varias
            // facturas y ninguna identificada como térmica) devuelve la propuesta
            // y las facturas para que el usuario ELIJA en vez de adivinar.
            fechaPruebas: fechaPruebasPendiente(exp.documentacion || {}),
            // Estancias por planta para la tabla de cargas térmicas: la superficie y
            // las plantas son las MISMAS que usa el generador (inputs resueltos por
            // loadRiteContext), y `guardado` lo que se confirmó la última vez.
            locales: {
                superficie: parseFloat(normalizedDatos?.inputs?.superficie) || null,
                plantas: parseInt(normalizedDatos?.inputs?.plantas, 10) || 1,
                guardado: exp.documentacion?.rite_locales || null,
            },
        });
    } catch (err) {
        console.error('Error GET expedientes/:id/memoria-rite/check:', err);
        res.status(500).json({ error: 'Error al validar la Memoria RITE', details: err.message });
    }
});

// ─── PUT /api/expedientes/:id/memoria-rite/locales ─────────────────────────────
// Guarda las ESTANCIAS por planta que se confirman en el popup previo a generar la
// Memoria RITE. De aquí sale la tabla de cargas térmicas: el nombre, la orientación
// y los m² ya vienen resueltos (fuente única en frontend logic/localesRite.js) y el
// generador solo aplica el factor de la zona. Se escribe con la RPC de MERGE y la
// clave está en CLAVES_PROTEGIDAS: el autoguardado de la ficha no la toca.
const MAX_LOCALES_RITE = 25; // filas de la tabla de la plantilla oficial de la JCCM
// Emisor de UNA planta cuando no es el de la instalación (cascada con suelo radiante
// abajo y conductos arriba, 26RES080_57). Espejo de EMISORES_PLANTA en localesRite.js.
const EMISORES_PLANTA_RITE = ['suelo_radiante', 'radiadores_convencionales', 'radiadores_baja_temp', 'splits', 'conductos'];
router.put('/:id/memoria-rite/locales', staffOnly, async (req, res) => {
    try {
        const body = req.body || {};
        const plantas = Array.isArray(body.plantas) ? body.plantas : null;
        if (!plantas) return res.status(400).json({ error: 'Faltan las plantas' });
        const limpias = plantas.map(p => {
            const emisor = String(p?.emisor || '').trim().toLowerCase();
            return {
                planta: String(p?.planta ?? '0').slice(0, 4),
                ...(EMISORES_PLANTA_RITE.includes(emisor) ? { emisor } : {}),
                locales: (Array.isArray(p?.locales) ? p.locales : []).map(l => ({
                    tipo: String(l?.tipo || '').toLowerCase().slice(0, 20),
                    nombre: String(l?.nombre || '').toUpperCase().slice(0, 40),
                    orientacion: String(l?.orientacion || '-').toUpperCase().slice(0, 3),
                    m2: Math.max(0, Number(l?.m2) || 0),
                    manual: !!l?.manual,
                })).filter(l => l.nombre),
            };
        });
        const n = limpias.reduce((s, p) => s + p.locales.length, 0);
        if (!n) return res.status(400).json({ error: 'No hay ninguna estancia' });
        if (n > MAX_LOCALES_RITE) {
            return res.status(400).json({ error: `La tabla de la memoria admite ${MAX_LOCALES_RITE} estancias y hay ${n}` });
        }
        const { data: exp } = await supabase.from('expedientes').select('id').eq('id', req.params.id).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const valor = {
            superficie: Number(body.superficie) || null,
            plantas: limpias,
            at: new Date().toISOString(),
            por: req.user?.email || req.user?.nombre || null,
        };
        const { error } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: exp.id, p_field: 'rite_locales', p_value: valor,
        });
        if (error) throw error;
        res.json({ ok: true, rite_locales: valor });
    } catch (err) {
        console.error('Error PUT expedientes/:id/memoria-rite/locales:', err);
        res.status(500).json({ error: 'No se pudieron guardar las estancias', details: err.message });
    }
});

// ─── PUT /api/expedientes/:id/memoria-rite/tecnico ─────────────────────────────
// QUÉ TÉCNICO firma la Memoria RITE de ESTE expediente, cuando la empresa tiene
// varios habilitados (`prescriptores.tecnicos_firmantes_rite`). Body: { dni } —
// null o el del técnico por defecto vuelve al de por defecto. El nombre lo
// resuelve el servidor desde la ficha, nunca del body. RPC de MERGE + clave en
// CLAVES_PROTEGIDAS: el autoguardado de la ficha no la pisa.
router.put('/:id/memoria-rite/tecnico', staffOnly, async (req, res) => {
    try {
        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { data: p } = await supabase.from('prescriptores').select('*')
            .eq('id_empresa', ctx.pres?.id_empresa || '').maybeSingle();
        const dni = (req.body?.dni || '').toString().trim().toUpperCase() || null;
        let elegido = null;
        if (dni && p) {
            const t = aplicarTecnicoRite(p, dni);
            if (t === p && String(p.tecnico_firmante_dni || '').toUpperCase() !== dni) {
                return res.status(400).json({ error: 'Ese técnico no está en la ficha de la empresa' });
            }
            // El de por defecto no se guarda: así, si mañana cambia en la ficha, se sigue.
            if (t !== p) elegido = { dni, nombre: [t.tecnico_firmante_nombre, t.tecnico_firmante_apellidos].filter(Boolean).join(' ') };
        }
        const valor = { dni: elegido?.dni || null, nombre: elegido?.nombre || null, at: new Date().toISOString(), por: req.user?.email || null };
        const { error } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: ctx.exp.id, p_field: 'memoria_rite_tecnico', p_value: valor,
        });
        if (error) throw error;
        res.json({ ok: true, memoria_rite_tecnico: valor });
    } catch (err) {
        console.error('Error PUT expedientes/:id/memoria-rite/tecnico:', err);
        res.status(500).json({ error: 'No se pudo guardar el técnico firmante', details: err.message });
    }
});

// generarRiteFiles (la llamada al microservicio): vive en services/riteGenerador.js.

router.post('/:id/memoria-rite/generate', enforceAuth, async (req, res) => {
    try {
        // 1) Cargar contexto (exp + cliente + oportunidad + instalador)
        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { exp, cli, op, normalizedDatos, pres, presReal } = ctx;

        // 2) Validación (defensa en profundidad; el frontend ya valida y abre el popup)
        const missing = validateMemoriaRite({ exp, cli, op: { ...op, datos_calculo: normalizedDatos }, pres, presReal });
        if (missing.length > 0) {
            return res.status(422).json({ error: 'Faltan datos para generar la Memoria RITE', missing });
        }

        // 3) Generar vía microservicio
        const { expPayload, instaladorPayload, fechas } = buildRitePayloads({ exp, cli, op, normalizedDatos, pres });
        let files;
        try {
            files = await generarRiteFiles(expPayload, instaladorPayload, fechas);
        } catch (svcErr) {
            const detail = svcErr.response?.data?.detail || svcErr.message;
            console.error('[memoria-rite] Error llamando al microservicio RITE:', detail);
            return res.status(502).json({ error: 'El servicio de generación RITE no está disponible', details: detail });
        }
        if (!Array.isArray(files) || files.length === 0) {
            return res.status(502).json({ error: 'El servicio RITE no devolvió documentos' });
        }

        // 4) Localizar carpeta Drive del expediente
        const driveFolderId = normalizedDatos?.drive_folder_id
            || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
        if (!driveFolderId) {
            return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada' });
        }

        const {
            getOrCreateSubfolder, saveFileToFolder, setFolderPublic,
            findFileByName, archiveExistingToOld
        } = require('../services/driveService');

        const riteFolderId = await getOrCreateSubfolder(driveFolderId, '7. LEGALIZACION RITE');

        let memoriaLink = null;
        let memoriaPdfLink = null;
        let guiaLink = null;
        let borradorLink = null;
        // A Drive van los MISMOS 3 documentos que se envían al instalador: memoria
        // (.docx), memoria (.pdf) y borrador del certificado. La GUÍA JE6 es una
        // chuleta para copiar los datos en la plataforma de la JCCM, no un
        // documento del expediente: se genera y se puede descargar, pero no se
        // archiva (antes quedaban 4 ficheros en la carpeta).
        const esGuiaJE6 = (f) => (f.name || '').toUpperCase().includes('GUIA_JE6');
        for (const f of files.filter(f => !esGuiaJE6(f))) {
            const buffer = Buffer.from(f.base64, 'base64');

            // Versionado: si ya existe un fichero con ese nombre, moverlo a OLD
            // como `{base}_OLD`, `{base}_OLD1`, `{base}_OLD2`…
            const existingId = await findFileByName(riteFolderId, f.name);
            if (existingId) await archiveExistingToOld(riteFolderId, existingId, f.name);

            const result = await saveFileToFolder(riteFolderId, f.name, f.mimetype, buffer);
            if (!result) return res.status(500).json({ error: `Error al subir '${f.name}' a Drive` });
            try { await setFolderPublic(result.id, 'reader'); } catch (e) { /* no bloqueante */ }

            // Distinguir por nombre: memoria .docx, memoria .pdf, borrador.
            const name = (f.name || '').toUpperCase();
            if (name.endsWith('.DOCX')) memoriaLink = result.link;
            else if (name.includes('BORRADOR_CERTIFICADO')) borradorLink = result.link;
            else if (name.includes('MEMORIA_RITE') && name.endsWith('.PDF')) memoriaPdfLink = result.link;
        }

        if (!memoriaLink) return res.status(500).json({ error: 'No se obtuvo el enlace de la Memoria RITE' });

        return res.json({
            // La Memoria (Word) que generamos NOSOTROS va en su propio campo. Antes
            // se guardaba en `cert_rite_drive_link`, que es donde la subida pública
            // deja el CERTIFICADO RITE que nos devuelve el instalador: generar la
            // memoria dejaba el expediente diciendo que el RITE ya estaba aportado
            // —y esa es la condición que permite emitir el CIFO—. Ver
            // logic/instaladorPendientes.js y scripts/separar_memoria_rite_de_certificado.js.
            memoria_rite_docx_link: memoriaLink,
            memoria_rite_pdf_link: memoriaPdfLink,
            // La guía JE6 ya no se archiva; se devuelve null y el frontend conserva
            // el enlace anterior si el expediente lo tenía de antes.
            memoria_rite_guia_link: guiaLink,
            borrador_cert_rite_link: borradorLink
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/memoria-rite/generate:', err);
        res.status(500).json({ error: 'Error al generar la Memoria RITE', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/memoria-rite/send ──────────────────────────────
// Envía al INSTALADOR (email y/o WhatsApp) la Memoria RITE (.docx) + el Borrador
// del Certificado (.pdf) con un mensaje. Genera los ficheros frescos vía el
// microservicio. Body: { channels: ['email','whatsapp'], message }.
router.post('/:id/memoria-rite/send', enforceAuth, async (req, res) => {
    try {
        const { channels = [], message = '', to, phone, recipients } = req.body || {};
        const chans = Array.isArray(channels) ? channels : [];
        if (!chans.includes('email') && !chans.includes('whatsapp')) {
            return res.status(400).json({ error: 'Indica al menos un canal (email/whatsapp)' });
        }

        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { exp, cli, op, normalizedDatos, pres, presReal } = ctx;
        if (!pres) return res.status(400).json({ error: 'El expediente no tiene instalador asignado' });

        // Destinatarios. Si el frontend manda `recipients` (varios contactos elegidos
        // en el popup), se envía a todos. Compatibilidad: `to`/`phone` = un solo
        // destinatario; si no llega nada, fallback al contacto del prescriptor.
        // OJO: el fallback usa el instalador REAL asignado (el que factura y con el
        // que hablamos), no el que firma los documentos por él. Los DATOS del
        // documento sí salen del firmante — ver utils/instaladorFirmante.js.
        const dest0 = presReal || pres;
        const useContact = dest0.contacto_notificaciones_activas === true || dest0.contacto_notificaciones_activas === 'true';
        let destinatarios;
        if (Array.isArray(recipients) && recipients.length) {
            destinatarios = recipients.map(r => ({
                nombre: (r?.nombre || '').toString().trim(),
                email: (r?.email || '').toString().trim(),
                tlf: (r?.phone || r?.tlf || '').toString().trim(),
            }));
        } else {
            const instEmail = ((to || (useContact ? (dest0.email_contacto || dest0.email) : dest0.email)) || '').trim();
            const instTlf = ((phone || (useContact ? (dest0.tlf_contacto || dest0.tlf || dest0.telefono) : (dest0.tlf || dest0.telefono))) || '').trim();
            destinatarios = [{
                nombre: useContact ? (dest0.nombre_contacto || dest0.razon_social || '') : (dest0.nombre_responsable || dest0.razon_social || ''),
                email: instEmail, tlf: instTlf,
            }];
        }

        // Generar ficheros frescos vía microservicio
        const { expPayload, instaladorPayload, fechas } = buildRitePayloads({ exp, cli, op, normalizedDatos, pres });
        let files;
        try {
            files = await generarRiteFiles(expPayload, instaladorPayload, fechas);
        } catch (svcErr) {
            return res.status(502).json({ error: 'El servicio de generación RITE no está disponible', details: svcErr.response?.data?.detail || svcErr.message });
        }
        if (!Array.isArray(files) || !files.length) return res.status(502).json({ error: 'El servicio RITE no devolvió documentos' });
        const U = (f) => (f.name || '').toUpperCase();
        const memoria = files.find(f => U(f).endsWith('.DOCX'));
        const memoriaPdf = files.find(f => U(f).includes('MEMORIA_RITE') && U(f).endsWith('.PDF'));
        const borrador = files.find(f => U(f).includes('BORRADOR_CERTIFICADO'));
        if (!memoria || !borrador) return res.status(500).json({ error: 'Faltan documentos generados (memoria o borrador)' });

        // Se envían 3 ficheros: Memoria (Word) + Memoria (PDF) + Borrador del certificado.
        const docsEnviar = [memoria, memoriaPdf, borrador].filter(Boolean);

        // Envía a UN destinatario por los canales seleccionados. Devuelve el detalle por canal.
        async function sendToOne(dest) {
            const out = { nombre: dest.nombre || '', email: null, whatsapp: null };
            const destEmail = (dest.email || '').trim();
            const destTlf = (dest.tlf || '').trim();

            if (chans.includes('email')) {
                if (!destEmail) { out.email = { ok: false, error: 'Sin email' }; }
                else {
                    try {
                        // Saltos en <br> y maquetado con tablas: Outlook usa el motor de Word,
                        // que ignora `white-space:pre-wrap` (el mensaje llegaba de una pieza).
                        const safeMsg = (message || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\r\n|\r|\n/g, '<br>');
                        const html = `
                          <table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" align="center" style="width:600px;max-width:600px;font-family:Arial,Helvetica,sans-serif;border:1px solid #eee;border-radius:12px;">
                            <tr><td bgcolor="#ea580c" style="background:#ea580c;background-image:linear-gradient(135deg,#f59e0b,#ea580c);padding:24px 28px;color:#fff;border-radius:12px 12px 0 0;">
                              <h1 style="margin:0;font-family:Arial,Helvetica,sans-serif;font-size:20px;line-height:26px;letter-spacing:.5px;color:#fff;">BROKERGY</h1>
                              <p style="margin:4px 0 0;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:#FFE7D0;">Ingeniería Energética · Documentación RITE</p>
                            </td></tr>
                            <tr><td style="padding:24px 28px;font-family:Arial,Helvetica,sans-serif;color:#222;font-size:14px;line-height:22px;">${safeMsg}</td></tr>
                            <tr><td style="padding:0 28px 24px;font-family:Arial,Helvetica,sans-serif;color:#555;font-size:12px;line-height:18px;">
                              📎 Adjuntos: <b>Memoria Técnica RITE</b> (Word${memoriaPdf ? ' y PDF' : ''}) y <b>Borrador del Certificado de Instalación Térmica</b> (PDF).
                            </td></tr>
                          </table>`;
                        await emailService.sendMail({
                            to: destEmail,
                            subject: `Documentación RITE — Expediente ${exp.numero_expediente}`,
                            html,
                            text: message || '',
                            attachments: docsEnviar.map(f => ({ filename: f.name, content: Buffer.from(f.base64, 'base64') }))
                        });
                        out.email = { ok: true, to: destEmail };
                    } catch (e) { out.email = { ok: false, error: e.message }; }
                }
            }

            if (chans.includes('whatsapp')) {
                if (!destTlf) { out.whatsapp = { ok: false, error: 'Sin teléfono' }; }
                else {
                    try {
                        const st = whatsappService.getStatus();
                        if (!st || !st.ready) throw new Error('WhatsApp no está conectado');
                        // 1º el borrador con el mensaje; luego memoria Word y PDF.
                        const orden = [
                            { f: borrador, caption: message || undefined },
                            { f: memoria, caption: 'Memoria Técnica RITE (Word) — revisar y firmar.' },
                            { f: memoriaPdf, caption: 'Memoria Técnica RITE (PDF) — si no hace falta editar.' }
                        ].filter(x => x.f);
                        for (const { f, caption } of orden) {
                            await whatsappService.sendMedia(destTlf,
                                { base64: f.base64, filename: f.name, mimetype: f.mimetype || 'application/pdf' },
                                { caption, asDocument: true });
                        }
                        out.whatsapp = { ok: true, phone: destTlf };
                    } catch (e) { out.whatsapp = { ok: false, error: e.message }; }
                }
            }
            return out;
        }

        // Envío secuencial (WhatsApp tiene rate-limit propio; evitamos ráfagas).
        const results = [];
        for (const dest of destinatarios) results.push(await sendToOne(dest));

        const anyOk = results.some(r => (r.email && r.email.ok) || (r.whatsapp && r.whatsapp.ok));
        // Compatibilidad: top-level email/whatsapp del primer destinatario.
        const first = results[0] || {};
        return res.status(anyOk ? 200 : 502).json({
            results,
            email: first.email,
            whatsapp: first.whatsapp,
            contacto: { nombre: first.nombre || '', email: (destinatarios[0] || {}).email || '', tlf: (destinatarios[0] || {}).tlf || '' },
        });
    } catch (err) {
        console.error('Error POST expedientes/:id/memoria-rite/send:', err);
        res.status(500).json({ error: 'Error al enviar la documentación RITE', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/memoria-rite/files ─────────────────────────────
// Genera y devuelve los ficheros RITE en base64 (memoria + guía + borrador) SIN
// tocar Drive ni BD. Lo usa el popup para "Descargar".
router.post('/:id/memoria-rite/files', enforceAuth, async (req, res) => {
    try {
        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { exp, cli, op, normalizedDatos, pres } = ctx;
        const { expPayload, instaladorPayload, fechas } = buildRitePayloads({ exp, cli, op, normalizedDatos, pres });
        let files;
        try {
            files = await generarRiteFiles(expPayload, instaladorPayload, fechas);
        } catch (svcErr) {
            return res.status(502).json({ error: 'El servicio de generación RITE no está disponible', details: svcErr.response?.data?.detail || svcErr.message });
        }
        if (!Array.isArray(files) || !files.length) return res.status(502).json({ error: 'El servicio RITE no devolvió documentos' });
        return res.json({ files });
    } catch (err) {
        console.error('Error POST expedientes/:id/memoria-rite/files:', err);
        res.status(500).json({ error: 'Error al generar los documentos RITE', details: err.message });
    }
});

// El CIFO que viaja al instalador es el borrador GUARDADO EN DRIVE (el que le
// sirve su enlace de firma), no uno rasterizado de nuevo. Fuente única del envío
// (/instalador/enviar) y de su vista previa (/instalador/cifo-borrador): lo que
// se revisa y lo que se adjunta son los mismos bytes.
async function descargarCifoBorrador(link) {
    if (!link) return { status: 422, error: 'No hay un Certificado CIFO generado que enviar. Genéralo primero desde el expediente.' };
    const m = String(link).match(/\/file\/d\/([A-Za-z0-9_-]+)/) || String(link).match(/[?&]id=([A-Za-z0-9_-]+)/);
    if (!m) return { status: 422, error: 'No se pudo resolver el fichero del CIFO en Drive' };
    let buffer;
    try { buffer = await require('../services/driveService').getFileContent(m[1]); }
    catch (e) { buffer = null; }
    if (!buffer || !buffer.length) return { status: 502, error: 'No se pudo descargar el CIFO desde Drive.' };
    return { buffer: Buffer.from(buffer) };
}

// ─── GET /api/expedientes/:id/instalador/cifo-borrador ────────────────────────
// El PDF del CIFO tal y como se va a mandar, para el visor del popup «Enviar al
// instalador» que se abre desde la documentación RITE. No toca Drive ni BD.
router.get('/:id/instalador/cifo-borrador', staffOnly, async (req, res) => {
    try {
        const { data: exp, error } = await supabase
            .from('expedientes').select('numero_expediente, documentacion').eq('id', req.params.id).maybeSingle();
        if (error) return res.status(503).json({ error: 'No se pudo leer el expediente' });
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { estadoInstalador } = await loadInstaladorPendientes();
        const r = await descargarCifoBorrador(estadoInstalador(exp.documentacion || {}).cifo.borrador);
        if (r.error) return res.status(r.status).json({ error: r.error });
        res.json({ name: `${exp.numero_expediente || req.params.id} - Certificado_CIFO.pdf`, base64: r.buffer.toString('base64') });
    } catch (err) {
        console.error('Error GET expedientes/:id/instalador/cifo-borrador:', err);
        res.status(500).json({ error: 'Error al leer el CIFO', details: err.message });
    }
});

// ─────────────────────────────────────────────────────────────────────────────
// POST /api/expedientes/:id/instalador/enviar
// ─────────────────────────────────────────────────────────────────────────────
// EL paquete del instalador: el CIFO para firmar, la documentación RITE para
// registrar, o LAS DOS COSAS en un solo mensaje y con un solo enlace.
//
// Por qué existe: al instalador se le pedían por separado y con dos enlaces
// distintos dos tareas que hace del tirón. Ahora el popup comprueba si lo otro
// también falta (fuente única: logic/instaladorPendientes.js) y ofrece mandarlo
// junto — el mismo gesto que el Anexo I + Cesión con el cliente.
//
// REGLA — el adjunto del CIFO se DESCARGA DE DRIVE, no se vuelve a rasterizar.
// Lo que el instalador firma es el PDF que le sirve su enlace público desde
// `cert_cifo_drive_link` (regla 24). Rasterizar el HTML otra vez aquí produciría
// un adjunto que PUEDE no ser byte a byte el mismo documento que va a firmar —
// es justo el fallo que ya se pagó cuando el email y el WhatsApp rasterizaban
// cada uno su propio HTML. Por eso el modal guarda primero (replaceExisting) y
// nos pasa el enlace resultante en `cifoDriveLink`.
//
// REGLA — sin CIFO borrador NO se manda el CIFO. Nunca se genera aquí "por si
// acaso": un CIFO que nadie ha revisado vuelve firmado y hay que rechazarlo.
// Igual con el RITE: solo se genera si el expediente pasa su propia validación
// (GET /memoria-rite/check), que es la que evita memorias con huecos.
//
// Body: { docs:['cifo','rite'], channels:['email','whatsapp'], message,
//         recipients:[{nombre,email,phone}], cifoDriveLink?, plantilla?, from? }
router.post('/:id/instalador/enviar', enforceAuth, async (req, res) => {
    const driveService = require('../services/driveService');
    try {
        const { docs = [], channels = [], message = '', recipients, cifoDriveLink, plantilla = 'primera', from,
            firmanteCifo = null } = req.body || {};
        const wants = ['cifo', 'rite'].filter(k => docs.includes(k));
        const chans = ['email', 'whatsapp'].filter(c => (Array.isArray(channels) ? channels : []).includes(c));
        if (!wants.length) return res.status(400).json({ error: 'Indica al menos un documento (cifo/rite)' });
        if (!chans.length) return res.status(400).json({ error: 'Indica al menos un canal (email/whatsapp)' });

        const ctx = await loadRiteContext(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { exp, cli, op, normalizedDatos, pres, presReal } = ctx;
        const numexpte = exp.numero_expediente || req.params.id;
        const doc = exp.documentacion || {};

        const { estadoInstalador, asuntoInstalador, enlaceInstalador } = await loadInstaladorPendientes();
        const estado = estadoInstalador(doc);
        const APP = process.env.VITE_APP_URL || process.env.APP_URL || 'https://app.brokergy.es';
        const enlace = enlaceInstalador(APP, exp.id);

        // ── Adjuntos ─────────────────────────────────────────────────────────
        // Se preparan TODOS antes de mandar nada: un mensaje que anuncia dos
        // documentos y solo lleva uno es peor que no haberlo mandado.
        const adjuntos = [];   // [{ filename, content: Buffer, mimetype, etiqueta }]

        if (wants.includes('cifo')) {
            // El enlace que acaba de guardar el modal manda sobre el del expediente:
            // el PUT que lo persiste puede no haber aterrizado todavía.
            const r = await descargarCifoBorrador(cifoDriveLink || estado.cifo.borrador);
            if (r.error) {
                return res.status(r.status).json({ error: r.status === 502 ? `${r.error} No se ha enviado nada.` : r.error });
            }
            const buffer = r.buffer;
            adjuntos.push({
                filename: `${numexpte} - Certificado_CIFO.pdf`,
                content: Buffer.from(buffer),
                mimetype: 'application/pdf',
                etiqueta: 'Certificado CIFO — para firmar',
            });
        }

        if (wants.includes('rite')) {
            const { expPayload, instaladorPayload, fechas } = buildRitePayloads({ exp, cli, op, normalizedDatos, pres });
            let files;
            try { files = await generarRiteFiles(expPayload, instaladorPayload, fechas); }
            catch (svcErr) {
                // Todo o nada: un mensaje que anuncia dos documentos y solo lleva uno
                // deja al instalador buscando lo que no llegó. Si el RITE no se puede
                // preparar, se dice y se ofrece la salida (mandar solo el CIFO).
                return res.status(502).json({ error: 'El servicio de generación RITE no está disponible, así que no se ha enviado nada. Desmarca la documentación RITE si quieres mandar solo el CIFO.', details: svcErr.response?.data?.detail || svcErr.message });
            }
            const U = (f) => (f.name || '').toUpperCase();
            const memoria = (files || []).find(f => U(f).endsWith('.DOCX'));
            const memoriaPdf = (files || []).find(f => U(f).includes('MEMORIA_RITE') && U(f).endsWith('.PDF'));
            const borrador = (files || []).find(f => U(f).includes('BORRADOR_CERTIFICADO'));
            if (!memoria || !borrador) return res.status(502).json({ error: 'Faltan documentos generados (memoria o borrador). No se ha enviado nada.' });
            const push = (f, etiqueta) => f && adjuntos.push({
                filename: f.name, content: Buffer.from(f.base64, 'base64'),
                mimetype: f.mimetype || 'application/pdf', etiqueta,
            });
            push(borrador, 'Borrador del Certificado de Instalación Térmica — para copiar en la plataforma');
            push(memoria, 'Memoria Técnica RITE (Word) — revisar y firmar');
            push(memoriaPdf, 'Memoria Técnica RITE (PDF) — si no hace falta editar');
        }

        // ── Destinatarios ────────────────────────────────────────────────────
        // El fallback usa el instalador REAL asignado (con el que hablamos), no el
        // que firma por él ante Industria (ver utils/instaladorFirmante.js).
        const dest0 = presReal || pres || {};
        let destinatarios;
        if (Array.isArray(recipients) && recipients.length) {
            destinatarios = recipients.map(r => ({
                nombre: (r?.nombre || '').toString().trim(),
                email: (r?.email || '').toString().trim(),
                tlf: (r?.phone || r?.tlf || '').toString().trim(),
            }));
        } else {
            // Sin destinatarios explícitos manda el TÉCNICO del instalador: esto es
            // el CIFO y la documentación RITE, o sea lo que él firma. Antes caía en
            // `nombre_responsable` + el teléfono de la EMPRESA, que en 67 de las 70
            // fichas es el móvil de otra persona (ver services/notifyContacts).
            destinatarios = partnerNotifyTargets(dest0, 'tecnico').map(t => ({
                nombre: t.nombre || '', email: (t.email || '').trim(), tlf: (t.tlf || '').trim(),
            }));
        }
        if (!destinatarios.length) return res.status(400).json({ error: 'No hay ningún destinatario' });

        const clienteNombre = [cli?.nombre_razon_social, cli?.apellidos].filter(Boolean).join(' ').trim();
        const subject = asuntoInstalador({ docs: wants, numexpte, clienteNombre, plantilla });
        const pideFirma = wants.includes('cifo');

        let quotaErr = null;

        // ── EMAIL: UN correo con copia REAL ──────────────────────────────────
        // Marcar a dos personas no puede ser mandarles dos correos idénticos por
        // separado: quien firma tiene que ver que su comercial está en copia del
        // MISMO hilo, y responder una vez. El primero (el del rol que toca) va en
        // `to` y el resto en `cc`. WhatsApp no tiene copia, así que ahí sí va un
        // mensaje a cada uno.
        async function sendEmailConCopia() {
            const conEmail = destinatarios.filter(d => d.email);
            if (!conEmail.length) return { ok: false, error: 'Sin email' };
            const [principal, ...enCopia] = conEmail;
            try {
                await emailService.sendDocumentEmail({
                    to: principal.email,
                    cc: enCopia.map(d => d.email),
                    from,
                    subject,
                    title: pideFirma
                        ? (wants.includes('rite') ? 'Te faltan dos cosas de esta obra' : 'Firma tu Certificado CIFO')
                        : 'Documentación RITE de tu expediente',
                    message: message || '',
                    primaryLink: enlace,
                    primaryLabel: pideFirma
                        ? (wants.includes('rite') ? '🖊️ Firmar y subir aquí' : '🖊️ Firmar CIFO ahora')
                        : '📎 Subir la documentación RITE',
                    secondaryNote: 'Desde ese enlace se ve lo que falta de esta obra y se resuelve todo en el mismo sitio.'
                        + (pideFirma ? ' Para firmar en el navegador necesitas Autofirma; si lo prefieres, puedes subir el PDF ya firmado.' : ''),
                    pill: pideFirma ? { tone: 'warning', text: 'Pendiente de firma', emoji: '✍️' } : null,
                    attachments: adjuntos.map(a => ({ filename: a.filename, content: a.content })),
                });
                return { ok: true, to: principal.email, cc: enCopia.map(d => d.email) };
            } catch (e) {
                if (e?.isQuotaError) quotaErr = e;
                return { ok: false, error: e.message };
            }
        }

        async function sendToOne(dest) {
            const out = { nombre: dest.nombre || '', email: null, whatsapp: null };

            if (chans.includes('whatsapp')) {
                if (!dest.tlf) out.whatsapp = { ok: false, error: 'Sin teléfono' };
                else {
                    try {
                        const st = whatsappService.getStatus();
                        if (!st || !st.ready) throw new Error('WhatsApp no está conectado');
                        // El texto va PRIMERO y aparte; cada fichero detrás con una
                        // etiqueta corta. Un mensaje largo como pie de un adjunto hace
                        // que mucha gente no llegue a abrir el fichero.
                        if (message) await whatsappService.sendText(dest.tlf, message);
                        for (const a of adjuntos) {
                            await whatsappService.sendMedia(dest.tlf,
                                { base64: a.content.toString('base64'), filename: a.filename, mimetype: a.mimetype },
                                { caption: a.etiqueta, asDocument: true });
                        }
                        out.whatsapp = { ok: true, phone: dest.tlf };
                    } catch (e) { out.whatsapp = { ok: false, error: e.message }; }
                }
            }
            return out;
        }

        // El correo sale UNA vez (con copia); los WhatsApp, uno por destinatario y
        // secuenciales: WhatsApp tiene su propio rate-limit y no admite ráfagas.
        const emailRes = chans.includes('email') ? await sendEmailConCopia() : null;
        const results = [];
        for (const dest of destinatarios) results.push(await sendToOne(dest));
        // El resultado del correo se cuelga del destinatario que fue en `to`, para
        // que el popup lo pinte donde ya lo pintaba; los de la copia lo dicen.
        if (emailRes) {
            const idx = destinatarios.findIndex(d => d.email && d.email === emailRes.to);
            if (idx >= 0) results[idx].email = emailRes;
            else if (results[0]) results[0].email = emailRes;
            for (const cc of (emailRes.cc || [])) {
                const i = destinatarios.findIndex(d => d.email === cc);
                if (i >= 0) results[i].email = { ok: emailRes.ok, to: cc, copia: true, error: emailRes.error };
            }
        }

        const anyOk = results.some(r => (r.email && r.email.ok) || (r.whatsapp && r.whatsapp.ok));

        // Si NADA salió y el motivo fue la cuota del buzón, se responde con el
        // formato que entiende `postEmail` para ofrecer el reenvío desde el
        // alternativo (utils/emailFallback en el frontend).
        if (!anyOk && quotaErr) return emailService.emailErrorResponse(res, quotaErr, 'No se pudo enviar la documentación al instalador.');

        // ── A QUIÉN SE LE HA PEDIDO LA FIRMA DEL CIFO ────────────────────────
        // Con dos empresas (la que ejecuta y la habilitada), el CIFO lo puede
        // firmar cualquiera de ellas y lo elige quien envía: el documento no lo
        // dice, su recuadro de firma va en blanco. Se deja escrito para que se
        // sepa dentro de tres meses y para que el próximo envío venga marcado.
        //
        // ⚠️ El NOMBRE lo resuelve el BACKEND desde la ficha, no se coge del
        // body: el navegador manda solo cuál de las dos, y el historial tiene que
        // decir la verdad aunque llegue cualquier cosa.
        if (anyOk && wants.includes('cifo') && ['ejecutora', 'habilitada'].includes(firmanteCifo)) {
            const fichaFirma = firmanteCifo === 'ejecutora' ? (presReal || pres) : pres;
            const nombreFirma = fichaFirma?.razon_social || fichaFirma?.nombre || '—';
            const etiqueta = firmanteCifo === 'ejecutora'
                ? 'empresa que ejecuta y factura' : 'empresa habilitada ante Industria';
            try {
                // El historial es un read-modify-write, así que va ANTES de las RPC
                // de sellado: al revés se llevaría por delante lo que acaban de
                // escribir (mismo motivo que la regla de `mergeDocumentacion`).
                const { data: fresco } = await supabase
                    .from('expedientes').select('documentacion').eq('id', req.params.id).maybeSingle();
                const docFresco = fresco?.documentacion || {};
                const historial = Array.isArray(docFresco.historial) ? [...docFresco.historial] : [];
                const usuario = req.internalCall ? 'AGENTE IA'
                    : (req.user?.esRobot ? 'CLAUDE' : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA'));
                historial.push({
                    id: `${Date.now()}_cifo_firmante`,
                    tipo: 'cifo_firmante',
                    texto: `CIFO enviado a firmar a ${nombreFirma} (${etiqueta})`
                        + ` · ${chans.join(' + ')} a ${destinatarios.map(d => d.nombre).filter(Boolean).join(', ') || 'sin nombre'}`,
                    firmante_rol: firmanteCifo,
                    firmante_nombre: nombreFirma,
                    fecha: new Date().toISOString(),
                    usuario,
                });
                await supabase.from('expedientes')
                    .update({ documentacion: { ...docFresco, historial }, updated_at: new Date().toISOString() })
                    .eq('id', req.params.id);
                if (exp.oportunidad_id) {
                    const { error } = await supabase.rpc('set_expediente_doc_field', {
                        p_oportunidad_id: exp.oportunidad_id,
                        p_field: 'cert_cifo_firmante_rol',
                        p_value: firmanteCifo,
                    });
                    if (error) throw new Error(error.message);
                }
            } catch (e) {
                // El mensaje ya ha salido: esto no puede devolverle un error a
                // quien envía, pero tiene que constar.
                console.error('[instalador/enviar] no se pudo sellar el firmante del CIFO:', e.message);
            }
        }

        // ── SELLO DE ENVÍO ───────────────────────────────────────────────────
        // La fecha de envío de cada documento que ha viajado la sella el SERVIDOR.
        // Antes la ponía solo el navegador al volver del popup (`markInstaladorSent`),
        // así que un envío por script, MCP o el agente salía sin sello y el radar
        // seguía diciendo «CIFO por enviar» (26RES060_237, 30/10/2026). El popup lo
        // sigue sellando también; da igual quién llegue antes.
        if (anyOk && exp.oportunidad_id) {
            const at = new Date().toISOString();
            const sellos = [
                wants.includes('cifo') && 'cert_cifo_sent_at',
                wants.includes('rite') && 'borrador_cert_sent_at',
            ].filter(Boolean);
            for (const campo of sellos) {
                try {
                    const { error } = await supabase.rpc('set_expediente_doc_field', {
                        p_oportunidad_id: exp.oportunidad_id, p_field: campo, p_value: at,
                    });
                    if (error) throw new Error(error.message);
                } catch (e) {
                    console.error(`[instalador/enviar] no se pudo sellar ${campo}:`, e.message);
                }
            }
        }

        // ── VOLVER A PEDIR LA FIRMA ──────────────────────────────────────────
        // Si le mandamos el CIFO teniendo ya uno firmado (requerimiento, o una
        // corrección nuestra), el firmado que guardamos DEJA DE VALER: es de la
        // versión anterior. Sin esta marca, `estadoInstalador` seguía dando la
        // tarea por hecha y el enlace de ESTE MISMO mensaje le decía al instalador
        // "no queda nada pendiente por tu parte" (medido en 26RES060_127).
        // La limpia la llegada del firmado nuevo (POST /api/public/cifo-upload y
        // utils/mergeDocumentacion).
        if (anyOk && wants.includes('cifo') && estado.cifo.firmado && exp.oportunidad_id) {
            try {
                const { error } = await supabase.rpc('set_expediente_doc_field', {
                    p_oportunidad_id: exp.oportunidad_id,
                    p_field: 'cert_cifo_refirma_at',
                    p_value: new Date().toISOString(),
                });
                if (error) throw new Error(error.message);
            } catch (e) {
                // El mensaje ya ha salido: no se le devuelve un error al usuario por
                // esto, pero tiene que constar — la página del instalador seguiría
                // diciendo que no falta nada.
                console.error('[instalador/enviar] no se pudo marcar la re-firma del CIFO:', e.message);
            }
        }

        return res.status(anyOk ? 200 : 502).json({ results, docs: wants, enlace });
    } catch (err) {
        console.error('Error POST expedientes/:id/instalador/enviar:', err);
        res.status(500).json({ error: 'Error al enviar la documentación al instalador', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/instalador/estado ───────────────────────────────
// Qué le falta al instalador de este expediente. Lo consulta el popup de envío
// (CIFO y RITE) para saber si tiene que ofrecer el envío conjunto, y con qué
// avisos. Misma función que usa la página pública del instalador.
router.get('/:id/instalador/estado', enforceAuth, async (req, res) => {
    try {
        const { data: exp, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, documentacion')
            .eq('id', req.params.id)
            .maybeSingle();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { estadoInstalador, enlaceInstalador } = await loadInstaladorPendientes();
        const APP = process.env.VITE_APP_URL || process.env.APP_URL || 'https://app.brokergy.es';
        res.json({ ...estadoInstalador(exp.documentacion || {}), enlace: enlaceInstalador(APP, exp.id) });
    } catch (err) {
        console.error('Error GET expedientes/:id/instalador/estado:', err);
        res.status(500).json({ error: 'Error al calcular lo que falta del instalador' });
    }
});

// ─── POST /api/expedientes/:id/documents/make-public ──────────────────────────
// Endpoint utilitario para hacer público un archivo de Drive existente.
// Útil para archivos ya subidos antes de este cambio que siguen dando 403.
// Body: { driveLink?, driveId? }
router.post('/:id/documents/make-public', enforceAuth, async (req, res) => {
    try {
        const { driveLink, driveId } = req.body || {};
        let fileId = driveId;
        if (!fileId && driveLink) {
            // Buscar SOLO en el segmento `/file/d/{ID}` o `/folders/{ID}` para evitar capturar otros tokens largos
            const m = String(driveLink).match(/\/(?:file\/d|folders|drive\/folders)\/([-\w]{20,})/);
            fileId = m ? m[1] : null;
            // Fallback: primera cadena de 25+ chars [-\w]
            if (!fileId) {
                const m2 = String(driveLink).match(/[-\w]{25,}/);
                fileId = m2 ? m2[0] : null;
            }
        }
        if (!fileId) return res.status(400).json({ error: 'No se pudo extraer el ID de Drive del link proporcionado.' });

        console.log(`[make-public] Procesando fileId=${fileId} (link=${driveLink || 'N/A'})`);

        const { setFolderPublic, getFileMetadata } = require('../services/driveService');

        // Verificar primero que el archivo es accesible por la cuenta OAuth de la app.
        const meta = await getFileMetadata(fileId);
        if (!meta) {
            return res.status(404).json({
                error: 'El archivo no existe o la cuenta de Drive de Brokergy no tiene acceso a él. '
                     + 'Probablemente fue subido por otra cuenta de Google. Solución: sustitúyelo subiendo el archivo de nuevo desde la app.',
                fileId
            });
        }

        const ok = await setFolderPublic(fileId, 'reader');
        if (!ok) return res.status(500).json({ error: 'No se pudo cambiar permisos del archivo (ver logs del servidor).' });
        res.json({ ok: true, fileId, fileName: meta.name });
    } catch (err) {
        console.error('Error POST expedientes/:id/documents/make-public:', err);
        res.status(500).json({ error: 'Error al cambiar permisos', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/documents/scan-cee ──────────────────────────────
// Escanea las carpetas 1. CEE / CEE INICIAL y CEE FINAL en Drive y mapea
// los archivos encontrados a los slots por sufijo del nombre.
// Útil para detectar archivos subidos directamente en Drive (fuera de la app).
router.get('/:id/documents/scan-cee', enforceAuth, async (req, res) => {
    try {
        let { data: exp } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .maybeSingle();
        if (!exp) {
            const { data: expSeq } = await supabase
                .from('expedientes')
                .select('*')
                .eq('numero_expediente', req.params.id)
                .maybeSingle();
            exp = expSeq;
        }
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();

        let normalizedDatos = op?.datos_calculo || {};
        if (typeof normalizedDatos === 'string') {
            try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; }
        }
        const driveFolderId = op?.drive_folder_id || normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
        if (!driveFolderId) return res.json({ inicial: {}, final: {} });

        const { findSubfolderByName, listFiles } = require('../services/driveService');

        // Mapeo sufijo → slot id: el MISMO de la subida y del enlace público
        // (descarta los borradores `_REVISAR` que escribe la app).
        const { matchSlot } = require('../services/ceeUploadService');

        const scanSection = async (sectionLabel) => {
            const out = { xml: null, pdf: null, cex: null, registro: null, etiqueta: null, otros: [], sinVincular: {} };
            const ceeRoot = await findSubfolderByName(driveFolderId, '1. CEE');
            if (!ceeRoot) return out;
            const sectionFolder = await findSubfolderByName(ceeRoot, sectionLabel);
            if (!sectionFolder) return out;
            const files = await listFiles(sectionFolder);
            for (const f of files) {
                if (f.mimeType === 'application/vnd.google-apps.folder') continue; // ignorar OLD
                const slot = matchSlot(f.name);
                if (slot === 'otros' || slot === null) {
                    out.otros.push(f.webViewLink);
                } else if (slot === 'xml' || slot === 'cex') {
                    // El .xml y el .cex NO encienden su slot desde Drive. Encender el
                    // slot dice "hecho", y con estos dos no basta con que el fichero
                    // exista: pasar por el slot es lo que PARSEA las demandas del .xml
                    // y lo que mueve el subestado al subir el .cex. Un fichero dejado a
                    // mano en la carpeta ponía el slot en ámbar sin haber calculado
                    // nada. Se informan aparte para poder avisar de que están ahí.
                    if (!out.sinVincular[slot]) out.sinVincular[slot] = f.webViewLink;
                } else if (!out[slot]) {
                    out[slot] = f.webViewLink;
                }
            }
            return out;
        };

        const [inicial, final] = await Promise.all([
            scanSection('CEE INICIAL'),
            scanSection('CEE FINAL')
        ]);

        res.json({ inicial, final });
    } catch (err) {
        console.error('Error GET expedientes/:id/documents/scan-cee:', err);
        res.status(500).json({ error: 'Error al escanear carpeta CEE', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/local-path ──────────────────────────────────────
// Solo ADMIN. Reconstruye la ruta LOCAL de Windows (espejo de Google Drive para
// escritorio) de la carpeta del expediente, subiendo por la cadena de carpetas
// padre en Drive. El frontend la usa para abrir la carpeta con el protocolo
// brokergylocal: y/o copiarla al portapapeles. Configurable con LOCAL_DRIVE_BASE.
router.get('/:id/local-path', staffOnly, async (req, res) => {
    try {
        let { data: exp } = await supabase
            .from('expedientes').select('*').eq('id', req.params.id).maybeSingle();
        if (!exp) {
            const { data: expSeq } = await supabase
                .from('expedientes').select('*').eq('numero_expediente', req.params.id).maybeSingle();
            exp = expSeq;
        }
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // OJO: ni oportunidades ni expedientes tienen columna drive_folder_id;
        // la carpeta vive SIEMPRE dentro de datos_calculo (JSONB).
        const { data: op } = await supabase
            .from('oportunidades')
            .select('id, datos_calculo')
            .eq('id', exp.oportunidad_id)
            .maybeSingle();

        let normalizedDatos = op?.datos_calculo || {};
        if (typeof normalizedDatos === 'string') {
            try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; }
        }
        let driveFolderId = normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id;
        // Fallback robusto: si solo hay enlace, extraer el id de la carpeta del propio
        // link. Se miran los DOS niveles (raíz e `inputs`), como hace el gate del
        // frontend (`utils/driveFolder.js`): si uno de los dos resolviera y el otro no,
        // el botón se pintaría en un expediente donde esta ruta devuelve 404.
        if (!driveFolderId) {
            for (const link of [normalizedDatos?.drive_folder_link, normalizedDatos?.inputs?.drive_folder_link]) {
                const m = link && String(link).match(/folders\/([A-Za-z0-9_-]+)/);
                if (m) { driveFolderId = m[1]; break; }
            }
        }
        if (!driveFolderId) {
            return res.status(404).json({ error: 'El expediente no tiene carpeta de Drive asociada' });
        }

        const { getFolderPathSegments, sanitizeWindowsSegment } = require('../services/driveService');
        const rawSegments = await getFolderPathSegments(driveFolderId);
        if (!rawSegments.length) {
            return res.status(502).json({ error: 'No se pudo resolver la ruta de la carpeta en Drive' });
        }
        // Saneo a nombre LOCAL de Windows (Google sustituye \ / : * ? " < > | por espacio)
        const segments = rawSegments.map(sanitizeWindowsSegment);

        const base = (process.env.LOCAL_DRIVE_BASE || 'C:\\Users\\Usuario\\Mi unidad').replace(/[\\/]+$/, '');
        const localPath = [base, ...segments].join('\\');

        res.json({ path: localPath, folderName: segments[segments.length - 1], segments });
    } catch (err) {
        console.error('Error GET expedientes/:id/local-path:', err);
        res.status(500).json({ error: 'Error al resolver la ruta local', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/drive-link ──────────────────────────────────────
// Solo staff. Devuelve el enlace a la carpeta RAÍZ de Drive del expediente. Lo usa
// la ficha del cliente para el botón "Drive" sin tener que cargar el expediente
// completo (datos_calculo es enorme).
router.get('/:id/drive-link', staffOnly, async (req, res) => {
    try {
        const { exp, driveLink } = await resolveExpedienteDriveFolder(req.params.id);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!driveLink) return res.status(404).json({ error: 'El expediente no tiene carpeta de Drive asociada' });
        res.json({ drive_folder_link: driveLink });
    } catch (err) {
        console.error('Error GET expedientes/:id/drive-link:', err);
        res.status(500).json({ error: 'Error al resolver el enlace de Drive', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/open-local-folder ───────────────────────────────
// Endpoint PÚBLICO (token HMAC). El admin lo recibe como botón "Abrir carpeta
// local del expediente" en el email de SOLICITUD DE REVISIÓN. Los clientes de
// correo (Gmail/Outlook) no permiten enlaces con protocolos personalizados
// (brokergylocal:), así que el botón apunta aquí (https) y esta página lanza el
// protocolo en el navegador. Degrada con elegancia a la carpeta de Drive si el
// handler no está instalado o falla la resolución.
//
// Con `folder` (firmado junto al id) abre ESA carpeta y no la raíz: es el enlace
// a la carpeta del CEE del aviso del Agente IA, que vale para los tres negocios
// (`origen` = cae | cee | op solo decide a dónde vuelve el botón).
router.get('/:id/open-local-folder', async (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    const folder = /^[A-Za-z0-9_-]{10,}$/.test(String(req.query.folder || '')) ? String(req.query.folder) : null;
    const appExpLink = enlaceVolver(req.params.id, req.query.origen);
    const page = ({ b64 = '', path = '', driveLink = '', error = '' }) => `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>BROKERGY · Carpeta local</title>
<style>
  *{box-sizing:border-box;margin:0;padding:0}
  body{background:#0a0e1a;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#fff;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:20px}
  .card{background:#111827;border:1px solid #334155;border-radius:20px;padding:40px 30px;max-width:480px;width:100%;text-align:center}
  .icon{font-size:48px;margin-bottom:16px}
  h2{color:#10b981;margin-bottom:12px;font-size:22px}
  p{color:#94a3b8;line-height:1.5;margin-bottom:14px;font-size:14px}
  code{display:block;background:#0a0e1a;border:1px solid #334155;border-radius:10px;padding:10px 12px;color:#cbd5e1;font-size:12px;word-break:break-all;margin:10px 0 18px}
  a.btn,button.btn{display:inline-block;border:none;cursor:pointer;font-family:inherit;background:#10b981;color:#fff;text-decoration:none;font-weight:700;font-size:14px;padding:12px 22px;border-radius:10px;margin:4px}
  a.btn.outline{background:transparent;border:1px solid #334155;color:#cbd5e1}
  a.ghost{display:inline-block;color:#22d3ee;text-decoration:none;font-size:13px;font-weight:600;margin-top:8px}
  .done{color:#10b981;font-size:13px;font-weight:600;margin-top:18px;padding-top:14px;border-top:1px solid #1e293b}
  .brand{color:#475569;font-size:11px;margin-top:26px;letter-spacing:.05em}
</style></head>
<body><div class="card">
  <div class="icon">${error ? '⚠️' : '📂'}</div>
  <h2>${error ? 'No se pudo resolver la carpeta' : 'Abriendo la carpeta local…'}</h2>
  ${error
    ? `<p>${error}</p>`
    : `<p>Si no se abre el Explorador de Windows automáticamente, pulsa el botón. Requiere haber instalado una vez <strong>brokergylocal_setup.reg</strong> en este PC.</p>
       <code>${path}</code>
       <button class="btn" onclick="openLocal()">Abrir carpeta local</button>`}
  ${driveLink ? `<p style="margin-top:10px"><a class="ghost" href="${driveLink}" target="_blank" rel="noopener noreferrer">¿No se abre? Abrir en Google Drive →</a></p>` : ''}
  ${error ? '' : `<p class="done">✓ Listo</p>
  <a class="btn outline" href="${appExpLink}">📋 Volver al expediente</a>
  <p style="font-size:12px;color:#475569;margin-top:10px;margin-bottom:0">O simplemente cierra esta pestaña cuando quieras.</p>`}
  <div class="brand">BROKERGY · Ingeniería Energética</div>
</div>
${error ? '' : `<script>
  var B64=${JSON.stringify(b64)};
  function openLocal(){ try{ window.location.href='brokergylocal:'+B64; }catch(e){} }
  setTimeout(openLocal, 300);
</script>`}
</body></html>`;

    try {
        if (!openFolderSignatureValid(req.params.id, req.query.token, folder)) {
            return res.status(403).send(page({ error: 'El enlace no es válido o ha cambiado.' }));
        }
        if (folder) {
            const driveLink = `https://drive.google.com/drive/folders/${folder}`;
            const local = await resolveLocalPathFromDriveFolder(folder);
            if (!local) return res.status(502).send(page({ error: 'No se pudo resolver la ruta de la carpeta en Drive.', driveLink }));
            const b64 = Buffer.from(local.path, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
            return res.send(page({ b64, path: local.path, driveLink }));
        }
        const { exp, driveFolderId, driveLink } = await resolveExpedienteDriveFolder(req.params.id);
        if (!exp) return res.status(404).send(page({ error: 'Expediente no encontrado.' }));
        if (!driveFolderId) return res.status(404).send(page({ error: 'El expediente no tiene carpeta de Drive asociada.', driveLink }));

        const local = await resolveLocalPathFromDriveFolder(driveFolderId);
        if (!local) return res.status(502).send(page({ error: 'No se pudo resolver la ruta de la carpeta en Drive.', driveLink }));

        // base64url CONSERVANDO el padding '=' (lo espera el handler .vbs).
        const b64 = Buffer.from(local.path, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_');
        res.send(page({ b64, path: local.path, driveLink }));
    } catch (err) {
        console.error('Error GET expedientes/:id/open-local-folder:', err);
        res.status(500).send(page({ error: 'Error interno al resolver la carpeta local.' }));
    }
});

// ─── POST /api/expedientes/:id/documents/repair-cee-links ─────────────────────
// Repara los webViewLink rotos en cee.cee_files (todos en mayúsculas por bug histórico).
// Escanea la carpeta CEE en Drive y sustituye cada slot por el link real del archivo.
router.post('/:id/documents/repair-cee-links', enforceAuth, async (req, res) => {
    try {
        console.log(`[repair-cee-links] Inicio para expediente ${req.params.id}`);
        let { data: exp } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .maybeSingle();
        if (!exp) {
            const { data: expSeq } = await supabase
                .from('expedientes')
                .select('*')
                .eq('numero_expediente', req.params.id)
                .maybeSingle();
            exp = expSeq;
        }
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();
        let normalizedDatos = op?.datos_calculo || {};
        if (typeof normalizedDatos === 'string') {
            try { normalizedDatos = JSON.parse(normalizedDatos); } catch (e) { normalizedDatos = {}; }
        }
        const driveFolderId = normalizedDatos?.drive_folder_id || normalizedDatos?.inputs?.drive_folder_id || exp.drive_folder_id;
        if (!driveFolderId) return res.status(400).json({ error: 'Sin carpeta de Drive' });
        console.log(`[repair-cee-links] driveFolderId=${driveFolderId}`);

        const { findSubfolderByName, listFiles, setFolderPublic } = require('../services/driveService');
        // El MISMO criterio que la rejilla: un borrador `_REVISAR` de la app no se
        // vincula ni se hace público como si fuera la entrega del técnico.
        const { matchSlot } = require('../services/ceeUploadService');

        const newFiles = { inicial: { otros: [] }, final: { otros: [] } };
        const ceeRoot = await findSubfolderByName(driveFolderId, '1. CEE');
        console.log(`[repair-cee-links] ceeRoot=${ceeRoot}`);
        if (ceeRoot) {
            for (const sectionLabel of ['CEE INICIAL', 'CEE FINAL']) {
                const sectionKey = sectionLabel.endsWith('INICIAL') ? 'inicial' : 'final';
                const sectionFolder = await findSubfolderByName(ceeRoot, sectionLabel);
                console.log(`[repair-cee-links] ${sectionLabel} folder=${sectionFolder}`);
                if (!sectionFolder) continue;
                const files = await listFiles(sectionFolder);
                console.log(`[repair-cee-links] ${sectionLabel}: ${files.length} archivos`);
                for (const f of files) {
                    if (f.mimeType === 'application/vnd.google-apps.folder') continue; // ignorar OLD
                    const slot = matchSlot(f.name);
                    console.log(`[repair-cee-links]   '${f.name}' → slot=${slot} link=${f.webViewLink}`);
                    if (slot && !newFiles[sectionKey][slot]) {
                        newFiles[sectionKey][slot] = f.webViewLink;
                        // De paso, hacer público el archivo
                        try { await setFolderPublic(f.id, 'reader'); } catch (_) {}
                    } else if (!slot) {
                        newFiles[sectionKey].otros.push(f.webViewLink);
                    }
                }
            }
        }

        // Mergear con el cee actual del expediente, preservando otros campos.
        // IMPORTANTE: sobrescribimos los slots existentes con los del scan (la BD puede tener links corruptos)
        const currentCee = exp.cee || {};
        const updatedCee = {
            ...currentCee,
            cee_files: {
                inicial: { ...(currentCee.cee_files?.inicial || {}), ...newFiles.inicial },
                final:   { ...(currentCee.cee_files?.final   || {}), ...newFiles.final   },
            }
        };

        console.log(`[repair-cee-links] Updating expediente ${exp.id} con:`, JSON.stringify(updatedCee.cee_files));

        const { error: updErr } = await supabase
            .from('expedientes')
            .update({ cee: updatedCee })
            .eq('id', exp.id);
        if (updErr) {
            console.error(`[repair-cee-links] supabase update error:`, updErr);
            return res.status(500).json({ error: 'Error guardando cee_files', details: updErr.message });
        }

        console.log(`[repair-cee-links] ✅ Reparado expediente ${exp.id}`);
        res.json({ ok: true, repaired: newFiles });
    } catch (err) {
        console.error('Error POST expedientes/:id/documents/repair-cee-links:', err);
        res.status(500).json({ error: 'Error al reparar links', details: err.message });
    }
});

// ─── DELETE /api/expedientes/:id/documents/file ───────────────────────────────
// Borra un archivo de Drive (lo manda a papelera).
// Body: { driveLink? , driveId? }
router.delete('/:id/documents/file', enforceAuth, async (req, res) => {
    try {
        const { driveLink, driveId } = req.body || {};
        let fileId = driveId;
        if (!fileId && driveLink) {
            // Extraer ID del webViewLink: https://drive.google.com/file/d/{ID}/view?...
            const m = String(driveLink).match(/[-\w]{25,}/);
            fileId = m ? m[0] : null;
        }
        if (!fileId) return res.status(400).json({ error: 'driveId o driveLink son obligatorios' });

        const { deleteFile } = require('../services/driveService');
        const ok = await deleteFile(fileId);
        if (!ok) return res.status(500).json({ error: 'No se pudo eliminar el archivo de Drive' });
        res.json({ ok: true, deletedId: fileId });
    } catch (err) {
        console.error('Error DELETE expedientes/:id/documents/file:', err);
        res.status(500).json({ error: 'Error al borrar archivo', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/documents/upload-budget ────────────────────────
// Sube el presupuesto del instalador. 
// Nombre fijo: "PRESUPUESTO DE LA INSTALACIÓN.pdf"
// Si ya existe, se renombra el anterior a "..._old.pdf"
// Si es imagen, se convierte a PDF.
router.post('/:id/documents/upload-budget', enforceAuth, async (req, res) => {
    try {
        const { base64, mimeType } = req.body;
        if (!base64) return res.status(400).json({ error: 'base64 es obligatorio' });

        const { data: exp } = await supabase.from('expedientes').select('*, oportunidades(*)').eq('id', req.params.id).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const op = exp.oportunidades;
        const driveFolderId = op?.drive_folder_id || exp.drive_folder_id;
        if (!driveFolderId) return res.status(400).json({ error: 'No hay carpeta de Drive' });

        const { getOrCreateSubfolder, findFileByName, renameFolder, deleteFile, saveFileToFolder } = require('../services/driveService');
        const { imageToPdf } = require('../services/pdfService');

        // Carpeta destino: 2.ANEXOS / PRESUPUESTO INSTALADOR
        const anexosId = await getOrCreateSubfolder(driveFolderId, '2.ANEXOS');
        const targetFolderId = await getOrCreateSubfolder(anexosId, 'PRESUPUESTO INSTALADOR');

        const finalFileName = 'PRESUPUESTO DE LA INSTALACIÓN.pdf';
        const oldFileName = 'PRESUPUESTO DE LA INSTALACIÓN_old.pdf';

        // 1. Manejar sustitución (Versioning simple)
        const existingId = await findFileByName(targetFolderId, finalFileName);
        if (existingId) {
            const oldId = await findFileByName(targetFolderId, oldFileName);
            if (oldId) await deleteFile(oldId); // Borrar el _old anterior si existe
            await renameFolder(existingId, oldFileName); // Renombrar el actual a _old
        }

        // 2. Procesar archivo (Convertir a PDF si es imagen)
        let fileBuffer = Buffer.from(base64, 'base64');
        let finalMime = 'application/pdf';

        if (mimeType && (mimeType.includes('image/jpeg') || mimeType.includes('image/png') || mimeType.includes('image/jpg'))) {
            console.log(`[Upload-Budget] Detectada imagen (${mimeType}), convirtiendo a PDF...`);
            fileBuffer = await imageToPdf(base64, mimeType);
        } else if (mimeType && mimeType.includes('pdf')) {
            finalMime = 'application/pdf';
        }

        // 3. Guardar en Drive
        const result = await saveFileToFolder(targetFolderId, finalFileName, finalMime, fileBuffer);
        if (!result) throw new Error('Error al guardar en Drive');

        res.json({ success: true, link: result.link });
    } catch (err) {
        console.error('Error upload-budget:', err);
        res.status(500).json({ error: 'Error al subir presupuesto', details: err.message });
    }
});

// ─── DELETE /api/expedientes/:id ──────────────────────────────────────────────
// Al borrar el expediente, también se mueve la carpeta Drive a la papelera
// (la carpeta vive en la oportunidad asociada — datos_calculo.drive_folder_id).
router.delete('/:id', adminOnly, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'ADMIN') {
            return res.status(403).json({ error: 'Solo el administrador puede eliminar expedientes' });
        }

        // 1. Obtener el expediente + la oportunidad asociada (para el drive_folder_id)
        const { data: exp, error: getErr } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, oportunidad_id, oportunidades:oportunidad_id(datos_calculo)')
            .eq('id', req.params.id)
            .maybeSingle();
        if (getErr) throw getErr;
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        // ¿Es un expediente migrado desde XML? Su oportunidad es sintética (1:1) y
        // debe borrarse junto con el expediente para no dejar huérfanos MIG-*.
        const isSyntheticOp = exp.oportunidades?.datos_calculo?.origen === 'migracion_xml';

        // 2. Mover carpeta Drive a papelera si existe (best-effort, no bloqueante)
        const datosCalculo = exp.oportunidades?.datos_calculo || {};
        const driveFolderId = datosCalculo.drive_folder_id || datosCalculo.inputs?.drive_folder_id;
        let driveDeleted = false;
        if (driveFolderId) {
            try {
                const { deleteFile } = require('../services/driveService');
                driveDeleted = await deleteFile(driveFolderId);
                if (driveDeleted) {
                    console.log(`[DELETE expediente ${exp.numero_expediente}] Carpeta Drive ${driveFolderId} movida a papelera`);
                } else {
                    console.warn(`[DELETE expediente ${exp.numero_expediente}] No se pudo mover la carpeta Drive ${driveFolderId}`);
                }
            } catch (e) {
                console.warn(`[DELETE expediente ${exp.numero_expediente}] Error borrando Drive folder:`, e.message);
            }
        }

        // 3. Borrar el expediente
        const { error } = await supabase
            .from('expedientes')
            .delete()
            .eq('id', req.params.id);
        if (error) throw error;

        // 4. Si la oportunidad era sintética (migración XML), borrarla también
        let syntheticOpDeleted = false;
        if (isSyntheticOp && exp.oportunidad_id) {
            const { error: opDelErr } = await supabase
                .from('oportunidades')
                .delete()
                .eq('id', exp.oportunidad_id);
            if (opDelErr) {
                console.warn(`[DELETE expediente ${exp.numero_expediente}] No se pudo borrar la oportunidad sintética:`, opDelErr.message);
            } else {
                syntheticOpDeleted = true;
                console.log(`[DELETE expediente ${exp.numero_expediente}] Oportunidad sintética ${exp.oportunidad_id} borrada`);
            }
        }

        res.json({ success: true, drive_deleted: driveDeleted, drive_folder_id: driveFolderId || null, synthetic_op_deleted: syntheticOpDeleted });
    } catch (err) {
        console.error('Error DELETE expedientes/:id:', err);
        res.status(500).json({ error: 'Error al eliminar el expediente' });
    }
});



// ─── GET /api/expedientes/proxy/pdf ──────────────────────────────────────────
// Proxy para descargar PDFs externos sin problemas de CORS en el frontend
router.get('/proxy/pdf', enforceAuth, async (req, res) => {
    let { url } = req.query;
    if (!url) return res.status(400).send('URL missing');

    // Transformación automática para enlaces de Google Drive
    if (url.includes('drive.google.com')) {
        // Soporta /file/d/ID/view, /open?id=ID, /file/d/ID/edit, etc.
        const driveIdMatch = url.match(/\/file\/d\/([^\/\?]+)/) || url.match(/[?&]id=([^\&]+)/);
        if (driveIdMatch) {
            url = `https://docs.google.com/uc?export=download&id=${driveIdMatch[1]}`;
            console.log(`[Proxy] Detected Google Drive URL, transformed to: ${url}`);
        }
    }

    try {
        const response = await axios.get(url, { 
            responseType: 'arraybuffer', 
            timeout: 15000,
            headers: {
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36'
            }
        });

        const contentType = response.headers['content-type'];
        if (contentType && !contentType.includes('pdf') && !url.includes('download')) {
             console.warn(`[Proxy] Advertencia: El contenido descargado no parece un PDF (${contentType})`);
        }

        res.set('Content-Type', contentType || 'application/pdf');
        res.send(response.data);
    } catch (err) {
        console.error('Error in proxy-pdf:', err.message);
        res.status(500).send('Error fetching PDF');
    }
});

// POST /api/expedientes/:id/notify-certificador
// Asigna un certificador al expediente, le da acceso Editor a la subcarpeta
// "12. DOCUMENTOS PARA CEE" del Drive del expediente, persiste el folder ID en
// Notificar al certificador asignado (multi-canal, multi-plantilla, trazabilidad)
// Body: { certificador_id?, sendEmail?, sendWhatsApp?, phase?, template? }
router.post('/:id/notify-certificador', internalKeyOrAuth, async (req, res) => {
    const driveService = require('../services/driveService');
    const crypto = require('crypto');
    const CEE_FOLDER_NAME = '12. DOCUMENTOS PARA CEE';

    try {
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const bodyCertId = req.body?.certificador_id || null;
        const sendEmail = req.body?.sendEmail === true;
        const sendWhatsApp = req.body?.sendWhatsApp === true;
        const phase = req.body?.phase || 'initial';
        const template = req.body?.template || 'standard';
        const priority = req.body?.priority === 'urgent' ? 'urgent' : 'normal';
        // Dos ejes del mensaje de seguimiento: QUÉ esperamos del certificador
        // ('emision' = falta emitir el .cex | 'registro' = ya tiene el visto bueno y
        // falta registrar en Industria) y con qué tono. Si no viene, se deriva del
        // subestado de seguimiento para que los avisos antiguos sigan funcionando.
        const seguimientoActual = exp.seguimiento || {};
        const subestadoFase = phase === 'final' ? seguimientoActual.cee_final : seguimientoActual.cee_inicial;
        const espera = req.body?.espera === 'registro' || req.body?.espera === 'emision'
            ? req.body.espera
            : (String(subestadoFase || '').toUpperCase() === 'REVISADO' ? 'registro' : 'emision');
        const esRegistro = espera === 'registro';
        const adminMessage = (req.body?.adminMessage || '').trim() || null;
        // Cuerpo del mensaje editado en el modal. Si viene, ES el texto que se envía
        // (sustituye al saludo+intro de la plantilla en email y al cuerpo en WhatsApp).
        const customMessage = (req.body?.customMessage || '').trim() || null;
        // Aviso al CLIENTE, que sale por este MISMO botón: encargar el CEE es el
        // primer movimiento del expediente y hasta ahora no se enteraba nadie más
        // que el técnico. Solo sale si de verdad sale algo para el certificador —
        // el texto le dice que ya le hemos mandado las instrucciones, y con "solo
        // asignar" eso sería falso.
        const avisarCliente = req.body?.avisarCliente === true;
        const clienteChannels = Array.isArray(req.body?.clienteChannels) ? req.body.clienteChannels : ['whatsapp'];
        const clienteMessage = (req.body?.clienteMessage || '').trim() || null;
        const clienteAsunto = (req.body?.clienteAsunto || '').trim() || null;
        const dbCertId = exp.cee?.certificador_id || null;
        const certId = bodyCertId || dbCertId;
        if (!certId) return res.status(400).json({ error: 'El expediente no tiene certificador asignado' });

        // "Solo asignar": se guarda el técnico y no sale nada por ningún canal.
        const soloAsignar = !sendEmail && !sendWhatsApp;

        // Persistir el cert si vino en body y difiere del guardado
        let workingCee = { ...(exp.cee || {}) };
        if (bodyCertId && bodyCertId !== dbCertId) {
            workingCee.certificador_id = bodyCertId;
        }

        const [
            { data: cert },
            { data: cli },
            { data: op }
        ] = await Promise.all([
            supabase.from('prescriptores').select('*').eq('id_empresa', certId).maybeSingle(),
            supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle(),
            supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle()
        ]);

        if (!cert) return res.status(404).json({ error: 'Certificador no encontrado en la base de datos' });
        if (!cert.email && sendEmail) {
            return res.status(400).json({
                error: `El certificador "${cert.razon_social || cert.acronimo || ''}" no tiene email registrado en su ficha. Edítalo desde Prescriptores.`
            });
        }

        // ⚠️ "SOLO ASIGNAR" A UN TÉCNICO EXTERNO NO ES UN ENCARGO.
        //
        // ASIGNADO significa "encargo ENVIADO" (ciclo de vida del CEE), y el estado
        // EN CERTIFICADOR, que la pelota ya es del técnico. Marcarlos sin haberle
        // mandado nada hace que el parte diario lo saque de "Aceptados y sin encargar
        // el CEE" y lo cuente como "encargado, sin arrancar" con 10 días de plazo: el
        // técnico no sabe nada y nadie se entera. Medido el 28/09/2026: 26RES060_199 y
        // _200 asignados a Raquel Moncayo con "Solo asignar" el 25-26/09; ni email ni
        // WhatsApp ni una línea de historial, y ella los descubrió abriendo la app.
        // Es la MISMA regla que ya aplicaba la ruta de CEE directos.
        //
        // La excepción es el certificador de la CASA (CIF de Brokergy): asignárselo a
        // uno mismo ES el encargo, y dejarlo "pendiente de enviar" lo tendría a diario
        // en el parte pidiendo que te escribas a ti mismo.
        //
        // Y el AGENTE IA, por lo mismo: no hay a quién escribirle, así que
        // asignárselo ES el encargo. Lo que lo pone a trabajar es pedírselo a
        // Claude (skills generar-cee-inicial / generar-cee-final), y al terminar
        // avisa él (services/agenteIa.js).
        const { esDeBrokergy } = require('../services/ceeFirmaService');
        const { esAgenteIa } = require('../services/agenteIa');
        const delAgente = esAgenteIa(cert);
        if (delAgente && (sendEmail || sendWhatsApp)) {
            return res.status(400).json({ error: 'Al Agente IA no se le escribe: se le encarga con «Encargar al Agente IA» y se lo pides en Claude.' });
        }
        const encargoPendiente = template === 'standard' && soloAsignar && !esDeBrokergy(cert) && !delAgente;

        // ¿Usa la APP de certificadores? (cuenta con el MISMO email que su ficha):
        // entonces el encargo le llega a su panel, lo acepta o rechaza allí y el
        // enlace del mensaje lleva a la app (services/certapp/crm.js). Si la app no
        // responde, el encargo sale como siempre.
        const certappCrm = require('../services/certapp/crm');
        const cuentaApp = delAgente ? null : await certappCrm.cuentaDe(cert).catch((e) => {
            console.warn('[notify-certificador] cuenta de la app:', e.message);
            return null;
        });
        const encargoEnApp = !!cuentaApp && template === 'standard' && !encargoPendiente;

        // El AGENTE IA no se GUARDA como certificador (26/10/2026): en la barra
        // queda el de la casa (Fran), que firma, y el encargo del agente va a su
        // sello `cee.agente_ia[fase]` (`encargado`), que leen su cola y el radar.
        if (delAgente && template === 'standard') {
            const { certificadorCasaId } = require('../utils/certificadorCasa');
            const faseSello = phase === 'final' ? 'final' : 'inicial';
            const prevSello = workingCee.agente_ia?.[faseSello] || {};
            workingCee.certificador_id = certificadorCasaId();
            workingCee.agente_ia = {
                ...(workingCee.agente_ia || {}),
                [faseSello]: { ...prevSello,
                    estado: ['trabajando', 'terminado'].includes(prevSello.estado) ? prevSello.estado : 'encargado',
                    encargado_at: new Date().toISOString() },
            };
        }

        // Automatización de estado
        // GUARD: un recordatorio al certificador nunca puede hacer retroceder el
        // expediente (ej: PENDIENTE REVISIÓN → EN CERTIFICADOR). `avanzarEstado`
        // aplica el orden del ciclo de vida en vez de una lista blanca de estados
        // que se quedaba corta en cuanto aparecía uno nuevo.
        const newEstado = phase === 'final' ? 'EN CERTIFICADOR CEE FINAL' : 'EN CERTIFICADOR CEE INICIAL';
        const estadoTrasAviso = encargoPendiente ? exp.estado : avanzarEstado(exp.estado, newEstado);
        if (estadoTrasAviso !== exp.estado) {
            await supabase.from('expedientes').update({ estado: estadoTrasAviso, updated_at: new Date().toISOString() }).eq('id', req.params.id);
        }

        const dc = op?.datos_calculo || {};

        // Lo que el certificado tiene que alcanzar para que el ahorro presupuestado
        // se pueda certificar. Fuente única con la página del encargo del técnico.
        const { ficha, superficieRef, demandaPerM2, ahorroObjetivo } =
            require('../utils/objetivoEncargo').objetivosEncargo(op);

        const expedienteNum = exp.numero_expediente || op?.id_oportunidad || req.params.id;
        
        // Ficha del cliente para el certificador. Separa la dirección de la
        // INSTALACIÓN del domicilio del CLIENTE (solo se envía si difieren).
        const { data: clienteData } = buildCertClienteData(exp, op, cli);
        const clienteName = clienteData.nombre;

        // Por su NOMBRE bien escrito si consta la persona de contacto de su ficha
        // ("Hola José Antonio"); si no, la razón social. Fuente única: saludoPartner.
        const certName = saludoPartner(cert) || 'Técnico';
        const portalLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;

        // Tipo de actuación para el asunto del email
        const tipoActuacion =
            ficha === 'RES080' ? 'REFORMA' :
            ficha === 'RES093' ? 'HIBRIDACIÓN' :
            ficha === 'TER173' ? 'HIBRIDACIÓN TERCIARIO' :
            ficha === 'TER100' ? 'AEROTERMIA TERCIARIO' :
            'AEROTERMIA';

        // ── Drive: localizar subcarpeta CEE y dar permiso Editor al cert ────────
        let ceeFolderId = workingCee.cee_folder_id || null;
        let ceeFolderLink = workingCee.cee_folder_link || null;
        let driveAccessGranted = false;

        const rootFolderId = dc.drive_folder_id || dc.inputs?.drive_folder_id || null;
        if (rootFolderId) {
            try {
                if (!ceeFolderId) {
                    ceeFolderId = await driveService.getOrCreateSubfolder(rootFolderId, CEE_FOLDER_NAME);
                }
                if (ceeFolderId && !ceeFolderLink) {
                    ceeFolderLink = await driveService.getWebViewLink(ceeFolderId);
                }
                // Persistir SIEMPRE la info de carpeta, independiente del grant
                if (ceeFolderId) {
                    workingCee.cee_folder_id = ceeFolderId;
                    workingCee.cee_folder_link = ceeFolderLink;
                }
                // Grant solo si el cert tiene email registrado
                if (ceeFolderId && cert.email) {
                    await driveService.grantPermissionToEmail(ceeFolderId, cert.email, 'writer');
                    driveAccessGranted = true;
                }
            } catch (driveErr) {
                console.error('[notify-certificador] error Drive:', driveErr.message);
                // No bloqueamos: seguimos con el email aunque falle el permiso Drive
            }
        } else {
            console.warn('[notify-certificador] Oportunidad sin drive_folder_id — sin acceso Drive para el cert');
        }

        // ── Token de confirmación (cert-ack) ─────────────────────────────────────
        // Solo si algo sale: el enlace va dentro del email. Regenerarlo en un "solo
        // asignar" dejaría muerto el enlace de un encargo que sí se envió antes.
        // Con la app, también en un «solo asignar» (el certificador de la casa): el
        // «Aceptar» de la app es este mismo acuse. Sin pisar uno que ya hubiera.
        let ackLink = null;
        if (!soloAsignar || (encargoEnApp && !workingCee.ack_token)) {
            const ackToken = crypto.createHash('sha256')
                .update(`${req.params.id}-${certId}-${Date.now()}`)
                .digest('hex').slice(0, 32);
            workingCee.ack_token = ackToken;
            workingCee.ack_phase = phase;
            ackLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/cert-ack/${req.params.id}?token=${ackToken}&phase=${phase}`;
        }

        // Persistir cee actualizado (cert_id + folder ids + ack_token)
        const seguimiento = exp.seguimiento || { cee_inicial: 'PTE_EMITIR', cee_final: 'PTE_EMITIR', anexos: 'PTE_EMITIR' };

        // Solo actualizamos el Roadmap a ASIGNADO si es un nuevo encargo (standard).
        // Si es un recordatorio (reminder) o aviso urgente (urgent), no tocamos el Roadmap para no perder la trazabilidad.
        //
        // Y NUNCA hacia atrás: un encargo solo marca ASIGNADO si la fase aún no
        // tiene nada entregado (por debajo de PRESENTADO) ni consta registrada. Un
        // migrado llega con el CEE REGISTRADO y la clave del subestado VACÍA; al
        // asignarle técnico se le ponía ASIGNADO encima de un justificante de
        // registro y el parte lo contaba como CEE parado del certificador
        // (25RES060_93 y 26RES060_103, 2026-09-26). Mismo blindaje que el PUT.
        //
        // Con el encargo PENDIENTE ("solo asignar" a un externo) tampoco: ver arriba.
        if (template === 'standard' && !encargoPendiente) {
            const { rankSubestado } = require('../utils/ceeDirectoEstados');
            const clave = phase === 'final' ? 'cee_final' : 'cee_inicial';
            const faseDoc = phase === 'final' ? 'final' : 'inicial';
            const registrada = !!exp.documentacion?.[`fecha_registro_cee_${faseDoc}`]
                || !!seguimiento[`${clave}_ts`]?.REGISTRADO;
            if (!registrada && rankSubestado(seguimiento[clave]) < rankSubestado('PRESENTADO')) {
                applyStatus(seguimiento, clave, 'ASIGNADO');
            } else {
                console.warn(`[notify-certificador ${req.params.id}] ${clave} ya entregado/registrado `
                             + `(${seguimiento[clave] || 'sin subestado'}) — no se retrocede a ASIGNADO`);
            }
        }
        // Constancia de la última comunicación al certificador (incluye recordatorios/urgentes,
        // que no cambian de subestado pero sí cuentan como "se lo he enviado"). Solo si se
        // va a enviar algo por algún canal — "solo asignar" no cuenta como contacto.
        if (sendEmail || sendWhatsApp) markCertContact(seguimiento, phase);

        // Con el encargo pendiente no se toca `seguimiento`: no ha cambiado nada y,
        // si el expediente no lo traía, se escribiría el relleno 'PTE_EMITIR', que
        // el parte NO reconoce como "sin encargar" y lo volvería a esconder.
        const { error: updErr } = await supabase
            .from('expedientes')
            .update(encargoPendiente
                ? { cee: workingCee, updated_at: new Date().toISOString() }
                : { cee: workingCee, seguimiento, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (updErr) console.error('[notify-certificador] error persistiendo cee:', updErr.message);

        // Encargado el CEE, el expediente deja de estar "solo aceptado": su carpeta
        // baja de "03. ACEPTADO" a "04. EN CURSO". Si ya venía de más adelante
        // (DOC. COMPLETA de un migrado), carpetaObjetivoExpediente no la retrocede.
        syncExpedienteFolderAsync(
            { ...exp, estado: estadoTrasAviso, cee: workingCee },
            { motivo: 'certificador asignado' }
        );

        // ── Envío de comunicaciones ──────────────────────────────────────────────
        const channels = [];
        const phaseLabel = phase === 'final' ? 'CEE Final' : 'CEE Inicial';
        const templateLabels = { standard: 'Encargo', reminder: 'Recordatorio', urgent: 'Urgente' };

        // Si lo que esperamos es el REGISTRO, el mensaje tiene que llevar el enlace
        // para subir el CEE registrado (etiqueta + justificante) — es la acción que
        // le estamos pidiendo. Mismo enlace firmado que usa el visto bueno.
        let ceeUploadLink = null;
        if (esRegistro) {
            try {
                const ceeUploadService = require('../services/ceeUploadService');
                const normPhase = phase === 'final' ? 'final' : 'inicial';
                const upTok = ceeUploadService.ceeUploadSignature(req.params.id, normPhase);
                const appBase = process.env.FRONTEND_URL || 'https://app.brokergy.es';
                ceeUploadLink = `${appBase}/subir-cee/${req.params.id}?token=${upTok}&phase=${normPhase}`;
            } catch (upErr) {
                console.warn('[notify-certificador] no se pudo preparar el enlace de subida del CEE:', upErr.message);
            }
        }

        // La PÁGINA DEL ENCARGO de ESTE técnico. El popup ya la mete en su texto;
        // si el mensaje llega sin ella (otra superficie, un navegador sin
        // refrescar), se añade aquí — en lugar del enlace a la app, que va dentro.
        const { enlaceEncargo: enlaceDeEncargo, conEnlaceEncargo } = require('../services/encargoTecnico');
        let encargoLink = soloAsignar ? null
            : enlaceDeEncargo({ negocio: 'cae', id: req.params.id, fase: phase, certId });

        // La obra en su app (nueva, o la misma si ya se le había encargado) y su
        // enlace en lugar de la página del encargo. Un recordatorio no crea nada:
        // solo lleva a la obra si ya la tiene.
        let enApp = null;
        if (cuentaApp) {
            try {
                enApp = encargoEnApp
                    ? await certappCrm.encargar({ negocio: 'cae', id: req.params.id, fase: phase, cert, cuenta: cuentaApp })
                    : await certappCrm.obraDelEncargo(cuentaApp.id, { negocio: 'cae', id: req.params.id, fase: phase })
                        .then(o => (o && o.estado !== 'ARCHIVADA' ? { obra: o, nueva: false, url: certappCrm.urlEncargo({ negocio: 'cae', id: req.params.id, fase: phase }) } : null));
            } catch (e) {
                console.error('[notify-certificador] encargo en la app:', e.message);
            }
            if (enApp && !soloAsignar) encargoLink = enApp.url;
        }
        // El texto del popup con UN enlace al encargo (el de la app si está allí):
        // el mismo en el WhatsApp, el EMAIL y el historial.
        const mensajeTecnico = certappCrm.textoParaTecnico(customMessage,
            { urlApp: enApp?.url || null, urlPagina: encargoLink });

        // === EMAIL ===
        if (sendEmail) {
            const emailParams = {
                encargoLink,
                to: cert.email,
                certName,
                expedienteNum,
                clienteName,
                clienteData,
                ficha,
                tipoActuacion,
                ceeFolderLink,
                portalLink,
                ackLink,
                priority,
                adminMessage,
                customMessage: mensajeTecnico,
                espera,
                ceeUploadLink,
            };

            if (template === 'reminder') {
                await emailService.sendCertificadorReminderEmail(emailParams);
            } else if (template === 'urgent') {
                await emailService.sendCertificadorUrgentEmail(emailParams);
            } else if (phase === 'final') {
                await emailService.sendCertificadorFinalNotificationEmail(emailParams);
            } else {
                await emailService.sendCertificadorNotificationEmail({
                    ...emailParams,
                    demandaPerM2,
                    superficieRef,
                    ahorroObjetivo
                });
            }
            channels.push('Email');
        }

        // === WHATSAPP VÍA COLA ===
        if (sendWhatsApp) {
            const certPhone = cert.telefono || cert.movil || cert.tlf || null;
            if (!certPhone) {
                console.warn('[notify-certificador] Certificador sin teléfono para WhatsApp');
            } else {
                const urgentWaPrefix = priority === 'urgent' && template === 'standard' ? '🚨 *URGENTE* 🚨\n\n' : '';
                const adminMsgWa = adminMessage ? `\n💬 *Mensaje:* ${adminMessage}\n` : '';

                // Enlace de subida del CEE registrado: solo aplica en fase de registro.
                const subirWa = (esRegistro && ceeUploadLink)
                    ? `\n\n📤 Sube aquí el ${phaseLabel} registrado (etiqueta + justificante):\n${ceeUploadLink}`
                    : '';

                let waMsg = '';
                if (mensajeTecnico) {
                    // El admin ha editado el texto (suele incluir ya el enlace de la carpeta). Solo
                    // añadimos el enlace de la carpeta si el cuerpo no trae ninguna URL, y la firma.
                    const hasUrl = /https?:\/\//i.test(mensajeTecnico);
                    const carpetaWa = (ceeFolderLink && !hasUrl) ? `\n\n📁 Carpeta de documentos:\n${ceeFolderLink}` : '';
                    // El de subida sí se añade siempre en fase de registro (es la acción pedida),
                    // salvo que el propio texto ya lo lleve.
                    const subirExtra = (subirWa && !mensajeTecnico.includes('/subir-cee/')) ? subirWa : '';
                    waMsg = `${mensajeTecnico}${carpetaWa}${subirExtra}\n\n*BROKERGY · Ingeniería Energética*`;
                } else if (template === 'reminder' && esRegistro) {
                    // Plantilla compartida con el parte diario de seguimiento: el
                    // certificador debe recibir el mismo texto le escribas desde aquí
                    // o desde el enlace del parte (services/recordatorios.js).
                    waMsg = recordatorios.certRegistroWa({ certName, phaseLabel, expedienteNum, clienteName, adminMsgWa, subirWa });
                } else if (template === 'urgent' && esRegistro) {
                    waMsg = `🚨 *URGENTE* 🚨\n\nHola *${certName}*, el *${phaseLabel}* del expediente *${expedienteNum}*${clienteName ? ` (${clienteName})` : ''} tiene nuestro visto bueno y todavía *no consta registrado* en Industria.\n\nEl expediente está bloqueado hasta que nos subas la etiqueta y el justificante de registro.${adminMsgWa}${subirWa}\n\n*BROKERGY · Ingeniería Energética*`;
                } else if (template === 'reminder') {
                    waMsg = recordatorios.certEmisionWa({ certName, phaseLabel, expedienteNum, clienteName, adminMsgWa, ceeFolderLink, portalLink });
                } else if (template === 'urgent') {
                    waMsg = `*⚠️ AVISO URGENTE*\n\nHola *${certName}*, necesitamos con urgencia el *${phaseLabel}* del expediente *${expedienteNum}*${clienteName ? ` (${clienteName})` : ''}.\n\nEs importante que lo priorices para cumplir con los plazos del programa.${adminMsgWa}\n\n${ceeFolderLink ? '📁 Carpeta: ' + ceeFolderLink + '\n' : ''}${portalLink ? '🔗 Portal: ' + portalLink + '\n' : ''}\nQuedamos a la espera.\n*BROKERGY · Ingeniería Energética*`;
                } else if (phase === 'final') {
                    waMsg = `${urgentWaPrefix}¡Hola *${certName}*!\n\nYa puedes presentar el *CEE FINAL* del expediente *${expedienteNum}*${clienteName ? ` (${clienteName})` : ''}.\n\nToda la documentación de obra ya está en la carpeta compartida.${adminMsgWa}\n\n${ceeFolderLink ? '📁 Carpeta: ' + ceeFolderLink + '\n' : ''}${portalLink ? '🔗 Portal: ' + portalLink + '\n' : ''}\n¡Gracias!\n*BROKERGY · Ingeniería Energética*`;
                } else {
                    waMsg = `${urgentWaPrefix}¡Hola *${certName}*!\n\nTe hemos asignado el expediente *${expedienteNum}*${clienteName ? ` (${clienteName})` : ''} para el *CEE Inicial*.\n\nTienes toda la documentación en la carpeta y el portal.${adminMsgWa}\n\n${ceeFolderLink ? '📁 Carpeta: ' + ceeFolderLink + '\n' : ''}${portalLink ? '🔗 Portal: ' + portalLink + '\n' : ''}\n¡Gracias!\n*BROKERGY · Ingeniería Energética*`;
                }

                waMsg = enApp ? certappCrm.conEnlaceApp(waMsg, enApp.url) : conEnlaceEncargo(waMsg, encargoLink);
                try {
                    const waRes = await whatsappService.sendText(certPhone, waMsg);
                    // sendText siempre encola en BD; si el cliente no está READY, se enviará al reconectar.
                    channels.push(waRes?.state === 'READY' ? 'WhatsApp' : 'WhatsApp (encolado)');
                } catch (waErr) {
                    console.error('[notify-certificador] Error WhatsApp:', waErr.message);
                    channels.push('WhatsApp (encolado)');
                }
            }
        }

        // === AVISO AL CLIENTE (mismo botón) ===
        let avisoCliente = null;
        if (avisarCliente && channels.length > 0) {
            try {
                const r = await enviarAvisoClienteCee(exp, {
                    phase, channels: clienteChannels, mensaje: clienteMessage, asunto: clienteAsunto,
                });
                if (r.canales.length) {
                    avisoCliente = r;
                    // Sello anti-repetición: reasignar técnico no puede volver a
                    // anunciarle al cliente que su trámite acaba de empezar.
                    const sello = {
                        ...(exp.documentacion?.aviso_cliente_cee || {}),
                        [r.fase]: { at: new Date().toISOString(), to: r.to, canales: r.canales },
                    };
                    // Se escribe en `exp.documentacion` ANTES de persistirlo porque el
                    // bloque de historial que va justo debajo parte de ese objeto: sin
                    // esto, su UPDATE se llevaría el sello por delante.
                    exp.documentacion = { ...(exp.documentacion || {}), aviso_cliente_cee: sello };
                    await supabase.from('expedientes')
                        .update({ documentacion: exp.documentacion, updated_at: new Date().toISOString() })
                        .eq('id', req.params.id);
                }
            } catch (avErr) {
                // Nunca tumba el encargo: el certificador ya lo tiene.
                console.error('[notify-certificador] aviso al cliente:', avErr.message);
            }
        }

        // ── Registro en historial (Trazabilidad) ────────────────────────────────
        // También el "solo asignar": sin esta línea, asignar un técnico sin avisarle
        // no dejaba NINGÚN rastro, y "¿se lo mandé o no?" no tenía respuesta.
        const anotarAsignacion = soloAsignar && template === 'standard';
        if (channels.length > 0 || anotarAsignacion) {
            try {
                const docObj = exp.documentacion || {};
                const historial = docObj.historial || [];
                // `origen` distingue en el historial un envío hecho desde el expediente
                // de uno disparado con un clic desde el parte diario.
                const userName = req.internalCall
                    ? (req.body?.origen === 'parte' ? 'PARTE DE SEGUIMIENTO' : 'AGENTE IA')
                    : (req.user?.rol_nombre === 'ADMIN'
                        ? 'ADMINISTRADOR'
                        : (req.user?.acronimo || req.user?.razon_social || 'SISTEMA'));

                const priorityTag = priority === 'urgent' ? ' · 🚨 URGENTE' : '';
                // Qué se le estaba reclamando: sin esto el historial no distingue un
                // recordatorio de emisión de uno de registro.
                const esperaTag = template === 'standard'
                    ? ''
                    : ` · ${esRegistro ? 'Registro en Industria' : 'Emisión del CEE'}`;
                const sentBody = mensajeTecnico || adminMessage;
                const msgTag = sentBody ? `\n💬 Mensaje: "${sentBody}"` : '';
                // El encargo también está en su app de certificadores (crm.encargar).
                const appTag = enApp && encargoEnApp
                    ? ` · 📲 en su app de certificadores (${enApp.obra.numero_expediente}), pendiente de que lo acepte`
                    : '';
                if (channels.length > 0) {
                    historial.push({
                        id: Date.now().toString() + '_certnotif',
                        tipo: 'notificacion_certificador',
                        texto: `Notificación ${phaseLabel} (${templateLabels[template] || 'Estándar'}${esperaTag}${priorityTag}) enviada a ${certName} vía ${channels.join(' + ')}${appTag}${msgTag}`,
                        fecha: new Date().toISOString(),
                        usuario: userName,
                        priority,
                        espera,
                        adminMessage,
                        customMessage: mensajeTecnico
                    });
                } else {
                    const tecnico = cert.razon_social || cert.acronimo || certName;
                    historial.push({
                        id: Date.now().toString() + '_certasig',
                        tipo: 'certificador_asignado',
                        texto: encargoPendiente
                            ? `Certificador ${tecnico} asignado SIN AVISAR · el encargo del ${phaseLabel} queda PENDIENTE DE ENVIAR`
                            : delAgente
                                ? `🤖 ${phaseLabel} encargado al AGENTE IA · lo prepara con las skills y avisa al terminar`
                                : `Certificador ${tecnico} asignado (certificador de Brokergy: no se envía aviso)${appTag}`,
                        fecha: new Date().toISOString(),
                        usuario: userName,
                    });
                }

                if (avisoCliente) {
                    historial.push({
                        id: Date.now().toString() + '_avisocli',
                        tipo: 'aviso_cliente_cee',
                        texto: `Aviso de inicio de trámite (${phaseLabel}) enviado al Cliente${avisoCliente.nombre ? ` (${avisoCliente.nombre})` : ''} vía ${avisoCliente.canales.join(' + ')}`,
                        fecha: new Date().toISOString(),
                        usuario: userName,
                    });
                }

                await supabase.from('expedientes')
                    .update({ documentacion: { ...docObj, historial }, updated_at: new Date().toISOString() })
                    .eq('id', req.params.id);

                if (priority === 'urgent') {
                    await supabase.from('expedientes')
                        .update({ prioridad: 'URGENTE' })
                        .eq('id', req.params.id);
                }
            } catch (histErr) {
                console.error('[notify-certificador] Error guardando historial:', histErr.message);
            }
        }

        res.json({
            ok: true,
            sentTo: sendEmail ? cert.email : null,
            certName,
            ceeFolderId,
            ceeFolderLink,
            driveAccessGranted,
            emailSent: sendEmail,
            whatsAppSent: sendWhatsApp && channels.includes('WhatsApp'),
            channels,
            newEstado: estadoTrasAviso,
            template,
            // "Solo asignar" a un técnico externo: el encargo sigue sin salir, y
            // la pantalla tiene que decirlo en vez de dar la tarea por hecha.
            asignadoSinAviso: soloAsignar,
            encargoPendiente,
            // El encargo está en la app de certificadores del técnico (su nº de obra allí).
            certapp: enApp ? { obra: enApp.obra.numero_expediente, nueva: !!enApp.nueva } : null,
            avisoCliente: avisoCliente
                ? { canales: avisoCliente.canales, to: avisoCliente.to, nombre: avisoCliente.nombre }
                : null,
        });
    } catch (err) {
        console.error('[notify-certificador]', err.message);
        res.status(500).json({ error: 'Error procesando la asignación', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/cert-ack ───────────────────────────────────────
// Endpoint PÚBLICO (sin auth) para que el certificador confirme recepción del encargo.
// Protegido por token temporal generado en notify-certificador.
router.post('/:id/cert-ack', async (req, res) => {
    try {
        const { token } = req.body;
        if (!token) return res.status(400).json({ error: 'Token requerido' });

        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const cee = exp.cee || {};
        if (cee.ack_token !== token) {
            return res.status(403).json({ error: 'Token inválido o expirado. Es posible que se haya enviado una notificación más reciente.' });
        }

        // La fase REAL es la que se guardó al generar el token, no la del body
        // (evita que un URL manipulado cambie el estado a fase incorrecta)
        const phase = cee.ack_phase || req.body.phase || 'initial';

        // Token válido — marcar como confirmado
        const certId = cee.certificador_id;
        const [{ data: cert }, { data: cli }, { data: op }] = await Promise.all([
            supabase.from('prescriptores').select('razon_social, acronimo, nombre_responsable').eq('id_empresa', certId).maybeSingle(),
            exp.cliente_id ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle() : Promise.resolve({ data: null }),
            exp.oportunidad_id ? supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle() : Promise.resolve({ data: null }),
        ]);
        const certName = saludoPartner(cert) || 'Técnico';

        // Ficha del cliente (nombre + dirección de instalación) para dar más contexto en el aviso a BROKERGY
        const { data: clienteData } = buildCertClienteData(exp, op, cli);

        const phaseLabel = phase === 'final' ? 'CEE Final' : 'CEE Inicial';
        const newEstado = phase === 'final' ? 'EN TRABAJO (CEE FINAL)' : 'EN TRABAJO (CEE INICIAL)';
        // El estado global nunca retrocede: la confirmación de un encargo antiguo
        // no puede devolver a "EN TRABAJO" un expediente que ya avanzó.
        const globalEstado = avanzarEstado(exp.estado, newEstado);

        // Invalidar token (uso único)
        cee.ack_token = null;
        cee.ack_confirmed_at = new Date().toISOString();
        cee.ack_confirmed_phase = phase;
        cee.estado = newEstado;

        const seguimiento = exp.seguimiento || { cee_inicial: 'ASIGNADO', cee_final: 'ASIGNADO', anexos: 'PTE_EMITIR' };
        if (phase === 'final') {
            applyStatus(seguimiento, 'cee_final', 'EN_TRABAJO');
        } else {
            applyStatus(seguimiento, 'cee_inicial', 'EN_TRABAJO');
        }

        // Persistimos cee + seguimiento + estado global + historial en una sola escritura
        const docObj = exp.documentacion || {};
        const historial = docObj.historial || [];
        const nowIso = new Date().toISOString();

        // Entry de confirmación (tipo)
        historial.push({
            id: Date.now().toString() + '_certack',
            tipo: 'confirmacion_certificador',
            texto: `El certificador ${certName} ha confirmado la recepción del encargo ${phaseLabel}`,
            fecha: nowIso,
            usuario: certName
        });
        // Entry de cambio de estado (para historial unificado)
        historial.push({
            id: Date.now().toString() + '_status_certack',
            estado: globalEstado,
            fecha: nowIso,
            usuario: certName
        });

        await supabase.from('expedientes')
            .update({
                cee,
                seguimiento,
                estado: globalEstado,
                documentacion: { ...docObj, historial },
                updated_at: nowIso
            })
            .eq('id', req.params.id);

        if (globalEstado !== exp.estado) {
            syncExpedienteFolderAsync({ ...exp, estado: globalEstado, cee }, { motivo: 'cert-ack' });
        }

        // Notificar a BROKERGY por email (de fondo, sin bloquear respuesta)
        setImmediate(async () => {
            try {
                await emailService.sendCertifierAcceptedAdminNotification(exp.id, exp.numero_expediente, certName, phaseLabel, clienteData);
            } catch (mailErr) {
                console.error('[cert-ack] Error enviando notificación a admin:', mailErr.message);
            }
        });

        res.json({ ok: true, certName, phase: phaseLabel, newEstado: cee.estado });
    } catch (err) {
        console.error('[cert-ack]', err.message);
        res.status(500).json({ error: 'Error procesando la confirmación' });
    }
});

// ─── POST /api/expedientes/:id/notify-review ──────────────────────────────
// El certificador notifica que ha subido el CEX y está pendiente de revisión
// Body: { phase, priority?, techMessage? }
router.post('/:id/notify-review', internalKeyOrAuth, async (req, res) => {
    try {
        const { phase } = req.body;
        const priority = req.body?.priority === 'urgent' ? 'urgent' : 'normal';
        const techMessage = (req.body?.techMessage || '').trim() || null;
        // Por la clave interna (la app de certificadores) no hay sesión: quién lo
        // entrega viene en el cuerpo.
        if (req.internalCall) req.user = { nombre: String(req.body?.quien || 'Técnico (app de certificadores)').slice(0, 120) };

        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();

        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const phaseLabel = phase === 'final' ? 'CEE Final' : 'CEE Inicial';
        const newEstado = phase === 'final' ? 'PENDIENTE REVISIÓN (FINAL)' : 'PENDIENTE REVISIÓN (INICIAL)';

        const userName = req.user?.rol_nombre === 'CERTIFICADOR'
            ? (req.user?.acronimo || req.user?.razon_social)
            : (req.user?.nombre || 'Técnico');

        // ── Datos del certificador (para teléfono/email) y del cliente ────
        const certId = exp.cee?.certificador_id || null;
        const [
            { data: cert } = { data: null },
            { data: cli } = { data: null },
            { data: op } = { data: null }
        ] = await Promise.all([
            certId
                ? supabase.from('prescriptores').select('*').eq('id_empresa', certId).maybeSingle()
                : Promise.resolve({ data: null }),
            exp.cliente_id
                ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle()
                : Promise.resolve({ data: null }),
            exp.oportunidad_id
                ? supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle()
                : Promise.resolve({ data: null }),
        ]);

        const inputs = op?.datos_calculo?.inputs || {};
        // Misma ficha de cliente que en el encargo inicial: dirección de instalación
        // y domicilio del cliente por separado.
        const { data: clienteData } = buildCertClienteData(exp, op, cli);
        const clienteName = clienteData.nombre;

        const certName = saludoPartner(cert) || userName || 'Técnico';
        const certPhone = cert?.telefono || cert?.movil || cert?.tlf || null;
        const certEmail = cert?.email || null;

        const expedienteNum = exp.numero_expediente || op?.id_oportunidad || req.params.id;
        const portalLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;
        const ceeFolderLink = exp.cee?.cee_folder_link || null;

        const prevSeguimiento = exp.seguimiento || {};
        const seguimientoKey = phase === 'final' ? 'cee_final' : 'cee_inicial';

        // ¿Es un reenvío? (ya estaba PTE_REVISION antes de esta llamada)
        const isResend = prevSeguimiento[seguimientoKey] === 'PTE_REVISION';

        // Guard: si Brokergy ya dio el visto bueno (REVISADO o REGISTRADO), la nueva subida
        // de .CEX es el definitivo — solo se registra el evento, sin retroceder el estado.
        const postApprovalStates = ['REVISADO', 'REGISTRADO'];
        const isAlreadyApproved = postApprovalStates.includes(prevSeguimiento[seguimientoKey]);

        const docObj = exp.documentacion || {};
        const historial = docObj.historial || [];

        if (isAlreadyApproved) {
            historial.push({
                id: Date.now().toString() + '_cex_def',
                tipo: 'informativo',
                texto: `El certificador ha subido la versión definitiva del .CEX del ${phaseLabel}. El expediente ya estaba revisado y aprobado por BROKERGY; no se requiere nueva revisión.`,
                fecha: new Date().toISOString(),
                usuario: userName || 'Sistema'
            });

            const { error: updErr } = await supabase.from('expedientes')
                .update({ documentacion: { ...docObj, historial }, updated_at: new Date().toISOString() })
                .eq('id', req.params.id);

            if (updErr) throw updErr;

            return res.json({
                ok: true,
                alreadyApproved: true,
                message: 'CEX actualizado. Estado no modificado — el expediente ya estaba aprobado por Brokergy.'
            });
        }

        // Preparar actualizaciones
        const cee = exp.cee || {};
        cee.estado = newEstado;
        // `cee.estado` es la etiqueta de la fase del CEE; el estado GLOBAL solo avanza.
        const globalEstado = avanzarEstado(exp.estado, newEstado);

        const priorityTag = priority === 'urgent' ? ' · 🚨 URGENTE' : '';
        const msgTag = techMessage ? `\n💬 Mensaje: "${techMessage}"` : '';
        const resendTag = isResend ? ' (reenvío)' : '';

        // La REVISIÓN automática de lo que ha subido (la que ve el técnico al
        // subir y Fran con la lupa). Va en el aviso con el veredicto COMPLETO
        // —el de Fran, con lo que el técnico no ve—: es lo que decide si hay que
        // abrir el expediente ya o puede esperar. No sustituye al visto bueno.
        const { lineaParaStaff } = require('../services/cee/revisionTecnico');
        const revisionGuardada = exp.cee?.[phase === 'final' ? 'revision_final' : 'revision_inicial'] || null;
        const revisionLinea = lineaParaStaff(revisionGuardada);
        const revisionTag = revisionLinea ? `\n🔎 Revisión automática: ${revisionLinea}` : '';

        // 1. Notificación técnica (con prioridad y mensaje opcional)
        historial.push({
            id: Date.now().toString() + '_revreq',
            tipo: 'notificacion_tecnica',
            texto: `El técnico ha subido el archivo .CEX del ${phaseLabel}${priorityTag}${resendTag}. PENDIENTE DE REVISIÓN por BROKERGY.${msgTag}${revisionTag}`,
            priority,
            techMessage,
            isResend,
            fecha: new Date().toISOString(),
            usuario: userName || 'Sistema'
        });

        // 2. Cambio de estado para historial unificado (solo si no es reenvío)
        if (!isResend) {
            historial.push({
                id: Date.now().toString() + '_status',
                estado: globalEstado,
                fecha: new Date().toISOString(),
                usuario: userName || 'Sistema'
            });
        }

        const seguimiento = exp.seguimiento || { cee_inicial: 'ASIGNADO', cee_final: 'ASIGNADO', anexos: 'PTE_EMITIR' };
        if (phase === 'final') {
            applyStatus(seguimiento, 'cee_final', 'PTE_REVISION');
        } else {
            applyStatus(seguimiento, 'cee_inicial', 'PTE_REVISION');
        }

        // Enlace one-tap "Dar visto bueno" del email al admin. Firma HMAC stateless
        // (ver approveCeeSignature): NO se guarda en `seguimiento` para que el
        // autoguardado del módulo no lo pueda pisar.
        const approvePhaseKey = phase === 'final' ? 'final' : 'inicial';
        const approveCeeToken = approveCeeSignature(req.params.id, approvePhaseKey);

        const { error: updErr } = await supabase.from('expedientes')
            .update({
                cee,
                estado: globalEstado,
                seguimiento,
                documentacion: { ...docObj, historial },
                updated_at: new Date().toISOString()
            })
            .eq('id', req.params.id);

        if (updErr) {
            console.error('Error actualizando Supabase en notify-review:', updErr);
            throw updErr;
        }

        if (globalEstado !== exp.estado) {
            syncExpedienteFolderAsync({ ...exp, estado: globalEstado, cee }, { motivo: 'notify-review' });
        }

        // Enlace one-tap para el email del admin
        const approveLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/api/expedientes/${req.params.id}/approve-cee-from-email?token=${approveCeeToken}&phase=${approvePhaseKey}`;

        // Enlace "abrir carpeta LOCAL del expediente" (https → lanza brokergylocal:).
        const openFolderToken = openFolderSignature(req.params.id);
        const openLocalLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/api/expedientes/${req.params.id}/open-local-folder?token=${openFolderToken}`;

        const channels = [];

        // Email rico al admin
        try {
            await emailService.sendReviewRequestEmailToAdmin({
                expedienteId: exp.id,
                numExp: expedienteNum,
                certName,
                certPhone,
                certEmail,
                phase,
                clienteName,
                clienteData,
                portalLink,
                ceeFolderLink,
                openLocalLink,
                approveLink,
                priority,
                techMessage,
                isResend,
                revisionLinea,
                revisionAt: revisionGuardada?.at || null,
            });
            channels.push('Email');
        } catch (mailErr) {
            console.error('Error enviando email a admin notify-review:', mailErr.message);
        }

        // WhatsApp al admin (homogeneidad con el flujo admin → cert)
        try {
            const adminPhone = process.env.WHATSAPP_ADMIN_CHAT;
            if (adminPhone) {
                const urgentWaPrefix = priority === 'urgent' ? '🚨 *URGENTE* 🚨\n\n' : '';
                const resendWaTag = isResend ? ' *(reenvío)*' : '';
                const msgBlock = techMessage ? `\n💬 *Mensaje del técnico:* ${techMessage}\n` : '';
                const clientLine = clienteName ? ` del cliente *${clienteName}*` : '';
                // Sin el enlace de visto bueno: aquel APRUEBA con un GET, y la
                // vista previa de enlaces de WhatsApp lo abriría sola. Va en el email.
                const revBlock = revisionLinea ? `\n🔎 *Revisión automática:* ${revisionLinea}\n` : '';
                const waMsg = `${urgentWaPrefix}📢 *REVISIÓN SOLICITADA*${resendWaTag}\n\nEl técnico *${certName}* ha subido el *.CEX* del *${phaseLabel}* del expediente *${expedienteNum}*${clientLine}.${msgBlock}${revBlock}\n${certPhone ? '📞 Tlf técnico: ' + certPhone + '\n' : ''}🔗 Ver expediente: ${portalLink}\n${ceeFolderLink ? '📁 Carpeta CEE: ' + ceeFolderLink + '\n' : ''}\n*BROKERGY · Ingeniería Energética*`;
                await whatsappService.sendText(adminPhone, waMsg);
                channels.push('WhatsApp');
            }
        } catch (waErr) {
            console.error('[notify-review] Error WhatsApp admin:', waErr.message);
        }

        res.json({ ok: true, newEstado, priority, isResend, channels });
    } catch (err) {
        console.error('[notify-review]', err.message);
        res.status(500).json({ error: 'Error procesando la solicitud de revisión' });
    }
});

// ─── GET /api/expedientes/:id/approve-cee-links ───────────────────────────
// Devuelve los enlaces que el visto bueno añadirá al mensaje: descarga (carpeta
// CEE INICIAL/FINAL) y subida (popup del CEE registrado). Solo LECTURA — no crea
// carpeta ni cambia permisos (eso lo hace approve-cee al enviar de verdad). Sirve
// para que el admin vea en el preview lo que recibirá el certificador.
router.get('/:id/approve-cee-links', staffOnly, async (req, res) => {
    try {
        const ceeUploadService = require('../services/ceeUploadService');
        const phase = req.query.phase === 'final' ? 'final' : 'inicial';
        // OJO: expedientes NO tiene columna drive_folder_id (vive en datos_calculo).
        const { data: exp } = await supabase
            .from('expedientes').select('id, oportunidad_id').eq('id', req.params.id).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const APP_BASE = process.env.FRONTEND_URL || 'https://app.brokergy.es';
        let presentFolderLink = null;
        try {
            const driveFolderId = await ceeUploadService.resolveDriveFolderId(exp);
            if (driveFolderId) presentFolderLink = await ceeUploadService.findCeeSectionFolderLink(driveFolderId, phase);
        } catch (e) { console.warn('[approve-cee-links]', e.message); }

        const upTok = ceeUploadService.ceeUploadSignature(req.params.id, phase);
        const ceeUploadLink = `${APP_BASE}/subir-cee/${req.params.id}?token=${upTok}&phase=${phase}`;

        res.json({ presentFolderLink, ceeUploadLink });
    } catch (err) {
        console.error('[approve-cee-links]', err.message);
        res.status(500).json({ error: 'Error obteniendo enlaces' });
    }
});

// ─── GET /api/expedientes/:id/borrador-cee ────────────────────────────────
// Los papeles del PROPIETARIO para registrar el CEE en su comunidad (regla 255):
// qué pide, qué falta y el WhatsApp con el enlace de firma. GET = estado y borrador
// del mensaje (sin enviar); POST enviar = sale de verdad (o `dry_run`). El envío
// es a un tercero: staffOClaveInterna (regla 102), para que un script o el MCP
// puedan lanzarlo también.
router.get('/:id/registro-ccaa', staffOnly, async (req, res) => {
    try {
        const r = await require('../services/registroCeeCcaa').enviar(req.params.id, { dry_run: true });
        res.json(r);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});
router.post('/:id/registro-ccaa/enviar', staffOClaveInterna, async (req, res) => {
    try {
        const { dry_run, tlf, texto, saludo, para } = req.body || {};
        const usuario = req.user?.email || req.user?.nombre || 'clave interna';
        const r = await require('../services/registroCeeCcaa').enviar(req.params.id, {
            dry_run: !!dry_run, tlf: tlf || null, texto: texto || null,
            saludo: typeof saludo === 'string' ? saludo : null, para: para === 'propietario' ? 'propietario' : null, usuario,
        });
        res.status(r.ok ? 200 : 409).json(r);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// ─── Firmas guardadas (regla 258) ─────────────────────────────────────────
// El trazo PNG de quien firmó a mano (Convenio/anexos o registro del CEE), para
// reutilizarlo ante un requerimiento. Solo el equipo; el enlace de Drive, solo
// ADMIN (regla 1). Ver la firma no cuenta como uso; DESCARGARLA o ESTAMPARLA sí,
// y exige decir en qué documento (queda en el historial).
const firmaPdfUpload = require('multer')({
    storage: require('multer').memoryStorage(),
    limits: { fileSize: 30 * 1024 * 1024, files: 1 },
});
const usuarioDe = (req) => req.user?.nombre || req.user?.email || 'Equipo';

router.get('/:id/firmas-guardadas', staffOnly, async (req, res) => {
    try {
        const r = await require('../services/firmasGuardadas').listar(req.params.id);
        const admin = req.user?.rol_nombre === 'ADMIN';
        res.json({ ...r, firmas: r.firmas.map(({ link, drive_id, ...f }) => (admin ? { ...f, link } : f)) });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

router.get('/:id/firmas-guardadas/:clave/png', staffOnly, async (req, res) => {
    try {
        const { buffer } = await require('../services/firmasGuardadas').leerPng(req.params.id, req.params.clave);
        res.set('Content-Type', 'image/png').set('Cache-Control', 'private, no-store').send(buffer);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

router.post('/:id/firmas-guardadas/:clave/reutilizar', staffOnly, async (req, res) => {
    try {
        const fg = require('../services/firmasGuardadas');
        const { buffer, ficha } = await fg.leerPng(req.params.id, req.params.clave);
        await fg.registrarReuso(req.params.id, { clave: req.params.clave, documento: req.body?.documento, usuario: usuarioDe(req) });
        res.set('Content-Type', 'image/png')
            .set('Content-Disposition', `attachment; filename="${encodeURIComponent(ficha.fichero || 'firma.png')}"`)
            .send(buffer);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

router.post('/:id/firmas-guardadas/:clave/estampar', staffOnly, firmaPdfUpload.single('pdf'), async (req, res) => {
    try {
        const fg = require('../services/firmasGuardadas');
        if (!req.file?.buffer?.length) return res.status(400).json({ error: 'Falta el PDF' });
        let caja = req.body?.caja;
        try { caja = typeof caja === 'string' ? JSON.parse(caja) : caja; } catch { caja = null; }
        const { buffer } = await fg.leerPng(req.params.id, req.params.clave);
        if (!String(req.body?.documento || '').trim()) return res.status(400).json({ error: 'Falta en qué documento se va a usar' });
        const pdf = await fg.estamparEnPdf(req.file.buffer, buffer, caja);
        await fg.registrarReuso(req.params.id, { clave: req.params.clave, documento: req.body.documento, usuario: usuarioDe(req) });
        const nombre = (req.file.originalname || 'documento.pdf').replace(/\.pdf$/i, '') + '_firmado.pdf';
        res.set('Content-Type', 'application/pdf')
            .set('Content-Disposition', `attachment; filename="${encodeURIComponent(nombre)}"`)
            .send(pdf);
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// El borrador para presentar el CEE en el Registro Autonómico: qué va en cada
// casilla del formulario telemático. Devuelve además el HTML, para que el popup
// pueda pedir el PDF a /api/pdf/generate sin volver a componerlo — así el
// documento que se descarga es EXACTAMENTE el que se está viendo.
//
// staffOnly: el certificador lo recibe adjunto en el visto bueno, que es el
// momento en el que puede presentar. Antes de eso no le hace falta.
router.get('/:id/borrador-cee', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = req.query.fase === 'final' ? 'final' : 'inicial';
        const out = await borradorCeeService.componer('expediente', req.params.id, fase);
        res.json(out);
    } catch (err) {
        console.error('[borrador-cee]', err.message);
        res.status(err.status || 500).json({ error: err.status === 404 ? err.message : 'Error componiendo el borrador' });
    }
});

// ─── GET /api/expedientes/:id/borrador-cee/fichero ────────────────────────
// Uno de los cuatro documentos que se anexan al Registro, bajado de Drive y
// servido YA RENOMBRADO con el NIF del titular delante, que es como hay que
// subirlo. Se pide por CLAVE de documento ('pdf'|'xml'|'mejoras'|'cex'), nunca
// por driveId: así no se puede usar para bajar un fichero de otro expediente.
router.get('/:id/borrador-cee/fichero', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = req.query.fase === 'final' ? 'final' : 'inicial';
        const { buffer, filename, mimeType } =
            await borradorCeeService.fichero('expediente', req.params.id, fase, req.query.doc);
        res.setHeader('Content-Type', mimeType || 'application/octet-stream');
        // El nombre lleva un guion largo y puede llevar tildes: va también en
        // filename* (RFC 5987) o el navegador lo sirve mutilado.
        res.setHeader('Content-Disposition',
            `attachment; filename="${filename.replace(/[^\x20-\x7E]/g, '_')}"; `
            + `filename*=UTF-8''${encodeURIComponent(filename)}`);
        res.send(buffer);
    } catch (err) {
        console.error('[borrador-cee/fichero]', err.message);
        res.status(err.status || 500).json({ error: err.message || 'Error descargando el fichero' });
    }
});

// ─── POST /api/expedientes/:id/borrador-cee/drive ─────────────────────────
// Guarda el borrador en PDF en la carpeta del CEE de su fase (`1. CEE / CEE
// INICIAL|FINAL`), sustituyendo el anterior: para quien presenta abriendo la
// carpeta y no el correo. Toda la lógica vive en `borradorCeeService`.
// 409 cuando no hay nada que guardar (fuera de CLM, sin carpeta), con su motivo.
router.post('/:id/borrador-cee/drive', staffOnly, async (req, res) => {
    try {
        const borradorCeeService = require('../services/borradorCeeService');
        const fase = (req.body?.fase || req.query.fase) === 'final' ? 'final' : 'inicial';
        const out = await borradorCeeService.guardarEnDrive('expediente', req.params.id, fase);
        res.status(out.guardado ? 200 : 409).json(out);
    } catch (err) {
        console.error('[borrador-cee/drive]', err.message);
        res.status(err.status || 500).json({ error: err.status === 404 ? err.message : 'No se pudo guardar el borrador en Drive' });
    }
});

// ─── /api/expedientes/:id/guia-irpf… ──────────────────────────────────────
// La guía de la deducción del IRPF y el envío al cliente de sus dos CEE + la
// guía con un botón. Montada desde `guiaIrpfRutas` para que la gemela de los CEE
// directos sea el mismo código (el módulo CEE llama a `${apiBase}/…`).
require('./guiaIrpfRutas').montarGuiaIrpf(router, 'expediente', { staffOnly });

// Encargar la PRESENTACIÓN del CEE en el Registro a una persona de fuera, con un
// enlace sin cuenta. Montada desde `presentacionCeeRutas` en los dos negocios.
require('./presentacionCeeRutas').montarPresentacionCee(router, 'expediente', { staffOnly });

// ─── GET /api/expedientes/:id/cert-cliente-data ───────────────────────────
// Ficha del cliente tal y como la recibirá el certificador, más la lista de datos
// que faltan. El popup de envío la usa para avisar antes de mandar un encargo
// incompleto (el certificador no puede visitar sin dirección ni llamar sin teléfono).
router.get('/:id/cert-cliente-data', staffOnly, async (req, res) => {
    try {
        const { data: exp } = await supabase
            .from('expedientes').select('id, cliente_id, oportunidad_id, instalacion').eq('id', req.params.id).maybeSingle();
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const [{ data: cli }, { data: op }] = await Promise.all([
            exp.cliente_id ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle() : Promise.resolve({ data: null }),
            exp.oportunidad_id ? supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle() : Promise.resolve({ data: null }),
        ]);

        const { data, missing } = buildCertClienteData(exp, op, cli);
        res.json({ data, missing, clienteId: exp.cliente_id || null });
    } catch (err) {
        console.error('[cert-cliente-data]', err.message);
        res.status(500).json({ error: 'Error obteniendo los datos del cliente' });
    }
});

// ─── POST /api/expedientes/:id/approve-cee ────────────────────────────────
// Admin aprueba el CEX y autoriza presentación
// ─── POST /api/expedientes/:id/revisar-cee?fase=inicial|final ─────────────
// REVISA el CEE que entregó el certificador antes de darle el visto bueno: su
// `.xml` (de la BD o de Drive) y su `.cex` (de Drive, leído por el motor), contra
// el expediente. Devuelve el informe entero y GUARDA el resumen en
// `cee.revision_{fase}`. Fuente única del juicio: `services/cee/revisionCee.js`
// (el MISMO que el CLI y la skill `revisar-cee`).
//
// REGLA — PROPONE, no aprueba: el visto bueno sigue siendo `/approve-cee`, con
// una persona delante. staffOnly: el certificador no se revisa a sí mismo.
router.post('/:id/revisar-cee', staffOnly, async (req, res) => {
    try {
        const { revisarYGuardar } = require('../services/cee/cargarRevision');
        const fase = (req.query.fase || req.body?.fase) === 'final' ? 'final' : 'inicial';
        const out = await revisarYGuardar({
            id: req.params.id, fase,
            usuario: req.user?.nombre || req.user?.email || null,
        });
        res.json(out);
    } catch (err) {
        console.error('[revisar-cee]', err.message);
        res.status(err.status || 500).json({ error: err.status ? err.message : `No se pudo revisar el CEE: ${err.message}` });
    }
});

// ─── POST /api/expedientes/:id/pre-revision-cee?fase=inicial|final ────────
// La REVISIÓN PREVIA que ve el certificador al subir su .xml o su .cex: el MISMO
// juicio que la lupa de Fran (y se GUARDA en el mismo sitio, con
// `origen: 'subida'`, así que la chapa de Fran se colorea sola), pero devuelve
// solo la parte que es del técnico (`revisionTecnico.vistaTecnico`): sin las
// comparaciones con la propuesta.
//
// REGLA — no aprueba nada: el visto bueno sigue siendo `/approve-cee`.
// Abierta al certificador ASIGNADO (y al staff), nunca a otro técnico.
router.post('/:id/pre-revision-cee', suyoSiCertificador, async (req, res) => {
    try {
        const { preRevisar } = require('../services/cee/revisionTecnico');
        const fase = (req.query.fase || req.body?.fase) === 'final' ? 'final' : 'inicial';
        const quien = req.user?.rol_nombre === 'CERTIFICADOR'
            ? (req.user?.acronimo || req.user?.razon_social || req.user?.nombre || 'el técnico')
            : (req.user?.nombre || req.user?.email || null);
        const out = await preRevisar({ id: req.params.id, fase, usuario: `al subir · ${quien}` });
        res.json(out);
    } catch (err) {
        console.error('[pre-revision-cee]', err.message);
        res.status(err.status || 500).json({ error: err.status ? err.message : `No se pudo revisar el CEE: ${err.message}` });
    }
});

// ─── POST /api/expedientes/:id/cee/poner-medida ───────────────────────────
// Pone la MEDIDA DE MEJORA del expediente en el `.cex` INICIAL del técnico —la
// misma que se añadía a mano— y lo deja en su carpeta como
// `{nº} - CEE INICIAL_CON MEDIDA_REVISAR.cex`. No la CALCULA: eso es el motor de
// CE3X al pulsar «Actualizar». Escribe en Drive, así que solo con un gesto.
router.post('/:id/cee/poner-medida', staffOnly, async (req, res) => {
    try {
        const cex = require('../services/ceeEnvolventeCex');
        const { ponerMedida } = require('../services/cee/revisionCex');
        const ctx = await cex.cargarExpediente(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        //: Sin línea de historial a propósito: el historial es un read-modify-write
        //: de `documentacion` entera y pisaría otras escrituras. El rastro es el
        //: propio fichero en Drive y la siguiente revisión.
        const out = await ponerMedida(ctx);
        res.json(out);
    } catch (err) {
        console.error('[poner-medida]', err.message);
        res.status(err.status || 500).json({ error: err.message || 'No se pudo poner la medida' });
    }
});

// ─── POST /api/expedientes/:id/cee/final-desde-medida ─────────────────────
// El CEE FINAL a partir de la medida de mejora del CEE inicial que ENTREGÓ el
// técnico (ver `services/cee/ceeFinalDesdeMedida.js`). Sin `escribir`, solo el
// análisis para el popup; con él, `{nº} - CEE FINAL_REVISAR.cex` en Drive.
// De momento RES060 y RES093.
router.post('/:id/cee/final-desde-medida', staffOnly, async (req, res) => {
    try {
        const cex = require('../services/ceeEnvolventeCex');
        const { prepararFinal } = require('../services/cee/ceeFinalDesdeMedida');
        const ctx = await cex.cargarExpediente(req.params.id);
        if (!ctx) return res.status(404).json({ error: 'Expediente no encontrado' });
        const b = req.body || {};
        const fecha = (v) => (/^\d{4}-\d{2}-\d{2}$/.test(String(v || '')) ? String(v) : null);
        //: Sin línea de historial, como `poner-medida`: el historial es un
        //: read-modify-write de `documentacion` entera. El rastro es el fichero.
        const out = await prepararFinal(ctx, {
            escribir: b.escribir === true,
            fechaEmision: fecha(b.fecha_emision),
            fechaVisita: fecha(b.fecha_visita),
            medidas: Array.isArray(b.medidas) ? b.medidas.map(String) : null,
            textos: (b.textos && typeof b.textos === 'object') ? b.textos : {},
            params: (b.params && typeof b.params === 'object') ? b.params : {},
            version: b.version_ce3x || null,
        });
        const { fichero, ...resto } = out;   // los bytes no viajan al navegador
        res.json(resto);
    } catch (err) {
        console.error('[cee-final-desde-medida]', err.message);
        res.status(err.status || 500).json({ error: err.message || 'No se pudo generar el CEE final' });
    }
});

router.post('/:id/approve-cee', staffOClaveInterna, async (req, res) => {
    try {
        const { phase } = req.body;
        const adminMessage = (req.body?.adminMessage || '').trim() || null;
        // Mensaje editado en el popup de "Validar" + canales elegidos.
        const customMessage = (req.body?.customMessage || '').trim() || null;
        // Nota adicional del popup: se añade al final del mensaje (WhatsApp, email e
        // historial). Va aparte del cuerpo para que "Restaurar plantilla" no la borre.
        const notaAdicional = (req.body?.notaAdicional || '').trim() || null;
        const baseMsg = customMessage || adminMessage;
        const bodyMsg = notaAdicional
            ? `${baseMsg ? `${baseMsg}\n\n` : ''}${notaAdicional}`
            : baseMsg;
        // Por compatibilidad: si no se especifica canal, se envía email (comportamiento previo).
        const sendEmail = req.body?.sendEmail !== false;
        const sendWhatsApp = req.body?.sendWhatsApp === true;
        // Adjuntar los archivos del CEE directamente al email (opcional desde el popup).
        const attachFiles = req.body?.attachFiles === true;
        // El borrador de presentación (lo que va en cada casilla del formulario
        // del Registro). Se adjunta al visto bueno porque es JUSTO el momento en
        // que el certificador puede presentar: mandárselo antes sería pedirle que
        // presente un certificado que todavía no hemos revisado. Por defecto sí,
        // que es lo que se quiere; si el expediente no es de Castilla-La Mancha
        // no hay borrador y el correo sale igual.
        const adjuntarBorrador = req.body?.adjuntarBorrador !== false;
        // Y guardarlo en la carpeta del CEE de esa fase, para quien presenta
        // abriendo la carpeta y no el correo (típico cuando presenta Brokergy).
        // Solo si se pide: un navegador con la versión anterior no lo manda.
        const guardarBorradorDrive = req.body?.guardarBorradorDrive === true;
        // Prioridad del visto bueno: en 'urgent' el asunto del email y el WhatsApp
        // salen marcados con la alarma 🚨 y queda reflejado en el historial.
        const isUrgent = req.body?.priority === 'urgent';
        const ceeUploadService = require('../services/ceeUploadService');
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();
            
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const phaseLabel = phase === 'final' ? 'CEE Final' : 'CEE Inicial';
        const newEstado = phase === 'final' ? 'REVISADO Y LISTO (FINAL)' : 'REVISADO Y LISTO (INICIAL)';

        // Obtener datos del certificador asignado
        const cee = exp.cee || {};
        let certEmail = null;
        let certName = 'Técnico';
        let certPhone = null;
        if (cee.certificador_id) {
            const { data: cert } = await supabase.from('prescriptores').select('*').eq('id_empresa', cee.certificador_id).maybeSingle();
            if (cert) {
                certEmail = cert.email;
                certName = cert.razon_social || cert.acronimo || 'Técnico';
                certPhone = cert.tlf || cert.tlf_contacto || cert.landing_telefono_contacto || null;
            }
        }

        // Preparar actualizaciones (Estado interno, global y seguimiento)
        cee.estado = newEstado;
        const globalEstado = avanzarEstado(exp.estado, newEstado);

        const seguimiento = exp.seguimiento || { cee_inicial: 'ASIGNADO', cee_final: 'ASIGNADO', anexos: 'PTE_EMITIR' };
        // Un visto bueno sobre un CEE ya REGISTRADO no lo devuelve a REVISADO: el
        // mensaje sale igual, pero el subestado solo avanza. Volver atrás lo sacaba en
        // «sin registrar» y en «Enviar a presentar a Eva» (25RES080_31, 12/10/2026).
        const segKeyFase = phase === 'final' ? 'cee_final' : 'cee_inicial';
        if (seguimiento[segKeyFase] !== 'REGISTRADO') {
            applyStatus(seguimiento, segKeyFase, 'REVISADO');
        }

        const docObj = exp.documentacion || {};
        const historial = docObj.historial || [];

        // Registro de la aprobación
        historial.push({
            id: Date.now().toString() + '_revok',
            tipo: 'aprobacion_tecnica',
            texto: `BROKERGY ha revisado y dado el VISTO BUENO al ${phaseLabel}${isUrgent ? ' (registro solicitado como 🚨 URGENTE)' : ''}. Se autoriza su registro en Industria.${bodyMsg ? ` Nota: ${bodyMsg}` : ''}`,
            fecha: new Date().toISOString(),
            usuario: 'ADMINISTRADOR'
        });

        // Registro de cambio de estado (para el historial unificado)
        historial.push({
            id: Date.now().toString() + '_status_revok',
            estado: globalEstado,
            fecha: new Date().toISOString(),
            usuario: 'ADMINISTRADOR'
        });

        // Actualizar en Supabase (Todo en una sola llamada)
        const { error: updErr } = await supabase.from('expedientes')
            .update({ 
                cee, 
                estado: globalEstado,
                seguimiento,
                documentacion: { ...docObj, historial },
                updated_at: new Date().toISOString()
            })
            .eq('id', req.params.id);

        if (updErr) throw updErr;

        if (globalEstado !== exp.estado) {
            syncExpedienteFolderAsync({ ...exp, estado: globalEstado, cee }, { motivo: 'approve-cee' });
        }

        // Con el visto bueno, el borrador `_REVISAR` de la casa pasa a su nombre
        // definitivo (lo que se firma y se presenta) ANTES de preparar adjuntos y
        // enlaces. Nunca tumba el visto bueno.
        let canonico = null;
        try {
            canonico = await require('../services/cee/canonicoAlVistoBueno')
                .aCanonico({ negocio: 'cae', clave: req.params.id, fase: phase === 'final' ? 'final' : 'inicial' });
        } catch (e) { canonico = { ok: false, promovidos: [], archivados: [], avisos: [e.message] }; }

        // Notificar al técnico que ya tiene luz verde, por los canales elegidos.
        // Esperamos los envíos para devolver el estado real de cada canal (sin esto el
        // frontend no podía saber si se envió email/WhatsApp).
        const portalLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;
        let emailSent = false;
        let whatsAppSent = false;
        let waReason = null; // 'sin_telefono' | 'encolado' | 'error' | null

        // ── Enlaces del visto bueno: DESCARGA (carpeta CEE INICIAL/FINAL, pública)
        //    + SUBIDA (popup para subir el CEE registrado una vez presentado) ──
        const normPhase = phase === 'final' ? 'final' : 'inicial';
        const APP_BASE = process.env.FRONTEND_URL || 'https://app.brokergy.es';
        let presentFolderLink = null;
        let ceeUploadLink = null;
        let attachments;
        try {
            const driveFolderId = await ceeUploadService.resolveDriveFolderId(exp);
            if (driveFolderId) {
                const section = await ceeUploadService.ensureCeeSectionFolder(driveFolderId, normPhase);
                presentFolderLink = section.link;
                if (attachFiles) {
                    attachments = await ceeUploadService.getCeeSectionAttachments(driveFolderId, normPhase);
                }
            }
            const upTok = ceeUploadService.ceeUploadSignature(req.params.id, normPhase);
            ceeUploadLink = `${APP_BASE}/subir-cee/${req.params.id}?token=${upTok}&phase=${normPhase}`;
        } catch (linkErr) {
            console.warn('[approve-cee] no se pudieron preparar los enlaces del CEE:', linkErr.message);
        }

        // El borrador va aparte de los ficheros del CEE: no sale de Drive y no
        // depende de `attachFiles`. Un fallo suyo NUNCA tumba el visto bueno —
        // el certificador ya tiene el enlace de descarga y puede presentar igual.
        // Guardarlo en Drive no depende de los canales: se hace aunque no salga
        // ningún correo (presenta Brokergy y lo único que se abre es la carpeta).
        const { adjunto: borradorAdjunto, borradorDrive } = await require('../services/borradorCeeService')
            .paraVistoBueno('expediente', req.params.id, normPhase, {
                adjuntar: adjuntarBorrador && sendEmail && !!certEmail,
                guardar: guardarBorradorDrive,
            });
        if (borradorAdjunto) attachments = [...(attachments || []), borradorAdjunto];
        // El enlace a los DOS PASOS que le quedan: firmar y presentar. Va PRIMERO
        // porque es lo que hay que hacer; los otros dos son de apoyo (descargar
        // sueltos, subir el registro) y siguen ahí para quien ya tenga la costumbre.
        // Mismo token que /subir-cee: mismo técnico, expediente y fase.
        const presentarLink = ceeUploadLink ? ceeUploadLink.replace('/subir-cee/', '/presentar-cee/') : null;
        // Con qué fecha hay que firmar. Autofirma sella con el reloj del ordenador de
        // quien firma, así que la app no puede imponerla: decírsela ANTES es la mitad
        // del arreglo — la otra es comprobarla al recibir el documento.
        const fechaFirmaPedida = (req.body?.fechaFirma || '').trim()
            || require('../services/ceeFirmaService').fechaDelCertificado(exp, normPhase);
        const fechaFirmaEs = /^[0-9]{4}-[0-9]{2}-[0-9]{2}/.test(String(fechaFirmaPedida || ''))
            ? String(fechaFirmaPedida).slice(0, 10).split('-').reverse().join('/') : null;
        const bloquePresentar = presentarLink
            ? `

🖊️ Fírmalo y preséntalo desde aquí (te lleva paso a paso):
${presentarLink}` : '';
        const bloqueFecha = fechaFirmaEs
            ? `

📅 Fírmalo con fecha *${fechaFirmaEs}*, la misma con la que se emitió el certificado.` : '';
        const ceeLinksBlock = `${bloquePresentar}${bloqueFecha}${presentFolderLink ? `\n\n📥 Descarga los archivos del ${phaseLabel} para presentarlos:\n${presentFolderLink}` : ''}${ceeUploadLink ? `\n\n📤 Una vez presentado, sube aquí el ${phaseLabel} registrado (etiqueta + justificante):\n${ceeUploadLink}` : ''}`;

        // EMAIL
        if (sendEmail && certEmail) {
            try {
                // Ficha del cliente para que el certificador la tenga a mano al registrar.
                const [{ data: cliAp }, { data: opAp }] = await Promise.all([
                    exp.cliente_id ? supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle() : Promise.resolve({ data: null }),
                    exp.oportunidad_id ? supabase.from('oportunidades').select('*').eq('id', exp.oportunidad_id).maybeSingle() : Promise.resolve({ data: null }),
                ]);
                const { data: clienteDataAp } = buildCertClienteData(exp, opAp, cliAp);

                await emailService.sendCertificadorApproveNotification(
                    certEmail, certName, exp.numero_expediente, phaseLabel, portalLink,
                    (cee.cee_folder_link || null), adminMessage, bodyMsg,
                    { presentFolderLink, ceeUploadLink, presentarLink, fechaFirma: fechaFirmaEs, attachments, clienteData: clienteDataAp, urgent: isUrgent }
                );
                emailSent = true;
            } catch (mailErr) {
                console.error('[approve-cee] Error enviando email de visto bueno al certificador:', mailErr.message);
            }
        }

        // WHATSAPP
        if (sendWhatsApp) {
            if (!certPhone) {
                waReason = 'sin_telefono';
                console.warn('[approve-cee] Certificador sin teléfono para WhatsApp');
            } else {
                // Si el admin no editó el mensaje (fallback), incrustamos el deep-link al
                // expediente. Cuando hay bodyMsg, el enlace ya viene dentro (buildCertApproveMessage).
                const expedienteWa = bodyMsg ? '' : `\n\n🔗 Abre el expediente directamente en la app:\n${portalLink}`;
                const waMsg = bodyMsg
                    ? `${bodyMsg}${ceeLinksBlock}\n\n*BROKERGY · Ingeniería Energética*`
                    : `${isUrgent
                        ? `🚨*¡Urgente ${(certName || '').trim().split(/\s+/)[0] || 'técnico'}!* 🚨\n\nYa tienes luz verde para registrar el ${phaseLabel} del expediente ${exp.numero_expediente} en Industria.\n\n🚨 Te pedimos que lo priorices: necesitamos el registro con carácter URGENTE.`
                        : `✅ *Visto bueno* — ${phaseLabel}\n\nHola ${certName}, ya tienes luz verde para registrar el ${phaseLabel} del expediente ${exp.numero_expediente} en Industria.`
                    }${expedienteWa}${ceeLinksBlock}\n\n*BROKERGY · Ingeniería Energética*`;
                try {
                    const waRes = await whatsappService.sendText(certPhone, waMsg);
                    whatsAppSent = true; // se ha encolado/enviado correctamente
                    if (waRes?.state && waRes.state !== 'READY') waReason = 'encolado';
                } catch (waErr) {
                    console.error('[approve-cee] Error enviando WhatsApp de visto bueno al certificador:', waErr.message);
                    waReason = 'error';
                }
            }
        }

        res.json({ ok: true, newEstado, seguimiento, emailSent, whatsAppSent, waReason, sentTo: emailSent ? certEmail : null, borradorDrive, canonico });
    } catch (err) {
        console.error('[approve-cee]', err.message);
        res.status(500).json({ error: 'Error aprobando el CEE' });
    }
});

// Regenerar número de expediente (PATCH /api/expedientes/:id/regenerar-numero)
// Se usa cuando se cambia de programa (Aerotermia <-> Reforma) después de creado
router.patch('/:id/regenerar-numero', adminOnly, async (req, res) => {
    try {
        const { targetProgram } = req.body;
        const usuarioName = req.user.rol_nombre === 'ADMIN' 
            ? 'ADMINISTRADOR' 
            : (req.user.acronimo || req.user.razon_social || 'PARTNER');

        const result = await expedienteService.migrateExpedienteProgram(req.params.id, usuarioName, targetProgram);
        res.status(200).json(result);
    } catch (error) {
        console.error('Error al regenerar número:', error.message);
        res.status(500).json({ error: 'Error al regenerar el número de expediente', details: error.message });
    }
});

// ─── VÍA DEL FACTOR MULTIPLICADOR (BOE-A-2026-23367) ──────────────────────────
// Un expediente por la vía FM lleva «FM» en su número (26RES060FM_N, mismo contador que su ficha)
// y pide los 13 documentos de su ficha. Lógica: utils/viaFm.js; numeración:
// expedienteService.cambiarViaFm. Ver
// docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md

// Estado de cada documento que ya cubre OTRO del expediente.
function estadoDocCubierto(cubre, exp, uploads) {
    const doc = exp.doc || {};
    const seg = exp.seguimiento || {};
    const firmado = (campo) => (doc[campo] ? 'firmado' : null);
    switch (cubre) {
        case 'anexo_i': return firmado('anexo_i_signed_link') || 'pendiente';
        case 'convenio': {
            // Punto 12: el consentimiento del IRPF va en el Convenio de la vía FM. Uno
            // firmado ANTES de pasar a la vía no lo lleva: hay que volver a firmarlo.
            // Y en la VISTA PREVIA (el expediente aún va por la vigente) cualquier
            // Convenio firmado es sin cláusula: solo la lleva el de un número FM.
            if (!doc.anexo_cesion_signed_link) return 'pendiente';
            if (!require('../utils/fichas').esNumeroFm(exp.numero_expediente)) return 'sin_clausula';
            const activada = exp.via_fm?.activada_at;
            const firmadoAt = doc.anexo_cesion_signed_at;
            return activada && (!firmadoAt || firmadoAt < activada) ? 'sin_clausula' : 'firmado';
        }
        case 'convenio_fg': {
            // Punto 13 (RES060_FM en zona D/E): la cláusula del «informado» va en el
            // Convenio desde su V7. Uno enviado (o firmado) antes no la lleva. Un
            // documento suelto ya firmado (el de antes del 30/11/2026) también vale.
            if ((uploads.FM_INFORMADO_FG || []).length) return 'aportado';
            const base = estadoDocCubierto('convenio', exp, uploads);
            if (base !== 'firmado') return base;
            const cuando = doc.anexo_cesion_sent_at || doc.anexo_cesion_signed_at;
            return cuando && String(cuando) >= require('../utils/viaFm').CONVENIO_FG_DESDE ? 'firmado' : 'sin_clausula';
        }
        case 'cifo': return firmado('cert_cifo_signed_link') || 'pendiente';
        // Punto 1 (tipología y, en D/E, sistema de seguridad): va dentro del CIFO desde
        // el 30/11/2026. Una declaración suelta ya subida también vale.
        case 'cifo_tipologia':
            return (uploads.FM_DECL_INSTALADOR || []).length ? 'aportado' : estadoDocCubierto('cifo', exp, uploads);
        case 'anexo_fotografico': return firmado('anexo_fotografico_signed_link') || 'pendiente';
        case 'DOC_RITE': return doc.cert_rite_drive_link || (uploads.DOC_RITE || []).length ? 'aportado' : 'pendiente';
        case 'DOC_FACTURAS': return (doc.facturas || []).length || (uploads.DOC_FACTURAS || []).length ? 'aportado' : 'pendiente';
        // Mismo criterio que `ceeFinalOk` del checklist de validación.
        case 'cee_final': return doc.fecha_registro_cee_final || String(seg.cee_final || '').toUpperCase() === 'REGISTRADO' ? 'registrado' : 'pendiente';
        default: return null;
    }
}

async function cargarViaFm(id) {
    const { data: exp, error } = await supabase
        .from('expedientes')
        .select([
            'id', 'numero_expediente', 'estado', 'lote_id', 'oportunidad_id', 'seguimiento',
            'via_fm:documentacion->via_fm',
            'fm_docs:documentacion->fm_docs',
            'facturas:documentacion->facturas',
            'anexo_i_signed_link:documentacion->>anexo_i_signed_link',
            'anexo_cesion_signed_link:documentacion->>anexo_cesion_signed_link',
            'anexo_cesion_signed_at:documentacion->>anexo_cesion_signed_at',
            'anexo_cesion_sent_at:documentacion->>anexo_cesion_sent_at',
            'cert_cifo_signed_link:documentacion->>cert_cifo_signed_link',
            'anexo_fotografico_signed_link:documentacion->>anexo_fotografico_signed_link',
            'cert_rite_drive_link:documentacion->>cert_rite_drive_link',
            'fecha_registro_cee_final:documentacion->>fecha_registro_cee_final',
            'lf_e:cee->cee_final->>emisionesLetra', 'lf_c:cee->cee_final->>epnrLetra',
            'li_e:cee->cee_inicial->>emisionesLetra', 'li_c:cee->cee_inicial->>epnrLetra',
            'li_zona:cee->cee_inicial->>zonaClimatica',
        ].join(', '))
        .eq('id', id)
        .maybeSingle();
    if (error) throw Object.assign(new Error(error.message), { status: 503 });
    if (!exp) return null;
    const { data: op } = await supabase
        .from('oportunidades')
        .select('zona:datos_calculo->>zona, inputs:datos_calculo->inputs, uploads:datos_calculo->reforma_uploads')
        .eq('id', exp.oportunidad_id)
        .maybeSingle();
    exp.doc = {
        anexo_i_signed_link: exp.anexo_i_signed_link, anexo_cesion_signed_link: exp.anexo_cesion_signed_link,
        cert_cifo_signed_link: exp.cert_cifo_signed_link, anexo_fotografico_signed_link: exp.anexo_fotografico_signed_link,
        cert_rite_drive_link: exp.cert_rite_drive_link, facturas: Array.isArray(exp.facturas) ? exp.facturas : [],
        fecha_registro_cee_final: exp.fecha_registro_cee_final,
        anexo_cesion_signed_at: exp.anexo_cesion_signed_at,
    };
    return { exp, op: op || {} };
}

function respuestaViaFm({ exp, op }) {
    const viaFm = require('../utils/viaFm');
    const fichas = require('../utils/fichas');
    const inputs = op.inputs || {};
    const uploads = op.uploads || {};
    const ficha = fichas.fichaFromNumero(exp.numero_expediente);
    const ctx = viaFm.contextoFm({
        numero: exp.numero_expediente,
        datos: exp.via_fm || {},
        inputs,
        zona: op.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c],
        letrasInicial: [exp.li_e, exp.li_c],
    });
    // Para enseñar lo que pediría ANTES de pasar a la vía, se calcula como si lo fuera.
    const ctxVista = ctx.activa ? ctx : viaFm.contextoFm({
        numero: String(exp.numero_expediente || '').replace(/^(\d{2})(RES060|RES080|RES093)_/, '$1$2FM_'),
        datos: exp.via_fm || {}, inputs, zona: op.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c], letrasInicial: [exp.li_e, exp.li_c],
    });
    // Los que GENERA la app: firmado = ya está en su apartado del gestor; borrador =
    // generado y esperando firma (`documentacion.fm_docs`, sin enlace: el panel lo
    // vuelve a maquetar para enseñarlo, y los enlaces de Drive son solo de ADMIN).
    const fmDocs = exp.fm_docs || {};
    const documentos = viaFm.documentosFm(ctxVista).map((d) => {
        const n = d.slot ? (uploads[d.slot] || []).length : 0;
        const b = d.genera ? fmDocs[d.genera] : null;
        // Generado: firmado solo si lo subido es POSTERIOR al borrador de ahora
        // (regenerarlo vuelve a pedir la firma, `firmadoVigente`).
        const estadoGenerado = viaFm.firmadoVigente(uploads[d.slot], b?.drive_at) ? 'firmado' : (b?.drive_at ? 'borrador' : 'pendiente');
        return {
            ...d,
            estado: d.slot
                ? (d.genera ? estadoGenerado : (n ? 'aportado' : 'pendiente'))
                : estadoDocCubierto(d.cubre, exp, uploads),
            ficheros: d.slot ? n : undefined,
            ...(d.genera ? {
                firma: viaFm.GENERADOS_FM[d.genera]?.firma || null,
                borrador: b?.drive_at ? {
                    at: b.drive_at, por: b.por || null, signed_at: b.signed_at || null,
                    // Oferta de mantenimiento: si el cliente elige en su enlace, y qué eligió.
                    elige: viaFm.variantesVigentes(b) != null,
                    decision_cliente: b.decision_cliente || null,
                } : null,
            } : {}),
        };
    });
    // Inicio de la actuación: la PRIMERA factura, sea anticipo, material o lo que
    // sea (regla 93; la marca `motivo_no_inicio` ya no cuenta, Fran 15/11/2026).
    const fechasFact = (exp.doc.facturas || [])
        .map((f) => String(f.fecha_factura || f.fecha || '').slice(0, 10))
        .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
    const inicioObra = fechasFact[0] || null;
    const bloqueo = expedienteService.bloqueoCambioVia(exp);
    return {
        numero_expediente: exp.numero_expediente,
        admite: fichas.admiteViaFm(ficha),
        activa: ctx.activa,
        bloqueo,
        contexto: { ...ctxVista, activa: ctx.activa },
        documentos,
        vivienda_habitual: ctxVista.tipologia.clase === 'bloque' ? null
            : viaFm.validarViviendaHabitual(ctxVista.datos.facturas_luz, inicioObra),
        inicio_obra: inicioObra,
        facturas_fuera_de_plazo: viaFm.facturasFueraDePlazo(exp.doc.facturas),
    };
}

// GET /api/expedientes/:id/via-fm — el panel de la vía: qué pide, qué hay y qué falla.
router.get('/:id/via-fm', staffOnly, async (req, res) => {
    try {
        const cargado = await cargarViaFm(req.params.id);
        if (!cargado) return res.status(404).json({ error: 'Expediente no encontrado' });
        res.json(respuestaViaFm(cargado));
    } catch (err) {
        console.error('Error GET expedientes/:id/via-fm:', err.message);
        res.status(err.status || 500).json({ error: err.status === 503 ? 'La base de datos no responde' : 'No se pudo leer la vía FM', details: err.message });
    }
});

// POST /api/expedientes/:id/via-fm — { activar: bool }. Pone o quita el «FM»: conserva el número.
router.post('/:id/via-fm', staffOnly, async (req, res) => {
    try {
        if (typeof req.body?.activar !== 'boolean') return res.status(400).json({ error: 'Falta `activar` (true/false)' });
        const usuario = req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user?.nombre || req.user?.email || 'TRABAJADOR');
        const r = await expedienteService.cambiarViaFm(req.params.id, { activar: req.body.activar, usuario });
        const cargado = await cargarViaFm(req.params.id);
        res.json({ ...r, via: cargado ? respuestaViaFm(cargado) : null });
    } catch (err) {
        console.error('Error POST expedientes/:id/via-fm:', err.message);
        res.status(err.status || 500).json({ error: err.message });
    }
});

// PUT /api/expedientes/:id/via-fm/datos — los datos de la vía (`documentacion.via_fm`).
// RPC de MERGE + clave en CLAVES_PROTEGIDAS: el autoguardado de la ficha no la pisa.
router.put('/:id/via-fm/datos', staffOnly, async (req, res) => {
    try {
        const { sanearDatosFm } = require('../utils/viaFm');
        const valor = { ...sanearDatosFm(req.body || {}), at: new Date().toISOString(), por: req.user?.email || null };
        const { data: exp, error: e1 } = await supabase.from('expedientes').select('id').eq('id', req.params.id).maybeSingle();
        if (e1) return res.status(503).json({ error: 'La base de datos no responde' });
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        const { error } = await supabase.rpc('merge_expediente_doc_json', { p_expediente_id: exp.id, p_field: 'via_fm', p_value: valor });
        if (error) throw error;
        const cargado = await cargarViaFm(req.params.id);
        res.json({ ok: true, via: cargado ? respuestaViaFm(cargado) : null });
    } catch (err) {
        console.error('Error PUT expedientes/:id/via-fm/datos:', err.message);
        res.status(500).json({ error: 'No se pudieron guardar los datos de la vía FM', details: err.message });
    }
});

// POST /api/expedientes/:id/via-fm/documento/:genera — { html }. Guarda el BORRADOR
// de un documento de firma de la vía FM (declaración del instalador, informado F/G,
// oferta de mantenimiento, Anexo B) que el panel maqueta con logic/documentosFm.js:
// PDF en «6. ANEXOS CAE» como `{nº} - {fichero}.pdf` (el anterior, a OLD) y el
// sello en `documentacion.fm_docs[genera]` (RPC de MERGE, clave protegida). NO lo
// envía a nadie: el cliente lo encuentra en su enlace de firma y el instalador en
// el suyo. Lo firmado acaba en el apartado del gestor (`GENERADOS_FM[genera].slot`).
router.post('/:id/via-fm/documento/:genera', staffOnly, async (req, res) => {
    try {
        const viaFm = require('../utils/viaFm');
        const { esNumeroFm } = require('../utils/fichas');
        const meta = viaFm.GENERADOS_FM[req.params.genera];
        if (!meta) return res.status(404).json({ error: 'Documento de la vía FM desconocido' });
        // La oferta de mantenimiento sin decidir se guarda además MARCADA de las dos
        // formas (`variante`), para que el cliente elija en su enlace (30/11/2026).
        const variante = req.body?.variante == null ? null : String(req.body.variante);
        if (variante && !(req.params.genera === 'oferta_mantenimiento' && viaFm.DECISIONES_MANTENIMIENTO.includes(variante))) {
            return res.status(400).json({ error: 'Variante no válida' });
        }
        const html = req.body?.html;
        // Solo la maqueta de logic/documentosFm.js (hojas `.fm-page`): no es un
        // conversor de HTML a PDF de propósito general.
        if (typeof html !== 'string' || html.length > 1500000 || !html.includes('class="fm-page"')) {
            return res.status(400).json({ error: 'Falta el documento (html de la vía FM)' });
        }
        const { data: exp, error } = await supabase.from('expedientes')
            .select('id, numero_expediente, oportunidad_id, fm_docs:documentacion->fm_docs')
            .eq('id', req.params.id).maybeSingle();
        if (error) return res.status(503).json({ error: 'La base de datos no responde' });
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!esNumeroFm(exp.numero_expediente)) return res.status(409).json({ error: 'El expediente no va por la vía del factor multiplicador' });
        const { data: op } = await supabase.from('oportunidades')
            .select('drive_folder_id:datos_calculo->>drive_folder_id, drive_folder_id_in:datos_calculo->inputs->>drive_folder_id')
            .eq('id', exp.oportunidad_id).maybeSingle();
        const driveFolderId = op?.drive_folder_id || op?.drive_folder_id_in;
        if (!driveFolderId) return res.status(400).json({ error: 'El expediente no tiene carpeta Drive configurada' });

        const driveService = require('../services/driveService');
        const { documentoAPdf } = require('../services/pdfService');
        const pdf = await documentoAPdf({ html });
        const sub = await driveService.getOrCreateSubfolder(driveFolderId, '6. ANEXOS CAE');
        const nombre = `${exp.numero_expediente} - ${meta.fichero}${variante ? ` - ${variante === 'acepta' ? 'ACEPTO' : 'NO ACEPTO'}` : ''}.pdf`;
        try {
            for (const prevId of (await driveService.findFilesByName(sub, nombre)) || []) {
                await driveService.archiveExistingToOld(sub, prevId, nombre);
            }
        } catch (e) { console.warn('[via-fm/documento] no se pudo archivar el previo:', e.message); }
        const saved = await driveService.saveFileToFolder(sub, nombre, 'application/pdf', pdf);
        if (!saved?.link) throw new Error('No se pudo guardar el PDF en Drive');

        const previo = (exp.fm_docs || {})[req.params.genera] || {};
        const ahora = new Date().toISOString();
        // La versión marcada va en `variantes` y no toca `drive_at` (de él cuelga si
        // lo firmado vale). La de papel, al regenerarse, borra las marcadas viejas y
        // lo que eligió el cliente: el panel las vuelve a pedir justo después.
        const entrada = variante
            ? { ...previo, variantes: { ...(previo.variantes || {}), [variante]: { drive_link: saved.link, drive_id: saved.id || null, drive_at: ahora } } }
            : {
                ...previo,
                drive_link: saved.link, drive_id: saved.id || null,
                drive_at: ahora, por: req.user?.email || null,
                variantes: null, decision_cliente: null,
            };
        const { error: e2 } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: exp.id, p_field: 'fm_docs', p_value: { [req.params.genera]: entrada },
        });
        if (e2) throw e2;
        const cargado = await cargarViaFm(req.params.id);
        res.json({ ok: true, fichero: nombre, via: cargado ? respuestaViaFm(cargado) : null });
    } catch (err) {
        console.error('Error POST expedientes/:id/via-fm/documento:', err.message);
        res.status(500).json({ error: 'No se pudo generar el documento', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/resend-cee-notifications ───────────────────────
// Re-disparo manual (admin) de las notificaciones de CEE registrado.
// Útil cuando la primera ejecución no envió los WhatsApp porque el cliente
// estaba DISCONNECTED, o cuando el usuario quiere insistir al cliente.
router.post('/:id/resend-cee-notifications', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'ADMIN') {
            return res.status(403).json({ error: 'Solo ADMIN puede reenviar notificaciones' });
        }
        const phase = (req.body?.phase || '').toLowerCase();
        if (phase !== 'inicial' && phase !== 'final') {
            return res.status(400).json({ error: 'phase debe ser "inicial" o "final"' });
        }

        // Filtros opcionales enviados por el frontend
        const targets  = req.body?.targets  || ['CLIENTE', 'PARTNER', 'ADMIN'];
        const channels = req.body?.channels || ['email', 'whatsapp'];
        const preview  = req.body?.preview === true; // solo devolver los textos, sin enviar
        const overrides = (req.body?.overrides && typeof req.body.overrides === 'object') ? req.body.overrides : null;

        const { data: exp, error } = await supabase.from('expedientes').select('*').eq('id', req.params.id).single();
        if (error || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });

        const seguimientoKey = phase === 'final' ? 'cee_final' : 'cee_inicial';
        if (exp.seguimiento?.[seguimientoKey] !== 'REGISTRADO') {
            return res.status(400).json({ error: `El ${seguimientoKey} no está en estado REGISTRADO` });
        }

        const opts = { targets, channels, preview, overrides };
        const result = phase === 'final'
            ? await notifyCeeFinalRegistrado(exp, opts)
            : await notifyCeeInicialRegistrado(exp, opts);

        return res.json(result);
    } catch (err) {
        console.error('[resend-cee-notifications]', err);
        res.status(500).json({ error: 'Error reenviando notificaciones', details: err.message });
    }
});

// ─── POST /api/expedientes/:id/fichas-tecnicas/upload ────────────────────────
// Sube una ficha técnica PDF a "3. FICHAS TÉCNICAS Y CERTIFICACIONES" en Drive
// Body: { base64: string, type: 'cal'|'acs'|'cal2'…, numexpte?: string }
// El `type` es la clave del hueco que resuelve `resolveFichaSlots` (una ficha por
// modelo distinto de bomba de calor); ver fichasTecnicas.js.
router.post('/:id/fichas-tecnicas/upload', enforceAuth, async (req, res) => {
    const { base64, type, numexpte, guardarEnCatalogo, sustituirEnCatalogo } = req.body;
    if (!base64 || !type) return res.status(400).json({ error: 'Faltan campos requeridos.' });
    const { parseFtType, ftFileName, ftDocFields, findSlotForExpediente } = await loadFichasTecnicas();
    if (!parseFtType(type)) return res.status(400).json({ error: 'Tipo de ficha técnica no válido.' });
    console.log(`[FT] Subiendo ficha técnica tipo=${type} para expediente ${req.params.id} (base64 len=${base64.length})`);

    try {
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, instalacion')
            .eq('id', req.params.id)
            .single();
        if (expErr || !exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        // Mismo alcance que la vista: si el expediente no pide ESA ficha (p. ej. el
        // ACS lo resuelve el mismo equipo que la calefacción, o el RES080 no toca
        // las ventanas), subirla dejaría un enlace que ningún documento va a usar y
        // que sí confunde al siguiente.
        const slot = findSlotForExpediente(exp, type);
        if (!slot) {
            return res.status(400).json({ error: 'Este expediente no lleva esa ficha técnica.' });
        }
        console.log(`[FT] Expediente encontrado: ${exp.numero_expediente}, oportunidad_id=${exp.oportunidad_id}`);

        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();

        const driveFolderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
        console.log(`[FT] driveFolderId=${driveFolderId}`);
        if (!driveFolderId) return res.status(400).json({ error: 'La oportunidad no tiene carpeta de Drive configurada.' });

        const { findSubfolderByName, createSubfolder, saveFileToFolder } = require('../services/driveService');

        const FOLDER_NAME = '3. FICHAS TÉCNICAS Y CERTIFICACIONES';
        let ftFolderId = await findSubfolderByName(driveFolderId, FOLDER_NAME);
        if (!ftFolderId) ftFolderId = await createSubfolder(driveFolderId, FOLDER_NAME);

        const expteNum = numexpte || exp.numero_expediente || req.params.id;
        const fileName = ftFileName(expteNum, type);

        const fileBuffer = Buffer.from(base64.split(',')[1] || base64, 'base64');
        // Debug: verificar que el buffer empieza con %PDF-
        const headerBytes = fileBuffer.slice(0, 8).toString('utf8');
        console.log(`[FT] Buffer subida: ${fileBuffer.length} bytes, header="${headerBytes}" (debe empezar por %PDF-)`);
        const result = await saveFileToFolder(ftFolderId, fileName, 'application/pdf', fileBuffer);
        if (!result) return res.status(500).json({ error: 'Error al subir a Drive.' });

        const fields = ftDocFields(type);
        const docObj = { ...(exp.documentacion || {}), [fields.link]: result.link, [fields.id]: result.id };
        await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', req.params.id);
        console.log(`[FT] Guardado en Drive: ${fileName} (id=${result.id})`);

        // ── El camino de VUELTA al catálogo ───────────────────────────────────
        // La ficha aparece casi siempre así: alguien la busca para UN expediente
        // y la sube ahí. Sin esto, el hueco del modelo se queda vacío para
        // siempre y el siguiente expediente con el mismo equipo la vuelve a
        // buscar. Nunca se escribe en silencio: viene de una casilla marcada por
        // una persona, y si el modelo ya tiene ficha hace falta además
        // `sustituirEnCatalogo`. Best-effort: un fallo aquí NO puede tumbar una
        // subida que ya está hecha y guardada.
        let catalogo = null;
        if (guardarEnCatalogo && slot.modelId) {
            const kind = type === 'marco' ? 'marco' : (type === 'cristal' ? 'cristal' : 'aerotermia');
            try {
                catalogo = await require('../services/catalogoFichas')
                    .guardarFichaEnCatalogo(kind, slot.modelId, {
                        buffer: fileBuffer, sustituir: !!sustituirEnCatalogo,
                    });
            } catch (e) {
                console.warn(`[FT] guardar en catálogo (${kind}) falló: ${e.message}`);
                catalogo = { ok: false, motivo: 'error' };
            }
        }

        res.json({ link: result.link, driveId: result.id, catalogo });
    } catch (err) {
        console.error('Error POST expedientes/:id/fichas-tecnicas/upload:', err);
        res.status(500).json({ error: 'Error al subir la ficha técnica.', details: err.message });
    }
});

// ─── GET /api/expedientes/:id/fichas-tecnicas/:type ──────────────────────────
// Busca la ficha técnica directamente en Drive por nombre dentro de
// "3. FICHAS TÉCNICAS Y CERTIFICACIONES" y la sirve si existe.
// No depende de IDs guardados en documentacion — fuente de verdad: Drive.
// Si se pasa ?info=1, devuelve metadatos JSON en lugar del binario (más ligero
// para que el frontend evite descargar el PDF y lo encadene como Drive ID).
router.get('/:id/fichas-tecnicas/:type', async (req, res) => {
    const { type } = req.params; // 'cal' | 'acs' | 'cal2' | 'acs2' …
    const wantInfo = req.query.info === '1' || req.query.info === 'true';
    try {
        const { parseFtType, ftFileName } = await loadFichasTecnicas();
        if (!parseFtType(type)) return res.status(404).send('Tipo de ficha técnica no válido');
        const { data: exp } = await supabase
            .from('expedientes')
            .select('oportunidad_id, numero_expediente')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).send('Expediente no encontrado');

        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();

        const driveFolderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
        if (!driveFolderId) return res.status(404).send('Sin carpeta Drive');

        const { findSubfolderByName, findFileByName, getFileContent, getFileMetadata } = require('../services/driveService');
        const ftFolderId = await findSubfolderByName(driveFolderId, '3. FICHAS TÉCNICAS Y CERTIFICACIONES');
        if (!ftFolderId) return res.status(404).send('Subcarpeta no encontrada');

        const fileName = ftFileName(exp.numero_expediente, type);
        const fileId = await findFileByName(ftFolderId, fileName);
        if (!fileId) return res.status(404).send('Archivo no encontrado en Drive');

        if (wantInfo) {
            const meta = await getFileMetadata(fileId);
            return res.json({
                driveId: fileId,
                fileName,
                link: meta?.webViewLink || `https://drive.google.com/file/d/${fileId}/view`,
                size: meta?.size ? Number(meta.size) : null
            });
        }

        const content = await getFileContent(fileId);
        if (!content) return res.status(404).send('No se pudo leer el archivo');

        console.log(`[FT] Servido "${fileName}" (${content.length} bytes, header="${content.slice(0, 8).toString('utf8')}")`);

        res.setHeader('Content-Type', 'application/octet-stream');
        res.send(content);
    } catch (err) {
        console.error('Error GET expedientes/:id/fichas-tecnicas/:type:', err);
        res.status(500).send('Error');
    }
});

// ─── POST /api/expedientes/:id/fichas-tecnicas/auto-copy ─────────────────────
// Copia la ficha tecnica del modelo (aerotermia, marco o vidrio) a la subcarpeta
// "3. FICHAS TECNICAS Y CERTIFICACIONES" del expediente y la deja enlazada en su
// slot. La DECISION vive en services/fichaTecnicaSlot.js, no aqui: a esta ruta
// solo la llamaba el modal del certificado, y por eso un expediente cuyo modelo
// estaba elegido y tenia ficha en el catalogo llegaba al paquete del lote con el
// slot vacio (LOTE-2025-005). Ahora el paquete puede pedir la misma copia.
// Body: { type: 'cal'|'acs'|'cal2'...|'marco'|'cristal', force?: boolean }
// Responde 200 { link, driveId, copied, source } o 400 { error, model? }
router.post('/:id/fichas-tecnicas/auto-copy', enforceAuth, async (req, res) => {
    const { type, force } = req.body;
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, instalacion')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).json({ error: 'expediente_not_found' });

        const r = await asegurarFichaTecnica(exp, type, { force: !!force });
        if (r.ok) {
            return res.json({
                driveId: r.driveId, link: r.link, copied: r.copied, source: r.source,
                // Qué trae dentro la ficha del modelo cuando es un CONJUNTO (ficha
                // del fabricante + EPREL + etiqueta). Se enseña en el gestor de
                // anexos para no tener que abrir el PDF y comprobarlo.
                partes: r.partes || null,
            });
        }
        // El mensaje de cada fallo se escribe AQUI, no en el servicio: el servicio
        // lo llaman tambien el paquete del lote y los scripts, y "Elige el marco en
        // el catalogo de ventanas (pestana Envolvente)" es una instruccion para
        // quien tiene la pantalla delante.
        const mensajes = {
            slot_no_aplica: 'Este expediente no lleva esa ficha tecnica.',
            bad_type: 'type debe ser cal, acs, su variante numerada (cal2, acs2...), marco o cristal',
            no_model: type === 'marco'
                ? 'Elige el marco en el catalogo de ventanas (pestana Envolvente)'
                : (type === 'cristal'
                    ? 'Elige el vidrio en el catalogo de ventanas (pestana Envolvente)'
                    : 'Selecciona un modelo de aerotermia primero'),
        };
        const body = { error: r.error };
        if (mensajes[r.error]) body.message = mensajes[r.error];
        if (r.model) body.model = r.model;
        if (r.url) body.url = r.url;
        if (r.modeloId) body.modeloId = r.modeloId;
        return res.status(r.status || 400).json(body);
    } catch (err) {
        console.error('Error POST /:id/fichas-tecnicas/auto-copy:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── POST /api/expedientes/:id/fichas-tecnicas/consolidar ────────────────────
// Une varios anexos del gestor en UN PDF y lo deja como ficha del MODELO en el
// catálogo (y en el slot de este expediente). Es lo que cierra el círculo de la
// ficha que llega incompleta: la del fabricante + la ficha EPREL + la etiqueta
// se unen una vez, y a partir de ahí las copia sola cualquier expediente que
// elija ese equipo.
//
// staffOnly: escribe en el CATÁLOGO, que es compartido — la misma regla que dar
// de alta o editar un modelo (un TRABAJADOR es quien rellena el expediente, y si
// esto exigiera ADMIN la ficha no se guardaría nunca).
//
// Body: { grupos: [{ type, piezas: [{ driveId, excludedPages? }] }] } — UNO POR
// HUECO, con sus piezas en el ORDEN final. Un expediente puede llevar la bomba de
// calefacción y el equipo de ACS, que son dos modelos del catálogo: nunca comparten
// pack. Se admite también `{ type, piezas }` suelto.
router.post('/:id/fichas-tecnicas/consolidar', staffOnly, async (req, res) => {
    const { type, piezas, grupos } = req.body || {};
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente, documentacion, instalacion')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).json({ error: 'expediente_not_found' });

        const r = await require('../services/fichaConsolidada').consolidarFicha(exp, { type, piezas, grupos });
        if (r.ok) return res.json(r);

        // El texto de cada fallo se escribe AQUÍ: el servicio lo llaman también
        // scripts, y "vuelve a subir el PDF" es una instrucción para quien tiene
        // la pantalla delante.
        const mensajes = {
            sin_grupos: 'No se ha marcado ningún equipo.',
            grupo_repetido: 'Ese equipo aparece dos veces.',
            bad_type: 'Ese hueco de ficha técnica no existe.',
            slot_no_aplica: 'Este expediente no lleva esa ficha técnica.',
            no_model: 'Ese hueco no tiene un modelo del catálogo detrás: no hay a quién guardarle la ficha.',
            pocas_piezas: 'Ahí no hay nada que unir ni ninguna página quitada: la ficha quedaría '
                        + 'igual que la que ya tiene el catálogo.',
            pieza_repetida: 'Un mismo documento no puede ir dos veces en el conjunto.',
            pieza_ajena: 'Ese documento no es de este expediente.',
            pieza_ilegible: 'No se pudo leer uno de los documentos en Drive — vuelve a subirlo y reinténtalo.',
            union_vacia: 'El conjunto se queda sin ninguna página (revisa los recortes).',
            catalogo_error: 'No se pudo guardar la ficha en el catálogo. No se ha cambiado nada.',
            slot_error: 'La ficha ya está en el catálogo, pero no se pudo dejar en este expediente. '
                      + 'Pulsa ⟳ en la ficha para traerla y quita a mano los PDFs sueltos: si se quedan, '
                      + 'el certificado los llevaría dos veces.',
        };
        const body = { error: r.error };
        if (mensajes[r.error]) body.message = mensajes[r.error];
        for (const k of ['model', 'driveId', 'motivo', 'catalogoOk', 'link', 'type']) {
            if (r[k] !== undefined) body[k] = r[k];
        }
        return res.status(r.status || 400).json(body);
    } catch (err) {
        console.error('Error POST /:id/fichas-tecnicas/consolidar:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── POST /api/expedientes/:id/anexos-cifo/upload ────────────────────────────
// Sube un PDF arbitrario como anexo extra del CIFO a la subcarpeta
// "3. FICHAS TÉCNICAS Y CERTIFICACIONES" del expediente y lo persiste en
// documentacion.cifo_extra_annexes[].
// Body: { base64, fileName, label? }
router.post('/:id/anexos-cifo/upload', enforceAuth, async (req, res) => {
    const { base64, fileName, label } = req.body;
    if (!base64 || !fileName) return res.status(400).json({ error: 'missing_fields' });
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('id, oportunidad_id, numero_expediente')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).json({ error: 'expediente_not_found' });

        const { data: op } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id', exp.oportunidad_id)
            .single();
        const driveFolderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
        if (!driveFolderId) return res.status(400).json({ error: 'no_drive_folder' });

        const { findSubfolderByName, createSubfolder, saveFileToFolder } = require('../services/driveService');
        let ftFolderId = await findSubfolderByName(driveFolderId, '3. FICHAS TÉCNICAS Y CERTIFICACIONES');
        if (!ftFolderId) ftFolderId = await createSubfolder(driveFolderId, '3. FICHAS TÉCNICAS Y CERTIFICACIONES');

        let safeName = String(fileName).trim().replace(/[\\/<>:"|?*]/g, '_');
        let buffer = Buffer.from(base64.split(',')[1] || base64, 'base64');

        // Si el anexo es una IMAGEN (JPEG/PNG), la convertimos a una página PDF antes
        // de subir, para que se concatene y previsualice EXACTAMENTE igual que el resto
        // de anexos (que son PDF). Antes se guardaba con mimetype 'application/pdf'
        // forzado aunque el archivo fuese una imagen: el merge sí la embebía (por magic
        // bytes) pero la previsualización con pdf.js fallaba y la imagen quedaba
        // "invisible" en el modal → parecía que la imagen no se anexaba. Mismo patrón
        // que /:id/justificante y la subida de facturas.
        const sig = buffer.subarray(0, 4);
        const isJpg = sig[0] === 0xFF && sig[1] === 0xD8 && sig[2] === 0xFF;
        const isPng = sig[0] === 0x89 && sig[1] === 0x50 && sig[2] === 0x4E && sig[3] === 0x47;
        if (isJpg || isPng) {
            const { PDFDocument } = require('pdf-lib');
            const imgPdf = await PDFDocument.create();
            const img = isPng ? await imgPdf.embedPng(buffer) : await imgPdf.embedJpg(buffer);
            const { width, height } = img.scale(1);
            const page = imgPdf.addPage([width, height]);
            page.drawImage(img, { x: 0, y: 0, width, height });
            buffer = Buffer.from(await imgPdf.save());
            safeName = safeName.replace(/\.(jpe?g|png)$/i, '') + '.pdf';
        }

        const result = await saveFileToFolder(ftFolderId, safeName, 'application/pdf', buffer);
        if (!result) return res.status(500).json({ error: 'upload_failed' });

        // Escritura ATÓMICA en documentacion.cifo_extra_annexes (RPC con jsonb_set +
        // bloqueo de fila). Evita el read-modify-write del documentacion completo que
        // se pisaba con subidas/guardados concurrentes (regla #19, ver
        // scripts/cifo_annex_atomic_writes.sql).
        const annex = { driveId: result.id, link: result.link, fileName: safeName, label: label || safeName };
        const { error: rpcErr } = await supabase.rpc('cifo_annex_append', { p_id: req.params.id, p_annex: annex });
        if (rpcErr) throw rpcErr;

        res.json(annex);
    } catch (err) {
        console.error('Error POST /:id/anexos-cifo/upload:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── POST /api/expedientes/:id/anexos-cifo/inercia-fabricante ────────────────
// La CARTA del fabricante sobre la inercia (Panasonic, Aquarea K, L, M y N; Fran,
// 01/12/2026): si el CIFO FM va SIN depósito y el modelo del catálogo tiene carta
// (`aerotermia.inercia_carta`), la copia a la carpeta del expediente y la registra en
// `cifo_extra_annexes` (origen 'inercia_fabricante'). Idempotente. La llama el modal
// del CIFO al abrirse; `generar_cifo` hace lo mismo por su cuenta (cifoService).
router.post('/:id/anexos-cifo/inercia-fabricante', enforceAuth, async (req, res) => {
    try {
        const cifo = require('../services/cifoService');
        const loaded = await cifo.loadExpedientePayload(req.params.id);
        if (!loaded?.exp) return res.status(404).json({ error: 'expediente_not_found' });
        const catalogo = await cifo.cargarCatalogoInercia(loaded.exp);
        const { nuevos, warnings } = await cifo.ensureCartaInercia(loaded.exp, catalogo, { persistir: true });
        // Todas las cartas registradas (las de antes y las nuevas): si la copia local
        // de la app no las tenía, el modal las suma igual.
        const cartas = (loaded.exp.documentacion?.cifo_extra_annexes || []).filter(e => e?.origen === 'inercia_fabricante');
        res.json({ nuevos, cartas, warnings });
    } catch (err) {
        console.error('Error POST /:id/anexos-cifo/inercia-fabricante:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── GET /api/expedientes/:id/anexos-cifo/:driveId/content ───────────────────
// Sirve el contenido binario de un anexo extra del CIFO. Solo lo permite si el
// driveId aparece en documentacion.cifo_extra_annexes del expediente (para no
// exponer la Drive API como proxy genérico).
router.get('/:id/anexos-cifo/:driveId/content', async (req, res) => {
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('documentacion')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).send('Expediente no encontrado');
        const list = exp.documentacion?.cifo_extra_annexes || [];
        const allowed = list.some(a => a.driveId === req.params.driveId);
        if (!allowed) return res.status(404).send('Anexo no encontrado en el expediente');

        const { getFileContent } = require('../services/driveService');
        const content = await getFileContent(req.params.driveId);
        if (!content) return res.status(404).send('No se pudo leer el archivo');

        res.setHeader('Content-Type', 'application/pdf');
        res.send(content);
    } catch (err) {
        console.error('Error GET anexos-cifo/:driveId/content:', err);
        res.status(500).send('Error');
    }
});

// ─── PUT /api/expedientes/:id/anexos-cifo/prefs ──────────────────────────────
// Guarda el ORDEN de los anexos y las PÁGINAS EXCLUIDAS de cada uno para el
// CIFO (RES060/RES093/TER100/TER173) y el Certificado RES080.
// Body: { order: ['aerotermia_cal', 'extra_<driveId>'], excluded: { '<driveId>': [1,2,9] } }
// Escritura atómica vía RPC: no toca el resto de `documentacion` (ver
// scripts/cifo_annex_prefs.sql y utils/mergeDocumentacion.js).
router.put('/:id/anexos-cifo/prefs', enforceAuth, async (req, res) => {
    try {
        const { order, excluded } = req.body || {};

        const cleanOrder = Array.isArray(order)
            ? order.filter(id => typeof id === 'string' && id.length > 0 && id.length <= 200).slice(0, 100)
            : [];

        const cleanExcluded = {};
        for (const [driveId, pages] of Object.entries(excluded || {})) {
            if (typeof driveId !== 'string' || !driveId) continue;
            const list = [...new Set((Array.isArray(pages) ? pages : [])
                .map(p => parseInt(p, 10))
                .filter(n => Number.isFinite(n) && n >= 1 && n <= 5000))]
                .sort((a, b) => a - b);
            if (list.length > 0) cleanExcluded[driveId] = list;
        }

        const prefs = { order: cleanOrder, excluded: cleanExcluded };
        const { error: rpcErr } = await supabase.rpc('cifo_annex_prefs_set', { p_id: req.params.id, p_prefs: prefs });
        if (rpcErr) throw rpcErr;

        res.json(prefs);
    } catch (err) {
        console.error('Error PUT /:id/anexos-cifo/prefs:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── DELETE /api/expedientes/:id/anexos-cifo/:driveId ────────────────────────
// Elimina un anexo extra del CIFO (de la lista cifo_extra_annexes y de Drive).
router.delete('/:id/anexos-cifo/:driveId', enforceAuth, async (req, res) => {
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('id')
            .eq('id', req.params.id)
            .single();
        if (!exp) return res.status(404).json({ error: 'expediente_not_found' });

        const { deleteFile } = require('../services/driveService');
        await deleteFile(req.params.driveId);

        // Borrado ATÓMICO en documentacion.cifo_extra_annexes (RPC con jsonb_set +
        // bloqueo de fila). Evita el read-modify-write del documentacion completo.
        const { error: rpcErr } = await supabase.rpc('cifo_annex_remove', { p_id: req.params.id, p_drive_id: req.params.driveId });
        if (rpcErr) throw rpcErr;

        res.json({ success: true });
    } catch (err) {
        console.error('Error DELETE /:id/anexos-cifo/:driveId:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── CAPTURAS CE3X DEL CERTIFICADO RES080 ────────────────────────────────────
// Cuando la actuación de reforma incluye VENTANAS, el certificado lleva las
// capturas de pantalla del CE3X con el detalle de los huecos ANTES y DESPUÉS.
// Cada fase admite VARIAS (una vivienda cambia más de un tipo de hueco). Se
// pegan con Ctrl+V sobre el propio visor del certificado.
//
// La IMAGEN va a Drive ("6. ANEXOS CAE"); en `documentacion.ce3x_capturas.<slot>`
// queda solo la LISTA de punteros (regla #21). La escritura es atómica vía RPC
// `res080_ce3x_add/remove` y la clave está protegida en mergeDocumentacion,
// porque el autoguardado del expediente reenvía `documentacion` entera con una
// copia vieja (ver scripts/res080_ce3x_capturas.sql).
const CE3X_SLOTS = { antes: 'ANTES', despues: 'DESPUES' };
const CE3X_SUBCARPETA = '6. ANEXOS CAE';

// Lista de capturas de una fase, tolerante a la forma vieja (objeto suelto).
const ce3xLista = (documentacion, slot) => {
    const val = documentacion?.ce3x_capturas?.[slot];
    if (Array.isArray(val)) return val;
    return val && typeof val === 'object' ? [val] : [];
};

// Extensión a partir del mimetype declarado, acotada a formatos de imagen.
const ce3xExt = (mimeType) => ({
    'image/png': 'png',
    'image/jpeg': 'jpg',
    'image/jpg': 'jpg',
    'image/webp': 'webp',
}[String(mimeType || '').toLowerCase()] || null);

// Expediente + carpeta Drive de su oportunidad. Devuelve null si falta algo.
async function loadCe3xContext(expId) {
    const { data: exp } = await supabase
        .from('expedientes')
        .select('id, oportunidad_id, numero_expediente, documentacion')
        .eq('id', expId)
        .maybeSingle();
    if (!exp) return { error: 'expediente_not_found', status: 404 };
    const { data: op } = await supabase
        .from('oportunidades')
        .select('datos_calculo')
        .eq('id', exp.oportunidad_id)
        .maybeSingle();
    const folderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id;
    return { exp, folderId };
}

// ─── POST /api/expedientes/:id/res080/ce3x/:slot ─────────────────────────────
// Body: { base64, mimeType }. AÑADE una captura a la fase (no sustituye: para
// quitar una concreta está el DELETE con su driveId).
router.post('/:id/res080/ce3x/:slot', enforceAuth, async (req, res) => {
    const slot = String(req.params.slot || '').toLowerCase();
    if (!CE3X_SLOTS[slot]) return res.status(400).json({ error: 'slot_invalido' });
    const { base64, mimeType } = req.body || {};
    const ext = ce3xExt(mimeType);
    if (!base64 || !ext) return res.status(400).json({ error: 'imagen_invalida' });

    try {
        const { exp, folderId, error, status } = await loadCe3xContext(req.params.id);
        if (error) return res.status(status).json({ error });
        if (!folderId) return res.status(400).json({ error: 'no_drive_folder' });

        const buffer = Buffer.from(String(base64).split(',').pop(), 'base64');
        if (!buffer.length) return res.status(400).json({ error: 'imagen_vacia' });
        // 12 MB: una captura de pantalla no llega ni de lejos; por encima de eso
        // es un fichero que no toca guardar aquí.
        if (buffer.length > 12 * 1024 * 1024) return res.status(413).json({ error: 'imagen_demasiado_grande' });

        const { getOrCreateSubfolder, saveFileToFolder } = require('../services/driveService');
        const destino = await getOrCreateSubfolder(folderId, CE3X_SUBCARPETA);
        if (!destino) return res.status(502).json({ error: 'no_subcarpeta' });

        // Sufijo por el MAYOR índice usado, no por el número de capturas: si se
        // borró la _2 y se sube otra, reutilizar el 2 dejaría dos ficheros con el
        // mismo nombre en Drive (que lo permite) y no se sabría cuál es cuál.
        const lista = ce3xLista(exp.documentacion, slot);
        const idx = lista.reduce((max, c) => Math.max(max, parseInt(c?.idx, 10) || 0), 0) + 1;
        const fileName = `CE3X_VENTANAS_${CE3X_SLOTS[slot]}_${idx}.${ext}`;
        const result = await saveFileToFolder(destino, fileName, mimeType, buffer, { throwOnError: true });
        if (!result) return res.status(502).json({ error: 'upload_failed' });

        const captura = {
            driveId: result.id,
            link: result.link,
            fileName,
            mimeType,
            idx,
            at: new Date().toISOString(),
        };
        const { error: rpcErr } = await supabase.rpc('res080_ce3x_add', {
            p_id: exp.id, p_slot: slot, p_captura: captura,
        });
        if (rpcErr) throw rpcErr;

        res.json(captura);
    } catch (err) {
        console.error('Error POST /:id/res080/ce3x/:slot:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── DELETE /api/expedientes/:id/res080/ce3x/:slot/:driveId ──────────────────
router.delete('/:id/res080/ce3x/:slot/:driveId', enforceAuth, async (req, res) => {
    const slot = String(req.params.slot || '').toLowerCase();
    if (!CE3X_SLOTS[slot]) return res.status(400).json({ error: 'slot_invalido' });
    try {
        const { exp, error, status } = await loadCe3xContext(req.params.id);
        if (error) return res.status(status).json({ error });

        // Solo se borra de Drive lo que está registrado en ESTE expediente: la
        // ruta no puede servir de borrado genérico de la Drive API.
        const captura = ce3xLista(exp.documentacion, slot).find(c => c.driveId === req.params.driveId);
        if (!captura) return res.status(404).json({ error: 'captura_no_encontrada' });

        const { deleteFile } = require('../services/driveService');
        try { await deleteFile(captura.driveId); }
        catch (e) { console.warn(`[ce3x] no se pudo borrar ${captura.driveId}: ${e.message}`); }

        const { error: rpcErr } = await supabase.rpc('res080_ce3x_remove', {
            p_id: exp.id, p_slot: slot, p_drive_id: captura.driveId,
        });
        if (rpcErr) throw rpcErr;

        res.json({ success: true });
    } catch (err) {
        console.error('Error DELETE /:id/res080/ce3x/:slot/:driveId:', err);
        res.status(500).json({ error: 'internal', message: err.message });
    }
});

// ─── GET /api/expedientes/:id/res080/ce3x/:slot/:driveId/content ─────────────
// Sirve la imagen para el visor del modal. Solo el driveId registrado en el
// propio expediente (no es un proxy genérico de la Drive API).
router.get('/:id/res080/ce3x/:slot/:driveId/content', enforceAuth, async (req, res) => {
    const slot = String(req.params.slot || '').toLowerCase();
    if (!CE3X_SLOTS[slot]) return res.status(400).send('slot inválido');
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select('documentacion')
            .eq('id', req.params.id)
            .maybeSingle();
        const captura = ce3xLista(exp?.documentacion, slot).find(c => c.driveId === req.params.driveId);
        if (!captura) return res.status(404).send('No hay captura');

        const { getFileContent } = require('../services/driveService');
        const content = await getFileContent(captura.driveId);
        if (!content) return res.status(404).send('No se pudo leer la captura');

        res.setHeader('Content-Type', captura.mimeType || 'image/png');
        res.setHeader('Cache-Control', 'private, max-age=60');
        res.send(content);
    } catch (err) {
        console.error('Error GET /:id/res080/ce3x/:slot/:driveId/content:', err);
        res.status(500).send('Error');
    }
});

// Hace público un archivo de Drive (anyone with link → reader)
// Usado para fichas técnicas del modelo de aerotermia que se referencian por enlace
router.post('/drive/make-public', enforceAuth, async (req, res) => {
    const { fileId } = req.body;
    if (!fileId) return res.status(400).json({ error: 'fileId requerido' });
    try {
        const { setFolderPublic } = require('../services/driveService');
        await setFolderPublic(fileId);
        res.json({ ok: true });
    } catch (err) {
        // Si ya es público o no tenemos acceso, no es un error crítico
        console.warn('[drive/make-public] No se pudo hacer público el archivo:', err.message);
        res.json({ ok: false, warning: err.message });
    }
});

// ─── GET /api/expedientes/:id/notify-client ──────────────────────────────────
// Endpoint PÚBLICO (sin auth). El admin lo recibe como enlace one-tap en su WA/email
// cuando el certificador registra el CEE. Al pulsarlo envía las notificaciones
// al cliente (WA + email) y marca el expediente como notificado.
// Query params: token (string), phase (inicial | final)
router.get('/:id/notify-client', async (req, res) => {
    const { token, phase } = req.query;

    const appExpLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;
    const sendHtmlPage = (ok, message) => {
        const color = ok ? '#10b981' : '#ef4444';
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>BROKERGY</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0a0e1a; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { background: #111827; border: 1px solid #334155; border-radius: 20px; padding: 40px 30px; max-width: 420px; width: 100%; text-align: center; }
    .icon { font-size: 48px; margin-bottom: 16px; }
    h2 { color: ${color}; margin-bottom: 12px; font-size: 22px; }
    p { color: #94a3b8; line-height: 1.5; margin-bottom: 8px; }
    a.btn { display: inline-block; border: 1px solid #334155; color: #cbd5e1; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 10px; margin-top: 16px; }
    .hint { font-size: 12px; color: #475569; margin-top: 10px; }
    .brand { color: #475569; font-size: 11px; margin-top: 30px; letter-spacing: 0.05em; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${ok ? '📱' : '⚠️'}</div>
    <h2>${ok ? 'Cliente Notificado' : 'Error'}</h2>
    <p>${message}</p>
    ${ok ? `<a class="btn" href="${appExpLink}">📋 Volver al expediente</a>
    <p class="hint">O simplemente cierra esta pestaña cuando quieras.</p>` : ''}
    <div class="brand">BROKERGY · Ingeniería Energética</div>
  </div>
</body>
</html>`);
    };

    if (!token || !phase) return sendHtmlPage(false, 'Parámetros inválidos.');
    if (phase !== 'inicial' && phase !== 'final') return sendHtmlPage(false, 'Phase inválida. Usa "inicial" o "final".');

    try {
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*')
            .eq('id', req.params.id)
            .single();
        if (expErr || !exp) return sendHtmlPage(false, 'Expediente no encontrado.');

        const seguimiento = exp.seguimiento || {};
        const tokenField = phase === 'final' ? 'notify_client_token_final' : 'notify_client_token_inicial';
        const expField   = phase === 'final' ? 'notify_client_token_final_exp' : 'notify_client_token_inicial_exp';
        const notifiedField = phase === 'final' ? 'cee_fin_client_notified_at' : 'cee_ini_client_notified_at';

        if (!seguimiento[tokenField]) {
            return sendHtmlPage(false, 'Este enlace ya fue utilizado o no existe.');
        }
        if (seguimiento[tokenField] !== token) {
            return sendHtmlPage(false, 'Token inválido. Es posible que se haya generado un enlace más reciente.');
        }
        const expTimestamp = seguimiento[expField];
        if (expTimestamp && Date.now() > expTimestamp) {
            return sendHtmlPage(false, 'El enlace ha caducado (validez 7 días). Genera uno nuevo desde el panel.');
        }

        // Invalidar token de inmediato (uso único) y marcar como notificado
        const newSeguimiento = {
            ...seguimiento,
            [tokenField]: null,
            [expField]: null,
            [notifiedField]: new Date().toISOString()
        };
        await supabase.from('expedientes')
            .update({ seguimiento: newSeguimiento, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);

        // Enviar notificaciones al cliente (y partners/admin como de costumbre)
        const result = phase === 'final'
            ? await notifyCeeFinalRegistrado(exp)
            : await notifyCeeInicialRegistrado(exp);

        if (!result.ok && result.reason === 'cliente-not-found') {
            return sendHtmlPage(false, 'No se encontró al cliente en la base de datos. Verifícalo en el panel.');
        }

        return sendHtmlPage(true, `El cliente ha sido notificado correctamente por WhatsApp y email sobre el registro del CEE ${phase === 'final' ? 'Final' : 'Inicial'}.`);
    } catch (err) {
        console.error('[notify-client]', err.message);
        return sendHtmlPage(false, 'Error interno del servidor. Inténtalo desde el panel de administración.');
    }
});

// ─── GET /api/expedientes/:id/approve-cee-from-email ──────────────────────────
// Endpoint PÚBLICO (token de un solo uso). El admin lo recibe como botón
// "Dar Visto Bueno" en el email de SOLICITUD DE REVISIÓN. Al pulsarlo:
//   1. Marca el CEE como REVISADO (seguimiento) + estado "REVISADO Y LISTO (...)".
//   2. Avisa al certificador por EMAIL y WhatsApp con el texto de visto bueno
//      (idéntico al que envía la app por defecto).
// Query params: token (string), phase (inicial | final)
router.get('/:id/approve-cee-from-email', async (req, res) => {
    const { token, phase } = req.query;

    const appExpLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;
    const sendHtmlPage = (ok, title, message) => {
        const color = ok ? '#10b981' : '#ef4444';
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.send(`<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>BROKERGY</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { background: #0a0e1a; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #fff; display: flex; align-items: center; justify-content: center; min-height: 100vh; padding: 20px; }
    .card { background: #111827; border: 1px solid #334155; border-radius: 20px; padding: 40px 30px; max-width: 440px; width: 100%; text-align: center; }
    .icon { font-size: 48px; margin-bottom: 16px; }
    h2 { color: ${color}; margin-bottom: 12px; font-size: 22px; }
    p { color: #94a3b8; line-height: 1.5; margin-bottom: 8px; }
    a.btn { display: inline-block; border: 1px solid #334155; color: #cbd5e1; text-decoration: none; font-weight: 700; font-size: 14px; padding: 12px 22px; border-radius: 10px; margin-top: 16px; }
    .hint { font-size: 12px; color: #475569; margin-top: 10px; }
    .brand { color: #475569; font-size: 11px; margin-top: 30px; letter-spacing: 0.05em; }
  </style>
</head>
<body>
  <div class="card">
    <div class="icon">${ok ? '✅' : '⚠️'}</div>
    <h2>${title}</h2>
    <p>${message}</p>
    ${ok ? `<a class="btn" href="${appExpLink}">📋 Volver al expediente</a>
    <p class="hint">O simplemente cierra esta pestaña cuando quieras.</p>` : ''}
    <div class="brand">BROKERGY · Ingeniería Energética</div>
  </div>
</body>
</html>`);
    };

    if (!token || !phase) return sendHtmlPage(false, 'Error', 'Parámetros inválidos.');
    if (phase !== 'inicial' && phase !== 'final') return sendHtmlPage(false, 'Error', 'Phase inválida. Usa "inicial" o "final".');

    try {
        const { data: exp, error: expErr } = await supabase
            .from('expedientes').select('*').eq('id', req.params.id).single();
        if (expErr || !exp) return sendHtmlPage(false, 'Error', 'Expediente no encontrado.');

        const seguimiento = exp.seguimiento || {};
        const segKey = phase === 'final' ? 'cee_final' : 'cee_inicial';
        const phaseLabel = phase === 'final' ? 'CEE Final' : 'CEE Inicial';

        // Verificación de la firma HMAC (stateless; no depende de la BD → inmune al
        // pisado por el autoguardado del módulo).
        if (!approveCeeSignatureValid(req.params.id, phase, token)) {
            return sendHtmlPage(false, 'Enlace no válido', 'El enlace no es válido o ha cambiado. Da el visto bueno desde el portal.');
        }

        // Idempotencia: si ya está revisado/registrado, no repetir el envío.
        if (['REVISADO', 'REGISTRADO'].includes(seguimiento[segKey])) {
            return sendHtmlPage(true, 'Ya aprobado', `El ${phaseLabel} del expediente ${exp.numero_expediente || ''} ya tenía el visto bueno. No se ha realizado ninguna acción nueva.`);
        }

        const newEstado = phase === 'final' ? 'REVISADO Y LISTO (FINAL)' : 'REVISADO Y LISTO (INICIAL)';

        // Datos del certificador y del cliente (para el mensaje de visto bueno)
        const cee = exp.cee || {};
        let certEmail = null, certName = 'Técnico', certPhone = null;
        if (cee.certificador_id) {
            const { data: cert } = await supabase.from('prescriptores').select('*').eq('id_empresa', cee.certificador_id).maybeSingle();
            if (cert) {
                certEmail = cert.email || null;
                certName = cert.razon_social || cert.acronimo || 'Técnico';
                certPhone = cert.telefono || cert.movil || cert.tlf || cert.tlf_contacto || cert.landing_telefono_contacto || null;
            }
        }
        let clienteNombre = '';
        if (exp.cliente_id) {
            const { data: cli } = await supabase.from('clientes').select('nombre_razon_social, apellidos').eq('id_cliente', exp.cliente_id).maybeSingle();
            if (cli) clienteNombre = `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim();
        }

        // Estado + seguimiento + historial
        cee.estado = newEstado;
        const globalEstado = avanzarEstado(exp.estado, newEstado);
        applyStatus(seguimiento, segKey, 'REVISADO');

        const docObj = exp.documentacion || {};
        const historial = docObj.historial || [];
        historial.push({
            id: Date.now().toString() + '_revok_mail',
            tipo: 'aprobacion_tecnica',
            texto: `BROKERGY ha dado el VISTO BUENO al ${phaseLabel} desde el botón del email de solicitud de revisión. Se autoriza su registro en Industria.`,
            fecha: new Date().toISOString(),
            usuario: 'ADMINISTRADOR'
        });
        historial.push({ id: Date.now().toString() + '_status_revok_mail', estado: globalEstado, fecha: new Date().toISOString(), usuario: 'ADMINISTRADOR' });

        await supabase.from('expedientes')
            .update({ cee, estado: globalEstado, seguimiento, documentacion: { ...docObj, historial }, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);

        if (globalEstado !== exp.estado) {
            syncExpedienteFolderAsync({ ...exp, estado: globalEstado, cee }, { motivo: 'approve-cee (email)' });
        }

        // El `_REVISAR` de la casa, a su nombre definitivo (igual que `approve-cee`).
        try {
            await require('../services/cee/canonicoAlVistoBueno')
                .aCanonico({ negocio: 'cae', clave: req.params.id, fase: phase === 'final' ? 'final' : 'inicial' });
        } catch (e) { console.warn('[approve-cee email] canónico:', e.message); }

        // Mensaje de visto bueno IDÉNTICO al que la app envía por defecto (buildCertApproveMessage)
        const ceeUploadService = require('../services/ceeUploadService');
        const portalLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${req.params.id}`;
        const APP_BASE = process.env.FRONTEND_URL || 'https://app.brokergy.es';
        const firstName = (certName || '').trim().split(/\s+/)[0] || '';
        const tecnico = firstName ? firstName.charAt(0).toUpperCase() + firstName.slice(1).toLowerCase() : 'técnico';
        const cliProper = clienteNombre
            ? ' (' + clienteNombre.toLowerCase().split(/\s+/).filter(Boolean).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ') + ')'
            : '';

        // Enlaces de descarga (carpeta CEE pública) + subida (popup del CEE registrado)
        let presentFolderLink = null;
        let ceeUploadLink = null;
        try {
            const driveFolderId = await ceeUploadService.resolveDriveFolderId(exp);
            if (driveFolderId) {
                const section = await ceeUploadService.ensureCeeSectionFolder(driveFolderId, phase);
                presentFolderLink = section.link;
            }
            const upTok = ceeUploadService.ceeUploadSignature(req.params.id, phase);
            ceeUploadLink = `${APP_BASE}/subir-cee/${req.params.id}?token=${upTok}&phase=${phase}`;
        } catch (linkErr) {
            console.warn('[approve-from-email] enlaces CEE:', linkErr.message);
        }
        const ceeLinksBlock = `${presentFolderLink ? `\n\n📥 Descarga los archivos del ${phaseLabel} para presentarlos:\n${presentFolderLink}` : ''}${ceeUploadLink ? `\n\n📤 Una vez presentado, sube aquí el ${phaseLabel} registrado (etiqueta + justificante):\n${ceeUploadLink}` : ''}`;
        const expedienteLink = `\n\n🔗 Abre el expediente directamente en la app:\n${portalLink}`;
        const vistoBuenoMsg = `¡Hola ${tecnico}!\n\nHemos revisado el ${phaseLabel} del expediente ${exp.numero_expediente}${cliProper} y tiene nuestro visto bueno. Ya puedes proceder a registrarlo en Industria.${expedienteLink}${ceeLinksBlock}\n\n¡Gracias!`;

        // EMAIL + WhatsApp al certificador (automático, ambos canales)
        let emailSent = false, waSent = false;
        if (certEmail) {
            try {
                await emailService.sendCertificadorApproveNotification(
                    certEmail, certName, exp.numero_expediente, phaseLabel, portalLink,
                    (cee.cee_folder_link || null), null, vistoBuenoMsg,
                    { presentFolderLink, ceeUploadLink }
                );
                emailSent = true;
            } catch (e) { console.error('[approve-from-email] email:', e.message); }
        }
        if (certPhone) {
            try {
                await whatsappService.sendText(certPhone, `${vistoBuenoMsg}\n\n*BROKERGY · Ingeniería Energética*`);
                waSent = true;
            } catch (e) { console.error('[approve-from-email] WhatsApp:', e.message); }
        }

        const canales = [emailSent ? '✉️ email' : null, waSent ? '💬 WhatsApp' : null].filter(Boolean).join(' + ')
            || 'ningún canal (revisa el email/teléfono del certificador en su ficha)';
        return sendHtmlPage(true, 'Visto bueno enviado', `Has dado el visto bueno al ${phaseLabel} del expediente ${exp.numero_expediente}. El certificador ya tiene luz verde para registrar y ha sido avisado por ${canales}.`);
    } catch (err) {
        console.error('[approve-cee-from-email]', err.message);
        return sendHtmlPage(false, 'Error', 'Error interno del servidor. Da el visto bueno desde el portal.');
    }
});

// PATCH /api/expedientes/:id/prioridad
router.patch('/:id/prioridad', enforceAuth, async (req, res) => {
    try {
        const { prioridad } = req.body;
        const valid = ['NORMAL', 'ALTA', 'URGENTE'];
        if (!valid.includes(prioridad)) return res.status(400).json({ error: 'Prioridad inválida' });
        const { error } = await supabase.from('expedientes')
            .update({ prioridad, updated_at: new Date().toISOString() })
            .eq('id', req.params.id);
        if (error) return res.status(500).json({ error: error.message });
        res.json({ ok: true, prioridad });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// ─── CHATS DE WHATSAPP VINCULADOS A ESTE EXPEDIENTE ──────────────────────────
//
// El bot resuelve por teléfono, y eso basta para el 85 % de los casos. Falla
// con quien tiene varias obras a la vez — un instalador puede tener 38 vivas en
// el mismo chat—, y ahí hace falta poder decirle a mano de cuál se trata.
//
// La fuente de verdad es `botVinculos`; aquí solo se expone para la ficha.
// staffOnly: es información de contacto, no lleva importes.
// ─────────────────────────────────────────────────────────────────────────────

/** Oportunidad de un expediente (la tabla de vínculos cuelga de ella, porque el
 *  expediente puede no existir todavía cuando la propuesta está sin aceptar). */
async function oportunidadDeExpediente(expedienteId) {
    const { data, error } = await supabase.from('expedientes')
        .select('oportunidad_id').eq('id', expedienteId).maybeSingle();
    if (error || !data) return null;
    return data.oportunidad_id || null;
}

/**
 * Teléfonos que ya constan en el expediente, para poder ELEGIR en vez de
 * teclear. Teclear un móvil a mano es la forma más fácil de vincular el chat
 * equivocado, y ya tenemos los buenos en la ficha del cliente y del instalador.
 */
async function contactosConocidos(exp) {
    const [cliente, instalador] = await Promise.all([
        resolveSolicitudContacto(exp, 'CLIENTE'),
        resolveSolicitudContacto(exp, 'INSTALADOR'),
    ]);
    const out = [];
    const push = (nombre, tlf, papel) => {
        const t = String(tlf || '').replace(/\D/g, '');
        if (t.length < 9) return;
        if (out.some(c => c.telefono.slice(-9) === t.slice(-9))) return;   // ya está
        out.push({ nombre: nombre || papel, telefono: t, papel });
    };
    push(cliente?.nombre, cliente?.tlf, 'Cliente');
    push(instalador?.nombre, instalador?.tlf, 'Instalador');
    // Las personas de contacto del instalador: en muchas empresas quien escribe
    // por WhatsApp no es el número de la ficha, sino el del jefe de obra.
    for (const c of instalador?.contactos || []) push(c.nombre, c.tlf, 'Contacto del instalador');
    return out;
}

// GET /api/expedientes/:id/whatsapp-chats
router.get('/:id/whatsapp-chats', staffOnly, async (req, res) => {
    try {
        const { data: exp } = await supabase.from('expedientes')
            .select('id, oportunidad_id, cliente_id').eq('id', req.params.id).maybeSingle();
        if (!exp?.oportunidad_id) return res.status(404).json({ error: 'Expediente no encontrado' });
        const [chats, contactos] = await Promise.all([
            botVinculos.chatsDe(exp.oportunidad_id),
            contactosConocidos(exp),
        ]);
        res.json({ oportunidad_id: exp.oportunidad_id, chats, contactos });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// POST /api/expedientes/:id/whatsapp-chats  { telefono, nota? }
// Fija a mano el chat de esta obra. Gana a cualquier pista automática.
router.post('/:id/whatsapp-chats', staffOnly, async (req, res) => {
    try {
        const { telefono, nota } = req.body || {};
        if (!telefono) return res.status(400).json({ error: 'Falta el teléfono' });
        const oppId = await oportunidadDeExpediente(req.params.id);
        if (!oppId) return res.status(404).json({ error: 'Expediente no encontrado' });
        const out = await botVinculos.fijar(telefono, oppId, nota || null);
        res.json({ ok: true, ...out, chats: await botVinculos.chatsDe(oppId) });
    } catch (e) {
        res.status(e.datoInvalido ? 400 : 500).json({ error: e.message });
    }
});

// POST /api/expedientes/:id/whatsapp-chats/:telefono/etiqueta  { quitar? }
//
// Pone (o quita) la etiqueta del bot en el chat de WhatsApp de ese número, sin
// salir de la app. Es la mitad que faltaba: hasta ahora había que asignar el
// chat aquí y luego ir al WhatsApp del móvil a etiquetarlo, y el segundo paso
// se olvida — el síntoma es "lo tengo asignado y no contesta".
//
// adminOnly: encender el bot en un chat es decidir que a ese cliente le va a
// responder una máquina en nombre de BROKERGY.
router.post('/:id/whatsapp-chats/:telefono/etiqueta', adminOnly, async (req, res) => {
    try {
        const bot = require('../services/botWhatsapp');
        const quitar = req.body?.quitar === true;
        const chatId = await bot.chatIdDeTelefono(req.params.telefono);
        const out = await bot.cambiarEtiquetaDelChat(chatId, { quitar });
        res.json({ ok: true, chat_id: chatId, ...out });
    } catch (e) {
        // Casi todos los fallos aquí son de dato o de estado (no hay chat, no
        // es Business, WhatsApp desconectado), no averías del servidor: el
        // mensaje ya viene escrito para que lo lea una persona.
        res.status(400).json({ error: e.message });
    }
});

// GET /api/expedientes/:id/whatsapp-chats/:telefono/etiqueta → ¿está etiquetado?
router.get('/:id/whatsapp-chats/:telefono/etiqueta', staffOnly, async (req, res) => {
    try {
        const bot = require('../services/botWhatsapp');
        const chatId = await bot.chatIdDeTelefono(req.params.telefono);
        res.json({ chat_id: chatId, etiquetado: await bot.estaEtiquetado(chatId) });
    } catch (e) {
        res.status(400).json({ error: e.message });
    }
});

// DELETE /api/expedientes/:id/whatsapp-chats/:telefono
router.delete('/:id/whatsapp-chats/:telefono', staffOnly, async (req, res) => {
    try {
        const oppId = await oportunidadDeExpediente(req.params.id);
        if (!oppId) return res.status(404).json({ error: 'Expediente no encontrado' });
        await botVinculos.soltar(req.params.telefono, oppId);
        res.json({ ok: true, chats: await botVinculos.chatsDe(oppId) });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// ─── CARTA DE PAGO del Bono CAE (cartaPagoService) — SOLO ADMIN: lleva importes ──
// GET  /api/expedientes/:id/carta-pago      → su estado (número, cuándo, si se envió)
// POST /api/expedientes/:id/carta-pago      → generarla, o rehacerla con el MISMO número
// GET  /api/expedientes/:id/carta-pago.pdf  → el PDF
router.get('/:id/carta-pago', adminOnly, async (req, res) => {
    try {
        const { data, error } = await supabase.from('expedientes')
            .select('carta:documentacion->cobro->carta_pago, transferencia:documentacion->cobro->transferencia')
            .eq('id', req.params.id).maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Expediente no encontrado' });
        res.json({
            carta: data.carta || null,
            transferencia_at: data.transferencia?.at || null,
        });
    } catch (e) {
        console.error('[GET carta-pago]', e.message);
        res.status(503).json({ error: 'No se pudo leer la carta de pago' });
    }
});

router.post('/:id/carta-pago', adminOnly, async (req, res) => {
    try {
        const usuario = req.user?.perfilCompleto?.nombre || req.user?.email || 'ADMIN';
        const g = await require('../services/cartaPagoService').generar(req.params.id, { usuario });
        res.json({ numero: g.numero, nombre: g.nombre, link: g.link });
    } catch (e) {
        console.error('[POST carta-pago]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'No se pudo generar la carta de pago', fallos: e.fallos || null });
    }
});

router.get('/:id/carta-pago.pdf', adminOnly, async (req, res) => {
    try {
        const exp = await require('../services/cobroService').cargarExpediente(req.params.id);
        if (!exp) return res.status(404).json({ error: 'Expediente no encontrado' });
        if (!exp.documentacion?.cobro?.carta_pago?.numero) return res.status(404).json({ error: 'Este expediente aún no tiene carta de pago' });
        const usuario = req.user?.perfilCompleto?.nombre || req.user?.email || 'ADMIN';
        const pdf = await require('../services/cartaPagoService').pdfDe(exp, { usuario });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `inline; filename="${pdf.nombre}"`);
        res.send(pdf.buffer);
    } catch (e) {
        console.error('[GET carta-pago.pdf]', e.message);
        res.status(e.status || 500).json({ error: e.message || 'No se pudo abrir la carta de pago' });
    }
});

module.exports = router;
// Expuesto para pruebas y para quien necesite el barrido sin pasar por HTTP
// (p. ej. el MCP al responder "qué falta en el expediente NNN").
module.exports.buildChecklistData = buildChecklistData;
// Para scripts/test_tecnicos_rite.js: la memoria con el técnico elegido.
module.exports._rite = { loadRiteContext, buildRitePayloads, generarRiteFiles };
