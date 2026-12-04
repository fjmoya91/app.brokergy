
/**
 * docGenerators.js
 * Generadores compartidos para Anexo I y Anexo de Cesión.
 */

import { formatSeries, countUnidades, esAcumuladorAcs, esTermoElectrico, datosAcumulador, acsSerieDeclarada, acsEsOtraMaquina } from '../logic/aerotermiaUnits.js';
import { anexoIStates, BONO_SOCIAL_LABELS } from '../logic/subvenciones.js';
// Las @font-face auto-alojadas: la misma función que el CIFO y la propuesta.
import { buildFontFaces, FUENTE_INTER } from '../logic/fuentesDoc.js';
import { cedentesDe, repartoPago, cuotaTxt } from '../logic/cedentes.js';
import { representacionDe } from '../logic/representacion.js';
import { casillaFirmaConvenioPx, CONVENIO_FIRMAS } from '../logic/signBoxes.js';
import { fichaOficialDeExpediente, textoConsentimientoFm, textoConsentimientoFmVarios, informadoFgEnConvenio, textoInformadoFg, textoDeclaracionFmRes060 } from '../logic/viaFm.js';
import { cifrasConvenioFm, CAUSAS_SUBSIDIARIA_FM } from '../logic/convenioFm.js';
import { usaDireccionCliente, direccionDelCliente } from '../logic/direccionInstalacion.js';

// Node-safe: este módulo también se importa server-side (cifoService vía cifoDoc).
// En Node no existen import.meta.env ni window, así que se accede con guardas.
//
// ⚠️ En Node quedaba en CADENA VACÍA, y de este origen cuelgan el logo, la firma
// de Brokergy y —desde que la tipografía se auto-aloja— las @font-face del
// Convenio: en relativo y con `setContent` no hay base que resolver, así que no
// cargan. Mismo respaldo que `ASSET_URL` de cifoService, que es de donde salen
// esos mismos ficheros.
const APP_URL = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_APP_URL)
    || (typeof window !== 'undefined' && window.location ? window.location.origin : '')
    || (typeof process !== 'undefined' && process.env
        ? (process.env.CIFO_ASSET_URL || process.env.VITE_APP_URL || process.env.FRONTEND_URL || 'https://app.brokergy.es')
        : 'https://app.brokergy.es');

// Mapa código de provincia (2 díg.) → nombre. Permite mostrar la provincia
// cuando solo tenemos el código (p.ej. oportunidades migradas) o el CP.
// ─── Quién firma por BROKERGY ────────────────────────────────────────────────
// El representante legal del Cesionario. Vive aquí porque es lo que IMPRIME el
// Convenio de Cesión, y de aquí lo lee también la comprobación de firmas de los
// documentos que devuelve el Sujeto Obligado (backend/services/firmadosSo.js):
// con dos copias, el día que cambie el representante el convenio diría una cosa
// y la comprobación esperaría a otra persona.
export const FIRMANTE_CESIONARIO = {
    nombre: 'FRANCISCO JAVIER MOYA LÓPEZ',
    nif: '06282551D',
    empresa: 'SOLUCIONES SOSTENIBLES PARA EFICIENCIA ENERGÉTICA, SL',
    cif: 'B19350222',
};

export const PROVINCE_CODE_TO_NAME = {
    '01': 'Álava', '02': 'Albacete', '03': 'Alicante', '04': 'Almería',
    '05': 'Ávila', '06': 'Badajoz', '07': 'Baleares', '08': 'Barcelona',
    '09': 'Burgos', '10': 'Cáceres', '11': 'Cádiz', '12': 'Castellón',
    '13': 'Ciudad Real', '14': 'Córdoba', '15': 'A Coruña', '16': 'Cuenca',
    '17': 'Girona', '18': 'Granada', '19': 'Guadalajara', '20': 'Guipúzcoa',
    '21': 'Huelva', '22': 'Huesca', '23': 'Jaén', '24': 'León',
    '25': 'Lleida', '26': 'La Rioja', '27': 'Lugo', '28': 'Madrid',
    '29': 'Málaga', '30': 'Murcia', '31': 'Navarra', '32': 'Ourense',
    '33': 'Asturias', '34': 'Palencia', '35': 'Las Palmas', '36': 'Pontevedra',
    '37': 'Salamanca', '38': 'S.C. de Tenerife', '39': 'Cantabria', '40': 'Segovia',
    '41': 'Sevilla', '42': 'Soria', '43': 'Tarragona', '44': 'Teruel',
    '45': 'Toledo', '46': 'Valencia', '47': 'Valladolid', '48': 'Vizcaya',
    '49': 'Zamora', '50': 'Zaragoza', '51': 'Ceuta', '52': 'Melilla',
};

// Mapa código de provincia → Comunidad Autónoma (el Catastro NO devuelve la CCAA;
// se deriva del código de provincia). Nombres alineados con el selector de CCAA
// del módulo de Instalación.
export const PROVINCE_CODE_TO_CCAA = {
    '01': 'País Vasco', '02': 'Castilla-La Mancha', '03': 'Comunidad Valenciana', '04': 'Andalucía',
    '05': 'Castilla y León', '06': 'Extremadura', '07': 'Baleares', '08': 'Cataluña',
    '09': 'Castilla y León', '10': 'Extremadura', '11': 'Andalucía', '12': 'Comunidad Valenciana',
    '13': 'Castilla-La Mancha', '14': 'Andalucía', '15': 'Galicia', '16': 'Castilla-La Mancha',
    '17': 'Cataluña', '18': 'Andalucía', '19': 'Castilla-La Mancha', '20': 'País Vasco',
    '21': 'Andalucía', '22': 'Aragón', '23': 'Andalucía', '24': 'Castilla y León',
    '25': 'Cataluña', '26': 'La Rioja', '27': 'Galicia', '28': 'Comunidad de Madrid',
    '29': 'Andalucía', '30': 'Región de Murcia', '31': 'Navarra', '32': 'Galicia',
    '33': 'Asturias', '34': 'Castilla y León', '35': 'Canarias', '36': 'Galicia',
    '37': 'Castilla y León', '38': 'Canarias', '39': 'Cantabria', '40': 'Castilla y León',
    '41': 'Andalucía', '42': 'Castilla y León', '43': 'Cataluña', '44': 'Aragón',
    '45': 'Castilla-La Mancha', '46': 'Comunidad Valenciana', '47': 'Castilla y León', '48': 'País Vasco',
    '49': 'Castilla y León', '50': 'Aragón', '51': 'Ceuta', '52': 'Melilla',
};

/**
 * Resuelve la dirección de la INSTALACIÓN (la vivienda donde se ejecutó la
 * actuación), que es la vinculada al Catastro de la oportunidad y que NUNCA debe
 * confundirse con el domicilio del cliente (que puede ser distinto).
 *
 * Regla de oro (acordada 2026-06-21): en los documentos, la dirección de la
 * INSTALACIÓN sale de la oportunidad/Catastro; el domicilio del CLIENTE solo se
 * usa en los datos legales (propietario/cedente). Por eso aquí NO se cae nunca a
 * `clientes.*`.
 *
 * Prioridad:
 *   1. instalacion.*      → cacheado desde el Catastro o sobrescrito a mano en el
 *                           módulo de Instalación (fuente autoritativa, partes sueltas).
 *   2. oportunidad inputs → dirección de la vivienda capturada del Catastro al
 *                           crear/migrar la oportunidad (datos_calculo[.inputs]).
 *                           OJO: en migradas, `direccion` suele ser la dirección
 *                           COMPLETA (con CP, municipio y provincia) y `provincia`
 *                           un código numérico.
 *   3. ubicacion.*        → legacy.
 *
 * Devuelve partes sueltas (calle, cp, municipio, provincia, ccaa, refCatastral)
 * y la cadena completa `full` ya formateada para los campos de una sola línea.
 */
/**
 * EMPRESA INSTALADORA que debe constar en la documentación técnica (Memoria
 * RITE, Certificado de Instalación Térmica, CIFO / Certificado Final de Obra).
 *
 * No siempre es el instalador asignado al expediente: si ese no está habilitado
 * en Industria (`tiene_carnet_rite` en OFF), quien responde ante Industria —y
 * por tanto quien figura en los documentos con su razón social, CIF, dirección,
 * Nº de Empresa RITE y firmante— es la empresa habilitada que firma por él. El
 * backend ya resuelve esa delegación y la entrega en `prescriptores_firmante`
 * (ver backend/utils/instaladorFirmante.js); aquí solo se elige la ficha.
 *
 * ⚠️ Para AVISOS (WhatsApp/email), atribución comercial o portal hay que seguir
 * usando `expediente.prescriptores`: el interlocutor es el instalador real.
 */
export const empresaInstaladora = (expediente) =>
    (expediente && (expediente.prescriptores_firmante || expediente.prescriptores)) || {};

/**
 * LAS DOS EMPRESAS de la actuación, cuando no son la misma.
 *
 * Quien EJECUTA la obra y emite las facturas no siempre está habilitado en
 * Industria. Cuando no lo está, la instalación térmica se ejecuta bajo la
 * responsabilidad de otra empresa que sí lo está (`instalador_rite_id`), y es
 * esa la que firma la Memoria RITE, el Certificado de Instalación Térmica y el
 * CIFO. El documento tiene entonces DOS empresas distintas, y el verificador
 * necesita ver las dos: si solo consta la habilitada, su NIF no casa con el de
 * las facturas del expediente y la actuación queda sin explicar.
 *
 * ⚠️ Cuando son la misma, `delegado` es false y el documento imprime UN solo
 * bloque, exactamente como hasta ahora. La segunda empresa no se inventa.
 *
 * @returns {{ delegado: boolean, ejecutora: object, habilitada: object }}
 *   - `ejecutora`  → la que ejecuta y factura (instalador asignado).
 *   - `habilitada` → la que responde ante Industria y firma (= `ejecutora` si
 *                    no hay delegación).
 */
export const empresasActuacion = (expediente) => {
    const exp = expediente || {};
    const ejecutora = exp.prescriptores || {};
    const firmante = exp.prescriptores_firmante || null;
    // El backend solo entrega `prescriptores_firmante` cuando la delegación es
    // EFECTIVA (ver backend/utils/instaladorFirmante.js); la comparación de ids
    // es el cinturón por si algún llamante lo rellena siempre.
    const delegado = !!(firmante && firmante.id_empresa !== ejecutora.id_empresa);
    const habilitada = delegado ? firmante : ejecutora;
    return { delegado, ejecutora, habilitada, otrasFacturadoras: otrasFacturadorasTermicas(exp, [ejecutora, habilitada]) };
};

/**
 * Quien FACTURA parte de la instalación térmica sin ser ninguna de las dos
 * empresas de la ficha (2026-12-03, 26RES080_109: la bomba de calor, el ACS y el
 * suelo radiante los factura un autónomo y el instalador asignado solo el control).
 * Sin esto el párrafo afirmaba que «la obra la ejecuta y factura» el instalador
 * asignado, y el verificador ve facturas de otro NIF. Solo cuentan las partidas
 * TÉRMICAS: ventanas, fachada o una reforma las factura quien sea y no tocan el RITE.
 */
const PARTIDAS_TERMICAS = new Set(['AEROTERMIA', 'ACS', 'EMISORES']);
const normNif = (v) => String(v || '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
const otrasFacturadorasTermicas = (exp, empresas) => {
    const facturas = Array.isArray(exp?.documentacion?.facturas) ? exp.documentacion.facturas : [];
    const propios = new Set(empresas.map(p => normNif(p && (p.cif || p.nif))).filter(Boolean));
    const vistas = new Map();
    for (const f of facturas) {
        const nif = normNif(f && f.emisor_nif);
        if (!nif || propios.has(nif) || vistas.has(nif)) continue;
        const partidas = (Array.isArray(f.partidas) ? f.partidas : []).map(p => String(p).toUpperCase());
        if (!partidas.some(p => PARTIDAS_TERMICAS.has(p))) continue;
        vistas.set(nif, { razon_social: f.emisor_nombre || '', cif: f.emisor_nif });
    }
    return [...vistas.values()];
};

/**
 * Rótulos de columna y TEXTO LEGAL del apartado de la empresa instaladora.
 * Fuente única: lo imprimen el Certificado RES080 y el CIFO, y el verificador los
 * compara entre sí.
 *
 * El párrafo es el que carga con los datos que no van en la tabla —el NIF, el nº
 * del registro de empresas instaladoras y quién responde de qué—, así que se
 * escribe en los DOS casos: con dos empresas explica el reparto (sin esa frase,
 * dos empresas en el mismo apartado se leen como un error de la app) y con una
 * sola deja constancia de que quien ejecuta es también quien firma, y con qué nº
 * RITE lo hace.
 *
 * Devuelve '' cuando no se puede afirmar la habilitación: sin nº de empresa RITE
 * el documento no puede decir que la empresa está inscrita en ese registro.
 */
export const EMPRESAS_COL_EJECUTA = 'Ejecuta la obra · emite las facturas';
export const EMPRESAS_COL_HABILITADA = 'Habilitada RITE · firma la instalación';

const nombreEmpresa = (p) => (p && (p.razon_social || p.nombre)) || '—';
const nifEmpresa = (p) => (p && (p.cif || p.nif)) || '';

export const notaDelegacionRite = ({ delegado, ejecutora, habilitada, otrasFacturadoras }) => {
    const eNom = nombreEmpresa(ejecutora), hNom = nombreEmpresa(habilitada);
    const eCif = nifEmpresa(ejecutora), hCif = nifEmpresa(habilitada);
    const rite = (habilitada && habilitada.numero_carnet_rite) || '';
    const registro = `empresa habilitada en el registro de empresas instaladoras${rite ? ` con el nº ${rite}` : ''}`;
    if (!delegado) {
        if (!rite) return '';
        const otras = Array.isArray(otrasFacturadoras) ? otrasFacturadoras : [];
        if (otras.length) {
            // No se puede decir que la obra la «factura» el instalador asignado:
            // parte la facturan otros, y se nombran.
            const lista = otras.map(p => `<b>${nombreEmpresa(p)}</b>${nifEmpresa(p) ? ` (${nifEmpresa(p)})` : ''}`);
            const quien = lista.length > 1 ? `${lista.slice(0, -1).join(', ')} y ${lista[lista.length - 1]}` : lista[0];
            return `La instalación térmica se ejecuta bajo la responsabilidad de <b>${eNom}</b>${eCif ? ` (${eCif})` : ''}, `
                + `${registro}, que suscribe el certificado de la instalación y la documentación exigida por el RITE. `
                + `Parte de los equipos y trabajos de la instalación los factura ${quien}, y se instalan bajo esa misma responsabilidad.`;
        }
        return `La obra la ejecuta y factura <b>${eNom}</b>${eCif ? ` (${eCif})` : ''}, ${registro}, `
            + 'que es también quien suscribe el certificado de la instalación y la documentación '
            + 'exigida por el RITE.';
    }
    return `La obra la ejecuta y factura <b>${eNom}</b>${eCif ? ` (${eCif})` : ''}. `
        + `La instalación térmica se ejecuta bajo la responsabilidad de <b>${hNom}</b>${hCif ? ` (${hCif})` : ''}, `
        + `${registro}, que suscribe el certificado de la instalación y la documentación exigida por el RITE.`;
};

/** Domicilio de una ficha de empresa en una línea. `sep` separa calle y localidad. */
export const domicilioEmpresa = (pres, sep = ',') => {
    const p = pres || {};
    const calle = p.direccion || '';
    const loc = `${p.codigo_postal || p.cp || ''} ${p.municipio || ''}`.trim();
    const prov = p.provincia ? `(${p.provincia})` : '';
    const cola = [loc, prov].filter(Boolean).join(' ');
    if (!calle && !cola) return '';
    if (!calle) return cola;
    return cola ? `${calle}${sep} ${cola}` : calle;
};

export const buildInstalacionAddress = (expediente) => {
    const exp = expediente || {};
    const op = exp.oportunidades || {};
    const inst = exp.instalacion || {};
    const loc = exp.ubicacion || {};
    const dc = op.datos_calculo || {};
    // Los inputs del Catastro pueden estar tanto en datos_calculo como en
    // datos_calculo.inputs (doble-spread al guardar). Fusionamos para leer de
    // cualquiera de los dos sitios.
    const opIn = { ...dc, ...(dc.inputs || {}) };
    const isNum = (v) => /^\d+$/.test(String(v ?? '').trim());

    // Con «¿Misma dirección que el cliente? → Sí» MANDA la ficha del cliente, en vivo
    // (logic/direccionInstalacion.js): se corrige allí y cambia en todos los
    // documentos. Solo si el cliente no tiene calle se cae a la de la instalación /
    // el Catastro. Con «No», la instalación tiene dirección propia y el cliente no
    // se usa nunca.
    const cli = exp.clientes || {};
    const sigueCliente = usaDireccionCliente(inst) ? direccionDelCliente(cli) : null;
    const cliAddr = usaDireccionCliente(inst) ? cli : {};

    const calle = sigueCliente?.calle || inst.direccion || opIn.direccion || opIn.address || loc.direccion || '';
    // El nº suelto es de la dirección de la instalación: con la del cliente no se pega.
    const num = sigueCliente ? '' : (inst.num || loc.num || '');
    const cp = sigueCliente?.cp || inst.codigo_postal || opIn.cp || opIn.codigo_postal || cliAddr.codigo_postal || loc.cp || '';
    const municipio = sigueCliente?.municipio || inst.municipio || opIn.municipio || cliAddr.municipio || loc.municipio || '';

    // Código de provincia: de un campo de código, de una provincia que llega como
    // número, o de los 2 primeros dígitos del CP.
    const provCodeRaw = inst.provincia_cod || opIn.provincia_cod
        || (isNum(inst.provincia) ? inst.provincia : '')
        || (isNum(opIn.provincia) ? opIn.provincia : '')
        || (cp ? String(cp).substring(0, 2) : '');
    const provCode = provCodeRaw ? String(provCodeRaw).padStart(2, '0') : '';

    // Nombre de provincia (nunca un código). geoContext deja el nombre en
    // datos_calculo.provincia; si no, lo derivamos del código.
    const provincia = [sigueCliente?.provincia, inst.provincia, opIn.provincia_nombre, dc.provincia, opIn.provincia, cliAddr.provincia, loc.provincia]
        .find(v => v && !isNum(v)) || PROVINCE_CODE_TO_NAME[provCode] || '';

    // CCAA: el Catastro no la da; preferimos lo guardado y, si no, la derivamos
    // del código de provincia.
    const ccaa = inst.ccaa || dc.ccaa || opIn.ccaa || cliAddr.ccaa || PROVINCE_CODE_TO_CCAA[provCode] || '';
    const refCatastral = inst.ref_catastral || op.ref_catastral || opIn.rc || opIn.ref_catastral || loc.ref_catastral || '';

    // Si `calle` ya es una dirección COMPLETA (contiene un CP de 5 dígitos), la
    // usamos tal cual (caso migrado) y NO volvemos a añadir CP/municipio/provincia
    // para no duplicar ni colar el código de provincia.
    const calleFull = [calle, num].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    const full = /\b\d{5}\b/.test(calleFull)
        ? calleFull
        : [
            calleFull,
            cp,
            municipio,
            provincia ? `(${provincia})` : ''
        ].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();

    return { calle, num, cp, municipio, provincia, provinciaCod: provCode, ccaa, refCatastral, full };
};

/**
 * Precio CAE (€/MWh) que se ofrece al cliente. Fuentes por prioridad:
 *   1. Override explícito de la pestaña Económico (lo que el usuario fija a mano).
 *   2. Valor capturado en la oportunidad. OJO: la clave real es `caePriceClient`;
 *      `cae_client_rate` se mantiene como alias legacy.
 *   3. Default por ficha (95 €/MWh RES060/RES093, 60 €/MWh RES080), EL MISMO que usa
 *      expedienteFinancials, para que el documento y la pestaña Económico no se
 *      contradigan (antes el Anexo caía a 0 y mostraba '___').
 * `explicit` indica si el precio viene de un override puesto a mano (para avisar en
 * la validación de envío cuando solo se está usando el valor por defecto).
 */
export const getClientCaeRate = (expediente) => {
    const exp = expediente || {};
    const inst = exp.instalacion || {};
    const opIn = exp.oportunidades?.datos_calculo?.inputs || {};
    const numexp = String(exp.numero_expediente || '');
    const isRes080 = numexp.includes('RES080') || exp.oportunidades?.ficha === 'RES080';
    const defaultRate = isRes080 ? 60 : 95;

    const override = inst.economico_override?.cae_client_rate;
    const explicit = override !== undefined && override !== null && override !== '';
    // En un RES080, el precio de la opción REFORMA (`caePriceClientRes080`) si se tecleó.
    const rateOp = isRes080 ? (opIn.caePriceClientRes080 || opIn.caePriceClient) : opIn.caePriceClient;
    const rate = parseFloat(override ?? rateOp ?? opIn.cae_client_rate) || defaultRate;
    return { rate, explicit, defaultRate };
};

/**
 * ¿El Convenio de Cesión se firma ANTES de terminar la obra?
 *
 * REGLA — el convenio PREVIO se firma mientras no haya facturas emitidas. Con
 * factura ya emitida la actuación está ejecutada y el convenio puede hablar de
 * algo hecho; sin ella, todo lo que describe está PREVISTO y así hay que
 * redactarlo (OPCIÓN 2 del modelo oficial del convenio CAE, Orden TED/815/2023,
 * art. 11). Firmar el texto de obra terminada antes de la obra afirma como
 * ejecutado lo que aún no existe.
 *
 * El admin lo decide en el popup de generación y esa decisión se guarda en
 * `documentacion.anexo_cesion_obra_finalizada`, que MANDA sobre la detección
 * automática: puede haber una factura suelta subida por el cliente y una obra
 * aún sin cerrar, o al revés.
 */
export const hayFacturasEmitidas = (expediente) =>
    Array.isArray(expediente?.documentacion?.facturas) && expediente.documentacion.facturas.length > 0;

export const esCesionPrevia = (expediente) => {
    const override = expediente?.documentacion?.anexo_cesion_obra_finalizada;
    if (override === true) return false;
    if (override === false) return true;
    return !hayFacturasEmitidas(expediente);
};

/**
 * ¿Tenemos IBAN del cliente? Sin él el convenio NO deja el hueco en blanco: dice
 * que el ingreso irá a la cuenta que el Cedente aporte. Un IBAN a medias
 * (placeholder con guiones bajos) es lo mismo que no tenerlo.
 */
export const tieneCuentaBancaria = (cliente) => {
    const iban = String(cliente?.numero_cuenta || '').replace(/\s+/g, '');
    return !!iban && !iban.includes('_') && iban.length >= 15;
};

export const ANEXO_I_TEXTS = {
    TITULO_PRINCIPAL: "ANEXO I DECLARACIÓN RESPONSABLE FORMALIZADA POR EL PROPIETARIO INICIAL DEL AHORRO REFERIDA A LA SOLICITUD Y/U OBTENCIÓN DE AYUDAS O SUBVENCIONES PÚBLICAS PARA LA MISMA ACTUACIÓN DE AHORRO DE ENERGÍA",
    NOMBRE_ACTUACION_FIXED: "Sustitución caldera existente por bomba de calor (aerotermia)",
    // Fuente única en logic/subvenciones.js: las mismas seis opciones que ofrece
    // la pestaña Subvenciones, en el mismo orden. Las casillas del impreso se
    // pintan POR POSICIÓN, así que dos listas separadas se desalinean en cuanto
    // una cambie.
    BONO_LABELS: BONO_SOCIAL_LABELS
};

export const DOC_WIDTH = '794px';
export const PAGE_PADDING_ANEXO_I = '90px 38px 18px 76px';

export const ANEXO_I_CSS = `
    .doc-wrap { background: #e8e8e8; width: ${DOC_WIDTH}; padding: 20px 0; }
    .doc-page {
        font-family: Arial, Helvetica, sans-serif;
        font-size: 12pt;
        color: #000;
        background: white;
        width: ${DOC_WIDTH};
        min-height: 1123px;
        padding: ${PAGE_PADDING_ANEXO_I};
        box-sizing: border-box;
        display: flex;
        flex-direction: column;
        page-break-after: always;
        margin: 0 auto 20px auto;
        box-shadow: 0 2px 16px rgba(0,0,0,0.18);
        position: relative;
    }
    .doc-page:last-child { margin-bottom: 0; }
    .doc-title { text-align: center; font-weight: bold; font-size: 12pt; margin-bottom: 20px; text-transform: uppercase; line-height: 1.3; }
    .doc-sec-title { font-size: 12pt; margin: 14px 0 10px 0; font-weight: normal; }
    .doc-table { width: 100%; border-collapse: collapse; margin-bottom: 8px; font-size: 12pt; table-layout: fixed; }
    .doc-table td { border: 1px solid #000; padding: 4px 8px; vertical-align: middle; line-height: 1.25; word-wrap: break-word; }
    .doc-table td.lbl { background-color: #f2f2f2; width: 40%; }
    .doc-p { font-size: 12pt; line-height: 1.4; margin-bottom: 8px; text-align: justify; }
    .doc-check-row { display: flex; align-items: flex-start; gap: 10px; margin-bottom: 6px; font-size: 12pt; }
    .doc-check-box { 
        width: 15px; height: 15px; border: 1px solid #000; display: flex; align-items: center; justify-content: center; 
        font-size: 11pt; font-weight: bold; flex-shrink: 0; margin-top: 3px; background: white; 
    }
    .doc-fn { font-size: 8pt; line-height: 1.2; margin-top: auto; padding-top: 8px; text-align: justify; }
    .doc-signature { margin-top: 30px; font-size: 12pt; }
    .doc-editable { cursor: text; min-height: 1.2em; border-bottom: 1px dashed transparent; }
    .doc-editable:hover { background-color: #f8f9fa; border-bottom: 1px dashed #ced4da; }
`;

// ⚠️ La tipografía va AUTO-ALOJADA, no con un @import a Google Fonts (regla
// 25.b). Aquí no es solo estética: `.conv-page` es una caja fija con
// `overflow:hidden` y el documento está medido para caber en DOS páginas — con
// otra fuente cambian las métricas y **lo que no cabe DESAPARECE**, en un
// documento que el cliente firma. Antes dependía de que Google respondiera
// dentro del render: si no, caía a la única sans del contenedor.
export const ANEXO_CESION_CSS = `
${buildFontFaces(APP_URL, FUENTE_INTER)}
* { margin: 0; padding: 0; box-sizing: border-box; }
.conv-wrap { font-family: 'Inter', Arial, sans-serif; width: ${DOC_WIDTH}; margin: 0 auto; -webkit-font-smoothing: antialiased; }
.conv-page {
    width: 794px; height: 1122px;
    background: white;
    display: flex; flex-direction: column;
    page-break-after: always; break-after: page;
    overflow: hidden;
}
.conv-hdr {
    flex-shrink: 0;
    background: linear-gradient(135deg, #08090C 0%, #1C1E26 100%);
    padding: 14px 36px;
    display: flex; align-items: center; justify-content: space-between;
    position: relative; overflow: hidden;
}
.conv-hdr::after {
    content: '';
    position: absolute; bottom: 0; left: 0; right: 0;
    height: 2px;
    background: linear-gradient(90deg, #FF6D00, #FF9A3C, transparent);
}
.conv-hdr-left { display: flex; flex-direction: column; gap: 1px; }
.conv-expte-label { font-size: 7.5px; color: rgba(255,255,255,0.35); font-weight: 600; letter-spacing: 1.5px; text-transform: uppercase; }
.conv-expte-num { font-size: 11px; color: rgba(255,255,255,0.85); font-weight: 700; letter-spacing: 0.3px; }
.conv-logo-img { height: 20px; width: auto; filter: invert(1) brightness(10); position: relative; z-index: 1; }
.conv-body { flex: 1; padding: 18px 36px 16px; display: flex; flex-direction: column; overflow: hidden; }
.conv-title {
    text-align: center;
    font-size: 14px; font-weight: 800; color: #08090C;
    line-height: 1.45; letter-spacing: 0.5px;
    margin-bottom: 10px;
    padding: 10px 24px;
    background: linear-gradient(135deg, #FFF3E0, #FFF8ED);
    border-left: 4px solid #FF6D00;
    border-radius: 0 6px 6px 0;
}
.conv-dateline { text-align: right; font-size: 11px; color: #737373; font-style: italic; margin-bottom: 8px; }
.conv-subtitle {
    display: flex; align-items: center; gap: 10px;
    margin: 10px 0 8px;
    font-size: 11px; font-weight: 800; color: #08090C;
    letter-spacing: 2.5px; text-transform: uppercase;
}
.conv-subtitle::before, .conv-subtitle::after { content: ''; flex: 1; height: 1px; background: #E5E5E5; }
.conv-p { font-size: 11px; line-height: 1.5; color: #404040; margin-bottom: 6px; text-align: justify; }
.conv-p strong, .conv-p b { color: #171717; font-weight: 700; }
.conv-cl { margin-bottom: 5px; }
.conv-cl p { font-size: 11px; line-height: 1.5; color: #404040; text-align: justify; margin-bottom: 3px; }
.conv-cl p strong, .conv-cl p b { color: #171717; font-weight: 700; }
.conv-cl li { font-size: 11px; line-height: 1.5; color: #404040; margin-left: 20px; margin-bottom: 2px; }
.conv-cuenta {
    background: #F8F8F8; border: 1px solid #E0E0E0;
    border-left: 4px solid #FF6D00; border-radius: 0 5px 5px 0;
    padding: 10px 18px; text-align: center;
    font-size: 12px; font-weight: 700; color: #171717;
    margin: 10px 0; letter-spacing: 2px; font-family: monospace;
}
.conv-sign { margin-top: auto; padding-top: 16px; border-top: 1px solid #E5E5E5; }
.conv-sign-intro { font-size: 10px; color: #737373; text-align: justify; line-height: 1.5; margin-bottom: 16px; font-style: italic; }
.conv-sign-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 32px; }
.conv-sign-col { display: flex; flex-direction: column; }
.conv-sign-lbl { font-size: 9px; font-weight: 800; color: #9E9E9E; text-transform: uppercase; letter-spacing: 1.5px; margin-bottom: 8px; }
.conv-sign-box { height: 165px; border-bottom: 1px solid #D0D0D0; position: relative; }
.conv-sign-img { position: absolute; bottom: 5px; left: 50%; transform: translateX(-50%); height: 160px; width: auto; }
.conv-sign-name { font-size: 10px; color: #555; font-weight: 500; margin-top: 8px; }
/* Varios cedentes: hoja 3 de firmas con las casillas en posiciones FIJAS
   (logic/signBoxes.js · CONVENIO_FIRMAS), que es lo que lee la firma. */
.conv-page-firmas { position: relative; }
.conv-firma-abs { position: absolute; }
.conv-firma-abs .conv-sign-lbl { position: absolute; top: -22px; left: 0; margin: 0; }
.conv-firma-abs .conv-sign-box { height: 100%; }
.conv-firma-abs .conv-sign-name { position: absolute; left: 0; right: 0; top: calc(100% + 2px); }
.conv-tabla-pago { width: 100%; border-collapse: collapse; margin: 8px 0 10px; font-size: 10.5px; }
.conv-tabla-pago td, .conv-tabla-pago th { border: 1px solid #E0E0E0; padding: 5px 8px; text-align: left; color: #404040; }
.conv-tabla-pago th { background: #F8F8F8; font-weight: 700; color: #171717; }
.conv-tabla-pago td.iban { font-family: monospace; letter-spacing: 1px; color: #171717; font-weight: 700; }
.conv-tabla-fm { margin: 5px 0 4px; }
.conv-tabla-fm td, .conv-tabla-fm th { padding: 3px 8px; }
.conv-tabla-fm td:not(:first-child), .conv-tabla-fm th:not(:first-child) { white-space: nowrap; text-align: right; }
.conv-footer {
    flex-shrink: 0; padding: 10px 36px;
    display: flex; justify-content: space-between; align-items: center;
    border-top: 1px solid #F0F0F0; background: #FAFAFA;
}
.conv-footer-v { font-size: 8px; color: #BDBDBD; font-weight: 500; }
.conv-footer-b { font-size: 8px; font-weight: 800; color: #FF6D00; letter-spacing: 1px; }
.conv-footer-pg { font-size: 8px; color: #BDBDBD; font-weight: 700; }
`;

/**
 * Los datos del Anexo I, ya resueltos y sin maquetar. Fuente ÚNICA de los dos
 * documentos que existen del mismo impreso: el HTML clásico de más abajo y el
 * impreso OFICIAL en formato formulario (logic/anexoIFormulario.js), que se rellena
 * en el backend. Calcularlos dos veces sería tener dos Anexos I que pueden decir
 * cosas distintas del mismo expediente.
 *
 * `opts.dash` es lo que se escribe cuando falta un dato: el HTML pinta una línea de
 * guiones bajos (así se ve el hueco sobre el papel) y el formulario deja la casilla
 * VACÍA, que es como se ve un hueco en un impreso oficial.
 */
export const deriveAnexoI = (expediente, results, states = {}, opts = {}) => {
    const dash = opts.dash !== undefined ? opts.dash : '___________';
    // Separador de línea DENTRO de un mismo dato (las series de una cascada). El
    // HTML lleva <br>; el impreso oficial, un salto de línea de verdad en una
    // casilla multilínea. Escrito a pelo, el formulario imprimiría "<br>".
    const sep = opts.sep !== undefined ? opts.sep : '<br>';
    // El bono social y la ayuda pública se declaran en la pestaña SUBVENCIONES
    // del expediente, y eso es la BASE del documento: `states` solo la pisa
    // mientras alguien edita en vivo (el popup del Anexo I).
    //
    // Antes el valor por defecto era "no solicitado" fijo, y de los cuatro sitios
    // que generan este documento solo el popup pasaba `states`: el Anexo I que
    // se ENVIABA al cliente declaraba que no había ayudas aunque el firmado
    // dijera lo contrario. Medido en 25RES080_28, que declara 18.800 € del MITMA.
    const base = anexoIStates(expediente);
    const {
        bonoSocial = base.bonoSocial,
        noSolicitado = base.noSolicitado,
        seSolicitado = base.seSolicitado,
        ayudaOptions = base.ayudaOptions,
        ayudaFields = base.ayudaFields
    } = states;

    const { oportunidades: op = {}, clientes: cliente = {}, instalacion: inst = {}, numero_expediente: numexpte = '' } = expediente;

    const fichaType = numexpte.includes('RES080') ? 'RES080'
                    : numexpte.includes('RES093') ? 'RES093'
                    : numexpte.includes('TER173') ? 'TER173'
                    : numexpte.includes('TER100') ? 'TER100'
                    : (op.ficha || 'RES060');

    const nombreActuacion = fichaType === 'RES080'
        ? 'Rehabilitación profunda de edificios de viviendas'
        : fichaType === 'RES093'
            ? 'Hibridación de combustión con bomba de calor de accionamiento eléctrico'
            : fichaType === 'TER173'
                ? 'Hibridación en modo paralelo de caldera de combustión con bomba de calor de accionamiento eléctrico (sector terciario)'
                : fichaType === 'TER100'
                    ? 'Sustitución de caldera de combustión por bomba de calor de accionamiento eléctrico (sector terciario)'
                    : ANEXO_I_TEXTS.NOMBRE_ACTUACION_FIXED;

    // El nombre de la ficha es el que publica el Ministerio, no una descripción
    // nuestra de lo que se hace. La RES080 se llama "Rehabilitación profunda de
    // edificios de viviendas": así la rotula su propio impreso (fichaRes080Html),
    // así la nombra el certificado RES080 y así se elige en el desplegable del
    // anexo del MITECO (FICHA_CATALOGO en anexoActuacionService). Aquí ponía
    // "Mejora de la eficiencia energética de instalaciones térmicas", que no es el
    // nombre de ninguna ficha — y el verificador compara esta casilla con la ficha
    // y con el anexo de la actuación, que sí la nombran bien.
    const codigoFicha = fichaType === 'RES080'
        ? 'RES080: Rehabilitación profunda de edificios de viviendas'
        : fichaType === 'RES093'
            ? 'RES093: Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios residenciales ubicados en la zona climática D1, D2 o D3'
            : fichaType === 'TER173'
                ? 'TER173: Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios no residenciales ubicados en la zona climática D1, D2 o D3'
                : fichaType === 'TER100'
                    ? 'TER100: Sustitución de caldera de combustión existente por bomba de calor de accionamiento eléctrico'
                    : 'RES060: Sustitución de caldera de combustión por una bomba de calor tipo aire-aire, aire-agua, agua-agua o combinadas';
    // Dirección de la INSTALACIÓN (vivienda del Catastro), NUNCA la del cliente.
    const instAddr = buildInstalacionAddress(expediente);
    const ccaa = (instAddr.ccaa || 'CASTILLA-LA MANCHA').toUpperCase();
    const dirActuacion = instAddr.full.toUpperCase() || dash;
    const opInputs = op?.datos_calculo?.inputs || {};
    // inst.cambio_acs es autoritativo (fijado por el usuario en InstalacionModule);
    // si no está establecido aún, cae al valor del calculador de la oportunidad.
    const hasAcs = inst.cambio_acs != null
        ? !!(inst.cambio_acs === true || inst.cambio_acs === 'si')
        : !!(opInputs.changeAcs === true || opInputs.changeAcs === 'si' || opInputs.incluir_acs === true || opInputs.incluir_acs === 'si');
    // Nº de serie de los equipos. En instalaciones EN CASCADA hay varias unidades
    // y TODAS deben figurar aquí (la casilla oficial dice "de los equipos", en
    // plural). formatSeries numera las unidades cuando hay más de una.
    const nUdsCal = countUnidades(inst.aerotermia_cal);
    const nUdsAcs = inst.misma_aerotermia_acs ? nUdsCal : countUnidades(inst.aerotermia_acs);
    const snExt = formatSeries(inst.aerotermia_cal, { dash, sep, prefijo: '' });
    // ACS resuelto con un ACUMULADOR: el depósito solo tiene nº de serie si se ha
    // declarado a mano (no es un equipo del catálogo). Si no lo tiene, NO se
    // imprime la línea de la ud. interior: repetir ahí la serie de la exterior le
    // dice al verificador que hay dos equipos donde solo hay uno.
    const acsAero = inst.misma_aerotermia_acs ? inst.aerotermia_cal : inst.aerotermia_acs;
    const acsEsAcumulador = esAcumuladorAcs(acsAero);
    const snAcum = acsEsAcumulador ? datosAcumulador(acsAero).serie : '';
    // ⚠️ La SERIE de la ud. interior la decide el DATO, no el flag: un conjunto
    // bibloc son dos aparatos con dos placas, y con `misma_aerotermia_acs` en
    // true esta línea repetía la de la unidad exterior teniendo la de dentro
    // guardada en el nodo de ACS. Ver `acsSerieDeclarada` en aerotermiaUnits.js.
    const snInt = acsEsAcumulador
        ? snAcum
        : ((inst.misma_aerotermia_acs && !acsSerieDeclarada(inst))
            ? snExt
            : formatSeries(inst.aerotermia_acs, { dash, sep, prefijo: '' }));
    // El ACS lo da OTRA máquina del catálogo (p. ej. una bomba de calor de ACS
    // aparte junto a una aerotermia monobloc): esa serie NO es de una «ud.
    // interior», que el monobloc no tiene. Se rotula como lo hace el CIFO («Nº
    // serie equipo ACS») para que los dos documentos digan lo mismo. Medido en
    // 26RES060_195 (Aerosun Advanced 12 + HTW-AT-V100MR290A). Lo decide la
    // MÁQUINA (`acsEsOtraMaquina`), no el flag — regla 49.
    const acsAparte = !acsEsAcumulador && acsEsOtraMaquina(inst);
    // Y una «ud. interior» con la MISMA serie que la exterior no es un segundo
    // aparato: es la misma máquina vista desde el nodo de ACS (el clon del flag o
    // el autorrelleno de un conjunto). Repetirla le dice al verificador que hay
    // dos equipos donde hay uno — medido en 26RES060_136, monobloc Aerosun Confort
    // 12 con «Ud. interior: <serie de la exterior>». Un bibloc con la serie de la
    // de dentro declarada (regla 12.e) no se mueve: sus dos series son distintas.
    const normSerie = (s) => String(s || '').replace(/<br>|\n/g, '|').replace(/[^A-Za-z0-9|]/g, '').toUpperCase();
    const serieDeVerdad = (s) => !!normSerie(s).replace(/\|/g, '');
    const intRepiteExt = !acsAparte && !acsEsAcumulador
        && serieDeVerdad(snExt) && normSerie(snInt) === normSerie(snExt);
    // REGLA (usuario, 18/10/2026) — la serie del equipo de ACS se declara SIEMPRE
    // que se actúa sobre el ACS con una bomba de calor (la de calefacción si es su
    // ud. interior, o un aerotermo de ACS aparte) o con un ACUMULADOR del que
    // tenemos la placa (su serie escrita). NO sale si no se actúa sobre el ACS o
    // si lo que se pone es un TERMO ELÉCTRICO (efecto Joule, fuera del alcance):
    // mismo criterio que `acsEnAlcance`, con el que el CIFO decide su fila.
    const acsEsTermo = esTermoElectrico(acsAero) || esTermoElectrico(inst.aerotermia_acs);
    const mostrarInt = hasAcs && !acsEsTermo && (!acsEsAcumulador || !!snAcum) && !intRepiteExt;
    const refCatastral = instAddr.refCatastral || dash;
    // Con una sola unidad la línea queda igual que siempre ("Ud. exterior: XXX").
    // Con varias, el rótulo lleva el recuento y las series se listan numeradas debajo.
    const bloqueSeries = (label, plural, n, valor) =>
        n > 1 ? `${plural} (${n}):${sep}${valor}` : `${label}: ${valor}`;
    // Una unidad SIN nº de serie no deja un rótulo suelto: en el impreso oficial
    // "Ud. exterior:" y nada detrás es una línea que no dice nada (la maqueta ahí
    // pinta la raya de guiones bajos, que sí se lee como "falta el dato").
    const conValor = (linea) => !!String(linea).replace(/^[^:]*:\s*/, '').trim();
    const serialsLineas = [
        bloqueSeries('Ud. exterior', 'Uds. exteriores', nUdsCal, snExt),
        // Un aerotermo de ACS aparte o un acumulador no son una «ud. interior»:
        // se rotulan como el CIFO («Nº serie equipo ACS»).
        ...(mostrarInt ? [(acsAparte || acsEsAcumulador)
            ? bloqueSeries('Equipo ACS', 'Equipos ACS', acsEsAcumulador ? 1 : nUdsAcs, snInt)
            : bloqueSeries('Ud. interior', 'Uds. interiores', acsEsAcumulador ? 1 : nUdsAcs, snInt)] : []),
    ].filter(conValor);
    // VARIOS CEDENTES (logic/cedentes.js): cada uno firma SU Anexo I. `opts.cedente`
    // es el índice del cedente cuyo impreso se está rellenando (0 = el titular,
    // que es lo de siempre). Lo demás del impreso —la actuación, las ayudas, el
    // bono social— es común a todos.
    const cedentes = cedentesDe(cliente);
    const ced = cedentes[Math.min(Math.max(0, opts.cedente || 0), cedentes.length - 1)];
    const nombrePropietario = ced.nombre || dash;
    const nif = ced.dni || dash;
    // Apartado 3 — REPRESENTACIÓN (logic/representacion.js). Una empresa la tiene
    // siempre (su representante legal) y un particular solo si está marcado como
    // representado (un poder). Sin ella el apartado va en blanco y SIN casillas:
    // el titular firma en su nombre. El propietario del ahorro no cambia.
    const rep = representacionDe(ced);
    const esEmpresa = !!ced.es_empresa;
    const hayRepresentante = rep.hay;
    const nombreRepresentante = rep.nombre;
    const dniRepresentante = rep.dni;
    const firmante = hayRepresentante && nombreRepresentante ? nombreRepresentante : nombrePropietario;
    const domicilio = [cliente.direccion, cliente.codigo_postal, cliente.municipio].filter(Boolean).join(', ') || dash;
    const municipioFirma = (cliente.municipio || dash).toUpperCase();
    const fechaFirma = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });

    // Las tres partes de la fecha que pide el impreso oficial ("en ___, a __ de
    // ______ de 20__"). El HTML las escribe seguidas; el formulario, en sus tres
    // casillas. Salen del MISMO Date para que no puedan discrepar.
    const hoy = new Date();
    const fechaPartes = {
        dia: String(hoy.getDate()),
        mes: hoy.toLocaleDateString('es-ES', { month: 'long' }),
        anio2: String(hoy.getFullYear()).slice(-2),
    };

    return {
        numexpte, fichaType, nombreActuacion, codigoFicha,
        ccaa, dirActuacion, refCatastral,
        // Las líneas del recuadro "número de serie de los equipos": el HTML las une
        // con <br> y el formulario con saltos de línea.
        serialsLineas,
        nombrePropietario, nif, domicilio,
        // El de cada cedente si lo dio; si no, el del titular (es la misma vivienda).
        telefono: ced.tlf || cliente.tlf || cliente.telefono || dash,
        email: ced.email || cliente.email || dash,
        nCedentes: cedentes.length,
        hasAcs,
        esEmpresa, hayRepresentante, nombreRepresentante, dniRepresentante, firmante,
        // Domicilio, teléfono y email del representante (los del titular si no
        // tiene otros: logic/representacion.js).
        domicilioRepresentante: rep.domicilio,
        tlfRepresentante: rep.tlf,
        emailRepresentante: rep.email,
        // Con qué título se acredita: poder notarial (fecha + protocolo) u otro
        // documento (título + fecha). Sin representación, ninguna casilla.
        poderNotarial: rep.tipo === 'NOTARIAL',
        poderFecha: rep.tipo === 'NOTARIAL' ? rep.fecha : '',
        poderProtocolo: rep.tipo === 'NOTARIAL' ? rep.protocolo : '',
        otroDoc: rep.tipo === 'OTRO',
        otroDocumento: rep.otroDocumento,
        faltaRepresentacion: rep.falta,
        municipioFirma, fechaFirma, fechaPartes,
        bonoSocial, noSolicitado, seSolicitado, ayudaOptions, ayudaFields,
    };
};

export const buildAnexoIHtml = (expediente, results, states = {}, isForPdf = true) => {
    // VARIOS CEDENTES (logic/cedentes.js): un impreso por cedente, uno detrás de
    // otro y cada uno con SU firma. Con uno solo, exactamente lo de siempre.
    const n = cedentesDe(expediente?.clientes).length;
    const content = Array.from({ length: n }, (_, i) => paginasAnexoI(expediente, results, states, isForPdf, i)).join('');
    if (isForPdf) {
        return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><style>body{margin:0;padding:0;}${ANEXO_I_CSS}.doc-wrap{background:white!important;padding:0!important;}@page{size:A4;margin:0;}</style></head><body><div class="doc-wrap">${content}</div></body></html>`;
    }
    return content;
};

/** Las tres páginas del impreso clásico para el cedente `cedente` (0 = titular). */
const paginasAnexoI = (expediente, results, states, isForPdf, cedente) => {
    const d = deriveAnexoI(expediente, results, states, { cedente });
    const {
        numexpte, nombreActuacion, codigoFicha, ccaa, dirActuacion, refCatastral,
        nombrePropietario, nif, domicilio, telefono, email,
        hayRepresentante, nombreRepresentante, dniRepresentante, firmante,
        domicilioRepresentante, tlfRepresentante, emailRepresentante,
        poderNotarial, poderFecha, poderProtocolo, otroDoc, otroDocumento,
        municipioFirma, fechaFirma,
        bonoSocial, noSolicitado, seSolicitado, ayudaOptions, ayudaFields,
    } = d;
    const serialsHtml = d.serialsLineas.join('<br>');   // el <br> interno ya lo pone `sep`

    const cb = (v) => v ? 'X' : '';
    const edVal = (f) => ayudaFields[f] || '';

    const content = `
        <div class="doc-page">
            <div class="doc-title">${ANEXO_I_TEXTS.TITULO_PRINCIPAL}</div>
            <div class="doc-sec-title">1. Identificación de la actuación de ahorro de energía</div>
            <table class="doc-table">
                <tr><td class="lbl">Nombre de la actuación</td><td>${nombreActuacion}</td></tr>
                <tr><td class="lbl">Código y nombre de la ficha</td><td>${codigoFicha}</td></tr>
                <tr><td class="lbl">Comunidad autónoma en la que se ejecutó la actuación<sup>1</sup></td><td>${ccaa}</td></tr>
                <tr><td class="lbl">Dirección postal de la instalación en que se ejecutó la actuación</td><td>${dirActuacion}</td></tr>
                <tr><td class="lbl">Referencia catastral de la localización de la actuación</td><td>${refCatastral}</td></tr>
                <tr><td class="lbl">En su caso, número de serie de los equipos</td><td>${serialsHtml}</td></tr>
            </table>
            <div class="doc-sec-title">2. Identificación del propietario inicial del ahorro y del beneficiario</div>
            <table class="doc-table">
                <tr><td class="lbl">Propietario inicial del ahorro<sup>2</sup> (Nombre y apellidos / Razón social)</td><td colspan="2">${nombrePropietario}</td><td style="width:10%">NIF/NIE</td><td>${nif}</td></tr>
                <tr><td class="lbl">Domicilio</td><td colspan="4">${domicilio}</td></tr>
                <tr><td class="lbl">Teléfono</td><td colspan="4">${telefono}</td></tr>
                <tr><td class="lbl">Correo electrónico</td><td colspan="4">${email}</td></tr>
            </table>
            <div class="doc-p" style="font-size: 11pt; margin-top: 6px">En el caso de que el propietario inicial del ahorro no coincida con el beneficiario del ahorro, completar también la siguiente tabla:</div>
            <table class="doc-table">
                <tr><td class="lbl">Beneficiario del ahorro<sup>3</sup> (Nombre y apellidos / Razón social)</td><td colspan="2"></td><td style="width:10%">NIF/NIE</td><td></td></tr>
                <tr><td class="lbl">Domicilio</td><td colspan="4"></td></tr>
                <tr><td class="lbl">Teléfono</td><td colspan="4"></td></tr>
                <tr><td class="lbl">Correo electrónico</td><td colspan="4"></td></tr>
            </table>
            <div class="doc-fn">
                <sup>1</sup> En el caso de que la actuación exceda el ámbito territorial de una comunidad autónoma, indicar en este apartado: "Excede el ámbito territorial de una comunidad autónoma".<br>
                <sup>2</sup> Persona física o jurídica que lleva a cabo la inversión de la actuación en eficiencia energética.<br>
                <sup>3</sup> Aquella persona física o jurídica que, siendo titular, arrendatario u ocupante de las instalaciones sobre las que se ha ejecutado la actuación de eficiencia energética, obtiene un impacto positivo de los ahorros de energía final generados.
            </div>
        </div>
        <div class="doc-page">
            <div class="doc-sec-title">3. Identificación del representante del propietario inicial del ahorro (a indicar únicamente en caso de representación)</div>
            <table class="doc-table">
                <tr><td class="lbl">Representante (Nombre y apellidos / Razón social)</td><td colspan="2">${hayRepresentante ? nombreRepresentante : ''}</td><td style="width:10%">NIF/NIE</td><td>${hayRepresentante ? dniRepresentante : ''}</td></tr>
                <tr><td class="lbl">Domicilio</td><td colspan="4">${hayRepresentante ? domicilioRepresentante : ''}</td></tr>
                <tr><td class="lbl">Teléfono</td><td colspan="4">${hayRepresentante ? tlfRepresentante : ''}</td></tr>
                <tr><td class="lbl">Correo electrónico</td><td colspan="4">${hayRepresentante ? emailRepresentante : ''}</td></tr>
            </table>
            <div class="doc-p">Ostentando poderes suficientes según:</div>
            <div class="doc-check-row"><div class="doc-check-box">${cb(poderNotarial)}</div> <span>Poder Notarial de fecha ${poderFecha ? `<b>${poderFecha}</b>` : '______________'} y número de protocolo ${poderProtocolo ? `<b>${poderProtocolo}</b>` : '______________'}. Se adjunta copia a la presente.</span></div>
            <div class="doc-check-row"><div class="doc-check-box">${cb(otroDoc)}</div> <span>Otro documento (identificar título y fecha de formalización): ${otroDocumento ? `<b>${otroDocumento}</b>` : '______________'}. Se adjunta copia a la presente.</span></div>
            <div class="doc-p" style="margin-top:10px">Manifestando que dichos poderes no se encuentran revocados, modificados ni limitados.</div>
            <div class="doc-sec-title">4. Indicación de si el propietario inicial del ahorro o el beneficiario son perceptores del bono social, en sus modalidades eléctrico o térmico.</div>
            <table class="doc-table">
                <tr>
                    <td class="lbl" style="width: 30%">Perceptor de bono social<br>(Seleccionar las opciones que correspondan)</td>
                    <td>
                        ${ANEXO_I_TEXTS.BONO_LABELS.map((lbl, i) => `
                            <div class="doc-check-row" ${isForPdf ? '' : `data-type="bono" data-idx="${i}"`}>
                                <div class="doc-check-box">${cb(bonoSocial[i])}</div> <span>${lbl}</span>
                            </div>
                        `).join('')}
                    </td>
                </tr>
            </table>
        </div>
        <div class="doc-page" ${isForPdf ? '' : 'style="height: auto; min-height: 1123px; padding-bottom: 50px;"'}>
            <div class="doc-p">En relación con la actuación arriba indicada, el abajo firmante:</div>
            <div class="doc-title" style="margin: 20px 0">DECLARA RESPONSABLEMENTE</div>
            <div class="doc-check-row" ${isForPdf ? '' : 'data-type="radio" data-val="no"'}><div class="doc-check-box">${cb(noSolicitado)}</div> <span>NO SE HA SOLICITADO a otros organismos o administraciones internacionales, nacionales, autonómicas o locales, una ayuda o subvención para la misma actuación.</span></div>
            <div class="doc-check-row" ${isForPdf ? '' : 'data-type="radio" data-val="si"'}><div class="doc-check-box">${cb(seSolicitado)}</div> <span>SE HA SOLICITADO a otros organismos o administraciones internacionales, nacionales, autonómicas o locales, una ayuda o subvención para la misma actuación, y en ese caso:</span></div>
            <div style="margin-left: 30px">
                <div class="doc-check-row" ${isForPdf ? '' : 'data-type="ayudaOp" data-idx="0"'}><div class="doc-check-box">${cb(ayudaOptions[0])}</div> <span>Se ha obtenido dicha ayuda o subvención para la misma actuación.</span></div>
                <div class="doc-check-row" ${isForPdf ? '' : 'data-type="ayudaOp" data-idx="1"'}><div class="doc-check-box">${cb(ayudaOptions[1])}</div> <span>No se ha obtenido dicha ayuda o subvención para la misma actuación.</span></div>
                <div class="doc-check-row" ${isForPdf ? '' : 'data-type="ayudaOp" data-idx="2"'}><div class="doc-check-box">${cb(ayudaOptions[2])}</div> <span>Está pendiente de resolución dicha ayuda o subvención solicitada para la misma actuación.</span></div>
            </div>
            <div class="doc-p" style="margin-top: 20px">En todo caso, se deberán indicar los siguientes datos para cada ayuda o subvención:</div>
            <table class="doc-table">
                ${Object.entries({
                    // Los rótulos del impreso OFICIAL, literales. Se generaban a
                    // partir del nombre del campo ("Denominacion", "Anio",
                    // "Disposicion"): sin tildes y sin el resto del enunciado. No
                    // cantaba porque la tabla salía vacía; en cuanto se rellena, un
                    // Anexo I con rótulos que no son los del Ministerio es lo
                    // primero que ve quien lo revisa.
                    denominacion:     'Denominación del programa de ayuda',
                    entidad:          'Entidad u órgano gestor',
                    anio:             'Año',
                    disposicion:      'Disposición reguladora',
                    num_expediente:   'Número de expediente',
                    estado:           'Estado de la concesión',
                    fecha_solicitud:  'Fecha de solicitud',
                    fecha_resolucion: 'Fecha de la resolución de concesión',
                    cuantia:          'Cuantía de la ayuda obtenida o esperada',
                }).map(([field, rotulo]) => `
                    <tr>
                        <td class="lbl">${rotulo}</td>
                        <td contenteditable="${!isForPdf}" class="${isForPdf ? '' : 'doc-editable'}" data-field="${field}">${edVal(field)}</td>
                    </tr>
                `).join('')}
            </table>
            <div class="doc-p" style="margin-top: 30px">Asimismo, se COMPROMETE a comunicar cualquier modificación o variación de las circunstancias anteriores en un plazo máximo de cinco días al sujeto obligado o sujeto delegado con el que haya formalizado el convenio CAE.</div>
            <div class="doc-p" style="margin-top: 15px">Y para que así conste, firma la presente en <b>${municipioFirma}</b>, a <b>${fechaFirma}</b>.</div>
            <div class="doc-signature">
                <div>Fdo.: <b>${firmante}</b></div>
                ${hayRepresentante && nombreRepresentante ? `<div style="font-size: 10pt">En representación de <b>${nombrePropietario}</b></div>` : ''}
                <div style="font-size: 9pt; margin-top: 5px">(Firma del propietario inicial del ahorro o representante del mismo).</div>
            </div>
        </div>
    `;
    return content;
};

/**
 * Convenio de Cesión de Ahorros (CAE).
 *
 * `opts.previo` fuerza la redacción: true = actuación PREVISTA (obra sin
 * terminar), false = actuación EJECUTADA. Si no se pasa, la decide
 * `esCesionPrevia(expediente)`. El documento, el nombre de fichero y el slot
 * son los MISMOS en los dos casos: lo que cambia es el tiempo verbal.
 */
export const buildAnexoCesionHtml = (expediente, results, opts = {}) => {
    const previo = opts.previo !== undefined ? !!opts.previo : esCesionPrevia(expediente);
    const op = expediente.oportunidades || {};
    const cliente = expediente.clientes || {};
    const inst = expediente.instalacion || {};
    const numexpte = expediente.numero_expediente || '___________';
    const municipioFecha = (cliente.municipio || 'Tomelloso').toUpperCase();
    const fechaFirma = new Date().toLocaleDateString('es-ES', { day: 'numeric', month: 'long', year: 'numeric' });
    const nombreCedente = [cliente.nombre_razon_social, cliente.apellidos].filter(Boolean).join(' ') || '___________';
    const dniCedente = cliente.dni_nie || cliente.dni || '___________';
    // Persona jurídica: el convenio lo firma el representante legal en nombre de la
    // sociedad, igual que el Cesionario. El nombre/NIF del Cedente sigue siendo el
    // de la empresa; quien comparece (y firma) es el representante.
    const esEmpresa = !!cliente.es_empresa;
    const nombreRepresentante = [cliente.representante_nombre, cliente.representante_apellidos].filter(Boolean).join(' ') || '___________';
    const dniRepresentante = cliente.representante_dni || '___________';
    // Particular REPRESENTADO (logic/representacion.js): comparece y firma su
    // representante, con el título que lo acredita — lo mismo que el Anexo I.
    const repCed = representacionDe(cliente);
    const particularRepresentado = !esEmpresa && repCed.hay;
    const tituloRepresentacion = repCed.tipo === 'NOTARIAL'
        ? `poder notarial de fecha ${repCed.fecha || '___________'}${repCed.protocolo ? ` y número de protocolo ${repCed.protocolo}` : ''}`
        : (repCed.otroDocumento || '___________');
    const firmanteCedente = (esEmpresa || particularRepresentado) ? nombreRepresentante : nombreCedente;
    // Concuerda con el sexo de la ficha; sin él, las dos formas.
    const representadaO = cliente.sexo === 'MUJER' ? 'representada' : cliente.sexo === 'HOMBRE' ? 'representado' : 'representada/o';
    const dirCedente = [cliente.direccion, cliente.codigo_postal, `${cliente.municipio} (${cliente.provincia})`].filter(Boolean).join(', ').toUpperCase() || '___________';
    const telCedente = cliente.tlf || cliente.telefono || '___________';
    const emailCedente = cliente.email || '___________';
    const numCuenta = cliente.numero_cuenta || '___________________________';
    const hayCuenta = tieneCuentaBancaria(cliente);
    // VARIOS CEDENTES (copropietarios que pagan la obra, logic/cedentes.js). Con
    // uno solo, NADA de lo de abajo cambia: el convenio sale como siempre. Con
    // varios comparecen todos, se añade la cláusula de pluralidad y las firmas
    // pasan a una tercera hoja (casillas fijas, logic/signBoxes.js).
    const cedentes = cedentesDe(cliente);
    const varios = cedentes.length > 1;
    const aeRaw = results?.savingsKwh || 0;
    // V5 — el ahorro es SIEMPRE estimado y el importe SIEMPRE orientativo: los
    // nombres lo dicen, para que nadie los imprima como cifras cerradas.
    const ahorroEstimadoKwh = Math.round(aeRaw).toLocaleString('es-ES', { useGrouping: true });
    const opInputs = op?.datos_calculo?.inputs || {};
    const { rate: rateMwh } = getClientCaeRate(expediente);
    // La cláusula cuarta declara el precio unitario en €/kWh, que es la unidad en
    // la que la propia cláusula tercera mide el ahorro. La app lo guarda en €/MWh
    // (95 €/MWh), así que se convierte: imprimir "95 €/kWh" junto a un importe
    // calculado a 0,095 €/kWh sería un contrato que se contradice a sí mismo por
    // un factor de mil, y es lo primero que multiplica quien lo revisa.
    const precioCaeEurKwh = rateMwh
        ? (rateMwh / 1000).toLocaleString('es-ES', { minimumFractionDigits: 3, maximumFractionDigits: 5 })
        : '___________';
    const beneficioRaw = results?.caeBonus ?? (aeRaw && rateMwh ? aeRaw / 1000 * rateMwh : null);
    const importeOrientativo = beneficioRaw ? Math.round(beneficioRaw).toLocaleString('es-ES', { useGrouping: true }) : '___________';
    // Coste de gestión del expediente CAE que asume el Cedente. Si es 0 (toggle
    // "Descuento Certificados" activo), BROKERGY lo asume íntegramente.
    //
    // REGLA — sin deducción, el convenio NO dice NADA del coste de gestión. Antes
    // el párrafo se reescribía como reclamo ("la gestión es completamente
    // gratuita, BROKERGY corre con estos costes"): esto es un contrato que lee el
    // verificador, y ahí no pinta nada una oferta comercial que además le mete al
    // Cedente en la cabeza un coste que en su caso no existe. Sin deducción, el
    // importe íntegro de la cláusula cuarta es lo que se debe, que es el
    // comportamiento por defecto de cualquier contrato: el silencio es correcto.
    //
    // Además el párrafo se afirmaba en falso siempre que faltaba el dato: un
    // expediente sin CEE llega aquí sin `caeMaintenanceCost` y prometía gratuidad
    // sin haberla comprobado.
    const certCost = results?.caeMaintenanceCost ?? 0;
    const certCostStr = Math.round(certCost).toLocaleString('es-ES', { useGrouping: true });
    // Localización de la INSTALACIÓN (Catastro), independiente del domicilio del
    // cliente (que arriba se usa en `dirCedente` como dato legal del cedente).
    const instAddr = buildInstalacionAddress(expediente);
    const municipioAct = (instAddr.municipio || '___________').toUpperCase();
    const provinciaAct = (instAddr.provincia || '___________').toUpperCase();
    const ccaa = (instAddr.ccaa || '___________').toUpperCase();
    const refCatastral = instAddr.refCatastral || '___________';
    const coordX = inst.coord_x || opInputs.coordX || opInputs.coord_x || '___________';
    const coordY = inst.coord_y || opInputs.coordY || opInputs.coord_y || '___________';
    // Las coordenadas se capturan del Catastro (referencia catastral) en
    // EPSG:25830, que es huso 30 ETRS89. Se indica siempre el huso, y con el
    // MISMO rótulo en todos los documentos: «ETRS89 · huso 30 N».
    const husoSuffix = ' (ETRS89 · huso 30 N)';

    const numexp = expediente.numero_expediente || '';
    const fichaType = numexp.includes('RES080') ? 'RES080'
                    : numexp.includes('RES093') ? 'RES093'
                    : numexp.includes('TER173') ? 'TER173'
                    : numexp.includes('TER100') ? 'TER100'
                    : (op.ficha || 'RES060');

    const descripcionActuacion = fichaType === 'RES080'
        ? 'Rehabilitación profunda de edificios de viviendas'
        : fichaType === 'RES093'
            ? 'Hibridación de combustión con bomba de calor de accionamiento eléctrico'
            : fichaType === 'TER173'
                ? 'Hibridación en modo paralelo de caldera de combustión con bomba de calor de accionamiento eléctrico (sector terciario)'
                : fichaType === 'TER100'
                    ? 'Sustitución de caldera de combustión por bomba de calor de accionamiento eléctrico (sector terciario)'
                    : 'Sustitución de caldera de combustión por una bomba de calor aire-agua (aerotermia)';

    const vidaUtilTexto = fichaType === 'RES080'
        ? 'La vida útil de la actuación de eficiencia energética recogida en la cláusula 1 de este convenio es de 15 años para bombas de calor aire-agua y de 25 años para la sustitución de ventanas e instalación de aislamiento térmico.'
        : 'La vida útil de la actuación de eficiencia energética recogida en la cláusula 1 de este convenio es de 15 años.';

    // ── Vía del FACTOR MULTIPLICADOR (BOE-A-2026-23367) ──────────────────────
    // Un expediente FM firma UN convenio que vale para las DOS fichas (Fran,
    // 08/11/2026): la FM como PRINCIPAL y la general como SUBSIDIARIA, con la
    // autorización ya firmada para pasar de una a otra si la FM no se puede
    // justificar. Así un rechazo de la vía no obliga a firmar otro convenio.
    // Del 08/11 al 30/11/2026 eso lo llevó a TRES hojas (la tercera, de firmas); desde
    // la V8 FM vuelve a DOS con un cedente (ver `tresHojas`). La firma decide la casilla
    // por el nº de páginas (signBoxes.cajaConvenioCedente), así que vale tal cual.
    const fmConvenio = fichaOficialDeExpediente(expediente);
    const fmCifras = fmConvenio ? cifrasConvenioFm(expediente, results, { rateMwh }) : null;
    const fmDoble = !!fmCifras?.doble;
    // Fran, 30/11/2026: «que sean 2 páginas para firmar, como lo teníamos». Con UN
    // cedente el convenio FM vuelve a DOS hojas, con la firma al pie de la 2 (las
    // casillas de siempre, SIGN_BOXES.anexo_cesion_*): para que quepa, los textos FM
    // van condensados (V8 FM). Con varios cedentes sigue en tres o cuatro.
    const tresHojas = varios;
    // En dos hojas, la Tercera entera (autorización, tabla y estimaciones) cierra la
    // hoja 1, y la Cuarta y la Quinta abren la 2. Lo mide check_anexo_cesion_2pag.mjs.
    const fmEnDos = !!fmConvenio && !varios;
    // Punto 13 de la RES060_FM (zona D o E): la cláusula del «informado» va en la
    // hoja de FIRMAS, encima de las casillas (logic/viaFm.js · informadoFgEnConvenio).
    const informadoFg = fmConvenio ? informadoFgEnConvenio(expediente) : null;
    // RES060_FM: el ámbito (caldera retirada o en preinstalación), la residencia
    // habitual (punto 4) y la oferta de mantenimiento (punto 8), al final de la Octava.
    const declaracionFm = fmConvenio
        ? textoDeclaracionFmRes060({ numero: expediente.numero_expediente, via: expediente.documentacion?.via_fm, previo })
        : null;
    // FM con VARIOS cedentes: la tabla no cabe ni en tres; va en CUATRO y las firmas
    // pasan a la cuarta (signBoxes.paginaFirmasConvenio). Lo mide check_anexo_cesion_2pag.mjs.
    // Con la cláusula del punto 13 también: con varios en tres hojas, la de firmas
    // lleva las Notificaciones y no le queda sitio encima de las casillas.
    const cuatroHojas = varios && (fmDoble || !!informadoFg);
    const paginaFirmas = cuatroHojas ? 4 : 3;
    // Con tres o cuatro hojas, la Tercera SUBE a la hoja 1 detrás de la Segunda si
    // cabe, para que la hoja 1 no se quede a medias y el hueco, si lo hay, caiga al
    // final de la última hoja de texto, antes de la de firmas (Fran, 08/11/2026: «hay
    // mucho hueco»). Cabe con un cedente (en la FM, la autorización y su tabla) y
    // con hasta tres cedentes fuera de la FM; con más, la tabla del encabezamiento y
    // el «Cuarto» del IRPF no le dejan sitio. Lo mide check_anexo_cesion_2pag.mjs.
    const terceraEnHoja1 = tresHojas && !cuatroHojas && (!varios || (!fmConvenio && cedentes.length <= 3));
    const kwhTxt = (v) => (v > 0 ? Math.round(v).toLocaleString('es-ES', { useGrouping: true }) : '___________');
    const eurTxt = (v) => (v > 0 ? Math.round(v).toLocaleString('es-ES', { useGrouping: true }) : '___________');
    const eurKwhTxt = (mwh) => (mwh > 0 ? (mwh / 1000).toLocaleString('es-ES', { minimumFractionDigits: 3, maximumFractionDigits: 5 }) : '___________');
    // En la vía FM la cifra que se declara primero es la de la ficha FM.
    const ahorroPrincipalKwh = fmDoble ? kwhTxt(fmCifras.fm.kwh) : ahorroEstimadoKwh;
    const sufijoSubsidiaria = !fmDoble ? '' : ` por la ficha <strong>${fmConvenio.codigo}</strong>, con factor multiplicador (o por la general <strong>${fmCifras.fichaGeneral}</strong>, cláusula tercera)`;

    // ── Redacción según el estado de la obra ─────────────────────────────────
    // Es el MISMO convenio: lo que cambia es el tiempo verbal y el carácter del
    // ahorro. En los DOS el ahorro se llama estimado —lo fija la ficha, no un
    // contador—; el previo añade además la salvedad de que la cesión se mantiene
    // íntegra si el verificado sale distinto, porque ahí no hay ni obra hecha.
    const expPrimero = previo
        ? `<strong>Primero.</strong> Que el Cedente tiene previsto llevar a cabo la actuación de eficiencia energética estandarizada consistente en la <em>"${descripcionActuacion}"</em>, y como resultado de la misma espera obtener unos ahorros de energía estimados en <strong>${ahorroPrincipalKwh} kWh/año</strong>${sufijoSubsidiaria}, conforme al Real Decreto 36/2023, de 24 de enero, por el que se establece un sistema de Certificados de Ahorro Energético (CAE).`
        : `<strong>Primero.</strong> Que como resultado de la actuación de eficiencia energética estandarizada llevada a cabo por el Cedente, consistente en la <em>"${descripcionActuacion}"</em>, se ha estimado un ahorro de <strong>${ahorroPrincipalKwh} kWh/año</strong>${sufijoSubsidiaria}, conforme al Real Decreto 36/2023, de 24 de enero, por el que se establece un sistema de Certificados de Ahorro Energético (CAE).`;

    const clPrimera = previo
        ? `El Cedente autoriza al Cesionario, en exclusiva, a gestionar en su nombre los ahorros energéticos que se generarán al llevar a cabo la actuación de eficiencia energética descrita como <em>"${descripcionActuacion}"</em>.`
        : `El Cedente autoriza al Cesionario, en exclusiva, a gestionar en su nombre los ahorros energéticos generados por la actuación de eficiencia energética descrita como <em>"${descripcionActuacion}"</em>.`;

    const clSegundaValidez = previo ? 'donde se ejecute' : 'donde se ha ejecutado';
    const clSegundaLugar   = previo ? 'La actuación va a llevarse a cabo' : 'La actuación se ha llevado a cabo';

    // V5 — tercera y cuarta ya NO se bifurcan por el estado de la obra: la
    // redacción nueva sirve para los dos casos (el ahorro es estimado se haya
    // ejecutado la obra o no, y el ajuste automático al verificado cubre la
    // salvaguarda que antes solo llevaba el convenio previo).
    const clTerceraGeneral = `El ahorro anual de energía estimado para la actuación es de <strong>${ahorroEstimadoKwh} kWh/año</strong>. Ambas partes reconocen que se trata de una estimación: el ahorro que finalmente genere Certificados de Ahorro Energético será el que resulte del proceso de verificación y del dictamen final del Ministerio para la Transición Ecológica y el Reto Demográfico, pudiendo ser superior o inferior al estimado. La contraprestación prevista en la cláusula cuarta se ajustará automáticamente al ahorro finalmente certificado, sin necesidad de novar este convenio, sin que la diferencia constituya incumplimiento ni dé derecho a indemnización a ninguna de las partes.`;

    // FM: la ficha PRINCIPAL, la SUBSIDIARIA y la autorización para pasar de una a
    // otra, con las dos cifras en una tabla (lo primero que mira quien lo revisa).
    // Filas de UNA línea (la ficha y su papel, sin más): la tabla sube con su
    // párrafo a la hoja 1 y la hoja no se queda a medias (Fran, 08/11/2026).
    const tablaFm = !fmDoble ? '' : `
            <table class="conv-tabla-pago conv-tabla-fm"><tr><th>Ficha</th><th>Ahorro anual estimado</th><th>Incentivo</th><th>Contraprestación orientativa</th></tr>
            <tr><td><strong>${fmConvenio.codigo}</strong> · principal</td><td><strong>${kwhTxt(fmCifras.fm.kwh)} kWh/año</strong></td><td>${eurKwhTxt(fmCifras.fm.rateMwh)} €/kWh</td><td><strong>${eurTxt(fmCifras.fm.eur)} €</strong></td></tr>
            <tr><td><strong>${fmCifras.fichaGeneral}</strong> · subsidiaria</td><td><strong>${kwhTxt(fmCifras.general.kwh)} kWh/año</strong></td><td>${eurKwhTxt(fmCifras.general.rateMwh)} €/kWh</td><td><strong>${eurTxt(fmCifras.general.eur)} €</strong></td></tr>
            </table>`;
    // La Tercera FM va en DOS trozos: la autorización con su tabla cierra la hoja 1 y
    // el párrafo de las estimaciones abre la 2 (ver p1/p2). La ficha se nombra por su
    // código y su BOE: el título entero de la ficha (dos líneas) no cabía.
    // V8 FM (30/11/2026): condensada para que el convenio de un cedente vuelva a dos
    // hojas. Dice lo mismo: ficha principal, autorización para la subsidiaria con sus
    // causas (cupo agotado incluido), tabla y ajuste al ahorro certificado.
    const clTerceraFmA = !fmDoble ? '' : `El Cesionario solicitará los Certificados de Ahorro Energético por la ficha <strong>${fmConvenio.codigo}</strong>, con factor multiplicador (BOE-A-2026-23367). Si no pudieran tramitarse por ella —${CAUSAS_SUBSIDIARIA_FM}—, el Cedente autoriza desde ahora al Cesionario a solicitarlos por la ficha general <strong>${fmCifras.fichaGeneral}</strong>, comunicándoselo y sin novar este convenio. Las estimaciones son:`;
    const clTerceraFmB = !fmDoble ? '' : `Son estimaciones: el ahorro certificado será el que resulte de la verificación y del dictamen final del Ministerio para la Transición Ecológica y el Reto Demográfico, y la contraprestación se ajustará a él automáticamente, al alza o a la baja, sin novar este convenio.`;

    const clCuarta = fmDoble
        ? `El incentivo económico será el precio por kWh certificado que la tabla de la cláusula tercera asigna a la ficha por la que se certifique${fmCifras.mismoPrecio ? ` (<strong>${eurKwhTxt(fmCifras.fm.rateMwh)} €/kWh</strong> en los dos casos)` : ''}; la contraprestación de la tabla es orientativa y se ajustará conforme a esa cláusula.`
        : `Las partes acuerdan fijar el valor del incentivo económico por participación en <strong>${precioCaeEurKwh} €/kWh</strong> de ahorro certificado. Aplicado al ahorro estimado en la cláusula tercera, la contraprestación ascendería, a título orientativo, a <strong>${importeOrientativo} €</strong>, importe que se ajustará al alza o a la baja conforme a dicha cláusula.`;

    const bloqueCoste = certCost > 0
        ? `<p class="conv-p">El Cedente recibirá el importe final tras deducir del monto establecido en la cláusula cuarta la cantidad de <strong>${certCostStr} €</strong>, en concepto de los costes de gestión técnica y administrativa necesarios para la tramitación del expediente CAE.</p>`
        : '';

    // Sin IBAN el convenio no deja un hueco: dice de dónde saldrá la cuenta. La
    // acreditación de titularidad se exige SIEMPRE, se tenga o no el número.
    //
    // Con VARIOS cedentes: por defecto UNA cuenta designada por todos, que libera
    // al Cesionario frente a todos (arts. 1137 y 1142 CC). Solo si alguno declara
    // SU cuenta se reparte, y entonces se dice qué parte va a cada una.
    const reparto = varios ? repartoPago(cliente, beneficioRaw) : [];
    const bloqueCuentaVarios = !varios ? '' : (reparto.length <= 1
        ? (hayCuenta
            ? `<p class="conv-p">Los CEDENTES designan de común acuerdo, como única cuenta para el pago de la totalidad de la contraprestación, la siguiente cuenta, cuya titularidad deberá acreditarse mediante el correspondiente justificante emitido por la entidad bancaria:</p>
            <div class="conv-cuenta">${numCuenta}</div>`
            : `<p class="conv-p">Los CEDENTES designarán de común acuerdo una única cuenta para el pago de la totalidad de la contraprestación, cuya titularidad deberán acreditar mediante el correspondiente justificante emitido por la entidad bancaria, requisito sin el cual no podrá efectuarse el pago.</p>`)
        : `<p class="conv-p">A petición de los CEDENTES, la contraprestación se abonará repartida entre las siguientes cuentas, en la proporción indicada. La titularidad de cada cuenta deberá acreditarse mediante el correspondiente justificante emitido por la entidad bancaria:</p>
            <table class="conv-tabla-pago"><tr><th>Cuenta</th><th>Corresponde a</th><th>Parte</th></tr>
            ${reparto.map(g => `<tr><td class="iban">${g.iban || '___________________________'}</td><td>${g.cedentes.join(', ')}</td><td>${cuotaTxt(g.cuota_pct)} %</td></tr>`).join('')}
            </table>`);
    const bloqueCuenta = varios ? bloqueCuentaVarios : hayCuenta
        ? `<p class="conv-p">El CEDENTE recibirá el pago mediante transferencia bancaria a la siguiente cuenta de su titularidad, que deberá acreditar mediante el correspondiente justificante de titularidad emitido por la entidad bancaria:</p>
            <div class="conv-cuenta">${numCuenta}</div>`
        : fmConvenio
        ? `<p class="conv-p">El CEDENTE recibirá el pago por transferencia a la cuenta que aporte al Cesionario, cuya titularidad acreditará con el justificante de la entidad bancaria, requisito sin el cual no podrá efectuarse el pago.</p>`
        : `<p class="conv-p">El CEDENTE recibirá el pago mediante transferencia bancaria al número de cuenta bancaria que él mismo aporte al Cesionario a tal efecto. En todo caso, el Cedente deberá acreditar la titularidad de dicha cuenta mediante el correspondiente justificante de titularidad emitido por la entidad bancaria, requisito sin el cual no podrá efectuarse el pago.</p>`;

    const clVidaUtilCompromiso = previo
        ? 'Cedente y Cesionario se comprometen a que la medida generadora de ahorro, una vez ejecutada, se mantenga activa durante todo el tiempo de vida útil de la misma.'
        : 'Cedente y Cesionario se comprometen a mantener activa la medida generadora de ahorro durante todo el tiempo de vida útil de la misma.';

    const clDeclaracion = previo
        ? 'El Cedente se compromete a que, una vez firmado el presente convenio, no suscribirá convenios por los ahorros de energía previstos o generados por la misma actuación. Además, el Cedente declara que dichos ahorros energéticos no están comprometidos con ninguna otra entidad o acuerdo previo.'
        : 'El Cedente se compromete a que, una vez firmado el presente convenio, no suscribirá convenios por los ahorros de energía generados por la misma actuación. Además, el Cedente declara que los ahorros energéticos objeto de este convenio no están comprometidos con ninguna otra entidad o acuerdo previo.';

    // ── Vía del FACTOR MULTIPLICADOR: el CONSENTIMIENTO del punto 12 de su ficha ──
    // (BOE-A-2026-23367). Va SOLO en los expedientes FM (Fran, 07/11/2026) y con
    // los dos puntos que la ficha exige «claramente»: a) el incentivo tributa en
    // el IRPF y b) el ahorro depende de cómo funcione la bomba. Va como «Cuarto»
    // del EXPONEN en la hoja 1, con uno o con varios cedentes: el convenio FM va en
    // tres hojas (ver `tresHojas`) y en la de firmas pisaría las casillas, que van en
    // posición fija (51 px con 5 cedentes). Lo mide check_anexo_cesion_2pag.mjs.
    // Los textos, en logic/viaFm.js (los comparte con la propuesta).
    const consentimientoFm = !fmConvenio ? '' : (varios
        ? textoConsentimientoFmVarios({ codigo: fmConvenio.codigo, esEmpresa })
        : textoConsentimientoFm({ codigo: fmConvenio.codigo, esEmpresa }).replace(/^El Cedente/, 'el Cedente'));
    // La Séptima cita la declaración de ayudas: en la vía FM es el ANEXO A del
    // BOE-A-2026-23367 (el mismo título, «hasta ahora llamado anexo I»).
    const anexoAyudas = 'Anexo A';

    // ── Varios cedentes: comparecencia, cláusula de pluralidad y firmas ──────
    const reunidosVarios = !varios ? '' : `
            <p class="conv-p">De una parte, las personas que se indican a continuación, que ${previo ? 'van a llevar' : 'han llevado'} a cabo conjuntamente la inversión de la actuación objeto de este convenio, en la proporción que se indica:</p>
            <table class="conv-tabla-pago"><tr><th>Cedente</th><th>Documento de identificación</th><th>Parte de la inversión</th></tr>
            ${cedentes.map(x => `<tr><td><strong>${x.nombre || '___________'}</strong>${representacionDe(x).hay ? `, representada por Dª/D. ${[x.representante_nombre, x.representante_apellidos].filter(Boolean).join(' ') || '___________'} (${x.representante_dni || '___________'})` : ''}</td><td>${x.dni || '___________'}</td><td>${cuotaTxt(x.cuota_pct)} %</td></tr>`).join('')}
            </table>
            <p class="conv-p">Todos ellos mayores de edad (o, en el caso de las entidades, debidamente representadas) y con domicilio a efectos de notificaciones en <strong>${dirCedente}</strong>, teléfono de contacto <strong>${telCedente}</strong> y correo electrónico <strong>${emailCedente}</strong>, en adelante, conjuntamente, el <strong>Cedente</strong> o los <strong>Cedentes</strong>.</p>`;
    const clPluralidad = !varios ? '' : `
            <div class="conv-cl">
              <p><strong>Novena. Pluralidad de cedentes</strong><br>Los Cedentes son, en las proporciones indicadas en el encabezamiento, los propietarios iniciales del ahorro a efectos del artículo 2.f) del Real Decreto 36/2023, por ${previo ? 'llevar' : 'haber llevado'} a cabo conjuntamente la inversión, y ceden la totalidad del ahorro de la actuación. A efectos de la contraprestación de la cláusula cuarta, los Cedentes son acreedores solidarios frente al Cesionario (artículo 1137 del Código Civil): el pago íntegro en la cuenta o cuentas designadas en este convenio extingue la obligación del Cesionario frente a todos ellos (artículos 1142 y 1162 del Código Civil), sin que el Cesionario deba comprobar su reparto interno. Entre ellos, cada Cedente hace suyo el importe en proporción a su cuota, y quien lo reciba se obliga a entregar a los demás la parte que les corresponda (artículo 1143 del Código Civil). Los Cedentes declaran que el importe les corresponde a efectos fiscales según dichas cuotas. Cualquier cambio de la cuenta designada exigirá comunicación escrita firmada por todos los Cedentes.</p>
            </div>`;
    // La Tercera. En la vía FM con las dos fichas va partida: `clTerceraHtml` es la
    // autorización con su tabla y `clTerceraSigue`, el párrafo de las estimaciones.
    const clTerceraHtml = fmDoble ? `
            <div class="conv-cl">
              <p><strong>Tercera. Ahorro anual de energía y ficha por la que se tramita</strong><br>${clTerceraFmA}</p>
              ${tablaFm}
            </div>` : `
            <div class="conv-cl">
              <p><strong>Tercera. Ahorro anual de energía</strong><br>${clTerceraGeneral}</p>
            </div>`;
    const clTerceraSigue = !fmDoble ? '' : `
            <div class="conv-cl">
              <p>${clTerceraFmB}</p>
            </div>`;
    const clCuartaHtml = `
            <div class="conv-cl">
              <p><strong>Cuarta. Tipo de contraprestación</strong><br>${clCuarta}</p>
            </div>`;
    // V8 FM: las Notificaciones en un párrafo (los cuatro datos en una línea).
    const clNotificaciones = (ordinal) => fmConvenio ? `
            <div class="conv-cl">
              <p><strong>${ordinal}. Notificaciones</strong><br>Las comunicaciones entre las partes se harán por escrito, por cualquier medio que deje constancia de su contenido y de su recepción, en los domicilios indicados; al Cesionario, a la atención de Francisco Javier Moya López: Calle Don Sergio, 12 – 1ºE, 13700 Tomelloso (Ciudad Real) · 623926179 · info@brokergy.es.</p>
            </div>` : `
            <div class="conv-cl">
              <p><strong>${ordinal}. Notificaciones</strong><br>Todas las comunicaciones y notificaciones que deban realizarse las partes en virtud de este CONTRATO deberán efectuarse por escrito, por cualquier medio que deje constancia de su contenido, y la debida recepción por el destinatario.</p>
              <p>Las comunicaciones y notificaciones entre las Partes deberán ser remitidas a los domicilios y a la atención de las personas que se indican a continuación:</p>
              <li>Contacto: Francisco Javier Moya López</li>
              <li>Dirección: Calle Don Sergio, 12 – 1ºE, 13700 Tomelloso (Ciudad Real)</li>
              <li>Teléfono: 623926179</li>
              <li>E-mail: info@brokergy.es</li>
            </div>`;
    const clQuinta = `
            <div class="conv-cl">
              <p><strong>Quinta. Forma de pago de la contraprestación</strong><br>${fmConvenio ? 'El Cesionario pagará al Cedente el importe bruto acordado en la cláusula cuarta en el plazo máximo de sesenta (60) días desde que el Órgano Territorial emita los CAE a nombre del Sujeto Obligado que los adquiere.</p>' : `El Cesionario pagará al Cedente el importe bruto acordado en la cláusula cuarta en el plazo máximo de sesenta (60) días contados desde la fecha en la que el Órgano Territorial emita a nombre del Sujeto Obligado, comprador de los CAEs asociados a los ahorros cedidos a través de este convenio.</p>`}
            </div>`;
    // Las casillas de la hoja de firmas: 0 = el Cesionario, 1..n = los cedentes.
    const casilla = (i, etiqueta, dentro, nombre, extra = '') => {
        const c = casillaFirmaConvenioPx(i);
        return `<div class="conv-firma-abs" style="left:${c.left}px;top:${c.top}px;width:${c.width}px;height:${c.height}px">
              <div class="conv-sign-lbl">${etiqueta}</div>
              <div class="conv-sign-box">${dentro}</div>
              <div class="conv-sign-name">${nombre}${extra}</div>
            </div>`;
    };

    const hdr = `
        <div class="conv-hdr">
          <div class="conv-hdr-left">
            <span class="conv-expte-label">Nº Expediente</span>
            <span class="conv-expte-num">${numexpte}</span>
          </div>
          <img src="${APP_URL}/logo_brokergy_dark.png" class="conv-logo-img" alt="BROKERGY">
        </div>`;
    const footer = (pg) => `
        <div class="conv-footer">
          <span class="conv-footer-v">${fmConvenio ? 'V8 FM – 30/11/2026' : 'V5 – 09/09/2026'} · ${previo ? 'Actuación prevista' : 'Actuación ejecutada'}</span>
          <span class="conv-footer-b">BROKERGY</span>
          <span class="conv-footer-pg">${pg}</span>
        </div>`;

    const p1 = `
        <div class="conv-page">
          ${hdr}
          <div class="conv-body">
            <div class="conv-title">CONVENIO DE CESIÓN DE AHORROS ENERGÉTICOS</div>
            <div class="conv-dateline">En ${municipioFecha} a ${fechaFirma}</div>
            <div class="conv-subtitle">REUNIDOS</div>
            ${varios ? reunidosVarios : `<p class="conv-p">${esEmpresa
                ? `De una parte, Dª/D. <strong>${nombreRepresentante}</strong>, mayor de edad, con documento de identificación <strong>${dniRepresentante}</strong>, actuando en nombre y representación de la entidad <strong>${nombreCedente}</strong>, con código de identificación NIF <strong>${dniCedente}</strong> y domicilio a efectos de notificaciones en <strong>${dirCedente}</strong>, teléfono de contacto <strong>${telCedente}</strong> y correo electrónico <strong>${emailCedente}</strong>, en adelante el <strong>Cedente</strong>.`
                : particularRepresentado
                ? `De una parte, Dª/D. <strong>${nombreCedente}</strong>, mayor de edad, con documento de identificación <strong>${dniCedente}</strong>, ${representadaO} en este acto por Dª/D. <strong>${nombreRepresentante}</strong>, con documento de identificación <strong>${dniRepresentante}</strong>, en virtud de ${tituloRepresentacion}, y domicilio a efectos de notificaciones en <strong>${dirCedente}</strong>, teléfono de contacto <strong>${telCedente}</strong> y correo electrónico <strong>${emailCedente}</strong>, en adelante el <strong>Cedente</strong>.`
                : `De una parte, Dª/D. <strong>${nombreCedente}</strong>, mayor de edad, con documento de identificación <strong>${dniCedente}</strong> y domicilio a efectos de notificaciones en <strong>${dirCedente}</strong>, teléfono de contacto <strong>${telCedente}</strong> y correo electrónico <strong>${emailCedente}</strong>, en adelante el <strong>Cedente</strong>.`
            }</p>`}
            <p class="conv-p">De otra parte, Dª/D. ${FIRMANTE_CESIONARIO.nombre} mayor de edad, con documento de identificación ${FIRMANTE_CESIONARIO.nif}, actuando en nombre y representación de la entidad ${FIRMANTE_CESIONARIO.empresa} (<strong>BROKERGY</strong>), con código de identificación NIF ${FIRMANTE_CESIONARIO.cif} y domicilio a efectos de notificaciones en C/ Don Sergio, 12 – 1ºL de 13700 Tomelloso (Ciudad Real), en adelante el <strong>Cesionario</strong>.</p>
            <p class="conv-p"><strong>Las partes se reconocen mutua y recíprocamente la capacidad legal necesaria para otorgar este convenio y, a sus efectos, exponen lo siguiente:</strong></p>
            <div class="conv-subtitle">EXPONEN</div>
            <p class="conv-p">${expPrimero}</p>
            <p class="conv-p"><strong>Segundo.</strong> Que el Cedente desea participar en la valorización de dichos ahorros, autorizando al Cesionario para su gestión técnica y administrativa ante los organismos competentes, sin que ello constituya cesión onerosa ni transmisión patrimonial.</p>
            <p class="conv-p">Tercero. Que el Cesionario realiza la agrupación de actuaciones de eficiencia de diferentes particulares para alcanzar los umbrales requeridos por la normativa vigente para la emisión de CAEs, y ofrece a los participantes un incentivo económico por su participación.</p>
            ${consentimientoFm ? `<p class="conv-p"><strong>Cuarto.</strong> Que ${consentimientoFm}</p>` : ''}
            <p class="conv-p">Por lo tanto, ambas partes acuerdan suscribir el presente convenio con sujeción a las siguientes:</p>
            <div class="conv-subtitle">CLÁUSULAS</div>
            <div class="conv-cl">
              <p><strong>Primera. Objeto y exclusividad.</strong> ${clPrimera} Esta autorización se realiza a efectos de agrupación con otras actuaciones y tramitación ante los organismos competentes para la emisión de CAEs.</p>
            </div>
            <div class="conv-cl">
              <p><strong>Segunda. Localización geográfica de la instalación o instalaciones</strong><br>La cesión de los ahorros de energía prevista en el presente convenio sólo será válida en territorio español, ${clSegundaValidez} la actuación de eficiencia energética.</p>
              <p>${clSegundaLugar} en la localidad de <strong>${municipioAct}</strong>, provincia de <strong>${provinciaAct}</strong> de la Comunidad Autónoma de <strong>${ccaa}</strong>, siendo la referencia catastral de su ubicación <strong>${refCatastral}</strong> y sus coordenadas UTM${husoSuffix} X: <strong>${coordX}</strong> Y: <strong>${coordY}</strong></p>
            </div>
            ${(!tresHojas || terceraEnHoja1) ? clTerceraHtml : ''}
            ${fmEnDos ? clTerceraSigue : ''}
            ${tresHojas || fmEnDos ? '' : clCuartaHtml}
            ${tresHojas || fmEnDos ? '' : clQuinta}
          </div>
          ${footer(1)}
        </div>`;

    // V8 FM: la Sexta en un solo párrafo.
    const clSextaHtml = fmConvenio ? `
            <div class="conv-cl">
              <p><strong>Sexta. Vida útil de la actuación de eficiencia energética</strong><br>Cedente y Cesionario se comprometen a que la medida generadora de ahorro${previo ? ', una vez ejecutada,' : ''} se mantenga activa durante toda su vida útil, que es ${fichaType === 'RES080' ? 'de 15 años para las bombas de calor aire-agua y de 25 años para la sustitución de ventanas y el aislamiento térmico' : 'de 15 años'}. Si por causa imputable al Cedente se anulase o invalidase el CAE, este devolverá la contraprestación recibida en el plazo máximo de tres (3) días.</p>
            </div>` : `
            <div class="conv-cl">
              <p><strong>Sexta. Vida útil de la actuación de eficiencia energética</strong><br>${clVidaUtilCompromiso}</p>
              <p>En caso de que por causa imputable a una actuación del CEDENTE se anulase o invalidase el CAE, este estará obligado a devolver la contraprestación recibida por parte del CESIONARIO, en el plazo máximo de tres (3) días desde que esto se produzca.</p>
              <p>${vidaUtilTexto}</p>
            </div>`;
    const clSeptimaOctavaHtml = `
            <div class="conv-cl">
              <p><strong>Séptima. Percepción de financiación pública.</strong><br>${fmConvenio
                ? 'Las ayudas o subvenciones públicas solicitadas u obtenidas para la actuación se declaran en el «Anexo A» del BOE-A-2026-23367 (antes Anexo I; vale para las dos fichas de la cláusula tercera), que firma el Cedente, forma parte de este convenio y se presenta con el expediente.'
                : `La información relativa a la solicitud y/o percepción de ayudas o subvenciones públicas vinculadas a la actuación de ahorro energético objeto del presente convenio será proporcionada mediante el documento denominado "${anexoAyudas}: Declaración responsable formalizada por el propietario inicial del ahorro referida a la solicitud y/u obtención de ayudas o subvenciones públicas para la misma actuación de ahorro de energía"${fmConvenio ? ' (antes Anexo I; vale para las dos fichas de la cláusula tercera)' : ''}. Dicho anexo, debidamente firmado por el Cedente, se incorpora como parte integrante del presente convenio y deberá ser presentado junto con la documentación del expediente.`}</p>
              <p>${fmConvenio ? 'El Cedente informará al Cesionario de todas las ayudas públicas que obtenga para la actuación, también de las concedidas después de firmar este convenio.' : 'En todo caso, el Cedente se compromete a informar al Cesionario de todas las ayudas públicas que finalmente obtenga para, o con motivo de, la ejecución de la actuación, incluso si estas ayudas se conceden con posterioridad a la firma de este convenio.'}</p>
            </div>
            <div class="conv-cl">
              <p><strong>Octava. Declaración responsable</strong><br>${fmConvenio ? `El Cedente no suscribirá otros convenios por los ahorros de energía ${previo ? 'previstos o generados por' : 'generados por'} esta actuación y declara que no están comprometidos con ninguna otra entidad o acuerdo previo.${declaracionFm ? ` ${declaracionFm}` : ''}` : clDeclaracion}</p>
            </div>`;
    const clInformadoFg = !informadoFg ? '' : `
            <div class="conv-cl"${tresHojas ? ' style="margin-top:auto"' : ''}>
              <p><strong>${varios ? 'Undécima' : 'Décima'}. Información sobre las prestaciones de la bomba de calor</strong><br>${textoInformadoFg({ zona: informadoFg.zona, varios, codigo: fmConvenio.codigo })}</p>
            </div>`;
    const notaFirmas = `<p class="conv-p" style="margin-top:12px"><em>Las firmas de las partes figuran en la página ${paginaFirmas} de este convenio.</em></p>`;

    const p2 = `
        <div class="conv-page">
          ${hdr}
          <div class="conv-body">
            ${tresHojas ? (terceraEnHoja1 ? '' : clTerceraHtml) + clTerceraSigue + clCuartaHtml + clQuinta : fmEnDos ? clCuartaHtml + clQuinta : ''}
            ${bloqueCoste}
            ${bloqueCuenta}
            ${clSextaHtml}
            ${clSeptimaOctavaHtml}
            ${cuatroHojas ? '' : (varios ? clPluralidad : clNotificaciones('Novena'))}
            ${tresHojas ? '' : clInformadoFg}
            ${cuatroHojas ? '' : tresHojas ? notaFirmas : `<div class="conv-sign">
              <p class="conv-sign-intro">Habiendo leído por sí mismos y hallándose conformes, las partes firman el presente documento por duplicado y a un solo efecto, en el lugar y fecha arriba indicados.</p>
              <div class="conv-sign-grid">
                <div class="conv-sign-col">
                  <div class="conv-sign-lbl">El Cedente</div>
                  <div class="conv-sign-box"></div>
                  <div class="conv-sign-name">Dª/D. ${firmanteCedente}</div>
                  ${(esEmpresa || particularRepresentado) ? `<div class="conv-sign-name" style="margin-top:2px">En representación de <strong>${nombreCedente}</strong></div>` : ''}
                </div>
                <div class="conv-sign-col">
                  <div class="conv-sign-lbl">El Cesionario</div>
                  <div class="conv-sign-box">
                    <img src="${APP_URL}/firma_brokergy.png" class="conv-sign-img" alt="Firma">
                  </div>
                  <div class="conv-sign-name">Dª/D. ${FIRMANTE_CESIONARIO.nombre}</div>
                </div>
              </div>
            </div>`}
          </div>
          ${footer(2)}
        </div>`;

    // Hoja 3 de texto — solo el convenio FM con VARIOS cedentes (`cuatroHojas`):
    // la tabla de las dos fichas no deja sitio en la 2 para la pluralidad de cedentes.
    const p2b = !cuatroHojas ? '' : `
        <div class="conv-page">
          ${hdr}
          <div class="conv-body">
            ${clPluralidad}
            ${clNotificaciones('Décima')}
            ${notaFirmas}
          </div>
          ${footer(3)}
        </div>`;

    // Hoja de FIRMAS — solo con VARIOS cedentes (la 3; la 4 si `cuatroHojas`, y
    // signBoxes.paginaFirmasConvenio la busca ahí). Las casillas van en posiciones
    // FIJAS (absolutas sobre la hoja): es lo que permite firmar cada una sin medir.
    // (Con UN cedente, también en la vía FM desde la V8, firma al pie de la hoja 2.)
    // En la FM con varios, las Notificaciones cierran la hoja de texto
    // y aquí solo van el título y la fórmula de cierre, PEGADOS encima de las casillas
    // (`margin-top:auto` + el relleno de debajo, que llega desde la casilla hasta el
    // final del cuerpo: 52 px de cabecera + 1039 de cuerpo − 16 de padding = 1075).
    // Con varios cedentes en tres hojas, la 2 no tiene sitio y siguen aquí; en la FM
    // con varios (cuatro hojas) cierran la 3.
    const notifEnTexto = !varios || cuatroHojas;
    const altoBajoFirmas = 1075 - (CONVENIO_FIRMAS.top0 - 18);
    // Punto 13 de la RES060_FM: la última cláusula, justo encima de las firmas (en
    // las hojas de texto no cabe: la 1 queda a 18 px). Es la Décima con un cedente
    // (la Novena son las Notificaciones) y la Undécima con varios (Novena la
    // pluralidad, Décima las Notificaciones). Siempre con `notifEnTexto`: arriba
    // queda sitio (175 px) y el bloque baja pegado a las casillas.
    const p3 = !tresHojas ? '' : `
        <div class="conv-page conv-page-firmas">
          ${hdr}
          <div class="conv-body">
            ${clInformadoFg}
            <div class="conv-subtitle"${notifEnTexto && !clInformadoFg ? ' style="margin-top:auto"' : ''}>FIRMAS</div>
            ${notifEnTexto ? '' : clNotificaciones('Décima')}
            <p class="conv-sign-intro" style="margin-top:14px">Habiendo leído por sí mismos y hallándose conformes, las partes firman el presente Convenio de Cesión de Ahorros Energéticos del expediente ${numexpte} en el lugar y fecha indicados en su encabezamiento. ${varios ? 'Firman todos los Cedentes y el Cesionario.' : 'Firman el Cedente y el Cesionario.'}</p>
            ${notifEnTexto ? `<div class="conv-firmas-pie" style="height:${altoBajoFirmas}px;flex:none"></div>` : ''}
          </div>
          ${casilla(0, 'El Cesionario', `<img src="${APP_URL}/firma_brokergy.png" class="conv-sign-img" alt="Firma">`, `Dª/D. ${FIRMANTE_CESIONARIO.nombre}`, ` · ${FIRMANTE_CESIONARIO.empresa}`)}
          ${!varios ? casilla(
              1,
              'El Cedente',
              '',
              `Dª/D. ${firmanteCedente}`,
              (esEmpresa || particularRepresentado) ? ` · en representación de ${nombreCedente}` : '',
          ) : cedentes.map((x, i) => casilla(
              i + 1,
              `Cedente ${i + 1} de ${cedentes.length} · ${cuotaTxt(x.cuota_pct)} %`,
              '',
              `Dª/D. ${representacionDe(x).hay ? ([x.representante_nombre, x.representante_apellidos].filter(Boolean).join(' ') || '___________') : (x.nombre || '___________')} · ${representacionDe(x).hay ? x.representante_dni || '' : x.dni || ''}`,
              representacionDe(x).hay ? ` · en representación de ${x.nombre}` : '',
          )).join('')}
          ${footer(paginaFirmas)}
        </div>`;

    return `<!DOCTYPE html><html lang="es"><head><meta charset="UTF-8"><style>${ANEXO_CESION_CSS}@page { size: A4; margin: 0; }</style></head><body><div class="conv-wrap">${p1}${p2}${p2b}${p3}</div></body></html>`;
};

// Saludo NEUTRO a propósito: "Buenas tardes" salía mal en cuanto el envío se hacía
// por la mañana, y estos mensajes se mandan a cualquier hora (y se leen más tarde).
export const getDualMessage = (nombre, importeCAE, numexpte) => {
    return `Hola ${nombre}:

Ya he realizado todos los cálculos para obtener el máximo beneficio posible y te traigo buenas noticias: finalmente vamos a solicitar una ayuda por un importe de unos *${importeCAE} €* para tu expediente como puedes ver en el anexo de cesión de ahorros.

Ahora toca avanzar con la parte administrativa. Para finalizar el trámite de justificación, te adjunto los anexos solicitados por el Ministerio, necesarios para gestionar tu expediente y obtener la ayuda:

• *Anexo Cesión de Ahorros*: Autoriza la gestión y agrupación de tu expediente con otros, siendo imprescindible para tramitar la ayuda.
• *Anexo A*: Declara si se han solicitado otras ayudas para la misma actuación.

*Firma de los documentos:*
Ambos anexos pueden firmarse de las siguientes maneras:
1. *Firma electrónica* (recomendado si dispones de certificado digital).
2. *Firma manuscrita*, acompañada obligatoriamente del nombre completo, apellidos y DNI escritos a mano.

*Importante:*
En caso de firma manuscrita, necesitaremos fotografías del DNI por ambas caras y los documentos escaneados o, en su defecto, fotografías de buena calidad donde se vea claramente la firma y todo el contenido de las páginas o bien, firmarlo digitalmente.

La firma a mano alzada debe coincidir la imagen con la que aparece en el DNI. 

Quedamos a la espera de recibir los documentos firmados para comenzar la justificación cuanto antes.

Un saludo,
*Brokergy · Ingeniería energética.*`;
};
