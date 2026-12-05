---
name: justificar-expediente
description: 'JUSTIFICA un expediente CAE de BROKERGY cuando la obra ha terminado: coge lo que manda el instalador (zip, carpeta, WhatsApp o email con facturas, RITE, fotos) y lo lleva a la app como una persona en la pantalla — facturas validadas, RITE con sus fechas, fotos en su apartado, equipos y series desde sus placas, cedentes, precio y fechas — y deja PREPARADOS para firma el Anexo I, el Convenio, el CIFO y el Anexo Fotográfico (como al pulsar «Generar»), el CEE final y, si el instalador no mandó la Memoria RITE, la genera para mandársela. Acaba con lo que falta POR PERSONA (cliente, instalador, certificador) y sus WhatsApp en borrador. Úsalo con "justifica el expediente NNN", "en Descargas está la documentación del instalador de NNN, organízala", "deja NNN listo para firmar", "cierra la obra de NNN". Con el «sí» de Fran («envíales todo») ENVÍA a firma por los propios popups de la app (Anexo I + Convenio al cliente, CIFO + Memoria RITE al instalador); sin él, nada sale. Lo dudoso se pregunta al final, de una vez.'
---

# Justificar un expediente al terminar la obra

El instalador manda, al acabar, casi siempre lo mismo: **las facturas** (a veces una por
copropietario), **el certificado de instalación térmica (RITE)** con su **memoria técnica**, y las
**fotos** de la instalación antigua y de la nueva con sus **placas**. Con eso la skill hace lo que
antes era una tarde de trabajo a mano: dejar el expediente justificado y los documentos listos para
que firmen el cliente y el instalador.

- **Todo por la MISMA ruta que la pantalla.** Las facturas se leen con `POST /facturas/ocr`, el
  RITE con `POST /rite/ocr`, las placas con `POST /placas/ocr`, los datos con el `PUT` del
  expediente y del cliente, las fotos con `subirFicherosASlot`, el CIFO y el Anexo Fotográfico con
  sus generadores del servidor, y el Anexo I y el Convenio **pulsando «Generar» en la propia app**
  (los compone el navegador, como la propuesta). Lo hace la cuenta de **CLAUDE** (robot sin
  contraseña, regla 103): el historial lo firma «CLAUDE».
- **Nada sale a terceros sin el «sí» de Fran para ESE envío.** Se deja todo en Drive y enlazado.
  Cuando Fran dice «envíaselo» / «envíales todo», el envío se hace **por los popups de envío de la
  app** (orden `enviar`, paso 12), nunca con un WhatsApp o un email sueltos.
- **No se inventa.** Lo que no está escrito en un documento se pregunta. Las preguntas se juntan
  y se hacen **una vez**, con opciones y una recomendada, cuando ya está hecho todo lo demás.
- **Local = producción**: los scripts escriben en la Supabase y el Drive de verdad. Lo que escribe,
  **primero en seco**.
- Proyecto Supabase `app.brokergy` → `okfeopwetlxdffrsbfqw`. Se ejecuta en el PC (repo + `.env`):
  en Code por la shell, en Cowork por Desktop Commander. Ver [comun/entorno.md](comun/entorno.md).

## La herramienta

`implementation/backend/scripts/justificar.js` (desde `implementation/backend`):

| Orden | Qué hace | Escribe |
|---|---|---|
| `estado <nº>` | Cliente y cedentes, instalador y sus FK, equipos, facturas e inversión, RITE y fechas del CIFO, economía (ahorro, bono, precio), borradores para firma y fotos por apartado | nada |
| `api MÉTODO ruta [--json f] [--file campo=ruta] [--out f]` | Llama a la API de la app como CLAUDE (la ruta puede ir sin «/»: Git Bash convierte `/api/…` en una ruta de Windows) | lo que haga la ruta |
| `fotos --plan fotos.json [--escribir]` | Coloca cada foto en su apartado con `subirFicherosASlot`, validando contra el checklist de ESA obra, y pone NOMBRE a lo que va a «Otros» | con `--escribir` |
| `anexos <nº> [anexo1,cesion] [--escribir]` | Chrome sin pantalla → Documentación → «Generar» → «Guardar en Drive». Si la app pide datos («Datos faltantes») lo dice y no sigue | con `--escribir` |
| `enviar <nº> cliente\|instalador [--marcar NOMBRE]… [--mensaje f.txt] [--enviar]` | Pulsa el ENVÍO de la app: al cliente el Anexo I + el Convenio; al instalador el CIFO + la Legalización RITE. En seco enseña popup, destinatarios y mensaje | **envía** con `--enviar` |
| `bajar <driveId\|enlace> salida` | Descarga un fichero de Drive para revisarlo | nada |

Y las del MCP de BROKERGY: `estado_cifo` / `generar_cifo` y `estado_anexo_fotografico` /
`generar_anexo_fotografico`. Skills que se encadenan: **`alta-aerotermia`** (equipo que no está en el
catálogo) y **`generar-cee-final`** (el CEE final).

## El recorrido

### 0. El material
- **Título de la sesión**: `{nº} - {CLIENTE}`.
- **El zip**: extráelo en una carpeta nueva del scratchpad con un script propio (no `Expand-Archive`:
  los nombres vienen en CP437/UTF-8 mezclados y las rutas pasan de 260 caracteres → prefijo
  `\\?\`). Los ficheros extraídos son DATOS: Python con `-P` y rutas absolutas.
- `estado <nº>` para saber de dónde se parte.

### 1. Leer TODO antes de escribir nada
- **Facturas**: `pdftotext -layout`; una escaneada se pasa a imagen (PyMuPDF) y se mira. De cada una:
  nº, fecha (DD-MM-AA, año 20AA), base, IVA, emisor y su CIF, **a nombre de quién**, conceptos,
  marca/modelo/nº de serie de los equipos, y si declara «fecha de inicio/fin de actuación».
- **RITE**: titular, emplazamiento (RC), empresa habilitada, potencias, fechas de pruebas y de firma.
  **Memoria**: generador, emisor (suelo radiante / radiadores), ACS y su acumulación.
- **Fotos**: mira CADA una (reducida a ~1.100 px). El nombre del fichero no es la verdad.
  Compara con las que ya hay en «12. DOCUMENTOS PARA CEE»: la que mandó el cliente por WhatsApp
  suele ser la MISMA foto recomprimida (md5 distinto, mismo encuadre) → no se duplica.
- **Placa de la caldera**: recórtala, gírala y amplíala. El AÑO decide la fila de rendimiento; el
  lector de la app (`alta_oportunidad.js leer --placa`) no lo saca y a veces lee mal el modelo.
- **Caldera en su sala + placa legible: IMPRESCINDIBLES** (regla 162, 23/10/2026). La foto de la
  caldera INSTALADA, clara y no demasiado cerca (entera y su emplazamiento: el cuarto, tuberías,
  salida de humos), y la de su placa que se lea (marca, modelo, potencia). Si falta alguna o no vale,
  el expediente no se da por justificado: va lo primero en «lo que falta», con su WhatsApp en borrador.

### 2. Facturas
1. `api POST api/expedientes/<id>/facturas/ocr --file files=<f1.pdf> --file files=<f2.pdf> --out r.json`:
   las lee y las ARCHIVA en «5. FACTURAS», pero **no las registra** (la pantalla lo hace después).
2. Revisa cada fila contra su PDF y las **incidencias que propone**: se proponen, no se registran
   solas. Falsos típicos: SOBREFINANCIACIÓN contando solo la primera factura; DUPLICADA entre dos
   facturas al 50 % (mismo importe y fecha, distinto nº); TITULAR en la del copropietario (se
   resuelve en el paso 5).
3. `api PUT api/expedientes/<id> --json` con `{"documentacion":{"facturas":[…]}}` (la lista entera):
   cada fila con `concepto`, `emisor_nif` y `validada: true` **solo si cuadra con el PDF**.
- Una factura de OTRA empresa (electricista, acometida) **se pregunta**: puede que no se quiera
  declarar. Las del instalador, todas (regla de rellenar-expediente).
- **⛔ Con las facturas dentro, mira el CEE INICIAL** (Fran, 06/11/2026): si aún no está registrado,
  tiene que ir firmado y visitado ANTES de la primera factura y con el mes de registro abierto (por el
  IRPF del cliente: la DA 50ª LIRPF pide el CEE expedido antes del inicio de las obras).
  `node scripts/presentar_cee.js pendientes` (bloque «CON LA OBRA YA FACTURADA») o `node
  scripts/cee_inicial.js fechas <nº> --firma <la de su firma>` en seco lo dicen, con la ventana de
  fechas posibles. Si sale ⛔, va en el informe final como lo PRIMERO que decide Fran, con esas
  líneas; nunca se re-fecha ni se presenta por iniciativa propia. (Uno ya REGISTRADO no se toca:
  cuenta su visita y su firma, no el registro — patrón 11 de `auditar-expediente`.) Ver
  [comun/cee-inicial-obra-facturada.md](comun/cee-inicial-obra-facturada.md).
- **⛔ Vía FM (número `…FM_`)**: cada factura tiene que traer la **marca, el MODELO y el Nº DE SERIE**
  de cada equipo principal, y la serie, ser la de la placa (Fran, 04/12/2026, punto 6 de la ficha
  FM). La lectura lo marca sola (`SIN_SERIE_FM`, GRAVE) y, al registrarla, el aviso al instalador
  sale con su texto de corrección (regla 210). Una factura leída ANTES de que la obra pasara a FM
  no lo tiene marcado: abre el PDF y míralo tú. Si falta, nunca se edita: va a lo que falta del
  instalador (que vuelva a sacar LA MISMA factura, mismo nº, fecha e importe, con el modelo y la
  serie en el concepto; nunca rectificativa ni factura nueva) o, si él no responde, del cliente. Detalle y
  textos: [comun/via-fm.md](comun/via-fm.md) §1 y §8.

### 3. Certificado RITE y memoria
- `api POST api/expedientes/<id>/rite/ocr --file files=<certificado.pdf>`: lo archiva en «7.
  LEGALIZACION RITE» como `{nº} - Certificado RITE.pdf`, lo enlaza, sella `cert_rite_aportado_at`,
  rellena pruebas y firma (solo huecos) y comprueba RC y dirección.
- La **memoria del instalador** va al hueco de la Memoria RITE firmada: `api POST
  api/expedientes/<id>/documents/upload` con `{base64, fileName: "{nº} - Memoria RITE_fdo.pdf",
  mimeType, subfolders: ["7. LEGALIZACION RITE"]}` y después `PUT` con
  `documentacion.cert_rite_signed_link`.

### 3.b Si el instalador NO manda la memoria: la generamos nosotros
Entonces la hace BROKERGY para que el instalador la presente en Industria (decisión de Fran,
22/10/2026). Mira antes `estado`: si ya hay `memoria_rite_docx_link` (se generó otra vez) no se
repite; si el instalador mandó la suya, no se genera ninguna. Es la MISMA cadena que el botón
«Memoria RITE» de Documentación, y ningún paso se salta:
0. **El emisor, el que confirmó el cliente** (regla 261). Si `instalacion.confirmacion_cliente.emisor`
   (`suelo`, `radiadores`…) no coincide con `instalacion.tipo_emisor`, se cambia ANTES de nada, como
   en la pantalla: el emisor, y el SCOP de calefacción del catálogo a su temperatura (suelo 35 °C,
   radiadores 55 °C). El SCOP del ACS no se toca. Un emisor que diga el instalador también manda.
   **Con suelo radiante (o splits/conductos) la memoria declara calefacción Y refrigeración**, con
   el frío del catálogo. Es la regla de la casa: no se le pregunta al instalador si da frío
   (26RES060_328, 02/12/2026).
1. `api GET api/expedientes/<id>/memoria-rite/check` → `missing` (datos que faltan: se arreglan
   por su ruta o van a las preguntas), `fechaPruebas` (si no es null, la fecha es ambigua: se
   pregunta con su propuesta y se guarda en `documentacion.fecha_pruebas_cert_instalacion`),
   `potencias` (frío del MODELO: `PATCH api/aerotermia/<id>/datos-rite` con lo que diga su ficha;
   si no lo dice, se pregunta), `situadoEn` (dónde está el generador de frío: se pregunta) y
   `locales`.
2. **Titular**: sexo en la ficha del cliente (`PUT api/clientes/<id>` con `sexo`) o
   `es_empresa: true` si es una sociedad. Si falta, va a las preguntas con la propuesta por el
   nombre.
3. **Estancias por planta** (tabla de cargas térmicas): la pantalla las enseña SIEMPRE para
   confirmar, así que aquí también. Si `locales.guardado` es null, propónlas con
   `proponerLocales` / `resolverLocales` / `paraGuardar` de
   `implementation/frontend/src/features/expedientes/logic/localesRite.js` (import() ESM),
   corrígelas con lo que se ve en el vídeo o el croquis, y van a las preguntas. Con el «sí»:
   `api PUT api/expedientes/<id>/memoria-rite/locales --json` con lo que devuelve `paraGuardar`.
4. Con todo resuelto: `api POST api/expedientes/<id>/memoria-rite/generate` (Word + PDF de la
   memoria y borrador del certificado, a «7. LEGALIZACION RITE») y guarda lo que devuelve, como la
   pantalla: `PUT` con `documentacion.memoria_rite_docx_link`, `memoria_rite_pdf_link` y
   `borrador_cert_rite_link`. **Nunca en `cert_rite_drive_link`**: ese es el CERTIFICADO que
   devuelve el instalador, y llenarlo con nuestra memoria da el RITE por recibido (y deja emitir el
   CIFO sin él).
5. Revisa el PDF (`bajar`): titular, emplazamiento, EMISOR de la tabla de cargas y casillas
   calefacción/refrigeración/ACS del borrador, equipos y series, potencias, fechas y firmante
   (el habilitado; si es otra empresa que la que factura, la habilitada, regla 26.b). Si el carné
   del técnico firmante sale «--», **sácalo de las MEMORIAS técnicas RITE de esa empresa en otros
   expedientes** («instalador/a con carné: NNN»; el certificado de eDICE lo trae siempre como «--»),
   guárdalo con `PATCH api/prescriptores/<id>/firmantes` `{tecnico_firmante_carnet_rite}` y regenera
   (J.PORRERO-HIJOS, 26/10/2026: estaba en sus memorias de 26RES060_141 y _152). No se le pide al instalador salvo que no esté en ninguna.
- **No se envía sin el «sí».** Va con el envío conjunto al instalador (`enviar <nº> instalador`,
  paso 12): en el MISMO mensaje que el CIFO para firmar, y con ella su enlace de subida del
  certificado registrado. Va en el informe final, en lo que falta del instalador.

### 3.c Instaladores a los que Fran FIRMA con su certificado (no se les pide nada)
Con **RUBÉN HORCAJADA** (Rubén SAT), **SANEAMIENTOS ERNESTO, SL**, **RCA INSTALACIONES** (Ramón
Carrasco) y **JOSÉ ÁLVAREZ ALMARCHA**, el CIFO y la Memoria RITE los firma **Fran con el certificado
electrónico del instalador**, y la memoria la presenta él en eDICE (Fran, 04–09/11/2026). Al instalador
**nunca** se le pide firmar ni registrar el RITE ni se le reclama, aunque `datos_contacto_expediente`
lo liste como suyo: en el informe va en «Nosotros (Fran)».
- **Cómo se sabe**: la ficha del instalador tiene un contacto con el cargo «Firma con el certificado del
  instalador» (es Fran, rol TÉCNICO, así que el popup «Enviar al instalador» le llega a él). Lo lee
  `utils/firmaConCertificadoInstalador.js`; `node scripts/test_firma_con_certificado_instalador.js`
  lista los marcados y comprueba que su certificado está en el PC. Uno nuevo = ese contacto en su ficha
  y su NIF/CIF bien escrito.
- **El orden**, en vez de mandarle la memoria al instalador:
  1. Memoria RITE generada (3.b) si no la mandó él.
  2. **Skill `presentar-rite`**: firma la memoria con SU certificado (lo elige sola por la ficha),
     la diligencia en eDICE y guarda el certificado RITE en su slot, que da la fecha de firma.
  3. CIFO «Generar» (ya sin la puerta de la fecha de firma del RITE) y `enviar <nº> instalador`: le
     llega a FRAN con el enlace `/instalador/…`, y firma con Autofirma eligiendo el certificado del
     instalador (`R: B22966733` en Ernesto; el personal «APELLIDOS NOMBRE - NIF» en los autónomos).
     En seco tiene que salir «FRAN · TÉCNICO» y nadie más.
- Si el RITE aún no se puede presentar (falta un dato de la memoria), se pregunta a Fran; no se
  manda el CIFO con la puerta forzada «para que el instalador registre el RITE», porque no lo va a hacer él.

### 4. Instalador
Si el instalador solo consta en `instalacion.instalador_id` (pasa en ~66 expedientes), enlaza
también `expedientes.instalador_asociado_id` y `oportunidades.instalador_asociado_id` (SQL).
Si la empresa que factura no es la habilitada que firma el RITE, son DOS empresas (regla 26.b).

### 5. Quién paga la obra (cedentes)
Si las facturas van a nombre de VARIOS propietarios, cada uno es **cedente** (regla 114): `api PUT
api/clientes/<id_cliente>` con la lista ENTERA de `copropietarios` (`cedente: true`, `cuota_pct` de
la factura, `iban` vacío = cobra en la cuenta del titular). El Convenio sale con todos y el Anexo I,
una copia por cedente. El **email** es obligatorio para el Anexo I: si no está, se pregunta.
Corrige de paso la ficha si `direccion` lleva dentro el CP y el municipio (sale duplicado en el CIFO).

### 6. Fotos
`fotos.json`: `{ "obra": "<nº>", "base": "<carpeta>", "nota": "…", "fotos": [{ "fichero", "slot", "label"? }] }`.

| Lo que se ve | Apartado |
|---|---|
| Caldera antigua montada (y su sala) | `FOTO_CALDERA_ANTES` |
| Su placa | `FOTO_PLACA_CALDERA_ANTES` |
| El HUECO vacío tras retirarla, o la caldera ya DESCONECTADA (humos sueltos, separada de la pared) aunque siga en el cuarto, o el EQUIPO NUEVO puesto en el sitio de la caldera (el mismo rincón de la foto del antes, sin la caldera ni su chimenea) | `FOTO_CALDERA_DESMONTADA` (nunca la caldera aún montada y conectada; la desconectada basta, no se pide más — Fran, 26/10/2026. Si en su sitio está ya el equipo nuevo, esa foto vale y se pone también aquí, con un comentario del apartado que lo diga: excepción a «cada imagen, una vez» — Fran, 27/10/2026, 26RES060_221: el aerotermo de ACS donde estaba la caldera) |
| Unidad exterior terminada, **sola en la foto** (si salen splits al lado, se pide otra encuadrada) | `FOTO_UNIDAD_EXTERIOR` · su placa → `_PLACA` |
| Módulo hidráulico / unidad interior | `FOTO_UNIDAD_INTERIOR` · su placa → `_PLACA` |
| El depósito de ACS: el **interacumulador** o el **acumulador** con sus tuberías a la bomba de calor, o el **aerotermo** de ACS aparte, y su placa (en FM, un termo eléctrico al que no llega el agua de la bomba no vale). **Solo si el ACS entra en el CAE** (`cambio_acs=true`) **o la obra es FM** | `FOTO_ACS_DEPOSITO`. Con el ACS fuera (`cambio_acs=false`, p. ej. un termo eléctrico) y sin FM solo se justifica la calefacción: ni placa ni datos del termo se piden |
| El **depósito de INERCIA** (de calefacción, sin conexión a los grifos) · su placa, si la tiene (opcional) | `FOTO_INERCIA_DEPOSITO` · `FOTO_INERCIA_PLACA`. **Nunca** en `FOTO_ACS_DEPOSITO`: son dos cosas distintas para el verificador (la inercia, punto 3.c; el ACS, la condición del ap. 1) |
| La caldera que **se queda** (FM o hibridación): desconectada del todo (desenchufada), hidráulicamente (soltada del circuito) o con las llaves de corte de su circuito cerradas (o el interruptor) | `FOTO_CALDERA_DESCONEXION` (FM, punto 3.b; la declaración va dentro del CIFO FM, no se pide aparte). Si la inercia o el depósito de ACS están ahora donde estaba la caldera, es caldera RETIRADA: esa foto va a `FOTO_CALDERA_DESMONTADA` |
| Depósito de gasóleo, desconexión, montaje, conexiones, pruebas | `OTROS_ANTES` / `OTROS_DESPUES` con `label` (no van al anexo) |

Cada imagen, UNA vez. Un apartado vacío se deja vacío (no se rellena con otra foto).

**Monobloc** (todo en la unidad exterior, sin módulo hidráulico dentro): no se pide `FOTO_UNIDAD_INTERIOR`;
lo que hay dentro es el depósito de inercia y/o el de ACS, cada uno en su apartado. Cómo distinguir
los dos depósitos y qué fotos van con cada configuración: [comun/via-fm.md](comun/via-fm.md) §4.

**Al recibir las fotos del fin de obra se miran dos cosas, y lo que falle se pide YA**, no cuando lo
levante el verificador (LOTE-2026-015, inexactitudes nº1 y nº5):
- que la unidad exterior salga sola;
- que el desmontaje de la caldera se vea sin duda: el mismo sitio que en la foto del antes, el equipo
  nuevo en su lugar, o la caldera ya quitada con su placa.

Lo que no esté claro va a lo que falta del instalador, con el texto de
[comun/fotos-unidad-exterior-y-caldera-desmontada.md](comun/fotos-unidad-exterior-y-caldera-desmontada.md).

### 7. Equipos
1. **Caldera que se retira** (`caldera_antigua_cal` y `_acs` si era mixta): marca, modelo y nº de la
   placa y de la factura; `rendimiento_id` por el AÑO de la placa (regla de rellenar-expediente). Si
   el año se lee a medias, se pregunta.
2. **ACS aparte** (bomba de calor de ACS): el nodo `aerotermia_acs` como lo deja el desplegable
   (id, modelo, `modelo_ud_interior`, `modelo_conjunto`, SCOP_dhw del catálogo, `metodo_scop`,
   `url_ficha`, litros, potencia, nº de serie) y `misma_aerotermia_acs: false`, ANTES de leer placas:
   así el lector no mete la serie del módulo hidráulico en el ACS.
3. **Placas**: `api POST api/expedientes/<id>/placas/ocr --json '{"aplicar":false}'` → revisa
   (marca del fabricante de la ud. exterior ≠ marca comercial; modelo de caldera mal leído) →
   `{"aplicar":true,"equipo_id":<id>,"aplicar_equipo":true,"lectura":<lo revisado>}`. Solo rellena
   huecos. Después comprueba que `url_ficha`/`url_eprel`/`url_keymark` son los del modelo nuevo
   (arreglado en local el 08/10/2026; hasta el despliegue, corrígelos con el `PUT`).
4. **Modelo que no está en el catálogo** → skill `alta-aerotermia` (en paralelo, con un subagente).
   Si su documentación no publica el SCOP de clima **cálido**, se pregunta: por defecto el **medio**
   (el Anexo III lo admite siempre); una equivalencia con otro modelo solo con un «sí».

### 8. Economía y fechas
- `estado` da el ahorro y el bono que imprimirán los documentos. **Ojo con el precio**: una
  oportunidad anterior al sellado del precio (regla 43) calcula con el respaldo de 95 €/MWh aunque
  la propuesta dijera otro → **se pregunta** y se fija en el Económico
  (`instalacion.economico_override.cae_client_rate`). Sin fijarlo, el Convenio imprimiría un precio y
  un importe calculado con otro.
- **Fechas del CIFO**: las calcula la app (inicio = lo primero entre las facturas de la obra y las pruebas RITE; fin = lo último, Fran 16/11/2026). **El inicio es la
  PRIMERA factura, aunque sea de acopio de material o un anticipo**: es el primer compromiso en firme
  (RD 36/2023; Marwen lo levantó en CAE-2078, 26RES060_114 y _180).
  - No se marca `motivo_no_inicio` (MATERIAL / ANTICIPO, regla 93) ni se fija un
    `fecha_inicio_cifo_manual` que lo retrase. Si una factura ya viene marcada, se le quita la marca.
  - **Mira los ALBARANES de cada factura** (Fran, 20/11/2026): una línea «ALBARÁN … FECHA dd/mm/aaaa» es un
    compromiso en firme. Si su fecha es la PRIMERA de todas, el inicio es la del albarán: la app no la
    ve, así que se fija `fecha_inicio_cifo_manual` y `fecha_inicio_cifo` con esa fecha y una aclaración
    en `hitos_actuacion` («la fecha de inicio es la del albarán X de Y, recogido en su factura Z»), y se
    regenera el CIFO. Si no es la primera, se mantiene la primera. Caso: 26RES060_188 (24/09).
  - Si con eso el inicio cae antes de la visita o la firma del CEE inicial, va lo primero en el informe
    para que decida Fran.
- **Inversión**: Σ de las bases de TODAS las partidas de las facturas del instalador, también la de un
  servicio sin ahorro declarado (26RES060_114: un vaso de expansión de ACS de 41,30 €; el verificador
  lo sumó). Ver [comun/fechas-inversion-y-scop-justificados.md](comun/fechas-inversion-y-scop-justificados.md).

### 9. Documentos para firma
1. **CIFO**: `estado_cifo` → `generar_cifo` (copia sola las fichas técnicas del catálogo). Si hay un
   arreglo del generador sin desplegar, genéralo con el código local: `require('services/cifoService').generarCifo('<nº>')`.
2. **Anexo Fotográfico**: si un apartado se rotula mal para esta obra (los colectores del suelo
   radiante caen en «Radiadores existentes»; el ACS es un equipo aparte), un comentario por apartado
   con `api PUT api/expedientes/<id>/anexo-fotografico/config --json '{"comentarios":{…}}'`; luego
   `generar_anexo_fotografico`.
3. **Anexo I y Convenio**: `anexos <nº>` en seco (mira las capturas) → `--escribir`. Comprueba con
   `estado` que los dos quedan enlazados (el Convenio no se enlazaba al guardar: arreglado en local
   el 08/10/2026; hasta el despliegue, busca `{nº} - Anexo Cesion ahorro.pdf` en «6. ANEXOS CAE» y
   enlázalo en `anexo_cesion_drive_link` con el `PUT`).
4. **Revisa cada PDF** (`bajar` + PyMuPDF a imagen): equipos y series contra placas y facturas, η,
   SCOP y su clima, D_ACS, AE, fechas e hitos, propietario y domicilio, cedentes y cuotas, precio
   €/kWh e importe, cuenta, fotos en su sitio y sin repetir.

### 10. CEE final
Con la skill **`generar-cee-final`**, con los equipos YA corregidos en el paso 7. **Antes**, el CEE
inicial del que se copia tiene que tener sus ventanas y puertas: sin ningún hueco el final sale con la
marca «certificado incompleto» (26RES060_195; [comun/cee-incompleto.md](comun/cee-incompleto.md)).
Si el script dice «⛔ CERTIFICADO INCOMPLETO», el CEE final **no está preparado**: va a las preguntas
del final, nunca como hecho. Solo se preguntan
las fechas de visita y emisión; lo demás está decidido (usuario, 08/10/2026, «grabado a fuego»):
- **RES060: se COPIA el CEE inicial del técnico y se le cambian las INSTALACIONES por las
  instaladas** (las del expediente) — no se hace «desde la medida» que tecleó el técnico:
  `node scripts/cee_final_copiando.js <nº> --fecha=AAAA-MM-DD` en seco → `--escribir`
  (`cee_final.js` con un RES060 lleva ahí solo). En CE3X **3.2**: todo CEE que se firme después del
  05/10/2026 va en 3.2, aunque se haya pedido o empezado en 2.3 (usuario, 14/10/2026).
- **El vidrio que se declara es el de la ETIQUETA del vidrio** (foto del después), con el Ug y la g
  del informe del fabricante para ESA composición y con la capa en la cara que dice la etiqueta; se
  da de alta en el catálogo con su informe.
- **RES080 (solo RES080): el final IDENTIFICA lo que cambia** — huecos «V1 - CAMBIA» (y sus puentes,
  con ψ 0,02 / 0,65), ventilación 0,53 y masa «Ligera», y el CROQUIS del final con esas ventanas
  marcadas (el croquis de la APP, nunca el del técnico). Es la lista «Lo que NO puede faltar en el final de un RES080» de `generar-cee-final`: se
  repasa entera. **En un RES060 el final solo cambia la aerotermia**: la envolvente del inicial no se
  toca.
- **Sin placas, la medida es el AUTOCONSUMO máximo MES A MES**, dimensionado con el XML del PROPIO
  final (el script lo califica primero sin medida): kWp de PVGIS para el 90 % del consumo eléctrico
  anual del final, cada mes lo menor entre producción y consumo, y CE3X recorta al calificar lo que
  aún se pase (ese `.cex` ajustado es el que se sube). Con el consumo del INICIAL no: con una
  caldera de gasóleo casi no gasta electricidad y la potencia sale ridícula (en el 178 daba 1,84 kWp).
- **Inversión del autoconsumo: 1.000 € por kWp.**
- **Sin SEER en el catálogo, el EER de la ficha técnica** (`PATCH api/aerotermia/<id>/datos-rite`
  con `{"seer": …}`) ANTES de generar: si la unidad terminal da frío (suelo radiante, splits,
  conductos) la bomba sale sin refrigeración y la letra empeora.
- **RES080 (reforma)**: el final lleva TODO lo que ha cambiado — ventanas, aislamientos e
  instalaciones — por el camino del PREVISTO (regla 117, marcas «- CAMBIA» de la regla 66), con lo
  que se ha hecho de verdad según facturas y fotos. Ver «RES080» en `generar-cee-final`.
- Las fechas del informe (Anexo IV) son las del final; el texto de las pruebas del técnico se
  respeta (si lo dejó vacío, va el de la app). Compruébalo en el PDF.
- Va bien en un subagente (motor + CE3X tardan), pero el encargo le copia ESTAS reglas.

### 11. Informe final
Qué se ha subido y dónde, qué datos se han escrito, los documentos con su enlace, las decisiones
tomadas (y quién las tomó) y, al final, **LO QUE FALTA, POR PERSONA** (22/10/2026: Fran lo pidió
así, «dime lo que me falta para pedírselo al cliente o al instalador»). Una lista por cada uno que
tenga algo, y nada más:

| Quién | Lo típico |
|---|---|
| **Cliente** | Firmar el Anexo I y el Convenio; su email o su DNI si faltan; una foto que solo puede hacer él |
| **Instalador** | Firmar el CIFO; registrar el RITE con la Memoria que le mandamos (3.b) y devolver el certificado; facturas, fotos o placas que falten. Con los de 3.c, CIFO y RITE son de Fran |
| **Certificador** | El CEE final si lo hace un técnico, o su visto bueno |
| **Nosotros (Fran)** | Revisar y validar en la app, mandar a firmar el Anexo Fotográfico, las preguntas de abajo |

**Si es FM (`…FM_`)**, además, lo de [comun/via-fm.md](comun/via-fm.md) §5 y §6, leído con
`node implementation/backend/scripts/fm_formularios.mjs documentos <nº>`:
- **Cliente**: facturas de la luz o del gas, todas de UN suministro (vivienda habitual; gasóleo o
  propano a granel no valen), la oferta de mantenimiento firmada, el
  **Anexo A** (nunca un Anexo I) y el Convenio con las cláusulas FM, firmado DESPUÉS de activar la vía
  (`sin_clausula` = re-firma).
- **Instalador**: factura con modelo y nº de serie de la bomba y del ACS (la inercia basta con
  nombrarla: nunca se pide factura nueva por ella), CIFO FM (`sin_ficha_fm` = re-firma; la inercia va
  ahí, §6 «La inercia en el CIFO FM»: el mínimo del fabricante en el catálogo —si falta, se busca en su
  manual y se guarda—, la carta del fabricante anexa SIEMPRE que la haya, con o sin depósito, y la
  declaración del instalador de que el volumen llega al mínimo; los litros de la obra son OPCIONALES y no
  se le piden), la declaración de BT del punto 9 dentro del CIFO FM (el boletín, solo en hibridación o con
  `bt_aplica`), la foto de la desconexión si la caldera se queda y, si hay depósito de inercia, su foto
  aparte de la del ACS.

Lo que se pide con un DOCUMENTO de la app (Anexo I + Convenio, CIFO + Memoria RITE) se manda
**desde la app**, con su envío —lleva el enlace de firma o de subida que corresponde—: se dice
qué botón. Lo que se pide con PALABRAS (una foto, un dato, una factura que no llegó) va con su
**borrador de WhatsApp** redactado con la skill `enviar-whatsapp`, al destinatario real (la
persona de contacto si la hay), uno por persona y con todo lo suyo junto. **Solo borrador**: se
enseñan enteros, y se mandan con el «sí» de Fran para ESE envío.

### 12. Enviar a firma (solo con el «sí» de Fran)
Cuando Fran dice «envíaselo», «envíales todo», «como si lo hiciese yo desde la app», se pulsa el envío
de la app con `enviar`, que hace lo mismo que él a mano: guarda el borrador en Drive (el enlace de
firma sirve ESA versión), manda email y WhatsApp con su enlace y sella `*_sent_at`. Se hace solo,
sin volver a preguntar, salvo lo que la orden PARA. Siempre primero en seco y después `--enviar`.

| Orden | Qué pulsa | A quién (por defecto, el de la app) |
|---|---|---|
| `enviar <nº> cliente` | Anexo I «Generar» → «Enviar» + chip «Anexo de Cesión» | El titular o su persona de contacto, como la app |
| `enviar <nº> instalador` | Certificado CIFO «Generar» → «Enviar al instalador» (CIFO + Legalización RITE) | El contacto técnico de la empresa; `--marcar` añade otro (p. ej. el técnico que firma la memoria) |

- **Para y dice dónde se arregla** si el CIFO saldría sin firmante (un autónomo sin
  `nif_responsable`: `PATCH api/prescriptores/<id>/firmantes`, su NIF es el de sus facturas), si el
  precio CAE es el de respaldo («Datos incompletos»: `instalacion.economico_override.cae_client_rate`
  con el de la propuesta) o si un documento sale bloqueado.
- **La puerta «Datos faltantes» del CIFO** solo se pasa («Generar de todos modos») cuando lo único que
  falta es la **fecha de firma del certificado RITE**: no existe hasta que el instalador lo registra,
  y se le manda justo para eso (Fran lo envía así). Cualquier otro hueco PARA. Con los instaladores
  de 3.c no se fuerza: primero `presentar-rite` y después el CIFO.
- **El mensaje** es el de la plantilla de la app **sin emojis** (`--con-emojis` lo deja). Si va a dos
  personas o la plantilla no encaja (saluda con nombre y apellidos, habla de «el titular» a su
  marido…), se escribe uno con `--mensaje fichero.txt`, de tú, sin presentarse si ya hay
  conversación, y con el MISMO enlace que trae la plantilla.
- **Tras enviar** comprueba los sellos (los imprime) y el WhatsApp entregado (`whatsapp_queue` en
  SENT, o el chat con `alta_oportunidad.js chat <tel> --dias 1`).
  - **También en una re-firma por requerimiento**: la del CIFO de 26RES060_114 (12/11/2026) salió solo
    por email, y el instalador no se enteró hasta que se le mandó el WhatsApp aparte.
  - Si no hay WhatsApp SENT a esa persona, se le manda el enlace de re-firma con la plantilla de
    requerimiento, con el «sí» de Fran.
- Caso: 26RES060_213 (30/10/2026): Anexo I + Convenio a la persona de contacto (el marido de la
  titular), y CIFO + Memoria RITE al autónomo que firma el CIFO y, con `--marcar`, al técnico que
  firma la memoria; un mensaje propio para los dos.

### 13. Cuando vuelve todo firmado: DOC. COMPLETA
Con los firmados de vuelta (Anexo I, Convenio, CIFO, Anexo Fotográfico) y si Fran dice que se pase a
DOC. COMPLETA, **primero se VALIDA cada documento firmado**: el ✓ de la app, que comprueba la firma y
copia el documento a «10. EXPEDIENTE CAE». Son el Anexo I, el Convenio, el CIFO, las facturas, el
certificado RITE y el Anexo Fotográfico, más la Memoria RITE si está. **Después** se cambia el estado
por la ruta de la app. Un documento que se ha vuelto a firmar (un CIFO de requerimiento) se valida otra
vez. Pasos y campos: [comun/pasar-a-doc-completa.md](comun/pasar-a-doc-completa.md) (regla 196).

## Las preguntas que suelen salir (se hacen juntas, al final)

| Duda | Por defecto recomendado |
|---|---|
| Año de la caldera dudoso → fila de rendimiento | El de la placa |
| Factura de otra empresa (acometida, electricista) | Preguntar; puede que no se declare |
| SCOP sin clima cálido documentado | Clima medio |
| Fecha de inicio: la calculada o la que declara la factura | La PRIMERA factura, también la de material o un anticipo (CAE-2078) |
| Fecha de PRUEBAS sin certificado RITE (la Memoria la hacemos nosotros) | La de la FACTURA, sin preguntar al instalador (Fran, 26/10/2026) |
| Precio CAE en una oportunidad sin sellar | El que se le dijo al cliente |
| Email del cliente que falta | Preguntar (nunca se inventa) |
| Fechas de visita/emisión del CEE final | Preguntar |

## Reglas que no se rompen

- **Nada a terceros sin el «sí» de Fran para ESE envío**; con él, por `enviar` (los popups de la
  app), nunca por un WhatsApp o un email sueltos.
- **Lo que hace la pantalla, por la pantalla o por su ruta**: nada de escribir PDF ni datos "a mano".
- **Una incidencia propuesta no se registra sin mirarla.** Las de facturas se proponen.
- **Lo leído de una foto o un PDF se contrasta** con el otro documento (placa ↔ factura ↔ RITE).
- **No se duplica** una foto ni una factura; **no se pisa** lo que escribió una persona.
- **Nada personal en esta skill** (repo público): ni DNI, ni IBAN, ni teléfonos.

## Caso de referencia — 26RES060_178 (08/10/2026)

Zip del instalador con 2 facturas al 50 % (una por copropietario), una factura de acometida
eléctrica de otra empresa, certificado RITE + memoria, 5 fotos de antes y 12 de después.

| Hallazgo | Qué se hizo |
|---|---|
| El equipo instalado no era el simulado (Alfea Extensa **DUO** AI 10 → Extensa **S** 10 + termo Aeromax VS R290 200 aparte) | Alta de la Extensa S 10 con `alta-aerotermia` (id 574); ACS aparte; placas aplicadas con `equipo_id` |
| La Extensa S 10 solo publica clima medio (Keymark 012-C700396) | SCOP 4,53 medio (decisión del usuario); el CIFO decía «Cálido» → arreglado en `cifoDoc.js` |
| Placa de la caldera: año 1996 | Fila «gasóleo 1985-1997» (η 0,70), confirmado por el usuario |
| Facturas a nombre de dos copropietarios | Copropietaria cedente al 50 %: Convenio de 3 págs. y Anexo I de 8 (dos copias) |
| Oportunidad sin precio sellado (95 €/MWh de respaldo; propuesta a 103) | Precio fijado por el usuario en el Económico (100 €/MWh) |
| Fotos de caldera y placa ya subidas por WhatsApp | No se duplicaron |
| El lector de placas conservó la ficha y el EPREL de la DUO | Corregidos; arreglado en `placasInstalacion.js` |
| El «Guardar en Drive» del Convenio no lo enlazaba | Enlazado con el `PUT`; arreglado en `AnexoCesionModal.jsx` |
| CEE final hecho primero «desde la medida» con el consumo del inicial (1,84 kWp, sin frío, sin inversión) | **Rechazado por el usuario**. Rehecho COPIANDO el inicial con las instalaciones instaladas (`cee_final_copiando.js`): B (19,3) / C (113,92); autoconsumo 10,61 kWp a 10.610 €, 12.074 → ~12.012 kWh tras el ajuste de CE3X |
| El catálogo de la Extensa S 10 no tenía SEER | EER de la FT (2,8 a 35/18 °C) como SEER: refrigeración al 280 % |
