const nodemailer = require('nodemailer');
const supabase = require('./supabaseClient');

/**
 * Servicio de email para Brokergy
 * Usa SMTP de Hostinger con la cuenta brokergy@brokergy.es
 */

// ─── Remitente configurable ──────────────────────────────────────────────────
// El nombre visible y la dirección del remitente se pueden editar desde la ficha
// de admin (tabla app_settings). Se autentica SIEMPRE con la cuenta SMTP de
// process.env (SMTP_USER): la dirección "from" debe ser de ese mismo dominio para
// que el correo no caiga en spam. Si no hay valor en BD, se usan los defaults.
const DEFAULT_FROM_NAME = process.env.EMAIL_FROM_NAME || 'BROKERGY · Ingeniería Energética';
const DEFAULT_FROM_ADDRESS = process.env.EMAIL_FROM || process.env.SMTP_USER || 'brokergy@brokergy.es';
const SENDER_TTL_MS = 60 * 1000;
let senderCache = null;
let senderCachedAt = 0;

async function getSender() {
    if (senderCache && (Date.now() - senderCachedAt) < SENDER_TTL_MS) return senderCache;
    let name = DEFAULT_FROM_NAME;
    let address = DEFAULT_FROM_ADDRESS;
    try {
        const { data } = await supabase
            .from('app_settings')
            .select('key, value')
            .in('key', ['email_from_name', 'email_from_address']);
        if (data) {
            const map = Object.fromEntries(data.map(r => [r.key, r.value]));
            if (map.email_from_name) name = map.email_from_name;
            if (map.email_from_address) address = map.email_from_address;
        }
    } catch (err) {
        console.error('[Email] No se pudo leer el remitente configurado, usando defaults:', err.message);
    }
    senderCache = { name, address };
    senderCachedAt = Date.now();
    return senderCache;
}

// Invalida la caché del remitente (se llama tras editar el ajuste en /api/settings)
function invalidateSenderCache() {
    senderCache = null;
    senderCachedAt = 0;
}

const escapeHtml = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');

// Filas de la ficha "Datos del cliente" que reciben los certificadores.
// La dirección de INSTALACIÓN y el domicilio del CLIENTE son cosas distintas:
// el domicilio solo se lista cuando difiere (`certClienteData` lo deja a null si no).
// `full` en false = versión reducida (encargo del CEE final, que ya se envió completa).
const clienteDataRows = (clienteData, { full = true } = {}) => {
    if (!clienteData) return [];
    const link = (href, txt, color) => `<a href="${href}" style="color:${color};text-decoration:none;">${escapeHtml(txt)}</a>`;
    const direccionInstalacion = clienteData.direccionInstalacion || clienteData.direccion;
    return [
        clienteData.nombre ? ['Nombre y apellidos', escapeHtml(clienteData.nombre)] : null,
        full && clienteData.dni ? ['DNI', escapeHtml(clienteData.dni)] : null,
        full && clienteData.tlf ? ['Teléfono', link(`tel:${escapeHtml(clienteData.tlf)}`, clienteData.tlf, BRAND.greenDark)] : null,
        full && clienteData.email ? ['Email', link(`mailto:${escapeHtml(clienteData.email)}`, clienteData.email, BRAND.greenDark)] : null,
        clienteData.refCatastral ? ['Referencia Catastral', escapeHtml(clienteData.refCatastral)] : null,
        direccionInstalacion ? ['Dirección de la instalación', escapeHtml(direccionInstalacion)] : null,
        // Solo sale si quien construye la ficha la aporta (hoy, los CEE directos):
        // en un expediente CAE la zona ya viaja dentro del CIFO y de la ficha.
        clienteData.zonaClimatica ? ['Zona climática (CTE)', escapeHtml(clienteData.zonaClimatica)] : null,
        clienteData.direccionCliente ? ['Domicilio del cliente', escapeHtml(clienteData.direccionCliente)] : null,
    ];
};

// Misma ficha, en texto plano (fallback de los clientes de correo sin HTML).
const clienteDataText = (clienteData) => {
    if (!clienteData) return '';
    const direccionInstalacion = clienteData.direccionInstalacion || clienteData.direccion;
    const rows = [
        clienteData.nombre ? `Cliente: ${clienteData.nombre}` : null,
        clienteData.dni ? `DNI: ${clienteData.dni}` : null,
        clienteData.tlf ? `Tlf: ${clienteData.tlf}` : null,
        clienteData.email ? `Email: ${clienteData.email}` : null,
        clienteData.refCatastral ? `Ref. Catastral: ${clienteData.refCatastral}` : null,
        direccionInstalacion ? `Dirección de la instalación: ${direccionInstalacion}` : null,
        clienteData.zonaClimatica ? `Zona climática (CTE): ${clienteData.zonaClimatica}` : null,
        clienteData.direccionCliente ? `Domicilio del cliente: ${clienteData.direccionCliente}` : null,
    ].filter(Boolean);
    return rows.length ? rows.join('\n') + '\n\n' : '';
};

const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.hostinger.com',
    port: parseInt(process.env.SMTP_PORT || '465'),
    secure: true, // SSL
    auth: {
        user: process.env.SMTP_USER || 'brokergy@brokergy.es',
        pass: process.env.SMTP_PASS,
    },
    tls: {
        rejectUnauthorized: false // Para evitar problemas con certificados en desarrollo
    }
});

// ─── Transporters dedicados (enviar-como) ────────────────────────────────────
// Hostinger NO deja que la cuenta SMTP principal (brokergy@) ponga un `From:` de
// otra dirección del dominio: rechaza el envío ("all recipients were rejected").
// Para enviar REALMENTE desde otra dirección (p.ej. el correo al S.O. desde
// franciscojavier.moya@brokergy.es) hay que autenticarse con ESE buzón. Aquí se
// crea un transporter dedicado por cuenta configurada vía env; si no hay
// credenciales, no se crea y el `from` de esa dirección cae a la cuenta principal.
const altTransporters = {};
if (process.env.LOTE_SO_SMTP_USER && process.env.LOTE_SO_SMTP_PASS) {
    altTransporters[process.env.LOTE_SO_SMTP_USER.toLowerCase()] = nodemailer.createTransport({
        host: process.env.LOTE_SO_SMTP_HOST || process.env.SMTP_HOST || 'smtp.hostinger.com',
        port: parseInt(process.env.LOTE_SO_SMTP_PORT || process.env.SMTP_PORT || '465'),
        secure: true,
        auth: { user: process.env.LOTE_SO_SMTP_USER, pass: process.env.LOTE_SO_SMTP_PASS },
        tls: { rejectUnauthorized: false },
    });
    console.log(`[Email] Transporter dedicado activo para ${process.env.LOTE_SO_SMTP_USER}`);
}

// ─── Errores del SMTP: cuota, temporales y mensaje para el usuario ───────────
// Hostinger limita el buzón a 100 correos/día y responde al DATA con
// `451 4.7.1 Ratelimit "hostinger_out_ratelimit" exceeded`. Es un 4xx (temporal)
// pero la ventana es DIARIA: reintentar no arregla nada y cada intento consume
// otro envío del contador, así que la cuota se distingue del resto de rechazos
// temporales (450/452/421, cortes de red), que sí se reintentan.
const MAX_SEND_ATTEMPTS = 3;
const RETRY_DELAYS_MS = [4000, 12000];
const TRANSIENT_CODES = new Set([421, 450, 451, 452]);
const TRANSIENT_NET_CODES = new Set(['ETIMEDOUT', 'ECONNRESET', 'ECONNECTION', 'ESOCKET', 'EDNS']);

const errText = (err) => `${err?.response || ''} ${err?.message || ''}`.toLowerCase();

function isQuotaError(err) {
    return /ratelimit|sending limit|quota exceeded|too many messages|daily limit/.test(errText(err));
}

function isTransientError(err) {
    return TRANSIENT_CODES.has(err?.responseCode) || TRANSIENT_NET_CODES.has(err?.code);
}

/**
 * Traduce el error del SMTP a algo que el usuario pueda entender en la app,
 * conservando el detalle técnico para los logs (`smtpResponse`, `responseCode`).
 */
function mailError(err) {
    if (!err) return new Error('No se pudo enviar el correo.');
    let texto;
    if (isQuotaError(err)) {
        texto = 'Límite diario de envíos del buzón alcanzado (Hostinger permite 100 correos/día). El correo NO se ha enviado: vuelve a intentarlo cuando se restablezca la cuota.';
    } else if (isTransientError(err)) {
        texto = `El servidor de correo rechazó el envío temporalmente (${err.responseCode || err.code}). Se ha reintentado sin éxito; prueba de nuevo en unos minutos.`;
    } else {
        return err;
    }
    const out = new Error(texto);
    out.code = err.code;
    out.responseCode = err.responseCode;
    out.smtpResponse = err.response;
    out.isQuotaError = isQuotaError(err);
    out.cause = err;
    return out;
}

/**
 * Envía un email genérico
 */
const sendMail = async ({ to, cc, subject, html, text, attachments, replyTo, from: fromOverride }) => {
    const sender = await getSender();
    // Dirección "from" efectiva. Por defecto, el remitente configurado. `fromOverride`
    // (opcional) permite pedir otra dirección (p.ej. el correo al S.O.). Admite string
    // ("addr" o "Nombre <addr>") u objeto { name?, address }.
    let fromName = sender.name;
    let fromAddress = sender.address;
    if (typeof fromOverride === 'string' && fromOverride.trim()) {
        const m = fromOverride.match(/<([^>]+)>/);
        fromAddress = (m ? m[1] : fromOverride).trim();
        if (fromOverride.includes('<')) {
            const nm = fromOverride.split('<')[0].replace(/"/g, '').trim();
            if (nm) fromName = nm;
        }
    } else if (fromOverride && fromOverride.address) {
        fromAddress = fromOverride.address;
        if (fromOverride.name) fromName = fromOverride.name;
    }

    // Selección de transporter: si hay uno dedicado autenticado como `fromAddress`, se
    // usa (puede enviar como sí mismo). Si no, y la dirección NO es la de la cuenta SMTP
    // principal, se revierte al remitente principal para no provocar rechazo del SMTP
    // ("all recipients were rejected") por enviar-como no autorizado.
    const mainUser = (process.env.SMTP_USER || DEFAULT_FROM_ADDRESS).toLowerCase();
    const alt = altTransporters[fromAddress.toLowerCase()];
    let activeTransporter = transporter;
    if (alt) {
        activeTransporter = alt;
    } else if (fromAddress.toLowerCase() !== mainUser && fromAddress.toLowerCase() !== sender.address.toLowerCase()) {
        console.warn(`[Email] Sin cuenta SMTP dedicada para "${fromAddress}"; se envía desde ${sender.address}. Configura LOTE_SO_SMTP_USER/PASS para enviar realmente desde esa dirección.`);
        fromAddress = sender.address;
        fromName = sender.name;
    }
    const from = `"${fromName}" <${fromAddress}>`;

    // `cc` admite string o array. Se descartan los vacíos y los que ya estén en `to`,
    // para no mandar el mismo correo dos veces a la misma persona.
    const toList = (Array.isArray(to) ? to : [to]).filter(Boolean).map(e => String(e).trim().toLowerCase());
    const ccList = (Array.isArray(cc) ? cc : [cc])
        .filter(Boolean)
        .map(e => String(e).trim())
        .filter(e => !toList.includes(e.toLowerCase()));

    const payload = {
        from,
        to,
        cc: ccList.length ? ccList : undefined,
        replyTo: replyTo || undefined,
        subject,
        html,
        text: text || subject,
        attachments
    };

    let lastError = null;
    for (let intento = 1; intento <= MAX_SEND_ATTEMPTS; intento++) {
        try {
            const info = await activeTransporter.sendMail(payload);
            console.log(`[Email] Enviado a ${to}${ccList.length ? ` (cc: ${ccList.join(', ')})` : ''}: ${info.messageId}`);
            return { success: true, messageId: info.messageId };
        } catch (error) {
            lastError = error;
            console.error(`[Email] Error enviando a ${to} (intento ${intento}/${MAX_SEND_ATTEMPTS}): [${error.code}] ${error.message}`);
            if (error.response) console.error(`[Email] SMTP response: ${error.response}`);

            // Cuota agotada: reintentar es inútil (la ventana es diaria) y cada
            // intento gasta otro envío del contador. Se corta en seco.
            if (isQuotaError(error) || !isTransientError(error) || intento === MAX_SEND_ATTEMPTS) break;

            const espera = RETRY_DELAYS_MS[intento - 1] || 5000;
            console.warn(`[Email] Rechazo temporal; reintentando en ${Math.round(espera / 1000)}s…`);
            await new Promise(r => setTimeout(r, espera));
        }
    }
    throw mailError(lastError);
};

const verifySmtp = () => transporter.verify();

/**
 * Buzón ALTERNATIVO desde el que se puede reenviar cuando el principal agota su
 * cuota diaria. Solo existe si hay credenciales propias de esa cuenta
 * (LOTE_SO_SMTP_USER/PASS): sin transporter dedicado, Hostinger rechaza el
 * "enviar-como" y sendMail revertiría al remitente principal — o sea, no
 * serviría de nada. Devuelve null si no hay ninguno configurado.
 */
function getFallbackSender() {
    const alt = Object.keys(altTransporters)[0] || null;
    if (!alt) return null;
    const principal = (process.env.SMTP_USER || DEFAULT_FROM_ADDRESS).toLowerCase();
    return alt === principal ? null : alt;
}

/**
 * Respuesta HTTP homogénea cuando falla un envío. Si el fallo es por CUOTA y hay
 * buzón alternativo, se marca `quotaExceeded` + `fallbackFrom` para que el
 * frontend pueda ofrecer el reenvío desde el otro buzón.
 */
function emailErrorResponse(res, err, mensajeBase = 'No se pudo enviar el correo.') {
    const quotaExceeded = !!err?.isQuotaError;
    const fallbackFrom = quotaExceeded ? getFallbackSender() : null;
    return res.status(500).json({
        error: mensajeBase,
        message: err?.message || mensajeBase,
        quotaExceeded,
        fallbackFrom,
    });
}

/**
 * Envía email de recuperación de contraseña con plantilla HTML Brokergy
 */
const sendPasswordResetEmail = async (to, resetLink, userName) => {
    const subject = 'Recupera tu contraseña — Brokergy';
    
    const html = brandEmailShell({
        preheader: 'Restablece la contraseña de tu cuenta Brokergy.',
        title: 'Recupera tu contraseña',
        pill: null,
        contentHtml:
            (userName ? emailP(`Hola <strong>${escapeHtml(userName.toUpperCase())}</strong>,`) : '') +
            emailP('Hemos recibido una solicitud para restablecer la contraseña de tu cuenta en Brokergy. Si no realizaste esta solicitud, simplemente ignora este correo.', { color: BRAND.muted }) +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;"><tr><td align="center">${emailButton(resetLink, 'Restablecer Contraseña')}</td></tr></table>` +
            emailBox(
                emailP('⏳ Este enlace expira en <strong>1 hora</strong>.', { size: 13, color: BRAND.muted, mb: 0, center: true }),
                { mb: 18 }
            ) +
            emailP(`Si el botón no funciona, copia y pega este enlace en tu navegador:<br><a href="${resetLink}" style="color:${BRAND.greenDark};text-decoration:none;word-break:break-all;">${resetLink}</a>`, { size: 12, color: BRAND.muted, mb: 0, center: true }),
        footerNote: `Brokergy Analytics &copy; ${new Date().getFullYear()}`,
        firma: false,
    });

    const text = `Recuperar Contraseña — Brokergy\n\n${userName ? `Hola ${userName},\n\n` : ''}Hemos recibido una solicitud para restablecer tu contraseña. Haz clic en el siguiente enlace:\n\n${resetLink}\n\nEste enlace expira en 1 hora.\n\nSi no solicitaste este cambio, ignora este correo.\n\nBrokergy Analytics`;

    return sendMail({ to, subject, html, text });
};

/**
 * Envía un resumen de propuesta al lead cuando elige "enviar por email"
 * en el funnel público. No requiere PDF, solo los números clave.
 */
const sendLeadSummaryEmail = async ({
    to, nombre, idOportunidad,
    cae = 0, irpf = 0, neta = 0, ahorro = 0,
    uploadLink = null,
    type = 'completa', isReforma = false,
    fuelLabel = null, co2 = 0,
    presupuestoEstimado = false, partner = null,
    edadCaldera = null, timeline = null,
}) => {
    const { productNoun, fuelDependPhrase, urgencyLine, presupuestoNote, AHORRO_LOW_THRESHOLD } = require('./leadMessages');
    const fmtEur = (n) => `${new Intl.NumberFormat('es-ES', { maximumFractionDigits: 0, useGrouping: 'always' }).format(Math.abs(Number(n) || 0))} €`;
    const primerNombre = (nombre || '').split(' ')[0] || 'cliente';
    const total = Number(cae) + Number(irpf);
    const esSuave = type === 'suave';
    const prod = productNoun(isReforma);            // 'tu reforma' | 'el cambio a aerotermia'
    const partnerName = partner && partner.nombre ? partner.nombre : null;
    // El cliente es del instalador → el contacto del email es el del instalador.
    const partnerContact = partnerName
        ? [partner.tel, partner.email || 'info@brokergy.es'].filter(Boolean).join(' · ')
        : null;

    // La nota de presupuesto estimado sale de la MISMA fuente que la propuesta de la
    // app (leadMessages → frontend/…/presupuestoEstimado.js), así que se resuelve
    // aquí: se usa dos veces, en el HTML y en el texto plano.
    const notaPresupuesto = presupuestoEstimado
        ? await presupuestoNote(partner, { conIrpf: Number(irpf) > 0 })
        : '';

    // Asunto según tipo / co-branding
    const subject = esSuave
        ? `Hemos recibido tu solicitud — ${idOportunidad}`
        : (partnerName
            ? `Tu propuesta de ayudas con ${partnerName} — ${idOportunidad}`
            : `Tu propuesta de ayudas — ${idOportunidad}`);

    const cobrandHeader = partnerName
        ? emailP(`en colaboración con <strong style="color:${BRAND.orangeDark};">${escapeHtml(partnerName)}</strong>`, { size: 13, color: BRAND.muted, mb: 16, center: true })
        : '';

    const subtitle = esSuave
        ? `Hemos recibido tu solicitud para ${prod}`
        : (isReforma ? 'Tu estimación de ayudas por la reforma' : 'Tu estimación de ayudas energéticas');

    // ── Bloque de cifras (solo propuesta completa) ──
    const ahorroLabel = isReforma ? 'Ahorro en factura' : 'Ahorro en calefacción';
    const showAhorro = Number(ahorro) >= AHORRO_LOW_THRESHOLD;
    const urg = urgencyLine(edadCaldera, timeline);

    const cifrasBlock = esSuave ? '' : (
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;"><tr>
           <td width="48%" valign="top" style="background:${BRAND.greenTint};border:1px solid ${BRAND.green};border-radius:12px;padding:16px;text-align:center;">
             <div style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:1px;color:${BRAND.greenDark};margin-bottom:6px;">Ayuda total estimada</div>
             <div style="font-size:26px;font-weight:800;color:${BRAND.greenDark};">${fmtEur(total)}</div>
             <div style="font-size:10px;color:${BRAND.greenDark};margin-top:4px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">incluye CAE${Number(irpf) > 0 ? ' + IRPF' : ''}</div>
           </td>
           <td width="4%"></td>
           <td width="48%" valign="top" style="background:${BRAND.orangeTint};border:1px solid ${BRAND.orange};border-radius:12px;padding:16px;text-align:center;">
             <div style="font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:1px;color:${BRAND.orangeDark};margin-bottom:6px;">Tu inversión neta</div>
             <div style="font-size:26px;font-weight:800;color:${BRAND.orangeDark};">${fmtEur(neta)}${presupuestoEstimado ? '<span style="font-size:15px;">*</span>' : ''}</div>
             <div style="font-size:10px;color:${BRAND.orangeDark};margin-top:4px;font-weight:700;text-transform:uppercase;letter-spacing:1px;">tras todas las ayudas</div>
           </td>
         </tr></table>` +
        (presupuestoEstimado ? emailP(`* ${escapeHtml(notaPresupuesto)}`, { size: 11, color: BRAND.muted, mb: 18 }) : '') +
        emailBox(
            emailDataTable([
                ['Bono Energético CAE', `<span style="color:${BRAND.greenDark};">${fmtEur(cae)}</span>`],
                Number(irpf) > 0 ? ['Deducción en el IRPF', `<span style="color:${BRAND.greenDark};">${fmtEur(irpf)}</span>`] : null,
                showAhorro ? [ahorroLabel, `${fmtEur(ahorro)}/año`] : null,
                ['Ayuda total estimada', `<span style="color:${BRAND.greenDark};">${fmtEur(total)}</span>`],
            ]),
            { mb: showAhorro && !urg ? 22 : 12 }
        ) +
        (!showAhorro ? emailP(`Además, ganas en confort estable todo el año y dejas de depender ${fuelDependPhrase(fuelLabel)} y de sus subidas de precio.`, { size: 12, color: BRAND.muted, mb: urg ? 10 : 22 }) : '') +
        (urg ? emailP(urg, { size: 12, color: BRAND.orangeDark, mb: 22 }) : '')
    );

    // ── Bloque suave (mensaje sin cifras) ──
    const suaveBlock = esSuave ? emailBox(
        emailP('Un técnico revisará tu expediente', { bold: true, mb: 8, center: true }) +
        emailP('Lo estudiará un especialista y te contactará lo antes posible para darte una propuesta de ayudas a tu medida.', { size: 13, color: BRAND.muted, mb: 0, center: true }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    const uploadBlock = uploadLink ? emailBox(
        emailP(`📸 ${esSuave ? 'Adelanta el proceso' : 'Ayúdanos a afinar tu propuesta'}`, { bold: true, mb: 6, center: true }) +
        emailP('Sube algunas fotos de tu vivienda e instalación actual. 2 minutos desde el móvil.', { size: 12, color: BRAND.muted, mb: 14, center: true }) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${emailButton(uploadLink, 'Subir fotos y documentos')}</td></tr></table>`,
        { bg: BRAND.greenTint, border: BRAND.green, mb: 22 }
    ) : '';

    const nextStepBlock = emailBox(
        (esSuave ? '' : emailP('Un técnico de Brokergy revisará tu expediente y te contactará en breve con la propuesta definitiva.', { size: 13, color: BRAND.muted, mb: 6, center: true })) +
        emailP(`Ref: <strong style="color:${BRAND.orangeDark};font-family:monospace;">${escapeHtml(idOportunidad)}</strong>`, { size: 11, color: BRAND.muted, mb: 0, center: true }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 0 }
    );

    const html = brandEmailShell({
        preheader: subtitle,
        title: 'Tu simulación',
        pill: esSuave ? PILL.neutral('Solicitud recibida') : PILL.info('Estimación de ayudas'),
        contentHtml:
            cobrandHeader +
            emailP(`¡Hola, ${escapeHtml(primerNombre)}!`, { size: 18, bold: true, mb: 6 }) +
            emailP(subtitle, { color: BRAND.muted, mb: 22 }) +
            cifrasBlock + suaveBlock + uploadBlock + nextStepBlock,
        footerNote: (partnerName ? `en colaboración con ${escapeHtml(partnerName)}${partnerContact ? ' · ' + escapeHtml(partnerContact) : ''}<br>` : '') + 'Estimación teórica sujeta a verificación técnica.',
    });

    const text = esSuave
        ? `Hemos recibido tu solicitud para ${prod}.\n\nHola ${primerNombre},\n\nUn técnico revisará tu expediente y te contactará lo antes posible para darte una propuesta de ayudas a tu medida.\n${uploadLink ? `\nPuedes adelantar el proceso subiendo fotos aquí: ${uploadLink}\n` : ''}\nRef: ${idOportunidad}\n\nBrokergy · brokergy.es`
        : `Tu propuesta de Brokergy${partnerName ? ` (en colaboración con ${partnerName})` : ''}\n\nHola ${primerNombre},\n\nAquí tienes tu estimación de ayudas para ${prod}:\n\nBono CAE: ${fmtEur(cae)}\n${Number(irpf) > 0 ? `Deducción IRPF: ${fmtEur(irpf)}\n` : ''}Ayuda total: ${fmtEur(total)}\nTu inversión neta: ${fmtEur(neta)}\n${showAhorro ? `${ahorroLabel}: ${fmtEur(ahorro)}/año\n` : ''}${presupuestoEstimado ? `\n${notaPresupuesto}\n` : ''}\nRef: ${idOportunidad}\n\nBrokergy · brokergy.es`;

    return sendMail({ to, subject, html, text, replyTo: partner && partner.email ? partner.email : undefined });
};

/**
 * Envía la propuesta en PDF al cliente por correo
 */
// `cc`: cuando la propuesta va a DOS personas de la misma empresa (el comercial y
// su compañero), sale UN solo correo con copia real. Dos correos idénticos por
// separado no son una copia: quien tiene que contestar no ve que el otro lo
// tiene, y se contesta por duplicado (misma regla que el envío al instalador).
const sendProposalEmail = async ({ to, cc = null, userName, pdfBuffer, tableImageBase64, summaryData, customMessage = null, from = null }) => {
    const isB2B = summaryData.mode === 'PARTNER' || summaryData.mode === 'INSTALADOR';
    // Saludo/intro por defecto (cuando no hay mensaje editado en el popup de envío).
    const greetingHtml =
        emailP(`¡Hola, ${escapeHtml(userName || (isB2B ? 'equipo' : 'cliente'))}!`, { size: 20, bold: true, mb: 20 }) +
        (isB2B ? emailP(`Te adjuntamos la propuesta de ayudas para el expediente de vuestro cliente <strong>${escapeHtml(summaryData.clienteName || '')}</strong> (Exp. ${escapeHtml(summaryData.id)}).`, { color: BRAND.muted }) : '');
    const subject = isB2B
        ? `Propuesta cliente ${summaryData.clienteName || ''} [Exp. ${summaryData.id}] — Brokergy`
        : `Propuesta Bono Energético CAE — Brokergy (${summaryData.id})`;

    // El nombre del adjunto lleva la VERSIÓN cuando hay más de una, y es el
    // mismo con el que sale por WhatsApp: dos ficheros idénticos de nombre y
    // distintos de contenido en la bandeja del cliente son indistinguibles.
    // (La marca va además impresa dentro del documento — el nombre del fichero
    // se pierde en cuanto lo abre.)
    const attachments = [
        {
            filename: `Propuesta_Brokergy_${summaryData.id}${summaryData.version > 1 ? `_v${summaryData.version}` : ''}.pdf`,
            content: pdfBuffer
        }
    ];

    let tableHtml = summaryData.htmlTable || '';
    
    // Si tenemos imagen de la tabla (captura real), la adjuntamos y la mostramos DESPUÉS o EN VEZ DE
    if (tableImageBase64 && tableImageBase64.includes('base64')) {
        attachments.push({
            filename: 'resumen-ahorro.png',
            content: tableImageBase64.split('base64,')[1],
            encoding: 'base64',
            cid: 'summary-table'
        });
        // Si hay captura real, la preferimos sobre el HTML generado (es más fiel)
        tableHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 22px;"><tr><td style="border-radius:12px;overflow:hidden;border:1px solid ${BRAND.border};"><img src="cid:summary-table" alt="Resumen Ahorro" style="width:100%;display:block;"></td></tr></table>`;
    }

    const proposalUrl = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/api/public/propuesta/${summaryData.urlId || summaryData.id}`;
    const firmaUrl = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/firma/${summaryData.urlId || summaryData.id}`;

    const casosHtml = summaryData.isBoth ? (
        emailP('Tal y como acordamos, te adjunto la simulación de las ayudas para tu proyecto, presentando las siguientes opciones para tu vivienda:', { color: BRAND.muted, mb: 20 }) +
        emailBox(
            emailP('Opción 1: Solo aerotermia', { size: 13, bold: true, color: BRAND.orangeDark, mb: 10 }) +
            emailP(`Ayuda directa Bono CAE de <strong>${summaryData.fAero.caeBonus}</strong>. Sumando deducciones IRPF (${summaryData.fAero.irpfDeduction}), alcanzarías un total de:`, { size: 14, color: BRAND.muted, mb: 12 }) +
            emailP(summaryData.fAero.totalAyuda, { size: 20, bold: true, mb: 0 }),
            { mb: 15 }
        ) +
        emailBox(
            emailP('Opción 2: Mejora de envolvente', { size: 13, bold: true, color: BRAND.orangeDark, mb: 10 }) +
            emailP(`En este caso, la ayuda del Bono CAE asciende a <strong>${summaryData.f80.caeBonus}</strong>. Sumando las deducciones del IRPF (${summaryData.f80.irpfDeduction}), el total llegaría a:`, { size: 14, color: BRAND.muted, mb: 12 }) +
            emailP(summaryData.f80.totalAyuda, { size: 24, bold: true, color: BRAND.orangeDark, mb: 0 }),
            { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
        )
    ) : summaryData.isOnlyReforma ? (
        emailP('Tal y como acordamos, te adjunto la simulación de las ayudas para tu expediente de Reforma Energética, donde detallamos los ahorros que puedes obtener.', { color: BRAND.muted, mb: 15 }) +
        emailP(`🔹 <strong>Bono Energético:</strong> Podrías obtener una ayuda de <strong style="color:${BRAND.orangeDark};font-size:19px;">${summaryData.f80.caeBonus}</strong> gestionada a través de BROKERGY.`, { color: BRAND.muted, mb: 15 }) +
        emailP(`Además, el importe estimado de deducciones en el IRPF sería de <strong style="color:${BRAND.greenDark};">${summaryData.f80.irpfDeduction}</strong>.`, { color: BRAND.muted, mb: 15 }) +
        emailBox(
            emailP('Resumen total de ayudas', { size: 13, bold: true, color: BRAND.orangeDark, center: true, mb: 5 }) +
            emailP(`Hasta ${summaryData.f80.totalAyuda}`, { size: 30, bold: true, center: true, mb: 0 }),
            { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
        )
    ) : (
        emailP('Ya hemos podido realizar los cálculos de las ayudas a las que puedes optar para tu instalación de aerotermia.', { color: BRAND.muted, mb: 15 }) +
        emailP(`🔹 <strong>Bono Energético:</strong> Podrías obtener una ayuda de <strong style="color:${BRAND.orangeDark};font-size:19px;">${summaryData.caeBonus}</strong> gracias al Bono Energético BROKERGY.`, { color: BRAND.muted, mb: 15 }) +
        emailP(`Además, si en tu caso puedes acogerte a las deducciones en el IRPF, el importe estimado sería de <strong style="color:${BRAND.greenDark};">${summaryData.irpfDeduction}</strong>.`, { color: BRAND.muted, mb: 15 }) +
        emailBox(
            emailP('Resumen total de ayudas', { size: 13, bold: true, color: BRAND.orangeDark, center: true, mb: 5 }) +
            emailP(`Hasta ${summaryData.totalAyuda}`, { size: 30, bold: true, center: true, mb: 0 }),
            { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
        )
    );

    // El recordatorio se dice SIEMPRE que se menciona una deducción —y las tres
    // ramas de arriba lo hacen—, tanto en B2B como en B2C: antes solo salía para
    // el cliente directo (!isB2B) y el partner se quedaba sin matizar nada.
    const irpfNote = emailP(
        isB2B
            ? '💡 Recordatorio: para las deducciones del IRPF el cliente debe ser propietario de la vivienda y contar con retenciones aplicables. Nosotros dejaremos toda la parte técnica preparada para su solicitud.'
            : '💡 Recordatorio: para las deducciones del IRPF debes ser propietario de la vivienda y contar con retenciones aplicables. Nosotros dejaremos toda la parte técnica preparada para tu solicitud.',
        { size: 13, color: BRAND.muted, mb: 22 }
    );

    const pasosHtml = emailHeading('Pasos a seguir:') +
        (isB2B
            ? emailList([
                'El cliente debe <strong>aceptar el presupuesto de instalación</strong>.',
                'El cliente debe <strong>aceptar la propuesta</strong> adjunta en PDF. Es vital presentar el CEE Inicial antes de cualquier factura para no perder las ayudas.',
              ], { size: 14 }) + emailP('Podéis compartir este enlace de firma directamente con el cliente:', { size: 14, color: BRAND.muted })
            : emailList([
                '<strong>Aceptar el presupuesto</strong> al instalador.',
                '<strong>Aceptar la propuesta</strong> adjunta en PDF. Es vital presentar el Certificado Inicial antes de cualquier factura para asegurar las deducciones fiscales.',
              ], { size: 14 }));

    // UNA acción principal (regla 164): la que cierra el trato es FIRMAR, y va en
    // naranja; ver la propuesta queda como secundaria (blanca con borde).
    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;"><tr><td align="center" style="padding-bottom:12px;">${emailButton(firmaUrl, `✍️ ${isB2B ? 'Enlace de firma para el cliente' : 'Aceptar y firmar'}`, BRAND.orange)}</td></tr><tr><td align="center">${emailOutlineButton(proposalUrl, '📄 Ver propuesta online')}</td></tr></table>`;

    // Caja destacada con el total. Cuando hay mensaje personalizado, es lo ÚNICO
    // que se conserva de los bloques automáticos: el resto (casos, recordatorio
    // de IRPF, pasos a seguir) ya lo cuenta el propio mensaje, y repetirlo era lo
    // que hacía que el correo se leyera como dos emails pegados.
    const totalDestacado = (summaryData.isBoth || summaryData.isOnlyReforma)
        ? summaryData.f80?.totalAyuda
        : summaryData.totalAyuda;
    const resumenBox = totalDestacado ? emailBox(
        emailP('Resumen total de ayudas', { size: 13, bold: true, color: BRAND.orangeDark, center: true, mb: 5 }) +
        emailP(`Hasta ${totalDestacado}`, { size: 30, bold: true, center: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    // Mensaje editado en el popup de envío: es un texto pensado para WhatsApp, así
    // que se MAQUETA (epígrafes, viñetas, negritas, enlaces reales) y la caja del
    // total se cuela detrás del epígrafe "Resumen total de las ayudas". Antes se
    // volcaba en un <p white-space:pre-wrap> y encima se repetían debajo todos los
    // bloques automáticos: el correo se leía como dos emails pegados.
    const customMessageHtml = customMessage
        ? waTextToEmailHtml(customMessage, { insertHtml: resumenBox, afterHeading: /resumen total/i })
        : '';

    const cuerpoHtml = customMessage
        ? customMessageHtml + tableHtml + botonesHtml
        : greetingHtml + casosHtml + irpfNote + tableHtml + pasosHtml + botonesHtml +
          emailP(`Quedo a ${isB2B ? 'vuestra' : 'tu'} disposición para cualquier duda o aclaración.`, { size: 14, color: BRAND.muted, center: true, mb: 0 });

    const html = brandEmailShell({
        preheader: isB2B ? `Propuesta para ${summaryData.clienteName || 'vuestro cliente'} (Exp. ${summaryData.id}).` : 'Aquí tienes tu propuesta de ayudas energéticas.',
        title: 'Tu propuesta',
        pill: PILL.info('Propuesta de ayudas'),
        contentHtml: cuerpoHtml,
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    // Versión texto plano: si hay mensaje personalizado, ese mismo texto (sin los
    // asteriscos ni guiones bajos de WhatsApp) para que ambas versiones digan lo mismo.
    const text = customMessage
        ? String(customMessage).replace(/\*([^*\n]+)\*/g, '$1').replace(/_([^_\n]+)_/g, '$1')
        : isB2B
        ? `¡Hola, ${userName}!\n\nAdjuntamos la propuesta para vuestro cliente ${summaryData.clienteName || ''} (Exp. ${summaryData.id}).\n\nEnlace de firma para el cliente: ${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/firma/${summaryData.urlId || summaryData.id}\n\nBROKERGY · Ingeniería Energética`
        : `¡Hola, ${userName}!\n\nYa hemos calculado las ayudas para tu instalación de aerotermia.\n\n🔹 Bono Energético CAE: ${summaryData.caeBonus}\n🔹 Deducciones IRPF: ${summaryData.irpfDeduction}\n(Para las deducciones del IRPF debes ser propietario de la vivienda y contar con retenciones aplicables)\n\nResumen total ayudas: Hasta ${summaryData.totalAyuda}\n\nPasos a seguir:\n1. Aceptar presupuesto al instalador.\n2. Aceptar propuesta adjunta.\n\n📄 Ver propuesta online:\n${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/api/public/propuesta/${summaryData.urlId || summaryData.id}\n\nPuedes firmar directamente aquí: ${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/firma/${summaryData.urlId || summaryData.id}\n\nQuedo a tu disposición.\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, cc, subject, html, text, attachments, from });
};

/**
 * Envía el email de confirmación tras recibir la aceptación de la propuesta
 */
// Lo que se le pide al cliente para el CEE inicial al aceptar. MISMA redacción que
// los dos WhatsApp de aceptación (routes/public.js) y que los CEE directos
// (ceeDirectoDocsService.lineasPeticion): el cliente recibe los dos canales a la
// vez y no pueden pedirle cosas distintas. `tu`: false = lo lee su persona de contacto.
//
// `caldera` = lo que dice `reformaUploadService.calderaPendiente` (reconciliado con
// Drive): solo se pide la foto que FALTA. Pedírsela a quien ya la mandó al simular
// hace dudar de si llegó, y se vuelve a subir. Con `null` (no se pudo comprobar)
// se pide con la coletilla "si no nos la has enviado ya", que es lo prudente.
const lineaCalderaAceptacion = (caldera, tu = true) => {
    if (!caldera) return `Foto de la caldera actual y de su placa de características (bien legible), si no nos la ${tu ? 'has' : 'habéis'} enviado ya.`;
    const que = caldera.esCaldera ? 'la caldera actual' : 'el equipo de calefacción actual';
    if (caldera.caldera && caldera.placa) return `Foto de ${que} y de su placa de características (bien legible).`;
    if (caldera.caldera) return `Foto de ${que}: la de su placa ya la tenemos.`;
    if (caldera.placa) return `Foto de la placa de características de ${que}, que se lea bien: la del aparato ya la tenemos.`;
    return null;
};
// Dos bloques y no una lista corrida: lo IMPRESCINDIBLE para poder hacer el CEE
// inicial y lo que AYUDA si lo tiene. Mezclados, los planos o el CEE anterior se
// leían con el mismo peso que las fotos de las fachadas, y quien no tenía planos
// daba por hecho que no podía mandar nada (decisión del usuario, 2026-09-30).
const documentacionAceptacion = (tu = true, caldera = null) => ({
    necesarios: [
        `Fotos de cada pared de la vivienda que dé a la calle o a un patio, con la pared ENTERA en la foto y sus ventanas a la vista: necesitamos saber cuántas ventanas hay y a qué lado da cada una. Si ${tu ? 'te' : 'os'} resulta más fácil, vale también un vídeo corto recorriendo la vivienda.`,
        lineaCalderaAceptacion(caldera, tu),
        `Si ${tu ? 'vas' : 'se van'} a cambiar ventanas o aislamiento, fotos de cómo están ahora y el presupuesto.`,
    ].filter(Boolean),
    ayuda: [
        'Planos de la vivienda o un croquis de la distribución.',
        'El certificado energético (CEE) anterior de la vivienda, solo si ya existe uno. Es opcional: nosotros presentaremos uno nuevo igualmente.',
    ],
});
/** Las dos listas en texto plano (WhatsApp / email en texto), con viñeta. */
const documentacionAceptacionTexto = (tu = true, caldera = null, vineta = '•') => {
    const d = documentacionAceptacion(tu, caldera);
    const l = (arr) => arr.map(x => `${vineta} ${x}`).join('\n');
    return { necesarios: l(d.necesarios), ayuda: l(d.ayuda) };
};

// ── CEE APORTADO por el cliente (regla 256, utils/ceeAportado.js) ──────────────
// Fran, 02/12/2026 (26RES060_328): con su CEE inicial dado por bueno NO se le piden
// las fotos de las paredes, el vídeo ni los planos (son para hacerlo nosotros). Se le
// pide lo que hace FAVORABLE el expediente: del CEE, el registro, el XML y la etiqueta
// (del inicial y del final), y las fotos del expediente (caldera antes; máquinas
// nuevas con sus placas, caldera retirada y facturas después). Dos bloques: lo de
// AHORA y lo de AL TERMINAR LA OBRA. Sin el aviso de «no factures hasta que
// presentemos el CEE»: su CEE inicial ya está registrado, antes de la obra.
const introCeeAportado = (tu = true, ceeAportado = null) => {
    const fecha = ceeAportado?.fecha ? `, de fecha ${ceeAportado.fecha}` : '';
    return tu
        ? `Como Certificado de Eficiencia Energética (CEE) inicial usamos el que nos has aportado${fecha}, así que no hace falta hacer otro ni que nos mandes fotos o vídeos de la casa para el certificado.`
        : `Como Certificado de Eficiencia Energética (CEE) inicial usamos el que aportó el cliente${fecha}, así que no hace falta hacer otro ni mandarnos fotos o vídeos de la vivienda para el certificado.`;
};
// `reforma`: solo en un RES080 se piden las fotos de la envolvente que cambia.
const documentacionCeeAportado = (tu = true, caldera = null, { reforma = false } = {}) => ({
    ahora: [
        `Del CEE inicial: el justificante de registro en la Junta, el archivo .xml y la etiqueta energética. Si no ${tu ? 'los tienes' : 'los tenéis'}, ${tu ? 'pídeselos' : 'pedídselos'} al técnico que lo hizo.`,
        lineaCalderaAceptacion(caldera, tu),
        reforma ? `Fotos de las ventanas, la cubierta o la fachada que ${tu ? 'vas' : 'se van'} a cambiar, tal y como están ahora.` : null,
    ].filter(Boolean),
    despues: [
        'Fotos de la máquina nueva de fuera y de la de dentro, cada una con otra foto de su placa de características (que se lea el número de serie).',
        caldera?.hay === false ? null
            : caldera?.esCaldera === false
                ? 'Foto del sitio donde estaba el equipo de calefacción antiguo, ya retirado.'
                : 'Foto del sitio donde estaba la caldera, ya retirada.',
        'Las facturas de la obra.',
        'El CEE final, hecho por el técnico al terminar la obra: el PDF firmado, el justificante de registro, el archivo .xml y la etiqueta energética.',
    ].filter(Boolean),
});
const documentacionCeeAportadoTexto = (tu = true, caldera = null, vineta = '•', opts = {}) => {
    const d = documentacionCeeAportado(tu, caldera, opts);
    const l = (arr) => arr.map(x => `${vineta} ${x}`).join('\n');
    return { ahora: l(d.ahora), despues: l(d.despues) };
};

// `titular`: solo cuando lo recibe la PERSONA DE CONTACTO del cliente (o el partner
// que lleva la relación): entonces la propuesta aceptada es la de ese titular.
// `revisaAgente`: el agente revisa lo que ya tenemos y pide solo lo que falte
// (aceptacionAgente.js), así que no va la lista genérica de documentos.
const sendAcceptanceNotificationEmail = async ({ to, userName, numeroExpediente, uploadLink, titular = null, caldera = null, revisaAgente = false, ceeAportado = null }) => {
    const subject = `Aceptación recibida [Exp ${numeroExpediente || ''}] — Brokergy`;
    // Con el CEE del cliente (regla 256), otro correo: ni «lo preparamos nosotros» ni
    // el aviso de las facturas, y la lista es la del expediente.
    if (ceeAportado) return sendAcceptanceCeeAportado({ to, userName, numeroExpediente, uploadLink, titular, caldera, ceeAportado });
    const docsAcept = documentacionAceptacion(!titular, caldera);
    const docsAceptTxt = documentacionAceptacionTexto(!titular, caldera, '-');
    const revision = revisaAgente ? require('./aceptacionAgente').acuseRevision(!titular) : null;

    const whatsAppLink = `https://wa.me/34623926179?text=${encodeURIComponent(titular
        ? `Hola, soy ${userName}. Os envío la documentación del expediente ${numeroExpediente || 'A consultar'} de ${titular}.`
        : `Hola, soy ${userName}. Mi número de expediente es ${numeroExpediente || 'A consultar'}. Aquí envío la documentación solicitada.`)}`;

    const html = brandEmailShell({
        preheader: titular ? `${titular} ha aceptado la propuesta.` : 'Hemos recibido la aceptación de tu propuesta.',
        title: 'Aceptación recibida',
        pill: PILL.success('Aceptación recibida'),
        contentHtml:
            emailP(`¡Hola, ${escapeHtml(userName || 'cliente')}!`, { size: 20, bold: true, mb: 20 }) +
            emailP(titular
                ? `Hemos recibido correctamente la aceptación de la propuesta de <strong>${escapeHtml(titular)}</strong>. <strong>Muchas gracias por confiar en Brokergy.</strong>`
                : 'Hemos recibido correctamente la aceptación de tu propuesta. <strong>Muchas gracias por confiar en Brokergy.</strong>', { color: BRAND.muted, mb: 15 }) +
            (numeroExpediente ? emailBox(emailP(`${titular ? 'El' : 'Tu'} número de expediente asignado es: <strong style="color:${BRAND.orangeDark};">${escapeHtml(numeroExpediente)}</strong>`, { mb: 0 }), { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }) : '') +
            emailP(revision
                ? `A partir de este momento nos ponemos con el <strong>Certificado de Eficiencia Energética (CEE)</strong>: de prepararlo y presentarlo nos encargamos nosotros. ${escapeHtml(revision)}`
                : 'A partir de este momento nos ponemos con el <strong>Certificado de Eficiencia Energética (CEE)</strong>: de prepararlo y presentarlo nos encargamos nosotros. Para poder hacerlo cuanto antes necesitamos la documentación de abajo — en cuanto la tengamos, nos ponemos manos a la obra.', { color: BRAND.muted, mb: 15 }) +
            emailBox(
                emailP('⚠️ Muy importante antes de empezar la obra', { size: 14, bold: true, color: BRAND.orangeDark, mb: 10 }) +
                emailP('No dejes que te presenten ninguna factura de la obra hasta que te avisemos con un <strong>nuevo mensaje confirmando que el CEE ya está presentado</strong> — es la condición para no perder la ayuda.', { size: 14, color: BRAND.text, mb: 10 }) +
                emailP('Si pasan unos días sin noticias nuestras, o si tenéis prisa por facturar, escríbenos sin problema: hablando se entiende la gente, y preferimos que preguntes antes de que se cuele una factura.', { size: 13, color: BRAND.muted, mb: 0 }),
                { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
            ) +
            (revision ? '' :
            emailBox(
                emailP('📁 Para poder hacer el CEE inicial necesitamos', { size: 14, bold: true, color: BRAND.orangeDark, mb: 6 }) +
                emailP('Sin esto no podemos preparar el certificado, y sin certificado la ayuda no sale adelante.', { size: 13, color: BRAND.muted, mb: 12 }) +
                emailList(docsAcept.necesarios, { mb: 16 }) +
                emailP('Además, nos sirve de ayuda si lo tienes:', { size: 14, bold: true, color: BRAND.text, mb: 10 }) +
                emailList(docsAcept.ayuda, { mb: 0 }),
                { mb: 22 }
            ) +
            emailP('No hace falta que nos lo envíes todo de una sola vez; puedes mandarlo poco a poco conforme lo vayas recopilando.', { size: 14, color: BRAND.muted, mb: 15 }) +
            emailP('<strong>Importante:</strong> procura que las fotos tengan buena luz y que las placas de características se vean perfectamente, para evitar retrasos en la tramitación.', { size: 14, color: BRAND.orangeDark, mb: 22 })) +
            emailHeading(revision ? 'Si ya tienes algo a mano, puedes enviarlo por:' : 'Puedes enviarlo por:', { mb: 15 }) +
            (uploadLink ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;"><tr><td align="center">${emailButton(uploadLink, '📂 Subir documentación aquí')}</td></tr></table>` : '') +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;"><tr>
               <td width="48%" style="background:${BRAND.soft};border:1px solid ${BRAND.border};border-radius:10px;padding:15px;text-align:center;">
                 <div style="font-size:11px;text-transform:uppercase;color:${BRAND.muted};font-weight:800;margin-bottom:5px;">Email</div>
                 <a href="mailto:info@brokergy.es?subject=${encodeURIComponent(`Documentación Expediente ${numeroExpediente || ''}`)}" style="color:${BRAND.text};text-decoration:none;font-weight:700;font-size:14px;">info@brokergy.es</a>
               </td>
               <td width="4%"></td>
               <td width="48%" style="background:${BRAND.greenTint};border:1px solid ${BRAND.green};border-radius:10px;padding:15px;text-align:center;">
                 <div style="font-size:11px;text-transform:uppercase;color:${BRAND.greenDark};font-weight:800;margin-bottom:5px;">WhatsApp</div>
                 <a href="${whatsAppLink}" style="color:${BRAND.text};text-decoration:none;font-weight:700;font-size:14px;">623 926 179</a>
               </td>
             </tr></table>` +
            (revision ? '' : emailP('En cuanto recibamos la documentación, continuaremos con la tramitación de tu expediente.', { size: 14, color: BRAND.muted, center: true, mb: 0 })),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    const text = revision
        ? `¡Hola, ${userName}!\n\nHemos recibido correctamente la aceptación de tu propuesta. Muchas gracias.\n\n${numeroExpediente ? `Tu número de expediente es: ${numeroExpediente}\n\n` : ''}A partir de ahora nos ponemos con el Certificado de Eficiencia Energética (CEE): de prepararlo y presentarlo nos encargamos nosotros. ${revision}\n\nMUY IMPORTANTE ANTES DE EMPEZAR LA OBRA: no dejes que te presenten ninguna factura hasta que te avisemos con un nuevo mensaje confirmando que el CEE ya está presentado — es la condición para no perder la ayuda. Si pasan unos días sin noticias nuestras, o si tenéis prisa por facturar, escríbenos sin problema: preferimos que preguntes antes de que se cuele una factura.\n\n${uploadLink ? `Si ya tienes algo a mano, puedes subirlo aquí:\n${uploadLink}\n\nO también p` : `Si ya tienes algo a mano, p`}uedes enviarlo por:\nEmail: info@brokergy.es\nWhatsApp: 623 926 179\n\nUn saludo,\nEquipo BROKERGY`
        : `¡Hola, ${userName}!\n\nHemos recibido correctamente la aceptación de tu propuesta. Muchas gracias.\n\n${numeroExpediente ? `Tu número de expediente es: ${numeroExpediente}\n\n` : ''}A partir de ahora nos ponemos con el Certificado de Eficiencia Energética (CEE): de prepararlo y presentarlo nos encargamos nosotros. Para poder hacerlo cuanto antes necesitamos la documentación de abajo.\n\nMUY IMPORTANTE ANTES DE EMPEZAR LA OBRA: no dejes que te presenten ninguna factura hasta que te avisemos con un nuevo mensaje confirmando que el CEE ya está presentado — es la condición para no perder la ayuda. Si pasan unos días sin noticias nuestras, o si tenéis prisa por facturar, escríbenos sin problema: preferimos que preguntes antes de que se cuele una factura.\n\nPara poder hacer el CEE inicial necesitamos (sin esto no podemos preparar el certificado):\n${docsAceptTxt.necesarios}\n\nAdemás, nos sirve de ayuda si lo tienes:\n${docsAceptTxt.ayuda}\n\n${uploadLink ? `Puedes subir tu documentación directamente aquí:\n${uploadLink}\n\nO también p` : `P`}uedes enviarlo por:\nEmail: info@brokergy.es\nWhatsApp: 623 926 179\n\nUn saludo,\nEquipo BROKERGY`;

    return sendMail({ to, subject, html, text });
};

/** El acuse de aceptación cuando el CEE inicial es el que aportó el cliente (regla 256). */
const sendAcceptanceCeeAportado = async ({ to, userName, numeroExpediente, uploadLink, titular = null, caldera = null, ceeAportado = null }) => {
    const tu = !titular;
    const subject = `Aceptación recibida [Exp ${numeroExpediente || ''}] — Brokergy`;
    const docs = documentacionCeeAportado(tu, caldera, { reforma: !!ceeAportado?.reforma });
    const docsTxt = documentacionCeeAportadoTexto(tu, caldera, '-', { reforma: !!ceeAportado?.reforma });
    const intro = introCeeAportado(tu, ceeAportado);
    const html = brandEmailShell({
        preheader: titular ? `${titular} ha aceptado la propuesta.` : 'Hemos recibido la aceptación de tu propuesta.',
        title: 'Aceptación recibida',
        pill: PILL.success('Aceptación recibida'),
        contentHtml:
            emailP(`¡Hola, ${escapeHtml(userName || 'cliente')}!`, { size: 20, bold: true, mb: 20 }) +
            emailP(titular
                ? `Hemos recibido correctamente la aceptación de la propuesta de <strong>${escapeHtml(titular)}</strong>. <strong>Muchas gracias por confiar en Brokergy.</strong>`
                : 'Hemos recibido correctamente la aceptación de tu propuesta. <strong>Muchas gracias por confiar en Brokergy.</strong>', { color: BRAND.muted, mb: 15 }) +
            (numeroExpediente ? emailBox(emailP(`${titular ? 'El' : 'Tu'} número de expediente asignado es: <strong style="color:${BRAND.orangeDark};">${escapeHtml(numeroExpediente)}</strong>`, { mb: 0 }), { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }) : '') +
            emailP(escapeHtml(intro), { color: BRAND.muted, mb: 15 }) +
            emailBox(
                emailP(`📁 Para ${tu ? 'tu' : 'el'} expediente necesitamos`, { size: 14, bold: true, color: BRAND.orangeDark, mb: 10 }) +
                emailP('Ahora:', { size: 14, bold: true, color: BRAND.text, mb: 8 }) +
                emailList(docs.ahora, { mb: 16 }) +
                emailP('Al terminar la obra:', { size: 14, bold: true, color: BRAND.text, mb: 8 }) +
                emailList(docs.despues, { mb: 0 }),
                { mb: 22 }
            ) +
            emailP('<strong>Importante:</strong> procura que las fotos tengan buena luz y que las placas de características se vean perfectamente, para evitar retrasos en la tramitación.', { size: 14, color: BRAND.orangeDark, mb: 22 }) +
            emailHeading('Puedes enviarlo por:', { mb: 15 }) +
            (uploadLink ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:20px;"><tr><td align="center">${emailButton(uploadLink, '📂 Subir documentación aquí')}</td></tr></table>` : '') +
            emailP('O por email a <strong>info@brokergy.es</strong> o WhatsApp al <strong>623 926 179</strong>.', { size: 14, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });
    const text = `¡Hola, ${userName}!\n\nHemos recibido correctamente la aceptación de ${titular ? `la propuesta de ${titular}` : 'tu propuesta'}. Muchas gracias.\n\n${numeroExpediente ? `${titular ? 'El' : 'Tu'} número de expediente es: ${numeroExpediente}\n\n` : ''}${intro}\n\nPara ${tu ? 'tu' : 'el'} expediente necesitamos:\n\nAhora:\n${docsTxt.ahora}\n\nAl terminar la obra:\n${docsTxt.despues}\n\n${uploadLink ? `Puedes subirlo aquí:\n${uploadLink}\n\nO también p` : 'P'}uedes enviarlo por:\nEmail: info@brokergy.es\nWhatsApp: 623 926 179\n\nUn saludo,\nEquipo BROKERGY`;
    return sendMail({ to, subject, html, text });
};

/**
 * Envía anexos (Anexo I, Anexo Cesión, etc.) por correo
 */
// `buttonLabel` — texto del botón del enlace que se extrae del mensaje. Por defecto
// es el de los anexos del expediente; los envíos de lote lo cambian (p.ej. la oferta
// de verificación manda "Firmar la oferta").
// `pillLabel` — texto de la etiqueta de estado. Por defecto "Documentación"; los
// envíos que piden una acción concreta dicen cuál ("Firmar Oferta de Verificación").
// `preheader` — línea de vista previa en la bandeja (junto al asunto). Por defecto
// habla de "tu expediente"; los envíos de LOTE no van de un expediente.
const sendAnnexEmail = async ({ to, cc, userName, attachments, customMessage, summaryData, from, buttonLabel, pillLabel, preheader }) => {
    const docType = summaryData?.docType || 'Documentación';
    const subject = `${docType} — Brokergy (${summaryData.id})`;
    
    // Extraer el enlace de firma para renderizarlo como BOTÓN centrado (no texto).
    const firmaUrl = (customMessage || '').match(/https?:\/\/[^\s]+/)?.[0] || null;
    const bodyMsg = firmaUrl ? String(customMessage).replace(firmaUrl, '').replace(/\n{3,}/g, '\n\n').trim() : customMessage;
    // Convertir formato WhatsApp (*bold*) a HTML (<b>bold</b>)
    const formattedMessage = bodyMsg ? escapeHtml(bodyMsg).replace(/\*(.*?)\*/g, '<b>$1</b>') : null;
    const attachCount = Array.isArray(attachments) ? attachments.length : 0;
    const firmaButton = firmaUrl
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:4px 0 22px 0;"><tr><td align="center">${emailButton(firmaUrl, buttonLabel || '🖊️ Firmar / subir mis anexos', BRAND.orange)}</td></tr></table>`
        : '';

    const html = brandEmailShell({
        preheader: preheader || `${docType} de tu expediente ${summaryData.id}.`,
        title: docType,
        pill: pillLabel ? PILL.warning(pillLabel, '🖊️') : PILL.info('Documentación'),
        contentHtml:
            emailP(formattedMessage || `Hola, ${escapeHtml(userName || 'cliente')}. Adjuntamos la documentación solicitada relativa a tu expediente ${escapeHtml(summaryData.id)}.`, { pre: true, mb: firmaButton ? 8 : 22 }) +
            firmaButton +
            (attachCount ? emailP(`📎 Se adjunta${attachCount > 1 ? 'n' : ''} ${attachCount} archivo(s) a este correo.`, { size: 12, color: BRAND.muted, center: true, mb: 22 }) : '') +
            emailP('Quedamos a tu disposición para cualquier duda o aclaración.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    const text = customMessage || `Hola ${userName},\n\nAdjuntamos la documentación solicitada (${docType}) para tu expediente ${summaryData.id}.\n\nQuedamos a tu disposición.\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, cc, subject, html, text, attachments, from });
};

/**
 * Notifica a la administración (ADMIN) de que un distribuidor ha aceptado una oportunidad.
 */
const sendAdminNotificationEmail = async ({ numeroExpediente, clientName, address, distributorName, installerName, notes, expedienteId }) => {
    const to = 'franciscojavier.moya.s2e2@gmail.com';
    const subject = `${numeroExpediente || 'S/N'} – ACEPTACION DE EXPEDIENTE`;
    const deepLink = `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}?exp=${numeroExpediente || ''}`;

    const html = brandEmailShell({
        preheader: `${clientName || 'Un cliente'} ha aceptado la propuesta — expediente ${numeroExpediente || 'nuevo'}.`,
        title: 'Aceptación de expediente',
        pill: PILL.success('Expediente aceptado'),
        contentHtml:
            emailP('¡Hola BROKERGY!', { size: 16, mb: 20 }) +
            emailP(`El cliente <strong>${escapeHtml(clientName || 'S/N')}</strong> ha firmado y aceptado la propuesta desde el portal público. Se ha generado un nuevo expediente automáticamente.`, { color: BRAND.muted, mb: 22 }) +
            emailBox(emailDataTable([
                ['Expediente', `<span style="color:${BRAND.orangeDark};">${escapeHtml(numeroExpediente || 'PENDIENTE')}</span>`],
                ['Cliente', escapeHtml(clientName || 'S/N')],
                ['Dirección', escapeHtml(address || 'S/N')],
                ['Instalador', escapeHtml(installerName || 'No asignado')],
                notes ? ['Notas', `<em>"${escapeHtml(notes)}"</em>`] : null,
            ]), { mb: 22 }) +
            emailP('Debes ponerte en contacto con el cliente para iniciar el expediente para realizar el Certificado de Eficiencia Energética.', { color: BRAND.muted, mb: 22 }) +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${emailButton(deepLink, '🚀 Gestionar expediente', BRAND.orange)}</td></tr></table>`,
        footerNote: 'Sistema Automático Brokergy',
        firma: false,
    });

    const text = `ACEPTACIÓN DE EXPEDIENTE: ${numeroExpediente}\n\nDistribuidor: ${distributorName}\nCliente: ${clientName}\nDirección: ${address}\nInstalador: ${installerName}\n\nAcceso directo: ${deepLink}`;

    return sendMail({ to, subject, html, text });
};

const sendCertificadorNotificationEmail = async ({
    to, certName, expedienteNum, clienteName, clienteData,
    ficha, tipoActuacion,
    ceeFolderLink, portalLink, ackLink, encargoLink = null,
    // RES060/RES093/TER100
    demandaPerM2,       // kWh/m²·año (q_net)
    superficieRef,      // m²
    // RES080
    ahorroObjetivo,     // kWh/año
    // Prioridad y mensaje libre del admin
    priority = 'normal',
    adminMessage = null,
    // Cuerpo del mensaje totalmente editado en el modal (sustituye al saludo + intro)
    customMessage = null,
}) => {
    const isReforma = ficha === 'RES080';
    const tipoLabel = tipoActuacion || (isReforma ? 'REFORMA' : ficha === 'RES093' ? 'HIBRIDACIÓN' : ficha === 'TER173' ? 'HIBRIDACIÓN TERCIARIO' : ficha === 'TER100' ? 'AEROTERMIA TERCIARIO' : 'AEROTERMIA');
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const isUrgent = priority === 'urgent';
    const subject = `${isUrgent ? '🚨 URGENTE — ' : ''}“${expedienteNum} ENCARGO CEE (${tipoLabel}) – “${clienteUpper}”`;

    const adminMessageHtml = (adminMessage && !customMessage) ? emailBox(
        emailP('💬 Mensaje de Brokergy', { size: 11, bold: true, color: BRAND.orangeDark, mb: 8 }) +
        emailP(escapeHtml(adminMessage), { size: 14, pre: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    // Bloque de saludo + introducción. Si el admin ha editado el mensaje en el modal,
    // ese texto sustituye al saludo/intro por defecto (manteniendo el resto de la plantilla).
    const introBlockHtml = customMessage
        ? emailP(escapeHtml(customMessage), { pre: true, mb: 16 })
        : (
            emailP(`Hola ${escapeHtml(certName || 'técnico')}!`, { size: 19, bold: true, mb: 6 }) +
            emailP(`Te asignamos el expediente <strong style="color:${BRAND.orangeDark};">${escapeHtml(expedienteNum)}</strong>${clienteName ? ` del cliente <strong>${escapeHtml(clienteName)}</strong>` : ''} para la emisión del Certificado de Eficiencia Energética.`, { color: BRAND.muted, mb: 16 }) +
            emailP('A continuación encontrarás las <strong>directrices técnicas</strong> que debes tener en cuenta para que los valores del certificado sean compatibles con la propuesta comercial presentada al cliente:', { color: BRAND.muted, mb: 22 })
        );

    const directrizHtml = isReforma ? emailBox(
        emailP('⚡ Directriz Técnica — RES080', { size: 11, bold: true, color: BRAND.orangeDark, mb: 6 }) +
        emailP(`Para garantizar el éxito del expediente, el ahorro energético certificado debe situarse, como <strong>objetivo de seguridad</strong>, <strong>por encima</strong> de los <strong style="color:${BRAND.orangeDark};">${ahorroObjetivo ? Math.round(ahorroObjetivo).toLocaleString('es-ES') + ' kWh/año' : '—'}</strong> estimados en la propuesta comercial.`, { size: 14, color: BRAND.muted, mb: 12 }) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
           <td width="${demandaPerM2 ? '48%' : '100%'}" valign="top" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:8px;padding:14px;text-align:center;">
             <div style="font-size:11px;color:${BRAND.muted};text-transform:uppercase;letter-spacing:1px;">Ahorro mínimo esperado</div>
             <div style="font-size:24px;font-weight:800;color:${BRAND.orangeDark};margin-top:4px;">${ahorroObjetivo ? Math.round(ahorroObjetivo).toLocaleString('es-ES') + ' kWh/año' : 'Consultar propuesta'}</div>
           </td>
           ${demandaPerM2 ? `<td width="4%"></td><td width="48%" valign="top" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:8px;padding:14px;text-align:center;"><div style="font-size:11px;color:${BRAND.muted};text-transform:uppercase;letter-spacing:1px;">Demanda calefacción</div><div style="font-size:24px;font-weight:800;color:${BRAND.orangeDark};margin-top:4px;">${demandaPerM2.toFixed(1).replace('.', ',')} kWh/m²·año</div></td>` : ''}
         </tr></table>`,
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : emailBox(
        emailP(`⚡ Directriz Técnica — ${escapeHtml(ficha || 'RES060')}`, { size: 11, bold: true, color: BRAND.orangeDark, mb: 6 }) +
        emailP(`Para garantizar el éxito del expediente, la demanda específica de calefacción certificada debe situarse, como <strong>objetivo de seguridad</strong>, <strong>por encima</strong> del valor estimado en la propuesta comercial${superficieRef ? `, y la <strong>superficie útil habitable</strong> del certificado no debe ser <strong>inferior</strong> a la indicada` : ''}.`, { size: 14, color: BRAND.muted, mb: 12 }) +
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
           <td width="${superficieRef ? '48%' : '100%'}" valign="top" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:8px;padding:16px;text-align:center;">
             <div style="font-size:11px;color:${BRAND.muted};text-transform:uppercase;letter-spacing:1px;">Demanda mínima esperada</div>
             <div style="font-size:26px;font-weight:800;color:${BRAND.orangeDark};margin-top:4px;">${demandaPerM2 ? demandaPerM2.toFixed(1).replace('.', ',') + ' kWh/m²·año' : 'Consultar propuesta'}</div>
           </td>
           ${superficieRef ? `<td width="4%"></td><td width="48%" valign="top" style="background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:8px;padding:16px;text-align:center;"><div style="font-size:11px;color:${BRAND.muted};text-transform:uppercase;letter-spacing:1px;">Superficie mínima</div><div style="font-size:26px;font-weight:800;color:${BRAND.orangeDark};margin-top:4px;">${superficieRef.toLocaleString('es-ES', { maximumFractionDigits: 2 })} m²</div></td>` : ''}
         </tr></table>`,
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    );

    // Bloque de datos del cliente (solo si hay info)
    const clienteInfoHtml = clienteData ? emailBox(
        emailP('📋 Datos del cliente', { size: 11, bold: true, color: BRAND.muted, mb: 12 }) +
        emailDataTable(clienteDataRows(clienteData)),
        { mb: 22 }
    ) : '';

    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        filasBotones([
            { href: ackLink, label: '✅ Aceptar Encargo' },
            { href: encargoLink, label: '📋 Ver el encargo completo' },
            { href: portalLink, label: '🔗 Acceder al Portal' },
            { href: ceeFolderLink, label: '📁 Acceder a Carpeta CEE' },
        ]) +
        `</table>` +
        (ceeFolderLink ? emailP('Tienes acceso de <strong>edición</strong> a la carpeta de documentos del expediente. Sube ahí el certificado emitido.', { size: 12, color: BRAND.muted, center: true, mb: 0 }) : '');

    const html = brandEmailShell({
        preheader: `Encargo CEE (${tipoLabel}) del expediente ${expedienteNum}.`,
        title: 'Encargo de Certificado',
        pill: isUrgent ? PILL.warning('Encargo urgente', '🚨') : PILL.neutral('Nuevo encargo', '📩'),
        contentHtml:
            introBlockHtml + directrizHtml + clienteInfoHtml + adminMessageHtml +
            emailHeading('Accesos directos:', { size: 14 }) +
            botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP('Ante cualquier duda técnica, contacta con Brokergy antes de emitir el certificado.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    const clienteText = clienteDataText(clienteData);

    const urgentText = isUrgent ? '🚨 URGENTE 🚨\n\n' : '';
    const adminMsgText = adminMessage ? `\nMensaje de Brokergy:\n${adminMessage}\n\n` : '';
    const linksText = `${ackLink ? 'Para aceptar el encargo haz clic aquí: ' + ackLink + '\n\n' : ''}${encargoLink ? 'Todo el encargo en una página: ' + encargoLink + '\n' : ''}${portalLink ? 'Portal: ' + portalLink + '\n' : ''}${ceeFolderLink ? 'Carpeta CEE: ' + ceeFolderLink : ''}`;
    const text = customMessage
        ? `${customMessage}\n\n${linksText}\n\nBROKERGY · Ingeniería Energética`
        : `${urgentText}Hola ${certName}!\n\nTe asignamos el expediente ${expedienteNum}.\n\n${clienteText}${isReforma ? `Ahorro mínimo esperado: ${ahorroObjetivo ? Math.round(ahorroObjetivo) + ' kWh/año' : 'Consultar propuesta'}` : `Demanda mínima esperada: ${demandaPerM2 ? demandaPerM2.toFixed(1).replace('.', ',') + ' kWh/m²·año' : 'Consultar propuesta'}${superficieRef ? `\nSuperficie mínima: ${superficieRef.toLocaleString('es-ES', { maximumFractionDigits: 2 })} m²` : ''}`}\n\n${adminMsgText}${linksText}\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Encargo de un CEE contratado SUELTO (tabla cee_directos).
 *
 * Misma plantilla de marca que el encargo del CAE —`brandEmailShell`, la misma
 * píldora, la misma ficha de cliente (`clienteDataRows`) y los mismos botones—
 * porque al certificador le llegan los dos y dos diseños distintos le hacen
 * dudar de cuál es el bueno.
 *
 * Lo que NO lleva, y es a propósito:
 *  · La "Directriz Técnica" con la demanda o el ahorro mínimo. Eso existe en el
 *    CAE porque el certificado tiene que sostener una propuesta comercial ya
 *    presentada al cliente; en un CEE suelto no hay ahorro que cuadrar y darle
 *    un objetivo sería pedirle que fuerce un resultado.
 *  · El botón de "Portal": no hay portal en este negocio.
 *
 * Y lo que lleva de más: UN BOTÓN POR CARPETA compartida. Al técnico se le
 * comparten solo la de su fase y la de documentación — nunca la raíz, que
 * contiene presupuestos y facturas.
 */
const sendCeeDirectoEncargoEmail = async ({
    to, certName, expedienteNum, clienteName, clienteData,
    faseLabel,              // 'CEE', 'CEE INICIAL' o 'CEE FINAL'
    alcanceLabel,           // 'Un solo certificado' | 'Inicial y final'
    carpetas = [],          // [{ nombre, link }]
    expedienteLink = null,  // deep-link ?cee=<id>
    encargoLink = null,     // la PÁGINA DEL ENCARGO del técnico (services/encargoTecnico.js)
    acuse = null,           // { aceptar, rechazar } — los dos enlaces del acuse
    priority = 'normal',
    adminMessage = null,
    customMessage = null,
}) => {
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const isUrgent = priority === 'urgent';
    const fase = (faseLabel || 'CEE').toUpperCase();
    const subject = `${isUrgent ? '🚨 URGENTE — ' : ''}“${expedienteNum} ENCARGO ${fase}${clienteUpper ? ` – “${clienteUpper}”` : ''}`;

    const introBlockHtml = customMessage
        ? emailP(escapeHtml(customMessage), { pre: true, mb: 16 })
        : (
            emailP(`Hola ${escapeHtml(certName || 'técnico')}!`, { size: 19, bold: true, mb: 6 }) +
            emailP(`Te encargamos el <strong style="color:${BRAND.orangeDark};">${escapeHtml(fase)}</strong> del expediente <strong style="color:${BRAND.orangeDark};">${escapeHtml(expedienteNum)}</strong>${clienteName ? ` del cliente <strong>${escapeHtml(clienteName)}</strong>` : ''}.`, { color: BRAND.muted, mb: 16 }) +
            emailP('Abajo tienes la ficha del inmueble y las carpetas con la documentación. Sube ahí el certificado cuando lo tengas.', { color: BRAND.muted, mb: 22 })
        );

    const alcanceHtml = alcanceLabel ? emailBox(
        emailP('📐 Alcance del encargo', { size: 11, bold: true, color: BRAND.orangeDark, mb: 6 }) +
        emailP(escapeHtml(alcanceLabel), { size: 14, color: BRAND.muted, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    const clienteInfoHtml = clienteData ? emailBox(
        emailP('📋 Datos del inmueble y del cliente', { size: 11, bold: true, color: BRAND.muted, mb: 12 }) +
        emailDataTable(clienteDataRows(clienteData)),
        { mb: 22 }
    ) : '';

    const adminMessageHtml = (adminMessage && !customMessage) ? emailBox(
        emailP('💬 Mensaje de Brokergy', { size: 11, bold: true, color: BRAND.orangeDark, mb: 8 }) +
        emailP(escapeHtml(adminMessage), { size: 14, pre: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    // El acuse va PRIMERO: es la única acción que le pedimos ahora mismo. Si
    // queda debajo de las carpetas, se abre la carpeta y nadie contesta.
    //
    // DOS botones y no uno: "Acepto el encargo" en verde —el gesto de siempre del
    // CAE, que acepta al pulsarlo— y "No puedo" discreto al lado. Con un solo
    // botón de "lo cojo / no puedo" hay que abrir una página para decidir algo
    // que ya estaba decidido al abrir el correo.
    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        (acuse?.aceptar ? `<tr><td align="center" style="padding-bottom:10px;">${emailButton(acuse.aceptar, '✅ Acepto el encargo', BRAND.orange)}</td></tr>` : '') +
        (acuse?.rechazar ? `<tr><td align="center" style="padding-bottom:16px;"><a href="${acuse.rechazar}" style="color:${BRAND.muted};font-size:12px;text-decoration:underline;">No puedo cogerlo</a></td></tr>` : '') +
        // Con el acuse delante, la acción principal ya es aceptar: lo demás, secundario.
        filasBotones([
            { href: encargoLink, label: '📋 Ver el encargo completo' },
            { href: expedienteLink, label: '🔗 Abrir el expediente' },
            ...carpetas.map(c => ({ href: c.link, label: `📁 ${escapeHtml(c.nombre)}` })),
        ], { principal: !acuse?.aceptar }) +
        `</table>` +
        (carpetas.length ? emailP('Tienes acceso a esas carpetas con el enlace. Sube ahí el certificado emitido.', { size: 12, color: BRAND.muted, center: true, mb: 0 }) : '');

    const html = brandEmailShell({
        preheader: `Encargo de ${fase} del expediente ${expedienteNum}.`,
        title: 'Encargo de Certificado',
        pill: isUrgent ? PILL.warning('Encargo urgente', '🚨') : PILL.neutral('Nuevo encargo', '📩'),
        contentHtml:
            introBlockHtml + alcanceHtml + clienteInfoHtml + adminMessageHtml +
            emailHeading('Accesos directos:', { size: 14 }) +
            botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP('Ante cualquier duda, contacta con Brokergy antes de emitir el certificado.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    const carpetasText = carpetas.map(c => `${c.nombre}: ${c.link}`).join('\n');
    const ackText = acuse?.aceptar
        ? `Acepto el encargo: ${acuse.aceptar}\nNo puedo cogerlo: ${acuse.rechazar}\n\n`
        : '';
    const encargoText = encargoLink ? `Todo el encargo en una página: ${encargoLink}\n` : '';
    const text = customMessage
        ? `${customMessage}\n\n${encargoText}${carpetasText}\n\nBROKERGY · Ingeniería Energética`
        : `${isUrgent ? '🚨 URGENTE 🚨\n\n' : ''}Hola ${certName}!\n\n`
          + `Te encargamos el ${fase} del expediente ${expedienteNum}.\n\n`
          + `${clienteDataText(clienteData)}`
          + `${alcanceLabel ? `Alcance: ${alcanceLabel}\n\n` : ''}`
          + `${adminMessage ? `Mensaje de Brokergy:\n${adminMessage}\n\n` : ''}`
          + `${ackText}${encargoText}${expedienteLink ? `Expediente: ${expedienteLink}\n` : ''}${carpetasText}\n\n`
          + `BROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Notifica al certificador para que emita el CEE FINAL
 */
const sendCertificadorFinalNotificationEmail = async ({
    to, certName, expedienteNum, clienteName, clienteData,
    ficha, tipoActuacion,
    ceeFolderLink, portalLink, ackLink, encargoLink = null,
    priority = 'normal',
    adminMessage = null,
    customMessage = null,
}) => {
    const isReforma = ficha === 'RES080';
    const tipoLabel = tipoActuacion || (isReforma ? 'REFORMA' : ficha === 'RES093' ? 'HIBRIDACIÓN' : ficha === 'TER173' ? 'HIBRIDACIÓN TERCIARIO' : ficha === 'TER100' ? 'AEROTERMIA TERCIARIO' : 'AEROTERMIA');
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const isUrgent = priority === 'urgent';
    const subject = `${isUrgent ? '🚨 URGENTE — ' : ''}“${expedienteNum} ENCARGO CEE FINAL (${tipoLabel}) – “${clienteUpper}”`;

    const adminMessageHtml = (adminMessage && !customMessage) ? emailBox(
        emailP('💬 Mensaje de Brokergy', { size: 11, bold: true, color: BRAND.orangeDark, mb: 8 }) +
        emailP(escapeHtml(adminMessage), { size: 14, pre: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    const introBlockHtml = customMessage
        ? emailP(escapeHtml(customMessage), { pre: true, mb: 16 })
        : (
            emailP(`¡Hola ${escapeHtml(certName || 'técnico')}!`, { size: 19, bold: true, mb: 6 }) +
            emailP(`Ya puedes proceder a la emisión del <strong style="color:${BRAND.orangeDark};">Certificado de Eficiencia Energética FINAL</strong> para el expediente <strong>${escapeHtml(expedienteNum)}</strong>.`, { color: BRAND.muted, mb: 16 }) +
            emailP('Toda la documentación necesaria (facturas, memorias de instalación, fotos de fin de obra) ya está disponible en la carpeta compartida.', { color: BRAND.muted, mb: 22 })
        );

    const clienteInfoHtml = clienteData ? emailBox(
        emailP('📋 Datos del cliente', { size: 11, bold: true, color: BRAND.muted, mb: 12 }) +
        emailDataTable(clienteDataRows(clienteData, { full: false })),
        { mb: 22 }
    ) : '';

    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        filasBotones([
            { href: encargoLink, label: '📋 Ver el encargo completo' },
            { href: portalLink, label: '🔗 Acceder al Portal' },
            { href: ceeFolderLink, label: '📁 Acceder a Carpeta CEE' },
        ]) +
        `</table>`;

    const html = brandEmailShell({
        preheader: `Encargo CEE FINAL (${tipoLabel}) del expediente ${expedienteNum}.`,
        title: 'Encargo CEE Final',
        pill: isUrgent ? PILL.warning('Encargo urgente', '🚨') : PILL.neutral('Nuevo encargo', '📩'),
        contentHtml:
            introBlockHtml + clienteInfoHtml + adminMessageHtml +
            emailHeading('Accesos directos:', { size: 14 }) +
            botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP('Por favor, una vez emitido, sube el registro y la etiqueta a la misma carpeta o al portal.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: `<a href="https://brokergy.es" style="color:${BRAND.greenDark};text-decoration:none;">brokergy.es</a>`,
    });

    const urgentText = isUrgent ? '🚨 URGENTE 🚨\n\n' : '';
    const adminMsgText = adminMessage ? `\nMensaje de Brokergy:\n${adminMessage}\n\n` : '';
    const linksText = `${ackLink ? 'Para aceptar el encargo haz clic aquí: ' + ackLink + '\n\n' : ''}${ceeFolderLink ? 'Documentación disponible en: ' + ceeFolderLink : ''}`;
    const text = customMessage
        ? `${customMessage}\n\n${linksText}\n\nBROKERGY · Ingeniería Energética`
        : `${urgentText}¡Hola ${certName}!\n\nYa puedes emitir el CEE FINAL para el expediente ${expedienteNum}.\n\n${adminMsgText}${linksText}\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Recordatorio suave al certificador
 */
const sendCertificadorReminderEmail = async ({
    to, certName, expedienteNum, clienteName, clienteData,
    ficha, tipoActuacion, ceeFolderLink, portalLink, ackLink, encargoLink = null,
    adminMessage = null,
    customMessage = null,
    // 'emision' (falta emitir el CEE) | 'registro' (visto bueno dado, falta registrar).
    espera = 'emision',
    ceeUploadLink = null,
}) => {
    const tipoLabel = tipoActuacion || 'CEE';
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const esRegistro = espera === 'registro';
    const subject = esRegistro
        ? `Pendiente de registro en Industria: ${expedienteNum} (${tipoLabel}) – ${clienteUpper}`
        : `Recordatorio: ${expedienteNum} (${tipoLabel}) – ${clienteUpper}`;

    const adminMessageHtml = (adminMessage && !customMessage) ? emailBox(
        emailP('💬 Mensaje de Brokergy', { size: 11, bold: true, color: BRAND.muted, mb: 8 }) +
        emailP(escapeHtml(adminMessage), { size: 14, pre: true, mb: 0 }),
        { mb: 22 }
    ) : '';

    const introBlockHtml = customMessage
        ? emailP(escapeHtml(customMessage), { pre: true, mb: 16 })
        : esRegistro
            ? (
                emailP(`¡Hola ${escapeHtml(certName || 'técnico')}!`, { size: 19, bold: true, mb: 6 }) +
                emailP(`El certificado del expediente <strong>${escapeHtml(expedienteNum)}</strong>${clienteName ? ` de <strong>${escapeHtml(clienteName)}</strong>` : ''} tiene nuestro <strong>visto bueno</strong> y sigue pendiente de <strong>registrar en Industria</strong>.`, { color: BRAND.muted, mb: 16 }) +
                emailP('En cuanto lo presentes, súbenos la etiqueta energética y el justificante de registro para poder continuar con el expediente.', { color: BRAND.muted, mb: 22 })
            )
            : (
                emailP(`¡Hola ${escapeHtml(certName || 'técnico')}!`, { size: 19, bold: true, mb: 6 }) +
                emailP(`Te escribimos para recordarte que tienes pendiente el encargo del expediente <strong>${escapeHtml(expedienteNum)}</strong>${clienteName ? ` de <strong>${escapeHtml(clienteName)}</strong>` : ''}.`, { color: BRAND.muted, mb: 16 }) +
                emailP('¿Podrías darnos una estimación de fecha de entrega? Nos ayudaría mucho para la planificación.', { color: BRAND.muted, mb: 22 })
            );

    // En fase de registro el botón útil es el de subir el CEE registrado, no la carpeta.
    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        filasBotones([
            { href: esRegistro ? ceeUploadLink : null, label: '📤 Subir CEE registrado' },
            { href: encargoLink, label: '📋 Ver el encargo completo' },
            { href: portalLink, label: '🔗 Acceder al Portal' },
            { href: ceeFolderLink, label: '📁 Carpeta CEE' },
        ]) +
        `</table>`;

    const html = brandEmailShell({
        preheader: esRegistro
            ? `Pendiente de registrar en Industria el certificado del expediente ${expedienteNum}.`
            : `Recordatorio del encargo pendiente ${expedienteNum}.`,
        title: esRegistro ? 'Pendiente de registro' : 'Recordatorio de CEE',
        pill: PILL.warning(esRegistro ? 'Pendiente de registro' : 'Recordatorio', '⏰'),
        contentHtml:
            introBlockHtml + adminMessageHtml + botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP('Gracias por tu colaboración.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
    });

    const adminMsgText = adminMessage ? `\nMensaje de Brokergy:\n${adminMessage}\n\n` : '';
    const linksText = `${encargoLink ? 'Todo el encargo en una página: ' + encargoLink + '\n' : ''}${portalLink ? 'Portal: ' + portalLink + '\n' : ''}${ceeFolderLink ? 'Carpeta CEE: ' + ceeFolderLink : ''}`;
    const text = customMessage
        ? `${customMessage}\n\n${linksText}\n\nBROKERGY · Ingeniería Energética`
        : esRegistro
            ? `¡Hola ${certName}!\n\nEl certificado del expediente ${expedienteNum}${clienteName ? ` (${clienteName})` : ''} tiene nuestro visto bueno y sigue pendiente de registrar en Industria.\n\n${adminMsgText}Cuando lo presentes, súbenos la etiqueta y el justificante de registro.${ceeUploadLink ? `\nSubir el CEE registrado: ${ceeUploadLink}` : ''}\n\nBROKERGY · Ingeniería Energética`
            : `¡Hola ${certName}!\n\nTe recordamos que tienes pendiente el expediente ${expedienteNum}${clienteName ? ` (${clienteName})` : ''}.\n\n${adminMsgText}¿Podrías darnos una estimación de fecha?\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Aviso urgente al certificador
 */
const sendCertificadorUrgentEmail = async ({
    to, certName, expedienteNum, clienteName, clienteData,
    ficha, tipoActuacion, ceeFolderLink, portalLink, ackLink, encargoLink = null,
    adminMessage = null,
    customMessage = null,
    espera = 'emision',
    ceeUploadLink = null,
}) => {
    const tipoLabel = tipoActuacion || 'CEE';
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const esRegistro = espera === 'registro';
    const subject = esRegistro
        ? `🚨 URGENTE — Registro en Industria pendiente: ${expedienteNum} (${tipoLabel}) – ${clienteUpper}`
        : `⚠️ URGENTE: ${expedienteNum} (${tipoLabel}) – ${clienteUpper}`;

    const adminMessageHtml = (adminMessage && !customMessage) ? emailBox(
        emailP('💬 Mensaje de Brokergy', { size: 11, bold: true, color: BRAND.orangeDark, mb: 8 }) +
        emailP(escapeHtml(adminMessage), { size: 14, pre: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    const introBlockHtml = customMessage
        ? emailP(escapeHtml(customMessage), { pre: true, mb: 16 })
        : esRegistro
            ? (
                emailP(`Hola ${escapeHtml(certName || 'técnico')},`, { size: 19, bold: true, mb: 6 }) +
                emailP(`El certificado del expediente <strong>${escapeHtml(expedienteNum)}</strong>${clienteName ? ` de <strong>${escapeHtml(clienteName)}</strong>` : ''} tiene nuestro visto bueno y <strong style="color:${BRAND.orangeDark};">todavía no consta registrado</strong> en Industria.`, { color: BRAND.muted, mb: 16 }) +
                emailP('Necesitamos el registro con carácter urgente: el expediente está bloqueado hasta que nos subas la etiqueta energética y el justificante de registro.', { color: BRAND.muted, mb: 22 })
            )
            : (
                emailP(`Hola ${escapeHtml(certName || 'técnico')},`, { size: 19, bold: true, mb: 6 }) +
                emailP(`Necesitamos con <strong style="color:${BRAND.orangeDark};">carácter urgente</strong> la documentación del expediente <strong>${escapeHtml(expedienteNum)}</strong>${clienteName ? ` de <strong>${escapeHtml(clienteName)}</strong>` : ''}.`, { color: BRAND.muted, mb: 16 }) +
                emailP('Es importante que lo priorices para poder cumplir con los plazos establecidos en el programa de ayudas. Por favor, contacta con nosotros lo antes posible si hay algún impedimento.', { color: BRAND.muted, mb: 22 })
            );

    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        filasBotones([
            { href: esRegistro ? ceeUploadLink : null, label: '📤 Subir CEE registrado' },
            { href: encargoLink, label: '📋 Ver el encargo completo' },
            { href: portalLink, label: '🔗 Acceder al Portal' },
            { href: ceeFolderLink, label: '📁 Carpeta CEE' },
        ]) +
        `</table>`;

    const html = brandEmailShell({
        preheader: esRegistro
            ? `Aviso urgente: registro en Industria pendiente del expediente ${expedienteNum}.`
            : `Aviso urgente sobre el expediente ${expedienteNum}.`,
        title: 'Aviso urgente',
        pill: PILL.warning('Aviso urgente', '🚨'),
        contentHtml:
            emailBox(emailP(esRegistro ? '🚨 Registro urgente — Expediente bloqueado' : '⚠️ Aviso Urgente', { bold: true, color: BRAND.orangeDark, center: true, mb: 0 }), { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }) +
            introBlockHtml + adminMessageHtml + botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP('Quedamos a la espera de tu respuesta.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
    });

    const adminMsgText = adminMessage ? `\nMensaje de Brokergy:\n${adminMessage}\n\n` : '';
    const linksText = `${encargoLink ? 'Todo el encargo en una página: ' + encargoLink + '\n' : ''}${portalLink ? 'Portal: ' + portalLink + '\n' : ''}${ceeFolderLink ? 'Carpeta CEE: ' + ceeFolderLink : ''}`;
    const text = customMessage
        ? `⚠️ URGENTE\n\n${customMessage}\n\n${linksText}\n\nBROKERGY · Ingeniería Energética`
        : esRegistro
            ? `🚨 URGENTE\n\nHola ${certName},\n\nEl certificado del expediente ${expedienteNum}${clienteName ? ` (${clienteName})` : ''} tiene nuestro visto bueno y todavía no consta registrado en Industria.\n\n${adminMsgText}El expediente está bloqueado hasta que nos subas la etiqueta y el justificante de registro.${ceeUploadLink ? `\nSubir el CEE registrado: ${ceeUploadLink}` : ''}\n\nBROKERGY · Ingeniería Energética`
            : `⚠️ URGENTE\n\nHola ${certName},\n\nNecesitamos con carácter urgente la documentación del expediente ${expedienteNum}${clienteName ? ` (${clienteName})` : ''}.\n\n${adminMsgText}Por favor, priorízalo para cumplir plazos.\n\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Notifica a BROKERGY que un técnico ha terminado el CEE y solicita revisión
 * Soporta priority + techMessage + datos del cliente + carpeta CEE, homogéneo
 * con el email de encargo al certificador.
 */
const sendReviewRequestEmailToAdmin = async ({
    expedienteId, numExp, certName, certPhone, certEmail, phase,
    clienteName, clienteData,
    portalLink, ceeFolderLink,
    openLocalLink = null,
    approveLink = null,
    priority = 'normal',
    techMessage = null,
    isResend = false,
    revisionLinea = null,
    revisionAt = null,
}) => {
    const to = 'franciscojavier.moya.s2e2@gmail.com'; // Email de administración
    const phaseLabel = phase === 'final' ? 'FINAL' : 'INICIAL';
    const isUrgent = priority === 'urgent';
    const clienteUpper = (clienteName || '').toUpperCase().trim();
    const resendPrefix = isResend ? '🔁 REENVÍO — ' : '';
    const subject = `${isUrgent ? '🚨 URGENTE — ' : ''}${resendPrefix}📢 REVISIÓN SOLICITADA — CEE ${phaseLabel} — ${numExp}${clienteUpper ? ` — “${clienteUpper}”` : ''}`;

    const finalPortalLink = portalLink || `${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${expedienteId}`;

    const resendNote = isResend ? emailBox(
        emailP('🔁 Reenvío — Ya había una solicitud previa', { size: 12, bold: true, color: BRAND.muted, center: true, mb: 0 }),
        { bg: BRAND.grayTint, border: BRAND.border, mb: 22 }
    ) : '';

    const techMessageHtml = techMessage ? emailBox(
        emailP('💬 Mensaje del técnico', { size: 11, bold: true, color: BRAND.orangeDark, mb: 8 }) +
        emailP(escapeHtml(techMessage), { size: 14, pre: true, mb: 0 }),
        { bg: BRAND.orangeTint, border: BRAND.orange, mb: 22 }
    ) : '';

    // La revisión automática de lo que ha subido: con su veredicto delante se
    // sabe si hay que abrir el expediente ya o puede esperar. El tono sale del
    // veredicto (la línea empieza por él).
    const revisionTono = !revisionLinea ? null
        : revisionLinea.startsWith('NO APTO') ? { bg: '#FDECEC', border: '#E5484D' }
        : revisionLinea.startsWith('APTO CON AVISOS') ? { bg: BRAND.orangeTint, border: BRAND.orange }
        : { bg: BRAND.greenTint, border: BRAND.green };
    const revisionCuando = revisionAt
        ? ` · ${new Date(revisionAt).toLocaleString('es-ES', { timeZone: 'Europe/Madrid', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}`
        : '';
    const revisionHtml = revisionLinea ? emailBox(
        emailP(`🔎 Revisión automática${revisionCuando}`, { size: 11, bold: true, color: BRAND.muted, mb: 8 }) +
        emailP(escapeHtml(revisionLinea), { size: 14, bold: true, mb: 6 }) +
        emailP('Es la misma revisión de la lupa del módulo CEE. No da el visto bueno: lo das tú.', { size: 11, color: BRAND.muted, mb: 0 }),
        { ...revisionTono, mb: 22 }
    ) : '';

    // Bloque "Quién solicita la revisión" (certName + tlf + email del cert si los tenemos)
    const certInfoHtml = emailBox(
        emailP('👤 Técnico que solicita la revisión', { size: 11, bold: true, color: BRAND.muted, mb: 12 }) +
        emailDataTable([
            certName ? ['Nombre', escapeHtml(certName)] : null,
            certPhone ? ['Teléfono', `<a href="tel:${escapeHtml(certPhone)}" style="color:${BRAND.greenDark};text-decoration:none;">${escapeHtml(certPhone)}</a>`] : null,
            certEmail ? ['Email', `<a href="mailto:${escapeHtml(certEmail)}" style="color:${BRAND.greenDark};text-decoration:none;">${escapeHtml(certEmail)}</a>`] : null,
        ]),
        { mb: 22 }
    );

    // Bloque "Datos del cliente"
    const clienteInfoHtml = clienteData ? emailBox(
        emailP('📋 Datos del cliente', { size: 11, bold: true, color: BRAND.muted, mb: 12 }) +
        emailDataTable(clienteDataRows(clienteData)),
        { mb: 22 }
    ) : '';

    // Botón de carpeta: preferimos abrir la carpeta LOCAL del expediente (https →
    // lanza el protocolo brokergylocal: en el navegador). Si no hay enlace local,
    // caemos a la carpeta CEE en Drive. Con enlace local dejamos además un enlace
    // pequeño a Drive como respaldo.
    const folderRowsHtml = openLocalLink
        ? `<tr><td align="center" style="padding-bottom:6px;">${emailOutlineButton(openLocalLink, '📂 Abrir carpeta local del expediente')}</td></tr>` +
          (ceeFolderLink ? `<tr><td align="center" style="padding-bottom:12px;">${emailP(`¿No se abre? <a href="${ceeFolderLink}" style="color:${BRAND.greenDark};text-decoration:none;">Abrir la carpeta CEE en Google Drive</a>`, { size: 11, color: BRAND.muted, center: true, mb: 0 })}</td></tr>` : '')
        : (ceeFolderLink ? `<tr><td align="center" style="padding-bottom:12px;">${emailOutlineButton(ceeFolderLink, '📁 Abrir Carpeta CEE')}</td></tr>` : '');

    const botonesHtml = `<table role="presentation" width="100%" cellpadding="0" cellspacing="0">` +
        `<tr><td align="center" style="padding-bottom:12px;">${emailButton(finalPortalLink, '🔗 Ver Expediente', BRAND.orange)}</td></tr>` +
        folderRowsHtml +
        (approveLink ? `<tr><td align="center" style="padding-top:6px;">${emailButton(approveLink, '✅ Dar Visto Bueno')}</td></tr><tr><td align="center" style="padding-top:8px;">${emailP('Al pulsar autorizas el registro en Industria y se avisa al técnico automáticamente por <strong>email y WhatsApp</strong>.', { size: 11, color: BRAND.muted, center: true, mb: 0 })}</td></tr>` : '') +
        `</table>`;

    const html = brandEmailShell({
        preheader: `${certName || 'El técnico'} ha subido el .CEX del CEE ${phaseLabel} del expediente ${numExp}.`,
        title: 'Revisión solicitada',
        pill: isUrgent ? PILL.warning('Revisión urgente', '🚨') : PILL.info('Revisión solicitada'),
        contentHtml:
            resendNote +
            emailP('Solicitud de Revisión Técnica', { size: 18, bold: true, mb: 6 }) +
            emailP(`El técnico <strong>${escapeHtml(certName || 'Técnico')}</strong> ha subido el archivo <strong>.CEX</strong> del <strong>CEE ${phaseLabel}</strong> para el expediente <strong style="color:${BRAND.orangeDark};">${escapeHtml(numExp)}</strong>${clienteName ? ` del cliente <strong>${escapeHtml(clienteName)}</strong>` : ''}.`, { color: BRAND.muted, mb: 16 }) +
            emailP('El expediente está pendiente de tu revisión para validar y autorizar la presentación.', { color: BRAND.muted, mb: 22 }) +
            revisionHtml + certInfoHtml + clienteInfoHtml + techMessageHtml +
            emailHeading('Accesos directos:', { size: 14 }) +
            botonesHtml +
            `<div style="height:20px;line-height:20px;font-size:0;">&nbsp;</div>` +
            emailP(approveLink ? 'Revisa el .CEX y, si todo es correcto, pulsa <strong>Dar Visto Bueno</strong> (o hazlo desde el portal).' : 'Una vez revisado el .CEX, pulsa <strong>Validar y Autorizar Presentación</strong> en el portal.', { size: 13, color: BRAND.muted, center: true, mb: 0 }),
        footerNote: 'Notificación automática · ERP',
        firma: false,
    });

    const clienteText = clienteDataText(clienteData);

    const urgentText = isUrgent ? '🚨 URGENTE 🚨\n\n' : '';
    const techMsgText = techMessage ? `\nMensaje del técnico:\n${techMessage}\n\n` : '';
    const revisionText = revisionLinea ? `Revisión automática: ${revisionLinea}\n\n` : '';
    const approveText = approveLink ? `\n✅ Dar visto bueno (un clic, avisa al técnico por email + WhatsApp):\n${approveLink}\n` : '';
    const folderText = openLocalLink
        ? `Abrir carpeta local del expediente: ${openLocalLink}\n${ceeFolderLink ? 'Carpeta CEE (Drive): ' + ceeFolderLink + '\n' : ''}`
        : (ceeFolderLink ? 'Carpeta CEE: ' + ceeFolderLink + '\n' : '');
    const text = `${urgentText}SOLICITUD DE REVISIÓN TÉCNICA\n\nEl técnico ${certName || 'Técnico'} ha subido el .CEX del CEE ${phaseLabel} del expediente ${numExp}.\n\n${revisionText}${clienteText}${techMsgText}Ver expediente: ${finalPortalLink}\n${folderText}${approveText}\nBROKERGY · Ingeniería Energética`;

    return sendMail({ to, subject, html, text });
};

/**
 * Notifica a BROKERGY que un técnico ha aceptado el encargo a través del enlace de correo
 */
const sendCertifierAcceptedAdminNotification = async (expedienteId, numExp, certName, phase, clienteData = null) => {
    const to = 'franciscojavier.moya.s2e2@gmail.com'; // Email de administración
    const subject = `✅ ENCARGO ACEPTADO — ${numExp} — ${certName}`;

    const clienteNombre = clienteData?.nombre || null;
    const direccion = clienteData?.direccionInstalacion || clienteData?.direccion || null;

    const dataRows = [
        ['Expediente', escapeHtml(numExp)],
        ...(clienteNombre ? [['Cliente', escapeHtml(clienteNombre)]] : []),
        ...(direccion ? [['Dirección', escapeHtml(direccion)]] : []),
        ['Estado', 'EN TRABAJO (actualizado automáticamente)'],
    ];

    const html = brandEmailShell({
        preheader: `${certName} ha aceptado el encargo del ${phase} — ${numExp}.`,
        title: 'Encargo aceptado',
        pill: PILL.success('Encargo aceptado'),
        contentHtml:
            emailP(`El técnico <strong>${escapeHtml(certName)}</strong> ha aceptado el encargo del <strong>${escapeHtml(phase)}</strong>.`, { mb: 22 }) +
            emailBox(emailDataTable(dataRows), { mb: 22 }) +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${emailButton(`${process.env.FRONTEND_URL || 'https://app.brokergy.es'}/?exp=${expedienteId}`, 'Ver Expediente')}</td></tr></table>`,
        footerNote: 'Notificación automática de BROKERGY ERP',
        firma: false,
    });

    const textLines = [
        `El técnico ${certName} ha aceptado el encargo del ${phase} para el expediente ${numExp}.`,
        ...(clienteNombre ? [`Cliente: ${clienteNombre}`] : []),
        ...(direccion ? [`Dirección: ${direccion}`] : []),
    ];

    return sendMail({ to, subject, html, text: textLines.join('\n') });
};

/**
 * Notifica al certificador que el administrador ha validado su CEE (Inicial o Final)
 */
// ─── DISEÑO EMAILS CERTIFICADOR (tema claro, barra degradado, logo, pill) ─────
const CERT_LOGO_URL = 'https://app.brokergy.es/logo-brokergy-circular.png';

// Quita del cuerpo las líneas de enlace (🔗/📁/📥/📤 y URLs sueltas): en el diseño
// nuevo los enlaces van como BOTONES, no como texto plano dentro del mensaje.
function stripCertLinkLines(text) {
    return String(text || '')
        .split('\n')
        .filter(line => {
            const t = line.trim();
            if (/^(🔗|📁|📥|📤|📄|📝)/.test(t)) return false;
            if (/^https?:\/\/\S+$/.test(t)) return false;
            return true;
        })
        .join('\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
}

// ── Paleta de marca (tema claro) y helpers de componentes de email ───────────
// Registro «carta de pago» (regla 164, 24/10/2026), el del email de la carta del
// Bono CAE: tinta casi negra, crema en las cajas, naranja y verde de la marca de
// FONDO y sus versiones oscuras para el TEXTO (#ffa000 y #b1d13e no dan contraste
// como letra). Los nombres de las claves no cambian: los usan 120 sitios.
const BRAND = {
    bg: '#F1F1EE', card: '#FFFFFF', border: '#E4E4DF', soft: '#FAF9F7',
    text: '#141111', muted: '#55585F',
    green: '#B1D13E', greenDark: '#4D6B0F', greenTint: '#F0F6DC',
    orange: '#FFA000', orangeDark: '#B33A0A', orangeTint: '#FFF4DE',
    grayTint: '#F1F1EE', grayText: '#55585F',
};
// El filete naranja → verde en cinco celdas: Outlook no pinta `linear-gradient`.
const FILETE = ['#FCA508', '#EAAF14', '#D8BA20', '#C7C42C', '#B5CF38'];
const filete = (alto) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>${FILETE.map(c => `<td height="${alto}" width="20%" bgcolor="${c}" style="height:${alto}px;font-size:0;line-height:0;background:${c};">&nbsp;</td>`).join('')}</tr></table>`;
// Antonio solo se ve donde el cliente la tenga; en Gmail y Outlook cae a la estrecha.
const DISPLAY = "font-family:Antonio,'Arial Narrow','Roboto Condensed',Arial,sans-serif;font-stretch:condensed;";
const EMAIL_ASSETS = 'https://app.brokergy.es/email/carta-pago';

// ─── Outlook (Windows) ───────────────────────────────────────────────────────
// Outlook de escritorio NO pinta el HTML con un navegador: usa el motor de Word.
// Eso descarta cosas que en Gmail funcionan y aquí hay que dar hechas:
//   · `white-space:pre-wrap` se ignora → los saltos de línea van en <br>.
//   · la fuente NO se hereda de forma fiable a <p>/<li>/<h1> → se pone en cada uno.
//   · `line-height` sin unidad se interpreta mal → siempre en px.
//   · el padding de un <a> se ignora → en los botones va en el <td>.
const FONT = 'font-family:Arial,Helvetica,sans-serif;';
const lh = (size, factor = 1.6) => `${Math.round(size * factor)}px`;
// Saltos de línea de un texto plano → <br> (el string ya viene escapado).
const nl2br = (html) => String(html).replace(/\r\n|\r|\n/g, '<br>');

// Presets de pill de estado (emoji + colores).
const PILL = {
    success: (text, emoji = '✅') => ({ emoji, text, bg: BRAND.greenTint, color: BRAND.greenDark }),
    warning: (text, emoji = '⚠️') => ({ emoji, text, bg: BRAND.orangeTint, color: BRAND.orangeDark }),
    neutral: (text, emoji = '🕒') => ({ emoji, text, bg: BRAND.grayTint, color: BRAND.grayText }),
    info:    (text, emoji = '📩') => ({ emoji, text, bg: BRAND.soft, color: BRAND.text }),
};

// Botón relleno. El padding va en el <td> y el color de fondo también como
// atributo `bgcolor`: Outlook ignora el padding del <a> y el texto quedaba pegado
// a los bordes de la caja de color. Sobre el naranja y el verde de la marca la
// letra va en TINTA (en blanco no se lee); sobre cualquier otro fondo, en blanco.
function emailButton(href, label, bg = BRAND.green) {
    const claro = bg === BRAND.orange || bg === BRAND.green;
    const txt = claro ? '#08090C' : '#FFFFFF';
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td bgcolor="${bg}" style="border-radius:12px;background:${bg};padding:14px 24px;text-align:center;"><a href="${href}" style="${FONT}font-size:15px;line-height:19px;font-weight:700;color:${txt};text-decoration:none;">${label}</a></td></tr></table>`;
}
// Botón secundario (blanco con borde, texto en tinta).
function emailOutlineButton(href, label) {
    return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center"><tr><td bgcolor="#FFFFFF" style="border-radius:12px;border:1.5px solid #CFCFCB;background:#FFFFFF;padding:13px 22px;text-align:center;"><a href="${href}" style="${FONT}font-size:15px;line-height:19px;font-weight:700;color:${BRAND.text};text-decoration:none;">${label}</a></td></tr></table>`;
}
// Pila de botones con UNA sola acción principal (regla 164): el PRIMERO que
// exista va en naranja y los demás en blanco con borde. Antes se apilaban dos o
// tres botones de color y el naranja era el del portal, no lo que se le pide.
// `items`: [{ href, label }] en orden de importancia; los que no tienen href no salen.
// `principal: false` cuando la acción principal ya va encima (p. ej. el acuse).
function filasBotones(items, { principal = true } = {}) {
    return items.filter(b => b && b.href).map((b, i) =>
        `<tr><td align="center" style="padding-bottom:12px;">${principal && i === 0 ? emailButton(b.href, b.label, BRAND.orange) : emailOutlineButton(b.href, b.label)}</td></tr>`
    ).join('');
}
// Alias histórico usado por el email de visto bueno.
const certButton = (href, label, bg) => emailButton(href, label, bg);

// Párrafo de cuerpo. opts: {size,color,mb,center,pre,bold}
// `pre` = el texto trae sus propios saltos de línea (mensajes escritos a mano en
// los popups de envío). Se convierten a <br> en vez de dejarlos al
// `white-space:pre-wrap`, que Outlook ignora: el mensaje llegaba de una pieza,
// como un párrafo corrido, mientras en Gmail se veía bien.
function emailP(html, opts = {}) {
    const size = opts.size || 15, color = opts.color || BRAND.text;
    const mb = opts.mb != null ? opts.mb : 18;
    const body = opts.pre ? nl2br(html) : html;
    return `<p style="margin:0 0 ${mb}px 0;${FONT}font-size:${size}px;line-height:${lh(size)};color:${color};${opts.center ? 'text-align:center;' : ''}${opts.bold ? 'font-weight:700;' : ''}${opts.css || ''}">${body}</p>`;
}
// Caja destacada (fondo suave, borde).
function emailBox(innerHtml, opts = {}) {
    const bg = opts.bg || BRAND.soft, border = opts.border || BRAND.border;
    const mb = opts.mb != null ? opts.mb : 22;
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};border:1px solid ${border};border-radius:16px;border-collapse:separate;margin-bottom:${mb}px;"><tr><td bgcolor="${bg}" style="border-radius:16px;padding:${opts.pad || '20px 22px'};">${innerHtml}</td></tr></table>`;
}
// Epígrafe dentro del cuerpo.
function emailHeading(text, opts = {}) {
    const size = opts.size || 16;
    return `<h3 style="margin:${opts.mt != null ? opts.mt : 8}px 0 ${opts.mb != null ? opts.mb : 12}px;${FONT}font-size:${size}px;line-height:${lh(size, 1.4)};font-weight:700;color:${opts.color || BRAND.text};">${text}</h3>`;
}
// Lista de viñetas. Outlook no hereda la fuente en <li>, así que va explícita.
function emailList(items, opts = {}) {
    const size = opts.size || 14, color = opts.color || BRAND.muted;
    const mb = opts.mb != null ? opts.mb : 18;
    const li = items.filter(Boolean).map(i => `<li style="margin-bottom:6px;">${i}</li>`).join('');
    return `<ul style="margin:0 0 ${mb}px;padding:0 0 0 20px;${FONT}font-size:${size}px;line-height:${lh(size, 1.7)};color:${color};">${li}</ul>`;
}
// ── Texto estilo WhatsApp → HTML de email ────────────────────────────────────
// Los mensajes que se editan en los popups de envío se escriben para WhatsApp
// (*negritas*, viñetas "•", epígrafes con 🔹/💡, URLs sueltas). Volcarlos en un
// <p white-space:pre-wrap> daba un muro de texto con enlaces sin enlazar. Esto
// los maqueta: saludo destacado, epígrafes, listas, negritas y <a> reales.
function waInlineToHtml(txt) {
    return escapeHtml(txt)
        .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
        .replace(/_([^_\n]+)_/g, '<em>$1</em>')
        .replace(/(https?:\/\/[^\s<]+)/g, u =>
            `<a href="${u}" style="color:${BRAND.greenDark};text-decoration:underline;word-break:break-all;">${u}</a>`);
}

// opts.insertHtml / opts.afterHeading: bloque que se cuela justo detrás del
// epígrafe que casa con la regex (p. ej. la caja naranja del total detrás de
// "💡 *Resumen total de las ayudas:*"). Si no hay epígrafe que case, va al final.
function waTextToEmailHtml(text, opts = {}) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    const out = [];
    let para = [];
    let list = [];
    let greeted = false;
    let insertAt = -1;      // posición en `out` donde va opts.insertHtml
    let pendingInsert = false;
    const flushPara = () => {
        if (!para.length) return;
        out.push(emailP(para.join('<br>'), { color: BRAND.muted, mb: 14 }));
        para = [];
        // El epígrafe marcado ya tiene su párrafo: aquí es donde entra el bloque.
        if (pendingInsert) { insertAt = out.length; pendingInsert = false; }
    };
    const flushList = () => {
        if (!list.length) return;
        out.push(emailList(list, { size: 15, mb: 16 }));
        list = [];
    };
    for (const raw of lines) {
        const line = raw.trim();
        if (!line) { flushList(); flushPara(); continue; }

        // Viñetas: "• texto" / "- texto"
        const bullet = line.match(/^[•·\-–—]\s+(.+)$/);
        if (bullet) { flushPara(); list.push(waInlineToHtml(bullet[1])); continue; }
        flushList();

        // Saludo inicial → destacado
        if (!greeted && /^[¡!]?\s*hola\b/i.test(line)) {
            greeted = true;
            out.push(emailP(waInlineToHtml(line), { size: 20, bold: true, mb: 18 }));
            continue;
        }
        greeted = true;

        // Epígrafe: "🔹 *Título*" / "💡 *Título:* resto de la frase"
        const head = line.match(/^(?:🔹|💡|✅|⚠️)\s*\*([^*\n]+)\*\s*(.*)$/);
        if (head) {
            flushPara();
            out.push(`<p style="margin:20px 0 8px;${FONT}font-size:15px;line-height:23px;font-weight:700;color:${BRAND.orangeDark};">${escapeHtml(head[1])}</p>`);
            if (head[2]) para.push(waInlineToHtml(head[2]));
            if (opts.afterHeading && insertAt < 0 && opts.afterHeading.test(head[1])) {
                if (para.length) pendingInsert = true;   // espera a que salga su párrafo
                else insertAt = out.length;              // epígrafe suelto: justo detrás
            }
            continue;
        }
        para.push(waInlineToHtml(line));
    }
    flushList();
    flushPara();
    // Si no hay epígrafe donde anclarlo, no se inserta: mejor sin caja que con la
    // caja colgando detrás de la firma.
    if (opts.insertHtml && insertAt >= 0) out.splice(insertAt, 0, opts.insertHtml);
    return out.join('');
}

// Tabla de datos (label/valor) para resúmenes de expediente.
function emailDataTable(rows) {
    const body = rows.filter(Boolean).map(([k, v]) =>
        `<tr><td style="padding:5px 0;${FONT}font-size:13px;line-height:20px;color:${BRAND.muted};white-space:nowrap;vertical-align:top;">${k}</td><td style="padding:5px 0 5px 14px;${FONT}font-size:13px;line-height:20px;color:${BRAND.text};font-weight:700;">${v || '—'}</td></tr>`
    ).join('');
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">${body}</table>`;
}

// La firma de PERSONA (regla 164): se cierra con Fran, no con «El equipo». La misma
// del email de la carta de pago y del portal del cliente.
function emailFirma() {
    return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin-top:8px;border-top:1px solid ${BRAND.border};"><tr><td style="padding-top:22px;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td valign="middle" width="64" style="width:64px;padding-right:14px;"><img src="${EMAIL_ASSETS}/logo-circular.png" width="52" height="52" alt="BROKERGY" style="display:block;width:52px;height:52px;border:0;border-radius:50%;"></td>
        <td valign="middle" style="border-left:3px solid ${BRAND.orange};padding-left:14px;${FONT}font-size:13px;line-height:19px;color:${BRAND.muted};">
          <div style="${FONT}font-size:15px;line-height:21px;font-weight:700;color:${BRAND.text};">Fran Moya</div>
          <div>CEO de BROKERGY · Ingeniero colegiado nº 1779 COGITI</div>
          <div style="padding-top:4px;"><a href="tel:+34623926179" style="color:${BRAND.orangeDark};font-weight:700;text-decoration:none;">623 926 179</a> &nbsp;·&nbsp; <a href="https://brokergy.es" style="color:${BRAND.orangeDark};text-decoration:none;">brokergy.es</a></div>
        </td>
      </tr></table>
    </td></tr></table>`;
}

// Shell de marca para TODOS los emails (cliente/instalador/certificador), en el
// registro «carta de pago» (regla 164): papel gris claro, tarjeta blanca de 18 px,
// filete naranja → verde arriba, logo, titular en la display, pill opcional,
// cuerpo, la firma de Fran y el pie. pill = { emoji, text, bg, color } | null.
// `firma: false` en los avisos INTERNOS (al equipo, al ERP): ahí no firma nadie.
function brandEmailShell({ preheader, title, pill, contentHtml, footerNote, firma = true }) {
    const note = footerNote || 'Este mensaje se ha generado automáticamente, por favor no respondas a este correo.';
    const pillHtml = pill ? `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin-bottom:22px;"><tr><td bgcolor="${pill.bg}" style="background:${pill.bg};border-radius:999px;padding:6px 13px;"><span style="${FONT}font-size:11px;line-height:15px;font-weight:700;letter-spacing:1.3px;text-transform:uppercase;color:${pill.color};">${pill.emoji} ${escapeHtml(pill.text)}</span></td></tr></table>` : '';
    return `<!DOCTYPE html>
<html lang="es" xmlns="http://www.w3.org/1999/xhtml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Type" content="text/html; charset=UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<!--[if mso]>
<xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml>
<style>table,td,div,p,h1,h2,h3,ul,ol,li,span,a,strong,b,em{font-family:Arial,Helvetica,sans-serif !important;}</style>
<![endif]-->
<style>
  body{margin:0!important;padding:0!important;width:100%!important;background:${BRAND.bg}}
  a[x-apple-data-detectors]{color:inherit!important;text-decoration:none!important}
  @media (max-width:620px){
    .bk-container{width:100%!important}
    .bk-px{padding-left:22px!important;padding-right:22px!important}
    .bk-h1{font-size:28px!important;line-height:33px!important}
  }
</style>
<title>${escapeHtml(title)}</title>
</head>
<body style="margin:0;padding:0;background:${BRAND.bg};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preheader || '')}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.bg}" style="background:${BRAND.bg};${FONT}">
<tr><td align="center" style="padding:28px 12px;">
<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="bk-container" width="600" cellpadding="0" cellspacing="0" border="0" bgcolor="${BRAND.card}" style="width:600px;max-width:600px;background:${BRAND.card};border:1px solid ${BRAND.border};border-radius:18px;overflow:hidden;border-collapse:separate;">
<tr><td style="padding:0;font-size:0;line-height:0;">${filete(6)}</td></tr>
<tr><td class="bk-px" style="padding:26px 40px 0 40px;">
  <img src="${EMAIL_ASSETS}/logo-brokergy.png" width="150" height="29" alt="BROKERGY · Ingeniería energética" style="display:block;width:150px;height:auto;border:0;">
</td></tr>
<tr><td class="bk-px" style="padding:22px 40px 0 40px;">
  <h1 class="bk-h1" style="margin:0;${DISPLAY}font-size:32px;line-height:38px;font-weight:700;color:${BRAND.text};">${escapeHtml(title)}</h1>
</td></tr>
<tr><td class="bk-px" style="padding:22px 40px 30px 40px;">
  ${pillHtml}
  ${contentHtml}
  ${firma ? emailFirma() : ''}
</td></tr>
</table>
<table role="presentation" class="bk-container" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:600px;">
<tr><td align="center" style="padding:22px 16px 8px;">
  <p style="margin:0 0 6px 0;${FONT}font-size:11px;line-height:15px;font-weight:700;letter-spacing:1.8px;text-transform:uppercase;color:${BRAND.muted};">BROKERGY · Ingeniería energética</p>
  <p style="margin:0;${FONT}font-size:12px;line-height:18px;color:${BRAND.muted};">${note}</p>
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr>
</table>
</body>
</html>`;
}

// Compat: firma antigua certEmailShell → brandEmailShell + botón "Abrir Expediente".
function certEmailShell({ preheader, title, pillEmoji, pillText, pillBg, pillColor, contentHtml, expedienteId, portalLink }) {
    const openLink = portalLink || (expedienteId ? `https://app.brokergy.es/?exp=${expedienteId}` : null);
    const cta = openLink ? `
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;">
        <tr><td align="center" style="${FONT}font-size:13px;line-height:21px;color:${BRAND.muted};padding-bottom:14px;">Si lo prefieres, puedes abrir el expediente directamente en la app:</td></tr>
        <tr><td align="center">${emailOutlineButton(openLink, '📁 Abrir Expediente')}</td></tr>
      </table>` : '';
    return brandEmailShell({
        preheader, title,
        pill: pillText ? { emoji: pillEmoji, text: pillText, bg: pillBg, color: pillColor } : null,
        contentHtml: contentHtml + cta,
    });
}

const sendCertificadorApproveNotification = async (to, certName, numExp, phaseLabel, portalLink, folderLink, adminMessage = null, customMessage = null, extra = {}) => {
    // El asunto SIEMPRE empieza por el nº de expediente. Si el visto bueno se envía
    // como urgente, se marca con la alarma para que destaque en la bandeja.
    const isUrgent = extra.urgent === true;
    const subject = `${numExp} · ${isUrgent ? '🚨 URGENTE — ' : ''}Visto Bueno ${phaseLabel}`;
    const presentFolderLink = extra.presentFolderLink || null; // carpeta CEE INICIAL/FINAL (descarga)
    const ceeUploadLink = extra.ceeUploadLink || null;         // popup de subida del CEE registrado
    const attachments = Array.isArray(extra.attachments) ? extra.attachments : undefined;
    const GREEN = BRAND.green;

    // Cuerpo: el mensaje editado (sin las líneas de enlace, que van como botones) o el texto por defecto.
    const bodyText = stripCertLinkLines(customMessage || adminMessage || '');
    const firstName = (certName || '').trim().split(/\s+/)[0] || 'técnico';
    const bodyParagraphs = bodyText
        // El *negrita* de WhatsApp se convierte a <b> para que no salgan asteriscos sueltos.
        ? emailP(escapeHtml(bodyText).replace(/\*([^*\n]+)\*/g, '<b>$1</b>'), { pre: true, mb: 22 })
        : emailP(isUrgent ? `🚨<strong>¡Urgente ${escapeHtml(firstName)}!</strong> 🚨` : `¡Hola ${escapeHtml(firstName)}!`) +
          emailP(`Hemos revisado el <strong>${phaseLabel}</strong> del expediente <strong>${numExp}</strong> y tiene nuestro visto bueno. Ya puedes proceder a registrarlo en Industria.`) +
          (isUrgent ? emailP('🚨 Te pedimos que lo <strong>priorices</strong>: necesitamos el registro con carácter <strong>URGENTE</strong> para poder cumplir con los plazos del programa de ayudas.') : '') +
          emailP('¡Gracias!', { mb: 22 });

    // Aviso destacado de urgencia (va sobre el cuerpo, tanto si el mensaje es editado
    // como si es el de por defecto).
    const urgentBanner = isUrgent
        ? emailBox(emailP('🚨 REGISTRO URGENTE — Por favor, prioriza este expediente', { size: 14, bold: true, color: '#B42318', center: true, mb: 0 }), { bg: '#FDECEC', border: '#F0B4B4', pad: '14px 18px' })
        : '';

    // ── LOS DOS PASOS QUE LE QUEDAN ──────────────────────────────────────────
    // Firmar y presentar. Iban sueltos como "descarga" y "sube", y entre medias
    // quedaban fuera de la app las dos cosas que se torcían: la FECHA con la que
    // firma (Autofirma sella con el reloj de su ordenador) y el SITIO del recuadro
    // de la firma, que colocaba a ojo. `presentarLink` le lleva a los dos pasos
    // guiados; los enlaces sueltos de abajo siguen para quien ya tenga su rutina.
    const presentarLink = extra.presentarLink || null;
    const fechaFirma = extra.fechaFirma || null;   // dd/mm/aaaa

    const pasosBox = presentarLink ? emailBox(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            <tr><td align="center" style="padding-bottom:10px;">
              ${emailP('Paso 1 · Firma el certificado', { size: 15, bold: true, center: true, mb: 8 })}
              ${emailP('Se te abre el documento con el recuadro de la firma ya colocado: solo tienes que firmar con tu certificado.', { size: 13, color: BRAND.muted, center: true, mb: fechaFirma ? 10 : 14 })}
              ${fechaFirma ? emailP(`Fírmalo con fecha <strong>${fechaFirma}</strong>, la misma con la que se emitió el certificado.`, { size: 13, center: true, mb: 14 }) : ''}
            </td></tr>
            <tr><td align="center" style="padding-bottom:22px;">
              ${emailP('Paso 2 · Preséntalo en el Registro', { size: 15, bold: true, center: true, mb: 8 })}
              ${emailP('Te lleva al borrador con lo que va en cada casilla del formulario y los documentos listos para anexar.', { size: 13, color: BRAND.muted, center: true, mb: 14 })}
              ${certButton(presentarLink, '🖊️ Firmar y presentar', BRAND.orange)}
            </td></tr>
          </table>`,
        { pad: '24px 22px 2px 22px' }
    ) : '';

    // Con los dos pasos guiados encima, los enlaces sueltos son secundarios: UNA
    // acción principal por correo (regla 164).
    const botonSuelto = (href, label) => (presentarLink ? emailOutlineButton(href, label) : certButton(href, label, GREEN));
    const stepsBox = (presentFolderLink || ceeUploadLink) ? emailBox(
        `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
            ${presentFolderLink ? `<tr><td align="center" style="padding-bottom:22px;">
              ${emailP('1 · Descarga los archivos para presentarlos', { size: 14, bold: true, center: true, mb: 12 })}
              ${botonSuelto(presentFolderLink, `📄 Descargar CEE (${phaseLabel})`)}
            </td></tr>` : ''}
            ${ceeUploadLink ? `<tr><td align="center" style="padding-bottom:22px;">
              ${emailP('2 · Una vez presentado en Industria, puedes subirlo directamente aquí', { size: 14, bold: true, center: true, mb: 12 })}
              ${emailP('Sube el CEE registrado (etiqueta energética + justificante de registro). Se guardará automáticamente en el expediente.', { size: 13, color: BRAND.muted, center: true, mb: 14 })}
              ${botonSuelto(ceeUploadLink, '📤 Subir CEE registrado')}
            </td></tr>` : ''}
          </table>`,
        { pad: '24px 22px 2px 22px' }
    ) : '';

    const attachNote = (attachments && attachments.length)
        ? emailP(`📎 Se adjuntan ${attachments.length} archivo(s) del CEE a este correo.`, { size: 12, color: BRAND.muted, center: true })
        : '';

    // Ficha del cliente: el certificador la necesita a mano al registrar en Industria.
    const filas = clienteDataRows(extra.clienteData).filter(Boolean);
    const clienteBox = filas.length ? emailBox(
        emailP('📋 Datos del cliente', { size: 11, bold: true, color: BRAND.muted, mb: 12, css: 'letter-spacing:1px;text-transform:uppercase;' }) +
        emailDataTable(filas.map(([k, v]) => [escapeHtml(k), v])),
        { pad: '18px 22px' }
    ) : '';

    const html = certEmailShell({
        preheader: isUrgent
            ? `🚨 URGENTE — Tu ${phaseLabel} ha sido validado, priorízalo: ya puedes registrarlo en Industria.`
            : `Tu ${phaseLabel} ha sido validado — ya puedes registrarlo en Industria.`,
        title: isUrgent ? 'Certificado Validado — Urgente' : 'Certificado Validado',
        pillEmoji: isUrgent ? '🚨' : '✅',
        pillText: isUrgent ? 'Visto Bueno · Urgente' : 'Visto Bueno',
        pillBg: isUrgent ? '#FDECEC' : '#EEF6E1',
        pillColor: isUrgent ? '#B42318' : '#5C9A1B',
        contentHtml: urgentBanner + bodyParagraphs + clienteBox + pasosBox + stepsBox + attachNote,
        portalLink,
    });

    const text = customMessage
        || `${isUrgent ? '🚨 URGENTE 🚨\n\n' : ''}Hola ${certName}, el ${phaseLabel} ha sido validado. Puedes proceder a registrarlo.${isUrgent ? ' Te pedimos que lo priorices: necesitamos el registro con carácter URGENTE.' : ''}`;
    return sendMail({ to, subject, html, text, attachments });
};

/**
 * Notifica al cliente que el CEE Inicial ha sido presentado
 */
// `titular`: solo cuando lo lee la PERSONA DE CONTACTO del cliente (o el partner):
// entonces no es "tu expediente", es el de ese titular.
// `fotos`: lo que falta de la obra (`ceeRegistradoAviso.bloqueFotos`, para el cliente):
// solo se piden esas, y se dice lo que ya tenemos. Sin él, la lista de siempre.
const sendCeeInicialRegistradoClientEmail = async (to, clientName, numExp, portalLink, titular = null, fotos = null) => {
    const subject = `✅ CEE INICIAL PRESENTADO — ${numExp}`;
    const enlaceFotos = fotos?.link || portalLink;
    const bloqueFotosHtml = !fotos
        ? emailP('📸 <strong>Recuerda hacerle fotografías a todo:</strong>', { mb: 8 }) +
          emailList([
              'Caldera existente y placa de fabricación.',
              'Desmontaje de la caldera.',
              'Montaje de la aerotermia.',
              'Fotos de las nuevas placas de fabricación (tanto de la exterior como interior).',
          ])
        : (fotos.tenemos?.length
            ? emailP('✅ <strong>Ya tenemos estas fotos</strong> (no hace falta que las vuelvas a mandar):', { mb: 8 }) + emailList(fotos.tenemos.map(escapeHtml))
            : '') +
          (fotos.antes?.length
            ? emailP('📸 <strong>Antes de empezar la obra</strong> necesitamos (después ya no se pueden hacer):', { mb: 8 }) + emailList(fotos.antes.map(escapeHtml))
            : '') +
          (fotos.despues?.length
            ? emailP('📸 <strong>Durante y al terminar la obra</strong>, recuerda hacer fotos de:', { mb: 8 }) + emailList(fotos.despues.map(escapeHtml))
            : '') +
          (fotos.completo
            ? emailP('✅ Ya tenemos todas las fotos de la obra: no tienes que mandarnos nada más por ahora. ¡Gracias!', { mb: 22 })
            : '');
    const delExp = titular
        ? `del expediente <strong>${escapeHtml(numExp)}</strong> de <strong>${escapeHtml(titular)}</strong>`
        : `de tu expediente <strong>${escapeHtml(numExp)}</strong>`;

    const html = brandEmailShell({
        preheader: titular
            ? `El CEE Inicial del expediente ${numExp} de ${titular} ya ha sido presentado.`
            : `El CEE Inicial de tu expediente ${numExp} ya ha sido presentado.`,
        title: 'Certificado presentado',
        pill: PILL.success('Certificado presentado'),
        contentHtml:
            emailP(`¡Hola <strong>${escapeHtml(clientName)}</strong>!`, { mb: 15 }) +
            emailP(`Te escribimos para comunicarte que ya ha sido presentado el Certificado de Eficiencia Energética INICIAL ${delExp}.`, { color: BRAND.muted, mb: 22 }) +
            emailBox(emailP('Desde este momento ya se pueden emitir facturas y pagos.', { bold: true, color: BRAND.greenDark, mb: 0 }), { bg: BRAND.greenTint, border: BRAND.green, mb: 22 }) +
            bloqueFotosHtml +
            (fotos?.completo ? '' :
                emailP('Las fotos son la parte más importante del proceso para que podamos argumentar ante el ministerio que se ha realizado la reforma.', { size: 14, color: BRAND.muted, mb: 22 }) +
                `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;"><tr><td align="center">${emailButton(enlaceFotos, 'Subir Fotografías')}</td></tr></table>`) +
            emailP('Una vez finalizada la obra, debes comunicárnoslo por aquí para proceder con el CEE Final y el resto de la documentación.', { size: 14, color: BRAND.muted, center: true, mb: 0 }),
    });

    return sendMail({ to, subject, html, text: `Hola ${clientName}, el CEE INICIAL ha sido presentado. Ya se pueden emitir facturas y pagos. Por favor, recuerda tomar fotografías de todo el proceso de la obra.` });
};

/**
 * Notifica a Admin/Partner que el CEE (Inicial o Final) ha sido presentado
 */
// `consejo` (opcional, solo al INSTALADOR): `{ html, texto }` del consejo de factura
// (utils/consejoFactura.js). El correo lo ANUNCIA y el recuadro va al final.
// `cc` (opcional): los demás contactos del partner, en COPIA REAL de un solo correo.
const sendCeeRegistradoStaffEmail = async (to, isPartner, numExp, clientName, ubicacion, techName, phaseLabel, portalLink, notifyClientLink = null, consejo = null, cc = null) => {
    // El asunto SIEMPRE empieza por el nº de expediente (mismo criterio que el resto
    // de emails): es por lo que se busca y se ordena en la bandeja.
    const subject = `${numExp} · ✅ Registro ${phaseLabel} presentado`;

    const html = brandEmailShell({
        preheader: `Justificante de registro del ${phaseLabel} presentado — ${numExp}.`,
        title: 'Registro presentado',
        pill: PILL.success('Registro presentado'),
        contentHtml:
            emailP(`Se ha subido correctamente el justificante de registro del <strong>${escapeHtml(phaseLabel)}</strong>.`, { mb: 22 }) +
            emailBox(emailDataTable([
                ['Expediente', escapeHtml(numExp || '')],
                ['Cliente', escapeHtml(clientName || '')],
                ['Ubicación', escapeHtml(ubicacion || '')],
                // Si el expediente no tiene certificador asignado, no pintamos la fila
                // en vez de dejar un guion suelto.
                techName ? ['Certificador', escapeHtml(techName)] : null,
            ])) +
            (phaseLabel === 'CEE INICIAL'
                ? emailBox(emailP('Desde este momento ya se pueden emitir facturas y pagos.', { bold: true, color: BRAND.greenDark, mb: 0 }), { bg: BRAND.greenTint, border: BRAND.green })
                : '') +
            (consejo?.html ? emailP(escapeHtml(require('../utils/consejoFactura').FRASE_EMAIL), { color: BRAND.muted }) : '') +
            (notifyClientLink && !isPartner
                ? emailBox(
                    emailP('👆 Acción requerida', { bold: true, color: BRAND.greenDark, center: true, mb: 6 }) +
                    emailP('Pulsa el botón para enviar la notificación al cliente.', { size: 13, color: BRAND.muted, center: true, mb: 16 }) +
                    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${emailButton(notifyClientLink, '📱 Notificar al Cliente')}</td></tr></table>` +
                    emailP('Enlace de uso único · Válido 7 días', { size: 11, color: BRAND.muted, center: true, mb: 0 }),
                    { bg: BRAND.greenTint, border: BRAND.green })
                : '') +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;"><tr><td align="center">${emailOutlineButton(portalLink, '📁 Ver Expediente')}</td></tr></table>` +
            (consejo?.html || ''),
    });

    return sendMail({ to, cc: Array.isArray(cc) && cc.length ? cc : undefined, subject, html, text: `El justificante de registro del ${phaseLabel} ha sido presentado para el expediente ${numExp} del cliente ${clientName}. ${notifyClientLink && !isPartner ? 'Enlace para notificar al cliente: ' + notifyClientLink : ''}${consejo?.texto ? `

Texto recomendado para la factura:

${consejo.texto}` : ''}`,
        // Su factura en Word pre-rellena (consejoFactura, `conFactura`), si la hay.
        attachments: Array.isArray(consejo?.attachments) && consejo.attachments.length ? consejo.attachments : undefined });
};

/**
 * Avisa al equipo de que el cliente ha completado/actualizado sus datos por el
 * enlace público (email, teléfono, DNI/CIF, IBAN, justificante bancario).
 * Lleva la ficha del cliente (titular + dirección de la instalación) porque el
 * nº de expediente solo no dice de quién es el expediente.
 */
// Construye (sin enviar) asunto+HTML+texto, para poder previsualizarlo sin SMTP.
function buildDatosClienteCompletadosEmail({ numExp, partes, clienteData, portalLink }) {
    const subject = `${numExp} · 📝 Datos del cliente completados`;
    const nombre = clienteData?.nombre || '';

    const html = brandEmailShell({
        preheader: `${nombre ? nombre + ' — ' : ''}${partes} · ${numExp}`,
        title: 'Datos del cliente completados',
        pill: PILL.success('Datos completados'),
        contentHtml:
            emailP(`El cliente ha completado sus datos del expediente <strong>${escapeHtml(numExp)}</strong>.`, { mb: 22 }) +
            emailBox(emailDataTable([
                ['Expediente', escapeHtml(numExp || '')],
                ...clienteDataRows(clienteData),
                ['Actualizado', escapeHtml(partes || '')],
            ])) +
            emailBox(
                emailP('👉 Ya puedes generar y enviar los anexos al cliente para que los firme.', { bold: true, color: BRAND.greenDark, mb: 0 }),
                { bg: BRAND.greenTint, border: BRAND.green }
            ) +
            (portalLink
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;"><tr><td align="center">${emailOutlineButton(portalLink, '📁 Ver Expediente')}</td></tr></table>`
                : ''),
    });

    const text = `Datos del cliente completados — ${numExp}\n\n${clienteDataText(clienteData)}Actualizado: ${partes}\n\nYa puedes generar y enviar los anexos al cliente para que los firme.${portalLink ? '\n\n' + portalLink : ''}`;
    return { subject, html, text };
}

const sendDatosClienteCompletadosEmail = async ({ to, numExp, partes, clienteData, portalLink }) => {
    const { subject, html, text } = buildDatosClienteCompletadosEmail({ numExp, partes, clienteData, portalLink });
    return sendMail({ to, subject, html, text });
};

/**
 * Avisa al equipo de que el cliente ha subido los anexos firmados por el enlace
 * público. Misma identidad y misma ficha de cliente que el aviso de datos
 * completados, más los enlaces a los firmados en Drive.
 */
function buildAnexosFirmadosEmail({ numExp, partes, clienteData, cesionLink, anexoILink, portalLink, firmaLink, pendienteContrafirma = false }) {
    const subject = `${numExp} · ${pendienteContrafirma ? '✍️ Anexos firmados — falta tu firma' : '✅ Anexos firmados recibidos'}`;
    const nombre = clienteData?.nombre || 'El cliente';

    const enlaces = [
        cesionLink ? emailButton(cesionLink, '📄 Anexo de Cesión firmado', BRAND.orange) : null,
        anexoILink ? emailButton(anexoILink, '📄 Anexo I firmado', BRAND.orange) : null,
    ].filter(Boolean);
    const enlacesHtml = enlaces.length
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;">${enlaces.map(b => `<tr><td align="center" style="padding-bottom:10px;">${b}</td></tr>`).join('')}</table>`
        : '';

    // Firma electrónica del cliente: el Convenio de Cesión necesita todavía la
    // contrafirma de Brokergy (con firma manuscrita no hace falta). El botón lleva
    // el enlace de firma DIRECTA (?firmar=cesion): abre el expediente y lanza ya el
    // popup de Autofirma sobre el PDF que subió el cliente — igual que la firma de
    // las fichas del lote. `portalLink` queda solo como respaldo.
    const contrafirmaUrl = firmaLink || portalLink;
    const contrafirmaHtml = pendienteContrafirma && contrafirmaUrl
        ? emailBox(
            emailP('✍️ Falta tu firma en el Anexo de Cesión', { bold: true, color: BRAND.orangeDark, center: true, mb: 6 }) +
            emailP('El cliente lo ha firmado electrónicamente. Pulsa el botón: se abre el expediente y salta directamente el recuadro de firma con Autofirma. Al firmar se sube a Drive y queda validado.', { size: 13, color: BRAND.muted, center: true, mb: 16 }) +
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">${emailButton(String(contrafirmaUrl).replace(/&/g, '&amp;'), '🖊️ Firmar el Anexo de Cesión', BRAND.orange)}</td></tr></table>`,
            { bg: BRAND.orangeTint, border: BRAND.orange })
        : '';

    const html = brandEmailShell({
        preheader: `${nombre} — ${partes} · ${numExp}`,
        title: pendienteContrafirma ? 'Anexos firmados — falta tu firma' : 'Anexos firmados recibidos',
        pill: pendienteContrafirma ? PILL.warning('Pendiente de tu firma', '✍️') : PILL.success('Anexos firmados'),
        contentHtml:
            emailP(`<strong>${escapeHtml(nombre)}</strong> ha subido <strong>${escapeHtml(partes)}</strong> del expediente <strong>${escapeHtml(numExp)}</strong>.`, { mb: 22 }) +
            emailBox(emailDataTable([
                ['Expediente', escapeHtml(numExp || '')],
                ...clienteDataRows(clienteData),
                ['Recibido', escapeHtml(partes || '')],
            ])) +
            contrafirmaHtml +
            enlacesHtml +
            (portalLink
                ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:4px;"><tr><td align="center">${emailOutlineButton(portalLink, '📁 Ver Expediente')}</td></tr></table>`
                : ''),
    });

    const text = `Anexos firmados recibidos — ${numExp}\n\n${clienteDataText(clienteData)}Recibido: ${partes}\n${pendienteContrafirma ? `\nFALTA LA FIRMA DE BROKERGY en el Anexo de Cesión (el cliente firmó electrónicamente).${contrafirmaUrl ? `\nFirmar ahora: ${contrafirmaUrl}` : ''}\n` : ''}${cesionLink ? `\nAnexo de Cesión firmado: ${cesionLink}` : ''}${anexoILink ? `\nAnexo I firmado: ${anexoILink}` : ''}${portalLink ? `\n\n${portalLink}` : ''}`;
    return { subject, html, text };
}

const sendAnexosFirmadosEmail = async ({ to, numExp, partes, clienteData, cesionLink, anexoILink, portalLink, firmaLink, pendienteContrafirma }) => {
    const { subject, html, text } = buildAnexosFirmadosEmail({ numExp, partes, clienteData, cesionLink, anexoILink, portalLink, firmaLink, pendienteContrafirma });
    return sendMail({ to, subject, html, text });
};

/**
 * Email genérico de entrega de un documento (CIFO al instalador, RES080 al
 * cliente…) con la MISMA identidad visual de marca que los emails al certificador
 * (brandEmailShell). El `message` es el texto editable del modal (admite
 * *negritas*); si contiene el `primaryLink`, esa línea se quita del cuerpo y el
 * enlace se renderiza como botón destacado.
 */
// Construye (sin enviar) el HTML+texto del email de documento. Exportado aparte
// para poder previsualizarlo/testearlo sin SMTP.
function buildDocumentEmailHtml({ subject, title, message, primaryLink, primaryLabel, secondaryLink, secondaryLabel, secondaryNote, pill }) {
    const rawLines = String(message || '').split('\n');
    const bodyLines = primaryLink
        ? rawLines.filter(l => !l.includes(primaryLink))
        : rawLines;
    const cleaned = bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const bodyHtml = escapeHtml(cleaned)
        .replace(/\*([^*\n]+)\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');

    const buttonBlock = primaryLink
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:8px 0 20px 0;"><tr><td align="center">${emailButton(primaryLink, primaryLabel || 'Abrir enlace', BRAND.orange)}</td></tr></table>`
        : '';
    // Botón secundario (outline): el mismo hueco que usa "Ver Expediente" en el
    // aviso de anexos firmados, pero disponible para cualquier email de documento
    // — lleva DIRECTO al expediente de la app, no solo al fichero en Drive.
    const secondaryButtonBlock = secondaryLink
        ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 20px 0;"><tr><td align="center">${emailOutlineButton(secondaryLink, secondaryLabel || 'Abrir en la app')}</td></tr></table>`
        : '';
    const noteBlock = secondaryNote
        ? emailP(secondaryNote, { size: 13, color: BRAND.muted, center: true, mb: 0 })
        : '';

    // pill puede venir ya resuelto ({emoji,text,bg,color}) o como {tone,text,emoji}.
    const resolvedPill = pill
        ? (pill.bg ? pill : (PILL[pill.tone] || PILL.neutral)(pill.text, pill.emoji))
        : null;

    const html = brandEmailShell({
        preheader: subject,
        title: title || 'BROKERGY · Ingeniería Energética',
        pill: resolvedPill,
        contentHtml: emailP(bodyHtml, { mb: buttonBlock ? 22 : 6 }) + buttonBlock + secondaryButtonBlock + noteBlock,
    });
    return { html, text: cleaned };
}

// `cc` va hasta `sendMail`, que ya sabe descartar los vacíos y los repetidos del
// `to`. Es una copia DE VERDAD (el destinatario ve quién más lo ha recibido), no
// N correos sueltos: al instalador se le manda a firmar y su comercial tiene que
// ver el mismo hilo, no otro correo idéntico del que nadie sabe que existe.
const sendDocumentEmail = async ({ to, cc, subject, title, message, primaryLink, primaryLabel, secondaryLink, secondaryLabel, secondaryNote, attachments, pill, from }) => {
    const { html, text } = buildDocumentEmailHtml({ subject, title, message, primaryLink, primaryLabel, secondaryLink, secondaryLabel, secondaryNote, pill });
    return sendMail({ to, cc, subject, html, text, attachments, from });
};

/**
 * El email de un mensaje REDACTADO (la solicitud de lo que falta al cliente o al
 * instalador) con la MISMA identidad que el resto de avisos: el texto, párrafo a
 * párrafo; una línea que es solo un enlace, como botón; y `extraHtml` (el recuadro
 * del consejo de factura) detrás. Antes salía en un <div> suelto, sin cabecera ni
 * pie de marca (Fran, 15/11/2026, 26RES060_283: «no tiene la estética del resto»).
 */
function buildSolicitudEmail({ asunto, mensaje, extraHtml = '' }) {
    const etiquetaEnlace = (url) => (/\/subir-docs\/.*need=DOC_FACTURAS/.test(url) ? 'Subir la factura'
        : /\/subir-docs\//.test(url) ? 'Subir la documentación'
        : /\/consejo-factura\//.test(url) ? 'Copiar el concepto'
            : /\/instalador\//.test(url) ? 'Abrir mi página' : 'Abrir el enlace');
    const esUrl = (l) => /^https?:\/\/\S+$/.test(l.trim());
    const bloques = String(mensaje || '').trim().split(/\n\s*\n/).map((parrafo) => {
        const lineas = parrafo.split(/\r\n|\r|\n/);
        const texto = lineas.filter(l => !esUrl(l)).join('\n').trim();
        const botones = lineas.filter(esUrl).map(u => u.trim()).map(u =>
            `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:0 0 18px;"><tr><td align="center">${emailButton(u, etiquetaEnlace(u))}</td></tr></table>`).join('');
        return (texto ? emailP(nl2br(escapeHtml(texto)), { mb: botones ? 12 : 16 }) : '') + botones;
    }).join('');
    return brandEmailShell({
        preheader: String(mensaje || '').replace(/\s+/g, ' ').trim().slice(0, 120),
        title: asunto || 'Documentación pendiente',
        contentHtml: bloques + extraHtml,
        footerNote: 'Si tienes cualquier duda, escríbenos por WhatsApp o contesta a este correo.',
    });
}

module.exports = {
    buildSolicitudEmail,
    sendDocumentEmail,
    buildDocumentEmailHtml,
    sendMail,
    getSender,
    getFallbackSender,
    emailErrorResponse,
    invalidateSenderCache,
    verifySmtp,
    sendPasswordResetEmail,
    sendLeadSummaryEmail,
    sendProposalEmail,
    sendAcceptanceNotificationEmail,
    documentacionAceptacion,
    documentacionAceptacionTexto,
    introCeeAportado,
    documentacionCeeAportado,
    documentacionCeeAportadoTexto,
    sendAnnexEmail,
    sendAdminNotificationEmail,
    sendCertificadorNotificationEmail,
    sendCertificadorFinalNotificationEmail,
    sendCeeDirectoEncargoEmail,
    sendCertificadorReminderEmail,
    sendCertificadorUrgentEmail,
    sendReviewRequestEmailToAdmin,
    sendCertifierAcceptedAdminNotification,
    sendCertificadorApproveNotification,
    sendCeeInicialRegistradoClientEmail,
    sendCeeRegistradoStaffEmail,
    sendDatosClienteCompletadosEmail,
    buildDatosClienteCompletadosEmail,
    sendAnexosFirmadosEmail,
    buildAnexosFirmadosEmail,
    // Piezas de la identidad de marca, para los avisos que se componen fuera
    // de este fichero (p. ej. el del Agente IA): un solo diseño para todos.
    brandEmailShell,
    emailP,
    emailBox,
    emailList,
    emailButton,
    emailOutlineButton,
    emailDataTable,
    PILL,
    BRAND,
    FONT,
};
