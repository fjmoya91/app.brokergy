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

prueba('con varias obras, lo que manda necesita respaldo: si no, ni se guarda ni se habla de una obra (C1428)', () => {
    const Ronda = require('../services/rondaWhatsapp');
    const obras = [
        { tipo: 'expediente', codigo: '26RES060_231', oportunidad_id: 'o1', cliente: 'DAVID CARRILLO', municipio: 'VILLALGORDO', direccion: 'CALLE MAYOR 3' },
        { tipo: 'expediente', codigo: '26RES060_263', oportunidad_id: 'o2', cliente: 'JULIA CANTOS PARRILLA', municipio: 'CASASIMARRO', direccion: 'CALLE FELIPE FARINOS 7' },
        { tipo: 'expediente', codigo: '26RES060_266', oportunidad_id: 'o3', cliente: 'PEDRO RUIZ', municipio: 'IBANEZ', direccion: 'CALLE SOL 1' },
        { tipo: 'oportunidad', codigo: '26RES060_OP500', oportunidad_id: 'o4', cliente: 'ANA GIL', municipio: 'TARAZONA', direccion: null },
    ];
    const filas = [{ obra: '26RES060_231', tipo: 'FOTO_OBRA', que: 'caldera vieja' }, { obra: '26RES060_231', tipo: 'FOTO_OBRA', que: 'unidad exterior de aerotermia' }];
    // Lo de hoy: fotos de obra terminada; la única con el CEE inicial registrado es 263, no la del análisis.
    const d = Ronda.obraConRespaldo({ filas, obras, textoSuyo: 'Caldera vieja La nueva de fuera Estás son del acs', registrados: new Set(['26RES060_263']) });
    assert.ok(d && d.confirmar && d.candidatas[0].codigo === '26RES060_263', JSON.stringify(d));
    assert.strictEqual(d.pregunta, '¿Son de la obra de Julia en Casasimarro?');
    // Con dos registradas, se pregunta entre las dos.
    const d2 = Ronda.obraConRespaldo({ filas, obras, textoSuyo: 'La nueva de fuera', registrados: new Set(['26RES060_263', '26RES060_266']) });
    assert.strictEqual(d2.pregunta, '¿De qué obra son, la de Julia en Casasimarro o la de Pedro en Ibanez?');
    // Si las nombra él (cliente o calle), vale la del análisis cuando casa…
    assert.strictEqual(Ronda.obraConRespaldo({ filas: filas.map(f => ({ ...f, obra: '26RES060_263' })), obras, textoSuyo: 'las fotos son de Julia cantos parrilla', registrados: null }), null);
    assert.strictEqual(Ronda.obraConRespaldo({ filas: filas.map(f => ({ ...f, obra: '26RES060_263' })), obras, textoSuyo: 'son de la calle felipe farinos', registrados: null }), null);
    // …y si el análisis puso otra pero él la nombra, pasan a la que nombra.
    assert.strictEqual(Ronda.obraConRespaldo({ filas, obras, textoSuyo: 'las fotos son de Julia cantos parrilla', registrados: null }).reasignar, '26RES060_263');
    // Con UNA obra posible no hace falta nada.
    assert.strictEqual(Ronda.obraConRespaldo({ filas, obras: [obras[0]], textoSuyo: 'fotos' }), null);
    // Y la respuesta: solo la pregunta, sin hablar de facturar.
    const r = R('Hola Sergio, recibidas las fotos de la obra de David. El certificado inicial no está registrado, así que no se puede facturar. Si eran de otra obra, dímelo.', { obraDudosa: d });
    assert.strictEqual(r.mensaje, 'Hola Sergio, ¿son de la obra de Julia en Casasimarro?');
    assert.strictEqual(R('Hola Sergio, ¿de qué obra son las fotos, la de Julia o la de Pedro?', { obraDudosa: d2 }).mensaje, 'Hola Sergio, ¿de qué obra son las fotos, la de Julia o la de Pedro?');
});

prueba('las NOTAS de Fran deciden la obra (Sergio con nota en 263: a 263 sin preguntar; sin nota: pregunta)', () => {
    const N = require('../services/notasObra');
    const Ronda = require('../services/rondaWhatsapp');
    const ahora = Date.parse('2026-11-30T10:00:00Z');
    const hist = (cod, ...ns) => ({ codigo: cod, hist: ns });
    const notas = N.filtrar([
        hist('26RES060_263', { id: '1_dictada', tipo: 'comentario', texto: 'Acabo de hablar con Sergio: manda las fotos de fin de obra de Julia', fecha: '2026-11-30T09:00:00Z', usuario: 'Fran (dictada al asistente)' }),
        hist('26RES060_231', { id: '2_comment', tipo: 'comentario', texto: 'FALTA FOTO DE LA PLACA', fecha: '2026-11-30T08:00:00Z', usuario: 'ADMINISTRADOR' },
            { id: '3_alta_whatsapp', tipo: 'comentario', texto: 'Recibidas fotos por WhatsApp', fecha: '2026-11-30T08:30:00Z', usuario: 'Sistema' },
            { id: '4_propuesta_v1', tipo: 'comentario', texto: 'Propuesta enviada; hablado con el cliente', fecha: '2026-11-30T08:30:00Z', usuario: 'CLAUDE' }),
    ], { desde: ahora - 5 * 86_400_000, ahora });
    assert.deepStrictEqual(notas.map(n => n.codigo), ['26RES060_263', '26RES060_231'], 'ni la del sistema ni la de CLAUDE');
    assert.strictEqual(N.obraDeLasNotas(notas), '26RES060_263', 'la nota de trabajo de 231 no decide');
    assert.ok(/LO QUE FRAN YA HA HABLADO/.test(K.construirPrompt({ rol: 'instalador', personas: [], obras: [], texto: '' }, null, null, { lineas: [], slots: new Set() }, { notas }).prompt));
    const obras = [
        { tipo: 'expediente', codigo: '26RES060_231', oportunidad_id: 'o1', cliente: 'DAVID CARRILLO', municipio: 'VILLALGORDO' },
        { tipo: 'expediente', codigo: '26RES060_263', oportunidad_id: 'o2', cliente: 'JULIA CANTOS PARRILLA', municipio: 'CASASIMARRO' },
        { tipo: 'expediente', codigo: '26RES060_266', oportunidad_id: 'o3', cliente: 'PEDRO RUIZ', municipio: 'IBANEZ' },
    ];
    const filas = [{ obra: '26RES060_231', tipo: 'FOTO_OBRA', que: 'caldera vieja' }];
    const conNota = Ronda.obraConRespaldo({ filas, obras, textoSuyo: 'Caldera vieja', registrados: new Set(['26RES060_263', '26RES060_266']), deLasNotas: N.obraDeLasNotas(notas) });
    assert.strictEqual(conNota.reasignar, '26RES060_263');
    const sinNota = Ronda.obraConRespaldo({ filas, obras, textoSuyo: 'Caldera vieja', registrados: new Set(['26RES060_263', '26RES060_266']) });
    assert.ok(sinNota.pregunta && !sinNota.reasignar);
    // Una nota de hace dos días ya no decide la obra (sí va al prompt como contexto).
    const vieja = N.filtrar([hist('26RES060_263', { id: '5_dictada', tipo: 'comentario', texto: 'hablado con Sergio', fecha: '2026-11-28T09:00:00Z', usuario: 'Fran (dictada al asistente)' })], { desde: ahora - 5 * 86_400_000, ahora });
    assert.strictEqual(N.obraDeLasNotas(vieja), null);
});

prueba('la obra de la que VENÍAMOS hablando y el nombre de pila deciden; «¿de qué obra son?» solo sin pistas (C1721, C1647)', () => {
    const Ronda = require('../services/rondaWhatsapp');
    const obras = [
        { tipo: 'expediente', codigo: '26RES060_203', oportunidad_id: 'o1', cliente: 'SEGUNDO PINTADO LOPEZ', municipio: 'PEDRO MUNOZ' },
        { tipo: 'expediente', codigo: '26RES060_210', oportunidad_id: 'o2', cliente: 'CRISTOBAL DELGADO RUIZ', municipio: 'MEMBRILLA' },
        { tipo: 'expediente', codigo: '26RES060_220', oportunidad_id: 'o3', cliente: 'ALEJANDRO MORA', municipio: 'SOCUELLAMOS' },
        { tipo: 'expediente', codigo: '26RES060_230', oportunidad_id: 'o4', cliente: 'ANA GIL', municipio: 'TOMELLOSO' },
    ];
    const reg = new Set(obras.map(o => o.codigo));
    const T = 1_000_000;
    const ms = [
        { de_mi: true, t: T - 20000, texto: 'Buenos días, Alejandro. Las facturas los tengo; faltan los anexos de Segundo y Raquel.' },
        { de_mi: true, t: T - 9000, texto: 'Buenas tardes, Alejandro. Nos falta:\n1. Foto de la placa del termo de ACS (LASIAN ATHERIA 200 S2).\n2. La fecha de las pruebas.' },
        { de_mi: false, t: T, texto: 'Las pruebas se hicieron el 18 de noviembre de 2026' },
    ];
    const excluir = ['Alejandro Ruiz (ISM)'];
    // El último nuestro no nombra obra; el anterior, a Segundo por su nombre de pila. «Alejandro» (él) no cuenta.
    assert.strictEqual(Ronda.obraDeLoNuestro({ ms, obras, desdeSeg: T, excluir }), '26RES060_203');
    // Sin nada nombrado, la del último turno del contestador; y si el último nombra dos, ninguna.
    assert.strictEqual(Ronda.obraDeLoNuestro({ ms: ms.slice(1), obras, desdeSeg: T, excluir, previa: '26RES060_203' }), '26RES060_203');
    assert.strictEqual(Ronda.obraDeLoNuestro({ ms: [{ de_mi: true, t: T - 10, texto: 'Lo de Segundo y lo de Cristóbal, mañana.' }], obras, desdeSeg: T, excluir, previa: '26RES060_203' }), null);
    // Lo de hace más de 72 h ya no vale.
    assert.strictEqual(Ronda.obraDeLoNuestro({ ms: [{ de_mi: true, t: T - 80 * 3600, texto: 'Lo de Segundo' }], obras, desdeSeg: T, excluir }), null);
    const filas = (cod) => [{ obra: cod, tipo: 'FOTO_PLACA', que: 'placa del termo de ACS' }, { obra: cod, tipo: 'RITE', que: 'certificado de instalación térmica' }];
    // C1721: el análisis dice 203 y veníamos hablando de 203 → no se pregunta.
    assert.strictEqual(Ronda.obraConRespaldo({ filas: filas('26RES060_203'), obras, textoSuyo: 'Las pruebas se hicieron el 18 de noviembre', registrados: reg, deLoNuestro: '26RES060_203', excluir }), null);
    // Si el análisis dice otra, se le CONFIRMA la nuestra, no «¿de qué obra son?».
    const otra = Ronda.obraConRespaldo({ filas: filas('26RES060_230'), obras, textoSuyo: 'ahí van', registrados: reg, deLoNuestro: '26RES060_203', excluir });
    assert.strictEqual(otra.pregunta, '¿Son de la obra de Segundo en Pedro Munoz?');
    // C1647: «son de Cristóbal» (solo el nombre de pila) y el análisis dice lo mismo → no se pregunta.
    assert.strictEqual(Ronda.obraConRespaldo({ filas: filas('26RES060_210'), obras, textoSuyo: 'Fotos de cristóbal', registrados: reg, excluir }), null);
    // Su propio nombre no es el de un cliente.
    const suyo = Ronda.obraConRespaldo({ filas: filas('26RES060_220'), obras, textoSuyo: 'Soy Alejandro, ahí van', registrados: reg, excluir });
    assert.strictEqual(suyo.pregunta, '¿De qué obra son? Dime el cliente o el pueblo.');
    // Sin ninguna pista, se sigue preguntando.
    assert.ok(Ronda.obraConRespaldo({ filas: filas('26RES060_203'), obras, textoSuyo: 'ahí van', registrados: reg, excluir }).pregunta);
    // Y la coherencia manda: obra terminada → no a una sin el CEE inicial registrado si otra lo tiene (C1428).
    const solo230 = new Set(['26RES060_230']);
    const inc = Ronda.obraConRespaldo({ filas: filas('26RES060_203'), obras, textoSuyo: 'la nueva de fuera', registrados: solo230, deLoNuestro: '26RES060_203', excluir });
    assert.ok(inc && inc.candidatas[0].codigo === '26RES060_230', JSON.stringify(inc));
});

console.log(`\n${ok} pruebas bien${process.exitCode ? ', con FALLOS' : ''}.`);
