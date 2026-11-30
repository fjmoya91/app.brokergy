// ============================================================================
// aerotermiaUnits.js (CommonJS) — instalaciones EN CASCADA, lado backend.
//
// ⚠️ Espejo MÍNIMO de la fuente ESM:
//     frontend/src/features/expedientes/logic/aerotermiaUnits.js
// Ahí vive la lógica completa (formateo para los certificados, SCOP aplicado…)
// y es la que usan cifoDoc.js / res080Doc.js — también cuando los carga el
// backend por import() dinámico. Aquí solo están las 2 funciones estructurales
// que necesitan las VALIDACIONES síncronas de rutas y servicios CJS, donde no
// se puede hacer `require()` de un módulo ESM.
//
// Si cambia la forma del dato (`equipos_extra`), cambia en los dos sitios.
// ============================================================================

/** [unidad1, ...extras], descartando las unidades sin ningún dato real. */
function getUnidades(aero) {
    if (!aero || typeof aero !== 'object') return [];
    const { equipos_extra, ...unidad1 } = aero;
    const extras = Array.isArray(equipos_extra) ? equipos_extra : [];
    return [unidad1, ...extras].filter(u =>
        u && (u.marca || u.modelo || u.modelo_conjunto || u.numero_serie || u.aerotermia_db_id));
}

/** Nº de equipos declarados en el bloque. */
function countUnidades(aero) {
    return getUnidades(aero).length;
}

/**
 * Índices (1-based) de las unidades SIN número de serie. El nº de serie es
 * obligatorio en el CIFO, el Anexo I y la memoria RITE para CADA equipo.
 */
function unidadesSinSerie(aero) {
    // Un INTERACUMULADOR EXISTENTE no se compra ni se factura: lo que no se lee
    // en su placa va «NO LEGIBLE» (Fran, 30/11/2026, 26RES060_253).
    if (acumuladorExistente(aero)) return [];
    return getUnidades(aero)
        .map((u, i) => ({ n: i + 1, serie: String(u.numero_serie || u.n_serie_ext || '').trim() }))
        .filter(x => !x.serie)
        .map(x => x.n);
}

/** Todos los nº de serie en texto plano ("A / B / C"), '' si no hay ninguno. */
function seriesPlanas(aero) {
    return getUnidades(aero)
        .map(u => String(u.numero_serie || u.n_serie_ext || '').trim())
        .filter(Boolean)
        .join(' / ');
}

/**
 * Tipo del EQUIPO NUEVO del bloque (solo relevante en ACS):
 *   'bdc' | 'acumulador' | 'termo_electrico'
 * Retrocompatible con el booleano antiguo `es_acumulador`.
 */
// Se compara en MINÚSCULAS: normalizeData sube los strings a MAYÚSCULAS antes de
// persistir, así que en BD el valor es 'TERMO_ELECTRICO'.
function tipoEquipoNuevo(aero) {
    const t = String((aero && aero.tipo_equipo_nuevo) || '').trim().toLowerCase();
    if (t === 'termo_electrico' || t === 'termo') return 'termo_electrico';
    if (t === 'acumulador' || (aero && aero.es_acumulador)) return 'acumulador';
    return 'bdc';
}

/** Termo eléctrico: efecto Joule, rendimiento 1, sin ficha técnica que justificar. */
function esTermoElectrico(aero) {
    return tipoEquipoNuevo(aero) === 'termo_electrico';
}

/** Acumulador de ACS: depósito calentado por la BdC de calefacción. */
function esAcumuladorAcs(aero) {
    return tipoEquipoNuevo(aero) === 'acumulador';
}

/** Lo que se escribe en un dato de placa que no se puede leer. */
const NO_LEGIBLE = 'NO LEGIBLE';

/**
 * ¿El acumulador de ACS es un depósito EXISTENTE que se reutiliza? Espejo de
 * `acumuladorExistente` en la fuente ESM (`aerotermia_acs.acumulador_existente`).
 */
function acumuladorExistente(aero) {
    if (!aero || !esAcumuladorAcs(aero)) return false;
    const v = aero.acumulador_existente;
    return v === true || ['TRUE', 'SI', 'SÍ'].includes(String(v == null ? '' : v).trim().toUpperCase());
}

/** ¿El equipo necesita ficha técnica/EPREL para justificar un SCOP? Solo la BdC. */
function justificaScop(aero) {
    return tipoEquipoNuevo(aero) === 'bdc';
}

/**
 * ¿El ACS computa en la fórmula del ahorro? Espejo de `acsComputaAhorro` en la
 * fuente ESM: BdC (propia o la misma que calefacción) sí; ACUMULADOR sí si tiene
 * SCOP_dhw (lo calienta la BdC, Anexo VI — no apunta a ningún modelo del
 * catálogo porque sus datos son manuales); termo eléctrico no.
 */
function acsComputaAhorro(inst) {
    if (!inst || inst.cambio_acs === false) return false;
    if (esTermoElectrico(inst.aerotermia_acs)) return false;
    if (inst.misma_aerotermia_acs) return true;
    if (esAcumuladorAcs(inst.aerotermia_acs)) return parseFloat(inst.aerotermia_acs && inst.aerotermia_acs.scop) > 0;
    return !!(inst.aerotermia_acs && inst.aerotermia_acs.aerotermia_db_id);
}

/**
 * ¿Los dos nodos nombran la MISMA máquina? Espejo de `mismaMaquina` en la fuente
 * ESM. Exige que esté IDENTIFICADA: dos nodos en blanco no son "el mismo equipo",
 * son dos huecos, y darlos por uno escondería el que falta por rellenar.
 */
function mismaMaquina(a, b) {
    const ua = getUnidades(a)[0], ub = getUnidades(b)[0];
    if (!ua || !ub) return false;
    const id = (u) => String((u && u.aerotermia_db_id) != null ? u.aerotermia_db_id : '').trim();
    if (id(ua) && id(ub)) return id(ua) === id(ub);
    const firma = (u) => [u && u.marca, (u && u.modelo) || (u && u.modelo_conjunto)]
        .map(v => String(v || '').trim().toUpperCase()).filter(Boolean).join('|');
    return !!firma(ua) && firma(ua) === firma(ub);
}

/**
 * ¿El nodo de ACS es una SEGUNDA máquina, que hay que identificar por separado?
 * Espejo de `acsEsOtraMaquina` en la fuente ESM: lo decide la MÁQUINA, no el
 * flag `misma_aerotermia_acs`. Un CONJUNTO deja los dos nodos con el mismo modelo
 * y el mismo nº de serie y el flag en false (su SCOP_dhw sí es propio); leer eso
 * como dos equipos pide una serie que ya está declarada.
 */
function acsEsOtraMaquina(inst) {
    if (!inst) return false;
    if (inst.misma_aerotermia_acs) return false;
    return !mismaMaquina(inst.aerotermia_acs, inst.aerotermia_cal);
}

/**
 * ¿El nodo de ACS declara su PROPIO nº de serie? Espejo de `acsSerieDeclarada`
 * en la fuente ESM: un conjunto BIBLOC es una sola máquina del catálogo pero dos
 * aparatos con dos placas, y el flag `misma_aerotermia_acs` hacía que el CIFO y
 * el Anexo I imprimieran la serie de la unidad exterior en la fila de la
 * interior. Entre el booleano y el dato escrito, manda el dato.
 */
function acsSerieDeclarada(inst) {
    return getUnidades(inst && inst.aerotermia_acs)
        .some(u => !!String((u && (u.numero_serie || u.n_serie_ext)) || '').trim());
}

module.exports = { getUnidades, countUnidades, unidadesSinSerie, seriesPlanas, tipoEquipoNuevo, esTermoElectrico, esAcumuladorAcs, acumuladorExistente, NO_LEGIBLE, justificaScop, acsComputaAhorro, mismaMaquina, acsEsOtraMaquina, acsSerieDeclarada };
