<!-- conocimiento · área: firma · las rutas de los enlaces son relativas a la raíz del repo -->

### La firma a mano se GUARDA (el PNG del trazo) para poder reutilizarla (2026-12-02)

Fran: «la firma png también quiero que se guarde por si la podemos reusar luego para otros
documentos cuando nos hagan un requerimiento que la podamos volver a insertar sin necesidad de
volver a solicitar».

Hasta hoy, de una firma hecha con el dedo (regla 34) solo quedaba el PDF ya firmado y
rasterizado: el trazo se perdía. Si un requerimiento pedía otra vez el Anexo I, o el Registro
del CEE pedía un documento más, había que volver a mandar el enlace al cliente.

**REGLA — cada firma con el dedo deja su PNG en Drive, y en la BD solo la ficha.**

- **Qué se guarda.** El trazo tal cual sale de `ink.js`: PNG transparente y recortado, el mismo
  que se estampa. Viaja junto al PDF en el mismo envío (`firma_png`, y `firma_png_1..4` para los
  demás cedentes del Convenio).
- **Por dónde entra.** Por las dos rutas que reciben una firma a mano:
  - `POST /api/public/anexos-upload/:id` (Anexo I y Convenio), con `origen: 'anexos'`;
  - `POST /api/public/registro-ccaa/:id` (delegación, acta, Anexo II: regla 255), con
    `origen: 'registro_ccaa'`.
  Se guarda DESPUÉS de responder (`setImmediate`): un fallo al guardar el PNG no tumba la firma.
- **Dónde.** Drive, «6. ANEXOS CAE», `{nº} - FIRMA PROPIETARIO.png` (el titular) o
  `{nº} - FIRMA {NOMBRE}.png` (los demás cedentes). La anterior va a OLD. No se hace pública.
- **En la BD.** `documentacion.firmas_guardadas`, un objeto por clave (`propietario`,
  `cedente_N`) con firmante, rol, fecha, origen, documento, fichero, `drive_id` y `link`. Nunca
  la imagen (regla 21). Se escribe con `merge_expediente_doc_json`. La clave va en
  `CLAVES_PROTEGIDAS` (el autoguardado no la borra) y en la BLACKLIST de `normalizeData`.
- **Topes.** Solo PNG (cabecera comprobada) y como mucho 1 MB.

**REGLA — reutilizarla es una acción EXPLÍCITA del equipo, nunca automática, y queda en el
historial.**

- En Documentación, botón «✍ Firmas» (solo ADMIN y TRABAJADOR, y solo si hay alguna guardada).
  Abre [FirmasGuardadasModal.jsx](implementation/frontend/src/features/expedientes/components/FirmasGuardadasModal.jsx).
- Obliga a escribir **en qué documento** se va a usar y a confirmar («¿Seguro?»).
- Dos salidas: **descargar el PNG**, o **estamparlo en un PDF** que se sube en ese momento
  (se elige la página y se pulsa dónde va; el PDF firmado se descarga, no se guarda solo).
- Las dos dejan en el historial `firma_reutilizada`: «Firma de X reutilizada (firmada el
  dd/mm/aaaa) en DOC», con el usuario (regla 242).
- El enlace de Drive del PNG solo se le enseña a ADMIN (regla 1); al resto le llega la ficha
  sin `link`. El `drive_id` no sale nunca.

**La única excepción (05/12/2026): la oferta de mantenimiento FM marcada «NO ACEPTO».** Fran: «Se
firmará siempre con el rechazo del cliente. Quien tenga firma manuscrita con la firma (nos han
autorizado). Quien tenga firma electrónica se solicitará». `fmOfertaMantenimiento.js` (CLI
`fm_formularios.mjs oferta`) estampa sola la firma guardada del titular y, si no la hay pero el
Convenio se firmó A MANO con un solo cedente, la RECORTA de su casilla con `recortarFirmaDePdf`
(mupdf a 4×, el papel a transparente con el alfa según lo oscuro del píxel, recortada a la tinta) y
la GUARDA antes como cualquier otra (origen `convenio_firmado`, documento «Convenio de Cesión firmado
a mano»). Las dos cosas quedan en el historial (`firma_guardada` y `firma_reutilizada`). En seco deja
el PNG al lado del PDF, y se mira antes de escribir. Primer caso: 26RES060FM_336.

Rutas, todas `staffOnly`, en [routes/expedientes.js](implementation/backend/routes/expedientes.js):
`GET /:id/firmas-guardadas`, `GET /:id/firmas-guardadas/:clave/png`,
`POST /:id/firmas-guardadas/:clave/reutilizar` (descarga y anota) y
`POST /:id/firmas-guardadas/:clave/estampar` (PDF + caja → PDF firmado, y anota).
Fuente única: [services/firmasGuardadas.js](implementation/backend/services/firmasGuardadas.js).

#### Lo que hay que saber antes de usarla

- **Legalmente es delicado.** Poner la firma de alguien en un documento que no ha visto no
  equivale a que lo firme. Sirve para rehacer un documento que YA firmó (una corrección de
  forma, una copia que pide un requerimiento), no para documentos nuevos con contenido nuevo.
  Por eso nunca es automático y siempre deja rastro.
- **Estampar reescribe el PDF**: si el PDF llevaba una firma electrónica, deja de valer. El
  popup lo avisa.
- **El grosor del trazo se calibró para su recuadro original** (regla 34): en una caja muy
  distinta sale más fino o más grueso.
- La firma del Registro del CEE y la del Convenio comparten la clave `propietario`: manda la
  última y la anterior queda en OLD de Drive.
- `anexos-upload` sigue escribiendo `documentacion` entera (anterior a esto); `firmas_guardadas`
  va aparte por la RPC, así que no se pisa.

Tras tocarlo: `node implementation/backend/scripts/test_firmas_guardadas.js` (en seco: Supabase,
Drive y el historial van con dobles) y `auditar_rutas_sin_guardian.js`.
