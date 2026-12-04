// ============================================================================
// viaFm.js (frontend) — ESPEJO MÍNIMO de backend/utils/viaFm.js para lo que
// imprimen los documentos del LOTE (listado de actuaciones y solicitud de
// verificación): si el número es de la vía del FACTOR MULTIPLICADOR y qué ficha
// oficial le toca. Todo lo demás de la vía (qué documentos pide, la vivienda
// habitual…) lo resuelve el backend y llega por `GET /api/expedientes/:id/via-fm`.
//
// `test_via_fm.mjs` compara las dos copias: si divergen, falla.
// Detalle: docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md
// ============================================================================

/** 26RES060FM_12 / 26RES093FM_3: «FM» pegado a la ficha; mismo contador que la vigente (Fran, 09/11/2026). */
export const esNumeroFm = (numero) => /^\d{2}(RES060|RES080|RES093)FM_\d+$/i.test(String(numero || '').trim());

const FICHA_HIBRIDACION_FM = {
    A: { ficha: 'RES090_FM', zonas: 'A3 o A4' },
    B: { ficha: 'RES091_FM', zonas: 'B3 o B4' },
    C: { ficha: 'RES092_FM', zonas: 'C1, C2, C3 o C4' },
    D: { ficha: 'RES093_FM', zonas: 'D1, D2 o D3' },
    E: { ficha: 'RES094_FM', zonas: 'E1' },
};

const letraZona = (zona) => {
    const l = String(zona || '').trim().toUpperCase().charAt(0);
    return 'ABCDE'.includes(l) && l ? l : null;
};

/** Mismo contrato que el backend: { codigo, titulo, sinZona, version }. */
export function fichaOficialFm({ hibridacion = false, zona = null, vulnerable = false } = {}) {
    let codigo;
    let titulo;
    let sinZona = false;
    if (hibridacion) {
        const z = letraZona(zona);
        sinZona = !z;
        const t = FICHA_HIBRIDACION_FM[z || 'D'];
        codigo = t.ficha;
        titulo = `Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios residenciales ubicados en la zona climática ${t.zonas} con coeficiente corrector con factor de multiplicador aplicable`;
        if (vulnerable) titulo += ', en vivienda habitada por un consumidor vulnerable';
    } else {
        codigo = 'RES060_FM';
        titulo = vulnerable
            ? 'Sustitución de caldera por bomba de calor de accionamiento eléctrico con coeficiente corrector con factor multiplicador cuando habiten consumidores vulnerables'
            : 'Sustitución de caldera por bomba de calor de accionamiento eléctrico con coeficiente corrector con factor multiplicador aplicable';
    }
    if (vulnerable) codigo += '-S';
    return { codigo, titulo, sinZona, version: 'V1.0' };
}

// ── El CONSENTIMIENTO INFORMADO del punto 12 de las fichas FM ───────────────
// La ficha pide que el beneficiario declare, por escrito, que ha sido informado
// de dos cosas: que el incentivo es un aumento patrimonial que tributa en el IRPF
// y que el ahorro depende de cómo funcione la bomba de calor. Fran (07/11/2026):
// «eso puede ser una cláusula del Convenio CAE y también aparecer en la propuesta
// que se le envía» — SOLO en los FM. Los tres textos salen de aquí:
//   · el Convenio de Cesión (docGenerators.buildAnexoCesionHtml), que es lo que FIRMA;
//   · la nota de la portada de la propuesta (ProposalModal), si va por la vía FM;
//   · la línea del mensaje de envío, junto al aviso del factor multiplicador.

/** Lo que se acepta, en dos letras. `esEmpresa`: sociedades, «impuesto que le corresponda». */
const puntosFm = ({ esEmpresa = false } = {}) =>
    `a) el incentivo producirá un aumento patrimonial que supondrá un incremento en el IRPF${esEmpresa ? ' (o en el impuesto sobre la renta que le corresponda)' : ''}; y b) el ahorro dependerá de las condiciones de funcionamiento de la bomba de calor`;

/** La cláusula del Convenio, con un cedente («El Cedente ha sido informado…»). */
export function textoConsentimientoFm({ codigo = 'RES060_FM', esEmpresa = false } = {}) {
    return `El Cedente ha sido informado del ahorro energético y económico derivado del cambio de su caldera por una bomba de calor (ficha ${codigo}, con factor multiplicador) y acepta que: ${puntosFm({ esEmpresa })}.`;
}

/** Con VARIOS cedentes: el «Cuarto» del EXPONEN, en plural. */
export function textoConsentimientoFmVarios({ codigo = 'RES060_FM', esEmpresa = false } = {}) {
    return `los Cedentes han sido informados del ahorro energético y económico derivado del cambio de la caldera por una bomba de calor (ficha ${codigo}, con factor multiplicador) y aceptan que: ${puntosFm({ esEmpresa })}.`;
}

// ── El documento INFORMADO del punto 13 de la RES060_FM, dentro del Convenio ──
// La ficha pide, en las zonas D y E con un CEE de calificación F o G, «un documento
// firmado por el propietario en el que conste que ha sido informado de que, debido
// al deficiente aislamiento térmico de la vivienda, la bomba de calor podría no
// alcanzar las prestaciones energéticas, económicas y de confort esperables y
// previstas». No dice qué CEE (el de antes o el de después) ni qué calificación
// (la global o la de la demanda), ni que tenga que ir aparte. Fran (30/11/2026):
// va como cláusula del Convenio, como el consentimiento del punto 12, en TODOS los
// RES060_FM de las zonas D y E y en condicional («si…F o G»): así vale se lea como
// se lea, sin otra firma y sin esperar a la letra. Medido ese día: de 93 CEE
// finales en D/E solo 1 sale F o G, pero de los iniciales, 135 de 253.

/** La zona climática del expediente: la de la simulación y, si no, la del CEE inicial. */
export function zonaDeExpediente(e = {}) {
    const dcs = [e.oportunidades?.datos_calculo, e.oportunidad?.datos_calculo, e.datos_calculo];
    return dcs.map((dc) => dc?.zona).find(Boolean) || dcs.map((dc) => dc?.inputs?.zona).find(Boolean)
        || e.cee?.cee_inicial?.zonaClimatica || null;
}

/**
 * ¿Lleva el Convenio la cláusula del punto 13? Solo la RES060_FM (las hibridaciones
 * y la RES080_FM no lo piden) en zona D o E. Sin zona conocida, también, con el
 * texto que lo dice en condicional. Devuelve `{ zona }` (null si no se conoce) o null.
 */
export function informadoFgEnConvenio(e = {}) {
    if (!/^\d{2}RES060FM_\d+$/i.test(String(e.numero_expediente || '').trim())) return null;
    const zona = zonaDeExpediente(e);
    const l = letraZona(zona);
    if (l && l !== 'D' && l !== 'E') return null;
    return { zona: l ? String(zona).trim().toUpperCase() : null };
}

/** El texto de la cláusula: con la zona si se conoce; `varios`, en plural. */
export function textoInformadoFg({ zona = null, varios = false, codigo = 'RES060_FM' } = {}) {
    const quien = varios ? 'los Cedentes declaran que han sido informados' : 'el Cedente declara que ha sido informado';
    const situacion = zona
        ? `A los efectos del punto 13 del apartado 3 de la ficha ${codigo}, ${quien} de que, estando la vivienda en la zona climática <strong>${zona}</strong>, si dispone de un certificado de eficiencia energética con calificación F o G`
        : `A los efectos del punto 13 del apartado 3 de la ficha ${codigo}, ${quien} de que, si la vivienda se encuentra en las zonas climáticas D o E y dispone de un certificado de eficiencia energética con calificación F o G`;
    return `${situacion}, debido al deficiente aislamiento térmico de la vivienda, la bomba de calor podría no alcanzar las prestaciones energéticas, económicas y de confort esperables y previstas.`;
}

/**
 * Lo que el Cedente DECLARA en el Convenio de un `26RES060FM_N` para que el
 * convenio recoja la ficha entera (Fran, 03/12/2026: «lo ideal es que ya el anexo
 * de cesión de ahorros refleje todo»): el ámbito (la bomba cubre todo el servicio
 * y la caldera se retira o queda en preinstalación sin hibridar), el punto 4
 * (residencia habitual) y el 8 (oferta de mantenimiento de 2 años). No sustituye
 * a sus documentos: las facturas del punto 4 y la oferta firmada se siguen pidiendo.
 * Va al final de la Octava. null si el expediente no es RES060_FM.
 * Desde el 04/12/2026 declara también el ap. 1 de la ficha: la bomba da calefacción
 * Y agua caliente sanitaria con acumulación (Fran: «tienen que llevar, por supuesto,
 * depósito de agua caliente sanitaria»).
 */
export function textoDeclaracionFmRes060({ numero = '', via = {}, previo = false } = {}) {
    if (!/^\d{2}RES060FM_\d+$/i.test(String(numero || '').trim())) return null;
    const v = via || {};
    const caldera = v.caldera_retirada === true
        ? (previo ? 'que se retirará' : 'que se ha retirado')
        : v.caldera_retirada === false
            ? 'que queda en preinstalación, sin hibridar y solo para emergencias'
            : 'que se retira o queda en preinstalación, sin hibridar y solo para emergencias';
    const vivienda = v.inquilino === true ? 'residencia habitual de su arrendatario' : 'su residencia habitual';
    return `Declara además que la vivienda es ${vivienda}, que la bomba ${previo ? 'dará' : 'da'} calefacción y ACS con acumulación y ${previo ? 'cubrirá' : 'cubre'} todo el servicio de la caldera sustituida, ${caldera}, y que ${previo ? 'recibirá' : 'ha recibido'} de la instaladora la oferta de mantenimiento de al menos 2 años, que puede aceptar o rehusar.`;
}

/** Nota al pie de la portada de la propuesta (vía FM elegida). */
export const NOTA_FM_PROPUESTA = 'Si el bono se tramita por la vía del factor multiplicador, la ficha exige que el titular acepte por escrito, en el Convenio de Cesión, que el incentivo es un aumento patrimonial que tributa en su IRPF y que el ahorro dependerá de las condiciones de funcionamiento de la bomba de calor.';

/**
 * La línea del mensaje de envío. `trasAviso`: va justo después del párrafo del
 * factor multiplicador (`avisoFc.lineaFactorCorreccion`) y se apoya en él («esa
 * vía»); sin él, la propuesta ya va por la vía FM y se dice entera.
 */
export function lineaConsentimientoFm({ tuteo = true, trasAviso = true } = {}) {
    const quien = tuteo ? 'que firmes que te hemos informado' : 'que el cliente firme que ha sido informado';
    const su = tuteo ? 'tu' : 'su';
    const arranque = trasAviso
        ? 'Si se tramita por esa vía, la ficha pide además'
        : `ℹ️ *Vía del factor multiplicador.* ${tuteo ? 'Tu bono' : 'El bono del cliente'} se tramitará por esa vía, y la ficha pide`;
    return `${arranque} ${quien} de dos cosas: que el bono es un aumento patrimonial que tributa en ${su} IRPF, y que el ahorro dependerá de las condiciones de funcionamiento de la bomba de calor. Va como cláusula en el Convenio de Cesión.`;
}

/**
 * La ficha oficial de un expediente del lote, o null si no va por la vía FM.
 * `e`: el expediente con `documentacion.via_fm` y, si los hay, `cee`/oportunidad
 * para la zona (solo cuenta en la hibridación).
 */
export function fichaOficialDeExpediente(e = {}) {
    if (!esNumeroFm(e.numero_expediente)) return null;
    const via = e.documentacion?.via_fm || {};
    const zona = zonaDeExpediente(e);
    return fichaOficialFm({ hibridacion: /RES093FM_/i.test(e.numero_expediente), zona, vulnerable: via.vulnerable === true });
}
