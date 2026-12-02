<!-- conocimiento · área: clientes · las rutas de los enlaces son relativas a la raíz del repo -->

### El justificante de la cuenta se sube aunque ya esté el IBAN (2026-12-02)

26RES060_328, 02/12/2026: se le mandó al cliente el enlace de `/firmar-anexos/{id}` para subir el
justificante de titularidad bancaria y contestó «en el enlace no me deja subir el certificado de
titularidad». Acabó mandándolo por WhatsApp.

**Qué pasaba.** En [FirmarAnexosView.jsx](implementation/frontend/src/features/public/views/FirmarAnexosView.jsx)
la casilla del justificante solo salía dentro de «Completa tus datos» y solo si faltaba el IBAN
(`falta_iban`). Si el cliente ya dio el IBAN al aceptar, pero no el justificante, la página pasaba a
«Preparando tus anexos» o a la firma y no había dónde subirlo. Mientras tanto, el checklist del
expediente (`justificante`, en `routes/expedientes.js`) y `datos_contacto_expediente` seguían
mandando a ese enlace.

**REGLA — si falta el justificante, el enlace de anexos lo pide, aunque el IBAN ya esté.**

- Con datos pendientes, va en «Completa tus datos», obligatorio mientras `falta_justificante`.
- Sin datos pendientes, sale una tarjeta propia, «Justificante de la cuenta», encima de la fase en la
  que esté la página (preparando o firmando). Sube solo el fichero a `POST /api/public/anexos-datos/:id`.
- Demo: `/firmar-anexos/demo?justificante` y `?preparando&justificante`.

**El servidor** (`POST /anexos-datos/:id`, [routes/public.js](implementation/backend/routes/public.js)):

- guarda `justificante_titularidad_link` con la RPC `set_expediente_doc_field`, no reescribiendo
  `documentacion` entera (regla 22);
- si no hay carpeta de Drive o falla la subida, devuelve error. Antes respondía «¡Datos guardados!» y
  el fichero se perdía.

Tras tocarlo: abrir las dos demos y subir un PDF en cada una; `node --check routes/public.js`.
