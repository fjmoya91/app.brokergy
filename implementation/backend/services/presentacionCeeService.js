// ─── presentacionCeeService.js ───────────────────────────────────────────────
// ENCARGAR LA PRESENTACIÓN de un CEE a una persona de fuera (Eva), sin cuenta en
// la app.
//
// Cuando el certificado está firmado y con el visto bueno, quien lo presenta en el
// Registro necesita tres ficheros y saber qué va en cada casilla del formulario.
// Esto se lo manda por EMAIL —los tres ficheros adjuntos— con un ENLACE a una
// página (`/presentar/:negocio/:id`) donde tiene el borrador para copiar, los
// mismos ficheros para descargar y dónde subir el justificante de registro y el
// recibo de la tasa cuando los tenga. Al subir el justificante se lee su fecha y
// la fase queda REGISTRADA, por el MISMO camino que la subida del técnico
// (`services/cee/subidaCeePublica.js`).
//
// REGLA — a quien presenta se le mandan SIEMPRE el BORRADOR del Registro (PDF) y
// los tres ficheros que se anexan: el .cex, el .xml y el PDF FIRMADO. NADA más
// (decisión del usuario, 2026-10-06): ni el informe de medidas de mejora, ni el
// registro, ni la etiqueta, ni el croquis. Un fichero con «REVISAR» en el nombre
// NO se manda nunca: es un borrador de la app, no el certificado. Si falta alguno
// de los tres, o el borrador no se puede preparar, no sale nada (todo o nada): un
// correo incompleto obliga a pedirlo otra vez y el plazo de un mes corre.
//
// REGLA — sin cuenta y sin un euro. La página no lleva importes porque no los
// tiene: solo el borrador del Registro (titular, inmueble, calificaciones) y los
// ficheros del certificado. Nada del bono, la inversión ni el margen.
//
// REGLA — el enlace es REVOCABLE. El token es un HMAC con un `nonce` que se guarda
// en `cee.presentacion[fase]`: volver a encargarlo genera uno nuevo (el enlace
// anterior deja de valer solo) y «Retirar» lo borra. El del técnico
// (`ceeUploadSignature`) no caduca nunca; éste no puede ser igual, porque va a una
// persona que no es la que hizo el certificado.
//
// Vale para los DOS negocios: el expediente CAE ('expediente') y el CEE directo
// ('cee_directo'). En la URL van como 'cae' y 'cee'.

const crypto = require('crypto');
const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const ceeUploadService = require('./ceeUploadService');

const APP_BASE = process.env.FRONTEND_URL || 'https://app.brokergy.es';
const CLAVE_PRESENTADOR = 'presentador_cee';

// Los tres ficheros que viajan. El orden es el del correo y el de la página.
const FICHEROS = [
    { clave: 'pdf', slot: 'pdf', titulo: 'Certificado firmado (PDF)', suffix: '_fdo.pdf' },
    { clave: 'xml', slot: 'xml', titulo: 'Archivo XML', suffix: '.xml' },
    { clave: 'cex', slot: 'cex', titulo: 'Archivo de cálculo (.cex)', suffix: '.cex' },
];

const PLAZO_DIAS = 30; // un mes desde la emisión (apartado 07.2 del impreso)

// El vídeo de cómo se presenta en la sede, para quien tenga dudas (2026-10-14).
// Va en el correo y en la página del encargo; si cambia, se cambia SOLO aquí.
// De momento en DRIVE («cualquiera con el enlace · lector»): el de YouTube
// (dWfQ7GP8g9I) lo retiró YouTube por salir datos de un cliente real. Cuando se
// suba uno con datos de prueba, como OCULTO (no «privado»), se pone aquí.
const TUTORIAL_PRESENTAR = 'https://drive.google.com/file/d/1hXkR8JIWZZ6E8bBDynOLMINz7m0qB6Mb/view';

function err(status, msg) { const e = new Error(msg); e.status = status; return e; }

/** 'cae' | 'cee' (URL) ⇄ 'expediente' | 'cee_directo' (interno). */
const origenDeUrl = (n) => (n === 'cee' || n === 'cee_directo' ? 'cee_directo' : (n === 'cae' || n === 'expediente' ? 'expediente' : null));
const urlDeOrigen = (o) => (o === 'cee_directo' ? 'cee' : 'cae');
const normFase = (f) => (f === 'final' ? 'final' : 'inicial');

/** Lo que NUNCA se manda: un borrador de la app lleva «REVISAR» en el nombre. */
const esRevisar = (nombre) => /revisar/i.test(String(nombre || ''));

const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(e || '').trim());

// ─── Carga ───────────────────────────────────────────────────────────────────

async function cargarFila(origen, id) {
    if (origen === 'cee_directo') {
        const row = await require('./ceeDirectoService').cargar(id, { conRelaciones: false });
        if (!row) throw err(404, 'Expediente no encontrado');
        return row;
    }
    // Un expediente, no un listado: `select('*')` vale (regla 22).
    const { data, error } = await supabase.from('expedientes').select('*').eq('id', id).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) throw err(404, 'Expediente no encontrado');
    return data;
}

async function clienteDe(row) {
    if (!row?.cliente_id) return null;
    const { data } = await supabase.from('clientes')
        .select('nombre_razon_social, apellidos, dni')
        .eq('id_cliente', row.cliente_id).maybeSingle();
    return data || null;
}

const nombreCliente = (c) => (c ? `${c.nombre_razon_social || ''} ${c.apellidos || ''}`.trim() : '');

function rotuloFase(origen, row, fase) {
    if (origen === 'cee_directo') return require('./ceeDirectoUploadService').sectionLabel(row, fase);
    return ceeUploadService.sectionLabel(fase);
}

/** ¿Tiene este expediente esa fase? (un CEE directo ÚNICO no tiene final). */
function faseExiste(origen, row, fase) {
    if (origen !== 'cee_directo') return true;
    return fase === 'inicial' || String(row?.alcance || 'UNICO').toUpperCase() === 'DOBLE';
}

/** La carpeta de Drive de la fase, SIN crearla. */
async function carpetaFase(origen, row, fase) {
    if (origen === 'cee_directo') {
        if (!row.drive_folder_id) return null;
        const nombre = require('./ceeDirectoFolders').subcarpetaFase(row.alcance, fase);
        return driveService.findSubfolderByName(row.drive_folder_id, nombre);
    }
    const raiz = await ceeUploadService.resolveDriveFolderId(row);
    if (!raiz) return null;
    const ceeRoot = await driveService.findSubfolderByName(raiz, '1. CEE');
    return ceeRoot ? driveService.findSubfolderByName(ceeRoot, ceeUploadService.sectionLabel(fase)) : null;
}

/**
 * Elige, de una lista de ficheros de la carpeta, los TRES que se mandan.
 * Puro (se prueba sin Drive).
 *
 * - Nada con «REVISAR» en el nombre, ni el borrador del Registro ni el croquis.
 * - Por cada slot, manda el nombre CANÓNICO (`{nº} – {FASE}{sufijo}`); si no
 *   está, el único candidato; si hay varios, el primero, y se avisa.
 *
 * @returns {{ ficheros: Array<{clave,titulo,slot,file|null}>, faltan: string[], avisos: string[] }}
 */
function elegirFicheros(lista, { numero, rotulo }) {
    const files = (lista || []).filter(f => f && f.mimeType !== 'application/vnd.google-apps.folder'
        && !esRevisar(f.name)
        && !ceeUploadService.esBorradorPresentacion(f.name)
        && !ceeUploadService.esCroquis(f.name));
    const avisos = [];
    const ficheros = FICHEROS.map(def => {
        const candidatos = files.filter(f => ceeUploadService.matchSlot(f.name) === def.slot);
        const canonico = `${numero} – ${rotulo}${def.suffix}`.toLowerCase();
        let file = candidatos.find(f => String(f.name).toLowerCase() === canonico) || null;
        if (!file && candidatos.length === 1) file = candidatos[0];
        if (!file && candidatos.length > 1) {
            file = candidatos[0];
            avisos.push(`Hay ${candidatos.length} ficheros que pueden ser el ${def.titulo.toLowerCase()} en la carpeta; se manda «${file.name}».`);
        }
        return { clave: def.clave, titulo: def.titulo, slot: def.slot, file };
    });
    const faltan = ficheros.filter(f => !f.file).map(f => f.titulo);
    return { ficheros, faltan, avisos };
}

/** Los tres ficheros, con su estado REAL en Drive. */
async function ficherosDe(origen, row, fase) {
    const numero = row.numero_expediente || row.id;
    const rotulo = rotuloFase(origen, row, fase);
    let lista = [];
    let sinCarpeta = false;
    try {
        const carpeta = await carpetaFase(origen, row, fase);
        if (carpeta) lista = await driveService.listFiles(carpeta);
        else sinCarpeta = true;
    } catch (e) {
        console.warn('[presentacion-cee] no se pudo listar la carpeta:', e.message);
        sinCarpeta = true;
    }
    const r = elegirFicheros(lista, { numero, rotulo });
    if (sinCarpeta) r.avisos.unshift('No se encuentra la carpeta del CEE en Drive.');
    return r;
}

/** Con el NIF del titular delante: así se suben al Registro. */
const nombreRegistro = (nif, nombre) => (nif ? `${String(nif).trim().toUpperCase()}_${nombre}` : nombre);

// ─── El encargo guardado en `cee.presentacion` ──────────────────────────────

const encargoDe = (row, fase) => row?.cee?.presentacion?.[fase] || null;

async function guardarEncargo(origen, id, fase, valor) {
    // Lectura fresca de la clave: la otra fase puede haberse escrito entretanto.
    const fresca = await cargarFila(origen, id);
    const actual = { ...(fresca.cee?.presentacion || {}) };
    if (valor === null) delete actual[fase];
    else actual[fase] = valor;
    const { error } = origen === 'cee_directo'
        ? await supabase.rpc('set_cee_directo_cee_field', { p_cee_directo_id: id, p_field: 'presentacion', p_value: actual })
        : await supabase.rpc('set_expediente_cee_field', { p_expediente_id: id, p_field: 'presentacion', p_value: actual });
    if (error) throw new Error(`No se ha podido guardar el encargo: ${error.message}`);
    // En los CEE directos el `estado` se DERIVA y cuenta con el encargo
    // («PTE. PRESENTACIÓN»): se vuelve a sellar al encargar y al retirar.
    if (origen === 'cee_directo') {
        try {
            const estado = require('../utils/ceeDirectoEstados')
                .deriveEstado({ alcance: fresca.alcance, seguimiento: fresca.seguimiento, presentacion: actual });
            await supabase.from('cee_directos').update({ estado }).eq('id', id);
        } catch (e) { console.warn('[presentacion-cee] estado:', e.message); }
        // Mandarlo a presentar es el visto bueno del certificado de la casa: paso 2
        // del procedimiento del CEE directo (toca la factura). No avisa dos veces.
        if (valor && fase === 'inicial') require('./ceeDirectoProceso').revisarFacturaAsync(id, 'enviado a presentar');
    }
    return actual;
}

async function anotar(origen, id, texto, usuario) {
    try {
        if (origen === 'cee_directo') {
            await require('./ceeDirectoService').anotarHistorial(id, { tipo: 'CEE', texto, usuario: usuario || null });
            return;
        }
        const { data } = await supabase.from('expedientes').select('documentacion').eq('id', id).maybeSingle();
        const doc = data?.documentacion || {};
        const historial = Array.isArray(doc.historial) ? [...doc.historial] : [];
        historial.push({ id: `${Date.now()}_presentacion`, tipo: 'informativo', texto, fecha: new Date().toISOString(), usuario: usuario || 'Sistema' });
        await supabase.from('expedientes')
            .update({ documentacion: { ...doc, historial }, updated_at: new Date().toISOString() }).eq('id', id);
    } catch (e) { console.warn('[presentacion-cee] historial:', e.message); }
}

// ─── Token del enlace ────────────────────────────────────────────────────────

function firmar(origen, id, fase, nonce) {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.JWT_SECRET || 'brokergy-presentar-cee';
    return crypto.createHmac('sha256', secret).update(`presentar-cee:${origen}:${id}:${fase}:${nonce}`).digest('hex');
}

function tokenValido(origen, id, fase, nonce, token) {
    if (!nonce || !token) return false;
    try {
        const a = Buffer.from(firmar(origen, id, fase, nonce));
        const b = Buffer.from(String(token));
        return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch { return false; }
}

function enlace(origen, id, fase, nonce, base = APP_BASE) {
    return `${base}/presentar/${urlDeOrigen(origen)}/${id}?fase=${fase}&token=${firmar(origen, id, fase, nonce)}`;
}

// ─── La BANDEJA de quien presenta: todo lo que tiene pendiente ──────────────
//
// Un enlace PERSONAL —`/presentar/pendientes?token=`— con la lista de sus encargos
// vivos, para que no dependa de buscar cada correo. Va en cada correo de encargo y
// en cada página de presentar.
//
// REGLA — el token es `{nonce}.{hmac}` y el nonce vive en `app_settings`
// (`presentador_bandeja:{nonce}` → su correo, y `presentador_bandeja_email:{correo}`
// → su nonce): nunca viaja el correo en la URL, y renovar el nonce deja sin valor
// el enlace anterior. La lista se filtra por ESE correo: solo ve lo que se le ha
// encargado a ella.

const CLAVE_BANDEJA = (nonce) => `presentador_bandeja:${nonce}`;
const CLAVE_BANDEJA_EMAIL = (email) => `presentador_bandeja_email:${String(email).trim().toLowerCase()}`;

function firmarBandeja(nonce, email) {
    const secret = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.JWT_SECRET || 'brokergy-presentar-cee';
    return crypto.createHmac('sha256', secret)
        .update(`presentar-bandeja:${nonce}:${String(email).trim().toLowerCase()}`).digest('hex');
}

async function leerAjuste(key) {
    const { data } = await supabase.from('app_settings').select('value').eq('key', key).maybeSingle();
    if (!data?.value) return null;
    try { return typeof data.value === 'string' ? JSON.parse(data.value) : data.value; } catch { return null; }
}

async function escribirAjuste(key, value) {
    const { error } = await supabase.from('app_settings').upsert(
        { key, value: JSON.stringify(value), updated_at: new Date().toISOString() }, { onConflict: 'key' });
    if (error) throw new Error(error.message);
}

/** El enlace de la bandeja de ese correo, creándolo la primera vez. */
async function enlaceBandeja(email, { base = APP_BASE, renovar = false } = {}) {
    const correo = String(email || '').trim().toLowerCase();
    if (!emailValido(correo)) return null;
    let nonce = renovar ? null : (await leerAjuste(CLAVE_BANDEJA_EMAIL(correo)))?.nonce;
    if (!nonce) {
        const previo = (await leerAjuste(CLAVE_BANDEJA_EMAIL(correo)))?.nonce;
        if (previo) await supabase.from('app_settings').delete().eq('key', CLAVE_BANDEJA(previo));
        nonce = crypto.randomBytes(12).toString('hex');
        await escribirAjuste(CLAVE_BANDEJA(nonce), { email: correo });
        await escribirAjuste(CLAVE_BANDEJA_EMAIL(correo), { nonce });
    }
    return `${base}/presentar/pendientes?token=${nonce}.${firmarBandeja(nonce, correo)}`;
}

/** Comprueba el token de la bandeja y devuelve el correo. 403 si no vale. */
async function correoDeBandeja(token) {
    const [nonce, firma] = String(token || '').split('.');
    if (!/^[0-9a-f]{16,64}$/.test(nonce || '') || !firma) throw err(403, 'Este enlace ya no es válido.');
    const v = await leerAjuste(CLAVE_BANDEJA(nonce));
    const correo = v?.email;
    let ok = false;
    try {
        const a = Buffer.from(firmarBandeja(nonce, correo || ''));
        const b = Buffer.from(String(firma));
        ok = !!correo && a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch { ok = false; }
    if (!ok) throw err(403, 'Este enlace ya no es válido. Búscalo en el último correo que te hemos enviado.');
    return correo;
}

/**
 * Puro: de las filas con `presentacion`, las fases encargadas a ESE correo que
 * siguen PENDIENTES, con su enlace vivo.
 *
 * REGLA — lo ya presentado NO le aparece (decisión del usuario, 2026-10-08):
 * registrada la fase —por ella o por cualquiera, p. ej. Fran subiendo él el
 * justificante—, sale de la lista. Antes quedaba un mes en «Presentados».
 */
function itemsBandeja(filas, correo, ahora = Date.now()) {
    const items = [];
    for (const { origen, r } of filas) {
        for (const fase of ['inicial', 'final']) {
            const enc = r.presentacion?.[fase];
            if (!enc || String(enc.email || '').toLowerCase() !== correo) continue;
            const reg = String(r.seguimiento?.[fase === 'final' ? 'cee_final' : 'cee_inicial'] || '').toUpperCase() === 'REGISTRADO';
            if (reg || enc.registrado_at) continue; // presentado
            if (!enc.nonce) continue;               // retirado
            const firma = (fase === 'final' ? (r.fff || r.dff) : (r.ffi || r.dfi)) || null;
            const plazo = plazoDesdeFirma(firma, ahora);
            const faseLabel = fase === 'final' ? 'CEE final'
                : (origen === 'cee_directo' && String(r.alcance || 'UNICO').toUpperCase() !== 'DOBLE' ? 'CEE' : 'CEE inicial');
            items.push({
                numero: r.numero_expediente || r.id,
                cliente_id: r.cliente_id,
                fase, faseLabel,
                enviado_at: enc.enviado_at || null,
                plazo,
                enlace: enlace(origen, r.id, fase, enc.nonce),
            });
        }
    }

    return items;
}

/**
 * Lo que tiene pendiente quien abre la bandeja (lo presentado ya no sale).
 * Puro de cara a la red: solo lee. Lista lo encargado a SU correo.
 */
async function bandejaPublica(token) {
    const correo = await correoDeBandeja(token);
    // Campos CONCRETOS del JSONB, nunca `cee` entero (regla 22: lleva los .xml).
    const campos = 'id, numero_expediente, cliente_id, seguimiento, presentacion:cee->presentacion, '
        + 'ffi:cee->fecha_firma_cee_inicial, fff:cee->fecha_firma_cee_final, '
        + 'dfi:documentacion->fecha_firma_cee_inicial, dff:documentacion->fecha_firma_cee_final';
    const [cae, cd] = await Promise.all([
        supabase.from('expedientes').select(campos).not('cee->presentacion', 'is', null),
        supabase.from('cee_directos').select(`${campos}, alcance`).not('cee->presentacion', 'is', null),
    ]);
    if (cae.error) throw new Error(cae.error.message);
    if (cd.error) throw new Error(cd.error.message);

    const filas = [
        ...(cae.data || []).map(r => ({ origen: 'expediente', r })),
        ...(cd.data || []).map(r => ({ origen: 'cee_directo', r })),
    ];
    const items = itemsBandeja(filas, correo);

    // Titulares en UNA consulta.
    const ids = [...new Set(items.map(i => i.cliente_id).filter(Boolean))];
    const nombres = {};
    if (ids.length) {
        const { data } = await supabase.from('clientes').select('id_cliente, nombre_razon_social, apellidos').in('id_cliente', ids);
        for (const c of data || []) nombres[c.id_cliente] = nombreCliente(c);
    }
    // Lo que corre más prisa, primero; sin plazo conocido, al final.
    const pendientes = items.map(({ cliente_id, ...i }) => ({ ...i, cliente: nombres[cliente_id] || '' }))
        .sort((a, b) => (a.plazo?.quedan ?? 9999) - (b.plazo?.quedan ?? 9999));
    const presentador = await presentadorPorDefecto();
    return {
        nombre: presentador?.email === correo ? presentador.nombre || '' : '',
        pendientes,
    };
}

// ─── Quién presenta por defecto (lo último que se usó) ──────────────────────

async function presentadorPorDefecto() {
    try {
        const { data } = await supabase.from('app_settings').select('value').eq('key', CLAVE_PRESENTADOR).maybeSingle();
        if (!data?.value) return null;
        const v = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        return v?.email ? { nombre: v.nombre || '', email: v.email } : null;
    } catch { return null; }
}

async function recordarPresentador(nombre, email) {
    try {
        await supabase.from('app_settings').upsert(
            { key: CLAVE_PRESENTADOR, value: JSON.stringify({ nombre, email }), updated_at: new Date().toISOString() },
            { onConflict: 'key' });
    } catch (e) { console.warn('[presentacion-cee] no se pudo recordar a quien presenta:', e.message); }
}

// ─── Plazo y estado de la fase ───────────────────────────────────────────────

function plazoDe(origen, row, fase) {
    let firma = null;
    try {
        const { fechaFirmaCee } = require('../utils/ceeFechas');
        firma = fechaFirmaCee(row, fase);
    } catch { /* sin fecha, sin plazo */ }
    const p = plazoDesdeFirma(firma);
    return p ? { firma: String(firma).slice(0, 10), ...p } : null;
}

/**
 * Fecha límite (firma + 30 días) y días que quedan, en días NATURALES.
 * En UTC a propósito: con la hora local, `toISOString` devolvía el día anterior
 * (medianoche de Madrid son las 22:00 UTC del día antes).
 */
function plazoDesdeFirma(firma, ahora = Date.now()) {
    const m = String(firma || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return null;
    const limiteMs = Date.UTC(+m[1], +m[2] - 1, +m[3] + PLAZO_DIAS);
    const hoy = new Date(ahora);
    const hoyMs = Date.UTC(hoy.getUTCFullYear(), hoy.getUTCMonth(), hoy.getUTCDate());
    return { limite: new Date(limiteMs).toISOString().slice(0, 10), quedan: Math.round((limiteMs - hoyMs) / 86400000) };
}

const registrado = (row, fase) => String(row?.seguimiento?.[fase === 'final' ? 'cee_final' : 'cee_inicial'] || '').toUpperCase() === 'REGISTRADO';

const fechaRegistro = (row, fase) => require('../utils/ceeFechas').fechaRegistroCee(row, fase) || null;

/** Lo que se enseña de un encargo: nunca el nonce. */
function encargoPublico(e) {
    if (!e) return null;
    const { nonce, ...resto } = e; // eslint-disable-line no-unused-vars
    return { ...resto, activo: !!nonce };
}

// ─── Lo que ve el EQUIPO antes de encargar ───────────────────────────────────

async function estado(origen, id, fase) {
    const fz = normFase(fase);
    const row = await cargarFila(origen, id);
    if (!faseExiste(origen, row, fz)) throw err(400, 'Este encargo no tiene CEE final.');
    const cli = await clienteDe(row);
    const { ficheros, faltan, avisos } = await ficherosDe(origen, row, fz);
    const nif = cli?.dni || null;
    const enc = encargoDe(row, fz);
    return {
        numero: row.numero_expediente || row.id,
        faseLabel: fz === 'final' ? 'CEE final' : (rotuloFase(origen, row, fz) === 'CEE' ? 'CEE' : 'CEE inicial'),
        cliente: nombreCliente(cli),
        ficheros: ficheros.map(f => ({
            clave: f.clave, titulo: f.titulo, presente: !!f.file,
            nombre: f.file ? nombreRegistro(nif, f.file.name) : null,
            link: f.file?.webViewLink || null,
        })),
        faltan,
        avisos,
        registrado: registrado(row, fz),
        fechaRegistro: fechaRegistro(row, fz),
        plazo: plazoDe(origen, row, fz),
        encargo: encargoPublico(enc),
        // El enlace vigente, para poder copiarlo y pasarlo por otro canal.
        enlace: enc?.nonce ? enlace(origen, row.id, fz, enc.nonce) : null,
        presentador: await presentadorPorDefecto(),
        // Su página con TODO lo pendiente (para copiarla y pasársela).
        bandeja: await enlaceBandejaSeguro(enc?.email || (await presentadorPorDefecto())?.email),
    };
}

/** Como `enlaceBandeja`, pero sin tumbar a quien lo llama si falla. */
async function enlaceBandejaSeguro(email) {
    try { return email ? await enlaceBandeja(email) : null; }
    catch (e) { console.warn('[presentacion-cee] enlace de la bandeja:', e.message); return null; }
}

// ─── El correo ───────────────────────────────────────────────────────────────

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fechaEs = (iso) => { const [a, m, d] = String(iso || '').slice(0, 10).split('-'); return d ? `${d}/${m}/${a}` : ''; };

/** Puro: compone asunto, texto y HTML. Sin un importe. */
function componerCorreo({ nombre, numero, cliente, faseLabel, adjuntos, link, plazo, nota, reenvio, bandeja = null, tutorial = TUTORIAL_PRESENTAR }) {
    const {
        brandEmailShell, emailP, emailBox, emailButton, emailDataTable, PILL, BRAND, FONT,
    } = require('./emailService');
    const saludo = nombre ? `Hola ${String(nombre).split(/\s+/)[0]},` : 'Hola,';
    const asunto = `${reenvio ? 'Actualizado · ' : ''}Presentar ${faseLabel} · ${numero}${cliente ? ` · ${cliente}` : ''}`;
    const plazoTxt = plazo
        ? (plazo.quedan < 0
            ? `Plazo vencido el ${fechaEs(plazo.limite)}`
            : `Hasta el ${fechaEs(plazo.limite)} (quedan ${plazo.quedan} día${plazo.quedan === 1 ? '' : 's'})`)
        : null;

    const pasos = [
        'Abre el borrador (va adjunto y también en el enlace, donde cada casilla se copia con un clic).',
        'Preséntalo en la sede de la Junta adjuntando los tres ficheros del certificado (.pdf firmado, .xml y .cex: ya llevan el NIF del titular delante).',
        'Cuando te devuelvan el justificante de registro, súbelo en el mismo enlace. Si tienes el recibo de la tasa, también.',
    ];
    const MONO = "font-family:Consolas,'Courier New',monospace;";

    const html = brandEmailShell({
        preheader: `${faseLabel} de ${numero}${cliente ? ` (${cliente})` : ''} listo para presentar en el Registro.`,
        title: `Presentar el ${faseLabel}`,
        pill: reenvio ? PILL.neutral('Versión actualizada', '🔁') : PILL.info('Para presentar en el Registro', '📄'),
        contentHtml:
            emailP(esc(saludo), { mb: 10 })
            + emailP(`Te paso el <strong>${esc(faseLabel)}</strong> del expediente <strong style="color:${BRAND.orangeDark};">${esc(numero)}</strong>`
                + `${cliente ? ` de <strong>${esc(cliente)}</strong>` : ''} para que lo presentes en el Registro de Certificados de Eficiencia Energética.`,
                { color: BRAND.muted, mb: 22 })
            + emailBox(emailDataTable([
                ['Expediente', esc(numero)],
                cliente ? ['Titular', esc(cliente)] : null,
                ['Certificado', esc(faseLabel)],
                plazoTxt ? ['Plazo', esc(plazoTxt)] : null,
            ]), { pad: '16px 22px' })
            + emailP('Adjuntos', { size: 11, bold: true, color: BRAND.muted, mb: 8, css: 'letter-spacing:0.06em;text-transform:uppercase;' })
            + emailBox(adjuntos.map(a => `<div style="${MONO}font-size:12px;line-height:20px;color:${BRAND.text};">📎 ${esc(a)}</div>`).join(''),
                { pad: '14px 18px' })
            + (nota ? emailBox(emailP(esc(nota), { size: 14, mb: 0, pre: true }), { bg: BRAND.orangeTint, border: BRAND.orange, pad: '14px 18px' }) : '')
            + emailP('Pasos', { size: 16, bold: true, mb: 10 })
            + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:22px;">${
                pasos.map((p, i) => `<tr>
                  <td valign="top" width="34" style="width:34px;padding:0 12px 12px 0;">
                    <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
                      <td width="24" height="24" align="center" valign="middle" bgcolor="${BRAND.orange}" style="width:24px;height:24px;border-radius:12px;background:${BRAND.orange};${FONT}font-size:12px;line-height:24px;font-weight:700;color:#FFFFFF;">${i + 1}</td>
                    </tr></table>
                  </td>
                  <td valign="top" style="padding:2px 0 12px;${FONT}font-size:14px;line-height:21px;color:${BRAND.text};">${esc(p)}</td>
                </tr>`).join('')}</table>`
            + `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:12px;"><tr><td align="center">${
                emailButton(esc(link), '📄 Abrir el borrador y subir el justificante', BRAND.orange)}</td></tr></table>`
            + emailP('El enlace es personal: no hace falta usuario ni contraseña.', { size: 11, color: BRAND.muted, center: true, mb: (tutorial || bandeja) ? 14 : 0 })
            + (tutorial ? emailP(`¿Dudas al presentarlo? <a href="${esc(tutorial)}" style="color:${BRAND.orangeDark};font-weight:700;">🎥 Mira el tutorial paso a paso</a>`,
                { size: 13, center: true, mb: bandeja ? 8 : 0 }) : '')
            + (bandeja ? emailP(`<a href="${esc(bandeja)}" style="color:${BRAND.orangeDark};font-weight:700;">📋 Ver todo lo que tienes pendiente de presentar</a>`,
                { size: 13, center: true, mb: 0 }) : ''),
        footerNote: 'Encargo de presentación de BROKERGY. Si algo no cuadra, responde a este correo.',
    });

    const text = [
        saludo, '',
        `Te paso el ${faseLabel} del expediente ${numero}${cliente ? ` de ${cliente}` : ''} para que lo presentes en el Registro de Certificados de Eficiencia Energética.`,
        plazoTxt ? `Plazo: ${plazoTxt}.` : '',
        '', 'Adjuntos:', ...adjuntos.map(a => `  - ${a}`),
        nota ? `\n${nota}\n` : '',
        'Pasos:', ...pasos.map((p, i) => `  ${i + 1}. ${p}`),
        '', `Enlace: ${link}`,
        tutorial ? `¿Dudas al presentarlo? Tutorial paso a paso: ${tutorial}` : '',
        bandeja ? `Todo lo que tienes pendiente: ${bandeja}` : '',
    ].filter(l => l !== null).join('\n');

    return { asunto, html, text };
}

// ─── ENCARGAR ────────────────────────────────────────────────────────────────

/**
 * Manda a quien presenta los tres ficheros + el enlace, y sella el encargo.
 *
 * Todo o nada: si falta uno de los tres o no baja de Drive, no sale el correo.
 * El sello (con su nonce) se escribe DESPUÉS de enviar: si el correo falla, el
 * enlace que llevaba no llega a valer nunca.
 */
async function encargar(origen, id, fase, { email, nombre = '', nota = '', usuario = null } = {}) {
    const fz = normFase(fase);
    const to = String(email || '').trim().toLowerCase();
    if (!emailValido(to)) throw err(400, 'El correo de quien presenta no es válido.');
    const nom = String(nombre || '').trim().slice(0, 120);
    const notaLimpia = String(nota || '').trim().slice(0, 2000);

    const row = await cargarFila(origen, id);
    if (!faseExiste(origen, row, fz)) throw err(400, 'Este encargo no tiene CEE final.');
    if (registrado(row, fz)) throw err(409, 'Este CEE ya está registrado: no hay nada que presentar.');

    const cli = await clienteDe(row);
    const { ficheros, faltan } = await ficherosDe(origen, row, fz);
    if (faltan.length) {
        throw err(409, `Falta en la carpeta del CEE: ${faltan.join(', ')}. No se envía nada hasta que estén los tres.`);
    }

    const nif = cli?.dni || null;
    const attachments = [];
    for (const f of ficheros) {
        const buf = await driveService.getFileContent(f.file.id);
        if (!buf || !buf.length) throw err(409, `No se ha podido descargar «${f.file.name}» de Drive. No se envía nada.`);
        attachments.push({ filename: nombreRegistro(nif, f.file.name), content: buf, contentType: f.file.mimeType || undefined });
    }

    // El BORRADOR del Registro, primero: es la guía para rellenar el formulario.
    // Fuera de Castilla-La Mancha no hay plantilla (`pdf` devuelve null) y se
    // manda sin él; si falla al prepararlo, no sale nada.
    let borradorAdjunto = null;
    try {
        const bdoc = await require('./borradorCeeService').pdf(origen, row.id, fz);
        if (bdoc) borradorAdjunto = { filename: bdoc.filename, content: bdoc.buffer, contentType: 'application/pdf' };
    } catch (e) {
        console.error('[presentacion-cee] borrador:', e.message);
        throw err(502, 'No se ha podido preparar el borrador del Registro. No se envía nada; vuelve a intentarlo.');
    }
    if (borradorAdjunto) attachments.unshift(borradorAdjunto);

    const previo = encargoDe(row, fz);
    const nonce = crypto.randomBytes(16).toString('hex');
    const link = enlace(origen, row.id, fz, nonce);
    const numero = row.numero_expediente || row.id;
    const faseLabel = fz === 'final' ? 'CEE final' : (rotuloFase(origen, row, fz) === 'CEE' ? 'CEE' : 'CEE inicial');
    const bandeja = await enlaceBandejaSeguro(to);
    const { asunto, html, text } = componerCorreo({
        nombre: nom, numero, cliente: nombreCliente(cli), faseLabel,
        adjuntos: attachments.map(a => a.filename), link, plazo: plazoDe(origen, row, fz),
        nota: notaLimpia, reenvio: !!previo?.enviado_at, bandeja,
    });

    const { sendMail } = require('./emailService');
    await sendMail({ to, subject: asunto, html, text, attachments, replyTo: process.env.ADMIN_EMAIL || undefined });

    const ahora = new Date().toISOString();
    await guardarEncargo(origen, row.id, fz, {
        nonce,
        email: to,
        nombre: nom,
        enviado_at: ahora,
        enviado_por: usuario || null,
        veces: (previo?.veces || 0) + 1,
        ficheros: attachments.map(a => a.filename),
        registrado_at: null,
    });
    await recordarPresentador(nom, to);
    await anotar(origen, row.id,
        `📄 ${faseLabel.toUpperCase()} enviado a ${nom || to} (${to}) para PRESENTAR en el Registro`
        + `${previo?.enviado_at ? ' · reenvío: el enlace anterior deja de valer' : ''}. Adjuntos: ${attachments.map(a => a.filename).join(', ')}.`,
        usuario);

    return { ok: true, enlace: link, para: to, adjuntos: attachments.map(a => a.filename) };
}

/** Retira el encargo: el enlace deja de valer. Lo enviado ya está enviado. */
async function retirar(origen, id, fase, { usuario = null } = {}) {
    const fz = normFase(fase);
    const row = await cargarFila(origen, id);
    const enc = encargoDe(row, fz);
    if (!enc) return { ok: true, nada: true };
    await guardarEncargo(origen, row.id, fz, { ...enc, nonce: null, retirado_at: new Date().toISOString(), retirado_por: usuario || null });
    await anotar(origen, row.id, `🚫 Retirado el encargo de presentación del CEE ${fz} a ${enc.nombre || enc.email}: su enlace deja de valer.`, usuario);
    return { ok: true };
}

// ─── La página PÚBLICA de quien presenta ─────────────────────────────────────

/** Comprueba el enlace y devuelve la fila. 403 si no vale. */
async function abrir(negocioUrl, id, fase, token) {
    const origen = origenDeUrl(negocioUrl);
    if (!origen) throw err(404, 'Enlace no válido.');
    const fz = normFase(fase);
    let row;
    try { row = await cargarFila(origen, id); }
    catch (e) { if (e.status === 404) throw err(403, 'Este enlace ya no es válido.'); throw e; }
    const enc = encargoDe(row, fz);
    if (!tokenValido(origen, row.id, fz, enc?.nonce, token)) {
        throw err(403, 'Este enlace ya no es válido. Puede que se haya enviado uno más reciente: búscalo en tu correo.');
    }
    return { origen, row, fase: fz, encargo: enc };
}

async function vistaPublica(negocioUrl, id, fase, token) {
    const { origen, row, fase: fz, encargo } = await abrir(negocioUrl, id, fase, token);
    const cli = await clienteDe(row);
    const { ficheros } = await ficherosDe(origen, row, fz);
    const nif = cli?.dni || null;
    return {
        numero: row.numero_expediente || row.id,
        faseLabel: fz === 'final' ? 'CEE final' : (rotuloFase(origen, row, fz) === 'CEE' ? 'CEE' : 'CEE inicial'),
        fase: fz,
        cliente: nombreCliente(cli),
        presentador: encargo?.nombre || null,
        enviado_at: encargo?.enviado_at || null,
        ficheros: ficheros.map(f => ({
            clave: f.clave, titulo: f.titulo, presente: !!f.file,
            nombreDrive: f.file?.name || null,
            nombreRegistro: f.file ? nombreRegistro(nif, f.file.name) : null,
        })),
        registrado: registrado(row, fz),
        fechaRegistro: fechaRegistro(row, fz),
        plazo: plazoDe(origen, row, fz),
        bandeja: await enlaceBandejaSeguro(encargo?.email),
        tutorial: TUTORIAL_PRESENTAR,
    };
}

/**
 * El borrador del Registro, con la lista de ficheros SUSTITUIDA por los tres que
 * se le mandan (la del borrador incluye el informe de medidas de mejora).
 */
async function borradorPublico(negocioUrl, id, fase, token) {
    const { origen, row, fase: fz } = await abrir(negocioUrl, id, fase, token);
    const borradorCeeService = require('./borradorCeeService');
    const out = await borradorCeeService.componer(origen, row.id, fz);
    if (out?.borrador?.aplica) {
        const cli = await clienteDe(row);
        const nif = out.borrador.nif || cli?.dni || null;
        const { ficheros } = await ficherosDe(origen, row, fz);
        out.borrador.ficheros = ficheros.map(f => ({
            clave: f.clave, titulo: f.titulo, presente: !!f.file,
            nombreDrive: f.file?.name || null,
            nombreRegistro: f.file ? nombreRegistro(nif, f.file.name) : `${f.titulo} — no está en la carpeta`,
        }));
    }
    return out;
}

/** El borrador en PDF (en la vía pública no vale `/api/pdf/generate`, que pide sesión). */
async function borradorPdfPublico(negocioUrl, id, fase, token) {
    const { origen, row, fase: fz } = await abrir(negocioUrl, id, fase, token);
    const doc = await require('./borradorCeeService').pdf(origen, row.id, fz);
    if (!doc) throw err(404, 'No hay borrador para este registro.');
    return { buffer: doc.buffer, filename: doc.filename };
}

/** Uno de los tres ficheros, ya renombrado. Se pide por CLAVE, nunca por driveId. */
async function ficheroPublico(negocioUrl, id, fase, token, clave) {
    const { origen, row, fase: fz } = await abrir(negocioUrl, id, fase, token);
    if (!FICHEROS.some(f => f.clave === clave)) throw err(400, 'Documento no válido');
    const cli = await clienteDe(row);
    const { ficheros } = await ficherosDe(origen, row, fz);
    const f = ficheros.find(x => x.clave === clave);
    if (!f?.file) throw err(404, `${f?.titulo || 'El fichero'}: no está en la carpeta del CEE`);
    const buffer = await driveService.getFileContent(f.file.id);
    if (!buffer?.length) throw err(404, 'El fichero ya no existe en Drive');
    return { buffer, filename: nombreRegistro(cli?.dni || null, f.file.name), mimeType: f.file.mimeType };
}

/**
 * Lo que DEVUELVE la sede: el justificante de registro (cierra la fase) o el
 * recibo de la tasa (va con los demás ficheros del CEE, como «… – TASA»).
 */
async function subirDevuelto(negocioUrl, id, fase, token, { tipo, buffer, mimetype, nombreOriginal }) {
    const { origen, row, fase: fz, encargo } = await abrir(negocioUrl, id, fase, token);
    const quien = {
        texto: `${encargo?.nombre || 'quien presenta'} (presentación)`,
        usuario: (encargo?.nombre || 'PRESENTACIÓN').toUpperCase(),
    };
    return devolver({ origen, row, fz, encargo, quien }, { tipo, buffer, mimetype, nombreOriginal });
}

/**
 * Lo mismo, desde DENTRO de la casa (sesión de equipo o clave interna): lo que sube
 * la skill `presentar-cee` cuando presenta ella. Corre en el servidor que tiene el
 * WhatsApp conectado, así que los avisos salen como cuando sube el certificador.
 * `quien` dice cómo se cuenta en el historial («Fran (presentación automática)»).
 * `avisar` (la llamada con clave interna: la skill `presentar-cee`): con el CEE
 * INICIAL de un expediente recién registrado, el aviso al cliente y al instalador
 * sale solo (`ceeRegistradoAviso.avisarTrasPresentar`).
 */
async function subirDevueltoInterno(origen, id, fase, { tipo, buffer, mimetype, nombreOriginal, quien, avisar = false }) {
    if (origen !== 'cee_directo' && origen !== 'expediente') throw err(400, 'Negocio no válido.');
    const fz = normFase(fase);
    const row = await cargarFila(origen, id);
    const texto = String(quien || 'BROKERGY').slice(0, 60);
    // `cee_registrado`: el CEE que DEVUELVE el registro con su código (IVACE: logos
    // arriba y «Código E2026VF…») es, en la Comunitat Valenciana, el que se da por
    // bueno: va a la casilla PDF FIRMADO (`_fdo.pdf`) y el del técnico, a OLD.
    // Solo desde dentro de la casa: el enlace público del certificador no lo ofrece.
    if (tipo === 'cee_registrado') {
        if (origen !== 'expediente') throw err(400, 'El CEE registrado solo se guarda así en un expediente.');
        if (!/\.pdf$/i.test(nombreOriginal || '') && mimetype !== 'application/pdf') {
            throw err(400, 'El CEE registrado tiene que ser un PDF.');
        }
        const { subirCae } = require('./cee/subidaCeePublica');
        const r = await subirCae({ expedienteId: row.id, fase: fz, slot: 'pdf', buffer, mimetype: 'application/pdf', quien: { texto, usuario: texto.toUpperCase() } });
        await anotar(origen, row.id, `📄 ${texto} ha puesto el CEE ${fz} con el código del registro como PDF FIRMADO.`, texto.toUpperCase());
        return r;
    }
    return devolver(
        { origen, row, fz, encargo: encargoDe(row, fz), quien: { texto, usuario: texto.toUpperCase() }, avisar },
        { tipo, buffer, mimetype, nombreOriginal },
    );
}

async function devolver({ origen, row, fz, encargo, quien, avisar = false }, { tipo, buffer, mimetype, nombreOriginal }) {
    if (!buffer?.length) throw err(400, 'No ha llegado ningún fichero.');

    if (tipo === 'registro') {
        if (!/\.pdf$/i.test(nombreOriginal || '') && mimetype !== 'application/pdf') {
            throw err(400, 'El justificante de registro tiene que ser un PDF.');
        }
        const { subirCae, subirCeeDirecto } = require('./cee/subidaCeePublica');
        const aviso = require('./ceeRegistradoAviso');
        const avisoAuto = avisar && origen === 'expediente' && fz === 'inicial' && aviso.avisoAutoActivado();
        const r = origen === 'cee_directo'
            ? await subirCeeDirecto({ id: row.id, fase: fz, slot: 'registro', buffer, mimetype, quien })
            : await subirCae({ expedienteId: row.id, fase: fz, slot: 'registro', buffer, mimetype, quien, avisoAutomatico: avisoAuto });
        if (encargo) {
            try { await guardarEncargo(origen, row.id, fz, { ...encargo, registrado_at: new Date().toISOString() }); }
            catch (e) { console.warn('[presentacion-cee] sello de registrado:', e.message); }
        }
        // Solo si ESTA subida es la que lo ha registrado: un justificante repetido no
        // vuelve a escribir a nadie. Un fallo del aviso no tumba la subida: queda en el
        // historial y se reenvía desde el módulo CEE.
        if (avisoAuto && r.registrado && !r.ya_registrado) {
            try { r.aviso_cliente = await aviso.avisarTrasPresentar(row.id, { quien: quien.texto }); }
            catch (e) { console.error('[presentacion-cee] aviso al cliente:', e.message); r.aviso_cliente = { ok: false, reason: e.message }; }
        }
        return r;
    }

    // La ETIQUETA llega después, por la plataforma de notificaciones de la JCCM (skill
    // presentar-cee): va a su casilla, por la misma subida que la del técnico.
    if (tipo === 'etiqueta') {
        if (!/\.pdf$/i.test(nombreOriginal || '') && mimetype !== 'application/pdf') {
            throw err(400, 'La etiqueta tiene que ser un PDF.');
        }
        const { subirCae, subirCeeDirecto } = require('./cee/subidaCeePublica');
        const r = origen === 'cee_directo'
            ? await subirCeeDirecto({ id: row.id, fase: fz, slot: 'etiqueta', buffer, mimetype, quien })
            : await subirCae({ expedienteId: row.id, fase: fz, slot: 'etiqueta', buffer, mimetype, quien });
        await anotar(origen, row.id, `🏷️ ${quien.texto} ha subido la etiqueta energética del CEE ${fz}.`, origen === 'cee_directo' ? null : quien.usuario);
        return r;
    }

    // `tasa` y `otros` (las resoluciones de la JCCM) van al cajón OTROS con su nombre.
    if (tipo === 'tasa' || tipo === 'otros') {
        const ext = (String(nombreOriginal || '').match(/\.[a-z0-9]{2,5}$/i)?.[0] || '.pdf').toLowerCase();
        const base = String(nombreOriginal || '').replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[\\/:*?"<>|]+/g, ' ').trim().slice(0, 80);
        if (tipo === 'otros' && !base) throw err(400, 'Falta el nombre del documento.');
        const nombre = tipo === 'tasa' ? `TASA${ext}` : `${base}${ext}`;
        const texto = tipo === 'tasa' ? `🧾 ${quien.texto} ha subido el recibo de la tasa del CEE ${fz}.`
            : `📄 ${quien.texto} ha subido «${base}» del CEE ${fz}.`;
        if (origen === 'cee_directo') {
            const up = await require('./ceeDirectoUploadService').uploadFile(row, fz, null, buffer, mimetype, { nombreLibre: nombre });
            await anotar(origen, row.id, texto, null);
            return { success: true, name: up.fileName, link: up.link };
        }
        const raiz = await ceeUploadService.resolveDriveFolderId(row);
        if (!raiz) throw err(400, 'El expediente no tiene carpeta de Drive');
        const { id: carpeta } = await ceeUploadService.ensureCeeSectionFolder(raiz, fz);
        const fileName = `${row.numero_expediente || row.id} – ${nombre}`;
        const prev = await driveService.findFileByName(carpeta, fileName);
        if (prev) await driveService.archiveExistingToOld(carpeta, prev, fileName);
        const saved = await driveService.saveFileToFolder(carpeta, fileName, mimetype || 'application/octet-stream', buffer, { throwOnError: true });
        await anotar(origen, row.id, texto, quien.usuario);
        return { success: true, name: fileName, link: saved?.link || null };
    }

    throw err(400, 'Tipo de documento no válido.');
}

module.exports = {
    FICHEROS,
    TUTORIAL_PRESENTAR,
    origenDeUrl,
    elegirFicheros,
    esRevisar,
    firmar,
    tokenValido,
    componerCorreo,
    estado,
    encargar,
    retirar,
    vistaPublica,
    bandejaPublica,
    itemsBandeja,
    plazoDesdeFirma,
    enlaceBandeja,
    correoDeBandeja,
    borradorPublico,
    borradorPdfPublico,
    ficheroPublico,
    subirDevuelto,
    subirDevueltoInterno,
    // Para test_aviso_cee_registrado.js: el disparo del aviso sin cargar la fila.
    devolver,
};
