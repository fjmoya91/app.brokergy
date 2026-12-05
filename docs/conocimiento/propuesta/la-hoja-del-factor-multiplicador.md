# La hoja del FACTOR MULTIPLICADOR en la propuesta (2026-11-09)

Fran, 09/11/2026: «cuando demos la propuesta, quiero que demos el ejemplo con el cálculo actual y con el
factor multiplicador, y que quede claro que sería solicitando a partir de enero […] una página más que sea
explicando cómo ha funcionado el factor multiplicador y qué tienen que conseguir […] tanto en RES060,
RES093, RES080, todos». La gente ya lo conoce, y la propuesta tiene que contarlo por escrito.

Hasta ese día el FM salía solo en el TEXTO del mensaje (`lineaFactorCorreccion`, desde el 08/11), y en el
PDF solo una nota del IRPF cuando la oportunidad ya iba por esa vía. Una propuesta solo de reforma (RES080)
no lo ofrecía nunca.

> ⚠️ **Desde el 03/12/2026, con REFORMA no sale nada de esta hoja** (regla 262): ver «Con reforma, de
> momento sin FM» más abajo. Lo que este documento cuenta de la RES080_FM vale para cuando se vuelva a
> encender.

## Con reforma, de momento sin FM (2026-12-03)

**Caso:** 26RES060_OP511 (Tomelloso). Se pasó a RES080 y la propuesta salió por WhatsApp con el párrafo
«Nueva normativa — el bono podría ser mayor» (de 8.049 a 9.132 €). Fran: «desactiva FM en RES080 para que
no vuelva a salir. De momento no está vigente».

**REGLA — con reforma, sola o en comparativa, el FM no se ofrece.** Un solo interruptor,
`FM_CON_REFORMA = false` en `avisoFc.js`:
- `estadoFc` devuelve «no procede» si la simulación lleva `isReforma`, también en cadena: `"true"` sí cuenta
  y `"false"` no.
- `estadoFm080` devuelve siempre «no procede».

Con eso `fmPropuesta` se queda sin opciones, y caen solos:
- el párrafo del mensaje;
- la hoja 2 y la línea de la portada;
- la cifra principal FM;
- el bloque FM del panel de la oportunidad.

Aparte, la calculadora oculta la tarjeta RES080_FM, la tarjeta «Vía FM» y el conmutador «Vía de
tramitación». El conmutador sigue visible si la vía FM ya estaba elegida, para poder apagarla.

En la comparativa (aerotermia + reforma) cae también la Opción 1. Fran pidió «cuando sea RES080»; se
decidió así porque la propuesta lleva reforma. Si se quiere solo para la RES080 sola, basta con limitar
`fmApagadoPorReforma` a `comparativaReforma === false`.

**Se quedan los cálculos:**
- `res080fm` y `res060fc`;
- `datos_calculo.via_fm` y su columna en el listado de ADMIN;
- el expediente.

Para volver a ofrecerlo, se pone el interruptor a `true` y se recuperan de git las pruebas de la RES080_FM
de `test_fm_propuesta.mjs`, apartados 3 y 4.

## Qué lleva

**REGLA — toda propuesta en la que alguna opción sube por la vía FM lleva una HOJA más, la 2, detrás de la
portada, y una línea en la fila del bono de la portada que remite a ella.** Las hojas siguientes corren una
página. Cifras y textos salen de UNA fuente, [logic/fmPropuesta.js](../../../implementation/frontend/src/features/calculator/logic/fmPropuesta.js)
(`fmPropuesta` + `textosHojaFm`); `ProposalModal` solo los pinta (`renderHojaFm`). La hoja tiene:

1. **Las dos cifras**: «Vía actual — se puede pedir ya, es el importe firme» frente a «Con el factor
   multiplicador — se pide desde el 15/01/2027, estimado y sujeto a cupo», con lo que sube. Con aerotermia +
   reforma, una tabla con las dos opciones. Debajo, por qué no es el doble exacto (la ficha nueva calcula
   con otra fórmula; en la RES080_FM el factor solo va sobre la parte de la bomba).
2. **Cuándo se pide**: obra desde el 22/03/2026 (puede hacerla ya) · solicitud desde el 15/01/2027 ·
   facturas antes del 01/12/2027 (01/01/2028 en comunidades) · plazo hasta el 31/12/2027 (28/02/2028) ·
   cobro al resolver. Las fechas salen de las constantes de `res060fc.js`.
3. **Qué hace falta**, lo que tiene que conseguir el CLIENTE:
   - vivienda habitual, con las facturas del 1/11 al 31/3 del invierno anterior;
   - la bomba que dé calefacción y ACS (con el aviso del depósito si la simulación no lo lleva), o
     reforma y bomba a la vez con cuatro CEE;
   - las fechas de las facturas;
   - sus firmas;
   - el documento F/G, solo si toca;
   - en una línea, lo del instalador y los certificados («lo coordinamos nosotros»).
4. **Lo que debe saber** (ámbar):
   - no está garantizado (cupo por orden de resolución);
   - si no entra, se tramita por la vía actual con el mismo Convenio y cobra la cifra firme;
   - se cobra más tarde;
   - en la RES080_FM sin simulados, que la cifra es una estimación.
5. **¿Por qué vía vamos?** (verde): usted decide. Puede aceptar igual y se le confirma la vía antes de
   presentar; si prefiere cobrar antes, va ya por la actual.

**REGLA — sin ACS en el presupuesto, DOS cifras rotuladas y se recomienda la de con ACS** (Fran,
24/11/2026: «si no se tiene en cuenta un aerotermo o un acumulador de ACS, tanto; y si se tiene en cuenta,
cuánto»). Con la opción de aerotermia sin ACS (`acs` `supuesto`/`sin_scop` de `estadoFc`) y el FM mayor
(`cifrasSinAcs`): titular «Con el ACS incluido, su bono puede llegar a Y €»; tarjeta «Tal como viene el
presupuesto, sin ACS» (la vigente, «Vía actual: se puede pedir ya. Sin el agua caliente por la aerotermia no
se puede pedir el factor multiplicador») frente a «Con aerotermo o acumulador de ACS» («+ Z € · más del
doble» si lo es; «Recomendado. Se pide desde el 15/01/2027; estimado y sujeto a cupo», sin el chip de la
fecha); «¿Por qué vía vamos?» recomienda pedir el presupuesto con el ACS; la línea de la portada dice
«Esta cifra es sin ACS. Añadiendo un aerotermo o acumulador de ACS, con el factor multiplicador (desde el
15/01/2027): Y €, Z € más (ver página 2)». En la comparativa, la fila de la Opción 1 lo dice debajo del
título. El mensaje aparte da las dos en viñetas y recomienda incluirlo. Con ACS, todo como antes. Medido
en 26RES060_OP346 (D3): 25 px de margen; el rótulo largo en la tarjeta pisaba 19. El porqué y `via_fm` v5:
«REGLA — sin ACS, la propuesta da DOS cifras…» en
[el factor multiplicador](../calculo/factor-multiplicador-la-resolucion-publicada-res060-fm.md).

**REGLA — cada opción con SU ficha y las MISMAS condiciones que el párrafo del mensaje.**
- Con aerotermia, la RES060_FM o la RES09x_FM de su zona (`estadoFc`).
- Solo reforma, la RES080_FM (`estadoFm080`), nunca la RES060_FM.
- En la comparativa, las dos.

Solo sale si el FM es MAYOR y nada lo impide (sólido, fechas, presentado): una cifra menor solo mete dudas
sobre la firme. La de la RES080_FM sin los dos CEE simulados lleva «unos» / «≈» y lo dice.

**REGLA — si el FM no se puede aplicar, la propuesta no dice NADA del multiplicador** (Fran, 10/11/2026,
26TER100_OP389: «cuando es carbón, cuando es biomasa… cuando no se pueda aplicar, no debe aparecer»). Ni
la línea de la fila del bono, ni la hoja 2, ni el párrafo del mensaje. Lo decide `estadoFc`: un aviso
`bloquea` del motor (sólido, sin caldera, aire-aire, α, presentado, fechas) o el sector **terciario**
(TER100 / TER173, que no tiene ficha FM). El terciario se cortó en tres sitios porque la OP389 lo pintaba
(5.027 → 11.244 €): `contextoCalderaFc` lo marca y el motor (RES060_FM y RES080_FM) lo bloquea;
`estadoFc` lo descarta aunque la propuesta venga de la BD con un `res060fc` antiguo; y la calculadora ya no
lo calcula en terciario. Su `via_fm` sigue guardándose con `aplica: false`. Prueba: `test_fm_propuesta.mjs`.

**REGLA — lo que se le pide al cliente es lo que dice SU ficha.** Cotejado con el BOE el 09/11/2026:

| Requisito | RES060_FM | Hibridación (RES09x_FM) | RES080_FM |
|---|---|---|---|
| Consentimiento del IRPF («aumento patrimonial», punto 12) | sí | sí | no |
| Oferta de mantenimiento de 2 años (punto 8) | sí | sí | no |
| Documento F/G, en zona D o E | sí | no | no |
| Boletín de baja tensión | solo si hay que modificar la instalación eléctrica; si no, lo declara el instalador en el CIFO FM (05/12/2026) | **siempre** (sin «cuando sea de aplicación») | — |

Con la hoja, la nota del IRPF de la portada (`notaFm`) sobra: ya lo dice «Sus firmas».

**REGLA — la hoja la genera el equipo interno**, como el párrafo del mensaje (`fcVisible`).

## Apagar el FM antes de enviar: el botón «Factor M.» (11/11/2026)

Fran, 11/11/2026, viendo la propuesta de 26RES060_OP377: «quiero en algún momento poder inhabilitar esto y
que en el texto no aparezca nada. Por supuesto, tampoco debe aparecer la página 2 […] como si no existiese
el factor multiplicador. Hay casos en los que de momento no quiera decirlo […] Hay un botón que cuando voy
a enviar la propuesta me sale, pero ya me sale a posteriori y le ha llegado al cliente la propuesta con el
valor FM […] Debe ser un botón previo».

Hasta ese día el conmutador «Incluir el factor multiplicador» del popup de envío solo ponía o quitaba el
MENSAJE aparte; la línea de la fila del bono y la hoja 2 salían siempre que el FM procedía, y ese
conmutador ni siquiera se recordaba (volvía a encenderse al abrir).

**REGLA — es UN interruptor, se decide ANTES de enviar y apagado no queda NADA del FM.** El botón
**«Factor M.»** de la barra de la vista previa (junto a «Opción CEE», violeta encendido; «Sin factor M.»
en ámbar apagado). Solo lo ve el equipo interno y solo sale si hay FM que ofrecer. Apagado: sin la línea
de la fila del bono, sin la hoja 2 (las interiores vuelven a su número) y sin el mensaje aparte. El
conmutador del popup de envío es el MISMO estado (`includeFc` de `ProposalModal`). No toca ninguna cifra
ni la vía de tramitación.

**REGLA — se GUARDA en la oportunidad**, para que reabrir la propuesta, copiar el enlace, reenviarla o
programarla no vuelva a meter el FM: `inputs.fm_en_propuesta` (`false` = sin FM; sin valor = con FM, lo
de siempre). Lo escribe su ruta `POST /api/oportunidades/:id/fm-en-propuesta` (`staffOnly`, por la RPC
`oportunidad_merge_inputs`, con línea en el historial); una simulación aún sin guardar lo lleva en sus
inputs y se guarda con ella. El guardado de la calculadora **no lo pisa**: si la BD tiene uno, manda el de
la BD (`conservarFmEnPropuesta` en `utils/viaFmAlGuardar.js`), porque una pestaña abierta desde antes lo
devolvería viejo.

**REGLA — con la vía FM ya elegida (`inputs.ruta_fm`) no se apaga**: esa propuesta va por el FM y tiene que
contarlo. El botón lo avisa y la ruta da 409; primero se vuelve a la vía vigente.

Comprobado el 11/11/2026 en local con 26RES060_OP377 (robot, sin escribir en la BD): con FM, 5 hojas y la
línea «Con el factor multiplicador, pidiéndolo desde el 15/01/2027: 7.322 € (ver página 2)»; apagado, 4
hojas, ninguna mención de «multiplicador» en el PDF, y el popup de envío con el FM en «Añadir» y sin
mensaje aparte.

## El mensaje del FM va APARTE, el último (09/11/2026)

Fran, tras verla en su móvil: «lo de la nota aclaratoria del cambio de normativa se debería poner en un
mensaje por fuera». Metido en el texto largo, entre las cifras de la propuesta, se leía como parte de la
oferta.

**REGLA — el aviso del FM y el consentimiento del IRPF de esa vía ya NO van en el mensaje principal: van
en el ÚLTIMO mensaje, aparte**, por el mismo camino que los avisos de biomasa y de hibridación
(`buildAvisoFinal` → `mensajeFm`): última burbuja de WhatsApp (`textoDespues`), final del cuerpo del email,
`whatsapps[].avisoFinal` en el envío programado. El conmutador «Incluir el factor multiplicador» del popup
decide si sale; la vista previa lo enseña debajo del mensaje («aparte, el último»). Con la hoja en el PDF,
el mensaje remite a ella («Te lo explicamos en la página 2 de la propuesta»).

## Sin ACS, la propuesta lo avisa (30/11/2026)

Reunión con el verificador (Marwen, 30/11/2026): **sin ACS no hay FM**. Fran: «cuando le enviamos la
propuesta, decirle, ojo, que si se pone un aerotermo o con la misma bomba de calor se suministra ACS, la
ayuda podría ser mayor. Esto es importante».

**REGLA — si el presupuesto no lleva el ACS y el FM subiría con él** (`acsFaltaParaFm`: el FM procede y
`estadoFc().acs` es 'supuesto' o 'sin_scop'), la propuesta lo dice SIEMPRE:
- con «Factor M.» encendido ya lo dicen la hoja 2 (sus dos cifras, sin y con ACS) y el mensaje aparte;
- apagado, una nota en la portada (`NOTA_ACS_SIN_FM`) y una línea en el último mensaje
  (`lineaAcsSinFm`, «*Ojo con el agua caliente.*», tú o vosotros según el destinatario, sin emojis).
  **Sin cifras y sin nombrar el FM ni su fecha**: apagado es «como si no existiese» (11/11/2026).

Solo el equipo interno (`fcVisible`), como todo lo del FM.

## La letra pequeña del IRPF, en TODAS las propuestas (30/11/2026)

Fran, 30/11/2026: «la propuesta ya sí que debería llevar alguna letra pequeña diciendo de que está sujeto
al incremento del bien patrimonial […] y sería tanto. A no ser que activemos […] el toggle, y ahí que se
muestre como siempre».

**REGLA — el «Bono Energético CAE (Ingreso Bruto)» lleva un asterisco y, en las notas de la portada,
«(*)» con el texto de `notaIrpfBono`** ([logic/notaIrpfBono.js](implementation/frontend/src/features/calculator/logic/notaIrpfBono.js)):
- **toggle del IRPF apagado** (lo normal): es un incremento patrimonial que tributa en el IRPF de quien
  lo cobra (ganancia patrimonial, base del ahorro; DGT V2137-25) y «el impuesto estimado sería de unos
  X €» — con DOS opciones, una cifra por opción —, con los tramos (19 % hasta 6.000 €, 21 % de 6.000 a
  50.000 €) y «según la situación fiscal de cada contribuyente». La cifra es la de siempre
  (`calcularIrpfGananciaPatrimonial`, sobre el bono bruto);
- **toggle encendido** (`aplicarIrpfCae`): la fila del IRPF sale en la tabla, como siempre, y la nota
  solo dice que el impuesto estimado ya figura en ella.

No sale para una EMPRESA (no tributa en el IRPF), en el terciario ni con un bono de 0. Comprobado:
3.200 € → 608 €; 8.000 € → 1.560 €; 9.000 € → 1.770 €.

Va aparte del consentimiento del IRPF de la vía FM (punto 12, «Sus firmas» de la hoja 2 y el Convenio):
este es para TODAS las propuestas, por la vigente o por la FM.

**01/12/2026: el «(*)» pasa a ser la NOTA 2 de la portada.** Lo pidió el rediseño validado de la
propuesta. La fila que toca la cita:
- con el IRPF sin descontar, la del bono: «Tributa en su IRPF como ganancia patrimonial · no está
  descontado (nota 2)»;
- descontado, la de impuestos: «19 % en la base del ahorro… (nota 2)».

La hoja 4 la cita también junto al neto. El texto y los casos están en «La NOTA 2 del IRPF en la propuesta»
(regla 259).

## Consumidor vulnerable: × 1,5 en la oportunidad (09/11/2026)

Fran: «que la oportunidad, si tiene lo del factor de vulnerabilidad, que lo calcule y que lo muestre». Las
fichas `-S` (RES060_FM-S, RES09x_FM-S) multiplican el factor por 1,5; la RES080_FM no tiene `-S`.

**REGLA — manda el conmutador del equipo; sin tocar, lo que declaró el cliente al aceptar.**
`esVulnerableFm` ([logic/viaFm.js](../../../implementation/frontend/src/features/calculator/logic/viaFm.js)):
`inputs.vulnerable` (Sí/No, en «Vía de tramitación» de la calculadora, `ConmutadorViaFm`) y, si es null,
`vulnerableDeConfirmacion(confirmacion_cliente)` — la regla de la familia numerosa de `vulnerableFmDeBono`:
una familia numerosa con el bono de vulnerable NO cuenta sin la renta (la Resolución excluye a quien lo
tiene solo por el título); con el severo o en exclusión, sí. Sin declarar nada, no. La calculadora pasa
`vulnerable` a `calculateRes060FM` y la cifra FM, la hoja y el mensaje salen con el × 1,5.

**REGLA — la cifra con el × 1,5 dice lo que hay que ACREDITAR y lo que saldría sin acreditarlo.** En la
hoja, la tarjeta «Consumidor vulnerable (× 1,5)» (factura con el bono social, Anexo B, empadronamiento,
nota simple o alquiler) y «sin acreditarlo: unos X €» (`bonoConKwh` con `cae / 1,5`); el «no es
multiplicar por…» usa el factor completo (3 en unifamiliar). Para que quepa, con esa tarjeta la de
«Fechas y facturas» se funde en la del instalador («Facturas, instalador y certificados»: las fechas ya
están en el calendario) y la introducción no lo repite. En el mensaje: «Esa cifra ya cuenta el × 1,5
de consumidor vulnerable…: habrá que acreditarlo con la factura».

**REGLA — el expediente lo hereda.** `semillaBonoSocial` (alta del expediente) siembra
`documentacion.via_fm.vulnerable` con lo declarado al aceptar y, además, con el «Sí» del equipo en la
oportunidad (`por: 'oportunidad (marcado por el equipo)'`); un «No» explícito del equipo manda sobre lo
declarado (el Anexo I sigue llevando el bono social). Si no se declaró nada al principio, se marca después
en la pestaña «Vía FM» del expediente.

## Alto fijo

La hoja es de alto fijo (1123 px, regla 25.b): lo que no cabe se queda debajo del pie. Medido el
09/11/2026 en local con `node scripts/claude_propuesta.js paginas <OP>`. Esa orden, nueva, es de SOLO
LECTURA: fotografía cada hoja y dice cuánto le sobra hasta el pie. Con `CLAUDE_ROBOT_APP_URL` apunta a un
localhost. Resultados:

| Caso | Margen hasta el pie |
|---|---|
| RES060 en zona D (siete requisitos, el peor) | 41 px |
| La misma, 26RES060_OP383, con consumidor vulnerable (× 1,5) | 27 px (pisaba 26 con la tarjeta añadida a secas) |
| Hibridación 26RES060_OP310 | 82 px |
| Solo reforma 26RES080_OP88, estimada | 66 px |
| Comparativa 26RES080_OP92 | 41 px |

El Chrome del servidor pinta unos 14 px más alto (`encajarPortadas`), así que queda aire. En rejilla, las
tarjetas de requisitos se estiraban a la más alta de su fila y dejaban 1 px. Por eso van en dos columnas
que se rellenan solas (`column-count`).

Pruebas: `node implementation/backend/scripts/test_fm_propuesta.mjs`.

### La FM como cifra PRINCIPAL (2026-12-01)

Fran, con 26RES060_OP381: si con lo aportado (el ACS por la aerotermia, la inercia del fabricante…) la obra
cumple la ficha FM, la cifra principal de la propuesta es la del FM y la vigente va en pequeño; si falta
algo, la vigente es la principal y el FM queda como «podría llegar a» (lo de siempre). Y luego, al
reenviarla: «se le da el valor con FM al cliente».

**REGLA — la decide `fmEsPrincipal(fm, inputs)`** ([logic/fmPropuesta.js](implementation/frontend/src/features/calculator/logic/fmPropuesta.js)):
- SÍ con UNA sola opción que sube por FM, el ACS por la bomba (`sinAcs` falso), una cifra que no es
  estimación (RES080_FM sin sus CEE simulados) y que no depende de acreditar el consumidor vulnerable.
  **Con aerotermia (RES060FC, también la hibridación), además, que la obra cambie una caldera de
  GASÓLEO o de GAS** (desde el 02/12/2026, abajo).
- NO con dos opciones (aerotermia y reforma): la portada compara las dos con la vigente.
- Por qué no sale, lo dice `motivoVigente(o, inputs)`, que la pantalla del equipo enseña tras «Sale la
  vigente: …».
- `inputs.via_principal` = `fm` | `vigente` la fuerza; sin valor, automática. La pantalla para elegirla
  es de la fase 2 del rediseño de la oportunidad.

Qué cambia con la FM principal:
- **Portada**: la cifra grande es la FM, rotulada «· vía factor multiplicador» y «se pide desde el
  15/01/2027». La tabla usa los financieros FM (`financialsRes060FC` / `financialsRes080FM`): el bono, el
  IRPF del cobro y, con «Precio CAE y ahorro», su ahorro y su €/MWh. Debajo, en pequeño: «Por la vía del
  factor multiplicador: se pide del 15/01/2027 al 31/12/2027, por orden y con cupo. Si no entra o falla
  algún requisito, va por la vía actual: X € (no se suman)», con el ahorro y el precio de la vigente.
- **Hoja 2**: las mismas dos tarjetas, pero la FM dice «La cifra de esta propuesta» y la vigente «Si no
  entra en el cupo o falla algún requisito: se cobra esta cifra. No se suman». «¿Por qué vía vamos?»
  dice que la obra cumple y que, si prefiere cobrar antes, se presenta ya por la vigente.
- **WhatsApp**: el bono del texto es el FM, con una línea en cursiva (desde el 15/01/2027; si no entrase
  en el cupo, la vigente; no se suman). El mensaje aparte del FM ya no dice «podría ser mayor», sino «Por
  qué tu bono es de X €», las fechas de presentación (15/01 – 31/12/2027) y «si no entra… cobras Y €».

Medido en OP381 (RES060, Madridejos): portada con 161 px de margen y hoja 2 con 25 px.

### La FM principal, solo si cambia una caldera de gasóleo o gas (2026-12-02)

Fran: «si se aporta un presupuesto en el que lleva ACS, podría optarse ya directamente por la vía FM. Y
tiene que ser un cambio de caldera de gasóleo o de gas».

**REGLA — con aerotermia, la FM va de principal SOLO si la obra cambia una caldera de GASÓLEO o de GAS.**
El combustible lo da `contextoCalderaFc(inputs)` ([logic/res060fc.js](implementation/frontend/src/features/calculator/logic/res060fc.js)),
el mismo que usa el aviso de la ficha: manda la fila de la caldera (`boilerId`) y `boilerHeatingType`
solo cuenta sin fila. Una caldera ELÉCTRICA solo da un aviso en el motor (la opción FM existe), pero no
se promete de principal: «la caldera es eléctrica, no de gasóleo o gas». Sin calefacción, biomasa o
sólido, tampoco. La opción de REFORMA (RES080_FM) no mira el combustible: allí manda la envolvente.
`via_principal: 'fm'` lo sigue forzando (es una decisión de la persona). Pruebas en
`test_fm_propuesta.mjs` («principal: …eléctrica / gasóleo / gas natural / biomasa…»).

### Al cliente final, el mensaje del FM CORTO (2026-12-01)

Fran, al ver el de la OP381: «hay demasiada información que para un cliente final no es relevante. Quizá
para el instalador sí… Hay que dar los datos necesarios para cubrirnos legalmente las espaldas y que
también comercialmente venda».

**REGLA — con la FM principal, al CLIENTE el mensaje aparte va corto** (`lineaFactorCorreccion({ principal,
breve })` → `lineaFmBreve` en [logic/avisoFc.js](implementation/frontend/src/features/calculator/logic/avisoFc.js);
`breve` = FM principal y tuteo). Al instalador o al partner, el largo de siempre.

- Lo que vende: «Tu bono de X €, por la vía del factor multiplicador», que la obra cumple y, con «Precio CAE
  y ahorro», su ahorro y su €/MWh.
- Lo que nos cubre, en dos puntos: cuándo se presenta (15/01 – 31/12/2027) y las facturas antes del
  01/12/2027; y cupo y requisitos (vivienda habitual), la cifra no está garantizada, si no entra la vigente
  (con su ahorro y precio) y no se suman, y que se puede cobrar antes por la vía actual.
- Lo que firma en el Convenio (que el bono tributa en su IRPF y que el ahorro depende del funcionamiento
  de la bomba) NO va en el mensaje: ya lo dice la hoja 2, en «Sus firmas» (Fran: «lo de tributar quítalo
  del mensaje si ya aparece en la propuesta»). Tampoco se añade `lineaConsentimientoFm`. Sin la hoja 2 en
  el PDF, va como tercer punto.
- Se quita: el «por qué» normativo largo y «se acogen las actuaciones iniciadas desde el 22/03/2026».
- La línea en cursiva bajo el bono del texto principal, también más corta: «Por la nueva vía del factor
  multiplicador. Si no entrase en su cupo, serían X € por la vía actual (no se suman). Te lo explico en el
  último mensaje.»
