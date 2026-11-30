#!/usr/bin/env node
/**
 * Las VERSIONES del `.cex` (2026-11-30): v1 → v2 → v3 con Drive y Supabase
 * SIMULADOS. No toca ninguna carpeta ni la BD.
 *
 *   node implementation/backend/scripts/test_versiones_cex.js
 *
 * Comprueba: el vigente conserva nombre y carpeta; el anterior va a OLD como
 * «… - vN - AAAA-MM-DD HHhMM.cex»; los «_OLD» que ya había cuentan como versiones
 * sin detalle y no se renombran; `OLD/HISTORIAL DE VERSIONES.txt` se reescribe
 * (uno solo); `cee.cex_versiones[fase]` lleva n, quién, huella, md5, cambios y el
 * id del archivado, con tope; y que un fallo de Drive al archivar no tumba la
 * escritura.
 */
const path = require('path');

// ── Supabase simulada: una fila de `expedientes` con su `cee` ────────────────
const cee = {};
const rpcs = [];
const supabaseFalsa = {
    from: (tabla) => {
        const q = { tabla, sel: '' };
        const b = {
            select: (s) => { q.sel = s; return b; },
            eq: () => b, order: () => b, limit: () => b,
            maybeSingle: async () => {
                const m = /^(\w+):cee->(\w+)$/.exec(q.sel.trim());
                if (!m) return { data: null, error: null };
                return { data: { [m[1]]: cee[m[2]] ?? null }, error: null };
            },
        };
        return b;
    },
    rpc: async (nombre, p) => {
        rpcs.push(nombre);
        cee[p.p_field] = JSON.parse(JSON.stringify(p.p_value));
        return { data: null, error: null };
    },
};
const rutaCliente = require.resolve(path.join(__dirname, '../services/supabaseClient'));
require.cache[rutaCliente] = { id: rutaCliente, filename: rutaCliente, loaded: true, exports: supabaseFalsa };

const driveService = require('../services/driveService');
const ceeUploadService = require('../services/ceeUploadService');
const cex = require('../services/ceeEnvolventeCex');

let fallos = 0;
const comprueba = (que, real, esperado) => {
    const ok = JSON.stringify(real) === JSON.stringify(esperado);
    if (!ok) { fallos++; console.log(`  MAL  ${que}\n       esperado ${JSON.stringify(esperado)}\n       salió    ${JSON.stringify(real)}`); }
    else console.log(`  ok   ${que}`);
};

// ── Drive de mentira ────────────────────────────────────────────────────────
const carpetas = { 'CEE INICIAL': [], OLD: [] };
const ahora = { t: '2026-11-30T09:00:00Z' };
let n = 0;
let fallaRenombrar = false;
const buscar = (id) => Object.entries(carpetas).flatMap(([c, l]) => l.map(f => ({ f, c }))).find(x => x.f.id === id);
ceeUploadService.ensureCeeSectionFolder = async () => ({ id: 'CEE INICIAL', link: 'https://drive/x' });
driveService.findFileByName = async (c, nombre) => (carpetas[c] || []).find(f => f.name === nombre)?.id || null;
driveService.findFilesByName = async (c, nombre) => (carpetas[c] || []).filter(f => f.name === nombre).map(f => f.id);
driveService.listFiles = async (c) => (carpetas[c] || []).map(f => ({ ...f }));
driveService.findSubfolderByName = async (_c, nombre) => (nombre === 'OLD' ? 'OLD' : null);
driveService.getOrCreateSubfolder = async (_c, nombre) => (nombre === 'OLD' ? 'OLD' : null);
driveService.getFileMetadata = async (id) => ({ id, modifiedTime: buscar(id)?.f.at || ahora.t });
driveService.saveFileToFolder = async (c, nombre, _t, buffer) => {
    const f = { id: `f${++n}`, name: nombre, bytes: buffer, at: ahora.t };
    carpetas[c].push(f);
    return { id: f.id, link: `https://drive/${f.id}` };
};
driveService.renameFolder = async (id, nombre) => {
    if (fallaRenombrar) return false;
    const x = buscar(id); if (x) x.f.name = nombre; return !!x;
};
driveService.moveFolder = async (id, destino) => {
    const x = buscar(id); if (!x) return false;
    carpetas[x.c] = carpetas[x.c].filter(f => f.id !== id);
    carpetas[destino].push(x.f);
    return true;
};
driveService.deleteFile = async (id) => {
    for (const k of Object.keys(carpetas)) carpetas[k] = carpetas[k].filter(f => f.id !== id);
    return true;
};
driveService.archiveExistingToOld = async (c, id, nombre) => {
    const nuevo = nombre.replace(/\.cex$/, '_OLD.cex');
    const x = buscar(id); if (!x) return null;
    x.f.name = nuevo; carpetas[c] = carpetas[c].filter(f => f.id !== id); carpetas.OLD.push(x.f);
    return nuevo;
};
driveService.getFileContent = async (id) => buscar(id)?.f.bytes || null;

// ── Una generación como la de la ventana: guardar + sellar con su foto ──────
const ficha = (huecos) => ({
    version_ce3x: '3.2', generales: { superficie_util_habitable: { valor: 80 } },
    envolvente: { huecos, paredes: { nuevas: [] } },
});
const geometria = { elementos: [
    { id: 'FBN1', planta: 'PLANTA BAJA', tipo: 'FACHADA', orientacion: 'N' },
    { id: 'FBE1', planta: 'PLANTA BAJA', tipo: 'FACHADA', orientacion: 'E' },
] };
const V1 = { id: 'V1', cerramiento: 'FBN1', ancho: 1.2, alto: 1.1, tipo: 'Hueco' };
async function generar(ctx, huecos, at, quien = 'Fran Moya') {
    ahora.t = at;
    const V = await cex.loadVersiones();
    const bytes = Buffer.from(`cex ${at}`);
    const g = await cex.guardarEnDrive(ctx, bytes, 'inicial', { seSella: true });
    const s = await cex.sellar(ctx, 'inicial', {
        huella: `h-${at}`, bytes, driveId: g.driveId, nombre: g.nombre, por: 'ventana',
        version: g.version, foto: V.fotoDelTrabajo({ ficha: ficha(huecos), geometria }),
        quien, quien_tipo: 'equipo',
    });
    return { g, s };
}

(async () => {
    const ctx = { expediente: { id: 'e1', numero_expediente: '26RES060_186' }, driveFolderId: 'RAIZ' };
    const NOMBRE = '26RES060_186 - CEE INICIAL_REVISAR.cex';

    console.log('\n1. Primera versión, con dos «_OLD» de antes de llevar historial');
    carpetas.OLD.push({ id: 'viejo1', name: '26RES060_186 - CEE INICIAL_REVISAR_OLD.cex' },
                      { id: 'viejo2', name: '26RES060_186 - CEE INICIAL_REVISAR_OLD1.cex' });
    const r1 = await generar(ctx, [V1], '2026-11-28T09:00:00Z');
    comprueba('es la versión 3 (las dos de OLD cuentan sin detalle)', r1.g.version.n, 3);
    comprueba('lo de OLD no se renombra', carpetas.OLD.filter(f => /_OLD1?\.cex$/.test(f.name)).length, 2);

    console.log('\n2. Segunda: una ventana nueva');
    const r2 = await generar(ctx, [V1, { ...V1, id: 'V2', cerramiento: 'FBE1' }], '2026-11-29T10:15:00Z', 'Ana López');
    comprueba('versión 4', r2.g.version.n, 4);
    comprueba('el vigente conserva su nombre y su carpeta', carpetas['CEE INICIAL'].map(f => f.name), [NOMBRE]);
    //: La fecha del nombre es la de ESA versión (la de su sello), en hora de Madrid.
    comprueba('el anterior, en OLD con su versión y SU fecha',
              carpetas.OLD.some(f => /^26RES060_186 - CEE INICIAL_REVISAR - v3 - \d{4}-\d\d-\d\d \d\dh\d\d\.cex$/.test(f.name)), true);
    comprueba('y lo que cambia', r2.s.version_info.cambios, ['Ventana 2 nueva en Fachada este (1,2 × 1,1 m)']);

    console.log('\n3. Tercera: la ventana pasa a otra pared');
    const r3 = await generar(ctx, [V1, { ...V1, id: 'V2', cerramiento: 'FBN1' }], '2026-11-30T13:32:00Z');
    comprueba('versión 5', r3.g.version.n, 5);
    comprueba('qué cambió', r3.s.version_info.cambios, ['Ventana 2 pasa de Fachada este a Fachada norte']);
    const lista = cee.cex_versiones.inicial;
    const V = await cex.loadVersiones();
    comprueba('la lista: 3, 4 y 5', lista.map(v => v.n), [3, 4, 5]);
    comprueba('la 4 dice quién (nombre, no email) y dónde quedó archivada',
              [lista[1].quien, lista[1].nombre_archivado, !!lista[1].drive_id_archivado],
              ['Ana López', `26RES060_186 - CEE INICIAL_REVISAR - v4 - ${V.fechaEnNombre(lista[1].at)}.cex`, true]);
    comprueba('la vigente lleva huella y md5', [!!lista[2].huella, /^[0-9a-f]{32}$/.test(lista[2].md5)], [true, true]);
    comprueba('el sello lleva versión y foto', [cee.cex_sello.inicial.version, !!cee.cex_sello.inicial.foto], [5, true]);
    const pesoFoto = JSON.stringify(cee.cex_sello.inicial.foto).length;
    comprueba(`la foto pesa poco (${pesoFoto} bytes)`, pesoFoto < 3000, true);

    console.log('\n4. El historial, en OLD y uno solo');
    const txts = carpetas.OLD.filter(f => f.name === 'HISTORIAL DE VERSIONES.txt');
    comprueba('un solo HISTORIAL DE VERSIONES.txt', txts.length, 1);
    comprueba('nunca en la carpeta de la fase', carpetas['CEE INICIAL'].some(f => /HISTORIAL/.test(f.name)), false);
    const txt = txts[0].bytes.toString('utf8');
    comprueba('empieza por la vigente', /^[^]*?Versión 5 · \d\d\/\d\d\/\d{4} \d\d:\d\d · Fran Moya · VIGENTE/.test(txt)
              && txt.indexOf('Versión 5') < txt.indexOf('Versión 4'), true);
    comprueba('dice lo que cambió y las de antes sin detalle',
              [/Ventana 2 pasa de Fachada este a Fachada norte/.test(txt), /2 versiones/.test(txt)], [true, true]);

    console.log('\n5. Tope de la lista');
    for (let i = 0; i < 30; i++) await generar(ctx, [V1], `2026-12-01T${String(i % 24).padStart(2, '0')}:0${i % 10}:00Z`);
    comprueba('se quedan las 30 más nuevas', [cee.cex_versiones.inicial.length, cee.cex_versiones.inicial.at(-1).n], [30, 35]);

    console.log('\n6. Si Drive no deja renombrar, se escribe igual y se dice');
    fallaRenombrar = true;
    const r6 = await generar(ctx, [V1], '2026-12-02T09:00:00Z');
    comprueba('el .cex se guarda', r6.g.ok, true);
    comprueba('el anterior va a OLD con «_OLD»', /_OLD\.cex$/.test(r6.g.archivado || ''), true);
    comprueba('y hay aviso', (r6.g.avisos_version || []).some(a => /no se ha podido archivar con su número/.test(a)), true);
    fallaRenombrar = false;

    console.log('\n7. Sin id en la BD (como el test de la oportunidad): ni lee ni escribe');
    const antes = rpcs.length;
    const g7 = await cex.guardarEnDrive({ expediente: { numero_expediente: '26RES060_999' }, driveFolderId: 'RAIZ' },
                                        Buffer.from('x'), 'inicial');
    comprueba('se guarda', g7.ok, true);
    comprueba('sin escribir en la BD', rpcs.length, antes);

    console.log(fallos ? `\n✗ ${fallos} fallo(s)` : '\n✓ todo en orden');
    process.exit(fallos ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
