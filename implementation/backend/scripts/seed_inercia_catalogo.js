#!/usr/bin/env node
/**
 * Rellena en el catálogo `aerotermia` el VOLUMEN MÍNIMO DE AGUA del fabricante, con
 * su fuente, de los modelos que usan los expedientes y oportunidades de la vía FM
 * (CIFO RES060_FM, documento 3.c; ver frontend/.../logic/inerciaFm.js).
 *
 * Cada dato sale de un documento OFICIAL del fabricante, con su código y revisión,
 * su página y la frase LITERAL. Un modelo sin documento no entra aquí: se dice.
 *
 *   node scripts/seed_inercia_catalogo.js              → EN SECO: enseña qué cambiaría
 *   node scripts/seed_inercia_catalogo.js --escribir   → lo escribe (local = PRODUCCIÓN)
 *
 * Necesita las columnas de scripts/aerotermia_inercia.sql. Antes de escribir,
 * comprueba que cada id sigue siendo el modelo que dice la entrada (`casa`).
 */
require('dotenv').config({ quiet: true });
const { createClient } = require('@supabase/supabase-js');

const ESCRIBIR = process.argv.includes('--escribir');
const COMPROBADO_POR = 'Claude (manual oficial del fabricante, 30/11/2026)';

// ── Fuentes ─────────────────────────────────────────────────────────────────
const SIME = {
    inercia_min_litros: 40, inercia_min_cascada_litros: 40, inercia_exige_deposito: false,
    inercia_fuente_documento: 'SIME, manual de instalación y del usuario SHP M PRO, cód. 6332386, rev. R3',
    inercia_fuente_pagina: '§9.3.2, pág. 166 (y §8.4, pág. 159: cascada ≥ 40 × n L)',
    inercia_fuente_cita: 'Compruebe que el volumen de agua total de la instalación, excluyendo el volumen de agua interno de la unidad, sea de al menos 40 L',
    inercia_fuente_url: 'https://www.sime.it/en/shp-m-pro-2',
};
const DAIKIN_EHVX = {
    inercia_min_litros: 10, inercia_min_cascada_litros: null, inercia_exige_deposito: false,
    inercia_fuente_documento: 'Daikin, manual de instalación EHVH/X04+08S18+23E (Altherma 3 R F), 4P629083-1D (2022.08)',
    inercia_fuente_pagina: '§5.3.1, pág. 12',
    inercia_fuente_cita: 'Para EHVX*, compruebe que el volumen total de agua de la instalación sea como mínimo de 10 litros',
    inercia_fuente_url: 'https://www.daikin.es/content/dam/document-library/installation-manuals/heat/air-to-water-heat-pump-mid-temperature/ehvh-e/EHVH-E(6V.9W).EHVX-E(3V.6V.6VG.9W)_Installation%20manual_4PES629083-1D_Spanish.pdf',
};
const DAIKIN_EBVX = {
    inercia_min_litros: 20, inercia_min_cascada_litros: null, inercia_exige_deposito: false,
    inercia_fuente_documento: 'Daikin, manual de instalación EBVH/X11+16S18+23D (Altherma 3 R F), 4P643599-1C (2022.08)',
    inercia_fuente_pagina: '§5.3.1, pág. 15',
    inercia_fuente_cita: 'Compruebe que el volumen de agua total en la instalación, EXCLUYENDO el volumen de agua interno de la unidad interior, sea superior al volumen de agua mínimo: Refrigeración 20 l · Calefacción 20 l',
    inercia_fuente_url: 'https://www.daikin.es/content/dam/document-library/installation-manuals/heat/air-to-water-heat-pump-low-temperature/ebvh-d6v/EBVH-D6V.EBVH-D9W.EBVX-D6V.EBVX-D9W_Installation%20manual_4PES643599-1C_Spanish.pdf',
};
const DAIKIN_EBBX = {
    ...DAIKIN_EBVX,
    inercia_fuente_documento: 'Daikin, manual de instalación EBBH/X11+16DF (Altherma 3 R W), 4P643600-1B (2021.10)',
    inercia_fuente_pagina: '§5.3.1, pág. 16',
    inercia_fuente_url: 'https://www.daikin.es/content/dam/document-library/installation-manuals/heat/air-to-water-heat-pump-low-temperature/ebbh-d6v/EBBH-D6V.EBBH-D9W.EBBX-D6V.EBBX-D9W_Installation%20manual_4PES643600-1B_Spanish.pdf',
};

const JOHNSON_AURUM_M = {
    inercia_min_litros: 40, inercia_min_cascada_litros: null, inercia_exige_deposito: false,
    inercia_fuente_documento: 'Johnson, Serie AURUM R290 M, manual de instrucciones V.3 (AURUM_R290_M_manual_usuario_#01)',
    inercia_fuente_pagina: '§5.1, pág. 19',
    inercia_fuente_cita: 'Volumen mínimo de agua. Compruebe y asegúrese de que el volumen total de agua de la instalación es de al menos 40 litros, sin contar el volumen de agua interno de la unidad exterior.',
    inercia_fuente_url: 'https://s3.eu-west-3.amazonaws.com/documentacion.tecnica/Documentaci%C3%B3n%20T%C3%A9cnica%20Johnson%2FAerotermia%2C%20Agua%20y%20Solar%2FAerotermia%2FAURUM%20R290%20M%2FAURUM_R290_M_manual_usuario_%2301.pdf',
};
// Thermor da el mínimo POR CIRCUITO y por emisor: 74 L con ventiloconvector
// (obligación), 66 L con radiadores y 35 L con suelo (recomendación). El catálogo
// guarda UNA cifra: la más exigente, 74 L, que cumple las tres (decisión 30/11/2026,
// a confirmar por Fran). La cita lleva la tabla entera.
const THERMOR_EXCELLIA_14 = {
    inercia_min_litros: 74, inercia_min_cascada_litros: null, inercia_exige_deposito: false,
    inercia_fuente_documento: 'Thermor, catálogo técnico «Soluciones ecoeficientes en Aerotermia y condensación» (thermor.es)',
    inercia_fuente_cita: 'Es necesario respetar el volumen mínimo de agua de la instalación. En caso de un volumen de agua inferior a este valor, instalar un acumulador de inercia en el retorno del circuito de calefacción. Si una instalación está equipada con válvula(s) termostática(s), se debe garantizar la circulación de este volumen mínimo. Volumen mínimo en litros POR CIRCUITO (excepto BC): Excellia Ai 14 — OBLIGACIÓN Ventiloconvector 74 · RECOMENDACIÓN Radiadores 66 · RECOMENDACIÓN Suelo radiante-refrigerante 35',
    inercia_fuente_url: 'https://thermor.es/content/download/2022/file/CAP-TECNICO.pdf?version=1',
};

// Panasonic (01/12/2026): no da un volumen mínimo; manda una NOTA INFORMATIVA firmada
// (Ferran Moyano, Product Manager A2W) que dice que en las Aquarea de las
// generaciones K, L, M y N no es condición necesaria ningún depósito de inercia. No
// vale para las Big Aquarea de la serie M (20-30 kW) ni para generaciones anteriores
// (F, H, J). La nota se guarda en la carpeta del catálogo y va ANEXA al CIFO FM de
// cada obra, con o sin depósito (`inercia_carta`); el mínimo queda en 0 = «no lo fija».
const CARTA_PANASONIC = 'PANASONIC AQUAREA K-L-M-N - NOTA SIN DEPOSITO DE INERCIA (01-12-2026).pdf';
const PANASONIC_KLMN = {
    inercia_min_litros: 0, inercia_min_cascada_litros: null, inercia_exige_deposito: false,
    inercia_fuente_documento: 'Panasonic España (sucursal de Panasonic Marketing Europe GmbH), nota informativa «Exención de instalación de depósito de inercia en bombas de calor aire-agua AQUAREA Generaciones K, L, M y N», de 01/12/2026',
    inercia_fuente_pagina: 'pág. 1 (no aplica a los Big Aquarea de la serie M)',
    inercia_fuente_cita: 'Panasonic declara que NO es condición necesaria para cumplir con los requisitos exigidos por Panasonic como empresa fabricante, la instalación de ninguno de los siguientes elementos externos en una instalación de bomba de calor AQUAREA generaciones K, L, M* y N: Depósito de agua de inercia que aporte un volumen de agua adicional. Depósito de agua que actúe como separador hidráulico. Una o varias bombas que impulsen circuitos secundarios.',
    inercia_fuente_url: null,
};
// [id, código de la unidad exterior que tiene que casar]. Fuera: 1, 3, 47 (gen. H),
// 69, 107 (F), 434, 584, 585 (J), 512 y 625 (PACi, aire-aire) y 74 («Aquarea HT 7 KW»:
// la fila mezcla un conjunto F con unidades L; se aclara antes de darle la nota).
const PANASONIC_IDS = [
    [515, 'WH-UDZ05KE5'], [566, 'WH-UDZ09KE5'], [594, 'WH-UDZ12KE5'], [615, 'WH-UDZ09KE5'], [622, 'WH-UDZ09KE5'],
    [510, 'WH-WDG09LE5'], [511, 'WH-WDG09LE5'],
    [109, 'WH-WXG16ME8'], [127, 'WH-WXG12ME5'], [587, 'WH-WXG09ME5'],
    [446, 'WH-WDG12ME5'], [447, 'WH-WDG16ME5'], [448, 'WH-WDG09ME8'], [449, 'WH-WDG12ME8'], [450, 'WH-WDG16ME8'],
    [451, 'WH-WDG12ME5'], [452, 'WH-WDG12ME5'], [453, 'WH-WDG12ME5'], [454, 'WH-WDG16ME5'], [455, 'WH-WDG16ME5'],
    [456, 'WH-WDG16ME5'], [457, 'WH-WDG09ME8'], [458, 'WH-WDG09ME8'], [459, 'WH-WDG09ME8'], [460, 'WH-WDG12ME8'],
    [461, 'WH-WDG12ME8'], [462, 'WH-WDG12ME8'], [463, 'WH-WDG16ME8'], [464, 'WH-WDG16ME8'], [465, 'WH-WDG16ME8'],
    [523, 'WH-WDG12ME5'], [616, 'WH-WDG12ME5'],
];

// ── Modelos: id del catálogo, lo que tiene que casar y su fuente ───────────────
const ENTRADAS = [
    { id: 87,  casa: 'SHP M PRO 012', ...SIME },
    { id: 53,  casa: 'SHP M PRO 014', ...SIME },
    { id: 211, casa: 'EHVX08S18EJ6V', ...DAIKIN_EHVX },
    ...[235, 239, 240, 241, 242, 243, 244].map((id) => ({ id, casa: 'EBVX', ...DAIKIN_EBVX })),
    { id: 262, casa: 'EBBX16DF6V', ...DAIKIN_EBBX },
    { id: 471, casa: 'AURUM160YMT', ...JOHNSON_AURUM_M },
    { id: 78,  casa: 'EXCELLIA', ...THERMOR_EXCELLIA_14, inercia_fuente_pagina: 'ficha Alféa Excellia A.I., «Conexión hidráulica», pág. 24 del PDF' },
    { id: 621, casa: 'EXCELLIA', ...THERMOR_EXCELLIA_14, inercia_fuente_pagina: 'ficha Alféa Excellia Duo A.I., «Conexión hidráulica», pág. 42 del PDF' },
    ...PANASONIC_IDS.map(([id, casa]) => ({ id, casa, ...PANASONIC_KLMN, inercia_carta: '@CARTA_PANASONIC' })),
];

// La carta, en la carpeta del catálogo (`catalogoFichas.CARPETAS.aerotermia`): si ya
// está, se usa; si no, se sube desde `--carta-panasonic=<ruta del PDF>`.
async function enlaceCartaPanasonic() {
    const { CARPETAS } = require('../services/catalogoFichas');
    const drive = require('../services/driveService');
    const carpeta = CARPETAS.aerotermia.id;
    let id = await drive.findFileByName(carpeta, CARTA_PANASONIC);
    const arg = process.argv.find(a => a.startsWith('--carta-panasonic='));
    if (!id && arg) {
        if (!ESCRIBIR) return { link: '(se subirá)', nueva: true };
        const buf = require('fs').readFileSync(arg.slice('--carta-panasonic='.length));
        if (buf.subarray(0, 4).toString() !== '%PDF') throw new Error('La carta no es un PDF');
        const subida = await drive.saveFileToFolder(carpeta, CARTA_PANASONIC, 'application/pdf', buf);
        if (!subida) throw new Error('No se pudo subir la carta a Drive');
        return { link: subida.link, nueva: true };
    }
    if (!id) return null;
    const meta = await drive.getFileMetadata(id);
    return { link: meta?.webViewLink || `https://drive.google.com/file/d/${id}/view`, nueva: false };
}

const norm = (s) => String(s || '').toUpperCase().replace(/[\s\-_.]/g, '');

(async () => {
    const sb = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY);
    const ids = ENTRADAS.map((e) => e.id);
    const { data, error } = await sb.from('aerotermia').select('*').in('id', ids);
    if (error) { console.error('No se puede leer el catálogo:', error.message); process.exit(1); }
    if (data.length && !('inercia_min_litros' in data[0])) {
        console.error('Faltan las columnas de inercia: aplica antes scripts/aerotermia_inercia.sql.');
        if (ESCRIBIR) process.exit(1);
    }
    const porId = Object.fromEntries(data.map((r) => [r.id, r]));
    const carta = await enlaceCartaPanasonic();
    console.log(carta ? `Carta Panasonic: ${carta.nueva ? 'SE SUBE a' : 'ya está en'} la carpeta del catálogo (${CARTA_PANASONIC}).` : `✗ Carta Panasonic: no está en la carpeta del catálogo; pásala con --carta-panasonic=<ruta>.`);
    let cambios = 0, malos = 0;
    for (const { id, casa, ...entrada } of ENTRADAS) {
        const valores = { ...entrada };
        if (valores.inercia_carta === '@CARTA_PANASONIC') {
            if (!carta) { console.log(`✗ ${id}: sin la carta de Panasonic — no se toca`); malos++; continue; }
            valores.inercia_carta = carta.link;
        }
        const fila = porId[id];
        const nombre = fila ? [fila.marca, fila.modelo_comercial || fila.modelo_conjunto].filter(Boolean).join(' ') : '—';
        if (!fila) { console.log(`✗ ${id}: no está en el catálogo`); malos++; continue; }
        const texto = norm([fila.modelo_comercial, fila.modelo_conjunto, fila.modelo_ud_exterior, fila.modelo_ud_interior].join(' '));
        if (!texto.includes(norm(casa))) { console.log(`✗ ${id} (${nombre}): no casa con «${casa}» — no se toca`); malos++; continue; }
        // La nota de Panasonic no vale para los Big Aquarea (20-30 kW).
        if (valores.inercia_fuente_documento === PANASONIC_KLMN.inercia_fuente_documento && Number(fila.potencia_calefaccion) >= 20) {
            console.log(`✗ ${id} (${nombre}): ${fila.potencia_calefaccion} kW — Big Aquarea, la nota no aplica`); malos++; continue;
        }
        const nuevo = { ...valores, inercia_comprobado_por: COMPROBADO_POR, inercia_comprobado_at: new Date().toISOString() };
        const dif = Object.entries(valores).filter(([k, v]) => String(fila[k] ?? '') !== String(v ?? ''));
        console.log(`${dif.length ? '→' : '='} ${id} ${nombre}: mínimo ${valores.inercia_min_litros} L${valores.inercia_exige_deposito ? ' · EXIGE depósito' : ''} · ${valores.inercia_fuente_documento}, ${valores.inercia_fuente_pagina}`);
        if (!dif.length) continue;
        cambios++;
        if (ESCRIBIR) {
            const { error: e } = await sb.from('aerotermia').update(nuevo).eq('id', id);
            if (e) { console.log(`   ✗ no se ha escrito: ${e.message}`); malos++; }
        }
    }
    console.log(`\n${cambios} modelo(s) con cambios${malos ? `, ${malos} con problemas` : ''}. ${ESCRIBIR ? 'ESCRITO.' : 'EN SECO: pásale --escribir.'}`);
    process.exitCode = malos ? 1 : 0;
})();
