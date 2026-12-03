import React, { useState, useEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { useModal } from '../../../context/ModalContext';
import { useAuth } from '../../../context/AuthContext';
import { getRoleFlags } from '../../../utils/roleFlags';
import { LoteDetailModal } from '../components/LoteDetailModal';
import { LogoEmpresa } from '../../../components/LogoEmpresa';
import { LotesResumen } from '../components/LotesResumen';
import { PedirAlSoModal } from '../components/PedirAlSoModal';
import { BotonCarpetaLocal } from '../components/BotonCarpetaLocal';
import { SujetoObligadoPanel } from '../components/SujetoObligadoPanel';
import { loteEstadoBadge } from '../loteConstants';
import { useVistaGuardada, useGuardarVista } from '../../../utils/memoriaVista';
import { computeLoteEco, vencimientoFacturaSo } from '../logic/loteEco';
import { puntoPagoClientes } from '../logic/pagoClientesLote';

const presName = (p) => p ? (p.acronimo || p.razon_social || '—') : null;
const eur = (n) => (Number(n) || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });
const mwh = (n) => `${((Number(n) || 0) / 1000).toLocaleString('es-ES', { maximumFractionDigits: 1 })} MWh`;
const kwh = (n) => `${Math.round(Number(n) || 0).toLocaleString('es-ES')} kWh`;

// ─── Modal de creación ──────────────────────────────────────────────────────────
function CrearLoteModal({ soList, onClose, onCreated }) {
    const { showAlert } = useModal();
    const [soId, setSoId] = useState('');
    const [notas, setNotas] = useState('');
    const [saving, setSaving] = useState(false);

    const crear = async () => {
        if (!soId) { showAlert('Selecciona el Sujeto Obligado', 'Falta dato', 'warning'); return; }
        setSaving(true);
        try {
            const { data } = await axios.post('/api/lotes', { sujeto_obligado_id: soId, notas: notas.trim() || null });
            onCreated(data);
        } catch (err) {
            showAlert(err.response?.data?.error || 'Error al crear el lote', 'Error', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[300] flex items-start justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in overflow-y-auto">
            <div className="bg-bkg-deep border border-white/[0.08] rounded-2xl w-full max-w-lg my-12 shadow-2xl">
                <div className="flex items-center justify-between p-6 border-b border-white/[0.06]">
                    <h2 className="text-sm font-black text-white uppercase tracking-wider">Nuevo Lote</h2>
                    <button onClick={onClose} className="p-2 text-white/30 hover:text-white transition-colors">
                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                    </button>
                </div>
                <div className="p-6 space-y-4">
                    <div>
                        <label className="block text-[10px] uppercase tracking-[0.2em] font-black text-white/30 mb-2">Sujeto Obligado</label>
                        <select value={soId} onChange={e => setSoId(e.target.value)}
                            className="w-full bg-bkg-surface border border-white/[0.08] rounded-xl px-4 py-3 text-sm text-white focus:border-brand/40 focus:outline-none">
                            <option value="">— Selecciona Sujeto Obligado —</option>
                            {soList.map(p => <option key={p.id_empresa} value={p.id_empresa}>{presName(p)} {p.cif ? `(${p.cif})` : ''}</option>)}
                        </select>
                        {soList.length === 0 && (
                            <p className="text-[11px] text-amber-400/80 mt-2">No hay ningún prescriptor de tipo SUJETO OBLIGADO dado de alta. Créalo primero en Prescriptores.</p>
                        )}
                    </div>
                    <div>
                        <label className="block text-[10px] uppercase tracking-[0.2em] font-black text-white/30 mb-2">Notas (opcional)</label>
                        <textarea value={notas} onChange={e => setNotas(e.target.value)} rows={2}
                            className="w-full bg-bkg-surface border border-white/[0.08] rounded-xl px-4 py-3 text-sm text-white focus:border-brand/40 focus:outline-none resize-none" />
                    </div>
                    <p className="text-[11px] text-white/30">El lote se crea en <b className="text-white/50">BORRADOR</b>. El año y la CCAA se fijan al añadir el primer expediente; el Verificador se asigna después.</p>
                </div>
                <div className="flex items-center justify-end gap-3 p-6 border-t border-white/[0.06]">
                    <button onClick={onClose} className="px-4 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest text-white/50 hover:text-white transition-colors">Cancelar</button>
                    <button onClick={crear} disabled={saving || !soId}
                        className="px-5 py-2.5 rounded-xl text-xs font-black uppercase tracking-widest bg-gradient-to-r from-brand to-brand-700 text-bkg-deep disabled:opacity-40 transition-all">
                        {saving ? 'Creando…' : 'Crear Lote'}
                    </button>
                </div>
            </div>
        </div>
    );
}

// ─── Vista principal ────────────────────────────────────────────────────────────
export function LotesView({ onNavigate }) {
    const { showAlert } = useModal();
    const { user } = useAuth();
    // Solo ADMIN ve el margen/beneficio de Brokergy. El TRABAJADOR opera lotes sin cifras de venta al S.O.
    const { canSeeMargin } = getRoleFlags(user);
    const [lotes, setLotes] = useState([]);
    const [soList, setSoList] = useState([]);
    const [verList, setVerList] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [showCrear, setShowCrear] = useState(false);
    const [detailId, setDetailId] = useState(null);
    // El filtro se recuerda mientras dure la sesión: la vista se remonta al
    // cambiar de pestaña. Ver utils/memoriaVista.js.
    const memoria = useVistaGuardada('lotes');
    const [filtroEstado, setFiltroEstado] = useState(memoria.estado || 'TODO');
    useGuardarVista('lotes', { estado: filtroEstado });
    // Petición al S.O. sobre VARIOS lotes (hoy: el pago de la verificación). El
    // cuadro de mando decide cuál se puede hacer; aquí solo se abre el envío.
    const [peticionSo, setPeticionSo] = useState(null);
    // «Lotes» (la lista de siempre) o «Vista S.O.»: la misma cartera mirada como la
    // mira el Sujeto Obligado — su obligación del año y cómo vamos con ella.
    const [modo, setModo] = useState(() => {
        try { return localStorage.getItem('lotes.modo') === 'SO' ? 'SO' : 'LOTES'; } catch { return 'LOTES'; }
    });
    const cambiarModo = (m) => { setModo(m); try { localStorage.setItem('lotes.modo', m); } catch { /* sin almacenamiento */ } };

    const fetchLotes = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/lotes');
            setLotes(Array.isArray(data) ? data : []);
        } catch (err) {
            setError(err.response?.data?.error || 'Error al cargar los lotes');
        } finally {
            setLoading(false);
        }
    }, []);

    const fetchPrescriptores = useCallback(async () => {
        try {
            const { data } = await axios.get('/api/prescriptores');
            const all = Array.isArray(data) ? data : [];
            setSoList(all.filter(p => p.tipo_empresa === 'SUJETO_OBLIGADO'));
            setVerList(all.filter(p => p.tipo_empresa === 'VERIFICADOR'));
        } catch { /* no bloquear la vista */ }
    }, []);

    useEffect(() => { fetchLotes(); fetchPrescriptores(); }, [fetchLotes, fetchPrescriptores]);

    // El recuento por estado y el filtro viven en el cuadro de mando (LotesResumen):
    // sus píldoras son las que filtran, así que aquí no hace falta contar nada.
    //
    // `filtroEstado` = 'TODO', un estado concreto, o el pseudo-filtro DOC_PENDIENTE
    // (lotes con algún documento firmado que nadie ha revisado todavía).
    const visibles = useMemo(() => {
        if (filtroEstado === 'TODO') return lotes;
        if (filtroEstado === 'DOC_PENDIENTE') {
            return lotes.filter(l => (l.documentos_so || []).some(d => d?.signed_link && !d?.validado_at));
        }
        return lotes.filter(l => l.estado === filtroEstado);
    }, [lotes, filtroEstado]);

    return (
        <div className={modo === 'SO' ? 'w-full min-h-full relative z-10' : 'animate-fade-in w-full max-w-[1600px] mx-auto px-6 sm:px-10 py-10 relative z-10'}>
            {/* La «Vista S.O.» va a todo el ancho, en papel crema como Facturación
                (regla 164), con su propia cabecera y el conmutador dentro. */}
            {modo === 'SO' && (
                <SujetoObligadoPanel lotes={lotes} soList={soList} canEdit={canSeeMargin} onAbrirLote={setDetailId}
                    cargando={loading} errorLotes={error} onModo={cambiarModo} onNuevoLote={() => setShowCrear(true)} />
            )}

            {/* Header */}
            {modo === 'LOTES' && <div className="flex items-center justify-between gap-4 flex-wrap mb-8">
                <div>
                    <h1 className="text-2xl font-black text-white tracking-tight">Lotes</h1>
                    <p className="text-sm text-white/40 mt-1">Agrupación de expedientes para envío a Sujeto Obligado y Verificador.</p>
                </div>
                <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center p-1 rounded-xl bg-bkg-surface border border-white/[0.06]">
                    {[['LOTES', 'Lotes'], ['SO', 'Vista S.O.']].map(([id, txt]) => (
                        <button key={id} type="button" onClick={() => cambiarModo(id)}
                            className={`px-4 py-2 rounded-lg text-[11px] font-black uppercase tracking-widest transition-all ${modo === id ? 'bg-white/10 text-white' : 'text-white/40 hover:text-white'}`}>
                            {txt}
                        </button>
                    ))}
                </div>
                <button onClick={() => setShowCrear(true)}
                    className="flex items-center gap-2 px-5 py-3 rounded-xl text-xs font-black uppercase tracking-widest bg-gradient-to-r from-brand to-brand-700 text-bkg-deep shadow-lg shadow-brand/20 hover:shadow-brand/30 transition-all">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                    Nuevo Lote
                </button>
                </div>
            </div>}

            {/* Cuadro de mando — resume lo que se está viendo (respeta el filtro), para
                que el total de arriba cuadre siempre con las tarjetas de abajo. */}
            {modo === 'LOTES' && !loading && !error && (
                <LotesResumen
                    lotes={visibles}
                    todosLotes={lotes}
                    canSeeMargin={canSeeMargin}
                    filtroEstado={filtroEstado}
                    onFiltrar={setFiltroEstado}
                    onPedirAlSo={setPeticionSo}
                />
            )}

            {/* Lista */}
            {modo === 'SO' ? null : loading ? (
                <div className="text-center py-20 text-white/30 text-sm">Cargando lotes…</div>
            ) : error ? (
                <div className="text-center py-20 text-red-400 text-sm">{error}</div>
            ) : visibles.length === 0 ? (
                <div className="text-center py-20 border border-dashed border-white/10 rounded-2xl">
                    {filtroEstado === 'TODO' ? (
                        <>
                            <p className="text-white/40 text-sm">No hay lotes todavía.</p>
                            <button onClick={() => setShowCrear(true)} className="mt-3 text-brand text-xs font-black uppercase tracking-widest hover:underline">Crear el primero</button>
                        </>
                    ) : (
                        <>
                            <p className="text-white/40 text-sm">Ningún lote con ese filtro.</p>
                            <button onClick={() => setFiltroEstado('TODO')} className="mt-3 text-brand text-xs font-black uppercase tracking-widest hover:underline">Ver todos</button>
                        </>
                    )}
                </div>
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    {visibles.map(l => { const eco = computeLoteEco(l); const pago = puntoPagoClientes(l); const vto = vencimientoFacturaSo(l); return (
                        // Div y no button: dentro va el botón de carpeta local, y un
                        // <button> anidado en otro <button> es HTML inválido.
                        <div key={l.id} role="button" tabIndex={0}
                            onClick={() => setDetailId(l.id)}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setDetailId(l.id); } }}
                            className="cursor-pointer text-left bg-bkg-surface border border-white/[0.06] rounded-2xl p-5 hover:border-brand/30 hover:bg-bkg-hover focus:outline-none focus:border-brand/40 transition-all group">
                            <div className="flex items-start justify-between gap-3 mb-3">
                                <div className="min-w-0">
                                    {/* El nº del verificador va PEGADO al nuestro: son los dos
                                        nombres del mismo lote, uno por cada lado de la mesa. */}
                                    <div className="flex items-baseline gap-2 min-w-0">
                                        <p className="text-base font-black text-white truncate">{l.codigo || 'LOTE (sin código)'}</p>
                                        {l.expediente_verificador && (
                                            <span className="text-[11px] font-black text-brand/80 shrink-0" title="Nº de expediente del verificador">
                                                ⧉ {l.expediente_verificador}
                                            </span>
                                        )}
                                    </div>
                                    {l.registro_miteco && (
                                        <p className="text-[10px] font-black text-sky-300/70 truncate" title="Nº de registro de la solicitud de emisión en el MITECO">
                                            🏛 {l.registro_miteco}
                                        </p>
                                    )}
                                    <p className="text-[11px] text-white/40 mt-0.5">
                                        {l.anio_actuacion ? `${l.anio_actuacion}` : 'Año pendiente'} · {l.ccaa || 'CCAA pendiente'}
                                    </p>
                                </div>
                                <div className="flex flex-col items-end gap-1 shrink-0 min-w-0">
                                    <div className="flex items-center gap-2">
                                        {/* Carpeta del lote en el Explorador (espejo local de Drive).
                                            Solo si ya tiene carpeta: se crea al enviar el 1er documento. */}
                                        {l.drive_folder_id && (
                                            <BotonCarpetaLocal loteId={l.id} compacto
                                                onError={(m) => showAlert(m, 'Carpeta local', 'error')} />
                                        )}
                                        {/* En pago a clientes, la chapa dice si ya están PAGADOS (el
                                            estado del lote no se mueve al transferir): pagoClientesLote. */}
                                        <span title={pago?.etiqueta ? l.estado : undefined}
                                            className={`text-[9px] font-black uppercase tracking-widest px-2 py-1 rounded border ${pago?.badge || loteEstadoBadge(l.estado)}`}>
                                            {pago?.etiqueta || l.estado}
                                        </span>
                                    </div>
                                    {pago?.detalle && (
                                        <span title={pago.titulo || undefined}
                                            className={`text-[10px] font-bold leading-tight text-right max-w-[260px] truncate ${pago.tono}`}>
                                            {pago.detalle}
                                        </span>
                                    )}
                                </div>
                            </div>
                            {/* S.O. y verificador en UNA línea con sus logos: son dos datos de
                                una palabra cada uno y ocupaban cuatro líneas de tarjeta. */}
                            <div className="flex items-center gap-2 text-[11px] min-w-0">
                                <span className="flex items-center gap-1.5 min-w-0" title={`Sujeto Obligado: ${presName(l.sujeto_obligado) || 'sin asignar'}`}>
                                    <LogoEmpresa p={l.sujeto_obligado} size={22} />
                                    <span className="text-white/70 truncate">{presName(l.sujeto_obligado) || '— sin S.O.'}</span>
                                </span>
                                <svg className="w-3.5 h-3.5 text-white/15 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M14 5l7 7m0 0l-7 7m7-7H3" />
                                </svg>
                                <span className="flex items-center gap-1.5 min-w-0" title={`Verificador: ${presName(l.verificador) || 'sin asignar'}`}>
                                    <LogoEmpresa p={l.verificador} size={22} />
                                    <span className="text-white/70 truncate">{presName(l.verificador) || '— sin verificador'}</span>
                                </span>
                            </div>
                            <div className={`grid ${canSeeMargin ? 'grid-cols-3' : 'grid-cols-2'} gap-2 mt-3`}>
                                <div className="bg-bkg-base/40 rounded-lg px-2 py-1.5 text-center">
                                    <p className="text-[8px] uppercase tracking-widest font-black text-white/30">Ahorro</p>
                                    <p className="text-[12px] font-black text-white leading-tight">{mwh(eco.ahorroKwh)}</p>
                                    {eco.hasVerif && <p className="text-[8px] font-black text-amber-300 leading-tight mt-0.5">V: {kwh(eco.ahorroKwhVerif)}</p>}
                                </div>
                                <div className="bg-emerald-500/[0.06] rounded-lg px-2 py-1.5 text-center">
                                    <p className="text-[8px] uppercase tracking-widest font-black text-emerald-300/50">Pago cliente</p>
                                    <p className="text-[12px] font-black text-emerald-300 leading-tight">{eur(eco.pagoCliente)}</p>
                                    {eco.hasVerif && <p className="text-[8px] font-black text-amber-300 leading-tight mt-0.5">V: {eur(eco.pagoClienteVerif)}</p>}
                                </div>
                                {canSeeMargin && (
                                    <div className="bg-brand/[0.06] rounded-lg px-2 py-1.5 text-center">
                                        <p className="text-[8px] uppercase tracking-widest font-black text-brand/50">Beneficio</p>
                                        <p className="text-[12px] font-black text-brand leading-tight">{eur(eco.beneficio)}</p>
                                        {eco.hasVerif && eco.beneficioLoteVerif != null && <p className="text-[8px] font-black text-amber-300 leading-tight mt-0.5">V: {eur(eco.beneficioLoteVerif)}</p>}
                                    </div>
                                )}
                            </div>
                            {/* Cuándo nos tiene que pagar el S.O.: el vencimiento de SU factura
                                (solo emitida; `factura_so` solo le llega al ADMIN). */}
                            {vto && (
                                <div title={`Factura ${l.factura_so.numero}${vto.cobrada ? '' : ` · vencimiento ${vto.fecha}`}`}
                                    className={`mt-2 flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 border text-[11px] ${
                                        vto.tono === 'ok' ? 'border-emerald-400/20 bg-emerald-500/[0.06] text-emerald-300'
                                        : vto.tono === 'vencida' ? 'border-amber-400/40 bg-amber-500/[0.12] text-amber-300'
                                        : vto.tono === 'pronto' ? 'border-amber-400/25 bg-amber-500/[0.06] text-amber-200'
                                        : 'border-white/10 bg-bkg-base/40 text-white/70'}`}>
                                    <span className="text-[8px] uppercase tracking-widest font-black opacity-60 shrink-0">
                                        {vto.cobrada ? 'Factura S.O.' : vto.vencida ? 'Factura S.O. vencida' : 'Vencimiento factura S.O.'}
                                    </span>
                                    <span className="font-black truncate">
                                        {vto.cobrada ? `✓ ${vto.texto}` : <>{vto.fecha} <span className="font-bold opacity-75">· {vto.cuando}</span></>}
                                    </span>
                                </div>
                            )}
                            <div className="mt-3 pt-3 border-t border-white/5 flex items-center justify-between">
                                <span className={`text-[11px] font-black ${l.num_expedientes > 5 ? 'text-amber-400' : 'text-white/60'}`}>
                                    {l.num_expedientes} / 5 expedientes
                                </span>
                                <span className="text-[11px] text-brand/70 group-hover:text-brand font-black uppercase tracking-widest">Gestionar →</span>
                            </div>
                        </div>
                    ); })}
                </div>
            )}

            {peticionSo && (
                <PedirAlSoModal
                    peticion={peticionSo}
                    onClose={() => setPeticionSo(null)}
                    onSent={() => fetchLotes()}
                    // Las facturas de CAE generadas desde el popup ya existen aunque
                    // luego no se envíe el correo: la lista tiene que enterarse.
                    onCambio={() => fetchLotes()}
                />
            )}

            {showCrear && (
                <CrearLoteModal
                    soList={soList}
                    onClose={() => setShowCrear(false)}
                    onCreated={(nuevo) => { setShowCrear(false); fetchLotes(); setDetailId(nuevo.id); }}
                />
            )}
            {detailId && (
                <LoteDetailModal
                    loteId={detailId}
                    soList={soList}
                    verList={verList}
                    onClose={() => setDetailId(null)}
                    onChanged={fetchLotes}
                    onNavigateExpediente={(expId) => { setDetailId(null); onNavigate?.('expedientes', { expediente_id: expId }); }}
                />
            )}
        </div>
    );
}
