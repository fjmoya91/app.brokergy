/**
 * El TEJADO INCLINADO del visor 3D, SIN three.js y sin React.
 *
 * Es COSMÉTICO como todo el 3D: nada de aquí va al `.cex` ni se guarda. Lo usa
 * `escena3d.js` (que decide QUÉ huella lleva tejado) y lo pinta
 * `components/Edificio3D.jsx`. Se prueba sin WebGL con
 * `node implementation/backend/scripts/test_tejado3d.mjs`.
 *
 * Cómo se decide la forma (2026-11-30):
 * - El tejado de una huella es su ESQUELETO RECTO: cada lado del contorno es un
 *   faldón con la MISMA pendiente (30 %, ≈17°), así que un rectángulo sale a
 *   cuatro aguas y una L o una T, con sus limatesas y limahoyas, sin tener que
 *   trocearla en rectángulos. Vale para cualquier ángulo (los de Catastro no
 *   son rectos), no solo para formas en escuadra.
 * - Un lado que da contra una MEDIANERA no vierte agua al vecino: su faldón se
 *   sustituye por la prolongación de los faldones de al lado (la envolvente de
 *   sus planos) y en la medianera queda un HASTIAL vertical. Un rectángulo
 *   entre dos medianeras sale a dos aguas, uno con tres, a un agua.
 * - Contra la pared de la planta de ARRIBA (lo que queda al descubierto de una
 *   planta más grande que la de encima) pasa lo mismo, sin hastial (lo tapa la
 *   pared) y con la pendiente rebajada para no tapar las ventanas de arriba;
 *   si en esa pared hay una PUERTA, es una terraza: plana con peto.
 * - El alero sale 0,30 m por los lados que vierten, con su canto.
 * - Robustez por encima de ambición: el resultado se COMPRUEBA (las caras
 *   cubren exactamente la huella, cada vértice está en su plano, nada por
 *   debajo del forjado ni por encima de 3,2 m). Si algo no cuadra —también con
 *   un patio dentro—, cubierta PLANA con un peto bajo; nunca un tejado roto.
 *
 * Coordenadas: las del lienzo del plano (X al este, Y al sur, en metros); la
 * altura `z` es absoluta (la de la escena). Los anillos van con área POSITIVA
 * (`areaFirmada` de escena3d): el interior queda a la izquierda de cada lado
 * según `(-dy, dx)`.
 */

//: Pendiente del tejado (30 % ≈ 17°), vuelo del alero y canto del tejado, en m.
export const PENDIENTE = 0.30;
export const ALERO = 0.30;
export const CANTO_TEJADO = 0.10;
//: El peto de la cubierta plana de respaldo.
export const PETO = { alto: 0.45, grueso: 0.15 };
//: Más alto que esto, el tejado es de una nave o de un bloque: plano.
const ALTO_MAX = 3.2;
//: Lo que se deja como máximo de tejado contra la pared de la planta de
//: arriba si no hay ventanas que lo limiten.
const ALTO_CONTRA_ARRIBA = 1.5;
//: Por debajo de esta pendiente un tejado ya no se lee como tejado.
const PENDIENTE_MIN = 0.08;
//: Una huella más pequeña que esto no lleva tejado (se queda la losa).
const AREA_MIN = 1.5;

// ─── Geometría plana ─────────────────────────────────────────────────────────

const resta = (a, b) => [a[0] - b[0], a[1] - b[1]];
const punto = (a, b) => a[0] * b[0] + a[1] * b[1];
const cruz = (a, b) => a[0] * b[1] - a[1] * b[0];
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function area(anillo) {
    let s = 0;
    for (let i = 0, n = anillo.length; i < n; i++) {
        const p = anillo[i], q = anillo[(i + 1) % n];
        s += p[0] * q[1] - q[0] * p[1];
    }
    return s / 2;
}

function dentro(anillo, x, y) {
    let d = false;
    for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
        const [xi, yi] = anillo[i], [xj, yj] = anillo[j];
        if (((yi > y) !== (yj > y)) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) d = !d;
    }
    return d;
}

/** Distancia de un punto a un segmento, y el parámetro de su proyección. */
export function aSegmento(p, a, b) {
    const ab = resta(b, a);
    const L2 = punto(ab, ab) || 1e-12;
    const t = Math.max(0, Math.min(1, punto(resta(p, a), ab) / L2));
    return { d: dist(p, [a[0] + ab[0] * t, a[1] + ab[1] * t]), t };
}

/**
 * Limpia un anillo: fuera los puntos repetidos y los que apenas se salen de la
 * recta de sus vecinos (los quiebros de centímetros de Catastro, que darían
 * faldones de juguete), y con área positiva.
 */
export function simplificar(anillo, tol = 0.03) {
    let r = (anillo || []).map(p => [Number(p[0]), Number(p[1])]).filter(p => Number.isFinite(p[0]) && Number.isFinite(p[1]));
    if (r.length && dist(r[0], r[r.length - 1]) < 1e-9) r.pop();
    let cambio = true;
    while (cambio && r.length > 3) {
        cambio = false;
        for (let i = 0; i < r.length && r.length > 3; i++) {
            const p = r[(i - 1 + r.length) % r.length], q = r[i], s = r[(i + 1) % r.length];
            if (dist(p, q) < 0.05 || aSegmento(q, p, s).d < tol) { r.splice(i, 1); cambio = true; i--; }
        }
    }
    if (r.length < 3) return null;
    if (area(r) < 0) r = r.reverse();
    return r;
}

/** Recorta un polígono por el semiplano `a·x + b·y <= c` (Sutherland–Hodgman). */
function recortar(poli, a, b, c) {
    const out = [];
    const f = p => a * p[0] + b * p[1] - c;
    for (let i = 0; i < poli.length; i++) {
        const p = poli[i], q = poli[(i + 1) % poli.length];
        const fp = f(p), fq = f(q);
        if (fp <= 1e-9) out.push(p);
        if ((fp < -1e-9 && fq > 1e-9) || (fp > 1e-9 && fq < -1e-9)) {
            const k = fp / (fp - fq);
            out.push([p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]);
        }
    }
    return out;
}

// ─── El esqueleto recto ──────────────────────────────────────────────────────

/**
 * El ESQUELETO RECTO de un anillo sin agujeros: el frente de onda de los lados
 * avanzando hacia dentro a la misma velocidad, evento a evento (un lado que se
 * consume o un vértice cóncavo que parte el frente). Las huellas tienen pocos
 * vértices, así que tras cada evento se vuelve a calcular todo: más lento que
 * una cola de prioridades, mucho más difícil de romper.
 *
 * Devuelve, por cada lado del anillo, el contorno de su faldón como puntos
 * `[x, y, t]` (`t` = distancia al lado = altura / pendiente), o `null`.
 */
export function esqueletoRecto(anillo) {
    const n = anillo.length;
    const ar = anillo.map((a, i) => {
        const b = anillo[(i + 1) % n];
        const L = dist(a, b);
        const d = [(b[0] - a[0]) / L, (b[1] - a[1]) / L];
        return { a, b, d, n: [-d[1], d[0]] };
    });
    const segs = ar.map(e => [[[e.a[0], e.a[1], 0], [e.b[0], e.b[1], 0]]]);
    const anota = (cara, p, q) => {
        if (Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-9) segs[cara].push([p, q]);
    };
    const vert = (p, t, eL, eR) => {
        const n1 = ar[eL].n, n2 = ar[eR].n;
        const den = 1 + punto(n1, n2);
        const v = den > 1e-9 ? [(n1[0] + n2[0]) / den, (n1[1] + n2[1]) / den] : null;
        return { p, t, eL, eR, v, reflejo: cruz(ar[eL].d, ar[eR].d) < -1e-9 };
    };
    const pos = (V, t) => (!V.v || t - V.t < 1e-13) ? V.p
        : [V.p[0] + V.v[0] * (t - V.t), V.p[1] + V.v[1] * (t - V.t)];
    const traza = (V, T) => {                 // el recorrido de un vértice, a sus dos caras
        const P = pos(V, T);
        const a = [V.p[0], V.p[1], V.t], b = [P[0], P[1], T];
        anota(V.eL, a, b); anota(V.eR, a, b);
        return P;
    };

    let lavs = [anillo.map((p, i) => vert(p, 0, (i - 1 + n) % n, i))];
    let T = 0;

    const cerrar = (lav) => {
        const P = lav.map(V => traza(V, T));
        lav.forEach((V, i) => {
            const W = lav[(i + 1) % lav.length];
            if (lav.length > 1 && W !== V) anota(V.eR, [P[i][0], P[i][1], T], [P[(i + 1) % lav.length][0], P[(i + 1) % lav.length][1], T]);
        });
    };
    // Un vértice entre dos lados OPUESTOS (el frente se ha quedado sin ancho
    // en una punta): se cose con el vecino más cercano, que está en la misma recta.
    const coser = (lav) => {
        for (let guarda = 0; guarda < 50 && lav.length >= 3; guarda++) {
            const i = lav.findIndex(V => !V.v);
            if (i < 0) return lav;
            const C = lav[i], P = lav[(i - 1 + lav.length) % lav.length], N = lav[(i + 1) % lav.length];
            const pc = pos(C, T), pp = pos(P, T), pn = pos(N, T);
            const dP = dist(pc, pp), dN = dist(pc, pn);
            if (Math.abs(dP - dN) < 1e-7) {
                anota(C.eL, [pc[0], pc[1], T], [pp[0], pp[1], T]); anota(C.eR, [pc[0], pc[1], T], [pp[0], pp[1], T]);
                traza(P, T); traza(N, T);
                const M = vert(pp, T, P.eL, N.eR);
                lav = lav.filter(V => V !== C && V !== N).map(V => (V === P ? M : V));
            } else if (dN < dP) {
                anota(C.eL, [pc[0], pc[1], T], [pn[0], pn[1], T]); anota(C.eR, [pc[0], pc[1], T], [pn[0], pn[1], T]);
                traza(N, T);
                const M = vert(pn, T, C.eL, N.eR);
                lav = lav.filter(V => V !== C).map(V => (V === N ? M : V));
            } else {
                anota(C.eL, [pc[0], pc[1], T], [pp[0], pp[1], T]); anota(C.eR, [pc[0], pc[1], T], [pp[0], pp[1], T]);
                traza(P, T);
                const M = vert(pp, T, P.eL, C.eR);
                lav = lav.filter(V => V !== C).map(V => (V === P ? M : V));
            }
        }
        return lav;
    };

    for (let paso = 0; paso < 400; paso++) {
        // Lo que ya no tiene superficie, se cierra.
        lavs = lavs.map(coser).filter((lav) => {
            if (lav.length < 3 || Math.abs(area(lav.map(V => pos(V, T)))) < 1e-6) { cerrar(lav); return false; }
            return true;
        });
        if (!lavs.length) break;

        let mejor = null;
        const propon = (ev) => { if (!mejor || ev.t < mejor.t - 1e-10 || (Math.abs(ev.t - mejor.t) <= 1e-10 && ev.tipo === 'lado' && mejor.tipo !== 'lado')) mejor = ev; };
        lavs.forEach((lav, li) => {
            const m = lav.length;
            for (let i = 0; i < m; i++) {
                const A = lav[i], B = lav[(i + 1) % m];
                if (!A.v || !B.v) continue;
                const d = ar[A.eR].d;
                const pA = pos(A, T), pB = pos(B, T);
                const den = punto(resta(A.v, B.v), d);
                if (den <= 1e-12) continue;
                const tau = punto(resta(pB, pA), d) / den;
                if (tau < -1e-7) continue;
                propon({ tipo: 'lado', t: T + Math.max(0, tau), li, i });
            }
            for (let iv = 0; iv < m; iv++) {
                const V = lav[iv];
                if (!V.reflejo || !V.v) continue;
                const pV = pos(V, T);
                for (let j = 0; j < m; j++) {
                    const A = lav[j], B = lav[(j + 1) % m];
                    if (A === V || B === V) continue;
                    const e = ar[A.eR];
                    const d0 = punto(resta(pV, pos(A, T)), e.n);
                    const ritmo = 1 - punto(V.v, e.n);
                    if (ritmo <= 1e-9 || d0 < -1e-7) continue;
                    const tau = Math.max(0, d0 / ritmo);
                    const X = [pV[0] + V.v[0] * tau, pV[1] + V.v[1] * tau];
                    const A2 = pos(A, T + tau), B2 = pos(B, T + tau);
                    const AB = resta(B2, A2);
                    const L2 = punto(AB, AB);
                    if (L2 < 1e-14) continue;
                    const u = punto(resta(X, A2), AB) / L2;
                    if (u < -1e-6 || u > 1 + 1e-6) continue;
                    propon({ tipo: 'parte', t: T + tau, li, iv, j });
                }
            }
        });
        if (!mejor) return null;
        T = mejor.t;
        const lav = lavs[mejor.li];
        const m = lav.length;
        if (mejor.tipo === 'lado') {
            const A = lav[mejor.i], B = lav[(mejor.i + 1) % m];
            const X = traza(A, T);
            traza(B, T);
            const C = vert(X, T, A.eL, B.eR);
            const nuevo = [];
            for (let k = 0; k < m; k++) {
                const V = lav[k];
                if (V === A) nuevo.push(C);
                else if (V !== B) nuevo.push(V);
            }
            lavs[mejor.li] = nuevo;
        } else {
            const V = lav[mejor.iv];
            const A = lav[mejor.j];
            const e = A.eR;
            const X = traza(V, T);
            const V1 = vert(X, T, V.eL, e);
            const V2 = vert(X, T, e, V.eR);
            const uno = [V1], dos = [V2];
            for (let k = (mejor.j + 1) % m; k !== mejor.iv; k = (k + 1) % m) uno.push(lav[k]);
            for (let k = (mejor.iv + 1) % m; k !== (mejor.j + 1) % m; k = (k + 1) % m) dos.push(lav[k]);
            lavs.splice(mejor.li, 1, uno, dos);
        }
        if (paso === 399) return null;
    }
    if (lavs.length) return null;

    // Cada cara: su lado y los tramos que la cierran, encadenados en un anillo.
    const caras = [];
    for (let c = 0; c < n; c++) {
        const lista = segs[c].slice(1);
        const anilloC = [segs[c][0][0], segs[c][0][1]];
        const inicio = segs[c][0][0];
        const igual = (p, q) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-6;
        let actual = segs[c][0][1];
        let cerrado = false;
        const tope = lista.length + 2;
        for (let guarda = 0; guarda < tope; guarda++) {
            if (igual(actual, inicio) && anilloC.length > 2) { cerrado = true; break; }
            const k = lista.findIndex(s => igual(s[0], actual) || igual(s[1], actual));
            if (k < 0) break;
            const s = lista.splice(k, 1)[0];
            actual = igual(s[0], actual) ? s[1] : s[0];
            if (igual(actual, inicio)) { cerrado = true; break; }
            anilloC.push(actual);
        }
        if (!cerrado || anilloC.length < 3) return null;
        caras.push(anilloC);
    }
    return { aristas: ar, caras };
}

/** Lo que el esqueleto tiene que cumplir para pintarse. */
function esqueletoValido(anillo, sk) {
    if (!sk) return false;
    const A = area(anillo);
    let suma = 0;
    for (let c = 0; c < sk.caras.length; c++) {
        const cara = sk.caras[c];
        const e = sk.aristas[c];
        suma += Math.abs(area(cara));
        for (const p of cara) {
            if (!Number.isFinite(p[2]) || p[2] < -1e-6) return false;
            // Cada vértice, en el plano de su lado: altura = distancia al lado.
            if (Math.abs(punto(resta(p, e.a), e.n) - p[2]) > 2e-3) return false;
            if (!dentro(anillo, p[0], p[1]) && Math.min(...anillo.map((q, i) => aSegmento(p, q, anillo[(i + 1) % anillo.length]).d)) > 2e-3) return false;
        }
    }
    return Math.abs(suma - A) <= A * 0.005 + 0.01;
}

/** El esqueleto y, si no sale limpio, el mismo con los vértices movidos 2 mm. */
function esqueletoSeguro(anillo) {
    const sk = esqueletoRecto(anillo);
    if (esqueletoValido(anillo, sk)) return { anillo, sk };
    for (const semilla of [1, 2, 3]) {
        const movido = anillo.map(([x, y], i) => {
            const k = Math.sin((i + 1) * 12.9898 * semilla) * 43758.5453;
            const f = k - Math.floor(k);
            return [x + (f - 0.5) * 0.004, y + ((f * 7.31) % 1 - 0.5) * 0.004];
        });
        const sk2 = esqueletoRecto(movido);
        if (esqueletoValido(movido, sk2)) return { anillo: movido, sk: sk2 };
    }
    return null;
}

// ─── El tejado de una huella ─────────────────────────────────────────────────

/**
 * El tejado de UNA región (una huella o lo que queda al descubierto de ella).
 *
 * @param {{exterior:number[][], agujeros?:number[][][]}} region
 * @param {object} o
 * @param {number} o.z           cota de arranque (la cara de arriba del forjado)
 * @param {(a:number[], b:number[]) => 'alero'|'medianera'|'arriba'} [o.clasificar]
 *                               qué hay en cada lado (por defecto, todo alero)
 * @param {(a:number[], b:number[]) => number|'puerta'|null} [o.limiteArriba]
 *                               para un lado contra la planta de arriba: lo que
 *                               puede subir el tejado (el alféizar más bajo) o
 *                               'puerta' si se sale por ahí a la cubierta
 * @returns {null | {tipo:'plano', motivo, z, peto:[{a,b,n}]} |
 *           {tipo:'inclinado', z, pendiente, piezas:[{puntos,eje}], hastiales:[{puntos}],
 *            cantos:[{puntos}], aristas:[[p,q]], alto}}
 */
export function tejadoDeRegion(region, { z = 0, clasificar = null, limiteArriba = null,
                                         pendiente = PENDIENTE, alero = ALERO } = {}) {
    const anillo0 = simplificar(region?.exterior);
    if (!anillo0 || area(anillo0) < AREA_MIN) return null;
    const plano = (motivo, an = anillo0) => ({
        tipo: 'plano', motivo, z,
        peto: an.map((a, i) => {
            const b = an[(i + 1) % an.length];
            const L = dist(a, b) || 1;
            return { a, b, n: [-(b[1] - a[1]) / L, (b[0] - a[0]) / L] };
        }),
    });
    if ((region.agujeros || []).some(h => h && h.length >= 3)) return plano('patio');

    const clases0 = anillo0.map((a, i) => (clasificar ? clasificar(a, anillo0[(i + 1) % anillo0.length]) : 'alero') || 'alero');
    if (!clases0.includes('alero')) return plano('sin-aleros');
    // Una puerta en la pared de arriba que da a esta cubierta: es una TERRAZA.
    const limites = clases0.map((c, i) => (c === 'arriba' && limiteArriba
        ? limiteArriba(anillo0[i], anillo0[(i + 1) % anillo0.length]) : null));
    if (limites.includes('puerta')) return plano('terraza');

    const res = esqueletoSeguro(anillo0);
    if (!res) return plano('forma');
    const { anillo, sk } = res;
    const ar = sk.aristas;
    const n = anillo.length;
    const clases = clases0;
    const h = (j, p) => punto(resta(p, ar[j].a), ar[j].n);

    // ── Los HASTIALES: los faldones que no vierten se rellenan con la
    //    prolongación de los de al lado ──────────────────────────────────────
    const llave = (p) => `${p[0].toFixed(4)},${p[1].toFixed(4)}`;
    const ladoDe = new Map();          // tramo de cara → caras que lo tienen
    sk.caras.forEach((cara, c) => cara.forEach((p, i) => {
        const q = cara[(i + 1) % cara.length];
        const k = [llave(p), llave(q)].sort().join('|');
        if (!ladoDe.has(k)) ladoDe.set(k, new Set());
        ladoDe.get(k).add(c);
    }));
    const vecinos = sk.caras.map(() => new Set());
    ladoDe.forEach((cs) => cs.forEach(a => cs.forEach(b => { if (a !== b) vecinos[a].add(b); })));

    const sinAgua = new Set(clases.map((c, i) => (c !== 'alero' ? i : -1)).filter(i => i >= 0));
    // Las piezas finales: { poli2D, plano j, t por vértice }.
    const piezas = [];
    const rellenas = new Set();          // caras sustituidas por la prolongación
    const vistos = new Set();
    for (const g of sinAgua) {
        if (vistos.has(g)) continue;
        // El racimo de faldones sin agua que se tocan.
        const racimo = [];
        const pila = [g];
        vistos.add(g);
        while (pila.length) {
            const c = pila.pop();
            racimo.push(c);
            vecinos[c].forEach(v => { if (sinAgua.has(v) && !vistos.has(v)) { vistos.add(v); pila.push(v); } });
        }
        // Los planos que lo rodean (sin repetir el mismo plano dos veces).
        const K = [];
        racimo.forEach(c => vecinos[c].forEach((v) => {
            if (sinAgua.has(v) || K.includes(v)) return;
            const dup = K.some(k => Math.abs(punto(ar[k].n, ar[v].n) - 1) < 1e-9
                && Math.abs(punto(ar[k].a, ar[k].n) - punto(ar[v].a, ar[v].n)) < 1e-6);
            if (!dup) K.push(v);
        }));
        if (!K.length) continue;
        const env = p => Math.min(...K.map(k => h(k, p)));
        const nuevas = [];
        let bien = true;
        for (const c of racimo) {
            const base = sk.caras[c].map(p => [p[0], p[1]]);
            let suma = 0;
            for (const j of K) {
                let poli = base;
                for (const k of K) {
                    if (k === j || !poli.length) continue;
                    // h_j(p) − h_k(p) ≤ 0, lineal en p.
                    const a = ar[j].n[0] - ar[k].n[0], b = ar[j].n[1] - ar[k].n[1];
                    const cte = punto(ar[j].a, ar[j].n) - punto(ar[k].a, ar[k].n);
                    poli = recortar(poli, a, b, cte);
                }
                if (poli.length >= 3 && Math.abs(area(poli)) > 1e-6) {
                    suma += Math.abs(area(poli));
                    if (poli.some(p => h(j, p) < -1e-4)) bien = false;
                    nuevas.push({ poli, j, de: c });
                }
            }
            if (Math.abs(suma - Math.abs(area(base))) > Math.abs(area(base)) * 0.01 + 1e-3) bien = false;
            // Que case con los faldones que se quedan: en cada tramo que comparte
            // con uno de ellos, la prolongación tiene que llegar a la misma altura.
            const cara = sk.caras[c];
            cara.forEach((p, i) => {
                const q = cara[(i + 1) % cara.length];
                const cs = ladoDe.get([llave(p), llave(q)].sort().join('|'));
                if (![...(cs || [])].some(o => o !== c && !sinAgua.has(o))) return;
                if (Math.abs(env(p) - p[2]) > 2e-3 || Math.abs(env(q) - q[2]) > 2e-3) bien = false;
            });
        }
        if (!bien) continue;               // se queda a cuatro aguas: mejor eso que roto
        racimo.forEach(c => rellenas.add(c));
        nuevas.forEach(x => piezas.push({ poli: x.poli, j: x.j, t: x.poli.map(p => h(x.j, p)) }));
        racimo.forEach(c => { ar[c].K = K; });
    }
    sk.caras.forEach((cara, c) => {
        if (!rellenas.has(c)) piezas.push({ poli: cara.map(p => [p[0], p[1]]), j: c, t: cara.map(p => p[2]) });
    });

    // El perfil de la cubierta sobre un lado sin agua (el del hastial).
    const perfil = (i) => {
        const K = ar[i].K;
        if (!K) return null;
        const a = ar[i].a, b = ar[i].b;
        const en = u => [a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u];
        const lin = K.map(k => ({ al: h(k, a), be: h(k, b) - h(k, a) }));
        const us = [0, 1];
        for (let x = 0; x < lin.length; x++) {
            for (let y = x + 1; y < lin.length; y++) {
                const den = lin[x].be - lin[y].be;
                if (Math.abs(den) < 1e-12) continue;
                const u = (lin[y].al - lin[x].al) / den;
                if (u > 1e-6 && u < 1 - 1e-6) us.push(u);
            }
        }
        us.sort((p, q) => p - q);
        return us.map(u => { const p = en(u); return [p[0], p[1], Math.max(0, Math.min(...K.map(k => h(k, p))))]; });
    };

    // ── La pendiente: la de siempre, rebajada contra la planta de arriba ──
    let s = pendiente;
    clases.forEach((c, i) => {
        if (c !== 'arriba' || !ar[i].K) return;
        const tope = Number.isFinite(limites[i]) ? Math.max(0.3, limites[i]) : ALTO_CONTRA_ARRIBA;
        const pf = perfil(i);
        const alto = Math.max(0, ...pf.map(p => p[2]));
        if (alto > 1e-6) s = Math.min(s, tope / alto);
    });
    if (s < PENDIENTE_MIN) return plano('terraza');
    const tMax = Math.max(0, ...piezas.flatMap(p => p.t));
    if (tMax * s > ALTO_MAX) return plano('ancho');

    // ── El ALERO: los lados que vierten salen `alero` m, por la bisectriz o
    //    hasta la recta del lado sin agua de al lado ─────────────────────────
    const conAlero = i => clases[i] === 'alero';
    const fuera = anillo.map((A, k) => {
        const ip = (k - 1 + n) % n, inx = k;
        const ap = conAlero(ip), an = conAlero(inx);
        if (!ap && !an) return null;
        const corta = (e, g) => {          // recta de e desplazada hacia fuera ∩ recta de g
            const o = [ar[e].a[0] - ar[e].n[0] * alero, ar[e].a[1] - ar[e].n[1] * alero];
            const den = cruz(ar[e].d, ar[g].d);
            if (Math.abs(den) < 0.17) return [A[0] - ar[e].n[0] * alero, A[1] - ar[e].n[1] * alero];
            const tt = cruz(resta(ar[g].a, o), ar[g].d) / den;
            const X = [o[0] + ar[e].d[0] * tt, o[1] + ar[e].d[1] * tt];
            return dist(X, A) > 3 * alero ? [A[0] - ar[e].n[0] * alero, A[1] - ar[e].n[1] * alero] : X;
        };
        if (ap && an) {
            const n1 = ar[ip].n, n2 = ar[inx].n;
            const den = 1 + punto(n1, n2);
            let v = den > 1e-6 ? [(n1[0] + n2[0]) / den, (n1[1] + n2[1]) / den] : n2;
            const L = Math.hypot(v[0], v[1]);
            if (L > 3) v = [v[0] * 3 / L, v[1] * 3 / L];
            return [A[0] - v[0] * alero, A[1] - v[1] * alero];
        }
        return ap ? corta(ip, inx) : corta(inx, ip);
    });
    const vuelos = [];
    for (let i = 0; i < n; i++) {
        if (!conAlero(i)) continue;
        const j = (i + 1) % n;
        const A2 = fuera[i], B2 = fuera[j];
        if (!A2 || !B2) continue;
        const poli = [anillo[i], anillo[j], B2, A2];
        piezas.push({ poli, j: i, t: poli.map(p => h(i, p)), vuelo: true });
        vuelos.push([A2, B2, i]);
    }

    // ── Salida en cotas absolutas ───────────────────────────────────────────
    const Z = t => z + s * t;
    const eje = j => ({ o: ar[j].a, d: ar[j].d, n: ar[j].n });
    const salidaPiezas = piezas.map(pz => ({
        puntos: pz.poli.map((p, k) => [p[0], p[1], Z(pz.t[k])]),
        eje: eje(pz.j), vuelo: !!pz.vuelo,
    }));
    const hastiales = [];
    clases.forEach((c, i) => {
        if (c !== 'medianera' || !ar[i].K) return;
        const pf = perfil(i);
        if (!pf || pf.every(p => p[2] < 0.02)) return;
        hastiales.push({ puntos: [[ar[i].a[0], ar[i].a[1], z], ...pf.map(p => [p[0], p[1], Z(p[2])]), [ar[i].b[0], ar[i].b[1], z]]
                         .filter((p, k, arr) => k === 0 || Math.hypot(p[0] - arr[k - 1][0], p[1] - arr[k - 1][1], p[2] - arr[k - 1][2]) > 1e-6) });
    });
    const cantos = vuelos.map(([A2, B2, i]) => {
        const za = Z(h(i, A2)), zb = Z(h(i, B2));
        return { puntos: [[A2[0], A2[1], za], [B2[0], B2[1], zb], [B2[0], B2[1], zb - CANTO_TEJADO], [A2[0], A2[1], za - CANTO_TEJADO]] };
    });

    // ── Las ARISTAS: limatesas, limahoyas, cumbreras y bordes; no las
    //    costuras entre dos trozos del MISMO plano ─────────────────────────────
    const idPlano = (j) => {
        const e = ar[j];
        return `${e.n[0].toFixed(3)},${e.n[1].toFixed(3)},${punto(e.a, e.n).toFixed(2)}`;
    };
    const tramos = new Map();
    salidaPiezas.forEach((pz, k) => {
        const pl = idPlano(piezas[k].j);
        pz.puntos.forEach((p, i) => {
            const q = pz.puntos[(i + 1) % pz.puntos.length];
            if (Math.hypot(p[0] - q[0], p[1] - q[1]) < 1e-4) return;
            const kk = [llave(p), llave(q)].sort().join('|');
            if (!tramos.has(kk)) tramos.set(kk, { p, q, planos: new Set(), veces: 0 });
            const tr = tramos.get(kk);
            tr.planos.add(pl); tr.veces++;
        });
    });
    const aristas = [];
    tramos.forEach((tr) => { if (tr.veces === 1 || tr.planos.size > 1) aristas.push([tr.p, tr.q]); });

    const alto = Math.max(...salidaPiezas.flatMap(p => p.puntos.map(q => q[2]))) - z;
    return { tipo: 'inclinado', z, pendiente: s, piezas: salidaPiezas, hastiales, cantos, aristas, alto };
}

/**
 * La altura del tejado en un punto (para posar un lucernario en su faldón):
 * `{ z, normal:[nx,ny,nz] }` en coordenadas del lienzo con la Z hacia arriba,
 * o `null` si ahí no hay faldón.
 */
export function alturaEnTejados(tejados, x, y) {
    let mejor = null;
    for (const tj of tejados || []) {
        if (tj?.tipo !== 'inclinado') continue;
        for (const pz of tj.piezas) {
            if (pz.vuelo || !dentro(pz.puntos, x, y)) continue;
            const { o, n } = pz.eje;
            const zz = tj.z + tj.pendiente * ((x - o[0]) * n[0] + (y - o[1]) * n[1]);
            if (!mejor || zz > mejor.z) {
                const s = tj.pendiente;
                const L = Math.hypot(s * n[0], s * n[1], 1);
                mejor = { z: zz, normal: [-s * n[0] / L, -s * n[1] / L, 1 / L] };
            }
        }
    }
    return mejor;
}

// ─── Unir recintos y partir tramos (para lo que queda al descubierto) ───────

/**
 * El CONTORNO de varios recintos que comparten paredes (las habitaciones de
 * una planta): se cancelan los lados que aparecen en los dos sentidos y lo que
 * queda se encadena. Salen `[{ exterior, agujeros }]` con área positiva.
 */
export function unirRecintos(recintos) {
    const k = p => `${p[0].toFixed(3)},${p[1].toFixed(3)}`;
    const lados = new Map();
    const pon = (a, b) => {
        const inv = `${k(b)}>${k(a)}`;
        if (lados.has(inv)) { lados.delete(inv); return; }
        lados.set(`${k(a)}>${k(b)}`, [a, b]);
    };
    for (const r of recintos || []) {
        const ex = r?.exterior;
        if (!ex || ex.length < 3) continue;
        const e = area(ex) >= 0 ? ex : [...ex].reverse();
        e.forEach((p, i) => pon(p, e[(i + 1) % e.length]));
        (r.agujeros || []).forEach((hh) => {
            const g = area(hh) >= 0 ? [...hh].reverse() : hh;
            g.forEach((p, i) => pon(p, g[(i + 1) % g.length]));
        });
    }
    const salen = new Map();
    lados.forEach((lado) => {
        const a = lado[0];
        if (!salen.has(k(a))) salen.set(k(a), []);
        salen.get(k(a)).push(lado);          // la MISMA referencia: `usados` va por identidad
    });
    const usados = new Set();
    const anillos = [];
    lados.forEach((lado) => {
        if (usados.has(lado)) return;
        const an = [];
        let cur = lado;
        for (let guarda = 0; guarda < 10000 && cur && !usados.has(cur); guarda++) {
            usados.add(cur);
            an.push(cur[0]);
            const din = resta(cur[1], cur[0]);
            const op = (salen.get(k(cur[1])) || []).filter(x => !usados.has(x));
            // En un vértice con varias salidas, la que gira MÁS hacia dentro.
            cur = op.sort((x, y) => {
                const gx = Math.atan2(cruz(din, resta(x[1], x[0])), punto(din, resta(x[1], x[0])));
                const gy = Math.atan2(cruz(din, resta(y[1], y[0])), punto(din, resta(y[1], y[0])));
                return gy - gx;
            })[0] || null;
        }
        if (an.length >= 3) anillos.push(an);
    });
    const ext = anillos.filter(a => area(a) > 0.05);
    const huecos = anillos.filter(a => area(a) < -0.05);
    return ext.map(e => ({
        exterior: e,
        agujeros: huecos.filter(hh => dentro(e, hh[0][0], hh[0][1]) || dentro(e, (hh[0][0] + hh[1][0]) / 2, (hh[0][1] + hh[1][1]) / 2)),
    }));
}

/**
 * Parte cada tramo donde lo toca o lo cruza otro (con `tol` m de holgura):
 * para que la planta de abajo y la de arriba formen un único grafo de recintos.
 */
export function partirSegmentos(segs, tol = 0.05) {
    const out = [];
    segs.forEach(([a, b], i) => {
        const ab = resta(b, a);
        const L = Math.hypot(ab[0], ab[1]);
        if (L < 0.01) return;
        const ts = [0, 1];
        segs.forEach(([c, d], j) => {
            if (j === i) return;
            for (const q of [c, d]) {
                const { d: dd, t } = aSegmento(q, a, b);
                if (dd < tol && t > 1e-3 && t < 1 - 1e-3) ts.push(t);
            }
            const cd = resta(d, c);
            const den = cruz(ab, cd);
            if (Math.abs(den) > 1e-9) {
                const t = cruz(resta(c, a), cd) / den;
                const u = cruz(resta(c, a), ab) / den;
                if (t > 1e-3 && t < 1 - 1e-3 && u > -1e-3 && u < 1 + 1e-3) ts.push(t);
            }
        });
        ts.sort((x, y) => x - y);
        const limpios = ts.filter((t, k) => k === 0 || (t - ts[k - 1]) * L > 0.01);
        if (limpios[limpios.length - 1] !== 1) limpios[limpios.length - 1] = 1;
        for (let k = 1; k < limpios.length; k++) {
            const p = [a[0] + ab[0] * limpios[k - 1], a[1] + ab[1] * limpios[k - 1]];
            const q = [a[0] + ab[0] * limpios[k], a[1] + ab[1] * limpios[k]];
            out.push([p, q]);
        }
    });
    return out;
}

export default { tejadoDeRegion, esqueletoRecto, alturaEnTejados, unirRecintos, partirSegmentos,
                 simplificar, area, PENDIENTE, ALERO, CANTO_TEJADO, PETO };
