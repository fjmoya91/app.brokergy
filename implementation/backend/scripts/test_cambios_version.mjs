/**
 * Lo que cambia entre dos VERSIONES del certificado (`logic/versionesCex.js`).
 *
 * Una ventana nueva, quitada o movida a otra pared; una pared que cambia de tipo;
 * una zona; una medida; nada; el tope de líneas; los nombres de persona; y el
 * nombre del archivado (sin puntos de más, ASCII). Sin red ni Drive.
 *
 *   node implementation/backend/scripts/test_cambios_version.mjs
 */
import { fotoDelTrabajo, cambiosEntre, nombreArchivado, versionDeNombre, textoHistorial,
         recortarVersiones, fechaEnNombre, VERSIONES_MAX, CAMBIOS_MAX }
    from '../../frontend/src/features/cee-envolvente/logic/versionesCex.js';

let fallos = 0;
const ok = (cond, que, extra) => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${que}${!cond && extra !== undefined ? `\n      → ${JSON.stringify(extra)}` : ''}`);
    if (!cond) fallos++;
};
const clon = (o) => JSON.parse(JSON.stringify(o));

//: Un edificio pequeño: dos fachadas, una medianera y la cubierta.
const geometria = { elementos: [
    { id: 'FBN1', planta: 'PLANTA BAJA', nivel: 0, tipo: 'FACHADA', orientacion: 'N', superficie: { value: 20 } },
    { id: 'FBE1', planta: 'PLANTA BAJA', nivel: 0, tipo: 'FACHADA', orientacion: 'E', superficie: { value: 15 } },
    { id: 'MBS1', planta: 'PLANTA BAJA', nivel: 0, tipo: 'MEDIANERA', orientacion: 'S', superficie: { value: 20 } },
    { id: 'CUB1', planta: 'PLANTA BAJA', nivel: 0, tipo: 'CUBIERTA', superficie: { value: 80 } },
] };
const hueco = (id, cerramiento, ancho = 1.2, alto = 1.1, extra = {}) =>
    ({ id, cerramiento, ancho, alto, tipo: 'Hueco', ...extra });
const ficha = {
    version_ce3x: '3.2',
    generales: { superficie_util_habitable: { valor: 80, de: 'x' }, ano_construccion: { valor: 1975 } },
    instalaciones: [{ slot: 'calefaccion', nombre: 'Caldera de gasóleo', generador: 'Caldera estándar',
                      combustible: 'Gasóleo', rendimiento: 0.85, potencia: 24 }],
    medidas: [{ id: 'aerotermia', nombre: 'Aerotermia', inversion: 9000, instalaciones: [{ x: 1 }] }],
    envolvente: {
        huecos: [hueco('V1', 'FBN1'), hueco('V2', 'FBN1'), hueco('PE', 'FBE1', 0.9, 2.05, { marco: 'MADERA', porc_marco: '90' })],
        paredes: { movidas: {}, nuevas: [] },
        huecos_defecto: { vidrio: 'DOBLE', marco: 'METALICO_SIN_RPT', persiana: true },
        entrada: { valor: { pared: 'FBE1' } },
        excluir_ids: { ids: [] }, reclasificar: {}, renombrar: {}, orientaciones: {}, u_por_cerramiento: {},
        mejora: { cerramientos: [], cubierta: {} },
    },
};
const zonas = [{ indice: 0, nivel: 0, uso: 'GARAJE', area_m2: 21.3 }];
const v1 = fotoDelTrabajo({ ficha, geometria, zonas });

console.log('La foto');
const peso = JSON.stringify(v1).length;
ok(peso < 4000, `pesa poco (${peso} bytes)`);
ok(v1.p.length === 3 && v1.h.length === 3 && v1.z.length === 1, 'paredes, huecos y zonas');
ok(!JSON.stringify(v1).includes('"de"'), 'sin el «de dónde sale»');

console.log('Nada cambia');
const igual = cambiosEntre(v1, fotoDelTrabajo({ ficha: clon(ficha), geometria, zonas }));
ok(igual && igual.total === 0 && igual.lineas.length === 0, 'sin cambios → lista vacía', igual);
ok(cambiosEntre(null, v1) === null, 'sin foto anterior → null (no se sabe)');

const con = (fn) => { const f = clon(ficha); fn(f); return fotoDelTrabajo({ ficha: f, geometria, zonas }); };

console.log('Huecos');
let c = cambiosEntre(v1, con(f => f.envolvente.huecos.push(hueco('V3', 'FBE1', 1.5, 1.2))));
ok(c.total === 1 && /Ventana 3 nueva en Fachada este \(1,5 × 1,2 m\)/.test(c.lineas[0]), 'añadir una ventana', c);
c = cambiosEntre(v1, con(f => f.envolvente.huecos.push(hueco('V3', 'FBE1'), hueco('V4', 'FBE1'))));
ok(c.total === 1 && /Fachada este: 2 ventanas nuevas \(V3, V4\)/.test(c.lineas[0]), 'añadir dos → una línea', c);
c = cambiosEntre(v1, con(f => f.envolvente.huecos.splice(1, 1)));
ok(c.total === 1 && /Se quita ventana 2 de Fachada norte/.test(c.lineas[0]), 'quitar una ventana', c);
c = cambiosEntre(v1, con(f => { f.envolvente.huecos[1].cerramiento = 'FBE1'; }));
ok(c.total === 1 && /Ventana 2 pasa de Fachada norte a Fachada este/.test(c.lineas[0]), 'mover una ventana de pared', c);
c = cambiosEntre(v1, con(f => { f.envolvente.huecos[0].ancho = 1.4; }));
ok(c.total === 1 && /Ventana 1 \(Fachada norte\): mide 1,4 × 1,1 m \(antes 1,2 × 1,1 m\)/.test(c.lineas[0]), 'otro tamaño', c);
c = cambiosEntre(v1, con(f => { f.envolvente.huecos[0].marco = 'PVC'; }));
ok(c.total === 1 && /Ventana 1 \(Fachada norte\): carpintería/.test(c.lineas[0]), 'otra carpintería', c);
c = cambiosEntre(v1, con(f => { f.envolvente.huecos[0].id = 'V1 - CAMBIA'; }));
ok(c.total === 1 && /se cambia en la obra/.test(c.lineas[0]), 'se cambia en la obra', c);
c = cambiosEntre(v1, con(f => { const [a, b] = f.envolvente.huecos; a.id = 'V2'; b.id = 'V1'; }));
ok(c.total === 0, 'renumerar dos iguales en la misma pared no es un cambio', c);

console.log('Paredes');
c = cambiosEntre(v1, con(f => { f.envolvente.reclasificar = { MBS1: 'FACHADA' }; }));
ok(c.total === 1 && /^Medianera sur pasa a fachada$/.test(c.lineas[0]), 'medianera → fachada, con nombre de persona', c);
c = cambiosEntre(v1, con(f => { f.envolvente.excluir_ids = { ids: ['FBE1'] }; }));
ok(c.lineas.some(l => /Fachada este: se aparta/.test(l)), 'apartar una pared', c);
c = cambiosEntre(v1, con(f => { f.envolvente.u_por_cerramiento = { FBN1: 0.45 }; }));
ok(c.total === 1 && /Fachada norte: U = 0,45/.test(c.lineas[0]), 'U a mano', c);
c = cambiosEntre(v1, con(f => { f.envolvente.paredes.nuevas = [{ id: 'PB1', planta: 'PLANTA BAJA', tipo: 'PARTICION_VERTICAL' }]; }));
ok(c.total === 1 && /Pared nueva dibujada: pared a local en planta baja/.test(c.lineas[0]), 'pared dibujada', c);

console.log('Zonas, cubierta, equipos, medidas y generales');
c = cambiosEntre(v1, fotoDelTrabajo({ ficha, geometria, zonas: [...zonas, { nivel: 1, uso: 'PORCHE', area_m2: 12 }] }));
ok(c.total === 1 && /Zona nueva fuera de la vivienda: porche en planta 1 \(12 m²\)/.test(c.lineas[0]), 'zona nueva', c);
c = cambiosEntre(v1, fotoDelTrabajo({ ficha, geometria, zonas: [{ ...zonas[0], area_m2: 25 }] }));
ok(c.total === 1 && /Garaje en planta baja: 25 m² \(antes 21,3\)/.test(c.lineas[0]), 'zona con otros m²', c);
c = cambiosEntre(v1, fotoDelTrabajo({ ficha, geometria, zonas: [] }));
ok(c.total === 1 && /Se quita la zona de garaje/.test(c.lineas[0]), 'zona quitada', c);
c = cambiosEntre(v1, con(f => { f.envolvente.mejora.cubierta = { 'PLANTA BAJA': { entera: true } }; }));
ok(c.total === 1 && /cubierta de planta baja se reforma/.test(c.lineas[0]), 'cubierta que se reforma', c);
c = cambiosEntre(v1, con(f => { f.medidas[0].inversion = 9500; }));
ok(c.total === 1 && /Medida «Aerotermia»: inversión 9500 € \(antes 9000 €\)/.test(c.lineas[0]), 'medida: inversión', c);
c = cambiosEntre(v1, con(f => f.medidas.push({ id: 'fv', nombre: 'Autoconsumo' })));
ok(c.total === 1 && /Medida de mejora nueva: Autoconsumo/.test(c.lineas[0]), 'medida nueva', c);
c = cambiosEntre(v1, con(f => { f.instalaciones[0].potencia = 28; }));
ok(c.total === 1 && /potencia 28 kW \(antes 24\)/.test(c.lineas[0]), 'equipo: potencia', c);
c = cambiosEntre(v1, con(f => { f.generales.superficie_util_habitable.valor = 92; }));
ok(c.total === 1 && /Superficie útil: 92 m² \(antes 80 m²\)/.test(c.lineas[0]), 'superficie', c);
c = cambiosEntre(v1, con(f => { f.envolvente.huecos_defecto.persiana = false; }));
ok(c.total === 1 && /Ventanas de la vivienda/.test(c.lineas[0]), 'ventanas de la vivienda', c);
c = cambiosEntre(v1, con(f => { f.version_ce3x = '2.3'; }));
ok(c.total === 1 && c.lineas[0] === 'Versión de CE3X: 2.3 (antes 3.2)', 'versión de CE3X tal cual', c);

console.log('Tope de líneas');
const muchasZonas = Array.from({ length: 20 }, (_, i) => ({ nivel: i + 1, uso: 'ALMACEN', area_m2: 5 + i }));
c = cambiosEntre(v1, fotoDelTrabajo({ ficha, geometria, zonas: [...zonas, ...muchasZonas] }));
ok(c.total === 20 && c.mas === 8, '20 cambios', c);
ok(c.lineas.length === CAMBIOS_MAX + 1 && /^…y \d+ cambios? más$/.test(c.lineas.at(-1)), `como mucho ${CAMBIOS_MAX} y «…y N más»`, c.lineas.at(-1));

console.log('Nombres y historial');
const arch = nombreArchivado('26RES060_186 - CEE INICIAL_REVISAR.cex', 2, '2026-11-30T13:32:00Z');
ok(arch === '26RES060_186 - CEE INICIAL_REVISAR - v2 - 2026-11-30 14h32.cex', 'nombre en OLD con versión y hora de Madrid', arch);
ok((arch.match(/\./g) || []).length === 1 && /^[\x20-\x7e]+$/.test(arch), 'un solo punto y ASCII');
ok(versionDeNombre(arch) === 2 && versionDeNombre('x - CEE INICIAL_REVISAR_OLD3.cex') === null, 'se reconoce el número');
ok(fechaEnNombre('2026-07-01T10:05:00Z') === '2026-07-01 12h05', 'horario de verano');
const txt = textoHistorial([{ n: 1, at: '2026-11-29T10:00:00Z', quien: 'Fran' },
                            { n: 2, at: '2026-11-30T13:32:00Z', quien: 'Ana', cambios: ['Ventana 3 nueva'], nombre_archivado: null }],
                           { fase: 'inicial', obra: '26RES060_186', previasSinDetalle: 2 });
ok(/Versión 2 · 30\/11\/2026 14:32 · Ana · VIGENTE/.test(txt) && /Primera versión/.test(txt) && /2 versiones/.test(txt), 'texto del historial');
ok(txt.indexOf('Versión 2') < txt.indexOf('Versión 1'), 'la más nueva primero');
const muchas = recortarVersiones(Array.from({ length: 45 }, (_, i) => ({ n: i + 1 })));
ok(muchas.length === VERSIONES_MAX && muchas[0].n === 16 && muchas.at(-1).n === 45, `se quedan las ${VERSIONES_MAX} más nuevas`);

console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\n✓ Todo bien');
process.exit(fallos ? 1 : 0);
