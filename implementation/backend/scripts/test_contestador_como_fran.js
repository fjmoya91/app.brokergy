// Pruebas de lo que delataba al contestador como un programa (repaso del 27–30/11/2026: 99 turnos,
// 55 enviados). Solo lo puro: no lee ni escribe nada.
//   node scripts/test_contestador_como_fran.js
const assert = require('assert');
const K = require('../services/contestadorCerebro');
const C = require('../services/contestadorWhatsapp');

let ok = 0;
function prueba(nombre, fn) {
    try { fn(); ok++; console.log(`✓ ${nombre}`); }
    catch (e) { process.exitCode = 1; console.log(`✗ ${nombre}\n  ${e.message}`); }
}
const R = (mensaje, extra = {}) => K.ajustarRespuesta({ accion: 'RESPONDER', mensaje, acuse: '', motivo: '' }, { lineas: [] }, extra);

prueba('una nota de voz sin oír al final (o sin nada escrito) no se contesta: a Fran (C1386, C1390)', () => {
    const sin = [{ tipo: 'ptt', t: 1, _sinOir: true, _error: 'audio: timeout' }];
    assert.deepStrictEqual(C.audioSinOir(sin), { n: 1, ultimo: true, conTexto: false });
    const r = R('Hola Juan, lo de Trujillo va bien.', { audioSinOir: C.audioSinOir(sin) });
    assert.strictEqual(r.accion, 'ESCALAR');
    assert.strictEqual(r.borrador, 'Hola Juan, lo de Trujillo va bien.');
    // Oída, no cuenta; con texto después del audio, se contesta lo escrito.
    assert.strictEqual(C.audioSinOir([{ tipo: 'ptt', _transcripcion: 'hola' }]), null);
    const luego = C.audioSinOir([...sin, { tipo: 'chat', texto: '¿Cuándo pasa el técnico por casa?' }]);
    assert.strictEqual(luego.ultimo, false);
    assert.strictEqual(R('El técnico te llama esta semana.', { audioSinOir: luego }).accion, 'RESPONDER');
    // El acuse de un ESCALAR no habla del audio.
    const e = K.ajustarRespuesta({ accion: 'ESCALAR', acuse: 'He escuchado tu audio, ahora lo miro.' }, { lineas: [] }, { audioSinOir: luego });
    assert.strictEqual(e.acuse, '');
});

prueba('«no me han llegado», «reenvíamelo» y «no me aparece» no salen solos (C1404, C1416)', () => {
    for (const t of ['Hola Josete, no me han llegado las fotos.', 'WhatsApp no me deja descargarlas, ¿me las mandas de nuevo?', 'Reenvíamelo cuando puedas.',
        'La calle Peñarroya no me aparece en ningún expediente.', 'No la encuentro en el sistema.']) {
        assert.strictEqual(R(t).accion, 'ESCALAR', t);
    }
    assert.strictEqual(R('Ya tengo las fotos, gracias.').accion, 'RESPONDER');
});

prueba('«he visto/escuchado tu audio» se quita (C1336)', () => {
    assert.strictEqual(R('He escuchado tu audio. El lunes paso a ver la caldera.').mensaje, 'El lunes paso a ver la caldera.');
});

prueba('«perdona la tardanza» solo si lo último suyo lleva un día', () => {
    assert.strictEqual(R('Buenos días Mamen, perdona la tardanza. Ya tengo la factura.', { tardeHoras: 0.3 }).mensaje, 'Buenos días Mamen. Ya tengo la factura.');
    assert.strictEqual(K.sinTardanza('Perdona la tardanza, Mamen. Ya tengo la factura en el expediente.'), 'Ya tengo la factura en el expediente.');
    assert.strictEqual(K.sinTardanza('Perdona la tardanza, ya tengo la factura.'), 'Ya tengo la factura.');
    assert.strictEqual(R('Perdona la tardanza, ya tengo la factura.', { tardeHoras: 30 }).mensaje, 'Perdona la tardanza, ya tengo la factura.');
});

prueba('el nombre del saludo: ni apellidos ni la empresa, y el compuesto entero (C1403, C1389, C1377)', () => {
    const toni = C.nombresPermitidos([{ tipo: 'cliente', nombre: 'ANTONIA CONDES', pila: 'ANTONIA' }, { tipo: 'partner', persona: 'PEDRO FERNANDEZ' }], 'Toñi');
    assert.strictEqual(K.saludoSeguro('Hola Fernández, ya tengo el DNI.', toni, 'Toñi'), 'Hola, ya tengo el DNI.');
    assert.strictEqual(K.saludoSeguro('Buenos días Fernández. Ya tengo el DNI.', toni, 'Toñi'), 'Buenos días. Ya tengo el DNI.');
    assert.strictEqual(K.saludoSeguro('Hola Toñi, ya tengo el DNI.', toni, 'Toñi'), 'Hola Toñi, ya tengo el DNI.');
    const jm = C.nombresPermitidos([{ tipo: 'cliente', nombre: 'JOSE MIGUEL GARCIA', pila: 'JOSE MIGUEL' }], C.pilaDe('JOSE MIGUEL'));
    assert.strictEqual(K.saludoSeguro('Hola José, ya está.', jm, 'José Miguel'), 'Hola José Miguel, ya está.');
    assert.strictEqual(K.saludoSeguro('Hola José Miguel, ya está.', jm, 'José Miguel'), 'Hola José Miguel, ya está.');
    assert.strictEqual(K.saludoSeguro('Hola, ya está.', jm, 'José Miguel'), 'Hola, ya está.');
    assert.strictEqual(K.saludoSeguro('Hola Fernández, ya está.', [], null), 'Hola Fernández, ya está.', 'sin lista no se toca');
    assert.strictEqual(C.pilaDe('JUAN CARLOS LOPEZ'), 'Juan Carlos');
    assert.strictEqual(C.pilaDe('Juan Pérez'), 'Juan');
    assert.strictEqual(C.nombrePilaDe([{ de_mi: true, tipo: 'chat', texto: 'Hola José Miguel, ya está' }]), 'José Miguel');
    assert.strictEqual(C.nombrePilaDe([{ de_mi: true, tipo: 'chat', texto: 'Hola Mamen, qué tal' }]), 'Mamen');
});

prueba('un «Buenos días, Fernández» nuestro no se copia: la empresa y los apellidos no son nombres (C1403)', () => {
    const fp = [{ tipo: 'partner', nombre: 'FERNÁNDEZ PORTAL, S.L.', persona: 'JUAN' }];
    const deChat = C.nombrePilaDe([{ de_mi: true, tipo: 'chat', texto: 'Buenos días, Fernández. Recibido.' }]);
    assert.strictEqual(deChat, 'Fernández');
    assert.strictEqual(C.pilaValida(deChat, fp), null);
    const lista = C.nombresPermitidos(fp, C.pilaValida(deChat, fp));
    assert.ok(!lista.includes('fernandez'));
    assert.strictEqual(K.saludoSeguro('Buenos días, Fernández.\n\nRecibido el certificado.', lista, null), 'Buenos días.\n\nRecibido el certificado.');
    // El apellido de un cliente tampoco; su nombre sí.
    const cli = [{ tipo: 'cliente', nombre: 'MARIA CARMEN LOPEZ RUIZ', pila: 'MARIA CARMEN' }];
    assert.strictEqual(C.pilaValida('López', cli), null);
    assert.strictEqual(C.pilaValida('María Carmen', cli), 'María Carmen');
});

prueba('negritas fuera en un mensaje corto', () => {
    assert.strictEqual(R('Me falta el *justificante de pago*. Cuando puedas me lo pasas.').mensaje, 'Me falta el justificante de pago. Cuando puedas me lo pasas.');
});

prueba('casi lo mismo que hace un rato no se manda dos veces (Alejandro, 30/11)', () => {
    const dichos = ['Perfecto, lo vamos a revisar y te pasamos la propuesta en cuanto la tengamos lista.'];
    const r = R('Perfecto, lo vamos a revisar y te pasamos la propuesta en cuanto esté lista.', { dichos, suyos: ['te mando otra'] });
    assert.strictEqual(r.accion, 'ESCALAR');
    assert.ok(/repetirle/.test(r.motivo));
    assert.strictEqual(R('Lo de Ramón en Fátima lo vemos y te paso la propuesta.', { dichos, suyos: ['otra'] }).accion, 'RESPONDER');
    assert.ok(C.yaDijoPropuesta([{ de_mi: true, t: 1000, texto: 'Lo vamos a revisar y te pasamos la propuesta.' }], 2000));
    assert.ok(!C.yaDijoPropuesta([{ de_mi: true, t: 1000, texto: 'Lo vamos a revisar y te pasamos la propuesta.' }], 1000 + 90000));
});

prueba('la espera no es siempre la misma, pero es fija para cada mensaje', () => {
    const a = [{ id: 'false_34600_AAA1', t: 1 }];
    const b = [{ id: 'false_34600_BBB7', t: 1 }];
    const va = C.silencioPara(a, 1000, { variar: true });
    assert.strictEqual(va, C.silencioPara(a, 1000, { variar: true }), 'el mismo mensaje, la misma espera');
    assert.ok(va >= 15 && va <= 24 && C.silencioPara(b, 1000, { variar: true }) <= 24);
    assert.strictEqual(C.silencioPara(a, 1000), 15, 'sin variar, la base');
    const ids = Array.from({ length: 40 }, (_, i) => C.silencioPara([{ id: `m${i}x${i * 7}`, t: 1 }], 1000, { variar: true }));
    assert.ok(new Set(ids).size > 4, 'se reparte');
});

prueba('«que me llame» se contesta (Fran, 30/11) y Fran lo sabe por el aviso', () => {
    assert.ok(C.esLlamada({ accion: 'RESPONDER', aviso: 'quiere hablar por teléfono' }));
    assert.ok(C.esLlamada({ accion: 'RESPONDER', aviso: 'pide que le llames' }));
    assert.ok(!C.esLlamada({ accion: 'RESPONDER', aviso: 'falta confirmar la fecha de las facturas' }));
    const casa = require('../utils/decididoCasa').paraPrompt();
    assert.ok(/le devuelves tú la llamada/.test(casa) && /quiere hablar por teléfono/.test(casa));
    const ch = { rol: 'cliente', personas: [{ tipo: 'cliente', id: 'c1', nombre: 'Ana García' }], obras: [], texto: '[10/11 10:03] ELLOS: ¿Te puedo llamar?' };
    const dossier = { numero_expediente: '26RES060_999', referencia: 'C/ Mayor 1', fase: 'PTE_DOCUMENTACION', pendientes: [], enlaces: {} };
    const { prompt } = K.construirPrompt(ch, { tipo: 'expediente', codigo: '26RES060_999' }, dossier, { lineas: [], slots: new Set() });
    assert.ok(/pide que le llames o pregunta si te puede llamar: RESPONDER/.test(prompt), 'el prompt la contesta');
    assert.ok(/persona o un programa: ESCALAR/.test(prompt), 'lo de persona o programa sigue siendo de Fran');
});

console.log(`\n${ok} pruebas bien${process.exitCode ? ', con FALLOS' : ''}.`);
