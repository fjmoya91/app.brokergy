// ============================================================================
// docsAlcance — QUÉ documentación procede pedir en CADA expediente.
// ----------------------------------------------------------------------------
// El checklist documental (`reformaUploadService.buildDocChecklist`) se computa
// sobre `oportunidades.datos_calculo`, que es lo que se sabía el día de la
// SIMULACIÓN. Pero el alcance real de la actuación lo declara el EXPEDIENTE:
// la ficha (RES060/080/093/TER100/TER173), si se toca el ACS, qué unidad terminal hay,
// qué elementos de envolvente se rehabilitan y si el CEE inicial ya está
// registrado. Nada de eso llegaba a la vista del cliente: por eso el enlace
// seguía pidiendo presupuesto, CEE anterior, vídeo y fachada a alguien cuyo CEE
// inicial ya estaba registrado, y fotos de ACS en un expediente sin ACS.
//
// REGLA: **manda el EXPEDIENTE; la oportunidad es el punto de partida.** Cada
// campo del alcance es `true`/`false` cuando el expediente lo declara y `null`
// cuando no consta — y solo entonces `deriveSelectors` cae a la simulación.
// `null` NO es `false`: un expediente que aún no ha rellenado Instalación no
// puede apagar apartados que la oportunidad sí pedía.
//
// Fuente única de las tres superficies (enlace público del cliente, panel del
// admin y barrido de "qué falta"): todas piden el checklist por aquí, así que
// las tres piden exactamente lo mismo. Antes cada una montaba su contexto por su
// cuenta y solo el barrido sabía del CEE registrado.
// ============================================================================

const supabase = require('./supabaseClient');
const { detectPrograma, esSustitucionCaldera, esHibridacion, esNumeroFm } = require('../utils/fichas');
const { contextoFm } = require('../utils/viaFm');
const { esTermoElectrico, mismaMaquina, acsEsOtraMaquina, getUnidades } = require('../utils/aerotermiaUnits');

/** ¿Hay valor de verdad (no null/vacío/placeholder de los migrados)? */
function present(v) {
    if (v === null || v === undefined) return false;
    const s = String(v).trim();
    return s !== '' && !/^_+$/.test(s);
}

/**
 * Familia de la unidad terminal EXISTENTE. Interesa la familia, no el modelo:
 *   · suelo_radiante → tiene ARMARIO DE COLECTORES, y esa foto no la cubre nada más.
 *   · radiadores     → NO se pide foto (decisión de negocio, 2026-08-11): el dato
 *     que justifica la temperatura de impulsión es `tipo_emisor` del expediente,
 *     que ya viaja al CIFO; la foto no añadía nada y era una casilla más que
 *     rellenar. El admin puede reactivarla con "Añadir apartado de obra".
 *   · aire_aire      → splits/conductos de un RES080: esa foto ES la de la unidad
 *     interior, que ya se pide aparte.
 */
function familiaEmisor(tipoEmisor) {
    const t = String(tipoEmisor || '').trim().toLowerCase();
    if (!t) return null;
    if (t === 'suelo_radiante') return 'suelo_radiante';
    if (t.startsWith('radiadores')) return 'radiadores';
    if (t === 'splits' || t === 'conductos') return 'aire_aire';
    return null;
}

/**
 * Elementos de envolvente que el expediente declara REHABILITADOS
 * (`documentacion.envolvente`, pestaña Envolvente de un RES080).
 * Devuelve null si la pestaña está en blanco: no consta ≠ no se hace.
 */
function envolventeDeclarada(envolvente) {
    if (!envolvente || typeof envolvente !== 'object') return null;
    const flags = {
        ventanas: envolvente.sustituye_ventanas === true,
        cubierta: envolvente.aislamiento_cubierta === true,
        fachada: envolvente.aislamiento_muros === true,
        suelo: envolvente.aislamiento_suelo === true,
    };
    // Todo a false puede ser "aún sin rellenar" o "no se toca la envolvente". Se
    // distingue por si alguna clave de envolvente existe siquiera en el JSONB.
    const declarada = ['sustituye_ventanas', 'aislamiento_cubierta', 'aislamiento_muros', 'aislamiento_suelo']
        .some(k => envolvente[k] !== undefined);
    return declarada ? flags : null;
}

/**
 * ¿El ACS entra en el alcance? Mismo criterio que el CIFO y las fichas (regla
 * 12.b): `cambio_acs !== false` **y** que el equipo nuevo no sea un termo
 * eléctrico (efecto Joule: no computa en el ahorro y no hay nada que fotografiar
 * como bomba de calor de ACS).
 * Devuelve null si el expediente no ha declarado nada todavía.
 */
function acsEnAlcance(inst) {
    if (!inst || typeof inst !== 'object') return null;
    if (inst.cambio_acs === false || String(inst.cambio_acs).toLowerCase() === 'no') return false;
    if (esTermoElectrico(inst.aerotermia_acs)) return false;
    if (inst.cambio_acs === true || String(inst.cambio_acs).toLowerCase() === 'si') return true;
    return null; // no consta → decide la simulación
}

/**
 * ¿El agua caliente la da una máquina DISTINTA de la de calefacción?
 *
 *   true  → dos aparatos: la unidad interior y el depósito de ACS son cosas
 *           distintas y cada una necesita su foto.
 *   false → es la MISMA máquina (un conjunto con el depósito dentro): pedir
 *           "la unidad interior" y "el depósito" son dos fotos del mismo
 *           aparato, y la segunda se queda siempre sin subir.
 *   null  → el expediente aún no identifica los equipos: no se afirma nada y
 *           manda el comportamiento de siempre (los dos apartados).
 *
 * Lo decide la MÁQUINA (`aerotermiaUnits`), nunca el flag `misma_aerotermia_acs`
 * — regla 12.c: ese flag baja a `false` en cuanto alguien rellena el bloque de
 * ACS para poner su SCOP_dhw, que es lo normal, y leerlo como "son dos equipos"
 * duplicaría la foto en todos los conjuntos.
 */
function acsEquipoPropio(inst) {
    if (!inst || typeof inst !== 'object') return null;
    // El flag en ALTO sí es una declaración ("el ACS lo da la misma máquina"): es
    // el toggle de Instalación sin tocar el bloque de ACS. Lo que no vale es su
    // `false` (regla 12.c), que se pone solo con rellenar el SCOP_dhw.
    if (inst.misma_aerotermia_acs === true) return false;
    if (mismaMaquina(inst.aerotermia_acs, inst.aerotermia_cal)) return false;
    // ⚠️ `acsEsOtraMaquina` responde TRUE con los dos nodos en blanco, y hace bien:
    // dos huecos sin rellenar no son "el mismo equipo" y darlos por uno escondería
    // el que falta. Pero aquí eso no es una declaración: para afirmar que son dos
    // aparatos hay que tener IDENTIFICADO el de ACS.
    if (!identificado(inst.aerotermia_acs)) return null;
    return acsEsOtraMaquina(inst);
}

/** ¿Este nodo nombra una máquina concreta (catálogo, o marca y modelo)? */
function identificado(nodo) {
    return getUnidades(nodo).some(u => u && (
        (u.aerotermia_db_id != null && String(u.aerotermia_db_id).trim() !== '')
        || String(u.marca || '').trim()
        || String(u.modelo || u.modelo_conjunto || '').trim()
    ));
}

/**
 * Alcance documental a partir del expediente (puede ser null) y su oportunidad.
 * Función PURA: los llamadores que ya tienen las filas en mano la usan directa
 * (el barrido), y `resolver()` es el envoltorio que las lee de la BD.
 */
function alcanceFromExpediente(exp, opp) {
    const e = exp || {};
    const inst = e.instalacion || {};
    const doc = e.documentacion || {};
    const seg = e.seguimiento || {};

    const ficha = detectPrograma(e, opp || {});

    // El CEE inicial está registrado si hay justificante con fecha o si el
    // seguimiento lo dice. Cualquiera de los dos basta: la fecha la sella la
    // subida del justificante de Industria y el estado lo mueve el certificador.
    const ceeIniRegistrado = present(doc.fecha_registro_cee_inicial)
        || present(e.freg_ini)
        || seg.cee_inicial === 'REGISTRADO'
        || e.seg_ini === 'REGISTRADO';

    return {
        ficha,
        // Las fichas de generador (RES060/093/TER100/TER173) NO contemplan obra
        // de envolvente: pedir fotos de ventanas o cubierta ahí es pedir material
        // que no va a ningún documento.
        esSustitucionCaldera: esSustitucionCaldera(ficha),
        cee_inicial_registrado: !!ceeIniRegistrado,
        // ¿El CEE inicial es el que APORTÓ el cliente? (regla 256). Con expediente
        // manda su `cee.cliente_aporta_cee` (lo decide la aceptación y lo puede
        // cambiar el equipo); sin él, null y el checklist lo deduce de la simulación.
        cee_aportado: exp ? (e.cee?.cliente_aporta_cee === true || e.cee_aporta === true || e.cee_aporta === 'true') : null,
        acs: acsEnAlcance(exp ? inst : null),
        // ¿El agua caliente ACTUAL la da la MISMA caldera de calefacción?
        // OJO: `misma_caldera_acs` se siembra a `true` en TODO expediente nuevo
        // (expedienteService) sin mirar lo que contestó el cliente, así que un
        // `true` NO es una declaración y no puede apagar ninguna foto. Un `false`
        // sí lo es: alguien movió el toggle en Instalación a propósito. Por eso
        // solo se propaga el false.
        acs_misma_caldera: inst.misma_caldera_acs === false ? false : null,
        // ¿El equipo NUEVO de ACS es otra máquina, o el depósito va dentro de la
        // unidad interior? De ahí depende que se pidan una foto o dos.
        acs_equipo_propio: exp ? acsEquipoPropio(inst) : null,
        // Monobloc sin unidad interior: lo rellena `conUdInterior` (mira el catálogo).
        // Con `true` no se pide «la máquina de dentro» ni su placa (reglas 268 y 269).
        sin_ud_interior: null,
        // Depósito de INERCIA declarado en Instalación ('deposito' | 'sin_deposito'):
        // en la vía FM su foto es obligatoria salvo que conste que no lo hay.
        inercia_modo: inst.inercia_modo || null,
        emisor: familiaEmisor(inst.tipo_emisor),
        piscina: inst.piscina?.activa === true ? true : (exp ? false : null),
        envolvente: envolventeDeclarada(doc.envolvente || e.envolvente),
        // Hibridación en paralelo: RES093 (residencial) y TER173 (terciario). La
        // lista sale de utils/fichas.js, o la siguiente ficha híbrida se quedaría
        // fuera sin que nada fallara.
        hibridacion: esHibridacion(ficha) ? true : null,
        // Solo informativo (cabecera y avisos); no poda ningún slot.
        numero_expediente: e.numero_expediente || null,
        fin_obra: e.fin_obra || doc.fecha_fin_obra_comunicada || null,
        // Vía del FACTOR MULTIPLICADOR (26RES060FM_N / 26RES093FM_N): los documentos
        // de la ficha FM que se SUBEN al gestor (utils/viaFm.js). Null fuera de la vía.
        fm: esNumeroFm(e.numero_expediente) ? contextoFmDe(e, opp) : null,
        // Aún en la VIGENTE, pero el cliente contestó «sí, me interesa» en el
        // formulario /fm/:id (regla 267): se le abre SOLO el apartado de las facturas
        // de la luz del invierno anterior, opcional, para que las suba ya.
        fm_facturas_luz: (!esNumeroFm(e.numero_expediente)
            && (e.fm_interesa === true || e.fm_interesa === 'true'
                || doc.via_fm_formulario?.respuesta?.interesa === true)) ? true : null,
    };
}

/**
 * Contexto de la vía FM a partir de la fila del expediente: vale tanto la fila
 * entera (`cee`, `documentacion`) como la ligera de `resolver()` (alias `via_fm`,
 * `lf_*`, `li_*`), porque las dos superficies tienen que pedir lo mismo.
 */
function contextoFmDe(e, opp) {
    const dc = opp?.datos_calculo || {};
    const inputs = dc.inputs || {};
    const cee = e.cee || {};
    return contextoFm({
        numero: e.numero_expediente,
        datos: e.via_fm || e.documentacion?.via_fm || {},
        inputs,
        zona: dc.zona || inputs.zona || cee.cee_inicial?.zonaClimatica || e.li_zona || null,
        letrasFinal: [e.lf_e ?? cee.cee_final?.emisionesLetra, e.lf_c ?? cee.cee_final?.epnrLetra],
        letrasInicial: [e.li_e ?? cee.cee_inicial?.emisionesLetra, e.li_c ?? cee.cee_inicial?.epnrLetra],
    });
}

/**
 * Lee el expediente de una oportunidad y devuelve su alcance documental.
 * Nunca lanza: sin expediente (o si la consulta falla) devuelve el alcance que
 * se deduce solo de la oportunidad, que es el comportamiento de siempre.
 *
 * REGLA 22 — se piden CAMPOS CONCRETOS del JSONB, nunca `documentacion` ni `cee`
 * enteros: `cee.xml_inicial` son megas y aquí no hace ninguna falta.
 */
// ── ¿El equipo de calefacción es un MONOBLOC sin unidad interior? ──────────────
// Un monobloc (todo en la máquina de fuera) no tiene "unidad de dentro" ni su
// placa: pedir esas dos fotos es pedir algo que no existe. Medido el 04/12/2026
// en 26RES060FM_285 (Johnson AURUM160VMT) y 26RES060FM_330 (Panasonic WH-WDG16ME5):
// el contestador le reclamó al instalador «la pegatina de la máquina de dentro».
// El depósito de ACS / inercia, si lo hay, tiene su propio apartado.
//
// Solo se AFIRMA (true) con TODAS las unidades de calefacción identificadas en el
// catálogo, de tipo monobloc y sin modelo de unidad interior ni en el catálogo ni
// en el expediente (66 monoblocs del catálogo SÍ llevan módulo interior). En
// cualquier otro caso `null`: no consta, y manda el comportamiento de siempre.
const _catCache = new Map(); // id → { at, fila }
const CAT_TTL_MS = 10 * 60 * 1000;

async function filasCatalogo(ids) {
    const ahora = Date.now();
    const faltan = ids.filter(id => !(_catCache.get(id)?.at > ahora - CAT_TTL_MS));
    if (faltan.length) {
        const { data, error } = await supabase
            .from('aerotermia')
            .select('id, tipo, modelo_ud_interior')
            .in('id', faltan);
        if (error) throw error;
        for (const id of faltan) {
            const fila = (data || []).find(r => String(r.id) === id) || null;
            _catCache.set(id, { at: ahora, fila });
        }
    }
    return ids.map(id => _catCache.get(id)?.fila || null);
}

async function sinUdInterior(inst) {
    const unidades = getUnidades(inst?.aerotermia_cal);
    if (!unidades.length) return null;
    if (unidades.some(u => present(u.modelo_ud_interior))) return null;
    const ids = unidades.map(u => (u.aerotermia_db_id == null ? '' : String(u.aerotermia_db_id).trim()));
    if (ids.some(id => !id)) return null;
    const filas = await filasCatalogo(ids);
    const monobloc = (f) => !!f && /monobloc/i.test(String(f.tipo || '')) && !present(f.modelo_ud_interior);
    return filas.every(monobloc) ? true : null;
}

/** Añade `sin_ud_interior` al alcance (va a la BD solo si hay expediente). */
async function conUdInterior(alcance, exp) {
    if (!alcance || !exp?.instalacion) return alcance;
    try {
        alcance.sin_ud_interior = await sinUdInterior(exp.instalacion);
    } catch (e) {
        console.warn('[docsAlcance] sin_ud_interior:', e.message);
        alcance.sin_ud_interior = null;
    }
    return alcance;
}

async function resolver(opp) {
    if (!opp?.id) return alcanceFromExpediente(null, opp);
    try {
        const { data: exp } = await supabase
            .from('expedientes')
            .select([
                'numero_expediente',
                'estado',
                'instalacion',
                'seguimiento',
                'envolvente:documentacion->envolvente',
                'freg_ini:documentacion->>fecha_registro_cee_inicial',
                // Regla 256: con el CEE del cliente no se piden fachadas ni vídeo.
                'cee_aporta:cee->cliente_aporta_cee',
                'fin_obra:documentacion->>fecha_fin_obra_comunicada',
                // Vía FM: sus datos y las letras de los CEE (punto 13, F o G en D/E).
                'via_fm:documentacion->via_fm',
                'lf_e:cee->cee_final->>emisionesLetra',
                'lf_c:cee->cee_final->>epnrLetra',
                'li_e:cee->cee_inicial->>emisionesLetra',
                'li_c:cee->cee_inicial->>epnrLetra',
                'li_zona:cee->cee_inicial->>zonaClimatica',
                // Formulario del FM (regla 267): el «sí» abre las facturas de la luz.
                'fm_interesa:documentacion->via_fm_formulario->respuesta->>interesa',
            ].join(', '))
            .eq('oportunidad_id', opp.id)
            .maybeSingle();
        return await conUdInterior(alcanceFromExpediente(exp, opp), exp);
    } catch (e) {
        console.warn('[docsAlcance] resolver:', e.message);
        return alcanceFromExpediente(null, opp);
    }
}

/**
 * `datos_calculo` ENRIQUECIDO con el alcance, listo para `buildDocChecklist`.
 * Es lo que deben usar TODAS las superficies que construyen el checklist (vista
 * pública, panel admin, POST de subida, borrado y merge): si la vista poda un
 * slot y el POST no, subir a ese slot responde "Tipo de documento no válido"
 * justo donde la casilla ya no existe — y al revés, el cliente vería una casilla
 * que la vista dice que no procede.
 */
async function enriquecer(opp) {
    const alcance = await resolver(opp);
    return { datosCalculo: conAlcance(opp?.datos_calculo, alcance), alcance };
}

/** Fusiona un alcance ya resuelto dentro de un `datos_calculo` (sin ir a la BD). */
function conAlcance(datosCalculo, alcance) {
    const dc = { ...(datosCalculo || {}), alcance };
    // Si hay expediente, la oportunidad está ACEPTADA por definición (lo garantiza
    // el trigger de BD). En los MIGRADOS la oportunidad es sintética y su
    // `datos_calculo.estado` puede no decirlo: sin esto, el checklist devuelve
    // todos los slots como opcionales y no se exige ninguna foto.
    if (alcance?.numero_expediente) dc.estado = 'ACEPTADA';
    if (alcance?.cee_inicial_registrado) dc.cee_inicial_registrado = true;
    return dc;
}

module.exports = {
    present,
    acsEquipoPropio,
    sinUdInterior,
    conUdInterior,
    familiaEmisor,
    envolventeDeclarada,
    acsEnAlcance,
    alcanceFromExpediente,
    resolver,
    enriquecer,
    conAlcance,
};
