/**
 * avisoCeeInicial — el aviso de que el CEE Inicial lo presenta BROKERGY, y de
 * que la obra NO se puede facturar hasta que llega un mensaje NUEVO
 * confirmándolo.
 *
 * FUENTE ÚNICA: antes vivía enterrado, con matices distintos según el caso,
 * dentro de la propia frase de "aceptar la propuesta" en las quince ramas de
 * ProposalModal.jsx — fácil de leer por encima y perder, que es como acaba
 * gente empezando la obra o aceptando facturas antes de que el CEE Inicial
 * esté presentado. Con una copia sola, se retoca aquí y llega igual a las
 * quince (y al email, que reutiliza el mismo texto).
 *
 * REGLA — deja claro DE QUIÉN es cada tarea. Presentar el CEE es cosa
 * nuestra; decir solo "no factures hasta que el CEE esté presentado" suena a
 * que el cliente tiene que gestionarlo él. Lo que tiene que hacer es aceptar,
 * darnos sus datos y mandarnos la documentación — con eso ya nos encargamos
 * nosotros de todo lo demás.
 *
 * REGLA — no se factura hasta que llega un mensaje NUEVO confirmándolo, no
 * "cuando el cliente calcule que ya está". Dejar la fecha en sus manos es
 * pedirle que adivine en qué punto va un trámite que no puede ver; el aviso
 * lo mandamos nosotros en cuanto el CEE Inicial queda presentado, y hasta
 * entonces la obra no se factura.
 */

/**
 * El CEE que APORTÓ el cliente (de otro certificador) y con el que se ha calculado la
 * propuesta, o null. REGLA (Fran, 01/12/2026, 26RES060_OP381): si el CEE inicial ya lo
 * tiene el cliente y se usa ese, no se le dice que «de presentar el CEE nos encargamos
 * nosotros»: se le nombra el suyo. No cuenta el CEE propio (`origen` brokergy) ni la
 * COMPARATIVA (`demandMode` estimated: la simulación sigue estimada y el cliente elige
 * entre su CEE y uno nuevo nuestro; ahí el aviso de siempre sigue valiendo).
 */
export function ceeAportadoUsado(inputs) {
    const cee = inputs?.cee_previo;
    // El propio, como `ceeEsPropio` de ceeSeed.js (no se importa: ceeSeed no carga en
    // Node, y este aviso lo prueban los scripts del backend).
    if (!cee) return null;
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(cee.fecha_certificado || ''));
    const fecha = m ? `${m[3]}/${m[2]}/${m[1]}` : null;
    // La casilla «CEE del cliente válido» (regla 256) manda sobre el criterio automático.
    if (inputs?.cee_aportado_valido === false) return null;
    if (inputs?.cee_aportado_valido === true) return { fecha };
    if (cee.origen === 'brokergy') return null;
    if (inputs?.demandMode === 'estimated') return null;
    return { fecha };
}

/**
 * @param {boolean} tuteo  true = cliente (tú); false = partner/instalador
 *                         (vosotros, hablando en tercera persona del cliente).
 * @param {object|null} ceeAportado  `ceeAportadoUsado(inputs)`: con él, en lugar del
 *                         aviso, la referencia al CEE que aportó el cliente.
 */
export function lineaAvisoCeeInicial({ tuteo = true, ceeAportado = null } = {}) {
    if (ceeAportado) {
        const fecha = ceeAportado.fecha ? `, de fecha ${ceeAportado.fecha}` : '';
        return tuteo
            ? `📄 *Tu Certificado de Eficiencia Energética (CEE):* como CEE inicial usamos el que nos has aportado${fecha}, así que no hace falta hacer otro.`
            : `📄 *CEE inicial:* usamos el que aportó el cliente${fecha}, así que no hace falta hacer otro.`;
    }
    if (tuteo) {
        return '⚠️ *De presentar el Certificado de Eficiencia Energética (CEE) nos encargamos nosotros*, pero solo podemos hacerlo con tu aceptación, tus datos y la documentación que te pediremos ya en nuestras manos. Hasta que no te enviemos un *nuevo mensaje confirmándotelo*, _no dejes que te presenten ninguna factura de la obra_ — es la condición para no perder la ayuda.\n\nSi pasan unos días sin noticias nuestras, o si tenéis prisa por facturar, escríbenos sin problema: hablando se entiende la gente, y preferimos que nos preguntes a que se cuele una factura antes de tiempo.';
    }
    return '⚠️ *De presentar el Certificado de Eficiencia Energética (CEE) nos encargamos nosotros*, pero solo podemos hacerlo con la aceptación, los datos y la documentación del cliente ya en nuestras manos. Hasta que no os enviemos un *nuevo mensaje confirmándolo*, que no le presentéis ninguna factura de la obra — es la condición para no perder la ayuda.\n\nSi pasan unos días sin noticias nuestras, o si tenéis prisa por facturar, escribidnos sin problema: hablando se entiende la gente, y preferimos que nos preguntéis a que se cuele una factura antes de tiempo.';
}
