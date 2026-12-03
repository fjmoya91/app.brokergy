import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { SendActionOverlay } from '../../../components/SendActionOverlay';

// ─── Papeles del propietario para REGISTRAR el CEE en su comunidad (regla 255) ──
// Valencia (IVACE): delegación + acta de visita; Andalucía (Junta): Anexo II. Con
// su DNI, obligatorio. El backend decide la comunidad (por la dirección de la
// INSTALACIÓN), los documentos que faltan, el destinatario (el CLIENTE, por WhatsApp
// y por email; el instalador solo si el cliente no tiene teléfono) y el texto: aquí se ENSEÑA entero,
// se puede retocar el texto y el teléfono, y sale con «Enviar» y el overlay de la casa.

export function RegistroCcaaModal({ isOpen, onClose, expediente }) {
    const id = expediente?.id;
    const [estado, setEstado] = useState(null);
    const [error, setError] = useState(null);
    const [texto, setTexto] = useState('');
    const [tlf, setTlf] = useState('');
    // Con OTRO teléfono no se sabe quién es: el texto se rehace sin el saludo del
    // elegido y en tercera persona, salvo que se marque que es el propietario.
    const [saludo, setSaludo] = useState('');
    const [para, setPara] = useState('otro');
    const [textoTocado, setTextoTocado] = useState(false);
    const [overlay, setOverlay] = useState({ phase: null });

    useEffect(() => {
        if (!isOpen || !id) return;
        setEstado(null); setError(null); setOverlay({ phase: null });
        setSaludo(''); setPara('otro'); setTextoTocado(false);
        axios.get(`/api/expedientes/${id}/registro-ccaa`)
            .then(({ data }) => {
                setEstado(data);
                setTexto(data.mensaje || '');
                setTlf(data.destinatario?.tlfs?.[0] || '');
            })
            .catch((e) => setError(e.response?.data?.error || e.message));
    }, [isOpen, id]);

    const dest = estado?.destinatario;
    const original = dest?.tlfs?.[0] || '';
    const ult9 = (t) => String(t || '').replace(/\D/g, '').slice(-9);
    const otroTlf = !!estado?.ok && ult9(tlf).length === 9 && ult9(tlf) !== ult9(original);

    // Rehace el borrador (en seco) al cambiar de teléfono, saludo o destinatario,
    // mientras el texto no se haya retocado a mano.
    useEffect(() => {
        if (!isOpen || !id || !estado?.ok || textoTocado) return;
        if (!otroTlf) { setTexto(estado.mensaje || ''); return; }
        const t = setTimeout(() => {
            axios.post(`/api/expedientes/${id}/registro-ccaa/enviar`, {
                dry_run: true, tlf, saludo, para: para === 'propietario' ? 'propietario' : null,
            }).then(({ data }) => { if (data?.mensaje) setTexto(data.mensaje); }).catch(() => {});
        }, 400);
        return () => clearTimeout(t);
    }, [isOpen, id, estado, otroTlf, tlf, saludo, para, textoTocado]);

    if (!isOpen) return null;

    const noProcede = estado && estado.ok === false;
    const conTlf = /\d{9}/.test(tlf.replace(/\D/g, ''));
    const puedeEnviar = estado?.ok && texto.trim() && (conTlf || !!dest?.email) && overlay.phase !== 'sending';

    const enviar = async () => {
        if (!puedeEnviar) return;
        setOverlay({ phase: 'sending' });
        try {
            const { data } = await axios.post(`/api/expedientes/${id}/registro-ccaa/enviar`, {
                texto, tlf: tlf !== original ? tlf : null,
                saludo: otroTlf ? saludo : null, para: otroTlf && para === 'propietario' ? 'propietario' : null,
            }, { timeout: 60000 });
            if (!data.ok) throw new Error(data.detalle || data.motivo || 'No se ha enviado');
            setOverlay({
                phase: 'done', ok: true,
                items: [
                    ...(data.enviados?.length ? [otroTlf
                        ? `WhatsApp · ${saludo.trim() || (para === 'propietario' ? 'propietario' : 'otra persona')} (${tlf.trim()})`
                        : `WhatsApp · ${dest?.tipo === 'instalador' ? `instalador ${dest?.nombre || ''}` : dest?.nombre || 'cliente'}`.trim()] : []),
                    ...(data.email ? [`Email · ${data.email}`] : []),
                    { texto: 'Lo firmado llegará a «1. CEE / CEE INICIAL» con el DNI, y te avisaremos por WhatsApp.', tono: 'info' },
                ],
            });
        } catch (e) {
            setOverlay({ phase: 'done', ok: false, errorText: e.response?.data?.detalle || e.response?.data?.error || e.message });
        }
    };

    return createPortal(
        <div className="fixed inset-0 z-[540] flex items-center justify-center max-md:items-end bg-black/70 backdrop-blur-sm p-4 max-md:p-0">
            <div className="bg-bkg-deep border border-white/10 rounded-2xl max-md:rounded-b-none max-md:rounded-t-3xl w-full max-w-lg shadow-2xl flex flex-col max-h-[92vh]">
                <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-white/[0.06] shrink-0">
                    <div className="min-w-0">
                        <h3 className="text-sm font-black text-white uppercase tracking-widest">Firmas para el registro del CEE</h3>
                        <p className="text-[10px] text-white/40 normal-case mt-1 leading-snug">
                            {expediente?.numero_expediente}{estado?.comunidad ? ` · ${estado.comunidad.nombre} (${estado.comunidad.organismo})` : ''}
                        </p>
                    </div>
                    <button type="button" onClick={onClose} className="w-9 h-9 flex items-center justify-center rounded-xl hover:bg-white/5 text-white/40">✕</button>
                </div>

                <div className="flex-1 overflow-y-auto p-5 space-y-4">
                    {!estado && !error && <p className="text-[12px] text-white/50 normal-case">Cargando…</p>}
                    {error && <p className="text-[12px] text-red-300 normal-case">{error}</p>}
                    {noProcede && (
                        <div className="rounded-xl border border-white/10 bg-white/[0.03] px-4 py-3 text-[12px] text-white/70 normal-case leading-snug">
                            {estado.detalle || estado.motivo}
                        </div>
                    )}
                    {estado?.docs?.length > 0 && (
                        <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 space-y-1.5">
                            <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-1">Documentos</div>
                            {estado.docs.map((d) => (
                                <div key={d.clave} className="flex items-center justify-between gap-3 text-[12px] normal-case">
                                    <span className="text-white">{d.titulo}</span>
                                    <span className={d.firmado ? 'text-emerald-400' : d.omitido ? 'text-white/40' : d.problema ? 'text-amber-300' : 'text-white/45'}>
                                        {d.firmado ? 'Firmado' : d.omitido ? 'Ya lo tenemos' : d.problema ? 'No se puede generar' : 'Pendiente'}
                                    </span>
                                </div>
                            ))}
                            {estado.docs.filter((d) => d.problema).map((d) => (
                                <p key={`p-${d.clave}`} className="text-[11px] text-amber-300 normal-case">⚠ {d.corto}: {d.problema}</p>
                            ))}
                            {estado.faltanDatos?.length > 0 && (
                                <p className="text-[11px] text-amber-300 normal-case">⚠ Falta {estado.faltanDatos.join(', ')}: los documentos saldrían con esa casilla en blanco.</p>
                            )}
                            {estado.enviado_at && (
                                <p className="text-[11px] text-white/45 normal-case">Ya se envió el {new Date(estado.enviado_at).toLocaleString('es-ES')}.</p>
                            )}
                            <a href={estado.enlace} target="_blank" rel="noreferrer" className="inline-block text-[11px] text-brand underline underline-offset-2 normal-case">Abrir la página de firma</a>
                        </div>
                    )}

                    {estado?.ok && (
                        <>
                            <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3">
                                <div className="text-[9px] font-black text-white/50 uppercase tracking-widest mb-2">Para (WhatsApp)</div>
                                <p className="text-[11px] text-white/55 normal-case mb-2">
                                    {dest?.tipo === 'instalador' ? `Instalador: ${dest.nombre} (contacto comercial) — el cliente no tiene teléfono`
                                        : dest?.tipo === 'cliente' && dest.tlfs?.length ? `Cliente: ${dest.nombre}`
                                            : 'Nadie con teléfono: escribe uno.'}
                                </p>
                                {dest?.email && (
                                    <p className="text-[11px] text-white/55 normal-case mb-2">
                                        Y por email al cliente: <span className="text-white/80">{dest.email.to}</span>
                                    </p>
                                )}
                                <input value={tlf} onChange={(e) => setTlf(e.target.value)} placeholder="Teléfono"
                                    className="w-full rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2 text-[12px] text-white normal-case focus:outline-none focus:border-brand/50" />
                                {otroTlf && (
                                    <div className="mt-3 space-y-2">
                                        <p className="text-[11px] text-white/55 normal-case leading-snug">
                                            Otro teléfono{dest?.nombre ? ` (no el de ${dest.nombre})` : ''}: ¿quién lo recibe?
                                        </p>
                                        <div className="flex gap-2">
                                            {[['otro', 'Se lo pasa al propietario'], ['propietario', 'Es el propietario']].map(([v, l]) => (
                                                <button key={v} type="button" onClick={() => setPara(v)}
                                                    className={`flex-1 min-h-[36px] px-2 rounded-xl border text-[11px] normal-case ${para === v ? 'border-brand/60 bg-brand/10 text-white' : 'border-white/10 text-white/50 hover:text-white'}`}>
                                                    {l}
                                                </button>
                                            ))}
                                        </div>
                                        <input value={saludo} onChange={(e) => setSaludo(e.target.value)} placeholder="Nombre para el saludo (opcional)"
                                            className="w-full rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2 text-[12px] text-white normal-case focus:outline-none focus:border-brand/50" />
                                    </div>
                                )}
                            </div>
                            <div>
                                <div className="flex items-center justify-between gap-2 mb-1.5">
                                    <div className="text-[9px] font-black text-white/50 uppercase tracking-widest">Mensaje (editable)</div>
                                    {textoTocado && (
                                        <button type="button" onClick={() => setTextoTocado(false)}
                                            className="text-[10px] text-brand underline underline-offset-2 normal-case">Rehacer el texto</button>
                                    )}
                                </div>
                                {textoTocado && otroTlf && (
                                    <p className="text-[11px] text-amber-300 normal-case mb-1.5">Has retocado el texto: revisa que el saludo y el «tú/él» van con este teléfono.</p>
                                )}
                                <textarea value={texto} rows={11} onChange={(e) => { setTexto(e.target.value); setTextoTocado(true); }}
                                    className="w-full rounded-xl bg-white/[0.03] border border-white/10 px-3 py-2.5 text-[12px] text-white/85 font-mono leading-relaxed normal-case focus:outline-none focus:border-brand/50" />
                            </div>
                        </>
                    )}
                </div>

                <div className="px-5 py-4 border-t border-white/[0.06] shrink-0 flex gap-2">
                    <button type="button" onClick={onClose}
                        className="min-h-[44px] px-4 rounded-xl border border-white/10 text-[10px] font-black uppercase tracking-widest text-white/40 hover:text-white">
                        Cerrar
                    </button>
                    {estado?.ok && (
                        <button type="button" onClick={enviar} disabled={!puedeEnviar}
                            className="flex-1 min-h-[44px] px-4 rounded-xl bg-brand text-bkg-deep text-[10px] font-black uppercase tracking-widest hover:bg-brand-700 transition-colors disabled:opacity-40">
                            {conTlf && dest?.email ? 'Enviar por WhatsApp y email' : conTlf ? 'Enviar por WhatsApp' : 'Enviar por email'}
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
                sendingTitle="Enviando el enlace de firma…"
                okTitle="Enlace enviado"
                errorTitle="No se ha enviado"
                onClose={() => { const ok = overlay.ok; setOverlay({ phase: null }); if (ok) onClose?.(); }}
            />
        </div>,
        document.body,
    );
}

export default RegistroCcaaModal;
