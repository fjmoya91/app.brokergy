import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { AISLAR_PORTAL } from '../../../../components/aislarPortal';
import { CSS_SENCILLA } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// Lo que se abre ENCIMA de la vista sencilla: «Avisos» (un panel a la derecha,
// bajo la barra de arriba) y «Actualizar certificado» (un diálogo centrado).
//
// Va PORTALEADO a `body` (regla 29.b): dentro del marco, un `fixed` se anclaría
// a la caja con `backdrop-blur` más cercana. Y AÍSLA sus eventos (regla 183): un
// portal no corta los de React, que subirían hasta el plano y lo tomarían por un
// clic en el lienzo. Esc cierra, salvo que la tecla sea de un campo o de un
// popup que se haya abierto encima.
// ─────────────────────────────────────────────────────────────────────────────

export function Hoja({ titulo, abierta, onCerrar, lado = false, ancho = 560, children }) {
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
                         style={lado ? { width: ancho } : { width: `min(${ancho}px, calc(100vw - 32px))` }}
                         className={`flex flex-col overflow-hidden border border-white/10 bg-bkg-surface text-white
                                     shadow-2xl outline-none
                             ${lado
                                 ? 'absolute bottom-3 right-3 top-[64px] max-w-[calc(100vw-24px)] rounded-xl'
                                 : 'absolute left-1/2 top-1/2 max-h-[calc(100vh-48px)] -translate-x-1/2 -translate-y-1/2 rounded-2xl'}`}>
                    <header className="flex h-14 shrink-0 items-center gap-3 border-b border-white/[0.07] px-4">
                        <h2 className="min-w-0 flex-1 truncate text-[15px] font-bold">{titulo}</h2>
                        <button type="button" onClick={onCerrar} aria-label="Cerrar"
                                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-white/60
                                           hover:bg-white/[0.06] hover:text-white
                                           focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                            <X size={18} aria-hidden="true" />
                        </button>
                    </header>
                    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
                        {children}
                    </div>
                </section>
            </div>
        </div>,
        document.body,
    );
}
