/**
 * EL EDIFICIO EN 3D, con un motor 3D de verdad (three.js).
 *
 * Es el visor de la vista sencilla de la envolvente: muros con su grosor y los
 * huecos ABIERTOS (ventana con marco y vidrio, puerta con su hoja), forjados,
 * cubierta con TEJADO inclinado de teja (o plana; se puede ocultar), lucernarios
 * posados en su faldón, plantas APILADAS a su altura real
 * («Separar plantas» las despieza), aristas marcadas al estilo SketchUp, sombra
 * suave sobre el suelo y la ortofoto si está puesta. Es COSMÉTICO: lee lo mismo
 * que el 3D en SVG de `PlanoPlanta` y nada suyo va al `.cex` (regla del área:
 * «el 3D es un motor 3D de verdad»). La escena —qué se pinta y dónde— la decide
 * `logic/escena3d.js`, que no sabe nada de three y se prueba sin WebGL.
 *
 * ── CONTRATO (para engancharlo) ─────────────────────────────────────────────
 * Se carga PEREZOSO, para que three no entre en el trozo de entrada:
 *
 *   const Edificio3D = lazyWithReload(() => import('../components/Edificio3D'));
 *   <Suspense fallback={…}>
 *     <Edificio3D plano={plano} capas={aLaVez} altura={alturaPlanta}
 *                 georef={geo?.georef} satelite={verSatelite} />
 *   </Suspense>
 *
 * Props (todas opcionales salvo `plano`):
 *   plano          el objeto de `usePlanoEnvolvente`. Usa: `plantas` (con `muros[].svg`),
 *                  `muros` (estado del trabajo por id: huecos, tipo_manual, excluida…),
 *                  `sel`, `elegir(id)`, `tipoDe`, `estadoDe`, `lucernarios`, `contexto`.
 *   capas          las plantas a pintar, de abajo arriba (lo mismo que `capas` del 3D en
 *                  SVG). Sin ellas, `plano.plantas`.
 *   altura         altura LIBRE de planta en m (la de la ficha). Por defecto 2,8.
 *   seleccion      id de la pared elegida. Por defecto `plano.sel`.
 *   onSeleccionar  (id) => …  al pulsar una pared (sin arrastrar). Por defecto `plano.elegir`.
 *                  Un clic limpio en vacío llama con `null` solo si `deseleccionarEnVacio`.
 *   deseleccionarEnVacio  false por defecto: un clic en el cielo no suelta la pared.
 *   zonas          lo que no es vivienda dentro de una planta, YA en el lienzo:
 *                  `[{ puntos:[[x,y]…], nivel?, planta?, uso? }]` → volumen gris tenue.
 *   georef, satelite   la ortofoto del PNOA como suelo (regla 91), con su atribución.
 *   separar, cubierta  estado inicial de los dos mandos (por defecto apiladas y con cubierta).
 *   tejado         'inclinado' | 'plano' para forzarlo; sin él, lo último elegido en
 *                  este navegador (`localStorage`) o inclinado. La forma la decide
 *                  `logic/tejado3d.js` (esqueleto recto, hastial en la medianera) y su
 *                  mando «Tejado: Inclinado | Plano» va SIEMPRE dentro del 3D.
 *   onListo        (api) => …  `{ render, vista(nombre), girar(grados), encuadrar(),
 *                  setCubierta(b), setSeparar(b), setTejado(v), lienzo }`; nombres de vista: 'planta',
 *                  'NE', 'SE', 'SO', 'NO'. Lo usa el banco de pruebas para capturar.
 *   className      clases del contenedor (ocupa el 100 % de su caja: dale alto).
 *
 * Coordenadas: las del plano (X al ESTE, Y al SUR, en metros) pasan a three
 * como (x, altura, y): el norte es −Z. La vista de partida es la isométrica
 * del 3D en SVG (`CAMARA_ISO`: desde el sureste, 35°), así que se ve igual.
 *
 * Rendimiento: se pinta BAJO DEMANDA (al mover la cámara o cambiar los datos),
 * nunca en bucle; `devicePixelRatio` hasta 2; al desmontar se libera todo
 * (geometrías, materiales, texturas y el renderer). Sin WebGL, un aviso.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Eye, EyeOff, Layers, RotateCcw, RotateCw, Scan, Square, Box } from 'lucide-react';
import { aLienzo, construirEscena, contornoDelMuro, esferaDe, FORJADO } from '../logic/escena3d';
import { PETO } from '../logic/tejado3d';
import { ATRIBUCION_PNOA, teselasOrtofoto } from '../logic/ortofoto';
import { CAMARA_ISO } from '../logic/geometriaPlano';

// ─── Colores ────────────────────────────────────────────────────────────────

//: Los del tipo de pared son los del plano (`COLOR_TIPO` de PlanoPlanta): se
//: leen del tema para que sean EL MISMO color en el 2D, las fichas y aquí.
const TOKEN_TIPO = { FACHADA: '--success', MEDIANERA: '--info' };
const RESPALDO_TIPO = { FACHADA: '#00C853', MEDIANERA: '#29B6F6', PARTICION_VERTICAL: '#e0559b' };
//: Las caras van CLARAS en los dos temas, como en SketchUp: el color del tipo
//: es un tinte y el canto de arriba, no el paño entero.
const PAPEL = '#f3f1ec';
const PAPEL_DENTRO = '#e4e1db';
const CANTO = '#e9e6e0';
const LOSA = '#dedad3';
const LOSA_CANTO = '#cdc8c0';
const MARCO = '#fbfbfa';
const VIDRIO = '#8fc1de';
const HOJA = '#b5763a';          // la puerta, en el marrón del plano (COLOR_HUECO.puerta)
const ARISTA = '#23262b';
const ELEGIDA = '#FFA000';       // --brand-primary
const MEZCLA = { cara: 0.12, canto: 0.9, sinMirar: 0.10, elegida: 0.5, encima: 0.16, resaltada: 0.32 };
//: El tejado: teja cerámica apagada (no el naranja de marca) y su canto, más oscuro.
const TEJA = '#b77a62';
const TEJA_CANTO = '#8c5a48';
//: Cómo se quiere ver el tejado, recordado en este navegador.
const CLAVE_TEJADO = 'brokergy.envolvente3d.tejado';

function tejadoGuardado(inicial) {
    if (inicial === 'plano' || inicial === 'inclinado') return inicial;
    try {
        const v = window.localStorage.getItem(CLAVE_TEJADO);
        if (v === 'plano' || v === 'inclinado') return v;
    } catch { /* sin almacenamiento: el de por defecto */ }
    return 'inclinado';
}

function leerToken(nombre, respaldo) {
    try {
        const v = getComputedStyle(document.documentElement).getPropertyValue(nombre).trim();
        if (!v) return respaldo;
        if (/^\d+\s+\d+\s+\d+$/.test(v)) return `rgb(${v.split(/\s+/).join(',')})`;
        return v;
    } catch { return respaldo; }
}

function esClaro() {
    try { return document.documentElement.classList.contains('theme-light'); } catch { return false; }
}

/** Mezcla dos colores en sRGB (lo que se ve), no en lineal: en lineal un
 *  13 % de blanco sobre casi negro sale ya gris medio. */
function mezcla(a, b, k) {
    const x = new THREE.Color(a).convertLinearToSRGB();
    const y = new THREE.Color(b).convertLinearToSRGB();
    return x.lerp(y, k).convertSRGBToLinear();
}

function paleta(claro) {
    const tipo = {
        FACHADA: leerToken(TOKEN_TIPO.FACHADA, RESPALDO_TIPO.FACHADA),
        MEDIANERA: leerToken(TOKEN_TIPO.MEDIANERA, RESPALDO_TIPO.MEDIANERA),
        PARTICION_VERTICAL: RESPALDO_TIPO.PARTICION_VERTICAL,
    };
    const fondo = new THREE.Color(leerToken('--bkg-base', claro ? 'rgb(237,240,244)' : 'rgb(12,14,18)'));
    // El fondo, un punto más claro que la página en oscuro (el negro puro se
    // come las sombras) y el suelo un punto distinto del cielo.
    const cielo = claro ? fondo.clone() : mezcla(fondo, '#ffffff', 0.06);
    const suelo = claro ? mezcla(fondo, '#9aa0a8', 0.22) : mezcla(fondo, '#ffffff', 0.11);
    return { tipo, cielo, suelo, gris: new THREE.Color(claro ? '#8b8f98' : '#9a9ca6') };
}

// ─── Geometría ──────────────────────────────────────────────────────────────

//: Del lienzo (x, y, altura) a three (x, altura, y).
const W = (x, y, z) => [x, z, y];

/** Un muro (un tramo) con sus huecos recortados, en una malla con colores por cara. */
function geometriaMuro(m) {
    const { contorno, agujeros } = contornoDelMuro(m);
    const forma = new THREE.Shape(contorno.map(([s, h]) => new THREE.Vector2(s, h)));
    agujeros.forEach(a => forma.holes.push(new THREE.Path(a.map(([s, h]) => new THREE.Vector2(s, h)))));
    const g = new THREE.ExtrudeGeometry(forma, { depth: m.t, bevelEnabled: false, steps: 1, curveSegments: 1 });
    const pos = g.attributes.position;
    // Qué cara es cada triángulo, en lo LOCAL (antes de colocarlo): fuera,
    // dentro, el canto de arriba, o un lateral (jambas, testeros).
    const n = pos.count;
    const clase = new Array(n);
    for (let i = 0; i < n; i += 3) {
        let fuera = true, dentro = true, arriba = true;
        for (let k = 0; k < 3; k++) {
            const h = pos.getY(i + k), d = pos.getZ(i + k);
            if (Math.abs(d) > 1e-6) fuera = false;
            if (Math.abs(d - m.t) > 1e-6) dentro = false;
            if (Math.abs(h - m.alto) > 1e-6) arriba = false;
        }
        const c = fuera ? 'fuera' : dentro ? 'dentro' : arriba ? 'arriba' : 'lado';
        clase[i] = clase[i + 1] = clase[i + 2] = c;
    }
    for (let i = 0; i < n; i++) {
        const [x, y, z] = aLienzo(m, pos.getX(i), pos.getY(i), pos.getZ(i));
        const [a, b, c] = W(x, y, z);
        pos.setXYZ(i, a, b, c);
    }
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(new Float32Array(n * 3), 3));
    g.userData.clase = clase;
    return g;
}

/** Una caja en lo LOCAL del muro: [s0,s1] × [h0,h1] × [d0,d1]. */
function cajaLocal(m, s0, s1, h0, h1, d0, d1) {
    const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
    g.deleteAttribute('uv');
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const s = s0 + (pos.getX(i) + 0.5) * (s1 - s0);
        const h = h0 + (pos.getY(i) + 0.5) * (h1 - h0);
        const d = d0 + (pos.getZ(i) + 0.5) * (d1 - d0);
        const [a, b, c] = W(...aLienzo({ ...m, eIni: 0, eFin: 0 }, s, h, d));
        pos.setXYZ(i, a, b, c);
    }
    g.deleteAttribute('normal');
    g.computeVertexNormals();
    return g;
}

/** Un paño plano en lo local del muro, a la profundidad `d`. */
function panoLocal(m, s0, s1, h0, h1, d) {
    const q = [[s0, h0], [s1, h0], [s1, h1], [s0, h1]]
        .map(([s, h]) => W(...aLienzo({ ...m, eIni: 0, eFin: 0 }, s, h, d)));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(
        [...q[0], ...q[1], ...q[2], ...q[0], ...q[2], ...q[3]], 3));
    g.computeVertexNormals();
    return g;
}

//: El marco: 6 cm de perfil, metido 6 cm desde la cara de fuera.
const PERFIL = 0.06;
const RETRANQUEO = 0.06;

/** Marco + vidrio de una ventana, o marco + hoja de una puerta. */
function piezasHueco(m, h) {
    const { s0, s1, desde, hasta, puerta } = h;
    const d0 = RETRANQUEO, d1 = RETRANQUEO + 0.08;
    const marco = [
        cajaLocal(m, s0, s0 + PERFIL, desde, hasta, d0, d1),
        cajaLocal(m, s1 - PERFIL, s1, desde, hasta, d0, d1),
        cajaLocal(m, s0, s1, hasta - PERFIL, hasta, d0, d1),
    ];
    if (!puerta) marco.push(cajaLocal(m, s0, s1, desde, desde + PERFIL, d0, d1));
    // El vierteaguas: lo que hace que una ventana se lea como ventana de lejos.
    if (!puerta && desde > 0.2) marco.push(cajaLocal(m, s0 - 0.03, s1 + 0.03, desde - 0.04, desde, -0.05, d0));
    const out = { marco: mergeGeometries(marco) };
    marco.forEach(g => g.dispose());
    if (puerta) {
        out.hoja = cajaLocal(m, s0 + PERFIL, s1 - PERFIL, 0, hasta - PERFIL, d0 + 0.02, d1 - 0.01);
    } else {
        out.vidrio = panoLocal(m, s0 + PERFIL, s1 - PERFIL, desde + PERFIL, hasta - PERFIL, (d0 + d1) / 2);
        // Un montante en medio de una ventana ancha: dos hojas, como casi todas.
        if (s1 - s0 > 1.1) {
            const c = (s0 + s1) / 2;
            out.montante = cajaLocal(m, c - PERFIL / 2, c + PERFIL / 2, desde + PERFIL, hasta - PERFIL, d0 + 0.01, d1 - 0.01);
        }
    }
    return out;
}

/** Una losa horizontal de la huella, entre z0 y z1, con colores por cara. */
function geometriaLosa(recinto, z0, z1) {
    const forma = new THREE.Shape(recinto.exterior.map(([x, y]) => new THREE.Vector2(x, y)));
    (recinto.agujeros || []).forEach(a => forma.holes.push(new THREE.Path(a.map(([x, y]) => new THREE.Vector2(x, y)))));
    const g = new THREE.ExtrudeGeometry(forma, { depth: z1 - z0, bevelEnabled: false, steps: 1, curveSegments: 1 });
    const pos = g.attributes.position;
    const n = pos.count;
    const col = new Float32Array(n * 3);
    const arriba = new THREE.Color(LOSA), lado = new THREE.Color(LOSA_CANTO);
    for (let i = 0; i < n; i += 3) {
        let plano = true;
        const d = pos.getZ(i);
        for (let k = 1; k < 3; k++) if (Math.abs(pos.getZ(i + k) - d) > 1e-6) plano = false;
        const c = plano ? arriba : lado;
        for (let k = 0; k < 3; k++) col.set([c.r, c.g, c.b], (i + k) * 3);
    }
    for (let i = 0; i < n; i++) {
        const [a, b, c] = W(pos.getX(i), pos.getY(i), z0 + pos.getZ(i));
        pos.setXYZ(i, a, b, c);
    }
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    return g;
}

/** Un prisma de un anillo (lo que no es vivienda), sin colores. */
function geometriaPrisma(anillo, z0, z1) {
    const forma = new THREE.Shape(anillo.map(([x, y]) => new THREE.Vector2(x, y)));
    const g = new THREE.ExtrudeGeometry(forma, { depth: z1 - z0, bevelEnabled: false, steps: 1, curveSegments: 1 });
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
        const [a, b, c] = W(pos.getX(i), pos.getY(i), z0 + pos.getZ(i));
        pos.setXYZ(i, a, b, c);
    }
    g.deleteAttribute('normal');
    g.deleteAttribute('uv');
    g.computeVertexNormals();
    return g;
}

// ─── El tejado (la forma la decide `logic/tejado3d.js`) ─────────────────────

/** Puntos de un polígono sin repetidos seguidos (los deja el recorte). */
function sinRepetidos(pts) {
    const out = pts.filter((p, i) => {
        const q = pts[(i - 1 + pts.length) % pts.length];
        return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) > 1e-5;
    });
    return out.length >= 3 ? out : [];
}

/** La teja: hiladas con su sombra y juntas a matajunta. Es BLANCA y la tiñe
 *  el color del material; un módulo = 0,50 m de ancho × 0,66 m (dos hiladas). */
function texturaTeja() {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    const g = c.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, 128, 128);
    for (let fila = 0; fila < 2; fila++) {
        const y0 = fila * 64;
        const gr = g.createLinearGradient(0, y0, 0, y0 + 64);
        gr.addColorStop(0, 'rgba(0,0,0,0.20)');
        gr.addColorStop(0.18, 'rgba(0,0,0,0.04)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.fillRect(0, y0, 128, 64);
        g.fillStyle = 'rgba(0,0,0,0.10)';
        for (let x = fila ? 32 : 0; x < 128; x += 64) g.fillRect(x, y0, 2, 64);
    }
    const t = new THREE.CanvasTexture(c);
    t.wrapS = THREE.RepeatWrapping;
    t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
}

/** Los faldones de un tejado, con la teja en hiladas paralelas a su alero. */
function geometriaFaldones(tj) {
    const pos = [], uv = [];
    const k = Math.sqrt(1 + tj.pendiente * tj.pendiente);
    for (const pz of tj.piezas) {
        const pts = sinRepetidos(pz.puntos);
        if (!pts.length) continue;
        const tri = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []);
        const { o, d, n } = pz.eje;
        for (const t of tri) {
            for (const i of t) {
                const p = pts[i];
                pos.push(...W(p[0], p[1], p[2]));
                const dx = p[0] - o[0], dy = p[1] - o[1];
                uv.push((dx * d[0] + dy * d[1]) / 0.5, ((dx * n[0] + dy * n[1]) * k) / 0.66);
            }
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.computeVertexNormals();
    return g;
}

/** Polígonos VERTICALES (hastiales, cantos del alero) en una malla. */
function geometriaVertical(lista) {
    const pos = [];
    for (const poli of lista) {
        const pts = sinRepetidos(poli);
        if (!pts.length) continue;
        // La dirección horizontal del paño: del primero al más lejano en planta.
        const p0 = pts[0];
        const lejos = pts.reduce((a, p) => (Math.hypot(p[0] - p0[0], p[1] - p0[1]) > Math.hypot(a[0] - p0[0], a[1] - p0[1]) ? p : a), p0);
        const L = Math.hypot(lejos[0] - p0[0], lejos[1] - p0[1]);
        if (L < 1e-4) continue;
        const u = [(lejos[0] - p0[0]) / L, (lejos[1] - p0[1]) / L];
        const tri = THREE.ShapeUtils.triangulateShape(
            pts.map(p => new THREE.Vector2((p[0] - p0[0]) * u[0] + (p[1] - p0[1]) * u[1], p[2])), []);
        for (const t of tri) for (const i of t) pos.push(...W(pts[i][0], pts[i][1], pts[i][2]));
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.computeVertexNormals();
    return g;
}

/** Las aristas que se dibujan (limatesas, limahoyas, cumbreras y bordes). */
function geometriaLineas(pares) {
    const pos = [];
    pares.forEach(([p, q]) => pos.push(...W(p[0], p[1], p[2]), ...W(q[0], q[1], q[2])));
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    return g;
}

/** El PETO de una cubierta plana: un murete por lado, hacia dentro. */
function geometriaPeto(lados, z0, alto, grueso) {
    const piezas = lados.map(({ a, b, n }) => {
        const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const u = [(b[0] - a[0]) / (L || 1), (b[1] - a[1]) / (L || 1)];
        const g = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();
        g.deleteAttribute('uv');
        const pos = g.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            const s = (pos.getX(i) + 0.5) * L, h = z0 + (pos.getY(i) + 0.5) * alto, d = (pos.getZ(i) + 0.5) * grueso;
            pos.setXYZ(i, ...W(a[0] + u[0] * s + n[0] * d, a[1] + u[1] * s + n[1] * d, h));
        }
        g.deleteAttribute('normal');
        g.computeVertexNormals();
        return g;
    });
    const g = mergeGeometries(piezas);
    piezas.forEach(p => p.dispose());
    return g;
}

// ─── Los colores de un muro según su estado ─────────────────────────────────

function pintarMuro(malla, { colorTipo, elegida, encima, sinMirar, resaltada = false }) {
    const g = malla.geometry;
    const clase = g.userData.clase;
    const col = g.attributes.color;
    const base = {
        fuera: new THREE.Color(PAPEL), dentro: new THREE.Color(PAPEL_DENTRO),
        arriba: new THREE.Color(CANTO), lado: new THREE.Color(CANTO),
    };
    const tinte = new THREE.Color(colorTipo);
    const sel = new THREE.Color(ELEGIDA);
    const c = {};
    for (const k of Object.keys(base)) {
        let v = base[k].clone();
        if (k === 'arriba') v = mezcla(v, tinte, MEZCLA.canto);
        else if (k === 'fuera') v = mezcla(v, tinte, sinMirar ? MEZCLA.sinMirar : MEZCLA.cara);
        if (elegida) v = mezcla(v, sel, k === 'arriba' ? 0.85 : MEZCLA.elegida);
        else if (resaltada) v = mezcla(v, sel, k === 'arriba' ? 0.7 : MEZCLA.resaltada);
        else if (encima) v = mezcla(v, sel, MEZCLA.encima);
        c[k] = v;
    }
    for (let i = 0; i < col.count; i++) {
        const v = c[clase[i]] || c.lado;
        col.setXYZ(i, v.r, v.g, v.b);
    }
    col.needsUpdate = true;
}

// ─── El componente ──────────────────────────────────────────────────────────

const VISTAS = {
    SE: { az: 45, alt: CAMARA_ISO.alt }, SO: { az: -45, alt: CAMARA_ISO.alt },
    NO: { az: -135, alt: CAMARA_ISO.alt }, NE: { az: 135, alt: CAMARA_ISO.alt },
    planta: { az: 0, alt: 89.6 },
};
const ARRASTRE_PX = 5;
const FOV = 32;

function webglDisponible() {
    try {
        const c = document.createElement('canvas');
        return !!(window.WebGLRenderingContext && (c.getContext('webgl2') || c.getContext('webgl')));
    } catch { return false; }
}

export default function Edificio3D({ plano, capas, altura, seleccion, onSeleccionar,
                                     deseleccionarEnVacio = false, zonas = [],
                                     georef = null, satelite = false,
                                     separar: separarInicial = false, cubierta: cubiertaInicial = true,
                                     tejado: tejadoInicial = undefined,
                                     onListo = null, mandosFuera = false, resaltar = null, className = '' }) {
    const cajaRef = useRef(null);
    const motorRef = useRef(null);       // { renderer, scene, camera, controls, … }
    const brujulaRef = useRef(null);
    const onListoRef = useRef(onListo);
    onListoRef.current = onListo;
    const [sinWebgl, setSinWebgl] = useState(false);
    const [separar, setSeparar] = useState(!!separarInicial);
    const [verCubierta, setVerCubierta] = useState(cubiertaInicial !== false);
    //: Con los mandos FUERA (vista sencilla) quien manda es el padre: lo que
    //: cambie en `separar`/`cubierta` se sigue. Dentro, son solo el inicio.
    useEffect(() => { if (mandosFuera) setSeparar(!!separarInicial); }, [mandosFuera, separarInicial]);
    useEffect(() => { if (mandosFuera) setVerCubierta(cubiertaInicial !== false); }, [mandosFuera, cubiertaInicial]);
    //: El TEJADO: inclinado (por defecto) o plano como antes. Su mando va DENTRO
    //: del 3D también con `mandosFuera`, y lo elegido se recuerda en el navegador.
    const [tejado, setTejado] = useState(() => tejadoGuardado(tejadoInicial));
    const elegirTejado = (v) => {
        setTejado(v);
        try { window.localStorage.setItem(CLAVE_TEJADO, v); } catch { /* sin almacenamiento */ }
    };
    const [encima, setEncima] = useState(null);
    const [claro, setClaro] = useState(esClaro);
    const [satEstado, setSatEstado] = useState(null);

    const sel = seleccion !== undefined ? seleccion : plano?.sel ?? null;
    //: Lo que acaba de tocar el asistente (`{ paredes: Set }`), teñido del color
    //: de marca mientras dura el resaltado del plano (12 s); se lee por ref en
    //: el efecto que construye la escena.
    const resaltadas = resaltar?.paredes || null;
    const resaltadasRef = useRef(resaltadas);
    resaltadasRef.current = resaltadas;
    const elegir = onSeleccionar || plano?.elegir || null;
    const elegirRef = useRef(elegir);
    elegirRef.current = elegir;
    const vaciaRef = useRef(deseleccionarEnVacio);
    vaciaRef.current = deseleccionarEnVacio;

    const plantas = capas?.length ? capas : (plano?.plantas || []);
    const H = Number(altura) > 0 ? Number(altura) : 2.8;

    // La ESCENA (pura): qué se pinta. Solo cambia con los datos o al despiezar.
    const escena = useMemo(() => construirEscena({
        plantas, muros: plano?.muros || null, alturaPlanta: H, separar,
        lucernarios: plano?.lucernarios || null, zonas,
        huellaBaja: plano?.contexto?.edificio || null,
        tipoDe: plano?.tipoDe, estadoDe: plano?.estadoDe, tejado,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), [plantas, plano?.muros, plano?.lucernarios, plano?.contexto, H, separar, zonas, tejado]);

    // La clave de ENCUADRE: cambia con el edificio, no con los huecos. Mientras
    // no cambie, la cámara se queda donde la dejó el usuario.
    const claveEncuadre = plantas.map(p => p.id || p.nombre).join('|') + `|${separar}`;

    // El tema: la clase `theme-light` de <html>.
    useEffect(() => {
        const obs = new MutationObserver(() => setClaro(esClaro()));
        obs.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => obs.disconnect();
    }, []);

    // ── El motor: se monta UNA vez ──────────────────────────────────────────
    useEffect(() => {
        const caja = cajaRef.current;
        if (!caja) return undefined;
        if (!webglDisponible()) { setSinWebgl(true); return undefined; }
        let renderer;
        try {
            renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
        } catch { setSinWebgl(true); return undefined; }
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.shadowMap.enabled = true;
        renderer.shadowMap.type = THREE.PCFSoftShadowMap;
        renderer.domElement.style.display = 'block';
        renderer.domElement.style.touchAction = 'none';
        renderer.domElement.setAttribute('aria-label', 'Edificio en 3D');
        caja.appendChild(renderer.domElement);

        const scene = new THREE.Scene();
        const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 2000);
        const controls = new OrbitControls(camera, renderer.domElement);
        controls.enableDamping = false;
        controls.zoomToCursor = true;
        controls.screenSpacePanning = true;
        controls.maxPolarAngle = THREE.MathUtils.degToRad(88);
        controls.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.PAN, RIGHT: THREE.MOUSE.PAN };
        controls.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };

        const hemi = new THREE.HemisphereLight('#ffffff', '#b9b4aa', 1.9);
        const sol = new THREE.DirectionalLight('#ffffff', 1.7);
        sol.castShadow = true;
        sol.shadow.mapSize.set(2048, 2048);
        sol.shadow.bias = -0.0012;
        sol.shadow.normalBias = 0.06;
        sol.shadow.radius = 3;
        scene.add(hemi, sol, sol.target);

        const edificio = new THREE.Group();
        const suelo = new THREE.Group();
        scene.add(suelo, edificio);

        const m = {
            renderer, scene, camera, controls, sol, hemi, edificio, suelo,
            pendiente: false, animacion: null, esfera: { centro: [0, 0, 0], radio: 10 },
            mallasMuro: [], cubiertas: [], texturas: [], recursos: new Set(),
            ancho: 1, alto: 1,
        };
        motorRef.current = m;

        const pintar = () => {
            renderer.render(scene, camera);
            // La brújula: el círculo del suelo visto desde la cámara (como la
            // del 3D en SVG: aguja = rumbo del norte, achatada con la altura).
            const b = brujulaRef.current;
            if (b) {
                const off = camera.position.clone().sub(controls.target);
                const az = Math.atan2(off.x, off.z);
                const alt = Math.asin(Math.min(1, Math.max(-1, off.y / (off.length() || 1))));
                const R = 20, se = Math.max(0.06, Math.sin(alt));
                const nx = R * Math.sin(az), ny = -R * Math.cos(az) * se;
                const ex = 3.4 * Math.cos(az), ey = 3.4 * Math.sin(az) * se;
                b.querySelector('[data-elipse]')?.setAttribute('ry', String(R * se));
                b.querySelector('[data-norte]')?.setAttribute('points', `${nx},${ny} ${ex},${ey} ${-ex},${-ey}`);
                b.querySelector('[data-sur]')?.setAttribute('points', `${-nx},${-ny} ${ex},${ey} ${-ex},${-ey}`);
                const n = b.querySelector('[data-n]');
                if (n) { n.setAttribute('x', String(nx * 1.42)); n.setAttribute('y', String(ny * 1.42 + (se < 0.3 ? -6 : 0))); }
            }
        };
        m.pintar = pintar;
        m.pedir = () => {
            if (m.pendiente) return;
            m.pendiente = true;
            requestAnimationFrame(() => { m.pendiente = false; if (motorRef.current === m) pintar(); });
        };
        controls.addEventListener('change', m.pedir);

        // Un viaje corto de la cámara (vistas rápidas, encuadrar): unos pocos
        // fotogramas y se para. No hay bucle en reposo.
        m.viajar = (posicion, objetivo, ms = 380) => {
            const p0 = camera.position.clone(), t0 = controls.target.clone();
            const inicio = performance.now();
            m.animacion = { id: (m.animacion?.id || 0) + 1 };
            const yo = m.animacion.id;
            const paso = (ahora) => {
                if (motorRef.current !== m || m.animacion?.id !== yo) return;
                const k = Math.min(1, (ahora - inicio) / ms);
                const e = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
                camera.position.lerpVectors(p0, posicion, e);
                controls.target.lerpVectors(t0, objetivo, e);
                camera.lookAt(controls.target);
                controls.update();
                pintar();
                if (k < 1) requestAnimationFrame(paso); else m.animacion = null;
            };
            if (ms <= 0) { camera.position.copy(posicion); controls.target.copy(objetivo); controls.update(); pintar(); return; }
            requestAnimationFrame(paso);
        };
        const distanciaEncuadre = () => {
            const r = m.esfera.radio;
            const vfov = THREE.MathUtils.degToRad(FOV);
            //: Sin medir todavía (la caja nace a 0 px dentro de un Suspense), una
            //: proporción de 1×1 mandaba la cámara al infinito: se supone 3:2.
            const aspecto = m.ancho > 2 && m.alto > 2 ? m.ancho / m.alto : 1.5;
            const hfov = 2 * Math.atan(Math.tan(vfov / 2) * aspecto);
            return (r / Math.sin(Math.min(vfov, hfov) / 2)) * 1.04;
        };
        const centro = () => new THREE.Vector3(...W(...m.esfera.centro));
        m.vista = (nombre, ms) => {
            // Antes de tener edificio no hay qué encuadrar: se apunta y la
            // aplica la primera construcción.
            if (!m.construido) { m.vistaInicial = nombre; return; }
            const v = VISTAS[nombre] || VISTAS.SE;
            const az = THREE.MathUtils.degToRad(v.az), alt = THREE.MathUtils.degToRad(v.alt);
            const d = distanciaEncuadre();
            const c = centro();
            const pos = new THREE.Vector3(Math.sin(az) * Math.cos(alt), Math.sin(alt), Math.cos(az) * Math.cos(alt))
                .multiplyScalar(d).add(c);
            m.viajar(pos, c, ms);
        };
        m.encuadrar = (ms) => {
            const c = centro();
            const dir = camera.position.clone().sub(controls.target).normalize();
            m.viajar(dir.multiplyScalar(distanciaEncuadre()).add(c), c, ms);
        };
        m.girar = (grados) => {
            const off = camera.position.clone().sub(controls.target);
            off.applyAxisAngle(new THREE.Vector3(0, 1, 0), THREE.MathUtils.degToRad(grados));
            m.viajar(controls.target.clone().add(off), controls.target.clone());
        };
        m.norteArriba = () => {
            const off = camera.position.clone().sub(controls.target);
            const horiz = Math.hypot(off.x, off.z);
            m.viajar(controls.target.clone().add(new THREE.Vector3(0, off.y, horiz)), controls.target.clone());
        };
        //: Acercar (f < 1) o alejar (f > 1) hacia el centro de la vista: lo que
        //: hacen los botones − + de la vista sencilla (la rueda va por OrbitControls).
        m.acercar = (f) => {
            const k = Number(f) > 0 ? Number(f) : 1;
            const off = camera.position.clone().sub(controls.target);
            const d = THREE.MathUtils.clamp(off.length() * k, 1.5, 1500);
            m.viajar(controls.target.clone().add(off.setLength(d)), controls.target.clone(), 200);
        };

        // ── Pulsar y pasar por encima ──────────────────────────────────────
        const rayo = new THREE.Raycaster();
        const ndc = new THREE.Vector2();
        const tocado = (ev) => {
            const r = renderer.domElement.getBoundingClientRect();
            ndc.set(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
            rayo.setFromCamera(ndc, camera);
            const hit = rayo.intersectObjects(edificio.children, true)
                .find(h => h.object.visible && h.object.userData.pulsable !== false && !(h.object.isLineSegments));
            if (!hit) return null;
            let o = hit.object;
            while (o && !o.userData.idPared && o !== edificio) o = o.parent;
            return { id: o?.userData?.idPared || null, punto: hit.point };
        };
        let abajo = null;
        const alPulsar = (ev) => { abajo = { x: ev.clientX, y: ev.clientY, boton: ev.button, t: performance.now() }; };
        const alSoltar = (ev) => {
            const a = abajo; abajo = null;
            if (!a || a.boton !== 0 || ev.button !== 0) return;
            if (Math.hypot(ev.clientX - a.x, ev.clientY - a.y) > ARRASTRE_PX) return;
            const t = tocado(ev);
            if (t?.id) elegirRef.current?.(t.id);
            else if (!t && vaciaRef.current) elegirRef.current?.(null);
        };
        let sobrePend = null;
        const alMover = (ev) => {
            if (ev.buttons) return;
            if (sobrePend) return;
            sobrePend = requestAnimationFrame(() => {
                sobrePend = null;
                if (motorRef.current !== m) return;
                const t = tocado(ev);
                const id = t?.id || null;
                renderer.domElement.style.cursor = id ? 'pointer' : 'grab';
                setEncima(prev => (prev === id ? prev : id));
            });
        };
        const alSalir = () => { setEncima(null); };
        const alDoble = (ev) => {
            const t = tocado(ev);
            if (t?.punto) {
                const delta = t.punto.clone().sub(controls.target);
                m.viajar(camera.position.clone().add(delta), t.punto.clone());
            } else m.encuadrar();
        };
        const el = renderer.domElement;
        el.addEventListener('pointerdown', alPulsar);
        el.addEventListener('pointerup', alSoltar);
        el.addEventListener('pointermove', alMover);
        el.addEventListener('pointerleave', alSalir);
        el.addEventListener('dblclick', alDoble);
        el.addEventListener('contextmenu', ev => ev.preventDefault());

        // ── Tamaño ─────────────────────────────────────────────────────────
        const medir = () => {
            const w = Math.max(1, caja.clientWidth), h = Math.max(1, caja.clientHeight);
            if (w === m.ancho && h === m.alto) return;
            m.ancho = w; m.alto = h;
            renderer.setSize(w, h, false);
            el.style.width = '100%'; el.style.height = '100%';
            camera.aspect = w / h;
            camera.updateProjectionMatrix();
            //: La primera vez que la caja tiene tamaño de verdad se reencuadra:
            //: lo construido antes se encuadró a ciegas.
            if (!m.medidoBien && w > 2 && h > 2) {
                m.medidoBien = true;
                if (m.construido) m.encuadrar();
            }
            m.pedir();
        };
        const ro = new ResizeObserver(medir);
        ro.observe(caja);
        medir();

        onListoRef.current?.({
            render: pintar, vista: (n, ms = 0) => m.vista(n, ms), girar: (g) => m.girar(g),
            encuadrar: (ms = 0) => m.encuadrar(ms), acercar: (f) => m.acercar(f),
            norteArriba: () => m.norteArriba(), lienzo: el, motor: () => m,
            setCubierta: (b) => setVerCubierta(!!b), setSeparar: (b) => setSeparar(!!b),
            setTejado: (v) => setTejado(v === 'plano' ? 'plano' : 'inclinado'),
        });

        return () => {
            motorRef.current = null;
            //: Un motor nuevo (StrictMode monta dos veces) no está encuadrado:
            //: sin esto la cámara se quedaba en el origen y no se veía nada.
            encuadradoRef.current = null;
            ro.disconnect();
            if (sobrePend) cancelAnimationFrame(sobrePend);
            controls.removeEventListener('change', m.pedir);
            controls.dispose();
            el.removeEventListener('pointerdown', alPulsar);
            el.removeEventListener('pointerup', alSoltar);
            el.removeEventListener('pointermove', alMover);
            el.removeEventListener('pointerleave', alSalir);
            el.removeEventListener('dblclick', alDoble);
            liberar(scene);
            m.texturas.forEach(t => t.dispose());
            renderer.dispose();
            renderer.forceContextLoss?.();
            el.remove();
        };
    }, []);

    // ── El edificio: se reconstruye con los datos y el tema ────────────────
    const encuadradoRef = useRef(null);
    useEffect(() => {
        const m = motorRef.current;
        if (!m) return;
        const pal = paleta(claro);
        m.scene.background = pal.cielo;
        m.paleta = pal;
        vaciar(m.edificio);
        m.mallasMuro = [];
        m.cubiertas = [];

        //: Las caras un pelo HACIA ATRÁS en profundidad: así las aristas se
        //: pintan enteras encima, sin el punteado de dos cosas en el mismo sitio.
        const atras = { polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 };
        const matMuro = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...atras });
        const matFuera = new THREE.MeshLambertMaterial({ color: pal.gris, transparent: true, opacity: 0.28,
                                                         depthWrite: false, side: THREE.DoubleSide });
        const matLosa = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...atras });
        const matMarco = new THREE.MeshLambertMaterial({ color: MARCO, ...atras });
        const matHoja = new THREE.MeshLambertMaterial({ color: HOJA, ...atras });
        const matVidrio = new THREE.MeshLambertMaterial({ color: VIDRIO, transparent: true, opacity: 0.42,
                                                          depthWrite: false, side: THREE.DoubleSide });
        const matZona = new THREE.MeshLambertMaterial({ color: pal.gris, transparent: true, opacity: 0.16,
                                                        depthWrite: false, side: THREE.DoubleSide });
        const teja = texturaTeja();
        const matTeja = new THREE.MeshLambertMaterial({ color: TEJA, map: teja, side: THREE.DoubleSide, ...atras });
        const matTejaCanto = new THREE.MeshLambertMaterial({ color: TEJA_CANTO, side: THREE.DoubleSide, ...atras });
        const matHastial = new THREE.MeshLambertMaterial({ color: mezcla(PAPEL, pal.tipo.MEDIANERA, MEZCLA.cara),
                                                           side: THREE.DoubleSide, ...atras });
        const matPeto = new THREE.MeshLambertMaterial({ color: PAPEL, ...atras });
        const matArista = new THREE.LineBasicMaterial({ color: ARISTA, transparent: true, opacity: 0.85 });
        const matAristaSuave = new THREE.LineBasicMaterial({ color: ARISTA, transparent: true, opacity: 0.35 });
        const matAristaSel = new THREE.LineBasicMaterial({ color: ELEGIDA });
        m.mat = { matArista, matAristaSel };

        const aristas = (g, mat = matArista, umbral = 25) => {
            const l = new THREE.LineSegments(new THREE.EdgesGeometry(g, umbral), mat);
            l.userData.pulsable = false;
            l.raycast = () => {};
            return l;
        };

        escena.plantas.forEach((pl) => {
            const grupo = new THREE.Group();
            grupo.name = pl.id;
            m.edificio.add(grupo);
            pl.muros.forEach((mu) => {
                const fuera = mu.fuera || mu.estado === 'fuera';
                // Una pared APARTADA no es de la vivienda (el muro del garaje
                // contra la casa, 2026EXT_1): pintada salía suelta en el aire,
                // sin recinto que cerrar. Lo que no es vivienda se ve como el
                // volumen tenue de su ZONA; la pared se devuelve desde el plano.
                if (fuera) return;
                const g = geometriaMuro(mu);
                const malla = new THREE.Mesh(g, fuera ? matFuera : matMuro);
                malla.castShadow = !fuera;
                malla.receiveShadow = !fuera;
                malla.userData = { idPared: mu.id, tipo: mu.tipo, estado: mu.estado, fuera };
                const linea = aristas(g, fuera ? matAristaSuave : matArista);
                malla.add(linea);
                malla.userData.linea = linea;
                if (!fuera) m.mallasMuro.push(malla);
                grupo.add(malla);
                mu.huecos.forEach((h) => {
                    const pz = piezasHueco(mu, h);
                    const marco = new THREE.Mesh(pz.marco, matMarco);
                    marco.castShadow = true; marco.receiveShadow = true;
                    marco.add(aristas(pz.marco, matAristaSuave, 40));
                    malla.add(marco);
                    if (pz.montante) { const mt = new THREE.Mesh(pz.montante, matMarco); malla.add(mt); }
                    if (pz.hoja) {
                        const hoja = new THREE.Mesh(pz.hoja, matHoja);
                        hoja.castShadow = true; hoja.receiveShadow = true;
                        hoja.add(aristas(pz.hoja, matAristaSuave, 40));
                        malla.add(hoja);
                    }
                    if (pz.vidrio) { const v = new THREE.Mesh(pz.vidrio, matVidrio); v.renderOrder = 2; malla.add(v); }
                });
            });
            // Las LOSAS: el suelo (la baja, o cada una al despiezar) y la de
            // arriba, que es forjado o cubierta.
            pl.huella.forEach((rec) => {
                if (pl.conSuelo) {
                    const g = geometriaLosa(rec, pl.z - FORJADO, pl.z);
                    const s = new THREE.Mesh(g, matLosa);
                    s.receiveShadow = true; s.castShadow = true;
                    s.userData.pulsable = false;
                    s.add(aristas(g));
                    grupo.add(s);
                }
                const g = geometriaLosa(rec, pl.z + pl.alto, pl.z + pl.alto + FORJADO);
                const techo = new THREE.Mesh(g, matLosa);
                techo.castShadow = true; techo.receiveShadow = true;
                techo.userData = { pulsable: false, cubierta: pl.conCubierta };
                techo.add(aristas(g));
                if (pl.conCubierta) m.cubiertas.push(techo);
                grupo.add(techo);
            });
            // Los TEJADOS (inclinados, o planos con peto si la forma no da para
            // más): se quitan con la cubierta, también los de una planta de abajo.
            const alCubierta = (o) => {
                o.castShadow = true; o.receiveShadow = true;
                o.userData.pulsable = false;
                m.cubiertas.push(o);
                grupo.add(o);
            };
            (pl.tejados || []).forEach((tj) => {
                if (tj.tipo === 'inclinado') {
                    const g = geometriaFaldones(tj);
                    alCubierta(new THREE.Mesh(g, matTeja));
                    const lineas = new THREE.LineSegments(geometriaLineas(tj.aristas), matArista);
                    lineas.userData.pulsable = false;
                    lineas.raycast = () => {};
                    lineas.renderOrder = 1;
                    m.cubiertas.push(lineas);
                    grupo.add(lineas);
                    if (tj.hastiales.length) {
                        const gh = geometriaVertical(tj.hastiales.map(h => h.puntos));
                        const hm = new THREE.Mesh(gh, matHastial);
                        hm.add(aristas(gh));
                        alCubierta(hm);
                    }
                    if (tj.cantos.length) {
                        const gc = geometriaVertical(tj.cantos.map(c => c.puntos));
                        const cm = new THREE.Mesh(gc, matTejaCanto);
                        cm.add(aristas(gc, matAristaSuave));
                        alCubierta(cm);
                    }
                } else if (tj.peto?.length) {
                    const gp = geometriaPeto(tj.peto, tj.z, PETO.alto, PETO.grueso);
                    const pm = new THREE.Mesh(gp, matPeto);
                    pm.add(aristas(gp, matArista, 30));
                    alCubierta(pm);
                }
            });
            pl.lucernarios.forEach((l) => {
                // Sobre la losa o, con tejado inclinado, posado en su faldón.
                const zt = Number.isFinite(l.z) ? l.z : pl.z + pl.alto + FORJADO;
                const giro = l.normal ? new THREE.Quaternion().setFromUnitVectors(
                    new THREE.Vector3(0, 1, 0), new THREE.Vector3(l.normal[0], l.normal[2], l.normal[1]).normalize()) : null;
                const caja = new THREE.BoxGeometry(l.ancho + 0.12, 0.16, l.fondo + 0.12);
                caja.translate(0, 0.08, 0);
                if (giro) caja.applyQuaternion(giro);
                caja.translate(l.x, zt, l.y);
                const marco = new THREE.Mesh(caja, matMarco);
                marco.castShadow = true;
                marco.userData.pulsable = false;
                marco.add(aristas(caja));
                const vg = new THREE.PlaneGeometry(l.ancho, l.fondo);
                vg.rotateX(-Math.PI / 2);
                vg.translate(0, 0.165, 0);
                if (giro) vg.applyQuaternion(giro);
                vg.translate(l.x, zt, l.y);
                const v = new THREE.Mesh(vg, matVidrio);
                v.renderOrder = 2;
                marco.add(v);
                if (pl.conCubierta) m.cubiertas.push(marco);
                grupo.add(marco);
            });
        });
        escena.zonas.forEach((zn) => {
            const g = geometriaPrisma(zn.anillo, zn.z + 0.01, zn.z + zn.alto);
            const z = new THREE.Mesh(g, matZona);
            z.userData.pulsable = false;
            z.renderOrder = 1;
            z.add(aristas(g, matAristaSuave));
            m.edificio.add(z);
        });

        // La esfera que contiene el edificio: luz, sombra, suelo y encuadre.
        const esf = esferaDe(escena.caja);
        m.esfera = esf;
        const R = esf.radio;
        const c = new THREE.Vector3(...W(...esf.centro));
        // El sol, desde el SUROESTE y alto: es como se ven las fachadas al sur
        // iluminadas y la sombra cae hacia el noreste, como en la foto aérea.
        m.sol.position.copy(c).add(new THREE.Vector3(-0.55 * R, 1.6 * R, 0.85 * R).multiplyScalar(2));
        m.sol.target.position.copy(c);
        const sc = m.sol.shadow.camera;
        sc.left = -R * 1.6; sc.right = R * 1.6; sc.top = R * 1.6; sc.bottom = -R * 1.6;
        sc.near = 0.1; sc.far = R * 8;
        sc.updateProjectionMatrix();
        m.camera.near = Math.max(0.05, R / 60);
        m.camera.far = R * 60;
        m.camera.updateProjectionMatrix();
        m.controls.minDistance = Math.max(1.5, R * 0.15);
        m.controls.maxDistance = R * 12;

        // El suelo neutro (la ortofoto, si la hay, va encima en su efecto).
        vaciar(m.suelo);
        const gs = new THREE.CircleGeometry(R * 14, 64);
        gs.rotateX(-Math.PI / 2);
        gs.translate(c.x, -0.08, c.z);
        const ms = new THREE.Mesh(gs, new THREE.MeshLambertMaterial({ color: pal.suelo }));
        ms.receiveShadow = true;
        ms.userData.pulsable = false;
        m.suelo.add(ms);
        m.sueloNeutro = ms;

        aplicarEstado(m, { sel, encima, pal, resaltadas: resaltadasRef.current });
        m.cubiertas.forEach(o => { o.visible = verCubierta; });
        if (encuadradoRef.current !== claveEncuadre) {
            const primera = encuadradoRef.current === null;
            encuadradoRef.current = claveEncuadre;
            m.construido = true;
            if (primera) m.vista(m.vistaInicial || 'SE', 0); else m.encuadrar();
        }
        m.satClave = null;   // el suelo se ha rehecho: la ortofoto se vuelve a poner
        m.ponerSatelite?.();
        m.pedir();
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [escena, claro]);

    // ── La pared elegida y la que está bajo el ratón: solo se repintan ─────
    useEffect(() => {
        const m = motorRef.current;
        if (!m?.paleta) return;
        aplicarEstado(m, { sel, encima, pal: m.paleta, resaltadas });
        m.pedir();
    }, [sel, encima, resaltadas]);

    // ── Cubierta sí / no ────────────────────────────────────────────────────
    useEffect(() => {
        const m = motorRef.current;
        if (!m) return;
        m.cubiertas.forEach(o => { o.visible = verCubierta; });
        m.pedir();
    }, [verCubierta]);

    // ── La ortofoto como suelo (regla 91) ───────────────────────────────────
    const teselas = useMemo(() => (satelite && georef ? teselasOrtofoto(georef) : null), [satelite, georef]);
    useEffect(() => {
        const m = motorRef.current;
        if (!m) return undefined;
        let vivo = true;
        m.ponerSatelite = () => {
            const clave = teselas?.teselas ? `${teselas.nivel}:${teselas.teselas.length}:${teselas.teselas[0]?.key}` : 'no';
            if (m.satClave === clave) return;
            m.satClave = clave;
            // Fuera lo anterior (menos el suelo neutro).
            [...m.suelo.children].forEach(o => { if (o !== m.sueloNeutro) { m.suelo.remove(o); liberar(o); } });
            m.texturas.forEach(t => t.dispose());
            m.texturas = [];
            if (!teselas?.teselas?.length) { setSatEstado(teselas?.aviso ? { aviso: teselas.aviso } : null); m.pedir(); return; }
            const carga = new THREE.TextureLoader();
            carga.setCrossOrigin('anonymous');
            let bien = 0, mal = 0;
            const total = teselas.teselas.length;
            setSatEstado({ total, bien, mal });
            teselas.teselas.forEach((t) => {
                const g = new THREE.PlaneGeometry(t.ancho, t.alto);
                g.rotateX(-Math.PI / 2);
                g.translate(t.x + t.ancho / 2, -0.06, t.y + t.alto / 2);
                const mat = new THREE.MeshLambertMaterial({ color: '#ffffff', depthWrite: false,
                                                            transparent: true, opacity: 0 });
                const o = new THREE.Mesh(g, mat);
                o.receiveShadow = true;
                o.userData.pulsable = false;
                m.suelo.add(o);
                carga.load(t.href, (tex) => {
                    if (!vivo || motorRef.current !== m) { tex.dispose(); return; }
                    tex.colorSpace = THREE.SRGBColorSpace;
                    tex.anisotropy = Math.min(8, m.renderer.capabilities.getMaxAnisotropy());
                    m.texturas.push(tex);
                    mat.map = tex; mat.opacity = 1; mat.transparent = false; mat.needsUpdate = true;
                    bien++; setSatEstado({ total, bien, mal }); m.pedir();
                }, undefined, () => { mal++; if (vivo) setSatEstado({ total, bien, mal }); });
            });
            m.pedir();
        };
        m.ponerSatelite();
        return () => { vivo = false; };
    }, [teselas]);

    // Al despiezar o quitar la cubierta, el padre (o el banco) puede querer saberlo.
    const boton = 'pointer-events-auto flex h-9 w-9 items-center justify-center rounded-lg border '
        + 'border-[color:var(--border-default)] bg-bkg-surface/90 text-[color:var(--text-primary)] '
        + 'shadow-sm backdrop-blur transition-colors hover:bg-bkg-hover';
    const botonTexto = 'pointer-events-auto flex h-9 items-center gap-1.5 rounded-lg border px-2.5 '
        + 'text-[13px] font-semibold shadow-sm backdrop-blur transition-colors ';
    const activo = 'border-[color:var(--brand-primary)] bg-[color:var(--brand-primary)]/15 text-[color:var(--text-primary)]';
    const inactivo = 'border-[color:var(--border-default)] bg-bkg-surface/90 text-[color:var(--text-primary)] hover:bg-bkg-hover';
    const accion = (f) => () => motorRef.current && f(motorRef.current);

    return (
        <div className={`relative h-full w-full select-none overflow-hidden ${className}`}>
            <div ref={cajaRef} className="absolute inset-0" />
            {sinWebgl ? (
                <div className="absolute inset-0 flex items-center justify-center p-6 text-center">
                    <div className="max-w-sm rounded-xl border border-[color:var(--border-default)] bg-bkg-surface p-4">
                        <p className="text-[15px] font-semibold text-[color:var(--text-primary)]">
                            Este navegador no puede mostrar el 3D
                        </p>
                        <p className="mt-1 text-[13px] text-[color:var(--text-secondary)]">
                            Hace falta WebGL, y aquí está desactivado o no lo admite la tarjeta gráfica.
                            Activa la aceleración por hardware o prueba con otro navegador; el plano en 2D
                            funciona igual.
                        </p>
                    </div>
                </div>
            ) : (
                <>
                    {/* Las vistas rápidas y los mandos, arriba a la derecha. Con
                        `mandosFuera` los pone quien lo monta (la vista sencilla,
                        con su estilo y sin dos juegos de botones). */}
                    {!mandosFuera && (
                    <div className="pointer-events-none absolute right-2 top-2 z-10 flex flex-col items-end gap-1.5">
                        <div className="flex gap-1.5">
                            <button type="button" className={boton} title="Girar 45° a la izquierda"
                                    aria-label="Girar 45° a la izquierda" onClick={accion(m => m.girar(-45))}>
                                <RotateCcw size={17} />
                            </button>
                            <button type="button" className={boton} title="Girar 45° a la derecha"
                                    aria-label="Girar 45° a la derecha" onClick={accion(m => m.girar(45))}>
                                <RotateCw size={17} />
                            </button>
                            <button type="button" className={boton} title="Vista en planta (norte arriba)"
                                    aria-label="Vista en planta" onClick={accion(m => m.vista('planta'))}>
                                <Square size={17} />
                            </button>
                            <button type="button" className={boton} title="Encuadrar el edificio (o doble clic)"
                                    aria-label="Encuadrar" onClick={accion(m => m.encuadrar())}>
                                <Scan size={17} />
                            </button>
                        </div>
                        <div className="pointer-events-auto flex overflow-hidden rounded-lg border border-[color:var(--border-default)] bg-bkg-surface/90 shadow-sm backdrop-blur">
                            {['NO', 'NE', 'SO', 'SE'].map(v => (
                                <button key={v} type="button" onClick={accion(m => m.vista(v))}
                                        title={`Vista desde el ${{ NO: 'noroeste', NE: 'noreste', SO: 'suroeste', SE: 'sureste' }[v]}`}
                                        className="flex h-9 min-w-[36px] items-center justify-center gap-1 px-1.5 text-[12px] font-semibold text-[color:var(--text-primary)] hover:bg-bkg-hover">
                                    {v === 'NO' ? <Box size={14} className="opacity-60" /> : null}{v}
                                </button>
                            ))}
                        </div>
                        <button type="button" onClick={() => setVerCubierta(v => !v)}
                                aria-pressed={!verCubierta}
                                className={botonTexto + (verCubierta ? inactivo : activo)}
                                title={verCubierta ? 'Quitar la cubierta para ver dentro' : 'Poner la cubierta'}>
                            {verCubierta ? <EyeOff size={16} /> : <Eye size={16} />}
                            {verCubierta ? 'Quitar cubierta' : 'Poner cubierta'}
                        </button>
                        {plantas.length > 1 ? (
                            <button type="button" onClick={() => setSeparar(v => !v)} aria-pressed={separar}
                                    className={botonTexto + (separar ? activo : inactivo)}
                                    title={separar ? 'Volver a apilar las plantas' : 'Separar las plantas para ver cada una'}>
                                <Layers size={16} />
                                {separar ? 'Juntar plantas' : 'Separar plantas'}
                            </button>
                        ) : null}
                    </div>
                    )}

                    {/* La brújula: pulsarla pone el norte arriba. */}
                    <button type="button" ref={brujulaRef} onClick={accion(m => m.norteArriba())}
                            title="Poner el norte arriba" aria-label="Poner el norte arriba"
                            className="absolute bottom-2 left-2 z-10 rounded-full border border-[color:var(--border-default)] bg-bkg-surface/85 p-1 shadow-sm backdrop-blur hover:border-[color:var(--border-strong)]">
                        <svg width="58" height="58" viewBox="-34 -34 68 68" className="block">
                            <ellipse data-elipse cx="0" cy="0" rx="20" ry="11" fill="none"
                                     stroke="var(--text-muted)" strokeWidth="1" />
                            <polygon data-sur points="0,0 0,0 0,0" fill="var(--text-muted)" opacity="0.6" />
                            <polygon data-norte points="0,0 0,0 0,0" fill="var(--success)" />
                            <text data-n x="0" y="-28" fontSize="12" fontWeight="800" textAnchor="middle"
                                  dominantBaseline="central" fill="var(--success)">N</text>
                        </svg>
                    </button>

                    {/* El TEJADO, junto a la brújula: está aquí (y no con los
                        mandos de fuera) porque es del dibujo, no del trabajo. */}
                    <div role="group" aria-label="Tejado"
                         title={verCubierta ? 'Cómo se dibuja el tejado (solo en el 3D, no cambia el certificado)'
                             : 'Pon la cubierta para ver el tejado'}
                         className="absolute bottom-[25px] left-[84px] z-10 flex items-center gap-0.5 rounded-lg border border-[color:var(--border-default)] bg-bkg-surface/90 p-0.5 shadow-sm backdrop-blur">
                        <span className="px-1.5 text-[12px] font-semibold text-[color:var(--text-secondary)]">Tejado</span>
                        {[['inclinado', 'Inclinado'], ['plano', 'Plano']].map(([v, texto]) => (
                            <button key={v} type="button" aria-pressed={tejado === v} disabled={!verCubierta}
                                    onClick={() => elegirTejado(v)}
                                    className={`flex h-8 items-center rounded-md px-2.5 text-[12px] font-semibold transition-colors disabled:opacity-50 ${
                                        tejado === v
                                            ? 'bg-[color:var(--brand-primary)]/20 text-[color:var(--text-primary)]'
                                            : 'text-[color:var(--text-secondary)] hover:bg-bkg-hover hover:text-[color:var(--text-primary)]'}`}>
                                {texto}
                            </button>
                        ))}
                    </div>

                    {satelite && satEstado ? (
                        <span className={`pointer-events-none absolute bottom-2 z-10 rounded-md ${mandosFuera ? 'left-1/2 -translate-x-1/2' : 'right-2'} bg-bkg-surface/85 px-2 py-1 text-[12px] text-[color:var(--text-secondary)] backdrop-blur`}>
                            {satEstado.aviso ? satEstado.aviso : (
                                <>
                                    {satEstado.bien + satEstado.mal < satEstado.total
                                        ? `Cargando la ortofoto · ${satEstado.bien + satEstado.mal} de ${satEstado.total} · ` : ''}
                                    {satEstado.mal > 0 ? `${satEstado.mal} sin cargar · ` : ''}
                                    {ATRIBUCION_PNOA}
                                </>
                            )}
                        </span>
                    ) : null}
                </>
            )}
        </div>
    );
}

// ─── Utilidades del motor ───────────────────────────────────────────────────

/** Colorea cada muro según esté elegido, bajo el ratón o sin mirar. */
function aplicarEstado(m, { sel, encima, pal, resaltadas = null }) {
    for (const malla of m.mallasMuro) {
        const { idPared, tipo, estado } = malla.userData;
        const elegida = idPared === sel;
        const sinMirar = estado === 'falta';
        const colorTipo = sinMirar ? pal.gris : (pal.tipo[tipo] || pal.gris);
        pintarMuro(malla, { colorTipo, elegida, encima: !elegida && idPared === encima, sinMirar,
                            resaltada: !elegida && !!resaltadas?.has?.(idPared) });
        const linea = malla.userData.linea;
        if (linea && m.mat) linea.material = elegida ? m.mat.matAristaSel : m.mat.matArista;
        malla.renderOrder = elegida ? 1 : 0;
    }
}

/** Saca y libera todo lo que cuelga de un grupo. */
function vaciar(grupo) {
    [...grupo.children].forEach((o) => { grupo.remove(o); liberar(o); });
}

/** Libera geometrías, materiales y texturas de un árbol. */
function liberar(raiz) {
    const vistos = new Set();
    raiz.traverse((o) => {
        if (o.geometry && !vistos.has(o.geometry)) { vistos.add(o.geometry); o.geometry.dispose(); }
        const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        mats.forEach((mt) => {
            if (vistos.has(mt)) return;
            vistos.add(mt);
            if (mt.map) mt.map.dispose();
            mt.dispose();
        });
    });
}
