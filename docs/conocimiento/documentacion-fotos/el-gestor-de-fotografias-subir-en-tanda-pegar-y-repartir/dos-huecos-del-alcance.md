<!-- conocimiento · área: documentacion-fotos · origen: CLAUDE.md antiguo · las rutas de los enlaces son relativas a la raíz del repo -->
> Forma parte de «El gestor de FOTOGRAFÍAS: subir en tanda, pegar y repartir (2026-09-21)»; la introducción y el resto, en esta misma carpeta.

### Dos huecos del alcance

**La HIBRIDACIÓN no tenía foto propia.** Lo que hay que acreditar en un RES093 o un
TER173 es que las dos máquinas trabajan JUNTAS, y eso no lo cubre ninguna otra: la
de la unidad exterior enseña la bomba sola y la de "caldera desmontada" describe lo
contrario de lo que pasa ahí (la caldera se conserva). Se colaba reetiquetando
aquella, así que de la actuación que DEFINE la ficha no quedaba una imagen propia.
`FOTO_HIBRIDACION` sale sola con `alcance.hibridacion`, está en `ADDABLE_CONCEPTS`
para activarla a mano y **entra en el mapa del Anexo Fotográfico** — ese mapa es
explícito (`ANEXO_ACTUACIONES`) y un slot que no esté en él cae en "Otras
fotografías".

**El DEPÓSITO DE ACS cuando va DENTRO de la unidad interior.** Un conjunto es UNA
máquina: "la unidad interior" y "el depósito" eran dos fotos del mismo aparato, así
que la segunda casilla se quedaba siempre vacía — al cliente le pedía una foto que
ya había hecho y al admin le dejaba el apartado en rojo para siempre. Lo decide
`acsEquipoPropio` ([docsAlcance.js](implementation/backend/services/docsAlcance.js))
por la MÁQUINA y no por el flag `misma_aerotermia_acs` (regla 12.c), y el apartado
se retira **solo si el expediente lo afirma y solo si está VACÍO**: lo ya subido no
se esconde nunca (mismo criterio que `emisorDesencaja`). Entonces la etiqueta de la
unidad interior lo dice, o el cliente busca un depósito aparte que no existe.
**Y solo si la actuación toca el ACS** (2026-11-19): en 26RES093_19 (hibridación,
`cambio_acs` en false, `misma_aerotermia_acs` sembrado en true) el Anexo Fotográfico
rotulaba la foto de dentro «Unidad interior con depósito de ACS integrado», es decir,
un ACS que la obra no incluye. `deriveSelectors` ignora `acs_equipo_propio` cuando
`changeAcs` es false, y entonces los rótulos técnicos de la unidad interior y de su placa
tampoco nombran el ACS («Unidad interior», «Placa de la unidad interior»). Prueba:
`test_docs_fotos.js`, bloque 2.

**Y en una MONOBLOC no hay unidad interior** (2026-12-04, regla 268 de expedientes): ni se pide su foto
ni su placa (lo ya subido se queda), y el depósito de ACS no es nunca «integrado», porque no hay unidad
interior donde meterlo. En la vía FM, además, la inercia tiene sus apartados (`FOTO_INERCIA_DEPOSITO`,
`FOTO_INERCIA_PLACA`) y la caldera que se queda, el de su desconexión (`FOTO_CALDERA_DESCONEXION`). El
detalle y lo medido: [criterios-y-operativa-para-pedir-el-fm.md](docs/conocimiento/expedientes/criterios-y-operativa-para-pedir-el-fm.md).
Prueba: `test_docs_fotos.js`, bloque 4.

⚠️ `acsEsOtraMaquina` responde **true con los dos nodos en blanco**, y hace bien
(dos huecos no son "el mismo equipo"). Pero eso no es una declaración: para afirmar
que son dos aparatos hay que tener IDENTIFICADO el de ACS, o un expediente sin
rellenar diría "dos" con la misma autoridad que uno comprobado.

## Un MONOBLOC no tiene unidad interior (2026-12-04)

En 26RES060FM_285 (Johnson AURUM160VMT) y 26RES060FM_330 (Panasonic WH-WDG16ME5), los dos
monoblocs, el contestador de WhatsApp le pidió al instalador «la pegatina de la máquina de
dentro». Esa máquina no existe: todo va en la de fuera, y las placas del depósito de ACS y de
inercia ya estaban en su propio apartado. Al aceptar, `buildDocChecklist` pasaba a obligatorias
`FOTO_UNIDAD_INTERIOR` y `FOTO_UNIDAD_INTERIOR_PLACA` en cualquier obra.

**REGLA — Con un monobloc sin unidad interior, la foto de la unidad de dentro y la de su placa no
se piden.** La marca es `alcance.sin_ud_interior` (`conUdInterior` en `services/docsAlcance.js`, lo
llaman `resolver()` y el barrido de `buildChecklistData`). Solo vale `true` cuando se cumplen las
tres condiciones:
- todas las unidades de calefacción están identificadas en el catálogo;
- su `tipo` contiene «monobloc»;
- no tienen `modelo_ud_interior`, ni en el catálogo ni en el expediente.

Hace falta mirar el modelo porque 66 monoblocs del catálogo sí llevan un módulo interior. En
cualquier otro caso queda en `null` y se piden como siempre. El catálogo se lee con una sola
consulta por id y se guarda 10 minutos en caché.

Con la marca, las dos casillas quedan `optionalAlways`, así que no pasan a obligatorias al aceptar.
El barrido las da por «no procede» con el motivo «Monobloc: no tiene unidad interior».
`buildDocsView` las retira si están vacías; si ya tienen algo subido, se quedan.

Prueba: `test_docs_fotos.js`, bloque 2.

## Y el ANEXO de una hibridación no dice «Sustitución» (2026-10-20)

El Anexo Fotográfico rotulaba la actuación de aerotermia siempre como «Sustitución de caldera por
aerotermia — Retirada del sistema de calefacción existente…», también en los RES093 y en un RES060
que hibrida (26RES060_122): describía otra obra. Con `meta.hibridacion` (lo compone
`buildDocMeta` en el servidor y `docMeta` en `AnexoFotograficoModal`: `instalacion.hibridacion` o
número RES093/TER173) se rotula «Hibridación de la caldera con aerotermia», con la caldera como
generador de apoyo (`rotuloActuacion`, en los DOS espejos de `anexoFotograficoDoc.js`).
