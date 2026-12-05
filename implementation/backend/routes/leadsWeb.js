// ─── routes/leadsWeb — el agente de los leads de la web ──────────────────────
//
// Los que piden «Calcula tu ayuda» en la web: a quién se le ha escrito, qué caso es y en qué
// estado está, y la vuelta a mano (en seco, para ver lo que haría, o de verdad).
// Servicio: services/leadsWeb.js. Por qué y cómo: docs/conocimiento/claude-automatizacion/el-agente-de-leads-web.md
//
// Lo que escribe a un tercero (la vuelta de verdad) va con `staffOClaveInterna` (regla 102).
// La vuelta EN SECO no escribe ni envía nada, pero enseña nombres y textos: también es del equipo.

const express = require('express');
const router = express.Router();
const { staffOnly, staffOClaveInterna } = require('../middleware/auth');
const leadsWeb = require('../services/leadsWeb');

const usuarioDe = (req) => (req.internalCall ? 'CLAUDE'
    : req.user?.rol_nombre === 'ADMIN' ? 'ADMINISTRADOR'
        : (req.user?.acronimo || req.user?.razon_social || req.user?.rol_nombre || 'SISTEMA'));
const esSi = (v) => v === true || v === 'true' || v === '1' || v === 1;

// Estado del agente: encendido, modo, topes y cuántos hay en cada estado y caso.
router.get('/resumen', staffOnly, async (req, res) => {
    try {
        res.json(await leadsWeb.resumen());
    } catch (e) {
        res.status(503).json({ error: e.message });
    }
});

// Las filas del agente (sin teléfonos ni emails), filtrables por estado.
router.get('/estado', staffOnly, async (req, res) => {
    try {
        res.json({ activo: leadsWeb.activo(), modo: leadsWeb.modo(), filas: await leadsWeb.listar({ estado: req.query.estado, limit: req.query.limit }) });
    } catch (e) {
        res.status(503).json({ error: e.message });
    }
});

// Una vuelta. `seco: true` → no escribe ni envía nada y devuelve lo que haría, con los textos;
// `todo: true` (solo en seco) → sin topes ni horario. Sin `seco`, respeta LEADS_WEB_ENABLED y el modo.
router.post('/vuelta', staffOClaveInterna, async (req, res) => {
    const seco = esSi(req.body?.seco ?? req.query.seco);
    const todo = seco && esSi(req.body?.todo ?? req.query.todo);
    const inf = await leadsWeb.vuelta({ seco, todo });
    if (inf.apagado) return res.status(409).json(inf);
    if (!inf.ok) return res.status(503).json(inf);
    res.json(inf);
});

// Quitar un lead del agente a mano (ya está hablado, no quiere, lo lleva otro).
router.post('/excluir', staffOClaveInterna, async (req, res) => {
    try {
        const { numero, motivo } = req.body || {};
        res.json(await leadsWeb.excluir(numero, motivo || 'excluido a mano', usuarioDe(req)));
    } catch (e) {
        res.status(/no existe|falta/.test(e.message) ? 400 : 503).json({ error: e.message });
    }
});

module.exports = router;
