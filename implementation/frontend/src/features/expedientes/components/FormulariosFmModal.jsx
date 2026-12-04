import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { ETAPA_CHIP, ORDEN_ETAPAS, CANAL_TXT, fechaCorta } from '../logic/formularioFmUi';

// ─── Lista «Formularios FM» (regla 267) ──────────────────────────────────────
// Fran (03/12/2026): «quiero tener de alguna manera un control y saber de los que
// se han ido enviando ya a los clientes… o hacer un seguimiento de todo eso».
// Todos los expedientes con formulario «¿te interesa el factor multiplicador?»,
// agrupados por en qué punto están (lo calcula el servidor: GET
// /api/expedientes/via-fm/formularios), con a quién se le mandó y cuándo, si lo
// abrió, qué contestó y si ya pasó a FM. Solo el equipo interno. Sin importes de
// margen: la oferta es lo que se le dijo al cliente.

const eur0 = (v) => (Number.isFinite(v) ? `${Math.round(v).toLocaleString('es-ES', { useGrouping: true })} €` : '—');

export function FormulariosFmModal({ isOpen, onClose, onAbrir }) {
    const [filas, setFilas] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        if (!isOpen) return undefined;
        let vivo = true;
        setFilas(null);
        setError(null);
        axios.get('/api/expedientes/via-fm/formularios')
            .then(({ data }) => { if (vivo) setFilas(data.formularios || []); })
            .catch((e) => { if (vivo) setError(e.response?.data?.error || e.message); });
        const esc = (e) => { if (e.key === 'Escape') onClose?.(); };
        window.addEventListener('keydown', esc);
        return () => { vivo = false; window.removeEventListener('keydown', esc); };
    }, [isOpen, onClose]);

    const grupos = useMemo(() => {
        const por = {};
        for (const f of filas || []) (por[f.seguimiento?.etapa || 'sin_enlace'] ||= []).push(f);
        return ORDEN_ETAPAS.filter((e) => por[e]?.length).map((e) => ({ etapa: e, filas: por[e] }));
    }, [filas]);

    const totales = useMemo(() => {
        const t = { total: 0, enviados: 0, sinEnviar: 0, interesa: 0 };
        for (const f of filas || []) {
            t.total += 1;
            if (f.envios?.length) t.enviados += 1; else if (!f.respuesta) t.sinEnviar += 1;
            if (f.respuesta?.interesa === true) t.interesa += 1;
        }
        return t;
    }, [filas]);

    if (!isOpen) return null;

    return createPortal(
        <div className="fixed inset-0 z-[540] flex items-center justify-center max-md:items-end bg-black/70 backdrop-blur-sm p-4 max-md:p-0"
            onMouseDown={(e) => { if (e.target === e.currentTarget) e.currentTarget.dataset.fondo = '1'; }}
            onMouseUp={(e) => { if (e.target === e.currentTarget && e.currentTarget.dataset.fondo === '1') onClose?.(); e.currentTarget.dataset.fondo = ''; }}>
            <div className="bg-bkg-deep border border-white/10 rounded-2xl max-md:rounded-b-none max-md:rounded-t-3xl w-full max-w-4xl shadow-2xl flex flex-col max-h-[92vh]">
                <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.06] shrink-0">
                    <div className="min-w-0">
                        <h3 className="text-sm font-black text-white uppercase tracking-widest">Formularios FM</h3>
                        <p className="text-[10px] text-white/40 normal-case mt-1 leading-snug">
                            «¿Te interesa el factor multiplicador?» · a quién se le ha mandado, qué ha contestado y qué toca
                        </p>
                    </div>
                    <button type="button" onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-white/5 text-white/40">✕</button>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-5">
                    {error && <p className="text-[12px] text-amber-300 normal-case">No se ha podido leer el seguimiento: {error}</p>}
                    {!error && !filas && <p className="text-[12px] text-white/40 normal-case">Cargando…</p>}
                    {filas && filas.length === 0 && (
                        <p className="text-[12px] text-white/50 normal-case leading-snug">
                            Todavía no hay ningún formulario preparado. Se prepara desde la pestaña «Vía FM» de cada expediente (o con <code className="text-white/70">node scripts/fm_formularios.mjs preparar</code>).
                        </p>
                    )}
                    {filas && filas.length > 0 && (
                        <div className="grid grid-cols-4 gap-2 max-md:grid-cols-2">
                            {[['Preparados', totales.total], ['Enviados', totales.enviados], ['Sin enviar', totales.sinEnviar], ['Le interesa', totales.interesa]].map(([t, v]) => (
                                <div key={t} className="rounded-xl border border-white/10 bg-white/[0.02] px-3 py-2">
                                    <p className="text-[9px] font-black uppercase tracking-widest text-white/40">{t}</p>
                                    <p className="text-base font-black text-white">{v}</p>
                                </div>
                            ))}
                        </div>
                    )}
                    {grupos.map((g) => (
                        <div key={g.etapa}>
                            <div className="flex items-center gap-2 mb-2">
                                <span className={`px-2 py-0.5 rounded-md border text-[9px] font-black uppercase tracking-widest ${ETAPA_CHIP[g.etapa]}`}>{g.filas[0].seguimiento?.etiqueta || g.etapa}</span>
                                <span className="text-[10px] text-white/35">{g.filas.length}</span>
                            </div>
                            <div className="rounded-xl border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden">
                                {g.filas.map((f) => {
                                    const ult = f.envios?.length ? f.envios[f.envios.length - 1] : null;
                                    return (
                                        <button key={f.id} type="button" onClick={() => onAbrir?.(f.id)}
                                            className="w-full text-left px-4 py-3 hover:bg-white/[0.03] transition-colors flex items-start justify-between gap-4 max-md:flex-col max-md:gap-1">
                                            <div className="min-w-0">
                                                <p className="text-[12px] font-black text-white">
                                                    {f.numero_expediente}
                                                    <span className="ml-2 font-bold text-white/60 normal-case">{f.cliente || '—'}</span>
                                                </p>
                                                <p className="text-[11px] text-white/45 normal-case mt-0.5">
                                                    {f.oferta ? `Hasta ${eur0(f.oferta.hasta_eur)} (hoy ${eur0(f.oferta.vigente_eur)})` : 'Sin oferta'}
                                                    {' · '}
                                                    {ult ? `enviado el ${fechaCorta(ult.at)} por ${CANAL_TXT[ult.canal] || ult.canal}${ult.a?.length ? ` a ${ult.a.join(', ')}` : ''}${f.envios.length > 1 ? ` (${f.envios.length} envíos)` : ''}` : 'sin enviar'}
                                                    {f.visto_at && !f.respuesta ? ` · abierto el ${fechaCorta(f.visto_at)}` : ''}
                                                    {f.respuesta ? ` · contestó el ${fechaCorta(f.respuesta.at)}` : ''}
                                                </p>
                                                {f.paso_fm && !f.paso_fm.ok && (
                                                    <p className="text-[11px] text-amber-300 normal-case mt-0.5">No pasó solo a FM: {f.paso_fm.error}</p>
                                                )}
                                            </div>
                                            <div className="shrink-0 text-right max-md:text-left">
                                                <p className="text-[11px] text-white/60 normal-case">
                                                    {f.seguimiento?.quien ? <b className="text-white/80">{f.seguimiento.quien}: </b> : null}
                                                    {f.seguimiento?.siguiente}
                                                </p>
                                                {f.seguimiento?.dias != null && <p className="text-[10px] text-white/30">hace {f.seguimiento.dias} {f.seguimiento.dias === 1 ? 'día' : 'días'}</p>}
                                            </div>
                                        </button>
                                    );
                                })}
                            </div>
                        </div>
                    ))}
                </div>
            </div>
        </div>,
        document.body,
    );
}

export default FormulariosFmModal;
