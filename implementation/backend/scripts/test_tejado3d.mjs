// El TEJADO del visor 3D (`logic/tejado3d.js`), sin WebGL.
//
//   node implementation/backend/scripts/test_tejado3d.mjs
//
// Es solo VISUAL (no va al .cex): lo que se vigila es que nunca salga un tejado
// roto — faldones que no cubren la huella o la cubren dos veces, vértices fuera
// de su plano, agua que vierte al vecino — y que, cuando no se sabe hacer bien,
// caiga a plano con peto en vez de inventar.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const FRONT = path.join(aqui, '..', '..', 'frontend', 'src', 'features', 'cee-envolvente');
const url = (f) => 'file://' + path.join(FRONT, 'logic', f).replace(/\\/g, '/');
const T = await import(url('tejado3d.js'));
const E = await import(url('escena3d.js'));
const leer = (n) => JSON.parse(fs.readFileSync(path.join(FRONT, 'dev', `ejemplo-${n}.json`), 'utf8'));

let fallos = 0;
const ok = (cond, texto) => { console.log(`${cond ? '✓' : '✗'} ${texto}`); if (!cond) fallos++; };
const cerca = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;

const area2 = (pts) => {
    let s = 0;
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; s += p[0] * q[1] - q[0] * p[1]; });
    return s / 2;
};
// Un tejado INCLINADO está sano si: sus faldones (sin el vuelo del alero)
// suman la huella, cada vértice está en el plano de su faldón y nada queda por
// debajo del arranque ni por encima de la cumbrera.
function sano(tj, anillo) {
    if (tj?.tipo !== 'inclinado') return false;
    const sup = tj.piezas.filter(p => !p.vuelo).reduce((s, p) => s + Math.abs(area2(p.puntos)), 0);
    const huella = Math.abs(area2(anillo));
    let enPlano = true, enAltura = true;
    for (const pz of tj.piezas) {
        const { o, n } = pz.eje;
        for (const [x, y, z] of pz.puntos) {
            const zz = tj.z + tj.pendiente * ((x - o[0]) * n[0] + (y - o[1]) * n[1]);
            if (Math.abs(zz - z) > 0.01) enPlano = false;
            if (!pz.vuelo && (z < tj.z - 0.01 || z > tj.z + tj.alto + 0.01)) enAltura = false;
        }
    }
    return Math.abs(sup - huella) < 0.02 * huella && enPlano && enAltura;
}
const rect = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
const girar = (anillo, g, c = [0, 0]) => anillo.map(([x, y]) => {
    const r = g * Math.PI / 180, dx = x - c[0], dy = y - c[1];
    return [c[0] + dx * Math.cos(r) - dy * Math.sin(r), c[1] + dx * Math.sin(r) + dy * Math.cos(r)];
});
// `clasificar` por índice de lado del anillo dado ('F' alero, 'M' medianera, 'A' arriba).
const porLados = (anillo, tipos) => (a, b) => {
    const i = anillo.findIndex((p, k) => {
        const q = anillo[(k + 1) % anillo.length];
        return cerca(p[0], a[0], 0.05) && cerca(p[1], a[1], 0.05) && cerca(q[0], b[0], 0.05) && cerca(q[1], b[1], 0.05);
    });
    return { F: 'alero', M: 'medianera', A: 'arriba' }[tipos[i]] || 'alero';
};

// ── Formas: todas dan un tejado inclinado SANO ──────────────────────────────
const FORMAS = {
    'rectángulo 11 × 7': rect(4, 4, 15, 11),
    'cuadrado 9 × 9': rect(0, 0, 9, 9),
    'L': [[3, 3], [16, 3], [16, 9], [9, 9], [9, 16], [3, 16]],
    'T': [[0, 0], [14, 0], [14, 5], [9, 5], [9, 12], [5, 12], [5, 5], [0, 5]],
    'U': [[0, 0], [12, 0], [12, 10], [8, 10], [8, 4], [4, 4], [4, 10], [0, 10]],
    'trapecio': [[0, 0], [12, 0], [10, 7], [2, 7]],
    'rectángulo girado 22°': girar(rect(0, 0, 11, 7), 22, [5, 3]),
    'L girada 37°': girar([[3, 3], [16, 3], [16, 9], [9, 9], [9, 16], [3, 16]], 37, [8, 8]),
};
for (const [nombre, anillo] of Object.entries(FORMAS)) {
    const tj = T.tejadoDeRegion({ exterior: anillo }, { z: 3 });
    ok(sano(tj, anillo), `${nombre}: tejado a cuatro aguas sano (faldones = huella, vértices en su plano)`);
}
{
    const an = rect(0, 0, 10, 6);
    const tj = T.tejadoDeRegion({ exterior: an }, { z: 2 });
    ok(cerca(tj.pendiente, T.PENDIENTE) && cerca(tj.alto, 3 * T.PENDIENTE, 0.03),
       'rectángulo 10 × 6: pendiente del 30 % y cumbrera a 0,90 m (3 m × 0,30)');
    const xs = tj.piezas.flatMap(p => p.puntos.map(q => q[0]));
    ok(cerca(Math.min(...xs), -T.ALERO, 0.02) && cerca(Math.max(...xs), 10 + T.ALERO, 0.02),
       'el alero vuela 0,30 m por fuera del muro');
    const vuelo = tj.piezas.filter(p => p.vuelo).flatMap(p => p.puntos.map(q => q[2]));
    ok(vuelo.length && Math.min(...vuelo) < tj.z, 'el alero baja por debajo del arranque (sigue la pendiente)');
    const al = T.alturaEnTejados([tj], 5, 3);
    ok(al && cerca(al.z, tj.z + tj.alto, 0.03), 'alturaEnTejados: en la cumbrera, la altura de la cumbrera');
    const al2 = T.alturaEnTejados([tj], 5, 1);
    ok(al2 && cerca(al2.z, tj.z + 0.3, 0.02) && al2.normal[2] > 0.9 && al2.normal[1] < 0,
       'alturaEnTejados: a 1 m del alero sube 0,30 m y la normal mira al alero');
    ok(T.alturaEnTejados([tj], 50, 50) === null, 'alturaEnTejados: fuera de la huella, nada');
}

// ── MEDIANERAS: hastial, y nada de agua hacia el vecino ─────────────────────
{
    const an = rect(6, 4, 12, 15);                    // 6 × 11, medianeras en los lados largos
    const tj = T.tejadoDeRegion({ exterior: an }, { z: 5.6, clasificar: porLados(an, 'FMFM') });
    ok(sano(tj, an), 'adosado (medianeras en los lados largos): tejado sano');
    ok(tj.hastiales.length >= 2, 'adosado: un HASTIAL en cada medianera');
    const xs = tj.piezas.flatMap(p => p.puntos.map(q => q[0]));
    ok(Math.min(...xs) > 6 - 0.01 && Math.max(...xs) < 12 + 0.01, 'adosado: ningún faldón ni alero pasa al otro lado de la medianera');
}
{
    const an = rect(0, 0, 10, 6);
    const dos = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, 'FMFM') });   // medianeras en los cortos
    ok(sano(dos, an) && cerca(dos.alto, 0.9, 0.03) && dos.hastiales.length >= 2,
       'medianeras en los lados cortos: tejado a dos aguas con sus dos hastiales');
    const tres = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, 'MMFM') });
    ok(sano(tres, an) && cerca(tres.alto, 6 * T.PENDIENTE, 0.03), 'tres medianeras: un solo faldón (a un agua) hacia la fachada libre');
    const todas = T.tejadoDeRegion({ exterior: an }, { clasificar: () => 'medianera' });
    ok(todas?.tipo === 'plano' && todas.motivo === 'sin-aleros', 'todo medianeras: no hay dónde verter → plano con peto');
}

// ── Lo que cae a PLANO (o a nada) en vez de inventar ────────────────────────
{
    const patio = T.tejadoDeRegion({ exterior: rect(0, 0, 12, 12), agujeros: [rect(4, 4, 8, 8).reverse()] });
    ok(patio?.tipo === 'plano' && patio.motivo === 'patio' && patio.peto.length === 4, 'con PATIO: plano con peto');
    const ancho = T.tejadoDeRegion({ exterior: rect(0, 0, 30, 30) });
    ok(ancho?.tipo === 'plano' && ancho.motivo === 'ancho', 'una nave de 30 × 30 (cumbrera de 4,5 m): plano');
    ok(T.tejadoDeRegion({ exterior: rect(0, 0, 1, 1) }) === null, 'menos de 1,5 m²: sin tejado');
    ok(T.tejadoDeRegion({ exterior: [[0, 0], [1, 0]] }) === null, 'un anillo roto: sin tejado (nunca un error)');
}

// ── Contra la planta de ARRIBA: la pendiente se acota, y con puerta es terraza ─
{
    const an = rect(0, 0, 8, 6);                      // el lado de arriba (y = 6) da a la planta de arriba
    const tipos = 'FFAF';
    const libre = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, tipos) });
    const cumbre = libre.piezas.flatMap(p => p.puntos).filter(q => cerca(q[2], libre.z + libre.alto, 0.01));
    ok(sano(libre, an) && cerca(libre.alto, 4 * T.PENDIENTE, 0.03) && cumbre.some(q => cerca(q[1], 6, 0.01)),
       'contra la planta de arriba: a tres aguas, con lo más alto pegado a esa pared (nada vierte contra ella)');
    const ventana = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, tipos), limiteArriba: () => 0.8 });
    ok(sano(ventana, an) && ventana.alto <= 0.8 + 0.01 && ventana.pendiente < T.PENDIENTE,
       'con una ventana encima, el tejado no sube más que su alféizar (pendiente reducida)');
    const puerta = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, tipos), limiteArriba: () => 'puerta' });
    ok(puerta?.tipo === 'plano' && puerta.motivo === 'terraza', 'con una PUERTA a esa cubierta: es una terraza (plano con peto)');
    const raso = T.tejadoDeRegion({ exterior: an }, { clasificar: porLados(an, tipos), limiteArriba: () => 0.2 });
    ok(raso?.tipo === 'plano' && raso.motivo === 'terraza', 'si apenas cabe pendiente (< 8 %): plano');
}

// ── Unir y partir (para lo que queda al descubierto) ────────────────────────
{
    const u = T.unirRecintos([{ exterior: rect(0, 0, 5, 4) }, { exterior: rect(5, 0, 9, 4) }]);
    ok(u.length === 1 && cerca(T.area(u[0].exterior), 36, 0.01), 'unirRecintos: dos habitaciones contiguas son un contorno de 36 m²');
    const p = T.partirSegmentos([[[0, 0], [10, 0]], [[4, 0], [4, 5]]]);
    ok(p.length === 3, 'partirSegmentos: un tramo que toca a otro lo parte en dos');
}

// ── En la ESCENA, sobre las obras de ejemplo ────────────────────────────────
for (const nombre of ['dos-plantas', 'certapp', 'cae']) {
    const d = leer(nombre);
    const base = { plantas: d.plantas, alturaPlanta: d.altura_planta || 2.8 };
    const plano = E.construirEscena(base);
    ok(plano.plantas.every(p => (p.tejados || []).length === 0), `${nombre}: sin pedirlo, sin tejados (lo de siempre)`);
    for (const separar of [false, true]) {
        const e = E.construirEscena({ ...base, separar, tejado: 'inclinado' });
        const tjs = e.plantas.flatMap(p => p.tejados || []);
        const arriba = e.plantas[e.plantas.length - 1];
        ok((arriba.tejados || []).length >= 1, `${nombre}${separar ? ' (separadas)' : ''}: la planta de arriba lleva tejado`);
        ok(tjs.every(t => t.tipo === 'plano' || t.piezas.every(pz => pz.puntos.every(q => q.every(Number.isFinite)))),
           `${nombre}${separar ? ' (separadas)' : ''}: ningún vértice NaN`);
        const zMax = Math.max(...tjs.map(t => t.z + (t.tipo === 'inclinado' ? t.alto : T.PETO.alto)));
        ok(e.caja && e.caja.z1 >= zMax - 0.01,
           `${nombre}${separar ? ' (separadas)' : ''}: la caja del encuadre (y su esfera) incluye el tejado`);
    }
}
{
    // Dos plantas: la baja, más grande, lleva tejado en lo que queda al descubierto.
    const d = leer('dos-plantas');
    const e = E.construirEscena({ plantas: d.plantas, alturaPlanta: d.altura_planta || 2.8, tejado: 'inclinado' });
    ok(e.plantas.length === 2 && (e.plantas[0].tejados || []).length >= 1,
       'dos-plantas: la parte de la baja que no tapa la primera lleva su propio tejado');
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
