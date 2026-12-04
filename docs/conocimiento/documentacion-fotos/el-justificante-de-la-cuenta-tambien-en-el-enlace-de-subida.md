# El justificante de la cuenta, también en el enlace de SUBIDA (2026-12-04)

**El caso** (26RES060FM_258, INES HIDALGO; escribe su marido, Ildefonso). El contestador le pidió por
WhatsApp el justificante de titularidad de la cuenta bancaria y le puso el enlace de SUBIR DOCUMENTACIÓN
(`/subir-docs/…`, la marca `{ENLACE_SUBIR}`). Esa página no tenía ningún sitio para el justificante —solo los
apartados de fotos y documentos de la obra—, así que el cliente lo subió en el primero que vio, «El
depósito de la calefacción…» (`reforma_uploads.FOTO_INERCIA_DEPOSITO`), y avisó: «no sabía dónde subirlo».
El expediente seguía sin justificante y el certificado de CaixaBank estaba guardado como una foto del
depósito de inercia.

**Por qué pasó, dos cosas a la vez:**

1. El justificante solo se podía subir en `/firmar-anexos/:id` (la tarjeta «Nos falta un documento», ver
   [el justificante se sube también con los anexos listos](../firma/el-justificante-se-sube-tambien-con-los-anexos-listos.md)).
   Un cliente al que se le manda el OTRO enlace no tiene dónde ponerlo, y lo pone donde puede.
2. El dossier del contestador (`botContexto.pendientesParaCliente` → `botPrompt.redactarDossier`) listaba
   lo que le falta al cliente sin decir con QUÉ enlace se aporta cada cosa, y el modelo eligió el de subir.

**Lo que se hizo:**

- **`/subir-docs` tiene su tarjeta del justificante** (`JustificanteTitularidad` en
  [SubirDocsReformaView.jsx](../../../implementation/frontend/src/features/public/views/SubirDocsReformaView.jsx)),
  encima de los apartados, con el texto «No hace falta ponerlo en ninguno de los apartados de abajo». Sale
  solo si la oportunidad tiene expediente abierto (no FINALIZADO ni RECHAZADO) y le falta el justificante
  (`GET /api/public/reforma-docs/:uuid/justificante`), y nunca al instalador. Sube al momento, sin botón de
  enviar aparte.
- **Se guarda por el camino de siempre**: `POST /api/public/reforma-docs/:uuid/justificante` (token del
  enlace o sesión del equipo) llama a `justificanteCliente.subirJustificante` — el fichero de la raíz de la
  carpeta, lo anterior a OLD, `documentacion.justificante_titularidad_link` con su RPC, la lectura y la
  huella del OCR — y avisa como cualquier subida (`uploadNotifier.registrarSubida`, slot
  `JUSTIFICANTE_TITULARIDAD`). No hay un tercer sitio donde vivan justificantes.
- **El dossier dice qué enlace va con cada cosa**: cada pendiente lleva `enlace` (`firmar_anexos` para la
  cuenta, el justificante y los anexos firmados; `subir_documentacion` para lo demás) y el dossier lo
  escribe al lado («→ con el enlace {ENLACE_FIRMAR}»). El prompt del contestador lo dice además en una línea:
  el justificante, el IBAN y las firmas, **nunca** con `{ENLACE_SUBIR}`.

**REGLA — el justificante de titularidad se puede subir por los DOS enlaces del cliente (firma y subida),
y los dos lo guardan con `subirJustificante`.** Si mañana se le manda al cliente cualquiera de los dos, tiene
dónde ponerlo.

**REGLA — lo que el dossier le pide al cliente lleva al lado el enlace con que se aporta**; el modelo no lo
elige.

**El dato de la obra se arregló el mismo día**: el PDF (certificado de CaixaBank, titular INES HIDALGO, el
IBAN del expediente; la lectura dio «coincide» en las dos cosas) se guardó como justificante y se quitó del
apartado del depósito (la copia, a la papelera de Drive).

Tras tocarlo: `node implementation/backend/scripts/test_contestador_whatsapp.js`,
`test_ronda_whatsapp.js`, `auditar_rutas_sin_guardian.js` y el build. Banco sin sesión:
`/subir-docs/demo?token=demo` (la tarjeta sale siempre y la subida se simula).
