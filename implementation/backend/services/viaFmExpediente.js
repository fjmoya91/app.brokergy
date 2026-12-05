// ─── La VÍA DEL FACTOR MULTIPLICADOR de un expediente, en un sitio ────────────
// Lo que antes vivía dentro de routes/expedientes.js (el panel «Vía FM») más el
// SEGUIMIENTO del formulario «¿te interesa el FM?» (regla 267): lo usan las rutas
// del panel, la ruta pública del formulario y el script `fm_formularios.mjs`, así
// que el estado de un documento o de un formulario se calcula UNA vez y con el
// mismo criterio en los tres. Lógica pura de la vía: utils/viaFm.js; numeración:
// expedienteService.cambiarViaFm. Ver
// docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md
// docs/conocimiento/expedientes/el-formulario-fm-te-interesa.md

const crypto = require('crypto');
const supabase = require('./supabaseClient');
const expedienteService = require('./expedienteService');
const viaFm = require('../utils/viaFm');
const fichas = require('../utils/fichas');
const { anadirAlHistorial } = require('../utils/historialExpediente');

const FRONTEND = () => process.env.FRONTEND_URL || 'https://app.brokergy.es';
const urlFormulario = (id, token) => `${FRONTEND()}/fm/${id}?token=${token}`;

// Estado de cada documento que ya cubre OTRO del expediente.
//   firmado · aportado · registrado · borrador · pendiente
//   sin_clausula  Convenio firmado ANTES de pasar a la vía (sin la cláusula del IRPF)
//   sin_ficha_fm  CIFO firmado ANTES de pasar a la vía: es el de la ficha vigente,
//                 hay que regenerarlo como FM y que el instalador lo vuelva a firmar
function estadoDocCubierto(cubre, exp, uploads) {
    const doc = exp.doc || {};
    const seg = exp.seguimiento || {};
    const firmado = (campo) => (doc[campo] ? 'firmado' : null);
    const activada = exp.via_fm?.activada_at || null;
    const esFm = fichas.esNumeroFm(exp.numero_expediente);
    switch (cubre) {
        case 'anexo_i': return firmado('anexo_i_signed_link') || 'pendiente';
        case 'convenio': {
            // Punto 12: el consentimiento del IRPF va en el Convenio de la vía FM. Uno
            // firmado ANTES de pasar a la vía no lo lleva: hay que volver a firmarlo.
            // Y en la VISTA PREVIA (el expediente aún va por la vigente) cualquier
            // Convenio firmado es sin cláusula: solo la lleva el de un número FM.
            if (!doc.anexo_cesion_signed_link) return 'pendiente';
            if (!esFm) return 'sin_clausula';
            const firmadoAt = doc.anexo_cesion_signed_at;
            return activada && (!firmadoAt || firmadoAt < activada) ? 'sin_clausula' : 'firmado';
        }
        case 'convenio_fg': {
            // Punto 13 (RES060_FM en zona D/E): la cláusula del «informado» va en el
            // Convenio desde su V7. Uno enviado (o firmado) antes no la lleva. Un
            // documento suelto ya firmado (el de antes del 30/11/2026) también vale.
            if ((uploads.FM_INFORMADO_FG || []).length) return 'aportado';
            const base = estadoDocCubierto('convenio', exp, uploads);
            if (base !== 'firmado') return base;
            const cuando = doc.anexo_cesion_sent_at || doc.anexo_cesion_signed_at;
            return cuando && String(cuando) >= viaFm.CONVENIO_FG_DESDE ? 'firmado' : 'sin_clausula';
        }
        case 'cifo': {
            // El CIFO de la vía FM sale con SU ficha (RES060_FM…, tipología, cifra FM).
            // Uno firmado antes de pasar a la vía es el de la vigente: no vale (03/12/2026,
            // mismo criterio que el Convenio). Sin `activada_at` (nació FM), vale.
            if (doc.cert_cifo_signed_link) {
                if (!esFm) return 'sin_ficha_fm';
                const at = doc.cert_cifo_signed_at;
                return activada && (!at || at < activada) ? 'sin_ficha_fm' : 'firmado';
            }
            const borradorAt = doc.cert_cifo_drive_at;
            if (doc.cert_cifo_drive_link && esFm && (!activada || (borradorAt && borradorAt >= activada))) return 'borrador';
            return 'pendiente';
        }
        // Punto 1 (tipología y, en D/E, sistema de seguridad): va dentro del CIFO desde
        // el 30/11/2026. Una declaración suelta ya subida también vale.
        case 'cifo_tipologia':
            return (uploads.FM_DECL_INSTALADOR || []).length ? 'aportado' : estadoDocCubierto('cifo', exp, uploads);
        // Punto 3.b (la caldera se queda en preinstalación): va dentro del CIFO desde
        // el 05/12/2026. Una justificación suelta ya subida también vale.
        case 'cifo_preinstalacion':
            return (uploads.FM_JUSTIF_PREINSTALACION || []).length ? 'aportado' : estadoDocCubierto('cifo', exp, uploads);
        // Punto 9 sin boletín (la vivienda no requiere modificar la instalación
        // eléctrica): lo declara el instalador en el CIFO desde el 05/12/2026. Un
        // boletín de BT ya subido también vale.
        case 'cifo_bt':
            return (uploads.FM_BOLETIN_BT || []).length ? 'aportado' : estadoDocCubierto('cifo', exp, uploads);
        case 'anexo_fotografico': return firmado('anexo_fotografico_signed_link') || 'pendiente';
        case 'DOC_RITE': return doc.cert_rite_drive_link || (uploads.DOC_RITE || []).length ? 'aportado' : 'pendiente';
        case 'DOC_FACTURAS': return (doc.facturas || []).length || (uploads.DOC_FACTURAS || []).length ? 'aportado' : 'pendiente';
        // Mismo criterio que `ceeFinalOk` del checklist de validación.
        case 'cee_final': return doc.fecha_registro_cee_final || String(seg.cee_final || '').toUpperCase() === 'REGISTRADO' ? 'registrado' : 'pendiente';
        default: return null;
    }
}

async function cargarViaFm(id) {
    const { data: exp, error } = await supabase
        .from('expedientes')
        .select([
            'id', 'numero_expediente', 'estado', 'lote_id', 'oportunidad_id', 'seguimiento',
            'via_fm:documentacion->via_fm',
            'fm_docs:documentacion->fm_docs',
            'via_fm_formulario:documentacion->via_fm_formulario',
            'facturas:documentacion->facturas',
            'anexo_i_signed_link:documentacion->>anexo_i_signed_link',
            'anexo_cesion_signed_link:documentacion->>anexo_cesion_signed_link',
            'anexo_cesion_signed_at:documentacion->>anexo_cesion_signed_at',
            'anexo_cesion_sent_at:documentacion->>anexo_cesion_sent_at',
            'cert_cifo_signed_link:documentacion->>cert_cifo_signed_link',
            'cert_cifo_signed_at:documentacion->>cert_cifo_signed_at',
            'cert_cifo_drive_link:documentacion->>cert_cifo_drive_link',
            'cert_cifo_drive_at:documentacion->>cert_cifo_drive_at',
            'anexo_fotografico_signed_link:documentacion->>anexo_fotografico_signed_link',
            'cert_rite_drive_link:documentacion->>cert_rite_drive_link',
            'fecha_registro_cee_final:documentacion->>fecha_registro_cee_final',
            'lf_e:cee->cee_final->>emisionesLetra', 'lf_c:cee->cee_final->>epnrLetra',
            'li_e:cee->cee_inicial->>emisionesLetra', 'li_c:cee->cee_inicial->>epnrLetra',
            'li_zona:cee->cee_inicial->>zonaClimatica',
        ].join(', '))
        .eq('id', id)
        .maybeSingle();
    if (error) throw Object.assign(new Error(error.message), { status: 503 });
    if (!exp) return null;
    const { data: op, error: e2 } = await supabase
        .from('oportunidades')
        .select('zona:datos_calculo->>zona, inputs:datos_calculo->inputs, uploads:datos_calculo->reforma_uploads')
        .eq('id', exp.oportunidad_id)
        .maybeSingle();
    if (e2) throw Object.assign(new Error(e2.message), { status: 503 });
    exp.doc = {
        anexo_i_signed_link: exp.anexo_i_signed_link, anexo_cesion_signed_link: exp.anexo_cesion_signed_link,
        anexo_cesion_signed_at: exp.anexo_cesion_signed_at, anexo_cesion_sent_at: exp.anexo_cesion_sent_at,
        cert_cifo_signed_link: exp.cert_cifo_signed_link, cert_cifo_signed_at: exp.cert_cifo_signed_at,
        cert_cifo_drive_link: exp.cert_cifo_drive_link, cert_cifo_drive_at: exp.cert_cifo_drive_at,
        anexo_fotografico_signed_link: exp.anexo_fotografico_signed_link,
        cert_rite_drive_link: exp.cert_rite_drive_link, facturas: Array.isArray(exp.facturas) ? exp.facturas : [],
        fecha_registro_cee_final: exp.fecha_registro_cee_final,
    };
    return { exp, op: op || {} };
}

function respuestaViaFm({ exp, op }) {
    const inputs = op.inputs || {};
    const uploads = op.uploads || {};
    const ficha = fichas.fichaFromNumero(exp.numero_expediente);
    const ctx = viaFm.contextoFm({
        numero: exp.numero_expediente,
        datos: exp.via_fm || {},
        inputs,
        zona: op.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c],
        letrasInicial: [exp.li_e, exp.li_c],
    });
    // Para enseñar lo que pediría ANTES de pasar a la vía, se calcula como si lo fuera.
    // Una RES093 entra como RES060FM con la caldera de reserva (`pasarRes093AFm`): la
    // vista previa es ESA, no la de una hibridación RES09x_FM.
    const deRes093 = !ctx.activa && ficha === 'RES093';
    const datosVista = deRes093 && typeof exp.via_fm?.caldera_retirada !== 'boolean'
        ? { ...(exp.via_fm || {}), caldera_retirada: false } : (exp.via_fm || {});
    const ctxVista = ctx.activa ? ctx : viaFm.contextoFm({
        numero: String(exp.numero_expediente || '')
            .replace(/^(\d{2})RES093_/, '$1RES060FM_')
            .replace(/^(\d{2})(RES060|RES080)_/, '$1$2FM_'),
        datos: datosVista, inputs,
        zona: op.zona || inputs.zona || exp.li_zona || null,
        letrasFinal: [exp.lf_e, exp.lf_c], letrasInicial: [exp.li_e, exp.li_c],
    });
    // Los que GENERA la app: firmado = ya está en su apartado del gestor; borrador =
    // generado y esperando firma (`documentacion.fm_docs`, sin enlace: el panel lo
    // vuelve a maquetar para enseñarlo, y los enlaces de Drive son solo de ADMIN).
    const fmDocs = exp.fm_docs || {};
    const documentos = viaFm.documentosFm(ctxVista).map((d) => {
        const n = d.slot ? (uploads[d.slot] || []).length : 0;
        const b = d.genera ? fmDocs[d.genera] : null;
        // Generado: firmado solo si lo subido es POSTERIOR al borrador de ahora
        // (regenerarlo vuelve a pedir la firma, `firmadoVigente`).
        const estadoGenerado = viaFm.firmadoVigente(uploads[d.slot], b?.drive_at) ? 'firmado' : (b?.drive_at ? 'borrador' : 'pendiente');
        return {
            ...d,
            estado: d.slot
                ? (d.genera ? estadoGenerado : (n ? 'aportado' : 'pendiente'))
                : estadoDocCubierto(d.cubre, exp, uploads),
            ficheros: d.slot ? n : undefined,
            ...(d.genera ? {
                firma: viaFm.GENERADOS_FM[d.genera]?.firma || null,
                borrador: b?.drive_at ? {
                    at: b.drive_at, por: b.por || null, signed_at: b.signed_at || null,
                    // Oferta de mantenimiento: si el cliente elige en su enlace, y qué eligió.
                    elige: viaFm.variantesVigentes(b) != null,
                    decision_cliente: b.decision_cliente || null,
                } : null,
            } : {}),
        };
    });
    // Inicio de la actuación: la PRIMERA factura, sea anticipo, material o lo que
    // sea (regla 93; la marca `motivo_no_inicio` ya no cuenta, Fran 15/11/2026).
    const fechasFact = (exp.doc.facturas || [])
        .map((f) => String(f.fecha_factura || f.fecha || '').slice(0, 10))
        .filter((f) => /^\d{4}-\d{2}-\d{2}$/.test(f)).sort();
    const inicioObra = fechasFact[0] || null;
    const bloqueo = expedienteService.bloqueoCambioVia(exp);
    return {
        numero_expediente: exp.numero_expediente,
        admite: fichas.admiteViaFm(ficha),
        activa: ctx.activa,
        bloqueo,
        contexto: { ...ctxVista, activa: ctx.activa },
        documentos,
        vivienda_habitual: ctxVista.tipologia.clase === 'bloque' ? null
            : viaFm.validarViviendaHabitual(ctxVista.datos.facturas_luz, inicioObra),
        inicio_obra: inicioObra,
        facturas_fuera_de_plazo: viaFm.facturasFueraDePlazo(exp.doc.facturas),
        // El formulario «¿te interesa?» que se le manda al cliente (regla 267): la
        // oferta, su enlace, lo que contestó y en qué punto está. Solo staff.
        formulario: formularioFmVista(exp, bloqueo),
    };
}

/** Lo que el panel enseña del formulario (sin la IP del cliente). */
function formularioFmVista(exp, bloqueo = expedienteService.bloqueoCambioVia(exp)) {
    const f = exp.via_fm_formulario;
    if (!f || typeof f !== 'object' || !f.token) return null;
    return {
        url: urlFormulario(exp.id, f.token),
        oferta: f.oferta || null,
        respuesta: f.respuesta ? { ...f.respuesta, ip: undefined } : null,
        visto_at: f.visto_at || null,
        envios: Array.isArray(f.envios) ? f.envios : [],
        paso_fm: f.paso_fm || null,
        seguimiento: viaFm.estadoFormularioFm(f, { esFm: fichas.esNumeroFm(exp.numero_expediente), bloqueo }),
    };
}

/**
 * Prepara (o actualiza la cifra de) el formulario de un expediente: token propio,
 * oferta sellada con fecha y quién. No envía nada. Lanza con `status`/`codigo`.
 */
async function prepararFormularioFm(id, { hasta_eur, vigente_eur, forzar = false, por = null } = {}) {
    const hasta = Math.round(Number(hasta_eur));
    const vigente = Math.round(Number(vigente_eur));
    if (!Number.isFinite(hasta) || hasta <= 0) throw Object.assign(new Error('Falta la cifra FM (`hasta_eur`)'), { status: 400 });
    if (!Number.isFinite(vigente) || vigente < 0) throw Object.assign(new Error('Falta la cifra vigente (`vigente_eur`)'), { status: 400 });
    if (hasta <= vigente && !forzar) {
        throw Object.assign(new Error('Con el factor multiplicador no gana: no se le ofrece'), { status: 409, codigo: 'FM_NO_GANA' });
    }
    const { data: exp, error: e1 } = await supabase.from('expedientes')
        .select('id, numero_expediente, lote_id, estado, via_fm_formulario:documentacion->via_fm_formulario')
        .eq('id', id).maybeSingle();
    if (e1) throw Object.assign(new Error('La base de datos no responde'), { status: 503 });
    if (!exp) throw Object.assign(new Error('Expediente no encontrado'), { status: 404 });
    const bloqueo = expedienteService.bloqueoCambioVia(exp);
    if (bloqueo && !forzar) throw Object.assign(new Error(bloqueo), { status: 409, codigo: 'FM_BLOQUEADO' });
    const previo = (exp.via_fm_formulario && typeof exp.via_fm_formulario === 'object') ? exp.via_fm_formulario : {};
    const token = (typeof previo.token === 'string' && /^[0-9a-f]{32}$/.test(previo.token))
        ? previo.token : crypto.randomBytes(16).toString('hex');
    const valor = {
        token,
        oferta: { hasta_eur: hasta, vigente_eur: vigente, at: new Date().toISOString(), por },
        creado_at: previo.creado_at || new Date().toISOString(),
    };
    const { error } = await supabase.rpc('merge_expediente_doc_json', { p_expediente_id: exp.id, p_field: 'via_fm_formulario', p_value: valor });
    if (error) throw error;
    return { exp, url: urlFormulario(exp.id, token), oferta: valor.oferta, respuesta: previo.respuesta || null };
}

/**
 * Apunta que el enlace del formulario SALIÓ al cliente (`via_fm_formulario.envios`,
 * más una línea en el historial). Lo llaman el modal de envío del panel, tras el
 * WhatsApp, y el script cuando el envío se hizo por fuera. No envía nada.
 */
async function registrarEnvioFormularioFm(id, envio = {}, por = null) {
    const { data: exp, error } = await supabase.from('expedientes')
        .select('id, numero_expediente, via_fm_formulario:documentacion->via_fm_formulario')
        .eq('id', id).maybeSingle();
    if (error) throw Object.assign(new Error('La base de datos no responde'), { status: 503 });
    if (!exp) throw Object.assign(new Error('Expediente no encontrado'), { status: 404 });
    const f = exp.via_fm_formulario;
    if (!f || !f.token) throw Object.assign(new Error('El formulario aún no está preparado: no hay enlace que enviar'), { status: 409, codigo: 'FM_SIN_ENLACE' });
    const nuevo = viaFm.sanearEnvioFormularioFm(envio, por);
    const envios = [...(Array.isArray(f.envios) ? f.envios : []), nuevo].slice(-20);
    const { error: e2 } = await supabase.rpc('merge_expediente_doc_json', { p_expediente_id: exp.id, p_field: 'via_fm_formulario', p_value: { envios } });
    if (e2) throw e2;
    const a = nuevo.a.length ? ` a ${nuevo.a.join(', ')}` : '';
    const { error: hErr } = await anadirAlHistorial(supabase, exp.id, {
        id: `${Date.now()}_fm_formulario_envio`, tipo: 'sistema', fecha: nuevo.at, usuario: por || 'Sistema',
        texto: `Formulario «¿te interesa el factor multiplicador?» enviado por ${nuevo.canal}${a}.`,
    });
    if (hErr) console.warn('[via-fm formulario] historial:', hErr.message);
    return { envio: nuevo, envios };
}

/**
 * Con el «SÍ» del cliente en el formulario, el expediente PASA A LA VÍA FM solo
 * (Fran, 03/12/2026: «si el cliente pulsa que sí… que quede muy claro que los
 * expedientes pasan a ser FM para luego revisar toda la documentación»).
 * `cambiarViaFm` conserva el correlativo, renombra la carpeta, sella `activada_at`
 * y lo apunta en el historial. Si no se puede (lote, presentado, rechazado, número
 * ocupado) NO lanza: queda apuntado en `via_fm_formulario.paso_fm` con el motivo
 * para que el equipo lo vea en el seguimiento. Un «no» posterior NO lo devuelve a
 * la vigente: eso lo decide el equipo en el panel.
 */
async function pasarAFmPorFormulario(id) {
    const at = new Date().toISOString();
    let paso;
    try {
        const r = await expedienteService.cambiarViaFm(id, { activar: true, usuario: 'CLIENTE (formulario FM)' });
        paso = { at, ok: true, ya_era_fm: !!r.sinCambios, numero_antes: r.oldNumber, numero: r.newNumber };
    } catch (e) {
        paso = { at, ok: false, error: String(e.message || e).slice(0, 300) };
    }
    const { error } = await supabase.rpc('merge_expediente_doc_json', { p_expediente_id: id, p_field: 'via_fm_formulario', p_value: { paso_fm: paso } });
    if (error) console.warn('[via-fm formulario] paso_fm:', error.message);
    return paso;
}

/** Apunta en el historial lo que contestó el cliente (sí o no). */
async function historialRespuestaFormularioFm(id, respuesta) {
    const FACT = { si: 'tiene las facturas de la luz o del gas', buscar: 'va a buscar las facturas de la luz o del gas', no: 'NO tiene las facturas de la luz ni del gas' };
    const MANT = { no: 'no contrata el mantenimiento', si: 'quiere las condiciones del mantenimiento' };
    const partes = respuesta.interesa
        ? [FACT[respuesta.facturas], MANT[respuesta.mantenimiento], respuesta.comentario ? `comenta: «${respuesta.comentario}»` : null].filter(Boolean)
        : [respuesta.comentario ? `comenta: «${respuesta.comentario}»` : null].filter(Boolean);
    const { error } = await anadirAlHistorial(supabase, id, {
        id: `${Date.now()}_fm_formulario_respuesta`, tipo: 'sistema', fecha: respuesta.at, usuario: 'CLIENTE (formulario FM)',
        texto: `Formulario del factor multiplicador: ${respuesta.interesa ? 'LE INTERESA' : 'NO le interesa'}${partes.length ? ` (${partes.join('; ')})` : ''}.`,
    });
    if (error) console.warn('[via-fm formulario] historial respuesta:', error.message);
}

/**
 * El AVISO al equipo cuando un cliente contesta el formulario (Fran, 04/12/2026:
 * «¿a nosotros nos llega algún mensaje de confirmación?»). Hasta ahora solo quedaba
 * en el historial y en el panel. Texto puro, para poder probarlo sin enviar nada.
 * `paso`: lo que devolvió `pasarAFmPorFormulario` (null si no se intentó).
 */
function textoAvisoRespuestaFm({ numero, cliente, respuesta, paso, hastaEur, anexos }) {
    const FACT = { si: 'tiene las facturas de la luz o del gas', buscar: 'va a buscar las facturas de la luz o del gas', no: 'NO tiene las facturas de la luz ni del gas: hay que ayudarle a pedirlas' };
    const MANT = { no: 'no contrata el mantenimiento', si: 'quiere las CONDICIONES del mantenimiento: pasárselas' };
    const eur = Number(hastaEur) > 0 ? `${String(Math.round(Number(hastaEur))).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €` : null;
    const lineas = [`Formulario FM · ${numero}${cliente ? ` · ${cliente}` : ''}`];
    if (respuesta.interesa) {
        lineas.push(`Le INTERESA la vía del factor multiplicador${eur ? ` (hasta ${eur})` : ''}.`);
        lineas.push(`- ${FACT[respuesta.facturas] || 'no dice nada de las facturas de la luz o del gas'}`);
        if (respuesta.mantenimiento) lineas.push(`- ${MANT[respuesta.mantenimiento]}`);
    } else {
        lineas.push('NO le interesa: sigue por la vía de ahora.');
    }
    if (respuesta.comentario) lineas.push(`- Comenta: «${respuesta.comentario}»`);
    if (paso?.ok && paso.numero && !paso.ya_era_fm) lineas.push(`El expediente ya ha pasado a ${paso.numero}.${anexos ? '' : ' Lo siguiente: el Convenio FM y el Anexo A a firma.'}`);
    else if (paso && !paso.ok) lineas.push(`OJO: no se ha podido pasar a FM solo (${paso.error}). Hay que hacerlo desde el panel Vía FM.`);
    if (anexos) lineas.push(...lineasAnexosAuto(anexos));
    return lineas.join('\n');
}

/** Lo que hizo fmAnexosAuto.alAceptar, contado para el equipo (regla 267). */
function lineasAnexosAuto(a) {
    const hora = (iso) => new Date(iso).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
    if (!a.ok) {
        if (/ya se prepararon|ya se envió/.test(a.motivo || '')) return [`Los anexos FM ya estaban enviados (${a.motivo}): no se repiten.`];
        return [`OJO: los anexos FM NO han salido solos: ${a.motivo || 'error desconocido'}. Hay que mandarlos desde Documentación.`];
    }
    const out = [`Anexos a firma, solos: ${(a.docs || []).map((d) => d.etiqueta).join(' y ')} (en Drive, 6. ANEXOS CAE).`];
    if (a.anexoIFirmado) out.push('- El Anexo I ya estaba firmado: sigue valiendo, no se ha mandado el Anexo A.');
    else if (a.bloqueos?.anexo_i) out.push(`- El Anexo A NO ha salido: ${a.bloqueos.anexo_i}. Mandarlo desde Documentación cuando estén.`);
    for (const e of a.errores || []) out.push(`- OJO: ${e}`);
    const env = a.enviado;
    if (env?.ok) out.push('- WhatsApp al cliente ENVIADO: el texto, los PDF y los enlaces de firma y de las facturas de la luz o del gas.');
    else if (env?.programado) out.push(`- El WhatsApp al cliente sale el ${hora(env.programado)} (fuera de 7 a 21 h o WhatsApp sin conectar).`);
    else if (env) out.push(`- OJO: el WhatsApp al cliente NO ha salido (${env.motivo || 'error'}). Mandárselo a mano.`);
    return out;
}

/** Lo manda al WhatsApp de administración, sin esperar ni lanzar. */
function avisarRespuestaFormularioFm(datos) {
    const destino = process.env.WHATSAPP_ADMIN_CHAT;
    if (!destino) return;
    let texto;
    try { texto = textoAvisoRespuestaFm(datos); } catch (e) { console.warn('[via-fm formulario] aviso:', e.message); return; }
    require('./whatsappService').sendText(destino, texto)
        .catch((e) => console.warn('[via-fm formulario] aviso WhatsApp:', e.message));
}

/**
 * El SEGUIMIENTO de todos los formularios: los expedientes con
 * `via_fm_formulario`, con su cliente, la oferta, los envíos y en qué punto están.
 * Sin JSONB enteros (regla 22) y sin la IP ni el margen.
 */
async function listarFormulariosFm() {
    const filas = [];
    for (let d = 0; ; d += 200) {
        const { data, error } = await supabase.from('expedientes')
            .select([
                'id', 'numero_expediente', 'estado', 'lote_id',
                'f:documentacion->via_fm_formulario',
                'activada_at:documentacion->via_fm->>activada_at',
                'clientes!cliente_id(nombre_razon_social, apellidos)',
            ].join(', '))
            .not('documentacion->via_fm_formulario', 'is', null)
            .order('numero_expediente')
            .range(d, d + 199);
        if (error) throw Object.assign(new Error(error.message), { status: 503 });
        filas.push(...(data || []));
        if (!data || data.length < 200) break;
    }
    return filas.filter((e) => e.f && typeof e.f === 'object' && e.f.token).map((e) => {
        const f = e.f;
        const bloqueo = expedienteService.bloqueoCambioVia(e);
        const esFm = fichas.esNumeroFm(e.numero_expediente);
        const cli = e.clientes || {};
        return {
            id: e.id,
            numero_expediente: e.numero_expediente,
            estado: e.estado,
            cliente: [cli.nombre_razon_social, cli.apellidos].filter(Boolean).join(' ') || null,
            es_fm: esFm,
            activada_at: e.activada_at || null,
            url: urlFormulario(e.id, f.token),
            oferta: f.oferta ? { hasta_eur: f.oferta.hasta_eur, vigente_eur: f.oferta.vigente_eur, at: f.oferta.at } : null,
            envios: Array.isArray(f.envios) ? f.envios : [],
            visto_at: f.visto_at || null,
            respuesta: f.respuesta ? { ...f.respuesta, ip: undefined } : null,
            paso_fm: f.paso_fm || null,
            bloqueo,
            seguimiento: viaFm.estadoFormularioFm(f, { esFm, bloqueo }),
        };
    });
}

module.exports = {
    estadoDocCubierto,
    cargarViaFm,
    respuestaViaFm,
    formularioFmVista,
    prepararFormularioFm,
    registrarEnvioFormularioFm,
    pasarAFmPorFormulario,
    historialRespuestaFormularioFm,
    textoAvisoRespuestaFm,
    avisarRespuestaFormularioFm,
    listarFormulariosFm,
    urlFormulario,
};
