import { createContext, useContext } from 'react';
import { ArrowRight, Bot, Camera, Check, ExternalLink, MapPin, Pencil, RefreshCw, Ruler, Scissors, Smartphone,
         Snowflake, Sparkles, Sun, TriangleAlert, Zap } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────────
// Un GLIFO de las piezas que comparten las dos vistas de la envolvente
// (2026-11-30).
//
// REGLA (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md):
// en la vista sencilla los iconos son SOLO de `lucide-react`, sin emojis ni
// glifos; la vista completa no cambia ni un píxel. Las piezas compartidas
// (`PanelesFicha`, las bandas, los popups) ponen `<Glifo g="⚠" />` o envuelven
// un texto que empieza por glifo en `<ConGlifo>`: en la completa sale el glifo
// de siempre y en la sencilla, el icono. Qué vista es lo dice `VistaSencilla`,
// que monta `EnvolventeView` alrededor de la sencilla (llega también a sus
// popups: el contexto de React atraviesa los portales).
// ─────────────────────────────────────────────────────────────────────────────

export const VistaSencilla = createContext(false);

export function useEnSencilla() { return useContext(VistaSencilla); }

//: Cada glifo con su icono. Uno que no esté aquí se queda como está.
const ICONO_DE = {
    '⚠': TriangleAlert, '✓': Check, '✔': Check, '↻': RefreshCw, '✎': Pencil, '✏': Pencil,
    '❄': Snowflake, '☀': Sun, '→': ArrowRight, '📐': Ruler, '📍': MapPin, '✂': Scissors,
    '📱': Smartphone, '📷': Camera, '🤖': Bot, '↗': ExternalLink, '✨': Sparkles, '⚡': Zap,
};
//: Un glifo al principio de un texto (con su selector de variante, si lo trae).
const AL_PRINCIPIO = /^\s*([←-⇿⌀-⏿─-➿⬀-⯿]|\p{Extended_Pictographic})️?\s*/u;

export function Glifo({ g, Icono = null, size = 14, className = '' }) {
    const sencilla = useContext(VistaSencilla);
    const I = Icono || ICONO_DE[String(g || '').replace('️', '')];
    if (!sencilla || !I) return g;
    return <I size={size} aria-hidden="true" className={`inline-block shrink-0 align-[-2px] ${className}`} />;
}

/** Un texto que EMPIEZA por un glifo («⚠ Sin actividad…»): en la sencilla, icono + texto. */
export function ConGlifo({ children, size = 14, className = '' }) {
    const sencilla = useContext(VistaSencilla);
    if (!sencilla || typeof children !== 'string') return children ?? null;
    const m = AL_PRINCIPIO.exec(children);
    const I = m && ICONO_DE[m[1]];
    if (!I) return children;
    return (
        <>
            <I size={size} aria-hidden="true" className={`mr-1 inline-block shrink-0 align-[-2px] ${className}`} />
            {children.slice(m[0].length)}
        </>
    );
}

export default Glifo;
