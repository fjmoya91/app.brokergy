// Pruebas de lo que promete el contestador, del «las coloco yo», del «que me llame» y de lo
// decidido por la casa. Solo lo puro: no lee ni escribe nada.
//   node scripts/test_contestador_promesas.js
const assert = require('assert');
const P = require('../services/contestadorPromesas');
const C = require('../services/contestadorWhatsapp');
const casa = require('../utils/decididoCasa');

let ok = 0;
function prueba(nombre, fn) {
    try { fn(); ok++; console.log(`✓ ${nombre}`); }
    catch (e) { process.exitCode = 1; console.log(`✗ ${nombre}\n  ${e.message}`); }
}

const AT = '2026-11-26T10:00:00.000Z';

prueba('alta: «te pasamos la propuesta» es una promesa PROPUESTA con vencimiento a 24 h', () => {
    const p = P.deTurno({ texto: 'Buenos días, Fran. Lo vamos a revisar y te pasamos la propuesta.', at: AT, alta: true, tel9: '600000000', quien: 'X' });
    assert.strictEqual(p.tipo, 'PROPUESTA');
    assert.strictEqual(p.obra, 'NUEVA');
    assert.strictEqual(p.vence, '2026-11-27T10:00:00.000Z');
    assert.deepStrictEqual(p.a, { tel9: '600000000', quien: 'X', rol: null });
});

prueba('alta encargada sin la frase: también PROPUESTA', () => {
    assert.strictEqual(P.deTurno({ texto: 'Recibido, gracias.', at: AT, alta: true }).tipo, 'PROPUESTA');
});

prueba('«lo confirmo y te digo» y «lo miro y te digo» son CONFIRMAR', () => {
    for (const t of ['Lo de la fecha límite de las facturas lo confirmo y te digo.', 'Lo del cliente de Luis lo miro y te digo.', 'Lo de cómo debe facturarte el fabricante lo reviso y te digo.']) {
        assert.strictEqual(P.deTurno({ texto: t, at: AT, obra: '26RES080_71' })?.tipo, 'CONFIRMAR', t);
    }
});

prueba('sin promesa: null; sin fecha de envío: null', () => {
    assert.strictEqual(P.deTurno({ texto: 'Recibidas las fotos, ya están en el expediente.', at: AT }), null);
    assert.strictEqual(P.deTurno({ texto: 'Lo miro y te digo.', at: null }), null);
});

prueba('«las coloco yo»: promesa COLOCAR solo con el encargo hecho', () => {
    const t = 'Recibidas las fotos: las de la casa ya están en el expediente y el resto las coloco yo.';
    assert.strictEqual(P.deTurno({ texto: t, at: AT, documentado: true }).tipo, 'COLOCAR');
    assert.strictEqual(P.deTurno({ texto: t, at: AT, documentado: false }), null);
});

prueba('quitarColocar quita solo la parte que lo promete (C1226)', () => {
    const r = P.quitarColocar('Hola Mónica. Recibidas las fotos, perfecto: las de la casa y la caldera ya están en el expediente y el resto las coloco yo.\n\nLas placas no dan bono.');
    assert.strictEqual(r.texto, 'Hola Mónica. Recibidas las fotos, perfecto: las de la casa y la caldera ya están en el expediente.\n\nLas placas no dan bono.');
    assert.deepStrictEqual(r.quitado, ['el resto las coloco yo']);
    assert.strictEqual(P.quitarColocar('Las de las tuberías también las tengo, las coloco yo.').texto, 'Las de las tuberías también las tengo.');
    assert.strictEqual(P.quitarColocar('Las coloco yo. Gracias.').texto, 'Gracias.');
    const igual = 'Recibido, ya está en el expediente.';
    assert.strictEqual(P.quitarColocar(igual).texto, igual);
});

prueba('cumplida: un mensaje nuestro después (no el de la promesa) o una respuesta posterior', () => {
    const p = { at: AT };
    const t0 = Date.parse(AT) / 1000;
    assert.strictEqual(P.cumplida(p, { ms: [{ de_mi: true, t: t0 + 10, texto: 'la promesa' }] }), null);
    assert.strictEqual(P.cumplida(p, { ms: [{ de_mi: false, t: t0 + 3600, texto: '¿y?' }] }), null);
    assert.strictEqual(P.cumplida(p, { ms: [{ de_mi: true, t: t0 + 3600, texto: 'Te paso la propuesta' }] }).por, 'chat');
    assert.strictEqual(P.cumplida(p, { posteriores: [{ id: 9, enviado_at: '2026-11-26T15:00:00Z' }] }).por, 'C9');
});

prueba('«sin guardar» no es «perdido»: qué pasó luego con cada adjunto', () => {
    const imp = new Set(['m2']);
    assert.strictEqual(P.luegoDe({ hecho: true }), 'GUARDADO');
    assert.strictEqual(P.luegoDe({ msg: 'm2', obra: '26RES060_1', motivo: 'el repartidor no sabe en qué apartado va' }, imp), 'GUARDADO_DESPUES');
    assert.strictEqual(P.luegoDe({ msg: 'm3', obra: 'NUEVA', motivo: 'es de una obra que aún no está en la app' }, imp), 'CON_EL_ALTA');
    assert.strictEqual(P.luegoDe({ msg: 'm4', obra: '26RES060_1', motivo: 'un documento firmado (CIFO o anexo): no lo guardo solo' }, imp), 'A_PROPOSITO');
    assert.strictEqual(P.luegoDe({ msg: 'm5', obra: '26RES060_1', motivo: 'el DNI: no lo guardo solo' }, imp), 'A_PROPOSITO');
    assert.strictEqual(P.luegoDe({ msg: 'm6', obra: '26RES060_1', motivo: 'otro documento: no lo guardo solo' }, imp), 'SIN_COLOCAR');
});

prueba('«que me llame»: ESCALAR PERSONA con una llamada en el motivo', () => {
    const si = [
        'Antonio responde "Llamame" tras el aviso',
        'José Miguel escribe \'cuando puedas hablamos\'',
        'Juan pregunta si habla con una persona y quiere hablar por teléfono',
        'Manu pide por WhatsApp que le llamen para consultar algo',
        'pide por segunda vez que le llamaran',
    ];
    for (const motivo of si) assert.ok(C.esLlamada({ accion: 'ESCALAR', detalle: { por: 'PERSONA' }, motivo }), motivo);
    assert.ok(!C.esLlamada({ accion: 'ESCALAR', detalle: { por: 'PERSONA' }, motivo: 'pregunta si eres una persona o un programa' }));
    assert.ok(!C.esLlamada({ accion: 'ESCALAR', detalle: { por: 'PRECIO' }, motivo: 'pide que Fran le llame y quiere saber cómo facturar' }));
    assert.ok(!C.esLlamada({ accion: 'RESPONDER', motivo: 'pide que le llamen' }));
    assert.ok(!C.esLlamada({ accion: 'ESCALAR', detalle: { por: 'PERSONA' }, motivo: 'el instalador, que se llama Juan, pregunta si es un bot' }));
});

prueba('lo decidido por la casa va en el prompt (gestión: 250 €)', () => {
    const b = casa.paraPrompt();
    assert.ok(/250 €/.test(b) && /no es «de Fran»/.test(b));
    assert.strictEqual(casa.paraPrompt([]), '');
    // Y llega a los DOS prompts: el rápido y el del investigador.
    const cerebro = require('../services/contestadorCerebro');
    const ch = { rol: 'cliente', personas: [{ tipo: 'cliente', id: 'c1', nombre: 'Ana García' }], obras: [], texto: '[10/11 10:03] ELLOS: ¿Cuánto cobráis por la gestión?' };
    const dossier = { numero_expediente: '26RES060_999', referencia: 'C/ Mayor 1', fase: 'PTE_DOCUMENTACION', pendientes: [], enlaces: {} };
    const base = cerebro.construirPrompt(ch, { tipo: 'expediente', codigo: '26RES060_999' }, dossier, { lineas: [], slots: new Set() });
    assert.ok(base.prompt.includes('LO QUE LA CASA YA TIENE DECIDIDO') && base.prompt.includes('250 €'), 'el rápido');
    const inv = cerebro.construirInvestigacion(base.prompt, { motivo: 'pregunta cuánto cuesta la gestión' }, { orden: 'o', docs: 'd' });
    assert.ok(/salvo lo que la casa ya tiene decidido:\n   LO QUE LA CASA/.test(inv), 'el investigador');
});

prueba('el texto para Fran de las vencidas', () => {
    const t = P.textoVencidas([{ id: 5, tipo: 'PROPUESTA', a: { quien: 'Paloma' }, obra: 'NUEVA', horas: 30, que: 'Lo vamos a revisar y te pasamos la propuesta.' }]);
    assert.ok(/Promesas sin cumplir/.test(t) && /C5 · Paloma · NUEVA · pasarle la propuesta \(30 h\)/.test(t));
    assert.strictEqual(P.textoVencidas([]), '');
});

console.log(`\n${ok} pruebas bien${process.exitCode ? ', con FALLOS' : ''}.`);
