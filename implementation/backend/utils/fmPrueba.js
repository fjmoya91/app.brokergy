// ============================================================================
// fmPrueba.js — el MODO PRUEBA del formulario «¿te interesa el factor
// multiplicador?» (/fm/:id). Fran, 03/12/2026: «vamos a hacer una prueba como si
// yo fuese José Grande y me envías todo lo que recibiría el cliente… que a él no
// le llegue nada». El enlace de prueba enseña los datos REALES del expediente
// pero NO escribe nada: ni el token, ni la oferta, ni `visto_at`, ni la respuesta,
// ni el historial, ni el paso a FM, ni el enlace de subida.
//
// · Solo funciona con `FM_PRUEBA_ENABLED=true` (el .env local; en producción no).
// · El token es un HMAC del id y de las dos cifras con INTERNAL_API_KEY: nadie
//   puede fabricar uno ni cambiar la cifra en la URL sin la clave.
// · URL: /fm/:id?token=<hmac>&prueba=<hasta>-<vigente>
//   (la saca `node scripts/fm_formularios.mjs prueba <nº>`).
// ============================================================================
const crypto = require('crypto');

const activo = () => String(process.env.FM_PRUEBA_ENABLED || '').toLowerCase() === 'true'
    && !!process.env.INTERNAL_API_KEY;

function tokenPrueba(id, hasta, vigente) {
    return crypto.createHmac('sha256', String(process.env.INTERNAL_API_KEY || ''))
        .update(`fm-prueba:${id}:${Math.round(hasta)}:${Math.round(vigente)}`)
        .digest('hex').slice(0, 32);
}

/** `prueba` = «5309-3254». Devuelve { hasta_eur, vigente_eur } o null si no vale. */
function leerPrueba(id, prueba, token) {
    if (!activo() || !prueba) return null;
    const m = /^(\d{1,7})-(\d{1,7})$/.exec(String(prueba));
    if (!m) return null;
    const hasta = Number(m[1]);
    const vigente = Number(m[2]);
    if (!(hasta > 0)) return null;
    const a = Buffer.from(tokenPrueba(id, hasta, vigente), 'utf8');
    const b = Buffer.from(String(token || ''), 'utf8');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
    return { hasta_eur: hasta, vigente_eur: vigente };
}

function urlPrueba(frontend, id, hasta, vigente) {
    const h = Math.round(hasta);
    const v = Math.round(vigente);
    return `${frontend}/fm/${id}?token=${tokenPrueba(id, h, v)}&prueba=${h}-${v}`;
}

module.exports = { activo, tokenPrueba, leerPrueba, urlPrueba };
