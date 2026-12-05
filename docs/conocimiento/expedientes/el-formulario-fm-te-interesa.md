<!-- conocimiento · área: expedientes · las rutas de los enlaces son relativas a la raíz del repo -->

## El formulario «¿te interesa el factor multiplicador?» (/fm/:id), su seguimiento y el cribado de la cartera (2026-12-03)

> Regla 267 de `.claude/rules/expedientes.md`. La vía FM en sí (número, documentos, CIFO, Convenio),
> en [la-via-del-factor-multiplicador-en-el-expediente.md](docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md).

### Lo que pidió Fran (03/12/2026)

«Revisión batida de todos los expedientes que tenemos desde marzo en adelante que hayan cambiado a ACS
y que no estén enviados al ministerio, para ver si encajan el factor multiplicador […] preparar un
formulario para decirle al cliente que ha salido una nueva normativa y que si están interesados la
podemos conseguir […] hasta el importe que les haga a cada uno […] pero que requiere más requisitos y
se deben nombrar. Y también se debe cuantificar eso, el ahorro.»

### El cribado (03/12/2026, solo lectura)

Alcance: RES060/RES093 dados de alta desde el 01/03/2026, con la aerotermia dando calefacción **y
ACS**, sin lote, sin presentar (ENVIADO A VERIFICADOR o más allá) y sin rechazar. Criterio, el de la
app: la vigente es la de la pestaña Económico (`computeSavingsKwh` + `calculateFinancials`, con el CEE
que manda); la FM, la del panel «Vía FM» (`calcularFmExpediente`); y la que se le PROMETE al cliente es
la **prudente** (`prudenteViaFm`: si la bomba no llega a la carga de diseño, como hibridación con su
C_b). € = bono bruto, antes del IRPF.

| | Nº | Vigente | FM prudente | Gana el cliente |
|---|---:|---:|---:|---:|
| Encajan y ganan | 65 | 284.408 € | 414.389 € | **+129.981 €** |
| Encajan, pero con la prudente pierden (_178, _230, _283, _288, _323) | 5 | 26.934 € | 20.888 € | −6.046 € |
| Bloqueados por la ficha | 14 | | | — |

Ya con número FM: _133, _203, _227, _296, _301, _318. El primero por importe es 26RES060_215
(+16.732 €), pero su titular es una sociedad: hay que confirmar la **vivienda habitual** antes de
ofrecérselo. El informe entero, expediente a expediente, se dejó en las notas de la sesión
(`cribado-fm-expedientes-2026-12-03.md`); las cifras sobre el CEE inicial cambiarán con el final.

**Un AEROTERMO APARTE para el ACS también vale para la vía FM** (Fran, 03/12/2026; regla 258 de
`calculo`): cuenta como ACS por bomba de calor y el SCOP_dhw es el del aerotermo. El cribado y el motor
ya lo cuentan cuando el aerotermo está en el catálogo (`acsComputaAhorro`: un equipo con
`aerotermia_db_id`, y su `aerotermia_acs.scop` es el SCOP_dhw que usa `calcularFmExpediente`). Ejemplo:
el 26RES060_261, hoy 26RES060FM_330 (SIME Ecomaxi VB 200, SCOP_dhw 3,35). El que está identificado
pero **sin dar de alta** en el catálogo no cuenta (ni en la vigente: un SCOP sin ficha no se justifica),
y el cribado ya no lo da por «sin ACS»: sale como «Aerotermo de ACS aparte SIN DAR DE ALTA en el
catálogo (…): con el alta cuenta para FM», y un acumulador sin SCOP_dhw como tal (`motivoSinAcs`).
A 03/12/2026: 26RES060_153 (Thermapro ACS-S250), _265 (Ariston Nuos Primo 200), _284 (Johnson
aerotermo 110 L) y el acumulador DINAK BT-150 del _187. Siguen fuera el ACS en caldera, en termo
eléctrico y en solar existente.

**Al pasar a FM el número no siempre se conserva** (si el FM_N está ocupado toma el siguiente de su
serie: 26RES060_261 → 26RES060FM_330). El CLI encuentra el número antiguo en el historial de los FM
(«… pasa a …»), así que `preparar 26RES060_261` responde por el FM_330.

### El formulario: qué ve el cliente

`/fm/:expedienteId?token=…` ([InteresFmView.jsx](implementation/frontend/src/features/fm/views/InteresFmView.jsx)),
estilo «carta de pago» con prefijo `.fm-` (regla 164) y su `/fm/demo`:

1. **Normativa nueva** y la cifra protagonista: **«hasta X €»**, la FM prudente, y cuánto es más que lo
   de ahora (`mejora_eur`).
2. **Qué pide de más**, en sencillo, con `requisitosClienteFm(ctx)` de
   [utils/viaFm.js](implementation/backend/utils/viaFm.js): lo suyo uno a uno (vivienda
   habitual con las facturas de la luz del 1/11 al 31/3, Convenio nuevo + Anexo A, la oferta de
   mantenimiento si la ficha la pide, la cláusula F/G, el bono social si es vulnerable) y lo técnico
   agrupado en «lo hacemos nosotros con tu instalador», más el plazo: se pide desde el **15/01/2027**,
   por orden y con cupo, y si no entra se pide por la de siempre. Sale de `documentosFm` del contexto
   FM calculado COMO SI ya fuera FM (el número con «FM»), así que dice lo mismo que el panel.
3. **¿Te interesa?** Sí / No. Con el sí: si tiene las facturas de la luz (`si` · `buscar` · `no`), la
   oferta de mantenimiento (`no`, lo normal, se firma igual · `si`) y un comentario.
4. Con el sí, el enlace de subida filtrado a las facturas (`?need=FM_VIVIENDA_HABITUAL`); si el
   expediente ya es FM, el de firma.

**Al contestar, el resultado («¡Hecho! Nos ponemos con ello» / «Entendido») sale ARRIBA DEL TODO**, justo
bajo la franja de prueba, y la página vuelve al principio (Fran, 04/12/2026: «la ventana hecho debe
aparecer arriba del todo»). Antes quedaba al final, debajo del vídeo y los requisitos, y en el móvil
no se veía que había ido bien.

**El VÍDEO que lo explica** (04/12/2026: «mandar el vídeo que hemos hecho que lo explica»): el de
clientes del repo de marketing (`entregables/videos/2026-12_clientes-factor-multiplicador.mp4`, 4:11)
recomprimido para el móvil a 720×1280 y 11 MB, en
[public/videos/factor-multiplicador.mp4](implementation/frontend/public/videos/factor-multiplicador.mp4).
La vista pública lo da en `video_url` (`FM_VIDEO_URL` si se quiere otro; por defecto la ruta relativa,
que sirve el mismo frontend que abre `/fm`) y la página lo incrusta en vertical bajo «En cuatro minutos».
Es material de marketing público: puede ir en el repo.

**REGLA — con el «SÍ» del cliente, el expediente PASA SOLO a la vía FM; el formulario nunca escribe
`documentacion.via_fm`.** (Fran, 03/12/2026: «si el cliente pulsa que sí […] que quede muy claro que
los expedientes pasan a ser FM para luego revisar toda la documentación».) La ruta pública llama a
`pasarAFmPorFormulario` ([services/viaFmExpediente.js](implementation/backend/services/viaFmExpediente.js)),
que es el mismo `cambiarViaFm` del panel: conserva el correlativo con «FM» (26RES060_268 →
26RES060FM_268), endereza la carpeta, sella `via_fm.activada_at` y lo apunta en el historial. **Nunca
lanza**: si no se puede (lote, presentado, rechazado, número ocupado) el motivo queda en
`via_fm_formulario.paso_fm {at, ok, ya_era_fm, numero_antes, numero, error}` y sale en ámbar en el
panel y en la lista. Un «no» posterior **no** lo devuelve a la vigente: eso lo decide el equipo en el
panel. Hasta el 03/12/2026 por la tarde el formulario solo recogía el interés; se cambió ese mismo día.

**REGLA — pasar a FM no da los documentos por buenos.** Lo firmado ANTES de `activada_at` es de la
vigente: el Convenio sale `sin_clausula` y el CIFO **`sin_ficha_fm`** («Firmado con la ficha de
antes»: se regenera como FM y el instalador lo vuelve a firmar). Tras el paso, el panel dice
«Genera los documentos FM…» y el CLI `documentos <nº>` audita lo que falta y, con `--escribir`, genera
el CIFO FM (`cifoService.generarCifo`); el Anexo A y el Convenio FM, con
`node scripts/justificar.js anexos <nº> anexo1,cesion --escribir` o desde la pantalla. El **CIFO FM**
nunca se genera al pulsar el cliente: necesita datos del instalador (litros, inercia) que pueden
faltar. El **Anexo A y el Convenio FM**, sí, desde el 04/12/2026 y solo con `FM_ANEXOS_AUTO_ENABLED`
(abajo, «Con el «sí», los anexos FM salen solos»); con la bandera apagada, tampoco.

**REGLA — la cifra que se ofrece es la PRUDENTE y se SELLA al preparar el enlace.** `hasta_eur` y
`vigente_eur` se guardan en `via_fm_formulario.oferta` con fecha y quién; el cliente ve siempre lo
que se le ofreció, aunque el cálculo cambie después (para cambiarla, «Actualizar cifra»). No se
prepara si el FM no gana (`409 FM_NO_GANA`), si el número ya ha salido de casa (`409 FM_BLOQUEADO`) o
sin una cifra fiable.

**REGLA — nunca el margen, el `via_fm` ni un enlace de Drive.** La vista pública devuelve nombre de pila,
cifras del cliente, requisitos y su respuesta (sin la IP, que se guarda como prueba).

### Dónde se guarda

`documentacion.via_fm_formulario` (BLACKLIST de `normalizeData` y `CLAVES_PROTEGIDAS`; se escribe
SOLO con `merge_expediente_doc_json`, clave a clave — regla 232):

- `token` (propio, se conserva al actualizar la cifra), `creado_at`, `visto_at` (la primera vez que lo
  abre);
- `oferta: {hasta_eur, vigente_eur, at, por}`;
- `envios: [{at, por, canal, a[]}]` — cada vez que el enlace SALE (máx. 20; canal `whatsapp` · `email`
  · `otro`; `sanearEnvioFormularioFm`);
- `respuesta: {interesa, facturas, mantenimiento, comentario, at, ip}`. Puede volver a contestar: manda
  la última;
- `paso_fm` (el paso automático a la vía, arriba).

Cada envío y cada respuesta dejan además una línea en el historial (`anadirAlHistorial`, regla 242).

**REGLA — cuando el cliente contesta, nos ENTERAMOS por WhatsApp.** (Fran, 04/12/2026: «¿a nosotros nos
llega algún mensaje de confirmación?».) Hasta ese día la respuesta solo quedaba en el historial y en
el panel, y había que ir a mirarla. Ahora el POST público, después de contestar al cliente, llama a
`avisarRespuestaFormularioFm` ([services/viaFmExpediente.js](implementation/backend/services/viaFmExpediente.js)),
que manda a `WHATSAPP_ADMIN_CHAT` (el mismo chat de los avisos internos; sin él, no manda nada) un
texto con el número, el cliente, si le interesa y hasta cuánto, lo de las facturas de la luz («NO
tiene las facturas: hay que ayudarle a pedirlas»), el mantenimiento («quiere las CONDICIONES:
pasárselas»), su comentario y si pasó solo a FM o por qué no. Va en segundo plano: si falla, el
cliente no se entera. En MODO PRUEBA no se manda. Con los anexos automáticos, el aviso sale DESPUÉS
de prepararlos y dice además qué se generó, qué lo bloqueó y si el WhatsApp al cliente salió, quedó
programado o hay que mandarlo a mano (`lineasAnexosAuto`).

### Con el «sí», los anexos FM salen solos (04/12/2026)

Fran, 04/12/2026: «Cuando acepta, le debe llegar un wsp automático con el nuevo Anexo A (como lo
tenemos en la app, con el formulario) y el Anexo de Cesión nuevo, y el enlace para firmarlos con el
móvil y también subir las facturas… El proceso debe ser lo más ágil y con los menos pasos posibles.»
Antes, tras el «sí», alguien tenía que entrar, pulsar «Enviar anexos» y mandar el WhatsApp: el cliente
esperaba un día a algo que podía firmar en el momento.

[services/fmAnexosAuto.js](implementation/backend/services/fmAnexosAuto.js), solo con
**`FM_ANEXOS_AUTO_ENABLED=true`** (apagada por defecto y en local, que escribe en el Drive y la BD de
producción):

1. El POST público, con el «sí» y el expediente ya pasado a FM, llama a `alAceptar` (en segundo plano:
   el cliente ve su «¡Hecho!» sin esperar).
2. `prepararAnexosFm` hace lo MISMO que «Enviar anexos» (`EnviarAnexosModal`), con los mismos
   generadores (`fuenteAnexoIoA`, `buildAnexoCesionHtml`) y el mismo PDF: el **Anexo A** (el del
   formulario de la app) y el **Convenio de cesión FM** (las dos cifras, la FM y la vigente), a Drive
   («6. ANEXOS CAE», el anterior a OLD) y con los mismos sellos (`{doc}_drive_at`, `_sent_at`, el
   enlace el ÚLTIMO). Regla 24: un documento cuyo guardado en Drive falla no se anuncia. Lo que no hace
   solo queda en `bloqueos` y en el aviso: Convenio sin cifra FM o sin IBAN → no sale **nada**; Anexo A
   sin los nº de serie → sale el Convenio solo y el mensaje dice que el Anexo A va después; un Anexo I
   ya firmado sigue valiendo (200.c) y el Anexo A no se manda; un Convenio firmado antes (el de la
   vigente) se sella `anexo_cesion_refirma_at` y `/firmar-anexos` lo vuelve a pedir.
3. `enviarOProgramar`: entre las **7 y las 21 h** manda UN WhatsApp al cliente con el texto
   (`textoMensajeAnexosFm`: sin emojis, sin presentarse), el enlace `/firmar-anexos/:id` para firmar
   con el móvil, el de subida filtrado a las facturas de la luz (`?need=FM_VIVIENDA_HABITUAL`) y, debajo,
   los dos PDF. Fuera de horario lo deja en la cola `app_settings.fm_anexos_programados`, que `vuelta`
   recorre cada 5 minutos (`start` arranca a los 90 s).
4. Avisa al equipo (`avisarRespuestaFormularioFm` con `anexos`).

Se guarda en `documentacion.via_fm_formulario.anexos_auto` (`merge_expediente_doc_json`):
`{at, docs[], bloqueos[], anexo_i_firmado, mensaje, telefono_fin, errores?, error?, whatsapp_at?,
whatsapp_programado?, whatsapp_error?}`. **Una vez por expediente**: con `at` no se vuelve a preparar y
con `whatsapp_at` no se vuelve a mandar (contestar dos veces el formulario no duplica nada). Un Set
en memoria (`enCurso`) evita dos preparaciones a la vez del mismo expediente.

La página del cliente, tras el «sí», pone «Preparando tus documentos…» y pregunta cada 4 s (hasta 2
min) por `anexos_preparando`; en cuanto están, **«Firmar ahora» va PRIMERO** y la subida de las
facturas después: puede firmar sin salir de la página, sin esperar al WhatsApp.

**REGLA — lo que ya puede estar en el chat del cliente NO se reintenta.** (Regla 39: solo el ACK dice
que ha salido.) Si WhatsApp no está listo ANTES de mandar nada («no listo» / «deshabilitado»), vuelve a
la cola y se intenta en la siguiente vuelta. Cualquier otro fallo —el ACK que no llega, o que se corte
tras el texto o el primer PDF— queda sellado con `whatsapp_at` y `whatsapp_error` («salió a medias (1
de 2 PDF)… revisar el chat y completarlo a mano») y el aviso al equipo lo dice: reintentarlo le
duplicaría el texto al cliente. Visto al documentarlo, el 04/12/2026, antes de encenderlo.

**Prueba del 04/12/2026** (26RES060_222, José): con `prepararAnexosFm {seco: true}` —sin escribir en
Drive ni en la BD— se generaron sus dos PDF reales y se mandó **solo al móvil de Fran** una cabecera
de prueba, el texto que recibiría José con los PDF debajo y el aviso que le llegaría al equipo. A José
no le llegó nada. Los textos quedaron `SENT` en `whatsapp_queue`; los PDF salieron sin id (no se pudo
leer su ACK), pero están en el chat.

### El seguimiento: a quién se le ha mandado y qué toca

**REGLA — un envío que no está apuntado no consta.** Fran: «quiero tener de alguna manera un control y
saber de los que se han ido enviando ya a los clientes». Las etapas las calcula UNA función,
`estadoFormularioFm` ([utils/viaFm.js](implementation/backend/utils/viaFm.js)), y la usan el panel, la
lista y el CLI: `sin_enlace` · `preparado` (sin enviar) · `enviado` (sin abrir) · `visto` (sin
contestar) · `no_interesa` · `interesa` (sin pasar a FM: falló el paso) · `en_fm`; con `quien`
(BROKERGY / CLIENTE), `siguiente` (qué toca) y `dias` desde el último movimiento. Tres maneras de
apuntar un envío:

1. **«Enviar por WhatsApp»** en el panel (`EnvioFormularioFmModal`, modo `whatsapp`): contactos del
   cliente con casilla, el texto a la vista y editable (`mensajeFormularioFm` de
   [logic/convenioFm.js](implementation/frontend/src/features/expedientes/logic/convenioFm.js)), avisa
   si ya se mandó (será un recordatorio) y si el texto perdió el enlace, y APUNTA solo lo que salió.
   Con envío previo el botón dice «Recordárselo». **El texto va DIRECTO** (Fran, 04/12/2026: «Hola
   tal… Ha habido un cambio de normativa y ahora dan más dinero por tu actuación»): «Hola José,» ·
   «Ha habido un cambio de normativa y ahora dan más dinero por tu aerotermia. Por tu obra podrías
   cobrar *hasta X €*, en vez de los Y € de ahora.» · «Te mando debajo un vídeo que lo explica. Si te
   interesa, solo hay que decírnoslo en este enlace (es un minuto):» · el enlace (con un tercero,
   «la aerotermia de tu cliente (nº)» y en plural). **Con el vídeo** (casilla «Mandar también el vídeo
   que lo explica», marcada por defecto) sale por `/api/whatsapp/send-media` con el texto como
   `caption`: un caption con saltos de línea se manda PRIMERO como texto, con su ACK confirmado, y luego
   el vídeo (`asDocument:false`, se ve en el chat), así que nunca llega el vídeo antes que el texto. Sin
   la casilla, `/api/whatsapp/send-text` y el texto dice «En este enlace lo tienes explicado». Si el
   vídeo falla, el aviso dice que mire el chat: el texto pudo salir solo.
2. **«Apuntar envío»** (mismo modal, modo `apuntar`): para lo que salió por fuera de la app. No envía
   nada.
3. CLI: `node scripts/fm_formularios.mjs enviado <nº> --a "Nombre (tlf)" [--canal …] --escribir`.

Y se mira en tres sitios: el panel «Vía FM» (chip de etapa, los últimos envíos, si lo abrió, el paso a
FM), la lista **«FM Formularios»** de Expedientes (botón de la cabecera, solo equipo interno;
`FormulariosFmModal`: totales Preparados · Enviados · Sin enviar · Le interesa y los expedientes
agrupados por etapa, primero lo que nos toca; clic → abre el expediente) y
`node scripts/fm_formularios.mjs lista`.

### Las rutas

- `POST /api/expedientes/:id/via-fm/formulario` (**staffOnly**): `{hasta_eur, vigente_eur, forzar}` →
  `{url, oferta, respuesta}`. No envía nada.
- `POST /api/expedientes/:id/via-fm/formulario/envio` (**staffOnly**): `{canal, a}` → `{envio, via}`.
  Solo apunta (el WhatsApp ya salió por `send-text`, con su guardián). 409 `FM_SIN_ENLACE` sin enlace.
- `GET /api/expedientes/via-fm/formularios` (**staffOnly**, antes de `/:id`): todos los expedientes con
  formulario, con su `seguimiento`. Lee campos concretos de `documentacion`, nunca el JSONB entero
  (regla 22); sin importes de margen.
- `GET /api/expedientes/via-fm/susceptibles[?recalcular=1]` (**adminOnly**: trae importes, regla 260;
  antes de `/:id`): el cribado de la cartera para el listado → `{calculando, calculando_desde,
  calculado_at, categorias, por_id: {id: {c, t, vig, pru, gana}}}`. Ver «En el listado».
- `GET /api/expedientes/:id/via-fm` trae `formulario: {url, oferta, respuesta (sin ip), visto_at,
  envios, paso_fm, seguimiento}`.
- `GET` y `POST /api/public/fm-interes/:expedienteId` (públicas por diseño, con su token, comparado en
  tiempo constante). BD caída: 503.

### En el panel «Vía FM» del expediente

Dentro de «1 · La vía», con el expediente en la vigente (o si ya hay formulario): «Preparar enlace» /
«Actualizar cifra (X €)», «Enviar por WhatsApp» / «Recordárselo», «Apuntar envío», «Copiar enlace»,
«Ver», y la caja del estado: etapa y qué toca, envíos, si lo abrió, qué contestó y el paso a FM (en
verde «pasó solo a la vía FM …», o en ámbar con el motivo).

### En el listado: la columna y el filtro «Vía FM» (03/12/2026)

Fran: «¿Hay alguna forma para que podamos filtrar a través del formulario de expedientes? Para que
sepamos que va por vía FM […] antes incluso de que acepten, simplemente para saber cuáles son
susceptibles. Luego cuando ya acepten, entendemos que se cambiará el código.»

**REGLA — «Vía FM» es una COLUMNA del listado (grupo Economía, solo ADMIN) con su filtro, y la
categoría sale del MISMO cribado que el CLI; «Ya es FM» lo dice el NÚMERO, sin esperar al cálculo.**
El cribado vive en UN sitio, [services/viaFmCribado.js](implementation/backend/services/viaFmCribado.js)
(`cribado`, `clasificar`, `susceptiblesFm`), y lo usan el CLI (`fm_formularios.mjs cribado`) y la ruta
`GET /via-fm/susceptibles`. Tarda ~50 s (calcula vigente, FM y prudente de cada candidato), así que
**se calcula en segundo plano y se guarda en MEMORIA 6 h** —no se escribe nada en la BD—: la primera
petición contesta `calculando: true` y la pantalla pregunta cada 8 s; «↻ Recalcular» del filtro lo
fuerza (`?recalcular=1`). Con la BD caída, 503 (regla 38). Solo se pide si la columna está puesta o el
filtro activo (`viaFmEnUso`), y solo para ADMIN.

Categorías, en este orden (la primera que encaja), en
[logic/viaFmListado.js](implementation/frontend/src/features/expedientes/logic/viaFmListado.js):

| Categoría | Qué es |
|---|---|
| **Ya es FM** | número `26RES060FM_N` / `RES093FM` / `RES080FM` (al aceptar cambia el número: `cambiarViaFm`) |
| **Con formulario** | se le preparó el enlace: lleva la etapa del seguimiento (`estadoFormularioFm`) |
| **Bloqueado** | la ficha FM no lo admite (tipología, potencia…), con el motivo |
| **No gana** | con la cifra prudente no mejora la vigente (o falta una de las dos) |
| **Susceptible** | gana: la celda dice `+X €` (prudente − vigente) |
| **ACS sin alta** | aerotermo de ACS aparte sin dar de alta en el catálogo, o acumulador sin SCOP_dhw: con el alta, cuenta |
| **Sin ACS** | el ACS no es por bomba de calor (caldera, termo eléctrico, solar) |
| **No aplica** | fuera del cribado: otra ficha, anterior al 01/03/2026, en lote, presentado o rechazado |

El filtro ofrece además dos grupos: «Susceptibles + con formulario» y «Ya FM o susceptibles». Vista de
fábrica **«Vía FM»** en ▦ Columnas (solo ADMIN: `PRESETS[].roles`). El filtro se recuerda como los
demás (`useGuardarVista`, clave `via_fm`, regla 193). Medido el 03/12/2026 sobre 448 expedientes: 47
susceptibles, 11 ya FM, 14 bloqueados, 14 no ganan, 5 ACS sin alta, 90 sin ACS, 267 no aplica.

### Las facturas de la luz, antes de pasar a la vía

**REGLA — con el «sí», el cliente ya puede subir las facturas de la luz.**
`alcance.fm_facturas_luz` ([docsAlcance.js](implementation/backend/services/docsAlcance.js))
abre en su checklist `slotFacturasLuzPrevioFm()`: el mismo slot `FM_VIVIENDA_HABITUAL` que pide la
vía, pero **opcional** y `optionalAlways` (por si el paso a FM falló: no se le reclama nada a quien
sigue en la vigente). Si el expediente ya pasó, el slot lo pide la propia vía. Desde el 05/12/2026 el
formulario, el WhatsApp de los anexos y el slot dicen «las facturas de la luz (o las del gas, si te
calientas con gas)… todas del mismo suministro»: valen las de un suministro térmico con CUPS, nunca
mezcladas, y no las de gasóleo o propano a granel (ver «La vivienda habitual» en
`criterios-y-operativa-para-pedir-el-fm.md`).

### El CLI `scripts/fm_formularios.mjs` (desde `implementation/backend`)

En seco por defecto (local escribe en PRODUCCIÓN); nada de esto manda un mensaje.

- `cribado [--json f]` — los candidatos, con vigente, FM, prudente y bloqueo. Solo lee. Es el mismo
  `cribado` de `services/viaFmCribado.js` que alimenta la columna «Vía FM» del listado.
- `lista` — el seguimiento.
- `preparar <nº…> | --candidatos [--escribir]` — prepara el enlace con la cifra prudente.
- `enviado <nº> --a "…" [--canal …] [--escribir]` — apunta un envío hecho por fuera.
- `documentos <nº> [--escribir]` — con el sí: qué documentos FM faltan y genera el CIFO FM.
- `prueba <nº> [--front http://192.168.x.x:5191]` — el enlace del MODO PRUEBA (abajo). No escribe.

### El MODO PRUEBA: ver lo que recibiría el cliente sin que le llegue nada (03/12/2026)

Fran, 03/12/2026: «Vamos a hacer una prueba como si yo fuese José Grande y me envías todo lo que
recibiría el cliente… hazlo para que a él no le llegue nada». El enlace normal no sirve para eso:
abrirlo apunta `visto_at`, contestar escribe la respuesta y el historial, abre la subida y, con el sí,
**pasa el expediente a FM** (cambia el número). Así que hay un enlace aparte, [utils/fmPrueba.js](implementation/backend/utils/fmPrueba.js):

- `/fm/:id?token=<hmac>&prueba=<hasta>-<vigente>`. El token es un HMAC de `id`, `hasta` y `vigente` con
  `INTERNAL_API_KEY` (32 hex, comparado en tiempo constante): no se fabrica ni se cambia la cifra sin la clave.
- **Solo vale con `FM_PRUEBA_ENABLED=true`**, que NO está en ningún `.env`: lo pone el arranque
  `fm-prueba-back-3050` de `.claude/launch.json` (backend con `local_sin_envios.cjs`, sin WhatsApp ni
  nada programado), con su frontend en la LAN `fm-prueba-lan-5191` para abrirlo desde el móvil en la
  misma wifi. En producción el enlace contesta «enlace no válido».
- Enseña la obra REAL (nombre, requisitos, cifra del cribado) con una franja «MODO PRUEBA». El GET no
  apunta `visto_at`; el POST devuelve la pantalla como quedaría (el «¡Hecho!», el número FM) **sin
  escribir nada**: ni respuesta, ni historial, ni enlace de subida, ni paso a FM. El botón de subir
  las facturas sale apagado y el de firmar no sale (en la prueba no se firma).
- Los documentos que firmaría (Convenio FM, Anexo A, oferta de mantenimiento) se generan aparte, en
  local y sin guardar, para enseñarlos.

### El envío

El enlace del FORMULARIO se manda por WhatsApp **con el «sí» de Fran para cada envío**, con el borrador
a la vista (la app no lo manda sola: el botón lo pulsa una persona). Sin emojis y sin presentarse. Lo
único que sale solo es la contestación a un «sí» del propio cliente: sus anexos FM, con la bandera
encendida (arriba).
