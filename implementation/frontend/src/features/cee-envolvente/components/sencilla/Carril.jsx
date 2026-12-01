import { useState } from 'react';
import { Building2, ChevronRight, ClipboardList, Flame, LayoutGrid, Sparkles } from 'lucide-react';
import { CONTROL_NEUTRO } from './estilo';
import { Hoja } from './Hoja';

// ─────────────────────────────────────────────────────────────────────────────
// El CARRIL de la izquierda (56 px): CUATRO secciones en vez de las seis
// pestañas de CE3X. Cada una agrupa las que ya existían —nada nuevo detrás—, y
// el punto ámbar sale de la MISMA línea de estado de esas pestañas
// (`construirPestanas`, tono «aviso»): si una de las suyas pide algo, se ve
// desde aquí.
//
// Según el ancho (`tamanoSencilla`, solo con CSS: el carril va SIEMPRE en el
// mismo sitio del árbol, para no remontar la vista — regla de `EnvolventeVentana`):
//   escritorio (≥ 1024) · icono y nombre;
//   tableta (768–1023)  · solo el icono (el nombre, en `title` y `aria-label`);
//   móvil (< 768)       · no se pinta: las secciones van en una HOJA que abre
//                         el botón de la barra de arriba (`BotonSecciones`).
// ─────────────────────────────────────────────────────────────────────────────

export const SECCIONES = [
    { id: 'edificio', texto: 'Edificio', Icono: Building2, pestanas: ['envolvente'],
      que: 'El plano: paredes, ventanas y puertas' },
    { id: 'equipos', texto: 'Equipos', Icono: Flame, pestanas: ['instalaciones'],
      que: 'Calefacción, agua caliente y refrigeración' },
    { id: 'mejoras', texto: 'Mejoras', Icono: Sparkles, pestanas: ['medidas', 'economico'],
      que: 'Medidas de mejora y análisis económico' },
    { id: 'datos', texto: 'Datos', Icono: ClipboardList, pestanas: ['administrativos', 'generales'],
      que: 'Cliente, técnico y datos generales' },
];

//: La sección en la que cae una pestaña de las de siempre.
export function seccionDe(pestana) {
    return SECCIONES.find(s => s.pestanas.includes(pestana)) || SECCIONES[0];
}

//: Lo que pide algo en una sección (el punto ámbar), de la línea de su pestaña.
function avisoDe(s, pestanas) {
    return pestanas.filter(p => s.pestanas.includes(p.id)).find(p => p.tono === 'aviso') || null;
}

export function Carril({ barra }) {
    const pestanas = barra?.pestanas || [];
    const activa = seccionDe(barra?.activa || 'envolvente').id;
    return (
        <nav aria-label="Secciones"
             className="hidden w-14 shrink-0 flex-col items-center gap-1 border-r border-white/[0.07] bg-bkg-deep py-2
                        md:flex">
            {SECCIONES.map(s => {
                const aviso = avisoDe(s, pestanas);
                const es = s.id === activa;
                return (
                    <button key={s.id} type="button" onClick={() => barra?.onIr?.(s.pestanas[0])}
                            aria-current={es ? 'page' : undefined} aria-label={s.texto}
                            title={aviso ? `${s.texto}: ${aviso.etiqueta} — ${aviso.estado}` : s.texto}
                            className={`relative flex h-12 w-12 flex-col items-center justify-center gap-0.5 rounded-lg
                                        text-[12px] font-semibold transition-colors
                                        focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand
                                ${es ? 'bg-brand/15 text-brand' : 'text-white/55 hover:bg-white/[0.05] hover:text-white'}`}>
                        <s.Icono size={18} aria-hidden="true" />
                        <span className="hidden leading-none lg:inline">{s.texto}</span>
                        {aviso && (
                            <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-amber-400"
                                  aria-hidden="true" />
                        )}
                    </button>
                );
            })}
        </nav>
    );
}

/**
 * MÓVIL: el botón de la barra de arriba que abre las secciones en una hoja
 * desde el pie. Lleva el icono de la sección en la que se está, y el punto
 * ámbar si alguna pide algo. Solo se pinta por debajo de 768 px (CSS).
 */
export function BotonSecciones({ barra }) {
    const [abierta, setAbierta] = useState(false);
    const pestanas = barra?.pestanas || [];
    const actual = seccionDe(barra?.activa || 'envolvente');
    const algunAviso = SECCIONES.some(s => avisoDe(s, pestanas));
    return (
        <>
            <button type="button" onClick={() => setAbierta(true)} aria-haspopup="dialog" aria-expanded={abierta}
                    aria-label={`Secciones: ${actual.texto}`} title="Secciones"
                    className={`${CONTROL_NEUTRO} relative shrink-0 md:hidden`}>
                <LayoutGrid size={18} aria-hidden="true" />
                {algunAviso && (
                    <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-bkg-surface bg-amber-400"
                          aria-hidden="true" />
                )}
            </button>
            <Hoja titulo="Secciones" abierta={abierta} onCerrar={() => setAbierta(false)} abajo>
                <ul className="flex flex-col gap-1.5">
                    {SECCIONES.map(s => {
                        const aviso = avisoDe(s, pestanas);
                        const es = s.id === actual.id;
                        return (
                            <li key={s.id}>
                                <button type="button" aria-current={es ? 'page' : undefined}
                                        onClick={() => { setAbierta(false); barra?.onIr?.(s.pestanas[0]); }}
                                        className={`ctl flex min-h-14 w-full items-center gap-3 rounded-xl border px-3 py-2
                                                    text-left focus-visible:outline focus-visible:outline-2
                                                    focus-visible:outline-brand
                                            ${es ? 'border-brand/60 bg-brand/10' : 'border-white/10 hover:border-white/25'}`}>
                                    <span className={`inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg
                                                      ${es ? 'bg-brand/15 text-brand' : 'bg-white/[0.05] text-white/70'}`}>
                                        <s.Icono size={18} aria-hidden="true" />
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className={`block text-[15px] font-semibold ${es ? 'text-brand' : 'text-white'}`}>
                                            {s.texto}
                                        </span>
                                        <span className="block truncate text-[12px] text-white/50">
                                            {aviso ? `${aviso.etiqueta}: ${aviso.estado}` : s.que}
                                        </span>
                                    </span>
                                    {aviso && <span className="h-2.5 w-2.5 shrink-0 rounded-full bg-amber-400" aria-label="Hay algo por mirar" />}
                                    <ChevronRight size={16} aria-hidden="true" className="shrink-0 text-white/40" />
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </Hoja>
        </>
    );
}
