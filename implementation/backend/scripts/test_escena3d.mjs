// La ESCENA del visor 3D del edificio (`logic/escena3d.js`), sin WebGL.
//
//   node implementation/backend/scripts/test_escena3d.mjs
//
// Sobre las dos geometrías de ejemplo del banco (`dev/ejemplo-*.json`, volcadas
// en seco de producción): la huella sale de los muros, el grosor va hacia
// dentro, las esquinas a inglete, los huecos en su muro y bajo el techo, y las
// plantas apiladas o despiezadas a su altura.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const aqui = path.dirname(fileURLToPath(import.meta.url));
const FRONT = path.join(aqui, '..', '..', 'frontend', 'src', 'features', 'cee-envolvente');
const E = await import('file://' + path.join(FRONT, 'logic', 'escena3d.js').replace(/\\/g, '/'));
const leer = (n) => JSON.parse(fs.readFileSync(path.join(FRONT, 'dev', `ejemplo-${n}.json`), 'utf8'));

let fallos = 0;
const ok = (cond, texto) => { console.log(`${cond ? '✓' : '✗'} ${texto}`); if (!cond) fallos++; };
const cerca = (a, b, tol = 0.02) => Math.abs(a - b) <= tol;

// ── Un cuadrado de 10 × 8 con un tabique suelto ─────────────────────────────
{
    const tramos = [
        { pts: [[0, 0], [10, 0]] }, { pts: [[10, 0], [10, 8]] },
        { pts: [[10, 8], [0, 8]] }, { pts: [[0, 8], [0, 0]] },
        { pts: [[3, 3], [3, 12]] },            // suelto: sale fuera, se poda
    ];
    const h = E.huellaDeMuros(tramos);
    ok(h.length === 1 && cerca(Math.abs(E.areaFirmada(h[0].exterior)), 80), 'la huella de un cuadrado es un recinto de 80 m² (el tramo suelto no cuenta)');
}
{
    // Un patio dentro: recinto con agujero.
    const anillo = (pts, sub) => pts.map((p, i) => ({ pts: [p, pts[(i + 1) % pts.length]], subtipo: sub }));
    const h = E.huellaDeMuros([...anillo([[0, 0], [12, 0], [12, 12], [0, 12]]),
                                ...anillo([[4, 4], [8, 4], [8, 8], [4, 8]], 'PATIO')]);
    ok(h.length === 1 && h[0].agujeros.length === 1, 'un patio cerrado es un AGUJERO de la huella, no suelo');
}

// ── Obra de certificador, una planta ────────────────────────────────────────
{
    const d = leer('certapp');
    const e = E.construirEscena({ plantas: d.plantas, alturaPlanta: d.altura_planta });
    const pb = e.plantas[0];
    ok(pb.huella.length === 1 && cerca(Math.abs(E.areaFirmada(pb.huella[0].exterior)), 118.7, 0.5),
       'la huella de la planta baja cierra con sus 7 muros (≈118,7 m²)');
    const fbo1 = pb.muros.find(m => m.id === 'FBO1');
    ok(fbo1 && cerca(fbo1.t, 0.34), 'FBO1 lleva el grosor perimetral (0,34 m)');
    // Hacia dentro: el punto medio desplazado por la normal cae en la huella.
    const mx = fbo1.a[0] + fbo1.u[0] * fbo1.L / 2 + fbo1.n[0] * 0.2;
    const my = fbo1.a[1] + fbo1.u[1] * fbo1.L / 2 + fbo1.n[1] * 0.2;
    ok(E.dentroDeHuella(pb.huella, mx, my) && fbo1.desplazamiento === 0, 'el grosor de FBO1 crece hacia DENTRO de la casa');
    ok(fbo1.huecos.length === 3, 'FBO1 lleva sus 3 huecos (ventana, puerta, ventana)');
    const puerta = fbo1.huecos.find(h => h.puerta);
    ok(puerta && puerta.desde === 0 && cerca(puerta.hasta, 2.1), 'la puerta va desde el suelo con su alto (2,10)');
    ok(fbo1.huecos.every(h => h.s0 >= 0 && h.s1 <= fbo1.L && h.hasta <= d.altura_planta - 0.049),
       'ningún hueco se sale de su muro ni llega al techo');
    const suelto = pb.muros.find(m => m.id === 'FBN2');
    ok(suelto && suelto.desplazamiento !== 0, 'un muro que no cierra recinto se centra en su trazo');
    // Inglete: en la esquina FBE1–MBS1 la cara interior se recorta (esquina convexa).
    const fbe1 = pb.muros.find(m => m.id === 'FBE1');
    ok(fbe1.eIni > 0.1, 'la esquina convexa corta la cara interior a inglete');
    const { contorno, agujeros } = E.contornoDelMuro(fbo1);
    ok(agujeros.length === 2 && contorno.length === 1 + 4 + 3, 'la puerta es una MUESCA del contorno y las ventanas, agujeros');
}

// ── Dos plantas: apiladas y despiezadas ─────────────────────────────────────
{
    const d = leer('dos-plantas');
    const ap = E.construirEscena({ plantas: d.plantas, alturaPlanta: 2.8 });
    ok(ap.plantas.length === 2 && cerca(ap.plantas[1].z, 2.8 + E.FORJADO), 'apiladas: la primera empieza sobre el forjado de la baja');
    ok(!ap.plantas[0].conCubierta && ap.plantas[1].conCubierta && !ap.plantas[1].conSuelo,
       'apiladas: solo la de arriba lleva cubierta y la de arriba no repite suelo');
    const sep = E.construirEscena({ plantas: d.plantas, alturaPlanta: 2.8, separar: true });
    ok(sep.plantas[1].z > ap.plantas[1].z + 2 && sep.plantas.every(p => p.conSuelo && p.conCubierta),
       'despiezadas: se separan y cada una lleva su suelo y su cubierta');
    ok(ap.plantas.every(p => p.huella.length >= 1), 'cada planta tiene huella sacada de sus muros');
    const lucs = E.construirEscena({ plantas: d.plantas, alturaPlanta: 2.8, lucernarios: { P1: [{ ancho: 1, alto: 1 }] } });
    const l = lucs.plantas[1].lucernarios[0];
    ok(l && E.dentroDeHuella(lucs.plantas[1].huella, l.x, l.y), 'un lucernario cae DENTRO de la cubierta de su planta');
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien.');
process.exit(fallos ? 1 : 0);
