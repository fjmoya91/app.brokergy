import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { alturaHueco, areaPoligono, at, caja, centro, centroide, CAMARA_ISO, ESCALA_AXO, fmt,
         claveEncuadre, largo, LARGO_MINIMO_PARED, pegarAPared, proyector,
         ordenPulsacion, recorrido, reparto,
         simplificarTrazo, tamanosDeDibujo, TOPE_ALT }
    from '../logic/geometriaPlano';
import { TIPOS_PARED, nombreHueco } from '../logic/usePlanoEnvolvente';
import { cuerposDeLaPlanta } from '../logic/cuerposEnvolvente';
import { CubiertaControl } from './PanelCubierta';
import { RecorteControl } from './PanelRecorte';
import { ViviendaPlantaControl } from './PanelZonas';
import { COLOR_CROQUIS, ETIQUETA_USO_ZONA } from '../logic/zonasFuera';
import { ATRIBUCION_PNOA, enlacesMapas, leerFechaVuelo, lienzoALatLon, teselasOrtofoto,
         urlFechaVuelo } from '../logic/ortofoto';

//: La fecha del vuelo, por URL: con dos plantas en pantalla son dos planos que
//: preguntan lo mismo, y se pregunta una vez. Una respuesta fallida no se
//: guarda — la próxima vez que se encienda la capa se vuelve a intentar.
const FECHAS_VUELO = new Map();
function fechaVuelo(url) {
    if (!FECHAS_VUELO.has(url)) {
        const p = fetch(url).then(r => (r.ok ? r.json() : null)).then(leerFechaVuelo)
            .catch(() => null)
            .then((info) => { if (!info) FECHAS_VUELO.delete(url); return info; });
        FECHAS_VUELO.set(url, p);
    }
    return FECHAS_VUELO.get(url);
}
import { EtiquetaMancha } from './EtiquetaMancha';
import { PizarraControl, TrazoPizarra } from './PizarraControl';
import { MarcasEquipos } from './EquiposPlano';
import { CLASE_ETIQUETA } from './TiraPlano';
import { cajaDeMarca, marcasDelPlano } from '../logic/equiposPlano';
import { colorDeLapiz, paredMasCercana, tolerancias } from '../logic/pizarra';
import { DND_HUECO } from './PanelPared';
import { colocarRotulosPlano } from '../logic/rotulosPlano';
import { paredesResaltadas } from '../logic/cambiosAlMedir';

// ─────────────────────────────────────────────────────────────────────────────
// El plano del certificador. Cada pared se pulsa.
//
// Está dibujado como un PLANO DE OBRA y no como un esquema de líneas, porque
// quien lo mira lleva veinte años mirando planos de obra: muros con su grosor y
// su trama a 45°, huecos abiertos sobre el muro, cotas fuera y retícula de un
// metro. Lo que se gana no es estética — es que se lee de un vistazo por dónde
// se entra, qué pared tiene ventanas y cuál sigue sin mirar.
//
// LO QUE SE APRENDIÓ A BASE DE FALLAR, y que hay que respetar:
//
// 1. El SVG está EN METROS. Un `viewBox` de 21 × 20 son 21 × 20 METROS, así que
//    `strokeWidth: 6` dibuja muros de seis metros de grosor. Los trazos que
//    quieren un grosor de PANTALLA (contexto, retícula) llevan
//    `vectorEffect="non-scaling-stroke"`; los MUROS no lo llevan a propósito,
//    porque su grosor es una MEDIDA —0,34 m— y tiene que crecer con el zoom.
// 2. Las etiquetas SE PISAN cuando cuatro paredes se juntan en una esquina. Se
//    colocan evitando colisiones, la más larga primero, y la seleccionada y la
//    entrada se rotulan siempre aunque no quepan.
// 3. El sótano NO se dibuja: lo filtra `usePlanoEnvolvente`.
// 4. Los COLORES van por token de tema, nunca `rgba(255,255,255,…)`. Con el
//    blanco cableado, en tema claro las paredes sin tocar quedaban a 1,03:1 de
//    contraste: invisibles. Y no era un detalle estético — el plano parecía
//    tener tres paredes en vez de catorce.
// 5. El lienzo es del EDIFICIO (`plano.lienzo`), no de esta planta: las plantas
//    se comparan una con otra y tienen que estar a la misma escala.
// 6. Los `id` de los `<pattern>` llevan SUFIJO ÚNICO por instancia. Hay dos
//    planos en pantalla a la vez y en SVG los ids son globales: con el mismo
//    id, la segunda planta pinta con la trama de la primera.
//
// Aquí NO se mide nada: la geometría la trae el motor ya colocada, y lo que
// hace falta para pintarla (dónde cae un hueco, por qué lado sale la cota) es
// puro y vive en `logic/geometriaPlano.js`.
// ─────────────────────────────────────────────────────────────────────────────

//: El COLOR dice QUÉ ES la pared; el trazo, en qué estado está. Antes el color
//: decía el estado y el tipo no se veía — que es justo lo que el certificador
//: tiene que juzgar mirando el plano.
//:
//: La PARTICIÓN va en ROSA, y no es decoración: es el único tipo de cerramiento
//: que no se distingue mirando. Una fachada da a la calle y una medianera al
//: vecino —los dos se ven en el contexto—, pero una partición da a un local o a
//: un espacio no habitable, que es una DECISIÓN del certificador. Va en literal
//: y no en token porque el tema no tiene un rosa: se elige uno que contraste en
//: los dos modos (4,6:1 sobre el fondo claro, 5,1:1 sobre el oscuro) y que no se
//: confunda con el ámbar de «por confirmar» ni con el rojo de error.
export const COLOR_TIPO = {
    FACHADA: 'var(--success)',
    MEDIANERA: 'var(--info)',
    PARTICION_VERTICAL: '#e0559b',
};

//: Los HUECOS tienen su propio color, y la puerta va en MARRÓN.
//:
//: Iba en el naranja de la fachada, o sea del MISMO color que el muro sobre el
//: que se dibuja: en 2D se distinguía por el barrido de la hoja, pero en 3D es
//: un paño naranja sobre una pared naranja y no se ve. El marrón es además el
//: color con el que se lee una puerta sin tener que explicarlo. Contrastado a
//: mano en los dos temas (no es texto: el listón son 3:1).
//:
//: La ventana se queda en el azul, que es el del vidrio.
//: EXPORTADO: el visor de la foto pinta la marca de cada hueco con el MISMO
//: color con el que aparece en el plano. Dos lenguajes de color para lo mismo
//: obligarian a traducir mentalmente entre las dos pantallas.
export const COLOR_HUECO = { puerta: '#b5763a', ventana: 'var(--info)' };
const colorHueco = h => COLOR_HUECO[h?.tipo === 'puerta' ? 'puerta' : 'ventana'];

// ─────────────────────────────────────────────────────────────────────────────
// LOS TAMAÑOS DE LO QUE SE AGARRA van en PANTALLA, no en metros.
//
// Esto lo dijo una certificadora que ya había hecho tres expedientes con la
// app: «lo único que me entorpece a veces es dibujar muros nuevos pequeños,
// como que el puntero que sale en los extremos son gordos».
//
// La causa: el SVG está en METROS y los tiradores, las asas y el imán estaban
// fijos en metros. Un tirador de 0,30 m de radio son 0,60 m de diámetro, así
// que sobre un tabique de 0,80 m los dos extremos se tocan y tapan la pared
// entera — y hacer ZOOM no ayudaba, porque el tirador crecía con el dibujo.
//
// Ahora se miden en múltiplos de `tam`, que ya es un tamaño de pantalla (sale
// del encuadre, así que encoge en metros al ampliar). Resultado: al hacer zoom
// para dibujar fino, el tirador se queda del mismo tamaño en la pantalla y el
// muro crece — que es lo que hace cualquier programa de dibujo.
//
// Lo que NO cambia: el grosor del muro y el de los huecos siguen en metros,
// porque son MEDIDAS del edificio (regla 1 de la cabecera).
// ─────────────────────────────────────────────────────────────────────────────

//: El TIRADOR de una pared solo sale en la SELECCIONADA: si cualquier pared se
//: pudiera arrastrar sin más, mover el plano con el puntero encima de una la
//: movería sin querer — y eso cambia una superficie que va al certificado.
//:
//: Cuánto miden el tirador, el asa de un hueco y el imán lo decide
//: `tamanosDeDibujo` (en `geometriaPlano.js`, que es puro y se puede probar
//: desde Node). Aquí solo se usan.

//: Lo que se dibuja mientras se traza una pared nueva: el punto de cada
//: extremo y el grosor de la línea de puntos.
const TRAZO = { punto: 0.42, linea: 0.42, guion: 0.95 };


//: Una pared sin tocar es lo que MÁS hay al abrir, y tiene que verse: es el
//: trabajo pendiente. Va al color del texto secundario, que el tema ya resuelve
//: en los dos modos.
const GRIS = 'var(--text-secondary)';
const APAGADO = 'var(--text-muted)';

//: El PAPEL. Es el mismo color con el que se rellena el hueco, y por eso el
//: hueco «abre» el muro en vez de pintarse encima: en un plano de obra, una
//: ventana es el muro interrumpido.
const PAPEL = 'rgb(var(--bkg-deep))';

//: El grosor del muro, en METROS. Dos medidas y no una: en un plano de obra el
//: grosor es lo que distingue de un vistazo el cerramiento del tabique. Lo
//: decide el SUBTIPO —el hecho geométrico que trae Catastro— y no el tipo, que
//: el certificador puede reclasificar: una fachada que resulta dar a un local
//: sigue siendo el muro de cerramiento, y no adelgaza por haberla reclasificado.
const GROSOR = { perimetral: 0.34, interior: 0.24 };
const SUBTIPOS_INTERIORES = new Set(['PATIO', 'ESPACIO_NO_HABITABLE']);

//: Lo que asoma de color a cada lado de la trama: la orla que hace que el muro
//: se lea como doble línea y no como una mancha.
const ORLA = 0.10;

//: Altura de planta para la axonometría. La buena viene de la ficha
//: (`altura_libre_planta`); este respaldo es el MISMO que el del motor
//: (`Opciones.floor_height`), con el que se midieron las fachadas.
const ALTURA_POR_DEFECTO = 2.8;

//: Lo que se separan las plantas en el 3D. Es una vista DESPIEZADA a propósito:
//: pegadas una encima de otra, la planta baja queda tapada por la primera justo
//: donde están sus paredes.
const SEPARACION = 3.7;

//: Cuántos grados gira un píxel de arrastre. Medido a ojo sobre el edificio de
//: 26RES060_186: con estos, media pantalla da la vuelta entera al edificio y un
//: gesto corto lo mueve lo justo para ver la esquina de al lado.
const GIRO = { az: 0.45, alt: 0.30 };

//: El contexto se dibuja apagado a propósito: es para SITUAR, no para pulsar.
//: El relleno de los vecinos imita al visor de Catastro (masa sólida suave) y
//: la parcela va a trazos, como su linde.
const CONTEXTO = {
    vecinoRelleno: 'color-mix(in srgb, var(--text-secondary) 22%, transparent)',
    vecinoBorde: 'color-mix(in srgb, var(--text-secondary) 55%, transparent)',
    lindeVecina: 'color-mix(in srgb, var(--text-secondary) 32%, transparent)',
    parcela: 'color-mix(in srgb, var(--text-secondary) 60%, transparent)',
    casa: 'color-mix(in srgb, var(--text-secondary) 10%, transparent)',
};

const ZOOM = { paso: 1.14, boton: 1.25, min: 0.18, max: 2.4 };

//: El color de cada trama: el MISMO que el del borde. La orla de 0,05 m que
//: queda a cada lado es lo único que los separa, y es lo que hace que el muro se
//: lea como un muro y no como una raya gorda.
const COLOR_TRAMA = {
    fachada: COLOR_TIPO.FACHADA,
    medianera: COLOR_TIPO.MEDIANERA,
    particion: COLOR_TIPO.PARTICION_VERTICAL,
    gris: GRIS,
    fuera: APAGADO,
};

const etiquetaTipo = (id) => (TIPOS_PARED.find(t => t.id === id) || {}).etiqueta || '—';

//: El mismo color, pero en CLASE de Tailwind, para el TEXTO del globo. Un
//: `style={{color:'#FFA000'}}` no lo toca el tema, y en claro ese naranja sobre
//: blanco se queda en 2,1:1 — ilegible a 10 px. Las clases sí las remapea
//: `index.css` (`text-brand` → #B45309, `text-sky-*` → #0284C7…).
const CLASE_TIPO = {
    FACHADA: 'text-brand',
    MEDIANERA: 'text-sky-400',
    PARTICION_VERTICAL: 'text-pink-400',
};

export function PlanoPlanta({ planta, plano, capas: capasPedidas, entorno, onEntorno,
                              modo = '2d', altura,
                              //: Los mandos que valen para TODO el plano —Equipos,
                              //: el fondo (Catastro/Satélite) y Google— van en la
                              //: barra «Ver», UNA vez (`MandosComunes`): repetidos
                              //: en cada tarjeta eran ~10 botones de más en «Las
                              //: dos» (2026-10-29). Aquí quedan los del gesto
                              //: sobre ESTE plano: pizarra, pared nueva y zoom.
                              mandosFuera = false,
                              //: La CUBIERTA de esta planta que se reforma (entera o
                              //: por polígono), el modo de DIBUJARLA y a quién se le
                              //: entrega el polígono cerrado (o `null` al cancelar).
                              //: El mando vive AQUÍ, bajo la barra de este plano: la
                              //: cubierta se marca dibujándola encima, así que el
                              //: control tiene que estar donde se dibuja.
                              cubierta = null, dibujarCubierta = false, onCubierta = null,
                              onCubiertaModo = null, onCubiertaEntera = null,
                              onCubiertaQuitar = null,
                              //: La carpintería de la vivienda: la heredan los
                              //: LUCERNARIOS de esta cubierta que no digan otra.
                              carpinteriaDefecto = null,
                              //: El CONTORNO DE LA VIVIENDA (en coordenadas de
                              //: este lienzo) cuando la parcela es una comunidad
                              //: de adosados, y el modo de dibujarlo. Usa el MISMO
                              //: gesto que la cubierta: pulsar vértice a vértice.
                              //: `onRecorteModo` solo llega al plano en el que se
                              //: ofrece (la planta baja).
                              recorte = null, dibujarRecorte = false, onRecorte = null,
                              onRecorteModo = null, onRecorteQuitar = null,
                              recorteSugerido = false, midiendo = false,
                              //: Delimitarlo con el DEDO en el móvil, y el contorno
                              //: que se está dibujando allí (en este lienzo), que
                              //: se ve aquí según se dibuja.
                              onRecorteMovil = null, contornoMovil = null,
                              //: Lo que NO es vivienda dentro de ESTA planta (el
                              //: garaje de la baja con la vivienda encima), ya en
                              //: este lienzo, y el modo de dibujar otra zona. El
                              //: gesto es el mismo que el de la cubierta.
                              zonas = [], dibujarZona = false, usoZona = 'GARAJE',
                              onUsoZona = null, onZona = null, onZonaModo = null,
                              onZonaQuitar = null,
                              //: El CROQUIS a mano alzada (ver `gis/croquis.py` en
                              //: el motor): las manchas ya pintadas en esta planta
                              //: —en este lienzo—, el uso con el que se pinta y qué
                              //: hacer con cada trazo, con el ajuste y el borrado.
                              croquis = [], dibujarCroquis = false, usoCroquis = 'GARAJE',
                              onUsoCroquis = null, onCroquisTrazo = null, onCroquisModo = null,
                              onCroquisAjustar = null, onCroquisDeshacer = null,
                              onCroquisBorrar = null, catastroPlanta = [],
                              //: El croquis pintado DESDE EL MÓVIL: si hay una
                              //: sesión abierta en esta planta, lo que llega se
                              //: ve aquí —también el trazo que va a medias—.
                              croquisMovil = null, abriendoMovil = false, onCroquisMovil = null,
                              onCroquisMovilQr = null, onCroquisMovilCerrar = null,
                              //: La PROPUESTA de croquis del motor para esta planta
                              //: (dónde está, probablemente, el garaje, el porche…),
                              //: cómo verla, y por qué se propuso lo que se ve.
                              propuestaCroquis = null, onVerPropuesta = null, notasPropuesta = null,
                              catastro, quiereCatastro, onCatastro,
                              trayendoCatastro, falloCatastro,
                              //: La VISTA AÉREA (ortofoto del PNOA) debajo del
                              //: plano, en 2D y bajo el edificio en 3D. `georef`
                              //: es el de la geometría: dice dónde cae el lienzo
                              //: en el mundo, y con él se colocan las teselas.
                              georef = null, satelite = false, onSatelite = null,
                              // Los CUERPOS del edificio (la casa, el garaje
                              // adosado, el porche) y qué pasa al pulsar uno.
                              cuerpos = [], onCuerpo = null,
                              //: La PIZARRA: «✓ Así es como está» (lo abre la
                              //: vista, que es quien guarda la revisión).
                              onAsiEsComoEsta = null,
                              //: Varias plantas lado a lado: la tarjeta comparte
                              //: sus tres filas con la de al lado (`subgrid`)
                              //: para que los planos empiecen a la misma altura.
                              alinear = false,
                              //: Los EQUIPOS de esta planta (en este lienzo), el
                              //: que se tiene «en la mano» para colocarlo (es un
                              //: MODO: un toque lo pone, arrastrar mueve el plano)
                              //: y a quién se le entrega el punto. El modo es de
                              //: la PANTALLA —vale para todas las plantas y la
                              //: cubierta—, así que su tira la pinta la vista.
                              equipos = [], equipoEnMano = null, onEquipoEnMano = null,
                              onPonerEquipo = null,
                              //: La VISTA SENCILLA (`views/EnvolventeSencilla.jsx`): el
                              //: lienzo llena su caja y los mandos van FUERA, flotando
                              //: (sin barra, sin tiras salvo con un modo encendido).
                              //: `mandos` es un ref que este plano rellena con
                              //: zoom/encuadre/modos, y `onEstadoMandos` le cuenta qué
                              //: modo propio tiene encendido. `huecoEnMano`
                              //: ('ventana'|'puerta'): un clic en una pared pone el
                              //: hueco (el MISMO `sueltaHueco` que el arrastre).
                              //: `verNombres` en falso rotula solo la elegida y la que
                              //: está bajo el ratón; `nombreRotulo`, el nombre que se
                              //: lee; `sinPendientes`, las «sin mirar» en su color;
                              //: `fichaSel(m)`, la ficha flotante junto a la elegida.
                              sencilla = false, mandos = null, onEstadoMandos = null,
                              huecoEnMano = null, verNombres = true, nombreRotulo = null,
                              sinPendientes = false, fichaSel = null,
                              resaltar = null }) {
    const { muros, entrada, sel, elegir, esCandidata, esMedianera, mueveHueco,
            muevePared, dibujaPared, estadoDe, nombreDe, tipoDe } = plano;


    // Los ids de los `<pattern>` tienen que ser únicos: con dos plantas en
    // pantalla, el navegador resuelve `url(#hatch-fachada)` al primero que
    // encuentre y la segunda sale pintada con la trama de la primera.
    const uid = useId().replace(/[^a-zA-Z0-9]/g, '');
    //: El cuerpo que tiene el ratón encima. Es estado de PANTALLA y por eso vive
    //: aquí: no se guarda ni viaja a ninguna parte.
    const [cuerpoSobre, setCuerpoSobre] = useState(null);
    const es3d = modo === '3d';
    //: Dibujando un POLÍGONO —la cubierta que se reforma o el contorno de la
    //: vivienda—: el gesto es el mismo, lo que cambia es a quién se entrega.
    const dibujarPoligono = dibujarCubierta || dibujarRecorte || dibujarZona;
    const entregarPoligono = dibujarZona ? onZona : dibujarRecorte ? onRecorte : onCubierta;
    const svgRef = useRef(null);
    const cajaRef = useRef(null);

    //: Lo que va a SALIR como partición en el `.cex`, que es lo que hay que
    //: distinguir. Son dos caminos y acaban en lo mismo: una pared reclasificada
    //: a «da a un local», y una MEDIANERA marcada como partición (la que da a un
    //: espacio no habitable del vecino). Pintar solo la primera dejaría la mitad
    //: de las particiones con el color de otra cosa.
    const tipoEfectivo = m => (esMedianera(m) && m.como_particion
        ? 'PARTICION_VERTICAL' : tipoDe(m));

    const colorDe = (m) => {
        const estado = estadoDe(m);
        if (estado === 'fuera') return APAGADO;
        if (estado === 'falta' && !sinPendientes) return GRIS;
        return COLOR_TIPO[tipoEfectivo(m)] || GRIS;
    };
    const tramaDe = (m) => {
        const estado = estadoDe(m);
        if (estado === 'fuera') return 'fuera';
        if (estado === 'falta' && !sinPendientes) return 'gris';
        return { FACHADA: 'fachada', MEDIANERA: 'medianera',
                 PARTICION_VERTICAL: 'particion' }[tipoEfectivo(m)] || 'gris';
    };
    const grosorDe = m => (SUBTIPOS_INTERIORES.has(m.subtipo)
        ? GROSOR.interior : GROSOR.perimetral);
    const esInterior = m => SUBTIPOS_INTERIORES.has(m.subtipo);

    // QUÉ plantas entran en la axonometría lo decide quien llama, con el mismo
    // selector que parte el 2D: lo normal es el edificio entero —es lo que se
    // viene a ver, contra qué da cada pared y de qué planta es— pero con tres
    // forjados encima el de abajo se lee mal, y entonces hace falta poder
    // quedarse con uno. Sin que se lo digan, el edificio entero.
    const capas = es3d ? (capasPedidas?.length ? capasPedidas : (plano.plantas || []))
                       : [planta];
    // El estado del trabajo vive en `muros` (los huecos, lo reclasificado) y la
    // geometría en la planta: se juntan aquí, y manda siempre el `svg` del motor.
    const murosDe = p => (p?.muros || [])
        .map(b => ({ ...(muros[b.id] || b), svg: b.svg }))
        .filter(m => (m.svg || []).length >= 2);

    const { ancho, alto } = plano.lienzo || {};
    const alturaPlanta = Number(altura) > 0 ? Number(altura) : ALTURA_POR_DEFECTO;

    //: Desde dónde se mira el edificio en 3D. Arranca en la isométrica de
    //: siempre, así que la vista de partida no se ha movido ni un píxel.
    const [camara, setCamara] = useState(CAMARA_ISO);

    // El edificio como un BULTO: su centro y su radio. De él salen las dos
    // cosas que hacen que girar no sea un salto —el punto sobre el que gira y
    // el encuadre que lo contiene mire por donde se mire— y por eso se calcula
    // una vez y NO depende de la cámara.
    const modelo3d = useMemo(() => {
        const pts = [];
        // Las capas que SE DIBUJAN, no las del edificio: con una sola planta a
        // la vista, el centro y el radio del edificio entero la dejarían
        // descentrada y en un encuadre que le queda grande.
        (es3d ? capas : []).forEach((p, i) => {
            const z = i * (alturaPlanta + SEPARACION);
            murosDe(p).forEach(m => (m.svg || []).forEach(([x, y]) => {
                pts.push([x, y, z]); pts.push([x, y, z + alturaPlanta]);
            }));
        });
        if (!pts.length) return { pivote: [0, 0, 0], radio: 1 };
        const medio = k => {
            const v = pts.map(q => q[k]);
            return (Math.min(...v) + Math.max(...v)) / 2;
        };
        const pivote = [medio(0), medio(1), medio(2)];
        const radio = Math.max(1, ...pts.map(
            q => Math.hypot(q[0] - pivote[0], q[1] - pivote[1], q[2] - pivote[2])));
        return { pivote, radio };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [es3d, capasPedidas, plano.plantas, muros, alturaPlanta]);

    // La proyección de ESTE fotograma. En 2D no se usa para nada: la planta
    // viene del motor ya colocada sobre el lienzo.
    const proy = useMemo(
        () => proyector({ ...camara, pivote: modelo3d.pivote }),
        [camara, modelo3d]);

    // Dos encuadres sobre las MISMAS coordenadas: el de trabajo (la casa
    // grande, para pulsar paredes) y el del entorno (la manzana, para ver qué
    // hay al otro lado). Cambiar de uno a otro es cambiar el `viewBox`. En 3D
    // hay un tercero, que sale del bulto del edificio.
    const base = useMemo(() => {
        if (es3d) {
            // Una ESFERA y no la caja ajustada de lo proyectado: esa caja
            // cambia con cada grado de giro, así que el encuadre se
            // recalcularía en cada fotograma y tiraría por tierra el zoom del
            // usuario a mitad de arrastre. Con el radio sobra sitio siempre, y
            // el edificio se queda centrado porque la proyección gira sobre él.
            const r = modelo3d.radio * ESCALA_AXO * 1.06;
            return { x: -r, y: -r, ancho: r * 2, alto: r * 2 };
        }
        if (entorno && plano.entorno) {
            const e = plano.entorno;
            return { x: e.x, y: e.y, ancho: e.ancho, alto: e.alto };
        }
        return { x: 0, y: 0, ancho, alto };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [es3d, entorno, plano.entorno, modelo3d, planta, ancho, alto]);

    // El zoom es del USUARIO y el encuadre es del MOTOR: se guardan aparte, y
    // así «Encuadrar» es soltar el suyo sin recalcular nada.
    const [vb, setVb] = useState(null);

    // ⚠️ EL ZOOM SE PERDÍA AL DIBUJAR: el reinicio colgaba de la IDENTIDAD de
    // `base`, que se recalcula con cada cambio de `muros` o de `planta`. Ahora
    // cuelga de sus NÚMEROS — ver `claveEncuadre`, donde está contado entero.
    const claveBase = claveEncuadre(es3d, entorno, base);
    useEffect(() => { setVb(null); }, [claveBase]);
    const vista = vb || base;

    // La letra del plano y los tamaños de lo que se agarra, todos derivados
    // del ENCUADRE: así son constantes en pantalla y ampliar da precisión de
    // verdad. Va aquí arriba porque `pegar` necesita el radio del imán.
    const { tam, tirador, asa, iman, pulsacion } = tamanosDeDibujo(vista);

    // ── zoom y paneo ─────────────────────────────────────────────────────────
    // De coordenadas de PANTALLA a coordenadas del dibujo. Hay que deshacer el
    // `preserveAspectRatio` por defecto (xMidYMid meet): el SVG escala por el
    // lado que peor encaja y centra el resto, así que sin esto el zoom se va
    // hacia un lado en cuanto la caja no tiene la proporción del hueco.
    const aDibujo = (clientX, clientY, v = vista) => {
        const r = svgRef.current?.getBoundingClientRect();
        if (!r || !r.width || !r.height) return { x: 0, y: 0 };
        const s = Math.max(v.ancho / r.width, v.alto / r.height);
        return {
            x: v.x + v.ancho / 2 + (clientX - r.left - r.width / 2) * s,
            y: v.y + v.alto / 2 + (clientY - r.top - r.height / 2) * s,
        };
    };

    const escalar = (f, cx, cy) => {
        const v = vista;
        const w = Math.min(base.ancho * ZOOM.max,
                           Math.max(base.ancho * ZOOM.min, v.ancho * f));
        const h = v.alto * w / v.ancho;
        const px = cx === undefined ? v.x + v.ancho / 2 : cx;
        const py = cy === undefined ? v.y + v.alto / 2 : cy;
        const nuevo = { x: px - (px - v.x) * w / v.ancho,
                        y: py - (py - v.y) * h / v.alto, ancho: w, alto: h };
        setVb(nuevo);
        return nuevo;
    };

    // La rueda se engancha A MANO y no con `onWheel`: React registra ese
    // listener como PASIVO, y con él `preventDefault()` no hace nada — al hacer
    // zoom sobre el plano se scrollearía la página entera. Sin lista de
    // dependencias a propósito: el handler lee el encuadre de este render.
    useEffect(() => {
        const el = svgRef.current;
        if (!el) return undefined;
        const rueda = (e) => {
            e.preventDefault();
            const p = aDibujo(e.clientX, e.clientY);
            const nuevo = escalar(e.deltaY < 0 ? 1 / ZOOM.paso : ZOOM.paso, p.x, p.y);
            // Si se está arrastrando algo (un trazo, un tirador, un hueco), el
            // gesto lleva GUARDADO el encuadre con el que empezó: es lo que
            // convierte píxeles en metros. Al hacer zoom a media faena ese
            // encuadre se queda viejo y la conversión empieza a mentir, así
            // que el trazo se iba a otro sitio. Se vuelve a anclar aquí.
            const d = arrastre.current;
            if (d && nuevo) d.vb = nuevo;
        };
        el.addEventListener('wheel', rueda, { passive: false });
        return () => el.removeEventListener('wheel', rueda);
    });

    // Qué pared tiene el FOCO del teclado. Hace falta guardarlo porque el
    // `outline` del navegador aquí NO se puede usar: sobre un elemento de un SVG
    // escalado, Chrome lo dibuja en unidades de USUARIO, y como aquí la unidad
    // es el METRO, la regla global de la app (`outline: auto 5px`) sale como una
    // mancha naranja de CINCO METROS encima del plano. Se apaga y se marca el
    // foco con el mismo halo que la selección, que sí está en metros a propósito.
    const [foco, setFoco] = useState(null);
    //: La barra espaciadora, para mover el plano sin salir del modo de dibujo.
    //: Va por `ref` y no por estado: se consulta dentro del `pointerdown` y no
    //: tiene que repintar nada. `pulsada` sí es estado, solo para el cursor y
    //: para decirlo en la pista de abajo.
    const espacio = useRef(false);
    const [espacioPulsado, setEspacioPulsado] = useState(false);
    //: Dibujando una pared nueva. Es un MODO y no un gesto suelto a propósito:
    //: arrastrar sobre el plano ya significa moverlo, y no puede significar dos
    //: cosas según dónde se empiece.
    const [dibujando, setDibujando] = useState(false);
    const [trazo, setTrazo] = useState(null);
    //: El último trazo se quedó en nada (demasiado corto). Se dice en la barra
    //: en vez de dejar que desaparezca sin más.
    const [corto, setCorto] = useState(false);

    //: La PIZARRA: qué lápiz se tiene en la mano (`null` = apagada). Es un MODO,
    //: como dibujar una pared: con un lápiz en la mano, arrastrar DIBUJA; para
    //: mover el plano está «Mover» en la misma paleta, dos dedos en la tablet y
    //: la barra espaciadora con el ratón.
    const [lapizPizarra, setLapizPizarra] = useState(null);
    const [trazoPizarra, setTrazoPizarra] = useState(null);
    const [avisoPizarra, setAvisoPizarra] = useState(null);
    //: Una ventana o puerta que se está ARRASTRANDO desde la paleta del panel:
    //: la pared a la que iría si se suelta ahora (se resalta), y lo que pasó
    //: al soltar (se dice unos segundos sobre el plano).
    const [soltando, setSoltando] = useState(null);
    const [avisoSuelta, setAvisoSuelta] = useState(null);
    useEffect(() => {
        if (!avisoSuelta) return undefined;
        const t = setTimeout(() => setAvisoSuelta(null), avisoSuelta.ok ? 4500 : 7000);
        return () => clearTimeout(t);
    }, [avisoSuelta]);
    const pizarraActiva = !!lapizPizarra && !es3d;
    const pintandoPizarra = pizarraActiva && lapizPizarra !== 'mano';
    //: Colocando un EQUIPO (caldera, máquina nueva, ACS, unidad exterior).
    const poniendoEquipo = !!equipoEnMano && !!onPonerEquipo && !es3d;
    //: Con los Equipos en la barra común (`mandosFuera`), encenderlos tiene que
    //: cerrar lo que esta tarjeta tuviera abierto, como hacía su botón: se ajusta
    //: AL PINTAR comparando con lo último visto, sin un efecto.
    const [equipoVisto, setEquipoVisto] = useState(poniendoEquipo);
    if (equipoVisto !== poniendoEquipo) {
        setEquipoVisto(poniendoEquipo);
        if (poniendoEquipo) { setLapizPizarra(null); setAvisoPizarra(null); setDibujando(false); setTrazo(null); }
    }
    //: Con la PIZARRA abierta, las tiras de Vivienda y Cubierta se apartan, como
    //: con cualquier otro modo de dibujo: la paleta es la tira de ese momento, y
    //: con las tres debajo el plano empezaba 338 px por debajo de la barra en
    //: «Las dos». Salvo con el croquis abierto en el MÓVIL, que se ve y se
    //: cierra desde la tira de Vivienda.
    const tapaTiras = pizarraActiva && !croquisMovil;
    //: Las tiras de VIVIENDA y CUBIERTA van PLEGADAS en una línea que dice lo que
    //: hay («Garaje fuera 139 m² · cubierta se conserva»), y se abren al pulsarla
    //: (2026-10-29): eran dos filas de mandos por planta para algo que se decide
    //: una vez. Se abren SOLAS mientras se dibuja con ellas, o si hay algo que
    //: ofrecer (el adosado por delimitar).
    const [tirasAbiertas, setTirasAbiertas] = useState(false);
    const tirasEnUso = !!(dibujarZona || dibujarCroquis || dibujarCubierta || dibujarRecorte
                          || croquisMovil || notasPropuesta || recorteSugerido);
    const tirasPlegadas = !tirasAbiertas && !tirasEnUso;
    //: Los DEDOS que hay sobre el plano (tablet): con dos, se mueve y se amplía.
    const dedos = useRef(new Map());

    //: La barra espaciadora solo se escucha mientras se está DIBUJANDO: fuera
    //: de ese modo, arrastrar ya mueve el plano y robarle el espacio a la
    //: página no tendría sentido.
    useEffect(() => {
        if (!dibujando && !dibujarPoligono && !pintandoPizarra) { espacio.current = false; setEspacioPulsado(false); return undefined; }
        const abajo = (e) => {
            if (e.code !== 'Space' || e.repeat) return;
            const t = e.target;
            if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
            e.preventDefault();
            espacio.current = true; setEspacioPulsado(true);
        };
        const arriba = (e) => {
            if (e.code !== 'Space') return;
            espacio.current = false; setEspacioPulsado(false);
        };
        window.addEventListener('keydown', abajo);
        window.addEventListener('keyup', arriba);
        return () => { window.removeEventListener('keydown', abajo);
                       window.removeEventListener('keyup', arriba); };
    }, [dibujando, dibujarPoligono, pintandoPizarra]);
    //: El polígono de la CUBIERTA que se está dibujando: sus vértices, y dónde
    //: está el ratón para la goma elástica hasta el siguiente. Es un MODO igual
    //: que la pared nueva —un clic sobre el plano no puede significar dos
    //: cosas—, pero aquí el gesto es PULSAR vértice a vértice, no arrastrar:
    //: arrastrar sigue moviendo el plano, que hace falta para llegar a la otra
    //: esquina del tejado.
    const [vertices, setVertices] = useState([]);
    const [cursor, setCursor] = useState(null);
    //: El trazo del LÁPIZ que se está pintando (croquis): se ve mientras se
    //: arrastra y se entrega al soltar.
    const [lapiz, setLapiz] = useState(null);
    // Salir del modo (desde el panel, o al cerrar) tira lo que hubiera a
    // medias, y Esc cancela desde el teclado: es lo que uno prueba primero.
    useEffect(() => {
        if (dibujarPoligono) return undefined;
        setVertices([]); setCursor(null);
        return undefined;
    }, [dibujarPoligono]);
    useEffect(() => {
        if (!dibujarPoligono) return undefined;
        const esc = (e) => { if (e.key === 'Escape') { setVertices([]); entregarPoligono?.(null); } };
        window.addEventListener('keydown', esc);
        return () => window.removeEventListener('keydown', esc);
    }, [dibujarPoligono, entregarPoligono]);

    /** Cerrar el polígono y entregarlo. Un vértice repetido al final —el
     *  segundo clic de un doble clic— no es un vértice. */
    const cerrarCubierta = () => {
        const limpio = [];
        for (const q of vertices) {
            const u = limpio[limpio.length - 1];
            if (!u || Math.hypot(q[0] - u[0], q[1] - u[1]) > 0.2) limpio.push(q);
        }
        if (limpio.length < 3) return;
        setVertices([]);
        entregarPoligono?.(limpio);
    };
    const arrastre = useRef(null);
    // El asa de hueco que acaba de recibir el `pointerdown`. Va por `ref` y no
    // por estado porque el `pointerdown` del asa y el del SVG son el MISMO
    // evento: el hijo lo ve primero y lo deja aquí, y el padre —que es quien
    // lleva el arrastre— lo recoge en la misma vuelta.
    const asaPulsada = useRef(null);

    //: El IMÁN, sobre las paredes de ESTA planta. Un extremo suelto en medio de
    //: la nada deja un plano que no cierra, y una pared que no llega a ninguna
    //: parte no es una pared: es una raya.
    /**
     * El IMÁN. `desde` es el otro extremo del muro que se está dibujando: si
     * pegar dejaría la pared por debajo del mínimo, NO se pega y el punto se
     * queda donde se ha soltado.
     *
     * Sin eso, un tabique corto contra una pared larga era imposible: los dos
     * extremos se pegaban al mismo sitio y el trazo se descartaba en silencio.
     */
    const pegar = (x, y, salvo, desde = null) => {
        const q = pegarAPared(murosDe(planta), x, y, iman, salvo);
        if (!q) return { x, y, id: null };
        if (desde && Math.hypot(q.x - desde.x, q.y - desde.y) < LARGO_MINIMO_PARED * 1.6) {
            return { x, y, id: null };
        }
        return q;
    };
    /**
     * El imán de los VÉRTICES de una zona: primero las esquinas (los extremos
     * de las paredes), que es donde se dibuja un garaje; si no hay una cerca,
     * la pared más cercana. Fuera del imán el punto se queda donde se suelta:
     * por fuera del edificio da igual, lo que sobresale no cuenta.
     */
    const pegarVertice = (x, y) => {
        let mejor = null;
        for (const m of murosDe(planta)) {
            const pts = m.svg || [];
            for (const q of [pts[0], pts[pts.length - 1]]) {
                if (!q) continue;
                const d = Math.hypot(q[0] - x, q[1] - y);
                if (d <= iman && (!mejor || d < mejor.d)) mejor = { x: q[0], y: q[1], d };
            }
        }
        if (mejor) return mejor;
        const q = pegarAPared(murosDe(planta), x, y, iman, null);
        return q ? { x: q.x, y: q.y } : { x, y };
    };
    // Un arrastre NO es una pulsación: sin esto, mover el plano cambia de pared
    // cada vez que el ratón se suelta encima de una.
    const arrastrado = useRef(false);
    const [tip, setTip] = useState(null);

    const hacia = useMemo(
        () => centroide(capas.flatMap(p => murosDe(p).flatMap(m => m.svg || []))),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [capas, muros]);

    //: Los gestos son los de un programa de arquitectura, porque quien mira esto
    //: los tiene ya en los dedos. AutoCAD, Revit y Blender coinciden en el botón
    //: CENTRAL para mover y en MAYÚS + central para girar, así que eso se
    //: respeta tal cual. En lo que no coinciden es en el botón izquierdo, y aquí
    //: GIRA: en 3D lo que se viene a hacer es mirar el edificio por el otro
    //: lado, no moverlo de sitio. En 2D sigue moviendo, como hasta ahora.
    const gestoDe = (e) => {
        if (!es3d) return 'mover';
        return (e.button === 1) === !!e.shiftKey ? 'girar' : 'mover';
    };

    const girar = (d, e) => setCamara({
        // Se gira agarrando el edificio: lo que está debajo del ratón sigue al
        // ratón. Arrastrando a la derecha, la esquina de delante se va a la
        // derecha —y por eso el acimut BAJA—; arrastrando hacia abajo, esa
        // esquina cae y aparece la cubierta.
        az: d.cam.az - (e.clientX - d.x0) * GIRO.az,
        alt: Math.min(TOPE_ALT.max, Math.max(TOPE_ALT.min,
             d.cam.alt + (e.clientY - d.y0) * GIRO.alt)),
    });

    /** Arrastrar un hueco es moverlo A LO LARGO de su pared: se proyecta lo que
     *  ha avanzado el ratón sobre el eje del muro y sale el tanto por uno. */
    const moverHueco = (d, e) => {
        const p = aDibujo(e.clientX, e.clientY, d.vb);
        const t = ((p.x - d.x) * d.ejeX + (p.y - d.y) * d.ejeY) / d.len2;
        // Un hueco no puede salirse de su pared: el tope es su propio medio
        // ancho, o el muro quedaría con media ventana en el aire.
        const margen = Math.min(0.48, (d.ancho / 2 + 0.1) / (d.L || 1));
        mueveHueco(d.id, d.i,
                   Math.max(margen, Math.min(1 - margen, d.pos + t)));
    };

    /** Arrastrar un TIRADOR: un extremo se lleva solo ese punto; el del medio,
     *  la pared entera. Los extremos se pegan a la pared más cercana. */
    const moverPared = (d, e) => {
        const p = aDibujo(e.clientX, e.clientY, d.vb);
        const dx = p.x - d.x, dy = p.y - d.y;
        const pts = d.pts.map((q, i) => {
            if (d.punto != null && i !== d.punto) return [q[0], q[1]];
            const q2 = pegar(q[0] + dx, q[1] + dy, d.id);
            return [q2.x, q2.y];
        });
        muevePared(d.id, pts);
    };

    /** Dos dedos: mover y ampliar a la vez, alrededor del punto medio. */
    const pellizco = () => {
        const [a, b] = [...dedos.current.values()];
        return { d: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    };
    const onDown = (e) => {
        // TABLET: con DOS dedos se mueve y se amplía, se esté en el modo que
        // se esté. Lo que se estuviera trazando con el primero se descarta: era
        // el comienzo del pellizco, no un trazo.
        if (e.pointerType === 'touch') {
            dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
            if (dedos.current.size === 2) {
                setTrazoPizarra(null); setLapiz(null); setTrazo(null);
                const p0 = pellizco();
                arrastre.current = { gesto: 'pellizco', ...p0, vb: vista,
                                     ancla: aDibujo(p0.x, p0.y), movido: true };
                arrastrado.current = true;
                return;
            }
            if (dedos.current.size > 2) return;
        }
        const asa = asaPulsada.current;
        asaPulsada.current = null;
        // La PIZARRA: con un lápiz en la mano, arrastrar dibuja (y un toque es
        // un trazo de un punto: elige la pared o pone la ventana de un golpe).
        if (pintandoPizarra && e.button === 0 && !espacio.current) {
            const p = aDibujo(e.clientX, e.clientY);
            arrastre.current = { gesto: 'pizarra', pts: [[p.x, p.y]], vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            setTrazoPizarra([[p.x, p.y]]);
            svgRef.current?.setPointerCapture?.(e.pointerId);
            return;
        }
        // Dibujar la parte de la CUBIERTA que se reforma: un clic (sin
        // arrastrar) pone un vértice; arrastrar sigue moviendo el plano.
        if (dibujarPoligono && !es3d && e.button === 0) {
            arrastre.current = { gesto: 'vertice', cam: camara,
                                 ...aDibujo(e.clientX, e.clientY), vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            return;
        }
        // Colocar un EQUIPO: como un vértice de la cubierta, un toque (sin
        // arrastrar) lo pone donde se pulsa; arrastrar sigue moviendo el plano.
        if (poniendoEquipo && e.button === 0) {
            arrastre.current = { gesto: 'equipo', cam: camara,
                                 ...aDibujo(e.clientX, e.clientY), vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            return;
        }
        // Con la BARRA ESPACIADORA pulsada, el plano se mueve aunque se esté
        // dibujando: en modo dibujo el botón izquierdo traza, así que sin esto
        // la única forma de llegar a otra parte del plano era alejarse con la
        // rueda y volver — que es justo lo que hace que dibujar «cueste».
        if ((dibujando || dibujarPoligono || dibujarCroquis || pintandoPizarra) && espacio.current && e.button === 0) {
            arrastre.current = { gesto: 'mover', cam: camara,
                                 ...aDibujo(e.clientX, e.clientY), vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            return;
        }
        // El CROQUIS: se pinta ARRASTRANDO, a mano alzada —con el dedo o con el
        // ratón—. No hace falta precisión: el motor endereza los bordes y
        // ajusta la superficie a la de Catastro.
        if (dibujarCroquis && !es3d && e.button === 0) {
            const p = aDibujo(e.clientX, e.clientY);
            arrastre.current = { gesto: 'croquis', pts: [[p.x, p.y]], vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            setLapiz([[p.x, p.y]]);
            svgRef.current?.setPointerCapture?.(e.pointerId);
            return;
        }
        // Dibujar una pared nueva: se empieza donde se pulse, pegado a la pared
        // más cercana — «de pared a pared» es lo que la hace medible.
        if (dibujando && e.button === 0) {
            const p = aDibujo(e.clientX, e.clientY);
            const a0 = pegar(p.x, p.y, null);
            arrastre.current = { gesto: 'nueva', a: a0, vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            setTrazo({ a: a0, b: a0 });
            svgRef.current?.setPointerCapture?.(e.pointerId);
            return;
        }
        if (e.button !== undefined && e.button !== 0 && e.button !== 1) return;
        // El botón central abre el desplazamiento automático de Windows y deja
        // una diana pegada al puntero encima del plano.
        if (e.button === 1) e.preventDefault();
        if (asa && e.button === 0 && asa.tipo === 'pared') {
            arrastre.current = { gesto: 'pared', ...asa,
                                 ...aDibujo(e.clientX, e.clientY), vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            return;
        }
        if (asa && e.button === 0) {
            arrastre.current = { gesto: 'hueco', ...asa,
                                 ...aDibujo(e.clientX, e.clientY), vb: vista,
                                 x0: e.clientX, y0: e.clientY, movido: false };
            return;
        }
        arrastre.current = { gesto: gestoDe(e), cam: camara,
                             ...aDibujo(e.clientX, e.clientY), vb: vista,
                             x0: e.clientX, y0: e.clientY, movido: false };
    };
    const onMove = (e) => {
        if (e.pointerType === 'touch' && dedos.current.has(e.pointerId)) {
            dedos.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        }
        if (dibujarPoligono && !es3d) setCursor(aDibujo(e.clientX, e.clientY));
        const d = arrastre.current;
        //: Con una VENTANA o PUERTA en la mano (vista sencilla), se resalta la
        //: pared que la recibiría, como al arrastrarla desde la paleta.
        if (huecoEnMano && !es3d && (!d || !d.movido)) {
            const p = aDibujo(e.clientX, e.clientY);
            const c = paredMasCercana(murosDe(planta), p.x, p.y, tolerancias(tam * 2, iman).hueco);
            const id = c?.m?.id || null;
            setSoltando(s => (s?.id === id && s?.tipo === huecoEnMano ? s : { id, tipo: huecoEnMano, clic: true }));
        }
        if (!d) return;
        if (d.gesto === 'pellizco') {
            if (dedos.current.size < 2) return;
            const p = pellizco();
            const ancho = Math.min(base.ancho * ZOOM.max,
                                   Math.max(base.ancho * ZOOM.min, d.vb.ancho * (d.d / p.d)));
            const altoV = d.vb.alto * ancho / d.vb.ancho;
            // El punto del dibujo que estaba bajo los dedos sigue bajo ellos:
            // `aDibujo` es afín en el origen del encuadre, así que basta con
            // calcularlo con origen 0 y desplazar.
            const q = aDibujo(p.x, p.y, { x: 0, y: 0, ancho, alto: altoV });
            setVb({ x: d.ancla.x - q.x, y: d.ancla.y - q.y, ancho, alto: altoV });
            return;
        }
        // El puntero se CAPTURA al empezar a mover de verdad, nunca al pulsar:
        // con la captura puesta, el navegador dispara el `click` sobre el
        // elemento que captura —el SVG— y no sobre la pared, así que pulsar una
        // pared dejaba de seleccionarla. Capturando solo al arrastrar, se
        // conserva el paneo aunque el ratón se salga del plano.
        // Con el DEDO, 10 px: un toque siempre baila unos píxeles, y con 4 un
        // toque sobre una pared se tomaba por arrastre y no la elegía.
        if (!d.movido && Math.hypot(e.clientX - d.x0, e.clientY - d.y0) > (e.pointerType === 'touch' ? 10 : 4)) {
            d.movido = true;
            svgRef.current?.setPointerCapture?.(e.pointerId);
        }
        if (d.gesto === 'nueva') {
            const p = aDibujo(e.clientX, e.clientY, d.vb);
            setTrazo({ a: d.a, b: pegar(p.x, p.y, null, d.a) });
            return;
        }
        if (d.gesto === 'croquis') {
            const p = aDibujo(e.clientX, e.clientY, d.vb);
            const u = d.pts[d.pts.length - 1];
            if (Math.hypot(p.x - u[0], p.y - u[1]) > tam * 0.25) {
                d.pts.push([Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
                setLapiz([...d.pts]);
            }
            return;
        }
        if (d.gesto === 'pizarra') {
            const p = aDibujo(e.clientX, e.clientY, d.vb);
            const u = d.pts[d.pts.length - 1];
            if (Math.hypot(p.x - u[0], p.y - u[1]) > tam * 0.12) {
                d.pts.push([Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
                setTrazoPizarra([...d.pts]);
            }
            return;
        }
        if (d.gesto === 'pared') { moverPared(d, e); return; }
        if (d.gesto === 'hueco') { moverHueco(d, e); return; }
        if (d.gesto === 'girar') { girar(d, e); return; }
        // `vertice` sin soltar es un arrastre: mueve el plano como siempre.
        const p = aDibujo(e.clientX, e.clientY, d.vb);
        setVb({ x: d.vb.x - (p.x - d.x), y: d.vb.y - (p.y - d.y),
                ancho: d.vb.ancho, alto: d.vb.alto });
    };
    const onUp = (e) => {
        if (svgRef.current?.hasPointerCapture?.(e.pointerId)) {
            svgRef.current.releasePointerCapture(e.pointerId);
        }
        if (e.pointerType === 'touch') dedos.current.delete(e.pointerId);
        // Se ha levantado un dedo del pellizco: se acaba, y el otro no empieza
        // nada (si no, al soltar el segundo saldría un trazo o un clic).
        if (arrastre.current?.gesto === 'pellizco') {
            if (dedos.current.size < 2) arrastre.current = null;
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        const d = arrastre.current;
        arrastre.current = null;
        //: Herramienta VENTANA o PUERTA (vista sencilla): un clic sin arrastrar
        //: pone el hueco en la pared más cercana (`sueltaHueco`, el mismo camino
        //: que soltarla desde la paleta: `ponHuecoEnPared`).
        if (huecoEnMano && !es3d && d && !d.movido && (d.gesto === 'mover' || d.gesto === 'hueco')) {
            const p = aDibujo(e.clientX, e.clientY);
            const r = plano.sueltaHueco?.(planta.id, p.x, p.y, huecoEnMano, { tam: tam * 2, iman });
            if (r) setAvisoSuelta({ ...r, at: Date.now() });
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        if (d?.gesto === 'pizarra') {
            setTrazoPizarra(null);
            const r = plano.trazoPizarra(planta.id, d.pts, lapizPizarra, { tam, iman });
            setAvisoPizarra({ ...r, at: Date.now() });
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        if (d?.gesto === 'equipo') {
            if (!d.movido) {
                const p = aDibujo(e.clientX, e.clientY);
                onPonerEquipo?.([Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]);
            }
            // Ni el toque ni el arrastre eligen la pared que hubiera debajo.
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        if (d?.gesto === 'vertice') {
            if (d.movido) {
                arrastrado.current = true;
                setTimeout(() => { arrastrado.current = false; }, 0);
                return;
            }
            const p0 = aDibujo(e.clientX, e.clientY);
            // Los vértices de una ZONA se pegan a las paredes (y a sus
            // esquinas, antes que a nada): un punto que cae unos centímetros
            // dentro de la casa deja una tira de vivienda pegada al garaje.
            const p = dibujarZona ? pegarVertice(p0.x, p0.y) : p0;
            const primero = vertices[0];
            // Pulsar el PRIMER vértice cierra el polígono: es el gesto de
            // cualquier programa de dibujo, y no hace falta explicarlo.
            if (primero && vertices.length >= 3
                && Math.hypot(p.x - primero[0], p.y - primero[1]) < Math.max(0.6, tam * 1.2)) {
                cerrarCubierta();
            } else {
                setVertices(v => [...v, [Math.round(p.x * 100) / 100, Math.round(p.y * 100) / 100]]);
            }
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        if (d?.gesto === 'croquis') {
            setLapiz(null);
            // Una mancha de menos de 1 m² es un toque, no un croquis.
            if (d.pts.length >= 3 && areaPoligono(d.pts) > 1) onCroquisTrazo?.(simplificarTrazo(d.pts));
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        if (d?.gesto === 'nueva') {
            const t = trazo;
            setTrazo(null);
            // Una pared de dos centímetros es un resbalón, no una pared: lo
            // decide `dibujaPared`, que es quien la da de alta. Si no ha salido,
            // NO se sale del modo y se dice por qué: antes el trazo desaparecía
            // sin explicación y había que volver a pulsar «Pared nueva» a
            // ciegas — que es justo lo que hace que dibujar «cueste».
            const id = t ? dibujaPared(planta.id, [t.a.x, t.a.y], [t.b.x, t.b.y]) : null;
            if (id) { setDibujando(false); setCorto(false); } else setCorto(true);
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
            return;
        }
        // El `click` llega DESPUÉS del `pointerup`, así que la marca se suelta
        // en el siguiente tick — si no, no habría dónde consultarla.
        if (d?.movido) {
            arrastrado.current = true;
            setTimeout(() => { arrastrado.current = false; }, 0);
        }
    };
    const pulsar = (id) => { if (!arrastrado.current) elegir(id); };
    /** Lo que hay bajo el ratón: una pared, o un hueco de esa pared. */
    const enPared = (m, hueco = null) => (e) => {
        const r = cajaRef.current?.getBoundingClientRect();
        if (!r) return;
        // La caja viaja con la posición porque el globo tiene que poder
        // VOLTEARSE: el plano lleva `overflow:hidden`, así que pegado al borde
        // de abajo se corta justo por la línea que dice lo que falta.
        setTip({ id: m.id, h: hueco, x: e.clientX - r.left, y: e.clientY - r.top,
                 ancho: r.width, alto: r.height });
    };

    //: Los cuerpos que hay en ESTA planta. Un cuerpo de Catastro es un prisma:
    //: su contorno es el mismo en todas sus plantas, y `niveles` dice en cuáles
    //: está (el garaje de una planta no se pinta sobre la primera).
    //
    //: ⚠ Va ARRIBA, por encima del `return` de «esta planta no tiene plano».
    //: Debajo, una planta que llega sin medidas y las recibe después cambia el
    //: número de hooks entre dos renders, y React corta con el error #310 — la
    //: ventana entera en blanco. Ningún hook por debajo de un `return`.
    //: Y si CUENTA o no se decide TAMBIÉN por planta: `niveles_fuera` dice en
    //: cuáles sobra. Un garaje con vivienda encima sale de la baja y en la
    //: primera sigue siendo la casa — pintarlo ahí como «NO CUENTA» es lo que
    //: llevó a apartar una fachada de verdad.
    const cuerposAqui = useMemo(
        () => (es3d ? [] : cuerposDeLaPlanta(cuerpos, planta?.nivel)),
        [cuerpos, planta?.nivel, es3d]);

    //: Dónde quedaron los rótulos la última vez: si no ha cambiado nada de lo
    //: que los decide, no se recolocan (ver `colocarRotulosPlano`). El plano se
    //: repinta a cada movimiento del ratón. ⚠ Por ENCIMA del `return`.
    const memoriaRotulos = useRef({});

    //: La ORTOFOTO: qué teselas cubren el entorno y dónde van en el lienzo. Se
    //: calcula solo con la capa encendida — sin ella no se pide ni una imagen.
    //: ⚠ También por ENCIMA del `return` de «esta planta no tiene plano».
    const orto = useMemo(
        () => (satelite && georef ? teselasOrtofoto(georef) : null),
        [satelite, georef]);
    //: Cuántas teselas han llegado y cuántas han fallado. Es lo que permite
    //: decir «cargando 4 de 9» en vez de un fondo que se rellena a trozos sin
    //: explicación, y avisar si el IGN no ha servido alguna.
    //: La cuenta va atada a UN juego de teselas (`clave`): al volver a medir el
    //: juego cambia y la cuenta vieja no vale — se descarta al leerla, sin un
    //: efecto que la ponga a cero un fotograma tarde.
    const [ortoCarga, setOrtoCarga] = useState({ clave: null, bien: 0, mal: 0 });
    const claveOrto = orto?.teselas
        ? `${orto.teselas[0]?.key}/${orto.teselas.length}` : null;
    const carga = ortoCarga.clave === claveOrto ? ortoCarga : { bien: 0, mal: 0 };
    const alCargarTesela = (fallo) => setOrtoCarga(c => {
        const b = c.clave === claveOrto ? c : { clave: claveOrto, bien: 0, mal: 0 };
        return { ...b, bien: b.bien + (fallo ? 0 : 1), mal: b.mal + (fallo ? 1 : 0) };
    });

    //: De CUÁNDO es la foto, en el centro de la casa. Una ortofoto anterior a la
    //: ampliación del garaje enseña una casa sin garaje: sin la fecha a la
    //: vista, eso se lee como que el garaje no existe.
    const urlVuelo = useMemo(() => {
        const l = plano.lienzo;
        return orto?.teselas && l?.ancho > 0 ? urlFechaVuelo(georef, l.ancho / 2, l.alto / 2) : null;
    }, [orto, georef, plano.lienzo]);
    const [vuelo, setVuelo] = useState(null);
    useEffect(() => {
        if (!urlVuelo) return undefined;
        let vivo = true;
        fechaVuelo(urlVuelo).then((info) => { if (vivo) setVuelo({ url: urlVuelo, info }); });
        return () => { vivo = false; };
    }, [urlVuelo]);
    const infoVuelo = vuelo?.url === urlVuelo ? vuelo.info : null;

    //: Dónde está el edificio, para abrirlo en Google. El centro del LIENZO es
    //: el de la casa: el motor la encuadra ahí con su margen.
    const enlaces = useMemo(() => {
        const l = plano.lienzo;
        if (!georef || !(l?.ancho > 0)) return [];
        return enlacesMapas(lienzoALatLon(georef, l.ancho / 2, l.alto / 2));
    }, [georef, plano.lienzo]);

    // ── La VISTA SENCILLA: mandos desde fuera ────────────────────────────────
    //: ⚠ Por ENCIMA del `return` de «esta planta no tiene plano» (regla 62).
    //: El ref se rellena en cada pintado: lee siempre el encuadre de ESTE.
    useEffect(() => {
        if (!mandos) return undefined;
        mandos.current = {
            zoom: (f) => escalar(f),
            encuadrar: () => { setVb(null); setCamara(CAMARA_ISO); },
            dibujar: (si) => { setDibujando(!!si); setTrazo(null); setCorto(false);
                               if (si) { setLapizPizarra(null); onEquipoEnMano?.(null); } },
            pizarra: (si) => { setLapizPizarra(si ? 'FACHADA' : null); setAvisoPizarra(null);
                               if (si) { setDibujando(false); setTrazo(null); onEquipoEnMano?.(null); } },
            tiras: (si) => setTirasAbiertas(!!si),
        };
        return undefined;
    });
    useEffect(() => () => { if (mandos) mandos.current = null; }, [mandos]);
    useEffect(() => {
        onEstadoMandos?.({ dibujando, pizarra: pizarraActiva, tiras: tirasAbiertas });
    }, [onEstadoMandos, dibujando, pizarraActiva, tirasAbiertas]);
    //: Lo que mide la caja del lienzo, para poner la ficha flotante sobre la
    //: pared elegida (de metros a píxeles, deshaciendo el `meet`).
    const [tamCaja, setTamCaja] = useState(null);
    const conCaja = !es3d && ancho > 0 && alto > 0;
    useEffect(() => {
        if (!sencilla || !conCaja) return undefined;
        const el = cajaRef.current;
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(([e]) => {
            const r = e.contentRect;
            setTamCaja(t => (t && t.w === r.width && t.h === r.height ? t : { w: r.width, h: r.height }));
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, [sencilla, conCaja]);

    // ── lo que se dibuja ─────────────────────────────────────────────────────
    if (!es3d && (!(ancho > 0) || !(alto > 0))) return <SinPlano planta={planta} />;

    const capa2d = es3d ? [] : murosDe(planta);

    //: TODOS los rótulos del plano en UNA pasada —nombres de pared, cotas,
    //: etiquetas de zona, de cuerpo y de croquis—, para que no se pisen entre
    //: sí (ver `logic/rotulosPlano.js`). Entra solo lo que se va a pintar: las
    //: zonas van sin rótulo mientras se pinta un croquis (el croquis las va a
    //: sustituir), y los cuerpos no se dibujan mientras se dibuja una pared.
    const fantasmaZonas = dibujarCroquis || !!croquisMovil;
    //: Los iconos de los EQUIPOS, con su sitio y lo que ocupan: entran en la
    //: pasada de rótulos como obstáculos fijos y se pintan con la MISMA maqueta.
    const marcas = es3d ? [] : marcasDelPlano(equipos, tam);
    const colocados = es3d ? null : colocarRotulosPlano({
        equipos: marcas.map(m => ({ id: m.e.tipo, caja: cajaDeMarca(m) })),
        muros: capa2d, sel, entrada, tam, entorno, nombreDe: nombreRotulo || nombreDe, hacia,
        interior: esInterior, fuera: m => estadoDe(m) === 'fuera',
        zonas: fantasmaZonas ? [] : zonas,
        cuerpos: dibujando ? [] : cuerposAqui, cuerpoSobre,
        croquis: fantasmaZonas ? croquis : [],
        // La vista sencilla dice las zonas en palabras («Garaje · no es vivienda»).
        frases: sencilla,
    }, memoriaRotulos.current);
    //: En la vista sencilla, sin «Ver nombres», solo la de debajo del ratón
    //: lleva su nombre (la elegida ya lo lleva en su ficha flotante, y dos
    //: veces el mismo nombre se pisan); las cotas, siempre.
    const rotulos = !colocados ? []
        : verNombres ? colocados.paredes.filter(r => !(fichaSel && r.id === sel))
        : colocados.paredes.filter(r => (r.id === sel && !fichaSel) || (r.id === tip?.id && r.id !== sel));
    const caras = es3d
        ? construirCaras({ capas, murosDe, alturaPlanta, sel, colorDe, estadoDe, proy })
        : [];

    //: «Encuadrar» es volver a la vista de partida, y en 3D eso incluye el
    //: giro: tras dar tres vueltas al edificio, lo que se busca al pulsarlo es
    //: la isométrica de siempre, no el mismo revoltijo pero centrado.
    const encuadrar = () => { setVb(null); setCamara(CAMARA_ISO); };
    const puedeAlejar = !!plano.entorno && !es3d;
    const hover = tip ? muros[tip.id] : null;

    //: El ALTO del lienzo sigue la PROPORCIÓN del dibujo: alto = ancho de la
    //: tarjeta × proporción, con techo (68 % de la pantalla, 900 px) y suelo
    //: (360 px). Con un alto fijo de 68vh, en «Las dos» cada tarjeta mide ~470 px
    //: de ancho y el plano —apaisado— quedaba como una tira en medio de un lienzo
    //: vertical, con 150–250 px vacíos. Va en CSS (`aspect-ratio` + `min`/`max`),
    //: sin medir nada: el zoom, el paneo y el globo leen la caja del SVG en vivo
    //: (`aDibujo` deshace el `meet` con la que haya), así que no dependen de él.
    //: La proporción es la del encuadre de TRABAJO (el lienzo del motor), no la
    //: del que se está mirando: si siguiera al zoom o al «Ver el entorno», la
    //: tarjeta cambiaría de alto con cada gesto. En 3D el encuadre es una esfera
    //: (cuadrado), y como el 3D va siempre a todo el ancho, queda como estaba.
    const altoLienzo = {
        aspectRatio: es3d ? '1 / 1' : `${ancho} / ${alto}`,
        height: 'auto', minHeight: 360, maxHeight: 'min(68vh, 900px)',
    };

    // `alinear` (dos plantas lado a lado): la tarjeta reparte lo suyo en TRES
    // filas —barra · tiras · plano— y las comparte con la de al lado
    // (`subgrid`). Sin eso, cada plano empezaba a una altura: la barra salta de
    // fila según lo largo del título («PLANTA BAJA» no cabe donde «PLANTA 1»
    // sí) y la baja suele llevar más tiras (el garaje, el adosado). Y comparar
    // las dos plantas —¿esta pared sigue hacia arriba?— es para lo que está
    // «Las dos».
    //: La ficha flotante de la pared ELEGIDA (vista sencilla): su punto medio,
    //: de metros a píxeles de la caja.
    const murosSel = sencilla && fichaSel && sel && tamCaja ? capa2d.find(m => m.id === sel) : null;
    //: Va HACIA DENTRO del edificio, por la normal de la pared: fuera está su
    //: cota y en los extremos sus tiradores, y encima de la pared los pisaba.
    const sitioFicha = murosSel ? (() => {
        const s = Math.max(vista.ancho / tamCaja.w, vista.alto / tamCaja.h) || 1;
        const px = ([a, b]) => [tamCaja.w / 2 + (a - (vista.x + vista.ancho / 2)) / s,
                                tamCaja.h / 2 + (b - (vista.y + vista.alto / 2)) / s];
        const [x, y] = px(puntoMedio(murosSel.svg));
        if (x < 0 || y < 0 || x > tamCaja.w || y > tamCaja.h) return null;
        const pts = murosSel.svg || [];
        const [ax, ay] = px(pts[0] || [0, 0]);
        const [bx, by] = px(pts[pts.length - 1] || [0, 0]);
        const largo = Math.hypot(bx - ax, by - ay) || 1;
        let nx = -(by - ay) / largo, ny = (bx - ax) / largo;
        const medios = capa2d.filter(m => (m.svg || []).length >= 2).map(m => px(puntoMedio(m.svg)));
        const cx = medios.reduce((t, q) => t + q[0], 0) / (medios.length || 1);
        const cy = medios.reduce((t, q) => t + q[1], 0) / (medios.length || 1);
        if (nx * (cx - x) + ny * (cy - y) < 0) { nx = -nx; ny = -ny; }
        const W = 300, H = 42;   // lo que ocupa la ficha, más o menos
        const d = Math.abs(nx) * W / 2 + Math.abs(ny) * H / 2 + 14;
        return { x: Math.min(tamCaja.w - W / 2 - 8, Math.max(W / 2 + 8, x + nx * d)),
                 y: Math.min(tamCaja.h - H / 2 - 64, Math.max(H / 2 + 64, y + ny * d)) };
    })() : null;
    const verTiras = !sencilla || pizarraActiva || !tirasPlegadas || dibujarRecorte;

    return (
        <div className={sencilla ? 'relative h-full w-full'
                         : `rounded-2xl border border-white/[0.06] bg-white/[0.02] p-3
                         ${alinear ? 'row-span-3 grid grid-rows-subgrid gap-y-0' : ''}`}>
            {!sencilla && <Controles
                titulo={es3d && capas.length > 1
                    ? `EDIFICIO · ${capas.length} PLANTAS`
                    : planta.nombre}
                subtitulo={es3d && capas.length > 1
                    ? capas.map(p => p.nombre).join(' · ')
                    : (planta.superficie ? `${fmt(planta.superficie)} m²`
                                         : 'fuera de la envolvente')}
                es3d={es3d}
                dibujando={dibujando}
                onDibujar={d => { setDibujando(d); setTrazo(null); setCorto(false);
                                  if (d) { setLapizPizarra(null); onEquipoEnMano?.(null); } }}
                corto={corto}
                pizarra={pizarraActiva}
                onPizarra={es3d || !plano.trazoPizarra ? null : (si => {
                    setLapizPizarra(si ? 'FACHADA' : null);
                    setAvisoPizarra(null);
                    if (si) { setDibujando(false); setTrazo(null); onEquipoEnMano?.(null); }
                })}
                equipos={poniendoEquipo}
                onEquipos={mandosFuera || es3d || !onEquipoEnMano || !onPonerEquipo ? null : (si => {
                    // El primero que falte por poner, o el primero si ya están.
                    onEquipoEnMano(si ? 'abrir' : null);
                    if (si) { setLapizPizarra(null); setAvisoPizarra(null);
                              setDibujando(false); setTrazo(null); }
                })}
                onGirar={g => setCamara(c => ({ ...c, az: c.az + g }))}
                onZoom={f => escalar(f)} onEncuadrar={encuadrar}
                puedeAlejar={puedeAlejar} entorno={entorno} onEntorno={onEntorno}
                catastro={quiereCatastro} onCatastro={mandosFuera ? null : onCatastro}
                trayendoCatastro={trayendoCatastro} falloCatastro={falloCatastro}
                satelite={satelite} onSatelite={georef && !mandosFuera ? onSatelite : null}
                avisoSatelite={orto?.aviso || null}
                enlaces={mandosFuera ? [] : enlaces} />}

            {/* Las TIRAS de esta planta, en un solo bloque: es la fila del medio
                cuando la tarjeta se alinea con la de al lado (`alinear`). En la
                vista sencilla FLOTAN sobre el lienzo y solo con un modo puesto. */}
            {verTiras && (
            <div className={sencilla
                ? 'absolute left-[64px] right-[176px] top-3 z-20 max-h-[60%] overflow-y-auto rounded-xl border border-white/10 bg-bkg-surface/95 px-3 pt-2 shadow-xl backdrop-blur'
                : ''}>
            {/* La PIZARRA: la paleta de lápices, lo último que se ha entendido y
                la salida para confirmarlo. Va bajo la barra de SU plano, como la
                cubierta: el mando tiene que estar donde se dibuja. */}
            {pizarraActiva && (
                <PizarraControl herramienta={lapizPizarra} onHerramienta={setLapizPizarra}
                                aviso={avisoPizarra} onAviso={setAvisoPizarra}
                                cambios={plano.pizarra?.cambios?.length || 0}
                                onAsiEsComoEsta={onAsiEsComoEsta}
                                onCerrar={() => { setLapizPizarra(null); setAvisoPizarra(null); }} />
            )}

            {/* LA CUBIERTA de esta planta. Va aquí —bajo la barra de SU plano y
                encima del dibujo— porque se marca dibujándola: el mando tiene
                que estar donde está el gesto. En 3D no: ahí no se dibuja. */}
            {/* QUÉ ES VIVIENDA EN ESTA PLANTA: las zonas que no cuentan (el
                garaje de la baja) y, en la planta baja, el contorno del adosado.
                Dibujando el contorno se enseña su propio mando. */}
            {!es3d && dibujarRecorte && onRecorteModo && (
                <RecorteControl recorte={recorte} dibujando
                                vertices={vertices} midiendo={midiendo}
                                sugerir={recorteSugerido}
                                onDibujar={() => onRecorteModo(true)}
                                onQuitar={onRecorteQuitar}
                                onCerrar={cerrarCubierta}
                                onCancelar={() => { setVertices([]); onRecorte?.(null); }}
                                onMovil={onRecorteMovil
                                    ? () => { setVertices([]); onRecorteMovil(); } : null} />
            )}
            {!sencilla && !es3d && tirasPlegadas && !tapaTiras && (onZonaModo || onRecorteModo || onCubiertaModo) && (
                <ResumenTiras zonas={zonas} recorte={onRecorteModo ? recorte : null}
                              cubierta={onCubiertaModo ? (cubierta || {}) : null}
                              lucernarios={plano.lucernarios?.[planta.id]?.length || 0}
                              propuesta={propuestaCroquis?.length || 0}
                              onAbrir={() => setTirasAbiertas(true)} />
            )}
            {!es3d && !tirasPlegadas && !dibujarRecorte && (onZonaModo || onRecorteModo) && !tapaTiras && (
                <ViviendaPlantaControl planta={planta} zonas={zonas}
                                       dibujandoZona={dibujarZona} vertices={vertices}
                                       uso={usoZona} onUso={onUsoZona}
                                       onZonaModo={onZonaModo}
                                       onZonaCerrar={cerrarCubierta}
                                       onZonaCancelar={() => { setVertices([]); onZona?.(null); }}
                                       onZonaQuitar={onZonaQuitar}
                                       recorte={recorte} onRecorteModo={onRecorteModo}
                                       onRecorteQuitar={onRecorteQuitar}
                                       onRecorteMovil={onRecorteMovil} contornoMovil={contornoMovil}
                                       recorteSugerido={recorteSugerido} midiendo={midiendo}
                                       croquis={croquis} dibujandoCroquis={dibujarCroquis}
                                       usoCroquis={usoCroquis} onUsoCroquis={onUsoCroquis}
                                       onCroquisModo={onCroquisModo}
                                       onCroquisAjustar={onCroquisAjustar}
                                       onCroquisDeshacer={onCroquisDeshacer}
                                       onCroquisBorrar={onCroquisBorrar}
                                       catastroPlanta={catastroPlanta}
                                       croquisMovil={croquisMovil} abriendoMovil={abriendoMovil}
                                       onCroquisMovil={onCroquisMovil}
                                       onCroquisMovilQr={onCroquisMovilQr}
                                       onCroquisMovilCerrar={onCroquisMovilCerrar}
                                       propuesta={propuestaCroquis} onVerPropuesta={onVerPropuesta}
                                       notasPropuesta={notasPropuesta} />
            )}

            {/* Sus LUCERNARIOS van en la MISMA fila, a la derecha: son los huecos
                de ESTA cubierta, y una fila entera para «ninguno · + Lucernario»
                eran ~44 px de plano sin ver. Mientras se dibuja la cubierta, la
                tira pasa a ser la instrucción y no se enseñan. */}
            {!es3d && !tirasPlegadas && onCubiertaModo && !dibujarRecorte && !dibujarZona && !tapaTiras && (
                <CubiertaControl reforma={cubierta} dibujando={dibujarCubierta}
                                 vertices={vertices}
                                 onDibujar={() => onCubiertaModo(true)}
                                 onEntera={onCubiertaEntera} onQuitar={onCubiertaQuitar}
                                 onCerrar={cerrarCubierta}
                                 onCancelar={() => { setVertices([]); onCubierta?.(null); }}
                                 lucernarios={plano.anadeLucernario
                                     ? { planta: planta.id, plano, defecto: carpinteriaDefecto }
                                     : null} />
            )}
            {!es3d && tirasAbiertas && !tirasEnUso && !tapaTiras && (
                <div className="-mt-1 mb-1 flex justify-end">
                    <button type="button" onClick={() => setTirasAbiertas(false)}
                            className="text-[10.5px] text-white/40 hover:text-white/75">
                        ▴ plegar vivienda y cubierta
                    </button>
                </div>
            )}
            </div>
            )}

            {/* El PLANO y su leyenda: la última fila. */}
            <div className={sencilla ? 'h-full' : undefined}>

            {/* `position:relative` porque el globo del ratón va colgado del
                contenedor y no del SVG: dentro del SVG habría que colocarlo en
                metros y se deformaría con el zoom. */}
            <div ref={cajaRef}
                 className={`relative overflow-hidden
                             ${sencilla ? 'h-full' : 'rounded-xl border border-white/[0.05]'}
                             ${croquisMovil ? 'ring-2 ring-inset ring-violet-400/60' : ''}`}
                 style={{ background: PAPEL }}>
                {/* Con el croquis abierto en el móvil, la mirada está en el plano,
                    no en la barra: aquí se dice que lo que aparece llega en directo. */}
                {croquisMovil && (
                    <span className={`croquis-chip pointer-events-none absolute z-10 flex items-center gap-1.5
                                     rounded-full bg-violet-600/90 px-2.5 py-1 text-[11px] font-bold text-white shadow
                                     ${sencilla ? 'bottom-3 left-1/2 -translate-x-1/2' : 'left-3 top-3'}`}>
                        <span className={`inline-block h-1.5 w-1.5 rounded-full bg-white
                                          ${croquisMovil.enCurso ? 'animate-pulse' : ''}`} />
                        {croquisMovil.conectado ? 'En directo desde el móvil' : 'Esperando al móvil'}
                    </span>
                )}
                {/* `select-none`: sin él, arrastrar sobre el plano selecciona
                    los rótulos de las paredes y el dibujo se queda con media
                    planta en azul de selección. */}
                <svg ref={svgRef}
                     viewBox={`${vista.x} ${vista.y} ${vista.ancho} ${vista.alto}`}
                     className={`block w-full select-none ${sencilla ? 'h-full' : ''}
                                 ${espacioPulsado ? 'cursor-grab'
                                   : es3d ? 'cursor-grab'
                                   : lapizPizarra === 'mano' ? 'cursor-grab' : 'cursor-crosshair'}`}
                     style={{ touchAction: 'none', ...(sencilla ? { height: '100%' } : altoLienzo) }}
                     onPointerDown={onDown} onPointerMove={onMove}
                     onPointerUp={onUp} onPointerCancel={onUp}
                     onDoubleClick={() => { if (dibujarPoligono) cerrarCubierta(); }}
                     onDragOver={(e) => {
                         const tipo = tipoArrastrado(e);
                         if (!tipo || es3d) return;
                         e.preventDefault();
                         e.dataTransfer.dropEffect = 'copy';
                         const p = aDibujo(e.clientX, e.clientY);
                         const c = paredMasCercana(murosDe(planta), p.x, p.y, tolerancias(tam * 2, iman).hueco);
                         const id = c?.m?.id || null;
                         setSoltando(s => (s?.id === id && s?.tipo === tipo ? s : { id, tipo }));
                     }}
                     onDragLeave={() => setSoltando(null)}
                     onDrop={(e) => {
                         const tipo = tipoArrastrado(e);
                         if (!tipo || es3d) return;
                         e.preventDefault();
                         setSoltando(null);
                         const p = aDibujo(e.clientX, e.clientY);
                         const r = plano.sueltaHueco?.(planta.id, p.x, p.y, tipo, { tam: tam * 2, iman });
                         if (r) setAvisoSuelta({ ...r, at: Date.now() });
                     }}
                     onPointerLeave={(e) => {
                         // Con el dedo, `pointerleave` llega al levantarlo: no
                         // es salir del plano, y cortaría el pellizco.
                         if (e.pointerType === 'touch') { dedos.current.delete(e.pointerId); return; }
                         arrastre.current = null; setTip(null); setCursor(null);
                         if (huecoEnMano) setSoltando(null);
                     }}>
                    <defs>
                        {/* La trama de lo que SE REFORMA: ámbar y más abierta que
                            la de los muros, para que se lea como una marca sobre
                            el tejado y no como un cerramiento más. */}
                        <pattern id={`hatch-cambia-${uid}`} width="0.7" height="0.7"
                                 patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
                            <line x1="0" y1="0" x2="0" y2="0.7" stroke="var(--warning)"
                                  strokeWidth="0.12" opacity="0.55" />
                        </pattern>
                        <pattern id={`grid-${uid}`} width="1" height="1"
                                 patternUnits="userSpaceOnUse">
                            <path d="M 1 0 L 0 0 0 1" fill="none"
                                  stroke="var(--border-subtle)" strokeWidth="0.03" />
                        </pattern>
                        {Object.entries(COLOR_TRAMA).map(([clave, color]) => (
                            <pattern key={clave} id={`hatch-${clave}-${uid}`}
                                     width="0.5" height="0.5"
                                     patternUnits="userSpaceOnUse"
                                     patternTransform="rotate(45)">
                                <line x1="0" y1="0" x2="0" y2="0.5" stroke={color}
                                      strokeWidth="0.1" opacity="0.5" />
                            </pattern>
                        ))}
                    </defs>

                    {/* La cartografía del Catastro, DEBAJO de todo y en su sitio
                        exacto: el motor dice en qué rectángulo del mundo dibujó
                        y al WMS se le pide ese mismo, así que encaja sin ajustar
                        nada. Es lo que convierte «esta pared da al vecino, me
                        fío de Catastro» en «lo estoy viendo».

                        En 3D no: ahí el suelo no es el plano de la parcela.

                        El filtro es el truco de siempre con los mapas claros
                        sobre fondo oscuro —invertir y girar el tono 180°— para
                        que el papel blanco se vuelva negro sin que los colores
                        de Catastro se vuelvan sus complementarios. En tema claro
                        no hace falta, y por eso vive en `index.css` y no aquí:
                        mirando la clase del tema en JS se calcula UNA vez y al
                        cambiar de tema el plano se quedaba invertido sobre papel
                        blanco. */}
                    {!es3d && catastro?.imagen && (
                        <image href={`data:${catastro.tipo || 'image/png'};base64,${catastro.imagen}`}
                               x={catastro.en_el_lienzo.x} y={catastro.en_el_lienzo.y}
                               width={catastro.en_el_lienzo.ancho}
                               height={catastro.en_el_lienzo.alto}
                               preserveAspectRatio="none" opacity={0.38}
                               className="plano-catastro"
                               style={{ pointerEvents: 'none' }} />
                    )}

                    {/* La retícula de un metro: da la escala sin tener que
                        acotar cada pared. Se pinta tres veces el encuadre para
                        que siga ahí al arrastrar. */}
                    <rect x={vista.x - vista.ancho} y={vista.y - vista.alto}
                          width={vista.ancho * 3} height={vista.alto * 3}
                          fill={`url(#grid-${uid})`} />

                    {/* La ORTOFOTO, encima de la retícula (una foto no necesita
                        la cuadrícula para dar la escala: están las cotas) y
                        debajo de todo lo demás. Sin filtro de tema: invertida,
                        un tejado rojo saldría azul, y lo que se mira aquí es
                        precisamente de qué color y de qué forma es. */}
                    {!es3d && orto?.teselas && (
                        <Ortofoto teselas={orto.teselas} onCarga={alCargarTesela} />
                    )}

                    {!es3d && <Contexto contexto={plano.contexto} sobreFoto={!!orto?.teselas} />}

                    {/* Los CUERPOS del edificio, DEBAJO de los muros: se pinta
                        primero porque en un SVG manda el último, y las paredes
                        tienen que seguir siendo lo que se pulsa. Aquí solo se
                        recoge lo que pasa POR DENTRO del cuerpo, que hoy no
                        hacía nada.

                        No en 3D: allí el volumen ya son las caras, y un relleno
                        más encima solo taparía las paredes del fondo. */}
                    {!es3d && !dibujando && (
                        <Cuerpos cuerpos={cuerposAqui} sobre={cuerpoSobre} tam={tam}
                                 rotulos={colocados?.cuerpos}
                                 onSobre={setCuerpoSobre}
                                 onPulsar={(id) => { if (!arrastrado.current) onCuerpo?.(id); }} />
                    )}

                    {es3d ? (
                        <>
                            {/* El SUELO de verdad bajo el edificio: la misma
                                ortofoto, puesta en el plano z = 0 con la MISMA
                                proyección que las paredes. Es lo que convierte
                                la axonometría en algo que se reconoce: la casa
                                levantada sobre su parcela, con la calle y el
                                patio donde están. */}
                            {orto?.teselas && (
                                <OrtofotoSuelo teselas={orto.teselas} proy={proy}
                                               onCarga={alCargarTesela} />
                            )}
                            <Suelo contexto={plano.contexto} proy={proy} />
                            {caras.map(f => (
                                <path key={f.key} d={f.d} fill={f.fill} stroke={f.stroke}
                                      strokeWidth={0.05} strokeLinejoin="round"
                                      opacity={f.op}
                                      className={f.asa ? 'cursor-grab' : 'cursor-pointer'}
                                      onClick={() => pulsar(f.id)}
                                      onPointerDown={f.asa
                                          ? () => { asaPulsada.current = f.asa; }
                                          : undefined}
                                      onPointerMove={enPared(muros[f.id] || { id: f.id },
                                                             f.asa ? f.asa.i : null)} />
                            ))}
                            {etiquetasPlanta(capas, murosDe, alturaPlanta, proy).map(r => (
                                <text key={r.texto} x={r.x} y={r.y} fontSize={tam * 0.9}
                                      fontWeight={800} fill="var(--text-secondary)"
                                      style={{ pointerEvents: 'none', letterSpacing: '0.06em' }}>
                                    {r.texto}
                                </text>
                            ))}
                        </>
                    ) : (
                        <>
                            {capa2d.map(m => (
                                <Muro key={m.id} m={m} uid={uid}
                                      grosor={grosorDe(m)} color={colorDe(m)}
                                      trama={tramaDe(m)} estado={estadoDe(m)}
                                      seleccionada={m.id === sel}
                                      candidata={!entrada && esCandidata(m)}
                                      enfocada={m.id === foco}
                                      entrada={m.id === entrada}
                                      cambia={!!m.cambia} />
                            ))}

                            {/* Los HUECOS, encima del muro: la ventana lo abre. */}
                            <g style={{ pointerEvents: 'none' }}>
                                {capa2d.flatMap(m => dibujaHuecos(m, grosorDe(m)))}
                            </g>

                            <Cotas lista={colocados ? colocados.cotas : []} tam={tam} />

                            {/* La parte de la CUBIERTA que se reforma: la ya
                                dibujada, con su trama y su m², y la que se está
                                dibujando con la goma elástica hasta el ratón. */}
                            <Cubierta reforma={cubierta}
                                      vertices={dibujarCubierta ? vertices : []}
                                      cursor={dibujarCubierta ? cursor : null}
                                      uid={uid} tam={tam} />

                            {/* El CONTORNO DE LA VIVIENDA: el ya medido y el que
                                se está dibujando. */}
                            <Recorte recorte={recorte}
                                     vertices={dibujarRecorte ? vertices : (contornoMovil?.pts || [])}
                                     cerrado={!dibujarRecorte && !!contornoMovil?.cerrado}
                                     dedo={!dibujarRecorte && !!contornoMovil?.pts?.length}
                                     cursor={dibujarRecorte ? cursor : null} tam={tam} />

                            {/* Lo que NO es vivienda en esta planta: las zonas
                                ya restadas y la que se está dibujando. */}
                            <Zonas zonas={zonas}
                                   vertices={dibujarZona ? vertices : []}
                                   cursor={dibujarZona ? cursor : null} uid={uid} tam={tam}
                                   fantasma={dibujarCroquis || !!croquisMovil}
                                   rotulos={colocados?.zonas} />

                            {/* El CROQUIS a mano alzada: las manchas pintadas y
                                la que se está pintando. */}
                            <Croquis trazos={dibujarCroquis || croquisMovil ? croquis : []}
                                     lapiz={lapiz || croquisMovil?.enCurso?.pts || null}
                                     uso={lapiz ? usoCroquis : (croquisMovil?.enCurso?.uso || usoCroquis)}
                                     dedo={!lapiz && croquisMovil?.enCurso?.pts?.length > 1}
                                     tam={tam} rotulos={colocados?.croquis} />

                            {rotulos.map(r => (
                                <g key={r.id} style={{ pointerEvents: 'none' }}>
                                    {/* El papel se ajusta al TEXTO. Era ancho fijo
                                        (3,4 em, o sea cuatro caracteres) y un
                                        nombre puesto a mano se salía por los dos
                                        lados y se montaba sobre el de al lado. */}
                                    <rect x={r.x - r.ancho / 2} y={r.y - tam * 0.96}
                                          width={r.ancho} height={tam * 1.32}
                                          rx={tam * 0.18} fill={PAPEL} opacity={0.88} />
                                    <text x={r.x} y={r.y} fontSize={tam} fontWeight={800}
                                          textAnchor="middle"
                                          fill={r.destacado ? 'var(--text-primary)'
                                                            : 'var(--text-secondary)'}>
                                        {r.texto}
                                    </text>
                                    {/* Una raya del color del TIPO bajo el nombre:
                                        con la cartografía debajo, el trazo del
                                        muro se pierde y el rótulo era lo único
                                        que se leía — y no decía qué era. */}
                                    <rect x={r.x - r.ancho / 2 + tam * 0.18} y={r.y + tam * 0.16}
                                          width={r.ancho - tam * 0.36} height={tam * 0.12}
                                          rx={tam * 0.06}
                                          fill={muros[r.id] ? colorDe(muros[r.id]) : GRIS}
                                          opacity={0.95} />
                                </g>
                            ))}

                            {/* Los EQUIPOS de esta planta: dónde está la caldera
                                que se retira, la máquina nueva, el ACS y la unidad
                                exterior. Encima de los rótulos y sin recoger el
                                ratón: la pared de debajo se sigue pulsando. */}
                            <MarcasEquipos marcas={marcas} tam={tam} papel={PAPEL}
                                           elegido={poniendoEquipo ? equipoEnMano : null} />

                            {/* La ZONA DE PULSACIÓN va la ÚLTIMA y es ancha
                                (hasta 0,9 m): con el dedo en una tablet, apuntar
                                a un trazo de 0,34 m es imposible. Pero un
                                quiebro de 30 cm quedaba TAPADO por las zonas de
                                sus dos vecinas y no había forma de pulsarlo,
                                ni ampliando. Por eso: el ancho acompaña al zoom
                                (`pulsacion`), los extremos van RECTOS (con
                                redondeo, cada pared sobresalía medio ancho por
                                sus dos puntas, justo encima de la de al lado)
                                y se pintan de la más larga a la más CORTA, que
                                queda encima y gana en su trozo. */}
                            <g>
                                {ordenPulsacion(capa2d).map(m => (
                                    <polyline
                                        key={m.id} points={recorrido(m.svg)} fill="none"
                                        stroke="transparent" strokeWidth={pulsacion}
                                        strokeLinecap="butt" strokeLinejoin="round"
                                        className="cursor-pointer"
                                        style={{ outline: 'none' }}
                                        role="button" tabIndex={0}
                                        onFocus={() => setFoco(m.id)}
                                        onBlur={() => setFoco(null)}
                                        aria-label={`${nombreDe(m)}, ${etiquetaTipo(tipoEfectivo(m))}`
                                                    + `, ${m.orientacion}, ${fmt(m.largo)} metros`}
                                        onClick={() => pulsar(m.id)}
                                        onPointerMove={enPared(m)}
                                        onPointerLeave={sencilla ? () => setTip(null) : undefined}
                                        onKeyDown={e => {
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault(); elegir(m.id);
                                            }
                                        }} />
                                ))}
                            </g>

                            {/* Las ASAS de los huecos, encima de la zona de
                                pulsación del muro: si fueran debajo, el
                                arrastre se lo quedaría el plano y la ventana no
                                se movería. Son más altas que el muro porque hay
                                que poder cogerlas con el dedo. */}
                            <g>
                                {capa2d.flatMap(m => colocaHuecos(m).map(c => (
                                    <rect key={`${m.id}-asa${c.i}`}
                                          transform={`translate(${c.p.x} ${c.p.y})`
                                                     + ` rotate(${c.p.ang})`}
                                          x={-c.ancho / 2} y={-asa / 2}
                                          width={c.ancho} height={asa}
                                          fill="transparent" className="cursor-grab"
                                          onPointerDown={() => {
                                              asaPulsada.current = {
                                                  id: m.id, i: c.i, pos: c.pos,
                                                  ancho: c.ancho, L: c.L,
                                                  ...ejeProyectado(m.svg, 0, null),
                                              };
                                          }}
                                          onPointerMove={enPared(m, c.i)}
                                          onClick={() => pulsar(m.id)} />
                                )))}
                            </g>

                            {/* Los TIRADORES de la pared seleccionada, y solo
                                de ella: si cualquier pared se arrastrara sin
                                más, mover el plano con el puntero encima de una
                                la movería sin querer — y eso cambia una
                                superficie que acaba en el certificado. */}
                            <Tiradores muro={capa2d.find(m => m.id === sel)} r={tirador}
                                       onCoger={(a) => { asaPulsada.current = a; }} />

                            {/* La pared que se está dibujando, con su medida a
                                la vista: sin el número, dibujar a ojo es lo
                                mismo que teclear a ojo. */}
                            {trazo && <Trazo trazo={trazo} tam={tam} />}

                            {/* El trazo de la PIZARRA mientras se dibuja, del
                                color de lo que se está dibujando. */}
                            {trazoPizarra && trazoPizarra.length > 0 && (
                                <TrazoPizarra pts={trazoPizarra} tam={tam}
                                              color={colorDeLapiz(lapizPizarra)} />
                            )}

                            {/* Lo que CAMBIÓ al volver a medir (paredes nuevas o
                                renombradas), resaltado mientras la ventana lo dice
                                (`cambiosAlMedir.js`): si no, aparecían en silencio. */}
                            {plano.cambiosMedida && (() => {
                                const ids = paredesResaltadas(plano.cambiosMedida);
                                return murosDe(planta).filter(w => ids.has(w.id)).map(w => (
                                    <polyline key={`cambio-${w.id}`} className="animate-pulse"
                                              points={w.svg.map(([x, y]) => `${x},${y}`).join(' ')}
                                              fill="none" stroke="var(--brand-primary)"
                                              strokeWidth={tam * 1.4} strokeLinecap="round"
                                              opacity="0.5" pointerEvents="none" />
                                ));
                            })()}

                            {/* Lo que acaba de tocar el ASISTENTE (paredes y huecos),
                                resaltado unos segundos: si no, el cambio no se veía.
                                Un HALO FINO del color de marca que se desvanece
                                (`.halo-cambio` en index.css): dice QUÉ ha cambiado
                                sin tapar la pared ni sus cotas (2026-11-30; antes,
                                aros gruesos que tapaban el plano). */}
                            {resaltar && murosDe(planta).map(w => {
                                const pared = resaltar.paredes?.has?.(w.id);
                                const huecos = resaltar.huecos?.size
                                    ? colocaHuecos(w).filter(c => resaltar.huecos.has(c.h.uid)) : [];
                                if (!pared && !huecos.length) return null;
                                return (
                                    <g key={`asis-${w.id}-${resaltar.at || 0}`} className="halo-cambio" pointerEvents="none">
                                        {pared && (
                                            <polyline points={w.svg.map(([x, y]) => `${x},${y}`).join(' ')}
                                                      fill="none" stroke="var(--brand-primary)"
                                                      strokeWidth={grosorDe(w) + tam * 0.45}
                                                      strokeLinecap="round" strokeLinejoin="round"
                                                      opacity="0.32" />
                                        )}
                                        {/* El hueco, marcado SOBRE su tramo de muro (sin
                                            aros: dos ventanas juntas eran dos círculos
                                            que tapaban la pared y sus cotas). */}
                                        {huecos.map(c => {
                                            const a = at(w.svg, Math.max(0, c.L * c.pos - c.ancho / 2));
                                            const b = at(w.svg, Math.min(c.L, c.L * c.pos + c.ancho / 2));
                                            return (
                                                <line key={c.h.uid} x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                                                      stroke="var(--brand-primary)" strokeLinecap="butt"
                                                      strokeWidth={grosorDe(w) + tam * 0.3} opacity="0.6" />
                                            );
                                        })}
                                    </g>
                                );
                            })}

                            {/* La pared a la que va la ventana que se arrastra. */}
                            {soltando?.id && (() => {
                                const w = murosDe(planta).find(x => x.id === soltando.id);
                                return w ? (
                                    <polyline points={w.svg.map(([x, y]) => `${x},${y}`).join(' ')}
                                              fill="none" stroke="var(--brand-primary)"
                                              strokeWidth={tam * 1.1} strokeLinecap="round"
                                              opacity="0.45" pointerEvents="none" />
                                ) : null;
                            })()}
                        </>
                    )}
                </svg>

                {(soltando || avisoSuelta) && !es3d && (
                    <p className={`pointer-events-none absolute z-10 rounded-lg px-3 py-2
                                   text-[11.5px] font-semibold shadow
                                   ${sencilla ? 'bottom-16 left-1/2 max-w-[60%] -translate-x-1/2' : 'bottom-3 left-3 right-3'}
                                   ${soltando ? 'bg-black/75 text-white'
                                     : avisoSuelta.ok ? 'bg-emerald-600/90 text-white' : 'bg-amber-500/95 text-black'}`}>
                        {soltando
                            ? (soltando.id
                                ? `${soltando.clic ? 'Haz clic' : 'Suelta'} para poner la ${soltando.tipo} en ${(nombreRotulo || nombreDe)(muros[soltando.id] || { id: soltando.id })}`
                                : `Acércate a una pared para poner la ${soltando.tipo}`)
                            : avisoSuelta.texto}
                    </p>
                )}

                {/* La LEYENDA, plegada en la esquina del propio plano
                    (2026-10-29): debajo de las tarjetas quedaba fuera de la
                    vista, justo cuando se miraba el plano. Arriba a la derecha:
                    abajo están la brújula y la atribución de la ortofoto. */}
                {!sencilla && <LeyendaFlotante es3d={es3d} />}

                {es3d && (
                    <Brujula proy={proy} sitio={sencilla ? 'bottom-[60px] right-3' : undefined}
                             onNorte={() => setCamara(c => ({ ...c, az: 0 }))} />
                )}

                {/* De quién es la foto —lo pide su licencia, CC BY 4.0— y cómo
                    va la carga. Abajo a la derecha: la brújula está a la
                    izquierda. */}
                {orto?.teselas && (
                    <AtribucionOrtofoto total={orto.teselas.length} carga={carga}
                                        vuelo={infoVuelo}
                                        sitio={sencilla ? 'bottom-3 left-1/2 -translate-x-1/2' : undefined} />
                )}

                {/* Bajo el ratón puede haber una pared o un HUECO de esa
                    pared, y lo que se pregunta no es lo mismo: de la pared, qué
                    es y si le queda algo; del hueco, cuál es y cuánto mide —
                    más que se puede arrastrar, que si no nadie lo prueba. */}
                {hover && (tip.h != null && (hover.huecos || [])[tip.h] ? (
                    <GloboHueco h={hover.huecos[tip.h]} pared={nombreDe(hover)} tip={tip} />
                ) : sencilla ? null : (
                    <Globo m={hover} tip={tip}
                           clase={estadoDe(hover) === 'falta' ? 'text-white/45'
                               : CLASE_TIPO[tipoEfectivo(hover)] || 'text-white/45'}
                           tipo={etiquetaTipo(tipoEfectivo(hover))}
                           estado={estadoDe(hover)} />
                ))}
                {/* La ficha flotante de la pared ELEGIDA (vista sencilla): su
                    nombre y lo frecuente (+ Ventana · + Puerta), junto a ella. */}
                {sitioFicha && (
                    <div className="absolute z-20 -translate-x-1/2 -translate-y-1/2"
                         style={{ left: sitioFicha.x, top: sitioFicha.y }}>
                        {fichaSel(murosSel)}
                    </div>
                )}
            </div>

            {!sencilla && <AyudaDibujo dibujando={dibujando} dibujandoCubierta={dibujarPoligono && !es3d} />}
            </div>
        </div>
    );
}

/** El punto que queda a MEDIO recorrido de una polilínea (en metros). */
function puntoMedio(pts = []) {
    if (pts.length < 2) return pts[0] || [0, 0];
    const largos = pts.slice(1).map((q, i) => Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]));
    let resto = largos.reduce((a, b) => a + b, 0) / 2;
    for (let i = 0; i < largos.length; i++) {
        if (resto <= largos[i] || i === largos.length - 1) {
            const t = largos[i] ? Math.min(1, resto / largos[i]) : 0;
            return [pts[i][0] + (pts[i + 1][0] - pts[i][0]) * t, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * t];
        }
        resto -= largos[i];
    }
    return pts[0];
}

//: Los ESCALONES de la barra de mandos, del más rico al más corto:
//:   0 · todo con su rótulo;
//:   1 · el encuadre pasa a iconos (− + ⤢ ⊕) y los fondos pierden el glifo;
//:   2 · la Pizarra y la Pared nueva, a icono;
//:   3 · Google, a icono;
//:   4 · los fondos, a glifo (▦ ◩).
//: Se elige el más rico que CABE en una fila, MIDIENDO (no con anchos escritos a
//: mano: el día que se añada un botón, se seguiría saliendo). Medido el
//: 08/10/2026 en 2D con todo a la vista y sin modo encendido: 736, 541, 399,
//: 349 y 252 px.
const ULTIMO_ESCALON = 4;

//: El ANCHO de un elemento, medido y al día. Tailwind 3 no tiene container
//: queries, y lo que decide cómo cabe la barra es el ancho de SU tarjeta, no el
//: de la pantalla. `useLayoutEffect` para medir ANTES de pintar: con un efecto
//: normal saldría un fotograma con la barra entera desbordada.
function useAncho(ref) {
    const [ancho, setAncho] = useState(0);
    useLayoutEffect(() => {
        const el = ref.current;
        if (!el) return undefined;
        const medir = () => setAncho(Math.round(el.getBoundingClientRect().width));
        medir();
        if (typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(medir);
        ro.observe(el);
        return () => ro.disconnect();
    }, [ref]);
    return ancho;
}

//: Lo que ocuparía un grupo de botones EN UNA FILA: cada hijo con su contenido
//: entero (`scrollWidth`: un rótulo recortado con puntos suspensivos cuenta
//: entero) más los huecos entre ellos. Da igual que ahora esté partido en dos.
function anchoEnUnaFila(el) {
    const hijos = [...el.children];
    const hueco = parseFloat(getComputedStyle(el).columnGap) || 0;
    return hijos.reduce((s, h) => s + Math.max(h.getBoundingClientRect().width, h.scrollWidth), 0)
        + hueco * Math.max(0, hijos.length - 1);
}

/**
 * La cabecera del plano: qué se está viendo, y los mandos para verlo.
 *
 * ⚠️ LA BARRA SE MIDE POR SU TARJETA, no por la pantalla. Con «Las dos» una
 * pantalla de 1920 px deja ~470 px por plano y los nueve botones con su rótulo
 * entero piden ~800: se salían de la tarjeta, pisaban los de la de al lado y,
 * con una pared elegida, el «Al exterior» del panel (medido el 08/10/2026:
 * «Google» se salía 136 px a 1920 y 196 px a 1280; y los rótulos se partían en
 * dos líneas dentro de botones de 28 px). Ahora se acorta por escalones, como
 * la barra de herramientas de un programa de CAD: primero lo que tiene un
 * icono universal (zoom, encuadre), luego las herramientas de dibujo (con su
 * nombre en `title` y `aria-label`), luego Google, al final los fondos — que
 * son lo que menos se reconoce por un glifo. Lo que NO se acorta nunca es un
 * modo ENCENDIDO: «Suelta de pared a pared» es la instrucción del gesto, no un
 * rótulo — y como ocupa, son los DEMÁS los que bajan de escalón mientras dura.
 * Si la barra saltara de fila al pulsar «Pared nueva», el plano bajaría 36 px
 * justo cuando se va a empezar a dibujar en él. Y si ni en el último escalón
 * cabe, entonces sí salta de fila, alineada a la derecha.
 */
function Controles({ titulo, subtitulo, es3d, onGirar, dibujando, onDibujar, corto,
                     pizarra = false, onPizarra = null, equipos = false, onEquipos = null,
                     onZoom, onEncuadrar, puedeAlejar, entorno, onEntorno,
                     catastro, onCatastro, trayendoCatastro, falloCatastro,
                     satelite, onSatelite, avisoSatelite, enlaces = [] }) {
    const ref = useRef(null);
    const grupoRef = useRef(null);
    const ancho = useAncho(ref);
    //: El escalón se vuelve a buscar desde el más rico cada vez que cambia algo
    //: que cambia lo que ocupa la barra (el ancho, un modo, un aviso…): eso se
    //: decide AL PINTAR, sin efecto, comparando con la firma de la última
    //: búsqueda. Y se baja de uno en uno mientras no quepa, midiendo en un
    //: `useLayoutEffect`: todo antes de pintar, en pantalla solo se ve el último.
    const firma = [ancho, es3d, dibujando, corto, pizarra, equipos, entorno, puedeAlejar,
                   trayendoCatastro, !!falloCatastro, !!(satelite && avisoSatelite),
                   !!onCatastro, !!onSatelite, !!onPizarra, !!onEquipos, !!onDibujar,
                   enlaces.length > 0].join('|');
    const [ajuste, setAjuste] = useState({ firma, escalon: 0 });
    if (ajuste.firma !== firma) setAjuste({ firma, escalon: 0 });
    const escalon = ajuste.firma === firma ? ajuste.escalon : 0;
    useLayoutEffect(() => {
        const raiz = ref.current, grupo = grupoRef.current;
        if (!raiz || !grupo || escalon >= ULTIMO_ESCALON) return;
        const cabe = anchoEnUnaFila(grupo) <= raiz.getBoundingClientRect().width + 0.5;
        // Medir y corregir ANTES de pintar es justo para lo que está el layout
        // effect: el render en cascada es el que se quiere, y no llega a verse.
        // eslint-disable-next-line react-hooks/set-state-in-effect
        if (!cabe) setAjuste(a => (a.firma === firma ? { firma, escalon: escalon + 1 } : a));
    }, [firma, escalon]);
    const vistaCorta = escalon >= 1;
    const iconos = escalon >= 2;
    const googleCorto = escalon >= 3;
    const fondoCorto = escalon >= 4;
    //: El rótulo de un FONDO en cada escalón; el aviso (⚠) se ve en todos.
    const rotuloFondo = (glifo, nombre, aviso) =>
        (fondoCorto ? glifo : vistaCorta ? nombre : `${glifo} ${nombre}`) + (aviso ? ' ⚠' : '');
    const avisoCatastro = !!falloCatastro && !trayendoCatastro;
    const avisoFoto = !!(satelite && avisoSatelite);
    return (
        <div ref={ref} className="mb-2 flex flex-wrap items-center gap-x-3 gap-y-2">
            <b className="text-[13px] font-black tracking-wide">{titulo}</b>
            <span className="text-[11px] tabular-nums text-white/35">{subtitulo}</span>

            {/* El conmutador 2D/3D NO está aquí: es de la PANTALLA, no de esta
                tarjeta —en 3D se funden en un solo dibujo— y repetido en cada
                planta parecía que se podía tener una en planta y otra en
                axonometría. Vive en la barra de arriba, junto al selector de
                plantas, que es la otra mitad de la misma pregunta: qué se ve.

                `min-w-0` + `flex-wrap`: sola en su fila, la barra encoge hasta el
                ancho de la tarjeta y reparte los botones en dos filas antes que
                salirse; sin `min-w-0` no bajaría del botón más ancho. */}
            <div ref={grupoRef}
                 className={`ml-auto flex min-w-0 flex-wrap items-center justify-end
                             ${vistaCorta ? 'gap-1' : 'gap-1.5'}`}>
                {/* Girar de 45 en 45: son las cuatro esquinas del edificio, que
                    es como se mira un modelo cuando no se quiere apuntar con el
                    ratón — y en una tablet es la única forma de girarlo sin
                    perder la pared que se estaba mirando. */}
                {/* Dibujar una pared es un MODO: arrastrar sobre el plano ya
                    significa moverlo, y no puede significar dos cosas según
                    dónde se empiece. Solo en planta — una pared se coloca
                    sobre la cartografía, que es lo que dice dónde está de
                    verdad, y eso es un plano. */}
                {/* La PIZARRA: un lápiz para decir cómo es la vivienda —qué es
                    cada pared, dónde están las ventanas y las puertas— rayando
                    encima del plano. Con el dedo en una tablet o con el ratón. */}
                {!es3d && onPizarra && (
                    <Boton onClick={() => onPizarra(!pizarra)} activo={pizarra}
                           aria-pressed={!!pizarra}
                           cuadrado={iconos && !pizarra}
                           etiqueta={iconos && !pizarra ? 'Pizarra' : undefined}
                           title="Pizarra: dibujar a mano alzada cómo es la vivienda —muros,
                                  medianeras, particiones, ventanas y puertas.">
                        {pizarra ? '✏️ Pizarra · cerrar' : iconos ? '✏️' : '✏️ Pizarra'}
                    </Boton>
                )}
                {/* Los EQUIPOS: dónde está la caldera que se retira y dónde van
                    la máquina nueva, el ACS y la unidad exterior (también en la
                    cubierta). La tira del modo la pinta la vista, una vez. */}
                {!es3d && onEquipos && !pizarra && (
                    <Boton onClick={() => onEquipos(!equipos)} activo={equipos}
                           aria-pressed={!!equipos}
                           cuadrado={iconos && !equipos}
                           etiqueta={iconos && !equipos ? 'Equipos' : undefined}
                           title="Equipos: marcar en el plano dónde está la caldera actual y dónde van
                                  el equipo nuevo, el depósito de ACS y la unidad exterior (también en
                                  la cubierta).">
                        {equipos ? '📍 Equipos · cerrar' : iconos ? '📍' : '📍 Equipos'}
                    </Boton>
                )}
                {!es3d && onDibujar && !pizarra && !equipos && (
                    <Boton onClick={() => onDibujar(!dibujando)} activo={dibujando}
                           aria-pressed={!!dibujando}
                           cuadrado={iconos && !dibujando}
                           etiqueta={iconos && !dibujando ? 'Pared nueva' : undefined}
                           title="Pared nueva: arrastra de una pared a otra.
                                  Para una pared corta, amplía antes con la rueda: los
                                  tiradores no crecen con el zoom.">
                        {dibujando ? (corto ? '✎ Muy corta · vuelve a intentarlo'
                                            : '✎ Suelta de pared a pared')
                                   : iconos ? <IconoPared /> : '✎ Pared nueva'}
                    </Boton>
                )}
                {es3d && onGirar && (
                    <>
                        <Boton onClick={() => onGirar(45)} etiqueta="Girar a la izquierda"
                               title="Girar el edificio a la izquierda (45°)" cuadrado>⟲</Boton>
                        <Boton onClick={() => onGirar(-45)} etiqueta="Girar a la derecha"
                               title="Girar el edificio a la derecha (45°)" cuadrado>⟳</Boton>
                    </>
                )}
                {/* El ENCUADRE, en un grupo: alejar, acercar, volver al de
                    partida y —en planta— el del entorno. Son la misma pregunta
                    (cuánto se ve) y los dos encuadres del motor van juntos. */}
                <Grupo etiqueta="Encuadre y zoom">
                    <BotonGrupo onClick={() => onZoom(ZOOM.boton)} etiqueta="Alejar"
                                title="Alejar" signo>−</BotonGrupo>
                    <BotonGrupo onClick={() => onZoom(1 / ZOOM.boton)} etiqueta="Acercar"
                                title="Acercar" signo>+</BotonGrupo>
                    <BotonGrupo onClick={onEncuadrar} etiqueta="Encuadrar" signo={vistaCorta}
                                title={es3d ? 'Encuadrar: volver a la vista de partida, encuadre y giro'
                                            : 'Encuadrar: volver al encuadre del motor'}>
                        {vistaCorta ? '⤢' : 'Encuadrar'}
                    </BotonGrupo>
                    {puedeAlejar && (
                        <BotonGrupo onClick={() => onEntorno?.(!entorno)} activo={entorno}
                                    aria-pressed={!!entorno} signo={vistaCorta}
                                    etiqueta={entorno ? 'Acercar a la casa' : 'Ver el entorno'}
                                    title={entorno ? 'Acercar: volver a la casa'
                                        : 'Ver el entorno: los edificios de al lado, para comprobar '
                                          + 'contra qué da cada pared'}>
                            {vistaCorta ? (entorno ? '⊙' : '⊕')
                                        : (entorno ? '⊙ Acercar' : '⊕ Ver el entorno')}
                        </BotonGrupo>
                    )}
                </Grupo>
                {/* Los FONDOS del plano, en UN grupo porque son UNA pregunta: qué
                    hay debajo de las paredes. Son excluyentes —la cartografía es
                    un papel opaco y taparía la foto; encender uno apaga el otro,
                    lo decide la vista— y pulsar el encendido lo apaga: no tener
                    fondo también vale. */}
                {(onCatastro || onSatelite) && (
                    <Grupo etiqueta="Fondo del plano">
                        {onCatastro && (
                            <BotonGrupo onClick={() => onCatastro(!catastro)} activo={catastro}
                                        aria-pressed={!!catastro} etiqueta="Catastro"
                                        signo={fondoCorto && !avisoCatastro && !trayendoCatastro}
                                        title={falloCatastro
                                            || 'Catastro: la cartografía del Catastro debajo del plano, '
                                               + 'en su sitio exacto'}>
                                {trayendoCatastro ? 'Trayendo…' : rotuloFondo('▦', 'Catastro', avisoCatastro)}
                            </BotonGrupo>
                        )}
                        {onSatelite && (
                            <BotonGrupo onClick={() => onSatelite(!satelite)} activo={satelite}
                                        aria-pressed={!!satelite} etiqueta="Satélite"
                                        signo={fondoCorto && !avisoFoto}
                                        title={avisoSatelite
                                            || 'Satélite: la ortofoto del PNOA (IGN) debajo del plano: '
                                               + 'tejados, patios, piscinas y lo construido que no consta '
                                               + 'en Catastro'}>
                                {rotuloFondo('◩', 'Satélite', avisoFoto)}
                            </BotonGrupo>
                        )}
                    </Grupo>
                )}
                {enlaces.length > 0 && <MenuMapas enlaces={enlaces} corto={googleCorto} />}
            </div>
        </div>
    );
}

/**
 * Vivienda y cubierta de una planta, PLEGADAS en una línea (2026-10-29): lo que
 * hay, no los mandos. Pulsarla abre las dos tiras de siempre.
 */
function ResumenTiras({ zonas = [], recorte, cubierta, lucernarios, propuesta, onAbrir }) {
    const partes = [];
    for (const z of zonas) {
        partes.push(`${ETIQUETA_USO_ZONA[z.uso] || 'No habitable'} fuera ${fmt(z.area_real ?? z.area_m2 ?? 0)} m²`
                    + (z.aplicada === false ? ' (sin aplicar)' : ''));
    }
    if (recorte) partes.push('adosado delimitado');
    if (!zonas.length && !recorte) partes.push('toda vivienda');
    if (cubierta) {
        partes.push(cubierta.entera ? 'la cubierta CAMBIA entera'
            : cubierta.poligono ? 'parte de la cubierta CAMBIA' : 'cubierta se conserva');
    }
    if (lucernarios) partes.push(`${lucernarios} ${lucernarios === 1 ? 'lucernario' : 'lucernarios'}`);
    return (
        <button type="button" onClick={onAbrir}
                title="Abrir: zonas que no son vivienda, croquis, adosado, cubierta y lucernarios"
                className="mb-1.5 flex min-h-[30px] w-full min-w-0 items-center gap-2 rounded-lg border
                           border-white/[0.07] bg-white/[0.02] px-2.5 text-left hover:border-white/20">
            <span className={CLASE_ETIQUETA}>Vivienda · cubierta</span>
            {/* `w-0 flex-1`: sin ancho propio, el texto NO cuenta para el ancho
                mínimo de la tarjeta (con solo `truncate` la ensanchaba 177 px a
                1280 y pisaba la de al lado); entero va en `title`. */}
            <span className="w-0 min-w-0 flex-1 truncate text-[11px] text-white/65"
                  title={partes.join(' · ')}>{partes.join(' · ')}</span>
            {propuesta > 0 && <span className="shrink-0 text-[11px] text-amber-200">✨ croquis propuesto</span>}
            <span className="shrink-0 text-[10.5px] font-bold text-white/45">✎ Cambiar</span>
        </button>
    );
}

/**
 * Los mandos de TODO el plano, una vez, en la barra «Ver» (2026-10-29): los
 * Equipos (su tira ya iba una vez sobre las plantas), el FONDO —Catastro o
 * Satélite, que ya eran de la pantalla y no de una tarjeta: encender uno en la
 * baja lo encendía en la primera— y Google. Mismas piezas que la barra de cada
 * plano; aquí no hace falta acortarlas, la barra «Ver» va a todo el ancho.
 */
export function MandosComunes({ es3d, equipos, onEquipos, catastro, onCatastro, trayendoCatastro,
                                falloCatastro, satelite, onSatelite, georef, lienzo }) {
    const avisoSatelite = useMemo(
        () => (satelite && georef ? teselasOrtofoto(georef)?.aviso || null : null), [satelite, georef]);
    const enlaces = useMemo(() => {
        if (!georef || !(lienzo?.ancho > 0)) return [];
        return enlacesMapas(lienzoALatLon(georef, lienzo.ancho / 2, lienzo.alto / 2));
    }, [georef, lienzo]);
    const avisoCatastro = !!falloCatastro && !trayendoCatastro;
    return (
        <div className="ml-auto flex flex-wrap items-center justify-end gap-1.5">
            {!es3d && onEquipos && (
                <Boton onClick={() => onEquipos(!equipos)} activo={equipos} aria-pressed={!!equipos}
                       title="Equipos: marcar en el plano dónde está la caldera actual y dónde van
                              el equipo nuevo, el depósito de ACS y la unidad exterior (también en
                              la cubierta).">
                    {equipos ? '📍 Equipos · cerrar' : '📍 Equipos'}
                </Boton>
            )}
            {((!es3d && onCatastro) || (georef && onSatelite)) && (
                <Grupo etiqueta="Fondo del plano">
                    {!es3d && onCatastro && (
                        <BotonGrupo onClick={() => onCatastro(!catastro)} activo={catastro}
                                    aria-pressed={!!catastro} etiqueta="Catastro"
                                    title={falloCatastro
                                        || 'Catastro: la cartografía del Catastro debajo del plano, en su sitio exacto'}>
                            {trayendoCatastro ? 'Trayendo…' : `▦ Catastro${avisoCatastro ? ' ⚠' : ''}`}
                        </BotonGrupo>
                    )}
                    {georef && onSatelite && (
                        <BotonGrupo onClick={() => onSatelite(!satelite)} activo={satelite}
                                    aria-pressed={!!satelite} etiqueta="Satélite"
                                    title={avisoSatelite
                                        || 'Satélite: la ortofoto del PNOA (IGN) debajo del plano: tejados, '
                                           + 'patios, piscinas y lo construido que no consta en Catastro'}>
                            {`◩ Satélite${avisoSatelite ? ' ⚠' : ''}`}
                        </BotonGrupo>
                    )}
                </Grupo>
            )}
            {enlaces.length > 0 && <MenuMapas enlaces={enlaces} />}
        </div>
    );
}

/**
 * «Ver en Google»: el mismo edificio en los visores de fuera. Lo que dan y el
 * plano no: el 3D fotogramétrico y, sobre todo, el Street View — la FACHADA,
 * que desde arriba no se ve y es donde están las ventanas que hay que medir.
 *
 * Son ENLACES y no una capa: las imágenes de Google no se pueden poner debajo
 * de un plano propio sin su API de pago. Se abren en otra pestaña (`noopener`:
 * sin él comparte proceso con esta, y un Google Earth cargando la frena).
 */
function MenuMapas({ enlaces, corto = false }) {
    const [abierto, setAbierto] = useState(false);
    const ref = useRef(null);
    useEffect(() => {
        if (!abierto) return undefined;
        const fuera = (e) => { if (!ref.current?.contains(e.target)) setAbierto(false); };
        const esc = (e) => { if (e.key === 'Escape') setAbierto(false); };
        document.addEventListener('pointerdown', fuera);
        document.addEventListener('keydown', esc);
        return () => {
            document.removeEventListener('pointerdown', fuera);
            document.removeEventListener('keydown', esc);
        };
    }, [abierto]);
    return (
        <div ref={ref} className="relative flex shrink-0">
            {/* En una tarjeta estrecha queda la flecha sola: es el último
                escalón de la barra, y lo que dice va en `title` y `aria-label`. */}
            <Boton onClick={() => setAbierto(a => !a)} activo={abierto}
                   aria-expanded={abierto} cuadrado={corto}
                   etiqueta={corto ? 'Ver en Google' : undefined}
                   title="Google: abrir este edificio en Google Maps, Street View o Google Earth">
                {corto ? '↗' : '↗ Google'}
            </Boton>
            {abierto && (
                <div className="absolute right-0 top-8 z-30 w-72 max-w-[calc(100vw-2rem)] overflow-hidden
                                rounded-xl border border-white/10 bg-bkg-surface shadow-2xl">
                    {enlaces.map(e => (
                        <a key={e.id} href={e.href} target="_blank" rel="noopener noreferrer"
                           onClick={() => setAbierto(false)}
                           className="block border-b border-white/[0.06] px-3 py-2.5 last:border-b-0
                                      hover:bg-white/[0.05]">
                            <span className="block text-[12px] font-bold text-white/85">
                                {e.etiqueta} <span className="text-white/35">↗</span>
                            </span>
                            <span className="block text-[11px] text-white/50">{e.detalle}</span>
                        </a>
                    ))}
                </div>
            )}
        </div>
    );
}

//: `whitespace-nowrap`: en un botón de 28 px de alto un rótulo partido en dos
//: líneas («PARED / NUEVA») se sale por arriba y por abajo. Un rótulo largo se
//: CORTA con puntos suspensivos (`truncate` + `min-w-0`) antes que salirse de
//: la tarjeta. `etiqueta` es el nombre para quien no ve el icono (lector de
//: pantalla); lo demás (`aria-pressed`, `aria-expanded`) pasa tal cual.
function Boton({ onClick, title, etiqueta, activo, cuadrado, children, ...resto }) {
    return (
        <button type="button" onClick={onClick} title={title} aria-label={etiqueta} {...resto}
                className={`h-7 whitespace-nowrap rounded-lg border transition-colors
                            ${cuadrado
                                ? 'w-7 shrink-0 text-[15px] font-bold leading-none'
                                : 'min-w-0 max-w-full truncate px-2.5 text-[10px] font-bold uppercase tracking-wider'}
                    ${activo ? 'border-brand/50 bg-brand/15 text-brand'
                             : 'border-white/10 text-white/45 hover:border-white/30 hover:text-white/80'}`}>
            {children}
        </button>
    );
}

//: Mandos PEGADOS en un solo grupo (el encuadre; los fondos del plano): se
//: leen como una herramienta, que es lo que son, y ocupan menos que sueltos.
//: El grupo mide de alto lo mismo que un botón suelto (28 px), así que la barra
//: no baila al pasar de un escalón a otro.
function Grupo({ etiqueta, children }) {
    return (
        <div role="group" aria-label={etiqueta}
             className="flex h-7 shrink-0 items-stretch gap-0.5 rounded-lg border border-white/10 p-0.5">
            {children}
        </div>
    );
}

//: Un mando DENTRO de un grupo. `signo`: un solo carácter (−, +, ⤢, ▦…), cuadrado
//: y a 15 px, como los cuadrados sueltos.
function BotonGrupo({ onClick, title, etiqueta, activo, signo, children, ...resto }) {
    return (
        <button type="button" onClick={onClick} title={title} aria-label={etiqueta} {...resto}
                className={`whitespace-nowrap rounded-md transition-colors
                            ${signo ? 'w-[22px] text-[15px] font-bold leading-none'
                                    : 'px-2 text-[10px] font-bold uppercase tracking-wider'}
                    ${activo ? 'bg-brand/15 text-brand'
                             : 'text-white/45 hover:bg-white/[0.06] hover:text-white/80'}`}>
            {children}
        </button>
    );
}

//: El icono de «Pared nueva»: la herramienta LÍNEA de un CAD, un tramo con sus
//: dos extremos. El ✎ del rótulo largo, solo, era el mismo lápiz que el ✏️ de
//: la Pizarra que tiene al lado, y dos lápices juntos no dicen cuál es cuál.
function IconoPared() {
    return (
        <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true" className="mx-auto block">
            <line x1="3.5" y1="12.5" x2="12.5" y2="3.5" stroke="currentColor" strokeWidth="1.6" />
            <circle cx="3.5" cy="12.5" r="2" fill="currentColor" />
            <circle cx="12.5" cy="3.5" r="2" fill="currentColor" />
        </svg>
    );
}

/**
 * Un muro, en tres capas sobre la MISMA polilínea.
 *
 * 1. el halo de la seleccionada, por fuera;
 * 2. el borde, del color de su tipo, con el grosor real del muro;
 * 3. la trama a 45°, un pelo más estrecha — y esos 0,05 m que quedan a cada
 *    lado son la orla que hace que se lea como un muro de doble línea.
 *
 * Y encima, si la medida está por confirmar, la línea de puntos ámbar por el
 * eje: el color ya dice QUÉ es la pared, así que el estado necesitaba su propia
 * señal.
 */
function Muro({ m, uid, grosor, color, trama, estado, seleccionada, candidata,
                entrada, enfocada, cambia }) {
    const pts = recorrido(m.svg);
    return (
        <g style={{ pointerEvents: 'none' }}
           className={candidata ? 'animate-pulse' : undefined}>
            {/* Una pared que SE REFORMA lleva una orla ámbar a trazos por
                fuera: en el .cex sale con «- CAMBIA», y eso tiene que verse en
                el plano sin pulsar cada una. */}
            {cambia && estado !== 'fuera' && (
                <polyline points={pts} fill="none" stroke="var(--warning)"
                          strokeWidth={grosor + 0.32} strokeDasharray="0.45 0.3"
                          strokeLinecap="round" strokeLinejoin="round" opacity={0.75} />
            )}
            {(seleccionada || candidata || entrada || enfocada) && (
                <polyline points={pts} fill="none" stroke="var(--success)"
                          strokeWidth={grosor + 0.55}
                          opacity={seleccionada ? 0.3 : enfocada ? 0.45 : 0.22}
                          strokeLinecap="round" strokeLinejoin="round" />
            )}
            {/* Una pared APARTADA se dibuja a trazos y sin trama: sigue ahí
                —hay que poder encontrarla y devolverla— pero no es un muro de
                la envolvente, y un muro macizo dice que sí lo es. */}
            <polyline points={pts} fill="none" stroke={color} strokeWidth={grosor}
                      strokeLinejoin="round"
                      strokeDasharray={estado === 'fuera' ? '0.55 0.4' : undefined}
                      opacity={estado === 'fuera' ? 0.55 : 1} />
            {/* El PAPEL por dentro. Sin esta capa el muro sale macizo: la trama
                se pinta con el mismo color del borde y los huecos del patrón
                dejan ver ese mismo color, así que no se nota. Con ella quedan
                los 0,05 m de orla a cada lado y el muro se lee como la doble
                línea de un plano — y, de paso, la línea de puntos de «medida
                por confirmar» pasa a verse sobre una fachada, que también es
                ámbar. */}
            <polyline points={pts} fill="none" stroke={PAPEL}
                      strokeWidth={Math.max(0.04, grosor - ORLA)} strokeLinejoin="round" />
            {estado !== 'fuera' && (
                <polyline points={pts} fill="none" stroke={`url(#hatch-${trama}-${uid})`}
                          strokeWidth={Math.max(0.04, grosor - ORLA)}
                          strokeLinejoin="round" />
            )}
            {estado === 'dudoso' && (
                <polyline points={pts} fill="none" stroke="var(--warning)"
                          strokeWidth={0.09} strokeDasharray="0.3 0.26" opacity={0.9} />
            )}
        </g>
    );
}

/**
 * Los huecos de un muro, dibujados SOBRE él.
 *
 * El rectángulo del color del papel interrumpe el muro —que es lo que es un
 * hueco en un plano— y encima va el vidrio, o la hoja y su barrido si es puerta.
 *
 * DÓNDE cae cada uno es COSMÉTICO y no viaja al `.cex`: ver `reparto`.
 */
function dibujaHuecos(m, grosor) {
    return colocaHuecos(m).map(({ h, i, p, ancho: a }) => {
        const esPuerta = h.tipo === 'puerta';
        const color = colorHueco(h);
        return (
            <g key={`${m.id}-${i}`} transform={`translate(${p.x} ${p.y}) rotate(${p.ang})`}>
                <rect x={-a / 2} y={-(grosor + 0.06) / 2} width={a} height={grosor + 0.06}
                      fill={PAPEL} />
                {/* Un hueco que SE CAMBIA va recuadrado en ámbar: es el que
                    saldrá como «V1 - CAMBIA». */}
                {h.cambia && (
                    <rect x={-a / 2 - 0.08} y={-(grosor + 0.06) / 2 - 0.08}
                          width={a + 0.16} height={grosor + 0.22} fill="none"
                          stroke="var(--warning)" strokeWidth={0.06} rx={0.05} />
                )}
                <rect x={-a / 2} y={-0.04} width={a} height={0.08} fill={color} />
                {esPuerta && (
                    <path d={`M ${-a / 2} 0 L ${-a / 2} ${-a}`
                             + ` M ${-a / 2} ${-a} A ${a} ${a} 0 0 1 ${a / 2} 0`}
                          fill="none" stroke={color} strokeWidth={0.055} opacity={0.75} />
                )}
            </g>
        );
    });
}

/**
 * Dónde cae cada hueco de un muro: el punto, su ancho y su sitio.
 *
 * Lo comparten el DIBUJO y el ASA que se arrastra, que es lo que garantiza que
 * se agarre exactamente lo que se ve. Un ancho mayor que la pared se recorta:
 * un hueco de cuatro metros en un paño de tres saldría fuera del muro.
 */
function colocaHuecos(m) {
    const L = largo(m.svg);
    if (!L) return [];
    return reparto(m.huecos).map(({ hueco: h, pos, i }) => ({
        h, i, pos, L,
        p: at(m.svg, L * pos),
        ancho: Math.min(Number(h.ancho) || 0.9, L * 0.9),
    }));
}

/**
 * Las cotas de los muros exteriores.
 *
 * Solo los RECTOS: un muro quebrado tiene dos medidas y una sola cota mentiría.
 * Y solo los que pasan de dos metros, más el seleccionado SIEMPRE: en una casa
 * con retranqueos, acotar paños de medio metro llena el plano de números que se
 * pisan y tapan los que se venían a leer.
 *
 * QUÉ cotas y DÓNDE lo decide la pasada de los rótulos (`cotasDelPlano` en
 * `logic/rotulosPlano.js`): las mismas de siempre —ni lo apartado, ni con el
 * entorno a la vista salvo la seleccionada—, pero de dos paredes pegadas y casi
 * iguales va UNA, y la que choca con otro rótulo se escalona hacia fuera o no
 * se pinta. Aquí solo se dibujan.
 */
function Cotas({ lista, tam }) {
    return (
        <g style={{ pointerEvents: 'none' }}>
            {lista.map(({ id, c }) => (
                <g key={id}>
                    <path d={c.d} fill="none" stroke="var(--text-muted)" strokeWidth={0.045} />
                    {/* Papel detrás de la cifra: sobre la cartografía del
                        Catastro, «13,30 m» caía encima de los números de las
                        parcelas y no se leía ninguno de los dos. */}
                    <rect transform={c.tr}
                          x={-(String(c.texto).length * 0.5 * tam * 0.8) / 2 - tam * 0.12}
                          y={-tam * 0.72}
                          width={String(c.texto).length * 0.5 * tam * 0.8 + tam * 0.24}
                          height={tam * 0.92} rx={tam * 0.12}
                          fill={PAPEL} opacity={0.8} />
                    <text transform={c.tr} fontSize={tam * 0.8} fontWeight={600}
                          textAnchor="middle" fill="var(--text-secondary)">
                        {c.texto}
                    </text>
                </g>
            ))}
        </g>
    );
}

/**
 * Lo que hay alrededor: los edificios colindantes y la linde de la parcela.
 *
 * POR QUÉ ESTÁ: una medianera lo es por lo que hay AL OTRO LADO. Sin ver el
 * edificio de al lado, el certificador no puede comprobar lo único que la
 * vista le pregunta —si esa pared da a la calle, a un patio o al vecino— y
 * tiene que fiarse de cómo lo haya clasificado Catastro.
 *
 * Se dibuja DEBAJO de las paredes y sin eventos: es para situar, no para
 * pulsar. Lo que se salga del lienzo lo recorta el SVG, igual que el visor de
 * Catastro recorta la manzana.
 */
/**
 * Los CUERPOS del edificio: la casa, el garaje adosado, el porche.
 *
 * POR QUÉ EXISTE: la envolvente de un certificado es la de la VIVIENDA. Catastro
 * dibuja el edificio en partes y dice de qué es cada una, pero el plano se arma
 * por NIVEL —la planta baja tiene vivienda, luego se dibuja entera—, así que las
 * paredes del aparcamiento entraban igual y había que apartarlas una a una,
 * acertando con cuáles eran las suyas.
 *
 * REGLA — el cuerpo se SOMBREA al pasar por encima y no antes. Un relleno
 * permanente sobre un plano que ya lleva la cartografía del Catastro debajo,
 * los colindantes y la trama de cada muro es una capa más de ruido justo donde
 * hay que leer paredes. Lo que sí se marca siempre es lo EXCEPCIONAL: el cuerpo
 * que ya está fuera (para poder volver a meterlo) y el que Catastro dice que no
 * es vivienda (para poder sacarlo).
 */
//: El centro de la CAJA de un contorno, que es donde va su rótulo. `centro()`
//: —el que ya está importado— es el punto medio del RECORRIDO de una polilínea,
//: y en un contorno cerrado eso cae pegado a un lado.
const medio = (pts) => {
    const c = caja(pts, 0);
    return { x: c.x + c.ancho / 2, y: c.y + c.alto / 2 };
};

function Cuerpos({ cuerpos, sobre, onSobre, onPulsar, tam, rotulos = null }) {
    return (
        <g>
            {cuerpos.map((c) => {
                const activo = sobre === c.id;
                //: Catastro dice que ahí no se vive: un aparcamiento, un porche,
                //: un almacén. Se marca a trazos para que se vea sin pulsar
                //: nada, que es lo que convierte esto en una propuesta.
                //:
                //: Las dos marcas son DE ESTA PLANTA (`fueraAqui`,
                //: `sospechosoAqui`): el mismo cuerpo puede sobrar abajo y ser
                //: la vivienda arriba.
                const fuera = c.fueraAqui;
                const sospechoso = c.sospechosoAqui;
                const color = fuera ? 'var(--text-secondary)'
                    : sospechoso ? 'var(--warning)' : 'var(--success)';
                return (
                    <g key={c.id} className="cursor-pointer"
                       onPointerEnter={() => onSobre?.(c.id)}
                       onPointerLeave={() => onSobre?.(s => (s === c.id ? null : s))}
                       onClick={() => onPulsar?.(c.id)}>
                        {c.contornos.map((pts, i) => (
                            <polygon key={i}
                                     points={pts.map(p => p.join(',')).join(' ')}
                                     fill={color}
                                     fillOpacity={activo ? 0.16 : (fuera ? 0.07 : 0.001)}
                                     stroke={(activo || fuera || sospechoso) ? color : 'none'}
                                     strokeWidth={activo ? 0.14 : 0.09}
                                     strokeDasharray={fuera || sospechoso ? '0.5 0.35' : undefined}
                                     strokeLinejoin="round" />
                        ))}
                        {/* Dónde va el rótulo lo decide la pasada de los
                            rótulos: dentro del cuerpo, en su sitio más holgado
                            y sin pisar nombres de pared. Sin ella (no debería
                            pasar), el centro de la caja, como antes. */}
                        {(fuera || activo) && (() => {
                            const r = rotulos?.get(c.id);
                            const m = r || medio(c.contornos[0]);
                            return (
                                <text x={m.x} y={m.y}
                                      fontSize={r ? r.fs : tam * 0.85} fontWeight={900} fill={color}
                                      textAnchor="middle" style={{ pointerEvents: 'none' }}>
                                    {r ? r.texto : fuera ? 'NO CUENTA'
                                        : `${c.construccion?.uso || 'CUERPO'} · ${fmt(c.superficie)} m²`}
                                </text>
                            );
                        })()}
                    </g>
                );
            })}
        </g>
    );
}

/**
 * La ORTOFOTO en planta: una `<image>` por tesela, cada una en su sitio del
 * lienzo (ver `teselasOrtofoto`). Las pide el navegador directamente al IGN.
 */
function Ortofoto({ teselas, onCarga }) {
    return (
        <g style={{ pointerEvents: 'none' }} opacity={0.92}>
            {teselas.map(t => (
                <image key={t.key} href={t.href} x={t.x} y={t.y}
                       width={t.ancho} height={t.alto} preserveAspectRatio="none"
                       onLoad={() => onCarga?.(false)} onError={() => onCarga?.(true)} />
            ))}
        </g>
    );
}

/**
 * La misma ortofoto como SUELO del 3D. La axonometría, a altura fija, es una
 * transformación AFÍN del plano (un giro y un achatamiento: ver `proyector`),
 * así que basta con proyectar tres puntos del suelo para sacar la matriz y
 * dejar que el navegador deforme las teselas — encajan con las paredes porque
 * es exactamente la misma cuenta.
 */
function OrtofotoSuelo({ teselas, proy, onCarga }) {
    const [ox, oy] = proy(0, 0, 0);
    const [ax, ay] = proy(1, 0, 0);
    const [bx, by] = proy(0, 1, 0);
    const m = [ax - ox, ay - oy, bx - ox, by - oy, ox, oy].map(v => +v.toFixed(6));
    // Más apagada que en planta: aquí las paredes son CARAS translúcidas, y
    // con la foto a plena intensidad las grises («sin mirar») desaparecían
    // encima de los tejados de al lado. El suelo sitúa; el edificio manda.
    return (
        <g transform={`matrix(${m.join(' ')})`} style={{ pointerEvents: 'none' }} opacity={0.5}>
            {teselas.map(t => (
                <image key={t.key} href={t.href} x={t.x} y={t.y}
                       width={t.ancho} height={t.alto} preserveAspectRatio="none"
                       onLoad={() => onCarga?.(false)} onError={() => onCarga?.(true)} />
            ))}
        </g>
    );
}

/** De quién es la foto, y cómo va la carga — con lo que ha fallado dicho. */
function AtribucionOrtofoto({ total, carga, vuelo, sitio = 'bottom-2 right-2' }) {
    const llegadas = carga.bien + carga.mal;
    const cargando = llegadas < total;
    return (
        <span className={`pointer-events-none absolute ${sitio} z-10 rounded-md
                         bg-bkg-surface/85 px-2 py-1 text-[10px] font-semibold
                         text-white/70 backdrop-blur`}>
            {cargando ? `Cargando la ortofoto · ${llegadas} de ${total} · ` : ''}
            {carga.mal > 0 && !cargando
                ? <span className="text-amber-400">{carga.mal} tesela{carga.mal > 1 ? 's' : ''} sin cargar · </span>
                : null}
            {/* La fecha, delante de la atribución: es lo que hay que leer. */}
            {vuelo ? <span className="text-white/90">{vuelo.texto} · </span> : null}
            {ATRIBUCION_PNOA}
        </span>
    );
}

//: Con la foto debajo, los vecinos van SIN relleno: la masa gris tapaba justo
//: sus tejados, que es lo que se viene a ver. Su contorno se queda — es lo que
//: dice dónde CREE Catastro que están, y compararlo con la foto es la gracia.
function Contexto({ contexto, sobreFoto = false }) {
    if (!contexto) return null;
    const { vecinos = [], parcelas_vecinas: lindes = [], parcela = [],
            edificio = [] } = contexto;
    return (
        <g style={{ pointerEvents: 'none' }}>
            {lindes.map((anillo, i) => (
                <polygon key={`l${i}`} points={recorrido(anillo)} fill="none"
                         stroke={CONTEXTO.lindeVecina} strokeWidth={1}
                         vectorEffect="non-scaling-stroke" />
            ))}
            {vecinos.map((anillo, i) => (
                <polygon key={`v${i}`} points={recorrido(anillo)}
                         fill={sobreFoto ? 'none' : CONTEXTO.vecinoRelleno}
                         stroke={CONTEXTO.vecinoBorde} strokeWidth={1}
                         vectorEffect="non-scaling-stroke" />
            ))}
            {/* La huella de la CASA, apenas insinuada: es lo que hace que las
                paredes se lean como el contorno de algo y no como rayas sueltas. */}
            {!sobreFoto && edificio.map((anillo, i) => (
                <polygon key={`e${i}`} points={recorrido(anillo)}
                         fill={CONTEXTO.casa} stroke="none" />
            ))}
            {parcela.map((anillo, i) => (
                <polygon key={`p${i}`} points={recorrido(anillo)}
                         fill="none" stroke={CONTEXTO.parcela} strokeWidth={1.5}
                         strokeDasharray="6 4" vectorEffect="non-scaling-stroke" />
            ))}
        </g>
    );
}

/**
 * El forjado de la planta BAJA en la axonometría.
 *
 * Solo el de la baja: la huella que trae Catastro es la del edificio a ras de
 * suelo, y repetirla debajo de la planta primera declararía una planta que no
 * es la que hay. Las de arriba se leen por sus propios muros.
 */
function Suelo({ contexto, proy }) {
    const anillos = contexto?.edificio || [];
    if (!anillos.length) return null;
    // Un solo `path` con `evenodd`: así los patios salen como agujeros y no
    // como islas rellenas encima del hueco que son.
    const d = anillos
        .map(a => `M ${a.map(([x, y]) => proy(x, y, 0).join(' ')).join(' L ')} Z`)
        .join(' ');
    return <path d={d} fillRule="evenodd" fill={CONTEXTO.vecinoRelleno}
                 stroke={CONTEXTO.vecinoBorde} strokeWidth={0.06}
                 style={{ pointerEvents: 'none' }} />;
}

/**
 * Las caras del 3D, ya ordenadas de atrás hacia delante.
 *
 * Es el algoritmo del pintor: sin profundidad real, lo único que coloca bien
 * las caras es dibujar primero las que están más lejos. Se ordena DENTRO de
 * cada planta y las plantas van de abajo arriba, que es como se apilan.
 *
 * ⚠️ La lejanía NO es `x + y`: eso solo vale para la isométrica de partida, y
 * al girar el edificio las paredes de atrás se pintarían encima de las de
 * delante. Es la profundidad de la CÁMARA — cuánto avanza el punto en la
 * dirección hacia la que se mira—, que es `v` en la proyección: lo mismo que la
 * pantalla usa para bajar el punto, y por eso se saca proyectándolo con la
 * altura a cero.
 */
function construirCaras({ capas, murosDe, alturaPlanta, sel, colorDe, estadoDe, proy }) {
    const salida = [];
    capas.forEach((p, iPlanta) => {
        const z = iPlanta * (alturaPlanta + SEPARACION);
        const lista = [];
        murosDe(p).forEach(m => {
            const color = colorDe(m);
            const estado = estadoDe(m);
            const pts = m.svg || [];
            // Por dónde va cada tramo y a qué distancia: de aquí sale la
            // lejanía de sus huecos (ver abajo).
            const tramos = [];
            let acumulado = 0;
            for (let i = 1; i < pts.length; i++) {
                const a = pts[i - 1], b = pts[i];
                const prof = (proy(a[0], a[1], 0)[1] + proy(b[0], b[1], 0)[1]) / 2;
                acumulado += Math.hypot(b[0] - a[0], b[1] - a[1]);
                tramos.push({ hasta: acumulado, prof });
                lista.push({
                    key: `${p.id || iPlanta}-${m.id}-${i}`, id: m.id,
                    prof,
                    d: `M ${proy(a[0], a[1], z).join(' ')} L ${proy(b[0], b[1], z).join(' ')}`
                       + ` L ${proy(b[0], b[1], z + alturaPlanta).join(' ')}`
                       + ` L ${proy(a[0], a[1], z + alturaPlanta).join(' ')} Z`,
                    fill: color, stroke: color,
                    op: m.id === sel ? 0.92 : estado === 'falta' ? 0.3 : 0.55,
                });
            }
            // Los huecos, como paños sobre el muro: la ventana a 0,95 m del
            // suelo, y la puerta y la balconera desde el suelo. Es lo que hace
            // reconocible la fachada de un vistazo, y por dónde se entra.
            const L = largo(pts);
            if (!L) return;
            // El eje del muro YA PROYECTADO: es contra lo que se mide el
            // arrastre de un hueco, y sale de aquí porque aquí ya se sabe en
            // qué planta está (su `z`).
            const eje = ejeProyectado(pts, z, proy);
            colocaHuecos(m).forEach(({ h, i, pos, ancho }) => {
                const a = at(pts, Math.max(0, L * pos - ancho / 2));
                const b = at(pts, Math.min(L, L * pos + ancho / 2));
                // Desde dónde y hasta dónde, con SU alto: la puerta y la
                // balconera (≥ 1,80 m) desde el suelo, y nada por encima del
                // techo de su planta (`alturaHueco`). Los 2 cm de abajo solo
                // separan el paño de la línea del suelo.
                const { desde, hasta } = alturaHueco(h, alturaPlanta);
                const z0 = z + Math.max(desde, 0.02);
                const z1 = z + hasta;
                const color = colorHueco(h);
                // ⚠️ La lejanía de un hueco es la DE SU TRAMO DE MURO, no la
                // suya: un hueco es ese muro abierto, así que tiene que
                // pintarse justo después de él pase lo que pase. Con su propia
                // lejanía, en una pared que se aleja de la pantalla los huecos
                // de la punta lejana salían POR DEBAJO de su propio muro y
                // desaparecían — medido sobre una fachada sur en isométrica:
                // dos de sus tres huecos tapados, y con ellos su asa.
                const tramo = tramos.find(t => L * pos <= t.hasta + 1e-9)
                              || tramos[tramos.length - 1];
                lista.push({
                    key: `${p.id || iPlanta}-${m.id}-h${i}`, id: m.id,
                    prof: (tramo?.prof ?? 0) + 0.01,
                    d: `M ${proy(a.x, a.y, z0).join(' ')} L ${proy(b.x, b.y, z0).join(' ')}`
                       + ` L ${proy(b.x, b.y, z1).join(' ')} L ${proy(a.x, a.y, z1).join(' ')} Z`,
                    fill: color, stroke: color, op: 0.85,
                    asa: { id: m.id, i, pos, ancho, L, ...eje },
                });
            });
        });
        lista.sort((a, b) => a.prof - b.prof).forEach(f => salida.push(f));
    });
    return salida;
}

/**
 * Los tiradores de una pared: uno en cada punta y uno en el medio.
 *
 * Las puntas mueven SU extremo; el del medio, la pared entera. Es como se mueve
 * un tabique en cualquier programa de arquitectura, y sobre todo es EXPLÍCITO:
 * hay que seleccionar la pared antes, así que no se puede mover sin querer
 * mientras se arrastra el plano.
 *
 * Una pared APARTADA no lleva tiradores: no cuenta, así que colocarla bien no
 * cambia nada y sería trabajo tirado.
 */
function Tiradores({ muro, onCoger, r = 0.3 }) {
    if (!muro || muro.fuera || muro.excluida) return null;
    const pts = muro.svg || [];
    if (pts.length < 2) return null;
    const medio = centro(pts);
    // Tres tiradores tienen que CABER en la pared. Son tres círculos, así que
    // hacen falta SEIS radios de largo: en un tabique corto, los del tamaño de
    // pantalla se montan unos sobre otros y no hay forma de coger el que se
    // quiere. Ahí mandan los metros de la pared — y al ampliar, ese tope crece
    // en pantalla con ella hasta recuperar el tamaño cómodo.
    const L = largo(pts) || 0;
    const radio = Math.max(0.05, Math.min(r, L / 6.2));
    // ⚠️ NADA de `stopPropagation`: el arrastre lo lleva el SVG, y el tirador
    // solo deja dicho qué se ha cogido. Cortando la propagación, el `pointerdown`
    // no llegaba al padre y la pared no se movía — se veía el tirador, se
    // arrastraba, y no pasaba nada.
    const agarre = (punto) => () => {
        onCoger({ tipo: 'pared', id: muro.id, pts, punto });
    };
    return (
        <g>
            {[0, pts.length - 1].map(i => (
                <circle key={i} cx={pts[i][0]} cy={pts[i][1]} r={radio}
                        fill={PAPEL} stroke="var(--success)"
                        strokeWidth={radio * 0.3}
                        className="cursor-move" onPointerDown={agarre(i)}>
                    <title>Arrastra este extremo</title>
                </circle>
            ))}
            <circle cx={medio[0]} cy={medio[1]} r={radio * 0.8}
                    fill="var(--success)" opacity={0.85}
                    className="cursor-move" onPointerDown={agarre(null)}>
                <title>Arrastra la pared entera</title>
            </circle>
        </g>
    );
}

/**
 * La pared que se está dibujando, con su medida a la vista.
 *
 * El número mientras se arrastra no es un adorno: dibujar a ojo sin verlo es lo
 * mismo que teclear a ojo. Y el punto de llegada se pinta lleno cuando ha
 * PEGADO a una pared, que es lo que dice que la pared nueva va a llegar a algún
 * sitio.
 */
function Trazo({ trazo, tam }) {
    const { a, b } = trazo;
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const corta = L < LARGO_MINIMO_PARED;
    const color = corta ? 'var(--warning)' : COLOR_TIPO.PARTICION_VERTICAL;
    // El rótulo va APARTADO del trazo, por su perpendicular: encima del muro
    // tapaba justo lo que se está dibujando, y en una pared corta lo tapaba
    // entero. Se aparta lo que mide el propio rótulo.
    const ux = L ? (b.x - a.x) / L : 1, uy = L ? (b.y - a.y) / L : 0;
    const cx = (a.x + b.x) / 2 - uy * tam * 1.3;
    const cy = (a.y + b.y) / 2 + ux * tam * 1.3;
    return (
        <g style={{ pointerEvents: 'none' }}>
            <line x1={a.x} y1={a.y} x2={b.x} y2={b.y}
                  stroke={color} strokeWidth={tam * TRAZO.linea}
                  strokeDasharray={`${tam * TRAZO.guion} ${tam * TRAZO.guion * 0.6}`}
                  strokeLinecap="round" />
            {/* Los puntos van en tamaño de PANTALLA: en metros, sobre un
                tabique de 80 cm se tocaban y tapaban la pared entera. */}
            {[a, b].map((q, i) => (
                <circle key={i} cx={q.x} cy={q.y} r={tam * TRAZO.punto}
                        fill={q.id ? color : PAPEL}
                        stroke={color} strokeWidth={tam * 0.15} />
            ))}
            <rect x={cx - tam * 1.6} y={cy - tam * 0.95}
                  width={tam * 3.2} height={tam * 1.25} rx={tam * 0.18}
                  fill={PAPEL} opacity={0.88} />
            <text x={cx} y={cy} fontSize={tam} fontWeight={800} textAnchor="middle"
                  fill={corta ? 'var(--warning)' : 'var(--text-primary)'}>
                {fmt(L)} m
            </text>
        </g>
    );
}

/**
 * El eje de un muro EN COORDENADAS DE DIBUJO, para medir un arrastre contra él.
 *
 * Un hueco se mueve A LO LARGO de su pared, así que lo que hay que saber es
 * cuánto avanza el ratón EN ESA DIRECCIÓN: se proyecta el desplazamiento sobre
 * este eje y se divide por su largo al cuadrado, y sale directamente el tanto
 * por uno que se ha movido. Funciona igual en planta y en 3D porque la
 * proyección es lineal: una fracción del muro es la misma fracción de su
 * sombra en pantalla.
 *
 * ⚠️ Se toma la CUERDA (del primer punto al último), no el recorrido. En un
 * muro quebrado el arrastre queda aproximado — pero sigue siendo monótono, que
 * es lo único que hace falta para arrastrar con el ratón.
 */
function ejeProyectado(pts, z, proy) {
    const a = pts[0], b = pts[pts.length - 1];
    const [ax, ay] = proy ? proy(a[0], a[1], z) : a;
    const [bx, by] = proy ? proy(b[0], b[1], z) : b;
    const ejeX = bx - ax, ejeY = by - ay;
    return { ejeX, ejeY, len2: ejeX * ejeX + ejeY * ejeY || 1 };
}

/**
 * El nombre de cada planta.
 *
 * La ÚLTIMA se rotula por ARRIBA y las demás por abajo: en una vista despiezada
 * las plantas se solapan en pantalla, así que el hueco libre de la de arriba
 * está encima y el de la de abajo, debajo. Rotulándolas todas igual, el nombre
 * de la primera cae justo sobre las paredes de la baja.
 */
function etiquetasPlanta(capas, murosDe, alturaPlanta, proy) {
    return capas.map((p, i) => {
        const z = i * (alturaPlanta + SEPARACION);
        const pts = murosDe(p).flatMap(m => (m.svg || []).map(([x, y]) => proy(x, y, z)));
        if (!pts.length) return null;
        const c = caja(pts, 0);
        const arriba = i === capas.length - 1 && capas.length > 1;
        return { texto: p.nombre, x: c.x, y: arriba ? c.y - 0.6 : c.y + c.alto + 1.1 };
    }).filter(Boolean);
}

/**
 * Lo que dice una pared al pasar por encima.
 *
 * Contesta lo que se pregunta ANTES de pulsar: qué es, cuánto mide y si le
 * queda algo por hacer. Sin eventos de puntero: el globo no puede robarle el
 * ratón a la pared que lo ha abierto.
 */
//: Lo que mide el globo, aproximado. Es para saber si CABE hacia abajo y hacia
//: la derecha; medirlo de verdad obligaría a pintarlo primero en el sitio malo.
const GLOBO = { ancho: 178, alto: 76 };

function Globo({ m, tip, clase, tipo, estado }) {
    const n = (m.huecos || []).length;
    const huecos = n === 1 ? '1 hueco' : `${n} huecos`;
    const left = tip.x + 14 + GLOBO.ancho > (tip.ancho || 0)
        ? Math.max(4, tip.x - 14 - GLOBO.ancho) : tip.x + 14;
    const top = tip.y + 12 + GLOBO.alto > (tip.alto || 0)
        ? Math.max(4, tip.y - 12 - GLOBO.alto) : tip.y + 12;
    return (
        <div className="pointer-events-none absolute z-10 min-w-[152px] rounded-xl border
                        border-white/15 bg-bkg-surface px-3 py-2 shadow-2xl"
             style={{ left, top }}>
            <div className="flex items-baseline gap-2">
                <b className="text-[12px] font-black tracking-wide">{m.nombre_manual || m.id}</b>
                <span className={`text-[10px] font-bold uppercase tracking-wider ${clase}`}>
                    {tipo}
                </span>
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-white/45">
                {m.orientacion} · {fmt(m.largo)} m · {fmt(m.superficie)} m²
            </div>
            <div className={`mt-0.5 text-[11px] ${estado === 'dudoso'
                    ? 'text-amber-400/90' : 'text-white/30'}`}>
                {estado === 'fuera' ? 'fuera de la envolvente'
                    : estado === 'dudoso' ? `${huecos} · medida por confirmar`
                    : n ? `${huecos} · medidos`
                    : estado === 'medido' ? 'no lleva huecos'
                    : 'sin mirar'}
            </div>
        </div>
    );
}

/**
 * La BRÚJULA del 3D.
 *
 * En planta el norte es arriba y no hace falta decirlo; en cuanto el edificio
 * se puede girar, deja de saberse —y la orientación no es un adorno: de ella
 * cuelga a qué da cada fachada, que es lo que se está clasificando—.
 *
 * No es un icono girado: es el MISMO círculo horizontal del suelo pasado por la
 * MISMA proyección que el edificio, así que se achata igual que él al bajar la
 * cámara y la aguja apunta exactamente a donde apunta el norte del dibujo. Un
 * dibujo aparte se desincronizaría el día que se toque la proyección.
 *
 * Se pulsa para poner el norte arriba, que es lo que hace la brújula de
 * cualquier programa de arquitectura.
 */
function Brujula({ proy, onNorte, sitio = 'bottom-2 left-2' }) {
    const R = 20;
    // `rumbo` viene a la escala de la proyección; dividiendo por ella, un rumbo
    // cae justo sobre la elipse de radio R — que es el círculo del suelo visto
    // desde donde esté la cámara.
    const dir = (ex, ey, k = 1) => {
        const [x, y] = proy.rumbo(ex, ey);
        return [(R * k * x) / proy.escala, (R * k * y) / proy.escala];
    };
    const [nx, ny] = dir(0, -1);
    const [sx, sy] = dir(0, 1);
    const [ex, ey] = dir(1, 0, 0.17);          // el ancho de la aguja
    const aguja = (px, py) => `${px},${py} ${ex},${ey} ${-ex},${-ey}`;
    const [lx, ly] = dir(0, -1, 1.40);         // dónde va la letra

    return (
        <button type="button" onClick={onNorte} title="Poner el norte arriba"
                className={`absolute ${sitio} rounded-full border border-white/10
                           bg-bkg-surface/80 p-1 backdrop-blur transition-colors
                           hover:border-white/30`}>
            {/* El lienzo va más holgado que el círculo: la «N» se sale de él a
                propósito —es lo que la hace legible— y con la caja justa se
                recortaba por la mitad al girar. */}
            <svg width="58" height="58" viewBox="-34 -34 68 68" className="block">
                <ellipse cx="0" cy="0" rx={R} ry={Math.max(1.2, R * proy.aplanado)}
                         fill="none" stroke="var(--border-subtle)" strokeWidth="1" />
                <polygon points={aguja(sx, sy)} fill={APAGADO} opacity={0.7} />
                <polygon points={aguja(nx, ny)} fill="var(--success)" />
                <text x={lx} y={ly} fontSize="11" fontWeight="900" textAnchor="middle"
                      dominantBaseline="central" fill="var(--success)">N</text>
            </svg>
        </button>
    );
}

/**
 * Lo que dice un HUECO al pasar por encima.
 *
 * Contesta cuál es (el nombre que va al `.cex` y enlaza sus puentes térmicos),
 * cuánto mide y de qué pared es — y dice que se puede ARRASTRAR, porque un
 * gesto que no se anuncia no lo prueba nadie.
 */
function GloboHueco({ h, pared, tip }) {
    const left = tip.x + 14 + GLOBO.ancho > (tip.ancho || 0)
        ? Math.max(4, tip.x - 14 - GLOBO.ancho) : tip.x + 14;
    const top = tip.y + 12 + GLOBO.alto > (tip.alto || 0)
        ? Math.max(4, tip.y - 12 - GLOBO.alto) : tip.y + 12;
    const esPuerta = h.tipo === 'puerta';
    return (
        <div className="pointer-events-none absolute z-10 min-w-[152px] rounded-xl border
                        border-white/15 bg-bkg-surface px-3 py-2 shadow-2xl"
             style={{ left, top }}>
            <div className="flex items-baseline gap-2">
                <b className="text-[12px] font-black tracking-wide">{nombreHueco(h)}</b>
                <span className="text-[10px] font-bold uppercase tracking-wider"
                      style={{ color: colorHueco(h) }}>
                    {esPuerta ? 'Puerta' : 'Ventana'}
                </span>
            </div>
            <div className="mt-0.5 text-[11px] tabular-nums text-white/45">
                {fmt(h.ancho)} × {fmt(h.alto)} m · en {pared}
            </div>
            <div className={`mt-0.5 text-[11px] ${h.estado === 'dudoso'
                    ? 'text-amber-400/90' : 'text-white/30'}`}>
                {h.estado === 'dudoso' ? 'medida por confirmar · arrástrala para moverla'
                                       : 'arrástrala a lo largo de la pared'}
            </div>
        </div>
    );
}

/**
 * La parte de la CUBIERTA que se reforma, sobre el plano.
 *
 * Dos cosas: el polígono YA dibujado —con trama ámbar y su m² aproximado— y el
 * que se está dibujando, con la goma elástica desde el último vértice hasta el
 * ratón y el primer vértice marcado en grande, que es donde se cierra. El m²
 * es el del polígono en el lienzo, para VERLO mientras se dibuja: el que va al
 * .cex lo mide el motor intersecando con el tejado real.
 */
function Cubierta({ reforma, vertices, cursor, uid, tam }) {
    const puntos = (pts) => pts.map(([x, y]) => `${x},${y}`).join(' ');
    const rotulo = (pts, texto) => {
        const c = caja(pts, 0);
        const x = c.x + c.ancho / 2, y = c.y + c.alto / 2;
        const ancho = Math.max(tam * 4, tam * (0.62 * texto.length + 0.8));
        return (
            <g>
                <rect x={x - ancho / 2} y={y - tam * 0.95} width={ancho} height={tam * 1.25}
                      rx={tam * 0.18} fill={PAPEL} opacity={0.85} />
                <text x={x} y={y} fontSize={tam} fontWeight={800} textAnchor="middle"
                      fill="var(--warning)">{texto}</text>
            </g>
        );
    };
    const poli = reforma?.poligono;
    return (
        <g style={{ pointerEvents: 'none' }}>
            {poli?.length >= 3 && (
                <>
                    <polygon points={puntos(poli)} fill={`url(#hatch-cambia-${uid})`}
                             stroke="var(--warning)" strokeWidth={0.12} strokeLinejoin="round" />
                    {rotulo(poli, `CUBIERTA · CAMBIA · ≈${fmt(areaPoligono(poli))} m²`)}
                </>
            )}
            {vertices.length > 0 && (
                <>
                    <polyline points={puntos(cursor ? [...vertices, [cursor.x, cursor.y]] : vertices)}
                              fill={vertices.length >= 2 ? `url(#hatch-cambia-${uid})` : 'none'}
                              stroke="var(--warning)" strokeWidth={0.1}
                              strokeDasharray="0.35 0.25" strokeLinejoin="round" />
                    {vertices.map(([x, y], i) => (
                        <circle key={i} cx={x} cy={y} r={i === 0 ? 0.32 : 0.16}
                                fill={i === 0 ? 'var(--warning)' : PAPEL}
                                stroke="var(--warning)" strokeWidth={0.08} />
                    ))}
                    {vertices.length >= 3 && rotulo(vertices, `≈${fmt(areaPoligono(vertices))} m²`)}
                </>
            )}
        </g>
    );
}

/**
 * Lo que NO es vivienda en esta planta (el garaje de la baja): las zonas ya
 * restadas, con el mismo lenguaje que un cuerpo que no cuenta —gris, a trazos y
 * con su rótulo—, y la que se está dibujando.
 */
function Zonas({ zonas, vertices, cursor, tam, fantasma = false, rotulos = null }) {
    const puntos = (pts) => pts.map(([x, y]) => `${x},${y}`).join(' ');
    const trazo = cursor ? [...vertices, [cursor.x, cursor.y]] : vertices;
    return (
        <g style={{ pointerEvents: 'none' }}>
            {/* Mientras se hace un CROQUIS, lo ya restado va en FANTASMA y sin
                rótulo: el croquis lo va a sustituir, y sus rótulos chocaban con
                las manchas nuevas. */}
            <g opacity={fantasma ? 0.35 : 1}>
                {(zonas || []).map((z, i) => {
                    if (!(z.lienzo?.length >= 3)) return null;
                    const color = z.aplicada ? 'var(--text-secondary)' : 'var(--warning)';
                    // La etiqueta, donde la ha puesto la pasada de los rótulos:
                    // en el sitio más holgado de DENTRO de la zona (el centro de
                    // la caja, en una L, caía encima de una pared) y, si no
                    // cabe entera, la versión compacta.
                    const r = rotulos?.get(z.indice ?? i);
                    const c = caja(z.lienzo, 0);
                    // Si su etiqueta no cabe dentro (vista sencilla), va
                    // escondida y sale al PASAR el ratón por la zona
                    // (`.zona-al-pasar` en index.css), en vez de pisar una cota.
                    const alPasar = !!r?.escondido;
                    return (
                        <g key={z.indice ?? i} className={alPasar ? 'zona-al-pasar' : undefined}>
                            <polygon points={puntos(z.lienzo)} fill={color} fillOpacity={0.08}
                                     stroke={color} strokeWidth={tam * 0.1}
                                     strokeDasharray={`${tam * 0.6} ${tam * 0.35}`} strokeLinejoin="round"
                                     style={alPasar ? { pointerEvents: 'fill' } : undefined}>
                                {alPasar && <title>{[r.titulo, r.sub].filter(Boolean).join(' · ')}</title>}
                            </polygon>
                            {!fantasma && (
                                <g className={alPasar ? 'rotulo-al-pasar' : undefined}>
                                <EtiquetaMancha cx={r ? r.cx : c.x + c.ancho / 2}
                                                cy={r ? r.cy : c.y + c.alto / 2}
                                                tam={tam} escala={r ? r.escala : 0.85}
                                                titulo={r ? r.titulo
                                                    : `${(ETIQUETA_USO_ZONA[z.uso] || 'No habitable').toUpperCase()} · NO CUENTA`}
                                                sub={r ? r.sub : `${fmt(z.area_real ?? z.area_m2 ?? 0)} m²`}
                                                color={color} papel={PAPEL} tinta={color} tintaSub={color} />
                                </g>
                            )}
                        </g>
                    );
                })}
            </g>
            {vertices.length > 0 && (
                <>
                    <polyline points={puntos(trazo)}
                              fill={vertices.length >= 2 ? 'var(--info)' : 'none'} fillOpacity={0.1}
                              stroke="var(--info)" strokeWidth={tam * 0.12}
                              strokeDasharray={`${tam * 0.5} ${tam * 0.3}`} strokeLinejoin="round" />
                    {vertices.map(([x, y], i) => (
                        <circle key={i} cx={x} cy={y} r={i === 0 ? tam * 0.45 : tam * 0.22}
                                fill={i === 0 ? 'var(--info)' : PAPEL}
                                stroke="var(--info)" strokeWidth={tam * 0.08} />
                    ))}
                </>
            )}
        </g>
    );
}

/**
 * Las manchas del CROQUIS: translúcidas y sin precisión, que es lo que son.
 * El rótulo, como el de las paredes (papel, tinta y la raya del color del uso),
 * con los m² dibujados debajo: es lo que se compara con Catastro.
 */
function Croquis({ trazos, lapiz, uso, tam, dedo = false, rotulos = null }) {
    const puntos = (pts) => pts.map(([x, y]) => `${x},${y}`).join(' ');
    const colorLapiz = COLOR_CROQUIS[uso] || '#94a3b8';
    return (
        <g style={{ pointerEvents: 'none' }}>
            {(trazos || []).map((t, i) => {
                const color = COLOR_CROQUIS[t.uso] || COLOR_CROQUIS['ESPACIO NO HABITABLE'];
                return (
                    <polygon key={i} points={puntos(t.pts)} fill={color} fillOpacity={0.2}
                             stroke={color} strokeWidth={tam * 0.12} strokeLinejoin="round" />
                );
            })}
            {(trazos || []).map((t, i) => {
                const color = COLOR_CROQUIS[t.uso] || COLOR_CROQUIS['ESPACIO NO HABITABLE'];
                // Donde la pone la pasada de los rótulos (dentro de la mancha,
                // sin pisar nombres de pared); si no, el centro de su caja.
                const r = rotulos?.get(i);
                const c = caja(t.pts, 0);
                return (
                    <EtiquetaMancha key={`r${i}`} cx={r ? r.cx : c.x + c.ancho / 2}
                                    cy={r ? r.cy : c.y + c.alto / 2} tam={tam} escala={r ? r.escala : 1}
                                    titulo={r ? r.titulo : (ETIQUETA_USO_ZONA[t.uso] || 'No habitable').toUpperCase()}
                                    sub={r ? r.sub : `≈${Math.round(areaPoligono(t.pts))} m²`}
                                    color={color} papel={PAPEL}
                                    tinta="var(--text-primary)" tintaSub="var(--text-secondary)" />
                );
            })}
            {/* La que se está pintando, como un LAZO: dónde empezó y por dónde
                se va a cerrar. */}
            {lapiz?.length > 1 && (
                <g>
                    <polygon points={puntos(lapiz)} fill={colorLapiz} fillOpacity={0.14} />
                    <line x1={lapiz[lapiz.length - 1][0]} y1={lapiz[lapiz.length - 1][1]}
                          x2={lapiz[0][0]} y2={lapiz[0][1]} stroke={colorLapiz}
                          strokeWidth={tam * 0.1} strokeDasharray={`${tam * 0.4} ${tam * 0.3}`} strokeOpacity={0.8} />
                    <polyline points={puntos(lapiz)} fill="none" stroke={colorLapiz}
                              strokeWidth={tam * 0.16} strokeLinejoin="round" strokeLinecap="round" />
                    <circle cx={lapiz[0][0]} cy={lapiz[0][1]} r={tam * 0.32} fill={PAPEL}
                            stroke={colorLapiz} strokeWidth={tam * 0.12} />
                </g>
            )}
            {/* Dónde está el DEDO del móvil ahora mismo: sin esa marca, un
                trazo que crece solo en la pantalla no se sabe de dónde sale. */}
            {dedo && lapiz?.length > 1 && (
                <circle cx={lapiz[lapiz.length - 1][0]} cy={lapiz[lapiz.length - 1][1]}
                        r={tam * 0.45} fill={COLOR_CROQUIS[uso] || '#94a3b8'} fillOpacity={0.35}
                        stroke={COLOR_CROQUIS[uso] || '#94a3b8'} strokeWidth={tam * 0.1}>
                    <animate attributeName="r" values={`${tam * 0.35};${tam * 0.6};${tam * 0.35}`}
                             dur="1.2s" repeatCount="indefinite" />
                </circle>
            )}
        </g>
    );
}

/** El contorno de la VIVIENDA delimitada a mano, y el que se está dibujando. */
function Recorte({ recorte, vertices, cursor, tam, cerrado = false, dedo = false }) {
    const puntos = (pts) => pts.map(([x, y]) => `${x},${y}`).join(' ');
    const poli = recorte?.lienzo;
    // El contorno que llega del MÓVIL ya cerrado se dibuja cerrado: es lo que se
    // va a aplicar si allí se pulsa «Delimitar».
    const trazo = cursor ? [...vertices, [cursor.x, cursor.y]]
        : (cerrado && vertices.length >= 3 ? [...vertices, vertices[0]] : vertices);
    return (
        <g style={{ pointerEvents: 'none' }}>
            {poli?.length >= 3 && (
                <polygon points={puntos(poli)} fill="none" stroke="var(--success)"
                         strokeWidth={tam * 0.14} strokeDasharray={`${tam * 0.8} ${tam * 0.4}`} strokeLinejoin="round"
                         opacity={0.9} />
            )}
            {vertices.length > 0 && (
                <>
                    <polyline points={puntos(trazo)}
                              fill={vertices.length >= 2 ? 'var(--success)' : 'none'}
                              fillOpacity={0.08}
                              stroke="var(--success)" strokeWidth={tam * 0.12}
                              strokeDasharray={`${tam * 0.5} ${tam * 0.3}`} strokeLinejoin="round" />
                    {vertices.map(([x, y], i) => (
                        <circle key={i} cx={x} cy={y} r={i === 0 ? tam * 0.45 : tam * 0.22}
                                fill={i === 0 ? 'var(--success)' : PAPEL}
                                stroke="var(--success)" strokeWidth={tam * 0.08} />
                    ))}
                    {/* Dónde está el DEDO ahora: el último punto puesto en el
                        móvil, para seguirlo desde aquí. */}
                    {dedo && (() => {
                        const [x, y] = vertices[vertices.length - 1];
                        return (
                            <circle cx={x} cy={y} r={tam * 0.75} fill="none" stroke="var(--success)"
                                    strokeWidth={tam * 0.08} opacity={0.6}>
                                <animate attributeName="r" from={tam * 0.4} to={tam * 1.1}
                                         dur="1.2s" repeatCount="indefinite" />
                                <animate attributeName="opacity" from={0.8} to={0}
                                         dur="1.2s" repeatCount="indefinite" />
                            </circle>
                        );
                    })()}
                </>
            )}
        </g>
    );
}

//: Qué hace el ratón en cada modo. Mientras se DIBUJA es la instrucción del
//: gesto, y va con el plano en el que se dibuja; fuera de ahí, el recordatorio
//: de cómo moverse por el plano (`null` si no se dibuja y no se pide).
function textoAyuda({ es3d, dibujando, dibujandoCubierta, general = true }) {
    if (dibujandoCubierta) {
        return 'pulsa cada esquina · cierra en el primer punto o con doble clic · espacio para mover el plano · Esc cancela';
    }
    if (dibujando) {
        return 'arrastra de una pared a otra · amplía con la rueda para una pared corta · espacio (o botón central) para mover el plano';
    }
    if (!general) return null;
    return es3d ? 'arrastra para girar · Mayús o botón central para mover · rueda para el zoom'
                : 'rueda para el zoom · arrastra para mover';
}

//: Abierta o plegada, por persona y en ESTE navegador: es una comodidad, así que
//: si el almacenamiento falla (ventana privada) se queda plegada y ya está.
const CLAVE_LEYENDA = 'envolvente:leyenda-abierta';
const leerLeyendaAbierta = () => { try { return localStorage.getItem(CLAVE_LEYENDA) === '1'; } catch { return false; } };
const guardarLeyendaAbierta = (si) => { try { localStorage.setItem(CLAVE_LEYENDA, si ? '1' : '0'); } catch { /* sin almacén */ } };

/**
 * La leyenda de colores, PLEGADA en la esquina del plano (2026-10-29). Plegada
 * es una píldora con las cuatro muestras de color: dice qué es sin taparlo.
 */
function LeyendaFlotante({ es3d }) {
    const [abierta, setAbierta] = useState(leerLeyendaAbierta);
    const alternar = () => setAbierta(a => { guardarLeyendaAbierta(!a); return !a; });
    if (!abierta) {
        return (
            <button type="button" onClick={alternar} title="Ver qué significa cada color"
                    className="absolute right-2 top-2 z-10 flex items-center gap-1.5 rounded-full border
                               border-white/10 bg-bkg-surface/85 px-2.5 py-1 text-[10.5px] font-bold
                               text-white/60 backdrop-blur hover:border-white/30 hover:text-white/85">
                {[COLOR_TIPO.FACHADA, COLOR_TIPO.MEDIANERA, COLOR_TIPO.PARTICION_VERTICAL, COLOR_HUECO.ventana]
                    .map((c, i) => <i key={i} className="inline-block h-2 w-2 rounded-full" style={{ background: c }} />)}
                Leyenda
            </button>
        );
    }
    return (
        <div className="absolute right-2 top-2 z-10 w-[210px] rounded-xl border border-white/10
                        bg-bkg-surface/95 p-2.5 shadow-xl backdrop-blur">
            <button type="button" onClick={alternar} title="Plegar la leyenda"
                    className="absolute right-2 top-1.5 text-[12px] text-white/45 hover:text-white/85">✕</button>
            <LeyendaPlano es3d={es3d} vertical />
        </div>
    );
}

/** La instrucción del modo de dibujo, y solo mientras se dibuja: es de ESTE
 *  plano, no de la pantalla. La leyenda de colores va en su esquina. */
function AyudaDibujo({ dibujando, dibujandoCubierta }) {
    const texto = textoAyuda({ dibujando, dibujandoCubierta, general: false });
    if (!texto) return null;
    return (
        <p className="mt-2 rounded-xl border border-white/[0.05] bg-white/[0.02] px-3 py-1.5
                      text-[11px] text-white/45">
            {texto}
        </p>
    );
}

/**
 * El código de color, que es lo que hace legible el plano de un vistazo.
 *
 * Desde el 2026-10-29 va PLEGADA en la esquina de cada plano (`LeyendaFlotante`,
 * `vertical`); antes era una franja bajo las tarjetas que quedaba fuera de la
 * vista. Sin props, en fila y con el recordatorio de la planta; `es3d` cambia el
 * recordatorio por el del 3D, y `ayuda={null}` lo quita.
 */
export function LeyendaPlano({ es3d = false, ayuda, className = '', vertical = false } = {}) {
    const pista = ayuda === undefined ? textoAyuda({ es3d }) : ayuda;
    //: `vertical`: en la esquina del plano (`LeyendaFlotante`), en columna y sin caja.
    if (vertical) {
        return (
            <div className={`grid gap-1 ${className}`}>
                <span className="text-[9.5px] font-black uppercase tracking-[0.12em] text-white/40">Cerramientos</span>
                <Marca color={COLOR_TIPO.FACHADA}>Fachada</Marca>
                <Marca color={COLOR_TIPO.MEDIANERA}>Medianera</Marca>
                <Marca color={COLOR_TIPO.PARTICION_VERTICAL}>Partición a local</Marca>
                <Marca color={GRIS}>Sin mirar</Marca>
                <span className="mt-1 text-[9.5px] font-black uppercase tracking-[0.12em] text-white/40">Huecos</span>
                <Marca color={COLOR_HUECO.puerta}>Puerta</Marca>
                <Marca color={COLOR_HUECO.ventana}>Ventana</Marca>
                <span className="mt-1 flex items-center gap-1.5 text-[11px] text-white/55">
                    <i className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: APAGADO }} />
                    No cuenta
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <i className="inline-block w-4 border-t-2 border-dashed" style={{ borderColor: 'var(--warning)' }} />
                    Medida por confirmar
                </span>
                <span className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <i className="inline-block h-[7px] w-4 rounded-sm border"
                       style={{ borderColor: 'var(--warning)',
                                background: 'repeating-linear-gradient(-45deg, var(--warning) 0 1px, transparent 1px 4px)' }} />
                    Se reforma (CAMBIA)
                </span>
                {pista && <span className="mt-1 text-[10.5px] leading-snug text-white/40">{pista}</span>}
            </div>
        );
    }
    return (
        <div className={`flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border
                         border-white/[0.05] bg-white/[0.02] px-3 py-2 ${className}`}>
            <span className="text-[9.5px] font-black uppercase tracking-[0.12em] text-white/30">
                Cerramientos
            </span>
            <Marca color={COLOR_TIPO.FACHADA}>Fachada</Marca>
            <Marca color={COLOR_TIPO.MEDIANERA}>Medianera</Marca>
            <Marca color={COLOR_TIPO.PARTICION_VERTICAL}>Partición a local</Marca>
            <Marca color={GRIS}>Sin mirar</Marca>
            <span className="h-3.5 w-px bg-white/10" />
            <span className="text-[9.5px] font-black uppercase tracking-[0.12em] text-white/30">
                Huecos
            </span>
            <Marca color={COLOR_HUECO.puerta}>Puerta</Marca>
            <Marca color={COLOR_HUECO.ventana}>Ventana</Marca>
            <span className="h-3.5 w-px bg-white/10" />
            <span className="flex items-center gap-1.5 text-[11px] text-white/45">
                <i className="inline-block w-4 border-t-2 border-dashed"
                   style={{ borderColor: APAGADO }} />
                No cuenta
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-white/45">
                <i className="inline-block w-4 border-t-2 border-dashed"
                   style={{ borderColor: 'var(--warning)' }} />
                Medida por confirmar
            </span>
            <span className="flex items-center gap-1.5 text-[11px] text-white/45">
                <i className="inline-block h-[7px] w-4 rounded-sm border"
                   style={{ borderColor: 'var(--warning)',
                            background: 'repeating-linear-gradient(-45deg, var(--warning) 0 1px, transparent 1px 4px)' }} />
                Se reforma (CAMBIA)
            </span>
            {pista && <span className="ml-auto text-[11px] text-white/30">{pista}</span>}
        </div>
    );
}

function Marca({ color, children }) {
    return (
        <span className="flex items-center gap-1.5 text-[11px] text-white/45">
            <i className="inline-block h-[7px] w-4 rounded-sm" style={{ background: color }} />
            {children}
        </span>
    );
}

//: Los rótulos (dónde va cada nombre de pared, cada cota y cada etiqueta, y lo
//: que ocupa cada uno) se colocan en `logic/rotulosPlano.js`: es puro, se
//: prueba en Node y lo comparten todas las capas del plano.

/** Un muro sin encuadre no se puede dibujar, y eso SE DICE: un hueco en
 *  blanco donde debería haber un plano se lee como que no hay paredes. */
function SinPlano({ planta }) {
    return (
        <div className="rounded-2xl border border-amber-500/25 bg-amber-500/[0.05] p-4">
            <b className="text-[13px] font-black tracking-wide">{planta?.nombre}</b>
            <p className="mt-1 text-[11px] leading-relaxed text-amber-200/80">
                El motor no ha devuelto el encuadre del edificio, así que el plano
                no se puede dibujar. Las paredes están medidas: vuelve a traer la
                envolvente.
            </p>
        </div>
    );
}

/** El tipo de hueco que se arrastra desde la paleta (`DND_HUECO`), o null. */
function tipoArrastrado(e) {
    const t = [...(e.dataTransfer?.types || [])].find(x => x.startsWith(DND_HUECO));
    return t ? t.slice(DND_HUECO.length) : null;
}

export default PlanoPlanta;
