import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Mic, MousePointerClick, RefreshCw, X } from 'lucide-react';
import { AISLAR_PORTAL } from '../../../../components/aislarPortal';
import { CONTROL_NEUTRO, CONTROL_PRINCIPAL } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// La AYUDA DE LA PRIMERA VEZ de la vista sencilla (2026-11-30).
//
// REGLA — tres pasos como mucho, una frase cada uno, señalando lo suyo: la pared
// (el plano), el asistente (la barra de abajo) y «Actualizar certificado». Sale
// SOLA la primera vez que se abre la vista sencilla en ese navegador y no vuelve
// (`localStorage`); se vuelve a ver desde el «?» de la barra de arriba
// (`verAyudaOtraVez`).
//
// No estorba: sin velo (el plano se sigue viendo y se puede usar), una tarjeta
// de 320 px junto a lo que señala y un marco alrededor. Portaleada a `body`
// (29.b) y con sus eventos aislados (183: un portal no corta los de React, que
// llegarían al plano). Teclado: el foco va a «Siguiente», Esc la cierra.
// Lo que se señala se encuentra por `data-ayuda` («plano», «asistente»,
// «actualizar»).
// ─────────────────────────────────────────────────────────────────────────────

export const CLAVE_AYUDA = 'envolvente.ayuda-sencilla.vista';
export const EVENTO_AYUDA = 'envolvente:ver-ayuda';

/** Abre la guía otra vez (el «?» de la barra de arriba). */
export function verAyudaOtraVez() {
    window.dispatchEvent(new CustomEvent(EVENTO_AYUDA));
}

const PASOS = [
    { donde: 'plano', Icono: MousePointerClick, texto: 'Pulsa una pared para ver y cambiar sus ventanas.' },
    { donde: 'asistente', Icono: Mic, texto: 'O díselo al asistente, escribiendo o hablando.' },
    { donde: 'actualizar', Icono: RefreshCw, texto: 'Cuando esté bien, pulsa «Actualizar certificado».' },
];

const ANCHO = 320;
const MARGEN = 12;

function yaVista() {
    try { return localStorage.getItem(CLAVE_AYUDA) === '1'; } catch { return true; }
}
function marcarVista() {
    try { localStorage.setItem(CLAVE_AYUDA, '1'); } catch { /* modo privado */ }
}

//: La barra del asistente lleva su `data-ayuda`: en tableta y móvil, entre el
//: plano y ella van la hoja de la pared y la paleta, así que ya no es la
//: hermana siguiente del plano (se mira por si acaso, como antes).
function objetivo(donde) {
    const el = document.querySelector(`[data-ayuda="${donde}"]`);
    if (el || donde !== 'asistente') return el;
    return document.querySelector('[data-ayuda="plano"]')?.nextElementSibling || null;
}

/** Dónde va la tarjeta y el marco para un paso, en px de la ventana. */
function colocar(donde) {
    const el = objetivo(donde);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    if (!el) return { marco: null, tarjeta: { left: (vw - ANCHO) / 2, top: vh / 3 } };
    const r = el.getBoundingClientRect();
    const acota = (x) => Math.max(MARGEN, Math.min(x, vw - ANCHO - MARGEN));
    if (donde === 'plano') {
        // Dentro del plano, al centro y por debajo de la paleta y de su pista
        // («Pulsa una pared…», hasta ~155 px), sin taparlas.
        return { marco: { left: r.left + 6, top: r.top + 6, width: r.width - 12, height: r.height - 12 },
                 tarjeta: { left: acota(r.left + r.width / 2 - ANCHO / 2), top: r.top + 170 } };
    }
    if (donde === 'asistente') {
        return { marco: { left: r.left + 2, top: r.top + 2, width: r.width - 4, height: r.height - 4 },
                 tarjeta: { left: acota(r.left + 16), bottom: vh - r.top + MARGEN } };
    }
    return { marco: { left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8 },
             tarjeta: { left: acota(r.right - ANCHO), top: r.bottom + MARGEN } };
}

export function AyudaInicial() {
    const [paso, setPaso] = useState(null);         // null = cerrada
    const [sitio, setSitio] = useState(null);
    const siguiente = useRef(null);

    //: La primera vez, sola, cuando el plano ya está pintado.
    useEffect(() => {
        if (yaVista()) return undefined;
        const t = setTimeout(() => setPaso(0), 700);
        return () => clearTimeout(t);
    }, []);
    useEffect(() => {
        const abrir = () => setPaso(0);
        window.addEventListener(EVENTO_AYUDA, abrir);
        return () => window.removeEventListener(EVENTO_AYUDA, abrir);
    }, []);

    const cerrar = useCallback(() => { marcarVista(); setPaso(null); }, []);

    //: Se recoloca al cambiar de paso y si cambia el tamaño de la ventana.
    useLayoutEffect(() => {
        if (paso == null) return undefined;
        const poner = () => setSitio(colocar(PASOS[paso].donde));
        poner();
        window.addEventListener('resize', poner);
        return () => window.removeEventListener('resize', poner);
    }, [paso]);

    useEffect(() => {
        if (paso == null) return undefined;
        siguiente.current?.focus({ preventScroll: true });
        const tecla = (e) => {
            if (e.key !== 'Escape') return;
            e.stopPropagation();
            cerrar();
        };
        window.addEventListener('keydown', tecla, true);
        return () => window.removeEventListener('keydown', tecla, true);
    }, [paso, cerrar]);

    if (paso == null || !sitio) return null;
    const p = PASOS[paso];
    const ultimo = paso === PASOS.length - 1;
    return createPortal(
        <div {...AISLAR_PORTAL}>
            {sitio.marco && (
                <div aria-hidden="true"
                     className="pointer-events-none fixed z-[8990] rounded-xl border-2 border-brand
                                shadow-[0_0_0_4px_rgb(0_0_0/0.08)] transition-all duration-200"
                     style={sitio.marco} />
            )}
            <section role="dialog" aria-modal="false" aria-labelledby="ayuda-sencilla-texto"
                     className="fixed z-[8995] rounded-xl border border-white/10 bg-bkg-surface p-4 text-white
                                shadow-2xl"
                     style={{ width: Math.min(ANCHO, window.innerWidth - 2 * MARGEN), ...sitio.tarjeta }}>
                <div className="flex items-start gap-3">
                    <span className="mt-0.5 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full
                                     bg-brand/15 text-brand">
                        <p.Icono size={16} aria-hidden="true" />
                    </span>
                    <div className="min-w-0 flex-1">
                        <p className="text-[12px] text-white/50">Paso {paso + 1} de {PASOS.length}</p>
                        <p id="ayuda-sencilla-texto" className="mt-0.5 text-[15px] font-semibold leading-snug">
                            {p.texto}
                        </p>
                    </div>
                    <button type="button" onClick={cerrar} aria-label="Cerrar la guía"
                            className="-mr-1 -mt-1 inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg
                                       text-white/50 hover:bg-white/[0.06] hover:text-white
                                       focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>
                <div className="mt-4 flex items-center gap-2">
                    <span className="flex flex-1 gap-1.5" aria-hidden="true">
                        {PASOS.map((_, i) => (
                            <span key={i} className={`h-1.5 w-1.5 rounded-full ${i === paso ? 'bg-brand' : 'bg-white/20'}`} />
                        ))}
                    </span>
                    {!ultimo && (
                        <button type="button" onClick={cerrar} className={`${CONTROL_NEUTRO} h-8`}>Saltar</button>
                    )}
                    <button type="button" ref={siguiente}
                            onClick={() => (ultimo ? cerrar() : setPaso(paso + 1))}
                            className={`${CONTROL_PRINCIPAL} h-8`}>
                        {ultimo ? 'Entendido' : 'Siguiente'}
                    </button>
                </div>
            </section>
        </div>,
        document.body,
    );
}

export default AyudaInicial;
