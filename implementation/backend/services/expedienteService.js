const path = require('path');
const { pathToFileURL } = require('url');
const supabase = require('./supabaseClient');
const { anadirAlHistorial } = require('../utils/historialExpediente');
const { getCoordinatesByRC } = require('./catastroService');
const driveService = require('./driveService');
const { syncExpedienteFolder } = require('./expedienteFolderSync');
const { ALLOWED_PROVINCES } = require('../data/allowedProvinces');
const { FICHAS, correlativoInicial, detectPrograma, esHibridacion, serieNumeracion, serieBase, oportunidadViaFm, correlativoEnContador, numeroEnOtraVia, esNumeroFm, admiteViaFm, fichaFromNumero } = require('../utils/fichas');

/**
 * Siguiente número de una SERIE (`26RES060`, `26RES060FM`, `26RES080`…): el mayor
 * entre `correlativo` y el sufijo del número, de las filas QUE SON de esa serie.
 *
 * NO se confía en ORDER BY correlativo DESC: en Postgres los NULL van primero y un
 * único registro con correlativo NULL reiniciaba el contador a 1 (bug 26RESxxx_1).
 * La vía FM COMPARTE el contador de su ficha (Fran, 09/11/2026): para 'RES060FM' se
 * cuentan 26RES060_N y 26RES060FM_N, y el número sale con su «FM». El `LIKE
 * '26RES060%'` casa más cosas (`_` es un comodín), así que se filtra con
 * `correlativoEnContador` (regex exacta) antes de tomar el máximo.
 */
async function siguienteNumeroDeSerie(serie, anio2 = new Date().getFullYear().toString().slice(-2)) {
    const base = serieBase(serie);
    const prefijo = `${anio2}${serie}`;
    const { data: rows, error } = await supabase
        .from('expedientes')
        .select('numero_expediente, correlativo')
        .like('numero_expediente', `${anio2}${base}%`);
    if (error) throw new Error(`No se pudo calcular el correlativo de ${prefijo}: ${error.message}`);
    let maxNum = 0;
    let deLaSerie = 0;
    for (const r of (rows || [])) {
        const suffix = correlativoEnContador(r.numero_expediente, prefijo);
        if (suffix == null) continue; // otra serie (26RES060FC_ dentro de 26RES060%)
        deLaSerie++;
        const corr = Number.isInteger(r.correlativo) ? r.correlativo : 0;
        maxNum = Math.max(maxNum, corr, suffix);
    }
    // Correlativo inicial por ficha (RES080 arranca en 36, TER100 en 3 por los
    // expedientes heredados del sistema anterior). La FM, el de su ficha.
    const correlativo = Math.max(maxNum + 1, correlativoInicial(base));
    console.log(`[ExpedienteService] Serie ${prefijo}: máximo ${maxNum} (sobre ${deLaSerie} de ${rows?.length || 0} filas) → ${prefijo}_${correlativo}`);
    return { numero: `${prefijo}_${correlativo}`, correlativo };
}
const { fotosSinBase64 } = require('../utils/normalization');

// ─── Import ESM diferido del módulo puro del frontend ────────────────────────
// La forma canónica del autoconsumo fotovoltaico (y su normalización) es fuente
// única del frontend: aquí solo se vuelca lo que ya contestó el cliente en la
// captación. Mismo patrón que cifoService con cifoDoc.js.
let _fvPromise = null;
function loadFotovoltaica() {
    if (!_fvPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/fotovoltaica.js')).href;
        _fvPromise = import(url);
    }
    return _fvPromise;
}

// Lo que el cliente confirmó de su vivienda al aceptar (emisores y placas).
let _confPromise = null;
function loadConfirmacion() {
    if (!_confPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/confirmacionCliente.js')).href;
        _confPromise = import(url);
    }
    return _confPromise;
}

// ¿La instalación está en el domicilio del cliente? (logic/direccionInstalacion.js)
let _dirPromise = null;
function loadDireccionInstalacion() {
    if (!_dirPromise) {
        const url = pathToFileURL(path.join(__dirname, '../../frontend/src/features/expedientes/logic/direccionInstalacion.js')).href;
        _dirPromise = import(url);
    }
    return _dirPromise;
}

// Mapa inverso "nombre de provincia normalizado" -> código (para migración desde XML).
// El CEE trae la provincia como texto ("CIUDAD REAL"); la app espera el CÓDIGO de
// provincia en datos_calculo.inputs.provincia (lo usan getCCAA y los cálculos).
const _normProv = (s) => String(s || '').toUpperCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();
const PROVINCE_NAME_TO_CODE = (() => {
    const map = {};
    for (const [code, info] of Object.entries(ALLOWED_PROVINCES)) {
        if (info && info.provincia) map[_normProv(info.provincia)] = code;
    }
    return map;
})();

// Resuelve el código de provincia (2 dígitos) desde la identificación del XML:
// 1) por nombre de provincia; 2) por CP embebido en la dirección.
function resolveProvinceCode(ident) {
    if (!ident) return null;
    const byName = PROVINCE_NAME_TO_CODE[_normProv(ident.provincia)];
    if (byName) return byName;
    const cpMatch = String(ident.direccion || '').match(/\b(\d{5})\b/);
    if (cpMatch) {
        const cpCode = cpMatch[1].substring(0, 2);
        if (ALLOWED_PROVINCES[cpCode]) return cpCode;
    }
    return null;
}

/**
 * Lo que el BONO SOCIAL declarado al aceptar siembra en `documentacion` del
 * expediente NUEVO (ver el comentario en `createExpediente`). Puro salvo el
 * import ESM; lo prueba scripts/test_confirmacion_cliente.mjs.
 * @param {object|null} confirmacionCliente  `datos_calculo.confirmacion_cliente`
 * @param {string} programa                 RES060 · RES080 · RES093 · TER…
 * @returns {Promise<{ subvenciones?: object, via_fm?: object }>}
 */
async function semillaBonoSocial(confirmacionCliente, programa, { vulnerableOp = null } = {}) {
    // `vulnerableOp`: el conmutador «Consumidor vulnerable» de la calculadora
    // (`inputs.vulnerable`, 09/11/2026). Un Sí del equipo siembra el × 1,5 aunque el
    // cliente no declarase nada; un No explícito (p. ej., la renta no llega) manda
    // sobre lo declarado. Sin tocar (null), lo declarado, como antes.
    const op = vulnerableOp === true || vulnerableOp === 'true' ? true
        : vulnerableOp === false || vulnerableOp === 'false' ? false : null;
    if (!confirmacionCliente?.bono_social && op !== true) return {};
    const { bonoSocialParaSubvenciones, vulnerableFmDeBono, preguntaBonoSocial, PREGUNTA_BONO } = await loadConfirmacion();
    const pregunta = preguntaBonoSocial(programa);
    if (!pregunta) return {};
    const out = {};
    const bs = confirmacionCliente?.bono_social ? bonoSocialParaSubvenciones(confirmacionCliente.bono_social) : null;
    if (bs) out.subvenciones = { bono_social: bs };
    const v = pregunta === PREGUNTA_BONO.FM && confirmacionCliente?.bono_social ? vulnerableFmDeBono(confirmacionCliente.bono_social) : null;
    if (pregunta === PREGUNTA_BONO.FM && op !== false && (v?.vulnerable || op === true)) {
        out.via_fm = {
            ...require('../utils/viaFm').sanearDatosFm({ vulnerable: true, anexo_b_casilla: v?.anexo_b_casilla || null }),
            // Como el PUT: cuándo y quién. Aquí, la aceptación del cliente (o la oportunidad).
            at: new Date().toISOString(), por: v?.vulnerable ? 'aceptación del cliente' : 'oportunidad (marcado por el equipo)',
        };
    }
    return out;
}

/**
 * Crea un expediente automáticamente a partir de una oportunidad aceptada.
 * Esta lógica centraliza lo que antes se hacía manualmente en el panel de administracion.
 * 
 * @param {string} uuid_oportunidad - El ID (UUID) de la oportunidad en la tabla 'oportunidades'
 * @param {string} id_cliente - El ID del cliente vinculado
 */
async function createExpediente(uuid_oportunidad, id_cliente, manualNumber = null, overrides = {}) {
    try {
        console.log(`[ExpedienteService] Iniciando creación ${manualNumber ? 'MANUAL' : 'AUTOMÁTICA'} para OP UUID: ${uuid_oportunidad}`);

        // 1. Obtener la oportunidad y el cliente para los datos iniciales
        const [opResult, cliResult] = await Promise.all([
            supabase.from('oportunidades').select('*').eq('id', uuid_oportunidad).single(),
            supabase.from('clientes').select('*').eq('id_cliente', id_cliente).single()
        ]);

        const op = opResult.data;
        const cliente = cliResult.data;

        if (!op) throw new Error('Oportunidad no encontrada');
        if (!cliente) throw new Error('Cliente no encontrado');

        // 2. Verificar si ya existe un expediente
        const { data: existing } = await supabase
            .from('expedientes')
            .select('numero_expediente')
            .eq('oportunidad_id', uuid_oportunidad)
            .maybeSingle();

        if (existing) {
            console.log(`[ExpedienteService] El expediente ya existe: ${existing.numero_expediente}`);
            return existing;
        }

        // 3. Preparar datos base (UTM, Instalación, CEE)
        const opInputs = op.datos_calculo?.inputs || {};
        let utmX = '', utmY = '';
        if (op.ref_catastral) {
            try {
                const coords = await getCoordinatesByRC(op.ref_catastral);
                if (coords) { utmX = String(coords.x || ''); utmY = String(coords.y || ''); }
            } catch (e) { console.warn('[ExpedienteService] UTM lookup failed:', e.message); }
        }

        // ── Resolver aerotermia desde la oportunidad ────────────────────────
        // La calculadora guarda el ID de la BD (aerothermiaModel) o el literal
        // 'custom' con customBrandName/customModelName. La marca y el modelo
        // NO se guardan duplicados en inputs, así que el expediente los lee
        // desde la tabla `aerotermia` por ID.
        const resolveAerotermia = async (modelId, customBrand, customModel, scopFallback) => {
            // `modelo_sin_repetir`: el nodo nace sabiendo que su `modelo` puede traer ya
            // dentro la referencia de la ud. exterior, y entonces la celda "Modelo" del
            // CIFO no la repite detrás (ver `refExtVisible` en aerotermiaUnits.js). Se
            // siembra en los expedientes NUEVOS y nunca se añade a los ya guardados:
            // sin la marca, su certificado sigue imprimiendo exactamente lo de siempre.
            const empty = { aerotermia_db_id: null, marca: '', modelo: '', numero_serie: '', scop: null, metodo_scop: 'ficha', modelo_sin_repetir: true };
            if (modelId === null || modelId === undefined || modelId === '') return empty;

            // Caso custom: marca y modelo introducidos a mano en la calculadora
            if (String(modelId).toLowerCase() === 'custom') {
                return {
                    aerotermia_db_id: null,
                    marca: customBrand || '',
                    modelo: customModel || '',
                    numero_serie: '',
                    scop: scopFallback != null && scopFallback !== '' ? Number(scopFallback) : null,
                    metodo_scop: 'ficha',
                    modelo_sin_repetir: true
                };
            }

            // Caso BD: lookup por id numérico en `aerotermia`
            const numericId = Number(modelId);
            if (!Number.isFinite(numericId)) return empty;
            try {
                const { data: aero } = await supabase
                    .from('aerotermia')
                    .select('id, marca, modelo_comercial, modelo_conjunto, modelo_ud_exterior, eprel, url_keymark, ficha_tecnica')
                    .eq('id', numericId)
                    .maybeSingle();
                if (!aero) {
                    console.warn(`[ExpedienteService] aerotermia id=${numericId} no encontrada en BD`);
                    return { ...empty, scop: scopFallback != null && scopFallback !== '' ? Number(scopFallback) : null };
                }
                return {
                    aerotermia_db_id: aero.id,
                    marca: aero.marca || '',
                    modelo: aero.modelo_comercial || aero.modelo_conjunto || aero.modelo_ud_exterior || '',
                    modelo_sin_repetir: true,
                    numero_serie: '',
                    scop: scopFallback != null && scopFallback !== '' ? Number(scopFallback) : null,
                    metodo_scop: 'ficha',
                    // Enlaces del catálogo → snapshot del expediente. El certificado CIFO
                    // (RES060/RES080) los lee de aquí, no del catálogo, así que deben
                    // viajar con el expediente desde su creación.
                    url_eprel: aero.eprel || null,
                    url_keymark: aero.url_keymark || null,
                    url_ficha: aero.ficha_tecnica || null
                };
            } catch (e) {
                console.warn(`[ExpedienteService] Lookup aerotermia id=${numericId} falló: ${e.message}`);
                return { ...empty, scop: scopFallback != null && scopFallback !== '' ? Number(scopFallback) : null };
            }
        };

        const cambioAcs = opInputs.changeAcs === true;

        // Programa/ficha del expediente (RES060 · RES080 · RES093 · TER100 · TER173).
        // El expediente aún no tiene número, así que se deduce de la oportunidad. Se
        // resuelve AQUÍ y no más abajo porque la instalación ya lo necesita para
        // sembrar la hibridación.
        const programa = detectPrograma({}, op);

        const aerotermiaCal = await resolveAerotermia(
            opInputs.aerothermiaModel,
            opInputs.customBrandName,
            opInputs.customModelName,
            opInputs.scopHeating
        );

        // Si el usuario marcó "Incluir ACS" en la calculadora, el bloque ACS es
        // independiente (puede tener su propio modelo, marca y SCOP). Si no, se
        // copia el bloque de calefacción tal cual.
        const aerotermiaAcs = cambioAcs
            ? await resolveAerotermia(
                opInputs.aerothermiaModelAcs,
                opInputs.customBrandAcsName,
                opInputs.customModelAcsName,
                opInputs.scopAcs
            )
            : { ...aerotermiaCal };

        // ── Clima del SCOP elegido en una HIBRIDACIÓN ───────────────────────
        // Si la simulación se hizo con el clima MEDIO (botón «Clima del SCOP»), el
        // expediente nace igual: los SCOP ya vienen del medio, y se sella la
        // temporada en las dos máquinas para que el C_b, el CIFO y el resto de
        // documentos digan «medio» — nunca una en cálido y la otra en medio.
        // Mismo criterio que `climaScopForzado` (calculation.js).
        const climaMedio = opInputs.hibridacion === true
            && String(opInputs.scopClima || '').toLowerCase() === 'medio';
        if (climaMedio) {
            aerotermiaCal.scop_temporada = 'medio';
            aerotermiaAcs.scop_temporada = 'medio';
        }

        // ── Autoconsumo fotovoltaico ya existente ────────────────────────────
        // Lo contestó el cliente en la captación y desde aquí acompaña al
        // expediente: el CEE tiene que declarar la generación que hay en la
        // vivienda, y quien dijo "todavía no, pero me interesa" es el candidato
        // de la venta cruzada del momento del pago. Manda `inputs.fotovoltaica`
        // (que es donde puede haberlo corregido el técnico en la calculadora) y
        // se cae al funnel en bruto para las oportunidades anteriores a él.
        let fotovoltaica;
        try {
            const { normalizarFotovoltaica, fotovoltaicaDesdeFunnel } = await loadFotovoltaica();
            fotovoltaica = opInputs.fotovoltaica
                ? normalizarFotovoltaica(opInputs.fotovoltaica)
                : fotovoltaicaDesdeFunnel(op.datos_calculo?.landing_funnel);
        } catch (e) {
            console.warn('[ExpedienteService] fotovoltaica:', e.message);
            fotovoltaica = { estado: null, potencia_kwp: null, potencia_desconocida: false };
        }

        // ── Lo que el CLIENTE confirmó al aceptar ────────────────────────────
        // Muchas simulaciones las rellenamos nosotros y SUPONEN (radiadores, sin
        // placas); al aceptar se le pregunta al cliente. Las PLACAS mandan sobre
        // lo supuesto —no mueven ninguna cifra, solo qué declara el CEE—. El
        // EMISOR no se cambia aquí: mueve el SCOP y el ahorro, así que el
        // expediente conserva el de la simulación y el módulo de Instalación
        // AVISA de la diferencia con un botón para aplicarlo (lo decide una
        // persona). Ver logic/confirmacionCliente.js.
        const confirmacionCliente = op.datos_calculo?.confirmacion_cliente || null;
        if (confirmacionCliente?.fotovoltaica) {
            try {
                const { fotovoltaicaResuelta } = await loadConfirmacion();
                fotovoltaica = fotovoltaicaResuelta(confirmacionCliente.fotovoltaica, fotovoltaica);
            } catch (e) {
                console.warn('[ExpedienteService] confirmación del cliente:', e.message);
            }
        }

        // ── El BONO SOCIAL que declaró al aceptar (09/11/2026) ───────────────
        // Dos destinos, en el INSERT (fila nueva: no hay nada que pisar):
        //  · `documentacion.subvenciones.bono_social` — la declaración del Anexo I
        //    (y del Anexo A). Sin esto salía «Ninguno de los anteriores».
        //  · `documentacion.via_fm` con `vulnerable: true` y su casilla del Anexo B,
        //    solo en RES060/RES093 (las fichas con -S) y solo cuando lo declarado
        //    no deja duda (`vulnerableFmDeBono`: una familia numerosa con el bono
        //    de vulnerable se deja para comprobar la renta). Va por `sanearDatosFm`,
        //    la misma forma que escribe `PUT /:id/via-fm/datos`, que después es su
        //    único escritor (regla 200).
        // Lo dicho por el cliente se queda además en `instalacion.confirmacion_cliente`,
        // y la pestaña «Vía FM» lo enseña al lado de lo marcado.
        let semillaBono = {};
        try {
            semillaBono = await semillaBonoSocial(confirmacionCliente, programa, { vulnerableOp: opInputs.vulnerable ?? null });
            if (semillaBono.subvenciones || semillaBono.via_fm) {
                console.log(`[ExpedienteService] Bono social declarado al aceptar → Anexo I ${semillaBono.subvenciones ? semillaBono.subvenciones.bono_social.tipos.join(',') : '—'}${semillaBono.via_fm ? ` · vulnerable FM (Anexo B: ${semillaBono.via_fm.anexo_b_casilla})` : ''}`);
            }
        } catch (e) {
            console.warn('[ExpedienteService] bono social del cliente:', e.message);
        }

        // ── ¿Misma dirección que el cliente? ─────────────────────────────────
        // Con «Sí» los documentos siguen la ficha del cliente, así que solo se pone
        // cuando ES la misma vivienda. Si el cliente vive en OTRA calle, nace en «No»
        // con la dirección del Catastro (la de la obra). Sin calle en una de las dos,
        // «Sí»: no hay nada que comparar y se cae a la del Catastro igualmente.
        let direccionPropia = null;
        try {
            const { mismaVivienda } = await loadDireccionInstalacion();
            const dirObra = opInputs.direccion || op.datos_calculo?.direccion || op.datos_calculo?.address || '';
            const muniObra = opInputs.municipio || op.datos_calculo?.municipio || '';
            if (mismaVivienda({ direccion: cliente.direccion, municipio: cliente.municipio },
                              { direccion: dirObra, municipio: muniObra }) === false) {
                direccionPropia = { misma_direccion: false, direccion: dirObra, ...(muniObra ? { municipio: muniObra } : {}) };
            }
        } catch (e) {
            console.warn('[ExpedienteService] misma dirección:', e.message);
        }

        const instalacion = {
            misma_direccion: true,
            ...(direccionPropia || {}),
            ref_catastral: op.ref_catastral || '',
            coord_x: utmX,
            coord_y: utmY,
            tipo_emisor: opInputs.emitterType || 'suelo_radiante',
            caldera_antigua_cal: { marca: '', modelo: '', numero_serie: '', rendimiento_id: opInputs.boilerId || 'default' },
            misma_caldera_acs: true,
            caldera_antigua_acs: { marca: '', modelo: '', numero_serie: '', rendimiento_id: opInputs.boilerId || 'default' },
            aerotermia_cal: aerotermiaCal,
            // Alcance de la actuación sobre la CALEFACCIÓN. En RES060/RES093 siempre
            // es sí (la actuación ES el cambio de caldera de calefacción); en el
            // TERCIARIO (TER100/TER173) puede darse una actuación que solo alcance el
            // ACS o la piscina, y eso ya se declaró en la simulación: se hereda, o el
            // expediente recalcularía un ahorro distinto del que se le presupuestó.
            cambio_calefaccion: opInputs.changeHeating !== false,
            cambio_acs: cambioAcs,
            misma_aerotermia_acs: !cambioAcs,
            aerotermia_acs: aerotermiaAcs,
            // Calentamiento de agua de piscina (AE_CAP de las fichas del terciario).
            // Es el caso raro y nace desactivado, SALVO que la simulación ya lo
            // hubiera activado: entonces se hereda con su demanda y su SCOP_pwh, que
            // es lo que se usó para calcular el bono que se le prometió al cliente.
            // El equipo (marca/modelo/nº de serie) se rellena luego en el expediente.
            piscina: {
                activa: opInputs.piscinaActiva === true,
                demanda_kwh: parseFloat(opInputs.dcap) || null,
                scop: parseFloat(opInputs.scopPool) || null,
                equipo: { marca: '', modelo: '', numero_serie: '' }
            },
            // Placas solares YA instaladas en la vivienda (no las de esta obra).
            // `estado: null` = todavía no se ha preguntado; NO es lo mismo que 'no'.
            fotovoltaica,
            // Lo que dijo el cliente al aceptar, con lo que se había supuesto al
            // simular. El expediente lo lleva consigo (MCP, skills, CE3X) y no
            // depende de ir a buscarlo a la oportunidad.
            ...(confirmacionCliente ? { confirmacion_cliente: confirmacionCliente } : {}),
            // Aire acondicionado apuntado en la OPORTUNIDAD (`{ tiene, num }`). Lo que
            // diga el cliente en `confirmacion_cliente` manda; esto es lo que vale
            // mientras no ha contestado (`conAiresDeOportunidad`).
            ...(opInputs.aires && typeof opInputs.aires === 'object' ? { aires: opInputs.aires } : {}),
            // En las fichas de HIBRIDACIÓN (RES093 · TER173) la hibridación ES la
            // actuación, no una opción: se siembra activada aunque la oportunidad no
            // lo traiga en sus inputs. Un TER173 con esto en `false` calcularía su
            // ahorro con C_b = 1 —o sea, como si la caldera se hubiera retirado— y
            // esa cifra es MÁS ALTA que la real y acaba firmada.
            hibridacion: opInputs.hibridacion === true || esHibridacion(programa),
            potencia_bomba: opInputs.potenciaBomba != null && opInputs.potenciaBomba !== '' ? Number(opInputs.potenciaBomba) : 0,
            // Base del % de cobertura del Cb ('demanda' | 'caldera') y, si es por
            // caldera, su potencia nominal. Se heredan de la oportunidad.
            hibridacion_metodo: String(opInputs.hibridacionMetodo || '').toLowerCase() === 'caldera' ? 'caldera' : 'demanda',
            potencia_caldera: opInputs.potenciaCaldera != null && opInputs.potenciaCaldera !== '' ? Number(opInputs.potenciaCaldera) : 0,
            ...(climaMedio ? { scop_clima: 'medio' } : {}),
            instalador_id: op.prescriptor_id || null,
            // Fechas que el cliente indicó al aceptar la propuesta (las que le dio su
            // instalador). La de inicio fija el plazo del CEE inicial: debe estar
            // registrado antes de que la obra empiece. Editables luego en el expediente.
            fecha_prevista_inicio: op.datos_calculo?.fecha_prevista_inicio || null,
            fecha_prevista_fin: op.datos_calculo?.fecha_prevista_fin || null,
        };

        // ── Equipos leídos en la factura/presupuesto de la simulación ──────────
        // El nº de serie de la bomba de calor va al CIFO y al Anexo I, y hoy se teclea
        // a mano mirando la placa o la factura. Si el OCR ya lo leyó, se hereda —pero
        // SOLO para rellenar huecos: nunca pisa lo que trae el catálogo (marca/modelo
        // del modelo elegido en la calculadora, que es el dato bueno).
        try {
            const equipos = op.datos_calculo?.docs_ocr?.equipos || [];
            const aero = equipos.find(e => e.partida === 'AEROTERMIA' && e.numero_serie);
            const acs = equipos.find(e => e.partida === 'ACS' && e.numero_serie);
            if (aero) {
                if (!instalacion.aerotermia_cal.numero_serie) instalacion.aerotermia_cal.numero_serie = aero.numero_serie;
                if (!instalacion.aerotermia_cal.marca && aero.marca) instalacion.aerotermia_cal.marca = aero.marca;
                if (!instalacion.aerotermia_cal.modelo && aero.modelo) instalacion.aerotermia_cal.modelo = aero.modelo;
            }
            // El bloque de ACS solo es independiente si se cambia el ACS; si no, es una
            // copia del de calefacción y escribirle otro nº de serie lo desincronizaría.
            if (acs && cambioAcs && !instalacion.aerotermia_acs.numero_serie) {
                instalacion.aerotermia_acs.numero_serie = acs.numero_serie;
            }
            if (aero || (acs && cambioAcs)) {
                console.log('[ExpedienteService] Nº de serie heredado de la factura leída en la simulación.');
            }

            // ── …y de la PLACA leída en la calculadora ─────────────────────────
            // Si al simular se leyó la etiqueta del aparato («Leer la placa»), ese
            // nº de serie es incluso mejor que el de la factura: sale de la máquina
            // instalada, no de un papel. Mismo criterio que arriba —solo rellena
            // HUECOS— y el mismo destino: `numero_serie` es SIEMPRE el de la unidad
            // EXTERIOR, que es lo que imprimen el CIFO y el Anexo I.
            const placa = op.datos_calculo?.inputs?.placa_ocr;
            // Un nº de serie DUDOSO (las dos lecturas no coincidían) no se hereda:
            // se elige en el expediente con «Leer placas», mirando la foto.
            if (placa?.exterior?.numero_serie && !placa.exterior.serie_dudosa && !instalacion.aerotermia_cal.numero_serie) {
                instalacion.aerotermia_cal.numero_serie = placa.exterior.numero_serie;
                console.log('[ExpedienteService] Nº de serie de la ud. exterior heredado de la placa leída al simular.');
            }
            // El de la unidad INTERIOR se guarda como registro. Dónde acaba
            // imprimiéndose —si al nodo de ACS por ser un conjunto bibloc, o aquí—
            // lo decide el lector de placas del expediente con el alcance delante
            // (regla 27.e); esto solo evita perder un dato ya leído.
            if (placa?.interior?.numero_serie && !placa.interior.serie_dudosa && !instalacion.aerotermia_cal.numero_serie_ud_interior) {
                instalacion.aerotermia_cal.numero_serie_ud_interior = placa.interior.numero_serie;
            }
        } catch (e) {
            console.warn('[ExpedienteService] equipos desde docs_ocr:', e.message);
        }

        // ── …y la PLACA DE LA CALDERA leída al dar de alta la oportunidad ─────
        // La skill `alta-oportunidad` lee la etiqueta de la caldera que el
        // instalador mandó por WhatsApp (marca, modelo, nº de serie y POTENCIA, que
        // no está en ningún otro campo y sin ella la caldera no se escribe en el
        // .cex). Mismo criterio que la placa de la aerotermia: solo HUECOS, y un
        // nº de serie dudoso no se hereda — se elige en el expediente mirando la foto.
        try {
            const pc = op.datos_calculo?.inputs?.placa_caldera;
            if (pc && typeof pc === 'object') {
                const rellenar = (c) => {
                    if (!c) return;
                    if (pc.marca && !c.marca) c.marca = pc.marca;
                    if (pc.modelo && !c.modelo) c.modelo = pc.modelo;
                    if (pc.numero_serie && !pc.serie_dudosa && !c.numero_serie) c.numero_serie = pc.numero_serie;
                };
                rellenar(instalacion.caldera_antigua_cal);
                if (instalacion.misma_caldera_acs) rellenar(instalacion.caldera_antigua_acs);
                const kw = Number(pc.potencia_kw);
                if (kw > 0 && !(Number(instalacion.potencia_caldera_kw) > 0)) instalacion.potencia_caldera_kw = kw;
                if (kw > 0 && !(Number(instalacion.potencia_caldera) > 0)) instalacion.potencia_caldera = kw;
                console.log('[ExpedienteService] Caldera existente heredada de la placa leída al dar de alta la oportunidad.');
            }
        } catch (e) {
            console.warn('[ExpedienteService] placa de la caldera:', e.message);
        }

        console.log(`[ExpedienteService] Instalación pre-rellenada desde oportunidad → ` +
            `cal=${aerotermiaCal.marca}/${aerotermiaCal.modelo}/SCOP=${aerotermiaCal.scop} ` +
            `cambio_acs=${cambioAcs} ` +
            (cambioAcs ? `acs=${aerotermiaAcs.marca}/${aerotermiaAcs.modelo}/SCOP=${aerotermiaAcs.scop} ` : '') +
            `hibridacion=${instalacion.hibridacion} potencia=${instalacion.potencia_bomba} ` +
            `cb_base=${instalacion.hibridacion_metodo}${instalacion.hibridacion_metodo === 'caldera' ? `/${instalacion.potencia_caldera}kW` : ''}`);

        // ¿El CEE inicial es el que APORTÓ el cliente? (regla 256, utils/ceeAportado.js)
        // Sí → NO se encarga uno nuevo al certificador; queda para revisión interna, y al
        // cliente no se le piden las fotos ni el vídeo de la casa (son para hacerlo
        // nosotros), sino el registro, el XML y la etiqueta del suyo.
        // Desde el 26/10/2026 la aceptación ya no pregunta (`cee_decision` null): sin
        // decisión manda lo mismo que en el mensaje de la propuesta (CEE ajeno y la
        // simulación calculada con él). 'calcular_cee_nuevo' → el flujo de siempre.
        const ceeDecision = op.datos_calculo?.cee_decision || null;
        const clienteAportaCee = !!opInputs.cee_previo
            && require('../utils/ceeAportado').clienteAportaCee(op.datos_calculo);

        const cee = {
            // Todo expediente NACE con el certificador de la casa (Fran), salvo
            // que se diga otro (26/10/2026, `utils/certificadorCasa`). Tenerlo
            // puesto no es haberlo encargado: el subestado sigue PTE_ENVIO_CERT.
            certificador_id: require('../utils/certificadorCasa').certificadorCasaId(),
            tipo: opInputs.demandMode === 'real' ? 'xml' : 'aportado',
            is_reforma: programa === 'RES080',
            cee_inicial: opInputs.xmlDemandData || null,
            // CEE FINAL aportado por el cliente en la simulación (obra ya ejecutada).
            // Llega ya en forma de parseCeeXml porque la puerta de carga lo convierte
            // con `ceeToXmlShape` (ceeExtract.js) antes de guardarlo, así que el
            // expediente nace con los dos certificados puestos y el módulo CEE los
            // pinta igual que si se hubieran subido sus .xml a mano.
            cee_final: opInputs.xmlDemandDataFinal || null,
            demanda_calefaccion_manual: opInputs.demandaCalefaccionManual || null,
            cee_decision: ceeDecision || (clienteAportaCee ? 'usar_cee_aportado' : null),
            cliente_aporta_cee: clienteAportaCee,
            cee_previo_data: clienteAportaCee ? (opInputs.cee_previo || null) : null,
            cee_final_data: opInputs.cee_final || null,
            // Cómo se resolvió la demanda de ACS en la simulación ('xml' · 'cte' ·
            // 'manual'). Se hereda para que el expediente calcule la MISMA D_ACS: en
            // el terciario va por plaza o la da el proyecto, y sin esto el expediente
            // caería al CTE por habitaciones y daría otro ahorro que el prometido.
            // Fuente única de la derivación: logic/demandaAcs.js.
            // Desde el 19/10/2026 (criterio de los verificadores) todo expediente
            // NUEVO calcula la D_ACS con los LITROS/DÍA del certificado ('litros');
            // solo el kWh/año tecleado del terciario ('manual') se hereda tal cual.
            // Hasta que llegue el CEE inicial, `resolveDacs` enseña lo simulado.
            acs_method: opInputs.acsMethod === 'manual' ? 'manual' : 'litros',
            dacs_manual: parseFloat(opInputs.dacsManual) || undefined,
            num_rooms: parseInt(opInputs.numRooms, 10) || undefined,
        };

        // ── La ENVOLVENTE empezada en la oportunidad ─────────────────────────
        // Si se abrió la ventana CE3X desde la calculadora, lo señalado (la
        // entrada, los huecos, las fotos de cada cerramiento y las imágenes que
        // sustituyen a las de Catastro) está en `datos_calculo.envolvente_cee`,
        // con las MISMAS claves que `cee`. Se hereda para continuar donde se dejó:
        // los ficheros de Drive ya están en su sitio, porque la carpeta de la
        // oportunidad ES la del expediente (se mueve, no se copia).
        const envOp = op.datos_calculo?.envolvente_cee;
        if (envOp && typeof envOp === 'object') {
            for (const k of ['envolvente', 'envolvente_fotos', 'envolvente_imagenes']) {
                if (envOp[k] != null) cee[k] = envOp[k];
            }
        }

        // ── Facturas ya leídas en la simulación ────────────────────────────────
        // Si en la toma de datos se soltaron las facturas, `datos_calculo.docs_ocr`
        // trae ya el nº, la fecha, la base imponible y las partidas de cada una, y los
        // ficheros están en "5. FACTURAS" (los subió subirDocsPendientes al slot
        // DOC_FACTURAS). Aquí se casan las dos mitades para que el expediente nazca
        // con `documentacion.facturas` puesto en vez de tener que releer los mismos
        // PDF semanas después.
        //
        // El emparejamiento es SECUENCIAL consumiendo `files_count` entradas por
        // documento: una misma factura puede haber entrado como varias fotos, así que
        // no hay una correspondencia 1:1 entre documentos leídos y ficheros subidos.
        const facturasIniciales = (() => {
            try {
                const docs = (op.datos_calculo?.docs_ocr?.documentos || []).filter(d => d?.tipo === 'factura');
                if (!docs.length) return [];
                const subidas = Array.isArray(op.datos_calculo?.reforma_uploads?.DOC_FACTURAS)
                    ? op.datos_calculo.reforma_uploads.DOC_FACTURAS
                    : [];
                let cursor = 0;
                return docs.map((d) => {
                    const n = Math.max(1, Number(d.files_count) || 1);
                    const principal = subidas[cursor] || null;   // el primer fichero del documento
                    cursor += n;
                    return {
                        numero_factura: d.numero_factura || '',
                        fecha_factura: d.fecha_factura || null,
                        importe_sin_iva: Number(d.importe_sin_iva) || 0,
                        drive_link: principal?.link || null,
                        drive_id: principal?.driveId || null,
                        partidas: Array.isArray(d.partidas) ? d.partidas : [],
                        origen: d.origen || 'ocr',
                        validada: false
                    };
                }).filter(f => f.drive_link || f.importe_sin_iva > 0);
            } catch (e) {
                console.warn('[ExpedienteService] facturas desde docs_ocr:', e.message);
                return [];
            }
        })();
        if (facturasIniciales.length) {
            console.log(`[ExpedienteService] ${facturasIniciales.length} factura(s) heredadas de la simulación (OCR).`);
        }

        // 4. Generar Número de Expediente Oficial (YYPROGRAMA_XXXX) o usar el manual
        let numeroExpediente = manualNumber;
        let nextCorrelativo = null;

        if (!numeroExpediente) {
            // Vía del FACTOR MULTIPLICADOR: si la oportunidad se aceptó por ella
            // (`inputs.ruta_fm`, solo RES060/RES093), el número sale de su serie
            // propia — 26RES060FM_N (utils/fichas.js, Fran 07/11/2026).
            const serie = serieNumeracion(programa, oportunidadViaFm(op));
            const sig = await siguienteNumeroDeSerie(serie);
            nextCorrelativo = sig.correlativo;
            numeroExpediente = sig.numero;
            console.log(`[ExpedienteService] Asignado Número de Expediente: ${numeroExpediente}`);
        }

        const payload = {
            oportunidad_id: uuid_oportunidad,
            cliente_id: id_cliente,
            instalador_asociado_id: op.instalador_asociado_id || null,
            numero_expediente: numeroExpediente,
            correlativo: nextCorrelativo,
            id_oportunidad_ref: op.id_oportunidad,
            estado: 'PTE. CEE INICIAL',
            cee,
            instalacion,
            documentacion: {
                fecha_visita_cee_inicial: null,
                fecha_firma_cee_inicial: null,
                fecha_registro_cee_inicial: null,
                fecha_visita_cee_final: null,
                fecha_firma_cee_final: null,
                fecha_registro_cee_final: null,
                facturas: facturasIniciales,
                fecha_pruebas_cert_instalacion: null,
                fecha_firma_cert_instalacion: null,
                fecha_inicio_cifo: null,
                fecha_fin_cifo: null,
                cert_cifo_drive_link: null,
                cert_rite_drive_link: null,
                cert_rite_sent_at: null,
                cert_rite_signed_link: null,
                memoria_rite_guia_link: null,
                memoria_rite_pdf_link: null,
                borrador_cert_rite_link: null,
                borrador_cert_sent_at: null,
                // Sin el base64 (regla 21): las oportunidades del modelo viejo lo
                // traen en `inputs.photo_attachments`, y copiado aquí se quedaba en
                // el expediente para siempre (26RES060_136, _164). La imagen sigue
                // en la oportunidad; el Anexo Fotográfico lee las fotos de Drive.
                photo_attachments: fotosSinBase64(op.datos_calculo?.inputs?.photo_attachments) || null,
                // El bono social que declaró el cliente al aceptar (arriba).
                ...semillaBono
            },
            seguimiento: {
                // Si el cliente aporta su CEE inicial, NO se solicita uno nuevo al certificador:
                // queda pendiente de REVISIÓN interna por Brokergy en lugar de envío al certificador.
                cee_inicial: clienteAportaCee ? 'PTE_REVISION' : 'PTE_ENVIO_CERT',
                cee_final: 'PTE_ENVIO_CERT',
                anexos: 'PTE_EMITIR'
            }
        };

        // Overrides opcionales (usado por la migración de expedientes desde XML).
        // Merge superficial por columna JSONB para no perder los defaults de arriba.
        if (overrides.cee)           payload.cee           = { ...payload.cee,           ...overrides.cee };
        if (overrides.instalacion)   payload.instalacion   = { ...payload.instalacion,   ...overrides.instalacion };
        if (overrides.documentacion) payload.documentacion = { ...payload.documentacion, ...overrides.documentacion };
        if (overrides.seguimiento)   payload.seguimiento   = { ...payload.seguimiento,   ...overrides.seguimiento };
        if (overrides.estado)        payload.estado        = overrides.estado;

        const { data: newExp, error: insertErr } = await supabase
            .from('expedientes')
            .insert([payload])
            .select()
            .single();

        if (insertErr) throw insertErr;

        // 5. Sincronización de la oportunidad y automatización de Drive
        const dc = op.datos_calculo || {};
        const driveFolderId = dc.drive_folder_id || dc.inputs?.drive_folder_id;
        const clientFullName = `${cliente.nombre_razon_social} ${cliente.apellidos || ''}`.trim().toUpperCase().replace(/\s+/g, ' ');

        // 5a. Sincronizar la OPORTUNIDAD → ACEPTADA.
        //     Va FUERA del bloque de Drive a propósito: si existe expediente, la
        //     oportunidad está aceptada, punto. Antes esto vivía dentro del
        //     `if (driveFolderId)` y del try/catch de Drive, así que una
        //     oportunidad sin carpeta (las sintéticas de las migraciones) o un
        //     fallo de Drive dejaban `datos_calculo.estado` sin escribir — y el
        //     listado, que hace `datos_calculo.estado || 'PTE ENVIAR'`, mostraba
        //     el expediente como "propuesta por enviar".
        try {
            const newHistorialEntry = {
                id: Date.now().toString() + '_expediente_auto',
                tipo: 'cambio_estado',
                estado: 'ACEPTADA',
                fecha: new Date().toISOString(),
                usuario: 'Sistema',
                texto: `Oportunidad aceptada. Expediente creado: ${numeroExpediente}`
            };

            const updatePayload = {
                datos_calculo: {
                    ...dc,
                    estado: 'ACEPTADA',
                    historial: [...(dc.historial || []), newHistorialEntry]
                },
                cliente_id: id_cliente
            };

            // Solo sobreescribimos la referencia si está vacía o es nula
            if (!op.referencia_cliente || op.referencia_cliente.trim() === '') {
                updatePayload.referencia_cliente = clientFullName;
            }

            await supabase
                .from('oportunidades')
                .update(updatePayload)
                .eq('id', uuid_oportunidad);

            console.log(`[ExpedienteService] Oportunidad ${op.id_oportunidad || uuid_oportunidad} → ACEPTADA (${numeroExpediente})`);
        } catch (syncErr) {
            console.error('[ExpedienteService] Sync de la oportunidad falló:', syncErr.message);
        }

        // 5b. Drive (no bloqueante: si falla, el expediente ya está creado y aceptado)
        if (driveFolderId) {
            try {
                const newFolderName = `${numeroExpediente} - ${clientFullName}`;

                console.log(`[ExpedienteService] Procesando Drive para ${numeroExpediente}. FolderID: ${driveFolderId}`);

                // 1. Renombrar en Drive
                await driveService.renameFolder(driveFolderId, newFolderName);

                // 2. Mover a la carpeta que le toque por su estado. Un expediente
                //    recién aceptado (PTE. CEE INICIAL, sin certificador) va a
                //    "03. ACEPTADO"; uno migrado (PENDIENTE REVISAR EXPTE) ya nace
                //    en "04. EN CURSO". Ver services/driveFolders.js.
                await syncExpedienteFolder(newExp, { motivo: 'expediente creado' });
            } catch (driveErr) {
                console.error('[ExpedienteService] Drive failed:', driveErr.message);
            }
        }

        // Su chat de WhatsApp pasa a llevar el nº del expediente (apagado salvo WA_AUTO_SYNC).
        require('./whatsappAutoSync').programarCliente(id_cliente, `expediente ${numeroExpediente}`);

        // Si la comunidad de la instalación pide papeles del propietario para registrar
        // el CEE (Valencia, Andalucía), sale el enlace de firma (regla 255). Apagado
        // salvo REGISTRO_CCAA_ENVIO_AUTO=true; nunca tumba el alta.
        setImmediate(() => {
            require('./registroCeeCcaa').alAceptar(newExp.id)
                .catch(e => console.warn('[ExpedienteService] registro CCAA:', e.message));
        });

        return {
            ...newExp,
            referencia_cliente: cliente ? `${cliente.nombre_razon_social} ${cliente.apellidos || ''}`.trim().toUpperCase() : null
        };
    } catch (error) {
        console.error('[ExpedienteService] Error creating expediente:', error);
        throw error;
    }
}

/**
 * Migra un expediente de un programa a otro (ej: de RES060 a RES080)
 * Regenerando el número de expediente y renombrando carpetas en Drive.
 * @param {string} targetProgram - Opcional. Forzar a RES060, RES080 o RES093.
 * @param {{ viaFm?: boolean }} opts - `viaFm: true` lo deja en la vía FM aunque el
 *   número de partida sea de la vigente (26RES093_N → 26RES060FM_M, `cambiarViaFm`).
 */
async function migrateExpedienteProgram(expedienteId, usuarioName = 'Sistema', targetProgram = null, opts = {}) {
    try {
        // 1. Obtener expediente y oportunidad vinculada
        const { data: exp, error: expErr } = await supabase
            .from('expedientes')
            .select('*, oportunidades(*)')
            .eq('id', expedienteId)
            .single();

        if (expErr || !exp) throw new Error('Expediente no encontrado');
        const op = exp.oportunidades;
        if (!op) throw new Error('Oportunidad vinculada no encontrada');

        // 2. Determinar el programa de destino
        let newPrograma = targetProgram;
        
        if (!newPrograma) {
            // Detección automática si no se especifica (el número de expediente manda)
            newPrograma = detectPrograma(exp, op);
        }
        if (!FICHAS.includes(newPrograma)) {
            throw new Error(`Ficha inválida (debe ser una de: ${FICHAS.join(', ')})`);
        }

        // Limpiar referencia de cliente (quitar etiquetas antiguas de programas si existen)
        // y poner la del programa de destino. Se quitan TODAS las etiquetas conocidas y
        // luego se añade la que toca: así cambiar de ficha dos veces no las acumula.
        const ETIQUETAS = /RES060|RES080|RES093|TER100|TER173|SUSTITUCION|SUSTITUCIÓN|REFORMA|HIBRIDACION TERCIARIO|HIBRIDACIÓN|HIBRIDACION|TERCIARIO/g;
        const PREFIJO_REF = { RES080: 'REFORMA', RES093: 'HIBRIDACION', TER100: 'TERCIARIO', TER173: 'HIBRIDACION TERCIARIO' };
        let cleanRef = (exp.referencia_cliente || op.referencia_cliente || '')
            .toUpperCase().replace(ETIQUETAS, '').trim().replace(/\s+/g, ' ');
        const prefijo = PREFIJO_REF[newPrograma];
        if (prefijo) cleanRef = `${prefijo} ${cleanRef}`.trim();

        // 3. Generar nuevo número. Un expediente de la vía FM que cambia de ficha
        // sigue en ella si la ficha nueva la admite (RES060FM ↔ RES093FM); a una que
        // no la admite (RES080) vuelve a la serie vigente. Misma función que el alta.
        // `opts.viaFm` lo FUERZA: es el paso de una RES093 a la vía FM, que entra como
        // RES060FM (05/12/2026, Fran: «si pasa un expediente a FM será RES060 o RES093,
        // debe convertirse a RES060FM»).
        const sigueFm = admiteViaFm(newPrograma)
            && (opts.viaFm === true || esNumeroFm(exp.numero_expediente));
        const { numero: newNumeroExpediente, correlativo: nextCorrelativo } =
            await siguienteNumeroDeSerie(serieNumeracion(newPrograma, sigueFm));

        console.log(`[ExpedienteService] Migrando ${exp.numero_expediente} a ${newNumeroExpediente}...`);

        // 4. Actualizar Drive (Opcional, no debe bloquear si falla)
        try {
            const driveFolderId = exp.drive_folder_id || op.datos_calculo?.drive_folder_id;
            if (driveFolderId) {
                const clientName = exp.referencia_cliente || op.referencia_cliente || 'SIN NOMBRE';
                const newFolderName = `${newNumeroExpediente} - ${clientName.toUpperCase()}`;
                await driveService.renameFolder(driveFolderId, newFolderName);
                console.log(`[ExpedienteService] Drive folder renamed to: ${newFolderName}`);
            }
        } catch (driveErr) {
            console.warn('[ExpedienteService] No se pudo renombrar la carpeta en Drive:', driveErr.message);
            // Continuamos aunque falle Drive
        }

        // 5. Preparar actualización de Base de Datos (Expediente)
        // No podemos usar 'cee.is_reforma' directamente en Supabase update
        const currentCee = exp.cee || {};
        const updatedCee = { ...currentCee, is_reforma: newPrograma === 'RES080' };

        const expUpdates = {
            numero_expediente: newNumeroExpediente,
            correlativo: nextCorrelativo,
            updated_at: new Date().toISOString(),
            cee: updatedCee
        };

        // La hibridación del EXPEDIENTE sigue a la ficha nueva. El CIFO, el Económico, el
        // panel FM y el Anexo Fotográfico leen primero `instalacion.hibridacion` (cifoService,
        // expedienteFinancials, fmExpediente), así que un RES093 pasado a RES060 que la
        // conservara a `true` seguiría calculándose como hibridación (04/12/2026: las RES093
        // se tramitan como RES060 FM con la caldera de reserva). Se relee justo antes de
        // escribir para no pisar lo guardado mientras se renombraba la carpeta.
        const hibNueva = esHibridacion(newPrograma);
        const { data: instFresca, error: instErr } = await supabase
            .from('expedientes').select('instalacion').eq('id', expedienteId).single();
        if (instErr) throw new Error(`Error en base de datos: ${instErr.message}`);
        const instActual = instFresca?.instalacion;
        if (instActual && typeof instActual === 'object' && instActual.hibridacion !== hibNueva
            && (instActual.hibridacion != null || hibNueva)) {
            expUpdates.instalacion = { ...instActual, hibridacion: hibNueva };
        }

        const { data: result, error: upErr } = await supabase
            .from('expedientes')
            .update(expUpdates)
            .eq('id', expedienteId)
            .select()
            .single();

        if (upErr) {
            console.error('[ExpedienteService] Supabase update error:', upErr);
            throw new Error(`Error en base de datos: ${upErr.message}`);
        }

        // Historial: por su RPC (regla 242), nunca reescribiendo `documentacion` entera.
        const { error: hErr } = await anadirAlHistorial(supabase, expedienteId, {
            id: Date.now().toString() + '_migration',
            tipo: 'sistema',
            texto: `Migración de expediente: Cambiado de ${exp.numero_expediente} a ${newNumeroExpediente} forzando programa ${newPrograma}.`
                + (expUpdates.instalacion ? ` Hibridación de la instalación: ${hibNueva ? 'sí' : 'no'}.` : ''),
            fecha: new Date().toISOString(),
            usuario: usuarioName
        });
        if (hErr) console.warn('[ExpedienteService] La migración no quedó en el historial:', hErr.message);

        // 6. SINCRONIZAR OPORTUNIDAD: Importante para habilitar botones y lógica en el front.
        // Solo se PARCHEAN los inputs (`oportunidad_merge_inputs`): reescribir
        // `datos_calculo` entero desde lo leído al principio —antes del renombre de
        // Drive— borraba lo subido entretanto a `reforma_uploads` (regla 19).
        const inputs = op.datos_calculo?.inputs || {};
        const patch = {};

        if (esHibridacion(newPrograma)) {
            // RES093 y TER173 son la MISMA actuación (hibridación en paralelo) en
            // sectores distintos: las dos activan el flag, y el sector lo distingue
            // `ficha`. Sin esto, un TER173 se quedaría sin C_b y su ahorro saldría
            // como si la caldera se hubiera retirado.
            patch.hibridacion = true;
            patch.isReforma = false;
        } else if (newPrograma === 'RES080') {
            patch.hibridacion = false;
            patch.isReforma = true;
            if (!inputs.reformaType || inputs.reformaType === 'none') patch.reformaType = 'onlyReforma';
        } else {
            // RES060 y TER100 comparten la actuación (sustitución de caldera por bomba
            // de calor): ni reforma ni hibridación. Lo que las distingue es el sector
            // (residencial vs terciario), que va en `ficha`, no en los inputs.
            patch.hibridacion = false;
            patch.isReforma = false;
        }
        // La vía del factor multiplicador la dice ya el NÚMERO; la oportunidad la
        // refleja para que la calculadora enseñe la misma (regla de la vía FM).
        if (inputs.ruta_fm === true && !sigueFm) patch.ruta_fm = false;
        if (opts.viaFm === true && sigueFm && inputs.ruta_fm !== true) patch.ruta_fm = true;

        const { error: inErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: op.id, p_patch: patch });
        if (inErr) console.warn('[ExpedienteService] Migración: inputs de la oportunidad:', inErr.message);
        const { error: opErr } = await supabase
            .from('oportunidades')
            .update({ ficha: newPrograma, referencia_cliente: cleanRef })
            .eq('id', op.id);
        if (opErr) console.warn('[ExpedienteService] Migración: ficha de la oportunidad:', opErr.message);

        return {
            success: true,
            oldNumber: exp.numero_expediente,
            newNumber: newNumeroExpediente,
            data: result
        };

    } catch (error) {
        console.error('[ExpedienteService] Error en migración:', error.message);
        throw error;
    }
}

// Estados en los que el número ya está FUERA de la casa (lote, verificador, MITECO):
// el mismo corte que `tramiteFc` (calculator/logic/res060fc.js).
const ESTADOS_NUMERO_FUERA = ['ENVIADO A VERIFICADOR', 'REQUERIMIENTO VERIFICADOR', 'PTE. SUBIDA MITECO',
    'SUBIDO A MITECO', 'REQUERIMIENTO G.A.', 'CAE EMITIDO', 'PTE. PAGO BROKERGY A CLIENTE', 'FINALIZADO'];

/**
 * ¿Se puede cambiar la vía (y con ella el número) de este expediente? Null si sí, o
 * el motivo si no. Con el número ya en un lote, en el verificador o en MITECO, un
 * número nuevo dejaría los documentos presentados con otro distinto.
 */
function bloqueoCambioVia(exp) {
    const estado = String(exp?.estado || '').toUpperCase().trim();
    if (exp?.lote_id) return 'Está en un lote: sácalo del lote antes de cambiar de vía (sus documentos ya llevan el número).';
    if (ESTADOS_NUMERO_FUERA.some((e) => estado.startsWith(e))) return `En «${exp.estado}» el número ya está presentado: no se puede cambiar de vía.`;
    if (estado === 'RECHAZADO') return 'El expediente está rechazado.';
    return null;
}

/**
 * Pasa un expediente a la vía del FACTOR MULTIPLICADOR o lo devuelve a la vigente.
 * Las dos vías COMPARTEN el contador de la ficha (Fran, 09/11/2026): cambiar de vía
 * CONSERVA el número y solo pone o quita el «FM» (26RES060_250 ⇄ 26RES060FM_250).
 * EXCEPCIÓN: una hibridación (26RES093_N) entra como SUSTITUCIÓN, 26RES060FM_M con un
 * número NUEVO de la RES060 y la caldera de reserva (`pasarRes093AFm`, Fran 05/12/2026).
 * Renombra la carpeta de Drive (por el mismo
 * sincronizador que la endereza en cada cambio de estado), lo apunta en el historial
 * y refleja la vía en la oportunidad (`inputs.ruta_fm`) para que la calculadora
 * enseñe la misma. `documentacion.via_fm` (los datos de la vía) NO se borra al
 * volver: si se vuelve a pasar, sigue ahí.
 *
 * @returns {{ success, sinCambios?, oldNumber, newNumber }}
 */
async function cambiarViaFm(expedienteId, { activar, usuario = 'Sistema' } = {}) {
    const { data: exp, error } = await supabase
        .from('expedientes')
        .select('id, numero_expediente, estado, lote_id, oportunidad_id, cliente_id')
        .eq('id', expedienteId)
        .maybeSingle();
    if (error) throw Object.assign(new Error(`No se pudo leer el expediente: ${error.message}`), { status: 503 });
    if (!exp) throw Object.assign(new Error('Expediente no encontrado'), { status: 404 });

    const ficha = fichaFromNumero(exp.numero_expediente);
    if (!admiteViaFm(ficha)) {
        throw Object.assign(new Error(`La vía del factor multiplicador solo existe para RES060, RES080 y RES093 (este es ${ficha || 'sin ficha'}).`), { status: 400 });
    }
    const yaFm = esNumeroFm(exp.numero_expediente);
    if (yaFm === !!activar) return { success: true, sinCambios: true, oldNumber: exp.numero_expediente, newNumber: exp.numero_expediente };

    const bloqueo = bloqueoCambioVia(exp);
    if (bloqueo) throw Object.assign(new Error(bloqueo), { status: 409 });

    // Una HIBRIDACIÓN (RES093) entra en la vía FM como SUSTITUCIÓN: RES060FM con la
    // caldera de reserva, en preinstalación y con su llave de corte (punto 3.b de la
    // ficha). Fran, 04/12/2026 («RES093 → RES060 FM con llave de corte») y 05/12/2026
    // («si pasa un expediente a FM será RES060 o RES093, debe convertirse a RES060FM»).
    // Cambia de FICHA, así que el número es NUEVO (el siguiente de la RES060): no se
    // puede conservar el correlativo de otro contador.
    if (activar && ficha === 'RES093') return pasarRes093AFm(exp, usuario);

    // El mismo correlativo en la otra vía. Un número con otra forma (manual) toma el
    // siguiente del contador de su ficha.
    const mismo = numeroEnOtraVia(exp.numero_expediente, !!activar);
    const { numero: nuevo, correlativo } = mismo || await siguienteNumeroDeSerie(serieNumeracion(ficha, !!activar));
    if (mismo) {
        const { data: ocupado, error: oErr } = await supabase
            .from('expedientes').select('id').eq('numero_expediente', nuevo).neq('id', expedienteId).limit(1);
        if (oErr) throw Object.assign(new Error(`No se pudo comprobar el número ${nuevo}: ${oErr.message}`), { status: 503 });
        if (ocupado?.length) {
            throw Object.assign(new Error(`El número ${nuevo} ya lo tiene otro expediente: no se puede cambiar de vía conservando el número.`), { status: 409 });
        }
    }

    const { error: upErr } = await supabase
        .from('expedientes')
        .update({ numero_expediente: nuevo, correlativo, updated_at: new Date().toISOString() })
        .eq('id', expedienteId)
        .eq('numero_expediente', exp.numero_expediente); // nadie lo ha cambiado entretanto
    if (upErr) throw new Error(`Error en base de datos: ${upErr.message}`);

    // Historial sin reescribir `documentacion` y siempre como LISTA (regla 242).
    const entrada = {
        id: `${Date.now()}_via_fm`, tipo: 'sistema', fecha: new Date().toISOString(), usuario,
        texto: activar
            ? `Vía del FACTOR MULTIPLICADOR: ${exp.numero_expediente} pasa a ${nuevo}${mismo ? ' (conserva su número)' : ''}.`
            : `Vuelve a la vía VIGENTE: ${exp.numero_expediente} pasa a ${nuevo}${mismo ? ' (conserva su número)' : ''}.`,
    };
    const { error: hErr } = await anadirAlHistorial(supabase, expedienteId, entrada);
    if (hErr) console.warn('[ExpedienteService] via FM historial:', hErr.message);

    // Cuándo pasó a la vía: un Convenio firmado ANTES no lleva la cláusula del IRPF
    // (punto 12) y el panel lo pide de nuevo. Merge superficial: no toca los datos.
    if (activar) {
        const { error: aErr } = await supabase.rpc('merge_expediente_doc_json', {
            p_expediente_id: expedienteId, p_field: 'via_fm', p_value: { activada_at: new Date().toISOString() },
        });
        if (aErr) console.warn('[ExpedienteService] via FM activada_at:', aErr.message);
    }

    if (exp.oportunidad_id) {
        const { error: oErr } = await supabase.rpc('oportunidad_merge_inputs', { p_id: exp.oportunidad_id, p_patch: { ruta_fm: !!activar } });
        if (oErr) console.warn('[ExpedienteService] via FM en la oportunidad:', oErr.message);
    }

    // La carpeta: `syncExpedienteFolder` endereza el nombre a `{nº} - {CLIENTE}`.
    try {
        require('./expedienteFolderSync').syncExpedienteFolderAsync(expedienteId, { motivo: activar ? 'pasa a la vía FM' : 'vuelve a la vía vigente' });
    } catch (e) { console.warn('[ExpedienteService] via FM carpeta:', e.message); }

    console.log(`[ExpedienteService] Vía FM ${activar ? 'ON' : 'OFF'}: ${exp.numero_expediente} → ${nuevo}`);
    return { success: true, oldNumber: exp.numero_expediente, newNumber: nuevo };
}

/**
 * Una RES093 (hibridación) pasa a la vía FM como RES060FM: la bomba da TODA la
 * calefacción y la caldera se queda de reserva, sin hibridar, desconectada (llave de
 * corte cerrada o desconexión total) y solo para una emergencia, a mano (punto 3.b de
 * la ficha RES060_FM). Es lo mismo que ya simula el cribado (`viaFmCribado.js`).
 *
 * Cambia la ficha con `migrateExpedienteProgram` (número nuevo de la RES060 con «FM»,
 * Drive, `instalacion.hibridacion: false`, la oportunidad a RES060 con `ruta_fm`) y
 * deja en `documentacion.via_fm` que la caldera SE QUEDA (`caldera_retirada: false`),
 * salvo que alguien ya lo hubiera declarado: de ahí cuelgan la foto de la llave de
 * corte, la justificación 3.b del CIFO y la cláusula del Convenio.
 */
async function pasarRes093AFm(exp, usuario = 'Sistema') {
    const mig = await migrateExpedienteProgram(exp.id, usuario, 'RES060', { viaFm: true });
    if (!esNumeroFm(mig.newNumber)) {
        throw new Error(`El cambio a RES060FM no dio un número de la vía FM (${mig.newNumber}).`);
    }

    // Solo el campo concreto (regla 22), y merge superficial: no toca los demás datos.
    const { data: fila, error: lErr } = await supabase
        .from('expedientes').select('via_fm:documentacion->via_fm').eq('id', exp.id).maybeSingle();
    if (lErr) console.warn('[ExpedienteService] RES093 → FM: no se pudo leer via_fm:', lErr.message);
    const viaFmActual = (fila && typeof fila.via_fm === 'object' && fila.via_fm) || {};
    const valor = { activada_at: new Date().toISOString(), desde_numero: exp.numero_expediente };
    if (typeof viaFmActual.caldera_retirada !== 'boolean') valor.caldera_retirada = false;
    const { error: aErr } = await supabase.rpc('merge_expediente_doc_json', {
        p_expediente_id: exp.id, p_field: 'via_fm', p_value: valor,
    });
    if (aErr) console.warn('[ExpedienteService] RES093 → FM via_fm:', aErr.message);

    const calderaQueda = valor.caldera_retirada === false || viaFmActual.caldera_retirada === false;
    const { error: hErr } = await anadirAlHistorial(supabase, exp.id, {
        id: `${Date.now()}_via_fm`, tipo: 'sistema', fecha: new Date().toISOString(), usuario,
        texto: `Vía del FACTOR MULTIPLICADOR: la hibridación ${exp.numero_expediente} pasa a ${mig.newNumber} `
            + '(RES060_FM, sustitución: la bomba da toda la calefacción)'
            + (calderaQueda
                ? '. La caldera se queda de reserva, sin hibridar, con su llave de corte (punto 3.b): hace falta la foto de la desconexión.'
                : '.'),
    });
    if (hErr) console.warn('[ExpedienteService] RES093 → FM historial:', hErr.message);

    try {
        require('./expedienteFolderSync').syncExpedienteFolderAsync(exp.id, { motivo: 'pasa a la vía FM (de RES093 a RES060FM)' });
    } catch (e) { console.warn('[ExpedienteService] RES093 → FM carpeta:', e.message); }

    console.log(`[ExpedienteService] Vía FM ON (RES093 → RES060FM): ${exp.numero_expediente} → ${mig.newNumber}`);
    return { success: true, oldNumber: exp.numero_expediente, newNumber: mig.newNumber, deRes093: true };
}

/**
 * Migra un expediente "ya en curso" desde sus XML de CEE, SIN pasar por el flujo
 * de oportunidades. Crea internamente una oportunidad "fantasma" (oculta del
 * listado, marcada con datos_calculo.origen = 'migracion_xml') de la que cuelga
 * el expediente, de modo que toda la lógica existente (Drive, cálculos, ciclo de
 * vida, módulos del detalle) sigue funcionando sin tocar el esquema.
 *
 * @param {Object} params
 * @param {('RES060'|'RES080'|'RES093'|'TER100')} params.ficha
 * @param {string} params.cliente_id
 * @param {string|null} [params.manualNumber]
 * @param {Object|null} params.ceeInicial  - resultado de parseCeeXml (front)
 * @param {Object|null} [params.ceeFinal]
 * @param {string} [params.refCatastral]
 * @param {Object} [params.fechas]         - { visita_inicial, firma_inicial, visita_final, firma_final }
 * @param {Object} [params.combustibles]   - overrides de comb_* (opcional)
 * @param {string|null} [params.xmlInicialBase64] - XML crudo para subir a Drive
 * @param {string|null} [params.xmlFinalBase64]
 * @param {Object|null} [params.usuario]   - req.user (prescriptor_id / id_usuario)
 */
async function migrateExpedienteFromXml({
    ficha,
    cliente_id,
    manualNumber = null,
    ceeInicial = null,
    ceeFinal = null,
    refCatastral = '',
    fechas = {},
    combustibles = {},
    xmlInicialBase64 = null,
    xmlFinalBase64 = null,
    usuario = null
}) {
    if (!FICHAS.includes(ficha)) {
        throw new Error(`Ficha inválida (debe ser una de: ${FICHAS.join(', ')})`);
    }
    if (!cliente_id) throw new Error('cliente_id es obligatorio');
    if (!ceeInicial && !ceeFinal) throw new Error('Se requiere al menos un XML (inicial o final)');

    // 1. Cliente (nombre para carpeta y referencia)
    const { data: cliente } = await supabase
        .from('clientes').select('*').eq('id_cliente', cliente_id).single();
    if (!cliente) throw new Error('Cliente no encontrado');
    const clientFullName = `${cliente.nombre_razon_social} ${cliente.apellidos || ''}`
        .trim().toUpperCase().replace(/\s+/g, ' ');

    // 2. Datos derivados del XML
    const ident = (ceeInicial && ceeInicial.identificacion) || (ceeFinal && ceeFinal.identificacion) || {};
    const rc = refCatastral || ident.refCatastral || '';
    const idOportunidad = 'MIG-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);

    const provCode = resolveProvinceCode(ident);
    const provInfo = provCode ? ALLOWED_PROVINCES[provCode] : null;
    const datosCalculo = {
        origen: 'migracion_xml',
        estado: 'ACEPTADA',
        historial: [],
        zona: (ceeInicial && ceeInicial.zonaClimatica) || (ceeFinal && ceeFinal.zonaClimatica) || null,
        inputs: {
            ref_catastral: rc,
            demandMode: 'real',
            direccion: ident.direccion || null,
            municipio: ident.municipio || null,
            // provincia = CÓDIGO de 2 dígitos (lo que espera getCCAA y los cálculos);
            // guardamos el nombre y la CCAA aparte como metadato.
            provincia: provCode || null,
            provincia_nombre: ident.provincia || null,
            ccaa: provInfo ? provInfo.ccaa : null
        }
    };

    // 3. Carpeta de Drive PRIMERO, para insertarla ya dentro de datos_calculo.
    //    Así createExpediente la detecta, la renombra a "{numExp} - NOMBRE" y la
    //    mueve a la carpeta EN CURSO (ACEPTADAS), igual que al aceptar una oportunidad.
    //    (Antes se actualizaba tras el insert escribiendo una columna top-level
    //    inexistente en `oportunidades`, lo que hacía fallar el update en silencio
    //    y la carpeta quedaba como "MIG-… - NOMBRE" en la raíz, sin renombrar/mover.)
    let driveFolderId = null;
    try {
        const drive = await driveService.setupOpportunityFolder(idOportunidad, clientFullName);
        if (drive && drive.id) {
            driveFolderId = drive.id;
            datosCalculo.drive_folder_id = drive.id;
            datosCalculo.drive_folder_link = drive.link;
        }
    } catch (e) {
        console.warn('[migrateExpedienteFromXml] Drive folder setup falló:', e.message);
    }

    // 4. Oportunidad sintética (ya con la carpeta de Drive embebida en datos_calculo)
    const { data: op, error: opErr } = await supabase
        .from('oportunidades')
        .insert([{
            id_oportunidad: idOportunidad,
            ref_catastral: rc,
            ficha,
            referencia_cliente: clientFullName,
            cliente_id,
            prescriptor_id: usuario?.prescriptor_id || null,
            creador_id: usuario?.id_usuario || null,
            datos_calculo: datosCalculo
        }])
        .select()
        .single();
    if (opErr) throw new Error('No se pudo crear la oportunidad interna: ' + opErr.message);

    // 5. Overrides de CEE + fechas
    // Estado de los expedientes migrados: ya están "en curso" con sus CEE, así que
    // entran como PENDIENTE REVISAR EXPTE (entre DOC. COMPLETA y ENVIADO A VERIFICADOR).
    const overrides = {
        estado: 'PENDIENTE REVISAR EXPTE',
        cee: {
            // Un MIGRADO trae sus CEE hechos por quien los hizo en el sistema
            // antiguo: no se le pone el de la casa (`createExpediente` lo pone).
            certificador_id: null,
            tipo: 'xml',
            is_reforma: ficha === 'RES080',
            cee_inicial: ceeInicial || null,
            cee_final: ceeFinal || null,
            acs_method: 'xml',
            num_rooms: 4,
            comb_cal_inicial: combustibles.comb_cal_inicial || (ceeInicial && ceeInicial.combustibleCalefaccion) || 'Gasoleo Calefacción',
            comb_cal_final:   combustibles.comb_cal_final   || (ceeFinal && ceeFinal.combustibleCalefaccion)   || 'Electricidad peninsular',
            comb_acs_inicial: combustibles.comb_acs_inicial || (ceeInicial && ceeInicial.combustibleACS)        || 'Gasoleo Calefacción',
            comb_acs_final:   combustibles.comb_acs_final   || (ceeFinal && ceeFinal.combustibleACS)            || 'Electricidad peninsular',
            comb_ref_inicial: 'Electricidad peninsular',
            comb_ref_final: 'Electricidad peninsular',
            cee_files: { inicial: {}, final: {} }
        },
        documentacion: {
            fecha_visita_cee_inicial: fechas.visita_inicial || (ceeInicial && ceeInicial.fechaVisita) || null,
            fecha_firma_cee_inicial:  fechas.firma_inicial  || (ceeInicial && ceeInicial.fechaFirma)  || null,
            fecha_visita_cee_final:   fechas.visita_final   || (ceeFinal && ceeFinal.fechaVisita)     || null,
            fecha_firma_cee_final:    fechas.firma_final    || (ceeFinal && ceeFinal.fechaFirma)      || null
        }
    };

    // 6. Crear el expediente (numeración oficial + Drive rename/move + sync op)
    const newExp = await createExpediente(op.id, cliente_id, manualNumber, overrides);

    // 7. Subir XMLs crudos a Drive (1. CEE / CEE INICIAL|FINAL) y guardar enlaces
    if (driveFolderId && (xmlInicialBase64 || xmlFinalBase64)) {
        try {
            const ceeRootId = await driveService.getOrCreateSubfolder(driveFolderId, '1. CEE');
            const ceeFiles = { inicial: {}, final: {} };
            const numExp = newExp.numero_expediente || idOportunidad;

            if (xmlInicialBase64) {
                const sub = await driveService.getOrCreateSubfolder(ceeRootId, 'CEE INICIAL');
                const r = await driveService.saveFileToFolder(sub, `${numExp} - CEE INICIAL.xml`, 'application/xml', Buffer.from(xmlInicialBase64, 'base64'));
                if (r) ceeFiles.inicial.xml = r.link;
            }
            if (xmlFinalBase64) {
                const sub = await driveService.getOrCreateSubfolder(ceeRootId, 'CEE FINAL');
                const r = await driveService.saveFileToFolder(sub, `${numExp} - CEE FINAL.xml`, 'application/xml', Buffer.from(xmlFinalBase64, 'base64'));
                if (r) ceeFiles.final.xml = r.link;
            }

            const mergedCee = { ...(newExp.cee || {}), cee_files: ceeFiles };
            const { data: updated } = await supabase.from('expedientes')
                .update({ cee: mergedCee }).eq('id', newExp.id).select().single();
            if (updated) Object.assign(newExp, updated);
        } catch (e) {
            console.warn('[migrateExpedienteFromXml] Subida de XML a Drive falló:', e.message);
        }
    }

    return newExp;
}

/**
 * REGLA 256 — La casilla «CEE del cliente válido» de una oportunidad ya ACEPTADA se lleva
 * a su expediente (Fran, 02/12/2026, 26RES060FM_329 David Morales: «marcar alguna opción
 * de CEE aportado válido»). En el expediente manda `cee.cliente_aporta_cee`, así que sin
 * esto la casilla no cambiaría lo que se le pide al cliente.
 *   - Marcada: `cliente_aporta_cee` true, `cee_decision` 'usar_cee_aportado', el CEE
 *     inicial pasa de «sin encargar» a PTE_REVISION y el agente de la aceptación deja de
 *     perseguirlo (no se encarga a nadie).
 *   - Desmarcada: `cliente_aporta_cee` false, `cee_decision` 'calcular_cee_nuevo'; el
 *     seguimiento no se toca (encargarlo es una decisión aparte).
 * Solo actúa si la casilla está FIJADA (boolean) y el expediente dice otra cosa. Escribe
 * `cee` campo a campo por su RPC: `cee` entero lleva los XML (regla 22).
 * @returns {Promise<null|{numero:string, aporta:boolean}>}
 */
async function sincronizarCeeAportado(oportunidadId, datosCalculo) {
    const valido = datosCalculo?.inputs?.cee_aportado_valido;
    if (typeof valido !== 'boolean' || !oportunidadId) return null;
    const { data: exp, error } = await supabase.from('expedientes')
        .select('id, numero_expediente, seguimiento, aporta:cee->cliente_aporta_cee')
        .eq('oportunidad_id', oportunidadId).maybeSingle();
    if (error || !exp) return null;
    const ahora = exp.aporta === true || exp.aporta === 'true';
    if (ahora === valido) return null;
    for (const [campo, valor] of [
        ['cliente_aporta_cee', valido],
        ['cee_decision', valido ? 'usar_cee_aportado' : 'calcular_cee_nuevo'],
    ]) {
        const { error: e } = await supabase.rpc('set_expediente_cee_field', { p_expediente_id: exp.id, p_field: campo, p_value: valor });
        if (e) throw new Error(`cee.${campo}: ${e.message}`);
    }
    if (valido) {
        const seg = exp.seguimiento || {};
        if (!seg.cee_inicial || seg.cee_inicial === 'PTE_ENVIO_CERT') {
            await supabase.from('expedientes').update({ seguimiento: { ...seg, cee_inicial: 'PTE_REVISION' } }).eq('id', exp.id);
        }
        try { await require('./aceptacionAgente').quitar?.(exp.id); } catch (_) { /* el índice es una pista */ }
    }
    try {
        await anadirAlHistorial(supabase, exp.id, {
            id: `${Date.now()}_cee_aportado`, tipo: 'sistema', fecha: new Date().toISOString(),
            texto: valido
                ? 'CEE del cliente marcado como válido: es el CEE inicial (no se hace otro).'
                : 'CEE del cliente desmarcado: se hará un CEE inicial nuevo.',
        });
    } catch (_) { /* el historial no para el guardado */ }
    return { numero: exp.numero_expediente, aporta: valido };
}

module.exports = {
    sincronizarCeeAportado,
    createExpediente,
    migrateExpedienteProgram,
    migrateExpedienteFromXml,
    cambiarViaFm,
    bloqueoCambioVia,
    siguienteNumeroDeSerie,
    semillaBonoSocial,
};
