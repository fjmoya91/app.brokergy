<!-- conocimiento · área: clientes · las rutas de los enlaces son relativas a la raíz del repo -->

## La ficha del partner, en crema: sus expedientes con lo que les falta, filtros y «Pedir lo que falta» (2026-12-04)

Fran, 04/12/2026: «Lo primero, cuando vamos a un expediente y aparece el partner, si pulsamos, que
nos lleve a la ficha del partner […] Y luego en la ficha del partner quiero darle una nueva vista
con el nuevo kit de marca […] coge como referencia el de los lotes […] unas pestañas en la parte
superior donde se vean […] los expedientes asociados […] que podamos hacer algún tipo de filtro […]
tengo varios pendientes fin de obra […] incluso solicitarles a los instaladores, como cuando lo pido
a través de una sesión de Claude […] que analice cómo está y qué es lo que falta antes de pedir
nada. Entra en el expediente y lo pide. Necesito herramientas que me ayuden a […] ser más autónomo.»

La ficha ([PrescriptorDetailModal.jsx](implementation/frontend/src/features/admin/views/PrescriptorDetailModal.jsx))
pasa al estilo «carta de pago» (regla 164) con la ficha del lote como modelo: monta el `CSS` `.fx-`
de [facturacion/estilo.jsx](implementation/frontend/src/features/facturacion/estilo.jsx), el `.lt-` de
[loteFichaEstilo.js](implementation/frontend/src/features/lotes/components/loteFichaEstilo.js) y lo
suyo con `.pt-` ([partnerFichaEstilo.js](implementation/frontend/src/features/admin/views/partnerFichaEstilo.js)).
La LISTA de partners sigue oscura. Los expedientes, el Resumen y los filtros viven en
[PartnerExpedientesTab.jsx](implementation/frontend/src/features/admin/views/PartnerExpedientesTab.jsx).

### Desde el expediente, un clic

En Instalación, el chip del instalador abre la MISMA ficha, no una copia
([InstalacionModule.jsx](implementation/frontend/src/features/expedientes/components/InstalacionModule.jsx),
`showInstaladorFicha`): lo que se edita ahí (teléfono, carnet RITE, instalador firmante) es lo que
leen la Memoria RITE y el CIFO, y al guardar se refresca la lista local del expediente.

**REGLA — abrir la ficha desde el chip NO descarga `/api/prescriptores` entero.** Pesa ~8 MB con los
logos (regla 73). Solo se pide cuando la ficha lo va a usar (`necesitaInstaladores`): al editar o
crear, en un DISTRIBUIDOR (sus instaladores asociados) o en un INSTALADOR sin carnet RITE (quién
firma por él).

### Tres pestañas: Resumen · Expedientes · Datos y contactos

Las pestañas salen solo al LEER (`conPestanas = conExpedientes && !editing && !isCreating`); al
editar se ve el formulario de siempre, entero. Cada ficha se abre por el Resumen y con el filtro
inicial: el de la anterior no tiene sentido en otro partner. Al cambiar de pestaña la vista baja
hasta que el contenido empieza bajo la barra fija.

**Quién tiene expedientes**: el equipo interno (ADMIN y TRABAJADOR) y partners que no son
SUJETO_OBLIGADO, VERIFICADOR ni CERTIFICADOR (`conExpedientes`). Lo suyo son lotes y CEE, que tienen
su propia pantalla.

- **Resumen**:
  - cuatro cifras: total, vivos, con algo pendiente y vencidos;
  - «Qué le falta a sus obras»: los bloques del radar del parte con cuántas obras hay en cada uno,
    y pulsar uno abre Expedientes ya filtrado por ese bloque;
  - «En curso, por estado».
- **Expedientes**: la lista con lo que le falta a cada uno (chips del radar, en ámbar si vencido) y
  sus acciones.
- **Datos y contactos**: la ficha de siempre (empresa, contactos, acceso a la app, logo), en crema.

### Los filtros

Cuatro filas, cada una con su rótulo, más la búsqueda (sin tildes) y «Quitar filtros».
`FILTRO_INICIAL` = estado **En curso** (todo menos FINALIZADO y RECHAZADO).

| Fila | Opciones |
|---|---|
| Estado | En curso · Todos · cada estado visible (`estadoVisible`, con EN LOTE) |
| Le toca a | Instalador · Cliente · Certificador · BROKERGY · Otros · Nada pendiente |
| Qué falta | los bloques del radar (`ETIQUETA_BLOQUE`, rótulos cortos) |
| Su papel | «Los trae él» (prescriptor) · «Los instala él» (instalador) |

**REGLA — cada opción cuenta lo que dejan pasar los OTROS filtros, no el total.** Con «PTE. FIN
OBRA» elegido, «Le toca a: Instalador» dice cuántos de ESOS le tocan al instalador. Un número que no
cuadra con lo que sale al pulsar es peor que no ponerlo.

«Le toca a» sale del `responsable` que ya pone el radar. Un firmante con nombre propio (no es ningún
papel) cae en «Otros».

### La ruta: `GET /api/prescriptores/:id/expedientes`

En [routes/prescriptores.js](implementation/backend/routes/prescriptores.js):

- `enforceAuth`, y dentro **403 si no es ADMIN ni TRABAJADOR** (nombra obras y clientes de la casa);
- **400** si el id no es un UUID (va dentro de un `.or()` de PostgREST);
- **503** si falla la BD (regla 38): nunca una lista vacía que parezca buena.

**REGLA — un partner tiene los expedientes de SUS DOS papeles.** El que trae la obra
(`prescriptor_id` o `instalador_asociado_id` de la oportunidad) y el que la instala
(`instalacion->>instalador_id` del expediente). Solo con el primero, INSTALACIONES MIGUELTURRA salía
con 34 de sus 46.

Cada fila trae escalares, nunca un JSONB entero (regla 22):

- número, OP, estado, alta, lote (código y estado);
- `papel[]`, el OTRO partner (`instalador_nombre` / `prescriptor_nombre`);
- cliente con municipio, dirección de la obra (o la del cliente), fechas del CEE inicial y final;
- `radar`: lo pendiente según el parte diario, ordenado por `orden`, con `bloque`, `emoji`,
  `titulo`, `detalle`, `dias`, `vencida`, `responsable`, `accion` y `scope`.

**REGLA — `radar: null` es «no se ha podido leer» y `[]` es «nada pendiente».** No se confunden: el
primero no entra en «Nada pendiente».

El radar es el del parte, no un criterio nuevo: `seguimientoRadar.escanear({ expedienteIds })`,
limitado a los ids del partner (por lotes de `.in()`).

### Las dos maneras de pedir lo que falta

En cada expediente vivo:

- **«Solicitar a mano»** (equipo interno): el popup de siempre, `SolicitarFaltantesModal`. Lo
  escribe una persona.
- **«Pedir lo que falta»** (solo ADMIN): lo hace Claude.

«Pedir lo que falta» abre un diálogo (`DialogoFx`) que dice lo que hará Claude, «Lo que ve ahora el
parte diario» y un campo opcional «Indicaciones para Claude» (1.500 caracteres). Al confirmar va a
`POST /api/asistente-app/encargo` con `tarea: 'pedir_faltantes'` y `origen: 'ficha_partner'`. Es el
mismo camino que el botón «Encargar» del asistente (regla 144): el servidor compone el texto de su
catálogo cerrado y lo pasa al Claude del WhatsApp por `pedirTarea`. El aviso: «Encargado: Claude
mira X y pide lo que falte. Te lo cuenta por WhatsApp al terminar.» Si ya estaba ocupado añade «Va
en cola, después del trabajo en curso».

`TAREAS.pedir_faltantes` ([services/asistenteApp.js](implementation/backend/services/asistenteApp.js))
le dice que haga lo del técnico con la obra terminada (regla 246 g):

1. `node scripts/equipo.js obra <nº>`;
2. guardar antes lo que haya llegado por WhatsApp o email (`justificar-expediente`);
3. mirar cada foto y cada documento con los ojos del verificador;
4. pedir lo que falta o no vale por `POST /api/expedientes/<id>/solicitar-faltantes` (historial y
   espera de la regla 204), un mensaje por persona, sin emojis y sin presentarse.

Si la obra no ha terminado, pregunta al instalador cómo va. Si no falta nada o lo siguiente es
nuestro, no escribe a nadie. Solo de 7 a 21 h, y no repite si ya hay una espera abierta.

**REGLA — el clic en «Pedir lo que falta» es el «sí» para pedir lo que falta de ESE expediente, por
ESA ruta, y para nada más.** La tarea lleva `autoriza: true` y el servidor cierra el encargo
diciéndolo; cualquier otro envío (firmas, propuesta, al verificador) necesita su propio «sí».
`origen` (`ORIGENES_ENCARGO`) solo cambia de dónde dice que viene el encargo: lo pide Fran desde la
FICHA DEL PARTNER, no desde el asistente.

**REGLA — «Pedir lo que falta» es solo de ADMIN**, como todo encargo al Claude del WhatsApp (corre
con la suscripción de Fran y contesta en su chat). «Solicitar a mano» lo puede usar también un
TRABAJADOR.

Para que funcione en producción hacen falta `ANTHROPIC_API_KEY` en el `.env` del VPS (la ruta
`/encargo` es la del asistente) y el vigilante del Claude del WhatsApp en marcha.

### Lo que no se rompe

- Los modales de partners **no se cierran al pulsar fuera** (regla 10): solo con la X o Cancelar.
  Cancelar el diálogo de «Pedir lo que falta» cierra el diálogo, no la ficha.
- Overlays y diálogos, portaleados a `body` (`DialogoFx`).
- Ningún hook por debajo de un `return` condicional (regla 62): las pestañas y los filtros se
  declaran arriba aunque no se pinten.
- Los enlaces a Drive, solo para ADMIN (regla 1).

### Lo que se aprendió por el camino

- **En el móvil la lista de bloques se salía por la derecha.** Una rejilla de una columna `1fr`
  mide lo que su contenido más ancho (los números de expediente van en `nowrap`), así que la fila
  medía 638 px a 375. Con `grid-template-columns: minmax(0,1fr)` y `min-width: 0` en el `li` y en
  el botón, el texto se corta con «…».
- **Ni una comilla invertida dentro del CSS**, ni en un comentario: el `CSS_PT` es una plantilla de
  JavaScript entre comillas invertidas y una de más la corta. Vite falló con «Unexpected identifier»
  y la página se quedó en blanco.
- El cambio en el CSS-en-JS no lo aplica el HMR: hay que recargar.

### Banco de pruebas (sin iniciar sesión, solo lectura)

`partner-demo.html?id=<uuid del partner>[&rol=TRABAJADOR]`, con la configuración `lote-demo-5193`
de `.claude/launch.json` y el backend de solo lectura `implementation/backend/scripts/banco_lote_lectura.js`
(127.0.0.1:3061). Abre la ficha sobre un fondo de CRM con un usuario de mentira, y un interceptor
de axios corta todo lo que no sea GET: ni el encargo ni «Solicitar» salen. Es LOCAL y no se sube
(`partner-demo.html` y `src/demo/partnerDemo.jsx`). Probado con INSTALACIONES MIGUELTURRA: 46
expedientes, 39 vivos, 16 con algo pendiente, 14 vencidos; «PTE. FIN OBRA» da 9 de 46.
