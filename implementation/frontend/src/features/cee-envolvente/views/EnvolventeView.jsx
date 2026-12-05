import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import { quienMira } from '../logic/quienMira';
import { MandosComunes, PlanoPlanta } from '../components/PlanoPlanta';
import { EquiposControl, PlanoCubierta } from '../components/EquiposPlano';
import { NIVEL_CUBIERTA, TIPOS_EQUIPO, faldonesCubierta } from '../logic/equiposPlano';
import { PanelPared } from '../components/PanelPared';
import { usePlanoEnvolvente, nombreDe, necesitaRumbo, rumbosDe } from '../logic/usePlanoEnvolvente';
import { lienzoAMundo, areaPoligono, simplificarTrazo } from '../logic/geometriaPlano';
import { husoDe } from '../logic/ortofoto';
import { CampoDecimal } from '../../../components/CampoDecimal';
import { dondeSobra, dondeSigue, nombreDeNivel } from '../logic/cuerposEnvolvente';
import { avisoCobertura, claveExtras, claveInstalacion, coberturaServicios, equipoNuevo,
         esTerciarioCe3x, etiquetaTipoCe3x, tipoCe3xDe, versionCe3xDe,
         etiquetaVersionCe3x } from '../logic/fichaCe3x';
import { TipoEdificioModal } from '../components/TipoEdificioModal';
import { useDeshacer } from '../logic/useDeshacer';
import { MidiendoElEdificio } from '../components/MidiendoElEdificio';
import { ArranqueSencillo } from '../components/sencilla/ArranqueSencillo';
import { ETIQUETA_USO_ZONA } from '../logic/zonasFuera';
import { useCroquisMovil } from '../logic/useCroquisMovil';
import { cuerposDeHoy, deltaLienzo } from '../logic/trabajoGuardado';
import { CroquisMovilModal } from '../components/CroquisMovilModal';
import { planoParaElMovil, respuestaParaElMovil } from '../logic/croquisMovilPuente';
import { contornoAlMundo, contraParaReclasificar, lineasResumen, resumenParedes } from '../logic/contornoMovil';
import { ponerHuecosDelMovil } from '../logic/huecosDelMovil';
import { TIPOS_PARED, admiteHuecos, esFuera, tipoDe } from '../logic/tiposPared';
import { VentanasViviendaModal } from '../components/VentanasViviendaModal';
import { PERSIANA_DEFECTO_NUEVOS, huecosDefecto, resumenVentanas, ventanasContestadas }
    from '../logic/ventanasVivienda';
import { EscribiendoElCex, CexGenerado } from '../components/EscribiendoElCex';
import { DetalleAgenteIa, PildoraAgenteIa } from '../components/RastroAgente';
import { ListaFalta, PildoraFalta } from '../components/FaltaParaGenerar';
import { AsiEsComoEstaModal, BandaRevision } from '../components/AsiEsComoEsta';
import { faltaParaGenerar, selloAgente } from '../logic/pendientes';
import { arreglosParaGenerar, esFalloDelMotor } from '../logic/arreglarGenerar';
import { textoCambios } from '../logic/cambiosAlMedir';
import { PanelAdministrativos, PanelEconomico, PanelGenerales, PanelInstalaciones,
         PanelMedidas, SelloCex, Ventana, VersionCe3x, VistoBuenoCex } from '../components/PanelesFicha';

// ─────────────────────────────────────────────────────────────────────────────
// Envolvente térmica — la superficie del certificador.
//
// De la referencia catastral sale el plano de cada planta habitable con sus
// paredes ya clasificadas y medidas. Él señala por dónde se entra, dice qué
// ventanas y puertas hay en cada pared, y se lleva el .cex para abrirlo en
// CE3X con todo puesto.
//
// El reparto es el de siempre: la GEOMETRÍA la mide el motor (contenedor
// Python), y aquí no se calcula ni un metro — solo se enseña y se recoge lo
// que el motor no puede saber. Ver `backend/routes/ceeEnvolvente.js`.
// ─────────────────────────────────────────────────────────────────────────────

//: A qué negocio pertenece este expediente —CAE o CEE directo— y cómo se
//: compone cada URL con ello. Sale de la dirección de la ventana, no del
//: expediente cargado (ver `apiEnvolvente.js`).
import { api, esCeeDirecto as enCeeDirecto, esOportunidad as enOportunidad, esExt as enExt,
         esCeeSuelto as enCeeSuelto, ORIGEN } from '../logic/apiEnvolvente';
import { useCeeIa } from '../../cee-ia/useCeeIa';
import { lineaTrabajo, haceCuanto } from '../../cee-ia/logic/ceeIa';
//: Las dos peticiones LARGAS de esta ventana —medir el edificio y escribir el
//: `.cex`— pasan por aquí: repite sola la que no llegó a salir y devuelve el
//: fallo ya redactado, en vez de la misma frase para seis causas distintas.
import { postEnvolvente, soloLista } from '../logic/pedirEnvolvente';
//: El ASISTENTE: se le dice lo que está mal y devuelve los cambios en palabras.
import { AsistenteEnvolvente } from '../components/AsistenteEnvolvente';
import { useVistaSencilla } from '../logic/vistaEnvolvente';
import { EnvolventeSencilla } from './EnvolventeSencilla';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import { ConGlifo, Glifo, VistaSencilla } from '../components/Glifo';
import { DialogoActualizar } from '../components/sencilla/DialogoActualizar';
import { medidasCambiadas, tocaMuros, tocadoPorPasos, transformarMuros, zonasAjustadas } from '../logic/asistenteEnvolvente';
import { nombresHumanosParedes } from '../logic/nombresHumanos';
import { avisoDeVersion, cambiosEntre, fotoDelTrabajo } from '../logic/versionesCex';

//: Qué FONDO lleva el plano en este navegador: 'catastro' · 'satelite' ·
//: 'ninguno'. Es una comodidad de pantalla, no un dato del expediente.
const CLAVE_FONDO = 'brokergy.envolvente.fondo';

/**
 * Lo que el TELÉFONO necesita saber de una pared para hacerle la foto: su id
 * (la clave de sus fotos), cómo se llama aquí, sus medidas —de ellas sale la
 * escala al leer la foto— y si admite ventanas.
 */
function metaParedMovil(m) {
    return {
        id: m.id, nombre: nombreDe(m), tipo: tipoDe(m),
        // Lo que decía Catastro: con los dos, el teléfono sabe si está cambiada
        // (y ofrece volver a lo de Catastro).
        catastro: tipoDe({ tipo: m.tipo }),
        largo: m.largo, alto: m.alto, orientacion: m.orientacion || null,
        admite: admiteHuecos(m), huecos: (m.huecos || []).length,
        // Sus huecos, para la PIZARRA del teléfono: los dibuja sobre la pared y
        // la goma los quita (por su `uid`). Solo lo que hace falta para colocarlos.
        lista_huecos: (m.huecos || []).map(h => ({ uid: h.uid, nombre: h.nombre, tipo: h.tipo,
                                                  ancho: h.ancho, pos: h.pos, dudoso: h.estado !== 'medido' })),
        ...(m.dibujada ? { dibujada: true } : {}),
        ...(esFuera(m) ? { fuera: true } : {}),
    };
}

/** Las paredes de una planta, en una cadena: sus ids y sus trazos. */
function firmaParedes(muros) {
    return JSON.stringify((muros || []).map(m => [m.id, m.svg]));
}

//: Lo que se guarda de una consulta a PVGIS con el trabajo (`ajustes`): la
//: producción ESPECÍFICA del sitio (kWh por kWp, anual y por meses) y con qué
//: tejado se calculó. Son ~300 bytes: con ellos la medida saca los kWp de los
//: kWh que se declaren, también si se cambian después.
function pvgisParaGuardar(e) {
    if (!e || !(Number(e.anual) > 0)) return null;
    const { anual, mensual, inclinacion, orientacion, optimos, perdidas, montaje,
            lat, lon, fuente, base_radiacion, anios } = e;
    return { anual, mensual, inclinacion, orientacion, optimos, perdidas, montaje,
             lat, lon, fuente, base_radiacion, anios, consultado: new Date().toISOString().slice(0, 10) };
}

export function EnvolventeView({ expediente, onAviso, onPestanas, notaActualizar = null }) {
    const id = expediente?.id;
    // Quién puede CORREGIR los administrativos, que se escriben en su fuente
    // (`clientes` y `prescriptores`), no aquí. Se repite en el backend: esto
    // solo decide si se pinta el botón.
    //  · el TITULAR lo corrige el equipo interno: de él cuelgan el Anexo I y el
    //    convenio, y el certificador no tiene por qué tocarlos.
    //  · el TÉCNICO, el equipo interno y ÉL MISMO — son sus datos, y es él quien
    //    sabe su nº de colegiado.
    const { user } = useAuth();
    //: `esExterno`: el certificador de la app de certificadores (origen `ext`).
    //: A él no se le enseña nada interno de BROKERGY —el rastro del Agente IA y
    //: de Claude, PVGIS, corregir titular o técnico—; `veInterno` es el equipo.
    //: En el CRM `veInterno` es exactamente `esStaff` (ver `quienMira.js`).
    const { isStaff: esStaff, esCertificadorExterno: esExterno, veInterno } = quienMira(user);
    //: ¿Lo está haciendo (o lo hizo) la IA? Mientras trabaja, lo que se toque
    //: aquí lo puede pisar al escribir: se avisa arriba. Se refresca solo.
    const ceeIa = useCeeIa({ negocio: ORIGEN, id, activo: veInterno && !!id });
    const suFicha = !!user?.prescriptor_id
        && String(user.prescriptor_id) === String(expediente?.cee?.certificador_id || '');
    // La RC vive en distinto sitio segun el negocio. Mismo orden que usan los
    // anexos (AnexoIModal, AnexoCesionModal): lo que ya funciona, no se cambia.
    const rc = (expediente?.instalacion?.ref_catastral
        || expediente?.ref_catastral
        || expediente?.cliente?.referencia_catastral
        || expediente?.referencia_catastral
        || expediente?.oportunidad?.rc
        || '').trim();

    const [geo, setGeo] = useState(null);
    //: Con qué cuerpos fuera se pidió la geometría que hay en pantalla. Es un
    //: `ref` y no estado porque solo sirve para no volver a pedir lo mismo: con
    //: estado, cada medición dispararía un render que dispararía otra medición.
    const cuerposPedidos = useRef([]);
    //: Con qué CONTORNO DE VIVIENDA se pidió (adosados). Mismo motivo.
    const recortePedido = useRef(null);
    //: Con qué ZONAS que no cuentan (el garaje de la planta baja). Mismo motivo.
    const zonasPedidas = useRef([]);
    //: La geometría cuya planta tiene YA el teléfono (croquis desde el móvil):
    //: si se vuelve a medir, se le manda la nueva.
    const geoEnElMovil = useRef(null);
    //: Y con qué PAREDES (ids y trazos): la pizarra dibuja y borra paredes sin
    //: volver a medir, y el teléfono tiene que verlas igual.
    const firmaEnElMovil = useRef(null);
    const [cargando, setCargando] = useState(false);
    const [error, setError] = useState(null);
    const [generando, setGenerando] = useState(false);
    const [avisos, setAvisos] = useState(null);

    // Lo que ya se señaló en otra sesión, guardado en el expediente. Se pide
    // antes que nada: si llegara después de montar el plano, el trabajo viejo
    // pisaría lo que se acabara de hacer.
    // Lo que el certificador retoca a mano sobre lo derivado: por ahora las
    // transmitancias. Viaja con el trabajo, así que se guarda igual que los
    // huecos — un valor tecleado no puede perderse al cerrar la pestaña.
    const [ajustes, setAjustes] = useState({});
    //: El popup de «cómo son las ventanas». Se abre solo la primera vez (ver
    //: más abajo) y desde el botón de la cabecera. `false` NO significa «ya
    //: contestado»: eso lo dice `ventanasContestadas`.
    const [verVentanas, setVerVentanas] = useState(false);
    //: Se sube cuando cambia el EXPEDIENTE por debajo (leer la placa lo escribe),
    //: no lo que se teclea aquí: la ficha la compone el servidor desde él.
    const [refrescoFicha, setRefrescoFicha] = useState(0);
    const [trabajoPrevio, setTrabajoPrevio] = useState(undefined);
    const [estadoGuardado, setEstadoGuardado] = useState(null);
    const ultimo = useRef(null);

    //: «✓ Así es como está» (la PIZARRA): la última revisión a mano del plano y
    //: el popup que la confirma. La revisión la escribe solo su ruta; aquí se
    //: lee al abrir y se sigue mientras Claude la está rehaciendo.
    const [revision, setRevision] = useState(() => expediente?.cee?.envolvente_revision || null);
    const [verAsiEs, setVerAsiEs] = useState(false);

    // ── El TIPO DE EDIFICIO, como lo pregunta CE3X al crear un fichero ───────
    // Residencial, pequeño o gran terciario: decide con qué programa abre CE3X
    // el `.cex`. `verTipo` es POR QUÉ está abierto el popup: 'traer' mide el
    // edificio al contestar (se pregunta antes de medir, como CE3X), 'cambiar'
    // solo cambia el tipo. `null`, cerrado.
    const [verTipo, setVerTipo] = useState(null);
    //: Cerrar sin contestar el popup que sale SOLO no puede volver a abrirlo en
    //: el render siguiente: se deja estar hasta la próxima vez que se abra la
    //: ventana, y la ficha lo sigue proponiendo.
    const [tipoPospuesto, setTipoPospuesto] = useState(false);
    const tipoInfo = tipoCe3xDe(ajustes, expediente);
    //: Con qué VERSIÓN de CE3X se escribe: la 3.1 (vigente) salvo que se elija
    //: la 2.3. Va con los ajustes, así que se guarda con el trabajo.
    const versionInfo = versionCe3xDe(ajustes);

    // Si el expediente YA tiene trabajo, se trae la geometría sola: volver a la
    // pantalla de «traer la envolvente» es un paso de más cuando ya se estuvo
    // aquí. La geometría no se guarda —es el modelo entero, megas (regla 21)—
    // pero el motor la tiene en caché, así que no vuelve a preguntar a
    // Catastro: 1,6 s medidos.
    const yaTraido = useRef(false);
    useEffect(() => {
        if (!trabajoPrevio || geo || cargando || yaTraido.current || !rc) return;
        yaTraido.current = true;
        // Con los cuerpos que ya se habían dejado fuera: si no, al recargar el
        // aparcamiento volvería a la envolvente y nadie se enteraría.
        traerGeometria(trabajoPrevio.cuerpos_fuera || [],
                       trabajoPrevio.recorte_vivienda || null, undefined,
                       trabajoPrevio.zonas_fuera || []);
    }, [trabajoPrevio, geo, cargando, rc]);  

    useEffect(() => {
        if (!id) return;
        let vivo = true;
        axios.get(api(id, 'trabajo'))
            .then(({ data }) => {
                if (!vivo) return;
                setTrabajoPrevio(data?.trabajo || null);
                if (data?.trabajo?.ajustes) setAjustes(data.trabajo.ajustes);
                // Un expediente SIN trabajo previo estrena el defecto nuevo: las
                // ventanas nacen con persiana. Uno ya modelado se queda como
                // estaba —su .cex no cambia por regenerarlo— y la marca viaja
                // con los ajustes, así que se guarda con el trabajo.
                else if (!data?.trabajo) setAjustes({ persiana_defecto: PERSIANA_DEFECTO_NUEVOS });
            })
            .catch(() => { if (vivo) setTrabajoPrevio(null); });
        return () => { vivo = false; };
    }, [id]);

    const plano = usePlanoEnvolvente(geo, id, trabajoPrevio);
    const { plantas, entrada, resumen, setEntrada } = plano;

    // Lo que se va a escribir alrededor de la envolvente (titular, zona
    // climática, transmitancias). Lo compone el BACKEND desde el expediente y
    // aquí solo se enseña: es lo que el certificador revisa antes de generar.
    const [ficha, setFicha] = useState(null);
    const [guardado, setGuardado] = useState(null);
    //: El popup del final del recorrido. Va aparte de `guardado` porque el
    //: recuadro verde de la ventana SE QUEDA —es el rastro de lo que se generó—
    //: y el popup se cierra: son dos cosas distintas y no pueden compartir
    //: estado, o cerrar el popup borraría el rastro.
    const [reciénGenerado, setReciénGenerado] = useState(null);
    // El encuadre es de las DOS plantas a la vez: verlas a distinta escala
    // sería justo lo que el lienzo común viene a evitar.
    const [entorno, setEntorno] = useState(false);

    //: PLANTA o AXONOMETRÍA. Son dos tareas distintas y la misma geometría: en
    //: planta se mide y se pulsa; en 3D se ve de un golpe qué pared va con qué
    //: planta y contra qué da, que es justo lo que hay que juzgar para
    //: clasificarla. El modo es de la PANTALLA y no de cada plano: en 3D se
    //: dibuja el edificio entero, así que las dos tarjetas se funden en una.
    const [modo, setModo] = useState('2d');
    //: La planta sobre cuyo plano se está dibujando la parte de CUBIERTA que se
    //: reforma (`null`: ninguna). Es de la pantalla, no del plano: lo enciende
    //: el panel de la cubierta y lo apaga cerrar el polígono o cancelar.
    const [dibujandoCubierta, setDibujandoCubierta] = useState(null);
    //: La planta sobre cuyo plano se DIBUJA EL CONTORNO DE LA VIVIENDA.
    const [dibujandoRecorte, setDibujandoRecorte] = useState(null);
    //: La planta sobre cuyo plano se dibuja una ZONA QUE NO ES VIVIENDA (el
    //: garaje de la baja), y qué es. El uso solo pone nombre: en CE3X las tres
    //: se escriben igual, como partición con espacio no habitable.
    const [dibujandoZona, setDibujandoZona] = useState(null);
    const [usoZona, setUsoZona] = useState('GARAJE');
    //: El CROQUIS a mano alzada: la planta en la que se pinta, con qué uso, y
    //: las manchas de cada planta (en su lienzo) hasta que se ajustan. No se
    //: guardan: lo que se guarda son las ZONAS que salen de ajustarlas.
    const [croquisPlanta, setCroquisPlanta] = useState(null);
    const [usoCroquis, setUsoCroquis] = useState('GARAJE');
    const [trazosCroquis, setTrazosCroquis] = useState({});
    //: El EQUIPO que se tiene «en la mano» para colocarlo en el plano (caldera
    //: actual, equipo nuevo, ACS, unidad exterior; `null`: modo apagado) y si
    //: se enseña el PLANO DE CUBIERTA. Son de la pantalla: el equipo elegido
    //: vale para cualquier planta y para la cubierta.
    const [equipoEnMano, setEquipoEnMano] = useState(null);
    const [verCubiertaEquipos, setVerCubiertaEquipos] = useState(false);
    //: El croquis pintado DESDE EL MÓVIL (ver `logic/useCroquisMovil.js`): lo
    //: que se pinta allí se refleja AQUÍ en `trazosCroquis` según se dibuja, y
    //: el ajuste que pide el teléfono lo hace esta ventana. El QR se enseña al
    //: abrir y se oculta solo cuando el teléfono se conecta.
    const [verQrMovil, setVerQrMovil] = useState(false);
    //
    // REGLA — el móvil pinta en el lienzo del MOMENTO EN QUE SE ABRIÓ (`marco`),
    // y aquí se traslada al de ahora. Al ajustar, el motor vuelve a medir y
    // puede re-encuadrar el lienzo (regla 79): sin esto, lo siguiente que se
    // pintara en el teléfono caería desplazado.
    const movil = useCroquisMovil(id, {
        onCambio: (data, planta) => setTrazosCroquis(c => ({
            ...c, [planta.id]: trazosAlLienzo(data.trazos || [], planta.marco) })),
        // Dos pedidos por la MISMA cola —los dos vuelven a medir—: ajustar el
        // croquis o DELIMITAR LA VIVIENDA con el contorno dibujado en el móvil.
        onPedido: async (pedido, trazos, planta) => respuestaParaElMovil(
            pedido.tipo === 'vivienda'
                ? await delimitarDesdeMovil(planta, pedido.poligono)
                : await ajustarCroquis(planta, pedido.ajustar, trazosAlLienzo(trazos, planta.marco)),
            planta.marco),
        // Contra qué da una pared, dicho en el teléfono: se aplica AQUÍ.
        onContra: (c) => reclasificarDesdeMovil(c),
        onFin: () => {
            setVerQrMovil(false);
            onAviso?.('El croquis desde el móvil se ha cerrado (el enlace caduca tras 30 minutos sin usarse).');
        },
        // Fotos nuevas desde el teléfono: el panel de la pared las vuelve a pedir.
        onFotos: () => window.dispatchEvent(new CustomEvent('envolvente:fotos')),
        onHuecos: (pedido) => ponerHuecosDesdeMovil(pedido),
        // Lo dibujado en la PIZARRA del teléfono: se aplica AQUÍ, con la misma
        // pizarra que la de este plano.
        onPizarra: (accion, planta) => pizarraDesdeMovil(accion, planta),
    });
    // Lo que el teléfono sabe de cada pared (sus huecos, su nombre, si admite
    // ventanas), al día: si aquí se reclasifica una pared o se le ponen huecos,
    // allí se ve. Solo de la planta de la sesión, y con un respiro para no
    // mandarlo a cada tecla.
    const metaParedesMovil = useMemo(() => {
        const pl = movil.sesion && (plano.plantas || []).find(p => p.id === movil.sesion.planta?.id);
        if (!pl) return null;
        const salida = {};
        for (const m0 of pl.muros || []) {
            const m = plano.muros?.[m0.id] || m0;
            if (!m?.id) continue;
            salida[m.id] = metaParedMovil(m);
        }
        return salida;
    }, [movil.sesion, plano.plantas, plano.muros]);
    const claveMetaMovil = metaParedesMovil ? JSON.stringify(metaParedesMovil) : '';
    const tokenMovil = movil.sesion?.token || null;
    useEffect(() => {
        if (!tokenMovil || !claveMetaMovil) return undefined;
        const t = setTimeout(() => {
            axios.post(api(id, `croquis-movil/${tokenMovil}/paredes`), { paredes: JSON.parse(claveMetaMovil) })
                .catch(() => { /* la sesión se ha cerrado: nada que contar */ });
        }, 600);
        return () => clearTimeout(t);
    }, [id, tokenMovil, claveMetaMovil]);
    // En cuanto el teléfono abre el enlace, el QR sobra: lo que hay que mirar
    // es el plano, donde aparece cada trazo según se pinta.
    // Se deja ver el «✓ Móvil conectado» un momento: cerrarse de golpe no
    // se distingue de que el popup haya fallado.
    useEffect(() => {
        if (!movil.estado.conectado) return undefined;
        const t = setTimeout(() => setVerQrMovil(false), 900);
        return () => clearTimeout(t);
    }, [movil.estado.conectado]);
    // Si no se ha podido abrir el enlace, se dice donde se dicen los errores.
    const { error: errorMovil, setError: setErrorMovil } = movil;
    useEffect(() => {
        if (errorMovil) { setError(errorMovil); setErrorMovil(null); }
    }, [errorMovil, setErrorMovil]);

    //: QUÉ PLANTAS se ven a la vez. `null` es la vista dividida —todas, una al
    //: lado de otra—; un índice es ver esa sola a todo el ancho. Las dos hacen
    //: falta: para comparar la baja con la primera hay que tenerlas delante, y
    //: para poner las ventanas de una hace falta el plano grande.
    //:
    //: Con TRES o más, la dividida deja de serlo: la rejilla es de dos columnas,
    //: así que la tercera cae debajo y a media escala, y un plano de un cuarto
    //: de pantalla no sirve para nada. Por eso a partir de ahí se arranca en una
    //: sola — con dos se conserva lo de siempre.
    //:
    //: El valor por defecto se DERIVA en vez de sembrarse con un efecto: así no
    //: hay un fotograma con la vista que no es, y al traer otra geometría el
    //: defecto vuelve a valer sin que nadie tenga que acordarse de resetearlo.
    const [eleccionPlanta, setEleccionPlanta] = useState(undefined);
    const soloPlanta = eleccionPlanta !== undefined ? eleccionPlanta
        : (plantas.length > 2 ? 0 : null);

    const aLaVez = soloPlanta == null ? plantas
        : [plantas[Math.min(soloPlanta, plantas.length - 1)]].filter(Boolean);

    //: Los EQUIPOS: abrir el modo con el primero que falte por poner, y apagar
    //: los demás modos de dibujo de la pantalla (un toque no puede significar
    //: dos cosas). Lo que se ve de la cubierta: los faldones del edificio.
    const equiposPuestos = plano.equiposLienzo || [];
    const enCubierta = equiposPuestos.filter(e => e.nivel === NIVEL_CUBIERTA);
    const cambiarEquipoEnMano = (t) => {
        if (t === 'abrir') {
            const puestos = new Set(equiposPuestos.map(e => e.tipo));
            t = (TIPOS_EQUIPO.find(x => !puestos.has(x.id)) || TIPOS_EQUIPO[0]).id;
        }
        if (t) {
            setDibujandoCubierta(null); setDibujandoRecorte(null);
            setDibujandoZona(null); setCroquisPlanta(null);
        }
        setEquipoEnMano(t || null);
    };
    const ponerEquipo = (nivel, punto) => {
        if (equipoEnMano) plano.ponEquipoPlano(equipoEnMano, nivel, punto);
    };
    const faldones = useMemo(
        () => faldonesCubierta({ cuerpos: geo?.cuerpos || [], plantas: plano.plantas || [] }),
        [geo?.cuerpos, plano.plantas]);
    //: El plano de CUBIERTA se ve si hay algo puesto en ella o si se ha pedido
    //: con el modo abierto. Es una tarjeta más junto a las plantas.
    const conCubiertaEquipos = modo !== '3d' && (enCubierta.length > 0
        || (!!equipoEnMano && verCubiertaEquipos));
    const nTarjetas = aLaVez.length + (conCubiertaEquipos ? 1 : 0);

    const cambiarModo = (m) => {
        setModo(m);
        // El entorno es un encuadre de la PLANTA; en axonometría la manzana ni
        // se proyecta, y dejarlo puesto hacía que al volver a 2D el plano
        // apareciera alejado sin haberlo pedido.
        if (m === '3d') setEntorno(false);
    };

    // ── La barra de apartados de CE3X ────────────────────────────────────────
    // Vive en la cabecera de la VENTANA, pero lo que dice cada pestaña y a dónde
    // lleva solo se sabe aquí: son la ficha y el plano. Se publica hacia arriba
    // en un solo objeto (`onPestanas`) en vez de repartir el estado, que es lo
    // que acaba con dos sitios diciendo cosas distintas del mismo expediente.
    const [activa, setActiva] = useState('envolvente');

    // Cada apartado es una VENTANA que sustituye a la anterior, como en CE3X, y
    // no un bloque al que se baja: con un scroll largo nunca se sabe si lo que
    // falta está más abajo. Se vuelve arriba porque la ventana nueva empieza
    // ahí, y quedarse a media altura de la anterior desorienta.
    const ir = useCallback((destino) => {
        setActiva(destino);
        window.scrollTo({ top: 0, behavior: 'smooth' });
    }, []);

    // Traer la geometría es CARO: son varias peticiones a Catastro en serie,
    // nunca en ráfaga. No se dispara sola al abrir la pestaña — la pide él.
    /**
     * ⚠ `cuerposFuera` es una LISTA de claves o no es nada.
     *
     * Estuvo declarado `= null` y el botón se enganchaba con
     * `onClick={onTraer}`, así que React le metía dentro su EVENTO: el cuerpo
     * del POST se iba con un `SyntheticEvent`, que lleva `view: window` y por
     * tanto no se puede serializar («Converting circular structure to JSON»).
     * axios ni llegaba a mandar la petición, y por eso no quedaba rastro de ella
     * en ningún log — el botón de «Traer la envolvente» llevaba roto desde el
     * 16/09/2026 (22:21), y solo funcionaba la retoma automática, que sí pasa
     * una lista.
     *
     * Por eso lo que no sea una lista se trata como «no me han dicho nada»: la
     * comprobación va AQUÍ y no en el sitio que llama, o el próximo que enganche
     * esta función a un `onClick` vuelve a romperlo sin enterarse.
     */
    async function traerGeometria(cuerposFuera = null, recorte = undefined, tipo = undefined,
                                  zonas = undefined, extra = null) {
        if (!rc) { setError('Este expediente no tiene referencia catastral.'); return false; }
        // El TIPO decide qué se mide: en un terciario cuentan los usos del
        // terciario (un hotel es «HOTELERO» en Catastro). Lo pasa quien acaba
        // de elegirlo; si no, el de este render.
        const tipoMedir = typeof tipo === 'string' ? tipo : tipoInfo.tipo;
        setCargando(true); setError(null);
        // El contorno de la vivienda: `undefined` es «el mismo de antes», `null`
        // es «sin contorno». Lo que no traiga sus vértices no viaja.
        const antes = recortePedido.current;
        if (recorte !== undefined) {
            recortePedido.current = Array.isArray(recorte?.poligono) && recorte.poligono.length >= 3
                ? recorte : null;
        }
        // Las zonas, igual: `undefined` es «las mismas de antes».
        const zonasAntes = zonasPedidas.current;
        if (zonas !== undefined) zonasPedidas.current = soloLista(zonas) || [];
        try {
            // Los CUERPOS que se dejan fuera viajan con la petición: el motor
            // vuelve a MEDIR el edificio sin ellos —la pared que separaba el
            // garaje de la casa aparece entonces como lo que es— en vez de
            // tachar sus paredes y dejar la casa abierta por ahí.
            const fuera = soloLista(cuerposFuera) ?? cuerposPedidos.current;
            cuerposPedidos.current = fuera || [];
            const data = await postEnvolvente(api(id, 'geometria'),
                { referencia_catastral: rc, cuerpos_excluidos: fuera || [],
                  recorte_vivienda: recortePedido.current,
                  zonas_fuera: zonasPedidas.current.map(({ nivel, poligono, uso }) =>
                      ({ nivel, poligono, uso })),
                  tipo_edificio_ce3x: tipoMedir,
                  // El croquis a mano alzada, cuando se está ajustando uno.
                  ...(extra && typeof extra === 'object' && !extra.nativeEvent ? extra : {}) },
                // Repetible: medir NO escribe nada —lee Catastro, y el motor lo
                // tiene cacheado—, así que una petición que no ha llegado se
                // puede volver a mandar sin consecuencias.
                { haciendo: 'construir la envolvente', repetible: true });
            // Lo pedido, con la CLAVE que le da hoy el motor (un «_partN»
            // guardado se traduce): la siguiente medición la manda ya así.
            cuerposPedidos.current = cuerposDeHoy(cuerposPedidos.current, data?.cuerpos_traduccion);
            setGeo(data);
            // La respuesta, y no un `true`: quien ajusta un croquis necesita los
            // polígonos que devuelve el motor. Sigue siendo «verdadero».
            return data;
        } catch (e) {
            // Ya viene redactado: qué ha fallado y qué hacer con ello. El
            // respaldo es por si algo revienta antes de llegar a la petición.
            setError(e.mensaje || e.message || 'No se pudo construir la envolvente.');
            // Un contorno que el motor rechaza no se queda como «el pedido»:
            // la siguiente medición volvería a mandarlo y a fallar igual.
            recortePedido.current = antes;
            zonasPedidas.current = zonasAntes;
            return false;
        } finally {
            setCargando(false);
        }
    }

    /**
     * Volver a MEDIR conservando lo que se lleva hecho.
     *
     * ⚠ El plano se siembra desde `trabajoPrevio` —lo que se leyó al ABRIR la
     * ventana—, así que al llegar la geometría nueva se resembraba con aquello y
     * los huecos puestos desde entonces desaparecían. Se le pasa el trabajo
     * ACTUAL, que es lo que el certificador tiene delante.
     *
     * Lo que no se conserva es lo que ya no existe: si un cerramiento se va con
     * el cuerpo que se acaba de quitar, sus huecos se van con él — y eso es lo
     * correcto, porque esa pared ya no está en el edificio.
     */
    async function volverAMedir(cambios = {}) {
        // Mismo cuidado que en `traerGeometria`: lo que llegue aquí acaba dentro
        // del cuerpo de un POST, y un evento de React no se puede serializar.
        // Hoy nadie la engancha a un `onClick`; esto es para que el día que lo
        // hagan no se repita el fallo del 16/09/2026.
        const limpio = (cambios && !cambios.nativeEvent && !cambios.target) ? cambios : {};
        const previo = plano.trabajo || trabajoPrevio || {};
        const actual = { ...previo, ...limpio };
        setTrabajoPrevio(actual);
        const ok = await traerGeometria(actual.cuerpos_fuera || [],
                                        actual.recorte_vivienda || null, undefined,
                                        actual.zonas_fuera || []);
        // Si no se ha podido medir, lo pedido NO se queda guardado: el plano
        // en pantalla sigue siendo el de antes y el trabajo tiene que decir lo
        // mismo que él.
        if (!ok) setTrabajoPrevio(previo);
        return ok;
    }

    // ── DELIMITAR LA VIVIENDA (adosados en una comunidad) ────────────────────
    // Se dibuja en el lienzo y se guarda en el MUNDO: al recortar, el motor
    // encuadra la casa y el lienzo cambia de origen. La traslación la da el
    // propio `georef` de la geometría que hay en pantalla.
    async function cerrarRecorte(poly) {
        setDibujandoRecorte(null);
        if (!poly || poly.length < 3) return;
        const t = lienzoAMundo(geo?.georef);
        if (!t) { setError('No se puede situar el contorno: falta la georreferencia del plano.'); return; }
        const r2 = v => Math.round(v * 100) / 100;
        const poligono = poly.map(([x, y]) => [r2(x + t.dx), r2(t.y0 - y)]);
        const ok = await volverAMedir({
            recorte_vivienda: { poligono, area_m2: Math.round(areaPoligono(poly) * 10) / 10 },
        });
        if (ok) onAviso?.('Vivienda delimitada: el edificio se ha vuelto a medir y lo de '
                          + 'fuera del contorno cuenta como las casas de al lado (medianera).');
    }
    async function quitarRecorte() {
        setDibujandoRecorte(null);
        const ok = await volverAMedir({ recorte_vivienda: null });
        if (ok) onAviso?.('Contorno quitado: se vuelve a medir todo lo construido de la parcela.');
    }

    /**
     * DELIMITAR LA VIVIENDA con el contorno dibujado EN EL MÓVIL (o quitarlo,
     * con `poligono` a null). Es el MISMO recorte que el botón de aquí: el
     * contorno se pasa del lienzo del teléfono al mundo con su `marco` y se
     * vuelve a medir. Lo que se devuelve es lo que el teléfono enseña —cuántas
     * medianeras y fachadas han salido— y la planta nueva, para que siga sobre
     * las paredes de ahora.
     */
    async function delimitarDesdeMovil(planta, poligono) {
        const marco = planta?.marco;
        if (poligono && !marco) {
            return { ok: false, tipo: 'vivienda',
                     texto: 'Falta la georreferencia del plano: vuelve a traer la envolvente en el ordenador.' };
        }
        const recorte = poligono
            ? { poligono: contornoAlMundo(poligono, marco), area_m2: Math.round(areaPoligono(poligono) * 10) / 10 }
            : null;
        const zonas = ((plano.trabajo || trabajoPrevio || {}).zonas_fuera || [])
            .filter(z => z.nivel === planta.nivel);
        setDibujandoRecorte(null);
        const data = await volverAMedir({ recorte_vivienda: recorte });
        if (!data) {
            return { ok: false, tipo: 'vivienda',
                     texto: 'No se ha podido medir con ese contorno: mira el aviso en el ordenador.' };
        }
        const pl = (data.plantas || []).find(p => p.id === planta.id)
            || (data.plantas || []).find(p => p.nivel === planta.nivel);
        const lineas = lineasResumen(resumenParedes(pl?.muros || []));
        if (pl?.superficie) lineas.push(`${pl.nombre || planta.nombre}: ${Math.round(pl.superficie)} m²`);
        onAviso?.(recorte
            ? 'Desde el móvil: vivienda delimitada. Se ha vuelto a medir y lo de fuera del contorno '
              + 'cuenta como las casas de al lado (medianera).'
            : 'Desde el móvil: contorno quitado. Se vuelve a medir todo lo construido de la parcela.');
        return {
            ok: true, tipo: 'vivienda', lineas,
            texto: recorte ? 'Vivienda delimitada.' : 'Contorno quitado: se mide toda la parcela.',
            zonasMundo: zonas,
            recorteMundo: recorte?.poligono || null,
            muros: (pl?.muros || []).map(m => ({ svg: m.svg, ...metaParedMovil(m) })),
            marcoNuevo: lienzoAMundo(data.georef),
        };
    }

    /**
     * Contra qué da una pared, dicho EN EL MÓVIL: se aplica con el mismo
     * `reclasifica` del panel de la pared. Lo que hay que mirar después (una
     * fachada sin rumbo, huecos en una pared que ya no da fuera) se dice.
     */
    function reclasificarDesdeMovil({ pared, contra } = {}) {
        const m = plano.muros?.[pared];
        if (!m) return { ok: false, texto: 'Esa pared ya no está en el plano: se ha vuelto a medir.' };
        const valor = contraParaReclasificar(m, contra);
        if (valor === undefined) return { ok: false, texto: 'Una pared da al exterior, al vecino o a un local.' };
        plano.reclasifica(pared, valor);
        const etiqueta = (TIPOS_PARED.find(t => t.id === contra)?.etiqueta || contra).toLowerCase();
        let texto = `${nombreDe(m)}: ${etiqueta}.`;
        const huecos = (m.huecos || []).length;
        if (contra === 'FACHADA' && !m.orientacion && !m.orientacion_manual) {
            texto += ' Falta decir hacia dónde da: elígelo en el ordenador.';
        }
        if (contra !== 'FACHADA' && huecos) {
            texto += ` Tenía ${huecos === 1 ? 'un hueco' : `${huecos} huecos`}: quítalos en el ordenador o vuelve a exterior.`;
        }
        onAviso?.(`Desde el móvil: ${texto}`);
        return { ok: true, texto };
    }

    // ── LO QUE NO ES VIVIENDA DENTRO DE UNA PLANTA (el garaje de la baja) ─────
    // Al contrario que el contorno —un prisma que vale para todas las plantas—,
    // la zona se resta SOLO de la planta en la que se dibuja: el garaje de la
    // planta baja con la vivienda encima. Se guarda en el MUNDO por lo mismo
    // que el contorno: al volver a medir, el lienzo cambia de origen.
    async function cerrarZona(planta, poly) {
        setDibujandoZona(null);
        if (!poly || poly.length < 3 || !planta) return;
        const t = lienzoAMundo(geo?.georef);
        if (!t) { setError('No se puede situar la zona: falta la georreferencia del plano.'); return; }
        const r2 = v => Math.round(v * 100) / 100;
        const zona = {
            nivel: planta.nivel, planta: planta.id, uso: usoZona,
            poligono: poly.map(([x, y]) => [r2(x + t.dx), r2(t.y0 - y)]),
            area_m2: Math.round(areaPoligono(poly) * 10) / 10,
        };
        const siguiente = [...(plano.zonasFuera || []), zona];
        const ok = await volverAMedir({ zonas_fuera: siguiente });
        if (ok) onAviso?.(`${ETIQUETA_USO_ZONA[usoZona]} fuera de ${planta.nombre || 'la planta'}: `
                          + 'se ha vuelto a medir solo esa planta. La pared contra ella pasa a ser '
                          + 'una partición y la planta de encima no se toca.');
    }
    async function quitarZona(i) {
        const siguiente = (plano.zonasFuera || []).filter((_, k) => k !== i);
        const ok = await volverAMedir({ zonas_fuera: siguiente });
        if (ok) onAviso?.('Zona quitada: vuelve a contar como vivienda.');
    }

    // ── EL CROQUIS A MANO ALZADA ─────────────────────────────────────────────
    // Se pinta DÓNDE está el garaje, el porche…, sin medir nada, y el motor lo
    // endereza y lo ajusta a los m² que Catastro declara en esa planta (ver
    // `gis/croquis.py`). Lo que sale son ZONAS como las de «Quitar una zona», y
    // SUSTITUYEN a las que ya hubiera en esa planta: el croquis la describe
    // entera. Una sola petición: se ajusta y se mide a la vez.
    //
    // Devuelve cómo ha ido ({ ok, texto, lineas }): cuando lo ha pedido el
    // MÓVIL, es lo que se le enseña allí. Los trazos pueden llegar dados (los
    // que manda el teléfono), porque el estado de esta vista va un render por
    // detrás de lo que acaba de llegar.
    async function ajustarCroquis(planta, ajustar = true, trazosDados = null) {
        const trazos = trazosDados || trazosCroquis[planta.id] || [];
        if (!trazos.length) return { ok: false, texto: 'No hay nada pintado.' };
        const t = lienzoAMundo(geo?.georef);
        if (!t) {
            setError('No se puede situar el croquis: falta la georreferencia del plano.');
            return { ok: false, texto: 'Falta la georreferencia del plano: vuelve a traer la envolvente en el ordenador.' };
        }
        const r2 = v => Math.round(v * 100) / 100;
        const croquis = trazos.map(tr => ({
            nivel: planta.nivel, uso: tr.uso,
            poligono: simplificarTrazo(tr.pts).map(([x, y]) => [r2(x + t.dx), r2(t.y0 - y)]),
        }));
        const previo = plano.trabajo || trabajoPrevio || {};
        const otras = (previo.zonas_fuera || []).filter(z => z.nivel !== planta.nivel);
        setTrabajoPrevio({ ...previo, zonas_fuera: otras });
        const data = await traerGeometria(previo.cuerpos_fuera || [], previo.recorte_vivienda || null,
                                          undefined, otras,
                                          { croquis, croquis_ajustar: ajustar });
        if (!data) {
            setTrabajoPrevio(previo);
            return { ok: false, texto: 'No se ha podido ajustar: mira el aviso en el ordenador.' };
        }
        const hechas = (data.croquis_ajustado || []).map(z => ({
            nivel: z.nivel, planta: planta.id, uso: z.uso, poligono: z.poligono,
            area_m2: z.area_m2,
        }));
        const nuevas = [...otras, ...hechas];
        // Lo que se pedirá al volver a medir: ya con el croquis como zonas.
        zonasPedidas.current = nuevas;
        setTrabajoPrevio({ ...previo, zonas_fuera: nuevas });
        setTrazosCroquis(c => ({ ...c, [planta.id]: [] }));
        setCroquisPlanta(null);
        // m² sin decimales: el croquis los AJUSTA, no los mide (el mismo garaje
        // salía como 120,99 aquí, 121,0 en la barra y 122 en Catastro).
        const resumen = (data.croquis_ajustado || []).map(z =>
            `${ETIQUETA_USO_ZONA[z.uso] || z.uso} ${Math.round(Number(z.area_m2) || 0)} m²`
            + (z.catastro_m2 ? ` (Catastro ${Math.round(Number(z.catastro_m2) || 0)})` : ''));
        onAviso?.(resumen.length
            ? `Croquis ${ajustar ? 'ajustado a Catastro' : 'aplicado tal cual'} en `
              + `${planta.nombre || 'la planta'}: ${resumen.join(' · ')}. Lo demás es vivienda.`
            : 'El croquis no ha dado ninguna zona: mira el diagnóstico.');
        // Lo que ha quedado de la planta tras volver a medir: el móvil lo
        // necesita para no pintar las zonas nuevas sobre las paredes de antes.
        const nueva = (data.plantas || []).find(p => p.id === planta.id)
            || (data.plantas || []).find(p => p.nivel === planta.nivel);
        const remedida = {
            zonasMundo: hechas,
            muros: (nueva?.muros || []).map(m => ({ svg: m.svg, ...metaParedMovil(m) })),
            marcoNuevo: lienzoAMundo(data.georef),
        };
        return resumen.length
            ? { ok: true, lineas: resumen, ...remedida,
                texto: `${ajustar ? 'Ajustado a Catastro' : 'Aplicado tal cual'} en ${planta.nombre || 'la planta'}.` }
            : { ok: false, texto: 'El croquis no ha dado ninguna zona (¿cae fuera de las paredes?).', ...remedida };
    }

    // Los trazos del móvil, del lienzo en que se abrió la sesión al de ahora.
    function trazosAlLienzo(trazos, marco) {
        const d = deltaLienzo(marco, lienzoAMundo(geo?.georef));
        if (!d) return trazos || [];
        return (trazos || []).map(t => ({
            ...t, pts: (t.pts || []).map(([x, y]) => [x + d[0], y + d[1]]) }));
    }


    // Lo que se ha revisado en el TELÉFONO sobre la foto de una pared: lo pone en
    // el plano `ponerHuecosDelMovil` (la misma función que el popup de aquí) y
    // aquí se escribe la marca de la foto, que necesita la sesión.
    async function ponerHuecosDesdeMovil(pedido) {
        const r = await ponerHuecosDelMovil(plano, pedido, {
            ponerMarcas: (cuerpo) => axios.put(api(id, 'fotos/marcas'), cuerpo),
        });
        if (r.ok) {
            window.dispatchEvent(new CustomEvent('envolvente:fotos'));
            onAviso?.(`Desde el móvil: ${r.texto}`);
        }
        return r;
    }

    // El ajuste pulsado AQUÍ con una sesión del móvil abierta en esa planta: el
    // teléfono también tiene que enterarse (y dejar de enseñar lo ya aplicado).
    async function ajustarCroquisDesdeAqui(planta, ajustar) {
        const r = await ajustarCroquis(planta, ajustar);
        if (movil.sesion?.planta?.id === planta.id) movil.responder(respuestaParaElMovil(r, movil.sesion.planta.marco));
    }

    // Abrir el croquis en el MÓVIL: a la sesión solo va la geometría de esa
    // planta (paredes, lienzo, zonas ya restadas) y lo que Catastro declara que
    // no es vivienda; la cartografía la pone el backend con su caché.
    async function abrirCroquisMovil(planta, { modo = 'croquis' } = {}) {
        if (!geo?.georef) { setError('Falta la georreferencia del plano: vuelve a traer la envolvente.'); return; }
        if (movil.sesion) movil.cerrar();
        setDibujandoCubierta(null);
        setDibujandoRecorte(null);
        setDibujandoZona(null);
        // Se pinta en el teléfono: aquí se mira. Pintar en los dos sitios a la
        // vez haría que lo de uno pisara lo del otro.
        setCroquisPlanta(null);
        const marco = lienzoAMundo(geo.georef);
        const ok = await movil.abrir({ id: planta.id, nombre: planta.nombre, nivel: planta.nivel, marco }, {
            planta: { id: planta.id, nombre: planta.nombre, nivel: planta.nivel },
            muros: (planta.muros || []).filter(m => (m.svg || []).length >= 2)
                .map(m => ({ svg: m.svg, ...metaParedMovil(plano.muros?.[m.id] || m) })),
            lienzo: plano.lienzo,
            zonas: zonasLienzo.filter(z => z.nivel === planta.nivel)
                .map(z => ({ uso: z.uso, lienzo: z.lienzo })),
            catastro: (geo?.construcciones || []).filter(c => c.nivel === planta.nivel && !c.cuenta)
                .map(c => ({ uso: c.uso, superficie: c.superficie })),
            trazos: trazosCroquis[planta.id] || [],
            // La PROPUESTA de croquis: en el teléfono se ofrece igual («Partir de
            // la propuesta»), con el motivo de cada mancha.
            propuesta: (propuestaCroquis[planta.id] || []).map(t => ({ uso: t.uso, pts: t.pts, por_que: t.por_que })),
            georef: geo.georef,
            // El contorno de la vivienda ya aplicado (adosados), en este lienzo
            // —el del teléfono, que se abre ahora—, y en qué pestaña se abre.
            recorte: recorteLienzo?.lienzo || null,
            modo,
        });
        // El teléfono ya tiene la planta de ESTA geometría: no hay nada que
        // ponerle al día hasta que se vuelva a medir.
        if (ok) {
            geoEnElMovil.current = geo;
            firmaEnElMovil.current = firmaParedes(planta.muros);
            setVerQrMovil(true);
        }
    }

    /**
     * Lo dibujado en la PIZARRA del teléfono, ya interpretado allí: se aplica
     * con `aplicaPizarra` —lo mismo que un trazo hecho aquí—. Las paredes nuevas
     * vienen en el lienzo del teléfono y se trasladan al de ahora; y «Así es
     * como está» dicho desde el móvil es el MISMO botón que el de aquí.
     */
    async function pizarraDesdeMovil(accion, plantaSesion) {
        if (!accion) return { ok: false, texto: 'No ha llegado nada.' };
        if (accion.accion === 'asi_es') {
            try {
                const r = await confirmarAsiEs({ nota: accion.nota || '',
                                                 avisarClaude: !!accion.avisar_claude && veInterno });
                const t = [`Revisión${r?.revision?.n ? ` nº ${r.revision.n}` : ''} guardada y anotada.`];
                if (r?.claude?.pedido) t.push('Claude se ha puesto a rehacer el CEE con tus cambios.');
                else if (r?.claude) t.push(`Claude no se ha enterado: ${r.claude.motivo || 'el asistente no responde'}.`);
                onAviso?.('Desde el móvil: «Así es como está».');
                return { ok: true, texto: t.join(' ') };
            } catch (e) {
                return { ok: false, texto: e?.response?.data?.error || e.message };
            }
        }
        let a = accion;
        if (a.accion === 'paredes') {
            const d = deltaLienzo(plantaSesion?.marco, lienzoAMundo(geo?.georef)) || [0, 0];
            a = { ...a, tramos: (a.tramos || []).map(t => t.map(([x, y]) => [x + d[0], y + d[1]])) };
        }
        const r = plano.aplicaPizarra(plantaSesion?.id, a);
        if (r?.texto) onAviso?.(`Desde el móvil: ${r.texto}`);
        return r;
    }

    // ── La cartografía del Catastro DEBAJO del plano ─────────────────────────
    // Una medianera lo es por lo que hay AL OTRO LADO, y el plano ya dibuja los
    // colindantes; con la cartografía de verdad debajo deja de haber que fiarse
    // de cómo la clasificó Catastro. Encaja sin ajustar nada porque se le pide
    // al WMS el MISMO rectángulo en el que el motor dibujó (`geo.georef`).
    //
    // Se pide A MANO y se cachea en el backend por rectángulo: al otro lado
    // está el mismo WMS del que depende el buscador de la app.
    // Encendida POR DEFECTO: comprobar contra qué da cada pared es el trabajo,
    // no un extra. Se separa la INTENCIÓN (`quiereCatastro`) de los datos
    // (`catastro`) para que apagarla no la vuelva a pedir en bucle.
    //
    // El FONDO es uno: la cartografía del Catastro, la VISTA AÉREA (ortofoto
    // del PNOA, ver `logic/ortofoto.js`) o nada. No caben dos: la cartografía
    // es un papel opaco y taparía la foto. La elección se recuerda en ESTE
    // navegador —quien trabaja con la foto la quiere en el siguiente
    // expediente—, y sin nada guardado sale el Catastro, como siempre.
    const [fondo, setFondo] = useState(() => {
        try {
            const v = localStorage.getItem(CLAVE_FONDO);
            return ['catastro', 'satelite', 'ninguno'].includes(v) ? v : 'catastro';
        } catch { return 'catastro'; }
    });
    const quiereCatastro = fondo === 'catastro';
    const verSatelite = fondo === 'satelite';
    const cambiarFondo = useCallback((f) => {
        setFondo(f);
        try { localStorage.setItem(CLAVE_FONDO, f); } catch { /* sin almacenamiento: da igual */ }
    }, []);
    const [catastro, setCatastro] = useState(null);
    const [trayendoCatastro, setTrayendoCatastro] = useState(false);
    const [falloCatastro, setFalloCatastro] = useState(null);

    const traerCatastro = useCallback(async (georef) => {
        setTrayendoCatastro(true);
        try {
            const { data } = await axios.post(api(id, 'cartografia'), { georef });
            if (data.aviso) { setFalloCatastro(data.aviso); return; }
            setCatastro({ ...data, en_el_lienzo: georef.en_el_lienzo });
            setFalloCatastro(null);
        } catch (e) {
            setFalloCatastro(e.response?.data?.error
                || 'No se ha podido traer la cartografía del Catastro.');
        } finally {
            setTrayendoCatastro(false);
        }
    }, [id]);

    // Se pide en cuanto hay plano. Un fallo NO se reintenta —quedaría pidiéndole
    // al mismo WMS una y otra vez— y NO se saca por el aviso de error de la
    // pantalla: el plano funciona igual sin fondo, y un error rojo por algo
    // accesorio tapa los que sí hay que leer.
    useEffect(() => {
        if (!quiereCatastro || catastro || trayendoCatastro || falloCatastro) return;
        if (!geo?.georef) return;
        traerCatastro(geo.georef);
    }, [quiereCatastro, catastro, trayendoCatastro, falloCatastro,
        geo?.georef, traerCatastro]);

    // Al volver a medir, la cartografía de antes es de OTRO rectángulo.
    useEffect(() => { setCatastro(null); setFalloCatastro(null); }, [geo?.georef]);

    function verCatastro(encender) {
        cambiarFondo(encender ? 'catastro' : 'ninguno');
        if (encender) setFalloCatastro(null);   // volver a pulsar es reintentar
    }
    // La vista aérea no pide nada a nuestro servidor: las teselas las baja el
    // navegador del IGN, y las coloca el plano (`PlanoPlanta`).
    function ponSatelite(encender) {
        cambiarFondo(encender ? 'satelite' : 'ninguno');
    }

    // ── Qué construcciones CUENTAN ───────────────────────────────────────────
    // Se marca al abrir la oportunidad, pero el error se ve con el PLANO
    // delante: la planta que consta como almacén y es vivienda. Se escribe en la
    // OPORTUNIDAD, que es la fuente — guardarlo aquí aparte dejaría dos sitios
    // contestando a la misma pregunta.
    const [guardandoConstrucciones, setGuardandoConstrucciones] = useState(false);

    /**
     * Marcar una construcción y VOLVER A MEDIR, en el mismo gesto.
     *
     * Antes se guardaba y salía un aviso de «ahora vuelve a medir»: marcar la
     * planta que faltaba y que el plano siguiera enseñando la de antes es
     * justo el estado en el que uno se cree que ya está hecho. Las medidas las
     * hace el motor, así que hay que pedírselas — pero eso es cosa nuestra, no
     * un paso que deba dar él.
     *
     * Cuesta poco: Catastro ya está en la caché del motor, así que volver a
     * medir no es otra consulta al WAF.
     */
    async function cambiarConstrucciones(elegidas) {
        const antes = geo?.construcciones || [];
        setGuardandoConstrucciones(true);
        // Se pinta ya: esperar a la red para mover una casilla se siente roto.
        setGeo(v => (v ? { ...v, construcciones: antes.map(
            c => ({ ...c, cuenta: elegidas.includes(c.clave || c.codigo) })) } : v));
        try {
            await axios.put(api(id, 'construcciones'),
                { elegidas, construcciones: antes });
        } catch (e) {
            setError(e.response?.data?.error
                || 'No se ha podido guardar qué construcciones cuentan.');
            // Se devuelve lo que de verdad consta: dejar la casilla marcada
            // después de un fallo es enseñar un cambio que no existe.
            setGeo(v => (v ? { ...v, construcciones: antes } : v));
            setGuardandoConstrucciones(false);
            return;
        }
        setGuardandoConstrucciones(false);
        // Y se vuelve a medir con lo marcado puesto. El popup de «midiendo el
        // edificio» sale solo, que es lo que dice que esto tarda.
        await volverAMedir();
    }

    // Se guarda SOLO, con un freno: cada ventana que se pone es un cambio de
    // estado, y guardar a cada tecla sería una escritura por pulsación. El
    // botón de guardar sigue existiendo para quien quiera asegurarse — pero
    // que alguien se olvide de pulsarlo no puede costarle el trabajo.
    useEffect(() => {
        const t = plano.trabajo && { ...plano.trabajo, ajustes };
        if (!id || !t) return;
        const json = JSON.stringify(t);
        if (json === ultimo.current) return;
        const espera = setTimeout(() => {
            setEstadoGuardado('guardando');
            axios.put(api(id, 'trabajo'), { trabajo: t })
                .then(() => { ultimo.current = json; setEstadoGuardado('guardado'); })
                .catch(() => setEstadoGuardado('error'));
        }, 1200);
        return () => clearTimeout(espera);
    }, [plano.trabajo, ajustes, id]);

    // Mientras Claude rehace el CEE sobre la revisión a mano, se pregunta de vez
    // en cuando en qué va: cuando termina, la franja lo dice y ofrece recargar.
    useEffect(() => {
        if (!id || revision?.estado !== 'PEDIDO') return undefined;
        const t = setInterval(() => {
            axios.get(api(id, 'revision'))
                .then(({ data }) => { if (data?.revision) setRevision(data.revision); })
                .catch(() => { /* se vuelve a preguntar */ });
        }, 20000);
        return () => clearInterval(t);
    }, [id, revision?.estado]);

    /**
     * «✓ Así es como está»: se GUARDA el trabajo ya (sin esperar al freno del
     * autoguardado: la IA va a leerlo en segundos), se registra la revisión con
     * la lista de cambios de la pizarra y, si se pide, se avisa a Claude. Los
     * cambios pasan a la revisión y la lista de la pizarra se vacía.
     */
    const confirmarAsiEs = async ({ nota, avisarClaude }) => {
        const t = plano.trabajo && { ...plano.trabajo, ajustes };
        if (t) {
            setEstadoGuardado('guardando');
            await axios.put(api(id, 'trabajo'), { trabajo: t });
            ultimo.current = JSON.stringify(t);
            setEstadoGuardado('guardado');
        }
        const { data } = await axios.post(api(id, 'revision'), {
            fase: fichaFase, nota, avisar_claude: avisarClaude,
            cambios: plano.pizarra?.cambios || [],
        });
        if (data?.revision) setRevision(data.revision);
        plano.limpiaPizarra();
        return data;
    };

    /** Lo que ha escrito Claude al rehacer: se vuelve a leer el trabajo guardado. */
    const recargarTrabajo = async () => {
        try {
            const { data } = await axios.get(api(id, 'trabajo'));
            if (data?.trabajo) {
                if (data.trabajo.ajustes) setAjustes(data.trabajo.ajustes);
                setTrabajoPrevio(data.trabajo);
                ultimo.current = null;
                onAviso?.('Plano recargado con lo que ha escrito Claude.');
            }
        } catch (e) {
            onAviso?.(`No se ha podido recargar: ${e?.response?.data?.error || e.message}`);
        }
    };

    // La otra cara del autoguardado: un error también se guarda solo. `restaurar`
    // vuelve a montar el plano desde la geometría con el trabajo de ese paso,
    // que es la MISMA función con la que se siembra al abrir — así no hay dos
    // formas de leer un trabajo.
    const deshacerCex = useDeshacer({
        trabajo: plano.trabajo, ajustes,
        onRestaurar: (t, aj) => { plano.restaurar(t); setAjustes(aj || {}); },
    });

    // Y si se cierra la pestaña con algo sin guardar, se avisa: es el único
    // momento en que el trabajo se puede perder de verdad.
    //
    // La pared SELECCIONADA no cuenta. Se guarda —es cómodo volver donde
    // estabas— pero no es trabajo: preguntando por ella, el navegador corta la
    // salida cada vez que se pulsa una pared y se cierra, y un aviso que salta
    // siempre se acaba respondiendo que sí sin leerlo, que es justo cuando se
    // pierde algo.
    useEffect(() => {
        const alSalir = (e) => {
            if (!plano.trabajo || !hayCambios(plano.trabajo, ajustes, ultimo.current)) return;
            e.preventDefault();
            e.returnValue = '';
        };
        window.addEventListener('beforeunload', alSalir);
        return () => window.removeEventListener('beforeunload', alSalir);
    }, [plano.trabajo, ajustes]);

    // La ficha se pide en cuanto hay geometría: se enseña ANTES de generar,
    // porque es donde se ve si el año o una transmitancia no son los que el
    // certificador daría por buenos.
    //
    // `ajustes` ENTRA en las dependencias: la ficha no es una foto fija de lo
    // derivado, es lo que el motor va a escribir. Cambiar el año de
    // construcción mueve la normativa y con ella las cuatro transmitancias, y
    // si no se volviera a pedir, el certificador vería su año nuevo con las U
    // del viejo — y generaría con esas. Va con freno de 500 ms porque se teclea
    // letra a letra; el eco inmediato de lo tecleado lo pone la propia vista.
    //: Qué fase se está PREVISUALIZANDO. La envolvente es la misma en las dos, así
    //: que lo único que cambia en la ficha es el generador — pero enseñar la
    //: caldera mientras se pulsa «generar el FINAL» sería la pantalla
    //: contradiciendo al botón.
    const [fichaFase, setFichaFase] = useState('inicial');

    //: Las MEDIDAS DE MEJORA que se van a escribir. `null` = las que marca la
    //: fase por defecto (la aerotermia en el inicial, el autoconsumo en el
    //: final); un array = lo que se ha elegido. Van POR FASE —lo que procede
    //: proponer en cada certificado es distinto— y se GUARDAN con el trabajo
    //: (`ajustes.medidas_elegidas`, 2026-10-15): es la RECETA del `.cex`, la
    //: misma que deja la skill. Antes vivían solo aquí y se perdían al cerrar,
    //: así que la ventana no enseñaba las medidas que la skill había escrito.
    const medidasSel = Array.isArray(ajustes.medidas_elegidas?.[fichaFase])
        ? ajustes.medidas_elegidas[fichaFase] : null;
    const setMedidasSel = (lista) => setAjustes(a => {
        const todas = { ...(a.medidas_elegidas || {}) };
        if (Array.isArray(lista)) todas[fichaFase] = lista; else delete todas[fichaFase];
        const n = { ...a, medidas_elegidas: todas };
        if (!Object.keys(todas).length) delete n.medidas_elegidas;
        return n;
    });
    const cambiarFicha = (f) => setFichaFase(f);

    //: Lo SEÑALADO, también en la previsualización (antes solo al generar): la
    //: ficha que se ve es entonces exactamente la que se escribiría, y su HUELLA
    //: se puede comparar con la del `.cex` de Drive. Va como TEXTO a las
    //: dependencias: el objeto se rehace en cada pintado.
    const senaladoTxt = geo?.geometria
        ? JSON.stringify(plano.loSenalado(ajustes, { lienzoAMundo: lienzoAMundo(geo.georef) }))
        : null;

    useEffect(() => {
        if (!geo?.geometria || !id) return;
        let vivo = true;
        const t = setTimeout(() => {
            axios.post(api(id, 'ficha'), { geometria: geo.geometria, ajustes,
                                              envolvente: senaladoTxt ? JSON.parse(senaladoTxt) : undefined,
                                              fase: fichaFase, medidas: medidasSel })
                .then(({ data }) => { if (vivo) setFicha(data); })
                .catch(() => { /* se verá al generar, que es quien manda */ });
        }, 500);
        return () => { vivo = false; clearTimeout(t); };
        // `medidasSel` sale de `ajustes`: ya está en las dependencias.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [geo, id, ajustes, refrescoFicha, fichaFase, senaladoTxt]);

    //: El SELLO del `.cex` de Drive de la fase que se ve: qué lleva, si está por
    //: calificar en el PC y si se ha tocado a mano. Una consulta a Drive: al
    //: abrir, al cambiar de fase y al generar — nunca en cada tecla.
    const [estadoCex, setEstadoCex] = useState({});
    const [refrescoEstado, setRefrescoEstado] = useState(0);
    useEffect(() => {
        if (!id) return;
        let vivo = true;
        axios.get(api(id, 'estado-cex', { fase: fichaFase }))
            .then(({ data }) => { if (vivo) setEstadoCex(e => ({ ...e, [fichaFase]: data })); })
            .catch(() => { /* sin sello que enseñar */ });
        return () => { vivo = false; };
    }, [id, fichaFase, refrescoEstado]);
    //: La huella de lo que se VE ahora, solo si la ficha es de esta fase.
    const huellaVista = ficha?.fase === fichaFase ? (ficha?.huella || null) : null;
    //: Lo que CAMBIA respecto a la versión escrita (`logic/versionesCex.js`):
    //: la foto de lo que se ve contra la que se guardó en el sello al escribirla.
    //: Se calcula aquí, en el navegador, ANTES de pulsar «Actualizar».
    const selloVista = estadoCex[fichaFase]?.sello || null;
    const cambiosAhora = useMemo(() => {
        if (!huellaVista || !ficha?.ficha || !selloVista?.foto) return null;
        try {
            return cambiosEntre(selloVista.foto, fotoDelTrabajo({
                ficha: ficha.ficha, geometria: geo?.geometria,
                zonas: Array.isArray(geo?.zonas_fuera) ? geo.zonas_fuera : null }));
        } catch { return null; }
    }, [huellaVista, ficha, selloVista, geo]);

    //: El VISTO BUENO de BROKERGY a una obra de la app (`darVistoBueno`, abajo).
    //: Mientras el PC la califica se vuelve a mirar cada 30 s: así se ve cuándo
    //: queda entregada, sin recargar.
    const [vistoBuenoEnCurso, setVistoBuenoEnCurso] = useState(false);
    const [vistoBuenoRes, setVistoBuenoRes] = useState(null);   // { tono, texto }
    const esperandoPc = !!estadoCex.inicial?.visto_bueno?.esperando_pc;
    useEffect(() => {
        if (!esperandoPc) return;
        const t = setInterval(() => setRefrescoEstado(n => n + 1), 30_000);
        return () => clearInterval(t);
    }, [esperandoPc]);

    // ── Lo que FALTA y el CROQUIS ───────────────────────────────────────────
    // «Faltan N para generar» (`faltaParaGenerar`, abajo, junto a las pestañas
    // de las que también tira): cada línea lleva a lo suyo — su pared, su
    // pestaña o el popup de las ventanas. Un número sin salida obligaba a
    // buscar la raya ámbar pared por pared.
    const [verPendientes, setVerPendientes] = useState(false);
    const irAPendiente = (it) => {
        const a = it.ir || {};
        if (a.apartado) { ir(a.apartado); return; }
        if (a.ventanas) { setVerVentanas(true); return; }
        const i = plantas.findIndex(p => p.id === a.planta);
        if (i >= 0 && plantas.length > 1) setEleccionPlanta(i);
        if (modo !== '2d') setModo('2d');
        if (a.muro) plano.setSel(a.muro);
    };
    //: Ir a una PARED desde el panel («Empezar por…», «pasar a…»). A diferencia
    //: de la lista de pendientes, NO cambia lo que se ve si la pared ya está a
    //: la vista: con «Las dos» delante, saltar a una sola planta sería quitarle
    //: a quien compara la mitad de lo que estaba mirando. Solo si su planta no
    //: se ve, se pasa a ella — seleccionar una pared que no está en pantalla es
    //: un panel que habla de algo que no se ve.
    const irAPared = (pid) => {
        const pl = plano.muros?.[pid]?.planta;
        if (pl != null && !aLaVez.some(p => p.id === pl)) {
            const i = plantas.findIndex(p => p.id === pl);
            if (i >= 0) setEleccionPlanta(i);
        }
        plano.setSel(pid);
    };
    //: Lo del Agente IA, abierto debajo de la tira de estado (ver `PildoraAgenteIa`).
    const [verAgente, setVerAgente] = useState(false);

    //: El CROQUIS en PDF (plano por planta con medidas + tablas del .cex). Se
    //: rehace en el servidor con lo GUARDADO, así que antes se guarda lo que
    //: haya pendiente del autoguardado. La pestaña se abre ANTES de esperar: si
    //: no, el navegador la bloquea por no venir de un clic.
    const [croquis, setCroquis] = useState(null);
    async function verCroquis() {
        if (croquis === 'haciendo') return;
        const w = window.open('', '_blank');
        try { w?.document.write('<p style="font:14px Arial;padding:24px">Preparando el croquis… (unos segundos)</p>'); } catch { /* noop */ }
        setCroquis('haciendo');
        try {
            const t = plano.trabajo && { ...plano.trabajo, ajustes };
            const json = t ? JSON.stringify(t) : null;
            if (t && json !== ultimo.current) {
                await axios.put(api(id, 'trabajo'), { trabajo: t });
                ultimo.current = json;
            }
            const { data } = await axios.post(api(id, 'croquis'), { fase: fichaFase }, { timeout: 300000 });
            if (w) w.location.href = data.link; else window.open(data.link, '_blank');
            setCroquis(null);
        } catch (e) {
            try { w?.close(); } catch { /* noop */ }
            setCroquis(null);
            setError(`No se ha podido preparar el croquis: ${e.response?.data?.error || e.message}`);
        }
    }

    // ── Las IMÁGENES de portada ──────────────────────────────────────────────
    // La foto de fachada y el croquis de parcela que van DENTRO del .cex. Se
    // piden a demanda y NUNCA solas: son dos consultas a Catastro y esta
    // pantalla se abre muchas veces. El backend las cachea por referencia
    // catastral, así que mirarlas aquí no cuesta una petición más al generar.
    const [imagenes, setImagenes] = useState(null);
    const [trayendoImagenes, setTrayendoImagenes] = useState(false);

    const traerImagenes = useCallback(async () => {
        setTrayendoImagenes(true);
        try {
            const { data } = await axios.post(api(id, 'imagenes'),
                { geometria: geo?.geometria });
            setImagenes(data);
        } catch (e) {
            setImagenes({ avisos: [e.response?.data?.error
                || 'No se han podido traer las imágenes de Catastro.'] });
        } finally {
            setTrayendoImagenes(false);
        }
    // `geo.geometria` y no `geo`: el objeto entero cambia de identidad en cada
    // render del padre y el efecto que las pide se relanzaría en bucle.
    }, [id, geo?.geometria]);

    /**
     * Poner OTRA imagen en lugar de la de Catastro.
     *
     * Se vuelve a pedir el par entero en vez de parchear el estado: lo que se
     * enseña tiene que ser lo que el backend va a escribir de verdad en el
     * fichero, y eso solo lo sabe el backend.
     */
    async function sustituirImagen(cual, fichero) {
        const fd = new FormData();
        fd.append('file', fichero);
        try {
            await axios.post(api(id, `imagenes/${cual}`), fd);
            await traerImagenes();
        } catch (e) {
            setImagenes(v => ({ ...(v || {}), avisos: [
                e.response?.data?.error || 'No se ha podido subir la imagen.',
                ...((v?.avisos) || [])] }));
        }
    }

    async function quitarImagen(cual) {
        try {
            await axios.delete(api(id, `imagenes/${cual}`));
            await traerImagenes();
        } catch (e) {
            setImagenes(v => ({ ...(v || {}), avisos: [
                e.response?.data?.error || 'No se ha podido quitar la imagen.',
                ...((v?.avisos) || [])] }));
        }
    }

    // ── La PLACA de la caldera ───────────────────────────────────────────────
    // La potencia de la caldera existente está en su placa y en ningún campo del
    // expediente, así que sin esto la instalación no se escribe en el .cex y hay
    // que abrir la foto y teclearla. La foto ya está en Drive: la sube el
    // instalador al slot de la etiqueta, a resolución original justamente para
    // que ese número se lea.
    //
    // Dos tiempos: primero se LEE y se enseña lo leído con su línea literal, y
    // solo entonces se aplica. De esto sale un dato que acaba en un certificado.
    const [placa, setPlaca] = useState(null);
    const [leyendoPlaca, setLeyendoPlaca] = useState(false);

    async function leerPlaca(aplicar = false) {
        setLeyendoPlaca(true);
        try {
            const { data } = await axios.post(
                `/api/expedientes/${id}/placa-caldera/ocr`, { aplicar });
            setPlaca(data);
            if (aplicar) {
                // El expediente ha cambiado, así que la ficha derivada también:
                // sin esto, la instalación seguiría saliendo vacía en pantalla.
                setRefrescoFicha(n => n + 1);
                onAviso?.(data.escrito?.length
                    ? 'Placa leída: la caldera ya consta en la instalación.'
                    : 'Leída, pero no había ningún hueco que rellenar.');
            }
        } catch (e) {
            setPlaca({ error: e.response?.data?.error || 'No se ha podido leer la placa.',
                       avisos: e.response?.data?.avisos || [] });
        } finally {
            setLeyendoPlaca(false);
        }
    }

    // ── Corregir al TITULAR o al TÉCNICO sin salir de aquí ───────────────────
    // Se escribe en la ficha de Clientes / Prescriptores, que es la fuente, y
    // después se vuelve a pedir la ficha: la compone el servidor desde ellas, y
    // sin esto la pantalla seguiría enseñando lo anterior. El error se DEVUELVE
    // para que lo enseñe el propio recuadro, junto al campo que se estaba
    // tecleando, y no en la barra de arriba.
    const guardarFuente = (que, aviso) => async (campos) => {
        await axios.put(api(id, que), { campos });
        setRefrescoFicha(n => n + 1);
        onAviso?.(aviso);
    };

    //: Qué .cex se está generando. La ENVOLVENTE es la misma en las dos fases —la
    //: obra no la toca—: lo único que cambia es el generador (la caldera que sale
    //: o la aerotermia que entra) y la carpeta donde acaba. Por eso son dos
    //: botones sobre el MISMO plano y no dos pantallas.
    const [generandoFase, setGenerandoFase] = useState(null);
    //: La fase que espera a que se conteste el popup. Solo se abre si queda algo
    //: por contestar (`ficha.faltan`): en un expediente ya resuelto, el botón
    //: genera directamente.
    const [preguntando, setPreguntando] = useState(null);

    function pedirGenerar(fase) {
        // Un tipo PROPUESTO como terciario y sin confirmar no se escribe a
        // ciegas: equivocar el programa obliga a rehacer el fichero entero. Se
        // pregunta, y con él contestado se vuelve a pulsar.
        if (!tipoInfo.elegido && tipoInfo.tipo !== 'residencial') {
            setVerTipo('cambiar');
            return;
        }
        // Solo se pregunta lo de la fase que se está previsualizando: `faltan` se
        // calcula con esos ajustes, y en el final no hay nada que preguntar
        // porque lo hereda del fichero que copia.
        const faltan = fase === fichaFase ? (ficha?.faltan || []) : [];
        if (faltan.length) setPreguntando({ fase, faltan });
        else generarCex(fase);
    }

    // ── EL ASISTENTE ─────────────────────────────────────────────────────────
    // Lo que el asistente necesita para el resumen y para validar, en el momento
    // de preguntar (no en cada pintado: el resumen se compone solo al pulsar).
    //: Las plantas que se están VIENDO: en la sencilla, una; en la completa, las
    //: de «Ver» (`aLaVez`). `sencilla` se lee al llamar, no al pintar.
    const plantasALaVista = () => (sencilla
        ? [plantas[Math.max(0, Math.min(soloPlanta ?? 0, plantas.length - 1))]].filter(Boolean)
        : aLaVez);
    const contextoAsistente = () => {
        const vista = plantasALaVista();
        return {
            plantas: plano.plantas, muros: plano.muros, zonas: plano.zonasFuera || [],
            t: geo?.georef ? lienzoAMundo(geo.georef) : null,
            catalogo: ficha?.medidas || [], elegidas: medidasSel, fase: fichaFase,
            defecto: huecosDefecto(ajustes), sel: plano.sel,
            // Nombres de PERSONA («Fachada norte 2»), los MISMOS de la vista
            // sencilla; la pared de la entrada; y la planta que se ve («la
            // fachada norte» con una en cada planta = la de la que se ve).
            nombres: nombresHumanosParedes(Object.values(plano.muros || {})),
            entrada: plano.entrada || null,
            planta: vista.length === 1 ? vista[0].id : null,
        };
    };
    //: Lo que acaba de cambiar el asistente se RESALTA en el plano unos segundos
    //: (hermano de «al volver a medir», `cambiosMedida`): paredes y huecos.
    const [resaltoAsistente, setResaltoAsistente] = useState(null);   // { paredes: Set, huecos: Set, at }
    useEffect(() => {
        if (!resaltoAsistente) return undefined;
        const t = setTimeout(() => setResaltoAsistente(null), 12000);
        return () => clearTimeout(t);
    }, [resaltoAsistente]);
    //: Si lo tocado no está en la planta que se ve, se pasa a la suya.
    const llevarAPlantaDe = (ids) => {
        const vista = plantasALaVista();
        const pls = ids.map(id => plano.muros?.[id]?.planta).filter(x => x != null);
        if (!pls.length || pls.some(pl => vista.some(p => p.id === pl))) return;
        const i = plantas.findIndex(p => p.id === pls[0]);
        if (i >= 0) setEleccionPlanta(i);
    };
    //: Pulsar un paso de la conversación lleva a su pared.
    const irAParedAsistente = (pid) => {
        if (!plano.muros?.[pid]) return;
        llevarAPlantaDe([pid]);
        plano.setSel(pid);
    };
    //: Lo que queda por hacer DESPUÉS de aplicar en el plano: volver a medir con
    //: las zonas nuevas y/o generar. Va por estado y un efecto porque `volverAMedir`
    //: y `generarCex` leen el plano de SU pintado: llamadas en el mismo clic
    //: medirían y escribirían el plano de antes del cambio.
    const [tareaAsistente, setTareaAsistente] = useState(null);   // { zonas, generar, listo, fase }
    //: Cuando el `.cex` NO sale (422 del motor), lo que hay que arreglar va al
    //: asistente (`arreglosParaGenerar`): los rumbos con sus dos botones, lo demás
    //: con su «Ir», y si el plano no lo explica, a Claude. `objetivo` es lo que se
    //: estaba haciendo —generar o dejarlo listo para firmar— y se retoma al
    //: arreglarlo. `intento`: cuántas veces seguidas ha fallado ya (el asistente
    //: no vuelve a probar solo más de `MAX_REINTENTOS_SOLOS`).
    const [incidenciaCex, setIncidenciaCex] = useState(null);   // { id, error, fase, objetivo, preguntas, otros, intento }
    const intentoArreglo = useRef(0);

    //: Cómo estaba TODO antes del último cambio del asistente: su «Deshacer»
    //: vuelve exactamente ahí (el trabajo y los ajustes, y si movió zonas,
    //: vuelve a medir con las de antes). La pila de Ctrl+Z va con freno y no
    //: sirve para esto: deshacer justo después de aplicar saltaría dos pasos.
    const antesAsistente = useRef(null);
    //: Quien espera a que acabe la tarea de DESPUÉS (volver a medir): el chat no
    //: dice «Hecho» hasta que el edificio está medido, y si no se ha podido, lo dice.
    const finTareaAsistente = useRef(null);
    const acabarTareaAsistente = (r) => {
        const fin = finTareaAsistente.current;
        finTareaAsistente.current = null;
        fin?.(r);
    };

    async function deshacerAsistente() {
        const a = antesAsistente.current;
        if (!a) throw new Error('No hay nada que deshacer.');
        antesAsistente.current = null;
        setResaltoAsistente(null);
        plano.restaurar(a.trabajo);
        setAjustes(a.ajustes || {});
        if (a.zonas && !(await volverAMedir({ zonas_fuera: a.zonas }))) {
            throw new Error('El plano ha vuelto atrás, pero no se ha podido volver a medir el edificio con las zonas de antes: vuelve a intentarlo.');
        }
    }

    //: `listo`: después, el visto bueno (`darVistoBueno`), y la promesa resuelve
    //: con lo que haya dicho (`{ listo: { tono, texto } }`). Sin pasos es solo
    //: la orden («genéralo», «déjalo listo»): el «Deshacer» sigue siendo el de antes.
    function aplicarAsistente(pasos, { generar = false, listo = false, fase = null } = {}) {
        if (pasos.length) {
            antesAsistente.current = {
                trabajo: plano.trabajo, ajustes,
                zonas: zonasAjustadas(plano.zonasFuera || [], pasos) ? (plano.zonasFuera || []) : null,
            };
        }
        if (tocaMuros(pasos)) {
            plano.aplicaAsistente(v => transformarMuros(v, pasos));
            // Lo que cambia se VE: resaltado, y en su planta si no es la que se ve.
            const t = tocadoPorPasos(pasos);
            if (t.paredes.length) {
                setResaltoAsistente({ paredes: new Set(t.paredes), huecos: new Set(t.huecos), at: Date.now() });
                llevarAPlantaDe(t.paredes);
            }
        }
        const med = medidasCambiadas(pasos);
        if (med) {
            // Por SU fase, que puede no ser la que se previsualiza.
            setAjustes(a => ({ ...a, medidas_elegidas: { ...(a.medidas_elegidas || {}), [med.fase]: med.elegidas } }));
        }
        const zonas = zonasAjustadas(plano.zonasFuera || [], pasos);
        if (!zonas && !generar && !listo) return { medido: null };
        // Devuelve cuándo ha ACABADO: con zonas, al terminar de medir (el
        // generar sigue solo, con su popup); con el visto bueno, cuando lo ha
        // dado o ha dicho por qué no.
        return new Promise((fin) => {
            finTareaAsistente.current = fin;
            setTareaAsistente({ zonas, generar, listo, fase, cambio: pasos.length > 0 });
        });
    }

    useEffect(() => {
        if (!tareaAsistente) return;
        const { zonas, generar, listo, fase, cambio, medido = null } = tareaAsistente;
        setTareaAsistente(null);
        (async () => {
            if (zonas) {
                const ok = await volverAMedir({ zonas_fuera: zonas });
                // Generar o el visto bueno, en el pintado SIGUIENTE: con la
                // geometría ya medida.
                if (ok && (generar || listo)) {
                    if (!listo) acabarTareaAsistente({ medido: true });
                    setTareaAsistente({ zonas: null, generar, listo, fase, cambio, medido: true });
                    return;
                }
                acabarTareaAsistente({ medido: !!ok });
                return;
            }
            if (listo) {
                acabarTareaAsistente({ medido, listo: await darVistoBueno({ generarAntes: !!cambio }) });
                return;
            }
            acabarTareaAsistente({ medido });
            if (generar) pedirGenerar(fase || fichaFase);
        })();
    }, [tareaAsistente]);   // eslint-disable-line react-hooks/exhaustive-deps

    //: El `.cex` de Drive se guardó a mano en CE3X después de generarlo: el
    //: backend no lo pisa sin un «sí» (`forzar`). Aquí se guarda la pregunta.
    const [tocadoCex, setTocadoCex] = useState(null);   // { fase, respuestas, texto }

    //: Devuelve lo guardado, o null si no se ha generado (el fallo o la pregunta
    //: ya están en pantalla). `conVistoBueno`: lo pide el visto bueno, que enseña
    //: su propio resultado (sin el popup de «generado»).
    async function generarCex(fase = 'inicial', respuestas = null, forzar = false, { conVistoBueno = false } = {}) {
        setPreguntando(null);
        setTocadoCex(null);
        // Lo contestado se guarda como AJUSTE del trabajo, que es lo que ya se
        // persiste en el expediente: se pregunta una vez, no en cada generación.
        const cfg = respuestas ? { ...ajustes, ...respuestas } : ajustes;
        if (respuestas) setAjustes(cfg);
        setGenerando(true); setGenerandoFase(fase);
        setError(null); setAvisos(null); setGuardado(null);
        try {
            const data = await postEnvolvente(api(id, 'cex'), {
                geometria: geo.geometria,
                // Con la traslación del lienzo al mundo: es lo que permite al
                // motor intersecar el polígono de la cubierta con el tejado real.
                envolvente: plano.loSenalado(cfg, { lienzoAMundo: lienzoAMundo(geo.georef) }),
                // Lo marcado solo vale para la fase que se está previsualizando:
                // generar la OTRA con esa elección escribiría en un certificado
                // las medidas que se eligieron para el contrario.
                medidas: fase === fichaFase ? medidasSel : null,
                ajustes: cfg, fase,
                // Lo que no es vivienda, por planta: solo para la FOTO de la
                // versión (decir qué cambió en la siguiente). No va al motor.
                zonas: Array.isArray(geo?.zonas_fuera) ? geo.zonas_fuera : null,
                ...(forzar ? { forzar: true } : {}),
            }, { haciendo: 'generar el .cex' });
            setGuardado(data);
            setRefrescoEstado(n => n + 1);
            setAvisos(data.avisos || null);
            // El enlace de la carpeta es el FINAL del recorrido: es lo que se le
            // pasa al certificador. Sale solo, y no en una línea al pie de la
            // pantalla que hay que ir a buscar.
            if (!conVistoBueno) setReciénGenerado(data);
            // La VERSIÓN (30/11/2026): «Versión 3 guardada» y lo que cambia
            // respecto a la 2. El anterior no se pierde: queda en OLD.
            onAviso?.(avisoDeVersion(data));
            intentoArreglo.current = 0;
            return data;
        } catch (e) {
            // 422 = el motor NO ha escrito el fichero a propósito. Es una
            // respuesta, no una caída: lleva dentro qué le falta.
            const d = e.datos || e.response?.data;
            // 409 con `tocado`: no es un fallo, es una PREGUNTA (¿pisar lo que se
            // guardó en CE3X?). Se enseña al lado del botón con su «sí».
            if (d?.tocado) {
                setTocadoCex({ fase, respuestas, texto: d.error });
                return null;
            }
            setError(e.mensaje || d?.error || 'No se pudo generar el .cex.');
            if (d?.avisos?.length) setAvisos(d.avisos);
            // Un «no» del motor se puede ARREGLAR: va al asistente con lo que
            // estaba haciendo, para retomarlo. Una caída (red, 500) no: eso no
            // lo arregla tocar el plano.
            if (esFalloDelMotor(e)) {
                const intento = intentoArreglo.current;
                intentoArreglo.current = intento + 1;
                setIncidenciaCex({
                    id: Date.now(), error: d?.error || e.mensaje || 'El motor no ha escrito el .cex.',
                    fase, objetivo: conVistoBueno ? 'listo' : 'generar', intento,
                    ...arreglosParaGenerar({ falta, muros: plano.muros, nombreDe, rumbosDe }),
                });
            }
            return null;
        } finally {
            setGenerando(false); setGenerandoFase(null);
        }
    }

    //: El VISTO BUENO (obra de la app, solo el equipo): sobre lo que se VE. Si
    //: no es lo generado —no hay nada, otra receta, guardado a mano en CE3X—,
    //: se genera antes; luego el backend entrega o espera al PC.
    //:
    //: Devuelve lo que ha dicho (`{ tono, texto, noGenerado? }`), que el
    //: asistente repite en su chat. `generarAntes`: lo pide el asistente justo
    //: después de cambiar el plano, cuando la huella de la ficha aún puede ser
    //: la de ANTES del cambio (la ficha se recalcula en el servidor): sin él,
    //: podría dar el visto bueno al `.cex` viejo.
    async function darVistoBueno({ generarAntes = false } = {}) {
        if (vistoBuenoEnCurso || generando) {
            return { tono: 'aviso', texto: 'Ya se está generando o dando el visto bueno: espera a que acabe.' };
        }
        if (!entrada) {
            return { tono: 'aviso', texto: 'Falta señalar por dónde se entra (la pared de la puerta principal, '
                                         + 'en el plano). Señálala y vuelve a pedírmelo.' };
        }
        setVistoBuenoRes(null);
        const est = estadoCex.inicial || {};
        let huella = est.sello?.huella || null;
        if (generarAntes || !est.sello || huellaVista !== est.sello.huella || est.tocado || est.falta) {
            if ((ficha?.faltan || []).length || (!tipoInfo.elegido && tipoInfo.tipo !== 'residencial')) {
                pedirGenerar('inicial');
                const res = { tono: 'aviso', texto: 'Antes de generarlo falta contestar lo que se pregunta. '
                                                  + 'Genéralo y vuelve a dar el visto bueno.' };
                setVistoBuenoRes(res);
                return res;
            }
            setVistoBuenoEnCurso(true);
            const g = await generarCex('inicial', null, false, { conVistoBueno: true });
            if (!g) {
                setVistoBuenoEnCurso(false);
                setVistoBuenoRes({ tono: 'aviso', texto: 'No se ha generado (lo dice arriba): el visto bueno no se ha dado.' });
                return { tono: 'aviso', noGenerado: true,
                         texto: 'No se ha podido generar el .cex: el visto bueno no se ha dado.' };
            }
            huella = g.huella || huellaVista;
        }
        setVistoBuenoEnCurso(true);
        let res;
        try {
            const { data } = await axios.post(api(id, 'visto-bueno'), { huella });
            res = data.que === 'CALCULANDO'
                ? { tono: data.pc?.ok === false ? 'aviso' : 'ok',
                    texto: 'Visto bueno dado. Se está calculando con CE3X (unos minutos): al terminar se le entrega '
                         + 'al certificador, listo para firmar.'
                         + (data.pc?.ok === false ? ` No se ha podido encargar al PC: ${data.pc.motivo}.` : '') }
                : data.que === 'FIRMADO'
                    ? { tono: 'ok', texto: 'Visto bueno dado al certificado ya firmado: pasa al expediente de BROKERGY.' }
                    : { tono: 'ok', texto: 'Visto bueno dado: entregado al certificador, listo para firmar en la app.' };
            onAviso?.('Visto bueno dado.');
        } catch (e) {
            res = { tono: 'error', texto: e.response?.data?.error || e.message || 'No se ha podido dar el visto bueno.' };
        } finally {
            setVistoBuenoEnCurso(false);
            setRefrescoEstado(n => n + 1);
        }
        setVistoBuenoRes(res);
        return res;
    }

    // Lo que dice cada pestaña de CE3X, con el expediente delante. Va aquí
    // abajo y no arriba porque necesita la ficha y las medidas elegidas, y es
    // un `useMemo`: se recalcula cuando cambia algo, no en cada tecla.
    const pestanas = useMemo(
        () => (geo ? construirPestanas({ ficha, resumen, entrada, medidas: medidasSel }) : []),
        [geo, ficha, resumen, entrada, medidasSel]);
    //: Lo que cambió al volver a medir se resalta en el plano y se dice en una
    //: línea durante unos segundos; después se va solo (o con su ✕).
    const cambiosAt = plano.cambiosMedida?.at || null;
    const { olvidaCambiosMedida } = plano;
    useEffect(() => {
        if (!cambiosAt) return undefined;
        const t = setTimeout(olvidaCambiosMedida, 12000);
        return () => clearTimeout(t);
    }, [cambiosAt, olvidaCambiosMedida]);
    const tieneVentanas = !!resumenVentanas(ajustes.ventanas);
    const falta = useMemo(
        () => faltaParaGenerar({ muros: plano.muros, lucernarios: plano.lucernarios, plantas, nombreDe,
                                 entrada, ventanas: tieneVentanas, pestanas, necesitaRumbo }),
        [plano.muros, plano.lucernarios, plantas, entrada, tieneVentanas, pestanas]);

    //: La altura con la que se levantan los muros en la axonometría: la que
    //: DECLARA la ficha, que es la misma con la que el motor midió las fachadas.
    const alturaPlanta = Number(ficha?.ficha?.generales?.altura_libre_planta?.valor) || null;

    // ── Los CUERPOS del edificio ─────────────────────────────────────────────
    // La envolvente de un certificado es la de la VIVIENDA: un aparcamiento
    // adosado no va dentro. Catastro dibuja el edificio en partes y dice de qué
    // es cada una, pero el plano se arma por NIVEL —la planta baja tiene
    // vivienda, luego se dibuja entera—, así que sus paredes entraban igual y
    // había que apartarlas una a una acertando con cuáles eran las suyas.
    //
    // ⚠ Estos dos hooks van AQUÍ, por encima del `return` de «todavía no hay
    // geometría». Estaban debajo, y entonces el primer render (sin `geo`) salía
    // antes de declararlos y el siguiente (ya con el plano medido) declaraba dos
    // más: React lo corta con el error #310, «se han renderizado más hooks que
    // en el render anterior», y la ventana entera se caía con el plano ya
    // traído. Ningún hook puede quedar por debajo de un `return` condicional.
    const [cuerpoSel, setCuerpoSel] = useState(null);
    const cuerpos = useMemo(() => (geo?.cuerpos || []).map(
        c => ({ ...c, fuera: plano.cuerposFuera.includes(c.id) })),
        [geo?.cuerpos, plano.cuerposFuera]);
    const cuerpoAbierto = cuerpos.find(c => c.id === cuerpoSel) || null;

    //: QUÉ PLANTAS tienen tejado al aire. No todas: una planta cubierta entera
    //: por la de arriba no tiene cubierta que reformar, y ofrecer marcarla
    //: sería ofrecer algo que el .cex no va a escribir. Va aquí arriba, por
    //: encima del `return` de «todavía no hay geometría» (regla de los hooks).
    //: El contorno de la vivienda, en el lienzo de la geometría que hay en
    //: pantalla (se guarda en el mundo). Y si conviene SUGERIRLO: un plano con
    //: decenas de paredes es casi seguro una comunidad medida entera.
    const recorteLienzo = useMemo(() => {
        const t = lienzoAMundo(geo?.georef);
        const pol = plano.recorte?.poligono;
        if (!t || !Array.isArray(pol) || pol.length < 3) return null;
        return { ...plano.recorte, lienzo: pol.map(([x, y]) => [x - t.dx, t.y0 - y]) };
    }, [geo?.georef, plano.recorte]);
    //: Las zonas que no cuentan, en el lienzo de la geometría que hay en
    //: pantalla, con lo que el MOTOR dice que restan de verdad (`geo.zonas_fuera`,
    //: por su posición en lo pedido). Una zona que el motor no ha aplicado —no
    //: toca la casa, o es de una planta que ya no existe— sale marcada: el
    //: diagnóstico dice por qué.
    // La PROPUESTA de croquis del motor, por planta y en ESTE lienzo. El motor
    // la calcula al medir (solo en las plantas sin zonas ni croquis) y aquí se
    // ofrece: «Ver la propuesta» la carga como un croquis más.
    const propuestaCroquis = useMemo(() => {
        const t = lienzoAMundo(geo?.georef);
        if (!t) return {};
        const out = {};
        for (const pr of geo?.croquis_propuesto || []) {
            const pl = (plano.plantas || []).find(p => p.nivel === pr.nivel);
            if (!pl || !pr.trazos?.length) continue;
            out[pl.id] = pr.trazos.map(tr => ({
                uso: tr.uso, por_que: tr.por_que, confianza: tr.confianza,
                area_m2: tr.area_m2, catastro_m2: tr.catastro_m2,
                pts: (tr.poligono || []).map(([X, Y]) => [X - t.dx, t.y0 - Y]),
            }));
        }
        return out;
    }, [geo?.georef, geo?.croquis_propuesto, plano.plantas]);
    const [notasPropuesta, setNotasPropuesta] = useState({});

    const zonasLienzo = useMemo(() => {
        const t = lienzoAMundo(geo?.georef);
        if (!t) return [];
        const aplicadas = new Map((geo?.zonas_fuera || []).map(z => [z.indice, z]));
        return (plano.zonasFuera || []).map((z, i) => ({
            ...z, indice: i,
            lienzo: (z.poligono || []).map(([x, y]) => [x - t.dx, t.y0 - y]),
            aplicada: aplicadas.has(i),
            area_real: aplicadas.get(i)?.area_m2 ?? null,
        }));
    }, [geo?.georef, geo?.zonas_fuera, plano.zonasFuera]);
    const muchasParedes = useMemo(
        () => (geo?.plantas || []).reduce((a, p) => a + (p.muros?.length || 0), 0) > 40,
        [geo?.plantas]);
    //: En qué plano se ofrece delimitar: la planta baja (o la más baja que haya).
    const plantaRecorte = useMemo(() => {
        const ps = geo?.plantas || [];
        return (ps.find(p => p.nivel === 0) || ps[0])?.id ?? null;
    }, [geo?.plantas]);

    // ── La planta del MÓVIL, al día ──────────────────────────────────────────
    // Cuando esta ventana vuelve a MEDIR con el móvil conectado (delimitar desde
    // aquí, quitar un cuerpo, una zona…), el teléfono seguía sobre las paredes de
    // antes. Se le manda la planta nueva —en SU lienzo— en cuanto el plano se ha
    // sembrado con esta geometría (las paredes llevan su tipo y su nombre de
    // ahora, y el trabajo ya está traducido a ellas).
    const tokenSesion = movil.sesion?.token || null;
    useEffect(() => {
        const s = movil.sesion;
        if (!s || !geo) return;
        const pl = (geo.plantas || []).find(p => p.id === s.planta?.id)
            || (geo.plantas || []).find(p => p.nivel === s.planta?.nivel);
        if (!pl) return;
        // Hasta que `sembrar` no haya puesto los muros de ESTA geometría, no.
        if (!(pl.muros || []).every(m => plano.muros?.[m.id]?.svg_catastro === m.svg)) return;
        // Las paredes que VE el plano: las de Catastro con su corrección y las
        // DIBUJADAS (pizarra, pared nueva). Si no ha cambiado ni la geometría
        // ni ninguna pared, no hay nada que contarle al teléfono.
        const vistas = (plano.plantas || []).find(p => p.id === pl.id)?.muros || pl.muros || [];
        const firma = firmaParedes(vistas);
        if (geoEnElMovil.current === geo && firmaEnElMovil.current === firma) return;
        geoEnElMovil.current = geo;
        firmaEnElMovil.current = firma;
        movil.enviarPlano(planoParaElMovil({
            muros: vistas.filter(m => (m.svg || []).length >= 2)
                .map(m => ({ svg: m.svg, ...metaParedMovil(plano.muros?.[m.id] || m) })),
            zonasMundo: (plano.zonasFuera || []).filter(z => z.nivel === pl.nivel),
            recorteMundo: plano.recorte?.poligono || null,
            propuesta: (propuestaCroquis[pl.id] || []).map(t => ({ uso: t.uso, pts: t.pts, por_que: t.por_que })),
        }, lienzoAMundo(geo.georef), s.planta?.marco));
    }, [geo, plano.muros, plano.plantas, plano.zonasFuera, plano.recorte, tokenSesion]);  // eslint-disable-line react-hooks/exhaustive-deps

    //: El contorno que se está dibujando EN EL MÓVIL, en el lienzo de ahora:
    //: se ve en el plano de su planta según se dibuja.
    const contornoMovil = useMemo(() => {
        const c = movil.estado.contorno;
        if (!c?.pts?.length || !movil.sesion) return null;
        const d = deltaLienzo(movil.sesion.planta?.marco, lienzoAMundo(geo?.georef)) || [0, 0];
        return { cerrado: !!c.cerrado, pts: c.pts.map(([x, y]) => [x + d[0], y + d[1]]) };
    }, [movil.estado.contorno, movil.sesion, geo?.georef]);

    const conCubierta = useMemo(() => new Set(
        (geo?.geometria?.elementos || [])
            .filter(e => e.tipo === 'CUBIERTA').map(e => e.planta)),
        [geo?.geometria?.elementos]);

    // Lo que Catastro dice que NO es vivienda y sigue dentro. Es lo que se
    // propone quitar: no se toca nada sin que lo pulse una persona, porque hay
    // garajes que forman parte de la vivienda y porches cerrados que son estar.
    const cuerposSospechosos = cuerpos.filter(c => c.habitable === false && !c.fuera);
    //: Y de ésos, cuáles YA están fuera porque una ZONA del croquis cubre su
    //: huella en las plantas donde sobra (26RES060_188: el aparcamiento de la
    //: baja bajo «Garaje fuera · 139,2 m²»). Se mira con la GEOMETRÍA y con lo
    //: que el motor dice que ha restado de verdad, nunca por cómo se llaman:
    //: «APARCAMIENTO» y «Garaje» no casan por el nombre, y una zona que el motor
    //: no ha aplicado no ha quitado nada. El aviso no desaparece (regla 48.j:
    //: se AVISA con su botón, nunca se quita solo): pierde peso.
    const coberturaCuerpos = useMemo(
        () => Object.fromEntries(cuerpos.filter(c => c.habitable === false && !c.fuera)
            .map(c => [c.id, coberturaPorZonas(c, zonasLienzo)])),
        [cuerpos, zonasLienzo]);

    // ── CÓMO SON LAS VENTANAS ────────────────────────────────────────────────
    // Se pregunta al abrir un expediente que todavía no se ha modelado, y una
    // sola vez: de ahí salen la transmitancia de cada hueco y el puente térmico
    // de caja de persiana, que no estaban en ningún campo del expediente.
    //
    // ⚠️ SALE CON EL PLANO YA TRAÍDO, no en la pantalla de «traer la
    // envolvente». Ahí no hay `trabajo`, y el autoguardado solo escribe cuando
    // lo hay (`plano.trabajo && {...}`): lo contestado viviría en memoria hasta
    // el primer hueco y se perdería al cerrar la pestaña.
    const primeraVez = !ventanasContestadas(ajustes) && !ajustes.ventanas_luego
                       && !Object.keys(trabajoPrevio?.huecos || {}).length;

    // El popup del TIPO sale SOLO en un caso: un expediente que la app propone
    // como TERCIARIO, con trabajo de antes y sin tipo elegido. Un residencial
    // con trabajo de antes sigue siéndolo sin preguntar —sus `.cex` ya se
    // generaron así—; y uno sin trabajo lo pregunta al pulsar «Traer».
    const tipoSolo = !!geo && !tipoInfo.elegido && tipoInfo.tipo !== 'residencial'
                     && !tipoPospuesto && !generando;
    const tipoAbierto = !!verTipo || tipoSolo;
    // El de las ventanas espera a que se conteste el del tipo: dos popups a la
    // vez son una pared.
    const verVentanasAhora = !tipoAbierto
        && (verVentanas || (primeraVez && !preguntando && !generando));

    function elegirTipo(cambios) {
        const traer = verTipo === 'traer';
        const nuevo = cambios.tipo_ce3x;
        setAjustes(a => ({ ...a, ...cambios }));
        setVerTipo(null);
        onAviso?.(`Tipo de edificio: ${etiquetaTipoCe3x(nuevo)}.`);
        if (traer) { traerGeometria(null, undefined, nuevo); return; }
        // Pasar de residencial a terciario (o al revés) con el plano ya medido
        // cambia QUÉ SE MIDE —las aulas de una parroquia cuentan en un
        // terciario y no en una vivienda—, así que se vuelve a medir con lo que
        // ya se lleva hecho. Entre pequeño y gran terciario no cambia nada.
        if (geo && esTerciarioCe3x(nuevo) !== esTerciarioCe3x(tipoInfo.tipo)) {
            const previo = plano.trabajo || trabajoPrevio || {};
            setTrabajoPrevio(previo);
            traerGeometria(previo.cuerpos_fuera || [], previo.recorte_vivienda || null, nuevo,
                           previo.zonas_fuera || []);
        }
    }
    function cerrarTipo() {
        if (!verTipo) setTipoPospuesto(true);
        setVerTipo(null);
    }
    const modalTipo = tipoAbierto && (
        <TipoEdificioModal actual={tipoInfo.elegido ? tipoInfo.tipo : null}
                           sugerido={tipoInfo.tipo} ajustes={ajustes}
                           expediente={expediente?.numero_expediente}
                           onElegir={elegirTipo} onCerrar={cerrarTipo} />
    );

    // ── La VISTA SENCILLA: lo que la barra de arriba necesita saber ─────────
    // (logic/vistaEnvolvente.js). Va AQUÍ, por encima del `return` de «sin
    // geometría» (regla 62), y todo lo que viaja por `onPestanas` es ESTABLE
    // (48.h): un literal nuevo en cada pintado repinta la ventana sin fin.
    const sencilla = useVistaSencilla();
    const [verAvisos, setVerAvisos] = useState(false);
    const [verActualizar, setVerActualizar] = useState(false);
    //: Cuántos avisos hay: las MISMAS bandas que la vista completa pinta sobre
    //: el plano, juntas en «Avisos (N)».
    const nAvisos = (error ? 1 : 0) + (revision ? 1 : 0)
        + (plano.pizarra?.cambios?.length ? 1 : 0)
        + (ceeIa.trabajando && fichaFase !== 'final' ? 1 : 0)
        + (!ceeIa.trabajando && ceeIa.estado?.ia?.hecho && !selloAgente(expediente, fichaFase)
           && fichaFase !== 'final' ? 1 : 0)
        + (cuerposSospechosos.length ? 1 : 0) + (plano.cambiosMedida ? 1 : 0)
        + (plano.huerfanos?.length ? 1 : 0) + (plano.lucernariosSinCubierta?.length || 0);
    //: El estado del certificado en palabras, del SELLO del .cex de Drive (139).
    const selloFase = estadoCex[fichaFase]?.sello || null;
    const estadoCert = !selloFase ? 'sin'
        : (huellaVista && selloFase.huella && huellaVista !== selloFase.huella ? 'cambios' : 'aldia');
    //: «N por comprobar»: lo que nació estimado y lo que impide generar.
    const nComprobar = falta.items.filter(i => i.grupo === 'medida' || i.grupo === 'bloquea').length;
    const alternarAvisos = useCallback(() => setVerAvisos(v => !v), []);
    const abrirActualizar = useCallback(() => setVerActualizar(true), []);
    //: «N por comprobar» de la barra lleva a la PRIMERA: lo que bloquea antes
    //: que las medidas. Por ref, para que la función que viaja sea estable (48.h).
    const irAComprobarRef = useRef(null);
    irAComprobarRef.current = () => {
        const it = falta.items.find(i => i.grupo === 'bloquea')
            || falta.items.find(i => i.grupo === 'medida');
        if (it) { setActiva('envolvente'); irAPendiente(it); }
    };
    const irAComprobar = useCallback(() => irAComprobarRef.current?.(), []);
    const datosSencilla = useMemo(() => (sencilla ? {
        estadoCert, nAvisos, nComprobar, estadoGuardado, generando: !!generando,
        avisosAbiertos: verAvisos, onAvisos: alternarAvisos, onActualizar: abrirActualizar,
        onComprobar: irAComprobar, conPlano: !!geo,
    } : null), [sencilla, estadoCert, nAvisos, nComprobar, estadoGuardado, generando,
                verAvisos, alternarAvisos, abrirActualizar, irAComprobar, geo]);
    //: `guardado`: el chip de la barra de la COMPLETA (PestanasCe3x). La sencilla
    //: ya lo dice en su barra (`estadoGuardado`).
    const barra = useMemo(() => ({ pestanas, activa, onIr: ir, deshacer: deshacerCex,
                                   sencilla: datosSencilla, guardado: estadoGuardado }),
                          [pestanas, activa, ir, deshacerCex, datosSencilla, estadoGuardado]);
    useEffect(() => { onPestanas?.(barra); }, [barra, onPestanas]);
    //: En la sencilla no hay pestaña «Generar .cex»: es «Actualizar certificado»,
    //: que abre lo mismo en un diálogo. Quien pida ir allí (el popup de «CEE
    //: generado») abre el diálogo.
    useEffect(() => {
        if (!sencilla || activa !== 'cex') return;
        setVerActualizar(true);
        setActiva('envolvente');
    }, [sencilla, activa]);

    if (!geo) {
        // Mientras se mide, el popup: son entre veinte segundos y un minuto, y
        // una pantalla quieta durante ese rato se lee como que se ha colgado.
        // Con trabajo previo la geometría se pide sola, así que esto es lo
        // ÚNICO que se ve — la pantalla de «traer la envolvente» queda para
        // cuando hay que decidirlo, que es caro y no se dispara solo.
        //: En la vista sencilla, lo mismo con su acabado y en palabras de quien
        //: certifica (`ArranqueSencillo`, `MidiendoElEdificio sencilla`).
        if (cargando) {
            return <MidiendoElEdificio expediente={expediente?.numero_expediente} sencilla={sencilla} />;
        }
        const traer = () => (tipoInfo.elegido ? traerGeometria() : setVerTipo('traer'));
        return (<>
            {/* `onTraer` va ENVUELTO: sin el envoltorio, React le pasa su EVENTO
                como primer argumento y acaba dentro del cuerpo del POST —que es
                lo que rompió este botón del 16 al 18/09/2026—. `traerGeometria`
                ya se defiende sola, pero aquí tampoco se le manda.
                Sin tipo elegido, antes de medir se pregunta como CE3X. */}
            {sencilla ? (
                <ArranqueSencillo rc={rc} cargando={cargando} error={error} onTraer={traer}
                                  retomando={!!trabajoPrevio && !error} conDetalle={esStaff} />
            ) : (
                <Arranque rc={rc} cargando={cargando} error={error} onTraer={traer}
                          retomando={!!trabajoPrevio && !error} />
            )}
            {modalTipo}
        </>);
    }

    //: Dónde preguntar a PVGIS: el centro del rectángulo en el que el motor
    //: dibujó el plano (`georef`, EPSG:258ZZ), que es el edificio. No hace falta
    //: más precisión: la producción no cambia en cien metros.
    const ubicacionFv = (() => {
        const b = (geo?.georef?.bbox || []).map(Number);
        if (b.length !== 4 || !b.every(Number.isFinite)) return null;
        return { utm_x: Math.round((b[0] + b[2]) / 2), utm_y: Math.round((b[1] + b[3]) / 2),
                 huso: husoDe(geo.georef.crs || 'EPSG:25830') || 30 };
    })();
    const cambiarAjuste = (clave, valor) => setAjustes(a => {
        const n = { ...a };
        if (valor === null || valor === '') delete n[clave]; else n[clave] = valor;
        return n;
    });
    //: Lo que CE3X 3.1 pide de más (uso, protección, titulación, superficie
    //: útil, unidades de uso, plantas): va junto en `ajustes.ce3x31` y viaja con
    //: los ajustes, así que se guarda con el trabajo como todo lo demás.
    const cambiarCe3x31 = (clave, valor) => setAjustes(a => {
        const c = { ...(a.ce3x31 || {}) };
        const vacio = valor === null || valor === '' || (Array.isArray(valor) && !valor.length);
        if (vacio) delete c[clave]; else c[clave] = valor;
        const n = { ...a, ce3x31: c };
        if (!Object.keys(c).length) delete n.ce3x31;
        return n;
    });
    //: La versión que sale en pantalla: la que dice la ficha del servidor (con
    //: lo que la 3.1 pide de más y su procedencia) o, mientras llega, la de los
    //: ajustes.
    const versionVista = ficha?.version_ce3x?.version === versionInfo.version
        ? ficha.version_ce3x : versionInfo;
    const cambiarVersion = (v) => {
        cambiarAjuste('version_ce3x', v);
        onAviso?.(`Se generará con ${etiquetaVersionCe3x(v)}.`);
    };
    //: El texto del conjunto de medidas, tal y como se va a volcar al `.cex`.
    //: Viaja con los ajustes, así que se guarda con el trabajo: lo que alguien
    //: se tomó el rato de reescribir no puede perderse al cerrar la pestaña.
    const cambiarTextoMedida = (id, campo, valor) => setAjustes(a => {
        const todos = { ...(a.medidas_texto || {}) };
        const suyo = { ...(todos[id] || {}) };
        if (valor === null || valor === '') delete suyo[campo]; else suyo[campo] = valor;
        if (Object.keys(suyo).length) todos[id] = suyo; else delete todos[id];
        const n = { ...a, medidas_texto: todos };
        if (!Object.keys(todos).length) delete n.medidas_texto;
        return n;
    });

    //: Lo que se teclea en Instalaciones. Manda sobre lo derivado y viaja con los
    //: ajustes, así que se guarda con el trabajo y el .cex lo escribe.
    //: POR FASE: la pestaña tiene dos caras («CEE inicial · caldera» y «CEE final
    //: · aerotermia») y lo tecleado para una no puede escribirse encima de la
    //: otra — el final salía con el generador llamado como la caldera.
    const cambiarInstalacion = (campo, valor) => setAjustes(a => {
        const clave = claveInstalacion(fichaFase);
        const inst = { ...(a[clave] || {}) };
        if (valor === null || valor === '') delete inst[campo]; else inst[campo] = valor;
        const n = { ...a, [clave]: inst };
        if (!Object.keys(inst).length) delete n[clave];
        return n;
    });

    //: Los equipos AÑADIDOS a mano — un termo para el ACS, un aire
    //: acondicionado—. Van en el mismo sitio que el resto de ajustes, así que se
    //: guardan con el trabajo y viajan al `.cex` igual que lo demás.
    //: POR FASE, como lo tecleado: el CEE final COPIA el inicial, que ya los
    //: lleva escritos, y repetirlos ahí contaba el mismo termo dos veces.
    //: `x` es el USO del equipo que se añade (un termo, un aire), o una FUNCIÓN
    //: que recibe la lista y devuelve la nueva: así el bloque de aires
    //: acondicionados sustituye los suyos en un solo paso, sin tocar el resto.
    const anadirEquipo = (x) => setAjustes(a => {
        const clave = claveExtras(fichaFase);
        const previos = a[clave] || [];
        const lista = typeof x === 'function' ? x(previos) : [...previos, equipoNuevo(x)];
        const n = { ...a, [clave]: lista };
        if (!lista.length) delete n[clave];
        return n;
    });
    const borrarEquipo = (i) => setAjustes(a => {
        const clave = claveExtras(fichaFase);
        const lista = (a[clave] || []).filter((_, j) => j !== i);
        const n = { ...a, [clave]: lista };
        if (!lista.length) delete n[clave];
        return n;
    });
    const cambiarEquipoExtra = (i, campo, valor) => setAjustes(a => {
        const clave = claveExtras(fichaFase);
        const lista = [...(a[clave] || [])];
        const eq = { ...(lista[i] || {}) };
        if (valor === null || valor === '') delete eq[campo]; else eq[campo] = valor;
        lista[i] = eq;
        return { ...a, [clave]: lista };
    });

    //: La superficie del edificio: es la que sirve de punto de partida a cada
    //: equipo, y la que se reparte cuando hay más de uno.
    const superficieDelEdificio =
        Number(ficha?.ficha?.generales?.superficie_util_habitable?.valor) || null;

    const cambiarU = (elemento, valor) => setAjustes(a => {
        const t = { ...(a.transmitancias || {}) };
        if (valor === null) delete t[elemento]; else t[elemento] = valor;
        return { ...a, transmitancias: t };
    });

    //: La iluminación de UNA planta que es otra cosa que el resto (la iglesia
    //: con las aulas en el primero). Va por NIVEL: el nombre de la zona lo pone
    //: el motor, que es quien la declara. Un campo vacío vuelve a heredar la del
    //: edificio; una planta sin nada propio deja de estar en la lista.
    const cambiarIluminacionNivel = (nivel, campo, valor) => setAjustes(a => {
        const todos = { ...(a.ilum_por_nivel || {}) };
        const suyo = { ...(todos[nivel] || {}) };
        if (valor === null || valor === '') delete suyo[campo]; else suyo[campo] = valor;
        // Cambiar la actividad de una planta arrastra la iluminancia que CE3X
        // propone para ella, salvo que se haya tecleado otra.
        if (campo === 'actividad') delete suyo.iluminancia;
        if (Object.keys(suyo).length) todos[nivel] = suyo; else delete todos[nivel];
        const n = { ...a, ilum_por_nivel: todos };
        if (!Object.keys(todos).length) delete n.ilum_por_nivel;
        return n;
    });
    const cambiarIluminacion = (campo, valor) => setAjustes(a => {
        const n = { ...a };
        if (valor === null || valor === '') delete n[campo]; else n[campo] = valor;
        if (campo === 'ilum_actividad') delete n.ilum_iluminancia;
        return n;
    });

    // Quitar o devolver un cuerpo obliga a volver a MEDIR: la pared que lo
    // separaba del resto aparece entonces como lo que es, y se van con él su
    // cubierta y su suelo. El trabajo del plano —los huecos, la entrada— se
    // reconstruye solo sobre la geometría nueva.
    async function cambiarCuerpo(id, fuera) {
        setCuerpoSel(null);
        plano.sacaCuerpo(id, fuera);
        const siguiente = fuera
            ? [...new Set([...plano.cuerposFuera, id])]
            : plano.cuerposFuera.filter(x => x !== id);
        await volverAMedir({ cuerpos_fuera: siguiente });
        const donde = dondeSobra(cuerpos.find(x => x.id === id));
        onAviso?.(fuera
            ? `Fuera de la envolvente${donde ? ` en ${donde}` : ''}: el edificio se ha `
              + 'vuelto a medir sin ese cuerpo.'
            : 'Vuelve a contar: el edificio se ha medido otra vez con él.');
    }

    // Los que Catastro dice que no son vivienda, DE UNA VEZ. En 26RES080_85 eran
    // dos almacenes al fondo, y quitarlos uno a uno eran dos mediciones.
    async function quitarCuerpos(ids) {
        if (!ids?.length) return;
        setCuerpoSel(null);
        for (const id of ids) plano.sacaCuerpo(id, true);
        const siguiente = [...new Set([...plano.cuerposFuera, ...ids])];
        const ok = await volverAMedir({ cuerpos_fuera: siguiente });
        if (ok) onAviso?.(`${ids.length} cuerpos fuera de la envolvente: el edificio se ha vuelto `
                          + 'a medir sin ellos, y la pared de la casa contra ellos es ya una partición.');
    }

    // La otra salida: apartar sus paredes sin volver a medir. Instantáneo, pero
    // la pared que lo separaba del resto NO existe en el modelo, así que la casa
    // se queda abierta por ahí y hay que dibujarla.
    function apartarParedes(id) {
        const c = cuerpos.find(x => x.id === id);
        setCuerpoSel(null);
        // Solo las de las plantas donde ese cuerpo no cuenta: las de arriba
        // pueden ser fachadas de la vivienda.
        plano.apartaParedesDe(id, true, c?.niveles_fuera || null);
        onAviso?.('Apartadas sus paredes' + (dondeSobra(c) ? ` de ${dondeSobra(c)}` : '')
                  + '. Si el cuerpo estaba pegado a la casa, comprueba que no falte '
                  + 'la pared que los separaba.');
    }

    // ¿Hay DOS fases que generar? En el CAE siempre: el CEE inicial lleva la
    // caldera y el final la aerotermia. En un CEE contratado de alcance ÚNICO no
    // hay un después —por eso su fichero se llama «CEE» a secas— y el «final»
    // acabaría con el MISMO nombre en la MISMA carpeta, archivando en OLD el
    // que se acaba de generar. Se comprueba también en el backend.
    // La obra de un certificador EXTERNO (origen `ext`) es SIEMPRE de un solo
    // certificado: ni se mira su `alcance`.
    const dosFases = !enExt && (!enCeeDirecto
        || String(expediente?.alcance || 'UNICO').toUpperCase() === 'DOBLE');
    const fase = { fase: fichaFase, onFase: cambiarFicha, dosFases };

    //: Lo que recibe el plano 2D de UNA planta. Lo usan las DOS vistas (la
    //: completa, una tarjeta por planta; la sencilla, la planta que se ve), así
    //: que cada modo y cada gesto llama a la misma función en las dos.
    const propsDePlano = (p) => ({
        planta: p, plano,
        // Lo que acaba de cambiar el asistente, resaltado (como al volver a medir).
        resaltar: resaltoAsistente,
        // Y comparten filas (barra · tiras · plano):
        // así los dos planos arrancan a la misma altura.
        alinear: nTarjetas > 1,
        equipos: equiposPuestos.filter(e => e.nivel === p.nivel),
        equipoEnMano,
        onEquipoEnMano: cambiarEquipoEnMano,
        onPonerEquipo: (pt) => ponerEquipo(p.nivel, pt),
        onAsiEsComoEsta: () => setVerAsiEs(true),
        cuerpos, onCuerpo: setCuerpoSel,
        entorno, onEntorno: setEntorno,
        modo: '2d', altura: alturaPlanta, mandosFuera: true,
        cubierta: plano.cubiertas?.[p.id] || null,
        carpinteriaDefecto: huecosDefecto(ajustes),
        dibujarCubierta: dibujandoCubierta === p.id,
        onCubierta: (poly) => {
            if (poly) plano.ponCubierta(p.id, { poligono: poly });
            setDibujandoCubierta(null);
        },
        onCubiertaModo: conCubierta.has(p.id)
            ? (si => { setDibujandoZona(null);
                       setDibujandoRecorte(null);
                       if (si) setEquipoEnMano(null);
                       setDibujandoCubierta(si ? p.id : null); })
            : null,
        onCubiertaEntera: () => { setDibujandoCubierta(null);
                                  plano.ponCubierta(p.id, { entera: true }); },
        onCubiertaQuitar: () => { setDibujandoCubierta(null);
                                  plano.quitaCubierta(p.id); },
        recorte: recorteLienzo,
        dibujarRecorte: dibujandoRecorte === p.id,
        onRecorte: cerrarRecorte,
        onRecorteModo: p.id === plantaRecorte
            ? (si => { setDibujandoCubierta(null);
                       setDibujandoZona(null);
                       if (si) setEquipoEnMano(null);
                       setDibujandoRecorte(si ? p.id : null); })
            : null,
        // Delimitar con el DEDO: el QR se abre en la
        // pestaña «Vivienda» del teléfono. Con el
        // móvil ya conectado a esta planta, no hace
        // falta otro QR: allí está la pestaña.
        onRecorteMovil: p.id === plantaRecorte
            ? (() => { setDibujandoRecorte(null);
                       abrirCroquisMovil(p, { modo: 'vivienda' }); })
            : null,
        contornoMovil: movil.sesion?.planta?.id === p.id ? contornoMovil : null,
        zonas: zonasLienzo.filter(z => z.nivel === p.nivel),
        dibujarZona: dibujandoZona === p.id,
        usoZona, onUsoZona: setUsoZona,
        onZona: (poly) => cerrarZona(p, poly),
        onZonaModo: si => { setDibujandoCubierta(null);
                            setDibujandoRecorte(null);
                            setCroquisPlanta(null);
                            if (si) setEquipoEnMano(null);
                            setDibujandoZona(si ? p.id : null); },
        croquis: trazosCroquis[p.id] || [],
        dibujarCroquis: croquisPlanta === p.id,
        usoCroquis, onUsoCroquis: setUsoCroquis,
        onCroquisTrazo: (pts) => setTrazosCroquis(c => ({
            ...c, [p.id]: [...(c[p.id] || []), { uso: usoCroquis, pts }] })),
        onCroquisModo: si => { setDibujandoCubierta(null);
                               setDibujandoRecorte(null);
                               setDibujandoZona(null);
                               if (si) setEquipoEnMano(null);
                               if (!si) setNotasPropuesta(n => ({ ...n, [p.id]: null }));
                               setCroquisPlanta(si ? p.id : null); },
        propuestaCroquis: propuestaCroquis[p.id] || null,
        notasPropuesta: croquisPlanta === p.id ? notasPropuesta[p.id] : null,
        onVerPropuesta: () => {
            const pr = propuestaCroquis[p.id];
            if (!pr?.length) return;
            setDibujandoCubierta(null);
            setDibujandoRecorte(null);
            setDibujandoZona(null);
            setTrazosCroquis(c => ({ ...c, [p.id]: pr.map(t => ({ uso: t.uso, pts: t.pts })) }));
            setNotasPropuesta(n => ({ ...n, [p.id]: pr }));
            setCroquisPlanta(p.id);
        },
        onCroquisAjustar: (aj) => ajustarCroquisDesdeAqui(p, aj),
        onCroquisMovil: () => abrirCroquisMovil(p),
        croquisMovil: movil.sesion?.planta?.id === p.id
            ? { conectado: movil.estado.conectado,
                enCurso: movil.estado.enCurso
                    ? trazosAlLienzo([movil.estado.enCurso],
                                     movil.sesion.planta.marco)[0]
                    : null }
            : null,
        abriendoMovil: movil.abriendo,
        onCroquisMovilQr: () => setVerQrMovil(true),
        onCroquisMovilCerrar: () => { movil.cerrar(); setVerQrMovil(false);
                                      setTrazosCroquis(c => ({ ...c, [p.id]: [] })); },
        onCroquisDeshacer: () => setTrazosCroquis(c => ({
            ...c, [p.id]: (c[p.id] || []).slice(0, -1) })),
        onCroquisBorrar: () => setTrazosCroquis(c => ({ ...c, [p.id]: [] })),
        catastroPlanta: (geo?.construcciones || [])
            .filter(c => c.nivel === p.nivel && !c.cuenta),
        onZonaQuitar: quitarZona,
        onRecorteQuitar: quitarRecorte,
        recorteSugerido: p.id === plantaRecorte && muchasParedes && !recorteLienzo,
        midiendo: cargando,
        catastro: quiereCatastro ? catastro : null,
        quiereCatastro,
        onCatastro: verCatastro,
        trayendoCatastro,
        falloCatastro,
        georef: geo?.georef, satelite: verSatelite,
        onSatelite: ponSatelite,
    });

    // ── Los trozos de pantalla que pintan las DOS vistas ─────────────────────
    // La vista completa los pone donde siempre; la sencilla, en su marco. Son
    // los MISMOS elementos: ninguna de las dos tiene un camino propio.
    const bandaRevision = (
        <BandaRevision revision={revision} onRecargar={recargarTrabajo}
                       onAbrir={() => setVerAsiEs(true)} sinClaude={esExterno} />
    );
    const bandaPizarra = !!plano.pizarra?.cambios?.length && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-violet-400/40
                        bg-violet-500/[0.07] px-3 py-2 text-[12.5px] text-violet-100">
            <span><Glifo g="✏️" size={13} /> <b>{plano.pizarra.cambios.length}</b>{' '}
                {plano.pizarra.cambios.length === 1 ? 'cambio dibujado' : 'cambios dibujados'} a mano
                en la pizarra, sin confirmar.</span>
            <button onClick={() => setVerAsiEs(true)}
                    className="ml-auto min-h-[36px] rounded-lg bg-emerald-600 px-3 text-[12.5px] font-black
                               text-white hover:bg-emerald-500">
                <Glifo g="✓" size={13} /> Así es como está
            </button>
        </div>
    );
    const modalAsiEs = (
        <AsiEsComoEstaModal abierto={verAsiEs} cambios={plano.pizarra?.cambios || []}
                            fase={fichaFase} puedeClaude={veInterno} sinClaude={esExterno}
                            onCerrar={() => setVerAsiEs(false)} onConfirmar={confirmarAsiEs} />
    );
    const bandasIa = (<>
        {/* La IA trabajando en ESTE CEE (cola del PC, botón CE3X): lo que
            se cambie aquí lo puede pisar cuando escriba. */}
        {ceeIa.trabajando && fichaFase !== 'final' && (
            <div className="rounded-lg border border-violet-400/40 bg-violet-400/[0.08] px-3 py-2 text-[12px] text-violet-100">
                <b><Glifo g="🤖" size={13} /> La IA está generando este CEE</b> · {lineaTrabajo(ceeIa.estado.trabajo)}.
                <span className="text-white/60"> No lo toques hasta que acabe: al escribir, lo suyo sustituye a lo de aquí. Esta línea se actualiza sola.</span>
            </div>
        )}
        {/* Hecho por la IA en una OPORTUNIDAD: no tiene sello del agente
            (no hay certificador), así que la píldora no sale; se dice aquí. */}
        {!ceeIa.trabajando && ceeIa.estado?.ia?.hecho && !selloAgente(expediente, fichaFase) && fichaFase !== 'final' && (
            <div className="rounded-lg border border-violet-400/30 bg-violet-400/[0.05] px-3 py-1.5 text-[12px] text-violet-100/90">
                <Glifo g="🤖" size={13} /> Este CEE lo generó la IA {haceCuanto(ceeIa.estado.ia.at)}{ceeIa.estado.ia.pdf ? ' · con XML y PDF' : ''}.
                <span className="text-white/55"> Lo que cambies aquí y vuelvas a generar deja de ser suyo.</span>
            </div>
        )}
    </>);
    const bandasPlano = (<>
        {/* Lo que Catastro dice que no es vivienda y sigue contando. Se
            PROPONE con el botón al lado: en un certificado la envolvente
            es la de la vivienda, pero quién decide es quien ha estado
            delante del edificio. */}
        {!!cuerposSospechosos.length && (
            <AvisoCuerpos cuerpos={cuerposSospechosos} cobertura={coberturaCuerpos}
                          onQuitar={(id) => cambiarCuerpo(id, true)}
                          onQuitarTodos={(ids) => quitarCuerpos(ids)}
                          ocupado={cargando} />
        )}

        {/* Huecos que se han quedado SIN PARED al volver a medir: antes
            desaparecían sin decir nada. */}
        {plano.cambiosMedida && (
            <div className="flex items-center gap-2 rounded-lg border border-brand/40 bg-brand/[0.08]
                            px-3 py-1.5 text-[12px] text-white/85">
                <b className="text-brand">Al volver a medir:</b>
                <span className="min-w-0">{textoCambios(plano.cambiosMedida)}</span>
                <span className="text-white/45">· resaltado en el plano</span>
                <button type="button" onClick={plano.olvidaCambiosMedida}
                        aria-label="Cerrar este aviso" title="Cerrar este aviso"
                        className="ml-auto text-white/50 hover:text-white/80">
                    <Glifo g="✕" Icono={X} size={14} />
                </button>
            </div>
        )}
        {!!plano.huerfanos?.length && (
            <AvisoHuerfanos huerfanos={plano.huerfanos} muros={plano.muros}
                            nombreDe={plano.nombreDe}
                            onRecuperar={plano.recuperaHuerfanos}
                            onDescartar={plano.descartaHuerfanos} />
        )}

        {/* Lucernarios cuya planta ya NO tiene tejado en la geometría:
            no se escriben (un hueco en un cerramiento que no existe
            abortaría el .cex), pero tampoco desaparecen sin decirlo. */}
        {(plano.lucernariosSinCubierta || []).map(o => (
            <div key={o.planta}
                 className="flex flex-wrap items-center gap-2 rounded-lg border
                            border-amber-400/40 bg-amber-400/[0.07] px-3 py-2 text-[12px]
                            text-amber-100/90">
                <span>
                    {o.huecos.length === 1 ? 'El lucernario ' : 'Los lucernarios '}
                    <b className="font-black">{o.huecos.map(h => h.nombre).join(', ')}</b>
                    {' '}estaba{o.huecos.length === 1 ? '' : 'n'} en la cubierta de{' '}
                    <b className="font-black">{o.planta}</b>, que ya no tiene tejado en la
                    geometría: no se escribe{o.huecos.length === 1 ? '' : 'n'} en el .cex.
                </span>
                <button onClick={() => plano.quitaLucernariosDe(o.planta)}
                        className="ml-auto rounded-md border border-amber-400/50 px-2 py-1
                                   text-[11px] font-bold text-amber-200 hover:bg-amber-400/15">
                    Quitarlo{o.huecos.length === 1 ? '' : 's'}
                </button>
            </div>
        ))}
    </>);
    //: El ASISTENTE: las MISMAS props para sus dos pintados (el estado vive en
    //: `useAsistenteEnvolvente`): la ventana emergente en la vista completa y la
    //: barra fija al pie del lienzo en la sencilla, que no monta la emergente.
    const propsAsistente = geo?.geometria ? {
        urlAsistente: api(id, 'asistente'),
        urlVoz: api(id, 'asistente/voz'),
        contexto: contextoAsistente,
        onAplicar: aplicarAsistente,
        onDeshacer: deshacerAsistente,
        onIr: irAPendiente,
        onIrAPared: irAParedAsistente,
        incidencia: incidenciaCex,
        puedeListo: enExt && fichaFase === 'inicial' && esStaff,
        ocupado: generando || cargando || !!tareaAsistente || vistoBuenoEnCurso,
        trabajando: cargando ? 'Volviendo a medir el edificio…'
            : vistoBuenoEnCurso ? 'Generando el .cex y dando el visto bueno…'
            : generando ? 'Escribiendo el .cex…' : null,
        oculto: !!(generando || reciénGenerado || preguntando || verTipo || tocadoCex || verActualizar),
    } : null;
    const asistente = !!propsAsistente && <AsistenteEnvolvente {...propsAsistente} />;
    const modalesPlano = (<>
        {verQrMovil && movil.sesion && (
            <CroquisMovilModal sesion={movil.sesion} conectado={movil.estado.conectado}
                               onCerrar={() => setVerQrMovil(false)}
                               onTerminar={() => { movil.cerrar(); setVerQrMovil(false); }} />
        )}

        {verVentanasAhora && (
            <VentanasViviendaModal
                ventanas={ajustes.ventanas} muros={plano.muros}
                nombreDe={plano.nombreDe} esFuera={plano.esFuera}
                defecto={huecosDefecto(ajustes)}
                primeraVez={primeraVez}
                onGuardar={(v, opts = {}) => {
                    const marca = opts.cambia === true || opts.cambia === false
                        ? { cambia: opts.cambia } : {};
                    if (opts.ambito === 'algunas') {
                        // Solo las marcadas: cada una recibe lo suyo y deja
                        // de heredar de la vivienda.
                        plano.ponCarpinteria(opts.objetivos, {
                            vidrio: v.vidrio, marco: v.marco, persiana: !!v.persiana, ...marca,
                        });
                    } else {
                        cambiarAjuste('ventanas', v);
                        if (opts.quitarExcepciones) plano.quitaCarpinteriaPropia();
                        if (opts.cambia === true || opts.cambia === false) {
                            const todas = Object.values(plano.muros).flatMap(m =>
                                (m.huecos || []).filter(h => h.tipo !== 'puerta' && h.uid)
                                    .map(h => ({ pared: m.id, uid: h.uid })));
                            plano.ponCarpinteria(todas, marca);
                        }
                    }
                    setVerVentanas(false);
                }}
                // Cerrar sin contestar NO puede volver a abrirlo en el
                // render siguiente: se sella «no lo he contestado, y ya lo
                // sé» para que el popup no se convierta en una pared.
                onCerrar={() => { setVerVentanas(false);
                                  if (primeraVez) cambiarAjuste('ventanas_luego', true); }} />
        )}

        {cuerpoAbierto && (
            <CuerpoModal cuerpo={cuerpoAbierto} ocupado={cargando}
                         onCerrar={() => setCuerpoSel(null)}
                         onQuitar={() => cambiarCuerpo(cuerpoAbierto.id, true)}
                         onDevolver={() => cambiarCuerpo(cuerpoAbierto.id, false)}
                         onApartarParedes={() => apartarParedes(cuerpoAbierto.id)} />
        )}
    </>);
    const panelAdministrativos = (
        ficha
            ? <PanelAdministrativos
                  datos={ficha} fuente={ficha.fuente}
                  // En la obra de un certificador externo no hay ficha de
                  // `clientes` ni de `prescriptores` que corregir: el
                  // titular es de la obra y el técnico, su perfil (app).
                  puedeCliente={esStaff && !enExt}
                  puedeTecnico={!enExt && (esStaff || suFicha)}
                  obraExt={enExt}
                  onGuardarCliente={guardarFuente(
                      'cliente', 'Ficha del cliente actualizada.')}
                  onGuardarTecnico={guardarFuente(
                      'tecnico', 'Datos del técnico actualizados.')}
                  version={versionVista}
                  terciario={esTerciarioCe3x(tipoInfo.tipo)}
                  ce3x31Puestos={ajustes.ce3x31 || {}}
                  onCambiarCe3x31={cambiarCe3x31} />
            : <Cargando />
    );
    const panelGenerales = (
        ficha
            ? <PanelGenerales datos={ficha} puestos={ajustes}
                              tipoCe3x={tipoInfo}
                              onCambiarTipo={() => setVerTipo('cambiar')}
                              version={versionVista} onCambiarVersion={cambiarVersion}
                              ce3x31Puestos={ajustes.ce3x31 || {}}
                              onCambiarCe3x31={cambiarCe3x31}
                              retocadas={ajustes.transmitancias || {}}
                              onCambiarDato={cambiarAjuste} onCambiarU={cambiarU}
                              construcciones={geo?.construcciones}
                              onCambiarConstrucciones={cambiarConstrucciones}
                              guardandoConstrucciones={guardandoConstrucciones || cargando}
                              imagenes={imagenes} traendoImagenes={trayendoImagenes}
                              onTraerImagenes={traerImagenes}
                              onSustituirImagen={sustituirImagen}
                              onQuitarImagen={quitarImagen} />
            : <Cargando />
    );
    const panelInstalaciones = (
        <PanelInstalaciones {...fase}
                            // El PRINCIPAL aunque aún no se pueda escribir
                            // (sin potencia, p. ej.): `instalaciones[0]`
                            // sería entonces el primer añadido, y la
                            // tarjeta «del expediente» enseñaría el termo.
                            equipo={ficha?.equipos?.principal
                                    ?? ficha?.ficha?.instalaciones?.[0]}
                            conservados={ficha?.equipos?.conservados || []}
                            // De dónde sale cada dato del principal
                            // (chapa «Origen» de cada fila).
                            origenes={ficha?.equipos?.origen || null}
                            aires={ficha?.aires || null}
                            version={versionInfo.version}
                            superficie={superficieDelEdificio}
                            ajustes={ajustes[claveInstalacion(fichaFase)] || {}}
                            onAjuste={cambiarInstalacion}
                            extras={ajustes[claveExtras(fichaFase)] || []}
                            onExtra={cambiarEquipoExtra}
                            onAnadir={anadirEquipo} onBorrar={borrarEquipo}
                            // Solo en un TERCIARIO: ahí la iluminación
                            // es una instalación más, por planta.
                            iluminacion={esTerciarioCe3x(tipoInfo.tipo) ? {
                                datos: ficha?.ficha?.iluminacion,
                                ajustes,
                                onCambiar: cambiarIluminacion,
                                onCambiarNivel: cambiarIluminacionNivel,
                            } : null}>
            {/* `puedeLeerPlaca`: en un CEE directo no hay `instalacion`
                donde escribir lo leído —ese es justo el motivo de que sea
                otra tabla—, así que el equipo se teclea. Un botón que da
                404 es peor que no tenerlo. */}
            <Instalacion equipo={ficha?.ficha?.instalaciones?.[0]} placa={placa}
                         fase={fichaFase} leyendo={leyendoPlaca} onLeer={leerPlaca}
                         puedeLeerPlaca={!enCeeSuelto && !enOportunidad} />
        </PanelInstalaciones>
    );
    const panelMedidas = (
        <PanelMedidas catalogo={ficha?.medidas} elegidas={medidasSel}
                      onElegir={setMedidasSel} {...fase}
                      sello={<SelloCex estado={estadoCex[fichaFase]} huella={huellaVista} fase={fichaFase} />}
                      generica={ajustes.aerotermia_generica === true}
                      onGenerica={(v) => cambiarAjuste('aerotermia_generica', v ? true : null)}
                      textos={ajustes.medidas_texto || {}}
                      onTexto={cambiarTextoMedida}
                      // Las LIBRES de la receta (las deja el PC) y lo que
                      // pidió la obra de la app de certificadores.
                      libres={ajustes.medidas_libres || []}
                      quitadas={ajustes.medidas_libres_quitadas || []}
                      onLibres={(vivas, quitadas) => setAjustes(a => {
                          const n = { ...a, medidas_libres: vivas, medidas_libres_quitadas: quitadas };
                          if (!vivas.length) delete n.medidas_libres;
                          if (!quitadas.length) delete n.medidas_libres_quitadas;
                          return n;
                      })}
                      obra={expediente?.medidas_obra || null}
                      superficie={superficieDelEdificio}
                      autoconsumoKwh={ajustes.autoconsumo_kwh ?? null}
                      onAutoconsumo={(n) => cambiarAjuste('autoconsumo_kwh', n)}
                      // PVGIS es una ruta interna (`internalOnly`): al
                      // certificador externo le daría un 403. Sin la
                      // consulta, el backend la hace al generar.
                      ubicacionFv={esExterno ? null : ubicacionFv}
                      onAutoconsumoPvgis={(e) => cambiarAjuste('autoconsumo_pvgis', pvgisParaGuardar(e))} />
    );
    const contenidoCex = (<>
        {/* En una OPORTUNIDAD también se genera (decisión del
            2026-09-28): va a la carpeta de la oportunidad —que es la
            del futuro expediente— con el número de la oportunidad, y
            sin técnico, que aún no lo hay. Se dice aquí, al lado del
            botón, para que nadie lo tome por el definitivo. */}
        {enOportunidad && (
            <p className="text-[12px] leading-snug text-sky-200/85">
                Es todavía una <b>oportunidad</b>: el .cex sale con su número y
                <b> sin los datos del técnico</b> (aún no hay certificador). Al
                aceptarla, vuelve a generarlo desde el expediente y el de la
                oportunidad pasa solo a OLD.
            </p>
        )}
        {/* Con qué PROGRAMA de CE3X se escribe, al lado del botón: es
            lo primero que se ve al abrir el fichero, y equivocarlo
            obliga a rehacerlo entero. Sin elegir, se pregunta al pulsar. */}
        <TipoAlGenerar tipo={tipoInfo} onCambiar={() => setVerTipo('cambiar')} />
        {/* Y con qué VERSIÓN: la 3.1 es la vigente desde el
            01/10/2026. Un final se puede hacer con la 3.1 sobre un
            inicial de la 2.3: se convierte al copiarlo. */}
        <VersionCe3x version={versionVista} onCambiar={cambiarVersion} compacto />
        {/* Lo que lleva el .cex que YA está en Drive, y si está al
            día con lo que se ve aquí. */}
        <SelloCex estado={estadoCex[fichaFase]} huella={huellaVista} fase={fichaFase} />
        {/* El visto bueno de BROKERGY a una obra de la app: un clic y
            queda listo para firmar (el botón, solo el equipo). */}
        {enExt && fichaFase === 'inicial' && (
            <VistoBuenoCex vb={estadoCex.inicial?.visto_bueno || null} puedeDar={esStaff}
                           onDar={darVistoBueno} enCurso={vistoBuenoEnCurso}
                           deshabilitado={!entrada || generando || !huellaVista}
                           motivo={!entrada ? 'Señala primero por dónde se entra.'
                               : !huellaVista ? 'Cargando lo que se va a generar…' : null}
                           resultado={vistoBuenoRes} />
        )}
        {tocadoCex && (
            <div className="rounded-lg border border-amber-400/30 bg-amber-400/[0.06] px-3 py-2.5">
                <p className="text-[12px] leading-snug text-amber-200/90">{tocadoCex.texto}</p>
                <div className="mt-2 flex flex-wrap gap-2">
                    <button onClick={() => generarCex(tocadoCex.fase, tocadoCex.respuestas, true)}
                            className="rounded-lg bg-amber-400/90 px-3 py-1.5 text-[11px] font-black
                                       uppercase tracking-widest text-black hover:brightness-110">
                        Generar igualmente
                    </button>
                    <button onClick={() => setTocadoCex(null)}
                            className="rounded-lg border border-white/15 px-3 py-1.5 text-[11px]
                                       font-bold uppercase tracking-widest text-white/60 hover:bg-white/5">
                        No, lo dejo
                    </button>
                </div>
            </div>
        )}
        {/* El FINAL no se levanta de cero: se COPIA el inicial y se le
            cambia el generador, que es como se hace a mano. Verificado
            sobre 26RES060_186 contra el .cex que guardó el certificador
            desde CE3X: de los 15 pickles solo cambia el de
            instalaciones, y sus 10 campos salen idénticos. */}
        <div className="flex flex-wrap items-center gap-3">
            <button
                onClick={() => pedirGenerar('inicial')}
                disabled={!entrada || generando}
                className="rounded-xl bg-brand px-5 py-3 text-xs font-black uppercase
                           tracking-widest text-black disabled:opacity-40
                           disabled:cursor-not-allowed hover:brightness-110">
                <ConGlifo size={13}>{generandoFase === 'inicial' ? 'Generando…'
                    : guardado?.fase === 'inicial' ? '↻ Volver a generar el INICIAL'
                    : '⚡ Generar el .cex INICIAL'}</ConGlifo>
            </button>
            {dosFases && (
            <button
                onClick={() => pedirGenerar('final')}
                disabled={!entrada || generando}
                className="rounded-xl border border-brand/50 px-5 py-3 text-xs font-black
                           uppercase tracking-widest text-brand disabled:opacity-40
                           disabled:cursor-not-allowed hover:bg-brand/10">
                <ConGlifo size={13}>{generandoFase === 'final' ? 'Generando…'
                    : guardado?.fase === 'final' ? '↻ Volver a generar el FINAL'
                    : '⚡ Generar el .cex FINAL'}</ConGlifo>
            </button>
            )}
            <span className="max-w-[26rem] text-[11px] leading-snug text-white/40">
                {!entrada ? 'Señala primero por dónde se entra.'
                    : enExt
                        ? 'Esta obra es de UN solo certificado: el .cex va a la carpeta '
                          + 'de Drive de la obra como «… - CEE_REVISAR.cex», para abrirlo '
                          + 'en CE3X y comprobarlo.'
                    : !dosFases
                        ? 'Este encargo es de UN solo certificado: el .cex va a su '
                          + 'carpeta «1. CEE» como «… - CEE_REVISAR.cex», para abrirlo '
                          + 'en CE3X y comprobarlo.'
                        : 'El INICIAL lleva la caldera que se sustituye y va a 1. CEE / CEE '
                          + 'INICIAL. El FINAL se hace SOBRE ÉL —se copia y se le cambia el '
                          + 'generador por la aerotermia— y va a CEE FINAL.'}
            </span>
        </div>

        {guardado && <Guardado g={guardado} />}
        {/* Lo que hay que mirar ANTES de generar se mira AQUÍ, en la
            ventana del botón: los de la última generación si los hay,
            y si no los de la ficha, que dicen lo que va a salir. */}
        {avisos?.length > 0
            ? <Avisos lista={avisos} />
            : ficha?.avisos?.length > 0 && (
                <Avisos lista={ficha.avisos}
                        titulo="Lo que hay que mirar antes de generar" />)}
    </>);
    //: El MISMO generar, dicho para la vista sencilla (`DialogoActualizar`):
    //: mismas funciones, otras palabras y lo técnico plegado en «Opciones».
    const contenidoActualizar = sencilla ? (
        <DialogoActualizar
            dosFases={dosFases} estados={estadoCex} faseVista={fichaFase} huella={huellaVista}
            puede={!!entrada} generando={!!generando} generandoFase={generandoFase}
            onGenerar={pedirGenerar}
            tocado={tocadoCex ? { texto: tocadoCex.texto,
                                  onSi: () => generarCex(tocadoCex.fase, tocadoCex.respuestas, true),
                                  onNo: () => setTocadoCex(null) } : null}
            guardado={guardado}
            cambiosAhora={cambiosAhora}
            versiones={estadoCex[fichaFase]?.versiones || []}
            avisos={avisos?.length ? avisos : (ficha?.avisos || [])}
            opciones={<>
                <TipoAlGenerar tipo={tipoInfo} onCambiar={() => setVerTipo('cambiar')} />
                <VersionCe3x version={versionVista} onCambiar={cambiarVersion} compacto />
            </>}
            extra={enExt && fichaFase === 'inicial' ? (
                <VistoBuenoCex vb={estadoCex.inicial?.visto_bueno || null} puedeDar={esStaff}
                               onDar={darVistoBueno} enCurso={vistoBuenoEnCurso}
                               deshabilitado={!entrada || generando || !huellaVista}
                               motivo={!entrada ? 'Señala primero por dónde se entra.'
                                   : !huellaVista ? 'Cargando lo que se va a generar…' : null}
                               resultado={vistoBuenoRes} />
            ) : null} />
    ) : null;
    const modalesGenerar = (<>
        {preguntando && (
            <PreguntasPrevias
                preguntas={preguntando.faltan}
                onCerrar={() => setPreguntando(null)}
                onGenerar={(resp) => generarCex(preguntando.fase, resp)} />
        )}

        {/* Generar tarda —la ficha, dos imágenes del Catastro, quince
            pickles y la subida a Drive— y una espera larga delante de una
            pantalla quieta se lee como que se ha colgado. */}
        {generando && (
            <EscribiendoElCex key={generandoFase || 'inicial'}
                              expediente={expediente?.numero_expediente}
                              fase={generandoFase || 'inicial'} />
        )}

        {reciénGenerado && (
            <CexGenerado g={reciénGenerado} avisos={avisos || []}
                         onCerrar={() => setReciénGenerado(null)}
                         onVerAvisos={() => ir('cex')}
                         onRegenerar={(fase) => generarCex(fase || 'inicial')} />
        )}
    </>);

    // ── La VISTA SENCILLA ────────────────────────────────────────────────────
    // Otro pintado del MISMO estado (logic/vistaEnvolvente.js). Recibe los datos
    // y las funciones de aquí; no guarda nada suyo salvo lo de PANTALLA (qué
    // herramienta tiene en la mano, qué capa se ve).
    if (sencilla) {
        return (
            // Las piezas compartidas cambian sus glifos por iconos (`Glifo`).
            <VistaSencilla.Provider value>
            <EnvolventeSencilla
                activa={activa} onIr={ir} error={error}
                plano={plano} plantas={plantas}
                plantaIdx={Math.max(0, Math.min(soloPlanta ?? 0, plantas.length - 1))}
                onPlanta={setEleccionPlanta}
                propsDePlano={propsDePlano}
                modo={modo} onModo={cambiarModo} alturaPlanta={alturaPlanta}
                entorno={entorno} onEntorno={setEntorno}
                fondo={{ catastro: quiereCatastro, onCatastro: verCatastro,
                         trayendo: trayendoCatastro, fallo: falloCatastro,
                         satelite: verSatelite, onSatelite: ponSatelite,
                         georef: geo?.georef || null, lienzo: plano.lienzo }}
                equipos={{ enMano: equipoEnMano, onEnMano: cambiarEquipoEnMano,
                           tira: equipoEnMano && modo !== '3d' ? (
                               <EquiposControl enMano={equipoEnMano} onEnMano={cambiarEquipoEnMano}
                                               equipos={plano.equiposPlano || []} plantas={plantas}
                                               verCubierta={conCubiertaEquipos}
                                               cubiertaFija={enCubierta.length > 0}
                                               onVerCubierta={setVerCubiertaEquipos}
                                               onQuitar={plano.quitaEquipoPlano}
                                               onCerrar={() => setEquipoEnMano(null)} />) : null,
                           cubierta: conCubiertaEquipos ? (
                               <PlanoCubierta faldones={faldones} contexto={plano.contexto}
                                              equipos={enCubierta} plantas={plantas}
                                              enMano={equipoEnMano}
                                              onPoner={equipoEnMano ? ponerEquipo : null} />) : null }}
                onVentanas={() => setVerVentanas(true)}
                onCroquisPdf={verCroquis} croquisPdf={croquis}
                pared={{ transmitancias: ficha?.ficha?.termicas,
                         carpinteriaDefecto: huecosDefecto(ajustes),
                         expedienteId: id, onIrAPared: irAPared }}
                falta={falta} onIrAPendiente={irAPendiente}
                secciones={{
                    instalaciones: panelInstalaciones,
                    medidas: <>{panelMedidas}<PanelEconomico /></>,
                    administrativos: <>{panelAdministrativos}{panelGenerales}</>,
                }}
                avisos={verAvisos ? (<>
                    {error && <Franja tono="red">{error}</Franja>}
                    {bandaRevision}
                    {bandaPizarra}
                    {bandasIa}
                    {bandasPlano}
                    {!nAvisos && <p className="text-[13px] text-white/55">No hay avisos.</p>}
                </>) : null}
                onCerrarAvisos={() => setVerAvisos(false)}
                actualizar={verActualizar ? contenidoActualizar : null}
                onCerrarActualizar={() => setVerActualizar(false)}
                notaActualizar={<>{notaActualizar}
                    <AntesDeActualizar falta={falta}
                                       onIr={(it) => { setVerActualizar(false); irAPendiente(it); }} /></>}
                asistente={propsAsistente}
                modales={<>{modalAsiEs}{modalesPlano}{modalTipo}{modalesGenerar}</>} />
            </VistaSencilla.Provider>
        );
    }

    return (
        <div className="flex flex-col gap-5">
            {error && <Franja tono="red">{error}</Franja>}

            {/* La ENVOLVENTE no se desmonta al cambiar de ventana, solo se
                esconde: sobre el plano se pasa un rato largo —las ventanas se
                ponen una a una— y volver de mirar un dato no puede costar el
                encuadre, el zoom y la pared que se estaba mirando. Las demas
                ventanas son formularios y se montan a demanda. */}
            <div className={activa === 'envolvente' ? 'flex flex-col gap-3' : 'hidden'}>
                {bandaRevision}
                {bandaPizarra}
                {modalAsiEs}

                <Cabecera resumen={resumen} entrada={entrada}
                          onCambiarEntrada={() => setEntrada(null)}
                          estadoGuardado={estadoGuardado}
                          ventanas={resumenVentanas(ajustes.ventanas)}
                          onVentanas={() => setVerVentanas(true)}
                          falta={falta} verFalta={verPendientes}
                          onPendientes={() => setVerPendientes(v => !v)}
                          onCroquis={verCroquis} croquis={croquis}
                          // Lo del AGENTE IA es UNA píldora más de esta tira, no
                          // una banda aparte: la banda repetía «12 por confirmar»,
                          // que esta tira ya cuenta. Lo suyo se abre debajo.
                          // Al certificador EXTERNO no: es el rastro interno del
                          // agente (sus avisos, el .cex y la carpeta de BROKERGY).
                          agente={<PildoraAgenteIa sello={esExterno ? null : selloAgente(expediente, fichaFase)}
                                                   abierto={verAgente}
                                                   onAlternar={() => setVerAgente(v => !v)} />} />

                {bandasIa}
                {verAgente && !esExterno && selloAgente(expediente, fichaFase) && (
                    <DetalleAgenteIa sello={selloAgente(expediente, fichaFase)}
                                     onCerrar={() => setVerAgente(false)} />
                )}
                {verPendientes && (
                    <ListaFalta falta={falta} onIr={irAPendiente}
                                onCerrar={() => setVerPendientes(false)} />
                )}

                {!entrada && <PasoEntrada />}

                {bandasPlano}

                {/* El plano y, a su derecha, LA PARED. La columna de la pared es
                    fija y el plano se queda con todo lo demás (`minmax(0,1fr)`:
                    con `1fr` a secas, una barra de botones más ancha que su
                    tarjeta empujaba la rejilla en vez de partirse). A partir de
                    1024 px (tablet apaisada) ya van lado a lado —con el panel
                    pegado al bajar—; por debajo, el panel cae debajo del plano. */}
                <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[minmax(0,1fr)_300px]
                                xl:grid-cols-[minmax(0,1fr)_340px] 2xl:grid-cols-[minmax(0,1fr)_360px]">
                <div className="flex min-w-0 flex-col gap-3">
                    <BarraVista plantas={plantas} sel={soloPlanta}
                                onSel={setEleccionPlanta}
                                modo={modo} onModo={cambiarModo}>
                        <MandosComunes es3d={modo === '3d'}
                                       equipos={!!equipoEnMano}
                                       onEquipos={si => cambiarEquipoEnMano(si ? 'abrir' : null)}
                                       catastro={quiereCatastro} onCatastro={verCatastro}
                                       trayendoCatastro={trayendoCatastro} falloCatastro={falloCatastro}
                                       satelite={verSatelite} onSatelite={ponSatelite}
                                       georef={geo?.georef} lienzo={plano.lienzo} />
                    </BarraVista>
                    {/* Los EQUIPOS: la tira va UNA vez, encima de las plantas —el
                        equipo elegido vale para cualquiera y para la cubierta—. */}
                    {equipoEnMano && modo !== '3d' && (
                        <EquiposControl enMano={equipoEnMano} onEnMano={cambiarEquipoEnMano}
                                        equipos={plano.equiposPlano || []} plantas={plantas}
                                        verCubierta={conCubiertaEquipos}
                                        cubiertaFija={enCubierta.length > 0}
                                        onVerCubierta={setVerCubiertaEquipos}
                                        onQuitar={plano.quitaEquipoPlano}
                                        onCerrar={() => setEquipoEnMano(null)} />
                    )}
                    {/* En 3D es UN dibujo, se enseñe una planta o las dos: dos
                        axonometrías del mismo edificio una al lado de la otra
                        son el mismo dibujo dos veces. Y por eso la rejilla se
                        parte por las TARJETAS que hay, no por las plantas —
                        partida en dos con una sola tarjeta, el 3D se quedaba
                        encajonado en media pantalla con el otro medio vacío.
                        Entre 1024 y 1280 px van UNA DEBAJO DE OTRA: ahí el panel
                        de la pared ya está a la derecha, y dos tarjetas de
                        300 px lado a lado no dejan distinguir una ventana. */}
                    <div className={`grid gap-3 ${modo !== '3d' && nTarjetas > 1
                            ? 'grid-cols-1 md:grid-cols-2 lg:grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'}`}>
                        {modo === '3d' ? (
                            <PlanoPlanta planta={aLaVez[0] || plantas[0]} plano={plano}
                                         capas={aLaVez}
                                         entorno={false} onEntorno={setEntorno}
                                         modo="3d" altura={alturaPlanta} mandosFuera
                                         georef={geo?.georef} satelite={verSatelite}
                                         onSatelite={ponSatelite} />
                        ) : aLaVez.map(p => (
                            <PlanoPlanta key={p.id || p.nombre} {...propsDePlano(p)} />
                        ))}
                        {/* El PLANO DE CUBIERTA: una tarjeta más, con las tejas,
                            para la unidad exterior que va en el tejado. */}
                        {conCubiertaEquipos && (
                            <PlanoCubierta faldones={faldones} contexto={plano.contexto}
                                           equipos={enCubierta} plantas={plantas}
                                           enMano={equipoEnMano}
                                           onPoner={equipoEnMano ? ponerEquipo : null}
                                           alinear={nTarjetas > 1} />
                        )}
                    </div>
                    {/* El código de colores es el MISMO en las dos plantas: debajo
                        de cada tarjeta eran dos franjas iguales que alargaban la
                        página justo donde se compara una planta con otra. */}
                    {/* La leyenda va en la esquina de cada plano (`LeyendaFlotante`). */}
                </div>
                    {/* La CUBIERTA no está aquí: se marca dibujándola sobre el
                        plano de su planta, así que su mando vive bajo la barra
                        de ese plano. Esta columna es LA PARED seleccionada. */}
                    <PanelPared plano={plano} transmitancias={ficha?.ficha?.termicas}
                                carpinteriaDefecto={huecosDefecto(ajustes)} expedienteId={id}
                                onIrAPared={irAPared} />
                    {asistente}
                </div>
            </div>

            {modalesPlano}

            {activa === 'administrativos' && panelAdministrativos}

            {modalTipo}

            {activa === 'generales' && panelGenerales}

            {activa === 'instalaciones' && panelInstalaciones}

            {activa === 'medidas' && panelMedidas}

            {activa === 'economico' && <PanelEconomico />}

            {activa === 'cex' && (
                <Ventana titulo="Generar el .cex">
                    {contenidoCex}
                </Ventana>)}

            {modalesGenerar}
        </div>
    );
}

// ─── Trozos de pantalla ──────────────────────────────────────────────────────

/** Con qué programa de CE3X se va a escribir, junto a los botones de generar. */
function TipoAlGenerar({ tipo, onCambiar }) {
    return (
        <div className="flex flex-wrap items-center gap-2 text-[12px]">
            <span className="text-white/45">Se genera como</span>
            <b className={`rounded-md border px-2 py-0.5 text-[11.5px] font-black uppercase
                           tracking-wider ${tipo.elegido ? 'border-brand/40 text-brand'
                                                         : 'border-amber-500/40 text-amber-200'}`}>
                {etiquetaTipoCe3x(tipo.tipo)}
            </b>
            {!tipo.elegido && (
                <span className="text-[11px] text-amber-200/80">
                    propuesto, sin confirmar
                </span>
            )}
            <button onClick={onCambiar}
                    className="text-[11px] text-white/40 underline-offset-2 hover:text-white/80
                               hover:underline">
                {tipo.elegido ? 'cambiar' : 'elegir'}
            </button>
        </div>
    );
}

function Arranque({ rc, cargando, error, onTraer, retomando }) {
    return (
        <div className="flex flex-col items-start gap-4 py-6">
            <div>
                <h3 className="text-lg font-black tracking-tight">
                    {retomando ? 'Retomando donde lo dejaste…' : 'Envolvente térmica'}
                </h3>
                <p className="mt-1 max-w-xl text-sm text-white/50">
                    De la referencia catastral sale el plano de cada planta con sus
                    fachadas, medianeras y particiones ya medidas y orientadas. Tú
                    pones las ventanas y te llevas el <code>.cex</code> para CE3X.
                </p>
            </div>
            {rc
                ? <code className="rounded-md border border-white/10 bg-white/[0.03]
                                    px-2 py-1 text-[11px] text-white/70">{rc}</code>
                : <Franja tono="amber">
                      Este expediente no tiene referencia catastral. Ponla en la ficha
                      y vuelve.
                  </Franja>}
            {error && <Franja tono="red">{error}</Franja>}
            <button
                onClick={onTraer}
                disabled={!rc || cargando}
                className="rounded-xl bg-brand px-5 py-3 text-xs font-black
                           uppercase tracking-widest text-black disabled:opacity-40
                           hover:brightness-110">
                {cargando ? 'Midiendo el edificio…' : 'Traer la envolvente'}
            </button>
            {cargando && (
                <p className="text-[11px] text-white/40">
                    Son varias consultas a Catastro, en serie y con pausa. Tarda
                    entre veinte segundos y un minuto.
                </p>
            )}
        </div>
    );
}

//: Sin botón de Guardar, el acuse es la ÚNICA señal de que lo señalado ha
//: llegado: un autoguardado mudo no se distingue de no guardar.
const GUARDADO = {
    guardando: { texto: 'Guardando…', color: 'text-white/40' },
    guardado: { texto: enOportunidad ? '✓ Guardado en la oportunidad'
                    : enExt ? '✓ Guardado en la obra' : '✓ Guardado en el expediente',
                color: 'text-emerald-400' },
    error: { texto: '⚠ No se ha podido guardar — no cierres la pestaña', color: 'text-red-300' },
};

/**
 * Una línea, no cuatro cajas.
 *
 * Los contadores (medidos · dudosos · sin tocar · m² de hueco) ocupaban la
 * primera fila entera y eran lo primero que se veía, cuando al entrar la única
 * tarea es señalar la entrada y luego ir pared por pared. Lo que de verdad hace
 * falta a mano —por dónde se entra, si está guardado y cuánto queda— cabe en un
 * renglón, y el estado de cada pared ya se ve en el plano por su color.
 */
function Cabecera({ resumen, entrada, onCambiarEntrada, estadoGuardado,
                   ventanas, onVentanas, falta, verFalta, onPendientes, onCroquis, croquis, agente }) {
    return (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-2 text-[11.5px] text-white/70">
            {/* LO QUE FALTA, en UN número (2026-10-29): la barra de paredes
                miradas, las medidas por confirmar, la entrada, la carpintería
                y lo de las otras pestañas. Se abre en una lista que lleva a
                cada cosa (`FaltaParaGenerar.jsx`). */}
            <PildoraFalta falta={falta} resumen={resumen} abierta={verFalta} onAlternar={onPendientes} />

            {/* Lo ya DECIDIDO se enseña en neutro: por dónde se entra y cómo son
                las ventanas. Sin decidir no sale aquí, sino en la lista. */}
            {entrada && (
                <Pildora onClick={onCambiarEntrada} title="Cambiar la pared por la que se entra">
                    ◆ Entrada <b>{entrada}</b>
                </Pildora>
            )}
            {ventanas && (
                <Pildora onClick={onVentanas}
                         title="Cambiar la carpintería, de toda la vivienda o de algunas ventanas">
                    ▤ {ventanas}<span className="opacity-60"> ✎</span>
                </Pildora>
            )}

            {/* Lo que SE REFORMA. Sale con «- CAMBIA» en el .cex, y es lo que
                hay que poder comprobar de un vistazo antes de generar. */}
            {resumen.cambian > 0 && (
                <Pildora tono="aviso" title="Se escriben con «- CAMBIA» en el .cex">
                    <b>{resumen.cambian}</b> con CAMBIA
                </Pildora>
            )}
            {/* Lo APARTADO se dice aquí: en el plano son cuatro trazos finos, y
                una pared que alguien sacó de la envolvente hace un mes no puede
                depender de que hoy te fijes en ellos. */}
            {resumen.fuera > 0 && (
                <Pildora title="Paredes apartadas de la envolvente: no van al .cex">
                    <b>{resumen.fuera}</b> {resumen.fuera === 1 ? 'apartada' : 'apartadas'}
                </Pildora>
            )}

            {/* Si lo preparó el AGENTE IA: quién, cuándo y si dejó avisos. */}
            {agente}

            {/* El CROQUIS en PDF de lo que hay: plano por planta con medidas,
                huecos y zonas, y las tablas del .cex. Para revisar o pasárselo
                a alguien sin abrir CE3X. */}
            {onCroquis && (
                <Pildora onClick={croquis === 'haciendo' ? undefined : onCroquis}
                         title="Plano por planta con medidas y huecos + tablas del .cex · se guarda junto al .cex">
                    {croquis === 'haciendo' ? 'Preparando el croquis…' : '📐 Croquis PDF'}
                </Pildora>
            )}

            {estadoGuardado && (
                <span className={`ml-auto text-[11px] ${GUARDADO[estadoGuardado].color}`}>
                    {GUARDADO[estadoGuardado].texto}
                </span>
            )}
        </div>
    );
}

/**
 * Una píldora de la tira de estado. Las hay de tres tonos —marca (lo que se
 * decide), aviso (lo que falta) y neutra (lo que solo informa)— y la
 * diferencia de tono es lo que hace que la tira se lea en el orden correcto
 * sin leerla entera.
 */
function Pildora({ tono, fuerte, onClick, title, children }) {
    const base = 'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 leading-none';
    const color = tono === 'brand'
        ? 'border-brand/40 bg-brand/10 text-white/85 [&_b]:text-brand'
        : tono === 'aviso'
            ? 'border-amber-400/40 bg-amber-400/10 text-amber-200 [&_b]:text-amber-300'
            // El número va con el TOKEN del texto y no con `text-white/90`: el
            // tema claro reescribe `.text-white\/90`, pero no la variante
            // `[&_b]:…`, y el «1» de «1 apartada» salía blanco sobre blanco.
            : 'border-white/10 bg-white/[0.03] text-white/65 [&_b]:text-[color:var(--text-primary)]';
    const cls = `${base} ${color} ${fuerte ? 'font-bold' : ''}`
        + (onClick ? ' cursor-pointer transition hover:brightness-125' : '');
    return onClick
        ? <button type="button" onClick={onClick} title={title} className={cls}>{children}</button>
        : <span title={title} className={cls}>{children}</span>;
}

/**
 * Lo que Catastro dice que NO es vivienda y sigue contando en la envolvente.
 *
 * POR QUE EXISTE: la envolvente de un certificado es la de la VIVIENDA, y un
 * aparcamiento adosado no va dentro. Catastro ya lo dice —su `lcons` lo declara
 * APARCAMIENTO y no habitable— pero el plano se arma por NIVEL, asi que sus
 * paredes entraban igual y no lo avisaba nadie.
 *
 * REGLA — se AVISA y se ofrece el boton; no se quita solo. Hay garajes que
 * forman parte de la vivienda y porches cerrados que son un estar, y quien lo
 * sabe es quien ha estado delante del edificio.
 */
function AvisoCuerpos({ cuerpos, cobertura = {}, onQuitar, onQuitarTodos, ocupado }) {
    const [porQue, setPorQue] = useState(false);
    // Los que ya cubre una zona del croquis van APARTE y sin el ámbar: no hay
    // nada pendiente con ellos, pero el botón sigue ahí (regla 48.j). Lo que
    // queda en ámbar es solo lo que de verdad sigue contando como vivienda.
    const pendientes = cuerpos.filter(c => !cobertura[c.id]?.cubierto);
    const cubiertos = cuerpos.filter(c => cobertura[c.id]?.cubierto);
    // Los que se reconocen POR ELIMINACIÓN (el almacén que Catastro no separa
    // por superficie, 26RES080_85) lo dicen con sus cifras: es una deducción,
    // y quien decide tiene que poder comprobarla. Va plegada en «por qué», pero
    // la marca «por eliminación» se ve sin abrir nada.
    const deducido = cuerpos.find(c => c.construccion?.por_eliminacion)?.construccion;
    const m2 = (lista) => fmtM2(lista.reduce((a, c) => a + (c.superficie || 0), 0));
    // Los MISMOS botones de siempre, en los dos grupos: «Quitar los N» (de ese
    // grupo) y uno por cuerpo. Solo cambia el peso.
    const botonesDe = (lista, fuerte) => (
        <>
            {lista.length > 1 && onQuitarTodos && (
                <BotonCuerpo fuerte={fuerte} todos onClick={() => onQuitarTodos(lista.map(c => c.id))}
                             disabled={ocupado}>
                    Quitar los {lista.length} · {m2(lista)}
                </BotonCuerpo>
            )}
            {lista.map(c => (
                <BotonCuerpo key={c.id} fuerte={fuerte} onClick={() => onQuitar(c.id)} disabled={ocupado}>
                    Quitar {c.construccion?.uso || 'el cuerpo'} · {fmtM2(c.superficie)}
                    {dondeSobra(c) && (
                        <span className="font-semibold normal-case tracking-normal opacity-60">
                            {' '}(solo en {dondeSobra(c)})
                        </span>
                    )}
                </BotonCuerpo>
            ))}
        </>
    );
    return (
        <div className={`rounded-xl border px-3 py-2 text-[12px] leading-snug
            ${pendientes.length ? 'border-amber-500/30 bg-amber-500/[0.06] text-amber-200'
                                : 'border-white/[0.07] bg-white/[0.02] text-white/55'}`}>
            {pendientes.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
                    <b className="font-bold">
                        <Glifo g="⚠" size={13} /> {pendientes.length === 1
                            ? 'Un cuerpo que Catastro no cuenta como vivienda sigue dentro:'
                            : `${pendientes.length} cuerpos que Catastro no cuenta como vivienda siguen dentro:`}
                    </b>
                    {botonesDe(pendientes, true)}
                    {deducido && pendientes.some(c => c.construccion === deducido) && (
                        <span className="text-[11px] text-white/50">(uno, deducido por eliminación)</span>
                    )}
                    <BotonPorQue abierto={porQue} onClick={() => setPorQue(v => !v)} />
                </div>
            )}
            {cubiertos.length > 0 && (
                <div className={`flex flex-wrap items-center gap-x-2 gap-y-1.5
                                 ${pendientes.length ? 'mt-1.5 border-t border-white/[0.07] pt-1.5 text-white/55' : ''}`}>
                    <span>
                        <span className="text-emerald-300/80"><Glifo g="✓" size={13} /></span>{' '}
                        Lo que Catastro no cuenta como vivienda ya está fuera como zona del croquis:{' '}
                        {cubiertos.map((c, i) => (
                            <span key={c.id} data-cobertura={Math.round(cobertura[c.id].fraccion * 100)}
                                  title={`La zona cubre el ${Math.round(cobertura[c.id].fraccion * 100)} % `
                                         + 'de su huella en esa planta'}>
                                {i > 0 && ' · '}
                                <span className="text-white/75">{String(c.construccion?.uso || 'cuerpo').toLowerCase()}</span>
                                {' '}<Glifo g="→" size={12} /> {cobertura[c.id].zonas.map(u => ETIQUETA_USO_ZONA[u] || u).join(' + ')}
                            </span>
                        ))}.
                    </span>
                    {botonesDe(cubiertos, false)}
                    {!pendientes.length && <BotonPorQue abierto={porQue} onClick={() => setPorQue(v => !v)} />}
                </div>
            )}
            {porQue && (
                <div className="mt-1.5 flex flex-col gap-1 border-t border-white/[0.07] pt-1.5 text-[11.5px] text-white/55">
                    <span>
                        En un certificado la envolvente es la de la vivienda: lo normal es dejarlos fuera.
                        Quitar uno vuelve a medir el edificio sin él: la pared de la casa contra él pasa a
                        ser una partición y el forjado de encima, un suelo sobre espacio no habitable. Sale
                        solo de las plantas en las que Catastro dice que no es vivienda, y se devuelve
                        pulsándolo en el plano.
                    </span>
                    {cubiertos.length > 0 && (
                        <span>
                            «Ya está fuera» quiere decir que una zona que el motor ha restado cubre al menos
                            el {Math.round(COBERTURA_MINIMA * 100)} % de su huella en esa planta: quitar
                            también el cuerpo no cambia la superficie, pero se puede.
                        </span>
                    )}
                    {deducido && (
                        <span>
                            Catastro declara en esa planta {fmtM2(deducido.vivienda_declarada)} de vivienda,
                            que ya son el cuerpo de la casa ({fmtM2(deducido.vivienda_cubierta)}), y aparte{' '}
                            {deducido.uso} de {fmtM2(deducido.superficie)}: por eliminación, lo que queda
                            construido de una sola planta es {String(deducido.uso).toLowerCase()}.
                        </span>
                    )}
                </div>
            )}
        </div>
    );
}

function BotonCuerpo({ fuerte, todos, children, ...resto }) {
    const cls = fuerte
        ? (todos ? 'border-amber-400/70 bg-amber-400/25 text-amber-100 hover:bg-amber-400/35'
                 : 'border-amber-400/40 bg-amber-400/10 text-amber-200 hover:bg-amber-400/20')
        : 'border-white/15 text-white/60 hover:border-white/35 hover:text-white/90';
    return (
        <button type="button" {...resto}
                className={`rounded-md border px-2 py-1 text-[10.5px] font-black uppercase
                            tracking-wider disabled:opacity-40 ${cls}`}>
            {children}
        </button>
    );
}

function BotonPorQue({ abierto, onClick }) {
    return (
        <button type="button" onClick={onClick} aria-expanded={abierto}
                className="ml-auto text-[11px] text-white/45 underline-offset-2 hover:text-white/80 hover:underline">
            por qué <Glifo g={abierto ? '▾' : '▸'} Icono={abierto ? ChevronDown : ChevronRight} size={12} />
        </button>
    );
}

//: Desde cuánto se da un cuerpo por CUBIERTO por las zonas de su planta. No es
//: el 100 %: la huella de Catastro lleva el grueso de los muros y la zona se
//: ajusta a los m² que Catastro declara para ese uso (26RES060_188: almacén de
//: 8 m² de huella bajo una zona de 7,5 m²).
const COBERTURA_MINIMA = 0.8;

/**
 * Cuánto de la huella de un CUERPO cubren las ZONAS que el motor ha restado,
 * planta a planta, en las plantas donde ese cuerpo sobra.
 *
 * Con datos, no con nombres: se muestrea la huella (en el lienzo, que está en
 * metros) en una rejilla y se cuenta qué parte cae dentro de alguna zona de esa
 * planta. Solo zonas que el motor ha APLICADO —una que no toca la casa no ha
 * quitado nada— y del mismo TRATAMIENTO en CE3X: un porche es exterior y un
 * garaje o un almacén, espacio no habitable, así que un porche no «cubre» un
 * aparcamiento ni al revés. Sin contorno o sin plantas no se afirma nada.
 *
 * @returns {{ cubierto: boolean, fraccion: number|null, zonas: string[] }}
 */
function coberturaPorZonas(cuerpo, zonasLienzo) {
    const nada = { cubierto: false, fraccion: null, zonas: [] };
    const contornos = (cuerpo?.contornos || []).filter(p => Array.isArray(p) && p.length >= 3);
    const niveles = Array.isArray(cuerpo?.niveles_fuera) && cuerpo.niveles_fuera.length
        ? cuerpo.niveles_fuera : cuerpo?.niveles;
    if (!contornos.length || !Array.isArray(niveles) || !niveles.length) return nada;
    const esPorche = /PORCHE/i.test(String(cuerpo?.construccion?.uso || ''));
    const pts = contornos.flat();
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    // Una rejilla de unas 3.000 muestras como mucho, y nunca más fina de 20 cm.
    const paso = Math.max(0.2, Math.sqrt(((x1 - x0) * (y1 - y0)) / 3000));
    let peor = 1;
    const usos = new Set();
    for (const nivel of niveles) {
        const zonas = (zonasLienzo || []).filter(z => z.nivel === nivel && z.aplicada
            && (z.lienzo || []).length >= 3 && (z.uso === 'PORCHE') === esPorche);
        if (!zonas.length) return nada;
        let dentro = 0, cubiertas = 0;
        const deEsta = new Set();
        for (let x = x0 + paso / 2; x < x1; x += paso) {
            for (let y = y0 + paso / 2; y < y1; y += paso) {
                // Par-impar entre las piezas: un cuerpo en dos trozos es un MultiPolygon.
                if (contornos.filter(p => dentroDe([x, y], p)).length % 2 === 0) continue;
                dentro++;
                const z = zonas.find(zz => dentroDe([x, y], zz.lienzo));
                if (z) { cubiertas++; deEsta.add(z.uso); }
            }
        }
        if (!dentro) return nada;
        peor = Math.min(peor, cubiertas / dentro);
        deEsta.forEach(u => usos.add(u));
    }
    return { cubierto: peor >= COBERTURA_MINIMA, fraccion: peor, zonas: [...usos] };
}

/** Punto dentro de polígono (par-impar). */
function dentroDe([x, y], poli) {
    let dentro = false;
    for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
        const [xi, yi] = poli[i], [xj, yj] = poli[j];
        if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
    }
    return dentro;
}

/**
 * Los huecos que se han quedado SIN PARED al volver a medir.
 *
 * POR QUÉ EXISTE — 26RES080_85: «las paredes iban a la mierda, las ventanas
 * desaparecían». Al quitar un cuerpo o una zona, los huecos de un cerramiento
 * que ya no existe se perdían sin decir nada. A veces es lo correcto —era la
 * ventana del garaje— y a veces no —la pared se ha partido y el hueco es de la
 * vivienda—: eso lo sabe quien las puso, así que se enseñan y se deja elegir
 * a qué pared van.
 */
function AvisoHuerfanos({ huerfanos, muros, nombreDe, onRecuperar, onDescartar }) {
    const [destino, setDestino] = useState('');
    const huecos = huerfanos.flatMap(o => o.huecos || []);
    const plantas = new Set(huerfanos.map(o => o.planta));
    // Solo cerramientos que pueden llevar huecos (fachadas al exterior), de las
    // mismas plantas primero.
    const opciones = Object.values(muros || {}).filter(m => admiteHuecos(m))
        .sort((a, b) => (plantas.has(b.planta) - plantas.has(a.planta))
                        || nombreDe(a).localeCompare(nombreDe(b)));
    return (
        <Franja tono="amber">
            <b>{huecos.length === 1 ? 'Un hueco se ha quedado sin pared'
                                    : `${huecos.length} huecos se han quedado sin pared`}</b>{' '}
            al volver a medir: su cerramiento ya no existe (
            {huerfanos.map(o => o.pared).join(', ')}).
            <span className="mt-1 block text-[11.5px] text-white/60">
                {huecos.map(h => `${h.nombre} (${fmtMed(h.ancho)} × ${fmtMed(h.alto)} m)`).join(' · ')}
            </span>
            <div className="mt-2 flex flex-wrap items-center gap-2">
                <select value={destino} onChange={e => setDestino(e.target.value)}
                        className="rounded-lg border border-white/10 bg-white/[0.04] px-2 py-1.5 text-[11px]">
                    <option value="">¿A qué pared van?</option>
                    {opciones.map(m => (
                        <option key={m.id} value={m.id}>
                            {nombreDe(m)} · {m.planta} · {fmtMed(m.largo)} m
                        </option>
                    ))}
                </select>
                <button onClick={() => onRecuperar(destino)} disabled={!destino}
                        className="rounded-lg border border-amber-400/50 bg-amber-400/15 px-3 py-1.5
                                   text-[11px] font-black uppercase tracking-widest text-amber-200
                                   disabled:opacity-40 hover:bg-amber-400/25">
                    Ponerlos ahí
                </button>
                <button onClick={onDescartar}
                        className="ml-auto text-[11px] font-bold uppercase tracking-widest
                                   text-white/40 hover:text-white">
                    Eran de lo que se ha quitado: descartarlos
                </button>
            </div>
        </Franja>
    );
}

const fmtMed = n => (Number(n) || 0).toFixed(2).replace('.', ',');

/**
 * Un CUERPO del edificio, y que hacer con el.
 *
 * Las dos salidas no son lo mismo y por eso se dicen enteras:
 *  · QUITARLO vuelve a medir el edificio sin el, y entonces la pared que lo
 *    separaba de la casa aparece como lo que es: una PARTICION con un espacio
 *    no habitable, porque al otro lado no hay aire, hay un garaje.
 *  · APARTAR SUS PAREDES es instantaneo y no mide nada, pero esa pared no
 *    existe en el modelo —Catastro une los dos cuerpos y la linea queda
 *    dentro—, asi que la casa se queda abierta por ahi.
 *
 * Y las dos van POR PLANTA: un garaje con vivienda encima es UN cuerpo de dos
 * plantas, sale de la baja y arriba sigue siendo la casa.
 */
const mayus = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function CuerpoModal({ cuerpo, onCerrar, onQuitar, onDevolver, onApartarParedes, ocupado }) {
    const c = cuerpo.construccion;
    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4"
             onClick={onCerrar}>
            <div className="w-full max-w-lg rounded-2xl border border-white/10 bg-bkg-surface p-5"
                 onClick={e => e.stopPropagation()}>
                <p className="text-[10px] font-black uppercase tracking-widest text-white/40">
                    Cuerpo del edificio
                </p>
                <h3 className="mt-1 text-lg font-black">
                    {c?.uso || 'Sin identificar'}
                    <span className="ml-2 text-sm font-bold text-white/50">
                        {fmtM2(cuerpo.superficie)}
                    </span>
                </h3>

                <p className="mt-2 text-[12px] leading-relaxed text-white/60">
                    {c?.por_croquis ? (
                        // Con el CROQUIS CATASTRAL POR PLANTAS no hay conjetura:
                        // Catastro dibuja qué hay dentro de este cuerpo en cada
                        // planta, y con eso sale en cuáles sobra.
                        <>
                            El croquis catastral por plantas
                            {c.fecha_croquis ? <> ({c.fecha_croquis})</> : null} dibuja dentro
                            de este cuerpo:
                            <span className="mt-1 block">
                                {(c.detalle || []).map((d, i) => (
                                    <span key={i} className="block">
                                        {mayus(nombreDeNivel(d.nivel))}: <b className="text-white/85">{d.literal}</b>{' '}
                                        {d.codigo} · {fmtM2(d.superficie)}{' '}
                                        {d.cuenta
                                            ? <span className="text-emerald-300">· cuenta</span>
                                            : <span className="text-amber-300">· no es vivienda</span>}
                                    </span>
                                ))}
                                {(c.niveles_de_otra_parcela || []).map(n => (
                                    <span key={`o${n}`} className="block">
                                        {mayus(nombreDeNivel(n))}: <b className="text-amber-300">es de otra parcela</b>{' '}
                                        (el vecino tiene ahí su casa)
                                    </span>
                                ))}
                            </span>
                        </>
                    ) : c ? (
                        <>
                            Catastro declara aqui <b className="text-white/85">{c.uso}</b> de{' '}
                            {fmtM2(c.superficie)}
                            {c.habitable === false
                                ? <>, y <b className="text-amber-300">no lo cuenta como vivienda</b>.</>
                                : <>, de uso habitable.</>}{' '}
                            <span className="text-white/40">
                                {c.por_eliminacion
                                    ? <>(se deduce por eliminación: la vivienda de esa planta
                                        ya son los {fmtM2(c.vivienda_cubierta)} de la casa, y lo que
                                        queda de una sola planta suma el{' '}
                                        {Math.round((c.parecido || 0) * 100)} % del {c.uso})</>
                                    : <>(se reconoce por la superficie: se parecen al{' '}
                                        {Math.round((c.parecido || 0) * 100)} %)</>}
                            </span>
                        </>
                    ) : (
                        <>
                            Catastro no dice qué hay en este cuerpo: solo lo dibuja. Su
                            superficie no casa con ninguna de las construcciones que declara
                            — sus partes no se corresponden una a una con ellas.
                        </>
                    )}
                </p>

                {/* Lo que Catastro declara en ESTAS plantas. Cuando el cuerpo no
                    casa con ninguna construccion es lo unico que queda para
                    decidir, y aun casando dice si en esa planta hay mas almacen
                    que vivienda. */}
                {!!cuerpo.usos_nivel?.length && (
                    <div className="mt-3 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                        <p className="text-[10px] font-black uppercase tracking-widest text-white/40">
                            En {cuerpo.niveles?.length > 1 ? 'estas plantas' : 'esta planta'},
                            Catastro declara
                        </p>
                        <ul className="mt-1.5 flex flex-col gap-1">
                            {cuerpo.usos_nivel.map((u, i) => (
                                <li key={i} className="flex items-baseline gap-2 text-[11.5px]">
                                    <span className={u.habitable === false
                                            ? 'text-amber-300/90' : 'text-white/75'}>
                                        {u.uso}
                                    </span>
                                    <span className="text-white/40">{fmtM2(u.superficie)}</span>
                                    {u.habitable === false && (
                                        <span className="text-[10px] font-bold uppercase
                                                         tracking-widest text-amber-300/60">
                                            no vivienda
                                        </span>
                                    )}
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {cuerpo.fuera ? (
                    <>
                        <p className="mt-3 rounded-lg border border-white/10 bg-white/[0.03]
                                      px-3 py-2 text-[11.5px] text-white/60">
                            Ahora mismo esta FUERA de la envolvente
                            {dondeSobra(cuerpo) && <> en <b className="text-white/85">
                                {dondeSobra(cuerpo)}</b></>}: sus paredes no se miden ni se
                            escriben en el .cex, y la pared de la casa contra el es una
                            particion.
                            {dondeSigue(cuerpo) && <> En <b className="text-white/85">
                                {dondeSigue(cuerpo)}</b> sigue contando como vivienda.</>}
                        </p>
                        <div className="mt-4 flex flex-wrap items-center gap-2">
                            <button onClick={onDevolver} disabled={ocupado}
                                    className="rounded-xl bg-brand px-4 py-2.5 text-[11px]
                                               font-black uppercase tracking-widest text-black
                                               disabled:opacity-40 hover:brightness-110">
                                {ocupado ? 'Midiendo…' : 'Volver a contarlo'}
                            </button>
                            <button onClick={onCerrar}
                                    className="ml-auto text-[11px] font-bold uppercase
                                               tracking-widest text-white/40 hover:text-white">
                                Cerrar
                            </button>
                        </div>
                    </>
                ) : (
                    <>
                        <div className="mt-4 flex flex-col gap-2">
                            <button onClick={onQuitar} disabled={ocupado}
                                    className="rounded-xl bg-brand px-4 py-3 text-left
                                               disabled:opacity-40 hover:brightness-110">
                                <span className="block text-[11px] font-black uppercase
                                                 tracking-widest text-black">
                                    {ocupado ? 'Midiendo…'
                                        : `Quitarlo${dondeSobra(cuerpo)
                                            ? ` de ${dondeSobra(cuerpo)}` : ''} y volver a medir`}
                                </span>
                                <span className="mt-0.5 block text-[11px] leading-snug text-black/70">
                                    El edificio se mide otra vez sin el: la pared que lo separaba
                                    de la casa sale como una particion con espacio no habitable,
                                    y el forjado de encima, como un suelo sobre el.
                                    {dondeSigue(cuerpo)
                                        ? ` En ${dondeSigue(cuerpo)} no se toca nada: ahi Catastro
                                            declara vivienda.`
                                        : ' Se van con el su cubierta y su suelo.'}
                                </span>
                            </button>
                            <button onClick={onApartarParedes} disabled={ocupado}
                                    className="rounded-xl border border-white/10 px-4 py-3
                                               text-left disabled:opacity-40
                                               hover:border-white/30">
                                <span className="block text-[11px] font-black uppercase
                                                 tracking-widest text-white/70">
                                    Solo apartar sus paredes
                                </span>
                                <span className="mt-0.5 block text-[11px] leading-snug text-white/45">
                                    Sin volver a medir{dondeSobra(cuerpo)
                                        ? `, y solo las de ${dondeSobra(cuerpo)}` : ''}. Si el
                                    cuerpo estaba pegado a la casa, la pared que los separaba no
                                    existe en el modelo y habra que dibujarla.
                                </span>
                            </button>
                        </div>
                        <button onClick={onCerrar}
                                className="mt-3 text-[11px] font-bold uppercase tracking-widest
                                           text-white/40 hover:text-white">
                            Cancelar
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}

//: Una superficie en metros cuadrados, redondeada: aqui nadie decide nada por
//: dos decimales y el rotulo va dentro del plano.
const fmtM2 = (v) => `${Math.round(Number(v) || 0).toLocaleString('es-ES')} m²`;

function PasoEntrada() {
    return (
        <Franja tono="amber">
            <b>¿Por dónde se entra a la casa?</b> Pulsa la pared de la puerta. Las
            <b className="text-brand"> naranjas</b> son las que dan a la calle,
            que es lo corriente — pero <b>vale cualquiera</b>.
            <span className="mt-1 block text-[11px] text-white/45">
                Catastro dice el nombre de la calle pero no qué pared da a ella, y el
                punto que devuelve es el centro de la parcela, no el portal. Y una
                puerta metida en un retranqueo sale como patio. Por eso se señala.
            </span>
        </Franja>
    );
}

/**
 * QUÉ SE VE: qué plantas y en planta o en 3D.
 *
 * Las dos preguntas van juntas y en la misma barra porque son la misma: qué
 * tengo delante. El conmutador 2D/3D estaba dentro de cada tarjeta y ahí
 * sobraba dos veces — se repetía en cada planta, como si se pudiera tener una
 * en planta y otra en axonometría, y en 3D quedaba dentro del único dibujo que
 * ya era el edificio entero.
 *
 * Lo de las plantas son dos trabajos distintos sobre el mismo dibujo.
 * COMPARARLAS —¿esta pared sigue hacia arriba? ¿la primera vuela sobre el
 * porche?— pide tenerlas una al lado de la otra. PONER LAS VENTANAS de una pide
 * el plano lo más grande posible: se hace hueco a hueco y a media pantalla no
 * se distinguen dos ventanas de 1,30 m separadas por un pilar.
 *
 * Es UN control y no un modo más otro selector: «Las dos» es una opción más de
 * la misma fila, así que se lee de un vistazo qué se está viendo. Y vale
 * IGUAL EN 3D: con dos forjados uno encima de otro el de abajo se lee mal, así
 * que hay que poder quedarse con uno sin salir de la axonometría.
 *
 * El grupo de plantas solo aparece con más de una: con una no hay qué elegir.
 */
function BarraVista({ plantas, sel, onSel, modo, onModo, children }) {
    return (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border
                        border-white/[0.05] bg-white/[0.02] px-3 py-2">
            <span className="text-[9.5px] font-black uppercase tracking-[0.12em] text-white/30">
                Ver
            </span>
            {plantas.length > 1 && (
                <div className="flex flex-wrap items-center gap-0.5 rounded-lg border
                                border-white/10 bg-white/[0.04] p-0.5">
                    <Pastilla activa={sel == null} onClick={() => onSel(null)}
                              title={modo === '3d'
                                  ? 'El edificio entero, con sus plantas despiezadas'
                                  : 'Las plantas una al lado de otra, a la misma escala'}>
                        {plantas.length === 2 ? 'Las dos' : 'Todas'}
                    </Pastilla>
                    {plantas.map((p, i) => (
                        <Pastilla key={p.id || p.nombre} activa={sel === i}
                                  onClick={() => onSel(i)}
                                  title={`Solo ${p.nombre}, a todo el ancho`}>
                            {p.nombre}
                        </Pastilla>
                    ))}
                </div>
            )}
            <div className="flex items-center gap-0.5 rounded-lg border border-white/10
                            bg-white/[0.04] p-0.5">
                <Pastilla activa={modo !== '3d'} onClick={() => onModo('2d')}
                          title="Planta, para medir y pulsar paredes">2D</Pastilla>
                <Pastilla activa={modo === '3d'} onClick={() => onModo('3d')}
                          title="Axonometría, para ver contra qué da cada pared">3D</Pastilla>
            </div>
            {sel != null && plantas.length > 1 && (
                <span className="text-[11px] text-white/30">
                    las demás siguen medidas y se guardan igual
                </span>
            )}
            {/* Los mandos de TODO el plano (`MandosComunes`): Equipos, fondo y Google. */}
            {children}
        </div>
    );
}

function Pastilla({ activa, onClick, title, children }) {
    return (
        <button type="button" onClick={onClick} title={title}
                className={`h-7 rounded-md px-2.5 text-[10px] font-black uppercase
                            tracking-widest transition-colors
                    ${activa ? 'bg-brand text-black'
                             : 'text-white/45 hover:text-white/80'}`}>
            {children}
        </button>
    );
}

/** Dónde ha quedado el fichero. El certificador lo abre desde ahí con CE3X. */
function Guardado({ g }) {
    return (
        <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/[0.06] px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-widest text-emerald-300">
                Guardado en el expediente{g.version?.n ? ` · versión ${g.version.n}` : ''}
            </p>
            <p className="mt-1 text-[13px] text-white/80">
                <code className="text-white">{g.nombre}</code>
                <span className="text-white/40"> · {g.carpeta}</span>
                {(g.reemplazado || g.archivado) && (
                    <span className="text-white/40"> · {g.version?.anterior
                        ? `la versión ${g.version.anterior} se ha archivado en OLD`
                        : 'el anterior se ha archivado en OLD'}</span>
                )}
            </p>
            <p className="mt-1 text-[11px] leading-relaxed text-white/45">
                Ábrelo con {g.version_ce3x ? <b>CE3X {g.version_ce3x}</b> : 'CE3X'}, compruébalo
                y guarda desde el propio CE3X el certificado definitivo. El <b>_REVISAR</b> del
                nombre es a propósito: esto lo ha escrito la app, todavía no es el CEE.
            </p>
            {g.link && (
                <a href={g.link} target="_blank" rel="noreferrer"
                   className="mt-2 inline-block rounded-lg border border-white/15 px-3 py-1.5
                              text-[11px] font-bold text-white/70 hover:border-white/35 hover:text-white">
                    Abrir en Drive ↗
                </a>
            )}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Lo que hace falta y no está en el expediente, preguntado al generar.
//
// Son datos que se miden en la visita —el depósito de acumulación, los litros
// de ACS— y que hasta ahora salían con un valor por defecto que había que
// corregir dentro de CE3X. Se preguntan aquí porque es el momento en que se
// tiene el edificio en la cabeza, y lo contestado se GUARDA en el expediente:
// se pregunta una vez y el CEE final lo hereda del fichero.
//
// REGLA — nada de esto BLOQUEA. «No lo sé» sale del popup y genera igual, con
// el mismo aviso de siempre. Y solo aparece si queda algo por contestar: un
// popup que sale en cada generación se responde sin leer.
// ─────────────────────────────────────────────────────────────────────────────
function PreguntasPrevias({ preguntas, onGenerar, onCerrar }) {
    const [resp, setResp] = useState({});
    const pon = (k, v) => setResp(r => ({ ...r, [k]: v }));

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4
                        backdrop-blur-sm" onClick={onCerrar}>
            <div onClick={e => e.stopPropagation()}
                 className="w-full max-w-lg rounded-2xl border border-white/10 bg-bkg-surface p-5
                            shadow-2xl">
                <h3 className="text-sm font-black uppercase tracking-widest text-white/80">
                    Antes de generar
                </h3>
                <p className="mt-1 text-[11.5px] leading-relaxed text-white/40">
                    Esto no está en el expediente y se mide en la visita. Lo que contestes se
                    guarda: no se vuelve a preguntar, y el CEE final lo hereda.
                </p>

                <div className="mt-4 space-y-4">
                    {preguntas.map(p => (
                        <div key={p.clave} className="rounded-xl border border-white/[0.07]
                                                      bg-white/[0.02] px-4 py-3">
                            <p className="text-[13px] font-semibold text-white/85">{p.titulo}</p>
                            <p className="mt-0.5 text-[11px] leading-relaxed text-white/35">
                                {p.ayuda}
                            </p>
                            {p.tipo === 'sino_numero' ? (
                                <SiNoNumero p={p} valor={resp[p.clave]} onPon={v => pon(p.clave, v)} />
                            ) : p.tipo === 'opciones' ? (
                                <select value={resp[p.clave] ?? p.propuesto ?? ''}
                                        aria-label={p.titulo}
                                        onChange={e => pon(p.clave, e.target.value || undefined)}
                                        className="mt-2.5 w-full rounded-lg border border-white/10
                                                   bg-white/[0.04] px-2.5 py-2 text-[12.5px]
                                                   font-semibold text-white/85">
                                    <option value="">— Elegir —</option>
                                    {p.opciones.map(o => <option key={o} value={o}>{o}</option>)}
                                </select>
                            ) : (
                                <Numero p={p} valor={resp[p.clave]} onPon={v => pon(p.clave, v)} />
                            )}
                        </div>
                    ))}
                </div>

                <div className="mt-5 flex flex-wrap items-center justify-end gap-2">
                    {/* Salir sin contestar es una respuesta: el .cex sale como hasta
                        ahora y con su aviso. Se vuelve a preguntar la próxima vez,
                        porque nada se ha guardado. */}
                    <button onClick={() => onGenerar(null)}
                            className="rounded-lg px-4 py-2 text-[11px] font-bold uppercase
                                       tracking-wider text-white/40 hover:text-white/70">
                        No lo sé — generar igual
                    </button>
                    <button onClick={() => onGenerar(resp)}
                            className="rounded-xl bg-brand px-5 py-2.5 text-[11px] font-black
                                       uppercase tracking-widest text-black hover:brightness-110">
                        Guardar y generar
                    </button>
                </div>
            </div>
        </div>
    );
}

/** «¿Tiene? Sí/No» y, si sí, cuántos. El 0 ES una respuesta: "no tiene". */
function SiNoNumero({ p, valor, onPon }) {
    const si = valor > 0;
    const no = valor === 0;
    return (
        <div className="mt-2.5">
            <div className="flex gap-2">
                <Opcion puesta={si} onClick={() => onPon(p.propuesto)}>Sí</Opcion>
                <Opcion puesta={no} onClick={() => onPon(0)}>No</Opcion>
            </div>
            {si && (
                <label className="mt-2.5 flex items-center gap-2">
                    <span className="text-[11px] text-white/45">¿Cuántos?</span>
                    <CampoDecimal valor={valor} onCambio={onPon}
                           alVaciar={() => onPon(0)}
                           className="w-24 rounded-lg border border-white/10 bg-white/[0.04]
                                      px-2 py-1 text-right text-[13px] text-white/85" />
                    <span className="text-[11px] text-white/35">{p.unidad}</span>
                </label>
            )}
            {no && (
                <p className="mt-2 text-[10.5px] text-white/35">{p.siNo}</p>
            )}
        </div>
    );
}

function Numero({ p, valor, onPon }) {
    return (
        <label className="mt-2.5 flex items-center gap-2">
            <CampoDecimal valor={valor === undefined ? p.propuesto : valor}
                   onCambio={onPon} alVaciar={() => onPon(0)}
                   className="w-28 rounded-lg border border-white/10 bg-white/[0.04]
                              px-2 py-1 text-right text-[13px] text-white/85" />
            <span className="text-[11px] text-white/35">{p.unidad}</span>
        </label>
    );
}

function Opcion({ puesta, onClick, children }) {
    return (
        <button onClick={onClick}
                className={`rounded-lg border px-4 py-1.5 text-[12px] font-bold ${
                    puesta ? 'border-brand/50 bg-brand/15 text-white/90'
                           : 'border-white/10 bg-white/[0.03] text-white/50 hover:text-white/80'}`}>
            {children}
        </button>
    );
}


// ─────────────────────────────────────────────────────────────────────────────
// La CALDERA EXISTENTE, y el botón que la lee de su placa.
//
// Es el único bloque de la ficha que puede salir VACÍO por falta de un dato que
// no está en ningún campo del expediente: la potencia. Está en la placa, y su
// foto ya está en Drive desde que el instalador la subió.
//
// El botón se pinta SIEMPRE, también con el equipo ya resuelto: la marca y el
// modelo que hay puestos pueden venir de lo que alguien tecleó al dar de alta la
// oportunidad, y contrastarlos con la etiqueta es justo lo que se hace en la
// visita. Lo que cambia es el tono — con el equipo resuelto no urge.
// ─────────────────────────────────────────────────────────────────────────────
function Instalacion({ equipo, placa, leyendo, onLeer, fase = 'inicial',
                       puedeLeerPlaca = true }) {
    const l = placa?.leido;
    //: En el CEE FINAL el generador es la AEROTERMIA, y la placa que se lee con
    //: IA es la de la caldera VIEJA: ahí ese botón no pinta nada — el equipo
    //: nuevo sale del catálogo, con su SCOP ensayado.
    const esFinal = fase === 'final';
    return (
        <div>
            <div className="flex flex-wrap items-center gap-3">
                <span className="text-[10px] font-black uppercase tracking-widest text-white/40">
                    {esFinal ? 'Aerotermia nueva' : 'Caldera existente'}
                </span>
                {equipo ? (
                    <span className="text-[12px] font-bold text-white/85">
                        {equipo.nombre}
                        <span className="ml-2 font-normal text-white/45">
                            {equipo.combustible} · {equipo.rend_combustion} % · {enKw(equipo.potencia)}
                        </span>
                    </span>
                ) : (
                    <span className="text-[12px] text-amber-300/90">
                        No se va a escribir: falta algún dato
                    </span>
                )}

                {!esFinal && puedeLeerPlaca && (
                    <button
                        onClick={() => onLeer?.(false)}
                        disabled={leyendo}
                        className={`ml-auto rounded-lg border px-3 py-1.5 text-[10px] font-black
                                    uppercase tracking-widest disabled:opacity-40
                            ${equipo
                                ? 'border-white/10 text-white/45 hover:border-white/30 hover:text-white'
                                : 'border-brand/50 text-brand hover:bg-brand/10'}`}>
                        <ConGlifo size={13}>{leyendo ? 'Leyendo la foto…' : '📷 Leer la placa'}</ConGlifo>
                    </button>
                )}
            </div>

            {!esFinal && !puedeLeerPlaca && !equipo && (
                <p className="mt-2 text-[11.5px] text-white/45">
                    Teclea marca, modelo, combustible, rendimiento y potencia aquí debajo:
                    {enOportunidad
                        ? ' la placa se lee desde el expediente, cuando se acepte.'
                        : ' en un CEE suelto no hay expediente de obra del que sacarlos.'}
                </p>
            )}

            {!esFinal && placa?.error && (
                <p className="mt-2 text-[11.5px] text-red-300">{placa.error}</p>
            )}

            {!esFinal && l && (
                <div className="mt-2 rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2">
                    <dl className="flex flex-wrap gap-x-5 gap-y-1 text-[11.5px]">
                        <Leido rotulo="Marca" v={l.marca} />
                        <Leido rotulo="Modelo" v={l.modelo} />
                        <Leido rotulo="Nº de serie" v={l.numero_serie} />
                        <Leido rotulo="Potencia" v={enKw(placa.potencia_kw)} />
                    </dl>

                    {/* La LÍNEA LITERAL de la placa. Es la evidencia: con ella se
                        comprueba el número sin abrir la foto, y es lo que separa
                        «lo pone la placa» de «lo ha dicho una máquina». */}
                    {l.potencia_texto && (
                        <p className="mt-1.5 font-mono text-[11px] text-white/40">
                            «{l.potencia_texto}»
                            {placa.potencia_candidatos?.length > 1 && (
                                <span className="ml-2 not-italic">
                                    → se toma {enKw(placa.potencia_kw) || 'la que elijas'}
                                    {placa.potencia_base === 'util' ? ' (potencia útil)' : ''}
                                </span>
                            )}
                        </p>
                    )}
                    <p className="mt-1 text-[10.5px] text-white/30">
                        Leído de: {(placa.fotos || []).map(f => f.name).join(' · ') || '—'}
                    </p>

                    {placa.conflictos?.length > 0 && (
                        <ul className="mt-2 space-y-0.5 text-[11.5px] text-amber-200/85">
                            {placa.conflictos.map(c => (
                                <li key={c.campo}>
                                    · {c.etiqueta}: en el expediente «{c.actual}», en la placa
                                    «{c.leido}». No se toca lo escrito — corrígelo en Instalación
                                    si la placa tiene razón.
                                </li>
                            ))}
                        </ul>
                    )}
                    {placa.avisos?.length > 0 && (
                        <ul className="mt-2 space-y-0.5 text-[11.5px] text-amber-200/85">
                            {placa.avisos.map((a, i) => <li key={i}>· {a}</li>)}
                        </ul>
                    )}

                    <div className="mt-2 flex items-center gap-3">
                        {placa.propuesta?.length > 0 && !placa.escrito?.length && (
                            <button
                                onClick={() => onLeer?.(true)}
                                disabled={leyendo}
                                className="rounded-lg bg-brand px-3 py-1.5 text-[10px] font-black
                                           uppercase tracking-widest text-black disabled:opacity-40
                                           hover:brightness-110">
                                Escribirlo en el expediente ({placa.propuesta.length})
                            </button>
                        )}
                        {placa.escrito?.length > 0 && (
                            <span className="text-[11.5px] text-emerald-300">
                                ✓ Escrito en la instalación del expediente
                            </span>
                        )}
                        {!placa.propuesta?.length && !placa.escrito?.length && (
                            <span className="text-[11.5px] text-white/40">
                                Nada que rellenar: el expediente ya lo tiene todo.
                            </span>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}

//: En castellano el decimal es una COMA. El número que viaja al `.cex` conserva
//: el punto, que es lo que escribe el propio CE3X en sus ficheros (`V24.0`).
const enKw = (v) => (v ? `${String(v).replace('.', ',')} kW` : null);

function Leido({ rotulo, v }) {
    return (
        <div className="flex items-baseline gap-1.5">
            <dt className="text-white/35">{rotulo}</dt>
            <dd className={v ? 'font-bold text-white/85' : 'text-white/25'}>{v || 'no se lee'}</dd>
        </div>
    );
}

/**
 * En la VISTA SENCILLA, arriba de «Actualizar certificado»: lo que PARA el
 * certificado (el grupo `bloquea` de `faltaParaGenerar`: sin entrada, una
 * fachada sin rumbo, el ACS que no cubre el 100 %…). Se avisa ANTES de pulsar,
 * no después de un fichero que CE3X no sabe calcular; cada línea lleva a lo
 * suyo. No quita el botón: el certificador puede generar igualmente.
 */
function AntesDeActualizar({ falta, onIr }) {
    const bloquean = (falta?.items || []).filter(i => i.grupo === 'bloquea');
    if (!bloquean.length) return null;
    return (
        <div role="alert" data-antes-de-actualizar
             className="mb-3 rounded-xl border border-amber-400/40 bg-amber-400/[0.06] px-3.5 py-2.5">
            <p className="text-[13px] font-semibold text-amber-200">
                {bloquean.length === 1 ? 'Antes de actualizar, arregla esto:'
                                       : `Antes de actualizar, arregla estas ${bloquean.length} cosas:`}
            </p>
            <ul className="mt-1.5 flex flex-col gap-1">
                {bloquean.map(it => (
                    <li key={it.clave}>
                        <button type="button" onClick={() => onIr(it)}
                                className="text-left text-[13px] text-white/80 underline-offset-2 hover:text-brand
                                           hover:underline">
                            {it.texto}
                            {it.detalle && <span className="text-white/45"> · {it.detalle}</span>}
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
}

/** Medio segundo en blanco se lee como que el apartado está vacío. */
function Cargando() {
    return (
        <Ventana titulo="Un momento">
            <p className="animate-pulse text-[12.5px] text-white/40">
                Componiendo lo que se va a escribir en el <code>.cex</code>…
            </p>
        </Ventana>
    );
}

//: El título NO es el mismo en los dos casos: «lo que no es una medida» es lo
//: que contesta el motor DESPUÉS de escribir el fichero, y antes de generar lo
//: que hay es la ficha diciendo qué va a salir. Con el mismo rótulo, uno de los
//: dos miente.
function Avisos({ lista, titulo = 'Lo que no es una medida' }) {
    return (
        <details className="rounded-xl border border-amber-500/25 bg-amber-500/[0.05] px-4 py-3">
            <summary className="cursor-pointer text-xs font-bold uppercase tracking-widest text-amber-300">
                {titulo} ({lista.length})
            </summary>
            <ul className="mt-2 space-y-1 text-[12px] leading-relaxed text-amber-100/80">
                {lista.map((a, i) => <li key={i}>· {a}</li>)}
            </ul>
        </details>
    );
}

function Franja({ tono, children }) {
    const estilo = {
        red: 'border-red-500/30 bg-red-500/[0.07] text-red-300',
        amber: 'border-amber-500/30 bg-amber-500/[0.06] text-amber-200',
    }[tono];
    return (
        <div className={`rounded-xl border px-4 py-3 text-xs leading-relaxed ${estilo}`}>
            {children}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// Lo que dice cada apartado de CE3X, con ESTE expediente delante.
//
// Los rótulos son los de CE3X y su orden también: quien usa esta pantalla lleva
// años con esas seis pestañas en la cabeza. Lo que cambia es la SEGUNDA línea,
// que dice en qué estado está cada una — una barra en la que todo pone siempre
// lo mismo se deja de leer a la segunda vez.
//
// REGLA — se dice lo que el expediente ya sabe, nunca un rótulo fijo. Sale de la
// ficha (que la compone el backend) y del plano; si aquí se calculara otra vez,
// la barra y la pantalla acabarían diciendo cosas distintas de lo mismo.
//
// REGLA — `! falta X` solo cuando BLOQUEA de verdad. Lo que se puede corregir
// dentro de CE3X va como aviso, no como falta: un rojo que no significa nada se
// ignora al tercer día.
// ─────────────────────────────────────────────────────────────────────────────
function construirPestanas({ ficha, resumen, entrada, medidas }) {
    const f = ficha?.ficha;
    const catalogo = ficha?.medidas || [];
    const marcadas = medidas || catalogo.filter(m => m.porDefecto && m.disponible).map(m => m.id);

    // La ficha tarda medio segundo en volver del servidor: hasta entonces no se
    // afirma nada de lo que ella sabe.
    const esperando = { estado: '…', tono: 'apagado' };
    const sinRellenar = (obj, omitir = []) => Object.entries(obj || {})
        .filter(([k]) => !omitir.includes(k))
        .filter(([, v]) => v?.valor === null || v?.valor === undefined || v?.valor === '')
        .length;

    const administrativos = !f ? esperando
        : !f.tecnico ? { estado: '! falta el técnico', tono: 'aviso' }
        : sinRellenar(f.administrativos)
            ? { estado: `${sinRellenar(f.administrativos)} sin rellenar`, tono: 'aviso' }
            : { estado: '✓ completo', tono: 'ok' };

    // Las dos imágenes de portada no cuentan: el .cex es válido sin ellas y el
    // certificador las pone en CE3X si Catastro no las tiene.
    const nGenerales = f ? sinRellenar(f.generales, ['foto_edificio', 'plano_situacion']) : 0;
    const generales = !f ? esperando
        : nGenerales ? { estado: `${nGenerales} sin rellenar`, tono: 'aviso' }
        : { estado: '✓ completo', tono: 'ok' };

    // Una fachada sin rumbo PARA el `.cex`, así que va por delante de lo que
    // solo está por confirmar. Sin esto solo se veía pulsando esa pared.
    const envolvente = !entrada ? { estado: '! falta la entrada', tono: 'aviso' }
        : resumen.sinRumbo
            ? { estado: resumen.sinRumbo === 1 ? '! una fachada sin rumbo'
                                               : `! ${resumen.sinRumbo} fachadas sin rumbo`,
                tono: 'aviso' }
        : resumen.dudosos ? { estado: `${resumen.dudosos} por confirmar`, tono: 'aviso' }
        : resumen.sinTocar ? { estado: `${resumen.sinTocar} sin mirar`, tono: 'aviso' }
        : { estado: '✓ completo', tono: 'ok' };

    // QUÉ falta viene en ESTRUCTURA desde la ficha (`instalaciones_falta`), no
    // de leer el aviso: eso se rompe la primera vez que alguien lo redacte mejor.
    //: En un TERCIARIO la iluminación es una instalación más, y sin ella CE3X no
    //: calcula: cuenta como lo que falta aunque el generador esté completo.
    const sinIluminacion = !!f && esTerciarioCe3x(f.tipo_edificio_ce3x)
        && !f.iluminacion?.defecto && !Object.keys(f.iluminacion?.por_nivel || {}).length;
    //: La COBERTURA, con la misma cuenta que el panel «Demanda cubierta en
    //: total» (`coberturaServicios`): el ACS distinto del 100 % PARA (CE3X no
    //: calcula así) y llega a «Faltan N para generar»; lo demás solo avisa.
    const cobertura = f?.instalaciones?.[0]
        ? avisoCobertura(coberturaServicios(f.instalaciones, ficha?.equipos?.conservados || []))
        : null;
    const instalaciones = !f ? esperando
        : sinIluminacion ? { estado: '! falta la iluminación', tono: 'aviso' }
        : f.instalaciones?.[0] ? (cobertura || { estado: '✓ completo', tono: 'ok' })
        : { estado: `! ${f.instalaciones_falta || 'falta un dato'}`, tono: 'aviso' };

    const mejora = !catalogo.length ? esperando
        : { estado: marcadas.length === 0 ? 'ninguna'
            : marcadas.length === 1 ? '1 elegida' : `${marcadas.length} elegidas`,
            tono: 'apagado' };

    return [
        { id: 'administrativos', etiqueta: 'Datos administrativos', ...administrativos,
          ayuda: 'El titular, la dirección y el técnico que firma' },
        { id: 'generales', etiqueta: 'Datos generales', ...generales,
          ayuda: 'Año, normativa, zona climática, superficie y transmitancias' },
        { id: 'envolvente', etiqueta: 'Envolvente térmica', ...envolvente,
          ayuda: 'El plano: por dónde se entra, qué es cada pared y sus huecos' },
        // `ayuda` antes: la de la cobertura (qué arreglar) la sustituye.
        { id: 'instalaciones', etiqueta: 'Instalaciones',
          ayuda: 'El generador que se escribe en esta fase', ...instalaciones },
        { id: 'medidas', etiqueta: 'Medidas de mejora', ...mejora,
          ayuda: 'Lo que el .cex propone; su ahorro lo calcula CE3X' },
        { id: 'economico', etiqueta: 'Análisis económico', estado: 'lo pone CE3X',
          tono: 'apagado', ayuda: 'No se escribe aquí: lo calcula CE3X' },
    ];
}

// ─── Utilidades ──────────────────────────────────────────────────────────────

/** ¿Queda algo sin guardar que IMPORTE? `sel` no: es dónde se está mirando. */
function hayCambios(trabajo, ajustes, guardadoJson) {
    if (!guardadoJson) return true;
    // `sel` se descarta copiando el resto: desestructurarlo para tirarlo deja
    // una variable sin usar que el linter marca con razón.
    const sinSel = (t) => Object.fromEntries(
        Object.entries(t || {}).filter(([k]) => k !== 'sel'));
    try {
        return JSON.stringify(sinSel({ ...trabajo, ajustes }))
            !== JSON.stringify(sinSel(JSON.parse(guardadoJson)));
    } catch { return true; }
}





export default EnvolventeView;
