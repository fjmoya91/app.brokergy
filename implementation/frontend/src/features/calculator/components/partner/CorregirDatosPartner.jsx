import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CSS_OPORTUNIDAD_PARTNER } from './estiloOportunidadPartner';

// ─────────────────────────────────────────────────────────────────────────────
// «Corregir datos» del PARTNER (Fran, 17/11/2026: «falta por mejorar la pantalla
// de si los datos no están bien»). El formulario es el de SIEMPRE (`CalculatorForm`,
// el mismo cálculo y los mismos campos que ve el equipo interno, recortados para
// el partner), con `.theme-light`, que remapea sus clases oscuras al tema claro.
//
// Desde el 03/12/2026 («que salga un botón EDITAR sobre vivienda, caldera,
// presupuesto… y que no haya que hacer tanto scroll»), con cifras ya calculadas va
// en una VENTANA por apartados: cada «Editar» de la ficha abre el suyo, con
// pestañas para pasar a otro y el bono en vivo al pie. Sin cifras todavía (la
// oportunidad a medio dar de alta), sigue en la página y entero.
//
// ⚠️ El formulario es UNA sola instancia: la ventana se portalea SIEMPRE a body
// (regla 29.b) y, cerrada, se oculta con `display:none` en vez de desmontarse. Al
// montar, el formulario siembra entradas (SCOP, U por año, comisión del partner):
// montarlo cada vez que se abre podría tocar datos sin que nadie los cambie.
// ─────────────────────────────────────────────────────────────────────────────

// `ayuda`: una línea bajo las pestañas que dice QUÉ se cambia ahí, en palabras del
// instalador (03/12/2026: «optimiza al máximo la ventana, pero hiper intuitiva»).
export const SECCIONES_PARTNER = [
    { k: 'vivienda', t: 'Vivienda', titulo: 'La vivienda', ayuda: 'Superficie, año y tipo de casa. Con esto se calcula lo que gasta en calefacción.' },
    { k: 'caldera', t: 'Caldera', titulo: 'La caldera de hoy', ayuda: 'La caldera que se quita y cómo calienta hoy la casa.' },
    { k: 'instala', t: 'Equipo nuevo', corto: 'Equipo', titulo: 'Lo que se instala', ayuda: 'La aerotermia que pones y si también da el agua caliente.' },
    { k: 'presupuesto', t: 'Presupuesto', corto: 'Precio', titulo: 'El presupuesto', ayuda: 'Lo que cuesta la obra y a nombre de quién está la vivienda.' },
];

const ICO_GUARDAR = <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M19 21H5a2 2 0 01-2-2V5a2 2 0 012-2h11l5 5v11a2 2 0 01-2 2z" /><path d="M17 21v-8H7v8M7 3v5h8" /></svg>;
const ICO_X = <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>;

// Pie: el bono en vivo (y, con cambios sin guardar, lo que era antes) y UN botón
// naranja. En la ventana, «Guardar y cerrar» hace las dos cosas; en la página,
// «Guardar cambios».
function Pie({ sinGuardar, onListo, onGuardar, bonoTexto, bonoAntes = null, textoGuardar = 'Guardar cambios' }) {
    return (
        <div className="po-corr-pie">
            <p className="po-corr-estado" aria-live="polite">
                {bonoTexto
                    ? <span className="po-corr-bono">
                        <small>Tu cliente recibe{bonoAntes && <> · antes <s className="po-corr-antes">{bonoAntes}</s></>}</small>{bonoTexto}
                    </span>
                    : null}
                <span className="po-corr-guardado">
                    {sinGuardar ? <><span className="po-punto" aria-hidden="true" />Sin guardar</> : 'Todo guardado'}
                </span>
            </p>
            {/* Sin cambios, solo «Listo»; con cambios, el naranja. Cerrar no pierde nada:
                lo cambiado sigue en pantalla y el aviso de la página lo dice. */}
            <div className={`po-corr-bts${sinGuardar && onGuardar ? '' : ' solo'}`}>
                {onListo && <button type="button" className="po-btn2" onClick={onListo}>{sinGuardar ? 'Cerrar' : 'Listo'}</button>}
                {onGuardar && sinGuardar && (
                    <button type="button" className="po-btn po-btn-ico" onClick={onGuardar}>
                        {ICO_GUARDAR}{textoGuardar}
                    </button>
                )}
            </div>
        </div>
    );
}

export function CorregirDatosPartner({
    children, conCifras = true, sinGuardar = false, onListo, onGuardar,
    // ventana por apartados (con cifras)
    modal = false, abierto = false, seccion = 'vivienda', onSeccion, bonoTexto = null,
}) {
    const cajaRef = useRef(null);
    const fondoDown = useRef(false);
    // El bono de lo GUARDADO, para enseñar «antes» mientras hay cambios sin guardar.
    const bonoGuardado = useRef(bonoTexto);
    if (!sinGuardar) bonoGuardado.current = bonoTexto;
    const bonoAntes = sinGuardar && bonoGuardado.current && bonoGuardado.current !== bonoTexto ? bonoGuardado.current : null;
    // «Guardar y cerrar»: el guardado pasa por la confirmación de siempre; la ventana
    // se cierra cuando de verdad queda guardado. Si se cancela, sigue abierta.
    const [cerrarAlGuardar, setCerrarAlGuardar] = useState(false);
    useEffect(() => {
        if (cerrarAlGuardar && !sinGuardar) { setCerrarAlGuardar(false); onListo?.(); }
    }, [cerrarAlGuardar, sinGuardar, onListo]);
    useEffect(() => { if (!abierto) setCerrarAlGuardar(false); }, [abierto]);

    // Esc cierra; al abrir o cambiar de apartado, la ventana vuelve arriba.
    useEffect(() => {
        if (!modal || !abierto) return undefined;
        const tecla = (e) => { if (e.key === 'Escape' && onListo) onListo(); };
        document.addEventListener('keydown', tecla);
        return () => document.removeEventListener('keydown', tecla);
    }, [modal, abierto, onListo]);
    useEffect(() => {
        if (modal && abierto && cajaRef.current) cajaRef.current.scrollTop = 0;
    }, [modal, abierto, seccion]);

    if (!modal) {
        return (
            <section className="po po-corregir" aria-labelledby="po-corr-t">
                <style>{CSS_OPORTUNIDAD_PARTNER}</style>
                <div className="po-filete" />
                <div className="po-in">
                    <div className="po-cab" style={{ flexWrap: 'nowrap' }}>
                        <div>
                            <p className="po-eti">{conCifras ? 'Corregir datos' : 'Datos de la vivienda'}</p>
                            <h2 id="po-corr-t" className="po-h1" style={{ fontSize: 'clamp(26px,5vw,34px)' }}>
                                {conCifras ? <>Cambia los <span className="po-mark">datos</span> aquí</> : <>Completa los <span className="po-mark">datos</span> de la vivienda</>}
                            </h2>
                            <p className="po-sub">
                                {conCifras
                                    ? 'Las cifras de arriba se recalculan solas. Al terminar, guarda.'
                                    : 'Con la vivienda, la caldera de hoy y el equipo nuevo sale el bono.'}
                            </p>
                        </div>
                        {onListo && (
                            <button type="button" className="po-cerrar" aria-label="Cerrar la corrección de datos" onClick={onListo}>{ICO_X}</button>
                        )}
                    </div>
                    <div className="theme-light po-form">{children}</div>
                    {conCifras && (onGuardar || onListo) && <Pie sinGuardar={sinGuardar} onListo={onListo} onGuardar={onGuardar} />}
                </div>
            </section>
        );
    }

    const actual = SECCIONES_PARTNER.find((s) => s.k === seccion) || SECCIONES_PARTNER[0];
    return createPortal(
        <div
            className="po-velo po-editar-velo"
            style={{ display: abierto ? undefined : 'none' }}
            aria-hidden={!abierto}
            // Se cierra por el fondo solo si el clic EMPIEZA y ACABA en el fondo (regla 183).
            onMouseDown={(e) => { fondoDown.current = e.target === e.currentTarget; }}
            onClick={(e) => { if (fondoDown.current && e.target === e.currentTarget && onListo) onListo(); fondoDown.current = false; }}
        >
            <style>{CSS_OPORTUNIDAD_PARTNER}</style>
            <section ref={cajaRef} className="po po-dlg po-corregir po-editar" role="dialog" aria-modal="true" aria-labelledby="po-corr-t">
                <div className="po-filete" />
                <div className="po-in">
                    {/* Cabecera en UNA fila: las pestañas son el título (el apartado elegido
                        se ve marcado) y la X; debajo, una línea de qué se cambia aquí. */}
                    <h2 id="po-corr-t" className="po-sr">Editar: {actual.titulo}</h2>
                    <div className="po-editar-cab">
                        <div className="po-pestanas" role="tablist" aria-label="Qué quieres cambiar">
                            {SECCIONES_PARTNER.map((s) => (
                                <button key={s.k} type="button" role="tab" aria-selected={s.k === actual.k} aria-label={s.t}
                                    className={s.k === actual.k ? 'on' : ''} onClick={() => onSeccion?.(s.k)}>
                                    {s.corto ? <><span className="largo">{s.t}</span><span className="corto">{s.corto}</span></> : s.t}
                                </button>
                            ))}
                        </div>
                        {onListo && (
                            <button type="button" className="po-cerrar" aria-label="Cerrar" onClick={onListo}>{ICO_X}</button>
                        )}
                    </div>
                    <p className="po-editar-ayuda">{actual.ayuda}</p>
                    <div className="theme-light po-form">{children}</div>
                    <Pie
                        sinGuardar={sinGuardar} onListo={onListo} bonoTexto={bonoTexto} bonoAntes={bonoAntes}
                        textoGuardar="Guardar y cerrar"
                        onGuardar={onGuardar ? () => { setCerrarAlGuardar(true); onGuardar(); } : undefined}
                    />
                </div>
            </section>
        </div>,
        document.body
    );
}
