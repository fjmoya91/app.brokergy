/**
 * Los papeles que algunas COMUNIDADES exigen al PROPIETARIO para que el técnico
 * registre su CEE (regla 255, 01/12/2026).
 *
 * Madrid y las demás no piden nada: el técnico presenta con su certificado.
 * La Comunitat Valenciana (IVACE), Andalucía (Junta) y Castilla-La Mancha (JCCM) sí:
 *
 *   - VALENCIA: la DELEGACIÓN del trámite en el técnico (sin ella el técnico no es
 *     GESTOR del expediente ni puede pagar) y el ACTA DE VISITA (documento
 *     obligatorio de «3. Calificación»: sin ella no se valida). Las dos, firmadas por
 *     el propietario, con la copia de su DNI. El acta la firma también el técnico.
 *   - ANDALUCÍA: el ANEXO II, la autorización al técnico para presentar.
 *   - CASTILLA-LA MANCHA: el ANEXO V, «modelo de representación» del SJM3 (02/12/2026,
 *     Fran: «en CLM también es obligatorio; hasta ahora no lo hacíamos»). Se adjunta
 *     al presentar en la sede si ya está firmado (`presentar_cee.js preparar`).
 *
 * Fuente ÚNICA de qué pide cada comunidad, de qué PDF sale y de qué va en cada
 * casilla. Para añadir una comunidad: su(s) PDF en `assets/registro-cee/`, una
 * entrada en `COMUNIDADES` con su mapa de campos (`rellenar`) y la caja donde firma
 * el propietario (la MISMA que el frontend en `signBoxes.js` · `CAJAS_REGISTRO_CCAA`).
 *
 * REGLA — la comunidad la decide la dirección de la INSTALACIÓN (el CP, y si no hay,
 * la provincia), nunca el domicilio del cliente: el CEE es del inmueble.
 *
 * Los nombres de campo son los de la PLANTILLA, erratas incluidas (regla 41): si un
 * organismo cambia su modelo, se mide otra vez y se cambia aquí.
 */

const path = require('path');

const ASSETS = path.join(__dirname, '..', 'assets', 'registro-cee');

// CP (dos primeras cifras) → provincia. Solo las de las comunidades que piden algo;
// las demás no hace falta nombrarlas.
const PROVINCIAS = {
    '03': { nombre: 'ALICANTE', ccaa: 'CV' },
    '12': { nombre: 'CASTELLÓN', ccaa: 'CV' },
    '46': { nombre: 'VALENCIA', ccaa: 'CV' },
    '04': { nombre: 'ALMERÍA', ccaa: 'AND' },
    '11': { nombre: 'CÁDIZ', ccaa: 'AND' },
    '14': { nombre: 'CÓRDOBA', ccaa: 'AND' },
    '18': { nombre: 'GRANADA', ccaa: 'AND' },
    '21': { nombre: 'HUELVA', ccaa: 'AND' },
    '23': { nombre: 'JAÉN', ccaa: 'AND' },
    '29': { nombre: 'MÁLAGA', ccaa: 'AND' },
    '41': { nombre: 'SEVILLA', ccaa: 'AND' },
    '02': { nombre: 'ALBACETE', ccaa: 'CLM' },
    '13': { nombre: 'CIUDAD REAL', ccaa: 'CLM' },
    '16': { nombre: 'CUENCA', ccaa: 'CLM' },
    '19': { nombre: 'GUADALAJARA', ccaa: 'CLM' },
    '45': { nombre: 'TOLEDO', ccaa: 'CLM' },
};

const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().trim();

/** Código de provincia (dos cifras) a partir de un nombre o de un código INE. */
function codigoDeProvincia(texto) {
    const t = sinTildes(texto);
    if (!t) return null;
    if (/^\d{1,2}$/.test(t)) return t.padStart(2, '0');
    const alias = { 'ALACANT': '03', 'CASTELLO': '12', 'CASTELLON DE LA PLANA': '12', 'VALENCIA/VALENCIA': '46' };
    if (alias[t]) return alias[t];
    for (const [cod, p] of Object.entries(PROVINCIAS)) {
        if (sinTildes(p.nombre) === t || t.includes(sinTildes(p.nombre))) return cod;
    }
    return null;
}

/** CP de 5 cifras dentro de un texto (la dirección de la calculadora lo trae dentro). */
const cpDeTexto = (s) => (String(s || '').match(/\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b/) || [])[0] || null;

/**
 * La dirección de la INSTALACIÓN, troceada: con «misma dirección = Sí» manda la
 * ficha del cliente (regla 149), si no el expediente y después la calculadora.
 * Mismo criterio que `certClienteData.buildCertClienteData`.
 */
function direccionInstalacion(exp, op, cli) {
    const inst = exp?.instalacion || {};
    const inputs = op?.datos_calculo?.inputs || {};
    const md = String(inst.misma_direccion ?? '').trim().toUpperCase();
    const usaCli = !(inst.misma_direccion === false || md === 'NO' || md === 'FALSE');
    const c = (v) => String(v ?? '').trim();
    const sigue = usaCli && c(cli?.direccion) ? cli : null;
    const calle = c(sigue?.direccion) || c(inst.direccion) || c(inputs.direccion) || c(inputs.address);
    const cp = c(sigue?.codigo_postal) || c(inst.codigo_postal) || c(inputs.cp) || cpDeTexto(calle) || cpDeTexto(inputs.direccion);
    const municipio = c(sigue?.municipio) || c(inst.municipio) || c(inputs.municipio);
    const provinciaTxt = c(sigue?.provincia) || c(inst.provincia) || c(inputs.provincia);
    const codProv = (cp && /^\d{5}$/.test(cp) ? cp.slice(0, 2) : null) || codigoDeProvincia(provinciaTxt);
    const provincia = PROVINCIAS[codProv]?.nombre || (/^\d+$/.test(provinciaTxt) ? '' : provinciaTxt.toUpperCase());
    return { calle, cp, municipio, provincia, codProv };
}

/** «C/ LUIS DICENTA, 41, SAN ANTONIO (REQUENA), VALENCIA 46390» → tipo de vía + resto. */
function partirVia(calle) {
    const s = String(calle || '').trim();
    const m = s.match(/^(C\/|CL\.?|CALLE|AVDA\.?|AV\.?|AVENIDA|PZA\.?|PL\.?|PLAZA|CTRA\.?|CARRETERA|CAMINO|CM\.?|PASEO|PS\.?|URB\.?|URBANIZACION|URBANIZACIÓN|TRAV\.?|TRAVESIA|TRAVESÍA|RONDA|RD\.?|PARTIDA|PDA\.?|PJE\.?|PASAJE|GLORIETA|POLIGONO|POLÍGONO|POL\.?|LUGAR|DISEMINADO|DS\.?)\s+/i);
    const mapa = { 'C/': 'CALLE', 'CL': 'CALLE', 'CL.': 'CALLE', 'AVDA': 'AVENIDA', 'AVDA.': 'AVENIDA', 'AV': 'AVENIDA', 'AV.': 'AVENIDA', 'PZA': 'PLAZA', 'PZA.': 'PLAZA', 'PL': 'PLAZA', 'PL.': 'PLAZA', 'CTRA': 'CARRETERA', 'CTRA.': 'CARRETERA', 'CM': 'CAMINO', 'CM.': 'CAMINO', 'PS': 'PASEO', 'PS.': 'PASEO', 'URB': 'URB.', 'URB.': 'URB.', 'URBANIZACION': 'URB.', 'URBANIZACIÓN': 'URB.', 'TRAV': 'TRAVESÍA', 'TRAV.': 'TRAVESÍA', 'TRAVESIA': 'TRAVESÍA', 'RD': 'RONDA', 'RD.': 'RONDA', 'PDA': 'PARTIDA', 'PDA.': 'PARTIDA', 'PJE': 'PASAJE', 'PJE.': 'PASAJE', 'POL': 'POLÍGONO', 'POL.': 'POLÍGONO', 'POLIGONO': 'POLÍGONO', 'DS': 'DISEMINADO', 'DS.': 'DISEMINADO' };
    if (!m) return { tipo: '', resto: s };
    const k = m[1].toUpperCase();
    return { tipo: mapa[k] || k, resto: s.slice(m[0].length).trim() };
}

/**
 * Quita de la calle lo que ya va en sus casillas (CP, municipio, provincia) para que
 * quepa: «LUIS DICENTA, 41, SAN ANTONIO (REQUENA), VALENCIA 46390» → «LUIS DICENTA, 41, SAN ANTONIO».
 */
function calleSinLocalidad(resto, { cp, municipio, provincia }) {
    let s = String(resto || '');
    if (cp) s = s.replace(new RegExp(`\\b${cp}\\b`, 'g'), '');
    for (const w of [municipio, provincia].filter(Boolean)) {
        const esc = w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        s = s.replace(new RegExp(`\\(\\s*${esc}\\s*\\)`, 'gi'), '').replace(new RegExp(`,\\s*${esc}\\s*$`, 'i'), '');
    }
    return s.replace(/\s{2,}/g, ' ').replace(/[\s,]+$/g, '').replace(/,\s*,/g, ',').trim();
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

/** dd/mm/aaaa de un ISO o de un dd/mm/aaaa. */
function fechaCorta(v) {
    if (!v) return '';
    const s = String(v).trim();
    let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (m) return `${m[3]}/${m[2]}/${m[1]}`;
    m = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
    if (m) return `${m[1].padStart(2, '0')}/${m[2].padStart(2, '0')}/${m[3]}`;
    return s;
}

// ── Cajas de firma (puntos PDF, origen abajo-izquierda) ──────────────────────
// ESPEJO de `CAJAS_REGISTRO_CCAA` en frontend/src/features/expedientes/logic/signBoxes.js:
// el navegador estampa la firma del propietario ahí; el servidor solo pone la del técnico.
const CAJA_TECNICO_ACTA = { page: 1, x: 365, y: 72, width: 190, height: 88 };

// ── Comunidades ──────────────────────────────────────────────────────────────

const COMUNIDADES = {
    CV: {
        nombre: 'Comunitat Valenciana',
        organismo: 'IVACE',
        enOrganismo: 'en el IVACE',
        docs: [
            {
                clave: 'delegacion',
                titulo: 'Delegación del trámite de registro del CEE',
                corto: 'Delegación',
                enMensaje: 'la delegación',
                plantilla: 'ivace_delegacion.pdf',
                fichero: (n) => `${n} - DELEGACION REGISTRO CEE IVACE_fdo.pdf`,
                // `Firma18` es un campo de firma digital que algunos visores pintan como
                // «SIGN»: se retira, que la firma va a mano encima.
                quitar: ['Firma18'],
                rellenar: (d) => ({
                    Texto2: d.propietario.nombre,
                    Texto3: d.propietario.nif,
                    'Menú desplegable1': d.inmueble.esPiso ? 'parte de edificio' : 'edificio completo',
                    Texto15: d.inmueble.tipoVia || 'CALLE',
                    Texto5: d.inmueble.calle,
                    Texto6: d.inmueble.municipio,
                    Texto7: d.inmueble.cp,
                    Texto8: d.inmueble.provincia,
                    Texto9: d.tecnico.nombre,
                    Texto10: d.tecnico.nif,
                    Texto11: d.inmueble.municipio,
                    // La fecha es la del día en que se firma: el PDF se sirve al abrir el
                    // documento para firmarlo (`hoy`).
                    Texto17: String(d.hoy.getDate()),
                    Texto16: MESES[d.hoy.getMonth()],
                    Texto14: String(d.hoy.getFullYear()).slice(2),
                }),
            },
            {
                clave: 'acta',
                titulo: 'Acta de visita previa a la certificación energética',
                corto: 'Acta de visita',
                enMensaje: 'el acta de visita',
                plantilla: 'ivace_acta_visita.pdf',
                fichero: (n) => `${n} - ACTA DE VISITA IVACE_fdo.pdf`,
                // El técnico también firma: va su firma impresa, como la de Brokergy en
                // la columna del Cesionario del Convenio (la «contrafirma» ya viene puesta).
                firmaTecnico: CAJA_TECNICO_ACTA,
                tamanos: { Texto2: 10, Texto9: 8 },
                rellenar: (d) => ({
                    Texto1: d.inmueble.calleCompleta,
                    Texto12: [d.inmueble.cp, d.inmueble.municipio, d.inmueble.provincia].filter(Boolean).join(' · '),
                    Texto2: d.inmueble.rc,
                    Texto3: d.tecnico.nombre,
                    // El día de la visita es el `<Visita>` del .xml del CEE inicial.
                    Texto9: d.visita,
                    Texto7: d.inmueble.municipio,
                    Texto8: fechaCorta(d.hoy.toISOString()),
                    Texto13: d.propietario.nif,
                    Texto14: d.tecnico.nif,
                }),
                // Sin la fecha de visita el acta diría una visita sin día: no se sirve.
                requiere: (d) => (d.visita ? null : 'falta la fecha de VISITA del CEE inicial (el <Visita> de su .xml)'),
            },
        ],
    },
    AND: {
        nombre: 'Andalucía',
        organismo: 'Junta de Andalucía',
        enOrganismo: 'en la Junta de Andalucía',
        docs: [
            {
                clave: 'anexo_ii',
                titulo: 'Anexo II · Autorización para tramitar la inscripción del CEE',
                corto: 'Anexo II',
                enMensaje: 'la autorización (Anexo II)',
                plantilla: 'junta_anexo_ii.pdf',
                fichero: (n) => `${n} - ANEXO II AUTORIZACION JUNTA_fdo.pdf`,
                // Solo la hoja de los datos y la firma: la 3 son instrucciones.
                rellenar: (d) => {
                    const P = 'form1[0].ANEXO[0].';
                    const A3 = `${P}APARTADO-3[0].CUERPO[0].caja-1[0].DOMICILIO[0].`;
                    const provTitulo = d.inmueble.provincia ? d.inmueble.provincia.charAt(0) + d.inmueble.provincia.slice(1).toLowerCase() : '';
                    return {
                        'form1[0].#pageSet[0].Página_1[0].CABECERA[0].Consejería[0].TEXTO[0]': provTitulo,
                        [`${P}APARTADO-1[0].CUERPO[0].SOLICITANTE[0].LINEA[0].NOMBRE-APELLIDOS[0]`]: d.propietario.apellidosNombre,
                        [`${P}APARTADO-1[0].CUERPO[0].SOLICITANTE[0].LINEA[0].DNI-NIE-NIF[0]`]: d.propietario.nif,
                        // Sexo del titular: 1 = H, 2 = M (orden del impreso); sin dato, en blanco.
                        [`${P}APARTADO-1[0].CUERPO[0].SOLICITANTE[0].LINEA[0].SEXO[0].OPCIONES[0].opciones[0]`]: ({ H: '1', M: '2' })[d.propietario.sexo] || null,
                        [`${P}APARTADO-1[0].CUERPO[0].SOLICITANTE[0].LINEA[1].RADIO-BOTONES[0].RADIOBUTTON[0]`]: '2', // PRIVADA
                        [`${A3}VÍA[0].TIPO[0]`]: d.inmueble.tipoVia,
                        [`${A3}VÍA[0].NOMBRE[0]`]: d.inmueble.calleNombre || d.inmueble.calle,
                        [`${A3}DIRECCIÓN[0].NÚMERO[0]`]: d.inmueble.numero,
                        [`${A3}UNIDAD[0].POBLACIÓN[0]`]: d.inmueble.municipio,
                        [`${A3}UNIDAD[0].MUNICIPIO[0]`]: d.inmueble.municipio,
                        [`${A3}UNIDAD[0].PROVINCIA[0]`]: d.inmueble.provincia,
                        [`${A3}UNIDAD[0].PAÍS[0]`]: 'ESPAÑA',
                        [`${A3}UNIDAD[0].CÓDIGO-POSTAL[0].DÍGITOS[0]`]: d.inmueble.cp,
                        [`${P}APARTADO-3[0].CUERPO[0].caja-3[0].REF\\.CATASTRAL[0].s[0].s[0].c[0]`]: d.inmueble.rc,
                        [`${P}APARTADO-4[0].CUERPO[0].caja-2[0].NOMBRE-APELLIDOS[0]`]: d.tecnico.apellidosNombre,
                        [`${P}APARTADO-4[0].CUERPO[0].caja-2[0].DNI-NIE-NIF[0]`]: d.tecnico.nif,
                        [`${P}APARTADO-5[0].CUERPO[0].CAJA-1[0].CASILLA-TEXTO[0].CASILLA[0]`]: true, // la inscripción
                        [`${P}APARTADO-5[0].CUERPO[0].FIRMA[0].FECHA[0].LUGAR[0]`]: d.inmueble.municipio,
                        [`${P}APARTADO-5[0].CUERPO[0].FIRMA[0].FECHA[0].DIA[0]`]: String(d.hoy.getDate()).padStart(2, '0'),
                        [`${P}APARTADO-5[0].CUERPO[0].FIRMA[0].FECHA[0].MES[0]`]: MESES[d.hoy.getMonth()],
                        [`${P}APARTADO-5[0].CUERPO[0].FIRMA[0].FECHA[0].AÑO[0]`]: String(d.hoy.getFullYear()),
                        [`${P}APARTADO-5[0].CUERPO[0].FIRMA[0].EL_INTERESADO[0].FDO\\.[0].FDO[0]`]: d.propietario.nombre,
                        [`${P}DIRIGIDO[0].c[0]`]: d.inmueble.provincia,
                        // El código DIR3 de la Delegación Territorial solo se rellena donde se
                        // conoce medido (Jaén, 26RES060_307); en las demás lo pone el técnico.
                        [`${P}DIRIGIDO[0].dir3[0]`]: ({ '23': 'A01041440' })[d.inmueble.codProv] || '',
                    };
                },
            },
        ],
    },
    CLM: {
        nombre: 'Castilla-La Mancha',
        organismo: 'Junta de Comunidades de Castilla-La Mancha',
        enOrganismo: 'en la Junta de Castilla-La Mancha',
        docs: [
            {
                clave: 'representacion',
                titulo: 'Anexo V · Modelo de representación para inscribir el CEE',
                corto: 'Representación',
                enMensaje: 'la autorización (modelo de representación)',
                plantilla: 'jccm_representacion.pdf',
                fichero: (n) => `${n} - REPRESENTACION REGISTRO CEE JCCM_fdo.pdf`,
                // 0 = la letra se encoge hasta caber (una dirección larga se cortaba a 9 pt).
                tamanos: { EDI_DIRECCION: 0, EMP_RAZON: 0, PROP_PROMOTORA: 0, EDI_DENOMINACION: 0 },
                // Plantilla rellenable hecha del .DOC oficial con
                // `scripts/plantilla_jccm_representacion.js` (los campos son suyos).
                rellenar: (d) => {
                    const emp = d.propietario.empresa;
                    // Con una sociedad firma su REPRESENTANTE LEGAL, con su NIF; la empresa
                    // va en su casilla con el CIF y la razón social.
                    const firmante = emp ? emp.representante : { nombre: d.propietario.nombre, nif: d.propietario.nif };
                    const i = d.inmueble;
                    return {
                        PROP_NOMBRE: firmante.nombre,
                        PROP_NIF: firmante.nif,
                        CHK_EMPRESA: !!emp,
                        EMP_CIF: emp ? emp.cif : '',
                        EMP_RAZON: emp ? emp.razon : '',
                        CHK_PROPIETARIO: !emp,
                        PROP_PROMOTORA: emp ? '' : d.propietario.nombre,
                        // Autoriza al técnico que SUSCRIBE el certificado: es quien lo presenta
                        // (en el 02 «Representante» de la sede va quien firma, regla 138).
                        AUT_NOMBRE: d.tecnico.nombre,
                        AUT_NIF: d.tecnico.nif,
                        CHK_TECNICO: true,
                        CHK_EDIFICIO: true,
                        EDI_DENOMINACION: i.esPiso ? 'VIVIENDA EN BLOQUE' : 'VIVIENDA UNIFAMILIAR',
                        EDI_DIRECCION: [i.calleCompleta, [i.cp, i.municipio].filter(Boolean).join(' '),
                            i.provincia && i.provincia !== i.municipio ? `(${i.provincia})` : ''].filter(Boolean).join(', ').replace(/, \(/, ' ('),
                        EDI_RC: i.rc,
                        FECHA: `En ${i.municipio || '________'}, a ${d.hoy.getDate()} de ${MESES[d.hoy.getMonth()]} de ${d.hoy.getFullYear()}`,
                        FDO: `Fdo.: ${firmante.nombre}`,
                    };
                },
                // Sin el NIF de quien firma el papel no vale.
                requiere: (d) => (d.propietario.empresa && !d.propietario.empresa.representante.nif
                    ? 'falta el DNI del REPRESENTANTE LEGAL de la empresa (ficha del cliente)' : null),
            },
        ],
    },
};

/** La comunidad que pide papeles para ese inmueble, o null (Madrid y las demás no piden nada). */
function comunidadDe(dir) {
    const ccaa = PROVINCIAS[dir?.codProv]?.ccaa;
    return ccaa && COMUNIDADES[ccaa] ? { codigo: ccaa, ...COMUNIDADES[ccaa] } : null;
}

/** La entrada de un documento por su clave, dentro de la comunidad. */
function docDe(comunidad, clave) {
    return comunidad?.docs.find(d => d.clave === clave) || null;
}

module.exports = {
    ASSETS, PROVINCIAS, COMUNIDADES, MESES, CAJA_TECNICO_ACTA,
    codigoDeProvincia, cpDeTexto, direccionInstalacion, partirVia, calleSinLocalidad, fechaCorta,
    comunidadDe, docDe,
};
