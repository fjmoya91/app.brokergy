// El CRIBADO de la vía del factor multiplicador (regla 267): qué expedientes RES060/RES093
// son SUSCEPTIBLES de pasar a FM antes de que el cliente diga nada, cuáles no y por qué.
// Fuente única: lo usan el script `scripts/fm_formularios.mjs` (cribado, preparar) y el
// filtro «Vía FM» del listado de Expedientes (`GET /api/expedientes/via-fm/susceptibles`).
//
// Solo LEE. La cuenta es la del panel «Vía FM» (frontend `fmExpediente.js`, `convenioFm.js`)
// y la vigente la del CIFO (`cifoService.computeSavingsKwh`). Recorre ~300 expedientes con
// una consulta por obra: tarda del orden de un minuto, así que el listado no lo espera —
// se calcula en segundo plano y se guarda en la MEMORIA del servidor unas horas (nada se
// escribe en `documentacion`).
const path = require('path');
const { pathToFileURL } = require('url');
const supabase = require('./supabaseClient');
const { CEE_ECO_SELECT, rebuildCee } = require('../utils/ceeEcoFields');
const { acsComputaAhorro } = require('../utils/aerotermiaUnits');
const viaFm = require('../utils/viaFm');
const fichas = require('../utils/fichas');

const front = (p) => import(pathToFileURL(path.join(__dirname, '../../frontend/src/features', p)).href);

const DESDE = '2026-03-01';
const FUERA = ['ENVIADO A VERIFICADOR', 'REQUERIMIENTO VERIFICADOR', 'PTE. SUBIDA MITECO', 'SUBIDO A MITECO',
    'REQUERIMIENTO G.A.', 'CAE EMITIDO', 'PTE. PAGO BROKERGY A CLIENTE', 'FINALIZADO'];

function errorBd(error) {
    const e = new Error(`La base de datos no responde: ${error.message}`);
    e.status = 503;
    return e;
}

// Por qué un expediente sale del cribado sin ACS. Un AEROTERMO APARTE también vale
// para la vía FM (Fran, 03/12/2026; regla 258): si está identificado pero no cuenta,
// es que le falta el alta en el catálogo (o el SCOP_dhw del acumulador), no que no
// tenga ACS por bomba de calor. `falta_alta` distingue los que se arreglan con el alta.
function motivoSinAcs(inst) {
    const a = inst?.aerotermia_acs || {};
    const equipo = [a.marca, a.modelo_comercial || a.modelo].filter(Boolean).join(' ').trim();
    if (inst?.cambio_acs !== false && !inst?.misma_aerotermia_acs && equipo) {
        const t = String(a.tipo_equipo_nuevo || '').toLowerCase();
        if (t === 'termo_electrico' || t === 'termo') return { motivo: `ACS con termo eléctrico (${equipo})`, falta_alta: false };
        if (t === 'acumulador' || a.es_acumulador) return { motivo: `Acumulador de ACS sin SCOP_dhw (${equipo}): falta el dato para que cuente`, falta_alta: true };
        return { motivo: `Aerotermo de ACS aparte SIN DAR DE ALTA en el catálogo (${equipo}): con el alta cuenta para FM`, falta_alta: true };
    }
    return { motivo: 'Sin ACS por la aerotermia', falta_alta: false };
}

// filas: los que entran (con sus cifras); fuera: los descartados con su motivo.
// `solo` (ids): esos expedientes, sin el corte de fecha ni de estado (para preparar).
async function cribado({ solo = null } = {}) {
    const { calcularFmExpediente } = await front('expedientes/logic/fmExpediente.js');
    const { cifrasViaFm } = await front('expedientes/logic/convenioFm.js');
    const { calculateFinancials, CAE_PRECIO_CLIENTE_ANTERIOR, climaScopForzado, zoneClimateSeason, CLIMA_SCOP } = await front('calculator/logic/calculation.js');
    const cifoService = require('./cifoService');

    const exps = [];
    for (let d = 0; ; d += 100) {
        let q = supabase.from('expedientes')
            .select(`id, numero_expediente, estado, lote_id, oportunidad_id, created_at, cliente_id, instalacion, ${CEE_ECO_SELECT},`
                + ' via_fm:documentacion->via_fm, formulario:documentacion->via_fm_formulario, facturas:documentacion->facturas,'
                + ' fecha_pruebas_cert_instalacion:documentacion->fecha_pruebas_cert_instalacion,'
                + ' fecha_inicio_cifo_manual:documentacion->fecha_inicio_cifo_manual, fecha_fin_cifo_manual:documentacion->fecha_fin_cifo_manual,'
                + ' cert_rite_drive_link:documentacion->>cert_rite_drive_link')
            .order('numero_expediente').range(d, d + 99);
        if (solo) q = q.in('id', solo);
        const { data, error } = await q;
        if (error) throw errorBd(error);
        exps.push(...data.map(rebuildCee));
        if (data.length < 100) break;
    }

    const fuera = [];
    const filas = [];
    for (const e of exps) {
        const num = String(e.numero_expediente || '');
        if (!/RES060|RES093/.test(num)) continue;
        const estado = String(e.estado || '').toUpperCase();
        if (!solo && String(e.created_at).slice(0, 10) < DESDE) continue;
        const bloqueoVia = estado === 'RECHAZADO' ? 'Rechazado' : e.lote_id ? 'Ya en un lote'
            : FUERA.some((s) => estado.startsWith(s)) ? `Ya presentado (${e.estado})` : null;
        if (bloqueoVia && !solo) { fuera.push({ id: e.id, num, estado: e.estado, motivo: bloqueoVia, tipo: 'no_aplica' }); continue; }

        const { data: op, error: opErr } = await supabase.from('oportunidades')
            .select('id, id_oportunidad, ficha, datos_calculo').eq('id', e.oportunidad_id).maybeSingle();
        if (opErr) throw errorBd(opErr);
        const { data: cli } = await supabase.from('clientes').select('nombre_razon_social, apellidos').eq('id_cliente', e.cliente_id).maybeSingle();
        const cliente = [cli?.nombre_razon_social, cli?.apellidos].filter(Boolean).join(' ').toUpperCase() || '—';
        const inst = e.instalacion || {};
        const opIn = op?.datos_calculo?.inputs || {};
        const tieneInst = !!(inst.aerotermia_cal || inst.aerotermia_acs || inst.cambio_acs != null);
        const acs = tieneInst ? (inst.cambio_acs !== false && acsComputaAhorro(inst)) : !!(opIn.changeAcs ?? opIn.incluir_acs);
        if (!acs && !solo) {
            const m = motivoSinAcs(inst);
            fuera.push({ id: e.id, num, cliente, estado: e.estado, motivo: m.motivo, tipo: m.falta_alta ? 'falta_alta' : 'sin_acs' });
            continue;
        }

        const doc = {
            via_fm: e.via_fm || {}, facturas: Array.isArray(e.facturas) ? e.facturas : [],
            fecha_pruebas_cert_instalacion: e.fecha_pruebas_cert_instalacion,
            fecha_inicio_cifo_manual: e.fecha_inicio_cifo_manual, fecha_fin_cifo_manual: e.fecha_fin_cifo_manual,
        };
        const expediente = { ...e, documentacion: doc, oportunidades: op };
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
        let kwhVig = 0;
        try { kwhVig = await cifoService.computeSavingsKwh(expediente, op); } catch { kwhVig = 0; }
        const eurVig = kwhVig > 0 ? calculateFinancials({ ...finArgs, savingsKwh: kwhVig }).caeBonus : null;
        let modeloFm = null;
        const zona = op?.datos_calculo?.zona || opIn.zona || null;
        if (inst.aerotermia_cal?.aerotermia_db_id != null && climaScopForzado(inst) === CLIMA_SCOP.MEDIO && zoneClimateSeason(zona) === CLIMA_SCOP.CALIDO) {
            const { data } = await supabase.from('aerotermia').select('*').eq('id', inst.aerotermia_cal.aerotermia_db_id).maybeSingle();
            modeloFm = data || null;
        }
        // Una RES093 (hibridación) NO se pide como RES093 FM: se tramita como RES060 FM con
        // la caldera de RESERVA y su llave de corte (punto 3.b de la ficha), Fran 04/12/2026.
        // Se calcula ese escenario sin tocar nada: nº y ficha RES060, sin hibridación y con
        // la caldera quedándose (la cifra prudente descuenta su potencia). El vigente sigue
        // siendo el de la RES093, que es lo que la obra cobra hoy.
        const comoRes060 = /RES093/.test(num) && !fichas.esNumeroFm(num);
        const vfm = e.via_fm || {};
        const expFm = !comoRes060 ? expediente : {
            ...expediente,
            numero_expediente: num.replace('RES093', 'RES060'),
            instalacion: { ...inst, hibridacion: false },
            documentacion: { ...doc, via_fm: { ...vfm, caldera_retirada: false, datos: { ...(vfm.datos || {}), caldera_retirada: false } } },
            oportunidades: op ? { ...op, ficha: 'RES060', datos_calculo: { ...(op.datos_calculo || {}), inputs: { ...opIn, hibridacion: false } } } : op,
        };
        let fm = null, cEst = null;
        try { fm = calcularFmExpediente({ expediente: expFm, modeloFm }); } catch { fm = null; }
        const rateFm = parseFloat(opIn.cae_client_rate_fm) || 0;
        const conRateFm = rateFm > 0 ? { caePriceClient: rateFm } : {};
        const eurFm = fm?.cae > 0 ? calculateFinancials({ ...finArgs, ...conRateFm, savingsKwh: fm.cae }).caeBonus : null;
        // `fm.prudente` es null cuando la cifra FM no SUPONE nada (ni ACS fuera del
        // presupuesto, ni potencia con la caldera quedándose): entonces la prudente ES
        // la FM. Sin esto, el 26RES060_222 (caldera retirada, 03/12/2026) salía «sin
        // cifra prudente» en cuanto la potencia dejó de descontar al retirarla.
        const kPru = fm?.prudente ? (fm.prudente.cae > 0 ? fm.prudente.cae : null) : (fm?.cae > 0 ? fm.cae : null);
        const ePru = !kPru ? null : fm?.prudente ? calculateFinancials({ ...finArgs, ...conRateFm, savingsKwh: kPru }).caeBonus : eurFm;
        // Lo que gana BROKERGY por cada vía (no el cliente): el criterio para pedir el FM en
        // una obra YA EJECUTADA es que nuestra ganancia suba más de 1.000 € (Fran, 04/12/2026).
        // Mismos `finArgs` que el bono, con el precio FM al cliente si lo hay. Solo ADMIN
        // (regla 260): este cribado solo lo sirve `GET /via-fm/susceptibles`, que es adminOnly.
        const nos = (k, extra = {}) => (k > 0 ? calculateFinancials({ ...finArgs, ...extra, savingsKwh: k }).profitBrokergy : null);
        const nosVig = nos(kwhVig);
        const nosPru = kPru ? nos(kPru, conRateFm) : null;
        let estimada = false, kF = fm?.cae || 0, eF = eurFm, kV = kwhVig, eV = eurVig;
        let bloquea = (fm?.avisos || []).filter((a) => a.tono === 'bloquea').map((a) => a.texto);
        const avisos = (fm?.avisos || []).filter((a) => a.tono !== 'bloquea' && a.tono !== 'info').map((a) => a.texto);
        if (!(kF > 0) && !(kV > 0)) {
            const c = cifrasViaFm(expFm, {}, { rateMwh: rate });
            if (c?.estimada) { estimada = true; cEst = c; kF = c.fm.kwh; eF = c.fm.eur; kV = c.general.kwh; eV = c.general.eur; bloquea = c.bloquea || []; }
        }
        const eurPru = ePru ?? cEst?.prudente?.eur ?? null;
        const f = e.formulario && typeof e.formulario === 'object' && e.formulario.token ? e.formulario : null;
        filas.push({
            id: e.id, num, op: op?.id_oportunidad, cliente, estado: e.estado,
            ficha: comoRes060 ? 'RES060 FM (desde RES093)' : fm?.ficha || (estimada ? 'estimada' : '—'), comoRes060, zona,
            kwhVig: kV, eurVig: eV, kwhFm: kF, eurFm: eF, gana: eF != null && eV != null ? eF - eV : null, estimada,
            kwhPru: kPru ?? cEst?.prudente?.kwh ?? null, eurPru, ganaPru: eurPru != null && eV != null ? eurPru - eV : null,
            motPru: fm?.prudente?.motivos || cEst?.prudente?.motivos || null,
            nosVig, nosPru, ganaNos: !estimada && nosPru != null && nosVig != null ? nosPru - nosVig : null,
            cee: e.cee?.cee_final?.demandaCalefaccion ? 'final' : e.cee?.cee_inicial?.demandaCalefaccion ? 'inicial' : 'sin CEE',
            bloquea, avisos, bloqueoVia, ya_fm: fichas.esNumeroFm(num),
            formulario: f ? viaFm.estadoFormularioFm(f, { esFm: fichas.esNumeroFm(num), bloqueo: bloqueoVia }) : null,
        });
    }
    return { filas, fuera };
}

// ─── Para el listado: una categoría por expediente ─────────────────────────────
// El orden de CATEGORIAS_FM es el del desplegable. Un expediente que no aparece en el
// mapa (otra ficha, anterior al 01/03/2026) es «no aplica»; uno con nº FM, «ya FM»
// (eso lo resuelve el listado por el número, sin esperar al cálculo).
const CATEGORIAS_FM = {
    susceptible: 'Susceptible (gana con FM)',
    formulario: 'Con formulario enviado o preparado',
    falta_alta: 'Aerotermo ACS sin alta en catálogo',
    no_gana: 'No gana con FM',
    bloquea: 'Bloqueado por la ficha',
    sin_acs: 'Sin ACS por bomba de calor',
    no_aplica: 'No aplica (lote, presentado, rechazado)',
};

function clasificar(f) {
    if (f.ya_fm) return { c: 'ya_fm', t: 'Ya es FM' };
    const cifras = { vig: f.eurVig != null ? Math.round(f.eurVig) : null, pru: f.eurPru != null ? Math.round(f.eurPru) : null, gana: f.ganaPru != null ? Math.round(f.ganaPru) : null };
    if (f.formulario) return { c: 'formulario', t: `Formulario: ${f.formulario.etiqueta}`, ...cifras };
    if (f.bloquea?.length) return { c: 'bloquea', t: f.bloquea[0], ...cifras };
    if (!(f.eurPru > 0) || f.eurVig == null) return { c: 'no_gana', t: 'Sin cifra prudente o vigente', ...cifras };
    if (!(f.ganaPru > 0)) return { c: 'no_gana', t: 'No gana con la cifra prudente', ...cifras };
    return { c: 'susceptible', t: `Gana ${Math.round(f.ganaPru).toLocaleString('es-ES')} € con FM (prudente)`, ...cifras };
}

const VIDA_MS = 6 * 60 * 60 * 1000;
const cache = { datos: null, at: 0, promesa: null, error: null, errorAt: 0, desde: null };

async function calcularMapa() {
    const { filas, fuera } = await cribado();
    const porId = {};
    for (const x of fuera) porId[x.id] = { c: x.tipo, t: x.motivo };
    for (const f of filas) porId[f.id] = clasificar(f);
    return porId;
}

// Devuelve lo que haya en memoria y, si no hay o está pasado (o `forzar`), lanza el cálculo
// en segundo plano. `calculando` dice si hay uno en marcha.
function susceptiblesFm({ forzar = false } = {}) {
    const fresco = cache.datos && Date.now() - cache.at < VIDA_MS;
    // Tras un fallo, un minuto sin reintentar solo (el listado pregunta cada pocos segundos).
    const falloReciente = cache.error && Date.now() - cache.errorAt < 60 * 1000;
    if (!cache.datos && falloReciente && !forzar) throw cache.error;
    if ((forzar || !fresco) && !cache.promesa && !(falloReciente && !forzar)) {
        cache.desde = new Date().toISOString();
        cache.error = null;
        cache.promesa = calcularMapa()
            .then((porId) => { cache.datos = porId; cache.at = Date.now(); })
            .catch((err) => { cache.error = err; cache.errorAt = Date.now(); console.error('[viaFmCribado] el cribado falló:', err.message); })
            .finally(() => { cache.promesa = null; });
    }
    return {
        calculando: !!cache.promesa,
        calculando_desde: cache.promesa ? cache.desde : null,
        calculado_at: cache.at ? new Date(cache.at).toISOString() : null,
        categorias: CATEGORIAS_FM,
        por_id: cache.datos || {},
    };
}

module.exports = { cribado, motivoSinAcs, clasificar, susceptiblesFm, CATEGORIAS_FM, DESDE };
