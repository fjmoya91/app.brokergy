---
name: presentar-cee-valencia
description: 'PRESENTA un CEE en el Registro de la COMUNITAT VALENCIANA (IVACE, portal GCEE: sgcee.aven.es) sin que el usuario toque el PC: entra por Cl@ve con el certificado personal, abre el expediente de «Edificio existente», hace de GESTOR con la DELEGACIÓN firmada por el propietario y su DNI, sube el ACTA DE VISITA firmada por el propietario y el XML, el .cex y el PDF firmado en «3. Calificación», valida y, con el «sí» del usuario, paga la tasa (10,19 € vivienda) con la tarjeta de Chrome; después baja el documento de registro, el justificante de la tasa, la etiqueta y el CEE con código, y los sube a la app (fase REGISTRADA). Úsalo con "presenta el CEE de NNN en Valencia", "registra en el IVACE el CEE de 26RES060_291", "el certificado es de Valencia / Alicante / Castellón, regístralo". Necesita Claude en Chrome y el certificado en Windows. Solo Comunitat Valenciana: CLM va con presentar-cee, Madrid con presentar-cee-madrid y Andalucía con presentar-cee-andalucia.'
---

# Presentar un CEE en el Registro de la Comunitat Valenciana (IVACE)

Lleva un CEE de una vivienda de la COMUNITAT VALENCIANA, ya FIRMADO, hasta su **código de registro**
y lo deja guardado en la app. Preparada el 01/12/2026 para el CEE inicial de 26RES060_291 (Requena,
Valencia) a partir del manual oficial del IVACE («Manual básico… edificios existentes», octubre 2026)
y del propio portal. **Hecho en real el 02/12/2026**: 26RES060_291 registrado con código
**E2026VF120725**, tasa 10,19 € (Redsys + ID Check). Lo que salió distinto de lo previsto ya está
corregido aquí; lo que siga marcado ⚠️ no se ha visto todavía.

**Claude hace TODOS los pasos del navegador; Fran solo autoriza el 3DS de la tasa** (Fran,
02/12/2026: «a partir de ahora debes ser tú quien haga todos esos pasos, yo solo pago tasa»). No se
le pide que pinche pestañas, elija certificados ni descargue nada.

Castilla-La Mancha: `presentar-cee`. Madrid: `presentar-cee-madrid`. Andalucía: `presentar-cee-andalucia`.

Detalle y porqué: `docs/conocimiento/cee/presentar-el-cee-en-el-registro-el-borrador/presentar-en-valencia-skill-presentar-cee-valencia.md`.

## Lo que NO hace

- **No** firma el CEE: tiene que existir ya `{nº} – CEE {FASE}_fdo.pdf` y ser del MISMO certificado
  que el `.xml` canónico (mismas fechas de firma y visita que el expediente). Si no, `firmar_cee.js`,
  con el «firma» del usuario (ver `presentar-cee`).
- **No** escribe contraseñas, **no teclea una tarjeta** y **no elige certificados a ojo**.
- **No** paga ni valida sin el «sí» del usuario para ESE expediente e importe: pagar la tasa ES
  registrar (el expediente se valida solo al cobrarse).
- **No** pide la delegación al cliente sin el «sí» para ese envío (es un WhatsApp a un tercero).
- **No** presenta un CEE de un técnico de FUERA: lo presenta él.

## 0. Lo que tiene que estar antes de entrar

| Qué | Dónde / cómo |
|---|---|
| `{nº} – CEE {FASE}.xml`, `.cex` y `_fdo.pdf` canónicos, del mismo certificado | «1. CEE / CEE {FASE}» de la carpeta del expediente. Se comprueba que la `<Fecha>` de firma y la de `<Visita>` del `.xml` son las del expediente, y que el `_fdo` firma ESE PDF |
| **Delegación del PROPIETARIO en Fran, firmada, + copia de su DNI** | Obligatoria: el técnico solo puede ser GESTOR del expediente (y pagar) con ella. Modelo oficial `gcee.aven.es/images/documentacion/Modelo_delegacion_tramite_registro.pdf` (AcroForm, ver «La delegación») |
| **ACTA DE VISITA firmada por el PROPIETARIO y por el técnico** | **Obligatoria** (DOC. OBLIGATORIO de «3. Calificación»: sin ella no se valida). Modelo oficial `gcee.aven.es/images/documentacion/ACTA%20DE%20VISITA.pdf` (AcroForm, ver «El acta de visita»). **Se pide al propietario JUNTO con la delegación**, en el mismo envío: en 26RES060_291 se pidió solo la delegación y el registro se quedó parado en el acta (01/12/2026). **Las dos las pide y las recoge la APP** (regla 255, ver «Cómo se consiguen la delegación y el acta») |
| Fran dado de alta como **usuario y técnico certificador** en el portal, y validado por el IVACE | Una vez por técnico: «Mis Datos Personales». Con domicilio fiscal fuera de la Comunitat, el alta de técnico va al Registro Administrativo Centralizado del MITECO. Fran ya consta (02/12/2026) |
| El certificado elegido solo en Cl@ve | Paso 1 |

- **Plazo: UN MES desde la fecha de emisión del CEE** (manual del IVACE, apartado 1).
- **Si la carpeta y la app no dicen la misma fecha, se para y se pregunta cuál se presenta** (lo
  decide Fran; nunca se re-fecha por nuestra cuenta). Lo que se presenta es lo de la CARPETA (`.xml`,
  `.cex`, `_fdo`); después la app se alinea con ese `.xml`:
  `node scripts/cee_inicial.js cargar <nº> --xml "<.xml canónico bajado>" --forzar` en seco y
  `--escribir`, y `cee_files` tiene que apuntar a esos ficheros, no a los de la papelera
  (26RES060_291, 01/12/2026: carpeta del 10/11, app del 25/11; se presentó el del 10/11, plazo
  hasta el 10/12).
- **Tasa** (Ley 20/2017, art. 21; vigente 2026): vivienda unifamiliar o vivienda individual **10,19 €**;
  bloque 20,38 € + 3,06 €/vivienda (máx. 407,60 €); terciario 10,19 € + 0,10 €/m² (máx. 509,50 €).
  Una **actualización** de un CEE ya registrado: 5,10 € la vivienda.
- La **etiqueta** y el **CEE con código de registro** los genera el portal al pagar. **Ese CEE (logos
  del IVACE arriba y «Código E2026VF…») es el que se da por bueno** (Fran, 03/12/2026): pasa a ser el
  PDF FIRMADO de la app (`{nº} – CEE {FASE}_fdo.pdf`) y el `_fdo` del técnico va a OLD (paso 5).

**La confirmación (la ÚNICA pregunta):** expediente, fase, titular, dirección, la tasa (importe) y la
tarjeta guardada que se usa. A partir del «sí», no se pregunta nada más salvo lo que no cuadre.

## Cómo se consiguen la delegación y el acta (la app, regla 255)

Desde el 01/12/2026 no se rellenan ni se mandan a mano: el propietario las firma **con el dedo en el
móvil** en `https://app.brokergy.es/firmar-registro-cee/<id del expediente>`, con el mismo asistente
que el Convenio, y sube su DNI (obligatorio). La app:

- rellena los dos PDF oficiales con los datos del expediente y la **fecha de hoy** (el acta lleva el día
  de la visita de `cee.fecha_visita_cee_inicial` y **la firma de Fran ya impresa**);
- manda el enlace **sola al aceptar** el expediente (flag `REGISTRO_CCAA_ENVIO_AUTO`) al instalador de
  la obra o, sin instalador, al contacto del cliente; a mano, botón **«Firmas registro CEE»** del módulo
  CEE (enseña el mensaje entero y se envía con el «sí»);
- guarda lo firmado en **«1. CEE / CEE INICIAL»** como `{nº} - DELEGACION REGISTRO CEE IVACE_fdo.pdf` y
  `{nº} - ACTA DE VISITA IVACE_fdo.pdf`, cada uno con el DNI detrás, y el DNI en «6. ANEXOS CAE»
  (`{nº} - DNI.pdf`). Lo que hay se ve en `documentacion.registro_ccaa` (`delegacion_link`, `acta_link`,
  `firmado_at`).

(No son el PDF FIRMADO del CEE aunque acaben en `_fdo.pdf`: `matchSlot` los deja fuera de esa
casilla desde el 03/12/2026; antes, en 26RES060_291, la casilla apuntaba al acta.)

Antes de entrar al portal se comprueba que están los dos firmados y que **el día de la visita del acta es
el de `<Visita>` del `.xml`** que se presenta; si no casan, se para y se pregunta (lo decide Fran). Si
falta alguno, se reenvía el enlace desde el botón, no se monta un PDF a mano. Lo de abajo (los campos)
es la referencia de qué lleva cada impreso, por si hay que revisarlo.

## La delegación (una por propietario)

El PDF oficial tiene campos: `Texto2` nombre del propietario · `Texto3` su DNI · `Menú desplegable1`
«edificio completo» (unifamiliar) o «parte de edificio» (piso) · `Texto15` + `Texto5` la dirección
(en `Texto15` solo cabe el tipo de vía) · `Texto6` municipio · `Texto7` CP · `Texto8` provincia ·
`Texto9` y `Texto10` nombre y DNI de quien presenta (Fran) · `Texto11` lugar · `Texto17`/`Texto16`/
`Texto14` día, mes y año (se dejan para que los ponga el propietario al firmar; el año, «26») ·
`Firma18`. Se rellena con `pdf-lib` y se renderiza para mirarlo antes de mandarlo. La firma a mano y
escaneada o fotografiada vale. Con varios inmuebles del mismo propietario, una sola delegación que
liste las referencias catastrales.

Ya no se manda por WhatsApp en PDF: va por el enlace de la app (arriba). Firmada, queda como
`{nº} - DELEGACION REGISTRO CEE IVACE_fdo.pdf` con el DNI detrás.

## El acta de visita (una por CEE)

El propietario declara que el técnico visitó el inmueble ese día (art. 6.5 RD 390/2021). Campos del
PDF oficial: `Texto1` + `Texto12` la dirección (dos líneas: calle; CP, municipio y provincia) ·
`Texto2` referencia catastral (a 10 pt, si no no cabe) · `Texto3` el técnico (quien FIRMA el CEE) ·
`Texto9` **el día de la visita, el de `<Visita>` del `.xml`** (a 8 pt) · `Texto7` lugar · `Texto8`
fecha del acta (se deja para que la ponga quien firma: es el día en que se firma) · `Texto13` DNI del
propietario · `Texto14` DNI del técnico. Firman los DOS. Se rellena con `pdf-lib`, se renderiza para
mirarlo y se guarda como `{nº} - ACTA DE VISITA IVACE.pdf`; firmada, `…_fdo.pdf`. La app pone ya la
fecha del día en que se genera y la firma del técnico, así que el propietario solo firma lo suyo. Se sube en la
pestaña 3 (código `ACTVI`, ver «Las ventanas de subida»).

**Antes de subirla se ABRE y se mira que estén las DOS firmas.** Un acta firmada en PAPEL (impresa del
PDF que se mandó antes de la app, o de otro modelo) llega con la del propietario y **sin la del
técnico**: se le estampa la de Fran (`implementation/backend/assets/registro-cee/firma_tecnico.png`, la
misma que pone la app) en su recuadro con `pdf-lib`, se renderiza para comprobarlo y se sube ESA, con
la página del DNI detrás (26RES060_291, 02/12/2026: José firmó en papel; subida `ACTVI` correcta).
Nunca se sube un acta con el recuadro del técnico vacío.

## 1. Entrar — Cl@ve con certificado

1. Claude en Chrome: `https://sgcee.aven.es/SigenerVS/Acceso` → bloque **«Acceso Agentes y Organismos
   del Registro de certificados de eficiencia energética»** → «Acceder» (el otro bloque es el de los
   Registradores de la Propiedad).
2. Lleva a la pasarela **Cl@ve** (`pasarela.clave.gob.es/Proxy2/ServiceProvider`) → **«Acceso DNIe /
   Certificado electrónico»** (`selectedIdP('AFIRMA')`). Pide el certificado por TLS y abre el
   **selector nativo de Chrome**, que la extensión no puede pulsar (comprobado el 01/12/2026: la
   pestaña se queda en `Proxy2/ServiceRedirect`).
3. Se resuelve como en Madrid, con la política `AutoSelectCertificateForUrls`:
   `scripts/presentar_cee/auto_certificado_chrome.ps1 -Sedes 'https://pasarela-ident.clave.gob.es'`
   EN SECO; `-Aplicar` **solo con el «sí» del usuario** (cambia el navegador; pide el UAC). El
   dominio que pide el certificado es **`pasarela-ident.clave.gob.es`** (IdP2/AuthenticateCitizen),
   no el de `pasarela.clave.gob.es`. Puesta el 01/12/2026 en el PC de Fran (entrada `[3]`).
4. **Chrome se queda con el certificado ELEGIDO y con la sesión de Cl@ve hasta que se cierra del
   todo**: la política no cambia nada mientras tanto. Si se entró con otro certificado, hay que
   cerrar Chrome entero (con el «sí» del usuario: cierra sus pestañas) y abrirlo con
   `--restore-last-session`; el grupo de pestañas de la extensión cambia de id.
5. **Con qué certificado se entra decide el PAPEL, y hacen falta LOS DOS** (26RES060_291):
   - **Pestañas 1, 2 y 3 → certificado PERSONAL de Fran** (perfil «Técnico Certificador» arriba a la
     izquierda). La pestaña 3 (calificación) solo la deja tocar al técnico.
   - **Pestaña 4 (validar y pagar) → certificado de REPRESENTANTE de la empresa**, que entra como la
     cuenta del CIF, el GESTOR del expediente. Como técnico, la pestaña 4 no deja validar ni pagar.
   - Entre uno y otro: la política con el certificado que toca
     (`auto_certificado_chrome.ps1 -Sedes 'https://pasarela-ident.clave.gob.es' -Huella <huella>`,
     en seco y `-Aplicar`; la huella se saca del almacén de Windows, nunca se escribe en la skill) y
     **Chrome cerrado del todo y reabierto** (paso 1.4). Si queda la sesión de Cl@ve en las cookies,
     `python -I scripts/presentar_cee/cookies_clave.py "<perfil>\Network\Cookies" [--borrar]`
     (las de clave.gob.es, aven.es y gva.es; con Chrome cerrado).
   - El recibo de la tasa sale a nombre de la razón social del CIF con que se entra (en 26RES060_291,
     «SOLUCIONES SOSTENIBLES PARA EFICIENCIA ENERGETICA, S»).
6. La primera vez que se entra, el portal pide los **datos de usuario** (correo único por usuario).

## Las ventanas de subida (fuera del grupo de pestañas)

Cada «Cargar documento» abre una VENTANA emergente que la extensión no ve. Se abre su URL en una
pestaña del grupo y se sube con `file_upload`; al «Guardar», la pestaña va a
`/SigenerVS/public/utils/CerrarPopup.aspx?ctrl=…` (= guardado) y se recarga la pestaña del expediente.

- Documentos (`.cex`, PDF, acta, delegación): `CargarDocumento(ob, id, ext, des)` →
  `https://sgcee.aven.es/SigenerVS/Documentacion/DocumentoCargar.aspx?ob=<ob>&id=<id>&ext=<ext>&des=undefined`.
  `ob`: `CCE3X` el `.cex` (`ext=.cex|.CEX`) · `CEEEE` el CEE firmado (`.pdf|.PDF`) · `ACTVI` el acta
  de visita (`.pdf|.PDF`) · `CDPTC` la delegación. `id` es el del CERTIFICADO, no el del expediente
  (en 26RES060_291: expediente 1407907, certificado 1477468). Los dos se sacan haciendo `fetch` POST
  del formulario con `__EVENTTARGET` = el enlace (`…$DocObligatoria$lkbCargarFile1` y similares) y
  buscando `CargarDocumento(` en la respuesta, sin pulsar nada.
- El `.xml`: `CargarDocumentoXMLencrypt(querystring)` →
  `/SigenerVS/registro/Documentacion/DocumentoCargarXML.aspx?<querystring cifrada>`; «Validar
  documento» debe decir «Informe correcto».
- La herramienta de JavaScript bloquea las respuestas con `?`, `=` o `&`: se devuelven con esos
  caracteres cambiados por marcas (`~Q~`, `~EQ~`, `~AND~`).

## 2. El expediente (pestañas 1 y 2)

1. Antes de abrirlo, la consulta pública por referencia catastral
   (`gcee.aven.es/es/consultas-publicas-de-certificados-de-eficiencia-energetica`): si ya hay un CEE
   registrado de ese inmueble, NO se abre uno nuevo, se tramita como **actualización** (otra tasa).
   ⚠️ Esa consulta lleva CAPTCHA: no se resuelve. Se le pregunta al usuario o se sigue, porque el
   alta por referencia catastral también avisa si ya existe (en 26RES060_291 no avisó: era alta).
2. **«Nuevo»** → tipo **Edificio existente** · uso (vivienda unifamiliar / vivienda individual /
   bloque: lo que diga el CEE) · referencia catastral (completa, 20 caracteres) → «Continuar».
3. **1. Datos Generales del Expediente**: propietario persona física (nombre, NIF y, si lo hay, SU
   correo — nunca el del técnico) → «Guardar».
4. **2. Agentes**: el gestor es quien entra (Fran). «El Gestor del expediente es el propietario» →
   **NO** → se sube la **delegación + DNI** del propietario. Técnico certificador: NIF y primer
   apellido de quien FIRMA el CEE → «Guardar». ⚠️ primera vez: nombres exactos de los botones.

## 3. Calificación (pestaña 3: el TÉCNICO)

1. Subir el **`.xml`** (el portal detecta CE3X solo y enseña la tabla con lo que lee) → «Guardar».
   Valida la referencia catastral contra la Sede del Catastro en vivo, y el **año de construcción**:
   si por año debería ser «nueva construcción» no deja seguir como existente.
2. Subir el **`.cex`**, el **PDF firmado** y el **acta de visita firmada** (35 MB cada uno). La
   lista «La validación de la Calificación NO es posible» de arriba dice lo que falta: se recarga
   tras cada subida.
3. **Datos complementarios**: nº de viviendas = 1 en una unifamiliar o un piso (en un bloque, las del
   CEE: con 1 da error); las referencias catastrales vienen del `.xml`.
4. Documentación general: opcional (hasta 3). No hace falta.
5. Las dos declaraciones del técnico (datos ciertos · titulación habilitante) → **validar la
   calificación**. Hasta pagar se puede volver a «borrador» para corregir.
6. Puede salir la pestaña **5. Inspección** (aleatoria): entonces no se valida hasta que el IVACE la
   dé por favorable (máx. dos requerimientos). Se para y se le dice al usuario.

## 4. Validación y pago (pestaña 4: el GESTOR, con el «sí»)

Se entra con el certificado de **REPRESENTANTE** (paso 1.5): como técnico no deja.

1. «Validar» enseña la **pantalla de verificación** de todo lo introducido: se comprueba contra el
   expediente (titular, dirección, RC, letra, fecha).
2. **«Los datos son correctos: Pagar tasa y Validar Expediente»** abriría la pasarela en una VENTANA
   EMERGENTE que la extensión no ve: se saca su URL (`tasaV2.aspx?id=…`, en el `onclick`/la
   respuesta del POST, como las ventanas de subida) y se abre **en una pestaña del grupo**. Enseña el
   nº de operación y el importe: se comprueba que es el de la confirmación.
3. La pasarela es **Redsys**: se elige la **tarjeta guardada** (la de Chrome, con el teclado REAL si
   el desplegable es del navegador: `escritorio.ps1 teclas`, como en `presentar-rite`) → **ID Check**
   (3DS): el usuario lo autoriza en la app de su banco. Es lo único que hace él.
4. Al volver de Redsys la sesión del portal se ha perdido: se entra otra vez por `/SigenerVS/Acceso`
   → «Acceder» → «Continuar» (Cl@ve recuerda el certificado) y se busca el expediente con tipo
   **Existente** + el código. Al cobrarse queda **validado** con su código (`E{año}VF…`).
5. Los cuatro informes están en `https://sgcee.aven.es/sigenervs/informes/` (los parámetros cifrados
   salen de los enlaces de la pestaña 4):
   - **documento de registro**: `Registro.aspx?idecrypt=…`
   - **recibo de la tasa**: `ReciboTasa.aspx?idecrypt=…`
   - **etiqueta**: `Etiqueta.aspx?idccrypt=…&tpccrypt=…&langcrypt=…`
   - **CEE con código de registro**: `Certificado.aspx?idecrypt=…&tpccrypt=…`
6. **Cómo se BAJAN** (el Chrome de la extensión no descarga: `navigate` al PDF, blob, `<a
   download>`, un receptor en 127.0.0.1 —lo corta «Local Network Access»— y el portapapeles —congeló
   la pestaña— fallaron el 02/12/2026). Lo que funciona, el **puente por Drive**:
   ```bash
   cd implementation/backend
   node scripts/presentar_cee/ivace_puente_drive.cjs crear reg tasa etq cert --sesiones <dir>/sesiones.json
   ```
   y en la pestaña del portal, con `javascript_tool`, para cada clave:
   `const b = await (await fetch(URL_DEL_INFORME, {credentials:'include'})).blob(); await fetch(URI_DE_LA_SESION, {method:'PUT', body:b});`
   (las URI del `sesiones.json`; la herramienta bloquea respuestas con `?`, `=` o `&`, así que se
   devuelve solo el estado). Después:
   `node scripts/presentar_cee/ivace_puente_drive.cjs bajar <dir>` → `<dir>/{reg,tasa,etq,cert}.pdf`,
   y los borra de Drive. Comprueba que los cuatro dicen «PDF».

Nombres con que acaban en «1. CEE / CEE {FASE}» (los ponen las subidas del paso 5):
`{nº} – CEE {FASE}_reg.pdf` (documento de registro, su casilla) · `{nº} – TASA.pdf` (recibo) ·
`{nº} – CEE {FASE}_etq.pdf` (etiqueta, su casilla) · `{nº} – CEE {FASE}_fdo.pdf` (el CEE con el
código del IVACE, en la casilla PDF FIRMADO; el del técnico, a OLD). No se deja otra copia «CON
CÓDIGO DE REGISTRO»: la carpeta se manda entera al cliente y saldría dos veces.
**Nunca `_REG`**: Drive busca por nombre SIN distinguir mayúsculas, así que `_REG` pisa el `_reg` del
justificante y lo manda a OLD (pasó en 26RES060_291 y hubo que renombrarlo).

## 5. Guardarlo en la app

```bash
cd implementation/backend
node scripts/presentar_cee.js devuelto <nº> --fase <inicial|final> --registro "<documento de registro>" --tasa "<justificante tasa>"            # en seco
node scripts/presentar_cee.js devuelto <nº> --fase <inicial|final> --registro "<documento de registro>" --tasa "<justificante tasa>" --escribir
```

En seco tiene que leer la fecha del documento: el IVACE la escribe **en letra** en la línea de la
firma («Valencia, a miércoles, 2 de diciembre de 2026.»), y el lector la saca de ahí, no de
«Documento generado a fecha…», que es la de la descarga. Si dice que cae a «hoy», no la ha leído:
se para. Con `--escribir` lo sube el SERVIDOR y, en un CEE INICIAL, salen solos los avisos al cliente
y al instalador (regla 172): **solo con el «sí» del usuario para ese envío**; sin él, `--escribir
--local` (sin avisos; en 26RES060_291 se hizo así). Comprueba `registrado true` y la fecha.

La **etiqueta** y el **CEE con código** van por `presentacionCeeService.subirDevueltoInterno`
(desde `implementation/backend`, con el `.env` cargado):

```js
const svc = require('./services/presentacionCeeService');
await svc.subirDevueltoInterno('expediente', id, 'inicial', { tipo: 'etiqueta', buffer: etq, mimetype: 'application/pdf', nombreOriginal: 'etiqueta.pdf', quien: 'BROKERGY' });
await svc.subirDevueltoInterno('expediente', id, 'inicial', { tipo: 'cee_registrado', buffer: cert, mimetype: 'application/pdf', nombreOriginal: 'CEE INICIAL CON CÓDIGO DE REGISTRO.pdf', quien: 'BROKERGY' });
```

**El CEE que vale en Valencia es el que devuelve el IVACE** (`cert.pdf`, el de `Certificado.aspx`:
logos de la Generalitat / IVACE arriba y el «Código E2026VF…»). `cee_registrado` lo pone en la
casilla **PDF FIRMADO** (`{nº} – CEE {FASE}_fdo.pdf`), manda el `_fdo` del técnico a OLD y deja la
casilla en ámbar para validarla en la app. Antes, ábrelo y comprueba que es el CEE con el código de
registro, no el justificante ni la etiqueta. La etiqueta va a su casilla. Al acabar se mira en la
app: `seguimiento.cee_{fase}` REGISTRADO, con la fecha y los enlaces del justificante, la etiqueta,
la tasa y el PDF FIRMADO (que abre el CEE con los logos del IVACE).

## Al terminar

Cierra las pestañas que abriste y apunta en las notas de la obra el código de registro, la fecha y
la tasa. Lo que la primera vez haya salido distinto de lo escrito aquí, se corrige aquí y en el
documento de conocimiento en el mismo cambio.

## Si algo no cuadra

| Qué pasa | Qué hacer |
|---|---|
| La pestaña se queda en `pasarela.clave.gob.es/Proxy2/ServiceRedirect` | Está el selector de certificados de Chrome abierto: falta la política del paso 1.3 (o Chrome no se reinició) |
| …con la política puesta, y la pestaña del grupo está DETRÁS en la ventana en la que trabaja el usuario | Chrome no resuelve el certificado de una pestaña en segundo plano: la pestaña tiene que estar ACTIVA. La trae Claude al frente (`escritorio.ps1`), sin pedírselo a Fran. Pasa al caducar la sesión del portal (≈20 min sin tocarlo): se encadenan los pasos sin esperas largas (26RES060_291, 02/12/2026) |
| En la pestaña 4 no se puede validar ni pagar | Se está como técnico: solo valida y paga el GESTOR, con el certificado de representante (paso 1.5) |
| No baja ningún informe (nada en Descargas, portapapeles vacío) | Es lo normal en el Chrome de la extensión: puente por Drive (paso 4.6) |
| El justificante de registro aparece en OLD | Se subió otro fichero llamado `…_REG`: Drive no distingue mayúsculas. Se renombra y se recupera el `_reg` |
| Duda que no resuelve la skill | IVACE: `consultas_gcee@ivace.gva.es` |
| «Ya existe un registro para esta referencia catastral» | Es una ACTUALIZACIÓN (5,10 € la vivienda), no un alta: se confirma con el usuario |
| El portal dice que por año es «nueva construcción» | El año del CEE es el de la licencia de obras: se para y se le dice al usuario |
| En la pestaña 3 no hay enlaces de subida, o sale el perfil de la empresa | Se entró con el certificado de representante: Chrome cerrado del todo y entrar con el personal (paso 1.4 y 1.5) |
| «DOC. OBLIGATORIO: Acta de Visita» | Falta el acta firmada por el propietario: se reenvía el enlace de firma desde «Firmas registro CEE» (con el «sí») y el registro espera; ojo al plazo de un mes |
| No se puede elegir a Fran como técnico | No está dado de alta o el IVACE no lo ha validado (paso 0): para |
| Sale la pestaña 5. Inspección | Se para: lo revisa el IVACE antes de dejar pagar |
| No se abre la pasarela de pago | Ventanas emergentes bloqueadas para `sgcee.aven.es` |
