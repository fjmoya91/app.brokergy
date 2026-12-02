import React, { useState, useEffect, useRef } from 'react';
import { Res060FCModal } from '../../calculator/components/Res060FCModal';
import { prudenteViaFm, motivosPrudenteTxt } from '../../calculator/logic/viaFm';

// ─── Umbrales del aviso de margen tras verificación ───────────────────────────
// El ahorro VERIFICADO (verificador, p. ej. Marwen) es un campo manual independiente
// del estimado. Cuando difiere, el margen puede estrecharse más que proporcionalmente:
// los costes fijos (certificados, legalización, comisión) no bajan con el volumen.
const MIN_MARGEN = 500;        // € — margen verificado mínimo aceptable
const MARGEN_DROP_PCT = 15;    // % — caída de margen (estimado → verificado) que avisa
const AHORRO_DELTA_PCT = 10;   // % — variación de ahorro que pide revisar la liquidación

// Fila de referencia compacta (Verificado / Propuesta / FM) bajo el valor
// principal. Etiqueta con color a la izquierda y valor a la derecha. `onClick`
// la hace pulsable (FM → popup; Verificado editable → empezar edición).
const RefRow = ({ labelText, labelClass, children, onClick, clickable, title, trailing }) => {
    const Comp = clickable ? 'button' : 'div';
    return (
        <Comp
            type={clickable ? 'button' : undefined}
            onClick={clickable ? onClick : undefined}
            onDoubleClick={clickable ? (e) => e.stopPropagation() : undefined}
            title={title}
            className={`w-full flex items-center justify-between gap-2 ${clickable ? 'group/ref cursor-pointer' : ''}`}
        >
            <span className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded ${labelClass}`}>{labelText}</span>
            <span className="flex items-center gap-1 min-w-0">
                {children}
                {trailing}
            </span>
        </Comp>
    );
};

// Movido fuera para evitar que React desmonte el componente en cada renderizado de ResumenEconomicoExpediente
const Metric = ({ label, value, sub, icon, color = 'text-white', chip = 'bg-white/10', accentBar = 'bg-white/30', tag, proposalValue, proposalDiff, verified, fc, onDoubleClick, isEditingVal, editValue, onEditChange, handleKeyDown, handleSaveLocal, onCancel, inputRef }) => {
    const hasVerifiedRow = verified && (verified.value != null || verified.editable);
    const hasRefs = hasVerifiedRow || proposalValue != null || (fc && fc.value != null);
    return (
    <div
        className={`flex-1 min-w-[220px] p-5 md:min-w-[190px] md:px-4 md:py-2 border-r border-white/5 last:border-0 group hover:bg-white/[0.02] transition-colors relative overflow-hidden max-md:min-w-0 max-md:p-3 max-md:border-0 max-md:rounded-xl max-md:bg-white/[0.03] ${onDoubleClick && !isEditingVal ? 'cursor-pointer' : ''}`}
        onDoubleClick={isEditingVal ? null : onDoubleClick}
    >
        {/* Acento superior de color por métrica */}
        <div className={`absolute top-0 left-4 right-4 h-[3px] rounded-full ${accentBar} opacity-70 group-hover:opacity-100 transition-opacity max-md:left-3 max-md:right-3`} />

        <div className="flex items-center gap-2 mb-1 max-md:mb-1.5">
            <span className={`w-6 h-6 rounded-lg flex items-center justify-center shrink-0 ${chip} ${color}`}>{icon}</span>
            <span className="text-[11px] font-black uppercase tracking-widest text-white/40 max-md:text-[10px] leading-tight">{label}</span>
            {tag && (
                <span className={`ml-auto text-[7px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded-full border whitespace-nowrap ${tag.tone === 'ok' ? 'text-amber-400 bg-amber-400/10 border-amber-400/30' : 'text-white/35 bg-white/[0.04] border-white/10'}`}>
                    {tag.text}
                </span>
            )}
        </div>

        {isEditingVal ? (
            <div
                className="flex items-center gap-2 animate-in fade-in zoom-in-95 duration-200"
                onDoubleClick={e => e.stopPropagation()}
                onClick={e => e.stopPropagation()}
            >
                <div className="relative group/input flex items-center">
                    <input
                        ref={inputRef}
                        type="number"
                        step="1"
                        value={editValue}
                        onChange={e => onEditChange(e.target.value)}
                        onKeyDown={handleKeyDown}
                        className="bg-bkg-elevated border border-brand/50 rounded-lg px-2.5 py-1.5 text-3xl font-black text-brand w-36 focus:outline-none focus:ring-2 focus:ring-brand/20 shadow-xl max-md:text-2xl max-md:w-32"
                    />
                    <span className="ml-2 text-[11px] font-black text-brand/50 uppercase tracking-tighter">€/MWh</span>
                </div>

                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); handleSaveLocal(); }}
                    className="p-1.5 bg-brand text-bkg-deep rounded-lg hover:scale-110 active:scale-95 transition-all shadow-lg shadow-brand/20"
                    title="Aceptar"
                >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                </button>
                <button
                    type="button"
                    onClick={(e) => { e.stopPropagation(); onCancel(); }}
                    className="p-1.5 bg-white/5 text-white/40 rounded-lg hover:text-white hover:bg-white/10 transition-all"
                    title="Cancelar"
                >
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                    </svg>
                </button>
            </div>
        ) : (
            <div className={`text-[26px] md:text-[23px] font-black tracking-tight leading-none ${color} flex items-baseline gap-1.5 max-md:text-2xl`}>
                {value}
                {onDoubleClick && (
                    <svg className="w-4 h-4 text-white/10 group-hover:text-brand/50 transition-colors max-md:w-3.5 max-md:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                    </svg>
                )}
            </div>
        )}

        {sub && <div className="text-[10px] font-bold text-white/30 uppercase tracking-tight mt-1 max-md:hidden">{sub}</div>}

        {/* Bloque de referencias: Verificado / Propuesta / FM agrupados bajo
            un único separador, cada uno con etiqueta de color a la izquierda. */}
        {hasRefs && (
            <div className="mt-1.5 pt-1.5 border-t border-white/[0.07] space-y-0.5">
                {/* VERIFICADO: dato manual (read-only en Ayuda/Ganancia; editable en Volumen). */}
                {hasVerifiedRow && (
                    verified.editable && verified.isEditing ? (
                        <div className="flex items-center gap-1.5" onClick={e => e.stopPropagation()} onDoubleClick={e => e.stopPropagation()}>
                            <span className="text-[8px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded bg-amber-400/10 text-amber-400/90">Verif.</span>
                            <input
                                ref={verified.inputRef}
                                type="number"
                                step="1"
                                value={verified.editValue}
                                onChange={e => verified.onChange(e.target.value)}
                                onKeyDown={verified.onKeyDown}
                                className="bg-bkg-elevated border border-amber-400/50 rounded px-1.5 py-0.5 text-xs font-black text-amber-300 w-20 focus:outline-none focus:ring-2 focus:ring-amber-400/20"
                            />
                            <span className="text-[8px] font-black text-amber-400/50 uppercase tracking-tighter">kWh</span>
                            <button type="button" onClick={(e) => { e.stopPropagation(); verified.onSave(); }} className="p-1 text-amber-400 hover:scale-110 active:scale-95 transition-all ml-auto" title="Aceptar">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>
                            </button>
                            <button type="button" onClick={(e) => { e.stopPropagation(); verified.onCancel(); }} className="p-1 text-white/30 hover:text-white transition-all" title="Cancelar">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                            </button>
                        </div>
                    ) : (
                        <RefRow
                            labelText="Verificado"
                            labelClass="bg-amber-400/10 text-amber-400/90"
                            clickable={!!verified.editable}
                            onClick={verified.editable ? (e) => { e.stopPropagation(); verified.onStart(); } : undefined}
                            title="Ahorro verificado por el verificador (dato manual). Base del pago real al cliente y del margen."
                            trailing={verified.editable ? (
                                <svg className="w-3 h-3 text-white/15 group-hover/ref:text-amber-400/60 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                </svg>
                            ) : null}
                        >
                            {verified.value != null ? (
                                <span className={`text-[11px] font-bold tracking-tight tabular-nums ${verified.diff ? 'text-amber-300' : 'text-white/60'}`}>{verified.value}</span>
                            ) : (
                                <span className="text-[11px] font-bold text-white/35 italic">añadir…</span>
                            )}
                        </RefRow>
                    )
                )}

                {/* PROPUESTA: valor presentado al cliente en la oportunidad. */}
                {proposalValue != null && (
                    <RefRow
                        labelText="Propuesta"
                        labelClass="bg-white/[0.06] text-white/45"
                        title="Valor que se presentó al cliente en la oportunidad"
                        trailing={proposalDiff ? (
                            <svg className="w-3 h-3 text-amber-400/70 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 9v2m0 4h.01M5.07 19h13.86c1.54 0 2.5-1.67 1.73-3L13.73 4a2 2 0 00-3.46 0L3.34 16c-.77 1.33.19 3 1.73 3z" />
                            </svg>
                        ) : null}
                    >
                        <span className={`text-[11px] font-bold tracking-tight tabular-nums ${proposalDiff ? 'text-amber-400/90' : 'text-white/50'}`}>{proposalValue}</span>
                    </RefRow>
                )}

                {/* Vía del factor multiplicador (RES060_FM o la RES09x_FM de la zona),
                    Resolución publicada el 7/11/2026. Clic → popup de desglose. Si algo
                    impide pedirlo (fechas, ya presentado, sólido) se dice aquí. */}
                {fc && fc.value != null && (
                    <RefRow
                        labelText={fc.elegible === false ? `${fc.ficha} · NO` : fc.ficha}
                        labelClass={fc.elegible === false ? 'bg-red-400/10 text-red-300' : 'bg-violet-400/10 text-violet-300'}
                        clickable
                        onClick={(e) => { e.stopPropagation(); fc.onClick && fc.onClick(); }}
                        title={fc.elegible === false
                            ? `No se puede pedir por el factor multiplicador: ${fc.motivo}`
                            : `Ver desglose de la ficha ${fc.ficha} (vía del factor multiplicador)`}
                        trailing={(
                            <svg className="w-3 h-3 text-violet-400/50 group-hover/ref:text-violet-300 transition-colors shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
                            </svg>
                        )}
                    >
                        <span className="text-[11px] font-bold tracking-tight tabular-nums text-violet-300">{fc.value}</span>
                    </RefRow>
                )}
                {/* La cifra PRUDENTE de la vía FM: sin el ACS supuesto / como hibridación
                    si la bomba no llega a la carga de diseño (11/11/2026). */}
                {fc && fc.prudente != null && fc.elegible !== false && (
                    <RefRow
                        labelText="FM prudente"
                        labelClass="bg-amber-400/10 text-amber-300"
                        title={`Cifra FM prudente: ${fc.prudenteTxt}`}
                    >
                        <span className="text-[11px] font-bold tracking-tight tabular-nums text-amber-300">{fc.prudente}</span>
                    </RefRow>
                )}
            </div>
        )}

        {onDoubleClick && !isEditingVal && (
            <div className="absolute top-2.5 right-2.5 opacity-0 group-hover:opacity-100 transition-opacity bg-brand/10 text-brand text-[8px] font-black uppercase px-2 py-0.5 rounded-full border border-brand/20 backdrop-blur-sm">
                Doble clic para editar
            </div>
        )}
    </div>
    );
};

export function ResumenEconomicoExpediente({ results, proposal, onUpdatePrice, onLivePrice, onUpdateVerified, onLiveVerified }) {
    const [isEditing, setIsEditing] = useState(false);
    // En móvil el panel vive fijo abajo y arranca plegado (tira compacta) para no
    // tapar el formulario; se expande a matriz 2×2 al tocar. En escritorio no aplica.
    const [collapsed, setCollapsed] = useState(true);
    const [editValue, setEditValue] = useState('');
    const inputRef = useRef(null);
    // Valor previo al empezar a editar, para poder revertir si se cancela
    // (mientras se edita reflejamos el cambio en vivo en el resto de la app).
    const originalRef = useRef(null);

    // ─── Edición del ahorro VERIFICADO (línea editable de la tarjeta "Volumen CAEs") ──
    const [isEditingVerif, setIsEditingVerif] = useState(false);
    const [editVerif, setEditVerif] = useState('');
    const inputRefVerif = useRef(null);
    const originalRefVerif = useRef(null);

    // Popup de desglose vía FM (mismo componente que la calculadora).
    const [showFcModal, setShowFcModal] = useState(false);

    // Foco en el campo que se acaba de abrir para editar.
    useEffect(() => {
        if (isEditing) {
            inputRef.current?.focus();
            inputRef.current?.select();
        }
    }, [isEditing]);

    useEffect(() => {
        if (isEditingVerif) {
            inputRefVerif.current?.focus();
            inputRefVerif.current?.select();
        }
    }, [isEditingVerif]);

    // ⚠ Todos los hooks van ARRIBA de este `return`. Tres de ellos estaban
    // debajo, y entonces el render sin `results` declaraba menos que el de
    // después: React lo corta con el error #310 y el panel entero desaparece.
    if (!results) return null;

    const {
        savingsKwh = 0,
        savingsPercent = 0,
        totalAyuda = 0,
        caeBonus = 0,
        caePriceBrokergy = 0,
        profitBrokergy = 0,
        finalPriceClient = 0,
        // ── Verificación de ahorro (campo manual, junto al estimado) ──
        savingsKwhVerificado = null,
        caeBonusVerificado = null,
        profitBrokergyVerificado = null,
        // El ahorro viene de la oportunidad porque el expediente aún no tiene CEE.
        ahorroHeredado = false,
        // ── Vía del factor multiplicador (RES060_FM / RES09x_FM, BOE-A-2026-23367) ──
        res060fc = null,
        financialsRes060FC = null,
        res060fcInputs = null,
    } = results;

    const hasFc = !!(res060fc && res060fc.cae > 0 && financialsRes060FC);
    // La cifra PRUDENTE de la vía FM (logic/viaFm.js), si la cifra supone algo.
    const pruFm = hasFc ? prudenteViaFm({ res060fc, financialsRes060FC }) : null;
    const pruFmTxt = pruFm ? motivosPrudenteTxt(pruFm.motivos, pruFm.potencia?.noCubre ? pruFm.potencia.cobertura * 100 : null) : '';
    // Fila «FM» de cada métrica: la ficha que toca y, si algo impide pedirlo, el porqué.
    const fcRef = (value, prudente = null) => (hasFc ? {
        value,
        onClick: () => setShowFcModal(true),
        ficha: res060fc.ficha || 'RES060_FM',
        elegible: res060fc.elegible,
        motivo: (res060fc.avisos || []).find((a) => a.tono === 'bloquea')?.texto,
        prudente,
        prudenteTxt: pruFmTxt,
    } : null);
    // Result con la forma que espera Res060FCModal: la comparativa "actual" usa el ESTIMADO.
    const fcModalResult = hasFc ? {
        res060fc,
        financialsRes060FC,
        savings: { savingsKwh },
        financials: { caeBonus, profitBrokergy },
    } : null;

    // ─── Propuesta original presentada al cliente en la oportunidad ──────────────
    const fmtMwh = (n) => `${((n || 0) / 1000).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MWh`;
    const fmtKwh = (n) => `${Math.round(n || 0).toLocaleString('es-ES')} kWh`;
    const fmtEur = (n) => `${Math.round(n || 0).toLocaleString('es-ES')} €`;
    const fmtPrice = (n) => `${Math.round(n || 0).toLocaleString('es-ES')} €/MWh`;
    const prop = proposal || null;

    // ─── Estado de verificación ──────────────────────────────────────────────
    const hasVerified = savingsKwhVerificado != null;
    const verifKwh = savingsKwhVerificado;

    // ─── Aviso de margen (solo cuando hay verificado) ─────────────────────────
    let alerta = null;
    if (hasVerified && profitBrokergyVerificado != null) {
        const dropPct = profitBrokergy > 0 ? ((profitBrokergy - profitBrokergyVerificado) / profitBrokergy) * 100 : 0;
        const ahorroDeltaPct = savingsKwh > 0 ? (Math.abs((verifKwh || 0) - savingsKwh) / savingsKwh) * 100 : 0;
        const belowMin = profitBrokergyVerificado < MIN_MARGEN;
        const bigDrop = dropPct > MARGEN_DROP_PCT;
        const bigDelta = ahorroDeltaPct > AHORRO_DELTA_PCT;
        if (belowMin || bigDrop || bigDelta) {
            alerta = {
                dropPct,
                ahorroDeltaPct,
                belowMin, bigDrop, bigDelta,
                severe: belowMin || profitBrokergyVerificado < 0,
                ahorroSign: (verifKwh || 0) - savingsKwh >= 0 ? '+' : '−'
            };
        }
    }

    // ─── Handlers: precio CAE cliente (edición primaria) ──────────────────────
    const handleDoubleClick = (e) => {
        e.stopPropagation();
        const cur = Math.round(finalPriceClient);
        originalRef.current = cur;
        setEditValue(cur.toString());
        setIsEditing(true);
    };

    const handleLiveChange = (raw) => {
        setEditValue(raw);
        const val = parseFloat(raw);
        if (!isNaN(val) && onLivePrice) onLivePrice(val);
    };

    const handleSaveLocal = () => {
        const val = parseFloat(editValue);
        if (!isNaN(val)) {
            onUpdatePrice(val);
        }
        setIsEditing(false);
    };

    const handleCancel = () => {
        if (onLivePrice && originalRef.current != null) onLivePrice(originalRef.current);
        setIsEditing(false);
    };

    const handleKeyDown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); handleSaveLocal(); }
        if (e.key === 'Escape') { e.preventDefault(); handleCancel(); }
    };

    // ─── Handlers: ahorro verificado (en MWh) ─────────────────────────────────
    const handleVerifStart = () => {
        // El verificador da el dato en kWh (= CAEs). Arranca en el verificado si lo hay;
        // si no, en el estimado vigente (en kWh) para ajustar desde ahí.
        const curKwh = Math.round(hasVerified ? verifKwh : savingsKwh);
        // Para revertir al cancelar: si no había verificado previo, volvemos a null.
        originalRefVerif.current = hasVerified ? curKwh : null;
        setEditVerif(curKwh.toString());
        setIsEditingVerif(true);
    };

    const handleVerifLiveChange = (raw) => {
        setEditVerif(raw);
        const val = parseFloat(raw);
        if (onLiveVerified) onLiveVerified(isNaN(val) ? null : val);
    };

    const handleVerifSave = () => {
        const val = parseFloat(editVerif);
        if (onUpdateVerified) onUpdateVerified(isNaN(val) ? null : val);
        setIsEditingVerif(false);
    };

    const handleVerifCancel = () => {
        if (onLiveVerified) onLiveVerified(originalRefVerif.current);
        setIsEditingVerif(false);
    };

    const handleVerifKeyDown = (e) => {
        if (e.key === 'Enter') { e.preventDefault(); handleVerifSave(); }
        if (e.key === 'Escape') { e.preventDefault(); handleVerifCancel(); }
    };

    // Config de la línea "Verificado" (editable solo en Volumen).
    const verifEditProps = {
        isEditing: isEditingVerif,
        editValue: editVerif,
        onChange: handleVerifLiveChange,
        onKeyDown: handleVerifKeyDown,
        onSave: handleVerifSave,
        onCancel: handleVerifCancel,
        onStart: handleVerifStart,
        inputRef: inputRefVerif,
    };

    // Una sola fuente de verdad para las 4 métricas → se reutiliza tanto en la fila
    // de escritorio / matriz 2×2 (móvil expandido) como en la tira compacta (móvil plegado).
    // Los valores PRIMARIOS son siempre el ESTIMADO (dinámico, como hasta ahora).
    const metrics = [
        {
            key: 'volumen',
            label: 'Volumen CAEs',
            value: `${(savingsKwh / 1000).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} MWh`,
            num: `${(savingsKwh / 1000).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
            unit: 'MWh',
            accent: 'via-green-400/60',
            chip: 'bg-green-500/10',
            accentBar: 'bg-green-400',
            unitColor: 'text-green-400/50',
            sub: ahorroHeredado
                ? 'Supuesto de la oportunidad · pdte. CEE inicial'
                : `${Math.round(savingsKwh).toLocaleString('es-ES')} CAEs (1 kWh = 1 CAE)`,
            proposalValue: prop ? fmtMwh(prop.savingsKwh) : null,
            proposalDiff: prop ? fmtMwh(prop.savingsKwh) !== fmtMwh(savingsKwh) : false,
            tag: ahorroHeredado
                ? { text: 'Supuesto', tone: 'muted' }
                : (hasVerified ? { text: 'Verificado', tone: 'ok' } : { text: 'Pdte. verif.', tone: 'muted' }),
            verified: {
                value: hasVerified ? fmtKwh(verifKwh) : null,
                diff: hasVerified ? fmtKwh(verifKwh) !== fmtKwh(savingsKwh) : false,
                editable: !ahorroHeredado,
                ...verifEditProps,
            },
            fc: hasFc ? fcRef(fmtMwh(res060fc.cae), pruFm ? fmtMwh(pruFm.kwh) : null) : null,
            color: 'text-green-400',
            icon: (
                <svg className="w-4 h-4 max-md:w-3.5 max-md:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M13 10V3L4 14h7v7l9-11h-7z" />
                </svg>
            ),
        },
        {
            key: 'ayuda',
            label: 'Ayuda Cliente',
            value: `${Math.round(caeBonus).toLocaleString('es-ES')} €`,
            num: `${Math.round(caeBonus).toLocaleString('es-ES')}`,
            unit: '€',
            accent: 'via-amber-400/70',
            chip: 'bg-brand/10',
            accentBar: 'bg-brand',
            unitColor: 'text-brand/60',
            sub: 'Bono CAE Directo',
            proposalValue: prop ? fmtEur(prop.caeBonus) : null,
            proposalDiff: prop ? fmtEur(prop.caeBonus) !== fmtEur(caeBonus) : false,
            verified: hasVerified ? {
                value: fmtEur(caeBonusVerificado),
                diff: fmtEur(caeBonusVerificado) !== fmtEur(caeBonus),
                editable: false,
            } : null,
            fc: hasFc ? fcRef(fmtEur(financialsRes060FC.caeBonus), pruFm ? fmtEur(pruFm.eur) : null) : null,
            color: 'text-brand',
            icon: (
                <svg className="w-4 h-4 max-md:w-3.5 max-md:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
            ),
        },
        {
            key: 'precio',
            label: 'Precio CAE',
            value: `${Math.round(finalPriceClient).toLocaleString('es-ES')} €/MWh`,
            num: `${Math.round(finalPriceClient).toLocaleString('es-ES')}`,
            unit: '€/MWh',
            accent: 'via-white/30',
            chip: 'bg-slate-400/15',
            accentBar: 'bg-slate-400',
            unitColor: 'text-white/50',
            sub: 'Precio pagado al cliente',
            proposalValue: prop ? fmtPrice(prop.finalPriceClient) : null,
            proposalDiff: prop ? fmtPrice(prop.finalPriceClient) !== fmtPrice(finalPriceClient) : false,
            color: 'text-white',
            // Con el ahorro heredado los importes son los guardados en la propuesta,
            // no un cálculo vivo: editar el precio no recalcularía nada.
            editable: !ahorroHeredado,
            icon: (
                <svg className="w-4 h-4 max-md:w-3.5 max-md:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z" />
                </svg>
            ),
        },
        {
            key: 'ganancia',
            label: 'Ganancia BRKRGY',
            value: `${Math.round(profitBrokergy).toLocaleString('es-ES')} €`,
            num: `${Math.round(profitBrokergy).toLocaleString('es-ES')}`,
            unit: '€',
            accent: 'via-cyan-400/60',
            chip: 'bg-cyan-500/10',
            accentBar: 'bg-cyan-400',
            unitColor: 'text-cyan-400/50',
            sub: 'Margen tras ajuste',
            proposalValue: prop ? fmtEur(prop.profitBrokergy) : null,
            proposalDiff: prop ? fmtEur(prop.profitBrokergy) !== fmtEur(profitBrokergy) : false,
            verified: hasVerified ? {
                value: fmtEur(profitBrokergyVerificado),
                diff: fmtEur(profitBrokergyVerificado) !== fmtEur(profitBrokergy),
                editable: false,
            } : null,
            fc: hasFc ? fcRef(fmtEur(financialsRes060FC.profitBrokergy)) : null,
            color: 'text-cyan-400',
            icon: (
                <svg className="w-4 h-4 max-md:w-3.5 max-md:h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                </svg>
            ),
        },
    ];

    // En móvil arranca plegado; si se está editando (precio o verificado) forzamos la vista completa.
    const showFull = !collapsed || isEditing || isEditingVerif;

    const renderMetric = (m) => (
        <Metric
            key={m.key}
            label={m.label}
            value={m.value}
            sub={m.sub}
            icon={m.icon}
            color={m.color}
            chip={m.chip}
            accentBar={m.accentBar}
            tag={m.tag}
            proposalValue={m.proposalValue}
            proposalDiff={m.proposalDiff}
            verified={m.verified}
            fc={m.fc}
            {...(m.editable ? {
                onDoubleClick: handleDoubleClick,
                isEditingVal: isEditing,
                editValue,
                onEditChange: handleLiveChange,
                handleKeyDown,
                handleSaveLocal,
                onCancel: handleCancel,
                inputRef,
            } : {})}
        />
    );

    return (
        <div className="bg-bkg-surface border border-white/[0.08] rounded-2xl overflow-hidden mb-6 shadow-2xl animate-in fade-in slide-in-from-top-4 duration-500 max-md:mb-0 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:shadow-none">
            {/* Aviso de margen tras verificación (estimado → verificado). */}
            {alerta && (
                <div className={`flex items-start gap-2.5 px-4 py-2.5 border-b ${alerta.severe ? 'bg-red-500/10 border-red-500/20' : 'bg-amber-500/10 border-amber-500/20'} max-md:px-3`}>
                    <svg className={`w-4 h-4 shrink-0 mt-0.5 ${alerta.severe ? 'text-red-400' : 'text-amber-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                    </svg>
                    <div className="text-[11px] font-bold leading-snug">
                        <span className={alerta.severe ? 'text-red-300' : 'text-amber-300'}>
                            {alerta.belowMin
                                ? 'Margen por debajo del mínimo'
                                : alerta.bigDrop
                                    ? 'Caída de margen relevante'
                                    : 'Variación de ahorro relevante'} tras verificación.
                        </span>
                        <span className="text-white/40 ml-1">
                            Margen verificado {fmtEur(profitBrokergyVerificado)} ({alerta.dropPct >= 0 ? '−' : '+'}{Math.abs(Math.round(alerta.dropPct))}% vs estimado) · Ahorro {alerta.ahorroSign}{Math.round(alerta.ahorroDeltaPct)}%. Revisa la liquidación.
                        </span>
                    </div>
                </div>
            )}

            {/* ═══ MÓVIL: banner flotante con el MISMO formato que el de la oportunidad ═══
                Tarjeta única redondeada (overflow-hidden → esquinas limpias, sin picos).
                Plegado = 4 columnas (nº grande + unidad + etiqueta).
                Al pulsar → se abre el desplegable editable (matriz 2×2). */}
            <div className="md:hidden rounded-2xl overflow-hidden border border-white/10 bg-bkg-surface backdrop-blur-2xl shadow-[0_10px_40px_rgba(0,0,0,0.35)]">
                {showFull ? (
                        <>
                            <button
                                type="button"
                                onClick={() => setCollapsed(true)}
                                className="w-full flex items-center justify-center gap-1.5 py-2 text-white/40 active:text-white/70 transition-colors border-b border-white/[0.06]"
                            >
                                <span className="text-[9px] font-black uppercase tracking-widest">Ocultar resumen</span>
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
                                </svg>
                            </button>
                            <div className="grid grid-cols-2 gap-2 p-2">
                                {metrics.map(renderMetric)}
                            </div>
                        </>
                    ) : (
                        <button
                            type="button"
                            onClick={() => setCollapsed(false)}
                            className="w-full flex items-stretch divide-x divide-white/[0.06] overflow-x-auto scrollbar-hide"
                        >
                            {metrics.map((m) => (
                                <div key={m.key} className="flex-1 min-w-[84px] relative flex flex-col items-center justify-center px-2 py-2.5 shrink-0">
                                    <div className={`absolute top-0 left-5 right-5 h-px bg-gradient-to-r from-transparent ${m.accent} to-transparent`} />
                                    <div className="flex items-baseline gap-0.5 relative">
                                        <span className={`text-[19px] font-black tracking-tight tabular-nums leading-none ${m.color}`}>{m.num}</span>
                                        <span className={`text-[11px] font-bold ml-0.5 ${m.unitColor}`}>{m.unit}</span>
                                    </div>
                                    <span className="text-[8px] font-bold uppercase tracking-[0.16em] text-white/40 mt-1 relative whitespace-nowrap">{m.label}</span>
                                </div>
                            ))}
                        </button>
                    )}
            </div>

            {/* ═══ ESCRITORIO: fila de 4 métricas (sin cambios) ═══ */}
            <div className="hidden md:flex divide-x divide-white/5">
                {metrics.map(renderMetric)}
            </div>

            {/* Popup de desglose vía FM (mismo que la calculadora) */}
            <Res060FCModal
                verMargen
                isOpen={showFcModal}
                onClose={() => setShowFcModal(false)}
                result={fcModalResult}
                inputs={res060fcInputs}
            />
        </div>
    );
}
