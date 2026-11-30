/**
 * Los TOPES del asistente de la envolvente (2026-11-30), sin red y sin BD: la
 * tabla `certapp_asistente_uso` va FALSA (un array en memoria).
 *
 *   · por cuenta y DÍA (150 de texto, 60 audios) y por HORA (60 / 40), contados
 *     en la «BD»: sobreviven a un reinicio;
 *   · la reserva antes de llamar: dos a la vez con una plaza, pasa una;
 *   · el GASTO del mes: al externo se le corta, al equipo interno no (y se anota);
 *   · la BD caída: al externo 503, nunca un contador a cero;
 *   · la frase vacía, sin letras o larga se para antes de gastar;
 *   · lo que ve el navegador (`problemaDeFrase`, `textoCupo`, `agotadoDe`);
 *   · el resumen del script de consumo; la regla 15 en las instrucciones.
 *
 *   node implementation/backend/scripts/test_topes_asistente_envolvente.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const T = require(path.join(AQUI, '../services/asistenteEnvolventeTopes.js'));
const S = require(path.join(AQUI, '../services/asistenteEnvolvente.js'));
const C = require(path.join(AQUI, 'consumo_asistente_envolvente.js'));
const A = await import(pathToFileURL(path.join(AQUI, '../../frontend/src/features/cee-envolvente/logic/asistenteEnvolvente.js')).href);

for (const k of Object.keys(process.env)) if (k.startsWith('ASISTENTE_ENV_')) delete process.env[k];

let ok = 0;
const prueba = async (nombre, fn) => {
    for (const k of Object.keys(process.env)) if (k.startsWith('ASISTENTE_ENV_')) delete process.env[k];
    try { await fn(); ok += 1; console.log(`  ✓ ${nombre}`); }
    catch (e) { console.error(`  ✗ ${nombre}\n    ${e.message}`); process.exitCode = 1; }
};

//: Mediodía en Madrid, lejos de la medianoche.
const AHORA = new Date('2026-11-30T11:00:00Z');
const hace = (min) => new Date(AHORA.getTime() - min * 60_000).toISOString();

/** La tabla falsa. `roto`: la BD caída. */
function almacen({ filas = [], gasto = 0, roto = false, insertRoto = false } = {}) {
    const a = {
        filas: [...filas], insertadas: [], gasto,
        async usosDe(cuentaId, desde) {
            if (roto) throw new Error('fetch failed');
            return a.filas.filter(f => f.cuenta_id === cuentaId && f.created_at >= desde);
        },
        async gastoDesde() { if (roto) throw new Error('fetch failed'); return a.gasto; },
        async apuntar(fila) {
            if (insertRoto) throw new Error('insert roto');
            const f = { ...fila, created_at: AHORA.toISOString() };
            a.insertadas.push(f); a.filas.push(f);
        },
    };
    return a;
}
const filasDe = (n, cuenta, tipo = 'texto', min = (i) => 90 + i) =>
    Array.from({ length: n }, (_, i) => ({ cuenta_id: cuenta, modelo: `${T.PREFIJO[tipo]}claude-haiku-5-5`, created_at: hace(min(i)) }));

console.log('La frase, antes de gastar');
await prueba('vacía, sin letras o larga: 400 con su frase; lo compuesto por la ventana admite más', () => {
    assert.equal(T.frasePrevia('   ').code, 'SIN_TEXTO');
    assert.equal(T.frasePrevia('¿¿?? 123 !!').code, 'SIN_LETRAS');
    const larga = T.frasePrevia('a'.repeat(601));
    assert.equal(larga.code, 'FRASE_LARGA');
    assert.match(larga.error, /601 caracteres; como mucho 600/);
    assert.equal(T.frasePrevia('a'.repeat(600)), null);
    assert.equal(T.frasePrevia(`LO QUE PIDIÓ: «x»\nTU PREGUNTA: «y»\nSU RESPUESTA: ${'z'.repeat(1400)}`), null);
    assert.equal(T.frasePrevia(`Al generar el .cex ha fallado: «${'z'.repeat(2100)}»`).code, 'FRASE_LARGA');
    assert.equal(T.frasePrevia('La fachada norte tiene dos ventanas'), null);
});

console.log('Por cuenta y día (en la BD)');
await prueba('con 149 de hoy pasa la 150.ª y le dice que le queda 0; la 151.ª, 429 amable', async () => {
    process.env.ASISTENTE_ENV_MAX_HORA = '1000';
    const bd = almacen({ filas: filasDe(149, 'c1') });
    T._reiniciar({ almacen: bd });
    const si = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
    assert.equal(si.ok, true);
    assert.equal(si.cupo.restantes, 0);
    assert.equal(si.cupo.max_dia, 150);
    const no = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
    assert.equal(no.ok, false);
    assert.equal(no.status, 429);
    assert.equal(no.code, 'ASISTENTE_CUPO_DIA');
    assert.match(no.error, /150 peticiones de hoy.*botones.*mañana/);
    // Otra cuenta, aparte; las de AYER no cuentan.
    assert.equal((await T.entrar({ cuentaId: 'c2', ahora: AHORA })).ok, true);
    delete process.env.ASISTENTE_ENV_MAX_HORA;
});
await prueba('lo de AYER no cuenta (el día es el de Madrid)', async () => {
    T._reiniciar({ almacen: almacen({ filas: filasDe(150, 'c1', 'texto', () => 13 * 60) }) });
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).ok, true);
});
await prueba('SOBREVIVE a un reinicio: la memoria se vacía y la BD sigue contando', async () => {
    process.env.ASISTENTE_ENV_MAX_DIA = '3';
    const bd = almacen();
    T._reiniciar({ almacen: bd });
    for (let i = 0; i < 3; i++) {
        const t = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
        assert.equal(t.ok, true);
        await T.apuntar({ reserva: t.reserva, cuentaId: 'c1', modelo: 'claude-haiku-5-5', costeUsd: 0.0002 });
    }
    T._reiniciar({ almacen: bd });   // «reinicio»: la memoria a cero
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).code, 'ASISTENTE_CUPO_DIA');
    delete process.env.ASISTENTE_ENV_MAX_DIA;
});
await prueba('la plaza se RESERVA antes de llamar: dos a la vez con una plaza, pasa una; soltar la devuelve', async () => {
    T._reiniciar({ almacen: almacen({ filas: filasDe(149, 'c1') }) });
    process.env.ASISTENTE_ENV_MAX_HORA = '1000';
    const [a, b] = await Promise.all([T.entrar({ cuentaId: 'c1', ahora: AHORA }), T.entrar({ cuentaId: 'c1', ahora: AHORA })]);
    assert.equal([a, b].filter(x => x.ok).length, 1);
    T.soltar((a.ok ? a : b).reserva);   // la llamada falló: no cuenta
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).ok, true);
    delete process.env.ASISTENTE_ENV_MAX_HORA;
});
await prueba('con el apunte de la BD roto, la memoria sigue contando hoy', async () => {
    process.env.ASISTENTE_ENV_MAX_DIA = '2';
    const errores = []; const ce = console.error; console.error = (...x) => errores.push(x.join(' '));
    try {
        T._reiniciar({ almacen: almacen({ insertRoto: true }) });
        for (let i = 0; i < 2; i++) {
            assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).ok, true);
            await T.apuntar({ cuentaId: 'c1', modelo: 'x', costeUsd: 0.0002 });   // no lanza
        }
        assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).code, 'ASISTENTE_CUPO_DIA');
        assert.ok(errores.some(e => /sin apuntar/.test(e)));
    } finally { console.error = ce; delete process.env.ASISTENTE_ENV_MAX_DIA; }
});
await prueba('los AUDIOS van aparte: 60 al día, y no gastan las de texto', async () => {
    T._reiniciar({ almacen: almacen({ filas: filasDe(60, 'c1', 'voz', (i) => 120 + i) }) });
    const no = await T.entrar({ tipo: 'voz', cuentaId: 'c1', ahora: AHORA });
    assert.equal(no.code, 'ASISTENTE_CUPO_DIA');
    assert.match(no.error, /60 audios de hoy.*escribiéndole/);
    const si = await T.entrar({ tipo: 'texto', cuentaId: 'c1', ahora: AHORA });
    assert.equal(si.ok, true);
    assert.equal(si.cupo.restantes, 149);
    assert.equal(si.cupo.audios_restantes, 0);
});

console.log('Por hora (también en la BD)');
await prueba('60 en la última hora: 429 con cuándo volver; la de hace 61 min ya no cuenta', async () => {
    T._reiniciar({ almacen: almacen({ filas: filasDe(60, 'c1', 'texto', (i) => 59 - i * 0.5) }) });
    const no = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
    assert.equal(no.code, 'ASISTENTE_CUPO_HORA');
    assert.ok(no.reintentarS >= 60 && no.reintentarS <= 120, `reintentar en ${no.reintentarS} s`);
    assert.match(no.error, /60 peticiones al asistente en una hora.*botones/);
    T._reiniciar({ almacen: almacen({ filas: filasDe(60, 'c1', 'texto', () => 61) }) });
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).ok, true);
});

console.log('Gasto del mes');
await prueba('al externo, pasado el tope: 503 «no está disponible por hoy… botones»', async () => {
    T._reiniciar({ almacen: almacen({ gasto: 15.01 }) });
    const no = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
    assert.equal(no.status, 503);
    assert.equal(no.code, 'ASISTENTE_ENV_TOPE_MES');
    assert.match(no.error, /no está disponible por hoy.*botones/);
});
await prueba('al equipo interno no se le corta, pero queda en el log (una vez por hora)', async () => {
    const avisos = []; const cw = console.warn; console.warn = (...x) => avisos.push(x.join(' '));
    try {
        T._reiniciar({ almacen: almacen({ gasto: 20 }) });
        const si = await T.entrar({ cuentaId: null, ahora: AHORA });
        assert.equal(si.ok, true);
        assert.equal(si.cupo, null);                    // al equipo, sin contador
        await T.entrar({ cuentaId: null, ahora: AHORA });
        assert.equal(avisos.filter(a => /supera el tope de 15 \$/.test(a)).length, 1);
    } finally { console.warn = cw; }
});
await prueba('lo apuntado suma al gasto del mes sin volver a leer la BD', async () => {
    process.env.ASISTENTE_ENV_TOPE_USD_MES = '0.001';
    const bd = almacen({ gasto: 0.0009 });
    T._reiniciar({ almacen: bd });
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).ok, true);
    await T.apuntar({ cuentaId: 'c1', modelo: 'claude-haiku-5-5', costeUsd: 0.0002 });
    assert.equal((await T.entrar({ cuentaId: 'c1', ahora: AHORA })).code, 'ASISTENTE_ENV_TOPE_MES');
    delete process.env.ASISTENTE_ENV_TOPE_USD_MES;
});
await prueba('cada petición se apunta con el modelo prefijado; el equipo, con cuenta null', async () => {
    const bd = almacen();
    T._reiniciar({ almacen: bd });
    await T.apuntar({ cuentaId: null, modelo: 'claude-haiku-5-5', costeUsd: 0.000234, tokensIn: 6000, tokensOut: 120 });
    await T.apuntar({ tipo: 'voz', cuentaId: 'c1', modelo: 'gemini-2.5-flash' });
    assert.deepEqual(bd.insertadas.map(f => [f.cuenta_id, f.modelo, f.coste_usd]),
                     [[null, 'envolvente:claude-haiku-5-5', 0.00023], ['c1', 'envolvente-voz:gemini-2.5-flash', 0]]);
});

console.log('BD caída (regla 38)');
await prueba('al externo, 503: nunca un contador a cero que deje pasar; al equipo, sigue', async () => {
    const ce = console.error, cw = console.warn; console.error = () => {}; console.warn = () => {};
    try {
        T._reiniciar({ almacen: almacen({ roto: true }) });
        const no = await T.entrar({ cuentaId: 'c1', ahora: AHORA });
        assert.equal(no.status, 503);
        assert.equal(no.code, 'CUPO_NO_DISPONIBLE');
        assert.equal((await T.entrar({ cuentaId: null, ahora: AHORA })).ok, true);
    } finally { console.error = ce; console.warn = cw; }
});

console.log('Lo que ve el navegador');
await prueba('problemaDeFrase: sin letras y larga, sin pedir nada al servidor', () => {
    assert.equal(A.problemaDeFrase(''), null);
    assert.match(A.problemaDeFrase('?? 12'), /con palabras/);
    assert.match(A.problemaDeFrase('x'.repeat(601)), /como mucho 600/);
    assert.equal(A.problemaDeFrase('La fachada norte tiene dos ventanas'), null);
});
await prueba('textoCupo: solo cuando queda poco, y en singular la última', () => {
    assert.equal(A.textoCupo(null), null);
    assert.equal(A.textoCupo({ restantes: 120 }), null);
    assert.equal(A.textoCupo({ restantes: 12 }), 'Te quedan 12 peticiones hoy');
    assert.equal(A.textoCupo({ restantes: 1 }), 'Te queda 1 petición hoy');
    assert.equal(A.textoCupo({ restantes: 0 }), null);   // eso lo dice el aviso de agotado
});
await prueba('agotadoDe: los tres topes, con hasta cuándo la de la hora; lo demás no', () => {
    const h = A.agotadoDe({ code: 'ASISTENTE_CUPO_HORA', error: 'x', reintentar_en_s: 600 }, 'texto', 1000);
    assert.deepEqual([h.tipo, h.hasta], ['texto', 601_000]);
    assert.equal(A.agotadoDe({ code: 'ASISTENTE_CUPO_DIA', error: 'y' }, 'voz').tipo, 'voz');
    assert.equal(A.agotadoDe({ code: 'ASISTENTE_ENV_TOPE_MES', error: 'z' }).hasta, null);
    assert.equal(A.agotadoDe({ code: 'BD_NO_DISPONIBLE' }), null);
    assert.equal(A.agotadoDe(null), null);
});

console.log('Solo del edificio');
await prueba('la regla 15 y su frase fija van en las instrucciones; las 1–14 siguen', () => {
    assert.match(S.INSTRUCCIONES, /\n15\. Solo hablas de ESTE edificio/);
    assert.ok(S.INSTRUCCIONES.includes(`«${S.FRASE_FUERA}»`));
    for (let n = 1; n <= 14; n++) assert.match(S.INSTRUCCIONES, new RegExp(`\\n${n}\\. `), `regla ${n}`);
    assert.match(S.INSTRUCCIONES, /¿de qué año es la caldera\?.*No lo sé/);
});

console.log('La ruta y el capado');
await prueba('las rutas del asistente pasan por los topes, detrás del guardián de siempre', () => {
    const src = fs.readFileSync(path.join(AQUI, '../routes/ceeEnvolvente.js'), 'utf8');
    assert.match(src, /router\.post\('\/:expedienteId\/asistente', internoOExtSuyo, staffSiOportunidad, limiteExt\('asistente'\)/);
    assert.match(src, /router\.post\('\/:expedienteId\/asistente\/voz', internoOExtSuyo, staffSiOportunidad, limiteExt\('asistente_voz'\),\s*topeVoz, leerVoz/);
    assert.match(src, /topesAsis\.frasePrevia\(texto\)/);
    assert.match(src, /topesAsis\.entrar\(\{ tipo: 'texto', cuentaId \}\)/);
    assert.match(src, /LIMIT_FILE_SIZE/);
    const capado = fs.readFileSync(path.join(AQUI, '../services/certapp/asistente.js'), 'utf8');
    assert.equal((capado.match(/\.not\('modelo', 'like', 'envolvente%'\)/g) || []).length, 2, 'el capado no cuenta las del de la envolvente');
});

console.log('El script de consumo');
await prueba('resume por día y por quién, con rechazadas y «no es de este edificio»', () => {
    const l = [
        { fecha: '2026-11-29T10:00:00Z', quien: 'a@x', texto: 'la V3 va en FBE3', coste_usd: 0.0002, vueltas: [{ modelo: 'claude-haiku-5-5' }] },
        { fecha: '2026-11-30T10:00:00Z', quien: 'a@x', texto: '¿qué tiempo hace?', coste_usd: 0.0002, fuera_de_tema: true, vueltas: [{ modelo: 'claude-haiku-5-5' }] },
        { fecha: '2026-11-30T10:05:00Z', quien: 'b@x', texto: 'x'.repeat(700), rechazo: 'FRASE_LARGA', coste_usd: 0 },
        { fecha: '2026-11-30T10:06:00Z', quien: 'b@x', texto: 'hola', coste_usd: 0.001, vueltas: [{ modelo: 'claude-haiku-5-5' }, { modelo: 'claude-sonnet-5-5' }] },
        { fecha: '2026-10-30T10:06:00Z', quien: 'b@x', texto: 'otro mes', coste_usd: 1 },
    ];
    const r = C.resumir(l, '2026-11');
    assert.equal(r.peticiones, 3);
    assert.equal(r.rechazadas, 1);
    assert.equal(r.fuera_de_tema, 1);
    assert.equal(r.sonnet, 1);
    assert.ok(Math.abs(r.coste - 0.0014) < 1e-9);
    assert.deepEqual(Object.keys(r.porDia).sort(), ['2026-11-29', '2026-11-30']);
    assert.equal(r.porQuien['b@x'].rechazadas, 1);
    assert.equal(r.porMotivo.FRASE_LARGA, 1);
});

T._reiniciar();
console.log(`\n${ok} pruebas bien${process.exitCode ? ', ALGUNA MAL' : ''}.`);
