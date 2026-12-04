---
paths:
  - "implementation/frontend/src/features/{clientes,cobro}/**"
  - "implementation/frontend/src/features/admin/views/{PrescriptoresList,PrescriptorDetailModal}.jsx"
  - "implementation/backend/routes/{clientes,prescriptores}.js"
  - "implementation/backend/services/{notifyContacts,cobroService,clientesRelaciones,whatsappClientesSync}.js"
  - "implementation/backend/utils/{normalization,justificanteBancario}.js"
  - "implementation/frontend/src/features/expedientes/utils/docContacts.js"
  - "implementation/frontend/src/features/expedientes/components/ContactoPickRow.jsx"
  - "implementation/frontend/src/utils/{tiposEmpresa,contactoCliente}.js"
  - "implementation/frontend/src/features/expedientes/logic/cedentes.js"
---
# Clientes y partners — fichas, propietarios y cedentes, contactos comercial/técnico, cobro y venta cruzada (nivel 2)

> Esta regla se carga SOLA cuando se lee o edita un fichero de esta área. Es lo que no se puede
> romper; el detalle (el porqué, lo medido, los casos) está en `docs/conocimiento/clientes/`.
> Antes de cambiar el comportamiento de algo, lee el documento de su tema (lista al final).
> Las rutas de los enlaces son relativas a la raíz del repo.

## Reglas críticas (texto íntegro)

9. **DNI único**: La columna `clientes.dni` tiene constraint `UNIQUE`.

10. **Modales de Clientes / Partners**: Nunca cerrar al clicar fuera. Solo "X" o "Cancelar".

36. **La CONFIRMACIÓN DE COBRO es un formulario de la app, no de Tally**: `/cobro/:id?token=` cualifica al cliente (tarifa · fotovoltaica · IRPF) y confirma sus datos de pago cuando el S.O. ya nos ha pagado (lote en "PTE. PAGO BROKERGY A CLIENTE"). Se manda desde la **fase 7 del lote, "Pago a los clientes"**, con un WhatsApp de enhorabuena que lleva la cuenta que tenemos **enmascarada** (nunca entera en un mensaje), y en el formulario la cuenta se confirma con dos botones («Sí, es correcta» / «No, es otra»). `/cobro/demo` lo enseña sin tocar nada. Lo obligatorio va AL FINAL y lo comercial delante, y **nunca retiene el cobro**. La forma de pago solo se pregunta a quien asume el coste (`discountCertificates` la calla, porque su convenio no la menciona), y las dos opciones NO cuestan lo mismo: el descuento va sobre la BASE sin IVA y la factura lo repercute, así que sale marcada `desaconsejada` con lo que cuesta de más y el retraso del cobro. **Cambiar de IBAN exige justificante NUEVO** —el anterior acredita la cuenta vieja— y el cambio va lo primero en el aviso al staff. Los datos van a `clientes` y el justificante a su slot de siempre; en `documentacion.cobro`, solo metadatos con RPC de MERGE. Fuentes únicas: [logic/cobroForm.js](implementation/frontend/src/features/cobro/logic/cobroForm.js) (qué se pregunta) y [cobroService.js](implementation/backend/services/cobroService.js) (a quién y con qué datos). **Después de confirmar** (2026-10-13, adminOnly): el aviso al staff dice cuándo han confirmado TODOS los del lote; «Remesa SEPA (BBVA)» descarga un `pain.001.001.03` con el VERIFICADO menos los honorarios por `bloquePago`, **solo de los que se MARCAN** en su popup, y deja FUERA, diciendo por qué, a quien no ha confirmado, no tiene verificado, tiene un IBAN que no pasa el control, pidió factura sin cobrar o **ya tiene el justificante subido** (`cobro.transferencia`: está pagado, y desde el 23/10/2026 ya no sale en ninguna remesa ni en el popup del justificante); el justificante del banco va a la documentación del lote y **nunca al cliente** (lleva a todos); al subirlo, el popup avisa de la transferencia (cuenta enmascarada, concepto tal cual lo verá en el banco) y PROGRAMA la reseña de Google con el texto revisado, que despacha [pagoClientesService.js](implementation/backend/services/pagoClientesService.js) entre 9 y 21 h y que nace APAGADO (`RESENA_PROGRAMADA_ENABLED`). **La gestión se puede REGALAR** desde la fila (ADMIN, «🎁 No cobrarle la gestión», `documentacion.cobro.gestion_bonificada`): no se cobra, no se pregunta, la remesa no la descuenta y —al revés que «Descuento Certificados»— el mensaje, la portada y el aviso de transferencia lo CUENTAN como regalo; con remesa generada ya no se cambia, y `cobro` está en `CLAVES_PROTEGIDAS`. **La cuenta se puede VALIDAR A MANO** (ADMIN, «✓ Validar a mano», `POST /api/lotes/:id/cobros/:expId/validar-manual`) para el cliente que desconfía del enlace: sella `completado_at` con `origen: 'manual'` y `validado_manual`, solo sobre la cuenta que YA consta (una nueva se cambia antes en la ficha con justificante), y se deshace solo si es manual y sin remesa. **La FACTURA de la gestión** («🧾 Emitir factura de la gestión», ADMIN, [facturaGestionCae.js](implementation/backend/services/facturaGestionCae.js)) se hace al CLIENTE o a su INSTALADOR, contra el MISMO libro de facturas de AppSheet que los CEE directos (serie `{YY}ING_{n}`, artículo `529a035b`); el PDF se guarda en TRES sitios (carpeta FACTURAS de AppSheet, contabilidad «ING - SERVICIOS DE INGENIERIA / FACTURAS VENTAS»/{año}/{mes} —la de «CAE» es solo para los S.O.— y «5. FACTURAS» del expediente con nombre propio); emitirla fija la forma de pago en «factura» (o la remesa descontaría otra vez), y marcarla cobrada la marca PAGADA en la hoja y deja entrar al cliente en la remesa con la ayuda íntegra. Tras tocarlo: `node implementation/backend/scripts/test_factura_gestion.js` (contra una copia del libro). **Al INSTALADOR se le avisa UNA vez por lote** («📣 Avisar a los instaladores», adminOnly, [avisoInstaladoresCobro.js](implementation/backend/services/avisoInstaladoresCobro.js)), a su contacto comercial y **solo cuando todos sus clientes del lote ya están transferidos**: tono profesional, nombre + dirección de la obra + ayuda de cada cliente, nunca el nº de expediente, cierra con «¡Seguimos!». Tras tocarlo: `node implementation/backend/scripts/test_remesa_sepa.js`. Ver "Confirmación de cobro".

44. **Cada aviso va al COMERCIAL o al TÉCNICO del partner, no "al instalador"**: cada persona de `contactos_notificacion` lleva `roles: ['comercial'|'tecnico']` y quien envía pide el suyo — fuente única [notifyContacts.js](implementation/backend/services/notifyContacts.js) (`partnerNotifyTarget(p, rol)`, `rolDeDocumento`) y su espejo [docContacts.js](implementation/frontend/src/features/expedientes/utils/docContacts.js). El RITE, el CIFO y sus rechazos son del TÉCNICO; propuestas, fotos y seguimiento, del COMERCIAL. **El representante legal NO es un buzón**: su nombre es el que firma el CIFO, y ofrecerlo como destinatario era el fallo — 67 de 70 fichas no tienen `tlf_responsable`, así que su nombre salía pegado al teléfono de la EMPRESA ("Jesús · 654547040", el número de Carlos). Sin nadie marcado se envía al canal GENERAL, rotulado como tal y avisado en ámbar; a una empresa se le saluda en genérico y a un autónomo por su nombre; al CERTIFICADOR no se le aplica el reparto (sus plantillas no admiten nombre vacío). Un contacto sin roles se comporta como hasta ahora y **no se le adivina** el suyo. **Si la oportunidad tiene marcado SU comercial** (`comercial_contacto_id`, regla 265), lo comercial de esa obra va SOLO a esa persona; lo técnico no cambia. En el CIFO no va ningún teléfono. ⚠️ Y al CLIENTE se le saluda por **quien RECIBE el mensaje**: con el desvío activo (`notificaciones_contacto_activas`) el aviso sale al teléfono de su persona de contacto, y saludar al titular delata la plantilla — medido en 26RES060_187, el aviso de CEE presentado llegaba al WhatsApp de JUAN ANTONIO empezando por «¡Hola MARIA TERESA!». `nombreParaSaludo` en `routes/expedientes.js` lo resuelve en los tres avisos de CEE registrado; el del ENCARGO ya lo hacía bien porque pasa por `resolveSolicitudContacto`. Solo cambia el SALUDO: en los mensajes a staff y al partner el cliente sigue siendo el titular («Obra: …»). Tras tocarlo: `node implementation/backend/scripts/test_reparto_contactos.js`. Ver "El aviso lo recibe el COMERCIAL o el TÉCNICO".

73. **El listado de CLIENTES lleva etiquetas de TIPO y un ESTADO, y se filtra por los dos**: el tipo (RES060 · RES080 · RES093 · TER100 · TER173 · CEE) sale del nº de sus expedientes, de sus oportunidades sin expediente —chip a trazos: solo presupuestado— y de sus CEE directos; el estado es el de lo MÁS VIVO (**En curso** > **Propuesta** > **Cerrado** > Rechazado > Sin asignar), con "cerrado" = `FINALIZADO`, el único estado terminal de las dos tablas. Una función para pintar y filtrar ([logic/clientesEtiquetas.js](implementation/frontend/src/features/clientes/logic/clientesEtiquetas.js)), o el filtro traería filas que dicen otra cosa. `GET /api/clientes` trae ya los CEE directos del cliente (solo staff, solo escalares) y el estado de expedientes y oportunidades (`estado:datos_calculo->>estado`, nunca el JSONB entero). Un cliente de CEE directo tiene sus tres accesos (app · Drive · carpeta local) con `ExpedienteAccesos apiBase="/api/cee-directos"` — ruta nueva `GET /api/cee-directos/:id/drive-link` (staffOnly) — y se abre con `onNavigate('cee-directos', { cee_id })`. ⚠️ **54 de los 59 CEE directos NO tienen `cliente_id`** (el histórico importado): no salen en ningún cliente hasta vincularlos. `scripts/vincular_cee_directos_clientes.js` (en seco sin `--execute`) lee el `.xml` de su carpeta —**solo el bloque `<IdentificacionEdificio>`**: antes viene la dirección del CERTIFICADOR y a pelo todos salían "Tomelloso"— y propone el cliente por la REFERENCIA CATASTRAL (confianza ALTA) o por el nombre de la carpeta con al menos un APELLIDO en común (MEDIA, solo con `--incluir-media`); de paso rellena los huecos de dirección. Ejecutado el 25/09/2026: **2** vinculados por la RC (2024CEE_03, 2026CEE_47) y **29** con la dirección rellenada; los otros 52 se vinculan a mano desde la ficha del CEE. Un `.xml` de varios inmuebles declara varias RC y se guarda la primera (el campo es de 25). Junto al estado del cliente se pinta **el del expediente abierto más reciente** (`puntoCliente`: "EN CURSO · PTE. FIN OBRA", o el de la oportunidad en una propuesta). Un CEE directo de la app en «PTE. CEE FINAL» y SIN cobrar se pinta **«PTE. SOLICITAR PAGO»** (sin factura) o **«PTE. PAGO»** (factura emitida): lo que toca es cobrar el inicial, el final espera a la obra (`estadoVisible`, 2026-10-27, 2026CEE_67); el histórico no, que de él no se sabe si se cobró. Para eso el listado trae `cobrado`, `origen` y `documentacion->facturas_emitidas` (metadatos, sin PDF). Además, el listado filtra por **PARTNER** —desplegable propio con buscador sin tildes, LOGO y nº de clientes, ordenable por nombre o por nº ([FiltroPartner.jsx](implementation/frontend/src/features/clientes/components/FiltroPartner.jsx), 2026-10-22); el chip del partner de cada fila lleva su logo y al pulsarlo filtra por él; los logos, en miniatura por `POST /api/prescriptores/logos` + `useLogosEmpresas` (nunca `/api/prescriptores` entero: 8 MB)—, **recuerda los filtros** en el navegador (`brokergy.clientes.filtros`, con try/catch) y **exporta a CSV lo que se está viendo**. Y el panel de WhatsApp **etiqueta el chat de cada cliente** con su tipo y su estado ([whatsappClientesSync.js](implementation/backend/services/whatsappClientesSync.js), `POST /api/whatsapp/etiquetas/sincronizar-clientes`, adminOnly, en seco por defecto y a trozos): los datos salen de [clientesRelaciones.js](implementation/backend/services/clientesRelaciones.js), la MISMA carga que el listado. **El tipo se añade y nunca se quita; el estado es exclusivo** (se quitan solo los otros estados gestionados). **Solo etiquetas que YA existen**, **solo chats que ya existen** (`chatAbierto`, no se crean chats vacíos) y **nunca un teléfono de partner o compartido por varios clientes** (hay fichas de cliente con el móvil del instalador). Solo el TITULAR, no la persona de contacto.

59. **Una vivienda puede tener DOS propietarios, y el segundo es un DESTINATARIO — no un firmante.** La ficha solo tenía sitio para uno, así que se metían los dos en los campos del titular (medido: nombre «CARLOS MÓNICA», apellidos «POVEDA OCHOA CASTELLANOS SÁNCHEZ»), lo que deja un nombre que no es el de nadie —y que es el que imprimen el Anexo I y el Convenio— y **un solo teléfono y un solo correo**. Botón **«+ Añadir nuevo propietario»** en la ficha, con los mismos campos del titular. El Anexo I y el Convenio **siguen saliendo a nombre del titular y con su único recuadro de firma** (decisión 2026-09-17): no se ha tocado ningún documento, y la ficha lo dice en sus dos caras. El **destinatario automático tampoco cambia** —`resolveSolicitudContacto` sigue devolviendo el titular, que es de quien tiran el parte diario y los avisos que salen solos—: a un copropietario se le escribe porque alguien lo marca, o dar de alta al segundo duplicaría todos los avisos de ese expediente. Vive en `clientes.copropietarios` (JSONB, tope de 5) y el saneado es de `normalizeCliente`, no de la ruta: en `clientes` escriben también el funnel, la aceptación de la propuesta y el cobro. Los dos ESPEJOS —`clienteContacts` (lo que se enseña) y `contactosDeCliente` (lo que se manda)— tienen que coincidir **hasta en los ids** (`cli` · `cop0`… · `cli_contacto`): si divergen no falla nada, simplemente el mensaje sale a quien no era. ⚠️ El índice del id es el de la LISTA ORIGINAL y no el de los ofrecidos — quien no tiene ni teléfono ni email no se enseña pero **no corre a los demás**. **Desde 2026-10-06 se puede preguntar también AL ACEPTAR, pero SOLO si el equipo lo habilita** desde la ficha del cliente (`clientes.aceptacion_varios_propietarios`, casilla «Permitir varios propietarios al aceptar la propuesta», solo staff) o si la ficha ya tiene copropietarios — la pregunta generaba demasiadas dudas al aceptar, así que por defecto la aceptación es de UNA sola persona y el backend ignora los copropietarios que lleguen sin habilitar (`/aceptar` y `PATCH /datos`); `/firma/demo?varios` lo enseña habilitado. Habilitado: `/firma/:id`: «¿La vivienda tiene más de un propietario?», obligatoria y en neutro; nombre y DNI obligatorios, para la deducción del IRPF) **y cada uno puede llevar SU CUENTA** (`copropietarios[].iban` + `justificante_link`, subido a Drive como «justificante de titularidad bancaria - {NOMBRE}.pdf»), por si el bono se ingresa en partidas separadas; vacía = cobra en la del titular. El justificante lo escribe el SERVIDOR y `fundirCopropietarios` lo conserva por id mientras la cuenta no cambie. La ruta de aceptación usa `uploadAceptacionAny` (`justificante` + `justificante_cop_<id>`) y el aviso al equipo dice quién cobra aparte. Lógica del formulario: [logic/propietariosAceptacion.js](implementation/frontend/src/features/public/logic/propietariosAceptacion.js). La remesa SEPA de la fase 7 (2026-10-13) reparte el ingreso entre esas cuentas por cuotas, en céntimos, con el resto del redondeo en la última. Tras tocarlo: `node implementation/backend/scripts/test_copropietarios.mjs`. Ver "Una vivienda puede tener DOS propietarios".

157. **La CARTA DE PAGO del Bono CAE se GENERA al subir el justificante y viaja ADJUNTA al aviso** (2026-10-22): un PDF de una hoja por cliente transferido, con la plantilla CERRADA [plantillas/carta_pago_bono_cae.html](implementation/backend/plantillas/carta_pago_bono_cae.html) (solo se sustituyen `{{variables}}`, escapadas; fuentes, logo y QR incrustados) y [cartaPagoService.js](implementation/backend/services/cartaPagoService.js). **Sin pasar el control de calidad no se guarda ni se envía** (1 página, cabe en 1123 px, fuentes cargadas, ninguna `{{` suelta, enlace de la reseña clicable): queda una incidencia en el expediente. Lo largo se RECORTA con elipsis, el diseño no se toca. Número `CP-AAAA-NNNN` de la tabla `cartas_pago` (RPC `carta_pago_numero`): rehacer o reenviar conserva número y fecha. Los datos son los de la REMESA (importe, fecha, cuenta por sus 4 últimas cifras; el IBAN entero no se lee), y el ahorro, el VERIFICADO. El texto (`componerMensajeCartaPago` en cobroForm.js) ya pide la reseña: con carta, la programada sale DESMARCADA. **Por WhatsApp son TRES mensajes** (2026-10-25): el ingreso (`whatsapp`, cifra y cuenta en negrita, sin enlaces), el PDF sin pie y la reseña (`whatsapp_resena`, null al partner o sin enlace; vacía en el popup = no sale; **el enlace en la 2.ª línea y ≤ 400 caracteres**: WhatsApp pliega lo largo tras «Leer más»), con `linkPreview: false` para que no salga la tarjeta gris de Google; si solo falla la reseña no se reintenta. El email es su HTML de diseño ([plantillas/email_carta_pago_bono_cae.html](implementation/backend/plantillas/email_carta_pago_bono_cae.html)) + texto plano, con el asunto «{expediente} · Tu Bono CAE de X € ya está en tu cuenta»; sus imágenes, alojadas en `frontend/public/email/carta-pago` (o CID si no responden), y la copia del backend IGUAL. El envío espera al popup salvo `CARTA_PAGO_ENVIO_AUTO=true` (apagado en local). Tras tocarlo: `node implementation/backend/scripts/test_carta_pago.js`. Ver "La CARTA DE PAGO del Bono CAE".

194. **Un cliente EMPRESA (`clientes.es_empresa`) VENDE el ahorro: no cobra sin su FACTURA de venta** (Fran, 04/11/2026, 26RES080_60). O la expedimos NOSOTROS en su nombre —**autofactura**, art. 5 RD 1619/2012: acuerdo previo por escrito, serie propia `AF-{año}-{nnn}` correlativa POR CIF y la mención «Facturación por el destinatario» (art. 6.1.m)— o la emite él con el MODELO que se le manda; «no procede» (entidad sin actividad) se paga como a un particular. **Lo ELIGE la empresa en el formulario del cobro** (2026-11-05): pregunta obligatoria «¿Quién hace la factura?», con el porqué y los pasos de cada opción ANTES de seguir; al confirmar, el último paso (aceptar el acuerdo, o los datos para su factura y subirla en `/factura-ahorro`). La petición solo sale sola con `FACTURA_VENTA_ENVIO_AUTO=true` (apagado en local). **El orden legal está en el código: ACUERDO (nombre + DNI, sellado con hora, IP y navegador) → se EXPIDE → la ACEPTA**; no se numera nada antes del acuerdo, un número expedido no se tira («Rehacer» rehace la misma `AF-…` mientras no esté aceptada) y una ACEPTADA ya no se toca. **Base = lo que la remesa le iba a transferir** (bono verificado menos la gestión si eligió descontarla), en UNA línea, y **el IVA va ENCIMA** (21 % por defecto, como la factura de la Parroquia, 25TER100_1). **Sin factura ACEPTADA o RECIBIDA, la empresa NO entra en la remesa** (`paraRemesa` en `pagoDeExpediente`, con su motivo); con ella se transfiere el TOTAL con IVA. Fuente única: [logic/facturaVentaAhorro.js](implementation/frontend/src/features/lotes/logic/facturaVentaAhorro.js) + [services/facturaVentaAhorro.js](implementation/backend/services/facturaVentaAhorro.js); rutas internas `adminOnly`, la página pública `/factura-ahorro/:expId` valida el token del cobro. La cuenta va enmascarada también en el PDF. Tras tocarlo: `node implementation/backend/scripts/test_factura_venta_ahorro.mjs` y `test_remesa_sepa.js`. Ver «La EMPRESA factura la venta del ahorro».

257. **Si falta el JUSTIFICANTE de titularidad bancaria, el enlace `/firmar-anexos/{id}` lo pide aunque el IBAN ya esté** (2026-12-02, 26RES060_328: «en el enlace no me deja subir el certificado de titularidad»). Antes la casilla solo salía con `falta_iban`: quien dio el IBAN al aceptar no tenía dónde subirlo, aunque el checklist y `datos_contacto_expediente` mandaban ahí. Ahora, con datos pendientes, va en «Completa tus datos» (obligatorio mientras `falta_justificante`); sin ellos, una tarjeta propia «Justificante de la cuenta» sobre la fase en curso, que sube solo el fichero. El servidor (`POST /anexos-datos/:id`) lo guarda con `set_expediente_doc_field` (nunca reescribiendo `documentacion`) y, sin carpeta o si falla Drive, da ERROR en vez de «guardado». Tras tocarlo: `/firmar-anexos/demo?justificante` y `?preparando&justificante`. Ver «El justificante de la cuenta se sube aunque ya esté el IBAN».

265. **Cada OPORTUNIDAD puede llevar SU COMERCIAL: una persona de la ficha del partner, y lo comercial de esa obra le llega SOLO a ella** (Fran, 04/12/2026, LOS SIETE HERMANOS DEL BONILLO: Rufino, David y Juanma llevan obras distintas y los avisos llegaban a varios o a Rufino). `oportunidades.comercial_contacto_id` (escalar, [oportunidades_comercial_contacto.sql](implementation/backend/scripts/oportunidades_comercial_contacto.sql)) apunta al **id estable** `ct_…` de una persona de `contactos_notificacion`: lo da `asignarIdsContactos` al guardar la ficha y **guardar no lo cambia** (respeta el que trae el formulario, recupera el de quien no lo trae por teléfono, email o nombre; el `PATCH /api/prescriptores/:id` lee antes los previos y, si no puede, 503). La marca viaja PEGADA a la ficha: `conComercialDeObra(p, op)` en [notifyContacts.js](implementation/backend/services/notifyContacts.js) y su espejo en [docContacts.js](implementation/frontend/src/features/expedientes/utils/docContacts.js); con ella `contactosPara(p, 'comercial')` / `partnerNotifyTarget(s)` devuelven solo a esa persona (`asignado: true`, «Comercial de esta obra» en los popups). Se aplica en propuesta, aceptación, fotos y su rechazo, revisión del partner, CEE registrado, factura de gestión y el envío en bloque del parte diario (que separa por comercial). **Nunca deja a nadie sin aviso**: si la persona ya no está en la ficha, o el aviso va a otra empresa, la marca no casa y manda el reparto por roles. Lo TÉCNICO no cambia. **La marcan el equipo interno y el partner** (en lo suyo y solo entre las personas de SU empresa) por `GET/PUT /api/oportunidades/:id/comercial` (`enforceAuth, suyaSiPartner`), **al momento** y con nota en el historial; el guardado de la calculadora no toca la columna y cambiar de partner (`/asignar` o el guardado) la pone a `null`. Se elige con [ComercialDeObra.jsx](implementation/frontend/src/features/comisionistas/ComercialDeObra.jsx) en la cabecera de la calculadora, la del expediente y la página del partner. No es el comisionista (regla 218). Tras tocarlo: `node implementation/backend/scripts/test_reparto_contactos.js`, `test_rutas_partner.js`, `test_rutas_sin_sesion.js`, `auditar_rutas_sin_guardian.js` y el build; banco sin sesión: `/comercial-prueba.html`. Ver "El COMERCIAL de cada obra".
266. **La ficha del PARTNER, en crema y con pestañas: sus expedientes con lo que les falta según el RADAR del parte, filtros, y «Pedir lo que falta» que encarga a Claude** (Fran, 04/12/2026: «quiero poder ejecutar acciones desde aquí […] que analice cómo está y qué es lo que falta antes de pedir nada»). El chip del instalador en Instalación abre la MISMA `PrescriptorDetailModal`. En lectura tiene tres pestañas (Resumen · Expedientes · Datos y contactos); al editar, el formulario entero. Sus expedientes salen de `GET /api/prescriptores/:id/expedientes` ([routes/prescriptores.js](implementation/backend/routes/prescriptores.js)): `enforceAuth` + 403 si no es ADMIN o TRABAJADOR, 400 sin UUID y 503 con la BD caída (regla 38). Trae los de **sus dos papeles** (el que trae la obra, por la oportunidad, y el que la instala, por `instalacion->>instalador_id`: MIGUELTURRA, de 34 a 46), solo escalares (regla 22). Lo pendiente es `seguimientoRadar.escanear({ expedienteIds })`, el mismo criterio del parte, y `radar: null` (no se pudo leer) no es `[]` (nada pendiente). Filtros en [PartnerExpedientesTab.jsx](implementation/frontend/src/features/admin/views/PartnerExpedientesTab.jsx): estado (por defecto En curso), a quién le toca, qué falta y su papel, y cada opción cuenta sobre lo que dejan pasar los OTROS. **«Pedir lo que falta» es solo ADMIN**: va por `POST /api/asistente-app/encargo` con `tarea: 'pedir_faltantes'` y `origen: 'ficha_partner'` (catálogo cerrado `TAREAS`, regla 144), y el clic es el «sí» para pedir lo que falta de ESE expediente por `solicitar-faltantes` (regla 246 g, regla 204, de 7 a 21 h), nada más. «Solicitar a mano» (el popup de siempre) lo usa también un TRABAJADOR. Abrir la ficha **no** descarga `/api/prescriptores` entero (`necesitaInstaladores`, regla 73), y la ficha no se cierra al pulsar fuera (regla 10). Tras tocarlo: `node implementation/frontend/scripts/check-hooks.mjs`, `node implementation/backend/scripts/auditar_rutas_sin_guardian.js` y una mirada en el banco `partner-demo.html` (local, sin commit). Ver "La ficha del partner, en crema".

<!-- generado:inicio — no se edita a mano: `node scripts/conocimiento.mjs regenerar` -->

## Documentos del área (nivel 3)

- `docs/conocimiento/clientes/confirmacion-de-cobro-el-formulario-del-final.md` — Confirmación de cobro — el formulario del final (2026-09-07) · 48,3 KB
- `docs/conocimiento/clientes/el-aviso-lo-recibe-el-comercial-o-el-tecnico.md` — El aviso lo recibe el COMERCIAL o el TÉCNICO (2026-09-09) · 17,9 KB
- `docs/conocimiento/clientes/el-justificante-de-la-cuenta-se-sube-aunque-ya-este-el-iban.md` — El justificante de la cuenta se sube aunque ya esté el IBAN (2026-12-02) · 1,9 KB
- `docs/conocimiento/clientes/el-mapa-del-escaparate-ensena-todas-las-obras.md` — El MAPA del escaparate enseña TODAS las obras (2026-10-19) · 5,6 KB
- `docs/conocimiento/clientes/la-empresa-acepta-con-su-representante.md` — La empresa acepta la propuesta con su representante legal (2026-11-10) · 2,2 KB
- `docs/conocimiento/clientes/la-empresa-factura-la-venta-del-ahorro-autofactura.md` — La EMPRESA factura la venta del ahorro: autofactura o su factura (2026-11-04) · 8,9 KB
- `docs/conocimiento/clientes/la-ficha-del-partner-en-crema.md` — La ficha del partner, en crema: sus expedientes con lo que les falta, filtros y «Pedir lo que falta» (2026-12-04) · 9,9 KB
- `docs/conocimiento/clientes/los-avisos-de-sus-clientes-al-partner.md` — Los avisos de sus clientes, al PARTNER (2026-10-15) · 4,5 KB
- `docs/conocimiento/clientes/modulo-prescriptores-novedades.md` — Módulo Prescriptores — Novedades (2026-03-26) · 1,1 KB
- `docs/conocimiento/clientes/patron-de-modales-clientes-y-prescriptores.md` — Patrón de Modales (Clientes y Prescriptores) · 0,5 KB
- `docs/conocimiento/clientes/una-vivienda-puede-tener-dos-propietarios.md` — Una vivienda puede tener DOS propietarios (2026-09-17) · 4,2 KB

## Las «REGLA —» que contienen esos documentos

> Son sus frases en negrita, copiadas tal cual. El porqué y los casos, en el documento.

- `docs/conocimiento/clientes/confirmacion-de-cobro-el-formulario-del-final.md`
  - **REGLA — el formulario NUNCA retiene el cobro.**
  - **REGLA — lo obligatorio va AL FINAL y lo opcional delante.**
  - **REGLA — la forma de pago SOLO se le pregunta a quien asume el coste de gestión.**
  - **REGLA — las dos opciones NO cuestan lo mismo, y se dice ANTES de elegir.**
  - **REGLA — cambiar de IBAN exige justificante NUEVO.**
  - **REGLA — el IBAN nuevo no se pisa en silencio.**
  - **REGLA — no se promete fecha de ingreso.**
  - **REGLA — el bloque de placas llega PRECONTESTADO**
  - **REGLA — los datos van a `clientes`, no a una tabla de datos bancarios.**
  - **REGLA — el momento es "PTE. PAGO BROKERGY A CLIENTE"**
  - **REGLA — el mensaje dice la NOTICIA, el MOTIVO (la seguridad) y la cuenta que
tenemos ENMASCARADA**
  - **REGLA — el ENLACE va en un SEGUNDO WhatsApp, y el mensaje lo firma Fran**
  - **REGLA — el sello del envío se escribe lo ÚLTIMO**
  - **REGLA — el mensaje y la portada dicen LO QUE SE LE INGRESA, y solo con el ahorro
VERIFICADO**
  - **REGLA — el ESFUERZO se cuenta con lo que DE VERDAD pasó**
  - **REGLA — un expediente MIGRADO sin CEE también tiene bono verificado**
  - **REGLA — en el formulario la cuenta se CONFIRMA con dos botones**
  - **REGLA — quién asume la gestión lo dice el EXPEDIENTE antes que la simulación**
  - **REGLA — el importe es el VERIFICADO menos los honorarios si eligió descontarlos**
  - **REGLA — fuera de la remesa, y se DICE por qué**
  - **REGLA — el fichero REPRODUCE el que BBVA ya aceptó**
  - **REGLA — los textos del fichero van en el juego SEPA**
  - **REGLA — la remesa se hace con los que SE ELIJAN, y el que ya tiene justificante no
vuelve a salir**
  - **REGLA — el justificante del banco NO se le manda al cliente**
  - **REGLA — la reseña: lo que se vio es lo que sale.**
  - **REGLA — es una LECTURA de los sellos, no un cambio de estado**
  - **REGLA — la plantilla NO se rediseña.**
  - **REGLA — la carta no se guarda ni se envía si no pasa el control de calidad**
  - **REGLA — lo largo se RECORTA, el diseño no se toca.**
  - **REGLA — el número no cambia.**
  - **REGLA — los datos son los de la REMESA, no un recálculo**
  - **REGLA — con la carta, la reseña programada sale DESMARCADA**
  - **REGLA — por WhatsApp son TRES mensajes: el INGRESO, la CARTA y la RESEÑA**
  - **REGLA — el asunto lleva el nº de EXPEDIENTE delante y la cifra**
  - **REGLA — las imágenes del email van ALOJADAS**
  - **REGLA — un FONDO no se incrusta**
  - **REGLA — las imágenes del email se ven en MODO OSCURO**
  - **REGLA — en oscuro, el logo BLANCO (sin contorno ni relieve, Fran 22/10/2026)**
  - **REGLA — Gmail pinta la dirección como enlace azul a Maps**
  - **REGLA — el diseño le habla al TITULAR**
  - **REGLA — el envío nace con visto bueno.**
  - **REGLA — la reseña NO es la llave de los documentos.**
  - **REGLA — «dejó reseña» es lo que DICE el cliente**
  - **REGLA — el regalo NO es «Descuento Certificados».**
  - **REGLA — con la remesa generada ya no se cambia**
  - **REGLA — a mano solo se confirma la cuenta que YA consta.**
  - **REGLA — se puede deshacer solo lo validado a mano y sin remesa**
  - **REGLA — va al MISMO libro de facturas que los CEE directos**
  - **REGLA — el PDF se guarda en TRES sitios**
  - **REGLA — emitirla FIJA la forma de pago en «factura».**
  - **REGLA — «✓ Marcar cobrada» la marca PAGADA también en la hoja**
  - **REGLA — al instalador, tono profesional**
  - **REGLA — UN mensaje por instalador y LOTE, no uno por expediente**
  - **REGLA — se manda cuando sus clientes YA HAN COBRADO**
  - **REGLA — tono PROFESIONAL**
  - **REGLA — pestaña PROPIA, no un rincón de otra.**
  - **REGLA — arranca en los INTERESADOS y el resto se pide.**
  - **REGLA — el CSV exporta lo que estás VIENDO**
- `docs/conocimiento/clientes/el-aviso-lo-recibe-el-comercial-o-el-tecnico.md`
  - **REGLA — el ROL del contacto decide, y el ASUNTO pide un rol.**
  - **REGLA — el REPRESENTANTE LEGAL no es un buzón.**
  - **REGLA — sin nadie marcado se envía igual, pero SE DICE.**
  - **REGLA — al canal general de una EMPRESA se saluda en genérico.**
  - **REGLA — un contacto SIN roles se comporta como hasta ahora, y no se le adivina.**
  - **REGLA — en el CIFO no va ningún teléfono.**
  - **REGLA — el `to` es el del ROL, no el primero que se marcó**
  - **REGLA — el instalador asociado solo es OTRA fila si es OTRA empresa.**
  - **REGLA — la propuesta es asunto COMERCIAL**
  - **REGLA — un modo marcado sin nadie detrás no existe.**
  - **REGLA — dos personas de la MISMA empresa reciben UN correo con copia real.**
  - **REGLA — el mensaje saluda a quien va en el "Para".**
  - **REGLA — el CANAL se elige POR DESTINATARIO, no solo para el envío entero.**
  - **REGLA — cada persona de la ficha lleva un id ESTABLE, y guardar la ficha no lo cambia.**
  - **REGLA — la marca viaja PEGADA a la ficha, no como un parámetro más.**
  - **REGLA — la marca nunca deja a nadie sin aviso.**
  - **REGLA — la marcan el equipo interno y el PARTNER, y se guarda AL MOMENTO.**
- `docs/conocimiento/clientes/el-justificante-de-la-cuenta-se-sube-aunque-ya-este-el-iban.md`
  - **REGLA — si falta el justificante, el enlace de anexos lo pide, aunque el IBAN ya esté.**
- `docs/conocimiento/clientes/el-mapa-del-escaparate-ensena-todas-las-obras.md`
  - **REGLA — el nombre y el enlace del instalador solo salen si es VISIBLE (consentimiento).**
  - **REGLA — cero datos del cliente**
  - **REGLA — cada municipio se geocodifica UNA vez.**
  - **REGLA — oculto no es borrado: se quita de la vista y SIGUE CONTANDO.**
  - **REGLA — en el escaparate, toda consulta por ids va con `enLotes` y mirando el error:**
- `docs/conocimiento/clientes/la-empresa-acepta-con-su-representante.md`
  - **REGLA — una empresa acepta con su razón social ENTERA y su REPRESENTANTE LEGAL**
  - **REGLA — al guardar, la empresa queda sin apellidos y con su representante**
  - **REGLA — el DNI/CIF va con la misma letra que el teléfono.**
- `docs/conocimiento/clientes/la-empresa-factura-la-venta-del-ahorro-autofactura.md`
  - **REGLA — la empresa se reconoce por la FICHA (`clientes.es_empresa`)**
  - **REGLA — la BASE es lo que la remesa le iba a transferir**
  - **REGLA — el orden legal está en el código: ACUERDO → se EXPIDE → ACEPTA.**
  - **REGLA — la serie es la del PROVEEDOR**
  - **REGLA — un número expedido no se tira.**
  - **REGLA — sin su factura ACEPTADA o RECIBIDA (o «no procede»), una empresa NO entra en la remesa**
  - **REGLA — la cuenta va ENMASCARADA también en el PDF**
- `docs/conocimiento/clientes/la-ficha-del-partner-en-crema.md`
  - **REGLA — abrir la ficha desde el chip NO descarga `/api/prescriptores` entero.**
  - **REGLA — cada opción cuenta lo que dejan pasar los OTROS filtros, no el total.**
  - **REGLA — un partner tiene los expedientes de SUS DOS papeles.**
  - **REGLA — `radar: null` es «no se ha podido leer» y `[]` es «nada pendiente».**
  - **REGLA — el clic en «Pedir lo que falta» es el «sí» para pedir lo que falta de ESE expediente, por
ESA ruta, y para nada más.**
  - **REGLA — «Pedir lo que falta» es solo de ADMIN**
- `docs/conocimiento/clientes/los-avisos-de-sus-clientes-al-partner.md`
  - **REGLA — la marca del partner no es un tercer modo de elegir destinatario: solo
ENCIENDE `contacto_es_partner` en sus clientes.**
  - **REGLA — actúa en tres momentos, y en ninguno más:**
  - **REGLA — el navegador solo manda la marca si se ha CAMBIADO.**
  - **REGLA — a la persona de contacto se le escribe a SU email o a ninguno**
- `docs/conocimiento/clientes/una-vivienda-puede-tener-dos-propietarios.md`
  - **REGLA — un copropietario es DESTINATARIO, no FIRMANTE.**
  - **REGLA — el destinatario AUTOMÁTICO no cambia.**
  - **REGLA — los dos ESPEJOS tienen que decir lo mismo, ids incluidos.**
  - **REGLA — la lista se guarda ENTERA, nunca por partes.**

<!-- generado:fin -->
