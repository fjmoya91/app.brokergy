const express = require('express');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const { requireAuth, enforceAuth, adminOnly, staffOnly } = require('../middleware/auth');
const { normalizeContactos, asignarIdsContactos, PARTNER_CONTACT_FIELDS, contactoClienteDesdePartner } = require('../services/notifyContacts');
const { aplicarATodosSusClientes } = require('../services/avisosAlPartner');
const { normalizeCliente } = require('../utils/normalization');
const { limpiarTecnicosRite } = require('../utils/instaladorFirmante');

// Rehace la persona de contacto de los clientes que tienen a este partner como
// tal (`clientes.contacto_es_partner`). Si el partner se queda sin ningún canal,
// NO se borra lo que había: un contacto viejo es mejor que ninguno.
async function resincronizarClientesDelPartner(idEmpresa) {
    const { data: p } = await supabase.from('prescriptores')
        .select(PARTNER_CONTACT_FIELDS).eq('id_empresa', idEmpresa).maybeSingle();
    const c = contactoClienteDesdePartner(p);
    if (!c) return;
    const { error } = await supabase.from('clientes')
        .update(normalizeCliente({ ...c }))
        .eq('prescriptor_id', idEmpresa)
        .eq('contacto_es_partner', true);
    if (error) throw error;
}
const { searchAddress } = require('../services/googleService');
const marketplaceStats = require('../services/marketplaceStatsRefresher');
const certificadorFacturacion = require('../services/certificadorFacturacion');
const tarifasVerificacion = require('../services/tarifasVerificacion');
const waSync = require('../services/whatsappInstaladoresSync');

// ¿El guardado ha tocado algún teléfono? Solo entonces hay que volver a mirar
// WhatsApp: reetiquetar en cada guardado de una ficha (que se guarda por
// cualquier cosa — un cambio de comisión, una nota) sería una llamada a
// Puppeteer por pulsación, contra la sesión de la que depende todo lo demás.
const tocaTelefonos = (payload = {}) => payload.tlf !== undefined
    || payload.tlf_responsable !== undefined
    || payload.tlf_contacto !== undefined
    || payload.contactos_notificacion !== undefined;

// `prescriptores.notas` son notas INTERNAS del equipo sobre el partner. Un partner
// nunca debe leerlas, ni siquiera las de su propia ficha, así que se eliminan de la
// respuesta salvo para ADMIN/TRABAJADOR.
const esInterno = (req) => req.user?.rol_nombre === 'ADMIN' || req.user?.rol_nombre === 'TRABAJADOR';
const stripNotasSiNoEsInterno = (payload, req) => {
    if (esInterno(req)) return payload;
    const quitar = ({ notas, ...resto }) => resto;
    return Array.isArray(payload) ? payload.map(quitar) : (payload ? quitar(payload) : payload);
};

// Validación del slug de la landing white-label (mismo patrón que el CHECK de
// landing_schema.sql y que el regex de routes/landing.js): minúsculas, números
// y guiones, 3-80 chars, sin empezar/terminar en guión.
const LANDING_SLUG_REGEX = /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/;
// Mismo patrón para el slug público del escaparate de instaladores.
const MARKETPLACE_SLUG_REGEX = /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/;
// Versión del texto de consentimiento del escaparate (para auditar qué aceptó cada instalador).
const MARKETPLACE_CONSENT_VERSION = 1;

// APODERADOS ADICIONALES que pueden firmar por la empresa (`representantes`).
//
// REGLA — aquí NO va el representante principal: ése sigue viviendo en
// `nombre_responsable`/`nif_responsable` (o en `representante_*` si es distinto),
// que es lo que lee el resto de la app. Dos sitios contestando a "quién firma" es
// una contradicción esperando a ocurrir; esto es la lista de los DEMÁS.
// Solo tiene sentido en un SUJETO OBLIGADO, que es quien firma varios documentos
// del lote y puede tener más de un apoderado.
function normalizeRepresentantes(value) {
    let arr = value;
    if (typeof arr === 'string') { try { arr = JSON.parse(arr || '[]'); } catch { arr = []; } }
    return (Array.isArray(arr) ? arr : [])
        .map(r => ({
            nombre: (r?.nombre || '').toString().trim(),
            apellidos: (r?.apellidos || '').toString().trim(),
            nif: (r?.nif || '').toString().trim().toUpperCase(),
            cargo: (r?.cargo || '').toString().trim(),
        }))
        .filter(r => r.nombre || r.apellidos || r.nif)
        .slice(0, 10);
}

// Solo se escribe si el payload lo trae: un PATCH que no habla de apoderados no
// puede borrarlos.
function buildRepresentantesFields(payload) {
    if (payload.representantes === undefined) return {};
    return { representantes: normalizeRepresentantes(payload.representantes) };
}

// Construye los campos de contacto a persistir a partir del payload:
//  · contactos_notificacion: array normalizado de { nombre, tlf, email } (fuente preferente)
//  · espejo del PRIMER contacto en nombre_contacto/tlf_contacto/email_contacto (compatibilidad
//    con el código que aún lee el contacto único).
// Si el payload no trae ni el array ni los campos planos, devuelve {} (no pisa nada en PATCH).
//
// `previos` = los contactos que tenía la ficha antes de guardar: cada persona
// conserva su `id` estable aunque el formulario no lo devuelva (lo apuntan las
// oportunidades en `comercial_contacto_id`). Ver `asignarIdsContactos`.
function buildContactosFields(payload, previos = []) {
    const hasArray = payload.contactos_notificacion !== undefined;
    const hasFlat = payload.nombre_contacto !== undefined
        || payload.tlf_contacto !== undefined
        || payload.email_contacto !== undefined;
    if (!hasArray && !hasFlat) return {};

    let contactos = normalizeContactos(payload.contactos_notificacion);
    // Si no vino el array pero sí los campos planos (otros callers antiguos), reconstituirlo.
    if (!hasArray && hasFlat) {
        contactos = normalizeContactos([{
            nombre: payload.nombre_contacto,
            tlf: payload.tlf_contacto,
            email: payload.email_contacto,
        }]);
    }
    contactos = asignarIdsContactos(contactos, previos);
    const first = contactos[0] || { nombre: '', tlf: '', email: '' };
    return {
        contactos_notificacion: contactos,
        nombre_contacto: first.nombre || null,
        tlf_contacto: first.tlf || null,
        email_contacto: first.email || null,
    };
}

// POST /api/prescriptores/marketplace/refresh -> Recalcular YA las stats del escaparate
// (nº instalaciones, ayuda media, zona…). Normalmente se refresca cada 6h; esto lo
// fuerza al instante tras publicar/dar de alta a un instalador. Solo ADMIN.
router.post('/marketplace/refresh', adminOnly, async (req, res) => {
    try {
        await marketplaceStats.refreshNow();
        res.json({ ok: true });
    } catch (err) {
        console.error('Error refrescando stats del escaparate:', err);
        res.status(500).json({ error: 'No se pudo refrescar el escaparate' });
    }
});

// PATCH /api/prescriptores/:id/web { oculto_web } -> Poner o quitar al instalador de la
// web brokergy.es («Encuentra tu instalador») desde su TARJETA del listado, sin abrir la
// ficha. Solo toca `oculto_web` (el PATCH /:id reescribe la ficha entera). Oculto no es
// borrado: sigue contando en los totales. scripts/prescriptores_oculto_web.sql
router.patch('/:id/web', adminOnly, async (req, res) => {
    try {
        if (typeof req.body?.oculto_web !== 'boolean') {
            return res.status(400).json({ error: 'Falta oculto_web (true/false).' });
        }
        const { data, error } = await supabase.from('prescriptores')
            .update({ oculto_web: req.body.oculto_web })
            .eq('id_empresa', req.params.id)
            .select('id_empresa, oculto_web')
            .maybeSingle();
        if (error) throw error;
        if (!data) return res.status(404).json({ error: 'Partner no encontrado.' });
        res.json(data);
    } catch (err) {
        console.error('Error PATCH oculto_web:', err.message);
        res.status(503).json({ error: 'No se pudo cambiar si sale en la web.' });
    }
});

// GET /api/prescriptores -> Listar prescriptores
router.get('/', enforceAuth, async (req, res) => {
    try {
        let query = supabase.from('prescriptores').select(`
            *,
            acronimo,
            usuarios (nombre, apellidos, nif, email, tlf, activo)
        `).order('created_at', { ascending: false });

        if (req.user.rol_nombre !== 'ADMIN') {
            if (req.user.rol_nombre === 'DISTRIBUIDOR' && req.user.prescriptor_id) {
                // Obtener IDs de instaladores asociados
                const { data: assoc } = await supabase
                    .from('distribuidor_instalador')
                    .select('instalador_id')
                    .eq('distribuidor_id', req.user.prescriptor_id);
                
                const assocIds = assoc ? assoc.map(a => a.instalador_id) : [];
                // Solo mostramos los instaladores asociados, no al propio distribuidor
                query = query.in('id_empresa', assocIds);
            } else {
                query = query.eq('representante_legal_id', req.user.id_usuario);
            }
        }

        const { data, error } = await query;
        if (error) throw error;
        res.json(stripNotasSiNoEsInterno(data, req));
    } catch (err) {
        console.error('Error GET prescriptores:', err);
        res.status(500).json({ error: 'Error al recuperar prescriptores' });
    }
});

// POST /api/prescriptores/logos { ids: [a, b], tengo: { a: h1 } } -> { a: { h, src? }, b: { h: null } }
//
// Los logos para PINTAR A 24 px en un listado (filtro y filas de Clientes). Los
// originales pesan 8 MB entre todos (data URL a tamaño de papel: se imprimen en
// las propuestas), así que el navegador los reduce UNA vez, se queda la miniatura
// y la próxima vez manda su huella en `tengo`: solo vuelve `src` del logo que ha
// cambiado. Es POST porque con 50 partners los ids y sus huellas no caben con
// holgura en una URL (ver «.in() por lotes»). `h: null` = esa empresa no tiene
// logo (que pinte las iniciales).
// La huella y el logo se guardan aquí 10 minutos para no pedirle a Supabase los
// 8 MB en cada visita; el PATCH del logo vacía su entrada.
const crypto = require('crypto');
const LOGOS_TTL_MS = 10 * 60 * 1000;
const cacheLogos = new Map(); // id_empresa -> { h, src, at }
router.post('/logos', enforceAuth, async (req, res) => {
    try {
        let ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).map(s => String(s).trim())
            .filter(s => /^[\w-]{1,64}$/.test(s));
        ids = [...new Set(ids)].slice(0, 300);
        // Un partner solo ve a sus clientes, y esos solo llevan SU empresa.
        if (!esInterno(req)) ids = ids.filter(id => String(id) === String(req.user.prescriptor_id || ''));
        if (!ids.length) return res.json({});

        const ahora = Date.now();
        const faltan = ids.filter(id => !(cacheLogos.get(id)?.at > ahora - LOGOS_TTL_MS));
        if (faltan.length) {
            const { data, error } = await supabase.from('prescriptores')
                .select('id_empresa, logo_empresa').in('id_empresa', faltan);
            if (error) throw error;
            const porId = new Map((data || []).map(p => [String(p.id_empresa), p.logo_empresa]));
            for (const id of faltan) {
                const src = porId.get(id) || null;
                const h = src ? crypto.createHash('md5').update(src).digest('hex').slice(0, 12) : null;
                cacheLogos.set(id, { h, src, at: ahora });
            }
        }

        const tengo = req.body?.tengo && typeof req.body.tengo === 'object' ? req.body.tengo : {};
        const out = {};
        for (const id of ids) {
            const { h, src } = cacheLogos.get(id);
            out[id] = (h && tengo[id] !== h) ? { h, src } : { h };
        }
        res.json(out);
    } catch (err) {
        console.error('Error POST logos de prescriptores:', err.message);
        res.status(503).json({ error: 'No se pudieron leer los logos' });
    }
});

// GET /api/prescriptores/:id/instaladores -> Listar instaladores de un distribuidor
router.get('/:id/instaladores', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;
        
        // Seguridad: solo el admin o el propio distribuidor pueden ver esto
        if (req.user.rol_nombre !== 'ADMIN' && req.user.prescriptor_id !== id) {
            return res.status(403).json({ error: 'No autorizado' });
        }

        const { data: assoc, error: assocErr } = await supabase
            .from('distribuidor_instalador')
            .select(`
                cod_cliente_interno,
                instalador_id,
                prescriptores!distribuidor_instalador_instalador_id_fkey (
                    *,
                    usuarios (nombre, apellidos, email, tlf, activo)
                )
            `)
            .eq('distribuidor_id', id);
        
        if (assocErr) throw assocErr;
        
        // Formatear la salida para que sea un array de objetos planos con la data del instalador + el cod_interno
        const formatted = (assoc || []).map(a => ({
            ...(a.prescriptores || {}),
            cod_cliente_interno: a.cod_cliente_interno
        }));

        res.json(formatted);
    } catch (err) {
        console.error('Error GET instaladores asociados:', err);
        res.status(500).json({ error: 'Error al recuperar instaladores asociados' });
    }
});

// GET /api/prescriptores/:id/expedientes -> los expedientes de este partner, para su ficha.
//
// Son los suyos por CUALQUIERA de sus dos papeles (04/12/2026): PRESCRIPTOR de la
// oportunidad (de quién viene la obra) o INSTALADOR (el asociado de la oportunidad o el
// `instalacion.instalador_id` del expediente). Antes solo contaba el último, y a un
// instalador que además prescribe le faltaban obras: INSTALACIONES MIGUELTURRA tenía 34
// en su ficha y 46 de verdad. Cada fila dice su `papel`.
//
// `radar`: lo que le TOCA a cada expediente según el radar del parte diario
// (`seguimientoRadar.escanear`, acotado a estos ids): el mismo criterio que la pestaña
// Seguimiento, no uno paralelo. `null` = no se ha podido mirar (y la ficha lo dice);
// `[]` = nada pendiente. Nunca se inventa un «al día» (regla 38).
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SEL_EXP_PARTNER = [
    'id', 'numero_expediente', 'estado', 'created_at', 'cliente_id', 'oportunidad_id', 'lote_id',
    'ins_id:instalacion->>instalador_id', 'direccion:instalacion->>direccion', 'municipio:instalacion->>municipio',
    'cee_ini:seguimiento->>cee_inicial', 'cee_fin:seguimiento->>cee_final',
].join(',');

router.get('/:id/expedientes', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;

        // Seguridad: los expedientes son INTERNOS de Brokergy. La trazabilidad de
        // expedientes de un instalador es solo para el equipo interno (ADMIN o
        // TRABAJADOR); un partner no debe ver ni acceder a expedientes (ni
        // siquiera a la lista de los suyos).
        if (req.user.rol_nombre !== 'ADMIN' && req.user.rol_nombre !== 'TRABAJADOR') {
            return res.status(403).json({ error: 'No autorizado' });
        }
        // Va dentro de un filtro `.or()`: solo un UUID, nada que se pueda colar.
        if (!UUID_RE.test(String(id))) return res.status(400).json({ error: 'Partner no válido' });

        const { enLotes } = require('../utils/consultaLotes');

        // 1 · Sus oportunidades, como prescriptor o como instalador asociado.
        const { data: ops, error: opErr } = await supabase
            .from('oportunidades')
            .select('id, id_oportunidad, prescriptor_id, instalador_asociado_id')
            .or(`prescriptor_id.eq.${id},instalador_asociado_id.eq.${id}`);
        if (opErr) throw opErr;
        const opPorId = new Map((ops || []).map(o => [o.id, o]));

        // 2 · Los expedientes de esas oportunidades + los que le tienen de instalador.
        const [porOp, porIns] = await Promise.all([
            enLotes([...opPorId.keys()], (t) => supabase.from('expedientes').select(SEL_EXP_PARTNER).in('oportunidad_id', t)),
            supabase.from('expedientes').select(SEL_EXP_PARTNER).eq('instalacion->>instalador_id', id)
                .then(r => { if (r.error) throw r.error; return r.data || []; }),
        ]);
        const exps = [...new Map([...porOp, ...porIns].map(e => [e.id, e])).values()];

        // Las oportunidades de los que llegaron solo por `instalacion` (para el nº de OP
        // y el otro papel), los clientes, los lotes y los otros partners: una consulta
        // por cosa, no una por expediente.
        const opsQueFaltan = exps.map(e => e.oportunidad_id).filter(o => o && !opPorId.has(o));
        const [opsExtra, clis, lotes] = await Promise.all([
            enLotes(opsQueFaltan, (t) => supabase.from('oportunidades')
                .select('id, id_oportunidad, prescriptor_id, instalador_asociado_id').in('id', t)),
            enLotes(exps.map(e => e.cliente_id), (t) => supabase.from('clientes')
                .select('id_cliente, nombre_razon_social, apellidos, direccion, municipio, provincia').in('id_cliente', t)),
            enLotes(exps.map(e => e.lote_id), (t) => supabase.from('lotes')
                .select('id, codigo, estado').in('id', t)),
        ]);
        opsExtra.forEach(o => opPorId.set(o.id, o));
        const cliMap = new Map(clis.map(c => [c.id_cliente, c]));
        const loteMap = new Map(lotes.map(l => [l.id, l]));

        // El OTRO partner de cada obra (el instalador si este prescribe, y al revés).
        const otroDe = (e) => {
            const o = opPorId.get(e.oportunidad_id) || {};
            const ins = o.instalador_asociado_id || e.ins_id || null;
            const pres = o.prescriptor_id || null;
            return {
                instalador_id: ins && String(ins) !== String(id) ? String(ins) : null,
                prescriptor_id: pres && String(pres) !== String(id) ? String(pres) : null,
            };
        };
        const otrosIds = [...new Set(exps.flatMap(e => Object.values(otroDe(e))).filter(Boolean))];
        const otros = await enLotes(otrosIds, (t) => supabase.from('prescriptores')
            .select('id_empresa, razon_social, acronimo').in('id_empresa', t));
        const nombreDe = new Map(otros.map(p => [String(p.id_empresa), p.acronimo || p.razon_social]));

        // 3 · Lo que le toca a cada uno, con el criterio del parte diario.
        let radarPorExp = null;
        try {
            const radar = require('../services/seguimientoRadar');
            const filas = await radar.escanear({ expedienteIds: exps.map(e => e.id) });
            radarPorExp = new Map();
            for (const f of filas) {
                const def = radar.BLOQUES[f.bloque] || {};
                const l = radarPorExp.get(f.expediente_id) || [];
                l.push({
                    bloque: f.bloque, emoji: def.emoji || null, titulo: def.titulo || f.bloque,
                    orden: def.orden ?? 99, detalle: f.detalle || null, dias: f.dias,
                    vencida: !!f.vencida, responsable: f.responsable || null,
                    accion: f.accion?.label || null, scope: f.scope || null,
                });
                radarPorExp.set(f.expediente_id, l);
            }
        } catch (err) {
            console.warn('[prescriptores] radar de la ficha:', err.message);
        }

        const result = exps
            .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
            .map(e => {
                const c = cliMap.get(e.cliente_id);
                const o = opPorId.get(e.oportunidad_id) || {};
                const papel = [];
                if (String(o.prescriptor_id || '') === String(id)) papel.push('prescriptor');
                if (String(o.instalador_asociado_id || '') === String(id) || String(e.ins_id || '') === String(id)) papel.push('instalador');
                const otro = otroDe(e);
                const lote = e.lote_id ? loteMap.get(e.lote_id) : null;
                return {
                    id: e.id,
                    numero_expediente: e.numero_expediente,
                    id_oportunidad: o.id_oportunidad || null,
                    estado: e.estado,
                    created_at: e.created_at,
                    lote_id: e.lote_id || null,
                    lote_codigo: lote?.codigo || null,
                    lote_estado: lote?.estado || null,
                    papel,
                    instalador_nombre: otro.instalador_id ? (nombreDe.get(otro.instalador_id) || null) : null,
                    prescriptor_nombre: otro.prescriptor_id ? (nombreDe.get(otro.prescriptor_id) || null) : null,
                    cliente_nombre: c ? `${c.nombre_razon_social || ''} ${c.apellidos || ''}`.replace(/\s+/g, ' ').trim() : null,
                    cliente_municipio: c?.municipio || null,
                    cliente_provincia: c?.provincia || null,
                    // La de la obra; si no la tiene, la del cliente (lo mismo que hace el radar).
                    direccion: (e.direccion || '').trim() || (c?.direccion || '').trim() || null,
                    municipio: (e.municipio || '').trim() || c?.municipio || null,
                    cee_inicial: e.cee_ini || null,
                    cee_final: e.cee_fin || null,
                    radar: radarPorExp
                        ? (radarPorExp.get(e.id) || []).sort((a, b) => a.orden - b.orden)
                        : null,
                };
            });

        res.json(result);
    } catch (err) {
        console.error('Error GET prescriptor expedientes:', err);
        res.status(503).json({ error: 'No se han podido leer los expedientes del partner. Inténtalo en un momento.' });
    }
});

// GET /api/prescriptores/:id/expedientes-certificador
// Seguimiento del certificador: sus expedientes y en qué punto está cada CEE
// (inicial y final), para ver de un vistazo qué falta por presentar o registrar.
// Lo consulta el equipo interno desde la ficha del certificador, y el propio
// certificador desde su panel — pero SOLO de sí mismo. Sin importes: el
// certificador no ve dinero (ver `roleFlags`).
router.get('/:id/expedientes-certificador', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const esInterno = req.user.rol_nombre === 'ADMIN' || req.user.rol_nombre === 'TRABAJADOR';
        const esElMismo = String(req.user.prescriptor_id || '') === String(id);
        if (!esInterno && !esElMismo) return res.status(403).json({ error: 'No autorizado' });

        const { data: exps, error } = await supabase
            .from('expedientes')
            .select('id, numero_expediente, estado, created_at, updated_at, cliente_id, seguimiento, documentacion, prioridad, instalacion')
            .eq('cee->>certificador_id', id)
            .order('created_at', { ascending: false });

        if (error) throw error;

        const cliIds = [...new Set((exps || []).map(e => e.cliente_id).filter(Boolean))];
        const cliMap = {};
        if (cliIds.length > 0) {
            const { data: clis } = await supabase
                .from('clientes')
                .select('id_cliente, nombre_razon_social, apellidos, municipio, provincia, direccion')
                .in('id_cliente', cliIds);
            (clis || []).forEach(c => { cliMap[c.id_cliente] = c; });
        }

        const result = (exps || []).map(e => {
            const c = cliMap[e.cliente_id];
            const seg = e.seguimiento || {};
            const doc = e.documentacion || {};
            const inst = e.instalacion || {};
            // La dirección que le importa al certificador es la de la INSTALACIÓN
            // (donde va a hacer la visita), no el domicilio del cliente.
            const direccion = (inst.direccion || c?.direccion || '').trim() || null;
            const municipio = (inst.municipio || c?.municipio || '').trim() || null;
            return {
                id: e.id,
                numero_expediente: e.numero_expediente,
                estado: e.estado,
                prioridad: e.prioridad || 'NORMAL',
                created_at: e.created_at,
                cliente_nombre: c ? `${c.nombre_razon_social || ''} ${c.apellidos || ''}`.trim() : null,
                direccion,
                // El CEE inicial tiene que estar registrado ANTES de que empiece la
                // obra: es lo que marca la urgencia real del certificado.
                fecha_prevista_inicio: inst.fecha_prevista_inicio || null,
                fecha_prevista_fin: inst.fecha_prevista_fin || null,
                cliente_municipio: municipio,
                cliente_provincia: (inst.provincia || c?.provincia || '').trim() || null,
                // Los expedientes que nunca han arrancado el CEE no tienen la clave.
                cee_inicial: seg.cee_inicial || 'PTE_ENVIO_CERT',
                cee_final: seg.cee_final || 'PTE_ENVIO_CERT',
                // La fecha de registro se sella en `documentacion`, pero los expedientes
                // anteriores a ese sellado solo tienen el timestamp de la transición de
                // subestado. Se usa como respaldo antes de dar la fecha por perdida.
                fecha_registro_cee_inicial: doc.fecha_registro_cee_inicial || seg.cee_inicial_ts?.REGISTRADO || null,
                fecha_registro_cee_final: doc.fecha_registro_cee_final || seg.cee_final_ts?.REGISTRADO || null,
            };
        });

        res.json(result);
    } catch (err) {
        console.error('Error GET expedientes del certificador:', err);
        res.status(500).json({ error: 'Error al recuperar los expedientes del certificador' });
    }
});

// ─── Facturación del certificador (conciliación mensual) ─────────────────────
// Todo lo que sigue mueve DINERO, así que es `adminOnly`: ni el TRABAJADOR ni,
// por supuesto, el propio certificador ven estos importes (ver `roleFlags`).

// GET /api/prescriptores/:id/facturacion-certificador?mes=YYYY-MM
// Lo devengado ese mes + el arrastre sin facturar de meses anteriores + los
// totales calculados para cotejarlos con el pie de la factura recibida.
// ─── El CONVENIO CAE con el Sujeto Obligado ─────────────────────────────────────
// Es la pieza "E{n}-1" del paquete de cada actuación: el MISMO documento en las
// cinco actuaciones de un lote y en todos los lotes de ese S.O. Vive en su ficha
// porque se firma una vez y se cita siempre. Dónde se guarda el fichero y cómo se
// sella lo decide `services/convenioCae.js` — de ahí tira también el script que
// registra los convenios que ya existían dentro de las carpetas E{n}.
//
// PUT /api/prescriptores/:id/convenio-cae — { base64, fileName } | { link }
router.put('/:id/convenio-cae', adminOnly, async (req, res) => {
    try {
        const { base64, fileName, link } = req.body || {};
        const { registrarConvenio } = require('../services/convenioCae');
        const data = await registrarConvenio(req.params.id, {
            buffer: base64 ? Buffer.from(String(base64).split(',').pop(), 'base64') : null,
            link,
            fileName,
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        console.error('Error PUT convenio CAE:', err.message);
        const code = /debe ser|Falta|enlace/.test(err.message) ? 400 : 500;
        res.status(code).json({ error: err.message || 'No se pudo guardar el convenio CAE' });
    }
});

// ─── El CONTRATO firmado con un CERTIFICADOR ────────────────────────────────────
// Mismo patrón que el convenio del S.O., con una diferencia: aquí importa QUIÉN
// ha firmado. Un contrato a medio firmar no obliga a nadie, así que el slot no
// pasa a verde hasta que consten las DOS firmas — la del certificador y la de
// Brokergy. La del PDF se lee sola (`utils/firmasPdf`, sin coste); la del papel
// escaneado la confirma una persona y queda sellada con su nombre.
//
// PUT /api/prescriptores/:id/contrato
//   { base64, fileName }  → sube el PDF y lee sus firmas
//   { link }              → apunta uno que ya está en Drive ('' lo quita)
//   { manual: { certificador?, brokergy? } } → quién consta que ha firmado a mano
router.put('/:id/contrato', adminOnly, async (req, res) => {
    try {
        const { base64, fileName, link, manual } = req.body || {};
        const { registrarContrato } = require('../services/contratoCertificador');
        // Quién confirma queda sellado: una confirmación a mano es una declaración
        // de una persona, no una comprobación, y tiene que saberse de quién es.
        const perfil = req.user?.perfilCompleto || {};
        const quien = [perfil.nombre, perfil.apellidos].filter(Boolean).join(' ').trim()
            || req.user?.email || null;
        const data = await registrarContrato(req.params.id, {
            buffer: base64 ? Buffer.from(String(base64).split(',').pop(), 'base64') : null,
            link,
            fileName,
            manual: manual || null,
            quien,
        });
        res.json({ ok: true, ...data });
    } catch (err) {
        console.error('Error PUT contrato certificador:', err.message);
        const code = /debe ser|Falta|enlace|Todavía|No se encontró/.test(err.message) ? 400 : 500;
        res.status(code).json({ error: err.message || 'No se pudo guardar el contrato' });
    }
});

router.get('/:id/facturacion-certificador', adminOnly, async (req, res) => {
    try {
        const data = await certificadorFacturacion.buildFacturacion(req.params.id, req.query.mes);
        res.json(data);
    } catch (err) {
        console.error('Error GET facturación del certificador:', err);
        res.status(500).json({ error: err.message || 'Error al calcular la facturación del certificador' });
    }
});

// PATCH /api/prescriptores/:id/facturacion-certificador/tarifas
router.patch('/:id/facturacion-certificador/tarifas', adminOnly, async (req, res) => {
    try {
        const tarifas = await certificadorFacturacion.saveTarifas(req.params.id, req.body || {});
        res.json({ ok: true, tarifas });
    } catch (err) {
        console.error('Error PATCH tarifas del certificador:', err);
        res.status(400).json({ error: err.message || 'No se pudieron guardar las tarifas' });
    }
});

// ─── Tarifas de VERIFICACIÓN ────────────────────────────────────────────────
// Lo que cobra un verificador según cuántas actuaciones vayan juntas. Es la
// referencia con la que se contrasta su oferta y su factura, así que son
// importes: adminOnly, igual que las tarifas del certificador. Esta ficha la
// puede abrir el propio partner.
router.get('/:id/tarifas-verificacion', adminOnly, async (req, res) => {
    try {
        res.json(await tarifasVerificacion.getTarifas(req.params.id));
    } catch (err) {
        console.error('Error GET tarifas de verificación:', err.message);
        res.status(500).json({ error: 'No se pudieron leer las tarifas de verificación' });
    }
});

router.put('/:id/tarifas-verificacion', adminOnly, async (req, res) => {
    try {
        // Quién la tecleó queda sellado: una tarifa es lo que alguien dice que le
        // han pasado, y meses después hace falta saber a quién preguntarle.
        const perfil = req.user?.perfilCompleto || {};
        const quien = [perfil.nombre, perfil.apellidos].filter(Boolean).join(' ').trim()
            || req.user?.email || null;
        res.json(await tarifasVerificacion.saveTarifas(req.params.id, req.body || {}, quien));
    } catch (err) {
        console.error('Error PUT tarifas de verificación:', err.message);
        res.status(400).json({ error: err.message || 'No se pudieron guardar las tarifas de verificación' });
    }
});

// POST /api/prescriptores/:id/facturacion-certificador/conciliar
// Recibe la factura ya parseada en el navegador (pdf.js) y propone el
// emparejamiento con los expedientes. NO escribe nada: es una propuesta que el
// admin confirma antes de sellar.
router.post('/:id/facturacion-certificador/conciliar', adminOnly, async (req, res) => {
    try {
        const { numero, fecha, items, nifs } = req.body || {};
        const out = await certificadorFacturacion.conciliarFactura(req.params.id, { numero, fecha, items, nifs });
        res.json(out);
    } catch (err) {
        console.error('Error POST conciliar factura:', err);
        res.status(400).json({ error: err.message || 'No se pudo conciliar la factura' });
    }
});

// POST /api/prescriptores/:id/facturacion-certificador/sellar
// Marca conceptos como facturados. Es lo que impide pagar dos veces el mismo
// registro y lo que hace que lo no facturado arrastre al mes siguiente.
router.post('/:id/facturacion-certificador/sellar', adminOnly, async (req, res) => {
    try {
        const { factura, fecha, conceptos } = req.body || {};
        const usuario = req.user?.email || req.user?.id_usuario || null;
        const out = await certificadorFacturacion.sellar(req.params.id, { factura, fecha, conceptos, usuario });
        res.json({ ok: true, ...out });
    } catch (err) {
        console.error('Error POST sellar facturación:', err);
        res.status(400).json({ error: err.message || 'No se pudo sellar la facturación' });
    }
});

// POST /api/prescriptores/:id/facturacion-certificador/desellar
router.post('/:id/facturacion-certificador/desellar', adminOnly, async (req, res) => {
    try {
        const { expediente_id, concepto } = req.body || {};
        const out = await certificadorFacturacion.desellar(req.params.id, { expediente_id, concepto });
        res.json(out);
    } catch (err) {
        console.error('Error POST desellar facturación:', err);
        res.status(400).json({ error: err.message || 'No se pudo quitar el sello' });
    }
});

// GET /api/prescriptores/check-internal-number -> Comprobar si un número de cliente ya existe en la red del distribuidor
router.get('/check-internal-number', enforceAuth, async (req, res) => {
    try {
        const { number, installerId } = req.query;
        const distribuidorId = req.user.prescriptor_id;

        console.log('[Backend] Checking internal number:', { number, installerId, distribuidorId });

        if (!distribuidorId) return res.json({ exists: false });
        if (!number) return res.json({ exists: false });

        let query = supabase
            .from('distribuidor_instalador')
            .select(`
                cod_cliente_interno,
                instalador_id,
                prescriptores!distribuidor_instalador_instalador_id_fkey (acronimo, razon_social)
            `)
            .eq('distribuidor_id', distribuidorId)
            .eq('cod_cliente_interno', number);
        
        // Si nos pasan un installerId, excluimos a ese mismo instalador de la búsqueda (por si es su propio número)
        if (installerId && installerId !== 'null' && installerId !== 'undefined') {
            query = query.neq('instalador_id', installerId);
        }

        const { data: results, error } = await query.limit(1);

        if (error) {
            console.error('[Backend] Error checking internal number:', error);
            // Intentar sin el join por si acaso falla la relación
            const { data: simpleData, error: simpleError } = await supabase
                .from('distribuidor_instalador')
                .select('instalador_id')
                .eq('distribuidor_id', distribuidorId)
                .eq('cod_cliente_interno', number)
                .limit(1);
            
            if (simpleError) throw simpleError;
            if (simpleData && simpleData.length > 0) {
                return res.json({ 
                    exists: true, 
                    installerName: 'otro instalador',
                    installerId: simpleData[0].instalador_id
                });
            }
            return res.json({ exists: false });
        }

        console.log('[Backend] Query result:', results);

        if (results && results.length > 0) {
            const data = results[0];
            const name = data.prescriptores?.acronimo || data.prescriptores?.razon_social || 'otro instalador';
            return res.json({ 
                exists: true, 
                installerName: name,
                installerId: data.instalador_id
            });
        }

        res.json({ exists: false });
    } catch (err) {
        console.error('Error checking internal number:', err);
        res.status(500).json({ error: 'Error al verificar el número interno' });
    }
});

// POST /api/prescriptores/update-internal-number -> Actualizar el número de cliente interno de un instalador
router.post('/update-internal-number', enforceAuth, async (req, res) => {
    try {
        const { installerId, number } = req.body;
        const distribuidorId = req.user.prescriptor_id;

        console.log('[Backend] Updating internal number:', { installerId, number, distribuidorId });

        if (!distribuidorId || !installerId) {
            return res.status(400).json({ error: 'Faltan parámetros requeridos' });
        }

        const { error } = await supabase
            .from('distribuidor_instalador')
            .update({ cod_cliente_interno: number || null })
            .eq('distribuidor_id', distribuidorId)
            .eq('instalador_id', installerId);

        if (error) {
            console.error('[Backend] Error updating internal number:', error);
            throw error;
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error updating internal number:', err);
        res.status(500).json({ error: 'Error al actualizar el número interno' });
    }
});

// POST /api/prescriptores/:id/instaladores/asociar -> Asociar instalador existente (solo admin)
router.post('/:id/instaladores/asociar', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'ADMIN') {
            return res.status(403).json({ error: 'No autorizado. Solo administrador.' });
        }
        
        const { id: distribuidor_id } = req.params;
        const { instalador_id } = req.body;

        if (!instalador_id) return res.status(400).json({ error: 'Falta instalador_id' });

        const { error } = await supabase
            .from('distribuidor_instalador')
            .insert([{ distribuidor_id, instalador_id }]);
            
        if (error) {
            if (error.code === '23505') return res.status(400).json({ error: 'Este instalador ya está asociado al distribuidor.' });
            throw error;
        }

        res.json({ success: true });
    } catch (err) {
        console.error('Error POST asociar instalador:', err);
        res.status(500).json({ error: 'Error al asociar instalador' });
    }
});

// POST /api/prescriptores/asociar-mi-red -> El distribuidor asocia un instalador existente a su propia red
router.post('/asociar-mi-red', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'DISTRIBUIDOR' || !req.user.prescriptor_id) {
            return res.status(403).json({ error: 'Solo distribuidores pueden realizar esta acción.' });
        }

        const { instalador_id } = req.body;
        if (!instalador_id) return res.status(400).json({ error: 'Falta instalador_id' });

        const { error } = await supabase
            .from('distribuidor_instalador')
            .insert([{ 
                distribuidor_id: req.user.prescriptor_id, 
                instalador_id 
            }]);
            
        if (error) {
            if (error.code === '23505') return res.status(400).json({ error: 'Este instalador ya está en tu red.' });
            throw error;
        }

        // Recuperar datos del instalador para devolverlo
        const { data: inst } = await supabase.from('prescriptores').select('*').eq('id_empresa', instalador_id).single();

        res.json({ success: true, prescriptor: inst });
    } catch (err) {
        console.error('Error POST asociar-mi-red:', err);
        res.status(500).json({ error: 'Error al vincular instalador' });
    }
});

// POST /api/prescriptores -> Crear prescriptor
router.post('/', enforceAuth, async (req, res) => {
    try {
        // Validación básica (solo ADMIN por ahora o auto-alta)
        if (req.user.rol_nombre !== 'ADMIN') {
             return res.status(403).json({ error: 'No autorizado para crear prescriptores.' });
        }

        const payload = req.body;
        // Si no se asigno representante, se deja nulo por si aplica.
        // Si es_autonomo, algunos datos podrian heredarse en el front o aqui.
        
        const { data, error } = await supabase.from('prescriptores').insert([payload]).select();
        
        if (error) throw error;
        res.status(201).json(data[0]);
    } catch (err) {
        console.error('Error POST prescriptores:', err);
        res.status(500).json({ error: 'Error al crear prescriptor', details: err.message });
    }
});

// POST /api/prescriptores/avanzado -> Crea usuario auth + perfil + empresa
router.post('/avanzado', enforceAuth, async (req, res) => {
    try {
        // Permitimos ADMIN y DISTRIBUIDOR
        if (req.user.rol_nombre !== 'ADMIN' && req.user.rol_nombre !== 'DISTRIBUIDOR') {
             return res.status(403).json({ error: 'No autorizado para crear.' });
        }

        const payload = req.body;
        let finalRepresentanteId = payload.representante_legal_id;

        // --- DETECCIÓN DE DUPLICADOS (CIF o Email) ---
        const orQuery = [];
        if (payload.cif) orQuery.push(`cif.eq."${payload.cif}"`);
        if (payload.email) orQuery.push(`email.eq."${payload.email}"`);
        
        if (orQuery.length > 0) {
            const { data: existing } = await supabase
                .from('prescriptores')
                .select('*')
                .or(orQuery.join(','))
                .maybeSingle();

            if (existing) {
                // Comprobamos si YA está asociado al distribuidor actual
                let isAlreadyAssoc = false;
                if (req.user.prescriptor_id) {
                    const { data: assoc } = await supabase
                        .from('distribuidor_instalador')
                        .select('*')
                        .eq('distribuidor_id', req.user.prescriptor_id)
                        .eq('instalador_id', existing.id_empresa)
                        .maybeSingle();
                    isAlreadyAssoc = !!assoc;
                }

                if (isAlreadyAssoc) {
                    return res.status(409).json({ 
                        error: 'Este instalador ya existe en tu lista de partners.',
                        code: 'ALREADY_IN_YOUR_LIST'
                    });
                }

                // Caso especial: DISTRIBUIDOR intenta crear un partner que existe en el sistema general
                if (req.user.rol_nombre?.toUpperCase() === 'DISTRIBUIDOR') {
                    return res.status(409).json({ 
                        code: 'OFFER_ASSOCIATION',
                        error: 'Este partner ya pertenece a la red de BROKERGY',
                        existing 
                    });
                }

                return res.status(409).json({ 
                    error: `Ya existe un partner registrado con este ${payload.cif === existing.cif ? 'CIF' : 'Email'}.`,
                    code: 'DUPLICATE_ENTRY',
                    existing 
                });
            }
        }

        // 1. Si es nuevo usuario, lo creamos
        if (payload.nuevo_usuario) {
            // Generar nuevo usuario en Auth
            const authRes = await supabase.auth.admin.createUser({
                email: payload.usuario_email,
                password: payload.usuario_password,
                email_confirm: true // bypass confirmación
            });

            if (authRes.error) throw new Error(`Auth Error: ${authRes.error.message}`);
            const newAuthUserId = authRes.data.user.id;

            // Conseguir el ID de rol acorde al "tipo_empresa"
            let roleToSearch = payload.tipo_empresa === 'OTRO' ? 'ASESORIA' : payload.tipo_empresa;
            let { data: roleData } = await supabase.from('roles').select('id_rol').eq('nombre_rol', roleToSearch).maybeSingle();
            
            if (!roleData) {
                let { data: fb } = await supabase.from('roles').select('id_rol').eq('nombre_rol', 'DISTRIBUIDOR').single();
                roleData = fb;
            }

            // Insertar en tabla usuarios
            const { data: newUserDB, error: newUserErr } = await supabase.from('usuarios').insert([{
                auth_user_id: newAuthUserId,
                id_rol: roleData.id_rol,
                nombre: payload.usuario_nombre,
                apellidos: payload.usuario_apellidos,
                nif: payload.usuario_nif,
                email: payload.usuario_email,
                tlf: payload.usuario_tlf,
                ccaa: payload.ccaa,
                provincia: payload.provincia,
                municipio: payload.municipio,
                direccion: payload.direccion,
                codigo_postal: payload.codigo_postal
            }]).select().single();

            if (newUserErr) {
                await supabase.auth.admin.deleteUser(newAuthUserId);
                throw new Error(`User DB Error: ${newUserErr.message}`);
            }

            finalRepresentanteId = newUserDB.id_usuario;
        }

        // 2. Insertar empresa (prescriptores)
        let empresaPayload = {
            es_autonomo: payload.es_autonomo,
            razon_social: payload.es_autonomo ? `${payload.usuario_nombre || payload.nombre_responsable || ''} ${payload.usuario_apellidos || payload.apellidos_responsable || ''}`.trim() : payload.razon_social,
            acronimo: payload.acronimo,
            cif: payload.es_autonomo ? (payload.usuario_nif || payload.cif) : payload.cif,
            email: payload.es_autonomo ? payload.usuario_email : payload.email,
            tlf: payload.es_autonomo ? payload.usuario_tlf : payload.tlf,
            sitio_web: payload.sitio_web,
            representante_legal_id: finalRepresentanteId,
            ccaa: payload.ccaa,
            provincia: payload.provincia,
            municipio: payload.municipio,
            direccion: payload.direccion,
            codigo_postal: payload.codigo_postal,
            tipo_empresa: payload.tipo_empresa,
            marca_referencia: payload.marca_referencia,
            marca_secundaria: payload.marca_secundaria,
            tiene_carnet_rite: payload.tiene_carnet_rite || false,
            numero_carnet_rite: payload.numero_carnet_rite,
            // Instalador habilitado que firma por él si no está habilitado en Industria.
            instalador_rite_id: payload.instalador_rite_id || null,
            cargo: payload.cargo,
            // Persona de contacto: nombre_responsable/apellidos_responsable/nif_responsable/
            // cargo YA eran esto (con etiqueta confusa en pantalla); se le suman su propio
            // teléfono/email. Es, por defecto, también quien firma el CIFO — ver
            // representante_distinto más abajo.
            nombre_responsable: payload.nombre_responsable,
            apellidos_responsable: payload.apellidos_responsable,
            nif_responsable: payload.nif_responsable,
            tlf_responsable: payload.tlf_responsable,
            email_responsable: payload.email_responsable,
            // Representante legal, SOLO si es una persona distinta de la de contacto
            // (si no, el firmante del CIFO es la persona de contacto de arriba).
            representante_distinto: payload.representante_distinto || false,
            representante_nombre: payload.representante_nombre,
            representante_apellidos: payload.representante_apellidos,
            representante_dni: payload.representante_dni,
            ...buildRepresentantesFields(payload),
            precio_referencia: payload.precio_referencia ?? null,
            codigo_identificacion: payload.codigo_identificacion ?? null,
            logo_empresa: payload.logo_empresa,
            contacto_alternativo_activo: payload.contacto_alternativo_activo || false,
            ...buildContactosFields(payload),
            contacto_notificaciones_activas: payload.contacto_notificaciones_activas || false,
            tecnico_firmante_distinto: payload.tecnico_firmante_distinto || false,
            tecnico_firmante_nombre: payload.tecnico_firmante_nombre,
            tecnico_firmante_apellidos: payload.tecnico_firmante_apellidos,
            tecnico_firmante_dni: payload.tecnico_firmante_dni,
            tecnico_firmante_carnet_rite: payload.tecnico_firmante_carnet_rite,
            // Otros técnicos habilitados que también pueden firmar la memoria.
            tecnicos_firmantes_rite: limpiarTecnicosRite(payload.tecnicos_firmantes_rite),
            // Técnico competente (CERTIFICADOR): lo que le acredita para suscribir
            // un CEE. El carnet RITE es de instaladores y aquí no dice nada.
            // La EMPRESA en la que ejerce, si ejerce en una: `razon_social` es
            // el nombre de quien FIRMA y no se le puede dar dos significados.
            empresa_razon_social: payload.empresa_razon_social,
            empresa_cif: payload.empresa_cif,
            titulacion: payload.titulacion,
            colegio_profesional: payload.colegio_profesional,
            numero_colegiado: payload.numero_colegiado,
            registro_tecnico_competente: payload.registro_tecnico_competente,
            // Recién creado no tiene clientes: solo vale para los que vengan (y lo
            // decide el equipo, ver PATCH).
            avisos_al_partner: esInterno(req) && (payload.avisos_al_partner === true || payload.avisos_al_partner === 'true'),
        };

        console.log(`[Avanzado] Creando Empresa:`, empresaPayload);
        const { data: empData, error: empErr } = await supabase.from('prescriptores').insert([empresaPayload]).select();
        
        if (empErr) {
             console.error('[Avanzado] Error Supabase:', empErr);
             throw new Error(`Enterprise Error: ${empErr.message}`);
        }
        
        const nuevoPrescriptor = empData[0];

        console.log(`[Avanzado] Empresa creada OK:`, nuevoPrescriptor);

        // 3. Asociar instaladores si es DISTRIBUIDOR
        if (nuevoPrescriptor.tipo_empresa === 'DISTRIBUIDOR' && payload.instaladores_asociados?.length > 0) {
            const inserts = payload.instaladores_asociados.map(instId => ({
                distribuidor_id: nuevoPrescriptor.id_empresa,
                instalador_id: instId
            }));
            await supabase.from('distribuidor_instalador').insert(inserts);
        }

        // 4. Asociar automáticamente si quien crea es un DISTRIBUIDOR y ha creado un nuevo INSTALADOR
        if (req.user.rol_nombre === 'DISTRIBUIDOR' && nuevoPrescriptor.tipo_empresa === 'INSTALADOR') {
            await supabase.from('distribuidor_instalador').insert([{
                distribuidor_id: req.user.prescriptor_id,
                instalador_id: nuevoPrescriptor.id_empresa
            }]);
            console.log(`[Avanzado] Nuevo Instalador ${nuevoPrescriptor.id_empresa} asociado automáticamente al distribuidor ${req.user.prescriptor_id}`);
        }
        
        // Un instalador nuevo nace ya clasificado en WhatsApp: su chat con la
        // etiqueta y, si el número no estaba guardado, con su nombre. En
        // diferido y sin poder tumbar el alta (ver whatsappInstaladoresSync).
        if (nuevoPrescriptor.tipo_empresa === 'INSTALADOR') {
            waSync.sincronizarEnDiferido(nuevoPrescriptor.id_empresa, { motivo: 'alta' });
        }

        res.status(201).json({ message: 'Alta completada', prescriptor: nuevoPrescriptor });

    } catch (err) {
        console.error('Error POST avanzado:', err);
        res.status(500).json({ error: 'Error al completar el alta.', details: err.message });
    }
});

// PATCH /api/prescriptores/:id/acceso -> Activar o desactivar acceso al portal
router.patch('/:id/acceso', enforceAuth, async (req, res) => {
    if (req.user.rol_nombre !== 'ADMIN') {
        return res.status(403).json({ error: 'Solo ADMIN puede gestionar accesos.' });
    }

    const { activar } = req.body;
    const { id } = req.params;

    try {
        const { data: prescriptor, error: getErr } = await supabase
            .from('prescriptores')
            .select('*, usuarios(id_usuario, auth_user_id, activo, email)')
            .eq('id_empresa', id)
            .single();

        if (getErr || !prescriptor) {
            return res.status(404).json({ error: 'Prescriptor no encontrado.' });
        }

        if (activar) {
            const email = prescriptor.email || prescriptor.usuarios?.email;
            if (!email) {
                return res.status(400).json({ error: 'Este partner no tiene email registrado. Añade un email y guarda los cambios antes de activar el acceso.' });
            }

            if (prescriptor.representante_legal_id && prescriptor.usuarios) {
                // Cuenta existente: reactivar
                if (prescriptor.usuarios.auth_user_id) {
                    await supabase.auth.admin.updateUserById(prescriptor.usuarios.auth_user_id, { ban_duration: 'none' });
                }
                await supabase.from('usuarios').update({ activo: true }).eq('id_usuario', prescriptor.representante_legal_id);
                console.log(`[Acceso] Reactivado para prescriptor ${id}`);
            } else {
                // Sin cuenta: crear auth + usuario
                const { data: roleData } = await supabase.from('roles').select('id_rol').eq('nombre_rol', 'INSTALADOR').maybeSingle();
                let rolFallback = roleData;
                if (!rolFallback) {
                    const { data: fb } = await supabase.from('roles').select('id_rol').eq('nombre_rol', 'DISTRIBUIDOR').single();
                    rolFallback = fb;
                }

                const password = prescriptor.cif || email;
                const authRes = await supabase.auth.admin.createUser({
                    email: email.trim().toLowerCase(),
                    password,
                    email_confirm: true
                });
                if (authRes.error) throw new Error(`Auth Error: ${authRes.error.message}`);

                const { data: newUser, error: newUserErr } = await supabase.from('usuarios').insert([{
                    auth_user_id: authRes.data.user.id,
                    id_rol: rolFallback.id_rol,
                    nombre: prescriptor.razon_social || email,
                    email: email.trim().toLowerCase(),
                    tlf: prescriptor.tlf,
                    activo: true
                }]).select().single();

                if (newUserErr) {
                    await supabase.auth.admin.deleteUser(authRes.data.user.id);
                    throw new Error(`User DB Error: ${newUserErr.message}`);
                }

                await supabase.from('prescriptores').update({ representante_legal_id: newUser.id_usuario }).eq('id_empresa', id);
                console.log(`[Acceso] Cuenta creada para prescriptor ${id}, contraseña inicial = CIF`);
            }
        } else {
            // Desactivar
            if (prescriptor.representante_legal_id && prescriptor.usuarios) {
                if (prescriptor.usuarios.auth_user_id) {
                    await supabase.auth.admin.updateUserById(prescriptor.usuarios.auth_user_id, { ban_duration: '876000h' });
                }
                await supabase.from('usuarios').update({ activo: false }).eq('id_usuario', prescriptor.representante_legal_id);
                console.log(`[Acceso] Desactivado para prescriptor ${id}`);
            }
        }

        res.json({ success: true, activo: activar });
    } catch (err) {
        console.error('Error PATCH acceso:', err);
        res.status(500).json({ error: err.message || 'Error al gestionar el acceso' });
    }
});

// GET /api/prescriptores/:id -> Obtener un prescriptor por ID
router.get('/:id', enforceAuth, async (req, res) => {
    try {
        const { id } = req.params;
        const { data, error } = await supabase
            .from('prescriptores')
            .select(`
                *,
                acronimo,
                usuarios (nombre, apellidos, nif, email, tlf, activo)
            `)
            .eq('id_empresa', id)
            .single();

        if (error) {
            if (error.code === 'PGRST116') {
                return res.status(404).json({ error: 'Prescriptor no encontrado' });
            }
            throw error;
        }

        // Mismo criterio que el listado: las notas son INTERNAS. Importa desde que
        // el partner entra por aquí para ver SU ficha ("Mi perfil" del menú de la
        // cuenta pide /prescriptores/:id, no el listado).
        res.json(stripNotasSiNoEsInterno(data, req));
    } catch (err) {
        console.error('Error GET prescriptor by ID:', err);
        res.status(500).json({ error: 'Error al recuperar el prescriptor' });
    }
});

// ─── PATCH /api/prescriptores/:id/firmantes ────────────────────────────────────
// Quién FIRMA por la empresa: el Certificado CIFO (representante legal) y la
// Memoria RITE (técnico habilitado). Lo usan los popups de envío al instalador
// para PEDIR el dato ahí mismo cuando falta, sin salir a la ficha.
//
// REGLA — ruta propia y con LISTA BLANCA, nunca el PATCH general con medio
// payload. Aquél está pensado para el formulario entero: con un cuerpo parcial
// pone `instalador_rite_id` a null (borra la delegación ante Industria) y
// reescribe el nombre del usuario del portal con cadenas vacías. Aquí solo se
// tocan los campos de firmante que lleguen, y nada más.
const CAMPOS_FIRMANTE_TEXTO = [
    'nombre_responsable', 'apellidos_responsable', 'nif_responsable',
    'representante_nombre', 'representante_apellidos', 'representante_dni',
    'tecnico_firmante_nombre', 'tecnico_firmante_apellidos', 'tecnico_firmante_dni', 'tecnico_firmante_carnet_rite',
];
const CAMPOS_FIRMANTE_BOOL = ['representante_distinto', 'tecnico_firmante_distinto'];

router.patch('/:id/firmantes', staffOnly, async (req, res) => {
    try {
        const body = req.body || {};
        const cambios = {};
        for (const k of CAMPOS_FIRMANTE_TEXTO) {
            if (body[k] === undefined) continue;
            // Mismo criterio que el resto de la ficha: nombres y DNI en MAYÚSCULAS.
            const v = (body[k] ?? '').toString().trim().toUpperCase();
            cambios[k] = v || null;
        }
        for (const k of CAMPOS_FIRMANTE_BOOL) {
            if (body[k] !== undefined) cambios[k] = !!body[k];
        }
        if (!Object.keys(cambios).length) return res.status(400).json({ error: 'No hay nada que guardar.' });

        const { data, error } = await supabase
            .from('prescriptores')
            .update(cambios)
            .eq('id_empresa', req.params.id)
            .select('*')
            .single();
        if (error) {
            if (error.code === 'PGRST116') return res.status(404).json({ error: 'Prescriptor no encontrado' });
            throw error;
        }
        console.log(`[prescriptores] firmante actualizado en ${req.params.id} por ${req.user?.email || req.user?.id}: ${Object.keys(cambios).join(', ')}`);
        res.json(stripNotasSiNoEsInterno(data, req));
    } catch (err) {
        console.error('Error PATCH prescriptores/:id/firmantes:', err);
        res.status(500).json({ error: 'No se pudo guardar el firmante', details: err.message });
    }
});

router.patch('/:id', enforceAuth, async (req, res) => {
    try {
        if (req.user.rol_nombre !== 'ADMIN') {
            if (req.user.prescriptor_id !== req.params.id) {
                return res.status(403).json({ error: 'No autorizado.' });
            }
        }

        const payload = req.body;

        // Los contactos que ya tenía la ficha: cada persona conserva su id estable
        // (el comercial de una oportunidad apunta a él). Solo si se tocan.
        let contactosPrevios = [];
        if (payload.contactos_notificacion !== undefined || payload.nombre_contacto !== undefined
            || payload.tlf_contacto !== undefined || payload.email_contacto !== undefined) {
            const { data: prev, error: prevErr } = await supabase.from('prescriptores')
                .select('contactos_notificacion').eq('id_empresa', req.params.id).maybeSingle();
            if (prevErr) return res.status(503).json({ error: 'No se ha podido leer la ficha. Vuelve a intentarlo.' });
            contactosPrevios = normalizeContactos(prev?.contactos_notificacion);
        }

        // 1. Preparamos datos de la empresa
        let prescriptorPayload = {
            es_autonomo: payload.es_autonomo,
            razon_social: payload.es_autonomo ? `${payload.usuario_nombre || ''} ${payload.usuario_apellidos || ''}`.trim() : payload.razon_social,
            acronimo: payload.acronimo,
            cif: payload.es_autonomo ? (payload.usuario_nif || payload.cif) : payload.cif,
            email: payload.es_autonomo ? payload.usuario_email : payload.email,
            tlf: payload.es_autonomo ? payload.usuario_tlf : payload.tlf,
            sitio_web: payload.sitio_web,
            ccaa: payload.ccaa,
            provincia: payload.provincia,
            municipio: payload.municipio,
            direccion: payload.direccion,
            codigo_postal: payload.codigo_postal,
            tipo_empresa: payload.tipo_empresa,
            marca_referencia: payload.marca_referencia,
            marca_secundaria: payload.marca_secundaria,
            tiene_carnet_rite: payload.tiene_carnet_rite,
            numero_carnet_rite: payload.numero_carnet_rite,
            // Instalador habilitado que firma por él si no está habilitado en Industria.
            // Si está habilitado, firma él: la delegación se limpia para no dejar un
            // puntero fantasma que reaparezca al desactivar el toggle.
            instalador_rite_id: payload.tiene_carnet_rite ? null : (payload.instalador_rite_id || null),
            cargo: payload.cargo,
            // Persona de contacto (ver comentario en POST /avanzado) + representante
            // legal, SOLO si es distinto.
            nombre_responsable: payload.nombre_responsable,
            apellidos_responsable: payload.apellidos_responsable,
            nif_responsable: payload.nif_responsable,
            tlf_responsable: payload.tlf_responsable,
            email_responsable: payload.email_responsable,
            representante_distinto: payload.representante_distinto,
            representante_nombre: payload.representante_nombre,
            representante_apellidos: payload.representante_apellidos,
            representante_dni: payload.representante_dni,
            ...buildRepresentantesFields(payload),
            precio_referencia: payload.precio_referencia,
            codigo_identificacion: payload.codigo_identificacion,
            contacto_alternativo_activo: payload.contacto_alternativo_activo,
            ...buildContactosFields(payload, contactosPrevios),
            contacto_notificaciones_activas: payload.contacto_notificaciones_activas,
            tecnico_firmante_distinto: payload.tecnico_firmante_distinto,
            tecnico_firmante_nombre: payload.tecnico_firmante_nombre,
            tecnico_firmante_apellidos: payload.tecnico_firmante_apellidos,
            tecnico_firmante_dni: payload.tecnico_firmante_dni,
            tecnico_firmante_carnet_rite: payload.tecnico_firmante_carnet_rite,
            // Solo si viene: un PATCH con medio payload no puede vaciar la lista.
            ...(payload.tecnicos_firmantes_rite !== undefined
                ? { tecnicos_firmantes_rite: limpiarTecnicosRite(payload.tecnicos_firmantes_rite) } : {}),
            // Técnico competente (CERTIFICADOR) — ver POST /avanzado. No se limpian
            // al cambiar de tipo: reclasificar una ficha no puede borrar en silencio
            // la titulación de nadie.
            // La EMPRESA en la que ejerce, si ejerce en una: `razon_social` es
            // el nombre de quien FIRMA y no se le puede dar dos significados.
            empresa_razon_social: payload.empresa_razon_social,
            empresa_cif: payload.empresa_cif,
            titulacion: payload.titulacion,
            colegio_profesional: payload.colegio_profesional,
            numero_colegiado: payload.numero_colegiado,
            registro_tecnico_competente: payload.registro_tecnico_competente
        };

        if (payload.logo_empresa !== undefined) {
            prescriptorPayload.logo_empresa = payload.logo_empresa;
            cacheLogos.delete(String(req.params.id));
            console.log(`[PATCH] Logo recibido en payload (Size: ${payload.logo_empresa?.length || 0})`);
        }

        // ── Landing white-label (Opción A) ──────────────────────────────────
        // Branding (color/título/subtítulo/teléfono) lo puede editar el propio
        // partner. El slug y la activación SOLO los controla un ADMIN, para
        // evitar squatting de URLs y mantener control de calidad.
        const isAdminReq = req.user.rol_nombre === 'ADMIN';
        if (payload.landing_color_primary !== undefined) {
            const c = (payload.landing_color_primary || '').toString().trim();
            if (c && !/^#[0-9A-Fa-f]{6}$/.test(c)) {
                return res.status(400).json({ error: 'El color debe ser un hex válido (#RRGGBB).', code: 'INVALID_COLOR' });
            }
            prescriptorPayload.landing_color_primary = c || null;
        }
        if (payload.landing_titulo !== undefined)            prescriptorPayload.landing_titulo = (payload.landing_titulo || '').toString().trim() || null;
        if (payload.landing_subtitulo !== undefined)         prescriptorPayload.landing_subtitulo = (payload.landing_subtitulo || '').toString().trim() || null;
        if (payload.landing_telefono_contacto !== undefined) prescriptorPayload.landing_telefono_contacto = (payload.landing_telefono_contacto || '').toString().trim() || null;
        if (payload.landing_email_contacto !== undefined)    prescriptorPayload.landing_email_contacto = (payload.landing_email_contacto || '').toString().trim().toLowerCase() || null;

        // ── Tipo de empresa: SOLO ADMIN ─────────────────────────────────────
        // Un partner edita su ficha, pero no cambia lo que ES (instalador,
        // distribuidor, certificador…): eso lo decide Brokergy.
        if (!isAdminReq) delete prescriptorPayload.tipo_empresa;

        // ── Comisión por defecto del prescriptor ────────────────────────────
        // SOLO ADMIN: esta ruta deja a un partner editar su propia ficha, y la
        // comisión es dinero — se la subiría él mismo. Mismo criterio que el
        // slug de la landing.
        if (isAdminReq) {
            if (payload.comision_activa !== undefined) {
                prescriptorPayload.comision_activa = !!payload.comision_activa;
            }
            if (payload.comision_tipo !== undefined) {
                const t = (payload.comision_tipo || 'eur').toString().trim().toLowerCase();
                if (!['eur', 'pct'].includes(t)) {
                    return res.status(400).json({ error: 'El tipo de comisión debe ser "eur" o "pct".', code: 'INVALID_COMISION_TIPO' });
                }
                prescriptorPayload.comision_tipo = t;
            }
            if (payload.comision_valor !== undefined) {
                const v = parseFloat(payload.comision_valor);
                if (!Number.isFinite(v) || v < 0) {
                    return res.status(400).json({ error: 'La comisión no puede ser negativa.', code: 'INVALID_COMISION_VALOR' });
                }
                // El % es sobre lo que se le ofrece al CLIENTE (logic/comisionPartner.js):
                // por encima de 100 se llevaría más que el propio bono del cliente.
                const tipoFinal = prescriptorPayload.comision_tipo || payload.comision_tipo || 'eur';
                if (tipoFinal === 'pct' && v > 100) {
                    return res.status(400).json({ error: 'El porcentaje de comisión no puede superar el 100 %.', code: 'INVALID_COMISION_VALOR' });
                }
                prescriptorPayload.comision_valor = Math.round(v * 100) / 100;
            }
        }

        if (isAdminReq) {
            if (payload.landing_slug !== undefined) {
                const raw = (payload.landing_slug || '').toString().trim().toLowerCase();
                if (raw === '') {
                    prescriptorPayload.landing_slug = null;
                } else if (!LANDING_SLUG_REGEX.test(raw)) {
                    return res.status(400).json({ error: 'El enlace (slug) debe tener entre 3 y 80 caracteres: solo minúsculas, números y guiones, sin empezar ni terminar en guión.', code: 'INVALID_SLUG' });
                } else {
                    prescriptorPayload.landing_slug = raw;
                }
            }
            if (payload.landing_activa !== undefined) {
                prescriptorPayload.landing_activa = !!payload.landing_activa;
            }
            // No permitir activar una landing sin slug (quedaría inalcanzable / 404).
            const slugFinal = prescriptorPayload.landing_slug !== undefined
                ? prescriptorPayload.landing_slug
                : undefined; // si no viene en el payload, lo valida la BD contra lo existente
            if (prescriptorPayload.landing_activa === true && slugFinal === null) {
                return res.status(400).json({ error: 'No puedes activar la landing sin un enlace (slug).', code: 'ACTIVE_WITHOUT_SLUG' });
            }
        }

        // ── Escaparate público de instaladores (instaladores.brokergy.es) ──────
        // Publicación + consentimiento: SOLO ADMIN (curación manual; nadie sale sin
        // revisión). Al publicar, si falta lat/lng se geocodifica desde la dirección
        // para que aparezca en el mapa sin pasos manuales.
        if (isAdminReq) {
            if (payload.marketplace_slug !== undefined) {
                const raw = (payload.marketplace_slug || '').toString().trim().toLowerCase();
                if (raw === '') {
                    prescriptorPayload.marketplace_slug = null;
                } else if (!MARKETPLACE_SLUG_REGEX.test(raw)) {
                    return res.status(400).json({ error: 'El enlace del escaparate debe tener 3-80 caracteres: minúsculas, números y guiones, sin empezar/terminar en guión.', code: 'INVALID_MARKETPLACE_SLUG' });
                } else {
                    prescriptorPayload.marketplace_slug = raw;
                }
            }
            if (payload.especialidades !== undefined) {
                prescriptorPayload.especialidades = Array.isArray(payload.especialidades)
                    ? payload.especialidades.map((e) => (e || '').toString().trim()).filter(Boolean)
                    : [];
            }
            if (payload.google_place_id !== undefined) {
                prescriptorPayload.google_place_id = (payload.google_place_id || '').toString().trim() || null;
            }
            if (payload.descripcion_publica !== undefined) {
                prescriptorPayload.descripcion_publica = (payload.descripcion_publica || '').toString().trim().slice(0, 1000) || null;
            }
            // No sale en la web pública (brokergy.es), aunque cuenta en el total. scripts/prescriptores_oculto_web.sql
            if (payload.oculto_web !== undefined) {
                prescriptorPayload.oculto_web = !!payload.oculto_web;
            }
            if (payload.visible_marketplace !== undefined) {
                const activar = !!payload.visible_marketplace;
                const slugFinal = prescriptorPayload.marketplace_slug !== undefined ? prescriptorPayload.marketplace_slug : undefined;
                if (activar && slugFinal === null) {
                    return res.status(400).json({ error: 'No puedes publicar en el escaparate sin un enlace (slug).', code: 'MARKETPLACE_ACTIVE_WITHOUT_SLUG' });
                }
                prescriptorPayload.visible_marketplace = activar;
                if (activar) {
                    prescriptorPayload.marketplace_consent_at = new Date().toISOString();
                    prescriptorPayload.marketplace_consent_version = MARKETPLACE_CONSENT_VERSION;
                    // Geocodificar si aún no tiene coordenadas (sin lat/lng no sale en el mapa).
                    try {
                        const { data: cur } = await supabase.from('prescriptores')
                            .select('lat, lng, direccion, municipio, provincia, codigo_postal')
                            .eq('id_empresa', req.params.id).maybeSingle();
                        if (cur && cur.lat == null) {
                            const q = [cur.direccion, cur.codigo_postal, cur.municipio, cur.provincia]
                                .map((s) => (s || '').toString().trim()).filter(Boolean).join(', ');
                            if (q.length >= 4) {
                                const results = await searchAddress(q);
                                const loc = results && results[0] && results[0].location;
                                if (loc && loc.lat != null) {
                                    prescriptorPayload.lat = loc.lat;
                                    prescriptorPayload.lng = loc.lng;
                                    console.log(`[PATCH escaparate] geocodificado ${req.params.id}: ${loc.lat},${loc.lng}`);
                                }
                            }
                        }
                    } catch (geoErr) {
                        console.warn('[PATCH escaparate] geocode falló (se publica igual, sin pin):', geoErr.message);
                    }
                }
            }
        }

        // Notas internas: las escribe el equipo (ADMIN/TRABAJADOR), nunca el partner.
        if (payload.notas !== undefined && esInterno(req)) {
            prescriptorPayload.notas = (payload.notas || '').toString().trim() || null;
        }

        // «Todos los avisos de sus clientes, al partner»: lo decide el equipo, no el
        // partner (es a quién le escribimos). Solo se aplica a los clientes cuando
        // CAMBIA: guardar la ficha otra vez no puede deshacer las excepciones que se
        // hayan hecho en un cliente concreto (ver services/avisosAlPartner.js).
        let avisosAlPartnerCambia = null;
        if (payload.avisos_al_partner !== undefined && esInterno(req)) {
            const nuevo = payload.avisos_al_partner === true || payload.avisos_al_partner === 'true';
            const { data: cur } = await supabase.from('prescriptores')
                .select('avisos_al_partner').eq('id_empresa', req.params.id).maybeSingle();
            prescriptorPayload.avisos_al_partner = nuevo;
            if (!!cur?.avisos_al_partner !== nuevo) avisosAlPartnerCambia = nuevo;
        }

        // Limpiar undefined
        Object.keys(prescriptorPayload).forEach(key => prescriptorPayload[key] === undefined && delete prescriptorPayload[key]);

        // 2. Actualizamos prescriptor
        console.log(`[PATCH] Actualizando prescriptor ${req.params.id} con payload:`, prescriptorPayload);
        const { data: presData, error: presError } = await supabase
            .from('prescriptores')
            .update(prescriptorPayload)
            .eq('id_empresa', req.params.id)
            .select('*, acronimo')
            .single();

        if (presError) {
            // Colisión del slug de landing (índice único global).
            if (presError.code === '23505' && /landing_slug/i.test(`${presError.message || ''} ${presError.details || ''}`)) {
                return res.status(409).json({ error: 'Ese enlace ya está en uso por otro partner. Elige otro.', code: 'SLUG_TAKEN' });
            }
            console.error('[PATCH] Error Supabase:', presError);
            throw presError;
        }

        console.log(`[PATCH] Prescriptor actualizado OK:`, presData);

        if (avisosAlPartnerCambia !== null) {
            // Sin teléfono ni email no hay a quién desviar: se deshace la marca y se
            // dice, como en la ficha del cliente (`aplicarContactoPartner`).
            if (avisosAlPartnerCambia && !contactoClienteDesdePartner(presData)) {
                await supabase.from('prescriptores').update({ avisos_al_partner: false }).eq('id_empresa', req.params.id);
                return res.status(400).json({
                    error: 'Para que los avisos de sus clientes le lleguen al partner, su ficha necesita un teléfono o un email.',
                    code: 'AVISOS_PARTNER_SIN_CANAL',
                });
            }
            presData.avisos_al_partner_clientes = await aplicarATodosSusClientes(req.params.id, avisosAlPartnerCambia);
            console.log(`[PATCH] avisos_al_partner=${avisosAlPartnerCambia} → ${presData.avisos_al_partner_clientes} clientes`);
        }

        // 2.5 Sincronizar instaladores asociados (si se proporcionan)
        if (payload.instaladores_asociados && Array.isArray(payload.instaladores_asociados)) {
            console.log(`[PATCH] Sincronizando instaladores para distribuidor ${req.params.id}:`, payload.instaladores_asociados);
            
            // Eliminar asociaciones previas
            const { error: delError } = await supabase
                .from('distribuidor_instalador')
                .delete()
                .eq('distribuidor_id', req.params.id);
            
            if (delError) {
                console.error('[PATCH] Error eliminando asociaciones previas:', delError);
            } else if (payload.instaladores_asociados.length > 0) {
                // Insertar nuevas
                const inserts = payload.instaladores_asociados.map(instId => ({
                    distribuidor_id: req.params.id,
                    instalador_id: instId
                }));
                const { error: insError } = await supabase
                    .from('distribuidor_instalador')
                    .insert(inserts);
                
                if (insError) console.error('[PATCH] Error insertando nuevas asociaciones:', insError);
            }
        }

        // 3. Actualizar Identidad (Usuario y Auth)
        if (presData && presData.representante_legal_id) {
            // A. Recuperar información actual de Auth
            const { data: uInfo, error: uInfoErr } = await supabase
                .from('usuarios')
                .select('auth_user_id, email')
                .eq('id_usuario', presData.representante_legal_id)
                .maybeSingle();
            
            if (uInfoErr) {
                console.error('[PATCH] Error al buscar usuario relacionado:', uInfoErr.message);
            } else if (!uInfo) {
                console.error('[PATCH] No se encontró el registro en la tabla usuarios para ID:', presData.representante_legal_id);
            } else {
                console.log(`[PATCH] Usuario encontrado. AuthUserID: ${uInfo.auth_user_id}`);
                
                // B. Actualizar tabla usuarios (Metadatos y Rol)
                const usuarioUpdate = {
                    nombre: payload.usuario_nombre || '',
                    apellidos: payload.usuario_apellidos || '',
                    nif: payload.usuario_nif,
                    tlf: payload.usuario_tlf
                };

                // SINCRONIZACIÓN DE ROL: Si se cambia tipo_empresa, actualizamos id_rol en usuarios
                if (payload.tipo_empresa) {
                    try {
                        let roleToSearch = payload.tipo_empresa === 'OTRO' ? 'ASESORIA' : payload.tipo_empresa;
                        const { data: roleData } = await supabase
                            .from('roles')
                            .select('id_rol')
                            .eq('nombre_rol', roleToSearch)
                            .maybeSingle();
                        
                        if (roleData) {
                            usuarioUpdate.id_rol = roleData.id_rol;
                            console.log(`[PATCH] Sincronizando rol para usuario: ${payload.tipo_empresa} -> ID ${roleData.id_rol}`);
                        }
                    } catch (roleErr) {
                        console.error('[PATCH] Error al sincronizar rol:', roleErr.message);
                    }
                }
                
                // Solo si el email no es una máscara
                if (payload.usuario_email && !payload.usuario_email.includes('••••')) {
                    usuarioUpdate.email = payload.usuario_email.trim().toLowerCase();
                }

                const { error: dbErr } = await supabase
                    .from('usuarios')
                    .update(usuarioUpdate)
                    .eq('id_usuario', presData.representante_legal_id);
                
                if (dbErr) {
                    console.error('[PATCH] Error actualizando tabla usuarios:', dbErr.message);
                } else {
                    console.log('[PATCH] Tabla usuarios actualizada correctamente.');
                }

                // C. Sincronizar con Supabase Auth (Email y Password)
                const authUpdates = {};
                
                // Cambio de Email
                if (usuarioUpdate.email && usuarioUpdate.email !== uInfo.email) {
                    authUpdates.email = usuarioUpdate.email;
                    console.log(`[PATCH] Preparando cambio de email en Auth: ${uInfo.email} -> ${usuarioUpdate.email}`);
                }
                
                // Cambio de Contraseña
                if (payload.usuario_password && payload.usuario_password.trim() !== '') {
                    authUpdates.password = payload.usuario_password.trim();
                    console.log('[PATCH] Preparando cambio de contraseña en Auth.');
                }

                if (Object.keys(authUpdates).length > 0) {
                    if (!uInfo.auth_user_id) {
                        console.error('[PATCH] El usuario no tiene vinculado un auth_user_id. No se puede actualizar Auth.');
                        throw new Error('El usuario no tiene una cuenta de acceso vinculada correctamente.');
                    }

                    const { data: authData, error: authErr } = await supabase.auth.admin.updateUserById(uInfo.auth_user_id, authUpdates);
                    if (authErr) {
                        console.error('[PATCH] Error en Supabase Auth Admin:', authErr.message);
                        throw new Error(`Error en el sistema de autenticación: ${authErr.message}`);
                    }
                    console.log('[PATCH] Supabase Auth actualizado correctamente para:', uInfo.auth_user_id);
                }
            }
        }

        // La ficha y su chat de WhatsApp, al día: si es un INSTALADOR y le han
        // tocado algún teléfono, se le pone su etiqueta (y su nombre, si no lo
        // tenías guardado). Va en diferido y se traga sus errores — que WhatsApp
        // esté desconectado no puede hacer fallar el guardado de una ficha.
        if (presData?.tipo_empresa === 'INSTALADOR' && tocaTelefonos(payload)) {
            waSync.sincronizarEnDiferido(presData.id_empresa, { motivo: 'edición' });
        }

        // Los clientes que tienen a ESTE partner como persona de contacto llevan una
        // copia de su comercial: si no se rehace aquí, al cambiar de comercial los
        // avisos seguirían yendo al anterior. Diferido y sin tumbar el guardado.
        if (presData?.id_empresa) {
            setImmediate(() => resincronizarClientesDelPartner(presData.id_empresa)
                .catch(e => console.warn('[prescriptores] resync contacto clientes:', e.message)));
        }

      res.json(presData);
    } catch (err) {
        console.error('Error PATCH prescriptores:', err);
        res.status(500).json({ error: err.message || 'Error al actualizar prescriptor' });
    }
});

// 4. Eliminar Prescriptor (Sólo ADMIN)
// DELETE /:id — SOLO ADMIN. Un TRABAJADOR recibe 403 y la UI le pide contactar
// con el administrador (igual que oportunidades/expedientes/clientes).
router.delete('/:id', adminOnly, async (req, res) => {
    try {
        const { id } = req.params;
        console.log(`[DELETE] Petición de eliminación para prescriptor: ${id}`);

        // A. Obtener IDs asociados (Usuario y Auth ID) para limpieza completa
        const { data: prescriptor, error: getErr } = await supabase
            .from('prescriptores')
            .select('representante_legal_id, usuarios(auth_user_id)')
            .eq('id_empresa', id)
            .single();

        if (getErr || !prescriptor) {
            return res.status(404).json({ error: 'Prescriptor no encontrado.' });
        }

        const repId = prescriptor.representante_legal_id;
        const authUserId = prescriptor.usuarios?.auth_user_id;

        // B. Eliminar el prescriptor
        // Ojo: Si hay FKs en oportunidades sin CASCADE, esto fallará. 
        // En una app real se haría Soft Delete o se manejarían las dependencias.
        const { error: delPresErr } = await supabase
            .from('prescriptores')
            .delete()
            .eq('id_empresa', id);
        
        if (delPresErr) {
            console.error('[DELETE] Error eliminando de tabla prescriptores:', delPresErr.message);
            throw new Error(`No se puede eliminar el partner: ${delPresErr.message}`);
        }

        // C. Eliminar usuario asociado de la tabla 'usuarios'
        if (repId) {
            const { error: delUserErr } = await supabase
                .from('usuarios')
                .delete()
                .eq('id_usuario', repId);
            
            if (delUserErr) {
                console.warn('[DELETE] No se pudo borrar el usuario local asociado:', delUserErr.message);
            }
        }

        // D. Eliminar de Supabase Auth
        if (authUserId) {
            const { error: delAuthErr } = await supabase.auth.admin.deleteUser(authUserId);
            if (delAuthErr) {
                console.warn('[DELETE] No se pudo borrar el usuario de Auth:', delAuthErr.message);
            } else {
                console.log('[DELETE] Usuario de Auth eliminado correctamente:', authUserId);
            }
        }

        res.json({ success: true, message: 'Prescriptor y accesos eliminados correctamente.' });
    } catch (err) {
        console.error('Error fatal DELETE prescriptor:', err);
        res.status(500).json({ error: err.message || 'Error al eliminar el prescriptor' });
    }
});

module.exports = router;
