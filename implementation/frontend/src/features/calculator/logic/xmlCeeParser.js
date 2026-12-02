/**
 * Parser para ficheros XML de Certificados de Eficiencia Energética (CEE)
 * Extrae los datos de demanda del nodo <Demanda><EdificioObjeto>
 * 
 * Estructura esperada del XML:
 * <Demanda>
 *   <EdificioObjeto>
 *     <Calefaccion>176.32</Calefaccion>   ← kWh/m²·año
 *     <ACS>25.11</ACS>                    ← kWh/m²·año
 *     <Refrigeracion>20.92</Refrigeracion>← kWh/m²·año
 *     <Global>222.35</Global>             ← kWh/m²·año
 *   </EdificioObjeto>
 * </Demanda>
 *
 * ── DOS ESQUEMAS (2026-10-02) ────────────────────────────────────────────────
 * Lo de arriba es el esquema v2.0, el de CE3X 2.3. Desde el 01/10/2026 los
 * técnicos certifican con CE3X 3.1, que exporta el v3.0: otras etiquetas y otra
 * estructura (<Indicadores><Demanda><Cal>…). Cada lector público de este fichero
 * mira primero la versión (`esXmlCeeV30`) y, si es la 3.0, lee con
 * `xmlCeeV30.js` y devuelve EL MISMO OBJETO, con las mismas claves: ningún
 * consumidor tiene que saber de qué versión viene el certificado. El camino del
 * v2.0 no se ha tocado — `backend/scripts/test_xml_cee_v30.mjs` comprueba sobre
 * los 462 certificados reales que su salida no cambia ni un byte.
 */
import { esXmlCeeV30, leerXmlCeeV30, sumaDemanda, esVectorAmbiente } from './xmlCeeV30.js';
import { leerGeneradoresDeTexto } from './coberturaGeneradores.js';

/**
 * Parsea un string XML de un CEE y extrae los datos de demanda
 * @param {string} xmlString - Contenido del fichero XML
 * @returns {Object} Datos extraídos del certificado
 */
export function parseCeeXml(xmlString) {
    const parser = new DOMParser();
    // El XML que se guarda en `cee.xml_inicial`/`xml_final` pasa por el
    // `normalizeData` del backend, que pone TODOS los strings en MAYÚSCULAS. Los
    // tags sobreviven (XML distingue mayúsculas, pero abre y cierra igual: los
    // helpers de aquí ya buscan sin distinguirlas); lo que NO sobrevive es la
    // declaración, porque `<?XML VERSION="1.0"?>` no es un prólogo válido y
    // DOMParser rechaza el documento ENTERO. Se quita: un XML sin prólogo se
    // interpreta como UTF-8, que es justo lo que es. Sin esto, nada de lo que ya
    // está guardado se puede volver a leer.
    const limpio = String(xmlString || '').replace(/^\uFEFF?\s*<\?xml[\s\S]*?\?>/i, '');
    const xmlDoc = parser.parseFromString(limpio, 'text/xml');

    // Comprobar si hay errores de parseo
    const parseError = xmlDoc.querySelector('parsererror');
    if (parseError) {
        throw new Error('El archivo XML no tiene un formato válido.');
    }

    // El esquema v3.0 (CE3X 3.1) se lee por su cuenta y devuelve el MISMO
    // objeto. Va DESPUÉS de la comprobación de arriba a propósito: un fichero
    // roto sigue dando el mismo error, sea de la versión que sea.
    if (esXmlCeeV30(limpio)) return parseCeeXmlV30(limpio);

    // Helper para buscar nodos de forma robusta e insensible a mayúsculas
    const findNode = (parent, tag) => {
        const exact = parent.getElementsByTagName(tag);
        if (exact.length > 0) return exact[0];
        const all = parent.getElementsByTagName('*');
        const search = tag.toLowerCase();
        for (let i = 0; i < all.length; i++) {
            if (all[i].localName.toLowerCase() === search) return all[i];
        }
        return null;
    };

    // Helper para buscar la mejor coincidencia de fecha (robusto)
    const getBestDate = (searchTags) => {
        const allElements = xmlDoc.getElementsByTagName('*');
        const normalizedTags = searchTags.map(t => t.toLowerCase());
        
        for (let i = 0; i < allElements.length; i++) {
            const el = allElements[i];
            if (normalizedTags.includes(el.localName.toLowerCase())) {
                const text = el.textContent.trim();
                if (text && text.length >= 8 && text.includes('/') || text.includes('-')) {
                    return text;
                }
            }
        }
        return null;
    };

    const result = {
        demandaCalefaccion: null,    // kWh/m²·año
        demandaACS: null,            // kWh/m²·año
        demandaRefrigeracion: null,  // kWh/m²·año
        demandaGlobal: null,         // kWh/m²·año
        emisionesCalefaccion: null,  // kgCO2/m²·año
        emisionesACS: null,          // kgCO2/m²·año
        emisionesRefrigeracion: null,// kgCO2/m²·año
        // Totales del edificio por VECTOR energético (no por uso). Alimentan el método
        // SIMPLIFICADO del ahorro RES080 — ver calculateRes080Simplificado en calculation.js.
        emisionesConsumoElectrico: null, // kgCO2/m²·año  (<ConsumoElectrico>)
        emisionesConsumoOtros: null,     // kgCO2/m²·año  (<ConsumoOtros>)
        emisionesTotalElectrico: null,   // kgCO2/año     (<TotalConsumoElectrico>)
        emisionesTotalOtros: null,       // kgCO2/año     (<TotalConsumoOtros>)
        superficieHabitable: null,   // m²
        zonaClimatica: null,
        // <TipoDeEdificio> tal cual lo declara el certificado, sin interpretar. Es lo que
        // distingue una vivienda suelta de un BLOQUE DE VIVIENDAS COMPLETO, y con ello si
        // la demanda y la superficie son las de un piso o las del edificio entero. Quién
        // decide qué significa cada valor es `logic/tipoInmueble.js`, no este parser.
        tipoEdificio: null,
        identificacion: null,
        fechaFirma: null,            // YYYY-MM-DD (de <Fecha>)
        fechaVisita: null,           // YYYY-MM-DD (de <FechaVisita>)
        acsLitrosDia: null,          // litros/día (de <DemandaDiariaACS>)
        rendimientoCalefaccion: null,   // % (RendimientoEstacional × 100)
        rendimientoACS: null,           // % (RendimientoEstacional × 100)
        rendimientoRefrigeracion: null, // % (RendimientoEstacional × 100)
        combustibleRefrigeracion: null,
        // Único combustible NO eléctrico declarado entre TODOS los generadores, o null si
        // hay ninguno o más de uno. Null es la señal de que el método simplificado no aplica.
        combustibleOtros: null,
        // Energía final (kWh/m²·año) por VECTOR energético y por uso, tal cual la declara
        // <EnergiaFinalVectores>. Solo los vectores con consumo (>0). Ver más abajo.
        energiaFinalVectores: null,
        // ── CONSUMO DE ENERGÍA PRIMARIA NO RENOVABLE ────────────────────────────
        // El indicador del que dependen las deducciones del IRPF por obras de
        // eficiencia energética (DA 50ª LIRPF): ahorro ≥30 % en este consumo, o
        // llegar a letra A/B en SU escala. Ver logic/irpfEpnr.js.
        epnrConsumo: null,      // kWh/m²·año — <Consumo><EnergiaPrimariaNoRenovable><Global>
        epnrLetra: null,        // 'A'…'G'    — <Calificacion><EnergiaPrimariaNoRenovable><Global>
        epnrEscala: null,       // { A: 54.20, B: 87.80, … } — umbrales de ESTE edificio
        // ── CALIFICACIÓN EN EMISIONES DE CO2 ────────────────────────────────────
        // La OTRA letra del certificado. El Registro Autonómico las pide las dos y no
        // tienen por qué coincidir (medido en 25RES060_71: B en emisiones, C en consumo).
        // Ver features/expedientes/logic/borradorCee.js.
        emisionesLetra: null,   // 'A'…'G'    — <Calificacion><EmisionesCO2><Global>
        emisionesEscala: null,  // { A: 12.20, B: 19.90, … }
    };

    // Intentar extraer datos de <Demanda><EdificioObjeto>
    const demandaNodes = xmlDoc.getElementsByTagName('Demanda');
    if (demandaNodes.length > 0) {
        const demandaNode = demandaNodes[0];
        const edificioObjeto = demandaNode.getElementsByTagName('EdificioObjeto');
        
        if (edificioObjeto.length > 0) {
            const edificio = edificioObjeto[0];
            
            result.demandaCalefaccion = getValidNumber(edificio, 'Calefaccion');
            result.demandaACS = getValidNumber(edificio, 'ACS');
            result.demandaRefrigeracion = getValidNumber(edificio, 'Refrigeracion');
            result.demandaGlobal = getValidNumber(edificio, 'Global');
        }
    }

    // Intentar extraer datos de <EmisionesCO2>
    const emisionesNodes = xmlDoc.getElementsByTagName('EmisionesCO2');
    if (emisionesNodes.length > 0) {
        const emisionesNode = emisionesNodes[0];
        result.emisionesCalefaccion = getValidNumber(emisionesNode, 'Calefaccion');
        result.emisionesACS = getValidNumber(emisionesNode, 'ACS');
        result.emisionesRefrigeracion = getValidNumber(emisionesNode, 'Refrigeracion');
        // Reparto por VECTOR energético. Es lo mismo que imprime el PDF bajo la
        // calificación en emisiones ("Emisiones CO2 por consumo eléctrico" / "por otros
        // combustibles"): <ConsumoElectrico>/<ConsumoOtros> son los kgCO2/m²·año y
        // <TotalConsumo*> los kgCO2/año absolutos. Verificado contra un CEE real.
        result.emisionesConsumoElectrico = getValidNumber(emisionesNode, 'ConsumoElectrico');
        result.emisionesConsumoOtros = getValidNumber(emisionesNode, 'ConsumoOtros');
        result.emisionesTotalElectrico = getValidNumber(emisionesNode, 'TotalConsumoElectrico');
        result.emisionesTotalOtros = getValidNumber(emisionesNode, 'TotalConsumoOtros');
    }

    // ── <EnergiaFinalVectores> — LA ENERGÍA FINAL, DECLARADA ─────────────────────
    // El CEE publica el consumo de energía final (kWh/m²·año) desglosado por VECTOR
    // energético y, dentro de cada uno, por USO. No hay que reconstruirlo dividiendo
    // emisiones entre su factor de paso: se lee. Verificado contra un CEE real —
    // ElectricidadPeninsular.Global 36,91 × 0,331 = 12,22 y GasoleoC.Global 26,91 ×
    // 0,311 = 8,37, exactamente las dos filas de emisiones que imprime el PDF.
    //
    // Un vector con TODO a cero simplemente no se consume: el XML los lista todos.
    // Por eso solo se guardan los que tienen consumo — la lista resultante ES el
    // inventario de combustibles reales del edificio.
    const efvNodes = xmlDoc.getElementsByTagName('EnergiaFinalVectores');
    if (efvNodes.length > 0) {
        const vectores = {};
        const hijos = efvNodes[0].childNodes;
        for (let i = 0; i < hijos.length; i++) {
            const el = hijos[i];
            if (el.nodeType !== 1) continue; // saltar texto/espacios
            const tag = el.localName || el.nodeName;
            const n = (t) => getValidNumber(el, t) || 0;
            const calefaccion = n('Calefaccion');
            const acs = n('ACS');
            const refrigeracion = n('Refrigeracion');
            const iluminacion = n('Iluminacion');
            // `Global` es el total del vector (incluida iluminación) y es lo que casa con
            // <ConsumoElectrico>/<ConsumoOtros>. Si faltara, se suma a mano.
            const global = getValidNumber(el, 'Global') ?? (calefaccion + acs + refrigeracion + iluminacion);
            if (!(global > 0) && !(calefaccion + acs + refrigeracion + iluminacion > 0)) continue;
            const nombre = mapVectorEnergetico(tag);
            vectores[nombre] = {
                nombre,
                vectorXml: tag,
                esElectrico: /electric/i.test(nombre),
                calefaccion, acs, refrigeracion, iluminacion,
                // `Global` ya va NETO de lo que generan y autoconsumen las placas
                // (Σ usos − <EnergiaGeneradaAutoconsumida>/m²: 26RES080_61, 27,82 − 26,41
                // = 1,41). Un 0 es «las placas lo cubren todo», no un dato que falta: con
                // `||` se volvía a la suma bruta y se perdía el autoconsumo.
                global,
            };
        }
        if (Object.keys(vectores).length > 0) result.energiaFinalVectores = vectores;
    }

    Object.assign(result, leerEpnr(xmlDoc));

    // Intentar extraer demanda diaria de ACS (litros/día)
    const acsDemandaNodes = xmlDoc.getElementsByTagName('DemandaDiariaACS');
    if (acsDemandaNodes.length > 0) {
        const val = parseFloat(acsDemandaNodes[0].textContent.replace(',', '.'));
        if (!isNaN(val) && val > 0 && val < 9999999) result.acsLitrosDia = val;
    }

    // Intentar extraer superficie habitable
    const supNodes = xmlDoc.getElementsByTagName('SuperficieHabitable');
    if (supNodes.length > 0) {
        const val = parseFloat(supNodes[0].textContent);
        if (!isNaN(val) && val > 0 && val < 99999) {
            result.superficieHabitable = val;
        }
    }

    // Intentar extraer zona climática
    const zonaNodes = xmlDoc.getElementsByTagName('ZonaClimatica');
    if (zonaNodes.length > 0) {
        result.zonaClimatica = zonaNodes[0].textContent.trim();
    }

    // Intentar extraer identificación del edificio
    const idNodes = xmlDoc.getElementsByTagName('IdentificacionEdificio');
    if (idNodes.length > 0) {
        const idNode = idNodes[0];
        const nombre = idNode.getElementsByTagName('NombreDelEdificio');
        const direccion = idNode.getElementsByTagName('Direccion');
        const municipio = idNode.getElementsByTagName('Municipio');
        const provincia = idNode.getElementsByTagName('Provincia');
        const refCatastral = idNode.getElementsByTagName('ReferenciaCatastral');
        const tipoEd = idNode.getElementsByTagName('TipoDeEdificio');
        if (tipoEd.length > 0) {
            const t = tipoEd[0].textContent.trim();
            if (t) result.tipoEdificio = t;
        }

        result.identificacion = {
            nombre: nombre.length > 0 ? nombre[0].textContent.trim() : null,
            direccion: direccion.length > 0 ? direccion[0].textContent.trim() : null,
            municipio: municipio.length > 0 ? municipio[0].textContent.trim() : null,
            provincia: provincia.length > 0 ? provincia[0].textContent.trim() : null,
            refCatastral: refCatastral.length > 0 ? refCatastral[0].textContent.trim() : null,
        };
    }

    const rawFechaFirma = getBestDate(['Fecha', 'FechaCertificado', 'FechaFirma']);
    if (rawFechaFirma) result.fechaFirma = parseDMY(rawFechaFirma);

    const rawFechaVisita = getBestDate(['FechaVisita', 'FechaInspeccion']);
    if (rawFechaVisita) result.fechaVisita = parseDMY(rawFechaVisita);

    // Intentar extraer vectores energéticos (combustibles) + rendimiento estacional.
    // El XML expresa el rendimiento como fracción de 1.0 (0.44 = 44%, 1.26 = 126%);
    // lo normalizamos a porcentaje para que sea consistente con el OCR (623.0 = 623%).
    const getRendimientoPct = (node) => {
        const rend = node.getElementsByTagName('RendimientoEstacional');
        if (rend.length === 0) return null;
        const val = parseFloat(rend[0].textContent.replace(',', '.'));
        if (isNaN(val) || val <= 0 || val >= 9999999) return null;
        return Math.round(val * 1000) / 10; // ×100 con 1 decimal
    };

    const thermalNodes = xmlDoc.getElementsByTagName('InstalacionesTermicas');
    if (thermalNodes.length > 0) {
        const thermal = thermalNodes[0];

        // Calefacción — <GeneradoresDeCalefaccion><Generador>...
        const cal = thermal.getElementsByTagName('GeneradoresDeCalefaccion');
        if (cal.length > 0) {
            const vector = cal[0].getElementsByTagName('VectorEnergetico');
            if (vector.length > 0) result.combustibleCalefaccion = mapVectorEnergetico(vector[0].textContent.trim());
            const generador = cal[0].getElementsByTagName('Generador');
            if (generador.length > 0) result.rendimientoCalefaccion = getRendimientoPct(generador[0]);
        }

        // ACS — <InstalacionesACS><Instalacion>...
        const acs = thermal.getElementsByTagName('InstalacionesACS');
        if (acs.length > 0) {
            const vector = acs[0].getElementsByTagName('VectorEnergetico');
            if (vector.length > 0) result.combustibleACS = mapVectorEnergetico(vector[0].textContent.trim());
            const instalacion = acs[0].getElementsByTagName('Instalacion');
            if (instalacion.length > 0) result.rendimientoACS = getRendimientoPct(instalacion[0]);
        }

        // Refrigeración — <GeneradoresDeRefrigeracion><Generador>... (no siempre presente)
        const ref = thermal.getElementsByTagName('GeneradoresDeRefrigeracion');
        if (ref.length > 0) {
            const vector = ref[0].getElementsByTagName('VectorEnergetico');
            if (vector.length > 0) result.combustibleRefrigeracion = mapVectorEnergetico(vector[0].textContent.trim());
            const generador = ref[0].getElementsByTagName('Generador');
            if (generador.length > 0) result.rendimientoRefrigeracion = getRendimientoPct(generador[0]);
        }

        // Combustible NO eléctrico del edificio, para el método SIMPLIFICADO. Se barren
        // TODOS los <VectorEnergetico>, no solo el primero de cada servicio: el caso que
        // justifica ese método es justamente el de un servicio con dos generadores (bomba
        // de calor eléctrica + caldera de gasóleo), donde `combustibleCalefaccion` se queda
        // con el que aparezca primero. Si hay más de uno distinto, se devuelve null: el
        // método no es aplicable y quien decide es una persona, no este parser.
        const vectores = thermal.getElementsByTagName('VectorEnergetico');
        const noElectricos = [];
        for (let i = 0; i < vectores.length; i++) {
            const v = mapVectorEnergetico(vectores[i].textContent.trim());
            if (v && !/electric/i.test(v) && !noElectricos.includes(v)) noElectricos.push(v);
        }
        result.combustibleOtros = noElectricos.length === 1 ? noElectricos[0] : null;
    }


    // Huecos
    const allElements = xmlDoc.getElementsByTagName('Elemento');
    result.huecos = [];
    for (let i = 0; i < allElements.length; i++) {
        const el = allElements[i];
        const tipo = findNode(el, 'Tipo')?.textContent?.trim()?.toLowerCase();
        if (tipo === 'hueco') {
            result.huecos.push({
                nombre: findNode(el, 'Nombre')?.textContent?.trim() || 'Desconocido',
                superficie: getValidNumber(el, 'Superficie'),
                transmitancia: getValidNumber(el, 'Transmitancia'),
                factorSolar: getValidNumber(el, 'FactorSolar'),
                orientacion: findNode(el, 'Orientacion')?.textContent?.trim() || 'Desconocida'
            });
        }
    }

    // Opacos
    const opaqueNode = findNode(xmlDoc, 'CerramientosOpacos');
    result.opacos = [];
    if (opaqueNode) {
        const elements = opaqueNode.getElementsByTagName('Elemento');
        for (let i = 0; i < elements.length; i++) {
            const el = elements[i];
            result.opacos.push({
                nombre: findNode(el, 'Nombre')?.textContent?.trim() || 'Desconocido',
                tipo: findNode(el, 'Tipo')?.textContent?.trim() || 'Desconocido',
                superficie: getValidNumber(el, 'Superficie'),
                transmitancia: getValidNumber(el, 'Transmitancia'),
                orientacion: findNode(el, 'Orientacion')?.textContent?.trim() || 'Desconocida'
            });
        }
    }

    // Los generadores con su vector y su rendimiento estacional: de ellos sale qué
    // parte de cada demanda cubre cada uno (y el sistema por defecto de CE3X, lo que
    // no cubre ninguno). Ver coberturaGeneradores.js.
    result.generadores = leerGeneradoresDeTexto(xmlString);

    // Validar que al menos tenemos la demanda de calefacción
    if (result.demandaCalefaccion === null) {
        throw new Error('No se ha encontrado el dato de demanda de calefacción en el XML. Asegúrate de que el archivo es un Certificado de Eficiencia Energética válido.');
    }

    return result;
}

/**
 * La superficie de un CEE v3.0 sobre la que van sus kWh/m²: `<AreaRef>`
 * («Superficie para el cálculo de indicadores»). La útil del RD 390/2021
 * (`<SuperficieUtil>`) es administrativa: casi siempre coincide, pero en
 * 26RES060_289 era 235,32 frente a 106,78 y, multiplicada por la demanda,
 * daba más del doble de ahorro (2026-11-16). Sin `<AreaRef>`, la útil.
 */
function superficieCalculoV30(x) {
    const ok = (v) => (v !== null && v !== undefined && v > 0 && v < 99999 ? v : null);
    return ok(x?.superficieCalculo) ?? ok(x?.superficieUtil);
}

/**
 * `parseCeeXml` para el esquema v3.0 (CE3X 3.1): el MISMO objeto, con las mismas
 * claves y en el mismo orden. De dónde sale cada dato:
 *
 *   demanda (cal · ACS · ref)       <Indicadores><Demanda><Cal|Acs|Ref>
 *   demandaGlobal                   suma de las tres (en el v2.0 <Global> lo era
 *                                   en 462 de 462; el v3.0 no lo escribe)
 *   emisiones por servicio          <Indicadores><Emisiones><Cal|Acs|Ref>
 *   emisiones por vector (m² y año) <Tablas><DesgloseEmisiones>
 *   superficieHabitable             <DatosBalance><AreaRef> (la de los kWh/m²);
 *                                   sin ella, <DatosEdificio><SuperficieUtil>
 *   tipoEdificio                    <Escala> + <Alcance>, con el nombre del v2.0
 *   identificacion.nombre           <DatosEdificio><Descripcion>
 *   fechaFirma                      <DatosCertificado><FechaCalificacion>
 *   fechaVisita                     la PRIMERA <Visita><Fecha> (puede haber varias)
 *   acsLitrosDia                    <Modelo><Global><DemandaDiariaAcs>
 *   rendimientos y combustibles     <Sistemas><Generador> por <Servicio>, sin los
 *                                   FICTICIOS (ver abajo)
 *   energiaFinalVectores            <EnergiaFinalVectores><Vector>, con los
 *                                   nombres del v2.0
 *   epnr y emisiones (letra/escala) <Indicadores>…<Tot>, <Calificacion>…<Tot>,
 *                                   <Escalas>…<Tot>
 *   huecos / opacos                 <Modelo><Huecos>/<Opacos>, en el idioma del
 *                                   v2.0 (superficie BRUTA, orientación en palabras)
 *
 * Lo medido y lo que el v3.0 ya no dice está en `xmlCeeV30.js`.
 */
function parseCeeXmlV30(xmlString) {
    const x = leerXmlCeeV30(xmlString);

    //: Mismo criterio que `getRendimientoPct`: el XML da la fracción (0.44) y
    //: aquí se trabaja en % con un decimal.
    const pct = (v) => (v === null || !(v > 0) || v >= 9999999 ? null : Math.round(v * 1000) / 10);
    //: Solo los equipos REALES. Un <EsFicticio/> es el de SUSTITUCIÓN que pone
    //: CE3X 3.1 cuando la vivienda no tiene ese servicio (lo normal: una
    //: refrigeración que no existe), y el v2.0 no lo escribía — en los 462 del
    //: corpus no hay ni un generador de sustitución y 222 no llevan ninguno de
    //: refrigeración. Contarlo declararía un equipo que no está instalado.
    const reales = x.generadores.filter((g) => !g.ficticio);
    const delServicio = (s) => reales.filter((g) => g.servicio === s);
    const cal = delServicio('CAL');
    const acs = delServicio('ACS');
    const ref = delServicio('REF');

    const sup = superficieCalculoV30(x);
    const litros = x.demandaDiariaAcs;

    const result = {
        demandaCalefaccion: x.demanda.cal,
        demandaACS: x.demanda.acs,
        demandaRefrigeracion: x.demanda.ref,
        demandaGlobal: sumaDemanda(x.demanda),
        emisionesCalefaccion: x.emisiones.cal,
        emisionesACS: x.emisiones.acs,
        emisionesRefrigeracion: x.emisiones.ref,
        emisionesConsumoElectrico: x.desglose.consumoElectrico,
        emisionesConsumoOtros: x.desglose.consumoOtros,
        emisionesTotalElectrico: x.desglose.totalConsumoElectrico,
        emisionesTotalOtros: x.desglose.totalConsumoOtros,
        superficieHabitable: sup !== null && sup > 0 && sup < 99999 ? sup : null,
        zonaClimatica: x.identificacion.zonaClimatica,
        tipoEdificio: x.tipoEdificio,
        identificacion: {
            nombre: x.identificacion.nombre,
            direccion: x.identificacion.direccion,
            municipio: x.identificacion.municipio,
            provincia: x.identificacion.provincia,
            refCatastral: x.identificacion.refCatastral,
        },
        fechaFirma: x.fechas.calificacion,
        fechaVisita: x.fechas.visita,
        acsLitrosDia: litros !== null && litros > 0 && litros < 9999999 ? litros : null,
        rendimientoCalefaccion: cal.length ? pct(cal[0].rendimientoEstacional) : null,
        rendimientoACS: acs.length ? pct(acs[0].rendimientoEstacional) : null,
        rendimientoRefrigeracion: ref.length ? pct(ref[0].rendimientoEstacional) : null,
        combustibleRefrigeracion: ref.length && ref[0].vectorV20 ? mapVectorEnergetico(ref[0].vectorV20) : null,
        combustibleOtros: null,
        energiaFinalVectores: null,
        epnrConsumo: x.epnr.tot !== null && x.epnr.tot > 0 ? x.epnr.tot : null,
        epnrLetra: x.calificacion.epnr,
        epnrEscala: x.escalas.epnr,
        emisionesLetra: x.calificacion.emisiones,
        emisionesEscala: x.escalas.emisiones,
    };

    // El único combustible NO eléctrico, entre TODOS los generadores reales.
    // MEDIOAMBIENTE (lo que capta una bomba de calor) no es un combustible.
    const noElectricos = [];
    for (const g of reales) {
        if (!g.vectorV20 || esVectorAmbiente(g.vector)) continue;
        const v = mapVectorEnergetico(g.vectorV20);
        if (v && !/electric/i.test(v) && !noElectricos.includes(v)) noElectricos.push(v);
    }
    result.combustibleOtros = noElectricos.length === 1 ? noElectricos[0] : null;

    // La energía final por vector, con el MISMO criterio que el v2.0: solo los
    // que consumen y `global` = el total del vector. `vectorXml` lleva el nombre
    // que tenía ese vector en el v2.0.
    // ⚠️ El total puede salir NEGATIVO cuando la producción propia supera el
    // consumo (medido −2,48 en un CEE de la 3.1 con las placas declaradas como
    // «generador eléctrico» de 7 kW). El v2.0 también lo daba negativo a veces
    // (3 de 3.696 vectores en el corpus) y el lector lo pasa tal cual: aquí igual.
    const vectores = {};
    for (const v of x.vectores) {
        if (!v.nombreV20 || esVectorAmbiente(v.nombre)) continue;
        const calefaccion = v.cal || 0;
        const acsV = v.acs || 0;
        const refrigeracion = v.ref || 0;
        const iluminacion = v.ilu || 0;
        const suma = calefaccion + acsV + refrigeracion + iluminacion;
        const global = v.tot ?? suma;
        if (!(global > 0) && !(suma > 0)) continue;
        const nombre = mapVectorEnergetico(v.nombreV20);
        vectores[nombre] = {
            nombre,
            vectorXml: v.nombreV20,
            esElectrico: /electric/i.test(nombre),
            calefaccion, acs: acsV, refrigeracion, iluminacion,
            // `Tot` va NETO del autoconsumo de las placas (26RES080_OP71: 43,82 − 33,60 =
            // 10,22). Un 0 es que lo cubren todo: no se vuelve a la suma bruta.
            global,
        };
    }
    if (Object.keys(vectores).length > 0) result.energiaFinalVectores = vectores;

    if (cal.length && cal[0].vectorV20) result.combustibleCalefaccion = mapVectorEnergetico(cal[0].vectorV20);
    if (acs.length && acs[0].vectorV20) result.combustibleACS = mapVectorEnergetico(acs[0].vectorV20);

    // Los huecos (los lucernarios no, como en el v2.0) y TODOS los opacos.
    result.huecos = x.envolvente.huecos
        .filter((h) => String(h.tipo || '').toLowerCase() === 'hueco')
        .map((h) => ({
            nombre: h.nombre || 'Desconocido',
            superficie: h.superficie,
            transmitancia: h.transmitancia,
            factorSolar: h.factorSolar,
            orientacion: h.orientacion || 'Desconocida',
        }));
    result.opacos = x.envolvente.opacos.map((o) => ({
        nombre: o.nombre || 'Desconocido',
        tipo: o.tipo || 'Desconocido',
        superficie: o.superficie,
        transmitancia: o.transmitancia,
        orientacion: o.orientacion || 'Desconocida',
    }));

    result.generadores = leerGeneradoresDeTexto(xmlString);
    if (result.demandaCalefaccion === null) {
        throw new Error('No se ha encontrado el dato de demanda de calefacción en el XML. Asegúrate de que el archivo es un Certificado de Eficiencia Energética válido.');
    }
    return result;
}

/**
 * Mapea el VectorEnergetico del XML a los nombres internos de FACTORES_PASO
 */
function mapVectorEnergetico(xmlValue) {
    if (!xmlValue) return null;
    const map = {
        'GasoleoC': 'Gasoleo Calefacción',
        'GasNatural': 'Gas Natural',
        'ElectricidadPeninsular': 'Electricidad peninsular',
        'ElectricidadBaleares': 'Electricidad peninsular', // Simplificado
        'ElectricidadCanarias': 'Electricidad peninsular', // Simplificado
        'ElectricidadCeutaMelilla': 'Electricidad peninsular', // Simplificado
        'Butano': 'GLP',
        'Propano': 'GLP',
        'GLP': 'GLP',
        // Las etiquetas de <EnergiaFinalVectores> no son idénticas a las de
        // <VectorEnergetico>: allí es "BiomasaPellet" (sin la -e final). Sin esta entrada
        // caía al `|| xmlValue`, quedaba fuera de FACTORES_PASO y getFactorPaso devolvía 1.
        'BiomasaPellete': 'Biomasa densificada (pelets)',
        'BiomasaPellet': 'Biomasa densificada (pelets)',
        'BiomasaOtros': 'Biomasa no densificada',
        'Carbon': 'Carbón',
        'Gasoil': 'Gasoleo Calefacción',
        'Diesel': 'Gasoleo Calefacción'
        // OJO: 'Biocarburante' NO se mapea a propósito — no está en FACTORES_PASO y no
        // vamos a inventarle un factor de emisión. Se queda con su nombre del XML; la
        // energía final sí se lee (no necesita factor) y el contraste de emisiones se
        // marca como no disponible.
    };
    return map[xmlValue] || xmlValue;
}

/**
 * Convierte fecha DD/MM/YYYY a YYYY-MM-DD para inputs HTML tipo date
 */
function parseDMY(str) {
    if (!str) return null;
    // Soporta / - y . como separadores
    const parts = str.split(/[\/\-\.]/);
    if (parts.length !== 3) return null;
    const [d, m, y] = parts;
    if (!d || !m || !y) return null;
    const fullYear = y.length === 4 ? y : y.length === 2 ? `20${y}` : null;
    if (!fullYear) return null;
    return `${fullYear}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
}

/**
 * Extrae un valor numérico válido de un nodo XML
 * Ignora valores comodín como 99999999.99
 */
function getValidNumber(parentNode, tagName) {
    const findNode = (parent, tag) => {
        const exact = parent.getElementsByTagName(tag);
        if (exact.length > 0) return exact[0];
        const all = parent.getElementsByTagName('*');
        const search = tag.toLowerCase();
        for (let i = 0; i < all.length; i++) {
            if (all[i].localName.toLowerCase() === search) return all[i];
        }
        return null;
    };

    const node = findNode(parentNode, tagName);
    if (!node) return null;

    const text = node.textContent?.trim()?.replace(',', '.') || '';
    const val = parseFloat(text);
    if (isNaN(val) || val >= 9999999) return null; // Los 99999999.99 son placeholders
    return val;
}

// ─── CONSUMO Y CALIFICACIÓN DE ENERGÍA PRIMARIA NO RENOVABLE ─────────────────
//
// El indicador del que dependen las deducciones del IRPF por obras de eficiencia
// energética. Ver features/expedientes/logic/irpfEpnr.js.
//
// ⚠️ `<EnergiaPrimariaNoRenovable>` aparece DOS veces en el XML y significa cosas
// distintas: dentro de `<Consumo>` es el número (kWh/m²·año) y dentro de
// `<Calificacion>` es la letra más su escala. Un getElementsByTagName sobre el
// documento entero devuelve las dos y se cogería la que caiga primero, así que
// hay que acotar por el padre. Medido sobre un CEE real: 367,68 kWh/m²·año con
// letra E y la escala de ESE edificio (A 54,20 · B 87,80 · … · F 473,20).
//
// Todas las búsquedas van SIN distinguir mayúsculas: el XML que se guarda en
// `cee.xml_inicial`/`xml_final` pasa por el `normalizeData` del backend, que lo
// deja entero en mayúsculas (`<CONSUMO>`), y ese es justamente el que hay que
// poder releer en los expedientes antiguos.
const buscarTag = (parent, tag) => {
    if (!parent) return null;
    const exact = parent.getElementsByTagName(tag);
    if (exact.length > 0) return exact[0];
    const all = parent.getElementsByTagName('*');
    const s = tag.toLowerCase();
    for (let i = 0; i < all.length; i++) if (all[i].localName.toLowerCase() === s) return all[i];
    return null;
};

const hijosDirectos = (nodo, nombre) => Array.from(nodo?.childNodes || [])
    .filter(h => h.nodeType === 1 && String(h.localName || '').toLowerCase() === nombre);

/**
 * La LETRA global y su escala de UN indicador dentro de `<Calificacion>`.
 *
 * Sirve para los dos indicadores que el certificado califica y que el Registro
 * pide por separado: `EnergiaPrimariaNoRenovable` (consumo) y `EmisionesCO2`. No
 * son la misma letra: medido en 25RES060_71, B en emisiones y C en consumo.
 *
 * ⚠️ Los DOS nombres aparecen también FUERA de `<Calificacion>` y allí significan
 * un número: `<EmisionesCO2><Global>462.85</Global>` son kgCO2/año. Por eso se
 * acota siempre por el padre y se exige que el texto sea una letra A-G.
 */
function leerCalificacion(xmlDoc, indicador) {
    const out = { letra: null, escala: null };
    const calif = buscarTag(xmlDoc, 'Calificacion');
    const nodo = calif ? buscarTag(calif, indicador) : null;
    if (!nodo) return out;

    // La letra es hija DIRECTA (`<Global>E</Global>`). Con getElementsByTagName
    // se cogería también el <Global> de dentro de <EscalaGlobal>, que es un
    // número — de ahí que se recorran solo los hijos directos.
    for (const h of hijosDirectos(nodo, 'global')) {
        const txt = (h.textContent || '').trim().toUpperCase();
        if (/^[A-G]$/.test(txt)) { out.letra = txt; break; }
    }
    const escalaNode = buscarTag(nodo, 'EscalaGlobal');
    if (escalaNode) {
        const escala = {};
        for (const h of Array.from(escalaNode.childNodes)) {
            if (h.nodeType !== 1) continue;
            const letra = String(h.localName || '').trim().toUpperCase();
            if (!/^[A-G]$/.test(letra)) continue;
            const val = parseFloat((h.textContent || '').replace(',', '.'));
            if (!isNaN(val)) escala[letra] = val;
        }
        if (Object.keys(escala).length) out.escala = escala;
    }
    return out;
}

function leerEpnr(xmlDoc) {
    const out = {
        epnrConsumo: null, epnrLetra: null, epnrEscala: null,
        emisionesLetra: null, emisionesEscala: null,
    };

    const consumoRaiz = buscarTag(xmlDoc, 'Consumo');
    const consumo = consumoRaiz ? buscarTag(consumoRaiz, 'EnergiaPrimariaNoRenovable') : null;
    if (consumo) {
        // Hijo DIRECTO: dentro de <Consumo> no hay <EscalaGlobal>, pero se usa el
        // mismo criterio que abajo para no depender de esa suerte.
        const g = hijosDirectos(consumo, 'global')[0] || buscarTag(consumo, 'Global');
        const val = parseFloat((g?.textContent || '').replace(',', '.'));
        if (!isNaN(val) && val > 0) out.epnrConsumo = val;
    }

    const epnr = leerCalificacion(xmlDoc, 'EnergiaPrimariaNoRenovable');
    out.epnrLetra = epnr.letra;
    out.epnrEscala = epnr.escala;

    const co2 = leerCalificacion(xmlDoc, 'EmisionesCO2');
    out.emisionesLetra = co2.letra;
    out.emisionesEscala = co2.escala;

    return out;
}

/**
 * Lee SOLO el consumo de energía primaria no renovable de un XML, sin exigir
 * nada más y sin lanzar nunca.
 *
 * Existe aparte de `parseCeeXml` a propósito: aquel exige demanda de calefacción
 * y lanza si no la encuentra —es su contrato con quien sube un fichero por
 * error—, y además busca los tags con mayúsculas exactas, así que no puede releer
 * el XML ya guardado en base de datos. Esta comprobación necesita justo eso: los
 * certificados que se subieron antes de que existiera tienen el objeto parseado
 * sin este dato, pero su XML crudo sigue ahí.
 *
 * @returns {{epnrConsumo:number|null, epnrLetra:string|null, epnrEscala:object|null, superficieHabitable:number|null}}
 */
/**
 * Parsea un XML de CEE SIN exigirle nada y sin lanzar.
 *
 * Quita la declaración porque el XML guardado en base de datos pasa por el
 * `normalizeData` del backend y llega como `<?XML VERSION="1.0"?>`, que no es un
 * prólogo válido y hace que DOMParser rechace el documento entero. Un XML sin
 * prólogo se interpreta como UTF-8, que es lo que es.
 *
 * @returns {Document|null}
 */
function parseTolerante(xmlString) {
    if (!xmlString || typeof xmlString !== 'string') return null;
    try {
        const limpio = xmlString.replace(/^\uFEFF?\s*<\?xml[\s\S]*?\?>/i, '');
        const doc = new DOMParser().parseFromString(limpio, 'text/xml');
        return doc && doc.documentElement ? doc : null;
    } catch { return null; }
}

/**
 * Emisiones TOTALES del edificio por vector, en kgCO2/AÑO (absolutas, no por m²).
 *
 * De aquí sale el autoconsumo máximo declarable en el CEE: el consumo eléctrico
 * real del edificio es `TotalConsumoElectrico / factor de paso`, y no se puede
 * declarar más autoconsumo que consumo hay. Ver logic/autoconsumoMaximo.js.
 *
 * Busca SIN distinguir mayúsculas, por el mismo motivo que el resto de lectores
 * tolerantes: el XML guardado está entero en mayúsculas.
 */
export function parseEmisionesTotalesFromXml(xmlString) {
    const vacio = { emisionesTotalElectrico: null, emisionesTotalOtros: null };
    // v3.0: las dos cifras viven en <Tablas><DesgloseEmisiones>. Se leen de ahí
    // y no "del primero que aparezca": las medidas de mejora pueden ir delante.
    if (esXmlCeeV30(xmlString)) {
        const d = leerXmlCeeV30(xmlString).desglose;
        return { emisionesTotalElectrico: d.totalConsumoElectrico, emisionesTotalOtros: d.totalConsumoOtros };
    }
    const doc = parseTolerante(xmlString);
    if (!doc) return vacio;
    const buscar = (tag) => {
        const all = doc.getElementsByTagName('*');
        const t = tag.toLowerCase();
        for (let i = 0; i < all.length; i++) {
            if (all[i].localName.toLowerCase() !== t) continue;
            const v = parseFloat((all[i].textContent || '').replace(',', '.'));
            return isNaN(v) ? null : v;
        }
        return null;
    };
    return {
        emisionesTotalElectrico: buscar('TotalConsumoElectrico'),
        emisionesTotalOtros: buscar('TotalConsumoOtros')
    };
}

/**
 * Las dos LETRAS del certificado leídas del texto del .xml, SIN DOM.
 *
 * Existe porque `DOMParser` es del navegador y **en Node no está**: llamar allí a
 * `parseEpnrFromXml` no da error, devuelve vacío en silencio (su try/catch se lo
 * come), y el borrador de presentación —que compone el backend— saldría con las
 * dos casillas del apartado 06 en blanco sin que nada lo delatara.
 *
 * Se limita a las dos letras a propósito: es lo único que el backend necesita
 * releer de un certificado antiguo, y un recorrido de texto es defendible sobre
 * un tramo tan acotado como `<Calificacion>` (ninguna de sus etiquetas se anida
 * consigo misma). Todo lo demás sigue leyéndose con DOM.
 *
 * Case-insensitive: el XML guardado en BD pasa por el `normalizeData` del backend
 * y llega entero en MAYÚSCULAS.
 *
 * `test_borrador_cee.mjs` comprueba que da exactamente lo mismo que la vía con DOM.
 */
export function leerCalificacionesDeTexto(xmlString) {
    const vacio = { epnrLetra: null, emisionesLetra: null };
    if (!xmlString || typeof xmlString !== 'string') return vacio;

    // v3.0: la letra va en <Calificacion><EnergiaPrimariaNoRenovable|Emisiones>
    // <Tot>, no en <Global>, y el indicador de CO2 se llama <Emisiones>.
    if (esXmlCeeV30(xmlString)) {
        const { calificacion } = leerXmlCeeV30(xmlString);
        return { epnrLetra: calificacion.epnr, emisionesLetra: calificacion.emisiones };
    }

    // El bloque <Calificacion>: el PRIMERO, que es el del edificio objeto (las
    // medidas de mejora traen los suyos detrás). Mismo criterio que la vía con
    // DOM, donde getElementsByTagName devuelve en orden de documento.
    const abre = xmlString.search(/<Calificacion[\s>]/i);
    if (abre < 0) return vacio;
    const cierra = xmlString.toLowerCase().indexOf('</calificacion>', abre);
    const bloque = xmlString.slice(abre, cierra < 0 ? undefined : cierra);

    const letraDe = (indicador) => {
        const re = new RegExp(`<${indicador}[\\s>]([\\s\\S]*?)</${indicador}>`, 'i');
        const m = bloque.match(re);
        if (!m) return null;
        // ⚠️ Solo <Global> DIRECTO: dentro de <EscalaGlobal> hay otro <Global> que
        // es un número. Se exige por eso que el contenido sea una letra A-G.
        const g = m[1].match(/<Global>\s*([A-G])\s*<\/Global>/i);
        return g ? g[1].toUpperCase() : null;
    };

    return {
        epnrLetra: letraDe('EnergiaPrimariaNoRenovable'),
        emisionesLetra: letraDe('EmisionesCO2'),
    };
}

/**
 * Lo que pide la DEDUCCIÓN DEL IRPF de un certificado, leído del texto del .xml,
 * SIN DOM — el gemelo de `leerCalificacionesDeTexto` para la guía que compone el
 * backend (`guiaIrpfService`), donde `DOMParser` no existe.
 *
 * Solo se usa para RESCATAR lo que el objeto parseado no trae: los certificados
 * subidos antes de que existieran `epnrConsumo` o `tipoEdificio` tienen el `.xml`
 * crudo en `cee.xml_*` y sin él la guía saldría con huecos. Lo guardado manda.
 *
 * Los bloques que se recorren son acotados y ninguno se anida consigo mismo:
 *  · `<Consumo>` (el PRIMERO: las medidas de mejora traen los suyos detrás) →
 *    su `<EnergiaPrimariaNoRenovable>` → `<Global>`, un NÚMERO. ⚠️ Dentro de
 *    `<Consumo>` va antes `<FactoresDePaso><FinalAPrimariaNoRenovable>`, que es
 *    OTRA etiqueta y la expresión no la confunde.
 *  · `<Demanda><EdificioObjeto>` → `<Calefaccion>` y `<Refrigeracion>` (la
 *    deducción del 20 % compara su SUMA).
 *  · `<DatosDelCertificador><Fecha>` → la fecha del certificado (no la de
 *    `<FechaGeneracion>`, que es cuándo se guardó el fichero).
 *
 * Case-insensitive: el XML guardado en BD llega entero en MAYÚSCULAS.
 */
/**
 * El consumo ELÉCTRICO del edificio por servicio, leído del texto del `.xml`
 * SIN DOM (vale en Node): `{ cal, ref, acs, ilu }` en kWh/m²·año, la superficie
 * de cálculo (m²) y la zona climática; o null si el certificado no lo trae.
 *
 * Es el «máximo» del que habla la regla del autoconsumo de CE3X 3.2 (decisión
 * del usuario, 08/10/2026): cada mes se declara lo menor entre lo que producen
 * las placas y lo que el edificio consume de electricidad en calefacción,
 * refrigeración y ACS (y la iluminación fuera del residencial privado). El
 * reparto por meses lo hace `autoconsumoMensual.js`.
 *
 * Son los valores BRUTOS por servicio: en el v3.0 el `<Tot>` de la electricidad
 * ya descuenta las placas que el edificio tenga, y aquí no se usa. Y en el XML
 * guardado en BD (MAYÚSCULAS) se busca sin distinguir mayúsculas.
 */
export function leerConsumoElectricoDeTexto(xmlString) {
    if (!xmlString || typeof xmlString !== 'string') return null;
    const num = (v) => {
        const n = parseFloat(String(v ?? '').replace(',', '.'));
        return Number.isFinite(n) && n >= 0 && n < 99999999 ? n : null;
    };
    const etiqueta = (txt, tag) => {
        const m = String(txt || '').match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, 'i'));
        return m ? m[1] : null;
    };
    const zona = (etiqueta(xmlString, 'ZonaClimatica') || '').trim().toUpperCase() || null;

    if (esXmlCeeV30(xmlString)) {
        const x = leerXmlCeeV30(xmlString);
        const e = (x.vectores || []).find((v) => /^ELECTRICIDAD/i.test(String(v.nombre || '')));
        // <AreaRef> es la superficie de CÁLCULO (la de los kWh/m²); la útil de la
        // RD 390/2021 puede ser otra (manual de la 3.2, 6.2 y 6.3).
        const superficie = superficieCalculoV30(x);
        if (!superficie) return null;
        return { cal: e?.cal || 0, ref: e?.ref || 0, acs: e?.acs || 0, ilu: e?.ilu || 0,
                 superficie, zona, version: '3.0' };
    }

    const abre = xmlString.search(/<EnergiaFinalVectores[\s>]/i);
    if (abre < 0) return null;
    const cierra = xmlString.toLowerCase().indexOf('</energiafinalvectores>', abre);
    const efv = xmlString.slice(abre, cierra < 0 ? undefined : cierra);
    const out = { cal: 0, ref: 0, acs: 0, ilu: 0 };
    // Los cuatro vectores eléctricos del v2.0 (península, Baleares, Canarias, Ceuta y Melilla).
    for (const m of efv.matchAll(/<(Electricidad\w*)>([\s\S]*?)<\/\1>/gi)) {
        out.cal += num(etiqueta(m[2], 'Calefaccion')) || 0;
        out.ref += num(etiqueta(m[2], 'Refrigeracion')) || 0;
        out.acs += num(etiqueta(m[2], 'ACS')) || 0;
        out.ilu += num(etiqueta(m[2], 'Iluminacion')) || 0;
    }
    const superficie = num(etiqueta(xmlString, 'SuperficieHabitable'));
    if (!superficie) return null;
    return { ...out, superficie, zona, version: '2.0' };
}

/**
 * La ENERGÍA FINAL de una MEDIDA DE MEJORA del `.xml` (v3.0, CE3X 3.x), por
 * servicio: `{ cal, ref, acs, ilu, superficie, zona, nombre }` en kWh/m²·año, con
 * la MISMA forma que `leerConsumoElectricoDeTexto` para pasársela a
 * `consumoElectricoMensual`. O null.
 *
 * El XML no desglosa por vector la energía de una medida (solo la del edificio),
 * así que esto es su consumo ELÉCTRICO solo si la medida no quema nada: una
 * aerotermia que asume TODOS los servicios. Lo decide quien llama, que dice
 * también qué servicios cuenta (`servicios`): el ACS que se queda en la caldera
 * no es electricidad. Lo usa `cee_inicial.js` para dimensionar las placas del
 * conjunto «aerotermia + autoconsumo» en 2.ª fase (10/10/2026).
 *
 * @param {string} xmlString
 * @param {string|null} nombre  el del conjunto; sin él (o si no casa), el primero
 * @param {string[]} servicios  de 'cal', 'ref', 'acs' los que son electricidad
 */
export function leerConsumoDeMedidaDeTexto(xmlString, nombre = null, servicios = ['cal', 'ref', 'acs']) {
    if (!xmlString || typeof xmlString !== 'string' || !esXmlCeeV30(xmlString)) return null;
    const num = (v) => {
        const n = parseFloat(String(v ?? '').replace(',', '.'));
        return Number.isFinite(n) && n >= 0 && n < 99999999 ? n : null;
    };
    const etiqueta = (txt, tag) => {
        const m = String(txt || '').match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, 'i'));
        return m ? m[1] : null;
    };
    const bloques = [...xmlString.matchAll(/<MedidaMejora>([\s\S]*?)<\/MedidaMejora>/gi)].map(m => m[1]);
    if (!bloques.length) return null;
    const limpio = (s) => String(s || '').replace(/\s+/g, ' ').trim().toUpperCase();
    const elegido = (nombre && bloques.find(b => limpio(etiqueta(b, 'Nombre')) === limpio(nombre))) || bloques[0];
    const ind = (elegido.match(/<Indicadores>([\s\S]*?)<\/Indicadores>/i) || [])[1] || '';
    const ef = (ind.match(/<EnergiaFinal>([\s\S]*?)<\/EnergiaFinal>/i) || [])[1];
    if (!ef) return null;
    const superficie = superficieCalculoV30(leerXmlCeeV30(xmlString));
    if (!superficie) return null;
    const de = (k, tag) => (servicios.includes(k) ? num(etiqueta(ef, tag)) || 0 : 0);
    return {
        cal: de('cal', 'Cal'), ref: de('ref', 'Ref'), acs: de('acs', 'Acs'), ilu: 0,
        superficie, zona: (etiqueta(xmlString, 'ZonaClimatica') || '').trim().toUpperCase() || null,
        nombre: etiqueta(elegido, 'Nombre'), version: '3.0',
    };
}

export function leerDatosIrpfDeTexto(xmlString) {
    const out = {
        epnrConsumo: null, epnrLetra: null,
        demandaCalefaccion: null, demandaRefrigeracion: null,
        tipoEdificio: null, fechaFirma: null, refCatastral: null, superficieHabitable: null,
    };
    if (!xmlString || typeof xmlString !== 'string') return out;

    // v3.0: los mismos ocho datos, cada uno de su sitio (ver `parseCeeXmlV30`).
    // La fecha es <FechaCalificacion> — «en la que el inmueble obtiene la
    // calificación» —, que es lo que en el v2.0 era <DatosDelCertificador><Fecha>.
    if (esXmlCeeV30(xmlString)) {
        const x = leerXmlCeeV30(xmlString);
        const noNegativo = (v) => (v !== null && v >= 0 ? v : null);
        out.epnrConsumo = x.epnr.tot !== null && x.epnr.tot > 0 ? x.epnr.tot : null;
        out.epnrLetra = x.calificacion.epnr;
        out.demandaCalefaccion = noNegativo(x.demanda.cal);
        out.demandaRefrigeracion = noNegativo(x.demanda.ref);
        out.tipoEdificio = x.tipoEdificio;
        out.fechaFirma = x.fechas.calificacion;
        out.refCatastral = x.identificacion.refCatastral;
        out.superficieHabitable = superficieCalculoV30(x);
        return out;
    }

    const bloque = (txt, tag) => {
        if (!txt) return null;
        const abre = txt.search(new RegExp(`<${tag}[\\s>]`, 'i'));
        if (abre < 0) return null;
        const cierra = txt.toLowerCase().indexOf(`</${tag.toLowerCase()}>`, abre);
        return txt.slice(abre, cierra < 0 ? undefined : cierra);
    };
    const texto = (txt, tag) => {
        if (!txt) return null;
        const m = txt.match(new RegExp(`<${tag}>\\s*([^<]*?)\\s*</${tag}>`, 'i'));
        return m && m[1] ? m[1] : null;
    };
    // `99999999.99` es "no consta" en el formato de CE3X: no es un valor.
    const numero = (txt, tag) => {
        const v = parseFloat(String(texto(txt, tag) || '').replace(',', '.'));
        return isFinite(v) && v >= 0 && v < 99999999 ? v : null;
    };

    const consumo = bloque(bloque(xmlString, 'Consumo'), 'EnergiaPrimariaNoRenovable');
    const c = numero(consumo, 'Global');
    if (c != null && c > 0) out.epnrConsumo = c;
    out.epnrLetra = leerCalificacionesDeTexto(xmlString).epnrLetra;

    const dem = bloque(bloque(xmlString, 'Demanda'), 'EdificioObjeto');
    out.demandaCalefaccion = numero(dem, 'Calefaccion');
    out.demandaRefrigeracion = numero(dem, 'Refrigeracion');

    const ident = bloque(xmlString, 'IdentificacionEdificio');
    out.tipoEdificio = texto(ident, 'TipoDeEdificio');
    out.refCatastral = texto(ident, 'ReferenciaCatastral');

    const sup = numero(bloque(xmlString, 'DatosGeneralesyGeometria'), 'SuperficieHabitable');
    if (sup != null && sup > 0) out.superficieHabitable = sup;

    const f = texto(bloque(xmlString, 'DatosDelCertificador'), 'Fecha');
    const m = String(f || '').match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
    if (m) out.fechaFirma = `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;

    return out;
}

/**
 * ⚠️ Necesita `DOMParser`: en Node devuelve vacío. Ver `leerCalificacionesDeTexto`.
 * El v3.0 se lee sin DOM (`xmlCeeV30.js`), así que ése sí sale también en Node.
 */
export function parseEpnrFromXml(xmlString) {
    const vacio = {
        epnrConsumo: null, epnrLetra: null, epnrEscala: null,
        emisionesLetra: null, emisionesEscala: null, superficieHabitable: null,
    };
    try {
        if (esXmlCeeV30(xmlString)) {
            const x = leerXmlCeeV30(xmlString);
            const sup = superficieCalculoV30(x);
            return {
                epnrConsumo: x.epnr.tot !== null && x.epnr.tot > 0 ? x.epnr.tot : null,
                epnrLetra: x.calificacion.epnr,
                epnrEscala: x.escalas.epnr,
                emisionesLetra: x.calificacion.emisiones,
                emisionesEscala: x.escalas.emisiones,
                superficieHabitable: sup !== null && sup > 0 && sup < 99999 ? sup : null,
            };
        }
        const doc = parseTolerante(xmlString);
        if (!doc) return vacio;
        const out = { ...vacio, ...leerEpnr(doc) };
        const all = doc.getElementsByTagName('*');
        for (let i = 0; i < all.length; i++) {
            if (all[i].localName.toLowerCase() !== 'superficiehabitable') continue;
            const val = parseFloat((all[i].textContent || '').replace(',', '.'));
            if (!isNaN(val) && val > 0 && val < 99999) out.superficieHabitable = val;
            break;
        }
        return out;
    } catch { return vacio; }
}

