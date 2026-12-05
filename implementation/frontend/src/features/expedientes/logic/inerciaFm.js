// ============================================================================
// LA INERCIA HIDRÁULICA DE LA VÍA FM — dentro del CIFO (documento 3.c)
// ----------------------------------------------------------------------------
// La RES060_FM (BOE-A-2026-23367, apartado 3, documento 3.c) pide un «Certificado
// de que la instalación dispone de la inercia hidráulica necesaria para garantizar
// el correcto funcionamiento de la bomba de calor en todas las condiciones de
// operación previstas, de acuerdo con las especificaciones del fabricante», con el
// volumen de agua total (litros) y el volumen específico (l/kW). Ya NO hay mínimo
// fijo: los 15 L/kW eran del borrador.
//
// La propia ficha lo cuelga del documento 3 —el certificado de la instalación de
// la empresa habilitada, que es nuestro CIFO—, así que va DENTRO del CIFO, en una
// hoja propia, y no como un papel más que firmar (Fran, 07/11/2026). Las
// hibridaciones (RES09x_FM) no lo piden.
//
// «DE ACUERDO CON LAS ESPECIFICACIONES DEL FABRICANTE» SE ACREDITA (Fran, 30/11/2026)
// El mínimo del fabricante es del MODELO, no de la obra: está en el catálogo
// (`aerotermia.inercia_*`, scripts/aerotermia_inercia.sql) con su FUENTE —documento,
// página, cita literal y URL—. El instalador certifica UNO de dos casos:
//   · `sin_deposito`: no hace falta depósito, porque el fabricante pide X L y la
//     instalación tiene Y ≥ X siempre en circulación, también con todas las
//     válvulas de zona cerradas;
//   · `deposito`: lleva un depósito de inercia de Z L; total Y ≥ X.
// En Instalación se puede elegir el caso (`instalacion.inercia_modo`) y teclear los
// litros de la obra (`inercia_litros`, y `inercia_deposito_litros` si lo hay).
//
// EL VOLUMEN NO ES UN LASTRE (Fran, 05/12/2026)
// «No quiero que sea un lastre ni un impedimento, ni se maree al instalador con eso.
// Se justifica y punto y lo firma el instalador. De ese modo sale más rápido.»
// Ni el caso ni los litros paran ya el CIFO FM: sin litros, el certificado dice que el
// volumen en circulación es IGUAL O SUPERIOR al mínimo del fabricante (con su cita), y
// el instalador lo firma; sin caso, se redacta sin decir si lleva depósito (o con él,
// si el fabricante lo exige o se tecleó su capacidad). Lo que SIGUE parando: el mínimo
// acreditado de CADA modelo en el catálogo, la potencia, y lo tecleado que contradiga
// lo que se certifica (menos litros que el mínimo, «sin depósito» con un fabricante que
// lo exige, un depósito mayor que el total, un total que no cuadra con su desglose).
//
// LA CARTA DEL FABRICANTE (Fran, 01/12/2026)
// Hay marcas que no dan un volumen mínimo, sino una carta: Panasonic declara que en
// sus Aquarea K, L, M y N no es condición necesaria ningún depósito de inercia. En el
// catálogo eso es `inercia_min_litros = 0` («no fija mínimo»), con la cita de la carta
// y la carta en `inercia_carta`. La carta ACOMPAÑA SIEMPRE al CIFO FM como anexo
// (`cifo_extra_annexes` con `origen: 'inercia_fabricante'`; ver `anexoInerciaVigente`),
// lleve o no depósito la obra: «si tenemos un certificado como el de Panasonic, se
// aportará siempre» (Fran, 05/12/2026). Solo deja de anexarse si se cambia de equipo.
//
// EL DESGLOSE DEL VOLUMEN DE AGUA (Fran, 05/12/2026)
// «Se debe armar una justificación lo suficientemente buena para que no la rechacen»:
// un total a secas («400 litros») se lee como un número puesto. El instalador
// puede desglosarlo —radiadores (y cuántos), suelo radiante (y sus m²), tuberías,
// unidad interior— en campos NUMÉRICOS de `instalacion` (`DESGLOSE_INERCIA`), y
// el CIFO imprime la suma componente a componente. Con desglose, el total es la
// suma; si alguien teclea un total que no cuadra con su desglose, no se genera.
// Sin desglose se puede generar, pero se avisa (`avisos`).
//
// Este módulo es ESM puro: lo importan el frontend y el backend (cifoService). El
// catálogo NO lo carga él: se le pasa (`catalogo`), como array de filas o como
// objeto/Map por id.
// ============================================================================
import { esNumeroFm } from './viaFm.js';
import { potenciaTotal, getUnidades } from './aerotermiaUnits.js';

/** El CIFO de este expediente lleva la hoja de inercia: vía FM y sustitución (no hibridación). */
export function aplicaInerciaFm(numero) {
    return esNumeroFm(numero) && /RES060FM_/i.test(String(numero || ''));
}

export const MODOS_INERCIA = {
    sin_deposito: 'Sin depósito de inercia: basta el agua de la instalación',
    deposito: 'Con depósito de inercia',
};

const num = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) && n > 0 ? n : null;
};

// El mínimo del catálogo admite 0: «el fabricante no fija un mínimo» (con su cita).
const num0 = (v) => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(String(v).replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? n : null;
};

const es = (n, dec = 0) => n.toLocaleString('es-ES', { minimumFractionDigits: dec, maximumFractionDigits: dec });

/** Los ids de catálogo de las unidades de calefacción (la 1 y las de cascada), en orden. */
export function idsCatalogoInercia(inst = {}) {
    return getUnidades(inst?.aerotermia_cal || {}).map(u => u?.aerotermia_db_id ?? null);
}

/** ¿La fila del catálogo trae el mínimo del fabricante ACREDITADO (número —0 vale— + documento + cita)? */
export function inerciaAcreditada(fila) {
    return !!(fila && num0(fila.inercia_min_litros) !== null && String(fila.inercia_fuente_documento || '').trim()
        && String(fila.inercia_fuente_cita || '').trim());
}

/** Marca de los anexos del CIFO que son la carta del fabricante sobre la inercia. */
export const ORIGEN_CARTA_INERCIA = 'inercia_fabricante';

/** Nombre del fichero de la carta en la carpeta del expediente (uno por modelo). */
export function nombreCartaInercia(numero, fila) {
    const marca = String(fila?.marca || 'FABRICANTE').toUpperCase().replace(/[\\/:*?"<>|]/g, '-').trim();
    return `${numero} - CARTA ${marca} INERCIA (catálogo ${fila?.id}).pdf`;
}

/**
 * ¿Este anexo extra del CIFO va en el PDF? Todos sí, salvo la carta del fabricante
 * sobre la inercia, que acompaña a un CIFO FM del MISMO equipo, con depósito o sin
 * él (Fran, 05/12/2026); si se cambia de modelo, se queda fuera sin borrarla.
 */
export function anexoInerciaVigente(extra, inst = {}, numero = '') {
    if (!extra || extra.origen !== ORIGEN_CARTA_INERCIA) return true;
    if (!aplicaInerciaFm(numero)) return false;
    return idsCatalogoInercia(inst).some(id => id != null && String(id) === String(extra.aerotermia_id));
}

/**
 * El desglose del volumen de agua de la instalación (Fran, 05/12/2026): campos
 * NUMÉRICOS planos de `instalacion` (normalizeData pasa a mayúsculas el texto). El
 * depósito, si lo hay, se suma aparte (`inercia_deposito_litros`).
 */
export const DESGLOSE_INERCIA = [
    { key: 'inercia_radiadores_litros', label: 'Radiadores', cantidadKey: 'inercia_radiadores_ud', unidad: 'ud.' },
    { key: 'inercia_suelo_litros', label: 'Suelo radiante', cantidadKey: 'inercia_suelo_m2', unidad: 'm²' },
    { key: 'inercia_tuberias_litros', label: 'Tuberías de distribución' },
    { key: 'inercia_unidad_litros', label: 'Unidad interior / hidrokit' },
];

/** Suma del desglose (sin depósito) y sus componentes presentes. */
export function desgloseInercia(inst = {}) {
    const partes = [];
    for (const d of DESGLOSE_INERCIA) {
        const litros = num(inst?.[d.key]);
        if (!litros) continue;
        const cantidad = d.cantidadKey ? num(inst?.[d.cantidadKey]) : null;
        partes.push({ key: d.key, label: d.label, litros, cantidad, unidad: d.unidad || null });
    }
    return partes;
}

const buscar = (catalogo, id) => {
    if (!catalogo || id == null) return null;
    if (catalogo instanceof Map) return catalogo.get(id) || catalogo.get(String(id)) || catalogo.get(Number(id)) || null;
    if (Array.isArray(catalogo)) return catalogo.find(f => f && String(f.id) === String(id)) || null;
    return catalogo[id] || catalogo[String(id)] || null;
};

const nombreModelo = (fila, u) => fila?.modelo_comercial || fila?.modelo_conjunto || u?.modelo || u?.modelo_conjunto || 'el equipo';

/**
 * Lo que imprime el CIFO y lo que se pide en Instalación.
 * Devuelve { modo, generico, declarado, litros, depositoLitros, minTotal, potenciaKw,
 *            unidades, especifico, fuentes[], exigeDeposito, …Str, falta[], avisos[] }.
 *   · `generico`: no se sabe si lleva depósito → el CIFO no lo dice (05/12/2026).
 *   · `declarado`: hay litros de la obra; sin ellos, el CIFO certifica «igual o superior
 *     al mínimo del fabricante» y lo firma el instalador (05/12/2026).
 */
export function inerciaFm(inst = {}, catalogo = null) {
    const potenciaKw = potenciaTotal(inst?.aerotermia_cal || {}) || num(inst?.potencia_bomba) || null;
    const unidadesArr = getUnidades(inst?.aerotermia_cal || {});
    const unidades = Math.max(1, unidadesArr.length);

    const falta = [];
    const avisos = [];

    // El mínimo del fabricante, unidad a unidad, desde el catálogo.
    const fuentes = [];
    let minTotal = 0;
    let acreditado = unidadesArr.length > 0;
    let exigeDeposito = false;
    for (const u of unidadesArr) {
        const fila = buscar(catalogo, u?.aerotermia_db_id);
        if (!inerciaAcreditada(fila)) {
            acreditado = false;
            falta.push(`Volumen mínimo de agua del fabricante de ${nombreModelo(fila, u)}, con su documento y su cita — en el catálogo de aerotermia (inercia, vía FM)`);
            continue;
        }
        const min = num0(fila.inercia_min_litros);
        const porUnidad = unidades > 1 ? (num(fila.inercia_min_cascada_litros) ?? min) : min;
        minTotal += porUnidad;
        if (fila.inercia_exige_deposito) exigeDeposito = true;
        if (!fuentes.some(f => String(f.id) === String(fila.id))) {
            fuentes.push({
                id: fila.id, modelo: nombreModelo(fila, u), marca: fila.marca || null, min, porUnidad,
                sinMinimo: min === 0,
                cascada: num(fila.inercia_min_cascada_litros),
                documento: String(fila.inercia_fuente_documento).trim(),
                pagina: String(fila.inercia_fuente_pagina || '').trim() || null,
                cita: String(fila.inercia_fuente_cita).trim(),
                url: String(fila.inercia_fuente_url || '').trim() || null,
                carta: String(fila.inercia_carta || '').trim() || null,
                exigeDeposito: !!fila.inercia_exige_deposito,
            });
        }
    }
    if (!unidadesArr.length) falta.push('Modelo de la bomba de calor (del catálogo) — en Instalación');
    if (!acreditado) minTotal = null;
    // Ningún modelo fija un mínimo (todos en 0, p. ej. la carta de Panasonic).
    const sinMinimo = acreditado && minTotal === 0;
    // Las cartas del fabricante acompañan SIEMPRE al CIFO, con depósito o sin él (05/12/2026).
    const cartas = fuentes.filter(f => f.carta);

    // El caso: el declarado en Instalación y, si no se declaró, se deduce de lo que hay
    // (una capacidad de depósito tecleada, o un fabricante que lo exige). Si no se puede
    // deducir, el CIFO se redacta sin decir si lleva depósito (`generico`).
    const m = String(inst?.inercia_modo || '').toLowerCase();
    const modoDeclarado = m === 'deposito' || m === 'sin_deposito' ? m : null;
    const depTecleado = num(inst?.inercia_deposito_litros);
    const modo = modoDeclarado ?? ((depTecleado || exigeDeposito) ? 'deposito' : null);
    const depositoLitros = modo === 'deposito' ? depTecleado : null;
    // El desglose (radiadores, suelo, tuberías, unidad) y, con depósito, el depósito.
    const partes = desgloseInercia(inst);
    const desglose = partes.length && depositoLitros
        ? [...partes, { key: 'inercia_deposito_litros', label: 'Depósito de inercia', litros: depositoLitros, cantidad: null, unidad: null }]
        : partes;
    const sumaDesglose = desglose.length ? Math.round(desglose.reduce((s, p) => s + p.litros, 0) * 10) / 10 : null;
    const litrosTecleados = num(inst?.inercia_litros);
    // Con desglose, el total es su suma; sin él, lo tecleado; sin nada, null (no para).
    const litros = litrosTecleados ?? sumaDesglose;
    const especifico = litros && potenciaKw ? Math.round((litros / potenciaKw) * 10) / 10 : null;

    if (!potenciaKw) falta.push('Potencia nominal de la bomba de calor (para el volumen específico de la inercia)');
    if (modo === 'deposito' && depositoLitros && litros && depositoLitros > litros) {
        falta.push(`El depósito de inercia (${es(depositoLitros)} L) no puede ser mayor que el volumen de agua total (${es(litros)} L) — en Instalación`);
    }
    if (modo === 'sin_deposito' && exigeDeposito) {
        falta.push('El fabricante EXIGE depósito de inercia: la instalación no puede certificarse «sin depósito» — en Instalación');
    }
    // Lo que el instalador certifica tiene que cumplirse SIEMPRE: si lo tecleado lo
    // contradice, no se genera (sin teclear nada, se certifica el mínimo y punto).
    if (litros && minTotal && litros < minTotal) {
        falta.push(`El volumen de agua de la instalación (${es(litros)} L) es MENOR que el mínimo del fabricante (${es(minTotal)} L): el certificado afirmaría algo que no se cumple. Corrígelo o deja el volumen vacío: el instalador certifica que cumple el mínimo — en Instalación`);
    }
    // El total y su desglose tienen que decir lo mismo: el certificado imprime los dos.
    if (litrosTecleados && sumaDesglose && Math.abs(litrosTecleados - sumaDesglose) > 0.5) {
        falta.push(`El volumen de agua total (${es(litrosTecleados)} L) no coincide con la suma de su desglose (${es(sumaDesglose, sumaDesglose % 1 ? 1 : 0)} L) — en Instalación`);
    }
    // Lo que no para: se dice, para quien quiera afinarlo, sin pedírselo a nadie.
    if (!litros) {
        avisos.push(sinMinimo
            ? 'Volumen de agua sin teclear (opcional): el fabricante no fija mínimo y el CIFO lo certifica así, con su carta; no hace falta pedírselo al instalador'
            : 'Volumen de agua sin teclear (opcional): el CIFO certifica que la instalación cumple el mínimo del fabricante y lo firma el instalador; no hace falta pedírselo');
    } else if (!partes.length) {
        avisos.push('Sin desglose del volumen de agua (radiadores, suelo radiante, tuberías…): el certificado solo dirá el total; con el desglose la justificación es más sólida — en Instalación');
    }
    if (modo === 'deposito' && !depositoLitros) {
        avisos.push(modoDeclarado
            ? 'Depósito de inercia sin su capacidad (opcional): el CIFO dirá que lo lleva, sin los litros'
            : 'El fabricante exige depósito de inercia: el CIFO certifica que la instalación lo lleva');
    }

    const litrosFmt = (n) => es(n, n % 1 ? 1 : 0);
    const desgloseStr = desglose.length
        ? desglose.map(p => `${p.label.toLowerCase()}${p.cantidad ? ` (${litrosFmt(p.cantidad)} ${p.unidad})` : ''} ${litrosFmt(p.litros)} L`).join(' + ')
            + (desglose.length > 1 ? ` = ${litrosFmt(sumaDesglose)} L` : '')
        : null;

    // Sin litros de la obra, lo que se certifica es el mínimo del fabricante.
    const litrosStr = litros
        ? `${es(litros)} litros`
        : (minTotal ? `Igual o superior a ${es(minTotal)} litros (mínimo del fabricante)`
            : (sinMinimo ? 'Suficiente: el fabricante no fija mínimo' : '—'));
    const especificoStr = especifico
        ? `${es(especifico, 1)} l/kW`
        : (minTotal && potenciaKw ? `≥ ${es(Math.round((minTotal / potenciaKw) * 10) / 10, 1)} l/kW`
            : (sinMinimo ? 'No aplica: el fabricante no fija mínimo' : '—'));

    return {
        modo, generico: !modo, declarado: !!litros,
        litros, depositoLitros, minTotal, potenciaKw, unidades, especifico, fuentes, exigeDeposito,
        acreditado: acreditado && unidadesArr.length > 0, sinMinimo, cartas,
        desglose, sumaDesglose, desgloseStr,
        litrosStr,
        depositoStr: depositoLitros ? `${es(depositoLitros)} litros` : null,
        potenciaStr: potenciaKw ? `${es(potenciaKw, potenciaKw % 1 ? 1 : 0)} kW${unidades > 1 ? ` (${unidades} unidades en cascada)` : ''}` : '—',
        especificoStr,
        minStr: minTotal ? `${es(minTotal)} litros` : null,
        minTexto: minTotal ? `${es(minTotal)} litros` : (sinMinimo ? 'No lo fija: no exige depósito' : null),
        falta,
        avisos,
    };
}
