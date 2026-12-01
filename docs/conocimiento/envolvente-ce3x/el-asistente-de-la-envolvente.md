<!-- conocimiento · área: envolvente-ce3x · las rutas de los enlaces son relativas a la raíz del repo -->

## El ASISTENTE de la envolvente: se dice lo que está mal y se corrige (2026-10-27)

**Lo pidió Fran:** «Con un audio o con texto en lenguaje natural se le describe lo que está mal, y él
corrige la envolvente y vuelve a generar el CEE. Con la LLAVE DE CLAUDE y gastando los menos tokens
posibles.» Los tres ejemplos del encargo, y lo que hace cada uno:

| Se dice | Lo que enseña antes del «Sí» |
|---|---|
| «La ventana V3 no va en la FB1 sino en la FB3, y es de PC» | `V3: FBE1 → FBE3` · `V3 (FBE3): marco Metálico, sin rotura → PVC` |
| «El garaje llega hasta el final de la vivienda» | si le faltan metros por DOS lados, **pregunta** cuál («¿el este, 7 m, o el norte, 5 m?») |
| «Cambia las medidas de mejora: quita la aerotermia y pon el autoconsumo» | `Medidas de mejora (inicial): + Autoconsumo · − Aerotermia` |

**Ventana EMERGENTE** abajo a la derecha (botón «Asistente», portaleada a `body`), en el CRM y en la
app de certificadores (`origen=ext`), solo con el plano traído. Es una conversación: caja de texto,
micrófono y enviar. Hasta el 28/10/2026 era un panel fijo arriba de la columna de la pared y siempre
pedía el «Sí».

### Desde el 28/10/2026: lo claro se HACE, con «Deshacer»

Fran: «que el asistente sea una ventana emergente como el de la app… si le pido algo, que lo ejecute».

**REGLA — lo CLARO se aplica sin «Sí»; lo dudoso espera al «Sí».** Con «Hacerlo directamente»
encendido (por defecto; se guarda por navegador), se aplica en el acto si se cumplen las cuatro
condiciones:

- todo lo propuesto casa con el plano;
- no sale ni un aviso;
- el modelo está seguro;
- no pregunta nada.

Debajo queda «Deshacer», que vuelve EXACTAMENTE a como estaba: el trabajo y los ajustes guardados
antes de aplicar (`antesAsistente` en EnvolventeView), y si movió zonas, vuelve a medir con las de
antes. No se usa la pila de Ctrl+Z, que va con freno: deshacer justo después de aplicar saltaría dos
pasos. Si algo no cuadra, se enseña la lista con «Sí, aplicar», «Sí, y generar el CEE» o «No», como
antes.

**El `.cex` solo se escribe si se PIDE**: «…y genera el CEE», «regenéralo» (`pideGenerar`), o con el
botón. Escribir en Drive no se hace por suponer. Si se deshace después de generar, el `.cex` ya
escrito no vuelve atrás: se dice.

**Ejecutar no gasta tokens.** Lo que cuesta es entender la frase: lo medido el 28/10/2026 es
**0,00016–0,00023 $ por frase** con Haiku, y unos 0,0009 $ la primera de cada 5 minutos (escribe la
caché). A Claude solo viaja la frase de ahora con el resumen del plano, **nunca la conversación
entera**, así que una conversación larga no encarece cada frase.

**Probado contra Claude: no se tocan las instrucciones que fijan su prudencia.** Al reescribir la
regla 2 de las instrucciones diciéndole que la pantalla aplica sola, Haiku se volvió más lanzado: en
«el garaje llega hasta el final», con dos lados posibles, eligió uno sin preguntar. Se volvió al
texto de antes, y la decisión de aplicar o no la toma el NAVEGADOR (las cuatro condiciones de
arriba), no el modelo. Lo único que se añadió es la regla 12: una PREGUNTA sobre el plano («¿cuántas
ventanas tiene FBO1?») se contesta en `entendido`, sin operaciones.

Las medidas se buscan por id, por título o por nombre de calle (`buscaMedida`): Haiku devolvió
«Autoconsumo» en vez de `autoconsumo` y salía «No hay ninguna medida».

**REGLA — el chat dice lo que está haciendo, y «Hecho» solo cuando está hecho.** Fran preguntó
qué hace la aplicación mientras modifica. Aplicar en el plano es instantáneo, pero un cambio de
zona obliga a VOLVER A MEDIR el edificio (20 s–1 min), y hasta el 28/10/2026 el chat ya decía
«Hecho», no avisaba de que estaba midiendo y dejaba mandar otra orden. Ahora:

- `onAplicar` devuelve una promesa que se resuelve al terminar de medir (`finTareaAsistente` en
  EnvolventeView), con `{ medido: false }` si no se ha podido;
- mientras tanto, el chat (y la cabecera y el punto del botón) dicen «Volviendo a medir el
  edificio…» o «Escribiendo el .cex…» (`trabajando`), y no se puede enviar (`ocupado` incluye
  `cargando`);
- si no se ha podido medir, lo dice en ámbar: el plano sigue con las zonas de antes y, si se
  había pedido, el `.cex` no se escribe.

**Con un popup de la ventana delante, el asistente se APARTA** (`oculto`): escribiendo el `.cex`,
«CEE generado», las preguntas antes de generar, el tipo de CE3X o el `.cex` tocado. Está a
z-9400 y ellos a z-70, así que los tapaba, y en el móvil enteros. Vuelve solo, con su
conversación, al cerrarlos.

**En la app de certificadores ya no hay dos botones «Asistente»**: la envolvente montaba además el
asistente capado de preguntas (`Flotantes`), en la misma esquina. Ahí manda el de la envolvente.

Fuentes: [services/asistenteEnvolvente.js](implementation/backend/services/asistenteEnvolvente.js)
(Claude), [logic/asistenteEnvolvente.js](implementation/frontend/src/features/cee-envolvente/logic/asistenteEnvolvente.js)
(resumen, validar y aplicar; puro), [components/AsistenteEnvolvente.jsx](implementation/frontend/src/features/cee-envolvente/components/AsistenteEnvolvente.jsx)
(el panel) y las rutas `POST /api/cee-envolvente/:id/asistente` y `…/asistente/voz`.

### Cómo gasta tan poco: tres pasos y Claude solo en el del medio

1. **El navegador resume el plano** (`resumenCompacto`): una línea por pared con su tipo, rumbo,
   largo, planta y huecos (`V1 ventana 1.20×1.20? Metálico sin RPT/Doble/persiana`, `?` = sin
   confirmar), las zonas con **cuántos metros le faltan a cada lado hasta el borde de su planta** (por
   rumbo, en los ejes del edificio), el catálogo de medidas con `[x]`/`[ ]`/`(no disponible)` y la
   pared seleccionada. Es lo ÚNICO que viaja: ~600 tokens. El trabajo entero son cientos de miles.
2. **Claude devuelve OPERACIONES con esquema** (`output_config.format` = `json_schema`): `mover_hueco`,
   `carpinteria`, `medida_hueco`, `anadir_hueco`, `quitar_hueco`, `cambiar_pared`, `ajustar_zona`,
   `nueva_zona`, `quitar_zona`, `medidas`. Las instrucciones (~5.600 tokens, fijas, con siete ejemplos) van con
   **caché de prompt**. Primero **Haiku 5.5** (sin razonamiento, esfuerzo bajo); **Sonnet 5.5** solo
   si Haiku no da algo legible, si no está seguro y no pregunta, o si nada de lo que propuso casa con
   el plano (el navegador lo reintenta UNA vez con el motivo).
3. **El navegador valida y aplica** (`validarOperaciones`): casa cada nombre con su pared, hueco, zona o
   medida de verdad sobre una COPIA que avanza paso a paso (mover y luego cambiar el marco del mismo
   hueco), y lo escribe en palabras. **Lo que no casa NO se aplica: se dice en ámbar.** Con el «Sí»
   lo aplican `transformarMuros` / `zonasAjustadas` / `medidasCambiadas` con las MISMAS reglas que
   los botones (`mudarHueco`, la carpintería de `ponCarpinteria`, el nombre de `reclasifica`, tocar
   una medida la confirma).

**Medido el 27/10/2026** (`test_asistente_envolvente.mjs --en-vivo` y la ventana de 26RES080_95 en
seco): **0,00015–0,0003 $ por corrección** con la caché caliente (≈ 600 de entrada + 4.273 —hoy 5.563— leídos de
caché + 100–200 de salida, Haiku), **0,0007 $ la primera** de cada 5 minutos (escribe la caché), unos
**6 s**. El audio se transcribe con Gemini (`llamarGemini`, nivel de pago) en **~2 s** y solo viaja
el TEXTO a Claude. Cada petición se apunta en `backend/scratch/asistente-envolvente/consumo.jsonl`
(fuera de git): quién, obra, lo dicho (300 caracteres, para afinar las instrucciones con lo que de
verdad se dicta), modelo, tokens, milisegundos y coste por vuelta.

### Lo que se aprendió del esquema (y costó una tarde)

- **Un solo objeto con 21 campos que admiten `null`** → 400: la API no admite más de **16 uniones**.
- **El mismo objeto con 21 campos OPCIONALES** → la API tardaba **más de 90 s** compilando la
  gramática (y el test se colgaba). Un esquema pequeño, 2,8 s: era el esquema.
- **Lo que funciona: un `anyOf` con UNA forma por operación, todos sus campos obligatorios**, y «no
  cambia» dicho con un valor (`"igual"` o `0`). ~6 s. `limpiarOperaciones` (backend) quita esos
  «no cambia» y deja la forma que valida el navegador.
- Haiku 5.5 acepta `thinking: {type:'disabled'}`; **Sonnet 5.5 lo rechaza** (va con `between_tools`).

### Las decisiones

**REGLA — a Claude solo va el RESUMEN, y lo compone el NAVEGADOR.** Es quien tiene el plano tal y como
se ve (con lo que no se ha guardado todavía) y los nombres que la persona lee en pantalla. El backend
no relee el trabajo ni lo manda.

**REGLA — Claude no edita: PROPONE, y el navegador VALIDA contra el plano de verdad.** Ningún nombre
que no exista llega a aplicarse; la operación que no casa sale como aviso. Lo que no se puede afirmar
no se inventa: el modelo pregunta («¿el este o el norte?») y la respuesta se escribe en la misma caja
(viaja con la pregunta delante).

**REGLA — antes del «Sí» se dice lo que se ROMPE.** Medido en la prueba de 26RES080_95: alargar el
garaje «hasta el final» por el lado equivocado se tragaba FBE1 y FBO2, y al volver a medir sus 9
huecos se quedaban sin pared (la ventana lo avisaba, pero DESPUÉS). Ahora `validarOperaciones`
devuelve `avisos`: las paredes con huecos que quedan dentro o en el borde de la zona nueva. Y si se
dice «FB1» habiendo FBE1 y FBO1 y el modelo elige una sin preguntar, se dice cuál (`paredesAmbiguas`).
Lo que le falta a una zona por debajo de **0,5 m** se le dice 0 (es el trazo): con 0,3 m al oeste,
«hasta el final» se preguntaba por un lado que no existe.

**REGLA — aplicar y generar van por ESTADO, no en el mismo clic.** `volverAMedir` y `generarCex` leen
el plano de SU pintado: llamadas justo después de `setMuros` medirían y escribirían el plano de antes.
`aplicarAsistente` aplica los muros (un solo paso de deshacer, `plano.aplicaAsistente`) y las medidas
(por SU fase, que puede no ser la que se previsualiza), y deja en `tareaAsistente` lo que queda: un
efecto vuelve a medir con las zonas nuevas y, en el pintado siguiente —ya con la geometría nueva—,
pide generar (`pedirGenerar`, con su popup si falta algo).

**REGLA — las zonas se cambian como RECTÁNGULO en los ejes del edificio, y los m² los pone el motor.**
`ajustar_zona` alarga la caja de la zona por un lado (hasta el borde o tantos metros) y `nueva_zona`
pega una franja a un lado de la planta; se guardan en el MUNDO como las de siempre y el motor las
interseca con la huella al volver a medir. Una zona que no era un rectángulo se rehace como su caja,
y se dice.

**Guardianes** (los de las demás rutas de la ventana): `internoOExtSuyo` + `staffSiOportunidad`, y al
certificador externo los topes del apartado «Los topes y de qué habla» (desde el 30/11/2026;
`limiteExt('asistente')` queda solo como freno de ráfaga en memoria, 120/80 por hora). El audio: multer en memoria, 8 MB, solo `audio/*`. El navegador dicta con la Web Speech API
(Chrome, Edge, Safari); donde no la hay, graba (MediaRecorder: `audio/webm;codecs=opus`, que Gemini
lee) y transcribe el servidor.

### Las instrucciones y los EJEMPLOS, afinados con lo que falló (27/10/2026, tarde)

Fran: «si se te ocurren prompts mejores, añádelos». Lo que se vio en las pruebas y lo que se cambió:

- **Pedía confirmación de lo claro** («¿Confirmas FBE1 con marco PVC?»). REGLA nueva: la pantalla ya
  enseña el cambio y la persona lo acepta con el «Sí»; se pregunta SOLO si hay dos opciones reales o
  falta un dato que cambia el resultado.
- **Plurales**: «las ventanas de FBE1 son de PVC» = una operación por ventana (las puertas no); «hay
  otra igual» = añadir con sus medidas.
- **Cómo se dicta**: centímetros («ciento veinte por ciento diez» = 1,20 × 1,10), «pe uno» = P1, «PCE»
  = PVC, «bajo emisivo»; qué es cada pared dicho como se dice en obra («da a la cochera» = partición,
  «es una valla» = apartarla) — la cochera sin calefacción va FUERA, como en los CEE de la casa.
- **Medidas por su nombre de calle**: «placas», «paneles», «fotovoltaica» = autoconsumo; «bomba de
  calor» = aerotermia.
- **La respuesta a una pregunta viaja con LO QUE SE PIDIÓ**: antes iba solo la pregunta y «el este»
  suelto no decía de qué. Ahora: `LO QUE PIDIÓ / TU PREGUNTA / SU RESPUESTA`, y «sí» = lo propuesto.
- **Siete ejemplos** de frase → operaciones al final de las instrucciones. Suben la parte fija de
  4.273 a 5.563 tokens, pero van en caché: la corrección sigue costando ~0,00017 $ (la primera de cada
  5 min, 0,0008 $). Medido con `--en-vivo`: **9 de 9 frases bien**, incluida la respuesta a una pregunta.

**En el panel, EJEMPLOS PULSABLES con los nombres del plano** (`ejemplosPara`): con la caja vacía salen
hasta cuatro frases («Las ventanas de FBO2 son de PVC con persiana», «FBO2 da al vecino: es
medianera», «El garaje llega hasta el fondo de la casa», «Pon también la medida de autoconsumo…»);
hablan de la pared abierta si la hay. Se pulsan, se retocan y «Ver». Es la respuesta a «muchas no las
sé ni utilizar»: enseñan qué se le puede decir sin leer nada.

**REGLA — lo que NO CABE se dice antes del «Sí».** Probando los ejemplos, el asistente metió una
ventana de 1,20 m en FBO1, que mide 0,16 m, sin avisar. Al añadir, mover o ensanchar un hueco, si los
anchos de la pared suman más que su largo sale «FBO1 mide 0,16 m y sus huecos sumarían 1,20 m: no
caben» (no se impide: el largo puede estar mal), y el ejemplo de «falta una ventana» no se ofrece en
paredes de menos de 2 m.

### Desde el 30/10/2026: el fallo del generar, y «déjalo listo para firmar»

Si el motor no escribe el `.cex`, el asistente se abre solo con lo que lo para (las fachadas sin
rumbo, con sus dos lados en botones) y retoma lo que se hacía; y el equipo puede pedirle «déjalo listo
para firmar». Ver «Cuando el `.cex` no sale, el asistente dice qué lo para y lo arregla»
([el-asistente-arregla-lo-que-para-el-generar.md](docs/conocimiento/envolvente-ce3x/el-asistente-arregla-lo-que-para-el-generar.md)).

### Desde el 30/11/2026: nombres de persona, el recuento y lo que cambia se VE

Para la vista sencilla (ver
[la-vista-sencilla-para-retocar.md](docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md)),
donde las paredes se llaman «Fachada norte», «Medianera este»… y no FBN2:

- **Un solo estado, dos caras.** Todo lo del asistente vive en `logic/useAsistenteEnvolvente.js`; la
  ventana emergente de la vista completa y la barra de la sencilla solo lo pintan. La emergente se
  ve igual que antes.
- **El resumen lleva el nombre de persona junto al código**: `FBE1 «Fachada norte» FACHADA N 12.00m
  P0 entrada: …` (solo si es distinto del código; `entrada` = la pared de la puerta de entrada). Las
  instrucciones solo ganan dos frases (qué es eso y que en las operaciones va SIEMPRE el código),
  una regla 14 y un ejemplo; las reglas de prudencia 1-13 no se tocan.
- **El navegador también entiende los nombres** (`paredesDichas`, dentro de `buscaPared`): el
  nombre de persona tal cual («la fachada norte», «la medianera este»; «… 1» = la que no lleva
  número), «esta pared» / «aquí» = la elegida, «la fachada de la calle / de la entrada / principal»
  = la de la entrada, y «la pared del garaje / cochera / local» = la que da a un local. Si el mismo
  nombre está en dos plantas, manda la planta que se ve. **REGLA — si casan dos, se PREGUNTA con las
  dos como botones; no se elige a ciegas** (`dudasDeParedes`, `opcionesDePregunta`).
- **REGLA — un RECUENTO deja ESE número.** «La fachada este tiene dos ventanas» añade las que faltan
  (medidas por confirmar); si ya tiene ese número, lo dice; si tiene DE MÁS, no quita ninguna:
  pregunta cuál, nombrándolas. Medido con Haiku el 30/11/2026: las tres frases de prueba bien,
  ~0,0002 $ cada una.
- **Los pasos se dicen como una persona** (`textoPersona`: «Ventana 11 nueva en Fachada este: 1,30 ×
  1,30 m»), en UNA línea con coma decimal y los códigos que ya no se dicen en pequeño al final
  (`codigosQueSeFueron`: «V11 · FBE1»), y cada paso lleva a su pared al pulsarlo (`paredDePaso`).
- **REGLA — lo que CONTESTA Claude se PINTA con nombres de persona, pero viaja con códigos.** En la
  barra de la sencilla, el «entendido», los avisos, la pregunta y sus opciones pasan por
  `textoConNombres` ([nombresHumanos.js](implementation/frontend/src/features/cee-envolvente/logic/nombresHumanos.js),
  con `diccionarioNombres` del plano de ese momento): «La FBE1 tiene…» → «La fachada este tiene…»,
  «el V3» → «la ventana 3»; palabras enteras, mayúscula al abrir frase, y un hueco que no está en el
  plano se deja como venga. Es SOLO pintura: el historial que vuelve a Claude, las respuestas y la
  emergente de la vista completa siguen con códigos (el nombre escrito por una persona, tal cual).
- **REGLA — lo que cambia el asistente se VE.** Al aplicar, las paredes y los huecos tocados
  (`tocadoPorPasos`) se resaltan 12 s en el plano —un halo fino del color de la marca sobre la pared
  y un trazo sobre el tramo de cada hueco, que se apaga solo (`.halo-cambio` en `index.css`, sin
  animación con «reducir movimiento»); prop `resaltar` de `PlanoPlanta`— y en el 3D la pared se
  tiñe del mismo color mientras dura (`Edificio3D`, `resaltar`). Si están en otra planta, la vista
  va a ella. Deshacer quita el resalte.
- De paso: el botón de enviar de la emergente pasaba el EVENTO del clic como texto (`onClick={preguntar}`,
  el mismo fallo que la regla 61); ahora va envuelto y el hook ignora lo que no sea texto.

### Los topes y de qué habla (2026-11-30)

Fran, con la vista sencilla ya vista: «Se hace con créditos míos de mi API; de alguna manera limitar
el consumo para que el cliente no se vuelva loco haciendo peticiones, y que las propuestas sean algo
relacionado con el edificio, y si algo no lo sabe, pues que no conteste.»

**REGLA — los topes del certificador de la app se cuentan en la BD, no en memoria.** Hasta hoy eran
`limiteExt` (60/h y 40 audios/h, en memoria: un reinicio o un despliegue los ponía a cero). Ahora
([services/asistenteEnvolventeTopes.js](implementation/backend/services/asistenteEnvolventeTopes.js)),
al certificador de la app (`origen=ext`):

| Tope | Por defecto | Variable |
|---|---|---|
| Peticiones de texto por cuenta y día (Madrid) | 150 | `ASISTENTE_ENV_MAX_DIA` |
| Audios por cuenta y día | 60 | `ASISTENTE_ENV_MAX_VOZ_DIA` |
| Peticiones / audios por cuenta y hora | 60 / 40 | `ASISTENTE_ENV_MAX_HORA` / `_MAX_VOZ_HORA` |
| Gasto GLOBAL del mes (llave de Claude) | 15 $ | `ASISTENTE_ENV_TOPE_USD_MES` |
| Largo de una frase | 600 caracteres | `ASISTENTE_ENV_MAX_CHARS` |
| Audio | 8 MB (413 con su frase) | — |

- **Dónde**: en `certapp_asistente_uso`, la tabla del cupo del asistente capado de la app, con el
  modelo prefijado (`envolvente:claude-haiku-5-5`, `envolvente-voz:<gemini>`). No hizo falta tabla
  nueva; el capado aparta esas filas de SU cupo (`not like 'envolvente%'`, en los dos sitios). Las del
  equipo interno se apuntan también, con `cuenta_id` null: son parte de la factura del mes.
- **La plaza se RESERVA antes de llamar** (como en el capado): en memoria mientras la fila no está en
  la BD, sumada a lo de la BD; se devuelve si Claude no llega a contestar. Si el apunte falla, la
  reserva se queda y hoy sigue contando.
- **El mes**: al externo, pasado el tope, 503 «El asistente no está disponible por hoy. Puedes seguir
  corrigiendo el plano con los botones». Al equipo interno NO se le corta: queda en el log (una vez
  por hora). El gasto se relee cada minuto y suma lo que se va apuntando.
- **BD caída** (regla 38): al externo 503 `CUPO_NO_DISPONIBLE`, nunca un contador a cero; al equipo,
  sigue.
- **Antes de gastar** (servidor y navegador, la MISMA regla): una frase vacía, sin una sola letra o de
  más de 600 caracteres no sale; lo que compone la ventana (respuesta a una pregunta, motivo de un
  fallo del motor) admite 2.000. No hay clasificador por palabras: lo ajeno lo decide Claude.
- **Lo ve el certificador**: la respuesta lleva `cupo` (`restantes`, `max_dia`, `audios_restantes`…);
  la barra dice «Te quedan 12 peticiones hoy» solo desde 20 (`textoCupo`), y agotado, una línea ámbar
  sobre la caja con lo que puede hacer y cuándo vuelve (la de la hora, «hacia las 17:40»; se levanta
  sola). El botón de enviar se apaga; una orden sola («genéralo») sí se hace, no pasa por Claude. Al
  equipo interno no se le enseña contador (el servidor no lo manda).

**REGLA — solo de ESTE edificio, y lo que no está en el resumen no se inventa.** Regla 15 de las
instrucciones (las 1-14, intactas: reescribirlas volvió «lanzado» al modelo) y un ejemplo: lo que no es
de este edificio (charla, el tiempo, normativa en general, precios, otros edificios, programar, redactar
correos) se contesta con la frase fija `FRASE_FUERA` —«Solo puedo ayudarte con este edificio: sus
paredes, ventanas, zonas y medidas de mejora.»—, y el servidor se asegura de que con ella no viaje
ninguna operación ni pregunta (`fuera_de_tema`). Lo que es del edificio pero no está en el resumen
(«¿de qué año es la caldera?») dice que no lo sabe y dónde se mira. Va con `seguro: true` para no
pasar a Sonnet (sería pagar dos veces por un «no»). Las instrucciones pasan de 5.563 a ~7.200 tokens
en caché: la frase sigue costando ~0,0002 $.

Medido con `--en-vivo` el 30/11/2026: **16 de 16 frases bien**, las de siempre y las cuatro nuevas
(«¿qué tiempo hace en Madrid?», «escríbeme un correo para el cliente», «¿cuánto cuesta una
aerotermia?» → la frase fija, sin operaciones; «¿de qué año es la caldera?» → «No lo sé: el año de la
caldera no está en el plano; se mira en la placa del equipo»). Total de la pasada: 0,0039 $.

**Para Fran**: `node scripts/consumo_asistente_envolvente.js [--mes 2026-11] [--bd]` desde
`implementation/backend` (solo lectura): por día, por quién, coste del mes contra el tope, lo que se
rechazó antes de Claude (con el motivo) y lo contestado como «no es de este edificio». El detalle
(`scratch/asistente-envolvente/consumo.jsonl`, y los de `asistente-app` y `asistente-instalador`) **va
montado del HOST** desde el 30/11/2026 (`docker-compose.yml`, servicio `backend`: `./implementation/
backend/scratch/asistente-*` → `/app/scratch/asistente-*`): antes vivía dentro del contenedor y se
perdía en cada despliegue. En el VPS el script se corre igual, desde `/opt/brokergy/implementation/
backend`, y lee el fichero tal cual (`scratch/` va en `.gitignore` y en `.dockerignore`: ni git ni la
imagen lo tocan). Los TOPES no dependen de esto: se cuentan en la BD (`--bd`).

Tras tocarlo: `node implementation/backend/scripts/test_topes_asistente_envolvente.mjs` (sin red ni BD).

### Lo que NO hace todavía

- Quitar un CUERPO entero de Catastro, delimitar el adosado o partir la cubierta (siguen con sus botones).
- La U de una pared se puede decir, pero no está en el esquema que ve Claude (la valida el navegador si
  llega); tampoco el % de marco ni «- CAMBIA» de un hueco.
- Lucernarios y cubierta de reforma.
- Varias plantas con el mismo garaje: cada zona es de UNA planta.

Tras tocarlo: `node implementation/backend/scripts/test_asistente_envolvente.mjs`,
`test_nombres_en_frases.mjs` y `test_topes_asistente_envolvente.mjs` (sin red) y, con la
llave, `node -r dotenv/config scripts/test_asistente_envolvente.mjs --en-vivo` desde
`implementation/backend` (~0,003 $; sin `-r dotenv/config` no lee la llave del `.env` y todo sale ✗).
