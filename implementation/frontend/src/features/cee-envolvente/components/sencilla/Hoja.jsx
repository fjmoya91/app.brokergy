import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { AISLAR_PORTAL } from '../../../../components/aislarPortal';
import { CSS_SENCILLA } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// Lo que se abre ENCIMA de la vista sencilla: «Avisos» (un panel a la derecha,
// bajo la barra de arriba) y «Actualizar certificado» (un diálogo centrado).
// En el MÓVIL, `abajo`: una hoja que sube desde el pie, a todo el ancho (las
// secciones, los avisos, el tipo de edificio). `pie` es una fila fija bajo el
// contenido (los botones de un diálogo: siempre a la vista aunque haya scroll).
//
// Va PORTALEADO a `body` (regla 29.b): dentro del marco, un `fixed` se anclaría
// a la caja con `backdrop-blur` más cercana. Y AÍSLA sus eventos (regla 183): un
// portal no corta los de React, que subirían hasta el plano y lo tomarían por un
// clic en el lienzo. Esc cierra, salvo que la tecla sea de un campo o de un
// popup que se haya abierto encima.
// ─────────────────────────────────────────────────────────────────────────────

export function Hoja({ titulo, abierta, onCerrar, lado = false, abajo = false, ancho = 560,
                       subtitulo = null, pie = null, children }) {
    const caja = useRef(null);
    useEffect(() => {
        if (!abierta) return undefined;
        const alPulsar = (e) => {
            if (e.key !== 'Escape') return;
            // Un popup abierto ENCIMA de la hoja (la pregunta antes de generar)
            // es el que cierra con su Esc.
            if (caja.current && !caja.current.contains(document.activeElement)
                && document.activeElement && document.activeElement !== document.body) return;
            onCerrar?.();
        };
        window.addEventListener('keydown', alPulsar);
        // El foco entra en la hoja: con el teclado, lo siguiente que se pulsa
        // es suyo y no del plano de detrás.
        caja.current?.focus({ preventScroll: true });
        return () => window.removeEventListener('keydown', alPulsar);
    }, [abierta, onCerrar]);

    if (!abierta) return null;
    return createPortal(
        <div className="env-sencilla" {...AISLAR_PORTAL}>
            <style>{CSS_SENCILLA}</style>
            <div className={`fixed inset-0 z-[9000] ${lado ? 'bg-black/25' : 'bg-black/55 backdrop-blur-sm'}`}
                 onMouseDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.dataset.fondo = '1'; }}
                 onClick={(e) => {
                     const empezo = e.currentTarget.dataset.fondo === '1';
                     delete e.currentTarget.dataset.fondo;
                     if (empezo && e.target === e.currentTarget) onCerrar?.();
                 }}>
                <section ref={caja} tabIndex={-1} role="dialog" aria-modal="true" aria-label={titulo}
                         style={abajo ? undefined : lado ? { width: ancho } : { width: `min(${ancho}px, calc(100vw - 32px))` }}
                         className={`flex flex-col overflow-hidden border border-white/10 bg-bkg-surface text-white
                                     shadow-2xl outline-none
                             ${abajo
                                 ? 'absolute inset-x-0 bottom-0 max-h-[85dvh] rounded-t-2xl border-b-0 pb-[env(safe-area-inset-bottom)]'
                                 : lado
                                 ? 'absolute bottom-3 right-3 top-[64px] max-w-[calc(100vw-24px)] rounded-xl'
                                 : 'absolute left-1/2 top-1/2 max-h-[calc(100dvh-32px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl'}`}>
                    <header className="flex min-h-14 shrink-0 items-center gap-3 border-b border-white/[0.07] px-4 py-2">
                        <div className="min-w-0 flex-1">
                            <h2 className="truncate text-[15px] font-bold">{titulo}</h2>
                            {subtitulo && <p className="truncate text-[12px] text-white/50">{subtitulo}</p>}
                        </div>
                        <button type="button" onClick={onCerrar} aria-label="Cerrar"
                                className="ctl inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-white/60
                                           hover:bg-white/[0.06] hover:text-white
                                           focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                            <X size={18} aria-hidden="true" />
                        </button>
                    </header>
                    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                        {children}
                    </div>
                    {pie && (
                        <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t
                                           border-white/[0.07] px-4 py-3">
                            {pie}
                        </footer>
                    )}
                </section>
            </div>
        </div>,
        document.body,
    );
}
