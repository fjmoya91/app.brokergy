/**
 * Utilidad para normalizar datos antes de persistirlos en la BD.
 * Reglas:
 * 1. Todos los strings pasan a MAYÚSCULAS.
 * 2. Si la clave es 'email', pasa a minúsculas.
 * 3. Se eliminan espacios en blanco extra (trim).
 */
// `tipo_equipo_nuevo` va aquí por el mismo motivo que `tipo_emisor` / `metodo_scop`:
// son ENUMS en minúscula que la app compara con === ('termo_electrico'). Subirlos a
// MAYÚSCULAS los rompe (los lectores caían al valor por defecto).
// `fotovoltaica` va aquí por lo mismo: su `estado` es un enum en minúscula
// ('si' | 'futuro' | 'no') que la app compara con ===. Blacklistear la clave del
// objeto protege el sub-árbol entero de una vez.
// `envolvente` (cee.envolvente) igual, y ahí llegó a REVENTAR la pantalla: sus
// huecos llevan `tipo: 'ventana'` y `estado: 'medido'`, y en MAYÚSCULAS
// `POR_DEFECTO['VENTANA']` es undefined — duplicar un hueco tumbaba la ventana
// entera de la envolvente. Lo escribe una RPC que NO normaliza, pero el detalle
// del expediente reenvía `cee` completa al autoguardar y se lo llevaba por
// delante. Medido en 26RES060_186.
//
// `subvenciones` (documentacion.subvenciones) va aquí por lo MISMO, y costaba un
// dato que el titular firma: los ids del bono social son enums en minúscula
// ('electrico_vulnerable') y `leerSubvenciones` descarta lo que no case EXACTO,
// así que se marcaba el bono, se guardaba como 'ELECTRICO_VULNERABLE' y al releer
// desaparecía — el Anexo I imprimía «Ninguno de los anteriores». Medido en
// 26RES060_165, que lo tenía guardado en MAYÚSCULAS. Lo mismo con
// `fondo_nacional`, que se compara con === 'si' y viaja al verificador en la
// solicitud (`SE_fondo_nacional`): en MAYÚSCULAS se le declaraba 'no'.
//
// `placa_ocr` / `placas_ocr` son la HUELLA de lo que leyó el lector de placas:
// qué se transcribió, de qué fotos y qué campos se escribieron. Sus claves son
// técnicas (`caldera.marca`) y el popup las traduce a un rótulo buscándolas en
// un mapa, así que en MAYÚSCULAS (`CALDERA.MARCA`) dejaba de encontrarlas — y de
// paso convertía la línea literal de la placa, que es la EVIDENCIA, en algo que
// ya no es lo que pone la etiqueta. Medido en 26RES060_167.
//
// `requerimiento_firma` (documentacion) es el contexto del requerimiento que se
// le enseña al firmante: de QUÉ documentos y con qué importe y plazo. Su `docs`
// son las claves de `BORRADORES_CLIENTE` en minúscula ('anexo_i') y se comparan
// con `includes()`, así que en MAYÚSCULAS el aviso de la página de firma dejaba
// de salir — el cliente veía dos documentos repetidos sin saber por qué. Medido
// en 26RES060_179, guardado como ['ANEXO_I','ANEXO_CESION'].
// `hitos_actuacion` (documentacion) guarda la ACLARACIÓN sobre las fechas que se
// imprime tal cual en el CIFO: es texto redactado, y en MAYÚSCULAS saldría en el
// certificado como un grito. Ver logic/hitosActuacion.js.
const BLACKLIST = ['id', 'id_oportunidad', 'id_cliente', 'password', 'token', 'reformaType', 'method', 'type', 'icon', 'link', 'url', 'ficha', 'tipo_emisor', 'tipo_equipo_nuevo', 'metodo_scop', 'hibridacion_metodo', 'rendimiento_id', 'comb_', 'datos_calculo', 'fotovoltaica', 'envolvente', 'placa_ocr', 'placas_ocr', 'subvenciones', 'requerimiento_firma', 'confirmacion_cliente', 'hitos_actuacion', 'justificante_ocr', 'via_fm', 'fm_docs', 'via_fm_formulario', 'inercia_modo', 'registro_ccaa', 'firmas_guardadas'];
// `via_fm_formulario` (documentacion): el formulario «¿te interesa el factor
// multiplicador?» que se le manda al cliente (token, oferta y su respuesta, con
// enums en minúscula: 'si' | 'no' | 'buscar'). Ver routes/public.js (fm-interes).
// `via_fm` (documentacion e inputs): los datos de la vía del FACTOR MULTIPLICADOR,
// con enums en minúscula ('piso', 'facturas'…) que utils/viaFm.js compara tal cual.
// `fm_docs` (documentacion): los borradores de firma de esa vía, por clave en
// minúscula ('anexo_b', 'informado_fg'…) que las rutas buscan tal cual.
// `inercia_modo` (instalacion): 'sin_deposito' | 'deposito', el caso de inercia
// que certifica el CIFO FM (logic/inerciaFm.js, que además lo lee sin mayúsculas).
// `registro_ccaa` (documentacion): el sello de los papeles del propietario para
// registrar el CEE en su comunidad (regla 255): enlaces de Drive y claves en minúscula.
// `firmas_guardadas` (documentacion): la ficha de cada firma a mano guardada en PNG
// (regla 258): claves `propietario`/`cedente_N`, el nombre del fichero y su enlace.

function normalizeData(obj) {
    if (!obj || typeof obj !== 'object') return obj;

    const normalized = Array.isArray(obj) ? [] : {};

    for (const key in obj) {
        let value = obj[key];

        if (BLACKLIST.some(b => key.toLowerCase().includes(b.toLowerCase()))) {
            normalized[key] = value;
            continue;
        }

        if (typeof value === 'string') {
            const trimmed = value.trim();
            if (key.toLowerCase().includes('email')) {
                normalized[key] = trimmed.toLowerCase();
            } else if (/^https?:\/\//i.test(trimmed) || /^data:/i.test(trimmed)) {
                // URLs y data-URIs nunca se normalizan: son case-sensitive.
                //  · URLs: los IDs/tokens del path (p. ej. Drive fileIds:
                //    /file/d/1Tq6-tZiUj... ≠ /file/d/1TQ6-TZIUJ...).
                //  · data:...;base64,... : el payload base64 es case-sensitive;
                //    subirlo a MAYÚSCULAS corrompe la imagen (bug fotos del Anexo
                //    Fotográfico que dejaban de renderizar). Ver photo_attachments.
                normalized[key] = trimmed;
            } else {
                normalized[key] = trimmed.toUpperCase();
            }
        } else if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
            normalized[key] = normalizeData(value);
        } else {
            normalized[key] = value;
        }
    }

    return normalized;
}


// ---------------------------------------------------------------------------
// TABLA `clientes` — normalización EXPLÍCITA, campo a campo
// ---------------------------------------------------------------------------
// Por qué no basta con `normalizeData` (2026-09-15):
//
//  a) `apellidos` NUNCA se normalizaba. La BLACKLIST lleva 'id' y se compara con
//     `includes`, así que "apellIDos" —y `representante_apellidos`— casaban y
//     quedaban exentos. No se puede arreglar ahí: cambiar 'id' a comparación
//     exacta dejaría de proteger `driveId`, `cliente_id` o `aerotermia_db_id`, y
//     un fileId de Drive en MAYÚSCULAS rompe el enlace (ver la nota de las URLs).
//
//  b) Las escrituras PÚBLICAS a `clientes` no pasaban por `normalizeData`: el
//     funnel de captación (`leadService`), el formulario de aceptación de la
//     propuesta, el de cobro y el de datos de los anexos. Por ahí entraba el
//     nombre tal y como lo teclea el cliente, así que la base se volvía a
//     ensuciar sola con cada lead nuevo (medido: 72 de 379 fichas).
//
// REGLA — se normaliza el OBJETO QUE VA A LA BD, justo antes del insert/update,
// nunca el body de la petición: así da igual por qué ruta se entre, y una ruta
// nueva que escriba en `clientes` solo tiene que llamar aquí.
const CLIENTE_MAYUSCULAS = [
    'nombre_razon_social', 'apellidos',
    'representante_nombre', 'representante_apellidos', 'representante_dni',
    'persona_contacto_nombre',
    'dni', 'direccion', 'municipio', 'provincia', 'ccaa', 'codigo_postal',
    'numero_cuenta',
];
const CLIENTE_MINUSCULAS = ['email', 'persona_contacto_email'];
const CLIENTE_SOLO_TRIM = ['tlf', 'persona_contacto_tlf'];

// ─── COPROPIETARIOS ──────────────────────────────────────────────────────────
// Los OTROS propietarios de la vivienda (`clientes.copropietarios`). Son
// DESTINATARIOS: se les puede mandar el mensaje, los anexos o la petición de
// documentación. Quien FIRMA sigue siendo el titular — los documentos no se
// tocan.
//
// REGLA — el saneado vive aquí, no en la ruta. Es la misma razón por la que
// `normalizeCliente` existe: escriben en `clientes` el formulario, el funnel, la
// aceptación de la propuesta y el formulario de cobro, y una lista saneada en un
// sitio y a pelo en otro acaba con la mitad de las fichas en minúsculas.
//
// REGLA — solo se admiten las claves CONOCIDAS. El array llega de un formulario
// y esto va a una columna que después se lee en cuatro popups de envío: guardar
// lo que venga es guardar lo que le apetezca mandar a quien tenga la sesión.
const COPROP_MAX = 5;
const COPROP_MAYUSCULAS = ['nombre', 'apellidos', 'dni'];

/**
 * Deja la lista de copropietarios como la guarda la app.
 *
 * Descarta las filas que no son nadie: sin nombre Y sin ningún canal no hay a
 * quién escribir, y una fila en blanco en la lista de destinatarios es una
 * casilla que alguien acabará marcando.
 *
 * @param {Array|string} raw  el array (o su JSON, que es como llega de un form)
 * @returns {Array}
 */
function sanearCopropietarios(raw) {
    let lista = raw;
    if (typeof lista === 'string') {
        try { lista = JSON.parse(lista); } catch { return []; }
    }
    if (!Array.isArray(lista)) return [];

    const out = [];
    for (const item of lista) {
        if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
        const c = {
            id: typeof item.id === 'string' && item.id.trim() ? item.id.trim().slice(0, 40) : null,
            es_empresa: item.es_empresa === true || item.es_empresa === 'true',
            nombre: '', apellidos: '', dni: '', email: '', tlf: '',
            // Su PROPIA cuenta, si el bono se le ingresa por separado (o la
            // necesita para la deducción del IRPF). Vacía = cobra en la del titular.
            iban: '',
            // Justificante de titularidad de ESA cuenta, en Drive (solo el enlace:
            // regla 21). Lo escribe el servidor al subirlo desde la aceptación.
            justificante_link: '',
            // ¿Paga también la obra? Entonces es CEDENTE: propietario inicial del
            // ahorro (RD 36/2023, art. 2.f — quien hace la inversión), firma el
            // Convenio y su propio Anexo I, y la factura va también a su nombre.
            // Un copropietario que no paga solo es destinatario de mensajes.
            cedente: false,
            // Su parte de la INVERSIÓN, en %. La del titular es el resto
            // (logic/cedentes.js). null = a partes iguales.
            cuota_pct: null,
        };
        for (const k of COPROP_MAYUSCULAS) {
            if (typeof item[k] === 'string') c[k] = item[k].trim().toUpperCase().slice(0, 200);
        }
        if (typeof item.email === 'string') c.email = item.email.trim().toLowerCase().slice(0, 200);
        if (typeof item.tlf === 'string') c.tlf = item.tlf.trim().slice(0, 40);
        // El IBAN se guarda como el del titular (`numero_cuenta`): sin espacios y
        // en mayúsculas. Se escribe como lo enseña el banco y eso no es otra cuenta.
        if (typeof item.iban === 'string') c.iban = item.iban.replace(/\s+/g, '').toUpperCase().slice(0, 34);
        if (typeof item.justificante_link === 'string' && /^https?:\/\//i.test(item.justificante_link.trim())) {
            c.justificante_link = item.justificante_link.trim().slice(0, 500);
        }

        c.cedente = item.cedente === true || item.cedente === 'true';
        const cuota = typeof item.cuota_pct === 'string' ? Number(item.cuota_pct.replace(',', '.')) : item.cuota_pct;
        if (c.cedente && typeof cuota === 'number' && Number.isFinite(cuota) && cuota > 0 && cuota < 100) {
            c.cuota_pct = Math.round(cuota * 100) / 100;
        }

        if (!c.nombre && !c.email && !c.tlf) continue;   // no es nadie
        if (!c.id) c.id = `cop_${Date.now().toString(36)}_${out.length}`;
        out.push(c);
        if (out.length >= COPROP_MAX) break;
    }
    return out;
}

/**
 * Deja un patch/payload de `clientes` como lo guarda la app: MAYÚSCULAS y sin
 * espacios sobrantes, con los emails en minúsculas.
 *
 * Solo toca las claves que estén PRESENTES y sean string: un `undefined` sigue
 * siendo undefined (los UPDATE parciales se construyen con `!== undefined`) y un
 * `null` sigue siendo null. Es idempotente, así que puede aplicarse encima de un
 * valor que la ruta ya hubiera limpiado por su cuenta.
 *
 * ⚠️ No convierte '' a null: `nombre_razon_social` no puede quedar nulo por un
 * campo que llegara en blanco, y esa validación es de cada ruta.
 */
function normalizeCliente(payload) {
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
    const out = { ...payload };

    for (const k of CLIENTE_MAYUSCULAS) {
        if (typeof out[k] === 'string') out[k] = out[k].trim().toUpperCase();
    }
    for (const k of CLIENTE_MINUSCULAS) {
        if (typeof out[k] === 'string') out[k] = out[k].trim().toLowerCase();
    }
    for (const k of CLIENTE_SOLO_TRIM) {
        if (typeof out[k] === 'string') out[k] = out[k].trim();
    }
    if (out.copropietarios !== undefined && out.copropietarios !== null) {
        out.copropietarios = sanearCopropietarios(out.copropietarios);
    }
    return out;
}

/**
 * Funde la lista que llega de un formulario con la que ya está guardada.
 *
 * REGLA — el `justificante_link` de un copropietario lo escribe el SERVIDOR al
 * subir el fichero, y el formulario público no lo conoce: sin esto, volver a
 * aceptar (o corregir los datos) borraría el enlace. Se conserva por `id` cuando
 * lo que llega no trae uno nuevo y la cuenta no ha cambiado — un justificante
 * acredita UNA cuenta, y si el IBAN es otro ya no vale.
 */
function fundirCopropietarios(nuevos, existentes) {
    const lista = sanearCopropietarios(nuevos);
    const previos = new Map((Array.isArray(existentes) ? existentes : []).filter(p => p && p.id).map(p => [p.id, p]));
    return lista.map(p => {
        const ant = previos.get(p.id);
        if (!p.justificante_link && ant?.justificante_link
            && String(ant.iban || '').replace(/\s+/g, '').toUpperCase() === p.iban) {
            return { ...p, justificante_link: ant.justificante_link };
        }
        return p;
    });
}

// ---------------------------------------------------------------------------
// FOTOS del Anexo Fotográfico (`documentacion.photo_attachments`) — regla 21
// ---------------------------------------------------------------------------
// REGLA — en `photo_attachments` no ENTRA base64: de cada foto se guarda el
// nombre (y el driveId/enlace si lo trae); la imagen está en Drive y el modal la
// vuelve a pedir a `/api/public/anexo-photos`. Medido el 18/10/2026: 3
// expedientes (26RES060_128, _136, _164, ~420 KB) llevaban dentro las fotos de
// los cuatro huecos fijos del modelo VIEJO (`caldera_anterior`,
// `placa_caldera_anterior`, `unidad_exterior`, `placa_unidad_exterior`): las
// copió el alta del expediente desde `datos_calculo.inputs.photo_attachments` de
// su oportunidad, y el PUT las conservaba porque su id no empieza por `drive_`.
//
// Lo que YA está guardado con base64 en esa fila, bajo el MISMO id, se respeta
// (`previas`): en 26RES060_136 y _164 la foto de la caldera que se retira no está
// en Drive y esa es su única copia. Una escritura nunca AÑADE base64, pero
// tampoco destruye la única copia hasta que se suba a Drive. Un base64 en
// MAYÚSCULAS (`DATA:…`, el que corrompía `normalizeData`) es basura: fuera siempre.
const esDataUri = (v) => typeof v === 'string' && /^data:/i.test(v);
const esCorrupto = (v) => typeof v === 'string' && v.startsWith('DATA:');

function fotosSinBase64(lista, previas = []) {
    if (!Array.isArray(lista)) return lista;
    const legado = new Map();
    for (const p of Array.isArray(previas) ? previas : []) {
        const id = String(p?.id || '');
        const data = p?.file?.data;
        if (id && !id.startsWith('drive_') && esDataUri(data) && !esCorrupto(data)) legado.set(id, p.file);
    }
    return lista.map(p => {
        if (!p || !p.file || typeof p.file !== 'object' || !esDataUri(p.file.data)) return p;
        const viejo = legado.get(String(p.id || ''));
        if (viejo) return { ...p, file: viejo };
        const { data, ...resto } = p.file;
        return { ...p, file: resto };
    });
}

module.exports = { normalizeData, normalizeCliente, sanearCopropietarios, fundirCopropietarios, fotosSinBase64 };
