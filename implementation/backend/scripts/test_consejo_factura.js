// Pruebas del CONSEJO DE FACTURA al instalador (utils/consejoFactura.js): el texto
// de sustitución y de hibridación, los huecos entre corchetes, RES080 sin consejo y
// la regla de cuándo se manda (falta la factura · GRAVE que tumba · LEVE no). Sin red.
//   node scripts/test_consejo_factura.js
const assert = require('assert');
const cf = require('../utils/consejoFactura');

let ok = 0;
const pruebas = [];
const prueba = (nombre, fn) => pruebas.push([nombre, fn]);

const CLIENTE = { nombre_razon_social: 'ARSENIO EVARISTO', apellidos: 'GÓMEZ DÍAZ', dni: '05638207X' };
const expSustitucion = (extra = {}) => ({
    numero_expediente: '26RES060_194',
    instalacion: {
        hibridacion: false, cambio_acs: false, tipo_emisor: 'radiadores_convencionales',
        aerotermia_cal: { marca: 'HAIER', modelo: 'MONO GT 16kW', numero_serie: 'AE1F58', potencia: 16 },
        caldera_antigua_cal: { marca: 'RIMA', modelo: 'SF-05', numero_serie: '98450' },
        ...extra,
    },
    documentacion: { fecha_registro_cee_inicial: '2026-10-11' },
});
const expHibridacion = () => ({
    numero_expediente: '26RES093_15',
    instalacion: {
        hibridacion: true, cambio_acs: false, tipo_emisor: 'radiadores_convencionales',
        aerotermia_cal: { marca: 'SH', modelo: 'MASTER 14', numero_serie: 'GF003SM00004TS6FWB6U', potencia: 14 },
        caldera_antigua_cal: { marca: 'DOMUSA', modelo: 'D-4', numero_serie: '125748' },
    },
    documentacion: { fecha_registro_cee_inicial: '2026-10-19' },
});
const base = { cliente: CLIENTE, instalador: 'FEDERICO ROMERO INSTALACIONES, SL', direccionObra: 'CL PINTOR YAÑEZ 55, 13328 ALMEDINA (CIUDAD REAL)' };

prueba('SUSTITUCIÓN: las tres líneas aprobadas, con equipo, caldera y emisor', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion(), ...base });
    assert.strictEqual(c.hibridacion, false);
    assert.strictEqual(c.lineas.length, 3);
    assert.strictEqual(c.lineas[0], 'Suministro e instalación de bomba de calor aire-agua (aerotermia) marca HAIER, modelo MONO GT 16kW, nº de serie AE1F58, de 16 kW, para calefacción, en sustitución de la caldera existente RIMA SF-05 (nº de serie 98450), conectada a los radiadores existentes de la vivienda.');
    assert.strictEqual(c.lineas[1], 'Desmontaje y retirada de la caldera existente.');
    assert.strictEqual(c.lineas[2], 'Material auxiliar, conexionado hidráulico y eléctrico, puesta en marcha y pruebas.');
    assert.strictEqual(c.aviso, null);
    assert.strictEqual(c.titular, 'ARSENIO EVARISTO GÓMEZ DÍAZ');
    assert.strictEqual(c.nif, '05638207X');
    assert.match(c.reglas[0], /La emite \*FEDERICO ROMERO INSTALACIONES, SL\*, la misma empresa que firma el certificado de la instalación, con fecha posterior al 11\/10\/2026\./);
    assert.strictEqual(c.reglas.length, 5);
    assert.strictEqual(c.conHuecos, false);
    assert.strictEqual(c.pie, 'Cada línea con su importe; base imponible e IVA desglosados.');
});

prueba('Dirección de la obra: no repite CP, municipio ni provincia que ya trae la calle', () => {
    assert.strictEqual(cf.componerDireccion('CL PINTOR YAÑEZ 55 13328 ALMEDINA (CIUDAD REAL)', '13328', 'ALMEDINA', 'CIUDAD REAL'),
        'CL PINTOR YAÑEZ 55 13328 ALMEDINA (CIUDAD REAL)');
    assert.strictEqual(cf.componerDireccion('CL EMILIO CASTELAR 13240 LA SOLANA (CIUDAD REAL)', null, 'LA SOLANA', 'Ciudad Real'),
        'CL EMILIO CASTELAR 13240 LA SOLANA (CIUDAD REAL)');
    assert.strictEqual(cf.componerDireccion('CL MAYOR 1', '13000', 'Ciudad Real', 'Ciudad Real'), 'CL MAYOR 1, 13000 Ciudad Real');
    assert.strictEqual(cf.componerDireccion('CL MAYOR 1', '13000', 'Almagro', 'Ciudad Real'), 'CL MAYOR 1, 13000 Almagro (CIUDAD REAL)');
    assert.strictEqual(cf.componerDireccion('', null, null, null), null);
});

prueba('SUSTITUCIÓN con ACS y suelo radiante: «para calefacción y ACS» y el emisor que es', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion({ cambio_acs: 'SI', tipo_emisor: 'suelo_radiante' }), ...base });
    assert.match(c.lineas[0], /para calefacción y ACS, en sustitución/);
    assert.match(c.lineas[0], /conectada al suelo radiante existente de la vivienda\.$/);
});

prueba('BIBLOC: las dos series, la de la exterior y la de la interior (26RES060FM_288 y _318)', () => {
    const ud = { marca: 'DAIKIN', modelo: 'ERGA08EV + EHVX08S23E', numero_serie: 'J512345', modelo_ud_interior: 'EHVX08S23E', numero_serie_ud_interior: '6620775', potencia: 8 };
    let c = cf.construirConsejoFactura({ exp: expSustitucion({ aerotermia_cal: ud }), ...base });
    assert.match(c.lineas[0], /marca DAIKIN, modelo ERGA08EV \+ EHVX08S23E, nº de serie J512345 \(unidad exterior\) y 6620775 \(unidad interior\), de 8 kW,/);
    assert.strictEqual(c.conHuecos, false);
    c = cf.construirConsejoFactura({ exp: expSustitucion({ aerotermia_cal: { ...ud, numero_serie_ud_interior: null } }), ...base });
    assert.match(c.lineas[0], /nº de serie J512345 \(unidad exterior\) y \[Nº DE SERIE DE LA UNIDAD INTERIOR\] \(unidad interior\)/);
    assert.strictEqual(c.conHuecos, true);
    c = cf.construirConsejoFactura({ exp: expSustitucion(), ...base });
    assert.ok(!/unidad interior/.test(c.lineas[0]), 'una monobloc sigue con una sola serie');
});

prueba('HIBRIDACIÓN: la caldera se queda, regulación y control, y el aviso', () => {
    const c = cf.construirConsejoFactura({ exp: expHibridacion(), ...base });
    assert.strictEqual(c.hibridacion, true);
    assert.strictEqual(c.lineas[0], 'Suministro e instalación de bomba de calor aire-agua (aerotermia) marca SH, modelo MASTER 14, nº de serie GF003SM00004TS6FWB6U, de 14 kW, para calefacción, en HIBRIDACIÓN con la caldera existente DOMUSA D-4 (nº de serie 125748), que se mantiene como apoyo, conectada a los radiadores existentes de la vivienda.');
    assert.strictEqual(c.lineas[1], 'Regulación y control para el funcionamiento conjunto de la bomba de calor y la caldera.');
    assert.strictEqual(c.lineas[2], 'Material auxiliar, conexionado hidráulico y eléctrico a la instalación existente, puesta en marcha y pruebas.');
    assert.ok(!c.lineas.some(l => /sustitución|desmontaje/i.test(l)), 'nada de sustitución ni desmontaje');
    assert.match(c.aviso, /no pongas «sustitución» ni «desmontaje de la caldera»/);
    assert.match(c.reglas[0], /posterior al 19\/10\/2026/);
});

prueba('lo que no se sabe va ENTRE CORCHETES; sin fecha de registro no hay cláusula de fecha', () => {
    const exp = expSustitucion({ aerotermia_cal: {}, potencia_bomba: null, caldera_antigua_cal: { marca: 'RIMA', modelo: 'SF-05' } });
    exp.documentacion = {};
    const c = cf.construirConsejoFactura({ exp, cliente: null, instalador: null, direccionObra: null });
    assert.match(c.lineas[0], /marca \[MARCA\], modelo \[MODELO\], nº de serie \[Nº DE SERIE\], de \[XX\] kW/);
    assert.match(c.lineas[0], /caldera existente RIMA SF-05, conectada/, 'sin serie de la caldera vieja, sin paréntesis');
    assert.strictEqual(c.conHuecos, true);
    assert.strictEqual(c.titular, '[TITULAR DEL EXPEDIENTE]');
    assert.strictEqual(c.instalador, '[EMPRESA INSTALADORA]');
    assert.ok(!/posterior al/.test(c.reglas[0]), 'sin fecha, sin cláusula');
    assert.match(c.reglas[0], /firma el certificado de la instalación\.$/);
    const [m1] = cf.textosWhatsapp(c, { motivo: 'FALTA' });
    assert.match(m1, /entre corchetes, complétalo/);
});

prueba('la potencia sale de potencia_bomba si el equipo no la trae', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion({ aerotermia_cal: { marca: 'A', modelo: 'B', numero_serie: 'S' }, potencia_bomba: 8.5 }), ...base });
    assert.match(c.lineas[0], /de 8,5 kW/);
});

prueba('RES080 → null (fuera de alcance)', () => {
    const exp = { ...expSustitucion(), numero_expediente: '26RES080_90' };
    assert.strictEqual(cf.construirConsejoFactura({ exp, ...base }), null);
    const op = { datos_calculo: { inputs: { isReforma: true } } };
    assert.strictEqual(cf.construirConsejoFactura({ exp: { ...expSustitucion(), numero_expediente: null }, op, ...base }), null);
});

prueba('RES080 PARA LA FACTURA de la app (22/11/2026): la parte de la aerotermia, con y sin caldera que se quita', () => {
    const conCaldera = cf.construirConsejoFactura({ exp: { ...expSustitucion(), numero_expediente: '26RES080_91' }, ...base, paraFactura: true });
    assert.ok(conCaldera, 'con paraFactura un RES080 sí tiene líneas');
    assert.strictEqual(conCaldera.reforma, true);
    assert.strictEqual(conCaldera.hayCaldera, true);
    assert.match(conCaldera.lineas[0], /nº de serie AE1F58, de 16 kW, para calefacción, en sustitución de la caldera existente RIMA SF-05/);
    assert.ok(conCaldera.lineas.includes('Desmontaje y retirada de la caldera existente.'));
    const exp = { ...expSustitucion({ caldera_antigua_cal: {} }), numero_expediente: '26RES080_91' };
    const sin = cf.construirConsejoFactura({ exp, ...base, paraFactura: true });
    assert.strictEqual(sin.hayCaldera, false);
    assert.strictEqual(sin.lineas[0], 'Suministro e instalación de bomba de calor aire-agua (aerotermia) marca HAIER, modelo MONO GT 16kW, nº de serie AE1F58, de 16 kW, para calefacción, conectada a los radiadores existentes de la vivienda.');
    assert.ok(!sin.lineas.some(l => /sustitución|desmontaje/i.test(l)), 'sin caldera declarada, ni sustitución ni desmontaje');
    // el consejo de los mensajes (WhatsApp, email, página) sigue sin RES080
    assert.strictEqual(cf.construirConsejoFactura({ exp, ...base }), null);
    // y un RES060 con paraFactura no cambia
    const r060 = cf.construirConsejoFactura({ exp: expSustitucion(), ...base, paraFactura: true });
    assert.strictEqual(r060.reforma, false);
    assert.deepStrictEqual(r060.lineas, cf.construirConsejoFactura({ exp: expSustitucion(), ...base }).lineas);
});

prueba('REGLA: falta la factura → sí', () => {
    assert.deepStrictEqual(cf.decidirConsejoFactura({ faltaFactura: true }), { mandar: true, motivo: 'FALTA', graves: [] });
});

prueba('REGLA: factura con LEVE (o GRAVE subsanada, o GRAVE que no tumba) → no', () => {
    const incidencias = [
        { severidad: 'LEVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'SIN_EQUIPO' },
        { severidad: 'GRAVE', estado: 'SUBSANADA', slot: 'facturas', tipo: 'TITULAR' },
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'SOBREFINANCIACION' },
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'INEXACTITUD' },
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'UNIDADES_TERMINALES' }, // ya no tumba (11/11/2026)
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'anexo_fotografico', tipo: 'FECHA' },
        { severidad: 'GRAVE', estado: 'ABIERTA' }, // sin tipo (las del Anexo Fotográfico)
    ];
    assert.deepStrictEqual(cf.decidirConsejoFactura({ faltaFactura: false, incidencias }), { mandar: false, motivo: null, graves: [] });
});

prueba('REGLA: factura con GRAVE que tumba → sí, con qué corregir', () => {
    const incidencias = [
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'SERIE_DISTINTA', ref: 'drv1', ref_label: 'Factura F260545' },
        { severidad: 'GRAVE', estado: 'ABIERTA', slot: 'facturas', tipo: 'SERIE_DISTINTA', ref: 'drv1', ref_label: 'Factura F260545' },
        { severidad: 'grave', estado: 'abierta', slot: 'facturas', tipo: 'emisor', ref: 'drv1', ref_label: 'Factura F260545' },
    ];
    const d = cf.decidirConsejoFactura({ faltaFactura: false, incidencias });
    assert.strictEqual(d.mandar, true);
    assert.strictEqual(d.motivo, 'GRAVE');
    assert.deepStrictEqual(d.graves.map(g => g.codigo), ['SERIE_DISTINTA', 'EMISOR'], 'sin repetir la misma');
    const c = cf.construirConsejoFactura({ exp: expSustitucion(), ...base });
    const grupos = cf.correccionesPorFactura(d, c);
    assert.strictEqual(grupos.length, 1);
    assert.strictEqual(grupos[0].factura, 'Factura F260545');
    assert.match(grupos[0].puntos[1], /La tiene que emitir \*FEDERICO ROMERO INSTALACIONES, SL\*/);
    const [m1] = cf.textosWhatsapp(c, d, { url: 'https://x/consejo-factura/1?token=t' });
    assert.match(m1, /^Sobre la factura F260545 que nos mandaste: tal como está no pasaría la auditoría del CAE\. Hay que corregir:/);
    assert.match(m1, /Para rehacerla/);
    const html = cf.htmlEmailConsejo(c, d, { url: 'https://x' });
    assert.match(html, /La factura F260545 que nos mandaste no pasaría la auditoría del CAE/);
});

prueba('WHATSAPP: dos mensajes, el segundo SOLO el concepto; sin emojis', () => {
    const c = cf.construirConsejoFactura({ exp: expHibridacion(), ...base });
    const msgs = cf.textosWhatsapp(c, { motivo: 'FALTA' }, { url: 'https://app.brokergy.es/consejo-factura/E?token=T' });
    assert.strictEqual(msgs.length, 2);
    assert.strictEqual(msgs[1], c.lineas.join('\n'));
    assert.match(msgs[0], /\*A nombre de:\* ARSENIO EVARISTO GÓMEZ DÍAZ/);
    assert.match(msgs[0], /\*Para que no la rechacen:\*/);
    assert.match(msgs[0], /\*Importante:\* no pongas/);
    assert.match(msgs[0], /botón para copiarlo:\nhttps:\/\/app\.brokergy\.es\/consejo-factura\/E\?token=T/);
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    assert.ok(!emoji.test(msgs[0]) && !emoji.test(msgs[1]), 'sin emojis');
    assert.ok(!/BROKERGY|Soy |Hola/.test(msgs[0]), 'sin presentarse ni saludar');
});

prueba('EMAIL: recuadro «Texto recomendado para la factura», botón de copiar y la frase en el texto', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion(), ...base });
    const html = cf.htmlEmailConsejo(c, { motivo: 'FALTA' }, { url: 'https://app.brokergy.es/consejo-factura/E?token=T' });
    assert.match(html, /Texto recomendado para la factura/);
    assert.match(html, /Concepto para copiar/);
    assert.match(html, /href="https:\/\/app\.brokergy\.es\/consejo-factura\/E\?token=T"[^>]*>Copiar el concepto</);
    assert.match(html, /<strong>FEDERICO ROMERO INSTALACIONES, SL<\/strong>/);
    const txt = cf.anunciarEnTexto('Hola Federico,\n\nObra de X\nExpediente Y\n\nNecesitamos lo siguiente:\n\nGracias.');
    assert.strictEqual(txt.split('\n\n')[2], cf.FRASE_EMAIL, 'tras el primer párrafo de contenido');
    assert.strictEqual(cf.anunciarEnTexto(txt), txt, 'no se repite');
});

prueba('facturas aportadas: registradas + subidas por el enlace, sin contar dos veces', () => {
    assert.strictEqual(cf.facturasAportadas({}, {}), 0);
    assert.strictEqual(cf.facturasAportadas({ facturas: [{ drive_id: 'a' }] }, { DOC_FACTURAS: [{ driveId: 'a' }, { driveId: 'b' }] }), 2);
});

prueba('una factura ENTERA fuera del CAE (computa_cae: false) no cuenta como aportada (26RES060_314)', () => {
    const doc = { facturas: [{ drive_id: 'elec', computa_cae: false }] };
    assert.strictEqual(cf.facturasAportadas(doc, { DOC_FACTURAS: [{ driveId: 'elec' }] }), 0, 'ni registrada ni en el apartado');
    assert.strictEqual(cf.facturasAportadas({ facturas: [...doc.facturas, { drive_id: 'inst' }] }, { DOC_FACTURAS: [{ driveId: 'elec' }, { driveId: 'inst' }] }), 1);
    assert.strictEqual(cf.facturasAportadas(doc, { DOC_FACTURAS: [{ driveId: 'otra' }] }), 1, 'una subida sin link no se descarta por error');
    assert.strictEqual(cf.facturasAportadas({ facturas: [{ drive_id: 'mixta', desglose: [{ computa: false, importe: 10 }] }] }, {}), 1, 'una mixta sí cuenta');
    assert.strictEqual(cf.decidirConsejoFactura({ faltaFactura: cf.facturasAportadas(doc, {}) === 0 }).mandar, true);
});

prueba('INTERACUMULADOR calentado por la bomba: dentro de la actuación, «calefacción y ACS» y su línea (26RES060_283)', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion({
        cambio_acs: true, misma_aerotermia_acs: false,
        aerotermia_acs: { tipo_equipo_nuevo: 'acumulador', marca: 'ARISTON', modelo: 'PRO1 R 100', numero_serie: 'S1', litros: 100 },
    }), ...base });
    assert.match(c.lineas[0], /para calefacción y ACS/);
    assert.strictEqual(c.lineas[1], 'Suministro e instalación de interacumulador de ACS de 100 litros marca ARISTON, modelo PRO1 R 100, nº de serie S1, calentado por la bomba de calor.');
    assert.deepStrictEqual(c.aparte, []);
});

prueba('INTERACUMULADOR EXISTENTE sin placa legible: se CONECTA (no se suministra) y lo que falta, «no legible» (26RES060_253)', () => {
    // En BD el tipo va en MAYÚSCULAS (normalizeData): se prueba así a propósito.
    const c = cf.construirConsejoFactura({ exp: expSustitucion({
        cambio_acs: true, misma_aerotermia_acs: false,
        aerotermia_acs: { tipo_equipo_nuevo: 'ACUMULADOR', es_acumulador: true, acumulador_existente: true, marca: 'ARISTON', modelo: '', numero_serie: '', litros: null },
    }), ...base });
    assert.match(c.lineas[0], /para calefacción y ACS/);
    assert.strictEqual(c.lineas[1], 'Conexión del interacumulador de ACS existente (marca ARISTON, modelo no legible, nº de serie no legible), que se reutiliza y pasa a calentarlo la bomba de calor.');
    assert.ok(!cf.textoConcepto(c).includes('['), 'sin huecos que rellenar');
    // Sin ningún dato escrito, la línea sale igual (antes no salía: el nodo no tenía «unidades»).
    const vacio = cf.construirConsejoFactura({ exp: expSustitucion({
        cambio_acs: true, misma_aerotermia_acs: false,
        aerotermia_acs: { tipo_equipo_nuevo: 'acumulador', acumulador_existente: true, litros: 150 },
    }), ...base });
    assert.strictEqual(vacio.lineas[1], 'Conexión del interacumulador de ACS existente de 150 litros (marca no legible, modelo no legible, nº de serie no legible), que se reutiliza y pasa a calentarlo la bomba de calor.');
});

prueba('TERMO eléctrico nuevo con el ACS fuera: no entra en el concepto, va APARTE con su importe', () => {
    const c = cf.construirConsejoFactura({ exp: expSustitucion({
        cambio_acs: false,
        aerotermia_acs: { tipo_equipo_nuevo: 'termo_electrico', marca: 'ARISTON', modelo: 'PRO1', numero_serie: 'S2', litros: 80 },
    }), ...base });
    assert.strictEqual(c.lineas.length, 3);
    assert.match(c.lineas[0], /para calefacción, en sustitución/);
    assert.deepStrictEqual(c.aparte, ['Suministro e instalación de termo eléctrico para ACS marca ARISTON, modelo PRO1, nº de serie S2, de 80 litros.']);
    assert.ok(!cf.textoConcepto(c).includes('termo'));
});

prueba('enlace: con el token de subida, y sin token no hay enlace', () => {
    assert.match(cf.enlaceConsejo('E', 'T'), /\/consejo-factura\/E\?token=T$/);
    assert.strictEqual(cf.enlaceConsejo('E', null), null);
});

(async () => {
    for (const [nombre, fn] of pruebas) {
        try { await fn(); ok++; console.log(`  ✓ ${nombre}`); }
        catch (e) { console.error(`  ✗ ${nombre}\n    ${e.message}`); process.exitCode = 1; }
    }
    console.log(`\n${ok}/${pruebas.length} pruebas OK`);
})();
