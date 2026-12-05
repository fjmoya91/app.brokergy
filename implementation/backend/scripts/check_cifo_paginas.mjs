/**
 * Ninguna página del CIFO puede desbordar su hoja.
 *
 * En el VISOR no se nota: `.doc-page` es `min-height: 1123px` sin tope, así que
 * la caja crece y todo se ve. En el PDF la hoja son 297mm fijos, el pie va
 * `position:absolute; bottom:10mm` y `page-break-after:always` corta por el
 * borde — lo que sobra se parte a mitad de fila y el pie se imprime en la hoja
 * equivocada. Medido en 26RES060_146 (3 bombas en cascada): la página 2 pedía
 * más de lo que cabe y el listado "DONDE" salía cortado por el punto 7.
 *
 * Lo que engorda la página 2 es la CASCADA: una fila más ("Nº de equipos
 * instalados") y, sobre todo, los nº de serie, que se listan TODOS uno por
 * línea ("Ud. 1: …") en calefacción y otra vez en ACS.
 *
 *   node scripts/check_cifo_paginas.mjs
 *
 * No necesita red: las tipografías del documento (Instrument Sans) se sirven
 * desde `frontend/public/fonts` interceptando las peticiones. Con la de
 * respaldo el documento mediría de menos y daría por bueno algo que en
 * producción se corta.
 */
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import puppeteer from 'puppeteer';
import { deriveCifoData, buildCifoHtml } from '../../frontend/src/features/expedientes/logic/cifoDoc.js';
import { ACLARACION_MAX } from '../../frontend/src/features/expedientes/logic/hitosActuacion.js';
import { calcularFmExpediente } from '../../frontend/src/features/expedientes/logic/fmExpediente.js';
import { esNumeroFm } from '../../frontend/src/features/expedientes/logic/viaFm.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, '../../frontend/public');
const APP_URL = 'https://app.brokergy.es';

// Una aclaración del largo MÁXIMO que admite el popup, con palabras largas para
// que parta línea donde peor le venga.
const ACLARACION_LARGA = ('La factura nº FV-2026/000412-A, de fecha 02/04/2026, corresponde a la entrega de material '
    + 'y no supone el inicio de la ejecución de la actuación. La ejecución de la actuación se inicia el 04/05/2026, '
    + 'con posterioridad a la visita del técnico certificador (20/04/2026) y a la firma del certificado de eficiencia '
    + 'energética inicial (22/04/2026). El equipo quedó almacenado por el instalador hasta el comienzo de los trabajos, '
    + 'sin montaje alguno en la vivienda antes de esa fecha, y así consta en el albarán de entrega correspondiente.').slice(0, ACLARACION_MAX);

const SERIE = ['340G501550428080100004', '340G501550428110100043', '340H555110531030100009',
    '340H555110531030100011', '340H555110531030100012'];

/** Bloque de aerotermia con N unidades en cascada. */
const aero = (n, scop = 6.63) => ({
    aerotermia_db_id: 1, marca: 'SIME', modelo: 'SHP MPRO 012',
    modelo_ud_exterior: 'SHP MPRO 012', numero_serie: SERIE[0],
    scop, scop_propio: scop, metodo_scop: 'ficha', potencia: 12,
    equipos_extra: Array.from({ length: n - 1 }, (_, i) => ({
        aerotermia_db_id: 1, marca: 'SIME', modelo: 'SHP MPRO 012',
        modelo_ud_exterior: 'SHP MPRO 012', numero_serie: SERIE[i + 1],
        scop, potencia: 12,
    })),
});

// Vía FM (RES060FM): el mínimo de agua del fabricante, del CATÁLOGO, con su fuente
// (logic/inerciaFm.js). El 1 es el SIME real; el 2, la cita más larga que tenemos
// (Daikin EBVX), con su URL entera, para medir la hoja con dos citas.
const INERCIA_CAT = {
    1: { id: 1, modelo_comercial: 'SHP M PRO 012', inercia_min_litros: 40, inercia_min_cascada_litros: 40, inercia_exige_deposito: false,
         inercia_fuente_documento: 'SIME, manual de instalación SHP M PRO, cód. 6332386, rev. R3', inercia_fuente_pagina: '§9.3.2, pág. 166',
         inercia_fuente_cita: 'Compruebe que el volumen de agua total de la instalación, excluyendo el volumen de agua interno de la unidad, sea de al menos 40 L',
         inercia_fuente_url: 'https://www.sime.it/en/shp-m-pro-2' },
    2: { id: 2, modelo_comercial: 'ERLA16D2V37 + EBVX16S23DJ6V', inercia_min_litros: 20, inercia_exige_deposito: false,
         inercia_fuente_documento: 'Daikin, manual de instalación EBVH/X11+16S18+23D, 4P643599-1C (2022.08)', inercia_fuente_pagina: '§5.3.1, pág. 15',
         inercia_fuente_cita: 'Compruebe que el volumen de agua total en la instalación, EXCLUYENDO el volumen de agua interno de la unidad interior, sea superior al volumen de agua mínimo: Refrigeración 20 l · Calefacción 20 l',
         inercia_fuente_url: 'https://www.daikin.es/content/dam/document-library/installation-manuals/heat/air-to-water-heat-pump-low-temperature/ebvh-d6v/EBVH-D6V.EBVH-D9W.EBVX-D6V.EBVX-D9W_Installation%20manual_4PES643599-1C_Spanish.pdf' },
    // Panasonic (01/12/2026): no fija mínimo (0) y su CARTA va anexa siempre (con o sin depósito).
    3: { id: 3, marca: 'PANASONIC', modelo_comercial: 'Aquarea High Performance Serie M R290', inercia_min_litros: 0, inercia_exige_deposito: false,
         inercia_fuente_documento: 'Panasonic España (sucursal de Panasonic Marketing Europe GmbH), nota informativa «Exención de instalación de depósito de inercia en bombas de calor aire-agua AQUAREA Generaciones K, L, M y N», de 01/12/2026',
         inercia_fuente_pagina: 'pág. 1 (no aplica a los Big Aquarea de la serie M)',
         inercia_fuente_cita: 'Panasonic declara que NO es condición necesaria para cumplir con los requisitos exigidos por Panasonic como empresa fabricante, la instalación de ninguno de los siguientes elementos externos en una instalación de bomba de calor AQUAREA generaciones K, L, M* y N: Depósito de agua de inercia que aporte un volumen de agua adicional. Depósito de agua que actúe como separador hidráulico. Una o varias bombas que impulsen circuitos secundarios.',
         inercia_fuente_url: null, inercia_carta: 'https://drive.google.com/file/d/CARTA/view' },
};

const base = (numero_expediente = '26RES060_146') => ({
    numero_expediente,
    clientes: {
        nombre_razon_social: 'MARÍA DE LOS DESAMPARADOS', apellidos: 'FERNÁNDEZ-GUTIÉRREZ DE LA HOZ',
        dni: '05123456X', direccion: 'CALLE DE LA VIRGEN DE LA CANDELARIA, 128, 3º IZQ',
        codigo_postal: '13700', municipio: 'Villanueva de los Infantes', provincia: 'Ciudad Real',
        tlf: '623926179',
    },
    prescriptores: {
        razon_social: 'INSTALACIONES DEL CAMPO DE CALATRAVA S.L.', cif: 'B13123123',
        direccion: 'POLÍGONO INDUSTRIAL LA VEGA, PARCELA 27', codigo_postal: '13700',
        municipio: 'Villanueva de los Infantes', provincia: 'Ciudad Real',
        nombre_responsable: 'FRANCISCO JAVIER', apellidos_responsable: 'MOYA LÓPEZ',
        nif_responsable: '12345678X',
    },
    instalacion: {
        coord_x: '512345.67', coord_y: '4321098.76', ref_catastral: '1234567VK1213S0001AB',
        municipio: 'Villanueva de los Infantes', provincia: 'Ciudad Real', ccaa: 'Castilla-La Mancha',
        caldera_antigua_cal: {
            marca: 'THERMITAL', modelo: 'SUPER EFFE 29 VS + ACUMULADRO SUPERE 170 (X2)',
            numero_serie: '00007256490 ; 00242280845', rendimiento_id: 'gas_post98_auto',
        },
        caldera_antigua_acs: {
            marca: 'THERMITAL', modelo: 'SUPER EFFE 29 VS + ACUMULADRO SUPERE 170 (X2)',
            numero_serie: '00232698878 ; 00232698876',
        },
        tipo_emisor: 'radiadores_convencionales',
        aerotermia_cal: aero(1),
        misma_aerotermia_acs: false,
        aerotermia_acs: { aerotermia_db_id: 445, marca: 'SIME', modelo: 'ECOMAXI VB 300',
            numero_serie: '26030000261032001003000047', scop: 3.72, metodo_scop: 'ficha' },
    },
    cee: {
        cee_inicial: { demandaCalefaccion: 212.85, superficieHabitable: 815, demandaACS: 5.89 },
        cee_final: { demandaCalefaccion: 212.85, superficieHabitable: 815, demandaACS: 5.89 },
        num_rooms: 4,
    },
    // Los HITOS en su peor caso: primera factura marcada como entrega de material,
    // los dos CEE con visita y firma, y una aclaración del largo máximo que admite
    // el popup (ACLARACION_MAX). Van en la hoja de la instalación, que es la que
    // engorda la cascada, así que se miden con TODOS los casos a la vez.
    documentacion: {
        fecha_inicio_cifo: '2026-05-04', fecha_fin_cifo: '2026-06-18',
        fecha_pruebas_cert_instalacion: '2026-06-18',
        facturas: [
            // Después del 22/03/2026: desde el 16/11 la de material ABRE la obra (calcCifo)
            // y, antes de esa fecha, los casos FM no se podrían generar (no se medirían).
            { numero_factura: 'FV-2026/000412-A', fecha_factura: '2026-04-02', motivo_no_inicio: 'MATERIAL' },
            { numero_factura: 'F-2026/0413', fecha_factura: '2026-05-04' },
        ],
        fecha_visita_cee_inicial: '2026-04-20', fecha_firma_cee_inicial: '2026-04-22',
        fecha_visita_cee_final: '2026-06-25', fecha_firma_cee_final: '2026-06-28',
        hitos_actuacion: { aclaracion: ACLARACION_LARGA },
    },
    oportunidades: { datos_calculo: { zona: 'D3', inputs: { caePriceClient: 95 } } },
});

/** Cascada de N unidades en calefacción (y opcionalmente el mismo equipo para ACS). */
const cascada = (n, { mismaAcs = false } = {}) => {
    const e = base();
    e.instalacion.aerotermia_cal = aero(n);
    e.instalacion.misma_aerotermia_acs = mismaAcs;
    return e;
};

/**
 * El instalador que factura no está habilitado en Industria y firma otra por él:
 * la hoja 1 imprime entonces las DOS empresas (tabla + nota de responsabilidad)
 * en vez del bloque de una sola. Es lo que más engorda esa hoja, así que se mide
 * con la razón social y el domicilio más largos que hemos visto.
 *
 * ⚠️ El peor caso vive en la EJECUTORA, no en la habilitada: desde que la tabla
 * preside el apartado con quien ejecuta y factura, son su razón social y su
 * domicilio los que ocupan tres filas, y la habilitada baja a una sola línea. El
 * nombre largo va por tanto en `prescriptores`, y la línea del técnico se mide
 * con nombre largo + nº de empresa + carné personal, que es el renglón más
 * cargado que puede salir.
 */
const conDelegacion = (e, { largos = false } = {}) => {
    e.prescriptores = { ...e.prescriptores, id_empresa: 'aaaa-1111', tiene_carnet_rite: false,
        ...(largos ? {
            razon_social: 'MONTAJES E INSTALACIONES TÉRMICAS DEL GUADIANA SOCIEDAD LIMITADA UNIPERSONAL',
            cif: 'B45998877',
            direccion: 'CALLE DE LA INDUSTRIA Y EL COMERCIO, 118, POLÍGONO SANTA MARÍA DE BENQUERENCIA',
            codigo_postal: '45007', municipio: 'Toledo', provincia: 'Toledo',
        } : {}) };
    e.prescriptores_firmante = largos ? {
        id_empresa: 'bbbb-2222', tiene_carnet_rite: true,
        razon_social: 'INSTALACIONES Y MANTENIMIENTOS DEL GUADALQUIVIR, SOCIEDAD LIMITADA',
        cif: 'B45998877', numero_carnet_rite: '08-B-D20-46001724',
        direccion: 'CALLE DE LA INDUSTRIA Y EL COMERCIO, 118, POLÍGONO SANTA MARÍA DE BENQUERENCIA',
        codigo_postal: '45007', municipio: 'Toledo', provincia: 'Toledo',
        nombre_responsable: 'FRANCISCO JAVIER', apellidos_responsable: 'MOYA LÓPEZ DE LA TORRE',
        nif_responsable: '12345678X',
        // El técnico con carné propio es lo que alarga la fila de la habilitada:
        // nombre + nº de empresa + nº de carné en un solo renglón.
        tecnico_firmante_distinto: true,
        tecnico_firmante_nombre: 'JOSÉ ANTONIO', tecnico_firmante_apellidos: 'CARRASCOSA VELASCO DE LA FUENTE',
        tecnico_firmante_dni: '05636766H', tecnico_firmante_carnet_rite: '130300945',
    } : {
        id_empresa: 'bbbb-2222', tiene_carnet_rite: true,
        razon_social: 'OSCAR REDONDO MARTIN', cif: '52977772D',
        numero_carnet_rite: '08-B-D20-46001724', provincia: 'Toledo',
    };
    return e;
};

/**
 * Una "foto" de placa para MEDIR. Lo único que importa de ella es su RELACIÓN DE
 * ASPECTO: el recuadro del Anexo VI es un flex y crece hasta lo que mida la foto
 * a 208 px de ancho, y la página del anexo la imprime acotada por altura. Un SVG
 * evita meter un binario en el repo y se comporta igual que un JPEG.
 */
const placa = (w, h, recorte = null) => ({
    ...(recorte ? { recorte: { ...recorte, ar: w / h } } : {}),
    aplica: true,
    elegida: { driveId: 'fake', name: `${'26RES060_1'} - FOTO_UNIDAD_EXTERIOR_PLACA.jpg` },
    candidatas: [],
    src: 'data:image/svg+xml;base64,' + Buffer.from(
        `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="100%" height="100%" fill="#ddd"/></svg>`
    ).toString('base64'),
});

/** El SCOP_dhw justificado por el Anexo VI (COP · F_c), que es el caso con placa. */
const anexoVi = (e) => {
    e.instalacion.misma_aerotermia_acs = false;
    e.instalacion.aerotermia_acs = { ...(e.instalacion.aerotermia_acs || {}), metodo_scop: 'independiente', scop: 3.34 };
    return e;
};

/**
 * Un expediente de la vía FM que el CIFO DEJA generar (sin bloqueos): factura
 * posterior al 22/03/2026, ACS con la bomba, caldera con su fila del Anexo II,
 * provincia y año (para el tope de unifamiliar) y la inercia de la RES060_FM.
 */
function fmCaso(e, numero, { vulnerable = false } = {}) {
    e.numero_expediente = numero;
    e.oportunidades = { datos_calculo: { zona: 'D3', inputs: { caePriceClient: 95, provincia: '13', anio: 1975, tipo: 'unifamiliar' } } };
    e.instalacion.inercia_modo = 'sin_deposito';
    e.instalacion.inercia_litros = 400;
    e.instalacion.misma_aerotermia_acs = false;
    e.instalacion.aerotermia_acs = { ...e.instalacion.aerotermia_acs, aerotermia_db_id: 445, metodo_scop: 'ficha' };
    e.documentacion = { ...e.documentacion, via_fm: { vulnerable } };
    return e;
}

/** Los textos más largos de la hoja 1 (cliente e instalador). */
function textosLargos(e) {
    e.clientes = { ...e.clientes,
        nombre_razon_social: 'COMUNIDAD DE PROPIETARIOS EDIFICIO RESIDENCIAL LOS OLIVOS DE LA VEGA',
        apellidos: '', direccion: 'AVENIDA DE LA CONSTITUCIÓN ESPAÑOLA DE 1978, 142, PORTAL 3, 4º B',
        email: 'administracion.fincas.losolivosdelavega@correoelectronicomuylargo.es' };
    e.prescriptores = {
        razon_social: 'INSTALACIONES Y MANTENIMIENTOS ELECTROMECÁNICOS DEL CAMPO DE CALATRAVA S.L.U.',
        cif: 'B13123123', direccion: 'POLÍGONO INDUSTRIAL LA VEGA, CALLE DE LOS ARTESANOS PARCELA 27, NAVE 4',
        codigo_postal: '13700', municipio: 'Villanueva de los Infantes del Campo', provincia: 'Ciudad Real',
        nombre_responsable: 'FRANCISCO JAVIER', apellidos_responsable: 'MOYA LÓPEZ DE LA TORRE',
        nif_responsable: '12345678X' };
    return e;
}

/** RES093_FM: hibridación en paralelo con N bombas, por demanda o por caldera. */
function hibFm(n, metodo, opts = {}) {
    const e = fmCaso(cascada(n), '26RES093FM_1', opts);
    e.instalacion.hibridacion = true;
    e.instalacion.hibridacion_metodo = metodo;
    e.instalacion.potencia_bomba = 12 * n;
    if (metodo === 'caldera') e.instalacion.potencia_caldera = 24 * n;
    // Una vivienda (no 815 m²): con la demanda del fixture la cobertura sale en mitad de la tabla.
    e.cee.cee_inicial = { demandaCalefaccion: 140, superficieHabitable: 180, demandaACS: 5.89 };
    e.cee.cee_final = { demandaCalefaccion: 140, superficieHabitable: 180, demandaACS: 5.89 };
    return e;
}

const casos = [
    ['RES060 · 1 equipo (caso normal)', cascada(1)],
    ['RES060 · 2 en cascada', cascada(2)],
    ['RES060 · 3 en cascada (26RES060_146)', cascada(3)],
    ['RES060 · 3 en cascada · mismo eq. ACS', cascada(3, { mismaAcs: true })],
    ['RES060 · 4 en cascada', cascada(4)],
    ['RES060 · 5 en cascada', cascada(5)],
    ['RES060 · sin ACS', (() => { const e = cascada(3); e.instalacion.cambio_acs = false; return e; })()],
    // Interacumulador EXISTENTE sin placa legible (26RES060_253, 30/11/2026): la fila
    // «Tipo de equipo» pasa a «Interacumulador existente» y las de modelo y serie a
    // «NO LEGIBLE», más largas que la raya. Con la cascada de 5 en calefacción.
    ['RES060 · interacumulador existente sin placa · 5 en cascada · 2 empresas', (() => {
        const e = conDelegacion(cascada(5), { largos: true });
        e.instalacion.misma_aerotermia_acs = false;
        e.instalacion.aerotermia_acs = { tipo_equipo_nuevo: 'ACUMULADOR', es_acumulador: true, acumulador_existente: true,
            metodo_scop: 'independiente', scop: 3.28, marca: 'ARISTON', modelo: '', numero_serie: '' };
        return e;
    })()],
    // Los dos modos de D_ACS que llevan DOS tablas en el Anexo I (`acsDemandHeavy`).
    // Sin ellos, la hoja del Anexo I solo se medía con el párrafo corto del modo
    // 'xml' y nadie sabía cuánta holgura le queda a la que de verdad va cargada.
    ['RES060 · D_ACS por dormitorios (CTE) · 5 en cascada', (() => {
        const e = cascada(5); e.cee.acs_method = 'cte'; e.cee.num_rooms = 4; return e;
    })()],
    ['RES060 · D_ACS por litros/día del CEE · 5 en cascada', (() => {
        const e = cascada(5); e.cee.acs_method = 'litros'; e.cee.dacs_litros_dia = 120; return e;
    })()],
    ['RES060 · D_ACS por litros/día · 2 empresas', (() => {
        const e = cascada(3); e.cee.acs_method = 'litros'; e.cee.dacs_litros_dia = 1200;
        return conDelegacion(e, { largos: true });
    })()],
    // ACS existente con su PROPIO rendimiento (termo eléctrico, η_ACS 1,00 — CAE-1991,
    // 26RES060_168): columna «η_i · η_ACS», fila del «Donde» de dos líneas y el
    // párrafo de η_ACS en la hoja del Anexo I, que es la que va justa.
    ...[['litros', 120], ['cte', null]].map(([metodo, litros]) => [
        `RES060 · ACS existente termo eléctrico · D_ACS ${metodo} · 5 en cascada`, (() => {
            const e = cascada(5); e.cee.acs_method = metodo; if (litros) e.cee.dacs_litros_dia = litros;
            e.instalacion.misma_caldera_acs = false;
            e.instalacion.caldera_antigua_acs = { marca: '', modelo: 'TERMO ACS (EFECTO JOULE, SEGÚN CEE INICIAL)', numero_serie: '', rendimiento_id: 'electric' };
            return e;
        })()]),
    // Vía FM (RES060_FM): hoja propia con el certificado de inercia (doc. 3.c).
    // El peor caso es la cascada de 5 (rótulo de la potencia más largo) con el
    // mínimo del fabricante, que añade una fila.
    ['RES060_FM · inercia · 1 equipo', fmCaso(cascada(1), '26RES060FM_1')],
    ['RES060_FM · inercia · 5 en cascada · con depósito · 2 empresas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.instalacion.inercia_modo = 'deposito';
        e.instalacion.inercia_litros = 1250; e.instalacion.inercia_deposito_litros = 1000;
        return conDelegacion(e, { largos: true });
    })()],
    // El peor caso de la hoja de declaraciones: zona D (sistema de seguridad), sin
    // depósito, cascada con DOS modelos distintos → dos citas del fabricante, la
    // larga con su URL entera (ids 1 y 2 de INERCIA_CAT).
    ['RES060_FM · inercia · zona D · cascada de 2 modelos · 2 citas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.instalacion.aerotermia_cal.equipos_extra[3].aerotermia_db_id = 2;
        return conDelegacion(e, { largos: true });
    })()],
    // Panasonic sin depósito (01/12/2026): sin mínimo, con la cita de su carta (la
    // más larga) y la carta anexa; zona D y textos largos, el peor caso de la hoja.
    ['RES060_FM · inercia · Panasonic sin mínimo · carta anexa · zona D', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.aerotermia_cal.aerotermia_db_id = 3;
        return conDelegacion(e, { largos: true });
    })()],
    // La caldera que SE QUEDA en preinstalación (doc. 3.b, 05/12/2026): un párrafo
    // más en la hoja de declaraciones. Encima del peor caso de arriba (zona D, dos
    // citas, textos largos) y del de la carta de Panasonic.
    ['RES060_FM · caldera en preinstalación (3.b) · zona D · 2 citas · 2 empresas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.instalacion.aerotermia_cal.equipos_extra[3].aerotermia_db_id = 2;
        e.documentacion.via_fm.caldera_retirada = false;
        return conDelegacion(e, { largos: true });
    })()],
    ['RES060_FM · caldera en preinstalación (3.b) · Panasonic sin mínimo · carta · zona D', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.aerotermia_cal.aerotermia_db_id = 3;
        e.documentacion.via_fm.caldera_retirada = false;
        return conDelegacion(e, { largos: true });
    })()],
    ['RES060_FM · inercia · Panasonic con depósito · carta anexa', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.aerotermia_cal.aerotermia_db_id = 3;
        e.instalacion.inercia_modo = 'deposito'; e.instalacion.inercia_deposito_litros = 100;
        return e;
    })()],
    // El DESGLOSE del volumen de agua (05/12/2026): una fila más en la caja, con el
    // texto más largo posible (los cuatro componentes + el depósito, dos líneas).
    // Encima del peor caso de la hoja (3.b, zona D, dos citas, textos largos).
    ['RES060_FM · desglose completo + depósito · 3.b · zona D · 2 citas · 2 empresas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.instalacion.aerotermia_cal.equipos_extra[3].aerotermia_db_id = 2;
        e.documentacion.via_fm.caldera_retirada = false;
        Object.assign(e.instalacion, {
            inercia_modo: 'deposito', inercia_deposito_litros: 1000,
            inercia_radiadores_litros: 184.5, inercia_radiadores_ud: 112,
            inercia_suelo_litros: 1120, inercia_suelo_m2: 1095,
            inercia_tuberias_litros: 115, inercia_unidad_litros: 55,
            inercia_litros: 2474.5,
        });
        return conDelegacion(e, { largos: true });
    })()],
    ['RES060_FM · desglose sin total tecleado · Panasonic · carta · 3.b · zona D', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.aerotermia_cal.aerotermia_db_id = 3;
        e.documentacion.via_fm.caldera_retirada = false;
        Object.assign(e.instalacion, {
            inercia_radiadores_litros: 84, inercia_radiadores_ud: 12,
            inercia_tuberias_litros: 15, inercia_litros: null,
        });
        return conDelegacion(e, { largos: true });
    })()],
    // Sin litros ni caso (05/12/2026, Fran: «no quiero que sea un lastre… se justifica y
    // punto y lo firma el instalador»): el CIFO certifica que el volumen es igual o superior
    // al mínimo del fabricante. Con 3.b, zona D, dos citas y textos largos.
    ['RES060_FM · inercia sin litros ni caso · 3.b · zona D · 2 citas · 2 empresas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.instalacion.aerotermia_cal.equipos_extra[3].aerotermia_db_id = 2;
        e.documentacion.via_fm.caldera_retirada = false;
        e.instalacion.inercia_modo = null; e.instalacion.inercia_litros = null;
        return conDelegacion(e, { largos: true });
    })()],
    ['RES060_FM · inercia sin litros · Panasonic · carta · 3.b · zona D', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.aerotermia_cal.aerotermia_db_id = 3;
        e.documentacion.via_fm.caldera_retirada = false;
        e.instalacion.inercia_modo = null; e.instalacion.inercia_litros = null;
        return conDelegacion(e, { largos: true });
    })()],
    ['RES060_FM · depósito sin su capacidad · sin litros', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.instalacion.inercia_modo = 'deposito'; e.instalacion.inercia_litros = null;
        return e;
    })()],
    // Zona C: sin resistencias, la declaración del boletín de BT va en su PROPIO bloque
    // (en D y E comparte el de las resistencias). Encima del peor caso de la hoja.
    ['RES060_FM · zona C · BT en bloque propio · desglose + depósito · 3.b · 2 citas · 2 empresas', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.oportunidades.datos_calculo.zona = 'C3';
        e.instalacion.aerotermia_cal.equipos_extra[3].aerotermia_db_id = 2;
        e.documentacion.via_fm.caldera_retirada = false;
        Object.assign(e.instalacion, {
            inercia_modo: 'deposito', inercia_deposito_litros: 1000,
            inercia_radiadores_litros: 184.5, inercia_radiadores_ud: 112,
            inercia_suelo_litros: 1120, inercia_suelo_m2: 1095,
            inercia_tuberias_litros: 115, inercia_unidad_litros: 55,
            inercia_litros: 2474.5,
        });
        return conDelegacion(e, { largos: true });
    })()],
    // Con el boletín de BT pedido (`via_fm.bt_aplica`): el CIFO no declara el doc. 9.
    ['RES060_FM · con boletín de BT (sin declaración)', (() => {
        const e = fmCaso(cascada(1), '26RES060FM_1');
        e.documentacion.via_fm.bt_aplica = true;
        return e;
    })()],
    // ── Vía FM: el CIFO como SU ficha (RES060_FM / RES093_FM, -S) ─────────────
    // La cifra la da `fmExpediente.js` (la de la pestaña Económico). Lo que cambia
    // de hoja: el título largo de la ficha FM en la hoja 1 (el de la RES093_FM-S es
    // el más largo del catálogo), la fórmula con su sustitución en la hoja de las
    // variables, el Anexo I con el tope del Anexo IV y el f_M, y la página del C_b.
    ['RES060_FM · unifamiliar · 1 equipo', fmCaso(cascada(1), '26RES060FM_1')],
    ['RES060_FM · zona D · CEE final G · 5 en cascada', (() => {
        const e = fmCaso(cascada(5), '26RES060FM_1');
        e.cee.cee_final = { ...e.cee.cee_final, emisionesLetra: 'G', epnrLetra: 'G' };
        return e;
    })()],
    ['RES060_FM · piso · Anexo I + placa · 5 cascada · 2 empresas', (() => {
        const e = conDelegacion(anexoVi(fmCaso(cascada(5), '26RES060FM_1')), { largos: true });
        e.oportunidades.datos_calculo.inputs.tipo = 'piso';
        return e;
    })(), { placaAcs: placa(1080, 1920) }],
    ['RES060_FM-S · textos largos · 2 empresas', conDelegacion(textosLargos(fmCaso(cascada(1), '26RES060FM_1', { vulnerable: true })), { largos: true })],
    // Vía FM con el ACS existente en un termo eléctrico (η_ACS 1,00, 11/11/2026): la
    // columna «η_i · η_ACS», la fila del «Donde» más larga, la fórmula con su η en el
    // término del ACS y el párrafo de η_ACS.
    ...[['RES060_FM · ACS existente termo eléctrico · 5 en cascada', fmCaso(cascada(5), '26RES060FM_1')],
        ['RES060_FM-S · ACS existente termo eléctrico · textos largos · 2 empresas', conDelegacion(textosLargos(fmCaso(cascada(1), '26RES060FM_1', { vulnerable: true })), { largos: true })],
    ].map(([nombre, e]) => {
        e.instalacion.misma_caldera_acs = false;
        e.instalacion.caldera_antigua_acs = { marca: '', modelo: 'TERMO ACS (EFECTO JOULE, SEGÚN CEE INICIAL)', numero_serie: '', rendimiento_id: 'electric' };
        return [nombre, e];
    }),
    ['RES093_FM · hibridación por demanda · 1 equipo', hibFm(1, 'demanda')],
    ['RES093_FM · hibridación por demanda · 5 en cascada', hibFm(5, 'demanda')],
    ['RES093_FM · hibridación por caldera · 5 en cascada', hibFm(5, 'caldera')],
    ['RES093_FM · SCOP por EPREL + ACS en conjunto · 5 cascada', (() => {
        const e = hibFm(5, 'demanda');
        e.instalacion.aerotermia_cal.metodo_scop = 'eprel';
        e.instalacion.aerotermia_acs = { ...e.instalacion.aerotermia_acs, metodo_scop: 'conjunto', scop: 3.48 };
        return e;
    })()],
    ['RES093_FM-S · textos largos · 5 cascada · 2 empresas (peor hoja 1)', conDelegacion(textosLargos(hibFm(5, 'demanda', { vulnerable: true })), { largos: true })],
    ['RES093 · 1 equipo', (() => { const e = base('26RES093_9'); return e; })()],
    ['RES093 · 3 en cascada', (() => {
        const e = base('26RES093_9'); e.instalacion.aerotermia_cal = aero(3); return e;
    })()],
    // La hoja 1 no la engorda la cascada, sino el TEXTO LIBRE: razón social y
    // domicilio del instalador, nombre y domicilio del cliente, y el nombre
    // oficial de la ficha (el de RES093 ocupa una línea más que el de RES060).
    // Cada línea que envuelve son ~17px, así que se mide con los más largos que
    // hemos visto, no con un caso de laboratorio.
    ['RES093 · textos largos (peor caso hoja 1)', (() => {
        const e = base('26RES093_9');
        e.clientes = { ...e.clientes,
            nombre_razon_social: 'COMUNIDAD DE PROPIETARIOS EDIFICIO RESIDENCIAL LOS OLIVOS DE LA VEGA',
            apellidos: '', direccion: 'AVENIDA DE LA CONSTITUCIÓN ESPAÑOLA DE 1978, 142, PORTAL 3, 4º B',
            email: 'administracion.fincas.losolivosdelavega@correoelectronicomuylargo.es' };
        // Las claves son las que lee `empresaInstaladora` + el bloque emp* de
        // deriveCifoData: `razon_social`, no `nombre_empresa`.
        e.prescriptores = {
            razon_social: 'INSTALACIONES Y MANTENIMIENTOS ELECTROMECÁNICOS DEL CAMPO DE CALATRAVA S.L.U.',
            cif: 'B13123123', direccion: 'POLÍGONO INDUSTRIAL LA VEGA, CALLE DE LOS ARTESANOS PARCELA 27, NAVE 4',
            codigo_postal: '13700', municipio: 'Villanueva de los Infantes del Campo', provincia: 'Ciudad Real',
            nombre_responsable: 'FRANCISCO JAVIER', apellidos_responsable: 'MOYA LÓPEZ DE LA TORRE',
            nif_responsable: '12345678X' };
        return e;
    })()],
    // ── HITOS en la hoja de la instalación (un solo equipo) ──────────────────
    // Sin cascada, los hitos con su aclaración van en esa hoja. Se miden aquí las
    // dos notas que la engordan con UN equipo —el termo fuera de alcance y la
    // calefacción fuera de alcance del terciario—, las dos con las dos empresas
    // de nombre largo, que es lo que más ocupa.
    ['RES060 · 1 equipo · termo fuera · 2 empresas', (() => {
        const e = cascada(1);
        e.instalacion.misma_aerotermia_acs = false;
        e.instalacion.aerotermia_acs = { tipo_equipo_nuevo: 'termo_electrico', marca: 'THERMOR', modelo: 'DURALIS 150', numero_serie: 'TH-99812761' };
        return conDelegacion(e, { largos: true });
    })()],
    ['TER100 · 1 equipo · sin calefacción · piscina · 2 empresas', (() => {
        const e = base('26TER100_9');
        e.instalacion.cambio_calefaccion = false;
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return conDelegacion(e, { largos: true });
    })()],
    // ── Dos empresas: la que ejecuta y factura + la habilitada que firma ──
    ['RES060 · 2 empresas (26RES080_62)', conDelegacion(cascada(1))],
    ['RES060 · 5 en cascada · 2 empresas', conDelegacion(cascada(5))],
    ['RES093 · textos largos · 2 empresas (peor caso hoja 1)', (() => {
        const e = base('26RES093_9');
        e.clientes = { ...e.clientes,
            nombre_razon_social: 'COMUNIDAD DE PROPIETARIOS EDIFICIO RESIDENCIAL LOS OLIVOS DE LA VEGA',
            apellidos: '', direccion: 'AVENIDA DE LA CONSTITUCIÓN ESPAÑOLA DE 1978, 142, PORTAL 3, 4º B',
            email: 'administracion.fincas.losolivosdelavega@correoelectronicomuylargo.es' };
        e.prescriptores = {
            razon_social: 'INSTALACIONES Y MANTENIMIENTOS ELECTROMECÁNICOS DEL CAMPO DE CALATRAVA S.L.U.',
            cif: 'B13123123', direccion: 'POLÍGONO INDUSTRIAL LA VEGA, CALLE DE LOS ARTESANOS PARCELA 27, NAVE 4',
            codigo_postal: '13700', municipio: 'Villanueva de los Infantes del Campo', provincia: 'Ciudad Real',
            nombre_responsable: 'FRANCISCO JAVIER', apellidos_responsable: 'MOYA LÓPEZ DE LA TORRE',
            nif_responsable: '12345678X' };
        return conDelegacion(e, { largos: true });
    })()],
    ['TER100 · 3 en cascada + piscina', (() => {
        const e = base('26TER100_9');
        e.instalacion.aerotermia_cal = aero(3);
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return e;
    })()],
    // Peor caso de la hoja 2: TER100 con la cascada repetida en ACS (mismo
    // equipo para los dos servicios ⇒ los nº de serie se listan DOS veces) y
    // además la tabla de piscina. Es el techo de lo que puede crecer esa hoja.
    // Peor caso de la hoja 2 CON delegación: ahí va la nota de responsabilidad
    // de las dos empresas, debajo de la cascada repetida en ACS.
    ['TER100 · 5 en cascada · ACS mismo eq. · piscina · 2 empresas', (() => {
        const e = base('26TER100_9');
        e.instalacion.aerotermia_cal = aero(5);
        e.instalacion.misma_aerotermia_acs = true;
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return conDelegacion(e, { largos: true });
    })()],
    ['TER100 · 5 en cascada · ACS mismo eq. · piscina', (() => {
        const e = base('26TER100_9');
        e.instalacion.aerotermia_cal = aero(5);
        e.instalacion.misma_aerotermia_acs = true;
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return e;
    })()],

    // ── TER173 · hibridación en el TERCIARIO ─────────────────────────────────
    // Es la hoja más cargada de todo el documento: lleva el desglose de los tres
    // servicios de la TER100 y, ADEMÁS, dos columnas más en esa tabla (Σ AE y
    // C_b), el párrafo que explica por qué el total no es la suma, la fila del
    // C_b en la tabla de variables y las DOS hojas del apartado 8 (que solo
    // tenía la RES093). Se mide con el peor caso de cada método de cobertura.
    ['TER173 · 3 en cascada + piscina (cobertura por demanda)', (() => {
        const e = base('26TER173_1');
        e.instalacion.aerotermia_cal = aero(3);
        e.instalacion.hibridacion = true;
        e.instalacion.hibridacion_metodo = 'demanda';
        e.instalacion.potencia_bomba = 36;
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return e;
    })()],
    ['TER173 · 5 en cascada · ACS mismo eq. · piscina · 2 empresas (peor caso)', (() => {
        const e = base('26TER173_1');
        e.instalacion.aerotermia_cal = aero(5);
        e.instalacion.misma_aerotermia_acs = true;
        e.instalacion.hibridacion = true;
        e.instalacion.hibridacion_metodo = 'caldera';
        e.instalacion.potencia_bomba = 60;
        e.instalacion.potencia_caldera = 120;
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return conDelegacion(e, { largos: true });
    })()],

    // ── SCOP_dhw por el ANEXO VI, con la PLACA de la unidad exterior ─────────
    // La foto va al lado del cálculo (recuadro a dos columnas) y otra vez a página
    // completa como anexo. Lo que puede desbordar es el recuadro: es un flex y
    // crece hasta lo que mida la foto — una foto de móvil VERTICAL a 208 px de
    // ancho pide 370 px de alto, más que la columna de texto.
    ['RES060 · Anexo VI + placa vertical (móvil)', anexoVi(cascada(5)), { placaAcs: placa(1080, 1920) }],
    ['RES060 · Anexo VI + placa apaisada', anexoVi(cascada(1)), { placaAcs: placa(1920, 1080) }],
    // Con RECORTE la caja la manda el recuadro, no la foto: un recorte estrecho y
    // alto es el que más estira la caja — va acotado, pero se mide.
    ['RES060 · Anexo VI + placa RECORTADA (estrecha y alta)', anexoVi(cascada(5)), { placaAcs: placa(1080, 1920, { x: 20, y: 5, w: 30, h: 85 }) }],
    ['RES060 · Anexo VI + placa RECORTADA (apaisada)', anexoVi(cascada(5)), { placaAcs: placa(1080, 1920, { x: 5, y: 40, w: 90, h: 12 }) }],
    ['RES060 · Anexo VI + placa vertical · 2 empresas', conDelegacion(anexoVi(cascada(5)), { largos: true }), { placaAcs: placa(1080, 1920) }],
    // El MISMO caso sin foto: es lo que dice cuánto de la holgura se lleva la placa
    // y cuánto ya se lo llevaba el bloque del Anexo VI, que nadie medía.
    ['TER100 · Anexo VI SIN placa · piscina · 5 cascada', (() => {
        const e = base('26TER100_9');
        e.instalacion.aerotermia_cal = aero(5);
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return anexoVi(e);
    })()],
    ['TER100 · Anexo VI + placa · piscina · 5 cascada', (() => {
        const e = base('26TER100_9');
        e.instalacion.aerotermia_cal = aero(5);
        e.instalacion.piscina = { activa: true, demanda_kwh: 18000, scop: 4.2,
            equipo: { marca: 'SIME', modelo: 'POOL HP 90', numero_serie: 'PL0099213' } };
        e.cee.acs_method = 'manual'; e.cee.dacs_manual = 48000;
        return anexoVi(e);
    })(), { placaAcs: placa(1080, 1920) }],
];

const results = { savingsKwh: 216754, caeBonus: 20591, caeMaintenanceCost: 0 };

const browser = await puppeteer.launch({ headless: 'new' });
const page = await browser.newPage();
await page.setViewport({ width: 900, height: 1200 });

// Las tipografías y la pegatina de portada salen del repo, no de la red.
await page.setRequestInterception(true);
page.on('request', (req) => {
    const url = req.url();
    if (url.startsWith(APP_URL)) {
        const local = path.join(PUBLIC_DIR, url.slice(APP_URL.length).split('?')[0]);
        if (fs.existsSync(local) && fs.statSync(local).isFile()) {
            // El @font-face es una petición CORS: sin este header el navegador
            // descarta el fichero y cae a la tipografía de respaldo.
            return req.respond({
                status: 200,
                headers: { 'Access-Control-Allow-Origin': '*' },
                body: fs.readFileSync(local),
            });
        }
        return req.respond({ status: 404, body: '' });
    }
    req.continue();
});

let malos = 0;

for (const [nombre, exp, opts = {}] of casos) {
    // Vía FM: la cifra FM, la misma que la pestaña Económico (fmExpediente.js). Un
    // caso FM que no se podría generar (bloqueos) no mide nada: se dice y falla.
    const fmRes = esNumeroFm(exp.numero_expediente) ? calcularFmExpediente({ expediente: exp, hoy: '2026-11-09' }) : null;
    const data = deriveCifoData({ expediente: exp, results: fmRes ? { ...results, res060fc: fmRes, inerciaCatalogo: INERCIA_CAT } : results });
    // La inercia (RES060FM) también para la generación: sin el mínimo acreditado no sale.
    if (data.fm && data.fmInercia?.falta?.length) data.fm.bloqueos = [...(data.fm.bloqueos || []), ...data.fmInercia.falta];
    if (data.fm?.bloqueos?.length) {
        console.log(`❌ ${nombre}: el caso FM no se podría generar —\n     ${data.fm.bloqueos.join('\n     ')}`);
        malos++;
        continue;
    }
    const htmlCifo = buildCifoHtml({ data, appUrl: APP_URL, placaAcs: opts.placaAcs || null });
    // RES060FM: el texto de la inercia usa el CATÁLOGO (mínimo y cita), no lo tecleado,
    // y dice el caso que se ha elegido (logic/inerciaFm.js, 30/11/2026).
    if (data.fmInercia) {
        const fi = data.fmInercia;
        const textoOk = htmlCifo.includes(fi.minTexto) && fi.fuentes.every((f) => htmlCifo.includes(f.cita) && htmlCifo.includes(f.documento))
            && htmlCifo.includes(fi.litrosStr)
            && (fi.modo === 'deposito'
                ? htmlCifo.includes(fi.depositoStr ? `depósito de inercia de ${fi.depositoStr}` : 'lleva un <b>depósito de inercia</b>') && !htmlCifo.includes('no necesita depósito')
                : fi.modo === 'sin_deposito'
                    ? htmlCifo.includes('no necesita depósito de inercia') && htmlCifo.includes('también con todas las válvulas de zona cerradas')
                    // Sin caso elegido (05/12/2026: «se justifica y punto»): el texto genérico, sin afirmar ni negar el depósito.
                    : !htmlCifo.includes('no necesita depósito') && htmlCifo.includes('también con todas las válvulas de zona cerradas'))
            // Sin los litros de la obra (opcionales desde el 05/12/2026), el instalador certifica que alcanza el mínimo.
            && (fi.declarado || fi.sinMinimo || htmlCifo.includes('igual o superior'))
            // La carta del fabricante va anexa SIEMPRE, con depósito o sin él (05/12/2026), y solo si la hay.
            && (fi.cartas.length
                ? htmlCifo.includes('Se adjunta en anexo') && (!fi.sinMinimo || htmlCifo.includes('su carta se adjunta en anexo'))
                : !htmlCifo.includes('Se adjunta en anexo'))
            // Sin mínimo (Panasonic): lo dice y no imprime «0 litros».
            && (!fi.sinMinimo || (htmlCifo.includes('no fija un volumen mínimo') && !/(^|[^\d.,])0 litros/.test(htmlCifo)))
            // El desglose del volumen de agua, si lo hay, se imprime tal cual (05/12/2026).
            && (!fi.desgloseStr || (htmlCifo.includes('Desglose del volumen de agua') && htmlCifo.includes(fi.desgloseStr)));
        if (!textoOk) { console.log(`❌ ${nombre}: la hoja de inercia no dice el caso (${fi.modo}) con el mínimo, la cita del catálogo, la carta y el desglose`); malos++; }
        // Doc. 3.b: la caldera que NO se retira se declara en la misma hoja, y SOLO entonces.
        const queda = exp.documentacion?.via_fm?.caldera_retirada === false;
        const dice3b = htmlCifo.includes('documento 3.b') && htmlCifo.includes('preinstalación, sin hibridar');
        if (queda !== dice3b) { console.log(`❌ ${nombre}: la declaración 3.b (caldera en preinstalación) ${queda ? 'no sale' : 'sale sin que la caldera se quede'}`); malos++; }
        // Doc. 9 (05/12/2026): sin boletín de BT, el instalador lo DECLARA en el CIFO; con `bt_aplica`, no.
        const declaraBt = !!data.fm?.btDeclara;
        const diceBt = htmlCifo.includes('documento 9') && htmlCifo.includes('no es necesario realizar boletín de baja tensión');
        if (declaraBt !== diceBt) { console.log(`❌ ${nombre}: la declaración del boletín de BT (doc. 9) ${declaraBt ? 'no sale' : 'sale con el boletín pedido'}`); malos++; }
    }
    await page.setContent(htmlCifo, { waitUntil: 'load' });
    await page.evaluate(async () => {
        for (const w of [400, 500, 600, 700]) await document.fonts.load(`${w} 12.5px 'Instrument Sans'`);
        await document.fonts.ready;
    });
    if (!await page.evaluate(() => document.fonts.check("12.5px 'Instrument Sans'"))) {
        console.error("⚠️  'Instrument Sans' no ha cargado: la medición no vale. Revisa la conexión.");
        await browser.close();
        process.exit(2);
    }
    // Alto REAL del contenido de cada hoja. NO vale el scrollHeight de
    // `.doc-page`: con `min-height:297mm` una hoja holgada mide siempre la
    // hoja entera, así que no distingue "cabe de sobra" de "va al ras". Se
    // clona el contenido en una caja de la misma anchura pero de alto libre.
    const holguras = await page.evaluate(() => {
        const MM = 96 / 25.4;                 // px por mm a 96 dpi (Puppeteer imprime así)
        const HOJA = Math.round(297 * MM);    // 1123 px
        // La PORTADA (índice 0) se salta: es una caja `overflow:hidden` a
        // sangre con todo posicionado en absoluto, y su scrollHeight no dice
        // nada. Se miden las hojas de contenido.
        return [...document.querySelectorAll('.doc-page')].slice(1).map(p => {
            const clon = p.cloneNode(true);
            Object.assign(clon.style, { position: 'absolute', top: '-20000px', left: '0',
                width: `${p.offsetWidth}px`, minHeight: '0', height: 'auto' });
            // El pie se QUITA: en la hoja real va `position:absolute`, así que no
            // ocupa sitio en el flujo (su hueco lo reserva el padding inferior).
            clon.querySelector('.doc-foot')?.remove();
            document.body.appendChild(clon);
            const alto = clon.getBoundingClientRect().height;   // incluye los paddings
            clon.remove();
            return Math.round(HOJA - alto);
        });
    });
    const mal = holguras.some(h => h < 0);
    if (mal) malos++;
    const detalle = holguras
        .map((h, i) => `p${i + 1}:${h < 0 ? `DESBORDA ${-h}` : `+${h}`}`).join('  ');
    console.log(`${mal ? '❌' : '  '} ${nombre.padEnd(38)} ${detalle}`);
}

await browser.close();
if (malos) { console.error(`\n${malos} caso(s) desbordan la hoja.`); process.exit(1); }
console.log('\nNinguna página desborda.');
