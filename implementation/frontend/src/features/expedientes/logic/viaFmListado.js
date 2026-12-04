// La columna y el filtro «Vía FM» del listado de expedientes (regla 267): qué
// expedientes son SUSCEPTIBLES de pasar a la vía del factor multiplicador antes de que
// el cliente conteste, cuáles ya lo son y por qué los demás no. Solo ADMIN (regla 260).
//
// El cálculo es el del cribado del servidor (backend/services/viaFmCribado.js, el mismo
// que `scripts/fm_formularios.mjs cribado`), que llega por
// `GET /api/expedientes/via-fm/susceptibles` como `{ por_id: { id: { c, t, vig, pru, gana } } }`.
// «Ya es FM» se sabe por el NÚMERO, sin esperar a ese cálculo: al aceptar, el expediente
// cambia de serie (26RES060_N → 26RES060FM_M) y eso es lo que manda.

export const esNumeroFm = (num) => /^\d{2}(RES060|RES080|RES093)FM_\d+$/i.test(String(num || '').trim());

// En el orden del desplegable. `tono` pinta la etiqueta.
export const CATEGORIAS_VIA_FM = [
    { c: 'ya_fm', etiqueta: 'Ya es FM', tono: 'brand' },
    { c: 'susceptible', etiqueta: 'Susceptible', tono: 'verde' },
    { c: 'formulario', etiqueta: 'Con formulario', tono: 'cian' },
    { c: 'falta_alta', etiqueta: 'ACS sin alta', tono: 'ambar' },
    { c: 'bloquea', etiqueta: 'Bloqueado', tono: 'ambar' },
    { c: 'no_gana', etiqueta: 'No gana', tono: 'gris' },
    { c: 'sin_acs', etiqueta: 'Sin ACS', tono: 'gris' },
    { c: 'no_aplica', etiqueta: 'No aplica', tono: 'gris' },
];
export const CATEGORIA_VIA_FM = Object.fromEntries(CATEGORIAS_VIA_FM.map((x) => [x.c, x]));

// Opciones del filtro que juntan varias categorías.
export const GRUPOS_VIA_FM = {
    CANDIDATOS: { etiqueta: 'Susceptibles + con formulario', cs: ['susceptible', 'formulario'] },
    FM_O_SUSCEPTIBLE: { etiqueta: 'Ya FM o susceptibles', cs: ['ya_fm', 'susceptible', 'formulario'] },
};

/**
 * La categoría de un expediente: { c, t, vig, pru, gana } o null si aún no se sabe.
 * `datos` es la respuesta de /via-fm/susceptibles (o null mientras llega). Un expediente
 * que el cribado no mira (otra ficha, anterior al 01/03/2026) es «no aplica».
 */
export function categoriaViaFm(exp, datos) {
    if (esNumeroFm(exp?.numero_expediente)) return { c: 'ya_fm', t: 'Ya es FM: el expediente está en la serie del factor multiplicador' };
    const r = datos?.por_id?.[exp?.id];
    if (r) return r;
    if (!datos?.calculado_at) return null;
    return { c: 'no_aplica', t: 'Fuera del cribado: otra ficha o anterior al 01/03/2026' };
}

/** ¿Pasa el expediente el filtro `valor` ('ALL', una categoría o un grupo)? */
export function casaFiltroViaFm(exp, datos, valor) {
    if (!valor || valor === 'ALL') return true;
    const cat = categoriaViaFm(exp, datos);
    if (!cat) return false;
    const grupo = GRUPOS_VIA_FM[valor];
    return grupo ? grupo.cs.includes(cat.c) : cat.c === valor;
}

export const etiquetaFiltroViaFm = (valor) =>
    GRUPOS_VIA_FM[valor]?.etiqueta || CATEGORIA_VIA_FM[valor]?.etiqueta || valor;
