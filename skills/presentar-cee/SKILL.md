---
name: presentar-cee
description: 'PRESENTA un CEE (certificado de eficiencia energética) en el Registro de CASTILLA-LA MANCHA (sede de la JCCM, procedimiento 020264 · SIACI SJM3) sin que el usuario toque el PC: se identifica con su certificado electrónico, rellena el formulario con el borrador de la app, adjunta el PDF firmado, el XML y el .cex, paga la tasa con la tarjeta guardada en Chrome, firma y envía con AutoFirma, y sube a la app el justificante de registro (marca la fase REGISTRADA con la fecha leída) y el recibo de la tasa; después recoge en notifica.jccm.es la ETIQUETA y las resoluciones y las guarda en su sitio. Úsalo con "presenta el CEE de 2026CEE_64", "registra el certificado de 26RES060_221", "presenta los CEE pendientes", "¿qué CEE hay sin registrar?", "descarga la etiqueta de NNN". Lo único que hace el usuario es decir SÍ al pago en el chat y autorizarlo en la app de su banco. Necesita Claude en Chrome, AutoFirma y el certificado en Windows. Solo CLM; nunca presenta lo encargado a otra persona sin preguntar.'
---

# Presentar un CEE en el Registro de la JCCM

Lleva un CEE con el visto bueno dado hasta el **número de registro**, y lo deja guardado en la app. Es
lo que hacía una persona con el popup «📄 Presentar el CEE» delante: aquí lo hace Claude en el Chrome
del usuario, con su certificado.

- **Solo Castilla-La Mancha** (procedimiento 020264 · SIACI SJM3). Fuera de CLM `preparar` lo dice y para.
- **El pago se confirma UNA vez y AL PRINCIPIO, no a mitad** (decisión del usuario, 15/10/2026: «no
  quiero que se pare»). En cuanto pide presentar, y antes de abrir la sede, un mensaje con cada
  expediente, su titular, la tasa y la tarjeta: *«Presento 2026CEE_65 (titular) y pago 16,39 € con la
  Mastercard ••XXXX. ¿Sí?»* (varios: uno por línea, y un sí para la lista). Con ese sí se hace TODO
  seguido, pago incluido, sin volver a preguntar; lo único que queda en manos del usuario es el **3DS
  en la app del banco**: si no lo autoriza, es que no quiere pagar, y se para ahí. Sin ese sí explícito
  (expediente + importe) no se pulsa «Pagar y enviar»: lo exigen las reglas de Claude y el clasificador
  de Claude Code, que bloqueó el pago de 2026CEE_64 con un «sí, presenta» genérico. Nunca se escribe un
  número de tarjeta: se usa la tarjeta **guardada en Chrome**, la que diga el usuario.
- **Solo se presentan los CEE de la CASA** (Fran o el Agente IA): los de un técnico de fuera los
  presenta él; `pendientes` los lista aparte («LOS PRESENTA SU TÉCNICO») y `preparar` da NO LISTO.
- **Lo encargado a otra persona no se presenta sin preguntar**: si lo presentan los dos, se paga
  la tasa dos veces. `pendientes` dice si queda un encargo antiguo sin cerrar.
- **⛔ Con la obra ya FACTURADA, el CEE inicial no se presenta sin comprobar la fecha** (Fran,
  06/11/2026; el 30/11: «esto es muy importante»). Tiene que ir firmado y visitado ANTES de la factura
  DEFINITIVA (las fotos de la obra y las facturas de anticipo no cuentan) y con el mes de registro
  abierto. **Al pedir que se
  presente, el AVISO sale siempre que haya una factura de por medio**: ✓ si va antes, y si no, ⛔ con
  «hay que modificar la fecha y volver a firmarlo». `preparar` da NO LISTO con la ventana de fechas
  posibles y **se le pregunta a Fran**. Un CEE ya firmado nunca se re-fecha por cuenta propia.
  Si `preparar` no dice nada de la factura (versión sin la comprobación), míralo tú: las facturas
  del expediente frente a la firma y la visita del `.xml`. Es, sobre todo, por el IRPF del cliente: la deducción de la DA 50ª LIRPF pide el CEE inicial expedido antes del inicio de las obras (Fran, 15/11/2026). Ver [comun/cee-inicial-obra-facturada.md](comun/cee-inicial-obra-facturada.md).
- **Local = producción**: `devuelto --escribir` sube a Drive y marca REGISTRADO de verdad.
- **⛔ UN CEE SE PRESENTA UNA SOLA VEZ: lo pagado y lo enviado se SELLA en la app EN EL MOMENTO**
  (Fran, 15/11/2026). El 13/11 el 26RES060_206 final se registró (4587339/2026) pero la sede devolvió el
  justificante en blanco, la app siguió diciendo «sin registrar» y al día siguiente otra sesión, desde el
  otro PC, lo presentó OTRA vez: dos inscripciones y dos tasas. Por eso, siempre, con
  `presentar_cee.js sede` (paso 7.0, 7.6 y 8.3): **(a)** justo ANTES de pagar, la puerta `sede <nº>`
  (lee la BD en ese instante; si dice ERROR no se paga); **(b)** en cuanto está pagado, `sede <nº> --tasa
  <046> --escribir`; **(c)** en cuanto la sede da el número, `sede <nº> --registro <n/aaaa> --fecha
  --hora --escribir`, ANTES de intentar bajar el justificante. El sello vive en Supabase: lo ven todos los
  PC y todas las sesiones, `pendientes` lo saca de la lista y `preparar` da NO LISTO. **Si no se puede
  sellar, se para y se le dice al usuario.** Y **nunca se acaba un turno con algo registrado o pagado
  que la app no sepa**: si el justificante falla, el sello basta y se dice en el informe.
- Todo corre en el PC del usuario: los scripts por la shell (en Cowork, por Desktop Commander, ver
  [comun/entorno.md](comun/entorno.md)) y el navegador por **Claude en Chrome**.

## 0. Antes de nada: el montaje (una vez por PC)

La sede llama a AutoFirma sin decirle con qué certificado firmar, y AutoFirma abre su ventana para
elegirlo, que el navegador no puede pulsar; en el almacén de Windows hay certificados de varias
personas. Se resuelve **fijando el certificado por HUELLA**: la llamada lleva
`filters=thumbprint:SHA1:<huella>` + `headless=true` —los mismos parámetros que usa la librería de la
sede— y AutoFirma firma **sin ventana** con ese certificado y ningún otro. Lo ponen dos scripts que deja
`preparar`: `certificado.js` (se pega antes de la firma de IDENTIFICARSE) y `enviar.js` (se pega EN VEZ
de pulsar «Enviar»: esa firma la lanza la página que devuelve la sede, y solo así le llega el filtro).
Vale en cualquier PC con AutoFirma y el certificado personal en Windows: **ya no hace falta Firefox**.
Detalle: [referencia/montaje.md](referencia/montaje.md).

**El usuario no toca nada** (decisión de Fran, 27/10/2026: «todos los clics los debes hacer tú; yo solo
autorizo en la app del banco»). Los avisos de la sede se aceptan con `escritorio.ps1 aviso`, que pulsa
«Aceptar» por la accesibilidad de Windows sin traer la ventana delante; la tarjeta de Redsys, con el ratón
real tras `escritorio.ps1 frente`. No le pidas que acepte un aviso ni que elija la tarjeta.

```powershell
powershell -ExecutionPolicy Bypass -File implementation\backend\scripts\presentar_cee\comprobar_montaje.ps1 -Titular <APELLIDO1_APELLIDO2>
```

Tiene que acabar en **MONTAJE LISTO**. Si no, para y di qué falta: sin él, la firma no sale sola.

Si el CEE aún no está firmado (no hay `{nº} – CEE INICIAL_fdo.pdf`) y el usuario lo ha dado por válido,
primero `node scripts/firmar_cee.js <nº> --escribir` (ver la skill `generar-cee-inicial`): firma con el
certificado de representante de Brokergy, sin ventanas, en la última página. **Antes de firmar un CEE
INICIAL, siempre la comprobación de la economía** (bono al cliente ≥ el de la oportunidad, beneficio a
160 €/MWh ≥ 2.000 €; si no, no se firma ni se presenta): ver
[comun/firmar-cee-economia.md](comun/firmar-cee-economia.md). **Y si la obra ya está facturada,
`firmar_cee.js` no firma un inicial fechado después de la factura** (o fuera del mes de registro):
dice la ventana de fechas posibles y se le pregunta a Fran
([comun/cee-inicial-obra-facturada.md](comun/cee-inicial-obra-facturada.md)).

## 1. Qué hay que presentar

```bash
cd implementation/backend
node scripts/presentar_cee.js pendientes
```

Mismo criterio que el radar del parte («con tu visto bueno y sin registrar»): fase REVISADO, sin fecha
de registro. Ordenado por **plazo** (un mes desde la firma; pasado el mes hay que volver a emitir el
certificado). Si el usuario pide uno concreto que no sale aquí, dilo antes de seguir.

Los CEE INICIALES cuyo expediente ya tiene factura salen además en el bloque **«CON LA OBRA YA
FACTURADA»**: ✓ si van firmados y visitados antes de la primera factura y en plazo, ⛔ si no, con la
fecha de obra, la firma y la ventana («firmable del … al …» o «SIN fecha posible»). Los ⛔ no se
presentan hasta que Fran decida (sección 2).

## 1b. La confirmación (la ÚNICA pregunta)

Con la lista de lo que se va a presentar delante (y después de `preparar`, que dice si está LISTO),
pide el sí del pago tal y como se describe arriba: expediente, titular, 16,39 € (la Tarifa 18.1; si
la sede dice otro importe, se para) y la tarjeta. La tarjeta por defecto es la que el usuario dijo la
última vez (está en la memoria del proyecto, no en esta skill). A partir del sí, no se pregunta nada.

## 2. Prepararlo (solo lee)

```bash
node scripts/presentar_cee.js preparar 2026CEE_64            # --fase final para el CEE final
```

Compone el MISMO borrador del popup y deja en `scratch/presentar-cee/<nº>_<fase>/`:

- `plan.json`: lo que se teclea (por `name` del formulario), los adjuntos con su categoría y los avisos.
- `rellenar.js`: el código que rellena el formulario en la pestaña de la sede.
- `certificado.js`: el que fija el certificado para la firma de IDENTIFICARSE. La línea **«Firma en la
  sede:»** dice cuál es (nombre, emisor, caducidad). Si no lo encuentra, `⛔` y NO LISTO.
- `enviar.js`: el que ENVÍA la solicitud con el certificado fijado (paso 8), en lugar del botón «Enviar».
- Los ficheros bajados de Drive **con su nombre ORIGINAL**: la sede pone ella sola el NIF delante
  (con el NIF ya puesto quedan `NIF_NIF_…`).

Lee los **AVISOS**. «Sexo supuesto por el nombre» es normal (decisión del usuario: si la ficha no lo
dice, se supone; fallar no es grave). «Falta en Drive» o «NO LISTO» → para y dilo. Las fechas de
**emisión** y de **visita** se declaran las del XML (las que compara la sede) y, si la app dice otra,
`preparar` lo avisa: díselo al usuario en el informe final para que corrija la app.

**El REPRESENTANTE (apartado 02) es quien FIRMA el CEE, nunca el AGENTE IA** (26RES060_189,
19/10/2026). Los CEE que hace el Agente IA lo dejan asignado en la barra, pero él no firma: siempre
hay un certificador real detrás. **Si el usuario no dice nada, es Fran** (su ficha de certificador,
la del técnico por defecto de `cee_inicial.js`) y `preparar` lo avisa: «El certificado lo tiene
asignado AGENTE IA, que no firma: en el 02 va FRANCISCO JAVIER MOYA LÓPEZ». Si lo firma otro, se le
pregunta al usuario y se repite con `--certificador <id_empresa | NIF | trozo del nombre>`. Comprueba
la línea **«Representante:»** de la salida: nombre, NIF y la dirección TROCEADA (tipo de vía, nombre,
nº, planta, puerta, CP y municipio), que la sede exige casilla a casilla. Si falta alguna, `preparar`
dice «Faltan datos obligatorios: …REPR…» y NO LISTO: sin ellas la sede no deja «Pagar y enviar» («En
02 Representante: Cumplimente los campos obligatorios»). Un técnico de verdad sin NIF o sin dirección
NO se sustituye por Fran: se completa su ficha en Prescriptores.

**«⛔ CERTIFICADO INCOMPLETO» → NO se presenta, nunca** (26RES060_195, 19/10/2026): `preparar`
valida el XML con `xml2cert` y, si no valida, el PDF lleva la marca de agua «certificado incompleto»
y el Registro lo rechazaría con la tasa ya pagada. Para y díselo al usuario con el motivo. Si avisa
de que no lo ha podido validar en este equipo, **abre el PDF** y mira que no lleve la marca antes de
seguir. `xml2cert` valida con Java: sin `java` en el PATH usa solo el de AutoFirma; si dijera «program
not found», es que no hay ninguno (no que el CEE esté mal). Ver [comun/cee-incompleto.md](comun/cee-incompleto.md).

**«⛔ OBRA YA FACTURADA» → NO se presenta sin el «sí» de Fran** (regla de Fran, 06/11/2026): el
expediente ya tiene una factura (o inicio de actuación del CIFO, o pruebas del RITE) y el CEE inicial
está firmado o visitado ese día o después, o hace más de un mes. `preparar` lo pone el PRIMERO de los
avisos, el plan queda NO LISTO y la línea siguiente dice la **ventana** de fechas con que se puede
firmar hoy y una **propuesta**, o que no hay ninguna. Para, enséñale a Fran esas líneas y pregúntale.
Con su «sí» a una fecha, se re-fecha y se vuelve a firmar con los pasos de
[comun/cee-inicial-obra-facturada.md](comun/cee-inicial-obra-facturada.md) (`cee_inicial.js fechas` →
`calificar` → `listo` → `firmar_cee.js`) y se prepara otra vez. `--factura-revisada` solo si él lo dice
para ESE expediente. Si dice ✓ «Obra ya facturada… ANTES, y en plazo», se sigue normal.

## 3. El vigilante, en segundo plano

```powershell
powershell -ExecutionPolicy Bypass -File implementation\backend\scripts\presentar_cee\vigilante_autofirma.ps1 -Segundos 1800 -Veces 5
```

Lánzalo en segundo plano ANTES de abrir la sede. Es la red de seguridad: **nunca acepta nada**. Con
`certificado.js` puesto, AutoFirma no enseña ninguna ventana; si aun así sale «Diálogo de seguridad del
almacén …», esa llamada iba SIN el filtro (la página se había recargado), y el vigilante la **cancela**
con Escape y escribe `CANCELADO_SIN_FILTRO`. Entonces: vuelve a pegar `certificado.js` y repite esa
firma. Lo normal es que no diga nada.

## 4. Abrir la sede e identificarse

0. **Sesión limpia.** La sede guarda la solicitud en la cookie `PHPSESSID` y, sin cerrar Chrome, al
   volver enseña la ANTERIOR ya registrada (pasó con 26RES060_221: salió el resultado de 2026CEE_64).
   Si al abrir aparece «Este es el número de registro…» de otra, NO toques nada: borra la cookie desde
   la página y vuelve a entrar:
   `for (const p of ['/','/administracion_electronica','/administracion_electronica/formularios','/administracion_electronica/formularios/']) { document.cookie='PHPSESSID=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path='+p; document.cookie='PHPSESSID=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path='+p+'; domain=.jccm.es'; }`
   Y lo mismo al TERMINAR cada solicitud, antes de cerrar la pestaña.
1. En UN `browser_batch` de Claude en Chrome: `navigate` a
   `http://www.jccm.es/administracion_electronica/formularios/SJM3.phtml?SER_ID=JM3&PROC=JM3&FIRMA=S` y,
   a continuación, `javascript_tool` con el contenido de `certificado.js` (tiene que devolver `OK:
   certificado fijado…`). Va en el mismo lote porque la página «Validando componentes» lanza la **firma
   de identificación** a los 3 s de cargar (`setTimeout(firmarTextoB64, 3000)`): con el filtro puesto,
   AutoFirma firma sola y la sede entra. Si el vigilante dice `CANCELADO_SIN_FILTRO` (el filtro llegó
   tarde), la página enseña «No se ha podido iniciar la sesión»: pega otra vez `certificado.js` y
   ejecuta `firmarTextoB64()` en la página.
2. Si sale **«Realizar Solicitud»**, púlsalo (en 2026CEE_64 el formulario se abrió directamente, sin él). Si salta un `alert` («Si va a presentar más de una solicitud…»): la
   página se queda congelada (ni capturas ni JavaScript) hasta aceptarlo, y la extensión no llega:
   ```powershell
   powershell -ExecutionPolicy Bypass -File implementation\backend\scripts\presentar_cee\escritorio.ps1 aviso
   ```
   `aviso` activa la pestaña de la sede, busca el cuadro por la accesibilidad de Windows, pulsa su
   «Aceptar» SIN traer la ventana delante ni mandar teclas y dice su texto (`AVISO_ACEPTADO | …`);
   `leer` dice el texto sin aceptarlo. Si una llamada de JavaScript se queda colgada («renderer may be
   frozen»), es que hay un aviso: `aviso`. `SIN_AVISO` = no hay ninguno abierto.
3. Marca **«Es representante»** (debajo del apartado 01) con un clic de la extensión: la casilla recarga
   ella sola la página (`RecargarPagina_PFISICA`). **No recargues tú** (`location.reload`/`href`): eso te
   devuelve a la identificación (27/10/2026). Sin la casilla, la sede pone de SOLICITANTE a quien se ha
   identificado; con ella, el solicitante es el titular (editable) y quien presenta queda de
   REPRESENTANTE, que es como lo plantea el borrador.

## 5. Rellenar

1. Pega el contenido de `rellenar.js` en `javascript_tool` de la pestaña. Devuelve `OK: rellenado` o
   `REVISAR: …` (un campo que no existe, una opción que no encuentra, `NO TOMA` un valor que la casilla
   no ha aceptado o `VACÍO` la provincia/municipio del representante): resuélvelo antes de seguir.
   Escribe también el 02 por casillas: `REP_TIPVIA_VIVIENDA`, `DOMICILIOREPR`, `NUMCALLEREP`,
   `PLANTAREP`, `PUERTAREP`, `CODPOSREPR`, `BLANDREPR`/`ORT01REPR`, `TMOVILREPR`, `EMAILREPR`, `SEXOREPR`.
2. Comprueba por JavaScript que tras las recargas sigue todo (nombre del solicitante, «Es
   representante» marcado, municipios, fechas, Unifamiliar…). Las recargas de la sede conservan lo
   escrito, pero se comprueba.

**Titular con CIF (una sociedad):** `preparar` lo rellena como **Persona jurídica** (`TIPODOC=CIF`,
`CIF` y `ZENTIDAD` = razón social, sin apellidos ni sexo) y lo avisa. Comprueba que la razón social
es la de verdad. Si la ficha trae un nombre raro («EDIFICIO …»), búscala en la documentación del
expediente (proyecto, escritura, presupuesto), corrige la ficha y vuelve a `preparar` (26RES060_215).

Valores fijos que pone `rellenar.js`: trámite **edificio existente**, ámbito **Inscripción**, declaración
**marcada**, «Me opongo a la consulta de datos» **sin marcar** y documentos 1–4 **marcados**. El
**Anexo V (modelo de representación) solo si el propietario ya lo ha firmado** (regla 255, desde el
02/12/2026): `preparar` lo baja de la app y entonces `rellenar.js` marca DOC_5 y `plan.adjuntos` lleva
un quinto fichero; sin él, DOC_5 queda sin marcar y se presenta igual (lo dice un aviso). Si el Anexo V
autoriza a un técnico distinto del que va en el 02, `preparar` lo deja FUERA (no vale para ese
representante) y lo avisa; si no consta a quién autoriza, lo adjunta y pide comprobarlo: ábrelo y mira
que el «Autoriza a» sea quien va en el 02 antes de enviar.

## 6. Adjuntar (cuatro o cinco veces)

Para cada entrada de `plan.adjuntos`, en este orden:
1. `jQuery('[name=CATEGORIA_DOCUMENTO]').val('<categoria>').trigger('change')`. Sin `categoria` (el
   Anexo V), la opción por su texto: `const o = [...document.querySelector('[name=CATEGORIA_DOCUMENTO]').options].find(o => /representaci/i.test(o.text))` y se usa `o.value`; si no hay ninguna, para y pregunta.
2. `find` del input de fichero («Documento») → `file_upload` con la ruta del plan.
3. `document.getElementsByName('ADJUNTAR')[0].click()` (recarga) y comprueba que aparece en «ANEXAR
   DOCUMENTOS». El clic de la extensión sobre ese botón a veces no lo envía (el fichero sigue elegido
   y no se adjunta): el `click()` desde la página es lo fiable.

**Justo ANTES del XML, la referencia catastral**, a mano: clic real en el campo «Referencia catastral»,
**teclea** la referencia (`computer type`) y clic real en **«Añadir Referencia»** (recarga). La sede valida
el XML contra las referencias AÑADIDAS; sin esto rechaza el XML («No ha pulsado el botón 'Añadir
Referencia' o ninguna… coincide con las del XML»). Por eso `rellenar.js` no la escribe: puesta por
JavaScript, o añadida antes de otros adjuntos, sale en la lista pero la sede no la cuenta (2026CEE_64:
hubo que quitarla con «Eliminar» + «Quitar marcado/s» y volver a teclearla). Si aun así rechaza el XML,
repite: quitar, teclear, añadir y subir el XML enseguida.

**«La versión del xml no es soportada» es de la SEDE, no del XML: se sube el MISMO fichero otra vez**
(26RES060_282, 14/11/2026). Esa mañana la sede rechazaba y aceptaba al azar el mismo `.xml` (hasta el de
la 280, registrado el 11/11): el original de la 282 falló dos veces y entró a la tercera, sin tocarlo.
Una tarde entera de pruebas (tamaño, saltos de línea, cabecera, bloques del XML) no encontró ninguna
causa en el fichero. **El XML oficial no se modifica**: se reintenta (3-5 veces); si sigue, se para y
se prueba más tarde.

| Categoría | Qué |
|---|---|
| 3926 | PDF del certificado firmado |
| 3927 | Recomendaciones de mejora → el MISMO PDF firmado si no hay informe aparte (van en su Anexo III) |
| 3928 | XML |
| 3929 | .cex |
| (sin código aún) | Anexo V · modelo de representación firmado, solo si `plan.adjuntos` lo trae. El plan no da código (`categoria: null`, `categoriaTexto: 'representación'`): elige la opción del desplegable cuyo texto contenga «representación» (o «Anexo V»), mira su `value` y **apúntalo aquí** la primera vez. |

Para quitar uno: marca su casilla y «Quitar documento».

## 7. Pagar — con el sí que se pidió al principio

No se vuelve a preguntar. Solo se para si el importe del apartado 08 NO es el que se confirmó (entonces
sí: dilo y pregunta), o si la tarjeta confirmada no está en el desplegable de Chrome.

0. **La puerta, justo antes de pulsar «Pagar y enviar»** (no vale la de `preparar`, que puede ser de
   hace horas o de otro PC):
   ```bash
   node scripts/presentar_cee.js sede 26RES060_206 --fase final
   ```
   `OK: no consta pagado ni enviado` → se paga. `ERROR: … YA está registrado` o `… ya tiene la tasa …
   pagada` → **no se paga**: se para y se le dice al usuario (con la tasa ya pagada, se comprueba si se
   envió —correo de la JCCM, Notifica— y, si no, se envía con ESA 046 por «Indique la referencia 046»).

1. Marca **«Acceso a la pasarela de pago de tasas»** (radio `TIPO_PAGO` = `E`) y pulsa **«Pagar y
   enviar»** → `alert` («Vas a ser redirigido…») → `escritorio.ps1 aviso`. Se abre otra pestaña,
   `plataformapagos.jccm.es`.
2. **«Pago de documentos sin identificación»** → **«Pago con Tarjeta»** → pasarela de Redsys. Apunta el
   **número de documento 046** (13 dígitos, empieza por `046`): es la referencia que pide la sede.
   Tras el enlace, «Insertando documento — Por favor, espere» (`ImportacionVehiculo`) puede durar **más
   de un minuto** antes de la confirmación (`ImportacionFichero`): espera hasta 3 min. Si hay que
   reintentar (no se ha llegado a Redsys, nada cobrado), cierra esa pestaña; en la sede el botón se
   queda en «Esperando pago…» deshabilitado: `ENVIAR_PAGO.disabled=false`, púlsalo y acepta el aviso
   de redirección, que sale DOS veces (2026CEE_67, 27/10/2026).
3. La tarjeta: el desplegable de Chrome NO se abre con el clic de la extensión. Con el ratón real:
   - `escritorio.ps1 pestana -Ventana 'Pantalla de pago Redsys'` (la pone activa) y `escritorio.ps1
     frente -Ventana 'Pantalla de pago Redsys'`: trae Chrome delante con una pulsación de Alt (sin ella
     Windows no cede el primer plano y la ventana se queda detrás de la app de Claude) y COMPRUEBA qué
     quedó delante; si dice `NO_DELANTE`, no sigas con clics.
   - `escritorio.ps1 captura -Salida …\pago.png` (pantalla entera; con `-Zona "x,y,ancho,alto"` dentro de
     la pantalla, que puede ser 1536×864 por el escalado) y localiza «Número de tarjeta» en píxeles de
     pantalla (la franja «Claude empezó a depurar…» mueve la página ~55 px: mide sobre una captura
     recién hecha).
   - `escritorio.ps1 clic -X … -Y …` en el campo → captura → `clic` sobre la tarjeta confirmada en el
     desplegable, **reconocida por sus 4 últimos dígitos** (nunca «la primera»: el orden cambia y en este
     PC hay más de una; 26RES080_96). Chrome rellena número, caducidad y CVV. **No repitas esos datos en
     el chat.** Entre abrir el desplegable y elegir la tarjeta, **ningún `frente`**: su pulsación de Alt
     lo cierra. Comprueba en una captura que los campos se han rellenado y pulsa «Pagar» con `clic`.
   - La franja «Claude empezó a depurar este navegador» desaparece sola y la página SUBE ~70 px: en
     2026CEE_67 el clic de la tarjeta cayó en «Recordar esta tarjeta» y la marcó (se desmarcó: nunca
     se deja marcada). Captura justo antes de CADA clic y mide sobre esa captura.
   - Las coordenadas: `escritorio.ps1` es DPI-aware desde el 27/10/2026, así que la captura sale en
     píxeles reales de la pantalla entera (1920×1080 aunque Windows esté al 125 %) y `clic` usa esos
     mismos. Con `-Ancho` la imagen se reduce: multiplica por la escala antes de pinchar.
4. **«Pagar»** → 3DS del banco: dile al usuario *«autoriza el pago en la app de tu banco»* y espera
   (la página cambia sola a «Ticket de pago» con «OPERACIÓN AUTORIZADA CON CÓDIGO …»). Tras su
   «Continuar», la plataforma se queda en «Procesando Pago» unos 3 min con la pestaña CONGELADA
   (`javascript_tool` da timeout): mira con capturas hasta que salga «Descargar justificante» y púlsalo
   (26RES060_243).
5. **«Continuar»** → plataforma: «El proceso de pago se ha realizado con éxito. Estado: Pagado». Pulsa el
   **icono de descarga** junto a «Obtener justificante de pago» (baja `Descargas\<nº 046>.pdf`) y luego
   **«Continuar»**: la pestaña se cierra y se vuelve al formulario. Si tras la descarga «Continuar» no hace
   nada (pasó en 2026CEE_64), `scroll_to` al botón y púlsalo otra vez. Mira antes `!!window.opener` en
   la pestaña del pago: con `false` (26RES080_96 y 2026CEE_67) «Continuar» no volverá nunca. Si sigue sin volver y la sede se
   queda en «Procesando pago de tasas en otra pestaña» (26RES080_96: la pestaña del pago había perdido
   su `window.opener`, y `continuarTramitacionPCO()` no tiene a quién avisar), no esperes: en la sede
   oculta el velo (`document.getElementById('SPINNER').style.display='none'`), marca con un clic
   «Indique la referencia 046 del pago ya realizado» (`TIPO_PAGO` = `R`, habilita la casilla), teclea el
   nº 046 y cierra la pestaña del pago. Ya está pagado: no se vuelve a la pasarela.
6. **Sella el pago EN SEGUIDA**, antes de enviar nada:
   `node scripts/presentar_cee.js sede <nº> [--fase final] --tasa <nº 046> --escribir` («Sellado en la
   app»). Si falla, no sigas: díselo al usuario.

## 8. Enviar

1. De vuelta, la sede marca «Indique la referencia 046 del pago ya realizado» con la casilla VACÍA:
   escribe ahí el nº de documento 046 (`REFERENCIA_PAGO`, máx. 13).
   Escribirla puede recargar la página: compruébala otra vez antes del paso 2.
2. **NO pulses «Enviar».** Pega `enviar.js` en `javascript_tool` (devuelve `OK: solicitud enviada al
   marco…`). Hace lo mismo que el botón, pero la respuesta de la sede se carga en un marco de la misma
   página y un vigía fija el certificado en su librería antes de que firme. ¿Por qué? Al pulsar «Enviar»
   la sede manda el formulario y la página que DEVUELVE —con el XML a firmar— lanza `firmarDatosMA()`
   nada más cargarse: el `certificado.js` pegado antes se pierde con esa recarga y AutoFirma abre su
   ventana (27/10/2026, 2026CEE_59: tres veces `CANCELADO_SIN_FILTRO` y «No se han podido firmar los
   datos del formulario»). Después: `escritorio.ps1 aviso` acepta «Se van a firmar los datos del
   formulario» y AutoFirma firma sola. Si el vigilante dice `CANCELADO_SIN_FILTRO`, acepta el aviso de
   error y vuelve a pegar `enviar.js` (la 046 ya está pagada: no se vuelve a pagar).
3. Unos segundos después, `javascript_tool` con `window.__resultadoEnvio()`: `registro` (NNNNNNN/AAAA),
   `fecha`, `hora`, `firmasConFiltro` (1) y `justificante: true`. Si `registro` es null, mira `error` o
   el texto del marco. **Con el número en la mano, LO PRIMERO es sellarlo**, antes de bajar nada:
   `node scripts/presentar_cee.js sede <nº> [--fase final] --registro NNNNNNN/AAAA --fecha DD/MM/AAAA
   --hora HH:MM:SS --escribir`. Después baja el justificante con `window.__bajarJustificante()` →
   `Descargas\NNNNNNN.pdf`. **Ábrelo antes de darlo por bueno**: la sede, con «SOAP:Server: Server Error»
   y el servidor lento, puede entregar un PDF con SOLO el logo (26RES060_206, 16 KB en vez de ~65 KB, y
   Chrome lo guarda como `pdf` sin extensión). Uno en blanco no se sube: se reintenta más tarde con el
   enlace del marco, o llega por correo a info@ (`from:plataformacesar@jccm.es`).
   **La sede puede tardar MINUTOS en contestar** (26RES060_243, 27/10/2026: firma a las 16:09:54 y
   registro a las 16:14:02). Mientras tanto el marco sigue enseñando el formulario, con `firmaB64` ya
   relleno y sin error. **No reenvíes**: consulta `__resultadoEnvio()` cada 30 s durante 6 min. Si no
   aparece nada, mira el Gmail de info@ (`from:plataformacesar@jccm.es`, «Justificante de solicitud
   enviada»): si no hay correo nuevo, no se ha registrado. Un reenvío sin firma nueva
   (`firmasConFiltro` sigue en 0) solo enseña el resultado de la sesión, no registra otra vez.
   En la página de resultado sale también «SOAP:Server: Server Error» y los «Id. de firma» de los
   adjuntos vacíos: pasó en 2026CEE_63, _64 y _59 con el registro y la firma bien. Dilo, y que el
   usuario compruebe en el correo de la JCCM que la copia trae los cuatro documentos.
4. Borra la sesión (`PHPSESSID`, paso 4.0) y cierra la pestaña (la sede pide cerrar el navegador entre
   solicitudes; para la siguiente, pestaña nueva). Para el vigilante.

## 9. Guardarlo en la app

```bash
node scripts/presentar_cee.js devuelto 2026CEE_64 --registro "C:\Users\Usuario\Downloads\NNNNNNN.pdf" --tasa "C:\Users\Usuario\Downloads\<nº 046>.pdf"
# en seco: dice la fecha y el nº que lee del justificante, y AVISA (⛔) si no es el nº sellado
# con `sede` (sería una segunda presentación: se para y se pregunta). Si cuadran:
node scripts/presentar_cee.js devuelto 2026CEE_64 --registro … --tasa … --escribir
```

Lo sube el **servidor de producción** (ruta interna `POST /:id/presentacion-cee/devuelto` de expedientes o
cee-directos, con la clave interna del `.env`), por las mismas funciones que la página de presentar: el
justificante va a la casilla **registro** (lee la fecha, marca REGISTRADO, avanza el estado, en un CEE
directo dispara la entrega si está cobrado) y la tasa a OTROS como `{nº} – TASA.pdf`. Cierra el encargo de
presentación si lo había. En el historial figura «Fran (presentación automática)». Como corre en el
servidor que tiene el WhatsApp, **llegan los mismos avisos que cuando sube el justificante el
certificador**. `--local` lo hace desde el PC, sin avisos (solo si el servidor no responde).

**El CEE INICIAL de un expediente avisa SOLO al cliente y al instalador** (desde el 25/10/2026): con
`--escribir`, el servidor les manda el «CEE inicial presentado» pidiendo SOLO las fotos que faltan de la
obra (la salida dice `AVISO (servidor): …` a quién ha llegado). **No lo mandes tú otra vez** ni ofrezcas
mandarlo; si dice que no ha salido, se reenvía desde el módulo CEE de la app. El CEE final y los CEE
directos siguen como siempre.

## 10. Después: la etiqueta y las resoluciones (notifica.jccm.es)

Horas después del registro llega a Gmail el aviso de que se ha emitido. La JCCM lo deja en
`https://notifica.jccm.es/notifica/` («Mis notificaciones»): **tres notificaciones por certificado**,
todas «SJM3 · Resolución de Concesión Favorable», y las del último presentado son **las 3 más
recientes**. Por orden: Resolución de Inscripción · **EtiquetaCEE** · Oficio FEE.

1. Entrar: si ya hay sesión, va directo a la bandeja; si no, Cl@ve → «DNIe / Certificado electrónico»
   (si sale el selector de certificados de Chrome, elegir el de quien presenta y comprobarlo en la
   captura ANTES de aceptar).
2. Los botones de cada fila (`form1:data:N:_idJsp29` = Detalle, `_idJsp31` = **Acceso**) se pulsan con
   `document.getElementsByName(...)[0].click()` desde la página; el clic de la extensión no los envía.
   ⚠️ El «Detalle» va UN PASO POR DETRÁS (enseña el de la fila pulsada antes): para saber de qué
   expediente es una notificación, fíate de la pantalla de ACCESO, no del Detalle.
3. **Acceso** → `firma.jsp` («Va a ser objeto de una notificación…») → **Continuar** (consentir: deja
   constancia del acceso con fecha y hora; no pidió AutoFirma) → «Detalle del Acuse de Recibo» →
   **Descargar**, con el clic de la EXTENSIÓN (el de la página no siempre dispara la descarga y a
   veces baja dos copias). Si la ventana de Chrome está detrás de otras, la página no avanza: tráela
   con `escritorio.ps1 frente -Ventana 'Plataforma de Notificaciones'`.
   ⚠️ **La descarga tras «Acceso» también puede ir UN PASO POR DETRÁS** (2026CEE_66, 25/10/2026): se
   abrió el Acceso de una fila de OTRO expediente sin consentir, se volvió y se abrió el nuestro
   (2919850 en `firma.jsp`), y «Descargar» bajó la resolución del anterior (2919715). Además, en «Mis
   notificaciones» las ya leídas DESAPARECEN y las filas se corren: el `data:N` de antes ya no es el
   mismo. **La fuente fiable es el «Histórico de notificaciones»**: cada fila (las leídas, la más
   reciente arriba) tiene «Descargar documento asociado a la notificación» (`form1:data:N:_idJsp36`,
   con el clic de la EXTENSIÓN) y baja el documento de ESA fila. Lo práctico: dar el Acceso a las tres
   (eso deja el acuse) y bajar los tres documentos desde el Histórico; el script del paso 4 dice de
   qué expediente es cada uno.
4. Cada PDF descargado (`T2024_Resolucion_de_Inscripcion (n).pdf`, `EtiquetaCEE (n).pdf`,
   `T2024_Oficio_FEE (n).pdf`) es un ENVOLTORIO con el documento de verdad ADJUNTO dentro. Lo resuelve
   el script:
   ```bash
   node scripts/presentar_cee.js notificaciones 2026CEE_64 --resolucion "…\T2024_Resolucion_de_Inscripcion (32).pdf" --etiqueta "…\EtiquetaCEE (35).pdf" --oficio "…\T2024_Oficio_FEE (34).pdf"
   # en seco: extrae, y comprueba que los tres son de ESE certificado (su referencia catastral) y del
   # mismo expediente de la sede. Si no, no sube nada. Después, con --escribir:
   ```
   La etiqueta va a su casilla (`_etq.pdf`) y las dos resoluciones a OTROS como
   `{nº} – RESOLUCIÓN DE INSCRIPCIÓN.pdf` y `{nº} – OFICIO FEE.pdf`. Lo sube el servidor (como el
   registro); `--local` desde el PC.
5. **Si la etiqueta no llega y la pide el verificador** (26RES060_228, 12/11/2026: CEE final inscrito el
   05/11 y la etiqueta v3.0 sin emitir una semana después):
   - Al verificador se le aclara con el **justificante de registro**, que ya va en el paquete (E{n}-3-6).
   - A la JCCM se le pide la etiqueta por correo a **tecnicoeficiencia@jccm.es**, el buzón de los técnicos
     de eficiencia energética. El correo lleva el nº de registro, la fecha, la referencia catastral y el
     justificante adjunto, y cita la petición de SIGUE si ya se abrió una. El correo se enseña en
     borrador y sale con el «sí» de Fran.
   - Cuando llegue, se sube con `notificaciones` y se aporta al verificador.

   Ver [comun/fechas-inversion-y-scop-justificados.md](comun/fechas-inversion-y-scop-justificados.md).

## Informe final

Una tabla corta: nº de registro y fecha, tasa (importe, nº 046, código de autorización), adjuntos, qué
se ha guardado en la app y el estado en que queda. Y lo que hay que mirar (un SOAP Error, el sexo
supuesto, un aviso de `preparar`). Nunca datos de la tarjeta.

## Lo que se aprendió presentando 2026CEE_63, _64 y 26RES060_221 (15/10/2026)

| Pasa esto | Por eso |
|---|---|
| La página no responde a capturas ni a JS | Hay un `alert()` abierto → `escritorio.ps1 aviso` |
| El solicitante sale con el nombre de quien presenta | Falta «Es representante» |
| La sede no lista el XML adjuntado | Falta «Añadir Referencia», o se hizo por JavaScript o antes de otros adjuntos: quítala, tecléala y añádela con clics reales justo antes del XML |
| «Adjuntar documento» no adjunta (el fichero sigue elegido) | Clic de la extensión perdido: `getElementsByName('ADJUNTAR')[0].click()` |
| No sale «Realizar Solicitud» | A veces el formulario se abre directo tras la identificación |
| Adjuntos `NIF_NIF_…` | Se subieron con el NIF ya puesto: súbelos con el nombre original |
| Sale la ventana de AutoFirma con varios certificados | La llamada iba sin `certificado.js` (recarga, o la identificación se disparó antes): el vigilante la cancela; pégalo y repite. Nunca se elige a ojo ni con Intro (27/10/2026: el montaje de Firefox se sustituyó por la huella) |
| AutoFirma: «no hay certificados» / error al firmar con el filtro puesto | La huella no está en el almacén que usa AutoFirma: `comprobar_montaje.ps1`. Con el montaje viejo (preferencia «usar también desde el navegador» con Firefox) el certificado tiene que estar también en Firefox, o se desmarca la preferencia |
| La tarjeta no se queda en el campo | Se eligió con teclas de la extensión: usa el ratón real |
| Tras pagar, «referencia 046» vacía | Normal: se escribe a mano el nº de documento 046 |
| Al abrir la sede sale el registro de OTRA solicitud | Sesión vieja: borrar `PHPSESSID` (paso 4.0) y volver a entrar |
| La página no responde y el aviso no se ve | El `alert` está en una pestaña de FONDO: `aviso` ya activa la pestaña por su título (`-Ventana`); si no la encuentra, `escritorio.ps1 pestana`. Nunca Intro a ciegas: iría a la ventana que esté delante |
| «La Fecha de emisión del certificado no coincide con la del xml» | La sede compara con `<FechaGeneracion>` del XML; `preparar` ya declara esa y lo avisa. Si aun así falla (la calificación y la generación son de días distintos), **se para**: el usuario regenera el CEE en CE3X con la fecha buena, firma de nuevo el PDF y sube XML/PDF/.cex (decisión del usuario, 15/10/2026); después `preparar` otra vez y se adjunta lo nuevo |
| «SIN OPCION ORT01=LA SOLANA» | La sede escribe «Solana (La)»: `rellenar.js` ya prueba las dos formas |
| Al volver del pago, la sede dice «Confirmar reenvío del formulario» (ERR_CACHE_MISS) | Chrome DESCARTÓ la pestaña de la sede mientras estaba detrás (26RES060_217, 19/10/2026: cambió de `tabId` durante el 3DS) y la solicitud se pierde. **No se reenvía** (repetiría «Pagar y enviar» y otra 046). Se baja el justificante de la tasa, se empieza de cero (sesión limpia, identificarse, rellenar, adjuntar) y en el 08 se marca **«Indique la referencia 046 del pago ya realizado»** con el nº de documento 046 ya pagado, sin volver a la pasarela (idea del usuario) |
| Al pulsar «Enviar» (ya pagado), «No se han podido firmar los datos del formulario» aunque el vigilante dice `ACEPTADO` | El registro de AutoFirma (`%USERPROFILE%\.afirma\AUTOFIRMA.afirma.log.xml`) dice `"page" is null`: la sede le pasa un documento vacío y la solicitud ya no se arregla reintentando (26RES060_216, 24/10/2026: tres intentos iguales). **No es nuestro PDF** (era igual que el del 238, que registró). Se acepta el aviso, se borra `PHPSESSID`, se cierra la pestaña y se empieza una solicitud NUEVA (identificarse, «Es representante», rellenar, adjuntar, referencia catastral, XML) con «Indique la referencia 046 del pago ya realizado» y el nº 046 ya pagado: registró a la primera (4285110/2026). Si quedó un `javaw` de AutoFirma vivo, se cierra antes |
| Al entrar, la sede entera lleva a `mantenimiento.castillalamancha.es/MttoJCCM` (24/10/2026, varias horas) | No se toca nada: no hay solicitud ni pago. Un bucle con `curl -L` cada 5 min a la URL del paso 4.1 avisa cuando deja de redirigir allí (vuelve a `ventanillaelectronica.jccm.es/…/identificacion.phtml`) |
| El `alert` o la tarjeta, con el usuario usando el PC | Sus clics devuelven el foco a su ventana: un Intro o un clic «real» caería en ella. Antes de cada tecla o clic real, traer Chrome delante (pulsación de Alt + `SetForegroundWindow`) y COMPROBAR que la ventana de delante es la de la sede/Redsys; esperar a que lleve unos segundos sin tocar el teclado (`GetLastInputInfo`). Si sigue trabajando, pedirle que suelte el PC un minuto |
| «En 02 Representante: Cumplimente los campos obligatorios» al pagar | El 02 iba vacío porque el asignado era el AGENTE IA (26RES060_189). `preparar` ya pone a Fran (o `--certificador`): vuelve a prepararlo y pega el `rellenar.js` nuevo |
| Al «Enviar», `CANCELADO_SIN_FILTRO` y «No se han podido firmar los datos del formulario» aunque se pegó `certificado.js` | La firma la lanza la página que devuelve la sede, recién cargada: el filtro se pierde. Se envía con `enviar.js`, nunca con el botón (2026CEE_59, 27/10/2026) |
| «La Fecha visita del xml no coincide con la fecha visita técnico certificador» | La sede la compara con la `<Fecha>` de `<Visita>` del XML; `preparar` ya declara esa y lo avisa (2026CEE_59: app 25/10, XML 27/10) |
| `preparar`: «⛔ CERTIFICADO INCOMPLETO… program not found» | No era el CEE: `xml2cert` no encontraba Java. Ya usa el de AutoFirma si no hay otro (27/10/2026, PC nuevo) |
| `escritorio.ps1 aviso` / `frente` no hacían nada con la app de Claude delante (y el Intro caía en ella) | `aviso` va ahora por la accesibilidad (sin foco ni teclas) y `frente` pulsa Alt antes de pedir el primer plano y comprueba qué quedó delante (27/10/2026) |
| `aviso` dice `SIN_AVISO` y la página sigue congelada | El aviso es de una pestaña que no es la activa de su ventana y Chrome no lo enseña: `escritorio.ps1 pestana -Ventana '<título>'` y otra vez `aviso` |
| La sede devuelve a «Validando componentes» en mitad del formulario | Se recargó la página a mano (`location.href`): hay que identificarse otra vez; los datos y adjuntos siguen (sesión), pero hay que repetir «Es representante» y comprobarlo todo |
| `preparar` o `firmar_cee.js` dicen «⛔ OBRA YA FACTURADA» | El CEE inicial va fechado el día de la primera factura o después, o hace más de un mes (06/11/2026: 34 de 126 expedientes facturados). Se para y decide Fran con la ventana que da el script; con su «sí», `cee_inicial.js fechas` y volver a firmar ([comun/cee-inicial-obra-facturada.md](comun/cee-inicial-obra-facturada.md)) |

Detalle y porqué: `docs/conocimiento/cee/presentar-el-cee-en-el-registro-el-borrador/presentarlo-sin-tocar-el-pc-skill-presentar-cee.md`.
