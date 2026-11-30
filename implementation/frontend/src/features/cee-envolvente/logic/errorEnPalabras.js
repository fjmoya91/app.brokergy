// ─────────────────────────────────────────────────────────────────────────────
// Un fallo de la envolvente, dicho para quien CERTIFICA (vista sencilla).
//
// Los textos de `pedirEnvolvente.js` están escritos para el equipo: dicen qué ha
// fallado por dentro («el motor», «el contenedor cee-engine en el VPS», «la
// pasarela»), que es lo que hace falta para arreglarlo. A un certificador eso no
// le sirve: necesita saber si es SU conexión, si es Catastro o si es nuestro, y
// qué hace él. Aquí se traduce, sin tocar el texto de origen (que se sigue
// anotando en el servidor y lo ve el equipo como «Detalle»).
//
// Pura: `test_vista_envolvente.mjs`.
// ─────────────────────────────────────────────────────────────────────────────

//: Palabras que no se le enseñan a un certificador.
const JERGA = /motor|contenedor|cee-engine|\bVPS\b|pasarela|geometr|georref|pickle|KeyError|traceback|\bnginx\b/i;

/**
 * `{ tipo, titulo, texto }` para un mensaje de error, o null si no hay.
 * `tipo`: 'conexion' | 'catastro' | 'sesion' | 'nuestro' | 'otro'.
 * Con `tipo: 'otro'` el texto es el ORIGINAL (ya está en palabras de persona).
 */
export function errorEnPalabras(mensaje) {
    const m = String(mensaje || '').trim();
    if (!m) return null;
    if (/no ha llegado al servidor|se ha cortado antes|comprueba que tienes internet|network/i.test(m)) {
        return { tipo: 'conexion', titulo: 'No hay conexión con el servidor',
                 texto: 'Comprueba que tienes internet y vuelve a intentarlo. Lo que ya habías hecho está guardado.' };
    }
    if (/\bcatastro\b|\bWAF\b|\b502\b/i.test(m)) {
        return { tipo: 'catastro', titulo: 'El Catastro no contesta ahora mismo',
                 texto: 'Es un corte suyo y suele arreglarse solo en media hora. Vuelve a intentarlo más tarde.' };
    }
    if (/sesión ha caducado|no tienes acceso|\b401\b|\b403\b/i.test(m)) {
        return { tipo: 'sesion', titulo: 'Tu sesión ha caducado',
                 texto: 'Vuelve a entrar y abre otra vez esta obra.' };
    }
    if (JERGA.test(m) || /no responde|\b50[34]\b|ha tardado más/i.test(m)) {
        return { tipo: 'nuestro', titulo: 'No hemos podido preparar el plano',
                 texto: 'Es un fallo nuestro, no de tu conexión. Vuelve a intentarlo en unos minutos; si sigue igual, escríbenos.' };
    }
    return { tipo: 'otro', titulo: 'Algo no ha ido bien', texto: m };
}
