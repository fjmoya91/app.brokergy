// ─── El COMERCIAL de una obra: a quién del partner le llegan sus avisos ──────
//
// En una empresa con varias personas (LOS SIETE HERMANOS: Rufino, David y
// Juanma) los avisos comerciales de una obra le llegaban a todos los marcados
// como comerciales en la ficha, o al primero. Aquí se elige UNA persona de esa
// ficha para ESTA oportunidad (y su expediente): las propuestas, las fotos y el
// seguimiento le llegan solo a ella. Lo técnico (CIFO, RITE) no cambia: va a
// quien la ficha marca como técnico. Sin elegir, el reparto de siempre.
//
// Distinto del COMISIONISTA (quién trajo la obra, solo interno, no cambia los
// avisos). Este lo eligen el equipo interno Y el propio partner desde su sesión.
//
// Lee y guarda por su ruta (`GET/PUT /api/oportunidades/:id/comercial`), al
// momento: no depende del guardado de la calculadora ni del autoguardado del
// expediente. Ver docs/conocimiento/clientes/el-aviso-lo-recibe-el-comercial-o-el-tecnico.md
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { AISLAR_PORTAL } from '../../components/aislarPortal';

/** Se emite al guardar un comercial: los popups abiertos lo vuelven a leer. */
const EVENTO_CAMBIO = 'brokergy:comercial-obra';

const IconoAviso = ({ className = 'w-3 h-3' }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.2} d="M15 17h5l-1.4-1.4A2 2 0 0118 14.2V11a6 6 0 10-12 0v3.2a2 2 0 01-.6 1.4L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
    </svg>
);

const ROL_TXT = { comercial: 'comercial', tecnico: 'técnico' };
const detalle = (p) => [p.cargo, (p.roles || []).map(r => ROL_TXT[r] || r).join(' y ')].filter(Boolean).join(' · ');

// Dos pieles: la oscura del CRM y la clara «carta de pago» de la página del
// partner (`.po-`). El popover va portaleado a `body`, fuera de esa piel, así
// que la clara lleva sus colores escritos aquí, no por variables.
const PIEL = {
    oscuro: {
        chip: 'border-sky-400/40 bg-sky-400/10 text-sky-300 hover:bg-sky-400/20',
        chipAviso: 'border-amber-400/40 bg-amber-400/10 text-amber-300 hover:bg-amber-400/20',
        vacio: 'border-dashed border-white/15 text-white/30 hover:text-sky-300 hover:border-sky-400/40',
        caja: 'bg-bkg-surface border border-white/10',
        cab: 'border-b border-white/[0.06]',
        titulo: 'text-sky-300/80',
        texto: 'text-white/40',
        fila: 'hover:bg-white/[0.05]',
        filaSel: 'bg-sky-400/10',
        nombre: 'text-white/80',
        nombreSel: 'text-sky-300',
        sub: 'text-white/35',
        aviso: 'text-amber-300/90',
        error: 'text-amber-300 bg-amber-500/10 border-t border-amber-500/20',
    },
    claro: {
        chip: 'border-[#141111]/15 bg-white text-[#141111] hover:border-[#141111]/40',
        chipAviso: 'border-amber-500/50 bg-amber-50 text-amber-800 hover:border-amber-600',
        vacio: 'border-dashed border-[#141111]/25 bg-white text-[#141111]/55 hover:text-[#141111] hover:border-[#141111]/50',
        caja: 'bg-white border border-[#141111]/10',
        cab: 'border-b border-[#141111]/[0.08]',
        titulo: 'text-[#141111]',
        texto: 'text-[#141111]/55',
        fila: 'hover:bg-[#faf9f7]',
        filaSel: 'bg-[#faf9f7] ring-1 ring-inset ring-[#141111]/15',
        nombre: 'text-[#141111]',
        nombreSel: 'text-[#141111]',
        sub: 'text-[#141111]/50',
        aviso: 'text-amber-700',
        error: 'text-amber-800 bg-amber-50 border-t border-amber-200',
    },
};

/**
 * @param {string} idOportunidad  id_oportunidad (o uuid)
 * @param {'sm'|'md'} size
 * @param {'oscuro'|'claro'} tema
 * @param {(id: string|null) => void} [onChange]  tras guardar
 */
export function ComercialDeObra({ idOportunidad, size = 'md', tema = 'oscuro', onChange }) {
    const [datos, setDatos] = useState(null);        // respuesta del GET | { error: true }
    const [abierto, setAbierto] = useState(false);
    const [pos, setPos] = useState(null);
    const [guardando, setGuardando] = useState(false);
    const [error, setError] = useState('');
    const triggerRef = useRef(null);
    const fondoDown = useRef(false);
    const piel = PIEL[tema] || PIEL.oscuro;
    const [vuelta, setVuelta] = useState(0);

    // Otro selector de la MISMA obra montado a la vez (cabecera y popup) se
    // entera del cambio y vuelve a leer.
    useEffect(() => {
        const otraVez = () => setVuelta(v => v + 1);
        window.addEventListener(EVENTO_CAMBIO, otraVez);
        return () => window.removeEventListener(EVENTO_CAMBIO, otraVez);
    }, []);

    useEffect(() => {
        if (!idOportunidad) return undefined;
        let vivo = true;
        axios.get(`/api/oportunidades/${encodeURIComponent(idOportunidad)}/comercial`)
            .then(r => { if (vivo) setDatos(r.data || { error: true }); })
            .catch(() => { if (vivo) setDatos(d => (d && !d.error ? d : { error: true })); });
        return () => { vivo = false; };
    }, [idOportunidad, vuelta]);

    const cerrar = () => { setAbierto(false); setError(''); };

    useEffect(() => {
        if (!abierto) return undefined;
        // En CAPTURA: la raíz del portal lleva AISLAR_PORTAL.
        const onKey = (e) => { if (e.key === 'Escape') cerrar(); };
        window.addEventListener('keydown', onKey, true);
        return () => window.removeEventListener('keydown', onKey, true);
    }, [abierto]);

    // Sin partner, sin personas en su ficha o sin poder leerlo: no se pinta nada.
    if (!idOportunidad || !datos || datos.error || !datos.partner) return null;
    const personas = Array.isArray(datos.personas) ? datos.personas : [];
    if (!personas.length) return null;

    const marcado = datos.comercial_contacto_id || null;
    const actual = marcado ? personas.find(p => p.id === marcado) || null : null;
    const huerfano = !!marcado && !actual;     // marcado, pero ya no está en la ficha
    const editable = !!datos.puede_editar;
    if (!editable && !actual) return null;
    // Con UNA sola persona en la ficha no hay nada que elegir: ya le llega a ella.
    if (personas.length < 2 && !marcado) return null;

    const abrir = (e) => {
        e.stopPropagation();
        if (!editable) return;
        const r = triggerRef.current?.getBoundingClientRect();
        if (r) {
            const ancho = 300;
            const left = Math.max(8, Math.min(r.left, window.innerWidth - ancho - 8));
            const abajo = window.innerHeight - r.bottom > 320;
            setPos({ left, top: abajo ? r.bottom + 4 : null, bottom: abajo ? null : window.innerHeight - r.top + 4, ancho });
        }
        setError('');
        setAbierto(true);
    };

    const elegir = async (id) => {
        if ((id || null) === marcado) { cerrar(); return; }
        setGuardando(true); setError('');
        try {
            const { data } = await axios.put(`/api/oportunidades/${encodeURIComponent(idOportunidad)}/comercial`, { comercial_contacto_id: id || null });
            const nuevo = data?.comercial_contacto_id || null;
            setDatos(d => ({ ...d, comercial_contacto_id: nuevo, vigente: !!nuevo }));
            onChange?.(nuevo);
            // Los popups ya montados (anexos, rechazos…) vuelven a preguntar.
            window.dispatchEvent(new Event(EVENTO_CAMBIO));
            cerrar();
        } catch (err) {
            setError(err?.response?.data?.error || 'No se ha podido guardar.');
        } finally {
            setGuardando(false);
        }
    };

    const sm = size === 'sm';
    const txt = sm ? 'text-[9px]' : 'text-[10px]';
    const pad = sm ? 'px-2 py-0.5' : 'px-3 py-1';
    const partnerNombre = datos.partner?.nombre || 'el partner';

    let trigger;
    if (actual || huerfano) {
        trigger = (
            <button
                type="button"
                ref={triggerRef}
                onClick={abrir}
                title={huerfano
                    ? 'La persona elegida ya no está en la ficha del partner: los avisos van al reparto de la ficha. Elige otra.'
                    : `Comercial de la obra: ${actual.nombre}. Los avisos comerciales de esta obra le llegan solo a esta persona.`}
                className={`inline-flex items-center gap-1 max-w-full rounded-full border transition-colors ${pad} ${huerfano ? piel.chipAviso : piel.chip} ${editable ? '' : 'cursor-default'}`}
            >
                <IconoAviso className={sm ? 'w-2.5 h-2.5 shrink-0' : 'w-3 h-3 shrink-0'} />
                <span className={`${txt} font-black uppercase tracking-wide truncate`}>
                    {huerfano ? 'Comercial: ya no está' : `Comercial: ${actual.nombre}`}
                </span>
            </button>
        );
    } else {
        trigger = (
            <button
                type="button"
                ref={triggerRef}
                onClick={abrir}
                title={`Elige a quién de ${partnerNombre} le llegan los avisos comerciales de esta obra. Sin elegir, a los comerciales de su ficha.`}
                className={`inline-flex items-center gap-1 rounded-full border transition-colors ${pad} ${txt} font-bold uppercase tracking-wide ${piel.vacio}`}
            >
                <IconoAviso className="w-2.5 h-2.5" />
                + Comercial de la obra
            </button>
        );
    }

    const popover = abierto && pos && createPortal(
        <div
            {...AISLAR_PORTAL}
            className="fixed inset-0 z-[9990]"
            onMouseDown={(e) => { fondoDown.current = e.target === e.currentTarget; }}
            onMouseUp={(e) => { if (fondoDown.current && e.target === e.currentTarget) cerrar(); fondoDown.current = false; }}
        >
            <div
                className={`fixed rounded-xl shadow-2xl overflow-hidden ${piel.caja}`}
                style={{ left: pos.left, top: pos.top ?? undefined, bottom: pos.bottom ?? undefined, width: pos.ancho }}
            >
                <div className={`px-3 pt-2.5 pb-2 ${piel.cab}`}>
                    <div className={`text-[9px] font-black uppercase tracking-widest ${piel.titulo}`}>Comercial de la obra</div>
                    <div className={`text-[10px] leading-snug mt-0.5 ${piel.texto}`}>
                        Le llegan solo a esta persona los avisos comerciales de esta obra (propuesta, fotos, seguimiento). Lo técnico sigue yendo al técnico.
                    </div>
                </div>
                <div className="max-h-[260px] overflow-y-auto custom-scrollbar p-1">
                    <button
                        type="button"
                        disabled={guardando}
                        onClick={() => elegir(null)}
                        className={`w-full text-left px-2 py-1.5 rounded-lg ${piel.fila} ${!marcado ? piel.filaSel : ''}`}
                    >
                        <span className="flex flex-col leading-tight">
                            <span className={`text-[11px] font-bold uppercase ${!marcado ? piel.nombreSel : piel.nombre}`}>Sin elegir</span>
                            <span className={`text-[9px] ${piel.sub}`}>Los comerciales de la ficha de {partnerNombre}</span>
                        </span>
                    </button>
                    {personas.map(p => {
                        const sel = p.id === marcado;
                        return (
                            <button
                                key={p.id}
                                type="button"
                                disabled={guardando}
                                onClick={() => elegir(p.id)}
                                className={`w-full text-left px-2 py-1.5 rounded-lg ${piel.fila} ${sel ? piel.filaSel : ''}`}
                            >
                                <span className="flex flex-col min-w-0 leading-tight">
                                    <span className={`text-[11px] font-bold uppercase truncate ${sel ? piel.nombreSel : piel.nombre}`}>{p.nombre}</span>
                                    <span className={`text-[9px] uppercase tracking-wide truncate ${piel.sub}`}>{detalle(p) || 'Persona de contacto'}</span>
                                    {!p.tieneCanal && (
                                        <span className={`text-[9px] ${piel.aviso}`}>Sin teléfono ni email en la ficha: no le llegaría nada.</span>
                                    )}
                                </span>
                            </button>
                        );
                    })}
                </div>
                {error && <div className={`px-3 py-2 text-[10px] ${piel.error}`}>{error}</div>}
            </div>
        </div>,
        document.body
    );

    return (
        <span className="inline-flex max-w-full" onClick={e => e.stopPropagation()}>
            {trigger}
            {popover}
        </span>
    );
}

/**
 * El id (`ct_…`) del comercial de la obra, para que los popups de envío lo
 * traigan marcado (`conComercialDeObra(ficha, id)` de `docContacts`). Se pide
 * cada vez que el popup se abre (`activo`), así un cambio recién hecho en el
 * selector ya cuenta. Solo si sigue en la ficha (`vigente`); si no, null y el
 * reparto de siempre.
 */
export function useComercialDeObraId(idOportunidad, activo = true) {
    const [id, setId] = useState(null);
    const [vuelta, setVuelta] = useState(0);
    useEffect(() => {
        const otraVez = () => setVuelta(v => v + 1);
        window.addEventListener(EVENTO_CAMBIO, otraVez);
        return () => window.removeEventListener(EVENTO_CAMBIO, otraVez);
    }, []);
    useEffect(() => {
        if (!activo || !idOportunidad) { setId(null); return undefined; }
        let vivo = true;
        axios.get(`/api/oportunidades/${encodeURIComponent(idOportunidad)}/comercial`)
            .then(r => { if (vivo) setId(r.data?.vigente ? (r.data.comercial_contacto_id || null) : null); })
            .catch(() => { if (vivo) setId(null); });
        return () => { vivo = false; };
    }, [idOportunidad, activo, vuelta]);
    return id;
}

/** La oportunidad de un expediente, tal y como la acepta `/:id/comercial` (uuid o id_oportunidad). */
export function idOportunidadDeExpediente(expediente) {
    return expediente?.oportunidad_id
        || expediente?.oportunidades?.id
        || expediente?.oportunidades?.id_oportunidad
        || expediente?.id_oportunidad_ref
        || null;
}

export default ComercialDeObra;
