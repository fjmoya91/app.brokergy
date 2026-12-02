/**
 * ¿El CEE INICIAL de esta obra es el que APORTÓ el cliente (de otro certificador)?
 *
 * Fran, 02/12/2026, 26RES060_328 (la OP381, Madridejos): «cuando el cliente nos aporta
 * los certificados y nosotros damos por válido que los que aporta son los que vamos a
 * usar, no hay que volver a pedir las fotos ni los vídeos: van asociados a que nosotros
 * hagamos el certificado. […] Hay que solicitarle todo aquello que hace falta para que el
 * expediente se haga favorable: del certificado, el registro, el XML y la etiqueta, del
 * inicial y del final; y todas las fotografías del expediente».
 *
 * Desde el 26/10/2026 la página de aceptación ya no pregunta «¿usamos tu CEE o uno
 * nuevo?» (`cee_choice`), así que `datos_calculo.cee_decision` se queda en null y nada
 * marcaba el CEE aportado como usado: el expediente nacía como «el CEE lo hacemos
 * nosotros» y al cliente se le pedían fachadas y vídeo.
 *
 * REGLA (256) — manda, por este orden:
 *   1. Una decisión explícita (`cee_decision`): 'usar_cee_aportado' sí,
 *      'calcular_cee_nuevo' no.
 *   2. Sin decisión, lo mismo que decide el mensaje de la propuesta
 *      (`ceeAportadoUsado`, frontend/.../logic/avisoCeeInicial.js, regla 254): hay
 *      `inputs.cee_previo`, no es el nuestro (`origen` brokergy) y la simulación no está
 *      en modo estimado (en la COMPARATIVA el cliente aún no ha elegido; puede que el CEE
 *      lo hagamos nosotros).
 * Es una copia del criterio del frontend (este fichero es CommonJS y aquel ESM);
 * `scripts/test_fm_propuesta.mjs` comprueba que los dos dicen lo mismo.
 *
 * @param {object} dc  `datos_calculo` de la oportunidad (con `inputs`).
 * @returns {{fecha: string|null} | null}  La fecha del CEE (dd/mm/aaaa) o null si no
 *          hay CEE aportado y usado.
 */
function ceeAportadoDe(dc) {
    const d = dc || {};
    const cee = d.inputs?.cee_previo || null;
    const fechaDe = (c) => {
        const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(c?.fecha_certificado || ''));
        return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
    };
    // 0. La casilla «CEE del cliente válido» de la oportunidad (Fran, 02/12/2026,
    //    26RES060FM_329 David Morales): lo que marca una persona manda sobre todo.
    const valido = d.inputs?.cee_aportado_valido;
    if (valido === false) return null;
    if (valido === true && cee) return { fecha: fechaDe(cee) };
    if (d.cee_decision === 'calcular_cee_nuevo') return null;
    if (d.cee_decision === 'usar_cee_aportado') return { fecha: fechaDe(cee) };
    if (!cee || cee.origen === 'brokergy') return null;
    if (d.inputs?.demandMode === 'estimated') return null;
    return { fecha: fechaDe(cee) };
}

/** Atajo booleano de `ceeAportadoDe`. */
const clienteAportaCee = (dc) => !!ceeAportadoDe(dc);

module.exports = { ceeAportadoDe, clienteAportaCee };
