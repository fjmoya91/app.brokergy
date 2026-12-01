<!-- conocimiento · área: envolvente-ce3x · las rutas de los enlaces son relativas a la raíz del repo -->

## La VISTA SENCILLA: la envolvente es para RETOCAR un certificado ya hecho (2026-11-30)

**Lo pidió Fran (30/11/2026):** «La veo demasiado compleja. La pantalla debe ser una ayuda para el
certificador: el asistente primero hace el certificado y, si el certificador lo quiere retocar, se va
a esa pantalla. Tiene que ser mucho más fácil, con un asistente al que con texto o voz se le diga
"del muro tal, cámbiame… tiene 2 ventanas". Que se pueda sacar al mercado: ahora me da vergüenza.
Como SketchUp y los programas de planos que usan los arquitectos.»

La vista sencilla es OTRO PINTADO de la misma ventana de la envolvente (`/envolvente/:id`), pensado
para quien abre un certificado que ya existe y quiere corregir dos cosas. La vista completa de siempre
sigue ahí, sin un píxel cambiado.

### Cómo se enciende

**Desde el 30/11/2026 el certificador externo entra a la SENCILLA** (Fran la aprobó para sacarla al
mercado). Lo decide `decidirVista` (pura) en
[logic/vistaEnvolvente.js](implementation/frontend/src/features/cee-envolvente/logic/vistaEnvolvente.js),
y manda lo primero que diga algo:

| # | Qué | Vista |
|---|---|---|
| 1 | El **conmutador** pulsado en esta pestaña | la elegida, al instante |
| 2 | **`?vista=nueva`** / **`?vista=completa`** en la URL | la pedida |
| 3 | Lo elegido con el conmutador otro día, en este navegador (`localStorage`, `envolvente.vista`) | la recordada |
| 4 | Por defecto: ventana de menos de **1024 px**, sea quien sea (también el equipo) | **sencilla** (desde el 30/11/2026; antes, completa siempre) |
| 4 | Por defecto: **`origen=ext`** (app de certificadores) | **sencilla** |
| 4 | Por defecto, a partir de 1024 px: CAE, CEE directos (`cee`), oportunidad (`op`): el equipo interno | completa, como siempre |

El parámetro de la URL manda sobre lo recordado, pero no sobre lo que se pulsa AHORA: al pulsar el
conmutador se corrige `?vista=` en la dirección (sin recargar), para que un F5 no lo deshaga. La app de
certificadores (`EnvolventeCertapp`, `?origen=ext`) no ha cambiado: entra en la sencilla porque ese es
su valor por defecto, y su «← Volver a la obra» sigue en la barra (icono con su `title`). Prueba de
todas las combinaciones (origen × parámetro × recordado × ancho):
`node implementation/backend/scripts/test_vista_envolvente.mjs`.

### El conmutador, sin recargar ni perder nada

- En la sencilla, menú **«⋯»** de la barra superior → **«Vista avanzada»** (al certificador externo,
  **«Vista avanzada (más herramientas)»**: es su vía de escape si le falta algo).
- En la completa, botón **«Vista sencilla»** en la cabecera, a cualquier ancho (por debajo de 1536 px, solo el icono en la vuelta).
- **REGLA — `EnvolventeView` no se desmonta al cambiar de vista.** `EnvolventeVentana` pinta las dos
  con el MISMO árbol —marco › `div` › `main` › `EnvolventeView`— y solo cambia la cabecera (hijo 0) y
  las clases (la caja intermedia es `contents` en la completa). Si se cambia la forma del árbol en una
  de las dos, React la remonta: se vuelve a medir el edificio y se pierde el deshacer. Comprobado: la
  misma pared elegida a un lado y al otro, sin volver a medir y sin recargar.

### En TABLETA y en el MÓVIL (2026-11-30)

**REGLA — de 360 a 1023 px no se pisa nada y todo se usa con el dedo.** Dos escalones, que dice
`tamanoSencilla` (puro) / `useTamanoSencilla`:

- **Tableta (768–1023 px)**: el carril de secciones va solo con iconos; el panel de la pared deja de
  ser una columna y es una **hoja acoplada abajo** (el plano encoge, no se tapa: crece a 75 % del alto
  con su botón y se cierra con la X, que vuelve al «Resumen del edificio» desde la paleta); los mandos
  del lienzo se acortan a iconos.
- **Móvil (< 768 px)**: el plano ocupa la pantalla; la paleta de herramientas es una **barra
  inferior**; las secciones (botón de la izquierda de la barra superior) y los avisos van en **hojas
  desde abajo**; rehacer, «por comprobar», avisos y la guía pasan al «⋯»; el asistente es una barra
  compacta; y todo control mide **44 px** como mínimo (clase `ctl` de `estilo.js`, solo por debajo de
  768). La ficha que flota sobre la pared elegida no sale (la hoja ya lleva su nombre y «+ Ventana /
  + Puerta», y a 390 px pisaba los mandos del zoom).
- El plano ya se movía con un dedo y se pellizcaba con dos (`PlanoPlanta`, eventos de puntero con
  `touchAction: none`); lo único añadido es que un toque con el dedo tolera 10 px de temblor antes de
  contarse como arrastre (con el ratón, 4), o tocar una pared no la elegía.

**REGLA — el popup del TIPO DE EDIFICIO (77) se pinta en la vista que se está viendo.** En la sencilla
(`useContext(VistaSencilla)` o `useVistaSencilla()`) es `TipoSencillo`: la `Hoja` de la sencilla
(portaleada a `body`, desde abajo en el móvil), con el mismo contenido y el mismo `continuar`; en la
completa no cambia nada. De paso, el de la completa iba a `z-75` sin portal y, abierto desde
«Actualizar» (otra hoja, a `z-9000`), quedaba DEBAJO.

Comprobado con `captura.js` (copia con emulación táctil) a 1366, 1024, 900, 768 y 390 px, en 2026EXT_1
y 26RES060_186, sin scroll horizontal.

### La ayuda de la primera vez y el «?»

[components/sencilla/AyudaInicial.jsx](implementation/frontend/src/features/cee-envolvente/components/sencilla/AyudaInicial.jsx):
tres pasos, una frase cada uno, señalando lo suyo — «Pulsa una pared para ver y cambiar sus
ventanas» (el plano), «O díselo al asistente, escribiendo o hablando» (la barra de abajo), «Cuando esté
bien, pulsa «Actualizar certificado»» (el botón). Sale sola la primera vez en ese navegador
(`localStorage`, `envolvente.ayuda-sencilla.vista`), con «Siguiente», «Saltar» y Esc; sin velo (el plano
se sigue usando), una tarjeta de 320 px y un marco alrededor de lo señalado. Lo que señala se busca
por `data-ayuda` («plano», «actualizar»; la barra del asistente es la hermana siguiente del plano).
El **«?»** de la barra superior la vuelve a abrir y enseña los atajos de teclado en limpio (los de
`ATAJOS_PARED` + Ctrl+Z, Ctrl+Y y Esc).

### Lo primero que ve alguien nuevo: esperas, sin plano y fallos

En la sencilla, con el mismo acabado y en palabras de quien certifica (la completa, igual que antes):
- **Midiendo**: `MidiendoElEdificio sencilla` — el mismo dibujo, pero en el sitio del plano (no un
  popup sobre una pantalla vacía), con la barra de arriba a la vista y fases sin «modelo» ni
  «cerramientos».
- **Sin plano todavía** («Traer la envolvente» de la completa): [ArranqueSencillo](implementation/frontend/src/features/cee-envolvente/components/sencilla/ArranqueSencillo.jsx),
  «Todavía no hay plano de esta casa» · «Preparar el plano»; sin referencia catastral, qué hacer.
- **Fallos**: [logic/errorEnPalabras.js](implementation/frontend/src/features/cee-envolvente/logic/errorEnPalabras.js)
  traduce los textos de `pedirEnvolvente.js` (escritos para el equipo: «motor», «contenedor
  cee-engine», «pasarela») a sin conexión · el Catastro no contesta · sesión caducada · fallo nuestro,
  con qué hacer. El texto de origen solo lo ve el equipo («Detalle»). Lo mismo en la franja de fallo
  sobre el plano.
- Sin plano, la barra de arriba no ofrece «Actualizar certificado» ni «Avisos» (`conPlano`).
- **Título de la pestaña**: «{dirección corta} · Certificado» (`tituloPestana`: «Cl Mayor 12 ·
  Certificado»); la completa sigue con «Envolvente · {nº}».

### Lo medido en la auditoría (30/11/2026, capturas a 1440×900 y 1366×768)

- 26RES060_188 (dos plantas), nada más abrir: **68 controles pulsables** (5 cabecera, 9 pestañas,
  5 píldoras, 4 del aviso de cuerpos, 9 barra «Ver», 6 por planta, 17 fichas de pared…).
- 2026EXT_1 a 1366×768 (lo que ve un certificador): el plano empezaba en el píxel **463 de 768**.
- La pantalla abría con «Quedan 29 por revisar · 17 paredes sin mirar» sobre un CEE ya generado.
- Paredes con nombre en clave (FBN2, PVBSO1, F1O2) y el asistente poniendo ejemplos con ellas.
- Ocho modos de dibujo excluyentes; cinco caminos para poner una ventana.
- Asistente en un botón de esquina que, abierto, tapaba la ficha de la pared.
- 3D en SVG: paños translúcidos, plantas separadas, sin cubierta ni grosor.
- 15 tamaños de letra (349 usos de 11 px o menos), mayúsculas con tracking, emojis + glifos + SVG.

En la vista sencilla, a 1366×768: el plano empieza en el píxel 56, ningún texto por debajo de 12 px,
ningún glifo ni emoji visible, ningún botón sin nombre y ningún botón que pise a otro (auditoría de
`captura.js` en las dos obras de prueba).

### Las reglas

**REGLA — son DOS vistas de la MISMA ventana, no dos pantallas.** `EnvolventeView` sigue siendo el
ÚNICO dueño del estado (plano, ajustes, deshacer, guardado, asistente, generar). La sencilla es otro
pintado ([views/EnvolventeSencilla.jsx](implementation/frontend/src/features/cee-envolvente/views/EnvolventeSencilla.jsx)
y `components/sencilla/`) que recibe los MISMOS trozos que la completa (`propsDePlano(p)`, bandas,
paneles de `PanelesFicha.jsx`, el contenido de «Generar .cex»). Si necesita una acción, llama a la
misma función que el botón de la completa. Lo que viaja a la barra de la ventana (`barra.sencilla`:
estado del certificado, avisos, abrir «Actualizar») va memorizado por `onPestanas` (48.h).

**REGLA — qué vista se ve lo dice `logic/vistaEnvolvente.js`, en un solo sitio** (`useVistaSencilla`,
que se re-evalúa sola si la ventana cruza los 1024 px; `useTamanoSencilla` dice además `movil` / `tableta` / `escritorio` cruzando los 768 y los 1024).

**REGLA — el PLANO manda en la pantalla.** Sin scroll de página: barra superior de una línea (56 px)
· carril de secciones a la izquierda (56 px) · lienzo · panel derecho (340 px, con scroll propio) ·
barra del asistente al pie del lienzo.

**REGLA — UNA planta cada vez y los mandos FLOTAN sobre el lienzo** ([MandosLienzo.jsx](implementation/frontend/src/features/cee-envolvente/components/sencilla/MandosLienzo.jsx)):
- arriba a la izquierda, la paleta HORIZONTAL **Seleccionar · Ventana · Puerta · Pared · Zona · Más**,
  con icono y texto (por debajo de 1280 px, solo icono con su `title`); «Más» abre cubierta y
  lucernarios, delimitar adosado, equipos, croquis desde el móvil y pizarra. La herramienta activa
  dice en una línea qué se hace con ella, y la pista se va tras la primera selección;
- abajo a la izquierda, las plantas como fichas; arriba a la derecha, **Plano | 3D** y el menú de
  capas (fondo, nombres, entorno, Google); abajo a la derecha, zoom y encuadrar, y la brújula.
- «Ventana» y «Puerta» son herramientas: un clic en una pared pone el hueco (`ponHuecoEnPared`).

**REGLA — al elegir una pared, lo frecuente va JUNTO a ella y el detalle a la derecha.** Sobre la
pared sale una ficha flotante «+ Ventana · + Puerta», hacia DENTRO del edificio para no tapar sus
tiradores ni su cota. El panel derecho (`FichaParedSencilla`): nombre y medidas · «Da a» (Calle /
Vecino / Local) · sus ventanas y puertas (`TarjetaHuecoSencilla`: medidas con `CampoDecimal`,
carpintería en palabras, «Dar por buena», foto, duplicar, pasar a otra pared, quitar, «Se cambia en la
reforma») · fotos · y plegado en «Más opciones» lo de siempre. Sin nada elegido, el RESUMEN del
edificio: superficies, paredes y huecos por planta, y «Por comprobar».

**REGLA — nombres de PERSONA en pantalla, el código al `.cex`.** [logic/nombresHumanos.js](implementation/frontend/src/features/cee-envolvente/logic/nombresHumanos.js)
(puro): «Fachada norte», «Fachada norte 2», «Medianera este», «Ventana 3» (= V3), «Puerta 1» (= P1);
el nombre escrito por una persona, tal cual. El código no cambia —es el que va al `.cex` y enlaza los
puentes— y se ve en pequeño junto al nombre. Lo que dice el ASISTENTE también se pinta con nombres
(`textoConNombres`: «La FBE1 tiene…» → «La fachada este tiene…», «el V3» → «la ventana 3»), pero lo
que viaja a Claude y la emergente de la completa siguen con códigos. Ver
[el-asistente-de-la-envolvente.md](docs/conocimiento/envolvente-ce3x/el-asistente-de-la-envolvente.md).

**REGLA — solo se señala lo DUDOSO.** «N por comprobar» = las medidas estimadas (`pendientesDe`) más
lo que IMPIDE generar (`faltaParaGenerar().bloquea`). Las «paredes sin mirar» no cuentan en esta
vista: el certificado ya está hecho. Se recorren con «Siguiente» y cada una se da por buena de un clic;
un texto que no cabe en la lista se lee entero al pasar el ratón.

**REGLA — cuatro secciones, no seis pestañas.** Edificio · Equipos (Instalaciones) · Mejoras
(Medidas de mejora y Análisis económico) · Datos (Administrativos + Generales). Dentro, los MISMOS
paneles de `PanelesFicha.jsx`; el carril pone un punto ámbar donde falta algo (`construirPestanas`).
Esto sustituye, solo en la sencilla, a «la pantalla se parece a CE3X».

**REGLA — un solo botón principal: «Actualizar certificado».** Es el generar de siempre
(`pedirGenerar`, con sus preguntas, su popup y su sello) en un diálogo propio
([DialogoActualizar.jsx](implementation/frontend/src/features/cee-envolvente/components/sencilla/DialogoActualizar.jsx)).
A su izquierda, el estado en palabras ([BarraSuperior.jsx](implementation/frontend/src/features/cee-envolvente/components/sencilla/BarraSuperior.jsx)):
**«Certificado al día»** (verde tranquilo, en píldora), **«Cambios sin aplicar»** (sello DESFASADO, en
el color de la marca) y **«Sin certificado todavía»** (gris); deshacer y rehacer; «N por comprobar» y
«Avisos (N)», que reúne la banda de CE3X, los cuerpos de Catastro, los huecos sin pared y lo de volver
a medir — nada ocupa sitio fijo sobre el plano.

**REGLA — el ASISTENTE es una barra fija al pie del lienzo, y es el MISMO asistente.** Todo su estado
vive en `logic/useAsistenteEnvolvente.js`; la emergente de la completa y
[BarraAsistente.jsx](implementation/frontend/src/features/cee-envolvente/components/sencilla/BarraAsistente.jsx)
solo pintan. Caja, micrófono y enviar siempre a la vista; la conversación se despliega hacia ARRIBA
en una hoja de 600 px como mucho, pegada a la IZQUIERDA, para que el plano siga a la vista a su
derecha; se pliega con un clic o Esc. Vacía, enseña ejemplos con nombres de persona. Cada paso va en
UNA línea con su nombre y coma decimal («Ventana 6 nueva en Fachada este: 1,30 × 1,30 m») y los
códigos en pequeño al final. Al certificador externo no le sale nada interno: «déjalo listo para
firmar» y el visto bueno son solo del equipo (`puedeListo`, `puedeDar`).

**REGLA — lo que cambia el asistente se VE, y se apaga solo.** Las paredes y huecos tocados llevan
12 s un halo FINO del color de la marca (pared) y un trazo sobre el tramo de cada hueco, que aparece
y se desvanece (`.halo-cambio` en `index.css`; quieto con «reducir movimiento»). En el 3D la pared
se tiñe del mismo color mientras dura. Si es de otra planta, la vista va a ella.

**REGLA — en la sencilla los iconos son SOLO de `lucide-react`; la completa no cambia.** Las piezas
compartidas (`PanelesFicha`, las bandas, `VentanasViviendaModal`) ponen `<Glifo g="⚠" />` o
envuelven un texto que empieza por glifo en `<ConGlifo>` ([components/Glifo.jsx](implementation/frontend/src/features/cee-envolvente/components/Glifo.jsx)):
en la completa sale el glifo de siempre y en la sencilla el icono. Qué vista es lo dice el contexto
`VistaSencilla`, que `EnvolventeView` monta alrededor de la sencilla (atraviesa los portales). Un
glifo nuevo en una pieza compartida se añade a `ICONO_DE`.

**REGLA — una etiqueta de zona que NO CABE en su zona se esconde y sale al pasar el ratón** (solo en
la sencilla). Medido en 26RES060_188: «Porche · 5,6 m²» pisaba la cota «3,50 m». `colocarRotulosPlano`
en modo `frases` la marca `escondido` si ninguna posición cabe dentro del polígono, y `PlanoPlanta` la
pinta transparente hasta `:hover` (`.zona-al-pasar`, con su `<title>`). En la completa, igual que
antes.

**REGLA — el 3D es three.js, en su propio trozo del build, y se baja solo al abrirlo.**
[components/Edificio3D.jsx](implementation/frontend/src/features/cee-envolvente/components/Edificio3D.jsx),
con `lazyWithReload` + `Suspense` (trozo `Edificio3D-*.js`). Muros con grosor y huecos abiertos,
vidrio y marco, forjados, plantas apiladas (o separadas), cubierta PLANA que se puede ocultar, zonas
no vivienda como volumen tenue, suelo con la ortofoto, aristas al estilo SketchUp. Lee los mismos
datos que el 3D en SVG (`construirCaras`, `alturaHueco`; la escena en
[logic/escena3d.js](implementation/frontend/src/features/cee-envolvente/logic/escena3d.js)): es
cosmético, nada suyo va al `.cex`. Pulsar una pared la ELIGE. Las paredes apartadas (`fuera`) no se
pintan. Ningún otro fichero importa `three`.

**REGLA — un sistema visual para la sencilla** ([components/sencilla/estilo.js](implementation/frontend/src/features/cee-envolvente/components/sencilla/estilo.js),
`CSS_SENCILLA` bajo `.env-sencilla`): cuatro tamaños de letra (12 · 13 · 15 · 18 px; nada por debajo
de 12), frases con mayúscula inicial y sin MAYÚSCULAS con tracking, controles de 32–36 px, el color
de cada tipo de pared igual en plano, fichas y leyenda, temas claro y oscuro con los tokens de
`index.css`. Lo que reescribe `CSS_SENCILLA` de los paneles compartidos solo vale dentro de
`.env-sencilla` (p. ej. la columna de etiquetas de Equipos a 9rem y el «deshacer» que baja de línea
en vez de pisar la etiqueta de al lado).

### Lo que NO cambia

El motor, lo guardado (`cee.envolvente`), el `.cex`, el sello, los guardianes de las rutas, el
deshacer (48.h), los atajos de teclado (185), cómo valida el asistente (180) y la vista completa.

### Los TEJADOS del 3D (2026-11-30, segunda tanda)

El 3D pinta tejados INCLINADOS de teja por defecto, con un mando «Tejado: Inclinado / Plano» dentro del
propio 3D (abajo a la izquierda, recordado en el navegador; «Plano» es exactamente lo de antes). **Es
COSMÉTICO**: no va al `.cex` ni a nada guardado. La forma la decide
[tejado3d.js](implementation/frontend/src/features/cee-envolvente/logic/tejado3d.js), puro y sin three:

- Lleva tejado la planta de arriba de cada huella y lo que una planta deja al descubierto de la de abajo.
- **REGLA — por defecto a CUATRO AGUAS** (30 %, alero 0,30 m), y **el agua nunca vierte al VECINO**: un
  lado contra MEDIANERA (o partición `EDIFICIO_COLINDANTE`) se cierra en hastial — dos medianeras
  opuestas, a dos aguas; tres, a un agua; las cuatro, plano con peto.
- Contra la pared de la planta de arriba, lo más alto se pega a ella sin pasar de la ventana más baja
  menos 0,15 m; con una puerta o balconera que sale a esa cubierta, es TERRAZA: plano con peto.
- **REGLA — antes PLANO que ROTO**: con patio, con una cumbrera de más de 3,2 m, con una pendiente posible
  de menos del 8 % o si el tejado calculado no pasa su comprobación interna (cubrir la huella justa, nada
  por debajo del arranque), cae a plano con peto. Por debajo de 1,5 m² no lleva tejado.
- «Quitar cubierta» quita también los tejados; «separar plantas», la selección y el encuadre (el tejado
  entra en la esfera) siguen igual, y los lucernarios se inclinan con su faldón.

### Lo que NO hace todavía

- **El tejado no sale de los datos de la cubierta**: lo deduce de la huella. No usa `faldonesCubierta`
  (regla 131: necesita los `cuerpos` de Catastro, que el 3D no recibe) ni el desván de la regla 66, y un
  edificio con patio sale plano.
- El gesto con el DEDO (mover el plano con uno, pellizcar con dos, tocar una pared) está en el código y en la emulación táctil de las capturas, pero no se ha probado en un móvil de verdad.
- En el móvil, los atajos de teclado (185) solo van con la hoja de la pared abierta, y el estado del certificado («Cambios sin aplicar») no se ve en la barra (solo el botón de actualizar).
- El tinte del 3D no se desvanece como el halo del plano: está los 12 s y se quita de golpe.
- Las capturas de comprobación se hacen con la cuenta robot, que es del EQUIPO: en «Actualizar» ve
  «Visto bueno: listo para firmar». Que el certificador no lo ve está en el código (`puedeDar` =
  `esStaff`), no en una captura: emular un certificador choca con el control de acceso de la app de
  certificadores.
- Para el equipo interno no es la de por defecto: la abre con el conmutador (y se le recuerda) o con
  `?vista=nueva`.
- Las secciones del carril (Equipos, Mejoras, Datos) se pueden pulsar sin plano y siguen enseñando
  «Preparar el plano».

Tras tocarlo: `npm run build` en `implementation/frontend` (pasa `check-hooks`; `three` tiene que
seguir en su trozo `Edificio3D-*.js`), y desde `implementation/backend`:
`node scripts/test_vista_envolvente.mjs`, `test_nombres_humanos.mjs`, `test_nombres_en_frases.mjs`, `test_escena3d.mjs`, `test_tejado3d.mjs`,
`test_rotulos_plano.mjs`, `test_asistente_envolvente.mjs`, `test_arreglar_generar.mjs`, y las de la
regla 185 (`test_atajos_pared.mjs`, `test_falta_para_generar.mjs`, `test_cambios_al_medir.mjs`,
`test_describir_paso.mjs`, `test_deshacer.mjs`); después, `scratch/envolvente_ui/captura.js --auditar`
a 1366×768: una obra `?origen=ext` SIN parámetro (tiene que salir la sencilla y, en un navegador
limpio, la ayuda), una del CAE sin parámetro (la completa con «Vista sencilla») y con `?vista=nueva`
en oscuro; y a 900×700 (tiene que salir la completa).
