<!-- conocimiento · área: cee · las rutas de los enlaces son relativas a la raíz del repo -->
> Forma parte de «PRESENTAR el CEE en el Registro — el borrador (2026-09-15)»; la introducción y el resto, en esta misma carpeta.

### Los PAPELES del PROPIETARIO que pide cada comunidad para registrar el CEE (2026-12-01)

Fran, 01/12/2026, con la 26RES060_291 (Requena, Valencia): «desarrolla todo, déjalo funcional». Hay
comunidades en las que el técnico no puede inscribir el certificado sin que el propietario firme antes
unos papeles. Hasta ahora se le mandaban en PDF por WhatsApp, se imprimían, se firmaban, se escaneaban
y volvían, si volvían. Ahora se firman con el dedo en el móvil, con el MISMO asistente que el Convenio
de Cesión, y llegan solos a su carpeta.

| Comunidad | Organismo | Qué firma el propietario | Fichero en «1. CEE / CEE INICIAL» |
|---|---|---|---|
| Comunitat Valenciana (03, 12, 46) | IVACE | Delegación del trámite de registro · Acta de visita previa | `{nº} - DELEGACION REGISTRO CEE IVACE_fdo.pdf` · `{nº} - ACTA DE VISITA IVACE_fdo.pdf` |
| Andalucía (04, 11, 14, 18, 21, 23, 29, 41) | Junta de Andalucía | Anexo II, autorización al técnico | `{nº} - ANEXO II AUTORIZACION JUNTA_fdo.pdf` |
| Castilla-La Mancha (02, 13, 16, 19, 45) | JCCM (SIACI SJM3) | Anexo V, modelo de representación (desde el 02/12/2026) | `{nº} - REPRESENTACION REGISTRO CEE JCCM_fdo.pdf` |
| Las demás | — | Nada | — |

Siempre con **la copia de su DNI por las dos caras, que es OBLIGATORIA**: va detrás de cada documento
firmado y, si el expediente aún no la tenía, también a «6. ANEXOS CAE» como `{nº} - DNI.pdf`
(`dni_link`). Si ya la tenía, no se vuelve a pedir.

| Qué | Dónde |
|---|---|
| Catálogo: comunidades, plantillas, qué casilla lleva qué dato | [utils/registroCeeCcaa.js](implementation/backend/utils/registroCeeCcaa.js) |
| Contexto, PDF rellenos, guardar lo firmado, destinatario, mensaje, envío, al aceptar | [services/registroCeeCcaa.js](implementation/backend/services/registroCeeCcaa.js) |
| Plantillas oficiales y la firma del técnico | `implementation/backend/assets/registro-cee/` |
| Enlace público | `/firmar-registro-cee/:id` · [FirmarRegistroCeeView.jsx](implementation/frontend/src/features/public/views/FirmarRegistroCeeView.jsx) · `GET/POST /api/public/registro-ccaa/:id` y `…/descargar/:doc` |
| Recuadros de firma | `CAJAS_REGISTRO_CCAA` en [signBoxes.js](implementation/frontend/src/features/expedientes/logic/signBoxes.js) |
| Botón del equipo («Firmas registro CEE», módulo CEE) | [RegistroCcaaModal.jsx](implementation/frontend/src/features/expedientes/components/RegistroCcaaModal.jsx) · `GET /api/expedientes/:id/registro-ccaa` (staffOnly, en seco) · `POST …/registro-ccaa/enviar` (staffOClaveInterna) |

**REGLA — la comunidad la decide la dirección de la INSTALACIÓN, no la del cliente.** Con «¿Misma
dirección que el cliente? → Sí», la del cliente (regla 149); con «No», la de la instalación. Por el
código postal (sus dos primeras cifras son la provincia) y, sin CP, por el nombre de la provincia.

**REGLA — los PDF se rellenan en el servidor, con los datos del expediente y la FECHA DE HOY.** Las
plantillas son los impresos oficiales con sus campos de formulario (pdf-lib: se rellenan, se quita el XFA
y se aplanan). El propietario sale del cliente (nombre, NIF; en la Junta también el sexo, si consta), el
inmueble de la instalación (vía, número, CP, municipio, provincia, referencia catastral) y el técnico
del certificador del CEE (`nif_responsable`, o el CIF si no lo hay). El acta lleva la fecha de la VISITA
del CEE inicial (`cee.fecha_visita_cee_inicial`; sin ella no se genera: 409) y **la firma del técnico ya
impresa** (`firma_tecnico.png`): el propietario solo firma lo suyo. El propietario solo FIRMA: no se le
deja escribir nada.

**REGLA — un mismo asistente para todo lo que se firma con el dedo.** `AsistenteFirmaManuscrita` lleva
una prop `config` (`docs`, `urlDoc`, `urlEnviar`, `dniYaEsta`, `textoDni`, `intro`); sin ella sigue siendo
el del Convenio. Leer hasta el final → firmar → revisar → DNI → enviar; la firma cae en el recuadro de
`signBoxes.js` (regla 34). Para una comunidad nueva no se hace otra pantalla.

**REGLA — a quién se le manda: al CLIENTE, por WhatsApp y por email; al instalador solo si el cliente
no tiene teléfono.** (03/12/2026, Fran: «el mensaje de firma le llega al instalador o distribuidor; si
tenemos el teléfono y el email del cliente, le debe llegar directamente al cliente». Hasta ese día iba
primero al instalador, y el instalador o el distribuidor no siempre se lo pasaba.) El WhatsApp va al
contacto de notificaciones del cliente (su persona de contacto, si la tiene activa; si no, el titular),
en segunda persona; y, si el cliente tiene email, el mismo texto le llega también por email, con el
botón «Firmar desde el móvil» (`sendDocumentEmail`). Solo si el cliente NO tiene teléfono, el WhatsApp
va al partner del expediente (`instalador_asociado_id`, `prescriptor_id` o el instalador de la
instalación) por sus contactos comerciales, con el texto «el propietario tiene que firmar… Pásale este
enlace»; el email, si lo hay, sigue yendo al cliente en segunda persona. Sin teléfono pero con email,
sale solo el email. El historial dice por qué canal salió a quién y `registro_ccaa.email_a` guarda el
email. El mensaje no lleva emojis ni presentación, termina recordando que el DNI es OBLIGATORIO y el
enlace es siempre a `https://app.brokergy.es`.

**REGLA — con un teléfono escrito a mano que no es el del destinatario elegido, no se sabe quién es:
fuera su saludo, y el texto en tercera persona.** (02/12/2026, 26RES060_291: el número de Iván, el
instalador que no está en la BD, salía «Hola CRISTIAN, para registrar tu certificado…».) El popup
pregunta «Se lo pasa al propietario» (por defecto: «Pásale este enlace») o «Es el propietario» (de tú),
y un nombre opcional para el saludo; con eso rehace el borrador en seco mientras el texto no se haya
retocado a mano (si se retocó, lo avisa y ofrece «Rehacer el texto»). En el servicio: `enviar(…, { tlf,
saludo, para })`; el teléfono se compara por sus nueve últimas cifras, y el historial dice «teléfono escrito
a mano».

**REGLA — sale SOLO al ACEPTAR, con el flag `REGISTRO_CCAA_ENVIO_AUTO=true`, y una sola vez.** Lo
dispara `createExpediente` (`alAceptar`, en `setImmediate`: un fallo no para el alta). No sale si la
comunidad no pide nada, si ya se envió (`registro_ccaa.enviado_at`), si ya está todo firmado, ni a un
expediente MIGRADO o «REVISAR EXPTE». En el `.env` local va a `false` y `local_sin_envios.cjs` lo apaga.
A mano, el botón «Firmas registro CEE» del módulo CEE enseña el mensaje ENTERO, deja retocar el texto y el
teléfono, y envía con `SendActionOverlay`.

**REGLA — lo que ya se tiene no se vuelve a pedir.** `documentacion.registro_ccaa` guarda por documento
`{clave}_link` / `{clave}_at` (firmado) o `{clave}_omitido` (lo tenemos por otro camino), y el sello del
envío (`enviado_at`, `enviado_a`) y de la firma (`firmado_at`, `firma_origen`). Se escribe con
`merge_expediente_doc_json` (claves planas); va en la BLACKLIST de `normalizeData` y en
`CLAVES_PROTEGIDAS` de `mergeDocumentacion`, o el autoguardado lo borraría. Un documento ya firmado
se archiva en OLD si se vuelve a firmar. Al firmar se avisa a administración por WhatsApp y se anota en
el historial.

**Castilla-La Mancha: el Anexo V (02/12/2026).** Fran: «En CLM también es obligatorio. Hasta ahora no
lo hacíamos, pero cuando se presenta, si lo tenemos ya firmado, lo podemos subir también». El modelo
oficial es un `.DOC` sin campos (SJM3_31223); se pasó a PDF con Word y
[plantilla_jccm_representacion.js](implementation/backend/scripts/plantilla_jccm_representacion.js) le pone
los campos en las rayas MEDIDAS y rehace el bloque de la firma (en el modelo la fecha no cabe y no hay
hueco para firmar): fecha en una línea, recuadro de firma (`CAJAS_REGISTRO_CCAA.representacion`) y
«Fdo.: nombre (la persona representada)». Se marca «propietario/a» (o, con una SOCIEDAD, «empresa» con
CIF y razón social y firma su representante legal, que tiene que tener DNI en la ficha), «técnico/a
competente» y «el edificio», y autoriza al CERTIFICADOR del CEE: es quien va en el 02 «Representante» de la
sede (regla 138). Los textos largos (dirección, razón social) van con letra que se encoge hasta
caber (`tamanos: 0`). Y desde ese día `generarPdf` quita del /Annots de la página las referencias a
los widgets que `flatten` de pdf-lib borra (`quitarAnotacionesHuerfanas`): el Anexo II de la Junta
y el Anexo V salían con 16 y 38 objetos inexistentes que un lector estricto señala.

**REGLA — en CLM el Anexo V se adjunta al presentar SOLO si está firmado, y solo si autoriza a quien va en
el 02.** `presentar_cee.js preparar` lo baja de `registro_ccaa.representacion_link`, lo añade como quinto
adjunto (categoría elegida por el texto «representación»: su código aún no se ha visto) y `rellenar.js`
marca DOC_5. Sin firmar, se presenta igual con DOC_5 sin marcar y un aviso: hasta ahora se presentaba
así. Como el firmado está RASTERIZADO y no se puede leer a quién autoriza, `guardarFirmados` sella en
`registro_ccaa.tecnico_autorizado` el `{nombre, nif}` del técnico impreso; si al presentar el 02 lleva
otro NIF (se reasignó el técnico después de firmar), el Anexo V se deja FUERA y se avisa (habría que
volver a pedirlo). Si no hay sello (firmado antes de esto), se adjunta y se avisa de comprobarlo a ojo.

**Añadir una comunidad**: una entrada en `COMUNIDADES` de `utils/registroCeeCcaa.js` (provincias,
organismo, y por documento la plantilla, el nombre del fichero y la función que da el valor de cada
campo), la plantilla en `assets/registro-cee/` y su recuadro en `CAJAS_REGISTRO_CCAA`. Nada más: el
enlace, el asistente, el envío y el botón son los mismos.

**Lo que falta / a vigilar**
- Andalucía: el código DIR3 de la Delegación solo está para Jaén (`A01041440`); en las otras siete
  provincias la casilla queda vacía (el impreso se admite igual con el nombre de la Delegación).
- El NIF del técnico sale de `nif_responsable` y, si no, del CIF de su empresa.
- El Anexo II, tras quitar el XFA y aplanar, deja restos que MuPDF avisa al abrir; pdf.js (el del móvil)
  lo abre y pinta sus 3 páginas sin error (comprobado el 01/12/2026).
- En la 26RES060_291 la delegación ya estaba firmada a mano (en Drive): se marcó `delegacion_link` para que
  el enlace pida solo el acta y el DNI.

Comprobado el 01/12/2026 en local con el móvil emulado: los dos documentos de la 291 se leen y se firman,
la firma cae en «Firma propietario» y en «PROPIETARIO/PROMOTOR», el paso del DNI dice que es obligatorio,
y `guardarFirmados` en seco (Drive y RPC sustituidos) deja cada firmado con el DNI detrás, el DNI en
«6. ANEXOS CAE», el sello, el historial y el aviso.
