import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AISLAR_PORTAL } from '../../../../components/aislarPortal';
import { CSS_OPORTUNIDAD_PARTNER } from './estiloOportunidadPartner';

// ─────────────────────────────────────────────────────────────────────────────
// Popup «Aceptar la propuesta» del PARTNER (Fran, 03/12/2026: un partner pide
// poder aceptar él la propuesta y rellenar los datos del cliente). Dos caminos:
//   · La acepta ÉL: abre el MISMO formulario que el cliente (/firma/:id) con
//     `?partner=1`; el backend sella «Aceptada por {partner} en nombre del
//     cliente» con la sesión verificada, no con lo que diga el formulario.
//   · Que la acepte el CLIENTE: volver a mandarle la propuesta (el flujo de
//     siempre) o copiar el enlace para mandárselo él.
// Lo usan la ficha de la oportunidad (ResumenOportunidadPartner) y el listado
// (AdminPanelView). Portaleado a body (regla 29.b), eventos aislados (regla 183),
// Escape cierra, foco atrapado y devuelto.
// ─────────────────────────────────────────────────────────────────────────────

const Ico = ({ d, size = 20 }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICO_FIRMA = <><path d="M4 20h16" /><path d="M14.5 4.5l5 5L9 20H4v-5z" /></>;
const ICO_ENVIAR = <><path d="M21 3L10 14" /><path d="M21 3l-7 18-4-7-7-4z" /></>;

export function AceptarPorPartnerModal({ abierto, onCerrar, urlId, idOportunidad, onEnviarAlCliente, textoEnviar = 'Volver a enviarle la propuesta' }) {
    const dlgRef = useRef(null);
    const primeroRef = useRef(null);
    const [abiertoForm, setAbiertoForm] = useState(false);
    const [copiado, setCopiado] = useState(false);

    const enlace = urlId ? `${window.location.origin}/firma/${encodeURIComponent(urlId)}` : '';

    useEffect(() => {
        if (!abierto) { setAbiertoForm(false); setCopiado(false); return; }
        const antes = document.activeElement;
        const t = setTimeout(() => primeroRef.current?.focus(), 30);
        return () => { clearTimeout(t); try { antes?.focus?.(); } catch { /* ya no está */ } };
    }, [abierto]);

    useEffect(() => {
        if (!abierto) return;
        const onKey = (e) => {
            if (e.key === 'Escape') { e.stopPropagation(); onCerrar(); return; }
            if (e.key !== 'Tab' || !dlgRef.current) return;
            const f = [...dlgRef.current.querySelectorAll('button:not([disabled]),[href],[tabindex]:not([tabindex="-1"])')];
            if (!f.length) return;
            const primero = f[0], ultimo = f[f.length - 1];
            if (e.shiftKey && document.activeElement === primero) { e.preventDefault(); ultimo.focus(); }
            else if (!e.shiftKey && document.activeElement === ultimo) { e.preventDefault(); primero.focus(); }
            else if (!dlgRef.current.contains(document.activeElement)) { e.preventDefault(); primero.focus(); }
        };
        window.addEventListener('keydown', onKey, true);
        const overflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        return () => { window.removeEventListener('keydown', onKey, true); document.body.style.overflow = overflow; };
    }, [abierto, onCerrar]);

    if (!abierto) return null;

    // En otra pestaña: el partner vuelve aquí y recarga. Si el navegador la bloquea,
    // en la misma.
    const abrirFormulario = () => {
        const url = `${enlace}?partner=1`;
        // Sin 'noopener' en los rasgos: con él, window.open devuelve null siempre.
        const w = window.open(url, '_blank');
        if (!w) { window.location.href = url; return; }
        try { w.opener = null; } catch { /* nada */ }
        setAbiertoForm(true);
    };

    const copiar = async () => {
        try { await navigator.clipboard.writeText(enlace); setCopiado(true); setTimeout(() => setCopiado(false), 2500); }
        catch { window.prompt('Copia el enlace:', enlace); }
    };

    return createPortal(
        <div className="po-velo" {...AISLAR_PORTAL}
            onMouseDown={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) e.currentTarget.dataset.fondo = '1'; else delete e.currentTarget.dataset.fondo; }}
            onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget && e.currentTarget.dataset.fondo === '1') onCerrar(); }}>
            <style>{CSS_OPORTUNIDAD_PARTNER}</style>
            <div ref={dlgRef} className="po po-dlg" role="dialog" aria-modal="true" aria-labelledby="po-acep-t">
                <div className="po-filete" />
                <div className="po-in">
                    <div className="po-cab" style={{ flexWrap: 'nowrap' }}>
                        <div>
                            <p className="po-eti">{idOportunidad || 'Propuesta'}</p>
                            <h2 id="po-acep-t" className="po-h1" style={{ fontSize: 30 }}>
                                <span className="po-mark">Aceptar</span> la propuesta
                            </h2>
                            <p className="po-sub">La puedes aceptar tú con los datos de tu cliente o mandársela para que la acepte él.</p>
                        </div>
                        <button type="button" className="po-cerrar" aria-label="Cerrar" onClick={onCerrar}>
                            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
                        </button>
                    </div>

                    {abiertoForm ? (
                        <div className="po-ver cumple">
                            <p className="po-eti" style={{ color: 'var(--verde)' }}>Formulario abierto en otra pestaña</p>
                            <p className="tit">Rellénalo con los datos de tu cliente</p>
                            <p style={{ marginTop: 6, fontSize: 13.5, color: '#3f4a1f' }}>
                                Al pulsar «Aceptar» al final del formulario, la propuesta queda aceptada y se abre el expediente. Luego vuelve aquí.
                            </p>
                        </div>
                    ) : (
                        <>
                            <button ref={primeroRef} type="button" className="po-elige yo" onClick={abrirFormulario} disabled={!urlId}>
                                <span className="po-elige-ico"><Ico d={ICO_FIRMA} /></span>
                                <span>
                                    <b>La acepto yo, con los datos del cliente</b>
                                    <small>Se abre el mismo formulario que ve el cliente: sus datos, DNI, cuenta y documentos.</small>
                                </span>
                            </button>
                            <button type="button" className="po-elige" onClick={() => { onCerrar(); onEnviarAlCliente?.(); }} disabled={!onEnviarAlCliente}>
                                <span className="po-elige-ico"><Ico d={ICO_ENVIAR} /></span>
                                <span>
                                    <b>Que la acepte el cliente</b>
                                    <small>{textoEnviar}: le llega con el enlace para aceptarla él.</small>
                                </span>
                            </button>
                            {enlace && (
                                <p className="po-nota" style={{ margin: '-4px 0 0', textAlign: 'center' }}>
                                    ¿Se lo mandas tú por WhatsApp?{' '}
                                    <button type="button" className="po-link" onClick={copiar}>{copiado ? 'Enlace copiado' : 'Copiar el enlace de aceptación'}</button>
                                </p>
                            )}
                        </>
                    )}

                    <div className="po-saber">
                        <p className="po-eti" style={{ color: '#5c4100' }}>Si la aceptas tú</p>
                        <ul className="po-lista" style={{ color: '#3d2c00' }}>
                            <li>Hazlo <strong>con el visto bueno de tu cliente</strong>: al aceptarla se abre su expediente y le escribimos para pedirle lo que falte.</li>
                            <li>Queda registrado que <strong>la has aceptado tú en su nombre</strong>.</li>
                        </ul>
                    </div>

                    {abiertoForm && (
                        <div className="po-acciones">
                            <button type="button" className="po-btn2" onClick={abrirFormulario}>Abrirlo otra vez</button>
                            <button type="button" className="po-btn" onClick={() => window.location.reload()}>Ya la he aceptado</button>
                        </div>
                    )}
                </div>
            </div>
        </div>,
        document.body
    );
}
