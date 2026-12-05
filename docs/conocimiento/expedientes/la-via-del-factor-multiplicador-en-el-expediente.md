<!-- conocimiento · área: expedientes · las rutas de los enlaces son relativas a la raíz del repo -->

## La vía del FACTOR MULTIPLICADOR en el expediente (2026-11-07)

La Resolución de la DGPLACE publicada en el BOE del 7/11/2026 (BOE-A-2026-23367, en vigor el 8/11/2026)
crea las fichas con **factor multiplicador** (FM): RES060_FM y, en hibridación, RES090_FM…RES094_FM
(una por zona), con sus variantes **-S** para el consumidor vulnerable. El bono lo calcula el motor de
la calculadora (`calculateRes060FM`, ver «FACTOR MULTIPLICADOR: la Resolución publicada» en
`docs/conocimiento/calculo/`). Este documento trata lo que el EXPEDIENTE necesita para tramitarlo: el
número, la documentación de la ficha y los documentos que se firman.

Fran, 07/11/2026: «si se indica que se realiza con este, será un nuevo código de expediente. El
apartado documentación de la app debe contemplar todo lo que pide la ficha. Debes contemplar todas
las casuísticas». Sobre el IRPF: «eso puede ser una cláusula del Convenio CAE y también aparecer en la
propuesta que se le envía».

### Lo que decidió Fran (07/11/2026)

| Pregunta | Decisión |
|---|---|
| Número | `26RES060FM_N` y, en hibridación, `26RES093FM_N` (para las cinco zonas). ~~Serie propia~~: desde el **09/11/2026**, el **contador de su ficha** (ver abajo). |
| Cambiar de vía | ~~Renumera al siguiente de la otra serie~~. Desde el **09/11/2026**, **conserva el número**: `26RES060_250` ⇄ `26RES060FM_250`. Desde el **05/12/2026**, una **RES093** que pasa al FM entra como **RES060FM con número nuevo** de la RES060 y la caldera de reserva (ver «Las RES093 se piden como RES060 FM» en `criterios-y-operativa-para-pedir-el-fm.md`). |
| CEE inicial | La ficha FM no lo pide, pero **se hace igual, como plan B** (por si hay que volver a la vigente). |
| Anexo I ya firmados | **Se quedan como están**. El Anexo A solo para los documentos nuevos desde el 8/11/2026. |
| Cláusula del IRPF | **Solo en los FM**: en el Convenio y en la propuesta. |

### El número

**REGLA — la vía la dice el NÚMERO.** `esNumeroFm` ([utils/fichas.js](implementation/backend/utils/fichas.js)
y su espejo [logic/viaFm.js](implementation/frontend/src/features/expedientes/logic/viaFm.js)):
`/^\d{2}(RES060|RES093)FM_\d+$/`. `fichaFromNumero` usa `includes`, así que un FM sigue siendo RES060 /
RES093 para todo lo demás: cálculo, documentos, carpetas, listado. Solo RES060 y RES093 (`FICHAS_CON_FM`):
la Resolución no trae fichas FM para el terciario. La RES080_FM (rehabilitación profunda, cuatro CEE) entra el 09/11/2026 con su serie **`26RES080FM_N`** (`FICHAS_CON_FM` = RES060, RES080, RES093; `fichaFromNumero` sigue dando RES080).

**REGLA — las dos vías COMPARTEN el contador de la ficha, y cambiar de vía CONSERVA el número**
(Fran, 09/11/2026: «que sea a continuación de la numeración que lleve el 060, porque ya lleva el FM»).
Sustituye a la serie propia del 07/11, con la que el primero salió `26RES060FM_1` (era el `26RES060_227`).
- Una obra que NACE por la FM coge el siguiente de su ficha: con el 060 en el 277, `26RES060FM_278`.
  `siguienteNumeroDeSerie('RES060FM')` cuenta los `26RES060_N` y los `26RES060FM_N`
  (`correlativoEnContador`) y escribe el número con su «FM» (`serieNumeracion`); el correlativo inicial
  es el de la ficha (`serieBase`: la RES080FM arranca donde la RES080, en 36).
- Al CAMBIAR de vía, `cambiarViaFm` pone o quita el «FM» y conserva año y correlativo
  (`numeroEnOtraVia`): `26RES060_227` → `26RES060FM_227`. Antes de escribir mira que nadie tenga ese
  número (409 si lo tiene; la columna es UNIQUE). Un número con otra forma (manual) coge el siguiente.
- EXCEPCIÓN (05/12/2026): una `26RES093_N` no pasa a `26RES093FM_N`, sino a `26RES060FM_M` con el
  siguiente de la RES060 (`pasarRes093AFm`): cambia de ficha y de contador.
- El `LIKE '26RES060%'` casa más cosas (`_` es un comodín, y hay `RES060FC`): por eso se filtra con
  una regex exacta antes de tomar el máximo. `correlativoEnSerie` (la serie escrita exacta) sigue
  exportado, pero la numeración ya no lo usa.

Tras tocarlo: `node implementation/backend/scripts/test_via_fm.mjs`.

Los LECTORES del número se pusieron al día para que un FM no deje de reconocerse: el nombre del chat
de WhatsApp (`nombreContactoCliente.js`, `agendaWhatsapp.js` → `RES060FM_12`), la facturación del
certificador (`certificadorFacturacion.js`) y las inexactitudes del verificador (`inexactitudesLote.js`).

**REGLA — la marca de la vía en la OPORTUNIDAD es `inputs.ruta_fm`, nunca `via_fm`.** El alta del
expediente (`createExpediente`) saca el número de la serie FM si la oportunidad se aceptó por esa vía
(`oportunidadViaFm`). La clave `via_fm` ya existe: es el resumen de las dos vías en
`datos_calculo.via_fm` (solo ADMIN), y `financialScrub` borra TODA clave `via_fm` del árbol a quien no
es ADMIN, también dentro de `inputs`. Un TRABAJADOR que abriera la calculadora y la guardara se
habría llevado la marca por delante. La vía también se elige en la oportunidad, antes de aceptar (07/11/2026). En la calculadora está el
conmutador «Vía de tramitación» (`ConmutadorViaFm.jsx`):
- solo lo ve el equipo interno y no enseña importes;
- guarda por `POST /api/oportunidades/:id/ruta-fm` (`staffOnly`), que antes de escribir vuelve a
  comprobar que la simulación guardada es elegible, y responde 409 si ya hay expediente o no lo es;
- guardar la calculadora no cambia esa marca (`conservarRutaFm`);
- al aceptar, el popup enseña el número de la serie FM.

El detalle está en la regla 155 y en «FACTOR MULTIPLICADOR: la Resolución publicada».

### Cambiar de vía

Pestaña **«Vía FM»** del expediente (solo staff, solo RES060/RES093), [ViaFmPanel.jsx](implementation/frontend/src/features/expedientes/components/ViaFmPanel.jsx).
`POST /api/expedientes/:id/via-fm` `{ activar }` (staffOnly) → `cambiarViaFm` en
[expedienteService.js](implementation/backend/services/expedienteService.js):

1. **Bloquea** (409) si el número ya está fuera de casa: en un lote, en el verificador, en MITECO o
   después (`ESTADOS_NUMERO_FUERA`), o RECHAZADO. Un número nuevo dejaría los documentos ya presentados
   con otro distinto.
2. Pide el siguiente número de la otra serie y lo escribe **solo si nadie lo ha cambiado entretanto**
   (`.eq('numero_expediente', viejo)`).
3. Lo apunta en el historial, sella `documentacion.via_fm.activada_at`, refleja `inputs.ruta_fm` en la
   oportunidad (`oportunidad_merge_inputs`) y endereza la carpeta de Drive a `{nº} - {CLIENTE}`.

`documentacion.via_fm` NO se borra al volver a la vigente: si se vuelve a pasar, los datos siguen ahí.
Con el expediente aún en la vigente, la pestaña enseña cómo quedaría (vista previa).

**También pasa SOLO, con el «sí» del cliente en el formulario «¿te interesa el factor multiplicador?»**
(03/12/2026, regla 267): la ruta pública llama a `pasarAFmPorFormulario`
([services/viaFmExpediente.js](implementation/backend/services/viaFmExpediente.js)), que es este mismo
`cambiarViaFm` con los mismos bloqueos; si no puede, no lanza y deja el motivo en
`via_fm_formulario.paso_fm`. Volver a la vigente sigue siendo solo del panel. Lo firmado antes de
`activada_at` no vale para la vía (Convenio `sin_clausula`, CIFO `sin_ficha_fm`). Ver
[el-formulario-fm-te-interesa.md](docs/conocimiento/expedientes/el-formulario-fm-te-interesa.md).

### Decidir de un vistazo y proponérselo al cliente (08/11/2026, Fran)

Fran: «quiero que la usabilidad para el cambio, el cálculo con FM y todo sea sencillo para poder rápido
migrar a FM. Incluso obras que no están marcadas como DOC. COMPLETA, que le podamos enviar un mensaje al
cliente para que, si está de acuerdo, se espere a partir del 15/01 para presentarlo».

- **Las dos cifras, arriba del todo**, junto al botón de cambiar: vía vigente, vía FM y lo que gana el
  cliente (€ y %), con lo que el motor dice que la IMPIDE (avisos `bloquea`). Son las de la pestaña
  Económico: `cifrasViaFm` en [convenioFm.js](implementation/frontend/src/features/expedientes/logic/convenioFm.js),
  la misma fuente que el Convenio FM, pero para CUALQUIER RES060/RES093, vaya ya por la FM o no
  (`ExpedienteDetailView` pasa `calcResults` al panel).
- **«Proponer esperar al FM»** (solo con el expediente aún en la vigente) abre
  [AvisoEsperaFmModal.jsx](implementation/frontend/src/features/expedientes/components/AvisoEsperaFmModal.jsx):
  el WhatsApp ENTERO a la vista y editable (`mensajeEsperaFm`: las dos cifras, que se presenta desde el
  **15/01/2027**, que el cobro llega más tarde, que si el cupo se agota o no se justifica va por la ficha de
  siempre, y que hará falta firmar el convenio nuevo y alguna factura de la luz), a los contactos del
  cliente con teléfono (`clienteContacts`, como el envío de anexos; a la persona de contacto le habla de
  «tu cliente»), sin emojis, y sale solo con «Enviar», con el overlay de envío de la casa.
- Queda apuntado en `documentacion.via_fm.aviso_espera` (`{ at, a }`) y la respuesta se marca a mano
  en el panel: `espera_cliente` = `acepta` | `rechaza` | null (los dos, saneados en `sanearDatosFm`).
  **Proponerlo NO cambia la vía**: con «ACEPTA», el panel invita a pulsar «Pasar a la vía FM».
- **Sin CEE, la cifra de la simulación** (≈): la pestaña Económico no calcula sin demanda ni superficie
  del CEE, y 13 de las obras candidatas se quedaban sin cifras en el panel y con el WhatsApp sin importes.
  `cifrasViaFm` cae entonces a `datos_calculo.via_fm` de la oportunidad (la columna «Vía FM» de
  Oportunidades, solo ADMIN) y la marca `estimada`; el panel lo dice. **El Convenio FM nunca la usa**
  (`cifrasConvenioFm` pasa `estimar: false`): lo que se firma sale del CEE.
- La lista de qué obras ganan más con la FM la saca una sesión aparte (08/11/2026) con este mismo criterio:
  86 expedientes con CEE elegibles, todos ganan, +297.843 € para los clientes en total.

REGLA — **al cliente se le PROPONE esperar; la vía se cambia después, a mano, cuando dice que sí.** El
aviso no toca el número ni los documentos.

**La cifra PRUDENTE y lo que el expediente le pasa al motor (11/11/2026, auditoría externa del FM).**
Las dos llamadas del expediente al motor (`calcularFmExpediente` y el `calculateRes060FC` de
`ExpedienteDetailView`) llevan lo mismo, de una sola función, `entradasFmExpediente` en
[fmExpediente.js](implementation/frontend/src/features/expedientes/logic/fmExpediente.js):
- la η del ACS existente (`etaAcsExistente`, regla 209; solo cuenta si es más alta que η_i);
- la potencia de la bomba: la suma de `instalacion.aerotermia_cal` (`potenciaTotal`, cascada incluida),
  o `instalacion.potencia_bomba`, o la de la oportunidad si vino del catálogo;
- la temporada del SCOP, para las horas con las que se compara la bomba con la carga de diseño.

Si la bomba no llega **y la caldera se queda en preinstalación** (`via_fm.caldera_retirada === false`),
la pestaña Económico (fila ámbar «FM prudente» en Volumen y Ayuda), el panel «Vía FM» y el CIFO FM
(aviso que NO bloquea: hace falta la justificación técnica del doc. 3.b) lo dicen. Desde el 05/12/2026
esa justificación va en el propio CIFO FM; las cifras de potencia (bomba frente a carga de diseño) solo
se imprimen cuando la bomba SÍ cubre la carga: si no la cubre, el bloque declara la preinstalación sin
cifras y la cifra que cuenta es la prudente. Con la caldera
retirada, o sin contestar aún, la ficha no pide el 3.b y la potencia no rebaja nada (03/12/2026, Fran;
ver «La cifra PRUDENTE» en `calculo/factor-multiplicador-la-resolucion-publicada-res060-fm.md`): se
pasa `calderaQueda` desde `calcularFmExpediente` y desde `ExpedienteDetailView`. La cifra del panel y
del Convenio no cambia: la prudente es la que se le puede prometer al cliente sin riesgo, no la que se
pide.

### Los datos de la vía

**REGLA — `documentacion.via_fm` solo lo escribe `PUT /:id/via-fm/datos`.** Con la RPC de merge
(`merge_expediente_doc_json`), después de `sanearDatosFm` (solo pasan las claves conocidas, los
enums estrictos). Está en la BLACKLIST de `normalizeData` (sus enums van en minúscula) y en
`CLAVES_PROTEGIDAS` de `mergeDocumentacion` (o el autoguardado del detalle lo borraría). Claves:
`tipologia`, `vulnerable`, `caldera_retirada`, `bt_aplica`, `caldera_nueva`, `vivienda_habitual`
(`facturas` | `curva`), `inquilino`, `centralizado_mixto`, `facturas_luz[]`, `activada_at` y, para
los documentos que genera la app, `mantenimiento` (`acepta` | `desiste` | null), `mantenimiento_importe`
(texto libre, ≤ 60; vacío, la oferta lleva el de la casa, 240,00 €/año), `anexo_b_casilla` (`renta` | `severo` | `no_fn` | null) y `vulnerable_persona`
(`{ nombre, nif, domicilio, telefono, email }`, solo si el vulnerable no es el titular).

**La única excepción: el ALTA siembra el vulnerable** (2026-11-09). Al aceptar, el cliente dice si tiene
el bono social (ver «Al ACEPTAR, el cliente confirma…» en `oportunidades/`). `createExpediente` lo lleva
en el MISMO insert del expediente nuevo (`semillaBonoSocial`): `via_fm = { vulnerable: true,
anexo_b_casilla: 'no_fn' | 'severo', at, por: 'aceptación del cliente' }`, pasado por `sanearDatosFm`,
solo en una RES060/RES093 y solo cuando la declaración no deja duda (bono eléctrico sin familia numerosa,
o severo / en riesgo de exclusión con ella). No es una escritura sobre un `via_fm` existente: si el
expediente ya existía, no se siembra nada. Todo lo de después sigue yendo por el PUT.

En el panel, debajo de «Consumidor vulnerable (ficha -S)», va **«Declarado al aceptar · fecha»** con lo
que dijo el cliente (`bonoDeclaradoDe`, `etiquetaBonoSocial`) y su aviso: en ámbar si falta comprobar
(la renta con familia numerosa, o «No lo sé»), y el botón **«Marcar como vulnerable»** si la declaración
lo hace vulnerable y el conmutador está apagado (pasa por el PUT con la casilla del Anexo B). Tras cada
guardado, el panel avisa al detalle (`onDatos` → `viaFmVivo`) y el cálculo FM del expediente recalcula
con el vulnerable sin esperar a releer: la copia hidratada no se entera de lo que escribe el PUT.

### Qué documentos pide, por caso

**RES080_FM** (09/11/2026, `documentosFm080` en `utils/viaFm.js`, BOE págs. 20–22): 2 Anexo A (la ficha
dice «anexo I», errata) · 3 vivienda habitual (facturas 1/11–31/3; no en un centralizado) · 4 facturas
(cubre DOC_FACTURAS) · 5 informe fotográfico (Anexo Fotográfico) · 6 **certificado del director o
responsable de obra** (slot `FM_CERT_DIRECTOR_OBRA`: elementos, fin de obra y variables de la fórmula) ·
7 puesta en funcionamiento (DOC_RITE) · 8 CEE previo registrado (cee_inicial) · 9 CEE posterior registrado
con la misma herramienta (cee_final) · 10 CEE simulado TODO menos la bomba (`FM_CEE_SIM_REST`) · 11 CEE
simulado SOLO la bomba (`FM_CEE_SIM_BC`), los dos sin registrar · y la cláusula del IRPF en el Convenio.
Los tres slots nuevos no se le reclaman al cliente (`aportaInstalador`). No lleva declaración de
tipología, preinstalación, inercia, BT, mantenimiento, F/G ni la variante -S, y el panel esconde esas
preguntas; en su lugar, los kWh/año de los dos simulados (`ef_sim_bc`, `ef_sim_rest`), que usa la cifra
mientras no estén sus CEE. El Convenio FM declara como subsidiaria la RES080 (`fichaGeneralDeFm`) y la
RES080_FM va al precio RES080. Pruebas: `test_via_fm.mjs`.

Fuente única: `documentosFm` / `slotsFm` en [utils/viaFm.js](implementation/backend/utils/viaFm.js).
Lo que se SUBE entra en el gestor de documentación como apartado de la fase DESPUÉS (`alcance.fm` en
`docsAlcance.js` → `buildDocChecklist`), con su lenguaje de casa para el enlace del cliente
(`LABEL_CLIENTE_FM`). **Salvo las facturas de la luz** (`FM_VIVIENDA_HABITUAL`, vivienda habitual):
van en la fase **ANTES**, para que se pidan en la PRIMERA petición de documentación junto al DNI y la
referencia catastral (Fran, 30/11/2026: el invierno que cuentan es el anterior a la obra y el cliente
ya las tiene; esperar al final de la obra solo retrasa). Cada documento puede llevar su `fase` en
`documentosFm`; sin ella, DESPUÉS. Lo que ya cubre otro documento del expediente no se pide dos veces: el panel
dice su estado.

| Punto | Documento | Cómo | Cuándo |
|---|---|---|---|
| 1 | Declaración del instalador de la tipología (unifamiliar ×2 · piso individual ×2,5 · centralizado ×3); en D/E, también el sistema de seguridad (resistencias) del apartado 2 | lo cubre el CIFO (hoja «Declaraciones de la empresa instaladora»; en hibridación, el punto 5 de su Anexo I), desde el 30/11/2026 | siempre |
| 2 y 5 | Anexo A (ayudas) | **genera**: el «Anexo I» de Documentos sale como Anexo A | siempre |
| 3 | Certificado con las variables | lo cubre el CIFO | siempre |
| 3.b | Justificación de la preinstalación de la caldera | lo cubre el CIFO (hoja «Declaraciones», bloque «Caldera existente en preinstalación», desde el 05/12/2026; `cubre: 'cifo_preinstalacion'`) + la foto de la desconexión (total, hidráulica o con las llaves de corte cerradas) en el Anexo Fotográfico. Una justificación suelta ya subida también vale. Si la inercia o el ACS están donde estaba la caldera, es caldera RETIRADA (05/12/2026) | RES060_FM con la caldera que se queda |
| 3.c | Certificado de inercia | lo cubre el CIFO (hoja propia; el caso y los litros, en Instalación; el mínimo del fabricante, del catálogo) | RES060_FM |
| 4 | Vivienda habitual: facturas del 1/11 al 31/3 o curva horaria | sube (cliente) + validación | no en un centralizado |
| 6 | Facturas con nº de serie | las de la obra, con el **modelo y la serie de cada equipo principal** (bomba, interacumulador, acumulador o aerotermo); si no la traen, factura nueva del instalador (04/12/2026). La inercia NO: basta el concepto «depósito de inercia», sin marca, modelo ni serie (Fran, 04/12/2026) | siempre |
| 7 | Informe fotográfico | lo cubre el Anexo Fotográfico, con los apartados FM: inercia y su placa, depósito de ACS (interacumulador o acumulador) con sus tuberías o aerotermo, desconexión de la caldera que se queda; en monobloc, sin unidad interior (04/12/2026) | siempre |
| 8 | Oferta de mantenimiento de 2 años, aceptada o desistida | **genera** · firma el cliente en su enlace | siempre |
| 9 | Boletín de BT con el aumento de potencia | en RES060_FM lo cubre el CIFO (hoja «Declaraciones», bloque «Instalación eléctrica · documento 9», desde el 05/12/2026; `FM_DECL_BT`, `cubre: 'cifo_bt'`): el instalador declara que no se modifica la instalación eléctrica y no hace falta boletín. El boletín (`FM_BOLETIN_BT`, lo sube el instalador) solo en hibridación o con `bt_aplica === true`; uno ya subido también vale | RES060_FM (declaración) · hibridación o `bt_aplica` (boletín) |
| 10 | Puesta en servicio | lo cubre el certificado RITE | siempre |
| 11 | CEE posterior registrado | lo cubre el CEE final | siempre |
| 12 | Consentimiento del IRPF | lo cubre el Convenio de la vía FM | siempre |
| 13 | Informado de que la bomba podría no rendir lo previsto | lo cubre el Convenio (cláusula Décima/Undécima, desde el 30/11/2026) | RES060_FM en D/E, sea cual sea la letra |
| 13 | Fichas de la caldera nueva y de la bomba | sube (instalador) | hibridación con la caldera también nueva |
| S.3 | Anexo B (justificación de consumidor vulnerable) | **genera** · firma el vulnerable en el enlace del cliente | vulnerable (-S) |
| S.2, S.4–S.7 | Bono social, nota simple o contrato, empadronamiento, compromiso del inquilino, certificado del presidente | sube (cliente) | vulnerable (-S); los dos últimos según el caso |

Qué se comprueba de cada punto, con qué gravedad y cómo se pide lo que falta, en obras en curso y ya
ejecutadas: «Criterios y operativa para pedir el FACTOR MULTIPLICADOR en obras en curso y ya
ejecutadas» (04/12/2026, regla 268).

**REGLA — lo que emite el INSTALADOR no se le reclama al CLIENTE.** Como el certificado RITE:
`aportaInstalador` + `optionalAlways`. Que la ficha lo pide lo dice el panel de la vía FM.

**REGLA — lo condicionado no pasa a obligatorio por sí solo.** El boletín de BT sin decir si aumenta
la potencia sale como opcional (hasta el 30/11/2026 también el documento F/G sin conocer la letra, que ahora cubre el Convenio) diciendo cuándo hace
falta. La letra la da el CEE FINAL y, sin él, avisa ya la del inicial (la envolvente no cambia al
cambiar el generador).

### Los documentos que GENERA la app (07/11/2026)

Eran cinco y hasta hoy solo se podían SUBIR. Desde el 30/11/2026 son tres (el 13 pasó al Convenio y
la tipología al CIFO, ver más abajo):
- el **Anexo A** (puntos 2 y 5);
- la **oferta de mantenimiento** (8);
- el **Anexo B** (S.3).

Los generadores del documento informado F/G (`buildInformadoFgHtml`) y de la declaración de la
tipología (`buildDeclaracionTipologiaHtml`) siguen en el código y en `GENERADORES_FM`, pero el panel ya
no los ofrece: sus puntos no llevan `genera`. Al instalador no se le pide nada aparte del CIFO.

Ninguno tiene un impreso oficial rellenable, así que se maquetan en HTML con hojas A4 de alto fijo (`.fm-page`).

Las fuentes únicas son dos:
- **La maqueta**: [logic/documentosFm.js](implementation/frontend/src/features/expedientes/logic/documentosFm.js) (`buildAnexoAHtml`, `GENERADORES_FM`, `avisosDocumentoFm`).
- **Lo que necesita el servidor**: `GENERADOS_FM` en [utils/viaFm.js](implementation/backend/utils/viaFm.js), que dice el apartado del gestor donde acaba el firmado, el nombre del fichero y QUIÉN lo firma.

**REGLA — el Anexo A sustituye al Anexo I solo en los documentos NUEVOS.** Con un número FM
(`usaAnexoA`), el «Anexo I» de Documentos sale como Anexo A: en `AnexoIModal`, `EnviarAnexosModal` y
el envío de `AnexoCesionModal`, por `fuenteAnexoIoA`, que en la vigente sigue dando el impreso oficial.
Cambia el documento, pero no el sitio:
- mismo slot (`anexo_i`);
- mismo enlace de firma, junto al Convenio;
- mismos modos de firma.

Ocupa dos hojas por cedente, con la firma en la 2 (`anexoISignBox(2)`; con varios cedentes,
`anexoISignBoxCedente` decide por páginas). Un Anexo I firmado antes de pasar a la vía **sigue valiendo**
(Fran). La Séptima del Convenio FM cita el «Anexo A».

**03/12/2026 — ya no es solo de la vía FM.** Fran: «a partir de ahora todo debe salir como Anexo A».
Desde ese día `usaAnexoA` es siempre verdadero y `fuenteAnexoIoA` da en TODOS los expedientes el **impreso
oficial del Anexo A** (plantilla `AnexoADeclaracionResponsable.pdf`, regla 260): tres hojas por cedente y
la firma en la 3 (`anexo_a_oficial` en `signBoxes.js`). La maqueta HTML `buildAnexoAHtml` (las dos hojas
de arriba) queda en el código pero ya no sale; los Anexo A de dos hojas que ya estén en Drive se siguen
firmando en la 2. La Séptima del Convenio cita el «Anexo A» en todos.

**REGLA — los otros cuatro se GENERAN desde el panel y NO se envían.** «Generar para firmar» hace cuatro cosas:
1. Guarda primero los datos del panel.
2. Llama a `POST /api/expedientes/:id/via-fm/documento/:genera` (staffOnly). La ruta solo acepta la maqueta (`class="fm-page"`) y da 409 si el expediente no es FM.
3. Deja el PDF en «6. ANEXOS CAE» como `{nº} - {fichero}.pdf`; el anterior va a OLD.
4. Sella `documentacion.fm_docs[genera]` (`drive_link`, `drive_id`, `drive_at`, `por`) por la RPC de merge.

«Ver» enseña la maqueta sin guardar nada. `fm_docs` está en la BLACKLIST de `normalizeData` y en
`CLAVES_PROTEGIDAS`. El panel no devuelve enlaces de Drive, solo fechas (regla 1).

**REGLA — cada uno firma donde ya firma.**
- **El cliente**, en `/firmar-anexos`, junto al Anexo A y al Convenio: Autofirma, a mano con el móvil o en papel. Le toca la oferta de mantenimiento, el F/G y el Anexo B.
- **El instalador**, en su página `/instalador/:id`, con la tarea «Firmar la declaración de la tipología» (`FirmarFmDeclaracionCard`): Autofirma o el PDF firmado. Una sociedad firma con el certificado de representante.

El recuadro es el mismo en las cuatro hojas: `cajaFirmaFmPt(1)`, abajo a la derecha. El firmado entra
en su apartado del gestor (`reforma_uploads[slot]`, por `subirFicherosASlot`), como si se hubiera
subido, y sella `fm_docs[genera].signed_at`.

En el asistente de firma a mano, cada documento FM lleva **un** firmante. Si ya se tiene su DNI y solo
quedan documentos FM, el asistente no lo vuelve a pedir.

**REGLA — volver a generar un documento firmado pide otra firma.** `firmadoVigente(subidas, drive_at)`:
cuenta como firmado solo si la última subida es POSTERIOR al borrador de ahora. El firmado anterior
no se borra. El panel pide confirmación antes de regenerar uno firmado.

Los datos que solo piden estos documentos se rellenan en la sección 2 del panel (`via_fm`, ver «Los
datos de la vía»):
- **oferta de mantenimiento**: la casilla acepta / desiste y, solo si esa obra lleva otro, el importe.
  Sin elegir la casilla (lo normal), ver la regla de abajo.

**REGLA — la oferta de mantenimiento sale SIEMPRE con 240,00 €/año (IVA incluido) si nadie escribe
otro** (Fran, 04/12/2026: «En el contrato de mantenimiento de FM pon por defecto 240 € anuales a todos y
siempre que salga así relleno automático»). `IMPORTE_MANTENIMIENTO_FM` en
[documentosFm.js](implementation/frontend/src/features/expedientes/logic/documentosFm.js), leído con
`importeMantenimientoFm(via)`: el `mantenimiento_importe` del panel si trae texto; vacío o solo espacios,
el de la casa. Vale para el PDF de papel y las dos versiones marcadas. Ya no queda la línea de puntos
para escribirlo a mano, ni el aviso «Sin importe». No se escribe en `via_fm`: así, cambiar el de la casa
cambia todas las obras que no llevan uno propio, y las ya generadas no se tocan hasta volver a
«Generar». El texto es el mismo que se escribía a mano en 26RES060FM_285, el primero que salió así.

**REGLA — desde el 05/12/2026 la oferta de mantenimiento sale SIEMPRE marcada «NO ACEPTO», y quien firmó
a mano la recibe ya firmada** (Fran, 05/12/2026: «Se firmará siempre con el rechazo del cliente. Quien
tenga firma manuscrita con la firma (nos han autorizado). Quien tenga firma electrónica se solicitará»).
`buildOfertaMantenimientoHtml` marca NO ACEPTO salvo que el panel diga ACEPTO de forma explícita
(`via_fm.mantenimiento = 'acepta'`, que se respeta), y «Generar» guarda UN solo PDF, sin variantes. Para
toda la cartera, el CLI `fm_formularios.mjs oferta <nº…> | --todos [--escribir] [--forzar] [--out dir]`
([services/fmOfertaMantenimiento.js](implementation/backend/services/fmOfertaMantenimiento.js)):
- con la firma a mano GUARDADA del titular (regla 258) la estampa en la casilla (`cajaFirmaFmPt`), sube el
  firmado a `FM_OFERTA_MANTENIMIENTO` y apunta el reuso en el historial;
- sin ella, pero con el Convenio firmado A MANO (`anexo_cesion_firma_tipo`, sin distinguir mayúsculas) y
  UN solo cedente, RECORTA la firma de la casilla del cedente (`SIGN_BOXES.anexo_cesion`, pág. 2, encogida
  para dejar fuera la raya y el rótulo; `recortarFirmaDePdf`), la guarda como firma del titular (origen
  `convenio_firmado`) y la estampa igual (`firma_origen: 'convenio_manuscrito'`). No se usa el nº de
  páginas del Convenio: el firmado a mano lleva los DNI detrás (26RES060FM_336: 4 páginas, 2 + 2);
- con firma electrónica, o sin nada firmado, queda el borrador para su enlace de `/firmar-anexos`.
Es la única excepción a «la firma guardada no se reutiliza sola». En seco deja el PNG recortado junto al
PDF y se MIRA antes de `--escribir`. Lo ya firmado no se rehace sin `--forzar`. Primera pasada, 05/12/2026:
20 obras FM: 336 firmada con la de su Convenio, 285 ya firmada por el cliente (NO ACEPTO) y 18 a su enlace.

**REGLA (hasta el 05/12/2026) — la oferta de mantenimiento sin decidir la ELIGE el cliente en su enlace** (Fran, 30/11/2026:
«un contrato de mantenimiento tipo muy sencillote […] que al cliente le dé la opción de rehusarlo […] con
el nombre de la empresa que instala y la firma del cliente como un acepto o no acepto, relleno como el
resto de anexos. Si es manual, con firma manual. Si es con firma digital, que sea una pregunta más del
formulario»). El documento es la OFERTA que pide el punto 8 de la ficha, en primera persona: empresa
habilitada (razón social, NIF, nº RITE), propietario e instalación, una revisión anual como mínimo, el
importe, «aceptarla es voluntario» y las casillas **ACEPTO** / **NO ACEPTO**. Con la casilla sin decidir
en el panel, «Generar» guarda TRES PDF en «6. ANEXOS CAE»:
- `… - Oferta mantenimiento.pdf`, con las dos casillas en blanco, para el papel (el cliente la marca a mano);
- `… - Oferta mantenimiento - ACEPTO.pdf` y `… - NO ACEPTO.pdf`, en `fm_docs.oferta_mantenimiento.variantes`
  (no tocan su `drive_at`, del que cuelga si lo firmado vale).

En `/firmar-anexos`, antes de «¿Cómo quieres firmar?», una tarjeta pregunta «Lo acepto / No lo acepto».
Con certificado o con el dedo es obligatoria, y se firma la versión marcada (`descargar/oferta_mantenimiento?decision=…`).
Al subir, el backend apunta lo elegido en `fm_docs.oferta_mantenimiento.decision_cliente` y el panel lo
enseña («El cliente ha marcado: ACEPTO»). En papel baja la de las casillas en blanco. Las versiones
marcadas solo valen si son del borrador de AHORA (`variantesVigentes`, utils/viaFm.js): regenerar la de
papel las borra y el panel las vuelve a pedir detrás. Con la casilla decidida en el panel, un solo PDF,
como antes. Lo elegido no se escribe en `via_fm` (el panel reescribe ese objeto entero).
- **Anexo B**: la casilla (`renta` | `severo` | `no_fn`) y, si el vulnerable no es el titular, sus datos.

Lo que falta no bloquea la generación: `avisosDocumentoFm` lo dice debajo de cada documento:
- sin instalador asignado;
- sin nº RITE;
- sin firmante o sin su DNI;
- sin tipología;
- sin la letra del CEE;
- sin casilla.

El importe ya no se avisa: sin él sale el de la casa (240 €/año, ver arriba).

Medido con `check_documentos_fm.mjs`. La maqueta del Anexo A (hasta el 03/12/2026; desde entonces sale el
impreso oficial, de tres hojas) cabe en dos hojas por cedente (con tres cedentes, seis)
y los otros cuatro en una, con el «Fdo.» dentro de su casilla. El caso más justo es la tipología con el
texto más largo: le sobran 19 px.

### La inercia (punto 3.c) va DENTRO del CIFO (07/11/2026, Fran)

La RES060_FM pide en su documento 3.c un «Certificado de que la instalación dispone de la inercia
hidráulica necesaria para garantizar el correcto funcionamiento de la bomba de calor en todas las
condiciones de operación previstas, de acuerdo con las especificaciones del fabricante», con el
volumen de agua total (litros) y el volumen específico (l/kW). Ya no hay mínimo fijo: los 15 L/kW eran
del borrador. Las hibridaciones (RES09x_FM), la RES062_FM y la RES080_FM no lo piden.

Fran: «Que en el documento CIFO, cuando sea esta ficha, se añada un punto que certifique que eso se
cumple, así usamos un único documento que es el CIFO».

**REGLA — en un `26RES060FM_N` el CIFO lleva una hoja propia, «Certificado de inercia hidráulica de la
instalación», y el 3.c no se pide como papel aparte.** La ficha cuelga ese certificado de su documento
3, que es el certificado de la empresa habilitada, o sea nuestro CIFO. La hoja dice:
- de dónde sale (ficha, BOE y apartado);
- el párrafo con el que la empresa instaladora lo certifica;
- el volumen total, la potencia térmica nominal (en cascada, la suma, y lo dice), el volumen específico
  y, si se teclea, el mínimo que pide el fabricante;
- una nota que define qué se cuenta en el volumen.

Va **después** de la hoja de variables: el recuadro de firma está anclado a la hoja 2
(`SIGN_BOXES.cifo_res060`) y una hoja añadida detrás no lo mueve.

**REGLA — los litros los DECLARA el instalador y se teclean en Instalación; el específico se CALCULA.**
- `instalacion.inercia_litros`: el volumen total.
- `instalacion.inercia_min_fabricante_litros`: el mínimo del fabricante, opcional.

No van en `documentacion.via_fm`, porque el `PUT /:id/via-fm/datos` reescribe ese objeto entero. El
volumen específico es litros ÷ la potencia nominal total de la bomba (`potenciaTotal`, la misma suma de
la cascada que el resto del CIFO). Sin litros o sin potencia, «Generar CIFO» lo pide. Con el declarado
por debajo del mínimo del fabricante, Instalación lo avisa en ámbar: el certificado afirmaría algo que
no se cumple.

Fuente única: [logic/inerciaFm.js](implementation/frontend/src/features/expedientes/logic/inerciaFm.js)
(`aplicaInerciaFm`, `inerciaFm`), que usan `cifoDoc.js` (la hoja), `InstalacionModule.jsx` (los
campos) y `DocumentacionModule.jsx` (lo que falta antes de generar). Medido con
`check_cifo_paginas.mjs`: con 1 equipo y con 5 en cascada, con el mínimo y con dos empresas, sobran más
de 600 px.

> **Cambiado el 30/11/2026** (sección siguiente): el mínimo del fabricante ya no se teclea, sale del
> catálogo con su fuente; `inercia_min_fabricante_litros` no se usa.

### La inercia del CIFO FM: el mínimo del fabricante, del catálogo (30/11/2026, Fran)

Fran, desde 26RES060_221 (SIME SHP M PRO 012, ver
la consulta de SIME, `consultas/inercia-sime-shp-m-pro-factor-multiplicador.md`): «Habrá
que actualizar una por una para acreditar esto, y que sea en el mismo CIFO lo que el instalador
certifique. Es decir, que certifique no necesita inercia porque el volumen mínimo es X litros […]
tendrás que añadir una tabla o lo que corresponda en bbdd para reflejar esto para que siempre se
cumpla».

**Por qué en el catálogo.** «De acuerdo con las especificaciones del fabricante» es un dato del MODELO,
no de la obra: se acredita una vez, con su manual, y vale para todos los expedientes. Tecleado en cada
obra no había manera de saber de dónde salía, ni de que se cumpliera.

**REGLA — el dato del fabricante va en `aerotermia`, con su fuente literal.** Columnas
([aerotermia_inercia.sql](implementation/backend/scripts/aerotermia_inercia.sql); columnas y no un JSONB
porque el listado del catálogo hace `select('*')`):

| Columna | Qué |
|---|---|
| `inercia_min_litros` | Mínimo de agua de la instalación para una unidad, como lo da el fabricante |
| `inercia_min_cascada_litros` | Por unidad en cascada, solo si el manual da regla (SIME: 40 × n). Vacío = el mismo |
| `inercia_exige_deposito` | El fabricante EXIGE depósito. Un «volumen mínimo» no es exigir depósito |
| `inercia_fuente_documento` · `_pagina` · `_cita` · `_url` | Documento con código y revisión, apartado y página, la frase LITERAL y el PDF oficial |
| `inercia_comprobado_por` · `_at` | Quién lo comprobó y cuándo |

Acreditado = litros + documento + cita (`inerciaAcreditada`). `buildPayload` del catálogo solo escribe
estas columnas si el cuerpo trae alguna `inercia_*`: un PUT del formulario del catálogo no las borra.

**REGLA — el instalador certifica uno de dos casos, y el texto sale del catálogo.** En Instalación se
elige el caso (`instalacion.inercia_modo`, en la BLACKLIST de `normalizeData`) y se teclean los litros:
- **Sin depósito** (`sin_deposito`): «…y que no necesita depósito de inercia: el fabricante exige un
  volumen mínimo de agua en la instalación de X litros […], y la instalación dispone de Y litros de
  agua siempre en circulación, también con todas las válvulas de zona cerradas». Lo de las válvulas lo
  piden SIME y Daikin en sus manuales.
- **Con depósito** (`deposito`, más `inercia_deposito_litros`): «…lleva un depósito de inercia de Z
  litros, y el volumen de agua total de la instalación, Y litros, cumple el mínimo de X litros».

Debajo de la tabla (depósito, total, mínimo, potencia, específico) va la **especificación del
fabricante**: documento, página, la cita entre comillas y la URL. Con dos modelos en cascada, una cita
por modelo. X en cascada es la suma por unidad. El texto no dice «sin contar el agua interna»: eso lo
dice la cita cuando el fabricante lo dice (Daikin EHVX no lo dice).

**REGLA — sin el dato acreditado, el CIFO FM no se genera.** `inerciaFm(inst, catalogo).falta` lo
para en la app (`DocumentacionModule`) y en la generación automática (`cifoService.buildValidation`,
con `cargarCatalogoInercia`): modelo sin dato acreditado, sin caso, sin litros, con depósito sin sus
litros, «sin depósito» si el fabricante lo exige, o Y < X. Antes Y < X era un aviso ámbar; ahora para,
porque el certificado afirmaría algo que no se cumple.

**Los modelos de la vía FM** (expedientes 318, 301, 227, 296 y las oportunidades con `ruta_fm`), cada
uno con su manual de instalación oficial en castellano cuando lo hay:

| Catálogo | Modelo | Mínimo | Fuente |
|---|---|---|---|
| 87, 53 | SIME SHP M PRO 012 / 014 | 40 L (cascada 40 × n) | Manual 6332386 R3, §9.3.2 pág. 166 y §8.4 pág. 159 |
| 211 | Daikin ERGA08 + EHVX08S18EJ6V | 10 L | Manual 4P629083-1D, §5.3.1 pág. 12 |
| 235, 239-244 | Daikin ERLA11/14/16 + EBVX…DJ6V | 20 L, sin el agua de la interior | Manual 4P643599-1C, §5.3.1 pág. 15 |
| 262 | Daikin ERLA16D2V37 + EBBX16DF6V | 20 L, sin el agua de la interior | Manual 4P643600-1B, §5.3.1 pág. 16 |
| 471 | Johnson AURUM160YMT (AURUM R290 M) | 40 L, sin el agua de la exterior | Manual de instrucciones V.3, §5.1 pág. 19 |
| 78, 621 | Thermor Alféa Excellia (Duo) A.I. 14 | 74 L por circuito, sin la BC | Catálogo técnico de thermor.es, «Conexión hidráulica» |

En Daikin manda la unidad INTERIOR. Ningún fabricante exige depósito de inercia: piden un volumen
mínimo. **Thermor** lo da por circuito y por emisor (74 L con ventiloconvector, obligatorio; 66 L con
radiadores y 35 L con suelo, recomendados): el catálogo guarda el más exigente, 74 L, que cumple los
tres, y la cita lleva la tabla entera. En la Duo, el manual de instalación en castellano (U0611410_1880,
2017) da el módulo 024212, no el 024116 del catálogo; las cifras son las mismas. **Panasonic**: ver
la carta, abajo. Se cargan con
[seed_inercia_catalogo.js](implementation/backend/scripts/seed_inercia_catalogo.js), en seco y con
`--escribir`; los modelos nuevos, con la skill `alta-aerotermia`.

### La carta del fabricante: Panasonic (01/12/2026, Fran)

Panasonic no da un volumen mínimo: Ferran Moyano (Product Manager A2W & Hydronics) nos mandó el
01/12/2026 una **nota informativa** de Panasonic España, «Exención de instalación de depósito de
inercia en bombas de calor aire-agua AQUAREA Generaciones K, L, M y N». Dice que no es condición
necesaria del fabricante ningún depósito de inercia, separador hidráulico ni bomba de circuito
secundario. **No vale** para los Big Aquarea de la serie M (20-30 kW) ni para generaciones anteriores
(F, H, J), y deja a quien diseña la instalación asegurar el caudal mínimo de trabajo. Fran: «la
aportaremos siempre que no se instale inercia» (01/12/2026), y el 05/12/2026: «Si tenemos un
certificado como el de Panasonic, se aportará siempre».

**REGLA — la carta acompaña SIEMPRE al CIFO FM de ese modelo, con o sin depósito (05/12/2026).** Antes
(01/12) solo iba sin depósito; con depósito el auditor no tenía delante el papel del fabricante que dice
que el depósito no es condición suya, y la carta no estorba.
- **Catálogo**: `inercia_min_litros = 0` («no lo fija»; con documento y cita sigue acreditado), la cita
  literal de la nota y `inercia_carta` = el PDF en la carpeta del catálogo (Drive, «06. CALIDAD / 01.
  FICHAS TECNICAS AEROTERMIA», `PANASONIC AQUAREA K-L-M-N - NOTA SIN DEPOSITO DE INERCIA
  (01-12-2026).pdf`), nunca en la carpeta de un expediente (`catalogoFichas.js`). 32 modelos: los K, L y
  M del catálogo. Fuera: 1, 3, 47 (H), 69, 107 (F), 434, 584, 585 (J), los PACi aire-aire y el **74**
  («Aquarea HT 7 KW»: mezcla un conjunto F con unidades L; se aclara antes de dársela).
- **El anexo**: en todo CIFO FM de un modelo con carta (con o sin depósito), `ensureCartaInercia` (cifoService) la COPIA a «3.
  FICHAS TÉCNICAS Y CERTIFICACIONES» del expediente (`{nº} - CARTA PANASONIC INERCIA (catálogo
  {id}).pdf`) y la registra en `cifo_extra_annexes` con `origen: 'inercia_fabricante'` y
  `aerotermia_id`. Lo hace `generar_cifo` y, en la app, el modal del CIFO al abrirse
  (`POST /api/expedientes/:id/anexos-cifo/inercia-fabricante`, RPC atómica). Idempotente por modelo.
- **Solo cuando toca**: `anexoInerciaVigente` (inerciaFm.js) la deja fuera del PDF si se cambia de
  equipo o si no es un `26RES060FM_N`; el depósito ya no cuenta (05/12/2026). No se borra.
- **El texto del CIFO** sin mínimo: «…no necesita depósito de inercia: el fabricante declara que no es
  condición necesaria instalar un depósito de inercia (su carta se adjunta en anexo) y no fija un
  volumen mínimo de agua; la instalación dispone de Y litros de agua siempre en circulación, también
  con todas las válvulas de zona cerradas, y garantiza el caudal mínimo de trabajo del equipo». La
  tabla dice «No lo fija: no exige depósito» y la cita, «Se adjunta en anexo». Con depósito: «…el
  volumen de agua total de la instalación es de Y litros (el fabricante no fija un volumen mínimo)», y
  la carta también va. En cascada con otro modelo, manda el mínimo del otro.

Medido: la hoja con la cita de Panasonic (la más larga) en zona D cabe con +174 px.

### Cuando no hay carta: el mínimo sale del manual y se guarda (05/12/2026, Fran)

Fran: «Si no tenemos un certificado, el agente tendrá que buscar el manual donde hable del volumen
mínimo, extraer ese dato y guardarlo para futuros expedientes similares, y justificar en el CIFO que la
instalación cumple, o bien porque lleva ya un inercia o bien porque con el volumen de radiadores y suelo
radiante tiene suficiente. […] Dicho por los instaladores, siempre cumple».

- El dato es del MODELO: se busca el manual de instalación oficial (en castellano si lo hay), se copia
  la frase LITERAL con documento, página y URL, y se guarda en el catálogo con
  [seed_inercia_catalogo.js](implementation/backend/scripts/seed_inercia_catalogo.js) (en seco y luego
  `--escribir`) o con la skill `alta-aerotermia`. El siguiente expediente con ese modelo ya lo tiene.
- Lo que nunca se hace: poner un mínimo que no esté escrito en un documento del fabricante. (Hasta el
  05/12/2026 tampoco se daba por bueno «siempre cumple» sin las cifras; desde entonces el instalador
  declara y firma que el volumen es igual o superior al mínimo, y los litros son opcionales: ver abajo.)

### El volumen de la instalación no frena nada (05/12/2026, Fran)

Fran: «Lo del Volumen de la instalación no quiero que sea un lastre ni un impedimento, ni se maree al
instalador con eso. Se justifica y punto y lo firma el instalador. De ese modo sale más rápido.»

**REGLA — los litros de la obra y su desglose son OPCIONALES: sin ellos, el CIFO FM sale y declara
que el volumen es igual o superior al mínimo del fabricante.** `inerciaFm()` (inerciaFm.js) devuelve
`declarado: false` y el CIFO imprime «es igual o superior al mínimo de X litros que exige el fabricante»
(o «un volumen igual o superior», o, sin mínimo del fabricante, «dispone de agua siempre en
circulación»); la tabla dice «Igual o superior a X litros (mínimo del fabricante)», «≥ X l/kW» o
«Suficiente: el fabricante no fija mínimo». Bloquea (`falta`) solo: sin mínimo en el catálogo, sin
modelo, sin potencia, un depósito mayor que el total, «sin depósito» cuando el fabricante lo exige, unos
litros declarados por debajo del mínimo o un total que no cuadra con su desglose. Sin litros, sin desglose
o un depósito sin capacidad son AVISOS. Lo firma el instalador; no se le piden los litros.

### El desglose del volumen de agua (05/12/2026)

Para que el auditor vea DE DÓNDE salen los litros, la ficha guarda cuatro partidas (numéricas, porque
`normalizeData` pasa los textos a mayúsculas): `inercia_radiadores_litros` y `inercia_radiadores_ud`,
`inercia_suelo_litros` e `inercia_suelo_m2`, `inercia_tuberias_litros` e `inercia_unidad_litros`. Las
pide la ficha de la instalación (`InstalacionModule`) bajo «Agua de la instalación».

- **La suma manda**: sin un total tecleado, `inerciaFm` usa la suma de las partidas (más el depósito si
  lo hay). Con un total tecleado y un desglose que no cuadra (diferencia > 0,5 L), `falta`: «no coincide
  con la suma de su desglose» y el CIFO no se genera.
- **Sin desglose**: no para, pero avisa («Sin desglose del volumen…»). Desde el 05/12/2026 todo el
  desglose es OPCIONAL y no se le pide al instalador (ver arriba).
- **En el CIFO**: una fila más en la tabla de la hoja 3.c, «Desglose del volumen de agua»:
  `radiadores (8 ud.) 48 L + tuberías de distribución 12 L = 60 L`; con depósito, al final
  `+ depósito de inercia 100 L`.

Medido con `check_cifo_paginas.mjs` (05/12/2026, segunda tanda): el peor caso de la hoja de
declaraciones (bloque 3.b de la caldera que se queda + declaración de BT del punto 9 + desglose +
cascada de dos modelos con sus citas, zona D, dos empresas) deja **40 px**; en zona C, con la BT en
bloque propio, **60 px**. Antes de la segunda tanda dejaba 4 px: los textos de la inercia se acortaron.
Cabe poco más (regla 249).

Medido con `check_cifo_paginas.mjs`, que además comprueba que la hoja dice el caso con el mínimo y la
cita del catálogo: el peor caso (zona D con el sistema de seguridad, cascada de dos modelos, dos citas
con la URL larga de Daikin) deja 139 px libres. El CIFO no crece.

### El CIFO de un FM sale como su ficha FM (09/11/2026, Fran)

Fran: «prepara ya el CIFO para que salga como está [la ficha FM]». Hasta hoy un `26RES060FM_N` /
`26RES093FM_N` imprimía el CIFO de la ficha vigente: el código RES060/RES093, sus anexos, el SCOP del
expediente (en medio, si se declaró así) y el ahorro de la vigente. El certificado con las variables es
el documento 3 de la ficha FM, así que tiene que decir lo mismo que ella.

**REGLA — en un FM el CIFO imprime la ficha FM entera y la cifra FM, nunca la vigente.** Por bloque:
- **Portada y hoja 1.** El código (`RES060_FM`, `RES093_FM`…, con `-S` si `via_fm.vulnerable`), el
  título de la ficha y la actuación «… con factor multiplicador».
- **Hoja 2.** η_i del Anexo II y el SCOP del clima que admite la ficha (`entradasFmClima`: el cálido en
  A–D si el catálogo lo trae).
- **Hoja 3 (variables).** D_CAL, S, D_ACS, η_i, SCOP_bdc, SCOP_dhw, [C_b], f_M y AE_TOTAL, sin F_P ni
  D_i. Debajo, la fórmula de la ficha, la sustitución con los números y el «donde» con el anexo de cada
  variable (I SCOP · II η · III D_ACS · IV D_cal · V C_b).
- **Inercia** (solo RES060_FM), como el 07/11, con el código FM.
- **Anexo I del CIFO** en cinco puntos: D_CAL (con el tope del Anexo IV en unifamiliar, mín(CEE ;
  2×tabla), y dicho), S, D_ACS = d_ACS·S, η del Anexo II y f_M (tipología y, si es -S, el ×1,5). Va
  siempre en hoja aparte de la de los SCOP: juntas no cabían (−98/−117 px).
- **Los SCOP**, por la prelación del Anexo I de la ficha FM. En la RES060_FM: 1.º el del fabricante,
  2.º CC·η, 3.º COP_nominal×FP×FC. En las RES09x_FM el orden del COP y de las η se cambia (2.º
  COP×FC×FP, 3.º las η). El ACS por Anexo VI se declara como `SCOP_dhw = COP_nominal × FP × FC`, con FP
  = el F_c de la zona y FC = 1,00 (el COP ya es a 55 °C).
- **El C_b** (RES09x_FM) por el Anexo V de la ficha, con la cobertura del motor FM («100 % o superior»
  → 1) y el clima en que se declaró el SCOP. La referencia es la Resolución de 3/11/2026 (BOE-A-2026-23367).

**REGLA — la cifra es UNA: `res060fc.cae`, la de `calculateRes060FM`** (la misma del Económico y del
Convenio FM). En el navegador llega en `results.res060fc`. En el backend (generación automática, MCP) la
calcula [logic/fmExpediente.js](../../../implementation/frontend/src/features/expedientes/logic/fmExpediente.js)
(`calcularFmExpediente`), copia literal de la rama FM de `calcResults` de `ExpedienteDetailView`:
**si se cambia una, se cambia la otra** (lo ideal, que la vista llame a la función). `cifoService` la
pasa en `computeFmResult`; solo lee el modelo del catálogo cuando hace falta el SCOP cálido.

**REGLA — sin la cifra FM no se genera, y se imprime 0, nunca la vigente.** Bloquean (`fm.bloqueos`, que
enseñan el modal en rojo, «Generar» en Documentación y `buildValidation` en el backend):
- sin cálculo FM, o un aviso del motor que bloquea;
- la ficha o el -S del número no casan con los de la cifra (un -S con f_M sin ×1,5 se contradiría);
- la D_cal de la simulación (la ficha pide la del CEE posterior);
- el ACS no va con la bomba, o se supone (la cifra FM lo da por hecho y el CIFO no puede certificarlo);
- zona sin clima cálido admitido, η por defecto, ahorro ≤ 0;
- `via_fm.tipologia` distinta de la de la cifra.

Son **avisos** (ámbar): la D_cal del CEE INICIAL (cárgate el final si ya está), el SCOP medio en zona
cálida sin el cálido en el catálogo y el del interacumulador (abajo).

**REGLA — interacumulador → SCOP_dhw por el COP; aerotermo → su SCOP** (criterio del verificador, Marwen,
reunión del 30/11/2026, contado por Fran: «si se hace con un interacumulador, se debe calcular con el COP.
Si se hace con un aerotermo, con el SCOP, como veníamos haciendo hasta ahora, pero con la nueva
fórmula»). La fórmula ya era la FM (arriba); lo nuevo es qué método del Anexo I vale para el ACS:
- el tipo **«Acumulador»** de Instalación → ACS (la bomba de calefacción calienta un depósito aparte) ya
  va por el COP: `metodo_scop: 'independiente'`, `SCOP_dhw = COP_nominal × FP × FC`;
- un **aerotermo** (bomba de ACS propia, otro modelo) sigue con el SCOP de su ficha o el η_wh de su
  EPREL, como siempre;
- lo que se escapaba: la **misma bomba** de calefacción declarada como equipo de ACS con el SCOP_dhw de su
  ficha (`'ficha'`) o del EPREL (`'conjunto'`). Solo vale si el depósito viene EN CONJUNTO con ella, y el
  expediente no lo sabe con seguridad (el catálogo lo dice en `deposito_acs_incluido`, pero el nodo no lo
  arrastra). `derivaFm` (cifoDoc.js) lo AVISA: «si es un interacumulador que no viene en conjunto, por
  la FM va por el COP: elige “Acumulador” o “Dep. Independiente”». Aviso y no bloqueo porque un conjunto
  (depósito integrado) está bien declarado así.

**Un número vigente sale EXACTAMENTE igual**: comparado el HTML de 30 casos antes y después, idéntico.
Los `26RES080FM_N` no pasan por este CIFO: van por el Certificado RES080 (`res080Doc`).

Medido con `check_cifo_paginas.mjs` (9 casos FM nuevos: RES060_FM unifamiliar, zona D con G y 5 en
cascada, piso con Anexo I y placa, RES060_FM-S y RES093_FM-S con textos largos y dos empresas,
RES093_FM por demanda con 1 y 5, por caldera y por EPREL con ACS en conjunto). Nada bajo el pie; la hoja
más justa, la 1 de RES093_FM-S con textos largos y dos empresas: sobran 13 px. Con datos reales (solo
lectura): 26RES060FM_1 imprime 66.818 kWh (la vigente, 43.268), igual que `backfill_via_fm.mjs`.

Dudas abiertas para Fran:
- FC = 1,00 en el SCOP_dhw por COP (el FP es el F_c del Anexo VI).
- Los títulos de [calculator/logic/viaFm.js](../../../implementation/frontend/src/features/calculator/logic/viaFm.js)
  no son literales del BOE en varias fichas (RES093_FM, RES093_FM-S, RES092_FM, RES090_FM-S), y
  `test_via_fm.mjs` exige el texto actual. No se ha tocado.
- La página del C_b calcula Q_H con la D_cal del CEE, sin el tope del Anexo IV.

### La vivienda habitual (punto 4)

`validarViviendaHabitual`: el periodo es del 1/11 al 31/3 del invierno ANTERIOR al inicio de la obra
(primera factura que la abre, sin `motivo_no_inicio`; un inicio en marzo no cuenta ese invierno como
«previo»). Comprueba que las facturas lo cubran **sin huecos** (los dice con fechas), **un solo CUPS**,
la dirección **igual que la catastral** y **más de 75 kWh/mes** de media, prorrateando los días de cada
factura que caen dentro. Lo que no se puede saber (una factura sin kWh) se DICE: no se da por bueno.
Se piden ya en la primera petición de documentación (fase ANTES del gestor, 30/11/2026), al CLIENTE
(fase ANTES → `ownerDefault` CLIENTE; en DESPUÉS, con instalador, se le habría asignado a él), con el
rótulo de casa «Las facturas de la luz (o del gas) del invierno pasado» («todas las del 1 de noviembre
al 31 de marzo, sin que falte ninguna y todas del mismo suministro»). No frenan el encargo del CEE: el
material del CEE lo decide `materialCee`, que no las mira. **Desde el 05/12/2026 valen también las del
GAS** (o de otro suministro térmico con CUPS y consumo por periodo; Fran: «Facturas de luz u otros
suministros térmicos»), siempre TODAS de UN suministro; el gasóleo o el propano a granel no (son
entregas). El detalle, en «La vivienda habitual: facturas de la luz o del gas, de UN suministro» de
`criterios-y-operativa-para-pedir-el-fm.md`.

### Las facturas (punto 6)

Posteriores al 22/03/2026 y anteriores al 01/12/2027 (al 01/01/2028 una comunidad de propietarios).
El panel avisa de las que caen fuera (`facturasFueraDePlazo`).

### El consentimiento del IRPF (punto 12)

La ficha pide que el beneficiario acepte, por escrito, que **a)** el incentivo es un aumento
patrimonial que tributa en el IRPF y **b)** el ahorro depende de las condiciones de funcionamiento de
la bomba de calor. Los textos salen de
[logic/viaFm.js](implementation/frontend/src/features/expedientes/logic/viaFm.js) y van, **solo en los FM**,
a tres sitios:

- **Convenio de Cesión** (`buildAnexoCesionHtml`): como «Cuarto» del EXPONEN en la hoja 1, con uno o
  con varios cedentes. Hasta el 08/11, con un cedente iba dentro de la Octava; desde que el convenio FM
  va en tres hojas (ver «El Convenio FM vale para las dos fichas»), va siempre en el EXPONEN. En la hoja
  de firmas pisaba las casillas, que van en posición fija: 51 px con 5 cedentes. Medido con
  `check_anexo_cesion_2pag.mjs`, que comprueba también que el texto de la hoja de firmas no llegue a la
  primera casilla.
- **Propuesta**: una nota más en la portada (la que se ajusta sola, regla 31; no en la hoja 4, que es
  de alto fijo) cuando la oportunidad va por la vía FM (`inputs.ruta_fm`). Desde el 09/11/2026, si la
  propuesta lleva la hoja del FM, la nota sobra (lo dice «Sus firmas» de esa hoja) y no sale; y vale
  también en las de solo reforma. Ver [la hoja del factor multiplicador](../propuesta/la-hoja-del-factor-multiplicador.md).
- **Mensaje de envío**: una línea tras el aviso del factor multiplicador (`opts.fc`), o entera si la
  propuesta ya va por esa vía.

**REGLA — un Convenio firmado ANTES de pasar a la vía no lleva la cláusula.** El panel lo marca
«sin cláusula» (firmado antes de `activada_at`, o cualquiera mientras el expediente siga en la vigente)
y hay que volver a firmarlo.

**La re-firma (05/12/2026).** Fran: «En el convenio deberá reflejar 060FM. Es decir se debe firmar de
nuevo un anexo de cesión». La hace `fm_formularios.mjs convenio <nº…> | --todos [--mensajes]
[--escribir]`, que llama a `prepararAnexosFm(…, {origen:'refirma'})` de
[fmAnexosAuto.js](implementation/backend/services/fmAnexosAuto.js): el mismo Convenio FM a Drive (el
anterior a OLD), los sellos y `anexo_cesion_refirma_at`, para que `/firmar-anexos` lo vuelva a pedir. Ni
formulario ni WhatsApp: el mensaje vuelve en BORRADOR. **Solo se regenera un Convenio que no recoge la
vía**: firmado antes de pasar a FM, sin la cláusula del punto 13 o un borrador viejo sin firmar. **No**
cuenta como re-firma:
- el que nunca se preparó, que saldrá ya con la vía al justificar;
- el firmado ya en FM pero sin la declaración Octava, que sigue valiendo (ver abajo). Solo con
  `--con-declaracion`.
La firma guardada NO se usa aquí: la autorización de Fran es solo para la oferta de mantenimiento
(regla 258). Contado el 05/12: de las 20 obras FM sin lote, solo se regeneró 26RES060FM_336: lo había
firmado a mano antes de pasar a FM el 04/12, y en la ficha no consta la fecha de esa firma. 26RES060FM_285 se firmó el 04/12 con la vía pero sin la
Octava, y no se toca. Las otras 18 no lo tenían preparado.

De paso apareció un fallo de producción. Desde el 03/12, `fuenteAnexoIoA` SIEMPRE pide el formulario
oficial (regla 260). En `fmAnexosAuto` su callback lanzaba «no es FM», así que el envío automático caía
en cualquier obra que pudiera generar el Anexo A (136, 203, 258, 301, 308 y 318). Ahora usa
`anexoIFormulario(exp, results)`.

**Las facturas de la luz, a los clientes (05/12/2026).** Fran: «Las facturas se deben pedir a los
clientes, con el enlace para subirlas todas». Lo hace `fm_formularios.mjs vivienda <nº…> | --todos
[--mensajes] [--escribir]`, con el mismo criterio que el panel (`respuestaViaFm().vivienda_habitual`).
Cada obra FM sin lote sale con una de cuatro marcas:

| Marca | Situación | Qué se hace |
|---|---|---|
| ✔ | Completa: cubren el invierno (noviembre a marzo) | Nada |
| ◐ | Subidas pero sin leer | Apuntar periodos, kWh y CUPS en el panel; no se le piden al cliente |
| ⚠ | Leídas y con el invierno cubierto, pero algo falla (la dirección no es la del Catastro, dos CUPS, consumo bajo) | Lo decide una persona; no sale borrador, porque subir más facturas no lo arregla |
| ✉ | Por pedir | Sale un WhatsApp en borrador con el enlace de subida de SU obra (`?need=FM_VIVIENDA_HABITUAL`) y, si ya subió alguna, los meses que faltan |

Los borradores siguen tres reglas:
- Se agrupan por TELÉFONO: un contacto con varias obras recibe un solo mensaje, con un enlace por obra.
- Si el contacto no es el titular (`esTercero`), el texto nombra al titular («la obra N de X…»): lo lee
  su persona de contacto, no el titular.
- `--escribir` solo crea el enlace de subida que falte. Nada se envía.

Contado el 05/12, de 20 obras:
- ✔: 1 (336).
- ⚠: 2 (258 y 301, por la dirección).
- ✉: 17 obras, en 15 mensajes (211, 328 y 330 comparten contacto).

**Las fotos de la caldera, revisadas (05/12/2026).** `via_fm.caldera_retirada` decide qué foto exige el
punto 3.b: la caldera desmontada, o la de la desconexión si se queda (ver
[criterios-y-operativa-para-pedir-el-fm.md](docs/conocimiento/expedientes/criterios-y-operativa-para-pedir-el-fm.md)).
Hasta ese día ninguna obra lo tenía apuntado. Se miraron las fotos de fin de obra y se apuntó `true`, con
la foto que lo enseña en el historial, en siete:

| Obra | Lo que enseña la foto |
|---|---|
| 136 | Caldera subida al camión, hueco vacío |
| 301 | Caldera desmontada, en un taller |
| 308 | Caldera apartada y la unidad interior en su sitio |
| 318 | Tubos taponados donde estaba la caldera |
| 322 | Caldera sacada al porche con los tubos cortados |
| 330 | El cuarto sin la caldera ni el depósito de gasóleo |
| 335 | Caldera en el suelo con la carretilla, rincón vacío |

La de 322 está en el apartado «caldera antes»: hay que llevarla a `FOTO_CALDERA_DESMONTADA`.

Siguen en `null` (no se sabe), y el panel pide la desmontada como siempre:
- 133: no hay foto del antes.
- 296 y 329: no hay fotos de fin de obra.

**Las facturas de obra, revisadas (05/12/2026).** Fran: «Hay que revisarlas para solicitar a aquellos
instaladores las que falten». Se releyeron con el OCR de la app (`facturaOcrService` +
`detectarIncidenciasFactura`, en seco) las facturas de las 20 obras FM sin lote. Lo que se aprendió:
- **El OCR no lee las facturas en JPEG**: `extractWithGemini` las manda siempre como
  `application/pdf` y Gemini contesta 400. Las de 203, 308 y 322 se leyeron a ojo.
- **La descripción hay que leerla ENTERA** (texto del PDF con mupdf): la serie suele ir dentro del
  concepto, y recortada a 140 caracteres daba por malas 258 y 328, que estaban bien.
- **`SERIE_DISTINTA` sale de más cuando `aerotermia_acs` repite la bomba** (el ACS apuntado con el
  modelo y la serie de la propia bomba): la serie del interacumulador o de la inercia de la factura se
  marca como «distinta». Pasó en 211, 285 y 328, y es también por qué el consejo de factura de 136 y 335
  no trae línea de ACS: en el expediente falta el depósito de verdad.
- **Criterio aplicado**: la serie del interacumulador es LEVE mientras Marwen no la exija (ver
  «Lo que falta por decidir» en `criterios-y-operativa-para-pedir-el-fm.md`); las facturas a cuenta no
  se piden otra vez, las series van en la final; y si no tenemos la serie de una placa, se pide la foto
  con la factura.

| Resultado | Obras |
|---|---|
| Bien | 227, 258, 285, 308, 328, 330 |
| La misma factura con la serie en el concepto (GRAVE; nunca rectificativa, Fran 05/12/2026) | 203 (sin ninguna serie, y falta la interior), 288 (serie de la interior), 317 (serie de la bomba; y el aerotermo, de otro emisor, sin modelo ni serie), 318 (serie de la interior, que no tenemos) |
| Solo el acumulador sin modelo ni serie (LEVE) | 136, 191 |
| ACS por mirar: ¿termo al que llega el agua de la bomba? | 211, 336 |
| Sin factura aún: el aviso, antes de facturar | 301, 322, 335; 133 es de S2E2; 296 y 329 sin instalador |

322 tiene registrada como factura de obra una factura de la luz (Naturgy): es de su vivienda habitual.

### El Convenio FM vale para las DOS fichas (08/11/2026, Fran)

Fran: «que aparezca en el anexo de cesión que se solicitará por un ahorro con factor multiplicador, de
tanto, y que si por causas que no se pudiese justificar, porque se agotase o por otra causa, se
solicitaría por el ahorro de la ficha normal. De este modo, si luego se rechaza por lo que sea, no hay
que volver a firmar otro anexo de cesión».

El motivo es real: la vía FM tiene un **cupo** (1.287 GWh, el 15 % de la obligación de 2026) que se
reparte por orden de fecha de RESOLUCIÓN (aviso de `res060fc.js`). Un expediente que se presenta por la
FM puede quedarse sin cupo, o no poder justificar un requisito, y hasta hoy eso obligaba a firmar otro
convenio con la cifra de la ficha general.

**REGLA — el Convenio de un FM declara una ficha PRINCIPAL (la FM) y una SUBSIDIARIA (la general), y
autoriza desde la firma a pasar de una a otra sin novarlo.** Dónde lo dice:
- **EXPONEN Primero**: las dos cifras, la FM primero y la general entre paréntesis.
- **Tercera** («Ahorro anual de energía y ficha por la que se tramita»): se pide por la FM; si no
  puede acogerse o justificarse, el Cedente autoriza «desde ahora» a pedirlo por la general,
  comunicándoselo y sin novar el convenio ni firmar otro. Las causas, en `CAUSAS_SUBSIDIARIA_FM`:
  - un requisito que no se cumple;
  - el cupo agotado o el fin de la vigencia;
  - que no la admita el verificador o el órgano;
  - cualquier otra causa.

  Una tabla da, por cada ficha, el ahorro, el €/kWh y el importe orientativo. Después viene el párrafo
  de siempre: es una estimación y la contraprestación se ajusta al ahorro certificado «para la ficha por
  la que finalmente se tramite».
- **Cuarta**: el precio es el que la tabla da a la ficha por la que se certifique. Si coinciden, dice
  «en los dos casos».
- **Séptima**: el Anexo A sustituye al Anexo I en todas las fichas del Catálogo (Quinto de la
  resolución), así que vale para las dos.

**REGLA — las cifras son las de la pestaña Económico, no se recalculan.** Fuente única:
`cifrasConvenioFm` en
[logic/convenioFm.js](implementation/frontend/src/features/expedientes/logic/convenioFm.js).
- **FM**: `results.res060fc.cae` y `financialsRes060FC.caeBonus`, al precio `cae_client_rate_fm` si la
  oportunidad lo selló.
- **General**: `savingsKwh` y `caeBonus`.

Antes, un FM imprimía la cifra de la ficha general como si fuera la suya.

Con un **requerimiento** vivo, `resultsParaDocumento` y `EnviarAnexosModal` marcan `viaUnica`: el ahorro
ya es el VERIFICADO de la vía presentada y el convenio vuelve a una sola cifra.

**REGLA — el convenio FM va en DOS hojas con un cedente (desde la V8, 30/11/2026; antes, tres), y en
CUATRO con varios; la firma busca la casilla por el nº de páginas.**

| Cedentes | Hojas | Hoja de firmas | Casillas |
|---|---|---|---|
| Uno | 2 | al pie de la 2, las de siempre (`SIGN_BOXES.anexo_cesion*`) | Cedente y Cesionario |
| Varios | 4 | la 4 | Cesionario (0) y un Cedente por casilla |

Con varios no cabe en tres: se cortaba 147 px con dos cedentes y 173 px con cinco. La hoja 3 lleva
la Séptima, la Octava y la Novena de pluralidad.

`paginaFirmasConvenio` ([signBoxes.js](implementation/frontend/src/features/expedientes/logic/signBoxes.js))
decide la hoja de firmas por el nº de páginas:
- **4 páginas** → la 4;
- **3, o 5 o más** → la 3. Cinco o más es un firmado a mano con los DNI montados detrás
  (`buildCesionManuscrita`, al menos dos hojas).

Autofirma, la firma a mano y la contrafirma de Brokergy ya decidían por páginas, así que no cambian.
⚠️ La contrafirma con certificado de un FM con varios cedentes **firmado a mano** caería en la hoja 3,
porque los DNI montados detrás no dejan saber cuántas hojas tenía el convenio. Es un caso que no se da:
en el papel, la rúbrica de Brokergy ya va impresa.

Medido con `check_anexo_cesion_2pag.mjs` en los casos FM: uno, dos, tres y cinco cedentes, precio FM
propio y requerimiento. El más justo es la hibridación -S de una empresa, con 12 px. El script comprueba
además que la hoja de firmas sea la que buscará la firma.

**El mensaje de envío** (`EnviarAnexosModal`) anuncia el importe FM. Después añade una línea
(`lineaMensajeConvenioFm`) con el importe de la ficha general, si no se pudiera justificar, y dice que
el convenio recoge los dos casos y no tendrá que volver a firmar.

El pie del convenio FM pasa a «V6 FM – 08/11/2026».

### El punto 13 va en el Convenio, y la tipología y las resistencias en el CIFO (30/11/2026)

Fran (30/11/2026), sobre el punto 13 (en D/E con CEE F o G, documento firmado por el propietario de
que la bomba podría no rendir lo previsto): **meterlo en el anexo de cesión**, «y lo de resistencias».

**Por qué en el Convenio y siempre en D/E.** La ficha no pide que sea un documento aparte, ni dice qué
CEE ni qué letra: con el CEE inicial la mayoría de las obras de D/E son F o G, y con el final cambia.
Contados el 30/11: 93 de las candidatas están en D/E y solo 1 fuera. Una cláusula en el Convenio que el
cliente ya firma cubre el punto sin un papel más ni esperar a la letra.

- **La cláusula.** «Décima» con un cedente, «Undécima» con varios: *Información sobre las prestaciones
  de la bomba de calor*. Con la zona conocida la cita («se encuentra en la zona climática D3… si la
  vivienda dispone de un CEE con calificación F o G…»); sin ella, lo dice condicionado a D o E. Texto en
  `textoInformadoFg`, y cuándo va en `informadoFgEnConvenio` ([logic/viaFm.js](implementation/frontend/src/features/expedientes/logic/viaFm.js)):
  solo un `26RES060FM_N` (la hibridación no tiene este 13) y no fuera de D/E.
- **Dónde.** Con un cedente, la última cláusula de la hoja 2, justo antes de las firmas. Con varios, en
  la hoja de firmas encima de «FIRMAS»; un convenio de varios que iba en tres hojas pasa a cuatro para
  que quepa.
- **El panel.** El punto 13 (`FM_INFORMADO_FG`) lleva `cubre:'convenio_fg'`, sin slot ni `genera`.
  `estadoDocCubierto('convenio_fg')`: un documento 13 aparte ya subido sigue valiendo («aportado»); si
  no, manda el Convenio, y uno enviado o firmado **antes de `CONVENIO_FG_DESDE`** ([utils/viaFm.js](implementation/backend/utils/viaFm.js))
  sale «sin cláusula»: hay que volver a firmarlo. ⚠️ `CONVENIO_FG_DESDE` tiene que ser el día del
  DESPLIEGUE en producción, no el de la programación.
- **La tipología y las resistencias, en el CIFO.** Fran (30/11/2026, misma tarde): «todo lo que se pueda
  meter en el CIFO, tema técnico, por ejemplo el tema del piso, que vaya en el certificado del
  instalador, sin que el documento crezca». La hoja de la inercia del CIFO de un `26RES060FM_N` pasa a
  llamarse **«Declaraciones de la empresa instaladora · vía FM»** y lleva, numerados: 1) la tipología
  (documento 1) con sus tres casillas y que no se ha modificado la instalación (centralizada o
  individual); 2) en D/E, el **sistema de seguridad** del apartado 2 («En D y E la bomba deberá disponer
  de sistema de seguridad (por ejemplo, resistencias eléctricas)»), con la zona; 3) la inercia (3.c). La
  hoja iba medio vacía: el CIFO no crece ni una página (`check_cifo_paginas.mjs`, todos los casos). En
  una hibridación (sin hoja de inercia) la declaración de la tipología va en el punto 5 de su Anexo I.
  En el panel, el punto 1 lleva `cubre:'cifo_tipologia'`: lo da por cubierto el CIFO firmado, o una
  declaración suelta ya subida (`FM_DECL_INSTALADOR`). Al 30/11 ningún FM tenía CIFO ni declaración
  firmados (la 227 solo un borrador), así que no hay nada que volver a firmar.

**El Convenio FM, otra vez en DOS hojas (V8 FM, 30/11/2026).** Fran: «a ver si lo podemos concentrar en
2 páginas como lo teníamos. Algo que cubra todo, que sea fácil de leer». Con un cedente vuelve a dos
hojas con la firma al pie de la 2 (las casillas de siempre), sin quitar nada de lo que dice: las dos
fichas con su tabla, el IRPF (Cuarto), la autorización a la subsidiaria con sus causas y, en D/E, la
Décima. Para que quepa se condensan, solo en la FM, la Tercera (entera en la hoja 1), la Cuarta, la
Quinta, la Sexta (un párrafo), la Séptima, la Octava, la cuenta sin IBAN y las Notificaciones (un
párrafo). La hoja 2 abre con la Cuarta. Medido: en el peor caso sobran 10 px en la hoja 1 y 57 en la 2
(la 318 real: 60 y 99). Con varios cedentes sigue en tres o cuatro hojas. Pie «V8 FM – 30/11/2026».

**La oferta de mantenimiento (punto 8), revisada contra la ficha el 30/11.** La ficha pide «copia de la
oferta… emitida por la empresa habilitada, con firma de aceptación o el desistimiento por parte del
propietario, por un período de al menos 2 años desde la fecha de puesta en servicio». La nuestra cumple
el contenido (empresa con su nº RITE, instalación con la serie, 2 años desde la puesta en servicio,
casillas ACEPTO / NO ACEPTO y firma del propietario). Solo la firma el propietario: la empresa sale
como emisora pero sin firma ni sello. Fran (30/11/2026): **se deja así**, sin la firma de la empresa.

**La Octava DECLARA el resto de la ficha (03/12/2026).** Fran: «lo ideal es que ya el anexo de cesión de
ahorros refleje todo». Revisado el convenio de un `26RES060FM_N` contra la ficha RES060_FM V1.0, le
faltaban tres cosas que solo estaban en otros papeles: el ÁMBITO (la bomba cubre todo el servicio de la
caldera, y la caldera se retira o queda en preinstalación, sin hibridar y solo para emergencias), el
punto 4 (residencia habitual) y el 8 (oferta de mantenimiento de al menos 2 años, aceptable o rehusable).
Ahora la Octava acaba con una frase que lo declara (`textoDeclaracionFmRes060` en
[logic/viaFm.js](implementation/frontend/src/features/expedientes/logic/viaFm.js)), según `via_fm`:
«que se retirará / que se ha retirado» (`caldera_retirada === true`, futuro o pasado como el resto del
convenio), «que queda en preinstalación…» (`false`) o las dos opciones sin dato; y «residencia habitual
de su arrendatario» si `inquilino`. **No sustituye a sus documentos**: las facturas de la luz del punto 4
y la oferta firmada se siguen pidiendo. Solo la RES060_FM (ni hibridaciones ni RES080_FM), y la vigente
no cambia. Medido con `check_anexo_cesion_2pag.mjs`: el caso más justo, «FM · con requerimiento», sigue
cabiendo (p2: 7 px); la D3 real, ~50 px. Un Convenio FM ya firmado sin esta frase sigue valiendo: lo que
declara está en sus documentos.

**Y declara también el ACS con acumulación (04/12/2026).** Fran: «tienen que llevar, por supuesto,
depósito de agua caliente sanitaria». El ap. 1 de la ficha pide que la bomba dé calefacción Y ACS, y la
Octava solo decía que «cubre todo el servicio de la caldera sustituida». Ahora: «que la bomba da
calefacción y ACS con acumulación y cubre todo el servicio de la caldera sustituida, …». Con «agua
caliente sanitaria» escrito entero el caso «FM · con requerimiento» se cortaba 9 px; con «ACS» (la
abreviatura de la propia ficha) sigue en 7 px y la D3 real pasa a 66 px. Las comprobaciones de la app no
cambian: sin ACS es un AVISO en el expediente (Fran, 07/11) y un GRAVE en la auditoría.

### El lote

- Listado del lote y solicitud de verificación: el código y el título de la ficha FM
  (`fichaOficialDeExpediente`), `SE_cod_ficha` / `SE_v_ficha` = `RES060_FM…` / `V1.0`. ⚠️ Que Marwen
  acepte esos códigos por API **no está comprobado**.
- Anexo del MITECO: el impreso oficial (`AnexoActuacionEstandarizada.pdf`) **no trae las fichas FM en
  su desplegable** (115 opciones). Un FM sale como incompleto diciéndolo, y con él la solicitud de
  emisión, que exige todos los anexos.
- El dictamen del verificador casa `RES060_FM(-S)` con `26RES060FM_N` y `RES09x_FM` con
  `26RES093FM_N` (`fichaDelDictamenCasa`).

### Pendiente

- El desplegable del anexo del MITECO, cuando el Ministerio lo publique con las fichas FM.
- Por decidir (Fran):
  - si la oferta de mantenimiento la firma también la empresa (hoy firma solo el propietario);
  - de dónde sale su precio (hoy se teclea).
- Siguen diciendo «Anexo I» en un FM:
  - los nombres de fichero de la validación, del lote y del paquete;
  - el pie del envío directo antiguo de `AnexoIModal`;
  - los rótulos del rechazo del backend.

  El documento ya es el Anexo A.

**REGLA — Cada documento FM lleva su `quien`, y el contestador lo respeta: la oferta de
mantenimiento la pide al CLIENTE, nunca al instalador** (2026-12-04). En 26RES060FM_285 y _330,
el contestador de WhatsApp le pidió al instalador «la oferta de mantenimiento firmada», y esa
oferta la genera BROKERGY y la firma el cliente.

Había dos causas:
- el punto 8 estaba marcado `quien: 'instalador'` en `documentosFm`;
- el barrido metía todos los slots FM en el grupo `CUALQUIERA`, y `pendientesParaCliente`
  (`botContexto.js`) los convertía en «cliente o instalador».

Ahora el punto 8 es `quien: 'cliente'`. `slotsFm` lleva el `quien` al slot (`quienFm`), el barrido
lo pasa a su item y `pendientesParaCliente` lo aplica así:
- `cliente` → CLIENTE;
- `instalador` → INSTALADOR;
- `brokergy` → no se le pide a nadie de fuera.

Prueba: `test_docs_fotos.js`, bloque 3.

Tras tocarlo: `node implementation/backend/scripts/test_via_fm.mjs`, `check_documentos_fm.mjs`,
`check_anexo_cesion_2pag.mjs`, `test_docs_fotos.js` y `auditar_rutas_sin_guardian.js`.
