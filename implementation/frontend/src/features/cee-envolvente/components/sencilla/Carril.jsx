import { Building2, ClipboardList, Flame, Sparkles } from 'lucide-react';

// ─────────────────────────────────────────────────────────────────────────────
// El CARRIL de la izquierda (56 px): CUATRO secciones en vez de las seis
// pestañas de CE3X. Cada una agrupa las que ya existían —nada nuevo detrás—, y
// el punto ámbar sale de la MISMA línea de estado de esas pestañas
// (`construirPestanas`, tono «aviso»): si una de las suyas pide algo, se ve
// desde aquí.
// ─────────────────────────────────────────────────────────────────────────────

export const SECCIONES = [
    { id: 'edificio', texto: 'Edificio', Icono: Building2, pestanas: ['envolvente'] },
    { id: 'equipos', texto: 'Equipos', Icono: Flame, pestanas: ['instalaciones'] },
    { id: 'mejoras', texto: 'Mejoras', Icono: Sparkles, pestanas: ['medidas', 'economico'] },
    { id: 'datos', texto: 'Datos', Icono: ClipboardList, pestanas: ['administrativos', 'generales'] },
];

//: La sección en la que cae una pestaña de las de siempre.
export function seccionDe(pestana) {
    return SECCIONES.find(s => s.pestanas.includes(pestana)) || SECCIONES[0];
}

export function Carril({ barra }) {
    const pestanas = barra?.pestanas || [];
    const activa = seccionDe(barra?.activa || 'envolvente').id;
    return (
        <nav aria-label="Secciones"
             className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-white/[0.07] bg-bkg-deep py-2">
            {SECCIONES.map(s => {
                const suyas = pestanas.filter(p => s.pestanas.includes(p.id));
                const aviso = suyas.find(p => p.tono === 'aviso');
                const es = s.id === activa;
                return (
                    <button key={s.id} type="button" onClick={() => barra?.onIr?.(s.pestanas[0])}
                            aria-current={es ? 'page' : undefined}
                            title={aviso ? `${s.texto}: ${aviso.etiqueta} — ${aviso.estado}` : s.texto}
                            className={`relative flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-lg
                                        text-[12px] font-semibold transition-colors
                                        focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand
                                ${es ? 'bg-brand/15 text-brand' : 'text-white/55 hover:bg-white/[0.05] hover:text-white'}`}>
                        <s.Icono size={18} aria-hidden="true" />
                        <span className="leading-none">{s.texto}</span>
                        {aviso && (
                            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400"
                                  aria-label="Hay algo por mirar" />
                        )}
                    </button>
                );
            })}
        </nav>
    );
}
