// Prueba de logic/nombresHumanos.js (vista sencilla de la envolvente):
// nombres de persona para paredes y huecos, sin tocar el código del .cex.
import {
    nombresHumanosParedes, nombreHumanoPared, nombreHumanoHueco, nombreBasePared, nombreHumanoPlanta,
} from '../../frontend/src/features/cee-envolvente/logic/nombresHumanos.js';

let fallos = 0;
const ok = (cond, que) => { console.log(`${cond ? '  ✓' : '  ✗'} ${que}`); if (!cond) fallos++; };

const muros = [
    { id: 'FBN1', planta: 'PB', tipo: 'FACHADA', orientacion: 'N' },
    { id: 'FBN2', planta: 'PB', tipo: 'FACHADA', orientacion: 'N' },
    { id: 'MBE1', planta: 'PB', tipo: 'MEDIANERA', orientacion: 'E' },
    { id: 'PBS1', planta: 'PB', tipo: 'PARTICION_INTERIOR_VERTICAL', orientacion: 'S' },
    { id: 'F1N1', planta: 'P1', tipo: 'FACHADA', orientacion: 'N' },
    { id: 'FBO1', planta: 'PB', tipo: 'FACHADA', orientacion: '—', orientacion_manual: 'SO' },
    { id: 'FBS1', planta: 'PB', tipo: 'FACHADA', orientacion: 'S', nombre_manual: 'CALLE MAYOR' },
    { id: 'FBE1', planta: 'PB', tipo: 'MEDIANERA', orientacion: 'E', nombre_manual: 'MBE1' },
    { id: 'X1', planta: 'PB', tipo: 'FACHADA', orientacion: '—' },
];
const n = nombresHumanosParedes(muros);

console.log('Paredes');
ok(n.get('FBN1') === 'Fachada norte', 'la primera fachada norte no lleva número');
ok(n.get('FBN2') === 'Fachada norte 2', 'la segunda de la misma planta lleva «2»');
ok(n.get('F1N1') === 'Fachada norte', 'en otra planta se vuelve a empezar');
ok(n.get('MBE1') === 'Medianera este', 'medianera con rumbo');
ok(n.get('PBS1') === 'Pared a local sur', 'partición (tipo del motor traducido)');
ok(n.get('FBO1') === 'Fachada suroeste', 'manda el rumbo que puso una persona');
ok(n.get('FBS1') === 'CALLE MAYOR', 'el nombre escrito por una persona se respeta');
ok(n.get('FBE1') === 'Medianera este 2', 'el nombre propuesto al reclasificar NO es propio');
ok(n.get('X1') === 'Fachada', 'sin rumbo, solo el tipo');
ok(nombreHumanoPared(muros[1], muros) === 'Fachada norte 2', 'nombreHumanoPared en su conjunto');
ok(nombreBasePared({ tipo: 'RARO' }) === 'Pared', 'tipo desconocido');

console.log('Huecos');
ok(nombreHumanoHueco({ nombre: 'V3' }) === 'Ventana 3', 'V3 → Ventana 3');
ok(nombreHumanoHueco({ nombre: 'P1' }) === 'Puerta 1', 'P1 → Puerta 1');
ok(nombreHumanoHueco('L2') === 'Lucernario 2', 'L2 → Lucernario 2');
ok(nombreHumanoHueco({ nombre: 'V1', cambia: true }) === 'Ventana 1 (se cambia)', 'reforma en palabras');
ok(nombreHumanoHueco({ nombre: 'V1 - CAMBIA' }) === 'Ventana 1 (se cambia)', 'sufijo ya en el nombre');
ok(nombreHumanoHueco({ nombre: 'Balcón salón' }) === 'Balcón salón', 'nombre propio tal cual');

ok(nombreHumanoPlanta({ nombre: 'PLANTA BAJA' }) === 'Planta baja', 'PLANTA BAJA → Planta baja');
ok(nombreHumanoPlanta('PLANTA 1') === 'Planta 1', 'PLANTA 1 → Planta 1');
ok(nombreHumanoPlanta({ id: 'PB' }) === 'Pb', 'sin nombre, el id');
ok(nombreHumanoPlanta(null) === '', 'nada → vacío');

console.log(fallos ? `\n${fallos} fallo(s)` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
