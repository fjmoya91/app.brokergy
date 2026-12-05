<!-- conocimiento · área: expedientes · las rutas de los enlaces son relativas a la raíz del repo -->

## Criterios y operativa para pedir el FACTOR MULTIPLICADOR en obras en curso y ya ejecutadas (2026-12-04)

Fran, 04/12/2026: «Quiero que de esta sesión salga ya todos los criterios y la operativa para poder
solicitar el factor multiplicador a obras en curso y a obras ya ejecutadas […] es el momento de definir
las reglas y modificar las skills para que a partir de ahora, tanto cuando se audite previo a enviar al
verificador y cuando se solicite que se termine el expediente, debe verificar todo este tipo de cosas».

Este documento es la **lista de comprobación** de un expediente FM: qué exige la ficha, qué hemos
decidido nosotros encima, cómo se pide cada cosa y con qué gravedad lo marca la auditoría. Lo que la
app genera y sube para la vía FM (número, panel, documentos) está en «La vía del FACTOR MULTIPLICADOR en
el expediente»; el formulario al cliente, en «El formulario «¿te interesa el factor multiplicador?»»;
la ficha y el cálculo, en `docs/conocimiento/calculo/factor-multiplicador-la-resolucion-publicada-res060-fm.md`;
las dudas de la ficha, en `docs/conocimiento/consultas/factor-multiplicador-faq.md`.

Lo comprueban dos skills, con el mismo texto común
([skills/_comun/via-fm.md](skills/_comun/via-fm.md)): `justificar-expediente` (al terminar la obra) y
`auditar-expediente` (antes del verificador).

### Los requisitos de la casa (Fran, 04/12/2026)

| # | Requisito | De dónde sale | Cómo se pide si falta |
|---|---|---|---|
| 1 | **Las facturas llevan el MODELO y el NÚMERO DE SERIE de cada equipo principal** | ficha, punto 6 («los elementos principales y su número de serie») | que el instalador los añada al concepto de la MISMA factura (mismo nº, fecha e importe), nunca rectificativa; o que se lo pida el cliente |
| 2 | **Hay ACS con DEPÓSITO** (interacumulador de la bomba o aerotermo aparte) | ficha, ap. 1 (FAQ 1; Marwen, 30/11/2026: «sin ACS no hay FM») | antes de facturar: que el instalador lo añada. Después: no hay FM |
| 3 | **Si la caldera se queda, se ve que está DESCONECTADA**: del todo, hidráulicamente o con las llaves de corte cerradas. Si la inercia o el ACS están ahora donde estaba la caldera, cuenta como RETIRADA | ficha, punto 3.b | foto `FOTO_CALDERA_DESCONEXION` al instalador; la declaración va en el CIFO FM (desde el 05/12/2026) |
| 4 | **Las fotos dicen lo que hay**: monobloc sin unidad interior, depósito de inercia (si lo hay) con su placa opcional, interacumulador o acumulador con sus tuberías, o el aerotermo | ficha, punto 7 («que lo hecho coincide con la factura») | slots del gestor de fotos y Anexo Fotográfico |
| 5 | **Facturas de la luz** del invierno anterior (1/11–31/3), con el CUPS y la dirección catastral, más de 75 kWh/mes; o la curva horaria | ficha, punto 4 (vivienda habitual) | al cliente, en la PRIMERA petición (`FM_VIVIENDA_HABITUAL`, fase ANTES). No en un centralizado |
| 6 | **Anexo A + Convenio FM + CIFO FM** cubren en tres documentos los puntos 1, 2, 3, 3.c, 5, 12 y 13 | ficha, ap. 3 | se generan desde Documentos; firmado antes de `activada_at` = se regenera y re-firma |
| 7 | **Oferta de mantenimiento** de 2 años, aceptada o desistida (240 €/año IVA incluido por defecto) | ficha, punto 8 | se genera en el panel Vía FM; la firma el cliente en su enlace |

**REGLA — una factura sin el número de serie del equipo no vale para el FM, aunque valga para la vía
vigente.** El punto 6 pide los elementos principales «y su número de serie». Equipo principal es la
bomba de calor (en una bibloc, la unidad exterior Y la interior, cada una con su serie), el aerotermo de
ACS y el interacumulador. Cada uno, con su **modelo y su serie**, y la serie de la factura tiene que ser
la de la placa (`aerotermia_cal[].numero_serie`, leída de la foto de la placa). Fechas: factura
**posterior al 22/03/2026** y **anterior al 01/12/2027** (CC. PP.: 01/01/2028).

**REGLA — el depósito de inercia NO es equipo principal de la factura (Fran, 04/12/2026).** «Si en las
facturas no aparece la marca y el modelo, no volverse locos. Me parece depósito de inercia suficiente.»
En la factura basta el concepto «depósito de inercia» (con sus litros, si los trae), sin marca, modelo
ni serie, y **nunca se pide una factura nueva por la inercia**. El punto 3.c se cubre en el CIFO FM, no
en la factura:
- **Equipo con carta del fabricante** (Panasonic AQUAREA K-L-M-N, «NOTA SIN DEPOSITO DE INERCIA»): la
  carta va SIEMPRE como anexo del CIFO, con o sin depósito (`ensureCartaInercia`, `origen:
  'inercia_fabricante'`; Fran, 05/12/2026: «se aportará siempre»).
- **Equipo sin carta**: el mínimo del fabricante sale de su manual, con la cita literal, y se guarda en
  el catálogo para los siguientes (`seed_inercia_catalogo.js` o la skill `alta-aerotermia`).
- **Sin depósito**: `inercia_modo = 'sin_deposito'`; el instalador declara en el CIFO que el agua de la
  instalación (radiadores, suelo radiante, tuberías, unidad) es igual o superior al mínimo del fabricante,
  y lo firma. «Dicho por los instaladores, siempre cumple». Desde el 05/12/2026 los litros y su desglose
  son OPCIONALES (ver «Segunda tanda»): si se ponen, tienen que sumar; si no, el CIFO sale igual.
- **Con depósito**: `inercia_modo = 'deposito'` con sus litros si se saben, y la foto del depósito
  (`FOTO_INERCIA_DEPOSITO`); la de su placa es opcional.
El detalle de la hoja de inercia del CIFO está en
[la-via-del-factor-multiplicador-en-el-expediente.md](la-via-del-factor-multiplicador-en-el-expediente.md).

**REGLA — si la factura ya está emitida, al instalador NO se le pide una rectificativa ni una factura
nueva: que vuelva a sacar LA MISMA (mismo número, fecha e importe) con el modelo y la serie añadidos en
el concepto; si no contesta, se le dice al cliente que se lo pida él.** Fran, 05/12/2026: «como no se
modifica el número de factura ni precio ni nada nos lo permiten… como le toquemos los cojones a los
instaladores se nos van y no queremos eso». El mensaje es corto y amable, sin hablar de rectificar ni de
errores. No se edita ni se «completa» una factura nuestra. El camino es el de siempre para corregir una
factura: el consejo de `utils/consejoFactura.js` (regla 210, `SIN_SERIE_FM`: «Basta con añadirlos al
concepto de esa misma factura…») y el enlace `/factura-obra/:id?token=` con `paraFactura` (regla 219), en
un WhatsApp que se ENSEÑA antes y sale con el «sí» de Fran. El texto pide, por equipo, «modelo y número
de serie, tal como vienen en la placa», y le pasa las series que ya tenemos leídas para que no tenga que
ir a la obra.

**La lectura de la factura lo marca sola desde el 04/12/2026: `SIN_SERIE_FM`, GRAVE.** En
[facturaIncidencias.js](implementation/backend/services/facturaIncidencias.js), en un `…FM_` la factura
del equipo sin el modelo o sin el nº de serie ya no es la LEVE `SIN_EQUIPO` sino la GRAVE `SIN_SERIE_FM`
(la marca sola sigue LEVE), y como está en `GRAVES_QUE_TUMBAN` el consejo de factura le dice al instalador
que añada el modelo y la serie al concepto de esa misma factura, con el mismo número, fecha e importe
(hasta el 05/12/2026 decía «vale una factura nueva o una rectificativa»). En una **bibloc** salta también si la serie de
la unidad INTERIOR que consta en el expediente no está en la factura, y el consejo ya escribe las dos
series, la de la exterior y la de la interior (si la interior no consta, entre corchetes). Así se
descubrió el 04/12/2026: 26RES060FM_288 y _318 siguen la plantilla del consejo y solo traen la serie de
la exterior, porque el consejo solo escribía esa. ⚠️ **Solo salta al LEER la factura**: el OCR
no guarda las líneas, así que la factura de una obra que se leyó cuando aún no era FM no se vuelve a
mirar sola. En una obra ya ejecutada que pasa a FM, la serie la comprueban `justificar-expediente` y
`auditar-expediente` abriendo la factura; o se vuelve a leer desde el apartado Facturas. Comprueba
`test_facturas_incidencias.js`.

Lo que enseñó el cribado del 04/12/2026, al leer el texto de las facturas de las 43 obras ejecutadas
candidatas (mupdf, en seco):
- **Solo 9 de 30 llevaban la serie de la bomba**, aunque estén validadas: la factura se validó cuando la
  serie no hacía falta.
- **«Serie:» en la cabecera es la serie de la factura** (las de Giatsu: «Serie: FAC2026S»), no la del
  equipo. Lo que vale es el número de la placa en la línea del equipo.
- **Una serie con un dígito de más o de menos no vale tal cual**: 26RES060_116 trae `…AA1701000226` y la
  placa leída `…AA170100026`. Se mira la foto de la placa: si la mala es nuestra lectura, se corrige el
  expediente; si es la factura, la misma factura con la serie corregida en el concepto.
- **Unas 8 de cada 30 son escaneadas** (sin texto): se leen en la imagen.

La regla la llevan las skills en [skills/_comun/via-fm.md](skills/_comun/via-fm.md) §1.

**REGLA — sin ACS con depósito no se pide el FM.** En la app es un AVISO (Fran, 07/11/2026: «Que sea un
aviso»): la cifra FM sale con la advertencia de añadir el depósito. En la AUDITORÍA es **GRAVE**: un
expediente FM sin ACS no va al verificador por esta vía. En hibridación (RES09x_FM) la ficha admite un
solo servicio, así que allí sigue el alcance del expediente.

### Las fotos, por configuración

Lo que se fotografía DESPUÉS de la obra, en la vía FM. Los slots nuevos (04/12/2026) entran en el gestor
de documentación, en el enlace del cliente (con su lenguaje de casa) y en el Anexo Fotográfico (mapa
`ANEXO_ACTUACIONES`, en los DOS `anexoFotograficoDoc.js`: la inercia y su placa tras el depósito de ACS, la
desconexión tras la caldera desmontada; de paso entró en el del navegador `FOTO_HIBRIDACION`, que solo
estaba en el del servidor y en el Anexo generado desde la app caía en «Otras fotografías»).

| Configuración | Slot | Qué se ve | ¿Obligatorio? |
|---|---|---|---|
| **Monobloc** (`alcance.sin_ud_interior`) | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | **no se pide**: no hay unidad interior | — (lo ya subido se conserva) |
| Bibloc | `FOTO_UNIDAD_INTERIOR` / `_PLACA` | el módulo hidráulico y su placa | sí |
| Depósito de inercia (no `sin_deposito`) | **`FOTO_INERCIA_DEPOSITO`** | el depósito de inercia instalado | sí, en RES060_FM |
| | **`FOTO_INERCIA_PLACA`** | su placa (litros, modelo, serie) | opcional |
| ACS con interacumulador o acumulador | `FOTO_ACS_DEPOSITO` | **el depósito CON SUS TUBERÍAS**: que se vea que está conectado a la bomba (un termo eléctrico al que no llega el agua de la bomba NO vale) | sí, en RES060_FM |
| ACS con aerotermo independiente | `FOTO_ACS_DEPOSITO` | **el aerotermo** y su placa | sí, en RES060_FM |
| Caldera retirada | `FOTO_CALDERA_DESMONTADA` | el hueco o la caldera desmontada; o la inercia, el depósito de ACS o la unidad interior puestos en ese mismo sitio (vale como retirada) | sí |
| **Caldera que se queda** (`via_fm.caldera_retirada === false`) | **`FOTO_CALDERA_DESCONEXION`** | la desconexión total (desenchufada, sin alimentación), la desconexión hidráulica del circuito o el corte manual que la deja fuera: las llaves de corte de su circuito cerradas, un interruptor o una válvula | sí, en lugar de la desmontada (esta queda opcional, con su motivo, y la vista la retira si está vacía) |

**REGLA — el depósito de INERCIA tiene su propio apartado y ya no comparte foto con el de ACS.** Hasta el
04/12/2026 el depósito de inercia de una monobloc iba a `FOTO_ACS_DEPOSITO` («Depósito de ACS /
inercia»). Son dos cosas distintas para el verificador: la inercia es el punto 3.c (hoja propia del CIFO,
con sus litros) y el ACS es la condición del ap. 1. Por eso `FOTO_INERCIA_DEPOSITO` y su placa van aparte,
y `FOTO_ACS_DEPOSITO` pasa a llamarse por lo que es: «Depósito de ACS: interacumulador o acumulador con
sus tuberías, o aerotermo» (desde el 05/12/2026 también el acumulador; ver «Segunda tanda»).

**REGLA — en una MONOBLOC no se piden fotos de la unidad interior, en ninguna vía.** Monobloc lo dice
`alcance.sin_ud_interior`, que rellena `conUdInterior` de
[docsAlcance.js](implementation/backend/services/docsAlcance.js) (en `resolver` y en el barrido,
`buildChecklistData`) con el mismo criterio que `sinUdInterior` de `placasInstalacion.js`: ninguna unidad
lleva `modelo_ud_interior` (ni en la copia del expediente ni en su fila del catálogo) y el `tipo` del
catálogo de todas es MONOBLOC/MONOBLOCK. La copia `instalacion.aerotermia_cal` no guarda el `tipo`, así
que se lee el catálogo (con caché de 10 minutos). Si no se sabe (`null`), se pide como hasta ahora. Las
dos casillas quedan `optionalAlways` con su `noRequeridoMotivo` (no pasan a obligatorias, el barrido las
da por «no procede» y el contestador no las pide), y `buildDocsView` las retira **solo si están vacías en
la BD y en Drive** (`tieneMaterial`, regla 20): lo ya subido no se esconde nunca. (Esta sesión y la del
contestador lo resolvieron a la vez el 04/12/2026; se quedó el mecanismo del contestador, af1314eb, y
la caldera que se queda en la vía FM usa el mismo patrón para `FOTO_CALDERA_DESMONTADA`.) Y en una
monobloc el depósito de ACS **nunca** es «integrado en la unidad interior»: no hay unidad interior donde
meterlo, así que `FOTO_ACS_DEPOSITO` no se retira y la unidad interior no se reetiqueta. Medido el
04/12/2026: 26RES060FM_317 (MONOBLOCK, inercia 100 L) deja de pedir la unidad interior y pide la inercia;
26RES060_195 (MONOBLOCK, no FM) la conserva porque ya tiene una foto subida; 26RES060_157 (BIBLOCK), igual
que antes.

**REGLA — si la caldera se queda, la foto que vale es la de la DESCONEXIÓN, no la de la caldera
desmontada.** El punto 3.b pide que la caldera no esté hibridada y que solo pueda entrar a mano, en
emergencia. La foto lo enseña; el instalador lo declara. Las dos cosas, siempre juntas. Si
`caldera_retirada` no se sabe (`null`), se pide la desmontada como siempre y la de la desconexión sale
opcional.

**REGLA — desde el 05/12/2026 la declaración del punto 3.b va DENTRO del CIFO FM, no en un documento
suelto.** Fran: «Si se deja la caldera se permite o bien foto desconexión total o corte manual, por
ejemplo una llave de corte cerrada. Esto se debe justificar en Anexo fotográfico y si es necesario en el
CIFO de FM» y «CIFO FM. Aquí es donde se debe justificar todo». Con `via_fm.caldera_retirada === false`
(y sin hibridación), la hoja «Declaraciones de la empresa instaladora» del CIFO lleva el bloque «Caldera
existente en preinstalación · documento 3.b»: la bomba cubre sola la calefacción y el ACS (con la
potencia de la bomba frente a la carga de diseño, si la cubre), la caldera queda en PREINSTALACIÓN, no
hibridada, desconectada (desconexión total, hidráulica o con las llaves de corte cerradas) y solo con accionamiento manual de
emergencia, y la desconexión se ve en el Anexo Fotográfico. El Anexo Fotográfico pone en la foto
`FOTO_CALDERA_DESCONEXION` su comentario por defecto con la caldera que se queda (`descDeCalderaQueSeQueda`).
En el panel, el punto 3.b ya no es un hueco para subir: `cubre: 'cifo_preinstalacion'`, que da
«aportado» si alguien subió antes una justificación suelta (`FM_JUSTIF_PREINSTALACION` sigue en
`SLOTS_FM` para que lo subido tenga sitio) y, si no, el estado del CIFO FM (firmado, borrador,
pendiente, o `sin_ficha_fm` si se firmó antes de `activada_at`).

Los slots nuevos van en la carpeta EXPEDIENTE (no son material del CEE) y la placa de la inercia, a
resolución completa (`FULL_RES_SLOTS`), como las demás placas.

### Qué cubre cada documento

| Punto de la ficha | Lo cubre | Se comprueba |
|---|---|---|
| 1 Ámbito: calefacción **y ACS con acumulación** | CIFO (equipos y depósito) + **Convenio FM**, Octava (lo declara desde el 04/12/2026) | depósito de ACS en factura y en foto; sin él, NO hay FM |
| 1 Tipología (y en D/E, las resistencias) | CIFO, hoja «Declaraciones de la empresa instaladora» | que el CIFO es el FM (`sin_ficha_fm` = regenerar) |
| 2 y 5 Ayudas | **Anexo A** oficial (desde el 03/12/2026, regla 260) | firmado DESPUÉS de `activada_at`; no un Anexo I |
| 3 Variables | CIFO FM | SCOP, SCOP_dhw, potencia y serie = placa y catálogo |
| 3.b Preinstalación | **CIFO FM**, hoja «Declaraciones» (desde el 05/12/2026; una `FM_JUSTIF_PREINSTALACION` suelta ya subida también vale) + `FOTO_CALDERA_DESCONEXION` en el Anexo Fotográfico | solo con la caldera que se queda; desconexión total, hidráulica o con las llaves de corte cerradas |
| 3.c Inercia | CIFO, hoja de inercia | el caso (`inercia_modo`) y el mínimo del fabricante; los litros, opcionales (desde el 05/12/2026); con depósito, su foto |
| 4 Vivienda habitual | facturas de la luz o del gas, de UN suministro (`FM_VIVIENDA_HABITUAL`) | periodo 1/11–31/3 sin huecos, un CUPS, dirección, > 75 kWh/mes; nada de gasóleo/propano a granel |
| 6 Facturas | facturas de la obra | modelo + serie de cada equipo principal; fechas |
| 7 Informe fotográfico | Anexo Fotográfico | antes/después, con los slots de arriba |
| 8 Mantenimiento | oferta FM | firmada (acepta o desiste) |
| 9 Boletín BT | **CIFO FM**, hoja «Declaraciones» (`FM_DECL_BT`, `cubre: 'cifo_bt'`, desde el 05/12/2026): no se modifica la instalación eléctrica, no hace falta boletín. `FM_BOLETIN_BT` solo en hibridación o con `via_fm.bt_aplica === true` | que el CIFO es el FM; si hay boletín, subido |
| 10 Puesta en servicio | certificado RITE | como siempre |
| 11 CEE posterior | CEE final registrado | como siempre |
| 12 IRPF | **Convenio FM** (cláusula «Cuarto») | firmado DESPUÉS de `activada_at` (si no, `sin_clausula`) |
| 13 D/E: puede no rendir | **Convenio FM** (cláusula Décima/Undécima) | zona D/E |

Con eso, **CIFO FM + Anexo A + Convenio FM** recogen todo lo que la ficha pide DECLARAR: el ámbito
(calefacción y ACS, caldera retirada o en preinstalación), la residencia habitual (4) y la oferta de
mantenimiento (8) van además en la Octava del convenio. Lo que la ficha pide ACREDITAR (facturas de la
luz, facturas con serie, fotos, boletín, RITE, CEE final, oferta firmada) sigue yendo en su documento.

### La vivienda habitual: facturas de la luz o del gas, de UN suministro (05/12/2026)

Fran, 05/12/2026: «Facturas de luz u otros suministros térmicos para garantizar vivienda habitual». La
resolución (punto 4 de la RES060_FM, 3 de la RES080_FM) dice «facturas de luz (o de combustible)»
continuas del 1/11 al 31/3 del invierno anterior al inicio, con el CUPS, la dirección idéntica a la
catastral y más de 75 kWh/mes de media; o la curva horaria firmada por la distribuidora.

**REGLA — valen las facturas de la LUZ o las de OTRO SUMINISTRO TÉRMICO con CUPS y consumo por periodo
(en la práctica, el gas natural), pero TODAS de UN mismo suministro.** La continuidad, el CUPS y la media
se miden sobre ese suministro: no se mezclan meses de luz con meses de gas. El **gasóleo o el propano a
granel no valen**: son ENTREGAS (litros, una fecha, sin periodo ni CUPS) y no demuestran el invierno
seguido; con ellos se piden las de la luz. Las de la luz son las más seguras (toda casa habitada las
tiene); las del gas, si la luz no llega a 75 kWh/mes o el cliente las tiene más a mano.

Dónde está: los rótulos y ayudas salen de UNA fuente en [utils/viaFm.js](implementation/backend/utils/viaFm.js)
(`LABEL_FACTURAS_VH`, `HELP_FACTURAS_VH` y `TEXTO_CLIENTE_FACTURAS_VH`, que usan `documentosFm`,
`documentosFm080`, `slotFacturasLuzPrevioFm`, `LABEL_CLIENTE_FM` y `requisitosClienteFm`); el WhatsApp de
los anexos FM ([services/fmAnexosAuto.js](implementation/backend/services/fmAnexosAuto.js),
`FACTURAS_LUZ`), el formulario «¿te interesa?» y el panel Vía FM dicen lo mismo. La comprobación
(`validarViviendaHabitual`: un solo CUPS, sin huecos, > 75 kWh/mes) **no cambia**: ya medía un
suministro; solo se le han cambiado los avisos para que digan «todas de la luz o todas del gas». El slot
sigue siendo `FM_VIVIENDA_HABITUAL` (el destino en Drive va por la clave, no por el rótulo).

### La operativa

**Obras EN CURSO (aceptadas, sin facturar o sin terminar).** Lo que se le dice al instalador ANTES de
facturar ahorra tener que pedirle después que la vuelva a sacar:
1. La factura, con el **modelo y el nº de serie** de cada equipo (bomba, interacumulador, acumulador o
   aerotermo). El depósito de inercia basta con nombrarlo: sin marca, modelo ni serie.
2. **Depósito de ACS** en el presupuesto (interacumulador, acumulador o aerotermo; un termo eléctrico al
   que no llega el agua de la bomba no vale); si no estaba, se añade (sin él no hay FM).
3. **Inercia** según el fabricante: la carta del fabricante (Panasonic) va siempre; el instalador firma
   en el CIFO que la instalación llega al mínimo (los litros, si se saben; no se le marea con ellos); con
   depósito, su foto.
4. La **caldera**: o se retira (la inercia o el ACS en su sitio cuentan como retirada), o se deja
   **desconectada** (del todo, hidráulicamente o con las llaves de corte cerradas) con su foto; lo
   declara en el CIFO FM.
5. El **boletín de BT** no se pide: el instalador declara en el CIFO FM que no se modifica la instalación
   eléctrica.
6. Las fotos de la tabla de arriba.

Al cliente, en la primera petición, las **facturas de la luz** (o las del gas, de un solo suministro;
fase ANTES).

**Obras YA EJECUTADAS (terminadas y sin presentar).** Solo las que aún no han salido de casa: sin lote
enviado, sin verificador, sin MITECO y no rechazadas (lo mismo que bloquea `cambiarViaFm`). En orden:
1. **Cribado**: la columna «Vía FM» del listado (`viaFmCribado`). Susceptible = gana con el FM y no está
   bloqueada. «Sin ACS» no entra; «ACS sin alta» entra después de dar de alta el equipo. **Y en una obra
   YA EJECUTADA, solo si NUESTRA ganancia sube más de 1.000 €** (ver abajo).
2. **Formulario** al cliente (regla 267). Con su «sí», el expediente pasa solo a `…FM_` y, con
   `FM_ANEXOS_AUTO_ENABLED`, le llegan el Anexo A y el Convenio FM para firmar y el enlace de las
   facturas de la luz.
3. **Instalador**: la misma factura con el modelo y la serie añadidos al concepto (mismo nº, fecha e
   importe; nunca rectificativa), las fotos que falten de la tabla y,
   si la caldera se queda, la justificación de la preinstalación.
4. **Cliente**: las facturas de la luz (o del gas) y la oferta de mantenimiento.
5. Se **regeneran** el CIFO FM y el Anexo Fotográfico y se mandan a firmar.
6. **Auditoría** (`auditar-expediente`) con esta lista. Las solicitudes FM no se presentan antes del
   15/01/2027.

**REGLA — una obra YA EJECUTADA se pasa al FM solo si lo que gana BROKERGY sube más de 1.000 €.** Fran,
04/12/2026: «a partir de + 1000 € para nosotros interesa». En una obra terminada el FM cuesta trabajo que
en una en curso no: que el instalador vuelva a sacar la factura con la serie, fotos que hay que volver a pedir, re-firmas del CIFO, el
Anexo y el Convenio, y esperar al 15/01/2027. Por debajo de 1.000 € de diferencia no compensa. La cifra
es la nuestra, no la del cliente: `profitBrokergy` de `calculateFinancials` con la cifra FM **prudente**
(y el precio FM al cliente, `cae_client_rate_fm`, si lo hay) menos la de la vía vigente, con los mismos
datos económicos del expediente. La da el CLI (`fm_formularios.mjs cribado`, columna «nos(prud.)»,
campo `ganaNos` del JSON); **no sale en el listado ni en ninguna ruta**: es margen (regla 260). En una
obra EN CURSO el umbral no se aplica: pedir el modelo y la serie antes de facturar no cuesta nada.

Medido el 04/12/2026 (cribado con las RES093 ya como RES060 FM): de las **30 ejecutadas libres, 28 pasan
el umbral** (+94.304 € para los clientes, +58.556 € para nosotros, con la cifra prudente). Se quedan
fuera 26RES060_171 (+886 €) y 26RES060_160 (+203 €). En las obras en curso, 26 de 28 lo pasarían.

### Las RES093 (hibridación) se piden como RES060 FM, con la caldera de RESERVA

**REGLA — una RES093 no se pide como RES093 FM: se tramita como RES060 FM, con la caldera que se queda
de reserva y su llave de corte.** Fran, 04/12/2026: «en lugar de hibridación lo intentamos tramitar como
RES060 FM y se le pide llave de corte. Quien deja la caldera es para reserva, como dice la FM». Es el
punto 3.b de la ficha: la caldera se queda en preinstalación, sin hibridar, y solo entra a mano en una
emergencia. Se le pide al instalador lo mismo que a cualquier caldera que se queda:
`FOTO_CALDERA_DESCONEXION` (la llave de corte cerrada) y su declaración en el CIFO FM, y en el panel Vía
FM se marca que la caldera **no** se retira (`via_fm.caldera_retirada = false`).

**REGLA — desde el 05/12/2026 es UN gesto: «Pasar a la vía FM» en una RES093 la deja en RES060FM.**
Fran: «si pasa un expediente a FM será RES060 o RES093, debe convertirse a RES060FM». `cambiarViaFm`
ve la RES093 y llama a `pasarRes093AFm` ([expedienteService.js](implementation/backend/services/expedienteService.js)),
que hace lo que antes eran tres pasos a mano:
1. **Cambia la ficha a RES060 ya en la vía FM** (`migrateExpedienteProgram(id, usuario, 'RES060', { viaFm:
   true })`): número NUEVO de la RES060 con su «FM» (`26RES093_12` → `26RES060FM_M`; no conserva el
   correlativo: es otra ficha y otro contador), renombra la carpeta de Drive, deja la instalación y la
   oportunidad sin hibridación y la oportunidad con `ruta_fm = true`.
2. **Sella la vía** en `documentacion.via_fm`: `activada_at`, `desde_numero` (el RES093 de partida) y,
   si nadie lo había dicho, **`caldera_retirada = false`** (la caldera se queda de reserva). Un `true`
   ya marcado se respeta.
3. **Lo apunta en el historial** (`anadirAlHistorial`): «la hibridación … pasa a … (RES060_FM,
   sustitución)… hace falta la foto de la desconexión».

Lo mismo cuando el cliente dice SÍ en el formulario «¿te interesa?» (`pasarAFmPorFormulario` llama a
`cambiarViaFm`, regla 267). El panel lo avisa antes de confirmar, y su vista previa de una RES093 ya es la
de una RES060_FM con la caldera de reserva (`respuestaViaFm`), no la de una hibridación RES09x_FM. Los
documentos generados con el número antiguo se vuelven a generar. Por el camino viejo (cambio de programa a
mano y luego «Pasar a la vía FM») se llega a lo mismo.

**REGLA — al cambiar de ficha, la hibridación de la INSTALACIÓN sigue a la ficha nueva.** Hasta el
04/12/2026 `migrateExpedienteProgram` ponía la oportunidad sin hibridación pero dejaba
`instalacion.hibridacion` como estaba, y el CIFO (`cifoService`), el Económico, el panel FM y el Anexo
Fotográfico leen PRIMERO ese campo: el RES060 recién migrado se seguía calculando como hibridación. Ahora
el cambio de ficha lo pone a `false` (o a `true` si se pasa a RES093/TER173), releyendo la instalación
justo antes de escribir, y la entrada del historial va por `anadirAlHistorial` (regla 242; antes
reescribía `documentacion` entera). Lo mismo con la oportunidad: antes se reescribía su `datos_calculo`
ENTERO con lo leído al empezar —antes del renombre de Drive, que tarda— y se podía llevar por delante lo
subido entretanto a `reforma_uploads` (regla 19). Ahora solo se parchean los inputs que cambian
(`hibridacion`, `isReforma`, `reformaType`, `ruta_fm`) con la RPC `oportunidad_merge_inputs`, y aparte
se actualizan las columnas `ficha` y `referencia_cliente`.

La cifra con la que se decide es la **prudente**: con la caldera quedándose, si la bomba no cubre la carga
de diseño el panel avisa y la prudente es la de la hibridación FM (RES093_FM, con su C_b). Es la que
se cuenta para el umbral de los 1.000 €. Medido el 04/12/2026, como RES060 FM y frente a lo que cobran
hoy como RES093:

| Expediente | Estado | Cliente (prudente) | Nosotros (prudente) | Nota |
|---|---|---|---|---|
| 26RES093_7 | DOC. COMPLETA | +4.269 € | +2.921 € | |
| 26RES093_5 | PTE FIN EXPTE | +3.098 € | +2.349 € | la bomba cubre la carga: prudente = FM |
| 26RES093_1 | PTE FIN EXPTE | +3.044 € | +1.826 € | como hibridación daba +880 € nuestros |
| 26RES093_8 | PTE FIN EXPTE | +3.429 € | +1.559 € | |
| 26RES093_18 | PTE FIN EXPTE | +2.967 € | +1.511 € | como hibridación daba +834 € nuestros |
| 26RES093_13 | PTE. FIN OBRA | +1.944 € | +1.512 € | en curso; tiene el formulario abierto |
| 26RES093_16 | PTE FIN EXPTE | — | — | **bloqueada**: empezó el 31/01/2026 |

El cribado (`viaFmCribado.js`) ya calcula así toda RES093 que aún no es FM (`comoRes060`), sin escribir
nada: el vigente es el de la RES093 y el FM, el de la RES060 FM con la caldera de reserva.

### Lo que NO cambia

- **El aerotermo de ACS independiente SÍ vale para el FM** (lo ha dicho el auditor). Es ACS con depósito.
  Lo único que se le pide es lo de cualquier equipo principal: su modelo y su serie en la factura y su
  foto.
- **El combustible sólido (carbón, biomasa, pellet, leña) va por la vía de siempre**, la RES060 vigente.
  Fran, 07/11/2026 y de nuevo el 04/12/2026: «combustible sólido por la vía de siempre». El Anexo II
  publicado no les da rendimiento: el cribado lo marca «Bloqueado por la ficha» (7 obras el 04/12/2026).

### Lo que marca la auditoría (vía FM)

**GRAVE** (no va al verificador por la vía FM):
- sin ACS con depósito (RES060_FM): un termo eléctrico al que no llega el agua de la bomba no cuenta;
- una factura de equipo principal sin modelo o sin número de serie de la bomba (unidad exterior o
  monobloc, interior en bibloc) o del aerotermo; o una serie de la factura que no es la de la placa;
- una factura fuera de plazo (antes del 22/03/2026 o desde el 01/12/2027);
- la caldera que se queda sin `FOTO_CALDERA_DESCONEXION`, o sin su declaración del 3.b (el CIFO FM con
  la caldera en preinstalación, o una `FM_JUSTIF_PREINSTALACION` suelta). Si la inercia o el ACS están
  ahora donde estaba la caldera, no es una caldera que se queda: es RETIRADA (05/12/2026);
- un depósito de inercia declarado (`inercia_modo` = `deposito`) sin su foto; o el CIFO sin la hoja de
  inercia (o, con carta del fabricante, sin la carta anexa);
- sin las facturas de la luz (o del gas) del periodo (salvo centralizado), con huecos, mezclando dos
  suministros, o con menos de 75 kWh/mes sin curva horaria; o con albaranes de gasóleo o propano a granel;
- la oferta de mantenimiento sin firmar;
- un Anexo I en lugar del Anexo A, un Convenio firmado antes de `activada_at` (`sin_clausula`), o un CIFO
  que no es el FM (`sin_ficha_fm`);
- en una monobloc, un Anexo Fotográfico que enseña una «unidad interior» que no existe.

**LEVE**:
- sin la foto de la placa de la inercia;
- el interacumulador con el modelo en la factura pero sin su serie (se pide en la misma factura nueva);
- el depósito de ACS (interacumulador o acumulador) fotografiado sin que se vean las tuberías.

**Nada** por la inercia en la factura: ni marca, ni modelo, ni serie (regla de arriba, Fran 04/12/2026).
**Nada** por los litros de la instalación ni por su desglose: son opcionales (05/12/2026, ver «Segunda
tanda»). **Nada** por el boletín de BT en una RES060_FM: lo cubre la declaración del CIFO.

### Segunda tanda: lo que no frena el FM (Fran, 05/12/2026)

Fran, literal: «Lo del Volumen de la instalación no quiero que sea un lastre ni un impedimento, ni se
maree al instalador con eso. Se justifica y punto y lo firma el instalador. De ese modo sale más rápido.»

**REGLA — el volumen de la instalación no frena nada.** Los litros de la obra y su desglose (radiadores,
suelo radiante, tuberías, unidad) son OPCIONALES y no se le piden al instalador. El CIFO FM declara que la
instalación tiene un volumen «igual o superior a X litros (mínimo del fabricante)» (o «≥ X l/kW», o
«Suficiente: el fabricante no fija mínimo») y lo firma el instalador. `inerciaFm()` solo bloquea por lo que
de verdad falta (sin mínimo en el catálogo, sin modelo, sin potencia, «sin depósito» cuando el fabricante
lo exige, unos litros declarados por debajo del mínimo o un total que no cuadra con su desglose); la falta
de litros o de desglose es un AVISO.

Fran, literal: «Lo del Boletín de Baja Tensión, se justificará que la vivienda no requiere modificación
de la instalación eléctrica para el aumento de potencia por lo que no es necesario realizar boletín de BT.
Esto puede aparecer en el CIFO también firmado por el instalador. En la mayoría de viviendas
unifamiliares, se permite aumentar potencia sin requerir boletín porque las secciones lo permiten.»

**REGLA — el punto 9 (BT) va en el CIFO.** En una RES060_FM la hoja «Declaraciones de la empresa
instaladora» lleva el bloque «Instalación eléctrica · documento 9»: no se modifica la instalación
eléctrica, las secciones admiten la potencia y no hace falta boletín. En el panel es `FM_DECL_BT` con
`cubre: 'cifo_bt'`. El boletín (`FM_BOLETIN_BT`) solo se pide en hibridación (RES09x_FM) o si alguien
marca `via_fm.bt_aplica === true` (la obra sí tocó el cuadro); uno ya subido también vale.

Fran, literal: «El ACS puede ser: Interacumulador, acumulador, aerotermo independiente. Termo eléctrico
donde no entre el agua caliente de la bomba de calor exterior no vale.»

**REGLA — el ACS vale con interacumulador, acumulador o aerotermo independiente; un termo eléctrico al
que no llega el agua de la bomba, no.** La foto `FOTO_ACS_DEPOSITO` se rotula «Depósito de ACS:
interacumulador o acumulador con sus tuberías, o aerotermo» y su ayuda lo dice.

Fran, literal: «Caldera retirada, si donde está ahora inercia, ACS etc, se evidencia que es donde estaba
la caldera antes, se considera como retirada. Si inercia, ACS están en otro emplazamiento se pedirá
caldera retirada o desconectada hidráulicamente o con llaves de corte, etc.»

**REGLA — si la inercia o el ACS están ahora donde estaba la caldera, cuenta como RETIRADA.** La foto de
la caldera desmontada vale con el equipo nuevo en su sitio. Si están en otro sitio, o la caldera se ha
retirado entera, o se ve desconectada: del todo, hidráulicamente o con las llaves de corte de su circuito
cerradas (`FOTO_CALDERA_DESCONEXION`, etiqueta «Caldera que se queda: desconectada (del todo,
hidráulicamente o con las llaves de corte cerradas)»). El CIFO y el comentario del Anexo Fotográfico dicen
lo mismo.

### Lo que falta por decidir (04/12/2026)

- **Serie del interacumulador**: LEVE por defecto. Si Marwen la exige como «elemento principal», pasa a
  GRAVE. (La de la inercia ya está decidida: no se pide.)
- **Inercia en hibridación**: la RES09x_FM no pide certificado de inercia; los slots de inercia solo salen
  en RES060_FM.
- **Inercia sin saber el caso** (`inercia_modo` vacío): se pide la foto del depósito. Si no lo hay, se
  marca «sin depósito» en Instalación y el apartado desaparece.
- **Los expedientes que NO son FM** no cambian: ni el slot de inercia ni el de la desconexión se les
  piden. Solo la monobloc deja de pedir la unidad interior en todos.
- **La ficha SUBSIDIARIA del Convenio de una RES093 pasada a RES060 FM.** El Convenio FM declara la
  general de su número (`fichaGeneralDeFm`): de un `26RES060FM_N`, la RES060. Pero con la caldera que se
  queda, la alternativa real de esa obra es la hibridación (RES093, o RES093_FM si el 3.b no se acepta),
  no una sustitución. Hasta que Fran lo decida, el Convenio FM de una de estas obras se revisa a mano
  antes de mandarlo a firmar.
