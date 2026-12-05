import { getVentanaYACHByYear, BOILER_EFFICIENCIES }
    from '../../calculator/logic/calculation.js';
import { uCe3x, periodoDeAnio, epocaDe, etiquetaPeriodo, zonaNbe }
    from '../../calculator/logic/transmitanciasCe3x.js';
import { resolverCe3x, buildMedidaMejora } from '../../expedientes/logic/ce3xFinal.js';
import { esRes080 } from '../../expedientes/logic/emisores.js';
import { PRUEBAS_CERTIFICADOR, OTROS_DATOS_MEDIDA, MEDIDA_AUTOCONSUMO,
         techoAutoconsumo, consumoMensualDelCee, recomendacionesUso } from '../../expedientes/logic/ce3xTextos.js';
import { normalizarFotovoltaica } from '../../expedientes/logic/fotovoltaica.js';
import { inversionCae } from '../../expedientes/logic/facturasCae.js';
import { normalizarAiresOportunidad } from '../../expedientes/logic/confirmacionCliente.js';
import { AUTOCONSUMO_DECLARABLE } from '../../expedientes/logic/autoconsumoMaximo.js';
import { especificaValida, kwpPara, mensualDe } from '../../expedientes/logic/produccionFv.js';
import { autoconsumoMensual, NOMBRES_MES } from '../../expedientes/logic/autoconsumoMensual.js';
import { justificacionMedida } from './justificacionMedidas.js';
import { EQUIPO_NUEVO, RENDIMIENTO_JOULE, countUnidades, esTermoElectrico }
    from '../../expedientes/logic/aerotermiaUnits.js';
import { contactoCliente, deQuienEs } from '../../../utils/contactoCliente.js';
import { esCeeDirecto } from './ceeDirecto.js';
import { resolveDacs, litrosDia, CTE_ACS, ACS_METHOD } from '../../expedientes/logic/demandaAcs.js';
import { versionCe3xDe, normativa31, normativaDeVersion, datosCe3x31, esModerna,
         plantasDelEdificio } from './versionCe3x.js';

//: La VERSIÓN de CE3X y lo que la 3.1 pide de más: vive en `versionCe3x.js`
//: (puro, sin la ficha) y se reexporta para que la pantalla lo tome de aquí.
export { VERSIONES_CE3X, VERSION_CE3X_DEFECTO, versionCe3xDe, etiquetaVersionCe3x,
         NORMATIVAS_23, NORMATIVAS_31, TITULACIONES_31, GRADOS_PROTECCION_31,
         PARTES_PROTEGIDAS_31, usosDePrograma, TIPOS_BDC_31, esModerna as esCe3xModerna }
    from './versionCe3x.js';

// ─────────────────────────────────────────────────────────────────────────────
// La ficha del certificador: lo que el `.cex` necesita ALREDEDOR de la
// envolvente medida (titular, zona climática, transmitancias) y que el motor
// no puede saber porque no está en Catastro.
//
// Es fuente única y la cargan los DOS lados: la vista, para enseñar lo que se
// va a escribir, y el backend por `import()` ESM al generar — igual que
// `cifoService` con `cifoDoc.js`. Si cada uno compusiera la suya, lo que se
// revisa en pantalla y lo que se escribe en el fichero podrían no coincidir.
//
// REGLA — las transmitancias son las de la Guía de Transmitancias de BROKERGY,
// que desde el 08/10/2026 son las que el propio CE3X 3.2 pone con «Estimados
// según antigüedad y zona climática», escritas como «Conocidas» (decisión de
// Fran). Salen de `transmitanciasCe3x.js`, la MISMA tabla que usa la
// calculadora en las simulaciones nuevas: no se copia aquí ninguna U.
//
// REGLA — lo que NO se puede derivar sale con su valor por defecto DECLARADO y
// dice que lo es (`de:`). No hay ni un dato mudo: cada valor lleva de dónde
// viene, y eso vuelve como aviso antes de firmar.
// ─────────────────────────────────────────────────────────────────────────────

//: Masa de la medianera (kg/m²): adiabática, CE3X solo la usa para la inercia
//: (la de un muro «pesado», la del `.cex` de 26RES060_186). El resto de masas
//: salen de la tabla de CE3X, con su U.
const MASA_MEDIANERA = 200;

//: El desplegable de normativa de CE3X, con sus cadenas EXACTAS. Medidas sobre
//: el corpus de 1.188 `.cex` reales (NBE-CT-79 538 · Anterior 315 · C.T.E. 140
//: · CTE 2013 40). No hay opción para el CTE 2019: un edificio de 2020 se
//: escribe como CTE 2013 aunque su U sea la de nZEB.
//: Vida util de la medida, en anos. Es la D_i de la ficha RES060 — la misma
//: con la que se calculo el CAE de este expediente.
export const VIDA_UTIL_MEDIDA = 15;
//: Vida útil de una instalación fotovoltaica (la de los módulos que garantizan los fabricantes).
export const VIDA_UTIL_FOTOVOLTAICA = 25;
//: El combustible de la caldera, corto, para el nombre de la medida de RETIRADA.
//: Copia de `COMBUSTIBLE_CORTO` de cee-engine/tools/cee_final.py: el mismo nombre
//: por los dos caminos del CEE final.
const COMBUSTIBLE_CORTO_MEDIDA = {
    'gasóleo-c': 'GASÓLEO', 'gas natural': 'GAS NATURAL', glp: 'GLP',
    carbón: 'CARBÓN', biomasadens: 'BIOMASA', 'biomasa/renovable': 'BIOMASA',
    biocarburante: 'BIOCARBURANTE', electricidad: 'ELÉCTRICA',
};

export function normativaCe3x(anio) {
    if (anio >= 2014) return 'CTE 2013';
    if (anio >= 2008) return 'C.T.E.';
    if (anio >= 1979) return 'NBE-CT-79';
    return 'Anterior';
}

/**
 * La normativa que declara la ficha, en la VERSIÓN con la que se escribe.
 *
 * Por el año, con los tramos de cada versión (cuatro en la 2.3, siete en la
 * 3.1). Lo puesto a mano MANDA, pasado a lo que entiende esa versión: un tramo
 * nuevo de la 3.1 baja a su equivalente de la 2.3, y uno de la 2.3 vale tal
 * cual en la 3.1. No mueve el cálculo (medido): solo lo que dice el certificado.
 */
export function normativaDeLaFicha(puesta, anio, version) {
    const derivada = anio ? (esModerna(version) ? normativa31(anio) : normativaCe3x(anio)) : null;
    const mano = normativaDeVersion(puesta, version);
    if (mano && mano !== derivada) return { valor: mano, de: 'puesto a mano por el certificador' };
    return { valor: derivada,
             de: anio ? `año de construcción ${anio}${esModerna(version)
                 ? ` (tramos de CE3X ${version})` : ''}` : 'sin año de construcción' };
}

/**
 * El bloque `termicas` del `.cex`.
 *
 * `particionArriba` dice dónde está el espacio no habitable, y no es un
 * detalle: el tipo de espacio y el sentido van EMPAREJADOS en CE3X —
 * 'Garaje/espacio enterrado' solo sale hacia abajo—, así que escribirlo al
 * revés no es un matiz de redacción, es un cerramiento que CE3X lee mal.
 */
/**
 * @param retoques U puestas a mano por el certificador, por elemento
 *   (`{ fachada: 1.9 }`). MANDAN sobre la tabla: él tiene el edificio delante y
 *   puede haber visto una cámara sin aislar o un proyecto que lo acredite. Cada
 *   una queda marcada como suya en `_retocadas`, que va a los avisos: un valor
 *   que no sale de la guía tiene que constar.
 */
export function transmitancias(anio, zona, { particionArriba = true, retoques, normativa } = {}) {
    //: El periodo es el que DECLARA el `.cex` (su «Normativa vigente»): es con el
    //: que CE3X calcularía sus «Estimados», así que la U y la normativa del
    //: fichero no pueden salir de dos sitios. Sin él, el del año.
    const periodo = (normativa && epocaDe(normativa)) ? normativa : periodoDeAnio(anio);
    const de = (c) => uCe3x(c, { periodo, zona }) || { u: null, masa: null };
    const r = de('fachada_aire');
    const nbe = r.zona_nbe ? `, zona NBE ${r.zona_nbe}` : '';
    const guia = `Guía de Transmitancias BROKERGY = CE3X 3.2 «Estimados según antigüedad y zona `
                 + `climática» (${etiquetaPeriodo(periodo)}, zona ${zona || '—'}${nbe}), escritas como Conocidas`;
    const conocida = (c, extra = {}) => {
        const v = de(c);
        return { u: v.u, masa: v.masa, modo: 'Conocidas', ...extra };
    };
    const inferior = conocida('particion_inferior', {
        tipo_espacio: 'Garaje/espacio enterrado', sentido: 'horizontal inferior' });
    const superior = conocida('particion_superior_otro', {
        tipo_espacio: 'Otro', sentido: 'horizontal superior' });

    const base = {
        _de: guia,
        fachada: conocida('fachada_aire'),
        // Adiabática: al otro lado hay vivienda a la misma temperatura. Si el
        // certificador sabe que hay un garaje, la marca como partición y
        // entonces sí lleva U — lo resuelve `medianeras_como_particion`.
        medianera: { u: 0, masa: MASA_MEDIANERA, modo: '(sin bloque)' },
        cubierta: conocida('cubierta_plana', { forma: 'Cubierta plana' }),
        // El suelo contra terreno va SIEMPRE 'Por defecto': de los 15.704
        // cerramientos del corpus ni uno solo lo tiene en 'Conocidas'. CE3X
        // modela el terreno aparte, y su «Por defecto» es justo esta U.
        suelo_terreno: { ...conocida('suelo_terreno'), modo: 'Por defecto' },
        // El suelo que VUELA sobre un porche abierto o un soportal: el «suelo en
        // contacto con el aire exterior» de CE3X, en 'Conocidas'.
        suelo_aire: conocida('suelo_aire'),
        // La partición horizontal: hacia ARRIBA es «Otro»; hacia ABAJO, garaje o
        // espacio enterrado, cada una con su U (el motor elige por el sentido del
        // elemento: `particion_inferior`).
        particion_superior: particionArriba ? superior : inferior,
        particion_inferior: inferior,
        particion_vertical: conocida('particion_vertical', { tipo_espacio: '' }),
    };

    const retocadas = [];
    for (const [elemento, valor] of Object.entries(retoques || {})) {
        const n = Number(valor);
        if (!base[elemento] || !Number.isFinite(n) || n < 0) continue;
        if (Math.abs(n - base[elemento].u) < 1e-9) continue;
        retocadas.push(`${ETIQUETA_U[elemento] || elemento}: ${fmtU(n)} en vez de `
                       + `${fmtU(base[elemento].u)} (puesta a mano)`);
        base[elemento] = { ...base[elemento], u: n };
        //: «Particiones» en la pantalla es UNA casilla para las horizontales:
        //: lo tecleado vale hacia arriba y hacia abajo.
        if (elemento === 'particion_superior') {
            base.particion_inferior = { ...base.particion_inferior, u: n };
        }
    }
    if (retocadas.length) base._retocadas = retocadas;
    return base;
}

//: Cómo se llama cada elemento en pantalla. El mismo rótulo en los avisos y en
//: el formulario: si no, el certificador no sabe cuál acaba de cambiar.
export const ETIQUETA_U = {
    fachada: 'Fachada',
    cubierta: 'Cubierta',
    suelo_terreno: 'Suelo',
    suelo_aire: 'Suelo al aire exterior',
    particion_superior: 'Particiones',
    particion_inferior: 'Partición inferior',
    particion_vertical: 'Partición vertical',
    medianera: 'Medianera',
};

const fmtU = n => Number(n).toFixed(2).replace('.', ',');

//: Lo que NO sale de ningún dato y decide el certificador. Los valores son los
//: de los expedientes ya emitidos (26RES060_186 y 26RES060_187 coinciden en
//: los tres), no una invención — pero siguen siendo decisiones, y por eso van
//: a la vista para que se confirmen.
export const AJUSTES_POR_DEFECTO = {
    demanda_acs: 140,
    masa_particiones: 'Pesada',
    tipo_edificio: 'Unifamiliar',
};

// ─────────────────────────────────────────────────────────────────────────────
// El PROGRAMA de CE3X: residencial, pequeño terciario o gran terciario.
//
// CE3X lo pregunta lo primero, al crear el fichero, y es lo que decide con qué
// programa se abre: va en la CABECERA del `.cex`. Medido sobre los 43 `.cex` de
// terciario del disco (29 pequeño, 14 gran) contra el residencial, lo que cambia
// es MUY poco —el motor lo resume en `tools/terciario.py`—:
//   · Datos generales: el PERFIL DE USO donde el residencial dice «Unifamiliar»,
//     y si se certifica el edificio entero o un local.
//   · La ILUMINACIÓN, que en un terciario es una instalación más, por zona.
// La envolvente, los equipos y las medidas de mejora tienen las MISMAS formas.
//
// Pequeño o gran terciario no cambia nada de lo que escribe la app: el gran
// terciario deja definir además bombas, ventiladores y torres de refrigeración
// (instalaciones complejas), que pone el certificador en CE3X.
// ─────────────────────────────────────────────────────────────────────────────
export const TIPOS_CE3X = [
    { valor: 'residencial', etiqueta: 'Residencial',
      ayuda: 'Viviendas: unifamiliares, bloques de viviendas y viviendas individuales en bloque.' },
    { valor: 'pequeno_terciario', etiqueta: 'Pequeño terciario',
      ayuda: 'Locales y edificios de servicios con instalaciones sencillas: calderas, '
           + 'bombas de calor, splits, termos. Hoteles, casas rurales, oficinas, comercios.' },
    { valor: 'gran_terciario', etiqueta: 'Gran terciario',
      ayuda: 'Edificios con instalaciones complejas: climatizadoras, fan-coils, bombas y '
           + 'ventiladores de circulación, torres de refrigeración. Hospitales, residencias grandes.' },
];

export const esTerciarioCe3x = (t) => t === 'pequeno_terciario' || t === 'gran_terciario';
export const etiquetaTipoCe3x = (t) => (TIPOS_CE3X.find(x => x.valor === t) || {}).etiqueta || t;

/**
 * El tipo que PROPONE la app, a falta de que lo diga una persona.
 *
 * Un expediente de ficha terciaria (TER100 / TER173) o una oportunidad con el
 * sector terciario declarado → pequeño terciario, que es lo que son los
 * expedientes que hay (hoteles, casas rurales, iglesias). Lo demás, residencial.
 * Es una PROPUESTA: el popup la marca y quien decide pulsa.
 */
export function tipoCe3xSugerido(expediente) {
    const num = String(expediente?.numero_expediente || '');
    const inputs = expediente?.oportunidades?.datos_calculo?.inputs
        || expediente?.oportunidad?.datos_calculo?.inputs || {};
    if (/TER\d{3}/.test(num) || inputs.sector === 'terciario') return 'pequeno_terciario';
    return 'residencial';
}

/**
 * El tipo con el que se escribe, y si lo ha ELEGIDO alguien.
 *
 * `elegido: false` es lo que hace saltar el popup. Un expediente RESIDENCIAL
 * que ya tenía trabajo guardado de antes de existir esta pregunta sigue siendo
 * residencial sin preguntar: sus `.cex` ya se generaron así y no cambian por
 * abrir la ventana.
 */
export function tipoCe3xDe(ajustes, expediente) {
    const t = ajustes?.tipo_ce3x;
    if (TIPOS_CE3X.some(x => x.valor === t)) return { tipo: t, elegido: true };
    return { tipo: tipoCe3xSugerido(expediente), elegido: false };
}

//: Las tres del desplegable «Tipo de edificio» del residencial, con sus
//: cadenas EXACTAS: medido sobre 701 `.cex` (643 · 57 · 1).
export const TIPOS_RESIDENCIAL_CE3X = ['Unifamiliar', 'Vivienda Individual', 'Bloque de Viviendas'];

//: El PERFIL DE USO del terciario: las doce cadenas del desplegable de CE3X,
//: tal cual (están en el programa; en el corpus han salido siete). Es la
//: intensidad de las cargas internas y las horas de funcionamiento.
export const PERFILES_USO_CE3X = ['Baja', 'Media', 'Alta'].flatMap(
    i => ['8h', '12h', '16h', '24h'].map(h => `Intensidad ${i} - ${h}`));

//: Si se certifica el edificio entero o un local dentro de él. 32 y 11 en el
//: corpus; en el residencial este campo va vacío.
export const AMBITOS_CE3X = ['Edificio completo', 'Local'];

//: Las ACTIVIDADES de la iluminación vistas en el corpus, con su casilla «Zona
//: de representación» —CE3X filtra el desplegable con ella, y en el corpus va
//: siempre igual para cada actividad (87 de 87)— y la iluminancia media que
//: llevan (la que CE3X propone: 200 lux en 36 de 36 habitaciones de hotel, 500
//: en 18 de 18 aulas…). La de espacios deportivos sale de UN solo registro.
//:
//: ⚠ La doble coma-espacio de «hoteles,  hostales» es de CE3X: está así en el
//: programa. Es la misma lista que `ACTIVIDADES` del motor
//: (`tools/terciario.py`), y un test lo comprueba.
export const ACTIVIDADES_ILUMINACION_CE3X = [
    { valor: 'Habitaciones de hoteles,  hostales...', representacion: true, lux: 200,
      etiqueta: 'Habitaciones de hoteles, hostales…' },
    { valor: 'Hostelería y restauración', representacion: true, lux: 200 },
    { valor: 'Religioso en general', representacion: true, lux: 200 },
    { valor: 'Tiendas y pequeño comercio', representacion: true, lux: 300 },
    { valor: 'Administrativo en general', representacion: false, lux: 500 },
    { valor: 'Aulas y laboratorios', representacion: false, lux: 500 },
    { valor: 'Habitaciones de hospital', representacion: false, lux: 100 },
    { valor: 'Salas de diagnóstico', representacion: false, lux: 500 },
    { valor: 'Espacios deportivos', representacion: false, lux: 700 },
];

//: El VEEI (W/m²·100 lux) que CE3X pone a cada lámpara en modo «Estimado».
//: Leídos del corpus, no calculados; solo las lámparas VISTAS. Es la misma
//: tabla que `LAMPARAS` del motor, y un test lo comprueba: si no, la pantalla
//: diría una potencia y el `.cex` llevaría otra.
export const LAMPARAS_CE3X = [
    { valor: 'LED', veei: 1.7543859649122806 },
    { valor: 'LED Tube (lineal)', veei: 1.238390092879257 },
    { valor: 'Fluorescencia lineal de 16 mm', veei: 1.2658227848101267 },
    { valor: 'Fluorescencia lineal de 26 mm', veei: 1.5220700152207 },
    { valor: 'Fluorescencia compacta', veei: 1.7857142857142858 },
    { valor: 'Incandescentes halógenas', veei: 7.507507507507508 },
    { valor: 'Incandescente', veei: 16.666666666666668 },
];

export const LAMPARA_POR_DEFECTO = 'LED';

//: La ventilación del inmueble (ren/h) de un TERCIARIO: fija, no por año.
export const VENTILACION_TERCIARIO = 0.8;

const actividadIlum = (v) => ACTIVIDADES_ILUMINACION_CE3X.find(a => a.valor === v) || null;
const veeiDe = (v) => (LAMPARAS_CE3X.find(l => l.valor === v) || {}).veei || null;

/**
 * La iluminación de un terciario: la del edificio y la de cada planta.
 *
 * Se guarda PLANA en los ajustes (`ilum_actividad`, `ilum_lampara`,
 * `ilum_iluminancia`) para que el popup de «antes de generar» pueda contestarla
 * igual que el resto; lo de una planta concreta, en `ilum_por_nivel` por su
 * NIVEL —el nombre de la zona lo pone el motor, que es quien la declara—.
 *
 * Devuelve lo que viaja al motor (`defecto` + `por_nivel`) y, aparte, las filas
 * que enseña la pantalla con la potencia ya calculada: P = VEEI · S · E / 100,
 * la MISMA cuenta que hace CE3X (comprobada en 80 de 80 registros).
 */
export function iluminacionCe3x(cfg, plantas = []) {
    const actividad = cfg?.ilum_actividad || null;
    const lampara = cfg?.ilum_lampara || LAMPARA_POR_DEFECTO;
    const iluminancia = Number(cfg?.ilum_iluminancia) > 0
        ? Number(cfg.ilum_iluminancia) : (actividadIlum(actividad)?.lux || null);
    const defecto = actividad ? { actividad, lampara, iluminancia } : null;

    const por_nivel = {};
    for (const [nivel, x] of Object.entries(cfg?.ilum_por_nivel || {})) {
        if (!x || typeof x !== 'object') continue;
        const act = x.actividad || actividad;
        const lamp = x.lampara || lampara;
        const lux = Number(x.iluminancia) > 0 ? Number(x.iluminancia)
            : (x.actividad ? actividadIlum(x.actividad)?.lux : iluminancia) || null;
        if (act && lamp && lux) por_nivel[nivel] = { actividad: act, lampara: lamp, iluminancia: lux };
    }

    const filas = plantas.map(p => {
        const propia = por_nivel[String(p.nivel)];
        const s = propia || defecto;
        const veei = s ? veeiDe(s.lampara) : null;
        return {
            nivel: p.nivel, planta: p.planta, superficie: p.area,
            propia: !!propia,
            ...(s || {}),
            potencia: s && veei ? Math.round(veei * p.area * s.iluminancia / 100) : null,
        };
    });
    return { defecto, por_nivel, filas };
}

/**
 * Los litros/día de ACS de un TERCIARIO, sacados de la D_ACS del expediente.
 *
 * En el terciario no hay un «140 por defecto»: la demanda va por plaza o por
 * servicio (Anexo V de la ficha) o la fija el proyecto. Pero el expediente YA la
 * tiene —es la D_ACS del CIFO, en kWh/año—, y los litros/día a 60 °C que pide
 * CE3X son esa misma cifra deshecha con la fórmula del Anejo F, sin el tramo de
 * ocupación: D = L · C_e · 365 · ΔT. Así el `.cex` y el CIFO no cuentan dos
 * demandas distintas del mismo edificio.
 *
 * El modo CTE (por dormitorios) NO sirve: es la fórmula de UNA vivienda. Ahí
 * no se deduce nada y se pregunta.
 */
export function litrosAcsDelExpediente(expediente) {
    const cee = expediente?.cee || {};
    if (litrosDia(cee) > 0) return litrosDia(cee);
    const modo = cee.acs_method || ACS_METHOD.XML;
    if (modo !== ACS_METHOD.MANUAL && modo !== ACS_METHOD.XML) return null;
    const r = resolveDacs(cee, cee.cee_final || cee.cee_inicial || {});
    if (!(r.value > 0)) return null;
    const { CALOR_ESPECIFICO, DIAS, SALTO_TERMICO } = CTE_ACS;
    return Math.round(r.value / (CALOR_ESPECIFICO * DIAS * SALTO_TERMICO));
}

// ─── La instalación que YA HAY: la caldera que se va a sustituir ─────────────

//: Cómo se llama cada combustible en el desplegable de CE3X. Están LEÍDAS de
//: `.cex` guardados por el propio CE3X con cada combustible
//: (`ejemplos/GAS_NATURAL.cex`, `CARBON.cex`, `PELLETS.cex`, `GLP.cex`), no
//: deducidas: `BiomasaDens` no se parece a nada que se hubiera adivinado, y
//: `Gasóleo-C` lleva su guion.
//:
//: REGLA — una cadena que CE3X no reconozca deja el campo vacío en el
//: certificado SIN decir nada, así que lo que no esté verificado no se escribe:
//: se avisa y lo elige el técnico, que son dos clics. Adivinarla es peor.
//:
//: ELECTRICIDAD, medida el 2026-09-28 sobre los 1.600 `.cex` del disco: una
//: caldera eléctrica se declara por EFECTO JOULE con combustible `Electricidad`
//: (5 mixtos y 66 de solo calefacción; 3 más como «Caldera Estándar») y SIN la
//: cola de la caldera —ni potencia ni aislamiento: el rendimiento nominal a
//: secas—. Por eso su generador no es `GENERADOR_CALDERA` (`GENERADOR_ELECTRICO`).
//: (`ELECTRICIDAD.cex` de los ejemplos no servía: es byte a byte `CARBON.cex`.)
const COMBUSTIBLE_CE3X = {
    gasoleo: 'Gasóleo-C',
    gas_natural: 'Gas Natural',
    carbon: 'Carbón',
    pellets: 'BiomasaDens',
    glp: 'GLP',
    electricidad: 'Electricidad',
};
const GENERADOR_ELECTRICO = 'Efecto Joule';

//: De qué combustible es cada caldera de la tabla. Ojo: el `boilerId` del
//: carbón y el de la biomasa es el MISMO (`solid_*`) —lo dice `boilerMapping`—
//: y lo que los separa es `fuelType`, que la oportunidad SÍ guarda (comprobado
//: en 26RES060_OP181: «carbon»).
function combustiblePorId(id) {
    const s = String(id || '');
    if (s.startsWith('gas_')) return 'gas_natural';
    if (s.startsWith('oil_')) return 'gasoleo';
    if (s === 'electric') return 'electricidad';
    return null;                 // solid_*: carbón o biomasa, lo dice fuelType
}

//: Lo que CE3X entiende por el tipo de equipo: los cinco `.cex` reales con
//: instalación dicen «Caldera Estándar».
const GENERADOR_CALDERA = 'Caldera Estándar';

//: El aislamiento de la caldera no se ve en la foto de una placa, así que se
//: declara el caso DESFAVORABLE — que es lo que pusieron los certificadores en
//: los dos expedientes reales. Es una hipótesis, y sale dicho.
const AISLAMIENTO_POR_DEFECTO = 'Sin aislamiento';

//: REGLA — la cola de la caldera EXISTENTE depende de la FICHA (Fran,
//: 21/10/2026, 26RES060_190). En un RES080 el ahorro sale de comparar los dos
//: certificados y la caldera va en el caso desfavorable: «Sin aislamiento» y el
//: rendimiento de combustión de la tabla. En lo demás (RES060, RES093, terciario,
//: CEE directos) el ahorro no sale del CEE y la caldera se declara como suele
//: estar: «Antigua con aislamiento medio» y al menos un 85 % de combustión (con
//: «Sin aislamiento» y el 79 % de un gasóleo, CE3X la dejaba en un 44 %
//: estacional).
const AISLAMIENTO_EXISTENTE = 'Antigua con aislamiento medio';
const REND_COMBUSTION_EXISTENTE = 85;

function colaCalderaExistente(expediente, rendTabla) {
    if (esRes080(expediente?.numero_expediente)) {
        return { aislamiento: AISLAMIENTO_POR_DEFECTO, rend: rendTabla,
                 por: 'RES080: el caso desfavorable' };
    }
    return { aislamiento: AISLAMIENTO_EXISTENTE,
             rend: Math.max(rendTabla || 0, REND_COMBUSTION_EXISTENTE),
             por: 'fuera de un RES080, como suele estar una caldera en uso' };
}

/**
 * Los litros del depósito de ACS que lleva la MEDIDA (el equipo nuevo).
 *
 * REGLA — si la obra pone acumulación de ACS, la caldera del CEE INICIAL lleva
 * ese MISMO depósito (Fran, 21/10/2026): el depósito es del edificio, el CEE
 * final lo hereda del inicial (regla 127) y así la demanda de ACS de los dos
 * certificados y de la medida es la misma.
 */
export function litrosDeLaMedida(expediente) {
    const d = resolverCe3x(expediente);
    return d?.hayAcs && d.litros > 0 ? d.litros : null;
}

const NOMBRE_COMBUSTIBLE = {
    gas_natural: 'gas natural', gasoleo: 'gasóleo', electricidad: 'electricidad',
    carbon: 'carbón', pellets: 'biomasa (pélets)', lena: 'biomasa (leña)',
};

// ─────────────────────────────────────────────────────────────────────────────
// Los desplegables de CE3X del equipo, y cuáles están COMPROBADAS.
//
// REGLA — la cadena que se escribe es la del FICHERO, no el rótulo del
// desplegable. No son la misma: «Biomasa densificada (pelets)» se guarda como
// `BiomasaDens`. Por eso cada opción lleva su etiqueta y su valor por separado.
//
// REGLA — lo que no se ha visto en un `.cex` real se OFRECE, pero se dice. No
// ofrecerlo sería peor: sin «Caldera Condensación» no se puede declarar la
// caldera más común de los últimos veinte años. Lo que se hace es marcarlo y
// sacar un aviso, para que se compruebe al abrir el fichero en CE3X.
// ─────────────────────────────────────────────────────────────────────────────
export const GENERADORES_CE3X = [
    { valor: 'Caldera Estándar', etiqueta: 'Caldera Estándar', visto: true },
    { valor: 'Bomba de Calor - Caudal Ref. Variable',
      etiqueta: 'Bomba de Calor - Caudal Ref. Variable', visto: true },
    { valor: 'Efecto Joule', etiqueta: 'Efecto Joule', visto: true },
    //: Así, SIN tilde en «Maquina»: es como lo escribe el fichero, aunque el
    //: desplegable de CE3X lo enseñe con ella.
    { valor: 'Maquina frigorífica', etiqueta: 'Máquina frigorífica', visto: true },
    { valor: 'Caldera Condensación', etiqueta: 'Caldera Condensación' },
    { valor: 'Caldera Baja Temperatura', etiqueta: 'Caldera Baja Temperatura' },
    { valor: 'Bomba de Calor', etiqueta: 'Bomba de Calor' },
    { valor: 'Equipo de Rendimiento Constante', etiqueta: 'Equipo de Rendimiento Constante' },
];

/**
 * El generador TAL Y COMO lo guarda CE3X. `generadorCe3x` (emisores.js) devuelve
 * «Bomba de calor aire-aire (split|conductos)» para distinguirlos en el TEXTO al
 * certificador, pero esa cadena no es ninguna opción del desplegable de CE3X: en
 * el `.cex` el equipo se abría con su tarjeta en blanco (26RES080_OP60). En el
 * fichero, cualquier bomba de calor que no sea una opción va como «Bomba de Calor
 * - Caudal Ref. Variable», la de los equipos de calefacción y refrigeración del
 * corpus.
 */
export function generadorDelCex(g) {
    if (GENERADORES_CE3X.some(x => x.valor === g)) return g;
    return /bomba de calor/i.test(String(g || '')) ? 'Bomba de Calor - Caudal Ref. Variable' : g;
}

export const COMBUSTIBLES_CE3X = [
    { valor: 'Gas Natural', etiqueta: 'Gas Natural', visto: true },
    { valor: 'Gasóleo-C', etiqueta: 'Gasóleo-C', visto: true },
    { valor: 'Electricidad', etiqueta: 'Electricidad', visto: true },
    { valor: 'GLP', etiqueta: 'GLP', visto: true },
    { valor: 'Carbón', etiqueta: 'Carbón', visto: true },
    //: El rótulo del desplegable dice «Biomasa densificada (pelets)» y el
    //: fichero guarda `BiomasaDens`. Es EL ejemplo de por qué esta tabla existe.
    { valor: 'BiomasaDens', etiqueta: 'Biomasa densificada (pelets)', visto: true },
    { valor: 'Biocarburante', etiqueta: 'Biocarburante' },
    { valor: 'BiomasaNoDens', etiqueta: 'Biomasa no densificada' },
];

//: Cómo declara CE3X el aislamiento de la caldera. Son las cuatro de
//: `K_ESTACIONAL` en el motor, medidas sobre el corpus.
export const AISLAMIENTOS_CE3X = [
    'Sin aislamiento', 'Antigua con mal aislamiento',
    'Antigua con aislamiento medio', 'Bien aislada y mantenida',
];

//: Los cuatro escritores de equipo que tiene el motor, con sus rótulos de CE3X
//: y qué servicios da cada uno, para AÑADIR un equipo a mano. Los otros dos del
//: diálogo —«calefacción y refrigeración» y «mixto de los tres»— no se ofrecen
//: aquí: el motor solo sabe su forma con el rendimiento CONOCIDO (el de una
//: bomba de calor), y los escribe la app desde el expediente. Van aparte, en
//: `TIPOS_BOMBA_FRIO_CE3X`.
//: `nombre` es con el que NACE el equipo al añadirlo: sin nombre no se escribe,
//: y pulsar «+ Añadir equipo de ACS» tiene que dejar el agua cubierta de un clic
//: (un termo eléctrico al 100 %), no una tarjeta que aún no cuenta. Se edita.
export const TIPOS_EQUIPO_CE3X = [
    { valor: 'ACS', etiqueta: 'Equipo de ACS', servicios: ['acs'], nombre: 'TERMO ELÉCTRICO',
      generador: 'Efecto Joule', combustible: 'Electricidad', nominal: '100.0' },
    { valor: 'calefaccion', etiqueta: 'Equipo de sólo calefacción', nombre: 'EQUIPO DE CALEFACCIÓN',
      servicios: ['calefaccion'], generador: 'Caldera Estándar' },
    { valor: 'refrigeracion', etiqueta: 'Equipo de sólo refrigeración', nombre: 'AIRE ACONDICIONADO',
      servicios: ['refrigeracion'], generador: 'Maquina frigorífica',
      combustible: 'Electricidad', nominal: '250.0' },
    { valor: 'mixto2', etiqueta: 'Equipo mixto de calefacción y ACS', nombre: 'EQUIPO MIXTO',
      servicios: ['calefaccion', 'acs'], generador: 'Caldera Estándar' },
];

//: El aviso del depósito de la aerotermia. Constante y no texto suelto: si en
//: la pestaña se le cambia el uso y deja de dar el ACS, este aviso ya no aplica
//: y se retira comparando por IDENTIDAD —nunca leyendo la frase—.
const AVISO_SIN_DEPOSITO = 'No consta el volumen del depósito de ACS: el equipo sale SIN '
    + 'acumulación. Si lo lleva, márcalo en CE3X (o ponlo en Instalación).';

/** Los avisos de la derivación que dejan de aplicar si el equipo ya no da ACS. */
const sinAvisosDeAcs = (avisos, equipo) =>
    (equipo && !tipoEquipo(equipo.slot).servicios.includes('acs')
        ? avisos.filter(a => a !== AVISO_SIN_DEPOSITO) : avisos);

//: Y el de la caldera sin nombre, que deja de ser verdad en cuanto alguien lo
//: teclea en Instalaciones: decir «va como CALDERA EXISTENTE» de un equipo que
//: sale llamado «CALDERA SERRA CALOR» es contradecir el propio fichero.
const AVISO_CALDERA_SIN_NOMBRE = 'La caldera actual no tiene marca ni modelo en el '
    + 'expediente: el equipo va como «CALDERA EXISTENTE».';

/** El equipo recién AÑADIDO: su uso y el nombre con el que nace. */
export const equipoNuevo = (slot) => {
    const t = tipoEquipo(slot);
    return { slot: t.valor, ...(t.nombre ? { nombre: t.nombre } : {}) };
};

// ─────────────────────────────────────────────────────────────────────────────
// Los AIRES ACONDICIONADOS que ya tiene la vivienda.
//
// Son equipos EXISTENTES: el CEE inicial los recoge y el final los conserva al
// copiarlo (la refrigeración nunca retira nada, regla 72). El cliente dice
// cuántos tiene al aceptar, así que se crean de un clic: uno por aparato, cada
// uno con su parte de la refrigeración —y la superficie en la misma proporción—.
//
// REGLA — CÓMO se declaran depende del negocio, y lo decide una persona:
//   · CAE (RES060…): SOLO FRÍO, máquina frigorífica, 250 % nominal — el CEE
//     inicial de 26RES060_206, hecho a mano (5 × 20 %).
//   · Deducción del IRPF (CEE directo, 2026CEE_60): CALEFACCIÓN Y
//     REFRIGERACIÓN, bomba de calor, 270 % / 250 % — ahí los aires son parte de
//     la calefacción de la vivienda.
// Se propone por el negocio y se cambia en el propio bloque.
//
// REGLA — un aire SOLO FRÍO enfría su estancia, no la casa (decisión del
// usuario, 2026-10-08): cada uno cubre ~40 m², entre el 10 % y el 25 % de la
// vivienda, y entre todos como mucho el 100 % —a partir de 4 en una casa de hasta
// 160 m²; una más grande necesita más—. Lo que no cubren lo pone CE3X con su
// sistema por defecto. Potencia de frío de cada uno: 0,1 kW por m² que sirve,
// entre 3 y 5 kW. Con frío y calor (CEE directo) se sigue repartiendo el 100 %.
// ─────────────────────────────────────────────────────────────────────────────
export const MODOS_AIRES = [
    { valor: 'refrigeracion', etiqueta: 'Solo frío',
      sub: 'Máquina frigorífica — lo de un expediente CAE' },
    { valor: 'climatizacion', etiqueta: 'Frío y calor',
      sub: 'Bomba de calor — deducción del IRPF (por los aires o las placas)' },
];

export const MAX_AIRES_CE3X = 20;

/** ¿Este equipo añadido es uno de los aires creados por el bloque? */
export const esAire = (x) => x?.aire === true;

//: Lo que cubre UN aire solo frío (la REGLA de arriba). Sin superficie, 20 %.
export const M2_POR_AIRE = 40;
export const PCT_AIRE = { min: 10, max: 25, sinSuperficie: 20 };
export const POTENCIA_AIRE_KW = { porM2: 0.1, min: 3, max: 5 };

const numAires = (n) => Math.max(1, Math.min(MAX_AIRES_CE3X, Math.round(Number(n) || 1)));

/** Enteros que suman 100 entre `n` aparatos (3 → 34 · 33 · 33). */
function repartoCien(k) {
    const base = Math.floor(100 / k);
    let resto = 100 - base * k;
    return Array.from({ length: k }, () => base + (resto-- > 0 ? 1 : 0));
}

/** El % de la refrigeración que cubre UN aire en una vivienda de `superficie` m². */
export function pctPorAire(superficie) {
    const s = Number(superficie);
    if (!(s > 0)) return PCT_AIRE.sinSuperficie;
    return Math.max(PCT_AIRE.min, Math.min(PCT_AIRE.max, Math.round(M2_POR_AIRE / s * 100)));
}

/**
 * El % de refrigeración de cada uno de los `n` aires. Solo frío: cada uno lo
 * suyo (`pctPorAire`) y, si entre todos pasan del 100 %, el 100 % repartido
 * (5 en 142 m² → 20 · 20 · 20 · 20 · 20, el CEE de 26RES060_206; 1 en 233 m² →
 * 17). Frío y calor: el 100 % repartido entre todos, como siempre.
 */
export function repartoAires(n, { superficie, modo = 'refrigeracion' } = {}) {
    const k = numAires(n);
    if (modo === 'climatizacion') return repartoCien(k);
    const p = pctPorAire(superficie);
    return k * p >= 100 ? repartoCien(k) : Array.from({ length: k }, () => p);
}

/** Potencia de frío de un aire que sirve `m2` (kW, al medio kW): 0,1 kW/m², de 3 a 5. */
export function potenciaAireKw(m2) {
    const { porM2, min, max } = POTENCIA_AIRE_KW;
    const kw = Number(m2) > 0 ? Math.round(Number(m2) * porM2 * 2) / 2 : min;
    return Math.max(min, Math.min(max, kw));
}

/**
 * Los `n` aires, listos para ir a los equipos añadidos de la fase.
 * @param {{ n: number, modo: 'refrigeracion'|'climatizacion', superficie: number }} o
 */
export function airesAcondicionados({ n, modo = 'refrigeracion', superficie } = {}) {
    const t = tipoEquipo(modo === 'climatizacion' ? 'climatizacion' : 'refrigeracion');
    const sup = Number(superficie) > 0 ? Number(superficie) : null;
    const pcts = repartoAires(n, { superficie: sup, modo: t.valor });
    const parte = (p) => (sup ? String(Math.round(sup * p) / 100) : undefined);
    return pcts.map((p, i) => {
        const eq = {
            aire: true,
            slot: t.valor,
            nombre: pcts.length > 1 ? `AIRE ACONDICIONADO ${i + 1}` : 'AIRE ACONDICIONADO',
            generador: t.generador,
            combustible: 'Electricidad',
            pct_refrigeracion: String(p),
            ...(sup ? { superficie_refrigeracion: parte(p) } : {}),
        };
        if (t.valor === 'climatizacion') {
            Object.assign(eq, {
                rend_nominal_calefaccion: t.nominal_calefaccion,
                rend_nominal_refrigeracion: t.nominal_refrigeracion,
                pct_calefaccion: String(p),
                ...(sup ? { superficie_calefaccion: parte(p) } : {}),
            });
        } else {
            eq.rend_nominal = t.nominal;
            eq.potencia_refrigeracion = String(potenciaAireKw(sup ? sup * p / 100 : null));
        }
        return eq;
    });
}

/**
 * Los aires que el cliente dijo tener, y cómo se propone declararlos.
 * CAE: `confirmacion_cliente` (del expediente o de su oportunidad) y, mientras
 * el cliente no ha contestado, los apuntados en la OPORTUNIDAD (`aires`, regla
 * en `confirmacionCliente.js`). CEE directo: el cuestionario de la oferta.
 * @returns {{ tiene: boolean, num: number|null, modo: string, de: string } | null}
 */
export function airesDelCliente(expediente) {
    const directo = esCeeDirecto(expediente);
    const conf = expediente?.instalacion?.confirmacion_cliente
        || expediente?.oportunidades?.datos_calculo?.confirmacion_cliente || null;
    const q = directo ? expediente?.documentacion?.cuestionario : null;
    let tiene = null;
    let num = null;
    let de = null;
    if (!directo && conf && (conf.aire_acondicionado === true || conf.aire_acondicionado === false)) {
        tiene = conf.aire_acondicionado;
        num = Number(conf.num_aires) || null;
        de = 'lo que confirmó el cliente al aceptar la propuesta';
    } else if (q && (q.aire_acondicionado === true || q.aire_acondicionado === false)) {
        tiene = q.aire_acondicionado;
        num = Number(q.num_aires) || null;
        //: En la obra de un certificador externo (origen `ext`) el cuestionario
        //: lo contesta él en la app, no el cliente al aceptar una oferta.
        de = expediente?.es_ext
            ? 'lo que contestó el certificador en el cuestionario de la obra'
            : 'lo que contestó el cliente al aceptar la oferta';
    } else if (!directo) {
        const op = normalizarAiresOportunidad(expediente?.instalacion?.aires
            || expediente?.oportunidades?.datos_calculo?.inputs?.aires);
        if (op) {
            tiene = op.tiene;
            num = op.num;
            de = 'lo apuntado en la oportunidad';
        }
    }
    if (tiene == null) return null;
    return {
        tiene,
        num: tiene && num > 0 ? Math.min(MAX_AIRES_CE3X, Math.round(num)) : null,
        modo: directo ? 'climatizacion' : 'refrigeracion',
        de,
    };
}

//: Los dos tipos de la AEROTERMIA QUE DA FRÍO. No se ofrecen en «+ Añadir»
//: porque el motor solo sabe su forma con el rendimiento CONOCIDO (153 mixto3 y
//: 237 climatizacion del corpus): son los que escribe la app desde el
//: expediente, y aquí solo hace falta saber cómo se llaman y qué servicios dan.
//: Excepción: el `climatizacion` ESTIMADO sí está medido (258 del corpus) — es el
//: AIRE ACONDICIONADO que también calienta, y lo crea el bloque de aires
//: (`airesAcondicionados`). Sus dos nominales son los de 2026CEE_60.
export const TIPOS_BOMBA_FRIO_CE3X = [
    { valor: 'climatizacion', etiqueta: 'Equipo de calefacción y refrigeración',
      nombre: 'AIRE ACONDICIONADO',
      servicios: ['calefaccion', 'refrigeracion'], generador: 'Bomba de Calor - Caudal Ref. Variable',
      combustible: 'Electricidad', nominal_calefaccion: '270.0', nominal_refrigeracion: '250.0' },
    { valor: 'mixto3', etiqueta: 'Equipo mixto de calefacción, refrigeración y ACS',
      servicios: ['calefaccion', 'refrigeracion', 'acs'],
      generador: 'Bomba de Calor - Caudal Ref. Variable', combustible: 'Electricidad' },
];

export const tipoEquipo = (slot) =>
    TIPOS_EQUIPO_CE3X.find(t => t.valor === slot)
    || TIPOS_BOMBA_FRIO_CE3X.find(t => t.valor === slot)
    || TIPOS_EQUIPO_CE3X[3];

/**
 * Cuánto de cada servicio cubren, SUMADOS, los equipos de una fase (y lo que el
 * CEE final conserva del inicial). Fuente única del panel «Demanda cubierta en
 * total» y del estado de la pestaña Instalaciones: CE3X NO calcula si el ACS no
 * suma exactamente el 100 % (la calefacción distinta de 100 solo la avisa).
 * Un equipo sin nombre o de un uso que no existe no cuenta (no se escribe).
 * El frío corto no es una falta: no toda la casa tiene aire.
 */
export function coberturaServicios(equipos = [], conservados = []) {
    const conocido = (slot) => TIPOS_EQUIPO_CE3X.some(t => t.valor === slot)
        || TIPOS_BOMBA_FRIO_CE3X.some(t => t.valor === slot);
    const suma = { acs: 0 };
    for (const eq of equipos || []) {
        if (!eq?.nombre || !conocido(eq.slot)) continue;
        for (const serv of tipoEquipo(eq.slot).servicios) {
            const crudo = eq[`pct_${serv}`];
            const p = crudo === undefined || crudo === null ? 100 : Number(crudo);
            suma[serv] = (suma[serv] || 0) + (Number.isFinite(p) ? p : 100);
        }
    }
    for (const c of conservados || []) {
        for (const [serv, p] of Object.entries(c?.pct || {})) {
            suma[serv] = (suma[serv] || 0) + (Number(p) || 0);
        }
    }
    const redondo = (x) => Math.round(x * 10) / 10;
    const filas = ['calefaccion', 'acs', 'refrigeracion']
        .filter(s => suma[s] !== undefined).map(s => [s, redondo(suma[s])]);
    return {
        suma, filas,
        cortos: filas.filter(([s, t]) => t < 100 && s !== 'refrigeracion').map(([s]) => s),
        pasados: filas.filter(([, t]) => t > 100).map(([s]) => s),
    };
}

/**
 * Lo que la pestaña Instalaciones dice de la cobertura, o `null` si está bien:
 * `{ estado, tono, ayuda }`, como las demás pestañas. El ACS va primero porque
 * es lo único que impide calcular.
 */
export function avisoCobertura(cob) {
    if (!cob) return null;
    const pct = (s) => `${String(cob.filas.find(([x]) => x === s)?.[1] ?? 0).replace('.', ',')} %`;
    const acs = cob.filas.find(([s]) => s === 'acs')?.[1] ?? 0;
    if (acs !== 100) {
        return { estado: `! el ACS cubre el ${pct('acs')}`, tono: 'aviso',
                 ayuda: acs > 100 ? 'CE3X pide el ACS justo al 100 %: repasa los porcentajes'
                     : 'CE3X no calcula sin el ACS al 100 %: añade el equipo que da el agua caliente' };
    }
    if (cob.pasados.length) {
        return { estado: `${cob.pasados.map(s => ROTULO_SERV[s]).join(' y ')} pasa del 100 % `
                         + `(${cob.pasados.map(pct).join(' · ')})`, tono: 'aviso',
                 ayuda: 'el certificado declararía más demanda cubierta de la que hay: repasa los porcentajes' };
    }
    if (cob.cortos.includes('calefaccion')) {
        return { estado: `calefacción cubierta al ${pct('calefaccion')}`, tono: 'aviso',
                 ayuda: 'si hay otro aparato que calienta, añádelo en Instalaciones' };
    }
    return null;
}

//: Quién da el ACS en el edificio mejorado, para la justificación de las
//: medidas (`justificacionMedidas.js`): 'bomba' si lo da lo que se instala,
//: 'electrico' si se queda un termo eléctrico que ya estaba y 'combustion' si
//: se queda una caldera. Un termo NUEVO de la medida sí electrifica el ACS:
//: cuenta como 'bomba' (el texto de siempre). 26RES060_250, 27/10/2026.
function acsTrasLaMedida(instalaciones, existentes) {
    const daAcs = e => e?.slot && tipoEquipo(e.slot).servicios?.includes('acs');
    if ((instalaciones || []).some(daAcs)) return 'bomba';
    const queda = (existentes || []).find(daAcs);
    if (!queda) return null;
    const combustible = queda.combustible || tipoEquipo(queda.slot).combustible || '';
    return /electric/i.test(combustible) ? 'electrico' : 'combustion';
}

const ROTULO_SERV = { calefaccion: 'calefacción', acs: 'ACS', refrigeracion: 'refrigeración' };
const CON_ARTICULO = { calefaccion: 'la calefacción', acs: 'el ACS',
                       refrigeracion: 'la refrigeración' };

/**
 * Si CE3X ESTIMA el rendimiento de este equipo como el de una CALDERA (con su
 * potencia, su rendimiento de combustión y su aislamiento) o con un rendimiento
 * nominal a secas.
 *
 * REGLA — lo decide el COMBUSTIBLE, no el uso ni el generador. Medido sobre los
 * 1.600 `.cex` del disco: de los 1.326 equipos ESTIMADOS de calefacción, ACS y
 * mixtos, TODOS los que queman algo llevan la cola de la caldera y TODOS los de
 * Electricidad la cola simple — también las calderas eléctricas que se declaran
 * «Caldera Estándar». Es la misma regla que aplica el motor (`_por_combustion`).
 *
 * Antes lo decidía el USO (mixto o calefacción = caldera), y eso es lo que
 * impedía cambiarlo: una caldera de gasóleo que pasa a dar SOLO el ACS seguía
 * siendo una caldera (61 equipos de ACS del corpus lo son) y se quedaba sin sus
 * campos; unos radiadores eléctricos de solo calefacción pedían una potencia y
 * un aislamiento que no tienen.
 */
export function porCombustion(eq) {
    if (eq?.rendimiento === 'conocido') return false;
    const comb = eq?.combustible || tipoEquipo(eq?.slot).combustible || '';
    return comb !== 'Electricidad';
}

/**
 * Los USOS que se le pueden dar a un equipo: qué servicios cubre.
 *
 * REGLA — solo los que el motor sabe escribir con ESA forma de rendimiento.
 * Una bomba de calor con el SCOP ensayado («conocido») puede ser cualquiera de
 * los cinco que dan calor o agua; con el rendimiento ESTIMADO, los de una
 * caldera o un termo — la calefacción con frío (`climatizacion`, `mixto3`) solo
 * está medida con el rendimiento conocido, y un registro con la forma
 * equivocada CE3X lo abre y no lo enseña.
 *
 * El equipo PRINCIPAL (el del expediente) no ofrece «solo refrigeración»: la
 * caldera o la aerotermia de la obra no se convierte en un aire acondicionado.
 */
export function usosDeEquipo(eq, { principal = false } = {}) {
    const conocido = eq?.rendimiento === 'conocido';
    //: El `climatizacion` ESTIMADO (un aire que también calienta) solo en los
    //: AÑADIDOS: está medido para una bomba de calor eléctrica, y el principal es
    //: la caldera o la aerotermia de la obra, no un split.
    const claves = conocido
        ? ['mixto3', 'climatizacion', 'mixto2', 'calefaccion', 'ACS']
        : ['mixto2', 'calefaccion', 'ACS',
           ...(principal ? [] : ['refrigeracion', 'climatizacion'])];
    return claves.map(tipoEquipo);
}

//: Los rendimientos ENSAYADOS que pide un equipo «conocido», uno por servicio.
//: El SCOP va en % (4,34 → 434), que es como lo guarda CE3X.
const rendimientosConocidos = (servicios) => servicios.map(s => `rend_${s}`);

//: Los que el MOTOR exige para escribirlo, que no son todos: un `mixto2`
//: conocido se escribe con el de calefacción aunque falte el de ACS (su casilla
//: queda en blanco, como en el corpus); los demás, todos los de sus servicios.
const rendObligatorios = (slot) => tipoEquipo(slot).servicios
    .filter(s => !(slot === 'mixto2' && s === 'acs'));

/**
 * La POTENCIA (kW) de cada servicio y el TIPO DE BOMBA DE CALOR de un equipo.
 *
 * CE3X 3.1 se las pide a todo equipo que no sea una caldera ESTIMADA —la de una
 * caldera va en su cola, y es la que su XML declara—: sin ellas califica, pero
 * no escribe el XML del certificado («Rellene potencia ACS»). No mueven el
 * cálculo (medido con su motor). Solo se toma lo que es un número mayor que 0:
 * lo que no conste lo pone el motor por defecto Y LO DICE.
 */
export function potenciasDe(x, servicios) {
    const out = {};
    for (const s of servicios || []) {
        const v = Number(String(x?.[`potencia_${s}`] ?? '').replace(',', '.'));
        if (v > 0) out[`potencia_${s}`] = String(v);
    }
    const t = x?.tipo_bdc;
    if (t !== undefined && t !== null && t !== '' && [0, 1, 2, 3].includes(Number(t))) {
        out.tipo_bdc = Number(t);
    }
    return out;
}

//: Las tres claves de potencia, para quitarlas de un equipo que ya no las lleva.
const CLAVES_POTENCIA = ['potencia_calefaccion', 'potencia_acs', 'potencia_refrigeracion'];

/**
 * Un equipo AÑADIDO a mano, con lo mínimo que el motor necesita para escribirlo.
 *
 * El caso que lo justifica: la caldera da la calefacción y la MITAD del agua, y
 * un termo eléctrico da la otra mitad. En CE3X son dos equipos, cada uno con su
 * porcentaje; aquí también. Y el otro: la caldera se deja en SOLO calefacción y
 * el agua la da un aerotermo con su COP ensayado.
 */
export function equipoAnadido(x, { superficie } = {}) {
    const avisos = [];
    const t = tipoEquipo(x?.slot);
    const nombre = String(x?.nombre || '').trim();
    const generador = String(x?.generador || t.generador || '').trim();
    const combustible = String(x?.combustible || t.combustible || '').trim();
    if (!nombre || !generador || !combustible) {
        avisos.push(`Un equipo añadido (${t.etiqueta}) no se escribe: le faltan nombre, `
                    + 'tipo de generador o combustible.');
        return { equipo: null, avisos };
    }
    //: «Solo refrigeración» no se sabe escribir con el rendimiento conocido.
    const conocido = x?.rendimiento === 'conocido' && t.valor !== 'refrigeracion';
    if (!usosDeEquipo({ rendimiento: conocido ? 'conocido' : 'estimado' })
        .some(u => u.valor === t.valor)) {
        avisos.push(`El equipo «${nombre}» no se escribe: «${t.etiqueta}» solo se sabe `
                    + `escribir con el rendimiento ${conocido ? 'estimado' : 'conocido (ensayado)'}.`);
        return { equipo: null, avisos };
    }
    const eq = { slot: t.valor, nombre, generador, combustible,
                 de: 'AÑADIDO A MANO por el certificador' };
    //: La superficie que SIRVE: la tecleada; sin ella, SU PARTE de la vivienda
    //: (superficie × % / 100), que es como las ata la pantalla de CE3X y lo que
    //: CE3X suma al calificar. Con la vivienda entera, tres aires «al 20 %» eran
    //: 384 m² de frío en una casa de 128 y CE3X no calificaba (2026EXT_2,
    //: 25/10/2026). A dos decimales HACIA ABAJO, como el motor.
    const sup = (k, kPct) => {
        if (Number(x?.[k]) > 0) return Number(x[k]);
        const p = Number(x?.[kPct]);
        return Number(superficie) > 0 && p > 0 && p < 100
            ? Math.floor(Number(superficie) * p + 1e-6) / 100 : superficie;
    };
    if (t.servicios.includes('acs')) {
        eq.superficie_acs = sup('superficie_acs', 'pct_acs');
        if (x?.pct_acs) eq.pct_acs = String(x.pct_acs);
    }
    if (t.servicios.includes('calefaccion')) {
        eq.superficie_calefaccion = sup('superficie_calefaccion', 'pct_calefaccion');
        if (x?.pct_calefaccion) eq.pct_calefaccion = String(x.pct_calefaccion);
    }
    if (t.servicios.includes('refrigeracion')) {
        eq.superficie_refrigeracion = sup('superficie_refrigeracion', 'pct_refrigeracion');
        if (x?.pct_refrigeracion) eq.pct_refrigeracion = String(x.pct_refrigeracion);
    }
    if (conocido) {
        const faltan = rendObligatorios(t.valor).filter(s => !(Number(x?.[`rend_${s}`]) > 0));
        if (faltan.length) {
            avisos.push(`El equipo «${nombre}» no se escribe: con el rendimiento conocido `
                        + `falta el de ${faltan.map(s => ROTULO_SERV[s]).join(' y ')} `
                        + '(el SCOP de su ficha, en %).');
            return { equipo: null, avisos };
        }
        eq.rendimiento = 'conocido';
        for (const k of rendimientosConocidos(t.servicios)) {
            if (Number(x?.[k]) > 0) eq[k] = String(x[k]);
        }
    } else if (t.valor === 'climatizacion') {
        // El AIRE que también calienta, ESTIMADO: dos nominales, uno por
        // servicio. Solo se sabe escribir eléctrico (una bomba de calor).
        if (porCombustion({ combustible })) {
            avisos.push(`El equipo «${nombre}» no se escribe: «${t.etiqueta}» estimado solo se `
                        + 'sabe escribir eléctrico (una bomba de calor).');
            return { equipo: null, avisos };
        }
        eq.rend_nominal_calefaccion = String(x?.rend_nominal_calefaccion || t.nominal_calefaccion);
        eq.rend_nominal_refrigeracion = String(x?.rend_nominal_refrigeracion
                                               || t.nominal_refrigeracion);
    } else if (porCombustion({ combustible })) {
        const potencia = String(x?.potencia || '').trim();
        if (!potencia) {
            avisos.push(`El equipo «${nombre}» no se escribe: una caldera necesita su `
                        + 'potencia nominal.');
            return { equipo: null, avisos };
        }
        eq.potencia = potencia;
        eq.rend_combustion = String(x?.rend_combustion || '90');
        eq.aislamiento = String(x?.aislamiento || AISLAMIENTO_POR_DEFECTO);
    } else {
        eq.rend_nominal = String(x?.rend_nominal || t.nominal || '100.0');
    }
    if (t.servicios.includes('acs') && x?.acumulacion && Number(x?.litros_acumulacion) > 0) {
        eq.acumulacion = { volumen: Number(x.litros_acumulacion) };
    }
    //: La potencia de cada servicio (CE3X 3.1). Una caldera la lleva en su cola.
    if (!porCombustion(eq)) Object.assign(eq, potenciasDe(x, t.servicios));
    return { equipo: eq, avisos };
}

const vistoEn = (lista, v) => (lista.find(x => x.valor === v) || {}).visto === true;

/**
 * El equipo que se va a escribir, con lo que el certificador haya TECLEADO
 * encima de lo derivado.
 *
 * POR QUÉ: lo derivado sale de lo que se rellenó en la oportunidad y de la placa
 * —que es mucho—, pero no de todo. Una caldera de condensación, un depósito de
 * 150 litros o un reparto al 50 % entre dos aparatos no están en ningún campo
 * del expediente, y hasta ahora la única salida era teclearlos DENTRO de CE3X.
 *
 * REGLA — lo tecleado MANDA y sale dicho en los avisos. Es un dato que va a un
 * certificado: tiene que constar que lo puso una persona y no la app.
 *
 * REGLA — con lo tecleado se puede RESCATAR un equipo que no se escribía. Si
 * falta la potencia, la instalación existente se queda fuera del `.cex`; si
 * alguien la teclea, deja de faltar. Por eso esto se aplica también cuando
 * `instalacionExistente` ha devuelto `null`.
 */
export function equipoConAjustes(equipo, ajustes, { superficie } = {}) {
    const a = ajustes || {};
    const avisos = [];
    const tocado = (k, v) => (v !== undefined && v !== null && String(v).trim() !== ''
        ? String(v).trim() : null);

    const nombre = tocado('nombre', a.nombre) || equipo?.nombre || null;
    const generador = tocado('generador', a.generador) || equipo?.generador || null;
    const combustible = tocado('combustible', a.combustible) || equipo?.combustible || null;
    const potencia = tocado('potencia', a.potencia) || equipo?.potencia || null;
    const rend = tocado('rend_combustion', a.rend_combustion) || equipo?.rend_combustion || null;

    // ⚠️ La POTENCIA, el aislamiento y el rendimiento de combustión son de la
    // COLA que CE3X usa para ESTIMAR el rendimiento estacional de una caldera.
    // Una bomba de calor declara su SCOP ENSAYADO («Conocido») y esa cola ni
    // existe en el fichero, así que no hay dónde escribirlos.
    //
    // Exigírselos dejaba el CEE FINAL **sin ninguna instalación**: la aerotermia
    // que devuelve `instalacionNueva` no trae potencia, aquí se caía a `null`, y
    // como `ajustes` viene vacío ni siquiera salía el aviso. Un certificado sin
    // generador es justo lo que esta pantalla existe para evitar.
    const conocido = (tocado('rendimiento', a.rendimiento)
                      || equipo?.rendimiento) === 'conocido';
    //: ¿La cola de una CALDERA? Lo decide el combustible (ver `porCombustion`):
    //: una caldera de gasóleo que se deja en solo ACS sigue necesitando su
    //: potencia; unos radiadores eléctricos, no.
    const combustion = !conocido && porCombustion({ combustible });
    const aislamiento = combustion ? (tocado('aislamiento', a.aislamiento)
        || equipo?.aislamiento || AISLAMIENTO_POR_DEFECTO) : null;

    //: El USO. Solo se acepta uno que el motor sepa escribir con ESTA forma de
    //: rendimiento: un `mixto3` estimado CE3X lo abriría y no lo enseñaría.
    const usos = usosDeEquipo({ rendimiento: conocido ? 'conocido' : 'estimado' },
                              { principal: true }).map(u => u.valor);
    const slot = a.slot && usos.includes(a.slot) ? a.slot
        : (usos.includes(equipo?.slot) ? equipo.slot : usos[0]);
    //: Por los SERVICIOS del tipo, no por su nombre: un `mixto3` también da ACS
    //: y con `slot === 'mixto2'` se le borraban el ACS y el depósito.
    const servicios = tipoEquipo(slot).servicios;
    const daAcs = servicios.includes('acs');
    const daCal = servicios.includes('calefaccion');
    const daFrio = servicios.includes('refrigeracion');

    //: Con el rendimiento ENSAYADO, uno por servicio que dé: el SCOP de su ficha
    //: en %. Cambiar el uso de un `mixto2` a un `mixto3` pide el de frío (el SEER),
    //: y sin él el motor no sabe escribir la casilla.
    const rendConocido = {};
    for (const k of conocido ? rendimientosConocidos(servicios) : []) {
        const v = tocado(k, a[k]) || equipo?.[k];
        if (v) rendConocido[k] = String(v);
    }
    const faltaRend = conocido
        ? rendObligatorios(slot).filter(s => !rendConocido[`rend_${s}`]) : [];

    // Sin esto el motor no sabe escribirlo, y no se inventa nada.
    const faltan = [!nombre && 'el nombre', !generador && 'el tipo de generador',
                    !combustible && 'el combustible',
                    (combustion && !potencia) && 'la potencia',
                    faltaRend.length && `el rendimiento de ${faltaRend
                        .map(s => ROTULO_SERV[s]).join(' y ')}`].filter(Boolean);
    if (faltan.length) {
        if (Object.keys(a).length) {
            avisos.push(`El equipo sigue sin escribirse: ${faltan.length === 1
                ? 'falta' : 'faltan'} ${faltan.join(', ')}.`);
        }
        return { equipo: null, falta: `falta ${faltan[0]}`, avisos };
    }

    const litros = Number(a.litros_acumulacion) > 0 ? Number(a.litros_acumulacion) : null;
    const acumula = a.acumulacion === undefined ? !!equipo?.acumulacion : !!a.acumulacion;
    //: El nominal de un equipo ELÉCTRICO estimado. Una caldera eléctrica llega de
    //: la oportunidad con su 100 % como `rend_combustion`: es el mismo número.
    const nominal = !conocido && !combustion
        ? String(tocado('rend_nominal', a.rend_nominal) || equipo?.rend_nominal
                 || rend || tipoEquipo(slot).nominal || '100.0')
        : null;

    //: La POTENCIA de cada servicio y el tipo de bomba de calor (CE3X 3.1): lo
    //: tecleado manda sobre lo derivado. Una caldera estimada no la lleva aquí:
    //: la suya es la `potencia` de su cola.
    const potServ = combustion ? {} : potenciasDe(Object.fromEntries(
        CLAVES_POTENCIA.concat('tipo_bdc').map(k => [k, tocado(k, a[k]) ?? equipo?.[k]])),
    servicios);

    const nuevo = {
        ...(equipo || {}),
        slot, nombre, generador, combustible,
        rendimiento: conocido ? 'conocido' : 'estimado',
        //: Los tres solo cuando CE3X va a estimar como caldera: ver arriba.
        ...(aislamiento ? { aislamiento } : {}),
        ...(potencia && combustion ? { potencia: String(potencia) } : {}),
        ...(rend && combustion ? { rend_combustion: String(rend) } : {}),
        ...(nominal ? { rend_nominal: nominal } : {}),
        ...rendConocido,
        // La superficie servida se puede repartir: en el `.cex` medido la caldera
        // da los 165 m² de calefacción pero solo 82,5 de ACS, porque la otra
        // mitad la da el termo.
        ...(daCal ? { superficie_calefaccion: Number(a.superficie_calefaccion) > 0
            ? Number(a.superficie_calefaccion)
            : (equipo?.superficie_calefaccion ?? superficie) } : {}),
        ...(daAcs ? { superficie_acs: Number(a.superficie_acs) > 0
            ? Number(a.superficie_acs) : (equipo?.superficie_acs ?? superficie) } : {}),
        ...(daFrio ? { superficie_refrigeracion: Number(a.superficie_refrigeracion) > 0
            ? Number(a.superficie_refrigeracion)
            : (equipo?.superficie_refrigeracion ?? superficie) } : {}),
        ...(daCal && a.pct_calefaccion ? { pct_calefaccion: String(a.pct_calefaccion) } : {}),
        ...(daAcs && a.pct_acs ? { pct_acs: String(a.pct_acs) } : {}),
        ...(daFrio && a.pct_refrigeracion ? { pct_refrigeracion: String(a.pct_refrigeracion) } : {}),
        //: El equipo nuevo SUSTITUYE también los equipos de frío que hay (una
        //: enfriadora que se quita): solo si se dice. Sin la marca, los aires
        //: existentes se quedan con su parte (regla del motor, 2026-09-24).
        ...(daFrio && a.sustituye_frio ? { sustituye_frio: true } : {}),
        ...potServ,
    };
    //: Lo que ya no corresponde se QUITA, no se deja colgando: un equipo que ha
    //: pasado a dar solo el ACS no puede seguir llevando la superficie de
    //: calefacción, ni una caldera eléctrica la potencia de una de gas.
    if (!combustion) { delete nuevo.aislamiento; delete nuevo.potencia; delete nuevo.rend_combustion; }
    //: Y al revés: una caldera estimada no lleva el bloque de potencias de la
    //: 3.1 (la suya va en la cola), ni el tipo de bomba de calor.
    if (combustion) { for (const k of CLAVES_POTENCIA) delete nuevo[k]; delete nuevo.tipo_bdc; }
    if (conocido) delete nuevo.rend_nominal;
    for (const s of ['calefaccion', 'acs', 'refrigeracion']) {
        if (servicios.includes(s)) continue;
        delete nuevo[`superficie_${s}`]; delete nuevo[`pct_${s}`];
        delete nuevo[`superficie_${s}_cruda`]; delete nuevo[`rend_${s}`];
        delete nuevo[`potencia_${s}`];
    }
    // Un equipo que no da ACS no lleva depósito.
    if (!daAcs) { delete nuevo.acumulacion; delete nuevo.acumulacion_cruda; }
    else if (acumula && litros) nuevo.acumulacion = { volumen: litros };
    else if (!acumula) delete nuevo.acumulacion;

    // ── Lo que hay que decir ────────────────────────────────────────────────
    const cambios = [];
    for (const [k, rotulo] of [['nombre', 'el nombre'], ['generador', 'el tipo de generador'],
                               ['superficie_calefaccion', 'la superficie de calefacción'],
                               ['superficie_acs', 'la superficie de ACS'],
                               ['combustible', 'el combustible'], ['potencia', 'la potencia'],
                               ['rend_combustion', 'el rendimiento de combustión'],
                               ['rend_nominal', 'el rendimiento nominal'],
                               ['rendimiento', 'cómo se da el rendimiento'],
                               ['rend_calefaccion', 'el rendimiento de calefacción'],
                               ['rend_acs', 'el rendimiento de ACS'],
                               ['rend_refrigeracion', 'el rendimiento de refrigeración'],
                               ['aislamiento', 'el aislamiento'], ['slot', 'el uso del equipo'],
                               ['pct_calefaccion', 'el % de calefacción'],
                               ['pct_acs', 'el % de ACS'],
                               ['superficie_refrigeracion', 'la superficie de refrigeración'],
                               ['pct_refrigeracion', 'el % de refrigeración'],
                               ['acumulacion', 'la acumulación'],
                               ['litros_acumulacion', 'los litros del depósito'],
                               ['potencia_calefaccion', 'la potencia de calefacción'],
                               ['potencia_acs', 'la potencia de ACS'],
                               ['potencia_refrigeracion', 'la potencia de refrigeración'],
                               ['tipo_bdc', 'el tipo de bomba de calor']]) {
        if (a[k] !== undefined && a[k] !== null && a[k] !== '') cambios.push(rotulo);
    }
    if (cambios.length) {
        avisos.push(`Instalación «${nombre}»: ${cambios.join(', ')} ${cambios.length === 1
            ? 'lo ha puesto' : 'los ha puesto'} a mano el certificador.`);
    }
    //: Cambiar el USO no es un retoque más: puede dejar servicios sin equipo, y
    //: eso es lo que CE3X no deja pasar («la instalación de ACS no está bien
    //: definida»). Qué deja se devuelve en ESTRUCTURA: si queda sin cubrir lo
    //: sabe quien ve TODOS los equipos (`avisoCambioDeUso`), no este.
    const deja = (a.slot && a.slot === slot && equipo?.slot && equipo.slot !== slot)
        ? tipoEquipo(equipo.slot).servicios.filter(s => !servicios.includes(s)) : null;
    if (!vistoEn(GENERADORES_CE3X, generador)) {
        avisos.push(`El generador «${generador}» no se ha comprobado en ningún .cex real: `
                    + 'ábrelo en CE3X y mira que lo reconozca en Instalaciones.');
    }
    if (!vistoEn(COMBUSTIBLES_CE3X, combustible)) {
        avisos.push(`El combustible «${combustible}» no se ha comprobado en ningún .cex real: `
                    + 'ábrelo en CE3X y mira que lo reconozca en Instalaciones.');
    }
    for (const [k, rotulo] of [['pct_calefaccion', 'calefacción'], ['pct_acs', 'ACS'],
                               ['pct_refrigeracion', 'refrigeración']]) {
        const v = Number(nuevo[k]);
        if (v > 0 && v < 100) {
            avisos.push(`El equipo cubre el ${v} % de la demanda de ${rotulo}: el resto lo `
                        + 'tiene que dar otro equipo (se añade en Instalaciones).');
        }
    }
    if (daAcs && acumula && !litros && !nuevo.acumulacion) {
        avisos.push('Se ha marcado que lleva acumulación pero no constan los litros: el '
                    + 'equipo sale SIN depósito.');
    }
    return { equipo: nuevo, avisos,
             ...(deja ? { cambioDeUso: { nombre, de: equipo.slot, a: slot, deja } } : {}) };
}

/**
 * El aviso de un CAMBIO DE USO, dicho con TODOS los equipos delante.
 *
 * «La caldera pasa a solo calefacción» es un hecho que se dice siempre (lo ha
 * cambiado una persona); «queda sin cubrir el ACS» solo si es verdad. Con el
 * termo ya añadido no lo es, y un aviso que sale aunque esté resuelto enseña a
 * no leer los avisos.
 */
export function avisoCambioDeUso(cambio, otros = []) {
    if (!cambio) return null;
    const cubren = new Set(otros.flatMap(o => o?.servicios
        || tipoEquipo(o?.slot).servicios));
    const sinCubrir = cambio.deja.filter(s => !cubren.has(s));
    return `«${cambio.nombre}» pasa a ser «${tipoEquipo(cambio.a).etiqueta}»`
        + (sinCubrir.length
            ? `: queda sin cubrir ${sinCubrir.map(s => CON_ARTICULO[s]).join(' y ')} — añade `
              + `en Instalaciones el equipo que ${sinCubrir.length > 1 ? 'los' : 'lo'} da.`
            : '.');
}

/**
 * La caldera existente, como equipo de CE3X.
 *
 * Sale de lo que YA se rellenó en la oportunidad: el tipo de caldera con su
 * rendimiento (`rendimiento_id`, que es el `boilerId` del funnel), el
 * combustible (`fuelType`) y si da también el ACS. Lo que no consta no se
 * escribe y se dice — aquí no se inventa un equipo.
 *
 * Devuelve `{ equipo, avisos }`; `equipo` es `null` cuando falta algo sin lo
 * que el motor no puede escribirlo.
 */
export function instalacionExistente({ expediente, superficie, litros = null } = {}) {
    const inst = expediente?.instalacion || {};
    const caldera = inst.caldera_antigua_cal || {};
    const inputs = expediente?.oportunidades?.datos_calculo?.inputs
        || expediente?.oportunidad?.datos_calculo?.inputs || {};
    const avisos = [];

    const rendId = caldera.rendimiento_id;
    if (rendId === 'sin_calefaccion') {
        return { equipo: null, falta: 'sin calefacción',
                 avisos: ['La vivienda no tiene calefacción: el .cex sale sin equipo existente.'] };
    }
    if (!rendId) {
        return { equipo: null, falta: 'falta el tipo de caldera',
                 avisos: ['No consta el tipo de caldera actual: la instalación existente '
                          + 'se pone en CE3X.'] };
    }

    const fila = BOILER_EFFICIENCIES.find(b => b.id === rendId);
    if (!fila) return { equipo: null, falta: 'caldera desconocida',
                        avisos: [`Caldera «${rendId}» desconocida.`] };

    // El GLP (propano/butano) NO tiene fila propia en `BOILER_EFFICIENCIES`: se
    // declara con una de gas, así que el `rendimiento_id` diría «gas natural» de
    // una caldera de propano. Cuando la oportunidad lo dice expresamente, manda
    // ella — es el dato que se preguntó, no uno deducido del prefijo.
    const porId = combustiblePorId(rendId);
    const clave = (porId === 'gas_natural' && inputs.fuelType === 'glp')
        ? 'glp'
        : (porId || inputs.combustibleSolido || inputs.fuelType || null);
    const combustible = COMBUSTIBLE_CE3X[clave];
    if (!combustible) {
        avisos.push('La instalación existente no se escribe: falta cómo se llama '
            + `«${NOMBRE_COMBUSTIBLE[clave] || 'ese combustible'}» en el desplegable de `
            + 'CE3X. Ponla al abrirlo.');
        return { equipo: null, falta: 'falta el combustible', avisos };
    }

    // El rendimiento de COMBUSTIÓN sale de la MISMA tabla que usó la simulación;
    // fuera de un RES080 con un mínimo del 85 % (ver `colaCalderaExistente`).
    const rendTabla = Math.round((fila.value || 0) * 100);
    const cola = colaCalderaExistente(expediente, rendTabla);
    const rend = combustible === 'Electricidad' ? rendTabla : cola.rend;
    // `potencia_caldera` ya existe en Instalación: es la potencia nominal de la
    // caldera existente, que en un RES093 se teclea para la base del Cb. Es el
    // MISMO número, así que se mira también aquí — si no, un expediente que ya
    // lo tiene escrito volvería a pedirlo. `potencia_caldera_kw` es donde lo
    // deja el lector de la placa.
    const potenciaDeclarada = positivo(inst.potencia_caldera_kw)
        || positivo(inst.potencia_caldera)
        || positivo(inputs.potenciaCaldera);
    // Sin potencia declarada se pone la que CE3X trae por defecto al crear un
    // equipo (24 kW): es lo mismo que saldría tecleándolo allí, y así la caldera
    // se escribe en vez de quedarse fuera del `.cex`. Se AVISA: el dato bueno
    // está en la placa.
    const potencia = potenciaDeclarada || POTENCIA_CALDERA_POR_DEFECTO;

    const daAcs = inst.misma_caldera_acs !== false;
    const litrosMedida = litrosDeLaMedida(expediente);
    const depositoLitros = litrosMedida || litros;
    const nombre = [caldera.marca, caldera.modelo].filter(Boolean).join(' ').trim();
    //: Una caldera ELÉCTRICA no tiene combustión: su rendimiento es el nominal
    //: (el 100 % de la tabla) y no declara ni potencia ni aislamiento.
    const electrica = combustible === 'Electricidad';

    const equipo = {
            slot: daAcs ? 'mixto2' : 'calefaccion',
            nombre: (nombre ? `CALDERA ${nombre}` : 'CALDERA EXISTENTE').toUpperCase(),
            generador: electrica ? GENERADOR_ELECTRICO : GENERADOR_CALDERA,
            combustible,
            ...(electrica ? {
                rend_nominal: String(rend || 100),
                //: Una caldera ELÉCTRICA no tiene cola de caldera: CE3X 3.1 le
                //: pide la potencia por servicio. Si consta, es la misma.
                ...(potenciaDeclarada ? {
                    potencia_calefaccion: String(potenciaDeclarada),
                    ...(daAcs ? { potencia_acs: String(potenciaDeclarada) } : {}),
                } : {}),
            } : {
                aislamiento: cola.aislamiento,
                rend_combustion: String(rend),
                ...(potencia ? { potencia: String(potencia) } : {}),
            }),
            superficie_calefaccion: superficie,
            ...(daAcs ? { superficie_acs: superficie } : {}),
            // El DEPÓSITO es del edificio, no de la caldera. Si la medida lleva
            // acumulación, es ESE (`litrosDeLaMedida`); si no, lo contesta el
            // certificador antes de generar. Sin ninguno, el equipo sale sin
            // acumulación y el CEE final lo hereda así.
            ...(daAcs && depositoLitros > 0 ? { acumulacion: { volumen: depositoLitros } } : {}),
            de: electrica ? `de la oportunidad: ${fila.label}.`
                : `de la oportunidad: ${fila.label}. Aislamiento «${cola.aislamiento}» y `
                + `${rend} % de combustión (${cola.por}) — CONFIRMAR EN VISITA.`,
            //: De DÓNDE sale cada dato, para la chapa «Origen» de Instalaciones
            //: (`ORIGEN_CAMPO` en PanelesFicha): la potencia leída de la placa
            //: es firme; el aislamiento y los rendimientos, de su tipo.
            origen: {
                nombre: nombre ? 'expediente' : 'defecto',
                generador: 'tipo', combustible: 'oportunidad', slot: 'oportunidad',
                ...(potenciaDeclarada
                    ? Object.fromEntries(['potencia', 'potencia_calefaccion', 'potencia_acs']
                        .map(k => [k, positivo(inst.potencia_caldera_kw) ? 'placa' : 'expediente']))
                    : { potencia: 'defecto' }),
                rend_combustion: 'tipo', aislamiento: 'tipo', rend_nominal: 'tipo',
                ...(depositoLitros > 0
                    ? { acumulacion: 'expediente', litros_acumulacion: 'expediente' } : {}),
            },
    };

    if (electrica) {
        avisos.push(`Instalación existente: ${fila.label} → efecto Joule, electricidad, `
            + `${rend || 100} % de rendimiento nominal. Sale de lo que se puso en la `
            + 'oportunidad: compruébalo con la placa.');
        return { equipo, avisos };
    }
    if (!potenciaDeclarada) {
        avisos.push(`No consta la potencia de la caldera actual: va con ${
            POTENCIA_CALDERA_POR_DEFECTO} kW, la que CE3X pone por defecto. La buena `
            + 'está en su placa: si hay foto, pulsa «Leer la placa» o tecléala.');
    }

    // El aviso lo lee una persona en castellano: coma decimal. El valor que va al
    // `.cex` conserva el punto, que es lo que escribe CE3X en sus ficheros (`V24.0`).
    avisos.push(`Instalación existente: ${fila.label} → ${rend} % de combustión, `
        + `${combustible}, ${String(potencia).replace('.', ',')} kW, aislamiento `
        + `«${cola.aislamiento}». Sale de lo que se puso en la oportunidad: compruébalo `
        + 'con la placa.');
    if (daAcs && litrosMedida) {
        avisos.push(`Depósito de ACS de la caldera: ${litrosMedida} l, los MISMOS que lleva la `
            + 'medida de mejora (y heredará el CEE final).');
    }
    if (!nombre) avisos.push(AVISO_CALDERA_SIN_NOMBRE);

    return { equipo, avisos };
}

const positivo = v => (Number(v) > 0 ? Number(v) : null);

//: La potencia con la que CE3X crea un «Equipo de sólo calefacción» / mixto
//: nuevo (Potencia nominal 24.0 kW). Es el respaldo cuando el expediente no la
//: declara.
export const POTENCIA_CALDERA_POR_DEFECTO = 24;

/**
 * El equipo NUEVO, para el CEE FINAL: la aerotermia que sustituye a la caldera.
 *
 * En una RES060 el CEE final es el inicial con UN solo cambio: la caldera sale y
 * entra la bomba de calor. Comprobado sobre 26RES060_186 comparando pickle a
 * pickle el `.cex` que generó la app con el que el certificador guardó a mano
 * desde CE3X: de los 15 pickles, el ÚNICO que cambia de contenido es el 4 (las
 * instalaciones). La envolvente, las transmitancias, el técnico y las imágenes
 * son literalmente los mismos.
 *
 * REGLA — los datos NO se vuelven a deducir aquí: salen de `resolverCe3x`, que
 * es lo que ya alimenta el popup «Datos del equipo» y el encargo al
 * certificador. Si esta función dedujera el SCOP o el nombre por su cuenta, el
 * `.cex` podría declarar un equipo distinto del que se le dice por WhatsApp que
 * teclee.
 *
 * REGLA — el rendimiento va como CONOCIDO, no estimado. Un SCOP viene ensayado
 * en la ficha del fabricante: CE3X no tiene nada que calcular. Medido sobre los
 * 1.506 `.cex` de producción, 132 de los 138 equipos mixtos con bomba de calor
 * lo declaran así.
 */
export function instalacionNueva({ expediente, superficie, modelos = {},
                                   existentes = null, delFichero = false,
                                   termoSiRetira = false } = {}) {
    const avisos = [];
    // ⚠️ CON el catálogo. Iba `{}`, y entonces todo lo que vive en el modelo y
    // no se sella en el expediente —el SEER— salía como si faltara.
    const d = resolverCe3x(expediente, { modelos });
    if (!d) {
        //: A dónde se manda a rellenarlo depende del negocio: un CEE contratado
        //: suelto no tiene módulo «Instalación» —no hay obra que describir—, y su
        //: equipo se teclea en la pestaña de esta misma ventana. Mandar a una
        //: pantalla que no existe es peor que no decir nada.
        return { equipo: null, falta: 'falta la aerotermia',
                 avisos: ['No consta el equipo nuevo: el .cex final sale sin instalación. '
                          + (esCeeDirecto(expediente)
                              ? 'Tecléalo en la pestaña Instalaciones.'
                              : expediente?.es_oportunidad
                              ? 'Elígela en la calculadora de la oportunidad.'
                              : 'Rellénala en Instalación.')] };
    }

    // En una HIBRIDACIÓN la caldera NO se retira: en CE3X son DOS generadores
    // repartiéndose la demanda, y escribir solo la bomba declararía un edificio
    // que no existe y con el 100 % de la cobertura. Hace falta la caldera tal y
    // como se escribe en esta misma fase y el reparto calculado; sin una de las
    // dos cosas no se compone y se dice cuál falta.
    // En el CEE FINAL la caldera que se queda es la del FICHERO que se copia, y
    // ahí no hace falta saber cuál es: se conserva su registro tal cual —con sus
    // rendimientos, su aislamiento y su depósito, como los dejó CE3X— y solo se
    // le cambia su parte de la demanda. Lo hace el motor (`conservar`), que es
    // quien tiene el `.cex` delante.
    if (d.hibridacion && !delFichero && !existentes?.length) {
        return { equipo: null, falta: 'hibridación: se monta a mano',
                 avisos: ['Es una HIBRIDACIÓN: la caldera se queda y son dos generadores '
                          + 'en CE3X. Aquí no consta cuál es la que sigue dando servicio, '
                          + 'así que no se compone — móntalo a mano.'] };
    }
    if (d.hibridacion && !d.repartoValido) {
        return { equipo: null, falta: 'hibridación: falta el reparto',
                 avisos: ['Es una HIBRIDACIÓN y el reparto de demanda entre la bomba y la '
                          + 'caldera no se ha podido calcular: falta la potencia de la '
                          + 'bomba (o la de la caldera, según la base). Sin él, escribir '
                          + 'la bomba al 100 % declararía una sustitución que no es.'] };
    }

    const rendCal = Math.round((d.scopCal || 0) * 100);
    const rendAcs = Math.round((d.scopAcs || 0) * 100);
    if (!rendCal) {
        return { equipo: null, falta: 'falta el SCOP',
                 avisos: ['La aerotermia no tiene SCOP en el expediente: sin él no se '
                          + 'puede declarar su rendimiento y la instalación no se escribe.'] };
    }

    // Un solo equipo MIXTO cuando la misma máquina hace las dos cosas; si no,
    // el de calefacción y se avisa de que el ACS va aparte.
    const mixto = d.acsEnMismoEquipo && rendAcs > 0;
    if (d.acsEnMismoEquipo && !rendAcs) {
        avisos.push('La aerotermia produce también el ACS pero no consta su SCOP_dhw: '
                    + 'se escribe como equipo de SOLO calefacción. Ponlo en Instalación.');
    }
    const acs = equipoDeAcs(d, superficie);
    avisos.push(...acs.avisos);
    if (d.acsFlagContradice) {
        avisos.push('El expediente dice «misma aerotermia para ACS» y a la vez declara otra '
                    + 'máquina. Se ha escrito lo que dicen los equipos: compruébalo.');
    }

    // El depósito NO se inventa: 123 de los 138 equipos con bomba de calor del
    // corpus van sin acumulación, y los litros son un dato del expediente. Si no
    // constan, se dice — es una casilla de CE3X que hay que marcar a mano.
    //
    // Y cuelga de la máquina que calienta el agua: si el ACS va aparte, el
    // depósito es SUYO (lo pone `equipoDeAcs`), no del equipo de calefacción —
    // que además es un slot de 9 campos, sin sitio donde escribirlo.
    const acumulacion = (d.litros > 0 && !d.acsAparte) ? { volumen: d.litros } : null;
    if (mixto && !acumulacion) avisos.push(AVISO_SIN_DEPOSITO);

    avisos.push(`Instalación nueva: ${d.nombre} → ${rendCal} % en calefacción`
        + (mixto ? ` y ${rendAcs} % en ACS` : '')
        + (d.conFrio && Number(d.seer) > 0
            ? `, ${Math.round(Number(d.seer) * 100)} % en refrigeración (SEER, la unidad `
              + 'terminal da frío)' : '')
        + `${acumulacion ? `, con depósito de ${d.litros} l` : ''}. `
        + 'Sale de la aerotermia del expediente: compruébalo con su ficha técnica.');

    // En una sustitución la bomba cubre toda la demanda. En una HIBRIDACIÓN se
    // reparte con la caldera según el C_b, y el reparto es el MISMO en
    // calefacción y en ACS — es lo que hizo el certificador en el `.cex` de
    // 26RES093_8, del que sale esta regla.
    const pct = d.hibridacion ? (d.pctCal ?? 100) : 100;
    const sup = reparteSuperficie(superficie, pct);

    // ── ¿Da FRÍO? Lo decide la UNIDAD TERMINAL, no la máquina ──────────────
    // Con suelo radiante (o splits/conductos) la aerotermia refresca, y en CE3X
    // el equipo es «mixto de calefacción, refrigeración y ACS» (`mixto3`) o de
    // «calefacción y refrigeración» (`climatizacion`) si el ACS no es suyo.
    // Con RADIADORES no hay modo frío aunque la máquina sea reversible: se queda
    // en mixto2 / calefacción. Es el mismo criterio que el encargo al
    // certificador (`emisorDaFrio` en ce3xFinal.js), así que el `.cex` y el
    // WhatsApp no pueden contar dos cosas distintas.
    //
    // Medido sobre el `.cex` que el certificador guardó para 26RES060_198
    // (suelo radiante + ACS): un solo `mixto3` con ['310', '623', '416'], los
    // tres servicios al 100 % sobre la misma superficie.
    //
    // La refrigeración NO se reparte con el C_b: la caldera que se queda en una
    // hibridación no da frío, así que ese servicio es entero de la bomba.
    const rendRef = d.conFrio ? Math.round((Number(d.seer) || 0) * 100) : 0;
    const conFrio = d.conFrio && rendRef > 0;
    if (d.conFrio && !rendRef) {
        //: Sin SEER en el catálogo vale el EER de la ficha técnica (decisión del
        //: usuario, 08/10/2026, 26RES060_178): se guarda como SEER en el modelo.
        avisos.push('La unidad terminal da frío pero el equipo no tiene SEER en el catálogo: '
                    + 'se escribe SIN refrigeración. Ponlo en la ficha del modelo (si la ficha '
                    + 'técnica no da SEER, su EER) y regenera.');
    }
    const slotBomba = conFrio
        ? (mixto ? 'mixto3' : 'climatizacion')
        : (mixto ? 'mixto2' : 'calefaccion');

    const bomba = {
        slot: slotBomba,
        nombre: d.nombre,
        generador: generadorDelCex(d.generadorBdc),
        //: 138 de 138 en el corpus. Una bomba de calor va con electricidad.
        combustible: 'Electricidad',
        rendimiento: 'conocido',
        rend_calefaccion: String(rendCal),
        ...(mixto ? { rend_acs: String(rendAcs) } : {}),
        ...(conFrio ? { rend_refrigeracion: String(rendRef),
                        superficie_refrigeracion: Number(superficie) || 0,
                        pct_refrigeracion: '100' } : {}),
        superficie_calefaccion: sup,
        ...(mixto ? { superficie_acs: sup, pct_acs: String(pct) } : {}),
        pct_calefaccion: String(pct),
        ...(acumulacion ? { acumulacion } : {}),
        //: La potencia de la MÁQUINA en cada servicio que da (CE3X 3.1 la pide
        //: para el XML): la del ACS es la misma máquina; la de frío, su potencia
        //: frigorífica. Entera aunque se reparta la demanda: es la del aparato.
        ...potenciasDe({ potencia_calefaccion: d.potenciaCal,
                         potencia_acs: mixto ? d.potenciaCal : null,
                         potencia_refrigeracion: conFrio ? d.potenciaFrio : null,
                         tipo_bdc: d.tipoBdc },
                       tipoEquipo(slotBomba).servicios),
        //: De DÓNDE sale cada dato (chapa «Origen» de Instalaciones): del
        //: catálogo (EPREL/Keymark) si el expediente declara el modelo; si
        //: aún es la genérica de la simulación, todo es SIMULADO.
        origen: (() => {
            const de = expediente?.instalacion?.aerotermia_cal?.generica ? 'simulado' : null;
            return {
                nombre: de || 'expediente', slot: de || 'expediente', generador: de || 'catalogo',
                combustible: 'tipo', rendimiento: 'tipo',
                ...Object.fromEntries(['rend_calefaccion', 'rend_acs', 'rend_refrigeracion',
                    'potencia_calefaccion', 'potencia_acs', 'potencia_refrigeracion', 'tipo_bdc']
                    .map(k => [k, de || 'catalogo'])),
            };
        })(),
        de: expediente?.instalacion?.aerotermia_cal?.generica
            ? 'de lo SIMULADO en la oportunidad: el expediente aún no declara la aerotermia.'
            : 'de la aerotermia declarada en el expediente (la misma que el '
              + 'popup «Datos del equipo» y el encargo al certificador).',
    };

    // ── Una CASCADA son N generadores en CE3X, no uno ───────────────────────
    // REGLA — cada máquina se escribe con SU SCOP y SU potencia, y la demanda
    // se reparte a PARTES IGUALES (2026-10-20, Fran, 26RES060_226: dos
    // viviendas con una referencia catastral, una SIME de 8 kW y otra de 10 kW;
    // «a efectos reales son dos casos: tienen que aparecer las dos»). Iba UN
    // equipo con el nombre de las dos, la potencia sumada y el SCOP del peor
    // (el aplicado al ahorro CAE, que sigue siéndolo). En una HIBRIDACIÓN no:
    // el reparto con la caldera ya es el C_b y se queda como estaba.
    const unidades = !d.hibridacion && (d.unidadesCal || []).length > 1 ? d.unidadesCal : null;
    const bombas = unidades ? unidades.map((u, i) => {
        const p = partesIguales(unidades.length)[i];
        const supU = reparteSuperficie(superficie, p);
        const rendU = Math.round((u.scop || d.scopCal || 0) * 100) || rendCal;
        const rendRefU = conFrio ? (Math.round((Number(u.seer) || Number(d.seer) || 0) * 100) || rendRef) : 0;
        const { acumulacion: _dep, ...sinDeposito } = bomba;
        return {
            ...sinDeposito,
            nombre: u.nombre || bomba.nombre,
            rend_calefaccion: String(rendU),
            superficie_calefaccion: supU,
            pct_calefaccion: String(p),
            ...(mixto ? { superficie_acs: supU, pct_acs: String(p) } : {}),
            ...(conFrio ? { rend_refrigeracion: String(rendRefU), superficie_refrigeracion: supU,
                            pct_refrigeracion: String(p) } : {}),
            //: El depósito es UNO y va con la primera (el expediente declara
            //: unos litros, no unos por máquina).
            ...(acumulacion && i === 0 ? { acumulacion } : {}),
            ...potenciasDe({ potencia_calefaccion: u.potencia,
                             potencia_acs: mixto ? u.potencia : null,
                             potencia_refrigeracion: conFrio ? u.potenciaFrio : null,
                             tipo_bdc: d.tipoBdc },
                           tipoEquipo(slotBomba).servicios),
        };
    }) : null;
    if (bombas) {
        avisos.push(`CASCADA: ${bombas.length} aerotermias, cada una como un generador con su `
            + `SCOP y su potencia, repartiéndose la demanda a partes iguales `
            + `(${bombas.map(b => `${b.nombre} ${b.pct_calefaccion} %`).join(' · ')}).`);
    }

    // La caldera que se queda. En una MEDIDA DE MEJORA se copia la que escribe
    // el CEE de esa fase; en el CEE FINAL no viaja aquí — la conserva el motor
    // del propio fichero que se está copiando.
    const caldera = (d.hibridacion && !delFichero)
        ? calderaHibrida(existentes, superficie, 100 - pct, avisos, { bombaDaAcs: mixto }) : null;
    if (d.hibridacion && delFichero) {
        avisos.push(`HIBRIDACIÓN: la caldera NO se retira del CEE final. Se conserva la `
            + `del .cex que se copia —tal y como la dejó CE3X— cubriendo el ${100 - pct} % `
            + `de la demanda, y la bomba el ${pct} % (coeficiente de bivalencia C_b).`);
    }

    // ── El ACS cuando NO se cambia y la caldera que se retira lo daba ────────
    // Criterio de Fran (2026-09-29) para la MEDIDA DE MEJORA: si la caldera
    // daba calefacción y ACS y se retira, pero la obra no toca el ACS, el agua
    // caliente del edificio mejorado la da un TERMO ELÉCTRICO. Sin esto, el
    // motor conserva la caldera solo para el ACS (`_sin_servicios`), que es
    // como queda en un CEE final hecho a mano — pero la medida describe el
    // edificio sin caldera. Solo en sustitución: en una hibridación la caldera
    // se queda y sigue dando su parte.
    //
    // Quién daba el ACS lo dicen los equipos de ESTA fase (`existentes`), no el
    // flag `misma_caldera_acs`, que nace en true en todo expediente sin que
    // nadie lo haya contestado.
    //
    // Y en el CEE FINAL (que copia el inicial), cuando el EXPEDIENTE declara que
    // el ACS pasa a un termo eléctrico nuevo (`tipo_equipo_nuevo`): sin él, el
    // motor conservaba la caldera retirada solo para el ACS y el final declaraba
    // una caldera de carbón que ya no existe (26RES060_186, 26/10/2026, Fran:
    // «calefacción aerotermia, ACS un termo»). Aquí lo dice el expediente, no los
    // equipos del fichero: el termo es un hecho de la obra.
    const termoDeclarado = delFichero && !d.hibridacion
        && expediente?.instalacion?.cambio_acs === false
        && esTermoElectrico(expediente?.instalacion?.aerotermia_acs);
    let termo = null;
    if (termoDeclarado || (termoSiRetira && !d.hibridacion && expediente?.instalacion?.cambio_acs === false
        && (existentes || []).some(e => e?.slot === 'mixto2'))) {
        termo = equipoAnadido({ slot: 'ACS', nombre: 'TERMO ELÉCTRICO', pct_acs: '100' },
                              { superficie }).equipo;
        if (termo) {
            termo.de = termoDeclarado
                ? 'el expediente declara un termo eléctrico nuevo para el ACS (fuera del alcance CAE).'
                : 'el ACS no se cambia y la caldera que lo daba se retira: '
                  + 'en el edificio mejorado lo da un termo eléctrico.';
            avisos.push(termoDeclarado
                ? 'El ACS pasa a un TERMO ELÉCTRICO (lo declara el expediente): el CEE final lo lleva '
                  + 'para el agua caliente y la caldera retirada no se conserva.'
                : 'El ACS no entra en la obra y la caldera que lo daba se retira: la '
                  + 'medida lleva un TERMO ELÉCTRICO para el agua caliente.');
        }
    }

    const acsEquipos = acs.equipos || (acs.equipo ? [acs.equipo] : []);
    const [principal, ...nuevos] = nombresUnicos([...(bombas || [bomba]), ...acsEquipos]);
    return {
        extras: [...nuevos, ...(caldera ? [caldera] : []), ...(termo ? [termo] : [])],
        equipo: principal,
        //: Lo que el motor necesita para NO retirar el generador del fichero.
        //: Va en estructura, no dentro de un aviso.
        ...(d.hibridacion && delFichero
            ? { hibridacion: { pct_generador_previo: 100 - pct } } : {}),
        avisos,
    };
}

/**
 * Los equipos NUEVOS que declara el expediente, por SERVICIO: qué nombre y qué
 * rendimiento (SCOP × 100) tiene que llevar el CEE FINAL.
 *
 * POR QUÉ EXISTE: el CEE final desde la medida del inicial (`cee_final.py`) copia
 * la instalación de la medida del técnico, y el técnico puede haber tecleado otra
 * máquina de la que se instaló. Medido el 30/09/2026 en 26RES060_184/185: la
 * medida llevaba una JOHNSON MANANTIAL150RPLUSB (402 %) donde el expediente dice
 * MANANTIAL110RPLUSV (3,74), y en el 184 una SIME SHP M PRO 010 (491 %) donde se
 * instaló la 012 (4,55). El final declararía un ahorro mayor que el del CIFO.
 *
 * REGLA — manda el EXPEDIENTE (decisión del usuario, 2026-09-30): es lo que
 * imprimen el CIFO y el Anexo I. Sale de `resolverCe3x`, la MISMA fuente que el
 * `.cex` de la envolvente y el encargo al certificador.
 *
 * Devuelve [] si el expediente no declara la aerotermia (entonces no hay nada
 * con qué corregir y se queda lo del técnico).
 */
export function equiposDelExpediente(expediente, { modelos = {} } = {}) {
    const d = resolverCe3x(expediente, { modelos });
    if (!d || expediente?.instalacion?.aerotermia_cal?.generica) return [];
    const out = [];
    const rendCal = Math.round((d.scopCal || 0) * 100);
    const rendAcs = Math.round((d.scopAcs || 0) * 100);
    //: `clave` es lo que identifica la máquina dentro del nombre que tecleó el
    //: técnico (sin el paréntesis de la unidad exterior): si su nombre la
    //: contiene y el rendimiento coincide, es la misma y no se toca.
    //: Con su POTENCIA y el tipo de bomba de calor: CE3X 3.1 los pide para el
    //: XML, y el final desde la medida del técnico los toma de aquí.
    const pot = (kw, tipo) => ({ ...(kw > 0 ? { potencia: kw } : {}), tipo_bdc: tipo });
    if (rendCal) {
        out.push({ servicio: 'calefaccion', nombre: d.nombre, clave: d.nombreCorto, rend: rendCal,
                   ...pot(d.potenciaCal, d.tipoBdc) });
    }
    if (d.hayAcs && rendAcs) {
        if (d.acsEnMismoEquipo) {
            out.push({ servicio: 'acs', nombre: d.nombre, clave: d.nombreCorto, rend: rendAcs,
                       ...pot(d.potenciaCal, d.tipoBdc) });
        } else if (d.acsAparte && d.acsTipo !== EQUIPO_NUEVO.TERMO) {
            out.push({ servicio: 'acs', nombre: d.nombreAcs, clave: d.nombreAcs, rend: rendAcs,
                       ...pot(d.potenciaAcs, 1) });
        }
    }
    return out;
}

//: La superficie servida se reparte con el MISMO porcentaje, y con el REDONDEADO:
//: así los dos trozos suman exactamente el total. Medido en el `.cex` de
//: 26RES093_8: 123 m² → 25,83 (21 %) + 97,17 (79 %).
/**
 * El reparto de una CASCADA: N partes iguales que suman 100 (lo que sobra del
 * redondeo, a las primeras): 2 → [50, 50]; 3 → [34, 33, 33].
 */
export function partesIguales(n) {
    const k = Math.max(1, Math.floor(Number(n) || 1));
    const base = Math.floor(100 / k);
    return Array.from({ length: k }, (_, i) => base + (i < 100 - base * k ? 1 : 0));
}

/**
 * Dos equipos con el MISMO nombre en el `.cex` son dos entradas que no se
 * distinguen en el árbol de CE3X (pasó con los puentes, regla 64): el que se
 * repite lleva « (2)», « (3)»… — como ya se escribe una segunda caldera.
 */
export function nombresUnicos(equipos) {
    const vistos = new Map();
    return (equipos || []).map((e) => {
        if (!e?.nombre) return e;
        const n = (vistos.get(e.nombre) || 0) + 1;
        vistos.set(e.nombre, n);
        return n > 1 ? { ...e, nombre: `${e.nombre} (${n})` } : e;
    });
}

function reparteSuperficie(superficie, pct) {
    const total = Number(superficie) || 0;
    if (!total || pct >= 100) return total;
    return Math.round(total * pct) / 100;
}

/**
 * La CALDERA que se queda, para la medida de mejora de una hibridación.
 *
 * REGLA — no se vuelve a componer: se COPIA la que se escribe en esta misma
 * fase, tal y como la deja la pestaña de Instalaciones. Rehacerla desde el
 * expediente dejaría fuera lo que el certificador haya corregido ahí —la
 * potencia, el aislamiento, los litros del depósito— y el mismo aparato saldría
 * declarado de dos maneras distintas dentro del mismo `.cex`.
 *
 * Lo único que cambia es su parte de la demanda: 100 − C_b.
 *
 * REGLA — el ACS solo se reparte si la BOMBA lo da (2026-10-25, 26RES093_14:
 * hibridación solo de calefacción, la caldera mixta sigue con el agua). Con el
 * ACS fuera de la obra la caldera conserva el 100 % del ACS; repartido, nadie
 * cubría el resto y CE3X no calculaba la medida («La instalación de ACS no está
 * bien definida»).
 */
function calderaHibrida(existentes, superficie, pct, avisos, { bombaDaAcs = true } = {}) {
    //: El GENERADOR, no un equipo de apoyo: el de ACS que va aparte —si lo hay—
    //: no se reparte nada, lo cubre entero él.
    const base = (existentes || []).find(
        e => e && (e.slot === 'mixto2' || e.slot === 'calefaccion'));
    if (!base) return null;
    const sup = reparteSuperficie(superficie, pct);
    const copia = {
        ...base,
        superficie_calefaccion: sup,
        pct_calefaccion: String(pct),
        ...(base.slot === 'mixto2' && bombaDaAcs ? { superficie_acs: sup, pct_acs: String(pct) } : {}),
        de: 'la caldera que NO se retira, tal y como se escribe en el CEE de esta fase.',
    };
    avisos.push(`HIBRIDACIÓN: la medida lleva los DOS generadores — la bomba con el `
        + `${100 - pct} % de la demanda y «${base.nombre}» con el ${pct} % restante. `
        + 'El reparto es el coeficiente de bivalencia C_b del expediente.'
        + (base.slot === 'mixto2' && !bombaDaAcs
            ? ' El ACS no entra en la obra: la caldera sigue dando el 100 % del agua caliente.' : ''));
    return copia;
}

/**
 * El equipo que resuelve el ACS cuando NO lo hace la bomba de calefacción.
 *
 * POR QUÉ EXISTE: sin él, CE3X se niega a calcular — «La instalación de ACS no
 * está bien definida. El porcentaje de demanda cubierta debe ser el 100 %». Y
 * no es solo la medida de mejora: un certificado cuya agua caliente no la
 * produce nadie no se puede emitir. Pasó en 26RES060_187, con una BAXI IRIDIUM
 * 12 para calefacción y una BAXI BC ACS 150 IN para el agua: el `.cex` salía
 * con un solo equipo y un aviso pidiendo que el certificador añadiera el otro a
 * mano. Un aviso no rellena una casilla.
 *
 * En CE3X son DOS equipos, cada uno con el % de la demanda que cubre, y el que
 * se escribe aquí cubre el 100 % del ACS: es el único que la produce.
 *
 * REGLA — el rendimiento de una BOMBA DE CALOR de ACS va como CONOCIDO, y eso
 * cambia la FORMA del registro (ver `equipo_acs` en el motor). Medido: de los
 * 544 equipos del slot ACS del corpus, 205 lo declaran conocido y 183 de ellos
 * son bombas de calor. Un TERMO va como estimado al 100 % —efecto Joule, sin
 * pérdidas que descontar—, que son los 260 casos más frecuentes.
 *
 * REGLA — sin SCOP_dhw NO se escribe. Declarar «conocido» con la casilla vacía
 * es dejar el equipo tan mal definido como no ponerlo, y además inventaría un
 * rendimiento. Se dice, y el certificador lo pone en CE3X.
 */
function equipoDeAcs(d, superficie) {
    //: Una CASCADA de ACS (dos aerotermos, uno por vivienda): uno por máquina,
    //: con lo suyo y la demanda a partes iguales — la MISMA regla que la
    //: calefacción en `instalacionNueva`. Cada uno con SU depósito.
    const unidades = d.acsAparte && !d.hibridacion && (d.unidadesAcs || []).length > 1
        ? d.unidadesAcs : null;
    if (!unidades) return equipoDeAcsUno(d, superficie);
    const partes = partesIguales(unidades.length);
    const hechos = unidades.map((u, i) => {
        const r = equipoDeAcsUno({ ...d, nombreAcs: u.nombre || d.nombreAcs,
                                   scopAcs: u.scop || d.scopAcs,
                                   potenciaAcs: u.potencia || null,
                                   litros: u.litros || d.litros },
                                 reparteSuperficie(superficie, partes[i]));
        return r.equipo ? { ...r, equipo: { ...r.equipo, pct_acs: String(partes[i]) } } : r;
    });
    const equipos = hechos.map(h => h.equipo).filter(Boolean);
    return {
        equipo: equipos[0] || null,
        equipos,
        avisos: [
            ...hechos.flatMap(h => h.avisos.filter(a => !a.startsWith('ACS aparte:'))),
            ...(equipos.length ? [`ACS aparte en CASCADA: ${equipos.length} equipos, `
                + equipos.map(e => `«${e.nombre}» ${e.pct_acs} %`
                    + (e.acumulacion ? ` con ${e.acumulacion.volumen} l` : ' sin depósito')).join(' · ')
                + '. Compruébalo con su ficha técnica.'] : []),
        ],
    };
}

function equipoDeAcsUno(d, superficie) {
    if (!d.acsAparte) return { equipo: null, avisos: [] };

    const nombre = d.nombreAcs || 'EQUIPO DE ACS';
    //: El depósito es de la máquina que calienta el agua. Si no constan los
    //: litros no se inventa uno: sale sin acumulación y se dice.
    const acumulacion = d.litros > 0 ? { volumen: d.litros } : null;
    const comun = {
        slot: 'ACS',
        nombre,
        combustible: 'Electricidad',
        superficie_acs: superficie,
        //: Lo cubre entero: es el único aparato que produce el agua caliente.
        //: Es justo lo que CE3X comprueba antes de dejar calcular.
        pct_acs: '100',
        ...(acumulacion ? { acumulacion } : {}),
        de: 'del equipo de ACS declarado en el expediente.',
    };

    if (d.acsTipo === EQUIPO_NUEVO.TERMO) {
        return {
            equipo: { ...comun, generador: 'Efecto Joule', rendimiento: 'estimado',
                      rend_nominal: String(RENDIMIENTO_JOULE * 100),
                      ...potenciasDe({ potencia_acs: d.potenciaAcs }, ['acs']) },
            avisos: [`ACS aparte: se escribe «${nombre}» al 100 % de la demanda, por `
                     + 'efecto Joule (rendimiento 100 %). CE3X recalcula su estacional '
                     + 'al abrir Instalaciones.'],
        };
    }

    const rend = Math.round((d.scopAcs || 0) * 100);
    if (!rend) {
        return { equipo: null, avisos: [
            `El ACS lo resuelve OTRO equipo (${nombre}) pero no consta su SCOP_dhw: `
            + 'no se puede escribir su rendimiento y el .cex sale sin él. Ponlo en '
            + 'Instalación, o añade el equipo a mano en CE3X — sin él, CE3X no deja '
            + 'calcular («la instalación de ACS no está bien definida»).'] };
    }
    return {
        equipo: { ...comun, generador: generadorDelCex(d.generadorBdc), rendimiento: 'conocido',
                  rend_acs: String(rend),
                  //: Una bomba de calor de ACS es aire-agua (CE3X 3.1).
                  ...potenciasDe({ potencia_acs: d.potenciaAcs, tipo_bdc: 1 }, ['acs']) },
        avisos: [`ACS aparte: se escribe «${nombre}» al 100 % de la demanda, con `
                 + `${rend} % de rendimiento`
                 + `${acumulacion ? ` y depósito de ${d.litros} l` : ' y SIN depósito'}. `
                 + 'Compruébalo con su ficha técnica.'],
    };
}

/**
 * El bloque del TÉCNICO que firma: el certificador asignado al expediente.
 *
 * Son los once campos del pickle 1 que CE3X pide en «Datos del técnico
 * certificador», y están todos en `prescriptores` — no hay que teclear nada.
 *
 * REGLA — la TITULACIÓN se compone igual que la escriben ellos:
 * «GRADUADO EN INGENIERÍA DE LA EDIFICACIÓN. COLEGIADO COAATM Nº 108180».
 * Copiado de los certificados de Luis Alberto y Raquel, que es el formato con
 * el que ya se han emitido: si aquí saliera de otra forma, un mismo técnico
 * tendría dos redacciones según quién le preparase el .cex.
 *
 * REGLA — quien FIRMA es la PERSONA; la EMPRESA solo ocupa su casilla. El
 * título habilitante y el nº de colegiado son de quien firma, así que el
 * nombre nunca se sustituye por el de la sociedad. Si el técnico ejerce dentro
 * de una, se declara en su ficha (`empresa_razon_social` / `empresa_cif`) y va
 * a «Razón social» y «CIF»; si no la declara, manda el comportamiento de
 * siempre.
 *
 * REGLA — en un AUTÓNOMO, la razón social y el NIF son los suyos. Así lo tienen
 * los tres: «Nombre y Apellidos: LUIS ALBERTO LANUZA PELAYO / Razón social:
 * LUIS ALBERTO LANUZA PELAYO / NIF 70590504P» — no se deja el hueco de empresa
 * vacío, que en CE3X es un campo que se rellena igual.
 *
 * ⚠️ De quién es el `cif` de la ficha lo dice `es_autonomo`, y no la empresa:
 * en un autónomo es su NIF personal (lo sigue siendo aunque ejerza dentro de
 * una sociedad, como Francisco Javier) y en una empresa es el de ella —la ficha
 * de Félix lleva ahí el B01799436 de FESSA—. Por eso el NIF de quien firma solo
 * cae al `cif` en un autónomo: en los demás, sin `nif_responsable` la casilla
 * sale vacía y se avisa, antes que escribir el CIF de una sociedad donde CE3X
 * pide el documento de una persona.
 */
export function tecnicoCe3x(certificador) {
    const c = certificador;
    if (!c) return null;
    //: El AGENTE IA es un certificador «de la barra», pero NO firma: sus datos no
    //: pueden ir en el `.cex` como técnico certificador. Se queda en blanco, igual
    //: que sin técnico asignado, y el aviso de la ficha dice por qué.
    if (c.es_agente_ia === true) return null;

    const persona = [c.nombre_responsable, c.apellidos_responsable]
        .filter(Boolean).join(' ').trim();
    const autonomo = c.es_autonomo !== false;
    const nombre = persona || c.razon_social || null;
    const empresa = (c.empresa_razon_social || '').trim() || null;

    const tecnico = {
        nombre,
        empresa: empresa || c.razon_social || (autonomo ? nombre : null),
        // En un autónomo, el `cif` de la ficha ES su NIF.
        nif: c.nif_responsable || (autonomo ? c.cif : null),
        cif_empresa: (empresa ? c.empresa_cif : c.cif) || null,
        telefono: c.tlf_responsable || c.tlf || null,
        email: c.email_responsable || c.email || null,
        direccion: c.direccion || null,
        provincia: c.provincia ? provinciaCe3x(c.provincia) : null,
        municipio: c.municipio || null,
        codigo_postal: c.codigo_postal || null,
        titulacion: titulacionCe3x(c),
    };
    // Lo que no consta NO se manda: el motor deja entonces lo que trajera la
    // plantilla en vez de escribir un hueco vacío encima.
    for (const k of Object.keys(tecnico)) if (!tecnico[k]) delete tecnico[k];
    return Object.keys(tecnico).length ? tecnico : null;
}

function titulacionCe3x(c) {
    if (!c.titulacion) return null;
    const colegio = [c.colegio_profesional, c.numero_colegiado].filter(Boolean);
    if (colegio.length < 2) return c.titulacion;
    return `${c.titulacion}. COLEGIADO ${c.colegio_profesional} Nº ${c.numero_colegiado}`;
}

/**
 * Compone la ficha entera. Devuelve `{ ficha, avisos }`: los avisos son lo que
 * NO es una medida, y se enseñan antes de generar.
 */
//: Cuánto del techo de autoconsumo se declara de verdad (el 90 %). Vive en
//: `autoconsumoMaximo.js` con el máximo; se reexporta para quien lo pedía aquí.
export { AUTOCONSUMO_DECLARABLE };
// Para el backend, que carga este módulo y no ce3xTextos (el CEE final desde la medida).
export { recomendacionesUso };
export { justificacionMedida };

/**
 * El expediente con la aerotermia de la SIMULACIÓN, cuando aún no declara la suya.
 *
 * Al revisar un CEE inicial lo normal es que la máquina todavía no esté
 * elegida: medido el 29/09/2026, 13 de los 15 iniciales pendientes de revisión
 * no la tienen. Si la calculadora eligió un modelo, el expediente ya lo hereda
 * al aceptarse (`expedienteService`); si no, lo que hay es lo simulado —SCOP de
 * calefacción, SCOP de ACS y potencia— y con eso se compone una aerotermia
 * GENÉRICA. Es el criterio de Fran (2026-09-29): «si se ha traído desde la
 * oportunidad, la que aparezca; si no, una genérica».
 *
 * No escribe nada: devuelve una COPIA del expediente para componer la medida.
 */
export function conAerotermiaSimulada(expediente) {
    const inst = expediente?.instalacion || {};
    const i = expediente?.oportunidades?.datos_calculo?.inputs
        || expediente?.oportunidad?.datos_calculo?.inputs || {};
    const coma = (n) => String(n).replace('.', ',');
    if (countUnidades(inst.aerotermia_cal)) {
        //: Con la aerotermia declarada puede faltar solo el SCOP del equipo de
        //: ACS que va aparte: sin él CE3X no deja calcular la medida («la
        //: instalación de ACS no está bien definida»). Mismo criterio: lo simulado.
        const acs = inst.aerotermia_acs;
        const scopAcsSim = Number(i.scopAcs);
        const aparte = inst.misma_aerotermia_acs === false;
        if (inst.cambio_acs !== false && aparte && scopAcsSim > 0
            && !(parseFloat(acs?.scop) > 0)) {
            //: Con el equipo de ACS identificado se le pone solo el SCOP; sin
            //: identificar, uno GENÉRICO — el expediente dice que el ACS lo da
            //: otra máquina pero no cuál.
            const declarado = countUnidades(acs);
            const nodo = declarado ? { ...acs, scop: scopAcsSim }
                : { marca: 'GENÉRICA', modelo: '', scop: scopAcsSim, generica: true };
            return {
                expediente: { ...expediente, instalacion: { ...inst, aerotermia_acs: nodo } },
                simulada: true,
                aviso: (declarado
                    ? 'El equipo de ACS no declara su SCOP_dhw'
                    : 'El ACS lo da otra máquina y el expediente no dice cuál')
                    + `: en la medida va ${declarado ? 'el SCOP_dhw' : 'una bomba de calor de ACS GENÉRICA con el SCOP_dhw'} `
                    + `simulado en la oportunidad (${coma(scopAcsSim)}). Ponlo en Instalación y vuelve a ponerla.`,
            };
        }
        return { expediente, simulada: false };
    }
    const scop = Number(i.scopHeating);
    if (!(scop > 0)) return { expediente, simulada: false };
    const kw = Number(i.potenciaBomba) > 0 ? Number(i.potenciaBomba) : null;
    const cambioAcs = inst.cambio_acs !== undefined && inst.cambio_acs !== null
        ? inst.cambio_acs !== false : i.changeAcs === true;
    const scopAcs = Number(i.scopAcs) > 0 ? Number(i.scopAcs) : null;
    const cal = { marca: 'GENÉRICA', modelo: kw ? `${String(kw).replace('.', ',')} kW` : 'SEGÚN SIMULACIÓN',
                  scop, potencia_nominal: kw, generica: true };
    const instalacion = {
        ...inst, aerotermia_cal: cal, cambio_acs: cambioAcs,
        ...(cambioAcs ? { misma_aerotermia_acs: true, aerotermia_acs: { ...cal, scop: scopAcs } } : {}),
    };
    return {
        expediente: { ...expediente, instalacion },
        simulada: true,
        aviso: `El expediente aún no declara la aerotermia: la medida lleva una GENÉRICA con lo `
            + `simulado en la oportunidad (SCOP ${coma(scop)}`
            + `${cambioAcs && scopAcs ? ` · SCOP_dhw ${coma(scopAcs)}` : ''}${kw ? ` · ${coma(kw)} kW` : ''}). `
            + 'Cuando se elija el equipo, vuelve a ponerla.',
    };
}

/**
 * El CATÁLOGO de medidas de mejora de este expediente, y cuáles se escriben.
 *
 * Son las casillas de CE3X, no un texto: cada medida es «este mismo edificio con
 * lo que ella propone», así que lleva su propio bloque de instalaciones. El
 * equipo de la aerotermia es EXACTAMENTE el mismo que el `.cex` final escribe
 * (`instalacionNueva`) y los textos son los que la app ya da en «Ayudas CEE» —
 * importados, no copiados.
 *
 * REGLA — se ELIGEN, no se rellenan solas. `elegidas` es la lista de ids que
 * marca el certificador en su pestaña; mientras venga a `null` mandan las
 * marcadas por defecto, que son las que describen la fase:
 *   · CEE INICIAL → la AEROTERMIA, que es la obra que se va a hacer.
 *   · CEE FINAL   → el AUTOCONSUMO. Allí la aerotermia ya está instalada y
 *     proponerla como mejora describiría una vivienda que no es la del
 *     certificado.
 *
 * REGLA — a quien YA tiene placas no se le propone ponerlas: esa medida no es la
 * suya, y lo que su certificado necesita es lo contrario — declararlas como
 * instalación existente. Sin el dato se ofrece igual, diciendo que no consta.
 *
 * REGLA — lo que CALCULA CE3X no se escribe. El ahorro y la calificación de cada
 * medida salen de su motor: el `.cex` se entrega con las medidas DEFINIDAS y sin
 * calcular, y el certificador solo pulsa «Actualizar».
 */
export function medidasCe3x({ expediente, superficie, fase = 'inicial',
                              elegidas = null, textos = null, modelos = {},
                              existentes = null, final = null,
                              generica = false, autoconsumoKwh = null,
                              autoconsumoFv = null, autoconsumoInversion = null,
                              inversionFvSegunda = null,
                              consumoMedida = null } = {}) {
    const esFinal = fase === 'final';
    const catalogo = [];
    const avisos = [];
    //: Sin aerotermia en el expediente, la de la SIMULACIÓN (ver
    //: `conAerotermiaSimulada`). Solo si quien llama lo pide: la revisión del
    //: CEE, y la ventana y la skill cuando la receta lo dice
    //: (`ajustes.aerotermia_generica`). Si no se pide pero se podría, se OFRECE
    //: (`generica_posible`): la pestaña enseña la casilla.
    let simulada = false;
    let simulable = false;
    if (!esFinal) {
        const sim = conAerotermiaSimulada(expediente);
        if (sim.simulada && generica) { expediente = sim.expediente; avisos.push(sim.aviso); simulada = true; }
        else if (sim.simulada) simulable = true;
    }
    //: Un CEE contratado SUELTO certifica el estado actual: no hay una actuación
    //: declarada de la que salga la medida de aerotermia, así que no se marca
    //: sola. Marcada, salía un aviso en CADA generación mandando a rellenar un
    //: equipo que ese encargo no tiene por qué tener — y un aviso que sale
    //: siempre y no se puede atender enseña a no leer los avisos. Se queda en el
    //: catálogo: si la obra de un encargo DOBLE es justamente ésa, se marca.
    const ceeSuelto = esCeeDirecto(expediente);

    // ── 1. La AEROTERMIA: la actuación de este expediente ────────────────────
    const nueva = instalacionNueva({ expediente, superficie, modelos, existentes,
                                     termoSiRetira: true });
    const { extras = [] } = nueva;
    //: Lo tecleado en la cara del CEE FINAL (el uso de la aerotermia, sus
    //: rendimientos) y los equipos añadidos allí. Solo si hay algo: sin
    //: retoques la medida es exactamente la de siempre.
    let equipo = nueva.equipo;
    if (equipo && final?.ajustes && Object.keys(final.ajustes).length) {
        equipo = equipoConAjustes(equipo, final.ajustes, { superficie }).equipo || equipo;
    }
    const avEquipo = sinAvisosDeAcs(nueva.avisos || [], equipo);
    const extrasFinal = (final?.extras || [])
        .map(x => equipoAnadido(x, { superficie }).equipo).filter(Boolean);
    const texto = equipo ? (buildMedidaMejora(expediente, { modelos }) || {}) : {};
    const invers = inversionDeLaObra(expediente);
    //: En una hibridación NO se sustituye nada: la caldera se queda y la bomba
    //: entra en apoyo. Llamarlo «sustitución» en la pestaña diría lo contrario
    //: de lo que dice el texto de la propia medida, dos líneas más abajo.
    const esHibrida = !!resolverCe3x(expediente, { modelos })?.hibridacion;
    //: La caldera que se retira quema BIOMASA: la bomba de calor sola no mejora
    //: la energía primaria no renovable, y su justificación no puede decir que
    //: sí (`justificacionMedidas.js`). Mismo criterio que `instalacionExistente`:
    //: la fila `solid_*` es de carbón O de biomasa, y lo separa `fuelType`.
    //: Lo ELEGIDO en «¿Carbón o biomasa?» (`combustibleSolido`) manda; sin él, `fuelType`.
    const inpOp = expediente?.oportunidades?.datos_calculo?.inputs
        || expediente?.oportunidad?.datos_calculo?.inputs || {};
    const biomasa = combustiblePorId(expediente?.instalacion?.caldera_antigua_cal?.rendimiento_id) === null
        && ['pellets', 'lena'].includes(inpOp.combustibleSolido || inpOp.fuelType);
    const acsTras = acsTrasLaMedida([equipo, ...extras, ...extrasFinal], existentes);
    const aero = {
        id: 'aerotermia',
        titulo: esHibrida ? 'Hibridación con aerotermia' : 'Sustitución por aerotermia',
        resumen: nombreDelConjunto(expediente, equipo, modelos),
        porDefecto: !esFinal && !ceeSuelto,
        disponible: !!equipo && !esFinal,
        motivo: esFinal
            ? (esHibrida
                ? 'En el CEE final la bomba de calor ya está instalada: no es una mejora que proponer.'
                : 'En el CEE final la aerotermia ya está instalada: no es una mejora que proponer.')
            : (equipo ? null
                : ceeSuelto
                    ? 'Este encargo certifica el estado actual y no declara ninguna actuación. '
                      + 'Si la obra es ésta, márcala y teclea el equipo en Instalaciones.'
                    : (avEquipo[0] || 'El expediente no declara equipo nuevo.')),
        nota: null,
        //: Va con la aerotermia de la SIMULACIÓN (no hay equipo elegido), o se
        //: podría: la pestaña lo dice y ofrece la casilla.
        generica: simulada,
        generica_posible: simulable,
        datos: equipo ? {
            // El nombre del CONJUNTO, no el del generador: la medida es todo lo
            // que se instala, y el equipo de ACS —si va aparte— también entra.
            nombre: nombreDelConjunto(expediente, equipo, modelos),
            caracteristicas: texto.texto || '',
            otros_datos: OTROS_DATOS_MEDIDA,
            //: «Propuesta de secuencia temporal» del Anexo III (CE3X 3.1): por qué
            //: esta medida y en qué orden. Lo escribe el motor solo en la 3.1.
            ...justificacionMedida(esHibrida ? 'hibridacion' : 'aerotermia', { biomasa }),
            inversion: invers.importe,
            coste_mantenimiento: 0,
            vida_util: VIDA_UTIL_MEDIDA,
            // TODO lo que se instala, no solo el generador: si el ACS lo
            // resuelve otra máquina, esa máquina forma parte de la medida —y
            // sin ella CE3X se niega a calcularla entera.
            instalaciones: [equipo, ...extras, ...extrasFinal],
        } : null,
    };
    if (aero.disponible) {
        if (texto.faltan?.length) {
            aero.nota = `Falta ${texto.faltan.join(', ')} en el expediente: donde pone `
                      + '«___» hay que completarlo en CE3X antes de emitir.';
        } else if (texto.aviso) {
            aero.nota = texto.aviso;
        } else if (invers.nota) {
            aero.nota = invers.nota;
        }
    }
    catalogo.push(aero);

    // ── 1b. La RETIRADA de la caldera en apoyo (solo CEE FINAL de una hibridación) ──
    // El final de una hibridación lleva la caldera de apoyo (lo que se instaló de
    // verdad), así que la mejora que queda es quitarla: la bomba al 100 %. Es el
    // MISMO conjunto que la medida de una sustitución —la instalación nueva sin
    // hibridación—, compuesto sobre una COPIA del expediente; el expediente no se
    // toca. Los textos, calcados de `texto_retirada` (cee_final.py), para que el
    // final salga igual por los dos caminos. Caso: 26RES093_16 (22/10/2026), cuyo
    // inicial registrado traía la medida de otro edificio y no se podía partir de
    // ella: Fran pidió copiar el inicial y que la medida fuera retirar la caldera.
    if (esFinal && esHibrida) {
        const sinApoyo = { ...expediente, instalacion: { ...(expediente?.instalacion || {}), hibridacion: false } };
        const r = instalacionNueva({ expediente: sinApoyo, superficie, modelos, existentes, termoSiRetira: true });
        //: La caldera: la del fichero si llega (`existentes`); si no, la que declara
        //: el expediente (`caldera_antigua_cal`), que es la que se queda de apoyo.
        const delFichero = (existentes || []).find(e => e?.combustible && !/electric/i.test(e.combustible));
        const cal = expediente?.instalacion?.caldera_antigua_cal || {};
        const previa = delFichero || ((cal.marca || cal.modelo)
            ? { nombre: (String(cal.modelo || '').toUpperCase().startsWith(String(cal.marca || '').toUpperCase())
                    ? cal.modelo : [cal.marca, cal.modelo].filter(Boolean).join(' ')).trim(),
                combustible: { gasoleo: 'Gasóleo-C', gas_natural: 'Gas Natural' }[combustiblePorId(cal.rendimiento_id)] || null }
            : null);
        const comb = COMBUSTIBLE_CORTO_MEDIDA[String(previa?.combustible || '').trim().toLowerCase()] || '';
        const nuevo = r.equipo;
        const corto = String(nuevo?.nombre || 'BOMBA DE CALOR').replace(/\s*\([^)]*\)\s*$/, '').trim();
        const d = resolverCe3x(expediente, { modelos }) || {};
        const rends = [
            d.scopCal ? `SCOP de ${Number(d.scopCal).toFixed(2).replace('.', ',')}` : null,
        ].filter(Boolean);
        const previoTxt = previa ? `la caldera${comb ? ` de ${comb.toLowerCase()}` : ''} existente (${previa.nombre})`
            : 'la caldera existente';
        catalogo.push({
            id: 'retirada',
            titulo: 'Retirar la caldera en apoyo (bomba de calor al 100 %)',
            resumen: nuevo ? `${corto} al 100 % de la calefacción` : null,
            porDefecto: false,
            disponible: !!nuevo,
            motivo: nuevo ? null : (r.avisos?.[0] || 'No se puede componer la instalación sin la caldera.'),
            nota: null,
            datos: nuevo ? {
                nombre: `RETIRADA CALDERA${comb ? ` ${comb}` : ''}: ${corto} AL 100 %`.slice(0, 120),
                caracteristicas: `Retirada de ${previoTxt}, que hoy trabaja en apoyo a la bomba de calor (sistema `
                    + `híbrido). La ${nuevo.nombre} ya instalada pasa a cubrir el 100 % de la demanda de calefacción`
                    + `${rends.length ? `, con ${rends.join(' y ')}` : ''}.`,
                otros_datos: OTROS_DATOS_MEDIDA,
                ...justificacionMedida('retirada'),
                coste_mantenimiento: 0,
                vida_util: VIDA_UTIL_MEDIDA,
                instalaciones: [nuevo, ...(r.extras || [])],
            } : null,
        });
    }

    // ── 2. El AUTOCONSUMO fotovoltaico ───────────────────────────────────────
    const fv = normalizarFotovoltaica(expediente?.instalacion?.fotovoltaica);
    //: El consumo eléctrico de la vivienda CON la aerotermia, mes a mes, si quien
    //: llama lo ha medido (`consumoMedida`: lo que CE3X calcula para la medida
    //: de la aerotermia en el XML del inicial, `cee_inicial.js`). Es el que
    //: alimentan las placas del conjunto «aerotermia + autoconsumo» en 2.ª fase;
    //: el del CEE cargado sería el de la caldera, y en un inicial casi no hay
    //: electricidad que cubrir.
    const conMedida = Array.isArray(consumoMedida?.meses) && consumoMedida.meses.length === 12
        && Number(consumoMedida.anual) > 0;
    const techo = conMedida
        ? { kwhAnio: Number(consumoMedida.anual), fase: 'con la aerotermia (su medida de mejora)' }
        : techoAutoconsumo(expediente);
    const maxCee = techo ? Math.round(techo.kwhAnio * AUTOCONSUMO_DECLARABLE) : 0;
    //: Los kWh que TECLEA el certificador. Hacen falta siempre que no haya un
    //: CEE cargado del que sacar el máximo —el caso de TODO CEE directo, que es
    //: justo el certificado que se está haciendo—, y mandan sobre el máximo si lo
    //: hay: es un dato que pone una persona y se dice.
    const tecleado = Number(autoconsumoKwh) > 0 ? Math.round(Number(autoconsumoKwh)) : 0;
    const kwh = tecleado || maxCee;
    //: La producción ESPECÍFICA de PVGIS en este sitio (kWh por kWp), si se ha
    //: consultado en la pestaña. Con ella los kWp de la instalación salen de una
    //: regla de tres con datos del sitio, en vez de la estimación peninsular de
    //: 1.500 kWh/kWp que pone el motor al pasar a la 3.x (`version_ce3x.py`).
    const pvgis = especificaValida(autoconsumoFv) ? autoconsumoFv : null;
    const kwpFv = pvgis && kwh ? kwpPara(pvgis, kwh) : null;
    //: Lo que se DECLARA cada mes (CE3X 3.2, decisión del usuario del
    //: 08/10/2026): lo menor entre lo que producen esos kWp (PVGIS) y lo que el
    //: edificio consume de electricidad ese mes (`consumoMensualDelCee`, del
    //: XML que manda). Sin XML no hay tope: va la producción y se dice; en el PC
    //: lo ajusta después CE3X con su consumo exacto (`cexAPdf`).
    //: En el INICIAL, con una aerotermia en la obra y sin `consumoMedida`, el XML
    //: cargado es el del propio inicial: la caldera, que casi no gasta luz. Recortar
    //: con él deja las placas de la medida en nada (26RES060_239: 12.284 → 1.422
    //: kWh). Sin tope aquí: va la producción y CE3X la ajusta en el PC al consumo
    //: de la vivienda CON la medida (`cexAPdf`, regla 126).
    const sinTopeInicial = !esFinal && !conMedida && !!equipo;
    const consumoMes = conMedida
        ? { meses: consumoMedida.meses, anual: Number(consumoMedida.anual),
            fase: 'con la aerotermia (su medida de mejora)' }
        : (sinTopeInicial ? null : consumoMensualDelCee(expediente));
    const declarado = kwpFv ? autoconsumoMensual(mensualDe(pvgis, kwh), consumoMes?.meses || null) : null;
    const yaTienePlacas = fv.estado === 'si';
    const nombreFv = campoDe(MEDIDA_AUTOCONSUMO, 'Nombre conjunto medidas mejora');
    //: El texto de la chuleta habla del consumo «derivado del uso de la
    //: aerotermia». Sin aerotermia en el expediente (un CEE suelto, o un inicial
    //: sin equipo declarado) eso describe otra vivienda: se habla del edificio.
    const caracteristicasFv = equipo
        ? campoDe(MEDIDA_AUTOCONSUMO, 'Características')
        : 'Se propone como medida de mejora la instalación de autoconsumo fotovoltaico '
          + 'para reducir el consumo de energía primaria no renovable del edificio';
    const invAutoconsumo = Number(autoconsumoInversion) > 0 ? Math.round(Number(autoconsumoInversion)) : 0;
    const auto = {
        id: 'autoconsumo',
        titulo: 'Autoconsumo fotovoltaico',
        resumen: (tecleado ? `${miles(kwh)} kWh/año tecleados`
            : (kwh ? `${miles(kwh)} kWh/año declarables` : 'Sin techo calculable: teclea los kWh'))
            + (kwpFv ? ` · ≈ ${String(kwpFv).replace('.', ',')} kWp (PVGIS)` : '')
            + (declarado?.recortados.length ? ` · ${miles(declarado.anual)} kWh/año mes a mes` : ''),
        //: Lo que se declara de verdad: la suma de los meses (cada uno, lo menor
        //: entre producción y consumo). Null sin PVGIS.
        kwh_declarado: declarado ? declarado.anual : null,
        //: En un CEE suelto, teclear los kWh ES pedir la medida (sin elección
        //: guardada en `ajustes.medidas_elegidas`, que desde el 15/10/2026 manda).
        porDefecto: (esFinal || (ceeSuelto && tecleado > 0)) && !yaTienePlacas,
        disponible: !!kwh && !yaTienePlacas,
        kwh_tecleado: tecleado || null,
        kwh_maximo: maxCee || null,
        kwp_pvgis: kwpFv,
        //: El techo entero (sin el 90 %): para avisar si una potencia produce
        //: más de lo que el edificio consume.
        kwh_techo: techo ? Math.round(techo.kwhAnio) : null,
        motivo: yaTienePlacas
            ? 'La vivienda YA tiene placas: van declaradas como instalación existente '
              + '(«Generación renovable eléctrica» en CE3X 3.x, «Contribuciones energéticas» '
              + 'en la 2.3), no como medida de mejora.'
            : (kwh ? null : 'No hay un CEE cargado del que sacar el máximo declarable: teclea '
                          + 'los kWh/año de autoconsumo (como mucho, el 90 % del consumo '
                          + 'eléctrico que calcule CE3X).'),
        nota: null,
        datos: (kwh && !yaTienePlacas) ? {
            nombre: nombreFv,
            caracteristicas: caracteristicasFv,
            otros_datos: campoDe(MEDIDA_AUTOCONSUMO, 'Otros datos'),
            ...justificacionMedida('autoconsumo', { conAerotermia: !!equipo, acs: acsTras }),
            //: La inversión de las placas, si se ha tecleado (`autoconsumo_inversion`):
            //: sin ella CE3X da la medida por gratis («<500 €») y el plazo no se lee.
            inversion: invAutoconsumo,
            coste_mantenimiento: 0,
            vida_util: invAutoconsumo ? VIDA_UTIL_FOTOVOLTAICA : 0,
            instalaciones: [{
                slot: 'renovable',
                nombre: nombreFv,
                //: Con PVGIS, el TOTAL es la suma de lo declarado mes a mes (en la
                //: 2.3, esa misma cifra como contribución anual).
                generacion_electrica_kwh: declarado ? declarado.anual : kwh,
                //: Solo con PVGIS consultado. La lee `potencias_de_equipos` del
                //: motor: es la potencia pico que la 3.x exige a unas placas.
                ...(kwpFv ? { potencia_pico_kwp: kwpFv,
                              generacion_mensual_kwh: declarado.meses } : {}),
            }],
        } : null,
    };
    if (auto.disponible) {
        const partes = [];
        if (tecleado) {
            partes.push(`${miles(kwh)} kWh/año TECLEADOS por el certificador.`);
            if (maxCee && tecleado > maxCee && !sinTopeInicial) {
                partes.push(`Pasan del máximo declarable del CEE ${techo.fase} `
                            + `(${miles(maxCee)} kWh/año): no se puede declarar más `
                            + 'autoconsumo que electricidad gasta el edificio.');
            } else if (!maxCee) {
                partes.push('Compruébalo al calcular en CE3X: no puede pasar del 90 % del '
                            + 'consumo eléctrico del edificio.');
            }
        } else {
            partes.push(`${miles(kwh)} kWh/año: el ${Math.round(AUTOCONSUMO_DECLARABLE * 100)} %`
                        + ` del máximo declarable del CEE ${techo.fase}.`);
        }
        if (kwpFv) {
            partes.push(`Con PVGIS (${miles(Math.round(pvgis.anual))} kWh por kWp al año en este sitio) `
                        + `son unos ${String(kwpFv).replace('.', ',')} kWp.`);
        }
        if (declarado?.recortados.length) {
            partes.push(`Cada mes se declara lo menor entre la producción y el consumo eléctrico del `
                + `edificio ese mes (CEE ${consumoMes.fase}): en ${declarado.recortados
                    .map(i => NOMBRES_MES[i]).join(', ')} las placas producen más de lo que se consume, `
                + `así que se declaran ${miles(declarado.anual)} kWh/año.`);
        } else if (kwpFv && !consumoMes) {
            partes.push('Sin el XML del CEE no se puede limitar cada mes a su consumo: va la producción '
                + 'de PVGIS, y al calificarlo en el PC CE3X recorta los meses que se pasen.');
        }
        //: Cómo se escribe: en la 3.x es «Generación renovable eléctrica» con la
        //: potencia y el autoconsumo MES A MES (lo hace el motor:
        //: `instalaciones_de_medida`); en la 2.3, la contribución anual de siempre.
        //: En la 3.2 la contribución ya no vale para la fotovoltaica (manual, 7.1).
        partes.push(kwpFv
            ? 'En CE3X 3.2 va como «Generación renovable eléctrica»: esos kWp y el autoconsumo mes a mes.'
            : 'En CE3X 3.2 va como «Generación renovable eléctrica», mes a mes: si no consultas '
              + 'PVGIS en la barra ⚡, se le pregunta al generar (ángulos óptimos del sitio).');
        if (!fv.estado) {
            partes.push('En el expediente no consta si la vivienda ya tiene placas: si las '
                        + 'tiene, esta medida no aplica.');
        }
        if (!esFinal && equipo) {
            partes.push('Su texto habla del consumo «derivado del uso de la aerotermia», '
                        + 'que en el certificado inicial todavía no existe.');
        }
        auto.nota = partes.join(' ');
    }
    catalogo.push(auto);

    // ── 3. AEROTERMIA + AUTOCONSUMO en UN conjunto ───────────────────────────
    // Cuando la obra trae las dos cosas (la bomba de calor y unas placas que la
    // alimentan), la medida es el edificio con TODO lo que se instala: el
    // generador, el equipo de ACS si va aparte y la generación eléctrica. Son los
    // MISMOS equipos de las dos medidas de arriba —no se recomponen—, así que no
    // pueden decir otra cosa que ellas. Sale marcada sola —en lugar de la de
    // aerotermia— cuando el trabajo declara lo que cuestan las placas: eso es
    // que la obra las trae (sin elección guardada en `ajustes.medidas_elegidas`,
    // que manda desde el 15/10/2026). Las placas de la 2.ª medida (aerotermia y
    // DESPUÉS placas) van en `fv_segunda` y no la marcan por defecto.
    const ambas = aero.datos && auto.datos;
    const invObra = Number(autoconsumoInversion) > 0 ? Math.round(Number(autoconsumoInversion)) : 0;
    //: Las placas de la 2.ª medida (aerotermia y DESPUÉS placas, sin placas en la
    //: obra): su inversión cuenta en el conjunto, pero no la hace «la obra trae
    //: placas» — eso solo lo dice `autoconsumo_inversion`.
    const invFv = invObra || (Number(inversionFvSegunda) > 0 ? Math.round(Number(inversionFvSegunda)) : 0);
    const conPlacas = !!(ambas && invObra && !esFinal);
    if (conPlacas) aero.porDefecto = false;
    catalogo.push({
        id: 'aerotermia_fv',
        titulo: `${aero.titulo} + autoconsumo fotovoltaico`,
        resumen: ambas ? `${aero.resumen} · ${auto.resumen}` : null,
        porDefecto: conPlacas,
        disponible: !!ambas,
        motivo: ambas ? null
            : (!aero.datos ? aero.motivo : auto.motivo) || 'Faltan la aerotermia o el autoconsumo.',
        nota: ambas
            ? [aero.nota, auto.nota, invFv ? null
                : 'La inversión es solo la de la aerotermia: la de las placas no consta.']
                .filter(Boolean).join(' ')
            : null,
        datos: ambas ? {
            ...aero.datos,
            nombre: `${aero.datos.nombre} + AUTOCONSUMO FOTOVOLTAICO`,
            caracteristicas: [aero.datos.caracteristicas,
                `Se complementa con una instalación de autoconsumo fotovoltaico`
                + `${kwpFv ? ` de ${String(kwpFv).replace('.', ',')} kWp` : ''} `
                + `(${miles(kwh)} kWh/año) que cubre parte del consumo eléctrico de la aerotermia`]
                .filter(Boolean).join('. '),
            inversion: (Number(aero.datos.inversion) || 0) + invFv,
            instalaciones: [...aero.datos.instalaciones, ...auto.datos.instalaciones],
            //: Por qué y en qué orden (Anexo III, 3). Sola, la obra trae las dos
            //: cosas; detrás de la aerotermia es la 2.ª fase (se reescribe abajo).
            ...justificacionMedida('aerotermia_fv', { hibrida: esHibrida, biomasa, acs: acsTras }),
        } : null,
    });

    // ── Lo que el certificador haya REESCRITO manda ──────────────────────────
    // Los tres campos son los del diálogo «Conjunto de medidas de mejora» de
    // CE3X, y son TEXTO: lo que se compone aquí es un borrador razonable, no un
    // dato medido, y quien firma tiene que poder decirlo con sus palabras.
    //
    // REGLA — solo el CONJUNTO, nunca el equipo que lleva dentro. El nombre del
    // equipo es el que casa con el catálogo y con lo que se le dice al
    // certificador que teclee: si se renombrara al reescribir el conjunto,
    // dejarían de ser el mismo aparato.
    for (const m of catalogo) {
        const t = textos?.[m.id];
        if (!m.datos || !t) continue;
        for (const k of ['nombre', 'caracteristicas', 'otros_datos']) {
            if (typeof t[k] === 'string' && t[k].trim()) m.datos[k] = t[k];
        }
        m.reescrita = true;
    }

    // ── Lo que de verdad se escribe ──────────────────────────────────────────
    const marcadas = Array.isArray(elegidas)
        ? catalogo.filter(m => elegidas.includes(m.id))
        : catalogo.filter(m => m.porDefecto);
    //: La AEROTERMIA y, detrás, su conjunto CON PLACAS (la vivienda no las tiene
    //: y la obra no las trae; decisión del usuario, 10/10/2026): orden 1 y 2, y
    //: cada justificación dice por qué va en su sitio — las placas se
    //: dimensionan con los consumos reales de la bomba de calor.
    const ids = marcadas.map(m => m.id);
    if (ids.includes('aerotermia') && ids.includes('aerotermia_fv')) {
        for (const m of marcadas) {
            if (!m.datos) continue;
            if (m.id === 'aerotermia') {
                m.datos = { ...m.datos,
                    ...justificacionMedida(esHibrida ? 'hibridacion' : 'aerotermia', { conFvDespues: true, biomasa }) };
            } else if (m.id === 'aerotermia_fv') {
                m.datos = { ...m.datos, ...justificacionMedida('aerotermia_fv', { secuencial: true, acs: acsTras }) };
            }
        }
    }
    const medidas = [];
    for (const m of marcadas) {
        if (!m.disponible || !m.datos) {
            avisos.push(`Medida «${m.titulo}» pedida pero NO se escribe: `
                        + (m.motivo || 'faltan datos.'));
            continue;
        }
        //: Con su `id` del catálogo: el previsto de un RES080 elige por él de qué
        //: medidas salen sus equipos (`previsto.medidas: ["aerotermia"]`). Sin él,
        //: ese filtro no casaba con nada y el previsto salía SIN la aerotermia
        //: (26RES080_87). El motor lee las medidas con `.get` y no le afecta.
        medidas.push({ ...m.datos, id: m.id });
        if (m.nota) avisos.push(`Medida «${m.titulo}»: ${m.nota}`);
    }
    if (!medidas.length) {
        avisos.push('El .cex sale SIN medidas de mejora: hay que definirlas en CE3X.');
    }
    return { catalogo, medidas, avisos: [...avisos, ...(equipo ? avEquipo : [])] };
}


/** El valor de una casilla de las chuletas de «Ayudas CEE», por su rótulo. */
function campoDe(seccion, rotulo) {
    return seccion.find(c => c.campo === rotulo)?.valor || '';
}

const miles = (n) => Number(n).toLocaleString('es-ES');


/**
 * La inversión de la obra: SIEMPRE sobre factura, igual que el anexo del MITECO;
 * mientras no haya, manda el presupuesto. Sin ninguna de las dos no se inventa
 * una cifra — el análisis económico de CE3X saldría con un ahorro falso.
 */
function inversionDeLaObra(expediente) {
    // Lo que computa para el CAE: las placas de un RES060 no son coste de la medida.
    const facturado = inversionCae(expediente?.documentacion?.facturas);
    const presupuesto = Number(expediente?.oportunidades?.datos_calculo?.inputs?.presupuesto) || 0;
    const importe = facturado || presupuesto;
    if (!importe) {
        return { importe: 0,
                 nota: 'El expediente no declara inversión (ni facturas ni presupuesto): '
                     + 'el análisis económico de CE3X sale a cero.' };
    }
    if (!facturado) {
        return { importe,
                 nota: `La inversión (${miles(importe)} €) sale del PRESUPUESTO, `
                     + 'porque aún no hay facturas.' };
    }
    return { importe, nota: null };
}


/**
 * Lo que hay que PREGUNTAR antes de generar: los datos que no están en ningún
 * campo del expediente y que hoy salen con un valor por defecto.
 *
 * REGLA — solo lo que NO se ha contestado. Un popup que sale siempre se responde
 * sin leer, y entonces deja de servir para lo que existe. Lo contestado vive en
 * los ajustes del trabajo (`cee.envolvente.ajustes`), así que se pregunta UNA
 * vez por expediente y el CEE final ya lo hereda del fichero.
 *
 * REGLA — ninguna de estas respuestas BLOQUEA. «No lo sé» es una respuesta
 * válida: el `.cex` sale como hoy, con su aviso. Obligar a contestar para poder
 * generar convierte una ayuda en un peaje, y acaba contestándose cualquier cosa.
 *
 * La zona climática HE4 NO está aquí: CE3X la propone sola al elegir la
 * provincia, y la app la trae medida para las provincias comprobadas.
 */
export function faltaPorPreguntar(cfg = {}, { fase = 'inicial', expediente = null,
                                             tipo = 'residencial' } = {}) {
    const preguntas = [];
    if (fase === 'final') return preguntas;   // el final lo hereda del inicial
    const terciario = esTerciarioCe3x(tipo);

    // ── Lo que un TERCIARIO no puede llevar por defecto ─────────────────────
    // Se pregunta al elegir el tipo, en el popup de arranque; esto es la red
    // por si se llegó aquí sin contestarlo (un expediente con trabajo de antes).
    if (terciario && !PERFILES_USO_CE3X.includes(cfg.perfil_uso)) {
        preguntas.push({
            clave: 'perfil_uso',
            titulo: 'Perfil de uso del edificio',
            ayuda: 'La intensidad de las cargas internas y las horas que funciona. Es el '
                 + 'dato que define un terciario en CE3X: sin él no se escribe el fichero.',
            tipo: 'opciones',
            opciones: PERFILES_USO_CE3X,
            propuesto: null,
        });
    }
    if (terciario && !actividadIlum(cfg.ilum_actividad)) {
        preguntas.push({
            clave: 'ilum_actividad',
            titulo: 'Actividad principal (iluminación)',
            ayuda: 'En un terciario la iluminación es una instalación más. Se estima con la '
                 + 'actividad, lámpara LED y la iluminancia que CE3X propone para ella; se '
                 + 'cambia planta a planta en Instalaciones.',
            tipo: 'opciones',
            opciones: ACTIVIDADES_ILUMINACION_CE3X.map(a => a.valor),
            propuesto: null,
        });
    }

    // REGLA — «contestado» NO es solo «contestado EN ESTE POPUP». El mismo dato
    // se teclea en la pestaña de INSTALACIONES («Con acumulación» + los litros),
    // que es además la que MANDA (`equipoConAjustes` pisa lo derivado). Mirando
    // solo su propia clave, el popup volvía a preguntar por un depósito que ya
    // estaba puesto — y un popup que pregunta lo que ya has contestado se
    // responde sin leer, que es justo lo que no puede pasar con los otros.
    //: Si la MEDIDA lleva depósito, la caldera lleva ese (`litrosDeLaMedida`):
    //: no hay nada que preguntar.
    if (!acumulacionYaDicha(cfg) && !litrosDeLaMedida(expediente)
        && (cfg.acumulacion_litros === undefined || cfg.acumulacion_litros === null)) {
        preguntas.push({
            clave: 'acumulacion_litros',
            titulo: '¿La caldera actual tiene depósito de acumulación de ACS?',
            ayuda: 'El depósito es del edificio, no de la caldera: no se tira al cambiar '
                 + 'el equipo, así que el CEE final lo hereda. Se mide en la visita y no '
                 + 'está en ningún campo del expediente.',
            tipo: 'sino_numero',
            unidad: 'litros',
            propuesto: 150,
            siNo: 'El equipo sale SIN acumulación, como hasta ahora.',
        });
    }
    // Y la demanda de ACS puede venir dicha del propio CERTIFICADO: es el toggle
    // L/D de la rejilla del CEE, los mismos litros/día y con el mismo sentido.
    // En un terciario, si el expediente ya tiene su D_ACS (la del CIFO), ESA es la
    // respuesta y no se pregunta; si no la hay, no se propone nada: el 140 es de
    // una vivienda.
    const ter = terciario ? litrosAcsDelExpediente(expediente) : null;
    if (!litrosDiaDelCee(expediente) && !ter
        && (cfg.demanda_acs === undefined || cfg.demanda_acs === null)) {
        preguntas.push({
            clave: 'demanda_acs',
            titulo: 'Demanda de ACS',
            ayuda: terciario
                ? 'Los litros/día a 60 °C que CE3X pide en Datos generales. En un terciario '
                  + 'va por uso y ocupación (CTE HE-4), y el expediente no tiene su D_ACS: '
                  + 'sin ella no se escribe el fichero.'
                : 'Los litros/día que CE3X pide en Datos generales. 140 es el valor con '
                  + 'el que salen los expedientes ya emitidos.',
            tipo: 'numero',
            unidad: 'litros/día',
            propuesto: terciario ? null : AJUSTES_POR_DEFECTO.demanda_acs,
        });
    }
    return preguntas;
}


/**
 * ¿Consta ya si la caldera actual tiene depósito?
 *
 * Vale tanto el SÍ (con sus litros: sin ellos el equipo sale igualmente sin
 * acumulación, así que sigue faltando el dato) como el NO — decir que no lo
 * tiene es una respuesta, no un hueco.
 */
function acumulacionYaDicha(cfg) {
    const i = cfg?.instalacion;
    if (!i) return false;
    //: Si la caldera se ha dejado en SOLO calefacción, su depósito de ACS no es
    //: una pregunta: el agua la da otro equipo, y sus litros van en ESE equipo.
    if (i.slot && !tipoEquipo(i.slot).servicios.includes('acs')) return true;
    if (i.acumulacion === false) return true;
    return i.acumulacion === true && Number(i.litros_acumulacion) > 0;
}

/** ¿Declara el certificado sus litros/día? (los del `.xml` o, si no, el toggle L/D). */
function litrosDiaDelCee(expediente) {
    return litrosDia(expediente?.cee || {}) > 0;
}

//: Dónde vive lo tecleado en Instalaciones para cada fase. El INICIAL conserva
//: la clave de siempre, para no perder lo ya guardado en los expedientes.
export const claveInstalacion = (fase) =>
    (fase === 'final' ? 'instalacion_final' : 'instalacion');

const ajustesDeFase = (cfg, fase) => cfg?.[claveInstalacion(fase)];

//: Y los equipos AÑADIDOS, también por fase. Eran una sola lista para las dos, y
//: el CEE final COPIA el inicial —que ya los lleva escritos—: un termo añadido
//: en el inicial se volvía a escribir en el final encima del suyo, y junto a una
//: aerotermia que ya da el ACS salía el agua caliente cubierta al 200 %. En el
//: final se añade lo que instala la OBRA; lo del inicial lo conserva (o lo
//: retira) el motor al copiar el fichero, según lo que asuma el equipo nuevo.
export const claveExtras = (fase) =>
    (fase === 'final' ? 'equipos_extra_final' : 'equipos_extra');

const extrasDeFase = (cfg, fase) => {
    const l = cfg?.[claveExtras(fase)];
    return Array.isArray(l) ? l : [];
};

/**
 * Lo que el CEE FINAL CONSERVA del inicial, servicio a servicio.
 *
 * El final se hace COPIANDO el `.cex` inicial, y el motor retira de él solo los
 * servicios que asume el equipo nuevo: si la aerotermia se deja en SOLO
 * calefacción, la caldera del inicial se queda para el ACS. Sin esto la pestaña
 * del final contaría el ACS al 0 % —y mandaría a añadir un equipo que ya está—.
 *
 * Es la MISMA regla que `construir_instalaciones` (retirar / `_sin_servicios`),
 * calculada sobre la cara INICIAL de esta pantalla. Lo que manda al generar es
 * el fichero inicial que haya en Drive: si alguien lo corrigió en CE3X, el
 * motor ve lo suyo.
 */
function conservadosDelInicial({ expediente, superficie, cfg, finales, hibridacion }) {
    const ini = instalacionExistente({ expediente, superficie,
                                       litros: positivo(cfg.acumulacion_litros) });
    const principal = equipoConAjustes(ini.equipo || ini.parcial || null,
                                       ajustesDeFase(cfg, 'inicial'), { superficie }).equipo;
    const iniciales = [principal,
        ...extrasDeFase(cfg, 'inicial').map(x => equipoAnadido(x, { superficie }).equipo)]
        .filter(Boolean);
    // La refrigeración nunca retira nada: los aires que ya hay se quedan.
    const asumidos = new Set(finales.flatMap(e => tipoEquipo(e.slot).servicios)
        .filter(s => s !== 'refrigeracion'));
    const conservados = [];
    for (const e of iniciales) {
        const serv = tipoEquipo(e.slot).servicios;
        const pct = (s) => Number(e[`pct_${s}`] ?? 100);
        if (hibridacion && serv.some(s => asumidos.has(s))) {
            // HIBRIDACIÓN: no se retira; se queda con su parte de cada servicio.
            const parte = Number(hibridacion.pct_generador_previo) / 100;
            conservados.push({ nombre: e.nombre, slot: e.slot, hibridacion: true,
                               pct: Object.fromEntries(serv.map(s =>
                                   [s, Math.round(pct(s) * parte * 10) / 10])) });
            continue;
        }
        const resto = serv.filter(s => !asumidos.has(s));
        if (!resto.length) continue;
        conservados.push({ nombre: e.nombre, slot: e.slot,
                           pct: Object.fromEntries(resto.map(s => [s, pct(s)])) });
    }
    return conservados;
}

/** El nombre del conjunto de medidas, con el equipo de ACS si va aparte. */
function nombreDelConjunto(expediente, equipo, modelos) {
    const d = resolverCe3x(expediente, { modelos });
    return d?.nombreConjunto || equipo?.nombre || 'La actuación de este expediente';
}

/**
 * Las casillas del diálogo «Opciones del Informe» de CE3X.
 *
 * REGLA — el texto es el MISMO que la app ya da en «Ayudas CEE», importado y no
 * copiado: es el párrafo que el certificador pega a mano en ese cuadro y que
 * viaja al PDF del certificado. Dos copias dirían cosas distintas el día que se
 * corrija una.
 *
 * Las fechas son las de ESTA fase (el CEE final se visita y se firma meses
 * después del inicial). La de FIRMA es la de emisión del certificado. Lo que no
 * conste se deja en blanco: una fecha inventada se imprime en el certificado.
 */
export function informeCe3x(expediente, fase = 'inicial', { terciario = false, observaciones = null } = {}) {
    const cee = expediente?.cee || {};
    const doc = expediente?.documentacion || {};
    const suf = fase === 'final' ? 'final' : 'inicial';
    const de = (clave) => cee[clave] || doc[clave] || null;
    // El párrafo habla del «inmueble» en todo menos en una frase, que dice
    // «la vivienda analizada»: en un hotel o una iglesia eso es falso.
    const pruebas = terciario
        ? PRUEBAS_CERTIFICADOR.replace('de la vivienda analizada', 'del edificio analizado')
        : PRUEBAS_CERTIFICADOR;
    // Lo que el certificador quiere que conste de ESTE certificado (p. ej. que el
    // año de construcción no es el de Catastro): `ajustes.observaciones`, en texto
    // llano. Va al final del mismo cuadro (Anexo IV, «pruebas, comprobaciones e
    // inspecciones»), que es la casilla de observaciones del técnico.
    const extra = String(observaciones || '').trim();
    return {
        pruebas: extra ? `${pruebas}\n\n${extra}` : pruebas,
        // La casilla «Recomendaciones para un uso eficiente» (Anexo III, 1), que
        // solo existe en CE3X 3.1. Viaja en texto llano: los `<br>` que la 3.1
        // necesita los pone el motor (`informe_a_31`), que sabe la versión.
        recomendaciones: recomendacionesUso({ terciario }),
        fecha_emision: de(`fecha_firma_cee_${suf}`),
        fecha_visita: de(`fecha_visita_cee_${suf}`),
    };
}


/**
 * Factor de centralización del ACS (CTE DB-HE 2019, Anejo F, tabla b): con
 * más viviendas servidas por una misma instalación, menos simultaneidad.
 */
export function factorCentralizacionAcs(n) {
    const v = Number(n) || 0;
    if (v <= 3) return 1;
    if (v <= 10) return 0.95;
    if (v <= 20) return 0.90;
    if (v <= 50) return 0.85;
    if (v <= 75) return 0.80;
    if (v <= 100) return 0.75;
    return 0.70;
}

/**
 * Lo que cambia la ficha cuando lo que se certifica es un BLOQUE COMPLETO
 * (`inputs.tipoInmueble === 'bloque'`): el EDIFICIO entero de una comunidad de
 * propietarios con la instalación centralizada.
 *
 * POR QUÉ EXISTE (2026-11-20, 4270003XH6046N, Murcia, 14 viviendas, vía FM con
 * f_M = 3): el `.cex` salía como «Unifamiliar», con UNA unidad de uso y los
 * 140 l/día de una vivienda — la demanda de ACS del edificio, ~12 veces menor.
 *
 * REGLA — lo puesto por el certificador MANDA; esto solo PROPONE:
 *   · tipo de edificio «Bloque de Viviendas»;
 *   · unidades de uso = las viviendas del bloque (`numViviendas`, de Catastro);
 *   · ACS = 140 l/día por vivienda (el mismo por defecto de una vivienda) × nº de
 *     viviendas × el factor de centralización del CTE (14 → 0,90 → 1.764 l/día).
 */
export function propuestaDeBloque(expediente, ajustes = {}) {
    const inputs = expediente?.oportunidades?.datos_calculo?.inputs
        || expediente?.datos_calculo?.inputs || {};
    if (inputs.tipoInmueble !== 'bloque') return null;
    const n = parseInt(inputs.numViviendas || inputs.numOwners, 10) || null;
    const out = { viviendas: n, avisos: [] };
    if (!ajustes?.tipo_edificio) out.tipo_edificio = 'Bloque de Viviendas';
    if (!(Number(ajustes?.demanda_acs) > 0) && n) {
        const f = factorCentralizacionAcs(n);
        out.demanda_acs = Math.round(AJUSTES_POR_DEFECTO.demanda_acs * n * f);
        out.avisos.push(`BLOQUE de ${n} viviendas: ACS propuesta ${out.demanda_acs} l/día `
            + `(${AJUSTES_POR_DEFECTO.demanda_acs} l/día × ${n} viviendas × ${String(f).replace('.', ',')} `
            + 'de centralización, CTE HE Anejo F). Corrígela si el bloque tiene otro reparto de dormitorios.');
    }
    if (!n) {
        out.avisos.push('BLOQUE sin nº de viviendas en la simulación: pon las unidades de uso a mano.');
    }
    return out;
}

export function fichaCe3x({ expediente, cliente, geo, envolvente, ajustes, imagenes,
                            certificador, modelos = {},
                            fase = 'inicial', medidas = null } = {}) {
    const g = geo?.geometria || geo || {};
    const inmueble = g.modelo?.catastro?.inmueble || {};
    const bloque = propuestaDeBloque(expediente, ajustes);
    const cfg = { ...AJUSTES_POR_DEFECTO, ...(ajustes || {}),
                  ...(bloque?.tipo_edificio ? { tipo_edificio: bloque.tipo_edificio } : {}),
                  ...(bloque?.demanda_acs ? { demanda_acs: bloque.demanda_acs } : {}) };
    const avisos = [...(bloque?.avisos || [])];
    //: Con qué PROGRAMA de CE3X se escribe (residencial, pequeño o gran
    //: terciario). Va en la cabecera del fichero y cambia dos campos de los
    //: datos generales y la iluminación; nada más.
    const { tipo: tipoCe3x, elegido: tipoElegido } = tipoCe3xDe(ajustes, expediente);
    const terciario = esTerciarioCe3x(tipoCe3x);
    //: Con qué VERSIÓN de CE3X se escribe: la 3.1 (vigente desde el
    //: 01/10/2026) salvo que se elija la 2.3. El cálculo es el mismo; cambian la
    //: forma del fichero y lo que pide cada una (ver `versionCe3x.js`).
    const { version: versionCe3x, elegida: versionElegida } = versionCe3xDe(ajustes);
    if (!tipoElegido && terciario) {
        avisos.push('Se propone PEQUEÑO TERCIARIO porque el expediente es de una ficha del '
                    + 'terciario: confírmalo (o elige gran terciario) antes de generar.');
    }

    // Cada dato derivado se puede corregir a mano: el certificador tiene el
    // edificio delante y Catastro se equivoca —una ampliación sin declarar, una
    // planta que consta como almacén y es vivienda—. Lo que ponga MANDA, y sale
    // dicho: el `de:` pasa a decir que lo puso él.
    const puesto = (clave, derivado, de) => (cfg[clave] !== undefined && cfg[clave] !== null
        && cfg[clave] !== '' && String(cfg[clave]) !== String(derivado)
        ? { valor: cfg[clave], de: 'puesto a mano por el certificador' }
        : { valor: derivado, de });

    const anio = Number(cfg.anio ?? inmueble.antiguedad ?? expedienteAnio(expediente)) || null;
    const zona = String(cfg.zona || zonaDelExpediente(expediente) || '').toUpperCase() || null;
    if (!anio) avisos.push('No consta el año de construcción: sin él no se pueden fijar las transmitancias.');
    if (!zona) avisos.push('No consta la zona climática del expediente.');

    const dir = partesDireccion(inmueble.direccion);
    const contacto = contactoDelCliente(cliente);
    const habitables = plantasHabitables(g);
    const superficieMedida = superficieHabitable(g);
    //: La superficie que se DECLARA manda también en la que sirve cada equipo.
    //: Si el certificador la corrige a mano (un porche cerrado que Catastro
    //: cuenta como soportal), los equipos no pueden seguir con la medida: CE3X
    //: mide la cobertura del ACS por superficie y no califica — medido en
    //: 2026CEE_61, termo con 110 m² y vivienda de 146: «La instalación de ACS no
    //: está bien definida. El porcentaje de demanda cubierta debe ser el 100 %».
    const superficie = positivo(cfg.superficie_util_habitable)
        ? Math.round(positivo(cfg.superficie_util_habitable)) : superficieMedida;
    //: El respaldo tiene que ser el MISMO que el del motor (`Opciones.floor_height`),
    //: porque es el que se usó para MEDIR las fachadas: si aquí se declarara otra
    //: altura, las superficies del .cex no cuadrarían con la que dice.
    const altura = Number(g.parametros?.floor_height_m) || 2.8;
    const he4 = zonaHe4(dir.provincia, cfg);
    // La ENVOLVENTE es la misma en las dos fases —la obra no la toca— y lo único
    // que cambia es el generador: en el inicial la caldera que se sustituye, en
    // el final la aerotermia que entra. Verificado comparando pickle a pickle
    // los dos `.cex` de 26RES060_186: solo cambia el de instalaciones.
    const esFinal = fase === 'final';
    const derivada = esFinal
        ? instalacionNueva({ expediente, superficie, modelos, delFichero: true })
        : instalacionExistente({ expediente, superficie,
                                litros: positivo(cfg.acumulacion_litros) });
    // Lo que el certificador haya tecleado en la pestaña de Instalaciones manda
    // sobre lo derivado, y con ello puede RESCATAR un equipo que no se escribía
    // (el caso típico: falta la potencia de la caldera y la teclea él).
    //
    // ⚠️ POR FASE. Era un único `cfg.instalacion` para las dos, y la pestaña de
    // Instalaciones tiene dos caras: «CEE inicial · caldera» y «CEE final ·
    // aerotermia». Lo tecleado para la caldera se aplicaba encima de la
    // aerotermia y el CEE FINAL salía con el generador llamado «CALDERA DOMUSA
    // CLIMA MIX 20 GE» —con su potencia y su rendimiento de combustión—, o sea
    // declarando que la obra instaló otra caldera. El depósito no se pierde por
    // separarlos: al final le llega del propio `.cex` que copia
    // (`_heredar_acumulacion`), que es una fuente mejor.
    //: Con la potencia sin declarar, lo derivado llega como PARCIAL: es la base
    //: que completa lo tecleado, y el aviso de «falta» lo decide lo que siga
    //: faltando después de aplicarlo, no lo que faltaba antes.
    const conMano = equipoConAjustes(derivada.equipo || derivada.parcial || null,
                                     ajustesDeFase(cfg, fase), { superficie });
    // Y los que se hayan AÑADIDO: un termo para el ACS, un aire acondicionado.
    // En CE3X son equipos aparte, cada uno con el % de demanda que cubre.
    const anadidos = extrasDeFase(cfg, fase).map(x => equipoAnadido(x, { superficie }));
    // Lo que el FINAL conserva del inicial (el motor lo deja al copiar el fichero).
    const conservados = esFinal
        ? conservadosDelInicial({ expediente, superficie, cfg,
                                  finales: [conMano.equipo, ...(derivada.extras || []),
                                            ...anadidos.map(a => a.equipo)].filter(Boolean),
                                  hibridacion: derivada.hibridacion })
        : [];
    const avisoUso = avisoCambioDeUso(conMano.cambioDeUso, [
        ...(derivada.extras || []), ...anadidos.map(a => a.equipo).filter(Boolean),
        ...conservados.map(c => ({ servicios: Object.keys(c.pct || {}) })),
    ]);
    const instalacion = {
        equipo: conMano.equipo,
        // Los EXTRAS son los equipos que la propia derivación necesita además
        // del generador: hoy, el que resuelve el ACS cuando no lo hace la bomba
        // de calefacción. Sin ellos CE3X no deja calcular («la instalación de
        // ACS no está bien definida»). Van antes que los AÑADIDOS a mano, que
        // son los que el certificador mete en su pestaña.
        equipos: [conMano.equipo, ...(derivada.extras || []),
                  ...anadidos.map(a => a.equipo)].filter(Boolean),
        falta: conMano.equipo ? null : (conMano.falta || derivada.falta),
        avisos: [...sinAvisosDeAcs(derivada.avisos, conMano.equipo)
                     .filter(a => a !== AVISO_CALDERA_SIN_NOMBRE
                              || !String(ajustesDeFase(cfg, fase)?.nombre || '').trim()),
                 ...conMano.avisos,
                 ...(avisoUso ? [avisoUso] : []),
                 ...anadidos.flatMap(a => a.avisos)],
    };
    // Los aires que el cliente dijo tener. En el INICIAL, si no hay ningún
    // equipo de frío declarado, se dice: son equipos existentes y el CEE los
    // tiene que recoger. En el final no: los conserva del inicial al copiarlo.
    const aires = airesDelCliente(expediente);
    if (!esFinal && aires?.tiene
        && !instalacion.equipos.some(e => tipoEquipo(e?.slot).servicios.includes('refrigeracion'))) {
        instalacion.avisos.push(`Según ${aires.de}, la vivienda tiene aire acondicionado`
            + `${aires.num ? ` (${aires.num} ${aires.num === 1 ? 'aparato' : 'aparatos'})` : ''} `
            + 'y no hay ningún equipo de refrigeración: añádelos en Instalaciones '
            + '(«Aires acondicionados»).');
    }
    // Las MEDIDAS DE MEJORA que el certificador haya marcado en su pestaña. Sin
    // elección manda lo que describe la fase (ver `medidasCe3x`).
    //
    // REGLA — la elección se GUARDA con el trabajo, POR FASE
    // (`ajustes.medidas_elegidas = { inicial: [...], final: [...] }`), y la
    // usan igual la ventana y la skill (2026-10-15). Vivía solo en la pantalla
    // y en el plan de la skill: regenerar desde la ventana un `.cex` hecho por
    // la skill lo dejaba SIN medidas (26RES060_217). Una lista que llega por
    // parámetro manda sobre la guardada (es la que se está eligiendo ahora).
    const elegidas = Array.isArray(medidas) ? medidas
        : (Array.isArray(cfg.medidas_elegidas?.[fase]) ? cfg.medidas_elegidas[fase] : null);
    const mejora = medidasCe3x({ expediente, superficie, fase, elegidas, modelos,
                                 //: Sin aerotermia en el expediente, la de la
                                 //: SIMULACIÓN (`conAerotermiaSimulada`), si la
                                 //: receta lo dice: la pone la skill o la casilla
                                 //: de la pestaña, y vale igual para las dos.
                                 generica: cfg.aerotermia_generica === true,
                                 //: Lo que cuestan las placas de la 2.ª medida
                                 //: (aerotermia + autoconsumo, 1.000 €/kWp). NO es
                                 //: `autoconsumo_inversion`: ésa dice que la OBRA
                                 //: trae placas y cambia la medida por defecto.
                                 inversionFvSegunda: cfg.fv_segunda?.inversion,
                                 textos: cfg.medidas_texto,
                                 autoconsumoKwh: cfg.autoconsumo_kwh,
                                 // Lo que dijo PVGIS de este sitio (kWh por
                                 // kWp), si se consultó en la pestaña: da los kWp.
                                 autoconsumoFv: cfg.autoconsumo_pvgis,
                                 // Lo que cuestan las placas (con el MISMO
                                 // criterio de IVA que la inversión de la
                                 // aerotermia), para la medida que junta las dos.
                                 autoconsumoInversion: cfg.autoconsumo_inversion,
                                 // El consumo eléctrico CON la aerotermia, mes
                                 // a mes, medido por CE3X en la medida del
                                 // inicial (`cee_inicial.js`): el tope de las
                                 // placas de su conjunto en 2.ª fase. Se guarda
                                 // con el trabajo (la skill, o el PC al
                                 // calificar): sin él la ventana no podría
                                 // rehacer la 2.ª medida igual.
                                 consumoMedida: cfg.autoconsumo_consumo_medida,
                                 // La medida es «el edificio con la instalación
                                 // del CEE FINAL»: si en la cara del final se ha
                                 // cambiado el uso de la aerotermia o se ha
                                 // añadido un equipo, la medida dice lo mismo.
                                 final: { ajustes: ajustesDeFase(cfg, 'final'),
                                          extras: extrasDeFase(cfg, 'final') },
                                 // Los equipos de ESTA fase, para que una medida
                                 // de hibridación copie la caldera tal y como se
                                 // escribe aquí. Solo en el INICIAL: en el final
                                 // estos equipos son ya la aerotermia, y
                                 // copiarla como «la caldera que se queda» la
                                 // declararía dos veces.
                                 existentes: esFinal ? null : instalacion.equipos });
    if (!he4.valor) {
        avisos.push(`Zona climática HE4 sin determinar para ${dir.provincia || 'esta provincia'}: `
                    + 'es la de radiación solar (ACS) y hay que ponerla a mano.');
    }

    // En un terciario el «tipo de edificio» es el perfil de uso, que no sirve
    // para nombrarlo («INTENSIDAD BAJA - 24H EN …» no es un nombre): se dice
    // si es un edificio o un local.
    const ambito = AMBITOS_CE3X.includes(cfg.ambito) ? cfg.ambito : 'Edificio completo';
    const rotuloEdificio = terciario
        ? (ambito === 'Local' ? 'LOCAL' : 'EDIFICIO')
        : (cfg.tipo_edificio || '').toUpperCase();
    // La demanda de ACS del terciario: lo tecleado, los litros del propio
    // certificado o la D_ACS del expediente deshecha a litros. NUNCA el 140 de
    // una vivienda: en un hotel son miles.
    const litrosTer = terciario ? litrosAcsDelExpediente(expediente) : null;
    const demandaAcs = ajustes?.demanda_acs > 0
        ? dato(Number(ajustes.demanda_acs), 'DECISIÓN del certificador')
        : (litrosDia(expediente?.cee || {}) > 0
            ? dato(litrosDia(expediente.cee),
                   'los litros/día que declara el Certificado de Eficiencia Energética')
            : terciario
                ? dato(litrosTer, litrosTer
                    ? 'la D_ACS del expediente (la del CIFO) en litros/día a 60 °C'
                    : 'SIN DETERMINAR: en un terciario va por uso y ocupación (CTE HE-4)')
                : dato(cfg.demanda_acs, 'DECISIÓN del certificador (valor por defecto)'));
    const ilum = terciario ? iluminacionCe3x(ajustes || {}, plantasHabitables(g)) : null;
    //: La normativa que declara el `.cex` decide también sus U (la tabla de CE3X
    //: va por periodo): se calcula una vez y se usa en los dos sitios.
    const normativaFicha = normativaDeLaFicha(cfg.normativa, anio, versionCe3x);

    const ficha = {
        //: El PROGRAMA de CE3X. Lo lee el motor para la cabecera, los datos
        //: generales y la iluminación.
        tipo_edificio_ce3x: tipoCe3x,
        //: La VERSIÓN de CE3X (2.3 o 3.1). Lo lee el motor para la cabecera y
        //: para añadir lo que la 3.1 pide de más (`ce3x31`, abajo).
        version_ce3x: versionCe3x,
        administrativos: {
            nombre_edificio: dato(`${rotuloEdificio} EN ${dir.calle}`.trim(),
                                  'compuesto con la dirección de Catastro'),
            direccion: dato(dir.calle, 'CATASTRO'),
            // ⚠️ SIEMPRE por `provinciaCe3x`, aunque venga bien: es un
            // DESPLEGABLE de CE3X, y una provincia que no case letra a letra
            // deja el campo VACÍO — y con él la zona climática, que es de donde
            // cuelga media ficha. La BD las guarda en MAYÚSCULAS
            // (`normalizeData`), así que llegan como 'CIUDAD REAL'.
            provincia: dato(provinciaCe3x(dir.provincia), 'CATASTRO'),
            // 'Otro' + el nombre en texto: el desplegable de municipios de CE3X
            // no tiene los nombres tal cual los escribe Catastro, y elegir uno
            // parecido cambiaría el municipio del certificado.
            localidad_lista: dato('Otro', 'el desplegable de CE3X no casa con el nombre de Catastro'),
            localidad_texto: dato(dir.municipio, 'CATASTRO'),
            // El CP del EDIFICIO es el del inmueble (la instalación), no el del
            // domicilio del cliente: un titular que vive en otra ciudad ponía
            // su CP en el certificado (2026CEE_62: 13329 en un local de Marbella).
            codigo_postal: expediente?.instalacion?.codigo_postal
                ? dato(String(expediente.instalacion.codigo_postal), 'dirección del inmueble')
                : dato(cliente?.codigo_postal || null, 'ficha del cliente (el inmueble no tiene CP)'),
            referencia_catastral: dato(refCatastral(geo, expediente), 'CATASTRO'),
            cliente_nombre: dato(nombreCliente(cliente), 'ficha del cliente'),
            cliente_direccion: dato(cliente?.direccion || null, 'ficha del cliente'),
            cliente_localidad: dato(cliente?.municipio || null, 'ficha del cliente'),
            cliente_provincia: dato(provinciaCe3x(cliente?.provincia || dir.provincia),
                                    'ficha del cliente'),
            cliente_cp: dato(cliente?.codigo_postal || null, 'ficha del cliente'),
            cliente_telefono: contacto.telefono,
            cliente_email: contacto.email,
        },
        generales: {
            normativa: normativaFicha,
            // El campo [1] del pickle 2: el tipo de vivienda en un residencial,
            // el PERFIL DE USO en un terciario. Con claves distintas para que
            // la pantalla y el motor no los confundan.
            ...(terciario ? {
                perfil_uso: dato(PERFILES_USO_CE3X.includes(cfg.perfil_uso) ? cfg.perfil_uso : null,
                                 'DECISIÓN del certificador: intensidad y horas de uso'),
                ambito: dato(ambito, cfg.ambito ? 'DECISIÓN del certificador'
                                                : 'por defecto: se certifica el edificio entero'),
            } : {
                tipo_edificio: dato(cfg.tipo_edificio, 'DECISIÓN del certificador'),
            }),
            zona_climatica_he1: puesto('zona', zona, 'zona climática del expediente'),
            zona_climatica_he4: dato(he4.valor, he4.de),
            // La zona de la NBE-CT-79 (V…Z): CE3X la guarda aparte y no la enseña,
            // y de ella salen sus «Estimados» de 1980 a 2007. Con la localidad
            // «Otro» —la nuestra— la deduce de la HE-1; si se escribiera otra, un
            // cerramiento puesto en «Estimados» en CE3X saldría con la U de otra
            // zona (26RES060_188, E1: cubierta 0,90 en vez de 0,70).
            zona_nbe: dato(zonaNbe(zona),
                           'la de CE3X para la zona HE-1 con la localidad «Otro»'),
            superficie_util_habitable: puesto('superficie_util_habitable', superficieMedida,
                                              deQuienSaleLoQueCuenta(g, 'superficie')),
            // Por defecto la MISMA con la que el motor midió las fachadas: si se
            // escribiera otra, las superficies del .cex no cuadrarían con la
            // altura que declara. Se puede cambiar, pero entonces hay que volver
            // a traer la envolvente con esa altura.
            altura_libre_planta: puesto('altura_libre_planta', altura,
                                        'la altura con la que se midió la envolvente'),
            n_plantas_habitables: puesto('n_plantas_habitables', habitables.length || 1,
                                         deQuienSaleLoQueCuenta(g, 'plantas')),
            // Los litros/día que CE3X pide en Datos generales. Si el propio
            // CERTIFICADO los declara (el toggle L/D de la rejilla del CEE) son
            // ESOS: es un dato del certificado, no una estimación nuestra. Lo
            // tecleado a mano en el popup manda sobre él, que para eso se teclea.
            demanda_acs: demandaAcs,
            masa_particiones: dato(cfg.masa_particiones, 'DECISIÓN del certificador (valor por defecto)'),
            // En un TERCIARIO, 0,8 ren/h FIJO (decisión del 2026-09-28): es la
            // que llevan los terciarios de Brokergy (la hospedería y la casa
            // rural) y la más repetida del corpus (22 de 43). La tabla por año
            // es la de la simulación de una VIVIENDA. Se puede cambiar a mano.
            ventilacion: terciario
                ? puesto('ventilacion', VENTILACION_TERCIARIO,
                         'valor fijo de Brokergy para el terciario (0,8 ren/h)')
                : puesto('ventilacion', anio ? getVentanaYACHByYear(anio, zona).ach : null,
                         'la MISMA renovación/hora que usó la simulación'),
            ano_construccion: puesto('anio', anio, 'CATASTRO'),
            // Las dos imágenes del `.cex`, en base64. Las baja el BACKEND del
            // Catastro (son las mismas que la app ya enseña en la ficha
            // catastral) y llegan aquí ya descargadas: este módulo es puro y
            // no habla con la red. Si no vienen, el .cex sale sin ellas — es
            // válido igual y el certificador puede ponerlas en CE3X.
            foto_edificio: dato(imagenes?.foto_edificio || null,
                                'CATASTRO: foto de fachada del inmueble'),
            plano_situacion: dato(imagenes?.plano_situacion || null,
                                  'CATASTRO: croquis de la parcela'),
        },
        termicas: transmitancias(anio, zona, {
            particionArriba: particionArriba(g),
            retoques: cfg.transmitancias,
            normativa: normativaFicha.valor,
        }),
        ...(tecnicoCe3x(certificador) ? { tecnico: tecnicoCe3x(certificador) } : {}),
        ...(instalacion.equipos.length ? { instalaciones: instalacion.equipos } : {}),
        //: HIBRIDACIÓN en el CEE final: el generador del fichero que se copia NO
        //: se retira, se queda con su parte de la demanda. Es lo único que el
        //: motor no puede deducir del `.cex` que tiene delante.
        ...(derivada.hibridacion ? { hibridacion: derivada.hibridacion } : {}),
        //: QUÉ falta, en ESTRUCTURA y no dentro de la frase de un aviso: lo lee
        //: la pestaña de Instalaciones para decirlo en una línea, y leer eso de
        //: un texto en castellano se rompe la primera vez que alguien mejore la
        //: redacción.
        ...(!instalacion.equipo && instalacion.falta
            ? { instalaciones_falta: instalacion.falta } : {}),
        ...(mejora.medidas.length ? { medidas: mejora.medidas } : {}),
        //: La ILUMINACIÓN de un terciario: la del edificio y la de cada planta
        //: que sea otra cosa. El motor la escribe por zona, con la superficie de
        //: cada una; `filas` es solo para la pantalla (no la lee el motor).
        ...(ilum ? { iluminacion: { defecto: ilum.defecto, por_nivel: ilum.por_nivel,
                                    filas: ilum.filas } } : {}),
        informe: informeCe3x(expediente, fase, { terciario, observaciones: cfg.observaciones }),
        envolvente: {
            espacio: 'auto',
            incluir_plantas: habitables.map(p => p.planta),
            excluir_ids: {
                ids: [],
                _de: 'las plantas no habitables ya quedan fuera por `incluir_plantas`',
            },
            huecos: [],
            medianeras_como_particion: [],
            ...(envolvente || {}),
        },
    };

    //: Lo que la 3.1 pide de más —uso y protección del edificio, la titulación
    //: del desplegable, la superficie útil, las unidades de uso y las plantas—,
    //: con lo que la app propone y lo que haya tocado el certificador. Viaja al
    //: motor en `ce3x31`; en la 2.3 no existe y no se manda.
    const ce31 = esModerna(versionCe3x) ? datosCe3x31({
        ajustes, terciario,
        tipoEdificio: cfg.tipo_edificio,
        viviendasBloque: bloque?.viviendas || null,
        superficie: ficha.generales.superficie_util_habitable?.valor,
        plantas: ficha.generales.n_plantas_habitables?.valor,
        //: Las plantas sobre y bajo rasante del EDIFICIO ENTERO, de Catastro
        //: (manual de la 3.2, 6.6), no las habitables de lo que se certifica.
        edificio: plantasDelEdificio(g),
        titulacion: ficha.tecnico?.titulacion || null,
        actividad: ilum?.defecto?.actividad || null,
        normativa: ficha.generales.normativa?.valor || null,
    }) : null;
    if (ce31) {
        ficha.ce3x31 = ce31.valores;
        avisos.push(...ce31.avisos);
    }

    avisos.push(...instalacion.avisos, ...mejora.avisos);
    for (const t of ficha.termicas._retocadas || []) {
        avisos.push(`Transmitancia cambiada por el certificador — ${t}`);
    }
    if (!ficha.tecnico && certificador?.es_agente_ia === true) {
        avisos.push('El certificador asignado es el AGENTE IA, que no firma: el .cex sale sin '
                    + 'los datos del técnico. Se ponen al asignar el técnico que lo firma (o en CE3X).');
    } else if (!ficha.tecnico) {
        avisos.push(expediente?.es_oportunidad
            ? 'Es una OPORTUNIDAD: aún no hay técnico certificador, así que el .cex sale sin '
              + 'sus datos. Al aceptarla, vuelve a generarlo desde el expediente (o ponlos en CE3X).'
            : 'El expediente no tiene certificador asignado: el .cex sale sin '
              + 'los datos del técnico (se ponen en CE3X).');
    } else {
        if (!ficha.tecnico.titulacion) {
            avisos.push(`${ficha.tecnico.nombre}: no consta su titulación habilitante en su `
                        + 'ficha, y CE3X la pide. Ponla en Prescriptores.');
        }
        //: El NIF es de quien FIRMA. Sin él, la casilla sale vacía y el
        //: certificado no identifica al técnico — que es de lo poco que CE3X
        //: no deja arreglar después sin volver a abrir el fichero.
        if (!ficha.tecnico.nif) {
            avisos.push(`${ficha.tecnico.nombre}: no consta su NIF (el de la PERSONA que `
                        + 'firma, no el CIF de la empresa). Ponlo en Prescriptores.');
        }
        if (ficha.tecnico.empresa && ficha.tecnico.empresa !== ficha.tecnico.nombre
            && !ficha.tecnico.cif_empresa) {
            avisos.push(`${ficha.tecnico.empresa}: no consta su CIF, y el .cex lo pide `
                        + 'junto a la razón social. Ponlo en Prescriptores.');
        }
    }
    if (!ficha.envolvente.incluir_plantas.length) {
        avisos.push('Catastro no declara ninguna planta habitable en esta parcela: '
                    + 'el .cex saldría sin cerramientos.');
    }
    for (const [bloque, campos] of Object.entries({ administrativos: ficha.administrativos,
                                                    generales: ficha.generales })) {
        for (const [campo, v] of Object.entries(campos)) {
            if (v && v.valor === null && OBLIGATORIOS[bloque]?.includes(campo)) {
                avisos.push(`Falta ${ROTULO_OBLIGATORIO[campo] || campo.replace(/_/g, ' ')} `
                            + `(${bloque}).`);
            }
        }
    }
    // El tipo NO va a los avisos: se enseña en la ventana de generar, al lado
    // del botón. Un aviso que sale en cada generación enseña a no leerlos.
    if (terciario) {
        if (!ilum?.defecto && !Object.keys(ilum?.por_nivel || {}).length) {
            avisos.push('Es un TERCIARIO y no está definida la iluminación: CE3X no calcula un '
                        + 'terciario sin ella. Elige la actividad en Instalaciones.');
        }
    }
    return { ficha, avisos, medidas: mejora.catalogo,
             // Los equipos TAL Y COMO los enseña la pestaña de Instalaciones: el
             // principal aunque aún no se pueda escribir (le falta la potencia,
             // p. ej.) —para poder completarlo ahí—, y en el FINAL lo que se
             // conserva del inicial. No viaja al motor: va fuera de `ficha`.
             equipos: {
                 principal: conMano.equipo || derivada.equipo || derivada.parcial || null,
                 conservados,
                 // De dónde sale cada dato del principal (chapa «Origen»).
                 origen: (derivada.equipo || derivada.parcial)?.origen || null,
             },
             // Los aires que el cliente dijo tener, para el bloque de
             // Instalaciones que los crea de un clic. Tampoco viaja al motor.
             aires,
             // El programa de CE3X y si lo ha elegido alguien: sin elegir, la
             // ventana lo pregunta como CE3X al crear un fichero.
             tipo_ce3x: { tipo: tipoCe3x, elegido: tipoElegido },
             // La VERSIÓN de CE3X, y en la 3.1 lo que pide de más con su
             // procedencia: la pantalla lo enseña y deja cambiarlo.
             version_ce3x: { version: versionCe3x, elegida: versionElegida,
                             ...(ce31 ? { valores: ce31.valores, de: ce31.de } : {}) },
             // Con los ajustes EN CRUDO, no con `cfg`: ahí los valores por
             // defecto ya están fusionados y `demanda_acs` nunca estaría sin
             // contestar — el popup no preguntaría lo que existe para preguntar.
             faltan: faltaPorPreguntar(ajustes || {}, { fase, expediente, tipo: tipoCe3x }) };
}

//: Los que el motor exige con valor; el resto puede ir vacío. El residencial
//: pide el tipo de vivienda y el terciario, en ese mismo campo, el perfil de uso.
const OBLIGATORIOS = {
    administrativos: ['nombre_edificio', 'direccion', 'provincia', 'localidad_lista',
                      'referencia_catastral'],
    generales: ['normativa', 'tipo_edificio', 'perfil_uso', 'zona_climatica_he1',
                'zona_climatica_he4', 'superficie_util_habitable', 'altura_libre_planta',
                'n_plantas_habitables', 'demanda_acs', 'masa_particiones', 'ventilacion',
                'ano_construccion'],
};

const ROTULO_OBLIGATORIO = {
    perfil_uso: 'el perfil de uso (intensidad y horas)',
    demanda_acs: 'la demanda diaria de ACS (litros/día)',
};

// ─── De dónde sale cada cosa ─────────────────────────────────────────────────

const dato = (valor, de) => ({ valor: valor === undefined ? null : valor, de });

/** Catastro escribe "CL MEJICO 4, PEDRO MUÑOZ, CIUDAD REAL" en una sola línea. */
function partesDireccion(texto) {
    const p = String(texto || '').split(',').map(s => s.trim()).filter(Boolean);
    return {
        calle: p[0] || null,
        municipio: p[1] || null,
        provincia: p[2] ? provinciaCe3x(p[2]) : null,
    };
}

//: El desplegable de provincias de CE3X las escribe capitalizadas ("Ciudad
//: Real") y Catastro en mayúsculas. Una provincia que no case deja el campo
//: vacío en CE3X, así que se normaliza; las preposiciones van en minúscula y
//: las tildes que Catastro se come se reponen.
const PROVINCIA_TILDE = {
    'ALAVA': 'Álava', 'AVILA': 'Ávila', 'CACERES': 'Cáceres', 'CADIZ': 'Cádiz',
    'CORDOBA': 'Córdoba', 'JAEN': 'Jaén', 'LEON': 'León', 'MALAGA': 'Málaga',
    'ALMERIA': 'Almería', 'GUIPUZCOA': 'Guipúzcoa', 'A CORUÑA': 'A Coruña',
};
//: Las SIGLAS de provincia (las de la matrícula antigua) y los códigos INE.
//:
//: ⚠️ CE3X no tolera una provincia que no esté en su desplegable: al abrir el
//: `.cex` salta «Error al abrir el fichero» y DEJA DE CARGAR todo lo que viene
//: detrás en el fichero —el NIF, la dirección y la titulación del técnico, y
//: los Datos generales enteros—. Medido el 01/10/2026 en 2026CEE_60: la ficha de
//: la clienta decía «CR», salía «Cr», y en el corpus de 1.606 `.cex` no hay ni
//: uno más con algo así (todos «Ciudad Real»).
const PROVINCIA_SIGLAS = {
    A: 'Alicante', AB: 'Albacete', AL: 'Almería', AV: 'Ávila', B: 'Barcelona',
    BA: 'Badajoz', BI: 'Vizcaya', BU: 'Burgos', C: 'A Coruña', CA: 'Cádiz',
    CC: 'Cáceres', CE: 'Ceuta', CO: 'Córdoba', CR: 'Ciudad Real', CS: 'Castellón',
    CU: 'Cuenca', GC: 'Las Palmas', GI: 'Girona', GR: 'Granada', GU: 'Guadalajara',
    H: 'Huelva', HU: 'Huesca', J: 'Jaén', L: 'Lleida', LE: 'León', LO: 'La Rioja',
    LU: 'Lugo', M: 'Madrid', MA: 'Málaga', ML: 'Melilla', MU: 'Murcia', NA: 'Navarra',
    O: 'Asturias', OR: 'Ourense', P: 'Palencia', PM: 'Baleares', PO: 'Pontevedra',
    S: 'Cantabria', SA: 'Salamanca', SE: 'Sevilla', SG: 'Segovia', SO: 'Soria',
    SS: 'Guipúzcoa', T: 'Tarragona', TE: 'Teruel', TF: 'Santa Cruz de Tenerife',
    TO: 'Toledo', V: 'Valencia', VA: 'Valladolid', VI: 'Álava', Z: 'Zaragoza', ZA: 'Zamora',
};
const PROVINCIA_INE = ['Álava', 'Albacete', 'Alicante', 'Almería', 'Ávila', 'Badajoz',
    'Baleares', 'Barcelona', 'Burgos', 'Cáceres', 'Cádiz', 'Castellón', 'Ciudad Real',
    'Córdoba', 'A Coruña', 'Cuenca', 'Girona', 'Granada', 'Guadalajara', 'Guipúzcoa',
    'Huelva', 'Huesca', 'Jaén', 'León', 'Lleida', 'La Rioja', 'Lugo', 'Madrid', 'Málaga',
    'Murcia', 'Navarra', 'Ourense', 'Asturias', 'Palencia', 'Las Palmas', 'Pontevedra',
    'Salamanca', 'Santa Cruz de Tenerife', 'Cantabria', 'Segovia', 'Sevilla', 'Soria',
    'Tarragona', 'Teruel', 'Toledo', 'Valencia', 'Valladolid', 'Vizcaya', 'Zamora',
    'Zaragoza', 'Ceuta', 'Melilla'];

export function provinciaCe3x(texto) {
    if (!texto) return texto || null;
    const crudo = String(texto).trim().toUpperCase();
    if (PROVINCIA_TILDE[crudo]) return PROVINCIA_TILDE[crudo];
    if (PROVINCIA_SIGLAS[crudo]) return PROVINCIA_SIGLAS[crudo];
    if (/^\d{1,2}$/.test(crudo)) return PROVINCIA_INE[Number(crudo) - 1] || null;
    //: Unas siglas que no se reconocen NO se mandan: «Cr» rompe el fichero entero
    //: y un campo en blanco solo hay que rellenarlo en CE3X.
    if (crudo.length <= 3) return null;
    const menores = new Set(['de', 'del', 'la', 'las', 'los', 'y']);
    return crudo.toLowerCase().split(/\s+/)
        .map((w, i) => (i && menores.has(w)) ? w : w.charAt(0).toUpperCase() + w.slice(1))
        .join(' ');
}

//: La zona HE4 es la de RADIACIÓN solar (ACS), no la de calefacción, y sale de
//: una tabla del CTE por provincia que aquí NO está entera: solo se afirman
//: las comprobadas contra `.cex` reales ya emitidos. Para el resto se dice que
//: falta en vez de escribir una plausible — es un dato de un certificado.
//: La zona de RADIACIÓN (HE4), la que manda en el ACS. CE3X la propone sola al
//: elegir la provincia, así que esto es un refuerzo: sirve para que la ficha
//: DIGA cuál va a salir y para no dejar el campo en blanco.
//:
//: Medida sobre los 1.503 `.cex` reales que declaran provincia y zona, y
//: contrastada una a una con el mapa del CTE (secciones HE4 del CTE 2013/2006).
//: Solo entran las provincias donde las DOS fuentes dicen lo mismo — Valencia
//: se queda fuera a propósito: 3 expedientes dicen V y uno IV, y el mapa la
//: pinta IV.
const HE4_COMPROBADAS = {
    'Ciudad Real': 'V',     // 1.187 de 1.194 · mapa: V
    'Toledo': 'V',          //   134 de   159 · mapa: V
    'Albacete': 'IV',       //    66 unánimes · mapa: IV
    'Cuenca': 'IV',         //    39 unánimes · mapa: IV
    'Madrid': 'IV',         //    29 unánimes · mapa: IV
    'Guadalajara': 'IV',    //     5 unánimes · mapa: IV
    'Sevilla': 'V',         //     3 unánimes · mapa: V
    'Burgos': 'III',        //     2 unánimes · mapa: III
    'La Rioja': 'III',      //     1           · mapa: III
    'Guipúzcoa': 'I',       //     1           · mapa: I
};
function zonaHe4(provincia, cfg) {
    if (cfg.zona_climatica_he4) return { valor: cfg.zona_climatica_he4, de: 'puesta a mano' };
    const v = HE4_COMPROBADAS[provincia];
    return v
        ? { valor: v, de: `CTE HE4 para ${provincia} (comprobado en expedientes ya emitidos)` }
        : { valor: null, de: 'sin determinar: ponla a mano' };
}

/**
 * De dónde sale QUÉ cuenta de este edificio.
 *
 * Normalmente del uso que Catastro le da a cada construcción; pero si alguien
 * marcó otra cosa en la ficha técnica de la oportunidad —el caso típico: una
 * planta que consta como almacén y es vivienda—, la procedencia tiene que
 * decirlo. Poner «CATASTRO» al lado de una cifra que decidió una persona es
 * mentir sobre el único campo que explica de dónde salen los metros.
 */
function deQuienSaleLoQueCuenta(g, que) {
    //: En un TERCIARIO no es «de uso VIVIENDA»: cuentan también los usos del
    //: terciario (hotelero, religioso, enseñanza…). Decir «vivienda» al lado
    //: de la superficie de un hotel es mentir sobre de dónde salen los metros.
    const terciario = (g.modelo?.spaces || []).some(s => s.attrs?.habitable_por_tipo);
    const base = que === 'superficie'
        ? (terciario ? 'CATASTRO: usos acondicionados del terciario (sin almacén, garaje ni comunes)'
                     : 'CATASTRO: superficie de uso VIVIENDA')
        : 'CATASTRO: plantas con uso habitable';
    if ((g.modelo?.spaces || []).some(s => s.attrs?.habitable_por_defecto)) {
        return 'el edificio ENTERO: Catastro no declara ninguna vivienda en la finca';
    }
    const corregidas = (g.modelo?.spaces || []).filter(
        s => s.attrs && s.attrs.habitable_catastro !== null
                     && s.attrs.habitable_catastro !== undefined
                     && !!s.attrs.habitable_catastro !== !!s.attrs.habitable);
    if (!corregidas.length) return base;
    return `lo marcado en la ficha técnica de la oportunidad (${corregidas.length} `
         + `${corregidas.length === 1 ? 'construcción corregida' : 'construcciones corregidas'} `
         + 'respecto al uso de Catastro)';
}

function plantasHabitables(g) {
    const niveles = new Map();
    for (const s of g.modelo?.spaces || []) {
        if (!s.attrs?.habitable || s.floor === null || s.floor === undefined) continue;
        niveles.set(s.floor, (niveles.get(s.floor) || 0) + (Number(s.area) || 0));
    }
    const nombre = new Map((g.modelo?.floors || []).map(f => [f.nivel, f.planta]));
    return [...niveles.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([nivel, area]) => ({ nivel, area, planta: nombre.get(nivel) || `P${nivel}` }));
}

function superficieHabitable(g) {
    const total = plantasHabitables(g).reduce((s, p) => s + p.area, 0);
    return total ? Math.round(total) : null;
}

/**
 * ¿El espacio no habitable está ENCIMA de la vivienda?
 *
 * Lo dice el SUBTIPO del propio elemento, que es un dato: el motor ya sabe si
 * el garaje está debajo (`ESPACIO_NO_HABITABLE_INFERIOR`) o encima
 * (`..._SUPERIOR`). Antes se deducía de los NIVELES —«si alguna partición cae
 * por debajo del último nivel habitable, hay garaje abajo»— y eso daba `false`
 * en CUALQUIER vivienda de dos plantas, porque el forjado entre ellas también
 * es una partición: el `.cex` salía declarando «Garaje/espacio enterrado»
 * debajo de una vivienda que no tiene ninguno.
 *
 * Los forjados entre dos plantas del mismo uso NO cuentan aquí (el motor los
 * marca `relevante_ce3x: false` y tampoco se escriben): no dicen nada sobre
 * dónde está el espacio no habitable, porque no hay ninguno.
 */
export function particionArriba(g) {
    const subtipos = (g.elementos || [])
        .filter(e => e.tipo === 'PARTICION_INTERIOR_HORIZONTAL')
        .map(e => e.subtipo);
    if (subtipos.includes('ESPACIO_NO_HABITABLE_INFERIOR')) return false;
    if (subtipos.includes('ESPACIO_NO_HABITABLE_SUPERIOR')) return true;
    return true;
}

/**
 * Las RC de 20 de las viviendas de un EDIFICIO ENTERO (bloque medido con la RC
 * de 14 de la parcela): las de los inmuebles que CUENTAN (la selección de la
 * ficha, `attrs.habitable`). El XML del CEE no admite la RC de 14 —«Inmueble»
 * es \d{4}[A-Z]{2}— y CE3X declara una por vivienda (26RES060_OP438). `null` si
 * no es un bloque o el motor no trae las referencias.
 */
export function rcsDelBloque(geo) {
    const g = geo?.geometria || geo;
    if (g?.referencia_catastral?.inmueble) return null;
    const rcs = (g?.modelo?.spaces || [])
        .map(s => s?.attrs || {})
        .filter(a => a.habitable && /^[0-9A-Z]{20}$/.test(String(a.referencia || '')))
        .map(a => a.referencia);
    return rcs.length ? [...new Set(rcs)].sort() : null;
}

function refCatastral(geo, expediente) {
    return rcsDelBloque(geo)
        || geo?.referencia_catastral?.inmueble
        || geo?.referencia_catastral?.completa
        || geo?.geometria?.referencia_catastral?.inmueble
        || expediente?.instalacion?.ref_catastral
        || null;
}

/**
 * El teléfono y el correo del titular, con su PERSONA DE CONTACTO de respaldo,
 * envueltos en la procedencia que esta ficha enseña.
 *
 * La cascada vive en `utils/contactoCliente.js`: la comparte con el borrador
 * para presentar el CEE, y con dos copias el mismo cliente aparecería
 * localizable en una pantalla y sin datos en la otra.
 */
function contactoDelCliente(c) {
    const k = contactoCliente(c);
    const de = deQuienEs(k.nombreContacto);
    return {
        telefono: dato(k.telefono, k.telefonoDeContacto ? de : 'ficha del cliente'),
        email: dato(k.email, k.emailDeContacto ? de : 'ficha del cliente'),
    };
}

function nombreCliente(c) {
    if (!c) return null;
    return [c.nombre_razon_social, c.apellidos].filter(Boolean).join(' ').trim() || null;
}

//: La MISMA cascada que usa el expediente para su zona climática
//: (`InstalacionModule`): la oportunidad manda, porque es la que se simuló.
//: Lo que NO se copia de allí es el respaldo a 'D3' — vale para elegir una
//: columna de SCOP, no para escribir la zona de un certificado: si no consta,
//: se dice.
function zonaDelExpediente(e) {
    const op = e?.oportunidades?.datos_calculo || e?.oportunidad?.datos_calculo || {};
    return op.zona || op.inputs?.zona || e?.instalacion?.zona_climatica || null;
}

function expedienteAnio(e) {
    const op = e?.oportunidades?.datos_calculo || e?.oportunidad?.datos_calculo || {};
    return e?.instalacion?.ano_construccion || op.inputs?.anio || op.anio || null;
}

export default fichaCe3x;
