// routes/publicContacto.js — el formulario de contacto de la web pública (brokergy.es).
//
// POST /api/public/contacto  → correo a info@brokergy.es (04/12/2026, Fran: «que se añada un
// formulario de contacto en la web si no lo tiene, que nos llegue a info@brokergy.es»).
//
// Sin base de datos y sin cookies: lo que escribe la persona va SOLO en el correo (la web es
// estática y no guarda nada). Antispam sin terceros: un campo trampa oculto (`web`) que una
// persona no ve, un tiempo mínimo de relleno (`t`, milisegundos desde que se pintó el
// formulario) y un límite por IP y otro global. Al bot se le contesta «ok» para que no insista.
//
// Cuerpo: { nombre, email?, telefono?, mensaje, obra: 'si'|'no'|'', privacidad: true,
//           pagina?, web (trampa), t }
const express = require('express');
const router = express.Router();
const { esEmail, texto, textoLargo, escapeHtml, ipDe, limitador } = require('../services/certapp/comun');

const DESTINO = process.env.CONTACTO_WEB_DESTINO || 'info@brokergy.es';
const T_MINIMO_MS = 3000;                         // nadie lee y escribe el formulario en menos de 3 s
const porIp = limitador(5, 60 * 60 * 1000);       // 5 mensajes por hora y por IP
const global = limitador(60, 60 * 60 * 1000);     // y 60 por hora en total (por si llueven IPs)

const OBRA = { si: 'Sí, ya está hecha', no: 'No, todavía no', '': 'No lo ha dicho' };

router.post('/', async (req, res) => {
    try {
        const b = req.body || {};
        // Trampa y prisa: se contesta como si todo fuera bien y no se envía nada.
        if (b.web) return res.json({ ok: true });
        const t = Number(b.t);
        if (!Number.isFinite(t) || t < T_MINIMO_MS) return res.json({ ok: true });

        const nombre = texto(b.nombre, 120);
        const email = texto(b.email, 150)?.toLowerCase() || null;
        const telefono = texto(b.telefono, 30);
        const mensaje = textoLargo(b.mensaje, 3000);
        const obra = ['si', 'no'].includes(b.obra) ? b.obra : '';
        const pagina = texto(b.pagina, 200);

        if (!nombre || nombre.length < 2) return res.status(400).json({ error: 'Dinos tu nombre.' });
        const emailOk = email && esEmail(email);
        const telOk = telefono && telefono.replace(/\D/g, '').length >= 9;
        if (email && !emailOk) return res.status(400).json({ error: 'Revisa el correo: no parece bien escrito.' });
        if (telefono && !telOk) return res.status(400).json({ error: 'Revisa el teléfono: faltan números.' });
        if (!emailOk && !telOk) return res.status(400).json({ error: 'Déjanos un correo o un teléfono para contestarte.' });
        if (!mensaje || mensaje.length < 5) return res.status(400).json({ error: 'Cuéntanos en el mensaje qué necesitas.' });
        if (b.privacidad !== true && b.privacidad !== 'on' && b.privacidad !== 'true') {
            return res.status(400).json({ error: 'Para enviarlo, acepta la política de privacidad.' });
        }

        if (!porIp(ipDe(req)) || !global('todos')) {
            return res.status(429).json({ error: 'Has enviado varios mensajes seguidos. Escríbenos a info@brokergy.es.' });
        }

        const { sendMail } = require('../services/emailService');
        const filas = [
            ['Nombre', nombre],
            ['Correo', email || '—'],
            ['Teléfono', telefono || '—'],
            ['¿Obra hecha?', OBRA[obra]],
            ['Desde la página', pagina || '—'],
        ];
        const html = `<h2 style="margin:0 0 12px">Mensaje desde el formulario de brokergy.es</h2>
<table cellpadding="6" style="border-collapse:collapse">${filas.map(([k, v]) =>
            `<tr><td><b>${escapeHtml(k)}</b></td><td>${escapeHtml(v)}</td></tr>`).join('')}</table>
<p style="margin:16px 0 6px"><b>Mensaje</b></p>
<div style="white-space:pre-wrap;padding:12px;border-left:3px solid #ccc">${escapeHtml(mensaje)}</div>
<p style="margin-top:16px;color:#888;font-size:12px">Ha aceptado la política de privacidad de brokergy.es. Este correo es el único sitio donde quedan sus datos.</p>`;
        const text = `Mensaje desde el formulario de brokergy.es\n\n${filas.map(([k, v]) => `${k}: ${v}`).join('\n')}\n\nMensaje:\n${mensaje}`;

        await sendMail({
            to: DESTINO,
            subject: `📩 Web: ${nombre}${obra === 'si' ? ' (obra hecha)' : ''}`,
            html, text,
            replyTo: emailOk ? email : undefined,
        });
        return res.json({ ok: true });
    } catch (e) {
        console.error('[public/contacto]', e.message);
        return res.status(500).json({ error: 'No se ha podido enviar. Escríbenos a info@brokergy.es.' });
    }
});

module.exports = router;
