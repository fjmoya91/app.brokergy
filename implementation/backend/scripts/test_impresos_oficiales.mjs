/**
 * test_impresos_oficiales.mjs — el impreso oficial se rellena entero y sin sorpresas.
 * ---------------------------------------------------------------------------
 * Las fichas y el Anexo A se generan rellenando el PDF de formulario del
 * Ministerio. Lo que puede romperse ahí no da error: deja un HUECO. Un nombre de
 * campo mal escrito, una CCAA que no casa con ninguna opción del desplegable, un
 * carácter que la tipografía no sabe escribir — el PDF sale, se firma y se presenta,
 * y el requerimiento llega tres semanas después.
 *
 * Esto comprueba los casos que de verdad se dan y que no salen en un expediente
 * cualquiera: cliente EMPRESA (firma su representante), subvención declarada (las
 * casillas de la declaración responsable), cascada de equipos
 * (varias series en una casilla), ACS fuera de alcance ("no aplica") y las CCAA que
 * la BD escribe distinto del impreso.
 *
 * No toca la base de datos, ni Drive, ni envía nada.
 *
 *   node implementation/backend/scripts/test_impresos_oficiales.mjs
 */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { rellenar, PLANTILLAS } = require('../services/formularioOficialService');

const F = '../../frontend/src/features/expedientes';
const { fichaFormulario } = await import(`${F}/logic/fichasFormulario.js`);
const { anexoIFormulario } = await import(`${F}/logic/anexoIFormulario.js`);
const { PDFDocument, PDFCheckBox, PDFDropdown, PDFTextField } = require('pdf-lib');

let ok = 0, ko = 0;
const check = (c, msg, extra) => {
    if (c) { ok++; console.log(`  ✓ ${msg}`); }
    else { ko++; console.log(`  ✗ ${msg}${extra !== undefined ? ` → ${extra}` : ''}`); }
};

/** Lo que de verdad ha quedado escrito dentro del PDF, campo a campo. */
async function leerCampos(pdfBytes) {
    const doc = await PDFDocument.load(pdfBytes);
    const out = {};
    for (const f of doc.getForm().getFields()) {
        if (f instanceof PDFTextField) out[f.getName()] = f.getText() || '';
        else if (f instanceof PDFCheckBox) out[f.getName()] = f.isChecked();
        else if (f instanceof PDFDropdown) out[f.getName()] = (f.getSelected() || [])[0] || '';
    }
    return out;
}

async function generar(formulario) {
    const { pdf, avisos } = await rellenar(formulario.plantilla, formulario.campos, { fdo: formulario.fdo });
    return { pdf, avisos, escritos: await leerCampos(pdf) };
}

// ─── El expediente de laboratorio ────────────────────────────────────────────
const base = {
    numero_expediente: '26RES060_999',
    oportunidades: { ficha: 'RES060', datos_calculo: { inputs: {}, zona: 'D3' } },
    clientes: {
        nombre_razon_social: 'MARÍA JUANA', apellidos: 'MONTOYA JAIME', dni: '70718996E',
        direccion: 'CL NUMANCIA 13', codigo_postal: '13240', municipio: 'La Solana', provincia: 'Ciudad Real',
        tlf: '615126831', email: 'cliente@ejemplo.es',
    },
    instalacion: {
        ref_catastral: '0005721VJ8100N0001TP', ccaa: 'Castilla-La Mancha',
        cambio_acs: true, misma_aerotermia_acs: true,
        caldera_antigua_cal: { rendimiento_id: 'default' },
        aerotermia_cal: { scop: 4.5, numero_serie: 'SERIE-1' },
    },
    cee: { cee_inicial: { demandaCalefaccion: 120.5, superficieHabitable: 110, demandaACS: 21.4 } },
    documentacion: { fecha_inicio_cifo: '2026-01-12', fecha_fin_cifo: '2026-02-28' },
};

const con = (patch) => ({ ...base, ...patch });

console.log('═══ El impreso oficial se rellena entero ═══');

// ── 1. Las cuatro fichas: ni un aviso, y la tabla del cálculo llena ──────────
console.log('\n1. Las cuatro fichas se rellenan sin dejar campos fuera');
for (const ficha of ['RES060', 'RES080', 'RES093', 'TER100']) {
    const exp = con({ numero_expediente: `26${ficha}_999` });
    const form = fichaFormulario(ficha, exp, { results: { savingsKwh: 38215 } });
    const { avisos, escritos } = await generar(form);
    check(avisos.length === 0, `${ficha}: el impreso acepta todos los campos`, avisos.join(' · '));
    // El representante y las fechas son de todas; el resto cambia por ficha.
    check(!!escritos['NIFNIE'], `${ficha}: el NIF del representante queda escrito`);
    check(!!escritos['Fecha inicio actuación'], `${ficha}: la fecha de inicio queda escrita`, escritos['Fecha inicio actuación']);
}

// ── 2. El ahorro llega al impreso tal cual ──────────────────────────────────
console.log('\n2. El ahorro es el que se le pasa, con su formato español');
{
    const form = fichaFormulario('RES060', base, { results: { savingsKwh: 38215.4 } });
    const { escritos } = await generar(form);
    check(escritos['AEtotal'] === '38.215', 'AE_TOTAL = "38.215"', escritos['AEtotal']);
    check(escritos['DCAL'] === '120,50', 'D_CAL = "120,50"', escritos['DCAL']);
    check(escritos['S'] === '110,00', 'S = "110,00"', escritos['S']);
    check(escritos['SCOP'] === '4,50', 'SCOP = "4,50"', escritos['SCOP']);
}

// ── 3. ACS fuera de alcance: "no aplica", nunca 0 (regla 12.b) ──────────────
console.log('\n3. Con el ACS fuera de alcance, D_ACS y SCOP_dhw dicen "no aplica"');
{
    const exp = con({ instalacion: { ...base.instalacion, cambio_acs: false } });
    const { escritos } = await generar(fichaFormulario('RES060', exp, { results: {} }));
    check(escritos['DACS'] === 'no aplica', 'D_ACS = "no aplica"', escritos['DACS']);
    check(escritos['SCOPdhw'] === 'no aplica', 'SCOP_dhw = "no aplica"', escritos['SCOPdhw']);
}

// ── 4. Cascada: TODAS las series en la casilla del Anexo A ──────────────────
console.log('\n4. En cascada, el Anexo A lista todas las unidades');
{
    const exp = con({
        instalacion: {
            ...base.instalacion,
            aerotermia_cal: { scop: 4.5, numero_serie: 'SERIE-1', equipos_extra: [{ numero_serie: 'SERIE-2' }, { numero_serie: 'SERIE-3' }] },
        },
    });
    const { escritos, avisos } = await generar(anexoIFormulario(exp, {}, {}));
    const series = escritos['Número de serie de los equipos'] || '';
    check(avisos.length === 0, 'el Anexo A acepta todos los campos', avisos.join(' · '));
    check(['SERIE-1', 'SERIE-2', 'SERIE-3'].every(s => series.includes(s)), 'las tres series están en la casilla', JSON.stringify(series));
    check(!series.includes('<br>'), 'no se cuela ni un <br> de la maqueta HTML', JSON.stringify(series));
}

// ── 5. Sin nº de serie no queda un rótulo suelto ────────────────────────────
console.log('\n5. Sin nº de serie, la casilla se queda vacía (no "Ud. exterior:" a secas)');
{
    const exp = con({ instalacion: { ...base.instalacion, aerotermia_cal: { scop: 4.5 } } });
    const { escritos } = await generar(anexoIFormulario(exp, {}, {}));
    check((escritos['Número de serie de los equipos'] || '').trim() === '', 'la casilla de series queda en blanco', JSON.stringify(escritos['Número de serie de los equipos']));
}

// ── 6. Cliente EMPRESA: firma el representante legal (regla 23) ─────────────
console.log('\n6. Cliente empresa: el apartado 3 y el "Fdo." son del representante');
{
    const exp = con({
        clientes: {
            es_empresa: true, nombre_razon_social: 'CONSTRUCCIONES MARIANO 1999, SL', dni: 'B13123456',
            representante_nombre: 'MARIANO', representante_apellidos: 'GARCÍA DE LA HOZ', representante_dni: '05123456X',
            representacion_tipo: 'NOTARIAL', representacion_fecha: '2019-03-14', representacion_protocolo: '1.234',
            direccion: 'CL MAYOR 1', codigo_postal: '13700', municipio: 'Tomelloso', tlf: '600111222', email: 'obras@ejemplo.es',
        },
    });
    const form = anexoIFormulario(exp, {}, {});
    const { escritos } = await generar(form);
    check(escritos['Propietario inicial del ahorro'] === 'CONSTRUCCIONES MARIANO 1999, SL', 'el propietario del ahorro es la SOCIEDAD', escritos['Propietario inicial del ahorro']);
    check(escritos['Representante'] === 'MARIANO GARCÍA DE LA HOZ', 'el representante va en el apartado 3', escritos['Representante']);
    check(escritos['NIFNIE representante'] === '05123456X', 'con su propio NIF', escritos['NIFNIE representante']);
    check(form.fdo === 'MARIANO GARCÍA DE LA HOZ', 'y es quien firma ("Fdo.")', form.fdo);
    check(escritos['Poder Notarial'] === true, 'marca «Poder Notarial»');
    check(escritos['Poder Notarial de fecha-0'] === '14/03/2019', 'con su fecha en dd/mm/aaaa', escritos['Poder Notarial de fecha-0']);
    check(escritos['y número de protocolo'] === '1.234', 'y su nº de protocolo', escritos['y número de protocolo']);
    check(escritos['Otro documento 0'] === false, 'y NO marca «Otro documento»');
}

// ── 6.b Particular REPRESENTADO (poder a favor del cónyuge): firma el representante
console.log('\n6.b Particular representado: apartado 3, «Otro documento» y el "Fdo." del representante');
{
    const exp = con({
        clientes: {
            ...base.clientes, representado: true,
            representante_nombre: 'JUAN', representante_apellidos: 'PÉREZ GÓMEZ', representante_dni: '06111222B',
            representacion_tipo: 'OTRO', representacion_documento: 'AUTORIZACIÓN DE REPRESENTACIÓN', representacion_fecha: '2026-10-01',
        },
    });
    const form = anexoIFormulario(exp, {}, {});
    const { escritos } = await generar(form);
    check(escritos['Representante'] === 'JUAN PÉREZ GÓMEZ', 'el representante va en el apartado 3', escritos['Representante']);
    check(escritos['NIFNIE representante'] === '06111222B', 'con su NIF', escritos['NIFNIE representante']);
    check(escritos['Otro documento 0'] === true && escritos['Poder Notarial'] === false, 'marca «Otro documento» y no el poder');
    check(escritos['Otro documento'] === 'AUTORIZACIÓN DE REPRESENTACIÓN de 01/10/2026', 'título y fecha de formalización', escritos['Otro documento']);
    check(form.fdo === 'JUAN PÉREZ GÓMEZ', 'firma el representante', form.fdo);
    // Sin contacto propio, el del titular (Fran, 22/10/2026: salían en blanco).
    const domTit = [base.clientes.direccion, base.clientes.codigo_postal, base.clientes.municipio].filter(Boolean).join(', ');
    check(!!escritos['Domicilio representante'] && escritos['Domicilio representante'] === domTit, 'su domicilio: el del titular', escritos['Domicilio representante']);
    check(!!escritos['Teléfono Representante'] && !!escritos['Correo electrónico representante'], 'su teléfono y su email', `${escritos['Teléfono Representante']} · ${escritos['Correo electrónico representante']}`);
    const propio = anexoIFormulario(con({ clientes: { ...exp.clientes, representante_domicilio: 'CL OTRA 2, 13700, TOMELLOSO', representante_tlf: '699000111', representante_email: 'Juan@Ejemplo.es' } }), {}, {});
    check(propio.campos['Domicilio representante'] === 'CL OTRA 2, 13700, TOMELLOSO' && propio.campos['Teléfono Representante'] === '699000111' && propio.campos['Correo electrónico representante'] === 'juan@ejemplo.es',
        'con contacto propio, el suyo', JSON.stringify([propio.campos['Domicilio representante'], propio.campos['Teléfono Representante'], propio.campos['Correo electrónico representante']]));
}

// ── 7. Subvención declarada: casillas y tabla del apartado de ayudas ────────
console.log('\n7. Una ayuda declarada llega entera al impreso');
{
    const exp = con({
        documentacion: {
            ...base.documentacion,
            subvenciones: {
                bono_social: { percibe: true, tipos: ['electrico_vulnerable', 'termico'] },
                solicitada: true,
                ayuda: {
                    catalogo_id: 'RD477_2021', num_expediente: 'PR3-13-2024-00144', estado: 'PENDIENTE',
                    fecha_solicitud: '2024-08-10', fecha_resolucion: '2026-01-31', cuantia_eur: '18800',
                },
            },
        },
    });
    const { escritos } = await generar(anexoIFormulario(exp, {}, {}));
    check(escritos['SE HA SOLICITADO a otros organismos'] === true, 'marca "SE HA SOLICITADO"');
    check(escritos['NO'] === false, 'y NO marca la contraria');
    check(escritos['Está pendiente de resolución dicha ayuda'] === true, 'marca "pendiente de resolución"');
    // El Anexo A ya no tiene el apartado del bono social (BOE-A-2026-23367): el
    // bono declarado en Subvenciones no llega al impreso, y no hay casilla que marcar.
    check(!Object.keys(escritos).some(k => /bono social/i.test(k)), 'el Anexo A no tiene casillas del bono social');
    check(escritos['Año'] === '2021', 'el año del programa', escritos['Año']);
    check(escritos['Disposición reguladora'] === 'Real Decreto 477/2021, de 29 de junio', 'la disposición reguladora', escritos['Disposición reguladora']);
    check(escritos['Fecha de solicitud'] === '10/08/2024', 'la fecha de solicitud en dd/mm/aaaa', escritos['Fecha de solicitud']);
    // El EURO no está en Latin-1: sin la lista de extras de WinAnsi salía "18.800,00 ?".
    check(escritos['Cuantía de la ayuda esperada obtenida'] === '18.800,00 €', 'la cuantía, con su símbolo del euro', escritos['Cuantía de la ayuda esperada obtenida']);
}

// ── 8. Sin ayuda: la declaración por defecto ───────────────────────────────
console.log('\n8. Sin nada declarado: "NO SE HA SOLICITADO"');
{
    const { escritos } = await generar(anexoIFormulario(base, {}, {}));
    check(escritos['NO'] === true, 'marca "NO SE HA SOLICITADO"');
    // Particular que firma en su nombre: el apartado 3 en BLANCO y sin casillas
    // (antes marcaba siempre «Otro documento: … ANEXO CESIÓN AHORRO»).
    check(escritos['Otro documento 0'] === false && escritos['Poder Notarial'] === false, 'particular sin representante: ninguna casilla de representación');
    check(!escritos['Otro documento'] && !escritos['Representante'] && !escritos['NIFNIE representante'] && !escritos['Domicilio representante'] && !escritos['Teléfono Representante'],
        'y el apartado 3 en blanco', JSON.stringify([escritos['Otro documento'], escritos['Representante'], escritos['Domicilio representante']]));
}

// ── 9. La CCAA se ELIGE del desplegable, la escriba como la escriba la BD ───
console.log('\n9. La comunidad autónoma se escribe con su nombre oficial');
{
    const casos = [
        ['CASTILLA-LA MANCHA', 'Castilla-La Mancha'],
        ['Comunidad Valenciana', 'Comunitat Valenciana'],
        ['Baleares', 'Illes Balears'],
        ['Navarra', 'Comunidad Foral de Navarra'],
        ['Asturias', 'Principado de Asturias'],
        ['Región de Murcia', 'Región de Murcia'],
        ['PAÍS VASCO', 'País Vasco'],
    ];
    for (const [guardada, esperada] of casos) {
        const exp = con({ instalacion: { ...base.instalacion, ccaa: guardada } });
        const { escritos } = await generar(anexoIFormulario(exp, {}, {}));
        check(escritos['Comunidad autónoma en la que se ejecutó laactuació'] === esperada, `"${guardada}" → "${esperada}"`, escritos['Comunidad autónoma en la que se ejecutó laactuació']);
    }
}

// ── 10. El campo de firma del impreso no deja su sello "SIGN" ──────────────
console.log('\n10. El sello "SIGN" de la plantilla no sale en el documento');
{
    for (const plantilla of Object.keys(PLANTILLAS)) {
        const { pdf } = await rellenar(plantilla, {});
        const doc = await PDFDocument.load(pdf);
        const firmas = doc.getForm().getFields().filter(f => f.constructor.name === 'PDFSignature');
        check(firmas.length === 0, `${plantilla}: sin campo de firma heredado`, firmas.map(f => f.getName()).join(','));
    }
}

// ── 11. Una plantilla que no existe no se rellena ─────────────────────────
console.log('\n11. Solo se rellenan las plantillas conocidas');
{
    let lanzo = false;
    try { await rellenar('../../../etc/passwd', {}); } catch { lanzo = true; }
    check(lanzo, 'una plantilla desconocida se rechaza');
}

// ── 12. Cada ficha se nombra en el Anexo A como la nombra el Ministerio ────
// Esta casilla es lo primero que el verificador cruza con la ficha del catálogo y
// con el anexo de la actuación. Un nombre inventado no da error: sale impreso, lo
// firma el cliente y el requerimiento llega después. La RES080 llevaba "Mejora de
// la eficiencia energética de instalaciones térmicas", que no es el nombre de
// ninguna ficha.
console.log('\n12. El nombre de la ficha del Anexo A es el oficial de cada tipología');
{
    const NOMBRES = {
        RES060: 'RES060: Sustitución de caldera de combustión por una bomba de calor tipo aire-aire, aire-agua, agua-agua o combinadas',
        RES080: 'RES080: Rehabilitación profunda de edificios de viviendas',
        RES093: 'RES093: Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios residenciales ubicados en la zona climática D1, D2 o D3',
        TER100: 'TER100: Sustitución de caldera de combustión existente por bomba de calor de accionamiento eléctrico',
        TER173: 'TER173: Hibridación en modo paralelo de caldera/s de combustión con bomba de calor de accionamiento eléctrico en edificios no residenciales ubicados en la zona climática D1, D2 o D3',
    };
    for (const [ficha, esperado] of Object.entries(NOMBRES)) {
        const exp = con({ numero_expediente: `26${ficha}_999` });
        const { escritos } = await generar(anexoIFormulario(exp, {}, {}));
        check(escritos['Código y nombre de la ficha'] === esperado,
            `${ficha}: "${esperado.slice(0, 48)}…"`, escritos['Código y nombre de la ficha']);
    }
    // Y en la RES080 el nombre de la ACTUACIÓN es el mismo sin el código: la
    // actuación de esa ficha es literalmente la rehabilitación profunda.
    const { escritos } = await generar(anexoIFormulario(con({ numero_expediente: '26RES080_999' }), {}, {}));
    check(escritos['Nombre de la actuación'] === 'Rehabilitación profunda de edificios de viviendas',
        'RES080: el nombre de la actuación es la rehabilitación profunda', escritos['Nombre de la actuación']);
}

console.log(`\n═══ ${ok} bien · ${ko} mal ═══`);
process.exit(ko ? 1 : 0);
