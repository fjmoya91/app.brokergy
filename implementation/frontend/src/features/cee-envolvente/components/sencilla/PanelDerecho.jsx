import { useMemo, useRef, useState } from 'react';
import { ArrowRight, Check, ChevronDown, ChevronLeft, ChevronUp, CircleCheckBig, X } from 'lucide-react';
import { FichaParedSencilla, useAtajosPared } from '../PanelPared';
import { esFuera } from '../../logic/tiposPared';
import { RUMBO_EN_PALABRAS, nombreHumanoHueco, nombreHumanoPlanta, nombresHumanosParedes }
    from '../../logic/nombresHumanos';
import { COLOR_TIPO, CONTROL_NEUTRO, LEYENDA_TIPOS } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// El PANEL de la derecha de la vista sencilla (340 px, con su propio scroll).
// Por debajo de 1024 px es una hoja bajo el plano (`abajo`, ver más abajo).
//
// Con una pared elegida es SU FICHA (`FichaParedSencilla`: las mismas piezas y
// funciones que el panel de la vista completa, en otro orden). Sin nada elegido
// es el RESUMEN del edificio: superficies, paredes y huecos por planta, y lo que
// hay «Por comprobar», que se recorre con «Siguiente» y se acepta de un clic.
//
// «Por comprobar» = lo que impide generar (`bloquea`) + las medidas que nacieron
// estimadas (`pendientesDe`), de la MISMA lista `faltaParaGenerar` que usa la
// vista completa. Las paredes sin mirar no cuentan aquí: son una ayuda para
// revisar, no algo que falte.
// ─────────────────────────────────────────────────────────────────────────────

const fmt = (n, d = 0) => (Number.isFinite(Number(n))
    ? Number(n).toLocaleString('es-ES', { maximumFractionDigits: d, minimumFractionDigits: d }) : '—');

//: El botón «← Resumen del edificio» (de la ficha de una pared al resumen).
const VOLVER = 'ctl -ml-1 inline-flex h-8 items-center gap-1 self-start rounded-lg px-1 text-[13px] font-semibold '
    + 'text-white/55 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand';

/**
 * `abajo` (TABLETA y MÓVIL, < 1024 px): en vez de la columna de 340 px, una
 * HOJA pegada bajo el plano, a todo el ancho, que no lo tapa —el plano encoge
 * por encima—: 45 % del alto, o 75 % con «Ampliar». Se cierra con su aspa
 * (`onCerrar`: suelta la pared y pliega el resumen); `onResumen` es «← Resumen
 * del edificio» desde la ficha de una pared.
 */
export function PanelDerecho({ plano, plantas, falta, onIrAPendiente, onIrAPared, pared,
                               abajo = false, onCerrar = null, onResumen = null }) {
    const caja = useRef(null);
    useAtajosPared({ plano, ir: onIrAPared, caja });
    const [grande, setGrande] = useState(false);
    const muros = useMemo(() => Object.values(plano.muros || {}), [plano.muros]);
    const nombres = useMemo(() => nombresHumanosParedes(muros), [muros]);
    const nombreHumano = (m) => nombres.get(m.id) || plano.nombreDe(m);
    const m = plano.sel ? plano.muros?.[plano.sel] : null;
    const planta = m ? plantas.find(p => p.id === m.planta) : null;
    const alResumen = onResumen || (() => plano.setSel(null));

    const ficha = m ? (
        <FichaParedSencilla plano={plano} transmitancias={pared.transmitancias}
                            expedienteId={pared.expedienteId}
                            carpinteriaDefecto={pared.carpinteriaDefecto}
                            nombreHumano={nombreHumano}
                            rotuloHueco={nombreHumanoHueco}
                            rumboEnPalabras={RUMBO_EN_PALABRAS}
                            colorTipo={COLOR_TIPO}
                            plantaNombre={planta ? nombreHumanoPlanta(planta) : null} />
    ) : null;
    const resumen = (
        <Resumen plano={plano} plantas={plantas} muros={muros} falta={falta}
                 nombreHumano={nombreHumano} onIrAPendiente={onIrAPendiente} />
    );

    if (abajo) {
        return (
            <aside ref={caja} aria-label={m ? 'La pared elegida' : 'Resumen del edificio'}
                   className={`relative z-30 flex shrink-0 flex-col rounded-t-xl border-t border-white/10 bg-bkg-surface
                               shadow-[0_-8px_24px_rgb(0_0_0/0.18)] ${grande ? 'h-[75dvh]' : 'max-h-[45dvh]'}`}>
                <div className="flex shrink-0 items-center gap-1 border-b border-white/[0.07] px-2 py-1">
                    {m ? (
                        <button type="button" onClick={alResumen} className={`${VOLVER} ml-0`}>
                            <ChevronLeft size={16} aria-hidden="true" />Resumen del edificio
                        </button>
                    ) : <span className="px-1 text-[13px] font-semibold text-white/55">Resumen del edificio</span>}
                    <span className="flex-1" />
                    <button type="button" onClick={() => setGrande(v => !v)} aria-expanded={grande}
                            aria-label={grande ? 'Hacer la hoja más pequeña' : 'Hacer la hoja más grande'}
                            title={grande ? 'Más pequeña' : 'Más grande'}
                            className={`${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                        {grande ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronUp size={16} aria-hidden="true" />}
                    </button>
                    <button type="button" onClick={onCerrar} aria-label="Cerrar" title="Cerrar (Esc en el plano)"
                            className={`${CONTROL_NEUTRO} border-transparent bg-transparent`}>
                        <X size={16} aria-hidden="true" />
                    </button>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto">
                    {m ? <div className="p-4">{ficha}</div> : resumen}
                </div>
            </aside>
        );
    }

    return (
        <aside ref={caja} aria-label={m ? 'La pared elegida' : 'Resumen del edificio'}
               className="flex w-[340px] shrink-0 flex-col overflow-y-auto border-l border-white/[0.07] bg-bkg-surface">
            {m ? (
                <div className="flex flex-col gap-3 p-4">
                    <button type="button" onClick={alResumen} className={VOLVER}>
                        <ChevronLeft size={16} aria-hidden="true" />Resumen del edificio
                    </button>
                    {ficha}
                </div>
            ) : resumen}
        </aside>
    );
}

function Resumen({ plano, plantas, muros, falta, nombreHumano, onIrAPendiente }) {
    const porPlanta = plantas.map(p => {
        const suyas = muros.filter(m => m.planta === p.id && !esFuera(m));
        const huecos = suyas.flatMap(m => m.huecos || []);
        return {
            p, paredes: suyas.length,
            ventanas: huecos.filter(h => h.tipo !== 'puerta').length,
            puertas: huecos.filter(h => h.tipo === 'puerta').length,
            lucernarios: (plano.lucernarios?.[p.id] || []).length,
        };
    });
    const total = plantas.reduce((s, p) => s + (Number(p.superficie) || 0), 0);
    return (
        <div className="flex flex-col gap-5 p-4">
            <section className="flex flex-col gap-2">
                <h2 className="text-[18px] font-bold">El edificio</h2>
                {total > 0 && (
                    <p className="text-[13px] text-white/60">
                        <b className="text-[15px] text-white tabular-nums">{fmt(total)} m²</b> en
                        {plantas.length === 1 ? ' una planta' : ` ${plantas.length} plantas`}
                    </p>
                )}
                <ul className="flex flex-col divide-y divide-white/[0.06] rounded-xl border border-white/[0.07]">
                    {porPlanta.map(({ p, paredes, ventanas, puertas, lucernarios }) => (
                        <li key={p.id || p.nombre} className="flex flex-col gap-0.5 px-3 py-2">
                            <div className="flex items-baseline gap-2">
                                <span className="flex-1 text-[13px] font-semibold">{nombreHumanoPlanta(p)}</span>
                                {Number(p.superficie) > 0 && (
                                    <span className="text-[13px] tabular-nums text-white/70">{fmt(p.superficie)} m²</span>
                                )}
                            </div>
                            <span className="text-[12px] text-white/50">
                                {[`${paredes} paredes`,
                                  `${ventanas} ${ventanas === 1 ? 'ventana' : 'ventanas'}`,
                                  `${puertas} ${puertas === 1 ? 'puerta' : 'puertas'}`,
                                  lucernarios ? `${lucernarios} ${lucernarios === 1 ? 'lucernario' : 'lucernarios'}` : null]
                                    .filter(Boolean).join(' · ')}
                            </span>
                        </li>
                    ))}
                </ul>
                <ul className="flex flex-wrap gap-x-3 gap-y-1 pt-1" aria-label="Qué es cada color">
                    {LEYENDA_TIPOS.filter(l => COLOR_TIPO[l.id]).map(l => (
                        <li key={l.id} className="inline-flex items-center gap-1.5 text-[12px] text-white/55">
                            <span className="h-2.5 w-2.5 rounded-full" style={{ background: l.color }} />
                            {l.texto}
                        </li>
                    ))}
                </ul>
            </section>

            <PorComprobar plano={plano} falta={falta} nombreHumano={nombreHumano}
                          onIrAPendiente={onIrAPendiente} />
        </div>
    );
}

//: Lo de la lista que entra en «Por comprobar».
const DE_COMPROBAR = (i) => i.grupo === 'bloquea' || i.grupo === 'medida';

function PorComprobar({ plano, falta, nombreHumano, onIrAPendiente }) {
    const items = (falta?.items || []).filter(DE_COMPROBAR);
    const [sitio, setSitio] = useState(0);

    //: Dar por buena una medida: la MISMA función que el «✓ OK» de su tarjeta.
    const darPorBuena = (it) => {
        const md = it.medida;
        if (!md) return;
        const id = md.clave.split('|').pop();
        if (md.lucernario) {
            const lista = plano.lucernarios?.[md.planta] || [];
            const i = lista.findIndex(h => (h.uid || h.nombre) === id);
            if (i >= 0) plano.confirmaLucernario(md.planta, i);
            return;
        }
        const huecos = plano.muros?.[md.muro]?.huecos || [];
        const i = huecos.findIndex(h => (h.uid || h.nombre) === id);
        if (i >= 0) plano.confirmaHueco(md.muro, i);
    };
    const texto = (it) => {
        if (it.grupo !== 'medida') return it.texto;
        const md = it.medida;
        const m = md.muro ? plano.muros?.[md.muro] : null;
        return `${nombreHumanoHueco(md.hueco)}${m ? ` de ${nombreHumano(m)}` : ' del tejado'}`;
    };
    const detalle = (it) => {
        if (it.grupo !== 'medida') return it.detalle;
        const md = it.medida;
        const a = Number(md.ancho), h = Number(md.alto);
        return [`${fmt(a, 2)} × ${fmt(h, 2)} m, medida estimada`, nombreHumanoPlanta(md.plantaNombre)]
            .filter(Boolean).join(' · ');
    };
    const siguiente = () => {
        if (!items.length) return;
        const i = sitio % items.length;
        onIrAPendiente(items[i]);
        setSitio(i + 1);
    };

    return (
        <section className="flex flex-col gap-2">
            <div className="flex items-center gap-2">
                <h2 className="flex-1 text-[15px] font-bold">
                    Por comprobar{items.length ? ` (${items.length})` : ''}
                </h2>
                {!!items.length && (
                    <button type="button" onClick={siguiente} className={CONTROL_NEUTRO}>
                        Siguiente<ArrowRight size={16} aria-hidden="true" />
                    </button>
                )}
            </div>
            {!items.length ? (
                <p className="flex items-center gap-2 text-[13px] text-emerald-400">
                    <CircleCheckBig size={16} aria-hidden="true" />Nada por comprobar.
                </p>
            ) : (
                <ul className="flex flex-col gap-1.5">
                    {items.map(it => (
                        <li key={it.clave}
                            className={`flex items-center gap-2 rounded-lg border px-2.5 py-2
                                ${it.grupo === 'bloquea' ? 'border-amber-400/40 bg-amber-400/[0.06]'
                                                         : 'border-white/[0.07]'}`}>
                            <button type="button" onClick={() => onIrAPendiente(it)}
                                    className="min-w-0 flex-1 text-left focus-visible:outline focus-visible:outline-2
                                               focus-visible:outline-brand">
                                <span className="block truncate text-[13px] font-semibold" title={texto(it)}>{texto(it)}</span>
                                {detalle(it) && (
                                    <span className="block truncate text-[12px] text-white/50" title={detalle(it)}>{detalle(it)}</span>
                                )}
                            </button>
                            {it.grupo === 'medida' && (
                                <button type="button" onClick={() => darPorBuena(it)}
                                        title="La medida es buena: dejar de marcarla como estimada"
                                        className="ctl inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border
                                                   border-white/15 px-2 text-[12px] font-semibold text-white/75
                                                   hover:border-emerald-400/60 hover:text-emerald-300
                                                   focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                                    <Check size={14} aria-hidden="true" />Es buena
                                </button>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
