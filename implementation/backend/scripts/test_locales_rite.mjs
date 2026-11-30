// Estancias de la Memoria RITE: propuesta, reparto de m² y lo que se guarda.
// node implementation/backend/scripts/test_locales_rite.mjs
import assert from 'node:assert/strict';
import {
    proponerLocales, resolverLocales, paraGuardar, estadoInicial,
    sumarLocal, restarLocal, fijarM2, anadirPlanta, contar, MAX_LOCALES,
} from '../../frontend/src/features/expedientes/logic/localesRite.js';

const cuenta = (e) => e.plantas.flatMap(p => p.locales).reduce((m, l) => (m[l.tipo] = (m[l.tipo] || 0) + 1, m), {});

// 1 · Una planta de 70 m²: 2 dormitorios, 1 baño, todo abajo.
let e = proponerLocales({ superficie: 70, plantas: 1 });
assert.equal(e.plantas.length, 1);
assert.deepEqual(cuenta(e), { salon: 1, cocina: 1, recibidor: 1, distribuidor: 1, dormitorio: 2, bano: 1 });

// 2 · Dos plantas de 150 m²: día abajo (con un dormitorio, son 4), noche arriba.
e = proponerLocales({ superficie: 150, plantas: 2 });
assert.equal(contar(e.plantas[0], 'dormitorio'), 1);
assert.equal(contar(e.plantas[1], 'dormitorio'), 3);
assert.equal(contar(e.plantas[1], 'bano'), 2);
assert.equal(contar(e.plantas[0], 'aseo'), 1);

// 3 · El reparto suma exactamente la superficie, y numera solo lo repetido.
let r = resolverLocales(e, 150);
assert.equal(r.asignado, 150);
const nombres = r.plantas.flatMap(p => p.locales.map(l => l.nombre));
assert.ok(nombres.includes('SALON-COMEDOR') && nombres.includes('DORMITORIO 4') && nombres.includes('ASEO'));
assert.ok(!nombres.includes('COCINA 1'));

// 4 · Un m² tecleado se respeta y el resto se ajusta; vaciarlo vuelve a auto.
let e2 = fijarM2(e, 0, 0, 40);                  // salón a 40
r = resolverLocales(e2, 150);
assert.equal(r.plantas[0].locales[0].m2, 40);
assert.equal(r.asignado, 150);
r = resolverLocales(fijarM2(e2, 0, 0, null), 150);
assert.equal(r.plantas[0].locales[0].manual, false);

// 5 · Añadir y quitar por planta.
let e3 = sumarLocal(e, 1, 'aseo');
assert.equal(contar(e3.plantas[1], 'aseo'), 1);
e3 = restarLocal(e3, 1, 'dormitorio');
assert.equal(contar(e3.plantas[1], 'dormitorio'), 2);
e3 = anadirPlanta(e3);
assert.equal(e3.plantas.at(-1).planta, '2');

// 6 · Más de 25 estancias → aviso.
let big = { plantas: [{ planta: '0', locales: Array.from({ length: MAX_LOCALES + 1 }, () => ({ tipo: 'dormitorio' })) }] };
assert.ok(resolverLocales(big, 300).avisos.some(a => a.includes('25')));

// 7 · Lo guardado (aunque venga en MAYÚSCULAS) se vuelve a abrir tal cual.
const g = paraGuardar(resolverLocales(e2, 150));
const upper = JSON.parse(JSON.stringify(g).replace(/"tipo":"(\w+)"/g, (_, t) => `"tipo":"${t.toUpperCase()}"`));
const reabierto = estadoInicial({ guardado: upper, superficie: 150, plantas: 2 });
assert.deepEqual(cuenta(reabierto), cuenta(e2));
assert.equal(reabierto.plantas[0].locales[0].m2, 40);

// 8 · El EMISOR de una planta (cascada: suelo abajo, conductos arriba) se conserva
//     al guardar y al reabrir; uno que no está en la lista se cae.
const conEmisor = { plantas: [{ ...e.plantas[0] }, { ...e.plantas[1], emisor: 'CONDUCTOS' }] };
const g8 = paraGuardar(resolverLocales(conEmisor, 150));
assert.equal(g8.plantas[0].emisor, undefined);
assert.equal(g8.plantas[1].emisor, 'conductos');
assert.equal(estadoInicial({ guardado: g8, superficie: 150, plantas: 2 }).plantas[1].emisor, 'conductos');
assert.equal(paraGuardar(resolverLocales({ plantas: [{ ...e.plantas[0], emisor: 'chimenea' }] }, 80)).plantas[0].emisor, undefined);

// 9 · El generador escribe ese emisor en la tabla de cargas, y la potencia con 2 decimales.
{
    const { execFileSync } = await import('node:child_process');
    const path = await import('node:path');
    const { fileURLToPath } = await import('node:url');
    const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../rite-generator');
    const py = `
import json, sys
from lib.cargas_termicas import cargas_desde_locales
from lib.mapeo import _num
loc = json.loads(sys.argv[1])
c = cargas_desde_locales(loc, "D3", "SUELO RADIANTE")
print(json.dumps({"emisores": [x["emisor"] for x in c], "num": _num(9.0 + 11.3), "num2": _num("12.50")}))`;
    const out = JSON.parse(execFileSync(process.env.PYTHON || 'python', ['-I', '-c', `import sys; sys.path.insert(0, ${JSON.stringify(dir)})\n${py}`, JSON.stringify(g8)], { encoding: 'utf8' }));
    const n0 = g8.plantas[0].locales.length;
    assert.ok(out.emisores.slice(0, n0).every(x => x === 'SUELO RADIANTE'));
    assert.ok(out.emisores.slice(n0).every(x => x === 'CONDUCTOS'));
    assert.equal(out.num, '20.3');
    assert.equal(out.num2, '12.5');
}

console.log('✓ localesRite: 9 bloques OK');
