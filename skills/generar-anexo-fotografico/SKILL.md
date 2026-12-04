---
name: generar-anexo-fotografico
description: >-
  Genera el ANEXO FOTOGRÁFICO (reportaje fotográfico de las actuaciones) de un expediente CAE de
  BROKERGY y lo deja listo para firma. Úsalo cuando el usuario pida "genera/crea/prepara el anexo
  fotográfico del expediente NNN", "monta el reportaje fotográfico", o "deja las fotos del anexo listas
  para firmar". La skill resuelve la tipología (RES060/RES080/RES093), cruza cada actuación contra la
  factura (o el presupuesto si aún no hay factura) para saber qué fotos corresponden de verdad, clasifica
  y renombra al slot correcto las fotos sueltas de "2. FOTOS Y VIDEOS" que estén justificadas, registra
  como incidencia LEVE cualquier anomalía (falta foto obligatoria, fotos sin respaldo en factura, o
  factura sin fotos), y genera el PDF en "6. ANEXOS CAE" enlazado en el expediente. NO rellena datos del
  expediente (eso es rellenar-expediente) ni audita (eso es auditar-expediente).
---

# Generar Anexo Fotográfico (reportaje de actuaciones)

Objetivo: dejar el **Anexo Fotográfico** del expediente generado en Drive ("6. ANEXOS CAE") y enlazado
en la app, **listo para revisar y firmar**, a partir de las fotos de la reforma.

El documento agrupa las fotos por **ACTUACIÓN** (sustitución de caldera por aerotermia, sustitución de
ventanas, aislamiento de cubierta/fachada…), y dentro de cada una por **fase ANTES / DESPUÉS**. Por eso
lo único que de verdad importa es que cada foto acabe en su **slot** correcto dentro de
`12. DOCUMENTOS PARA CEE`. La maquetación (portada, índice, rejillas, pies) la hace el backend.

**Principio rector:** el anexo NO es solo un álbum de fotos — es un documento que se presenta al
ministerio. Por eso **cada actuación fotografiada debe poder justificarse con la factura** (o, si aún no
hay factura, con el presupuesto). Si hay fotos de algo que la factura no respalda, o al revés — factura
que respalda algo sin fotos —, eso es una anomalía y hay que dejarlo **registrado como incidencia**, no
resuelto por intuición.

**Las dos reglas que más se incumplen — léelas antes de tocar nada:**

1. **NUNCA rellenes un slot vacío con una foto que ya está usada en otro slot.** Un slot vacío se
   declara como incidencia; no se tapa con un duplicado. Si la misma imagen aparece en dos slots, el
   PDF sale con esa foto REPETIDA en dos apartados y el verificador lo lee como relleno.
   *Fallo real (26RES060_138, 07/08/2026): FOTO_ACS_ANTES estaba vacío y se copiaron ahí las dos fotos
   de FOTO_CALDERA_ANTES "porque el ACS lo daba la misma caldera". El anexo salió con 17 fotos de las
   que 2 eran repetidas. Lo correcto era dejar el slot vacío y anotarlo.*

2. **El nombre del fichero NO es la verdad: abre cada foto y mira qué muestra.** Quien las sube
   confunde sistemáticamente hidrokit / unidad exterior / termo de ACS, y mete fotos del ANTES en
   slots del DESPUÉS. Esto vale también — sobre todo — para las que ya figuran en `presentes`.
   *Fallo real (26RES060_138): de 12 fotos con nombre de slot, 6 estaban mal — el hidrokit puesto como
   unidad exterior, la placa del hidrokit como placa de la exterior, el termo Ariston como unidad
   interior, y la caldera aún montada como FOTO_CALDERA_DESMONTADA_4.*

## Herramientas
- **MCP de BROKERGY** (canal con la app): `estado_anexo_fotografico` (lectura: qué slots espera el
  expediente y cuáles ya tienen foto), `generar_anexo_fotografico` (genera el PDF y lo enlaza), y
  `registrar_incidencia(numero, texto, severidad?, procedencia?)` para dejar constancia de cualquier cosa
  rara. Es el camino preferente porque no necesita ninguna clave.
- **MCP de Supabase** (`execute_sql`, project_id `okfeopwetlxdffrsbfqw`): para resolver la **tipología**
  del expediente (`oportunidades.ficha`) y leer `documentacion.facturas` (conceptos ya extraídos por
  `rellenar-expediente`, si se ha ejecutado antes).
- **MCP de Google Drive**: `search_files`, `get_file_metadata`, `read_file_content` /
  `download_file_content`, `copy_file`, `create_file`. ⚠️ **Drive solo COPIA y CREA: no mueve ni borra.**
- **Bridge al ordenador del usuario** (`device_list_dir`, `device_stage_files`, `device_bash`): es la vía
  BUENA para reordenar fotos, porque la carpeta del expediente está sincronizada en local
  (`…\05. PRODUCCIÓN\01. BROKERGY-APP EXPEDIENTES\<estado>\<nº expte>\12. DOCUMENTOS PARA CEE`) y ahí
  `mv` SÍ renombra — el mismo fichero, conservando su `driveId`, sin crear duplicados en Drive.
  `device_bash` no puede borrar: lo que sobre se mueve a una subcarpeta `_DESCARTADAS`.
  Tras renombrar, **espera ~90 s** a que Drive sincronice antes de releer o generar.

## Entrada
El usuario indica el expediente por `numero_expediente` (ej. `26RES080_58`). Si no lo da, pídelo en una
línea.

---

## Procedimiento

### 0. Resolver tipología y base económica de justificación

**0.1 Tipología.** Consulta:
```sql
select e.id exp_id, e.numero_expediente, o.ficha, e.documentacion->'facturas' as facturas,
       e.datos_calculo, o.datos_calculo as op_datos_calculo
from expedientes e join oportunidades o on o.id = e.oportunidad_id
where e.numero_expediente = :num;
```
- `RES060` = **solo aerotermia** (sustitución del generador). No hay envolvente que justificar: la
  aerotermia ES la actuación, siempre.
- `RES080` = **envolvente + instalaciones térmicas**. Puede incluir aerotermia, ventanas, cubierta,
  fachada, suelo, placas solares — pero solo las que la factura/presupuesto realmente recoja.
- `RES093` (hibridación) = trátalo como aerotermia (mismas reglas que RES060) salvo que detectes en el
  CIFO/factura que hay además una actuación de envolvente; si tienes dudas sobre si la caldera coexiste o
  se retira, no lo asumas — repórtalo como algo a revisar en vez de decidirlo tú.

**0.2 Base de justificación (factura, o presupuesto si aún no hay factura).**
- Primero mira `documentacion.facturas` (columna JSONB ya leída en la query anterior). Si tiene entradas
  con `concepto`, esa es tu fuente: únelas en un solo texto y razona semánticamente sobre qué actuaciones
  cubren (no hace falta match literal de palabra — "sustitución de generador de calor por bomba
  aerotérmica Toshiba Estia" SÍ justifica aerotermia).
- Si `documentacion.facturas` está vacío o sin conceptos útiles, busca el presupuesto: subcarpeta
  `0. PRESUPUESTO` en Drive, léelo con `read_file_content` y razona igual sobre sus líneas.
- **Si NINGUNA de las dos existe o es legible** (expediente muy inicial, sin factura ni presupuesto
  aportado): **para aquí**. No clasifiques fotos ni generes el anexo — sin una base económica no hay
  forma de justificar qué actuación corresponde a qué foto. Registra una incidencia LEVE
  (`registrar_incidencia`) con texto tipo *"No se encontró factura ni presupuesto legible; no se puede
  generar el Anexo Fotográfico hasta que se aporte uno de los dos."* e informa al usuario. Fin del
  procedimiento.

Guarda mentalmente, para cada actuación posible (aerotermia/caldera, ACS, ventanas, cubierta, fachada,
suelo, placas solares), si la factura/presupuesto la **justifica** o no. Esto gobierna todo lo que sigue.

### 1. Leer el estado del anexo

⚠️ **Antes de llamar, comprueba que los equipos están rellenos en `expedientes.instalacion`.** La lista
de slots es DINÁMICA: con la caldera antigua sin `marca`/`modelo`, `FOTO_CALDERA_ANTES` y
`FOTO_PLACA_CALDERA_ANTES` **no aparecen** ni en `slots` ni en `faltan`, y darías por bueno un anexo sin
las fotos que acreditan qué se sustituyó. Si faltan esos datos, rellénalos primero (o invoca
`rellenar-expediente`) y **vuelve a consultar** el estado.

Llama a `estado_anexo_fotografico(numero)`. Te devuelve:
- `drive_folder_id` — la carpeta del expediente en Drive.
- `slots[]` — los slots de foto que ESTE expediente espera, cada uno con `key`, `label`, `fase`
  (`ANTES`/`DESPUES`), `multiple` (si admite varias) y `actuacion`. **Esta es tu lista de destinos
  válidos**: solo estos nombres de slot cuentan para el anexo.
- `presentes[]` — slots que YA tienen foto en `12. DOCUMENTOS PARA CEE` (con `count`).
- `faltan[]` — slots sin ninguna foto todavía.
- `anexo_link_actual` — si ya había un anexo generado (se regenerará/actualizará).

Cruza `slots[]`/`presentes[]` con lo que decidiste en el paso 0: si algún slot **presente** pertenece a
una actuación que la factura/presupuesto **no** justifica, márcalo para excluir del anexo (ver paso 3).

### 1-bis. AUDITAR LO QUE YA ESTÁ (paso obligatorio, no lo saltes)

`presentes` NO significa "correcto": significa "hay un fichero con ese nombre". Antes de seguir, revisa
**todas** las fotos ya colocadas:

1. **Stagea y mira cada una.** `device_stage_files` con las rutas locales, redúcelas a ~1400 px con PIL
   (`im.thumbnail((1400,1400))`) y ábrelas con `Read`, varias en paralelo. Compara lo que ves con el
   `label` del slot. Señales típicas de error:
   - **hidrokit / unidad interior colocado como unidad exterior** — la exterior está en fachada, patio o
     cubierta, con ventilador y rejilla; el hidrokit es una caja mural blanca dentro de la vivienda.
   - **termo de ACS colocado como unidad interior** — cilindro alto de plástico, marca Ariston/Thermor/
     Aeromax; va en `FOTO_ACS_DEPOSITO`, y su placa en `FOTO_UNIDAD_INTERIOR_PLACA`.
   - **caldera aún montada en `FOTO_CALDERA_DESMONTADA`** — ese slot es el hueco VACÍO tras retirarla
     (o la caldera ya desconectada, o el EQUIPO NUEVO puesto en su mismo sitio: esa foto vale aquí aunque
     también esté en su apartado — Fran, 27/10/2026); la caldera en su sitio es `FOTO_CALDERA_ANTES`.
   - **placa del equipo equivocado** — la placa manda para el modelo y el nº de serie, así que una placa
     mal rotulada arrastra un error de SCOP al CIFO.
   - **otros aparatos junto a la unidad exterior** (splits, otras unidades exteriores) — el verificador
     pregunta por ellos si el CEE no tiene refrigeración (LOTE-2026-015, 26RES060_157). Se pide una foto
     encuadrada solo con la bomba de calor; si no puede ser, comentario de a qué dan servicio.
   - **un «hueco» que no se reconoce** en `FOTO_CALDERA_DESMONTADA` — tiene que verse que es el MISMO
     sitio que el de la caldera del antes y que ya no está (LOTE-2026-015, nº1 en tres expedientes).
   Criterio, casos y cómo se piden: [comun/fotos-unidad-exterior-y-caldera-desmontada.md](comun/fotos-unidad-exterior-y-caldera-desmontada.md).
2. **Caza duplicados.** `md5sum FOTO_*.jpg | sort` por `device_bash`: dos hashes iguales son la misma
   foto subida dos veces. Compararlos por tamaño en bytes también vale como criba rápida.
3. **Corrige por `device_bash`**: renombra al slot correcto usando nombres temporales `T_*.jpg` en una
   primera pasada para evitar colisiones, y mueve los duplicados a `_DESCARTADAS`. Renumera cada slot
   desde `_1` sin huecos.
4. **Deja la app coherente**: reescribe `oportunidades.datos_calculo.reforma_uploads` con los nombres y
   `driveId` reales (relee la carpeta con `search_files` tras la sincronización) y vacía
   `documentacion.anexo_excluidas` de lo que ya no exista. Si no, la app enseña una cosa y el PDF otra.
5. **Registra una incidencia LEVE** con el detalle foto a foto de lo que estaba mal.

Si `faltan` está vacío, todo lo presente está justificado y la auditoría no encontró nada → salta al
paso 4 y luego al 5. Si faltan slots de actuaciones justificadas, sigue al paso 2.

### 2. Localizar las fotos candidatas en Drive
Bajo `drive_folder_id`, lista las subcarpetas con `search_files`
(`'<drive_folder_id>' in parents and mimeType='application/vnd.google-apps.folder'`) y quédate con:
- **`12. DOCUMENTOS PARA CEE`** — destino final; aquí ya pueden estar las fotos buenas y renombradas.
- **`2. FOTOS Y VIDEOS`** — fuente de las fotos sueltas del instalador/cliente. Suele tener subcarpetas
  **`ANTES`** y **`DESPUES`**: si existen, **el nombre de la subcarpeta ya te da la fase** (úsalo como
  señal fuerte). Si no están separadas, las fotos vienen mezcladas y tendrás que clasificarlas tú.

Lista los ficheros de imagen de cada carpeta (`search_files parentId=...`, quédate con jpg/jpeg/png/
webp/heic). Ignora vídeos (`.mp4`, `.mov`) para el anexo.

### 3. Clasificar y renombrar (el núcleo de la skill)

**Filtro previo (justificación económica):** antes de clasificar nada, agrupa las fotos candidatas por
qué actuación parecen mostrar (a ojo: caldera vieja, unidad de aerotermia, ventanas, termo/ACS…). Para
cada grupo:
- Si la actuación **está justificada** (paso 0.2) → sigue clasificando ese grupo normalmente.
- Si la actuación **NO está justificada** por factura/presupuesto → **no la copies a ningún slot ni la
  incluyas en el anexo**, aunque las fotos existan y estén claras. Anótala para la incidencia del paso 4
  (ej.: "hay fotos de ventanas nuevas pero la factura no incluye ninguna partida de carpintería/ventanas
  — revisar si falta facturar o si no debían fotografiarse").
- **Caso ACS explícito** (lo pidió el usuario, aunque ya se cubre por la regla general): si encuentras
  fotos de ACS (termo antiguo, depósito nuevo) pero ni la factura/presupuesto ni los datos del expediente
  mencionan una actuación de ACS, **no las metas** en el anexo. Anótalo igual que el resto.

Para cada slot en `faltan` **cuya actuación SÍ está justificada** (y solo esos: **no dupliques** lo que
ya está en `presentes`), busca entre las candidatas ya filtradas la(s) foto(s) que le correspondan. **Mira
la imagen** (`read_file_content` / `download_file_content`) cuando el nombre no lo deje claro.

**ANTES (situación inicial) vs DESPUÉS (actuación ejecutada):**
- **ANTES** = lo viejo que se retira: caldera antigua (de gasóleo/gas, chapa esmaltada, quemador,
  cuadros analógicos), su **placa** de características, depósito de gasóleo, sistema de ACS antiguo
  (termo), ventanas viejas a sustituir, fachada/cubierta antes de aislar.
- **DESPUÉS** = lo nuevo instalado: **unidad exterior** de aerotermia (equipo moderno en fachada/patio,
  marcas Daikin/Toshiba/Mitsubishi/…), su **placa**, unidad interior/hidrokit, depósito de ACS nuevo,
  hueco vacío donde estaba la caldera desmontada, ventanas nuevas ya puestas, fachada/cubierta terminada.
- Señales de apoyo: la subcarpeta `ANTES`/`DESPUES`; la fecha de la foto (`get_file_metadata`) — las de
  después suelen ser posteriores; el propio nombre del fichero.

**Slot correcto dentro de la fase** (usa las `key` que te dio `estado_anexo_fotografico`; las más
habituales):
- `FOTO_CALDERA_ANTES` = foto general de la caldera/generador antiguo **INSTALADO en su sala**:
  clara, no demasiado cerca, la caldera entera y su emplazamiento (el cuarto, tuberías, salida de
  humos). Un primer plano del frontal no vale (regla 162): si es lo único que hay, incidencia y se pide.
- `FOTO_PLACA_CALDERA_ANTES` = primer plano de la **placa/etiqueta** de la caldera (marca, modelo,
  potencia, nº de serie). Distínguela de la foto general: la placa es un plano cercano de la etiqueta.
- `FOTO_ACS_ANTES` = sistema de agua caliente anterior (termo eléctrico o conexión de ACS). Solo si ACS
  está justificado (ver filtro previo).
- `FOTO_UNIDAD_EXTERIOR` = unidad exterior nueva instalada, **sola en la foto** (sin splits al lado).
- `FOTO_UNIDAD_EXTERIOR_PLACA` = placa/etiqueta de la unidad exterior.
- `FOTO_UNIDAD_INTERIOR` / `FOTO_UNIDAD_INTERIOR_PLACA` = unidad interior/hidrokit y su placa. En un
  **monobloc** no hay unidad interior: la app no pide este apartado y no se rellena con otra cosa.
- `FOTO_ACS_DEPOSITO` = depósito de ACS nuevo: el **interacumulador** con sus tuberías a la bomba de
  calor, o el **aerotermo** de ACS si es independiente. Solo si ACS está justificado o la obra es FM
  (`…FM_`).
- `FOTO_INERCIA_DEPOSITO` / `FOTO_INERCIA_PLACA` = el **depósito de INERCIA** de la calefacción y su
  placa (opcional). Se distingue del de ACS por sus tuberías: el de inercia va solo entre la bomba y
  los emisores, sin agua fría de red ni salida a los grifos. **Nunca** en `FOTO_ACS_DEPOSITO`. Ante la
  duda, fuera y «revisar».
- `FOTO_CALDERA_DESCONEXION` = la caldera que **se queda** (FM o hibridación) con la llave o el
  interruptor que la desconecta a mano. No es `FOTO_CALDERA_DESMONTADA`: esa es la que se retira.
- `FOTO_CALDERA_DESMONTADA` = hueco/estado tras retirar la caldera antigua: el mismo sitio que en
  `FOTO_CALDERA_ANTES`, reconocible, o el equipo nuevo en su lugar, o la caldera ya desmontada con su
  placa (mismo nº de fabricación). **Siempre con comentario del apartado**
  (`anexo_comentarios.FOTO_CALDERA_DESMONTADA`, por `merge_expediente_doc_json`). Dice qué se ve y con
  qué foto del antes se compara, por su número: la numeración empieza en cada fase. Sin ese comentario
  el anexo no está listo.
- `FOTO_VENTANAS_ANTES` / `FOTO_VENTANAS_DESPUES` = ventanas a sustituir / ventanas nuevas. Solo si la
  factura/presupuesto incluye partida de ventanas/carpintería.
- `FOTO_CUBIERTA_ANTES/DESPUES`, `FOTO_FACHADA_ANTES/DESPUES`, `FOTO_SUELO_ANTES`, `FOTO_PLACAS_SOLARES`
  según lo que devuelva `slots[]` — cada uno solo si su actuación está justificada.

**Vía FM (`…FM_`)**: las fotos son condición de la ficha (punto 7). Qué fotos van con cada
configuración (monobloc, bibloc, interacumulador, aerotermo aparte, caldera que se queda) y qué
gravedad tiene que falten: [comun/via-fm.md](comun/via-fm.md) §4 y §7. Lo que falte se registra
con esa gravedad, no como LEVE por defecto.

**Regla de oro:** ante la duda de fase o de slot, **no adivines**: deja esa foto fuera y anótala como
"revisar". Etiquetar mal una foto corrompe un documento que se firma y se presenta al ministerio; es
peor que dejar el slot vacío.

**Regla de unicidad (dura):** cada imagen entra en el anexo **una sola vez**. Un fichero no puede
copiarse a dos slots ni existir dos veces con nombres distintos. Antes de generar, comprueba con
`md5sum FOTO_*.jpg | sort` que no hay dos hashes iguales; si los hay, el anexo saldrá con fotos
repetidas. **Un slot vacío no se rellena nunca con una foto de otro slot**: se deja vacío y se anota.

**Caso "el ACS lo daba la misma caldera" (frecuentísimo en RES060).** Cuando el generador antiguo
producía calefacción Y ACS (caldera mixta de gas/gasóleo, sin termo aparte), `FOTO_ACS_ANTES` es **N/A**:
su foto ya está en `FOTO_CALDERA_ANTES`. NO la dupliques. Deja el slot vacío, registra incidencia LEVE
explicando que el ACS anterior lo daba el mismo generador, y recuerda que eso debe constar en el CIFO.
El mismo criterio vale al revés: si el ACS lo da un termo/aerotermo independiente, `FOTO_ACS_ANTES` y
`FOTO_ACS_DEPOSITO` son suyos y no se mezclan con los de la aerotermia de calefacción.

**Nombrado al copiar a `12. DOCUMENTOS PARA CEE`:**
- Slot de una sola foto (`multiple=false`): `FOTO_<SLOT>.<ext>` (ej. `FOTO_PLACA_CALDERA_ANTES.jpg`).
- Slot con varias (`multiple=true`): `FOTO_<SLOT>_1.<ext>`, `FOTO_<SLOT>_2.<ext>`… continuando la
  numeración si ya había alguna en `presentes` (no reutilices un índice existente).
- Copia con `copy_file(fileId, parentId=<id de "12. DOCUMENTOS PARA CEE">, name="<nombre_slot>.<ext>")`.
  Si tu `copy_file` no permite renombrar, descarga la foto y créala con `create_file` con ese nombre en
  esa carpeta. Mantén la extensión original.
- El fichero copiado hereda la compartición de la carpeta → el proxy de miniaturas y el anexo lo verán.

Ve marcando qué has colocado. Cuando termines, **relee** el estado con `estado_anexo_fotografico` para
confirmar que los slots que querías completar ya figuran en `presentes`.

### 4. Chequeo de completitud y registro de incidencias

Antes de generar, registra una incidencia **LEVE** (`registrar_incidencia(numero, texto, severidad:
'LEVE', procedencia:'AGENTE_IA')`) por cada anomalía que detectes. Una incidencia por anomalía, texto
claro y accionable. No bloquea la generación (genera igualmente con lo que sí está limpio), pero deja
constancia para que el equipo revise.

**Obligatorio siempre en RES060 (y en la parte de aerotermia de cualquier ficha):** la aerotermia es la
actuación por definición, así que si tras el paso 3 siguen faltando estos slots, es SIEMPRE una
incidencia (no una opción, no depende de la factura):
- `FOTO_CALDERA_ANTES` — falta foto de la caldera antigua.
- `FOTO_PLACA_CALDERA_ANTES` — falta foto de la placa de la caldera antigua.
- `FOTO_UNIDAD_EXTERIOR` — falta foto de la unidad exterior nueva.
- `FOTO_UNIDAD_EXTERIOR_PLACA` — falta foto de la placa de la unidad exterior.

**Para el resto de actuaciones (RES080: ventanas, cubierta, fachada, suelo, placas solares, ACS):**
registra incidencia si:
- La factura/presupuesto **justifica** la actuación pero no hay ninguna foto ANTES o DESPUÉS de ella en
  Drive (ni en `12. DOCUMENTOS PARA CEE` ni en `2. FOTOS Y VIDEOS`) → *"Factura indica <actuación> pero no
  hay fotos que lo documenten — falta aportarlas."*
- Hay fotos de una actuación que la factura/presupuesto **no** justifica (las que excluiste en el paso 3)
  → *"Hay fotos de <actuación> en Drive pero no aparece en factura/presupuesto — no se han incluido en el
  anexo. Revisar si falta facturar la partida o si las fotos están mal ubicadas."*
- Encontraste fotos que no supiste clasificar con confianza (regla de oro del paso 3) →
  *"Fotos sin clasificar en <carpeta>: <nombres>. Revisar manualmente fase/slot."*

### 5. Generar el anexo

**Chequeo previo obligatorio (3 asserts):**
- `md5sum FOTO_*.jpg | sort | uniq -d -w32` no devuelve nada → **cero fotos repetidas**.
- Ningún slot se ha rellenado con una foto que ya estaba en otro slot.
- Los `nombres` que devuelve `estado_anexo_fotografico` coinciden con `reforma_uploads` en Supabase.

Si alguno falla, **no generes**: corrige primero. Regenerar es barato, pero un anexo con fotos repetidas
que ya se ha mandado a firmar no lo es.

Llama a `generar_anexo_fotografico(numero)`. El backend recopila las fotos de `12. DOCUMENTOS PARA CEE`,
construye el PDF con el diseño oficial, lo guarda en **`6. ANEXOS CAE`** como `<numExpte> - Anexo
Fotografico.pdf` y deja el enlace en el expediente (`documentacion.anexo_fotografico_drive_link`).
Devuelve `link`, `numPhotos`, `numActuaciones` y el desglose por grupo.

Si responde que **no hay fotos** por slot, es que el paso 3 no colocó ninguna: revisa que copiaste a la
carpeta correcta con el nombre de slot exacto, o que no excluiste todo por falta de justificación (en ese
caso el paso 0.2 ya debería haber parado el procedimiento).

### 6. Informe final
Resume al usuario:
- Enlace al PDF generado (el de `6. ANEXOS CAE`).
- Qué actuaciones y cuántas fotos por fase entraron (y cuáles se dejaron fuera por falta de
  justificación).
- Cuántas incidencias LEVE se han registrado en el expediente (con un resumen de una línea cada una) para
  que el usuario las revise en la ficha del expediente.
- Recuerda que la firma se recoge por el flujo existente de la app (`/firmar-anexos/:id`): esta skill
  deja el anexo **generado y enlazado**, listo para enviarlo a firmar; no lo envía por sí sola salvo que
  el usuario lo pida.

### 6-bis. Verificación del PDF (antes de darlo por bueno)
Abre el PDF generado y recórrelo: cuenta las fotos, comprueba que el número cuadra con el `fotos` que
devolvió el tool y que **ninguna imagen aparece dos veces**. Contrasta cada pie con lo que se ve. Es el
último filtro antes de que el documento vaya a firma.

## Notas y límites
- **Idempotente**: no re-copies fotos ya presentes; regenerar el anexo simplemente sustituye el PDF.
- **Reordenar sí se puede**: por el bridge (`device_bash` + `mv` en la carpeta local sincronizada) se
  renombra sin duplicar y se aparta lo sobrante a `_DESCARTADAS`. Por el MCP de Drive no: solo copia.
- **Solo actuaciones**: las fotos de contexto (fachada de la calle, patios interiores, patio de luces)
  NO van al anexo aunque existan; el backend ya las excluye.
- **La factura/presupuesto manda sobre las fotos**: aunque haya fotos claras y bien etiquetadas de una
  actuación, si no está en la factura/presupuesto NO entra en el anexo — se avisa en su lugar.
- Si el expediente aún no tiene fotos del DESPUÉS (obra sin ejecutar/terminar), el anexo saldrá solo con
  el ANTES: es correcto, avísalo (no es una incidencia si la factura tampoco refleja aún esa fase).
