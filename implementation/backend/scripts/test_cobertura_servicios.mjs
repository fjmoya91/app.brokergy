/**
 * Cobertura de servicios (`coberturaServicios` + `avisoCobertura`, logic/fichaCe3x.js).
 *
 * La MISMA cuenta para el panel «Demanda cubierta en total» de Instalaciones y
 * para el estado de la pestaña (y con él «Faltan N para generar»). Solo PARA el
 * ACS distinto del 100 %, que es lo que CE3X rechaza («La instalación de ACS no
 * está bien definida»); lo demás avisa.
 *
 *   node implementation/backend/scripts/test_cobertura_servicios.mjs
 */
import { coberturaServicios, avisoCobertura }
    from '../../frontend/src/features/cee-envolvente/logic/fichaCe3x.js';
import { faltaParaGenerar }
    from '../../frontend/src/features/cee-envolvente/logic/pendientes.js';

let fallos = 0;
const ok = (cond, que) => {
    console.log(`${cond ? '  ✓' : '  ✗'} ${que}`);
    if (!cond) fallos++;
};
const total = (cob, s) => cob.filas.find(([x]) => x === s)?.[1];

// 1. Caldera mixta sola: calefacción y ACS al 100 %.
const caldera = { slot: 'mixto2', nombre: 'CALDERA', pct_calefaccion: '100', pct_acs: '100' };
let c = coberturaServicios([caldera]);
ok(total(c, 'acs') === 100 && total(c, 'calefaccion') === 100, 'caldera mixta: 100 · 100');
ok(avisoCobertura(c) === null, 'caldera mixta: sin aviso');

// 2. La caldera pasa a solo calefacción: el ACS se queda a 0 → PARA.
const soloCal = { slot: 'calefaccion', nombre: 'CALDERA' };
c = coberturaServicios([soloCal]);
ok(total(c, 'acs') === 0, 'solo calefacción: el ACS sale a 0 aunque nadie lo dé');
let a = avisoCobertura(c);
ok(a?.estado.startsWith('!') && /ACS cubre el 0 %/.test(a.estado), 'solo calefacción: «! el ACS cubre el 0 %»');

// 3. ...y con el termo añadido, resuelto.
const termo = { slot: 'ACS', nombre: 'TERMO ELÉCTRICO', pct_acs: '100' };
ok(avisoCobertura(coberturaServicios([soloCal, termo])) === null, 'con el termo: sin aviso');

// 4. ACS pasado: caldera mixta + termo al 100 % → 200 % → PARA.
a = avisoCobertura(coberturaServicios([caldera, termo]));
ok(a?.estado === '! el ACS cubre el 200 %', `ACS al 200 %: «${a?.estado}»`);

// 5. Sin porcentaje = 100 %; vaciado a mano = 0 %; sin nombre no cuenta.
c = coberturaServicios([{ slot: 'mixto2', nombre: 'X' }]);
ok(total(c, 'acs') === 100, 'sin porcentaje escrito cuenta como 100 %');
c = coberturaServicios([{ slot: 'mixto2', nombre: 'X', pct_acs: '' }]);
ok(total(c, 'acs') === 0, 'porcentaje vaciado cuenta como 0 %');
c = coberturaServicios([{ slot: 'mixto2', nombre: '' }, caldera]);
ok(total(c, 'acs') === 100, 'la tarjeta sin nombre no cuenta');

// 6. Las placas (slot `renovable`) no son clima: no cuentan (antes caían en el tipo por defecto).
c = coberturaServicios([caldera, { slot: 'renovable', nombre: 'PLACAS SOLARES EXISTENTES' }]);
ok(total(c, 'acs') === 100 && total(c, 'calefaccion') === 100, 'las placas no suman cobertura');

// 7. Hibridación en el final: la aerotermia al 79 % + la caldera que se queda con su 21 %.
const aero = { slot: 'mixto2', nombre: 'AEROTERMIA', pct_calefaccion: '79', pct_acs: '79' };
c = coberturaServicios([aero], [{ nombre: 'CALDERA', slot: 'mixto2', pct: { calefaccion: 21, acs: 21 } }]);
ok(total(c, 'acs') === 100 && total(c, 'calefaccion') === 100, 'hibridación 79 + 21 conservado = 100');
ok(avisoCobertura(c) === null, 'hibridación: sin aviso');

// 8. Calefacción pasada (aires de frío y calor + caldera): avisa, NO para.
const aires = { slot: 'climatizacion', nombre: 'AIRE ACONDICIONADO', pct_calefaccion: '100', pct_refrigeracion: '100' };
a = avisoCobertura(coberturaServicios([caldera, aires]));
ok(a && !a.estado.startsWith('!') && /calefacción pasa del 100 %/.test(a.estado),
   `calefacción al 200 %: aviso sin bloqueo («${a?.estado}»)`);

// 9. Calefacción corta: avisa, no para. El frío corto no se avisa.
a = avisoCobertura(coberturaServicios([{ ...caldera, pct_calefaccion: '60' }]));
ok(a && !a.estado.startsWith('!') && /60 %/.test(a.estado), 'calefacción al 60 %: aviso sin bloqueo');
a = avisoCobertura(coberturaServicios([caldera, { ...aires, slot: 'refrigeracion', pct_refrigeracion: '30' }]));
ok(a === null, 'el frío al 30 % no se avisa');

// 10. Llega a «Faltan N para generar»: el ACS corto bloquea; la calefacción corta no.
const pestana = (cob) => [{ id: 'instalaciones', etiqueta: 'Instalaciones',
                            ...(avisoCobertura(cob) || { estado: '✓ completo', tono: 'ok' }) }];
const falta = (cob) => faltaParaGenerar({ muros: {}, lucernarios: {}, plantas: [], entrada: 'X',
                                         ventanas: true, pestanas: pestana(cob) });
ok(falta(coberturaServicios([soloCal])).bloquean === 1, 'ACS sin cubrir: bloquea en «Faltan N»');
ok(falta(coberturaServicios([{ ...caldera, pct_calefaccion: '60' }])).bloquean === 0,
   'calefacción corta: sale en la lista pero no bloquea');

console.log(fallos ? `\n${fallos} FALLOS` : '\nTodo bien');
process.exit(fallos ? 1 : 0);
