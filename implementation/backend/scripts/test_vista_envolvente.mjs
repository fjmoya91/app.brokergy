/**
 * QUÉ VISTA de la envolvente se pinta (`logic/vistaEnvolvente.js`, regla 247).
 *
 * Desde el 30/11/2026 el certificador externo (`origen=ext`) entra a la SENCILLA
 * y el equipo interno sigue en la COMPLETA; y por debajo de 1024 px (tableta y
 * móvil) la de por defecto es la SENCILLA para TODOS. Lo que puede romperse en
 * silencio es el ORDEN de lo que manda: el conmutador de esta pestaña; después
 * `?vista=`; después lo recordado en el navegador; y al final el valor por
 * defecto (ancho < 1024 → sencilla; si no, según el origen). Se prueban TODAS
 * las combinaciones de origen × parámetro × recordado × ancho (y el
 * conmutador), y cómo se pinta la sencilla a cada ancho (`tamanoSencilla`).
 * Además, el título de la pestaña y cómo se le dice un fallo al certificador.
 *
 *   node implementation/backend/scripts/test_vista_envolvente.mjs
 */
import { ANCHO_MINIMO, ANCHO_MOVIL, decidirVista, tamanoSencilla, tituloPestana, vistaPorDefecto }
    from '../../frontend/src/features/cee-envolvente/logic/vistaEnvolvente.js';
import { errorEnPalabras }
    from '../../frontend/src/features/cee-envolvente/logic/errorEnPalabras.js';

let fallos = 0;
let total = 0;
const ok = (cond, que, ver = true) => {
    total++;
    if (ver || !cond) console.log(`${cond ? '  ✓' : '  ✗'} ${que}`);
    if (!cond) fallos++;
};

console.log('Por defecto, según el origen (escritorio)');
ok(vistaPorDefecto('ext') === 'nueva', 'certificador externo (ext) → sencilla');
for (const o of ['cae', 'cee', 'op', null]) ok(vistaPorDefecto(o) === 'completa', `${o ?? 'sin origen (CAE)'} → completa`);
console.log('Por defecto, por debajo de 1024 px: la sencilla para todos');
for (const o of ['ext', 'cae', 'cee', 'op', null]) {
    ok(vistaPorDefecto(o, 1023) === 'nueva' && vistaPorDefecto(o, 390) === 'nueva',
       `${o ?? 'sin origen (CAE)'} a 1023 y a 390 px → sencilla`);
}
ok(vistaPorDefecto('cae', 1024) === 'completa', 'CAE a 1024 px justos → completa');

console.log('Todas las combinaciones (origen × ?vista= × recordada × ancho)');
const ORIGENES = ['ext', 'cae', 'cee', 'op', null];
const PEDIDAS = [null, 'nueva', 'completa', 'rara'];
const RECORDADAS = [null, 'nueva', 'completa', 'basura'];
const ANCHOS = [null, 1920, ANCHO_MINIMO, ANCHO_MINIMO - 1, ANCHO_MOVIL, ANCHO_MOVIL - 1, 375, 0];
const ELEGIDAS = [null, 'nueva', 'completa', 'otra'];
let combinaciones = 0;
for (const origen of ORIGENES) for (const pedida of PEDIDAS) for (const recordada of RECORDADAS)
for (const ancho of ANCHOS) for (const elegida of ELEGIDAS) {
    combinaciones++;
    const v = decidirVista({ origen, pedida, recordada, ancho, elegida });
    const esperada = ['nueva', 'completa'].includes(elegida) ? elegida
        : ['nueva', 'completa'].includes(pedida) ? pedida
        : ['nueva', 'completa'].includes(recordada) ? recordada
        : ancho != null && ancho < ANCHO_MINIMO ? 'nueva'
        : origen === 'ext' ? 'nueva' : 'completa';
    ok(v === esperada, `origen=${origen} vista=${pedida} recordada=${recordada} ancho=${ancho} elegida=${elegida} → ${v}`, false);
}
ok(true, `${combinaciones} combinaciones comprobadas`);

console.log('Lo que manda sobre qué, dicho en casos');
ok(decidirVista({ origen: 'ext' }) === 'nueva', 'certificador sin nada → sencilla');
ok(decidirVista({ origen: 'cae' }) === 'completa', 'CAE sin nada → completa');
ok(decidirVista({ origen: 'ext', recordada: 'completa' }) === 'completa', 'certificador que eligió la avanzada → completa (recordada > defecto)');
ok(decidirVista({ origen: 'cae', recordada: 'nueva' }) === 'nueva', 'equipo que eligió la sencilla → sencilla');
ok(decidirVista({ origen: 'cae', pedida: 'completa', recordada: 'nueva' }) === 'completa', '?vista=completa manda sobre lo recordado');
ok(decidirVista({ origen: 'ext', pedida: 'nueva', recordada: 'completa' }) === 'nueva', '?vista=nueva manda sobre lo recordado');
ok(decidirVista({ origen: 'cae', ancho: 900 }) === 'nueva', 'equipo a 900 px sin nada → sencilla');
ok(decidirVista({ origen: 'cae', ancho: 390 }) === 'nueva', 'equipo en el móvil sin nada → sencilla');
ok(decidirVista({ origen: 'ext', ancho: 1023 }) === 'nueva', 'certificador a 1023 px → sencilla');
ok(decidirVista({ origen: 'cae', ancho: 1024 }) === 'completa', 'equipo a 1024 px justos → completa (como siempre)');
ok(decidirVista({ origen: 'cae', pedida: 'completa', ancho: 390 }) === 'completa', '?vista=completa en el móvil → completa (se respeta)');
ok(decidirVista({ origen: 'cae', recordada: 'completa', ancho: 800 }) === 'completa', 'quien eligió la completa la sigue viendo a 800 px');

console.log('El conmutador de esta pestaña');
ok(decidirVista({ origen: 'ext', pedida: 'nueva', elegida: 'completa' }) === 'completa', 'pulsar «Vista avanzada» con ?vista=nueva → completa al momento');
ok(decidirVista({ origen: 'cae', pedida: 'completa', elegida: 'nueva' }) === 'nueva', 'pulsar «Vista sencilla» con ?vista=completa → sencilla');
ok(decidirVista({ origen: 'cae', elegida: 'completa', ancho: 800 }) === 'completa', 'a 800 px el conmutador sigue llevando a la completa');
ok(decidirVista({ origen: 'cae', elegida: 'nueva', ancho: 800 }) === 'nueva', 'y de vuelta a la sencilla');
ok(decidirVista({ origen: 'ext', elegida: 'otra' }) === 'nueva', 'un valor raro del conmutador no cuenta');

console.log('Cómo se pinta la sencilla a cada ancho');
ok(tamanoSencilla(null) === 'escritorio', 'sin saber el ancho → escritorio');
ok(tamanoSencilla(1366) === 'escritorio' && tamanoSencilla(ANCHO_MINIMO) === 'escritorio', '1366 y 1024 → escritorio');
ok(tamanoSencilla(1023) === 'tableta' && tamanoSencilla(900) === 'tableta' && tamanoSencilla(ANCHO_MOVIL) === 'tableta',
   '1023, 900 y 768 → tableta (panel abajo, carril en iconos)');
ok(tamanoSencilla(767) === 'movil' && tamanoSencilla(390) === 'movil' && tamanoSencilla(360) === 'movil',
   '767, 390 y 360 → móvil (herramientas abajo, secciones en hoja)');

console.log('Título de la pestaña');
ok(tituloPestana('CL SAN LUIS 44 13610 CAMPO DE CRIPTANA (CIUDAD REAL)', '26RES060_1') === 'Cl San Luis 44 · Certificado', 'sin código postal ni municipio');
ok(tituloPestana('AV DE LA CONSTITUCION 3, MADRID') === 'Av de la Constitucion 3 · Certificado', 'corta en la coma y deja «de la» en minúscula');
ok(tituloPestana('', '2026EXT_1') === '2026EXT_1 · Certificado', 'sin calle, el número');
ok(tituloPestana(null, null) === 'Certificado', 'sin nada');
ok(tituloPestana('C '.repeat(40)).length <= 54, 'una calle larguísima se corta');

console.log('Un fallo, dicho para el certificador');
const sinJerga = (r) => !/motor|contenedor|geometr|VPS|pasarela/i.test(`${r.titulo} ${r.texto}`);
const conexion = errorEnPalabras('La petición no ha llegado al servidor. Casi siempre es la conexión —comprueba que tienes internet—');
ok(conexion.tipo === 'conexion' && sinJerga(conexion), 'sin red → «No hay conexión»');
const motor = errorEnPalabras('El motor de envolvente no responde: hay que mirar el contenedor «cee-engine» en el VPS.');
ok(motor.tipo === 'nuestro' && sinJerga(motor), 'motor caído → «fallo nuestro», sin jerga');
const cat = errorEnPalabras('Catastro: 403 · No insistas ahora mismo: es su WAF');
ok(cat.tipo === 'catastro' && sinJerga(cat), 'Catastro bloqueado → «El Catastro no contesta»');
ok(errorEnPalabras('Tu sesión ha caducado o no tienes acceso a este expediente').tipo === 'sesion', 'sesión caducada');
ok(errorEnPalabras('Falta la georreferencia del plano: vuelve a traer la envolvente.').tipo === 'nuestro', '«georreferencia» es jerga');
ok(errorEnPalabras('Este expediente no tiene referencia catastral.').tipo === 'otro', '«catastral» no es «Catastro»');
ok(errorEnPalabras('Señala primero por dónde se entra.').texto === 'Señala primero por dónde se entra.', 'un texto ya en palabras se deja tal cual');
ok(errorEnPalabras('') === null && errorEnPalabras(null) === null, 'sin error, nada');

console.log(fallos ? `\n✗ ${fallos} de ${total} fallan` : `\n✓ ${total} comprobaciones, todas bien`);
process.exit(fallos ? 1 : 0);
