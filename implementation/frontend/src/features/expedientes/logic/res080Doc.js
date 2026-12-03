// ============================================================================
// res080Doc.js — FUENTE ÚNICA del Certificado RES080 (Certificado Final de Obra CAE).
// ----------------------------------------------------------------------------
// Módulo JS PURO (sin React, sin DOM directo). Extraído de CertificadoRes080Modal.jsx
// para que el MISMO código produzca el PDF por dos caminos idénticos: el modal del
// frontend y la generación server-side (backend cifoService, por import() dinámico).
// Mismo patrón que cifoDoc.js. No dupliques la maquetación fuera de aquí.
//
// El RES080 tiene campos de texto EDITABLES en el modal (descripciones, director,
// aislamiento, ventanas nuevas…). Se siembran desde documentacion.envolvente +
// defaults de plantilla (RES080_FIELD_DEFAULTS). Las ediciones libres del usuario no
// se persisten, así que el backend reproduce la LÍNEA BASE (lo que el modal muestra
// sin editar): fields = {...defaults, ...initialFields(env)}.
//
// El parseo de huecos/opacos desde XML crudo usa DOMParser en el navegador, que NO
// existe en Node. Por eso `parseHuecosFromXml` se INYECTA: el modal pasa su versión
// DOMParser; el backend, una con xml2js. Si no se pasa y el cee ya trae los arrays
// huecos/opacos, no hace falta.
// ============================================================================
import { BOILER_EFFICIENCIES, redondeaScop, energiaVectorSinFv } from '../../calculator/logic/calculation.js';
import { buildInstalacionAddress, empresaInstaladora, empresasActuacion,
    EMPRESAS_COL_EJECUTA, EMPRESAS_COL_HABILITADA, notaDelegacionRite } from '../utils/docGenerators.js';
import { calcCifo } from './calcCifo.js';
import { hitosActuacion, hitosBoxHtml } from './hitosActuacion.js';
import { EMITTER_OPTIONS, emitterScopContext, scopAcsAnexoViHtml, placaAnexoContenido, PLACA_ANEXO_TITULO, PLACA_ANEXO_LABEL, etaWhAnexoIv } from './cifoDoc.js';
import { emisorLabelDocumento } from './emisores.js';
import { formatMarcas, formatModelos, formatSeries, countUnidades, tipoEquipoNuevoLabel, esTermoElectrico, esAcumuladorAcs, datosAcumuladorDocumento, acsSerieDeclarada } from './aerotermiaUnits.js';

const DOC_WIDTH = '794px';

const FONT_LATIN = 'U+0000-00FF, U+0131, U+0152-0153, U+02BB-02BC, U+02C6, U+02DA, U+02DC, U+0304, U+0308, U+0329, U+2000-206F, U+20AC, U+2122, U+2191, U+2193, U+2212, U+2215, U+FEFF, U+FFFD';
const FONT_LATINEXT = 'U+0100-02BA, U+02BD-02C5, U+02C7-02CC, U+02CE-02D7, U+02DD-02FF, U+0304, U+0308, U+0329, U+1D00-1DBF, U+1E00-1E9F, U+1EF2-1EFF, U+2020, U+20A0-20AB, U+20AD-20C0, U+2113, U+2C60-2C7F, U+A720-A7FF';

function buildFontFaces(appUrl) {
    const fams = [
        ['Instrument Sans', 'InstrumentSans', [400, 500, 600, 700]],
    ];
    let out = '';
    for (const [name, slug, weights] of fams) {
        for (const w of weights) {
            for (const [sub, range] of [['latin', FONT_LATIN], ['latinext', FONT_LATINEXT]]) {
                out += `@font-face{font-family:'${name}';font-style:normal;font-weight:${w};font-display:swap;src:url('${appUrl}/fonts/${slug}-${w}-${sub}.woff2') format('woff2');unicode-range:${range};}`;
            }
        }
    }
    return out;
}

const DESIGN_SHARED = `
    * { box-sizing: border-box; }
    .doc-page { font-family: 'Instrument Sans', Arial, sans-serif; font-size: 12.5px; color: #1A1A1A; background: #fff; text-align: left; }
    .doc-page h1, .doc-page h2, .doc-page h3 { margin: 0; }
    .doc-page table { break-inside: avoid; }
    .doc-page tr { break-inside: avoid; }
    .cmp { table-layout: fixed; }
    .cmp td, .cmp th { border-bottom: 1px solid #ECECE4; }
    .cmp tr:last-child td { border-bottom: none; }
    .just tr:last-child td { border-bottom: none; }
    .doc-foot { margin-top: auto; padding-top: 10px; border-top: 1px solid #ECECE4; display: flex; justify-content: space-between; font-size: 10.5px; color: #9A9A92; font-weight: 500; }
    /* Capturas CE3X de la actuación de ventanas (ver buildCe3xPage) */
    .ce3x-frame { border: 1px solid #E9E9E1; border-radius: 16px; overflow: hidden; background: #fff; }
    .ce3x-img { display: block; width: 100%; max-height: 370px; object-fit: contain; background: #FAFAF6; }
    /* El rótulo va sobre banda oscura/verde: el hueco editable es claro, así que
       su texto necesita color propio o se queda blanco sobre blanco. */
    .ce3x-frame .doc-editable { color: #1A1A1A; }
`;

export function buildRes080DocCss(appUrl) {
    return `
    ${buildFontFaces(appUrl)}
    ${DESIGN_SHARED}
    html, body { margin: 0; }
    .doc-wrap { background: #4a4a46; width: ${DOC_WIDTH}; padding: 20px 0; margin: 0 auto; }
    .doc-page {
        width: ${DOC_WIDTH};
        min-height: 1123px;
        padding: 11mm 14mm 12mm;
        display: flex;
        flex-direction: column;
        page-break-after: always;
        margin: 0 auto 20px auto;
        box-shadow: 0 2px 18px rgba(20,20,19,.16);
        position: relative;
    }
    .doc-page:last-child { margin-bottom: 0; }
    .doc-editable {
        outline: none;
        background: #fffde7;
        cursor: text;
        min-height: 1rem;
        padding: 0 3px;
        border-radius: 3px;
        display: inline-block;
        min-width: 20px;
    }
    .doc-editable:focus { background: #fff9c4; box-shadow: inset 0 0 0 1px #F18A00; }
    /* Hueco vacío de captura CE3X: solo existe en el PREVIEW (el PDF no imprime
       cuadros vacíos). Se clica para armarlo y se pega con Ctrl+V. */
    .ce3x-drop {
        display: flex; flex-direction: column; align-items: center; justify-content: center;
        gap: 6px; height: 210px; padding: 0 24px; text-align: center;
        border: 2px dashed #D8D8CE; border-radius: 16px; background: #FAFAF6;
        color: #9A9A92; font-size: 12.5px; cursor: pointer; outline: none;
    }
    .ce3x-drop:hover { border-color: #C4C4B8; color: #6E6E66; }
    .ce3x-drop.is-active { border-color: #F18A00; background: #FFF8EC; color: #B5730A; }
    .ce3x-drop.is-busy { border-style: solid; border-color: #93C01F; background: #F3F8E6; color: #4d6a12; }
    .ce3x-hint { font-size: 10.5px; letter-spacing: .4px; text-transform: uppercase; font-weight: 700; }
    .ce3x-add {
        cursor: pointer; user-select: none;
        display: inline-flex; align-items: center; gap: 6px;
        padding: 7px 15px; border-radius: 999px;
        border: 1px dashed #C4C4B8; background: #FAFAF6; color: #6E6E66;
        font-size: 11px; font-weight: 700; letter-spacing: .4px; text-transform: uppercase;
    }
    .ce3x-add:hover { border-color: #F18A00; background: #FFF8EC; color: #B5730A; }
    @media print {
        .doc-wrap { background: #fff !important; padding: 0 !important; }
        .doc-page { margin: 0 !important; box-shadow: none !important; }
        .doc-editable { background: transparent !important; box-shadow: none !important; }
    }
`;
}

export function buildRes080PdfCss(appUrl) {
    return `
    ${buildFontFaces(appUrl)}
    ${DESIGN_SHARED}
    @page { size: 210mm 297mm; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .doc-page {
        width: 210mm;
        min-height: 297mm;
        padding: 11mm 14mm 12mm;
        page-break-after: always;
        break-after: page;
        position: relative;
        display: flex;
        flex-direction: column;
    }
    .doc-page:last-child { page-break-after: auto; break-after: auto; }
`;
}

// Defaults de plantilla (los del editableRef del modal). fields = {...defaults, ...initialFields}.
export const RES080_FIELD_DEFAULTS = {
    nombre_actuacion: '',
    descripcion_actuacion: 'Rehabilitación profunda de la envolvente térmica y sustitución de instalaciones térmicas por equipos de alta eficiencia energética.',
    descripcion_termica: 'Sustitución de sistema de calefacción y ACS existente por bomba de calor aerotérmica de alta eficiencia.',
    descripcion_ventanas: 'Se sustituyen las ventanas actuales por unas con mejores prestaciones térmicas y hermeticidad.',
    fecha_inicio: '',
    fecha_fin: '',
    director_nombre: 'Francisco Javier Moya López',
    director_entidad: 'Soluciones Sostenibles para Eficiencia Energética, SL',
    director_titulacion: 'Graduado en ingeniería industrial',
    director_email: 'franciscojavier.moya@brokergy.es',
    director_tlf: '623926179',
    empresa_responsable: '',
    ejecutora_nombre: '',
    ejecutora_cif: '',
    // Marco y vidrio SIN valor por defecto a propósito. Eran CORTIZO A 70 · Uf 1,3
    // · Ug 1,1 · g 0,43 y un expediente al que se le olvidara rellenar la
    // envolvente salía certificando una ventana que nadie había instalado. Vacío
    // se ve; un valor plausible, no. Salen del catálogo (ventanas_marcos /
    // ventanas_cristales) al elegir el modelo en la pestaña Envolvente.
    marco_nuevo_material: '',
    marco_nuevo_marca: '',
    marco_nuevo_modelo: '',
    marco_carpinteria: '',
    marco_nuevo_uf: '',
    cristal_nuevo_u: '',
    cristal_nuevo_marca: '',
    cristal_nuevo_modelo: '',
    cristal_nuevo_composicion: '',
    cristal_nuevo_ug: '',
    cristal_nuevo_g: '',
    permeabilidad_nueva: '3',
    // Rótulos de las capturas CE3X de la actuación de ventanas. Son editables
    // porque el hueco capturado cambia de una obra a otra.
    ce3x_titulo_antes: 'DETALLE HUECOS CE3X ANTES',
    ce3x_titulo_despues: 'DETALLE HUECOS CE3X DESPUÉS',
};

const toDdMmYyyy = (val) => {
    if (!val) return '';
    const s = String(val).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}-${m[2]}-${m[1]}`;
    m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (m) return `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}-${m[3]}`;
    return s;
};
const numStr = (v) => (v === null || v === undefined || v === '') ? '' : String(v).replace('.', ',');

/**
 * Rendimiento de ACS que usa el CEE FINAL cargado: el del generador que da SOLO
 * el ACS (con la misma bomba, CE3X la declara dos veces: calefacción a su SCOP y
 * ACS a su COP). null si no hay CEE final o no hay un generador así.
 * Fuente única del documento y de CertificadoRes080Modal (26RES080_109, 03/12/2026).
 */
export function scopAcsDelCeeFinal(cee = {}) {
    const gens = cee?.cee_final?.generadores;
    if (!Array.isArray(gens)) return null;
    const lower = (x) => (Array.isArray(x?.servicios) ? x.servicios.map(s => String(s).toLowerCase()) : []);
    const g = gens.find(x => lower(x).includes('acs') && !lower(x).includes('calefaccion'));
    let eta = Number(g?.eta);
    if (!Number.isFinite(eta) || eta <= 0) return null;
    if (eta > 20) eta = eta / 100; // por si viene en %
    return eta;
}

// ============================================================================
// deriveRes080Data — de (expediente, results) a fields + variables del PDF.
// `results` es el objeto de calculateRes080 (details, ahorroEnergiaFinalTotal,
// totalEnergia*). `parseHuecosFromXml(xmlStr)` es opcional (DOMParser/xml2js).
// ============================================================================
export function deriveRes080Data({ expediente, results, parseHuecosFromXml }) {
    const exp = expediente || {};
    const op = exp.oportunidades || {};
    const inst = exp.instalacion || {};
    const doc = exp.documentacion || {};
    const cee = exp.cee || {};
    const env = doc.envolvente || {};
    const cli = exp.clientes || exp.cliente || {};
    const loc = exp.ubicacion || {};
    // Empresa instaladora del certificado: el instalador habilitado que firma si
    // el asignado no lo está (ver `empresaInstaladora`).
    const pres = empresaInstaladora(exp);
    // Las DOS empresas cuando no son la misma: la que ejecuta y factura y la
    // habilitada que responde ante Industria. Con `delegado` en false esto es
    // la misma ficha dos veces y el documento imprime un solo bloque.
    const empresas = empresasActuacion(exp);
    const { delegado: delegadoRite, ejecutora } = empresas;
    const tieneAcs = inst.cambio_acs !== false;

    // ── fields (línea base: defaults + initialFields sembrados de env) ──
    const empName = pres.razon_social || pres.nombre || op.datos_calculo?.inputs?.partner_name || '';
    const empCif = pres.cif || pres.nif || op.datos_calculo?.inputs?.partner_cif || '';
    const empAddr = pres.direccion
        ? `${pres.direccion}, ${pres.codigo_postal || pres.cp || ''} ${pres.municipio || ''} (${pres.provincia || ''})`.replace(/,  \(\)/, '').replace(/^, /, '')
        : (op.datos_calculo?.inputs?.partner_address || '');
    const ejeName = ejecutora.razon_social || ejecutora.nombre || '';
    const ejeCif = ejecutora.cif || ejecutora.nif || '';
    const cifoDates = calcCifo(doc);
    const D = RES080_FIELD_DEFAULTS;
    const initialFields = {
        nombre_actuacion: `${exp.numero_expediente}: Rehabilitación profunda de edificios de viviendas generadora de ahorros energéticos`,
        fecha_inicio: toDdMmYyyy(doc.fecha_inicio_res080 || cifoDates.inicio || doc.fecha_inicio_cifo || doc.fecha_visita_cee_inicial),
        fecha_fin: toDdMmYyyy(doc.fecha_fin_res080 || cifoDates.fin || doc.fecha_fin_cifo || doc.fecha_firma_cee_final),
        descripcion_ventanas: env.descripcion_ventanas || D.descripcion_ventanas || 'Se sustituyen las ventanas actuales por unas con mejores prestaciones térmicas y hermeticidad.',
        descripcion_termica: doc.descripcion_termica || (inst.cambio_acs === false
            ? 'Sustitución del sistema de calefacción existente por bomba de calor aerotérmica de alta eficiencia. La instalación de ACS existente se mantiene sin cambios.'
            : D.descripcion_termica),
        descripcion_envolvente: env.descripcion_cerramientos || D.descripcion_envolvente || 'Se ha llevado a cabo la rehabilitación energética...',
        aislamiento_muros_sn: env.aislamiento_muros === true ? 'SÍ' : 'NO',
        aislamiento_muros_tipo: env.aislamiento_muros_tipo || D.aislamiento_muros_tipo || '—',
        aislamiento_muros_mat: env.aislamiento_muros_material || D.aislamiento_muros_mat || '—',
        aislamiento_muros_esp: env.aislamiento_muros_espesor ? `${env.aislamiento_muros_espesor} cm` : (D.aislamiento_muros_esp || '—'),
        aislamiento_muros_cond: env.aislamiento_muros_conductividad ? env.aislamiento_muros_conductividad.toString().replace('.', ',') : (D.aislamiento_muros_cond || '—'),
        aislamiento_cubierta_sn: env.aislamiento_cubierta === true ? 'SÍ' : 'NO',
        aislamiento_cubierta_tipo: env.aislamiento_cubierta_tipo || D.aislamiento_cubierta_tipo || '—',
        aislamiento_cubierta_mat: env.aislamiento_cubierta_material || D.aislamiento_cubierta_mat || '—',
        aislamiento_cubierta_esp: env.aislamiento_cubierta_espesor ? `${env.aislamiento_cubierta_espesor} cm` : (D.aislamiento_cubierta_esp || '—'),
        aislamiento_cubierta_cond: env.aislamiento_cubierta_conductividad ? env.aislamiento_cubierta_conductividad.toString().replace('.', ',') : (D.aislamiento_cubierta_cond || '—'),
        envolvente_observaciones: env.envolvente_observaciones || D.envolvente_observaciones || '- La duración indicativa de la actuación (Di) es de 25 años...',
        marco_nuevo_material: env.marco_nuevo_material || D.marco_nuevo_material,
        marco_nuevo_marca: env.marco_nuevo_marca || D.marco_nuevo_marca,
        marco_nuevo_modelo: env.marco_nuevo_modelo || D.marco_nuevo_modelo,
        // Quien FABRICA Y MONTA la ventana, cuando no es la propia marca del
        // sistema: sin ella el NIF de la factura de las ventanas no casa con
        // ninguna de las empresas que el certificado nombra.
        marco_carpinteria: env.marco_carpinteria || '',
        marco_nuevo_uf: numStr(env.marco_nuevo_transmitancia) || D.marco_nuevo_uf,
        cristal_nuevo_marca: env.cristal_nuevo_marca || D.cristal_nuevo_marca,
        cristal_nuevo_modelo: env.cristal_nuevo_modelo || D.cristal_nuevo_modelo,
        cristal_nuevo_composicion: env.cristal_nuevo_composicion || D.cristal_nuevo_composicion,
        cristal_nuevo_ug: numStr(env.cristal_nuevo_transmitancia) || D.cristal_nuevo_ug,
        cristal_nuevo_g: numStr(env.cristal_nuevo_factor_solar) || D.cristal_nuevo_g,
        permeabilidad_nueva: numStr(env.permeabilidad_nueva) || D.permeabilidad_nueva,
        empresa_responsable: empName.toUpperCase(),
        empresa_cif: empCif.toUpperCase(),
        empresa_domicilio: empAddr.toUpperCase(),
        ejecutora_nombre: ejeName.toUpperCase(),
        ejecutora_cif: ejeCif.toUpperCase(),
    };
    const fields = { ...D, ...initialFields };

    // ── Identificación / cliente ──
    const numExpte = exp.numero_expediente || '—';
    const instAddr = buildInstalacionAddress(exp);
    const locCA = (instAddr.ccaa || '—').toUpperCase();
    const locDir = instAddr.full || '—';
    const locCat = instAddr.refCatastral || '—';
    const utmX = inst.coord_x || loc.coord_x || '—';
    const utmY = inst.coord_y || loc.coord_y || '—';
    const clientFull = `${cli.nombre_razon_social || ''} ${cli.apellidos || ''}`.trim();
    const clientDir = `${cli.direccion || ''}, ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})`;

    // ── Energía / ahorro ──
    const aeTotal = Math.round(results?.ahorroEnergiaFinalTotal || 0);
    const ef_i = Math.round(results?.totalEnergiaInicialAno || 0);
    const ef_f = Math.round(results?.totalEnergiaFinalAno || 0);

    // ── Equipos ──
    const calExBrand = inst.caldera_antigua_cal?.marca || '—';
    const calExMod = inst.caldera_antigua_cal?.modelo || '—';
    const calExSerie = inst.caldera_antigua_cal?.numero_serie || '—';
    const calExTipoEq = inst.caldera_antigua_cal?.tipo_equipo || 'Caldera';
    const calEffEntry = BOILER_EFFICIENCIES.find(b => b.id === (inst.caldera_antigua_cal?.rendimiento_id || 'default')) || BOILER_EFFICIENCIES[0];
    const calExFuel = calEffEntry.id === 'electric' ? 'Electricidad'
        : calEffEntry.id !== 'default' ? calEffEntry.label.split(',')[0].trim()
        : (inst.caldera_antigua_cal?.combustible || '—');
    // Equipo(s) nuevo(s): puede haber varios en CASCADA. Modelo agrupado ("(×3)"),
    // números de serie listados TODOS. Ver logic/aerotermiaUnits.js.
    const calNuBrand = formatMarcas(inst.aerotermia_cal);
    const calNuMod = formatModelos(inst.aerotermia_cal);
    const calNuScop = inst.aerotermia_cal?.scop || '—';
    const calNuSerieOut = formatSeries(inst.aerotermia_cal);
    const calNuUds = countUnidades(inst.aerotermia_cal);

    const acsExBrand = inst.caldera_antigua_acs?.marca || calExBrand;
    const acsExMod = inst.caldera_antigua_acs?.modelo || calExMod;
    const acsExSerie = inst.caldera_antigua_acs?.numero_serie || calExSerie;
    const acsExTipoEq = inst.caldera_antigua_acs?.tipo_equipo || calExTipoEq;
    const acsEffEntry = BOILER_EFFICIENCIES.find(b => b.id === (inst.caldera_antigua_acs?.rendimiento_id || inst.caldera_antigua_cal?.rendimiento_id || 'default')) || calEffEntry;
    const acsExFuel = acsEffEntry.id === 'electric' ? 'Electricidad'
        : acsEffEntry.id !== 'default' ? acsEffEntry.label.split(',')[0].trim()
        : (inst.caldera_antigua_acs?.combustible || calExFuel);
    const acsSeActua = inst.cambio_acs !== false;
    const sameAero = !!inst.misma_aerotermia_acs;
    // Acumulador: marca, modelo y nº de serie son los del DEPÓSITO, escritos a mano
    // (no está en el catálogo de aerotermia). Si no se han declarado no se imprimen
    // los del equipo de calefacción. Ver logic/aerotermiaUnits.js. Si es un
    // interacumulador EXISTENTE, lo que falta va «NO LEGIBLE» (30/11/2026).
    const acumAcs = !sameAero && esAcumuladorAcs(inst.aerotermia_acs) ? datosAcumuladorDocumento(inst.aerotermia_acs) : null;
    const acsNuBrand = acumAcs ? (acumAcs.marca || '—') : sameAero ? calNuBrand : formatMarcas(inst.aerotermia_acs);
    const acsNuMod = acumAcs ? (acumAcs.modelo || '—') : sameAero ? calNuMod : formatModelos(inst.aerotermia_acs);
    // Con la MISMA bomba para calefacción y ACS, el SCOP de ACS NO es el de
    // calefacción: en un RES080 el ahorro sale del CEE final y el certificado
    // tiene que declarar el rendimiento de ACS que ese CEE usa (el generador
    // que da el ACS). 26RES080_109 (03/12/2026): imprimía 6,14 (calefacción a
    // 35 °C) con el CEE final a 3,18 en ACS. Sin CEE final cargado, lo de antes.
    const scopAcsCeeFinal = scopAcsDelCeeFinal(cee);
    const scopAcsMisma = sameAero && scopAcsCeeFinal ? scopAcsCeeFinal : null;
    const acsNuScop = sameAero
        ? (scopAcsMisma ? scopAcsMisma.toFixed(2).replace('.', ',') : calNuScop)
        : (inst.aerotermia_acs?.scop || '—');
    // «Misma unidad» solo vale cuando de verdad hay UN aparato. En un conjunto
    // BIBLOC el de dentro tiene su propia placa y su propia serie: si el nodo de
    // ACS la declara, se imprime, aunque el flag diga que es el mismo equipo.
    // Ver `acsSerieDeclarada` en aerotermiaUnits.js.
    const acsNuSerie = acumAcs
        ? (acumAcs.serie || 'No aplica')
        : (sameAero && !acsSerieDeclarada(inst))
            ? (calNuUds > 1 ? 'Mismas unidades' : 'Misma unidad')
            : formatSeries(inst.aerotermia_acs);
    const acsNuUds = acumAcs ? 1 : sameAero ? calNuUds : countUnidades(inst.aerotermia_acs);
    // El equipo nuevo de ACS no siempre es una BdC: puede ser un acumulador o un
    // TERMO ELÉCTRICO (efecto Joule, rendimiento 1). Ver logic/aerotermiaUnits.js.
    const acsAero = sameAero ? inst.aerotermia_cal : inst.aerotermia_acs;
    const acsEsTermo = acsSeActua && esTermoElectrico(acsAero);
    const acsNuTipoEq = tipoEquipoNuevoLabel(acsAero);
    // ACS fuera del alcance de la actuación pero con equipo nuevo declarado.
    const acsTermoFuera = !acsSeActua && esTermoElectrico(inst.aerotermia_acs) ? inst.aerotermia_acs : null;
    const acsNuScopStr = acsEsTermo ? '1,00' : acsNuScop;

    // ── SCOP ──
    const zoneStr = (op.datos_calculo?.zona || 'D3').toUpperCase();
    const zoneLabel = ['A3', 'A4', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3'].includes(zoneStr)
        ? 'Cálido' : (zoneStr === 'E1' ? 'Medio' : 'Cálido');
    const scopCalRaw = redondeaScop(inst.aerotermia_cal?.scop) || 0;
    const scopCalStr = scopCalRaw ? scopCalRaw.toFixed(2).replace('.', ',') : '—';
    const scopAcsRaw = tieneAcs ? (redondeaScop(sameAero ? (scopAcsMisma || inst.aerotermia_cal?.scop) : inst.aerotermia_acs?.scop || 0) || 0) : 0;
    const scopAcsStr = tieneAcs ? (scopAcsRaw ? scopAcsRaw.toFixed(2).replace('.', ',') : '—') : 'no aplica';
    // Con equipos de tipos distintos (un conductos y un split) se enumeran: el
    // certificado no puede decir uno solo mientras el CE3X declara dos generadores.
    const emiLabel = emisorLabelDocumento(exp);
    const metodoCal = inst.aerotermia_cal?.metodo_scop || 'ficha';
    const metodoAcs = inst.aerotermia_acs?.metodo_scop || 'ficha';

    // ── Huecos / opacos (arrays del cee; si no, parser inyectado) ──
    const parseX = (xml) => (typeof parseHuecosFromXml === 'function' ? (parseHuecosFromXml(xml) || []) : []);
    const huecosInit = cee.cee_inicial?.huecos || [];
    const huecosFin = cee.cee_final?.huecos || [];
    const opacosInit = cee.cee_inicial?.opacos || parseX(cee.xml_inicial).filter(e => e.tipo !== 'Hueco');
    const opacosFin = cee.cee_final?.opacos || parseX(cee.xml_final).filter(e => e.tipo !== 'Hueco');
    const hInitArr = huecosInit.length > 0 ? huecosInit : parseX(cee.xml_inicial).filter(e => e.tipo === 'Hueco');
    const hFinArr = huecosFin.length > 0 ? huecosFin : parseX(cee.xml_final).filter(e => e.tipo === 'Hueco');

    // El nombre para EMPAREJAR un elemento del inicial con el del final. En el
    // final de un RES080 lo que se reforma lleva «- CAMBIA» (regla 66: «V1 - CAMBIA»,
    // que CE3X escribe en el XML como «V1 - CAMBIA-»), y el inicial del técnico no:
    // sin quitar el sufijo, «v1-» no casaba con «v1 - cambia-» y la tabla de huecos
    // del certificado salía VACÍA justo en la obra que cambia ventanas (26RES080_83).
    //: Y el guion que CE3X 3.x pega al final del nombre en el XML («V1-»). Se casa
    //: por IGUALDAD, como `radiografiaCee.compararEnvolventes`; el «empieza por» solo
    //: si no hay ninguno igual: con él primero «V1» casaba con «V10», «PE» con
    //: «PE PATIO» y «PE PATIO 2» con «PE PATIO», y la tabla de huecos sacaba como
    //: cambiados los que no cambian (26RES080_41, 21/10/2026).
    const claveNombre = (n) => String(n || '').trim().toLowerCase()
        .replace(/\s*-\s*cambia\b/g, '').replace(/-+$/, '').trim();
    const matchByName = (arr, ref) => {
        const b = claveNombre(ref.nombre);
        return arr.find(x => claveNombre(x.nombre) === b)
            || arr.find(x => { const a = claveNombre(x.nombre); return b.startsWith(a) || a.startsWith(b); });
    };
    const cambiados = (ini, fin) => fin.map(f => ({ initial: matchByName(ini, f), final: f }))
        .filter(p => p.initial && Math.abs(p.initial.transmitancia - p.final.transmitancia) > 0.01);
    const changedHuecos = cambiados(hInitArr, hFinArr);
    const changedOpacos = cambiados(opacosInit, opacosFin);
    const seSustituyen = changedHuecos.length > 0 || env.sustituye_ventanas === true;

    // Las fechas de la actuación y de los dos CEE, para el bloque «Hitos de la
    // actuación». Fuente única con el CIFO (hitosActuacion.js).
    const hitos = hitosActuacion(exp);

    return {
        hitos,
        fields, env, inst, cli, results,
        numExpte, locCA, locDir, locCat, utmX, utmY, clientFull, clientDir,
        aeTotal, ef_i, ef_f,
        calExBrand, calExMod, calExSerie, calExTipoEq, calExFuel, calNuBrand, calNuMod, calNuScop, calNuSerieOut, calNuUds,
        acsSeActua, acsExBrand, acsExMod, acsExSerie, acsExTipoEq, acsExFuel, acsNuBrand, acsNuMod, acsNuScop, acsNuSerie, acsNuUds,
        acsEsTermo, acsNuTipoEq, acsTermoFuera, acsNuScopStr,
        sameAero, tieneAcs, delegadoRite, empresas,
        zoneStr, zoneLabel, scopCalRaw, scopCalStr, scopAcsRaw, scopAcsStr, emiLabel, metodoCal, metodoAcs,
        changedHuecos, changedOpacos, seSustituyen,
        fichasVentana: fichasVentanaDe(doc),
    };
}

/**
 * Qué fichas de la ventana van de verdad en anexos (`ft_marco_*` / `ft_cristal_*`,
 * los huecos de fichasTecnicas.js). El certificado decía siempre «Se adjunta ficha
 * técnica completa del marco y del cristal» aunque no fuera ninguna (26RES080_41,
 * 21/10/2026): solo se afirma lo que se adjunta.
 */
export function fichasVentanaDe(doc = {}) {
    return {
        marco: !!(doc.ft_marco_link || doc.ft_marco_id),
        cristal: !!(doc.ft_cristal_link || doc.ft_cristal_id),
    };
}

export function textoObsVentanas(fichas = {}) {
    const di = 'La duración indicativa de la actuación (Di) es de 25 años según Recomendación (UE) 2019/1658.';
    if (fichas.marco && fichas.cristal) return `${di} Se adjunta ficha técnica completa del marco y del cristal en anexos.`;
    if (fichas.marco) return `${di} Se adjunta ficha técnica completa del marco en anexos.`;
    if (fichas.cristal) return `${di} Se adjunta ficha técnica completa del cristal en anexos.`;
    return di;
}

const formatNum = (val) => {
    if (!val && val !== 0) return '0';
    return Math.round(val).toString().replace(/\B(?=(\d{3})+(?!\d))/g, '.');
};

// ============================================================================
// buildEmpresasBox — apartado "Empresa instaladora" del certificado.
//
// FUENTE ÚNICA de este bloque: lo usan este builder (el PDF que se archiva y el
// que genera el backend) y CertificadoRes080Modal, que mantiene su propia copia
// del resto del documento — mismo patrón que buildCe3xPages.
//
// Con UNA sola empresa imprime el bloque de siempre (tres filas). Cuando quien
// ejecuta y factura no está habilitado en Industria y firma otra por él, imprime
// las DOS en columnas: si solo constara la habilitada, su NIF no casaría con el
// de las facturas del expediente y el verificador no podría cerrar la
// trazabilidad. Los campos siguen siendo editables en el visor.
// ============================================================================
export function buildEmpresasBox({ delegado, empresas, eb, kv, rowsBox, cmpBox, cmpHead }) {
    const nota = notaDelegacionRite(empresas || {});
    // El párrafo carga con el NIF, el nº del registro de empresas instaladoras y
    // quién responde de qué, así que la tabla se queda con lo que identifica a
    // cada empresa. El domicilio y el nº RITE en columnas estrechas eran dos
    // bloques de texto envuelto que repetían lo que el párrafo ya dice mejor.
    const notaBox = nota
        ? `<div style="margin-top:8px;border:1px solid #E9E9E1;border-radius:14px;padding:11px 16px;font-size:11px;color:#6E6E66;line-height:1.5;">${nota}</div>`
        : '';
    if (!delegado) {
        return `
        ${rowsBox(`
            ${kv('Nombre o razón social', eb('empresa_responsable'))}
            ${kv('CIF / NIF', eb('empresa_cif'))}
            ${kv('Domicilio', eb('empresa_domicilio'), true)}
        `)}
        ${notaBox}`;
    }
    // Fila propia y no `cmpRow`: ahí la columna del medio es la situación
    // ANTERIOR y va en gris tenue. Aquí las dos empresas son actuales y la que
    // factura no puede leerse como algo superado.
    const row = (label, a, b) => `<tr>
        <td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">${label}</td>
        <td style="padding:6px 16px;font-weight:600;">${a}</td>
        <td style="padding:6px 16px;background:#F3F8E6;font-weight:700;">${b}</td></tr>`;
    return `
        ${cmpBox(cmpHead('Empresa', EMPRESAS_COL_EJECUTA, EMPRESAS_COL_HABILITADA), `
            ${row('Nombre o razón social', eb('ejecutora_nombre'), eb('empresa_responsable'))}
            ${row('CIF / NIF', eb('ejecutora_cif'), eb('empresa_cif'))}
        `)}
        ${notaBox}`;
}

// ============================================================================
// buildCe3xPages — páginas de CAPTURAS DEL CE3X de la actuación de ventanas.
//
// FUENTE ÚNICA de estas páginas: las usan tanto este builder (PDF / backend)
// como el modal CertificadoRes080Modal, que mantiene su propia copia del resto
// del documento. `ce3x` es { antes: [{ src, driveId, busy }], despues: [ … ] }
// con `src` ya resuelto a algo que el navegador pueda pintar (data URI): las
// imágenes viven en Drive y el puntero, en documentacion.ce3x_capturas.
//
// Cada fase admite VARIAS capturas (una vivienda cambia más de un tipo de
// hueco). Se maquetan a DOS bloques por página: con el rótulo y una imagen de
// hasta 400px, es lo que cabe en A4 sin desbordar.
//
// Devuelve [] cuando no hay nada que enseñar (PDF sin ninguna captura), para
// que el certificado no lleve recuadros vacíos: al verificador le parecerían
// documentación pendiente. El hueco para pegar y el botón "+" son del VISOR:
// nunca se imprimen.
// ============================================================================
const CE3X_FASES = [
    { slot: 'antes', field: 'ce3x_titulo_antes', head: '#1A1A1A', color: '#fff' },
    { slot: 'despues', field: 'ce3x_titulo_despues', head: '#93C01F', color: '#1A1A1A' },
];

export function buildCe3xPages({ ce3x = {}, ed, eb, isForPdf, pageHeader, sectionTitle, footer, addSlot = null }) {
    const lista = (slot) => {
        const val = ce3x[slot];
        if (Array.isArray(val)) return val;
        return val && typeof val === 'object' ? [val] : [];
    };

    const marco = (f, cuerpo, pie = '') => `
        <div style="margin-top:14px;">
            <div class="ce3x-frame">
                <div style="padding:8px 16px;background:${f.head};color:${f.color};font-weight:800;font-size:11px;letter-spacing:1px;">${eb(f.field)}</div>
                ${cuerpo}
                ${pie}
            </div>
        </div>`;

    // Un bloque por captura + (solo en el visor) el hueco de pegado abierto con
    // el "+" y el botón para abrirlo. `grande` = ocupa imagen (dos por página);
    // el botón "+" es una línea y viaja pegado a su fase sin gastar hueco.
    const bloques = [];
    const push = (html, grande = true) => bloques.push({ html, grande });
    for (const f of CE3X_FASES) {
        const caps = lista(f.slot);
        for (const cap of caps) {
            push(marco(
                f,
                cap.src
                    ? `<img class="ce3x-img" src="${cap.src}" alt="${ed(f.field)}">`
                    : `<div style="padding:12px;"><div class="ce3x-drop is-busy"><span class="ce3x-hint">Guardando la captura…</span></div></div>`,
                isForPdf ? '' : `
                    <div style="display:flex;justify-content:flex-end;padding:6px 10px;background:#FAFAF6;border-top:1px solid #ECECE4;">
                        <span data-ce3x-clear="${f.slot}" data-ce3x-drive="${cap.driveId || ''}" style="cursor:pointer;font-size:10.5px;font-weight:700;letter-spacing:.4px;text-transform:uppercase;color:#c0392b;">✕ Quitar captura</span>
                    </div>`
            ));
        }
        if (isForPdf) continue;

        // Sin ninguna captura, el hueco sale abierto (es donde se pega la
        // primera); con capturas, solo al pulsar "+".
        const abierto = caps.length === 0 || addSlot === f.slot;
        if (abierto) {
            const activo = addSlot === f.slot;
            push(marco(f, `
                <div style="padding:12px;">
                    <div class="ce3x-drop${activo ? ' is-active' : ''}" data-ce3x="${f.slot}" tabindex="0">
                        <span class="ce3x-hint">${activo ? 'Listo · pulsa Ctrl+V' : 'Clic aquí y Ctrl+V'}</span>
                        <span>Pega aquí la captura del CE3X, o arrastra el archivo de imagen</span>
                    </div>
                </div>`));
        } else {
            push(`
                <div style="margin-top:10px;display:flex;justify-content:flex-end;">
                    <span data-ce3x-add="${f.slot}" class="ce3x-add">+ Añadir captura del ${f.slot === 'antes' ? 'antes' : 'después'}</span>
                </div>`, false);
        }
    }

    if (!bloques.some(b => b.grande)) return [];

    // Reparto: dos bloques grandes por página; el "+" acompaña a su fase sin
    // gastar hueco (si no, una página podría quedarse con un botón suelto).
    const paginas = [];
    let actual = [];
    let grandes = 0;
    const cerrar = () => {
        if (actual.length === 0) return;
        const primera = paginas.length === 0;
        paginas.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle(`Detalle de los huecos en CE3X${primera ? '' : ' (cont.)'}`, '20px')}
                ${primera ? `<p style="margin:0 0 2px 20px;font-size:12.5px;color:#4a4a44;">Capturas de la definición de los huecos en el programa de certificación CE3X, antes y después de la rehabilitación.</p>` : ''}
                ${actual.join('')}
                ${footer}
            </div>`);
        actual = [];
        grandes = 0;
    };
    for (const b of bloques) {
        if (b.grande && grandes === 2) cerrar();
        actual.push(b.html);
        if (b.grande) grandes++;
    }
    cerrar();
    return paginas;
}

// ============================================================================
// buildJustificacionAhorroPages — páginas donde se JUSTIFICA el ahorro de energía final.
//
// FUENTE ÚNICA de estas páginas: las usan tanto este builder (el PDF que se archiva)
// como el modal CertificadoRes080Modal (la vista previa), que mantiene su propia copia
// del resto del documento. Mismo patrón que buildCe3xPages. Si se tocan los textos aquí,
// cambian en los dos sitios a la vez — que es lo que interesa: el verificador compara
// lo que vio en pantalla con lo que le llega firmado.
//
// Salen una o dos páginas según el método y la fuente de los datos:
//   · Tabla de justificación (siempre). Por USO en el método detallado, por VECTOR
//     energético en el simplificado.
//   · Desglose de la energía final declarada (solo cuando sale del .xml): la tabla
//     vector × uso con los kWh que declara el certificado. Es lo que permite al
//     verificador reproducir el total sumando.
// ============================================================================
export function buildJustificacionAhorroPages({ results, pageHeader, sectionTitle, footer, obsBox }) {
    if (!results || !results.details) return [];
    const pages = [];
    const d = results.details;
    const fN = (v, dec = 2) => v !== null && v !== undefined
        ? Number(v).toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec })
        : '—';
    const fI = (v) => v !== null && v !== undefined ? Math.round(Number(v)).toLocaleString('es-ES') : '—';
    const aeTot = results.ahorroEnergiaFinalTotal || 0;
    const aeMwh = (aeTot / 1000).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const jCell = (v, final = false) => `<td style="padding:8px 12px;text-align:center;border-bottom:1px solid #ECECE4;${final ? 'background:#F3F8E6;font-weight:700;' : 'color:#7a7a72;'}">${v}</td>`;
    const jLabel = (t) => `<td style="padding:6px 16px;color:#4a4a44;border-bottom:1px solid #ECECE4;">${t}</td>`;
    const renderCategory = (label, dd) => `
        <tr><td colspan="3" style="padding:7px 16px;background:#EFEFE8;font-weight:700;font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#6E6E66;">${label}</td></tr>
        <tr>${jLabel('Tipo de combustible')}${jCell(dd.fuelIni || '—')}${jCell(dd.fuelFin || '—', true)}</tr>
        <tr>${jLabel('Factor de paso')}${jCell(fN(dd.factorIni, 3))}${jCell(fN(dd.factorFin, 3), true)}</tr>
        <tr>${jLabel('Emisiones CO₂ (kgCO₂/m²·año)')}${jCell(fN(dd.emissionsIni))}${jCell(fN(dd.emissionsFin), true)}</tr>
        <tr>${jLabel('Consumo energía final (kWh/m²·año)')}${jCell(fN(dd.energyIni))}${jCell(fN(dd.energyFin), true)}</tr>`;

    const esSimplificado = results.metodoAhorro === 'simplificado';
    // ¿Los kWh se LEEN del certificado (<EnergiaFinalVectores>) o se reconstruyen
    // dividiendo las emisiones de CO₂ entre su factor de paso? Cambia la explicación:
    // no se le puede decir al verificador que un número está medido si está derivado.
    const declarada = results.fuenteDatos === 'energia_final_declarada';
    const combOtros = d.otros?.fuelIni && d.otros.fuelIni !== '—' ? d.otros.fuelIni : 'el combustible declarado';
    // La fase que no consume nada de ese vector dice "No aplica" en vez de arrastrar el
    // combustible de la otra columna (ver fuelIniAplica/fuelFinAplica en calculation.js).
    // Lo normal es que sea la FINAL —tras la obra ya no se quema nada—, pero se aplica a
    // las dos para no afirmar un combustible que ese certificado no declara.
    const otrosDoc = d.otros
        ? {
            ...d.otros,
            ...(d.otros.fuelIniAplica === false ? { fuelIni: 'No aplica' } : {}),
            ...(d.otros.fuelFinAplica === false ? { fuelFin: 'No aplica' } : {}),
        }
        : d.otros;

    // Con PLACAS, la fotovoltaica autoconsumida NO cuenta (calculation.js: el vector
    // eléctrico va en BRUTO). El certificado lo tiene que decir con su base normativa, o
    // el verificador ve un total que no es el `Tot` neto del .xml y no sabe por qué.
    const fvExcluida = results.autoconsumoExcluido || null;
    const NORMA_FV = 'Recomendación (UE) 2024/1590 de la Comisión, apartado 7.8, sobre el anexo V, punto 2, letras k) y l), de la Directiva (UE) 2023/1791';
    const fraseFvCorta = `
        <b>La electricidad fotovoltaica generada y autoconsumida en el edificio no se descuenta</b>:
        cambia el origen de la electricidad, pero no reduce la energía que consumen los equipos, y no
        puede considerarse ahorro de uso final de la energía (${NORMA_FV}). Por eso el consumo y las
        emisiones del vector eléctrico son los brutos —la suma de sus servicios— y no el total neto de
        autoconsumo del certificado (detalle en la hoja siguiente).`;

    const notaDeclarada = `
        <b>El ahorro se obtiene de la energía final que declara el propio certificado.</b>
        El certificado de eficiencia energética publica el consumo de energía final del edificio
        (kWh/m²·año) desglosado por <i>vector energético</i> y, dentro de cada vector, por servicio.
        Esa es exactamente la magnitud que exige la ficha, de modo que no se estima ni se deriva
        nada: el consumo total es la suma de los vectores declarados, y el ahorro es la diferencia
        entre el certificado anterior y el posterior a la actuación, multiplicada por la superficie.
        <br><br>
        Se recurre a este desglose porque el reparto por servicio no basta: hay servicios atendidos
        por más de un generador —con combustibles distintos— y el certificado no dice qué parte del
        consumo corresponde a cada uno. Por vector energético sí queda determinado.
        <br><br>
        ${fvExcluida ? fraseFvCorta : `
        Las emisiones de CO₂ que figuran en la tabla se han obtenido multiplicando cada consumo por
        su factor de paso, y <b>reproducen las que declara el propio certificado</b> en su apartado
        de calificación en emisiones. Esa coincidencia es la comprobación de que la lectura es
        correcta.`}`;

    const notaEmisiones = `
        <b>Método simplificado de cálculo.</b> El certificado de eficiencia energética no
        desglosa, para cada servicio, qué parte del consumo corresponde a la electricidad y
        cuál a ${combOtros}: hay servicios atendidos por más de un generador y el certificado
        no reparte su consumo entre ellos. Por eso el ahorro se obtiene de la calificación
        <i>global</i> en emisiones que declara el propio certificado (apartado «Calificación
        energética del edificio en emisiones»), que sí viene separada en sus dos vectores
        energéticos: <i>emisiones de CO₂ por consumo eléctrico</i> y <i>emisiones de CO₂ por
        otros combustibles</i>. Cada una se divide por su factor de paso para obtener el
        consumo de energía final, y el ahorro es la diferencia entre la situación inicial y
        la final. El método es aplicable porque el edificio emplea un único combustible no
        eléctrico (${combOtros}).${fvExcluida ? `
        <br><br>
        <b>La electricidad fotovoltaica autoconsumida no se descuenta</b>: el certificado la resta de
        las emisiones del consumo eléctrico, y aquí se le vuelven a sumar, porque no es ahorro de uso
        final de la energía (${NORMA_FV}).` : ''}`;

    const notaMetodo = !esSimplificado ? '' : obsBox(declarada ? notaDeclarada : notaEmisiones, '0px');

    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${sectionTitle('Justificación del cálculo de ahorro inicial y final', '20px')}
            ${notaMetodo ? `<div style="margin-bottom:14px;">${notaMetodo}</div>` : ''}
            <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;">
                <table class="just" style="width:100%;border-collapse:collapse;font-size:12px;">
                    <thead><tr>
                        <th style="text-align:left;padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;width:52%;">Parámetro energético</th>
                        <th style="text-align:center;padding:8px 12px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:11px;text-transform:uppercase;">Inicial</th>
                        <th style="text-align:center;padding:8px 12px;background:#93C01F;color:#1A1A1A;font-weight:800;font-size:11px;text-transform:uppercase;">Final</th>
                    </tr></thead>
                    <tbody>
                        ${d.electrico ? renderCategory('Consumo eléctrico', d.electrico) : ''}
                        ${d.otros ? renderCategory('Otros combustibles', otrosDoc) : ''}
                        ${d.acs ? renderCategory('Agua caliente sanitaria (ACS)', d.acs) : ''}
                        ${d.cal ? renderCategory('Calefacción', d.cal) : ''}
                        ${d.ref ? renderCategory('Refrigeración', d.ref) : ''}
                        <tr><td style="padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;">Consumo total de energía final (kWh/m²·año)</td><td style="padding:8px 12px;text-align:center;background:#1A1A1A;color:#C9C9C4;font-weight:700;">${fN(results.totalEnergiaInicialM2)}</td><td style="padding:8px 12px;text-align:center;background:#0f0f0e;color:#93C01F;font-weight:800;">${fN(results.totalEnergiaFinalM2)}</td></tr>
                        <tr><td style="padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;border-top:1px solid #333;">Consumo total de energía final (kWh/año)</td><td style="padding:8px 12px;text-align:center;background:#1A1A1A;color:#C9C9C4;font-weight:700;border-top:1px solid #333;">${fI(results.totalEnergiaInicialAno)}</td><td style="padding:8px 12px;text-align:center;background:#0f0f0e;color:#93C01F;font-weight:800;border-top:1px solid #333;">${fI(results.totalEnergiaFinalAno)}</td></tr>
                    </tbody>
                </table>
            </div>

            <div style="margin-top:16px;border-radius:20px;background:linear-gradient(120deg,#F18A00,#A9C63A);padding:3px;">
                <div style="border-radius:17px;background:#fff;padding:18px 24px;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:12px;">
                    <div style="font-weight:800;font-size:15px;letter-spacing:.3px;text-transform:uppercase;color:#1A1A1A;">Ahorro de energía final</div>
                    <div style="font-weight:900;font-size:40px;line-height:1;color:#1A1A1A;">${aeMwh} <span style="font-size:16px;color:#B5730A;">MWh/año</span></div>
                </div>
            </div>
            <p style="margin:12px 2px 0;font-size:11px;color:#6E6E66;">${declarada
                ? 'Los consumos de energía final son los que declaran los certificados de eficiencia energética del edificio anterior y posterior a la actuación.'
                : esSimplificado
                ? 'Los valores de emisiones son los que declaran los certificados de eficiencia energética del edificio anterior y posterior a la actuación.'
                : 'Este desglose corresponde a la comparativa técnica entre los certificados energéticos (XML) aportados para la situación inicial y la propuesta de reforma.'}</p>
            ${footer}
        </div>
    `);

    // ── PÁGINA 2: el desglose completo vector × uso, tal cual lo declara el CEE ──
    // Solo cuando los datos SON del certificado. Es la página que permite al verificador
    // rehacer el total sumando, y la que enseña el reparto que el resumen por servicio
    // escondía (p. ej. una calefacción cubierta a la vez por electricidad y por gasóleo).
    if (declarada && results.vectores) {
        const USOS = [
            { key: 'calefaccion', label: 'Calefacción' },
            { key: 'acs', label: 'ACS' },
            { key: 'refrigeracion', label: 'Refrigeración' },
            { key: 'iluminacion', label: 'Iluminación' },
        ];
        const cero = (v) => !(Number(v) > 0);
        // Solo se imprimen las columnas de uso con consumo en alguno de los dos lados:
        // una columna entera de ceros no aporta y engorda la tabla.
        const todos = [...(results.vectores.inicial || []), ...(results.vectores.final || [])];
        const usos = USOS.filter((u) => todos.some((v) => !cero(v[u.key])));

        // Con PLACAS, el total del vector eléctrico que declara CE3X va NETO de lo que se
        // genera y se consume en el edificio, y los usos van en BRUTO. La fotovoltaica no
        // es ahorro de energía final (regla 134), así que el vector cuenta en BRUTO
        // (energiaVectorSinFv, la misma función del cálculo) y lo autoconsumido va debajo
        // como fila INFORMATIVA, con el total neto del certificado para poder casarlo con
        // el .xml (26RES080_66 final: 30,99 + 4,18 + 3,93 = 39,10 frente a 15,96 neto).
        const autoconsumoDe = (v) => Math.max(0, energiaVectorSinFv(v) - (Number(v.global) || 0));
        const hayAutoconsumo = todos.some((v) => autoconsumoDe(v) > 0);
        const th = (t, w = '') => `<th style="text-align:center;padding:7px 8px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:10px;letter-spacing:.5px;text-transform:uppercase;${w}">${t}</th>`;
        const tablaVectores = (lista, titulo, acento) => {
            const filas = (lista || []).map((v) => {
                const auto = autoconsumoDe(v);
                return `
                <tr>
                    <td style="padding:6px 12px;border-bottom:1px solid #ECECE4;font-weight:600;color:#1A1A1A;">${v.nombre}</td>
                    ${usos.map((u) => `<td style="padding:6px 8px;text-align:center;border-bottom:1px solid #ECECE4;color:${cero(v[u.key]) ? '#B9B9B4' : '#4a4a44'};">${cero(v[u.key]) ? '—' : fN(v[u.key])}</td>`).join('')}
                    <td style="padding:6px 8px;text-align:center;border-bottom:1px solid #ECECE4;font-weight:700;background:#FAFAF6;">${fN(energiaVectorSinFv(v))}</td>
                </tr>${auto > 0 ? `
                <tr>
                    <td colspan="${usos.length + 1}" style="padding:6px 12px 6px 24px;border-bottom:1px solid #ECECE4;color:#6E6E66;font-style:italic;">Fotovoltaica autoconsumida: ${fN(auto)} · el certificado la descuenta (total neto ${fN(v.global)}); aquí <b>no se descuenta</b></td>
                    <td style="padding:6px 8px;text-align:center;border-bottom:1px solid #ECECE4;color:#9A9A92;font-size:10px;background:#FAFAF6;">no computa</td>
                </tr>` : ''}`;
            }).join('');
            const total = (lista || []).reduce((a, v) => a + energiaVectorSinFv(v), 0);
            return `
                <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;margin-top:12px;">
                    <table style="width:100%;border-collapse:collapse;font-size:11.5px;">
                        <thead>
                            <tr><td colspan="${usos.length + 2}" style="padding:8px 14px;background:${acento};color:${acento === '#93C01F' ? '#1A1A1A' : '#fff'};font-weight:800;font-size:10.5px;letter-spacing:1px;text-transform:uppercase;">${titulo}</td></tr>
                            <tr>
                                <th style="text-align:left;padding:7px 12px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:10px;letter-spacing:.5px;text-transform:uppercase;width:30%;">Vector energético</th>
                                ${usos.map((u) => th(u.label)).join('')}
                                ${th('Total', 'background:#1A1A1A;color:#fff;')}
                            </tr>
                        </thead>
                        <tbody>
                            ${filas || `<tr><td colspan="${usos.length + 2}" style="padding:10px 12px;color:#9A9A92;">Sin consumos declarados.</td></tr>`}
                            <tr>
                                <td colspan="${usos.length + 1}" style="padding:8px 12px;background:#1A1A1A;color:#fff;font-weight:700;font-size:11px;">Consumo total de energía final (kWh/m²·año)</td>
                                <td style="padding:8px 8px;text-align:center;background:#0f0f0e;color:#93C01F;font-weight:800;">${fN(total)}</td>
                            </tr>
                        </tbody>
                    </table>
                </div>`;
        };

        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Energía final declarada por el certificado, por vector energético', '20px')}
                <p style="margin:0 0 2px 2px;font-size:11.5px;color:#4a4a44;line-height:1.55;">
                    Consumo de energía final en kWh/m²·año que declara cada certificado de eficiencia
                    energética, desglosado por vector energético y por servicio. Un vector sin consumo
                    no aparece: la relación de vectores con valores es, por tanto, la de las fuentes de
                    energía realmente empleadas en el edificio en cada situación. El total de cada
                    situación es la suma de sus vectores, y es el que se traslada al cuadro de
                    justificación del ahorro.
                </p>
                ${tablaVectores(results.vectores.inicial, 'Situación inicial · antes de la actuación', '#33332F')}
                ${tablaVectores(results.vectores.final, 'Situación final · después de la actuación', '#93C01F')}
                ${hayAutoconsumo ? obsBox(`
                    <b>Electricidad fotovoltaica autoconsumida: no computa como ahorro.</b> Con
                    generación fotovoltaica, el certificado da cada servicio en bruto y descuenta la
                    electricidad generada y consumida en el propio edificio solo del total del vector
                    eléctrico. Ese descuento no se aplica: el consumo de energía final del edificio es
                    la suma de lo que consumen sus servicios, en las dos situaciones. La energía solar
                    fotovoltaica generada in situ sustituye electricidad de la red, pero no reduce el
                    consumo de energía final, y la Comisión Europea establece que no puede considerarse
                    ahorro de uso final de la energía (Recomendación (UE) 2024/1590, apartado 7.8, que
                    interpreta el anexo V, punto 2, letras k) y l), de la Directiva (UE) 2023/1791,
                    relativa a la eficiencia energética). Se aplica igual en el certificado inicial y
                    en el final, de modo que el ahorro recoge solo lo que deja de consumir el edificio.`) : obsBox(`
                    La sustitución de los generadores de combustión por equipos eléctricos de alta
                    eficiencia se aprecia en el propio desglose: los vectores de combustible presentes
                    en la situación inicial desaparecen o se reducen en la final, y el consumo eléctrico
                    no crece en la misma proporción porque la bomba de calor aporta varias unidades de
                    energía térmica por cada unidad de electricidad consumida. La diferencia entre los
                    dos totales, multiplicada por la superficie, es el ahorro de energía final
                    certificado.`)}
                ${footer}
            </div>
        `);
    }

    // ── PÁGINA 3: qué parte de cada demanda cubre cada generador ──
    // El .xml no da el % de demanda de cada equipo, pero se deduce sin estimar nada:
    // energía final del vector × rendimiento estacional ÷ demanda. Lo que no cubre ningún
    // generador declarado lo calcula CE3X con su sistema por defecto, y ese consumo está
    // en la energía final del certificado: sin esta página el verificador ve un gas
    // natural en una vivienda sin caldera de gas (26RES080_78). Fuente: results.cobertura
    // (coberturaGeneradores.js), la misma que pinta el módulo CEE.
    // Por vector y por uso: los dos métodos leen la cobertura del mismo .xml.
    const cob = results.cobertura || null;
    if (cob && (cob.inicial?.servicios?.length || cob.final?.servicios?.length)) {
        const pct = (p) => (p === null || p === undefined || !Number.isFinite(p) ? '—' : `${Math.round(p * 100)} %`);
        const decl = results.contraste?.declaradas || {};
        const td = (v, extra = '') => `<td style="padding:4px 8px;text-align:center;border-bottom:1px solid #ECECE4;${extra}">${v}</td>`;
        const tablaCobertura = (c, titulo, acento, emiDecl) => {
            if (!c?.servicios?.length) return '';
            const filas = c.servicios.map((s) => s.filas.map((f, i) => `
                <tr style="${f.porDefecto ? 'background:#FFF6E5;' : ''}">
                    ${i === 0 ? `<td rowspan="${s.filas.length}" style="padding:4px 10px;border-bottom:1px solid #ECECE4;border-right:1px solid #ECECE4;background:#FAFAF6;font-weight:700;color:#1A1A1A;vertical-align:top;">${s.etiqueta}<div style="font-weight:400;font-size:10px;color:#7a7a72;">demanda ${fN(s.demanda)}</div></td>` : ''}
                    <td style="padding:4px 10px;border-bottom:1px solid #ECECE4;${f.porDefecto ? 'font-weight:700;color:#8A5300;' : 'color:#1A1A1A;'}">${f.generador || '—'}</td>
                    <td style="padding:4px 8px;border-bottom:1px solid #ECECE4;color:#4a4a44;">${f.vector}</td>
                    ${td(pct(f.pct), `font-weight:800;${f.porDefecto ? 'color:#8A5300;' : 'color:#1A1A1A;'}`)}
                    ${td(f.eta ? `${fN(f.eta * 100, 1)} %` : '—', 'color:#4a4a44;')}
                    ${td(fN(f.energia), 'color:#4a4a44;')}
                    ${td(fN(f.factor, 3), 'color:#7a7a72;')}
                    ${td(fN(f.emisiones), 'color:#4a4a44;')}
                </tr>`).join('')).join('');
            const otras = c.servicios.flatMap((s) => s.filas).filter((f) => f.vector !== 'Electricidad peninsular');
            const emiOtros = otras.reduce((a, f) => a + (Number(f.emisiones) || 0), 0);
            const th = (t, al = 'center') => `<th style="text-align:${al};padding:7px 8px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:9.5px;letter-spacing:.4px;text-transform:uppercase;">${t}</th>`;
            return `
                <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;margin-top:12px;">
                    <table style="width:100%;border-collapse:collapse;font-size:10.5px;">
                        <thead>
                            <tr><td colspan="8" style="padding:8px 14px;background:${acento};color:${acento === '#93C01F' ? '#1A1A1A' : '#fff'};font-weight:800;font-size:10.5px;letter-spacing:1px;text-transform:uppercase;">${titulo}</td></tr>
                            <tr>${th('Servicio', 'left')}${th('Generador', 'left')}${th('Vector', 'left')}${th('% demanda')}${th('Rend. estac.')}${th('E. final (kWh/m²·año)')}${th('Factor de paso')}${th('Emisiones (kgCO₂/m²·año)')}</tr>
                        </thead>
                        <tbody>
                            ${filas}
                            ${otras.length ? `<tr><td colspan="7" style="padding:7px 10px;background:#1A1A1A;color:#fff;font-weight:700;font-size:10.5px;">Emisiones por otros combustibles · el certificado declara ${fN(emiDecl)}</td><td style="padding:7px 8px;text-align:center;background:#0f0f0e;color:#93C01F;font-weight:800;">${fN(emiOtros)}</td></tr>` : ''}
                        </tbody>
                    </table>
                </div>`;
        };
        const hayDefecto = cob.inicial?.hayPorDefecto || cob.final?.hayPorDefecto;
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Demanda cubierta por cada generador del certificado', '20px')}
                <p style="margin:0 0 2px 2px;font-size:11.5px;color:#4a4a44;line-height:1.55;">
                    El certificado declara cada generador con su vector energético y su rendimiento medio
                    estacional, y la energía final de cada vector por servicio. La parte de la demanda que
                    cubre cada generador se obtiene de esos dos datos, sin estimar nada:
                    <b>energía final del vector × rendimiento estacional ÷ demanda del servicio</b>. Las
                    emisiones de cada fila son su energía final por el factor de paso del vector.
                </p>
                ${tablaCobertura(cob.inicial, 'Situación inicial · antes de la actuación', '#33332F', decl.otrosIni)}
                ${tablaCobertura(cob.final, 'Situación final · después de la actuación', '#93C01F', decl.otrosFin)}
                ${hayDefecto ? obsBox(`
                    <b>Sistema ficticio por defecto del programa de certificación.</b> Cuando la demanda de un
                    servicio no está cubierta al 100 % por los generadores declarados, el procedimiento
                    de certificación (CE3X) asigna la parte restante a un sistema de referencia: para
                    calefacción, una caldera estándar de gas natural de rendimiento 92 %; para
                    refrigeración, una máquina frigorífica eléctrica de rendimiento 2,0. Su consumo
                    forma parte de la energía final que declara el certificado y, por tanto, del
                    consumo de partida con el que se calcula el ahorro. La versión 3.1 del programa lo
                    identifica de forma expresa en el XML como «sistema ficticio».`) : ''}
                ${footer}
            </div>
        `);
    }

    return pages;
}

// ============================================================================
// buildRes080Html — documento HTML completo. `isForPdf` true (backend) → sin
// contenteditable. `attachments`: slots de anexos con { id, label, file:{driveId} }.
// ============================================================================
export function buildRes080Html({ data, appUrl, attachments = [], isForPdf = true, withAnnexPreview = false, ce3x = {}, placaAcs = null }) {
    const APP_URL = appUrl || '';
    // La PLACA de la unidad exterior, cuando el SCOP_dhw va por el ANEXO VI. Mismo
    // caso y mismo justificante que en el CIFO: ver cifoDoc.js.
    const placaSrc = placaAcs?.src || null;
    const placaRecorte = placaAcs?.recorte || null;
    const ANEXO_VI_REF = 'Anexo VI de la ficha RES060 (Caso 3: bomba de calor aerotérmica con depósito de ACS no suministrado como conjunto)';
    const {
        fields, env, inst, cli, results,
        numExpte, locCA, locDir, locCat, utmX, utmY, clientFull, clientDir,
        aeTotal, ef_i, ef_f,
        calExBrand, calExMod, calExSerie, calExTipoEq, calExFuel, calNuBrand, calNuMod, calNuScop, calNuSerieOut, calNuUds,
        acsSeActua, acsExBrand, acsExMod, acsExSerie, acsExTipoEq, acsExFuel, acsNuBrand, acsNuMod, acsNuScop, acsNuSerie, acsNuUds,
        acsEsTermo, acsNuTipoEq, acsTermoFuera, acsNuScopStr,
        sameAero, tieneAcs, delegadoRite, empresas,
        zoneStr, zoneLabel, scopCalRaw, scopCalStr, scopAcsRaw, scopAcsStr, emiLabel, metodoCal, metodoAcs,
        changedHuecos, changedOpacos, seSustituyen,
        hitos, fichasVentana = {},
    } = data;

    const ed = (f) => fields[f] || '';
    const eb = (f) => isForPdf ? ed(f) : `<div contenteditable="true" class="doc-editable" data-field="${f}">${ed(f)}</div>`;
    const formatN = (v) => v ? v.toString().replace('.', ',') : '—';

    const pages = [];

    const pageHeader = `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#1A1A1A;border-radius:14px;">
            <div style="display:flex;align-items:center;gap:12px;">
                <img src="${APP_URL}/logo_brokergy_white.png" alt="Brokergy" style="height:19px;">
                <span style="font-weight:700;font-size:10px;letter-spacing:2.5px;color:#93C01F;border-left:1px solid rgba(255,255,255,.28);padding-left:12px;">CERTIFICADO CAE · RES080</span>
            </div>
            <span style="font-weight:600;font-size:11px;letter-spacing:1px;color:#93C01F;">Expte: ${numExpte}</span>
        </div>`;
    const sectionTitle = (t, mt = '13px') => `
        <div style="display:flex;align-items:center;gap:11px;margin:${mt} 0 8px;">
            <span style="width:9px;height:24px;border-radius:5px;background:linear-gradient(#F18A00,#93C01F);"></span>
            <h3 style="font-weight:800;font-size:14px;letter-spacing:.5px;text-transform:uppercase;">${t}</h3>
        </div>`;
    const subLabel = (t, color = '#6E6E66', mt = '18px') => `<h3 style="font-weight:700;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:${color};margin:${mt} 0 8px;">${t}</h3>`;
    const footer = `<div class="doc-foot"><span>BROKERGY · Ingeniería Energética · www.brokergy.es</span><span>PAGE_X_OF_Y · Expte ${numExpte}</span></div>`;
    const obsBox = (inner, mt = '16px') => `
        <div style="margin-top:${mt};padding:14px 18px;background:#FBF6EE;border:1px solid #F1E4CF;border-radius:14px;font-size:10.5px;line-height:1.5;color:#6b5a3e;">
            <div style="font-weight:800;font-size:11px;letter-spacing:1px;color:#B5730A;text-transform:uppercase;margin-bottom:6px;">Observaciones</div>
            ${inner}
        </div>`;
    const rowsBox = (inner) => `<div style="border:1px solid #E9E9E1;border-radius:16px;overflow:hidden;font-size:12.5px;">${inner}</div>`;
    const kv = (label, value, last = false) => `<div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:7px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;${last ? '' : 'border-bottom:1px solid #ECECE4;'}">${label}</div><div style="padding:7px 16px;font-weight:600;${last ? '' : 'border-bottom:1px solid #ECECE4;'}">${value}</div></div>`;
    const cmpHead = (col1 = 'Comparativa', ex = 'Existente', nu = 'Nueva') => `<thead><tr>
        <th style="text-align:left;padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;width:34%;">${col1}</th>
        <th style="text-align:left;padding:8px 16px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;">${ex}</th>
        <th style="text-align:left;padding:8px 16px;background:#93C01F;color:#1A1A1A;font-weight:800;font-size:11px;letter-spacing:1px;text-transform:uppercase;">${nu}</th>
    </tr></thead>`;
    const cmpRow = (label, ex, nu) => `<tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">${label}</td><td style="padding:6px 16px;color:#7a7a72;">${ex}</td><td style="padding:6px 16px;background:#F3F8E6;font-weight:700;">${nu}</td></tr>`;
    const cmpGroup = (t) => `<tr><td colspan="3" style="padding:7px 16px;background:#EFEFE8;font-weight:700;font-size:10px;letter-spacing:1.5px;text-transform:uppercase;color:#6E6E66;">${t}</td></tr>`;
    const cmpBox = (headHtml, bodyRows) => `<div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;"><table class="cmp" style="width:100%;border-collapse:collapse;font-size:12.5px;">${headHtml}<tbody>${bodyRows}</tbody></table></div>`;

    // Las llamadas (1)(2)(3) están en las tablas de la hoja anterior y las notas,
    // en la de las empresas: la hoja de la instalación no puede con las dos cosas
    // y la cascada (ver check_res080_paginas.mjs). Sin esta línea, el verificador
    // busca en esa hoja unas notas que están en la siguiente.
    const notasRemision = `<p style="margin:12px 2px 0;font-size:11px;color:#6E6E66;">Las observaciones <sup>(1)</sup> <sup>(2)</sup>${acsSeActua || acsTermoFuera ? ' <sup>(3)</sup>' : ''} se recogen en la página siguiente.</p>`;

    // PÁGINA 0: PORTADA
    pages.push(`
        <div class="doc-page" style="padding:0;display:block;background:#111110;overflow:hidden;">
            <img src="${APP_URL}/assets/pegatina-reforma.png" alt="Reforma" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(3px);transform:scale(1.06);">
            <div style="position:absolute;inset:0;background:linear-gradient(180deg, rgba(15,15,14,.72) 0%, rgba(15,15,14,.30) 34%, rgba(15,15,14,.55) 66%, rgba(12,12,11,.94) 100%);"></div>

            <div style="position:absolute;top:11mm;left:0;right:0;z-index:3;display:flex;justify-content:center;">
                <div style="background:#fff;border-radius:22px;padding:14px 30px;box-shadow:0 10px 34px rgba(0,0,0,.34);position:relative;">
                    <div style="position:absolute;inset:-4px;border-radius:26px;background:linear-gradient(90deg,#F18A00,#B7C63A 55%,#93C01F);z-index:-1;"></div>
                    <img src="${APP_URL}/logo_brokergy_doc.png" alt="Brokergy" style="height:40px;display:block;">
                </div>
            </div>

            <div style="position:absolute;top:96mm;left:0;right:0;z-index:3;padding:0 20mm;">
                <div style="display:inline-flex;align-items:center;gap:9px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.16);padding:6px 16px;border-radius:999px;margin-bottom:20px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:#93C01F;"></span>
                    <span style="font-weight:700;font-size:12px;letter-spacing:4px;color:#fff;">CERTIFICADO CAE · RES080</span>
                </div>
                <h1 style="font-weight:900;font-size:74px;line-height:.92;letter-spacing:-1.5px;color:#fff;text-transform:uppercase;text-shadow:0 4px 26px rgba(0,0,0,.5);max-width:12ch;">Certificado <span style="color:#F18A00;">final</span> de <span style="color:#93C01F;">obra</span></h1>
                <p style="font-weight:600;font-size:20px;color:#EDEDE8;margin:20px 0 0;max-width:24ch;text-shadow:0 2px 14px rgba(0,0,0,.6);">Rehabilitación profunda de edificios de viviendas</p>
                <div style="display:flex;gap:10px;margin-top:22px;flex-wrap:wrap;">
                    <span style="font-weight:700;font-size:13px;letter-spacing:1px;color:#1A1A1A;background:#fff;padding:6px 16px;border-radius:10px;">Expte: ${numExpte}</span>
                    <span style="font-weight:700;font-size:13px;letter-spacing:1px;color:#1A1A1A;background:linear-gradient(90deg,#F5A21E,#A9C63A);padding:6px 16px;border-radius:10px;">RES080 · Rehabilitación profunda</span>
                </div>
            </div>

            <div style="position:absolute;bottom:0;left:0;right:0;z-index:3;">
                <div style="padding:0 20mm 22px;">
                    <div style="display:inline-flex;align-items:center;gap:20px;background:rgba(12,12,11,.78);border:1px solid rgba(255,255,255,.14);border-radius:20px;padding:16px 26px;">
                        <div>
                            <div style="font-weight:700;font-size:11px;letter-spacing:2.5px;color:#93C01F;text-transform:uppercase;">Ahorro anual certificado</div>
                            <div style="font-weight:900;font-size:40px;line-height:1;color:#fff;margin-top:4px;">${formatNum(aeTotal)} <span style="font-size:18px;font-weight:700;color:#F18A00;">kWh/año</span></div>
                        </div>
                        <div style="width:1px;height:44px;background:rgba(255,255,255,.2);"></div>
                        <div style="font-weight:800;font-size:26px;color:#fff;">${formatNum(aeTotal)} <span style="font-size:13px;font-weight:700;color:#B9B9B4;">CAEs</span></div>
                    </div>
                </div>
                <div style="background:#0C0C0B;padding:16px 20mm;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;border-top:3px solid;border-image:linear-gradient(90deg,#F18A00,#93C01F) 1;">
                    <div style="font-weight:800;font-size:16px;color:#fff;">BROKERGY <span style="color:#93C01F;font-weight:600;font-size:13px;">· Ingeniería Energética</span></div>
                    <div style="display:flex;gap:22px;font-size:12.5px;color:#EDEDE8;font-weight:500;">
                        <span><b style="color:#F18A00;">Tel</b>&nbsp; 623 926 179</span>
                        <span><b style="color:#F18A00;">Web</b>&nbsp; www.brokergy.es</span>
                        <span><b style="color:#F18A00;">Email</b>&nbsp; info@brokergy.es</span>
                    </div>
                </div>
            </div>
        </div>
    `);

    // PÁGINA 1: DATOS GENERALES
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            <h2 style="font-weight:800;font-size:19px;letter-spacing:-.3px;margin:12px 0 3px;">Certificado de obra de rehabilitación energética</h2>
            <p style="margin:0;font-size:13px;color:#6E6E66;font-weight:500;">Ficha RES080 · Rehabilitación profunda de edificios de viviendas</p>

            ${sectionTitle('Identificación de la actuación de ahorro')}
            ${rowsBox(`
                ${kv('Nombre de la actuación', eb('nombre_actuacion'))}
                ${kv('Código y nombre de la ficha', 'RES080: Rehabilitación profunda de edificios de viviendas')}
                ${kv('Comunidad autónoma', locCA)}
                ${kv('Dirección postal', locDir)}
                ${kv('Referencia catastral', locCat)}
                ${kv('Coordenadas UTM', `X: ${utmX} · Y: ${utmY} (ETRS89 · huso 30 N)`)}
                ${kv('Breve descripción', eb('descripcion_actuacion'), true)}
            `)}

            ${sectionTitle('Propietario inicial del ahorro')}
            ${rowsBox(`
                ${kv('Propietario / Razón social', clientFull)}
                ${kv('Domicilio', clientDir)}
                <div style="display:grid;grid-template-columns:34% 32% 34%;border-bottom:1px solid #ECECE4;">
                    <div style="padding:7px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;">NIF / NIE</div>
                    <div style="padding:7px 16px;font-weight:600;">${cli.nif || cli.dni || '—'}</div>
                    <div style="padding:7px 16px;font-weight:600;"><span style="color:#6E6E66;">Tel&nbsp;</span>${cli.tlf || cli.telefono || '—'}</div>
                </div>
                ${kv('Correo electrónico', cli.email || '—', true)}
            `)}

            <div style="display:grid;grid-template-columns:1fr 1fr;gap:14px;margin-top:13px;">
                <div>
                    ${sectionTitle('Hitos', '0px')}
                    <div style="border:1px solid #E9E9E1;border-radius:16px;overflow:hidden;font-size:12.5px;">
                        <div style="display:grid;grid-template-columns:52% 48%;border-bottom:1px solid #ECECE4;"><div style="padding:6px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;">Fecha de inicio</div><div style="padding:6px 16px;font-weight:700;">${eb('fecha_inicio')}</div></div>
                        <div style="display:grid;grid-template-columns:52% 48%;"><div style="padding:6px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;">Fecha de fin</div><div style="padding:6px 16px;font-weight:700;">${eb('fecha_fin')}</div></div>
                    </div>
                    <p style="margin:10px 2px 0;font-size:12px;color:#6E6E66;">En Tomelloso, a fecha de firma electrónica.</p>
                    <p style="margin:2px 2px 0;font-size:12.5px;color:#1A1A1A;font-weight:700;">Fdo.: ${ed('director_nombre')}</p>
                </div>
                <div>
                    ${sectionTitle('Director redactor', '0px')}
                    <div style="border:1px solid #E9E9E1;border-radius:16px;overflow:hidden;font-size:12px;">
                        <div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:9px 14px;background:#F7F7F1;color:#6E6E66;font-weight:600;border-bottom:1px solid #ECECE4;">Nombre</div><div style="padding:9px 14px;font-weight:600;border-bottom:1px solid #ECECE4;">${eb('director_nombre')}</div></div>
                        <div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:9px 14px;background:#F7F7F1;color:#6E6E66;font-weight:600;border-bottom:1px solid #ECECE4;">Entidad</div><div style="padding:9px 14px;font-weight:600;border-bottom:1px solid #ECECE4;">${eb('director_entidad')}</div></div>
                        <div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:9px 14px;background:#F7F7F1;color:#6E6E66;font-weight:600;border-bottom:1px solid #ECECE4;">Titulación</div><div style="padding:9px 14px;font-weight:600;border-bottom:1px solid #ECECE4;">${eb('director_titulacion')}</div></div>
                        <div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:9px 14px;background:#F7F7F1;color:#6E6E66;font-weight:600;">Contacto</div><div style="padding:9px 14px;font-weight:600;">${eb('director_email')} · ${eb('director_tlf')}</div></div>
                    </div>
                </div>
            </div>

            ${sectionTitle('Cálculo del ahorro de energía final total')}
            <div style="border-radius:20px;background:linear-gradient(135deg,#1A1A1A,#242422);color:#fff;padding:15px 22px;overflow:hidden;">
                <div style="display:flex;justify-content:space-between;align-items:flex-end;flex-wrap:wrap;gap:16px;">
                    <div>
                        <div style="font-weight:700;font-size:11px;letter-spacing:2px;color:#93C01F;text-transform:uppercase;">AE<sub>TOTAL</sub> = FP · (EF<sub>i</sub> − EF<sub>f</sub>)</div>
                        <div style="display:flex;gap:26px;margin-top:14px;">
                            <div><div style="font-size:11px;color:#B9B9B4;">Consumo inicial · EF<sub>i</sub></div><div style="font-weight:800;font-size:22px;">${formatNum(ef_i)} <span style="font-size:12px;font-weight:600;color:#B9B9B4;">kWh/año</span></div></div>
                            <div style="align-self:center;color:#F18A00;font-size:22px;font-weight:800;">→</div>
                            <div><div style="font-size:11px;color:#B9B9B4;">Consumo final · EF<sub>f</sub></div><div style="font-weight:800;font-size:22px;color:#93C01F;">${formatNum(ef_f)} <span style="font-size:12px;font-weight:600;color:#B9B9B4;">kWh/año</span></div></div>
                        </div>
                    </div>
                    <div style="text-align:right;">
                        <div style="font-size:11px;color:#B9B9B4;text-transform:uppercase;letter-spacing:1px;">Ahorro anual total</div>
                        <div style="font-weight:900;font-size:46px;line-height:1;color:#F18A00;">${formatNum(aeTotal)}</div>
                        <div style="font-size:13px;color:#fff;font-weight:600;">kWh/año</div>
                    </div>
                </div>
            </div>
            ${footer}
        </div>
    `);

    // HITOS DE LA ACTUACIÓN — mismo bloque que el CIFO (hitosBoxHtml), abriendo la
    // hoja de la instalación. El inicio y el fin se imprimen TAL CUAL salen en la
    // hoja 1 (`fecha_inicio`/`fecha_fin`, que la vista previa deja editar): el
    // bloque no puede decir otra fecha que la de arriba. Con equipos en CASCADA la
    // hoja se llena de nº de serie y los hitos van en hoja propia, antes.
    const hitosAparte = calNuUds > 1 || (acsSeActua && acsNuUds > 1);
    const hitosBox = hitosBoxHtml({ hitos, sectionTitle, inicioTxt: ed('fecha_inicio'), finTxt: ed('fecha_fin'), mt: '20px' });
    if (hitosAparte && hitosBox) {
        pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${hitosBox}
            ${footer}
        </div>
    `);
    }

    // PÁGINA 2: INSTALACIÓN TÉRMICA
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${hitosAparte ? '' : hitosBox}
            ${sectionTitle('Actuación sobre la instalación térmica', hitosAparte || !hitosBox ? '20px' : '14px')}
            <p style="margin:0 0 6px 20px;font-size:12.5px;color:#4a4a44;">${eb('descripcion_termica')}</p>

            ${subLabel('Instalación de calefacción')}
            ${cmpBox(cmpHead(), `
                ${cmpRow('Tipo de equipo', calExTipoEq, calNuUds > 1 ? 'Bombas de calor en cascada (aerotermia)' : 'Bomba de calor (aerotermia)')}
                ${cmpRow('Marca', calExBrand, calNuBrand)}
                ${cmpRow('Modelo', calExMod, calNuMod)}
                ${calNuUds > 1 ? cmpRow('Nº de equipos instalados', '—', String(calNuUds)) : ''}
                ${cmpRow('Combustible', calExFuel, 'Electricidad')}
                ${cmpRow(calNuUds > 1 ? 'Nº serie unidades exteriores' : 'Nº serie unidad exterior', calExSerie, calNuSerieOut)}
                ${cmpRow('SCOP / Rendimiento', 'Según CEE inicial <sup>(1)</sup>', `${calNuScop} <sup>(2)</sup>`)}
            `)}

            ${subLabel('Agua caliente sanitaria (ACS)', '#6E6E66', '20px')}
            ${acsSeActua
                ? cmpBox(cmpHead(), `
                    ${cmpRow('Tipo de equipo', acsExTipoEq, acsNuTipoEq)}
                    ${cmpRow('Marca', acsExBrand, acsNuBrand)}
                    ${cmpRow('Modelo', acsExMod, acsNuMod)}
                    ${acsNuUds > 1 && !acsEsTermo ? cmpRow('Nº de equipos instalados', '—', String(acsNuUds)) : ''}
                    ${cmpRow('Combustible', acsExFuel, 'Electricidad')}
                    ${cmpRow(acsNuUds > 1 ? 'Nº serie equipos ACS' : 'Nº serie equipo ACS', acsExSerie, acsNuSerie)}
                    ${cmpRow('SCOP / Rendimiento', 'Según CEE inicial <sup>(1)</sup>', `${acsNuScopStr} <sup>(3)</sup>`)}
                `)
                : acsTermoFuera
                // El ACS queda fuera del alcance de la actuación (no computa en el
                // ahorro), pero se sustituye el equipo: se declara como información.
                ? `${cmpBox(cmpHead(), `
                    ${cmpRow('Tipo de equipo', acsExTipoEq, 'Termo eléctrico (efecto Joule)')}
                    ${cmpRow('Marca', acsExBrand, acsTermoFuera.marca || '—')}
                    ${cmpRow('Modelo', acsExMod, acsTermoFuera.modelo || '—')}
                    ${cmpRow('Combustible', acsExFuel, 'Electricidad')}
                    ${cmpRow('Nº serie equipo ACS', acsExSerie, acsTermoFuera.numero_serie || '—')}
                    ${cmpRow('SCOP / Rendimiento', 'Según CEE inicial <sup>(1)</sup>', '1,00 <sup>(3)</sup>')}
                `)}
                <div style="margin-top:8px;border:1px solid #E9E9E1;border-radius:14px;padding:12px 16px;font-size:11.5px;color:#6E6E66;line-height:1.5;">
                    <b style="color:#1A1A1A;">El ACS queda fuera del alcance de la actuación CAE.</b> Se produce con un equipo de efecto Joule (rendimiento = 1), no con una bomba de calor, por lo que <b style="color:#1A1A1A;">no computa en el ahorro de energía</b>. Se declara únicamente como información de la instalación resultante.
                </div>`
                : `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:28px;text-align:center;font-size:13px;color:#6E6E66;font-weight:700;">No se actúa sobre el ACS · No aplica</div>`}

            ${notasRemision}
            ${footer}
        </div>
    `);

    // PÁGINA: EMPRESAS RESPONSABLES + OBSERVACIONES.
    //
    // Iban al final de la hoja anterior y NO cabían. Medido con
    // `scripts/check_res080_paginas.mjs` sobre la hoja de 1123px: con UN equipo
    // quedaban 36px de holgura, pero con 3 bombas en cascada la hoja se pasaba
    // 110px y con 5, 140 — los nº de serie se listan uno por línea, y otra vez
    // en la tabla de ACS. En el VISOR no se ve porque `.doc-page` es
    // `min-height` sin tope y la caja crece; en el PDF la hoja son 297mm fijos y
    // Chrome parte por donde toque, así que la tabla salía cortada a mitad de
    // fila. El corte NO es condicional, por lo mismo que en el CIFO: partir solo
    // "cuando haga falta" deja vivo justo el caso que cabía de milagro.
    //
    // ⚠️ El recuadro de firma del certificado se ancla al texto "fdo." acotado a
    // la PÁGINA 2 del PDF (`signatureAnchor: ['fdo.@2']`, CertificadoRes080Modal),
    // que es la de datos generales — anterior a ésta. Cualquier página que se
    // añada ANTES de aquélla sí habría que reflejarla allí.
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${sectionTitle(delegadoRite ? 'Empresas responsables de la actuación' : 'Empresa instaladora', '20px')}
            ${delegadoRite ? `<p style="margin:0 0 10px 20px;font-size:12.5px;color:#4a4a44;">La empresa que ejecuta y factura la obra no es la que responde ante Industria de la instalación térmica. Constan las dos.</p>` : ''}
            ${buildEmpresasBox({ delegado: delegadoRite, empresas, eb, kv, rowsBox, cmpBox, cmpHead })}
            ${obsBox(`
                <p style="margin:0 0 5px;"><b>(1)</b> El rendimiento estacional de la caldera existente es el que consta en el Certificado de Eficiencia Energética Inicial, determinado por el programa oficial CE3X en función de su tipología, antigüedad y aislamiento.</p>
                <p style="margin:0 0 5px;"><b>(2)</b> Según ficha técnica del fabricante y/o cálculos realizados según anexos III y IV de la ficha RES060 de la Orden TED/845/2023, de 18 de julio.</p>
                ${(acsSeActua && !acsEsTermo) ? `<p style="margin:0 0 5px;"><b>(3)</b> Según ficha técnica del fabricante y/o cálculos realizados según anexos III, V y VI de la ficha RES060 de la Orden TED/845/2023, de 18 de julio.</p>` : ''}
                ${(acsEsTermo || acsTermoFuera) ? `<p style="margin:0 0 5px;"><b>(3)</b> El equipo de ACS produce el agua caliente por efecto Joule (resistencia eléctrica): su rendimiento es 1 por definición y no procede el cálculo de un rendimiento estacional (SCOP).</p>` : ''}
                <p style="margin:0;">La duración indicativa de la actuación (Di) es de 25 años según Recomendación (UE) 2019/1658. Se adjuntan las fichas técnicas de los nuevos equipos instalados.</p>
            `)}

            ${footer}
        </div>
    `);

    const thDark = (t, align = 'left', w = '') => `<th style="text-align:${align};padding:6px 10px;background:#33332F;color:#fff;font-weight:700;font-size:10px;letter-spacing:.5px;text-transform:uppercase;${w}">${t}</th>`;
    const thGreen = (t, align = 'left', w = '') => `<th style="text-align:${align};padding:6px 10px;background:#93C01F;color:#1A1A1A;font-weight:800;font-size:10px;letter-spacing:.5px;text-transform:uppercase;${w}">${t}</th>`;
    const tdC = (v, extra = '') => `<td style="padding:6px 10px;text-align:center;${extra}">${v}</td>`;
    const tdG = (v, extra = '') => `<td style="padding:6px 10px;text-align:center;background:#F8FBEF;${extra}">${v}</td>`;

    // PÁGINA 3: ENVOLVENTE TÉRMICA (OPACOS) — solo si se actúa
    if (env.actua_cerramientos === true) {
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Actuación sobre los cerramientos opacos', '20px')}
                <p style="margin:0 0 6px 20px;font-size:12.5px;color:#4a4a44;">${eb('descripcion_envolvente')}</p>

                ${subLabel('Datos del aislamiento térmico')}
                <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;">
                    <table class="cmp" style="width:100%;border-collapse:collapse;font-size:12.5px;">
                        <thead><tr>
                            <th style="text-align:left;padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;width:34%;">Elemento</th>
                            <th style="text-align:center;padding:8px 16px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;">Muros</th>
                            <th style="text-align:center;padding:8px 16px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;">Cubierta</th>
                        </tr></thead>
                        <tbody>
                            <tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">¿Se añade aislamiento térmico?</td>${tdC(eb('aislamiento_muros_sn'), 'font-weight:700;')}${tdC(eb('aislamiento_cubierta_sn'), 'font-weight:700;')}</tr>
                            <tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">Tipo de aislamiento</td>${tdC(eb('aislamiento_muros_tipo'))}${tdC(eb('aislamiento_cubierta_tipo'))}</tr>
                            <tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">Material del aislamiento</td>${tdC(eb('aislamiento_muros_mat'))}${tdC(eb('aislamiento_cubierta_mat'))}</tr>
                            <tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">Espesor del aislamiento [cm]</td>${tdC(eb('aislamiento_muros_esp'))}${tdC(eb('aislamiento_cubierta_esp'))}</tr>
                            <tr><td style="padding:6px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">Conductividad térmica λ [W/mK]</td>${tdC(eb('aislamiento_muros_cond'))}${tdC(eb('aislamiento_cubierta_cond'))}</tr>
                        </tbody>
                    </table>
                </div>

                ${subLabel('Cerramientos antes de la rehabilitación')}
                <div style="border-radius:14px;overflow:hidden;border:1px solid #E9E9E1;">
                    <table class="cmp" style="width:100%;border-collapse:collapse;font-size:11px;">
                        <thead><tr>${thDark('Cerramiento')}${thDark('Nombre')}${thDark('Orient.', 'center')}${thDark('U (W/m²K)', 'center')}${thDark('Sup. (m²)', 'center')}</tr></thead>
                        <tbody>
                            ${changedOpacos.map(o => `<tr><td style="padding:6px 10px;font-weight:600;">${o.initial?.tipo || '—'}</td><td style="padding:6px 10px;">${o.initial?.nombre || '—'}</td>${tdC(o.initial?.orientacion || '—')}${tdC(formatN(o.initial?.transmitancia), 'color:#c0392b;font-weight:700;')}${tdC(formatN(o.initial?.superficie))}</tr>`).join('')}
                        </tbody>
                    </table>
                </div>

                ${subLabel('Cerramientos después de la rehabilitación', '#4d6a12', '16px')}
                <div style="border-radius:14px;overflow:hidden;border:1px solid #D5E6A8;">
                    <table class="cmp" style="width:100%;border-collapse:collapse;font-size:11px;">
                        <thead><tr>${thGreen('Cerramiento')}${thGreen('Nombre')}${thGreen('Orient.', 'center')}${thGreen('U (W/m²K)', 'center')}${thGreen('Sup. (m²)', 'center')}</tr></thead>
                        <tbody>
                            ${changedOpacos.map(o => `<tr><td style="padding:6px 10px;font-weight:600;background:#F8FBEF;">${o.final?.tipo || '—'}</td><td style="padding:6px 10px;background:#F8FBEF;">${o.final?.nombre || '—'}</td>${tdG(o.final?.orientacion || '—')}${tdG(formatN(o.final?.transmitancia), 'color:#4d6a12;font-weight:800;')}${tdG(formatN(o.final?.superficie))}</tr>`).join('')}
                        </tbody>
                    </table>
                </div>

                ${obsBox(`<p style="margin:0;">${eb('envolvente_observaciones')}</p>`)}
                ${footer}
            </div>
        `);
    }

    // PÁGINA 4: VENTANAS — solo si se actúa
    if (env.sustituye_ventanas === true) {
        const obsVentanas = obsBox(`<p style="margin:0;">${textoObsVentanas(fichasVentana)}</p>`, '14px');
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Actuación sobre las ventanas', '20px')}
                <p style="margin:0 0 6px 20px;font-size:12.5px;color:#4a4a44;">${eb('descripcion_ventanas')}</p>
                <div style="display:flex;gap:10px;margin:12px 0 4px 20px;flex-wrap:wrap;">
                    <span style="display:inline-flex;align-items:center;gap:8px;background:#F3F8E6;border:1px solid #D5E6A8;border-radius:999px;padding:7px 15px;font-size:12px;font-weight:700;color:#4d6a12;">Se sustituyen las ventanas · ${seSustituyen ? 'SÍ' : 'NO'}</span>
                    <span style="display:inline-flex;align-items:center;gap:8px;background:#1A1A1A;border-radius:999px;padding:7px 15px;font-size:12px;font-weight:700;color:#fff;">Nº ventanas sustituidas · ${env.num_ventanas || changedHuecos.length}</span>
                </div>
                ${seSustituyen ? `
                    ${subLabel('Huecos antes de la rehabilitación')}
                    <div style="border-radius:14px;overflow:hidden;border:1px solid #E9E9E1;">
                        <table class="cmp" style="width:100%;border-collapse:collapse;font-size:11px;">
                            <thead><tr>${thDark('Cerramiento')}${thDark('Nombre')}${thDark('Orient.', 'center')}${thDark('U (W/m²K)', 'center')}${thDark('Sup. (m²)', 'center')}${thDark('F. solar', 'center')}${thDark('Perm.', 'center')}</tr></thead>
                            <tbody>
                                ${changedHuecos.map(h => `<tr><td style="padding:6px 10px;font-weight:600;">Hueco</td><td style="padding:6px 10px;">${h.initial?.nombre || '—'}</td>${tdC(h.initial?.orientacion || '—')}${tdC(formatN(h.initial?.transmitancia), 'color:#c0392b;font-weight:700;')}${tdC(formatN(h.initial?.superficie))}${tdC(formatN(h.initial?.factorSolar))}${tdC('100', 'color:#c0392b;font-weight:700;')}</tr>`).join('')}
                            </tbody>
                        </table>
                    </div>

                    ${subLabel('Huecos después de la rehabilitación', '#4d6a12', '16px')}
                    <div style="border-radius:14px;overflow:hidden;border:1px solid #D5E6A8;">
                        <table class="cmp" style="width:100%;border-collapse:collapse;font-size:11px;">
                            <thead><tr>${thGreen('Cerramiento')}${thGreen('Nombre')}${thGreen('Orient.', 'center')}${thGreen('U (W/m²K)', 'center')}${thGreen('Sup. (m²)', 'center')}${thGreen('F. solar', 'center')}${thGreen('Perm.', 'center')}</tr></thead>
                            <tbody>
                                ${changedHuecos.map(h => `<tr><td style="padding:6px 10px;font-weight:600;background:#F8FBEF;">Hueco</td><td style="padding:6px 10px;background:#F8FBEF;">${h.final?.nombre || '—'}</td>${tdG(h.final?.orientacion || '—')}${tdG(formatN(h.final?.transmitancia), 'color:#4d6a12;font-weight:800;')}${tdG(formatN(h.final?.superficie))}${tdG(formatN(h.final?.factorSolar))}${tdG(formatN(ed('permeabilidad_nueva')), 'color:#4d6a12;font-weight:800;')}</tr>`).join('')}
                            </tbody>
                        </table>
                    </div>
                ` : `<div style="margin:40px 0;text-align:center;color:#9A9A92;">No hay sustitución de ventanas.</div>`}
                ${seSustituyen ? '' : obsVentanas}
                ${footer}
            </div>
        `);

        // PÁGINA 4-b: CARACTERÍSTICAS DE LAS VENTANAS, en hoja propia. Con las dos
        // tablas de huecos y la comparativa en la misma hoja, cinco ventanas ya no
        // cabían (26RES080_59, 13/10/2026): la comparativa saltaba a una hoja SIN
        // cabecera. El corte no es condicional, por lo mismo que en el CIFO.
        if (seSustituyen) pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Características de las ventanas', '20px')}
                    ${cmpBox(cmpHead('Comparativa', 'Existentes', 'Nuevas'), `
                        ${cmpGroup('Marco')}
                        ${cmpRow('Material del marco', env.marco_existente_material || '—', eb('marco_nuevo_material'))}
                        ${cmpRow('Marca del marco', 'Desconocida', eb('marco_nuevo_marca'))}
                        ${cmpRow('Modelo del marco', 'Desconocida', eb('marco_nuevo_modelo'))}
                        ${ed('marco_carpinteria').trim()
                            && ed('marco_carpinteria').trim().toUpperCase() !== ed('marco_nuevo_marca').trim().toUpperCase()
                            ? cmpRow('Carpintería que la fabrica y monta', '—', eb('marco_carpinteria')) : ''}
                        ${cmpRow('Transmitancia del marco U<sub>f</sub> (W/m²K)', '—', eb('marco_nuevo_uf'))}
                        ${cmpGroup('Vidrio')}
                        ${cmpRow('Composición del cristal', env.cristal_existente_composicion || 'Desconocida', eb('cristal_nuevo_composicion'))}
                        ${cmpRow('Marca del cristal', 'Desconocida', eb('cristal_nuevo_marca'))}
                        ${cmpRow('Modelo del cristal', 'Desconocida', eb('cristal_nuevo_modelo'))}
                        ${cmpRow('Transmitancia del cristal U<sub>g</sub> (W/m²K)', '—', eb('cristal_nuevo_ug'))}
                        ${cmpRow('Factor solar (g)', '—', eb('cristal_nuevo_g'))}
                        ${cmpGroup('Conjunto')}
                        ${cmpRow('Permeabilidad al aire (m³/h·m²)', env.permeabilidad_existente ?? '—', eb('permeabilidad_nueva'))}
                    `)}
                ${obsVentanas}
                ${footer}
            </div>
        `);

        // PÁGINA 4-bis: CAPTURAS DEL CE3X (detalle del hueco antes/después).
        // Va en página aparte porque la de ventanas ya llega llena con las dos
        // tablas de huecos y la comparativa. En el PDF solo se imprime lo que
        // tiene captura: un recuadro vacío en el certificado del verificador
        // parecería documentación que falta. En el PREVIEW salen siempre los dos
        // huecos, que es donde se pegan (Ctrl+V).
        pages.push(...buildCe3xPages({ ce3x, ed, eb, isForPdf, pageHeader, sectionTitle, footer }));
    }

    // PÁGINAS: JUSTIFICACIÓN DEL CÁLCULO DE AHORRO (solo si hay results.details)
    pages.push(...buildJustificacionAhorroPages({ results, pageHeader, sectionTitle, footer, obsBox }));

    // PÁGINA: JUSTIFICACIÓN DEL SCOP (calefacción + ACS)
    const scopBox = (headTitle, formula, rowsHtml) => `
        <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;margin-top:12px;">
            <table class="cmp" style="width:100%;border-collapse:collapse;font-size:12px;"><tbody>
                <tr><td colspan="3" style="padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:10.5px;letter-spacing:.5px;text-transform:uppercase;">${headTitle}</td></tr>
                <tr><td colspan="3" style="text-align:center;font-weight:800;font-size:15px;background:#FBF6EE;padding:8px;color:#1A1A1A;">${formula}</td></tr>
                <tr>
                    <td style="width:15%;text-align:center;padding:6px 10px;background:#F7F7F1;color:#6E6E66;font-weight:700;font-size:10px;text-transform:uppercase;letter-spacing:.5px;">Variable</td>
                    <td style="padding:6px 12px;background:#F7F7F1;color:#6E6E66;font-weight:700;font-size:10px;text-transform:uppercase;letter-spacing:.5px;">Descripción</td>
                    <td style="width:14%;text-align:center;padding:6px 10px;background:#F7F7F1;color:#6E6E66;font-weight:700;font-size:10px;text-transform:uppercase;letter-spacing:.5px;">Valor</td>
                </tr>
                ${rowsHtml}
            </tbody></table>
        </div>`;
    const svRow = (v, desc, val) => `<tr><td style="text-align:center;font-weight:700;padding:6px 10px;">${v}</td><td style="padding:6px 12px;color:#4a4a44;">${desc}</td><td style="text-align:center;padding:6px 10px;font-weight:700;">${val}</td></tr>`;
    const scopResult = (calcText, scopVal) => `<tr><td colspan="2" style="padding:8px 12px;font-weight:700;color:#1A1A1A;">${calcText}</td><td style="text-align:center;font-weight:900;font-size:16px;background:#F3F8E6;color:#4d6a12;">${scopVal}</td></tr>`;
    const scopCallout = (html) => `<div style="margin-top:12px;padding:14px 18px;background:#F3F8E6;border:1px solid #D5E6A8;border-radius:14px;font-size:12.5px;font-weight:700;color:#1A1A1A;line-height:1.5;">${html}</div>`;
    const renderEprelJustification = (isAcs = false) => {
        const label = isAcs ? 'ACS' : 'Calefacción';
        const etaVar = isAcs ? 'η<sub>wh</sub>' : 'η<sub>s,h</sub>';
        const scopRaw = isAcs ? scopAcsRaw : scopCalRaw;
        const scopStr = isAcs ? scopAcsStr : scopCalStr;
        const etaValue = Math.round((scopRaw * 40) - 3);
        const totalPercentage = (scopRaw * 100).toFixed(0);
        const eprelUrl = isAcs ? inst.aerotermia_acs?.url_eprel : inst.aerotermia_cal?.url_eprel;
        const fichaEprel = eprelUrl
            ? `<a href="${eprelUrl}" style="color: #0000EE; text-decoration: underline;">Ficha EPREL</a>`
            : 'Ficha EPREL';
        return scopBox(
            `Justificación del SCOP en ${label} — Anexo IV ficha RES060`,
            `SCOP = CC · (${etaVar} + F(1) + F(2))`,
            `${svRow('CC', 'Coeficiente de conversión', '2,5')}
             ${svRow(etaVar, `Eficiencia energética estacional de ${label.toLowerCase()} (obtenida de la ${fichaEprel} — clima ${zoneLabel.toLowerCase()}${isAcs ? ' y perfil ACS' : emitterScopContext(inst.tipo_emisor)})`, `${etaValue}%`)}
             ${svRow('F(1)', 'Factor de corrección por tecnología (bombas de calor aerotérmicas)', '3%')}
             ${svRow('F(2)', 'Factor de corrección por clima (bombas de calor aerotérmicas)', '0%')}
             ${scopResult(`Cálculo: SCOP = 2,5 · (${etaValue}% + 3% + 0%) = ${totalPercentage}% &nbsp;→&nbsp; SCOP en ${label}`, scopStr)}`
        );
    };
    const renderAcsScopJustification = () => {
        // Termo eléctrico: rendimiento 1 por definición (efecto Joule), sin SCOP.
        if (acsEsTermo) {
            return scopCallout('Rendimiento del equipo de ACS = 1,00. El agua caliente sanitaria se produce por efecto Joule (resistencia eléctrica), cuyo rendimiento es la unidad por definición: no procede el cálculo de un SCOP estacional.');
        }
        const acsEprelUrl = sameAero ? inst.aerotermia_cal?.url_eprel : inst.aerotermia_acs?.url_eprel;
        const acsFtUrl = sameAero ? inst.aerotermia_cal?.url_ficha : inst.aerotermia_acs?.url_ficha;
        if (metodoAcs === 'conjunto') {
            const { etaStr: etaWh, calculo } = etaWhAnexoIv(scopAcsRaw);
            const fichaEprel = acsEprelUrl ? `<a href="${acsEprelUrl}" style="color: #0000EE; text-decoration: underline;">Ficha EPREL</a>` : 'Ficha EPREL';
            return scopBox(
                'Justificación del SCOP en ACS — Anexo IV ficha RES060 (depósito ACS en conjunto con la BdC)',
                `SCOP<sub>dhw</sub> = CC · η<sub>wh</sub>`,
                `${svRow('CC', 'Coeficiente de conversión', '2,5')}
                 ${svRow('η<sub>wh</sub>', `Eficiencia energética de caldeo de agua (obtenida de la ${fichaEprel} — clima ${zoneLabel.toLowerCase()} y perfil ACS)`, `${etaWh}%`)}
                 ${scopResult(`Cálculo: SCOP<sub>dhw</sub> = ${calculo} &nbsp;→&nbsp; SCOP en ACS`, scopAcsStr)}`
            );
        }
        if (metodoAcs === 'independiente') {
            // Recuadro + placa: FUENTE ÚNICA con el CIFO (cifoDoc.js).
            return scopAcsAnexoViHtml({
                zoneStr, zoneLabel, scopAcsRaw, scopAcsStr, acsFtUrl,
                anexoRef: ANEXO_VI_REF, placaSrc, placaRecorte,
            });
        }
        return scopCallout(`SCOP en ACS = ${scopAcsStr}. Según la ficha técnica aportada por el fabricante que se entregará como anexo al expediente CAE.`);
    };
    const scopCond = (label, value) => `<div style="display:flex;justify-content:space-between;border-bottom:1px dashed #E4E4DC;padding-bottom:8px;"><span style="color:#6E6E66;">${label}</span><span style="font-weight:700;">${value}</span></div>`;
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${sectionTitle('Anexos · Rendimiento estacional (SCOP)', '20px')}

            ${subLabel('SCOP de la bomba de calor en calefacción', '#6E6E66', '4px')}
            <div style="border:1px solid #E9E9E1;border-radius:16px;padding:16px 20px;display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;font-size:12.5px;">
                ${scopCond('Ubicación de la instalación', `Zona climática ${zoneStr} (DB-HE CTE)`)}
                ${scopCond('Condiciones en calefacción', zoneLabel)}
                ${scopCond('Tipo de bomba de calor', 'Aerotérmica')}
                ${scopCond('Sistema de distribución', emiLabel)}
            </div>
            ${metodoCal === 'eprel'
                ? renderEprelJustification(false)
                : scopCallout(`SCOP en Calefacción = ${scopCalStr}. Según la ficha técnica aportada por el fabricante que se entregará como anexo al expediente CAE.`)
            }

            ${subLabel(acsEsTermo
                ? 'Rendimiento del equipo de ACS (agua caliente sanitaria)'
                : 'SCOP de la bomba de calor para ACS (agua caliente sanitaria)', '#6E6E66', '20px')}
            ${tieneAcs
                ? renderAcsScopJustification()
                : acsTermoFuera
                ? scopCallout('SCOP en ACS = no aplica. El ACS queda fuera del alcance de la actuación: se produce con un termo eléctrico (efecto Joule, rendimiento = 1), que no computa en el ahorro.')
                : scopCallout('SCOP en ACS = no aplica.')}
            ${footer}
        </div>
    `);

    // SEPARADOR ANEXOS — qué fichas técnicas entran lo decidió ya quien construyó
    // `attachments` (resolveFichaSlots: una por modelo distinto de bomba de calor).
    const annexList = attachments.filter(a => a.file?.driveId);
    // La placa es un anexo MÁS del certificado, pero viaja DENTRO del documento
    // (no es un PDF de Drive que se fusione detrás). Mismo criterio que el CIFO.
    const annexLabels = [
        ...annexList.map(a => a.label),
        ...(placaSrc ? [PLACA_ANEXO_LABEL] : []),
    ];
    if (annexLabels.length > 0) {
        const items = annexLabels.map((label, i) => `
            <div style="display:flex;align-items:center;gap:16px;border:1px solid #E9E9E1;border-radius:16px;padding:14px 18px;background:#fff;">
                <span style="flex:none;width:34px;height:34px;border-radius:10px;background:linear-gradient(135deg,#F18A00,#93C01F);color:#fff;font-weight:800;font-size:15px;display:flex;align-items:center;justify-content:center;">${i + 1}</span>
                <div style="font-weight:700;font-size:13.5px;">${label}</div>
            </div>
        `).join('');
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle('Anexos · Documentación adjunta', '20px')}
                <p style="margin:0 0 16px 20px;font-size:12.5px;color:#4a4a44;">Se adjunta al presente certificado la siguiente documentación técnica justificativa.</p>
                <div style="display:grid;gap:10px;">${items}</div>
                <div style="margin-top:22px;background:linear-gradient(120deg,#1A1A1A,#242422);border-radius:20px;padding:20px 24px;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:14px;">
                    <div>
                        <div style="font-weight:800;font-size:16px;color:#fff;">BROKERGY <span style="color:#93C01F;font-weight:600;font-size:13px;">· Ingeniería Energética</span></div>
                        <div style="font-size:12px;color:#B9B9B4;margin-top:4px;">Tel 623 926 179 · www.brokergy.es · info@brokergy.es</div>
                    </div>
                    <img src="${APP_URL}/logo-brokergy-circular.png" alt="Brokergy" style="height:56px;">
                </div>
                ${footer}
            </div>
        `);

        if (withAnnexPreview) {
            annexList.forEach(a => {
                (a.file.previewPages || []).forEach(src => {
                    pages.push(`
                        <div class="doc-page" style="padding: 0; position: relative; display: flex; align-items: center; justify-content: center; background: #fff;">
                            <img src="${src}" style="width: 100%; height: 100%; object-fit: contain;">
                        </div>
                    `);
                });
            });
        }
    }

    // ANEXO · LA PLACA, AMPLIADA. En el recuadro del cálculo mide 208 px: sirve
    // para ver qué aparato es, no para LEER el COP — y leerlo es justo lo que hace
    // el verificador cuando la ficha técnica no lo publica.
    if (placaSrc) {
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle(PLACA_ANEXO_TITULO, '20px')}
                ${placaAnexoContenido({ placaSrc, placaRecorte, anexoRef: ANEXO_VI_REF })}
                ${footer}
            </div>
        `);
    }

    const total = pages.length - 1;
    const body = pages.map((p, idx) => idx === 0 ? p : p.replace(/PAGE_X_OF_Y/g, `Página ${idx} | ${total}`)).join('');
    const css = isForPdf ? buildRes080PdfCss(APP_URL) : buildRes080DocCss(APP_URL);
    const wrapOpen = isForPdf ? '' : '<div class="doc-wrap">';
    const wrapClose = isForPdf ? '' : '</div>';
    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${css}</style></head><body>${wrapOpen}${body}${wrapClose}</body></html>`;
}
