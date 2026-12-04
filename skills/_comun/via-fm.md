# La vía del FACTOR MULTIPLICADOR (FM): qué se comprueba y cómo se pide

**Origen:** Fran, 04/12/2026: «es el momento de definir las reglas y modificar las skills para que a
partir de ahora, tanto cuando se audite previo a enviar al verificador y cuando se solicite que se
termine el expediente, debe verificar todo este tipo de cosas». Detalle, porqués y casos medidos:
`docs/conocimiento/expedientes/criterios-y-operativa-para-pedir-el-fm.md`.

## 0. Cuándo aplica y cómo se lee el estado

- Solo a los números con **FM** pegado a la ficha: `{AA}RES060FM_N` (sustitución, ficha RES060_FM),
  `{AA}RES093FM_N` (hibridación, RES090_FM a RES094_FM según la zona) y `{AA}RES080FM_N`. A un número sin
  FM no se le pide nada de esto (salvo lo de la monobloc del punto 4, que vale para todos).
- El estado de sus documentos, el mismo que el panel «Vía FM» del expediente:
  `node implementation/backend/scripts/fm_formularios.mjs documentos <nº>` (solo lee). Cada documento sale
  *firmado*, *aportado*, *registrado*, *borrador* o *pendiente*, y dos estados que obligan a rehacer:
  - `sin_clausula`: el Convenio se firmó ANTES de pasar a FM (`via_fm.activada_at`) y no lleva las
    cláusulas FM → se regenera y se vuelve a firmar.
  - `sin_ficha_fm`: el CIFO se firmó antes de pasar a FM → se regenera el CIFO FM y lo re-firma el instalador.
- Las solicitudes FM no se presentan al verificador antes del **15/01/2027**.
- **Combustible sólido** (carbón, biomasa, pellet, leña): **no va por FM**, va por la vía de siempre
  (RES060 vigente). El Anexo II publicado no les da rendimiento; el cribado lo marca «Bloqueado».

## 1. Las facturas de la obra: MODELO y NÚMERO DE SERIE de cada equipo

- Punto 6 de la ficha: los elementos principales «y su número de serie». Equipo principal es la bomba de
  calor (en una bibloc, unidad exterior Y unidad interior), el aerotermo de ACS y el interacumulador. Cada
  uno con su **modelo y su serie**, y la serie tiene que ser la de su placa
  (`instalacion.aerotermia_cal[].numero_serie`, leída de la foto de la placa).
- **Bibloc: las dos series.** La de la interior es `numero_serie_ud_interior`, leída de la foto de la
  placa de la unidad interior: si no consta, primero esa foto (sin ella no se puede pedir la factura
  bien). La factura tiene que traer las dos; la app lo marca (GRAVE `SIN_SERIE_FM`, «no trae el nº de
  serie de la unidad interior») y el consejo de factura ya escribe las dos. 26RES060FM_288 y _318
  (04/12/2026) tenían solo la de la exterior porque el consejo solo escribía esa.
- **El depósito de inercia NO es equipo principal de la factura** (Fran, 04/12/2026: «Si en las facturas
  no aparece la marca y el modelo, no volverse locos. Me parece depósito de inercia suficiente»). Basta el
  concepto «depósito de inercia», sin marca, modelo ni serie, y **nunca se pide una factura nueva por la
  inercia**. El punto 3.c va en el CIFO FM: con carta del fabricante (Panasonic AQUAREA K-L-M-N), la carta
  anexa al CIFO y nada más; sin depósito, los litros del fabricante que el instalador firma en el CIFO
  (`inercia_modo = 'sin_deposito'`); con depósito, sus litros y su foto.
- Cuidado al leer: el OCR a veces etiqueta la línea de la inercia como ACS («INCREMENTO DEPÓSITO DE
  INERCIA 150 L»). Esa línea no es el equipo de ACS: no cuenta ni a favor ni en contra.
- Fechas: factura **posterior al 22/03/2026** y **anterior al 01/12/2027** (CC. PP.: 01/01/2028).
- La app lo marca al LEER la factura: en un FM, sin modelo o sin serie es la GRAVE **`SIN_SERIE_FM`**
  (la marca sola sigue LEVE, `SIN_EQUIPO`). ⚠️ Solo al leerla: una factura leída cuando la obra aún no
  era FM no se vuelve a mirar sola. **Abre el PDF y compruébalo tú.** Tres trampas vistas en el cribado
  del 04/12/2026:
  - «Serie:» o «Serie factura:» en la cabecera es la serie de la FACTURA, no la del equipo. Vale el número
    de la placa escrito en la línea del equipo.
  - Una serie que difiere en uno o dos dígitos de la placa no vale tal cual: se mira la foto de la placa.
    Si la mala es nuestra lectura, se corrige el expediente; si es la factura, rectificativa.
  - Una factura escaneada no tiene texto: se lee la imagen, no se da por buena ni por mala.
- **Si ya está emitida, NO se edita ni se completa nada nuestro**: se le pide al instalador una factura
  nueva o una rectificativa con el modelo y la serie; si no contesta, se le dice al cliente que la pida él.
  Se registra la GRAVE `SIN_SERIE_FM` en la factura (slot `facturas`) y se pide con el popup «Solicitar lo
  que falta» del expediente: con esa GRAVE abierta ya lleva el concepto recomendado y el enlace para
  hacerla en la app (reglas 210 y 219).

## 2. ACS con DEPÓSITO

- Ap. 1 de la ficha RES060_FM: la bomba da calefacción **y ACS con acumulación** (interacumulador de la
  bomba o aerotermo aparte). Fran: «tienen que llevar, por supuesto, depósito de agua caliente sanitaria».
- **El aerotermo de ACS independiente SÍ vale** (lo ha confirmado el auditor). No es un defecto: solo se le
  pide lo de todo equipo principal, modelo y serie en la factura y su foto.
- En la app es un AVISO; **en la auditoría es GRAVE**: un RES060_FM sin ACS con depósito no va al
  verificador por esta vía. Si la obra aún no está facturada, que el instalador lo añada.
- En hibridación (RES09x_FM) la ficha admite un solo servicio: manda el alcance del expediente.

## 3. La caldera que se QUEDA

- Si `documentacion.via_fm.caldera_retirada === false` (preinstalación), punto 3.b: la caldera no puede
  estar hibridada y solo entra a mano, en emergencia. Hacen falta las DOS cosas:
  - foto **`FOTO_CALDERA_DESCONEXION`**: la desconexión manual (llave, interruptor o válvula que la deja
    fuera), en lugar de la de la caldera desmontada;
  - documento **`FM_JUSTIF_PREINSTALACION`**, firmado por el instalador.
- Si se retira: `FOTO_CALDERA_DESMONTADA` como siempre
  ([comun/fotos-unidad-exterior-y-caldera-desmontada.md](comun/fotos-unidad-exterior-y-caldera-desmontada.md)).

## 4. Las fotos, por configuración

| Configuración | Apartado | Qué tiene que verse | |
|---|---|---|---|
| **Monobloc** | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | **no se piden**: no hay unidad interior (en ninguna vía) | lo ya subido se conserva |
| Bibloc | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | el módulo hidráulico y su placa | obligatoria |
| Con depósito de inercia | **`FOTO_INERCIA_DEPOSITO`** | el depósito de inercia instalado | obligatoria en RES060_FM |
| | **`FOTO_INERCIA_PLACA`** | su placa (litros, modelo, serie) | opcional |
| ACS con interacumulador | `FOTO_ACS_DEPOSITO` | el interacumulador **con sus tuberías**: que se vea que está conectado a la bomba | obligatoria en RES060_FM |
| ACS con aerotermo aparte | `FOTO_ACS_DEPOSITO` | el aerotermo y su placa | obligatoria en RES060_FM |
| Caldera que se queda | **`FOTO_CALDERA_DESCONEXION`** | la desconexión manual de emergencia | obligatoria, en lugar de la desmontada |

- **La inercia ya NO va en `FOTO_ACS_DEPOSITO`**: son dos cosas distintas para el verificador (la inercia
  es el punto 3.c, con su hoja del CIFO; el ACS es la condición del ap. 1). Una foto de un depósito se
  mira antes de colocarla: si es el de inercia (suele estar en la ida de calefacción, sin la etiqueta de
  ACS) va a `FOTO_INERCIA_DEPOSITO`; si es el interacumulador o el aerotermo, a `FOTO_ACS_DEPOSITO`.
- La monobloc la decide el catálogo (`alcance.sin_ud_interior`, de `conUdInterior` en `docsAlcance.js`):
  ninguna unidad con `modelo_ud_interior` y tipo MONOBLOC/MONOBLOCK. El gestor de fotos ya no la pide;
  no la pidas tú.
- El checklist del expediente (gestor de documentación) ya trae estos apartados: léelo de ahí.

## 5. Lo que aporta el CLIENTE

- **Facturas de la luz** del invierno anterior (1/11 a 31/3), con el CUPS y la dirección catastral, y más
  de 75 kWh/mes; o la curva horaria (`FM_VIVIENDA_HABITUAL`, punto 4). No en un edificio centralizado.
- **Oferta de mantenimiento** de 2 años (`FM_OFERTA_MANTENIMIENTO`, punto 8; 240 €/año IVA incluido por
  defecto): firmada, aceptándola o rehusándola. Se genera en el panel Vía FM.
- **Anexo A** oficial (puntos 2 y 5, ayudas), nunca un Anexo I, y el **Convenio FM** (cláusula «Cuarto»
  del punto 12, IRPF; en zona D/E la del punto 13; la Octava declara el ámbito con ACS, la residencia
  habitual y la oferta de mantenimiento). Los dos firmados DESPUÉS de `activada_at`.

## 6. Lo que aporta el INSTALADOR

- La factura del punto 1.
- **CIFO FM** (puntos 1, 3 y 3.c: tipología, variables y hoja de inercia), firmado después de `activada_at`.
- Las fotos del punto 4 que falten y, con la caldera que se queda, la justificación de la preinstalación.
- **Boletín de baja tensión** (`FM_BOLETIN_BT`, punto 9): siempre en hibridación; en RES060_FM si sube la
  potencia contratada.
- El certificado RITE (punto 10) y, después, el CEE final registrado (punto 11), como siempre.

## 7. Gravedad en la auditoría

**GRAVE** (no va al verificador por la vía FM):
- RES060_FM sin ACS con depósito;
- la factura del equipo sin modelo o sin serie de la bomba (unidad exterior o monobloc; la interior en
  bibloc) o del aerotermo; o una serie de la factura que no es la de la placa;
- una factura fuera de plazo (antes del 22/03/2026 o desde el 01/12/2027);
- la caldera que se queda sin `FOTO_CALDERA_DESCONEXION` o sin `FM_JUSTIF_PREINSTALACION`;
- un depósito de inercia declarado (`inercia_modo` = `deposito`) sin su foto; o el CIFO sin la hoja de
  inercia (o, con carta del fabricante, sin la carta anexa);
- sin las facturas de la luz del periodo (salvo centralizado), o con menos de 75 kWh/mes sin curva horaria;
- la oferta de mantenimiento sin firmar;
- un Anexo I en lugar del Anexo A, un Convenio `sin_clausula` o un CIFO `sin_ficha_fm`;
- en una monobloc, un Anexo Fotográfico que enseña una «unidad interior» que no existe.

**LEVE**:
- sin la foto de la placa de la inercia;
- el interacumulador con el modelo en la factura pero sin su serie (se pide en la misma factura nueva);
- el interacumulador fotografiado sin que se vean las tuberías.

**Nada** por la inercia en la factura: ni marca, ni modelo, ni serie.

## 8. Cómo se pide

Sin emojis y sin presentarse; se lee antes el chat. **Todo en borrador**: sale con el «sí» de Fran para
ESE envío, y por los popups de la app cuando existen.

- **Al instalador, la factura** (si no se puede por el popup):
  «Para el expediente {nº} necesitamos que la factura de la obra lleve el modelo y el número de serie de
  cada equipo, tal como vienen en su placa: {la bomba de calor (unidad exterior y unidad interior) / el
  interacumulador o el aerotermo de ACS}. Vale una factura nueva o una
  rectificativa de la que ya nos mandaste. Las series que tenemos leídas de las placas son: {series}.»
- **Al cliente, si el instalador no contesta:**
  «Para tramitar tu bono por esta vía, la factura de la obra tiene que llevar el modelo y el número de
  serie de los equipos. Se lo hemos pedido a {instalador}; si se lo pides tú también, mejor: basta una
  factura nueva o rectificativa con esos datos.»
- **Al instalador, las fotos:** si hay depósito de inercia, «una foto del depósito de inercia instalado
  y, si se puede, de su placa» (sin depósito o con carta del fabricante, no se pide);
  «el interacumulador con sus tuberías a la vista, que se vea que está conectado a la bomba» (o «el
  aerotermo de ACS y su placa»); con la caldera que se queda, «una foto de la desconexión manual que la
  deja fuera de servicio (la llave, el interruptor o la válvula), y que firmes la justificación de la
  preinstalación que te mandamos».
- **Al cliente, las facturas de la luz:** van en su enlace de subida (`FM_VIVIENDA_HABITUAL`), con la
  primera petición.

## 9. Operativa

**Obra EN CURSO** (aceptada, sin facturar o sin terminar): antes de facturar se le dice al instalador lo de
los puntos 1, 2, 3 y 4 (factura con modelo y serie de la bomba y del ACS, la inercia basta con nombrarla;
depósito de ACS; inercia según el fabricante; la caldera retirada o con desconexión manual). Al cliente, las facturas de la luz con la
primera petición.

**Obra YA EJECUTADA** (terminada y sin presentar: sin lote enviado, sin verificador, sin MITECO y no
rechazada):
1. Cribado: columna «Vía FM» del listado de expedientes, o `node implementation/backend/scripts/fm_formularios.mjs cribado`.
   **Solo se pasa al FM si NUESTRA ganancia sube más de 1.000 €** (Fran, 04/12/2026: «a partir de
   + 1000 € para nosotros interesa»): columna «nos(prud.)» del CLI, con la cifra prudente. Es margen:
   solo para Fran, nunca en un mensaje ni a un partner (regla 260). En una obra en curso no hay umbral.
2. Formulario «¿te interesa?» al cliente (regla 267): con su «sí» el expediente pasa solo a `…FM_`.
3. Instalador: factura nueva o rectificativa, fotos que falten y, si la caldera se queda, la justificación.
4. Cliente: facturas de la luz, Anexo A, Convenio FM y oferta de mantenimiento.
5. Se regeneran el CIFO FM y el Anexo Fotográfico y se mandan a firmar.
6. `auditar-expediente` con esta lista.

**Una RES093 (hibridación) no se pide como RES093 FM: se tramita como RES060 FM con la caldera de
RESERVA** (Fran, 04/12/2026: «en lugar de hibridación lo intentamos tramitar como RES060 FM y se le pide
llave de corte»). Primero se cambia la ficha a RES060 (cambio de programa del expediente: número NUEVO
de la serie RES060, la carpeta se renombra y la instalación deja de ser hibridación), luego se pasa a la
vía FM en su panel y se marca que la caldera **no** se retira: se piden `FOTO_CALDERA_DESCONEXION` y
`FM_JUSTIF_PREINSTALACION` (punto 3). ⚠️ El Convenio FM de estas obras declara como subsidiaria la RES060:
hasta que Fran decida, se revisa a mano antes de mandarlo a firmar.

## 10. Cuándo se mira

- Al **terminar la obra** (`justificar-expediente`): facturas (punto 1), fotos (punto 4) y documentos FM
  (`fm_formularios.mjs documentos`); lo que falte va a la lista POR PERSONA del informe final.
- Al **generar el Anexo Fotográfico** (`generar-anexo-fotografico`): inercia, desconexión y monobloc.
- Al **auditar** (`auditar-expediente`): la lista del punto 7 entera, con evidencia.
