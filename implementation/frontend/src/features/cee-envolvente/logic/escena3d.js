/**
 * La ESCENA del visor 3D del edificio, SIN three.js y sin React.
 *
 * Es la parte que decide QUÉ se dibuja y DÓNDE —en metros, sobre el mismo
 * lienzo que el plano 2D (X al este, Y al sur)—; `components/Edificio3D.jsx`
 * solo la convierte en mallas. Vive aparte para poder probarla desde Node sin
 * WebGL (`node scripts/test_escena3d.mjs` en el backend).
 *
 * Lee los MISMOS datos que el 3D en SVG de `PlanoPlanta` (`construirCaras`):
 * el trazo `svg` de cada muro, sus huecos con `pos` (`reparto`) y su alto
 * (`alturaHueco`), el tipo (`tipoDe`) y el estado (`estadoDe`). Es COSMÉTICO:
 * nada de lo que sale de aquí va al `.cex`.
 *
 * Decisiones (2026-11-30):
 * - El trazo del muro es su cara EXTERIOR (es la linde que mide Catastro) y el
 *   grosor crece HACIA DENTRO: 0,34 m el perimetral y 0,24 m el de patio o
 *   contra lo no habitable (los del 2D). Dentro = dentro de la HUELLA de la
 *   planta, que sale de los propios muros (los anillos que cierran).
 * - Las esquinas van a INGLETE (las caras interiores se cortan donde se
 *   cruzan): con dos prismas solapados, sus tapas coplanarias parpadean.
 * - La altura de una planta es la LIBRE (la de la ficha) y el forjado va
 *   ENCIMA: de suelo a suelo hay `alto + FORJADO`. Así un hueco de
 *   `alturaHueco` nunca se mete en la losa.
 */
import { alturaHueco, reparto } from './geometriaPlano.js';
import { esFuera, tipoDe as tipoDeBase } from './tiposPared.js';
import { alturaEnTejados, aSegmento, partirSegmentos, tejadoDeRegion, unirRecintos } from './tejado3d.js';

//: El grosor del muro, el MISMO que en el plano 2D (`GROSOR` de PlanoPlanta).
export const GROSOR = { perimetral: 0.34, interior: 0.24, dibujada: 0.12 };
const SUBTIPOS_INTERIORES = new Set(['PATIO', 'ESPACIO_NO_HABITABLE']);

//: El canto del forjado / la losa de cubierta, en metros.
export const FORJADO = 0.25;
//: Lo que se separan las plantas con «Separar plantas» (además del forjado).
export const SEPARACION = 2.6;
//: Dos extremos a menos de esto son la MISMA esquina (Catastro redondea al cm
//: y una pared movida a mano rara vez cae en el mismo milímetro).
const TOL = 0.08;
//: Lo que se deja de muro a cada lado de un hueco, para que no se coma la
//: esquina ni el inglete.
const MARGEN_HUECO = 0.06;

// ─── Geometría plana ─────────────────────────────────────────────────────────

export function areaFirmada(anillo) {
    let a = 0;
    for (let i = 0, n = anillo.length; i < n; i++) {
        const [x1, y1] = anillo[i], [x2, y2] = anillo[(i + 1) % n];
        a += x1 * y2 - x2 * y1;
    }
    return a / 2;
}

export function dentroDe(anillo, x, y) {
    let dentro = false;
    for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
        const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
        if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
    }
    return dentro;
}

/** ¿Cae el punto dentro de una huella `[{ exterior, agujeros }]`? */
export function dentroDeHuella(huella, x, y) {
    return (huella || []).some(c => dentroDe(c.exterior, x, y)
        && !(c.agujeros || []).some(h => dentroDe(h, x, y)));
}

/**
 * La HUELLA de una planta a partir de sus muros: los recintos que cierran.
 *
 * Es el recorrido de caras de un grafo plano: los extremos de los tramos son
 * los vértices (fundidos a `TOL`), se podan los tramos sueltos —un muro que no
 * llega a ninguna parte no encierra nada— y de cada arista dirigida se sigue
 * por la que gira más a la derecha. Salen los recintos (las habitaciones, si
 * hay tabiques) y, por cada trozo conexo, su cara de fuera, que se descarta.
 * Un trozo que cae DENTRO de un recinto de otro y es de patio, es un agujero.
 *
 * @param {Array<{pts:number[][], subtipo?:string}>} tramos
 * @returns {Array<{exterior:number[][], agujeros:number[][][]}>}
 */
export function huellaDeMuros(tramos) {
    const nodos = [];
    const nodo = (x, y) => {
        for (let i = 0; i < nodos.length; i++) {
            if (Math.hypot(nodos[i].x - x, nodos[i].y - y) <= TOL) return i;
        }
        nodos.push({ x, y, vec: new Set() });
        return nodos.length - 1;
    };
    const aristas = new Map();          // "a-b" → { patio }
    for (const t of tramos || []) {
        for (let i = 1; i < (t.pts || []).length; i++) {
            const a = nodo(t.pts[i - 1][0], t.pts[i - 1][1]);
            const b = nodo(t.pts[i][0], t.pts[i][1]);
            if (a === b) continue;
            nodos[a].vec.add(b); nodos[b].vec.add(a);
            const k = a < b ? `${a}-${b}` : `${b}-${a}`;
            const prev = aristas.get(k);
            aristas.set(k, { patio: (prev ? prev.patio : true) && t.subtipo === 'PATIO' });
        }
    }
    // Podar las puntas sueltas, una y otra vez.
    let cambio = true;
    while (cambio) {
        cambio = false;
        nodos.forEach((n, i) => {
            if (n.vec.size === 1) {
                const [j] = n.vec;
                n.vec.delete(j); nodos[j].vec.delete(i); cambio = true;
            }
        });
    }
    const ang = (a, b) => Math.atan2(nodos[b].y - nodos[a].y, nodos[b].x - nodos[a].x);
    const ordenados = nodos.map((n, i) => [...n.vec].sort((p, q) => ang(i, p) - ang(i, q)));
    const vistas = new Set();
    const caras = [];
    nodos.forEach((n, a) => {
        for (const b of n.vec) {
            if (vistas.has(`${a}>${b}`)) continue;
            const anillo = [];
            let u = a, v = b, pasos = 0;
            let patio = true;
            while (!vistas.has(`${u}>${v}`) && pasos++ < 10000) {
                vistas.add(`${u}>${v}`);
                anillo.push([nodos[u].x, nodos[u].y]);
                patio = patio && !!aristas.get(u < v ? `${u}-${v}` : `${v}-${u}`)?.patio;
                // En v: de las salidas ordenadas por ángulo, la anterior a la de
                // vuelta (v→u). Con la Y hacia abajo, eso recorre cada recinto
                // con área POSITIVA y la cara de fuera con área negativa.
                const lista = ordenados[v];
                const k = lista.indexOf(u);
                const w = lista[(k - 1 + lista.length) % lista.length];
                u = v; v = w;
            }
            if (anillo.length >= 3) caras.push({ anillo, area: areaFirmada(anillo), patio });
        }
    });
    const recintos = caras.filter(c => c.area > 0.05);
    const fueras = caras.filter(c => c.area < -0.05);
    // Un recinto que es el INTERIOR de un patio (todas sus paredes de patio y
    // dentro de otro recinto) no es suelo: es el agujero de ese otro.
    const salida = [];
    const agujerosDe = new Map();
    for (const r of recintos) {
        const [px, py] = puntoInterior(r.anillo);
        const madre = recintos.find(o => o !== r && Math.abs(o.area) > Math.abs(r.area)
            && dentroDe(o.anillo, px, py));
        if (madre && r.patio) {
            if (!agujerosDe.has(madre)) agujerosDe.set(madre, []);
            agujerosDe.get(madre).push(r.anillo);
            continue;
        }
        // Un recinto dentro de otro que NO es patio se solaparía con él (y su
        // losa parpadearía): se queda fuera.
        if (madre && !fueras.some(f => Math.abs(Math.abs(f.area) - r.area) < 0.05
                                     && f.anillo.some(([x, y]) => dentroDe(madre.anillo, x, y)))) {
            continue;
        }
        salida.push(r);
    }
    return salida.map(r => ({ exterior: r.anillo, agujeros: agujerosDe.get(r) || [] }));
}

/** Un punto que cae dentro del anillo (el centroide, o uno cerca del borde). */
export function puntoInterior(anillo) {
    let cx = 0, cy = 0;
    anillo.forEach(([x, y]) => { cx += x; cy += y; });
    cx /= anillo.length; cy /= anillo.length;
    if (dentroDe(anillo, cx, cy)) return [cx, cy];
    for (let i = 0; i < anillo.length; i++) {
        const [x1, y1] = anillo[i], [x2, y2] = anillo[(i + 1) % anillo.length];
        const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        for (const s of [1, -1]) {
            const qx = mx - (s * (y2 - y1) / L) * 0.05, qy = my + (s * (x2 - x1) / L) * 0.05;
            if (dentroDe(anillo, qx, qy)) return [qx, qy];
        }
    }
    return [cx, cy];
}

function cajaDe(puntos) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    puntos.forEach(([x, y]) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); });
    return { x0, y0, x1, y1 };
}

/** Intersección de dos rectas (punto + dirección); `null` si son paralelas. */
function cruce(p, d, q, e) {
    const den = d[0] * e[1] - d[1] * e[0];
    if (Math.abs(den) < 1e-6) return null;
    const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
    return [p[0] + d[0] * t, p[1] + d[1] * t];
}

// ─── La escena ───────────────────────────────────────────────────────────────

/**
 * Lo que se dibuja, planta a planta.
 *
 * @param {object} o
 * @param {object[]} o.plantas   las plantas a pintar (las `capas`), de abajo arriba,
 *                               cada una `{ id, nombre, nivel, muros:[{ id, svg, … }] }`
 * @param {object}  [o.muros]    el estado del trabajo por id (huecos, tipo_manual…):
 *                               manda sobre lo de la planta salvo el `svg` (como en el 2D)
 * @param {number}  o.alturaPlanta
 * @param {boolean} [o.separar]  despiezar las plantas
 * @param {object}  [o.lucernarios] `{ [plantaId]: hueco[] }`
 * @param {object[]} [o.zonas]   lo que no es vivienda: `[{ puntos, nivel?, planta?, uso? }]`
 * @param {object}  [o.huellas]  `{ [plantaId]: [{ exterior, agujeros }] }` para forzar la huella
 * @param {number[][][]} [o.huellaBaja] respaldo de la huella de la planta baja (la de Catastro)
 * @param {Function} [o.tipoDe] [o.estadoDe]
 * @param {'plano'|'inclinado'} [o.tejado] 'inclinado' pone TEJADOS (`logic/tejado3d.js`)
 *                               sobre la planta de arriba y lo que quede al descubierto
 *                               de las de abajo; 'plano' (por defecto) deja solo la losa.
 */
export function construirEscena({ plantas = [], muros = null, alturaPlanta = 2.8,
                                  separar = false, lucernarios = null, zonas = [],
                                  huellas = null, huellaBaja = null,
                                  tipoDe = tipoDeBase, estadoDe = null, tejado = 'plano' } = {}) {
    const H = Number(alturaPlanta) > 0 ? Number(alturaPlanta) : 2.8;
    const paso = H + FORJADO + (separar ? SEPARACION : 0);
    const salida = [];
    const todos = [];

    plantas.forEach((p, i) => {
        const z = i * paso;
        const lista = (p.muros || [])
            .map(b => ({ ...((muros && muros[b.id]) || b), svg: b.svg }))
            .filter(m => (m.svg || []).length >= 2);

        // Los tramos que cuentan para la huella: los de la vivienda (no los
        // apartados, que son de lo que se ha dejado fuera).
        const tramosHuella = lista.filter(m => !esFuera(m))
            .map(m => ({ pts: m.svg, subtipo: m.subtipo }));
        let huella = huellas?.[p.id] || huellaDeMuros(tramosHuella);
        if (!huella.length && i === 0 && huellaBaja?.length) {
            huella = huellaBaja.filter(a => a.length >= 3)
                .map(a => ({ exterior: areaFirmada(a) < 0 ? [...a].reverse() : a, agujeros: [] }));
        }

        // Los TRAMOS de muro, cada uno con su sentido, su normal hacia dentro y
        // su grosor. Un muro quebrado son varios tramos del mismo id.
        const tramos = [];
        lista.forEach(m => {
            const fuera = esFuera(m);
            const t = m.dibujada || m.subtipo === 'DIBUJADA' ? GROSOR.dibujada
                : SUBTIPOS_INTERIORES.has(m.subtipo) ? GROSOR.interior : GROSOR.perimetral;
            let s0 = 0;
            const pts = m.svg;
            for (let k = 1; k < pts.length; k++) {
                const a = pts[k - 1], b = pts[k];
                const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
                if (L < 0.02) continue;
                const u = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
                // La normal a la IZQUIERDA del sentido (con la Y hacia abajo,
                // (uy, −ux)); hacia dentro es la que cae en la huella.
                let n = [u[1], -u[0]];
                const mx = (a[0] + b[0]) / 2, my = (a[1] + b[1]) / 2;
                const izq = dentroDeHuella(huella, mx + n[0] * 0.15, my + n[1] * 0.15);
                const der = dentroDeHuella(huella, mx - n[0] * 0.15, my - n[1] * 0.15);
                let centrado = false;
                if (der && !izq) n = [-n[0], -n[1]];
                else if (izq === der) centrado = true;   // tabique interior o sin huella
                tramos.push({ m, a, b, u, n, L, t, s0, centrado, fuera, k });
                s0 += L;
            }
        });

        // INGLETES: en cada extremo, si llega UN solo tramo más, las caras de
        // dentro se cortan donde se cruzan. `eIni`/`eFin` es lo que la cara
        // interior avanza (+) o retrocede (−) a lo largo del tramo en esa punta.
        const extremos = [];
        tramos.forEach((tr, idx) => {
            extremos.push({ idx, fin: false, p: tr.a });
            extremos.push({ idx, fin: true, p: tr.b });
        });
        tramos.forEach(tr => { tr.eIni = 0; tr.eFin = 0; });
        extremos.forEach(e => {
            const tr = tramos[e.idx];
            if (tr.centrado) return;
            const otros = extremos.filter(o => o.idx !== e.idx && !tramos[o.idx].centrado
                && Math.hypot(o.p[0] - e.p[0], o.p[1] - e.p[1]) <= TOL);
            if (otros.length !== 1) return;
            const ot = tramos[otros[0].idx];
            // Casi en línea (menos de 15°): no hay esquina que cortar, y con
            // grosores distintos el cruce de las caras se iría a metros.
            if (Math.abs(tr.u[0] * ot.u[1] - tr.u[1] * ot.u[0]) < 0.26) return;
            // La línea interior de cada uno: el trazo desplazado su grosor.
            const pi = [tr.a[0] + tr.n[0] * tr.t, tr.a[1] + tr.n[1] * tr.t];
            const qi = [ot.a[0] + ot.n[0] * ot.t, ot.a[1] + ot.n[1] * ot.t];
            const x = cruce(pi, tr.u, qi, ot.u);
            if (!x) return;
            const s = (x[0] - pi[0]) * tr.u[0] + (x[1] - pi[1]) * tr.u[1];
            // Con ángulos muy cerrados el inglete se dispara: tope a 3 grosores.
            if (e.fin) tr.eFin = Math.max(-3 * tr.t, Math.min(3 * tr.t, s - tr.L));
            else tr.eIni = Math.max(-3 * tr.t, Math.min(3 * tr.t, s));
        });

        // Los HUECOS, cada uno en su tramo: el sitio a lo largo del muro es el
        // de `reparto` (el que se arrastra en el plano) y el alto, `alturaHueco`.
        const porTramo = new Map(tramos.map(tr => [tr, []]));
        lista.forEach(m => {
            const suyos = tramos.filter(tr => tr.m === m);
            if (!suyos.length || !(m.huecos || []).length || esFuera(m)) return;
            const Ltotal = suyos.reduce((s, tr) => s + tr.L, 0);
            reparto(m.huecos).forEach(({ hueco: h, pos, i: ih }) => {
                const ancho = Math.min(Number(h.ancho) || 0.9, Ltotal * 0.9);
                const centro = Ltotal * pos;
                const tr = suyos.find(x => centro <= x.s0 + x.L + 1e-9) || suyos[suyos.length - 1];
                const c = centro - tr.s0;
                const lo = MARGEN_HUECO + Math.max(0, -tr.eIni, 0);
                const hi = tr.L - MARGEN_HUECO - Math.max(0, -tr.eFin, 0);
                let s0 = Math.max(lo, c - ancho / 2), s1 = Math.min(hi, c + ancho / 2);
                const { desde, hasta } = alturaHueco(h, H);
                porTramo.get(tr).push({ hueco: h, indice: ih, s0, s1, desde, hasta,
                                        puerta: h?.tipo === 'puerta' });
            });
        });
        // Que no se pisen: cada uno empieza donde acaba el anterior.
        porTramo.forEach((hs) => {
            hs.sort((x, y) => x.s0 - y.s0);
            for (let k = 1; k < hs.length; k++) {
                if (hs[k].s0 < hs[k - 1].s1 + 0.08) hs[k].s0 = hs[k - 1].s1 + 0.08;
            }
        });

        const murosSalida = tramos.map(tr => ({
            id: tr.m.id,
            tramo: tr.k,
            // Lo que SALE como partición: la reclasificada y la medianera que
            // da a un espacio no habitable (`tipoEfectivo` del plano 2D).
            tipo: tipoDe(tr.m) === 'MEDIANERA' && tr.m.como_particion ? 'PARTICION_VERTICAL' : tipoDe(tr.m),
            subtipo: tr.m.subtipo || null,
            estado: estadoDe ? estadoDe(tr.m) : (tr.fuera ? 'fuera' : 'medido'),
            fuera: tr.fuera,
            a: tr.a, u: tr.u, n: tr.n, L: tr.L, t: tr.t,
            // Un tabique sin lado de dentro se centra en su trazo.
            desplazamiento: tr.centrado ? -tr.t / 2 : 0,
            eIni: tr.eIni, eFin: tr.eFin,
            z, alto: H,
            huecos: (porTramo.get(tr) || []).filter(h => h.s1 - h.s0 >= 0.12),
        }));
        murosSalida.forEach(m => todos.push([m.a[0], m.a[1], z], [m.a[0] + m.u[0] * m.L, m.a[1] + m.u[1] * m.L, z + H + FORJADO]));

        // Los LUCERNARIOS, sobre la losa de su planta: en fila por el lado
        // largo de la huella, centrados en su recinto mayor.
        const lucs = [];
        const deLaPlanta = (lucernarios && lucernarios[p.id]) || [];
        if (deLaPlanta.length && huella.length) {
            const mayor = huella.reduce((x, y) => (Math.abs(areaFirmada(y.exterior)) > Math.abs(areaFirmada(x.exterior)) ? y : x));
            const [cx, cy] = puntoInterior(mayor.exterior);
            const c = cajaDe(mayor.exterior);
            const horizontal = (c.x1 - c.x0) >= (c.y1 - c.y0);
            const anchos = deLaPlanta.map(h => Math.max(0.4, Number(h.ancho) || 1));
            const total = anchos.reduce((s, w) => s + w, 0) + 0.8 * (anchos.length - 1);
            let cursor = -total / 2;
            deLaPlanta.forEach((h, k) => {
                const w = anchos[k];
                const largoL = Math.max(0.4, Number(h.alto) || 1);
                const off = cursor + w / 2;
                cursor += w + 0.8;
                lucs.push({ hueco: h, indice: k,
                            x: horizontal ? cx + off : cx, y: horizontal ? cy : cy + off,
                            ancho: horizontal ? w : largoL, fondo: horizontal ? largoL : w });
            });
        }

        salida.push({ id: p.id, nombre: p.nombre, nivel: p.nivel ?? i, indice: i,
                      z, alto: H, huella, muros: murosSalida, lucernarios: lucs });
    });

    // Las ZONAS que no son vivienda (el garaje dentro de la casa): un prisma
    // gris en SU planta. Se busca la planta por id, por nivel o, sin nada, la baja.
    const zonasSalida = [];
    (zonas || []).forEach((zn, k) => {
        const pts = (zn.puntos || zn.poligono || []).filter(q => q && q.length >= 2);
        if (pts.length < 3) return;
        const pl = salida.find(s => s.id === zn.planta)
            || salida.find(s => Number(s.nivel) === Number(zn.nivel))
            || (zn.planta == null && zn.nivel == null ? salida[0] : null);
        if (!pl) return;
        const anillo = areaFirmada(pts) < 0 ? [...pts].reverse() : pts;
        zonasSalida.push({ indice: k, uso: zn.uso || null, plantaId: pl.id, z: pl.z, alto: pl.alto,
                           anillo });
    });

    // La planta de arriba de cada PILA es la que lleva la cubierta (apiladas,
    // la de abajo queda tapada por el forjado de la de arriba; despiezadas,
    // todas la llevan).
    salida.forEach((pl, i) => { pl.conCubierta = separar || i === salida.length - 1; });
    // Apiladas, el forjado que separa la planta i de la i+1 es la losa de
    // ARRIBA de la i. Solo la última pinta su cubierta como tal; la i+1 no
    // pinta suelo propio (sería la misma cara dos veces). Despiezadas, cada
    // planta lleva su suelo para que no flote hueca.
    salida.forEach((pl, i) => { pl.conSuelo = i === 0 || separar; });

    // Los TEJADOS: cada planta lleva el suyo sobre lo que NO tapa la de encima
    // (la de arriba, entera). Van igual apiladas que despiezadas: el tejado es
    // de donde está, no de la planta que se mira.
    salida.forEach((pl, i) => {
        pl.tejados = tejado === 'inclinado' ? tejadosDePlanta(pl, salida[i + 1] || null) : [];
        pl.tejados.forEach((tj) => {
            const pts = tj.tipo === 'inclinado' ? tj.piezas.flatMap(p => p.puntos) : tj.peto.map(p => [...p.a, tj.z + 0.45]);
            pts.forEach(p => todos.push(p));
        });
        // Un lucernario sobre un tejado inclinado se posa en su faldón.
        pl.lucernarios.forEach((l) => {
            const t = alturaEnTejados(pl.tejados, l.x, l.y);
            if (t) { l.z = t.z; l.normal = t.normal; }
        });
    });

    const caja = todos.length
        ? todos.reduce((c, [x, y, zz]) => ({
            x0: Math.min(c.x0, x), y0: Math.min(c.y0, y), z0: Math.min(c.z0, zz),
            x1: Math.max(c.x1, x), y1: Math.max(c.y1, y), z1: Math.max(c.z1, zz),
        }), { x0: Infinity, y0: Infinity, z0: Infinity, x1: -Infinity, y1: -Infinity, z1: -Infinity })
        : { x0: 0, y0: 0, z0: 0, x1: 10, y1: 10, z1: H };
    return { plantas: salida, zonas: zonasSalida, caja, alturaPlanta: H, paso };
}

// ─── Los tejados ─────────────────────────────────────────────────────────────

/** Un punto dentro del anillo y fuera de sus agujeros (o `null`). */
function puntoDentro(exterior, agujeros = []) {
    const vale = (x, y) => dentroDe(exterior, x, y) && !agujeros.some(h => dentroDe(h, x, y));
    const [cx, cy] = puntoInterior(exterior);
    if (vale(cx, cy)) return [cx, cy];
    for (let i = 0; i < exterior.length; i++) {
        const [x1, y1] = exterior[i], [x2, y2] = exterior[(i + 1) % exterior.length];
        const L = Math.hypot(x2 - x1, y2 - y1) || 1;
        for (const k of [0.25, 0.5, 0.75]) {
            for (const s of [1, -1]) {
                const qx = x1 + (x2 - x1) * k - (s * (y2 - y1) / L) * 0.05;
                const qy = y1 + (y2 - y1) * k + (s * (x2 - x1) / L) * 0.05;
                if (vale(qx, qy)) return [qx, qy];
            }
        }
    }
    return null;
}

/**
 * Lo que queda AL DESCUBIERTO de una planta bajo la de encima: el grafo de las
 * dos huellas juntas (partido donde se tocan) y, de sus recintos, los que caen
 * en la de abajo y no en la de arriba.
 */
function descubierto(propia, sobre) {
    const anillos = r => [r.exterior, ...(r.agujeros || [])];
    const segs = [...propia, ...sobre].flatMap(anillos)
        .flatMap(an => an.map((p, i) => [p, an[(i + 1) % an.length]]));
    const recs = huellaDeMuros(partirSegmentos(segs).map(([p, q]) => ({ pts: [p, q] })));
    // Un recinto que encierra a otro sin tocarlo (la de arriba entera dentro
    // de la de abajo) lo lleva de agujero.
    const conAgujeros = recs.map(r => ({
        exterior: r.exterior,
        agujeros: [...(r.agujeros || []), ...recs.filter(o => o !== r
            && Math.abs(areaFirmada(o.exterior)) < Math.abs(areaFirmada(r.exterior))
            && o.exterior.every(([x, y]) => dentroDe(r.exterior, x, y))).map(o => o.exterior)],
    }));
    const quedan = conAgujeros.filter((r) => {
        const p = puntoDentro(r.exterior, r.agujeros);
        return p && dentroDeHuella(propia, p[0], p[1]) && !dentroDeHuella(sobre, p[0], p[1]);
    });
    return unirRecintos(quedan);
}

/**
 * Los TEJADOS de una planta (ver `logic/tejado3d.js`): sobre toda su huella si
 * no hay nada encima, o sobre lo que la de `arriba` deja al descubierto. Cada
 * lado se clasifica por la pared que hay debajo: MEDIANERA → hastial (no se
 * vierte al vecino), la pared de la planta de ARRIBA → tampoco (y no se tapan
 * sus ventanas; con una puerta, terraza), lo demás → alero.
 */
export function tejadosDePlanta(pl, arriba = null) {
    const z = pl.z + pl.alto + FORJADO;
    const propia = unirRecintos(pl.huella);
    if (!propia.length) return [];
    const sobre = arriba ? unirRecintos(arriba.huella) : [];
    const regiones = sobre.length ? descubierto(propia, sobre) : propia;
    if (!regiones.length) return [];

    const unit = (a, b) => {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
        return [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
    };
    const paralelo = (u, v) => Math.abs(u[0] * v[1] - u[1] * v[0]) < 0.3;
    // Contra el vecino: la MEDIANERA y la pared que da a un edificio colindante
    // aunque se haya reclasificado como partición (no se vierte agua a su casa).
    const tramos = pl.muros.filter(m => !m.fuera)
        .map(m => ({ a: m.a, b: [m.a[0] + m.u[0] * m.L, m.a[1] + m.u[1] * m.L], u: m.u,
                     vecino: m.tipo === 'MEDIANERA' || m.subtipo === 'EDIFICIO_COLINDANTE' }));
    const bordesSobre = sobre.flatMap(r => [r.exterior, ...(r.agujeros || [])])
        .flatMap(an => an.map((p, i) => [p, an[(i + 1) % an.length]]));
    const clasificar = (a, b) => {
        const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        const u = unit(a, b);
        if (bordesSobre.some(([p, q]) => paralelo(u, unit(p, q)) && aSegmento(mid, p, q).d < 0.12)) return 'arriba';
        let mejor = null;
        for (const t of tramos) {
            if (!paralelo(u, t.u)) continue;
            const d = aSegmento(mid, t.a, t.b).d;
            if (d < 0.35 && (!mejor || d < mejor.d)) mejor = { d, t };
        }
        return mejor?.t.vecino ? 'medianera' : 'alero';
    };
    // Los huecos de la planta de arriba, para no taparlos con el tejado de abajo.
    const huecosArriba = (arriba?.muros || []).filter(m => !m.fuera).flatMap(m => (m.huecos || []).map(h => ({
        p: [m.a[0] + m.u[0] * h.s0, m.a[1] + m.u[1] * h.s0],
        q: [m.a[0] + m.u[0] * h.s1, m.a[1] + m.u[1] * h.s1],
        desde: h.desde, puerta: !!h.puerta || h.desde <= 0.05,
    })));
    const limiteArriba = (a, b) => {
        const cerca = huecosArriba.filter(h => aSegmento(h.p, a, b).d < 0.3 && aSegmento(h.q, a, b).d < 0.3);
        if (!cerca.length) return null;
        if (cerca.some(h => h.puerta)) return 'puerta';
        return Math.min(...cerca.map(h => h.desde)) - 0.15;
    };
    return regiones.map(r => tejadoDeRegion(r, { z, clasificar, limiteArriba })).filter(Boolean);
}

/**
 * Las caras de un muro en sus coordenadas LOCALES: `s` a lo largo, `h` en
 * altura, `d` en profundidad (0 = cara exterior, `t` = interior).
 *
 * Devuelve el contorno del paño (con las puertas como MUESCAS desde el suelo:
 * un agujero que toca el borde no se triangula) y los agujeros de las ventanas.
 */
export function contornoDelMuro(m) {
    const { L, alto } = m;
    const desdeSuelo = m.huecos.filter(h => h.desde <= 0.001).sort((a, b) => a.s0 - b.s0);
    const enAlto = m.huecos.filter(h => h.desde > 0.001);
    const contorno = [[0, 0]];
    desdeSuelo.forEach(h => {
        contorno.push([h.s0, 0], [h.s0, h.hasta], [h.s1, h.hasta], [h.s1, 0]);
    });
    contorno.push([L, 0], [L, alto], [0, alto]);
    const agujeros = enAlto.map(h => [[h.s0, h.desde], [h.s0, h.hasta], [h.s1, h.hasta], [h.s1, h.desde]]);
    return { contorno, agujeros };
}

/**
 * De lo local del muro (s, h, d) al lienzo con altura: `[x, y, z]`, con la
 * cara interior cortada a inglete en las puntas.
 */
export function aLienzo(m, s, h, d) {
    const t = m.t || 1;
    const dd = d + (m.desplazamiento || 0);
    let ss = s;
    if (s <= 1e-6) ss = s + m.eIni * (d / t);
    else if (s >= m.L - 1e-6) ss = s + m.eFin * (d / t);
    return [m.a[0] + m.u[0] * ss + m.n[0] * dd, m.a[1] + m.u[1] * ss + m.n[1] * dd, m.z + h];
}

/** El centro de la escena y el radio de la esfera que la contiene. */
export function esferaDe(caja) {
    const c = [(caja.x0 + caja.x1) / 2, (caja.y0 + caja.y1) / 2, (caja.z0 + caja.z1) / 2];
    const r = Math.max(1, Math.hypot(caja.x1 - caja.x0, caja.y1 - caja.y0, caja.z1 - caja.z0) / 2);
    return { centro: c, radio: r };
}

export default { construirEscena, tejadosDePlanta, huellaDeMuros, contornoDelMuro, aLienzo, esferaDe,
                 areaFirmada, dentroDe, dentroDeHuella, puntoInterior, GROSOR, FORJADO, SEPARACION };
