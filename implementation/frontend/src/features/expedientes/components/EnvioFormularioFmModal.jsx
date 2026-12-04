import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { SendActionOverlay } from '../../../components/SendActionOverlay';
import { clienteContacts, defaultContactIds, phoneValid } from '../utils/docContacts';
import { nombreSaludo } from '../../../utils/nombres.js';
import { mensajeFormularioFm, VIDEO_FM_RUTA } from '../logic/convenioFm';

// ─── Enviar el FORMULARIO «¿te interesa el factor multiplicador?» (regla 267) ──
// Fran (03/12/2026): «quiero tener de alguna manera un control y saber de los que
// se han ido enviando ya a los clientes». Se abre desde el panel «Vía FM».
//
// · Dos modos:
//   - `whatsapp`: el texto se ENSEÑA entero, se puede retocar y sale con «Enviar»
//     (overlay de envío de la casa) a los contactos marcados. Tras salir, se APUNTA.
//   - `apuntar`: el enlace ya salió por fuera (WhatsApp desde el móvil, email…):
//     solo se apunta a quién y por dónde. No envía nada.
// · Lo apuntado va a `via_fm_formulario.envios` + historial
//   (POST /:id/via-fm/formulario/envio) y es lo que lee la lista «Formularios FM».

const CANALES = [{ v: 'whatsapp', l: 'WhatsApp' }, { v: 'email', l: 'Email' }, { v: 'otro', l: 'Otro' }];

export function EnvioFormularioFmModal({ isOpen, modo = 'whatsapp', onClose, expediente, expedienteId, formulario, onApuntado }) {
    const cli = expediente?.clientes || {};
    const contactos = useMemo(() => clienteContacts(cli).filter((c) => phoneValid(c.phone)), [cli]);
    const [marcados, setMarcados] = useState([]);
    const [texto, setTexto] = useState('');
    const [tocado, setTocado] = useState(false);
    const [overlay, setOverlay] = useState({ phase: null });
    // Modo «apuntar»
    const [canal, setCanal] = useState('whatsapp');
    const [aQuien, setAQuien] = useState('');
    const [apuntando, setApuntando] = useState(false);
    const [errorApuntar, setErrorApuntar] = useState(null);
    // El vídeo que lo explica (Fran, 04/12/2026: «mandar el vídeo que hemos hecho»). Va
    // en la MISMA llamada que el texto (send-media con el texto de caption): el servicio
    // manda el texto aparte, espera su ACK y después el vídeo, así que nunca llega antes.
    const [conVideo, setConVideo] = useState(true);
    const urlVideo = useMemo(() => {
        try { return formulario?.url ? `${new URL(formulario.url).origin}${VIDEO_FM_RUTA}` : null; } catch { return null; }
    }, [formulario?.url]);

    const borrador = (ids, video = conVideo) => {
        const elegidos = contactos.filter((c) => ids.includes(c.id));
        const saludos = [...new Set(elegidos.map((c) => nombreSaludo(c.saludo || c.label)).filter(Boolean))];
        return mensajeFormularioFm({
            saludo: saludos.join(' y '),
            numero: expediente?.numero_expediente || '',
            oferta: formulario?.oferta || null,
            url: formulario?.url || '',
            tercero: elegidos.length > 0 && elegidos.every((c) => c.tercero),
            conVideo: video && !!urlVideo,
        });
    };

    useEffect(() => {
        if (!isOpen) return;
        const ids = defaultContactIds('cliente', cli, null).filter((id) => contactos.some((c) => c.id === id));
        const inicial = ids.length ? ids : contactos.slice(0, 1).map((c) => c.id);
        setMarcados(inicial);
        setConVideo(true);
        setTexto(borrador(inicial, true));
        setTocado(false);
        setOverlay({ phase: null });
        setCanal('whatsapp');
        setAQuien(contactos.filter((c) => inicial.includes(c.id)).map((c) => c.label).join(', '));
        setErrorApuntar(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    if (!isOpen) return null;

    const apuntar = (envio) => axios.post(`/api/expedientes/${expedienteId}/via-fm/formulario/envio`, envio);

    const marcar = (id) => {
        const ids = marcados.includes(id) ? marcados.filter((x) => x !== id) : [...marcados, id];
        setMarcados(ids);
        if (!tocado) setTexto(borrador(ids));
    };

    const cambiarVideo = (v) => {
        setConVideo(v);
        if (!tocado) setTexto(borrador(marcados, v));
    };
    const mandaVideo = conVideo && !!urlVideo;

    const destinos = contactos.filter((c) => marcados.includes(c.id));
    const sinEnlace = !formulario?.url;
    const enlaceFuera = !sinEnlace && !texto.includes(formulario.url);
    const puedeEnviar = !sinEnlace && destinos.length > 0 && texto.trim() && overlay.phase !== 'sending';

    const enviar = async () => {
        if (!puedeEnviar) return;
        setOverlay({ phase: 'sending' });
        const items = [];
        const fallos = [];
        const salieron = [];
        for (const c of destinos) {
            try {
                if (mandaVideo) {
                    await axios.post('/api/whatsapp/send-media', {
                        phone: c.phone, caption: texto, asDocument: false,
                        media: { url: urlVideo, mimetype: 'video/mp4', filename: 'factor-multiplicador.mp4' },
                    }, { timeout: 180000 });
                } else {
                    await axios.post('/api/whatsapp/send-text', { phone: c.phone, message: texto }, { timeout: 60000 });
                }
                items.push(`WhatsApp${mandaVideo ? ' y vídeo' : ''} · ${c.label}${c.sublabel ? ` (${c.sublabel.toLowerCase()})` : ''}`);
                salieron.push(c.label);
            } catch (e) {
                // Con vídeo, el texto pudo salir antes de fallar el vídeo: que se mire el chat antes de repetir.
                fallos.push(`${c.label}: ${e.response?.data?.error || e.message}${mandaVideo ? ' (mira el chat: el texto pudo salir sin el vídeo)' : ''}`);
            }
        }
        if (!salieron.length) {
            setOverlay({ phase: 'done', ok: false, errorText: fallos.join(' · ') || 'No se ha enviado' });
            return;
        }
        fallos.forEach((f) => items.push({ texto: `No ha salido a ${f}`, tono: 'aviso' }));
        // El envío ya salió: apuntarlo es lo que deja verlo en la lista de formularios.
        try {
            const { data } = await apuntar({ canal: 'whatsapp', a: salieron });
            onApuntado?.(data);
            items.push({ texto: 'Apuntado en el seguimiento de formularios FM y en el historial.', tono: 'ok' });
        } catch (e) {
            items.push({ texto: `Ha salido, pero NO se ha apuntado: ${e.response?.data?.error || e.message}. Usa «Apuntar envío».`, tono: 'aviso' });
        }
        items.push({ texto: 'Si contesta que sí, el expediente pasa solo a la vía FM.', tono: 'info' });
        setOverlay({ phase: 'done', ok: true, items });
    };

    const guardarApunte = async () => {
        setApuntando(true);
        setErrorApuntar(null);
        try {
            const a = aQuien.split(',').map((s) => s.trim()).filter(Boolean);
            const { data } = await apuntar({ canal, a });
            onApuntado?.(data);
            onClose?.();
        } catch (e) {
            setErrorApuntar(e.response?.data?.error || e.message);
        } finally {
            setApuntando(false);
        }
    };

    const titulo = modo === 'apuntar' ? 'Apuntar envío del formulario' : 'Enviar el formulario FM';

    return createPortal(
        <div className="fixed inset-0 z-[540] flex items-center justify-center max-md:items-end bg-black/70 backdrop-blur-sm p-4 max-md:p-0">
            <div className="bg-bkg-deep border border-white/10 rounded-2xl max-md:rounded-b-none max-md:rounded-t-3xl w-full max-w-lg shadow-2xl flex flex-col max-h-[92vh]">
                <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.06] shrink-0">
                    <div className="min-w-0">
                        <h3 className="text-sm font-black text-white uppercase tracking-widest">{titulo}</h3>
                        <p className="text-[10px] text-white/40 normal-case mt-1 leading-snug">
                            {expediente?.numero_expediente} · «¿te interesa el factor multiplicador?»
                        </p>
                    </div>
                    <button type="button" onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-white/5 text-white/40">✕</button>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {sinEnlace && (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-4 py-3 text-[11px] text-amber-300 normal-case leading-snug">
                            El formulario aún no está preparado: pulsa «Preparar enlace» en el panel.
                        </div>
                    )}

                    {modo === 'apuntar' ? (
                        <>
                            <p className="text-[11px] text-white/50 normal-case leading-snug">
                                Para cuando el enlace ya salió por fuera de la app. No se envía nada: solo queda apuntado (cuándo, por dónde y a quién) en el seguimiento y en el historial.
                            </p>
                            <div>
                                <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-1.5">Por dónde</div>
                                <div className="flex bg-bkg-elevated p-1 rounded-xl border border-white/5 w-fit">
                                    {CANALES.map((o) => (
                                        <button key={o.v} type="button" onClick={() => setCanal(o.v)}
                                            className={`px-3 py-1.5 rounded-lg text-[11px] font-black transition-all ${canal === o.v ? 'bg-brand text-black shadow' : 'text-white/30 hover:text-white/60'}`}>
                                            {o.l}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div>
                                <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-1.5">A quién (separado por comas)</div>
                                <input value={aQuien} onChange={(e) => setAQuien(e.target.value)}
                                    className="w-full bg-bkg-elevated border border-white/10 rounded-xl px-3 py-2 text-white text-sm focus:border-brand focus:outline-none normal-case" />
                            </div>
                            {errorApuntar && <p className="text-[11px] text-amber-300 normal-case">{errorApuntar}</p>}
                        </>
                    ) : (
                        <>
                            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                                <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-2">Para (WhatsApp)</div>
                                {contactos.length === 0 && <p className="text-[11px] text-amber-300 normal-case">El cliente no tiene ningún teléfono: complétalo en su ficha.</p>}
                                <div className="space-y-1.5">
                                    {contactos.map((c) => (
                                        <label key={c.id} className="flex items-center gap-3 cursor-pointer">
                                            <input type="checkbox" className="accent-[#f59e0b] w-4 h-4" checked={marcados.includes(c.id)} onChange={() => marcar(c.id)} />
                                            <span className="text-[12px] text-white normal-case">{c.label}</span>
                                            <span className="text-[10px] text-white/35 normal-case">{c.sublabel} · {c.phone}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                            {(formulario?.envios?.length || 0) > 0 && (
                                <p className="text-[11px] text-amber-300 normal-case leading-snug">
                                    Ya se le mandó {formulario.envios.length === 1 ? 'una vez' : `${formulario.envios.length} veces`} (la última el {String(formulario.envios[formulario.envios.length - 1].at).slice(0, 10).split('-').reverse().join('/')}). Esto sería un recordatorio.
                                </p>
                            )}
                            {urlVideo && (
                                <label className="flex items-center gap-3 cursor-pointer rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                                    <input type="checkbox" className="accent-[#f59e0b] w-4 h-4" checked={conVideo} onChange={(e) => cambiarVideo(e.target.checked)} />
                                    <span className="text-[12px] text-white normal-case">Mandar también el vídeo que lo explica</span>
                                    <a href={urlVideo} target="_blank" rel="noreferrer" className="ml-auto text-[10px] text-brand normal-case hover:underline">verlo</a>
                                </label>
                            )}
                            <div>
                                <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-1.5">Mensaje (editable)</div>
                                <textarea value={texto} rows={11} onChange={(e) => { setTexto(e.target.value); setTocado(true); }}
                                    className="w-full rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2.5 text-[12px] text-white/85 font-mono leading-relaxed normal-case focus:outline-none focus:border-brand/50" />
                                {enlaceFuera && <p className="text-[11px] text-amber-300 normal-case mt-1">El mensaje ya no lleva el enlace del formulario.</p>}
                            </div>
                        </>
                    )}
                </div>

                <div className="px-5 py-4 border-t border-white/[0.06] shrink-0 flex gap-2">
                    <button type="button" onClick={onClose}
                        className="min-h-[44px] px-4 rounded-xl border border-white/10 text-[10px] font-black uppercase tracking-widest text-white/40 hover:text-white">
                        Ahora no
                    </button>
                    {modo === 'apuntar' ? (
                        <button type="button" onClick={guardarApunte} disabled={sinEnlace || apuntando}
                            className="flex-1 min-h-[44px] px-4 rounded-xl bg-brand text-bkg-deep text-[10px] font-black uppercase tracking-widest hover:bg-brand-700 transition-colors disabled:opacity-40">
                            {apuntando ? 'Apuntando…' : 'Apuntar envío'}
                        </button>
                    ) : (
                        <button type="button" onClick={enviar} disabled={!puedeEnviar}
                            className="flex-1 min-h-[44px] px-4 rounded-xl bg-brand text-bkg-deep text-[10px] font-black uppercase tracking-widest hover:bg-brand-700 transition-colors disabled:opacity-40">
                            Enviar por WhatsApp
                        </button>
                    )}
                </div>
            </div>

            <SendActionOverlay
                phase={overlay.phase}
                ok={overlay.ok}
                items={overlay.items}
                errorText={overlay.errorText}
                subtitle={expediente?.numero_expediente || ''}
                sendingTitle="Enviando el formulario…"
                okTitle="Formulario enviado"
                errorTitle="No se ha enviado"
                onClose={() => { const ok = overlay.ok; setOverlay({ phase: null }); if (ok) onClose?.(); }}
            />
        </div>,
        document.body,
    );
}

export default EnvioFormularioFmModal;
