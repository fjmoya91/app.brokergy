/**
 * «Firmas guardadas» (regla 258, 02/12/2026): las firmas a mano (el trazo PNG) que
 * dejaron los firmantes de este expediente, para volver a ponerlas en un documento
 * cuando llega un requerimiento, sin volver a pedirlas.
 *
 * NUNCA se reutiliza sola: hay que escribir EN QUÉ documento y confirmar, y cada uso
 * queda en el historial («Firma de X reutilizada (firmada el …) en …»). Dos salidas:
 *   · Descargar el PNG (para ponerlo a mano en otro programa).
 *   · Estamparla en un PDF: se elige el PDF, la página y se pulsa dónde va.
 *
 * Solo equipo interno (las rutas son staffOnly). Portaleado a body (29.b).
 */
import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { cargarPdf, renderizarPagina } from '../../firma/escaneado';

const API = '/api/expedientes';
const DPI_VISTA = 72 * 1.25;
const CAJA_DEF = { w: 160, h: 55 }; // pt: el recuadro de firma típico de nuestros documentos

const fechaCorta = (iso) => { try { return new Date(iso).toLocaleDateString('es-ES'); } catch { return ''; } };

function descargar(blob, nombre) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function errorDe(e) {
    const d = e?.response?.data;
    if (d instanceof Blob) { try { return JSON.parse(await d.text()).error || e.message; } catch { return e.message; } }
    return d?.error || e?.message || 'Error';
}

async function lienzoAUrl(canvas) {
    const blob = canvas.convertToBlob ? await canvas.convertToBlob({ type: 'image/png' })
        : await new Promise(r => canvas.toBlob(r, 'image/png'));
    return URL.createObjectURL(blob);
}

export function FirmasGuardadasModal({ expedienteId, onClose }) {
    const [firmas, setFirmas] = useState(null);
    const [error, setError] = useState('');
    const [previas, setPrevias] = useState({});
    const [clave, setClave] = useState('');
    const [documento, setDocumento] = useState('');
    const [modo, setModo] = useState('png');           // 'png' | 'pdf'
    const [pdfFile, setPdfFile] = useState(null);
    const [pdfDoc, setPdfDoc] = useState(null);
    const [pagina, setPagina] = useState(1);
    const [vista, setVista] = useState(null);           // { url, wPt, hPt, wPx, hPx }
    const [caja, setCaja] = useState(null);             // { x, y, width, height } en pt
    const [confirmar, setConfirmar] = useState(false);
    const [trabajando, setTrabajando] = useState(false);
    const [hecho, setHecho] = useState('');
    const urlsRef = useRef([]);

    useEffect(() => {
        let vivo = true;
        axios.get(`${API}/${expedienteId}/firmas-guardadas`)
            .then(async ({ data }) => {
                if (!vivo) return;
                const lista = data?.firmas || [];
                setFirmas(lista);
                if (lista[0]) setClave(lista[0].clave);
                for (const f of lista) {
                    try {
                        const r = await axios.get(`${API}/${expedienteId}/firmas-guardadas/${f.clave}/png`, { responseType: 'blob' });
                        const url = URL.createObjectURL(r.data);
                        urlsRef.current.push(url);
                        if (vivo) setPrevias(p => ({ ...p, [f.clave]: url }));
                    } catch { /* sin vista previa: sigue pudiendo usarse */ }
                }
            })
            .catch(async e => vivo && setError(await errorDe(e)));
        return () => { vivo = false; urlsRef.current.forEach(u => URL.revokeObjectURL(u)); };
    }, [expedienteId]);

    // El PDF elegido: se abre con pdf.js y se va a la ÚLTIMA página (donde se firma casi siempre).
    useEffect(() => {
        if (!pdfFile) { setPdfDoc(null); setVista(null); return; }
        let vivo = true;
        pdfFile.arrayBuffer().then(cargarPdf).then(doc => {
            if (!vivo) return;
            setPdfDoc(doc); setPagina(doc.numPages); setCaja(null);
        }).catch(() => vivo && setError('No se pudo abrir ese PDF.'));
        return () => { vivo = false; };
    }, [pdfFile]);

    useEffect(() => {
        if (!pdfDoc) return;
        let vivo = true; let url = null;
        renderizarPagina(pdfDoc, pagina, DPI_VISTA).then(async ({ canvas, page }) => {
            const vp = page.getViewport({ scale: 1 });
            url = await lienzoAUrl(canvas);
            if (vivo) setVista({ url, wPt: vp.width, hPt: vp.height, wPx: canvas.width, hPx: canvas.height });
        }).catch(() => vivo && setError('No se pudo pintar esa página.'));
        return () => { vivo = false; if (url) URL.revokeObjectURL(url); };
    }, [pdfDoc, pagina]);

    const firma = (firmas || []).find(f => f.clave === clave);
    const listo = !!firma && documento.trim().length >= 3 && (modo === 'png' || (pdfFile && caja));

    const alPulsarPagina = (e) => {
        if (!vista) return;
        const r = e.currentTarget.getBoundingClientRect();
        const fx = (e.clientX - r.left) / r.width, fy = (e.clientY - r.top) / r.height;
        const cx = fx * vista.wPt, cy = (1 - fy) * vista.hPt;     // PDF: el origen está ABAJO
        const w = caja?.width || CAJA_DEF.w, h = caja?.height || CAJA_DEF.h;
        setCaja({ x: Math.max(0, cx - w / 2), y: Math.max(0, cy - h / 2), width: w, height: h });
        setConfirmar(false);
    };

    const ejecutar = async () => {
        setTrabajando(true); setError(''); setHecho('');
        try {
            if (modo === 'png') {
                const r = await axios.post(`${API}/${expedienteId}/firmas-guardadas/${clave}/reutilizar`,
                    { documento: documento.trim() }, { responseType: 'blob' });
                descargar(r.data, firma.fichero || 'firma.png');
                setHecho(`PNG descargado. Queda en el historial: «reutilizada en ${documento.trim()}».`);
            } else {
                const fd = new FormData();
                fd.append('pdf', pdfFile, pdfFile.name);
                fd.append('documento', documento.trim());
                fd.append('caja', JSON.stringify({ page: pagina, ...caja }));
                const r = await axios.post(`${API}/${expedienteId}/firmas-guardadas/${clave}/estampar`, fd, { responseType: 'blob' });
                descargar(r.data, pdfFile.name.replace(/\.pdf$/i, '') + '_firmado.pdf');
                setHecho(`PDF firmado descargado. Queda en el historial: «reutilizada en ${documento.trim()}».`);
            }
            setConfirmar(false);
        } catch (e) {
            setError(await errorDe(e));
        } finally {
            setTrabajando(false);
        }
    };

    const btn = 'min-h-[40px] px-4 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all disabled:opacity-40';

    return createPortal(
        <div className="fixed inset-0 z-[540] bg-black/80 backdrop-blur-sm flex items-center justify-center p-4"
            onMouseDown={e => { if (e.target === e.currentTarget) e.currentTarget.dataset.fondo = '1'; }}
            onMouseUp={e => { if (e.target === e.currentTarget && e.currentTarget.dataset.fondo === '1' && !trabajando) onClose(); e.currentTarget.dataset.fondo = ''; }}>
            <div className="w-full max-w-2xl max-h-[92vh] overflow-y-auto bg-bkg-deep border border-white/10 rounded-2xl p-5 text-white">
                <div className="flex items-start justify-between gap-3 mb-1">
                    <h3 className="text-sm font-black uppercase tracking-widest">Firmas guardadas</h3>
                    <button type="button" onClick={onClose} className="text-white/40 hover:text-white text-lg leading-none">×</button>
                </div>
                <p className="text-[11px] text-white/50 mb-4">
                    El trazo de las firmas hechas con el dedo. Solo para un requerimiento: cada uso queda en el historial del expediente.
                </p>

                {firmas === null && !error && <p className="text-xs text-white/40">Cargando…</p>}
                {firmas && firmas.length === 0 && <p className="text-xs text-white/50">Este expediente no tiene ninguna firma guardada.</p>}

                {firmas && firmas.length > 0 && (
                    <>
                        <div className="grid sm:grid-cols-2 gap-2 mb-4">
                            {firmas.map(f => (
                                <button key={f.clave} type="button" onClick={() => { setClave(f.clave); setConfirmar(false); }}
                                    className={`text-left rounded-xl border p-3 transition-all ${clave === f.clave ? 'border-brand bg-brand/10' : 'border-white/10 bg-white/[0.03] hover:border-white/25'}`}>
                                    <div className="h-16 rounded-lg bg-white flex items-center justify-center mb-2 overflow-hidden">
                                        {previas[f.clave]
                                            ? <img src={previas[f.clave]} alt={`Firma de ${f.firmante}`} className="max-h-14 max-w-full object-contain" />
                                            : <span className="text-[10px] text-black/30">sin vista previa</span>}
                                    </div>
                                    <div className="text-[11px] font-bold">{f.firmante}</div>
                                    <div className="text-[10px] text-white/45">Firmada el {fechaCorta(f.fecha)}{f.documento ? ` · ${f.documento}` : ''}</div>
                                    {f.link && <a href={f.link} target="_blank" rel="noreferrer" onClick={e => e.stopPropagation()} className="text-[10px] text-brand hover:underline">Ver en Drive</a>}
                                </button>
                            ))}
                        </div>

                        <label className="block text-[10px] font-black uppercase tracking-widest text-white/50 mb-1">¿En qué documento se va a usar? *</label>
                        <input value={documento} onChange={e => { setDocumento(e.target.value); setConfirmar(false); }} maxLength={120}
                            placeholder="Ej.: Anexo I corregido · requerimiento LOTE-2026-018"
                            className="w-full mb-4 bg-white/[0.04] border border-white/10 rounded-xl px-3 py-2 text-sm focus:outline-none focus:border-brand/60" />

                        <div className="flex gap-2 mb-3">
                            {[['png', 'Descargar el PNG'], ['pdf', 'Estampar en un PDF']].map(([m, t]) => (
                                <button key={m} type="button" onClick={() => { setModo(m); setConfirmar(false); }}
                                    className={`${btn} border ${modo === m ? 'border-brand text-brand bg-brand/10' : 'border-white/10 text-white/50 hover:text-white'}`}>{t}</button>
                            ))}
                        </div>

                        {modo === 'pdf' && (
                            <div className="mb-4 space-y-3">
                                <input type="file" accept="application/pdf" onChange={e => setPdfFile(e.target.files?.[0] || null)}
                                    className="block w-full text-[11px] text-white/60 file:mr-3 file:rounded-lg file:border-0 file:bg-white/10 file:px-3 file:py-2 file:text-white" />
                                {pdfDoc && (
                                    <div className="flex items-center gap-3 text-[11px] text-white/60">
                                        <span>Página</span>
                                        <select value={pagina} onChange={e => { setPagina(Number(e.target.value)); setCaja(null); }}
                                            className="bg-bkg-deep border border-white/10 rounded-lg px-2 py-1 [color-scheme:dark]">
                                            {Array.from({ length: pdfDoc.numPages }, (_, i) => <option key={i + 1} value={i + 1}>{i + 1}</option>)}
                                        </select>
                                        {caja && (
                                            <>
                                                <span>Ancho</span>
                                                <input type="number" min={40} max={400} value={Math.round(caja.width)}
                                                    onChange={e => { const w = Math.max(40, Number(e.target.value) || CAJA_DEF.w); setCaja(c => ({ ...c, x: c.x + (c.width - w) / 2, width: w, height: w * CAJA_DEF.h / CAJA_DEF.w })); }}
                                                    className="w-20 bg-white/[0.04] border border-white/10 rounded-lg px-2 py-1" />
                                                <span>pt</span>
                                            </>
                                        )}
                                    </div>
                                )}
                                {vista && (
                                    <>
                                        <p className="text-[10px] text-white/45">Pulsa en la página donde va la firma.</p>
                                        <div className="relative mx-auto cursor-crosshair border border-white/10" style={{ maxWidth: '100%', width: vista.wPx }}
                                            onClick={alPulsarPagina}>
                                            <img src={vista.url} alt={`Página ${pagina}`} className="block w-full h-auto select-none" draggable={false} />
                                            {caja && (
                                                <div className="absolute border-2 border-brand/80 bg-brand/10 pointer-events-none flex items-end justify-center"
                                                    style={{
                                                        left: `${(caja.x / vista.wPt) * 100}%`,
                                                        top: `${(1 - (caja.y + caja.height) / vista.hPt) * 100}%`,
                                                        width: `${(caja.width / vista.wPt) * 100}%`,
                                                        height: `${(caja.height / vista.hPt) * 100}%`,
                                                    }}>
                                                    {previas[clave] && <img src={previas[clave]} alt="" className="max-h-[95%] max-w-full object-contain" />}
                                                </div>
                                            )}
                                        </div>
                                    </>
                                )}
                                <p className="text-[10px] text-amber-300/70">
                                    El PDF se reescribe: si ya llevaba una firma electrónica, deja de valer.
                                </p>
                            </div>
                        )}

                        {error && <p className="text-[11px] text-amber-300 mb-3">{error}</p>}
                        {hecho && <p className="text-[11px] text-emerald-400 mb-3">✓ {hecho}</p>}

                        {!confirmar ? (
                            <button type="button" disabled={!listo || trabajando} onClick={() => setConfirmar(true)}
                                className={`${btn} w-full bg-brand text-bkg-deep hover:brightness-110`}>
                                {modo === 'png' ? 'Descargar la firma' : 'Estampar la firma'}
                            </button>
                        ) : (
                            <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3">
                                <p className="text-[11px] text-amber-200 mb-3">
                                    Vas a reutilizar la firma de <b>{firma?.firmante}</b> (firmada el {fechaCorta(firma?.fecha)}) en
                                    «{documento.trim()}». Quedará anotado en el historial con tu nombre. ¿Seguro?
                                </p>
                                <div className="flex gap-2">
                                    <button type="button" disabled={trabajando} onClick={ejecutar} className={`${btn} flex-1 bg-brand text-bkg-deep`}>
                                        {trabajando ? 'Un momento…' : 'Sí, reutilizarla'}
                                    </button>
                                    <button type="button" disabled={trabajando} onClick={() => setConfirmar(false)} className={`${btn} border border-white/15 text-white/60`}>
                                        Cancelar
                                    </button>
                                </div>
                            </div>
                        )}
                    </>
                )}
                {error && !firmas && <p className="text-[11px] text-amber-300">{error}</p>}
            </div>
        </div>,
        document.body,
    );
}

export default FirmasGuardadasModal;
