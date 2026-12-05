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
  inercia**. El punto 3.c va en el CIFO FM (ver «La inercia en el CIFO FM», abajo).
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
    Si la mala es nuestra lectura, se corrige el expediente; si es la factura, la misma factura con la
    serie corregida en el concepto.
  - Una factura escaneada no tiene texto: se lee la imagen, no se da por buena ni por mala.
  Y tres más del repaso del 05/12/2026:
  - Una factura en JPEG no la lee el OCR de la app (la manda como PDF y falla): se mira la imagen.
  - La serie suele ir DENTRO del concepto: se lee la descripción entera, no un resumen recortado.
  - `SERIE_DISTINTA` sale de más cuando el ACS del expediente repite la bomba (mismo modelo y serie):
    la serie del interacumulador o de la inercia se marca «distinta» sin serlo. Antes de pedir nada, se
    mira si el depósito de ACS de verdad está apuntado en el expediente.
- **La serie del interacumulador es LEVE** mientras el verificador no la exija como elemento principal:
  no justifica por sí sola volver a pedir la factura; se pide si se vuelve a sacar por otra cosa. Las
  facturas a cuenta no se piden otra vez: las series van en la final.
- **Si ya está emitida, NO se edita ni se completa nada nuestro, y al instalador NUNCA se le pide una
  rectificativa ni una factura nueva** (Fran, 05/12/2026: «como le toquemos los cojones a los instaladores
  se nos van»): que vuelva a sacar LA MISMA factura (mismo número, fecha e importe) con el modelo y la
  serie añadidos en el concepto, que eso se permite porque no cambia nada más. Mensaje corto y amable, sin
  hablar de errores. Si no contesta, se le dice al cliente que se lo pida él.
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
  - foto **`FOTO_CALDERA_DESCONEXION`**: la desconexión TOTAL (desenchufada, sin alimentación) o el CORTE
    MANUAL que la deja fuera (p. ej. la llave de corte cerrada, un interruptor o una válvula), en lugar de
    la de la caldera desmontada. Va al Anexo Fotográfico con su comentario;
  - la **declaración del instalador**, que desde el 05/12/2026 va DENTRO del **CIFO FM** (hoja
    «Declaraciones», bloque «Caldera existente en preinstalación · documento 3.b»: la bomba cubre sola la
    calefacción y el ACS y la caldera queda en preinstalación, no hibridada, desconectada y solo con
    accionamiento manual de emergencia). No hay que pedir un papel aparte; si ya se subió una
    `FM_JUSTIF_PREINSTALACION` suelta, también vale. Un CIFO firmado antes de pasar a la vía no la lleva
    (`sin_ficha_fm`): se regenera y se re-firma.
- Si se retira: `FOTO_CALDERA_DESMONTADA` como siempre
  ([comun/fotos-unidad-exterior-y-caldera-desmontada.md](comun/fotos-unidad-exterior-y-caldera-desmontada.md)).

## 4. Las fotos, por configuración

| Configuración | Apartado | Qué tiene que verse | |
|---|---|---|---|
| **Monobloc** | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | **no se piden**: no hay unidad interior (en ninguna vía) | lo ya subido se conserva |
| Bibloc | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | el módulo hidráulico y su placa | obligatoria |
| Con depósito de inercia | **`FOTO_INERCIA_DEPOSITO`** | el depósito de inercia instalado | obligatoria en RES060_FM |
| | **`FOTO_INERCIA_PLACA`** | su placa (litros, modelo, serie) | opcional |
| ACS con interacumulador o acumulador | `FOTO_ACS_DEPOSITO` | el depósito **con sus tuberías**: que se vea que está conectado a la bomba | obligatoria en RES060_FM |
| ACS con aerotermo aparte | `FOTO_ACS_DEPOSITO` | el aerotermo y su placa | obligatoria en RES060_FM |
| Caldera retirada | `FOTO_CALDERA_DESMONTADA` | el hueco, o la inercia / el depósito de ACS / la unidad interior puestos en su mismo sitio (eso ES caldera retirada) | obligatoria |
| Caldera que se queda | **`FOTO_CALDERA_DESCONEXION`** | desconectada del todo, hidráulicamente o con las llaves de corte de su circuito cerradas | obligatoria, en lugar de la desmontada |

- **El ACS vale con interacumulador, acumulador o aerotermo independiente.** Un termo eléctrico al que no
  llega el agua de la bomba NO vale (Fran, 05/12/2026).
- **Si la inercia o el ACS están ahora donde estaba la caldera, cuenta como RETIRADA** (Fran, 05/12/2026):
  no se pide la desconexión. Si están en otro sitio, se pide la caldera retirada o desconectada.

- **La inercia ya NO va en `FOTO_ACS_DEPOSITO`**: son dos cosas distintas para el verificador (la inercia
  es el punto 3.c, con su hoja del CIFO; el ACS es la condición del ap. 1). Una foto de un depósito se
  mira antes de colocarla: si es el de inercia (suele estar en la ida de calefacción, sin la etiqueta de
  ACS) va a `FOTO_INERCIA_DEPOSITO`; si es el interacumulador o el aerotermo, a `FOTO_ACS_DEPOSITO`.
- La monobloc la decide el catálogo (`alcance.sin_ud_interior`, de `conUdInterior` en `docsAlcance.js`):
  ninguna unidad con `modelo_ud_interior` y tipo MONOBLOC/MONOBLOCK. El gestor de fotos ya no la pide;
  no la pidas tú.
- El checklist del expediente (gestor de documentación) ya trae estos apartados: léelo de ahí.

## 5. Lo que aporta el CLIENTE

- **Facturas de la luz o de otro suministro térmico** del invierno anterior (1/11 a 31/3), con el CUPS y
  la dirección catastral, y más de 75 kWh/mes; o la curva horaria (`FM_VIVIENDA_HABITUAL`, punto 4). No
  en un edificio centralizado. La resolución dice «facturas de luz (o de combustible)» y Fran, el
  05/12/2026: «Facturas de luz u otros suministros térmicos». Valen las de la **luz** o las del **gas
  natural** (también traen CUPS y kWh por periodo), pero **TODAS de UN mismo suministro**: la
  continuidad, el CUPS y la media se miden sobre él; no se mezclan meses de luz con meses de gas. El
  **gasóleo o el propano a granel no valen** (son entregas: litros, sin periodo ni CUPS, no demuestran el
  invierno seguido); con ellos se piden las de la luz. Las de la luz son las más seguras; las del gas, si
  la luz no llega a 75 kWh/mes o el cliente las tiene más a mano.
- **Oferta de mantenimiento** de 2 años (`FM_OFERTA_MANTENIMIENTO`, punto 8; 240 €/año IVA incluido por
  defecto): firmada, aceptándola o rehusándola. Se genera en el panel Vía FM.
- **Anexo A** oficial (puntos 2 y 5, ayudas), nunca un Anexo I, y el **Convenio FM** (cláusula «Cuarto»
  del punto 12, IRPF; en zona D/E la del punto 13; la Octava declara el ámbito con ACS, la residencia
  habitual y la oferta de mantenimiento). Los dos firmados DESPUÉS de `activada_at`.

## 6. Lo que aporta el INSTALADOR

- La factura del punto 1.
- **CIFO FM** (puntos 1, 3, 3.b, 3.c y 9: tipología, variables, la caldera en preinstalación si se queda,
  hoja de inercia y la declaración de BT), firmado después de `activada_at`.
- Las fotos del punto 4 que falten (con la caldera que se queda, la de su desconexión).
- **Punto 9 (baja tensión)**: en RES060_FM NO se pide boletín. El CIFO FM lleva la declaración del
  instalador de que no se modifica la instalación eléctrica (`FM_DECL_BT`, `cubre: 'cifo_bt'`). Fran,
  05/12/2026: «En la mayoría de viviendas unifamiliares, se permite aumentar potencia sin requerir boletín
  porque las secciones lo permiten». El boletín (`FM_BOLETIN_BT`) solo en hibridación o si se marca
  `via_fm.bt_aplica` (la obra tocó el cuadro); uno ya subido también vale.
- El certificado RITE (punto 10) y, después, el CEE final registrado (punto 11), como siempre.

### La inercia en el CIFO FM (punto 3.c)

Fran, 05/12/2026: «CIFO FM. Aquí es donde se debe justificar todo. Inercia, litros, etc.» y «se debe
armar una justificación lo suficientemente buena para que no la rechacen. Dicho por los instaladores,
siempre cumple». La hoja de inercia del CIFO la arma la app (`inerciaFm`); lo que tienes que dejar
puesto para que salga bien:

1. **El dato del fabricante, en el catálogo** (`aerotermia.inercia_*`). Si el CIFO FM no se genera por
   «sin dato acreditado del fabricante», búscalo en el **manual de instalación** del modelo, copia la
   frase literal (documento, página, URL) y guárdalo para los siguientes expedientes: skill
   `alta-aerotermia`, apartado «Inercia» (en seco y después `--escribir`). Nunca un mínimo inventado o
   «de otro parecido».
2. **La carta del fabricante, si la hay, va SIEMPRE** (Panasonic AQUAREA K-L-M-N: «se aportará siempre»),
   con o sin depósito: el modal del CIFO y `generar_cifo` la anexan solos (`ensureCartaInercia`). Comprueba
   que el CIFO generado la lleva.
3. **El caso** en Instalación (`inercia_modo`): `deposito` (con `inercia_deposito_litros` y la foto
   `FOTO_INERCIA_DEPOSITO`) o `sin_deposito` (el agua de la propia instalación basta).
4. **Los litros de la obra son OPCIONALES** (Fran, 05/12/2026: «Lo del Volumen de la instalación no
   quiero que sea un lastre ni un impedimento, ni se maree al instalador con eso. Se justifica y punto y
   lo firma el instalador»). **No se le piden al instalador.** Sin litros, el CIFO declara que el volumen
   es «igual o superior al mínimo del fabricante» y lo firma el instalador. Si ya constan en Instalación
   → «Agua de la instalación» (radiadores, suelo radiante, tuberías, unidad), el CIFO los imprime con su
   desglose; un total tecleado que no es la suma, o unos litros por debajo del mínimo, paran el CIFO
   (entonces se corrige el dato, no se sube la cifra).
5. Lo que sí para el CIFO: sin mínimo del fabricante en el catálogo (punto 1), sin modelo o sin potencia,
   o «sin depósito» con un fabricante que lo exige.

## 7. Gravedad en la auditoría

**GRAVE** (no va al verificador por la vía FM):
- RES060_FM sin ACS con depósito (un termo eléctrico al que no llega el agua de la bomba no cuenta);
- la factura del equipo sin modelo o sin serie de la bomba (unidad exterior o monobloc; la interior en
  bibloc) o del aerotermo; o una serie de la factura que no es la de la placa;
- una factura fuera de plazo (antes del 22/03/2026 o desde el 01/12/2027);
- la caldera que se queda sin `FOTO_CALDERA_DESCONEXION`, o sin su declaración del 3.b (el CIFO FM
  firmado después de `activada_at`, o una `FM_JUSTIF_PREINSTALACION` suelta). Con la inercia o el ACS en
  el sitio de la caldera no es una caldera que se queda: es retirada;
- un depósito de inercia declarado (`inercia_modo` = `deposito`) sin su foto; o el CIFO sin la hoja de
  inercia (o, con carta del fabricante, sin la carta anexa);
- sin las facturas de la luz (o del gas) del periodo (salvo centralizado), con huecos, mezclando dos
  suministros, o con menos de 75 kWh/mes sin curva horaria; o con albaranes de gasóleo o propano a granel
  en su lugar;
- la oferta de mantenimiento sin firmar;
- un Anexo I en lugar del Anexo A, un Convenio `sin_clausula` o un CIFO `sin_ficha_fm`;
- en una monobloc, un Anexo Fotográfico que enseña una «unidad interior» que no existe.

**LEVE**:
- sin la foto de la placa de la inercia;
- el interacumulador con el modelo en la factura pero sin su serie (se pide a la vez que la serie de la
  bomba, si hay que pedirla);
- el depósito de ACS (interacumulador o acumulador) fotografiado sin que se vean las tuberías.

**Nada** por la inercia en la factura: ni marca, ni modelo, ni serie. **Nada** por los litros de la
instalación ni su desglose (opcionales). **Nada** por el boletín de BT en una RES060_FM (lo cubre el CIFO).

## 8. Cómo se pide

Sin emojis y sin presentarse; se lee antes el chat. **Todo en borrador**: sale con el «sí» de Fran para
ESE envío, y por los popups de la app cuando existen.

- **Al instalador, la factura** (si no se puede por el popup):
  «Hola {nombre}. Una cosa pequeña de la obra de {titular} ({nº}): para el bono necesitamos que en la
  factura {nº factura} aparezcan el modelo y el número de serie de {la bomba de calor (unidad exterior e
  interior) / el interacumulador o el aerotermo de ACS}. ¿Nos la podéis volver a sacar igual, con el
  mismo número, fecha e importe, añadiendo eso en el concepto? Las series que tenemos de las placas son:
  {series}. Muchas gracias.»
  Nunca «rectificativa», «factura nueva», «error» ni «está mal».
- **Al cliente, si el instalador no contesta (o si así lo decide Fran):**
  «… para el bono, la factura de la obra tiene que llevar el modelo y el número de serie de los equipos.
  ¿Le puedes pedir a {instalador} que te la vuelva a sacar igual, mismo número e importe, añadiendo en el
  concepto: {equipos y series}?»
- **Al instalador, las fotos:** si hay depósito de inercia, «una foto del depósito de inercia instalado
  y, si se puede, de su placa» (sin depósito, no se pide; la carta del fabricante no la sustituye);
  «el depósito del agua caliente con sus tuberías a la vista, que se vea que está conectado a la bomba»
  (o «el aerotermo de ACS y su placa»); con la caldera que se queda, «una foto de cómo queda desconectada
  la caldera: desenchufada, soltada del circuito o con las llaves de corte cerradas» (si la inercia o el
  depósito están donde estaba la caldera, basta la foto de ese sitio: cuenta como retirada). La
  declaración va en el CIFO que firma.
- **Los litros de la instalación no se le piden al instalador** (Fran, 05/12/2026): el CIFO declara que
  llega al mínimo del fabricante y lo firma él. Tampoco se le pide el boletín de BT en una RES060_FM.
- **Al cliente, las facturas de la luz (o las del gas):** van en su enlace de subida
  (`FM_VIVIENDA_HABITUAL`), con la primera petición: «las facturas de la luz del invierno pasado (o las
  del gas, si te calientas con gas): todas las del 1 de noviembre al 31 de marzo, sin que falte ninguna y
  todas del mismo suministro, con el CUPS y la dirección de la casa».
  **El mensaje es COMERCIAL** (Fran, 05/12/2026: «que vean que le queremos conseguir más dinero»): primero
  que estamos pendientes de su expediente y que, con el cambio de normativa, ahora dan más dinero por la
  aerotermia y lo estamos tramitando para que se beneficie; después que, para conseguirlo, solo nos
  faltan esas facturas, con el enlace. Sin cifras que no estén confirmadas («probablemente podamos
  conseguirte bastante más»), sin hablar de requisitos ni de auditorías. Mismo tono que el formulario
  «¿te interesa?» (`mensajeFormularioFm`, regla 267).

## 9. Operativa

**Obra EN CURSO** (aceptada, sin facturar o sin terminar): antes de facturar se le dice al instalador lo de
los puntos 1, 2, 3 y 4 (factura con modelo y serie de la bomba y del ACS, la inercia basta con nombrarla;
depósito de ACS —interacumulador, acumulador o aerotermo—; inercia según el fabricante; la caldera
retirada —o la inercia / el ACS en su sitio— o desconectada del todo, hidráulicamente o con las llaves de
corte cerradas). Al cliente, las facturas de la luz (o las del gas, un solo suministro) con la
primera petición.

**Obra YA EJECUTADA** (terminada y sin presentar: sin lote enviado, sin verificador, sin MITECO y no
rechazada):
1. Cribado: columna «Vía FM» del listado de expedientes, o `node implementation/backend/scripts/fm_formularios.mjs cribado`.
   **Solo se pasa al FM si NUESTRA ganancia sube más de 1.000 €** (Fran, 04/12/2026: «a partir de
   + 1000 € para nosotros interesa»): columna «nos(prud.)» del CLI, con la cifra prudente. Es margen:
   solo para Fran, nunca en un mensaje ni a un partner (regla 260). En una obra en curso no hay umbral.
2. Formulario «¿te interesa?» al cliente (regla 267): con su «sí» el expediente pasa solo a `…FM_`.
3. Instalador: la misma factura con el modelo y la serie en el concepto (nunca rectificativa) y fotos que
   falten (si la caldera se queda, la de su desconexión).
4. Cliente: facturas de la luz (o del gas), Anexo A, Convenio FM y oferta de mantenimiento.
5. Se regeneran el CIFO FM y el Anexo Fotográfico y se mandan a firmar.
6. `auditar-expediente` con esta lista.

**Una RES093 (hibridación) no se pide como RES093 FM: se tramita como RES060 FM con la caldera de
RESERVA** (Fran, 04/12/2026: «en lugar de hibridación lo intentamos tramitar como RES060 FM y se le pide
llave de corte»; 05/12/2026: «debe convertirse a RES060FM»). Desde el 05/12/2026 basta «Pasar a la vía
FM» en su panel (o el «sí» del cliente en el formulario): la app la deja en `26RES060FM_M` (número NUEVO
de la RES060, carpeta renombrada, sin hibridación) y marca que la caldera **no** se retira
(`caldera_retirada = false`): se piden `FOTO_CALDERA_DESCONEXION` (desconexión total o llave de corte
cerrada), y el CIFO FM lleva la declaración de la preinstalación (punto 3.b). ⚠️ El Convenio FM de estas obras declara
como subsidiaria la RES060: hasta que Fran decida, se revisa a mano antes de mandarlo a firmar.

## 10. Cuándo se mira

- Al **terminar la obra** (`justificar-expediente`): facturas (punto 1), fotos (punto 4) y documentos FM
  (`fm_formularios.mjs documentos`); lo que falte va a la lista POR PERSONA del informe final.
- Al **generar el Anexo Fotográfico** (`generar-anexo-fotografico`): inercia, desconexión y monobloc.
- Al **auditar** (`auditar-expediente`): la lista del punto 7 entera, con evidencia.
