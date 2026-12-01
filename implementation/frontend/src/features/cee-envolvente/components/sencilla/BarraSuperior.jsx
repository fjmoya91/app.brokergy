import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CircleAlert, CircleCheck, CircleDashed, CircleHelp, Ellipsis, ListChecks, PanelsTopLeft, Redo2,
         RefreshCw, Sparkles, TriangleAlert, Undo2 } from 'lucide-react';
import { AISLAR_PORTAL } from '../../../../components/aislarPortal';
import { ATAJOS_PARED } from '../../logic/atajosPared';
import { elegirVista } from '../../logic/vistaEnvolvente';
import { verAyudaOtraVez } from './AyudaInicial';
import { BotonSecciones } from './Carril';
import { CONTROL_ACTIVO, CONTROL_NEUTRO, CONTROL_PRINCIPAL, CSS_SENCILLA } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// La BARRA DE ARRIBA de la vista sencilla (56 px): de qué obra es, deshacer y
// rehacer, en qué estado está el certificado, «Avisos (N)» y UN botón principal,
// «Actualizar certificado». Lo de la derecha del todo (carpeta, tema, volver) lo
// pone la ventana, que es la que sabe quién mira.
//
// Lo que dice sale de la vista (`barra.sencilla`, que publica `EnvolventeView`
// por `onPestanas`, estable — regla 48.h): aquí no se calcula nada.
//
// Por ancho (solo CSS, `md` = 768 y `lg` = 1024, los cortes de `tamanoSencilla`):
//   escritorio · todo con su texto;
//   tableta    · «Actualizar», «Avisos» y «por comprobar» sin texto largo;
//   móvil      · las secciones (hoja), el título, deshacer, «Actualizar» en
//                icono y «⋯», que recoge lo demás: rehacer, por comprobar,
//                avisos, la guía, la vista avanzada y lo de la ventana
//                (carpeta, tema, volver).
// ─────────────────────────────────────────────────────────────────────────────

//: El estado del certificado en palabras, del SELLO del `.cex` (regla 139).
//: Tres textos cortos, que caben siempre. «Al día» es un estado tranquilo
//: (verde suave, sin negrita); «sin aplicar», el color de marca, que es el de
//: «Actualizar certificado»; «sin certificado», neutro.
const ESTADO_CERT = {
    aldia: { texto: 'Certificado al día', Icono: CircleCheck,
             tono: 'rounded-full bg-emerald-500/10 px-2.5 py-1 font-medium text-emerald-400',
             ayuda: 'El certificado tiene todo lo que hay en pantalla.' },
    cambios: { texto: 'Cambios sin aplicar', Icono: CircleAlert, tono: 'font-semibold text-brand',
               ayuda: 'Lo que has cambiado aquí aún no está en el certificado: pulsa «Actualizar certificado».' },
    sin: { texto: 'Sin certificado todavía', Icono: CircleDashed, tono: 'font-medium text-white/55',
           ayuda: 'Todavía no se ha escrito el certificado de esta obra: pulsa «Actualizar certificado».' },
};

//: Los atajos de `atajosPared.js`, dichos en limpio para la ayuda del «?». Si
//: alguien añade uno allí y no aquí, sale con su texto de allí.
const ATAJO_EN_LIMPIO = {
    Intro: 'Dar la pared por buena y pasar a la siguiente',
    '→ · ←': 'Ir a la pared siguiente o a la anterior',
    'V · P': 'Añadir una ventana o una puerta a la pared elegida',
    Supr: 'Quitar el último hueco de la pared',
    A: 'Abrir el asistente',
};
const ATAJOS = [
    ...ATAJOS_PARED.map(([tecla, texto]) => [tecla.replace(' · ', ' / '), ATAJO_EN_LIMPIO[tecla]
        || texto.charAt(0).toUpperCase() + texto.slice(1)]),
    ['Ctrl + Z', 'Deshacer el último cambio'],
    ['Ctrl + Y', 'Rehacer'],
    ['Esc', 'Soltar la herramienta o cerrar lo abierto'],
];

/**
 * Un desplegable de la barra («?» y «⋯»): portaleado a `body` (29.b), aislado
 * (183), bajo su botón y alineado a su derecha. Se cierra con Esc (y el foco
 * vuelve al botón) o pulsando fuera.
 */
function Desplegable({ ancla, abierto, onCerrar, etiqueta, rol = 'dialog', ancho = 320, children }) {
    const caja = useRef(null);
    const [pos, setPos] = useState(null);
    useLayoutEffect(() => {
        if (!abierto || !ancla.current) return;
        const r = ancla.current.getBoundingClientRect();
        setPos({ top: r.bottom + 6, left: Math.max(8, Math.min(r.right - ancho, window.innerWidth - ancho - 8)) });
    }, [abierto, ancla, ancho]);
    useEffect(() => {
        if (!abierto) return undefined;
        const tecla = (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            onCerrar();
            ancla.current?.focus();
        };
        const fuera = (e) => {
            if (caja.current?.contains(e.target) || ancla.current?.contains(e.target)) return;
            onCerrar();
        };
        window.addEventListener('keydown', tecla, true);
        window.addEventListener('mousedown', fuera, true);
        //: El primero que SE VE (en el escritorio los del móvil están ocultos).
        [...(caja.current?.querySelectorAll('button:not(:disabled)') || [])]
            .find(b => b.offsetParent !== null)?.focus({ preventScroll: true });
        return () => {
            window.removeEventListener('keydown', tecla, true);
            window.removeEventListener('mousedown', fuera, true);
        };
    }, [abierto, onCerrar, ancla]);
    if (!abierto || !pos) return null;
    return createPortal(
        <div {...AISLAR_PORTAL}>
            <div ref={caja} role={rol} aria-label={etiqueta}
                 className="fixed z-[9010] rounded-xl border border-white/10 bg-bkg-surface p-2 text-white shadow-2xl"
                 style={{ ...pos, width: ancho }}>
                {children}
            </div>
        </div>,
        document.body,
    );
}

const OPCION = 'flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left text-[13px] font-semibold '
    + 'text-white/85 hover:bg-white/[0.06] hover:text-white disabled:opacity-40 '
    + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand';

/** «?»: la guía de tres pasos otra vez y los atajos de teclado. */
function BotonAyuda() {
    const boton = useRef(null);
    const [abierto, setAbierto] = useState(false);
    const cerrar = useCallback(() => setAbierto(false), []);
    return (
        <>
            <button type="button" ref={boton} onClick={() => setAbierto(a => !a)}
                    aria-label="Ayuda" aria-expanded={abierto} aria-haspopup="dialog"
                    title="Ayuda y atajos de teclado"
                    className={`${abierto ? CONTROL_ACTIVO : CONTROL_NEUTRO} shrink-0`}>
                <CircleHelp size={16} aria-hidden="true" />
            </button>
            <Desplegable ancla={boton} abierto={abierto} onCerrar={cerrar}
                         etiqueta="Ayuda" ancho={360}>
                <button type="button" className={OPCION}
                        onClick={() => { setAbierto(false); verAyudaOtraVez(); }}>
                    <Sparkles size={16} aria-hidden="true" className="text-brand" />
                    Ver otra vez la guía de tres pasos
                </button>
                <p className="mt-2 border-t border-white/[0.07] px-2.5 pt-3 text-[12px] font-semibold text-white/55">
                    Atajos de teclado
                </p>
                <dl className="px-2.5 pb-1 pt-1.5">
                    {ATAJOS.map(([tecla, texto]) => (
                        <div key={tecla} className="flex items-baseline gap-3 py-1">
                            <dt className="w-[5.5rem] shrink-0">
                                <kbd className="rounded-md border border-white/15 bg-white/[0.05] px-1.5 py-0.5
                                                font-sans text-[12px] font-semibold text-white/80">{tecla}</kbd>
                            </dt>
                            <dd className="text-[13px] leading-snug text-white/70">{texto}</dd>
                        </div>
                    ))}
                </dl>
                <p className="px-2.5 pb-1 text-[12px] text-white/45">
                    Funcionan con el plano a la vista y fuera de los campos de texto.
                </p>
            </Desplegable>
        </>
    );
}

/**
 * «⋯»: la vía de escape a la vista avanzada (la completa de siempre). En el
 * MÓVIL recoge además lo que no cabe en la barra (`md:hidden`): rehacer, por
 * comprobar, avisos, la guía y lo de la ventana (`extra`).
 */
function MenuMas({ textoAvanzada, deshacer: d = null, s = null, extra = null }) {
    const boton = useRef(null);
    const [abierto, setAbierto] = useState(false);
    const cerrar = useCallback(() => setAbierto(false), []);
    const haz = (f) => () => { setAbierto(false); f?.(); };
    const movil = `${OPCION} ctl md:hidden`;
    return (
        <>
            <button type="button" ref={boton} onClick={() => setAbierto(a => !a)}
                    aria-label="Más opciones" aria-expanded={abierto} aria-haspopup="menu"
                    title="Más opciones"
                    className={`${abierto ? CONTROL_ACTIVO : CONTROL_NEUTRO} relative shrink-0`}>
                <Ellipsis size={16} aria-hidden="true" />
                {s?.nAvisos > 0 && (
                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-bkg-surface
                                     bg-amber-400 md:hidden" aria-hidden="true" />
                )}
            </button>
            <Desplegable ancla={boton} abierto={abierto} onCerrar={cerrar}
                         etiqueta="Más opciones" rol="menu" ancho={300}>
                {d && (
                    <button type="button" role="menuitem" className={movil} disabled={!d.puedeRehacer}
                            onClick={haz(d.rehacer)}>
                        <Redo2 size={16} aria-hidden="true" className="text-white/60" />
                        <span className="min-w-0 truncate">{d.queRehace ? `Rehacer: ${d.queRehace}` : 'Rehacer'}</span>
                    </button>
                )}
                {s?.nComprobar > 0 && s.onComprobar && (
                    <button type="button" role="menuitem" className={movil} onClick={haz(s.onComprobar)}>
                        <ListChecks size={16} aria-hidden="true" className="text-amber-300" />
                        {s.nComprobar} por comprobar
                    </button>
                )}
                {s && (
                    <button type="button" role="menuitem" className={movil} onClick={haz(s.onAvisos)}>
                        <TriangleAlert size={16} aria-hidden="true"
                                       className={s.nAvisos ? 'text-amber-400' : 'text-white/40'} />
                        Avisos{s.nAvisos ? ` (${s.nAvisos})` : ''}
                    </button>
                )}
                {s && (
                    <button type="button" role="menuitem" className={movil} onClick={haz(verAyudaOtraVez)}>
                        <Sparkles size={16} aria-hidden="true" className="text-brand" />
                        Ver otra vez la guía de tres pasos
                    </button>
                )}
                <button type="button" role="menuitem" className={OPCION}
                        onClick={() => { setAbierto(false); elegirVista('completa'); }}>
                    <PanelsTopLeft size={16} aria-hidden="true" className="text-white/60" />
                    <span>
                        {textoAvanzada}
                        <span className="block text-[12px] font-normal text-white/50">
                            Todas las herramientas, como antes. Se vuelve con «Vista sencilla».
                        </span>
                    </span>
                </button>
                {/* Lo de la ventana (carpeta, tema, volver), con su texto. Con
                    nada dentro (a un certificador no le toca ninguno) no se pinta. */}
                {extra && (
                    <div className="mt-1 flex flex-wrap gap-2 border-t border-white/[0.07] px-1 pt-2 empty:hidden md:hidden
                                    [&_.texto-menu]:!inline">
                        {extra}
                    </div>
                )}
            </Desplegable>
        </>
    );
}

export function BarraSuperior({ titulo, subtitulo, aviso, barra, textoAvanzada = 'Vista avanzada', children }) {
    const d = barra?.deshacer || null;
    //: Sin plano todavía (midiendo, «Preparar el plano») no hay certificado
    //: que actualizar ni avisos que ver.
    const s = barra?.sencilla?.conPlano === false ? null : (barra?.sencilla || null);
    const estado = s ? ESTADO_CERT[s.estadoCert] || ESTADO_CERT.sin : null;
    return (
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-white/[0.07] bg-bkg-deep px-2
                           md:px-3 lg:gap-3">
            {/* Los 44 px del móvil (`.ctl`) valen ya desde aquí, también sin plano. */}
            <style>{CSS_SENCILLA}</style>
            <BotonSecciones barra={barra} />
            <img src="/logo-ce3x.svg" alt="" className="hidden h-8 w-8 shrink-0 md:block" />
            <div className="min-w-0 flex-1">
                <h1 className="truncate text-[15px] font-bold leading-tight" title={titulo}>{titulo}</h1>
                <p className="truncate text-[12px] leading-tight text-white/45" title={subtitulo}>{subtitulo}</p>
            </div>

            {aviso && (
                <span className="hidden max-w-[22rem] truncate text-[12px] text-emerald-300 xl:inline"
                      title={aviso}>{aviso}</span>
            )}

            {d && (
                <div className="flex shrink-0 items-center gap-1">
                    <button type="button" onClick={d.deshacer} disabled={!d.puedeDeshacer}
                            aria-label="Deshacer"
                            title={d.queDeshace ? `Deshacer: ${d.queDeshace} (Ctrl+Z)` : 'Deshacer (Ctrl+Z)'}
                            className={CONTROL_NEUTRO}>
                        <Undo2 size={16} aria-hidden="true" />
                    </button>
                    <button type="button" onClick={d.rehacer} disabled={!d.puedeRehacer}
                            aria-label="Rehacer"
                            title={d.queRehace ? `Rehacer: ${d.queRehace} (Ctrl+Y)` : 'Rehacer (Ctrl+Y)'}
                            className={`${CONTROL_NEUTRO} hidden md:inline-flex`}>
                        <Redo2 size={16} aria-hidden="true" />
                    </button>
                </div>
            )}

            {s && (
                <>
                    <span role="status"
                          className={`hidden shrink-0 items-center gap-1.5 text-[13px] lg:inline-flex ${estado.tono}`}
                          title={`${estado.ayuda} ${s.estadoGuardado === 'error' ? 'No se ha podido guardar el último cambio.'
                              : s.estadoGuardado === 'guardando' ? 'Guardando…' : 'Todo lo de la pantalla está guardado.'}`}>
                        <estado.Icono size={16} aria-hidden="true" />
                        <span>{estado.texto}</span>
                        {s.estadoGuardado === 'error' && <span className="text-red-300">· sin guardar</span>}
                    </span>
                    {s.nComprobar > 0 && s.onComprobar && (
                        <button type="button" onClick={s.onComprobar}
                                aria-label={`${s.nComprobar} por comprobar`}
                                title="Medidas estimadas y lo que impide escribir el certificado: llevarme a la primera"
                                className={`${CONTROL_NEUTRO} hidden shrink-0 border-amber-400/50 text-amber-300 md:inline-flex`}>
                            <ListChecks size={16} aria-hidden="true" />
                            {s.nComprobar}<span className="hidden lg:inline">por comprobar</span>
                        </button>
                    )}
                    <button type="button" onClick={s.onAvisos} aria-expanded={!!s.avisosAbiertos}
                            aria-label={`Avisos${s.nAvisos ? ` (${s.nAvisos})` : ''}`}
                            title={s.nAvisos ? 'Ver los avisos de esta obra' : 'No hay avisos'}
                            className={`${s.avisosAbiertos ? CONTROL_ACTIVO : CONTROL_NEUTRO} hidden shrink-0 md:inline-flex`}>
                        <TriangleAlert size={16} aria-hidden="true"
                                       className={s.nAvisos ? 'text-amber-400' : 'text-white/40'} />
                        <span className="hidden lg:inline">Avisos</span>{s.nAvisos ? <span>({s.nAvisos})</span> : null}
                    </button>
                    <button type="button" onClick={s.onActualizar} disabled={s.generando}
                            data-ayuda="actualizar" aria-label={s.generando ? 'Actualizando el certificado' : 'Actualizar certificado'}
                            title="Volver a escribir el certificado con lo que hay en pantalla"
                            className={`${CONTROL_PRINCIPAL} shrink-0 max-md:px-0`}>
                        <RefreshCw size={16} aria-hidden="true" className={s.generando ? 'animate-spin' : ''} />
                        {s.generando ? <span className="hidden md:inline">Actualizando…</span> : (<>
                            <span className="hidden md:inline lg:hidden">Actualizar</span>
                            <span className="hidden lg:inline">Actualizar certificado</span>
                        </>)}
                    </button>
                </>
            )}

            {s && <span className="hidden md:contents"><BotonAyuda /></span>}
            <MenuMas textoAvanzada={textoAvanzada} deshacer={d} s={s} extra={children} />
            {children && <span className="hidden items-center gap-2 md:flex lg:gap-3">{children}</span>}
        </header>
    );
}
