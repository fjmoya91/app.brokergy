# El CEE que aporta el cliente en el mensaje de la propuesta (2026-12-01)

Fran, con 26RES060_OP381 (Madridejos): la clienta ya tenía su CEE inicial, hecho por otro certificador
el 06/10/2026 y registrado en la JCCM, y la propuesta se calculó con él. Aun así el WhatsApp decía
«⚠️ De presentar el Certificado de Eficiencia Energética (CEE) nos encargamos nosotros… no dejes que te
presenten ninguna factura». Sus palabras: «si ya nos aportan los certificados de eficiencia energética…
no hay que enviar el mensaje de los certificados, nos encargamos nosotros». Pero el CEE aportado hay que
referenciarlo.

**REGLA — con el CEE aportado y usado, en vez del aviso, la referencia a su CEE** (regla 254):

- Lo decide `ceeAportadoUsado(inputs)` en
  [logic/avisoCeeInicial.js](implementation/frontend/src/features/calculator/logic/avisoCeeInicial.js):
  hay `cee_previo`, no es el nuestro (`origen` brokergy) y la simulación no está en modo estimado.
- En la COMPARATIVA («con tu CEE: X € / con un CEE nuevo nuestro: Y €»), la simulación sigue estimada y el
  cliente elige: puede que el CEE lo hagamos nosotros, así que sigue el aviso de siempre.
- Al cliente: «📄 *Tu Certificado de Eficiencia Energética (CEE):* como CEE inicial usamos el que nos has
  aportado, de fecha 06/10/2026, así que no hace falta hacer otro.» Al instalador o al partner, «usamos el
  que aportó el cliente».
- `buildCaption` (ProposalModal.jsx) le pasa `ceeAportado` a `lineaAvisoCeeInicial`; las quince ramas del
  mensaje no se tocan.

**Pendiente de Fran (01/12/2026)**: si con el CEE aportado hay que seguir pidiendo que la obra no se
facture hasta que acepte la propuesta. Hoy no se dice: el motivo del aviso era el CEE inicial.

## El técnico que lo firmó, a la lista de la app de certificadores

En el mismo mensaje: «cuando lo aporte otro certificador, quiero que se registre en la base de datos para
luego poder enviar información de nuestra aplicación». Va a `certapp_captacion` (ver «Captación de
certificadores»), sola, al leer el CEE:

- El lector de CEE ([ceeOcrService.js](implementation/backend/services/ceeOcrService.js)) saca ya el bloque
  «Datos del técnico certificador» (Anexo V en CE3X 3.x; en 2.3, la primera página) en `certificador`.
- [services/certappCaptacion.js](implementation/backend/services/certappCaptacion.js)
  `registrarCertificadorDeCee` lo apunta `POR_CONTACTAR`, con `fuente` CEE y en `fuente_ref` la fecha, la
  referencia catastral y de dónde sale. Lo llaman la ruta `POST /api/cee-ocr/extract` («Cargar CEE» de la
  calculadora, en segundo plano) y `alta_oportunidad.js` con `--escribir`.
- No entra sin NIF ni email, ni quien ya está en la lista, tiene cuenta en la app o se apuntó a la beta
  (así queda fuera Fran). Un fallo no rompe la lectura del CEE.
- Sin consentimiento: el primer contacto, personal, no un envío comercial en bloque (RGPD, LSSI).

Caso: la técnica de la OP381 se apuntó a mano el 01/12/2026, y al releer su CEE con el lector nuevo salió
«ya estaba en la lista».

> **Desde el 02/12/2026 (regla 256):** si el CEE inicial lo aportó el cliente y la propuesta se calculó con él, ese es el CEE del expediente: no se encarga otro y no se piden fachada, patios, vídeo ni planos, sino el registro, el .xml y la etiqueta del inicial y del final. Ver [con el CEE del cliente no se piden las fotos para el CEE](docs/conocimiento/documentacion-fotos/con-el-cee-del-cliente-no-se-piden-fotos-para-el-cee.md).
