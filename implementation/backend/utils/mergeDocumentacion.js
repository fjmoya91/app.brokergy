/**
 * Fusión de `expedientes.documentacion` en el PUT /api/expedientes/:id.
 *
 * El detalle del expediente mantiene su propia copia de `documentacion` y la
 * reenvía ENTERA al autoguardar. Esa copia se hidrató al abrir la vista, así que
 * es más vieja que cualquier escritura hecha entretanto por un endpoint dedicado
 * — y un spread a secas la borraría.
 *
 * Estas claves las escribe SOLO su endpoint/RPC, nunca el PUT general, así que
 * para ellas manda siempre lo que ya hay en BD:
 *   · cifo_extra_annexes                → RPC cifo_annex_append/remove (/anexos-cifo)
 *   · cifo_annex_prefs                  → RPC cifo_annex_prefs_set (/anexos-cifo/prefs)
 *   · anexo_comentarios/_excluidas/_orden/_tamanos → PUT /:id/anexo-fotografico/config
 *   · ce3x_capturas                     → RPC res080_ce3x_set (/res080/ce3x/:slot)
 *   · incidencias                       → POST/PATCH/DELETE /:id/incidencias (y el MCP)
 *
 * ⚠️ `incidencias` no estaba protegida y era una PÉRDIDA DE DATOS silenciosa, no
 * un descuadre: se registraban tres incidencias de una factura, el siguiente
 * autoguardado del módulo de Documentación (subir otra factura, tocar un campo,
 * "Guardar Facturas") reenviaba `documentacion` entera desde la copia hidratada
 * al abrir la vista —donde esas tres no existen— y las BORRABA. El aviso decía
 * "3 incidencia(s) registrada(s)" y en el panel no había ninguna.
 */
const CLAVES_PROTEGIDAS = [
    // Los papeles del propietario para registrar el CEE en su comunidad (regla 255):
    // solo los escribe services/registroCeeCcaa.js.
    'registro_ccaa',
    // Las firmas a mano guardadas en PNG para reutilizarlas (regla 258): solo las
    // escribe services/firmasGuardadas.js.
    'firmas_guardadas',
    'cifo_extra_annexes',
    'cifo_annex_prefs',
    'anexo_comentarios',
    'anexo_excluidas',
    'anexo_orden',
    'anexo_tamanos',
    'ce3x_capturas',
    'incidencias',
    // El VISTO BUENO de un documento (y su rechazo) lo escriben SOLO sus rutas
    // dedicadas —/documentos/validar, /documentos/rechazar y firmar-subir—, que
    // además copian el fichero a "10. EXPEDIENTE CAE". La copia hidratada del
    // navegador se quedó sin él, así que el siguiente autoguardado de CUALQUIER
    // módulo lo borraba: el slot volvía a ámbar y había que validar otra vez.
    // Medido en 26RES060_101 (18/09/2026): el CIFO (13:59) y las facturas (14:00)
    // sobrevivieron, el Anexo I no — porque después de él sí hubo un autoguardado.
    // Mismo fallo que ya costó `incidencias`, `_drive_at` y `refirma_at`.
    'docs_validados',
    'docs_rechazados',
    // A cuál de las DOS empresas se le pidió la firma del CIFO. Lo escribe solo
    // /instalador/enviar y la copia hidratada del navegador no lo trae, así que
    // sin protegerlo el primer autoguardado lo borraría y el siguiente envío
    // volvería a proponer la habilitada — mismo fallo que el `refirma_at`.
    'cert_cifo_firmante_rol',
    // Estancias por planta de la Memoria RITE (tabla de cargas térmicas). Solo la
    // escribe PUT /memoria-rite/locales; una copia vieja del navegador no puede
    // devolver la tabla a lo que había antes de confirmar el popup.
    'rite_locales',
    // Qué técnico firma la Memoria RITE cuando la empresa tiene varios. Solo la
    // escribe PUT /memoria-rite/tecnico.
    'memoria_rite_tecnico',
    // La guía de la deducción del IRPF que se le entregó al cliente (enlace de
    // Drive, ajustes y envío). La escriben solo las rutas /guia-irpf con la RPC de
    // MERGE, y el portal del cliente sirve el PDF desde aquí: borrarla dejaría al
    // cliente sin poder descargarse lo que se le mandó.
    'guia_irpf',
    // El COBRO al cliente (token del enlace, envíos, respuestas, remesa, transferencia,
    // reseña y la gestión regalada). Solo lo escriben `cobroService.sellar` y sus
    // scripts, con la RPC de MERGE; una copia vieja del navegador borraría, p. ej.,
    // la marca de no cobrarle la gestión y la remesa le descontaría los 250 €.
    'cobro',
    // Lo que el agente revisó y le pidió al cliente tras la ACEPTACIÓN (rondas,
    // fechas y el texto enviado). Lo escriben solo `aceptacionAgente.sellar` y
    // `scripts/aceptacion.js`, con la RPC de MERGE: una copia vieja lo borraría y
    // la subida siguiente del cliente ya no reabriría la revisión.
    'aceptacion_agente',
    // Los datos de la vía del FACTOR MULTIPLICADOR (tipología, vulnerable, caldera,
    // baja tensión, facturas de luz…). Solo los escribe PUT /:id/via-fm/datos con la
    // RPC de MERGE: una copia vieja del navegador devolvería el checklist FM a lo de
    // antes (y desaparecerían los apartados del vulnerable).
    'via_fm',
    // Los BORRADORES de los documentos de firma de la vía FM que genera la app
    // (declaración del instalador, informado F/G, oferta de mantenimiento, Anexo B):
    // enlace de Drive y sellos de generado y firmado. Solo los escriben
    // POST /:id/via-fm/documento/:genera y las subidas públicas de los firmados.
    'fm_docs',
    // El FORMULARIO de interés en el factor multiplicador que se le manda al cliente
    // (token del enlace, la oferta «hasta X €» y lo que contestó). Lo escriben solo
    // POST /:id/via-fm/formulario (staff) y POST /api/public/fm-interes/:id (cliente),
    // con la RPC de MERGE: una copia vieja del navegador borraría su respuesta.
    'via_fm_formulario',
];

const { DOCUMENTO_VALIDABLE_LABELS, BORRADORES_CLIENTE, invalidarValidacionDocs } = require('./docValidacion');

// Los FIRMADOS y su sello de llegada: `anexo_i_signed_link` → `anexo_i_signed_at`
// (en los tres de BORRADORES_CLIENTE coincide con su `signedAt`).
const CAMPOS_FIRMADO = Object.keys(DOCUMENTO_VALIDABLE_LABELS).filter(c => c.endsWith('_signed_link'));
const selloFirmado = (campo) => campo.replace(/_link$/, '_at');

// Orden de BORRAR un firmado que viaja en el payload (campo o lista de campos). Se
// consume aquí y no se guarda nunca, así que una copia vieja no puede llevarla.
const ORDEN_BORRAR_FIRMADO = '_firmado_borrado';

function mergeDocumentacion(existingDoc, payloadDoc) {
    const existing = existingDoc || {};
    if (payloadDoc === undefined) return existing;

    const merged = { ...existing, ...payloadDoc };
    for (const k of CLAVES_PROTEGIDAS) {
        if (k in existing) merged[k] = existing[k];
    }

    // Sello de "este borrador es de ahora". Es lo que levanta el bloqueo del enlace
    // público tras rechazar un anexo (ver `rechazoBorrador` en docValidacion): sin
    // él no habría forma de distinguir el borrador corregido del que se rechazó.
    // Se sella aquí y no en el frontend para que valga venga de donde venga la
    // escritura (app, MCP, skills).
    const ahora = new Date().toISOString();
    const _ts = (v) => { const t = Date.parse(v || ''); return Number.isNaN(t) ? 0 : t; };

    // Un FIRMADO que ya está en BD no lo cambia ni lo borra una copia vieja. Las
    // rutas dedicadas (cesion-manuscrita, firmar-subir, la subida pública del cliente
    // y la del instalador) escriben el enlace directamente en BD, y el módulo de
    // Documentación reenvía `documentacion` ENTERA desde su copia, que solo se
    // hidrata al abrir el expediente. Medido en 26RES080_59 (30/10/2026): a las 17:39
    // se montó el Convenio bueno, a las 17:41 la subida del Anexo Fotográfico
    // reenvió la copia con el de las 17:37 —ya archivado en OLD—, el bloque de abajo
    // lo tomó por una firma nueva y le selló `signed_at`, y a las 17:43 «validar»
    // copió a "10. EXPEDIENTE CAE" el fichero viejo. Mismo fallo que `_drive_at`,
    // `refirma_at`, `docs_validados` e `incidencias`.
    //
    // Un cambio deliberado lo dice: la subida desde la app trae su `*_signed_at`
    // POSTERIOR al de BD (como la excepción de `refirma`), y el botón de borrar trae
    // la orden `_firmado_borrado`. La copia vieja no puede traer ninguna de las dos:
    // su sello es el de BD o uno anterior, porque el sello no retrocede (abajo) y
    // las rutas dedicadas no lo adelantan sin cambiar también la BD.
    // En minúsculas: el PUT pasa el body por `normalizeData`, que sube el valor a
    // MAYÚSCULAS (`ANEXO_I_SIGNED_LINK`).
    const ordenBorrar = new Set([].concat(payloadDoc?.[ORDEN_BORRAR_FIRMADO] || []).map(c => String(c).toLowerCase()));
    delete merged[ORDEN_BORRAR_FIRMADO];
    for (const campo of CAMPOS_FIRMADO) {
        const at = selloFirmado(campo);
        const enBd = existing[campo];
        if (enBd && merged[campo] !== enBd) {
            const deliberado = merged[campo]
                ? _ts(payloadDoc[at]) > _ts(existing[at])
                : ordenBorrar.has(campo);
            if (!deliberado) {
                console.warn(`[mergeDocumentacion] ${campo}: se ignora el ${merged[campo] ? 'cambio' : 'borrado'} de una copia vieja (BD ${enBd})`);
                merged[campo] = enBd;
            }
        }
        // El sello de llegada tampoco retrocede.
        if (_ts(existing[at]) > _ts(merged[at])) merged[at] = existing[at];
    }

    for (const spec of Object.values(BORRADORES_CLIENTE)) {
        if (merged[spec.draft] && merged[spec.draft] !== existing[spec.draft]) {
            merged[spec.at] = ahora;
        }
        // El sello de "borrador de ahora" NUNCA retrocede. La vista del expediente
        // reenvía `documentacion` entera desde una copia hidratada al abrirla, así
        // que un guardado posterior traía el `_drive_at` ANTERIOR y lo pisaba —
        // medido en 26RES060_127: el borrador era el de las 15:36 y el sello seguía
        // diciendo 25/08. Con el sello atrasado, un rechazo viejo vuelve a bloquear
        // un borrador ya corregido (regla 24).
        if (_ts(existing[spec.at]) > _ts(merged[spec.at])) merged[spec.at] = existing[spec.at];

        // El sello de "te lo hemos vuelto a pedir" TAMPOCO retrocede, y por el
        // mismo motivo. Lo escriben endpoints dedicados (la RPC de
        // /instalador/enviar y la ruta de rechazo/requerimiento), así que la copia
        // hidratada del navegador no lo trae — y no bastaba con no traerlo: en
        // cuanto la clave EXISTE en BD (se pone a `null` al llegar una firma), la
        // copia la lleva con ese null y el autoguardado siguiente BORRA el sello
        // que se acaba de escribir. Medido en 26RES060_179 (18/09/2026): se reenvió
        // el CIFO por requerimiento a las 07:34:37, la RPC selló la re-firma, y el
        // PUT de "marcar como enviado" (07:34:38) la dejó otra vez en null — el
        // enlace de ese mismo email le decía al instalador "¡TODO RECIBIDO!". Es el
        // mismo fallo que ya costó el `_drive_at` y las `incidencias`.
        //
        // La excepción es el caso legítimo: si en ESTE guardado llega una firma
        // POSTERIOR al sello, la petición está atendida y se limpia (la subida del
        // firmado desde la app manda `signedAt` porque Drive puede devolver el
        // mismo enlace y el bloque de abajo no lo vería).
        if (spec.refirma) {
            const selloVivo = _ts(existing[spec.refirma]);
            if (selloVivo > _ts(merged[spec.refirma]) && _ts(merged[spec.signedAt]) < selloVivo) {
                merged[spec.refirma] = existing[spec.refirma];
            }
        }

        // Cuándo nos llegó el firmado. Es lo que permite saber si corresponde al
        // borrador actual o a una versión anterior, y lo que cierra la petición de
        // volver a firmar (ver `estadoInstalador`).
        if (merged[spec.signed] && merged[spec.signed] !== existing[spec.signed]) {
            // El mayor de los dos: si el reloj del navegador va adelantado, el sello
            // de BD tiene que seguir siendo >= el de la copia que lo trajo, o esa
            // misma copia, vieja ya, podría pasar el filtro de arriba más tarde.
            if (_ts(merged[spec.signedAt]) < Date.parse(ahora)) merged[spec.signedAt] = ahora;
            // Ha llegado la firma nueva: se cierra la petición de volver a firmar,
            // venga de un requerimiento del verificador o de una corrección nuestra.
            if (spec.refirma) merged[spec.refirma] = null;
        }
    }

    // Red de seguridad: si el enlace de un documento validable CAMBIA en este
    // guardado (fichero nuevo) pero el payload sigue trayendo su validación previa,
    // el slot volvería a verde con un PDF que nadie ha revisado. Se invalida aquí,
    // pase por donde pase la escritura (app, MCP, skills).
    //
    // Y lo mismo si el enlace DESAPARECE (se borra el documento firmado): su visto
    // bueno ya no ampara nada. Ahora hace falta decirlo aquí, porque `docs_validados`
    // está protegido y viene de la BD — antes se limpiaba de rebote si el navegador
    // mandaba una copia sin esa clave, que es justo el accidente que se acaba de
    // cerrar. Un slot en verde que apunta a un fichero que ya no existe es peor que
    // uno en ámbar: dice que alguien revisó algo que no está.
    const cambiados = Object.keys(DOCUMENTO_VALIDABLE_LABELS)
        .filter(campo => existing[campo] && merged[campo] !== existing[campo]);
    return cambiados.length
        ? invalidarValidacionDocs(merged, cambiados, { origen: 'versión nueva del documento' })
        : merged;
}

module.exports = { mergeDocumentacion, CLAVES_PROTEGIDAS, ORDEN_BORRAR_FIRMADO };
