// ============================================================================
// aerotermiaUnits.js — FUENTE ÚNICA para instalaciones EN CASCADA (N equipos).
//
// Contexto: hasta 2026-07 el expediente tenía exactamente 2 slots de equipo
// nuevo (`instalacion.aerotermia_cal` y `instalacion.aerotermia_acs`), objetos
// sueltos. Cuando se instalan varias bombas de calor en cascada hacen falta N.
//
// MODELO DE DATOS (incremental, sin migración de esquema):
//   aerotermia_cal = {
//       ...campos de la UNIDAD 1 (marca, modelo, modelo_ud_exterior, numero_serie,
//          potencia, metodo_scop, url_*, es_acumulador, litros …),
//       scop:        SCOP **APLICADO** al cálculo = el MENOR de todas las unidades,
//       scop_propio: SCOP de la unidad 1 (solo presente si hay cascada),
//       equipos_extra: [ { marca, modelo, modelo_ud_exterior, numero_serie,
//                          scop, potencia, aerotermia_db_id, … }, … ]
//   }
//
// La clave del diseño es que `scop` sigue siendo el valor que se aplica: los
// ~12 consumidores existentes (fichas RES060/RES093, expedienteFinancials,
// cifoService, hibridación, listados) leen `aero.scop` y NO necesitan cambios.
// Con una sola unidad el objeto es byte-idéntico al de antes.
//
// Criterio del SCOP en cascada: se usa el MENOR de las unidades (criterio
// conservador; nunca sobreestima el ahorro declarado en el CAE).
//
// Este módulo es ESM puro (sin React, sin Node): lo importan tanto el frontend
// como el backend, que carga cifoDoc.js / res080Doc.js por import() dinámico.
// ============================================================================

/** Clona un nodo de aerotermia sin compartir la referencia de `equipos_extra`. */
export function cloneAero(aero) {
    if (!aero || typeof aero !== 'object') return aero;
    const out = { ...aero };
    if (Array.isArray(aero.equipos_extra)) out.equipos_extra = aero.equipos_extra.map(u => ({ ...u }));
    return out;
}

/** ¿La unidad tiene algún dato real? (evita contar tarjetas recién añadidas y vacías) */
function tieneDatos(u) {
    return !!(u && (u.marca || u.modelo || u.modelo_conjunto || u.numero_serie || u.aerotermia_db_id));
}

/**
 * Devuelve TODAS las unidades del bloque como array plano: [unidad1, ...extras].
 * La unidad 1 se devuelve sin la clave `equipos_extra` para que sea homogénea.
 */
export function getUnidades(aero) {
    if (!aero || typeof aero !== 'object') return [];
    const { equipos_extra, ...unidad1 } = aero;
    const extras = Array.isArray(equipos_extra) ? equipos_extra : [];
    return [unidad1, ...extras].filter(tieneDatos);
}

/** Número de equipos declarados. 0 si el bloque está vacío. */
export function countUnidades(aero) {
    return getUnidades(aero).length;
}

/** true si hay instalación en cascada (2+ equipos). */
export function esCascada(aero) {
    return countUnidades(aero) > 1;
}

// ───────────────────────────────────────────────────────────────────────────
// LA REFERENCIA DE LA UD. EXTERIOR SOLO SE AÑADE SI DICE ALGO (2026-09-22)
// ───────────────────────────────────────────────────────────────────────────
// El par "comercial · referencia de placa" identifica el equipo sin ambigüedad
// cuando son dos cosas distintas ("GENIA AIR SPLIT 8 · HA 8-8.2 OS"): el comercial
// es el que se reconoce y la referencia la que casa con la foto de la placa.
//
// Pero `modelo` se rellena con `modelo_comercial || modelo_conjunto`, y un equipo
// del catálogo SIN comercial propio acaba llevando el CONJUNTO —que ya contiene la
// exterior—, así que la celda salía repitiéndola:
//     "ERLA16DAV37 + EBVX16S23DJ6V · ERLA16DAV37"
// Medido el 22/09/2026 sobre los 404 equipos del catálogo con referencia exterior:
// 63 la repiten idéntica y 190 la llevan dentro; solo 151 aportan algo. En
// expedientes, 50 de 112 imprimían esa celda repetida.
//
// REGLA — se compara NORMALIZADO y como PIEZA DELIMITADA, nunca como trozo de una
// palabra mayor. Es el mismo cuidado que `contieneNumero` (firmados del S.O.) y que
// `casarConCatalogo` (OCR de placas), y aquí protege dos casos REALES: 25RES060_32
// dice "ALTHERMA 3 ERLA14DV3 · ERLA14D2V3" —casi iguales, pero NO lo son: se
// conserva— y los 20 "AURUM6VA240K R32 · AURUM6VA", donde la referencia no está
// escrita como pieza propia.
const canonRef = (s) => String(s || '').toUpperCase().replace(/\s+/g, ' ').trim();
const esAlfaNum = (c) => !!c && /[A-Z0-9]/.test(c);

/** ¿El `modelo` ya DICE la referencia de la ud. exterior? */
export function refExtRedundante(modelo, ext) {
    const m = canonRef(modelo);
    const e = canonRef(ext);
    if (!m || !e) return false;
    if (m === e) return true;
    // Se recorren TODAS las apariciones: la primera puede estar pegada a otra
    // palabra y una posterior sí ser una pieza propia.
    for (let i = m.indexOf(e); i >= 0; i = m.indexOf(e, i + 1)) {
        if (!esAlfaNum(m[i - 1]) && !esAlfaNum(m[i + e.length])) return true;
    }
    return false;
}

/**
 * La referencia de la ud. exterior que hay que MOSTRAR junto al modelo, o ''.
 * FUENTE ÚNICA de la decisión: la comparten `modeloUnidad` (CIFO, Anexo I,
 * certificado RES080) y el encargo CE3X al certificador, que la escribe entre
 * paréntesis. Con dos criterios, el mismo equipo saldría nombrado de dos formas.
 *
 * ⚠️ SOLO A PARTIR DE AHORA (decisión del usuario, 2026-09-22): suprimirla exige
 * la marca `modelo_sin_repetir`, que se siembra al escribir el snapshot del equipo
 * desde el catálogo. Sin ella —los 50 expedientes que ya lo tenían guardado, 29 de
 * ellos con el CIFO firmado— la celda sale EXACTAMENTE como salía, así que
 * regenerar su certificado no mueve ni un carácter. La PRESENCIA de la marca ES la
 * marca: no hay ninguna fecha de corte que explicar ni que migrar (mismo criterio
 * que el sello del precio CAE y que `persiana_defecto`).
 */
export function refExtVisible(u) {
    const ext = String(u?.modelo_ud_exterior || '').trim();
    if (!ext) return '';
    if (u?.modelo_sin_repetir && refExtRedundante(u?.modelo, ext)) return '';
    return ext;
}

/** Etiqueta de modelo de UNA unidad: "COMERCIAL · UD_EXTERIOR" (formato del CIFO). */
export function modeloUnidad(u) {
    return [u?.modelo, refExtVisible(u)].filter(Boolean).join(' · ') || u?.modelo_conjunto || '';
}

/**
 * SCOP propio de la unidad 1 (el que trae su modelo del catálogo), distinto del
 * SCOP aplicado cuando hay cascada. Sin cascada ambos coinciden.
 */
export function scopPropioUnidad1(aero) {
    return aero?.scop_propio ?? aero?.scop ?? null;
}

/**
 * SCOP APLICADO = el MENOR de los SCOP de todas las unidades. Es el valor que
 * debe quedar en `aero.scop` y el que entra en la fórmula de ahorro.
 * Devuelve null si no hay ningún SCOP válido (no pisa el valor existente).
 */
export function scopAplicado(aero) {
    const [u1, ...extras] = getUnidades(aero);
    if (!u1) return null;
    const vals = [scopPropioUnidad1(aero), ...extras.map(u => u?.scop)]
        .map(v => parseFloat(v))
        .filter(v => v > 0);
    return vals.length ? Math.min(...vals) : null;
}

/**
 * Recalcula el SCOP aplicado y lo deja en `scop`, preservando el propio de la
 * unidad 1 en `scop_propio`. Al quedarse sin equipos extra restaura `scop` al
 * propio y elimina las claves de cascada → el objeto vuelve a ser idéntico al
 * de una instalación de un solo equipo.
 *
 * Llamar SIEMPRE antes de persistir un nodo de aerotermia editado.
 */
export function withScopAplicado(aero) {
    if (!aero || typeof aero !== 'object') return aero;
    const extras = Array.isArray(aero.equipos_extra) ? aero.equipos_extra : [];

    // Sin tarjetas extra volvemos al objeto de una sola unidad, byte-idéntico al
    // que producía la app antes de existir la cascada.
    // OJO: NO se filtran aquí las tarjetas a medio rellenar. La UI las mantiene
    // vivas mientras el usuario edita (si al vaciar la marca desapareciera la
    // tarjeta, no se podría cambiar de modelo). Las unidades sin datos las ignora
    // getUnidades(), así que nunca llegan a los documentos ni a las validaciones.
    if (!extras.length) {
        const { scop_propio, equipos_extra, ...rest } = aero;
        return scop_propio != null ? { ...rest, scop: scop_propio } : rest;
    }

    const propio = scopPropioUnidad1(aero);
    const min = scopAplicado(aero);
    return { ...aero, equipos_extra: extras, scop_propio: propio, scop: min != null ? min : aero.scop };
}

/** Potencia total instalada (kW) = suma de todas las unidades. */
export function potenciaTotal(aero) {
    return getUnidades(aero)
        .map(u => parseFloat(u?.potencia) || 0)
        .reduce((a, b) => a + b, 0);
}

/**
 * Modelo(s) para las tablas de los certificados. Agrupa unidades idénticas para
 * no repetir tres veces la misma línea, sin perder el recuento:
 *   1 ud.            → "SHP M PRO 012 · SHP M PRO 012"
 *   3 uds. iguales   → "SHP M PRO 012 · SHP M PRO 012 (×3)"
 *   2 + 1 distintas  → "MODELO A (×2) + MODELO B"
 * El detalle unidad a unidad no se pierde: va en la fila de números de serie.
 */
export function formatModelos(aero, dash = '—') {
    const grupos = [];
    for (const u of getUnidades(aero)) {
        const label = modeloUnidad(u);
        if (!label) continue;
        const g = grupos.find(x => x.label === label);
        if (g) g.n++;
        else grupos.push({ label, n: 1 });
    }
    if (!grupos.length) return dash;
    return grupos.map(g => (g.n > 1 ? `${g.label} (×${g.n})` : g.label)).join(' + ');
}

/** Marca(s), agrupadas igual que los modelos. */
export function formatMarcas(aero, dash = '—') {
    const marcas = [];
    for (const u of getUnidades(aero)) {
        const m = (u?.marca || '').trim();
        if (m && !marcas.includes(m)) marcas.push(m);
    }
    return marcas.length ? marcas.join(' + ') : dash;
}

/**
 * Números de serie de TODAS las unidades. Nunca se agrupan ni se omiten: cada
 * equipo instalado debe quedar identificado en el CIFO, el Anexo I y el RITE.
 *   1 ud.  → "ABC123"
 *   3 uds. → "Ud. 1: ABC123<br>Ud. 2: DEF456<br>Ud. 3: GHI789"
 * `sep` permite adaptar el separador al medio (HTML: '<br>'; texto plano: ' / ').
 */
export function formatSeries(aero, { dash = '—', sep = '<br>', prefijo = 'Ud. ' } = {}) {
    const series = getUnidades(aero)
        .map(u => String(u?.numero_serie || u?.n_serie_ext || '').trim())
        .filter(Boolean);
    if (!series.length) return dash;
    if (series.length === 1) return series[0];
    return series.map((s, i) => `${prefijo}${i + 1}: ${s}`).join(sep);
}

/** Series en texto plano separadas por " / " (para campos de formulario, RITE…). */
export function seriesPlanas(aero, dash = '—') {
    const series = getUnidades(aero)
        .map(u => String(u?.numero_serie || u?.n_serie_ext || '').trim())
        .filter(Boolean);
    return series.length ? series.join(' / ') : dash;
}

/**
 * Unidades sin nº de serie (índice 1-based) — para validaciones y avisos.
 * Un INTERACUMULADOR EXISTENTE no cuenta: no se compra ni se factura, y lo que no
 * se lee en su placa se declara «NO LEGIBLE» (`acumuladorExistente`). Pedirle la
 * serie bloqueaba el Anexo I de una obra que no la va a tener nunca.
 */
export function unidadesSinSerie(aero) {
    if (acumuladorExistente(aero)) return [];
    return getUnidades(aero)
        .map((u, i) => ({ n: i + 1, serie: String(u?.numero_serie || u?.n_serie_ext || '').trim() }))
        .filter(x => !x.serie)
        .map(x => x.n);
}

// ============================================================================
// TIPO DE EQUIPO NUEVO (bloque de ACS)
// ----------------------------------------------------------------------------
// El equipo nuevo de ACS no siempre es una bomba de calor: en las reformas
// integrales (RES080) el ACS puede quedar resuelto con un TERMO ELÉCTRICO
// (resistencia — efecto Joule), que no está en el catálogo de aerotermia y cuyo
// rendimiento es 1 POR DEFINICIÓN (toda la electricidad consumida se convierte
// en calor; no hay SCOP que justificar).
//
// Se guarda en `aero.tipo_equipo_nuevo`. Retrocompatible: los expedientes
// antiguos solo tienen el booleano `es_acumulador`, que sigue escribiéndose en
// paralelo para no romper a los lectores existentes.
// ============================================================================
export const EQUIPO_NUEVO = {
    BDC: 'bdc',                 // Bomba de calor aerotérmica (por defecto)
    ACUMULADOR: 'acumulador',   // Depósito calentado por la BdC de calefacción
    TERMO: 'termo_electrico',   // Termo eléctrico / resistencia · efecto Joule
};

/** Rendimiento de un equipo por efecto Joule (resistencia eléctrica). */
export const RENDIMIENTO_JOULE = 1;

/**
 * Tipo de equipo nuevo del bloque. Deriva de `es_acumulador` si no está fijado.
 *
 * OJO: se compara SIEMPRE en minúsculas. El backend pasa por `normalizeData`,
 * que sube todos los strings a MAYÚSCULAS antes de persistir, así que en BD el
 * valor guardado es 'TERMO_ELECTRICO'. Comparar con === contra el literal en
 * minúsculas hacía que el termo se leyera como bomba de calor.
 */
export function tipoEquipoNuevo(aero) {
    const t = String(aero?.tipo_equipo_nuevo ?? '').trim().toLowerCase();
    if (t === EQUIPO_NUEVO.TERMO || t === 'termo') return EQUIPO_NUEVO.TERMO;
    if (t === EQUIPO_NUEVO.ACUMULADOR || aero?.es_acumulador) return EQUIPO_NUEVO.ACUMULADOR;
    return EQUIPO_NUEVO.BDC;
}

/** true si el equipo nuevo es un termo eléctrico (efecto Joule, rendimiento 1). */
export function esTermoElectrico(aero) {
    return tipoEquipoNuevo(aero) === EQUIPO_NUEVO.TERMO;
}

/** true si el equipo nuevo de ACS es un mero acumulador (depósito). */
export function esAcumuladorAcs(aero) {
    return tipoEquipoNuevo(aero) === EQUIPO_NUEVO.ACUMULADOR;
}

/**
 * Marca / modelo / nº de serie PROPIOS del acumulador de ACS.
 *
 * Un acumulador no está en el catálogo de aerotermia: es un depósito que calienta
 * la BdC de calefacción, y sus tres datos se escriben A MANO (opcionales: muchas
 * veces no se conocen). Si el nodo todavía apunta al catálogo (`aerotermia_db_id`)
 * lo que arrastra son los datos HEREDADOS de la BdC de calefacción — así se
 * guardaba antes de que fueran manuales —, que no identifican al depósito: se
 * devuelven vacíos para que ningún documento imprima dos veces el mismo equipo.
 */
export function datosAcumulador(aero) {
    if (aero?.aerotermia_db_id) return { marca: '', modelo: '', serie: '' };
    return {
        marca: String(aero?.marca || '').trim(),
        modelo: String(aero?.modelo || '').trim(),
        serie: String(aero?.numero_serie || aero?.n_serie_ext || '').trim(),
    };
}

/**
 * Lo que se escribe en un dato de placa que no se puede leer. Es el mismo texto
 * que ya llevan las calderas retiradas sin placa legible, y `seriesEquipos.js` lo
 * reconoce como «sin serie» (no avisa de series repetidas entre expedientes).
 */
export const NO_LEGIBLE = 'NO LEGIBLE';

/**
 * ¿El acumulador de ACS es un depósito EXISTENTE que se reutiliza?
 *
 * Fran, 30/11/2026 (26RES060_253, depósito Ariston que se queda y pasa a
 * calentarlo la aerotermia): «Cuando sea un termo existente del que no tengamos
 * placa, indicaremos en el CIFO para ACS interacumulador existente, y no legible
 * en aquellos puntos que falten». Se marca en Instalación → ACS → Acumulador
 * (`aerotermia_acs.acumulador_existente`). No cambia el cálculo: el SCOP_dhw sigue
 * saliendo del COP de la bomba (`metodo_scop: 'independiente'`).
 */
export function acumuladorExistente(aero) {
    if (!aero || !esAcumuladorAcs(aero)) return false;
    const v = aero.acumulador_existente;
    return v === true || ['TRUE', 'SI', 'SÍ'].includes(String(v ?? '').trim().toUpperCase());
}

/**
 * Marca / modelo / nº de serie del acumulador TAL COMO SE IMPRIMEN en los
 * certificados (CIFO, RES080). Si es un interacumulador EXISTENTE, lo que falta es
 * «NO LEGIBLE»: así lo pidió Fran (30/11/2026) para que el documento no tenga
 * huecos ni rayas que el verificador lea como un dato olvidado. Si es nuevo, los
 * datos tal cual (vacío = no se ha declarado, y cada documento pone su raya).
 *
 * La pantalla y el Anexo I usan `datosAcumulador`: la primera para no rellenar los
 * campos con un texto que nadie ha escrito, y el segundo porque solo lista las
 * series de los equipos que se instalan (regla del 18/10/2026: un acumulador sin
 * serie escrita no saca línea).
 */
export function datosAcumuladorDocumento(aero) {
    const d = datosAcumulador(aero);
    if (!acumuladorExistente(aero)) return d;
    return {
        marca: d.marca || NO_LEGIBLE,
        modelo: d.modelo || NO_LEGIBLE,
        serie: d.serie || NO_LEGIBLE,
    };
}

/**
 * ¿El nodo de ACS declara un equipo PROPIO, distinto del de calefacción?
 *
 * Se compara por MODELO (`aerotermia_db_id`, o marca+modelo cuando el equipo no
 * está en el catálogo — un termo, un acumulador), NUNCA por número de serie: con
 * `misma_aerotermia_acs` la app CLONA el nodo de calefacción, y ese clon se queda
 * atrás en cuanto se teclea la serie de una de las dos máquinas. Medido sobre
 * producción: 11 expedientes difieren solo en la serie y en ninguno hay un
 * segundo equipo — tomarla por un equipo distinto los rompería todos.
 */
export function acsEquipoPropio(inst) {
    const acs = getUnidades(inst?.aerotermia_acs)[0];
    if (!acs) return false;                       // nodo vacío: no declara nada
    const cal = getUnidades(inst?.aerotermia_cal)[0];
    if (!cal) return true;
    const id = (u) => String(u?.aerotermia_db_id ?? '').trim();
    if (id(acs) && id(cal)) return id(acs) !== id(cal);
    const firma = (u) => [u?.marca, u?.modelo || u?.modelo_conjunto]
        .map(v => String(v || '').trim().toUpperCase()).join('|');
    return firma(acs) !== firma(cal);
}

/**
 * ¿El ACS lo produce el MISMO equipo que la calefacción?
 *
 * REGLA — el flag no puede esconder un equipo DECLARADO. `misma_aerotermia_acs`
 * no se toca en ninguna parte de la app: se pone a true al activar "se actúa
 * sobre el ACS" y solo baja a false al editar la sección de ACS. Cuando el equipo
 * de ACS se escribe por fuera de esa pantalla —una migración, un script, una
 * skill de relleno— el flag se queda en true y el equipo real DESAPARECE: el CE3X
 * declararía el SCOP de la bomba de calefacción como SCOP_dhw de un agua que
 * calienta otra máquina (medido en 26RES080_54: 6,47 en vez de 3,69).
 *
 * Entre un booleano que nadie ha tocado y una máquina con marca, modelo y nº de
 * serie, manda la máquina.
 */
export function acsMismoEquipo(inst) {
    // Y al revés: el flag tampoco puede PARTIR EN DOS una sola máquina. Cuando
    // alguien rellena el bloque de ACS para poner su SCOP_dhw —que es lo normal:
    // la misma bomba rinde 4,34 en calefacción y 3,00 en ACS—, el flag baja a
    // false y el equipo pasaba a declararse como DOS. Medido: 41 expedientes con
    // el MISMO modelo en los dos nodos y el flag en false, a los que el encargo
    // les pedía declarar dos equipos en CE3X para una sola máquina.
    //
    // Es la misma regla de arriba leída por el otro lado: entre un booleano que
    // nadie ha tocado y dos nodos que nombran la misma máquina, manda la máquina.
    if (mismaMaquina(inst?.aerotermia_cal, inst?.aerotermia_acs)) return true;
    return !!inst?.misma_aerotermia_acs && !acsEquipoPropio(inst);
}

/**
 * ¿Los dos nodos nombran la MISMA máquina?
 *
 * Exige que esté IDENTIFICADA: dos nodos en blanco no son "el mismo equipo",
 * son dos huecos, y darlos por uno escondería el que falta por rellenar.
 */
export function mismaMaquina(a, b) {
    const ua = getUnidades(a)[0], ub = getUnidades(b)[0];
    if (!ua || !ub) return false;
    const id = (u) => String(u?.aerotermia_db_id ?? '').trim();
    if (id(ua) && id(ub)) return id(ua) === id(ub);
    const firma = (u) => [u?.marca, u?.modelo || u?.modelo_conjunto]
        .map(v => String(v || '').trim().toUpperCase()).filter(Boolean).join('|');
    return !!firma(ua) && firma(ua) === firma(ub);
}

/**
 * ¿El nodo de ACS declara su PROPIO nº de serie?
 *
 * REGLA — el flag tampoco puede esconder una SERIE declarada. Un CONJUNTO
 * BIBLOC es UNA máquina del catálogo (mismo `aerotermia_db_id` en los dos
 * nodos) pero DOS aparatos atornillados en sitios distintos, cada uno con su
 * placa: la unidad exterior y la de dentro, que es la que calienta y acumula el
 * agua. El CIFO las declara en dos filas («Nº serie unidad exterior» y «Nº serie
 * equipo ACS») y el Anexo I en dos líneas («Ud. exterior» / «Ud. interior»).
 *
 * Con `misma_aerotermia_acs` en true esos documentos leían la serie del nodo de
 * CALEFACCIÓN, así que imprimían la de la unidad exterior en la fila de la
 * interior — teniendo la buena escrita en el expediente. Medido el 16/09/2026:
 * **8 expedientes** en producción, todos con SCOP_dhw propio (o sea, con el
 * bloque de ACS rellenado a conciencia). Visto en 26RES080_34, que declaraba
 * `075076300000022` en las dos líneas teniendo `002425200000056` guardada.
 *
 * Es la misma regla de `acsMismoEquipo` aplicada a la serie: entre un booleano
 * que nadie ha tocado y un dato escrito a mano, manda el dato. NO toca el
 * equipo, el SCOP ni el ahorro — solo qué nº de serie se imprime.
 *
 * Si el nodo de ACS no declara serie (el caso normal de un monobloc, donde hay
 * un solo aparato) devuelve false y el documento sigue cayendo a la de
 * calefacción, que es lo correcto.
 */
export function acsSerieDeclarada(inst) {
    return getUnidades(inst?.aerotermia_acs)
        .some(u => !!String(u?.numero_serie || u?.n_serie_ext || '').trim());
}

/**
 * ¿El nodo de ACS es una SEGUNDA máquina, que hay que identificar por separado?
 *
 * No basta con `!misma_aerotermia_acs`. Desde que un CONJUNTO (equipo con el
 * acumulador dentro) rellena el bloque de ACS solo, lo normal es tener los DOS
 * nodos con el MISMO modelo y el mismo nº de serie, y el flag en false — porque
 * el SCOP_dhw sí es propio y no puede leerse del de calefacción. Leer eso como
 * dos equipos produce avisos falsos: pedir "el nº de serie de la ud. interior
 * (ACS)" de una máquina que ya lo ha declarado, o avisar de que las dos series
 * coinciden cuando coincidir es lo correcto.
 *
 * Lo que decide es la MÁQUINA (`mismaMaquina`), no el flag.
 */
export function acsEsOtraMaquina(inst) {
    if (!inst) return false;
    if (inst.misma_aerotermia_acs) return false;
    return !mismaMaquina(inst.aerotermia_acs, inst.aerotermia_cal);
}

/**
 * ¿El ACS computa en la fórmula del ahorro? Sí cuando se actúa sobre él con una
 * bomba de calor (la misma que la de calefacción, una propia del catálogo) o con
 * un ACUMULADOR con SCOP_dhw declarado (lo calienta la BdC, SCOP por Anexo VI:
 * computa aunque el nodo no apunte a ningún modelo del catálogo). Un termo
 * eléctrico NO: su rendimiento es 1 y no es actuación elegible.
 *
 * Fuente única de `changeAcs`: la usan el panel económico de la app y el backend
 * (cifoService / expedienteFinancialsNode). Si divergen, el CIFO sale con un
 * ahorro distinto al que ve el usuario en pantalla.
 */
export function acsComputaAhorro(inst) {
    if (!inst || inst.cambio_acs === false) return false;
    if (esTermoElectrico(inst.aerotermia_acs)) return false;
    if (inst.misma_aerotermia_acs) return true;
    if (esAcumuladorAcs(inst.aerotermia_acs)) return parseFloat(inst.aerotermia_acs?.scop) > 0;
    return !!inst.aerotermia_acs?.aerotermia_db_id;
}

/**
 * ¿Se ACTÚA sobre el ACS? Es el criterio con el que el CIFO, las fichas RES y el
 * certificado RES080 deciden imprimir la D_ACS y el SCOP_dhw o poner "no aplica":
 * el toggle `cambio_acs` y que el equipo nuevo no sea un termo eléctrico.
 *
 * NO es lo mismo que `acsComputaAhorro`, que además exige que el equipo esté
 * identificado (modelo del catálogo o acumulador con SCOP): aquél decide si el
 * ACS SUMA en el ahorro; éste, si el apartado existe en el documento. Estaba
 * copiado en cinco sitios (cifoDoc, las dos fichas HTML y sus dos modales) y una
 * copia que se quedara atrás pondría a un documento a declarar un ahorro de ACS
 * que otro imprime como "no aplica".
 */
export function acsEnAlcance(inst) {
    const i = inst || {};
    const acsAero = i.misma_aerotermia_acs ? i.aerotermia_cal : i.aerotermia_acs;
    return i.cambio_acs !== false
        && !esTermoElectrico(acsAero) && !esTermoElectrico(i.aerotermia_acs);
}

/** true si el equipo lleva ficha técnica/EPREL que justifique un SCOP. */
export function justificaScop(aero) {
    return tipoEquipoNuevo(aero) === EQUIPO_NUEVO.BDC;
}

/**
 * Etiqueta de "Tipo de equipo" del equipo NUEVO para las tablas de los
 * certificados (CIFO, RES080). `sufijoBdc` permite el matiz de cada documento
 * (p. ej. " (aerotermia)" en el RES080).
 */
export function tipoEquipoNuevoLabel(aero, { sufijoBdc = '' } = {}) {
    const tipo = tipoEquipoNuevo(aero);
    if (tipo === EQUIPO_NUEVO.TERMO) return 'Termo eléctrico (efecto Joule)';
    if (tipo === EQUIPO_NUEVO.ACUMULADOR) return acumuladorExistente(aero) ? 'Interacumulador existente' : 'Acumulador ACS';
    return countUnidades(aero) > 1
        ? `Bombas de calor en cascada${sufijoBdc}`
        : `Bomba de calor${sufijoBdc}`;
}
