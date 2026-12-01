// ─────────────────────────────────────────────────────────────────────────────
// LAS VERSIONES DEL CERTIFICADO (puro, sin React; lo carga también el backend).
//
// Fran, 30/11/2026: «Una vez que se hace algún cambio, que avise de que se ha
// hecho algún cambio, y en lugar de que sobreescriba el existente, que genere
// versiones. Así siempre puede haber un histórico de lo que se ha cambiado en
// la carpeta del cliente.»
//
// Aquí vive lo que NO toca ni Drive ni la BD:
//   · `fotoDelTrabajo`  — una foto COMPACTA (unos pocos KB) de lo que lleva un
//     `.cex`: paredes, huecos, zonas, cubierta, equipos, medidas y generales.
//     Se guarda en el sello (`cee.cex_sello[fase].foto`) al escribirlo.
//   · `cambiosEntre`    — lo que cambia entre dos fotos, en castellano y con
//     nombres de persona («Ventana 3 pasa de Fachada norte a Fachada este»),
//     como mucho ~12 líneas y «…y N cambios más».
//   · `nombreArchivado` — el nombre con el que la versión anterior va a OLD.
//   · `textoHistorial`  — el `HISTORIAL DE VERSIONES.txt` de la carpeta OLD.
// La misma función compara en el navegador (antes de pulsar «Actualizar») y en
// el servidor (al escribir), así que lo que se avisa y lo que se guarda casan.
// (docs/conocimiento/envolvente-ce3x/las-versiones-del-certificado.md)
// ─────────────────────────────────────────────────────────────────────────────

import { nombresHumanosParedes, nombreHumanoHueco, RUMBO_EN_PALABRAS, TIPO_EN_PALABRAS,
         nombreHumanoPlanta } from './nombresHumanos.js';
import { resumenVentanas, rotuloMarco, rotuloVidrio } from './ventanasVivienda.js';

//: Cuántas versiones se recuerdan con detalle en `cee.cex_versiones[fase]`.
export const VERSIONES_MAX = 30;
//: Cuántas líneas de cambios se enseñan antes de «…y N cambios más».
export const CAMBIOS_MAX = 12;
//: Versión del formato de la foto: si cambia, dos fotos de formato distinto no
//: se comparan (se diría que ha cambiado todo, y no es verdad).
export const FOTO_V = 1;

const SUFIJO_CAMBIA = /\s*-\s*CAMBIA\s*$/i;
const valorDe = (x) => (x && typeof x === 'object' && !Array.isArray(x) && 'valor' in x ? x.valor : x);
const r2 = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n) * 100) / 100 : null);
const r1 = (n) => (Number.isFinite(Number(n)) ? Math.round(Number(n) * 10) / 10 : null);
const coma = (n, dec = 2) => (n === null || n === undefined || !Number.isFinite(Number(n)) ? '?'
    : Number(n).toFixed(dec).replace(/\.?0+$/, '').replace('.', ','));
const minus = (s) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);
const mayus = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

/** JSON con las claves ordenadas: dos objetos iguales dan el mismo texto. */
function estable(v) {
    if (Array.isArray(v)) return `[${v.map(estable).join(',')}]`;
    if (v && typeof v === 'object') {
        return `{${Object.keys(v).sort().filter(k => v[k] !== undefined)
            .map(k => `${JSON.stringify(k)}:${estable(v[k])}`).join(',')}}`;
    }
    return JSON.stringify(v ?? null);
}

/** FNV-1a de 32 bits en hexadecimal: una FIRMA corta, no criptográfica. */
export function firma(v) {
    const s = typeof v === 'string' ? v : estable(v);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
}

//: Lo que se quita de un objeto antes de firmarlo: el «de dónde sale» cambia de
//: redacción sin que cambie el dato, y las imágenes en base64 pesan.
function sinRuido(o) {
    if (Array.isArray(o)) return o.map(sinRuido);
    if (!o || typeof o !== 'object') return o;
    const out = {};
    for (const [k, v] of Object.entries(o)) {
        if (k === 'de' || k === '_de' || k === 'fuente' || /base64|imagen|foto/i.test(k)) continue;
        out[k] = sinRuido(v);
    }
    return out;
}

const VERTICALES = new Set(['FACHADA', 'MEDIANERA', 'PARTICION_VERTICAL', 'PARTICION_INTERIOR_VERTICAL']);
const tipoCorto = (t) => (t === 'PARTICION_INTERIOR_VERTICAL' ? 'PARTICION_VERTICAL' : t);

function elementosDe(geometria) {
    const g = geometria?.geometria?.elementos ? geometria.geometria : geometria;
    return Array.isArray(g?.elementos) ? g.elementos : [];
}

/**
 * La FOTO compacta de lo que lleva un `.cex`.
 *
 * @param {object} p
 * @param {object} p.ficha      la ficha que va al motor (`fichaCe3x` → `ficha.envolvente`…)
 * @param {object} p.geometria  la del motor (`geo.geometria` o la respuesta entera)
 * @param {Array}  [p.zonas]    `geo.zonas_fuera` (lo que no es vivienda, por planta)
 */
export function fotoDelTrabajo({ ficha = null, geometria = null, zonas = null } = {}) {
    const env = ficha?.envolvente || {};
    const recl = env.reclasificar || {};
    const ren = env.renombrar || {};
    const ori = env.orientaciones || {};
    const upc = env.u_por_cerramiento || {};
    const fuera = new Set(env.excluir_ids?.ids || []);
    const cambian = new Set(env.mejora?.cerramientos || []);
    const movidas = new Set(Object.keys(env.paredes?.movidas || {}));

    // PAREDES: [id, nombre efectivo, tipo, rumbo, planta, apartada, se reforma, U, movida]
    const p = [];
    let cubiertaM2 = 0;
    for (const e of elementosDe(geometria)) {
        const tipo = String(e?.tipo || '').toUpperCase();
        if (tipo === 'CUBIERTA') { cubiertaM2 += Number(e?.superficie?.value ?? e?.superficie) || 0; continue; }
        if (!VERTICALES.has(tipo) || !e?.id) continue;
        p.push([e.id, ren[e.id] || e.id, tipoCorto(recl[e.id] || tipo),
                ori[e.id] || (e.orientacion && e.orientacion !== '—' ? e.orientacion : null),
                e.planta ?? e.nivel ?? null, fuera.has(e.id) ? 1 : 0, cambian.has(e.id) ? 1 : 0,
                Number.isFinite(upc[e.id]) ? r2(upc[e.id]) : null, movidas.has(e.id) ? 1 : 0]);
    }
    for (const d of env.paredes?.nuevas || []) {
        if (!d?.id) continue;
        p.push([d.id, d.id, tipoCorto(String(d.tipo || 'PARTICION_VERTICAL').toUpperCase()),
                d.orientacion || null, d.planta ?? d.nivel ?? null, 0, 0, null, 0, 1]);
    }

    // HUECOS: [id sin «- CAMBIA», pared, ancho, alto, L?, marco, % marco, vidrio, persiana, cambia]
    const h = (env.huecos || []).filter(x => x?.id).map(x => [
        String(x.id).replace(SUFIJO_CAMBIA, '').trim(), x.cerramiento || '',
        r2(x.ancho), r2(x.alto), x.tipo === 'Lucernario' ? 1 : 0,
        x.marco || null, x.porc_marco != null ? String(x.porc_marco) : null,
        x.vidrio || null, typeof x.persiana === 'boolean' ? (x.persiana ? 1 : 0) : null,
        SUFIJO_CAMBIA.test(String(x.id)) ? 1 : 0,
    ]);

    const z = (Array.isArray(zonas) ? zonas : []).map(x => [
        x?.nivel ?? null, String(x?.uso || '').toUpperCase() || null, r1(x?.area_m2 ?? x?.m2),
    ]);

    const cub = env.mejora?.cubierta || {};
    const c = {
        m2: cubiertaM2 ? r1(cubiertaM2) : null,
        r: Object.fromEntries(Object.entries(cub).map(([k, v]) => [k, firma(sinRuido(v))])),
    };

    const e = (Array.isArray(ficha?.instalaciones) ? ficha.instalaciones : []).map((x, i) => [
        x?.slot || x?.id || `equipo${i + 1}`,
        valorDe(x?.nombre) || valorDe(x?.generador) || null,
        {
            g: valorDe(x?.generador) ?? null, c: valorDe(x?.combustible) ?? null,
            r: r2(valorDe(x?.rendimiento)), p: r2(valorDe(x?.potencia)),
        },
        firma(sinRuido(x)),
    ]);

    const m = (Array.isArray(ficha?.medidas) ? ficha.medidas : []).map((x, i) => [
        x?.id || `medida${i + 1}`, valorDe(x?.nombre) || null,
        r2(valorDe(x?.inversion)), firma(sinRuido(x)),
    ]);

    const gen = ficha?.generales || {};
    const g = {
        tipo: valorDe(gen.tipo_edificio) ?? valorDe(gen.perfil_uso) ?? null,
        norma: valorDe(gen.normativa) ?? null,
        anio: valorDe(gen.ano_construccion) ?? null,
        zona: valorDe(gen.zona_climatica_he1) ?? null,
        sup: r1(valorDe(gen.superficie_util_habitable)),
        alt: r2(valorDe(gen.altura_libre_planta)),
        plan: valorDe(gen.n_plantas_habitables) ?? null,
        acs: r1(valorDe(gen.demanda_acs)),
        vent: r2(valorDe(gen.ventilacion)),
        masa: valorDe(gen.masa_particiones) ?? null,
        ce3x: ficha?.version_ce3x ?? null,
        prog: ficha?.tipo_edificio_ce3x ?? null,
        cli: valorDe(ficha?.administrativos?.cliente_nombre) ?? null,
        tec: valorDe(ficha?.tecnico?.nombre) ?? valorDe(ficha?.tecnico?.nombre_apellidos) ?? null,
    };

    const hd = env.huecos_defecto ? {
        vidrio: env.huecos_defecto.vidrio || null, marco: env.huecos_defecto.marco || null,
        persiana: !!env.huecos_defecto.persiana,
    } : null;

    //: `sp` (SIN PLANO): la foto de un `.cex` escrito sin la geometría del motor
    //: —el CEE FINAL copiando el inicial o desde su medida—. Solo cuenta lo que
    //: ese camino cambia (equipos, medidas, datos generales): comparar sus paredes
    //: vacías con las de una versión de la ventana diría que se ha quitado todo.
    const sp = elementosDe(geometria).length ? undefined : 1;
    return { v: FOTO_V, p, h, z, c, e, m, g, hd,
             ent: env.entrada?.valor ? firma(env.entrada.valor) : null, ...(sp ? { sp } : {}) };
}

// ─── Comparar ────────────────────────────────────────────────────────────────

function nombresDeParedes(foto) {
    const muros = (foto?.p || []).map(([id, nombre, tipo, rumbo, planta]) => ({
        id, tipo, orientacion: rumbo, planta, ...(nombre && nombre !== id ? { nombre_manual: nombre } : {}),
    }));
    const porId = nombresHumanosParedes(muros);
    // Los huecos cuelgan del nombre EFECTIVO de su pared, no de su id.
    const porNombre = new Map();
    for (const [id, nombre] of (foto?.p || []).map(x => [x[0], x[1]])) {
        porNombre.set(nombre, porId.get(id) || nombre);
        if (!porNombre.has(id)) porNombre.set(id, porId.get(id) || id);
    }
    return { porId, porNombre };
}

const tipoEnPalabras = (t) => minus(TIPO_EN_PALABRAS[t] || 'pared');
const plantaEnPalabras = (pl) => (pl === null || pl === undefined || pl === '' ? ''
    : typeof pl === 'number' ? (pl === 0 ? 'planta baja' : pl < 0 ? `sótano ${-pl}` : `planta ${pl}`)
    : minus(nombreHumanoPlanta(String(pl))));
const USO_EN_PALABRAS = { GARAJE: 'garaje', APARCAMIENTO: 'garaje', PORCHE: 'porche',
                          ALMACEN: 'almacén', TRASTERO: 'trastero', LOCAL: 'local' };
const usoEnPalabras = (u) => USO_EN_PALABRAS[u] || minus(String(u || 'zona').toLowerCase());

function paredDeHueco(nombre, nombres) {
    if (!nombre) return 'su pared';
    const h = nombres.porNombre.get(nombre);
    if (h) return h;
    if (/^CU/i.test(nombre)) return 'la cubierta';
    return String(nombre).replace(SUFIJO_CAMBIA, '');
}
const huecoEnPalabras = (h) => {
    const n = nombreHumanoHueco(h[0]);
    if (h[4] && /^[VP]\d+$/i.test(h[0])) return n.replace(/^(Ventana|Puerta)/, 'Lucernario');
    return n;
};
const medidas = (h) => `${coma(h[2])} × ${coma(h[3])} m`;
const esPuerta = (h) => /^P/i.test(h[0]);

function carpinteria(h) {
    return [h[7] ? rotuloVidrio(h[7]) : null, h[5] ? rotuloMarco(h[5]) : null,
            h[6] ? `${h[6]} % de marco` : null].filter(Boolean).join(' · ');
}

/** Huecos: casa los de antes con los de ahora y dice lo que cambia. */
function cambiosHuecos(antes, ahora, nA, nB) {
    const out = [];
    const A = (antes || []).map((h, i) => ({ h, i, usado: false }));
    const B = (ahora || []).map((h, i) => ({ h, i, usado: false }));
    const mismoTam = (a, b) => a[2] === b[2] && a[3] === b[3];
    const casar = (cond, alCasar) => {
        for (const b of B) {
            if (b.usado) continue;
            const a = A.find(x => !x.usado && cond(x.h, b.h));
            if (!a) continue;
            a.usado = true; b.usado = true;
            alCasar(a.h, b.h);
        }
    };
    const detalle = (a, b) => {
        const nombre = huecoEnPalabras(b);
        const dif = [];
        if (!mismoTam(a, b)) dif.push(`mide ${medidas(b)} (antes ${medidas(a)})`);
        if (a[5] !== b[5] || a[6] !== b[6] || a[7] !== b[7]) {
            const cb = carpinteria(b);
            dif.push(cb ? `carpintería: ${cb}` : 'carpintería de la vivienda');
        }
        if (a[8] !== b[8]) dif.push(b[8] === 1 ? 'con persiana' : b[8] === 0 ? 'sin persiana' : 'persiana de la vivienda');
        if (a[9] !== b[9]) dif.push(b[9] ? 'se cambia en la obra' : 'ya no se cambia en la obra');
        return dif.length ? `${nombre} (${paredDeHueco(b[1], nB)}): ${dif.join(', ')}` : null;
    };
    // 1) mismo nombre en la misma pared
    casar((a, b) => a[0] === b[0] && paredDeHueco(a[1], nA) === paredDeHueco(b[1], nB),
          (a, b) => { const d = detalle(a, b); if (d) out.push(d); });
    // 2) misma pared y mismo tamaño: solo se ha renumerado (no se dice)
    casar((a, b) => paredDeHueco(a[1], nA) === paredDeHueco(b[1], nB) && mismoTam(a, b) && a[4] === b[4],
          (a, b) => { const d = detalle(a, b); if (d) out.push(d); });
    // 3) mismo nombre en OTRA pared: se ha movido
    casar((a, b) => a[0] === b[0],
          (a, b) => {
              const extra = mismoTam(a, b) ? '' : ` y mide ${medidas(b)} (antes ${medidas(a)})`;
              out.push(`${huecoEnPalabras(b)} pasa de ${paredDeHueco(a[1], nA)} a ${paredDeHueco(b[1], nB)}${extra}`);
          });
    // 4) lo que queda: nuevos y quitados, agrupados por pared
    const agrupar = (lista, nombres, verbo) => {
        const porPared = new Map();
        for (const x of lista) {
            const k = paredDeHueco(x.h[1], nombres);
            if (!porPared.has(k)) porPared.set(k, []);
            porPared.get(k).push(x.h);
        }
        for (const [pared, hs] of porPared) {
            if (hs.length === 1) {
                const h = hs[0];
                out.push(verbo === 'nuevo'
                    ? `${huecoEnPalabras(h)} nueva en ${pared} (${medidas(h)})`.replace(/^(Lucernario \d+) nueva/, '$1 nuevo')
                    : `Se quita ${minus(huecoEnPalabras(h))} de ${pared}`);
            } else {
                const puertas = hs.filter(esPuerta).length;
                const ventanas = hs.length - puertas;
                const que = [ventanas ? `${ventanas} ${ventanas === 1 ? 'ventana' : 'ventanas'}` : null,
                             puertas ? `${puertas} ${puertas === 1 ? 'puerta' : 'puertas'}` : null]
                    .filter(Boolean).join(' y ');
                const ids = hs.map(h => h[0]).join(', ');
                out.push(verbo === 'nuevo' ? `${mayus(pared)}: ${que} ${hs.length === 1 ? 'nueva' : 'nuevas'} (${ids})`
                                           : `${mayus(pared)}: se quitan ${que} (${ids})`);
            }
        }
    };
    agrupar(B.filter(x => !x.usado), nB, 'nuevo');
    agrupar(A.filter(x => !x.usado), nA, 'quitado');
    return out;
}

function cambiosParedes(antes, ahora, nA, nB) {
    const out = [];
    const A = new Map((antes || []).map(x => [x[0], x]));
    const B = new Map((ahora || []).map(x => [x[0], x]));
    for (const [id, b] of B) {
        const a = A.get(id);
        const nombreB = nB.porId.get(id) || b[1];
        if (!a) {
            out.push(b[9] ? `Pared nueva dibujada: ${minus(nombreB)}${b[4] != null ? ` en ${plantaEnPalabras(b[4])}` : ''}`
                          : `Pared nueva: ${minus(nombreB)}`);
            continue;
        }
        const nombreA = nA.porId.get(id) || a[1];
        if (a[2] !== b[2]) out.push(`${nombreA} pasa a ${tipoEnPalabras(b[2])}`);
        else if (a[3] !== b[3] && b[3]) out.push(`${nombreA} ahora da al ${RUMBO_EN_PALABRAS[String(b[3]).toUpperCase()] || b[3]}`);
        if (a[5] !== b[5]) out.push(b[5] ? `${nombreA}: se aparta (no cuenta)` : `${nombreA} vuelve a contar`);
        if (a[6] !== b[6]) out.push(b[6] ? `${nombreA}: se reforma en la obra` : `${nombreA}: ya no se reforma`);
        if (a[7] !== b[7]) out.push(b[7] == null ? `${nombreA}: vuelve a la U de su época`
                                                 : `${nombreA}: U = ${coma(b[7])} W/m²K${a[7] != null ? ` (antes ${coma(a[7])})` : ''}`);
        if (a[8] !== b[8] && b[8]) out.push(`${nombreA}: se ha movido en el plano`);
        if (a[1] !== b[1] && a[2] === b[2] && b[1] !== id && nombreB === b[1]) out.push(`${nombreA} se llama ahora «${b[1]}»`);
    }
    for (const [id, a] of A) {
        if (!B.has(id)) out.push(`Se quita la pared ${minus(nA.porId.get(id) || a[1])}`);
    }
    return out;
}

function cambiosZonas(antes, ahora) {
    const out = [];
    const clave = (z) => `${z[0]}|${z[1]}`;
    const A = new Map((antes || []).map(z => [clave(z), z]));
    const B = new Map((ahora || []).map(z => [clave(z), z]));
    const donde = (z) => `${usoEnPalabras(z[1])}${z[0] != null ? ` en ${plantaEnPalabras(z[0])}` : ''}`;
    for (const [k, b] of B) {
        const a = A.get(k);
        if (!a) out.push(`Zona nueva fuera de la vivienda: ${donde(b)}${b[2] != null ? ` (${coma(b[2], 1)} m²)` : ''}`);
        else if (a[2] != null && b[2] != null && Math.abs(a[2] - b[2]) >= 0.5) {
            out.push(`${mayus(donde(b))}: ${coma(b[2], 1)} m² (antes ${coma(a[2], 1)})`);
        }
    }
    for (const [k, a] of A) if (!B.has(k)) out.push(`Se quita la zona de ${donde(a)}: vuelve a contar como vivienda`);
    return out;
}

const GENERALES = {
    tipo: 'Tipo de edificio', norma: 'Normativa', anio: 'Año de construcción', zona: 'Zona climática',
    sup: 'Superficie útil', alt: 'Altura libre', plan: 'Plantas habitables', acs: 'Demanda de ACS',
    vent: 'Ventilación', masa: 'Masa de las particiones', ce3x: 'Versión de CE3X',
    prog: 'Programa de CE3X', cli: 'Cliente', tec: 'Técnico',
};
const UNIDAD = { sup: ' m²', alt: ' m', acs: ' l/día', vent: ' ren/h' };
const enTexto = (k, v) => (v === null || v === undefined || v === '' ? 'sin dato'
    : typeof v === 'number' ? `${coma(v)}${UNIDAD[k] || ''}` : String(v));

/**
 * Lo que cambia de una foto a otra, en frases cortas y con nombres de persona.
 * Sin foto de antes no se compara (devuelve `null`): la versión anterior se
 * escribió antes de que existieran las fotos.
 *
 * @returns {{ lineas: string[], total: number, mas: number } | null}
 */
export function cambiosEntre(antes, ahora, { max = CAMBIOS_MAX } = {}) {
    if (!antes || !ahora || antes.v !== ahora.v) return null;
    //: Si una de las dos se escribió SIN PLANO, el edificio no se compara (no
    //: consta), solo instalaciones, medidas y datos generales.
    const conPlano = !antes.sp && !ahora.sp;
    const nA = nombresDeParedes(antes);
    const nB = nombresDeParedes(ahora);
    const todas = conPlano ? [
        ...cambiosParedes(antes.p, ahora.p, nA, nB),
        ...cambiosHuecos(antes.h, ahora.h, nA, nB),
        ...cambiosZonas(antes.z, ahora.z),
    ] : [];
    if (conPlano && antes.ent !== ahora.ent) todas.push('Cambia la puerta por la que se entra');
    if (conPlano && estable(antes.hd) !== estable(ahora.hd) && ahora.hd) {
        todas.push(`Ventanas de la vivienda: ${resumenVentanas(ahora.hd) || 'otras'}`);
    }
    // Cubierta y lucernarios (estos ya van con los huecos)
    const cA = conPlano ? (antes.c || {}) : {}, cB = conPlano ? (ahora.c || {}) : {};
    if (cA.m2 != null && cB.m2 != null && Math.abs(cA.m2 - cB.m2) >= 1) {
        todas.push(`Cubierta: ${coma(cB.m2, 1)} m² (antes ${coma(cA.m2, 1)})`);
    }
    const plantasCub = new Set([...Object.keys(cA.r || {}), ...Object.keys(cB.r || {})]);
    for (const pl of plantasCub) {
        const a = cA.r?.[pl], b = cB.r?.[pl];
        if (a === b) continue;
        const donde = /^\d+$|^-?\d+$/.test(pl) ? plantaEnPalabras(Number(pl)) : plantaEnPalabras(pl);
        todas.push(!a ? `La cubierta de ${donde} se reforma en la obra`
                  : !b ? `La cubierta de ${donde} ya no se reforma`
                  : `Cambia lo que se reforma de la cubierta de ${donde}`);
    }
    // Equipos
    const EA = new Map((antes.e || []).map(x => [x[0], x]));
    const EB = new Map((ahora.e || []).map(x => [x[0], x]));
    for (const [k, b] of EB) {
        const a = EA.get(k);
        const nombre = b[1] || a?.[1] || 'equipo';
        if (!a) { todas.push(`Equipo nuevo: ${nombre}`); continue; }
        if (a[3] === b[3]) continue;
        const dif = [];
        if (a[2].g !== b[2].g) dif.push(`generador ${b[2].g ?? 'sin dato'}`);
        if (a[2].c !== b[2].c) dif.push(`combustible ${b[2].c ?? 'sin dato'}`);
        if (a[2].r !== b[2].r) dif.push(`rendimiento ${enTexto('', b[2].r)} (antes ${enTexto('', a[2].r)})`);
        if (a[2].p !== b[2].p) dif.push(`potencia ${enTexto('', b[2].p)} kW (antes ${enTexto('', a[2].p)})`);
        todas.push(`${mayus(String(nombre))}: ${dif.length ? dif.join(', ') : 'cambian sus datos'}`);
    }
    for (const [k, a] of EA) if (!EB.has(k)) todas.push(`Se quita el equipo ${a[1] || k}`);
    // Medidas de mejora
    const MA = new Map((antes.m || []).map(x => [x[0], x]));
    const MB = new Map((ahora.m || []).map(x => [x[0], x]));
    for (const [k, b] of MB) {
        const a = MA.get(k);
        const nombre = b[1] || a?.[1] || k;
        if (!a) { todas.push(`Medida de mejora nueva: ${nombre}`); continue; }
        if (a[3] === b[3]) continue;
        if (a[2] !== b[2]) {
            todas.push(`Medida «${nombre}»: inversión ${enTexto('', b[2])} € (antes ${enTexto('', a[2])} €)`);
        } else todas.push(`Medida «${nombre}»: cambian sus equipos o sus textos`);
    }
    for (const [k, a] of MA) if (!MB.has(k)) todas.push(`Se quita la medida de mejora «${a[1] || k}»`);
    // Datos generales
    for (const [k, rot] of Object.entries(GENERALES)) {
        const a = antes.g?.[k], b = ahora.g?.[k];
        if ((a ?? null) === (b ?? null)) continue;
        todas.push(`${rot}: ${enTexto(k, b)} (antes ${enTexto(k, a)})`);
    }
    const lineas = todas;
    const visibles = lineas.slice(0, max);
    const mas = lineas.length - visibles.length;
    return { lineas: mas > 0 ? [...visibles, `…y ${mas} ${mas === 1 ? 'cambio' : 'cambios'} más`] : visibles,
             total: lineas.length, mas };
}

// ─── Nombres y texto del historial ───────────────────────────────────────────

//: Fecha y hora de MADRID, en ASCII: «2026-11-30 14h32». Sin puntos ni «:» —un
//: `.cex` con un punto de más no lo abre xml2cert (regla 105) y «:» no vale en
//: un nombre de Windows— y sin caracteres raros, que CE3X 3.x no soporta en la
//: ruta de un fichero.
export function fechaEnNombre(at) {
    const d = at ? new Date(at) : new Date();
    if (Number.isNaN(d.getTime())) return fechaEnNombre(null);
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
        hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map(x => [x.type, x.value]));
    return `${p.year}-${p.month}-${p.day} ${p.hour}h${p.minute}`;
}

/** Fecha legible para el historial: «30/11/2026 14:32». */
export function fechaLegible(at) {
    const f = fechaEnNombre(at);
    const m = /^(\d{4})-(\d\d)-(\d\d) (\d\d)h(\d\d)$/.exec(f);
    return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : f;
}

/**
 * El nombre con el que la versión N de un `.cex` va a OLD:
 * «26RES060_186 - CEE INICIAL_REVISAR - v2 - 2026-11-30 14h32.cex».
 */
export function nombreArchivado(nombre, n, at) {
    const s = String(nombre || 'certificado.cex');
    const i = s.lastIndexOf('.');
    const base = i > 0 ? s.slice(0, i) : s;
    const ext = i > 0 ? s.slice(i) : '';
    return `${base} - v${n} - ${fechaEnNombre(at)}${ext}`;
}

/**
 * El `.cex` de la versión N tal y como se ESCRIBIÓ, antes de que CE3X le recortara
 * el autoconsumo al calificarlo en el PC (regla 126): es la MISMA versión, así
 * que no cuenta como otra (`versionDeNombre` no lo reconoce, a propósito).
 * «… - v3 - 2026-11-30 14h32 - sin calificar.cex».
 */
export function nombreSinCalificar(nombre, n, at) {
    return nombreArchivado(nombre, n, at).replace(/(\.[A-Za-z0-9]+)?$/, (ext) => ` - sin calificar${ext}`);
}

//: Reconoce el nombre de una versión archivada y saca su número.
export const RE_VERSION_ARCHIVADA = / - v(\d+) - \d{4}-\d\d-\d\d \d\dh\d\d(\.[A-Za-z0-9]+)?$/;
export function versionDeNombre(nombre) {
    const m = RE_VERSION_ARCHIVADA.exec(String(nombre || ''));
    return m ? Number(m[1]) : null;
}

const FASE_EN_PALABRAS = { inicial: 'CEE INICIAL', final: 'CEE FINAL' };

/**
 * El `HISTORIAL DE VERSIONES.txt` de la carpeta OLD de una fase: de la más
 * nueva a la más antigua, con quién, cuándo y qué cambió.
 */
export function textoHistorial(lista = [], { fase = 'inicial', obra = null, previasSinDetalle = 0 } = {}) {
    const lineas = [
        `HISTORIAL DE VERSIONES · ${FASE_EN_PALABRAS[fase] || String(fase).toUpperCase()}${obra ? ` · ${obra}` : ''}`,
        '',
        'La versión VIGENTE es la que está en la carpeta de la fase, con su nombre de siempre.',
        'Las anteriores están en esta carpeta OLD con su número y su fecha en el nombre.',
        '',
    ];
    const orden = [...lista].sort((a, b) => (b.n || 0) - (a.n || 0));
    for (const v of orden) {
        const quien = v.quien ? ` · ${v.quien}` : '';
        lineas.push(`Versión ${v.n} · ${fechaLegible(v.at)}${quien}${v === orden[0] ? ' · VIGENTE' : ''}`);
        if (v.nombre_archivado) lineas.push(`  Archivada como: ${v.nombre_archivado}`);
        const cambios = Array.isArray(v.cambios) ? v.cambios : null;
        if (cambios && cambios.length) for (const c of cambios) lineas.push(`  - ${c}`);
        else if (cambios) lineas.push('  - Sin cambios respecto a la anterior.');
        else if (v.n > 1) lineas.push('  - (no consta qué cambió)');
        else lineas.push('  - Primera versión.');
        if (v.calificado?.at) lineas.push(`  Calificada con CE3X el ${fechaLegible(v.calificado.at)} (XML y PDF junto al .cex).`);
        lineas.push('');
    }
    if (previasSinDetalle > 0) {
        lineas.push(`Antes de llevar este historial hubo ${previasSinDetalle} ${previasSinDetalle === 1 ? 'versión' : 'versiones'}`
            + ' más, archivadas en esta carpeta con «_OLD» en el nombre (sin detalle de lo que cambió).', '');
    }
    return lineas.join('\r\n');
}

/**
 * El aviso de la pantalla tras escribir (`POST /cex` → `version`):
 * «Versión 3 guardada. Cambia respecto a la 2: …». Sin versión, el de siempre.
 */
export function avisoDeVersion(data, { max = 4 } = {}) {
    const v = data?.version;
    const nombre = data?.nombre || 'El certificado';
    if (!v?.n) return `${nombre} guardado en la carpeta de la obra.`;
    const base = `Versión ${v.n} guardada en la carpeta de la obra`;
    if (!v.anterior) return `${base}.`;
    if (!Array.isArray(v.cambios)) return `${base}; la ${v.anterior} queda archivada en OLD.`;
    if (!v.cambios.length) return `${base}: sin cambios respecto a la ${v.anterior}.`;
    const lista = v.cambios.slice(0, max);
    const mas = v.cambios.length - lista.length;
    return `${base}. Cambia respecto a la ${v.anterior}: ${lista.join(' · ')}${mas > 0 ? ` …y ${mas} más` : ''}.`;
}

/** La lista recortada a las `VERSIONES_MAX` más nuevas. */
export function recortarVersiones(lista = [], max = VERSIONES_MAX) {
    const orden = [...lista].sort((a, b) => (a.n || 0) - (b.n || 0));
    return orden.length > max ? orden.slice(orden.length - max) : orden;
}
