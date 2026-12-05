/**
 * Routes públicas de la landing.
 *
 * IMPORTANTE — Todas las rutas son PÚBLICAS, sin requireAuth/enforceAuth.
 * La seguridad descansa sobre:
 *   - geoGate (bloquea por provincia)
 *   - turnstileService (verifica que el envío viene de humano)
 *   - validaciones en leadService (rgpd, formato de datos)
 *
 * Endpoints expuestos:
 *   GET  /api/landing/config            → Config pública (CCAA permitidas, flags)
 *   GET  /api/landing/partner/:slug     → Branding del partner (404 si no activa)
 *   GET  /api/landing/instaladores      → Instaladores activos por provincia/distribuidor
 *   POST /api/landing/lead              → Creación del LEAD (con captcha + geoGate)
 */

const express = require('express');
const router = express.Router();
const supabase = require('../services/supabaseClient');
const { geoGate } = require('../middleware/geoGate');
const { requireAuth } = require('../middleware/auth');
const { getAvailableCCAA, ALLOWED_PROVINCES } = require('../data/allowedProvinces');
const { verifyTurnstileToken, isEnabled: isTurnstileEnabled } = require('../services/turnstileService');
const { createLead } = require('../services/leadService');
const reformaUploadService = require('../services/reformaUploadService');
const { sendLeadSummaryEmail } = require('../services/emailService');
const leadMessages = require('../services/leadMessages');
const { buildAvisoLeadAdmin } = require('../services/avisoLeadAdmin');
const { viaFmDe } = require('../utils/viaFmAlGuardar');

// Regex de validación del slug (mismo que en SQL CHECK constraint)
const SLUG_REGEX = /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/;

// ---------------------------------------------------------------------------
// GET /api/landing/config
// Devuelve la configuración pública necesaria para el frontend del funnel.
// ---------------------------------------------------------------------------
router.get('/config', (req, res) => {
    res.json({
        ccaa_atendidas: getAvailableCCAA(),
        provincias_atendidas: Object.entries(ALLOWED_PROVINCES).map(([code, info]) => ({
            code,
            provincia: info.provincia,
            ccaa: info.ccaa
        })),
        turnstile_enabled: isTurnstileEnabled(),
        presupuesto_default_eur: 15000
    });
});

// ---------------------------------------------------------------------------
// GET /api/landing/partner/:slug
// Devuelve branding del partner para la landing white-label.
// 404 si el slug no existe o la landing no está activa.
// ---------------------------------------------------------------------------
router.get('/partner/:slug', async (req, res) => {
    const { slug } = req.params;

    if (!slug || !SLUG_REGEX.test(slug)) {
        return res.status(400).json({ error: 'Formato de slug inválido', code: 'INVALID_SLUG' });
    }

    try {
        const { data, error } = await supabase
            .from('prescriptores')
            .select('id_empresa, acronimo, razon_social, logo_empresa, landing_slug, landing_activa, landing_color_primary, landing_titulo, landing_subtitulo, landing_telefono_contacto, landing_email_contacto, tipo_empresa, provincia, ccaa')
            .eq('landing_slug', slug)
            .eq('landing_activa', true)
            .maybeSingle();

        if (error) {
            console.error('[landing/partner] Error:', error.message);
            return res.status(500).json({ error: 'Error consultando el partner' });
        }
        if (!data) {
            return res.status(404).json({ error: 'Landing no encontrada', code: 'PARTNER_NOT_FOUND' });
        }

        // Solo exponemos campos seguros (no devolvemos email, tlf interno, cif, etc.)
        res.json({
            slug: data.landing_slug,
            nombre_comercial: data.acronimo || data.razon_social,
            logo_url: data.logo_empresa,
            color_primary: data.landing_color_primary,
            titulo: data.landing_titulo,
            subtitulo: data.landing_subtitulo,
            telefono_contacto: data.landing_telefono_contacto,
            email_contacto: data.landing_email_contacto,
            tipo_empresa: data.tipo_empresa,
            provincia: data.provincia,
            ccaa: data.ccaa
        });
    } catch (err) {
        console.error('[landing/partner] Excepción:', err);
        res.status(500).json({ error: 'Error inesperado' });
    }
});

// ---------------------------------------------------------------------------
// GET /api/landing/instaladores?provincia=XX&distribuidor_slug=YY
// Lista instaladores activos para la pantalla final del funnel.
//
// Si distribuidor_slug se proporciona, filtra por instaladores vinculados a
// ese distribuidor vía tabla distribuidor_instalador. Si no, devuelve todos
// los instaladores con landing_activa=true en la provincia indicada.
// ---------------------------------------------------------------------------
router.get('/instaladores', async (req, res) => {
    const provincia = (req.query.provincia || '').toString().trim();
    const distribuidorSlug = (req.query.distribuidor_slug || '').toString().trim();

    if (!provincia) {
        return res.status(400).json({ error: 'Falta el parámetro `provincia`', code: 'MISSING_PROVINCIA' });
    }

    try {
        let instaladorIds = null;

        // Si viene con distribuidor, primero resolvemos sus instaladores vinculados
        if (distribuidorSlug) {
            if (!SLUG_REGEX.test(distribuidorSlug)) {
                return res.status(400).json({ error: 'Formato de distribuidor_slug inválido' });
            }

            const { data: dist, error: distErr } = await supabase
                .from('prescriptores')
                .select('id_empresa')
                .eq('landing_slug', distribuidorSlug)
                .maybeSingle();

            if (distErr) console.error('[landing/instaladores] Error buscando distribuidor:', distErr.message);
            if (!dist) {
                return res.json({ instaladores: [], origen: 'sin_distribuidor' });
            }

            const { data: links, error: linksErr } = await supabase
                .from('distribuidor_instalador')
                .select('instalador_id')
                .eq('distribuidor_id', dist.id_empresa);

            if (linksErr) console.error('[landing/instaladores] Error consultando vínculos:', linksErr.message);
            instaladorIds = (links || []).map(l => l.instalador_id);

            // Si el distribuidor no tiene instaladores asociados, vamos a fallback
            // (mostramos todos los instaladores de la provincia).
            if (instaladorIds.length === 0) instaladorIds = null;
        }

        let query = supabase
            .from('prescriptores')
            .select('id_empresa, acronimo, razon_social, logo_empresa, provincia, ccaa, tipo_empresa, landing_telefono_contacto')
            .eq('tipo_empresa', 'INSTALADOR')
            .ilike('provincia', provincia)
            .limit(8);

        if (instaladorIds) {
            query = query.in('id_empresa', instaladorIds);
        }

        const { data, error } = await query;
        if (error) {
            console.error('[landing/instaladores] Error:', error.message);
            return res.status(500).json({ error: 'Error consultando instaladores' });
        }

        const instaladores = (data || []).map(p => ({
            id: p.id_empresa,
            nombre: p.acronimo || p.razon_social,
            logo_url: p.logo_empresa,
            provincia: p.provincia,
            ccaa: p.ccaa,
            telefono_contacto: p.landing_telefono_contacto
        }));

        res.json({
            instaladores,
            origen: distribuidorSlug
                ? (instaladorIds ? 'distribuidor' : 'fallback_provincia')
                : 'provincia'
        });
    } catch (err) {
        console.error('[landing/instaladores] Excepción:', err);
        res.status(500).json({ error: 'Error inesperado' });
    }
});

// ---------------------------------------------------------------------------
// GET /api/landing/check-rc/:rc
// Verifica si ya existe alguna oportunidad para esa referencia catastral.
// Solo devuelve metadata segura (no expone email/tlf/nombre del cliente que
// la creó). Se usa en la landing para avisar "ya hicimos una simulación
// para esta vivienda" sin filtrar datos personales.
// ---------------------------------------------------------------------------
router.get('/check-rc/:rc', async (req, res) => {
    const { rc } = req.params;
    if (!rc || rc.length < 14) {
        return res.status(400).json({ error: 'RC inválida', code: 'INVALID_RC' });
    }
    try {
        const { data, error } = await supabase
            .from('oportunidades')
            .select('id_oportunidad, created_at, ficha, datos_calculo')
            .eq('ref_catastral', rc)
            .order('created_at', { ascending: false })
            .limit(1);

        if (error) {
            console.error('[landing/check-rc] Error:', error.message);
            return res.status(500).json({ error: 'Error consulta' });
        }
        if (!data || data.length === 0) {
            return res.json({ exists: false });
        }

        const op = data[0];
        const diffDays = Math.floor((Date.now() - new Date(op.created_at).getTime()) / 86400000);
        return res.json({
            exists: true,
            idOportunidad: op.id_oportunidad || null,
            createdAt: op.created_at,
            daysAgo: diffDays,
            ficha: op.ficha,
            origen: op.datos_calculo?.origen || null,
            estado: op.datos_calculo?.estado || null
        });
    } catch (err) {
        console.error('[landing/check-rc] Excepción:', err);
        res.status(500).json({ error: 'Error inesperado' });
    }
});

// ---------------------------------------------------------------------------
// POST /api/landing/lead
// Crea un LEAD en estado='LEAD' a partir del funnel completo.
//
// Body esperado:
// {
//   provinceCode: '28',                ← geoGate validará
//   turnstile_token: 'xxx',            ← turnstileService validará si está enabled
//   partner_slug: 'mi-instalador' | null,
//   contacto: { nombre, apellidos, email, tlf, dni, titular_type, rgpd_aceptado },
//   catastro: { ref_catastral, address, municipio, codigo_postal, ... },
//   funnel: { isReforma, combustible_actual, edad_caldera, ... },
//   calculatorInputs: { ... }          ← ya mapeado por el frontend
// }
// ---------------------------------------------------------------------------
// requireAuth añadido en modo "opcional" — si hay token resuelve req.user (necesario
// para identificar al partner que crea desde "Nueva Simulación" en mode='internal').
// Si no hay token, req.user queda null y el flujo público sigue funcionando normal.
router.post('/lead', requireAuth, geoGate, async (req, res) => {
    const { turnstile_token, partner_slug, contacto, catastro, funnel, calculatorInputs, precomputedResult, demandaCalefaccionPorM2, origen, delivery_preference, delivery_summary, mode } = req.body || {};
    const isInternalReq = mode === 'internal';

    // 1. Captcha (si está habilitado)
    const clientIp = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket?.remoteAddress;
    const turnstileResult = await verifyTurnstileToken(turnstile_token, clientIp);
    if (!turnstileResult.ok) {
        console.warn('[landing/lead] Captcha rechazado:', turnstileResult.errorCodes);
        return res.status(403).json({
            error: 'Verificación anti-bot fallida. Recarga la página e inténtalo de nuevo.',
            code: 'CAPTCHA_FAILED'
        });
    }

    // 2. Resolver prescriptor_id:
    //    - Si es internal (Nueva Simulación) y el user logueado es PARTNER/DISTRIBUIDOR
    //      → su prescriptor_id (auto-asignación, no se pregunta en el form)
    //    - Si es público con partner_slug → resolver desde slug (landing white-label)
    let prescriptorId = null;
    let partnerInfo = null;   // { nombre, tel } para el co-branding del mensaje al cliente
    const rol = (req.user?.rol_nombre || req.user?.rol || '').toUpperCase();
    if (isInternalReq && req.user?.prescriptor_id && rol !== 'ADMIN') {
        prescriptorId = req.user.prescriptor_id;
    } else if (partner_slug) {
        if (!SLUG_REGEX.test(partner_slug)) {
            return res.status(400).json({ error: 'Formato de partner_slug inválido' });
        }
        const { data: partner } = await supabase
            .from('prescriptores')
            .select('id_empresa, acronimo, razon_social, landing_telefono_contacto, landing_email_contacto')
            .eq('landing_slug', partner_slug)
            .eq('landing_activa', true)
            .maybeSingle();
        prescriptorId = partner?.id_empresa || null;
        if (partner) {
            // El cliente es del instalador → la referencia de contacto de los
            // mensajes (tel/email) es la del instalador; la marca lidera Brokergy
            // ("BROKERGY · en colaboración con {Instalador}").
            partnerInfo = {
                nombre: partner.acronimo || partner.razon_social || 'tu instalador',
                tel: partner.landing_telefono_contacto || null,
                email: partner.landing_email_contacto || null,
            };
        }
    }
    // El ESCAPARATE (2026-11-10): quien escribió por WhatsApp desde la ficha de un
    // instalador de brokergy.es trae `ref=esc-<fila>` (o su teléfono está en esa fila
    // de `wa_bienvenidas`): la oportunidad nace a nombre de ESE instalador, como por
    // su landing. Nunca tumba el alta (`partnerDelLead` no lanza).
    if (!prescriptorId && !isInternalReq) {
        const delEscaparate = await require('../services/bienvenidaWhatsapp').partnerDelLead({ ref: funnel?.ref, tlf: contacto?.tlf });
        if (delEscaparate) {
            prescriptorId = delEscaparate.id_empresa;
            partnerInfo = { nombre: delEscaparate.nombre || 'tu instalador', tel: null, email: null };
            console.log(`[landing/lead] del escaparate (fila ${delEscaparate.fila}): a nombre de ${delEscaparate.nombre}`);
        }
    }

    // 3. La vía del factor multiplicador, calculada AQUÍ con lo que se va a guardar
    //    (la misma función que el guardado de la calculadora, `viaFmDe`): la columna
    //    «Vía FM» y el aviso la traen desde el alta, sin esperar a que alguien abra
    //    la calculadora. Lo que mande el navegador no se usa: es dato de ADMIN.
    let viaFm = null;
    if (!isInternalReq && precomputedResult) {
        try {
            viaFm = await viaFmDe({ inputs: calculatorInputs || {}, result: precomputedResult });
        } catch (e) {
            console.warn('[landing/lead] via_fm no calculada:', e.message);
        }
    }

    // delivery_preference llega como array desde el frontend. Se GUARDA (solo los tres valores
    // conocidos): el agente de los leads de la web escribe por el canal que el lead eligió
    // (services/leadsWeb.js). Sin elegir nada, «que me llame un técnico», como siempre.
    const CANALES_ENTREGA = ['email', 'whatsapp', 'tecnico'];
    const deliveryArr = [...new Set((Array.isArray(delivery_preference) ? delivery_preference : [delivery_preference])
        .map(v => String(v || '').trim().toLowerCase()).filter(v => CANALES_ENTREGA.includes(v)))];
    if (!deliveryArr.length) deliveryArr.push('tecnico');

    // 4. Delegar al servicio
    try {
        const result = await createLead({
            contacto: contacto || {},
            catastro: catastro || {},
            funnel: funnel || {},
            calculatorInputs: calculatorInputs || {},
            precomputedResult: precomputedResult || null,
            demandaCalefaccionPorM2: demandaCalefaccionPorM2 || null,
            geoContext: req.geoContext,
            partnerSlug: partner_slug || null,
            prescriptorId,
            mode: isInternalReq ? 'internal' : 'public',
            creatorUser: req.user || null,
            viaFm,
            deliveryPreference: isInternalReq ? null : deliveryArr,
        });

        const wantsWA      = deliveryArr.includes('whatsapp');
        const wantsEmail   = deliveryArr.includes('email');
        const wantsTecnico = deliveryArr.includes('tecnico');

        console.log(`[landing/lead] LEAD creado: ${result.id_oportunidad} (score=${result.lead_score}, caliente=${result.lead_caliente}, delivery=${deliveryArr.join(',')})`);

        // --- Enlace único de subida de documentación (TODOS los leads) ---
        // Se genera siempre el token + se expone en la respuesta para que el
        // frontend muestre el CTA de "Subir fotos" en la pantalla de resultado.
        // La carpeta Drive se crea en background (no bloquea la respuesta).
        let uploadLink = null;
        if (result.oportunidad_uuid) {
            try {
                const { token } = await reformaUploadService.attachUploadToken(result.oportunidad_uuid);
                uploadLink = reformaUploadService.buildUploadLink(result.oportunidad_uuid, token);
                result.upload_link = uploadLink;
                setImmediate(async () => {
                    try { await reformaUploadService.ensureDriveFolder(result.oportunidad_uuid); }
                    catch (e) { console.error('[lead/upload] Error creando carpeta Drive:', e.message); }
                });
            } catch (e) {
                console.error('[lead/upload] No se pudo preparar el enlace de subida:', e.message);
            }
        }

        // --- Entrega de la propuesta al cliente según su preferencia ---
        // Los valores financieros vienen pre-calculados desde el frontend en
        // delivery_summary. Se ejecuta en background (setImmediate) para no
        // bloquear la respuesta.
        //
        // Lógica comercial (ver services/leadMessages.js):
        //   - Eligió "técnico" O bono CAE < 1.000 € → mensaje SUAVE (sin cifras
        //     flojas, "un técnico revisará tu expediente").
        //   - Eligió WhatsApp/email y CAE ≥ 1.000 € → PROPUESTA COMPLETA con
        //     cifras y, en WhatsApp, PDF adjunto.
        //   - Si eligió "técnico" se envía igualmente un acuse por el canal que
        //     haya facilitado (antes no recibía nada).
        const ds = delivery_summary || {};
        const caeN  = ds.cae  || 0;
        const messageType = leadMessages.pickMessageType({ wantsTecnico, caeNeto: caeN });

        // Canales destino: si pidió técnico, acusamos por lo que tengamos;
        // si no, respetamos los canales que eligió.
        const toWA    = wantsTecnico ? !!contacto?.tlf   : (wantsWA    && !!contacto?.tlf);
        const toEmail = wantsTecnico ? !!contacto?.email : (wantsEmail && !!contacto?.email);

        if (toWA || toEmail) {
            const msgArgs = {
                type: messageType,
                nombre: contacto?.nombre,
                idOportunidad: result.id_oportunidad,
                isReforma: !!funnel?.isReforma,
                cae:    caeN,
                irpf:   ds.irpf   || 0,
                neta:   ds.neta   || 0,
                ahorro: ds.ahorro || 0,
                fuelLabel: ds.fuelLabel || null,
                co2:    ds.co2 || 0,
                uploadLink,
                // Mismo criterio que `funnelToInputs`: 'documento' es un presupuesto/factura
                // REAL leído por OCR, no una estimación. Sin incluirlo, al lead que acaba
                // de soltar su presupuesto se le decía que su simulación era orientativa.
                presupuestoEstimado: !(['tengo', 'documento'].includes(funnel?.presupuesto_modo) && Number(funnel?.presupuesto_eur) > 0),
                partner: partnerInfo,
                edadCaldera: funnel?.edad_caldera || null,
                timeline: funnel?.timeline || null,
            };

            setImmediate(async () => {
                try {
                    if (toWA) {
                        const whatsappService = require('../services/whatsappService');
                        const text = await leadMessages.buildWhatsAppMessage(msgArgs);
                        // En propuesta completa adjuntamos el PDF one-pager. sendMedia
                        // exige cliente WhatsApp listo y puede fallar (puppeteer / no
                        // ready) → en ese caso caemos a sendText (cola persistente),
                        // así el cliente SIEMPRE recibe al menos el texto.
                        let sent = false;
                        if (messageType === 'completa') {
                            try {
                                const pdfBase64 = await leadMessages.generateProposalPdfBase64(msgArgs);
                                await whatsappService.sendMedia(
                                    contacto.tlf,
                                    { base64: pdfBase64, filename: `Propuesta_Brokergy_${result.id_oportunidad}.pdf`, mimetype: 'application/pdf' },
                                    { caption: text, splitCaption: true }
                                );
                                sent = true;
                            } catch (e) {
                                console.warn('[landing/delivery] PDF/sendMedia falló, fallback a texto:', e.message);
                            }
                        }
                        if (!sent) {
                            // sendText tiene cola persistente: si WhatsApp no está listo,
                            // el mensaje queda PENDING y se envía al reconectar.
                            await whatsappService.sendText(contacto.tlf, text);
                        }
                        console.log(`[landing/delivery] WhatsApp (${messageType}) → ${contacto.tlf}`);
                    }

                    if (toEmail) {
                        await sendLeadSummaryEmail({
                            to: contacto.email,
                            ...msgArgs,
                        });
                        console.log(`[landing/delivery] Email (${messageType}) → ${contacto.email}`);
                    }
                } catch (e) {
                    console.error('[landing/delivery] Error entregando propuesta al cliente:', e.message);
                }
            });
        }

        // --- Aviso al chat de administración (NO al cliente — el cliente ya
        //     recibe el mensaje proposal-style del bloque anterior con datos
        //     económicos y enlace de subida). Desde el 09/11/2026 sale con TODO
        //     lead público, sea de caldera o de reforma: antes solo con
        //     `origen === 'reforma'` y un lead de caldera entraba sin avisar. ---
        if (!isInternalReq) {
            setImmediate(async () => {
                try {
                    const whatsappService = require('../services/whatsappService');
                    const adminMsg = buildAvisoLeadAdmin({
                        result, contacto: contacto || {}, catastro: catastro || {}, funnel: funnel || {},
                        inputs: calculatorInputs || {}, calc: precomputedResult || null,
                        geoContext: req.geoContext || {}, partner: partnerInfo,
                        canales: deliveryArr, uploadLink, viaFm,
                    });
                    whatsappService.sendText(process.env.WHATSAPP_ADMIN_CHAT || '34623926179', adminMsg).catch(() => {});
                } catch (e) { console.error('[reforma/lead] Error avisando al admin:', e.message); }
            });
        }

        return res.status(201).json(result);
    } catch (err) {
        console.error('[landing/lead] Error creando lead:', err.message);
        const msg = err.message || 'Error creando el lead';
        // Errores de validación → 400; errores BD/internos → 500
        const isValidation = /Falta|obligatorio|inválid|inválido|Necesitamos/i.test(msg);
        return res.status(isValidation ? 400 : 500).json({ error: msg });
    }
});

module.exports = router;
