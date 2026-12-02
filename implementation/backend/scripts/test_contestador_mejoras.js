// Pruebas de las mejoras del contestador del 01/12/2026: el primer mensaje que la bienvenida no coge,
// la propuesta que no se promete si nadie da el alta, las frases que ya le dijimos y la cortesía que se
// calla sin llamar al modelo. Puras: no tocan la BD ni envían nada.
//   node implementation/backend/scripts/test_contestador_mejoras.js
'use strict';
let ok = 0, ko = 0;
const prueba = (nombre, cond, extra = '') => {
    if (cond) { ok++; console.log(`  ✓ ${nombre}`); }
    else { ko++; console.log(`  ✗ ${nombre}${extra ? `\n      ${extra}` : ''}`); }
};

const { bienvenidaLoTiene } = require('../services/contestadorWhatsapp');
const { quitarPropuesta } = require('../services/contestadorPromesas');
const { sinFrasesRepetidas } = require('../services/contestadorCerebro');
const { esCortesia } = require('../utils/bandejaWhatsapp');

console.log('El primer mensaje: solo es de la bienvenida si la bienvenida lo ha cogido');
prueba('sin fila → no es suyo (se contesta)', !bienvenidaLoTiene(null));
prueba('PENDIENTE → suyo', bienvenidaLoTiene({ estado: 'PENDIENTE' }));
prueba('ENVIADA → suyo', bienvenidaLoTiene({ estado: 'ENVIADA' }));
prueba('DESCARTADA → no es suyo', !bienvenidaLoTiene({ estado: 'DESCARTADA' }));
prueba('ERROR → no es suyo', !bienvenidaLoTiene({ estado: 'ERROR' }));

console.log('\nLa propuesta no se promete si nadie da el alta');
const q1 = quitarPropuesta('Buenas tardes, Juan.\n\nLo de Andrés aún no está dado de alta.\n\nVamos a revisar lo que nos has mandado y te pasamos la propuesta.');
prueba('se va la frase de la propuesta, entera', q1.quitado.length === 1 && !/propuesta|revisar/.test(q1.texto) && /aún no está dado de alta/.test(q1.texto), JSON.stringify(q1));
const q2 = quitarPropuesta('Lo que nos mandó está pendiente de revisión, y con eso te pasamos la propuesta. Hasta que el certificado esté registrado, la obra no se puede facturar.');
prueba('dentro de un párrafo, solo esa frase', q2.texto === 'Hasta que el certificado esté registrado, la obra no se puede facturar.', JSON.stringify(q2));
const q3 = quitarPropuesta('Ya tengo las fotos en el expediente.');
prueba('sin promesa, el texto no cambia', q3.quitado.length === 0 && q3.texto === 'Ya tengo las fotos en el expediente.');

console.log('\nLo que ya le dijimos hace un rato, frase a frase');
const antes = ['Lo de Andrés todavía no está dado de alta con nosotros. La obra no se puede facturar hasta que el certificado energético inicial esté registrado, así que de momento no le lances la factura.'];
const r1 = sinFrasesRepetidas('No hay expediente ni certificado inicial todavía.\n\nHasta que el certificado inicial esté registrado, la obra no se puede facturar.', antes);
prueba('la frase ya dicha (con otras palabras alrededor) se va', r1.quitadas.length === 1 && !/facturar/.test(r1.mensaje), JSON.stringify(r1));
const r2 = sinFrasesRepetidas('Ya tengo las fotos de la caldera en el expediente.', ['Ya tengo las fotos de la fachada en el expediente.']);
prueba('una frase parecida pero con algo nuevo se queda', !r2.quitadas.length);
const r3 = sinFrasesRepetidas('¿La obra no se puede facturar hasta que el certificado inicial esté registrado?', antes);
prueba('una pregunta se queda', !r3.quitadas.length);
const r4 = sinFrasesRepetidas('Te falta esto:\n- la foto de la placa.\n- la factura.\n\nHasta que el certificado inicial esté registrado, la obra no se puede facturar.', antes);
prueba('una lista en otro párrafo no se junta', r4.quitadas.length === 1 && r4.mensaje === 'Te falta esto:\n- la foto de la placa.\n- la factura.', JSON.stringify(r4));
const r4b = sinFrasesRepetidas('Ya tengo la placa.\nHasta que el certificado inicial esté registrado, la obra no se puede facturar.\nFalta la factura.', antes);
prueba('dentro del párrafo, los saltos de línea se conservan', r4b.mensaje === 'Ya tengo la placa.\nFalta la factura.', JSON.stringify(r4b));
const r5 = sinFrasesRepetidas('La obra no se puede facturar hasta que el certificado inicial esté registrado: {ENLACE_SUBIDA}', antes);
prueba('una frase con su enlace (marca) se queda', !r5.quitadas.length);
prueba('sin nada dicho antes, no cambia', sinFrasesRepetidas('Hola, todo bien.', []).mensaje === 'Hola, todo bien.');

console.log('\nLa cortesía se calla sin llamar al modelo');
for (const t of ['Okk', 'Okkk', 'Vale, geniaaaal!!! 😊', 'Lo que necesites me dices', 'Ok, cualquier cosa me dices', 'Quedo a la espera, gracias', 'Cualquier cosa me avisas']) prueba(`«${t}» → cortesía`, esCortesia({ tipo: 'chat', texto: t }));
for (const t of ['me lo mandas', 'Quedo a la espera de la factura', 'Se lo mando muchas gracias', 'Llámame', 'vale mañana te lo mando', 'Ya me dices algo', 'me avisas cuando lo tengas', 'Ok me comentas']) prueba(`«${t}» → NO es cortesía`, !esCortesia({ tipo: 'chat', texto: t }));

console.log(`\n${ok} bien, ${ko} mal`);
process.exitCode = ko ? 1 : 0;
