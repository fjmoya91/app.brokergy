/**
 * Prueba EN SECO de la firma guardada (regla 258): ni Supabase ni Drive de verdad.
 * Se sustituyen supabaseClient, driveService e historialExpediente por dobles en
 * memoria y se comprueba:
 *   · guardar: archiva la anterior a OLD, sube el PNG (no público), anota la ficha
 *     SIN la imagen (regla 21) por la RPC de merge, deja la entrada en el historial.
 *   · rechaza lo que no es PNG y lo que pesa > 1 MB.
 *   · listar: 503 con la BD caída (regla 38), ordena el propietario primero.
 *   · registrarReuso: exige el documento; deja «reutilizada (firmada el …) en …».
 *   · estamparEnPdf: la firma cae en la página y la caja pedidas.
 *   · mergeDocumentacion protege `firmas_guardadas` y normalizeData no la sube a MAYÚSCULAS.
 *
 *   node implementation/backend/scripts/test_firmas_guardadas.js
 */
const path = require('path');
const assert = require('assert');

const SERV = path.join(__dirname, '..', 'services');
const UTIL = path.join(__dirname, '..', 'utils');

const estado = { rpc: [], historial: [], subidos: [], archivados: [], bdCaida: false, firmas: {} };

function stub(rel, exportsObj) {
    const p = require.resolve(rel);
    require.cache[p] = { id: p, filename: p, loaded: true, exports: exportsObj };
}

stub(path.join(SERV, 'supabaseClient'), {
    from() {
        const q = {
            select() { return q; }, eq() { return q; },
            async maybeSingle() {
                if (estado.bdCaida) return { data: null, error: { message: 'down' } };
                return { data: { id: 'E1', numero_expediente: '26RES060_999', oportunidad_id: null, firmas: estado.firmas }, error: null };
            },
        };
        return q;
    },
    async rpc(nombre, args) {
        estado.rpc.push({ nombre, args });
        if (nombre === 'merge_expediente_doc_json' && args.p_field === 'firmas_guardadas') Object.assign(estado.firmas, args.p_value);
        return { error: null };
    },
});
stub(path.join(SERV, 'driveService'), {
    async getOrCreateSubfolder(raiz, nombre) { return `${raiz}/${nombre}`; },
    async findFileByName(carpeta, fichero) { return estado.subidos.find(s => s.fichero === fichero) ? { id: 'viejo' } : null; },
    async archiveExistingToOld(carpeta, prev, fichero) { estado.archivados.push(fichero); },
    async saveFileToFolder(carpeta, fichero, mime, buf, opts) {
        estado.subidos.push({ carpeta, fichero, mime, bytes: buf.length, opts });
        return { id: `drv_${estado.subidos.length}`, link: `https://drive/${estado.subidos.length}` };
    },
    async getFileContent() { return PNG; },
});
stub(path.join(UTIL, 'historialExpediente'), {
    async anadirAlHistorial(_sb, id, entrada) { estado.historial.push(entrada); },
});

// Un PNG de 1×1 válido.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');

const fg = require(path.join(SERV, 'firmasGuardadas'));

(async () => {
    let ok = 0;
    const t = async (nombre, fn) => { await fn(); ok++; console.log('  ✓', nombre); };

    await t('guardar el titular: Drive + ficha sin imagen + historial', async () => {
        const r = await fg.guardar('E1', { buffer: PNG, nombre: 'José Pérez', origen: 'registro_ccaa', documento: 'Acta IVACE', driveFolderId: 'RAIZ' });
        assert.strictEqual(r.clave, 'propietario');
        assert.strictEqual(estado.subidos[0].fichero, '26RES060_999 - FIRMA PROPIETARIO.png');
        assert.strictEqual(estado.subidos[0].carpeta, 'RAIZ/6. ANEXOS CAE');
        assert.ok(!estado.subidos[0].opts?.public, 'la firma NO se hace pública');
        const rpc = estado.rpc.find(x => x.args.p_field === 'firmas_guardadas');
        const ficha = rpc.args.p_value.propietario;
        assert.ok(!JSON.stringify(ficha).includes('base64') && !ficha.png && !ficha.data, 'sin imagen en la BD (regla 21)');
        assert.strictEqual(ficha.drive_id, 'drv_1');
        assert.ok(estado.historial.some(h => h.tipo === 'firma_guardada'));
    });

    await t('volver a firmar: la anterior a OLD', async () => {
        await fg.guardar('E1', { buffer: PNG, nombre: 'José Pérez', origen: 'anexos', documento: 'Convenio', driveFolderId: 'RAIZ' });
        assert.deepStrictEqual(estado.archivados, ['26RES060_999 - FIRMA PROPIETARIO.png']);
    });

    await t('un segundo cedente va con su nombre y su clave', async () => {
        const r = await fg.guardar('E1', { buffer: PNG, nombre: 'Ana López', indice: 1, origen: 'anexos', driveFolderId: 'RAIZ' });
        assert.strictEqual(r.clave, 'cedente_1');
        assert.ok(estado.subidos.at(-1).fichero.endsWith('FIRMA ANA LOPEZ.png'));
    });

    await t('rechaza lo que no es PNG y lo que pesa demasiado', async () => {
        await assert.rejects(fg.guardar('E1', { buffer: Buffer.from('%PDF-1.7 hola'), driveFolderId: 'R' }), e => e.status === 400);
        const grande = Buffer.concat([PNG, Buffer.alloc(1024 * 1024)]);
        await assert.rejects(fg.guardar('E1', { buffer: grande, driveFolderId: 'R' }), e => e.status === 413);
    });

    await t('listar: el propietario primero; con la BD caída, 503', async () => {
        const { firmas } = await fg.listar('E1');
        assert.deepStrictEqual(firmas.map(f => f.clave), ['propietario', 'cedente_1']);
        estado.bdCaida = true;
        await assert.rejects(fg.listar('E1'), e => e.status === 503);
        estado.bdCaida = false;
    });

    await t('reutilizar exige el documento y lo deja en el historial', async () => {
        await assert.rejects(fg.registrarReuso('E1', { clave: 'propietario', documento: '  ' }), e => e.status === 400);
        await assert.rejects(fg.registrarReuso('E1', { clave: '../x', documento: 'A' }), e => e.status === 400);
        const { accion } = await fg.registrarReuso('E1', { clave: 'propietario', documento: 'Anexo I corregido', usuario: 'Fran' });
        assert.match(accion, /^Firma de José Pérez reutilizada \(firmada el \d{1,2}\/\d{1,2}\/\d{4}\) en Anexo I corregido$/);
        assert.strictEqual(estado.historial.at(-1).tipo, 'firma_reutilizada');
        assert.strictEqual(estado.historial.at(-1).usuario, 'Fran');
    });

    await t('estampar: la imagen cae en la página y la caja pedidas', async () => {
        const { PDFDocument } = require('pdf-lib');
        const doc = await PDFDocument.create();
        doc.addPage([595, 842]); doc.addPage([595, 842]);
        const salida = await fg.estamparEnPdf(Buffer.from(await doc.save()), PNG, { page: 2, x: 100, y: 80, width: 160, height: 55 });
        const leido = await PDFDocument.load(salida);
        assert.strictEqual(leido.getPageCount(), 2);
        const ops = (p) => leido.getPage(p).node.Resources().lookup(require('pdf-lib').PDFName.of('XObject'));
        assert.ok(!ops(0), 'la página 1 queda sin imagen');
        assert.ok(ops(1), 'la página 2 lleva la firma');
        await assert.rejects(fg.estamparEnPdf(salida, PNG, { page: 1, x: 'a', y: 0, width: 10, height: 10 }), e => e.status === 400);
    });

    await t('recortar: saca la tinta de la casilla, con fondo transparente; sin tinta, null', async () => {
        const { PDFDocument, rgb } = require('pdf-lib');
        const { PNG: Png } = require('pngjs');
        const doc = await PDFDocument.create();
        doc.addPage([595, 842]);
        const p2 = doc.addPage([595, 842]);
        // Un «trazo» azul dentro de la casilla del cedente (27,52)-(285,175) y texto negro fuera.
        p2.drawSvgPath('M 0 0 C 30 -40 60 40 90 0 S 150 -30 180 10', { x: 50, y: 110, borderColor: rgb(0.1, 0.2, 0.7), borderWidth: 3 });
        p2.drawText('EL CEDENTE', { x: 40, y: 190, size: 12 });
        const pdf = Buffer.from(await doc.save());
        const caja = { page: 2, llx: 30, lly: 57, urx: 282, ury: 165 };
        const png = await fg.recortarFirmaDePdf(pdf, caja);
        assert.ok(png && fg.esPng(png), 'devuelve un PNG');
        const img = Png.sync.read(png);
        assert.ok(img.width < (282 - 30) * 4 && img.height < (165 - 57) * 4, 'recortado a la tinta');
        let transp = 0, opacos = 0;
        for (let i = 3; i < img.data.length; i += 4) { if (img.data[i] === 0) transp++; else if (img.data[i] > 200) opacos++; }
        assert.ok(transp > opacos && opacos > 100, 'papel transparente y trazo opaco');
        assert.strictEqual(await fg.recortarFirmaDePdf(pdf, { ...caja, page: 1 }), null, 'página en blanco → null');
    });

    await t('mergeDocumentacion protege la clave; normalizeData no la toca', async () => {
        const merge = require(path.join(UTIL, 'mergeDocumentacion'));
        const lista = merge.CLAVES_PROTEGIDAS || merge.default?.CLAVES_PROTEGIDAS;
        assert.ok(lista && [...lista].includes('firmas_guardadas'), 'en CLAVES_PROTEGIDAS');
        const src = require('fs').readFileSync(path.join(UTIL, 'normalization.js'), 'utf8');
        assert.ok(/['"]firmas_guardadas['"]/.test(src), 'en la BLACKLIST de normalizeData');
    });

    console.log(`\n${ok} comprobaciones superadas.`);
})().catch(e => { console.error('✗', e); process.exit(1); });
