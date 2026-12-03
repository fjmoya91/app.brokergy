/**
 * Los papeles del PROPIETARIO que algunas comunidades piden para registrar el CEE
 * (regla 255, 01/12/2026). Qué pide cada comunidad y qué va en cada casilla:
 * [utils/registroCeeCcaa.js](../utils/registroCeeCcaa.js).
 *
 *   contexto(id)          → la comunidad, los datos, qué falta y a quién se manda
 *   generarPdf(ctx, clave)→ el PDF relleno con la fecha de HOY, listo para firmar
 *   guardarFirmados(...)  → lo firmado + el DNI, a «1. CEE / CEE INICIAL» y el sello
 *   enviar(id, opts)      → el WhatsApp con el enlace (con `dry_run`, solo el borrador)
 *   alAceptar(id)         → el envío automático al aceptar (flag REGISTRO_CCAA_ENVIO_AUTO)
 *
 * La firma la pone el propietario EN EL MÓVIL, con el mismo asistente que el Convenio
 * de Cesión (`/firmar-registro-cee/:id`): el navegador estampa y rasteriza, y aquí
 * solo llegan los PDF ya firmados y el DNI.
 *
 * El sello vive en `documentacion.registro_ccaa` (clave protegida y en la BLACKLIST
 * de `normalizeData`), con claves PLANAS: se escribe con `merge_expediente_doc_json`,
 * que mezcla un nivel, así que nada anidado que una escritura pueda pisar.
 */

const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts } = require('pdf-lib');
const supabase = require('./supabaseClient');
const driveService = require('./driveService');
const cat = require('../utils/registroCeeCcaa');
const { mergePdfs, dniTwoSidesOnePage, imageToPdf } = require('../utils/dniAnexo');
const { anadirAlHistorial } = require('../utils/historialExpediente');
const { partnerNotifyTargets, PARTNER_CONTACT_FIELDS, contactosDeCliente, saludoPartner } = require('./notifyContacts');

const ADMIN_WA = () => process.env.WHATSAPP_ADMIN_CHAT || '34623926179';

/** Base de los enlaces que salen de la casa: siempre la de producción. */
function baseEnlaces() {
    const f = String(process.env.FRONTEND_URL || '').replace(/\/+$/, '');
    return /^https:\/\//.test(f) ? f : 'https://app.brokergy.es';
}
const enlaceFirma = (id) => `${baseEnlaces()}/firmar-registro-cee/${id}`;

const nombreCompleto = (a, b) => [a, b].map(x => String(x || '').trim()).filter(Boolean).join(' ');

// ── Contexto ─────────────────────────────────────────────────────────────────

async function cargar(expedienteId) {
    const { data: exp, error } = await supabase.from('expedientes')
        .select('id, numero_expediente, estado, cliente_id, oportunidad_id, instalacion, '
            + 'registro:documentacion->registro_ccaa, dni_link:documentacion->>dni_link, '
            + 'certificador_id:cee->>certificador_id, visita:cee->>fecha_visita_cee_inicial, '
            + 'visita_xml:cee->cee_inicial->>fechaVisita, ident:cee->cee_inicial->identificacion')
        .eq('id', expedienteId).maybeSingle();
    if (error) { const e = new Error('BD no disponible'); e.status = 503; throw e; }
    if (!exp) { const e = new Error('Expediente no encontrado'); e.status = 404; throw e; }
    const [{ data: op }, { data: cli }, { data: tec }] = await Promise.all([
        supabase.from('oportunidades')
            .select('id, instalador_asociado_id, prescriptor_id, inputs:datos_calculo->inputs, '
                + 'drive_folder_id:datos_calculo->>drive_folder_id, drive_folder_link:datos_calculo->>drive_folder_link')
            .eq('id', exp.oportunidad_id).maybeSingle(),
        supabase.from('clientes').select('*').eq('id_cliente', exp.cliente_id).maybeSingle(),
        exp.certificador_id
            ? supabase.from('prescriptores').select('razon_social, nombre_responsable, apellidos_responsable, nif_responsable, cif')
                .eq('id_empresa', exp.certificador_id).maybeSingle()
            : Promise.resolve({ data: null }),
    ]);
    return { exp, op: op ? { ...op, datos_calculo: { inputs: op.inputs || {} } } : null, cli, tec };
}

/** «LUIS DICENTA, 41, SAN ANTONIO» → { nombre: 'LUIS DICENTA', numero: '41' }. */
function nombreYNumero(calle) {
    const m = String(calle || '').match(/^(.*?)[,\s]+(?:N[ºO°.]?\s*)?(\d+[A-Z]?)\b(.*)$/i);
    return m ? { nombre: m[1].trim().replace(/,$/, ''), numero: m[2] } : { nombre: String(calle || '').trim(), numero: '' };
}

/**
 * Todo lo que hace falta para rellenar, enviar y firmar. Sin comunidad que pida
 * papeles → `{ comunidad: null }` y nada más.
 */
async function contexto(expedienteId) {
    const { exp, op, cli, tec } = await cargar(expedienteId);
    const dir = cat.direccionInstalacion(exp, op, cli);
    const comunidad = cat.comunidadDe(dir);
    const registro = (exp.registro && typeof exp.registro === 'object') ? exp.registro : {};
    const base = { exp, op, cli, dir, registro, numero: exp.numero_expediente };
    if (!comunidad) return { ...base, comunidad: null, docs: [] };

    const via = cat.partirVia(dir.calle);
    const calle = cat.calleSinLocalidad(via.resto, dir);
    const nyn = nombreYNumero(calle);
    const rc = String(exp.instalacion?.ref_catastral || exp.ident?.refCatastral || op?.datos_calculo?.inputs?.rc || '').trim().toUpperCase();
    // Un PISO es «parte de edificio»: lo dice la RC (sus 4 cifras de cargo ≠ 0001 en
    // una finca con varios) o la calculadora. Ante la duda, edificio completo, que
    // es la vivienda unifamiliar, el caso de casi todas las obras.
    const inputs = op?.datos_calculo?.inputs || {};
    const esPiso = /piso|bloque|plurifamiliar/i.test(String(inputs.tipo_vivienda || inputs.tipoVivienda || ''));

    const nombre = nombreCompleto(cli?.nombre_razon_social, cli?.apellidos);
    const tecNombre = nombreCompleto(tec?.nombre_responsable, tec?.apellidos_responsable) || tec?.razon_social || '';
    const datos = {
        hoy: new Date(),
        visita: cat.fechaCorta(exp.visita || exp.visita_xml),
        propietario: {
            nombre,
            apellidosNombre: cli?.apellidos ? `${String(cli.apellidos).trim()}, ${String(cli.nombre_razon_social || '').trim()}` : nombre,
            nif: String(cli?.dni || '').trim().toUpperCase(),
            sexo: (String(cli?.sexo || '').trim().toUpperCase().match(/^[HM]/) || [])[0] || null,
            // Una SOCIEDAD firma por su representante legal (el Anexo V de la JCCM lo pide aparte).
            empresa: cli?.es_empresa ? {
                cif: String(cli.dni || '').trim().toUpperCase(),
                razon: String(cli.nombre_razon_social || '').trim(),
                representante: {
                    nombre: nombreCompleto(cli.representante_nombre, cli.representante_apellidos),
                    nif: String(cli.representante_dni || '').trim().toUpperCase(),
                },
            } : null,
        },
        tecnico: {
            nombre: tecNombre,
            apellidosNombre: tec?.apellidos_responsable ? `${tec.apellidos_responsable}, ${tec.nombre_responsable}` : tecNombre,
            // En un autónomo el NIF es su CIF (Fran: `nif_responsable` vacío).
            nif: String(tec?.nif_responsable || tec?.cif || '').trim().toUpperCase(),
        },
        inmueble: {
            rc, esPiso, tipoVia: via.tipo || 'CALLE', calle, calleNombre: nyn.nombre, numero: nyn.numero,
            calleCompleta: [via.tipo, calle].filter(Boolean).join(' '),
            cp: dir.cp || '', municipio: (dir.municipio || '').toUpperCase(), provincia: dir.provincia || '', codProv: dir.codProv,
        },
    };

    // Qué falta: lo que no tiene su firmado guardado ni se ha dado por obtenido aparte.
    const docs = comunidad.docs.map(d => ({
        clave: d.clave, titulo: d.titulo, corto: d.corto, enMensaje: d.enMensaje,
        firmado: !!registro[`${d.clave}_link`],
        omitido: !!registro[`${d.clave}_omitido`],
        problema: d.requiere ? d.requiere(datos) : null,
    }));
    const pendientes = docs.filter(d => !d.firmado && !d.omitido);
    return {
        ...base, comunidad: { codigo: comunidad.codigo, nombre: comunidad.nombre, organismo: comunidad.organismo, enOrganismo: comunidad.enOrganismo },
        datos, docs, pendientes, tecnico: tec,
        dniTenemos: !!exp.dni_link,
        faltanDatos: [
            !datos.propietario.nif && 'el DNI del propietario',
            !datos.tecnico.nif && 'el NIF del técnico certificador',
            !rc && 'la referencia catastral',
            !dir.cp && 'el código postal de la instalación',
        ].filter(Boolean),
    };
}

// ── PDF ──────────────────────────────────────────────────────────────────────

function ponerCampo(form, nombre, valor, tamano) {
    let campo;
    try { campo = form.getField(nombre); } catch { return false; }
    const tipo = campo.constructor.name;
    try {
        if (tipo === 'PDFTextField') {
            campo.setText(valor == null ? '' : String(valor));
            if (tamano != null) campo.setFontSize(tamano); // 0 = se encoge hasta caber
        } else if (tipo === 'PDFDropdown') {
            if (valor) {
                const opts = campo.getOptions();
                const v = opts.find(o => o === valor) || opts.find(o => o.toLowerCase() === String(valor).toLowerCase());
                if (v) campo.select(v);
            }
        } else if (tipo === 'PDFCheckBox') {
            valor ? campo.check() : campo.uncheck();
        } else if (tipo === 'PDFRadioGroup') {
            if (valor) campo.select(String(valor)); else campo.clear();
        }
        return true;
    } catch (e) {
        console.warn(`[registro-ccaa] campo ${nombre}:`, e.message);
        return false;
    }
}

/**
 * `flatten` de pdf-lib borra los widgets pero deja sus referencias en el /Annots de la página
 * (Anexo II de la Junta y Anexo V de la JCCM): el PDF abre, pero un lector estricto avisa de
 * objetos que no existen. Se quitan las referencias que ya no apuntan a nada.
 */
function quitarAnotacionesHuerfanas(pdf) {
    const { PDFName, PDFArray, PDFRef } = require('pdf-lib');
    for (const page of pdf.getPages()) {
        const annots = page.node.lookupMaybe(PDFName.of('Annots'), PDFArray);
        if (!annots) continue;
        for (let i = annots.size() - 1; i >= 0; i--) {
            const r = annots.get(i);
            if (r instanceof PDFRef && !pdf.context.lookup(r)) annots.remove(i);
        }
        if (annots.size() === 0) page.node.delete(PDFName.of('Annots'));
    }
}

/**
 * El PDF relleno con los datos del expediente y la fecha de HOY, sin la firma del
 * propietario (la pone el navegador) y, en el acta, con la del técnico ya impresa.
 * Se aplana: lo que firma el cliente es lo que se archiva.
 */
async function generarPdf(ctx, clave) {
    const doc = cat.docDe(cat.COMUNIDADES[ctx.comunidad?.codigo], clave);
    if (!doc) { const e = new Error('Documento no previsto para esta comunidad'); e.status = 404; throw e; }
    const problema = doc.requiere ? doc.requiere(ctx.datos) : null;
    if (problema) { const e = new Error(problema); e.status = 409; throw e; }

    const pdf = await PDFDocument.load(fs.readFileSync(path.join(cat.ASSETS, doc.plantilla)));
    const form = pdf.getForm();
    try { form.deleteXFA(); } catch { /* sin XFA */ }
    for (const n of doc.quitar || []) {
        try { form.removeField(form.getField(n)); } catch { /* ya no está */ }
    }
    const valores = doc.rellenar(ctx.datos);
    for (const [n, v] of Object.entries(valores)) ponerCampo(form, n, v, doc.tamanos?.[n]);
    const helv = await pdf.embedFont(StandardFonts.Helvetica);
    form.updateFieldAppearances(helv);
    form.flatten();
    quitarAnotacionesHuerfanas(pdf);

    if (doc.firmaTecnico) {
        const caja = doc.firmaTecnico;
        const png = await pdf.embedPng(fs.readFileSync(path.join(cat.ASSETS, 'firma_tecnico.png')));
        const k = Math.min(caja.width / png.width, (caja.height * 0.95) / png.height);
        const w = png.width * k, h = png.height * k;
        pdf.getPage(caja.page - 1).drawImage(png, {
            x: caja.x + (caja.width - w) / 2, y: caja.y, width: w, height: h,
        });
    }
    return Buffer.from(await pdf.save());
}

// ── Lo firmado ───────────────────────────────────────────────────────────────

async function carpetaCeeInicial(exp) {
    const ceeUploadService = require('./ceeUploadService');
    const raiz = await ceeUploadService.resolveDriveFolderId(exp);
    if (!raiz) { const e = new Error('El expediente no tiene carpeta de Drive'); e.status = 409; throw e; }
    const cee = await driveService.getOrCreateSubfolder(raiz, '1. CEE');
    return { raiz, inicial: await driveService.getOrCreateSubfolder(cee, 'CEE INICIAL') };
}

async function guardarReemplazando(carpeta, nombre, buffer) {
    try {
        const prev = await driveService.findFileByName(carpeta, nombre);
        if (prev) await driveService.archiveExistingToOld(carpeta, prev, nombre);
    } catch (e) { console.warn('[registro-ccaa] no se pudo archivar el previo:', e.message); }
    return driveService.saveFileToFolder(carpeta, nombre, 'application/pdf', buffer);
}

const idDeDrive = (link) => (String(link || '').match(/[-\w]{25,}/) || [])[0] || null;

/**
 * @param {object} ctx      de `contexto`
 * @param {object} firmados { [clave]: Buffer } los PDF ya firmados por el navegador
 * @param {object} dni      { pdf?: Buffer, frontal?: {buffer,mimetype}, trasero?: {buffer,mimetype} }
 */
async function guardarFirmados(ctx, firmados, dni = {}, { origen = 'asistente' } = {}) {
    const { exp, numero } = ctx;
    const claves = Object.keys(firmados).filter(k => ctx.docs.some(d => d.clave === k));
    if (!claves.length) { const e = new Error('No ha llegado ningún documento firmado'); e.status = 400; throw e; }

    // El DNI: el que llega ahora o, si no llega, el que ya tiene el expediente.
    let dniPdf = null;
    let dniNuevo = false;
    if (dni.pdf) { dniPdf = dni.pdf; dniNuevo = true; }
    else if (dni.frontal && dni.trasero) {
        // Las dos caras en UNA hoja; si alguna no es JPG/PNG, una hoja por cara.
        dniPdf = await dniTwoSidesOnePage(dni.frontal.buffer, dni.trasero.buffer)
            || await mergePdfs(await imageToPdf(dni.frontal.buffer, dni.frontal.mimetype), [await imageToPdf(dni.trasero.buffer, dni.trasero.mimetype)]);
        dniNuevo = true;
    }
    else if (ctx.dniTenemos) {
        try { dniPdf = await driveService.getFileContent(idDeDrive(exp.dni_link)); } catch (e) { console.warn('[registro-ccaa] DNI de Drive:', e.message); }
    }
    if (!dniPdf) { const e = new Error('Falta la copia del DNI: es obligatoria para registrar el certificado'); e.status = 400; throw e; }

    const { raiz, inicial } = await carpetaCeeInicial(exp);
    const sello = { firmado_at: new Date().toISOString(), firma_origen: origen };
    // A QUIÉN autoriza lo firmado (el certificador de ese día). El PDF firmado con el dedo
    // sale rasterizado y su texto no se puede leer: sin esto, al presentar no se sabría si
    // el técnico del papel es el que va en el 02 «Representante» de la sede (JCCM, Anexo V).
    if (ctx.datos?.tecnico?.nif) sello.tecnico_autorizado = { nombre: ctx.datos.tecnico.nombre, nif: ctx.datos.tecnico.nif };
    const recibido = [];
    for (const clave of claves) {
        const doc = cat.docDe(cat.COMUNIDADES[ctx.comunidad.codigo], clave);
        const completo = await mergePdfs(firmados[clave], [dniPdf]);
        const r = await guardarReemplazando(inicial, doc.fichero(numero), completo);
        if (!r?.link) { const e = new Error(`No se pudo guardar ${doc.corto} en Drive`); e.status = 502; throw e; }
        sello[`${clave}_link`] = r.link;
        sello[`${clave}_at`] = sello.firmado_at;
        recibido.push(doc.corto);
    }

    // El DNI nuevo va además a su hueco de siempre («6. ANEXOS CAE»), si no lo había.
    if (dniNuevo && !ctx.dniTenemos) {
        try {
            const anexos = await driveService.getOrCreateSubfolder(raiz, '6. ANEXOS CAE');
            const r = await guardarReemplazando(anexos, `${numero} - DNI.pdf`, dniPdf);
            if (r?.link) {
                const { error } = await supabase.rpc('set_expediente_doc_field', { p_expediente_id: exp.id, p_field: 'dni_link', p_value: r.link });
                if (error) console.warn('[registro-ccaa] dni_link:', error.message);
            }
        } catch (e) { console.warn('[registro-ccaa] DNI a 6. ANEXOS CAE:', e.message); }
    }

    const { error } = await supabase.rpc('merge_expediente_doc_json', { p_expediente_id: exp.id, p_field: 'registro_ccaa', p_value: sello });
    if (error) { const e = new Error('No se pudo sellar el expediente'); e.status = 500; throw e; }
    await anadirAlHistorial(supabase, exp.id, {
        fecha: sello.firmado_at, tipo: 'registro_ccaa', usuario: 'Propietario (enlace)',
        accion: `Firmado para el registro del CEE (${ctx.comunidad.organismo}): ${recibido.join(' + ')} + DNI`,
    }).catch(e => console.warn('[registro-ccaa] historial:', e.message));

    setImmediate(() => {
        const msg = `${numero}: el propietario ha firmado ${recibido.join(' y ')} para registrar el CEE ${ctx.comunidad.enOrganismo}, con su DNI. Está en 1. CEE / CEE INICIAL.`;
        try { require('./whatsappService').sendText(ADMIN_WA(), msg).catch(() => {}); } catch { /* WhatsApp apagado */ }
    });
    return { recibido, sello };
}

// ── Envío ────────────────────────────────────────────────────────────────────

/**
 * A quién se manda: al CLIENTE, que es quien firma (03/12/2026, Fran: «el mensaje de
 * firma le llega al instalador o distribuidor; si tenemos el teléfono y el email del
 * cliente, le debe llegar directamente al cliente»). Por WhatsApp a su contacto de
 * notificaciones (su persona de contacto, si la tiene activa; si no, el titular) y,
 * si tiene email, también por email. SOLO si el cliente no tiene teléfono, el
 * WhatsApp va a los contactos COMERCIALES del instalador para que se lo pase (y el
 * email, si lo hay, sigue yendo al cliente).
 */
async function destinatarios(ctx) {
    const cs = contactosDeCliente(ctx.cli);
    const contacto = ctx.cli?.notificaciones_contacto_activas ? cs.find(c => c.id === 'cli_contacto') : null;
    const conTlf = (contacto?.tlf ? contacto : null) || cs.find(c => c.tlf) || null;
    const conEmail = (contacto?.email ? contacto : null) || cs.find(c => c.id === 'cli' && c.email) || cs.find(c => c.email) || null;
    const email = conEmail ? { to: conEmail.email, nombre: conEmail.nombre, saludo: conEmail.saludo || '' } : null;
    if (conTlf) return { tipo: 'cliente', nombre: conTlf.nombre, saludo: conTlf.saludo || '', tlfs: [conTlf.tlf], email };

    const partnerId = ctx.op?.instalador_asociado_id || ctx.op?.prescriptor_id
        || ctx.exp.instalacion?.instalador_id || null;
    if (partnerId && String(partnerId) !== '1') {
        const { data: p } = await supabase.from('prescriptores').select(PARTNER_CONTACT_FIELDS).eq('id_empresa', partnerId).maybeSingle();
        const t = p ? partnerNotifyTargets(p, 'comercial').filter(x => x.tlf) : [];
        if (t.length) return { tipo: 'instalador', nombre: p.acronimo || p.razon_social, saludo: saludoPartner(p), tlfs: [...new Set(t.map(x => x.tlf))], email };
    }
    if (email) return { tipo: 'cliente', nombre: email.nombre, saludo: email.saludo, tlfs: [], email };
    return { tipo: 'nadie', tlfs: [], email: null };
}

/** El texto del WhatsApp. Sin emojis y sin presentarse (memorias de la casa). */
function mensaje(ctx, dest) {
    const docs = ctx.pendientes.map(d => d.enMensaje || d.corto.toLowerCase());
    const lista = docs.length > 1 ? `${docs.slice(0, -1).join(', ')} y ${docs[docs.length - 1]}` : docs[0];
    const titular = ctx.datos.propietario.nombre;
    const hola = dest.saludo ? `Hola ${dest.saludo},` : 'Hola,';
    // En segunda persona SOLO al propietario; a cualquier otro (el instalador, o un
    // teléfono escrito a mano que no es el del cliente) se le pide que se lo pase.
    const alPropietario = dest.tipo === 'cliente';
    const quien = !alPropietario
        ? `para registrar el certificado energético de la obra de ${titular} (${ctx.numero}) ${ctx.comunidad.enOrganismo}, el propietario tiene que firmar ${lista}. Pásale este enlace, por favor: lo firma desde el móvil con el dedo, en un par de minutos.`
        : `para registrar tu certificado energético (${ctx.numero}) ${ctx.comunidad.enOrganismo} necesitamos que firmes ${lista}. Lo firmas desde el móvil con el dedo, en un par de minutos:`;
    return [
        hola,
        quien,
        enlaceFirma(ctx.exp.id),
        !alPropietario
            ? `Al terminar le pide una foto del DNI por las dos caras: es OBLIGATORIA para poder registrar el certificado.`
            : `Al terminar te pide una foto del DNI por las dos caras: es OBLIGATORIA para poder registrar el certificado.`,
    ].join('\n\n');
}

/**
 * Envía (o, con `dry_run`, solo prepara) el WhatsApp con el enlace de firma.
 * `tlf` sustituye al destinatario elegido (el popup deja cambiarlo). Si es OTRO
 * teléfono, no se sabe quién es: el saludo y el nombre del elegido NO valen (el
 * 02/12/2026 un número a mano para el instalador salía «Hola CRISTIAN, para
 * registrar tu certificado…», 26RES060_291). Entonces el saludo es el que se pase
 * (`saludo`, o ninguno) y el texto va en tercera persona («Pásale este enlace»),
 * salvo `para: 'propietario'`, que le habla de tú.
 */
const ultimos9 = (t) => String(t || '').replace(/\D/g, '').slice(-9);
async function enviar(expedienteId, { dry_run = false, tlf = null, texto = null, saludo = null, para = null, usuario = 'sistema' } = {}) {
    const ctx = await contexto(expedienteId);
    if (!ctx.comunidad) return { ok: false, motivo: 'NO_PROCEDE', detalle: 'La comunidad de la instalación no pide documentos al propietario para registrar el CEE' };
    if (!ctx.pendientes.length) return { ok: false, motivo: 'YA_FIRMADO', detalle: 'Ya está todo firmado' };
    let dest = await destinatarios(ctx);
    const manual = tlf ? String(tlf).replace(/\s+/g, '') : '';
    if (manual && ultimos9(manual).length === 9 && !dest.tlfs.some(t => ultimos9(t) === ultimos9(manual))) {
        dest = {
            tipo: para === 'propietario' ? 'cliente' : 'otro', nombre: '', manual: true,
            saludo: String(saludo || '').trim(), tlfs: [manual], email: dest.email || null,
        };
    } else if (manual) {
        dest.tlfs = [manual];
        if (saludo != null) dest.saludo = String(saludo).trim();
    }
    const msg = (texto && String(texto).trim()) || mensaje(ctx, dest);
    // El email va SIEMPRE al cliente, así que le habla de tú. Si el WhatsApp también
    // es para él (su teléfono, no uno escrito a mano), lleva el mismo texto retocado.
    const mismoCliente = dest.tipo === 'cliente' && !dest.manual;
    const msgEmail = dest.email
        ? (mismoCliente ? msg : mensaje(ctx, { tipo: 'cliente', saludo: dest.email.saludo }))
        : null;
    const borrador = {
        comunidad: ctx.comunidad, docs: ctx.docs, faltanDatos: ctx.faltanDatos,
        destinatario: dest, mensaje: msg, mensajeEmail: msgEmail, enlace: enlaceFirma(ctx.exp.id), enviado_at: ctx.registro.enviado_at || null,
    };
    if (dry_run) return { ok: true, dry_run: true, ...borrador };
    if (!dest.tlfs.length && !dest.email) return { ok: false, motivo: 'SIN_DESTINATARIO', ...borrador };

    const wa = require('./whatsappService');
    const enviados = [];
    for (const t of dest.tlfs) {
        try { await wa.sendText(t, msg); enviados.push(t); }
        catch (e) { console.warn('[registro-ccaa] WhatsApp a', t, e.message); }
    }
    let emailEnviado = null;
    if (dest.email) {
        try {
            const asunto = `${ctx.numero} · Firma para registrar tu certificado energético`;
            await require('./emailService').sendDocumentEmail({
                to: dest.email.to, subject: asunto, title: 'Firma para registrar tu certificado energético',
                message: msgEmail, primaryLink: enlaceFirma(ctx.exp.id), primaryLabel: 'Firmar desde el móvil',
            });
            emailEnviado = dest.email.to;
        } catch (e) { console.warn('[registro-ccaa] email a', dest.email.to, e.message); }
    }
    if (!enviados.length && !emailEnviado) return { ok: false, motivo: dest.tlfs.length ? 'WHATSAPP_FALLO' : 'EMAIL_FALLO', ...borrador };
    const ahora = new Date().toISOString();
    const aQuien = dest.manual
        ? `${dest.tipo === 'cliente' ? 'el propietario' : dest.saludo || 'otra persona'} (teléfono escrito a mano)`
        : `${dest.tipo === 'instalador' ? 'el instalador' : 'el cliente'} ${dest.nombre || ''}`.trim();
    const canales = [
        enviados.length ? `por WhatsApp a ${aQuien}` : null,
        emailEnviado ? `por email al cliente${dest.email.nombre ? ` ${dest.email.nombre}` : ''}` : null,
    ].filter(Boolean).join(' y ');
    await supabase.rpc('merge_expediente_doc_json', {
        p_expediente_id: ctx.exp.id, p_field: 'registro_ccaa',
        p_value: {
            enviado_at: ahora, comunidad: ctx.comunidad.codigo,
            enviado_a: enviados.length ? `${dest.tipo}:${dest.nombre || dest.saludo || enviados[0]}` : `email:${emailEnviado}`,
            ...(emailEnviado ? { email_a: emailEnviado } : {}),
        },
    });
    await anadirAlHistorial(supabase, ctx.exp.id, {
        fecha: ahora, tipo: 'registro_ccaa', usuario,
        accion: `Enviado el enlace de firma para registrar el CEE en ${ctx.comunidad.organismo} (${ctx.pendientes.map(d => d.corto).join(' + ')}) ${canales}`,
    }).catch(() => {});
    return { ok: true, enviados, email: emailEnviado, ...borrador, enviado_at: ahora };
}

/**
 * Al ACEPTAR: si la instalación está en una comunidad que pide papeles, sale el
 * enlace solo — UNA vez (sello `enviado_at`) y nunca para un expediente MIGRADO,
 * que llega con su CEE ya hecho. Detrás de `REGISTRO_CCAA_ENVIO_AUTO=true`
 * (apagado en el `.env` local: local escribe en producción).
 */
async function alAceptar(expedienteId) {
    if (process.env.REGISTRO_CCAA_ENVIO_AUTO !== 'true') return { ok: false, motivo: 'APAGADO' };
    const ctx = await contexto(expedienteId);
    if (!ctx.comunidad) return { ok: false, motivo: 'NO_PROCEDE' };
    if (ctx.registro.enviado_at) return { ok: false, motivo: 'YA_ENVIADO' };
    if (/REVISAR EXPTE|MIGRAD/i.test(String(ctx.exp.estado || ''))) return { ok: false, motivo: 'MIGRADO' };
    const r = await enviar(expedienteId, { usuario: 'automático (aceptación)' });
    console.log(`[registro-ccaa] ${ctx.numero} al aceptar → ${r.ok ? 'enviado' : r.motivo}`);
    return r;
}

module.exports = { contexto, generarPdf, guardarFirmados, destinatarios, mensaje, enviar, alAceptar, enlaceFirma, nombreYNumero };
