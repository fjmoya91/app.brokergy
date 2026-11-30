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
//   1. Por debajo de `ANCHO_MINIMO` px, SIEMPRE la completa.
//   2. Lo elegido con el CONMUTADOR en esta pestaña (`elegirVista`).
//   3. `?vista=nueva` o `?vista=completa` en la dirección.
//   4. Lo elegido con el conmutador otro día en este navegador (`localStorage`).
//   5. Por defecto: la SENCILLA en `origen=ext` (certificadores externos, app
//      cee.brokergy.es); la COMPLETA en los demás (CAE, CEE directos y
//      oportunidad: el equipo interno).
// El parámetro de la URL manda sobre lo recordado pero no sobre lo que se pulsa
// AHORA: al pulsar el conmutador la dirección se corrige (sin recargar) para que
// un F5 no lo deshaga.
//
// El cambio es AL INSTANTE y sin recargar: la ventana (`EnvolventeVentana`)
// mantiene `EnvolventeView` montado en el mismo sitio en las dos vistas.
// ─────────────────────────────────────────────────────────────────────────────

import { useSyncExternalStore } from 'react';

//: Ancho mínimo de la ventana para la vista sencilla (px).
export const ANCHO_MINIMO = 1024;

//: Dónde se recuerda la vista elegida con el conmutador (por navegador).
export const CLAVE_VISTA = 'envolvente.vista';

const VISTAS = ['nueva', 'completa'];
const valida = (v) => (VISTAS.includes(v) ? v : null);

/** La vista si nadie ha dicho nada: la sencilla para el certificador externo. */
export function vistaPorDefecto(origen) {
    return origen === 'ext' ? 'nueva' : 'completa';
}

/**
 * La decisión, PURA (`test_vista_envolvente.mjs`). `ancho` en px (null = no se
 * sabe: basta); `elegida` = el conmutador en esta pestaña; `pedida` = `?vista=`;
 * `recordada` = `localStorage`. Devuelve 'nueva' | 'completa'.
 */
export function decidirVista({ origen = null, pedida = null, recordada = null,
                               elegida = null, ancho = null } = {}) {
    if (ancho != null && ancho < ANCHO_MINIMO) return 'completa';
    return valida(elegida) || valida(pedida) || valida(recordada) || vistaPorDefecto(origen);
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

const CONSULTA = `(min-width: ${ANCHO_MINIMO}px)`;

function suscribir(aviso) {
    oyentes.add(aviso);
    const mq = globalThis.matchMedia?.(CONSULTA);
    mq?.addEventListener?.('change', aviso);
    return () => {
        oyentes.delete(aviso);
        mq?.removeEventListener?.('change', aviso);
    };
}

function anchoBasta() {
    const mq = globalThis.matchMedia?.(CONSULTA);
    return mq ? mq.matches : true;
}

function vistaAhora() {
    return decidirVista({ ...URL_INICIAL, recordada, elegida,
                          ancho: anchoBasta() ? null : 0 });
}

/** 'nueva' | 'completa'. Se re-evalúa sola al pulsar el conmutador o cruzar los 1024 px. */
export function useVista() {
    return useSyncExternalStore(suscribir, vistaAhora, () => vistaAhora());
}

/** ¿Se pinta la vista sencilla? */
export function useVistaSencilla() {
    return useVista() === 'nueva';
}

/** ¿Cabe la sencilla? (para no ofrecer el conmutador donde no haría nada). */
export function useAnchoBasta() {
    return useSyncExternalStore(suscribir, anchoBasta, () => true);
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
