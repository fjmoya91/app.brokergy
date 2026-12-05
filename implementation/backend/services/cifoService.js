// ============================================================================
// cifoService.js — Generación AUTOMÁTICA (server-side) del Certificado CIFO
// (RES060 / RES093 / TER100), para que un agente (skill de Cowork / tool MCP) o la propia
// app dejen el documento en "6. ANEXOS CAE" y enlazado en su slot
// (documentacion.cert_cifo_drive_link), listo para revisar/firmar — el MISMO
// resultado que "Guardar en Drive" desde el modal del expediente.
//
// FUENTE ÚNICA del diseño: importa el módulo del frontend
// features/expedientes/logic/cifoDoc.js por import() dinámico ESM (igual que
// expedienteFinancialsNode importa calculation.js). Así el PDF sale IDÉNTICO por
// app y por generación automática: no hay plantilla duplicada.
//
// Política de incidencias (acordada): LEVE para lo que falta pero no impide
// generar; GRAVE (y NO se genera) solo si el CIFO sería inválido por
// construcción (sin demanda/superficie, sin SCOP, sin empresa instaladora,
// sin carpeta de Drive).
// ============================================================================
const path = require('path');
const { pathToFileURL } = require('url');
const { resolverPlacaAcs } = require('./placaScopAcs');
const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const pdfService = require('./pdfService');
const { getUnidades: getUnidadesAero, unidadesSinSerie, esTermoElectrico: esTermoAero, esAcumuladorAcs: esAcumuladorAero, acsComputaAhorro, acsEsOtraMaquina } = require('../utils/aerotermiaUnits');
const { resolveInstaladorFirmante } = require('../utils/instaladorFirmante');
const { detectPrograma, esHibridacion } = require('../utils/fichas');

const SUBCARPETA_ANEXOS = '6. ANEXOS CAE';
const SUBCARPETA_FT = '3. FICHAS TÉCNICAS Y CERTIFICACIONES';
// Origen absoluto para los assets del PDF (portada + fuentes). Puppeteer los
// descarga por HTTP (setContent → base about:blank, las rutas relativas no
// cargan). app.brokergy.es sirve /assets y /fonts públicamente.
const ASSET_URL = process.env.CIFO_ASSET_URL || process.env.VITE_APP_URL || 'https://app.brokergy.es';

// ─── Imports ESM diferidos de los módulos puros del frontend ─────────────────
let _cifoDocPromise = null;
function loadCifoDoc() {
    if (!_cifoDocPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/cifoDoc.js')).href;
        _cifoDocPromise = import(url);
    }
    return _cifoDocPromise;
}
// La cifra de la vía FM (26RES060FM_N · 26RES093FM_N): la MISMA cuenta que la
// pestaña Económico (logic/fmExpediente.js → calculateRes060FM).
let _fmExpPromise = null;
function loadFmExpediente() {
    if (!_fmExpPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/fmExpediente.js')).href;
        _fmExpPromise = import(url);
    }
    return _fmExpPromise;
}
let _calcPromise = null;
function loadCalc() {
    if (!_calcPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/calculator/logic/calculation.js')).href;
        _calcPromise = import(url);
    }
    return _calcPromise;
}
let _res080DocPromise = null;
function loadRes080Doc() {
    if (!_res080DocPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/res080Doc.js')).href;
        _res080DocPromise = import(url);
    }
    return _res080DocPromise;
}
let _fichasTecnicasPromise = null;
function loadFichasTecnicas() {
    if (!_fichasTecnicasPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/fichasTecnicas.js')).href;
        _fichasTecnicasPromise = import(url);
    }
    return _fichasTecnicasPromise;
}
let _annexPrefsPromise = null;
function loadAnnexPrefs() {
    if (!_annexPrefsPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/annexPrefs.js')).href;
        _annexPrefsPromise = import(url);
    }
    return _annexPrefsPromise;
}
let _terciarioPromise = null;
function loadTerciario() {
    if (!_terciarioPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/terciario.js')).href;
        _terciarioPromise = import(url);
    }
    return _terciarioPromise;
}
let _dacsPromise = null;
function loadDacs() {
    if (!_dacsPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/demandaAcs.js')).href;
        _dacsPromise = import(url);
    }
    return _dacsPromise;
}

// Parser de huecos/opacos del XML del CEE (equivalente Node de getHuecosFromXml,
// que en el frontend usa DOMParser). Solo se usa como fallback cuando el cee NO
// trae ya los arrays huecos/opacos. Devuelve [{nombre,tipo,superficie,transmitancia,
// factorSolar,orientacion}]. Async (xml2js).
//
// El .xml v3.0 (CE3X 3.1) no tiene <Elemento>: sus huecos y opacos van en
// <Modelo><Huecos>/<Opacos> y con otras unidades de medida (superficie neta,
// orientación en código). `huecosYOpacosV30` los devuelve con ESTA misma forma.
async function parseHuecosFromXmlNode(xmlStr) {
    if (!xmlStr || typeof xmlStr !== 'string') return [];
    const { esXmlCeeV30, huecosYOpacosV30 } = require('./cee/xmlCeeV30');
    if (esXmlCeeV30(xmlStr)) return huecosYOpacosV30(xmlStr);
    try {
        const xml2js = require('xml2js');
        const parsed = await xml2js.parseStringPromise(xmlStr, { explicitArray: false, ignoreAttrs: false });
        const out = [];
        const walk = (node) => {
            if (!node || typeof node !== 'object') return;
            for (const [key, val] of Object.entries(node)) {
                if (key.toLowerCase() === 'elemento') {
                    const arr = Array.isArray(val) ? val : [val];
                    for (const el of arr) collect(el);
                } else if (val && typeof val === 'object') {
                    walk(val);
                }
            }
        };
        const txt = (el, tag) => {
            const k = Object.keys(el || {}).find(x => x.toLowerCase() === tag.toLowerCase());
            const v = k ? el[k] : undefined;
            return (typeof v === 'string' ? v : (v && v._) || '').trim();
        };
        const num = (el, tag) => parseFloat((txt(el, tag) || '0').replace(',', '.')) || 0;
        const collect = (el) => {
            const tipo = txt(el, 'Tipo').toLowerCase();
            if (tipo === 'hueco') {
                out.push({ nombre: txt(el, 'Nombre') || 'Desconocido', tipo: 'Hueco', superficie: num(el, 'Superficie'), transmitancia: num(el, 'Transmitancia'), factorSolar: num(el, 'FactorSolar'), orientacion: txt(el, 'Orientacion') || 'Desconocida' });
            } else if (['fachada', 'cubierta', 'suelo', 'particioninteriorvertical', 'particioninteriorhorizontal'].includes(tipo)) {
                out.push({ nombre: txt(el, 'Nombre') || 'Desconocido', tipo: txt(el, 'Tipo') || 'Desconocido', superficie: num(el, 'Superficie'), transmitancia: num(el, 'Transmitancia'), orientacion: txt(el, 'Orientacion') || 'Desconocida' });
            }
        };
        walk(parsed);
        return out;
    } catch (e) {
        console.warn('[cifoService] parseHuecosFromXmlNode falló:', e.message);
        return [];
    }
}

// Asegura que cee.cee_inicial/final tengan huecos/opacos (pre-parseados desde XML
// si faltan) — así deriveRes080Data no necesita parser síncrono.
async function ensureHuecosParsed(cee) {
    const need = (obj, xml) => obj && (!obj.huecos || !obj.opacos) && xml;
    if (need(cee.cee_inicial, cee.xml_inicial)) {
        const all = await parseHuecosFromXmlNode(cee.xml_inicial);
        cee.cee_inicial.huecos = cee.cee_inicial.huecos || all.filter(e => e.tipo === 'Hueco');
        cee.cee_inicial.opacos = cee.cee_inicial.opacos || all.filter(e => e.tipo !== 'Hueco');
    }
    if (need(cee.cee_final, cee.xml_final)) {
        const all = await parseHuecosFromXmlNode(cee.xml_final);
        cee.cee_final.huecos = cee.cee_final.huecos || all.filter(e => e.tipo === 'Hueco');
        cee.cee_final.opacos = cee.cee_final.opacos || all.filter(e => e.tipo !== 'Hueco');
    }
}

// Capturas CE3X de la actuación de ventanas (documentacion.ce3x_capturas): en BD
// solo está el puntero a Drive, así que aquí se bajan y se embeben como data URI
// — es lo que sabe pintar el HTML que imprime Puppeteer. Una captura que no se
// pueda leer no tumba la generación: el certificado sale sin ella.
async function loadCe3xCapturas(exp) {
    const capturas = exp?.documentacion?.ce3x_capturas || {};
    const { getFileContent } = require('./driveService');
    const out = { antes: [], despues: [] };
    for (const slot of ['antes', 'despues']) {
        // Tolerante a la forma vieja (una captura suelta por fase).
        const val = capturas[slot];
        const lista = Array.isArray(val) ? val : (val && typeof val === 'object' ? [val] : []);
        for (const cap of lista) {
            if (!cap?.driveId) continue;
            try {
                const buf = await getFileContent(cap.driveId);
                if (!buf || !buf.length) continue;
                out[slot].push({
                    driveId: cap.driveId,
                    src: `data:${cap.mimeType || 'image/png'};base64,${Buffer.from(buf).toString('base64')}`,
                });
            } catch (e) {
                console.warn(`[cifoService] captura CE3X ${slot} ilegible (${cap.driveId}): ${e.message}`);
            }
        }
    }
    return out;
}

// Resultado energético RES080 (details + EFi/EFf + AETOTAL) — espejo de la rama
// RES080 de calcResults en ExpedienteDetailView.
async function computeRes080Results(exp) {
    const { calculateRes080, calculateRes080FromEmissions, calculateRes080Simplificado, calculateRes080SimplificadoFromXml } = await loadCalc();
    const cee = exp.cee || {};
    const ceeSourceManual = String(cee.cee_source || '').toLowerCase() === 'manual';
    // Método SIMPLIFICADO: por VECTOR energético en vez de por uso. Ver calculation.js.
    const esSimplificado = String(cee.metodo_ahorro || '').toLowerCase() === 'simplificado';
    let res080 = null;
    if (ceeSourceManual && esSimplificado && cee.emisiones_manual) {
        const em = cee.emisiones_manual;
        const supFallback = cee.superficie_manual || exp.oportunidades?.datos_calculo?.surface;
        res080 = calculateRes080Simplificado({
            emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
            emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
            combOtrosIni: cee.comb_otros_inicial, combOtrosFin: cee.comb_otros_final,
            superficieInicial: cee.superficie_manual_inicial || supFallback,
            superficieFinal: cee.superficie_manual_final || cee.superficie_manual_inicial || supFallback,
        });
    } else if (ceeSourceManual && cee.emisiones_manual) {
        const em = cee.emisiones_manual;
        const supFallback = cee.superficie_manual || exp.oportunidades?.datos_calculo?.surface;
        res080 = calculateRes080FromEmissions({
            emiAcsIni: em.acs_ini, emiAcsFin: em.acs_fin, emiCalIni: em.cal_ini, emiCalFin: em.cal_fin,
            emiRefIni: em.ref_ini, emiRefFin: em.ref_fin,
            combAcsInicial: cee.comb_acs_inicial, combAcsFinal: cee.comb_acs_final,
            combCalefaccionInicial: cee.comb_cal_inicial, combCalefaccionFinal: cee.comb_cal_final,
            combRefrigeracionInicial: cee.comb_ref_inicial, combRefrigeracionFinal: cee.comb_ref_final,
            superficieInicial: cee.superficie_manual_inicial || supFallback,
            superficieFinal: cee.superficie_manual_final || cee.superficie_manual_inicial || supFallback,
            // Con placas en algún CEE, sin la fotovoltaica (calculation.js, autoconsumoDeEmisiones).
            emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
            emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
            combOtrosIni: cee.comb_otros_inicial, combOtrosFin: cee.comb_otros_final,
        });
    } else if (cee.cee_inicial && cee.cee_final && esSimplificado) {
        // Con los dos .xml el simplificado sale exacto: el reparto por vector lo publica
        // el propio certificado (<EmisionesCO2><ConsumoElectrico>/<ConsumoOtros>).
        res080 = calculateRes080SimplificadoFromXml({
            xmlInicial: cee.cee_inicial, xmlFinal: cee.cee_final,
            xmlTextoInicial: cee.xml_inicial, xmlTextoFinal: cee.xml_final,
            combOtrosIni: cee.comb_otros_inicial, combOtrosFin: cee.comb_otros_final,
            superficieCustom: cee.superficie_custom,
        });
    } else if (cee.cee_inicial && cee.cee_final) {
        res080 = calculateRes080({
            xmlInicial: cee.cee_inicial, xmlFinal: cee.cee_final,
            xmlTextoInicial: cee.xml_inicial, xmlTextoFinal: cee.xml_final,
            combAcsInicial: cee.comb_acs_inicial, combAcsFinal: cee.comb_acs_final,
            combCalefaccionInicial: cee.comb_cal_inicial, combCalefaccionFinal: cee.comb_cal_final,
            combRefrigeracionInicial: cee.comb_ref_inicial, combRefrigeracionFinal: cee.comb_ref_final,
            superficieCustom: cee.superficie_custom,
        });
    }
    return res080;
}

// Extrae el fileId de Drive de un enlace (…/file/d/<ID>/…, …?id=<ID>, o el ID pelado).
function driveIdFromLink(link) {
    if (!link) return null;
    const s = String(link);
    const m = s.match(/[-\w]{25,}/);
    return m ? m[0] : null;
}

// ─── Carga del expediente con los MISMOS joins que GET /api/expedientes/:id ───
// (clientes, oportunidades, prescriptor instalador). Devuelve el objeto que
// espera deriveCifoData/buildCifoHtml.
async function loadExpedientePayload(numeroOrId) {
    let { data: simple } = await supabase.from('expedientes').select('*').eq('id', numeroOrId).maybeSingle();
    if (!simple) {
        const clean = String(numeroOrId).replace(/\s/g, '');
        const { data } = await supabase.from('expedientes')
            .select('*').ilike('numero_expediente', `%${clean}%`);
        if (data && data.length === 1) simple = data[0];
        else if (data && data.length > 1) return { ambiguous: data.map(d => d.numero_expediente) };
    }
    if (!simple) return { notFound: true };

    const [{ data: cli }, { data: op }] = await Promise.all([
        supabase.from('clientes').select('*').eq('id_cliente', simple.cliente_id).maybeSingle(),
        supabase.from('oportunidades').select('id, id_oportunidad, referencia_cliente, ficha, ref_catastral, datos_calculo, prescriptor_id, instalador_asociado_id').eq('id', simple.oportunidad_id).maybeSingle(),
    ]);

    let assignedPrescriptor = null, firmantePrescriptor = null;
    const targetInstId = simple.instalacion?.instalador_id || simple.instalador_asociado_id || op?.instalador_asociado_id || op?.prescriptor_id;
    if (targetInstId) {
        const { data: presInfo } = await supabase.from('prescriptores').select('*').eq('id_empresa', targetInstId).maybeSingle();
        if (presInfo) assignedPrescriptor = presInfo;
        // Instalador no habilitado en Industria → la empresa instaladora que consta
        // en el certificado es la habilitada que firma por él.
        const r = await resolveInstaladorFirmante(assignedPrescriptor, supabase);
        if (r.delegado) firmantePrescriptor = r.firmante;
    }

    const payload = {
        ...simple, clientes: cli || null, oportunidades: op || null,
        prescriptores: assignedPrescriptor, prescriptores_firmante: firmantePrescriptor,
    };
    return { exp: payload, op: op || {}, simple };
}

function resolveTipologia(exp, op) {
    // El número de expediente manda (es la ficha ya emitida); si no lo hay, la de la
    // oportunidad. Ver utils/fichas.js — misma detección que la numeración.
    return detectPrograma(exp, op || {});
}

// ─── Ahorro AE_TOTAL (savingsKwh) — espejo EXACTO de calcResults (final-first) ──
async function computeSavingsKwh(exp, op) {
    const { calculateSavings, calculateRes080, calculateRes080FromEmissions, calculateHybridization, resolveHybridInputs, BOILER_EFFICIENCIES, etaAcsExistente } = await loadCalc();
    const ficha = resolveTipologia(exp, op);
    const cee = exp.cee || {};
    const inst = exp.instalacion || {};
    const calcInputs = op?.datos_calculo?.inputs || {};
    let savings = null;

    // TERCIARIO (TER100 · TER173): AE_C + AE_ACS + AE_CAP, ponderado por el C_b en
    // TER173. Toda la derivación vive en el módulo compartido logic/terciario.js,
    // así que no hay que replicar el mapeo aquí.
    if (ficha === 'TER100' || ficha === 'TER173') {
        const { deriveTerciarioVars } = await loadTerciario();
        return deriveTerciarioVars({ ...exp, oportunidades: op }).savingsKwh || 0;
    }

    if (ficha === 'RES060' || ficha === 'RES093') {
        const ceeFinalValido = cee.cee_final && parseFloat(cee.cee_final.demandaCalefaccion) > 0;
        const ceeBase = ceeFinalValido ? cee.cee_final : (cee.cee_inicial || cee.cee_final || {});
        const superficie = parseFloat(ceeBase.superficieHabitable) || parseFloat(op?.datos_calculo?.surface) || 0;
        const q_net_heating = (parseFloat(ceeBase.demandaCalefaccion) || 0) * superficie || parseFloat(op?.datos_calculo?.Q_net) || 0;

        const { resolveDacs } = await loadDacs();
        const dacs = resolveDacs(cee, ceeBase, { demandAcsFallback: op?.datos_calculo?.demand_acs }).value;

        if (superficie > 0 && q_net_heating > 0) {
            const boilerEffId = inst.caldera_antigua_cal?.rendimiento_id || 'default';
            const boilerEffValue = BOILER_EFFICIENCIES.find(b => b.id === boilerEffId)?.value || 0.65;
            const scopHeating = parseFloat(inst.aerotermia_cal?.scop) || 3.2;
            const scopAcs = inst.misma_aerotermia_acs ? scopHeating : (parseFloat(inst.aerotermia_acs?.scop) || 2.5);
            let cb = 1;
            const hibridActive = (inst.hibridacion ?? calcInputs.hibridacion) ?? esHibridacion(ficha);
            if (hibridActive) {
                const hybridRes = calculateHybridization({
                    demandAnnual: q_net_heating,
                    zone: op?.datos_calculo?.zona || 'D3',
                    ...resolveHybridInputs(inst, calcInputs, op?.datos_calculo?.zona),
                });
                cb = hybridRes.cb;
            }
            // Fuente única con el panel económico de la app (aerotermiaUnits.js): un
            // acumulador computa aunque no apunte a ningún modelo del catálogo.
            const changeAcsFlag = acsComputaAhorro(inst);
            savings = calculateSavings({
                q_net_heating,
                dacs: inst.cambio_acs !== false ? dacs : 0,
                boilerEff: boilerEffValue,
                // η_ACS propio (termo eléctrico = 1,00): el mismo que imprime el CIFO.
                acsEff: etaAcsExistente(inst, boilerEffValue).value,
                scopHeating, scopAcs, cb,
                changeAcs: changeAcsFlag,
            });
        }
    }
    // RES080 no se genera por esta vía (Certificado Final de Obra, plantilla propia).
    return savings?.savingsKwh || 0;
}

// ─── Vía FM: la cifra y los datos de la ficha FM (results.res060fc) ──────────
// Solo para los números FM que van por ESTE certificado (26RES060FM_N y
// 26RES093FM_N; los 26RES080FM_N van por el Certificado RES080). Devuelve el
// resultado de `calculateRes060FM` o null. Solo LEE: el modelo del catálogo se pide
// cuando la vigente va en clima MEDIO en una zona cálida, que es cuando la FM
// necesita su SCOP CÁLIDO (logic/climaFm.js) — igual que la ficha del expediente.
const ES_FM_CIFO = /^\d{2}(RES060|RES093)FM_\d+$/i;
async function computeFmResult(exp, op) {
    if (!ES_FM_CIFO.test(String(exp?.numero_expediente || '').trim())) return null;
    const { calcularFmExpediente } = await loadFmExpediente();
    const { climaScopForzado, zoneClimateSeason, CLIMA_SCOP } = await loadCalc();
    const inst = exp.instalacion || {};
    const zona = op?.datos_calculo?.zona || op?.datos_calculo?.inputs?.zona || null;
    let modeloFm = null;
    const idModelo = inst.aerotermia_cal?.aerotermia_db_id;
    if (idModelo != null && climaScopForzado(inst) === CLIMA_SCOP.MEDIO && zoneClimateSeason(zona) === CLIMA_SCOP.CALIDO) {
        const { data } = await supabase.from('aerotermia').select('*').eq('id', idModelo).maybeSingle();
        modeloFm = data || null;
    }
    return calcularFmExpediente({ expediente: { ...exp, oportunidades: op || exp.oportunidades }, modeloFm });
}

// ─── Anexos: una FT por MODELO distinto + extras del CIFO ────────────────────
// Los huecos de ficha técnica los decide `resolveFichaSlots` (fichasTecnicas.js),
// la MISMA función que usa el modal: una ficha por modelo de bomba de calor, no
// una por hueco. Así una cascada de modelos distintos lleva las suyas y un equipo
// que resuelve calefacción y ACS no se adjunta dos veces.
// Respeta las preferencias que el usuario dejó guardadas en el modal
// (documentacion.cifo_annex_prefs): ORDEN de los anexos y PÁGINAS EXCLUIDAS de
// cada uno. Misma lógica que la app — el helper es el módulo compartido
// logic/annexPrefs.js.
async function resolveAnnexAttachments(exp) {
    const doc = exp.documentacion || {};
    const { resolveAllFichaSlots, ftDocFields } = await loadFichasTecnicas();
    // TODOS los huecos, como el modal: los de la bomba de calor y, en un RES080
    // con sustitución de ventanas, el marco y el vidrio. Con `resolveFichaSlots`
    // a secas el Certificado RES080 decía «se adjunta ficha técnica completa del
    // marco y del cristal en anexos» y no las llevaba (26RES080_59, 13/10/2026).
    const slots = resolveAllFichaSlots(exp);
    const tieneAcs = slots.some(s => s.cubreAcs);
    const attachments = [];

    for (const slot of slots) {
        const fields = ftDocFields(slot.type);
        const driveId = doc[fields.id] || driveIdFromLink(doc[fields.link]);
        if (driveId) attachments.push({ id: slot.id, label: slot.label, file: { driveId } });
    }
    // La carta del fabricante sobre la inercia va con un CIFO FM SIEMPRE (con o sin
    // depósito; Fran, 05/12/2026) si es del mismo equipo (inerciaFm.anexoInerciaVigente).
    const { anexoInerciaVigente } = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/inerciaFm.js')).href);
    for (const ex of (Array.isArray(doc.cifo_extra_annexes) ? doc.cifo_extra_annexes : [])) {
        if (!anexoInerciaVigente(ex, exp.instalacion || {}, exp.numero_expediente)) continue;
        const id = ex.driveId || driveIdFromLink(ex.link);
        if (id) {
            attachments.push({ id: `extra_${id}`, label: ex.label || ex.fileName || 'Documento anexo', file: { driveId: id } });
        }
    }

    const { readAnnexPrefs, orderAttachments, buildAnnexPayload } = await loadAnnexPrefs();
    const prefs = readAnnexPrefs(doc);
    const ordered = orderAttachments(attachments, prefs);
    const annexes = buildAnnexPayload(ordered, prefs, { tieneAcs });
    return { attachments: ordered, annexes, tieneAcs };
}

// ─── Ensamblado AUTOMÁTICO de los anexos que justifican el SCOP ───────────────
// Antes de generar, para cada MODELO distinto que pide el expediente (los huecos
// que devuelve `resolveFichaSlots`: cascada con equipos distintos → uno por cada
// uno; equipo que cubre calefacción y ACS → uno solo):
//   1) Si la ficha técnica NO está en su slot pero el modelo del catálogo la tiene,
//      la copia a "3. FICHAS TÉCNICAS Y CERTIFICACIONES" y rellena el slot.
//   2) Si el método de SCOP es EPREL y hay url_eprel, DESCARGA el Fiche (+Label) de
//      la API pública de EPREL, los guarda en Drive y los registra en
//      cifo_extra_annexes[] (idempotente por nombre) → se fusionan en el PDF.
//   3) Enriquece la fila del catálogo `aerotermia`: si le falta `eprel` o
//      `ficha_tecnica` y ahora los tenemos, la actualiza (para la próxima vez).
// Muta exp.documentacion EN MEMORIA (el guardado final del PDF lo persiste todo).
// Persiste aparte solo la tabla `aerotermia`. Devuelve { warnings, catalogUpdates }.
async function ensureScopAnnexes(exp) {
    const inst = exp.instalacion || {};
    const doc = exp.documentacion || (exp.documentacion = {});
    const op = exp.oportunidades || {};
    const warnings = [];
    const catalogUpdates = [];
    const { resolveFichaSlots, ftDocFields, ftFileName } = await loadFichasTecnicas();
    const slots = resolveFichaSlots(inst);

    const driveFolderId = op.datos_calculo?.drive_folder_id || op.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id || null;
    let ftFolderId;
    const ensureFtFolder = async () => {
        if (ftFolderId !== undefined) return ftFolderId;
        ftFolderId = driveFolderId
            ? (await driveService.findSubfolderByName(driveFolderId, SUBCARPETA_FT) || await driveService.createSubfolder(driveFolderId, SUBCARPETA_FT))
            : null;
        return ftFolderId;
    };

    const extras = Array.isArray(doc.cifo_extra_annexes) ? doc.cifo_extra_annexes : (doc.cifo_extra_annexes = []);
    const hasExtra = (fileName) => extras.some(e => e.fileName === fileName);

    // Un hueco de ficha (`slot`) = un MODELO. `slot.unidad` es la unidad de la que
    // sale (su método de SCOP y su URL EPREL son los suyos, no los del bloque).
    const processSlot = async (slot) => {
        const node = slot.unidad;
        if (!node) return;
        const { link: slotLink, id: slotId } = ftDocFields(slot.type);
        const dbId = node.aerotermia_db_id;
        const queEs = slot.cubreCal && slot.cubreAcs ? 'calefacción y ACS' : slot.cubreCal ? 'calefacción' : 'ACS';

        let catalog = null;
        if (dbId) {
            const { data } = await supabase.from('aerotermia').select('id, eprel, ficha_tecnica').eq('id', dbId).maybeSingle();
            catalog = data || null;
        }

        // 1) Ficha técnica desde el catálogo si falta en el slot.
        if (!doc[slotLink] && catalog?.ficha_tecnica) {
            const fid = await ensureFtFolder();
            const catFtId = driveIdFromLink(catalog.ficha_tecnica);
            if (fid && catFtId) {
                // Nombre CANÓNICO (el mismo que usa la app): Drive es la fuente de
                // verdad y la ficha se busca por nombre — si aquí se guardara con
                // otro, el modal no la encontraría y volvería a copiarla.
                const copied = await driveService.copyFile(catFtId, fid, ftFileName(exp.numero_expediente, slot.type));
                if (copied) { doc[slotLink] = copied.link; doc[slotId] = copied.id; }
                else warnings.push(`No se pudo copiar la ficha técnica del catálogo para ${queEs}${slot.modeloLabel ? ` (${slot.modeloLabel})` : ''}.`);
            }
        }

        // 2) EPREL: descargar Fiche + Label y registrarlos como anexos.
        if ((node.metodo_scop || '').toLowerCase() === 'eprel' && node.url_eprel) {
            const m = String(node.url_eprel).match(/product\/([a-zA-Z]+)\/(\d+)/);
            if (m) {
                const grupo = m[1], id = m[2];
                const fid = await ensureFtFolder();
                if (fid) {
                    const items = [
                        ['Ficha EPREL', `Fiche_${id}_ES.pdf`, `https://eprel.ec.europa.eu/api/products/${grupo}/${id}/fiches?language=ES`],
                        ['Etiqueta EPREL', `Label_${id}.pdf`, `https://eprel.ec.europa.eu/api/products/${grupo}/${id}/labels?format=PDF`],
                    ];
                    for (const [label, fileName, apiUrl] of items) {
                        if (hasExtra(fileName)) continue;
                        try {
                            const r = await fetch(apiUrl, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; Brokergy/1.0)', 'Accept': 'application/pdf,*/*' } });
                            const buf = Buffer.from(await r.arrayBuffer());
                            const isPdf = r.ok && buf.length > 4 && buf[0] === 0x25 && buf[1] === 0x50;
                            if (isPdf) {
                                const saved = await driveService.saveFileToFolder(fid, fileName, 'application/pdf', buf);
                                if (saved) extras.push({ driveId: saved.id, link: saved.link, fileName, label: `${label} ${id}` });
                            } else {
                                warnings.push(`No se pudo descargar la ${label.toLowerCase()} EPREL ${id} (estado ${r.status}): adjúntala a mano.`);
                            }
                        } catch (e) {
                            warnings.push(`No se pudo descargar la ${label.toLowerCase()} EPREL ${id}: ${e.message}`);
                        }
                    }
                }
            } else {
                warnings.push(`La URL EPREL de ${queEs}${slot.modeloLabel ? ` (${slot.modeloLabel})` : ''} no tiene el formato esperado (…/product/grupo/id).`);
            }
        }

        // 3) Enriquecer el catálogo para la próxima vez.
        if (dbId && catalog) {
            const upd = {};
            if (!catalog.eprel && node.url_eprel) upd.eprel = node.url_eprel;
            if (!catalog.ficha_tecnica && (doc[slotLink] || node.url_ficha)) upd.ficha_tecnica = doc[slotLink] || node.url_ficha;
            if (Object.keys(upd).length) {
                const { error } = await supabase.from('aerotermia').update(upd).eq('id', dbId);
                if (!error) catalogUpdates.push({ id: dbId, campos: Object.keys(upd) });
            }
        }
    };

    // Un modelo por hueco: la cascada con equipos distintos trae su propia ficha y
    // el equipo que resuelve calefacción y ACS se procesa UNA vez.
    for (const slot of slots) await processSlot(slot);
    return { warnings, catalogUpdates };
}

// ─── Inercia vía FM: las filas del catálogo de las unidades de calefacción ─────
// El mínimo de agua del fabricante y su fuente están en `aerotermia.inercia_*`
// (scripts/aerotermia_inercia.sql). Solo hace falta en un RES060FM. Si el catálogo
// no responde, se devuelve vacío y el CIFO NO se genera («falta el mínimo del
// fabricante»): mejor parar que certificar sin la especificación.
async function cargarCatalogoInercia(exp) {
    const { aplicaInerciaFm, idsCatalogoInercia } = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/inerciaFm.js')).href);
    if (!aplicaInerciaFm(exp?.numero_expediente)) return null;
    const ids = [...new Set(idsCatalogoInercia(exp.instalacion || {}).filter(v => v != null))];
    if (!ids.length) return [];
    const { data, error } = await supabase.from('aerotermia').select('*').in('id', ids);
    if (error) { console.error('[cifo] catálogo de inercia:', error.message); return []; }
    return data || [];
}

// ─── La CARTA del fabricante sobre la inercia, anexa SIEMPRE al CIFO FM ───
// (Fran, 01/12/2026; «se aportará siempre», 05/12/2026: con o sin depósito). Hay
// marcas que no dan un mínimo sino una carta (Panasonic, Aquarea K, L, M y N): vive
// en la carpeta del catálogo (`aerotermia.inercia_carta`), se COPIA a «3. FICHAS
// TÉCNICAS Y CERTIFICACIONES» del expediente y se registra en `cifo_extra_annexes`
// con `origen: 'inercia_fabricante'` y el id del modelo. Idempotente por modelo. Qué
// anexos van al PDF lo decide `anexoInerciaVigente` (con otro equipo, se queda fuera).
//   · `persistir: false` (generarCifo): solo en memoria — el guardado final escribe
//     `documentacion` entera, y exp.documentacion es ese mismo objeto.
//   · `persistir: true` (la ruta de la app): RPC atómica `cifo_annex_append` (regla 19).
async function ensureCartaInercia(exp, catalogo, { persistir = false } = {}) {
    const { inerciaFm, ORIGEN_CARTA_INERCIA, nombreCartaInercia } = await import(pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/inerciaFm.js')).href);
    const out = { nuevos: [], warnings: [] };
    if (!catalogo) return out;
    const fi = inerciaFm(exp.instalacion || {}, catalogo);
    if (!fi.cartas?.length) return out;
    const doc = exp.documentacion || (exp.documentacion = {});
    const extras = Array.isArray(doc.cifo_extra_annexes) ? doc.cifo_extra_annexes : (doc.cifo_extra_annexes = []);
    const op = exp.oportunidades || {};
    const driveFolderId = op.datos_calculo?.drive_folder_id || op.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id || null;
    for (const c of fi.cartas) {
        if (extras.some(e => e?.origen === ORIGEN_CARTA_INERCIA && String(e.aerotermia_id) === String(c.id))) continue;
        const fila = (Array.isArray(catalogo) ? catalogo : Object.values(catalogo)).find(f => String(f?.id) === String(c.id)) || { id: c.id, marca: c.marca };
        const srcId = driveIdFromLink(c.carta);
        if (!driveFolderId || !srcId) { out.warnings.push(`No se pudo anexar la carta del fabricante de ${c.modelo}: ${driveFolderId ? 'el enlace del catálogo no es de Drive' : 'el expediente no tiene carpeta de Drive'}.`); continue; }
        const ftFolder = await driveService.findSubfolderByName(driveFolderId, SUBCARPETA_FT) || await driveService.createSubfolder(driveFolderId, SUBCARPETA_FT);
        const fileName = nombreCartaInercia(exp.numero_expediente, fila);
        const copia = ftFolder ? await driveService.copyFile(srcId, ftFolder, fileName) : null;
        if (!copia) { out.warnings.push(`No se pudo copiar la carta del fabricante de ${c.modelo} a la carpeta del expediente.`); continue; }
        const annex = {
            driveId: copia.id, link: copia.link, fileName,
            label: `Carta de ${fila.marca ? String(fila.marca).charAt(0) + String(fila.marca).slice(1).toLowerCase() : 'el fabricante'}: volumen mínimo de agua (inercia)`,
            origen: ORIGEN_CARTA_INERCIA, aerotermia_id: c.id,
        };
        if (persistir) {
            const { error } = await supabase.rpc('cifo_annex_append', { p_id: exp.id, p_annex: annex });
            if (error) { out.warnings.push(`La carta de ${c.modelo} se copió pero no se pudo registrar: ${error.message}`); continue; }
        }
        extras.push(annex);
        out.nuevos.push(annex);
    }
    return out;
}

// ─── Validación → incidencias (GRAVE bloquea; LEVE avisa y genera igual) ───────
function buildValidation(exp, data, savingsKwh, folderId) {
    const inst = exp.instalacion || {};
    const doc = exp.documentacion || {};
    const blocking = [];
    const warnings = [];

    // Bloqueantes (GRAVE): sin ellos el CIFO es inválido.
    // En el terciario la calefacción es alcance OPCIONAL (puede ser solo ACS y/o piscina),
    // así que la demanda/superficie/SCOP de calefacción solo se exigen si se actúa
    // sobre ella; a cambio se exige que el ahorro total no sea cero.
    if (data.tieneCalefaccion) {
        if (!(parseFloat(data.sRaw) > 0) || !(parseFloat(data.dcalRaw) > 0)) {
            blocking.push('No se puede generar el CIFO: falta la demanda de calefacción (D_CAL) y/o la superficie (S). Aporta el CEE con esos datos.');
        }
        if (!(data.scopCalRaw > 0)) {
            blocking.push('No se puede generar el CIFO: falta el SCOP de la bomba de calor de calefacción.');
        }
    }
    if (data.isTerciario) {
        if (!data.tieneCalefaccion && !data.tieneAcs && !data.tienePiscina) {
            blocking.push('No se puede generar el CIFO: la actuación no alcanza ningún servicio (calefacción, ACS ni piscina). Marca el alcance en la pestaña Instalación.');
        }
        if (data.tieneAcs && !(data.scopAcsRaw > 0)) {
            blocking.push('No se puede generar el CIFO: la actuación incluye ACS pero falta el SCOP_dhw de la bomba de calor de ACS.');
        }
        if (data.tienePiscina && !(data.scopPoolRaw > 0 && parseFloat(data.dcapRaw) > 0)) {
            blocking.push('No se puede generar el CIFO: la actuación incluye calentamiento de piscina pero falta la demanda D_CAP y/o el SCOP_pwh.');
        }
        if (!(parseFloat(savingsKwh) > 0)) {
            blocking.push('No se puede generar el CIFO: el ahorro de energía calculado es cero. Revisa las demandas y los SCOP de los servicios dentro del alcance.');
        }
    }
    // TER173 sin datos de hibridación: el C_b se queda en 1 y el ahorro sale como si
    // la caldera se hubiera retirado —o sea, declarando como ahorro lo que la caldera
    // sigue aportando—. Es BLOQUEANTE y no un aviso: la cifra que produce no es
    // conservadora, es más alta que la real, y va firmada.
    if (data.isTer173 && data.cbIncompleto) {
        blocking.push('No se puede generar el CIFO: en TER173 el ahorro se pondera con el coeficiente de cobertura por bivalencia (C_b) y faltan sus datos. Rellena en la pestaña Instalación la potencia térmica de la bomba de calor y, si el método es por caldera, la potencia nominal de la caldera existente.');
    }
    // Vía FM: lo que hace inválido el certificado como ficha FM (sin cifra FM, sin
    // ACS con la bomba, D_cal sin CEE, ficha o tipología que no casan…). Lo decide
    // deriveCifoData (`data.fm`), el mismo criterio que el botón «Generar» de la app.
    if (data.fm) {
        for (const t of data.fm.bloqueos || []) blocking.push(`No se puede generar el CIFO ${data.fm.codigo}: ${t}`);
        for (const t of data.fm.avisos || []) warnings.push(`CIFO ${data.fm.codigo}: ${t}`);
    }
    // Vía FM (RES060FM): la inercia del documento 3.c, con el mínimo del fabricante
    // acreditado en el catálogo. Sin él, sin el caso o con menos litros, NO se genera
    // (Fran, 30/11/2026): es lo mismo que pide la puerta de «Generar» de la app.
    if (data.fmInercia) {
        for (const t of data.fmInercia.falta || []) blocking.push(`No se puede generar el CIFO: ${t}`);
    }
    if (!data.empNombre || data.empNombre === '—') {
        blocking.push('No se puede generar el CIFO: falta la empresa instaladora asociada al expediente.');
    }
    if (!folderId) {
        blocking.push('No se puede generar el CIFO: el expediente no tiene carpeta de Drive donde guardarlo.');
    }

    // Leves: se genera igual, pero conviene revisarlas.
    if (data.tieneCalefaccion && data.metodoCal === 'eprel' && !inst.aerotermia_cal?.url_eprel) {
        warnings.push('El método de SCOP en calefacción es EPREL pero falta la URL EPREL de la unidad exterior.');
    }
    // Piscina (terciario): el SCOP_pwh se justifica con la ficha técnica del equipo, que
    // se adjunta como anexo extra del CIFO (no tiene slot propio en el catálogo).
    if (data.tienePiscina) {
        const extras = Array.isArray(doc.cifo_extra_annexes) ? doc.cifo_extra_annexes : [];
        if (extras.length === 0) {
            warnings.push('La actuación incluye calentamiento de piscina: adjunta la ficha técnica del equipo de piscina como anexo del CIFO para justificar el SCOP_pwh.');
        }
        if (!inst.piscina?.equipo?.numero_serie) {
            warnings.push('Falta el nº de serie del equipo de calentamiento de piscina.');
        }
    }
    // Instalaciones EN CASCADA: cada equipo tiene que ir identificado con su nº de
    // serie en la tabla del CIFO, y dos equipos distintos no pueden compartirlo.
    for (const [bloque, aero] of [['calefacción', inst.aerotermia_cal], ['ACS', inst.misma_aerotermia_acs ? null : inst.aerotermia_acs]]) {
        if (!aero) continue;
        if (bloque === 'ACS' && !data.tieneAcs) continue;
        const uds = getUnidadesAero(aero);
        if (uds.length < 2) continue;
        const faltan = unidadesSinSerie(aero);
        if (faltan.length) {
            warnings.push(`Instalación en cascada de ${bloque} (${uds.length} equipos): falta el nº de serie del equipo ${faltan.join(', ')}.`);
        }
        const series = uds.map(u => String(u.numero_serie || u.n_serie_ext || '').trim().toUpperCase()).filter(Boolean);
        if (new Set(series).size !== series.length) {
            warnings.push(`Instalación en cascada de ${bloque}: hay números de serie repetidos entre los equipos. Revisa que no sea una copia por error.`);
        }
    }
    if (data.tieneAcs) {
        const acsAero = inst.misma_aerotermia_acs ? inst.aerotermia_cal : inst.aerotermia_acs;
        const serieCal = inst.aerotermia_cal?.numero_serie || inst.aerotermia_cal?.n_serie_ext;
        const serieAcs = inst.misma_aerotermia_acs ? serieCal : (inst.aerotermia_acs?.numero_serie || inst.aerotermia_acs?.n_serie_ext);
        // El acumulador queda fuera: su serie es la del DEPÓSITO (dato distinto por
        // naturaleza), y los nodos antiguos arrastran la de la BdC sin que se imprima.
        // En un CONJUNTO las dos series COINCIDEN porque es la misma máquina: el
        // aviso solo tiene sentido cuando el ACS es otro equipo (`acsEsOtraMaquina`).
        if (acsEsOtraMaquina(inst) && !esAcumuladorAero(acsAero) && serieAcs && serieCal && serieAcs === serieCal) {
            warnings.push('El nº de serie del equipo de ACS coincide con el de calefacción: revisa que no sea una copia por error.');
        }
    }
    if (data.fechaInicio === '—' || data.fechaFin === '—') {
        warnings.push('Faltan las fechas de inicio/fin de la actuación (facturas o pruebas del certificado de instalación).');
    }
    return { blocking, warnings };
}

// Registra incidencias en documentacion.incidencias[] (mismo shape que el módulo
// de incidencias). Dedup por texto entre las ABIERTAS para no duplicar al regenerar.
function appendIncidencias(docObj, items, severidad) {
    const list = docObj.incidencias || (docObj.incidencias = []);
    const abiertasTxt = new Set(list.filter(i => i.estado !== 'SUBSANADA').map(i => i.texto));
    let added = 0;
    for (const texto of items) {
        if (abiertasTxt.has(texto)) continue;
        list.push({
            id: `${Date.now()}_${added}_inc`,
            texto,
            procedencia: 'AGENTE_IA',
            severidad,
            estado: 'ABIERTA',
            fecha: new Date().toISOString(),
            usuario: 'ASISTENTE_IA',
            resuelta_at: null,
            resuelta_por: null,
        });
        added++;
    }
    return added;
}

// ─── Estado (lo que falta / si puede generar) — espejo del checklist ──────────
async function getEstadoCifo(numeroOrId) {
    const loaded = await loadExpedientePayload(numeroOrId);
    if (loaded.notFound) return { ok: false, message: `No se encontró el expediente "${numeroOrId}".` };
    if (loaded.ambiguous) return { ok: false, message: 'Número de expediente ambiguo.', coincidencias: loaded.ambiguous };
    const { exp, op } = loaded;

    const tipologia = resolveTipologia(exp, op);
    const folderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id || null;

    let blocking, warnings;
    if (tipologia === 'RES080') {
        await ensureHuecosParsed(exp.cee || {});
        const results = await computeRes080Results(exp);
        ({ blocking, warnings } = buildValidationRes080(exp, results, folderId));
    } else {
        const { deriveCifoData } = await loadCifoDoc();
        const savingsKwh = await computeSavingsKwh(exp, op);
        // Vía FM: el certificado sale como su ficha FM, con la cifra FM.
        const res060fc = await computeFmResult(exp, op);
        const inerciaCatalogo = await cargarCatalogoInercia(exp);
        const data = deriveCifoData({ expediente: exp, results: { savingsKwh, inerciaCatalogo, ...(res060fc ? { res060fc } : {}) } });
        ({ blocking, warnings } = buildValidation(exp, data, savingsKwh, folderId));
    }
    warnings =[...warnings, ...await avisosFichasTecnicas(exp, tipologia === 'RES080' ? 'RES080' : 'CIFO', { contarCatalogo: true })];

    return {
        ok: true, tipologia,
        expediente: exp.numero_expediente,
        puede_generar: blocking.length === 0,
        datos_faltan: blocking,
        avisos: warnings,
        ya_generado: !!exp.documentacion?.cert_cifo_drive_link,
        ya_firmado: !!exp.documentacion?.cert_cifo_signed_link,
    };
}

// Validación RES080 (Certificado Final de Obra): GRAVE si no hay comparativa
// energética (sin la cual el AETOTAL no existe) o falta carpeta; LEVE lo demás.
function buildValidationRes080(exp, results, folderId) {
    const inst = exp.instalacion || {};
    const doc = exp.documentacion || {};
    const blocking = [];
    const warnings = [];
    if (!results || !(parseFloat(results.ahorroEnergiaFinalTotal) > 0)) {
        blocking.push('No se puede generar el RES080: falta la comparativa energética (los dos CEE inicial y final en XML, o las emisiones manuales) para calcular el ahorro AE_TOTAL.');
    }
    if (!folderId) {
        blocking.push('No se puede generar el RES080: el expediente no tiene carpeta de Drive donde guardarlo.');
    }
    if (!(parseFloat(inst.aerotermia_cal?.scop) > 0)) {
        warnings.push('Falta el SCOP de la aerotermia de calefacción: la justificación del SCOP saldrá incompleta.');
    }
    return { blocking, warnings };
}

// Fichas técnicas que el expediente pide y no están: UNA por MODELO distinto de
// bomba de calor (fichasTecnicas.js). Se comprueba fuera de buildValidation* porque
// resolver los huecos exige el import ESM, y los dos validadores son síncronos.
//
// `contarCatalogo` (lo usa `estado_cifo`, que NO genera): un hueco vacío cuyo
// MODELO tiene ficha en el catálogo no falta, porque `ensureScopAnnexes` la copia
// sola al generar. Sin esto, `estado_cifo` avisaba «Falta la ficha técnica…» de
// fichas que el CIFO acaba llevando (26RES060_136 y _195, 18/10/2026). En la
// generación no se pasa: ahí corre DESPUÉS de la copia y el slot ya dice la verdad.
async function avisosFichasTecnicas(exp, docLabel, { contarCatalogo = false } = {}) {
    const doc = exp.documentacion || {};
    const { resolveFichaSlots, ftDocFields } = await loadFichasTecnicas();
    const out = [];
    const slots = resolveFichaSlots(exp.instalacion);
    const vacios = slots.filter(s => { const f = ftDocFields(s.type); return !(doc[f.id] || doc[f.link]); });
    let conFichaEnCatalogo = new Set();
    if (contarCatalogo) {
        const ids = [...new Set(vacios.map(s => s.unidad?.aerotermia_db_id).filter(Boolean))];
        if (ids.length) {
            const { data, error } = await supabase.from('aerotermia').select('id, ficha_tecnica').in('id', ids);
            // Si el catálogo no responde se avisa como antes: mejor un aviso de más
            // que callar una ficha que de verdad falta.
            if (!error) conFichaEnCatalogo = new Set((data || []).filter(r => driveIdFromLink(r.ficha_tecnica)).map(r => String(r.id)));
        }
    }
    for (const slot of vacios) {
        if (conFichaEnCatalogo.has(String(slot.unidad?.aerotermia_db_id ?? ''))) continue;
        const queEs = slot.cubreCal && slot.cubreAcs ? 'calefacción y ACS' : slot.cubreCal ? 'calefacción' : 'ACS';
        const cual = slot.modeloLabel ? ` (${slot.modeloLabel}${slot.detalle ? ` — ${slot.detalle}` : ''})` : '';
        out.push(`Falta la ficha técnica de la aerotermia de ${queEs}${cual}: el ${docLabel} se genera sin ese anexo.`);
    }
    return out;
}

// ─── Generación ───────────────────────────────────────────────────────────────
async function generarCifo(numeroOrId, { force = false } = {}) {
    const loaded = await loadExpedientePayload(numeroOrId);
    if (loaded.notFound) return { ok: false, message: `No se encontró el expediente "${numeroOrId}".` };
    if (loaded.ambiguous) return { ok: false, message: 'Número de expediente ambiguo.', coincidencias: loaded.ambiguous };
    const { exp, op, simple } = loaded;
    const numexpte = exp.numero_expediente;

    const tipologia = resolveTipologia(exp, op);
    if (exp.documentacion?.cert_cifo_signed_link && !force) {
        return { ok: false, tipologia, needsConfirm: true, message: `Ya existe un ${tipologia === 'RES080' ? 'Certificado RES080' : 'CIFO'} FIRMADO. Regenerar invalidaría la firma. Vuelve a llamar con force:true si de verdad quieres regenerar el borrador.` };
    }

    const folderId = op?.datos_calculo?.drive_folder_id || op?.datos_calculo?.inputs?.drive_folder_id || exp.drive_folder_id || null;

    // Ensamblar los anexos que justifican el SCOP (FT del catálogo si falta + EPREL
    // Fiche/Label) y enriquecer el catálogo. Muta exp.documentacion en memoria, así
    // que resolveAnnexAttachments (más abajo) ya los incluye.
    const scopAnnex = await ensureScopAnnexes(exp);

    // Construir HTML + validación según tipología (RES060/093 vs RES080). El resto
    // (render, fusión de anexos, guardado, enlace, historial, incidencias) es común.
    let html, blocking, warnings, attachments, annexes, docLabel;
    if (tipologia === 'RES080') {
        await ensureHuecosParsed(exp.cee || {});
        const results = await computeRes080Results(exp);
        ({ blocking, warnings } = buildValidationRes080(exp, results, folderId));
        if (blocking.length === 0) {
            const { deriveRes080Data, buildRes080Html } = await loadRes080Doc();
            const data = deriveRes080Data({ expediente: exp, results });
            ({ attachments, annexes } = await resolveAnnexAttachments(exp));
            const ce3x = await loadCe3xCapturas(exp);
            // Misma placa y mismo motivo que en el CIFO (ver la rama de abajo): el
            // Certificado RES080 justifica su SCOP_dhw con el mismo Anexo VI.
            const placaAcs = await resolverPlacaAcs(exp, folderId, { conImagen: true })
                .catch((e) => ({ aplica: false, src: null, aviso: `No se pudo resolver la placa: ${e.message}` }));
            if (placaAcs.aplica && placaAcs.aviso) warnings = [...(warnings || []), placaAcs.aviso];
            html = buildRes080Html({ data, appUrl: ASSET_URL, attachments, isForPdf: true, ce3x, placaAcs });
        }
        docLabel = 'Certificado Reforma RES080';
    } else {
        const { deriveCifoData, buildCifoHtml } = await loadCifoDoc();
        const savingsKwh = await computeSavingsKwh(exp, op);
        // Vía FM: el certificado sale como su ficha FM, con la cifra FM.
        const res060fc = await computeFmResult(exp, op);
        const inerciaCatalogo = await cargarCatalogoInercia(exp);
        const data = deriveCifoData({ expediente: exp, results: { savingsKwh, inerciaCatalogo, ...(res060fc ? { res060fc } : {}) } });
        ({ blocking, warnings } = buildValidation(exp, data, savingsKwh, folderId));
        if (blocking.length === 0) {
            // La carta del fabricante (si su modelo la tiene) va anexa, con o sin depósito.
            const carta = await ensureCartaInercia(exp, inerciaCatalogo);
            warnings = [...(warnings || []), ...carta.warnings];
            ({ attachments, annexes } = await resolveAnnexAttachments(exp));
            // La PLACA de la unidad exterior, cuando el SCOP_dhw se justifica por el
            // Anexo VI: el COP a A7/W55 no lo publican todas las fichas técnicas y sin
            // la placa el verificador no puede comprobar de dónde sale. Un fallo al
            // leerla NO tumba la generación: sale como aviso (placaAviso, abajo).
            const placaAcs = await resolverPlacaAcs(exp, folderId, { conImagen: true })
                .catch((e) => ({ aplica: false, src: null, aviso: `No se pudo resolver la placa: ${e.message}` }));
            if (placaAcs.aplica && placaAcs.aviso) warnings = [...(warnings || []), placaAcs.aviso];
            html = buildCifoHtml({ data, appUrl: ASSET_URL, attachments, withAnnexPreview: false, placaAcs });
        }
        docLabel = 'Certificado CIFO';
    }

    // Sumar los avisos del ensamblado de anexos (EPREL/FT) a los de validación.
    // Los de ficha FALTANTE se calculan DESPUÉS de ensureScopAnnexes: si la ha
    // copiado del catálogo, ya no falta y no hay que decir que falta.
    warnings = [
        ...(warnings || []),
        ...scopAnnex.warnings,
        ...await avisosFichasTecnicas(exp, tipologia === 'RES080' ? 'RES080' : 'CIFO'),
    ];

    // Bloqueantes → incidencia GRAVE y NO se genera.
    if (blocking.length > 0) {
        const docObj = simple.documentacion || {};
        const n = appendIncidencias(docObj, blocking, 'GRAVE');
        if (n > 0) await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', simple.id);
        return { ok: false, tipologia, expediente: numexpte, blocking, warnings, message: `No se pudo generar el ${docLabel}: ${blocking.join(' ')}` };
    }

    let pdfBuffer = await pdfService.htmlToPdf(html);
    const annexBuffers = await pdfService.fetchAnnexBuffers(annexes);
    if (annexBuffers.length > 0) pdfBuffer = await pdfService.mergePdfs(pdfBuffer, annexBuffers);

    // Guardar en "6. ANEXOS CAE" con el nombre oficial (mismo slot cert_cifo_* que
    // el CIFO — un expediente es RES060/093 O RES080, nunca ambos).
    const targetFolderId = await driveService.getOrCreateSubfolder(folderId, SUBCARPETA_ANEXOS);
    const fileName = `${numexpte} - ${docLabel}.pdf`;
    // El borrador anterior se archiva en OLD (mismo criterio que /api/pdf/save-to-drive
    // con `replaceExisting`): Drive admite dos ficheros con el mismo nombre en la
    // carpeta, y entonces deja de estar claro cuál es el que se firma.
    try {
        const previos = await driveService.findFilesByName(targetFolderId, fileName);
        for (const prevId of (previos || [])) {
            await driveService.archiveExistingToOld(targetFolderId, prevId, fileName);
        }
    } catch (e) { console.warn('[cifoService] no se pudo archivar el borrador previo:', e.message); }
    const driveResult = await driveService.saveFileToFolder(targetFolderId, fileName, 'application/pdf', pdfBuffer);
    if (!driveResult) return { ok: false, tipologia, expediente: numexpte, message: `No se pudo guardar el ${docLabel} en Drive.` };

    // Enlazar el slot + historial + incidencias LEVE (sin tocar cert_cifo_signed_link).
    const docObj = simple.documentacion || {};
    docObj.cert_cifo_drive_link = driveResult.link;
    const hist = Array.isArray(docObj.historial) ? docObj.historial : (docObj.historial = []);
    hist.push({ tipo: 'CIFO_GENERADO', fecha: new Date().toISOString(), usuario: 'ASISTENTE_IA', detalle: `${docLabel} generado automáticamente y guardado en 6. ANEXOS CAE`, link: driveResult.link });
    const nWarn = appendIncidencias(docObj, warnings, 'LEVE');
    await supabase.from('expedientes').update({ documentacion: docObj, updated_at: new Date().toISOString() }).eq('id', simple.id);

    return {
        ok: true,
        tipologia,
        expediente: numexpte,
        link: driveResult.link,
        anexos: attachments.map(a => ({ label: a.label, driveId: a.file.driveId })),
        catalogo_actualizado: scopAnnex.catalogUpdates,
        warnings,
        incidencias_leves: nWarn,
        message: `${docLabel} (${tipologia}) generado y guardado en "6. ANEXOS CAE". Enlazado en el expediente y listo para revisar/firmar.${scopAnnex.catalogUpdates.length ? ` Catálogo aerotermia actualizado (${scopAnnex.catalogUpdates.length} fila/s).` : ''}${nWarn ? ` Se registraron ${nWarn} incidencia(s) LEVE.` : ''}`,
    };
}

module.exports = { generarCifo, getEstadoCifo, loadExpedientePayload, computeSavingsKwh, computeFmResult, computeRes080Results, cargarCatalogoInercia, ensureCartaInercia };
