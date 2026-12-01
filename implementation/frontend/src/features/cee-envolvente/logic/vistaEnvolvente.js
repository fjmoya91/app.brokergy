// ─────────────────────────────────────────────────────────────────────────────
// QUÉ VISTA de la envolvente se pinta: la completa de siempre o la SENCILLA.
//
// REGLA — se decide AQUÍ y en ningún otro sitio
// (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md). Son dos
// pintados del MISMO estado (`EnvolventeView` sigue siendo su único dueño), así
// que lo único que cambia de una a otra es lo que devuelve `useVistaSencilla()`.
//
// Desde el 30/11/2026 (Fran: «sacarla al mercado para los certificadores»), en
// este orden, manda lo primero que diga algo (`decidirVista`, pura):
//   1. Lo elegido con el CONMUTADOR en esta pestaña (`elegirVista`).
//   2. `?vista=nueva` o `?vista=completa` en la dirección.
//   3. Lo elegido con el conmutador otro día en este navegador (`localStorage`).
//   4. Por defecto: por debajo de `ANCHO_MINIMO` px (tableta y móvil) la
//      SENCILLA para TODOS —la completa es inmanejable con el dedo—; a partir
//      de ahí, la SENCILLA en `origen=ext` (certificadores externos, app
//      cee.brokergy.es) y la COMPLETA en los demás (CAE, CEE directos y
//      oportunidad: el equipo interno).
// Hasta el 30/11/2026 (tarde) por debajo de 1024 px se forzaba la COMPLETA; ya
// no: la sencilla se pinta de 360 px en adelante (`tamanoSencilla`) y el
// conmutador a la completa sigue ahí para quien la quiera.
// El parámetro de la URL manda sobre lo recordado pero no sobre lo que se pulsa
// AHORA: al pulsar el conmutador la dirección se corrige (sin recargar) para que
// un F5 no lo deshaga.
//
// El cambio es AL INSTANTE y sin recargar: la ventana (`EnvolventeVentana`)
// mantiene `EnvolventeView` montado en el mismo sitio en las dos vistas.
// ─────────────────────────────────────────────────────────────────────────────

import { useSyncExternalStore } from 'react';

//: Por debajo de este ancho (px) la vista por defecto es la SENCILLA para todos,
//: y la sencilla se pinta COMPACTA (tableta: panel abajo, carril en iconos).
export const ANCHO_MINIMO = 1024;
//: Por debajo de este, MÓVIL: plano a pantalla completa, herramientas abajo,
//: secciones en una hoja y botones de 44 px.
export const ANCHO_MOVIL = 768;

//: Dónde se recuerda la vista elegida con el conmutador (por navegador).
export const CLAVE_VISTA = 'envolvente.vista';

const VISTAS = ['nueva', 'completa'];
const valida = (v) => (VISTAS.includes(v) ? v : null);

/**
 * La vista si nadie ha dicho nada: por debajo de 1024 px la sencilla para todos;
 * a partir de ahí, la sencilla para el certificador externo. `ancho` null = no
 * se sabe (se toma por ancho de escritorio).
 */
export function vistaPorDefecto(origen, ancho = null) {
    if (ancho != null && ancho < ANCHO_MINIMO) return 'nueva';
    return origen === 'ext' ? 'nueva' : 'completa';
}

/**
 * La decisión, PURA (`test_vista_envolvente.mjs`). `ancho` en px (null = no se
 * sabe: de escritorio); `elegida` = el conmutador en esta pestaña; `pedida` =
 * `?vista=`; `recordada` = `localStorage`. Devuelve 'nueva' | 'completa'.
 */
export function decidirVista({ origen = null, pedida = null, recordada = null,
                               elegida = null, ancho = null } = {}) {
    return valida(elegida) || valida(pedida) || valida(recordada) || vistaPorDefecto(origen, ancho);
}

/**
 * Cómo se pinta la SENCILLA según el ancho, PURA: 'movil' (< 768) ·
 * 'tableta' (768–1023) · 'escritorio' (≥ 1024, o sin saberlo).
 */
export function tamanoSencilla(ancho = null) {
    if (ancho == null) return 'escritorio';
    if (ancho < ANCHO_MOVIL) return 'movil';
    if (ancho < ANCHO_MINIMO) return 'tableta';
    return 'escritorio';
}

//: Lo que dice la URL, leído UNA vez al cargar el módulo (como `?origen=` en
//: apiEnvolvente.js; en la app de certificadores el módulo se carga en diferido,
//: con `?origen=ext` ya puesto).
const URL_INICIAL = (() => {
    try {
        const q = new URLSearchParams(globalThis.location?.search || '');
        return { origen: q.get('origen') || null, pedida: valida(q.get('vista')) };
    } catch {
        return { origen: null, pedida: null };
    }
})();

function leerRecordada() {
    try { return valida(globalThis.localStorage?.getItem(CLAVE_VISTA)); } catch { return null; }
}

let recordada = leerRecordada();
let elegida = null;
const oyentes = new Set();

/**
 * El CONMUTADOR: cambia de vista al momento, lo recuerda en este navegador y
 * corrige `?vista=` en la dirección si la llevaba (sin recargar).
 */
export function elegirVista(v) {
    const vista = valida(v);
    if (!vista) return;
    elegida = vista;
    recordada = vista;
    try { globalThis.localStorage?.setItem(CLAVE_VISTA, vista); } catch { /* modo privado */ }
    try {
        const u = new URL(globalThis.location.href);
        if (u.searchParams.has('vista')) {
            u.searchParams.set('vista', vista);
            globalThis.history.replaceState(globalThis.history.state, '', `${u.pathname}${u.search}${u.hash}`);
        }
    } catch { /* sin History API: vale para esta pestaña */ }
    oyentes.forEach(f => f());
}

//: Los dos cortes, por `matchMedia` (no por `resize`: solo avisa al cruzarlos).
const CONSULTA = `(min-width: ${ANCHO_MINIMO}px)`;
const CONSULTA_MOVIL = `(min-width: ${ANCHO_MOVIL}px)`;

function suscribir(aviso) {
    oyentes.add(aviso);
    const mqs = [CONSULTA, CONSULTA_MOVIL].map(c => globalThis.matchMedia?.(c)).filter(Boolean);
    mqs.forEach(mq => mq.addEventListener?.('change', aviso));
    return () => {
        oyentes.delete(aviso);
        mqs.forEach(mq => mq.removeEventListener?.('change', aviso));
    };
}

const cumple = (c) => {
    const mq = globalThis.matchMedia?.(c);
    return mq ? mq.matches : true;
};

//: Un ancho REPRESENTATIVO del tramo en el que está la ventana: lo único que
//: importa es de qué lado de cada corte cae (y así el valor es estable).
function anchoAhora() {
    if (cumple(CONSULTA)) return null;
    return cumple(CONSULTA_MOVIL) ? ANCHO_MOVIL : 0;
}

function vistaAhora() {
    return decidirVista({ ...URL_INICIAL, recordada, elegida, ancho: anchoAhora() });
}

/** 'nueva' | 'completa'. Se re-evalúa sola al pulsar el conmutador o cruzar los 1024 px. */
export function useVista() {
    return useSyncExternalStore(suscribir, vistaAhora, () => vistaAhora());
}

/** ¿Se pinta la vista sencilla? */
export function useVistaSencilla() {
    return useVista() === 'nueva';
}

/** 'movil' | 'tableta' | 'escritorio': cómo se pinta la sencilla ahora. */
export function useTamanoSencilla() {
    return useSyncExternalStore(suscribir, () => tamanoSencilla(anchoAhora()), () => 'escritorio');
}

/**
 * El título de la pestaña en la vista sencilla: «{dirección corta} · Certificado».
 * La dirección corta es la calle sin código postal ni municipio, en minúsculas
 * con mayúscula inicial («CL SAN LUIS 44 13610 CAMPO…» → «Cl San Luis 44»).
 */
export function tituloPestana(calle, numero) {
    let c = String(calle || '').trim();
    if (c) {
        c = c.split(/\s\d{5}\b/)[0].split(',')[0].trim();
        c = c.toLowerCase().replace(/(^|\s)(\p{L})/gu, (m, sp, l) => sp + l.toUpperCase())
            .replace(/\s(De|Del|La|Las|Los|El|Y)(?=\s)/g, (m) => m.toLowerCase());
        if (c.length > 40) c = `${c.slice(0, 39).trim()}…`;
    }
    const sitio = c || String(numero || '').trim();
    return sitio ? `${sitio} · Certificado` : 'Certificado';
}
