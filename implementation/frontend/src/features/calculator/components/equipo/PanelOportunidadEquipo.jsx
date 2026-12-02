import React, { useState } from 'react';
import axios from 'axios';
import { useModal } from '../../../../context/ModalContext';
import { CSS_OPORTUNIDAD_EQUIPO } from './estiloOportunidadEquipo';
import { fmPropuesta, fmEsPrincipal, principalFmPropuesta, plazoFm, motivoVigente } from '../../logic/fmPropuesta';

// ─────────────────────────────────────────────────────────────────────────────
// La OPORTUNIDAD vista por el EQUIPO (ADMIN y TRABAJADOR), arriba de la
// calculadora, con la piel «carta de pago» (regla 164; Fran, 01/12/2026: rediseño
// validado en Claude Design). Sustituye a la barra oscura del bono.
//
//   · Cuatro cifras: el bono (vigente o FM, la que MANDA en la propuesta, y la otra
//     en pequeño, nunca sumada), el ahorro y su €/MWh, el margen (solo ADMIN, con
//     la vista BKG) y el coste final para el cliente.
//   · «Qué ve el cliente en la propuesta»: los interruptores del PDF por grupos, con
//     una línea de qué hace cada uno, y «La portada dirá: …» en vivo.
//   · El margen, PLEGADO (solo ADMIN).
//   · Las dos vías; la CIFRA PRINCIPAL (Auto · Vigente · FM → `inputs.via_principal`,
//     lo que lee `fmEsPrincipal`, regla 252) y «Al aceptar, se tramita por», que es
//     otra cosa (`ruta_fm`, regla 200): si no coinciden, aviso en ámbar.
//
// Los interruptores escriben los MISMOS `inputs` que «Datos económicos» (siguen
// también allí): solo estado de la pantalla, se guardan con «Guardar». La única
// excepción es «Vía del factor multiplicador», que se guarda AL MOMENTO por su
// ruta (`fm-en-propuesta`, regla 203.b), igual que el botón de la vista previa.
// ─────────────────────────────────────────────────────────────────────────────

const cierto = (v) => v === true || v === 'true';
const eur = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €`;
const eur2 = (n) => `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format(Number(n) || 0)} €`;
const num = (n, d = 2) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d, useGrouping: 'always' }).format(Number(n) || 0);
const pct = (n) => `${Math.round(Number(n) || 0)} %`;

const Ico = ({ d, size = 16, color = 'currentColor' }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>
);
const ICO_CANDADO = <><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></>;
const ICO_DOC = <><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z" /><path d="M14 3v6h6" /></>;
const ICO_FLECHA = <path d="M6 9l6 6 6-6" />;

function Interruptor({ on, onClick, etiqueta, disabled = false, title }) {
    return (
        <button type="button" role="switch" aria-checked={!!on} aria-label={etiqueta} title={title}
            className={`oe-sw${on ? ' on' : ''}`} onClick={onClick} disabled={disabled}>
            <span />
        </button>
    );
}

/**
 * @param {object} p
 * @param {object} p.inputs
 * @param {object} p.result
 * @param {Function} p.setInputs       el `setInputs` de la calculadora (acepta función)
 * @param {boolean} p.isAdmin
 * @param {boolean} p.verMargen         ADMIN con la vista BKG
 * @param {Function} p.onAccion         'pdf' | 'guardar' (los popups de ResultsPanel)
 * @param {Function} p.onVerFm          abre el desglose de la ficha FM
 * @param {Function} p.onVerVia         baja a «Vía de tramitación»
 */
export function PanelOportunidadEquipo({ inputs = {}, result, setInputs, isAdmin = false, verMargen = false, onAccion, onVerFm, onVerVia }) {
    const { showAlert } = useModal();
    const [margenAbierto, setMargenAbierto] = useState(false);
    const [guardandoFm, setGuardandoFm] = useState(false);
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

    const set = (k, v) => setInputs((prev) => ({ ...prev, [k]: v }));
    const flip = (k) => () => setInputs((prev) => ({ ...prev, [k]: !cierto(prev[k]) }));

    // «Vía del factor multiplicador» en la propuesta: se guarda AL MOMENTO (203.b).
    const fmEnPropuesta = inputs.fm_en_propuesta !== false;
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

    // ── Las cifras ──
    const obra = Math.round(Number(f.presupuestoTotal ?? f.presupuesto) || 0);
    const otraFm = !principalFm && conFm && !bloqueaFm ? fmOp.fm : null;
    const precioIva = inputs.titularType && inputs.titularType !== 'particular' ? ' + IVA' : '';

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

    return (
        <section className="oe" aria-label="Resumen de la oportunidad para el equipo">
            <style>{CSS_OPORTUNIDAD_EQUIPO}</style>

            {/* ── Las cuatro cifras ── */}
            <div className="oe-cifras">
                <div className="oe-card oe-k">
                    <div className="oe-filete" />
                    <p className="oe-eti">{soloReforma ? 'Bono · con reforma' : dual ? 'Bono · opción 1' : 'Bono para el cliente'} · {principalFm ? 'vía FM' : 'vía vigente'}</p>
                    <p className="oe-cifra">{eur(f.caeBonus)}</p>
                    {principalFm ? (
                        <p className="oe-sub">Si no cumple la FM: <b>{eur(vig.caeBonus)}</b></p>
                    ) : otraFm ? (
                        <p className="oe-sub">{fmOp.sinAcs ? 'Añadiendo el ACS, por la FM: ' : 'Por la FM, si cumple: '}<button type="button" className="oe-link" onClick={onVerFm}>hasta {eur(otraFm)}</button></p>
                    ) : conFm && bloqueaFm ? (
                        <p className="oe-sub">FM: <button type="button" className="oe-link" onClick={onVerFm}>no se puede pedir</button></p>
                    ) : dual && !soloReforma ? (
                        <p className="oe-sub">Opción 2 con reforma: <b>{eur(result.financialsRes080.caeBonus)}</b></p>
                    ) : <p className="oe-sub">Se cobra al justificar la obra</p>}
                </div>
                <div className="oe-card oe-k">
                    <p className="oe-eti">Ahorro de energía</p>
                    <p className="oe-cifra">{num(f.savingsMwh)} <small>MWh/año</small></p>
                    <p className="oe-sub">a {num(f.finalPriceClient, 0)} €/MWh para el cliente{precioIva}</p>
                </div>
                {verMargen && f.profitBrokergy !== undefined && (
                    <div className="oe-card oe-k">
                        <p className="oe-eti oe-eti-ico">Margen BROKERGY <Ico d={ICO_CANDADO} size={12} /></p>
                        <p className="oe-cifra oe-margen">{eur(f.profitBrokergy)}</p>
                        <p className="oe-sub">{num(f.caePriceBrokergy, 0)} €/MWh · solo lo ve ADMIN</p>
                    </div>
                )}
                <div className="oe-card oe-k">
                    <p className="oe-eti">Coste final para el cliente</p>
                    <p className="oe-cifra">{eur(f.costeFinal)}</p>
                    <p className="oe-sub">{obra > 0 ? `obra ${eur(obra)} − ayudas · ${pct(f.porcentajeCubierto)} cubierto` : 'sin presupuesto de obra'}</p>
                </div>
            </div>

            <div className="oe-grid">
                <div className="oe-col">
                    {/* ── Paso 4: qué ve el cliente ── */}
                    <section className="oe-card oe-paso">
                        <div className="oe-paso-cab">
                            <h2 className="oe-h2">Qué ve el cliente en la <span className="oe-mark">propuesta</span></h2>
                            {onAccion && (
                                <div className="oe-acc">
                                    <button type="button" className="oe-btn2" onClick={() => onAccion('guardar')}>Guardar</button>
                                    <button type="button" className="oe-btn" onClick={() => onAccion('pdf')}><Ico d={ICO_DOC} />Ver propuesta</button>
                                </div>
                            )}
                        </div>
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

                    {/* ── El margen, plegado (solo ADMIN) ── */}
                    {verMargen && f.profitBrokergy !== undefined && (
                        <section className="oe-card oe-margen-card">
                            <button type="button" className="oe-margen-cab" aria-expanded={margenAbierto} onClick={() => setMargenAbierto((v) => !v)}>
                                <Ico d={ICO_CANDADO} size={18} color="#55585f" />
                                <span className="oe-margen-t">Margen BROKERGY</span>
                                <span className="oe-margen-d">
                                    S.O. a {num(inputs.caePriceSO ?? 160, 0)} €/MWh · margen {num(f.caePriceBrokergy, 0)} €/MWh · {Number(f.totalPrescriptor) > 0 ? `comisión ${eur(f.totalPrescriptor)}` : 'sin comisión'}
                                </span>
                                <span className="oe-margen-cifra">{eur2(f.profitBrokergy)}</span>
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
                </div>

                <aside className="oe-col">
                    {/* ── Las dos vías ── */}
                    <section className="oe-card">
                        <p className="oe-eti">El cliente recibe</p>
                        <p className="oe-cifra oe-cifra-g">{eur(f.caeBonus)}</p>
                        <p className="oe-sub">{principalFm ? 'Por factor multiplicador · estimado' : 'Bono Energético CAE · estimado'}</p>
                        {particular && !terciario && (
                            <p className="oe-irpf">{cierto(inputs.aplicarIrpfCae)
                                ? `Ya descontado el IRPF del bono: ${eur(f.irpfCaeAmount)}.`
                                : 'Tributa en su IRPF como ganancia patrimonial: no se descuenta (nota 2).'}</p>
                        )}
                        {conFm && (
                            <div className="oe-vias">
                                <div className={`oe-via${principalFm ? '' : ' on'}`}>
                                    <p className="oe-eti">Vía vigente</p>
                                    <b>{eur(fmOp.actual)}</b>
                                    <small>{fmOp.fichaVigente} · se pide al acabar la obra</small>
                                </div>
                                <div className={`oe-via${principalFm ? ' on' : ''}${bloqueaFm ? ' off' : ''}`}>
                                    <p className="oe-eti">Factor multiplicador</p>
                                    <b>{bloqueaFm ? '—' : `${fmOp.estimada ? '≈ ' : ''}${eur(fmOp.fm)}`}</b>
                                    <small>{fmOp.ficha} · del {plazo.desde} al {plazo.hasta}</small>
                                </div>
                            </div>
                        )}
                        {conFm && bloqueaFm && <p className="oe-aviso">FM: {bloqueaFm.charAt(0).toUpperCase() + bloqueaFm.slice(1)}</p>}
                        {conFm && !bloqueaFm && (fc?.avisos || []).filter((a) => a.tono !== 'ok' && a.texto).length > 0 && (
                            <ul className="oe-req">
                                {(fc.avisos || []).filter((a) => a.tono !== 'ok' && a.texto).slice(0, 4).map((a, i) => <li key={i}>{a.texto}</li>)}
                            </ul>
                        )}
                        {conFm && <p className="oe-nota">Nunca se suman: es una cifra u otra.{onVerFm ? ' ' : ''}{onVerFm && <button type="button" className="oe-link" onClick={onVerFm}>Ver el cálculo</button>}</p>}
                    </section>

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
                </aside>
            </div>
        </section>
    );
}
