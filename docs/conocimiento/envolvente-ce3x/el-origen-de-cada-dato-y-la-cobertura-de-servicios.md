# El ORIGEN de cada dato, la COBERTURA de los servicios y el acuse de guardado en la barra (2026-12-02)

Ideas sacadas del análisis de la competencia (app CEE de CENERTIC, 02/12/2026), adaptadas a lo
nuestro. Se pidieron cuatro puntos; dos ya los teníamos. Regla 270. Se hizo sobre la VISTA SENCILLA
(regla 247), que es la que se abre por defecto: Fran pidió que «salga con la última versión
actualizada y fácil de uso, que para eso se hizo» (05/12/2026).

## Lo que ya existía (no se ha tocado)

- **Pendientes por apartado**: la segunda línea de cada pestaña ya dice la verdad («3 POR CONFIRMAR»,
  «✓ COMPLETO»…) y «Faltan N para generar» es la lista única (regla 185).
- **Buscar la referencia catastral por DIRECCIÓN, con tarjeta «¿Es esta?»**: ya está en la app de
  certificadores (`certificadores/obra/NuevaObra.jsx`) y en el CRM (`components/CatastroSearchBox.jsx`).
  No se ha duplicado.

## La COBERTURA de los servicios (punto 4)

CE3X **no calcula** si el ACS no suma exactamente el 100 % entre los equipos; la calefacción por
encima o por debajo del 100 % la acepta (avisa, pero calcula). Antes eso se descubría al abrir el
`.cex` en CE3X.

**REGLA — la cobertura se suma en UN sitio y la pestaña lo dice ANTES de generar.**
`coberturaServicios(equipos, conservados)` en
[fichaCe3x.js](../../../implementation/frontend/src/features/cee-envolvente/logic/fichaCe3x.js) suma
el % de calefacción y de ACS de los equipos (los nuevos y los que se conservan) y devuelve
`{suma, filas, cortos, pasados}`. `avisoCobertura(cob)`:

- ACS ≠ 100 → `'! el ACS cubre el N %'`: **bloquea** (CE3X no calcula).
- Calefacción ≠ 100 → aviso, **no bloquea**.
- Todo bien → `null`, y la pestaña Instalaciones pone «✓ completo».

El panel «Demanda cubierta en total» de Instalaciones usa la misma función, así que el número de la
pestaña y el del panel no pueden discrepar.

## La CHAPA de ORIGEN de cada dato (punto 1)

Cada campo de un equipo en Instalaciones lleva al final de su fila una chapa que dice **de dónde sale
lo que se va a escribir** (`ChapaOrigen` / `ORIGEN_CAMPO` en `PanelesFicha.jsx`):

| Origen | Rótulo | Tono |
|---|---|---|
| tecleado aquí | Tú | naranja (marca) |
| placa leída, catálogo (EPREL/Keymark), expediente, oportunidad, envolvente | Placa · Catálogo · Expediente · Oportunidad · Envolvente | verde: **firme** |
| lo que se pone por su tipo, lo simulado, el valor por defecto | Su tipo · Simulado · Por defecto | ámbar con borde discontinuo: **supuesto**, hay que confirmarlo |
| nada | Sin dato | rojo |

**REGLA — el origen lo da quien sabe de dónde salió el dato.** La ficha (`fichaCe3x`) lo declara en
`equipos.origen` (caldera y bomba: placa, catálogo, oportunidad, su tipo…); el formulario solo decide
«Tú» (lo ha tocado alguien), «Por defecto» (hay valor por defecto y nadie lo cambió) y «Sin dato». Un
campo del equipo principal sin origen declarado es «Expediente». La superficie de un servicio, si
nadie la teclea, es «Envolvente» (la del plano).

Por qué: en CENERTIC cada dato dice si es del Catastro, del usuario o un valor por defecto, y eso es lo
que permite revisar rápido. Lo nuestro es más fino (placa, catálogo) y el tono separa lo firme de lo
supuesto, que es lo que el certificador tiene que mirar.

## El acuse de GUARDADO en la barra de apartados (punto 2)

No hay botón de Guardar (se guarda solo, regla 48.h), y el «✓ Guardado en el expediente» solo se veía
en la cabecera del plano, o sea en UNA de las seis pestañas. Ahora la barra de apartados
(`PestanasCe3x`, zona fija de la derecha, antes de Deshacer) lleva un chip corto: «Guardando…»,
«✓ Guardado» o «⚠ Sin guardar» (`data-guardado`, `role="status"`). Antes del primer guardado no se
pinta nada.

**REGLA — el estado viaja en el mismo `barra` memorizado** (`useMemo` en `EnvolventeView`, con
`estadoGuardado` en las dependencias): todo lo que va a esa barra tiene que ser estable (48.h).

## En la VISTA SENCILLA (05/12/2026)

La sencilla es OTRO pintado de la misma ventana (regla 247), así que las cuatro cosas llegan solas por
las mismas funciones; lo que cambia es cuánto se enseña:

- **Chapas: solo lo SUPUESTO** (Su tipo, Simulado, Por defecto) y «Sin dato». Las firmes y «Tú» no se
  pintan en la sencilla (`useEnSencilla()` en `ChapaOrigen`): ahí se viene a retocar, y lo que hay que
  mirar es lo que nadie ha confirmado. En la completa salen todas.
- **La cobertura cuenta en «N por comprobar»**: el `'! el ACS cubre el N %'` de la pestaña
  Instalaciones es `bloquea` en `faltaParaGenerar`, así que sube el número de la barra superior y la
  lista lleva a Equipos, donde el panel «Demanda cubierta en total» dice qué falta y ofrece
  «+ Añadir equipo de ACS».
- **Antes de actualizar el certificado**: el diálogo «Actualizar certificado» abre, arriba y en ámbar,
  «Antes de actualizar, arregla esto:» con lo que BLOQUEA (`AntesDeActualizar` en `EnvolventeView`,
  `data-antes-de-actualizar`); cada línea es un botón que cierra el diálogo y lleva a lo suyo
  (`irAPendiente`). Sin nada que bloquee, no sale.
- **El acuse de guardado** no se añade a la sencilla: su barra superior ya tiene el suyo. El chip
  `data-guardado` es de la barra de apartados de la completa.

## Verificado

- `node implementation/backend/scripts/test_cobertura_servicios.mjs` (17 comprobaciones),
  `test_falta_para_generar.mjs`, `test_deshacer.mjs`, `test_atajos_pared.mjs` y `npm run build`
  (con check-hooks): todo pasa.
- Captura con `captura.js --auditar` sobre 26RES060_186 a 1440×900 (cuenta robot, escritura
  abortada): 13 chapas (Expediente 2, Oportunidad 2, Su tipo 3, Placa 1, Envolvente 2,
  Por defecto 2, Tú 1), pestaña «Instalaciones ✓ COMPLETO», chip «✓ Guardado», 0 solapes y 0 px de
  scroll horizontal.
- 05/12/2026, sobre origin/main con la vista sencilla, 26RES060_186: Equipos con solo las chapas
  supuestas (Su tipo ×3, Por defecto ×2) y «Calefacción 100 % · ACS 100 %»; «Actualizar certificado»
  sin caja de bloqueo. Forzando en pantalla el ACS al 50 % (escritura abortada): «4 por comprobar»,
  la caja «Antes de actualizar, arregla esto: Instalaciones: el ACS cubre el 50 %» y su botón lleva a
  Equipos. `test_vista_envolvente.mjs` (2606) pasa.
