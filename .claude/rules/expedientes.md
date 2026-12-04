---
paths:
  - "implementation/frontend/src/features/expedientes/views/**"
  - "implementation/frontend/src/features/expedientes/logic/{expedientesColumnas,rechazoExpediente,rangoFecha,expedienteTaxonomia}.js*"
  - "implementation/frontend/src/features/expedientes/components/{ColumnasPicker,TablaExpedientesHead,RechazoExpediente*,EstadoRechazado}.jsx"
  - "implementation/backend/services/{driveFolders,expedienteFolderSync,expedienteService}.js"
  - "implementation/backend/utils/expedienteEstados.js"
  - "implementation/backend/scripts/expedientes_*"
  - "implementation/backend/utils/viaFm.js"
  - "implementation/backend/scripts/test_via_fm.mjs"
  - "implementation/frontend/src/features/expedientes/logic/viaFm.js"
  - "implementation/frontend/src/features/expedientes/components/ViaFmPanel.jsx"
---
# Expedientes — ciclo de vida, listado y columnas, rechazo, carpetas de Drive por estado (nivel 2)

> Esta regla se carga SOLA cuando se lee o edita un fichero de esta área. Es lo que no se puede
> romper; el detalle (el porqué, lo medido, los casos) está en `docs/conocimiento/expedientes/`.
> Antes de cambiar el comportamiento de algo, lee el documento de su tema (lista al final).
> Las rutas de los enlaces son relativas a la raíz del repo.

## Reglas críticas (texto íntegro)

1. **Drive**: La creación de carpetas es **no bloqueante**. **REGLA DE ORO:** Los enlaces a Drive (`drive_folder_link`) solo se muestran en el frontend si `user.rol === 'ADMIN'`.

76. **Un expediente puede estar RECHAZADO, y es una SALIDA, no un paso del ciclo.** Terminal como FINALIZADO (color rojo), pero se llega desde CUALQUIER estado, así que **no está en `ORDEN_ESTADOS`** y se guarda de dónde venía. **Se entra y se sale solo por dos RPC de UNA sentencia** (`expediente_rechazar` / `expediente_reabrir`, `scripts/expedientes_rechazo.sql`, ya en producción): estado, `rechazado_por`, `motivo_rechazo_cat`, `motivo_rechazo` (≥ 20 car.), `rechazo_adjunto_url`, `fecha_rechazo`, `estado_previo_rechazo` y el asiento `{tipo:'estado', estado, fecha, usuario, motivo}` de `documentacion.historial`, a la vez o nada; un CHECK impide un RECHAZADO sin quién/por qué/cuándo. Rutas `POST /api/expedientes/:id/rechazar` y `/reabrir` (**staffOnly**). Elegir RECHAZADO en un selector (fila, tarjeta móvil o detalle) **no guarda**: abre `RechazoExpedienteModal`, y cancelar no toca nada. Un rechazado se pinta con `EstadoRechazado` (badge con el motivo en el tooltip + «Reabrir», que devuelve `estado_previo_rechazo`) y no con un desplegable. **REGLA — nada lo reabre por la espalda**: `avanzarEstado` devuelve RECHAZADO tal cual (sin eso, como no tiene rango, el primer automatismo sellaba su destino), el PUT general da 400 al intentar ponerlo e **ignora** —sin tumbar el resto del guardado— el intento de sacarlo, y el cambio de estado de un LOTE no lo arrastra (`.or('estado.is.null,estado.neq.RECHAZADO')`). Fuera de: "Todos menos finalizado y rechazado", las cifras del resumen del listado (salvo con su chip marcado), el cuadro de mando y el parte diario (`ESTADOS_FUERA`). Su carpeta va a `12. RECHAZADOS` (si no está loteado) y vuelve sola al reabrir; su oportunidad se ve RECHAZADA; y un cliente cuyos expedientes están todos rechazados sale «Rechazado», no «En curso». El listado trae los campos del rechazo con una consulta aparte (la RPC v4 no los tiene). Fuente única del front: [logic/rechazoExpediente.js](implementation/frontend/src/features/expedientes/logic/rechazoExpediente.js), espejo de `utils/expedienteEstados.js` y de los CHECK. En el portal del cliente sale como **«Expediente cerrado»** (`mapEstadoToHito`, subestado `cerrado`): sin barra de pasos, sin el motivo interno y sin pedirle nada (`queFalta` vacío). ⚠️ Pendiente: el bloque del bono del portal sigue enseñando el importe estimado.

53. **Las COLUMNAS del listado de expedientes se ELIGEN, y son una lista declarativa**: botón **▦ Columnas · N** con vistas de fábrica (Operativa · Seguimiento CEE · Económica · Cartera · Vía FM, esta solo ADMIN: `PRESETS[].roles`). Cada columna se declara UNA vez en [logic/expedientesColumnas.jsx](implementation/frontend/src/features/expedientes/logic/expedientesColumnas.jsx) —rótulo, ancho, filtro, `valor()` y `render()`— y de ahí salen la cabecera, la fila de filtros, las celdas, el ORDEN (clic en la cabecera; el tercer clic vuelve al orden por PRIORIDAD, que es el de siempre) y el CSV, que exporta **lo que se está viendo**. Antes eran siete columnas escritas a mano en tres sitios alineados por posición, y por eso no se podía filtrar por **instalador**. **Un filtro activo NO puede esconderse**: al apagar su columna se limpia. Las columnas se **REORDENAN arrastrando su cabecera** (con eventos de PUNTERO y no con el drag&drop de HTML5, que no se puede disparar con eventos sintéticos y por tanto no se puede verificar; y con `setInterval` y no `requestAnimationFrame`, que el navegador congela con la ventana oculta): la tabla se desplaza sola al llegar al borde, soltar sobre "Acciones" la deja la última y sobre el nº de expediente —que no se mueve nunca, identifica la fila— justo detrás. El orden se guarda como los anchos, y **`roles` es una comodidad de pantalla, nunca el control de acceso** — el instalador se le capa al CERTIFICADOR también en la ruta (regla 48.d) y el margen sigue siendo de ADMIN. Instalador y Certificador **se filtran con BUSCADOR** (`FiltroEmpresa`, popover portaleado a `body`): busca sin tildes en acrónimo, razón social, técnico y su sociedad, cada opción dice cuántos expedientes tiene (sobre la cartera entera, no sobre lo filtrado) y se maneja con flechas + Enter. Instalador y Certificador pintan el **LOGO** de la empresa con [components/LogoEmpresa.jsx](implementation/frontend/src/components/LogoEmpresa.jsx), que es ahora la ÚNICA pieza que lo dibuja (eran dos copias: lotes y cuadro de mando) — sin logo, iniciales; en el certificador el chip de color de su ficha se conserva. ⚠️ Los logos son data URL a tamaño de papel: **8 MB en cada `GET /api/prescriptores`** (el mayor, 1,97 MB), y ya era así antes; la cuenta pendiente es una miniatura. La columna INSTALADOR resuelve `instalacion.instalador_id → expedientes.instalador_asociado_id → oportunidad`, la misma primera fuente que la FICHA, y **marca lo heredado** (con la primera sola, 98 de 267 saldrían vacíos teniéndolo). Los datos los trae `get_expedientes_list_v4` (lote, instalador y `seguimiento` podado a sus cuatro claves de fase), que de paso arregla que `lote_id` **nunca llegara** al listado y los 45 expedientes ya loteados se ofrecieran para lotear. Ver "El listado de expedientes: las columnas se ELIGEN".

195. **En el LISTADO, un expediente completo que ya está en un lote se ENSEÑA como «EN LOTE», con el lote debajo; en la BD sigue en DOC. COMPLETA** (2026-11-05, Fran: «tengo 5 con documentación completa, pero al lotear no me salen» — estaban ya loteados). Un expediente sigue en DOC. COMPLETA hasta que su lote sale al verificador, así que el chip DOC. COMPLETA mezclaba lo libre con lo loteado. `estadoVisible` lo usan la columna Estado (chapa fija con el código y el estado del lote), la tarjeta móvil, los chips (el de «EN LOTE» detrás de DOC. COMPLETA, que cuenta solo lo que queda por lotear), el filtro y «Todos menos finalizado y rechazado». **No se convierte en estado de la BD**: de `estado` cuelgan las carpetas de Drive, el parte y lo que arrastra el lote. Fuente única: [logic/enLote.js](implementation/frontend/src/features/expedientes/logic/enLote.js). Ver "«EN LOTE»: el listado separa lo completo que ya está en un lote".

196. **Pasar a DOC. COMPLETA es haberlo VALIDADO TODO: primero el ✓ de cada documento firmado, después el estado** (2026-11-05, Fran, 26RES060_198 y _202: «esto debe hacerse siempre; cuando lo pasemos a DOC. COMPLETA es porque se supone que se ha validado todo»). Cada firmado se valida por `POST /api/expedientes/:id/documentos/validar` (`{ field }`), que comprueba la firma (409 `firma_rota`), lo copia a **«10. EXPEDIENTE CAE»** —la carpeta que audita el verificador— y sella `docs_validados`: Anexo I, Convenio, CIFO, facturas, certificado RITE y Anexo Fotográfico siempre; Memoria RITE y Ficha RES si están. Solo entonces `PATCH /:id/estado` (que mueve la carpeta a «05. DOC. COMPLETA»), nunca un `update` directo. Un 409 no se fuerza sin el «sí» de Fran, y un documento firmado de nuevo se valida otra vez (la subida borra la validación). En DOC. COMPLETA entra en el lote aunque tenga incidencias, así que lo que no esté en la carpeta 10 viaja sin estar. Texto para las skills: `skills/_comun/pasar-a-doc-completa.md`. Ver "Pasar a DOC. COMPLETA es haberlo VALIDADO TODO".

200. **La vía del FACTOR MULTIPLICADOR (BOE-A-2026-23367, en vigor el 08/11/2026) es OTRO número: `26RES060FM_N` / `26RES093FM_N` / `26RES080FM_N` (la RES080_FM, desde el 09/11/2026, con sus 11 documentos: `documentosFm080`), con el CONTADOR de su ficha, y cambiar de vía CONSERVA el número: solo pone o quita el «FM», 26RES060_227 ⇄ 26RES060FM_227** (09/11/2026; antes, del 07/11, serie propia que renumeraba) (2026-11-07, Fran: «será un nuevo código de expediente. El apartado documentación de la app debe contemplar todo lo que pide la ficha»). La vía la dice el número (`esNumeroFm`; `fichaFromNumero` sigue dando RES060/RES093, así que cálculo, documentos y carpetas no cambian) y el correlativo se busca DENTRO de su serie (`correlativoEnSerie`: el `_` de un `LIKE` es comodín). Se cambia en la pestaña «Vía FM» (`POST /:id/via-fm`, staffOnly → `cambiarViaFm`), que **bloquea con el número ya fuera de casa** (lote, verificador, MITECO o después; RECHAZADO), escribe solo si nadie cambió el número entretanto, lo apunta en el historial, sella `documentacion.via_fm.activada_at` y endereza la carpeta. **En la OPORTUNIDAD la marca es `inputs.ruta_fm`, NUNCA `via_fm`**: `financialScrub` borra toda clave `via_fm` del árbol a quien no es ADMIN (es el resumen de las dos vías del motor). **`documentacion.via_fm` solo lo escribe `PUT /:id/via-fm/datos`** (RPC de merge, `sanearDatosFm`; la única excepción es el INSERT del alta, que siembra el vulnerable declarado al aceptar con `semillaBonoSocial`, regla 204): está en la BLACKLIST de `normalizeData` y en `CLAVES_PROTEGIDAS`. Lo que pide la ficha, por caso (tipología, hibridación, preinstalación, BT, letra F/G en D/E, vulnerable -S), sale de UNA fuente: `documentosFm` / `slotsFm` en [utils/viaFm.js](implementation/backend/utils/viaFm.js), que alimenta el panel y el apartado `alcance.fm` del gestor; lo del instalador no se le reclama al cliente y lo condicionado sin dato sale opcional. La cláusula del IRPF (punto 12) va **solo en los FM**, en el Convenio («Cuarto» del EXPONEN: medido con `check_anexo_cesion_2pag.mjs`) y en la propuesta; y el Convenio FM vale para las DOS fichas, la FM principal y la general subsidiaria, sin firmar otro si la FM no se justifica (regla 200.d de documentos); un Convenio firmado antes de `activada_at` es «sin cláusula». Los textos, en [logic/viaFm.js](implementation/frontend/src/features/expedientes/logic/viaFm.js). El panel enseña arriba las dos cifras (`cifrasViaFm`, las de la pestaña Económico) y, con el expediente aún en la vigente, «Proponer esperar al FM»: un WhatsApp al cliente, a la vista y con «Enviar», para que acepte esperar al 15/01/2027 (`AvisoEsperaFmModal`; queda en `via_fm.aviso_espera` y la respuesta en `via_fm.espera_cliente`); proponerlo NO cambia la vía. La vía también se elige ANTES de aceptar, con el conmutador «Vía de tramitación» de la calculadora (`POST /api/oportunidades/:id/ruta-fm`, staffOnly; regla 155). Los documentos de firma que pide la ficha los GENERA la app: el Anexo A (desde el 03/12/2026 también fuera de la vía FM, regla 260) y otros dos desde el panel (la oferta de mantenimiento y el Anexo B), que firma el cliente en su enlace (regla 200.c); el punto 13 (D/E) lo cubre una cláusula del Convenio, y la tipología y las resistencias, el CIFO (regla 249 de documentos). ⚠️ Pendiente: que Marwen acepte los códigos FM y el desplegable del MITECO (no los trae). Tras tocarlo: `node implementation/backend/scripts/test_via_fm.mjs`, `check_documentos_fm.mjs`, `check_anexo_cesion_2pag.mjs`, `test_docs_fotos.js` y `auditar_rutas_sin_guardian.js`. Ver "La vía del FACTOR MULTIPLICADOR en el expediente".

267. **El formulario «¿te interesa el factor multiplicador?» (`/fm/:id?token=`) le ofrece al cliente «hasta» la cifra FM PRUDENTE sellada al preparar el enlace y le cuenta lo que pide de más; con su «SÍ», el expediente PASA SOLO a la vía FM (`pasarAFmPorFormulario` → el mismo `cambiarViaFm` del panel), y cada envío del enlace queda APUNTADO para el seguimiento** (2026-12-03, Fran: «preparar un formulario para decirle al cliente que ha salido una nueva normativa […] hasta el importe que les haga a cada uno»; y esa tarde: «si el cliente pulsa que sí […] que quede muy claro que los expedientes pasan a ser FM» y «quiero tener […] un control y saber de los que se han ido enviando ya a los clientes»). Se prepara en el panel «Vía FM» (`POST /:id/via-fm/formulario`, staffOnly; 409 `FM_NO_GANA` / `FM_BLOQUEADO`). Todo va en `documentacion.via_fm_formulario` (`token`, `oferta`, `visto_at`, `envios [{at, por, canal, a}]`, `respuesta {…, ip}`, `paso_fm {ok, numero_antes, numero, error}`), en la BLACKLIST de `normalizeData` y en `CLAVES_PROTEGIDAS`, escrito SOLO con `merge_expediente_doc_json` (regla 232); el formulario **nunca** escribe `documentacion.via_fm`. **El paso a FM no lanza**: si no se puede (lote, presentado, rechazado), el motivo queda en `paso_fm` y sale en ámbar; un «no» posterior no lo devuelve. **Pasar no da los documentos por buenos**: lo firmado antes de `activada_at` sale `sin_clausula` (Convenio) o `sin_ficha_fm` (CIFO, se regenera y re-firma); con `FM_ANEXOS_AUTO_ENABLED` apagado, al pulsar el cliente no se genera nada (CLI `fm_formularios.mjs documentos <nº> --escribir`). **Un envío que no está apuntado no consta**: el modal del panel («Enviar por WhatsApp» con el texto a la vista, o «Apuntar envío» para lo enviado por fuera) llama a `POST /:id/via-fm/formulario/envio` (staffOnly, solo apunta), y la etapa la calcula UNA función, `estadoFormularioFm` ([utils/viaFm.js](implementation/backend/utils/viaFm.js)), para el panel, la lista «FM Formularios» de Expedientes (`GET /via-fm/formularios`, staffOnly, campos concretos: regla 22) y el CLI `lista`. El WhatsApp sale con el «sí» de Fran para ESE envío. Las rutas públicas `GET`/`POST /api/public/fm-interes/:id` validan su token en tiempo constante, dan 503 con la BD caída y nunca devuelven margen, `via_fm` ni Drive. Los requisitos salen de `requisitosClienteFm`, sobre el contexto FM del número con «FM». Con el «sí», el checklist abre las facturas de la luz (`alcance.fm_facturas_luz`, OPCIONAL). Estilo «carta de pago», prefijo `.fm-` (regla 164). **Qué expedientes son SUSCEPTIBLES, antes de que acepten, lo dice la columna y el filtro «Vía FM» del listado** (solo ADMIN, grupo Economía; Fran, 03/12/2026: «para saber cuáles son susceptibles de»): Ya es FM (por el NÚMERO) · Con formulario · Bloqueado · No gana · Susceptible (+X €) · ACS sin alta · Sin ACS · No aplica, del MISMO cribado que el CLI, [services/viaFmCribado.js](implementation/backend/services/viaFmCribado.js), por `GET /via-fm/susceptibles` (adminOnly; ~50 s, en segundo plano y en MEMORIA 6 h, nada a la BD; `?recalcular=1`). **Para ver lo que recibiría un cliente sin que le llegue nada, el MODO PRUEBA** ([utils/fmPrueba.js](implementation/backend/utils/fmPrueba.js), 03/12/2026): `fm_formularios.mjs prueba <nº>` da `/fm/:id?token=<hmac>&prueba=<hasta>-<vigente>`, que solo vale con `FM_PRUEBA_ENABLED=true` (el arranque `fm-prueba-back-3050`, nunca en un `.env`) y no escribe NADA: ni `visto_at`, ni respuesta, ni historial, ni subida, ni paso a FM. **Desde el 04/12/2026** (Fran: «la ventana hecho debe aparecer arriba del todo», «¿a nosotros nos llega algún mensaje?», «más directo», «mandar el vídeo»): el resultado sale ARRIBA; cada respuesta real nos avisa por WhatsApp a `WHATSAPP_ADMIN_CHAT` (`avisarRespuestaFormularioFm`, en segundo plano, no en prueba); el WhatsApp al cliente empieza «Ha habido un cambio de normativa y ahora dan más dinero por tu aerotermia» con el «hasta X €», y va con el VÍDEO ([public/videos/factor-multiplicador.mp4](implementation/frontend/public/videos/factor-multiplicador.mp4), 11 MB) por `send-media` con el texto de caption, que sale ANTES que el vídeo; la página lo incrusta (`video_url`, `FM_VIDEO_URL`). **Con el «sí», los ANEXOS FM salen SOLOS** (04/12/2026, Fran: «le debe llegar un wsp automático con el nuevo Anexo A … y el Anexo de Cesión nuevo … lo más ágil y con los menos pasos posibles»): [services/fmAnexosAuto.js](implementation/backend/services/fmAnexosAuto.js) `alAceptar`, en segundo plano tras el paso a FM, hace lo MISMO que «Enviar anexos» (mismos generadores, PDF, «6. ANEXOS CAE», sellos con el enlace el último; regla 24: lo que no está en Drive no se anuncia) y le manda al cliente UN WhatsApp: el texto con el enlace de `/firmar-anexos` y el de subir las facturas de la luz (`need=FM_VIVIENDA_HABITUAL`), y debajo los dos PDF. Respeta la 200.c/200.d (un Anexo I firmado sigue valiendo; sin nº de serie sale solo el Convenio; un Convenio firmado antes pide re-firma) y sin cifra FM o sin IBAN no sale nada. De 7 a 21 h (`puedeContestar`); fuera, a la cola `app_settings.fm_anexos_programados` (vuelta cada 5 min). **Una vez por expediente** (`via_fm_formulario.anexos_auto.at` / `whatsapp_at`) y **nunca se reintenta lo que ya puede estar en el chat** (regla 39): solo vuelve a la cola un «WhatsApp no listo» antes de mandar nada; lo demás queda en `whatsapp_error`. El aviso al equipo cuenta qué salió (`lineasAnexosAuto`). La página, mientras, enseña «Preparando…» y consulta cada 4 s (2 min como mucho); con el enlace, **«Firmar ahora» va PRIMERO** (naranja) y las facturas después. Apagado por defecto (`FM_ANEXOS_AUTO_ENABLED`, siempre `false` en local). Tras tocarlo: `test_via_fm.mjs`, `check_documentos_fm.mjs`, `check_anexo_cesion_2pag.mjs`, `test_docs_fotos.js`, `test_rutas_publicas_obra.js` y `auditar_rutas_sin_guardian.js`. Ver "El formulario «¿te interesa el factor multiplicador?»".

<!-- generado:inicio — no se edita a mano: `node scripts/conocimiento.mjs regenerar` -->

## Documentos del área (nivel 3)

- `docs/conocimiento/expedientes/carpetas-de-drive-por-estado.md` — Carpetas de Drive por estado (2026-07-24) · 2,7 KB
- `docs/conocimiento/expedientes/el-formulario-fm-te-interesa.md` — El formulario «¿te interesa el factor multiplicador?» (/fm/:id), su seguimiento y el cribado de la cartera (2026-12-03) · 24,3 KB
- `docs/conocimiento/expedientes/el-listado-de-expedientes-las-columnas-se-eligen.md` — El listado de expedientes: las columnas se ELIGEN (2026-09-15) · 13,6 KB
- `docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md` — La vía del FACTOR MULTIPLICADOR en el expediente (2026-11-07) · 57,7 KB
- `docs/conocimiento/expedientes/modulo-lifecycle-de-expedientes.md` — Módulo Lifecycle de Expedientes (2026-05-20) · 6,7 KB
- `docs/conocimiento/expedientes/pasar-a-doc-completa-se-valida-todo.md` — Pasar a DOC. COMPLETA es haberlo VALIDADO TODO (2026-11-05) · 3,4 KB

## Las «REGLA —» que contienen esos documentos

> Son sus frases en negrita, copiadas tal cual. El porqué y los casos, en el documento.

- `docs/conocimiento/expedientes/el-formulario-fm-te-interesa.md`
  - **REGLA — con el «SÍ» del cliente, el expediente PASA SOLO a la vía FM; el formulario nunca escribe
`documentacion.via_fm`.**
  - **REGLA — pasar a FM no da los documentos por buenos.**
  - **REGLA — la cifra que se ofrece es la PRUDENTE y se SELLA al preparar el enlace.**
  - **REGLA — nunca el margen, el `via_fm` ni un enlace de Drive.**
  - **REGLA — cuando el cliente contesta, nos ENTERAMOS por WhatsApp.**
  - **REGLA — lo que ya puede estar en el chat del cliente NO se reintenta.**
  - **REGLA — un envío que no está apuntado no consta.**
  - **REGLA — «Vía FM» es una COLUMNA del listado (grupo Economía, solo ADMIN) con su filtro, y la
categoría sale del MISMO cribado que el CLI; «Ya es FM» lo dice el NÚMERO, sin esperar al cálculo.**
  - **REGLA — con el «sí», el cliente ya puede subir las facturas de la luz.**
- `docs/conocimiento/expedientes/el-listado-de-expedientes-las-columnas-se-eligen.md`
  - **REGLA — las columnas son una LISTA DECLARATIVA, no N bloques de JSX copiados.**
  - **REGLA — `valor()` es lo que la columna DICE y `render()` cómo lo enseña.**
  - **REGLA — quién puede ver una columna se declara en `roles`, y el backend lo
repite.**
  - **REGLA — las columnas se REORDENAN arrastrando su cabecera, y el nº de
expediente no se mueve.**
  - **REGLA — el arrastre va con EVENTOS DE PUNTERO, no con el drag&drop de HTML5.**
  - **REGLA — el gesto es TOLERANTE en los dos extremos.**
  - **REGLA — un filtro activo NO puede esconderse al ocultar su columna.**
  - **REGLA — el filtrado recorre TODAS las columnas, no solo las visibles.**
  - **REGLA — una columna de FECHA filtra por RANGO, y la fecha se lee en LOCAL.**
  - **REGLA — la CABECERA ordena, y sin ordenación elegida manda la PRIORIDAD.**
  - **REGLA — "Exportar" saca lo que SE ESTÁ VIENDO**
  - **REGLA — el dibujo es UNO**
  - **REGLA — UNA cascada, y la del listado coincide con la de la FICHA.**
  - **REGLA — lo HEREDADO se marca.**
  - **REGLA — en el listado, un completo con lote se ENSEÑA como «EN LOTE», con el lote debajo; en
la BD sigue en DOC. COMPLETA.**
- `docs/conocimiento/expedientes/la-via-del-factor-multiplicador-en-el-expediente.md`
  - **REGLA — la vía la dice el NÚMERO.**
  - **REGLA — las dos vías COMPARTEN el contador de la ficha, y cambiar de vía CONSERVA el número**
  - **REGLA — la marca de la vía en la OPORTUNIDAD es `inputs.ruta_fm`, nunca `via_fm`.**
  - **REGLA — `documentacion.via_fm` solo lo escribe `PUT /:id/via-fm/datos`.**
  - **REGLA — lo que emite el INSTALADOR no se le reclama al CLIENTE.**
  - **REGLA — lo condicionado no pasa a obligatorio por sí solo.**
  - **REGLA — el Anexo A sustituye al Anexo I solo en los documentos NUEVOS.**
  - **REGLA — los otros cuatro se GENERAN desde el panel y NO se envían.**
  - **REGLA — cada uno firma donde ya firma.**
  - **REGLA — volver a generar un documento firmado pide otra firma.**
  - **REGLA — la oferta de mantenimiento sale SIEMPRE con 240,00 €/año (IVA incluido) si nadie escribe
otro**
  - **REGLA — la oferta de mantenimiento sin decidir la ELIGE el cliente en su enlace**
  - **REGLA — en un `26RES060FM_N` el CIFO lleva una hoja propia, «Certificado de inercia hidráulica de la
instalación», y el 3.c no se pide como papel aparte.**
  - **REGLA — los litros los DECLARA el instalador y se teclean en Instalación; el específico se CALCULA.**
  - **REGLA — el dato del fabricante va en `aerotermia`, con su fuente literal.**
  - **REGLA — el instalador certifica uno de dos casos, y el texto sale del catálogo.**
  - **REGLA — sin el dato acreditado, el CIFO FM no se genera.**
  - **REGLA — la carta acompaña al CIFO FM de esa marca cuando va SIN depósito.**
  - **REGLA — en un FM el CIFO imprime la ficha FM entera y la cifra FM, nunca la vigente.**
  - **REGLA — la cifra es UNA: `res060fc.cae`, la de `calculateRes060FM`**
  - **REGLA — sin la cifra FM no se genera, y se imprime 0, nunca la vigente.**
  - **REGLA — interacumulador → SCOP_dhw por el COP; aerotermo → su SCOP**
  - **REGLA — un Convenio firmado ANTES de pasar a la vía no lleva la cláusula.**
  - **REGLA — el Convenio de un FM declara una ficha PRINCIPAL (la FM) y una SUBSIDIARIA (la general), y
autoriza desde la firma a pasar de una a otra sin novarlo.**
  - **REGLA — las cifras son las de la pestaña Económico, no se recalculan.**
  - **REGLA — el convenio FM va en DOS hojas con un cedente (desde la V8, 30/11/2026; antes, tres), y en
CUATRO con varios; la firma busca la casilla por el nº de páginas.**
  - **REGLA — Cada documento FM lleva su `quien`, y el contestador lo respeta: la oferta de
mantenimiento la pide al CLIENTE, nunca al instalador**
- `docs/conocimiento/expedientes/modulo-lifecycle-de-expedientes.md`
  - **REGLA**
- `docs/conocimiento/expedientes/pasar-a-doc-completa-se-valida-todo.md`
  - **REGLA — antes de cambiar el estado a DOC. COMPLETA, se VALIDA cada documento firmado, uno por
uno, como el ✓ de la pestaña Documentación.**
  - **REGLA — después, y solo después, el cambio de estado**
  - **REGLA — un 409 de firma rota PARA.**

<!-- generado:fin -->
