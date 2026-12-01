import { useEffect, useMemo, useRef, useState } from 'react';
import { AppWindow, Box, Check, Compass, DoorOpen, Ellipsis, ExternalLink, Eye, EyeOff, Layers,
         Map as IconoMapa, Minus, MousePointer2, PenLine, Plus, RotateCcw, RotateCw, Scan, Square,
         SquareDashed, StretchVertical } from 'lucide-react';
import { enlacesMapas, lienzoALatLon } from '../../logic/ortofoto';
import { nombreHumanoPlanta } from '../../logic/nombresHumanos';
import { CONTROL_ACTIVO, CONTROL_NEUTRO, FLOTANTE } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// Los MANDOS que flotan sobre el lienzo de la vista sencilla, uno por esquina:
//   arriba a la izquierda · la PALETA (qué se hace al pulsar el plano)
//   abajo a la izquierda  · las PLANTAS (una a la vez)
//   arriba a la derecha   · Plano | 3D y las CAPAS (fondo, nombres, entorno, Google)
//   abajo a la derecha    · zoom, encuadrar y la brújula
// Ninguno decide nada: llaman a las MISMAS funciones del plano y de la vista que
// los botones de la vista completa (ver `views/EnvolventeSencilla.jsx`).
//
// En el MÓVIL (< 768 px) la paleta deja de flotar: es una BARRA bajo el plano
// (`abajo`), solo iconos, y su pista va arriba (`PistaHerramienta`); el zoom se
// apila en vertical y las plantas se desplazan de lado si no caben. Con el
// dedo, el plano se mueve arrastrando y se amplía pellizcando (`PlanoPlanta`).
// ─────────────────────────────────────────────────────────────────────────────

//: Las herramientas y lo que hace cada una, en una línea.
export const HERRAMIENTAS = [
    { id: 'sel', texto: 'Seleccionar', Icono: MousePointer2,
      ayuda: 'Pulsa una pared para ver sus datos y cambiarlos.' },
    { id: 'ventana', texto: 'Ventana', Icono: AppWindow,
      ayuda: 'Haz clic en una pared para ponerle una ventana. Esc para terminar.' },
    { id: 'puerta', texto: 'Puerta', Icono: DoorOpen,
      ayuda: 'Haz clic en una pared para ponerle una puerta. Esc para terminar.' },
    { id: 'pared', texto: 'Pared', Icono: PenLine,
      ayuda: 'Pulsa dónde empieza y dónde acaba la pared nueva. Esc para terminar.' },
    { id: 'zona', texto: 'Zona', Icono: SquareDashed,
      ayuda: 'Marca lo que no es vivienda (garaje, porche…) pulsando sus esquinas.' },
];

/** Una ventanita que se abre bajo su botón y se cierra al pulsar fuera o con Esc. */
function useDesplegable() {
    const [abierto, setAbierto] = useState(false);
    const caja = useRef(null);
    useEffect(() => {
        if (!abierto) return undefined;
        const fuera = (e) => { if (caja.current && !caja.current.contains(e.target)) setAbierto(false); };
        const tecla = (e) => { if (e.key === 'Escape') { setAbierto(false); e.stopPropagation(); } };
        document.addEventListener('pointerdown', fuera, true);
        window.addEventListener('keydown', tecla, true);
        return () => {
            document.removeEventListener('pointerdown', fuera, true);
            window.removeEventListener('keydown', tecla, true);
        };
    }, [abierto]);
    return { abierto, setAbierto, caja };
}

function Opcion({ onClick, activa = false, children, disabled = false, title }) {
    return (
        <button type="button" onClick={onClick} disabled={disabled} title={title}
                className="ctl flex h-9 w-full items-center gap-2 rounded-md px-2.5 text-left text-[13px] text-white/80
                           hover:bg-white/[0.06] hover:text-white disabled:opacity-40
                           focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
            <span className="flex w-4 shrink-0 justify-center text-brand">
                {activa && <Check size={14} aria-hidden="true" />}
            </span>
            <span className="min-w-0 flex-1 truncate">{children}</span>
        </button>
    );
}

function Titulo({ children }) {
    return <p className="px-2.5 pb-1 pt-2 text-[12px] font-semibold text-white/45">{children}</p>;
}

//: La pista de una herramienta, dicha también para el dedo en el móvil.
const ayudaDe = (id, tactil) => {
    const h = HERRAMIENTAS.find(x => x.id === id);
    if (!h) return null;
    return tactil ? h.ayuda.replace('Haz clic en', 'Toca').replace(/ Esc para terminar\.$/, '') : h.ayuda;
};

/**
 * La PISTA de la herramienta puesta, flotando arriba a la izquierda. En el
 * escritorio va dentro de la paleta; en el MÓVIL, sola (la paleta está abajo),
 * sin pisar «Plano | 3D» de la derecha.
 */
export function PistaHerramienta({ activa, conAyuda = true, ayudaExtra = null }) {
    const ayuda = ayudaExtra || (conAyuda ? ayudaDe(activa, true) : null);
    if (!ayuda) return null;
    return (
        <p className={`${FLOTANTE} pointer-events-none absolute left-3 top-3 z-30 max-w-[calc(100%-180px)] px-3 py-1.5
                       text-[13px] leading-snug text-white/75`}>
            {ayuda}
        </p>
    );
}

/**
 * La PALETA. `activa` es la herramienta puesta; `mas` son las acciones del menú
 * «Más» (`{ id, texto, onClick, activa }`), y las que no se pueden hacer aquí no
 * vienen. `extra` son botones de la vista que van al final, tras una raya (el
 * «Resumen» del edificio en tableta y móvil: `{ id, texto, Icono, activa, onClick }`).
 * `abajo` (MÓVIL): una barra a todo el ancho bajo el plano, sin la pista.
 */
export function Paleta({ activa, onHerramienta, mas = [], ayudaExtra = null, conAyuda = true,
                         extra = [], abajo = false }) {
    const d = useDesplegable();
    const ayuda = abajo ? null : ayudaExtra || (conAyuda ? ayudaDe(activa, false) : null);
    const neutro = `${CONTROL_NEUTRO} border-transparent bg-transparent`;
    const botones = (<>
        {HERRAMIENTAS.map(h => (
            <button key={h.id} type="button" onClick={() => onHerramienta(h.id)}
                    aria-pressed={activa === h.id} title={h.ayuda} aria-label={h.texto}
                    className={activa === h.id ? CONTROL_ACTIVO : neutro}>
                <h.Icono size={abajo ? 18 : 16} aria-hidden="true" />
                {!abajo && <span className="hidden xl:inline">{h.texto}</span>}
            </button>
        ))}
        {!!mas.length && (
            <div ref={d.caja} className="relative">
                <button type="button" onClick={() => d.setAbierto(v => !v)} aria-expanded={d.abierto}
                        aria-label="Más herramientas" title="Más herramientas"
                        className={mas.some(m => m.activa) ? CONTROL_ACTIVO : neutro}>
                    <Ellipsis size={abajo ? 18 : 16} aria-hidden="true" />
                    {!abajo && <span className="hidden xl:inline">Más</span>}
                </button>
                {d.abierto && (
                    <div className={`${FLOTANTE} absolute z-40 w-64 max-w-[calc(100vw-24px)] p-1
                                     ${abajo ? 'bottom-full right-0 mb-2' : 'left-0 top-full mt-2'}`}>
                        {mas.map(m => (
                            <Opcion key={m.id} activa={m.activa} title={m.ayuda}
                                    onClick={() => { d.setAbierto(false); m.onClick(); }}>
                                {m.texto}
                            </Opcion>
                        ))}
                    </div>
                )}
            </div>
        )}
        {!!extra.length && <span className="mx-0.5 h-6 w-px shrink-0 bg-white/10" aria-hidden="true" />}
        {extra.map(x => (
            <button key={x.id} type="button" onClick={x.onClick} aria-pressed={!!x.activa}
                    aria-label={x.texto} title={x.texto}
                    className={`${x.activa ? CONTROL_ACTIVO : neutro} relative`}>
                <x.Icono size={abajo ? 18 : 16} aria-hidden="true" />
                {x.punto && (
                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-bkg-surface bg-amber-400"
                          aria-hidden="true" />
                )}
            </button>
        ))}
    </>);
    if (abajo) {
        return (
            <div role="toolbar" aria-label="Herramientas"
                 className="relative z-30 flex shrink-0 items-center justify-between gap-0.5 border-t border-white/[0.07]
                            bg-bkg-surface px-1.5 py-1">
                {botones}
            </div>
        );
    }
    return (
        <div className="pointer-events-none absolute left-3 top-3 z-30 flex max-w-[calc(100%-24px)] flex-col items-start gap-2">
            <div className={`${FLOTANTE} pointer-events-auto flex items-center gap-1 p-1`} role="toolbar"
                 aria-label="Herramientas">
                {botones}
            </div>
            {ayuda && (
                <p className={`${FLOTANTE} pointer-events-auto px-3 py-1.5 text-[13px] text-white/75`}>{ayuda}</p>
            )}
        </div>
    );
}

/**
 * Los mandos del 3D, donde en el plano va la paleta: girar, mirar desde arriba,
 * quitar la cubierta y separar las plantas. `mandos` es lo que publica el visor
 * (`onListo`), traducido por la vista; `separar` y `cubierta` los guarda ella.
 */
export function Mandos3D({ mandos, varias, separar, onSeparar, cubierta, onCubierta }) {
    const llama = (f, ...a) => mandos.current?.[f]?.(...a);
    const icono = `${CONTROL_NEUTRO} border-transparent bg-transparent`;
    return (
        <div className="pointer-events-none absolute left-3 top-3 z-30 flex max-w-[calc(100%-24px)] flex-col items-start gap-2">
            <div className={`${FLOTANTE} pointer-events-auto flex items-center gap-1 p-1`} role="toolbar"
                 aria-label="Mandos del 3D">
                <button type="button" onClick={() => llama('girar', -45)} className={icono}
                        title="Girar 45° a la izquierda" aria-label="Girar a la izquierda">
                    <RotateCcw size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => llama('girar', 45)} className={icono}
                        title="Girar 45° a la derecha" aria-label="Girar a la derecha">
                    <RotateCw size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => llama('planta')} className={icono}
                        title="Verlo desde arriba, con el norte arriba" aria-label="Desde arriba">
                    <Square size={16} aria-hidden="true" />
                    <span className="hidden xl:inline">Desde arriba</span>
                </button>
                <span className="mx-0.5 h-6 w-px bg-white/10" aria-hidden="true" />
                {/* Por debajo de 1024 px, solo el icono (el texto, en su nombre). */}
                <button type="button" onClick={() => onCubierta(!cubierta)} aria-pressed={!cubierta}
                        aria-label={cubierta ? 'Quitar cubierta' : 'Poner cubierta'}
                        title={cubierta ? 'Quitar la cubierta para ver dentro' : 'Volver a poner la cubierta'}
                        className={!cubierta ? CONTROL_ACTIVO : icono}>
                    {cubierta ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
                    <span className="hidden lg:inline">{cubierta ? 'Quitar cubierta' : 'Poner cubierta'}</span>
                </button>
                {varias && (
                    <button type="button" onClick={() => onSeparar(!separar)} aria-pressed={separar}
                            aria-label={separar ? 'Juntar plantas' : 'Separar plantas'}
                            title={separar ? 'Volver a apilar las plantas' : 'Separar las plantas para ver cada una'}
                            className={separar ? CONTROL_ACTIVO : icono}>
                        <StretchVertical size={16} aria-hidden="true" />
                        <span className="hidden lg:inline">{separar ? 'Juntar plantas' : 'Separar plantas'}</span>
                    </button>
                )}
            </div>
            {/* Habla del ratón: en el móvil sobra (y taparía el edificio). */}
            <p className={`${FLOTANTE} pointer-events-auto hidden px-3 py-1.5 text-[13px] text-white/75 md:block`}>
                Arrastra para girar · botón derecho para mover · pulsa una pared para ver sus datos
            </p>
        </div>
    );
}

/** Las PLANTAS, una a la vez, abajo a la izquierda. */
export function Plantas({ plantas, idx, onPlanta, tejado = null }) {
    if (plantas.length < 2 && !tejado) return null;
    // Si no caben (móvil con tres plantas y el tejado), se desplazan de lado
    // sin pisar el zoom de la derecha.
    return (
        <div className={`${FLOTANTE} absolute bottom-3 left-3 z-30 flex max-w-[calc(100%-84px)] items-center gap-1
                         overflow-x-auto p-1 md:max-w-[calc(100%-200px)]`}
             role="group" aria-label="Planta">
            {plantas.map((p, i) => (
                <button key={p.id || p.nombre} type="button" onClick={() => onPlanta(i)}
                        aria-pressed={i === idx && !tejado?.activo}
                        className={`${i === idx && !tejado?.activo ? CONTROL_ACTIVO
                            : `${CONTROL_NEUTRO} border-transparent bg-transparent`} shrink-0 whitespace-nowrap`}>
                    {nombreHumanoPlanta(p)}
                </button>
            ))}
            {tejado && (
                <button type="button" onClick={tejado.onClick} aria-pressed={!!tejado.activo}
                        className={`${tejado.activo ? CONTROL_ACTIVO
                            : `${CONTROL_NEUTRO} border-transparent bg-transparent`} shrink-0`}>
                    Tejado
                </button>
            )}
        </div>
    );
}

/**
 * Plano | 3D y las CAPAS, arriba a la derecha. `fondo` trae lo de la vista
 * (Catastro, Satélite) con sus funciones, `verNombres`/`entorno` sus
 * interruptores.
 */
export function VistaYCapas({ modo, onModo, fondo, verNombres, onVerNombres, entorno, onEntorno }) {
    const d = useDesplegable();
    const enlaces = useMemo(() => {
        if (!fondo?.georef || !(fondo.lienzo?.ancho > 0)) return [];
        return enlacesMapas(lienzoALatLon(fondo.georef, fondo.lienzo.ancho / 2, fondo.lienzo.alto / 2));
    }, [fondo?.georef, fondo?.lienzo]);
    const es3d = modo === '3d';
    const cual = fondo?.satelite ? 'satelite' : fondo?.catastro ? 'catastro' : 'ninguno';
    return (
        <div className="absolute right-3 top-3 z-30 flex items-start gap-2">
            <div className={`${FLOTANTE} flex items-center gap-1 p-1`} role="group" aria-label="Vista">
                <button type="button" onClick={() => onModo('2d')} aria-pressed={!es3d} aria-label="Plano"
                        className={!es3d ? CONTROL_ACTIVO : `${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                    <IconoMapa size={16} aria-hidden="true" /><span className="hidden md:inline">Plano</span>
                </button>
                <button type="button" onClick={() => onModo('3d')} aria-pressed={es3d}
                        className={es3d ? CONTROL_ACTIVO : `${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                    <Box size={16} aria-hidden="true" />3D
                </button>
            </div>
            <div ref={d.caja} className="relative">
                <button type="button" onClick={() => d.setAbierto(v => !v)} aria-expanded={d.abierto}
                        aria-label="Capas" title="Capas: fondo, nombres, entorno"
                        className={`${d.abierto ? CONTROL_ACTIVO : CONTROL_NEUTRO} shadow-lg`}>
                    <Layers size={16} aria-hidden="true" />
                </button>
                {d.abierto && (
                    <div className={`${FLOTANTE} absolute right-0 top-full z-40 mt-2 w-60 p-1`}>
                        <Titulo>Fondo</Titulo>
                        {!es3d && fondo?.onCatastro && (
                            <Opcion activa={cual === 'catastro'} onClick={() => fondo.onCatastro(true)}>
                                {fondo.trayendo ? 'Catastro (trayendo…)' : 'Catastro'}
                            </Opcion>
                        )}
                        {fondo?.georef && fondo?.onSatelite && (
                            <Opcion activa={cual === 'satelite'} onClick={() => fondo.onSatelite(true)}>
                                Satélite
                            </Opcion>
                        )}
                        <Opcion activa={cual === 'ninguno'}
                                onClick={() => (fondo?.satelite ? fondo.onSatelite(false) : fondo?.onCatastro?.(false))}>
                            Ninguno
                        </Opcion>
                        {fondo?.fallo && !fondo.trayendo && (
                            <p className="px-2.5 py-1 text-[12px] text-amber-300">{String(fondo.fallo)}</p>
                        )}
                        <div className="my-1 border-t border-white/[0.07]" />
                        {!es3d && (
                            <Opcion activa={verNombres} onClick={() => onVerNombres(!verNombres)}>
                                Ver todos los nombres
                            </Opcion>
                        )}
                        {!es3d && onEntorno && (
                            <Opcion activa={!!entorno} onClick={() => onEntorno(!entorno)}>
                                Ver las casas de alrededor
                            </Opcion>
                        )}
                        {!!enlaces.length && (
                            <>
                                <div className="my-1 border-t border-white/[0.07]" />
                                <Titulo>Ver en Google</Titulo>
                                {enlaces.map(e => (
                                    <a key={e.id} href={e.href} target="_blank" rel="noreferrer" title={e.detalle}
                                       className="flex h-9 items-center gap-2 rounded-md px-2.5 text-[13px] text-white/80
                                                  hover:bg-white/[0.06] hover:text-white">
                                        <ExternalLink size={14} aria-hidden="true" className="ml-0.5 w-4 shrink-0 text-white/45" />
                                        {e.etiqueta}
                                    </a>
                                ))}
                            </>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}

/**
 * Zoom, encuadrar y la brújula, abajo a la derecha. En 2D el norte va arriba.
 * En el MÓVIL el grupo va en VERTICAL (en horizontal pisaba las plantas).
 */
export function Zoom({ mandos, es3d }) {
    const llama = (f) => mandos.current?.[f[0]]?.(...f.slice(1));
    return (
        <div className="absolute bottom-3 right-3 z-30 flex flex-col items-end gap-2">
            {!es3d && (
                <span className={`${FLOTANTE} inline-flex h-9 w-9 flex-col items-center justify-center text-white/70
                                  max-md:h-11 max-md:w-11`}
                      title="El norte, arriba" aria-label="Norte arriba">
                    <Compass size={16} aria-hidden="true" className="-rotate-45" />
                    <span className="text-[12px] font-bold leading-none">N</span>
                </span>
            )}
            <div className={`${FLOTANTE} flex flex-col-reverse items-center gap-1 p-1 md:flex-row`} role="group" aria-label="Zoom">
                <button type="button" onClick={() => llama(['zoom', 1.25])} aria-label="Alejar" title="Alejar"
                        className={`${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                    <Minus size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => llama(['zoom', 0.8])} aria-label="Acercar" title="Acercar"
                        className={`${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                    <Plus size={16} aria-hidden="true" />
                </button>
                <button type="button" onClick={() => llama(['encuadrar'])} aria-label="Encuadrar"
                        title="Ver el edificio entero"
                        className={`${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                    <Scan size={16} aria-hidden="true" />
                </button>
            </div>
        </div>
    );
}
