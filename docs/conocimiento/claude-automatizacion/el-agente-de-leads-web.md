<!-- conocimiento · área: claude-automatizacion · las rutas de los enlaces son relativas a la raíz del repo -->

## El agente de leads web: email o WhatsApp, «llamar» y relevo al comercial (2026-12-05)

**Estado (05/12/2026, 16:41 Madrid): desplegado (commit 03bff3ea) y ENCENDIDO EN COPIA en el VPS.
Al lead no le sale nada; las copias van al grupo de Fran.**

- El código está ([services/leadsWeb.js](implementation/backend/services/leadsWeb.js), ver «Cómo
  está hecho»), con su prueba (`scripts/test_leads_web.js`).
- `.env` del VPS («Sí, en copia», Fran, 05/12/2026): `LEADS_WEB_ENABLED=true`,
  `LEADS_WEB_MODO=copia`, `LEADS_WEB_EXCLUIR=26RES060_OP479`. Respaldo del `.env` anterior:
  `.env.bak.leadsweb.20261205_154057`. Sin `LEADS_WEB_PRUEBA` ni `LEADS_WEB_AVISOS`: las copias
  van a `ASISTENTE_WHATSAPP_GRUPO`. Al arrancar, el log dice «[leads-web] activo en modo COPIA».
- Vuelta en seco dentro del contenedor tras el deploy: 93 leads, 22 pendientes, la OP479 fuera, la
  tabla sigue con 0 filas. Era sábado: la primera vuelta de verdad es el lunes a las 7:00.
- [scripts/leads_web_schema.sql](implementation/backend/scripts/leads_web_schema.sql) **ejecutado
  en Supabase** el 05/12/2026: la tabla `leads_web_contactos` (RLS, solo `service_role`), la RPC
  del historial (EXECUTE solo para `service_role`; se le quitó también a `anon` y `authenticated`,
  que en Supabase no caen con `FROM PUBLIC`) y el índice `oportunidades_origen_idx` (CONCURRENTLY).
- La regla 246 **no tiene la letra (h)**. Fran contestó el 05/12/2026 a las preguntas de diseño
  (ver «Lo que decidió Fran»); esas respuestas **no son un «sí» para enviar nada**. El modo real
  espera a la letra (h) y a la decisión 8 (el buzón y los topes).

### El problema

Los leads que entran por el formulario de la web («Calcula tu ayuda», origen `landing_publica`) se
quedan sin atender. Al entrar, el lead recibe un email automático genérico, «Hemos recibido tu
solicitud», que promete que «un técnico revisará tu expediente y te contactará lo antes posible»
(`emailService.js`). Después, nadie le escribe.

Lo medido el 05/12/2026 (solo lectura; los 93 leads web de todas las fechas, decisión 4):

| | Leads | Qué es |
|---|---|---|
| Ya atendidos (0) | 53 | No están en `LEAD`, tienen propuesta, o hay conversación abierta por WhatsApp o por email |
| De un instalador partner, o de Miguelturra (P) | 15 | Aparte (decisión 2): no son del agente |
| Duplicados (G) | 2 | Uno es la misma vivienda que una oportunidad ya ACEPTADA; el otro, la misma persona con dos solicitudes |
| Material completo (K) | 1 | No hay nada que pedirle: va al comercial |
| Para escribir el primer día | 22 | 12 por email y 10 por WhatsApp (sin email) |

- Los 22 del primer día:
  - 4 de caldera con presupuesto y 8 sin presupuesto;
  - 5 de reforma sin empezar y 3 de reforma ya hecha;
  - 1 obra a medias y 1 recordatorio.
- Ninguno es una obra terminada antes de 2024.
- Los 93 dejaron referencia catastral: el formulario la exige y nunca pide la dirección.
- Hay leads atascados que la simulación ha sacado a la luz:
  - **26RES080_OP85**: tiene el material completo y un CEE inicial preparado por el Agente IA el
    26/10, pero ninguna propuesta. El atasco es nuestro.
  - **Los leads de Miguelturra** (10 de INSTALACIONES MIGUELTURRA): los ve Fran con el partner
    (decisión 12).
  - **26RES060_OP201** (Miguelturra, sin partner): es la misma vivienda que 26RES060_OP204, ya
    ACEPTADA.
  - **26RES080_OP95**: obra a medias, segunda residencia y bono estimado de unos 10.000 €. Hay
    que llamar antes de que le emitan la factura.
  - **26RES060_OP378**: el material está completo para el CEE inicial. Bono de 510 €, pero
    1.640 € por la vía FM.
  - **26RES080_OP81**: sin calefacción, con 8 ficheros subidos.

La simulación lead a lead (con nombres de pila, por eso fuera del repo) la tiene la sesión que la
hizo: los 93 casos, el mensaje EXACTO de cada uno y el aviso «llamar» de tres de ellos.

**La vuelta en seco del agente ya hecho** (05/12/2026, contra PRODUCCIÓN, solo lectura: el cliente
de Supabase iba envuelto para reventar ante cualquier escritura o RPC, y el WhatsApp y el email
con dobles que reventaban si se llamaban):

- 93 leads web. Casos: A 5, B 8, C 5, D 1, E 3, F 1 (los que se escriben), G 2, K 1, P 15 y 5
  en 0 con conversación o contacto previo. Los otros 47 ya no están en `LEAD`.
- **23 mensajes el primer día** (13 por email y 10 por WhatsApp), ninguno con emojis y todos
  con su enlace de subida. Sin mensaje propio: 26RES080_OP85 (K, relevo al comercial con aviso a
  Fran), 26RES060_OP201 (G, la misma vivienda que la OP204, para Fran) y 26RES060_OP454 (G, va
  dentro del mensaje de la otra solicitud del mismo contacto).
- **Uno de más frente a la simulación: 26RES060_OP479.** Tiene una conversación por email con Fran
  del 27/11 (el precio) que el agente no ve: solo lee la bandeja de entrada del buzón de envío
  (`SMTP_USER`), y ni con `LEADS_WEB_IMAP=true` aparece. **Antes de encenderlo, se excluye**
  (`LEADS_WEB_EXCLUIR=26RES060_OP479` o `POST /api/leads-web/excluir`). Sin él, son los 22 de la
  simulación.
- Una de tres vueltas acabó en «statement timeout» al leer la lista: filtrar por
  `datos_calculo->>'origen'` sin índice descomprime el `datos_calculo` de todas las oportunidades
  (regla 22). El script del esquema crea el índice `oportunidades_origen_idx`. Mientras tanto, la
  vuelta que falla responde `ok: false` con el error y no se inventa nada.

### Lo que decidió Fran (05/12/2026)

| Nº | Pregunta | Decisión | Cómo queda |
|---|---|---|---|
| 1 | Leads sin email (solo teléfono) | «Se les manda wsp» | WhatsApp con la misma lista que el email. Es un canal, no un caso aparte |
| 2 | Leads de un instalador partner | «Se tratan aparte» | Fuera del agente (caso P): no se les escribe |
| 3 | La firma | «BROKERGY» | «Un saludo, / BROKERGY», sin nombre de persona |
| 4 | Fecha de arranque | «Si hay alguno más antiguo, también» | Todos los `LEAD` sin atender, de cualquier fecha. A los de más de 21 días se les dice «Perdona que no te hayamos escrito antes» |
| 5 | Bono por debajo de 1.000 € | «Puede ser por debajo de 1.000 € porque sea un piso, pero con el nuevo FM puede ser más» | El umbral de la llamada usa la cifra FM cuando la vía FM cuenta (ver abajo) |
| 6 | No contestan al recordatorio | «Otro recordatorio y, si no, se cierran» | R1, R2 y cierre «sin respuesta» |
| 7 | Guardar `delivery_preference` | «Que se guarde» | **Hecho en local**: `routes/landing.js` la pasa, `leadService.js` la guarda en `datos_calculo` y `routes/oportunidades.js` la conserva al guardar (`META_KEYS`). El agente la usa para el canal |
| 8 | Buzón de envío y topes | Sin contestar | Pendiente. El código va con el buzón de siempre (`SMTP_USER`) y con 2 por vuelta, 5 a la hora y 20 al día, cambiables por variable |
| 9 | Emojis y presentación en el WhatsApp automático al lead | «Sí» | **Hecho en local** (`leadMessages.js`), sin commit ni deploy |
| 10 | Corte de las obras ya hechas | «2024» | Obra terminada antes de 2024 → caso M (borrador «no podemos» para Fran) |
| 11 | Ofrecer instalador | «Sí, el enlace del marketplace, que busque él» | Línea del escaparate a quien no tiene instalador, solo si hay `LEADS_WEB_ESCAPARATE_URL`. **La URL no está publicada**: hasta entonces, la línea no va |
| 12 | Los atascados | «Los de Miguelturra, con el partner» | Miguelturra fuera. Los otros (OP85, OP95, OP378, OP81), con su línea en el informe a Fran |

**La vía FM en el umbral (decisión 5)**: la llamada se decide con `max(bono, bono FM)`, pero solo
cuando la vía FM cuenta de verdad:

- la ficha es RES060;
- `via_fm` dice `aplica` y `elegible`;
- la vivienda no es una segunda residencia;
- la obra no empezó antes del 22/03/2026;
- la caldera no es de biomasa.

En reforma (RES080) la FM **no cuenta**, porque no se ofrece con reforma (regla 249: «de
momento no está vigente»). Medido el 05/12:

- **Suben de 1.000 € con la FM**: 26RES060_OP378 (510 → 1.640 €) y 26RES060_OP394 (641 →
  1.222 €).
- **Se quedan por debajo**: 26RES060_OP232 (513 → 843 €) y tres RES080 (OP110, OP114 y OP115),
  en las que la FM no cuenta.

### Lo que hace el agente

Lo hace el servicio, sin un modelo detrás: los casos, las listas y los textos son código (las
plantillas de abajo). Si se quiere una ficha para que una sesión lo revise o lo lleve a mano, irá
en `.claude/agents/leads-web.md` con `model: sonnet`, como el resto del equipo (regla 246); no
está hecha.

- **Es el primer paso del COMERCIAL**, no un papel nuevo: en `equipoRoles.js` la captación sin
  expediente sigue siendo del comercial.
- **A quién escribe**: a los leads en `LEAD` que nadie atiende y que no vienen de un instalador
  partner.
  - Por el canal que eligió en el formulario (`delivery_preference`, decisión 7): solo
    WhatsApp → WhatsApp; email (solo o con WhatsApp) → email.
  - Sin elegir canal o con «que me llame un técnico» (el formulario guarda las dos cosas igual,
    como `tecnico`): email si lo dejó y, si no, WhatsApp. Al aviso a Fran le añade «que me llame un
    técnico (o no eligió canal)».
  - El WhatsApp va por la sesión de la app y con su ACK (regla 39).
- **Qué pide**: solo lo que falta para el estudio, con la lista de la casa:
  - la skill `alta-oportunidad`, el contestador y el WhatsApp de bienvenida;
  - filtrada por «lo que NO se le pregunta» (regla 168) y por la regla 161 (el patio solo si el
    bono baja de 3.000 €).
- **Con la obra hecha (desde 2024) o a medias**:
  - Pide las facturas (por las fechas), el fin de obra (el RITE, si hay aerotermia), lo que había
    antes, lo instalado con sus placas, el antes y el después de la envolvente y los CEE (PDF,
    XML y justificante).
  - **Siempre pregunta si ya cedió el ahorro a otra entidad**, porque el ahorro de una obra solo
    se cede una vez.
  - El criterio:
    [con la obra ya facturada, el CEE inicial antes de la factura](docs/conocimiento/cee/presentar-el-cee-en-el-registro-el-borrador/con-la-obra-ya-facturada-el-cee-inicial-antes-de-la-factura.md)
    (leve para el CAE, crítico para el IRPF). Además, el Convenio tiene versión EJECUTADA.
- **Duplicados (G)**:
  - Si la referencia catastral es la de otra oportunidad viva, no se le escribe y se avisa al
    comercial.
  - Si el teléfono o el email es el de otro lead del agente, va UN solo mensaje, que pregunta si
    son dos viviendas.
- **Material completo (K)**: si no queda nada que pedir, no se le escribe la lista. Pasa al
  comercial, con aviso a Fran.
- **No da cifras ni llama.** Cuando hay interés, el aviso «llamar» va a Fran. Hay interés si:
  - contesta o sube algo;
  - es una obra a medias;
  - dice que ya cedió el ahorro.

  Con el material para simular, el lead pasa al comercial, que manda la primera propuesta por la
  246 f.
- **Bono por debajo de 1.000 €** (con la cifra FM si cuenta): se le escribe igual, pero la
  llamada tiene baja prioridad y solo se hace si la pide.
- **Insistencia**:
  - R1 a los 3 días hábiles sin respuesta ni subida;
  - R2, el último, a los 5 días hábiles del R1;
  - a los 5 días hábiles del R2, «Leads web: sin respuesta» en el historial, y no se le escribe
    más.

  Va siempre por el mismo canal que el primer mensaje.

### Las plantillas

Reglas comunes:

- Tuteo, sin emojis y sin presentarse, porque el lead nos escribió primero. Nunca «ya tenemos tus
  datos».
- Firma «Un saludo, / BROKERGY».
- `{enlace}` es el de `reformaUploadService.ensureUploadLink(uuid)`, nunca escrito a mano.
- Cada lista lleva **solo** los puntos que faltan.
- Ni €/MWh, ni precio, ni la cifra de la ayuda, ni plazos. La única cifra que se repite es la
  del presupuesto que dio el lead.
- **Email y WhatsApp llevan el mismo texto**. En WhatsApp cambian tres cosas:
  - no hay asunto;
  - la línea de la subida es «Puedes mandárnoslo por aquí mismo o subirlo en este enlace:
    {enlace}»;
  - no va «si nos dejas un teléfono», porque ya lo tenemos.
- Si el lead entró hace más de 21 días, a la entrada se le añade «Perdona que no te hayamos
  escrito antes.».

**Caldera sin empezar (A con presupuesto, B sin él)**: email

```text
Asunto: Tu ayuda por la aerotermia: lo que necesitamos ({nº})

Hola {nombre}:

Sobre la solicitud que hiciste {ayer|el dd/mm} en la web para la ayuda de la aerotermia.{ Perdona que no te hayamos escrito antes.} Para prepararte el estudio necesitamos lo siguiente:

1. Una foto de la caldera en su cuarto y otra de su placa de características (la pegatina con la marca, el modelo y los datos técnicos; suele estar en un lateral o detrás de la tapa).
2. [A] El presupuesto de la obra en PDF o en foto (el de {X} € que nos indicas): ahí viene el equipo exacto, y con él el estudio sale con la cifra buena.
   [B] El presupuesto de tu instalador. Si todavía no lo tienes, pídeselo y nos lo reenvías: el estudio se hace sobre el equipo que te vayan a poner.
3. [bono < 3.000 €] Si la casa tiene patio o corral, una foto de cada pared que da a él, donde se vean sus ventanas. Las de la calle no hacen falta: esas las vemos nosotros.
4. [placas sin kW] De las placas solares que ya tienes: la potencia (en kW). Si no la sabes, una foto de la pegatina del inversor nos vale.

Puedes contestar a este correo con los archivos, o subirlos aquí: {enlace}

[sin instalador] Si todavía no tienes instalador, aquí puedes ver instaladores que trabajan con nosotros y elegir tú el que quieras: {enlace del escaparate}

Un aviso importante: la obra puede empezar cuando quieras, pero hasta que no te avisemos de que el certificado energético de partida está presentado, que no te emitan la factura definitiva (un anticipo sí puede).

[sin teléfono] Y si nos dejas un teléfono, te llamamos y lo vemos en cinco minutos.

El estudio no tiene coste ni compromiso, y no tienes que adelantar nada.

[la vía FM cuenta] Un consejo mientras tanto: descarga y guarda ya las facturas de la luz del 1 de noviembre de 2025 al 31 de marzo de 2026, las del invierno pasado (no las de este invierno). Aún no sabemos seguro si te harán falta, pero si llega el caso y la obra empieza antes de abril de 2027, son esas las que piden, y las compañías solo dejan descargarlas durante un tiempo. Si la obra empezara más tarde, serían las de este invierno, y ya te lo diríamos.

Un saludo,
BROKERGY
```

**La misma, por WhatsApp (lead sin email)**

```text
Hola {nombre}:

Sobre la solicitud que hiciste {ayer|el dd/mm} en la web para la ayuda de la aerotermia.{ Perdona que no te hayamos escrito antes.} Para prepararte el estudio necesitamos lo siguiente:

1. Una foto de la caldera en su cuarto y otra de su placa de características (la pegatina con la marca, el modelo y los datos técnicos; suele estar en un lateral o detrás de la tapa).
2. [A] El presupuesto de la obra en PDF o en foto (el de {X} € que nos indicas): ahí viene el equipo exacto, y con él el estudio sale con la cifra buena.
   [B] El presupuesto de tu instalador. Si todavía no lo tienes, pídeselo y nos lo reenvías: el estudio se hace sobre el equipo que te vayan a poner.
3. [bono < 3.000 €] Si la casa tiene patio o corral, una foto de cada pared que da a él, donde se vean sus ventanas. Las de la calle no hacen falta: esas las vemos nosotros.

Puedes mandárnoslo por aquí mismo o subirlo en este enlace: {enlace}

[sin instalador] Si todavía no tienes instalador, aquí puedes ver instaladores que trabajan con nosotros y elegir tú el que quieras: {enlace del escaparate}

Un aviso importante: la obra puede empezar cuando quieras, pero hasta que no te avisemos de que el certificado energético de partida está presentado, que no te emitan la factura definitiva (un anticipo sí puede).

El estudio no tiene coste ni compromiso, y no tienes que adelantar nada.

[la vía FM cuenta] Un consejo mientras tanto: descarga y guarda ya las facturas de la luz del 1 de noviembre de 2025 al 31 de marzo de 2026 […] (igual que en el email).

Un saludo,
BROKERGY
```

Variantes de las dos:

- **Si ya subió algo**, empieza así: «Gracias por las fotos que nos has subido para la ayuda de
  la aerotermia. Para preparar tu estudio solo nos falta:».
- **Si lo único que falta es el presupuesto**, se añade: «Si no lo encuentras, no te preocupes:
  con lo que nos has mandado te preparamos el estudio igualmente y lo ajustamos después».
- **Con dos solicitudes del mismo teléfono (G)**, tras la entrada va: «Vemos que hiciste dos
  solicitudes el mismo día, cada una con una dirección distinta. Si son dos viviendas, mándanos
  lo de cada una diciéndonos de cuál es; si es la misma casa, dínoslo y las juntamos».

**El invierno de las facturas de la luz (vía FM)**: cuenta el del 1/11 al 31/3 ANTERIOR al
inicio de la obra
([la consulta](docs/conocimiento/consultas/res060fc-vivienda-habitual-y-requisitos-del-fc.md)).

- Para una obra que empieza entre el 1/4/2026 y el 31/3/2027, es el del 1/11/2025 al 31/3/2026,
  el «invierno pasado» de diciembre de 2026, no el que está en curso. Por eso el texto da las
  fechas exactas y no «de noviembre a marzo».
- El agente las calcula con la fecha del envío. Si la obra empieza a partir de abril de 2027, el
  invierno pasa a ser el de 2026-27.
- Con la obra ya empezada desde el 22/03/2026, el texto pide las facturas «del invierno anterior
  a que empezara la obra». Si empezó a partir de abril de 2026, da las fechas del 1/11/2025 al
  31/3/2026.
- No va nunca si la vía FM no cuenta: segunda residencia, biomasa, reforma (RES080) u obra
  empezada antes del 22/03/2026.

**Reforma sin empezar (C)**

Va con el asunto «Tu ayuda por la reforma: lo que necesitamos ({nº})». La entrada nombra la obra,
por ejemplo «el aislamiento de las paredes y las ventanas». La lista lleva solo lo que falte de
esto:

- la caldera y su placa, si entra la aerotermia y la calefacción no es eléctrica;
- una foto de cada fachada con sus ventanas y una ventana de cerca;
- la cubierta o el suelo, si entran en la obra;
- «Los presupuestos de cada parte ({partes}). Si alguno aún no lo tienes, mándanos los que haya
  y el resto cuando lleguen».

El final es el mismo que en la plantilla de caldera, sin la línea FM (regla 249).

**Obra ya hecha desde 2024 (D caldera, E reforma)**

```text
Asunto: Tu obra ya hecha: lo que necesitamos para ver si entra ({nº})

Hola {nombre}:

Sobre la solicitud que hiciste {ayer|el dd/mm} en la web.{ Perdona que no te hayamos escrito antes.} Como la obra ({obra}) ya está hecha, antes de nada tenemos que comprobar que se puede tramitar. Para eso necesitamos:

1. Las facturas de la obra, todas: con la primera y la última vemos las fechas.
2. [con aerotermia] Cuándo terminó la obra. Si el instalador te dio el certificado de la instalación térmica (el «RITE»), mándanoslo: lleva la fecha.
   [sin aerotermia] Cuándo terminó la obra (el día aproximado nos vale; si te dieron algún certificado de final de obra, mándanoslo).
3. [con aerotermia] Lo que había antes: una foto de la caldera antigua y de su placa de características, aunque sea del móvil y de antes de quitarla. Si no la tienes, dinos la marca, el modelo y el combustible.
4. [con aerotermia] Lo que se ha instalado: fotos de la unidad exterior de la aerotermia y de la interior (o del depósito), con sus placas de características.
5. [envolvente] Las fotos de antes y de después de {las paredes y las ventanas} que nos dices que tienes. [paredes] Si tienes alguna de durante la obra del aislamiento, también.
6. [dijo que tiene los dos CEE] Los dos certificados energéticos que nos dices que tienes, el de antes y el de después de la obra: los PDF y, si te los dieron, los ficheros XML, con el justificante de registro de cada uno.
   [si no] Si se hizo un certificado energético antes de la obra, o después, mándanoslo (el PDF y, si lo tienes, el fichero XML).

Puedes contestar a este correo con los archivos, o subirlos aquí: {enlace}

Y una pregunta importante: ¿has firmado ya con alguna empresa, o con tu instalador, algún documento para ceder o vender el ahorro de energía de esta obra (lo que se llama «certificados de ahorro energético» o CAE)? El ahorro de una obra solo se puede ceder una vez: si ya lo has firmado con otra entidad, nosotros no podemos tramitarlo, y es mejor saberlo ahora.

[sin teléfono] Y si nos dejas un teléfono, te llamamos y lo vemos en cinco minutos.

[la vía FM cuenta, obra empezada desde el 22/03/2026] Un consejo mientras tanto: busca y guarda las facturas de la luz del invierno anterior a que empezara la obra, del 1 de noviembre al 31 de marzo (si empezó a partir de abril de 2026, son las del 1 de noviembre de 2025 al 31 de marzo de 2026). […]

Un saludo,
BROKERGY
```

Lo que ya está subido no se pide: facturas, RITE o fin de obra, las unidades de la aerotermia,
las fotos de después y los CEE.

**Obra a medias (F)**: lleva además el aviso «llamar» URGENTE a Fran.

```text
Hola {nombre}:

Sobre la solicitud que hiciste {ayer|el dd/mm} en la web para la ayuda por la obra ({obra}).{ Perdona que no te hayamos escrito antes.} Lo más urgente: que no te emitan ninguna factura más, ni la definitiva, hasta que te avisemos. Antes hay que hacer el certificado energético de cómo estaba la casa, y tiene que ir antes de la factura.

Para eso necesitamos:

1. [caldera] Una foto de la caldera en su cuarto (si ya la habéis quitado, la que tengas de antes) y otra de su placa de características (la pegatina con la marca, el modelo y los datos técnicos; suele estar en un lateral o detrás de la tapa).
2. [envolvente] Lo que falte de antes: fachadas con sus ventanas, la cubierta o el suelo, tal como están ahora.
3. Qué parte de la obra está ya hecha y qué falta.
4. Los presupuestos de cada parte y, si ya te han hecho alguna factura o te han pedido un anticipo, también, con su fecha.

Puedes mandárnoslo por aquí mismo o subirlo en este enlace: {enlace}

Y una pregunta importante: ¿has firmado ya con alguna empresa, o con tu instalador, algún documento para ceder o vender el ahorro de energía de esta obra […]?

Un saludo,
BROKERGY
```

**Primer recordatorio (R1)**: a los 3 días hábiles. En email, «Re: …» en el mismo hilo.

```text
Hola {nombre}:

Te escribimos otra vez por lo de la aerotermia ({nº}). Para prepararte el estudio nos sigue faltando:

1. … (la misma lista, recalculada con lo que haya subido)

Puedes contestar a este correo con los archivos, o subirlos aquí: {enlace}

En cuanto lo tengamos, te lo preparamos. Y si ya no te interesa, dínoslo sin problema y no te escribimos más.

Un saludo,
BROKERGY
```

**Segundo y último recordatorio (R2)**: a los 5 días hábiles del R1.

```text
Hola {nombre}:

Te escribimos por última vez por tu solicitud de la ayuda ({nº}). Si todavía te interesa, contesta a este mensaje o sube lo que te pedíamos aquí: {enlace}

Si no, damos tu solicitud por cerrada. Y si más adelante haces la obra, escríbenos antes de empezar y lo retomamos.

Un saludo,
BROKERGY
```

A los 5 días hábiles del R2, se cierra con «Leads web: sin respuesta» en el historial.

**Ya cedió el ahorro (Z): borrador para Fran, no sale solo**

```text
Hola {nombre}:

Gracias por contestar tan claro. Si ya firmaste la cesión del ahorro de esta obra con otra entidad, nosotros no podemos tramitarlo: el ahorro de una obra solo se puede ceder una vez, y ya está comprometido.

Si tienes a mano lo que firmaste y quieres que le echemos un vistazo, mándanoslo y te decimos si es eso o es otra cosa (a veces es solo un presupuesto con la ayuda descontada, y eso no cuenta como cesión).

Y si más adelante haces otra obra en casa (ventanas, aislamiento, aerotermia), escríbenos antes de empezar y lo vemos.

Un saludo,
BROKERGY
```

**Obra terminada antes de 2024 (M): borrador para Fran, no sale solo**

```text
Hola {nombre}:

Gracias por tu solicitud. Nos indicas que la obra terminó antes de 2024, y por desgracia las ayudas por ahorro de energía solo se pueden pedir para obras terminadas desde 2024, así que esta no podemos tramitarla.

Si más adelante haces otra obra en casa (ventanas, aislamiento, aerotermia), escríbenos antes de empezar y lo vemos.

Un saludo,
BROKERGY
```

Lo que no es una obra que tramitemos va con la misma forma: «Lo que nos cuentas ({lo que pide})
no es una obra que podamos tramitar con los certificados de ahorro energético…».

**El aviso «llamar» (a Fran)**

```text
LLAMAR · {nº} · {nombre} · [teléfono de la ficha]
Pidió el {fecha} por la web. Caldera de {combustible} por aerotermia, {emisor}, {presupuesto}. {Placas}. {Bono social}.
Bono estimado: {€}{ (por la vía FM, {€ FM})}{; por debajo de 3.000: CEE inicial antes de la propuesta}.
Ha subido: {lo subido} ({n} ficheros).
{Email|WhatsApp} del agente: {fecha}. Le pide: {lo que falta, corto}.
Por qué llamar: {la señal}.
Qué hablar: si ya tiene instalador y presupuesto, cuándo quiere empezar, y que no le emitan la factura definitiva hasta tener el CEE inicial.
```

### Cómo está hecho (05/12/2026, en local)

**Ficheros**

- [services/leadsWeb.js](implementation/backend/services/leadsWeb.js): el agente. Clasifica,
  redacta, reclama, envía, vigila las señales y avisa. Nunca lanza: una vuelta que falla se
  apunta y espera a la siguiente. Patrón de `esperasWhatsapp.js`.
- [routes/leadsWeb.js](implementation/backend/routes/leadsWeb.js), montada en `/api/leads-web`
  desde `server.js`, que además llama a `start()` al arrancar:
  - `GET /resumen` y `GET /estado` (`staffOnly`): el estado del agente y la tabla, para el repaso;
  - `POST /vuelta` (`staffOClaveInterna`, regla 102): una vuelta a mano. Con `seco: true` no
    escribe ni envía nada y devuelve los textos; con `seco` y `todo`, sin topes ni horario;
  - `POST /excluir` (`staffOClaveInterna`): saca un lead del agente (fila `EXCLUIDO`).
- [services/uploadNotifier.js](implementation/backend/services/uploadNotifier.js): al subir el
  lead algo por su enlace, llama a `cerrarPorSubida` (solo en modo real).
- [scripts/leads_web_schema.sql](implementation/backend/scripts/leads_web_schema.sql): la tabla,
  la RPC `oportunidad_historial_append` y el índice de la lista.
- `routes/landing.js`, `services/leadService.js` y `routes/oportunidades.js`: guardan y conservan
  `delivery_preference` (decisión 7).
- [scripts/test_leads_web.js](implementation/backend/scripts/test_leads_web.js): la prueba, con
  una base y unos envíos falsos (no toca la red).

**Cada vuelta** (cada 15 minutos, `LEADS_WEB_CADA_MIN`):

1. Lee sus filas y la lista ligera de los leads web: solo escalares y subcampos, nunca
   `datos_calculo` entero (regla 22).
2. Cierra (`CERRADO`) las filas cuya oportunidad ya no es `LEAD`, y pasa a `ERROR` una `ENVIANDO`
   de más de una hora (se quedó a medias).
3. Vuelve a mirar el ACK de los WhatsApp en `PENDIENTE_ACK` (regla 39).
4. Con `LEADS_WEB_IMAP=true`, lee en solo lectura la bandeja de entrada del buzón de envío
   (`SMTP_USER`) buscando correos de los leads.
5. Señales de quien espera: un WhatsApp entrante de su teléfono, un fichero subido más que al
   escribirle, o un correo suyo. Cualquiera pasa la fila a `INTERES` y manda el «llamar» a Fran,
   una sola vez.
6. Clasifica los demás y hace, en este orden: las obras a medias (F), los recordatorios que tocan,
   los nuevos (los más recientes primero) y los avisos internos (K, M, G).

**Un lead, un mensaje**: la fila de `leads_web_contactos` (índice único por oportunidad) se crea
en `ENVIANDO` ANTES de enviar. Si otra vuelta ya la creó, el insert falla y no se escribe dos
veces.

**Estados de la fila**: `ENVIANDO` (tomada) · `PENDIENTE_ACK` (WhatsApp sin ACK) · `ESCRITO`
(esperando) · `INTERES` (ha dado señales) · `RELEVO` (material completo, al comercial) ·
`PARA_FRAN` (lo decide Fran: M, la misma vivienda) · `EN_OTRO` (mismo contacto que otra fila) ·
`SIN_RESPUESTA` (dos recordatorios sin nada) · `CERRADO` (dejó de ser `LEAD`) · `EXCLUIDO` (a mano)
· `ERROR`.

**Modo COPIA** (el de por defecto al encender):

- El mensaje del lead va a `LEADS_WEB_PRUEBA` (emails o teléfonos, separados por comas) o, sin
  ella, al grupo de Fran (`LEADS_WEB_AVISOS`, `ASISTENTE_WHATSAPP_GRUPO` o
  `WHATSAPP_ADMIN_CHAT`). El email lleva delante del asunto «[COPIA LEADS WEB]».
- No escribe en el historial de la oportunidad ni programa recordatorios.
- La fila queda con `modo = 'copia'`. Al pasar a REAL, esa fila se vuelve a reclamar y el lead
  recibe su primer mensaje de verdad, una vez.

**Modo REAL** (`LEADS_WEB_MODO=real`):

- Escribe al lead. La línea del historial («Leads web: …») va por la RPC
  `oportunidad_historial_append`, que solo añade a `historial` y no pisa el autoguardado ni
  `reforma_uploads`.
- R1 a los 3 días hábiles, R2 a los 5 hábiles del R1 y `SIN_RESPUESTA` a los 5 hábiles del R2. El
  R1 por email va con «Re: » y el mismo asunto.

**Topes** (decisión 8 pendiente; cambiables por variable): 2 por vuelta
(`LEADS_WEB_TOPE_VUELTA`), 5 a la hora (`LEADS_WEB_TOPE_HORA`) y 20 al día (`LEADS_WEB_TOPE_DIA`),
sumando los dos canales, solo de 7 a 21 h de lunes a viernes. El buzón de Hostinger tiene una
cuota de unos 100 envíos en 24 h que comparte con las propuestas. Con 22 mensajes, el arranque
ocupa unas 5 horas del primer día hábil.

**Variables**

| Variable | Para qué |
|---|---|
| `LEADS_WEB_ENABLED` | `true` solo en el VPS. En el `.env` local, apagada (`CLAUDE.md`) |
| `LEADS_WEB_MODO` | `real` para escribir al lead; cualquier otra cosa es copia |
| `LEADS_WEB_PRUEBA` | Destino de las copias (emails o teléfonos) |
| `LEADS_WEB_AVISOS` | El chat de los avisos a Fran, si no es el del asistente |
| `LEADS_WEB_EXCLUIR` | Números de oportunidad que no se tocan (26RES060_OP479) |
| `LEADS_WEB_IMAP` · `LEADS_WEB_IMAP_HOST` | Leer la bandeja de entrada para ver respuestas y conversaciones |
| `LEADS_WEB_ESCAPARATE_URL` | La línea del escaparate; sin ella no va |
| `LEADS_WEB_TOPE_*` · `LEADS_WEB_CADA_MIN` | Topes y cadencia |

**Lo que se sabe que no cubre**

- **Conversaciones por email fuera de la bandeja de entrada del buzón de envío** (el caso de la
  OP479): el agente no las ve. Se excluye a mano.
- **El hilo del R1 por email** se hace solo con «Re: » y el asunto, sin `In-Reply-To`: algún
  cliente de correo lo puede enseñar aparte.
- **Una escritura que reescriba `datos_calculo` entero** después de la RPC puede perder la línea
  del historial. Es de los otros escritores, no del agente, y ya pasaba antes.

**Pruebas**: `node implementation/backend/scripts/test_leads_web.js` recorre el canal, los casos,
los textos (sin emojis, sin presentarse, sin «ya tenemos tus datos», firma BROKERGY), apagado, en
seco (cero escrituras y cero envíos), cuatro vueltas en copia (los topes, el horario, nada al
lead) y el modo real (el envío, la RPC, R1 y R2, las señales y la exclusión).

**Lo que queda fuera del agente**

- **Publicar el escaparate de instaladores** (decisión 11). Hoy no hay URL pública:
  `brokergy.es/instaladores/` es la página para captar instaladores, no para que el cliente elija
  uno.
- Que `equipo.js entradas` enseñe estos leads como «leads-web». Tras tocarlo:
  `test_equipo_roles.js`.

### El WhatsApp automático al entrar el lead (decisión 9, hecho en local)

`services/leadMessages.js` arma el WhatsApp que recibe el lead al terminar el formulario. Llevaba
emojis y una presentación: «Te escribimos de BROKERGY, partner energético de…».

- Desde el 05/12/2026, en local y sin commit, va sin emojis y sin presentación, porque el lead
  nos escribió primero.
- Se comprobaron las cuatro variantes (suelta y completa, con presupuesto y sin él): ningún
  emoji, ninguna presentación.

### La letra (h) que se propone para la regla 246 (NO está en la regla)

El texto, tal como entraría en la lista cerrada de la regla 246 (`.claude/rules/claude-automatizacion.md`,
detrás de «…«Pedir lo que falta» (regla 262)»). Lo añade Fran, o una sesión con su «sí»:

> (h) **el primer mensaje a un LEAD DE LA WEB y sus dos recordatorios** (Fran, {fecha del «sí»}),
> solo por el agente de los leads web ([services/leadsWeb.js](implementation/backend/services/leadsWeb.js))
> y solo cuando Fran lo pase a REAL (`LEADS_WEB_MODO=real`; nace apagado y, encendido, en COPIA:
> todo le llega a él): un mensaje por lead con lo que le falta, por el canal que eligió en el
> formulario, con sus topes (2 por vuelta, 5 a la hora, 20 al día, de 7 a 21 h L–V); lo que no es
> un mensaje (material completo, obra de antes de 2024, la misma vivienda que otra, una respuesta)
> va a Fran.

Lo que la letra deja fuera, a propósito: cifras, precio y llamadas (el agente no los da nunca), y
el «no podemos» (M) y la cesión ya firmada (Z), que son borradores para Fran.

Antes del modo real, una semana en modo copia.

### Del encendido al modo real

1. ~~Ejecutar el SQL en Supabase~~: hecho el 05/12/2026. Sin la tabla, cada vuelta acabaría en
   `ok: false` con el error y no enviaría nada.
2. ~~Commit, push y deploy~~: 03bff3ea, desplegado el 05/12/2026.
3. ~~`.env` del VPS en copia~~: hecho el 05/12/2026 (ver «Estado»). Sin `LEADS_WEB_PRUEBA` ni
   `LEADS_WEB_IMAP`.
4. **Una semana en copia**, desde el lunes 07/12/2026, mirando lo que llega a Fran.
5. **La letra (h)** en la regla 246 y **la decisión 8** (buzón y topes). Con las dos, y solo
   entonces, `LEADS_WEB_MODO=real` (con respaldo del `.env` y `--force-recreate backend`).

Apagarlo: `LEADS_WEB_ENABLED=false` (o quitar la línea) y `docker compose up -d --force-recreate
backend`.

Y aparte, sin parar el arranque:

- **La URL del escaparate de instaladores** (decisión 11): `LEADS_WEB_ESCAPARATE_URL`. Mientras no
  exista, la línea no va.
- **La FM en el umbral de un RES080**: por defecto no cuenta (regla 249). ¿Se mantiene?
