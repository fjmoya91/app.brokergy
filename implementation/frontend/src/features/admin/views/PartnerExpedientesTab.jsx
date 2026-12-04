// Las pestañas «Resumen» y «Expedientes» de la FICHA DEL PARTNER (Fran, 04/12/2026:
// «quiero tener una visión rápida y ágil de cómo están los expedientes… y que la gente
// sepa realmente qué tiene que pedir»). Lo que le falta a cada expediente NO se calcula
// aquí: es el radar del parte diario (`seguimientoRadar.escanear`), que manda
// `GET /api/prescriptores/:id/expedientes` ya pegado a cada fila.
//
// «Pedir lo que falta» (solo ADMIN) encarga al Claude del WhatsApp la tarea CERRADA
// `pedir_faltantes` (services/asistenteApp.js): entra en el expediente, mira qué falta
// con los ojos del verificador y lo pide por `solicitar-faltantes`. El texto del encargo
// lo compone el SERVIDOR y el clic es el «sí» para ESE expediente (reglas 144 y 246 g):
// por eso el botón se llama exactamente como dice el encargo.
// Ver docs/conocimiento/clientes/la-ficha-del-partner-en-crema.md.
import React, { useMemo, useState } from 'react';
import axios from 'axios';
import { Ico, DialogoFx, useToastFx, ErrorApi, AvisoFx, fechaEs } from '../../facturacion/estilo';
import { estadoVisible, conEnLote } from '../../expedientes/logic/enLote';

// Rótulo corto de cada bloque del radar; uno nuevo sale con su título del servidor.
const ETIQUETA_BLOQUE = {
    RECHAZO_SIN_REENVIAR: 'Rechazo sin reenviar',
    REVISION: 'CEE por revisar',
    OBRA_SIN_CERRAR: 'CEE final sin encargar',
    TRAMITACION: 'Falta documentación',
    SIN_LOTEAR: 'Sin lotear',
    REGISTRO: 'CEE sin registrar',
    AGENTE_IA: 'Agente IA',
    CERT_SIN_ENTREGAR: 'CEE sin entregar',
    SIN_ENCARGAR: 'CEE sin encargar',
    CEE_SIN_MATERIAL: 'Sin material para el CEE',
    MIGRADO_SIN_REVISAR: 'Migrado sin revisar',
    FIRMA_PENDIENTE: 'Firma pendiente',
    FIN_OBRA: 'Obra sin terminar',
    COBRO: 'Cuenta sin confirmar',
};
const etiquetaBloque = (r) => ETIQUETA_BLOQUE[r?.bloque] || r?.titulo || r?.bloque || '—';

// A quién le toca mover cada cosa (el `responsable` del radar). Los firmantes que el
// radar nombra a mano (un apoderado, un cedente) caen en «Otros».
const TOCA = [
    { id: 'INSTALADOR', label: 'Instalador' },
    { id: 'CLIENTE', label: 'Cliente' },
    { id: 'CERTIFICADOR', label: 'Certificador' },
    { id: 'BROKERGY', label: 'Brokergy' },
    { id: 'OTROS', label: 'Otros' },
];
const grupoToca = (resp) => {
    const r = String(resp || '').toUpperCase();
    return TOCA.some(t => t.id === r) ? r : 'OTROS';
};

const TERMINADOS = new Set(['FINALIZADO', 'RECHAZADO']);
const enCurso = (e) => !TERMINADOS.has(e.estado);
const sinTildes = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

export const FILTRO_INICIAL = { estado: 'EN_CURSO', toca: null, papel: null, bloque: null, q: '' };

function tonoEstado(estado) {
    if (estado === 'FINALIZADO') return 'fx-chip-ok';
    if (estado === 'RECHAZADO') return 'fx-chip-vence';
    if (estado === 'EN LOTE') return 'fx-chip-tinta';
    if (/REQUERIMIENTO/.test(estado)) return 'fx-chip-ambar';
    return 'fx-chip-gris';
}

const Cargando = ({ que }) => (
    <p className="fx-espera-txt" style={{ marginTop: 24 }}>
        <Ico n="reintentar" size={18} className="fx-spin" />Cargando {que}…
    </p>
);

// ─── Pestaña «Resumen» ─────────────────────────────────────────────────────────
export function PartnerResumen({ expedientes, loading, error, onReintentar, onIrAExpedientes }) {
    const datos = useMemo(() => {
        const lista = expedientes || [];
        const vivos = lista.filter(enCurso);
        const conPendiente = vivos.filter(e => Array.isArray(e.radar) && e.radar.length > 0);
        const vencidos = vivos.filter(e => Array.isArray(e.radar) && e.radar.some(r => r.vencida));
        const sinLeer = vivos.filter(e => e.radar == null).length;
        // Lo pendiente, agrupado por bloque del radar (un expediente cuenta una vez por bloque).
        const porBloque = new Map();
        for (const e of vivos) {
            for (const r of (Array.isArray(e.radar) ? e.radar : [])) {
                let g = porBloque.get(r.bloque);
                if (!g) { g = { bloque: r.bloque, emoji: r.emoji, label: etiquetaBloque(r), orden: r.orden ?? 99, nums: new Set(), vencidos: new Set(), toca: new Set() }; porBloque.set(r.bloque, g); }
                g.nums.add(e.numero_expediente);
                if (r.vencida) g.vencidos.add(e.numero_expediente);
                g.toca.add(grupoToca(r.responsable));
            }
        }
        const bloques = [...porBloque.values()].sort((a, b) => a.orden - b.orden);
        // Por estado, de más a menos (lo que más se repite es lo que se viene a mirar).
        const porEstado = new Map();
        for (const e of vivos) { const k = estadoVisible(e); porEstado.set(k, (porEstado.get(k) || 0) + 1); }
        const estados = [...porEstado.entries()].sort((a, b) => b[1] - a[1]);
        return { total: lista.length, vivos: vivos.length, conPendiente: conPendiente.length, vencidos: vencidos.length, sinLeer, bloques, estados, terminados: lista.length - vivos.length };
    }, [expedientes]);

    if (error) return <ErrorApi error={error} que="sus expedientes" onReintentar={onReintentar} />;
    if (loading && !expedientes) return <Cargando que="sus expedientes" />;
    if (!expedientes) return null;
    if (datos.total === 0) {
        return <div className="fx-card fx-pad fx-vacio"><p>Todavía no tiene ningún expediente.</p></div>;
    }

    const nombreToca = (set) => [...set].map(id => TOCA.find(t => t.id === id)?.label || id).join(' · ');

    return (
        <div className="lt-pila">
            <div className="lt-kpis" style={{ '--n': 4 }}>
                <div className="lt-kpi">
                    <span className="fx-kpi-k">Expedientes</span>
                    <span className="lt-kpi-v">{datos.total}</span>
                    <span className="fx-kpi-nota">{datos.terminados ? `${datos.terminados} terminados o rechazados` : 'Todos en curso'}</span>
                </div>
                <div className="lt-kpi">
                    <span className="fx-kpi-k">En curso</span>
                    <span className="lt-kpi-v">{datos.vivos}</span>
                    <span className="fx-kpi-nota">Sin finalizar</span>
                </div>
                <div className="lt-kpi">
                    <span className="fx-kpi-k">Con algo pendiente</span>
                    <span className="lt-kpi-v">{datos.conPendiente}</span>
                    <span className="fx-kpi-nota">{datos.sinLeer ? `${datos.sinLeer} sin poder mirar` : 'Según el parte diario'}</span>
                </div>
                <div className="lt-kpi">
                    <span className="fx-kpi-k">Fuera de plazo</span>
                    <span className="lt-kpi-v">{datos.vencidos}</span>
                    <span className="fx-kpi-nota">{datos.vencidos ? 'Hay que reclamar' : 'Nada vencido'}</span>
                </div>
            </div>

            <section className="fx-card fx-pad">
                <div className="fx-filete-fino" />
                <span className="fx-eyebrow">Lo siguiente</span>
                <h3 className="fx-display fx-h3" style={{ margin: '6px 0 12px' }}>
                    {datos.bloques.length ? 'Qué le falta a sus obras' : 'Nada pendiente en sus obras'}
                </h3>
                {datos.bloques.length > 0 ? (
                    <ul className="pt-bloques">
                        {datos.bloques.map(g => {
                            const nums = [...g.nums];
                            return (
                                <li key={g.bloque}>
                                    <button type="button" className="pt-bloque" onClick={() => onIrAExpedientes({ ...FILTRO_INICIAL, bloque: g.bloque })}
                                        title="Ver estos expedientes">
                                        <span className="pt-bloque-e" aria-hidden="true">{g.emoji || '•'}</span>
                                        <span className="pt-bloque-t">
                                            <b>{g.label}</b>
                                            <small>Le toca: {nombreToca(g.toca)} · {nums.slice(0, 3).join(', ')}{nums.length > 3 ? ` y ${nums.length - 3} más` : ''}</small>
                                        </span>
                                        {g.vencidos.size > 0 && <span className="fx-chip fx-chip-ambar pt-bloque-v">{g.vencidos.size} vencido{g.vencidos.size === 1 ? '' : 's'}</span>}
                                        <span className="pt-bloque-n">{nums.length}</span>
                                        <Ico n="derecha" size={18} />
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                ) : (
                    <p className="lt-nota" style={{ margin: 0 }}>
                        {datos.sinLeer ? 'No se ha podido mirar el parte de alguno: ábrelo desde Expedientes.' : 'El parte diario no tiene nada abierto de este partner.'}
                    </p>
                )}
            </section>

            {datos.estados.length > 0 && (
                <section className="fx-card fx-pad">
                    <span className="fx-eyebrow">En curso, por estado</span>
                    <div className="fx-chips" style={{ flexWrap: 'wrap' }}>
                        {datos.estados.map(([estado, n]) => (
                            <button key={estado} type="button" className="fx-chip-f" aria-pressed="false"
                                onClick={() => onIrAExpedientes({ ...FILTRO_INICIAL, estado })}>
                                {estado} <b>{n}</b>
                            </button>
                        ))}
                    </div>
                </section>
            )}
        </div>
    );
}

// ─── Pestaña «Expedientes» ─────────────────────────────────────────────────────
function FilaChips({ titulo, opciones, valor, onCambio }) {
    if (opciones.length < 2) return null;
    return (
        <div className="pt-filtro">
            <span>{titulo}</span>
            <div className="fx-chips" role="group" aria-label={titulo}>
                {opciones.map(o => (
                    <button key={o.id ?? 'todos'} type="button" className={`fx-chip-f ${o.alerta ? 'fx-chip-f-alerta' : ''}`}
                        aria-pressed={valor === o.id} onClick={() => onCambio(valor === o.id && o.id !== null ? null : o.id)}>
                        {o.label} <b>{o.n}</b>
                    </button>
                ))}
            </div>
        </div>
    );
}

export function PartnerExpedientesTab({ expedientes, loading, error, onReintentar, isAdmin, isStaff, onOpen, onSolicitar, filtro, setFiltro }) {
    const [pedir, setPedir] = useState(null); // el expediente del diálogo «Pedir lo que falta»
    const [indicaciones, setIndicaciones] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [errorPedir, setErrorPedir] = useState(null);
    const [toast, avisar] = useToastFx();

    const lista = expedientes || [];
    const f = filtro || FILTRO_INICIAL;
    const set = (cambio) => setFiltro({ ...f, ...cambio });

    // Cada criterio cuenta sobre lo que dejan pasar los DEMÁS (como el listado de
    // expedientes): así un chip nunca promete filas que luego no salen.
    const pasa = useMemo(() => {
        const q = sinTildes(f.q).trim();
        return (e, sin) => {
            const radar = Array.isArray(e.radar) ? e.radar : [];
            if (sin !== 'estado') {
                if (f.estado === 'EN_CURSO' && !enCurso(e)) return false;
                if (f.estado && f.estado !== 'EN_CURSO' && f.estado !== 'TODOS' && estadoVisible(e) !== f.estado) return false;
            }
            if (sin !== 'toca' && f.toca) {
                if (f.toca === 'NADA') { if (!(Array.isArray(e.radar) && e.radar.length === 0)) return false; }
                else if (!radar.some(r => grupoToca(r.responsable) === f.toca)) return false;
            }
            if (sin !== 'papel' && f.papel && !(e.papel || []).includes(f.papel)) return false;
            if (sin !== 'bloque' && f.bloque && !radar.some(r => r.bloque === f.bloque)) return false;
            if (q) {
                const texto = sinTildes([e.numero_expediente, e.id_oportunidad, e.cliente_nombre, e.direccion, e.municipio,
                    e.cliente_municipio, e.instalador_nombre, e.prescriptor_nombre, e.lote_codigo, e.estado].filter(Boolean).join(' '));
                if (!texto.includes(q)) return false;
            }
            return true;
        };
    }, [f]);

    const opciones = useMemo(() => {
        const contar = (sin, cond) => lista.filter(e => pasa(e, sin) && cond(e)).length;
        // Estado: «En curso» y «Todos» delante; después los estados que hay, de más a menos.
        const vistos = new Map();
        for (const e of lista) if (pasa(e, 'estado')) { const k = estadoVisible(e); vistos.set(k, (vistos.get(k) || 0) + 1); }
        const estados = conEnLote([...vistos.keys()].sort((a, b) => vistos.get(b) - vistos.get(a)))
            .filter(k => vistos.has(k));
        const estado = [
            { id: 'EN_CURSO', label: 'En curso', n: contar('estado', enCurso) },
            { id: 'TODOS', label: 'Todos', n: contar('estado', () => true) },
            ...estados.map(k => ({ id: k, label: k, n: vistos.get(k) })),
        ];
        const radarDe = (e) => (Array.isArray(e.radar) ? e.radar : []);
        const toca = [
            ...TOCA.map(t => ({ id: t.id, label: t.label, n: contar('toca', e => radarDe(e).some(r => grupoToca(r.responsable) === t.id)),
                alerta: lista.some(e => pasa(e, 'toca') && radarDe(e).some(r => grupoToca(r.responsable) === t.id && r.vencida)) })),
            { id: 'NADA', label: 'Nada pendiente', n: contar('toca', e => Array.isArray(e.radar) && e.radar.length === 0) },
        ].filter(o => o.n > 0 || f.toca === o.id);
        const papel = [
            { id: 'prescriptor', label: 'Los trae él', n: contar('papel', e => (e.papel || []).includes('prescriptor')) },
            { id: 'instalador', label: 'Los instala él', n: contar('papel', e => (e.papel || []).includes('instalador')) },
        ].filter(o => o.n > 0 || f.papel === o.id);
        const bloques = new Map();
        for (const e of lista) {
            if (!pasa(e, 'bloque')) continue;
            for (const r of radarDe(e)) {
                const g = bloques.get(r.bloque) || { id: r.bloque, label: `${r.emoji || ''} ${etiquetaBloque(r)}`.trim(), orden: r.orden ?? 99, nums: new Set(), alerta: false };
                g.nums.add(e.id);
                if (r.vencida) g.alerta = true;
                bloques.set(r.bloque, g);
            }
        }
        const bloque = [...bloques.values()].sort((a, b) => a.orden - b.orden).map(g => ({ ...g, n: g.nums.size }));
        if (f.bloque && !bloques.has(f.bloque)) bloque.push({ id: f.bloque, label: ETIQUETA_BLOQUE[f.bloque] || f.bloque, n: 0 });
        return { estado, toca, papel, bloque };
    }, [lista, pasa, f.toca, f.papel, f.bloque]);

    const visibles = useMemo(() => lista.filter(e => pasa(e, null)), [lista, pasa]);
    const hayFiltro = f.estado !== FILTRO_INICIAL.estado || f.toca || f.papel || f.bloque || f.q;

    const abrirPedir = (e) => { setPedir(e); setIndicaciones(''); setErrorPedir(null); };
    const cerrarPedir = () => { if (!enviando) setPedir(null); };
    const encargar = async () => {
        if (!pedir || enviando) return;
        setEnviando(true); setErrorPedir(null);
        try {
            const { data } = await axios.post('/api/asistente-app/encargo', {
                referencia: pedir.numero_expediente,
                tarea: 'pedir_faltantes',
                detalle: indicaciones.trim(),
                origen: 'ficha_partner',
            });
            setPedir(null);
            avisar(`Encargado: Claude mira ${data?.referencia || pedir.numero_expediente} y pide lo que falte. Te lo cuenta por WhatsApp al terminar.${data?.enCola ? ' Va en cola, después del trabajo en curso.' : ''}`);
        } catch (err) {
            setErrorPedir(err?.response?.data?.motivo || err?.response?.data?.error || err?.message || 'No se ha podido encargar.');
        } finally {
            setEnviando(false);
        }
    };

    if (error) return <ErrorApi error={error} que="sus expedientes" onReintentar={onReintentar} />;
    if (loading && !expedientes) return <Cargando que="sus expedientes" />;
    if (!expedientes) return null;
    if (lista.length === 0) return <div className="fx-card fx-pad fx-vacio"><p>Todavía no tiene ningún expediente.</p></div>;

    return (
        <div>
            <FilaChips titulo="Estado" opciones={opciones.estado} valor={f.estado} onCambio={(v) => set({ estado: v || 'TODOS' })} />
            <FilaChips titulo="Le toca a" opciones={opciones.toca} valor={f.toca} onCambio={(v) => set({ toca: v })} />
            <FilaChips titulo="Qué falta" opciones={opciones.bloque} valor={f.bloque} onCambio={(v) => set({ bloque: v })} />
            <FilaChips titulo="Su papel" opciones={opciones.papel} valor={f.papel} onCambio={(v) => set({ papel: v })} />

            <div className="pt-barra">
                <label className="fx-buscar">
                    <Ico n="buscar" size={18} />
                    <input type="search" value={f.q} onChange={(e) => set({ q: e.target.value })}
                        placeholder="Buscar por nº, cliente, municipio…" aria-label="Buscar expediente" />
                </label>
                <span className="pt-cuenta"><b>{visibles.length}</b> de {lista.length}</span>
                {hayFiltro && (
                    <button type="button" className="fx-link" onClick={() => setFiltro({ ...FILTRO_INICIAL })}>Quitar filtros</button>
                )}
            </div>

            {visibles.length === 0 ? (
                <div className="fx-vacio fx-vacio-peq" style={{ marginTop: 16 }}><p>Ningún expediente con estos filtros.</p></div>
            ) : (
                <div className="lt-exps">
                    {visibles.map(e => {
                        const radar = Array.isArray(e.radar) ? e.radar : null;
                        const estado = estadoVisible(e);
                        const vivo = enCurso(e);
                        const otro = [
                            e.instalador_nombre && `Instala ${e.instalador_nombre}`,
                            e.prescriptor_nombre && `Lo trae ${e.prescriptor_nombre}`,
                        ].filter(Boolean).join(' · ');
                        return (
                            <div key={e.id} className="lt-exp pt-exp">
                                <button type="button" className="lt-exp-cuerpo" onClick={() => onOpen?.(e)} title="Abrir el expediente">
                                    <span className="lt-exp-top">
                                        <span className="lt-exp-n">{e.numero_expediente || e.id_oportunidad || '—'}</span>
                                        <span className={`fx-chip ${tonoEstado(estado)}`}>{estado}</span>
                                        {estado === 'EN LOTE' && e.lote_codigo && <span className="fx-chip fx-chip-borde">{e.lote_codigo}</span>}
                                        {(e.papel || []).length === 1 && (
                                            <span className="pt-papel">{e.papel[0] === 'instalador' ? 'Lo instala' : 'Lo trae'}</span>
                                        )}
                                    </span>
                                    <span className="lt-exp-cli">{e.cliente_nombre || 'Sin cliente'}</span>
                                    <span className="lt-exp-dir">{[e.direccion, e.municipio || e.cliente_municipio].filter(Boolean).join(' · ') || '—'}</span>
                                    {vivo && radar === null && (
                                        <span className="lt-exp-extra">No se ha podido mirar qué le falta: ábrelo.</span>
                                    )}
                                    {vivo && radar && radar.length > 0 && (
                                        <>
                                            <span className="pt-radar">
                                                {radar.map((r, i) => (
                                                    <span key={`${r.bloque}-${i}`} className={`fx-chip ${r.vencida ? 'fx-chip-ambar' : 'fx-chip-gris'}`}
                                                        title={r.detalle || ''}>
                                                        {r.emoji ? `${r.emoji} ` : ''}{etiquetaBloque(r)}{r.dias != null && r.dias > 0 ? ` · ${r.dias} d` : ''}
                                                    </span>
                                                ))}
                                            </span>
                                            {radar[0]?.detalle && <span className="lt-exp-extra">{radar[0].detalle}</span>}
                                        </>
                                    )}
                                    {vivo && radar && radar.length === 0 && (
                                        <span className="lt-exp-extra">Nada pendiente según el parte diario.</span>
                                    )}
                                    <span className="lt-exp-cifras">
                                        Alta <b>{fechaEs(e.created_at) || '—'}</b>{otro ? ` · ${otro}` : ''}
                                    </span>
                                </button>
                                {vivo && (isStaff || isAdmin) && (
                                    <div className="lt-exp-acc pt-exp-acc">
                                        {isStaff && (
                                            <button type="button" className="fx-btn fx-btn-sec fx-btn-peq" onClick={() => onSolicitar?.(e)}
                                                title="Escribir tú lo que falta, con el popup de siempre">
                                                Solicitar a mano
                                            </button>
                                        )}
                                        {isAdmin && (
                                            <button type="button" className="fx-btn fx-btn-pri fx-btn-peq" onClick={() => abrirPedir(e)}
                                                title="Claude entra en el expediente, mira qué falta y se lo pide a quien le toque">
                                                <Ico n="enviar" size={16} />Pedir lo que falta
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })}
                </div>
            )}

            {pedir && (
                <DialogoFx
                    antetitulo="Encargo a Claude"
                    titulo={`Pedir lo que falta · ${pedir.numero_expediente}`}
                    onClose={cerrarPedir}
                    ocupado={enviando}
                    pie={(
                        <>
                            <button type="button" className="fx-btn fx-btn-sec" onClick={cerrarPedir} disabled={enviando}>Cancelar</button>
                            <button type="button" className="fx-btn fx-btn-pri" onClick={encargar} disabled={enviando} data-autofoco>
                                {enviando ? 'Encargando…' : 'Pedir lo que falta'}
                            </button>
                        </>
                    )}
                >
                    <div className="pt-dlg">
                        <p>
                            Claude entra en <b>{pedir.numero_expediente}</b>{pedir.cliente_nombre ? ` (${pedir.cliente_nombre})` : ''}, mira
                            cómo está y revisa lo subido con los ojos del verificador. Si falta algo o algo no vale, se lo pide
                            a quien le toque —lo del instalador al instalador, lo del cliente al cliente— en <b>un mensaje por
                            persona</b>, por «Solicitar faltantes» de la app (queda en el historial y abre su espera).
                        </p>
                        <p>
                            Si no falta nada, o lo siguiente es nuestro, no escribe a nadie. Solo envía de 7 a 21 h. Al
                            pulsar el botón le das el «sí» para ese envío; te cuenta por WhatsApp qué ha pedido, a quién y el texto.
                        </p>
                        {Array.isArray(pedir.radar) && pedir.radar.length > 0 && (
                            <>
                                <p style={{ marginBottom: 4 }}><b>Lo que ve ahora el parte diario:</b></p>
                                <ul>
                                    {pedir.radar.map((r, i) => (
                                        <li key={`${r.bloque}-${i}`}>
                                            {r.emoji ? `${r.emoji} ` : ''}{etiquetaBloque(r)}{r.detalle ? ` — ${r.detalle}` : ''}
                                            {r.vencida ? ' (vencido)' : ''}
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                        <label className="fx-campo">
                            <span>Indicaciones para Claude (opcional)</span>
                            <textarea className="fx-input fx-area" maxLength={1500} value={indicaciones}
                                onChange={(ev) => setIndicaciones(ev.target.value)} disabled={enviando}
                                placeholder="Por ejemplo: la factura que mandó es la del material, falta la de la mano de obra." />
                        </label>
                        {errorPedir && <AvisoFx tono="ambar" style={{ marginTop: 12 }}>{errorPedir}</AvisoFx>}
                    </div>
                </DialogoFx>
            )}
            {toast}
        </div>
    );
}
