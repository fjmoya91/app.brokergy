const express = require('express');
const { estadoDesdeExpediente } = require('../utils/estadoOportunidad');
const { entregaPropuesta } = require('../utils/entregaPropuesta');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const driveService = require('../services/driveService');
const { syncOportunidadFolder, syncExpedienteFolder } = require('../services/expedienteFolderSync');
const reformaUploadService = require('../services/reformaUploadService');
const pdfService = require('../services/pdfService');
const { requireAuth, enforceAuth, adminOnly, staffOnly, isStaff } = require('../middleware/auth');
const { stripDatosCalculoMargin } = require('../utils/financialScrub');
const { normalizeData } = require('../utils/normalization');
const expedienteService = require('../services/expedienteService');
const whatsappService = require('../services/whatsappService');
const emailService = require('../services/emailService');
const { PARTNER_CONTACT_FIELDS, partnerNotifyTarget, conComercialDeObra, personasDelPartner } = require('../services/notifyContacts');
const { capitalizar } = require('../services/recordatorios');
const { createLead } = require('../services/leadService');
// Fichas del sector TERCIARIO: no se deducen de los inputs de la calculadora
// (residencial), las declara una persona. Fuente única en utils/fichas.js.
const { FICHAS, detectPrograma } = require('../utils/fichas');
const { sellarPrecioCae } = require('../utils/precioCae');
const { viaFmAlGuardar, conservarRutaFm, conservarFmEnPropuesta, viaFmDe, limpiarRespuestasFm, veredictoFm } = require('../utils/viaFmAlGuardar');
const { sellarGuiaTransmitancias } = require('../utils/guiaTransmitancias');
const { conservarCiega, sinCiegaParaPartner: _sinCiegaParaPartner, cargarLogicaCiega } = require('../utils/estimacionCiega');
const { capaComisionista } = require('../utils/comisionista');
// Toda respuesta con la fila de una oportunidad pasa por aquí: además del CEE a
// ciegas, al partner se le quita el COMISIONISTA (quién de su empresa nos trajo
// la obra y lo pactado con él: es del equipo interno). El importe, al resto que
// no es ADMIN, lo quita `capaComisionista` en el listado y en GET /:id.
const sinCiegaParaPartner = (op, staff) => {
    const fila = _sinCiegaParaPartner(op, staff);
    if (staff || !fila || typeof fila !== 'object') return fila;
    const { comisionista_id, comisionista_importe, ...resto } = fila;
    return resto;
};
const clasificarFotos = require('../services/clasificarFotosService');
const whatsappMedia = require('../services/whatsappMedia');
const multer = require('multer');
// Las fotos del "buzón" viajan YA REDUCIDAS desde el navegador (para clasificar
// no hace falta resolución: lo que se mira es qué aparato sale). El tope es
// generoso por si alguna llega sin reducir.
const uploadFotosClasificar = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024, files: 30 },
}).array('files', 30);
const TERCIARIAS = FICHAS.filter(f => f.startsWith('TER'));
const { getProvinceInfo, normalizeProvinceCode } = require('../data/allowedProvinces');

// ─── Ocultar el MARGEN a los partners ─────────────────────────────────────────
// Un partner (instalador/distribuidor) solo puede ver lo que gana SU CLIENTE
// (bono CAE) y el PRESUPUESTO de la obra. NUNCA el precio CAE de venta al Sujeto
// Obligado, la comisión de prescriptor ni el BENEFICIO BROKERGY. No basta con
// ocultarlo en la UI: hay que sacarlo del payload (si no, se ve por DevTools).
//
// Se conserva el precio CAE del CLIENTE (caePriceClient / cae_client_rate) porque
// el bono del cliente se recalcula a partir de él, pero NUNCA se muestra en pantalla.
const PARTNER_MARGIN_DATOS     = ['caePriceSO', 'caePricePrescriptor', 'prescriptorMode', 'caePriceBrokergy'];
const PARTNER_MARGIN_INPUTS    = ['cae_so_rate', 'cae_prescriptor_rate', 'cae_prescriptor_mode'];
const PARTNER_MARGIN_FINANCIALS = ['profitBrokergy', 'caePriceBrokergy', 'totalPrescriptor', 'prescriptorMode'];

// `inputs` replica el estado de la calculadora en camelCase (caePriceSO, …) y, en
// algunos registros, también hay variantes snake_case. Quitamos AMBAS de `inputs`.
const PARTNER_MARGIN_INPUTS_ALL = [...PARTNER_MARGIN_DATOS, ...PARTNER_MARGIN_INPUTS];

// Capado PROFUNDO (recursivo) del margen: cubre también el snapshot anidado
// que algunos registros guardan en datos_calculo.inputs.{inputs,result}.
// Conserva caePriceClient (bono del cliente) y el presupuesto.
function stripPartnerMargin(op) {
    if (!op || typeof op !== 'object' || !op.datos_calculo || typeof op.datos_calculo !== 'object') return op;
    return { ...op, datos_calculo: stripDatosCalculoMargin(op.datos_calculo) };
}

// Devuelve true si el usuario NO es ADMIN (incluye sin sesión → tratamos como externo).
const isNonAdmin = (req) => !(req.user && req.user.rol_nombre === 'ADMIN');

// ─── Lo SUYO de un partner ────────────────────────────────────────────────────
// El equipo interno (ADMIN / TRABAJADOR) ve y toca TODAS las oportunidades. Un
// partner, solo las suyas: las que creó él y las de su empresa — el MISMO criterio
// que el listado (GET /). Antes el listado filtraba y todo lo que lleva `:id` no:
// conociendo un nº de oportunidad (son correlativos) un partner podía leer la de
// otro, cambiarle el cliente o tocar sus anexos. Y uno que no es suyo responde
// 404, no 403: no se le confirma que ese número exista.
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SIN_ID = '00000000-0000-0000-0000-000000000000';
const veTodo = (req) => !!(req.internalCall || isStaff(req));

const esSuya = (op, req) => !!op && (veTodo(req)
    || (!!req.user?.id_usuario && op.creador_id === req.user.id_usuario)
    || (!!req.user?.prescriptor_id && op.prescriptor_id === req.user.prescriptor_id));

// Aplica el filtro de "lo suyo" a una consulta sobre `oportunidades`.
function soloLoSuyo(query, req) {
    if (veTodo(req)) return query;
    const userId = req.user?.id_usuario || SIN_ID;
    const empresaId = req.user?.prescriptor_id;
    return empresaId
        ? query.or(`creador_id.eq.${userId},prescriptor_id.eq.${empresaId}`)
        : query.eq('creador_id', userId);
}

// Middleware para todo lo que lleva `:id` (nº de oportunidad o su UUID). Al equipo
// interno y a la clave interna los deja pasar; a un partner, solo si es suya.
const suyaSiPartner = async (req, res, next) => {
    if (veTodo(req)) return next();
    try {
        const id = String(req.params.id || '');
        let q = supabase.from('oportunidades').select('id, id_oportunidad, creador_id, prescriptor_id, drive_folder_id:datos_calculo->>drive_folder_id, drive_folder_id_inputs:datos_calculo->inputs->>drive_folder_id');
        q = UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id);
        const { data, error } = await soloLoSuyo(q, req).limit(1);
        if (error) return res.status(503).json({ error: 'No se ha podido comprobar el acceso. Vuelve a intentarlo.' });
        if (!data?.length) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        // La carpeta de Drive vive en `datos_calculo` y, en algunas antiguas, en `inputs`.
        req.oportunidadPartner = { ...data[0], drive_folder_id: data[0].drive_folder_id || data[0].drive_folder_id_inputs || null };
        next();
    } catch (e) {
        console.error('[suyaSiPartner]', e.message);
        res.status(503).json({ error: 'No se ha podido comprobar el acceso. Vuelve a intentarlo.' });
    }
};

// Un cliente es de un partner si es de su empresa o si está en una oportunidad
// suya: el MISMO criterio que el listado de /api/clientes.
async function clienteDelPartner(clienteId, req) {
    if (veTodo(req)) return true;
    if (!clienteId) return true;
    const empresaId = req.user?.prescriptor_id;
    const { data: cli } = await supabase.from('clientes').select('id_cliente, prescriptor_id, id_usuario').eq('id_cliente', clienteId).maybeSingle();
    if (!cli) return false;
    if (empresaId && cli.prescriptor_id === empresaId) return true;
    if (req.user?.id_usuario && cli.id_usuario === req.user.id_usuario) return true; // lo dio de alta él
    const { data: ops } = await soloLoSuyo(
        supabase.from('oportunidades').select('id').eq('cliente_id', clienteId), req).limit(1);
    return !!ops?.length;
}

// El instalador que un partner puede poner en SU oportunidad: él mismo o uno de
// su red (distribuidor_instalador). Cualquier otro, no.
async function instaladorDelPartner(instaladorId, req) {
    if (veTodo(req)) return true;
    if (!instaladorId) return true;
    const empresaId = req.user?.prescriptor_id;
    if (!empresaId) return false;
    if (instaladorId === empresaId) return true;
    const { data } = await supabase.from('distribuidor_instalador').select('instalador_id')
        .eq('distribuidor_id', empresaId).eq('instalador_id', instaladorId).limit(1);
    return !!data?.length;
}

router.use((req, res, next) => {
    console.log(`[Router Oportunidades] ${req.method} ${req.url}`);
    next();
});

router.get('/test-router', (req, res) => {
    res.json({ message: 'Oportunidades router is alive' });
});

// ─── Nueva Simulación interna (Funnel friendly desde admin/partner) ───
// Endpoint utilizado por App.jsx cuando un partner/admin pulsa "Nueva
// Simulación" y completa el funnel friendly. Reutiliza la misma lógica
// que la landing pública (leadService.createLead) pero con mode='internal':
//   - Sin RGPD obligatorio
//   - Estado inicial: PTE ENVIAR (no LEAD)
//   - Origen: 'admin' o 'partner' según rol del user logueado
//   - prescriptor_id, prescriptor display y creador_id se rellenan del user
//   - Sin gate geográfico (los partners pueden trabajar fuera de las CCAA
//     atendidas por la landing pública)
router.post('/internal-simulation', enforceAuth, async (req, res) => {
    try {
        const { contacto, catastro, funnel, calculatorInputs, precomputedResult, demandaCalefaccionPorM2, docs_ocr } = req.body || {};

        // Un partner siempre se atribuye a sí mismo el lead. Solo un ADMIN (que no
        // tiene prescriptor propio) puede elegir de quién viene; null = BROKERGY.
        const esAdmin = req.user?.rol_nombre === 'ADMIN';
        const prescriptorId = esAdmin
            ? (req.body?.prescriptor_id || null)
            : (req.user?.prescriptor_id || null);

        // Resolver geoContext sin gate (los partners no tienen restricción)
        const provCode = normalizeProvinceCode(catastro?.provinceCode);
        const provInfo = (provCode && getProvinceInfo(provCode)) || { provincia: null, ccaa: null };
        const geoContext = {
            provinceCode: provCode || '00',
            provincia: provInfo.provincia,
            ccaa: provInfo.ccaa
        };

        const result = await createLead({
            contacto: contacto || {},
            catastro: catastro || {},
            funnel: funnel || {},
            calculatorInputs: calculatorInputs || {},
            precomputedResult: precomputedResult || null,
            demandaCalefaccionPorM2: demandaCalefaccionPorM2 || null,
            geoContext,
            partnerSlug: null,
            prescriptorId,
            mode: 'internal',
            creatorUser: req.user,
            // Presupuesto/facturas leídos con OCR durante la toma de datos (solo staff:
            // llevan importes). Se guardan en datos_calculo.docs_ocr para que el
            // expediente nazca con ellos.
            docsOcr: (req.user?.rol_nombre === 'ADMIN' || req.user?.rol_nombre === 'TRABAJADOR') ? (docs_ocr || null) : null
        });

        console.log(`[oportunidades/internal-simulation] Creada: ${result.id_oportunidad} (rol=${req.user?.rol_nombre})`);

        // El TOKEN de subida, en la misma respuesta: con él el formulario sube lo que
        // traía en la mano (fotos de la caldera y su placa, presupuesto, facturas) por
        // el canal de siempre. A un PARTNER no le basta la sesión en ese canal (403) y
        // sus ficheros se perdían. Generarlo AQUÍ, antes de que la pantalla de fotos lo
        // pida, evita que dos peticiones a la vez creen dos tokens distintos y el
        // primero deje de valer (`attachUploadToken` es idempotente con uno ya puesto).
        // Es SU oportunidad: el mismo token que ya le da `GET /:id/docs`.
        if (result?.oportunidad_uuid) {
            try {
                const { token } = await reformaUploadService.attachUploadToken(result.oportunidad_uuid);
                result.upload_token = token;
            } catch (e) {
                console.warn('[oportunidades/internal-simulation] sin token de subida:', e.message);
            }
        }
        return res.status(201).json(result);
    } catch (err) {
        console.error('[oportunidades/internal-simulation] Error:', err.message);
        const msg = err.message || 'Error creando la simulación';
        const isValidation = /Falta|obligatorio|inválid|inválido|Necesitamos/i.test(msg);
        return res.status(isValidation ? 400 : 500).json({ error: msg });
    }
});

// ─── La PLACA de la caldera en «Nueva simulación» (partner y equipo) ───
// POST /api/oportunidades/leer-placa-caldera  (multipart `files[]`, hasta 6 fotos)
//
// El instalador sube la foto de la placa (y de la caldera entera) al dar de alta,
// y la app le dice en el momento si sirve y qué ha leído: marca, modelo, potencia,
// combustible y año, que rellenan la caldera de la simulación sin preguntárselo.
//
// REGLA — es la MISMA lectura que la del expediente (`leerPlacaCaldera`, regla
// 27.d) y aquí NO SE ESCRIBE NADA: las fotos se leen y se tiran. Las fotos que
// se quedan son las que el formulario sube a sus apartados de la oportunidad
// recién creada (FOTO_PLACA_CALDERA_ANTES · FOTO_CALDERA_ANTES), por la subida
// de siempre; lo leído viaja en `inputs.placa_caldera`, que el expediente hereda.
//
// `enforceAuth` y no `staffOnly`, a propósito: es el partner quien está delante
// de la caldera (decisión del usuario, 16/11/2026). Cada lectura cuesta ~0,001 €
// (medido, regla 27.d) y lleva tope de fotos y de tamaño.
const uploadPlacaCalderaAlta = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 15 * 1024 * 1024, files: 6 },
}).array('files', 6);
router.post('/leer-placa-caldera', enforceAuth, (req, res, next) => {
    uploadPlacaCalderaAlta(req, res, (err) => {
        if (err) return res.status(400).json({ error: `No se pudo leer la foto: ${err.message}` });
        next();
    });
}, async (req, res) => {
    try {
        const files = (req.files || []).filter((f) => (f.mimetype || '').startsWith('image/'));
        if (!files.length) return res.status(400).json({ error: 'Adjunta al menos una foto de la placa.' });
        const { leerPlacaCaldera, elegirPotencia } = require('../services/placaOcrService');
        const { veredictoPlaca, potenciasPorCombustible } = require('../utils/placaCalderaAlta');
        // Sin combustible: en el alta todavía no está declarado. Una placa
        // policombustible devuelve la potencia de cada familia (abajo).
        const r = await leerPlacaCaldera(files, {});
        return res.json({
            leido: r.leido,
            potencia_kw: r.potencia_kw,
            potencia_base: r.potencia_base,
            potencias_por_combustible: potenciasPorCombustible(r.leido?.potencias, elegirPotencia),
            avisos: r.avisos || [],
            veredicto: veredictoPlaca(r),
        });
    } catch (err) {
        console.error('[oportunidades/leer-placa-caldera]', err.message);
        return res.status(err.status || 500).json({ error: err.status ? err.message : 'No se ha podido leer la placa. Vuelve a intentarlo.' });
    }
});

// 1. Registrar una nueva oportunidad (POST /api/oportunidades)
router.post('/', enforceAuth, async (req, res) => {
    try {
        const body = normalizeData(req.body);
        // El SCOP de la simulación se GUARDA con dos decimales (redondeaScop, fuente
        // única con las fórmulas y los documentos). Lo hereda el expediente al aceptar.
        if (body?.datos_calculo?.inputs) body.datos_calculo.inputs = await require('../utils/scopRedondeo').redondearScopsInputs(body.datos_calculo.inputs);
        const { id_oportunidad, ref_catastral, prescriptor, referencia_cliente, demanda_calefaccion, datos_calculo, nota, creador_id, prescriptor_id, instalador_asociado_id } = body;

        if (!ref_catastral) {
            return res.status(400).json({ error: 'La referencia catastral es obligatoria.' });
        }

        // BÚSQUEDA JERÁRQUICA: Primero por ID, luego por RC (si falla el ID)
        let existingData = null;

        // 1. Intentamos por ID (si viene en el payload)
        if (id_oportunidad) {
            const { data: byId } = await supabase.from('oportunidades').select('*').eq('id_oportunidad', id_oportunidad).maybeSingle();
            existingData = byId;
            if (existingData) console.log(`[Backend] Encontrado por ID: ${id_oportunidad}`);
        }

        // 2. Si no se encontró por ID (o no venía ID), intentamos por RC (si no es MANUAL)
        if (!existingData && ref_catastral && ref_catastral !== 'MANUAL') {
            // Buscamos todos los posibles registros con ese RC para evitar errores de duplicidad
            const { data: byRc, error: rcError } = await supabase.from('oportunidades')
                .select('*')
                .eq('ref_catastral', ref_catastral)
                .order('created_at', { ascending: false });
            
            if (byRc && byRc.length > 0) {
                existingData = byRc[0]; // Tomamos el más reciente
                console.log(`[Backend] Encontrado por RC: ${ref_catastral} -> ID DB: ${existingData.id_oportunidad}`);
            }
        }

        // ── Un partner solo guarda sobre LO SUYO ──────────────────────────────
        // Por nº de oportunidad, una ajena no se toca: 404. Por referencia
        // catastral, la de otro partner no es "la misma oportunidad": es otra
        // simulación de la misma vivienda, y se da de alta aparte. Antes la
        // encontraba por la RC y la SOBRESCRIBÍA con lo de este partner.
        const esPartner = !!req.user && !veTodo(req);
        if (esPartner && existingData && !esSuya(existingData, req)) {
            if (id_oportunidad && existingData.id_oportunidad === id_oportunidad) {
                return res.status(404).json({ error: 'Oportunidad no encontrada.' });
            }
            console.log(`[Backend] RC ${ref_catastral} tiene oportunidad de OTRO partner (${existingData.id_oportunidad}): se da de alta aparte.`);
            existingData = null;
        }

        if (existingData) {
            console.log(`[Backend] AUDITORÍA - Registro identificado: ${existingData.id_oportunidad} (UUID: ${existingData.id})`);
        } else {
            console.log(`[Backend] AUDITORÍA - No se encontró registro previo para ID: ${id_oportunidad} / RC: ${ref_catastral}`);
        }

        const inputs = datos_calculo?.inputs || {};
        const isReforma = (inputs.isReforma === true) || (inputs.reformaType && inputs.reformaType !== 'none') || (datos_calculo?.isReforma === true);
        const isHybrid = (inputs.hibridacion === true) || (datos_calculo?.hibridacion === true);
        
        // Ficha de la oportunidad. La decide `detectPrograma` (utils/fichas.js), la
        // MISMA función que usa el expediente al nacer: si aquí se dedujera con una
        // cadena propia, una oportunidad y su expediente podrían discrepar de ficha.
        //
        // REGLA — el SECTOR no se deduce, se DECLARA. La calculadora es residencial
        // por defecto y nunca produce un terciario sola: `inputs.sector` lo marca una
        // persona. Cuando llega, manda — es lo que se acaba de elegir en pantalla.
        //
        // REGLA — sin `sector` en el payload manda lo ya declarado. Un navegador con
        // la versión anterior cargada, o el funnel público, no lo mandan; y como un
        // TER173 es una hibridación (sus inputs llevan `hibridacion: true`), sin esta
        // salvaguarda la rama de RES093 se lo llevaría en el primer reguardado,
        // dejando la oportunidad diciendo "residencial" y el expediente con TER173 en
        // su número.
        const fichaTerciariaPrevia = TERCIARIAS.find(f => existingData?.ficha === f)
            || TERCIARIAS.find(f => existingData?.id_oportunidad?.includes(f));

        // `isReforma`/`isHybrid` se calculan aquí porque esta ruta mira además el
        // NIVEL SUPERIOR de `datos_calculo` (el funnel público no siempre replica
        // esas dos claves dentro de `inputs`), y se le pasan ya resueltas.
        const fichaType = detectPrograma({}, {
            ficha: inputs.sector ? null : fichaTerciariaPrevia,
            datos_calculo: { inputs: { ...inputs, isReforma, hibridacion: isHybrid } },
        });

        // LÓGICA DE ID: Prioridad absoluta al ID que ya tenemos en DB o el que viene de la sesión previa
        // Si el registro ya existe (por ID o por RC), heredamos su ID real de la base de datos
        // Un partner no elige el número: o es el de una suya o se genera.
        let newIdOportunidad = existingData?.id_oportunidad || (esPartner ? null : id_oportunidad);

        // Solo generamos un ID secuencial si realmente NO existe nada previo en DB ni en el payload
        if (!newIdOportunidad) {
            console.log(`[Backend] NUEVA OPORTUNIDAD - Generando ID secuencial para ${fichaType}...`);
            // Buscamos el máximo para EL MISMO TIPO de ficha para tener secuenciales independientes
            const { data: allIds, error: idsError } = await supabase
                .from('oportunidades')
                .select('id_oportunidad')
                .like('id_oportunidad', `%${fichaType}_OP%`);
                
            let nextNum = 1;
            if (!idsError && allIds && allIds.length > 0) {
                const nums = allIds.map(r => {
                    const matchNum = r.id_oportunidad?.match(/(\d+)$/);
                    return matchNum ? parseInt(matchNum[1], 10) : 0;
                }).filter(n => !isNaN(n));
                if (nums.length > 0) nextNum = Math.max(...nums) + 1;
            }
            const currentYearYY = new Date().getFullYear().toString().slice(-2);
            // Formato Deseado: YY + FICHA + _OP + NUM (Ej: 24RES093_OP1)
            newIdOportunidad = `${currentYearYY}${fichaType}_OP${nextNum}`;
            console.log(`[Backend] ID Generado para nueva oportunidad (${fichaType}): ${newIdOportunidad}`);
        } else {
            // Si ya existe pero el fichaType ha cambiado (ej: se activó hibridación), 
            // opcionalmente podríamos renombrar, pero por integridad referencial solemos mantener el ID.
            // No obstante, la columna 'ficha' sí se actualizará abajo.
            console.log(`[Backend] PRESERVANDO ID - El registro ya existe o ya tiene ID: ${newIdOportunidad}`);
        }
        
        let estadoActual = 'PTE ENVIAR';
        let historial = [];

        if (existingData && existingData.datos_calculo) {
            estadoActual = existingData.datos_calculo.estado || 'PTE ENVIAR';
            historial = existingData.datos_calculo.historial || [];
        } else {
            historial.push({
                id: Date.now().toString() + '_system',
                estado: 'PTE ENVIAR',
                fecha: new Date().toISOString(),
                usuario: 'Sistema'
            });
        }

        // Si hay una nota al guardar (ya sea nueva o actualización)
        if (nota) {
            historial.push({
                id: (Date.now() + (existingData ? 0 : 1)).toString() + '_comment',
                tipo: 'comentario',
                texto: nota,
                fecha: new Date().toISOString(),
                usuario: req.user ? (req.user.esRobot ? 'CLAUDE' : req.user.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user.acronimo || req.user.razon_social || 'PARTNER')) : 'Administrador'
            });
        }

        const datosCalculoFinal = datos_calculo || {};
        datosCalculoFinal.estado = estadoActual;
        datosCalculoFinal.historial = historial;

        // Preservar campos de metadata del lead que no forman parte del cálculo
        // y que el SaveOpportunityModal no envía (origen, consents, score, etc.)
        if (existingData?.datos_calculo) {
            const META_KEYS = ['origen', 'consent_email', 'consent_whatsapp', 'lead_score',
                               'lead_caliente', 'partner_slug', 'timeline', 'motivacion',
                               'warning_biomasa_aplicado', 'landing_funnel', 'solicita_instalador',
                               // Por dónde pidió el lead el resultado (lo lee services/leadsWeb.js).
                               'delivery_preference',
                               // Lo que el CLIENTE confirmó de su vivienda al aceptar: lo escribe
                               // /api/public/aceptar y la calculadora no lo manda.
                               'confirmacion_cliente'];
            for (const k of META_KEYS) {
                if (existingData.datos_calculo[k] !== undefined && datosCalculoFinal[k] === undefined) {
                    datosCalculoFinal[k] = existingData.datos_calculo[k];
                }
            }

            // El MARGEN (precio S.O., comisión prescriptor, beneficio Brokergy) es de ADMIN.
            // Un partner recibe el payload SIN esos campos (stripPartnerMargin), así que al
            // guardar NO debe poder borrarlos ni cambiarlos: los restauramos tal cual estaban
            // (y se los quitamos a su `result` recalculado para no guardar un margen erróneo).
            if (req.user && req.user.rol_nombre !== 'ADMIN') {
                for (const k of PARTNER_MARGIN_DATOS) {
                    if (existingData.datos_calculo[k] !== undefined) datosCalculoFinal[k] = existingData.datos_calculo[k];
                    else delete datosCalculoFinal[k];
                }
                if (datosCalculoFinal.inputs && typeof datosCalculoFinal.inputs === 'object') {
                    const exInputs = existingData.datos_calculo.inputs || {};
                    for (const k of PARTNER_MARGIN_INPUTS_ALL) {
                        if (exInputs[k] !== undefined) datosCalculoFinal.inputs[k] = exInputs[k];
                        else delete datosCalculoFinal.inputs[k];
                    }
                }
                if (datosCalculoFinal.result && typeof datosCalculoFinal.result === 'object') {
                    const exResult = existingData.datos_calculo.result || {};
                    for (const fk of ['financials', 'financialsRes080']) {
                        if (datosCalculoFinal.result[fk] && typeof datosCalculoFinal.result[fk] === 'object') {
                            const exFin = (exResult[fk] && typeof exResult[fk] === 'object') ? exResult[fk] : {};
                            for (const k of PARTNER_MARGIN_FINANCIALS) {
                                if (exFin[k] !== undefined) datosCalculoFinal.result[fk][k] = exFin[k];
                                else delete datosCalculoFinal.result[fk][k];
                            }
                        }
                    }
                }
            }
        }

        // El PRECIO CAE del cliente queda sellado en la oportunidad para que llegue
        // al expediente. La regla —y por qué solo se marcan las NUEVAS— vive en
        // utils/precioCae.js.
        // Antes, el precio de la vía FM (solo ADMIN): quien no lo ve no lo cambia, y
        // su `via_fm` se rehace aquí con él (utils/viaFmAlGuardar.js, regla 155).
        await viaFmAlGuardar(datosCalculoFinal, existingData, req.user?.rol_nombre === 'ADMIN');
        // La vía elegida (`inputs.ruta_fm`) la escriben su conmutador y el expediente,
        // nunca este guardado: se queda la de la BD (regla 200).
        conservarRutaFm(datosCalculoFinal.inputs, existingData);
        // Y si la propuesta enseña el FM: lo escribe su botón, no este guardado.
        conservarFmEnPropuesta(datosCalculoFinal.inputs, existingData);
        sellarPrecioCae(datosCalculoFinal.inputs, existingData);
        // Y la GUÍA DE TRANSMITANCIAS: una anterior no estrena la de CE3X al
        // reguardarse (utils/guiaTransmitancias.js).
        sellarGuiaTransmitancias(datosCalculoFinal.inputs, existingData);

        // La ENVOLVENTE empezada desde la calculadora (botón CE3X) vive en
        // `envolvente_cee` y la escribe SOLO su RPC (`set_oportunidad_cee_field`).
        // La copia de `datos_calculo` que manda el navegador no la trae al día
        // —la ventana de la envolvente está en otra pestaña— y además aquí pasa
        // por `normalizeData`: se conserva SIEMPRE la de la BD, o re-guardar la
        // simulación borraría las ventanas que se acaban de poner.
        if (existingData?.datos_calculo?.envolvente_cee !== undefined) {
            datosCalculoFinal.envolvente_cee = existingData.datos_calculo.envolvente_cee;
        } else {
            delete datosCalculoFinal.envolvente_cee;
        }
        // El CEE A CIEGAS lo escribe solo el PC (services/cee/ceeCiego.js) y la
        // SUPERFICIE CONFIRMADA solo su ruta (staff): lo que mande el navegador no
        // cuenta. La confirmación se cae sola si cambian los m² o las construcciones.
        await conservarCiega(datosCalculoFinal, existingData);

        let payloadPrescriptorStr = prescriptor || 'BROKERGY';
        if (!prescriptor && req.user && req.user.perfilCompleto) {
            payloadPrescriptorStr = `${req.user.perfilCompleto.nombre || ''} ${req.user.perfilCompleto.apellidos || ''}`.trim();
        }

        console.log('[Backend] Body received for save:', {
            id_oportunidad,
            ref_catastral,
            referencia_cliente,
            prescriptor_id,
            instalador_asociado_id
        });

        const newRecord = {
            id_oportunidad: newIdOportunidad,
            ficha: fichaType,
            ref_catastral,
            prescriptor: payloadPrescriptorStr,
            referencia_cliente: referencia_cliente || null,
            cliente_id: req.body.cliente_id || (existingData ? existingData.cliente_id : null),
            // Prioridad al valor que viene en el body, incluso si es null (para permitir desvincular)
            instalador_asociado_id: body.hasOwnProperty('instalador_asociado_id') ? instalador_asociado_id : (existingData ? existingData.instalador_asociado_id : null),
            demanda_calefaccion: demanda_calefaccion || null,
            datos_calculo: datosCalculoFinal
        };

        // Si tenemos sesión, anexamos los rastros UUID silenciosamente
        if (req.user) {
            newRecord.creador_id = creador_id || req.user.id_usuario;
            newRecord.prescriptor_id = prescriptor_id || req.user.prescriptor_id;
        }

        // ── Un partner NO cambia el partner ni el creador ─────────────────────
        // Lo que manda el navegador no cuenta: en una nueva el partner es su
        // empresa y el creador él; en una suya se conserva lo que había. El
        // cliente y el instalador, solo si son suyos (o de su red).
        if (esPartner) {
            newRecord.creador_id = existingData ? existingData.creador_id : req.user.id_usuario;
            newRecord.prescriptor_id = existingData ? existingData.prescriptor_id : (req.user.prescriptor_id || null);
            if (existingData) newRecord.prescriptor = existingData.prescriptor;
            else if (!newRecord.prescriptor_id) {
                const perfil = req.user.perfilCompleto || {};
                newRecord.prescriptor = `${perfil.nombre || ''} ${perfil.apellidos || ''}`.trim() || 'PARTNER';
            }
            if (!(await clienteDelPartner(newRecord.cliente_id, req))) {
                newRecord.cliente_id = existingData ? existingData.cliente_id : null;
            }
            if (!(await instaladorDelPartner(newRecord.instalador_asociado_id, req))) {
                newRecord.instalador_asociado_id = existingData ? existingData.instalador_asociado_id : null;
            }
        }

        // El COMERCIAL de la obra es una persona del partner (regla 265): si el
        // guardado cambia de partner, se quita, como en /asignar. Si no, no se toca
        // (lo escribe solo PUT /:id/comercial).
        if (existingData && String(existingData.prescriptor_id || '') !== String(newRecord.prescriptor_id || '') && newRecord.prescriptor_id !== undefined) {
            newRecord.comercial_contacto_id = null;
        }

        // Si es una oportunidad de partner pero el nombre del prescriptor sigue siendo default, intentar mejorarlo.
        // En una NUEVA de un partner el nombre sale siempre de su empresa, nunca del navegador.
        if (newRecord.prescriptor_id && (!prescriptor || prescriptor === 'BROKERGY' || (esPartner && !existingData))) {
            const { data: pData } = await supabase.from('prescriptores').select('razon_social, acronimo').eq('id_empresa', newRecord.prescriptor_id).single();
            if (pData) {
                newRecord.prescriptor = pData.acronimo || pData.razon_social || 'PARTNER';
            }
        }

        // Automatización de Google Drive (para nuevas oportunidades o existentes sin carpeta)
        const hasFolder = existingData?.datos_calculo?.drive_folder_id;
        console.log(`[POST /] Drive Automation check for ${newIdOportunidad}: hasFolder=${!!hasFolder}`);
        
        if (!hasFolder) {
            console.log(`[POST /] Generating Drive folder for ${newIdOportunidad}...`);
            try {
                const driveResult = await driveService.setupOpportunityFolder(newIdOportunidad, referencia_cliente);
                if (driveResult) {
                    console.log(`[POST /] Drive folder created success: ${driveResult.id}`);
                    // Asegurar que poblamos los datos en el payload final
                    if (!newRecord.datos_calculo) newRecord.datos_calculo = {};
                    newRecord.datos_calculo.drive_folder_id = driveResult.id;
                    newRecord.datos_calculo.drive_folder_link = driveResult.link;
                } else {
                    console.warn(`[POST /] Drive setup setupOpportunityFolder returned null for ${newIdOportunidad}`);
                }
            } catch (err) {
                console.error(`[POST /] Exception in Drive creation logic for ${newIdOportunidad}:`, err.message);
            }
        } else {
            // Preservamos los que ya tiene
            if (existingData?.datos_calculo?.drive_folder_id) {
                if (!newRecord.datos_calculo) newRecord.datos_calculo = {};
                newRecord.datos_calculo.drive_folder_id = existingData.datos_calculo.drive_folder_id;
                newRecord.datos_calculo.drive_folder_link = existingData.datos_calculo.drive_folder_link;
            }
        }

        // Token del enlace único de documentación (espina del flujo de fotos).
        // Idempotente: preserva el existente; genera uno solo si no hay.
        if (!newRecord.datos_calculo) newRecord.datos_calculo = {};
        const prevToken = existingData?.datos_calculo?.upload_token;
        newRecord.datos_calculo.upload_token = prevToken || reformaUploadService.generateUploadToken(newIdOportunidad);
        // Preservar el estado documental ya recogido (no se pisa al re-guardar la simulación)
        if (existingData?.datos_calculo?.docs_status && newRecord.datos_calculo.docs_status === undefined) {
            newRecord.datos_calculo.docs_status = existingData.datos_calculo.docs_status;
        }
        // REGLA — lo que solo escriben sus RPC atómicas manda SIEMPRE la BD, no
        // solo cuando el navegador no lo trae. La calculadora manda `datos_calculo`
        // ENTERO tal y como lo cargó (el payload esparce los inputs, que llevan
        // pegadas estas claves), así que una copia vieja borraba lo escrito
        // después. Medido en 26RES060_OP191 (06/10/2026): la propuesta v3 se
        // entregó por enlace a las 07:45 y un guardado de la calculadora a las
        // 08:45 la borró del registro — la siguiente habría salido otra vez como
        // "v3". Con las fotos, lo mismo: las subidas desde que se abrió la
        // calculadora desaparecían de `reforma_uploads` (regla 19).
        for (const k of ['propuesta_versiones', 'reforma_uploads']) {
            if (existingData?.datos_calculo?.[k] !== undefined) newRecord.datos_calculo[k] = existingData.datos_calculo[k];
        }

        let resultData, resultError;
        if (existingData) {
            // Actualizamos por UUID (id) para permitir que id_oportunidad cambie sin perder el registro
            const { data, error } = await supabase.from('oportunidades').update(newRecord).eq('id', existingData.id).select().single();
            resultData = data;
            resultError = error;
        } else {
            const { data, error } = await supabase.from('oportunidades').insert([newRecord]).select().single();
            resultData = data;
            resultError = error;
        }

        if (resultError) {
            console.error('Error Supabase:', resultError);
            return res.status(500).json({ error: 'Error al guardar.', details: resultError.message });
        }

        // REGLA 256: la casilla «CEE del cliente válido» se lleva al expediente, si ya lo hay.
        if (existingData && isStaff(req)) {
            try {
                const s = await expedienteService.sincronizarCeeAportado(resultData?.id, resultData?.datos_calculo);
                if (s) console.log(`[cee-aportado] ${s.numero}: cliente_aporta_cee=${s.aporta}`);
            } catch (e) { console.warn('[cee-aportado] no se llevó al expediente:', e.message); }
        }

        res.status(201).json(sinCiegaParaPartner(resultData, isStaff(req)));
    } catch (error) {
        console.error('Error fatal POST /:', error);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// A partir de la aceptación, el estado que se ve en la lista lo manda el
// EXPEDIENTE (ver utils/estadoOportunidad.js): ACEPTADA mientras no se le ha
// encargado el CEE, EN CURSO en cuanto tiene certificador, FINALIZADO al
// terminar. Se calcula aquí y viaja como `estado_visible`; `datos_calculo.estado`
// NO se toca — sigue siendo el estado de captación con el que se aceptó.
//
// ⚠️ Del expediente se piden SOLO tres escalares (regla 22): `cee` entero trae
// los XML de los certificados, que son megas.
async function conEstadoDeExpediente(oportunidades) {
    if (!oportunidades.length) return oportunidades;
    try {
        const { data, error } = await supabase
            .from('expedientes')
            .select('oportunidad_id, estado, numero_expediente, certificador_id:cee->>certificador_id');
        if (error) throw new Error(error.message);

        const porOportunidad = new Map(
            (data || []).map(e => [String(e.oportunidad_id), e])
        );
        return oportunidades.map(op => {
            const exp = porOportunidad.get(String(op.id));
            if (!exp) return op;
            return {
                ...op,
                numero_expediente: op.numero_expediente || exp.numero_expediente,
                estado_visible: estadoDesdeExpediente({
                    estado: exp.estado,
                    cee: { certificador_id: exp.certificador_id }
                })
            };
        });
    } catch (e) {
        // Si no se puede leer `expedientes` la lista sale igual, con el estado de
        // captación de siempre: una etiqueta menos avanzada es mucho menos malo
        // que dejar al usuario sin su cartera (regla 38 — no inventamos nada,
        // simplemente no podemos adelantarla).
        console.warn('[GET /oportunidades] sin estado de expediente:', e.message);
        return oportunidades;
    }
}

// ─── El LISTADO no trae `datos_calculo` entero (regla 22) ────────────────────
// Esta ruta pinta la pantalla principal del panel y traía la columna JSONB
// COMPLETA de las ~420 oportunidades: 47 MB por petición. Y de esos 47 MB, lo
// que la tabla pinta no llega a 1: son 19 MB de `html_propuesta` (el HTML de
// cada propuesta enviada), 17 MB de `inputs` (que arrastra su propio snapshot
// anidado), 6,8 MB de `cee_previo` y 4 MB de `photo_attachments`. Nada de eso
// se ve en una fila de tabla.
//
// No es un problema de velocidad: Postgres descomprime ese TOAST ENTERO en
// memoria y lo serializa a JSON, y en la instancia de 1 GB eso la MATA. El
// 21/09/2026 tumbó la base DOS veces ("database system was not properly shut
// down; automatic recovery in progress", 11:19 y 13:28) y la app estuvo caída
// entre medias, con los 500 de `statement timeout` en los logs.
//
// Se proyectan por JSON path SOLO los campos que la tabla usa de verdad y se
// devuelve con la MISMA forma anidada (`datos_calculo`), para que el frontend no
// tenga que enterarse. Mismo patrón que /captacion y /sin-expediente.
//
// ⚠️ ABRIR una oportunidad en la calculadora SÍ necesita el `datos_calculo`
// entero (inputs, result y sus anidados): `loadOpportunity` lo recarga con
// `GET /:id`, que sigue devolviendo `*`. Si se añade un campo a la tabla del
// panel, hay que AÑADIRLO AQUÍ o llegará vacío — y en una tabla un hueco no se
// distingue de un dato que no existe.
const listaSelect = (conFicha = true) => `
    id, id_oportunidad, ref_catastral, ${conFicha ? 'ficha,' : ''} referencia_cliente,
    prescriptor, demanda_calefaccion, created_at, updated_at, creador_id,
    prescriptor_id, cliente_id, instalador_asociado_id,
    comisionista_id, comisionista_importe, comercial_contacto_id,
    dc_estado:datos_calculo->>estado,
    dc_origen:datos_calculo->>origen,
    dc_cod_cliente:datos_calculo->>cod_cliente_interno,
    dc_isReforma:datos_calculo->isReforma,
    dc_reformaType:datos_calculo->>reformaType,
    dc_hibridacion:datos_calculo->hibridacion,
    dc_historial:datos_calculo->historial,
    dc_versiones:datos_calculo->propuesta_versiones,
    in_isReforma:datos_calculo->inputs->isReforma,
    in_reformaType:datos_calculo->inputs->>reformaType,
    in_hibridacion:datos_calculo->inputs->hibridacion,
    in_provincia:datos_calculo->inputs->>provincia,
    in_provincia_nombre:datos_calculo->inputs->>provincia_nombre,
    in_municipio:datos_calculo->inputs->>municipio,
    in_direccion:datos_calculo->inputs->>direccion,
    in_address:datos_calculo->inputs->>address,
    in_cp:datos_calculo->inputs->>cp,
    in_codigo_postal:datos_calculo->inputs->>codigo_postal,
    in_nombre:datos_calculo->inputs->>nombre,
    in_apellidos:datos_calculo->inputs->>apellidos,
    in_razon_social:datos_calculo->inputs->>razon_social,
    in_dni:datos_calculo->inputs->>dni,
    in_nif:datos_calculo->inputs->>nif,
    in_email:datos_calculo->inputs->>email,
    in_telefono:datos_calculo->inputs->>telefono,
    re_financials:datos_calculo->result->financials,
    re_financialsRes080:datos_calculo->result->financialsRes080,
    re_ahorroRes080:datos_calculo->result->res080->ahorroEnergiaFinalTotal,
    re_savingsKwh:datos_calculo->result->savings->savingsKwh,
    dc_via_fm:datos_calculo->via_fm
`.replace(/\s+/g, ' ').trim();

// Devuelve la fila proyectada con la forma que el frontend ya espera. Los
// objetos de `result` se dejan TAL CUAL (financials lleva el margen dentro, y de
// quitarlo se sigue encargando stripPartnerMargin); los que no existen se dejan
// sin definir en vez de a {}, porque el panel decide por su presencia
// (`isReforma && result.financialsRes080 ? … : financials`).
function filaListado(o) {
    return {
        id: o.id,
        id_oportunidad: o.id_oportunidad,
        ref_catastral: o.ref_catastral,
        ficha: o.ficha,
        referencia_cliente: o.referencia_cliente,
        prescriptor: o.prescriptor,
        demanda_calefaccion: o.demanda_calefaccion,
        created_at: o.created_at,
        updated_at: o.updated_at,
        creador_id: o.creador_id,
        prescriptor_id: o.prescriptor_id,
        cliente_id: o.cliente_id,
        instalador_asociado_id: o.instalador_asociado_id,
        // Quién trajo la obra (persona, aparte del partner). Lo poda por rol
        // `capaComisionista` antes de responder: el partner no lo ve y el
        // importe es solo de ADMIN.
        comisionista_id: o.comisionista_id,
        comisionista_importe: o.comisionista_importe,
        // La persona del partner que lleva la obra (regla 265): un id `ct_…`, escalar.
        comercial_contacto_id: o.comercial_contacto_id || null,
        datos_calculo: {
            estado: o.dc_estado,
            origen: o.dc_origen,
            cod_cliente_interno: o.dc_cod_cliente,
            isReforma: o.dc_isReforma,
            reformaType: o.dc_reformaType,
            hibridacion: o.dc_hibridacion,
            historial: o.dc_historial || [],
            // A quién le ha llegado (cliente / instalador): se pinta bajo la
            // chapa ENVIADA. Las versiones NO viajan (pesan ~1 KB por fila).
            propuesta_entregada: entregaPropuesta(o.dc_versiones),
            // Las dos vías (vigente y factor multiplicador) en escalares, ~300 B
            // (logic/viaFm.js). Solo ADMIN: stripPartnerMargin la quita al resto.
            ...(o.dc_via_fm ? { via_fm: o.dc_via_fm } : {}),
            inputs: {
                isReforma: o.in_isReforma,
                reformaType: o.in_reformaType,
                hibridacion: o.in_hibridacion,
                provincia: o.in_provincia,
                provincia_nombre: o.in_provincia_nombre,
                municipio: o.in_municipio,
                direccion: o.in_direccion,
                address: o.in_address,
                cp: o.in_cp,
                codigo_postal: o.in_codigo_postal,
                nombre: o.in_nombre,
                apellidos: o.in_apellidos,
                razon_social: o.in_razon_social,
                dni: o.in_dni,
                nif: o.in_nif,
                email: o.in_email,
                telefono: o.in_telefono,
            },
            result: {
                financials: o.re_financials || {},
                ...(o.re_financialsRes080 ? { financialsRes080: o.re_financialsRes080 } : {}),
                res080: { ahorroEnergiaFinalTotal: o.re_ahorroRes080 },
                savings: { savingsKwh: o.re_savingsKwh },
            },
        },
    };
}

// 2. Obtener lista completa (GET /api/oportunidades)
router.get('/', enforceAuth, async (req, res) => {
    try {
        let query = supabase
            .from('oportunidades')
            .select(listaSelect(true))
            .order('updated_at', { ascending: false });

        // Seguridad Node-Level: el equipo interno (ADMIN/TRABAJADOR) ve TODAS las
        // oportunidades; un partner solo las suyas (creadas por él o de su empresa).
        if (req.user && !isStaff(req)) {
            const userId = req.user.id_usuario;
            const empresaId = req.user.prescriptor_id;

            if (empresaId) {
                query = query.or(`creador_id.eq.${userId},prescriptor_id.eq.${empresaId}`);
            } else {
                query = query.eq('creador_id', userId);
            }
        }

        const { data, error } = await query;
        if (error) {
            console.error('Error fetching opportunities:', error);
            // Si el error es que falta la columna 'ficha' (común tras esta migración si no se ha ejecutado el SQL), 
            // reintentamos sin esa columna para que la app no rompa.
            if (error.message && (error.message.includes('column "ficha" does not exist') || error.code === '42703')) {
                console.log('[Router Oportunidades] Reintentando sin columna ficha...');
                const retryQuery = supabase
                    .from('oportunidades')
                    .select(listaSelect(false))
                    .order('created_at', { ascending: false });
                
                // Aplicar mismos filtros si no es equipo interno (ADMIN/TRABAJADOR)
                if (req.user && !isStaff(req)) {
                    const userId = req.user.id_usuario;
                    const empresaId = req.user.prescriptor_id;
                    if (empresaId) {
                        retryQuery.or(`creador_id.eq.${userId},prescriptor_id.eq.${empresaId}`);
                    } else {
                        retryQuery.eq('creador_id', userId);
                    }
                }
                const { data: retryData, error: retryError } = await retryQuery;
                if (retryError) return res.status(503).json({
                    error: 'No hemos podido cargar las oportunidades. Vuelve a intentarlo en unos segundos.',
                    code: 'OPORTUNIDADES_UNAVAILABLE',
                    details: retryError.message
                });
                const retryVisible = await conEstadoDeExpediente(
                    (retryData || []).map(filaListado).filter(o => o.datos_calculo.origen !== 'migracion_xml')
                );
                return res.status(200).json(isNonAdmin(req) ? retryVisible.map(o => capaComisionista(stripPartnerMargin(o), req)) : retryVisible);
            }
            // Un error de la BD NO puede presentarse como "no tienes ninguna oportunidad".
            // Antes esto devolvía `200 []` para "evitar crashes en el front", y el precio
            // era peor que un crash: al partner se le pintaba su cartera a CERO —lista
            // vacía, 0,00 € de bono, 0,00 € de presupuesto— con aspecto de dato bueno, y
            // eso se lee como que le hemos borrado el trabajo. Un 503 lo dice como lo que
            // es, deja la lista anterior en pantalla y se puede reintentar.
            return res.status(503).json({
                error: 'No hemos podido cargar las oportunidades. Vuelve a intentarlo en unos segundos.',
                code: 'OPORTUNIDADES_UNAVAILABLE',
                details: error.message
            });
        }
        // Ocultar oportunidades "fantasma" creadas por la migración de expedientes desde XML.
        // A los no-ADMIN les quitamos el margen del payload (precio S.O., comisión, beneficio).
        const visible = await conEstadoDeExpediente(
            (data || []).map(filaListado).filter(o => o.datos_calculo.origen !== 'migracion_xml')
        );
        res.status(200).json(isNonAdmin(req) ? visible.map(o => capaComisionista(stripPartnerMargin(o), req)) : visible);
    } catch (error) {
        console.error('Fatal crash in GET /:', error);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// 3. RUTAS ESPECÍFICAS (Deben ir ANTES de las genéricas de abajo)

// GET /api/oportunidades/captacion — resumen LIGERO para el cuadro de mando.
//
// El GET / de arriba devuelve `datos_calculo` entero de cada oportunidad
// (inputs, historial, subidas de fotos…): con ~320 registros son megas y tarda
// más de 30 s, lo que bloqueaba el panel. Aquí se extraen por JSON path solo los
// campos que necesita el embudo de captación, y se filtra en la propia consulta
// a los estados previos a la aceptación. Es un proyector de datos: NO calcula
// economía — devuelve el snapshot tal cual y el frontend lo interpreta con la
// misma lógica que el resto del panel.
const ESTADOS_CAPTACION = ['LEAD', 'PTE ENVIAR', 'EN CURSO', 'ENVIADA', 'PRE-ACEPTADO'];

router.get('/captacion', staffOnly, async (req, res) => {
    try {
        const { data, error } = await supabase
            .from('oportunidades')
            .select(`id, id_oportunidad, referencia_cliente, ficha, prescriptor_id, instalador_asociado_id, created_at,
                     estado:datos_calculo->>estado,
                     origen:datos_calculo->>origen,
                     provincia:datos_calculo->inputs->>provincia,
                     cae_so_rate:datos_calculo->inputs->>cae_so_rate,
                     financials:datos_calculo->result->financials,
                     savings:datos_calculo->result->savings`)
            .in('datos_calculo->>estado', ESTADOS_CAPTACION);

        if (error) {
            console.error('[GET /captacion]', error.message);
            return res.status(500).json({ error: error.message });
        }

        // Las oportunidades sintéticas de la migración desde XML no son captación
        // real: nacen ya aceptadas para colgar de ellas un expediente.
        const visible = (data || []).filter(o => o.origen !== 'migracion_xml');

        // Se devuelve con la misma forma que espera el frontend (datos_calculo
        // anidado), para que pueda reutilizar el mismo constructor de filas.
        res.status(200).json(visible.map(o => ({
            id: o.id,
            id_oportunidad: o.id_oportunidad,
            referencia_cliente: o.referencia_cliente,
            ficha: o.ficha,
            prescriptor_id: o.prescriptor_id,
            instalador_asociado_id: o.instalador_asociado_id,
            created_at: o.created_at,
            datos_calculo: {
                estado: o.estado,
                inputs: { provincia: o.provincia, cae_so_rate: o.cae_so_rate },
                result: { financials: o.financials || {}, savings: o.savings || {} }
            }
        })));
    } catch (e) {
        console.error('[GET /captacion] fatal:', e.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// GET /api/oportunidades/sin-expediente — candidatas para abrir un expediente.
//
// El modal "Nuevo expediente" NO puede filtrar por estado ACEPTADA: aceptar una
// oportunidad YA crea su expediente (`PUT /:id/estado` llama a createExpediente),
// y un expediente existente fuerza a su vez el estado ACEPTADA. Así que
// "ACEPTADA y sin expediente" es un conjunto estructuralmente vacío y la lista
// salía siempre en blanco. Lo que hay que ofrecer es justo lo contrario: las que
// AÚN no tienen expediente, sea cual sea su estado — crear el expediente es
// precisamente lo que las acepta.
//
// Proyección ligera (regla 22): con `datos_calculo` entero son ~26 MB y la
// consulta tarda tanto que el front se queda mirando "Cargando datos...".
const ESTADOS_NO_CANDIDATOS = ['RECHAZADA'];

router.get('/sin-expediente', staffOnly, async (req, res) => {
    try {
        const [{ data, error }, { data: conExp, error: expErr }] = await Promise.all([
            supabase
                .from('oportunidades')
                .select(`id, id_oportunidad, referencia_cliente, ficha, cliente_id, updated_at,
                         estado:datos_calculo->>estado,
                         origen:datos_calculo->>origen,
                         is_reforma:datos_calculo->>isReforma,
                         hibridacion:datos_calculo->>hibridacion,
                         direccion:datos_calculo->inputs->>direccion`)
                .order('updated_at', { ascending: false }),
            supabase.from('expedientes').select('oportunidad_id')
        ]);

        if (error)  return res.status(500).json({ error: error.message });
        if (expErr) return res.status(500).json({ error: expErr.message });

        const ocupadas = new Set((conExp || []).map(e => e.oportunidad_id).filter(Boolean));

        const candidatas = (data || [])
            // Las sintéticas de la migración desde XML ya nacen con su expediente.
            .filter(o => o.origen !== 'migracion_xml')
            .filter(o => !ESTADOS_NO_CANDIDATOS.includes(o.estado))
            .filter(o => !ocupadas.has(o.id))
            .map(o => ({
                id: o.id,
                id_oportunidad: o.id_oportunidad,
                referencia_cliente: o.referencia_cliente,
                ficha: o.ficha,
                cliente_id: o.cliente_id,
                direccion: o.direccion || null,
                // Misma forma anidada que espera el modal para el correlativo.
                datos_calculo: {
                    estado: o.estado,
                    isReforma: o.is_reforma === 'true',
                    hibridacion: o.hibridacion === 'true'
                }
            }));

        res.status(200).json(candidatas);
    } catch (e) {
        console.error('[GET /sin-expediente] fatal:', e.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// ─── Versiones de la PROPUESTA ────────────────────────────────────────────────
// Fuente única: services/propuestaVersiones.js. Ver allí por qué la versión sube
// al ENVIAR y no al guardar, y por qué en BD solo van metadatos y el enlace.

const propuestaVersiones = require('../services/propuestaVersiones');
const { partnerDePropuesta } = require('../utils/solicitudesPartner');
// Envíos PROGRAMADOS: el mismo recorrido, a la hora elegida y con el ordenador
// de quien lo programó apagado. Ver services/propuestaProgramada.js.
const propuestaProgramada = require('../services/propuestaProgramada');

// ─── Guard mixto: sesión O clave interna ──────────────────────────────────────
// El despachador de propuestas programadas delega en ESTAS mismas rutas (igual
// que `routes/acciones.js` con `notify-certificador`): así el número de versión,
// el PDF archivado, el movimiento de la carpeta de Drive y la línea del
// historial son los mismos que si lo hubieras enviado a mano. Marca
// `req.internalCall` para que el nombre del usuario venga del cuerpo — el que
// programó el envío, no "Sistema".
const internalKeyOrAuth = (req, res, next) => {
    const key = req.headers['x-internal-key'];
    if (key && process.env.INTERNAL_API_KEY && key === process.env.INTERNAL_API_KEY) {
        req.internalCall = true;
        return next();
    }
    return enforceAuth(req, res, next);
};

const nombreUsuario = (req) => req.user
    ? (req.user.esRobot ? 'CLAUDE' : req.user.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR' : (req.user.acronimo || req.user.razon_social || 'PARTNER'))
    : ((req.internalCall && req.body?.usuario) ? String(req.body.usuario) : 'Sistema');

// Carga la oportunidad con lo justo. NUNCA `datos_calculo` entero en un listado
// (regla 22), pero aquí es UNA fila y hace falta el histórico + la carpeta.
async function cargarParaVersion(idLegible) {
    const { data, error } = await supabase
        .from('oportunidades')
        .select('id, id_oportunidad, prescriptor_id, datos_calculo')
        .eq('id_oportunidad', idLegible)
        .maybeSingle();
    if (error || !data) return null;
    return data;
}

// Una línea en el historial de la oportunidad. Se RELEE `datos_calculo` justo
// antes de escribir: entre que se cargó y aquí puede haberse sellado una versión
// por RPC, y un read-modify-write con la copia vieja se la llevaría por delante.
async function anotarHistorial(oportunidadUuid, texto, usuario) {
    const { data } = await supabase
        .from('oportunidades').select('datos_calculo').eq('id', oportunidadUuid).maybeSingle();
    const dc = data?.datos_calculo || {};
    const hist = dc.historial || [];
    hist.push({
        id: `${Date.now()}_prop_prog`,
        tipo: 'comentario',
        texto,
        fecha: new Date().toISOString(),
        usuario: usuario || 'Sistema',
    });
    await supabase.from('oportunidades')
        .update({ datos_calculo: { ...dc, historial: hist } })
        .eq('id', oportunidadUuid);
}

// GET /api/oportunidades/:id/propuesta/versiones
// Lo pide el popup de envío ANTES de mandar nada: con esto avisa de que ya se
// envió una v1 y sabe qué marca imprimir en el documento.
router.get('/:id/propuesta/versiones', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        const versiones = propuestaVersiones.listar(op.datos_calculo);
        res.json({
            versiones,
            siguiente: propuestaVersiones.siguienteVersion(op.datos_calculo),
            vigente: propuestaVersiones.vigente(op.datos_calculo),
            // Lo PROGRAMADO viaja en la misma respuesta: el popup ya la pide al
            // abrirse, y un envío programado que no se ve al volver a entrar es
            // uno que se manda otra vez a mano sin saberlo.
            programadas: await propuestaProgramada.listar(op.id),
            // Si el despachador está apagado (LOCAL), hay que DECIRLO: si no, se
            // programa, no pasa nada a su hora y parece roto.
            despachadorActivo: propuestaProgramada.activo(),
        });
    } catch (e) {
        console.error('[GET /:id/propuesta/versiones]', e.message);
        res.status(500).json({ error: 'Error del servidor.', message: e.message });
    }
});

// POST /api/oportunidades/:id/propuesta/version
// Reserva número, rasteriza el PDF, lo archiva en "0. PROPUESTAS" y DEVUELVE el
// PDF para que lo manden los canales. Se llama ANTES de enviar a propósito: lo
// que se archiva tiene que ser byte a byte lo que recibe el cliente.
router.post('/:id/propuesta/version', internalKeyOrAuth, suyaSiPartner, async (req, res) => {
    try {
        const { html, htmlWeb, marcarEnviada, destinatarios, canales, versionImpresa, result, inputs, bonoDistintoConfirmado } = req.body || {};
        if (!html) return res.status(400).json({ error: 'Falta el HTML de la propuesta.' });

        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        // Para qué instalador se hace esta versión (varios pueden pedir la misma
        // obra): el elegido en la calculadora o, si no, el de la oportunidad.
        const partnerId = partnerDePropuesta(inputs, op.prescriptor_id);
        let partner = null;
        if (partnerId) {
            const { data: p } = await supabase.from('prescriptores')
                .select('acronimo, razon_social').eq('id_empresa', partnerId).maybeSingle();
            partner = { id: partnerId, nombre: p?.acronimo || p?.razon_social || null };
        }

        const out = await propuestaVersiones.registrarEnvio({
            oportunidad: op,
            html,
            destinatarios: Array.isArray(destinatarios) ? destinatarios : [],
            canales: Array.isArray(canales) ? canales : [],
            usuario: nombreUsuario(req),
            versionImpresa: Number(versionImpresa) || null,
            result, inputs,
            partner,
            bonoDistintoConfirmado: bonoDistintoConfirmado === true,
        });

        // ENTREGA POR ENLACE (copiar el enlace de aceptación). Sin mensaje que
        // mandar, nadie pasa por `send-proposal` — que es quien archiva
        // `html_propuesta`, la vista web que sirve ese enlace. Sin esto, el
        // enlace que le pasas al cliente responde "Vista no disponible", o le
        // enseña la propuesta de un envío anterior, que es peor.
        //
        // El ESTADO no se toca aquí: lo cambia `PATCH /:id/estado`, que además
        // mueve la carpeta de Drive (regla 2). Duplicar el UPDATE dejaría la
        // carpeta en "01. OPORTUNIDADES" con la propuesta ya entregada.
        if (marcarEnviada && htmlWeb) {
            const { data: fresca } = await supabase
                .from('oportunidades').select('datos_calculo').eq('id', op.id).maybeSingle();
            const base = fresca?.datos_calculo || op.datos_calculo || {};
            await supabase.from('oportunidades')
                .update({ datos_calculo: { ...base, html_propuesta: htmlWeb } })
                .eq('id', op.id);
        }

        res.json({ success: true, ...out });
    } catch (e) {
        if (e.code === 'BONO_DISTINTO') {
            return res.status(409).json({ error: e.message, message: e.message, code: e.code, diferencias: e.diferencias || [] });
        }
        console.error('[POST /:id/propuesta/version]', e.message);
        res.status(500).json({ error: 'No se pudo registrar la versión de la propuesta.', message: e.message });
    }
});

// PATCH /api/oportunidades/:id/propuesta/version/:v
// Sella el resultado real del envío (a quién llegó y por dónde) y deja la
// entrada legible en el historial. Se llama al TERMINAR de enviar: hasta
// entonces no se sabe qué canal falló.
router.patch('/:id/propuesta/version/:v', internalKeyOrAuth, suyaSiPartner, async (req, res) => {
    try {
        const { envios, cambios } = req.body || {};
        const v = Number(req.params.v);
        if (!v) return res.status(400).json({ error: 'Versión no válida.' });

        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const lista = Array.isArray(envios) ? envios : [];
        await propuestaVersiones.merge(op.id, v, { envios: lista });

        // Entrada de historial: quién recibió qué versión y por dónde. Antes el
        // historial solo decía "ENVIADA", sin destinatario ni canal, así que no
        // servía para reconstruir la conversación con el cliente.
        const ok = lista.filter(e => e.status === 'ok' || e.ok);
        if (ok.length) {
            const dest = [...new Set(ok.map(e => e.text || e.destinatario).filter(Boolean))].join(', ');
            const canalesOk = [...new Set(ok.map(e => e.channel || e.canal).filter(Boolean))];
            const cana = canalesOk.join(' + ');
            // La entrega por ENLACE no es un envío y no puede contarse como tal:
            // no sabemos si llegó ni a quién se lo pasó. Se dice lo que de verdad
            // consta — que se copió el enlace — para que quien lea el historial
            // dentro de tres meses no busque un correo que nunca existió.
            const soloEnlace = canalesOk.length === 1 && canalesOk[0] === 'enlace';
            const texto = (soloEnlace
                ? `🔗 Propuesta v${v} entregada por enlace (copiado para pasárselo al cliente a mano)`
                : `📄 Propuesta v${v} enviada por ${cana || 'email'} a ${dest || 'destinatario'}`)
                + (cambios ? ` · Cambios respecto a la anterior: ${cambios}` : '');
            const dc = op.datos_calculo || {};
            const hist = dc.historial || [];
            hist.push({
                id: `${Date.now()}_propuesta_v${v}`,
                tipo: 'comentario',
                texto,
                fecha: new Date().toISOString(),
                usuario: nombreUsuario(req),
            });
            // El MERGE de la versión ya escribió por RPC; aquí solo se toca
            // `historial`, y se relee para no pisar lo que acaba de sellarse.
            const { data: fresca } = await supabase
                .from('oportunidades').select('datos_calculo').eq('id', op.id).maybeSingle();
            const base = fresca?.datos_calculo || dc;
            await supabase.from('oportunidades')
                .update({ datos_calculo: { ...base, historial: hist } })
                .eq('id', op.id);
        }

        res.json({ success: true });
    } catch (e) {
        console.error('[PATCH /:id/propuesta/version/:v]', e.message);
        res.status(500).json({ error: 'Error del servidor.', message: e.message });
    }
});

// POST /api/oportunidades/:id/propuesta/borrador
// El botón "Guardar en Drive" de la vista previa. NO consume número de versión:
// el contador tiene que seguir significando "lo que ha visto el cliente".
// Se reemplaza a sí mismo (antes cada pulsación dejaba otra copia con el mismo
// nombre, y Drive lo permite: quedaban PDFs indistinguibles en la carpeta).
router.post('/:id/propuesta/borrador', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { html } = req.body || {};
        if (!html) return res.status(400).json({ error: 'Falta el HTML de la propuesta.' });

        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const archivo = await propuestaVersiones.guardarBorrador({ oportunidad: op, html });
        if (!archivo) return res.status(500).json({ error: 'No se pudo guardar el borrador en Drive.' });
        res.json({ success: true, ...archivo, subcarpeta: propuestaVersiones.SUBCARPETA });
    } catch (e) {
        console.error('[POST /:id/propuesta/borrador]', e.message);
        res.status(500).json({ error: 'No se pudo guardar el borrador en Drive.', message: e.message });
    }
});

// ─── PROGRAMAR el envío ───────────────────────────────────────────────────────
// POST /api/oportunidades/:id/propuesta/programar
// Guarda el plan YA DECIDIDO en el popup (grupos, mensajes por persona, canales)
// junto al documento tal y como se revisó. A su hora, el despachador lo replica
// contra estas mismas rutas. Aquí no se envía nada.
router.post('/:id/propuesta/programar', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { enviarAt, plan, html, htmlEmail } = req.body || {};
        if (!html) return res.status(400).json({ error: 'Falta el documento de la propuesta.' });

        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const usuario = nombreUsuario(req);
        const fila = await propuestaProgramada.crear({
            oportunidad: op,
            enviarAt,
            plan: { ...(plan || {}), usuario },
            htmlPdf: html,
            htmlEmail: htmlEmail || null,
            usuario,
        });

        // Queda anotado en el historial: dentro de dos semanas, "¿por qué salió
        // esta propuesta un domingo?" tiene que poder contestarse sin abrir la BD.
        try {
            const cuando = new Date(fila.enviar_at).toLocaleString('es-ES', {
                timeZone: 'Europe/Madrid', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit',
            });
            const quien = [...new Set((plan?.destinatarios || []).map(d => d.label).filter(Boolean))].join(', ');
            await anotarHistorial(op.id, `⏰ Envío de la propuesta programado para el ${cuando}${quien ? ` — a ${quien}` : ''}`, usuario);
        } catch (e) { /* el aviso del historial no puede tumbar la programación */ }

        res.json({ success: true, programada: fila, despachadorActivo: propuestaProgramada.activo() });
    } catch (e) {
        console.error('[POST /:id/propuesta/programar]', e.message);
        res.status(e.status || 500).json({ error: e.message });
    }
});

// GET /api/oportunidades/:id/propuesta/programadas
router.get('/:id/propuesta/programadas', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        res.json({
            programadas: await propuestaProgramada.listar(op.id),
            despachadorActivo: propuestaProgramada.activo(),
        });
    } catch (e) {
        res.status(500).json({ error: 'Error del servidor.', message: e.message });
    }
});

// DELETE /api/oportunidades/:id/propuesta/programada/:progId
// Retirar lo programado. Solo mientras siga PENDIENTE: una que ya está
// ENVIANDO tiene el PDF rasterizándose y puede haber salido — decir que se ha
// cancelado algo que ya viajó es peor que no poder cancelarlo.
router.delete('/:id/propuesta/programada/:progId', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const op = await cargarParaVersion(req.params.id);
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const usuario = nombreUsuario(req);
        const fila = await propuestaProgramada.cancelar(req.params.progId, {
            usuario, motivo: req.body?.motivo || 'Cancelada a mano',
        });
        if (!fila) return res.status(409).json({ error: 'Ese envío ya no estaba pendiente (se ha enviado o ya estaba cancelado).' });

        try {
            const cuando = new Date(fila.enviar_at).toLocaleString('es-ES', {
                timeZone: 'Europe/Madrid', day: '2-digit', month: 'long', hour: '2-digit', minute: '2-digit',
            });
            await anotarHistorial(op.id, `🚫 Envío programado de la propuesta CANCELADO (estaba previsto para el ${cuando})`, usuario);
        } catch (e) { /* no romper la cancelación por el historial */ }

        res.json({ success: true, programada: fila });
    } catch (e) {
        console.error('[DELETE /:id/propuesta/programada]', e.message);
        res.status(500).json({ error: e.message });
    }
});

// Añadir un comentario (POST /api/oportunidades/:id/comentarios)
router.post('/:id/comentarios', internalKeyOrAuth, suyaSiPartner, async (req, res) => {
    const { id } = req.params;
    try {
        const body = normalizeData(req.body);
        const { comentario } = body;
        if (!comentario) return res.status(400).json({ error: 'Comentario vacío.' });
        
        const { data: op, error: getErr } = await supabase.from('oportunidades').select('datos_calculo').eq('id_oportunidad', id).single();
        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const dc = op.datos_calculo || {};
        const hist = dc.historial || [];
        
        const usuarioName = nombreUsuario(req);

        hist.push({
            id: Date.now().toString() + '_comment',
            tipo: 'comentario',
            texto: comentario,
            fecha: new Date().toISOString(),
            usuario: usuarioName
        });
        dc.historial = hist;

        const { data: upData, error: upErr } = await supabase.from('oportunidades').update({ datos_calculo: dc }).eq('id_oportunidad', id).select();
        if (upErr) return res.status(500).json({ error: 'Error al guardar.', details: upErr.message });

        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)) });
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.', details: error.message });
    }
});

// Actualizar estado (PATCH /api/oportunidades/:id/estado)
router.patch('/:id/estado', internalKeyOrAuth, suyaSiPartner, async (req, res) => {
    const { id } = req.params;
    const { nuevo_estado } = req.body;
    try {
        const { data: op, error: getErr } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, cliente_id, prescriptor_id, instalador_asociado_id, datos_calculo, referencia_cliente')
            .eq('id_oportunidad', id)
            .single();

        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const dc = op.datos_calculo || {};
        
        const usuarioName = nombreUsuario(req);

        const prevEstado = dc.estado || 'BORRADOR';

        // Lo pide un ENVÍO de la propuesta (`porEnvio`), no el desplegable: desde
        // 2026-10-14 cualquier envío que salga bien la pasa a ENVIADA, también
        // uno solo al instalador. Un reenvío NO puede hacerla retroceder: si ya
        // está enviada, pre-aceptada o aceptada, se queda como está.
        if (req.body?.porEnvio && nuevo_estado === 'ENVIADA'
            && ['ENVIADA', 'PRE-ACEPTADO', 'ACEPTADA'].includes(prevEstado)) {
            return res.json({ success: true, sinCambios: true, estado: prevEstado });
        }

        // --- GENERACIÓN BAJO DEMANDA si no existe carpeta ---
        let folderId = dc.drive_folder_id;
        if (!folderId && nuevo_estado !== 'PTE ENVIAR') {
            console.log(`[StatusUpdate] Oportunidad ${id} sin carpeta. Generando ahora...`);
            const driveResult = await driveService.setupOpportunityFolder(id, op.referencia_cliente);
            if (driveResult) {
                folderId = driveResult.id;
                dc.drive_folder_id = folderId;
                dc.drive_folder_link = driveResult.link;
                console.log(`[StatusUpdate] ✅ Carpeta generada bajo demanda: ${folderId}`);
            }
        }
        // ----------------------------------------------------

        dc.estado = nuevo_estado;
        const hist = dc.historial || [];
        hist.push({
            id: Date.now().toString() + '_status',
            estado: nuevo_estado,
            fecha: new Date().toISOString(),
            usuario: usuarioName
        });
        dc.historial = hist;

        // --- LÓGICA ESPECIAL PARA ACEPTACIÓN ---
        // IMPORTANTE: createExpediente se llama ANTES de guardar el estado en la BD.
        // Si falla, el estado NO se guarda y el frontend recibe el error (sin silencio).
        let numeroExpediente = null;
        if (nuevo_estado === 'ACEPTADA' && prevEstado !== 'ACEPTADA') {
            console.log(`[StatusUpdate] Nueva aceptación OP ${id} — creando expediente...`);
            if (!op.cliente_id) {
                return res.status(400).json({ error: 'No se puede aceptar sin cliente vinculado.' });
            }
            // Sin try/catch: si lanza, el outer handler devuelve 500 al frontend con el mensaje real
            const newExp = await expedienteService.createExpediente(op.id, op.cliente_id);
            numeroExpediente = newExp?.numero_expediente;
            console.log(`[StatusUpdate] ✅ Expediente creado: ${numeroExpediente}`);
        }

        // ── Guardar estado (solo llega aquí si el expediente se creó con éxito) ──
        const { data: upData, error: upErr } = await supabase.from('oportunidades').update({ datos_calculo: dc }).eq('id_oportunidad', id).select();
        if (upErr) return res.status(500).json({ error: 'Error al actualizar.' });

        // --- Automatización de MOVIMIENTO en Drive ---
        // Mapa en services/driveFolders.js: mientras no se envía la propuesta la
        // carpeta se queda en "01. OPORTUNIDADES" (antes 'EN CURSO' la mandaba a
        // "04. EN CURSO", que ahora es de expedientes en marcha), enviada → "02.
        // SIMULACION ENVIADA" y aceptada → "03. ACEPTADO".
        // Si la oportunidad YA tiene expediente, manda el estado del EXPEDIENTE (o su
        // lote): tocar aquí el estado de la oportunidad no puede arrastrar de vuelta a
        // "03. ACEPTADO" la carpeta de un expediente que ya está en DOC. COMPLETA.
        if (folderId) {
            console.log(`[StatusUpdate] Detectada carpeta Drive vinculada (${folderId}). Procesando automovimiento...`);
            setImmediate(async () => {
                try {
                    const { data: expExistente } = await supabase
                        .from('expedientes').select('id').eq('oportunidad_id', op.id).maybeSingle();
                    if (expExistente) {
                        await syncExpedienteFolder(expExistente.id, { motivo: 'estado de la oportunidad' });
                    } else {
                        await syncOportunidadFolder(folderId, nuevo_estado, { ref: id });
                    }
                } catch (err) {
                    console.error('[StatusUpdate] Error fatal moviendo carpeta:', err.message);
                }
            });
        } else {
            console.warn(`[StatusUpdate] La oportunidad ${id} no tiene una carpeta de Drive vinculada. No se puede mover.`);
        }
        // ----------------------------------------------

        // ── Notificaciones de aceptación (no-bloqueantes) ─────────────────────
        if (nuevo_estado === 'ACEPTADA' && prevEstado !== 'ACEPTADA' && numeroExpediente) {
            (async () => {
                try {
                    const [clientRes, instRes] = await Promise.all([
                        supabase.from('clientes').select('*').eq('id_cliente', op.cliente_id).maybeSingle(),
                        supabase.from('prescriptores').select('razon_social, acronimo').eq('id_empresa', op.instalador_asociado_id || op.prescriptor_id).maybeSingle()
                    ]);
                    const client = clientRes.data;
                    const inst = instRes.data;
                    const address = dc.inputs?.direccion || 'No especificada';
                    const installerName = inst ? (inst.acronimo || inst.razon_social) : 'No asignado';
                    const usuarioName = req.user
                        ? (req.user.acronimo || req.user.razon_social || req.user.email || 'SISTEMA')
                        : nombreUsuario(req);
                    const notesList = dc.historial?.filter(h => h.tipo === 'comentario') || [];
                    let notesStr = notesList.length > 0 ? notesList.map(n => `- ${n.texto} (${n.usuario})`).join('\n') : '';
                    if (client?.notas) notesStr = `[NOTA CLIENTE]: ${client.notas}\n` + (notesStr ? `\n[HISTORIAL]:\n${notesStr}` : '');
                    if (!notesStr) notesStr = 'Sin notas adicionales.';
                    const deepLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}?exp=${numeroExpediente}`;
                    // La documentación la revisa el agente también cuando la aceptación
                    // la marca el equipo (services/aceptacionAgente.js): pide lo que
                    // falte o hace el CEE inicial. Aquí no sale acuse al cliente.
                    const agente = await require('../services/aceptacionAgente')
                        .encargarTrasAceptacion(numeroExpediente, { ceeAportado: require('../utils/ceeAportado').clienteAportaCee(dc) });
                    console.log(`[StatusUpdate] Revisión de la documentación por el agente: ${agente.ok ? 'encargada' : `no (${agente.motivo})`}`);
                    const adminMsg =
`*${id} – ACEPTACIÓN DE EXPEDIENTE*

¡Hola BROKERGY!
Se ha marcado como ACEPTADA la oportunidad por *${usuarioName}*:

*Cliente:* ${client?.nombre_razon_social || op.referencia_cliente || 'S/N'} ${client?.apellidos || ''}
*Expediente:* ${numeroExpediente}
*Instalador:* ${installerName}${agente.ok ? '\n🤖 La documentación la revisa Claude: pedirá lo que falte o hará el CEE inicial.' : ''}

*NOTAS:*
${notesStr}

🔗 *Acceso Directo:* ${deepLink}

¡Muchas gracias!
*BROKERGY — Ingeniería Energética*`;
                    whatsappService.sendText(process.env.WHATSAPP_ADMIN_CHAT || '34623926179', adminMsg)
                        .catch(e => console.warn('[StatusUpdate] WhatsApp Admin error:', e.message));
                    emailService.sendAdminNotificationEmail({
                        numeroExpediente,
                        clientName: `${client?.nombre_razon_social || op.referencia_cliente || 'S/N'} ${client?.apellidos || ''}`.trim(),
                        address,
                        distributorName: usuarioName,
                        installerName,
                        notes: notesStr,
                        expedienteId: numeroExpediente
                    }).catch(e => console.warn('[StatusUpdate] Email Admin error:', e.message));
                } catch (notifyErr) {
                    console.warn('[StatusUpdate] Error en notificaciones post-aceptación:', notifyErr.message);
                }
            })();
        }

        // El estado de la propuesta cambia la etiqueta de su chat (apagado salvo WA_AUTO_SYNC).
        if (op.cliente_id) require('../services/whatsappAutoSync').programarCliente(op.cliente_id, `oportunidad ${nuevo_estado}`);
        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)), numeroExpediente });
    } catch (error) {
        console.error('[StatusUpdate] Error:', error.message);
        res.status(500).json({ error: error.message || 'Error del servidor.' });
    }
});

// Asignar Prescriptor (PATCH /api/oportunidades/:id/asignar)
router.patch('/:id/asignar', staffOnly, async (req, res) => {
    const { id } = req.params;
    const { prescriptor_id, prescriptor_name } = req.body;
    try {
        const updateData = {
            prescriptor_id: prescriptor_id || null,
            prescriptor: prescriptor_name || 'BROKERGY'
        };
        // El comercial asignado es una persona del partner: si cambia el partner, se
        // quita (si no, quedaría apuntando a alguien de otra empresa).
        const { data: prev, error: prevErr } = await supabase.from('oportunidades')
            .select('prescriptor_id').eq('id_oportunidad', id).maybeSingle();
        if (prevErr) return res.status(503).json({ error: 'No se ha podido leer la oportunidad.' });
        if (prev && String(prev.prescriptor_id || '') !== String(updateData.prescriptor_id || '')) {
            updateData.comercial_contacto_id = null;
        }

        const { data: upData, error: upErr } = await supabase
            .from('oportunidades')
            .update(updateData)
            .eq('id_oportunidad', id)
            .select();

        if (upErr) return res.status(500).json({ error: 'Error al asignar prescriptor.', details: upErr.message });
        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)) });
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// ─── El COMERCIAL de una oportunidad (GET/PUT /api/oportunidades/:id/comercial) ──
//
// REGLA — a QUIÉN de la empresa del partner le llegan los avisos COMERCIALES de
// ESTA obra (y de su expediente). Es una de las personas de su ficha
// (`contactos_notificacion`, por su id estable `ct_…`). Lo marcan el equipo
// interno y el propio partner desde su sesión; un partner solo elige entre las
// personas de SU empresa. Sin marca, o si la persona ya no está en la ficha, el
// reparto por roles de siempre (regla 44). Se guarda AL MOMENTO, como el
// comisionista: el guardado de la calculadora no toca esta columna.
async function cargarComercialDeOportunidad(req) {
    const id = String(req.params.id || '');
    let q = supabase.from('oportunidades')
        .select('id, id_oportunidad, prescriptor_id, instalador_asociado_id, comercial_contacto_id');
    q = UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id);
    const { data: ops, error } = await q.limit(1);
    if (error) return { status: 503 };
    const op = ops?.[0];
    if (!op) return { status: 404 };
    const empresaId = op.prescriptor_id || op.instalador_asociado_id || null;
    // El partner solo ve y elige personas de SU empresa.
    const propia = veTodo(req) || (!!empresaId && empresaId === req.user?.prescriptor_id);
    if (!empresaId || !propia) return { op, partner: null, personas: [], propia };
    const { data: p, error: pErr } = await supabase.from('prescriptores')
        .select(`id_empresa, ${PARTNER_CONTACT_FIELDS}`)
        .eq('id_empresa', empresaId).maybeSingle();
    if (pErr) return { status: 503 };
    if (!p) return { op, partner: null, personas: [], propia };
    return {
        op, propia,
        partner: { id: p.id_empresa, nombre: p.acronimo || p.razon_social || '' },
        personas: personasDelPartner(p),
    };
}

router.get('/:id/comercial', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const r = await cargarComercialDeOportunidad(req);
        if (r.status === 503) return res.status(503).json({ error: 'No se ha podido leer la oportunidad. Vuelve a intentarlo.' });
        if (r.status === 404) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        const marcado = r.op.comercial_contacto_id || null;
        res.json({
            comercial_contacto_id: marcado,
            // La marca solo vale si la persona sigue en la ficha.
            vigente: !!marcado && r.personas.some(p => p.id === marcado),
            partner: r.partner,
            personas: r.personas,
            puede_editar: r.propia && r.personas.length > 0,
        });
    } catch (e) {
        console.error('[comercial GET]', e.message);
        res.status(503).json({ error: 'No se ha podido leer la oportunidad. Vuelve a intentarlo.' });
    }
});

router.put('/:id/comercial', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const pedido = req.body?.comercial_contacto_id;
        const nuevo = pedido === null || pedido === '' || pedido === undefined ? null : String(pedido);
        const r = await cargarComercialDeOportunidad(req);
        if (r.status === 503) return res.status(503).json({ error: 'No se ha podido leer la oportunidad. Vuelve a intentarlo.' });
        if (r.status === 404) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        if (!r.propia) return res.status(403).json({ error: 'El comercial lo elige la empresa de la que cuelga la oportunidad.' });
        if (nuevo && !r.personas.some(p => p.id === nuevo)) {
            return res.status(400).json({ error: 'Esa persona no está en la ficha del partner.' });
        }
        if ((r.op.comercial_contacto_id || null) === nuevo) {
            return res.json({ success: true, comercial_contacto_id: nuevo, sin_cambios: true });
        }
        const { error: upErr } = await supabase.from('oportunidades')
            .update({ comercial_contacto_id: nuevo })
            .eq('id', r.op.id);
        if (upErr) return res.status(500).json({ error: 'No se ha podido guardar el comercial.' });

        // Queda en el historial quién lo cambió (best-effort: no deshace el cambio).
        try {
            const persona = r.personas.find(p => p.id === nuevo);
            const quien = nombreUsuario(req);
            await anotarHistorial(r.op.id, persona
                ? `Comercial de la obra: ${persona.nombre}. Los avisos comerciales le llegan solo a esta persona.`
                : 'Comercial de la obra quitado: los avisos vuelven al reparto por roles de la ficha.', quien);
        } catch (_) { /* el historial no es imprescindible */ }

        res.json({ success: true, comercial_contacto_id: nuevo });
    } catch (e) {
        console.error('[comercial PUT]', e.message);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Actualizar cod_cliente_interno (PATCH /api/oportunidades/:id/cod-cliente)
router.patch('/:id/cod-cliente', enforceAuth, suyaSiPartner, async (req, res) => {
    const { id } = req.params;
    const { cod_cliente_interno } = req.body;
    try {
        const { data: op, error: getErr } = await supabase
            .from('oportunidades')
            .select('datos_calculo')
            .eq('id_oportunidad', id)
            .single();
        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const newDatos = { ...(op.datos_calculo || {}), cod_cliente_interno: cod_cliente_interno || '' };
        const { error: updErr } = await supabase
            .from('oportunidades')
            .update({ datos_calculo: newDatos })
            .eq('id_oportunidad', id);
        if (updErr) return res.status(500).json({ error: updErr.message });

        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// ─── Cambiar la FICHA de una oportunidad (PATCH /api/oportunidades/:id/ficha) ──
//
// Reclasificar una oportunidad que YA está guardada, sin volver a calcularla ni
// esperar a que el cliente la acepte. Hasta ahora la ficha del terciario solo se
// podía declarar desde "cambiar tipo de actuación" DENTRO del expediente, que no
// existe hasta que se acepta la propuesta.
//
// REGLA — se toca `ficha` y los INPUTS que la sostienen, no solo la etiqueta. La
// ficha se DEDUCE de `sector` + `hibridacion` + `isReforma` (detectPrograma): si
// solo se escribiera la columna, el primer reguardado desde la calculadora la
// devolvería a lo que dijeran los inputs. Se dejan coherentes las dos cosas.
//
// REGLA — el ID de la oportunidad NO se renombra. `{YY}{FICHA}_OP{N}` es su
// identidad y hay documentos, carpetas de Drive y mensajes enviados que la citan;
// el número del EXPEDIENTE, que es el que viaja al verificador, sí se genera con
// la ficha correcta cuando se acepte. Es el mismo criterio que ya aplica el
// guardado ("PRESERVANDO ID").
//
// Solo ADMIN: cambiar la ficha cambia el ahorro, y con él el bono del cliente.
router.patch('/:id/ficha', requireAuth, adminOnly, async (req, res) => {
    const { id } = req.params;
    const ficha = String(req.body?.ficha || '').toUpperCase();
    if (!FICHAS.includes(ficha)) {
        return res.status(400).json({ error: `Ficha inválida (debe ser una de: ${FICHAS.join(', ')}).` });
    }
    try {
        const { data: op, error: getErr } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, ficha, datos_calculo')
            .eq('id_oportunidad', id)
            .single();
        if (getErr || !op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const dc = { ...(op.datos_calculo || {}) };
        const inputs = { ...(dc.inputs || {}) };

        // Los inputs que sostienen la ficha, dejados coherentes con ella.
        inputs.sector = ficha.startsWith('TER') ? 'terciario' : 'residencial';
        inputs.hibridacion = ficha === 'RES093' || ficha === 'TER173';
        inputs.isReforma = ficha === 'RES080';
        if (ficha === 'RES080') {
            if (!inputs.reformaType || inputs.reformaType === 'none') inputs.reformaType = 'onlyReforma';
        } else {
            inputs.reformaType = 'none';
        }
        dc.inputs = inputs;

        const { error: updErr } = await supabase
            .from('oportunidades')
            .update({ ficha, datos_calculo: dc })
            .eq('id_oportunidad', id);
        if (updErr) return res.status(500).json({ error: updErr.message });

        console.log(`[Oportunidades] Ficha de ${id}: ${op.ficha || '—'} → ${ficha}`);
        res.json({ success: true, ficha, anterior: op.ficha || null });
    } catch (err) {
        console.error('[Oportunidades] Error al cambiar la ficha:', err);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Vincular cliente existente (PATCH /api/oportunidades/:id/vincular-cliente)
router.patch('/:id/vincular-cliente', enforceAuth, suyaSiPartner, async (req, res) => {
    const { id } = req.params;
    const { cliente_id } = req.body;
    try {
        if (!cliente_id) return res.status(400).json({ error: 'cliente_id requerido.' });
        // Un partner solo vincula un cliente SUYO (de su empresa, dado de alta por
        // él o ya en una oportunidad suya): si no, se le colgaría el de otro.
        if (!(await clienteDelPartner(cliente_id, req))) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const { data: cli, error: cliErr } = await supabase
            .from('clientes')
            .select('id_cliente, nombre_razon_social, apellidos')
            .eq('id_cliente', cliente_id)
            .single();
        if (cliErr || !cli) return res.status(404).json({ error: 'Cliente no encontrado.' });

        const { error: upErr } = await supabase
            .from('oportunidades')
            .update({ cliente_id })
            .eq('id_oportunidad', id);
        if (upErr) return res.status(500).json({ error: upErr.message });

        res.json({ success: true, cliente: cli });
    } catch (err) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Borrar historial completo (DELETE /api/oportunidades/:id/historial)
router.delete('/:id/historial', adminOnly, async (req, res) => {
    const { id } = req.params;
    try {
        const { data: op, error: getErr } = await supabase.from('oportunidades').select('datos_calculo').eq('id_oportunidad', id).single();
        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const dc = op.datos_calculo || {};
        dc.historial = [];
        const { data: upData, error: upErr } = await supabase.from('oportunidades').update({ datos_calculo: dc }).eq('id_oportunidad', id).select();
        if (upErr) return res.status(500).json({ error: 'Error al borrar.' });
        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)) });
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Borrar entrada específica (DELETE /api/oportunidades/:id/historial/:entryId)
router.delete('/:id/historial/:entryId', adminOnly, async (req, res) => {
    const { id, entryId } = req.params;
    try {
        const { data: op, error: getErr } = await supabase.from('oportunidades').select('datos_calculo').eq('id_oportunidad', id).single();
        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const dc = op.datos_calculo || {};
        const hist = dc.historial || [];
        dc.historial = hist.filter(h => h.id !== entryId);

        const { data: upData, error: upErr } = await supabase.from('oportunidades').update({ datos_calculo: dc }).eq('id_oportunidad', id).select();
        if (upErr) return res.status(500).json({ error: 'Error al borrar.' });
        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)) });
    } catch (error) {
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// Actualizar entrada específica (PUT /api/oportunidades/:id/historial/:entryId)
router.put('/:id/historial/:entryId', enforceAuth, async (req, res) => {
    const { id, entryId } = req.params;
    const { texto } = req.body;

    // Solo ADMIN puede editar notas (consistencia con expedientes)
    if (req.user?.rol_nombre !== 'ADMIN') {
        return res.status(403).json({ error: 'No tienes permisos para editar notas.' });
    }

    try {
        const { data: op, error: getErr } = await supabase.from('oportunidades').select('datos_calculo').eq('id_oportunidad', id).single();
        if (getErr || !op) return res.status(404).json({ error: 'No encontrada.' });

        const dc = op.datos_calculo || {};
        const hist = dc.historial || [];
        
        const entryIndex = hist.findIndex(h => h.id === entryId);
        if (entryIndex === -1) return res.status(404).json({ error: 'Entrada no encontrada.' });

        // Solo permitimos editar si es de tipo comentario
        if (hist[entryIndex].tipo !== 'comentario') {
            return res.status(400).json({ error: 'Solo se pueden editar notas manuales.' });
        }

        hist[entryIndex].texto = texto;
        hist[entryIndex].updated_at = new Date().toISOString();
        dc.historial = hist;

        const { data: upData, error: upErr } = await supabase.from('oportunidades').update({ datos_calculo: dc }).eq('id_oportunidad', id).select();
        if (upErr) return res.status(500).json({ error: 'Error al actualizar.' });
        
        res.status(200).json({ success: true, data: sinCiegaParaPartner(upData[0], isStaff(req)) });
    } catch (error) {
        console.error('Error PUT /historial/:entryId:', error);
        res.status(500).json({ error: 'Error del servidor.' });
    }
});

// 4. RUTAS GENÉRICAS (Al final)

// Obtener una (GET /api/oportunidades/:id)
// Acepta tanto id_oportunidad (ej. 26RES060_OP90) como ref_catastral (20 chars).
// Si hay varias coincidencias por RC (varios LEAD para la misma vivienda),
// devuelve la MÁS RECIENTE — nunca 500 por duplicados.
router.get('/:id', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;
        if (!id) return res.status(400).json({ error: 'ID requerido' });
        console.log(`[Backend] Buscando oportunidad por ID o RC: ${id}`);

        // 1. Intento por id_oportunidad
        // Un partner solo encuentra LO SUYO, por número y por referencia catastral:
        // la calculadora pregunta por la RC para avisar de "ya hay una oportunidad de
        // esta vivienda", y con la de OTRO partner le enseñaba sus datos.
        const byId = await soloLoSuyo(supabase
            .from('oportunidades')
            .select('*')
            .eq('id_oportunidad', id), req)
            .order('created_at', { ascending: false })
            .limit(1);

        if (byId.error) {
            console.error('[Backend] Error en búsqueda por id_oportunidad:', byId.error);
        }
        if (byId.data && byId.data.length > 0) {
            const found = sinCiegaParaPartner(byId.data[0], isStaff(req));
            console.log(`[Backend] Encontrada por id_oportunidad: ${found.id_oportunidad}`);
            return res.status(200).json(isNonAdmin(req) ? capaComisionista(stripPartnerMargin(found), req) : found);
        }

        // 2. Fallback por ref_catastral
        const byRc = await soloLoSuyo(supabase
            .from('oportunidades')
            .select('*')
            .eq('ref_catastral', id), req)
            .order('created_at', { ascending: false })
            .limit(1);

        if (byRc.error) {
            console.error('[Backend] Error en búsqueda por ref_catastral:', byRc.error);
            return res.status(500).json({ error: 'Error consulta.', details: byRc.error.message });
        }
        if (byRc.data && byRc.data.length > 0) {
            const found = sinCiegaParaPartner(byRc.data[0], isStaff(req));
            console.log(`[Backend] Encontrada por ref_catastral: ${found.id_oportunidad}`);
            return res.status(200).json(isNonAdmin(req) ? capaComisionista(stripPartnerMargin(found), req) : found);
        }

        console.log(`[Backend] Oportunidad no encontrada para: ${id}`);
        return res.status(404).json({ error: 'No encontrada.' });
    } catch (error) {
        console.error('[Backend] Error fatal GET /:id:', error);
        res.status(500).json({ error: 'Error servidor.', details: error.message });
    }
});

// ─── GET /api/oportunidades/:id/local-path ────────────────────────────────────
// Solo ADMIN. Reconstruye la ruta LOCAL de Windows (espejo de Google Drive para
// escritorio) de la carpeta de la oportunidad, subiendo por las carpetas padre en
// Drive. El frontend la usa para abrir la carpeta con el protocolo brokergylocal:.
// Misma lógica que expedientes/:id/local-path. Configurable con LOCAL_DRIVE_BASE.
// ─── El CEE A CIEGAS (solo el equipo interno) ────────────────────────────────
// La cifra de un CEE hecho por programa, APARTE de la de la calculadora: no
// cambia nada de lo que se ofrece. La escribe el PC (scripts/cee_ciego.js y el
// vigilante `banco.mjs atender`); aquí solo se lee y se confirma la superficie.
// Diseño: docs/conocimiento/calculo/cee-a-ciegas-diseno-para-la-oportunidad.md
const SELECT_CIEGA = 'id, id_oportunidad, estimacion:datos_calculo->estimacion_ciega, '
    + 'confirmada:datos_calculo->inputs->superficie_confirmada, '
    + 'sup:datos_calculo->inputs->>superficieCalefactable, sup2:datos_calculo->inputs->>superficie, '
    + 'elegidas:datos_calculo->inputs->construcciones_elegidas';

async function filaCiega(id) {
    const q = supabase.from('oportunidades').select(SELECT_CIEGA);
    const { data, error } = await (UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id))
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw Object.assign(new Error('No se ha podido leer la oportunidad.'), { status: 503 });
    return data;
}

router.get('/:id/estimacion-ciega', staffOnly, async (req, res) => {
    try {
        const fila = await filaCiega(String(req.params.id));
        if (!fila) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        res.json({ estimacion: fila.estimacion || null, superficie_confirmada: fila.confirmada || null });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// «✓ Confirmo N m²»: una PERSONA del equipo da por buena la superficie (y las
// construcciones) de la simulación GUARDADA. Se cae sola al cambiar cualquiera de
// las dos (utils/estimacionCiega.js, en el guardado).
router.post('/:id/superficie-confirmada', staffOnly, async (req, res) => {
    try {
        const fila = await filaCiega(String(req.params.id));
        if (!fila) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        const { construccionesClave, superficieSimulada } = await cargarLogicaCiega();
        const inputsBd = { superficieCalefactable: fila.sup, superficie: fila.sup2, construcciones_elegidas: fila.elegidas };
        const m2 = superficieSimulada(inputsBd);
        const construcciones = construccionesClave(inputsBd);
        const pide = Number(req.body?.m2);
        if (!(m2 > 0)) return res.status(409).json({ error: 'La simulación guardada no tiene superficie.' });
        if (!(Math.abs(pide - m2) <= 0.5) || String(req.body?.construcciones ?? '') !== construcciones) {
            return res.status(409).json({ error: `Lo guardado son ${m2} m²: guarda antes la simulación y vuelve a confirmar.` });
        }
        const perfil = req.user?.perfilCompleto || {};
        const por = `${perfil.nombre || ''} ${perfil.apellidos || ''}`.trim() || nombreUsuario(req);
        const confirmada = { m2, construcciones, por, at: new Date().toISOString() };
        const { error } = await supabase.rpc('oportunidad_merge_inputs', { p_id: fila.id, p_patch: { superficie_confirmada: confirmada } });
        if (error) return res.status(503).json({ error: 'No se ha podido guardar la confirmación.' });
        res.json({ superficie_confirmada: confirmada });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// La VÍA del FACTOR MULTIPLICADOR elegida ANTES de aceptar: el conmutador de la
// calculadora (Fran: «la app deberá poder acogerse a este factor multiplicador si
// el cliente cumple»). Escribe `inputs.ruta_fm` —NUNCA `via_fm`, que financialScrub
// borra a quien no es ADMIN (regla 200)— y al aceptar el expediente sale de su
// serie (26RES060FM_N). Solo el equipo interno.
//   · Para ACTIVARLA, la simulación GUARDADA tiene que ser elegible: se recalcula
//     aquí con el motor publicado (lo que el navegador diga no basta).
//   · Con expediente, la vía la dice su NÚMERO y se cambia en su pestaña «Vía FM»
//     (pone o quita el «FM», `cambiarViaFm`): aquí se dice y no se toca.
//   · Apagarla se puede siempre (antes del expediente).
router.post('/:id/ruta-fm', staffOnly, async (req, res) => {
    try {
        const id = String(req.params.id);
        const activar = req.body?.activar === true;
        const q = supabase.from('oportunidades').select('id, id_oportunidad, datos_calculo');
        const { data: op, error } = await (UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id))
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) return res.status(503).json({ error: 'No se ha podido leer la oportunidad.' });
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const { data: exp, error: eErr } = await supabase
            .from('expedientes').select('numero_expediente').eq('oportunidad_id', op.id).maybeSingle();
        if (eErr) return res.status(503).json({ error: 'No se ha podido comprobar si ya es expediente.' });
        if (exp) {
            return res.status(409).json({
                error: `Ya es el expediente ${exp.numero_expediente}: la vía se cambia en su pestaña «Vía FM», que le da el número de la otra serie.`,
            });
        }

        const antes = op.datos_calculo?.inputs?.ruta_fm === true;
        let via = null;
        if (activar) {
            via = await viaFmDe(op.datos_calculo);
            if (!via) return res.status(409).json({ error: 'La simulación guardada no tiene cálculo de la vía FM (faltan la superficie o la demanda). Guárdala y vuelve a probar.' });
            if (via.aplica === false) return res.status(409).json({ error: `No aplica: ${via.no_aplica}.` });
            if (via.elegible === false) return res.status(409).json({ error: `No es elegible: ${via.motivo || 'ver los avisos de la vía FM'}` });
        }
        if (antes !== activar) {
            const { error: mErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: { ruta_fm: activar } });
            if (mErr) return res.status(503).json({ error: 'No se ha podido guardar la vía.' });
            try {
                await anotarHistorial(op.id, activar
                    ? `Vía del FACTOR MULTIPLICADOR elegida (${via?.ficha || 'FM'})${via?.acs ? ' — falta añadir el ACS al presupuesto' : ''}: al aceptar, el expediente se numera en su serie (…FM_N).`
                    : 'Vuelve a la ficha VIGENTE: al aceptar, el expediente se numera en su serie de siempre.', nombreUsuario(req));
            } catch (e) { /* la línea del historial no puede tumbar el cambio */ }
        }
        res.json({ ruta_fm: activar, ...(via ? { ficha: via.ficha, acs: via.acs || null } : {}) });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// ¿La PROPUESTA enseña el FACTOR MULTIPLICADOR? El botón «Factor M.» de la vista
// previa (Fran, 11/11/2026, 26RES060_OP377: «hay casos en los que de momento no lo
// quiera decir […] debe ser un botón previo»). Escribe `inputs.fm_en_propuesta`
// (false = la propuesta no dice nada del FM: ni la línea del bono, ni la hoja 2, ni
// el mensaje aparte). No cambia ninguna cifra ni la vía. Solo el equipo interno,
// que es quien ve el FM. Con la vía FM elegida (`ruta_fm`) no se apaga.
router.post('/:id/fm-en-propuesta', staffOnly, async (req, res) => {
    try {
        const id = String(req.params.id);
        if (typeof req.body?.mostrar !== 'boolean') return res.status(400).json({ error: 'Falta «mostrar» (true/false).' });
        const mostrar = req.body.mostrar;
        const q = supabase.from('oportunidades').select('id, datos_calculo');
        const { data: op, error } = await (UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id))
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) return res.status(503).json({ error: 'No se ha podido leer la oportunidad.' });
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        const ins = op.datos_calculo?.inputs || {};
        if (!mostrar && (ins.ruta_fm === true || ins.ruta_fm === 'true')) {
            return res.status(409).json({ error: 'Va por la vía del factor multiplicador: la propuesta tiene que contarlo. Vuelve antes a la vía vigente.' });
        }
        const antes = ins.fm_en_propuesta !== false;
        if (antes !== mostrar || typeof ins.fm_en_propuesta !== 'boolean') {
            const { error: mErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: { fm_en_propuesta: mostrar } });
            if (mErr) return res.status(503).json({ error: 'No se ha podido guardar.' });
        }
        if (antes !== mostrar) {
            try {
                await anotarHistorial(op.id, mostrar
                    ? 'La propuesta vuelve a incluir el FACTOR MULTIPLICADOR (línea del bono, hoja 2 y mensaje aparte).'
                    : 'La propuesta NO enseña el factor multiplicador: sin la línea del bono, sin la hoja 2 y sin el mensaje aparte.', nombreUsuario(req));
            } catch (e) { /* la línea del historial no puede tumbar el cambio */ }
        }
        res.json({ fm_en_propuesta: mostrar });
    } catch (e) {
        res.status(e.status || 500).json({ error: e.message });
    }
});

// ── «Pedir que vaya por FM» (16/11/2026, Fran) ────────────────────────────────────
// El PARTNER no elige la vía (el conmutador de arriba es del equipo interno): PIDE
// que su oportunidad vaya por el factor multiplicador, con sus respuestas a las cinco
// preguntas del popup de requisitos. Se guarda en `inputs.peticion_fm` (RPC de merge,
// nunca leyendo y reescribiendo `inputs`) y se anota en el historial; la vía la
// decide después el equipo con el conmutador. `{ cancelar: true }` la retira.
// El guardado de la calculadora no la toca (`conservarRutaFm`).
router.post('/:id/peticion-fm', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const id = String(req.params.id);
        let q = supabase.from('oportunidades').select('id, id_oportunidad');
        q = UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id);
        const { data: op, error } = await q.order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) return res.status(503).json({ error: 'No se ha podido leer la oportunidad.' });
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        const { data: exp, error: eErr } = await supabase
            .from('expedientes').select('numero_expediente').eq('oportunidad_id', op.id).maybeSingle();
        if (eErr) return res.status(503).json({ error: 'No se ha podido comprobar si ya es expediente.' });
        if (exp) return res.status(409).json({ error: `Ya es el expediente ${exp.numero_expediente}: la vía la lleva el equipo de BROKERGY.` });

        const usuario = nombreUsuario(req);
        if (req.body?.cancelar === true) {
            const { error: mErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: { peticion_fm: null } });
            if (mErr) return res.status(503).json({ error: 'No se ha podido retirar la petición.' });
            try { await anotarHistorial(op.id, 'Retirada la petición de ir por la vía del FACTOR MULTIPLICADOR.', usuario); } catch { /* no tumba */ }
            return res.json({ peticion_fm: null });
        }

        const respuestas = limpiarRespuestasFm(req.body?.respuestas);
        const veredicto = veredictoFm(respuestas);
        const peticion = { respuestas, veredicto, por: usuario, at: new Date().toISOString() };
        const { error: mErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: { peticion_fm: peticion } });
        if (mErr) return res.status(503).json({ error: 'No se ha podido guardar la petición.' });

        const ETQ = { caldera: 'caldera de gas/GLP/gasóleo', habitual: 'vivienda habitual', aerotermia: 'aerotermia con calefacción y ACS',
                      fechas: 'obra en fechas', retirada: 'caldera retirada' };
        const txt = (v) => v === true ? 'sí' : v === false ? 'NO' : 'no lo sabe';
        const linea = Object.keys(ETQ).map(k => `${ETQ[k]}: ${txt(respuestas[k])}`).join(' · ');
        const cab = veredicto === 'cumple' ? 'cumple los cinco requisitos'
            : veredicto === 'no_cumple' ? 'con algún requisito que NO cumple' : 'con requisitos por confirmar';
        try {
            await anotarHistorial(op.id, `🧾 Se PIDE ir por la vía del FACTOR MULTIPLICADOR (${cab}). ${linea}. La vía se elige con el conmutador «Vía de tramitación».`, usuario);
        } catch { /* la línea del historial no puede tumbar la petición */ }
        res.json({ peticion_fm: peticion });
    } catch (e) {
        console.error('[peticion-fm]', e.message);
        res.status(500).json({ error: 'No se ha podido guardar la petición.' });
    }
});

// ── «Solicitar revisión» (17/11/2026, Fran) ───────────────────────────────────────
// El PARTNER cuyo bono sale por debajo de 3.000 € (el umbral de la regla 161) pide
// que se haga el CEE INICIAL de la vivienda: se le encarga a la IA por la MISMA
// cola del botón CE3X (`ceeIa.pedir`, un trabajo vivo por oportunidad), y al acabar
// su XML se carga en la simulación (cálculo real). La cifra y el umbral los mira el
// SERVIDOR con lo GUARDADO, nunca con lo que mande el navegador. Se apunta en
// `inputs.peticion_revision` (RPC de merge) y en el historial.
const UMBRAL_REVISION_EUR = 3000;
router.post('/:id/peticion-revision', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const id = String(req.params.id);
        let q = supabase.from('oportunidades').select(`id, id_oportunidad,
            bono:datos_calculo->result->financials->caeBonus,
            bono080:datos_calculo->result->financialsRes080->caeBonus,
            reforma:datos_calculo->inputs->isReforma,
            comparativa:datos_calculo->inputs->comparativaReforma,
            cee_origen:datos_calculo->inputs->cee_previo->>origen,
            cee_fichero:datos_calculo->inputs->cee_previo->>fileName,
            xml_cal:datos_calculo->inputs->xmlDemandData->>demandaCalefaccion,
            pedida:datos_calculo->inputs->peticion_revision->>at`);
        q = UUID_RE.test(id) ? q.eq('id', id) : q.eq('id_oportunidad', id);
        const { data: op, error } = await q.order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) return res.status(503).json({ error: 'No se ha podido leer la oportunidad.' });
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });
        if (op.pedida) return res.status(409).json({ error: 'La revisión ya está pedida.', code: 'YA_PEDIDA' });
        if (op.cee_origen || op.cee_fichero || op.xml_cal != null) {
            return res.status(409).json({ error: 'Esta simulación ya está calculada con el CEE de la vivienda.', code: 'CON_CEE' });
        }
        const soloReforma = op.reforma === true && op.comparativa === false;
        const bono = Number(soloReforma ? op.bono080 : op.bono);
        if (!(bono > 0)) return res.status(409).json({ error: 'Guarda antes la simulación.', code: 'SIN_CIFRA' });
        if (bono >= UMBRAL_REVISION_EUR) {
            return res.status(409).json({ error: 'La revisión es para bonos por debajo de 3.000 €.', code: 'POR_ENCIMA' });
        }

        const usuario = nombreUsuario(req);
        // El encargo (y sus 409: ya aceptada, ya en marcha, ya generado por la IA).
        // Si la IA ya lo está haciendo o ya lo hizo (botón CE3X del equipo), para el
        // partner es lo mismo: queda pedida, sin un segundo encargo ni otro gasto.
        let trabajo = null;
        try {
            trabajo = await require('../services/ceeIa').pedir({ negocio: 'op', id: op.id, usuario, origen: 'revision_partner' });
        } catch (e) {
            const code = e.extra?.code || null;
            if (code === 'ACEPTADA') return res.status(409).json({ error: 'Ya es expediente: el CEE lo lleva el equipo de BROKERGY.', code });
            if (code !== 'EN_MARCHA' && code !== 'YA_GENERADO') {
                const st = e.status || 500;
                return res.status(st).json({ error: st >= 500 ? 'No se ha podido pedir la revisión ahora mismo. Vuelve a intentarlo.' : e.message, code });
            }
        }

        const peticion = { por: usuario, at: new Date().toISOString(), bono: Math.round(bono), trabajo_id: trabajo?.id || null };
        const { error: mErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: { peticion_revision: peticion } });
        if (mErr) console.warn('[peticion-revision] encargada pero sin apuntar en inputs:', mErr.message);
        try {
            await anotarHistorial(op.id, `🔎 Se PIDE REVISIÓN con el CEE de la vivienda (bono de la simulación: ${Math.round(bono)} €). Encargado el CEE inicial a la IA; su XML pasará la simulación a cálculo real.`, usuario);
        } catch { /* la línea del historial no puede tumbar la petición */ }
        // A administración: quién la pide y si hay un PC atendiendo la cola (sin él,
        // el encargo espera). Nunca tumba la petición.
        try {
            const ceeIa = require('../services/ceeIa');
            const est = await ceeIa.estado('op', op.id).catch(() => null);
            const pc = est?.vigilante?.listo ? `el PC ${est.vigilante.equipo || ''} la tiene en cola`.replace('  ', ' ')
                : `NINGÚN PC está atendiendo la cola (${est?.vigilante?.motivo || 'sin señales'}): enciende atender.cmd`;
            await require('../services/whatsappService').sendText(process.env.WHATSAPP_ADMIN_CHAT || '34623926179',
                `REVISIÓN PEDIDA POR UN PARTNER · ${op.id_oportunidad}\n\n${usuario} pide revisar con el CEE de la vivienda (bono de la simulación ${Math.round(bono)} €). `
                + `CEE inicial encargado a la IA por la API: ${trabajo ? pc : 'ya estaba en marcha o hecho por la IA'}. `
                + 'Al cargar su XML, el partner recibe el aviso solo.');
        } catch (e) { console.warn('[peticion-revision] aviso a administración:', e.message); }
        res.json({ peticion_revision: peticion });
    } catch (e) {
        console.error('[peticion-revision]', e.message);
        res.status(500).json({ error: 'No se ha podido pedir la revisión.' });
    }
});

router.get('/:id/local-path', adminOnly, async (req, res) => {
    try {
        const { id } = req.params;
        // Buscar por id_oportunidad y, si no, por UUID id
        let { data: op } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, datos_calculo')
            .eq('id_oportunidad', id)
            .order('created_at', { ascending: false })
            .limit(1)
            .maybeSingle();
        if (!op) {
            const byUuid = await supabase
                .from('oportunidades')
                .select('id, id_oportunidad, datos_calculo')
                .eq('id', id)
                .maybeSingle();
            op = byUuid.data;
        }
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        let datos = op.datos_calculo || {};
        if (typeof datos === 'string') {
            try { datos = JSON.parse(datos); } catch (e) { datos = {}; }
        }
        let driveFolderId = datos?.drive_folder_id || datos?.inputs?.drive_folder_id;
        // Fallback robusto: si solo hay enlace, extraer el id de la carpeta del propio link.
        if (!driveFolderId && datos?.drive_folder_link) {
            const m = String(datos.drive_folder_link).match(/folders\/([A-Za-z0-9_-]+)/);
            if (m) driveFolderId = m[1];
        }
        if (!driveFolderId) {
            return res.status(404).json({ error: 'La oportunidad no tiene carpeta de Drive asociada' });
        }

        // `?sub=docs` -> la carpeta de las FOTOS ("12. DOCUMENTOS PARA CEE"), que es
        // adonde apunta el boton del modal de documentacion. Se resuelve el id REAL de
        // la subcarpeta (no se concatena su nombre a ciegas): si aun no existe, se dice,
        // en vez de devolver una ruta que el Explorador no va a encontrar.
        if (req.query.sub === 'docs') {
            const sub = await reformaUploadService.docsSubfolder(driveFolderId);
            if (!sub) return res.status(404).json({ error: 'Aun no existe la carpeta "12. DOCUMENTOS PARA CEE" (no se ha subido nada todavia)' });
            driveFolderId = sub.id;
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
        console.error('Error GET oportunidades/:id/local-path:', err);
        res.status(500).json({ error: 'Error al resolver la ruta local', details: err.message });
    }
});

// Obtener anexos (archivos en carpeta "0. PRESUPUESTO")
// ─── Anexos de la propuesta (carpeta "0. PRESUPUESTO") ────────────────────────
// La carpeta de la oportunidad. El equipo interno puede indicarla (el navegador la
// manda cuando ya la conoce); un partner NUNCA: se usa la de SU oportunidad. Antes
// cualquiera podía pasar la carpeta de Drive que quisiera para listarla o subir a
// ella. Y el respaldo pedía la columna `drive_folder_id`, que no existe (vive en
// `datos_calculo`): no encontraba nunca nada.
async function carpetaAnexos(req) {
    if (!veTodo(req)) return req.oportunidadPartner?.drive_folder_id || null;
    const indicada = req.query?.driveFolderId || req.body?.driveFolderId;
    if (indicada) return indicada;
    const id = String(req.params.id || '').replace(/"/g, '');
    const { data } = await supabase.from('oportunidades')
        .select('drive_folder_id:datos_calculo->>drive_folder_id')
        .or(`id_oportunidad.eq."${id}",ref_catastral.eq."${id}"`).limit(1);
    return data?.[0]?.drive_folder_id || null;
}

// Un fichero que pide o borra un partner tiene que estar en el "0. PRESUPUESTO"
// de SU oportunidad. Antes estas dos rutas aceptaban el id de CUALQUIER fichero
// del Drive de Brokergy (DNI, convenios, facturas…) y lo devolvían o lo borraban.
async function anexoDeSuOportunidad(req, fileId) {
    if (veTodo(req)) return true;
    const carpeta = req.oportunidadPartner?.drive_folder_id;
    if (!carpeta || !fileId) return false;
    const presupuesto = await driveService.findSubfolderByName(carpeta, '0. PRESUPUESTO');
    if (!presupuesto) return false;
    const meta = await driveService.getFileMetadata(fileId, 'id, parents');
    return !!meta?.parents?.includes(presupuesto);
}

router.get('/:id/anexos', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { id } = req.params;
        const finalFolderId = await carpetaAnexos(req);

        if (!finalFolderId) {
            console.warn(`[Anexos] Oportunidad ${id} no tiene carpeta de Drive asociada.`);
            return res.json([]);
        }

        // Buscar la carpeta "0. PRESUPUESTO"
        const budgetFolderId = await driveService.getOrCreateSubfolder(finalFolderId, '0. PRESUPUESTO');
        const files = await driveService.listFiles(budgetFolderId);

        res.json(files);
    } catch (error) {
        console.error('Error listando anexos:', error);
        res.status(500).json({ error: 'Error al listar anexos.', details: error.message });
    }
});

// Obtener contenido de un archivo específico
router.get('/:id/anexos/:fileId', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { fileId } = req.params;
        if (!(await anexoDeSuOportunidad(req, fileId))) return res.status(404).send('Archivo no encontrado');
        const content = await driveService.getFileContent(fileId);
        if (!content) return res.status(404).send('Archivo no encontrado');
        
        // Determinar mimetype (opcional, Google Drive suele enviarlo)
        res.setHeader('Content-Type', 'application/octet-stream');
        res.send(content);
    } catch (error) {
        console.error('Error obteniendo contenido de anexo:', error);
        res.status(500).send('Error');
    }
});


// Subir un nuevo anexo a "0. PRESUPUESTO"
router.post('/:id/anexos', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { id } = req.params;
        const { fileName, mimeType, base64, driveFolderId, isBudget, budgetSlot } = req.body;

        if (!base64) return res.status(400).json({ error: 'Falta el contenido del archivo.' });

        const finalFolderId = await carpetaAnexos(req);

        if (!finalFolderId) {
            return res.status(400).json({ 
                error: 'NO_DRIVE_FOLDER', 
                message: 'La oportunidad no tiene una carpeta de Drive asociada.' 
            });
        }

        const budgetFolderId = await driveService.getOrCreateSubfolder(finalFolderId, '0. PRESUPUESTO');
        
        let finalFileName = fileName;
        let finalMimeType = mimeType;
        let finalBuffer;

        // LÓGICA DE PRESUPUESTO
        if (isBudget) {
            // Cada partida (aerotermia, placas solares, y en una reforma ventanas,
            // cubierta…) trae su propio presupuesto, a menudo de gremios distintos.
            // Se distinguen por sufijo; AEROTERMIA conserva el nombre de siempre
            // para no romper lo ya subido ni el reconocimiento en el frontend.
            // La lista es la de `HUECOS_PRESUPUESTO` (frontend, logic/presupuestoLeido.js).
            const SLOTS_VALIDOS = ['AEROTERMIA', 'FOTOVOLTAICA', 'VENTANAS', 'CUBIERTA', 'SUELO', 'FACHADA'];
            const slot = SLOTS_VALIDOS.includes(String(budgetSlot || '').toUpperCase())
                ? String(budgetSlot).toUpperCase()
                : 'AEROTERMIA';
            const base = slot === 'AEROTERMIA'
                ? "PRESUPUESTO DE LA INSTALACIÓN"
                : `PRESUPUESTO DE LA INSTALACIÓN_${slot}`;
            finalFileName = `${base}.pdf`;
            const oldFileName = `${base}_old.pdf`;
            finalMimeType = "application/pdf";
            
            // 1. Manejar sustitución (Versioning simple)
            const existingId = await driveService.findFileByName(budgetFolderId, finalFileName);
            if (existingId) {
                console.log(`[Anexos] Presupuesto existente detectado (${existingId}). Renombrando a _old...`);
                // Check if _old already exists and delete it
                const oldId = await driveService.findFileByName(budgetFolderId, oldFileName);
                if (oldId) {
                    console.log(`[Anexos] Borrando _old anterior (${oldId})...`);
                    await driveService.deleteFile(oldId);
                }
                await driveService.renameFolder(existingId, oldFileName);
            }
        }

        // CONVERSIÓN DE IMAGEN A PDF (Si es imagen o si es presupuesto y vino como imagen)
        if (mimeType.startsWith('image/')) {
            console.log(`[Anexos] Detectada imagen. Convirtiendo a PDF...`);
            finalBuffer = await pdfService.imageToPdf(base64.includes(',') ? base64.split(',')[1] : base64, mimeType);
            finalMimeType = "application/pdf";
            // Si no es presupuesto, le cambiamos la extensión al nombre
            if (!isBudget) {
                finalFileName = fileName.split('.').slice(0, -1).join('.') + '.pdf';
            }
        } else {
            // Buffer normal desde base64
            finalBuffer = Buffer.from(base64.split(',')[1] || base64, 'base64');
        }
        
        const file = await driveService.saveFileToFolder(budgetFolderId, finalFileName, finalMimeType, finalBuffer);
        
        if (!file) throw new Error("No se pudo guardar el archivo en Drive.");

        res.json({ success: true, file });
    } catch (error) {
        console.error('Error subiendo anexo:', error);
        res.status(500).json({ 
            error: 'Error al subir anexo.', 
            message: error.message 
        });
    }
});

// Eliminar un anexo específico de Drive
router.delete('/:id/anexos/:fileId', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const { fileId } = req.params;
        if (!(await anexoDeSuOportunidad(req, fileId))) return res.status(404).json({ error: 'Archivo no encontrado.' });
        const success = await driveService.deleteFile(fileId);
        
        if (!success) {
            return res.status(500).json({ error: 'No se pudo eliminar el archivo de Drive.' });
        }
        
        res.json({ success: true });
    } catch (error) {
        console.error('Error eliminando anexo:', error);
        res.status(500).json({ error: 'Error interno al eliminar anexo.' });
    }
});

// Eliminar una (DELETE /api/oportunidades/:id) — SOLO ADMIN.
// Un TRABAJADOR recibe 403 y la UI le pide contactar con el administrador.
// Al borrar la oportunidad, también se mueve su carpeta Drive a la papelera
// (no se borra permanentemente — Drive la mantiene 30 días por seguridad).
router.delete('/:id', adminOnly, async (req, res) => {
    try {
        const { id } = req.params;

        // 1. Obtener UUID interno + datos_calculo (para el drive_folder_id)
        const { data: op, error: opErr } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, datos_calculo')
            .or(`id_oportunidad.eq.${id},ref_catastral.eq.${id}`)
            .maybeSingle();

        if (opErr) return res.status(500).json({ error: 'Error al consultar oportunidad.' });
        if (!op) return res.status(404).json({ error: 'Oportunidad no encontrada.' });

        // 2. Verificar si existe un expediente asociado
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('numero_expediente')
            .eq('oportunidad_id', op.id)
            .maybeSingle();

        if (expErr) return res.status(500).json({ error: 'Error al consultar expedientes asociados.' });

        if (exp) {
            return res.status(400).json({
                error: 'HAS_EXPEDIENTE',
                message: `Esta oportunidad ya ha sido aceptada y ha generado un número de expediente [${exp.numero_expediente}]. Póngase en contacto con el administrador para borrarlo.`,
                numero_expediente: exp.numero_expediente
            });
        }

        // 3. Mover carpeta Drive a papelera (si existe) — antes del DELETE para no
        //    quedarnos con el row borrado y la carpeta huérfana si Drive falla.
        //    Si Drive falla NO bloqueamos el delete: registramos warning y seguimos.
        const driveFolderId = op.datos_calculo?.drive_folder_id || op.datos_calculo?.inputs?.drive_folder_id;
        let driveDeleted = false;
        if (driveFolderId) {
            try {
                driveDeleted = await driveService.deleteFile(driveFolderId);
                if (driveDeleted) {
                    console.log(`[DELETE oportunidad ${op.id_oportunidad}] Carpeta Drive ${driveFolderId} movida a papelera`);
                } else {
                    console.warn(`[DELETE oportunidad ${op.id_oportunidad}] No se pudo mover la carpeta Drive ${driveFolderId} (continuamos con el delete)`);
                }
            } catch (e) {
                console.warn(`[DELETE oportunidad ${op.id_oportunidad}] Error borrando Drive folder:`, e.message);
            }
        }

        // 4. Eliminar la oportunidad por su UUID
        const { error: delErr } = await supabase
            .from('oportunidades')
            .delete()
            .eq('id', op.id);

        if (delErr) return res.status(500).json({ error: 'Error al eliminar.' });
        res.status(200).json({ success: true, drive_deleted: driveDeleted, drive_folder_id: driveFolderId || null });
    } catch (error) {
        console.error('Error fatal DELETE /:', error);
        res.status(500).json({ error: 'Error servidor.' });
    }
});

// ===========================================================================
// DOCUMENTACIÓN FOTOGRÁFICA — superficie unificada (modo admin/instalador)
// Misma fuente que el enlace público /subir-docs, pero autenticada: el panel
// usa estos endpoints para ver y (admin) validar/rechazar foto a foto.
// ===========================================================================

// Resuelve una oportunidad por UUID (id) o por id_oportunidad legible.
// ─── A quién va de verdad un mensaje "al cliente" o "al instalador" ──────────
// El popup de pedir fotos mandaba al `tlf` del titular aunque el cliente tuviera
// el desvío a su persona de contacto, y al instalador por el teléfono GENERAL de
// la empresa en vez de a su comercial. Medido en 26RES060_201: los avisos de ese
// cliente van a PALOMA (JOSE VICENTE RUIZ SL, 633402366) y el popup ofrecía el
// 637541284 de la titular y el 609865808 de la centralita.
//
// Devuelve además `saludo` (a quién se saluda) y `tercero` (si quien lo lee NO es
// el propio cliente): un mensaje a Paloma no puede hablarle de "tu casa".
const CLIENTE_DOCS_FIELDS = 'nombre_razon_social, apellidos, tlf, email, direccion, municipio, '
    + 'persona_contacto_nombre, persona_contacto_tlf, persona_contacto_email, '
    + 'notificaciones_contacto_activas, contacto_es_partner, prescriptores(razon_social, acronimo)';

function destinoClienteDocs(c) {
    const titular = [c.nombre_razon_social, c.apellidos].filter(Boolean).join(' ').trim() || 'Cliente';
    const desvio = c.notificaciones_contacto_activas === true || c.notificaciones_contacto_activas === 'true';
    const usaContacto = desvio && !!(c.persona_contacto_tlf || c.persona_contacto_email);
    const partner = c.contacto_es_partner ? (c.prescriptores?.acronimo || c.prescriptores?.razon_social || null) : null;
    return {
        name: titular,
        titular,
        vivienda: [c.direccion, c.municipio].filter(Boolean).join(', ') || null,
        saludo: usaContacto ? (c.persona_contacto_nombre || '') : (c.nombre_razon_social || ''),
        phone: (usaContacto ? (c.persona_contacto_tlf || c.tlf) : (c.tlf || c.persona_contacto_tlf)) || null,
        email: (usaContacto ? (c.persona_contacto_email || c.email) : (c.email || c.persona_contacto_email)) || null,
        tercero: usaContacto,
        // Por dónde le llega: lo dice la tarjeta del popup, para que nadie crea
        // que le escribe a la titular cuando le escribe a su instalador.
        via: usaContacto ? { nombre: c.persona_contacto_nombre || null, partner } : null,
    };
}

async function destinoInstaladorDocs(insId, opp = null) {
    if (!insId) return null;
    const { data: p } = await supabase.from('prescriptores')
        .select(PARTNER_CONTACT_FIELDS).eq('id_empresa', insId).maybeSingle();
    if (!p) return null;
    // La documentación de la obra es asunto COMERCIAL (rolDeDocumento).
    // Con el comercial de ESTA obra marcado, le llega a él (conComercialDeObra).
    const t = partnerNotifyTarget(conComercialDeObra(p, opp), 'comercial');
    return {
        name: p.razon_social || p.acronimo || 'Instalador',
        saludo: t.nombre || '',
        phone: t.tlf || null,
        email: t.email || null,
        tercero: true,
        via: t.general ? { nombre: 'Teléfono general de la empresa', partner: null } : (t.nombre ? { nombre: t.nombre, partner: null } : null),
    };
}

/**
 * Pone el saludo de CADA destinatario en la primera línea del mensaje, si esa
 * línea es un saludo ("Hola", "Hola Paloma,", "¡Hola X!"). Un mensaje que va a
 * dos personas no puede saludar a la primera en el WhatsApp de la segunda; si
 * quien lo editó cambió la primera línea por otra cosa, no se toca.
 */
function conSaludo(message, saludo) {
    const lineas = String(message).split('\n');
    if (!/^\s*¡?\s*hola\b.{0,40}$/i.test(lineas[0] || '')) return message;
    // El nombre ENTERO: en su campo ya va solo el nombre, y los compuestos ("José
    // Luis") son mayoría — cortarlo por el primer espacio es llamarle "Jose".
    const nombre = capitalizar((saludo || '').trim());
    lineas[0] = nombre ? `Hola ${nombre},` : 'Hola,';
    return lineas.join('\n');
}

async function findOppForDocs(idParam) {
    const fields = 'id, id_oportunidad, referencia_cliente, datos_calculo, cliente_id, instalador_asociado_id, prescriptor_id, comercial_contacto_id';
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(idParam || '');
    if (isUuid) {
        const { data } = await supabase.from('oportunidades').select(fields).eq('id', idParam).maybeSingle();
        if (data) return data;
    }
    const { data } = await supabase.from('oportunidades').select(fields).eq('id_oportunidad', idParam).maybeSingle();
    return data || null;
}

// Aplica un cambio de estado a una foto concreta dentro de un slot.
async function setFotoEstado(opp, slot, name, patch) {
    const dc = opp.datos_calculo || {};
    const list = Array.isArray(dc.reforma_uploads?.[slot]) ? dc.reforma_uploads[slot] : [];
    let found = false;
    const newList = list.map(it => {
        if (it.name === name) { found = true; return { ...it, ...patch }; }
        return it;
    });
    // Foto reconciliada desde Drive que aún no estaba registrada en BD (expedientes
    // antiguos con reforma_uploads vacío, volcados de WhatsApp, catch-all): la creamos
    // para poder guardar su estado. Drive sigue siendo la fuente de existencia.
    if (!found) newList.push({ name, ...patch });
    const subido_por = list.find(it => it.name === name)?.subido_por || null;
    // Escritura ATÓMICA por slot (no pisa subidas concurrentes a otros slots)
    const { error: rpcErr } = await supabase.rpc('reforma_replace_slot', {
        p_id: opp.id, p_slot: slot, p_array: newList
    });
    if (rpcErr) { console.error('[Docs] rpc reforma_replace_slot:', rpcErr.message); return { ok: false, subido_por: null }; }
    return { ok: true, subido_por };
}

// GET /api/oportunidades/:id/docs → vista de documentación (autenticado)
router.get('/:id/docs', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        // Garantiza el token de subida. Las oportunidades antiguas (anteriores a la
        // siembra del token) no lo tienen, y sin él el canal público —subir foto Y
        // el proxy de miniaturas— responde 403 ("Enlace inválido o caducado").
        // Se genera una sola vez, al abrir el modal (sin subidas concurrentes en curso).
        let uploadToken = opp.datos_calculo?.upload_token || null;
        if (!uploadToken) {
            try {
                const r = await reformaUploadService.attachUploadToken(opp.id);
                uploadToken = r.token;
                opp.datos_calculo = r.opp.datos_calculo; // refleja token + reforma_uploads:{}
            } catch (e) { console.warn('[Docs] no se pudo generar upload_token:', e.message); }
        }

        // Devolvemos también el token para que el modal admin pueda subir por el mismo canal
        const view = await reformaUploadService.buildDocsView(opp, { includeManualRite: true });
        view.upload_token = uploadToken;
        view.uuid = opp.id;
        view.upload_link = uploadToken ? reformaUploadService.buildUploadLink(opp.id, uploadToken) : null;

        // Destinatarios disponibles para reenviar el enlace (nombre + teléfono para el modal)
        let clienteInfo = null;
        if (opp.cliente_id) {
            const { data: c } = await supabase.from('clientes')
                .select(CLIENTE_DOCS_FIELDS).eq('id_cliente', opp.cliente_id).maybeSingle();
            clienteInfo = c ? destinoClienteDocs(c)
                : { name: view.cliente || 'Cliente', titular: view.cliente || 'Cliente', phone: null, email: null, saludo: '', tercero: false, via: null };
        }
        const instaladorInfo = await destinoInstaladorDocs(opp.instalador_asociado_id || opp.prescriptor_id);
        view.recipients = { cliente: clienteInfo, instalador: instaladorInfo };

        // Acceso directo a la carpeta donde caen las fotos ("12. DOCUMENTOS PARA CEE"),
        // no a la raiz de la oportunidad. SOLO staff: un enlace de Drive no se le sirve
        // a un partner (regla 1), y esta misma vista la consume el canal publico.
        if (isStaff(req)) {
            try {
                const folderId = opp.datos_calculo?.drive_folder_id || opp.datos_calculo?.inputs?.drive_folder_id;
                const sub = await reformaUploadService.docsSubfolder(folderId);
                if (sub) { view.docs_folder_id = sub.id; view.docs_folder_link = sub.link; }
            } catch (e) { console.warn('[Docs] carpeta de fotos:', e.message); }
        }

        return res.json(view);
    } catch (e) {
        console.error('[Docs] GET error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/oportunidades/:id/docs/clasificar → a qué apartado va cada foto.
// ---------------------------------------------------------------------------
// El "buzón": se sueltan las fotos de la obra tal y como llegan del chat y un
// modelo PROPONE el apartado de cada una. NO escribe nada — ni Drive ni BD:
// devuelve la propuesta y la sube después el camino de siempre, cuando una
// persona la ha confirmado.
//
// `staffOnly`: detrás hay una llamada de pago, y esto es trabajo interno (el
// cliente sube por su enlace, apartado a apartado, guiado).
router.post('/:id/docs/clasificar', staffOnly, uploadFotosClasificar, async (req, res) => {
    try {
        const imagenes = (req.files || []).filter(f => (f.mimetype || '').startsWith('image/'));
        if (!imagenes.length) return res.status(400).json({ error: 'No se ha recibido ninguna imagen.' });

        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        // El checklist REAL de este expediente (con su alcance): un apartado que
        // aquí no procede no puede ni proponerse, o la foto acabaría en un destino
        // que la vista ya no enseña.
        const slots = await reformaUploadService.checklistForOportunidad(opp);
        const propuesta = await clasificarFotos.clasificar(
            imagenes.map(f => ({ buffer: f.buffer, mimeType: f.mimetype, nombre: f.originalname })),
            slots
        );
        return res.json({ propuesta });
    } catch (e) {
        console.error('[Docs] clasificar:', e.message);
        return res.status(e.status === 504 ? 504 : 500).json({
            error: e.status === 504
                ? 'La lectura ha tardado demasiado. Colócalas a mano o prueba con menos fotos.'
                : 'No se pudieron leer las fotos. Colócalas a mano.',
        });
    }
});

// ── Traer las fotos del WHATSAPP ───────────────────────────────────────────────
// Muchos clientes no usan el enlace de subida: mandan las fotos al WhatsApp de la
// empresa. Esto las lee del propio chat y las entrega al repartidor (el buzón de
// arriba), que propone el apartado y espera a que una persona lo confirme.
//
// Todo `staffOnly`: se lee la conversación real de un cliente, y la clasificación
// que viene después es una llamada de pago. La lógica —qué chats, cómo se leen,
// qué se puede bajar— vive en `services/whatsappMedia.js`.

// GET → a quién se le puede buscar (solo base de datos: no toca WhatsApp).
router.get('/:id/whatsapp-media/contactos', staffOnly, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const contactos = await whatsappMedia.contactosDeOportunidad(opp);
        return res.json({ contactos, whatsapp: whatsappMedia.disponible() });
    } catch (e) {
        console.error('[wa-media] contactos:', e.message);
        return res.status(500).json({ error: 'No se pudieron cargar los contactos.' });
    }
});

// GET → el AVISO: cuántas fotos/PDF han llegado por los chats del cliente en
// los últimos 14 días sin colocar todavía (ligero y con caché: se pide al abrir).
router.get('/:id/whatsapp-media/sin-colocar', staffOnly, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        return res.json(await whatsappMedia.sinColocar(opp));
    } catch (e) {
        if (!e.status) console.error('[wa-media] sin colocar:', e.message);
        // Un aviso que no se puede calcular no es un error de la pantalla: se calla.
        return res.json({ disponible: false, total: 0, error: e.status ? e.message : null });
    }
});

// POST { telefonos, dias } → lo que ha llegado por esos chats (sin bajar nada).
router.post('/:id/whatsapp-media/buscar', staffOnly, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const r = await whatsappMedia.buscar(opp, { telefonos: req.body?.telefonos, dias: req.body?.dias });
        return res.json(r);
    } catch (e) {
        if (!e.status) console.error('[wa-media] buscar:', e.message);
        return res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo leer WhatsApp.' });
    }
});

// GET ?msg= → el adjunto, en binario. Solo de un chat leído para ESTE expediente.
router.get('/:id/whatsapp-media/descargar', staffOnly, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const { buffer, mimetype, nombre } = await whatsappMedia.descargar(opp, req.query.msg);
        res.set('Content-Type', mimetype);
        res.set('X-Nombre-Archivo', encodeURIComponent(nombre));
        res.set('Access-Control-Expose-Headers', 'X-Nombre-Archivo');
        return res.send(buffer);
    } catch (e) {
        if (!e.status) console.error('[wa-media] descargar:', e.message);
        return res.status(e.status || 500).json({ error: e.status ? e.message : 'No se pudo bajar esa foto.' });
    }
});

// POST { items: [{ waMsgId, slot, tipo, t }] } → apunta las ya colocadas.
router.post('/:id/whatsapp-media/colocadas', staffOnly, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const items = Array.isArray(req.body?.items) ? req.body.items.slice(0, 200) : [];
        whatsappMedia.olvidarAviso(opp.id);   // el aviso de «sin colocar» se rehace
        return res.json(await whatsappMedia.registrarColocadas(opp, items, nombreUsuario(req)));
    } catch (e) {
        console.error('[wa-media] colocadas:', e.message);
        return res.status(500).json({ error: 'No se pudo apuntar.' });
    }
});

// GET /api/oportunidades/:id/upload-link → solo el enlace público de subida.
// Hermano ligero de `/docs`: aquel reconcilia la carpeta de Drive entera, y la
// propuesta solo necesita la URL para imprimir su botón "Subir documentación".
router.get('/:id/upload-link', enforceAuth, suyaSiPartner, async (req, res) => {
    try {
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        // Idempotente: si la oportunidad es anterior a la siembra del token, lo crea.
        const link = await reformaUploadService.ensureUploadLink(opp.id);
        return res.json({ upload_link: link });
    } catch (e) {
        console.error('[Docs] upload-link error:', e.message);
        res.status(500).json({ error: 'Error interno' });
    }
});

// ── Curación de fotos para el ESCAPARATE público (instaladores.brokergy.es) ──
// Fase, actuación, contexto y el «publicar» viven en services/escaparateService.js:
// los comparten este botón del gestor y el «Aprobar» de la cola de revisión de lo que
// propone el instalador (app del instalador, fase 3). Mismo comportamiento que antes.
const escaparate = require('../services/escaparateService');

// GET /:id/docs/escaparate → drive_ids ya publicados (para marcar en la UI admin)
router.get('/:id/docs/escaparate', staffOnly, async (req, res) => {
  try {
    const opp = await findOppForDocs(req.params.id);
    if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
    const { data: exp } = await supabase.from('expedientes').select('id').eq('oportunidad_id', opp.id).maybeSingle();
    if (!exp) return res.json({ publicadas: [] });
    const { data: fotos } = await supabase.from('instalador_fotos_escaparate')
      .select('id, drive_id, fase, actuacion, titulo_publico, consentimiento_cliente')
      // Solo las PUBLICADAS llevan la estrella: lo que el instalador propone y aún está
      // en revisión (o «no vale») no está en el escaparate.
      .eq('expediente_id', exp.id).eq('estado', 'PUBLICADA');
    return res.json({ publicadas: fotos || [] });
  } catch (e) { console.error('[escaparate GET]', e.message); res.status(500).json({ error: 'error' }); }
});

// POST /:id/docs/:slot/publicar-escaparate  body { name, driveId, titulo_publico, actuacion?, consentimiento_cliente }
router.post('/:id/docs/:slot/publicar-escaparate', adminOnly, async (req, res) => {
  try {
    const { slot } = req.params;
    const { driveId, titulo_publico, actuacion, consentimiento_cliente } = req.body || {};
    if (!driveId) return res.status(400).json({ error: 'Falta driveId' });
    const opp = await findOppForDocs(req.params.id);
    if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
    const r = await escaparate.publicarFotoDeObra({
      opp, slot, driveId, titulo_publico, actuacion, consentimiento_cliente, revisor: req.user?.id_usuario || null,
    });
    if (r.error) return res.status(r.status || 400).json({ error: r.error, code: r.code });
    return res.json({ ok: true, fase: r.fase, actuacion: r.actuacion });
  } catch (e) { console.error('[escaparate POST]', e.message); res.status(500).json({ error: 'No se pudo publicar' }); }
});

// DELETE /:id/docs/escaparate/:driveId → despublica
router.delete('/:id/docs/escaparate/:driveId', adminOnly, async (req, res) => {
  try {
    const opp = await findOppForDocs(req.params.id);
    if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
    const { data: exp } = await supabase.from('expedientes').select('id').eq('oportunidad_id', opp.id).maybeSingle();
    if (exp) {
      await supabase.from('instalador_fotos_escaparate')
        .delete().eq('expediente_id', exp.id).eq('drive_id', req.params.driveId);
    }
    return res.json({ ok: true });
  } catch (e) { console.error('[escaparate DEL]', e.message); res.status(500).json({ error: 'error' }); }
});

// POST /api/oportunidades/:id/docs/:slot/validar  body { name }
router.post('/:id/docs/:slot/validar', staffOnly, async (req, res) => {
    try {
        const { slot } = req.params;
        const { name } = req.body;
        if (!name) return res.status(400).json({ error: 'Falta el nombre de la foto' });
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const { ok } = await setFotoEstado(opp, slot, name, { estado: 'validada', motivo: null });
        if (!ok) return res.status(404).json({ error: 'Foto no encontrada en el slot' });
        return res.json({ success: true, slot, name, estado: 'validada' });
    } catch (e) {
        console.error('[Docs] validar error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/oportunidades/:id/docs/:slot/waive  body { waived }
// Marca un documento obligatorio como "no necesario" (o lo reactiva). Solo admin.
// Útil cuando el vídeo del recorrido ya cubre fachada/patios/ventanas, etc.
router.post('/:id/docs/:slot/waive', staffOnly, async (req, res) => {
    try {
        const { slot } = req.params;
        const waived = req.body?.waived !== false; // default: true
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const { error } = await supabase.rpc('set_doc_override', { p_id: opp.id, p_slot: slot, p_waived: waived });
        if (error) { console.error('[Docs] rpc set_doc_override:', error.message); return res.status(500).json({ error: 'No se pudo guardar el cambio' }); }
        return res.json({ success: true, slot, waived });
    } catch (e) {
        console.error('[Docs] waive error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/oportunidades/:id/docs/concept  body { conceptId, enabled }
// Habilita/quita un APARTADO de foto extra (ventanas, cubierta, fachada, suelo, ACS)
// para este expediente cuando el alcance cambió a posteriori. Marca
// docs_overrides[slot].enabled en cada slot del concepto (sin tocar el cálculo). Admin.
router.post('/:id/docs/concept', staffOnly, async (req, res) => {
    try {
        const { conceptId } = req.body;
        const enabled = req.body?.enabled !== false; // default: true
        const concept = reformaUploadService.ADDABLE_CONCEPTS.find(c => c.id === conceptId);
        if (!concept) return res.status(400).json({ error: 'Apartado no válido' });
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        for (const slot of concept.slots) {
            const { error } = await supabase.rpc('set_doc_concept_enabled', { p_id: opp.id, p_slot: slot, p_enabled: enabled });
            if (error) { console.error('[Docs] rpc set_doc_concept_enabled:', error.message); return res.status(500).json({ error: 'No se pudo guardar el apartado' }); }
        }
        return res.json({ success: true, conceptId, enabled, slots: concept.slots });
    } catch (e) {
        console.error('[Docs] concept enable error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/oportunidades/:id/docs/:slot/rechazar  body { name, motivo, notifyTarget? }
// notifyTarget: 'cliente' | 'instalador' | 'ninguno' (si omitido, se deduce de subido_por)
router.post('/:id/docs/:slot/rechazar', staffOnly, async (req, res) => {
    try {
        const { slot } = req.params;
        const { name, motivo, notifyTarget } = req.body;
        if (!name) return res.status(400).json({ error: 'Falta el nombre de la foto' });
        if (!motivo || !motivo.trim()) return res.status(400).json({ error: 'El motivo de rechazo es obligatorio' });
        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });
        const { ok, subido_por } = await setFotoEstado(opp, slot, name, { estado: 'rechazada', motivo: motivo.trim() });
        if (!ok) return res.status(404).json({ error: 'Foto no encontrada en el slot' });

        res.json({ success: true, slot, name, estado: 'rechazada' });

        // Aviso en background. notifyTarget sobreescribe la deducción automática por subido_por.
        // 'ninguno' → silencio explícito (admin decidió no avisar).
        const target = notifyTarget || subido_por; // 'cliente' | 'instalador' | 'admin' | 'ninguno'
        if (target !== 'ninguno') {
            setImmediate(() => {
                const slotDef = reformaUploadService.buildDocChecklist(opp.datos_calculo || {}).find(s => s.key === slot);
                reformaUploadService.notifyRechazo({
                    opp,
                    slotLabel: slotDef?.label || slot,
                    motivo: motivo.trim(),
                    subidoPor: target === 'instalador' ? 'instalador' : 'cliente'
                }).catch(err => console.warn('[Docs] notifyRechazo:', err.message));
            });
        }
    } catch (e) {
        console.error('[Docs] rechazar error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

// POST /api/oportunidades/:id/docs/enviar-enlace
// Reenvía el enlace de subida de documentación al cliente y/o instalador (o a un
// contacto manual) por WhatsApp o email. El mensaje lo construye el frontend
// (incluye enlace + lo que falta) y aquí solo resolvemos el contacto y enviamos.
// body: { recipients: [{ type:'cliente'|'instalador'|'otro', value? }], channel:'whatsapp'|'email', message }
router.post('/:id/docs/enviar-enlace', staffOnly, async (req, res) => {
    try {
        const { recipients, channel, message } = req.body;
        if (!message || !message.trim()) return res.status(400).json({ error: 'El mensaje es obligatorio' });
        if (!Array.isArray(recipients) || !recipients.length) return res.status(400).json({ error: 'Selecciona al menos un destinatario' });
        if (!['whatsapp', 'email'].includes(channel)) return res.status(400).json({ error: 'Canal no válido' });

        const opp = await findOppForDocs(req.params.id);
        if (!opp) return res.status(404).json({ error: 'Oportunidad no encontrada' });

        const results = [];
        // Cliente e instalador pueden acabar en la MISMA persona (el cliente con el
        // partner como contacto): un solo mensaje, no dos iguales al mismo número.
        const yaEnviado = new Set();
        for (const rcp of recipients) {
            let phone = null, email = null, saludo = '';
            try {
                if (rcp.type === 'cliente' && opp.cliente_id) {
                    const { data: c } = await supabase.from('clientes')
                        .select(CLIENTE_DOCS_FIELDS).eq('id_cliente', opp.cliente_id).maybeSingle();
                    if (c) { const d = destinoClienteDocs(c); phone = d.phone; email = d.email; saludo = d.saludo; }
                } else if (rcp.type === 'instalador') {
                    const d = await destinoInstaladorDocs(opp.instalador_asociado_id || opp.prescriptor_id);
                    if (d) { phone = d.phone; email = d.email; saludo = d.saludo; }
                } else if (rcp.type === 'otro') {
                    if (channel === 'whatsapp') phone = rcp.value;
                    else email = rcp.value;
                    saludo = rcp.name || '';
                }
                const texto = conSaludo(message, saludo);
                const clave = channel === 'whatsapp'
                    ? String(phone || '').replace(/\D/g, '').slice(-9)
                    : String(email || '').toLowerCase();
                if (clave && yaEnviado.has(clave)) { results.push({ type: rcp.type, ok: true, to: phone || email, repetido: true }); continue; }
                if (clave) yaEnviado.add(clave);

                if (channel === 'whatsapp') {
                    if (!phone) { results.push({ type: rcp.type, ok: false, error: 'sin teléfono' }); continue; }
                    await whatsappService.sendText(phone, texto);
                    results.push({ type: rcp.type, ok: true, to: phone });
                } else {
                    if (!email) { results.push({ type: rcp.type, ok: false, error: 'sin email' }); continue; }
                    await emailService.sendMail({
                        to: email,
                        subject: `Documentación de tu expediente ${opp.id_oportunidad}`,
                        // Saltos en <br>: Outlook ignora `white-space:pre-wrap` y el
                        // mensaje llegaba de una pieza, como un párrafo corrido.
                        html: `<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;margin:0 auto;color:#222;font-size:15px;line-height:24px">${String(texto).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\r\n|\r|\n/g, '<br>')}</div>`,
                        text: texto
                    });
                    results.push({ type: rcp.type, ok: true, to: email });
                }
            } catch (e) {
                results.push({ type: rcp.type, ok: false, error: e.message });
            }
        }

        return res.json({ success: results.some(r => r.ok), results });
    } catch (e) {
        console.error('[Docs] enviar-enlace error:', e);
        res.status(500).json({ error: 'Error interno' });
    }
});

module.exports = router;
