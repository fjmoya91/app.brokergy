// ============================================================================
// cifoDoc.js — FUENTE ÚNICA del Certificado CIFO (RES060 · RES093 · TER100 · TER173).
// ----------------------------------------------------------------------------
// Módulo JS PURO (sin React, sin DOM, sin axios). Extraído de
// CertificadoCifoModal.jsx para que el MISMO código produzca el PDF por dos
// caminos que DEBEN salir idénticos:
//   1) El modal del frontend (preview + botón "Descargar/Guardar en Drive").
//   2) La generación AUTOMÁTICA server-side (backend cifoService.js, endpoint
//      /api/expedientes/:id/cifo/generar y la skill de Cowork), que importa
//      este fichero por import() dinámico ESM (igual que expedienteFinancialsNode
//      importa calculation.js). Node puede importarlo porque es matemática/HTML
//      puro sin dependencias de navegador.
//
// ⚠️ Si tocas el DISEÑO (CSS/builders) o la DERIVACIÓN de datos, este es el
// único sitio: ambos caminos quedan sincronizados por construcción. No dupliques
// esta lógica en el modal ni en el backend.
//
// APP_URL entra como parámetro (no import.meta.env / window) para que el backend
// inyecte su propio origen absoluto (Puppeteer renderiza con setContent → base
// about:blank, las rutas relativas no cargan).
// ============================================================================
import { BOILER_EFFICIENCIES, calculateHybridization, resolveHybridInputs, HYBRID_METHODS, redondeaScop, normalizeClimateSeason, FC_ACS_TERCIARIO_W55, etaAcsExistente, acsExistenteEsTermoElectrico } from '../../calculator/logic/calculation.js';
import { buildInstalacionAddress, domicilioEmpresa, empresaInstaladora, empresasActuacion,
    notaDelegacionRite } from '../utils/docGenerators.js';
import { calcCifo } from './calcCifo.js';
import { hitosActuacion, hitosBoxHtml } from './hitosActuacion.js';
import { formatMarcas, formatModelos, formatSeries, countUnidades, tipoEquipoNuevo, tipoEquipoNuevoLabel, esTermoElectrico, datosAcumuladorDocumento, acsSerieDeclarada, EQUIPO_NUEVO } from './aerotermiaUnits.js';
import { resolveDacs, ACS_METHOD } from './demandaAcs.js';
import { ceeBaseDocumento, acsEnAlcance } from './ceeFases.js';
import {
    deriveTerciarioVars, esTerciario, esTer173,
    TER100_NOMBRE_ACTUACION, TER100_FICHA_COMPLETA,
    TER173_NOMBRE_ACTUACION, TER173_FICHA_COMPLETA,
} from './terciario.js';
// Quién firma el CIFO. FUENTE ÚNICA con los popups de envío: si la regla se
// duplicara, el popup anunciaría un firmante y el documento saldría con otro.
import { firmanteCifo, firmanteMemoriaRite, presConTecnicoRite } from './instaladorPendientes.js';
import { buildFontFaces } from './fuentesDoc.js';
// Vía FM: la inercia hidráulica (documento 3.c de la RES060_FM) va DENTRO del CIFO.
import { aplicaInerciaFm, inerciaFm } from './inerciaFm.js';
import { esNumeroFm, fichaOficialDeExpediente, fichaOficialFm } from './viaFm.js';

// Unidades terminales. Las tres primeras son de AGUA: la temperatura de impulsión
// es la que decide qué SCOP de la ficha se aplica (35/45/55 °C).
// SPLITS y CONDUCTOS son AIRE-AIRE (expedientes RES080, donde la actuación puede
// ser una bomba de calor aire-aire): no hay temperatura de impulsión de agua, la
// ficha da un único SCOP y no se interpola. Por eso `temp: null` + `aire: true`.
export const EMITTER_OPTIONS = [
    { value: 'suelo_radiante',          label: 'Suelo Radiante (35°C)',           temp: 35 },
    { value: 'radiadores_baja_temp',    label: 'Radiadores Baja Temperatura (45°C)', temp: 45 },
    { value: 'radiadores_convencionales', label: 'Radiadores Convencionales (55°C)', temp: 55 },
    { value: 'splits',                  label: 'Splits (aire-aire)',              temp: null, aire: true },
    { value: 'conductos',               label: 'Conductos (aire-aire)',           temp: null, aire: true },
];

// Emisores que NO son de agua: el SCOP de la ficha es único (no hay 35/55).
export function esEmisorAire(val) {
    return !!EMITTER_OPTIONS.find(o => o.value === val)?.aire;
}

export function getEmitterTemp(val) {
    if (val === 'suelo_radiante') return 35;
    if (val === 'radiadores_baja_temp') return 45;
    if (val === 'radiadores_convencionales') return 55;
    // Aire-aire: no aplica temperatura de impulsión. Se devuelve 35 para que el
    // lookup del SCOP no rompa (en aire-aire la ficha lleva el mismo SCOP en
    // ambas columnas), pero el texto del certificado usa `emitterScopContext`.
    return 35;
}

// Coletilla que acompaña al η_s en la justificación del SCOP de calefacción:
// en emisores de agua es la temperatura de impulsión; en aire-aire, la unidad terminal.
export function emitterScopContext(val) {
    if (esEmisorAire(val)) {
        const label = EMITTER_OPTIONS.find(o => o.value === val)?.label || 'aire-aire';
        return `, unidad terminal ${label.toLowerCase()}`;
    }
    return `, impulsión ${getEmitterTemp(val)}°C`;
}

export function formatDateSpanish(isoStr) {
    if (!isoStr) return '—';
    try {
        const d = new Date(isoStr + 'T00:00:00');
        if (isNaN(d.getTime())) return '—';
        return d.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' });
    } catch { return '—'; }
}

// La tipografía del documento vive en su propio módulo: la comparten el CIFO,
// el Convenio de Cesión y la propuesta (ver fuentesDoc.js).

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

    /* El recuadro de "Firma y sello" va ANCLADO al borde inferior de su hoja.
       El sello de la firma electrónica se estampa en coordenadas FIJAS de PDF
       (SIGN_BOXES.cifo_res060, y=926…1006px de los 1123 de la hoja), pero el
       recuadro DIBUJADO iba donde lo dejara el texto de encima: medido, flotaba
       entre y=907 (RES060, empresa de nombre corto) e y=923 (RES093 / TER100 /
       empresa de nombre largo), 16px de deriva contra una holgura de 12. Basta
       una línea más en la razón social o el domicilio del instalador para que el
       sello se salga del recuadro. Anclado, cae siempre en el mismo sitio.
       El separador .doc-spacer se come el hueco sobrante ANTES de que lo hagan
       los margin-top:auto (flex-grow reparte primero), así que el pie sigue
       abajo sin repartirse el espacio con el recuadro.
       Los 29px son la distancia exacta que sitúa el recuadro en y=922…1026,
       centrado sobre el sello: NO se tocan sin recalcular SIGN_BOXES. */
    .doc-spacer { flex: 1 1 auto; min-height: 0; }
    .doc-sign-bottom { margin-bottom: 29px; }
`;

// CSS de PANTALLA (preview del modal). El modal lo inyecta en un <style> aparte.
export function buildDocCss(appUrl) {
    return `
    ${buildFontFaces(appUrl)}
    ${DESIGN_SHARED}
    html, body { margin: 0; }
    .doc-wrap { background: #4a4a46; width: 794px; padding: 20px 0; margin: 0 auto; }
    .doc-page {
        width: 794px;
        min-height: 1123px;
        padding: 15mm 14mm 12mm;
        display: flex;
        flex-direction: column;
        page-break-after: always;
        margin: 0 auto 20px auto;
        box-shadow: 0 2px 18px rgba(20,20,19,.16);
        position: relative;
    }
    .doc-page:last-child { margin-bottom: 0; }
    @media print {
        .doc-wrap { background: #fff !important; padding: 0 !important; }
        .doc-page { margin: 0 !important; box-shadow: none !important; }
    }
`;
}

// CSS de IMPRESIÓN (el que viaja embebido en el HTML → Puppeteer).
export function buildPdfCss(appUrl) {
    return `
    ${buildFontFaces(appUrl)}
    ${DESIGN_SHARED}
    @page { size: 210mm 297mm; margin: 0; }
    html, body { margin: 0; padding: 0; background: #fff; }
    * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .doc-page {
        width: 210mm;
        min-height: 297mm;
        padding: 15mm 14mm 18mm;
        page-break-after: always;
        break-after: page;
        position: relative;
        display: flex;
        flex-direction: column;
    }
    .doc-page:last-child { page-break-after: auto; break-after: auto; }
    .doc-page > .doc-foot {
        position: absolute;
        left: 14mm;
        right: 14mm;
        bottom: 10mm;
        margin-top: 0;
    }
`;
}

// ============================================================================
// DERIVACIÓN — de (expediente, results) a todas las variables del PDF.
// Espejo EXACTO del bloque de derivación del modal, con UNA corrección de
// coherencia: la base de CEE cae a `cee_inicial` cuando `cee_final` no es válido
// (mismo criterio que calcResults en ExpedienteDetailView). Antes el modal leía
// SOLO cee_final, imprimiendo D_CAL/S = 0 en expedientes cuya demanda vive en el
// inicial (migrados o pre-CEE-final). Con esto ambos caminos salen coherentes.
// ============================================================================
export function deriveCifoData({ expediente, results }) {
    const exp = expediente || {};
    const op = exp.oportunidades || {};
    const opInputs = op.datos_calculo || {};
    const inst = exp.instalacion || {};
    const doc = exp.documentacion || {};
    const cee = exp.cee || {};
    const loc = exp.ubicacion || {};
    const cli = exp.clientes || exp.cliente || {};
    // Empresa instaladora del certificado: el instalador habilitado que firma si
    // el asignado no lo está (ver `empresaInstaladora`).
    const pres = empresaInstaladora(exp);
    // Las DOS empresas cuando quien ejecuta y factura no es quien firma ante
    // Industria. Con `delegado` en false son la misma y el apartado no cambia.
    const empresas = empresasActuacion(exp);

    const zoneStr = (op.datos_calculo?.zona || 'D3').toUpperCase();
    const zoneLabel = [
        'A3', 'A4', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3'
    ].includes(zoneStr) ? 'Cálido' : (zoneStr === 'E1' ? 'Medio' : 'Cálido');
    // Clima en el que se DECLARA el SCOP de calefacción. Si el equipo no publica el
    // cálido, la app cae al medio (el Anexo III lo admite siempre) y lo sella en
    // `scop_temporada`; imprimir entonces "Cálido" por la zona pondría ese SCOP al
    // lado de un clima en el que la ficha no lo da. Sin sello, lo de siempre: la
    // zona (así un CIFO ya emitido no cambia al regenerarse).
    const temporadaCal = inst.aerotermia_cal?.scop_temporada;
    const climaScopCal = temporadaCal
        ? ({ calido: 'Cálido', medio: 'Medio', frio: 'Frío' }[normalizeClimateSeason(temporadaCal)] || zoneLabel)
        : zoneLabel;
    // El ACS se declara en el MISMO clima que la calefacción (Fran, 21/10/2026,
    // 26RES060_122): no se dice que una máquina está en clima cálido y la otra en
    // medio. Con la temporada sellada manda ella; sin sello, la zona como siempre.
    const climaScopAcs = temporadaCal ? climaScopCal : zoneLabel;

    const numexpte = exp.numero_expediente || '';
    const facturasList = (doc.facturas || []).map(f => f.numero_factura).filter(Boolean).join(', ') || '—';

    const cifoDatesCert = calcCifo(doc);
    const fechaInicio = formatDateSpanish(cifoDatesCert.inicio || doc.fecha_inicio_cifo || doc.fecha_visita_cee_inicial);
    const fechaFin = formatDateSpanish(cifoDatesCert.fin || doc.fecha_fin_cifo || doc.fecha_firma_cee_final);
    // Las fechas que cuentan la obra, juntas: primera factura, inicio y fin, y las
    // visitas y firmas de los dos CEE. Fuente única con el popup donde se aclaran.
    const hitos = hitosActuacion(exp);

    // Ahorro AE_TOTAL. En TER100 se sustituye más abajo por la suma del desglose
    // (AE_C + AE_ACS + AE_CAP), para que el total del certificado no pueda diferir de
    // sus sumandos aunque el llamante pase un `results` desfasado.
    let savingsKwhDoc = results?.savingsKwh || 0;

    // CEE base: final si está cargado; si no, inicial. Fuente única en ceeFases.js
    // (la comparten la ficha RES, el panel económico y el aviso previo a generar).
    const { base: ceeFinal, hayFinal: ceeHayFinal, hayInicial: ceeHayInicial } = ceeBaseDocumento(cee);
    const dcalRaw = parseFloat(ceeFinal.demandaCalefaccion) || 0;
    const dcal = dcalRaw.toFixed(2).replace('.', ',');
    const sRaw = parseFloat(ceeFinal.superficieHabitable) || 0;
    const sStr = sRaw.toFixed(2).replace('.', ',');

    // Demanda de ACS: fuente única en logic/demandaAcs.js (xml del CEE · CTE · manual).
    // En modo 'xml' la cifra sale del CEE INICIAL (criterio del verificador: ver
    // `baseAcs`), NO del que manda para la calefacción y la superficie. Los dos
    // factores que imprime el párrafo de justificación se leen del resultado, no
    // de `ceeFinal`: si se cogieran de ahí, el documento enseñaría una multiplicación
    // cuyo producto no es el D_ACS que declara su propia tabla de variables.
    const acsResolved = resolveDacs(cee, ceeFinal);
    const acsMode = acsResolved.mode;
    const acsPorM2Str = acsResolved.dacsPorM2.toFixed(2).replace('.', ',');
    const acsSupStr = acsResolved.superficie.toFixed(2).replace('.', ',');
    // Se nombra la fase solo cuando el expediente tiene los DOS certificados: es
    // entonces cuando "el certificado" es ambiguo y quien revisa necesita saber
    // de cuál de los dos se ha copiado la cifra. Con uno solo, decirlo sobra.
    const acsFaseStr = (ceeHayFinal && ceeHayInicial && acsResolved.acsFase)
        ? ` ${acsResolved.acsFase === 'final' ? 'final' : 'inicial'}`
        : '';
    // Lo mismo para los litros/día: con los dos certificados cargados se dice de
    // cuál salen (el inicial, salvo que solo los declare el final).
    const litrosFaseStr = (ceeHayFinal && ceeHayInicial
        && ['inicial', 'final'].includes(acsResolved.litrosFase))
        ? ` ${acsResolved.litrosFase}`
        : '';
    const numRooms = parseInt(cee.num_rooms) || 4;
    const numPeople = acsResolved.personas;
    const litrosDiaAcs = acsResolved.litrosDia;
    const litrosDiaStr = litrosDiaAcs.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const dacsValue = acsResolved.value;
    const dacsStr = dacsValue.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    const instAddr = buildInstalacionAddress(exp);
    const locFullDir = instAddr.full || '—';
    const PROV_CCAA = {
        '04':'Andalucía','11':'Andalucía','14':'Andalucía','18':'Andalucía',
        '21':'Andalucía','23':'Andalucía','29':'Andalucía','41':'Andalucía',
        '22':'Aragón','44':'Aragón','50':'Aragón','33':'Asturias','07':'Islas Baleares',
        '35':'Canarias','38':'Canarias','39':'Cantabria','02':'Castilla-La Mancha',
        '13':'Castilla-La Mancha','16':'Castilla-La Mancha','19':'Castilla-La Mancha',
        '45':'Castilla-La Mancha','05':'Castilla y León','09':'Castilla y León',
        '24':'Castilla y León','34':'Castilla y León','37':'Castilla y León',
        '40':'Castilla y León','42':'Castilla y León','47':'Castilla y León',
        '49':'Castilla y León','08':'Cataluña','17':'Cataluña','25':'Cataluña',
        '43':'Cataluña','51':'Ceuta', '03':'Comunidad Valenciana','12':'Comunidad Valenciana',
        '46':'Comunidad Valenciana','06':'Extremadura','10':'Extremadura','15':'Galicia',
        '27':'Galicia','32':'Galicia','36':'Galicia','26':'La Rioja','28':'Comunidad de Madrid',
        '52':'Melilla','30':'Región de Murcia','31':'Navarra','01':'País Vasco','20':'País Vasco','48':'País Vasco',
    };

    const cp = instAddr.cp || opInputs.ccaa_cp || opInputs.cp || '';
    const provCode = cp ? String(cp).substring(0, 2).padStart(2, '0') : '';

    const locCA = (
        instAddr.ccaa ||
        (provCode ? PROV_CCAA[provCode] : '') ||
        '—'
    ).toUpperCase();
    const locRefCat = instAddr.refCatastral || '—';
    const locUtmX = inst.coord_x || loc.coord_x || opInputs.coordX || opInputs.coord_x || '—';
    const locUtmY = inst.coord_y || loc.coord_y || opInputs.coordY || opInputs.coord_y || '—';

    const cliNombre = (cli.nombre_razon_social || cli.nombre || '—') + (cli.apellidos ? ` ${cli.apellidos}` : '');
    const cliNif = cli.nif || cli.dni || '—';
    const cliDir = `${cli.direccion || ''}, ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})`;
    const cliTlf = cli.tlf || cli.telefono || opInputs?.phone || '—';

    const calExMarca = inst.caldera_antigua_cal?.marca || '—';
    const calExMod = inst.caldera_antigua_cal?.modelo || '—';
    const calExSerie = inst.caldera_antigua_cal?.numero_serie || '—';
    const boilerEffId = inst.caldera_antigua_cal?.rendimiento_id || 'default';
    const boilerEffEntry = BOILER_EFFICIENCIES.find(b => b.id === boilerEffId);

    const calExTipo = boilerEffEntry?.label || '—';
    const calExComb = calExTipo.split(',')[0] || '—';

    const etaBoiler = boilerEffEntry?.value || 0.92;
    const etaStr = etaBoiler.toFixed(2).replace('.', ',');

    // Equipo(s) nuevo(s) de calefacción. Puede haber varios en CASCADA: el modelo
    // se agrupa ("MODELO (×3)") para no repetir filas idénticas, pero los números
    // de serie se listan TODOS — cada equipo instalado debe quedar identificado.
    const calNuMarca = formatMarcas(inst.aerotermia_cal);
    const calNuMod = formatModelos(inst.aerotermia_cal);
    const calNuSerieEx = formatSeries(inst.aerotermia_cal);
    const calNuUds = countUnidades(inst.aerotermia_cal);
    const scopCalRaw = redondeaScop(inst.aerotermia_cal?.scop) || 0;
    const scopCalStr = scopCalRaw ? scopCalRaw.toFixed(2).replace('.', ',') : '—';

    // El ACS solo COMPUTA en la ficha si se actúa sobre él CON UNA BOMBA DE CALOR.
    // Un termo eléctrico (efecto Joule, rendimiento 1) no es actuación elegible:
    // queda fuera de la fórmula (D_ACS no suma) y se declara aparte, como
    // información de la instalación. Ver logic/aerotermiaUnits.js.
    const acsAero = inst.misma_aerotermia_acs ? inst.aerotermia_cal : inst.aerotermia_acs;
    const acsTermoDeclarado = esTermoElectrico(acsAero) || esTermoElectrico(inst.aerotermia_acs);
    const tieneAcs = acsEnAlcance(inst);
    // ACS EXISTENTE con un termo eléctrico (efecto Joule) propio: es otro aparato, así
    // que no hereda la marca ni el modelo de la caldera, y se rotula como lo que es —no
    // «Caldera eléctrica»—, con su η_ACS = 1,00 (CAE-1991, inexactitud nº 3 de Marwen).
    const acsExTermo = acsExistenteEsTermoElectrico(inst);
    const acsExMarca = inst.caldera_antigua_acs?.marca || (acsExTermo ? '—' : calExMarca);
    const acsExMod = inst.caldera_antigua_acs?.modelo || (acsExTermo ? '—' : calExMod);
    const acsExSerie = inst.caldera_antigua_acs?.numero_serie || inst.caldera_antigua_acs?.n_serie || '—';

    const acsEffId = inst.caldera_antigua_acs?.rendimiento_id || boilerEffId;
    const acsEffEntry = BOILER_EFFICIENCIES.find(b => b.id === acsEffId);
    const acsExTipo = acsExTermo ? 'Termo eléctrico (efecto Joule)' : (acsEffEntry?.label || calExTipo);
    const acsExComb = acsExTermo ? 'Electricidad' : (acsExTipo.split(',')[0] || '—');
    // η_ACS: el rendimiento del ACS existente (fuente única `etaAcsExistente`, la misma
    // que usa el cálculo del ahorro). `etaAcsPropio` = el ACS entra en la fórmula con un
    // rendimiento distinto del de la caldera, y entonces el certificado lo declara aparte.
    const etaAcsInfo = etaAcsExistente(inst, etaBoiler);
    const etaAcsStr = etaAcsInfo.value.toFixed(2).replace('.', ',');
    // En la vía FM los dos los pone el motor FM (`fmVars`, más abajo): su η_ACS sale
    // del Anexo II de la FM y solo cuando rinde más que la caldera (11/11/2026).
    const etaAcsPropio = tieneAcs && etaAcsInfo.propio && !esNumeroFm(numexpte);

    const acsEsAcumulador = tieneAcs && tipoEquipoNuevo(acsAero) === EQUIPO_NUEVO.ACUMULADOR;
    // El acumulador no es un equipo del catálogo: marca, modelo y nº de serie son
    // los del DEPÓSITO y se escriben a mano. Se imprimen si están; si no, el
    // certificado no los inventa (nº de serie → "No aplica", que es la casilla
    // oficial cuando el equipo no tiene serie propia). Ver aerotermiaUnits.js.
    // Un interacumulador EXISTENTE sin placa legible lleva «NO LEGIBLE» en lo que
    // falte, no una raya (Fran, 30/11/2026, 26RES060_253): `datosAcumuladorDocumento`.
    const acum = acsEsAcumulador ? datosAcumuladorDocumento(acsAero) : null;

    const acsNuMarca = acum ? (acum.marca || '—')
        : tieneAcs ? (inst.misma_aerotermia_acs ? calNuMarca : formatMarcas(inst.aerotermia_acs)) : '—';
    const acsNuMod = acum ? (acum.modelo || '—')
        : tieneAcs ? (inst.misma_aerotermia_acs ? calNuMod : formatModelos(inst.aerotermia_acs)) : '—';
    // ⚠️ La SERIE no la decide el flag: la decide el dato. Un conjunto BIBLOC es
    // UNA máquina del catálogo y DOS aparatos —la unidad exterior y la de dentro,
    // que es la que calienta el agua—, cada uno con su placa. Con
    // `misma_aerotermia_acs` en true esta fila imprimía la serie de la EXTERIOR
    // teniendo la buena guardada en el nodo de ACS (8 expedientes medidos; visto
    // en 26RES080_34). Ver `acsSerieDeclarada` en aerotermiaUnits.js.
    const acsNuSerieEx = acum ? (acum.serie || 'No aplica')
        : tieneAcs ? ((inst.misma_aerotermia_acs && !acsSerieDeclarada(inst))
            ? calNuSerieEx
            : formatSeries(inst.aerotermia_acs)) : '—';
    const acsNuUds = acum ? 1
        : tieneAcs ? (inst.misma_aerotermia_acs ? calNuUds : countUnidades(inst.aerotermia_acs)) : 0;
    const scopAcsRaw = tieneAcs ? (redondeaScop(inst.misma_aerotermia_acs ? inst.aerotermia_cal?.scop : inst.aerotermia_acs?.scop || 0) || 0) : 0;
    const scopAcsStr = tieneAcs ? (scopAcsRaw ? scopAcsRaw.toFixed(2).replace('.', ',') : '—') : 'no aplica';

    // Nunca es true a la vez que `tieneAcs` (un termo saca el ACS de la fórmula);
    // se conserva por claridad en las plantillas.
    const acsEsTermo = tieneAcs && esTermoElectrico(acsAero);
    const acsNuTipo = tieneAcs ? tipoEquipoNuevoLabel(acsAero) : '—';

    // ACS FUERA DEL ALCANCE CAE: el ACS no computa en la fórmula, pero la
    // producción de agua caliente sí cambia — un termo eléctrico. Se refleja como
    // información de la instalación, nunca como ahorro.
    const acsTermoFuera = acsTermoDeclarado ? (esTermoElectrico(inst.aerotermia_acs) ? inst.aerotermia_acs : acsAero) : null;
    const acsFueraMarca = acsTermoFuera ? (acsTermoFuera.marca || '—') : '—';
    const acsFueraMod = acsTermoFuera ? (acsTermoFuera.modelo || '—') : '—';
    const acsFueraSerie = acsTermoFuera ? (acsTermoFuera.numero_serie || '—') : '—';

    const empNombre = pres.razon_social || pres.nombre || '—';
    const empCif    = pres.cif || '—';
    const empDir    = pres.direccion || '—';
    const empCp     = pres.codigo_postal || '—';
    const empMun    = pres.municipio || '—';
    const empProv   = pres.provincia || '—';
    const empCargo  = pres.es_autonomo ? 'Trabajador autónomo' : 'Representante legal';
    const empEmail  = pres.email || '';
    // El TELÉFONO no se imprime en el CIFO (decisión 2026-09-09): el documento
    // identifica a la empresa por su razón social, CIF, domicilio y nº RITE, y a
    // la persona por el nombre de quien firma. Además, `pres.tlf` es en la
    // práctica el móvil de una persona concreta —en 67 de las 70 fichas es el
    // único teléfono que hay—, así que salía impreso en la carátula de todos los
    // CIFO el número del comercial de turno.
    // Quién firma como representante legal: por DEFECTO es la persona de contacto
    // (nombre_responsable/apellidos_responsable — ya era esto, sin cambios para
    // los partners ya rellenados) y SOLO si `representante_distinto` está marcado
    // se usa el representante legal aparte que declaró la ficha. Ver
    // "Persona de contacto vs. Representante legal" en PrescriptorDetailModal.jsx.
    const _firmante = firmanteCifo(pres);
    const empResponsable = _firmante.nombre || empNombre;
    const empResponsableDni = _firmante.dni || '';
    const empRite   = pres.numero_carnet_rite || '—';
    // Quién firma la MEMORIA RITE de la empresa habilitada: no siempre es quien
    // firma el CIFO (ahí manda el representante legal; aquí, quien está
    // habilitado ante Industria, que puede ser un técnico con su propio carné).
    // FUENTE ÚNICA con el popup de envío y con el microservicio de la memoria
    // (espejo en rite-generator/lib/supabase_client.py): si se duplicara, el
    // certificado nombraría a un técnico y la memoria saldría firmada por otro.
    // Con varios técnicos habilitados, el elegido para ESTE expediente (el mismo
    // que pone el backend en la memoria: `aplicarTecnicoRite`).
    const tecMemoria = firmanteMemoriaRite(presConTecnicoRite(pres, doc.memoria_rite_tecnico?.dni));
    const tecNombre  = tecMemoria.nombre || empNombre;
    // Solo se imprime el carné PERSONAL si consta y es distinto del nº de
    // empresa: en una ficha sin técnico declarado, `firmanteMemoriaRite` devuelve
    // el de empresa como carné (es el caso del autónomo) y repetir el mismo
    // número dos veces en la misma línea se lee como un error del documento.
    const tecCarnet  = tecMemoria.carnet && tecMemoria.carnet !== empRite ? tecMemoria.carnet : '';
    const ejeNombre = empresas.ejecutora.razon_social || empresas.ejecutora.nombre || '—';
    const ejeCif    = empresas.ejecutora.cif || empresas.ejecutora.nif || '—';
    const ejeDir    = domicilioEmpresa(empresas.ejecutora, ' ·') || '—';
    const emiLabel  = EMITTER_OPTIONS.find(o => o.value === inst.tipo_emisor)?.label || '—';
    const metodoCal = inst.aerotermia_cal?.metodo_scop || 'ficha';
    const metodoAcs = inst.aerotermia_acs?.metodo_scop || 'ficha';

    // ─── SECTOR TERCIARIO (TER100 · TER173) ───────────────────────────────────
    // La misma actuación que RES060/RES093 pero con el ahorro desglosado en tres
    // sumandos (calefacción · ACS · calentamiento de piscina) y con la calefacción
    // como alcance OPCIONAL. El desglose se toma de logic/terciario.js para que el
    // certificado y el panel económico impriman exactamente los mismos números.
    const isTerciario = esTerciario(exp);
    // TER173 es además una HIBRIDACIÓN: el ahorro va ponderado por el C_b.
    const isTer173 = esTer173(exp);
    // El alcance sobre calefacción solo es una pregunta en el terciario; en
    // RES060/RES093 la actuación ES el cambio de la caldera de calefacción.
    const tieneCalefaccion = !isTerciario || inst.cambio_calefaccion !== false;

    const piscinaObj = inst.piscina || {};
    const tienePiscina = isTerciario && piscinaObj.activa === true;
    const dcapRaw = tienePiscina ? (parseFloat(piscinaObj.demanda_kwh) || 0) : 0;
    const dcapStr = tienePiscina
        ? dcapRaw.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : 'no aplica';
    const scopPoolRaw = tienePiscina ? (redondeaScop(piscinaObj.scop) || 0) : 0;
    const scopPoolStr = tienePiscina ? (scopPoolRaw ? scopPoolRaw.toFixed(2).replace('.', ',') : '—') : 'no aplica';
    const pisEquipo = piscinaObj.equipo || {};
    const pisNuMarca = pisEquipo.marca || '—';
    const pisNuMod = pisEquipo.modelo || '—';
    const pisNuSerie = pisEquipo.numero_serie || '—';

    // Desglose AE_C / AE_ACS / AE_CAP (solo TER100). El AE_TOTAL se recalcula aquí a
    // partir del MISMO desglose en vez de usar el `results.savingsKwh` que llega por
    // parámetro: si el llamante pasara un ahorro desfasado, el certificado saldría
    // con un total que no es la suma de sus tres sumandos — justo lo que el
    // verificador comprueba primero.
    let aeCalStr = '—', aeAcsStr = '—', aeCapStr = '—', terciarioSavingsKwh = null;
    // Suma cruda de los tres sumandos, ANTES de ponderar por el C_b. Solo se imprime
    // en TER173, donde el total no coincide con la suma de lo que se ve.
    let aeSinCbStr = '—';
    // TER173 sin datos de hibridación: el C_b se queda en 1 y el ahorro sale como si
    // la caldera se hubiera retirado. Lo comprueba la validación del backend, que lo
    // trata como bloqueante — la cifra que produce es más alta que la real.
    let cbIncompleto = false;
    if (isTerciario) {
        const ter = deriveTerciarioVars(exp);
        const fmt = (v) => Math.round(v || 0).toLocaleString('es-ES');
        aeCalStr = tieneCalefaccion ? fmt(ter.savings.aeCal) : 'no aplica';
        aeAcsStr = tieneAcs ? fmt(ter.savings.aeAcs) : 'no aplica';
        aeCapStr = tienePiscina ? fmt(ter.savings.aeCap) : 'no aplica';
        aeSinCbStr = fmt(ter.savingsSinCb);
        terciarioSavingsKwh = ter.savingsKwh;
        cbIncompleto = !!ter.cbIncompleto;
        savingsKwhDoc = ter.savingsKwh;
    }

    // ─── VÍA DEL FACTOR MULTIPLICADOR (26RES060FM_N · 26RES093FM_N) ────────────
    // El certificado sale como SU ficha FM (BOE-A-2026-23367): código y título, la
    // fórmula con f_M, sus anexos y sus variables. La cifra NO se calcula aquí: es
    // `results.res060fc` (calculateRes060FM con las variables reales, la de la
    // pestaña Económico y el Convenio FM; en el backend, `fmExpediente.js`). Sin
    // ella el CIFO no se puede generar (`fm.bloqueos`) y el ahorro no se imprime:
    // nunca un código FM con la cifra de la ficha vigente. Los 26RES080FM_N van por
    // el Certificado RES080 (res080Doc.js), no por aquí.
    const fm = esNumeroFm(numexpte) && !/RES080FM_/i.test(numexpte)
        ? derivaFm({ exp, fmRes: results?.res060fc || null, tieneAcs, temporadaCal, zoneStr, climaScopCal, etaApp: etaBoiler })
        : null;
    if (fm) savingsKwhDoc = fm.res ? fm.res.cae : 0;

    const aeKwh = Math.round(savingsKwhDoc).toLocaleString('es-ES');
    const aeKwhVal = savingsKwhDoc ? Math.round(savingsKwhDoc).toLocaleString('es-ES') : '—';
    const beneficioStr = Math.round(savingsKwhDoc * (results?.price_kwh || 0.10)).toLocaleString('es-ES');

    // Hibridación en paralelo: RES093 (residencial) y TER173 (terciario). Las dos
    // ponderan el ahorro con el C_b de la misma tabla y desarrollan el mismo
    // apartado del certificado; lo único que cambia es de qué ficha es la tabla.
    const isHybrid = numexpte.includes('RES093') || isTer173;
    // Anexo donde vive la tabla del C_b: III en la RES093, IV en la TER173.
    const cbAnexo = isTer173 ? 'IV' : 'III';
    let cbStr = '—', pDesignKwStr = '—', coveragePct = 0, coveragePctStr = '—';
    let thZone = 0, pbdcKw = 0, pbdcKwStr = '—', demandaAnualKwhStr = '—', appliedCovStr = '—';
    // Método de cálculo de la cobertura: 'demanda' (P_diseño) o 'caldera' (P nominal caldera).
    let hybridMethod = HYBRID_METHODS.DEMANDA, pCalderaKwStr = '—', refPowerKwStr = '—';
    // Horas anuales equivalentes en modo activo (H_HE) y comprobación de coherencia
    // de la carga de diseño en potencia específica (W/m²).
    let pDesignWStr = '—', pEspecificaStr = '—', pEspecificaNum = 0;
    // Temporada de referencia del SCOP aplicado: manda sobre las horas equivalentes.
    let climateSeason = 'medio';
    if (isHybrid) {
        const demandaAnual = dcalRaw * sRaw;
        const hybridIn = resolveHybridInputs(inst, opInputs, op.datos_calculo?.zona);
        // Vía FM: si su SCOP de calefacción pasó al clima CÁLIDO de la zona
        // (climaFm.js), las horas del C_b son también las cálidas — las mismas con
        // las que el motor FM ha sacado su C_b.
        if (fm?.climaAjustado) hybridIn.climateSeason = 'calido';
        hybridMethod = hybridIn.method;
        pbdcKw = hybridIn.heatPumpPower;
        const hybridData = calculateHybridization({ demandAnnual: demandaAnual, zone: zoneStr, ...hybridIn });
        cbStr = hybridData?.cb != null ? ((hybridData.cb * 100).toFixed(2).replace('.', ',') + '%') : '—';
        const pDesignRaw = hybridData?.pDesign || 0;
        pDesignKwStr = pDesignRaw.toFixed(2).replace('.', ',');
        pCalderaKwStr = (hybridData?.boilerPower || 0).toFixed(2).replace('.', ',');
        // Denominador realmente aplicado en la cobertura (P_diseño o P_caldera).
        const refPowerRaw = hybridData?.refPower || 0;
        refPowerKwStr = refPowerRaw.toFixed(2).replace('.', ',');
        const rawCoveragePct = refPowerRaw > 0 ? (pbdcKw / refPowerRaw) * 100 : 0;
        coveragePct = rawCoveragePct;
        coveragePctStr = rawCoveragePct.toFixed(0);
        thZone = hybridData?.hHE || 0;
        climateSeason = hybridData?.climateSeason || climateSeason;
        pbdcKwStr = pbdcKw.toFixed(2).replace('.', ',');
        demandaAnualKwhStr = demandaAnual.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        appliedCovStr = (coveragePct >= 95 ? 95 : coveragePct).toFixed(0);
        pDesignWStr = Math.round(pDesignRaw * 1000).toLocaleString('es-ES');
        pEspecificaNum = sRaw > 0 ? (pDesignRaw * 1000) / sRaw : 0;
        pEspecificaStr = pEspecificaNum > 0 ? pEspecificaNum.toFixed(1).replace('.', ',') : '—';
        // Vía FM: el C_b es el de la tabla del Anexo V de SU ficha (en tanto por uno,
        // con tres decimales) y la cobertura, la que ha entrado en ella: sin el tope
        // del 95 % de la vigente («100 % o superior» → 1).
        if (fm?.res?.hibridacion) {
            cbStr = fm.cbStr;
            if (fm.res.cobertura != null) appliedCovStr = (fm.res.cobertura * 100).toFixed(0);
            // Si el C_b del motor salió de otra cobertura que la de esta página, el
            // certificado se contradiría: lo para la validación.
            const covPagina = refPowerRaw > 0 ? Math.min(1, parseFloat((pbdcKw / refPowerRaw).toFixed(2))) : null;
            if (fm.res.cobertura != null && covPagina != null && Math.abs(covPagina - fm.res.cobertura) > 0.0001) {
                fm.bloqueos.push(`La cobertura de la página del C_b (${(covPagina * 100).toFixed(0)} %) no es la del cálculo FM (${(fm.res.cobertura * 100).toFixed(0)} %): revisa las potencias de la bomba y de la caldera, y la demanda del CEE.`);
            }
        }
    }

    // Vía FM: las variables que imprime el certificado son las de la fórmula FM (las
    // mismas que han dado la cifra), no las de la vigente.
    const fmVars = fm?.res ? {
        dcal: fm.dcalStr, sStr: fm.sStr, dacsStr: fm.dacsStr, etaStr: fm.etaStr,
        // El η del término del ACS: el del motor FM (el del ACS existente si rinde más).
        etaAcsStr: fm.etaAcsStr, etaAcsPropio: tieneAcs && fm.etaAcsPropio,
        scopCalStr: fm.scopBStr, scopCalRaw: fm.res.scopHeating,
        scopAcsStr: tieneAcs ? fm.scopDStr : scopAcsStr, scopAcsRaw: tieneAcs ? fm.res.scopAcs : scopAcsRaw,
        climaScopCal: fm.climaScopCal,
    } : {};

    return {
        // objetos crudos usados directamente en el HTML
        inst, cli, ceeFinal,
        // identificación / cabecera
        isHybrid, isTerciario, isTer173, cbAnexo, cbIncompleto, numexpte, zoneStr, zoneLabel, climaScopCal, climaScopAcs,
        // variables de la fórmula
        dcal, dcalRaw, sStr, sRaw, dacsStr, acsMode, numRooms, numPeople, litrosDiaStr,
        acsPorM2Str, acsSupStr, acsFaseStr, litrosFaseStr,
        etaStr, scopCalStr, scopCalRaw, scopAcsStr, scopAcsRaw,
        aeKwh, aeKwhVal, beneficioStr, savingsKwhDoc, terciarioSavingsKwh,
        // localización / propietario
        locCA, locFullDir, locRefCat, locUtmX, locUtmY, facturasList,
        cliNombre, cliDir, cliNif, cliTlf,
        fechaInicio, fechaFin,
        // calefacción
        tieneCalefaccion,
        calExTipo, calExMarca, calExMod, calExComb, calExSerie,
        calNuMarca, calNuMod, calNuSerieEx, calNuUds,
        // piscina (TER100)
        tienePiscina, dcapRaw, dcapStr, scopPoolRaw, scopPoolStr,
        pisNuMarca, pisNuMod, pisNuSerie,
        // desglose del ahorro (terciario)
        aeCalStr, aeAcsStr, aeCapStr, aeSinCbStr,
        // ACS
        tieneAcs, acsExTipo, acsExMarca, acsExMod, acsExComb, acsExSerie, etaAcsStr, etaAcsPropio,
        acsEsAcumulador, acsEsTermo, acsNuTipo, acsNuMarca, acsNuMod, acsNuSerieEx, acsNuUds,
        acsTermoFuera, acsFueraMarca, acsFueraMod, acsFueraSerie,
        // método SCOP / emisor
        metodoCal, metodoAcs, emiLabel,
        // empresa instaladora
        empNombre, empCif, empDir, empCp, empMun, empProv, empCargo, empEmail, empResponsable, empResponsableDni,
        empRite, empresas, ejeNombre, ejeCif, ejeDir, tecNombre, tecCarnet,
        // hibridación (RES093)
        cbStr, pDesignKwStr, coveragePct, coveragePctStr, thZone, pbdcKw, pbdcKwStr, demandaAnualKwhStr, appliedCovStr,
        hybridMethod, pCalderaKwStr, refPowerKwStr, pDesignWStr, pEspecificaStr, pEspecificaNum, climateSeason,
        // hitos de la actuación (fechas + aclaración)
        hitos,
        // vía FM (RES060_FM): la inercia hidráulica, en hoja propia. null fuera de la vía.
        // El mínimo del fabricante sale del CATÁLOGO (`results.inerciaCatalogo`: las
        // filas de `aerotermia` de las unidades), con su fuente: ver inerciaFm.js.
        fmInercia: aplicaInerciaFm(numexpte) ? inerciaFm(inst, results?.inerciaCatalogo || null) : null,
        // vía FM (RES060_FM / RES09x_FM): la ficha, sus variables y lo que impide
        // generar el certificado. null fuera de la vía. `fmVars` sustituye las
        // variables de la fórmula por las FM.
        fm,
        // D_cal y S del CEE tal cual: las del Q_H de la página del C_b. En la vía FM la
        // D_cal de la fórmula puede ir recortada por el tope del Anexo IV, que no
        // cambia la carga de diseño de la vivienda.
        dcalCeeStr: dcal, sCeeStr: sStr,
        ...fmVars,
    };
}

// ============================================================================
// VÍA FM — lo que el CIFO necesita de `calculateRes060FM` (results.res060fc),
// formateado, y lo que impide generarlo. La cuenta no se rehace: se lee.
// ============================================================================
const nEs = (v, d = 2) => (Number(v) || 0).toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
const nEsMax = (v, d = 2) => (Number(v) || 0).toLocaleString('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: d });

/** La Resolución que publica las fichas FM, como se cita en el certificado. */
export const FM_RESOLUCION_CITA = 'Resolución de 3 de noviembre de 2026 de la Dirección General de Planificación y Coordinación Energética (BOE núm. 278, de 7 de noviembre de 2026; BOE-A-2026-23367)';

function derivaFm({ exp, fmRes, tieneAcs, temporadaCal, zoneStr, climaScopCal, etaApp }) {
    const oficial = fichaOficialDeExpediente(exp) || fichaOficialFm({});
    const esHibNum = /RES093FM_/i.test(String(exp.numero_expediente || ''));
    const r = fmRes;
    const bloqueos = [];
    const avisos = [];
    const out = {
        codigo: oficial.codigo,
        titulo: oficial.titulo,
        // RES060_FM y RES09x_FM numeran los métodos del SCOP en distinto orden (Anexo I).
        esHib: esHibNum,
        ordenEta: esHibNum ? '3.º' : '2.º',
        ordenCop: esHibNum ? '2.º' : '3.º',
        vulnerable: /-S$/.test(oficial.codigo),
        // La caldera NO se retira (`via_fm.caldera_retirada === false`): queda en
        // preinstalación y la ficha pide el doc. 3.b, que el instalador declara en la
        // hoja «Declaraciones de la empresa instaladora» (Fran, 05/12/2026). Sin decir
        // (null) no se declara nada: el panel «Vía FM» lo pregunta.
        calderaQueda: !esHibNum && exp.documentacion?.via_fm?.caldera_retirada === false,
        // Doc. 9 (boletín de BT): sin aumento de potencia declarado (`bt_aplica !== true`),
        // el instalador declara en el CIFO que la vivienda no requiere modificar la
        // instalación eléctrica y que no hace falta boletín (Fran, 05/12/2026: «en la
        // mayoría de viviendas unifamiliares las secciones lo permiten»). Con `true`, el
        // boletín se pide como documento (utils/viaFm.js).
        btDeclara: !esHibNum && exp.documentacion?.via_fm?.bt_aplica !== true,
        res: r,
        bloqueos,
        avisos,
    };
    if (!r) {
        bloqueos.push('No se ha podido calcular el ahorro por la vía del factor multiplicador (falta el CEE con su demanda de calefacción y su superficie). Sin esa cifra el certificado FM no se genera.');
        return out;
    }
    const climaAjustado = !!r.climaFm?.ajustado;
    Object.assign(out, {
        dcalStr: nEs(r.dcal), dcalBrutaStr: nEs(r.dcalBruta), dcalRefStr: nEsMax(r.dcalRef, 1), dcalTopeStr: nEsMax(r.dcalTope, 1),
        sStr: nEs(r.superficie), dacsStr: nEs(r.dacs), dAcsEspStr: String(r.dAcsEspecifica),
        etaStr: nEs(r.eta), etaCambia: Math.abs((Number(r.eta) || 0) - (Number(etaApp) || 0)) > 0.0001,
        etaAcsStr: nEs(r.etaAcs ?? r.eta), etaAcsPropio: !!r.etaAcsPropio,
        scopBStr: nEs(r.scopHeating), scopDStr: nEs(r.scopAcs),
        cbStr: nEs(r.cb, 3), fmStr: nEsMax(r.fm, 2),
        aesStr: nEs(r.aes, 0), caeStr: Math.round(r.cae).toLocaleString('es-ES'),
        climaAjustado,
        // Clima del SCOP de calefacción: por la FM, el de la ZONA cuando se ha pasado a él.
        climaScopCal: climaAjustado ? 'Cálido' : climaScopCal,
        scopDeStr: climaAjustado ? nEs(r.climaFm.de) : null,
        // La potencia frente a la carga de diseño (la misma cuenta que el aviso de
        // abajo): solo se IMPRIME en el 3.b cuando la bomba llega.
        potenciaCubre: !!r.potencia && !r.potencia.noCubre,
        bombaKwStr: r.potencia ? nEsMax(r.potencia.bombaKw, 1) : null,
        disenoKwStr: r.potencia ? nEsMax(r.potencia.disenoKw, 1) : null,
        horasStr: r.potencia ? Number(r.potencia.horas || 0).toLocaleString('es-ES') : null,
    });

    // ── Lo que impide generarlo ──
    for (const a of r.avisos || []) if (a.tono === 'bloquea') bloqueos.push(a.texto);
    const base = (c) => String(c || '').replace(/-S$/, '');
    if (base(r.ficha) !== base(oficial.codigo)) {
        bloqueos.push(`El número del expediente es de la ficha ${oficial.codigo}, pero el cálculo FM ha salido por la ${r.ficha} (${r.hibridacion ? 'con' : 'sin'} hibridación). Corrige la hibridación de la instalación o el número antes de generar el certificado.`);
    }
    if (out.vulnerable !== /-S$/.test(r.ficha)) {
        bloqueos.push(`La ficha es la ${oficial.codigo}, pero la cifra FM está calculada ${out.vulnerable ? 'sin' : 'con'} el × 1,5 del consumidor vulnerable.`);
    }
    if (r.dcalFuente === 'simulacion' || r.dcalFuente == null) {
        bloqueos.push('La D_cal tiene que ser la del CEE posterior a la actuación (Anexo IV de la ficha FM): carga el CEE final con su demanda de calefacción.');
    }
    if (!tieneAcs || !r.conAcs || r.acsSupuesto || r.acsSinScop) {
        bloqueos.push('La ficha FM exige que la bomba de calor dé también el ACS (apartado 1), y aquí el ACS no va con la bomba: con el certificado no se puede declarar una D_ACS de una instalación que no existe. Añade el ACS a la instalación (equipo y SCOP_dhw).');
    }
    if (r.climaFm?.sinCalido) {
        bloqueos.push(`Por la FM el SCOP de calefacción tiene que ser el de la zona ${zoneStr} (clima cálido, Anexo I de la ficha) y el catálogo no trae el SCOP cálido de este equipo: da de alta el SCOP cálido del fabricante (o vuelve la hibridación al clima de la zona) antes de generar el certificado.`);
    }
    if (!(r.cae > 0)) bloqueos.push('El ahorro por la vía FM sale a 0: no hay nada que certificar.');
    if (r.etaPorDefecto) bloqueos.push('El rendimiento de la caldera está «por defecto»: el certificado FM tiene que citar su fila del Anexo II de la ficha (combustible, antigüedad y tipo). Elígela en la instalación.');

    // ── Lo que hay que mirar (no impide generarlo) ──
    if (r.dcalFuente === 'cee_inicial') {
        avisos.push('La D_cal y la superficie son las del CEE INICIAL: la ficha FM pide las del CEE posterior (registrado). Si el final ya está, cárgalo.');
    }
    // Solo con la caldera en preinstalación: retirada, la ficha no pide el doc. 3.b.
    if (r.potencia?.noCubre && r.potencia.calderaQueda) {
        avisos.push(`La bomba (${nEsMax(r.potencia.bombaKw, 1)} kW) no llega a la carga de diseño que sale de la D_cal (${nEsMax(r.potencia.disenoKw, 1)} kW con ${r.potencia.horas} h) y la caldera se QUEDA en preinstalación: el instalador tiene que justificar la cobertura íntegra a la temperatura de proyecto (doc. 3.b); si no se puede, es una hibridación (${r.potencia.ficha}).`);
    }
    const temp = String(temporadaCal || '').toLowerCase();
    if (!climaAjustado && temp.startsWith('medio') && String(zoneStr).toUpperCase() !== 'E1') {
        avisos.push(`El SCOP de calefacción declarado es el de clima MEDIO (el fabricante no publica el cálido) y la zona ${zoneStr} es cálida para la ficha FM (Anexo I). Es conservador en una sustitución, pero la ficha FM no repite el «al menos medio» de la vigente.`);
    }
    // ACS con INTERACUMULADOR → SCOP_dhw por el COP (criterio del verificador, Marwen,
    // 30/11/2026: «si se hace con un interacumulador, se debe calcular con el COP; con
    // un aerotermo, con el SCOP»). El tipo «Acumulador» de la instalación ya va por el
    // COP (`metodo_scop: 'independiente'`). Lo que se escapa es la MISMA bomba de
    // calefacción declarada como equipo de ACS con el SCOP_dhw de su ficha: eso solo
    // vale si el depósito viene EN CONJUNTO con ella, y el expediente no lo sabe. Con
    // «Dep. Conjunto (Anexo IV)» ya está DECLARADO que viene en conjunto: no se avisa.
    const instFm = exp.instalacion || {};
    const acsNodo = instFm.aerotermia_acs || {};
    const metodoAcsFm = acsNodo.metodo_scop || 'ficha';
    // `tipoEquipoNuevo` compara en minúsculas: en BD el valor es 'ACUMULADOR'
    // (normalizeData), y el === contra el literal se lo saltaba.
    const acsEsAcumulador = acsNodo.es_acumulador === true || tipoEquipoNuevo(acsNodo) === EQUIPO_NUEVO.ACUMULADOR;
    const acsMismaBomba = instFm.misma_aerotermia_acs === true
        || (!!acsNodo.aerotermia_db_id && acsNodo.aerotermia_db_id === instFm.aerotermia_cal?.aerotermia_db_id);
    if (tieneAcs && !acsEsAcumulador && acsMismaBomba && metodoAcsFm === 'ficha') {
        avisos.push(`El ACS lo da la misma bomba de calefacción y su SCOP_dhw va por la ficha del fabricante. Si el depósito es un INTERACUMULADOR que no viene en conjunto con la bomba, por la FM va por el COP (COP_nominal × FP × FC, ${out.ordenCop} del Anexo I de la ficha; criterio del verificador del 30/11/2026): en Instalación → ACS elige «Acumulador» o el método «Dep. Independiente». Si viene en conjunto, está bien así.`);
    }
    // La tipología la DECLARA el instalador (punto 1, que la app genera con la de la
    // pestaña «Vía FM»); el f_M sale de la de la simulación. Si no son la misma, dos
    // papeles del expediente se contradicen.
    const tipDecl = exp.documentacion?.via_fm?.tipologia;
    if (tipDecl && tipDecl !== r.clase) {
        bloqueos.push(`La tipología declarada en la pestaña «Vía FM» (${tipDecl}) no es la de la simulación con la que se calcula el f_M (${r.tipologiaLabel}, f_M = ${nEsMax(r.fm)}): corrige una de las dos.`);
    }
    return out;
}

// ============================================================================
// buildCifoHtml — devuelve el documento HTML completo (<!DOCTYPE …>) con el CSS
// de impresión embebido. Copia fiel del buildHtml del modal; las variables de
// scope ahora vienen de `data` (deriveCifoData). `attachments` es la lista de
// slots de anexos (FT cal/acs, extras) con { id, label, file:{ driveId, previewPages } }.
// ============================================================================
// ============================================================================
// EL SCOP_dhw POR EL ANEXO VI, Y LA PLACA QUE LO JUSTIFICA
// ----------------------------------------------------------------------------
// FUENTE ÚNICA de las TRES superficies que lo imprimen: el CIFO, el Certificado
// RES080 y la vista previa de su modal. Es el mismo cálculo y el mismo
// justificante, y tres copias divergirían justo donde el verificador compara.
//
// POR QUÉ LLEVA UNA FOTO: aquí el certificado declara SCOP_dhw = COP · F_c, y el
// COP a A7/W55 NO lo publican todas las fichas técnicas — está en la PLACA DE
// CARACTERÍSTICAS del equipo. Sin enseñarla, el verificador ve un COP que no
// encuentra en la documentación aportada y abre una inexactitud (medido el
// 16/09/2026: «El valor de SCOPdhw utilizado en el cálculo no coincide con el
// indicado en la documentación técnica aportada»).
//
// La foto sale de `services/placaScopAcs.js`, que la coge de Drive del apartado
// «la pegatina de la máquina de fuera»: no se vuelve a subir.
// ============================================================================

/**
 * LA FOTO DE LA PLACA, ENCUADRADA
 * ---------------------------------------------------------------------------
 * El recorte viaja como RECUADRO (`{x,y,w,h}` en % de la foto, más `ar`, su
 * relación de aspecto) y se aplica aquí con una caja `overflow:hidden` y la
 * imagen desplazada dentro. No se tocan los píxeles: el original sigue en Drive,
 * el recorte se deshace, y el anexo conserva toda la resolución del trozo que
 * interesa — que es el número que el verificador va a leer.
 *
 * Todo el cálculo va en PÍXELES y no en porcentajes: un `top` en % se resuelve
 * contra la ALTURA DE LA CAJA, no contra la de la imagen, y ahí el encuadre se
 * descoloca. Con px es la misma cuenta en el navegador y en Puppeteer.
 *
 * @param {object}  o
 * @param {string}  o.src       data URI de la foto completa
 * @param {object}  o.recorte   {x,y,w,h,ar} o null
 * @param {number}  o.ancho     ancho de la caja, en px
 * @param {number}  o.maxAlto   alto máximo (la hoja del PDF es FIJA)
 * @param {string}  o.estilo    borde/redondeo de la caja
 */
export function placaImgHtml({ src, recorte, ancho, maxAlto, estilo = '' }) {
    const alt = 'Placa de características de la unidad exterior';
    if (!recorte) {
        // Sin recorte, la imagen manda su propia proporción y se acota por alto.
        return `<img src="${src}" alt="${alt}" style="max-width:${ancho}px;max-height:${maxAlto}px;display:block;margin:0 auto;${estilo}">`;
    }
    const { x, y, w, h, ar } = recorte;
    let A = ancho;                        // ancho de la ventana de recorte
    let imgW = A * (100 / w);             // la foto completa, a esa escala
    let imgH = imgW / ar;
    let boxH = imgH * (h / 100);
    if (boxH > maxAlto) {                 // no cabe de alto: se reduce todo por igual
        const k = maxAlto / boxH;
        A *= k; imgW *= k; imgH *= k; boxH = maxAlto;
    }
    const left = -imgW * (x / 100);
    const top = -imgH * (y / 100);
    const px = (v) => `${Math.round(v * 100) / 100}px`;
    return `<div style="width:${px(A)};height:${px(boxH)};overflow:hidden;position:relative;margin:0 auto;${estilo}">`
        + `<img src="${src}" alt="${alt}" style="position:absolute;left:${px(left)};top:${px(top)};width:${px(imgW)};height:${px(imgH)};max-width:none;">`
        + `</div>`;
}

/**
 * El η_wh que se imprime junto a un SCOP_dhw de CONJUNTO (Anexo IV: SCOP = 2,5 · η_wh).
 *
 * El expediente guarda el SCOP, no el η, y el certificado lo sacaba dividiendo:
 * 3,48 / 2,5 = 139,2 %, una cifra que no está en el EPREL (publica el η_wh en %
 * ENTERO: 139) y que el recuadro atribuye a la Ficha EPREL (26RES060_144,
 * 09/10/2026). Entre dos SCOP de dos decimales solo cabe UN η entero (va de 0,025
 * en 0,025), así que, si ese entero redondea EXACTAMENTE al SCOP guardado, es el del
 * EPREL y se imprime él, con el producto sin redondear cuando difiere
 * (2,5 · 139 % = 3,475 → 3,48). Si no casa —un SCOP tecleado que no sale de ningún
 * η entero— se imprime la división de siempre: no se inventa un η que no consta.
 *
 * FUENTE ÚNICA del CIFO, del Certificado RES080 y de su modal.
 *
 * @returns {{ etaStr: string, calculo: string }} el η sin el «%» y el lado derecho
 *          del «Cálculo: SCOP_dhw = …» (también sin el «→ SCOP en ACS»).
 */
export function etaWhAnexoIv(scopAcsRaw) {
    const scop = redondeaScop(scopAcsRaw);
    if (!Number.isFinite(scop) || scop <= 0) return { etaStr: '—', calculo: '2,5 · —' };
    const division = (scop / 2.5 * 100).toFixed(1).replace('.', ',');
    const deDivision = { etaStr: division, calculo: `2,5 · ${division}%` };
    const eta = Math.round(scop / 2.5 * 100);
    // En milésimas y como entero (eta · 25), para no arrastrar decimales binarios.
    const producto = Number(`${eta * 25}e-3`);
    if (redondeaScop(producto) !== scop) return deDivision;
    const etaStr = String(eta);
    const exacto = producto === scop ? '' : ` = ${String(producto).replace('.', ',')}`;
    return { etaStr, calculo: `2,5 · ${etaStr}%${exacto}` };
}

/** Factor de corrección por zona climática del Anexo VI. */
export const FC_ZONA_ACS = { A3: 1.246, A4: 1.251, B3: 1.223, B4: 1.228, C1: 1.154, C2: 1.165, C3: 1.175, C4: 1.181, D1: 1.093, D2: 1.103, D3: 1.113, E1: 1.056 };

/**
 * El recuadro «Cálculo del SCOP en ACS» del Anexo VI. Con `placaSrc` va a DOS
 * columnas y la foto queda al lado del número que justifica.
 */
export function scopAcsAnexoViHtml({ zoneStr, zoneLabel, scopAcsRaw, scopAcsStr, acsFtUrl, anexoRef, placaSrc = null, placaRecorte = null, fmCop = false, terciario = false }) {
    // TERCIARIO (TER100 Anexo IV Caso 3 · TER173 Anexo II): acumulación a 60 °C y
    // sin COP a A7/W65 → COP A7/W55 × 0,9, factor ÚNICO (no depende de la zona).
    // Mismo número que `fcAcsIndependiente` en calculation.js, que es quien calcula.
    const fc = terciario ? FC_ACS_TERCIARIO_W55 : (FC_ZONA_ACS[zoneStr] ?? FC_ZONA_ACS.D3);
    const fcStr = fc.toFixed(3).replace('.', ',');
    const fcDonde = terciario
        ? 'factor único para el COP a A7/W55 (acumulación a 60 °C)'
        : `factor de corrección para la zona climática ${zoneStr} (clima ${String(zoneLabel).toLowerCase()})`;
    const fcValor = terciario ? 'factor único, COP A7/W55' : `para zona climática ${zoneStr}`;
    const copCalc = (scopAcsRaw / fc).toFixed(2).replace('.', ',');
    // Vía FM: el Anexo I de las fichas FM escribe la misma cuenta como
    // SCOP = COP_nominal × FP × FC. Su FP de «Energía Aerotérmica, ACS» es, zona a
    // zona, el F_c del Anexo VI de la vigente (A7/W55, acumulación a 50 °C), y su FC
    // —el de la temperatura de condensación— vale 1,00 con el COP a 55 °C y
    // condensación a 55 °C. El número no cambia; cambian los nombres y la cita.
    if (fmCop) {
        const aside = placaSrc ? `
                    <figure style="flex:none;width:208px;margin:0;">
                        ${placaImgHtml({ src: placaSrc, recorte: placaRecorte, ancho: 208, maxAlto: 290, estilo: 'border:1px solid #E9E9E1;border-radius:12px;' })}
                        <figcaption style="margin-top:5px;font-size:9.5px;line-height:1.35;color:#8a8a80;text-align:center;">Placa de la unidad exterior. Se amplía en el anexo.</figcaption>
                    </figure>` : '';
        const ftLinkFm = acsFtUrl ? `<li style="margin-top:3px;">Ficha técnica: <a href="${acsFtUrl}" style="color:#0000EE;text-decoration:underline;">Acceder a la ficha técnica del fabricante</a></li>` : '';
        return `
                <div style="margin-top:12px;padding:16px 20px;border:1px solid #E9E9E1;border-radius:16px;font-size:12.5px;line-height:1.5;color:#4a4a44;display:flex;gap:18px;align-items:flex-start;">
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:800;font-size:13px;text-transform:uppercase;color:#1A1A1A;margin-bottom:8px;">Cálculo del SCOP en ACS</div>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Fórmula aplicada</div>
                    <p style="margin:0 0 6px;">Según el ${anexoRef}, para la zona climática ${zoneStr}:</p>
                    <div style="text-align:center;font-weight:800;font-size:15px;background:#FBF6EE;border-radius:10px;padding:8px;margin:10px 0;color:#1A1A1A;">SCOP<sub>dhw</sub> = COP<sub>nominal</sub> × FP × FC</div>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Donde</div>
                    <ul style="list-style:none;margin:0 0 10px;padding-left:0;">
                        <li>· COP<sub>nominal</sub>: coeficiente de rendimiento en condiciones A7/W55, según ficha técnica y placa de características del equipo</li>
                        <li style="margin-top:3px;">· FP: factor de ponderación de la energía aerotérmica en ACS para la zona climática ${zoneStr}</li>
                        <li style="margin-top:3px;">· FC: factor de corrección por la temperatura de condensación (COP ensayado a 55 °C, condensación a 55 °C)</li>
                        ${ftLinkFm}
                    </ul>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Valores utilizados</div>
                    <ul style="list-style:none;margin:0 0 10px;padding-left:0;">
                        <li>· COP<sub>nominal</sub> = ${copCalc} ${placaSrc ? '(según la ficha técnica del fabricante y la placa de características del equipo, que se reproduce en este certificado)' : '(según ficha técnica del fabricante)'}</li>
                        <li style="margin-top:3px;">· FP = ${fcStr} (zona climática ${zoneStr}) · FC = 1,00</li>
                    </ul>
                    <div style="display:flex;justify-content:space-between;align-items:center;background:#F3F8E6;border:1px solid #D5E6A8;border-radius:12px;padding:10px 16px;margin-top:10px;">
                        <span style="font-weight:700;color:#1A1A1A;">SCOP<sub>dhw</sub> = ${copCalc} × ${fcStr} × 1,00 = ${scopAcsStr}</span>
                        <span style="font-weight:900;font-size:18px;color:#4d6a12;">${scopAcsStr}</span>
                    </div>
                  </div>
                  ${aside}
                </div>`;
    }
    const ftLink = acsFtUrl ? `<li style="margin-top:3px;">Ficha técnica: <a href="${acsFtUrl}" style="color:#0000EE;text-decoration:underline;">Acceder a la ficha técnica del fabricante</a></li>` : '';
    // A 208 px no se leen las cifras de la placa —por eso va también ampliada como
    // anexo—, pero es lo que dice, ahí mismo, de dónde ha salido el número.
    const aside = placaSrc ? `
                    <figure style="flex:none;width:208px;margin:0;">
                        ${placaImgHtml({ src: placaSrc, recorte: placaRecorte, ancho: 208, maxAlto: 290, estilo: 'border:1px solid #E9E9E1;border-radius:12px;' })}
                        <figcaption style="margin-top:5px;font-size:9.5px;line-height:1.35;color:#8a8a80;text-align:center;">Placa de la unidad exterior. Se amplía en el anexo.</figcaption>
                    </figure>` : '';
    return `
                <div style="margin-top:12px;padding:16px 20px;border:1px solid #E9E9E1;border-radius:16px;font-size:12.5px;line-height:1.5;color:#4a4a44;display:flex;gap:18px;align-items:flex-start;">
                  <div style="flex:1;min-width:0;">
                    <div style="font-weight:800;font-size:13px;text-transform:uppercase;color:#1A1A1A;margin-bottom:8px;">Cálculo del SCOP en ACS</div>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Fórmula aplicada</div>
                    <p style="margin:0 0 6px;">Según el ${anexoRef}, ${terciario ? 'con 60 °C de acumulación y sin COP a A7/W65' : `para la zona climática ${zoneStr}`}:</p>
                    <div style="text-align:center;font-weight:800;font-size:15px;background:#FBF6EE;border-radius:10px;padding:8px;margin:10px 0;color:#1A1A1A;">SCOP<sub>dhw</sub> = COP · F<sub>c</sub></div>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Donde</div>
                    <ul style="list-style:none;margin:0 0 10px;padding-left:0;">
                        <li>· COP: coeficiente de rendimiento según ficha técnica y placa de características del equipo</li>
                        <li style="margin-top:3px;">· F<sub>c</sub>: ${fcDonde}</li>
                        ${ftLink}
                    </ul>
                    <div style="font-weight:700;color:#1A1A1A;margin-bottom:4px;">Valores utilizados</div>
                    <ul style="list-style:none;margin:0 0 10px;padding-left:0;">
                        <li>· COP = ${copCalc} ${placaSrc ? '(según la ficha técnica del fabricante y la placa de características del equipo, que se reproduce en este certificado)' : '(según ficha técnica del fabricante)'}</li>
                        <li style="margin-top:3px;">· F<sub>c</sub> = ${fcStr} (${fcValor})</li>
                    </ul>
                    <div style="display:flex;justify-content:space-between;align-items:center;background:#F3F8E6;border:1px solid #D5E6A8;border-radius:12px;padding:10px 16px;margin-top:10px;">
                        <span style="font-weight:700;color:#1A1A1A;">SCOP<sub>dhw</sub> = ${copCalc} × ${fcStr} = ${scopAcsStr}</span>
                        <span style="font-weight:900;font-size:18px;color:#4d6a12;">${scopAcsStr}</span>
                    </div>
                  </div>
                  ${aside}
                </div>`;
}

/** Rótulo del anexo de la placa (el mismo en los dos certificados). */
export const PLACA_ANEXO_TITULO = 'Anexo · Placa de características de la unidad exterior';
export const PLACA_ANEXO_LABEL = 'Placa de características de la unidad exterior (COP del Anexo VI)';

/**
 * El cuerpo de la página en la que la placa se amplía: el párrafo que dice para
 * qué está y la foto. El `sectionTitle`, la cabecera y el pie los pone cada
 * documento con los suyos. La altura va acotada porque la hoja son 297 mm FIJOS.
 */
export function placaAnexoContenido({ placaSrc, anexoRef, placaRecorte = null }) {
    return `
                <p style="margin:0 0 14px 20px;font-size:12.5px;line-height:1.5;color:#4a4a44;">Fotografía de la placa de características de la unidad exterior de la bomba de calor instalada, de la que se obtiene el coeficiente de rendimiento (COP) empleado en el cálculo del SCOP<sub>dhw</sub> conforme al ${anexoRef}.</p>
                <div style="flex:1;display:flex;align-items:flex-start;justify-content:center;min-height:0;">
                    ${placaImgHtml({ src: placaSrc, recorte: placaRecorte, ancho: 700, maxAlto: 640, estilo: 'border:1px solid #E9E9E1;border-radius:14px;' })}
                </div>`;
}

export function buildCifoHtml({ data, appUrl, attachments = [], withAnnexPreview = false, placaAcs = null }) {
    const APP_URL = appUrl || '';
    // La PLACA de características de la unidad exterior. Solo se imprime cuando el
    // SCOP_dhw se justifica por el ANEXO VI (`metodo_scop: 'independiente'`), que es
    // el caso en el que el COP a A7/W55 puede no venir en la ficha técnica y la
    // placa es la única documentación donde el verificador puede comprobarlo.
    // La resuelve `services/placaScopAcs.js` desde Drive; aquí solo se pinta.
    const placaSrc = placaAcs?.src || null;
    const placaRecorte = placaAcs?.recorte || null;
    const {
        inst, cli, ceeFinal,
        isHybrid, isTerciario, isTer173, cbAnexo, numexpte, zoneStr, zoneLabel, climaScopCal, climaScopAcs,
        dcal, sStr, dacsStr, acsMode, numRooms, numPeople, litrosDiaStr,
        acsPorM2Str, acsSupStr, acsFaseStr, litrosFaseStr,
        etaStr, scopCalStr, scopCalRaw, scopAcsStr, scopAcsRaw,
        aeKwh, aeKwhVal,
        locCA, locFullDir, locRefCat, locUtmX, locUtmY, facturasList,
        cliNombre, cliDir, cliNif, cliTlf,
        fechaInicio, fechaFin,
        tieneCalefaccion,
        calExTipo, calExMarca, calExMod, calExComb, calExSerie,
        calNuMarca, calNuMod, calNuSerieEx, calNuUds,
        tienePiscina, dcapStr, scopPoolStr, pisNuMarca, pisNuMod, pisNuSerie,
        aeCalStr, aeAcsStr, aeCapStr, aeSinCbStr,
        tieneAcs, acsExTipo, acsExMarca, acsExMod, acsExComb, acsExSerie, etaAcsStr, etaAcsPropio,
        acsEsAcumulador, acsEsTermo, acsNuTipo, acsNuMarca, acsNuMod, acsNuSerieEx, acsNuUds,
        acsTermoFuera, acsFueraMarca, acsFueraMod, acsFueraSerie,
        metodoCal, metodoAcs, emiLabel,
        // `empResponsable`/`empResponsableDni` siguen en el objeto que devuelve
        // deriveCifoData (los usa quien decide a quién mandárselo a firmar), pero
        // el documento ya no imprime su nombre: el recuadro de firma va en blanco.
        empNombre, empCif, empDir, empCp, empMun, empProv, empCargo, empEmail,
        empRite, empresas, ejeNombre, ejeCif, ejeDir, tecNombre, tecCarnet,
        cbStr, pDesignKwStr, coveragePct, coveragePctStr, thZone, pbdcKwStr, demandaAnualKwhStr, appliedCovStr,
        hybridMethod, pCalderaKwStr, refPowerKwStr, pDesignWStr, pEspecificaStr, pEspecificaNum, climateSeason,
        hitos, fmInercia, fm = null,
    } = data;
    const dcalCeeStr = data.dcalCeeStr ?? dcal;
    const sCeeStr = data.sCeeStr ?? sStr;

    const pages = [];
    // El TERCIARIO se comprueba ANTES que la hibridación: TER173 es las dos cosas a
    // la vez (terciaria e híbrida) y lo que la nombra es su propio código, no el de
    // la RES093 con la que comparte la tabla del C_b.
    // Vía FM: el código de SU ficha (RES060_FM, RES09x_FM de la zona, -S si vulnerable).
    const cifoLabel = fm ? fm.codigo : isTer173 ? 'TER173' : isHybrid ? 'RES093' : isTerciario ? 'TER100' : 'RES060';
    // Anexo de la ficha FM en el que vive cada variable (iguales en la RES060_FM y
    // en las RES09x_FM, salvo el C_b, que solo tienen las de hibridación).
    const fmAnexo = { scop: 'Anexo I', eta: 'Anexo II', dacs: 'Anexo III', dcal: 'Anexo IV', cb: 'Anexo V' };
    // Corto a propósito: la hoja 1 lleva además el título oficial de la ficha FM, que
    // es el más largo del catálogo (RES093_FM-S), y es la hoja más justa del documento.
    const actuacionNombre = fm
        ? (fm.esHib
            ? 'Hibridación de caldera con bomba de calor, con factor multiplicador'
            : 'Sustitución de caldera por bomba de calor, con factor multiplicador')
        : isTer173
        ? TER173_NOMBRE_ACTUACION
        : isHybrid
        ? 'Hibridación de combustión con bomba de calor de accionamiento eléctrico'
        : isTerciario
        ? TER100_NOMBRE_ACTUACION
        : 'Sustitución de caldera de combustión por una bomba de calor aire-agua (aerotermia)';
    const fichaNombreCompleto = fm
        ? `${fm.codigo}: ${fm.titulo}`
        : isTer173
        ? TER173_FICHA_COMPLETA
        : isHybrid
        ? 'RES093: Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios residenciales ubicados en la zona climática D1, D2 o D3'
        : isTerciario
        ? TER100_FICHA_COMPLETA
        : 'RES060: Sustitución de caldera de combustión por una bomba de calor tipo aire-aire, aire-agua, agua-agua o combinadas';

    // Cabecera y pie van en la MISMA tipografía que el cuerpo del documento
    // ('Instrument Sans', heredada de .doc-page): no llevan font-family propia.
    const pageHeader = `
        <div style="display:flex;justify-content:space-between;align-items:center;padding:10px 16px;background:#1A1A1A;border-radius:14px;">
            <span style="font-weight:700;font-size:10.5px;letter-spacing:.6px;color:#93C01F;">CERTIFICADO CIFO · ${cifoLabel}</span>
            <span style="font-weight:600;font-size:11px;color:#93C01F;">Expte: ${numexpte}</span>
        </div>`;
    const sectionTitle = (t, mt = '13px') => `
        <div style="display:flex;align-items:center;gap:11px;margin:${mt} 0 8px;">
            <span style="width:9px;height:24px;border-radius:5px;background:linear-gradient(#F18A00,#93C01F);"></span>
            <h3 style="font-weight:800;font-size:14px;letter-spacing:.5px;text-transform:uppercase;">${t}</h3>
        </div>`;
    const subLabel = (t, color = '#6E6E66', mt = '18px') => `<h3 style="font-weight:700;font-size:12px;letter-spacing:1.5px;text-transform:uppercase;color:${color};margin:${mt} 0 8px;">${t}</h3>`;
    const footer = `<div class="doc-foot"><span>Certificado de Instalación · CIFO</span><span>PAGE_X_OF_Y · Expte ${numexpte}</span></div>`;
    const obsBox = (inner, mt = '16px') => `<div style="margin-top:${mt};padding:14px 18px;background:#FBF6EE;border:1px solid #F1E4CF;border-radius:14px;font-size:10.5px;line-height:1.5;color:#6b5a3e;">${inner}</div>`;
    const rowsBox = (inner) => `<div style="border:1px solid #E9E9E1;border-radius:16px;overflow:hidden;font-size:12.5px;">${inner}</div>`;
    // Padding vertical 6px (no 7): la hoja 1 lleva 14 filas de éstas y con 7px se
    // pasaba de largo en RES093 y TER100, cuyo nombre oficial de ficha ocupa una
    // línea más. 14 filas × 2px son los 28px que faltaban. Ver check_cifo_paginas.
    const kv = (label, value, last = false) => `<div style="display:grid;grid-template-columns:34% 66%;"><div style="padding:6px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;${last ? '' : 'border-bottom:1px solid #ECECE4;'}">${label}</div><div style="padding:6px 16px;font-weight:600;${last ? '' : 'border-bottom:1px solid #ECECE4;'}">${value}</div></div>`;
    const cmpHead = (col1 = 'Comparativa', ex = 'Existente', nu = 'Nueva') => `<thead><tr>
        <th style="text-align:left;padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;width:34%;">${col1}</th>
        <th style="text-align:left;padding:8px 16px;background:#33332F;color:#C9C9C4;font-weight:700;font-size:11px;letter-spacing:1px;text-transform:uppercase;">${ex}</th>
        <th style="text-align:left;padding:8px 16px;background:#93C01F;color:#1A1A1A;font-weight:800;font-size:11px;letter-spacing:1px;text-transform:uppercase;">${nu}</th>
    </tr></thead>`;
    const cmpRow = (label, ex, nu) => `<tr><td style="padding:5px 16px;background:#FAFAF6;color:#4a4a44;font-weight:600;">${label}</td><td style="padding:5px 16px;color:#7a7a72;">${ex}</td><td style="padding:5px 16px;background:#F3F8E6;font-weight:700;">${nu}</td></tr>`;
    const cmpBox = (headHtml, bodyRows) => `<div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;"><table class="cmp" style="width:100%;border-collapse:collapse;font-size:12.5px;">${headHtml}<tbody>${bodyRows}</tbody></table></div>`;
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

    // Si la calefacción está fuera del alcance (solo posible en TER100), D_CAL y S se
    // imprimen como "no aplica": son datos reales del edificio, pero dejarlos con su
    // valor invitaría a multiplicarlos y a obtener un AE_C que no forma parte de la
    // actuación. Mismo criterio que la Ficha TER100.
    const dcalCell = tieneCalefaccion ? dcal : 'no aplica';
    const sCell = tieneCalefaccion ? sStr : 'no aplica';
    // Mismo criterio con el ACS fuera del alcance: D_ACS es un dato real del CEE,
    // pero imprimirlo junto a un SCOP_dhw que ya dice "no aplica" invita a
    // multiplicarlo y a obtener un AE_ACS que no forma parte de la actuación.
    const dacsCell = tieneAcs ? dacsStr : 'no aplica';

    // Vía FM: las variables que lista el apartado 4 de su ficha. No llevan F_P ni
    // D_i (la ficha FM no las define) y sí el f_M; el C_b solo en las RES09x_FM.
    const varCols = fm ? [
        { th: 'D<sub>CAL</sub>', td: dcalCell },
        { th: 'S', td: sCell },
        { th: 'D<sub>ACS</sub>', td: dacsCell },
        etaAcsPropio
            ? { th: 'η<sub>i</sub> · η<sub>ACS</sub>', td: `${etaStr} · ${etaAcsStr}` }
            : { th: 'η<sub>i</sub>', td: etaStr },
        { th: 'SCOP<sub>bdc</sub>', td: scopCalStr },
        { th: 'SCOP<sub>dhw</sub>', td: scopAcsStr },
        ...(isHybrid ? [{ th: 'C<sub>b</sub>', td: cbStr, hi: true }] : []),
        { th: 'f<sub>M</sub>', td: fm.fmStr || '—', hi: true },
        { th: 'AE<sub>TOTAL</sub>', td: aeKwhVal, hi: true },
    ] : [
        { th: 'F<sub>P</sub>', td: '1' },
        { th: 'D<sub>CAL</sub>', td: dcalCell },
        { th: 'S', td: sCell },
        { th: 'D<sub>ACS</sub>', td: dacsCell },
        // La demanda de piscina solo se lista si la actuación la incluye (TER100).
        ...(tienePiscina ? [{ th: 'D<sub>CAP</sub>', td: dcapStr }] : []),
        etaAcsPropio
            ? { th: 'η<sub>i</sub> · η<sub>ACS</sub>', td: `${etaStr} · ${etaAcsStr}` }
            : { th: 'η<sub>i</sub>', td: etaStr },
        { th: 'SCOP<sub>bdc</sub>', td: scopCalStr },
        { th: 'SCOP<sub>dhw</sub>', td: scopAcsStr },
        ...(tienePiscina ? [{ th: 'SCOP<sub>pwh</sub>', td: scopPoolStr }] : []),
        ...(isHybrid ? [{ th: 'C<sub>b</sub>', td: cbStr, hi: true }] : []),
        { th: 'AE<sub>TOTAL</sub>', td: aeKwhVal, hi: true },
        { th: 'D<sub>i</sub>', td: '15' },
    ];

    // El terciario desglosa el ahorro por servicio (apartado 4 de la ficha):
    // AE_TOTAL es la suma de los sumandos que apliquen, y el verificador espera ver
    // los tres.
    //
    // En TER173 esa suma va ADEMÁS ponderada por el C_b, así que el total no es la
    // suma de las tres columnas: se añaden dos columnas más, la suma sin ponderar
    // (Σ AE) y el propio C_b, que dejan la aritmética a la vista junto al total.
    //
    // El PORQUÉ no se explica aquí sino en el apartado 8 (`notaImpreso`), que es
    // donde el verificador lee el desarrollo del C_b. No es una preferencia: esta
    // hoja es la más cargada del documento en TER173 —lleva la tabla de piscina, la
    // de variables con su fila de C_b y la leyenda entera— y un párrafo aquí la
    // desbordaba 23px. Medido con check_cifo_paginas.mjs; holgura actual, +46px.
    const desgloseTerciarioBox = !isTerciario ? '' : `
        ${subLabel(`Desglose del ahorro por servicio · apartado 4 de la ficha ${cifoLabel}`, '#6E6E66', '12px')}
        <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;">
            <table style="width:100%;border-collapse:collapse;">
                <thead><tr>
                    ${['AE<sub>C</sub><br><span style="font-weight:500;font-size:8.5px;">Calefacción</span>',
                       'AE<sub>ACS</sub><br><span style="font-weight:500;font-size:8.5px;">Agua caliente sanitaria</span>',
                       'AE<sub>CAP</sub><br><span style="font-weight:500;font-size:8.5px;">Calentamiento de piscina</span>',
                       ...(isTer173 ? ['&Sigma; AE<br><span style="font-weight:500;font-size:8.5px;">Suma sin ponderar</span>',
                                       'C<sub>b</sub><br><span style="font-weight:500;font-size:8.5px;">Cobertura</span>'] : []),
                       'AE<sub>TOTAL</sub><br><span style="font-weight:500;font-size:8.5px;">kWh/año</span>']
                        .map(t => `<th style="padding:7px 4px;background:#1A1A1A;color:#fff;font-weight:700;font-size:9.5px;text-align:center;line-height:1.35;">${t}</th>`).join('')}
                </tr></thead>
                <tbody><tr>
                    ${[[aeCalStr, false], [aeAcsStr, false], [aeCapStr, false],
                       ...(isTer173 ? [[aeSinCbStr, false], [cbStr, false]] : []),
                       [aeKwhVal, true]]
                        .map(([v, hi]) => `<td style="padding:9px 4px;text-align:center;font-weight:${hi ? 800 : 600};font-size:${hi ? '13px' : '12px'};background:${hi ? '#F3F8E6' : '#FAFAF6'};color:${hi ? '#4d6a12' : '#1A1A1A'};">${v}</td>`).join('')}
                </tr></tbody>
            </table>
        </div>
`;
    const varTableBox = `
        <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;">
            <table style="width:100%;border-collapse:collapse;">
                <thead><tr>${varCols.map(c => `<th style="padding:8px 4px;background:#1A1A1A;color:#fff;font-weight:700;font-size:9.5px;text-align:center;">${c.th}</th>`).join('')}</tr></thead>
                <tbody><tr>${varCols.map(c => `<td style="padding:8px 4px;text-align:center;font-weight:${c.hi ? 800 : 600};font-size:${c.hi ? '12px' : '11px'};background:${c.hi ? '#F3F8E6' : '#FAFAF6'};color:${c.hi ? '#4d6a12' : '#1A1A1A'};">${c.td}</td>`).join('')}</tr></tbody>
            </table>
        </div>`;

    const donde = (() => {
        // Vía FM: las definiciones del apartado 4 de su ficha, con su anexo.
        if (fm) {
            return [
                { sym: 'D<sub>CAL</sub>', desc: `Demanda específica de energía en calefacción por unidad de superficie útil habitable (${fmAnexo.dcal})`, val: `${dcal} kWh/m²·año` },
                { sym: 'S', desc: 'Superficie útil habitable a la que da suministro la bomba de calor', val: `${sStr} m²` },
                { sym: 'D<sub>ACS</sub>', desc: `Demanda de energía en agua caliente sanitaria (${fmAnexo.dacs})`, val: tieneAcs ? `${dacsStr} kWh/año` : 'no aplica' },
                etaAcsPropio
                    ? { sym: 'η<sub>i</sub> · η<sub>ACS</sub>', desc: `Rendimiento de caldera ${fm.esHib ? 'que se queda hibridada' : 'sustituida'} (${fmAnexo.eta}) · del ACS existente: ${acsExTipo}`, val: `${etaStr} · ${etaAcsStr}` }
                    : { sym: 'η<sub>i</sub>', desc: `Rendimiento de caldera ${fm.esHib ? 'que se queda hibridada' : 'sustituida'} (${fmAnexo.eta})`, val: etaStr },
                { sym: 'SCOP<sub>bdc</sub>', desc: `Rendimiento estacional de la bomba de calor en calefacción (${fmAnexo.scop})`, val: scopCalStr },
                { sym: 'SCOP<sub>dhw</sub>', desc: `Rendimiento estacional de la bomba de calor en ACS (${fmAnexo.scop})`, val: scopAcsStr },
                ...(isHybrid ? [{ sym: 'C<sub>b</sub>', desc: `Coeficiente de cobertura en calefacción por bivalencia en paralelo, en tanto por uno (${fmAnexo.cb})`, val: cbStr }] : []),
                { sym: 'f<sub>M</sub>', desc: `Coeficiente corrector con factor multiplicador: ${fm.res?.tipologiaLabel ? fm.res.tipologiaLabel.toLowerCase() : '—'}${fm.vulnerable ? ', consumidor vulnerable (× 1,5)' : ''}`, val: fm.fmStr || '—' },
            ].map((it, i) => ({ ...it, n: i + 1 }));
        }
        const items = [
            { sym: 'F<sub>P</sub>', desc: 'Factor de ponderación', val: '1' },
            { sym: 'D<sub>CAL</sub>', desc: isTerciario ? 'Demanda de energía en calefacción del edificio' : 'Demanda de energía en calefacción del edificio/vivienda', val: tieneCalefaccion ? `${dcal} kWh/m²·año` : 'no aplica' },
            { sym: 'S', desc: isTerciario ? 'Superficie útil habitable del edificio' : 'Superficie útil habitable del edificio o vivienda', val: tieneCalefaccion ? `${sStr} m²` : 'no aplica' },
            { sym: 'D<sub>ACS</sub>', desc: 'Demanda de energía en agua caliente sanitaria', val: tieneAcs ? `${dacsStr} kWh/año` : 'no aplica' },
            ...(tienePiscina ? [{ sym: 'D<sub>CAP</sub>', desc: 'Demanda anual de energía térmica para el calentamiento de agua de piscina', val: `${dcapStr} kWh/año` }] : []),
            etaAcsPropio
                ? { sym: 'η<sub>i</sub> · η<sub>ACS</sub>', desc: `Rendimiento de caldera de combustión (PCS) · del ACS existente: ${acsExTipo}`, val: `${etaStr} · ${etaAcsStr}` }
                : { sym: 'η<sub>i</sub>', desc: 'Rendimiento de caldera de combustión(PCS)', val: etaStr },
            { sym: 'SCOP<sub>bdc</sub>', desc: 'Rendimiento estacional bomba calor calefacción', val: scopCalStr },
            { sym: 'SCOP<sub>dhw</sub>', desc: acsEsTermo ? 'Rendimiento del equipo de ACS (efecto Joule)' : 'Rendimiento estacional bomba calor ACS', val: scopAcsStr },
            ...(tienePiscina ? [{ sym: 'SCOP<sub>pwh</sub>', desc: 'Rendimiento estacional de la bomba de calor en calentamiento de piscina', val: scopPoolStr }] : []),
            ...(isHybrid ? [{ sym: 'C<sub>b</sub>', desc: 'Coeficiente de cobertura por bivalencia en paralelo', val: cbStr }] : []),
            { sym: 'D<sub>i</sub>', desc: 'Vida útil de la actuación de eficiencia energética', val: '15 años' },
        ];
        // La numeración se calcula, no se escribe: con D_CAP y SCOP_pwh entrando y
        // saliendo según el alcance, los índices fijos se descuadraban.
        return items.map((it, i) => ({ ...it, n: i + 1 }));
    })();
    // Vía FM: la fórmula del apartado 4 de la ficha, con los valores y el resultado.
    // Va porque el f_M es nuevo y el AE_TOTAL ya no es el corchete de la vigente:
    // quien lo verifica tiene la cuenta entera en la misma hoja que las variables.
    const fmFormulaBox = (() => {
        const r = fm?.res;
        if (!r) return '';
        const cbTxt = isHybrid ? ' · C<sub>b</sub>' : '';
        const cbVal = isHybrid ? ` · ${cbStr}` : '';
        const n2 = (v) => nEs(v, 2);
        const fila = (html, extra = '') => `<div style="text-align:center;font-size:12px;line-height:1.5;color:#1A1A1A;${extra}">${html}</div>`;
        // Con un ACS existente propio (un termo, 1,00) su término va con su η: la cuenta
        // impresa tiene que dar la cifra que imprime (como la vigente, 26RES060_168).
        const etaAcsSym = etaAcsPropio ? 'η<sub>ACS</sub>' : 'η<sub>i</sub>';
        const etaAcsVal = etaAcsPropio ? etaAcsStr : etaStr;
        return `
        ${subLabel(`Cálculo del ahorro · apartado 4 de la ficha ${cifoLabel}`, '#6E6E66', '12px')}
        <div style="border:1px solid #E9E9E1;border-radius:16px;padding:12px 16px;">
            <div style="text-align:center;font-weight:800;font-size:13.5px;background:#FBF6EE;border-radius:10px;padding:8px;margin-bottom:8px;color:#1A1A1A;">AE<sub>TOTAL</sub> = [ (D<sub>CAL</sub> · S) · (1/η<sub>i</sub> − 1/SCOP<sub>bdc</sub>) + D<sub>ACS</sub> · (1/${etaAcsSym} − 1/SCOP<sub>dhw</sub>) ]${cbTxt} · f<sub>M</sub></div>
            ${fila(`= [ (${dcal} · ${sStr}) · (1/${etaStr} − 1/${scopCalStr}) + ${tieneAcs ? dacsStr : '0'} · (1/${etaAcsVal} − 1/${scopAcsStr}) ]${cbVal} · ${fm.fmStr}`)}
            ${fila(`= ( ${n2(r.ahc)} + ${n2(r.aha)} )${cbVal} · ${fm.fmStr} = <b>${n2(r.cae)} kWh/año</b>`, 'margin-top:2px;')}
            <div style="display:flex;justify-content:space-between;align-items:center;background:#F3F8E6;border:1px solid #D5E6A8;border-radius:12px;padding:7px 16px;margin-top:8px;">
                <span style="font-weight:700;color:#1A1A1A;">AE<sub>TOTAL</sub> (ahorro anual de energía final total)</span>
                <span style="font-weight:900;font-size:16px;color:#4d6a12;">${aeKwhVal} kWh/año</span>
            </div>
        </div>`;
    })();

    const dondeBox = `<div style="border:1px solid #E9E9E1;border-radius:16px;overflow:hidden;">${donde.map((d, i) => `
        <div style="display:flex;align-items:center;gap:14px;padding:5px 16px;${i === donde.length - 1 ? '' : 'border-bottom:1px solid #ECECE4;'}">
            <span style="flex:none;width:26px;height:26px;border-radius:8px;background:linear-gradient(135deg,#F18A00,#93C01F);color:#fff;font-weight:800;font-size:12px;display:flex;align-items:center;justify-content:center;">${d.n}</span>
            <span style="flex:none;width:56px;font-weight:700;font-size:12px;color:#1A1A1A;">${d.sym}</span>
            <span style="flex:1;color:#4a4a44;font-size:11.5px;">${d.desc}</span>
            <span style="flex:none;font-weight:700;font-size:12px;color:#1A1A1A;white-space:nowrap;">${d.val}</span>
        </div>`).join('')}</div>`;

    // Apartado de la empresa instaladora cuando quien EJECUTA y factura no es
    // quien firma ante Industria. No es una tabla a dos columnas ni un segundo
    // bloque: la hoja 1 es la más apretada del documento —+28px de holgura en el
    // peor caso medido (ver check_cifo_paginas.mjs)— y cualquiera de las dos
    // opciones la desbordaba. Cabe porque mantiene CUATRO filas.
    //
    // La EMPRESA INSTALADORA del apartado es la que EJECUTA Y FACTURA (nombre,
    // NIF y domicilio), y la habilitada baja a una sola fila como el TÉCNICO que
    // firma la memoria. Antes era al revés, y el NIF y el domicilio que presidían
    // el apartado eran los del firmante: no casaban con las facturas del
    // expediente, que es lo primero que cruza el verificador. Su NIF sigue
    // constando —en la nota de responsabilidad, al pie del apartado de la
    // instalación (`notaDelegacionRite`)—, así que la trazabilidad no se pierde.
    //
    // La fila del técnico lleva los DOS números, que son cosas distintas: el de
    // EMPRESA habilitada (registro de empresas instaladoras) y el CARNÉ PERSONAL
    // de quien firma (ver `tecCarnet` en deriveCifoData).
    const empresasRows = !empresas.delegado ? `
                ${kv('Razón social', empNombre)}
                ${kv('NIF / CIF', empCif)}
                ${kv('Domicilio', `${empDir} · ${empCp} ${empMun} (${empProv})`)}
                ${kv('Cargo firmante', empCargo, true)}
    ` : `
                ${kv('Ejecuta y factura la obra', ejeNombre)}
                ${kv('NIF / CIF', ejeCif)}
                ${kv('Domicilio', ejeDir)}
                ${kv('Técnico firmante de la memoria', `${tecNombre}`
                    + `${empRite && empRite !== '—' ? ` · Empresa habilitada RITE nº ${empRite}` : ''}`
                    + `${tecCarnet ? ` con carnet de instalador ${tecCarnet}` : ''}`, true)}
    `;

    // ── HITOS DE LA ACTUACIÓN ────────────────────────────────────────────────
    // Las fechas que el verificador cruza, juntas: la primera factura, el inicio
    // y el fin declarados, y la visita y la firma de los dos CEE (con «—» en lo
    // que aún no consta), más la aclaración si alguien la ha escrito. El bloque
    // es FUENTE ÚNICA con el Certificado RES080 (`hitosBoxHtml`).
    //
    // Va ABRIENDO la hoja de la instalación, antes de los equipos: es lo primero
    // que se lee después de la identificación, y la hoja 1 no admite ni una fila
    // más (+28px en el peor caso medido, y lleva anclado el recuadro de firma).
    // Con equipos en CASCADA esa hoja se llena de nº de serie: entonces los hitos
    // van en su propia hoja, justo ANTES de la de la instalación. Lo decide un dato
    // del expediente, no una medición; los dos caminos están en el medidor.
    const hitosAparte = calNuUds > 1 || (tieneAcs && acsNuUds > 1);
    const hitosBox = hitosBoxHtml({ hitos, sectionTitle, mt: '12px' });

    // PÁGINA 0: PORTADA
    pages.push(`
        <div class="doc-page" style="padding:0;display:block;background:#111110;overflow:hidden;">
            <img src="${APP_URL}/assets/pegatina-cifo.png" alt="" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;filter:blur(3px);transform:scale(1.06);">
            <div style="position:absolute;inset:0;background:linear-gradient(180deg, rgba(15,15,14,.72) 0%, rgba(15,15,14,.30) 34%, rgba(15,15,14,.55) 66%, rgba(12,12,11,.94) 100%);"></div>

            <div style="position:absolute;top:96mm;left:0;right:0;z-index:3;padding:0 20mm;">
                <div style="display:inline-flex;align-items:center;gap:9px;background:rgba(0,0,0,.55);border:1px solid rgba(255,255,255,.16);padding:6px 16px;border-radius:999px;margin-bottom:20px;">
                    <span style="width:8px;height:8px;border-radius:50%;background:#93C01F;"></span>
                    <span style="font-weight:700;font-size:12px;letter-spacing:4px;color:#fff;">CERTIFICADO CIFO · ${cifoLabel}</span>
                </div>
                <h1 style="font-weight:900;font-size:62px;line-height:.98;letter-spacing:-1.5px;color:#fff;text-transform:uppercase;text-shadow:0 4px 26px rgba(0,0,0,.5);max-width:14ch;">Certificado de <span style="color:#F18A00;">instalación</span></h1>
                <p style="font-weight:600;font-size:18px;color:#EDEDE8;margin:20px 0 0;max-width:30ch;text-shadow:0 2px 14px rgba(0,0,0,.6);">${actuacionNombre}</p>
                <div style="display:flex;gap:10px;margin-top:22px;flex-wrap:wrap;">
                    <span style="font-weight:700;font-size:13px;letter-spacing:1px;color:#1A1A1A;background:#fff;padding:6px 16px;border-radius:10px;">Expte: ${numexpte}</span>
                    <span style="font-weight:700;font-size:13px;letter-spacing:1px;color:#1A1A1A;background:linear-gradient(90deg,#F5A21E,#A9C63A);padding:6px 16px;border-radius:10px;">${cifoLabel}</span>
                </div>
            </div>

            <div style="position:absolute;bottom:0;left:0;right:0;z-index:3;">
                <div style="padding:0 20mm 22px;">
                    <div style="display:inline-flex;align-items:center;gap:20px;background:rgba(12,12,11,.78);border:1px solid rgba(255,255,255,.14);border-radius:20px;padding:16px 26px;">
                        <div>
                            <div style="font-weight:700;font-size:11px;letter-spacing:2.5px;color:#93C01F;text-transform:uppercase;">Ahorro anual certificado</div>
                            <div style="font-weight:900;font-size:36px;line-height:1;color:#fff;margin-top:4px;">${aeKwh} <span style="font-size:16px;font-weight:700;color:#F18A00;">kWh/año</span></div>
                        </div>
                        <div style="width:1px;height:44px;background:rgba(255,255,255,.2);"></div>
                        <div style="font-weight:800;font-size:24px;color:#fff;">${aeKwh} <span style="font-size:13px;font-weight:700;color:#B9B9B4;">CAEs</span></div>
                    </div>
                </div>
                <div style="background:#0C0C0B;padding:16px 20mm;display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;border-top:3px solid;border-image:linear-gradient(90deg,#F18A00,#93C01F) 1;">
                    <div style="font-weight:800;font-size:16px;color:#fff;">${empNombre} <span style="color:#93C01F;font-weight:600;font-size:13px;">· Empresa instaladora</span></div>
                    <div style="display:flex;gap:22px;font-size:12.5px;color:#EDEDE8;font-weight:500;flex-wrap:wrap;">
                        ${empCif && empCif !== '—' ? `<span><b style="color:#F18A00;">CIF</b>&nbsp; ${empCif}</span>` : ''}
                        ${empEmail ? `<span><b style="color:#F18A00;">Email</b>&nbsp; ${empEmail}</span>` : ''}
                    </div>
                </div>
            </div>
        </div>
    `);

    // PÁGINA 1 (FIJA): Identificación + Propietario + Hitos + Empresa + Firma
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            <h2 style="font-weight:800;font-size:19px;letter-spacing:-.3px;margin:12px 0 3px;">Certificado de instalación</h2>

            ${/* Las fechas de inicio y fin van DENTRO de este bloque, no en un
                  apartado "Hitos de la actuación" aparte: son dos filas, y su
                  encabezado propio costaba 44px en la hoja más apretada del
                  documento (ver check_cifo_paginas.mjs). Identifican la
                  actuación igual que la dirección o la referencia catastral, y
                  las filas siguen rotuladas una por una. */''}
            ${sectionTitle('Identificación de la actuación de ahorro de energía')}
            ${rowsBox(`
                ${kv('Nombre de la actuación', actuacionNombre)}
                ${kv('Código y nombre de la ficha', fichaNombreCompleto)}
                ${kv('Comunidad autónoma', locCA)}
                ${kv('Dirección postal', locFullDir)}
                ${kv('Referencia catastral', locRefCat)}
                ${kv('Coordenadas UTM', `X: ${locUtmX} · Y: ${locUtmY} (ETRS89 · huso 30 N)`)}
                ${kv('Facturas asociadas', facturasList)}
                ${kv('Fecha de inicio de la actuación', fechaInicio)}
                ${kv('Fecha de fin de la actuación', fechaFin, true)}
            `)}

            ${sectionTitle('Propietario inicial del ahorro')}
            ${rowsBox(`
                ${kv('Propietario / Razón social', cliNombre)}
                ${kv('Domicilio', cliDir)}
                <div style="display:grid;grid-template-columns:34% 32% 34%;border-bottom:1px solid #ECECE4;">
                    <div style="padding:7px 16px;background:#F7F7F1;color:#6E6E66;font-weight:600;">NIF / NIE</div>
                    <div style="padding:7px 16px;font-weight:600;">${cliNif}</div>
                    <div style="padding:7px 16px;font-weight:600;"><span style="color:#6E6E66;">Tel&nbsp;</span>${cliTlf}</div>
                </div>
                ${kv('Correo electrónico', cli.email || '—', true)}
            `)}

            ${/* La empresa que factura y la que firma ante Industria pueden no
                  ser la misma. Cuando no lo son, las DOS constan aquí: si solo
                  constara la habilitada, su NIF no casaría con el de las
                  facturas del expediente y el verificador no podría cerrar la
                  trazabilidad entre la obra facturada y el certificado RITE. */''}
            ${sectionTitle('Datos de la empresa instaladora', '12px')}
            ${rowsBox(empresasRows)}

            <div class="doc-spacer"></div>
            ${/* Sin encabezado "FIRMA Y SELLO": el propio recuadro se rotula por
                  dentro y en mayúsculas, y el encabezado costaba 44px en la hoja
                  más justa del documento. Con la razón social, el domicilio del
                  instalador y el nombre oficial de la ficha RES093 largos a la
                  vez, esos 44px eran la diferencia entre caber y sacar una hoja
                  en blanco de más. */''}
            ${/* El recuadro va SIN nombre: quién firma no se sabe al generarlo.
                  Unas veces lo firma la empresa instaladora y otras el técnico
                  habilitado, y el nombre impreso obligaba a regenerar el
                  documento —o dejaba un certificado que nombra a uno y lleva la
                  firma de otro, que es lo que cruza el verificador—. La identidad
                  de quien firma la pone su propio certificado electrónico.
                  La línea vacía se conserva con su alto para que el recuadro siga
                  midiendo lo mismo: el sello se estampa en coordenadas FIJAS
                  (SIGN_BOXES.cifo_res060) y no puede moverse. */''}
            <div class="doc-sign-bottom" style="border:2px solid #1A1A1A;border-radius:16px;padding:12px 18px;min-height:104px;display:flex;flex-direction:column;break-inside:avoid;">
                <div style="font-weight:800;font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:#6E6E66;">Espacio reservado para firma electrónica</div>
                <div style="flex:1;"></div>
                <div style="border-top:1px solid #ECECE4;padding-top:10px;font-size:12.5px;font-weight:700;color:#1A1A1A;">&nbsp;</div>
            </div>
            ${footer}
        </div>
    `);

    // PÁGINA 2 — DATOS DE LA INSTALACIÓN: calefacción + ACS + piscina.
    //
    // Iban aquí también los valores de las variables y el listado "Donde", y no
    // cabían. Medido con `scripts/check_cifo_paginas.mjs` sobre una hoja de
    // 1123px con 125px de padding (998px útiles): el caso más simple —RES060 con
    // UN equipo— pedía 971px, o sea 27px de holgura; RES093 ya se pasaba 10px y
    // un RES060 con 3 bombas en cascada, 89px (26RES060_146). En el VISOR no se
    // ve porque `.doc-page` es `min-height` sin tope y la caja crece; en el PDF
    // la hoja son 297mm fijos, así que Chrome parte por donde toque y el pie,
    // que va en `position:absolute`, se imprime en la hoja siguiente.
    //
    // El corte NO es condicional a propósito. Con 27px de holgura, el único caso
    // que "cabía" lo hacía de milagro: un modelo de caldera una línea más largo
    // se lo come. Una hoja por sección siempre cabe, y lo que la engorda (la
    // cascada: una fila más y un nº de serie por unidad, en calefacción y otra
    // vez en ACS) deja de importar.
    //
    // ⚠️ El recuadro de firma del instalador está anclado a la página 2 del PDF
    // (`SIGN_BOXES.cifo_res060`), que es la anterior a ésta: partir aquí no lo
    // mueve. Cualquier página que se añada ANTES sí habría que reflejarla allí.
    // Con CASCADA, los hitos en hoja propia ANTES de la instalación (ver arriba).
    // Hoy son 4 expedientes de 291 (2026-09-30).
    if (hitosAparte && hitosBox) {
        pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${hitosBox}
            ${footer}
        </div>
    `);
    }

    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${hitosAparte ? '' : hitosBox}
            ${sectionTitle('Datos de la instalación de calefacción', hitosAparte || !hitosBox ? '16px' : '14px')}
            ${tieneCalefaccion
                ? cmpBox(cmpHead(), `
                    ${cmpRow('Tipo de caldera', calExTipo, calNuUds > 1 ? 'Bombas de calor en cascada' : 'Bomba de calor')}
                    ${cmpRow('Marca', calExMarca, calNuMarca)}
                    ${cmpRow('Modelo', calExMod, calNuMod)}
                    ${calNuUds > 1 ? cmpRow('Nº de equipos instalados', '—', String(calNuUds)) : ''}
                    ${cmpRow('Fuente de energía', calExComb, 'Electricidad')}
                    ${cmpRow(calNuUds > 1 ? 'Nº serie unidades exteriores' : 'Nº serie unidad exterior', calExSerie, calNuSerieEx)}
                    ${cmpRow(calNuUds > 1 ? 'SCOP<sub>bdc</sub> aplicado (menor) / Rendimiento' : 'SCOP<sub>bdc</sub> / Rendimiento', etaStr, scopCalStr)}
                `)
                // TER100: la sustitución puede alcanzar solo el ACS y/o la piscina. La
                // caldera existente se declara igual (de ella sale η_i), pero AE_C = 0.
                : `${cmpBox(cmpHead('Comparativa', 'Existente', 'Sin actuación'), `
                    ${cmpRow('Tipo de caldera', calExTipo, 'Se mantiene')}
                    ${cmpRow('Marca', calExMarca, 'Se mantiene')}
                    ${cmpRow('Modelo', calExMod, 'Se mantiene')}
                    ${cmpRow('Fuente de energía', calExComb, calExComb)}
                    ${cmpRow('Rendimiento η<sub>i</sub>', etaStr, etaStr)}
                `)}
                <div style="margin-top:8px;border:1px solid #E9E9E1;border-radius:14px;padding:12px 16px;font-size:11.5px;color:#6E6E66;line-height:1.5;">
                    <b style="color:#1A1A1A;">La actuación no alcanza la calefacción.</b> El servicio de calefacción se mantiene con el generador existente: <b style="color:#1A1A1A;">AE<sub>C</sub> no computa en el cálculo del ahorro</b> y la demanda de calefacción no se incluye en la fórmula. El rendimiento η<sub>i</sub> de la caldera existente sí se declara porque es el que aplica a los servicios sustituidos.
                </div>`
            }

            ${sectionTitle('Datos de la instalación de agua caliente sanitaria (ACS)', '14px')}
            ${tieneAcs
                ? cmpBox(cmpHead(), `
                    ${cmpRow('Tipo de equipo', acsExTipo, acsNuTipo)}
                    ${cmpRow('Marca', acsExMarca, acsNuMarca)}
                    ${cmpRow('Modelo', acsExMod, acsNuMod)}
                    ${acsNuUds > 1 && !acsEsAcumulador && !acsEsTermo ? cmpRow('Nº de equipos instalados', '—', String(acsNuUds)) : ''}
                    ${cmpRow('Fuente de energía', acsExComb, 'Electricidad')}
                    ${cmpRow(acsNuUds > 1 ? 'Nº serie equipos ACS' : 'Nº serie equipo ACS', acsExSerie, acsNuSerieEx)}
                    ${cmpRow(acsNuUds > 1 ? 'SCOP<sub>dhw</sub> aplicado (menor) / Rendimiento' : 'SCOP<sub>dhw</sub> / Rendimiento', etaAcsStr, scopAcsStr)}
                `)
                : acsTermoFuera
                // ACS FUERA DEL ALCANCE CAE: no computa en la fórmula (D_ACS = 0),
                // pero la producción de ACS cambia a un equipo de efecto Joule.
                // Se declara como información de la instalación, con la advertencia.
                ? `${cmpBox(cmpHead(), `
                    ${cmpRow('Tipo de equipo', acsExTipo, 'Termo eléctrico (efecto Joule)')}
                    ${cmpRow('Marca', acsExMarca, acsFueraMarca)}
                    ${cmpRow('Modelo', acsExMod, acsFueraMod)}
                    ${cmpRow('Fuente de energía', acsExComb, 'Electricidad')}
                    ${cmpRow('Nº serie equipo ACS', acsExSerie, acsFueraSerie)}
                    ${cmpRow('Rendimiento', etaAcsStr, '1,00')}
                `)}
                <div style="margin-top:8px;border:1px solid #E9E9E1;border-radius:14px;padding:12px 16px;font-size:11.5px;color:#6E6E66;line-height:1.5;">
                    <b style="color:#1A1A1A;">El ACS queda fuera del alcance de la actuación.</b> La producción de agua caliente sanitaria se resuelve con un equipo de efecto Joule (rendimiento = 1), que no es una bomba de calor: <b style="color:#1A1A1A;">no computa en el cálculo del ahorro de energía</b> y la demanda de ACS (D<sub>ACS</sub>) no se incluye en la fórmula. Se declara únicamente como información de la instalación resultante.
                </div>`
                : `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:18px;text-align:center;font-size:13px;color:#6E6E66;font-weight:700;">No se actúa sobre el ACS · No aplica</div>`
            }

            ${/* La nota de responsabilidad va AQUÍ y no junto a los datos de la
                  empresa: la hoja 1 es la más apretada del documento y no le
                  caben tres renglones más (check_cifo_paginas.mjs). Cierra el
                  apartado que describe la instalación ejecutada, que es
                  justamente de lo que responde cada una de las dos empresas. */''}
            ${empresas.delegado ? `<div style="margin-top:9px;border:1px solid #E9E9E1;border-radius:14px;padding:10px 14px;font-size:10.5px;color:#6E6E66;line-height:1.45;">${notaDelegacionRite(empresas)}</div>` : ''}

            ${footer}
        </div>
    `);


    // La PISCINA (solo TER100) encabeza la página siguiente, no ésta. Es el
    // tercer servicio y su tabla ocupa 268px: en un terciario con la cascada
    // cubriendo calefacción y ACS a la vez —los nº de serie se listan DOS
    // veces— la hoja de instalación se pasaba 132px con 5 equipos. Donde cae
    // no descoloca nada: es justo encima de la tabla en la que aparece su
    // D_CAP y su SCOP_pwh.
    const piscinaBlock = tienePiscina ? `
        ${sectionTitle('Datos de la instalación de calentamiento de agua de piscina', '12px')}
        ${cmpBox(cmpHead(), `
            ${cmpRow('Tipo de equipo', calExTipo, 'Bomba de calor para calentamiento de piscina')}
            ${cmpRow('Marca', calExMarca, pisNuMarca)}
            ${cmpRow('Modelo', calExMod, pisNuMod)}
            ${cmpRow('Fuente de energía', calExComb, 'Electricidad')}
            ${cmpRow('Nº serie equipo de piscina', calExSerie, pisNuSerie)}
            ${cmpRow('SCOP<sub>pwh</sub> / Rendimiento', etaStr, scopPoolStr)}
        `)}` : '';

    // PÁGINA 3 — VALORES DE LAS VARIABLES + su leyenda. Las dos cosas van juntas
    // y en este orden: "Donde" es la leyenda de la tabla de arriba, y separarlas
    // obliga al verificador a pasar página para saber qué es cada símbolo.
    pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${piscinaBlock}
            ${subLabel('Valores de las variables para el ahorro de energía', '#6E6E66', tienePiscina ? '12px' : '16px')}
            ${varTableBox}
            ${desgloseTerciarioBox}
            ${fmFormulaBox}

            ${subLabel('Donde', '#6E6E66', '12px')}
            ${dondeBox}
            ${footer}
        </div>
    `);

    // VÍA FM (RES060_FM) — CERTIFICADO DE INERCIA HIDRÁULICA, en hoja propia.
    // La ficha lo pide como documento 3.c, DENTRO del certificado de la instalación
    // (documento 3), así que va aquí y no como otro papel que firmar. Hoja propia
    // porque las de arriba no tienen holgura (regla «una hoja por bloque») y porque
    // va DESPUÉS de la página 2, la del recuadro de firma (`SIGN_BOXES.cifo_res060`):
    // no lo mueve. Los litros son OPCIONALES (Fran, 05/12/2026: «no quiero que sea un
    // lastre… se justifica y punto y lo firma el instalador»): sin ellos el CIFO
    // certifica que el volumen es igual o superior al mínimo del fabricante. Solo
    // bloquea lo que haría falso el texto (`inerciaFm().falta`).
    // Fran, 30/11/2026: «todo lo técnico que se pueda meter en el CIFO, que vaya en
    // el certificado del instalador». En la misma hoja van también la TIPOLOGÍA del
    // edificio (documento 1, antes una declaración aparte que firmar) y, en las zonas
    // D y E, el SISTEMA DE SEGURIDAD (resistencias) que pide el apartado 2. Caben en
    // la hoja de la inercia, que iba medio vacía: el CIFO no crece.
    if (fmInercia) {
        const fi = fmInercia;
        const clase = fm?.res?.clase || null;
        const letra = String(zoneStr || '').charAt(0);
        const seguridad = letra === 'D' || letra === 'E';
        const pDecl = (html, mb = '10px') => `<p style="margin:0 0 ${mb};font-size:12.5px;line-height:1.6;color:#1A1A1A;">${html}</p>`;
        const casilla = (on, t) => `<div style="display:flex;gap:10px;align-items:center;margin:0 0 6px 4px;font-size:12.5px;color:#1A1A1A;"><span style="display:inline-flex;width:14px;height:14px;border:1.5px solid #1A1A1A;align-items:center;justify-content:center;font-size:11px;font-weight:800;line-height:1;">${on ? 'X' : ''}</span><span${on ? ' style="font-weight:700;"' : ''}>${t}</span></div>`;
        let n = 0;
        const docsFm = ['1', fm?.calderaQueda && '3.b', '3.c', fm?.btDeclara && '9'].filter(Boolean);
        const cascada = fi.unidades > 1 ? ` para las ${fi.unidades} unidades en cascada` : '';
        const carta = (fi.cartas || []).length > 0;
        // El texto de la inercia (documento 3.c). Tres casos: con depósito, sin él y,
        // sin caso elegido (`fi.generico`), el volumen del circuito —el depósito, si lo
        // hay, cuenta dentro—. Sin los litros tecleados (`!fi.declarado`) certifica que
        // es igual o superior al mínimo del fabricante: nunca imprime un número que no
        // se ha medido.
        const inerciaTxt = fi.modo === 'deposito'
            ? (() => {
                const dep = fi.depositoStr ? `lleva un <b>depósito de inercia de ${fi.depositoStr}</b>` : 'lleva un <b>depósito de inercia</b>';
                return fi.sinMinimo
                    // La carta del fabricante se aporta SIEMPRE, también con depósito (Fran, 05/12/2026).
                    ? `: ${dep}${fi.declarado ? `, y el volumen de agua total de la instalación es de <b>${fi.litrosStr}</b>` : ''} (el fabricante no fija un volumen mínimo${carta ? '; su carta se adjunta en anexo' : ''}).`
                    : `: ${dep}, y el volumen de agua total de la instalación${fi.declarado ? `, <b>${fi.litrosStr}</b>, cumple el mínimo de <b>${fi.minStr}</b>` : ` es <b>igual o superior al mínimo de ${fi.minStr}</b>`} que exige el fabricante${cascada}.`;
            })()
            : fi.modo === 'sin_deposito'
                ? (fi.sinMinimo
                    // La carta del fabricante (p. ej. Panasonic, Aquarea K, L, M y N): no
                    // fija mínimo y deja al instalador asegurar el caudal mínimo de trabajo.
                    ? `, y que <b>no necesita depósito de inercia</b>: el fabricante declara que no es condición necesaria instalar un depósito de inercia${carta ? ' (su carta se adjunta en anexo)' : ''} y no fija un volumen mínimo de agua; la instalación dispone de ${fi.declarado ? `<b>${fi.litrosStr}</b> de agua` : 'agua'} siempre en circulación, <b>también con todas las válvulas de zona cerradas</b>, y garantiza el caudal mínimo de trabajo del equipo.`
                    : `, y que <b>no necesita depósito de inercia</b>: el fabricante exige un volumen mínimo de agua en la instalación de <b>${fi.minStr}</b>${cascada}, y la instalación dispone de ${fi.declarado ? `<b>${fi.litrosStr}</b>` : '<b>un volumen igual o superior</b>'} de agua siempre en circulación, <b>también con todas las válvulas de zona cerradas</b>.`)
                : (fi.sinMinimo
                    ? `: el fabricante no exige depósito de inercia y no fija un volumen mínimo de agua${carta ? ' (su carta se adjunta en anexo)' : ''}, y la instalación mantiene ${fi.declarado ? `<b>${fi.litrosStr}</b> de agua` : 'agua'} siempre en circulación, <b>también con todas las válvulas de zona cerradas</b>, y garantiza el caudal mínimo de trabajo del equipo.`
                    : `: el volumen de agua del circuito hidráulico siempre en circulación, <b>también con todas las válvulas de zona cerradas</b>${fi.declarado ? `, <b>${fi.litrosStr}</b>, cumple el mínimo de <b>${fi.minStr}</b>` : `, es <b>igual o superior al mínimo de ${fi.minStr}</b>`} que exige el fabricante${cascada}.`);
        // El boletín de baja tensión (documento 9, Fran 05/12/2026: «se justificará que la
        // vivienda no requiere modificación de la instalación eléctrica… firmado por el
        // instalador»). En D y E va en el MISMO bloque que las resistencias (apartado 2):
        // las dos son de la instalación eléctrica y la hoja no tiene sitio para otro rótulo.
        const btTxt = 'la vivienda <b>no requiere modificar su instalación eléctrica</b> para el aumento de potencia de la bomba de calor, porque las secciones existentes lo permiten, por lo que <b>no es necesario realizar boletín de baja tensión</b>';
        const sub = (t) => subLabel(t, '#6E6E66', '12px');
        pages.push(`
        <div class="doc-page">
            ${pageHeader}
            ${sectionTitle('Declaraciones de la empresa instaladora · vía FM', '16px')}
            <p style="margin:0 0 4px;font-size:11.5px;color:#6E6E66;">Ficha ${fm ? fm.codigo : 'RES060_FM'} (BOE núm. 278, de 7 de noviembre de 2026): apartado 3, documentos ${docsFm.slice(0, -1).join(', ')} y ${docsFm[docsFm.length - 1]}${seguridad ? '; apartado 2' : ''}.</p>

            ${sub(`${++n}. Tipología del edificio · documento 1`)}
            ${pDecl('La empresa instaladora <b>declara responsablemente</b> que la actuación se ha realizado sobre la siguiente tipología de edificio, y que <b>no ha modificado la tipología de la instalación térmica existente</b> (centralizada o individual):', '8px')}
            ${casilla(clase === 'unifamiliar', 'a) Edificio unifamiliar.')}
            ${casilla(clase === 'piso', 'b) Piso con sistema individual de calefacción y ACS.')}
            ${casilla(clase === 'bloque', 'c) Edificio con sistema centralizado de calefacción y ACS.')}
            ${seguridad ? `
            ${sub(`${++n}. ${fm?.btDeclara ? 'Instalación eléctrica · apartado 2 y documento 9' : 'Sistema de seguridad · apartado 2'}`)}
            ${pDecl(`La empresa instaladora <b>declara</b> que la bomba de calor dispone de un <b>sistema de seguridad (resistencias eléctricas de apoyo)</b> que garantiza el servicio en períodos con temperaturas exteriores negativas, como exige la ficha en la zona climática <b>${zoneStr}</b>${fm?.btDeclara ? `, y que ${btTxt}` : ''}.`, '0')}` : ''}
            ${fm?.calderaQueda ? `
            ${sub(`${++n}. Caldera existente en preinstalación · documento 3.b`)}
            ${pDecl(`La empresa instaladora <b>declara</b> que la caldera existente <b>no se retira</b>: queda en <b>preinstalación, sin hibridar</b>, desconectada (desconexión total, hidráulica o con las llaves de corte cerradas; ver Anexo Fotográfico) y solo con <b>accionamiento manual de emergencia</b>. La <b>bomba de calor cubre por sí sola toda la demanda de calefacción y de ACS</b>${fm.potenciaCubre
                ? `: <b>${fm.bombaKwStr} kW</b> nominales frente a una carga de diseño de ${fm.disenoKwStr} kW (D<sub>CAL</sub> × S ÷ ${fm.horasStr} h)`
                : ''}.`, '0')}` : ''}

            ${sub(`${++n}. Inercia hidráulica · documento 3.c`)}
            ${pDecl(`La empresa instaladora <b>certifica</b> que la instalación dispone de la <b>inercia hidráulica necesaria para garantizar el correcto funcionamiento de la bomba de calor en todas las condiciones de operación previstas, de acuerdo con las especificaciones del fabricante</b>${inerciaTxt}`)}
            ${rowsBox(`
                ${kv('Depósito de inercia', fi.modo === 'deposito' ? (fi.depositoStr ? `Sí, de ${fi.depositoStr}` : 'Sí') : fi.modo === 'sin_deposito' ? 'No lo necesita' : 'No lo exige el fabricante')}
                ${kv('Volumen de agua total', `<b>${fi.litrosStr}</b>`)}
                ${fi.desgloseStr ? kv('Desglose del volumen de agua', fi.desgloseStr) : ''}
                ${kv('Volumen mínimo del fabricante', fi.minTexto || '—')}
                ${kv('Potencia térmica nominal de la bomba de calor', fi.potenciaStr)}
                ${kv('Volumen específico', `<b>${fi.especificoStr}</b>`, true)}
            `)}
            ${(fi.fuentes || []).map(f => `<p style="margin:8px 0 0;font-size:10.5px;line-height:1.5;color:#4a4a44;"><b>Especificación del fabricante${fi.fuentes.length > 1 ? ` · ${f.modelo}` : ''}:</b> ${f.documento}${f.pagina ? `, ${f.pagina}` : ''}: <i>«${f.cita}»</i>${f.url ? ` <span style="color:#6E6E66;word-break:break-all;">(${f.url})</span>` : ''}${(fi.cartas || []).some(c => String(c.id) === String(f.id)) ? ' <b>Se adjunta en anexo.</b>' : ''}</p>`).join('')}
            <p style="margin:6px 0 0;font-size:10.5px;line-height:1.5;color:#6E6E66;">Volumen específico = volumen de agua total del circuito ÷ potencia térmica nominal de la bomba${fi.unidades > 1 ? ' (suma de la cascada)' : ''}.</p>
            ${fm?.btDeclara && !seguridad ? `
            ${sub(`${++n}. Instalación eléctrica · documento 9`)}
            ${pDecl(`La empresa instaladora <b>declara</b> que ${btTxt}.`, '0')}` : ''}
            ${footer}
        </div>
    `);
    }

    // Anexo I — Justificación de las variables (puntos 1-5)
    // La justificación de D_ACS por el CTE lleva dos tablas: con ella el Anexo I no
    // cabe en la misma página que la justificación de los SCOP. El modo MANUAL es un
    // párrafo, así que no obliga a partir.
    // Vía FM: la D_ACS es d_ACS · S (Anexo III), un párrafo: nunca obliga a partir.
    const acsDemandHeavy = !fm && tieneAcs && (acsMode === ACS_METHOD.CTE || acsMode === ACS_METHOD.LITROS);
    const pJ = (html, mb = '6px') => `<p style="margin:0 0 ${mb};font-size:12.5px;color:#4a4a44;line-height:1.55;">${html}</p>`;
    const anexoIBlockFm = (() => {
        const r = fm?.res;
        if (!r) return '';
        const b = (t) => `<b style="color:#1A1A1A;">${t}</b>`;
        const ceePost = r.dcalFuente === 'cee_final'
            ? 'el certificado de eficiencia energética posterior a la actuación'
            : 'el certificado de eficiencia energética del edificio';
        const dcalTxt = r.clase === 'unifamiliar'
            ? (r.dcalTope != null
                ? `En edificio unifamiliar se toma el mínimo entre esa demanda y el doble del valor de referencia de la tabla del anexo (${r.provinciaNombre}, año de construcción ${r.yearLabel}: ${fm.dcalRefStr} kWh/m²·año): D<sub>CAL</sub> = mín (${fm.dcalBrutaStr} ; 2 × ${fm.dcalRefStr} = ${fm.dcalTopeStr}) = ${b(`${dcal} kWh/m²·año`)}.`
                : `En edificio unifamiliar se toma el mínimo entre esa demanda y el doble del valor de referencia de la tabla del anexo, que no publica valor para esta provincia: D<sub>CAL</sub> = ${b(`${dcal} kWh/m²·año`)}.`)
            : `Al no tratarse de un edificio unifamiliar, el valor de la D<sub>CAL</sub> es el que arroja el certificado: D<sub>CAL</sub> = ${b(`${dcal} kWh/m²·año`)}.`;
        return `
        ${sectionTitle(`Anexo I · Justificación de las variables — apartado 4 de la ficha ${cifoLabel}`, '20px')}

        ${subLabel('1. Demanda específica de calefacción D<sub>CAL</sub>', '#6E6E66', '14px')}
        ${pJ(`Conforme al ${fmAnexo.dcal} de la ficha ${cifoLabel}, la demanda específica de energía en calefacción por unidad de superficie útil habitable es la que arroja ${ceePost}, en su anexo II: ${b(`${fm.dcalBrutaStr} kWh/m²·año`)}. ${dcalTxt} El certificado ha sido elaborado y firmado por técnico competente, de acuerdo con lo dispuesto en el RD 390/2021, de 1 de junio.`)}

        ${subLabel('2. Superficie útil habitable S', '#6E6E66', '14px')}
        ${pJ(`Superficie útil habitable del edificio o vivienda a la que da suministro la bomba de calor, según ${ceePost} (${fmAnexo.dacs} de la ficha): S = ${b(`${sStr} m²`)}.`)}

        ${subLabel('3. Demanda de energía en ACS D<sub>ACS</sub>', '#6E6E66', '14px')}
        ${tieneAcs
            ? pJ(`Según el ${fmAnexo.dacs} de la ficha, D<sub>ACS</sub> = d<sub>ACS</sub> · S, con una demanda específica media d<sub>ACS</sub> de 11 kWh/(m²·año) en edificio unifamiliar o piso con sistema individual y de 16 kWh/(m²·año) en edificio con sistema centralizado. Para ${String(r.tipologiaLabel || '').toLowerCase()}: D<sub>ACS</sub> = ${fm.dAcsEspStr} × ${sStr} = ${b(`${dacsStr} kWh/año`)}.`)
            : `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:14px;text-align:center;font-size:13px;color:#6E6E66;font-weight:700;">No se actúa sobre el ACS · No aplica</div>`}

        ${subLabel(`4. Rendimiento de la caldera ${fm.esHib ? 'hibridada' : 'sustituida'} <span style="text-transform:none;">η<sub>i</sub></span>`, '#6E6E66', '14px')}
        ${pJ(`Se ha utilizado un rendimiento estacional de ${b(etaStr)}, el que asigna el ${fmAnexo.eta} «Rendimiento de caldera ${fm.esHib ? 'hibridada' : 'sustituida'}» de la ficha ${cifoLabel} (tabla «Rendimiento estacional por defecto basado en el combustible, la antigüedad y el tipo de caldera») a una caldera de ${b(calExTipo)}.`)}

        ${subLabel('5. Coeficiente corrector con factor multiplicador <span style="text-transform:none;">f<sub>M</sub></span>', '#6E6E66', '14px')}
        ${pJ(`La ficha ${cifoLabel} fija el coeficiente según la tipología del edificio: 2 en edificio unifamiliar, 2,5 en piso con sistema individual y 3 en edificio con sistema centralizado. ${fmInercia
            ? `La actuación se realiza en ${b(String(r.tipologiaLabel || '—').toLowerCase())}, tipología que declara la empresa instaladora en la hoja «Declaraciones de la empresa instaladora» de este certificado (apartado 3, documento 1)`
            // Hibridación: no lleva esa hoja (no tiene inercia), así que la declaración
            // del documento 1 va aquí mismo, en el certificado que firma el instalador.
            : `La empresa instaladora ${b('declara responsablemente')} (apartado 3, documento 1) que la actuación se ha realizado en ${b(String(r.tipologiaLabel || '—').toLowerCase())} y que no ha modificado la tipología de la instalación térmica existente (centralizada o individual)`}${fm.vulnerable ? `, habitado por un consumidor vulnerable, para el que la ficha ${cifoLabel} lo multiplica por 1,5` : ''}: f<sub>M</sub> = ${b(fm.fmStr)}.`, '0')}
    `;
    })();
    const anexoIBlock = fm ? anexoIBlockFm : `
        ${sectionTitle(`Anexo I · Justificación de las variables — apartado 3 de la ficha ${cifoLabel}`, '20px')}

        ${subLabel('1. Factor de ponderación F<sub>P</sub>')}
        <p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;">Este valor es 1, tal y como indica la ficha ${cifoLabel}.</p>

        ${subLabel('2. Justificación de D<sub>CAL</sub>', '#6E6E66', '16px')}
        ${tieneCalefaccion
            ? `<p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;">El valor de la demanda de calefacción se ha determinado directamente a partir del Certificado de Eficiencia Energética del Edificio, tal como se establece en la ficha ${cifoLabel}. Dicho certificado ha sido elaborado y firmado por un técnico competente, de acuerdo con lo dispuesto en el RD 390/2021, de 1 de junio.</p>`
            : `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:18px;text-align:center;font-size:13px;color:#6E6E66;font-weight:700;">No se actúa sobre la calefacción · No aplica<div style="margin-top:6px;font-weight:400;font-size:11.5px;line-height:1.5;">El servicio de calefacción se mantiene con el generador existente: AE<sub>C</sub> = 0 y la demanda de calefacción no se incluye en la fórmula del ahorro.</div></div>`}

        ${subLabel('3. Justificación de la superficie S', '#6E6E66', '16px')}
        <p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;">La superficie se ha obtenido directamente del Certificado de Eficiencia Energética adjunto a este expediente CAE.</p>

        ${subLabel('4. Justificación de la demanda de ACS D<sub>ACS</sub>', '#6E6E66', '16px')}
        ${!tieneAcs
            ? `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:18px;text-align:center;font-size:13px;color:#6E6E66;font-weight:700;">No se actúa sobre el ACS · No aplica${acsTermoFuera ? `<div style="margin-top:6px;font-weight:400;font-size:11.5px;line-height:1.5;">El ACS pasa a producirse con un termo eléctrico (efecto Joule, rendimiento = 1), fuera del alcance de la actuación: D<sub>ACS</sub> = 0 en la fórmula del ahorro.</div>` : ''}</div>`
            : acsMode === ACS_METHOD.MANUAL
            // Sector terciario: la demanda de ACS de un hotel, una residencia o un
            // gimnasio va por plaza/servicio (Anexo V de la ficha) o la fija el
            // proyecto, así que se aporta como dato del expediente, no por fórmula.
            ? `<p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;line-height:1.6;">La demanda anual de agua caliente sanitaria del edificio es de <b style="color:#1A1A1A;">${dacsStr} kWh/año</b>, determinada conforme al Anexo V de la ficha ${cifoLabel} (demanda anual de ACS) a partir del uso y de la ocupación reales del edificio recogidos en el proyecto de la instalación térmica, que se aporta como documentación justificativa del expediente CAE.</p>`
            : acsMode === ACS_METHOD.XML
            ? `<p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;line-height:1.6;">La demanda de ACS ha sido calculada según el archivo .xml del certificado de eficiencia energética${acsFaseStr} cuyo valor es <b style="color:#1A1A1A;">${acsPorM2Str} kWh/m²·año</b>, que multiplicado por la superficie habitable (<b style="color:#1A1A1A;">${acsSupStr} m²</b>) da como resultado <b style="color:#1A1A1A;">${dacsStr} kWh/año</b>.</p>`
            // Litros/día declarados por el propio certificado. Aquí NO interviene la
            // ocupación: el dato ya es el consumo diario del edificio, así que la
            // fórmula del Anejo F se aplica sin el tramo D_L/D · N_P. Se dice de
            // dónde sale (el CEE aportado), que es lo que lo separa de una estimación.
            : acsMode === ACS_METHOD.LITROS
            ? `
            <p style="margin:0 0 10px;font-size:12.5px;color:#4a4a44;line-height:1.6;">La demanda diaria de agua caliente sanitaria es de <b style="color:#1A1A1A;">${litrosDiaStr} litros/día a 60 °C</b>, valor que consta en el <b style="color:#1A1A1A;">Certificado de Eficiencia Energética${litrosFaseStr}</b> aportado a este expediente CAE (apartado <i>«Instalaciones de Agua Caliente Sanitaria»</i>), elaborado y firmado por técnico competente de acuerdo con lo dispuesto en el RD 390/2021, de 1 de junio. A partir de ella, la demanda anual se obtiene según el Anejo F del documento de Ahorro de Energía HE, del Código Técnico de la Edificación (año 2022):</p>
            <div style="text-align:center;margin:10px 0;font-weight:800;font-size:15px;background:#FBF6EE;border-radius:10px;padding:8px;">D<sub>ACS</sub> = D<sub>L/D</sub> · C<sub>e</sub> · 365 · ΔT</div>
            ${rowsBox(`
                ${kv('D<sub>ACS</sub>', 'Demanda de energía anual para ACS (kWh/año)')}
                ${kv('D<sub>L/D</sub>', 'Demanda diaria de ACS a 60 °C (litros/día), según el certificado de eficiencia energética del edificio')}
                ${kv('C<sub>e</sub>', 'Calor específico (agua) = 0,001162 kWh/kg·°C')}
                ${kv('ΔT', 'Salto térmico con instalaciones a 60°C de acumulación = 60°C − 14°C = 46°C', true)}
            `)}
            <div style="margin-top:12px;">
                ${rowsBox(`
                    ${kv('Litros/día a 60 °C', litrosDiaStr)}
                    ${kv('C<sub>e</sub> · 365 · ΔT', '0,001162 · 365 · 46')}
                    ${kv('D<sub>ACS</sub> (resultado)', `<b style="color:#4d6a12;">${dacsStr} kWh/año</b>`, true)}
                `)}
            </div>
            <p style="margin:12px 0 0;font-size:11px;color:#6E6E66;">Al tratarse de la demanda diaria declarada por el propio certificado, no procede aplicar la estimación por ocupación de la tabla c del Anejo F: el valor de partida corresponde ya al consumo del edificio, y el salto térmico considerado (ΔT = 46 °C) es coherente con la temperatura de acumulación de 60 °C a la que está referida dicha demanda.</p>
            `
            : `
            <p style="margin:0 0 10px;font-size:12.5px;color:#4a4a44;">Según el Anejo F del documento de Ahorro de Energía HE, del Código Técnico de la Edificación (año 2022):</p>
            <div style="text-align:center;margin:10px 0;font-weight:800;font-size:15px;background:#FBF6EE;border-radius:10px;padding:8px;">D<sub>ACS</sub> = D<sub>L/D</sub> · N<sub>P</sub> · C<sub>e</sub> · 365 · ΔT</div>
            ${rowsBox(`
                ${kv('D<sub>ACS</sub>', 'Demanda de energía anual para ACS (kWh/año)')}
                ${kv('D<sub>L/D</sub>', 'Ver tabla c · Anejo F Demanda orientativa de ACS para residencial privado')}
                ${kv('N<sub>P</sub>', 'Número de personas consideradas')}
                ${kv('C<sub>e</sub>', 'Calor específico (agua) = 0,001162 kWh/kg·°C')}
                ${kv('ΔT', 'Salto térmico con instalaciones a 60°C de acumulación = 60°C − 14°C = 46°C', true)}
            `)}
            <div style="margin-top:12px;">
                ${rowsBox(`
                    ${kv('Nº de habitaciones', numRooms)}
                    ${kv('Nº de personas', numPeople)}
                    ${kv('Litros persona/día', '28')}
                    ${kv('C<sub>e</sub> · CTE · ΔT', '0,001162 · 365 · 46')}
                    ${kv('D<sub>ACS</sub> (resultado)', `<b style="color:#4d6a12;">${dacsStr} kWh/año</b>`, true)}
                `)}
            </div>
            <p style="margin:12px 0 0;font-size:11px;color:#6E6E66;">La estimación de la demanda diaria de Agua Caliente Sanitaria (ACS) se ha realizado conforme a los criterios y valores orientativos establecidos en el Anejo F del Documento Básico de Ahorro de Energía HE del Código Técnico de la Edificación (CTE DB-HE, versión 2022).</p>
            `}

        ${tienePiscina ? `
        ${subLabel('5. Justificación de la demanda de piscina D<sub>CAP</sub>', '#6E6E66', '16px')}
        <p style="margin:0 0 6px;font-size:12.5px;color:#4a4a44;line-height:1.6;">La demanda anual de energía térmica para el calentamiento del agua de la piscina es de <b style="color:#1A1A1A;">${dcapStr} kWh/año</b>, obtenida de los datos de la instalación existente, conforme admite la ficha ${cifoLabel}, o en su defecto según la metodología de cálculo del Anexo III del <i>Pliego de Condiciones Técnicas de Instalaciones de Baja Temperatura</i> del IDAE.</p>
        ` : ''}

        ${subLabel(`${tienePiscina ? 6 : 5}. Justificación rendimiento de caldera de combustión η<sub>i</sub>`, '#6E6E66', '16px')}
        <p style="margin:0;font-size:12.5px;color:#4a4a44;">Se ha utilizado un rendimiento estacional de <b style="color:#1A1A1A;">${etaStr}</b>, al tratarse de una caldera de <b style="color:#1A1A1A;">${calExTipo}</b>, siguiendo las indicaciones del Ministerio para la Transición Ecológica y el Reto Demográfico recogidas en los criterios de verificación "24/11.03: Rendimientos estacionales vs. nominales en fichas IND040, RES060, RES090-099, TER100 y TER170-179".${isTer173 ? ` El valor procede de la tabla B.3 <i>«Rendimiento estacional por defecto basado en el combustible, la antigüedad y el tipo de caldera»</i> que recoge el <b>Anexo VIII de la propia ficha TER173</b> para el caso —el de esta actuación— en que no se dispone del rendimiento estacional sobre energía primaria de la instalación existente.` : ''}</p>
        ${etaAcsPropio ? `
        <p style="margin:6px 0 0;font-size:12.5px;color:#4a4a44;"><b style="color:#1A1A1A;">η<sub>ACS</sub> del sistema de ACS existente:</b> el certificado de eficiencia energética inicial declara el agua caliente sanitaria con un equipo distinto de la caldera, <b style="color:#1A1A1A;">${acsExTipo}</b>, de rendimiento <b style="color:#1A1A1A;">${etaAcsStr}</b>, que es el que se aplica en el término de ACS: D<sub>ACS</sub>·(1/η<sub>ACS</sub> − 1/SCOP<sub>dhw</sub>).</p>
        ` : ''}
    `;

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
        // El anexo donde la ficha define el cálculo del SCOP cambia con la ficha:
        // RES060 → Anexo IV · RES093 → Anexo II · TER100/TER173 → Anexos II y III.
        const anexoRef = fm
            ? `${fm.ordenEta} del ${fmAnexo.scop} de la ficha ${cifoLabel}`
            : isTerciario
            ? `Anexos II y III de la ficha ${cifoLabel}`
            : `Anexo ${isHybrid ? 'II' : 'IV'} de la ficha ${cifoLabel}`;
        return scopBox(
            `Justificación del SCOP en ${label} — ${anexoRef}`,
            `SCOP = CC · (${etaVar} + F(1) + F(2))`,
            `${svRow('CC', 'Coeficiente de conversión', '2,5')}
             ${svRow(etaVar, `Eficiencia energética estacional de ${label.toLowerCase()} (obtenida de la ${fichaEprel} — clima ${(isAcs ? climaScopAcs : climaScopCal).toLowerCase()}${isAcs ? ' y perfil ACS' : emitterScopContext(inst.tipo_emisor)})`, `${etaValue}%`)}
             ${svRow('F(1)', 'Factor de corrección por tecnología (bombas de calor aerotérmicas)', '3%')}
             ${svRow('F(2)', 'Factor de corrección por clima (bombas de calor aerotérmicas)', '0%')}
             ${scopResult(`Cálculo: SCOP = 2,5 · (${etaValue}% + 3% + 0%) = ${totalPercentage}% &nbsp;→&nbsp; SCOP en ${label}`, scopStr)}`
        );
    };

    // Qué anexo define el cálculo del SCOP_dhw en cada ficha. Se usa en el recuadro
    // y otra vez en la página donde se amplía la placa: tienen que decir lo mismo.
    const anexoViRef = fm
        ? `${fm.ordenCop} del ${fmAnexo.scop} de la ficha ${cifoLabel} (bomba de calor con depósito de ACS que no forma parte de un conjunto: COP<sub>nominal</sub> × FP × FC)`
        : isTer173
        ? 'Anexo II de la ficha TER173 (bombas de calor aerotérmicas y depósitos no suministrados como conjunto)'
        : isTerciario
        ? 'Anexo IV de la ficha TER100 (Caso 3: bombas de calor aerotérmicas y depósitos no suministrados como conjunto)'
        : 'Anexo VI de la ficha RES060 (Caso 3: bomba de calor aerotérmica con depósito de ACS no suministrado como conjunto)';

    const renderAcsScopJustification = () => {
        // Termo eléctrico: efecto Joule → rendimiento 1 por definición. No hay SCOP
        // que justificar ni ficha técnica que aportar.
        if (acsEsTermo) {
            return scopCallout('Rendimiento del equipo de ACS = 1,00. El agua caliente sanitaria se produce por efecto Joule (resistencia eléctrica), cuyo rendimiento es la unidad por definición: no procede el cálculo de un SCOP estacional.');
        }
        const acsEprelUrl = inst.misma_aerotermia_acs ? inst.aerotermia_cal?.url_eprel : inst.aerotermia_acs?.url_eprel;
        const acsFtUrl   = inst.misma_aerotermia_acs ? inst.aerotermia_cal?.url_ficha  : inst.aerotermia_acs?.url_ficha;

        if (metodoAcs === 'conjunto') {
            const { etaStr: etaWh, calculo } = etaWhAnexoIv(scopAcsRaw);
            const fichaEprel = acsEprelUrl
                ? `<a href="${acsEprelUrl}" style="color: #0000EE; text-decoration: underline;">Ficha EPREL</a>`
                : 'Ficha EPREL';
            return scopBox(
                `Justificación del SCOP en ACS — ${fm ? `${fm.ordenEta} del ${fmAnexo.scop} ficha ${cifoLabel}` : isTerciario ? `Anexo II ficha ${cifoLabel}` : 'Anexo IV ficha RES060'} (depósito ACS en conjunto con la BdC)`,
                `SCOP<sub>dhw</sub> = CC · η<sub>wh</sub>`,
                `${svRow('CC', 'Coeficiente de conversión', '2,5')}
                 ${svRow('η<sub>wh</sub>', `Eficiencia energética de caldeo de agua (obtenida de la ${fichaEprel} — clima ${climaScopAcs.toLowerCase()} y perfil ACS)`, `${etaWh}%`)}
                 ${scopResult(`Cálculo: SCOP<sub>dhw</sub> = ${calculo} &nbsp;→&nbsp; SCOP en ACS`, scopAcsStr)}`
            );
        }

        if (metodoAcs === 'independiente') {
            // Recuadro + placa: FUENTE ÚNICA con el Certificado RES080 (arriba).
            return scopAcsAnexoViHtml({
                zoneStr, zoneLabel, scopAcsRaw, scopAcsStr, acsFtUrl,
                anexoRef: anexoViRef, placaSrc, placaRecorte, terciario: isTerciario,
                // Vía FM: la misma cuenta con los nombres del Anexo I de la ficha FM.
                fmCop: !!fm,
            });
        }

        if (fm) return scopCallout(`SCOP en ACS = ${scopAcsStr}. Es el que facilita el fabricante de la bomba de calor (1.º del ${fmAnexo.scop} de la ficha ${cifoLabel}; en ACS, al menos el de la zona climática media), según la ficha técnica que se entregará como anexo al expediente CAE.`);
        return scopCallout(`SCOP en ACS = ${scopAcsStr}. Según la ficha técnica aportada por el fabricante que se entregará como anexo al expediente CAE.`);
    };

    // La numeración de los apartados se calcula: en TER100 puede haber un apartado
    // extra (D_CAP) antes y otro después (SCOP_pwh), y los índices fijos se descuadran.
    const nEta = tienePiscina ? 6 : 5;
    const nScopCal = nEta + 1;
    const nScopAcs = nEta + 2;
    const nScopPool = nEta + 3;

    const scopJustBlock = `
        ${subLabel(`${nScopCal}. Coeficiente de rendimiento estacional de la bomba de calor en calefacción SCOP<sub>bdc</sub>`, '#6E6E66', '20px')}
        ${!tieneCalefaccion
            ? scopCallout('SCOP en Calefacción = no aplica. La calefacción queda fuera del alcance de la actuación: el generador existente se mantiene y AE<sub>C</sub> no computa en el ahorro.')
            : `<div style="border:1px solid #E9E9E1;border-radius:16px;padding:16px 20px;display:grid;grid-template-columns:1fr 1fr;gap:10px 24px;font-size:12.5px;">
            <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #E4E4DC;padding-bottom:8px;"><span style="color:#6E6E66;">Ubicación de la instalación</span><span style="font-weight:700;">Zona climática ${zoneStr} (DB-HE CTE)</span></div>
            <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #E4E4DC;padding-bottom:8px;"><span style="color:#6E6E66;">Condiciones en calefacción</span><span style="font-weight:700;">${climaScopCal}</span></div>
            <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #E4E4DC;padding-bottom:8px;"><span style="color:#6E6E66;">Tipo de bomba de calor</span><span style="font-weight:700;">Aerotérmica</span></div>
            <div style="display:flex;justify-content:space-between;border-bottom:1px dashed #E4E4DC;padding-bottom:8px;"><span style="color:#6E6E66;">Sistema de distribución</span><span style="font-weight:700;">${emiLabel}</span></div>
        </div>
        ${metodoCal === 'eprel'
            ? renderEprelJustification(false)
            : fm
            ? scopCallout(`SCOP en Calefacción = ${scopCalStr}. Es el que facilita el fabricante de la bomba de calor a la temperatura de impulsión de la instalación (W${getEmitterTemp(inst.tipo_emisor)}, ${String(emiLabel).replace(/\s*\(.*\)$/, '').toLowerCase()}), en clima ${String(climaScopCal).toLowerCase()} (1.º del ${fmAnexo.scop} de la ficha ${cifoLabel}, que en calefacción considera cálidas las zonas ${fm.esHib ? 'A, B, C y D' : 'B, C y D'} y media la zona E), según la ficha técnica que se entregará como anexo al expediente CAE.`)
            : scopCallout(`SCOP en Calefacción = ${scopCalStr}. Según la ficha técnica aportada por el fabricante que se entregará como anexo al expediente CAE.`)
        }`}

        ${subLabel(`${nScopAcs}. Rendimiento estacional SCOP<sub>dhw</sub>`, '#6E6E66', '20px')}
        ${tieneAcs
            ? renderAcsScopJustification()
            : acsTermoFuera
            ? scopCallout('SCOP en ACS = no aplica. El ACS queda fuera del alcance de la actuación: se produce con un termo eléctrico (efecto Joule, rendimiento = 1), que no computa en el ahorro.')
            : scopCallout('SCOP en ACS = no aplica.')}

        ${tienePiscina ? `
        ${subLabel(`${nScopPool}. Rendimiento estacional en calentamiento de piscina SCOP<sub>pwh</sub>`, '#6E6E66', '20px')}
        ${scopCallout(`SCOP<sub>pwh</sub> = ${scopPoolStr}. Coeficiente de eficiencia estacional para el calentamiento de agua de piscina, determinado conforme al Anexo VII de la ficha ${cifoLabel} (condiciones generales para el cálculo del coeficiente de eficiencia estacional sobre energía final) a partir de la ficha técnica del fabricante del equipo${pisNuMarca !== '—' ? ` <b>${pisNuMarca}${pisNuMod !== '—' ? ` ${pisNuMod}` : ''}</b>` : ''}, que se entrega como anexo al expediente CAE.`)}
        ` : ''}
    `;

    const scopHeavy = metodoCal === 'eprel'
        || (tieneAcs && (metodoAcs === 'conjunto' || metodoAcs === 'independiente'));
    // Con piscina hay un apartado extra en cada bloque (D_CAP y SCOP_pwh): se parte.
    // Vía FM: su Anexo I (tope del Anexo IV, d_ACS · S, f_M) no cabe con los SCOP en
    // la misma hoja —se pasaba 98px con UN equipo (check_cifo_paginas.mjs)—: se parte siempre.
    const splitAnexoScop = acsDemandHeavy || scopHeavy || tienePiscina || !!fm;
    if (splitAnexoScop) {
        pages.push(`<div class="doc-page">${pageHeader}${anexoIBlock}${footer}</div>`);
        pages.push(`<div class="doc-page">${pageHeader}${scopJustBlock}${footer}</div>`);
    } else {
        pages.push(`<div class="doc-page">${pageHeader}${anexoIBlock}${scopJustBlock}${footer}</div>`);
    }

    // PÁGINA (RES093 y TER173): Coeficiente de cobertura por bivalencia.
    //
    // Las dos fichas de hibridación en paralelo desarrollan el MISMO procedimiento y
    // leen la MISMA tabla de coeficientes (comparada valor a valor). Lo único que
    // cambia es de qué ficha es y en qué anexo vive: Anexo III en la RES093 y
    // Anexo IV en la TER173 — `cbAnexo`. Por eso hay un apartado y no dos: dos
    // redacciones del mismo cálculo acabarían diciendo cosas distintas.
    if (isHybrid) {
        // Vía FM: la tabla es la del Anexo V de su ficha, sin el tope del 95 % de la
        // vigente: «100 % o superior» → C_b = 1, y hasta el 15 %, 0.
        const cbAnexo = fm ? 'V' : data.cbAnexo;
        const topeCov = !fm && coveragePct >= 95;
        const cappedNote = fm
            ? (coveragePct > 100
                ? obsBox(`<p style="margin:0;"><b>Nota:</b> El porcentaje de cobertura calculado (${coveragePctStr}%) es superior al 100%. La tabla del ${fmAnexo.cb} de la ficha ${cifoLabel} asigna a «100 % o superior» un C<sub>b</sub> de 1.</p>`, '10px')
                : '')
            : topeCov
            ? obsBox(`<p style="margin:0;"><b>Nota:</b> El porcentaje de cobertura calculado (${coveragePctStr}%) es superior al 95%. Conforme al Anexo ${cbAnexo} de la ficha ${cifoLabel}, el valor máximo aplicable es el 95% (límite de la tabla de bivalencia).</p>`, '10px')
            : '';

        // La cobertura admite dos determinaciones: por CARGA DE DISEÑO PARA CALEFACCIÓN
        // (P_designh = Q_H / H_HE, procedimiento del Reglamento (UE) 813/2013) o por
        // POTENCIA NOMINAL DE LA CALDERA existente. El desarrollo es muy distinto:
        // el primero necesita justificar de dónde salen las horas equivalentes y ocupa
        // dos páginas; el segundo cabe en una. Por eso se arman por separado.
        const esPorCaldera = hybridMethod === HYBRID_METHODS.CALDERA;

        const formulaBox = (html) => `<div style="text-align:center;margin:6px 0;font-weight:800;font-size:13px;background:#FBF6EE;border-radius:10px;padding:8px;">${html}</div>`;
        const quoteBox = (html) => `<div style="margin:8px 0 2px;padding:10px 16px;border-left:3px solid #93C01F;background:#F7F7F1;border-radius:0 10px 10px 0;font-size:11.5px;line-height:1.55;color:#4a4a44;font-style:italic;">${html}</div>`;
        const cite = (t) => `<p style="margin:0 0 8px;font-size:9.5px;color:#8a8a80;">${t}</p>`;
        const par = (html) => `<p style="margin:0 0 6px;font-size:12px;line-height:1.55;color:#4a4a44;">${html}</p>`;
        // Enlace al texto oficial. El verificador tiene que poder abrir la norma desde
        // el propio certificado: en PDF el <a> es clicable, y la URL se imprime aparte
        // en la lista de referencias para que también sirva en papel.
        const link = (url, txt) => `<a href="${url}" style="color:#4d6a12;text-decoration:underline;">${txt}</a>`;
        // Boletín Oficial del Estado — recopilación del DOUE L 239 de 6.9.2013, donde
        // se publicaron los dos reglamentos (811/2013 en L 239/1-82, 813/2013 en
        // L 239/136-161). Verificado sobre el propio PDF: la letra c) del Anexo III
        // del 813/2013 está en la pág. L 239/153 y la del Anexo VII del 811/2013 en
        // la pág. L 239/72.
        const URL_813 = 'https://www.boe.es/doue/2013/239/L00136-00161.pdf';
        const URL_811 = 'https://www.boe.es/doue/2013/239/L00001-00082.pdf';

        // Condiciones en las que se declara el SCOP adoptado. Tienen que ser las de la
        // MISMA temporada de referencia que las horas equivalentes: un SCOP de una
        // temporada con las horas de otra no es defendible. Las dos salen de la misma
        // decisión (`resolveClimateSeason`), así que aquí no se elige nada.
        const esCalido = climateSeason === 'calido';
        const tempLabel = esCalido ? 'condiciones climáticas más cálidas' : 'condiciones climáticas medias';
        const emiTemp = getEmitterTemp(inst.tipo_emisor);
        const parAgua = emiTemp === 35 ? '30/35' : emiTemp === 55 ? '47/55' : `${emiTemp - 5}/${emiTemp}`;
        const condScop = esEmisorAire(inst.tipo_emisor)
            ? tempLabel
            : `${tempLabel}; temperatura de agua entrada/salida ${parAgua} °C`;
        const fuenteScop = metodoCal === 'eprel'
            ? 'el registro EPREL del equipo declara'
            : 'la ficha técnica del fabricante declara';
        const condPotencia = esEmisorAire(inst.tipo_emisor) ? 'UNE-EN 14511' : `UNE-EN 14511, A7/W${emiTemp}`;
        // "2.066" con separador de millar: es-ES no agrupa los números de 4 cifras.
        const hHEStr = String(thZone).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        // La comprobación de coherencia solo AFIRMA algo cuando el resultado cae en el
        // rango propio de vivienda existente. Fuera de él se da el dato y nada más:
        // un certificado no puede sostener una conclusión que sus propios números
        // desmienten — es lo primero que el verificador cruza.
        const coherenciaTxt = pEspecificaNum >= 40 && pEspecificaNum <= 130
            ? `, orden de magnitud propio de una vivienda existente sin actuación sobre la envolvente, lo que confirma la representatividad del resultado`
            : '';

        // El impreso oficial de la TER173 no reserva casilla para el C_b: su tabla de
        // resultado son AE_C · AE_ACS · AE_CAP · AE_TOTAL · D_i. Así que el total que
        // figura en la ficha NO es la suma de los tres sumandos que ella misma
        // imprime, y este certificado es el ÚNICO sitio donde esa diferencia se
        // explica — es lo primero que cruza quien la revisa.
        const notaImpreso = !isTer173 ? '' : obsBox(`<p style="margin:0;"><b>Sobre la ficha TER173.</b> Su impreso oficial no reserva casilla para el C<sub>b</sub>: la tabla de resultado del apartado 4 recoge AE<sub>C</sub>, AE<sub>ACS</sub>, AE<sub>CAP</sub>, AE<sub>TOTAL</sub> y D<sub>i</sub>. Por eso el AE<sub>TOTAL</sub> que figura en la ficha (<b>${aeKwhVal} kWh/año</b>) no coincide con la suma de sus tres sumandos (${aeSinCbStr} kWh/año): la diferencia es exactamente la ponderación por bivalencia que se desarrolla en este apartado, conforme al apartado 4 de la propia ficha.</p>`, '12px');

        const cbTable = `
                <div style="border-radius:16px;overflow:hidden;border:1px solid #E9E9E1;">
                    <table class="cmp" style="width:100%;border-collapse:collapse;font-size:12px;"><tbody>
                        <tr><td colspan="2" style="padding:8px 16px;background:#1A1A1A;color:#fff;font-weight:700;font-size:10.5px;letter-spacing:.5px;text-transform:uppercase;">Coeficiente de cobertura por bivalencia — valor aplicado</td></tr>
                        <tr><td style="text-align:center;padding:6px 10px;background:#F7F7F1;color:#6E6E66;font-weight:700;font-size:10px;text-transform:uppercase;">${esPorCaldera ? 'Cobertura potencia térmica BdC sobre caldera existente' : 'Cobertura de la BdC sobre la carga de diseño para calefacción'}</td><td style="text-align:center;padding:6px 10px;background:#F7F7F1;color:#6E6E66;font-weight:700;font-size:10px;text-transform:uppercase;">C<sub>b</sub></td></tr>
                        <tr><td style="text-align:center;font-weight:800;font-size:15px;background:#FBF6EE;padding:10px;">${appliedCovStr}%${topeCov || (fm && coveragePct > 100) ? ' · valor aplicado' : ''}</td><td style="text-align:center;font-weight:900;font-size:16px;background:#F3F8E6;color:#4d6a12;">${cbStr}</td></tr>
                    </tbody></table>
                </div>`;

        if (esPorCaldera) {
            pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${subLabel('8. Coeficiente de cobertura por bivalencia C<sub>b</sub>', '#6E6E66', '20px')}
                ${par(`La ficha técnica ${cifoLabel} establece que el ahorro de energía se pondera mediante el coeficiente de cobertura por bivalencia (C<sub>b</sub>), que refleja la fracción de la demanda de energía térmica anual cubierta por la bomba de calor cuando ésta opera combinada con el generador auxiliar de combustión (caldera) formando un sistema híbrido. En esta actuación dicha fracción se determina por la relación entre la potencia térmica de la bomba de calor instalada y la potencia nominal de la caldera existente, obteniéndose el valor de C<sub>b</sub> de la tabla del Anexo ${cbAnexo} de la ficha ${cifoLabel}:`)}

                ${subLabel('Paso 1 — Potencia nominal de la caldera existente (P<sub>caldera</sub>)', '#6E6E66', '16px')}
                ${par('La caldera de combustión existente permanece en la instalación como generador auxiliar del sistema híbrido. Su potencia nominal, según la placa de características del equipo, es:')}
                ${formulaBox(`P<sub>caldera</sub> = <span style="color:#4d6a12;">${pCalderaKwStr} kW</span>`)}

                ${subLabel('Paso 2 — Porcentaje de cobertura de la bomba de calor', '#6E6E66', '16px')}
                ${par('El porcentaje de cobertura expresa la fracción de la potencia térmica del generador sustituido que aporta la bomba de calor instalada:')}
                ${formulaBox(`% cobertura = ${pbdcKwStr} kW / ${pCalderaKwStr} kW = <span style="color:#4d6a12;">${coveragePctStr}%</span>`)}
                ${cappedNote}

                ${subLabel('Paso 3 — Valor de C<sub>b</sub> aplicado', '#6E6E66', '16px')}
                ${par(`Aplicando el ${appliedCovStr}% en la tabla del Anexo ${cbAnexo} de la ficha ${cifoLabel}:`)}
                ${cbTable}
                ${notaImpreso}
                ${footer}
            </div>
        `);
        } else {
            // Determinación por CARGA DE DISEÑO. El procedimiento se apoya en el
            // Reglamento (UE) 813/2013 (Q_H = P_designh × H_HE), que es la norma de
            // aplicación directa y el marco al que remiten las propias fichas: las
            // "horas equivalentes por zona climática" de las fichas RES220/RES230 que
            // se usaban antes no son la H_HE de este procedimiento.
            pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${subLabel('8. Coeficiente de cobertura por bivalencia C<sub>b</sub>', '#6E6E66', '20px')}
                ${par(`La ficha ${cifoLabel} <b>[R4]</b> establece que el ahorro de energía se pondera mediante el coeficiente de cobertura por bivalencia (C<sub>b</sub>), definido como <i>«el porcentaje de la demanda de energía térmica anual cubierta por bombas de calor cuando está combinada con generadores auxiliares (calderas) formando un sistema híbrido»</i>. Su valor se obtiene de la tabla del <b>Anexo ${cbAnexo}</b> de la ficha, cuya variable de entrada es el <i>«porcentaje de potencia térmica nominal de bomba de calor sobre la potencia térmica total necesaria en proyecto»</i>, interpolando linealmente entre los valores más próximos de la tabla.`)}
                ${par(`Para determinar la <b>potencia térmica total necesaria en proyecto</b> se aplica el procedimiento establecido en el <b>${link(URL_813, 'Reglamento (UE) n.º 813/2013')} [R1]</b>, norma de aplicación directa que define tanto la carga de diseño para calefacción como las horas anuales equivalentes en modo activo, y que constituye el marco ${fm ? `de los reglamentos de ecodiseño a los que remite el ${fmAnexo.scop} de la propia ficha ${cifoLabel} <b>[R4]</b> (SCOP según la UNE-EN 14825)` : `al que remite expresamente el Anexo II de la propia ficha ${cifoLabel} <b>[R4]</b>${isTer173 ? '' : ' y el Anexo V de la ficha RES060 <b>[R5]</b>'}`}.`)}

                ${subLabel('Paso 1 — Horas anuales equivalentes en modo activo (H<sub>HE</sub>)', '#6E6E66', '18px')}
                ${par(`El ${link(URL_813, 'Reglamento (UE) n.º 813/2013')} <b>[R1]</b>, <b>Anexo III, punto 4, letra c)</b>, establece literalmente:`)}
                ${quoteBox('«La demanda anual de calor de referencia Q<sub>H</sub> será la carga de diseño para calefacción P<sub>designh</sub> multiplicada por las horas anuales equivalentes en modo activo H<sub>HE</sub> de 2 066.»')}
                ${cite(`— Reglamento (UE) n.º 813/2013, Anexo III, punto 4, letra c) — ${link(URL_813, 'DOUE L 239 de 6.9.2013, pág. L 239/153')} [R1]`)}
                ${par(`El ${link(URL_811, 'Reglamento Delegado (UE) n.º 811/2013')} <b>[R2]</b>, Anexo VII, punto 4, letra c) (pág. L 239/72), recoge la misma relación para las tres temporadas de calefacción de referencia, con valores de H<sub>HE</sub> de <b>2.066 h</b> (condiciones medias), <b>2.465 h</b> (más frías) y <b>1.336 h</b> (más cálidas).`)}
                ${fm
                    // Vía FM: su Anexo I considera en calefacción cálidas A, B, C y D y
                    // media la E, sin el «al menos medio» de la vigente (climaFm.js).
                    ? (esCalido
                        ? par(`Se aplica la temporada de <b>condiciones climáticas más cálidas</b>: es la que el <b>${fmAnexo.scop} de la ficha ${cifoLabel} [R4]</b> asigna a la zona climática <b>${zoneStr}</b> en la que se ubica la instalación (<i>«se considerarán, tanto en calefacción como en ACS, las zonas climáticas A, B, C y D como cálidas (warm) y la zona E como media (average)»</i>), y es aquella en la que ${fuenteScop} el SCOP = ${scopCalStr} adoptado en el apartado ${nScopCal} de este anexo (<i>${condScop}</i>). El rendimiento estacional y las horas anuales equivalentes son parámetros de una <b>misma</b> temporada de calefacción de referencia y se toman conjuntamente.`)
                        : String(zoneStr).toUpperCase() === 'E1'
                        ? par(`Se aplica la temporada de <b>condiciones climáticas medias</b>: es la que el <b>${fmAnexo.scop} de la ficha ${cifoLabel} [R4]</b> asigna a la zona climática <b>E1</b> (<i>«la zona E como media (average)»</i>), y es aquella en la que ${fuenteScop} el SCOP = ${scopCalStr} adoptado en el apartado ${nScopCal} de este anexo (<i>${condScop}</i>). El rendimiento estacional y las horas anuales equivalentes son parámetros de una <b>misma</b> temporada de calefacción de referencia y se toman conjuntamente.`)
                        : par(`Se aplica la temporada de <b>condiciones climáticas medias</b>, que es aquella en la que ${fuenteScop} el SCOP = ${scopCalStr} adoptado en el apartado ${nScopCal} de este anexo (<i>${condScop}</i>): el fabricante no publica el rendimiento estacional del equipo en condiciones más cálidas. El rendimiento estacional y las horas anuales equivalentes son parámetros de una <b>misma</b> temporada de calefacción de referencia y se toman conjuntamente.`))
                    : isTer173
                    ? par(`Se aplica la temporada de calefacción de referencia en la que ${fuenteScop} el <b>SCOP = ${scopCalStr}</b> adoptado en el apartado ${nScopCal} de este anexo (<i>${condScop}</i>): ${esCalido ? '<b>condiciones climáticas más cálidas</b>' : '<b>condiciones climáticas medias</b>'}. El rendimiento estacional y las horas anuales equivalentes son parámetros de una <b>misma</b> temporada de referencia y se toman conjuntamente: determinar la carga de diseño con las horas de una temporada distinta de aquella en la que se declara el SCOP dejaría de comparar en igualdad de condiciones.`)
                    : esCalido
                    ? par(`Se aplica la temporada de <b>condiciones climáticas más cálidas</b>: es la que el <b>Anexo III de la ficha RES060 [R5]</b> —tabla de equivalencia entre las zonas climáticas del CTE y las temporadas establecidas en los Reglamentos 813/2013 <b>[R1]</b> y 811/2013 <b>[R2]</b>— asigna a la zona climática <b>${zoneStr}</b> en la que se ubica la instalación, y es también aquella en la que ${fuenteScop} el SCOP = ${scopCalStr} adoptado en el apartado ${nScopCal} de este anexo (<i>${condScop}</i>). El rendimiento estacional y las horas anuales equivalentes son parámetros de una <b>misma</b> temporada de calefacción de referencia y se toman conjuntamente: determinar la carga de diseño con las horas de una temporada distinta de aquella en la que se declara el SCOP dejaría de comparar en igualdad de condiciones.`)
                    : par(`Se aplica la temporada de <b>condiciones climáticas medias</b>. No se dispone del rendimiento estacional del equipo para condiciones más cálidas, y el <b>Anexo III de la ficha RES060 [R5]</b> admite expresamente ese caso: <i>«el SCOP utilizado deberá ser, al menos, el de las condiciones de clima medio establecidas en los reglamentos de ecodiseño, o el indicado para la zona climática equivalente en calefacción»</i>. El SCOP = ${scopCalStr} adoptado en el apartado ${nScopCal} de este anexo es el declarado en esas condiciones (<i>${condScop}</i>), de modo que la carga de diseño se determina con las horas equivalentes de esa <b>misma</b> temporada: rendimiento estacional y carga de diseño quedan así establecidos en igualdad de condiciones.`)}
                ${formulaBox(`H<sub>HE</sub> = <span style="color:#4d6a12;">${hHEStr} h/año</span>`)}

                ${subLabel('Paso 2 — Demanda anual de calor (Q<sub>H</sub>)', '#6E6E66', '18px')}
                ${par(`La demanda anual de calor es la demanda de calefacción del edificio por la superficie útil habitable calefactada, ambas tomadas del certificado de eficiencia energética registrado que la ficha ${cifoLabel} <b>[R4]</b> admite como fuente de la demanda:`)}
                ${formulaBox(`Q<sub>H</sub> = D<sub>CAL</sub> × S = ${dcalCeeStr} kWh/m²·año × ${sCeeStr} m² = <span style="color:#4d6a12;">${demandaAnualKwhStr} kWh/año</span>`)}
                ${fm?.res?.limitadoPorTabla ? par(`<i>La D<sub>CAL</sub> es aquí la del certificado: el tope del ${fmAnexo.dcal} de la ficha (${dcal} kWh/m²·año) limita el cálculo del ahorro, no la carga de diseño de la vivienda.</i>`) : ''}
                ${footer}
            </div>
        `);

            pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${subLabel('8. Coeficiente de cobertura por bivalencia C<sub>b</sub> <span style="text-transform:none;letter-spacing:0;font-weight:400;">(continuación)</span>', '#6E6E66', '20px')}

                ${subLabel('Paso 3 — Carga de diseño para calefacción (P<sub>designh</sub>)', '#6E6E66', '16px')}
                ${par('Despejando de la relación establecida en el paso 1:')}
                ${formulaBox(`P<sub>designh</sub> = Q<sub>H</sub> / H<sub>HE</sub> = ${demandaAnualKwhStr} kWh / ${hHEStr} h = <span style="color:#4d6a12;">${pDesignKwStr} kW</span>`)}
                ${par(`<b>Comprobación de coherencia.</b> La potencia específica resultante es ${pDesignWStr} W / ${sStr} m² = <b>${pEspecificaStr} W/m²</b>${coherenciaTxt}.`)}

                ${subLabel('Paso 4 — Porcentaje de cobertura de la bomba de calor', '#6E6E66', '16px')}
                ${par(`Potencia térmica nominal de la bomba de calor en las condiciones que exige el Anexo ${cbAnexo} de la ficha ${cifoLabel} —${condPotencia} <b>[R3]</b>—, según la ficha técnica del fabricante: <b>${pbdcKwStr} kW</b>.`)}
                ${formulaBox(`% cobertura = ${pbdcKwStr} kW / ${pDesignKwStr} kW = <span style="color:#4d6a12;">${coveragePctStr}%</span>`)}
                ${cappedNote}

                ${subLabel('Paso 5 — Valor de C<sub>b</sub> aplicado', '#6E6E66', '16px')}
                ${par(`Aplicando el ${appliedCovStr}% en la tabla del Anexo ${cbAnexo} de la ficha ${cifoLabel}, con interpolación lineal entre los valores más próximos:`)}
                ${cbTable}
                ${notaImpreso}

                ${obsBox(`
                    <b style="font-size:11px;">Referencias</b>
                    <div style="margin-top:6px;">
                        <b>[R1]</b> Reglamento (UE) n.º 813/2013 de la Comisión, de 2 de agosto de 2013, por el que se desarrolla la Directiva 2009/125/CE del Parlamento Europeo y del Consejo respecto de los requisitos de diseño ecológico aplicables a los aparatos de calefacción y a los calefactores combinados — DOUE L 239 de 6.9.2013, págs. L 239/136 a L 239/161 (la letra c) citada, en la pág. L 239/153).<br>
                        <span style="font-size:9px;">Texto oficial: ${link(URL_813, URL_813)}</span><br>
                        <b>[R2]</b> Reglamento Delegado (UE) n.º 811/2013 de la Comisión, de 18 de febrero de 2013, por el que se complementa la Directiva 2010/30/UE en lo relativo al etiquetado energético de los aparatos de calefacción — DOUE L 239 de 6.9.2013, págs. L 239/1 a L 239/82 (la letra c) citada, en la pág. L 239/72).<br>
                        <span style="font-size:9px;">Texto oficial: ${link(URL_811, URL_811)}</span><br>
                        <b>[R3]</b> UNE-EN 14511 (condiciones de ensayo de potencia térmica) y UNE-EN 14825 (condiciones de cálculo del rendimiento estacional SCOP por temporada de calefacción).<br>
                        <b>[R4]</b> ${fm
                            ? `Ficha ${cifoLabel}, publicada por la ${FM_RESOLUCION_CITA}.`
                            : `Ficha ${cifoLabel} del Anexo I de la Orden TED/845/2023, de 18 de julio, actualizado por la Resolución de 3 de julio de 2024 de la Dirección General de Planificación y Coordinación Energética.`}${isTer173 || fm ? '' : '<br>'}
                        ${isTer173 || fm ? '' : `<b>[R5]</b> Ficha RES060, misma fuente que [R4]. Su <b>Anexo III</b> «Equivalencias climas CTE y zonas climáticas europeas, en calefacción» (BOE núm. 173 de 18.7.2024, pág. 91401) es la tabla que equipara cada zona del CTE con la temporada de calefacción de los Reglamentos 813/2013 y 811/2013.`}
                    </div>
                `, '14px')}
                ${footer}
            </div>
        `);
        }
    }

    // SEPARADOR ANEXOS — solo si hay al menos un anexo con driveId. Qué fichas
    // técnicas entran lo decidió ya quien construyó `attachments` (resolveFichaSlots:
    // una por modelo distinto de bomba de calor), aquí no se vuelve a filtrar.
    const annexList = attachments.filter(a => a.file?.driveId);
    // La placa es un anexo MÁS del certificado, pero no un fichero de Drive que se
    // fusione detrás: viaja DENTRO del propio documento, así que se lista igual y se
    // imprime a página completa al final.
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
                ${footer}
            </div>
        `);

        if (withAnnexPreview) {
            annexList.forEach(a => {
                const imgs = a.file.previewPages || [];
                imgs.forEach(src => {
                    pages.push(`
                        <div class="doc-page" style="padding: 0; position: relative; display: flex; align-items: center; justify-content: center; background: #fff;">
                            <img src="${src}" style="width: 100%; height: 100%; object-fit: contain;">
                        </div>
                    `);
                });
            });
        }
    }

    // ANEXO · LA PLACA, AMPLIADA
    // -------------------------------------------------------------------------
    // En el recuadro del cálculo la foto mide 208 px: sirve para ver que existe y
    // qué aparato es, no para LEER el COP. Y leerlo es justo lo que hace el
    // verificador cuando la ficha técnica no lo publica. Por eso va otra vez a
    // página completa. La altura está acotada porque la hoja del PDF son 297 mm
    // FIJOS y lo que sobra se parte por el borde (ver check_cifo_paginas.mjs).
    if (placaSrc) {
        pages.push(`
            <div class="doc-page">
                ${pageHeader}
                ${sectionTitle(PLACA_ANEXO_TITULO, '20px')}
                ${placaAnexoContenido({ placaSrc, placaRecorte, anexoRef: anexoViRef })}
                ${footer}
            </div>
        `);
    }

    // NUMERACIÓN
    const total = pages.length - 1;
    const finalPages = pages.map((p, i) => i === 0 ? p : p.replace(/PAGE_X_OF_Y/g, `Página ${i} | ${total}`));

    return `<!DOCTYPE html><html><head><meta charset="UTF-8"><style>${buildPdfCss(APP_URL)}</style></head><body>${finalPages.join('')}</body></html>`;
}
