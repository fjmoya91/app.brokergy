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
// En Instalación se elige el caso (`instalacion.inercia_modo`) y se teclean los
// litros de la obra (`inercia_litros`, y `inercia_deposito_litros` si lo hay).
// Sin el dato acreditado de CADA modelo, sin el caso o con Y < X, el CIFO FM NO se
// genera: todo eso va a `falta`, que es lo que para la puerta de «Generar».
//
// LA CARTA DEL FABRICANTE (Fran, 01/12/2026)
// Hay marcas que no dan un volumen mínimo, sino una carta: Panasonic declara que en
// sus Aquarea K, L, M y N no es condición necesaria ningún depósito de inercia. En el
// catálogo eso es `inercia_min_litros = 0` («no fija mínimo»), con la cita de la carta
// y la carta en `inercia_carta`. Cuando la obra va SIN depósito, la carta ACOMPAÑA al
// CIFO FM como anexo (`cifo_extra_annexes` con `origen: 'inercia_fabricante'`; ver
// `anexoInerciaVigente`): con depósito, o si se cambia de equipo, deja de anexarse.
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
 * sobre la inercia, que solo acompaña a un CIFO FM SIN depósito y del MISMO equipo
 * (si se pasa a «con depósito» o se cambia de modelo, se queda fuera sin borrarla).
 */
export function anexoInerciaVigente(extra, inst = {}, numero = '') {
    if (!extra || extra.origen !== ORIGEN_CARTA_INERCIA) return true;
    if (!aplicaInerciaFm(numero)) return false;
    if (String(inst?.inercia_modo || '').toLowerCase() !== 'sin_deposito') return false;
    return idsCatalogoInercia(inst).some(id => id != null && String(id) === String(extra.aerotermia_id));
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
 * Devuelve { modo, litros, depositoLitros, minTotal, potenciaKw, unidades, especifico,
 *            fuentes[], exigeDeposito, …Str, falta[], avisos[] }.
 */
export function inerciaFm(inst = {}, catalogo = null) {
    const m = String(inst?.inercia_modo || '').toLowerCase();
    const modo = m === 'deposito' || m === 'sin_deposito' ? m : null;
    const litros = num(inst?.inercia_litros);
    const depositoLitros = modo === 'deposito' ? num(inst?.inercia_deposito_litros) : null;
    const potenciaKw = potenciaTotal(inst?.aerotermia_cal || {}) || num(inst?.potencia_bomba) || null;
    const unidadesArr = getUnidades(inst?.aerotermia_cal || {});
    const unidades = Math.max(1, unidadesArr.length);
    const especifico = litros && potenciaKw ? Math.round((litros / potenciaKw) * 10) / 10 : null;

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
    // Las cartas del fabricante que acompañan al CIFO cuando va SIN depósito.
    const cartas = modo === 'sin_deposito' ? fuentes.filter(f => f.carta) : [];

    if (!modo) falta.push('Inercia (vía FM): si la instalación lleva depósito de inercia o no — en Instalación');
    if (!litros) falta.push('Volumen de agua total de la instalación (inercia, vía FM) — en Instalación');
    if (!potenciaKw) falta.push('Potencia nominal de la bomba de calor (para el volumen específico de la inercia)');
    if (modo === 'deposito' && !depositoLitros) falta.push('Capacidad del depósito de inercia (litros) — en Instalación');
    if (modo === 'deposito' && depositoLitros && litros && depositoLitros > litros) {
        falta.push(`El depósito de inercia (${es(depositoLitros)} L) no puede ser mayor que el volumen de agua total (${es(litros)} L) — en Instalación`);
    }
    if (modo === 'sin_deposito' && exigeDeposito) {
        falta.push('El fabricante EXIGE depósito de inercia: la instalación no puede certificarse «sin depósito» — en Instalación');
    }
    // Lo que el instalador certifica tiene que cumplirse SIEMPRE: si no, no se genera.
    if (litros && minTotal && litros < minTotal) {
        falta.push(`El volumen de agua de la instalación (${es(litros)} L) es MENOR que el mínimo del fabricante (${es(minTotal)} L): el certificado afirmaría algo que no se cumple`);
    }

    return {
        modo, litros, depositoLitros, minTotal, potenciaKw, unidades, especifico, fuentes, exigeDeposito,
        acreditado: acreditado && unidadesArr.length > 0, sinMinimo, cartas,
        litrosStr: litros ? `${es(litros)} litros` : '—',
        depositoStr: depositoLitros ? `${es(depositoLitros)} litros` : null,
        potenciaStr: potenciaKw ? `${es(potenciaKw, potenciaKw % 1 ? 1 : 0)} kW${unidades > 1 ? ` (${unidades} unidades en cascada)` : ''}` : '—',
        especificoStr: especifico ? `${es(especifico, 1)} l/kW` : '—',
        minStr: minTotal ? `${es(minTotal)} litros` : null,
        minTexto: minTotal ? `${es(minTotal)} litros` : (sinMinimo ? 'No lo fija: no exige depósito' : null),
        falta,
        avisos,
    };
}
