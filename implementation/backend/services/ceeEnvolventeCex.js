// ============================================================================
// ceeEnvolventeCex.js — el .cex de envolvente: de qué datos sale y dónde acaba.
//
// Lo usan la RUTA (`routes/ceeEnvolvente.js`, el botón del certificador) y el
// script de prueba. No es una comodidad: con cada uno cargando el expediente a
// su manera, el script daba por buena una ficha a la que le faltaba la zona
// climática porque no traía la oportunidad — y eso es justo lo que el script
// tenía que haber detectado.
//
// La GEOMETRÍA no se toca aquí: la mide el motor. Esto pone lo que el motor no
// puede saber (titular, zona, transmitancias) y se encarga de que el fichero
// acabe en la carpeta del expediente.
// ============================================================================
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');
const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const ceeUploadService = require('./ceeUploadService');
const ceeDirectoService = require('./ceeDirectoService');
const ceeDirectoUploadService = require('./ceeDirectoUploadService');
const { getUnidades } = require('../utils/aerotermiaUnits');
const { normalizeData } = require('../utils/normalization');
const catastroService = require('./catastroService');
const catastroMonitor = require('./catastroMonitor');

//: `_REVISAR` no es decorativo: este `.cex` lo escribe una máquina y hay que
//: abrirlo en CE3X y comprobarlo antes de que valga como certificado. Es además
//: lo que lo distingue del que entrega el técnico, que vive en esta misma
//: carpeta con la misma extensión (ver `matchSlot` en `ceeUploadService`).
const SUFIJO_REVISAR = 'CEE INICIAL_REVISAR';

//: Las dos fases, con su nombre de fichero y su carpeta. La carpeta la resuelve
//: `ceeUploadService.ensureCeeSectionFolder`, que es quien la crea y la comparte
//: con el certificador: aquí no se escribe ninguna ruta a mano.
//:
//: El `_REVISAR` va en las dos y por el mismo motivo: lo escribe una máquina y
//: hay que abrirlo en CE3X antes de que valga. Es además lo que lo distingue del
//: que entrega el técnico, que vive en esa misma carpeta con la misma extensión
//: (la salida `_revisar.cex → null` de `matchSlot` ya cubre las dos).
const FASES = {
    inicial: { seccion: 'inicial', sufijo: 'CEE INICIAL_REVISAR', carpeta: '1. CEE / CEE INICIAL' },
    final: { seccion: 'final', sufijo: 'CEE FINAL_REVISAR', carpeta: '1. CEE / CEE FINAL' },
};

function faseDe(fase) {
    const f = FASES[String(fase || 'inicial').toLowerCase()];
    if (!f) throw new Error(`fase de CEE no contemplada: ${fase}`);
    return f;
}

// ─── De qué NEGOCIO es este expediente ──────────────────────────────────────
//
// La envolvente vale para CUATRO: el expediente CAE, el CEE contratado suelto
// (`cee_directos`), la OPORTUNIDAD sin aceptar y la OBRA de un certificador
// externo (app de certificadores, `certapp_obras`). Lo que cambia entre ellos no
// es la geometría ni la ficha —eso es el mismo edificio— sino DÓNDE se escribe
// el trabajo y EN QUÉ carpeta acaba el `.cex`. Se decide aquí, con el MAPA de
// orígenes de abajo, y no con un `if` repartido por el fichero ni con el nombre
// de una tabla o de una RPC copiado en cada satélite.
//
// La marca la pone el adaptador de cada negocio al cargar: no se deduce de que
// falte `oportunidad_id`, porque de esto depende en qué TABLA se escribe.
const esCeeDirecto = (e) => !!e?.es_cee_directo;

//: Una OPORTUNIDAD todavía sin aceptar (la envolvente se empieza desde la
//: calculadora). La marca la pone `oportunidadComoExpediente` al cargar. Su
//: trabajo vive en `datos_calculo.envolvente_cee`, con las MISMAS claves que
//: `expedientes.cee`, y `expedienteService` lo vuelca al expediente al aceptar.
const esOportunidad = (e) => !!e?.es_oportunidad;

//: La OBRA de un certificador externo (`certappObraComoExpediente`). Es un CEE
//: suelto de alcance ÚNICO, así que lleva TAMBIÉN `es_cee_directo` (carpetas,
//: nombre del fichero, sin fase final, sin placa): se ADAPTA, no se bifurca.
//: ⚠️ Por eso quien decide la TABLA, los AVISOS o los AUTOMATISMOS mira
//: `es_ext` ANTES que `es_cee_directo`: con solo la segunda, el trabajo de una
//: obra iría a `cee_directos` con un uuid que allí no existe, y el aviso al
//: «cliente» saldría hacia el cliente de OTRO certificador.
//: Vale la marca o el `negocio` del stub/adaptador (las dos las pone él).
const esExt = (e) => !!e?.es_ext || e?.negocio === 'ext';

/**
 * El MAPA de orígenes: dónde vive el trabajo de cada negocio. Fuente ÚNICA de
 * los nombres de tabla y de RPC de la envolvente y del generador: los satélites
 * (agente, cola de la IA, carga del XML, revisión del plano, fotos…) lo leen de
 * aquí (`ORIGENES[negocioDe(e)]`, `setCeeField`, `setDocField`, `tablaDe`).
 *
 *   tabla / clave       dónde está la fila y por qué columna se busca un número
 *   rutaCee             el JSON con las claves de `cee` (para proyectar en un select)
 *   rpcCee / paramIdCee la RPC que escribe UNA clave de `cee` (regla 19)
 *   rpcDoc / paramIdDoc / idDoc   la que escribe UNA clave de `documentacion`
 *                                 y con qué columna de la fila se llama
 *   patron              cómo se reconoce su número (`origenDe` del generador)
 */
const ORIGENES = Object.freeze({
    cae: Object.freeze({
        negocio: 'cae', tabla: 'expedientes', clave: 'numero_expediente', rutaCee: 'cee',
        rpcCee: 'set_expediente_cee_field', paramIdCee: 'p_expediente_id',
        // El `documentacion` del CAE es de la OPORTUNIDAD (la RPC va por su id).
        rpcDoc: 'set_expediente_doc_field', paramIdDoc: 'p_oportunidad_id', idDoc: 'oportunidad_id',
        patron: null,
    }),
    cee: Object.freeze({
        negocio: 'cee', tabla: 'cee_directos', clave: 'numero_expediente', rutaCee: 'cee',
        rpcCee: 'set_cee_directo_cee_field', paramIdCee: 'p_cee_directo_id',
        rpcDoc: 'set_cee_directo_doc_field', paramIdDoc: 'p_id', idDoc: 'id',
        patron: /^\d{4}CEE_\d+$/i,
    }),
    ext: Object.freeze({
        negocio: 'ext', tabla: 'certapp_obras', clave: 'numero_expediente', rutaCee: 'cee',
        rpcCee: 'set_certapp_obra_cee_field', paramIdCee: 'p_obra_id',
        rpcDoc: 'set_certapp_obra_doc_field', paramIdDoc: 'p_obra_id', idDoc: 'id',
        patron: /^\d{4}EXT_\d+$/i,
    }),
    op: Object.freeze({
        negocio: 'op', tabla: 'oportunidades', clave: 'id_oportunidad',
        rutaCee: 'datos_calculo->envolvente_cee',
        rpcCee: 'set_oportunidad_cee_field', paramIdCee: 'p_oportunidad_id',
        // Una oportunidad no tiene `documentacion` propia que escribir aquí.
        rpcDoc: null, paramIdDoc: null, idDoc: null,
        patron: /_OP\d+$/i,
    }),
});

/** 'ext' · 'op' · 'cee' · 'cae' — de qué negocio es un expediente YA cargado. */
function negocioDe(e) {
    if (esExt(e)) return 'ext';               // antes que `es_cee_directo` (ver arriba)
    if (esOportunidad(e)) return 'op';
    if (esCeeDirecto(e)) return 'cee';
    return 'cae';
}

/**
 * 'cae' · 'cee' · 'op' · 'ext'. Sin origen, el CAE de siempre (así llaman todos
 * los caminos viejos). Un valor DESCONOCIDO es un error (400), nunca 'cae': con
 * el CAE por defecto, una errata en `?origen=` escribiría en `expedientes` lo
 * que era de otro negocio.
 */
function origenNorm(origen) {
    if (origen == null || origen === '') return 'cae';
    const o = String(origen).trim().toLowerCase();
    if (Object.prototype.hasOwnProperty.call(ORIGENES, o)) return o;
    const e = new Error(`Origen desconocido: «${origen}» (los que hay: ${Object.keys(ORIGENES).join(', ')}).`);
    e.status = 400;
    e.code = 'ORIGEN_DESCONOCIDO';
    throw e;
}

/** El origen de un expediente cargado o de un valor de `?origen=`. */
const origenDeAlgo = (x) => (x && typeof x === 'object' ? negocioDe(x) : origenNorm(x));

/** La tabla de un origen o de un expediente cargado. */
const tablaDe = (x) => ORIGENES[origenDeAlgo(x)].tabla;

/**
 * El «expediente» mínimo de un origen y un id: lo que necesitan `setCeeField` y
 * compañía cuando no hace falta cargar la fila entera. Mismas marcas que pone
 * cada adaptador (la obra ext lleva las dos, como su adaptador).
 */
function expedienteStub(origen, id) {
    const o = origenNorm(origen);
    return {
        id,
        negocio: o,
        es_cee_directo: o === 'cee' || o === 'ext',
        es_ext: o === 'ext',
        es_oportunidad: o === 'op',
    };
}

//: La tabla o la función todavía no existen en la BD (la app de certificadores
//: llega con su SQL aparte): PostgREST lo dice con estos códigos.
const noExisteEnBd = (error) => ['PGRST205', 'PGRST202', '42P01', '42883'].includes(error?.code);

function errorDeBd(error, mapa) {
    if (noExisteEnBd(error)) {
        const e = new Error(`La tabla o la función de «${mapa.negocio}» (${mapa.tabla}) aún no existe en `
                            + `la base de datos: falta aplicar su SQL. (${error.message})`);
        e.status = 503;
        e.code = 'ORIGEN_SIN_ESQUEMA';
        return e;
    }
    return new Error(error.message);
}

const esUuid = (v) => /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(v));

/** Escribe UNA clave de `cee` en la tabla que toque. Reemplaza, no funde. */
async function setCeeField(expediente, campo, valor) {
    const o = ORIGENES[negocioDe(expediente)];
    const { error } = await supabase.rpc(o.rpcCee, {
        [o.paramIdCee]: expediente.id, p_field: campo, p_value: valor });
    if (error) throw errorDeBd(error, o);
}

/**
 * Escribe UNA clave de `documentacion` en la tabla que toque (regla 19: nunca
 * leer y reescribir el JSONB entero). En el CAE la RPC va por el id de la
 * OPORTUNIDAD; en los demás, por el de la fila. Una oportunidad no tiene.
 */
async function setDocField(expediente, campo, valor) {
    const o = ORIGENES[negocioDe(expediente)];
    if (!o.rpcDoc) throw new Error(`«${o.negocio}» no tiene documentación que escribir.`);
    const id = expediente?.[o.idDoc];
    if (!id) throw new Error(`Sin «${o.idDoc}» no se puede escribir la documentación de «${o.negocio}».`);
    const { error } = await supabase.rpc(o.rpcDoc, { [o.paramIdDoc]: id, p_field: campo, p_value: valor });
    if (error) throw errorDeBd(error, o);
}

/**
 * La carpeta de Drive de esta fase, creada si hace falta y compartida.
 *
 * En el CAE es `1. CEE / CEE INICIAL`; en un CEE directo la sección cuelga
 * DIRECTAMENTE de la raíz y en un encargo de un solo certificado se llama
 * `1. CEE` a secas. Lo resuelve cada servicio de subida: aquí no se escribe
 * ninguna ruta a mano, que es justo lo que dejó 18 ficheros donde nadie mira.
 */
async function carpetaFase(ctx, fase) {
    const f = faseDe(fase);
    if (esExt(ctx.expediente)) return carpetaFaseExt(ctx, f.seccion);   // antes que el CEE directo
    if (esCeeDirecto(ctx.expediente)) {
        return ceeDirectoUploadService.ensureSectionFolder(ctx.expediente, f.seccion);
    }
    const { id, link } = await ceeUploadService.ensureCeeSectionFolder(ctx.driveFolderId, f.seccion);
    return { id, link };
}

/**
 * La carpeta de una OBRA de la app de certificadores: la MISMA estructura que un
 * CEE directo de alcance único (`1. CEE`, de `ceeDirectoFolders`), pero SIN
 * hacerla pública. La de un CEE directo se abre «a cualquiera con el enlace»
 * para mandársela al certificador y al cliente; la de una obra ya está
 * compartida con el EMAIL del certificador, y dentro hay datos de SU cliente
 * (docs/conocimiento/certificadores-app). `getOrCreateSubfolder` devuelve el
 * PADRE si falla: eso no es la carpeta de la fase, y se dice.
 */
async function carpetaFaseExt(ctx, seccion) {
    const raiz = ctx.driveFolderId || ctx.expediente?.drive_folder_id || null;
    if (!raiz) return { id: null, link: null };
    const { subcarpetaFase } = require('./ceeDirectoFolders');
    const nombre = subcarpetaFase('UNICO', seccion);
    const id = await driveService.getOrCreateSubfolder(raiz, nombre);
    if (!id || id === raiz) return { id: null, link: null };
    let link = null;
    try { link = await driveService.getWebViewLink(id); } catch { /* sin enlace, la carpeta vale */ }
    return { id, link };
}

/**
 * Cómo se llama el `.cex` de esta fase.
 *
 * En un encargo de UN solo certificado el fichero NO se llama «CEE INICIAL»:
 * ahí no hay un después, y esa palabra manda a buscar un certificado que nunca
 * va a llegar. Es la misma decisión que ya toma `ceeDirectoUploadService` para
 * los ficheros del técnico, importada y no copiada.
 */
function sufijoCex(expediente, fase) {
    if (esCeeDirecto(expediente)) {
        return `${ceeDirectoUploadService.sectionLabel(expediente, faseDe(fase).seccion)}_REVISAR`;
    }
    return faseDe(fase).sufijo;
}

const FICHA_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/fichaCe3x.js');
let _ficha = { sello: null, promesa: null };

/**
 * Fuente única con la vista: el módulo del frontend, por import() ESM (mismo
 * patrón que `cifoService` con `cifoDoc.js`).
 *
 * REGLA — se recarga cuando el fichero CAMBIA en disco. Un `import()` se cachea
 * por PROCESO, así que un backend levantado antes de tocar este módulo sigue
 * componiendo la ficha con la versión de su arranque — y eso no falla: genera un
 * `.cex` sin lo que se acaba de añadir, que es el peor sitio donde esconder un
 * cambio (pasó el 13/09/2026: el `.cex` salía sin medidas de mejora y sin el
 * cuadro del informe, y nada lo decía). La clave `?v=` fuerza a Node a releerlo.
 *
 * En producción el fichero no cambia entre despliegues, así que el coste es un
 * `stat` por llamada — y el proceso se recrea en cada deploy de todos modos.
 */
function loadEsm(fichero, cache) {
    let sello;
    try {
        sello = String(fs.statSync(fichero).mtimeMs);
    } catch {
        sello = cache.sello || 'x';      // si no se puede mirar, vale lo cargado
    }
    if (cache.sello !== sello || !cache.promesa) {
        cache.sello = sello;
        cache.promesa = import(`${pathToFileURL(fichero).href}?v=${sello}`);
    }
    return cache.promesa;
}

function loadFichaCe3x() {
    return loadEsm(FICHA_JS, _ficha);
}

//: La producción fotovoltaica (PVGIS): validar una producción específica y
//: saber dónde está la vivienda. Fuente única con la barra ⚡ del módulo CEE.
const PRODUCCION_FV_JS = path.join(
    __dirname, '../../frontend/src/features/expedientes/logic/produccionFv.js');
const _produccionFv = { sello: null, promesa: null };

function loadProduccionFv() {
    return loadEsm(PRODUCCION_FV_JS, _produccionFv);
}

//: Cuánto se espera a PVGIS al GENERAR. Sin respuesta, en la 3.1 el autoconsumo
//: salía como contribución anual —que calcula igual—; en la 3.2 eso ya no vale
//: (su manual, 7.1) y el motor no escribe las placas y lo dice: un `.cex` no
//: puede quedarse esperando a un servicio de fuera, pero tampoco declararlas mal.
const PVGIS_ESPERA_MS = Number(process.env.PVGIS_ESPERA_CEX_MS) || 12000;

/**
 * La producción ESPECÍFICA de PVGIS (kWh por kWp, anual y mes a mes) para el
 * autoconsumo de ESTE expediente.
 *
 * En CE3X 3.1 y 3.2 las placas se declaran como «Generación renovable eléctrica»:
 * potencia pico y autoconsumo MES A MES. Esos meses salen de PVGIS (y luego cada
 * uno se limita a lo que el edificio consume ese mes: `autoconsumoMensual`). Si alguien
 * lo consultó en la barra ⚡ y lo usó en la medida, manda lo guardado
 * (`ajustes.autoconsumo_pvgis`, con su tejado); si no, se pregunta aquí con los
 * ángulos ÓPTIMOS del sitio, que es lo mismo que enseña la barra sin tocar
 * nada. `pvgisService` lo cachea 30 días por sitio.
 *
 * @returns {Promise<{especifica?: object, aviso?: string}>}
 */
async function pvgisParaAutoconsumo(ctx, ajustes) {
    const { especificaValida, ubicacionDeExpediente } = await loadProduccionFv();
    if (especificaValida(ajustes?.autoconsumo_pvgis)) return { especifica: ajustes.autoconsumo_pvgis };
    const ubicacion = ubicacionDeExpediente(ctx.expediente);
    if (!ubicacion) {
        return { aviso: 'Sin coordenadas ni referencia catastral no se puede preguntar a PVGIS: sin '
                        + 'el reparto mensual, CE3X 3.2 no admite el autoconsumo (iría como «Contribución '
                        + 'energética», que su manual prohíbe para la fotovoltaica).' };
    }
    const pvgis = require('./pvgisService');
    let plazo;
    try {
        const r = await Promise.race([
            (async () => {
                const u = await pvgis.resolverUbicacion(ubicacion);
                return pvgis.produccionEspecifica({ lat: u.lat, lon: u.lon });
            })(),
            new Promise((_, no) => { plazo = setTimeout(() => no(new Error('no ha respondido a tiempo')), PVGIS_ESPERA_MS); }),
        ]);
        if (!especificaValida(r)) throw new Error('respuesta sin los doce meses');
        const { anual, mensual, inclinacion, orientacion, optimos, perdidas, montaje, lat, lon, fuente } = r;
        return {
            especifica: { anual, mensual, inclinacion, orientacion, optimos, perdidas, montaje, lat, lon, fuente,
                          automatico: true },
            aviso: `Autoconsumo: los meses salen de PVGIS para este sitio (${Math.round(anual)} kWh por kWp `
                   + `al año, ángulos óptimos), consultado al generar. Si el tejado es otro, ajústalo en la `
                   + 'barra ⚡ del módulo CEE y vuelve a generar.',
        };
    } catch (e) {
        return { aviso: `PVGIS no ha respondido (${e.message}): sin el reparto mensual el autoconsumo `
                        + 'no se puede declarar como «Generación renovable eléctrica». Vuelve a generar en '
                        + 'un rato.' };
    } finally {
        clearTimeout(plazo);
    }
}

/** ¿Alguna medida declara autoconsumo SIN los doce meses? (lo que la 3.x necesita) */
function autoconsumoSinMeses(medidas) {
    return (medidas || []).some((m) => (m?.instalaciones || []).some((e) =>
        e?.slot === 'renovable' && Number(e.generacion_electrica_kwh) > 0
        && !(Array.isArray(e.generacion_mensual_kwh) && e.generacion_mensual_kwh.length === 12)));
}

//: Las medidas de AISLAMIENTO (cubierta, fachada) con su solución y su texto.
//: Fuente única con el popup del CEE final: el texto que se ve es el que se escribe.
const AISLAMIENTO_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/medidasAislamiento.js');
const _aislamiento = { sello: null, promesa: null };

function loadMedidasAislamiento() {
    return loadEsm(AISLAMIENTO_JS, _aislamiento);
}

//: Un CEE directo leído como expediente. Fuente única con la VENTANA, que pinta
//: la misma fila: con dos adaptadores, la dirección que se enseña y la que se
//: escribe en el `.cex` acabarían saliendo de sitios distintos.
const CEE_DIRECTO_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/ceeDirecto.js');
const _ceeDirecto = { sello: null, promesa: null };

function loadCeeDirecto() {
    return loadEsm(CEE_DIRECTO_JS, _ceeDirecto);
}

//: Con qué CLAVE se guarda una construcción (`codigo` o `codigo#USO`) y cómo se
//: resuelve una selección antigua con su desglose. Fuente única con la ficha técnica.
const CONSTRUCCIONES_JS = path.join(
    __dirname, '../../frontend/src/utils/construcciones.js');
const _construcciones = { sello: null, promesa: null };

function loadConstrucciones() {
    return loadEsm(CONSTRUCCIONES_JS, _construcciones);
}

//: Una oportunidad leída como expediente. Fuente única con la VENTANA, por lo
//: mismo que el de arriba.
const OPORTUNIDAD_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/oportunidad.js');
const _oportunidad = { sello: null, promesa: null };

function loadOportunidad() {
    return loadEsm(OPORTUNIDAD_JS, _oportunidad);
}

//: La OBRA de la app de certificadores leída como expediente (`certappObraComoExpediente`,
//: `titularComoCliente`, `cuentaComoCertificador`). Fuente única con la ventana.
const CERTAPP_OBRA_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/certappObra.js');
const _certappObra = { sello: null, promesa: null };

function loadCertappObra() {
    return loadEsm(CERTAPP_OBRA_JS, _certappObra);
}

//: El cuestionario de la app (`resumenCuestionario`, `resumenTexto`): lo que el
//: certificador contestó, en palabras, para el contexto del agente.
const CUESTIONARIO_JS = path.join(
    __dirname, '../../frontend/src/certificadores/logic/cuestionario.js');
const _cuestionario = { sello: null, promesa: null };

function loadCuestionario() {
    return loadEsm(CUESTIONARIO_JS, _cuestionario);
}

/**
 * Expediente + cliente + carpeta de Drive: lo que la ficha necesita.
 * `clave` es el id o el número de expediente.
 *
 * `origen` dice de qué NEGOCIO es: el expediente CAE de siempre o un CEE
 * contratado suelto. Viaja explícito desde el navegador (`?origen=cee`) y no se
 * busca «a ver en qué tabla está»: son dos tablas y el mismo UUID no vale en las
 * dos, así que una búsqueda a ciegas es la forma de escribir en el negocio
 * equivocado. Mismo criterio que `?cee=` frente a `?exp=` en los enlaces.
 */
async function cargarExpediente(clave, origen = 'cae') {
    const o = origenNorm(origen);
    if (o === 'cee') return cargarCeeDirecto(clave);
    if (o === 'op') return cargarOportunidad(clave);
    if (o === 'ext') return cargarCertapp(clave);
    const esUuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(clave));
    // Con la oportunidad: de ella salen la zona climática y el año con los que
    // se simuló, que son los que fijaron las transmitancias de la propuesta.
    const { data: expediente, error } = await supabase
        .from('expedientes').select('*, oportunidades(datos_calculo)')
        .eq(esUuid ? 'id' : 'numero_expediente', clave).maybeSingle();
    if (error || !expediente) return null;

    let cliente = null;
    if (expediente.cliente_id) {
        const { data } = await supabase.from('clientes').select('*')
            .eq('id_cliente', expediente.cliente_id).maybeSingle();
        cliente = data || null;
    }
    // El TÉCNICO que firma el certificado: el certificador asignado. Sus once
    // campos de CE3X están en `prescriptores` — titulación, colegio y número
    // incluidos—, así que no hay que teclear ninguno.
    const certificador = await leerCertificador(expediente.cee?.certificador_id);

    // El id de la carpeta vive en `datos_calculo` de la oportunidad, no en el
    // expediente. Lo resuelve ceeUploadService y no se repite aquí.
    const driveFolderId = await ceeUploadService.resolveDriveFolderId(expediente);
    const modelos = await modelosDeAerotermia(expediente);
    return { expediente, cliente, certificador, driveFolderId, modelos };
}

/**
 * Lo mismo para un CEE contratado SUELTO.
 *
 * Aquí no hay oportunidad detrás —ese es justo el motivo de que `cee_directos`
 * sea otra tabla—, así que el año y la zona climática no salen de una
 * simulación: el año lo da Catastro con la geometría y la zona la deriva
 * `ceeDirectoService` del municipio cada vez que se toca la dirección.
 *
 * Tampoco hay `instalacion`: la caldera que hay y el equipo que se pone los
 * teclea el certificador en la pestaña de Instalaciones, que es donde ya se
 * podían teclear (`equipoConAjustes`). La ficha lo dice en vez de callárselo.
 */
async function cargarCeeDirecto(clave) {
    const fila = await ceeDirectoService.cargar(clave);
    if (!fila) return null;
    const { ceeDirectoComoExpediente } = await loadCeeDirecto();
    const expediente = ceeDirectoComoExpediente(fila);
    return {
        expediente,
        cliente: fila.cliente || null,
        certificador: fila.certificador || null,
        driveFolderId: fila.drive_folder_id || null,
        // El catálogo de aerotermia se consulta por el `aerotermia_db_id` que
        // sella la instalación del expediente, y aquí no hay instalación: el
        // equipo, si lo hay, se teclea. Sin ids que buscar, nada que traer.
        modelos: {},
    };
}

//: Las columnas de la CUENTA del certificador que hacen falta: las de
//: `cuentaComoCertificador` (los once campos del técnico en el `.cex`) y las del
//: aviso al equipo. Nada de créditos ni de estado de pago.
const CUENTA_CERTAPP_SELECT = 'id, email, nombre, apellidos, nif, empresa, empresa_nif, telefono, '
    + 'direccion, municipio, provincia, codigo_postal, titulacion, colegio, num_colegiado, estado';

/**
 * Lo mismo para la OBRA de un certificador externo (`certapp_obras`, origen `ext`).
 *
 * Se compone como un CEE directo (mismo adaptador, `certappObraComoExpediente`)
 * y solo cambia lo que es distinto:
 *   · el CLIENTE sale del `titular` de la obra (no hay ficha en `clientes`);
 *   · el TÉCNICO es la CUENTA del certificador, con la forma de `prescriptores`
 *     que lee `tecnicoCe3x`: el `.cex` lleva SU nombre y SU colegiado, nunca el
 *     de un técnico de BROKERGY (ni el AGENTE IA, ni el de por defecto);
 *   · `documentacion.cuestionario` se COMPONE del cuestionario de la app (no se
 *     guarda), y su resumen en palabras viaja en `ctx.cuestionario` para el agente.
 *
 * `clave` es el uuid o el número `{AAAA}EXT_{n}`. Si la tabla aún no existe
 * (su SQL va aparte) se dice con un 503 claro, no con un «no encontrado».
 */
async function cargarCertapp(clave) {
    const o = ORIGENES.ext;
    const { data: obra, error } = await supabase.from(o.tabla).select('*')
        .eq(esUuid(clave) ? 'id' : o.clave, clave).maybeSingle();
    if (error) {
        const e = errorDeBd(error, o);
        e.status = e.status || 503;
        throw e;
    }
    if (!obra) return null;

    let cuenta = null;
    if (obra.cuenta_id) {
        const { data, error: errCuenta } = await supabase.from('certapp_cuentas')
            .select(CUENTA_CERTAPP_SELECT).eq('id', obra.cuenta_id).maybeSingle();
        if (errCuenta) {
            const e = errorDeBd(errCuenta, o);
            e.status = e.status || 503;
            throw e;
        }
        cuenta = data || null;
    }

    const { certappObraComoExpediente, titularComoCliente, cuentaComoCertificador } = await loadCertappObra();
    const cliente = titularComoCliente(obra.titular);
    const expediente = { ...certappObraComoExpediente({ ...obra, cliente }), negocio: 'ext' };

    let cuestionario = { lineas: [], texto: '' };
    try {
        const { resumenCuestionario, resumenTexto } = await loadCuestionario();
        cuestionario = {
            lineas: resumenCuestionario(obra) || [],
            texto: resumenTexto(obra) || '',
        };
    } catch (e) {
        console.warn('[cee-envolvente] resumen del cuestionario de la obra:', e.message);
    }

    return {
        expediente,
        cliente,
        certificador: cuentaComoCertificador(cuenta),
        driveFolderId: obra.drive_folder_id || null,
        // Igual que un CEE directo: sin `instalacion` sellada, nada que buscar en el catálogo.
        modelos: {},
        // De quién es la obra: para los avisos al equipo y el registro de eventos.
        cuenta: cuenta ? {
            id: cuenta.id, email: cuenta.email || null, nombre: cuenta.nombre || null,
            apellidos: cuenta.apellidos || null, empresa: cuenta.empresa || null,
            telefono: cuenta.telefono || null,
        } : null,
        cuestionario,
    };
}

/**
 * La fila de la OPORTUNIDAD, solo con lo que la envolvente necesita.
 *
 * ⚠ `datos_calculo` entero puede llevar el HTML de las propuestas enviadas
 * (hasta 1,35 MB): se proyecta por JSON path, como el listado (regla 22), y se
 * devuelve con la misma forma anidada. `clave` es el uuid o el `id_oportunidad`.
 */
async function filaOportunidad(clave) {
    const { data, error } = await supabase.from('oportunidades')
        .select('id, id_oportunidad, ref_catastral, cliente_id, prescriptor_id, ficha, '
              + 'inputs:datos_calculo->inputs, zona:datos_calculo->zona, '
              + 'anio:datos_calculo->anio, provincia:datos_calculo->provincia, '
              + 'ccaa:datos_calculo->ccaa, estado:datos_calculo->>estado, '
              + 'drive_folder_id:datos_calculo->>drive_folder_id, '
              + 'drive_folder_link:datos_calculo->>drive_folder_link, '
              + 'envolvente_cee:datos_calculo->envolvente_cee, '
              // La demanda de la simulación: el reparto de una HIBRIDACIÓN (C_b) la
              // necesita cuando aún no hay CEE inicial cargado (`ce3xFinal`).
              + 'q_net:datos_calculo->result->Q_net')
        .eq(esUuid(clave) ? 'id' : 'id_oportunidad', clave)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return null;
    const { inputs, zona, anio, provincia, ccaa, estado, drive_folder_id,
            drive_folder_link, envolvente_cee, q_net, ...resto } = data;
    return {
        ...resto,
        datos_calculo: {
            inputs: inputs || {}, estado,
            ...(zona != null ? { zona } : {}), ...(anio != null ? { anio } : {}),
            ...(provincia != null ? { provincia } : {}), ...(ccaa != null ? { ccaa } : {}),
            drive_folder_id, drive_folder_link,
            envolvente_cee: envolvente_cee || {},
            ...(q_net != null ? { result: { Q_net: q_net } } : {}),
        },
    };
}

/** El expediente que ya nació de esta oportunidad, si lo hay (solo su id). */
async function expedienteDeOportunidad(oportunidadId) {
    if (!oportunidadId) return null;
    const { data } = await supabase.from('expedientes')
        .select('id, numero_expediente').eq('oportunidad_id', oportunidadId)
        .order('created_at', { ascending: false }).limit(1).maybeSingle();
    return data || null;
}

/**
 * Lo que la ventana necesita para abrir una oportunidad: la fila, el cliente y
 * —si ya se aceptó— el expediente al que hay que ir. Desde que existe el
 * expediente, el trabajo vive allí y seguir escribiendo en la oportunidad sería
 * tener dos envolventes del mismo edificio.
 */
async function datosOportunidad(clave) {
    const fila = await filaOportunidad(clave);
    if (!fila) return null;
    const exp = await expedienteDeOportunidad(fila.id);
    let cliente = null;
    if (fila.cliente_id) {
        const { data } = await supabase.from('clientes').select('*')
            .eq('id_cliente', fila.cliente_id).maybeSingle();
        cliente = data || null;
    }
    return { oportunidad: fila, cliente, expediente: exp };
}

/**
 * Los once campos de CE3X del técnico que firma, de su ficha de `prescriptores`.
 * Fuente única de esas columnas: la usa la carga del expediente y el script del
 * CEE inicial cuando el plan declara el técnico (una oportunidad no tiene).
 */
async function leerCertificador(certId) {
    if (!certId) return null;
    const { data } = await supabase.from('prescriptores')
        .select('razon_social, cif, es_autonomo, nombre_responsable, apellidos_responsable, '
                + 'nif_responsable, empresa_razon_social, empresa_cif, '
                + 'direccion, municipio, provincia, codigo_postal, '
                + 'email, tlf, email_responsable, tlf_responsable, '
                + 'titulacion, colegio_profesional, numero_colegiado, es_agente_ia')
        .eq('id_empresa', certId).maybeSingle();
    return data || null;
}

/**
 * Una OPORTUNIDAD, con la forma de un expediente.
 *
 * Aquí todavía no hay certificador asignado (no hay técnico que escribir en el
 * `.cex`) y la carpeta de Drive es la de la oportunidad — que es la MISMA que
 * tendrá el expediente: al aceptar se mueve, no se copia. Así las fotos y las
 * imágenes que se suban ahora siguen en su sitio después.
 */
async function cargarOportunidad(clave) {
    const d = await datosOportunidad(clave);
    if (!d) return null;
    if (d.expediente) {
        throw Object.assign(new Error(
            `Esta oportunidad ya es el expediente ${d.expediente.numero_expediente}: `
            + 'la envolvente se sigue desde allí.'), { status: 409, expediente: d.expediente });
    }
    const { oportunidadComoExpediente } = await loadOportunidad();
    const expediente = oportunidadComoExpediente(d.oportunidad, { cliente: d.cliente });
    const modelos = await modelosDeAerotermia(expediente);
    // La calculadora guarda solo el ID del modelo: la marca y el modelo salen
    // del catálogo — como hará el expediente al nacer.
    for (const k of ['aerotermia_cal', 'aerotermia_acs']) {
        const u = expediente.instalacion[k];
        const m = u?.aerotermia_db_id && modelos[u.aerotermia_db_id];
        if (m && !u.marca) {
            u.marca = m.marca || '';
            u.modelo = m.modelo_comercial || m.modelo_conjunto || m.modelo_ud_exterior || '';
        }
    }
    return {
        expediente,
        cliente: d.cliente,
        certificador: null,
        driveFolderId: d.oportunidad.datos_calculo.drive_folder_id || null,
        modelos,
    };
}

/**
 * Los modelos de aerotermia del CATÁLOGO que usa este expediente.
 *
 * ⚠️ Sin esto, la ficha decía que faltaba el SEER de equipos que SÍ lo tienen.
 * El expediente sella del modelo lo que entra en el ahorro —los SCOP— pero el
 * SEER se queda en el catálogo, así que preguntándole solo al expediente no
 * aparece nunca: medido en 26RES060_187 con una BAXI IRIDIUM 12, que tiene SEER
 * 3,66 en la tabla y salía como «falta el SEER» en las medidas de mejora.
 *
 * Es lo mismo que hace el popup «Datos del equipo (CE3X)» del módulo CEE, que
 * carga el catálogo en el navegador; aquí la ficha se compone en el backend y
 * tiene que cargarlo él.
 */
async function modelosDeAerotermia(expediente) {
    const ids = [...new Set(getUnidades(expediente?.instalacion?.aerotermia_cal)
        .concat(getUnidades(expediente?.instalacion?.aerotermia_acs))
        .map(u => u?.aerotermia_db_id).filter(Boolean))];
    if (!ids.length) return {};
    const { data, error } = await supabase.from('aerotermia').select('*').in('id', ids);
    if (error || !data) {
        // Que no se pueda leer el catálogo NO puede tumbar la generación: lo
        // peor que pasa es que la ficha pida un dato que ya estaba.
        console.warn('[ceeEnvolvente] catálogo de aerotermia:', error?.message);
        return {};
    }
    return Object.fromEntries(data.map(m => [m.id, m]));
}

/**
 * Qué construcciones del Catastro cuentan en este expediente.
 *
 * Sale de la OPORTUNIDAD, que es donde una persona lo marcó en la ficha
 * técnica y de donde salió la superficie con la que se le presupuestó al
 * cliente: si el `.cex` midiera otras plantas, el certificado no reproduciría
 * el ahorro de su propia propuesta.
 *
 * REGLA — sin selección guardada se devuelve `null`, y el motor sigue
 * decidiendo por el uso de Catastro. El valor por defecto de aquella pantalla
 * es «todas las de uso VIVIENDA», que es exactamente lo mismo: una oportunidad
 * que nunca pasó por ahí no puede empezar a medir distinto.
 */
async function construccionesElegidas(clave, origen = 'cae') {
    // REGLA — un código que comparten dos construcciones (la vivienda y la
    // piscina de 26RES080_OP85, las dos `1/00/01`) se resuelve con el DESGLOSE
    // que se guardó con la selección: él sí dice cuál cuenta. Sin eso, el motor
    // contaría las dos.
    const resolver = async (lista, desglose) => {
        if (!Array.isArray(lista) || !lista.length) return null;
        const { resolverElegidas } = await loadConstrucciones();
        return resolverElegidas(lista, desglose);
    };
    // En una OPORTUNIDAD, lo marcado en su propia ficha técnica.
    if (origenNorm(origen) === 'op') {
        const { data } = await supabase.from('oportunidades')
            .select('elegidas:datos_calculo->inputs->construcciones_elegidas, '
                  + 'desglose:datos_calculo->inputs->construcciones')
            .eq(esUuid(clave) ? 'id' : 'id_oportunidad', clave)
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        return resolver(data?.elegidas, data?.desglose);
    }
    // En un CEE directo (y en la obra de un certificador externo) no hay
    // oportunidad —no hay ficha técnica que marcar—, así que lo elegido vive en
    // el propio encargo. Es la misma lista y la mira el mismo motor; lo único que
    // cambia es dónde está escrita. Solo esa clave: `cee` lleva el XML (regla 22).
    const o = origenNorm(origen);
    if (o === 'cee' || o === 'ext') {
        const m = ORIGENES[o];
        const { data, error } = await supabase.from(m.tabla)
            .select(`elegidas:cee->${CAMPO_CONSTRUCCIONES}, `
                  + `desglose:cee->${CAMPO_CONSTRUCCIONES}_detalle`)
            .eq(esUuid(clave) ? 'id' : m.clave, clave).maybeSingle();
        if (error && o === 'ext') throw errorDeBd(error, m);
        return resolver(data?.elegidas, data?.desglose);
    }
    const { data } = await supabase
        .from('expedientes').select('oportunidades(datos_calculo)')
        .eq(esUuid(clave) ? 'id' : 'numero_expediente', clave).maybeSingle();
    const inputs = data?.oportunidades?.datos_calculo?.inputs || {};
    return resolver(inputs.construcciones_elegidas, inputs.construcciones);
}

/**
 * Cambiar QUE CUENTA desde la envolvente.
 *
 * Se marca al abrir la oportunidad, pero el error se ve AQUI: con el plano
 * delante se nota que la planta que consta como almacen es vivienda, o que el
 * porche cerrado que consta como vivienda no lo calienta nadie. Obligar a salir,
 * abrir la ficha tecnica y volver es el camino que nadie recorre.
 *
 * REGLA — se escribe en la OPORTUNIDAD, que es la fuente. Guardarlo aparte
 * —en el trabajo de la envolvente, por ejemplo— dejaria dos sitios contestando
 * a la misma pregunta, y el dia que no coincidan nadie sabria cual manda.
 *
 * REGLA — NO se tocan `superficie`, `plantas` ni `result` de la oportunidad.
 * Son las cifras con las que se le presupuesto al cliente y pueden estar ya en
 * una propuesta firmada: moverlas desde aqui, sin recalcular el ahorro ni
 * avisar a nadie, cambiaria el bono de un expediente en marcha. Lo que cambia
 * es lo que MIDE el certificado, y la diferencia se dice en pantalla.
 */
async function guardarConstrucciones(clave, elegidas, desglose, origen = 'cae') {
    const esUuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(clave));
    const codigosDe = (l) => [...new Set((l || []).map(c => String(c).trim()).filter(Boolean))];
    // La marca va por CLAVE (`codigo`, o `codigo#USO` si dos filas comparten
    // código): por código a secas, marcar la vivienda marcaba también la piscina.
    const { claveConstruccion } = await loadConstrucciones();
    const listaDe = (d, codigos) => (d || []).map((c, _i, todas) => {
        const k = claveConstruccion(c, todas);
        return {
            codigo: c.codigo, uso: c.uso ?? null, planta: c.planta ?? null,
            superficie: Number(c.superficie) || 0,
            cuenta: codigos.includes(k) || codigos.includes(c.codigo),
        };
    });

    // En la OBRA de un certificador externo, igual que en un CEE directo: en la
    // propia obra y por su RPC de clave. Sin historial de BROKERGY que anotar.
    if (origenNorm(origen) === 'ext') {
        const fila = await expedienteBasico(clave, 'id', 'ext');
        if (!fila) throw alto('Esa obra no existe.', 404);
        const codigos = codigosDe(elegidas);
        const lista = listaDe(desglose, codigos);
        const stub = expedienteStub('ext', fila.id);
        await setCeeField(stub, CAMPO_CONSTRUCCIONES, codigos);
        await setCeeField(stub, `${CAMPO_CONSTRUCCIONES}_detalle`, lista);
        return { elegidas: codigos, construcciones: lista };
    }

    // En la OBRA de un certificador externo, igual que en un CEE directo: en la
    // propia obra y por su RPC de clave. Sin historial de BROKERGY que anotar.
    if (origenNorm(origen) === 'ext') {
        const fila = await expedienteBasico(clave, 'id', 'ext');
        if (!fila) throw alto('Esa obra no existe.', 404);
        const codigos = codigosDe(elegidas);
        const lista = listaDe(desglose, codigos);
        const stub = expedienteStub('ext', fila.id);
        await setCeeField(stub, CAMPO_CONSTRUCCIONES, codigos);
        await setCeeField(stub, `${CAMPO_CONSTRUCCIONES}_detalle`, lista);
        return { elegidas: codigos, construcciones: lista };
    }

    // En un CEE directo lo elegido se escribe en el propio encargo: no hay
    // oportunidad, y por tanto tampoco las cifras de una propuesta firmada a las
    // que esto no puede tocar. Queda anotado en su historial por el mismo
    // motivo: cambia la superficie que mide el certificado.
    if (origenNorm(origen) === 'cee') {
        const fila = await ceeDirectoService.cargar(clave, { conRelaciones: false });
        if (!fila) throw alto('Ese encargo de CEE no existe.', 404);
        const codigos = codigosDe(elegidas);
        const lista = listaDe(desglose, codigos);
        await setCeeField(expedienteStub('cee', fila.id), CAMPO_CONSTRUCCIONES, codigos);
        await setCeeField(expedienteStub('cee', fila.id), `${CAMPO_CONSTRUCCIONES}_detalle`, lista);
        const cuentan = lista.filter(c => c.cuenta);
        try {
            await ceeDirectoService.anotarHistorial(fila.id, {
                usuario: 'Sistema', accion: 'CONSTRUCCIONES QUE CUENTAN',
                detalle: `Cuentan ${cuentan.length} de ${lista.length} construcciones `
                       + `(${Math.round(cuentan.reduce((s, c) => s + c.superficie, 0))} m²).`,
            });
        } catch (e) { console.warn('[ceeEnvolvente] historial construcciones:', e.message); }
        return { elegidas: codigos, construcciones: lista };
    }

    // ⚠ `oportunidades` NO tiene columna `historial`: vive DENTRO de
    // `datos_calculo`. Pedirla aquí hacía fallar la consulta ENTERA y la app
    // decía «este expediente no tiene oportunidad detrás» de uno que sí la
    // tiene (mismo gotcha que `prescriptores.telefono`). La escribe la RPC.
    // En una OPORTUNIDAD es ella misma: se lee con la misma forma para que el
    // resto no tenga que enterarse.
    const { data, error: errLeer } = origenNorm(origen) === 'op'
        ? await supabase.from('oportunidades')
            .select('numero_expediente:id_oportunidad, oportunidad_id:id')
            .eq(esUuid ? 'id' : 'id_oportunidad', clave)
            .order('created_at', { ascending: false }).limit(1).maybeSingle()
        : await supabase
            .from('expedientes')
            .select('numero_expediente, oportunidad_id')
            .eq(esUuid ? 'id' : 'numero_expediente', clave).maybeSingle();
    if (errLeer) throw new Error(errLeer.message);
    if (!data?.oportunidad_id) {
        throw Object.assign(
            new Error('Este expediente no tiene oportunidad detras: no hay donde '
                      + 'guardar que construcciones cuentan.'), { status: 409 });
    }

    const codigos = codigosDe(elegidas);
    const lista = listaDe(desglose, codigos);

    // El rastro va en la MISMA sentencia: cambia la superficie que mide el
    // certificado, y una selección sin rastro —o un rastro sin la selección—
    // es peor que no tener ninguno de los dos.
    const cuentan = lista.filter(c => c.cuenta);
    const m2 = Math.round(cuentan.reduce((s, c) => s + c.superficie, 0));
    const plantas = new Set(cuentan.map(c => c.planta)).size;
    const { error } = await supabase.rpc('set_oportunidad_construcciones', {
        p_oportunidad_id: data.oportunidad_id,
        p_elegidas: codigos,
        p_construcciones: lista,
        p_entrada: {
            fecha: new Date().toISOString(), usuario: 'Sistema',
            accion: 'CONSTRUCCIONES QUE CUENTAN',
            detalle: `Desde la envolvente de ${data.numero_expediente}: ahora cuentan `
                   + `${cuentan.length} de ${lista.length} construcciones (${m2} m², `
                   + `${plantas} ${plantas === 1 ? 'planta' : 'plantas'}). `
                   + 'La simulación NO se ha recalculado.',
        },
    });
    if (error) throw new Error(error.message);
    return { elegidas: codigos, construcciones: lista };
}

// ─────────────────────────────────────────────────────────────────────────────
// Corregir el TITULAR y el TÉCNICO sin salir de la ventana
//
// Los administrativos SIGUEN sin teclearse en la ficha: lo que se escribe aquí
// va a la FUENTE —`clientes` y `prescriptores`—, no a una copia dentro del
// trabajo. Esa es toda la diferencia con los ajustes de «Datos generales», que
// solo valen para este `.cex`: el titular no puede estar en dos sitios y que
// gane el que se guarde el último.
//
// Sale de usarlo: con el plano medio hecho se ve que al cliente le falta el
// teléfono, y cerrar la pestaña para ir a su ficha —y volver a encontrar el
// sitio— es el camino que nadie recorre.
// ─────────────────────────────────────────────────────────────────────────────

//: Los campos del CLIENTE que se pueden corregir desde aquí: EXACTAMENTE los
//: que CE3X pide en «Datos del cliente», ni uno más. El formulario de la vista
//: (`PanelesFicha.CAMPOS_CLIENTE`) tiene que decir lo mismo — lo que no esté en
//: esta lista no se guarda, y desde el navegador no se ve por qué.
//:
//: El `dni` NO está: el bloque del cliente de CE3X no tiene NIF, y del NIF del
//: expediente cuelgan el Anexo I y el convenio que ya puede haber firmado.
const CAMPOS_CLIENTE = ['nombre_razon_social', 'apellidos', 'direccion', 'municipio',
                        'provincia', 'codigo_postal', 'tlf', 'email'];

//: Y los once del TÉCNICO, que son los de su ficha de Prescriptores. Se escribe
//: en `*_responsable` y no en `tlf`/`email` a propósito: aquéllos son los de la
//: PERSONA que firma —que es lo que CE3X pide— y éstos, los generales de la
//: empresa, por los que además le escribe media app.
//: La EMPRESA va aparte de la razón social: en un certificador `razon_social` es
//: el nombre de la persona (así están 6 de los 7) y la sociedad en la que ejerce
//: ocupa su propia casilla del .cex.
const CAMPOS_TECNICO = ['nombre_responsable', 'apellidos_responsable', 'nif_responsable',
                        'razon_social', 'cif', 'empresa_razon_social', 'empresa_cif',
                        'direccion', 'municipio', 'provincia',
                        'codigo_postal', 'tlf_responsable', 'email_responsable',
                        'titulacion', 'colegio_profesional', 'numero_colegiado'];

/** Solo lo que está en la lista; vacío es `null`, no la cadena vacía. */
function soloCampos(campos, lista) {
    const out = {};
    for (const k of lista) {
        if (!campos || !(k in campos)) continue;
        const v = campos[k];
        out[k] = typeof v === 'string' ? (v.trim() || null) : (v ?? null);
    }
    return out;
}

/** Lo que el formulario edita: las columnas en CRUDO, no la ficha compuesta. */
function fuenteEditable(ctx) {
    const coge = (fila, lista) => Object.fromEntries(
        lista.map(k => [k, fila?.[k] ?? null]));
    return {
        cliente: ctx?.cliente ? coge(ctx.cliente, CAMPOS_CLIENTE) : null,
        tecnico: ctx?.certificador ? coge(ctx.certificador, CAMPOS_TECNICO) : null,
    };
}

//: `cee` lleva dentro el XML del certificado (megas): de ahí solo se pide el id
//: del certificador (regla 22). El resto es una fila corta y da igual.
async function expedienteBasico(clave, columnas, origen = 'cae') {
    const esUuid = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(String(clave));
    if (origenNorm(origen) === 'op') {
        // Una oportunidad no tiene `numero_expediente` ni certificador: se leen
        // su id y su cliente, con los nombres que espera quien llama.
        const { data, error } = await supabase.from('oportunidades')
            .select('id, numero_expediente:id_oportunidad, cliente_id')
            .eq(esUuid ? 'id' : 'id_oportunidad', clave)
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (error) throw new Error(error.message);
        return data || null;
    }
    const m = ORIGENES[origenNorm(origen)];
    const { data, error } = await supabase.from(m.tabla).select(columnas)
        .eq(esUuid ? 'id' : m.clave, clave).maybeSingle();
    if (error) throw errorDeBd(error, m);
    return data || null;
}

const alto = (msg, status) => Object.assign(new Error(msg), { status });

/**
 * Escribe en la ficha del CLIENTE. Quién puede, lo decide la ruta.
 *
 * Pasa por `normalizeData` igual que el formulario de Clientes: si no, el mismo
 * dato quedaría en MAYÚSCULAS escrito desde una pantalla y en minúsculas desde
 * la otra, y `provinciaCe3x` —que es un desplegable de CE3X— dejaría de casar.
 */
async function guardarCliente(clave, campos, origen = 'cae') {
    // La obra de un certificador externo no tiene ficha en `clientes`: su titular
    // vive en la propia obra y lo corrige él en la app de certificadores.
    if (origenNorm(origen) === 'ext') {
        throw alto('El titular de una obra de la app de certificadores se corrige en la ficha de la '
                   + 'obra (app de certificadores), no aquí.', 409);
    }
    const exp = await expedienteBasico(clave, 'id, numero_expediente, cliente_id', origen);
    if (!exp) throw alto('Expediente no encontrado.', 404);
    if (!exp.cliente_id) {
        throw alto('Este expediente no tiene cliente vinculado: no hay ficha donde '
                   + 'escribir. Vincúlalo desde el expediente.', 409);
    }
    const patch = normalizeData(soloCampos(campos, CAMPOS_CLIENTE));
    if (!Object.keys(patch).length) throw alto('No hay nada que guardar.', 400);

    const { data, error } = await supabase.from('clientes')
        .update(patch).eq('id_cliente', exp.cliente_id)
        .select(CAMPOS_CLIENTE.join(', ')).maybeSingle();
    if (error) throw new Error(error.message);
    return { cliente: data, campos: Object.keys(patch) };
}

/**
 * Escribe en la ficha del TÉCNICO (su fila de `prescriptores`).
 *
 * `soloSuyo` es el `id_empresa` de quien pregunta cuando NO es del equipo
 * interno: un certificador corrige sus once campos y nada más. Se comprueba
 * contra el certificador ASIGNADO al expediente, que es el único cuyo nombre va
 * a salir en este `.cex`.
 */
async function guardarTecnico(clave, campos, { soloSuyo = null, origen = 'cae' } = {}) {
    if (origenNorm(origen) === 'op') {
        throw alto('Una oportunidad todavía no tiene técnico certificador: se le asigna '
                   + 'en el módulo CEE cuando sea expediente.', 409);
    }
    // En una obra de la app el técnico es la CUENTA del certificador: sus datos se
    // corrigen en su perfil de la app, nunca en una ficha de `prescriptores`.
    if (origenNorm(origen) === 'ext') {
        throw alto('Los datos del técnico de una obra de la app de certificadores son los del '
                   + 'perfil del certificador: se corrigen en su perfil de la app.', 409);
    }
    const exp = await expedienteBasico(
        clave, 'id, numero_expediente, certificador_id:cee->>certificador_id', origen);
    if (!exp) throw alto('Expediente no encontrado.', 404);
    const certId = exp.certificador_id || null;
    if (!certId) {
        throw alto('Este expediente no tiene certificador asignado: asígnalo en el '
                   + 'módulo CEE y entonces se podrán corregir sus datos.', 409);
    }
    if (soloSuyo !== null && String(soloSuyo) !== String(certId)) {
        throw alto('Solo puedes corregir TUS datos de técnico certificador.', 403);
    }
    const patch = normalizeData(soloCampos(campos, CAMPOS_TECNICO));
    if (!Object.keys(patch).length) throw alto('No hay nada que guardar.', 400);

    const { data, error } = await supabase.from('prescriptores')
        .update(patch).eq('id_empresa', certId)
        .select(CAMPOS_TECNICO.join(', ')).maybeSingle();
    if (error) throw new Error(error.message);
    return { tecnico: data, campos: Object.keys(patch) };
}

/**
 * Lo que se va a escribir alrededor de la envolvente, con su procedencia.
 *
 * `conImagenes` baja del Catastro la foto de fachada y el croquis de parcela.
 * Solo se pide al GENERAR: la previsualización se abre muchas veces y cada
 * llamada son peticiones al mismo WAF del que depende el buscador.
 */
async function componerFicha(ctx, { geometria, envolvente, ajustes, medidas = null,
                                    conImagenes = false, fase = 'inicial' } = {}) {
    const { fichaCe3x } = await loadFichaCe3x();
    faseDe(fase);                       // que una fase inventada falle aquí, no al guardar
    // Quién firma y con qué fechas, si la RECETA lo dice (lo deja la skill):
    // así la ventana y la skill escriben el MISMO `.cex`.
    ctx = await conLaReceta(ctx, ajustes, fase);
    // `imagenesDelCex` y no `imagenesDeCatastro`: si el certificador ha puesto
    // otra foto, es la suya la que tiene que entrar en el fichero. Con las dos
    // funciones separadas, la pantalla enseñaría una imagen y el .cex llevaría
    // otra — y eso no se descubre hasta abrirlo en CE3X.
    const imagenes = conImagenes
        ? await imagenesDelCex(ctx, geometria)
        : { avisos: [] };
    const componer = (aj) => fichaCe3x({
        expediente: ctx.expediente, cliente: ctx.cliente,
        certificador: ctx.certificador, modelos: ctx.modelos,
        geo: { geometria }, envolvente, ajustes: aj, imagenes, fase, medidas,
    });
    let compuesta = componer(ajustes);
    // La HUELLA de la receta: de lo que se compone con lo GUARDADO, antes de
    // preguntar a PVGIS al generar y sin las imágenes (la previsualización no
    // las trae). Es lo que dice si el `.cex` de Drive está al día.
    const huella = huellaFicha(compuesta.ficha);
    // En la 3.1 y la 3.2 el autoconsumo va como «Generación renovable
    // eléctrica», mes a mes. Si nadie consultó PVGIS en la barra ⚡, se pregunta
    // aquí — solo al GENERAR: la previsualización se pide muchas veces y no
    // puede esperar a un servicio de fuera.
    const avisosPvgis = [];
    if (conImagenes && ['3.1', '3.2'].includes(compuesta.ficha?.version_ce3x)
        && autoconsumoSinMeses(compuesta.ficha?.medidas)) {
        const { especifica, aviso } = await pvgisParaAutoconsumo(ctx, ajustes);
        if (aviso) avisosPvgis.push(aviso);
        if (especifica) compuesta = componer({ ...(ajustes || {}), autoconsumo_pvgis: especifica });
    }
    const { ficha, medidas: catalogo, faltan, equipos, aires,
            version_ce3x: versionCe3x } = compuesta;
    const avisos = [...compuesta.avisos, ...avisosPvgis];
    // El CATÁLOGO viaja aparte de la ficha: es lo que la pestaña de medidas
    // pinta para que se elijan, y no es un dato que vaya dentro del `.cex`.
    // Y la FUENTE en crudo: es lo que edita el formulario de administrativos.
    // La ficha trae los valores COMPUESTOS (el nombre con los apellidos, la
    // provincia pasada por el desplegable de CE3X) y sobre eso no se puede
    // escribir: lo que se corrige son las columnas de `clientes` y
    // `prescriptores`. Viaja FUERA de `ficha`, que es lo que se le manda al
    // motor.
    //
    // `imagenesFallidas`: las que NO van en el fichero porque Catastro no ha
    // respondido (no porque no las tenga). Viaja aparte de los avisos porque
    // el popup de «generado» lo tiene que decir en grande: enterrado en la
    // lista de avisos, el .cex de 26RES093_9 salió sin croquis y nadie lo vio.
    //
    // `equipos`: los de la pestaña de Instalaciones tal y como se enseñan (el
    // principal aunque aún no se pueda escribir, y en el final lo que conserva
    // del inicial). Tampoco va al motor.
    //
    // `versionCe3x`: con qué versión de CE3X se escribe y, en la 3.1, lo que
    // pide de más con su procedencia — la pantalla lo enseña y lo deja cambiar.
    return { ficha, catalogo, faltan, equipos, aires, versionCe3x, fuente: fuenteEditable(ctx), huella,
             avisos: [...avisos, ...imagenes.avisos],
             imagenesFallidas: Object.keys(imagenes.fallos || {}) };
}

//: Las dos imágenes del pickle 2 del `.cex`: la foto de fachada y el croquis de
//: parcela. Las mismas que ya rescata la app para la ficha catastral
//: (`catastroService.getFacadeImage` / `getParcelImage`), así que aquí no hay
//: ningún cliente nuevo contra Catastro — se reutiliza el que ya respeta el WAF.
//:
//: Se cachean por RC mientras viva el proceso: la foto de fachada de un
//: inmueble no cambia, y regenerar el .cex tres veces no puede costar nueve
//: peticiones.
//:
//: ⚠️ Pero solo se cachea una RESPUESTA de Catastro —la imagen, o que no la
//: tiene—, NUNCA un fallo de conexión. Se cacheaba el resultado entero pasara
//: lo que pasara, y un `ECONNRESET` pasajero del WAF dejaba el expediente sin
//: fachada ni croquis para toda la vida del proceso: ni reabrir la ventana ni
//: «Refrescar» volvían a preguntar. Medido en 26RES093_9 (25/09/2026): la
//: envolvente se quedó con «Catastro no la tiene» mientras la ficha de la
//: oportunidad, quince minutos después, traía las dos sin problema.
const _imagenes = new Map();   // rc -> { fachada?: {grande, vista} | false, croquis?: {grande} | false }

//: Las pausas ANTES de cada reintento tras un corte de conexión: tres intentos
//: en total, en serie y cada vez más espaciados. El WAF del Catastro corta a
//: ratos las peticiones del VPS (medido el 25/09/2026: 1 de cada 8 con la
//: conexión nueva, y el croquis de 26RES093_9 falló dos veces seguidas en la
//: generación). Más intentos sería insistirle al WAF del que depende el
//: buscador de la app.
const PAUSAS_REINTENTO_MS = [2000, 5000];

/**
 * REGLA — al Catastro NUNCA en ráfaga: las dos van EN SERIE y con pausa, y si
 * el monitor está en modo bloqueado no se pide ninguna. Al otro lado está el
 * mismo WAF del que depende el buscador en producción.
 *
 * REGLA — que falte una imagen NO impide generar. Muchos inmuebles no tienen
 * foto de fachada registrada y el `.cex` es igual de válido sin ella: se dice
 * en los avisos y el certificador la pone en CE3X si la tiene.
 *
 * REGLA — «Catastro no la tiene» y «Catastro no ha respondido» NO son lo
 * mismo, y se dicen distinto (`fallos`): uno es definitivo y el otro se arregla
 * pulsando Refrescar —o volviendo a generar— un rato después.
 */
async function imagenesDeCatastro(rc) {
    if (!rc) return { avisos: ['Sin referencia catastral: el .cex sale sin foto ni croquis.'] };

    const guardado = { ...(_imagenes.get(rc) || {}) };
    const salida = { avisos: [], fallos: {} };
    const falta = cual => guardado[cual] === undefined;

    if ((falta('fachada') || falta('croquis')) && catastroMonitor.shouldSkipRequest()) {
        // No se pide nada, y tampoco se cachea: es una situación pasajera.
        if (falta('fachada')) salida.fallos.fachada = true;
        if (falta('croquis')) salida.fallos.croquis = true;
        salida.avisos.push('Catastro está limitando peticiones ahora mismo: la foto de fachada '
                           + 'y el croquis no se han podido pedir. Pulsa «Refrescar» más tarde.');
    } else {
        let pedidas = 0;
        if (falta('fachada')) {
            const r = await pedirImagen(o => catastroService.getFacadeImage(rc, o));
            pedidas++;
            if (r !== undefined) guardado.fachada = r || false;
        }
        if (falta('croquis')) {
            if (pedidas) await sleep(800);   // en serie y espaciadas, nunca las dos a la vez
            const r = await pedirImagen(o => catastroService.getParcelImage(rc, o));
            if (r !== undefined) guardado.croquis = r || false;
        }
        _imagenes.set(rc, guardado);
    }

    const fachada = guardado.fachada;
    if (fachada) {
        salida.foto_edificio = fachada.grande;
        // La misma foto en 640×480 (58 KB en vez de 322), para ENSEÑARLA: la
        // pantalla la pinta en un recuadro de 300×170 y esperar 431 KB de base64
        // para eso es lo que hacía que tardara en aparecer. Al `.cex` va la
        // grande, que es lo verificado contra un fichero real.
        salida.foto_edificio_vista = fachada.vista;
    } else if (fachada === false) {
        salida.avisos.push('Catastro no tiene la foto de fachada de esta referencia: '
                           + 'el .cex sale sin ella (se puede poner en CE3X).');
    } else if (!salida.fallos.fachada) {
        salida.fallos.fachada = true;
        salida.avisos.push('Catastro no ha respondido al pedirle la foto de fachada (corte de '
                           + 'conexión). No es que no la tenga: pulsa «Refrescar» en un rato.');
    }

    const croquis = guardado.croquis;
    if (croquis) salida.plano_situacion = croquis.grande;
    else if (croquis === false) {
        salida.avisos.push('Catastro no tiene el croquis de parcela de esta referencia: '
                           + 'el .cex sale sin plano de situación.');
    } else if (!salida.fallos.croquis) {
        salida.fallos.croquis = true;
        salida.avisos.push('Catastro no ha respondido al pedirle el croquis de parcela (corte de '
                           + 'conexión). No es que no lo tenga: pulsa «Refrescar» en un rato.');
    }
    return salida;
}

/**
 * El motor escribe la imagen desde base64 (`imagen()` en generar_cex.py).
 *
 * Devuelve la grande —la que va al fichero— y, si el original trae una
 * miniatura dentro, también esa: es la que se enseña.
 *
 * Tres respuestas, y no dos: la imagen · `null` (Catastro ha contestado que no
 * la tiene) · `undefined` (Catastro NO ha contestado — un corte de conexión,
 * tras los reintentos). Solo las dos primeras se pueden cachear.
 */
async function pedirImagen(traer) {
    for (let intento = 0; intento <= PAUSAS_REINTENTO_MS.length; intento++) {
        if (intento) await sleep(PAUSAS_REINTENTO_MS[intento - 1]);
        try {
            const img = await traer({ conFallos: true });
            const bytes = img?.data;
            if (!bytes) return null;
            const grande = Buffer.from(bytes).toString('base64');
            return { grande,
                     vista: img.miniatura ? Buffer.from(img.miniatura).toString('base64')
                                          : grande };
        } catch (e) {
            console.warn(`[ceeEnvolventeCex] imagen de Catastro (intento ${intento + 1}):`, e.message);
        }
    }
    return undefined;
}

function rcDe(ctx, geometria) {
    //: Obra `ext`: la RC es SIEMPRE la de la BD; una geometría del navegador no
    //: puede llevar las imágenes del Catastro a otro edificio (la obra se paga
    //: por edificio).
    if (esExt(ctx?.expediente)) return ctx.expediente.instalacion?.ref_catastral || ctx.expediente.ref_catastral || null;
    return geometria?.referencia_catastral?.inmueble
        || geometria?.referencia_catastral?.completa
        || ctx?.expediente?.instalacion?.ref_catastral
        || null;
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

function nombreDelCex(expediente, fase = 'inicial') {
    const num = expediente?.numero_expediente || 'EXPEDIENTE';
    return `${num} - ${sufijoCex(expediente, fase)}.cex`;
}

// ─── Las VERSIONES del `.cex` (2026-11-30, lo pidió Fran) ────────────────────
//
// REGLA — cada escritura del `.cex` de una fase es la versión N+1: el VIGENTE
// conserva su nombre y su carpeta; el ANTERIOR va a OLD como «… - vN - AAAA-MM-DD
// HHhMM.cex» (ASCII y sin puntos de más: regla 105). Lo que ya hubiera en OLD
// («_OLD», «_OLD2»…) cuenta como versiones anteriores SIN detalle y no se renombra.
// El historial vive en `cee.cex_versiones[fase]` (por la RPC de clave, como el
// sello; tope `VERSIONES_MAX`) y en `OLD/HISTORIAL DE VERSIONES.txt`. Un fallo
// de todo esto NUNCA tumba la escritura: se escribe igual y se dice.
// (docs/conocimiento/envolvente-ce3x/las-versiones-del-certificado.md)

const VERSIONES_JS = path.join(
    __dirname, '../../frontend/src/features/cee-envolvente/logic/versionesCex.js');
const _versiones = { sello: null, promesa: null };
function loadVersiones() { return loadEsm(VERSIONES_JS, _versiones); }

const CAMPO_VERSIONES = 'cex_versiones';
const HISTORIAL_TXT = 'HISTORIAL DE VERSIONES.txt';
const escRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `cee.cex_versiones` (`{ inicial: [...], final: [...] }`), leído de la BD. */
async function leerVersiones(ctx) {
    const e = ctx?.expediente;
    if (!e?.id) return {};
    const m = ORIGENES[negocioDe(e)];
    const { data, error } = await supabase.from(m.tabla)
        .select(`v:${m.rutaCee}->${CAMPO_VERSIONES}`).eq('id', e.id).maybeSingle();
    if (error) throw new Error(error.message);
    return data?.v || {};
}

/** Lo que ya hay en OLD de ESTE fichero: la versión más alta y los «_OLD» de antes. */
async function loQueHayEnOld(carpeta, nombre, V) {
    const old = await driveService.findSubfolderByName(carpeta, 'OLD');
    if (!old) return { old: null, maxV: 0, legado: 0 };
    const i = nombre.lastIndexOf('.');
    const base = i > 0 ? nombre.slice(0, i) : nombre;
    const ext = i > 0 ? nombre.slice(i) : '';
    const reLegado = new RegExp(`^${escRe(base)}_OLD\\d*${escRe(ext)}$`, 'i');
    let maxV = 0, legado = 0;
    for (const f of (await driveService.listFiles(old)) || []) {
        const nm = String(f?.name || '');
        if (!nm.startsWith(base)) continue;
        const v = V.versionDeNombre(nm);
        if (v) maxV = Math.max(maxV, v);
        else if (reLegado.test(nm)) legado++;
    }
    return { old, maxV, legado };
}

/**
 * Qué número lleva el `.cex` que está ahora en la carpeta (`previo`) y cuál el
 * que se va a escribir. El sello y la lista mandan; sin ellos, lo que hay en OLD.
 */
async function numerarVersion(ctx, carpeta, fase, nombre, previo, V) {
    const conBd = !!ctx?.expediente?.id;
    const lista = conBd ? ((await leerVersiones(ctx))[fase] || []) : [];
    const sello = conBd ? ((await leerSello(ctx).catch(() => ({})))?.[fase] || null) : null;
    const { maxV, legado } = await loQueHayEnOld(carpeta, nombre, V);
    const ult = lista.length ? lista[lista.length - 1] : null;
    const conocida = Math.max(ult?.n || 0, maxV, sello?.version || 0);
    if (!previo) return { n: Math.max(conocida, legado) + 1, anterior: null, previas_sin_detalle: legado };
    let n = null, at = null;
    if (sello?.drive_id === previo && sello.version) { n = sello.version; at = sello.at; }
    else if (ult?.drive_id_vigente === previo) { n = ult.n; at = ult.at; }
    else n = conocida ? conocida + 1 : legado + 1;
    if (!at) {
        const meta = await driveService.getFileMetadata(previo, 'id, modifiedTime').catch(() => null);
        at = meta?.modifiedTime || null;
    }
    return { n: n + 1, anterior: { n, at, drive_id: previo }, previas_sin_detalle: legado };
}

/** Lleva el `.cex` anterior a OLD con su versión y su fecha en el nombre. Mismo id de Drive. */
async function archivarVersion(carpeta, fileId, nombreArch) {
    const old = await driveService.getOrCreateSubfolder(carpeta, 'OLD');
    if (!old) throw new Error('no se ha podido abrir la carpeta OLD');
    let candidato = nombreArch;
    for (let k = 2; k < 30 && await driveService.findFileByName(old, candidato); k++) {
        candidato = nombreArch.replace(/(\.[A-Za-z0-9]+)?$/, (ext) => ` (${k})${ext}`);
    }
    if (await driveService.renameFolder(fileId, candidato) === false) throw new Error('Drive no lo ha renombrado');
    if (await driveService.moveFolder(fileId, old) === false) throw new Error('Drive no lo ha movido a OLD');
    return { nombre: candidato, old };
}

/** Reescribe `OLD/HISTORIAL DE VERSIONES.txt`: primero el nuevo, después a la papelera los de antes. */
async function escribirHistorial(ctx, carpeta, fase, lista, previasSinDetalle = 0) {
    const V = await loadVersiones();
    const old = await driveService.getOrCreateSubfolder(carpeta, 'OLD');
    if (!old) throw new Error('no se ha podido abrir la carpeta OLD');
    const antes = (await driveService.findFilesByName(old, HISTORIAL_TXT)) || [];
    const texto = V.textoHistorial(lista, {
        fase, obra: ctx?.expediente?.numero_expediente || null, previasSinDetalle });
    const nuevo = await driveService.saveFileToFolder(old, HISTORIAL_TXT, 'text/plain',
        Buffer.from(`﻿${texto}`, 'utf8'), { throwOnError: true });
    for (const id of antes) if (id && id !== nuevo?.id) await driveService.deleteFile(id);
    return nuevo?.id || null;
}

/**
 * Anota en `cee.cex_versiones[fase]` la versión recién escrita (y, en la
 * anterior, dónde ha quedado archivada). Sin `expediente.id` no hay dónde.
 */
async function registrarVersion(ctx, fase, entrada, anterior, V) {
    if (!ctx?.expediente?.id) return null;
    const todas = await leerVersiones(ctx);
    let lista = Array.isArray(todas[fase]) ? [...todas[fase]] : [];
    if (anterior?.n) {
        const i = lista.findIndex(x => x?.n === anterior.n);
        const arch = { nombre_archivado: anterior.nombre || null, drive_id_archivado: anterior.drive_id || null };
        if (i >= 0) lista[i] = { ...lista[i], ...arch };
        else lista.push({ n: anterior.n, at: anterior.at || null, sin_detalle: true, ...arch });
    }
    //: La FOTO de un `.cex` que no se sella (el final) viaja en SU entrada para
    //: comparar con la siguiente; solo la de la última, o 30 fotos pesarían.
    lista = lista.filter(x => x?.n !== entrada.n).map(({ foto: _f, ...x }) => x);
    lista.push(entrada);
    lista = V.recortarVersiones(lista, V.VERSIONES_MAX);
    await setCeeField(ctx.expediente, CAMPO_VERSIONES, { ...todas, [fase]: lista });
    return lista;
}

/**
 * La FOTO de la versión `n` de una fase, para decir qué cambia en la siguiente:
 * la del SELLO si es de esa versión (lo que escriben la ventana y la skill), o
 * la de su entrada del historial (lo que se escribe sin sellar, el final).
 * Nunca la de otra versión: compararía con algo que ya no es lo anterior.
 */
async function fotoDeVersion(ctx, fase, n, { sello: selloDado } = {}) {
    if (!n || !ctx?.expediente?.id) return null;
    //: `sello`: el de ANTES de sellar (quien ya ha escrito el nuevo lo pasa).
    const sello = selloDado !== undefined ? selloDado
        : ((await leerSello(ctx).catch(() => ({})))?.[fase] || null);
    if (sello?.foto && sello.version === n) return sello.foto;
    const lista = (await leerVersiones(ctx))[fase] || [];
    return lista.find(x => x?.n === n)?.foto || null;
}

/**
 * Deja el `.cex` en `1. CEE / CEE INICIAL`. Si ya había uno con ese nombre, el
 * anterior se archiva en OLD: un `.cex` es el trabajo de alguien y regenerar no
 * puede hacerlo desaparecer. Desde el 30/11/2026 con su número de VERSIÓN.
 *
 * `seSella`: quien llama va a sellar después (`sellar` con `version`), y es el
 * sello el que completa la entrada (huella, quién, qué cambió) y reescribe el
 * historial. Sin sello (el final copiando, desde la medida…), lo escribe aquí,
 * y con `foto` (`fotoDelTrabajo` de su ficha, sin plano) dice también QUÉ CAMBIA
 * respecto a la versión anterior. `quien`/`quien_tipo`: quién lo ha escrito.
 */
async function guardarEnDrive(ctx, buffer, fase = 'inicial',
                              { seSella = false, foto = null, quien = null, quien_tipo = null } = {}) {
    const { expediente, driveFolderId } = ctx;
    if (!driveFolderId) return { ok: false, error: 'el expediente no tiene carpeta de Drive' };
    const f = faseDe(fase);
    const dondeCae = esCeeDirecto(expediente)
        ? ceeDirectoUploadService.sectionLabel(expediente, f.seccion)
        : f.carpeta;
    try {
        // El enlace de la CARPETA, no solo el del fichero: es el que se le
        // comparte al certificador al encargarle el CEE, y es donde va a
        // buscarlo. `ensureCeeSectionFolder` ya la deja pública de lectura.
        const { id: carpeta, link: carpetaLink } = await carpetaFase(ctx, fase);
        if (!carpeta) throw new Error('no se ha podido resolver la carpeta de la fase');
        const nombre = nombreDelCex(expediente, fase);

        const previo = await driveService.findFileByName(carpeta, nombre);
        let archivado = null;
        //: La VERSIÓN: nada de esto puede parar la escritura del certificado.
        const avisosVersion = [];
        let V = null, version = null;
        try {
            V = await loadVersiones();
            version = await numerarVersion(ctx, carpeta, fase, nombre, previo, V);
        } catch (e) {
            avisosVersion.push(`No se ha podido numerar la versión (${e.message}): el anterior se archiva como siempre.`);
        }
        if (previo && version?.anterior) {
            try {
                const a = await archivarVersion(carpeta, previo,
                    V.nombreArchivado(nombre, version.anterior.n, version.anterior.at));
                archivado = a.nombre;
                version.anterior.nombre = a.nombre;
            } catch (e) {
                avisosVersion.push(`La versión ${version.anterior.n} no se ha podido archivar con su número (${e.message}): va a OLD con «_OLD».`);
            }
        }
        if (previo && !archivado) {
            archivado = await driveService.archiveExistingToOld(carpeta, previo, nombre);
            if (version?.anterior) version.anterior.nombre = archivado;
        }

        const guardado = await driveService.saveFileToFolder(
            carpeta, nombre, 'application/octet-stream', buffer, { throwOnError: true });
        if (!guardado?.id) throw new Error('Drive no ha devuelto el fichero');

        if (version) {
            try {
                //: Sin sello, QUÉ CAMBIA se compara aquí, con la foto de la anterior.
                let cambios;
                if (!seSella && foto) {
                    const antes = await fotoDeVersion(ctx, fase, version.anterior?.n).catch(() => null);
                    const comp = antes ? V.cambiosEntre(antes, foto) : null;
                    cambios = comp ? comp.lineas : null;
                    version.cambios = cambios;
                }
                const lista = await registrarVersion(ctx, fase, {
                    n: version.n, at: new Date().toISOString(), md5: md5(buffer),
                    nombre, drive_id_vigente: guardado.id,
                    ...(quien ? { quien } : {}), ...(quien_tipo ? { quien_tipo } : {}),
                    ...(cambios !== undefined ? { cambios } : {}),
                    ...(!seSella && foto ? { foto } : {}),
                }, version.anterior, V);
                if (!seSella) {
                    await escribirHistorial(ctx, carpeta, fase,
                        lista || [{ n: version.n, at: new Date().toISOString() }],
                        version.previas_sin_detalle);
                }
            } catch (e) {
                avisosVersion.push(`El historial de versiones no se ha podido anotar (${e.message}).`);
            }
        }

        // El de la MISMA fase con OTRO número también se archiva: es el que se
        // generó cuando aún era una oportunidad (`26RES060_OP235 - CEE
        // INICIAL_REVISAR.cex`). Dejarlo al lado son dos «iniciales» en la misma
        // carpeta, y a la semana nadie sabe cuál es el bueno. Nunca se borra.
        const otros = [];
        for (const f of await otrosCexDeFase(carpeta, expediente, fase, nombre)) {
            const a = await driveService.archiveExistingToOld(carpeta, f.id, f.name);
            if (a) otros.push(f.name);
        }

        return { ok: true, nombre, link: guardado.link, driveId: guardado.id,
                 carpeta: dondeCae,
                 carpeta_link: carpetaLink
                     || `https://drive.google.com/drive/folders/${carpeta}`,
                 archivado, archivados_otros: otros, bytes: buffer.length,
                 ...(version ? { version: {
                     n: version.n, previas_sin_detalle: version.previas_sin_detalle,
                     ...(version.cambios !== undefined ? { cambios: version.cambios } : {}),
                     anterior: version.anterior ? { n: version.anterior.n, nombre: version.anterior.nombre || null,
                                                    drive_id: version.anterior.drive_id, at: version.anterior.at || null } : null,
                     carpeta_id: carpeta,
                 } } : {}),
                 ...(avisosVersion.length ? { avisos_version: avisosVersion } : {}) };
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

/**
 * El XML y el PDF de un `.cex` ya guardado, junto a él y con su MISMO nombre
 * (`… - CEE INICIAL_REVISAR.xml` / `.pdf`). Salen de `cee/cexAPdf.js`, que lo
 * califica con CE3X 3.2 en el PC: aquí solo se suben. Lo que hubiera con ese
 * nombre se archiva en OLD, como el `.cex`.
 *
 * `cex`: el `.cex` que guardó CE3X tras AJUSTAR el autoconsumo mes a mes a su
 * consumo (`cexAPdf`, regla del 08/10/2026). Sustituye al que había con ese
 * nombre —que va a OLD—: el XML y el PDF son los de ESE fichero.
 *
 * El `_REVISAR` los aparta de la rejilla (`matchSlot`): son el borrador
 * calificado, no la entrega del técnico. Nunca lanza: el `.cex` ya está.
 *
 * REGLA — antes de subir, el XML se VALIDA (`cexAPdf.validarXml`, 2026-10-19,
 * 26RES060_195): uno que no valida no sube, ni él ni su PDF ni su `.cex`, porque
 * el PDF lleva la marca «certificado incompleto» y nadie debe firmarlo ni
 * presentarlo. Es la última puerta de todos los caminos que suben un calificado.
 */
async function guardarCalificadoEnDrive(ctx, fase, nombreCex, { xml = null, pdf = null, cex = null } = {}) {
    if (!ctx.driveFolderId && !esCeeDirecto(ctx.expediente)) return { ok: false, error: 'el expediente no tiene carpeta de Drive' };
    if (xml) {
        const cexAPdf = require('./cee/cexAPdf');
        const v = await cexAPdf.validarXml(xml);
        if (!v.ok) return { ok: false, incompleto: v.errores, error: cexAPdf.textoIncompleto(v.errores) };
    }
    try {
        const { id: carpeta } = await carpetaFase(ctx, fase);
        if (!carpeta) throw new Error('no se ha podido resolver la carpeta de la fase');
        const base = String(nombreCex).replace(/\.cex$/i, '');
        //: La VERSIÓN que se califica (30/11/2026): lo que sustituye va a OLD con
        //: su número, no con «_OLD». Solo para el `.cex` de la fase (no el
        //: previsto) y solo si el de la carpeta ES el de la última versión.
        const ver = await versionQueSeCalifica(ctx, fase, carpeta, nombreCex);
        const subidos = [];
        const archivadosComo = [];
        for (const [ext, mime, bytes, clave] of [['.cex', 'application/octet-stream', cex, 'cex'],
            ['.xml', 'application/xml', xml, 'xml'], ['.pdf', 'application/pdf', pdf, 'pdf']]) {
            if (!bytes) continue;
            const nombre = base + ext;
            const previo = await driveService.findFileByName(carpeta, nombre);
            if (previo) {
                const comoVersion = ver ? nombreDeLoCalificado(ver, clave, previo, nombre) : null;
                let hecho = null;
                if (comoVersion) {
                    hecho = await archivarVersion(carpeta, previo, comoVersion).then(a => a.nombre).catch(() => null);
                }
                if (!hecho) hecho = await driveService.archiveExistingToOld(carpeta, previo, nombre);
                if (hecho) archivadosComo.push(hecho);
            }
            const g = await driveService.saveFileToFolder(carpeta, nombre, mime, bytes, { throwOnError: true });
            if (!g?.id) throw new Error(`Drive no ha devuelto «${nombre}»`);
            subidos.push({ nombre, link: g.link, driveId: g.id, archivado: !!previo, clave });
        }
        let aviso_version = null;
        if (ver && subidos.length) {
            try { await anotarCalificada(ctx, fase, carpeta, ver, subidos); }
            catch (e) { aviso_version = `La calificación no se ha anotado en el historial de versiones (${e.message}).`; }
        }
        return { ok: true, subidos: subidos.map(({ clave: _c, ...s }) => s),
                 ...(ver ? { version: ver.vigente.n } : {}),
                 ...(archivadosComo.length ? { archivados: archivadosComo } : {}),
                 ...(aviso_version ? { aviso_version } : {}) };
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

/**
 * La versión vigente de la fase, si el `.cex` que se califica es el suyo: el
 * de la carpeta con el nombre de la fase y el `drive_id` que anotó el historial
 * (o el del sello, que el PC actualiza al calificar). Si no casa —alguien lo ha
 * subido a mano, o es el previsto—, `null`: se archiva como siempre.
 */
async function versionQueSeCalifica(ctx, fase, carpeta, nombreCex) {
    if (!ctx?.expediente?.id || nombreCex !== nombreDelCex(ctx.expediente, fase)) return null;
    try {
        const V = await loadVersiones();
        const lista = (await leerVersiones(ctx))[fase] || [];
        const vigente = lista.length ? lista[lista.length - 1] : null;
        if (!vigente?.n) return null;
        const enCarpeta = await driveService.findFileByName(carpeta, nombreCex);
        const sello = (await leerSello(ctx).catch(() => ({})))?.[fase] || null;
        const casa = enCarpeta && (enCarpeta === vigente.drive_id_vigente
            || (sello?.drive_id === enCarpeta && sello.version === vigente.n));
        return casa ? { V, lista, vigente, cexId: enCarpeta } : null;
    } catch { return null; }
}

/**
 * Con qué nombre va a OLD lo que sustituye una calificación:
 *   · el `.cex` es la MISMA versión antes del recorte de CE3X → «… - vN - fecha - sin calificar.cex»;
 *   · el `.xml`/`.pdf` son los de la versión que se calificó entonces (lo dice
 *     su `calificado`) → «… - vK - fecha.xml». Sin rastro de cuál era, `null` («_OLD»).
 */
function nombreDeLoCalificado(ver, clave, previoId, nombre) {
    const { V, lista, vigente } = ver;
    if (clave === 'cex') return previoId === ver.cexId ? V.nombreSinCalificar(nombre, vigente.n, vigente.at) : null;
    const de = lista.find(x => x?.calificado?.[`${clave}_drive_id`] === previoId);
    return de ? V.nombreArchivado(nombre, de.n, de.calificado.at || de.at) : null;
}

/** Anota en la versión vigente que se ha calificado (y su `.cex` nuevo, si CE3X lo reescribió). */
async function anotarCalificada(ctx, fase, carpeta, ver, subidos) {
    const { V } = ver;
    const todas = await leerVersiones(ctx);
    const lista = Array.isArray(todas[fase]) ? [...todas[fase]] : [];
    const i = lista.findIndex(x => x?.n === ver.vigente.n);
    if (i < 0) return;
    const de = (c) => subidos.find(s => s.clave === c)?.driveId;
    const previo = lista[i].calificado || {};
    const calificado = {
        at: new Date().toISOString(),
        xml_drive_id: de('xml') || previo.xml_drive_id || null,
        pdf_drive_id: de('pdf') || previo.pdf_drive_id || null,
    };
    lista[i] = { ...lista[i], calificado, ...(de('cex') ? { drive_id_vigente: de('cex') } : {}) };
    await setCeeField(ctx.expediente, CAMPO_VERSIONES, { ...todas, [fase]: lista });
    const { legado } = await loQueHayEnOld(carpeta, nombreDelCex(ctx.expediente, fase), V).catch(() => ({ legado: 0 }));
    await escribirHistorial(ctx, carpeta, fase, lista, legado);
}

/**
 * Los documentos de la Sede del Catastro (`cee-engine` → `/catastro/documentos`)
 * en `1. CEE / CEE INICIAL / CATASTRO`: el croquis catastral por plantas (PDF),
 * su FXCC (ZIP con DXF + ASC), los dos KML 3D y el FXCC con colindantes.
 *
 * Van a una SUBCARPETA a propósito: la rejilla del CEE reconoce la entrega del
 * técnico por la extensión de lo que hay en la carpeta de la fase (`matchSlot`),
 * y un `.pdf` suelto ahí se tomaría por el certificado. Las subcarpetas no las
 * mira. Y es la carpeta que ya se comparte con el certificador al encargarle el
 * CEE: es donde le sirven.
 *
 * Si ya hay uno con ese nombre y el MISMO tamaño, no se toca (es el mismo
 * fichero); si cambia, el anterior va a OLD. Nunca lanza.
 *
 * @param {object} ficheros {clave: {nombre, mime, datos: Buffer}}
 */
const NOMBRES_CATASTRO = {
    croquis_pdf: 'CATASTRO - CROQUIS POR PLANTAS.pdf',
    fxcc_plantas: 'CATASTRO - FXCC POR PLANTAS.zip',
    kml_plantas: 'CATASTRO - PLANTAS 3D.kml',
    kml_3d: 'CATASTRO - PARCELA 3D.kml',
    fxcc_colindantes: 'CATASTRO - FXCC CON COLINDANTES.zip',
};

async function guardarDocsCatastro(ctx, ficheros, fase = 'inicial') {
    const { expediente } = ctx;
    if (!ctx.driveFolderId && !esCeeDirecto(expediente)) {
        return { ok: false, error: 'el expediente no tiene carpeta de Drive' };
    }
    try {
        const { id: seccion } = await carpetaFase(ctx, fase);
        if (!seccion) throw new Error('no se ha podido resolver la carpeta de la fase');
        const carpeta = await driveService.getOrCreateSubfolder(seccion, 'CATASTRO');
        // Si falla, `getOrCreateSubfolder` devuelve el PADRE: ahi un PDF suelto
        // se tomaria por el certificado del tecnico. Mejor no subir nada.
        if (!carpeta || carpeta === seccion) throw new Error('no se ha podido crear la subcarpeta CATASTRO');
        const num = expediente.numero_expediente || ctx.clave;
        const subidos = [];
        for (const [clave, f] of Object.entries(ficheros || {})) {
            if (!f?.datos?.length || !NOMBRES_CATASTRO[clave]) continue;
            const nombre = `${num} - ${NOMBRES_CATASTRO[clave]}`;
            const previo = await driveService.findFileByName(carpeta, nombre);
            if (previo) {
                const meta = await driveService.getFileMetadata(previo, 'id, size, webViewLink').catch(() => null);
                if (meta && Number(meta.size) === f.datos.length) {
                    subidos.push({ clave, nombre, link: meta.webViewLink, sin_cambios: true });
                    continue;
                }
                await driveService.archiveExistingToOld(carpeta, previo, nombre);
            }
            const g = await driveService.saveFileToFolder(
                carpeta, nombre, f.mime || 'application/octet-stream', f.datos, { throwOnError: true });
            if (!g?.id) throw new Error(`Drive no ha devuelto «${nombre}»`);
            subidos.push({ clave, nombre, link: g.link, archivado: !!previo });
        }
        return { ok: true, carpeta_link: `https://drive.google.com/drive/folders/${carpeta}`, subidos };
    } catch (e) {
        return { ok: false, error: e.message };
    }
}

/**
 * El `.cex` de una fase que YA está en la carpeta del expediente.
 *
 * Es lo que hace falta para el CEE FINAL: no se levanta de cero, se COPIA el
 * inicial y se le cambia el generador — que es como se hace a mano y lo que
 * garantiza que la envolvente, el técnico y las dos imágenes del Catastro sean
 * exactamente las mismas. De paso ahorra una segunda tanda de peticiones al WAF
 * por unas fotos que ya están dentro del fichero.
 */
async function leerCexDeFase(ctx, fase = 'inicial') {
    const { expediente, driveFolderId } = ctx;
    if (!driveFolderId) return null;
    const carpeta = await carpetaFase(ctx, fase);
    if (!carpeta?.id) return null;
    let nombre = nombreDelCex(expediente, fase);
    let id = await driveService.findFileByName(carpeta.id, nombre);
    if (!id) {
        // El inicial puede llevar OTRO número: el de la oportunidad, si se
        // generó antes de aceptarla. Es el mismo edificio y la misma carpeta, y
        // el final se hace sobre él igual — se dice con su nombre en los avisos.
        const [otro] = await otrosCexDeFase(carpeta.id, expediente, fase, nombre);
        if (otro) { id = otro.id; nombre = otro.name; }
    }
    if (!id) return null;
    const bytes = await driveService.getFileContent(id);
    return bytes?.length ? { bytes, nombre, driveId: id } : null;
}

/**
 * Los `.cex` generados de ESTA fase en la carpeta que no se llaman como el del
 * número actual: los que se generaron cuando era una oportunidad. Se reconocen
 * por el final del nombre (` - CEE INICIAL_REVISAR.cex`), que es el que pone
 * `nombreDelCex` — nunca por el del técnico, que no lleva `_REVISAR`.
 */
async function otrosCexDeFase(carpetaId, expediente, fase, salvo) {
    const cola = ` - ${sufijoCex(expediente, fase)}.cex`.toLowerCase();
    const todos = await driveService.listFiles(carpetaId);
    return (todos || []).filter(f => f?.id && f.name !== salvo
        && String(f.name || '').toLowerCase().endsWith(cola));
}

// ─── Lo que el certificador señala, guardado en el expediente ────────────────

//: Dónde vive: `expedientes.cee.envolvente`. Son METADATOS (~2 KB): la entrada,
//: los huecos de cada pared y las paredes reclasificadas. Ni geometría ni
//: ficheros — la geometría la mide el motor y el `.cex` vive en Drive
//: (regla 21).
const CAMPO_TRABAJO = 'envolvente';

//: Dónde se anota la imagen que el certificador pone en lugar de la de Catastro.
//: Clave APARTE del trabajo: el trabajo lo REEMPLAZA entero el navegador en cada
//: autoguardado, y una imagen subida entre dos guardados se perdería.
const CAMPO_IMAGENES = 'envolvente_imagenes';

//: Qué construcciones del Catastro cuentan, en un CEE DIRECTO. En el CAE eso
//: vive en la oportunidad —es donde una persona lo marcó en la ficha técnica y
//: de donde salió la superficie que se presupuestó—; aquí no hay oportunidad,
//: así que lo elegido es del propio encargo.
const CAMPO_CONSTRUCCIONES = 'construcciones_elegidas';

/** Lo guardado, o `null` si este expediente no tiene nada todavía. */
async function leerTrabajo(id, origen = 'cae') {
    if (origenNorm(origen) === 'op') {
        const { data } = await supabase.from('oportunidades')
            .select('trabajo:datos_calculo->envolvente_cee->envolvente')
            .eq(esUuid(id) ? 'id' : 'id_oportunidad', id)
            .order('created_at', { ascending: false }).limit(1).maybeSingle();
        return data?.trabajo || null;
    }
    // Por el id de la fila (el uuid): así lo llaman la ventana y el generador.
    // Solo esa clave de `cee`: el resto lleva el XML del certificado (regla 22).
    const o = origenNorm(origen);
    const m = ORIGENES[o];
    const { data, error } = await supabase.from(m.tabla)
        .select(`trabajo:cee->${CAMPO_TRABAJO}`).eq('id', id).maybeSingle();
    if (error && o === 'ext' && noExisteEnBd(error)) throw errorDeBd(error, m);
    return data?.trabajo || null;
}

/**
 * Guarda el trabajo. REEMPLAZA la clave entera, no funde: si el certificador
 * quita un hueco, un merge lo dejaría puesto. Escribe solo esa clave, así que
 * no puede pisar `cee.cee_inicial` ni el seguimiento.
 */
async function guardarTrabajo(id, trabajo, origen = 'cae') {
    const o = origenNorm(origen);
    // La RPC de la oportunidad va por uuid: si llega el `id_oportunidad`, se
    // resuelve. Y una oportunidad YA aceptada no se escribe: su trabajo vive en
    // el expediente, y seguir aquí dejaría dos envolventes del mismo edificio.
    if (o === 'op') {
        const fila = await filaOportunidad(id);
        if (!fila) throw alto('Esa oportunidad no existe.', 404);
        const exp = await expedienteDeOportunidad(fila.id);
        if (exp) {
            throw alto(`Esta oportunidad ya es el expediente ${exp.numero_expediente}: `
                       + 'la envolvente se sigue desde allí.', 409);
        }
        id = fila.id;
    }
    await setCeeField(expedienteStub(o, id), CAMPO_TRABAJO,
                      { ...trabajo, guardado_at: new Date().toISOString() });
    return true;
}

/**
 * Las dos imágenes de portada, a demanda.
 *
 * Se piden CUANDO SE PIDEN y no al previsualizar la ficha: esa pantalla se abre
 * muchas veces y al otro lado está el mismo WAF del que depende el buscador de
 * la app. Van por el mismo helper cacheado que usa la generación, así que
 * mirarlas aquí NO cuesta una petición más cuando luego se genere.
 */
//: Las dos imágenes que van DENTRO del `.cex`, y cómo se llaman cuando se
//: sustituyen. El nombre es canónico: sustituir dos veces reemplaza el fichero
//: en vez de dejar dos sueltos en la carpeta.
const IMAGENES = {
    fachada: { campo: 'foto_edificio', vista: 'foto_edificio_vista',
               fichero: 'FOTO FACHADA CEX', etiqueta: 'la foto de fachada' },
    croquis: { campo: 'plano_situacion', fichero: 'CROQUIS PARCELA CEX',
               etiqueta: 'el croquis de parcela' },
};

/**
 * Las dos imágenes del `.cex`: la SUSTITUIDA manda sobre la de Catastro.
 *
 * Catastro no siempre tiene foto, y cuando la tiene puede ser de hace quince
 * años o de la casa de al lado. El certificador ha estado delante del edificio:
 * si pone la suya, es la que va al certificado — con la de Catastro no se
 * discute, se sustituye.
 *
 * REGLA — lo sustituido vive en DRIVE, y en la BD solo su id (regla 21). Una
 * foto en base64 dentro de un JSONB es lo que tumbó la base de datos dos veces.
 */
async function imagenesDelCex(ctx, geometria) {
    const puestas = ctx?.expediente?.cee?.[CAMPO_IMAGENES] || {};
    const salida = { ...(await imagenesDeCatastro(rcDe(ctx, geometria))) };
    salida.avisos = [...(salida.avisos || [])];
    salida.sustituidas = {};

    for (const [cual, def] of Object.entries(IMAGENES)) {
        const puesta = puestas[cual];
        if (!puesta?.drive_id) continue;
        try {
            const bytes = await driveService.getFileContent(puesta.drive_id);
            if (!bytes?.length) throw new Error('el fichero está vacío');
            salida[def.campo] = Buffer.from(bytes).toString('base64');
            // La que sube el certificador se enseña TAL CUAL: no sabemos
            // reescalar una foto cualquiera sin meter una dependencia nueva.
            if (def.vista) salida[def.vista] = salida[def.campo];
            salida.sustituidas[cual] = { ...puesta };
            // Los avisos de Catastro sobre ESTA imagen ya no vienen a cuento:
            // decir que no hay foto de fachada cuando se ha puesto una es
            // contarle al certificador un problema que él mismo resolvió.
            salida.avisos = salida.avisos.filter(a => !a.includes(def.etiqueta));
            if (salida.fallos) delete salida.fallos[cual];
        } catch (e) {
            // El enlace apunta a un fichero que ya no está: se dice y se cae a
            // la de Catastro. Callarlo sería generar el .cex con otra imagen.
            salida.avisos.push(
                `${def.etiqueta}: la que habías puesto ya no está en Drive `
                + `(${e.message}). El .cex sale con la de Catastro — vuelve a subirla.`);
        }
    }
    return salida;
}

//: La cartografía ya pedida, por rectángulo. Al otro lado está el mismo WMS de
//: Catastro del que depende el buscador: encender y apagar el fondo del plano no
//: puede ser una petición cada vez.
const _carto = new Map();

/**
 * La cartografía del Catastro DEBAJO del plano.
 *
 * El motor dice en qué rectángulo del mundo dibujó (`georef`), y al WMS se le
 * pide ese mismo: la imagen encaja con el plano píxel a píxel, sin ajustar nada
 * a ojo. Es lo que convierte «esta pared da al vecino, me fío de Catastro» en
 * «esta pared da al vecino, lo estoy viendo».
 */
async function cartografia(georef) {
    const bbox = (georef?.bbox || []).map(Number);
    if (bbox.length !== 4 || !bbox.every(Number.isFinite)) {
        throw Object.assign(new Error('Falta el rectángulo del plano.'), { status: 400 });
    }
    // Un rectángulo desmesurado no es el plano de una casa: es una petición que
    // le cuesta al WMS y no sirve para nada.
    const anchoM = bbox[2] - bbox[0], altoM = bbox[3] - bbox[1];
    if (!(anchoM > 0 && altoM > 0) || anchoM > 2000 || altoM > 2000) {
        throw Object.assign(new Error('El rectángulo del plano no es razonable.'),
                            { status: 400 });
    }
    const clave = `${georef.crs || 'EPSG:25830'}|${bbox.join(',')}`;
    if (_carto.has(clave)) return _carto.get(clave);

    if (catastroMonitor.shouldSkipRequest()) {
        // Sin cachear: es pasajero.
        return { aviso: 'Catastro está limitando peticiones ahora mismo: el plano se '
                      + 'queda sin la cartografía de fondo. Inténtalo más tarde.' };
    }
    try {
        const img = await catastroService.getWmsImage(bbox, { crs: georef.crs });
        const salida = { imagen: img.data.toString('base64'),
                         tipo: img.contentType, ancho: img.ancho, alto: img.alto };
        _carto.set(clave, salida);
        return salida;
    } catch (e) {
        console.warn('[ceeEnvolventeCex] cartografía:', e.message);
        return { aviso: `No se ha podido traer la cartografía del Catastro: ${e.message}` };
    }
}

/**
 * Sustituir una de las dos imágenes.
 *
 * Va a la MISMA carpeta que el `.cex` (`1. CEE / CEE INICIAL`), que es la que ya
 * se comparte con el certificador: una imagen del certificado que viva fuera del
 * expediente no la encuentra nadie cuando haya que comprobarla.
 */
async function sustituirImagen(ctx, cual, fichero) {
    const def = IMAGENES[cual];
    if (!def) throw Object.assign(new Error(`No sé qué imagen es «${cual}».`), { status: 400 });
    if (!fichero?.buffer?.length) {
        throw Object.assign(new Error('El fichero viene vacío.'), { status: 400 });
    }
    const tipo = String(fichero.mimetype || '');
    if (!tipo.startsWith('image/')) {
        throw Object.assign(new Error('Solo una imagen: el .cex no admite otra cosa.'),
                            { status: 400 });
    }

    //: ⚠ Aquí se le pasaba el EXPEDIENTE a `ensureCeeSectionFolder`, que espera
    //: el id de la carpeta de Drive: la imagen acababa en cualquier sitio o no
    //: se subía. Va por `carpetaFase`, que además resuelve la del CEE directo.
    const { id: carpeta } = await carpetaFase(ctx, 'inicial');
    if (!carpeta) {
        throw Object.assign(new Error('El expediente no tiene carpeta de CEE en Drive.'),
                            { status: 502 });
    }
    const ext = (tipo.split('/')[1] || 'jpg').replace('jpeg', 'jpg');
    const nombre = `${ctx.expediente.numero_expediente} - ${def.fichero}.${ext}`;
    // La anterior se ARCHIVA en OLD, no se tira: puede estar ya dentro de un
    // `.cex` entregado, y entonces es la prueba de lo que se certificó.
    try {
        // ⚠ Devuelve el ID, no un objeto.
        const previo = await driveService.findFileByName(carpeta, nombre);
        if (previo) await driveService.archiveExistingToOld(carpeta, previo, nombre);
    } catch (e) {
        console.warn('[ceeEnvolventeCex] archivar imagen anterior:', e.message);
    }
    const subido = await driveService.saveFileToFolder(
        carpeta, nombre, tipo, fichero.buffer, { throwOnError: true });

    const puestas = { ...(ctx.expediente.cee?.[CAMPO_IMAGENES] || {}) };
    puestas[cual] = {
        drive_id: subido.id, link: subido.webViewLink || null, nombre,
        subida_at: new Date().toISOString(),
    };
    await escribirImagenes(ctx.expediente, puestas);
    return puestas[cual];
}

/** Volver a la de Catastro. El fichero se queda en Drive: no se tira nada. */
async function quitarImagen(ctx, cual) {
    if (!IMAGENES[cual]) {
        throw Object.assign(new Error(`No sé qué imagen es «${cual}».`), { status: 400 });
    }
    const puestas = { ...(ctx.expediente.cee?.[CAMPO_IMAGENES] || {}) };
    delete puestas[cual];
    await escribirImagenes(ctx.expediente, puestas);
    return true;
}

async function escribirImagenes(expediente, puestas) {
    await setCeeField(expediente, CAMPO_IMAGENES, puestas);
}

/**
 * Lo que el certificador DECLARA del edificio y Catastro no dice: cuántas
 * plantas de SEMISÓTANO dibuja como sobre rasante (pueblos en ladera) y qué
 * unidades de OTRA parcela son de la vivienda (la planta baja de un edificio
 * colindante con viviendas ajenas encima). Viven en los ajustes del trabajo
 * (`ajustes.semisotano`, `ajustes.anexos`) y se mandan al motor desde el
 * SERVIDOR, como las construcciones: cambian qué planta es cada una y, con
 * ello, la superficie del certificado.
 */
function declaracionesEdificio(ajustes) {
    const a = ajustes || {};
    const n = Math.round(Number(a.semisotano) || 0);
    const semisotano = n > 0 ? Math.min(n, 3) : 0;
    const anexos = (Array.isArray(a.anexos) ? a.anexos : [])
        .map(x => (typeof x === 'string' ? { referencia_catastral: x } : x))
        .filter(x => x && /^[0-9A-Z]{20}$/.test(String(x.referencia_catastral || '').toUpperCase()))
        .slice(0, 6)
        .map(x => ({
            referencia_catastral: String(x.referencia_catastral).toUpperCase(),
            habitable: x.habitable !== false,
            ...(Array.isArray(x.partes) && x.partes.length
                ? { partes: x.partes.filter(p => typeof p === 'string').slice(0, 20) } : {}),
        }));
    //: Lo que el PROYECTO construye y Catastro aún no dibuja (la planta alta de
    //: una reforma): `{ poligono: [[x, y]…] (EPSG:25830), plantas }`.
    const volumenes = (Array.isArray(a.volumenes_proyecto) ? a.volumenes_proyecto : [])
        .filter(v => v && Array.isArray(v.poligono) && v.poligono.length >= 3)
        .slice(0, 4)
        .map(v => ({
            poligono: v.poligono.slice(0, 100)
                .filter(p => Array.isArray(p) && p.length >= 2 && p.every(n => Number.isFinite(Number(n))))
                .map(([x, y]) => [Number(x), Number(y)]),
            plantas: Math.max(1, Math.min(4, Math.round(Number(v.plantas) || 1))),
        }))
        .filter(v => v.poligono.length >= 3);
    return { semisotano, anexos, volumenes };
}

// ─── La RECETA del `.cex` y su SELLO (2026-10-15) ────────────────────────────
//
// REGLA — el trabajo guardado (`cee.envolvente`) es la RECETA del `.cex`, y el
// `.cex` sale SIEMPRE de ella: la ventana y la skill escriben el mismo fichero.
// Lo que antes vivía solo en el plan de la skill o en la pantalla —qué medidas,
// la aerotermia de la simulación, las placas de la 2.ª medida, quién firma, las
// fechas, las medidas libres— va en `ajustes`. Medido en 26RES060_217: la skill
// dejó en Drive dos medidas (aerotermia y aerotermia + 6 kWp) y la ventana no
// enseñaba ninguna; regenerar desde ella lo habría dejado sin medidas.
//
// REGLA — el SELLO dice qué lleva el `.cex` de Drive (`cee.cex_sello[fase]`):
// la huella de la receta con la que salió, su md5, quién y cuándo, las medidas
// y, si lo calificó CE3X en el PC, su calificación. Con él la ventana sabe si
// el fichero está AL DÍA, si se ha TOCADO a mano en CE3X (el md5 de Drive ya no
// es el suyo) y si está POR CALIFICAR en el PC (lo escribió el servidor, que
// no tiene CE3X: sin XML ni PDF, sin el recorte mes a mes del autoconsumo y con
// el consumo de la 2.ª medida de la última vez). Esa es la COLA del PC
// (`cee_inicial.js calificar --cola`).

const crypto = require('crypto');
const MOTOR = process.env.CEE_ENGINE_URL || 'http://cee-engine:8080';
const CAMPO_SELLO = 'cex_sello';

/** El técnico de la receta (`ajustes.tecnico_cex`) y las fechas del informe (`ajustes.fechas_informe`). */
async function conLaReceta(ctx, ajustes, fase = 'inicial') {
    let c = ctx;
    const tec = ajustes?.tecnico_cex;
    //: Un técnico DE VERDAD asignado en la barra manda: es quien firma. El de la
    //: receta solo entra si no hay ninguno o es el AGENTE IA, que no firma.
    //: En la obra de un certificador externo NUNCA: firma él (su cuenta), y un
    //: técnico de BROKERGY en su `.cex` sería firmar por otro.
    if (tec && !esExt(c.expediente) && (!c.certificador || c.certificador.es_agente_ia)) {
        const cert = await leerCertificador(String(tec)).catch(() => null);
        if (cert) c = { ...c, certificador: cert };
    }
    const f = ajustes?.fechas_informe;
    if (f && fase === 'inicial' && (f.emision || f.visita)) {
        //: Las del expediente mandan; la receta solo rellena las que faltan.
        const cee0 = c.expediente?.cee || {};
        c = { ...c, expediente: { ...c.expediente, cee: {
            ...cee0,
            fecha_firma_cee_inicial: cee0.fecha_firma_cee_inicial || f.emision || null,
            fecha_visita_cee_inicial: cee0.fecha_visita_cee_inicial || f.visita || null,
        } } };
    }
    return c;
}

/** JSON con las claves ORDENADAS: la misma ficha da siempre el mismo texto. */
function estable(v) {
    if (Array.isArray(v)) return `[${v.map(estable).join(',')}]`;
    if (v && typeof v === 'object') {
        return `{${Object.keys(v).sort().filter(k => v[k] !== undefined)
            .map(k => `${JSON.stringify(k)}:${estable(v[k])}`).join(',')}}`;
    }
    return JSON.stringify(v === undefined ? null : v);
}

/**
 * La HUELLA de lo que el motor recibe, sin las dos imágenes del Catastro (la
 * previsualización no las pide). Misma receta + mismo expediente = misma huella.
 */
function huellaFicha(ficha) {
    if (!ficha) return null;
    const g = { ...(ficha.generales || {}) };
    delete g.foto_edificio; delete g.plano_situacion;
    return crypto.createHash('sha1').update(estable({ ...ficha, generales: g })).digest('hex').slice(0, 16);
}

const md5 = (buf) => crypto.createHash('md5').update(buf).digest('hex');

/**
 * Las MEDIDAS LIBRES de la receta (`ajustes.medidas_libres`), las que no están
 * en el catálogo de la ventana: con los MISMOS escritores que «Poner la medida»
 * (`/cex/medida`). Las usan la ventana y la skill.
 */
async function ponerMedidasLibres(fichero, medidas, envolvente = {}) {
    if (!Array.isArray(medidas) || !medidas.length) return { fichero, avisos: [] };
    const fd = new FormData();
    fd.append('fichero', new Blob([fichero]), 'x.cex');
    fd.append('datos', JSON.stringify({ medidas, envolvente: envolvente || {} }));
    const r = await fetch(`${MOTOR}/cex/medida`, { method: 'POST', body: fd, signal: AbortSignal.timeout(180_000) });
    if (!r.ok) {
        const f = await r.json().catch(() => ({}));
        throw new Error(`El motor no ha puesto la medida libre: ${f.detail || r.status}`);
    }
    let avisos = [];
    try { avisos = JSON.parse(r.headers.get('X-Cee-Avisos') || '[]'); } catch { /* sin avisos */ }
    return { fichero: Buffer.from(await r.arrayBuffer()), avisos };
}

/** El sello guardado (`{ inicial, final }`), leído de la BD, nunca de una copia. */
async function leerSello(ctx) {
    const e = ctx.expediente;
    const m = ORIGENES[negocioDe(e)];
    const { data } = await supabase.from(m.tabla)
        .select(`s:${m.rutaCee}->${CAMPO_SELLO}`).eq('id', e.id).maybeSingle();
    return data?.s || {};
}

/**
 * Sella el `.cex` de una fase recién guardado en Drive.
 * `datos`: { huella, bytes, driveId, nombre, por ('ventana'|'skill'|'pc'), autor,
 *            medidas, calificacion, por_calificar, motivo }
 */
async function sellar(ctx, fase, datos = {}) {
    faseDe(fase);
    const previo = await leerSello(ctx).catch(() => ({}));
    const sello = {
        huella: datos.huella || null,
        md5: datos.bytes ? md5(datos.bytes) : null,
        drive_id: datos.driveId || null,
        nombre: datos.nombre || null,
        por: datos.por || null,
        autor: datos.autor || null,
        at: new Date().toISOString(),
        //: Lo que lleva, para enseñarlo sin abrir el fichero.
        medidas: (datos.medidas || []).map(m => ({
            id: m.id || null, nombre: m.nombre || null,
            inversion: Number(m.inversion) || null,
            kwp: (m.instalaciones || []).find(x => x?.potencia_pico_kwp)?.potencia_pico_kwp || null,
            kwh: (m.instalaciones || []).find(x => x?.slot === 'renovable')?.generacion_electrica_kwh || null,
        })),
        calificacion: datos.calificacion || null,
        por_calificar: !!datos.por_calificar,
        ...(datos.motivo ? { motivo: datos.motivo } : {}),
    };
    //: La VERSIÓN y la FOTO compacta de lo que lleva (`logic/versionesCex.js`).
    //: El PC califica la MISMA versión: hereda número y foto del sello anterior.
    const antes = previo?.[fase] || null;
    const nVersion = datos.version?.n || (sello.por === 'pc' ? antes?.version : null) || null;
    const foto = datos.foto || (sello.por === 'pc' && antes?.drive_id ? antes.foto : null) || null;
    if (nVersion) sello.version = nVersion;
    if (foto) sello.foto = foto;
    await setCeeField(ctx.expediente, CAMPO_SELLO, { ...(previo || {}), [fase]: sello });

    //: Lo que cambia respecto a la versión anterior, en la lista y en el .txt.
    //: Un fallo aquí se DICE, nunca tumba el sello (el `.cex` ya está escrito).
    let version = null;
    if (datos.version?.n) {
        version = { n: datos.version.n, anterior_n: datos.version.anterior?.n || null, cambios: null };
        try {
            const V = await loadVersiones();
            //: La foto de la versión ANTERIOR, no la del último sello: entre medias
            //: puede haberse escrito un final sin sellar (copiando el inicial).
            const fotoAntes = await fotoDeVersion(ctx, fase, datos.version.anterior?.n, { sello: antes })
                .catch(() => null);
            const comp = foto && fotoAntes ? V.cambiosEntre(fotoAntes, foto) : null;
            version.cambios = comp ? comp.lineas : null;
            const todas = await leerVersiones(ctx);
            const lista = Array.isArray(todas[fase]) ? [...todas[fase]] : [];
            const i = lista.findIndex(x => x?.n === datos.version.n);
            const extra = {
                huella: sello.huella, md5: sello.md5, quien: datos.quien || null,
                quien_tipo: datos.quien_tipo || sello.por || null,
                cambios: version.cambios,
            };
            if (i >= 0) lista[i] = { ...lista[i], ...extra };
            else lista.push({ n: datos.version.n, at: sello.at, nombre: sello.nombre, drive_id_vigente: sello.drive_id, ...extra });
            const recortada = V.recortarVersiones(lista, V.VERSIONES_MAX);
            await setCeeField(ctx.expediente, CAMPO_VERSIONES, { ...todas, [fase]: recortada });
            if (datos.version.carpeta_id) {
                await escribirHistorial(ctx, datos.version.carpeta_id, fase, recortada,
                                        datos.version.previas_sin_detalle || 0);
            }
        } catch (e) {
            version.aviso = `El historial de versiones no se ha podido completar (${e.message}).`;
        }
    }
    const conVersion = (s) => (version ? { ...s, version_info: version } : s);
    //: En una obra de la app, OTRA receta anula el visto bueno de BROKERGY
    //: (certapp/vistoBueno.js). La del PC no: califica la misma.
    if (esExt(ctx.expediente) && fase === 'inicial' && sello.por !== 'pc') {
        const motivo = version
            ? `El certificado se ha vuelto a generar con otros datos (versión ${version.n})` : undefined;
        const anulado = await require('./certapp/vistoBueno').anularSiOtraReceta(
            ctx.expediente.id, sello.huella, motivo ? { motivo } : undefined);
        if (anulado) return conVersion({ ...sello, visto_bueno_anulado: true });
    }
    return conVersion(sello);
}

/**
 * El estado del `.cex` de una fase frente a su sello: `tocado` si el fichero de
 * Drive ya no es el que se selló (se guardó en CE3X, o lo subió otra persona),
 * `falta` si ya no está. Una sola consulta a Drive; se pide al abrir la ventana
 * y al generar, no en cada previsualización.
 */
async function estadoDelCex(ctx, fase = 'inicial') {
    const todos = await leerSello(ctx).catch(() => ({}));
    const sello = todos?.[fase] || null;
    //: El historial de versiones de la fase (la ruta le quita a quien no es
    //: ADMIN los ids de Drive, y a un externo los nombres del equipo).
    const versiones = ((await leerVersiones(ctx).catch(() => ({})))?.[fase]) || [];
    if (!sello) return { sello: null, versiones };
    let tocado = false;
    let falta = false;
    try {
        const carpeta = await carpetaFase(ctx, fase);
        const id = carpeta?.id ? await driveService.findFileByName(carpeta.id, nombreDelCex(ctx.expediente, fase)) : null;
        if (!id) falta = true;
        else if (sello.md5) {
            const meta = await driveService.getFileMetadata(id, 'id, md5Checksum, modifiedTime');
            tocado = !!meta?.md5Checksum && meta.md5Checksum !== sello.md5;
        }
    } catch { /* sin Drive no se afirma nada */ }
    return { sello, tocado, falta, versiones };
}

/** La COLA del PC: lo que la ventana dejó por calificar con CE3X. */
async function porCalificar() {
    const out = [];
    //: Solo escalares por JSON path (regla 22): nunca `cee` entero. Los orígenes
    //: con `cee` propio (todos menos la oportunidad, que va abajo), por el mapa.
    for (const origen of ['cae', 'cee', 'ext']) {
        const m = ORIGENES[origen];
        const { data, error } = await supabase.from(m.tabla)
            .select(`id, ${m.clave}, s:cee->${CAMPO_SELLO}`)
            .or(`cee->${CAMPO_SELLO}->inicial->>por_calificar.eq.true,cee->${CAMPO_SELLO}->final->>por_calificar.eq.true`);
        //: La tabla de la app de certificadores llega con su SQL aparte: si aún
        //: no está, la cola de los demás sigue (y se dice), no se cae entera.
        if (error && noExisteEnBd(error)) {
            console.warn(`[cee-envolvente] porCalificar: ${m.tabla} aún no existe, se salta.`);
            continue;
        }
        if (error) throw new Error(error.message);
        for (const r of data || []) {
            for (const fase of ['inicial', 'final']) {
                if (r.s?.[fase]?.por_calificar) out.push({ origen, clave: r[m.clave], fase, sello: r.s[fase] });
            }
        }
    }
    //: Y una OPORTUNIDAD aún sin aceptar (solo tiene inicial).
    const { data: ops, error: eOp } = await supabase.from('oportunidades')
        .select('id_oportunidad, s:datos_calculo->envolvente_cee->cex_sello')
        .eq('datos_calculo->envolvente_cee->cex_sello->inicial->>por_calificar', 'true');
    if (eOp) throw new Error(eOp.message);
    for (const r of ops || []) out.push({ origen: 'op', clave: r.id_oportunidad, fase: 'inicial', sello: r.s.inicial });
    return out;
}

module.exports = {
    conLaReceta,
    huellaFicha,
    ponerMedidasLibres,
    leerSello,
    sellar,
    estadoDelCex,
    porCalificar,
    CAMPO_SELLO,
    CAMPO_VERSIONES,
    HISTORIAL_TXT,
    leerVersiones,
    loadVersiones,
    escribirHistorial,
    declaracionesEdificio,
    leerCertificador,
    pvgisParaAutoconsumo,
    esCeeDirecto,
    esOportunidad,
    esExt,
    rcDe,
    ORIGENES,
    negocioDe,
    origenNorm,
    tablaDe,
    expedienteStub,
    noExisteEnBd,
    datosOportunidad,
    setCeeField,
    setDocField,
    carpetaFase,
    guardarCalificadoEnDrive,
    guardarDocsCatastro,
    NOMBRES_CATASTRO,
    sufijoCex,
    imagenesDelCex,
    sustituirImagen,
    quitarImagen,
    IMAGENES,
    CAMPO_TRABAJO,
    FASES,
    faseDe,
    leerTrabajo,
    guardarTrabajo,
    construccionesElegidas,
    guardarConstrucciones,
    guardarCliente,
    guardarTecnico,
    cartografia,
    SUFIJO_REVISAR,
    loadFichaCe3x,
    loadMedidasAislamiento,
    cargarExpediente,
    modelosDeAerotermia,
    componerFicha,
    nombreDelCex,
    leerCexDeFase,
    guardarEnDrive,
};
