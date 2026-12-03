import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    BONO_SOCIAL_OPCIONES, BONO_NINGUNO,
    CATALOGO_SUBVENCIONES, SUBVENCION_OTRA, subvencionDelCatalogo,
    ESTADOS_CONCESION,
    leerSubvenciones, datosPrograma, faltantesSubvencion, importeEs,
} from '../logic/subvenciones';
import { bonoDeclaradoDe, bonoSocialParaSubvenciones, etiquetaBonoSocial } from '../logic/confirmacionCliente';

// ─────────────────────────────────────────────────────────────────────────────
// SubvencionesModule — lo que el titular declara sobre BONO SOCIAL (ya fuera del Anexo A)
// y AYUDAS PÚBLICAS para esta misma actuación.
//
// Se declara AQUÍ una sola vez y lo leen los tres sitios que lo necesitan: el
// Anexo I que firma el cliente, la solicitud de verificación que se manda al
// verificador y el control de sobrefinanciación. Antes vivía en el estado local
// del popup del Anexo I y no sobrevivía a cerrarlo.
//
// REGLA — SE AUTOGUARDA, como el resto de la ficha. Era el ÚNICO módulo del
// expediente con un botón manual, y ese botón vive al final de una pantalla
// larga: se marcaba el bono social, se cambiaba de pestaña y el módulo se
// desmontaba con lo marcado dentro — sin guardar y sin decirlo. Medido en
// 26RES060_165, cuyo bono social no llegaba nunca al Anexo I.
//
// REGLA — el ÓRGANO GESTOR, la DISPOSICIÓN REGULADORA y el AÑO no se teclean:
// salen del programa elegido. Son propiedades del Real Decreto que lo regula, no
// de este expediente, y a mano es donde se cuelan las erratas que luego no casan
// entre el Anexo I y la solicitud.
// ─────────────────────────────────────────────────────────────────────────────

function Toggle({ label, value, onChange, readOnly = false, hint }) {
    return (
        <div className="flex items-start justify-between gap-4 py-2">
            <div className="min-w-0">
                <span className="text-xs text-white/50 font-bold uppercase tracking-wider">{label}</span>
                {hint && <p className="text-[11px] text-white/25 mt-1 leading-snug">{hint}</p>}
            </div>
            <div className="flex bg-bkg-elevated p-1 rounded-xl border border-white/5 shadow-inner shrink-0">
                {[{ v: true, l: 'SÍ' }, { v: false, l: 'NO' }].map(({ v, l }) => (
                    <button
                        key={l}
                        disabled={readOnly}
                        onClick={() => !readOnly && onChange(v)}
                        className={`px-5 py-2 rounded-lg text-xs font-black transition-all ${
                            value === v ? 'bg-brand text-black shadow-lg' : 'text-white/20 hover:text-white/40'
                        }`}
                    >
                        {l}
                    </button>
                ))}
            </div>
        </div>
    );
}

function Field({ label, children, hint }) {
    return (
        <div className="space-y-1.5">
            <label className="text-[10px] text-white/30 uppercase font-black tracking-widest ml-1">{label}</label>
            {children}
            {hint && <p className="text-[10px] text-white/25 ml-1 leading-snug">{hint}</p>}
        </div>
    );
}

// El mismo freno que usa Instalación: recoge una ráfaga de clics sin escribir
// una vez por casilla.
const AUTOSAVE_MS = 900;

const INPUT = 'w-full bg-bkg-elevated border border-white/10 rounded-xl px-4 py-3 text-white text-sm focus:border-brand focus:outline-none transition-colors disabled:opacity-50';
// Los campos que vuelca el catálogo se enseñan pero no se editan: el expediente
// no puede contradecir al Real Decreto que regula el programa.
const INPUT_DERIVADO = 'w-full bg-white/[0.02] border border-white/5 rounded-xl px-4 py-3 text-white/60 text-sm cursor-default';

function SectionHeader({ title, sub }) {
    return (
        <div className="mb-5 pb-2 border-b border-white/5">
            <h4 className="text-sm font-black text-white uppercase tracking-widest">{title}</h4>
            {sub && <p className="text-[11px] text-white/30 mt-1">{sub}</p>}
        </div>
    );
}

export function SubvencionesModule({ expediente, onSave, onLiveUpdate, saving, readOnly = false }) {
    const [local, setLocal] = useState(() => leerSubvenciones(expediente));

    // Al cambiar de expediente hay que releer: el módulo se reusa entre fichas.
    useEffect(() => {
        setLocal(leerSubvenciones(expediente));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [expediente?.id]);

    useEffect(() => {
        if (onLiveUpdate) onLiveUpdate({ ...expediente?.documentacion, subvenciones: local });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [local]);

    // ── Autoguardado ─────────────────────────────────────────────────────────
    // Mismo modelo que Instalación: debounce corto y una referencia de lo último
    // persistido, para no reescribir en cada apertura. La PRIMERA emisión es la
    // línea base (`leerSubvenciones` normaliza y rellena los valores por defecto,
    // así que casi nunca es byte-idéntica al JSON crudo): fijarla y no guardarla.
    const guardadoRef = useRef(null);
    const timerRef = useRef(null);
    useEffect(() => {
        guardadoRef.current = null;          // expediente nuevo → línea base nueva
        clearTimeout(timerRef.current);
    }, [expediente?.id]);

    useEffect(() => {
        if (readOnly || !onSave) return undefined;
        const snapshot = JSON.stringify(local);
        if (guardadoRef.current === null) { guardadoRef.current = snapshot; return undefined; }
        if (snapshot === guardadoRef.current) return undefined;
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            guardadoRef.current = snapshot;
            // Solo la clave propia: `mergeDocumentacion` funde en el backend, así
            // que no hace falta reenviar `documentacion` entera — y reenviarla
            // desde una copia hidratada es justo lo que pisa lo que hayan escrito
            // otros endpoints entretanto.
            onSave({ documentacion: { subvenciones: local } }, { silentOk: true });
        }, AUTOSAVE_MS);
        return () => clearTimeout(timerRef.current);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [local, readOnly]);

    useEffect(() => () => clearTimeout(timerRef.current), []);

    const set = (patch) => setLocal(prev => ({ ...prev, ...patch }));
    const setAyuda = (patch) => setLocal(prev => ({ ...prev, ayuda: { ...prev.ayuda, ...patch } }));

    const programa = useMemo(() => datosPrograma(local), [local]);
    const esOtra = local.ayuda.catalogo_id === SUBVENCION_OTRA;
    const faltan = useMemo(
        () => faltantesSubvencion({ documentacion: { subvenciones: local } }),
        [local]
    );

    const tiposMarcados = local.bono_social.tipos || [];
    // El bono que declaró el cliente al aceptar, en los ids del Anexo I. «No» y «no
    // lo sé» no proponen nada (null): no casa solo si declaró uno y no está marcado.
    const declarado = bonoDeclaradoDe(expediente);
    const bonoDeclaradoSubv = declarado ? bonoSocialParaSubvenciones(declarado.bono_social) : null;
    const declaradoNoCasa = !!bonoDeclaradoSubv && bonoDeclaradoSubv.tipos.some(t => !tiposMarcados.includes(t));

    const toggleBono = (id) => {
        if (readOnly) return;
        setLocal(prev => {
            const actuales = prev.bono_social.tipos || [];
            const tipos = actuales.includes(id) ? actuales.filter(t => t !== id) : [...actuales, id];
            return { ...prev, bono_social: { percibe: tipos.length > 0, tipos } };
        });
    };

    const elegirPrograma = (id) => {
        if (readOnly) return;
        const cat = subvencionDelCatalogo(id);
        // Elegir del catálogo VUELCA los cuatro campos; "otra" los deja en blanco
        // para escribirlos, en vez de heredar los del programa anterior.
        setAyuda(cat
            ? { catalogo_id: id, denominacion: cat.denominacion, organo: cat.organo, disposicion: cat.disposicion, anio: cat.anio }
            : { catalogo_id: id, denominacion: '', organo: '', disposicion: '', anio: '' });
    };

    const dirty = JSON.stringify(local) !== JSON.stringify(leerSubvenciones(expediente));

    return (
        <div className="space-y-8">
            {/* ── Bono social ─────────────────────────────────────────────── */}
            <div>
                <SectionHeader
                    title="Bono social"
                    sub="Ya NO va en el Anexo A (el BOE quitó ese apartado): sirve para elegir la ficha (RES060S si es por renta) y para el Anexo B. Se pueden marcar varias."
                />
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                    {BONO_SOCIAL_OPCIONES.filter(o => o.id !== BONO_NINGUNO).map(o => {
                        const on = tiposMarcados.includes(o.id);
                        return (
                            <button
                                key={o.id}
                                type="button"
                                disabled={readOnly}
                                onClick={() => toggleBono(o.id)}
                                className={`flex items-start gap-3 text-left px-4 py-3 rounded-xl border transition-all ${
                                    on ? 'border-brand/50 bg-brand/10' : 'border-white/5 bg-bkg-elevated hover:border-white/15'
                                } disabled:opacity-60`}
                            >
                                <span className={`mt-0.5 w-4 h-4 rounded border shrink-0 flex items-center justify-center text-[10px] font-black ${
                                    on ? 'bg-brand border-brand text-black' : 'border-white/20 text-transparent'
                                }`}>✓</span>
                                <span className={`text-[12px] leading-snug ${on ? 'text-white' : 'text-white/50'}`}>{o.label}</span>
                            </button>
                        );
                    })}
                </div>
                {tiposMarcados.length === 0 && (
                    <p className="text-[11px] text-white/30 mt-3">
                        Sin marcar nada: el titular no percibe el bono social.
                    </p>
                )}
                {/* Lo que dijo el cliente al aceptar la propuesta (logic/confirmacionCliente.js).
                    El alta del expediente ya lo marca; si no casa (expediente anterior, o
                    se cambió a mano), se ve aquí y se aplica con un clic. */}
                {declarado && (
                    <div className="mt-3 flex items-start justify-between gap-3 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] px-3 py-2 max-md:flex-col">
                        <p className="text-[12px] text-white/75 leading-snug">
                            <span className="text-[9px] font-black uppercase tracking-widest text-emerald-400 mr-2">Declarado al aceptar{declarado.fecha ? ` · ${new Date(declarado.fecha).toLocaleDateString('es-ES')}` : ''}</span>
                            {etiquetaBonoSocial(declarado.bono_social)}
                            {declaradoNoCasa && <span className="text-amber-300"> · no coincide con lo marcado</span>}
                        </p>
                        {declaradoNoCasa && !readOnly && (
                            <button type="button" onClick={() => set({ bono_social: { percibe: true, tipos: [...new Set([...tiposMarcados, ...bonoDeclaradoSubv.tipos])] } })}
                                className="shrink-0 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest bg-white/10 text-white hover:bg-white/20">
                                Marcar lo declarado
                            </button>
                        )}
                    </div>
                )}
            </div>

            {/* ── Ayudas públicas ─────────────────────────────────────────── */}
            <div>
                <SectionHeader
                    title="Ayudas o subvenciones públicas"
                    sub="Para ESTA misma actuación. Se declara en el Anexo A y viaja a la solicitud de verificación."
                />

                <Toggle
                    label="¿Se ha solicitado alguna ayuda?"
                    value={local.solicitada}
                    onChange={(v) => set({ solicitada: v })}
                    readOnly={readOnly}
                    hint="Por defecto NO. Marcar SÍ obliga a completar el programa, porque el verificador exige los datos de la ayuda."
                />

                {local.solicitada && (
                    <div className="mt-6 space-y-5 pl-4 border-l-2 border-brand/30">
                        <Field
                            label="Programa de ayuda"
                            hint="Al elegirlo se rellenan solos el órgano gestor, la disposición reguladora y el año."
                        >
                            <select
                                disabled={readOnly}
                                value={local.ayuda.catalogo_id || ''}
                                onChange={(e) => elegirPrograma(e.target.value)}
                                className={INPUT}
                            >
                                <option value="">— Selecciona el programa —</option>
                                {CATALOGO_SUBVENCIONES.map(s => (
                                    <option key={s.id} value={s.id}>{s.denominacion}</option>
                                ))}
                                <option value={SUBVENCION_OTRA}>Otra (autonómica, local… — se escribe a mano)</option>
                            </select>
                        </Field>

                        {esOtra && (
                            <Field label="Denominación del programa">
                                <textarea
                                    disabled={readOnly}
                                    rows={2}
                                    value={local.ayuda.denominacion || ''}
                                    onChange={(e) => setAyuda({ denominacion: e.target.value })}
                                    className={INPUT}
                                />
                            </Field>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <div className="md:col-span-2">
                                <Field label="Órgano gestor">
                                    {esOtra ? (
                                        <input disabled={readOnly} className={INPUT} value={local.ayuda.organo || ''}
                                            onChange={(e) => setAyuda({ organo: e.target.value })} />
                                    ) : (
                                        <div className={INPUT_DERIVADO}>{programa.organo || '—'}</div>
                                    )}
                                </Field>
                            </div>
                            <Field label="Año">
                                {esOtra ? (
                                    <input disabled={readOnly} className={INPUT} value={local.ayuda.anio || ''}
                                        onChange={(e) => setAyuda({ anio: e.target.value })} />
                                ) : (
                                    <div className={INPUT_DERIVADO}>{programa.anio || '—'}</div>
                                )}
                            </Field>
                        </div>

                        <Field label="Disposición reguladora">
                            {esOtra ? (
                                <input disabled={readOnly} className={INPUT} value={local.ayuda.disposicion || ''}
                                    onChange={(e) => setAyuda({ disposicion: e.target.value })} />
                            ) : (
                                <div className={INPUT_DERIVADO}>{programa.disposicion || '—'}</div>
                            )}
                        </Field>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <Field label="Nº de expediente de la subvención">
                                <input disabled={readOnly} className={INPUT} placeholder="PR3-13-2024-00144"
                                    value={local.ayuda.num_expediente || ''}
                                    onChange={(e) => setAyuda({ num_expediente: e.target.value })} />
                            </Field>
                            <Field label="Estado de la concesión">
                                <select disabled={readOnly} className={INPUT} value={local.ayuda.estado || 'PENDIENTE'}
                                    onChange={(e) => setAyuda({ estado: e.target.value })}>
                                    {ESTADOS_CONCESION.map(e => <option key={e.id} value={e.id}>{e.label}</option>)}
                                </select>
                            </Field>
                        </div>

                        <Field
                            label="Texto del estado en el Anexo A (opcional)"
                            hint="Si se escribe, es lo que imprime la casilla «Estado» en vez del nombre del estado. La casilla marcada sigue siendo la del estado elegido arriba.">
                            <input disabled={readOnly} className={INPUT}
                                placeholder="Solicitada sin contestación por ausencia de fondos"
                                value={local.ayuda.estado_texto || ''}
                                onChange={(e) => setAyuda({ estado_texto: e.target.value })} />
                        </Field>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                            <Field label="Fecha de solicitud">
                                <input type="date" disabled={readOnly} className={INPUT}
                                    value={local.ayuda.fecha_solicitud || ''}
                                    onChange={(e) => setAyuda({ fecha_solicitud: e.target.value })} />
                            </Field>
                            <Field label="Fecha de resolución">
                                <input type="date" disabled={readOnly} className={INPUT}
                                    value={local.ayuda.fecha_resolucion || ''}
                                    onChange={(e) => setAyuda({ fecha_resolucion: e.target.value })} />
                            </Field>
                            <Field label="Cuantía (€)" hint="Obtenida, o esperada si sigue sin resolver.">
                                <input type="number" step="0.01" disabled={readOnly} className={INPUT}
                                    value={local.ayuda.cuantia_eur ?? ''}
                                    onChange={(e) => setAyuda({ cuantia_eur: e.target.value })} />
                            </Field>
                        </div>

                        <Field
                            label="¿Con cargo a fondos nacionales?"
                            hint="Lo pregunta la API del verificador. Los cuatro programas del catálogo son del Plan de Recuperación (fondos europeos Next Generation): compruébalo antes de enviar."
                        >
                            <select disabled={readOnly} className={INPUT} value={local.ayuda.fondo_nacional || 'no'}
                                onChange={(e) => setAyuda({ fondo_nacional: e.target.value })}>
                                <option value="no">No</option>
                                <option value="si">Sí</option>
                            </select>
                        </Field>

                        {faltan.length > 0 && (
                            <div className="rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3">
                                <p className="text-[11px] text-amber-300">
                                    Para poder declararla falta {faltan.join(', ')}. Una ayuda declarada a medias
                                    la pregunta el verificador igual que una no declarada.
                                </p>
                            </div>
                        )}

                        {Number(local.ayuda.cuantia_eur) > 0 && (
                            <p className="text-[11px] text-white/35">
                                Se declararán <b className="text-white/70">{importeEs(local.ayuda.cuantia_eur)} €</b> en
                                el Anexo A y en la solicitud de verificación. Recuerda comprobar que la ayuda más el
                                bono CAE no superan la inversión de la obra.
                            </p>
                        )}
                    </div>
                )}
            </div>

            {/* Sin botón de guardar: se guarda solo. Pero un autoguardado MUDO no se
                distingue de no guardar, así que se acusa — es lo único que dice que
                lo marcado ha llegado. */}
            {!readOnly && (
                <div className="flex justify-end pt-2">
                    <span className={`flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest ${
                        saving ? 'text-orange-400' : dirty ? 'text-white/30' : 'text-white/25'
                    }`}>
                        {saving ? 'Guardando…' : dirty ? 'Sin guardar…' : '✓ Guardado'}
                    </span>
                </div>
            )}
        </div>
    );
}

export default SubvencionesModule;
