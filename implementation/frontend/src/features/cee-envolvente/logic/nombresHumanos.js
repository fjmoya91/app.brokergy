// ─────────────────────────────────────────────────────────────────────────────
// NOMBRES DE PERSONA para la vista sencilla de la envolvente (puro, sin React).
//
// REGLA — en pantalla, nombres de persona; el código, en pequeño
// (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md):
//   «Fachada norte», «Fachada norte 2» si hay dos en esa planta, «Medianera
//   este», «Pared a local sur»; huecos «Ventana 3» (= V3), «Puerta 1» (= P1).
// El nombre que ESCRIBIÓ una persona se respeta tal cual. El código (FBN2, V3)
// NO cambia —es el que va al `.cex` y enlaza los puentes térmicos—: esto solo
// decide cómo se LEE en pantalla.
// ─────────────────────────────────────────────────────────────────────────────

import { esNombrePropio, nombreDe, rumboDe } from './senalado.js';
import { tipoDe } from './tiposPared.js';

//: El rumbo en palabras, en minúscula porque va detrás del tipo.
export const RUMBO_EN_PALABRAS = {
    N: 'norte', NE: 'noreste', E: 'este', SE: 'sureste',
    S: 'sur', SO: 'suroeste', O: 'oeste', NO: 'noroeste',
};

//: Cómo se llama cada tipo de pared dicho por una persona.
export const TIPO_EN_PALABRAS = {
    FACHADA: 'Fachada',
    MEDIANERA: 'Medianera',
    PARTICION_VERTICAL: 'Pared a local',
};

/** «Fachada norte» sin número: el tipo y hacia dónde da. */
export function nombreBasePared(m) {
    const tipo = TIPO_EN_PALABRAS[tipoDe(m)] || 'Pared';
    const rumbo = RUMBO_EN_PALABRAS[String(rumboDe(m) || '').toUpperCase()];
    return rumbo ? `${tipo} ${rumbo}` : tipo;
}

/**
 * Los nombres de persona de TODAS las paredes, de una vez (id → nombre).
 * Numera dentro de cada planta: la primera «Fachada norte», la segunda
 * «Fachada norte 2», en el orden en que vienen (el del motor). Las que tienen
 * nombre propio no cuentan para la numeración.
 */
export function nombresHumanosParedes(muros = []) {
    const out = new Map();
    const vistos = new Map();
    for (const m of muros) {
        if (!m?.id) continue;
        if (esNombrePropio(m)) { out.set(m.id, nombreDe(m)); continue; }
        const base = nombreBasePared(m);
        const clave = `${m.planta ?? ''}|${base}`;
        const n = (vistos.get(clave) || 0) + 1;
        vistos.set(clave, n);
        out.set(m.id, n === 1 ? base : `${base} ${n}`);
    }
    return out;
}

/** Nombre de persona de una pared suelta, dentro de su conjunto. */
export function nombreHumanoPared(m, muros = []) {
    if (!m) return '';
    return nombresHumanosParedes(muros.length ? muros : [m]).get(m.id) || nombreDe(m);
}

const LETRA_HUECO = { V: 'Ventana', P: 'Puerta', L: 'Lucernario' };

/**
 * «V3» → «Ventana 3»; «P1» → «Puerta 1»; «L2» → «Lucernario 2». Lo que una
 * persona escribió (no casa con letra + número) se deja tal cual. El sufijo de
 * la reforma (« - CAMBIA») se conserva en palabras: «Ventana 3 (se cambia)».
 */
export function nombreHumanoHueco(h) {
    const crudo = String(typeof h === 'string' ? h : (h?.nombre || '')).trim();
    const cambia = typeof h === 'object' && !!h?.cambia;
    const m = /^([VPL])(\d+)(\s*-\s*CAMBIA)?$/i.exec(crudo);
    if (!m) return crudo;
    const base = `${LETRA_HUECO[m[1].toUpperCase()]} ${Number(m[2])}`;
    return cambia || m[3] ? `${base} (se cambia)` : base;
}

// ─── Las FRASES del asistente, con nombres de persona (2026-11-30) ────────────
//
// Claude contesta con los códigos («La FBE1 tiene dos ventanas más.»), que son
// los que viajan y los que valida el navegador. La vista sencilla, AL PINTAR,
// los cambia por su nombre de persona («La fachada este tiene dos ventanas
// más.»). Solo al pintar: lo que va a Claude y la vista completa no cambian.

/**
 * El diccionario código → nombre de persona de un plano: las paredes cuyo
 * nombre de persona es otro que su código, y los códigos de hueco que existen
 * (en el plano o en lo que se acaba de proponer: `extraHuecos`).
 */
export function diccionarioNombres(muros = {}, nombres = null, extraHuecos = []) {
    const lista = Array.isArray(muros) ? muros : Object.values(muros || {});
    const alias = nombres instanceof Map ? nombres : nombresHumanosParedes(lista);
    const paredes = new Map();
    const huecos = new Set();
    for (const m of lista) {
        const code = nombreDe(m);
        const humano = alias.get(m?.id);
        if (code && humano && humano !== code && !esNombrePropio(m)) paredes.set(code, humano);
        for (const h of m?.huecos || []) if (h?.nombre) huecos.add(String(h.nombre).trim().toUpperCase());
    }
    for (const c of extraHuecos || []) if (c) huecos.add(String(c).trim().toUpperCase());
    return { paredes, huecos };
}

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const LETRA = '\\p{L}\\p{N}_';
const ABRE_FRASE = /(^|[.!?¿¡]\s*|\n\s*)$/;

/**
 * Cambia en `texto` cada código de pared o de hueco que EXISTA (`dic`, de
 * `diccionarioNombres`) por su nombre de persona. Palabras enteras («V1» no
 * toca «V11»); en mitad de la frase, en minúscula, y con mayúscula si la abre;
 * el artículo se ajusta al nombre: «la FBE1» → «la fachada este», «el V3» →
 * «la ventana 3», «del P1» → «de la puerta 1».
 */
export function textoConNombres(texto, dic) {
    const t = String(texto ?? '');
    if (!t || !dic) return t;
    const paredes = dic.paredes || new Map();
    const huecos = dic.huecos || new Set();
    const codigos = [...paredes.keys()].sort((a, b) => b.length - a.length).map(esc);
    const alt = [...codigos, '[VPL]\\d+'].join('|');
    const re = new RegExp(`(^|[^${LETRA}])(?:(la|el|del|al)\\s+)?(${alt})(?![${LETRA}])`, 'giu');
    return t.replace(re, (todo, pre, art, code, offset) => {
        let nombre = paredes.get(code);
        if (!nombre) {
            const hueco = /^[VPL]\d+$/i.test(code) && huecos.has(code.toUpperCase());
            if (!hueco || code !== code.toUpperCase()) return todo;
            nombre = nombreHumanoHueco(code.toUpperCase());
        }
        const masculino = /^Lucernario/i.test(nombre);
        let salida = nombre.charAt(0).toLowerCase() + nombre.slice(1);
        if (art) {
            const a = art.toLowerCase();
            const nuevo = a === 'del' || a === 'de' ? (masculino ? 'del' : 'de la')
                : a === 'al' ? (masculino ? 'al' : 'a la')
                : (masculino ? 'el' : 'la');
            salida = `${nuevo} ${salida}`;
        }
        const antes = t.slice(0, offset) + pre;
        if (ABRE_FRASE.test(antes)) salida = salida.charAt(0).toUpperCase() + salida.slice(1);
        return `${pre}${salida}`;
    });
}

/** Las medidas con coma decimal y el «×» con aire: «1.30×1.30 m» → «1,30 × 1,30 m». */
export function conComaDecimal(texto) {
    return String(texto ?? '')
        .replace(/(\d)\.(\d)/g, '$1,$2')
        .replace(/(\d)\s*×\s*(\d)/g, '$1 × $2');
}

/**
 * Los códigos que trae un paso y que su versión de persona ya no dice, para
 * enseñarlos en pequeño al final: «V11 · FBE1».
 */
export function codigosQueSeFueron(texto, persona) {
    const dicho = new Set((String(persona ?? '').match(/[\p{L}\p{N}_]+/gu) || []));
    const out = [];
    for (const c of String(texto ?? '').match(/\b[A-Z][A-Z0-9]*\d[A-Z0-9]*\b/g) || []) {
        if (!dicho.has(c) && !out.includes(c)) out.push(c);
    }
    return out;
}

/** El código que va al `.cex`, para enseñarlo en pequeño junto al nombre. */
export function codigoDe(m) { return nombreDe(m); }

/**
 * El nombre de una PLANTA como se dice: «PLANTA BAJA» → «Planta baja»,
 * «PLANTA 1» → «Planta 1». Catastro y el motor las escriben en mayúsculas.
 */
export function nombreHumanoPlanta(p) {
    const crudo = String(typeof p === 'string' ? p : (p?.nombre || p?.id || '')).trim();
    if (!crudo) return '';
    const minus = crudo.toLowerCase();
    return minus.charAt(0).toUpperCase() + minus.slice(1);
}
