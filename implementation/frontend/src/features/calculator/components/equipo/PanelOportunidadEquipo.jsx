import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import { useModal } from '../../../../context/ModalContext';
import { CSS_OPORTUNIDAD_EQUIPO } from './estiloOportunidadEquipo';
import { fmPropuesta, fmEsPrincipal, principalFmPropuesta, plazoFm, motivoVigente } from '../../logic/fmPropuesta';
import { pasoOportunidad, cuentasCliente } from '../partner/ResumenOportunidadPartner';

// ─────────────────────────────────────────────────────────────────────────────
// La OPORTUNIDAD vista por el EQUIPO (ADMIN y TRABAJADOR), con la piel «carta de
// pago» (regla 164).
//
// 03/12/2026 (Fran: «revisa la calculadora con la sesión de partner proposal, que me
// gusta más o menos como se ha hecho, y sobre eso trabaja, para que sea homogéneo»;
// y «ni en el móvil ni en el PC están fijas lo que gana el cliente, lo que gano yo»):
// es la MISMA página que la del partner (`ResumenOportunidadPartner`, `.po-`) —
// cabecera con la dirección y los cuatro pasos, el bono, lo que va a su lado, las
// cuentas del cliente y «Siguiente paso» con UNA acción naranja— más lo que es solo
// del equipo: qué ve el cliente en la propuesta, la tramitación y el margen.
//
// Las cifras (el bono, lo que le queda la obra al cliente y el margen, este SOLO
// ADMIN con la vista BKG, regla 260) se quedan A LA VISTA mientras se baja por el
// formulario:
//   · ≥ 1280 px: la columna derecha (`LateralOportunidadEquipo`) es sticky;
//   · 768–1279 px: una barra pegada abajo, en el flujo (`.oe-barra-pc`);
//   · < 768 px: una barra fija sobre la barra de pestañas, con portal a <body>
//     (`.oe-barra-movil`, regla 29.b: el `transform` de `animate-fade-in` rompe
//     el `position:fixed` dentro de la página).
// Las dos barras se esconden mientras la tarjeta del bono (`#oe-cifras`) se ve.
//
// Seis piezas, para que la calculadora las coloque en su rejilla (`.oe-layout`):
// `CabeceraOportunidadEquipo` (y el ÚNICO <style>), `LateralOportunidadEquipo`,
// `PanelOportunidadEquipo`, `BarraOportunidadEquipo`, `AccesosOportunidadEquipo`
// (la barra fija de arriba: carpeta, Drive, fotos, cliente…; la pinta el
// `ResultsPanel` con portal en `.oe-acc-sitio`, encima de la rejilla) y el cálculo
// que comparten, `datosOportunidadEquipo` (puro, sin estado).
//
// Los interruptores escriben los MISMOS `inputs` que «Datos económicos» (siguen
// también allí): solo estado de la pantalla, se guardan con «Guardar». La única
// excepción es «Vía del factor multiplicador», que se guarda AL MOMENTO por su
// ruta (`fm-en-propuesta`, regla 203.b), igual que el botón de la vista previa.
// La cifra principal (vigente o FM) es la del PDF: `fmEsPrincipal` (regla 252),
// nunca sumadas (155).
// ─────────────────────────────────────────────────────────────────────────────

const cierto = (v) => v === true || v === 'true';
const eur = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €`;
const eur2 = (n) => `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format(Number(n) || 0)} €`;
const num = (n, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' }).format(Number(n) || 0);
const signo = (n) => (n < 0 ? `− ${eur(-n)}` : `+ ${eur(n)}`);
const capital = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : '');

const PASOS = ['Simulación', 'Propuesta enviada', 'Aceptada', 'Expediente'];

const Ico = ({ d, size = 16, color = 'currentColor' }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICO_CANDADO = <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>;
const ICO_DOC = <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /></>;
const ICO_FLECHA = <path d="M6 9l6 6 6-6" />;
const ICO_OK = <path d="M5 12.5l4.5 4.5L19 7.5" />;
// Los de la barra de accesos: los mismos dibujos que tenían en la cabecera de Resultados.
const ICO_CARPETA = <><path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" /><path d="M9 13l2 2 4-4" /></>;
const ICO_DRIVE = <path d="M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z" />;
const ICO_CAMARA = <><path d="M3 8.5A2.5 2.5 0 0 1 5.5 6h1.8l1.6-2h6.2l1.6 2h1.8A2.5 2.5 0 0 1 21 8.5v9a2.5 2.5 0 0 1-2.5 2.5h-13A2.5 2.5 0 0 1 3 17.5z" /><circle cx="12" cy="13" r="3.5" /></>;
const ICO_CLIENTE = <path d="M16 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM12 14a7 7 0 0 0-7 7h14a7 7 0 0 0-7-7z" />;
const ICO_CLIENTE_MAS = <path d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM3 20a6 6 0 0 1 12 0v1H3v-1z" />;
const ICO_HISTORIAL = <path d="M8 10h.01M12 10h.01M16 10h.01M9 16H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-5l-5 5v-5z" />;
const ICO_IMAGEN = <path d="M4 16l4.586-4.586a2 2 0 0 1 2.828 0L16 16m-2-2l1.586-1.586a2 2 0 0 1 2.828 0L20 14m-6-6h.01M6 20h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2z" />;
const ICO_GUARDAR = <path d="M8 7H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3m-1 4l-3 3m0 0l-3-3m3 3V4" />;

function Interruptor({ on, onClick, etiqueta, disabled = false, title }) {
    return (
        <button type="button" role="switch" aria-checked={!!on} aria-label={etiqueta} title={title}
            className={`oe-sw${on ? ' on' : ''}`} onClick={onClick} disabled={disabled}>
            <span />
        </button>
    );
}

function titularConMunicipio(direccion, municipio) {
    const d = String(direccion || '').trim();
    const m = String(municipio || '').trim();
    if (!d) return <>Oportunidad</>;
    const k = m ? d.toUpperCase().indexOf(m.toUpperCase()) : -1;
    if (k < 0) return <>{d}</>;
    return <>{d.slice(0, k)}<span className="oe-mark">{d.slice(k, k + m.length)}</span>{d.slice(k + m.length)}</>;
}

function ListaCuentas({ cuentas }) {
    return (
        <ul>
            {cuentas.lineas.map((l) => (
                <li key={l.k} className={l.k === 'obra' ? 'obra' : ''}>
                    <span>{l.texto}{l.nota ? <small> · {l.nota}</small> : null}</span>
                    <b>{l.k === 'obra' ? eur(l.eur) : signo(l.eur)}</b>
                </li>
            ))}
        </ul>
    );
}

// La deducción llega con la renta, no al acabar la obra: el total lo dice.
function TotalCuentas({ cuentas }) {
    const conIrpf = cuentas.lineas.some((l) => l.k === 'irpf');
    return (
        <div className="oe-total">
            <span>La obra le queda en{conIrpf && <small>tras la deducción en su declaración de la renta</small>}</span>
            <strong>{eur(cuentas.total)}</strong>
        </div>
    );
}

/**
 * Lo que comparten las cuatro piezas, calculado UNA vez con las mismas reglas que el
 * PDF. Puro: sin estado ni efectos. `null` si aún no hay resultado.
 */
export function datosOportunidadEquipo(inputs = {}, result, expediente = null) {
    if (!result?.financials) return null;

    const particular = !inputs.titularType || inputs.titularType === 'particular';
    const terciario = String(inputs.sector || '').toLowerCase() === 'terciario';
    const dual = cierto(inputs.isReforma) && !!result.financialsRes080;
    const soloReforma = dual && inputs.comparativaReforma === false;

    // ── La cifra que MANDA en la propuesta: la misma regla que el PDF (`fmEsPrincipal`,
    //    regla 252), con «Factor M.» encendido; la de la opción que se enseña aquí. ──
    const vig = soloReforma ? result.financialsRes080 : result.financials;
    const fmFin = soloReforma ? result.financialsRes080FM : result.financialsRes060FC;
    const principalFm = !!fmFin && principalFmPropuesta(result, inputs)?.clave === (soloReforma ? 'reforma' : 'aero');
    const f = principalFm ? fmFin : vig;
    const fmEst = fmPropuesta(result, inputs);
    // Lo que decidiría sola, sin forzar: se dice junto a «Automática».
    const autoFm = !!fmEsPrincipal(fmEst, { ...inputs, via_principal: '' });
    const forzada = String(inputs.via_principal || '').toLowerCase();
    const modoPrincipal = forzada === 'fm' || forzada === 'vigente' ? forzada : 'auto';
    const fmOp = fmEst.opciones.find((o) => o.clave === (soloReforma ? 'reforma' : 'aero')) || null;
    const conFm = !!fmOp && !!fmFin;
    const fc = (soloReforma ? result.res080fm : result.res060fc) || null;
    const bloqueaFm = (fc?.avisos || []).find((a) => a.tono === 'bloquea')?.texto || null;
    const plazo = plazoFm(inputs);
    const rutaFm = cierto(inputs.ruta_fm);
    const fmEnPropuesta = inputs.fm_en_propuesta !== false;

    const otraFm = !principalFm && conFm && !bloqueaFm ? fmOp.fm : null;
    const precioIva = inputs.titularType && inputs.titularType !== 'particular' ? ' + IVA' : '';
    const avisosFm = conFm && !bloqueaFm ? (fc?.avisos || []).filter((a) => a.tono !== 'ok' && a.texto).slice(0, 4) : [];
    const baseFm = Number(fmOp?.actual) || Number(vig.caeBonus) || 0;
    const ratio = baseFm > 0 && Number(fmOp?.fm) > 0 ? fmOp.fm / baseFm : 0;
    const ratioTexto = ratio >= 1.15 ? `×${num(ratio, 1)}` : null;

    // Las cuentas del cliente, las MISMAS del partner (regla 156: el total es la suma
    // de lo impreso), con la cifra que manda.
    const cuentas = cuentasCliente(f);
    const segunda = dual && !soloReforma ? result.financialsRes080 : null;
    const cuentas2 = segunda ? cuentasCliente(segunda) : null;

    // El paso y la acción.
    const estado = String(inputs.estado || '').toUpperCase();
    const paso = expediente
        ? { i: 3, texto: `Ya es el expediente ${expediente.numero_expediente}.` }
        : pasoOportunidad(inputs.estado, null);
    const conAccion = !expediente && estado !== 'ACEPTADA';
    const etiquetaAccion = conAccion
        ? (['ENVIADA', 'PRE-ACEPTADO'].includes(estado) ? 'Volver a enviar la propuesta' : 'Ver y enviar la propuesta')
        : 'Ver la propuesta';

    return {
        result, particular, terciario, dual, soloReforma, vig, fmFin, principalFm, f, fmEst, autoFm, modoPrincipal,
        fmOp, conFm, fc, bloqueaFm, plazo, rutaFm, fmEnPropuesta, otraFm, precioIva, avisosFm, ratioTexto,
        cuentas, segunda, cuentas2, estado, paso, conAccion, etiquetaAccion,
    };
}

/**
 * Arriba, a todo el ancho: dónde, de quién y en qué paso va. Lleva el ÚNICO <style>
 * de la página del equipo (las otras piezas lo dan por cargado).
 */
export function CabeceraOportunidadEquipo({ inputs = {}, expediente = null, sinGuardar = false, onAccion }) {
    const estado = String(inputs.estado || '').toUpperCase();
    const paso = expediente
        ? { i: 3, texto: '' }
        : pasoOportunidad(inputs.estado, null);
    return (
        <header className="oe oe-a-cab">
            <style>{CSS_OPORTUNIDAD_EQUIPO}</style>
            <div className="oe-cab">
                <div style={{ minWidth: 0 }}>
                    <p className="oe-eti">{inputs.isReforma ? 'Reforma con aerotermia' : inputs.hibridacion ? 'Hibridación con aerotermia' : 'Caldera → aerotermia'}</p>
                    <h1 className="oe-h1">{titularConMunicipio(inputs.direccion, inputs.municipio)}</h1>
                    {inputs.referenciaCliente && <p className="oe-ref">{inputs.referenciaCliente}</p>}
                </div>
                {inputs.id_oportunidad && (
                    <div className="oe-chips"><span className="oe-chip">{inputs.id_oportunidad} · {estado || 'PTE ENVIAR'}</span></div>
                )}
            </div>

            <ol className="oe-barras" aria-label={`Paso ${paso.i + 1} de ${PASOS.length}`}>
                {PASOS.map((p, i) => (
                    <li key={p} className={i < paso.i ? 'hecho' : i === paso.i ? 'ahora' : ''} aria-current={i === paso.i ? 'step' : undefined}>
                        <span aria-hidden="true" />{p}
                    </li>
                ))}
            </ol>

            {sinGuardar && (
                <div className="oe-guardar" role="status">
                    <p>Has cambiado datos y aún no están guardados.</p>
                    {onAccion && <button type="button" className="oe-btn2" onClick={() => onAccion('guardar')}>Guardar cambios</button>}
                </div>
            )}
        </header>
    );
}

/**
 * La columna derecha (sticky a ≥ 1280 px; arriba del todo en el móvil): el bono, lo
 * que le queda la obra, el ahorro, el margen (solo con `verMargen`) y la acción.
 */
export function LateralOportunidadEquipo({ inputs = {}, result, expediente = null, sinGuardar = false, verMargen = false, onAccion, onAceptar, onVerFm }) {
    const d = datosOportunidadEquipo(inputs, result, expediente);
    if (!d) return null;
    const { particular, terciario, dual, soloReforma, vig, principalFm, f, fmOp, conFm, bloqueaFm, plazo, otraFm, precioIva, cuentas, segunda, paso, conAccion, etiquetaAccion } = d;
    const accion = (a) => () => onAccion?.(a);
    const conIrpfObra = !!cuentas?.lineas.some((l) => l.k === 'irpf');
    const conMargen = verMargen && f.profitBrokergy !== undefined;
    const puedeAceptar = !!onAceptar && conAccion;

    return (
        <aside id="oe-lado" className="oe oe-a-lado" aria-label="Las cifras de la oportunidad">
            <div id="oe-cifras" className="oe-card">
                <p className="oe-eti">{dual ? (soloReforma ? 'Bono CAE · con reforma' : 'Opción 1 · solo aerotermia') : 'El cliente recibe'}</p>
                <p className="oe-cifra">{eur(f.caeBonus)}</p>
                <p className="oe-cifra-sub">
                    {principalFm
                        ? `Por factor multiplicador · estimado · se pide desde el ${plazo.desde}`
                        : 'Bono Energético CAE · estimado · se cobra al justificar la obra'}
                </p>
                {principalFm ? (
                    <p className="oe-otra">Si no cumple la FM: <b>{eur(vig.caeBonus)}</b></p>
                ) : otraFm ? (
                    <p className="oe-otra">{fmOp.sinAcs ? 'Añadiendo el ACS, por la FM: ' : 'Por la FM, si cumple: '}<button type="button" className="oe-link" onClick={onVerFm}>hasta {eur(otraFm)}</button></p>
                ) : conFm && bloqueaFm ? (
                    <p className="oe-otra">FM: <button type="button" className="oe-link" onClick={onVerFm}>no se puede pedir</button></p>
                ) : segunda ? (
                    <p className="oe-otra">Opción 2 con reforma: <b>{eur(segunda.caeBonus)}</b></p>
                ) : null}

                <ul className="oe-datos">
                    {cuentas ? (
                        <li>
                            <span>La obra le queda en{conIrpfObra && <small>tras la deducción del IRPF</small>}</span>
                            <b>{eur(cuentas.total)}</b>
                        </li>
                    ) : (
                        <li className="ahorro"><span>La obra le queda en</span><b>Sin presupuesto</b></li>
                    )}
                    <li className="ahorro">
                        <span>Ahorro</span>
                        <b>{num(f.savingsMwh)} MWh · {num(f.finalPriceClient, 0)} €/MWh{precioIva}</b>
                    </li>
                    {conMargen && (
                        <li className="margen">
                            <span><Ico d={ICO_CANDADO} size={14} />Margen BROKERGY</span>
                            <b>{eur(f.profitBrokergy)}</b>
                        </li>
                    )}
                </ul>
                {particular && !terciario && (
                    <p className="oe-nota">{cierto(inputs.aplicarIrpfCae)
                        ? `Ya descontado el IRPF del bono: ${eur(f.irpfCaeAmount)}.`
                        : 'Tributa en su IRPF como ganancia patrimonial: no se descuenta (nota 2).'}</p>
                )}
            </div>

            <div className="oe-card">
                <p className="oe-eti">Siguiente paso</p>
                <p className="oe-accion-t">{paso.texto}</p>
                {puedeAceptar && (
                    <button type="button" className="oe-btn-aceptar" style={{ marginTop: 14 }} onClick={onAceptar}
                        disabled={sinGuardar} title={sinGuardar ? 'Guarda antes los cambios' : undefined}>
                        <Ico d={ICO_OK} size={18} />Aceptar la oportunidad
                    </button>
                )}
                {onAccion && (
                    <>
                        <button type="button" className="oe-btn" style={{ marginTop: puedeAceptar ? 8 : 14 }} onClick={accion('pdf')}>
                            <Ico d={ICO_DOC} size={18} />{etiquetaAccion}
                        </button>
                        <div className="oe-sec">
                            <button type="button" onClick={accion('guardar')}>Guardar</button>
                            <button type="button" onClick={accion('tabla')}>Imagen resumen</button>
                            {inputs.id_oportunidad && <button type="button" onClick={accion('fotos')}>Fotos</button>}
                            {inputs.id_oportunidad && <button type="button" onClick={accion('historial')}>Historial</button>}
                        </div>
                    </>
                )}
            </div>
        </aside>
    );
}

/**
 * La columna principal, encima del formulario: la vía FM (o la opción 2 de la
 * reforma) y las cuentas del cliente en paralelo, la tramitación, qué ve el
 * cliente en la propuesta y el margen plegado (solo con `verMargen`).
 *
 * @param {object} p
 * @param {object} p.inputs
 * @param {object} p.result
 * @param {Function} p.setInputs       el `setInputs` de la calculadora (acepta función)
 * @param {object|null} p.expediente
 * @param {boolean} p.isAdmin
 * @param {boolean} p.verMargen         ADMIN con la vista BKG
 * @param {Function} p.onVerFm          abre el desglose de la ficha FM
 * @param {Function} p.onVerVia         baja a «Vía de tramitación»
 */
export function PanelOportunidadEquipo({ inputs = {}, result, setInputs, expediente = null, isAdmin = false, verMargen = false, onVerFm, onVerVia }) {
    const { showAlert } = useModal();
    const [margenAbierto, setMargenAbierto] = useState(false);
    const [guardandoFm, setGuardandoFm] = useState(false);
    const d = datosOportunidadEquipo(inputs, result, expediente);
    if (!d) return null;
    const {
        particular, terciario, soloReforma, vig, principalFm, f, autoFm, modoPrincipal, fmOp, conFm, bloqueaFm, plazo,
        rutaFm, fmEnPropuesta, otraFm, precioIva, avisosFm, ratioTexto, cuentas, segunda, cuentas2,
    } = d;

    const set = (k, v) => setInputs((prev) => ({ ...prev, [k]: v }));
    const flip = (k) => () => setInputs((prev) => ({ ...prev, [k]: !cierto(prev[k]) }));

    // «Vía del factor multiplicador» en la propuesta: se guarda AL MOMENTO (203.b).
    const cambiarFmEnPropuesta = async () => {
        const next = !fmEnPropuesta;
        if (!next && rutaFm) { showAlert?.('Con la vía FM elegida, la propuesta va por el factor multiplicador: no se puede quitar.', 'Factor multiplicador', 'info'); return; }
        const antes = inputs.fm_en_propuesta;
        set('fm_en_propuesta', next);
        if (!inputs.id_oportunidad) return;
        setGuardandoFm(true);
        try {
            await axios.post(`/api/oportunidades/${encodeURIComponent(inputs.id_oportunidad)}/fm-en-propuesta`, { mostrar: next });
        } catch (e) {
            set('fm_en_propuesta', antes);
            showAlert?.(e?.response?.data?.error || 'No se ha podido guardar. Vuelve a intentarlo.', 'Factor multiplicador', 'error');
        } finally {
            setGuardandoFm(false);
        }
    };

    // ── «Qué ve el cliente en la propuesta» ──
    const grupos = [
        {
            titulo: 'Lo que sale en el PDF',
            filas: [
                { k: 'obra', t: 'Coste de la obra', d: 'Con él: inversión, % cubierto y coste final. Sin él: solo la ayuda.', on: !cierto(inputs.hideBudget), fn: () => set('hideBudget', !cierto(inputs.hideBudget)) },
                { k: 'precio', t: 'Ahorro y precio que le pagamos', d: `Bajo el bono: ${num(f.savingsMwh)} MWh a ${num(f.finalPriceClient, 0)} €/MWh${precioIva}, siempre «estimados».`, on: cierto(inputs.mostrarPrecioCae), fn: flip('mostrarPrecioCae') },
                conFm && !bloqueaFm && {
                    k: 'fm', t: 'Vía del factor multiplicador',
                    d: rutaFm ? 'La vía FM está elegida: la propuesta va por ella (no se puede quitar).' : 'La otra vía en pequeño, con sus fechas, y sus requisitos en la hoja 2. Nunca sumada.',
                    on: fmEnPropuesta || rutaFm, fn: cambiarFmEnPropuesta, disabled: rutaFm || guardandoFm,
                    title: 'Se guarda al momento en la oportunidad',
                },
                particular && !terciario && { k: 'irpfObra', t: 'Deducción del IRPF por la obra', d: 'Hasta el 60 % de la inversión, con el ejemplo por años.', on: inputs.includeIrpf !== false, fn: () => set('includeIrpf', inputs.includeIrpf === false) },
                { k: 'ahorroAnual', t: 'Ahorro anual en la factura', d: 'Lo que gasta con la caldera frente a la aerotermia.', on: cierto(inputs.includeAnnualSavings), fn: flip('includeAnnualSavings') },
            ].filter(Boolean),
        },
        {
            titulo: 'Condiciones de este cliente',
            filas: [
                { k: 'gestion', t: 'Gestión gratis', d: `Certificados, tasas y gestión a 0 € en lugar de ${eur(vig.caeMaintenanceCost > 0 ? vig.caeMaintenanceCost : 250)}.`, on: cierto(inputs.discountCertificates), fn: flip('discountCertificates') },
                particular && !terciario && { k: 'irpfCae', t: 'Descontar el IRPF del bono', d: 'Resta lo que tributará. Si no, la propuesta solo avisa de que tributa (nota 2).', on: cierto(inputs.aplicarIrpfCae), fn: flip('aplicarIrpfCae') },
                { k: 'legal', t: 'Legalización de la instalación', d: 'Añade a la propuesta el importe de la legalización.', on: cierto(inputs.includeLegalization), fn: flip('includeLegalization') },
                isAdmin && { k: 'exigente', t: 'Perfil exigente', d: 'Cesión en exclusiva al aceptar; 40 % del bono si se va con otro.', on: !!inputs.condicionesReforzadas, fn: () => set('condicionesReforzadas', !inputs.condicionesReforzadas) },
            ].filter(Boolean),
        },
    ];

    // «La portada dirá: …», con lo que de verdad va a imprimir.
    const partes = [principalFm
        ? `Bono ${eur(f.caeBonus)} por la vía FM (estimado), se pide desde el ${plazo.desde}`
        : `Bono ${eur(f.caeBonus)} (estimado)`];
    if (cierto(inputs.mostrarPrecioCae)) partes.push(`${num(f.savingsMwh)} MWh a ${num(f.finalPriceClient, 0)} €/MWh`);
    if (principalFm) partes.push(`en pequeño: ${eur(vig.caeBonus)} por la vía actual, si la FM no se concede`);
    else if (otraFm && fmEnPropuesta) partes.push(`en pequeño: hasta ${eur(otraFm)} por la FM, con la hoja 2`);
    partes.push(cierto(inputs.hideBudget) ? 'sin coste de obra' : 'con coste de obra');
    if (particular && !terciario) partes.push(cierto(inputs.aplicarIrpfCae) ? 'IRPF del bono descontado' : 'aviso de que el bono tributa en el IRPF (nota 2)');
    partes.push(cierto(inputs.discountCertificates) ? 'gestión 0 €' : `gestión ${eur(vig.caeMaintenanceCost || 250)}`);
    if (isAdmin && inputs.condicionesReforzadas) partes.push('casilla de exclusiva al aceptar');

    const conMargen = verMargen && f.profitBrokergy !== undefined;
    const ladoOpcion2 = !conFm && !!segunda;

    return (
        <section className="oe oe-a-panel" aria-label="Resumen de la oportunidad para el equipo">
            {/* ── Arriba, en paralelo: la vía FM (o la opción 2) y las cuentas del cliente ── */}
            <div className={`oe-par${conFm || ladoOpcion2 ? '' : ' solo'}`}>
                {conFm && (
                    <div className={`oe-fm${bloqueaFm ? ' apagado' : ''}`}>
                        <div className="oe-fm-cab">
                            <p className="oe-fm-eti">{principalFm ? 'La propuesta va por factor multiplicador' : 'Con factor multiplicador'}</p>
                            {ratioTexto && !bloqueaFm && <span className="oe-x">{ratioTexto}</span>}
                        </div>
                        {/* Si algo lo impide, no se enseña una cifra que no se puede pedir.
                            Con la FM de cifra principal, su importe ya está en el lateral
                            («El cliente recibe»): aquí va la OTRA vía, la de si no entra. */}
                        {!bloqueaFm ? (
                            <>
                                {principalFm ? (
                                    <>
                                        <p className="oe-fm-cifra"><small>Si no entra en el cupo</small>{eur(fmOp.actual)}</p>
                                        <p className="oe-fm-enlugar">por la vigente, en lugar de {fmOp.estimada ? '≈ ' : ''}{eur(fmOp.fm)}, no además</p>
                                    </>
                                ) : (
                                    <>
                                        <p className="oe-fm-cifra"><small>Si cumple los requisitos, hasta</small>{fmOp.estimada ? '≈ ' : ''}{eur(fmOp.fm)}</p>
                                        <p className="oe-fm-enlugar">en lugar de {eur(fmOp.actual)} por la vigente, no además</p>
                                    </>
                                )}
                                <p className="t">
                                    {fmOp.ficha} · se pide del {plazo.desde} al {plazo.hasta}, por orden y con cupo. La vigente ({fmOp.fichaVigente}) se pide al acabar la obra.
                                </p>
                                {avisosFm.length > 0 && (
                                    <ul className="oe-req">
                                        {avisosFm.map((a, i) => <li key={i}>{a.texto}</li>)}
                                    </ul>
                                )}
                            </>
                        ) : (
                            <p className="t">Ahora mismo no se puede pedir. {capital(bloqueaFm)}</p>
                        )}
                        <div className="oe-fm-pie">
                            <p className="oe-nota">Nunca se suman: es una cifra u otra.{onVerFm && <> <button type="button" className="oe-link" onClick={onVerFm}>Ver el cálculo</button></>}</p>
                        </div>
                    </div>
                )}

                {ladoOpcion2 && (
                    <div className="oe-card">
                        <p className="oe-eti">Opción 2 · aerotermia y reforma</p>
                        <p className="oe-cifra oe-cifra-2">{eur(segunda.caeBonus)}</p>
                        <p className="oe-cifra-sub">Bono CAE con la reforma · se cobra al justificar la obra</p>
                    </div>
                )}

                <div className="oe-card oe-cuentas">
                    <p className="oe-eti">Las cuentas del cliente{cuentas2 ? ' · opción 1' : ''}</p>
                    {cuentas ? (
                        <>
                            <ListaCuentas cuentas={cuentas} />
                            <TotalCuentas cuentas={cuentas} />
                        </>
                    ) : (
                        <p className="oe-nota" style={{ marginTop: 8 }}>Sin presupuesto de la obra: la propuesta solo da la ayuda.</p>
                    )}
                    {cuentas2 && (
                        <>
                            <p className="oe-eti" style={{ marginTop: 18 }}>Opción 2 · aerotermia y reforma</p>
                            <ListaCuentas cuentas={cuentas2} />
                            <TotalCuentas cuentas={cuentas2} />
                        </>
                    )}
                </div>
            </div>

            {/* ── La cifra principal y la vía por la que se tramita ── */}
            {conFm && !bloqueaFm && (
                <section className="oe-card oe-tram">
                    <div className="oe-tram-fila">
                        <span className="oe-tram-t" id="oe-principal-t">Cifra principal de la propuesta</span>
                        <div className="oe-seg" role="radiogroup" aria-labelledby="oe-principal-t">
                            {[['auto', `Auto · ${autoFm ? 'FM' : 'vigente'}`], ['vigente', 'Vigente'], ['fm', 'FM']].map(([v, t]) => (
                                <button key={v} type="button" role="radio" aria-checked={modoPrincipal === v}
                                    className={modoPrincipal === v ? 'on' : ''}
                                    disabled={!fmEnPropuesta}
                                    onClick={() => set('via_principal', v === 'auto' ? null : v)}>{t}</button>
                            ))}
                        </div>
                    </div>
                    <p className="oe-nota">
                        {!fmEnPropuesta
                            ? 'Con la vía FM fuera de la propuesta, la principal es la vigente.'
                            : modoPrincipal !== 'auto'
                                ? 'Elegida a mano para esta oportunidad; se guarda con «Guardar».'
                                : autoFm
                                    ? (soloReforma ? 'Sale la FM: la cifra ya está calculada con los CEE.' : 'Sale la FM: la bomba da también el ACS, sustituye una caldera de gasóleo o gas y la cifra ya está calculada.')
                                    : `Sale la vigente${motivoVigente(fmOp, inputs) ? `: ${motivoVigente(fmOp, inputs)}` : ''}.`}
                    </p>
                    <div className="oe-tram-fila oe-tram-sep">
                        <span className="oe-tram-t">Al aceptar, se tramita por</span>
                        <div className="oe-seg" aria-label="Vía de tramitación">
                            <span className={rutaFm ? '' : 'on'}>Vigente</span>
                            <span className={rutaFm ? 'on' : ''}>Factor multiplicador</span>
                        </div>
                    </div>
                    {rutaFm !== principalFm ? (
                        <p className="oe-aviso">
                            {principalFm
                                ? 'La propuesta da la cifra FM, pero al aceptar se tramitaría por la vigente.'
                                : 'Se tramitaría por la FM, pero la propuesta da como principal la vigente.'}
                            {onVerVia && <> <button type="button" className="oe-link" onClick={onVerVia}>Cambiar la vía</button></>}
                        </p>
                    ) : (
                        <p className="oe-nota">
                            Coincide con la cifra principal.{onVerVia && <> <button type="button" className="oe-link" onClick={onVerVia}>Cambiarla</button></>}
                        </p>
                    )}
                </section>
            )}

            {/* ── Qué ve el cliente ── */}
            <section className="oe-card">
                <h2 className="oe-h2">Qué ve el cliente en la <span className="oe-mark">propuesta</span></h2>
                {grupos.map((g) => (
                    <div key={g.titulo}>
                        <p className="oe-eti oe-grupo">{g.titulo}</p>
                        {g.filas.map((r) => (
                            <div key={r.k} className="oe-fila">
                                <div style={{ minWidth: 0 }}>
                                    <p className="oe-fila-t">{r.t}</p>
                                    <p className="oe-fila-d">{r.d}</p>
                                </div>
                                <Interruptor on={r.on} onClick={r.fn} etiqueta={r.t} disabled={r.disabled} title={r.title} />
                            </div>
                        ))}
                    </div>
                ))}
                <p className="oe-portada"><b>La portada dirá:</b> {partes.join(' · ')}.</p>
            </section>

            {/* ── El margen, plegado (solo ADMIN con la vista BKG, regla 260) ── */}
            {conMargen && (
                <section className="oe-card oe-margen-card">
                    <button type="button" className="oe-margen-cab" aria-expanded={margenAbierto} onClick={() => setMargenAbierto((v) => !v)}>
                        <Ico d={ICO_CANDADO} size={18} color="#55585f" />
                        <span className="oe-margen-t">Margen BROKERGY</span>
                        <span className="oe-margen-d">
                            S.O. a {num(inputs.caePriceSO ?? 160, 0)} €/MWh · margen {num(f.caePriceBrokergy, 0)} €/MWh · {Number(f.totalPrescriptor) > 0 ? `comisión ${eur(f.totalPrescriptor)}` : 'sin comisión'}
                        </span>
                        <span className="oe-margen-cifra">{eur(f.profitBrokergy)}</span>
                        <span className="oe-margen-ab">{margenAbierto ? 'Cerrar' : 'Editar'}<Ico d={ICO_FLECHA} size={14} /></span>
                    </button>
                    {margenAbierto && (
                        <div className="oe-margen-cuerpo">
                            <div className="oe-margen-campos">
                                <label className="oe-campo">
                                    <span>Precio al S.O.</span>
                                    <span className="oe-inp"><input type="number" inputMode="decimal" value={inputs.caePriceSO ?? ''} onChange={(e) => set('caePriceSO', parseFloat(e.target.value) || 0)} /><em>€/MWh</em></span>
                                </label>
                                <label className="oe-campo">
                                    <span>Coste de verificación</span>
                                    <span className="oe-inp"><input type="number" inputMode="decimal" value={inputs.costeVerificacion || ''} placeholder="0" onChange={(e) => set('costeVerificacion', parseFloat(e.target.value) || 0)} /><em>€</em></span>
                                </label>
                                <div className="oe-campo">
                                    <span>Reducir ITP</span>
                                    <Interruptor on={cierto(inputs.includeItp)} onClick={flip('includeItp')} etiqueta="Reducir ITP" />
                                </div>
                            </div>
                            <div className="oe-margen-res">
                                <div>Beneficio neto <b className="oe-naranja">{eur2(f.profitBrokergy)}</b></div>
                                <div>Pago al prescriptor <b>{eur2(f.totalPrescriptor)}</b></div>
                                <div>Le cuesta al S.O. <b>{eur2(f.costeSoTotal)}</b></div>
                            </div>
                            <p className="oe-nota">La comisión del prescriptor y el resto, en «Datos económicos», más abajo.</p>
                        </div>
                    )}
                </section>
            )}
        </section>
    );
}

/**
 * La barra de ACCESOS, fija arriba mientras se baja por la página (04/12/2026, Fran:
 * «los botones de la carpeta local, las fotos, el cliente… tengo que hacer mucho
 * scroll para acceder a ellos; que se quede de manera fija»). Antes vivían en la
 * cabecera de «Resultados», al final de la página. La pinta el `ResultsPanel` con un
 * portal en el sitio que le deja la calculadora (`.oe-acc-sitio`, sticky), porque los
 * manejadores y sus popups son suyos. Al bajar, a la izquierda aparecen el nº y la
 * dirección (`pegada`: el titular de la cabecera ya no se ve).
 *
 * Cada acceso es opcional: lo que no llega no se pinta (la carpeta local y el Drive,
 * solo ADMIN, regla 1; CE3X, solo el equipo). «Aceptar» no va aquí: es la acción de
 * «Siguiente paso», en el lateral.
 */
export function AccesosOportunidadEquipo({
    inputs = {}, sinGuardar = false, ce3x = null, carpeta = null, driveHref = null,
    onFotos, onCliente, clienteVinculado = false, onHistorial, onImagen, onGuardar,
}) {
    const [pegada, setPegada] = useState(false);
    useEffect(() => {
        if (typeof IntersectionObserver === 'undefined') return undefined;
        const el = document.querySelector('.oe-a-cab .oe-h1');
        if (!el) return undefined;
        // Por arriba, la franja que tapa la propia barra no cuenta como «se ve».
        const io = new IntersectionObserver(
            ([e]) => setPegada(!e.isIntersecting && e.boundingClientRect.top < 90),
            { threshold: 0, rootMargin: '-80px 0px 0px 0px' },
        );
        io.observe(el);
        return () => io.disconnect();
    }, [inputs.id_oportunidad]);

    const estado = String(inputs.estado || '').toUpperCase() || 'PTE ENVIAR';
    const b = (clave, { ico, txt, title, onClick, extra = '', hijo = null, href = null, disabled = false }) => {
        const contenido = (<>{hijo || <Ico d={ico} size={18} />}<span className="oe-acc-txt">{txt}</span></>);
        if (href) {
            return (
                <a key={clave} className={`oe-acc-b${extra}`} href={href} target="_blank" rel="noopener noreferrer" title={title} aria-label={title}>
                    {contenido}
                </a>
            );
        }
        return (
            <button key={clave} type="button" className={`oe-acc-b${extra}`} onClick={onClick} title={title} aria-label={title} disabled={disabled}>
                {contenido}
            </button>
        );
    };

    const botones = [];
    if (ce3x) {
        const titulo = ce3x.sinId
            ? 'CEE inicial (CE3X): guarda antes la oportunidad'
            : ce3x.trabajando ? `IA: ${ce3x.rotulo}`
                : ce3x.hechoPorIa ? 'Generado con IA · abre la envolvente (se abre en otra pestaña)'
                    : 'CEE inicial: con IA o en la envolvente. Lo que señales se guarda en la oportunidad y pasa al expediente al aceptarla.';
        botones.push(b('ce3x', {
            txt: 'CE3X', title: titulo, onClick: ce3x.onClick, extra: ce3x.trabajando ? ' trabajando' : '',
            hijo: (
                <span className="oe-acc-ce3x">
                    <img src="/logo-ce3x.svg" alt="" width="18" height="18" />
                    {(ce3x.trabajando || ce3x.hechoPorIa) && <i aria-hidden="true">🤖</i>}
                </span>
            ),
        }));
        if (ce3x.hechoPorIa && !ce3x.trabajando && ce3x.onIa) {
            botones.push(b('ia', { txt: 'Revisar', title: 'CEE inicial hecho con IA: verlo o rehacerlo', onClick: ce3x.onIa, hijo: <span className="oe-acc-ia" aria-hidden="true">IA</span> }));
        }
    }
    if (carpeta) {
        botones.push(b('carpeta', {
            ico: ICO_CARPETA, txt: carpeta.cargando ? 'Abriendo…' : 'Carpeta', extra: ' solo-pc',
            title: 'Abrir la carpeta local de la oportunidad', onClick: carpeta.onClick, disabled: carpeta.cargando,
        }));
    }
    if (driveHref) botones.push(b('drive', { ico: ICO_DRIVE, txt: 'Drive', title: 'Abrir la carpeta en Google Drive (otra pestaña)', href: driveHref }));
    if (onFotos) botones.push(b('fotos', { ico: ICO_CAMARA, txt: 'Fotos', title: 'Subir fotos y documentos', onClick: onFotos }));
    if (onCliente) {
        botones.push(b('cliente', {
            ico: clienteVinculado ? ICO_CLIENTE : ICO_CLIENTE_MAS, txt: clienteVinculado ? 'Cliente' : 'Crear cliente',
            title: clienteVinculado ? 'Ver la ficha del cliente vinculado' : 'Crear el cliente desde esta oportunidad', onClick: onCliente,
        }));
    }
    if (onHistorial) botones.push(b('historial', { ico: ICO_HISTORIAL, txt: 'Historial', title: 'Historial y notas de la oportunidad', onClick: onHistorial }));
    if (onImagen) botones.push(b('imagen', { ico: ICO_IMAGEN, txt: 'Imagen', title: 'Ver la tabla de resultados como imagen', onClick: onImagen }));
    if (sinGuardar && onGuardar) {
        botones.push(b('guardar', { ico: ICO_GUARDAR, txt: 'Guardar cambios', title: 'Hay cambios sin guardar: guardar la oportunidad', onClick: onGuardar, extra: ' guardar' }));
    }

    return (
        <nav className={`oe oe-acc${pegada ? ' pegada' : ''}`} aria-label="Accesos de la oportunidad">
            <div className="oe-acc-id" aria-hidden={!pegada || undefined}>
                {inputs.id_oportunidad && <span className="oe-chip">{inputs.id_oportunidad} · {estado}</span>}
                <span className="oe-acc-dir">{String(inputs.direccion || '').trim() || 'Oportunidad'}</span>
            </div>
            <div className="oe-acc-btns">{botones}</div>
        </nav>
    );
}

/**
 * Las cifras A LA VISTA mientras se baja por el formulario: una barra en el PC
 * (768–1279 px, sticky en el flujo) y otra en el móvil (< 768 px, fija, con portal).
 * Se esconden mientras la tarjeta del bono (`#oe-cifras`) se ve.
 */
export function BarraOportunidadEquipo({ inputs = {}, result, expediente = null, verMargen = false, onAccion }) {
    const [oculta, setOculta] = useState(true);
    const d = datosOportunidadEquipo(inputs, result, expediente);
    const hay = !!d;
    useEffect(() => {
        if (!hay || typeof IntersectionObserver === 'undefined') return undefined;
        const el = document.getElementById('oe-cifras');
        if (!el) { setOculta(false); return undefined; }
        // La franja de abajo (la de la barra) no cuenta como «se ve».
        const io = new IntersectionObserver(
            ([e]) => setOculta(e.isIntersecting && e.intersectionRatio >= 0.5),
            { threshold: [0, 0.5], rootMargin: '0px 0px -90px 0px' },
        );
        io.observe(el);
        return () => io.disconnect();
    }, [hay]);
    if (!d) return null;

    const { principalFm, f, cuentas, etiquetaAccion } = d;
    const conMargen = verMargen && f.profitBrokergy !== undefined;
    const pill = (corto) => (
        <div className="oe-pill">
            <div className="oe-pill-dato bono">
                <small>{principalFm ? 'Bono · FM' : 'Bono'}</small>
                <b>{eur(f.caeBonus)}</b>
            </div>
            {cuentas && (
                <div className="oe-pill-dato">
                    <small>{corto ? 'Le queda en' : 'La obra le queda en'}</small>
                    <b>{eur(cuentas.total)}</b>
                </div>
            )}
            {conMargen && (
                <div className="oe-pill-dato margen">
                    <small><Ico d={ICO_CANDADO} size={11} />Margen</small>
                    <b>{eur(f.profitBrokergy)}</b>
                </div>
            )}
            {onAccion && (corto ? (
                <button type="button" className="oe-ir" aria-label={etiquetaAccion} title={etiquetaAccion} onClick={() => onAccion('pdf')}>
                    <Ico d={ICO_DOC} size={20} />
                </button>
            ) : (
                <button type="button" className="oe-btn" onClick={() => onAccion('pdf')}>
                    <Ico d={ICO_DOC} size={18} />{etiquetaAccion}
                </button>
            ))}
        </div>
    );

    return (
        <>
            <div className={`oe oe-barra-pc${oculta ? ' oculta' : ''}`} aria-hidden={oculta || undefined}>{pill(false)}</div>
            {typeof document !== 'undefined' && createPortal(
                <div className={`oe oe-barra-movil${oculta ? ' oculta' : ''}`} aria-hidden={oculta || undefined}>{pill(true)}</div>,
                document.body,
            )}
        </>
    );
}

export default PanelOportunidadEquipo;
