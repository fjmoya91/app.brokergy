/**
 * certappCaptacion — apunta en `certapp_captacion` al técnico que firmó un CEE que NO
 * es nuestro, para ofrecerle después la app de certificadores (cee.brokergy.es).
 *
 * Fran, 01/12/2026 (26RES060_OP381): «cuando lo aporte otro certificador, quiero que se
 * registre en la base de datos para luego poder enviar información de nuestra aplicación».
 * La tabla y sus estados: docs/conocimiento/certificadores-app/captacion-de-certificadores.md.
 *
 * REGLAS:
 * - Solo con NIF o email (sin ninguno de los dos no hay a quién escribir ni cómo no
 *   duplicarlo). NIF y email son únicos en la tabla: un segundo CEE del mismo técnico no
 *   crea otra fila.
 * - No entra quien ya usa la app (`certapp_cuentas`) ni quien se apuntó a la beta
 *   (`certapp_beta_solicitudes`): ya la conocen. Así queda fuera también Fran.
 * - Nace `POR_CONTACTAR`, sin consentimiento: no ha consentido nada (RGPD), así que el
 *   primer contacto es personal, no un envío comercial en bloque.
 * - Nunca rompe la lectura del CEE: cualquier fallo se registra en el log y ya está.
 */
const supabase = require('./supabaseClient');

const limpio = (v) => {
    const s = String(v ?? '').trim();
    return s && s !== '-' ? s : null;
};

function datosDeCertificador(c = {}) {
    const nif = limpio(c.nif)?.toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
    const email = limpio(c.email)?.toLowerCase() || null;
    return {
        nombre: limpio(c.nombre) || limpio(c.razon_social),
        nif,
        razon_social: limpio(c.razon_social),
        titulacion: limpio(c.titulacion),
        email: email && /@/.test(email) ? email : null,
        telefono: limpio(c.telefono)?.replace(/[^\d+]/g, '') || null,
        direccion: limpio(c.direccion),
        municipio: limpio(c.municipio),
        codigo_postal: limpio(c.codigo_postal),
        provincia: limpio(c.provincia),
    };
}

/** ¿Ya está en esa tabla, por NIF o por email? */
async function existe(tabla, { nif, email }, colNif = 'nif') {
    const filtros = [];
    if (nif && colNif) filtros.push(`${colNif}.ilike.${nif}`);
    if (email) filtros.push(`email.ilike.${email}`);
    if (!filtros.length) return false;
    const { data, error } = await supabase.from(tabla).select('id').or(filtros.join(',')).limit(1);
    if (error) throw error;
    return (data || []).length > 0;
}

/**
 * @param {object} cee  lo que devuelve el lector (`extractCeeFromPdf`), con `certificador`.
 * @param {object} o.ref  de dónde sale (obra, nº o «leído en la app»), para `fuente_ref`.
 * @returns {Promise<{alta:boolean, motivo?:string, id?:string}>}
 */
async function registrarCertificadorDeCee(cee, { ref = null, software = null } = {}) {
    try {
        const d = datosDeCertificador(cee?.certificador || {});
        if (!d.nombre || (!d.nif && !d.email)) return { alta: false, motivo: 'el CEE no trae nombre y NIF o email' };
        if (await existe('certapp_captacion', d)) return { alta: false, motivo: 'ya estaba en la lista' };
        if (await existe('certapp_cuentas', d)) return { alta: false, motivo: 'ya tiene cuenta en la app' };
        if (await existe('certapp_beta_solicitudes', d, null)) return { alta: false, motivo: 'ya se apuntó a la beta' };
        const rc = limpio(cee?.referencia_catastral);
        const fecha = limpio(cee?.fecha_certificado);
        const fuenteRef = [`CEE${fecha ? ` ${fecha.split('-').reverse().join('/')}` : ''}${rc ? ` RC ${rc}` : ''}`, ref ? `(${ref})` : null]
            .filter(Boolean).join(' ');
        const { data, error } = await supabase.from('certapp_captacion').insert({
            ...d,
            software,
            fuente: 'CEE',
            fuente_ref: fuenteRef,
            estado: 'POR_CONTACTAR',
        }).select('id').single();
        if (error) throw error;
        console.log(`[certappCaptacion] ${d.nombre}: apuntado para ofrecerle la app (${fuenteRef}).`);
        return { alta: true, id: data.id };
    } catch (e) {
        console.warn('[certappCaptacion] no se pudo apuntar al certificador:', e.message);
        return { alta: false, motivo: e.message };
    }
}

module.exports = { registrarCertificadorDeCee, datosDeCertificador };
