<!-- conocimiento · área: documentacion-fotos · las rutas de los enlaces son relativas a la raíz del repo -->

### Con el CEE del cliente no se piden las fotos para el CEE (2026-12-02)

Fran, 02/12/2026, 26RES060_328 (OP381, Almudena): «las fotos y los vídeos van asociadas a que
nosotros hagamos el certificado. Ya lo tenemos, no hay que aportarlo… hay que solicitarle todo
aquello que hace falta para que el expediente se haga favorable. En el caso de los certificados,
siempre tiene que estar el registro, el archivo XML y la etiqueta, el inicial y del final».

**Qué pasaba.** Desde el 26/10/2026 la página de aceptación ya no envía `cee_choice`, así que
`datos_calculo.cee_decision` queda vacío. Nada marcaba como USADO el CEE que había aportado el
cliente. Así que, al aceptar, el acuse le pedía la fachada, los patios y el vídeo, el agente de la
aceptación encargaba un CEE nuevo y el checklist reclamaba esos apartados como obligatorios. 17
expedientes aceptados desde el 26/10 tienen un CEE aportado y `cee.cliente_aporta_cee` a `false`.

**REGLA — si el CEE inicial lo aportó el cliente y la propuesta se calculó con él, ese ES el CEE
inicial del expediente.** Lo decide una sola función: `ceeAportadoDe(dc)` de
[utils/ceeAportado.js](implementation/backend/utils/ceeAportado.js). Es el espejo de
`ceeAportadoUsado` del frontend (regla 254) y la regla es esta:

1. si está la casilla `inputs.cee_aportado_valido` (ver abajo), manda ella;
2. si no, si hay `cee_decision` explícito, manda ese;
3. si no, cuenta como aportado cuando hay `inputs.cee_previo`, su `origen` no es `brokergy` y `demandMode` no es `estimated`.

En un expediente manda `cee.cliente_aporta_cee`, y a todo el código le llega por
`alcance.cee_aportado` de `docsAlcance`.

**La casilla «CEE del cliente válido: es el CEE inicial»** (02/12/2026, Fran, 26RES060FM_329, David
Morales: al aceptar le llegó que haríamos otro CEE; «marcar alguna opción de CEE aportado válido»).
Sale en la calculadora de la oportunidad, junto a «Sustituir CEE», si hay un CEE que no es nuestro.
Solo la ve el equipo interno. Sin tocarla, enseña lo que decide la app. Al marcarla o desmarcarla se
fija `inputs.cee_aportado_valido`, que manda sobre todo lo demás, también en la COMPARATIVA. Si la
oportunidad ya tiene expediente, al guardar se lleva a él (`sincronizarCeeAportado` de
[expedienteService.js](implementation/backend/services/expedienteService.js)):

- `cliente_aporta_cee` y `cee_decision`, campo a campo por `set_expediente_cee_field`;
- con la casilla marcada, además:
  - `seguimiento.cee_inicial` pasa de «sin encargar» a `PTE_REVISION`;
  - se quita del índice del agente de la aceptación;
  - queda una línea en el historial.

**Al crear el expediente** se pone `cee_decision: 'usar_cee_aportado'`, se pone
`cliente_aporta_cee: true` y `seguimiento.cee_inicial` pasa a `PTE_REVISION`. No se encarga a ningún
técnico (`aceptacionAgente.encargarTrasAceptacion(…, { ceeAportado })`) y no entra en
`sinEncargar`.

**El checklist** (`buildDocChecklist`):

- Se QUITAN los apartados que solo sirven para HACER el CEE (`CEE_APORTADO_SOBRAN`): fachada principal, patios, vídeo y planos.
- `DOC_CEE_EXISTENTE` pasa a ser OBLIGATORIO, del EXPEDIENTE, y admite PDF, .xml y .cex. Se llama «CEE inicial aportado: registro, XML y etiqueta» y, para el cliente, «Tu certificado energético: registro, .xml y etiqueta». Se queda aunque el CEE ya esté registrado.
- `DOC_CEE_POSTERIOR` pasa a ser OBLIGATORIO al aceptar: «CEE final: PDF, registro, XML y etiqueta».
- La caldera y su placa, las máquinas nuevas y sus placas, la caldera retirada y las facturas se piden igual que siempre: son del EXPEDIENTE.

**El acuse de la aceptación** se manda por email (`sendAcceptanceCeeAportado`) y por los dos
WhatsApp de `routes/public.js`. Dice «usamos el que nos has aportado, de fecha …, así que no hace falta
hacer otro ni que nos mandes fotos o vídeos». Después pide, en dos bloques:

- **Ahora:**
  - el registro, el .xml y la etiqueta del CEE inicial («pídeselos al técnico que lo hizo»);
  - la caldera y su placa;
  - en un RES080, también la envolvente.
- **Al terminar la obra:**
  - las máquinas y sus placas;
  - la caldera retirada;
  - las facturas;
  - el CEE final con su PDF, el registro, el .xml y la etiqueta.

Fuente: `documentacionCeeAportado` de
[emailService.js](implementation/backend/services/emailService.js). Con un CEE aportado no va el aviso
de «no factures todavía».

**Lo que se queda sin decidir.**

- Los 17 expedientes anteriores siguen con `cliente_aporta_cee` a `false`. Como manda el dato del expediente, para ellos no cambia nada hasta que alguien los marque. De esos 17, 5 siguen abiertos: 26RES080_100, _103 y _109, y 26RES060_268 y _317.
- Quién hace el CEE final de una obra con el CEE del cliente: el texto no lo dice, solo lo pide.

Tras tocarlo: `node implementation/backend/scripts/test_fm_propuesta.mjs`, que trae los casos de
paridad con el frontend, el checklist y los textos del acuse. Y
`node implementation/backend/scripts/aceptacion.js estado <nº>` sobre un expediente con CEE aportado.
