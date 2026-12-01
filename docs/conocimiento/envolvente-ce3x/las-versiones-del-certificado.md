<!-- conocimiento · área: envolvente-ce3x · las rutas de los enlaces son relativas a la raíz del repo -->

## Las VERSIONES del certificado: cada `.cex` regenerado es una versión numerada, con lo que cambió (2026-11-30)

**Lo pidió Fran (30/11/2026):** «Una vez que se hace algún cambio, que avise de que se ha hecho algún
cambio, y en lugar de que sobreescriba el existente, que genere versiones. Así siempre puede haber un
histórico de lo que se ha cambiado en la carpeta del cliente.»

**Antes.** Al regenerar, el `.cex` anterior iba a `OLD` como `…_OLD.cex` (`archiveExistingToOld`).
Quedaba un montón de `_OLD`, `_OLD1`… sin fecha, sin quién y sin saber qué había cambiado entre uno y
otro.

**REGLA — el vigente CONSERVA su nombre y su carpeta; el anterior va a OLD con su número y SU fecha.**
`{nº} - CEE INICIAL_REVISAR - v2 - 2026-11-30 14h32.cex` (la fecha de cuando se escribió ESA versión,
de su sello, en hora de Madrid). ASCII y sin puntos de más (regla 105): ni «·» ni «:». Si el nombre ya
existe, ` (2)`. El vigente no cambia de nombre porque `matchSlot`, la revisión, el visto bueno y la
certapp lo buscan por él.

**REGLA — lo que ya había en OLD cuenta como versiones SIN DETALLE y no se renombra.** Los
`…_OLD.cex`/`_OLD1.cex` de antes cuentan: con dos de ellos, el primer `.cex` con historial es la v3, y
el texto dice «2 versiones anteriores, sin detalle». Numeración: el sello (`cex_sello[fase].version`)
si su fichero es el vigente; si no, la última entrada de `cex_versiones`; si no, el mayor `vN` de OLD o
los `_OLD` sueltos.

**REGLA — el historial vive en `cee.cex_versiones[fase]`, por la RPC de clave, y lo protegen los dos
PUT.** Cada entrada (≈0,5 KB): `n`, `at`, `md5`, `nombre`, `drive_id_vigente`, `huella`, `quien`
(nombre de persona, nunca un email), `quien_tipo` (`equipo` · `certificador` · `skill`), `cambios[]` y,
al archivarse, `nombre_archivado` y `drive_id_archivado`. Tope: las 30 más nuevas. Ningún fichero ni
blob: los `.cex` están en Drive. `cex_versiones` va en las claves protegidas de `PUT /api/expedientes/:id`
y `PUT /api/cee-directos/:id` (como `cex_sello`, regla 124); la certapp no escribe `cee` y la oportunidad
conserva su `envolvente_cee` entero.

**REGLA — lo que cambia se calcula entre dos FOTOS compactas del trabajo, con nombres de persona.** El
sello guarda `foto` (≈0,5 KB: paredes, huecos, zonas, cubierta, equipos, medidas, generales) hecha por
`fotoDelTrabajo`, y `cambiosEntre` la compara con la anterior: «Ventana 2 nueva en Fachada este (1,2 ×
1,1 m)», «Ventana 2 pasa de Fachada este a Fachada norte», «Fachada norte pasa a medianera». Hasta 12
líneas y «…y N cambios más». Un hueco renumerado con la misma pared y medida NO es un cambio. Fuente
única, la importa también el backend: [versionesCex.js](implementation/frontend/src/features/cee-envolvente/logic/versionesCex.js).

**REGLA — `OLD/HISTORIAL DE VERSIONES.txt` se REESCRIBE, uno solo, y nunca en la carpeta de la fase.**
Vigente arriba, cada versión con fecha, quién y lo que cambió (UTF-8 con BOM, para el Bloc de notas). Se
sube el nuevo y se mandan a la papelera las copias viejas. En la carpeta de la fase un `.txt` no molesta
a `matchSlot`, pero en OLD no lo ve nadie que no lo busque; la certapp lo oculta (`claseDe` → null).

**REGLA — un fallo del archivado o del historial NUNCA tumba la escritura del `.cex`.** Si Drive no deja
renombrar o mover, se cae al `_OLD` de siempre y se dice en los avisos; si la BD no escribe el historial,
el `.cex` ya está guardado y se avisa. Mismo criterio que el croquis (regla 108). Sin id de la obra (el
test de la oportunidad) ni se lee ni se escribe la BD.

**Dónde se avisa.**
- Al generar desde la ventana: primer aviso «Versión N guardada; la N-1 está en OLD como «…». Lo que
  cambia respecto a la N-1: …», y en la caja verde de la vista completa «· versión N».
- En «Actualizar certificado» (vista sencilla, `DialogoActualizar`): «Lo que cambia respecto a la versión
  N», calculado EN VIVO contra la foto del sello, o «No hay cambios desde la versión N: si actualizas, la
  N+1 saldrá igual»; y una sección plegada «Versiones» con fecha, quién y lo que cambió en cada una. El
  enlace «Abrir» solo le llega a ADMIN (`link_archivado`/`link_vigente`; regla 1); al que no es del
  equipo, el nombre de alguien del equipo sale como «BROKERGY».
- En la app de certificadores (ObraCerrada) los `.cex` de OLD ya salían como «anteriores»; `autorDe`
  quita ahora el ` - vN - fecha` del nombre.
- En el WhatsApp al equipo cuando el PC califica (`textoListoEquipo`): «Versión N — cambia respecto a la
  N-1:» y hasta 4 cambios. No hay aviso al equipo en el momento de regenerar: sería uno por cada clic.

**Orígenes.** Los cuatro (`cae`, `cee`, `ext`, `op`) por `setCeeField`; la ventana y la skill
`generar-cee-inicial` (`quien: 'Claude (skill generar-cee-inicial)'`) sellan con versión y foto. El
calificar del PC (`por: 'pc'`) hereda la versión y la foto del sello anterior.

**El CEE FINAL también dice qué cambió** (2026-11-30, segunda tanda). `ceeFinalCopiando` y
`ceeFinalDesdeMedida` no sellan, así que la foto viaja por `guardarEnDrive(…, { foto, quien })`: es la de
SU ficha y **sin plano** (`fotoDelTrabajo` sin geometría marca `sp: 1`), porque el edificio es el del
inicial que se copia. **REGLA — si una de las dos fotos va sin plano, el edificio NO se compara**: solo
equipos, medidas y datos generales; comparar paredes vacías con las de una versión de la ventana diría
«se quita la pared…» de todas. La foto de una versión sin sello vive en SU entrada del historial y solo en
la última (`registrarVersion` la quita de las demás: 30 fotos pesarían). **REGLA — se compara con la foto
de la versión ANTERIOR, nunca con la del último sello a secas** (`fotoDeVersion`): entre dos generaciones
de la ventana puede haberse escrito un final sin sellar, y el sello ya no sería lo de antes.

**La CALIFICACIÓN del PC ya no archiva con `_OLD`** (`guardarCalificadoEnDrive`, mismo día). Si el `.cex`
que se califica es el de la última versión (su `drive_id` lo anotó el historial, o el sello del PC):
- el `.cex` que CE3X sustituye al recortar el autoconsumo (regla 126) es la MISMA versión antes del
  recorte → `… - vN - fecha - sin calificar.cex` (`nombreSinCalificar`). **No cuenta como otra versión**:
  `versionDeNombre` no lo reconoce, a propósito;
- el `.xml` y el `.pdf` anteriores son los de la versión que se calificó entonces (lo dice su
  `calificado.xml_drive_id`/`pdf_drive_id`) → `… - vK - fecha.xml/.pdf`; sin rastro de cuál era, `_OLD`
  como siempre;
- la versión anota `calificado: { at, xml_drive_id, pdf_drive_id }` (y el `drive_id_vigente` nuevo si
  CE3X reescribió el `.cex`), y el `.txt` dice «Calificada con CE3X el …». A la pantalla solo va la fecha
  (`versionesParaVer`), y el enlace al PDF solo a ADMIN.

El PREVISTO del RES080 pasa por la misma función con otro nombre y no toca el historial.

Tras tocarlo: `node implementation/backend/scripts/test_cambios_version.mjs`, `test_versiones_cex.js`,
`test_cex_oportunidad.js` y `test_put_cee_envolvente.js`.
