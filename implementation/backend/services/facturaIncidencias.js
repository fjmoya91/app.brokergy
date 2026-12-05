/**
 * facturaIncidencias — FILTRO PREVIO de una factura de obra.
 *
 * Recibe el JSON que ha leído el OCR (`facturaOcrService`) y el expediente real, y
 * devuelve la lista de incidencias que un humano debería mirar ANTES de dar la
 * factura por buena. NO escribe nada: quien decide qué se registra es la persona
 * que confirma en el modal.
 *
 * Criterio: es el mismo cruce que hace la skill `auditar-expediente` en su apartado
 * 4B ("el alcance facturado manda": FACTURA ↔ CIFO ↔ FOTOS deben describir el MISMO
 * alcance), adelantado al momento de la subida para no descubrirlo con el expediente
 * ya montado. Este filtro NO sustituye a la auditoría: es la primera criba.
 *
 * REGLA DE ORO — todo lo que se afirme aquí tiene que ser DETERMINISTA y citar su
 * evidencia. La IA solo lee la factura; el juicio es de estas reglas, para que
 * cualquiera pueda reproducir por qué saltó una incidencia.
 *
 * Severidades (las mismas del módulo de incidencias): GRAVE | LEVE.
 */

const { detectPrograma, esSustitucionCaldera, esNumeroFm } = require('../utils/fichas');
const { fechaFirmaCee, fechaRegistroCee } = require('../utils/ceeFechas');
const { importeCae, inversionCae } = require('../utils/facturasCae');

// ─── Normalizadores de comparación ───────────────────────────────────────────
const clean = (v) => (v === null || v === undefined ? '' : String(v).trim());

const sinTildes = (s) => clean(s).toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

// Línea de la factura que es SOLO el depósito de inercia de la calefacción («DEPÓSITO DE
// INERCIA 50 L», «INCREMENTO DEPÓSITO DE INERCIA 150 LITROS», «… PARA AEROTERMIA»). No
// es equipo principal (Fran, 04/12/2026): ni identifica la bomba ni el ACS. Si la línea
// nombra además la bomba, una unidad o el ACS, es la del equipo y sí cuenta.
const esLineaInercia = (l) => {
    const d = sinTildes(l?.descripcion);
    if (!/INERCIA/.test(d)) return false;
    return !/BOMBA DE CALOR|MONOBLOC|BIBLOC|SPLIT|UNIDAD (EXTERIOR|INTERIOR)|INTERACUMULADOR|SANITARIA|\bACS\b|AEROTERMO\b/.test(d);
};

/**
 * NIF/CIF comparable: solo alfanuméricos en mayúscula ("B-13.456.789" → "B13456789")
 * y, si es un DNI, RELLENO A 8 CIFRAS.
 *
 * El DNI español tiene ocho dígitos y letra, pero se imprime a menudo sin el cero de
 * la izquierda: la factura pone "N.I.F. 6.227.374-D" y la base guarda "06227374D".
 * Comparando en crudo eran NIF distintos y saltaba un GRAVE contra un instalador que
 * estaba bien (caso real: ANTONIO VILLA RODRIGO en 26RES080_69). El cero delante no
 * cambia el documento, así que tampoco puede cambiar la comparación.
 *
 * Los CIF (letra delante: B13456789) y los NIE (X/Y/Z) no entran en la regla.
 */
const normNif = (s) => {
    const v = sinTildes(s).replace(/[^A-Z0-9]/g, '');
    const dni = /^(\d{1,8})([A-Z])$/.exec(v);
    return dni ? `${dni[1].padStart(8, '0')}${dni[2]}` : v;
};

/** Nº de factura comparable: solo alfanuméricos ("74 - 26" → "7426"). */
const normNumFactura = (s) => sinTildes(s).replace(/[^A-Z0-9]/g, '');

/** Nº de serie comparable (los fabricantes intercalan guiones y espacios a capricho). */
const normSerie = (s) => sinTildes(s).replace(/[^A-Z0-9]/g, '');

// Formas jurídicas y ruido que no deben decidir si dos nombres son el mismo.
const RUIDO_NOMBRE = new Set([
    'SL', 'SLU', 'SA', 'SAU', 'SLL', 'SCP', 'SC', 'CB', 'SOCIEDAD', 'LIMITADA', 'ANONIMA',
    'UNIPERSONAL', 'DON', 'DONA', 'SR', 'SRA', 'Y', 'DE', 'DEL', 'LA', 'EL', 'LOS', 'LAS',
]);

/** Tokens significativos de un nombre, para comparar sin depender del orden ni de la forma jurídica. */
function tokensNombre(s) {
    return sinTildes(s)
        .replace(/[^A-Z0-9 ]/g, ' ')
        .split(/\s+/)
        .filter(t => t.length >= 3 && !RUIDO_NOMBRE.has(t));
}

/** ¿Dos nombres se refieren razonablemente al mismo sujeto? (comparte ≥1 token significativo) */
function mismoNombre(a, b) {
    const ta = tokensNombre(a);
    const tb = tokensNombre(b);
    if (!ta.length || !tb.length) return true;      // sin datos no se acusa a nadie
    return ta.some(t => tb.includes(t));
}

/** Clave de dirección: solo letras y números (la puntuación no puede decidir). */
const addrKey = (s) => sinTildes(s).replace(/[^A-Z0-9]/g, '');

/** ¿Dos direcciones apuntan al mismo sitio? (comparten calle o número + municipio) */
function mismaDireccion(a, b) {
    const ka = addrKey(a);
    const kb = addrKey(b);
    if (!ka || !kb) return true;
    if (ka.includes(kb) || kb.includes(ka)) return true;
    const ta = tokensNombre(a);
    const tb = tokensNombre(b);
    if (!ta.length || !tb.length) return true;
    const comunes = ta.filter(t => tb.includes(t));
    return comunes.length >= 2;
}

const numOrNull = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
};

const fmtEur = (n) => `${(Number(n) || 0).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;

const fmtM2 = (n) => `${(Number(n) || 0).toLocaleString('es-ES', { maximumFractionDigits: 2 })} m²`;

/** Fecha ISO (YYYY-MM-DD) → Date, o null. Tolera dd/mm/yyyy por si el OCR se despista. */
function parseFecha(s) {
    const v = clean(s);
    if (!v) return null;
    let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
    if (m) return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    m = /^(\d{2})[/-](\d{2})[/-](\d{4})/.exec(v);
    if (m) return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1]));
    return null;
}

const fmtFecha = (s) => {
    const d = parseFecha(s);
    if (!d) return clean(s) || '—';
    return `${String(d.getUTCDate()).padStart(2, '0')}/${String(d.getUTCMonth() + 1).padStart(2, '0')}/${d.getUTCFullYear()}`;
};

// ─── Alcance por ficha ───────────────────────────────────────────────────────
// Partidas que NUNCA se cuestionan: acompañan a cualquier actuación.
const PARTIDAS_NEUTRAS = new Set(['OBRA_CIVIL', 'MANO_OBRA', 'OTROS']);

const ETIQUETA_PARTIDA = {
    AEROTERMIA: 'aerotermia', ACS: 'ACS', EMISORES: 'unidades terminales',
    VENTANAS: 'ventanas', CUBIERTA: 'cubierta', FACHADA: 'fachada', SUELO: 'suelo',
    FOTOVOLTAICA: 'fotovoltaica', OBRA_CIVIL: 'obra civil', MANO_OBRA: 'mano de obra', OTROS: 'otros',
};

/**
 * Partidas que el expediente SÍ puede llevar facturadas, según su ficha y lo que
 * declara la instalación. Fuera de esto, lo facturado no encaja con la actuación.
 */
function alcanceEsperado(ficha, exp, op) {
    const inst = exp?.instalacion || {};
    const inputs = op?.datos_calculo?.inputs || {};
    const set = new Set();

    if (esSustitucionCaldera(ficha)) {
        // RES060 / RES093 / TER100 / TER173: se actúa sobre el generador. Nada de envolvente.
        set.add('AEROTERMIA');
        if (inst.cambio_acs !== false) set.add('ACS');
        return set;
    }

    // RES080 (reforma/envolvente): el alcance lo declaran la pestaña Envolvente del
    // expediente (lo confirmado) y, si aún está vacía, los inputs de la calculadora.
    //
    // ⚠️ Las claves son las que escribe de verdad la calculadora (`reformaVentanas`,
    // `reformaCubierta`, `reformaParedes`, `reformaSuelo`), no un objeto `reforma`
    // anidado: buscando ese objeto inexistente el alcance salía siempre vacío y la
    // regla no llegaba a mirar nada en ningún RES080.
    const env = exp?.documentacion?.envolvente || {};
    const landing = inputs.landing_funnel?.reforma_elementos || {};
    const declara = {
        VENTANAS: env.sustituye_ventanas === true || inputs.reformaVentanas === true || landing.ventanas === true,
        CUBIERTA: env.aislamiento_cubierta === true || inputs.reformaCubierta === true || landing.cubierta === true,
        FACHADA: env.aislamiento_muros === true || inputs.reformaParedes === true || landing.paredes === true,
        SUELO: env.aislamiento_suelo === true || inputs.reformaSuelo === true || landing.suelo === true,
        FOTOVOLTAICA: inputs.reformaPlacas === true || landing.placas === true || (numOrNull(inputs.presupuestoFotovoltaica) || 0) > 0,
    };
    Object.entries(declara).forEach(([partida, si]) => { if (si) set.add(partida); });

    // En una reforma sí puede haber generador y emisores nuevos.
    set.add('AEROTERMIA');
    set.add('ACS');
    set.add('EMISORES');

    // Si el expediente no declara NINGÚN elemento de envolvente, los datos están sin
    // rellenar: no se acusa de alcance a partir de un hueco.
    if (!Object.values(declara).some(Boolean)) {
        ['VENTANAS', 'CUBIERTA', 'FACHADA', 'SUELO', 'FOTOVOLTAICA'].forEach(p => set.add(p));
    }
    return set;
}

// ─── Desglose: qué parte de la factura computa para el CAE ──────────────────
/** Partidas leídas que la ficha no contempla (las neutras y los emisores, nunca). */
function partidasFueraDeAlcance(lineas, esperado) {
    return [...new Set(
        (lineas || [])
            .map(l => l?.partida)
            .filter(p => p && !PARTIDAS_NEUTRAS.has(p) && !esperado.has(p) && p !== 'EMISORES')
    )];
}

/**
 * La factura AGRUPADA POR PARTIDA, con lo que computa para el CAE marcado
 * (`frontend/.../logic/facturasCae.js` explica la regla). Lo que la ficha no
 * contempla —la fotovoltaica de un RES060— nace `computa: false`: se registra, pero
 * sale de la inversión. Los emisores de una sustitución NO salen solos: eso es la
 * incidencia UNIDADES_TERMINALES, y quitarlos de la cifra la escondería.
 *
 * Una fila por partida, no el desglose entero: viaja dentro de
 * `documentacion.facturas[]` (regla 21: nada pesado en el JSONB). `kwp` solo en la
 * fotovoltaica, para poder estudiar el €/kWp que se cobra.
 */
function desgloseFactura({ ocr, exp, op }) {
    const lineas = Array.isArray(ocr?.lineas) ? ocr.lineas : [];
    if (!lineas.length) return [];
    const fuera = new Set(partidasFueraDeAlcance(lineas, alcanceEsperado(detectPrograma(exp || {}, op || {}), exp, op)));
    const grupos = new Map();
    for (const l of lineas) {
        const p = l?.partida || 'OTROS';
        if (!grupos.has(p)) grupos.set(p, []);
        grupos.get(p).push(l);
    }
    return [...grupos.entries()].map(([partida, ls]) => {
        const importe = Math.round(ls.reduce((s, l) => s + (numOrNull(l.importe_total) || 0), 0) * 100) / 100;
        const conceptos = [...new Set(ls.map(l => clean(l.descripcion)).filter(Boolean))].join(' · ');
        const kwp = ls.reduce((s, l) => s + (numOrNull(l.potencia_kwp) || 0), 0);
        return {
            partida,
            importe,
            computa: !fuera.has(partida),
            ...(conceptos ? { conceptos: conceptos.length > 240 ? conceptos.slice(0, 239) + '…' : conceptos } : {}),
            ...(partida === 'FOTOVOLTAICA' && kwp > 0 ? { kwp: Math.round(kwp * 100) / 100 } : {}),
        };
    });
}

// ─── Superficies ─────────────────────────────────────────────────────────────

/**
 * Superficie (m²) que el expediente JUSTIFICA: la que entra en el cálculo del
 * ahorro y la que va al CIFO. Manda el CEE; los inputs de la calculadora son el
 * respaldo cuando el CEE aún no trae superficie.
 */
function superficieJustificada(exp, op) {
    const cee = exp?.cee || {};
    const inputs = op?.datos_calculo?.inputs || {};
    const candidatos = [
        cee.cee_inicial?.superficieHabitable,
        cee.cee_final?.superficieHabitable,
        cee.superficie_manual_inicial,
        cee.superficie_manual,
        op?.datos_calculo?.surface,
        inputs.superficieCalefactable,
        inputs.superficie,
    ];
    for (const c of candidatos) {
        const n = numOrNull(c);
        if (n && n > 0) return n;
    }
    return null;
}

// "para vivienda de 119 m2 para frio y calor" → 119. Respaldo por si el OCR no ha
// rellenado `superficie_m2` pero la superficie sí está escrita en la descripción.
const RE_M2 = /(\d{1,4}(?:[.,]\d{1,2})?)\s*(?:m2|m²|metros\s+cuadrados)/i;

/** m² que declara una línea de factura (campo propio o, si no, su descripción). */
function superficieLinea(l) {
    const directa = numOrNull(l?.superficie_m2);
    if (directa && directa > 0) return directa;
    const m = RE_M2.exec(clean(l?.descripcion));
    if (!m) return null;
    const n = numOrNull(m[1].replace(',', '.'));
    return n && n > 0 ? n : null;
}

/**
 * Otra ayuda pública declarada sobre la actuación (€). Espejo de
 * `importeAyudaDeclarada` de frontend/.../logic/subvenciones.js: una DENEGADA no
 * suma, y los enums pueden venir en MAYÚSCULAS (ver `leerSubvenciones`).
 */
function importeAyudaDeclarada(doc) {
    const raw = doc?.subvenciones;
    if (!raw || typeof raw !== 'object' || !raw.solicitada) return 0;
    const ayuda = raw.ayuda || {};
    if (String(ayuda.estado || '').trim().toUpperCase() === 'DENEGADA') return 0;
    const n = Number(String(ayuda.cuantia_eur ?? '').replace(/\./g, '').replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : 0;
}

// ─── Reglas ──────────────────────────────────────────────────────────────────

/**
 * @param {object}   args
 * @param {object}   args.ocr    JSON saneado de facturaOcrService
 * @param {object}   args.exp    expediente (numero_expediente, instalacion, documentacion, cee)
 * @param {object}   args.op     oportunidad (datos_calculo, ficha)
 * @param {object?}  args.cliente     fila de `clientes`
 * @param {object?}  args.instalador  fila de `prescriptores` (el instalador asociado)
 * @param {object[]} args.facturasExistentes  documentacion.facturas[] YA registradas (sin la nueva)
 * @param {number?}  args.caeEstimado  bono CAE del cliente (€), para la sobrefinanciación
 * @returns {Array<{codigo,severidad,titulo,texto,evidencia}>} GRAVES primero
 */
function detectarIncidenciasFactura({ ocr, exp, op, cliente, instalador, facturasExistentes = [], caeEstimado = null }) {
    const out = [];
    const add = (codigo, severidad, titulo, texto, evidencia = null) =>
        out.push({ codigo, severidad, titulo, texto, evidencia });

    if (!ocr) return out;

    const ficha = detectPrograma(exp || {}, op || {});
    const inst = exp?.instalacion || {};
    const doc = exp?.documentacion || {};
    const lineas = Array.isArray(ocr.lineas) ? ocr.lineas : [];
    const numExp = clean(exp?.numero_expediente) || 'el expediente';

    // ── UNIDADES TERMINALES ──────────────────────────────────────────────────
    // Desde el 11/11/2026 (Resolución DGPLACE de 4/11/2026, BOE-A-2026-23657) la
    // RES060, las RES090–099, la TER040, la TER100 y las TER170–179 YA NO exigen que
    // «la actuación no afecte a los elementos terminales»: cambiar radiadores por
    // suelo radiante o fancoils, o añadir unidades, cabe en la sustitución y computa
    // en la inversión (Fran, 20/11/2026). Hasta entonces era la GRAVE
    // `UNIDADES_TERMINALES`, que ya no salta; las antiguas siguen en la BD y se leen
    // (incidenciaSlots, consejoFactura). En un RES080 lo que se mira de los emisores
    // es la SUPERFICIE (regla siguiente).
    const lineasEmisores = lineas.filter(l => l.partida === 'EMISORES');

    // ── RES080 · SUPERFICIE_EMISORES ─────────────────────────────────────────
    // En una reforma la unidad terminal sí se factura, y entonces sus m² tienen que
    // cubrir la superficie sobre la que se calcula el ahorro. Si el suelo radiante
    // instalado cubre menos metros de los que el expediente justifica, se está
    // declarando un ahorro sobre una superficie que no se ha climatizado entera:
    // es lo primero que cuadra el verificador contra el CEE y el CIFO.
    // Tolerancia de 1 m² (redondeos de medición). Por debajo del 80% de lo
    // justificado el desfase deja de ser un redondeo y pasa a GRAVE.
    if (!esSustitucionCaldera(ficha) && lineasEmisores.length) {
        const supJustificada = superficieJustificada(exp, op);
        const conM2 = lineasEmisores
            .map(l => ({ desc: clean(l.descripcion), m2: superficieLinea(l) }))
            .filter(l => l.m2);
        const supFacturada = conM2.reduce((t, l) => t + l.m2, 0);

        if (supJustificada && supFacturada && supFacturada < supJustificada - 1) {
            const pct = supFacturada / supJustificada;
            add(
                'SUPERFICIE_EMISORES', pct < 0.8 ? 'GRAVE' : 'LEVE',
                'La unidad terminal cubre menos superficie de la que se justifica',
                `La factura instala ${fmtM2(supFacturada)} de unidad terminal y ${numExp} justifica el ahorro sobre ${fmtM2(supJustificada)} (la superficie del CEE, la que va al CIFO). Faltan ${fmtM2(supJustificada - supFacturada)}: o la obra no climatiza toda la vivienda —y entonces la superficie del cálculo tiene que bajar a la realmente climatizada—, o la factura no recoge todos los metros ejecutados y hay que pedir que los detalle.`,
                `Factura ${fmtM2(supFacturada)} < expediente ${fmtM2(supJustificada)}${conM2.length ? ' · ' + conM2.map(l => l.desc).join(' · ') : ''}`
            );
        } else if (supJustificada && !supFacturada) {
            add(
                'SUPERFICIE_EMISORES', 'LEVE',
                'La factura no dice cuántos m² de unidad terminal se instalan',
                `${numExp} justifica el ahorro sobre ${fmtM2(supJustificada)} y la factura incluye unidades terminales sin decir la superficie que cubren. Sin ese dato no se puede cuadrar lo instalado con la superficie del CEE: pide que la factura detalle los m².`,
                lineasEmisores.map(l => clean(l.descripcion)).filter(Boolean).join(' · ')
            );
        }
    }

    // ── GRAVE · TITULAR ──────────────────────────────────────────────────────
    // El titular de la factura tiene que ser UNO DE LOS CEDENTES del ahorro: el
    // titular de la ficha o un copropietario marcado como que paga la obra
    // (logic/cedentes.js — la factura va a quien paga). Manda el NIF.
    const cliNombreExp = [clean(cliente?.nombre_razon_social), clean(cliente?.apellidos)].filter(Boolean).join(' ');
    const cliNifExp = normNif(cliente?.dni);
    const cliNifFac = normNif(ocr.cliente?.nif);
    const cliNombreFac = clean(ocr.cliente?.nombre);
    const cops = Array.isArray(cliente?.copropietarios) ? cliente.copropietarios : [];
    const nombreCop = (c) => [clean(c?.nombre), clean(c?.apellidos)].filter(Boolean).join(' ');
    const otrosCedentes = cops.filter(c => c && c.cedente);
    const otrosNoCedentes = cops.filter(c => c && !c.cedente);
    const casaCon = (lista) => lista.find(c => (cliNifFac && normNif(c.dni) && normNif(c.dni) === cliNifFac)
        || (!cliNifFac && cliNombreFac && nombreCop(c) && mismoNombre(cliNombreFac, nombreCop(c))));
    const esOtroCedente = casaCon(otrosCedentes);
    const esPropietarioQueNoPaga = !esOtroCedente && casaCon(otrosNoCedentes);

    if (esOtroCedente) {
        // A nombre de otro de los que pagan la obra: es correcto.
    } else if (esPropietarioQueNoPaga) {
        add(
            'TITULAR', 'GRAVE',
            'La factura va a un propietario que no figura como que paga la obra',
            `La factura va a nombre de ${nombreCop(esPropietarioQueNoPaga)}, propietario de la vivienda que en la ficha del cliente no está marcado como que paga la obra. Si la paga, márcalo en la ficha ("Paga también la obra"): es cedente del ahorro y tiene que firmar el convenio y su Anexo A.`,
            `Factura: ${cliNombreFac || nombreCop(esPropietarioQueNoPaga)}${cliNifFac ? ` (${clean(ocr.cliente?.nif)})` : ''}`
        );
    } else if (cliNifExp && cliNifFac && cliNifExp !== cliNifFac) {
        add(
            'TITULAR', 'GRAVE',
            'El titular de la factura no es el del expediente',
            `La factura va a nombre de ${cliNombreFac || '(sin nombre)'} con NIF ${clean(ocr.cliente?.nif)}, y el titular de ${numExp} es ${cliNombreExp || '(sin nombre)'} con NIF ${clean(cliente?.dni)}. El que factura la obra debe ser el mismo que cede el ahorro.`,
            `Factura: ${cliNombreFac || '—'} (${clean(ocr.cliente?.nif)})`
        );
    } else if (!cliNifFac && cliNombreFac && cliNombreExp && !mismoNombre(cliNombreFac, cliNombreExp)) {
        add(
            'TITULAR', 'GRAVE',
            'El titular de la factura no es el del expediente',
            `La factura va a nombre de ${cliNombreFac} y el titular de ${numExp} es ${cliNombreExp}. La factura no trae NIF, así que confírmalo antes de darla por buena.`,
            `Factura: ${cliNombreFac}`
        );
    } else if (!cliNifFac && !cliNombreFac) {
        add(
            'SIN_CLIENTE', 'LEVE',
            'La factura no identifica al cliente',
            'No se ha podido leer a nombre de quién va la factura. El verificador exige que el destinatario de la factura sea el titular que cede el ahorro.',
            null
        );
    }

    // ── GRAVE · EMISOR ───────────────────────────────────────────────────────
    // Quien factura la INSTALACIÓN TÉRMICA es quien firma el CIFO y la memoria RITE.
    // Si no coinciden, el certificado de instalación no se sostiene.
    //
    // REGLA — en un RES080 esto solo se mira en la factura de la TÉRMICA. Una
    // rehabilitación la ejecutan VARIOS gremios: la bomba de calor la pone el
    // instalador, las ventanas el carpintero, la cubierta el albañil, la fachada el
    // aplicador del SATE. Que esas facturas las emita otra empresa **es lo normal**,
    // no una incidencia: marcarlas en GRAVE saca un aviso rojo en casi todas las
    // facturas de envolvente de todos los RES080, y un aviso que sale siempre y nunca
    // hay que atender es el que enseña a ignorar la lista entera. En las fichas de
    // sustitución de caldera no hay tal reparto: la actuación ES la bomba de calor,
    // así que ahí cualquier factura del expediente tiene que ser suya.
    const hayTermica = lineas.some(l => l.partida === 'AEROTERMIA' || l.partida === 'ACS');
    const emisorDebeSerInstalador = esSustitucionCaldera(ficha) || hayTermica;
    const insNifExp = normNif(instalador?.cif);
    const insNifFac = normNif(ocr.emisor?.nif);
    if (emisorDebeSerInstalador && insNifExp && insNifFac && insNifExp !== insNifFac) {
        add(
            'EMISOR', 'GRAVE',
            'La factura la emite otra empresa, no el instalador del expediente',
            `Emite ${clean(ocr.emisor?.nombre) || '(sin nombre)'} con NIF ${clean(ocr.emisor?.nif)}, y el instalador asociado a ${numExp} es ${clean(instalador?.razon_social) || '(sin nombre)'} con NIF ${clean(instalador?.cif)}. Esta factura incluye la instalación térmica, y el certificado lo firma quien la ejecuta y la factura: o la factura no es de este expediente, o el instalador asociado está mal.`,
            `Emisor: ${clean(ocr.emisor?.nombre) || '—'} (${clean(ocr.emisor?.nif)})`
        );
    }

    // ── GRAVE · DUPLICADA ────────────────────────────────────────────────────
    // El caso real que venía duplicando el PDF único: la misma factura subida por
    // el instalador desde el enlace y otra vez por el admin desde el modal.
    const numFac = normNumFactura(ocr.numero_factura);
    const baseFac = numOrNull(ocr.totales?.base_imponible);
    const fechaFac = clean(ocr.fecha_factura);
    const dup = (facturasExistentes || []).find((f) => {
        if (!f) return false;
        const mismoNum = numFac && normNumFactura(f.numero_factura) === numFac;
        const mismoImporte = baseFac != null && Math.abs((numOrNull(f.importe_sin_iva) ?? -1) - baseFac) < 0.01;
        const mismaFecha = fechaFac && clean(f.fecha_factura).slice(0, 10) === fechaFac.slice(0, 10);
        return mismoNum || (mismoImporte && mismaFecha);
    });
    if (dup) {
        add(
            'DUPLICADA', 'GRAVE',
            'Esta factura ya está registrada en el expediente',
            `Ya hay una factura registrada con el nº ${clean(dup.numero_factura) || '(sin nº)'} de fecha ${fmtFecha(dup.fecha_factura)} por ${fmtEur(dup.importe_sin_iva)}. Si es la misma, no la añadas: duplicaría la inversión que se declara al verificador y saldría dos veces en el PDF único.`,
            `Registrada: ${clean(dup.numero_factura) || '—'} · ${fmtFecha(dup.fecha_factura)} · ${fmtEur(dup.importe_sin_iva)}`
        );
    }

    // ── ALCANCE ──────────────────────────────────────────────────────────────
    // REGLA — lo que la ficha no contempla se SEPARA, no se denuncia (03/11/2026).
    // Una factura de aerotermia + placas en un RES060 es normal: la fotovoltaica se
    // registra y sale de la inversión CAE (`desgloseFactura`, computa: false), que
    // es lo que piden los verificadores. En una SUSTITUCIÓN eso ya está resuelto y
    // no hay nada que mirar. Sigue siendo incidencia cuando:
    //   · esa parte no trae importe y NO se puede separar del total, o
    //   · es un RES080: allí el alcance lo declara la Envolvente, y una partida que
    //     no consta puede ser la Envolvente mal rellena, no algo que sobre.
    const esperado = alcanceEsperado(ficha, exp, op);
    const fueraDeAlcance = partidasFueraDeAlcance(lineas, esperado);
    const importeDe = (p) => lineas.filter(l => l.partida === p).reduce((s, l) => s + (numOrNull(l.importe_total) || 0), 0);
    const sinImporte = fueraDeAlcance.filter(p => !(importeDe(p) > 0));
    if (fueraDeAlcance.length && (sinImporte.length || !esSustitucionCaldera(ficha))) {
        const etiquetas = fueraDeAlcance.map(p => ETIQUETA_PARTIDA[p] || p.toLowerCase()).join(', ');
        const separado = fueraDeAlcance.filter(p => importeDe(p) > 0);
        const texto = sinImporte.length
            ? `La factura incluye ${etiquetas}, y ${numExp} (${ficha}) no contempla esa actuación. La factura no dice cuánto cuesta ${sinImporte.map(p => ETIQUETA_PARTIDA[p] || p.toLowerCase()).join(', ')}, así que no se puede separar de la inversión que computa para el CAE: pide que la desglose, o escribe a mano en la factura el importe que no computa.`
            : `La factura incluye ${etiquetas} (${separado.map(p => fmtEur(importeDe(p))).join(' + ')}), y ${numExp} (${ficha}) no lo tiene declarado en la Envolvente. Se ha dejado FUERA de la inversión que computa para el CAE. Si sí forma parte de la reforma, decláralo en la Envolvente y marca esa partida como que computa; si no, está bien así.`;
        add(
            'ALCANCE', sinImporte.length ? 'GRAVE' : 'LEVE',
            sinImporte.length
                ? 'Se factura algo fuera del alcance y no se puede separar'
                : 'Se factura algo que no está en el alcance declarado',
            texto,
            lineas.filter(l => fueraDeAlcance.includes(l.partida)).map(l => clean(l.descripcion)).filter(Boolean).join(' · ')
        );
    }

    // Falta la partida principal y ES la única factura del expediente. Con otras
    // facturas ya registradas no se acusa: puede ser una factura complementaria.
    if (esSustitucionCaldera(ficha)
        && !(facturasExistentes || []).length
        && !lineas.some(l => l.partida === 'AEROTERMIA')) {
        add(
            'ALCANCE_SIN_EQUIPO', 'GRAVE',
            'La factura no incluye la bomba de calor',
            `${numExp} es una sustitución de caldera por bomba de calor y esta factura —la única del expediente— no tiene ninguna línea de aerotermia. Sin el equipo facturado no hay justificación de la inversión de la actuación.`,
            null
        );
    }

    // ── GRAVE · SERIE_DISTINTA ───────────────────────────────────────────────
    // El nº de serie de la factura tiene que ser el del equipo del expediente
    // (⚠️ la serie de ACS es distinta de la de la unidad exterior de calefacción).
    const chequeaSerie = (partida, equipo, etiqueta) => {
        const serieExp = normSerie(equipo?.numero_serie);
        if (!serieExp) return;
        const seriesFac = lineas
            .filter(l => l.partida === partida && l.numero_serie)
            .map(l => ({ raw: clean(l.numero_serie), norm: normSerie(l.numero_serie) }));
        if (!seriesFac.length) return;
        const coincide = seriesFac.some(s => s.norm === serieExp || s.norm.includes(serieExp) || serieExp.includes(s.norm));
        if (!coincide) {
            add(
                'SERIE_DISTINTA', 'GRAVE',
                `El nº de serie de ${etiqueta} no coincide`,
                `La factura declara ${seriesFac.map(s => s.raw).join(', ')} y en ${numExp} el ${etiqueta} tiene el nº de serie ${clean(equipo.numero_serie)}. El CIFO, la placa de la foto y la factura tienen que dar la misma serie.`,
                `Factura: ${seriesFac.map(s => s.raw).join(', ')} · Expediente: ${clean(equipo.numero_serie)}`
            );
        }
    };
    chequeaSerie('AEROTERMIA', inst.aerotermia_cal, 'equipo de calefacción');
    if (inst.cambio_acs !== false) chequeaSerie('ACS', inst.aerotermia_acs, 'equipo de ACS');

    // ── FECHA ────────────────────────────────────────────────────────────────
    const fFactura = parseFecha(ocr.fecha_factura);
    if (!fFactura) {
        add('SIN_FECHA', 'LEVE', 'La factura no trae fecha legible',
            'No se ha podido leer la fecha de la factura. Es la que fija las fechas de inicio y fin de la actuación en el CIFO: rellénala a mano.');
    } else {
        const hoy = new Date();
        if (fFactura.getTime() > hoy.getTime() + 24 * 3600 * 1000) {
            add('FECHA', 'GRAVE', 'La factura tiene fecha futura',
                `La fecha leída es ${fmtFecha(ocr.fecha_factura)}, posterior a hoy. Revisa si el OCR ha leído mal o si la factura está mal emitida.`,
                fmtFecha(ocr.fecha_factura));
        }
        // ── LEVE · La factura es anterior al CEE de partida ──────────────────
        // REGLA — lo que decide es la FIRMA del CEE inicial, NO su REGISTRO. El
        // certificado de partida existe desde que lo firma el técnico; inscribirlo
        // en el Registro es un trámite posterior, del certificador y de la
        // administración, que se toma sus semanas. Comparando contra el registro se
        // marcaba como GRAVE una factura emitida con el certificado ya en la mano
        // (medido en 26RES080_59: factura del 09/07/2026 contra un registro del
        // 31/07). Es la misma regla que ya aplica `logic/cifoFechas.js`.
        //
        // REGLA — y es LEVE, no GRAVE. La fecha de una factura NO es la fecha en que
        // se ejecutó la obra: se factura un anticipo, o el material por delante, o se
        // emite con el número que toca al cerrar el mes. Lo que el verificador compara
        // es el INICIO DE ACTUACIÓN que declara el CIFO, y esa comprobación sigue
        // siendo dura donde le corresponde (`cifoFechas`). Aquí es un aviso para que
        // alguien lo mire, no un bloqueo.
        const firmaIni = fechaFirmaCee(exp, 'inicial');
        const registroIni = fechaRegistroCee(exp, 'inicial');
        // Sin firma no hay otra referencia que el registro: se avisa igual, pero se
        // dice contra qué se está comparando — el registro es posterior a la firma,
        // así que el desfase puede ser solo eso.
        const refIni = firmaIni || registroIni;
        const fRefIni = parseFecha(refIni);
        if (fRefIni && fFactura.getTime() < fRefIni.getTime()) {
            add('FECHA', 'LEVE', 'La factura es anterior al CEE inicial',
                firmaIni
                    ? `La factura es del ${fmtFecha(ocr.fecha_factura)} y el CEE inicial de ${numExp} está firmado el ${fmtFecha(firmaIni)}. La actuación tiene que ser posterior al certificado de partida: comprueba si la obra se ejecutó de verdad antes de existir la situación de referencia, o si es solo que la factura se emitió antes (un anticipo, el material). Lo que declara la fecha de obra es el CIFO: si es material o un anticipo, márcala así en «Hitos de la actuación» (junto a las fechas del CIFO) y deja de abrir la actuación.`
                    : `La factura es del ${fmtFecha(ocr.fecha_factura)} y el CEE inicial de ${numExp} se registró el ${fmtFecha(registroIni)}. No consta la fecha de FIRMA del certificado, que es la que decide: el registro es un trámite posterior y puede ir semanas por detrás, así que el desfase puede ser solo eso. Rellena la fecha de firma en la rejilla del CEE para poder afirmarlo.`,
                firmaIni
                    ? `Factura ${fmtFecha(ocr.fecha_factura)} < firma CEE inicial ${fmtFecha(firmaIni)}`
                    : `Factura ${fmtFecha(ocr.fecha_factura)} < registro CEE inicial ${fmtFecha(registroIni)} (sin fecha de firma)`);
        }
    }

    // ── SOBREFINANCIACION (GRAVE solo con otra ayuda pública) ────────────────
    // El CAE SOLO puede valer más que la obra (usuario, 19/10/2026): el ahorro se
    // paga por lo que ahorra, no por lo que costó. Lo que no cabe es que CAE +
    // OTRA subvención pública (pestaña Subvenciones, la que declara el Anexo I)
    // pasen de la inversión → GRAVE. Sin otra ayuda es un LEVE: que se vea, por si
    // la diferencia delata una factura que falta o un importe mal leído.
    // Inversión = TODAS las facturas (las registradas + la que se lee ahora), y de
    // cada una solo lo que COMPUTA para el CAE: las placas de un RES060 no pagan obra
    // de la actuación (utils/facturasCae.js).
    const inversionTotal = inversionCae(facturasExistentes) + importeCae({
        importe_sin_iva: baseFac || 0,
        desglose: desgloseFactura({ ocr, exp, op }),
    });
    const ayudaPublica = importeAyudaDeclarada(doc);
    if (caeEstimado != null && inversionTotal > 0 && caeEstimado + ayudaPublica > inversionTotal) {
        if (ayudaPublica > 0) {
            add('SOBREFINANCIACION', 'GRAVE',
                'El bono CAE más la otra subvención superan la inversión facturada',
                `El CAE estimado del cliente es ${fmtEur(caeEstimado)} y hay declarada otra ayuda pública de ${fmtEur(ayudaPublica)} para la misma actuación: suman ${fmtEur(caeEstimado + ayudaPublica)} y la inversión de las facturas que computa para el CAE es ${fmtEur(inversionTotal)}. Con otra subvención no puede haber sobrefinanciación: o falta alguna factura, o el importe leído no es correcto, o hay que ajustar el bono.`,
                `CAE ${fmtEur(caeEstimado)} + ayuda ${fmtEur(ayudaPublica)} > inversión ${fmtEur(inversionTotal)}`);
        } else {
            add('SOBREFINANCIACION', 'LEVE',
                'El bono CAE supera la inversión facturada',
                `El CAE estimado del cliente es ${fmtEur(caeEstimado)} y la inversión de las facturas que computa para el CAE es ${fmtEur(inversionTotal)} (${fmtEur(caeEstimado - inversionTotal)} más). Sin otra subvención el CAE puede superar a la obra, así que no bloquea; tenlo en cuenta por si falta alguna factura o el importe leído no es correcto.`,
                `CAE ${fmtEur(caeEstimado)} > inversión ${fmtEur(inversionTotal)} · sin otra ayuda pública declarada`);
        }
    }

    // ── LEVE · SIN_EQUIPO (marca / modelo / nº de serie) ─────────────────────
    // Lo ideal es que la factura identifique el equipo. Si no lo hace, no bloquea,
    // pero conviene tenerlo fichado: es lo primero que pide el verificador cuando
    // quiere atar la placa de la foto con lo facturado.
    // ── GRAVE · SIN_SERIE_FM — en la vía del FACTOR MULTIPLICADOR sí bloquea ──
    // El punto 6 de la ficha FM pide facturas que identifiquen el equipo; Fran
    // (04/12/2026): «las facturas deben incluir los números de serie. Si ya hay
    // facturas emitidas, debemos pedirle a los instaladores que nos modifiquen esa
    // factura y añadan el modelo y el número de serie». En un `…FM_` el modelo o la
    // serie que falten son GRAVE y piden rehacerla (consejoFactura, regla 210).
    // El DEPÓSITO DE INERCIA no es equipo principal de la factura (Fran, 04/12/2026: «si
    // en las facturas no aparece la marca y el modelo, no volverse locos»): su línea no
    // cuenta ni a favor ni en contra, aunque el OCR la etiquete como ACS (26RES060FM_328).
    if (esSustitucionCaldera(ficha) || lineas.some(l => l.partida === 'AEROTERMIA')) {
        const equipoLineas = lineas.filter(l => (l.partida === 'AEROTERMIA' || l.partida === 'ACS') && !esLineaInercia(l));
        if (equipoLineas.length) {
            const falta = [];
            if (!equipoLineas.some(l => l.marca)) falta.push('marca');
            if (!equipoLineas.some(l => l.modelo)) falta.push('modelo');
            if (!equipoLineas.some(l => l.numero_serie)) falta.push('nº de serie');
            const esFm = esNumeroFm(exp?.numero_expediente);
            const graveFm = esFm && (falta.includes('modelo') || falta.includes('nº de serie'));
            // En una BIBLOC la unidad INTERIOR también es equipo principal: la serie de su placa
            // (`numero_serie_ud_interior`) tiene que estar en la factura, en su campo o en el
            // concepto. Sin esa serie en el expediente aquí no se coteja: la pide la auditoría
            // (la foto de la placa de la interior). 26RES060FM_288 y _318, 04/12/2026: la factura
            // solo traía la serie de la exterior.
            const textoEquipo = normSerie(equipoLineas.map(l => `${clean(l.numero_serie)} ${clean(l.descripcion)}`).join(' '));
            const interioresSinSerie = esFm && !graveFm
                ? [].concat(inst.aerotermia_cal || [])
                    .filter(u => clean(u?.modelo_ud_interior) && normSerie(u?.numero_serie_ud_interior))
                    .filter(u => !textoEquipo.includes(normSerie(u.numero_serie_ud_interior)))
                : [];
            if (graveFm) {
                add('SIN_SERIE_FM', 'GRAVE',
                    `Vía FM: la factura no indica ${falta.join(', ')} del equipo`,
                    `${numExp} va por la vía del factor multiplicador, y su ficha (punto 6) pide que la factura identifique el equipo instalado con su marca, modelo y nº de serie. Aquí falta ${falta.join(', ')}. Hay que pedirle al instalador que los añada, sacados de la placa del equipo, al concepto de ESA MISMA factura (mismo número, fecha e importe): ni rectificativa ni factura nueva. O, si prefiere, que se lo pida el cliente.`,
                    equipoLineas.map(l => clean(l.descripcion)).filter(Boolean).join(' · '));
            } else if (interioresSinSerie.length) {
                const unidades = interioresSinSerie.map(u => `${clean(u.modelo_ud_interior)}, nº de serie ${clean(u.numero_serie_ud_interior)}`).join('; ');
                add('SIN_SERIE_FM', 'GRAVE',
                    'Vía FM: la factura no trae el nº de serie de la unidad interior',
                    `${numExp} va por la vía del factor multiplicador y su bomba de calor es bibloc: la unidad interior también es equipo principal, y su ficha (punto 6) pide su nº de serie en la factura. La factura solo identifica la exterior; falta la interior (${unidades}). Hay que pedirle al instalador que añada la serie de las dos unidades, las de sus placas, al concepto de ESA MISMA factura (mismo número, fecha e importe): ni rectificativa ni factura nueva. O, si prefiere, que se lo pida el cliente.`,
                    `Factura: ${equipoLineas.map(l => clean(l.numero_serie)).filter(Boolean).join(', ') || '(sin serie)'} · Unidad interior: ${interioresSinSerie.map(u => clean(u.numero_serie_ud_interior)).join(', ')}`);
            }
            if (!graveFm && falta.length) {
                add('SIN_EQUIPO', 'LEVE',
                    `La factura no indica ${falta.join(', ')} del equipo`,
                    `Lo ideal es que la factura identifique el equipo instalado con marca, modelo y nº de serie: es lo que ata la placa de la foto con lo facturado y con el CIFO. Aquí falta ${falta.join(', ')}. Si el instalador puede reemitirla con ese dato, mejor; si no, hay que justificarlo con la placa y la ficha técnica.`,
                    equipoLineas.map(l => clean(l.descripcion)).filter(Boolean).join(' · '));
            }
        }
    }

    // ── LEVE · SIN_DESGLOSE ──────────────────────────────────────────────────
    if (baseFac == null) {
        add('SIN_DESGLOSE', 'LEVE', 'La factura no desglosa la base imponible',
            'No se ha podido leer la base imponible (importe sin IVA). Es el importe que cuenta como inversión de la actuación: compruébalo y rellénalo a mano.');
    } else {
        const sumaLineas = lineas.reduce((s, l) => s + (numOrNull(l.importe_total) || 0), 0);
        const margen = Math.max(1, baseFac * 0.005);
        if (sumaLineas > 0 && Math.abs(sumaLineas - baseFac) > margen) {
            add('SIN_DESGLOSE', 'LEVE', 'El desglose no suma la base imponible',
                `Las líneas leídas suman ${fmtEur(sumaLineas)} y la base imponible declarada es ${fmtEur(baseFac)}. Puede ser un descuento, un concepto que el OCR no ha cogido, o una lectura errónea: compruébalo antes de dar el importe por bueno.`,
                `Σ líneas ${fmtEur(sumaLineas)} ≠ base ${fmtEur(baseFac)}`);
        }
    }

    // ── LEVE · DIRECCION ─────────────────────────────────────────────────────
    const dirInstalacion = [clean(inst.direccion), clean(inst.codigo_postal), clean(inst.municipio)]
        .filter(Boolean).join(' ');
    const dirFactura = clean(ocr.cliente?.direccion);
    if (dirInstalacion && dirFactura && !mismaDireccion(dirFactura, dirInstalacion)) {
        add('DIRECCION', 'LEVE', 'La dirección de la factura no es la de la instalación',
            `La factura pone "${dirFactura}" y la instalación de ${numExp} está en "${dirInstalacion}". Puede ser correcto (la factura suele llevar el domicilio del cliente, no el de la obra), pero conviene que la factura cite la dirección donde se ha ejecutado.`,
            `Factura: ${dirFactura}`);
    }

    // GRAVES primero, en el orden en que se detectaron.
    return [...out.filter(i => i.severidad === 'GRAVE'), ...out.filter(i => i.severidad !== 'GRAVE')];
}

module.exports = {
    detectarIncidenciasFactura,
    // exportados para test / reutilización
    normNif,
    normSerie,
    mismoNombre,
    alcanceEsperado,
    superficieJustificada,
    superficieLinea,
    desgloseFactura,
};
