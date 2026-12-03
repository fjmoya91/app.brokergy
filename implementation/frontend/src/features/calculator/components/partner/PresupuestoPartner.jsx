import React, { useState } from 'react';
import { NotaTitular } from './NotaTitular';

// ─────────────────────────────────────────────────────────────────────────────
// «El presupuesto» del PARTNER, en la ventana de «Editar» (Fran, 03/12/2026:
// «que se optimice al máximo la ventana, pero sea hiper intuitiva»). En vez de
// las cajas de «Datos económicos» del CRM (interruptores en mayúsculas de 10 px,
// tres cajas de colores), cuatro preguntas en claro que escriben los MISMOS
// campos y con la MISMA lógica que `CalculatorForm`:
//   · cuánto cuesta la obra (`presupuesto`, con IVA o sin él: `toggleIVA`),
//     las placas solares (`presupuestoFotovoltaica`) y la reforma
//     (`presupuestoEnvolvente`); teclear un importe quita `presupuestoEstimado`;
//   · cuántos propietarios (`numOwners`, 1–10);
//   · a nombre de quién está (`titularType`: no particular → sin deducción ni
//     IRPF del bono, como el desplegable de siempre) con su `NotaTitular`;
//   · si cuenta la deducción en la renta (`includeIrpf`, solo particular).
// «Ocultar coste obra» no va aquí: es el interruptor «Coste de la obra» de la
// tarjeta «En la propuesta» de la página.
// ─────────────────────────────────────────────────────────────────────────────

const TITULARES = [
    { k: 'particular', t: 'Particular' },
    { k: 'autonomo', t: 'Autónomo' },
    { k: 'empresa', t: 'Empresa' },
];

function CampoEuros({ id, etiqueta, ayuda, valor, onValor, formatDisplay, parseAmount, grande = false, placeholder = '0' }) {
    const [borrador, setBorrador] = useState(null);
    // Al entrar se ve el número limpio y con coma decimal («14876,03»), seleccionado;
    // cada tecla ya escribe el importe, así que solo enfocar no cambia nada (ni
    // quita la marca de «estimado»).
    return (
        <div className={`pp-campo${grande ? ' pp-grande' : ''}`}>
            <label htmlFor={id} className="pp-eti">{etiqueta}</label>
            <div className="pp-euros">
                <input
                    id={id}
                    type="text"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={placeholder}
                    value={borrador !== null ? borrador : formatDisplay(valor)}
                    onFocus={(e) => { setBorrador(parseFloat(valor) ? String(valor).replace('.', ',') : ''); requestAnimationFrame(() => e.target.select()); }}
                    onChange={(e) => { setBorrador(e.target.value); onValor(parseAmount(e.target.value)); }}
                    onBlur={() => setBorrador(null)}
                />
                <span aria-hidden="true">€</span>
            </div>
            {ayuda && <p className="pp-ayuda">{ayuda}</p>}
        </div>
    );
}

export function PresupuestoPartner({ inputs, onInputChange, toggleIVA, formatDisplay, parseAmount }) {
    const conIva = inputs.includeIVA === true || inputs.includeIVA === 'true';
    const titular = inputs.titularType || 'particular';
    const particular = titular === 'particular';
    const owners = Math.min(10, Math.max(1, parseInt(inputs.numOwners, 10) || 1));
    const estimado = inputs.presupuestoEstimado === true || inputs.presupuestoEstimado === 'true';
    const poner = (campo) => (num) => onInputChange((prev) => ({ ...prev, [campo]: num, presupuestoEstimado: false }));

    const elegirTitular = (val) => onInputChange((prev) => ({
        ...prev,
        titularType: val,
        // Lo mismo que los desplegables de siempre: fuera de particular no hay
        // deducción ni tributación del bono en la renta.
        ...(val !== 'particular' ? { aplicarIrpfCae: false, includeIrpf: false } : { includeIrpf: true }),
    }));

    return (
        <div className="pp">
            <div className="pp-bloque">
                <CampoEuros
                    id="pp-obra" grande
                    etiqueta={inputs.isReforma ? 'Precio de la aerotermia' : 'Precio de la obra'}
                    valor={inputs.presupuesto}
                    onValor={poner('presupuesto')}
                    formatDisplay={formatDisplay} parseAmount={parseAmount}
                />
                <div className="pp-seg" role="radiogroup" aria-label="El precio lleva IVA">
                    <button type="button" role="radio" aria-checked={conIva} className={conIva ? 'on' : ''} onClick={() => { if (!conIva) toggleIVA(true); }}>Con IVA</button>
                    <button type="button" role="radio" aria-checked={!conIva} className={!conIva ? 'on' : ''} onClick={() => { if (conIva) toggleIVA(false); }}>Sin IVA</button>
                </div>
                {estimado && (
                    <p className="pp-aviso">Es un precio estimado. Pon el de tu presupuesto y la propuesta saldrá con él.</p>
                )}
            </div>

            <div className="pp-fila">
                <CampoEuros
                    id="pp-fv" etiqueta="Placas solares" ayuda="Solo si van en la misma obra."
                    valor={inputs.presupuestoFotovoltaica}
                    onValor={poner('presupuestoFotovoltaica')}
                    formatDisplay={formatDisplay} parseAmount={parseAmount}
                />
                {inputs.isReforma && (
                    <CampoEuros
                        id="pp-reforma" etiqueta="Reforma" ayuda="Ventanas, aislamiento…"
                        valor={inputs.presupuestoEnvolvente}
                        onValor={poner('presupuestoEnvolvente')}
                        formatDisplay={formatDisplay} parseAmount={parseAmount}
                    />
                )}
                <div className="pp-campo">
                    <span className="pp-eti" id="pp-owners-eti">Propietarios</span>
                    <div className="pp-paso" role="group" aria-labelledby="pp-owners-eti">
                        <button type="button" aria-label="Uno menos" disabled={owners <= 1}
                            onClick={() => onInputChange((prev) => ({ ...prev, numOwners: Math.max(1, owners - 1) }))}>−</button>
                        <output aria-live="polite">{owners}</output>
                        <button type="button" aria-label="Uno más" disabled={owners >= 10}
                            onClick={() => onInputChange((prev) => ({ ...prev, numOwners: Math.min(10, owners + 1) }))}>+</button>
                    </div>
                    <p className="pp-ayuda">Los que figuran en la escritura.</p>
                </div>
            </div>

            <div className="pp-bloque">
                <span className="pp-eti" id="pp-titular-eti">¿A nombre de quién está la vivienda?</span>
                <div className="pp-seg" role="radiogroup" aria-labelledby="pp-titular-eti">
                    {TITULARES.map((o) => (
                        <button key={o.k} type="button" role="radio" aria-checked={titular === o.k}
                            className={titular === o.k ? 'on' : ''} onClick={() => { if (titular !== o.k) elegirTitular(o.k); }}>{o.t}</button>
                    ))}
                </div>
                <NotaTitular tipo={titular} />
                {particular && (
                    <label className="pp-check">
                        <input type="checkbox" checked={inputs.includeIrpf !== false && inputs.includeIrpf !== 'false'}
                            onChange={(e) => onInputChange((prev) => ({ ...prev, includeIrpf: e.target.checked }))} />
                        <span>
                            <b>Contar la deducción en su renta</b>
                            <small>Quítala si tu cliente no se la va a aplicar: las cuentas salen sin ella.</small>
                        </span>
                    </label>
                )}
            </div>
        </div>
    );
}
