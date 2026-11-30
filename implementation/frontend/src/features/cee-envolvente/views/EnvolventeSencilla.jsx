import { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, DoorOpen, TriangleAlert } from 'lucide-react';
import { AyudaInicial } from '../components/sencilla/AyudaInicial';
import { errorEnPalabras } from '../logic/errorEnPalabras';
import { PlanoPlanta } from '../components/PlanoPlanta';
import { nombresHumanosParedes } from '../logic/nombresHumanos';
import { lazyWithReload } from '../../../utils/lazyWithReload';
import { BarraAsistente } from '../components/sencilla/BarraAsistente';
import { Hoja } from '../components/sencilla/Hoja';
import { Mandos3D, Paleta, Plantas, VistaYCapas, Zoom } from '../components/sencilla/MandosLienzo';
import { PanelDerecho } from '../components/sencilla/PanelDerecho';
import { CSS_SENCILLA, FLOTANTE } from '../components/sencilla/estilo';

// ─────────────────────────────────────────────────────────────────────────────
// La VISTA SENCILLA de la envolvente (la de por defecto del certificador
// externo, o con el conmutador / `?vista=nueva`, a partir de 1024 px:
// `logic/vistaEnvolvente.js`).
//
// Es OTRO PINTADO del MISMO estado: el dueño de todo sigue siendo
// `EnvolventeView`, que le pasa los datos y las funciones. Aquí solo vive lo que
// es de PANTALLA —qué herramienta está en la mano, si se ven los nombres de
// todas las paredes, si se mira el tejado— y nada de eso se guarda.
//
// REGLA — una planta a la vez, a pantalla completa y sin scroll de página: el
// lienzo se queda con todo el alto que dejan la barra de arriba y la del
// asistente, y los mandos flotan en sus cuatro esquinas.
// (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md)
// ─────────────────────────────────────────────────────────────────────────────

//: El 3D de verdad (three.js): en su propio trozo, que solo se baja al abrirlo.
const Edificio3D = lazyWithReload(() => import('../components/Edificio3D'));

//: Qué sección de la vista sencilla enseña cada pestaña de las de siempre.
const SECCION_DE = {
    instalaciones: 'instalaciones',
    medidas: 'medidas', economico: 'medidas',
    administrativos: 'administrativos', generales: 'administrativos',
};

export function EnvolventeSencilla({
    activa, error, plano, plantas, plantaIdx, onPlanta, propsDePlano,
    modo, onModo, alturaPlanta, entorno, onEntorno, fondo, equipos,
    onVentanas, onCroquisPdf, pared, falta, onIrAPendiente, secciones,
    avisos, onCerrarAvisos, actualizar, onCerrarActualizar, notaActualizar = null,
    asistente, modales,
}) {
    const mandos = useRef(null);
    const [estadoMandos, setEstadoMandos] = useState({ dibujando: false, pizarra: false, tiras: false });
    //: Ventana o puerta en la mano: un clic en una pared la pone.
    const [huecoEnMano, setHuecoEnMano] = useState(null);
    const [verNombres, setVerNombres] = useState(false);
    const [verTejado, setVerTejado] = useState(false);

    const es3d = modo === '3d';
    const p = plantas[plantaIdx] || plantas[0] || null;
    const pp = p ? propsDePlano(p) : null;
    const tejado = !!equipos?.cubierta && verTejado;

    // ── El 3D ───────────────────────────────────────────────────────────────
    //: Sus mandos son los de ESTA vista (paleta 3D y zoom de abajo): el visor
    //: avisa con su `api` y aquí se traduce a lo que piden los botones.
    const mandos3d = useRef(null);
    const [separar3d, setSeparar3d] = useState(false);
    const [cubierta3d, setCubierta3d] = useState(true);
    const alListo3d = useCallback((api) => {
        mandos3d.current = {
            zoom: (f) => api.acercar(f),
            encuadrar: () => api.encuadrar(380),
            girar: (g) => api.girar(g),
            planta: () => api.vista('planta', 380),
        };
    }, []);
    //: Elegir una pared en 3D es lo mismo que en el plano (`plano.elegir`), y
    //: se pasa a su planta: al volver al plano se ve la que está elegida.
    const elegir3d = (id) => {
        if (!id) return;
        plano.elegir(id);
        const i = plantas.findIndex(x => x.id === plano.muros?.[id]?.planta);
        if (i >= 0 && i !== plantaIdx) onPlanta(i);
    };
    //: Lo que no es vivienda (zonas dibujadas), como volumen tenue. Se fija por
    //: su contenido: un arreglo nuevo en cada pintado rehacía la escena.
    const claveZonas = es3d ? JSON.stringify(plantas.flatMap(x => (propsDePlano(x).zonas || [])
        .filter(z => (z.lienzo || []).length >= 3)
        .map(z => ({ puntos: z.lienzo, planta: x.id, uso: z.uso || null })))) : '[]';
    const zonas3d = useMemo(() => JSON.parse(claveZonas), [claveZonas]);

    //: La pista bajo la paleta: mientras no se ha elegido nada la primera vez,
    //: o con una herramienta de dibujo en la mano. Después estorba.
    const [yaEligio, setYaEligio] = useState(false);
    useEffect(() => { if (plano.sel) setYaEligio(true); }, [plano.sel]);

    //: Los nombres de persona de las paredes («Fachada norte 2»), una vez por
    //: cambio de paredes: los usan el plano, la ficha flotante y el panel.
    const nombres = useMemo(() => nombresHumanosParedes(Object.values(plano.muros || {})), [plano.muros]);
    const nombreRotulo = useCallback((m) => nombres.get(m.id) || plano.nombreDe(m), [nombres, plano]);

    //: Qué herramienta está puesta lo dice el PLANO (un modo de dibujo que se
    //: apaga solo al acabar, o con su Esc), no una copia que se desfase.
    const herramienta = estadoMandos.dibujando ? 'pared'
        : pp?.dibujarZona ? 'zona'
        : huecoEnMano || 'sel';
    const verAyuda = herramienta !== 'sel' || !yaEligio;

    const soltarTodo = () => {
        setHuecoEnMano(null);
        if (estadoMandos.dibujando) mandos.current?.dibujar(false);
        if (pp?.dibujarZona) pp.onZonaModo(false);
    };
    const ponerHerramienta = (id) => {
        soltarTodo();
        if (id === 'ventana' || id === 'puerta') setHuecoEnMano(id);
        else if (id === 'pared') mandos.current?.dibujar(true);
        else if (id === 'zona') pp?.onZonaModo(true);
    };

    //: Esc deja la ventana o la puerta: el plano no sabe que estaba en la mano.
    useEffect(() => {
        if (!huecoEnMano) return undefined;
        const tecla = (e) => { if (e.key === 'Escape') setHuecoEnMano(null); };
        window.addEventListener('keydown', tecla);
        return () => window.removeEventListener('keydown', tecla);
    }, [huecoEnMano]);

    //: Al cambiar de planta, una pared elegida de la otra deja de estarlo: un
    //: panel que habla de algo que no se ve.
    const elegirPlanta = (i) => {
        setVerTejado(false);
        const m = plano.sel ? plano.muros?.[plano.sel] : null;
        if (m && plantas[i] && m.planta !== plantas[i].id) plano.setSel(null);
        onPlanta(i);
    };

    //: «Más»: lo que la vista completa tiene en la barra de cada plano.
    const mas = pp ? [
        { id: 'cubierta', texto: 'Cubierta y lucernarios', activa: estadoMandos.tiras,
          onClick: () => mandos.current?.tiras(!estadoMandos.tiras) },
        pp.onRecorteModo && { id: 'recorte', texto: 'Delimitar la vivienda (adosado)', activa: !!pp.dibujarRecorte,
                              onClick: () => pp.onRecorteModo(!pp.dibujarRecorte) },
        equipos?.onEnMano && { id: 'equipos', texto: 'Marcar los equipos', activa: !!equipos.enMano,
                               onClick: () => equipos.onEnMano(equipos.enMano ? null : 'abrir') },
        { id: 'pizarra', texto: 'Pizarra: dibujar cómo es', activa: estadoMandos.pizarra,
          onClick: () => mandos.current?.pizarra(!estadoMandos.pizarra) },
        pp.onCroquisMovil && { id: 'movil', texto: 'Pintar desde el móvil', onClick: () => pp.onCroquisMovil() },
        onVentanas && { id: 'ventanas', texto: 'Cómo son las ventanas', onClick: onVentanas },
        onCroquisPdf && { id: 'croquis', texto: 'Croquis en PDF', onClick: () => onCroquisPdf() },
    ].filter(Boolean) : [];

    //: La ficha que flota sobre la pared elegida: su nombre y los dos huecos.
    const fichaSel = useCallback((m) => (
        <div className={`${FLOTANTE} flex items-center gap-1 whitespace-nowrap p-1 pl-3`}>
            <span className="max-w-[14rem] truncate text-[13px] font-semibold">{nombreRotulo(m)}</span>
            {plano.anadeHuecoA && !plano.esFuera(m) && (
                <>
                    <button type="button" onClick={() => plano.anadeHuecoA(m.id, 'ventana')}
                            className="ml-1 inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px]
                                       font-semibold text-white/80 hover:bg-white/[0.06] hover:text-brand">
                        <AppWindow size={14} aria-hidden="true" />+ Ventana
                    </button>
                    <button type="button" onClick={() => plano.anadeHuecoA(m.id, 'puerta')}
                            className="inline-flex h-8 items-center gap-1 rounded-md px-2 text-[13px]
                                       font-semibold text-white/80 hover:bg-white/[0.06] hover:text-brand">
                        <DoorOpen size={14} aria-hidden="true" />+ Puerta
                    </button>
                </>
            )}
        </div>
    ), [nombreRotulo, plano]);

    const seccion = SECCION_DE[activa] || null;
    const fallo = errorEnPalabras(error);

    return (
        <div className="env-sencilla flex h-full min-h-0 w-full">
            <style>{CSS_SENCILLA}</style>

            {/* La ENVOLVENTE no se desmonta al cambiar de sección: se esconde
                (el encuadre, el zoom y la pared elegida siguen ahí al volver). */}
            <div className={seccion ? 'hidden' : 'flex min-h-0 min-w-0 flex-1'}>
                <div className="flex min-h-0 min-w-0 flex-1 flex-col">
                    <div data-ayuda="plano" className="relative min-h-0 flex-1 overflow-hidden bg-bkg-base">
                        {tejado ? (
                            <div className="h-full overflow-auto p-4 pt-16">{equipos.cubierta}</div>
                        ) : es3d ? (
                            // El 3D de verdad (three.js), cargado solo al abrirlo:
                            // TODAS las plantas apiladas, la misma selección que el
                            // plano y los mandos de esta vista (`mandos3d`).
                            <Suspense fallback={
                                <div className="flex h-full items-center justify-center text-[13px] text-white/55">
                                    Preparando el 3D…
                                </div>}>
                                <Edificio3D plano={plano} capas={plantas} altura={alturaPlanta}
                                            onSeleccionar={elegir3d} zonas={zonas3d}
                                            georef={fondo?.georef || null} satelite={!!fondo?.satelite}
                                            separar={separar3d} cubierta={cubierta3d}
                                            resaltar={pp?.resaltar || null}
                                            mandosFuera onListo={alListo3d} />
                            </Suspense>
                        ) : pp ? (
                            <PlanoPlanta key={p.id || p.nombre} {...pp} alinear={false}
                                         sencilla mandos={mandos} onEstadoMandos={setEstadoMandos}
                                         huecoEnMano={huecoEnMano} verNombres={verNombres}
                                         nombreRotulo={nombreRotulo} sinPendientes fichaSel={fichaSel} />
                        ) : null}

                        {!es3d && !tejado && (
                            <Paleta activa={herramienta} onHerramienta={ponerHerramienta} mas={mas}
                                    conAyuda={verAyuda} />
                        )}
                        {es3d && (
                            <Mandos3D mandos={mandos3d} varias={plantas.length > 1}
                                      separar={separar3d} onSeparar={setSeparar3d}
                                      cubierta={cubierta3d} onCubierta={setCubierta3d} />
                        )}
                        <VistaYCapas modo={modo} onModo={(m) => { soltarTodo(); setVerTejado(false); onModo(m); }}
                                     fondo={fondo} verNombres={verNombres} onVerNombres={setVerNombres}
                                     entorno={entorno} onEntorno={onEntorno} />
                        {!es3d && (
                            <Plantas plantas={plantas} idx={plantaIdx} onPlanta={elegirPlanta}
                                     tejado={equipos?.cubierta
                                         ? { activo: verTejado, onClick: () => setVerTejado(true) } : null} />
                        )}
                        {!tejado && <Zoom mandos={es3d ? mandos3d : mandos} es3d={es3d} />}

                        {/* Los EQUIPOS: su tira, flotando bajo la paleta. */}
                        {equipos?.tira && !es3d && (
                            <div className="absolute left-3 right-3 top-[64px] z-20">{equipos.tira}</div>
                        )}
                        {/* Un fallo, en palabras de quien certifica (sin «motor»
                            ni «contenedor»: `errorEnPalabras`); el texto de
                            origen sigue en «Avisos». */}
                        {fallo && (
                            <div role="alert"
                                 className="absolute bottom-16 left-1/2 z-30 flex max-w-[70%] -translate-x-1/2 items-start
                                            gap-2.5 rounded-xl border border-amber-400/40 bg-bkg-surface px-3.5 py-2.5
                                            text-[13px] shadow-lg">
                                <TriangleAlert size={16} aria-hidden="true" className="mt-0.5 shrink-0 text-amber-400" />
                                <p className="leading-snug">
                                    {fallo.tipo !== 'otro' && <b className="font-semibold">{fallo.titulo}. </b>}
                                    <span className="text-white/70">{fallo.texto}</span>
                                </p>
                            </div>
                        )}
                    </div>
                    {/* El ASISTENTE: aquí es una barra fija (no hay botón
                        flotante ni ventana emergente); `asistente` son las
                        props de `useAsistenteEnvolvente`, o null sin plano. */}
                    <BarraAsistente asistente={asistente} onIrAPared={pared.onIrAPared} />
                </div>
                <PanelDerecho plano={plano} plantas={plantas} falta={falta}
                              onIrAPendiente={onIrAPendiente} onIrAPared={pared.onIrAPared} pared={pared} />
            </div>

            {/* Equipos, Mejoras y Datos: los MISMOS paneles de la vista completa
                (`PanelesFicha.jsx`), tal cual, con su scroll. */}
            {seccion && (
                <div className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-bkg-base">
                    <div className="mx-auto flex max-w-[1100px] flex-col gap-5 p-5">
                        {secciones[seccion]}
                    </div>
                </div>
            )}

            <Hoja titulo="Avisos" abierta={!!avisos} onCerrar={onCerrarAvisos} lado ancho={420}>
                {avisos}
            </Hoja>
            <Hoja titulo="Actualizar certificado" abierta={!!actualizar} onCerrar={onCerrarActualizar} ancho={760}>
                {notaActualizar}
                {actualizar}
            </Hoja>
            {modales}
            {/* La guía de la primera vez (y la del «?» de la barra de arriba). */}
            <AyudaInicial />
        </div>
    );
}
