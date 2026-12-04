// PrescriptorDetailModal — Patrón idéntico a ClienteDetailModal
// Vista de datos + toggle de edición en línea, con toggle de acceso al portal
import React, { useState, useEffect, useCallback, useRef } from 'react';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import { CertificadorResumenModal } from './CertificadorResumenModal';
import TarifasVerificacionPanel from './TarifasVerificacionPanel';
import { RevisionEscaparate } from '../components/RevisionEscaparate';
import { LeCompraA } from '../components/LeCompraA';
import { nombrePartner } from '../../../utils/tiposEmpresa';
import { CAE_PRECIO_CLIENTE_NUEVAS } from '../../calculator/logic/calculation';
import { pctDeComision, comisionDePct } from '../../calculator/logic/comisionPartner';

// ─── Helpers ────────────────────────────────────────────────────────────────
// Iniciales para el avatar cuando la empresa no tiene logo. Dos letras (las de
// las dos primeras palabras) se leen como un monograma; una sola letra suelta en
// un círculo de 56 px parece un marcador de posición sin rellenar.
function iniciales(nombre) {
    const partes = (nombre || '').trim().split(/\s+/).filter(Boolean);
    if (!partes.length) return '?';
    return (partes[0][0] + (partes[1]?.[0] || '')).toUpperCase();
}

function normalize(s) {
    return (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

const PROV_NOMBRE = {
    '01':'Álava','02':'Albacete','03':'Alicante','04':'Almería','05':'Ávila',
    '06':'Badajoz','07':'Baleares','08':'Barcelona','09':'Burgos','10':'Cáceres',
    '11':'Cádiz','12':'Castellón','13':'Ciudad Real','14':'Córdoba','15':'A Coruña',
    '16':'Cuenca','17':'Girona','18':'Granada','19':'Guadalajara','20':'Guipúzcoa',
    '21':'Huelva','22':'Huesca','23':'Jaén','24':'León','25':'Lleida',
    '26':'La Rioja','27':'Lugo','28':'Madrid','29':'Málaga','30':'Murcia',
    '31':'Navarra','32':'Ourense','33':'Asturias','34':'Palencia','35':'Las Palmas',
    '36':'Pontevedra','37':'Salamanca','38':'S.C. de Tenerife','39':'Cantabria',
    '40':'Segovia','41':'Sevilla','42':'Soria','43':'Tarragona','44':'Teruel',
    '45':'Toledo','46':'Valencia','47':'Valladolid','48':'Vizcaya','49':'Zamora',
    '50':'Zaragoza','51':'Ceuta','52':'Melilla',
};
const PROV_CCAA = {
    '04':'Andalucía','11':'Andalucía','14':'Andalucía','18':'Andalucía',
    '21':'Andalucía','23':'Andalucía','29':'Andalucía','41':'Andalucía',
    '22':'Aragón','44':'Aragón','50':'Aragón','33':'Asturias',
    '07':'Islas Baleares','35':'Canarias','38':'Canarias','39':'Cantabria',
    '02':'Castilla-La Mancha','13':'Castilla-La Mancha','16':'Castilla-La Mancha',
    '19':'Castilla-La Mancha','45':'Castilla-La Mancha',
    '05':'Castilla y León','09':'Castilla y León','24':'Castilla y León',
    '34':'Castilla y León','37':'Castilla y León','40':'Castilla y León',
    '42':'Castilla y León','47':'Castilla y León','49':'Castilla y León',
    '08':'Cataluña','17':'Cataluña','25':'Cataluña','43':'Cataluña','51':'Ceuta',
    '03':'Comunidad Valenciana','12':'Comunidad Valenciana','46':'Comunidad Valenciana',
    '06':'Extremadura','10':'Extremadura',
    '15':'Galicia','27':'Galicia','32':'Galicia','36':'Galicia','26':'La Rioja',
    '28':'Comunidad de Madrid','52':'Melilla','30':'Región de Murcia','31':'Navarra',
    '01':'País Vasco','20':'País Vasco','48':'País Vasco',
};
const CCAA_LIST = [
    'Andalucía','Aragón','Asturias','Islas Baleares','Canarias','Cantabria',
    'Castilla-La Mancha','Castilla y León','Cataluña','Ceuta','Comunidad Valenciana',
    'Extremadura','Galicia','La Rioja','Comunidad de Madrid','Melilla',
    'Región de Murcia','Navarra','País Vasco',
].sort((a, b) => a.localeCompare(b, 'es'));

function getProvCodByNombre(nombre) {
    const n = normalize(nombre);
    return Object.entries(PROV_NOMBRE).find(([, v]) => normalize(v) === n)?.[0] || '';
}

const TIPO_BADGE = {
    DISTRIBUIDOR:    'bg-blue-500/10 text-blue-400 border-blue-500/20',
    INSTALADOR:      'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
    CERTIFICADOR:    'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
    SUJETO_OBLIGADO: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
    VERIFICADOR:     'bg-orange-500/10 text-orange-400 border-orange-500/20',
    OTRO:            'bg-white/5 text-white/40 border-white/10',
};

// Color del badge de estado de expediente (mismo criterio que ExpedientesView)
function estadoBadgeClass(estado) {
    const s = (estado || '').toUpperCase();
    if (s.includes('FINALIZADO')) return 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20';
    if (s.includes('PTE') || s.includes('PENDIENTE')) return 'bg-amber-500/10 text-amber-400 border-amber-500/20';
    if (s.includes('CERTIFICADOR')) return 'bg-blue-500/10 text-blue-400 border-blue-500/20';
    if (s.includes('REVISADO') || s.includes('LISTO')) return 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20';
    return 'bg-white/5 text-white/40 border-white/10';
}

// ─── Sub-componentes ─────────────────────────────────────────────────────────
// Etiqueta + valor (vista de lectura). Una sola tipografía para TODOS los valores
// (sin monoespaciado): misma fuente, peso y color. Robusto frente a desbordamiento:
// los valores largos (emails, direcciones) rompen línea en vez de salirse.
// El prop `mono` se mantiene por compatibilidad con las llamadas pero ya no cambia el estilo.
function FV({ label, value, mono = false, lower = false }) {
    if (value == null || value === '' || value === '--' || value === '—') return null;
    return (
        <div className="min-w-0">
            <p className="text-[9.5px] uppercase tracking-[0.16em] font-bold text-white/35 mb-1">{label}</p>
            <p className={[
                'text-[13.5px] leading-snug font-semibold text-white/90',
                lower ? 'lowercase break-all' : 'uppercase break-words',
            ].join(' ')}>
                {value}
            </p>
        </div>
    );
}

// Icono de cabecera de sección (16px, hereda color por currentColor)
function SecIcon({ d }) {
    return (
        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
            <path strokeLinecap="round" strokeLinejoin="round" d={d} />
        </svg>
    );
}

// Panel de sección uniforme para la vista de lectura: cabecera con icono,
// título, regla degradada y un badge opcional alineado a la derecha.
function Section({ title, iconPath, badge, children, className = '' }) {
    return (
        <section className={`rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 sm:px-5 py-4 ${className}`}>
            <div className="flex items-center gap-2.5 mb-4">
                {iconPath && (
                    <span className="grid place-items-center w-6 h-6 rounded-lg bg-white/[0.04] text-white/45 shrink-0">
                        <SecIcon d={iconPath} />
                    </span>
                )}
                <h3 className="text-[10px] uppercase tracking-[0.18em] font-black text-white/45 whitespace-nowrap">{title}</h3>
                <span className="flex-1 h-px bg-gradient-to-r from-white/[0.08] to-transparent" />
                {badge}
            </div>
            {children}
        </section>
    );
}

// ─── El CONTRATO firmado con un CERTIFICADOR ─────────────────────────────
// Gemelo del Convenio CAE de abajo, con una diferencia que es la razón de ser de
// este bloque: aquí importa QUIÉN ha firmado.
//
// REGLA — NO se pone en verde hasta que consten las DOS firmas. Un contrato a
// medio firmar no obliga a nadie, y un slot que se pone verde al subir el fichero
// convierte "lo tenemos" en "lo hemos cerrado", que no es lo mismo — y es
// justo lo que se mira de un vistazo antes de encargarle un CEE a alguien.
// Firmado electrónicamente, el PDF lo dice por dentro y se lee solo. Firmado en
// papel y escaneado no hay nada que leer: lo confirma una PERSONA, y por eso se
// distingue en pantalla de lo que consta probado.
function ContratoCertificador({ presId, inicial }) {
    const [c, setC] = useState(inicial || {});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [enlace, setEnlace] = useState('');

    useEffect(() => { setC(inicial || {}); }, [inicial?.contrato_link, presId]);

    const f = c?.contrato_firmas || {};
    const det = f.detectado || {};
    const hay = !!c?.contrato_link;
    const completo = !!(f.certificador && f.brokergy);

    const guardar = async (body) => {
        setBusy(true); setErr('');
        try {
            const { data } = await axios.put(`/api/prescriptores/${presId}/contrato`, body);
            setC(data);
            setEnlace('');
        } catch (e) {
            setErr(e.response?.data?.error || 'No se pudo guardar el contrato.');
        } finally { setBusy(false); }
    };

    const subir = async (file) => {
        if (!file) return;
        if (file.type !== 'application/pdf') { setErr('El contrato debe ser un PDF.'); return; }
        try {
            const base64 = await new Promise((res, rej) => {
                const r = new FileReader();
                r.onload = () => res(String(r.result).split(',')[1] || '');
                r.onerror = rej;
                r.readAsDataURL(file);
            });
            await guardar({ base64, fileName: file.name });
        } catch { setErr('No se pudo leer el fichero.'); }
    };
    const onFile = (e) => { const fl = e.target.files?.[0]; e.target.value = ''; if (fl) subir(fl); };

    // Una firma LEÍDA del PDF es prueba y no se puede desmarcar; una confirmada a
    // mano es una declaración y se puede corregir.
    const Firma = ({ parte, label }) => {
        const leida = !!det[parte];
        const puesta = !!f[parte];
        return (
            <button type="button" disabled={busy || leida}
                onClick={() => guardar({ manual: { [parte]: !f.manual?.[parte] } })}
                title={leida ? 'Leída del propio PDF: no se puede desmarcar' : 'Confirmar a mano que ha firmado'}
                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-[10px] font-bold uppercase tracking-wider transition-all ${
                    puesta ? 'border-emerald-400/30 bg-emerald-500/10 text-emerald-300'
                           : 'border-white/10 bg-white/[0.02] text-white/35 hover:text-white/70 hover:border-white/25'
                } ${leida ? 'cursor-default' : 'cursor-pointer'}`}>
                <span>{puesta ? '✓' : '○'}</span>
                <span>{label}</span>
                {puesta && <span className="text-[8px] font-black opacity-60">{leida ? 'FIRMA DIGITAL' : 'A MANO'}</span>}
            </button>
        );
    };

    return (
        <div className="sm:col-span-2 p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
            <div>
                <span className="font-black text-white text-xs uppercase tracking-wider block">Contrato del certificador</span>
                <span className="text-[10px] text-white/30 block mt-0.5">
                    Se guarda en su carpeta de <span className="text-white/45">01. CONTRATOS Y ACUERDOS / 04. CERTIFICADORES</span>.
                </span>
            </div>

            {hay ? (
                <>
                    <div className={`flex items-center gap-2 flex-wrap px-3 py-2.5 rounded-xl border ${
                        completo ? 'bg-emerald-500/10 border-emerald-400/30' : 'bg-amber-500/10 border-amber-400/30'
                    }`}>
                        <span className={`shrink-0 text-sm ${completo ? 'text-emerald-400' : 'text-amber-400'}`}>{completo ? '✓' : '⚠️'}</span>
                        <span className="text-[11px] text-white/80 truncate flex-1 min-w-0">{c.contrato_nombre || 'Contrato'}</span>
                        <a href={c.contrato_link} target="_blank" rel="noopener noreferrer"
                            className={`text-[9px] font-black uppercase tracking-widest shrink-0 ${completo ? 'text-emerald-400/80 hover:text-emerald-300' : 'text-amber-400/80 hover:text-amber-300'}`}>Ver</a>
                        <label className="text-[9px] font-black uppercase tracking-widest text-white/40 hover:text-white cursor-pointer shrink-0">
                            {busy ? '…' : 'Reemplazar'}
                            <input type="file" accept="application/pdf" className="hidden" disabled={busy} onChange={onFile} />
                        </label>
                        <button type="button" disabled={busy} onClick={() => guardar({ link: '' })}
                            className="text-[9px] font-black uppercase tracking-widest text-white/25 hover:text-red-400 shrink-0">Quitar</button>
                    </div>

                    <div className="flex items-center gap-2 flex-wrap">
                        <Firma parte="certificador" label="Certificador" />
                        <Firma parte="brokergy" label="Brokergy" />
                    </div>

                    {!completo && (
                        <p className="text-[10px] text-amber-400/70">
                            Falta {[!f.certificador && 'la firma del certificador', !f.brokergy && 'la firma de Brokergy']
                                .filter(Boolean).join(' y ')}. Si ya está firmado en papel, márcalo arriba.
                        </p>
                    )}
                    {f.manual?.confirmado_por && (
                        <p className="text-[10px] text-white/25">
                            Firmas confirmadas a mano por {f.manual.confirmado_por}
                            {f.manual.confirmado_at ? ` · ${new Date(f.manual.confirmado_at).toLocaleDateString('es-ES')}` : ''}.
                        </p>
                    )}
                    {/* Quién firma el PDF, para poder contrastarlo sin abrirlo. */}
                    {Array.isArray(f.firmantes) && f.firmantes.length > 0 && (
                        <p className="text-[10px] text-white/25">
                            Firma digital de {f.firmantes.map(x => [x.nombre, x.nif].filter(Boolean).join(' · ')).join(' / ')}.
                        </p>
                    )}
                    {/* Los avisos son para RESOLVER el contrato; con las dos firmas ya
                        constando, "no lleva firma electrónica" es ruido sobre algo hecho. */}
                    {!completo && Array.isArray(f.avisos) && f.avisos.map((a, i) => (
                        <p key={i} className="text-[10px] text-white/30">{a}</p>
                    ))}
                </>
            ) : (
                <div className="space-y-2">
                    <label className={`flex items-center gap-2 px-3 py-3.5 rounded-xl border border-dashed text-[11px] cursor-pointer transition-all ${busy ? 'opacity-50' : 'border-white/15 text-white/50 hover:border-brand/40 hover:text-white/70'}`}>
                        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                        {busy ? 'Subiendo y leyendo sus firmas…' : 'Sube el PDF del contrato firmado'}
                        <input type="file" accept="application/pdf" className="hidden" disabled={busy} onChange={onFile} />
                    </label>
                    <div className="flex items-center gap-2">
                        <Inp value={enlace} onChange={e => setEnlace(e.target.value)} placeholder="…o pega su enlace de Drive" />
                        <button type="button" disabled={busy || !enlace.trim()} onClick={() => guardar({ link: enlace.trim() })}
                            className="shrink-0 px-3 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest border border-brand/30 bg-brand/10 text-brand disabled:opacity-30">Usar</button>
                    </div>
                </div>
            )}
            {err && <p className="text-[10px] text-red-400">{err}</p>}
        </div>
    );
}

// ─── El CONVENIO CAE firmado con el Sujeto Obligado ──────────────────────
// Es la primera pieza del paquete de cada actuación ("E{n}-1"): el MISMO documento
// en las cinco actuaciones de un lote y en todos los lotes de ese S.O. Vive aquí
// porque se firma una vez y se cita siempre — adjuntarlo en cada lote sería
// adjuntarlo cinco veces al mes sin garantía de que fuera el mismo papel.
//
// Se guarda al momento, no con el resto del formulario: es un fichero que sube a
// Drive, y mezclarlo con el guardado general obligaría a rehacer la subida cada
// vez que se cancela una edición.
function ConvenioCae({ soId, inicial }) {
    const [convenio, setConvenio] = useState(inicial || {});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const [enlace, setEnlace] = useState('');

    useEffect(() => { setConvenio(inicial || {}); }, [inicial?.convenio_cae_link, soId]);

    const guardar = async (body) => {
        setBusy(true); setErr('');
        try {
            const { data } = await axios.put(`/api/prescriptores/${soId}/convenio-cae`, body);
            setConvenio(data);
            setEnlace('');
        } catch (e) {
            setErr(e.response?.data?.error || 'No se pudo guardar el convenio.');
        } finally { setBusy(false); }
    };

    const subir = async (file) => {
        if (!file) return;
        if (file.type !== 'application/pdf') { setErr('El convenio debe ser un PDF.'); return; }
        try {
            const base64 = await new Promise((res, rej) => {
                const r = new FileReader();
                r.onload = () => res(String(r.result).split(',')[1] || '');
                r.onerror = rej;
                r.readAsDataURL(file);
            });
            await guardar({ base64, fileName: file.name });
        } catch { setErr('No se pudo leer el fichero.'); }
    };

    const onFile = (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) subir(f); };

    return (
        <div className="sm:col-span-2 p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2.5">
            <div>
                <span className="font-black text-white text-xs uppercase tracking-wider block">Convenio CAE firmado</span>
                <span className="text-[10px] text-white/30 block mt-0.5">
                    Va como primera pieza del paquete de cada actuación del lote. Se sube una vez y vale para todos.
                </span>
            </div>

            {convenio?.convenio_cae_link ? (
                <div className="flex items-center gap-2 flex-wrap px-3 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-400/30">
                    <svg className="w-4 h-4 text-emerald-400 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>
                    <span className="text-[11px] text-white/80 truncate flex-1 min-w-0">{convenio.convenio_cae_nombre || 'Convenio CAE'}</span>
                    <a href={convenio.convenio_cae_link} target="_blank" rel="noopener noreferrer"
                        className="text-[9px] font-black uppercase tracking-widest text-emerald-400/80 hover:text-emerald-300 shrink-0">Ver</a>
                    <label className="text-[9px] font-black uppercase tracking-widest text-white/40 hover:text-white cursor-pointer shrink-0">
                        {busy ? '…' : 'Reemplazar'}
                        <input type="file" accept="application/pdf" className="hidden" disabled={busy} onChange={onFile} />
                    </label>
                    <button type="button" disabled={busy} onClick={() => guardar({ link: '' })}
                        className="text-[9px] font-black uppercase tracking-widest text-white/25 hover:text-red-400 shrink-0">Quitar</button>
                </div>
            ) : (
                <div className="space-y-2">
                    <label className={`flex items-center gap-2 px-3 py-3.5 rounded-xl border border-dashed text-[11px] cursor-pointer transition-all ${busy ? 'opacity-50' : 'border-white/15 text-white/50 hover:border-brand/40 hover:text-white/70'}`}>
                        <svg className="w-4 h-4 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8}><path strokeLinecap="round" strokeLinejoin="round" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-8l-4-4m0 0L8 8m4-4v12" /></svg>
                        {busy ? 'Subiendo…' : 'Sube el PDF del convenio firmado'}
                        <input type="file" accept="application/pdf" className="hidden" disabled={busy} onChange={onFile} />
                    </label>
                    {/* Si ya está en Drive no hace falta duplicarlo: basta su enlace. */}
                    <div className="flex items-center gap-2">
                        <Inp value={enlace} onChange={e => setEnlace(e.target.value)} placeholder="…o pega su enlace de Drive" />
                        <button type="button" disabled={busy || !enlace.trim()} onClick={() => guardar({ link: enlace.trim() })}
                            className="shrink-0 px-3 py-2.5 rounded-xl text-[10px] font-black uppercase tracking-widest border border-brand/30 bg-brand/10 text-brand disabled:opacity-30">Usar</button>
                    </div>
                </div>
            )}
            {err && <p className="text-[10px] text-red-400">{err}</p>}
        </div>
    );
}

function FI({ label, required, children }) {
    return (
        <div>
            <label className="block text-[10px] uppercase tracking-widest font-black text-white/40 mb-1.5">
                {label}{required && <span className="text-brand ml-0.5">*</span>}
            </label>
            {children}
        </div>
    );
}

function Inp({ className = '', uppercase = false, onChange, ...props }) {
    const h = uppercase && onChange
        ? (e) => { e.target.value = e.target.value.toUpperCase(); onChange(e); }
        : onChange;
    return (
        <input
            className={`w-full bg-bkg-surface border border-white/[0.08] rounded-xl px-3 py-2.5 text-white text-sm placeholder:text-white/20 focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand/40 transition-all ${uppercase ? 'uppercase' : ''} ${className}`}
            onChange={h}
            {...props}
        />
    );
}

function Sel({ children, ...props }) {
    return (
        <select
            className="w-full bg-bkg-surface border border-white/[0.08] rounded-xl px-3 py-2.5 text-white text-sm focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand/40 transition-all"
            {...props}
        >
            {children}
        </select>
    );
}

/**
 * Interruptor uniforme del formulario. La etiqueta va a la izquierda y el switch
 * a la derecha, para que un bloque condicional se lea siempre igual: primero la
 * pregunta, debajo lo que esa respuesta despliega.
 */
function SwitchRow({ checked, onChange, label, hint, tone = 'orange' }) {
    // Clases LITERALES: Tailwind purga por coincidencia de texto, así que
    // `bg-${tone}-500` no llegaría al CSS compilado.
    const t = tone === 'amber'
        ? { border: 'border-amber-500', on: 'bg-amber-500', knobOff: 'bg-amber-500' }
        : { border: 'border-orange-500', on: 'bg-orange-500', knobOff: 'bg-orange-500' };
    return (
        <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
                <p className="text-[10px] uppercase tracking-[0.18em] font-black text-white/45">{label}</p>
                {hint && <p className="text-[11px] text-white/20 mt-0.5">{hint}</p>}
            </div>
            <button
                type="button"
                onClick={() => onChange(!checked)}
                role="switch"
                aria-checked={checked}
                aria-label={label}
                style={{ width: '40px', height: '22px' }}
                className="relative shrink-0 rounded-full transition-all"
            >
                <div className={`w-full h-full rounded-full transition-all duration-300 border ${t.border} ${checked ? t.on : 'bg-transparent'}`}>
                    <div className={`absolute top-[2px] rounded-full shadow transition-transform duration-300 ${checked ? 'bg-white translate-x-[20px]' : `${t.knobOff} translate-x-[2px]`}`}
                        style={{ width: '16px', height: '16px' }}></div>
                </div>
            </button>
        </div>
    );
}


// ─── QUIÉN RECIBE QUÉ ─────────────────────────────────────────────────────────
// Un instalador tiene dos interlocutores y no reciben lo mismo: el COMERCIAL
// lleva la obra (propuestas, fotos, seguimiento) y el TÉCNICO firma (Memoria
// RITE, certificado de instalación, CIFO). Hasta 2026-09-09 la ficha solo tenía
// una lista plana con dos interruptores, así que no había forma de repartirlo: la
// Memoria RITE de INSTOTERMA salía al móvil del comercial.
//
// El dato vive en UN sitio —el rol marcado en cada persona— y el resumen de
// arriba es derivado. Dos sitios donde declarar lo mismo es la forma segura de
// que acaben diciendo cosas distintas.
const ROLES_UI = [
    { id: 'comercial', label: 'Comercial', emoji: '💬', recibe: 'Propuestas, documentación de la obra y seguimiento' },
    { id: 'tecnico',   label: 'Técnico',   emoji: '🔧', recibe: 'Memoria RITE, certificado de instalación y CIFO para firmar' },
];

const rolesDeContacto = (c) => (Array.isArray(c?.roles) ? c.roles : []).filter(r => ROLES_UI.some(x => x.id === r));
const contactoUtil = (c) => !!((c?.tlf || '').trim() || (c?.email || '').trim());

/** Quién cubre cada rol, con las mismas reglas que el backend (notifyContacts). */
function calcularReparto(contactos, form) {
    const utiles = (contactos || []).filter(contactoUtil);
    const desvio = !!form?.contacto_notificaciones_activas;
    return ROLES_UI.map(rol => {
        const conRol = utiles.filter(c => rolesDeContacto(c).includes(rol.id));
        if (conRol.length) return { rol, personas: conRol, general: false };
        // Sin nadie marcado: los contactos sin repartir solo mandan si la ficha
        // tenía activado el desvío de siempre (no se enciende a nadie de rebote).
        const sinRol = desvio ? utiles.filter(c => !rolesDeContacto(c).length) : [];
        if (sinRol.length) return { rol, personas: sinRol, general: false, sinRepartir: true };
        return { rol, personas: [], general: true };
    });
}

/**
 * El resumen. Va ARRIBA y siempre visible porque es la única pregunta que
 * contesta este bloque: "si mando la Memoria RITE, ¿a quién le llega?". Antes
 * había que deducirlo de dos interruptores y una lista.
 */
function RepartoResumen({ contactos, form }) {
    const reparto = calcularReparto(contactos, form);
    const tlfGeneral = (form?.tlf || '').trim();
    const autonomo = !!form?.es_autonomo;
    return (
        <div className="rounded-2xl border border-white/[0.07] bg-black/20 divide-y divide-white/[0.05] overflow-hidden">
            {reparto.map(({ rol, personas, general, sinRepartir }) => (
                <div key={rol.id} className="flex items-start gap-3 p-3">
                    <span className="text-base leading-none mt-0.5 shrink-0">{rol.emoji}</span>
                    <div className="min-w-0 flex-1">
                        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-white/45">{rol.label}</p>
                        <p className="text-[11px] text-white/25 leading-snug">{rol.recibe}</p>
                    </div>
                    <div className="text-right shrink-0 max-w-[45%]">
                        {personas.length ? (
                            <>
                                <p className="text-sm font-bold text-white truncate">
                                    {personas.map(c => (c.nombre || '').trim() || 'Sin nombre').join(' · ')}
                                </p>
                                <p className="text-[11px] text-white/35 truncate">
                                    {personas.map(c => c.tlf || c.email).filter(Boolean).join(' · ') || 'sin teléfono'}
                                    {sinRepartir && <span className="text-white/20"> · sin repartir</span>}
                                </p>
                            </>
                        ) : autonomo ? (
                            <p className="text-[11px] text-white/35 leading-snug">Tú mismo{tlfGeneral ? ` · ${tlfGeneral}` : ''}</p>
                        ) : (
                            <p className="text-[11px] text-amber-300/80 leading-snug">
                                Nadie marcado<br />
                                <span className="text-amber-300/50">irá al teléfono general{tlfGeneral ? ` (${tlfGeneral})` : ''}</span>
                            </p>
                        )}
                    </div>
                </div>
            ))}
        </div>
    );
}

/** Chip de rol: pulsarlo ES la decisión de a quién se le manda cada cosa. */
function ChipRol({ rol, on, onClick }) {
    return (
        <button type="button" onClick={onClick} title={rol.recibe}
            className={`flex items-center gap-1.5 pl-2 pr-2.5 py-1.5 rounded-lg border text-[11px] font-black uppercase tracking-wider transition-all ${
                on ? 'bg-brand/15 border-brand/40 text-brand' : 'bg-white/[0.02] border-white/10 text-white/35 hover:border-white/25 hover:text-white/60'}`}>
            <span className={`w-3.5 h-3.5 rounded flex items-center justify-center border ${on ? 'bg-brand border-brand' : 'border-white/25'}`}>
                {on && <svg className="w-2.5 h-2.5 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={4}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
            </span>
            {rol.emoji} {rol.label}
        </button>
    );
}

/**
 * Sección PLEGABLE del formulario de edición. Mantiene el formulario corto: a la
 * vista solo lo que casi siempre se toca (identidad, habilitación RITE) y el
 * resto —dirección, landing, escaparate, notas— se abre bajo demanda.
 *
 * `summary` se pinta cuando está plegada para poder LEER el dato sin desplegar:
 * plegar no debe obligar a hacer clic para saber si un campo está relleno.
 */
function Collapse({ title, subtitle, summary, defaultOpen = false, children }) {
    const [open, setOpen] = useState(defaultOpen);
    return (
        <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] overflow-hidden">
            <button
                type="button"
                onClick={() => setOpen(o => !o)}
                aria-expanded={open}
                className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-white/[0.03] transition-colors"
            >
                <div className="flex-1 min-w-0">
                    <p className="text-[10px] uppercase tracking-[0.18em] font-black text-white/45">{title}</p>
                    {!open && (
                        <p className="text-[11px] text-white/25 mt-0.5 truncate">{summary || subtitle}</p>
                    )}
                </div>
                <svg className={`w-4 h-4 shrink-0 text-white/30 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
                    fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
            </button>
            {open && (
                <div className="px-4 pb-4 pt-1 space-y-4 animate-fade-in-up">
                    {subtitle && <p className="text-[11px] text-white/20">{subtitle}</p>}
                    {children}
                </div>
            )}
        </div>
    );
}

// ─── Sección dirección editable ──────────────────────────────────────────────
function DireccionEdit({ values, onChange }) {
    const [provincias, setProvincias] = useState([]);
    const [municipios, setMunicipios] = useState([]);
    const [loadingProv, setLoadingProv] = useState(false);
    const [loadingMuni, setLoadingMuni] = useState(false);

    // Normalizar CCAA al cargar (la BD puede tenerla en otra capitalización)
    useEffect(() => {
        if (!values.ccaa) return;
        const matched = CCAA_LIST.find(c => normalize(c) === normalize(values.ccaa));
        if (matched && matched !== values.ccaa) onChange({ ccaa: matched });
    }, [values.ccaa]);

    // Cargar provincias cuando cambia CCAA
    useEffect(() => {
        if (!values.ccaa) { setProvincias([]); setMunicipios([]); return; }
        setLoadingProv(true);
        axios.get('/api/geo/provincias', { params: { ccaa: values.ccaa } })
            .then(r => setProvincias(r.data))
            .catch(() => setProvincias([]))
            .finally(() => setLoadingProv(false));
    }, [values.ccaa]);

    // Cargar municipios cuando cambia provincia_cod
    useEffect(() => {
        if (!values.provincia_cod) { setMunicipios([]); return; }
        setLoadingMuni(true);
        axios.get('/api/geo/municipios', { params: { codprov: values.provincia_cod } })
            .then(r => setMunicipios(r.data))
            .catch(() => setMunicipios([]))
            .finally(() => setLoadingMuni(false));
    }, [values.provincia_cod]);

    // Derivar provincia_cod a partir del nombre guardado (partner existente)
    useEffect(() => {
        if (!values.provincia_cod && values.provincia) {
            const cod = getProvCodByNombre(values.provincia);
            if (cod) onChange({ provincia_cod: cod });
        }
    }, [values.provincia]);

    // Normalizar Provincia cuando cargue la lista (la BD puede tenerla en otra capitalización)
    useEffect(() => {
        if (loadingProv || provincias.length === 0 || !values.provincia_cod) return;
        const matchedProv = provincias.find(p => p.cod === values.provincia_cod);
        if (matchedProv && matchedProv.nombre !== values.provincia) onChange({ provincia: matchedProv.nombre });
    }, [provincias, loadingProv, values.provincia_cod]);

    // Normalizar Municipio cuando cargue la lista — el CSV se sirve en MAYÚSCULAS y la BD
    // puede tenerlo en otra capitalización (ej: "Solana (La)" vs "SOLANA (LA)"), lo que dejaba
    // el desplegable vacío. Casamos por nombre normalizado (sin tildes/mayúsculas).
    useEffect(() => {
        if (loadingMuni || municipios.length === 0 || !values.municipio) return;
        if (!municipios.includes(values.municipio)) {
            const normTarget = normalize(values.municipio);
            const match = municipios.find(m => normalize(m) === normTarget)
                || municipios.find(m => normalize(m).includes(normTarget))
                || municipios.find(m => normTarget.includes(normalize(m)));
            if (match && match !== values.municipio) onChange({ municipio: match });
        }
    }, [municipios, loadingMuni]);

    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <FI label="CCAA">
                <Sel value={values.ccaa || ''} onChange={e => onChange({ ccaa: e.target.value, provincia: '', provincia_cod: '', municipio: '' })}>
                    <option value="">— Selecciona CCAA —</option>
                    {CCAA_LIST.map(c => <option key={c} value={c}>{c}</option>)}
                </Sel>
            </FI>
            <FI label="Provincia">
                <Sel value={values.provincia_cod || ''} disabled={!values.ccaa || loadingProv}
                    onChange={e => { const o = e.target.options[e.target.selectedIndex]; onChange({ provincia: o.text, provincia_cod: o.value, municipio: '' }); }}>
                    <option value="">{loadingProv ? 'Cargando...' : '— Selecciona provincia —'}</option>
                    {provincias.map(p => <option key={p.cod} value={p.cod}>{p.nombre}</option>)}
                </Sel>
            </FI>
            <FI label="Municipio">
                <Sel value={values.municipio || ''} disabled={!values.provincia_cod || loadingMuni}
                    onChange={e => onChange({ municipio: e.target.value })}>
                    <option value="">{loadingMuni ? 'Cargando...' : '— Selecciona municipio —'}</option>
                    {municipios.map(m => <option key={m} value={m}>{m}</option>)}
                </Sel>
            </FI>
            <FI label="Código Postal">
                <Inp placeholder="13700" value={values.codigo_postal || ''} maxLength={5}
                    onChange={e => onChange({ codigo_postal: e.target.value })} />
            </FI>
            <div className="sm:col-span-2">
                <FI label="Dirección">
                    <Inp placeholder="CALLE EJEMPLO, 1" uppercase value={values.direccion || ''}
                        onChange={e => onChange({ direccion: e.target.value })} />
                </FI>
            </div>
        </div>
    );
}

// ─── Modal principal ─────────────────────────────────────────────────────────
// `onSignOut` solo llega cuando esta ficha se abre como MI PERFIL (desde el menú
// de la cuenta del sidebar). Ahí es donde el partner busca su usuario, así que
// ahí tiene que estar la salida; en la ficha de OTRO prescriptor no pinta nada.
export function PrescriptorDetailModal({ isOpen, onClose, prescriptor: prescProp, onUpdated, onCreated, onNavigate, onSignOut }) {
    const { user } = useAuth();
    const isAdmin = user?.rol?.toUpperCase() === 'ADMIN';
    // Las notas internas las ve y edita el equipo (ADMIN o TRABAJADOR), no el partner.
    const isStaff = isAdmin || user?.rol?.toUpperCase() === 'TRABAJADOR';
    // Fase 3 de la app del instalador: cuántas cosas suyas esperan revisión (fotos y textos).
    const [pendEscaparate, setPendEscaparate] = useState(null);
    // Un partner puede ver/editar SU PROPIA ficha (con campos capados: sin toggle
    // de acceso, sin tipo/rol, sin toggle de autónomo — esos solo los toca un admin).
    const isOwnProfile = !!user?.prescriptor_id && user?.prescriptor_id === prescProp?.id_empresa;
    const canEditProfile = isAdmin || isOwnProfile;

    // isCreating = abrimos el modal con {} (sin id_empresa)
    const isCreating = isOpen && !prescProp?.id_empresa;

    const [p, setP] = useState(null);
    const [editing, setEditing] = useState(false);
    const [showResumenCert, setShowResumenCert] = useState(false);
    const emptyForm = {
        razon_social: '', acronimo: '', cif: '', email: '', tlf: '', sitio_web: '',
        tipo_empresa: 'DISTRIBUIDOR', marca_referencia: '', marca_secundaria: '',
        tiene_carnet_rite: false, numero_carnet_rite: '', instalador_rite_id: '', cargo: '',
        // Persona de contacto (nombre_responsable/apellidos_responsable/nif_responsable
        // ya existían; tlf/email son nuevos). Por defecto es también quien firma el
        // CIFO — ver representante_distinto más abajo.
        nombre_responsable: '', apellidos_responsable: '', nif_responsable: '', tlf_responsable: '', email_responsable: '',
        precio_referencia: '', codigo_identificacion: '',
        // Representante legal, SOLO si es una persona distinta de la de contacto.
        representante_distinto: false,
        representante_nombre: '', representante_apellidos: '', representante_dni: '',
        // Apoderados ADICIONALES que pueden firmar (S.O.): [{nombre,apellidos,nif,cargo}].
        representantes: [],
        comision_activa: false, comision_tipo: 'eur', comision_valor: '',
        avisos_al_partner: false,
        ccaa: '', provincia: '', provincia_cod: '', municipio: '',
        codigo_postal: '', direccion: '', es_autonomo: false, logo_empresa: '',
        marcas_aerotermia: [],
        instaladores_asociados: [],
        usuario_password: '', usuario_confirm_password: '',
        contacto_alternativo_activo: false,
        contactos_notificacion: [{ nombre: '', tlf: '', email: '', cargo: '', roles: [] }],
        contacto_notificaciones_activas: false,
        // Técnico habilitado que firma las memorias (si es distinto del representante legal)
        tecnico_firmante_distinto: false,
        tecnico_firmante_nombre: '',
        tecnico_firmante_apellidos: '',
        tecnico_firmante_dni: '',
        tecnico_firmante_carnet_rite: '',
        // Otros técnicos habilitados que también pueden firmar la memoria.
        tecnicos_firmantes_rite: [],
        // Técnico competente (CERTIFICADOR): lo que le acredita para SUSCRIBIR un
        // CEE. El carnet RITE habilita para montar la instalación, no para
        // certificarla; con el RD 659/2025 hace falta además la inscripción en el
        // registro autonómico de técnicos competentes.
        titulacion: '',
        colegio_profesional: '',
        numero_colegiado: '',
        registro_tecnico_competente: '',
        // La EMPRESA en la que ejerce, cuando ejerce en una. En un certificador
        // `razon_social` es el nombre de QUIEN FIRMA (así están 6 de los 7), y
        // un mismo campo no puede significar dos cosas: el .cex pide las dos a
        // la vez —«Nombre y Apellidos» + NIF, y «Razón social» + CIF—.
        empresa_razon_social: '',
        empresa_cif: '',
        // Landing white-label de captación de leads (/p/<slug>)
        landing_slug: '',
        landing_activa: false,
        landing_color_primary: '',
        landing_titulo: '',
        landing_subtitulo: '',
        landing_telefono_contacto: '',
        landing_email_contacto: '',
        // Escaparate público de instaladores (instaladores.brokergy.es)
        marketplace_slug: '',
        visible_marketplace: false,
        oculto_web: false,
        descripcion_publica: '',
        especialidades: [],
        google_place_id: '',
        notas: '',
    };
    const [form, setForm] = useState(emptyForm);
    const [loading, setLoading] = useState(false);
    const [saved, setSaved] = useState(false);
    // Cuántos clientes ha tocado el último cambio de «avisos al partner».
    const [avisosAplicados, setAvisosAplicados] = useState(null);
    const [error, setError] = useState(null);
    const [offerAssocData, setOfferAssocData] = useState(null);
    const [togglingAcceso, setTogglingAcceso] = useState(false);
    const [marcas, setMarcas] = useState([]);
    const [allInstaladores, setAllInstaladores] = useState([]);
    const [loadingInst, setLoadingInst] = useState(false);
    const [expedientes, setExpedientes] = useState([]);
    const [loadingExpedientes, setLoadingExpedientes] = useState(false);
    const [linkCopied, setLinkCopied] = useState(false);
    const [showNewPwd, setShowNewPwd] = useState(false);
    const [showConfirmPwd, setShowConfirmPwd] = useState(false);
    const logoInputRef = useRef(null);

    // ─── Landing white-label ───────────────────────────────────────────────────
    const SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/;
    const slugValido = !form.landing_slug || SLUG_RE.test(form.landing_slug);
    const landingBase = typeof window !== 'undefined' ? window.location.origin : 'https://app.brokergy.es';

    // ─── Escaparate público de instaladores ────────────────────────────────────
    const MKT_SLUG_RE = /^[a-z0-9]([a-z0-9-]{1,78}[a-z0-9])$/;
    const mktSlugValido = !form.marketplace_slug || MKT_SLUG_RE.test(form.marketplace_slug);
    // La ficha pública vive en la web (repo brokergy-web, Astro): brokergy.es/encuentra-tu-instalador/{slug}/.
    // El slug es `marketplace_slug` (scripts/red.mjs). instaladores.brokergy.es/escaparate es el escaparate antiguo.
    const marketplaceBase = 'https://brokergy.es/encuentra-tu-instalador';
    const marketplaceUrl = (slug) => `${marketplaceBase}/${slug}/`;
    const [mktLinkCopied, setMktLinkCopied] = useState(false);
    const copyMarketplaceLink = (slug) => {
        try {
            navigator.clipboard?.writeText(marketplaceUrl(slug));
            setMktLinkCopied(true);
            setTimeout(() => setMktLinkCopied(false), 2000);
        } catch { /* clipboard no disponible */ }
    };
    // Refrescar YA las cifras del escaparate (normalmente cada 6h).
    const [mktRefreshing, setMktRefreshing] = useState(false);
    const [mktRefreshed, setMktRefreshed] = useState(false);
    const refreshEscaparate = async () => {
        setMktRefreshing(true); setMktRefreshed(false);
        try {
            await axios.post('/api/prescriptores/marketplace/refresh');
            setMktRefreshed(true); setTimeout(() => setMktRefreshed(false), 3000);
        } catch { /* noop */ } finally { setMktRefreshing(false); }
    };
    const copyLandingLink = (slug) => {
        const url = `${landingBase}/p/${slug}`;
        try {
            navigator.clipboard?.writeText(url);
            setLinkCopied(true);
            setTimeout(() => setLinkCopied(false), 2000);
        } catch { /* clipboard no disponible */ }
    };

    // Cargar marcas disponibles
    useEffect(() => {
        if (!isOpen) return;
        axios.get('/api/aerotermia/marcas')
            .then(r => setMarcas(r.data))
            .catch(err => console.error('Error cargando marcas:', err));
    }, [isOpen]);

    // Cargar todos los instaladores disponibles
    useEffect(() => {
        if (!isOpen || !isAdmin) return;
        setLoadingInst(true);
        axios.get('/api/prescriptores')
            .then(r => {
                setAllInstaladores(r.data.filter(x => x.tipo_empresa === 'INSTALADOR'));
            })
            .catch(err => console.error('Error cargando instaladores:', err))
            .finally(() => setLoadingInst(false));
    }, [isOpen, isAdmin]);

    // Cargar asociaciones actuales para distribuidores
    useEffect(() => {
        if (!isOpen || !p || p.tipo_empresa !== 'DISTRIBUIDOR') return;
        axios.get(`/api/prescriptores/${p.id_empresa}/instaladores`)
            .then(r => {
                upd({ instaladores_asociados: r.data.map(i => i.id_empresa) });
            })
            .catch(err => console.error('Error cargando asociaciones:', err));
    }, [isOpen, p?.id_empresa]);

    // Cargar expedientes en los que ha participado el instalador (trazabilidad)
    useEffect(() => {
        if (!isOpen || !p?.id_empresa || p.tipo_empresa !== 'INSTALADOR') {
            setExpedientes([]);
            return;
        }
        // Expedientes son INTERNOS de Brokergy: la trazabilidad solo es para ADMIN.
        if (!isAdmin) {
            setExpedientes([]);
            return;
        }
        setLoadingExpedientes(true);
        axios.get(`/api/prescriptores/${p.id_empresa}/expedientes`)
            .then(r => setExpedientes(r.data || []))
            .catch(err => { console.error('Error cargando expedientes del instalador:', err); setExpedientes([]); })
            .finally(() => setLoadingExpedientes(false));
    }, [isOpen, p?.id_empresa, p?.tipo_empresa, isAdmin, user?.prescriptor_id]);

    const handleOpenExpediente = (exp) => {
        if (onNavigate) {
            onNavigate('expedientes', { expediente_id: exp.id });
            onClose();
        } else {
            // Fallback: deep link ?exp= (App lo resuelve por id o numero_expediente)
            window.location.assign(`/?exp=${encodeURIComponent(exp.numero_expediente || exp.id)}`);
        }
    };

    // Sincronizar al abrir
    useEffect(() => {
        if (!isOpen) return;
        setError(null);
        setSaved(false);
        setOfferAssocData(null);
        if (!prescProp?.id_empresa) {
            // Nuevo partner: abrir directamente en modo edición con form vacío
            setP(null);
            setEditing(true);
            setForm({
                ...emptyForm,
                tipo_empresa: isAdmin ? 'DISTRIBUIDOR' : 'INSTALADOR'
            });
        } else {
            setEditing(false);
            setP(prescProp);
        }
    }, [isOpen, prescProp?.id_empresa]);

    // Inicializar form al abrir en modo edición o al cambiar prescriptor
    useEffect(() => {
        if (!p) return;
        const cod = getProvCodByNombre(p.provincia || '');
        setForm(prev => {
            // Si es el mismo prescriptor (ej: tras un guardado), conservar los instaladores ya cargados.
            // Si cambia de prescriptor, resetear a [] para que el otro useEffect los cargue.
            const sameId = prev._prescriptorId === p.id_empresa;
            return {
                _prescriptorId:       p.id_empresa,
                razon_social:         p.razon_social || '',
                acronimo:             p.acronimo || '',
                cif:                  p.cif || '',
                email:                p.email || p.usuarios?.email || '',
                tlf:                  p.tlf || p.usuarios?.tlf || '',
                sitio_web:            p.sitio_web || '',
                tipo_empresa:         p.tipo_empresa || 'INSTALADOR',
                marca_referencia:     p.marca_referencia || '',
                marca_secundaria:     p.marca_secundaria || '',
                tiene_carnet_rite:    p.tiene_carnet_rite || false,
                numero_carnet_rite:   p.numero_carnet_rite || '',
                cargo:                p.cargo || '',
                nombre_responsable:   p.nombre_responsable || p.usuarios?.nombre || '',
                apellidos_responsable:p.apellidos_responsable || p.usuarios?.apellidos || '',
                nif_responsable:      p.nif_responsable || '',
                tlf_responsable:      p.tlf_responsable || '',
                email_responsable:    p.email_responsable || '',
                representante_distinto:   p.representante_distinto || false,
                representante_nombre:     p.representante_nombre || '',
                representante_apellidos:  p.representante_apellidos || '',
                representante_dni:        p.representante_dni || '',
                representantes:           Array.isArray(p.representantes) ? p.representantes : [],
                precio_referencia:    p.precio_referencia ?? '',
                comision_activa:      !!p.comision_activa,
                comision_tipo:        p.comision_tipo || 'eur',
                comision_valor:       p.comision_valor ?? '',
                avisos_al_partner:    !!p.avisos_al_partner,
                codigo_identificacion: p.codigo_identificacion ?? '',
                ccaa:                 p.ccaa || '',
                provincia:            p.provincia || '',
                provincia_cod:        cod,
                municipio:            p.municipio || '',
                codigo_postal:        p.codigo_postal || '',
                direccion:            p.direccion || '',
                es_autonomo:          p.es_autonomo || false,
                logo_empresa:         p.logo_empresa || '',
                marcas_aerotermia:    p.marca_referencia ? p.marca_referencia.split(',').map(m => m.trim().toUpperCase()) : [],
                instaladores_asociados: sameId ? prev.instaladores_asociados : [],
                usuario_password:     '',
                usuario_confirm_password: '',
                contacto_alternativo_activo: p.contacto_alternativo_activo || false,
                contactos_notificacion: (() => {
                    const arr = Array.isArray(p.contactos_notificacion) ? p.contactos_notificacion : [];
                    // El `id` (ct_…) se conserva: es a quien apunta el comercial de cada obra.
                    if (arr.length) return arr.map(c => ({ ...(c.id ? { id: c.id } : {}), nombre: c.nombre || '', tlf: c.tlf || '', email: c.email || '', cargo: c.cargo || '', roles: Array.isArray(c.roles) ? c.roles : [] }));
                    // Migración: si solo hay el contacto plano antiguo, sembrar el array con él.
                    if (p.nombre_contacto || p.tlf_contacto || p.email_contacto) {
                        return [{ nombre: p.nombre_contacto || '', tlf: p.tlf_contacto || '', email: p.email_contacto || '', cargo: '', roles: [] }];
                    }
                    return [{ nombre: '', tlf: '', email: '', cargo: '', roles: [] }];
                })(),
                contacto_notificaciones_activas: p.contacto_notificaciones_activas || false,
                tecnico_firmante_distinto:    p.tecnico_firmante_distinto || false,
                tecnico_firmante_nombre:      p.tecnico_firmante_nombre || '',
                tecnico_firmante_apellidos:   p.tecnico_firmante_apellidos || '',
                tecnico_firmante_dni:         p.tecnico_firmante_dni || '',
                tecnico_firmante_carnet_rite: p.tecnico_firmante_carnet_rite || '',
                tecnicos_firmantes_rite:      Array.isArray(p.tecnicos_firmantes_rite) ? p.tecnicos_firmantes_rite.map(t => ({ nombre: t.nombre || '', apellidos: t.apellidos || '', dni: t.dni || '', carnet: t.carnet || '' })) : [],
                titulacion:                   p.titulacion || '',
                colegio_profesional:          p.colegio_profesional || '',
                numero_colegiado:             p.numero_colegiado || '',
                registro_tecnico_competente:  p.registro_tecnico_competente || '',
                empresa_razon_social:         p.empresa_razon_social || '',
                empresa_cif:                  p.empresa_cif || '',
                instalador_rite_id:           p.instalador_rite_id || '',
                landing_slug:                 p.landing_slug || '',
                landing_activa:               p.landing_activa || false,
                landing_color_primary:        p.landing_color_primary || '',
                landing_titulo:               p.landing_titulo || '',
                landing_subtitulo:            p.landing_subtitulo || '',
                landing_telefono_contacto:    p.landing_telefono_contacto || '',
                landing_email_contacto:       p.landing_email_contacto || '',
                marketplace_slug:             p.marketplace_slug || '',
                visible_marketplace:          p.visible_marketplace || false,
                oculto_web:                   p.oculto_web || false,
                descripcion_publica:          p.descripcion_publica || '',
                especialidades:               Array.isArray(p.especialidades) ? p.especialidades : [],
                google_place_id:              p.google_place_id || '',
                notas:                       p.notas || '',
            };
        });
    }, [p]);

    const upd = useCallback((patch) => setForm(f => ({ ...f, ...patch })), []);

    // ─── Gestión de la lista de contactos de notificación ──────────────────────
    const updContacto = (i, patch) => setForm(f => ({
        ...f,
        contactos_notificacion: (f.contactos_notificacion || []).map((c, idx) => idx === i ? { ...c, ...patch } : c),
    }));
    const addContacto = () => setForm(f => ({
        ...f,
        contactos_notificacion: [...(f.contactos_notificacion || []), { nombre: '', tlf: '', email: '', cargo: '', roles: [] }],
    }));
    const removeContacto = (i) => setForm(f => {
        const next = (f.contactos_notificacion || []).filter((_, idx) => idx !== i);
        return { ...f, contactos_notificacion: next.length ? next : [{ nombre: '', tlf: '', email: '', cargo: '', roles: [] }] };
    });

    // ─── Reparto de avisos (comercial / técnico) ──────────────────────────────
    // El resumen es DERIVADO de los roles marcados en cada persona: es la única
    // pregunta que contesta el bloque ("¿a quién le llega la Memoria RITE?") y
    // por eso se ve también con la sección plegada.
    const contactosUtiles = (form.contactos_notificacion || []).filter(c => (c.tlf || '').trim() || (c.email || '').trim());
    // El resumen se calcula con lo que se VA A GUARDAR, no con lo que hay en la
    // BD: al guardar, el interruptor de siempre se deriva de que haya personas
    // dadas de alta (ver el payload). Si el resumen usara el valor antiguo, en las
    // 3 fichas que tienen un contacto con el desvío apagado la pantalla diría
    // "nadie marcado" y el guardado haría justo lo contrario.
    const formParaReparto = { ...form, contacto_notificaciones_activas: contactosUtiles.length > 0 };
    const resumenAvisos = (() => {
        if (!contactosUtiles.length) {
            return form.es_autonomo ? 'Todo al profesional' : 'Todo al teléfono general de la empresa';
        }
        return calcularReparto(form.contactos_notificacion, formParaReparto)
            .map(({ rol, personas, general }) => `${rol.label}: ${general ? '⚠️ nadie' : personas.map(c => (c.nombre || '').trim() || 'sin nombre').join(', ')}`)
            .join(' · ');
    })();
    // Solo hay algo que repartir cuando hay DOS o más personas: con una sola, o
    // recibe ella todo o recibe la empresa, y en ninguno de los dos casos se
    // pierde nada. Pedir una decisión que no cambia nada es lo que hace que se
    // ignoren los avisos que sí importan.
    const avisosSinRepartir = contactosUtiles.length > 1
        && !contactosUtiles.some(c => (Array.isArray(c.roles) ? c.roles.length : 0));

    // El representante legal casi siempre es también el técnico que firma, y en 50
    // de las 70 fichas no hay ni un contacto: teclear otra vez lo que está tres
    // campos más arriba es justo la razón de que nadie rellene esto.
    const puedeCopiarResponsable = !!(form.nombre_responsable || '').trim()
        && !(form.contactos_notificacion || []).some(c => (c.nombre || '').trim().toUpperCase() === (form.nombre_responsable || '').trim().toUpperCase());
    const copiarResponsableAContacto = () => setForm(f => {
        const nuevo = {
            nombre: [f.nombre_responsable, f.apellidos_responsable].filter(Boolean).join(' ').trim(),
            // Su teléfono PROPIO si lo tiene. Nunca el de la empresa: es justo la
            // confusión que produjo el fallo (el nombre de uno sobre el número de otro).
            tlf: (f.tlf_responsable || '').trim(),
            email: (f.email_responsable || '').trim(),
            cargo: (f.cargo || '').trim(),
            roles: [],
        };
        const lista = (f.contactos_notificacion || []).filter(c => c.nombre || c.tlf || c.email);
        return { ...f, contactos_notificacion: [...lista, nuevo] };
    });

    // ─── Logo upload ─────────────────────────────────────────────────────────
    // El logo se guarda como data URL en BD y viaja dentro del HTML que se manda a
    // /api/pdf/generate (propuesta, co-branding). Se reescala antes de guardar para no
    // arrastrar un PNG de varios MB en cada generación de PDF.
    const LOGO_MAX_H = 200;
    const handleLogoChange = (e) => {
        const file = e.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onloadend = () => {
            const original = reader.result;
            const img = new Image();
            // Si algo falla al reescalar (SVG sin dimensiones, formato raro), guardamos el original.
            img.onerror = () => upd({ logo_empresa: original });
            img.onload = () => {
                try {
                    const ratio = Math.min(1, LOGO_MAX_H / (img.naturalHeight || LOGO_MAX_H));
                    if (ratio === 1 && original.length < 200000) return upd({ logo_empresa: original });
                    const canvas = document.createElement('canvas');
                    canvas.width = Math.round((img.naturalWidth || LOGO_MAX_H) * ratio);
                    canvas.height = Math.round((img.naturalHeight || LOGO_MAX_H) * ratio);
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                    // PNG para conservar la transparencia de los logotipos.
                    upd({ logo_empresa: canvas.toDataURL('image/png') });
                } catch {
                    upd({ logo_empresa: original });
                }
            };
            img.src = original;
        };
        reader.readAsDataURL(file);
    };

    // ─── Guardar edición ──────────────────────────────────────────────────────
    const handleSave = async () => {
        setError(null);
        // Validar contraseña si se ha introducido
        if (form.usuario_password) {
            if (form.usuario_password.length < 6) {
                setError('La contraseña debe tener al menos 6 caracteres.');
                setLoading(false);
                return;
            }
            if (form.usuario_password !== form.usuario_confirm_password) {
                setError('Las contraseñas no coinciden.');
                setLoading(false);
                return;
            }
        }

        // Validación de campos obligatorios
        if (!form.cif?.trim()) {
            setError('El CIF/NIF es obligatorio.');
            setLoading(false);
            return;
        }
        if (form.es_autonomo) {
            if (!form.nombre_responsable?.trim()) {
                setError('El nombre del profesional es obligatorio.');
                setLoading(false);
                return;
            }
        } else {
            if (!form.razon_social?.trim()) {
                setError('La razón social es obligatoria.');
                setLoading(false);
                return;
            }
            // Con el toggle activo y los campos vacíos, el CIFO se quedaría sin
            // firmante: no puede caer a la persona de contacto (la ficha acaba de
            // declarar que NO es ella) y saldría a nombre de la razón social.
            if (form.representante_distinto
                && !(form.representante_nombre?.trim() && form.representante_apellidos?.trim() && form.representante_dni?.trim())) {
                setError('Has marcado que el representante legal es distinto: indica su nombre, apellidos y DNI (firma el CIFO).');
                setLoading(false);
                return;
            }
        }
        setLoading(true);
        try {
            // Para autónomos: razon_social = "Nombre Apellidos" si no hay razón social explícita
            const razonSocial = form.es_autonomo
                ? (form.razon_social.trim() || [form.nombre_responsable, form.apellidos_responsable].filter(Boolean).join(' ') || null)
                : (form.razon_social.trim() || null);

            const basePayload = {
                razon_social:          razonSocial,
                acronimo:              form.acronimo.trim() || null,
                cif:                   form.cif.trim().toUpperCase() || null,
                email:                 form.email.trim().toLowerCase() || null,
                tlf:                   form.tlf.trim() || null,
                sitio_web:             form.sitio_web.trim() || null,
                tipo_empresa:          form.tipo_empresa,
                marca_referencia:      form.marcas_aerotermia?.length > 0 ? form.marcas_aerotermia.join(',') : null,
                marca_secundaria:      null,
                tiene_carnet_rite:     form.tiene_carnet_rite,
                numero_carnet_rite:    form.numero_carnet_rite.trim() || null,
                // Solo tiene sentido si NO está habilitado: si lo está, firma él.
                instalador_rite_id:    form.tiene_carnet_rite ? null : (form.instalador_rite_id || null),
                cargo:                 form.cargo.trim() || null,
                nombre_responsable:    form.nombre_responsable.trim() || null,
                apellidos_responsable: form.apellidos_responsable.trim() || null,
                nif_responsable:       form.nif_responsable.trim().toUpperCase() || null,
                tlf_responsable:       form.tlf_responsable.trim() || null,
                email_responsable:     form.email_responsable.trim().toLowerCase() || null,
                representante_distinto:   form.es_autonomo ? false : !!form.representante_distinto,
                representante_nombre:     form.representante_distinto ? (form.representante_nombre.trim() || null) : null,
                representante_apellidos:  form.representante_distinto ? (form.representante_apellidos.trim() || null) : null,
                representante_dni:        form.representante_distinto ? (form.representante_dni.trim().toUpperCase() || null) : null,
                // Apoderados adicionales: solo en un SUJETO OBLIGADO, que es quien
                // firma varios documentos del lote y puede tener más de uno.
                representantes:           form.tipo_empresa === 'SUJETO_OBLIGADO'
                    ? (form.representantes || [])
                        .map(r => ({ nombre: (r.nombre || '').trim(), apellidos: (r.apellidos || '').trim(), nif: (r.nif || '').trim().toUpperCase(), cargo: (r.cargo || '').trim() }))
                        .filter(r => r.nombre || r.apellidos || r.nif)
                    : [],
                precio_referencia:     (form.precio_referencia === '' || form.precio_referencia == null) ? null : Number(form.precio_referencia),
                codigo_identificacion: form.codigo_identificacion?.trim() || null,
                ccaa:                  form.ccaa || null,
                provincia:             form.provincia || null,
                municipio:             form.municipio || null,
                codigo_postal:         form.codigo_postal.trim() || null,
                direccion:             form.direccion.trim() || null,
                es_autonomo:           form.es_autonomo,
                logo_empresa:          form.logo_empresa || null,
                instaladores_asociados: form.tipo_empresa === 'DISTRIBUIDOR' ? form.instaladores_asociados : [],
                // Los dos interruptores de antes (`contacto_alternativo_activo` y
                // `contacto_notificaciones_activas`) ya no se preguntan: se DERIVAN
                // de si hay personas dadas de alta. Eran la pregunta que había que
                // contestar dos veces para que un aviso llegara a alguien, y quien
                // decide ahora es el ROL marcado en cada persona.
                contacto_alternativo_activo: contactosUtiles.length > 0,
                contactos_notificacion: (form.contactos_notificacion || [])
                    .map(c => ({
                        // Sin el `id`, el servidor le daría uno nuevo y las obras que la
                        // tienen como comercial dejarían de encontrarla.
                        ...(c.id ? { id: c.id } : {}),
                        nombre: (c.nombre || '').trim(), tlf: (c.tlf || '').trim(),
                        email: (c.email || '').trim().toLowerCase(), cargo: (c.cargo || '').trim(),
                        roles: (Array.isArray(c.roles) ? c.roles : []).filter(r => ROLES_UI.some(x => x.id === r)),
                    }))
                    .filter(c => c.nombre || c.tlf || c.email),
                contacto_notificaciones_activas: contactosUtiles.length > 0,
                tecnico_firmante_distinto:    form.tecnico_firmante_distinto,
                tecnico_firmante_nombre:      form.tecnico_firmante_nombre.trim() || null,
                tecnico_firmante_apellidos:   form.tecnico_firmante_apellidos.trim() || null,
                tecnico_firmante_dni:         form.tecnico_firmante_dni.trim().toUpperCase() || null,
                tecnico_firmante_carnet_rite: form.tecnico_firmante_carnet_rite.trim() || null,
                // El backend la sanea (mayúsculas, sin filas vacías).
                tecnicos_firmantes_rite:      form.tecnico_firmante_distinto ? (form.tecnicos_firmantes_rite || []) : [],
                // Técnico competente. Se envía SIEMPRE, no solo si es CERTIFICADOR:
                // el form los trae hidratados de la ficha, así que reclasificar un
                // partner no puede llevarse por delante su titulación.
                titulacion:                  form.titulacion.trim() || null,
                colegio_profesional:         form.colegio_profesional.trim() || null,
                numero_colegiado:            form.numero_colegiado.trim() || null,
                registro_tecnico_competente: form.registro_tecnico_competente.trim() || null,
                empresa_razon_social:        form.empresa_razon_social.trim() || null,
                empresa_cif:                 form.empresa_cif.trim().toUpperCase() || null,

                // Landing white-label — branding editable por el propio partner.
                landing_color_primary:        form.landing_color_primary.trim() || null,
                landing_titulo:               form.landing_titulo.trim() || null,
                landing_subtitulo:            form.landing_subtitulo.trim() || null,
                landing_telefono_contacto:    form.landing_telefono_contacto.trim() || null,
                landing_email_contacto:       form.landing_email_contacto.trim().toLowerCase() || null,
                // Notas internas: el backend solo las acepta de ADMIN/TRABAJADOR.
                ...(isStaff ? { notas: form.notas.trim() || null } : {}),
                // A quién le escribimos lo decide el equipo, no el partner. Solo se
                // manda si se ha CAMBIADO: la ficha se abre desde sitios que no traen
                // el campo, y un `false` por omisión le quitaría el desvío a todos
                // sus clientes al guardar cualquier otra cosa.
                ...(isStaff && !!form.avisos_al_partner !== !!p?.avisos_al_partner
                    ? { avisos_al_partner: !!form.avisos_al_partner } : {}),
                // slug + activación SOLO las envía el admin (backend también lo refuerza).
                ...(isAdmin ? {
                    landing_slug:   form.landing_slug.trim().toLowerCase() || null,
                    landing_activa: !!form.landing_activa,
                } : {}),

                // Comisión por defecto del partner: SOLO admin (es dinero).
                ...(isAdmin ? {
                    comision_activa: !!form.comision_activa,
                    comision_tipo:   form.comision_tipo || 'eur',
                    comision_valor:  (form.comision_valor === '' || form.comision_valor == null) ? 0 : Number(form.comision_valor),
                } : {}),

                // Escaparate de instaladores: publicación/consentimiento SOLO admin.
                ...(isAdmin ? {
                    marketplace_slug:     form.marketplace_slug.trim().toLowerCase() || null,
                    visible_marketplace:  !!form.visible_marketplace,
                    oculto_web:           !!form.oculto_web,
                    descripcion_publica:  form.descripcion_publica.trim() || null,
                    especialidades:       form.especialidades || [],
                    google_place_id:      form.google_place_id.trim() || null,
                } : {}),

                // Campos para el backend (creación/actualización de usuario vinculado)
                usuario_nombre:    form.nombre_responsable.trim() || null,
                usuario_apellidos: form.apellidos_responsable.trim() || null,
                usuario_email:     form.email.trim().toLowerCase() || null,
                usuario_tlf:       form.tlf.trim() || null,
                usuario_nif:       form.cif.trim().toUpperCase() || null,
            };

            if (isCreating) {
                const res = await axios.post('/api/prescriptores/avanzado', basePayload);
                if (onCreated) onCreated(res.data.prescriptor || res.data);
                onClose();
            } else {
                const patchPayload = {
                    ...basePayload,
                    ...(form.usuario_password ? { usuario_password: form.usuario_password } : {}),
                };
                const res = await axios.patch(`/api/prescriptores/${p.id_empresa}`, patchPayload);
                setAvisosAplicados(res.data?.avisos_al_partner_clientes != null
                    ? { activo: !!res.data.avisos_al_partner, n: res.data.avisos_al_partner_clientes }
                    : null);
                const updated = { ...p, ...res.data,
                    nombre_responsable: form.nombre_responsable,
                    apellidos_responsable: form.apellidos_responsable,
                };
                setP(updated);
                setEditing(false);
                setSaved(true);
                setTimeout(() => setSaved(false), 3000);
                if (onUpdated) onUpdated(updated);
            }
        } catch (err) {
            if (err.response?.status === 409 && err.response?.data?.code === 'OFFER_ASSOCIATION') {
                setOfferAssocData(err.response.data.existing);
            } else {
                setError(err.response?.data?.error || 'Error al guardar cambios');
            }
        } finally {
            setLoading(false);
        }
    };

    // ─── Confirmar asociación manual ──────────────────────────────────────────
    const handleConfirmAssociation = async () => {
        if (!offerAssocData) return;
        setLoading(true);
        setError(null);
        try {
            const res = await axios.post('/api/prescriptores/asociar-mi-red', { 
                instalador_id: offerAssocData.id_empresa 
            });
            if (onCreated) onCreated(res.data.prescriptor || res.data);
            onClose();
        } catch (err) {
            setError(err.response?.data?.error || 'Error al vincular instalador');
            setOfferAssocData(null);
        } finally {
            setLoading(false);
        }
    };

    // ─── Toggle acceso ────────────────────────────────────────────────────────
    const accesoActivo = p?.usuarios?.activo === true;

    const handleToggleAcceso = async (nuevoEstado) => {
        const email = p?.email || p?.usuarios?.email;
        if (nuevoEstado && !email) {
            setError('Este partner no tiene email. Añade un email y guarda antes de activar el acceso.');
            return;
        }
        setTogglingAcceso(true);
        setError(null);
        try {
            await axios.patch(`/api/prescriptores/${p.id_empresa}/acceso`, { activar: nuevoEstado });
            // Refrescar datos del prescriptor desde el servidor
            const refreshed = await axios.get('/api/prescriptores');
            const updated = refreshed.data.find(x => x.id_empresa === p.id_empresa);
            if (updated) { setP(updated); if (onUpdated) onUpdated(updated); }
            if (nuevoEstado) {
                setSaved(true);
                setTimeout(() => setSaved(false), 4000);
            }
        } catch (err) {
            setError(err.response?.data?.error || 'Error al gestionar el acceso');
        } finally {
            setTogglingAcceso(false);
        }
    };

    if (!isOpen) return null;
    if (!isCreating && !p) return null;

    //: Cómo se le llama en la cabecera: a un certificador, por su NOMBRE — es
    //: quien firma, y es como se le busca en la lista (fuente única).
    const displayName = isCreating ? 'NUEVO PARTNER' : (nombrePartner(p).titulo || '?');
    const contactName = isCreating ? null : ([p.nombre_responsable || p.usuarios?.nombre, p.apellidos_responsable || p.usuarios?.apellidos]
        .filter(Boolean).join(' ') || null);

    // Sujeto Obligado / Verificador = entidades CAE: sin marcas ni RITE; el responsable
    // de la sección principal es el REPRESENTANTE LEGAL (no una persona de contacto).
    const isEntidadCae = form.tipo_empresa === 'SUJETO_OBLIGADO' || form.tipo_empresa === 'VERIFICADOR';
    // Las marcas de aerotermia solo aplican a distribuidores/instaladores.
    const tieneMarcas = form.tipo_empresa === 'DISTRIBUIDOR' || form.tipo_empresa === 'INSTALADOR';
    // Un CERTIFICADOR no se acredita con el carnet RITE (eso habilita para MONTAR
    // la instalación, no para certificarla): se acredita con su titulación y su
    // inscripción en el registro de técnicos competentes. Se le cambia un bloque
    // por el otro. Si alguno tuviera ya el RITE marcado NO se le esconde: ninguno
    // lo tiene hoy, pero un dato guardado no se oculta nunca.
    const esCertificador = form.tipo_empresa === 'CERTIFICADOR';
    const muestraRite = !isEntidadCae && (!esCertificador || form.tiene_carnet_rite);

    // Mínimos para poder guardar. Se calcula aquí porque el botón de guardar vive
    // en la cabecera (fija) y no al final del formulario.
    const camposMinimosOk = form.es_autonomo
        ? !!(form.nombre_responsable?.trim() && form.cif?.trim())
        : !!(form.razon_social?.trim() && form.cif?.trim());
    const puedeGuardar = !loading && slugValido && camposMinimosOk;

    return (
        <div className="fixed inset-0 z-[300] flex items-start justify-center p-4 bg-black/75 backdrop-blur-md animate-fade-in overflow-y-auto">
            {/* El ancho lo manda el MODO, no la pantalla. EDITANDO el formulario es
                de 2 columnas y con 42rem los campos quedaban estrechos, así que en
                lg se ensancha a 64rem. LEYENDO son pares etiqueta/valor cortos: a
                64rem cada dato flotaba en media pantalla vacía y la ficha parecía
                un formulario sin terminar. 48rem es lo que necesita para respirar. */}
            <div className={`bg-bkg-deep border border-white/[0.08] rounded-2xl w-full max-w-2xl my-8 shadow-2xl ${editing || isCreating ? 'lg:max-w-5xl' : 'lg:max-w-3xl'}`}>

                {/* Header PEGAJOSO: guardar/cancelar y cerrar van arriba a la derecha y
                    siguen a la vista al bajar por el formulario (es largo). Por eso el
                    formulario ya no lleva barra de botones al final. */}
                <div className="sticky top-0 z-20 p-6 border-b border-white/[0.06] bg-bkg-deep rounded-t-2xl">
                  <div className="flex items-start gap-3">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                        {/* Logo — clickeable en modo edición */}
                        <div
                            onClick={editing ? () => logoInputRef.current?.click() : undefined}
                            title={editing ? 'Cambiar logotipo' : undefined}
                            className={`w-14 h-14 rounded-full border overflow-hidden shrink-0 relative group ${editing ? 'cursor-pointer border-brand/40' : 'border-white/10'}`}
                        >
                            {(editing ? form.logo_empresa : null) || (!isCreating && p?.logo_empresa) ? (
                                <img src={editing ? (form.logo_empresa || p?.logo_empresa) : p?.logo_empresa}
                                    alt="logo" className="w-full h-full object-contain p-1 bg-white/5" />
                            ) : (
                                <div className="w-full h-full bg-gradient-to-br from-brand/25 to-brand-700/10 flex items-center justify-center">
                                    {isCreating ? (
                                        <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" />
                                        </svg>
                                    ) : (
                                        <span className="text-brand font-black text-base">{iniciales(displayName)}</span>
                                    )}
                                </div>
                            )}
                            {editing && (
                                <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex flex-col items-center justify-center gap-1">
                                    <svg className="w-4 h-4 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                                    </svg>
                                    <span className="text-[8px] text-white font-black uppercase tracking-wider">Logo</span>
                                </div>
                            )}
                        </div>
                        {/* Input oculto para subir logo */}
                        <input
                            ref={logoInputRef}
                            type="file"
                            accept="image/png,image/jpeg,image/svg+xml,image/webp"
                            onChange={handleLogoChange}
                            className="hidden"
                        />
                        <div className="min-w-0">
                            <div className="flex items-center gap-2 flex-wrap">
                                <h2 className="text-lg font-black text-white uppercase tracking-wide leading-tight truncate">{displayName}</h2>
                                {!isCreating && (
                                    <span className={`text-[9px] font-black uppercase tracking-widest px-1.5 py-0.5 rounded border ${TIPO_BADGE[p.tipo_empresa] || TIPO_BADGE.OTRO}`}>
                                        {p.tipo_empresa}
                                    </span>
                                )}
                            </div>
                            {!isCreating && p.cif && <p className="text-[11px] text-white/35 font-semibold mt-0.5 tracking-wide">{p.cif}</p>}
                            {isCreating && <p className="text-xs text-white/30 mt-0.5">Sin acceso al portal hasta activar el toggle</p>}
                        </div>
                    </div>

                    {/* Acciones principales: guardar / cancelar / cerrar */}
                    <div className="flex items-center gap-2 shrink-0">
                        {editing && (
                            <>
                                {/* Al CREAR no se ofrece: cerraría igual que la ✕ (misma acción,
                                    dos botones). Al EDITAR sí, porque no es lo mismo: vuelve a
                                    la vista de lectura sin cerrar la ficha. */}
                                {!isCreating && (
                                    <button type="button"
                                        onClick={() => {
                                            // Descartar de verdad: reconstruye el formulario desde `p`
                                            // (el efecto de [p] lo repuebla). Antes solo salía del modo
                                            // edición y los cambios seguían ahí al volver a "Editar".
                                            setP(prev => (prev ? { ...prev } : prev));
                                            setEditing(false);
                                            setError(null);
                                        }}
                                        title="Descartar los cambios y volver a la ficha"
                                        className="px-3 py-2 rounded-xl text-white/50 hover:text-white text-xs font-black uppercase tracking-widest transition-colors">
                                        Descartar
                                    </button>
                                )}
                                <button type="button" onClick={handleSave} disabled={!puedeGuardar}
                                    title={puedeGuardar ? undefined : 'Faltan campos obligatorios'}
                                    className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-gradient-to-r from-brand to-brand-700 text-bkg-deep font-black text-xs uppercase tracking-widest shadow-lg shadow-brand/25 hover:shadow-brand/40 transition-all disabled:opacity-40 disabled:shadow-none">
                                    {loading ? 'Guardando…' : (
                                        <>
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                            </svg>
                                            {isCreating ? 'Crear' : 'Guardar'}
                                        </>
                                    )}
                                </button>
                            </>
                        )}
                        <button
                            onClick={onClose}
                            title="Cerrar"
                            className="p-2 text-white/30 hover:text-white transition-colors rounded-lg hover:bg-white/5"
                        >
                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                  </div>

                    {/* `empty:hidden`: sin acciones (p. ej. un partner mirando una
                        ficha que no puede editar) esta fila mide 0 px, pero su
                        `mt-4` dejaba una franja muerta bajo el nombre. */}
                    <div className="flex items-center gap-2 flex-wrap mt-4 empty:hidden empty:mt-0">
                        {saved && (
                            <span className="text-xs text-emerald-400 font-black uppercase tracking-widest animate-fade-in">
                                ✓ Guardado
                            </span>
                        )}

                        {/* Toggle acceso — en el header, solo ADMIN y solo para partners
                            existentes. Verde/gris (encendido-apagado) en lugar de naranja:
                            el texto naranja sobre el raíl naranja se comía la primera letra
                            en tema claro. El candado dentro del pulsador dice qué hace. */}
                        {isAdmin && !isCreating && (
                            <button
                                type="button"
                                onClick={() => handleToggleAcceso(!accesoActivo)}
                                disabled={togglingAcceso}
                                aria-pressed={accesoActivo}
                                title={accesoActivo
                                    ? 'Revocar el acceso: no podrá entrar en la app'
                                    : 'Dar acceso: podrá entrar en la app con su email'}
                                className={`group inline-flex items-center gap-2.5 pl-1.5 pr-4 py-1.5 rounded-full border transition-all disabled:opacity-50 ${
                                    accesoActivo
                                        ? 'bg-emerald-500/10 border-emerald-500/40 hover:bg-emerald-500/[0.18] hover:border-emerald-500/60'
                                        : 'bg-white/[0.03] border-white/15 hover:border-white/30'
                                }`}
                            >
                                <span className={`relative inline-flex items-center shrink-0 w-11 h-6 rounded-full transition-colors duration-300 ${accesoActivo ? 'bg-emerald-500' : 'bg-white/20'}`}>
                                    <span className={`inline-flex items-center justify-center w-5 h-5 rounded-full bg-white shadow-md transition-transform duration-300 ${accesoActivo ? 'translate-x-[22px]' : 'translate-x-[2px]'}`}>
                                        {togglingAcceso ? (
                                            <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
                                        ) : (
                                            <svg className={`w-3 h-3 ${accesoActivo ? 'text-emerald-600' : 'text-black/35'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                {accesoActivo
                                                    ? <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 11V7a4 4 0 118 0M5 11h14v10H5z" />
                                                    : <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M8 11V7a4 4 0 018 0v4M5 11h14v10H5z" />}
                                            </svg>
                                        )}
                                    </span>
                                </span>
                                <span className="text-left leading-none">
                                    <span className={`block text-[10px] font-black uppercase tracking-widest whitespace-nowrap ${accesoActivo ? 'text-emerald-500' : 'text-white/40'}`}>
                                        {togglingAcceso ? 'Guardando…' : (accesoActivo ? 'Acceso a la app' : 'Sin acceso a la app')}
                                    </span>
                                    {!togglingAcceso && (
                                        <span className="block text-[9px] font-bold uppercase tracking-wider text-white/30 mt-0.5">
                                            {accesoActivo ? 'Pulsa para revocar' : 'Pulsa para activar'}
                                        </span>
                                    )}
                                </span>
                            </button>
                        )}

                        {/* Seguimiento de los CEE que tiene asignados este certificador. */}
                        {!isCreating && !editing && p?.tipo_empresa === 'CERTIFICADOR' && (
                            <button onClick={() => setShowResumenCert(true)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-black uppercase tracking-widest hover:bg-emerald-500/20 transition-all">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 17v-6h13M9 7h13M4 7h.01M4 12h.01M4 17h.01" />
                                </svg>
                                Ver resumen
                            </button>
                        )}

                        {!isCreating && !editing && canEditProfile && (
                            <button onClick={() => setEditing(true)}
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand/10 border border-brand/20 text-brand text-xs font-black uppercase tracking-widest hover:bg-brand/20 transition-all">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15.232 5.232l3.536 3.536m-2.036-5.036a2.5 2.5 0 113.536 3.536L6.5 21.036H3v-3.572L16.732 3.732z" />
                                </svg>
                                Editar
                            </button>
                        )}
                        {!isCreating && !editing && onSignOut && (
                            <button onClick={() => { onClose?.(); onSignOut(); }}
                                title="Cerrar sesión"
                                className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500/10 border border-red-500/20 text-red-400 text-xs font-black uppercase tracking-widest hover:bg-red-500/20 transition-all">
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" />
                                </svg>
                                Cerrar sesión
                            </button>
                        )}
                    </div>
                </div>

                <div className="p-6 space-y-6">
                    {error && (
                        <div className="p-3 bg-red-500/10 border border-red-500/30 rounded-xl text-red-400 text-sm">{error}</div>
                    )}

                    {/* ── VISTA ── */}
                    {!editing && p && (
                        <div className="space-y-4">
                            <Section title="Datos de la Empresa" iconPath="M21 13.255A23.931 23.931 0 0112 15c-3.183 0-6.22-.62-9-1.745M16 6V4a2 2 0 00-2-2h-4a2 2 0 00-2 2v2m4 6h.01M5 20h14a2 2 0 002-2V8a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z">
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                    {/* En un certificador, `razon_social` es el nombre de
                                        quien firma y el `cif` su NIF (si es autónomo): se
                                        rotulan por lo que son, o se lee como si la ficha
                                        fuera de una sociedad que no existe. */}
                                    <FV label={esCertificador && !p.empresa_razon_social ? 'Nombre' : 'Razón Social'} value={p.razon_social} />
                                    <FV label="Acrónimo" value={p.acronimo} />
                                    <FV label="CIF / NIF" value={p.cif} mono />
                                    <FV label="Tipo" value={p.tipo_empresa} />
                                    <FV label="Email" value={p.email || p.usuarios?.email} lower />
                                    <FV label="Teléfono" value={p.tlf || p.usuarios?.tlf} />
                                    {p.sitio_web && (
                                        <div className="min-w-0">
                                            <p className="text-[9.5px] uppercase tracking-[0.16em] font-bold text-white/35 mb-1">Página Web</p>
                                            <a href={/^https?:\/\//i.test(p.sitio_web) ? p.sitio_web : `https://${p.sitio_web}`}
                                                target="_blank" rel="noopener noreferrer"
                                                className="text-[13.5px] leading-snug font-semibold text-cyan-400 hover:text-cyan-300 lowercase break-all underline decoration-cyan-400/30 hover:decoration-cyan-300 transition-colors">
                                                {p.sitio_web}
                                            </a>
                                        </div>
                                    )}
                                    {isAdmin && (
                                        <>
                                            <FV label="Marca Principal" value={p.marca_referencia} />
                                            <FV label="Marca Secundaria" value={p.marca_secundaria} />
                                        </>
                                    )}
                                    {isStaff && (p.avisos_al_partner || avisosAplicados) && (
                                        <div className="col-span-1 sm:col-span-2 p-3 rounded-xl bg-sky-500/[0.04] border border-sky-500/20">
                                            <p className="text-[9.5px] uppercase tracking-[0.16em] font-bold text-sky-400/80">
                                                {p.avisos_al_partner ? 'Los avisos de sus clientes le llegan al partner' : 'Avisos de sus clientes: a cada cliente'}
                                            </p>
                                            {avisosAplicados && (
                                                <p className="text-[11px] text-emerald-400 mt-1">
                                                    {avisosAplicados.activo
                                                        ? `Activado en ${avisosAplicados.n} ${avisosAplicados.n === 1 ? 'cliente' : 'clientes'}; los nuevos entran ya con él.`
                                                        : `Retirado de ${avisosAplicados.n} ${avisosAplicados.n === 1 ? 'cliente' : 'clientes'}.`}
                                                </p>
                                            )}
                                        </div>
                                    )}

                                    {p.tipo_empresa === 'DISTRIBUIDOR' && form.instaladores_asociados?.length > 0 && (
                                        <div className="col-span-1 sm:col-span-2">
                                            <p className="text-[9.5px] uppercase tracking-[0.16em] font-bold text-white/35 mb-1.5">Instaladores Asociados</p>
                                            <div className="flex flex-wrap gap-2">
                                                {form.instaladores_asociados.map(id => {
                                                    const inst = allInstaladores.find(x => x.id_empresa === id);
                                                    return (
                                                        <div key={id} className="flex items-center gap-2 bg-blue-500/5 border border-blue-500/10 rounded-lg px-2 py-1">
                                                            {inst?.logo_empresa && <img src={inst.logo_empresa} alt="" className="w-4 h-4 rounded object-contain bg-white/5" />}
                                                            <span className="text-[10px] font-bold text-blue-400/80 uppercase tracking-tight">
                                                                {inst?.acronimo || inst?.razon_social || '...'}
                                                            </span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </Section>

                            {contactName && (
                                <Section title={isEntidadCae ? 'Representante Legal' : 'Persona de Contacto'} iconPath="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                        <FV label="Nombre" value={contactName} />
                                        {(p.tipo_empresa === 'INSTALADOR' || (!isEntidadCae && p.nif_responsable)) && <FV label="NIF / DNI" value={p.nif_responsable} mono />}
                                        <FV label="Cargo" value={p.cargo} />
                                        {/* Su propio teléfono/email — es a quien se avisa por defecto
                                            (ver "Contacto para Notificaciones" más abajo). */}
                                        {!isEntidadCae && p.tlf_responsable && <FV label="Teléfono" value={p.tlf_responsable} mono />}
                                        {!isEntidadCae && p.email_responsable && <FV label="Email" value={p.email_responsable} lower />}
                                        {p.tiene_carnet_rite && <FV label="N.º Empresa RITE" value={p.numero_carnet_rite} mono />}
                                    </div>
                                    {/* Otros apoderados: se ven sin desplegar nada porque son
                                        los que se pueden elegir al mandar un lote a firmar. */}
                                    {isEntidadCae && Array.isArray(p.representantes) && p.representantes.length > 0 && (
                                        <div className="mt-4 pt-4 border-t border-white/5">
                                            <p className="text-[9px] uppercase tracking-[0.2em] font-black text-white/30 mb-2">Otros apoderados que pueden firmar</p>
                                            <div className="space-y-1.5">
                                                {p.representantes.map((r, i) => (
                                                    <div key={i} className="flex items-baseline gap-2 text-[12px]">
                                                        <span className="text-white/80 font-bold">{[r.nombre, r.apellidos].filter(Boolean).join(' ')}</span>
                                                        <span className="text-white/35 font-mono text-[11px]">{r.nif}</span>
                                                        {r.cargo && <span className="text-white/30 text-[10px] uppercase tracking-wider">· {r.cargo}</span>}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )}
                                </Section>
                            )}

                            {/* Representante legal (Vista) — SOLO si es una persona distinta
                                de la de contacto. Es quien firma el CIFO; sin este bloque no
                                habría forma de ver, desde la ficha, a nombre de quién sale. */}
                            {!isEntidadCae && p.representante_distinto && (p.representante_nombre || p.representante_apellidos) && (
                                <Section title="Representante Legal" iconPath="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                        <FV label="Nombre" value={[p.representante_nombre, p.representante_apellidos].filter(Boolean).join(' ') || null} />
                                        <FV label="DNI" value={p.representante_dni} mono />
                                    </div>
                                    <p className="text-[10px] text-white/25 mt-2">Es una persona distinta de la de contacto — firma el CIFO en su lugar.</p>
                                </Section>
                            )}

                            {/* Instalador habilitado que firma por él (Vista) */}
                            {p.tipo_empresa === 'INSTALADOR' && !p.tiene_carnet_rite && (() => {
                                const firmante = allInstaladores.find(x => x.id_empresa === p.instalador_rite_id);
                                return (
                                    <Section title="Instalador Habilitado que Firma" iconPath="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z">
                                        <p className="text-[11px] text-white/25 mb-3">
                                            No habilitado en Industria. La Memoria RITE, el Certificado y el CIFO salen a nombre de:
                                        </p>
                                        {firmante ? (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                                <FV label="Empresa" value={firmante.razon_social || firmante.acronimo} />
                                                <FV label="CIF" value={firmante.cif} mono />
                                                <FV label="N.º Empresa RITE" value={firmante.numero_carnet_rite} mono />
                                            </div>
                                        ) : (
                                            <p className="text-[11px] text-amber-400/70">
                                                ⚠️ Sin firmante asignado — no se pueden generar la Memoria RITE ni el certificado.
                                            </p>
                                        )}
                                    </Section>
                                );
                            })()}

                            {/* Técnico Firmante de Memorias (Vista). Solo tiene sentido si la
                                empresa está habilitada: si no lo está, quien firma es la
                                empresa delegada (bloque de arriba), no su técnico. */}
                            {p.tecnico_firmante_distinto && p.tiene_carnet_rite && (
                                <Section title="Técnico Firmante de Memorias" iconPath="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                        <FV label="Nombre" value={[p.tecnico_firmante_nombre, p.tecnico_firmante_apellidos].filter(Boolean).join(' ') || null} />
                                        <FV label="DNI" value={p.tecnico_firmante_dni} mono />
                                        <FV label="N.º Carnet RITE" value={p.tecnico_firmante_carnet_rite} mono />
                                    </div>
                                    {Array.isArray(p.tecnicos_firmantes_rite) && p.tecnicos_firmantes_rite.length > 0 && (
                                        <div className="mt-4 pt-3 border-t border-white/5">
                                            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-white/30 mb-2">
                                                El de arriba firma por defecto · también pueden firmar
                                            </p>
                                            {p.tecnicos_firmantes_rite.map((t, i) => (
                                                <p key={i} className="text-[12px] text-white/80">
                                                    {[t.nombre, t.apellidos].filter(Boolean).join(' ')}
                                                    <span className="text-white/40 font-mono"> · {t.dni}{t.carnet ? ` · Carné ${t.carnet}` : ''}</span>
                                                </p>
                                            ))}
                                        </div>
                                    )}
                                </Section>
                            )}

                            {/* Técnico Competente (Vista) — solo CERTIFICADOR. Se enseña
                                también en blanco: "¿está inscrito en el registro del RD
                                659/2025?" es una pregunta que hay que poder contestar de
                                un vistazo, y "no consta" es la respuesta que hay que ver. */}
                            {p.tipo_empresa === 'CERTIFICADOR' && (
                                <Section title="Técnico Competente" iconPath="M12 14l9-5-9-5-9 5 9 5zm0 0l6.16-3.42A12 12 0 0112 21a12 12 0 01-6.16-10.42L12 14z">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                        {/* Quien firma es la PERSONA; la empresa es dónde
                                            ejerce. Las dos van al .cex, cada una en su
                                            casilla, y por eso se ven juntas. */}
                                        <FV label="Firma" value={[p.nombre_responsable, p.apellidos_responsable].filter(Boolean).join(' ') || null} />
                                        <FV label="NIF de quien firma" value={p.nif_responsable || (p.es_autonomo !== false ? p.cif : null)} mono />
                                        <FV label="Empresa" value={p.empresa_razon_social || (p.es_autonomo !== false ? 'Ejerce por su cuenta' : null)} />
                                        <FV label="CIF de la empresa" value={p.empresa_cif} mono />
                                        <FV label="Titulación" value={p.titulacion} />
                                        <FV label="Colegio Profesional" value={p.colegio_profesional} />
                                        <FV label="N.º de Colegiado" value={p.numero_colegiado} mono />
                                        <FV label="N.º Registro Técnicos Competentes" value={p.registro_tecnico_competente} mono />
                                    </div>
                                    {!p.registro_tecnico_competente && (
                                        <p className="text-[11px] text-amber-400/70 mt-3">
                                            ⚠️ Sin n.º de inscripción en el registro de técnicos competentes (RD 659/2025).
                                        </p>
                                    )}
                                </Section>
                            )}

                            {/* Contrato (Vista) — solo ADMIN, como el resto de lo contractual.
                                Se enseña TAMBIÉN sin contrato: "¿tenemos contrato firmado con
                                este técnico?" es lo que se mira antes de encargarle un CEE, y
                                la respuesta que hay que ver es justamente la que falta. */}
                            {p.tipo_empresa === 'CERTIFICADOR' && isAdmin && (() => {
                                const f = p.contrato_firmas || {};
                                const completo = !!(f.certificador && f.brokergy);
                                const falta = [!f.certificador && 'el certificador', !f.brokergy && 'Brokergy'].filter(Boolean);
                                return (
                                    <Section title="Contrato" iconPath="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"
                                        badge={p.contrato_link
                                            ? (completo
                                                ? <span className="text-[9px] font-black uppercase tracking-widest text-emerald-400">Firmado</span>
                                                : <span className="text-[9px] font-black uppercase tracking-widest text-amber-400">Pendiente de firma</span>)
                                            : <span className="text-[9px] font-black uppercase tracking-widest text-white/30">Sin contrato</span>}>
                                        {p.contrato_link ? (
                                            <div className="space-y-2">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <a href={p.contrato_link} target="_blank" rel="noopener noreferrer"
                                                        className={`text-[12px] font-semibold truncate ${completo ? 'text-emerald-300 hover:text-emerald-200' : 'text-amber-300 hover:text-amber-200'}`}>
                                                        {p.contrato_nombre || 'Contrato'}
                                                    </a>
                                                </div>
                                                {!completo && (
                                                    <p className="text-[11px] text-amber-400/70">
                                                        ⚠️ Falta la firma de {falta.join(' y ')}.
                                                    </p>
                                                )}
                                            </div>
                                        ) : (
                                            <p className="text-[11px] text-white/30">
                                                Sin contrato registrado. Súbelo desde “Editar”.
                                            </p>
                                        )}
                                    </Section>
                                );
                            })()}

                            {/* Tarifas de verificación — solo VERIFICADOR y solo ADMIN:
                                son importes, y esta ficha la puede abrir el propio
                                partner. Va en la VISTA porque es un dato que se consulta
                                (antes de mandar un lote a verificar), no uno que se
                                rellena; se edita desde el propio bloque. */}
                            {!isCreating && p?.tipo_empresa === 'VERIFICADOR' && isAdmin && p?.id_empresa && (
                                <TarifasVerificacionPanel verificadorId={p.id_empresa} nombreVerificador={p.acronimo || p.razon_social} />
                            )}

                            {/* Avisos y contactos (Vista) */}
                            {/* Se enseña SIEMPRE, también sin contactos: "a quién le
                                llega la Memoria RITE" es una pregunta que hay que
                                poder contestar de un vistazo, y la respuesta "al
                                teléfono general de la empresa" es la que más veces
                                conviene ver — es la que hay que arreglar. */}
                            {(() => {
                                const lista = (Array.isArray(p.contactos_notificacion) && p.contactos_notificacion.length)
                                    ? p.contactos_notificacion
                                    : ((p.nombre_contacto || p.tlf_contacto || p.email_contacto)
                                        ? [{ nombre: p.nombre_contacto, tlf: p.tlf_contacto, email: p.email_contacto }]
                                        : []);
                                const reparto = calcularReparto(lista, p);
                                const faltaAlguno = !p.es_autonomo && reparto.some(r => r.general);
                                return (
                                    <Section
                                        title="Avisos y contactos"
                                        iconPath="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"
                                        badge={faltaAlguno && (
                                            <span className="text-[9px] font-black bg-amber-500/10 text-amber-400 border border-amber-500/20 px-1.5 py-0.5 rounded uppercase tracking-wider">Sin repartir</span>
                                        )}
                                    >
                                        <div className="space-y-2.5">
                                            {reparto.map(({ rol, personas, general, sinRepartir }) => (
                                                <div key={rol.id} className="flex items-start gap-3 p-3 bg-black/20 rounded-xl border border-white/[0.06]">
                                                    <span className="text-base leading-none mt-0.5 shrink-0">{rol.emoji}</span>
                                                    <div className="min-w-0 flex-1">
                                                        <p className="text-[10px] font-black uppercase tracking-[0.18em] text-white/40">{rol.label}</p>
                                                        <p className="text-[11px] text-white/25 leading-snug">{rol.recibe}</p>
                                                    </div>
                                                    <div className="text-right shrink-0 max-w-[45%]">
                                                        {personas.length ? (
                                                            <>
                                                                <p className="text-sm font-bold text-white truncate">{personas.map(c => (c.nombre || '').trim() || 'Sin nombre').join(' · ')}</p>
                                                                <p className="text-[11px] text-white/35 truncate font-mono">{personas.map(c => c.tlf || c.email).filter(Boolean).join(' · ') || '—'}</p>
                                                                {sinRepartir && <p className="text-[10px] text-white/20 uppercase tracking-wider">sin repartir</p>}
                                                            </>
                                                        ) : p.es_autonomo ? (
                                                            <p className="text-[11px] text-white/35">{p.tlf || '—'}</p>
                                                        ) : (
                                                            <p className="text-[11px] text-amber-300/75 leading-snug">
                                                                Teléfono general<br />
                                                                <span className="font-mono text-amber-300/50">{p.tlf || 'sin teléfono'}</span>
                                                            </p>
                                                        )}
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    </Section>
                                );
                            })()}

                            {(p.ccaa || p.provincia || p.municipio || p.direccion) && (
                                <Section title="Dirección" iconPath="M17.657 16.657L13.414 20.9a1.998 1.998 0 01-2.827 0l-4.244-4.243a8 8 0 1111.314 0z">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-4">
                                        <FV label="CCAA" value={p.ccaa} />
                                        <FV label="Provincia" value={p.provincia} />
                                        <FV label="Municipio" value={p.municipio} />
                                        <FV label="CP" value={p.codigo_postal} mono />
                                        {p.direccion && <div className="col-span-1 sm:col-span-2"><FV label="Dirección" value={p.direccion} /></div>}
                                    </div>
                                </Section>
                            )}

                            {/* Landing de captación de leads (white-label) */}
                            {(p.tipo_empresa === 'INSTALADOR' || p.tipo_empresa === 'DISTRIBUIDOR') && (
                                <Section
                                    title="Landing de Captación"
                                    iconPath="M11 5.882V19.24a1.76 1.76 0 01-3.417.592l-2.147-6.15M18 13a3 3 0 100-6M5.436 13.683A4.001 4.001 0 017 6h1.832c4.1 0 7.625-1.234 9.168-3v14c-1.543-1.766-5.067-3-9.168-3H7a3.988 3.988 0 01-1.564-.317z"
                                    badge={p.landing_slug && (
                                        <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${p.landing_activa ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-white/5 text-white/40 border-white/10'}`}>
                                            {p.landing_activa ? 'Activa' : 'Inactiva'}
                                        </span>
                                    )}
                                >
                                    {p.landing_slug ? (
                                        <div className="space-y-3">
                                            <div className="flex items-center gap-2">
                                                <code className="flex-1 min-w-0 truncate text-sm text-cyan-400 font-mono bg-black/30 rounded-lg px-3 py-2 border border-white/[0.06]">
                                                    {landingBase}/p/{p.landing_slug}
                                                </code>
                                                <button type="button" onClick={() => copyLandingLink(p.landing_slug)}
                                                    title="Copiar enlace"
                                                    className="shrink-0 px-3 py-2 rounded-lg bg-cyan-500/10 border border-cyan-500/20 text-cyan-400 text-[10px] font-black uppercase tracking-widest hover:bg-cyan-500/20 transition-all">
                                                    {linkCopied ? '✓ Copiado' : 'Copiar'}
                                                </button>
                                                <a href={`${landingBase}/p/${p.landing_slug}`} target="_blank" rel="noopener noreferrer"
                                                    title="Abrir landing en nueva pestaña"
                                                    className="shrink-0 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white/50 hover:text-white transition-all">
                                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                                                </a>
                                            </div>
                                            {!p.landing_activa && (
                                                <p className="text-[11px] text-amber-400/70">La landing está desactivada: el enlace devuelve 404 hasta que un administrador la active.</p>
                                            )}
                                        </div>
                                    ) : (
                                        <p className="text-xs text-white/25 italic">
                                            {isAdmin ? 'Sin landing configurada. Pulsa «Editar» para asignar un enlace.' : 'Sin landing configurada. Pídele a Brokergy que te active tu enlace de captación.'}
                                        </p>
                                    )}
                                </Section>
                            )}

                            {/* Escaparate público de instaladores (instaladores.brokergy.es) — solo ADMIN */}
                            {isAdmin && p.tipo_empresa === 'INSTALADOR' && (
                                <Section
                                    title="Escaparate de Instaladores"
                                    iconPath="M3.055 11H5a2 2 0 012 2v1a2 2 0 002 2 2 2 0 012 2v2.945M8 3.935V5.5A2.5 2.5 0 0010.5 8h.5a2 2 0 012 2 2 2 0 104 0 2 2 0 012-2h1.064M15 20.488V18a2 2 0 012-2h3.064M21 12a9 9 0 11-18 0 9 9 0 0118 0z"
                                    badge={p.marketplace_slug && (
                                        <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${p.visible_marketplace ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : 'bg-white/5 text-white/40 border-white/10'}`}>
                                            {p.visible_marketplace ? 'Publicado' : 'Sin publicar'}
                                        </span>
                                    )}
                                >
                                    {p.marketplace_slug ? (
                                        <div className="space-y-3">
                                            <div className="flex items-center gap-2">
                                                <code className="flex-1 min-w-0 truncate text-sm text-amber-400 font-mono bg-black/30 rounded-lg px-3 py-2 border border-white/[0.06]">
                                                    {marketplaceUrl(p.marketplace_slug)}
                                                </code>
                                                <button type="button" onClick={() => copyMarketplaceLink(p.marketplace_slug)}
                                                    title="Copiar enlace"
                                                    className="shrink-0 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-amber-400 text-[10px] font-black uppercase tracking-widest hover:bg-amber-500/20 transition-all">
                                                    {mktLinkCopied ? '✓ Copiado' : 'Copiar'}
                                                </button>
                                                <a href={marketplaceUrl(p.marketplace_slug)} target="_blank" rel="noopener noreferrer"
                                                    title="Abrir ficha pública en nueva pestaña"
                                                    className="shrink-0 px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white/50 hover:text-white transition-all">
                                                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 6H6a2 2 0 00-2 2v10a2 2 0 002 2h10a2 2 0 002-2v-4M14 4h6m0 0v6m0-6L10 14" /></svg>
                                                </a>
                                            </div>
                                            {!p.visible_marketplace && (
                                                <p className="text-[11px] text-amber-400/70">Sin publicar: no aparece en el escaparate hasta que actives «Publicar en el escaparate» (en Editar).</p>
                                            )}
                                            {p.visible_marketplace && p.marketplace_consent_at && (
                                                <p className="text-[11px] text-white/25">Publicado · consentimiento registrado el {new Date(p.marketplace_consent_at).toLocaleDateString('es-ES')}.</p>
                                            )}
                                        </div>
                                    ) : (
                                        <p className="text-xs text-white/25 italic">Sin ficha en el escaparate. Pulsa «Editar» para asignarle un enlace y publicarla.</p>
                                    )}
                                    <div className="mt-3 flex items-center gap-2">
                                        <button type="button" onClick={refreshEscaparate} disabled={mktRefreshing}
                                            className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white/60 text-[10px] font-black uppercase tracking-widest hover:text-white hover:border-amber-500/30 transition-all disabled:opacity-50">
                                            {mktRefreshing ? 'Actualizando…' : mktRefreshed ? '✓ Actualizado' : '↻ Actualizar cifras ahora'}
                                        </button>
                                        <span className="text-[10px] text-white/25">Las cifras (instalaciones, ayuda media) se recalculan solas cada 6 h.</span>
                                    </div>
                                </Section>
                            )}

                            {/* A qué distribuidores le COMPRA (catálogo y pedidos de su app). Solo ADMIN;
                                se guarda al momento. No es la red del distribuidor. */}
                            {isAdmin && p.tipo_empresa === 'INSTALADOR' && p.id_empresa && (
                                <Section
                                    title="Le compra a…"
                                    iconPath="M3 3h2l.4 2M7 13h10l4-8H5.4M7 13L5.4 5M7 13l-2.293 2.293c-.63.63-.184 1.707.707 1.707H17m0 0a2 2 0 100 4 2 2 0 000-4zm-8 2a2 2 0 11-4 0 2 2 0 014 0z"
                                >
                                    <LeCompraA instaladorId={p.id_empresa} />
                                </Section>
                            )}

                            {/* Lo que el instalador propone para su página desde su app (fase 3).
                                Lo VE el equipo interno; aprobar y rechazar, solo ADMIN. */}
                            {isStaff && p.tipo_empresa === 'INSTALADOR' && p.id_empresa && (
                                <Section
                                    title="Pendiente de revisar"
                                    iconPath="M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z"
                                    badge={pendEscaparate > 0 && (
                                        <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border bg-amber-500/10 text-amber-400 border-amber-500/25">
                                            {pendEscaparate} por revisar
                                        </span>
                                    )}
                                >
                                    <RevisionEscaparate instaladorId={p.id_empresa} puedeResolver={isAdmin} onContador={setPendEscaparate} />
                                </Section>
                            )}

                            {/* Expedientes en los que ha participado como instaladora asignada.
                                INTERNO de Brokergy: solo ADMIN (un distribuidor no debe verlos). */}
                            {isAdmin && p.tipo_empresa === 'INSTALADOR' && (
                                <Section
                                    title="Expedientes Asignados"
                                    iconPath="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z"
                                    badge={expedientes.length > 0 && (
                                        <span className="text-[9px] font-black bg-cyan-500/10 text-cyan-400 border border-cyan-500/20 px-1.5 py-0.5 rounded">
                                            {expedientes.length}
                                        </span>
                                    )}
                                >
                                    {loadingExpedientes ? (
                                        <p className="text-xs text-white/30 italic px-1 py-2">Cargando expedientes...</p>
                                    ) : expedientes.length === 0 ? (
                                        <p className="text-xs text-white/25 italic px-1 py-2">
                                            Este instalador aún no está asignado a ningún expediente.
                                        </p>
                                    ) : (
                                        <div className="space-y-2">
                                            {expedientes.map(exp => (
                                                <button
                                                    key={exp.id}
                                                    type="button"
                                                    onClick={() => handleOpenExpediente(exp)}
                                                    className="w-full flex items-center justify-between gap-3 p-3 bg-bkg-surface rounded-xl border border-white/[0.06] hover:border-cyan-500/30 hover:bg-cyan-500/[0.04] transition-all text-left group"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-sm font-bold text-white font-mono truncate group-hover:text-cyan-400 transition-colors">
                                                            {exp.numero_expediente || '—'}
                                                        </p>
                                                        {(exp.cliente_nombre || exp.cliente_municipio) && (
                                                            <p className="text-[11px] text-white/40 truncate mt-0.5 uppercase">
                                                                {exp.cliente_nombre || 'Sin cliente'}
                                                                {exp.cliente_municipio ? ` · ${exp.cliente_municipio}` : ''}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="flex items-center gap-2 shrink-0">
                                                        {exp.estado && (
                                                            <span className={`text-[8px] font-black uppercase tracking-widest px-1.5 py-1 rounded border ${estadoBadgeClass(exp.estado)}`}>
                                                                {exp.estado}
                                                            </span>
                                                        )}
                                                        <svg className="w-4 h-4 text-white/20 group-hover:text-cyan-400 transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
                                                        </svg>
                                                    </div>
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </Section>
                            )}

                            {/* Notas internas del equipo. El backend no se las envía al partner. */}
                            {isStaff && (
                                <Section title="Notas internas" iconPath="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z">
                                    {p.notas
                                        ? <p className="text-[12px] text-white/70 leading-relaxed whitespace-pre-wrap normal-case">{p.notas}</p>
                                        : <p className="text-[11px] text-white/25">Sin notas. Pulsa «Editar» para añadirlas.</p>}
                                </Section>
                            )}

                            <p className="text-[10px] text-white/20 font-bold uppercase tracking-widest text-center pt-1">
                                Alta: {new Date(p.created_at).toLocaleDateString('es-ES', { year: 'numeric', month: 'long', day: 'numeric' })}
                            </p>
                        </div>
                    )}

                    {/* ── EDICIÓN ── */}
                    {(editing || isCreating) && (
                        <div className="space-y-5">

                            {/* Toggle Autónomo / Empresa — SOLO ADMIN (el partner no cambia su naturaleza jurídica) */}
                            {isAdmin && (
                            <div className="p-4 bg-white/[0.03] border border-white/10 rounded-2xl flex items-center">
                                <label className="flex items-center gap-4 cursor-pointer w-full">
                                    <div className="relative h-6 w-11 shrink-0">
                                        <input type="checkbox" checked={form.es_autonomo}
                                            onChange={e => upd({ es_autonomo: e.target.checked })}
                                            className="sr-only peer" />
                                        <div className="w-full h-full bg-transparent border border-orange-500 peer-focus:ring-2 peer-focus:ring-brand/50 rounded-full peer peer-checked:after:translate-x-[20px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-500 shadow-inner"></div>
                                    </div>
                                    <div>
                                        <span className="font-black text-white text-xs uppercase tracking-wider block">Es Trabajador Autónomo</span>
                                        <span className="text-[10px] text-white/30 block mt-0.5">Marca esta opción si no actúas como empresa / sociedad</span>
                                    </div>
                                </label>
                            </div>
                            )}

                            {/* Datos principales — cambian según autónomo/empresa */}
                            <div className="space-y-3">
                                <p className="text-[10px] uppercase tracking-[0.2em] font-black text-white/30">
                                    {form.es_autonomo ? 'Identidad del Profesional' : 'Información Mercantil'}
                                </p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {form.es_autonomo ? (
                                        <>
                                            <FI label="Nombre" required>
                                                <Inp value={form.nombre_responsable} uppercase required
                                                    onChange={e => upd({ nombre_responsable: e.target.value })} />
                                            </FI>
                                            <FI label="Apellidos">
                                                <Inp value={form.apellidos_responsable} uppercase
                                                    onChange={e => upd({ apellidos_responsable: e.target.value })} />
                                            </FI>
                                            <FI label="NIF" required>
                                                <Inp value={form.cif} uppercase required onChange={e => upd({ cif: e.target.value })} />
                                            </FI>
                                            <FI label="Nombre Profesional / Acrónimo">
                                                <Inp value={form.acronimo} uppercase onChange={e => upd({ acronimo: e.target.value })} placeholder="NOMBRE COMERCIAL" />
                                            </FI>
                                            {/* El autónomo no tiene bloque "Persona de Contacto":
                                                su cargo va aquí, con el resto de su identidad. */}
                                            {!isEntidadCae && (
                                                <FI label="Cargo / Especialidad">
                                                    <Inp value={form.cargo} uppercase onChange={e => upd({ cargo: e.target.value })} placeholder="INSTALADOR / TÉCNICO" />
                                                </FI>
                                            )}
                                        </>
                                    ) : (
                                        <>
                                            <div className="sm:col-span-2">
                                                <FI label="Razón Social" required>
                                                    <Inp value={form.razon_social} uppercase required
                                                        onChange={e => upd({ razon_social: e.target.value })} />
                                                </FI>
                                            </div>
                                            <FI label="Acrónimo">
                                                <Inp value={form.acronimo} uppercase onChange={e => upd({ acronimo: e.target.value })} />
                                            </FI>
                                            <FI label="CIF" required>
                                                <Inp value={form.cif} uppercase required onChange={e => upd({ cif: e.target.value })} />
                                            </FI>
                                        </>
                                    )}
                                    <FI label="Email">
                                        <Inp type="email" value={form.email} onChange={e => upd({ email: e.target.value.toLowerCase() })} />
                                    </FI>
                                    <FI label="Teléfono">
                                        <Inp value={form.tlf} onChange={e => upd({ tlf: e.target.value })} />
                                    </FI>
                                    <div className="sm:col-span-2">
                                        <FI label="Página Web">
                                            <Inp type="url" value={form.sitio_web} placeholder="https://www.ejemplo.es"
                                                onChange={e => upd({ sitio_web: e.target.value })} />
                                        </FI>
                                    </div>
                                    {isAdmin ? (
                                        <FI label="Tipo / Rol">
                                            <Sel value={form.tipo_empresa} onChange={e => upd({ tipo_empresa: e.target.value })}>
                                                <option value="DISTRIBUIDOR">DISTRIBUIDOR</option>
                                                <option value="INSTALADOR">INSTALADOR</option>
                                                <option value="CERTIFICADOR">CERTIFICADOR</option>
                                                <option value="SUJETO_OBLIGADO">SUJETO OBLIGADO</option>
                                                <option value="VERIFICADOR">VERIFICADOR</option>
                                                <option value="OTRO">OTRO</option>
                                            </Sel>
                                        </FI>
                                    ) : (
                                        <div className="hidden">
                                            <input type="hidden" value="INSTALADOR" />
                                        </div>
                                    )}

                                    {form.tipo_empresa === 'SUJETO_OBLIGADO' && (
                                        <FI label="Precio de Referencia (€/MWh)">
                                            <Inp type="number" value={form.precio_referencia} onChange={e => upd({ precio_referencia: e.target.value })} placeholder="Ej: 175" />
                                        </FI>
                                    )}
                                    {form.tipo_empresa === 'SUJETO_OBLIGADO' && (
                                        <FI label="Código identificación (MITERD)">
                                            <Inp value={form.codigo_identificacion} uppercase onChange={e => upd({ codigo_identificacion: e.target.value })} placeholder="SO-A13035266" />
                                        </FI>
                                    )}
                                    {/* El convenio marco firmado con este S.O.: solo ADMIN
                                        (es el contrato) y solo con la ficha ya creada, que
                                        es cuando hay a quién colárselo. */}
                                    {form.tipo_empresa === 'SUJETO_OBLIGADO' && isAdmin && p?.id_empresa && (
                                        <ConvenioCae soId={p.id_empresa} inicial={p} />
                                    )}

                                    {/* ── Comisión por defecto ────────────────────────────────────
                                        Al elegir este partner en una propuesta, la simulación arranca
                                        con esta comisión aplicada (descontada del cliente), y se
                                        arrastra al expediente. Solo ADMIN: es dinero, y esta ficha la
                                        puede abrir el propio partner. El backend lo repite. */}
                                    {isAdmin && (
                                        <div className="sm:col-span-2 p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-3">
                                            <label className="flex items-center gap-4 cursor-pointer w-full">
                                                <div className="relative h-6 w-11 shrink-0">
                                                    <input type="checkbox" checked={!!form.comision_activa}
                                                        onChange={e => upd({ comision_activa: e.target.checked })}
                                                        className="sr-only peer" />
                                                    <div className="w-full h-full bg-transparent border border-orange-500 peer-focus:ring-2 peer-focus:ring-brand/50 rounded-full peer peer-checked:after:translate-x-[20px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-500 shadow-inner"></div>
                                                </div>
                                                <div>
                                                    <span className="font-black text-white text-xs uppercase tracking-wider block">Comisión por defecto</span>
                                                    <span className="text-[10px] text-white/30 block mt-0.5">Al seleccionar este partner en una propuesta se aplica sola. Se puede quitar en cada simulación.</span>
                                                </div>
                                            </label>

                                            {form.comision_activa && (() => {
                                                // El % se pacta sobre lo que se le OFRECE AL CLIENTE (su precio
                                                // CAE), no sobre lo que paga el S.O. Aquí no hay simulación, así
                                                // que se enseña el equivalente sobre la tarifa vigente de
                                                // propuestas nuevas; en cada propuesta se recalcula con el precio
                                                // de esa simulación (logic/comisionPartner.js).
                                                const REF_CLIENTE = CAE_PRECIO_CLIENTE_NUEVAS;
                                                const v = parseFloat(form.comision_valor) || 0;
                                                const esPct = form.comision_tipo === 'pct';
                                                const eur = esPct ? comisionDePct(v, REF_CLIENTE) : v;
                                                const pct = esPct ? v : pctDeComision(v, REF_CLIENTE);
                                                const marca = activo => activo
                                                    ? 'ring-1 ring-orange-500/60 rounded-lg'
                                                    : 'opacity-70';
                                                return (
                                                    <>
                                                        <div className="grid grid-cols-2 gap-3">
                                                            <div className={marca(!esPct)}>
                                                                <FI label="Comisión (€/MWh)">
                                                                    <Inp type="number" value={eur || ''} placeholder="Ej: 16"
                                                                        onChange={e => upd({ comision_tipo: 'eur', comision_valor: e.target.value })} />
                                                                </FI>
                                                            </div>
                                                            <div className={marca(esPct)}>
                                                                <FI label={`Comisión (%) s/ ${REF_CLIENTE} €/MWh cliente`}>
                                                                    <Inp type="number" value={pct || ''} placeholder="Ej: 10"
                                                                        onChange={e => upd({ comision_tipo: 'pct', comision_valor: e.target.value })} />
                                                                </FI>
                                                            </div>
                                                        </div>
                                                        <p className="text-[10px] text-white/30 leading-relaxed">
                                                            Se guarda como <strong className="text-white/60">{esPct ? `${pct} % del precio ofrecido al cliente` : `${eur} €/MWh fijos`}</strong> (el campo con borde). Si se pacta en %, la comisión sigue al precio CAE que se le ofrece al cliente en cada simulación; si se pacta en €/MWh, no se mueve.
                                                        </p>
                                                    </>
                                                );
                                            })()}
                                        </div>
                                    )}

                                    {/* ── Avisos de sus clientes, al partner ──────────────────────
                                        Enciende en TODOS sus clientes «¿Los avisos los recibe el
                                        partner?» (la de la ficha del cliente), y los nuevos nacen con
                                        él. Lo decide el equipo; el backend lo repite. */}
                                    {isStaff && (
                                        <div className="sm:col-span-2 p-4 rounded-2xl bg-white/[0.03] border border-white/10 space-y-2">
                                            <label className="flex items-center gap-4 cursor-pointer w-full">
                                                <div className="relative h-6 w-11 shrink-0">
                                                    <input type="checkbox" checked={!!form.avisos_al_partner}
                                                        onChange={e => upd({ avisos_al_partner: e.target.checked })}
                                                        className="sr-only peer" />
                                                    <div className="w-full h-full bg-transparent border border-orange-500 peer-focus:ring-2 peer-focus:ring-brand/50 rounded-full peer peer-checked:after:translate-x-[20px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-orange-500 shadow-inner"></div>
                                                </div>
                                                <div>
                                                    <span className="font-black text-white text-xs uppercase tracking-wider block">Los avisos de sus clientes, al partner</span>
                                                    <span className="text-[10px] text-white/30 block mt-0.5">
                                                        Los WhatsApp, emails y peticiones de documentación que irían a sus clientes le llegan a su comercial (o al teléfono y email de esta ficha). Los documentos siguen a nombre del titular.
                                                    </span>
                                                </div>
                                            </label>
                                            {!!form.avisos_al_partner !== !!p?.avisos_al_partner && p?.id_empresa && (
                                                <p className="text-[10px] text-amber-400/90 leading-relaxed">
                                                    {form.avisos_al_partner
                                                        ? 'Al guardar se activa en TODOS sus clientes, y los que se den de alta o se le asignen a partir de ahora entran ya con él. Un cliente concreto se puede excluir desde su ficha.'
                                                        : 'Al guardar se retira de todos sus clientes que lo tengan: los avisos vuelven a ir a cada cliente.'}
                                                </p>
                                            )}
                                        </div>
                                    )}

                                    {form.tipo_empresa === 'DISTRIBUIDOR' && (
                                        <div className="sm:col-span-2">
                                            <FI label="Instaladores Asociados (Multi-selección)">
                                                <div className="space-y-3">
                                                    {/* Lista de tags seleccionados */}
                                                    <div className="flex flex-wrap gap-2 min-h-[44px] p-2 bg-bkg-surface border border-white/[0.08] rounded-xl">
                                                        {form.instaladores_asociados?.length === 0 && (
                                                            <span className="text-white/20 text-xs italic px-2 py-1">Ningún instalador seleccionado</span>
                                                        )}
                                                        {form.instaladores_asociados?.map(id => {
                                                            const inst = allInstaladores.find(x => x.id_empresa === id);
                                                            return (
                                                                <div key={id} className="flex items-center gap-2 bg-blue-500/10 border border-blue-500/20 rounded-lg px-2 py-1 pr-1.5 transition-all animate-scale-in">
                                                                    {inst?.logo_empresa && (
                                                                        <img src={inst.logo_empresa} alt="" className="w-4 h-4 rounded object-contain opacity-80 bg-white/10" />
                                                                    )}
                                                                    <span className="text-[10px] font-black text-blue-400 uppercase tracking-wider">
                                                                        {inst?.acronimo || inst?.razon_social || 'Desconocido'}
                                                                    </span>
                                                                    <button 
                                                                        type="button"
                                                                        onClick={() => upd({ instaladores_asociados: form.instaladores_asociados.filter(x => x !== id) })}
                                                                        className="ml-1 p-0.5 hover:bg-blue-500/20 rounded text-blue-400 transition-colors"
                                                                    >
                                                                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" /></svg>
                                                                    </button>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>

                                                    {/* Selector de instaladores */}
                                                    <Sel 
                                                        value="" 
                                                        disabled={loadingInst}
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            if (val && !form.instaladores_asociados.includes(val)) {
                                                                upd({ instaladores_asociados: [...form.instaladores_asociados, val] });
                                                            }
                                                            e.target.value = ""; // Reset del selector
                                                        }}
                                                    >
                                                        <option value="">{loadingInst ? 'CARGANDO...' : '+ ASOCIAR INSTALADOR...'}</option>
                                                        {allInstaladores.filter(i => !form.instaladores_asociados.includes(i.id_empresa)).map(i => (
                                                            <option key={i.id_empresa} value={i.id_empresa}>
                                                                {i.acronimo || i.razon_social} ({i.cif || 'SIN CIF'})
                                                            </option>
                                                        ))}
                                                    </Sel>
                                                </div>
                                            </FI>
                                        </div>
                                    )}

                                    {isAdmin && tieneMarcas && (
                                        <div className="sm:col-span-2">
                                            <FI label="Marcas Aerotermia (Multi-selección)">
                                                <div className="space-y-3">
                                                    {/* Lista de tags seleccionados */}
                                                    <div className="flex flex-wrap gap-2 min-h-[44px] p-2 bg-bkg-surface border border-white/[0.08] rounded-xl">
                                                        {form.marcas_aerotermia?.length === 0 && (
                                                            <span className="text-white/20 text-xs italic px-2 py-1">Ninguna marca seleccionada</span>
                                                        )}
                                                        {form.marcas_aerotermia?.map(m => {
                                                            const marcaInfo = marcas.find(mi => mi.nombre === m);
                                                            return (
                                                                <div key={m} className="flex items-center gap-2 bg-brand/10 border border-brand/20 rounded-lg px-2 py-1 pr-1.5 transition-all animate-scale-in">
                                                                    {marcaInfo?.logo && (
                                                                        <img src={marcaInfo.logo} alt="" className="w-4 h-4 object-contain opacity-80" />
                                                                    )}
                                                                    <span className="text-[10px] font-black text-brand uppercase tracking-wider">{m}</span>
                                                                    <button 
                                                                        onClick={() => upd({ marcas_aerotermia: form.marcas_aerotermia.filter(x => x !== m) })}
                                                                        className="ml-1 p-0.5 hover:bg-brand/20 rounded text-brand transition-colors"
                                                                    >
                                                                        <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M6 18L18 6M6 6l12 12" /></svg>
                                                                    </button>
                                                                </div>
                                                            );
                                                        })}
                                                    </div>

                                                    {/* Selector de marcas */}
                                                    <Sel 
                                                        value="" 
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            if (val && !form.marcas_aerotermia.includes(val)) {
                                                                upd({ marcas_aerotermia: [...form.marcas_aerotermia, val] });
                                                            }
                                                            e.target.value = ""; // Reset del selector
                                                        }}
                                                    >
                                                        <option value="">+ AÑADIR MARCA...</option>
                                                        {marcas.filter(m => !form.marcas_aerotermia.includes(m.nombre)).map(m => (
                                                            <option key={m.nombre} value={m.nombre}>{m.nombre}</option>
                                                        ))}
                                                    </Sel>
                                                </div>
                                            </FI>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Persona de contacto — solo si es empresa. Para SUJETO_OBLIGADO/
                                VERIFICADOR (isEntidadCae) sigue siendo directamente su
                                Representante Legal, sin este rediseño: son estos mismos campos
                                los que usa la Solicitud de emisión de CAE, y ahí no hay un
                                concepto de "persona de contacto" aparte que unificar. */}
                            {!form.es_autonomo && isEntidadCae && (
                            <div className="space-y-3">
                                <p className="text-[10px] uppercase tracking-[0.2em] font-black text-white/30">Representante Legal</p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <FI label="Nombre">
                                        <Inp value={form.nombre_responsable} uppercase onChange={e => upd({ nombre_responsable: e.target.value })} />
                                    </FI>
                                    <FI label="Apellidos">
                                        <Inp value={form.apellidos_responsable} uppercase onChange={e => upd({ apellidos_responsable: e.target.value })} />
                                    </FI>
                                    <FI label={form.tipo_empresa === 'SUJETO_OBLIGADO' ? 'NIF/NIE del Representante (firma RES060)' : 'NIF / DNI del Representante'}>
                                        <Inp value={form.nif_responsable} uppercase onChange={e => upd({ nif_responsable: e.target.value })} placeholder="00000000X" />
                                    </FI>
                                </div>

                                {/* OTROS APODERADOS. Una empresa puede tener varios con poder
                                    para firmar, y cuál firma cada lote lo elige una persona en
                                    el envío. El de arriba es el que sale por defecto; aquí van
                                    los demás, nunca repetido el de arriba. */}
                                {form.tipo_empresa === 'SUJETO_OBLIGADO' && (
                                    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-4 space-y-3">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-[10px] uppercase tracking-[0.2em] font-black text-white/30">Otros apoderados que pueden firmar</p>
                                            <button type="button"
                                                onClick={() => upd({ representantes: [...(form.representantes || []), { nombre: '', apellidos: '', nif: '', cargo: '' }] })}
                                                className="text-[9px] font-black uppercase tracking-widest text-brand/70 hover:text-brand transition-colors">
                                                + Añadir
                                            </button>
                                        </div>
                                        {(form.representantes || []).length === 0 ? (
                                            <p className="text-[11px] text-white/30">
                                                Solo firma el representante de arriba. Añade aquí a los demás apoderados y, al enviar
                                                el lote, se elige cuál de ellos firma: su nombre y NIF se imprimen en cada ficha.
                                            </p>
                                        ) : (form.representantes || []).map((r, i) => (
                                            <div key={i} className="grid grid-cols-1 sm:grid-cols-2 gap-3 pb-3 border-b border-white/5 last:border-0 last:pb-0">
                                                <FI label="Nombre">
                                                    <Inp value={r.nombre || ''} uppercase
                                                        onChange={e => upd({ representantes: form.representantes.map((x, j) => j === i ? { ...x, nombre: e.target.value } : x) })} />
                                                </FI>
                                                <FI label="Apellidos">
                                                    <Inp value={r.apellidos || ''} uppercase
                                                        onChange={e => upd({ representantes: form.representantes.map((x, j) => j === i ? { ...x, apellidos: e.target.value } : x) })} />
                                                </FI>
                                                <FI label="NIF / DNI">
                                                    <Inp value={r.nif || ''} uppercase placeholder="00000000X"
                                                        onChange={e => upd({ representantes: form.representantes.map((x, j) => j === i ? { ...x, nif: e.target.value } : x) })} />
                                                </FI>
                                                <FI label="Cargo">
                                                    <div className="flex items-center gap-2">
                                                        <Inp value={r.cargo || ''} uppercase placeholder="ADMINISTRADOR / DIR. OPERACIONES"
                                                            onChange={e => upd({ representantes: form.representantes.map((x, j) => j === i ? { ...x, cargo: e.target.value } : x) })} />
                                                        <button type="button" title="Quitar este apoderado"
                                                            onClick={() => upd({ representantes: form.representantes.filter((_, j) => j !== i) })}
                                                            className="shrink-0 px-2 py-2 text-white/30 hover:text-red-400 transition-colors text-xs font-black">✕</button>
                                                    </div>
                                                </FI>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>
                            )}

                            {/* Persona de contacto — INSTALADOR/DISTRIBUIDOR/CERTIFICADOR.
                                Es, por defecto, TAMBIÉN quien firma el CIFO (nombre_responsable/
                                apellidos_responsable ya eran esto, solo que la etiqueta no lo
                                decía) y a quien se avisa por WhatsApp/email — unificado con
                                "Configuración de Notificaciones" de abajo. Si el representante
                                legal es otra persona, se declara aparte justo debajo. */}
                            {!form.es_autonomo && !isEntidadCae && (
                            <div className="space-y-3">
                                <p className="text-[10px] uppercase tracking-[0.2em] font-black text-white/30">Persona de Contacto</p>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <FI label="Nombre">
                                        <Inp value={form.nombre_responsable} uppercase onChange={e => upd({ nombre_responsable: e.target.value })} />
                                    </FI>
                                    <FI label="Apellidos">
                                        <Inp value={form.apellidos_responsable} uppercase onChange={e => upd({ apellidos_responsable: e.target.value })} />
                                    </FI>
                                    <FI label="NIF / DNI">
                                        <Inp value={form.nif_responsable} uppercase onChange={e => upd({ nif_responsable: e.target.value })} placeholder="00000000X" />
                                    </FI>
                                    {/* El Nº de Empresa RITE y la habilitación viven en su propio
                                        bloque (abajo): el toggle debe ir ANTES de lo que despliega. */}
                                    <FI label="Cargo">
                                        <Inp value={form.cargo} uppercase onChange={e => upd({ cargo: e.target.value })} placeholder="GERENTE / PROPIETARIO" />
                                    </FI>
                                    <FI label="Teléfono">
                                        <Inp value={form.tlf_responsable} onChange={e => upd({ tlf_responsable: e.target.value })} placeholder="600 000 000" />
                                    </FI>
                                    <FI label="Email">
                                        <Inp type="email" value={form.email_responsable} onChange={e => upd({ email_responsable: e.target.value.toLowerCase() })} placeholder="contacto@empresa.com" />
                                    </FI>
                                </div>
                            </div>
                            )}

                            {/* Representante legal — SOLO si es una persona distinta de la de
                                contacto. Por defecto (toggle apagado) el CIFO lo firma la
                                persona de contacto de arriba: no hace falta rellenar nada más. */}
                            {!form.es_autonomo && !isEntidadCae && (
                            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-4 space-y-4">
                                <SwitchRow
                                    checked={form.representante_distinto}
                                    onChange={v => upd({ representante_distinto: v })}
                                    label="Representante legal distinto"
                                    hint="¿Quien firma ante Industria es una persona distinta de la de contacto?"
                                />
                                {form.representante_distinto && (
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-white/[0.02] border border-white/[0.05] rounded-2xl animate-fade-in-up">
                                        <FI label="Nombre" required>
                                            <Inp value={form.representante_nombre} uppercase placeholder="NOMBRE DEL REPRESENTANTE"
                                                onChange={e => upd({ representante_nombre: e.target.value })} />
                                        </FI>
                                        <FI label="Apellidos" required>
                                            <Inp value={form.representante_apellidos} uppercase placeholder="APELLIDOS"
                                                onChange={e => upd({ representante_apellidos: e.target.value })} />
                                        </FI>
                                        <FI label="DNI" required>
                                            <Inp value={form.representante_dni} uppercase placeholder="00000000X"
                                                onChange={e => upd({ representante_dni: e.target.value })} />
                                        </FI>
                                    </div>
                                )}
                            </div>
                            )}

                            {/* ── HABILITACIÓN RITE ──────────────────────────────────
                                Un solo bloque, y el toggle SIEMPRE arriba: lo que se
                                despliega depende de él, así que no puede ir debajo.
                                  · Habilitada  → Nº de Empresa RITE + quién firma las memorias.
                                  · No habilitada → empresa habilitada que firma por ella.
                                Los datos del firmante son los que salen en la Memoria RITE,
                                el Certificado y el CIFO; los avisos siguen yendo a este
                                partner, que es el que factura. */}
                            {muestraRite && (
                            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-4 space-y-4">
                                <SwitchRow
                                    checked={form.tiene_carnet_rite}
                                    onChange={v => upd({ tiene_carnet_rite: v })}
                                    label="Habilitada en Industria (RITE)"
                                    hint="¿Está inscrita en el Registro Integrado Industrial?"
                                />

                                {form.tiene_carnet_rite ? (
                                    <div className="space-y-4 animate-fade-in-up">
                                        <FI label="N.º Empresa RITE" required>
                                            <Inp value={form.numero_carnet_rite} uppercase
                                                onChange={e => upd({ numero_carnet_rite: e.target.value })}
                                                placeholder="08-B-D20-13018993" />
                                        </FI>

                                        {form.tipo_empresa === 'INSTALADOR' && (
                                            <div className="pt-3 border-t border-white/5 space-y-4">
                                                <SwitchRow
                                                    checked={form.tecnico_firmante_distinto}
                                                    onChange={v => upd({ tecnico_firmante_distinto: v })}
                                                    label="Técnico Firmante de Memorias"
                                                    hint={form.es_autonomo
                                                        ? '¿Las memorias las firma un técnico distinto?'
                                                        : '¿El técnico que firma es distinto del representante legal?'}
                                                />
                                                {form.tecnico_firmante_distinto && (
                                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-white/[0.02] border border-white/[0.05] rounded-2xl animate-fade-in-up">
                                                        <FI label="Nombre" required>
                                                            <Inp value={form.tecnico_firmante_nombre} uppercase placeholder="NOMBRE DEL TÉCNICO"
                                                                onChange={e => upd({ tecnico_firmante_nombre: e.target.value })} />
                                                        </FI>
                                                        <FI label="Apellidos" required>
                                                            <Inp value={form.tecnico_firmante_apellidos} uppercase placeholder="APELLIDOS"
                                                                onChange={e => upd({ tecnico_firmante_apellidos: e.target.value })} />
                                                        </FI>
                                                        <FI label="DNI" required>
                                                            <Inp value={form.tecnico_firmante_dni} uppercase placeholder="00000000X"
                                                                onChange={e => upd({ tecnico_firmante_dni: e.target.value })} />
                                                        </FI>
                                                        <FI label="N.º Carnet RITE" required>
                                                            <Inp value={form.tecnico_firmante_carnet_rite} uppercase placeholder="RITE-XXXXX"
                                                                onChange={e => upd({ tecnico_firmante_carnet_rite: e.target.value })} />
                                                        </FI>
                                                        <p className="sm:col-span-2 -mt-1 text-[10px] text-white/30">Es el técnico POR DEFECTO de la Memoria RITE.</p>
                                                    </div>
                                                )}
                                                {/* OTROS técnicos de la empresa que también pueden firmar
                                                    (FONCAMAN: dos). Al enviar la memoria se elige cuál; por
                                                    defecto, el de arriba. */}
                                                {form.tecnico_firmante_distinto && (
                                                    <div className="space-y-2">
                                                        <p className="text-[9px] font-black uppercase tracking-[0.2em] text-white/30">Otros técnicos que pueden firmar</p>
                                                        {(form.tecnicos_firmantes_rite || []).map((t, i) => {
                                                            const setT = (campo, v) => upd({ tecnicos_firmantes_rite: form.tecnicos_firmantes_rite.map((x, j) => j === i ? { ...x, [campo]: v } : x) });
                                                            const quitar = () => upd({ tecnicos_firmantes_rite: form.tecnicos_firmantes_rite.filter((_, j) => j !== i) });
                                                            // Intercambia con el de por defecto: el de arriba pasa a la lista.
                                                            const hacerDefecto = () => upd({
                                                                tecnico_firmante_nombre: t.nombre || '', tecnico_firmante_apellidos: t.apellidos || '',
                                                                tecnico_firmante_dni: t.dni || '', tecnico_firmante_carnet_rite: t.carnet || '',
                                                                tecnicos_firmantes_rite: form.tecnicos_firmantes_rite.map((x, j) => j !== i ? x : {
                                                                    nombre: form.tecnico_firmante_nombre, apellidos: form.tecnico_firmante_apellidos,
                                                                    dni: form.tecnico_firmante_dni, carnet: form.tecnico_firmante_carnet_rite,
                                                                }),
                                                            });
                                                            return (
                                                                <div key={i} className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-white/[0.02] border border-white/[0.05] rounded-2xl">
                                                                    <FI label="Nombre"><Inp value={t.nombre || ''} uppercase onChange={e => setT('nombre', e.target.value)} /></FI>
                                                                    <FI label="Apellidos"><Inp value={t.apellidos || ''} uppercase onChange={e => setT('apellidos', e.target.value)} /></FI>
                                                                    <FI label="DNI"><Inp value={t.dni || ''} uppercase placeholder="00000000X" onChange={e => setT('dni', e.target.value)} /></FI>
                                                                    <FI label="N.º Carnet RITE"><Inp value={t.carnet || ''} uppercase onChange={e => setT('carnet', e.target.value)} /></FI>
                                                                    <div className="sm:col-span-2 flex justify-end gap-2">
                                                                        <button type="button" onClick={hacerDefecto}
                                                                            className="px-3 py-1.5 rounded-lg border border-brand/30 text-brand text-[9.5px] font-black uppercase tracking-wider hover:bg-brand/10">
                                                                            Hacer por defecto
                                                                        </button>
                                                                        <button type="button" onClick={quitar}
                                                                            className="px-3 py-1.5 rounded-lg border border-white/10 text-white/40 text-[9.5px] font-black uppercase tracking-wider hover:text-red-400">
                                                                            Quitar
                                                                        </button>
                                                                    </div>
                                                                </div>
                                                            );
                                                        })}
                                                        <button type="button"
                                                            onClick={() => upd({ tecnicos_firmantes_rite: [...(form.tecnicos_firmantes_rite || []), { nombre: '', apellidos: '', dni: '', carnet: '' }] })}
                                                            className="w-full py-2 rounded-xl border border-dashed border-white/15 text-white/40 text-[10px] font-black uppercase tracking-wider hover:text-white hover:border-white/30">
                                                            + Añadir otro técnico firmante
                                                        </button>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                ) : form.tipo_empresa === 'INSTALADOR' ? (
                                    <div className="space-y-3 animate-fade-in-up">
                                        <FI label="Empresa habilitada que firma" required>
                                            <Sel
                                                value={form.instalador_rite_id || ''}
                                                disabled={loadingInst}
                                                onChange={e => upd({ instalador_rite_id: e.target.value || '' })}
                                            >
                                                <option value="">{loadingInst ? 'CARGANDO...' : '— SIN ASIGNAR —'}</option>
                                                {allInstaladores
                                                    .filter(i => i.tiene_carnet_rite && i.id_empresa !== p?.id_empresa)
                                                    .map(i => (
                                                        <option key={i.id_empresa} value={i.id_empresa}>
                                                            {i.razon_social || i.acronimo} ({i.numero_carnet_rite || 'SIN Nº RITE'})
                                                        </option>
                                                    ))}
                                            </Sel>
                                        </FI>
                                        <p className={`text-[11px] ${form.instalador_rite_id ? 'text-white/25' : 'text-amber-400/70'}`}>
                                            {form.instalador_rite_id
                                                ? 'La Memoria RITE, el Certificado y el CIFO saldrán a nombre de esta empresa.'
                                                : '⚠️ Sin firmante asignado no se podrán generar la Memoria RITE ni el certificado.'}
                                        </p>
                                    </div>
                                ) : null}
                            </div>
                            )}

                            {/* ── TÉCNICO COMPETENTE (CERTIFICADOR) ──────────────────
                                Lo que acredita a quien SUSCRIBE el certificado. Es el
                                bloque hermano del RITE —que es de instaladores— y ocupa
                                su sitio. Los datos son de la PERSONA que firma: en un
                                autónomo, el titular de la ficha; en una empresa, el
                                técnico que consta como persona de contacto. */}
                            {esCertificador && (
                            <div className="rounded-2xl border border-white/[0.07] bg-white/[0.02] px-4 py-4 space-y-4">
                                <div>
                                    <p className="text-[10px] uppercase tracking-[0.2em] font-black text-white/30">Técnico Competente</p>
                                    <p className="text-[11px] text-white/25 mt-1">
                                        {form.es_autonomo
                                            ? 'Con qué se acredita para firmar los certificados.'
                                            : 'Con qué se acredita el técnico que firma los certificados.'}
                                    </p>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    {/* El contrato solo se puede subir con la ficha ya creada:
                                        antes no hay carpeta de Drive a la que mandarlo. */}
                                    {isAdmin && p?.id_empresa && (
                                        <ContratoCertificador presId={p.id_empresa} inicial={p} />
                                    )}
                                    {/* La EMPRESA en la que ejerce. No sustituye a su
                                        nombre: el título y el nº de colegiado son de la
                                        persona, y el .cex pide las dos casillas. */}
                                    <div className="sm:col-span-2">
                                        <FI label="Empresa en la que ejerce (razón social)">
                                            <Inp value={form.empresa_razon_social} uppercase
                                                onChange={e => upd({ empresa_razon_social: e.target.value })}
                                                placeholder="Déjalo vacío si firma por su cuenta" />
                                        </FI>
                                        <p className="text-[10px] text-white/25 mt-1.5">
                                            Va a la casilla «Razón social» del .cex. Vacío, la ocupa su
                                            propio nombre — que es lo correcto en un autónomo.
                                        </p>
                                    </div>
                                    <FI label="CIF de la empresa">
                                        <Inp value={form.empresa_cif} uppercase
                                            onChange={e => upd({ empresa_cif: e.target.value })}
                                            placeholder="B12345678" />
                                    </FI>
                                    <div className="sm:col-span-2">
                                        <FI label="Titulación">
                                            <Inp value={form.titulacion} uppercase
                                                onChange={e => upd({ titulacion: e.target.value })}
                                                placeholder="INGENIERO TÉCNICO INDUSTRIAL" />
                                        </FI>
                                    </div>
                                    <FI label="Colegio Profesional">
                                        <Inp value={form.colegio_profesional} uppercase
                                            onChange={e => upd({ colegio_profesional: e.target.value })}
                                            placeholder="COITI CIUDAD REAL" />
                                    </FI>
                                    <FI label="N.º de Colegiado">
                                        <Inp value={form.numero_colegiado} uppercase
                                            onChange={e => upd({ numero_colegiado: e.target.value })}
                                            placeholder="1234" />
                                    </FI>
                                    <div className="sm:col-span-2">
                                        <FI label="N.º Registro de Técnicos Competentes">
                                            <Inp value={form.registro_tecnico_competente} uppercase
                                                onChange={e => upd({ registro_tecnico_competente: e.target.value })}
                                                placeholder="CLM-TC-01234" />
                                        </FI>
                                        {/* El registro lo lleva cada comunidad autónoma, así que un
                                            número a secas puede no identificar a nadie fuera de ella. */}
                                        <p className="text-[10px] text-white/25 mt-1.5">
                                            Inscripción exigida por el RD 659/2025. El registro es autonómico:
                                            anota el distintivo de la comunidad si el número solo no lo identifica.
                                        </p>
                                    </div>
                                </div>
                            </div>
                            )}

                            {/* --- QUIÉN RECIBE QUÉ (EDICIÓN) --- */}
                            {/* Un solo bloque y CERO interruptores. Antes eran dos
                                toggles anidados ("desviar a otros contactos" +
                                "enviar notificaciones a estos contactos") y una
                                lista: había que abrir los dos para descubrir a
                                quién le llegaba nada. Ahora la pregunta se
                                contesta sola — quien tiene el rol, lo recibe. */}
                            <Collapse
                                title="Avisos y contactos"
                                subtitle="A quién le llega cada cosa de este partner"
                                summary={resumenAvisos}
                                defaultOpen={avisosSinRepartir}
                            >
                                <div className="space-y-4">
                                    <RepartoResumen contactos={form.contactos_notificacion} form={formParaReparto} />

                                    {/* El aviso solo aparece cuando hay algo que decidir: con dos
                                        o más personas y ninguna repartida, los avisos van todos
                                        al mismo sitio y una de las dos no se entera de lo suyo. */}
                                    {avisosSinRepartir && (
                                        <p className="text-[11px] text-amber-300/80 bg-amber-500/5 border border-amber-500/20 rounded-xl p-2.5 leading-relaxed">
                                            ⚠️ Marca qué recibe cada persona. Mientras no lo hagas, todo
                                            se sigue enviando como hasta ahora.
                                        </p>
                                    )}

                                    {(form.contactos_notificacion || []).map((c, i) => {
                                        const roles = rolesDeContacto(c);
                                        const cargo = (c.cargo || '').toUpperCase();
                                        // Si el CARGO ya lo dice, se ofrece marcarlo de un clic en vez
                                        // de hacerlo teclear otra vez. Lo marca una PERSONA: deducirlo
                                        // solo cambiaría a quién le escribimos sin que nadie lo revise.
                                        const sugerido = !roles.length && (
                                            /COMERCIAL|VENTAS|GESTOR/.test(cargo) ? 'comercial'
                                            : /TECNIC|TÉCNIC|INGENIER/.test(cargo) ? 'tecnico' : null);
                                        return (
                                            <div key={i} className="relative p-4 bg-white/[0.02] border border-white/[0.05] rounded-2xl space-y-3">
                                                {(form.contactos_notificacion.length > 1) && (
                                                    <button type="button" onClick={() => removeContacto(i)} title="Eliminar contacto"
                                                        className="absolute top-2.5 right-2.5 p-1.5 rounded-lg text-white/30 hover:text-red-400 hover:bg-red-500/10 transition-all">
                                                        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" /></svg>
                                                    </button>
                                                )}
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                                    <FI label="Nombre">
                                                        <Inp value={c.nombre} uppercase placeholder="Ej: CARLOS"
                                                            onChange={e => updContacto(i, { nombre: e.target.value })} />
                                                    </FI>
                                                    <FI label="Cargo">
                                                        <Inp value={c.cargo} uppercase placeholder="Ej: COMERCIAL"
                                                            onChange={e => updContacto(i, { cargo: e.target.value })} />
                                                    </FI>
                                                    <FI label="Teléfono">
                                                        <Inp value={c.tlf} placeholder="600 000 000"
                                                            onChange={e => updContacto(i, { tlf: e.target.value })} />
                                                    </FI>
                                                    <FI label="Email">
                                                        <Inp type="email" value={c.email} placeholder="contacto@ejemplo.com"
                                                            onChange={e => updContacto(i, { email: e.target.value.toLowerCase() })} />
                                                    </FI>
                                                </div>

                                                <div className="pt-1 border-t border-white/[0.05]">
                                                    <p className="text-[10px] uppercase tracking-widest font-black text-white/40 mb-2">¿Qué recibe?</p>
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {ROLES_UI.map(rol => (
                                                            <ChipRol key={rol.id} rol={rol} on={roles.includes(rol.id)}
                                                                onClick={() => updContacto(i, {
                                                                    roles: roles.includes(rol.id)
                                                                        ? roles.filter(r => r !== rol.id)
                                                                        : [...roles, rol.id],
                                                                })} />
                                                        ))}
                                                        {roles.length !== ROLES_UI.length && (
                                                            <button type="button"
                                                                onClick={() => updContacto(i, { roles: ROLES_UI.map(r => r.id) })}
                                                                className="text-[11px] font-bold text-white/30 hover:text-brand underline underline-offset-2 transition-colors">
                                                                recibe todo
                                                            </button>
                                                        )}
                                                    </div>
                                                    {/* Una persona marcada SIN teléfono no recibe el WhatsApp,
                                                        que es por donde salen casi todos los avisos. */}
                                                    {!!roles.length && !(c.tlf || '').trim() && (
                                                        <p className="text-[11px] text-amber-300/70 mt-2">
                                                            Sin teléfono solo le llegará el email.
                                                        </p>
                                                    )}
                                                    {sugerido && (
                                                        <button type="button" onClick={() => updContacto(i, { roles: [sugerido] })}
                                                            className="text-[11px] text-white/35 hover:text-brand mt-2 transition-colors">
                                                            Su cargo dice «{cargo}» · marcar como {ROLES_UI.find(r => r.id === sugerido).label} →
                                                        </button>
                                                    )}
                                                </div>
                                            </div>
                                        );
                                    })}

                                    <div className="flex flex-wrap gap-2">
                                        <button type="button" onClick={addContacto}
                                            className="flex-1 min-w-[180px] flex items-center justify-center gap-2 py-2.5 rounded-xl border border-dashed border-white/15 text-white/40 hover:text-brand hover:border-brand/40 hover:bg-brand/5 transition-all text-[11px] font-black uppercase tracking-widest">
                                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M12 4v16m8-8H4" /></svg>
                                            Añadir persona
                                        </button>
                                        {/* Atajo para las fichas vacías (50 de 70 instaladores): el
                                            representante suele ser también el técnico, y teclear
                                            otra vez lo que está tres campos más arriba es la razón
                                            de que nadie rellene esto. */}
                                        {puedeCopiarResponsable && (
                                            <button type="button" onClick={copiarResponsableAContacto}
                                                className="flex-1 min-w-[180px] flex items-center justify-center gap-2 py-2.5 rounded-xl border border-white/10 bg-white/[0.02] text-white/45 hover:text-brand hover:border-brand/40 transition-all text-[11px] font-black uppercase tracking-widest">
                                                Usar a {(form.nombre_responsable || '').split(' ')[0] || 'la persona de contacto'}
                                            </button>
                                        )}
                                    </div>

                                    <p className="text-[11px] text-white/20 leading-relaxed">
                                        Si nadie está marcado para un aviso, se envía al teléfono y al email
                                        generales de la empresa. El <b className="text-white/35">representante legal</b> no
                                        recibe nada por serlo: su nombre es el que se imprime y firma en el CIFO.
                                    </p>
                                </div>
                            </Collapse>

                            {/* ── 2. DIRECCIÓN → plegable */}
                            <Collapse
                                title="Dirección"
                                summary={[form.direccion, form.codigo_postal, form.municipio].filter(Boolean).join(' · ') || 'Sin dirección'}
                            >
                                <DireccionEdit values={form} onChange={upd} />
                            </Collapse>

                            {/* Landing de captación de leads (white-label) — INSTALADOR / DISTRIBUIDOR */}
                            {(form.tipo_empresa === 'INSTALADOR' || form.tipo_empresa === 'DISTRIBUIDOR') && (
                            <Collapse
                                title="Landing de Captación de Leads"
                                subtitle="Enlace propio para redes sociales. Los leads que entren por aquí se registran automáticamente atribuidos a este partner."
                                summary={form.landing_slug
                                    ? `/p/${form.landing_slug}${form.landing_activa ? '' : ' (inactiva)'}`
                                    : 'Sin enlace asignado'}
                            >

                                {/* Enlace (slug) + activación: SOLO ADMIN */}
                                {isAdmin ? (
                                    <div className="space-y-3">
                                        <FI label="Enlace (slug)">
                                            <div className="flex items-stretch rounded-xl border border-white/[0.08] overflow-hidden focus-within:ring-2 focus-within:ring-brand/40 focus-within:border-brand/40 transition-all">
                                                <span className="flex items-center px-3 text-[11px] text-white/30 font-mono bg-white/[0.03] border-r border-white/[0.06] whitespace-nowrap">{landingBase}/p/</span>
                                                <input
                                                    value={form.landing_slug}
                                                    onChange={e => upd({ landing_slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                                                    placeholder="ism"
                                                    style={{ textTransform: 'lowercase' }}
                                                    className="flex-1 min-w-0 bg-bkg-surface px-3 py-2.5 text-white text-sm font-mono placeholder:text-white/20 focus:outline-none"
                                                />
                                            </div>
                                            {!slugValido && (
                                                <p className="text-[10px] text-red-400 font-bold mt-1 uppercase tracking-wider">Mín. 3 caracteres: minúsculas, números y guiones, sin empezar/terminar en guión.</p>
                                            )}
                                        </FI>

                                        <label className={`flex items-center gap-3 ${form.landing_slug && slugValido ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}>
                                            <div className="relative h-5 w-9 shrink-0">
                                                <input type="checkbox" checked={form.landing_activa}
                                                    disabled={!form.landing_slug || !slugValido}
                                                    onChange={e => upd({ landing_activa: e.target.checked })}
                                                    className="sr-only peer" />
                                                <div className="w-full h-full bg-transparent border border-orange-500 rounded-full peer peer-checked:bg-orange-500 peer-checked:after:translate-x-[16px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-4 after:w-4 after:transition-all"></div>
                                            </div>
                                            <div>
                                                <span className="text-[10px] font-black uppercase tracking-widest text-white/40">Landing activa</span>
                                                <p className="text-[9px] text-white/20 -mt-0.5">Si está desactivada, el enlace devuelve 404. Requiere un slug válido.</p>
                                            </div>
                                        </label>
                                    </div>
                                ) : (
                                    <div className="p-3 bg-white/[0.02] border border-white/[0.05] rounded-xl text-[11px] text-white/30">
                                        {form.landing_slug
                                            ? <>Tu enlace: <code className="text-cyan-400 font-mono">{landingBase}/p/{form.landing_slug}</code>{!form.landing_activa && ' (inactivo)'}</>
                                            : 'Brokergy debe asignarte el enlace. Puedes personalizar el branding abajo.'}
                                    </div>
                                )}

                                {/* Branding — editable por el propio partner */}
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                    <FI label="Título de la landing">
                                        <Inp value={form.landing_titulo} onChange={e => upd({ landing_titulo: e.target.value })} placeholder="Calcula tu ayuda para cambiar a aerotermia" className="no-uppercase" />
                                    </FI>
                                    <FI label="Subtítulo">
                                        <Inp value={form.landing_subtitulo} onChange={e => upd({ landing_subtitulo: e.target.value })} placeholder="Subvenciones y ahorro garantizado" className="no-uppercase" />
                                    </FI>
                                    <FI label="Teléfono de contacto (cliente final)">
                                        <Inp value={form.landing_telefono_contacto} onChange={e => upd({ landing_telefono_contacto: e.target.value })} placeholder="600 000 000" />
                                    </FI>
                                    <FI label="Email de contacto (cliente final)">
                                        <Inp type="email" value={form.landing_email_contacto} onChange={e => upd({ landing_email_contacto: e.target.value.toLowerCase() })} placeholder="contacto@empresa.com" />
                                    </FI>
                                    <FI label="Color principal">
                                        <div className="flex items-center gap-2">
                                            <input type="color" value={form.landing_color_primary || '#f59e0b'}
                                                onChange={e => upd({ landing_color_primary: e.target.value })}
                                                className="h-[42px] w-12 shrink-0 rounded-xl bg-bkg-surface border border-white/[0.08] cursor-pointer p-1" />
                                            <Inp value={form.landing_color_primary} onChange={e => upd({ landing_color_primary: e.target.value })} placeholder="#F59E0B" className="font-mono" />
                                        </div>
                                    </FI>
                                </div>
                                <p className="text-[10px] text-white/20">El logotipo de la landing es el mismo logo del partner (arriba). Si dejas un campo vacío, se usa el branding por defecto de Brokergy.</p>
                            </Collapse>
                            )}

                            {/* Escaparate público de instaladores — SOLO ADMIN (consentimiento + curación manual) */}
                            {isAdmin && form.tipo_empresa === 'INSTALADOR' && (
                            <Collapse
                                title="Escaparate de Instaladores"
                                subtitle="Ficha pública en brokergy.es/encuentra-tu-instalador. Al publicar se geolocaliza solo (si falta) y aparece en el mapa. Nunca se muestran datos personales de clientes."
                                summary={(form.visible_marketplace
                                    ? `Publicado · /${form.marketplace_slug || 'sin enlace'}`
                                    : 'No publicado') + (form.oculto_web ? ' · Oculto en brokergy.es' : '')}
                            >

                                {/* Web pública brokergy.es («Encuentra tu instalador»): salen TODOS los
                                    instaladores con obra salvo los marcados aquí, que siguen CONTANDO en
                                    el total. Lo lee scripts/red.mjs de brokergy-web. */}
                                <label className="flex items-center gap-3 cursor-pointer rounded-xl border border-white/[0.08] bg-white/[0.02] px-3 py-2.5">
                                    <div className="relative h-5 w-9 shrink-0">
                                        <input type="checkbox" checked={!form.oculto_web}
                                            onChange={e => upd({ oculto_web: !e.target.checked })}
                                            className="sr-only peer" />
                                        <div className="w-full h-full bg-transparent border border-amber-500 rounded-full peer peer-checked:bg-amber-500 peer-checked:after:translate-x-[16px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-amber-500 after:rounded-full after:h-4 after:w-4 after:transition-all"></div>
                                    </div>
                                    <div>
                                        <span className="text-[10px] font-black uppercase tracking-widest text-white/40">
                                            {form.oculto_web ? 'No sale en la web brokergy.es' : 'Sale en la web brokergy.es'}
                                        </span>
                                        <p className="text-[9px] text-white/20 -mt-0.5">«Encuentra tu instalador». Si lo apagas, no se muestra (ni ficha, ni mapa), pero sigue contando en «trabajamos con más de N instaladores». Se aplica al regenerar la web.</p>
                                    </div>
                                </label>

                                <FI label="Enlace (slug)">
                                    <div className="flex items-stretch rounded-xl border border-white/[0.08] overflow-hidden focus-within:ring-2 focus-within:ring-brand/40 focus-within:border-brand/40 transition-all">
                                        <span className="flex items-center px-3 text-[11px] text-white/30 font-mono bg-white/[0.03] border-r border-white/[0.06] whitespace-nowrap">{marketplaceBase}/</span>
                                        <input
                                            value={form.marketplace_slug}
                                            onChange={e => upd({ marketplace_slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })}
                                            placeholder="mi-empresa"
                                            style={{ textTransform: 'lowercase' }}
                                            className="flex-1 min-w-0 bg-bkg-surface px-3 py-2.5 text-white text-sm font-mono placeholder:text-white/20 focus:outline-none"
                                        />
                                    </div>
                                    {!mktSlugValido && (
                                        <p className="text-[10px] text-red-400 font-bold mt-1 uppercase tracking-wider">Mín. 3 caracteres: minúsculas, números y guiones, sin empezar/terminar en guión.</p>
                                    )}
                                </FI>

                                <label className={`flex items-center gap-3 ${form.marketplace_slug && mktSlugValido ? 'cursor-pointer' : 'opacity-40 cursor-not-allowed'}`}>
                                    <div className="relative h-5 w-9 shrink-0">
                                        <input type="checkbox" checked={form.visible_marketplace}
                                            disabled={!form.marketplace_slug || !mktSlugValido}
                                            onChange={e => upd({ visible_marketplace: e.target.checked })}
                                            className="sr-only peer" />
                                        <div className="w-full h-full bg-transparent border border-amber-500 rounded-full peer peer-checked:bg-amber-500 peer-checked:after:translate-x-[16px] peer-checked:after:bg-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-amber-500 after:rounded-full after:h-4 after:w-4 after:transition-all"></div>
                                    </div>
                                    <div>
                                        <span className="text-[10px] font-black uppercase tracking-widest text-white/40">Publicar en el escaparate</span>
                                        <p className="text-[9px] text-white/20 -mt-0.5">Solo actívalo si el instalador ha dado su consentimiento. Requiere un enlace válido.</p>
                                    </div>
                                </label>

                                <FI label="Descripción pública (opcional)">
                                    <textarea
                                        value={form.descripcion_publica}
                                        onChange={e => upd({ descripcion_publica: e.target.value })}
                                        rows={3}
                                        maxLength={1000}
                                        placeholder="Frase que verá el cliente en la ficha (si la dejas vacía se usa una por defecto)…"
                                        className="w-full bg-bkg-surface rounded-xl px-3 py-2.5 text-white text-sm placeholder:text-white/20 border border-white/[0.08] focus:outline-none focus:ring-2 focus:ring-brand/40 focus:border-brand/40 transition-all resize-none no-uppercase"
                                    />
                                </FI>

                                <FI label="Especialidades (separadas por coma)">
                                    <Inp
                                        value={(form.especialidades || []).join(', ')}
                                        onChange={e => upd({ especialidades: e.target.value.split(',').map(s => s.trim()).filter(Boolean) })}
                                        placeholder="Aerotermia, Reforma energética"
                                        className="no-uppercase"
                                    />
                                </FI>

                                <FI label="Google Place ID (opcional)">
                                    <Inp value={form.google_place_id} onChange={e => upd({ google_place_id: e.target.value.trim() })} placeholder="ChIJ…" className="font-mono" />
                                    <p className="text-[9px] text-white/20 mt-1">Habilita el botón «Escribe una reseña en Google» en la ficha pública.</p>
                                </FI>
                            </Collapse>
                            )}

                            {/* Notas internas — para cualquier tipo de partner (instalador,
                                certificador, S.O., verificador). El partner no las ve. */}
                            {isStaff && (
                            <Collapse
                                title="Notas internas"
                                subtitle="Solo para el equipo de Brokergy: acuerdos, incidencias, avisos. El partner no las ve."
                                summary={form.notas ? form.notas.slice(0, 80) : 'Sin notas'}
                            >
                                <textarea
                                    value={form.notas}
                                    onChange={e => upd({ notas: e.target.value })}
                                    rows={4}
                                    placeholder="Ej.: factura siempre a fin de mes. Contactar con Jesús, no con el técnico."
                                    className="w-full bg-bkg-surface px-3 py-2.5 text-white text-sm rounded-xl border border-white/[0.08] placeholder:text-white/20 focus:outline-none focus:ring-2 focus:ring-brand/40 resize-none normal-case"
                                />
                            </Collapse>
                            )}

                            {/* Contraseña — solo si tiene acceso activo */}
                            {accesoActivo && (
                                <Collapse title="Cambiar Contraseña" summary="Déjalo plegado para no tocarla">
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-4 bg-emerald-500/[0.03] border border-emerald-500/10 rounded-xl">
                                        <FI label="Nueva contraseña (opcional)">
                                            <div className="relative">
                                                <Inp
                                                    type={showNewPwd ? 'text' : 'password'}
                                                    placeholder="Mín. 6 caracteres"
                                                    autoComplete="new-password"
                                                    value={form.usuario_password}
                                                    onChange={e => upd({ usuario_password: e.target.value })}
                                                    className="font-mono pr-9"
                                                />
                                                <button type="button" onClick={() => setShowNewPwd(v => !v)} tabIndex={-1} aria-label={showNewPwd ? 'Ocultar' : 'Mostrar'} className="absolute inset-y-0 right-2.5 flex items-center text-brand/50 hover:text-brand transition-colors">
                                                    {showNewPwd ? (
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg>
                                                    ) : (
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                                    )}
                                                </button>
                                            </div>
                                        </FI>
                                        <FI label="Confirmar contraseña">
                                            <div className="relative">
                                                <Inp
                                                    type={showConfirmPwd ? 'text' : 'password'}
                                                    placeholder="Repetir contraseña"
                                                    autoComplete="new-password"
                                                    value={form.usuario_confirm_password}
                                                    onChange={e => upd({ usuario_confirm_password: e.target.value })}
                                                    className={`font-mono pr-9 ${form.usuario_password && form.usuario_confirm_password && form.usuario_password !== form.usuario_confirm_password ? 'border-red-500/50 focus:ring-red-500/30' : ''}`}
                                                />
                                                <button type="button" onClick={() => setShowConfirmPwd(v => !v)} tabIndex={-1} aria-label={showConfirmPwd ? 'Ocultar' : 'Mostrar'} className="absolute inset-y-0 right-2.5 flex items-center text-brand/50 hover:text-brand transition-colors">
                                                    {showConfirmPwd ? (
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.543 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" /></svg>
                                                    ) : (
                                                        <svg xmlns="http://www.w3.org/2000/svg" className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" /><path strokeLinecap="round" strokeLinejoin="round" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" /></svg>
                                                    )}
                                                </button>
                                            </div>
                                            {form.usuario_password && form.usuario_confirm_password && form.usuario_password !== form.usuario_confirm_password && (
                                                <p className="text-[10px] text-red-400 font-bold mt-1 uppercase tracking-wider">No coinciden</p>
                                            )}
                                        </FI>
                                    </div>
                                </Collapse>
                            )}

                            {/* Guardar y Cancelar viven ARRIBA, en la cabecera fija. */}
                            {!puedeGuardar && (
                                <p className="pt-2 text-[11px] font-bold uppercase tracking-wider text-white/30">
                                    {slugValido ? 'Faltan campos obligatorios (*) para poder guardar' : 'Revisa la URL de la landing'}
                                </p>
                            )}
                        </div>
                    )}
                </div>

                {/* Popup de Confirmación de Asociación */}
                {offerAssocData && (
                    <div className="fixed inset-0 z-[400] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
                        <div className="bg-bkg-deep border border-white/10 rounded-2xl w-full max-w-md p-6 shadow-2xl animate-scale-in">
                            <div className="w-12 h-12 bg-blue-500/10 rounded-xl flex items-center justify-center mb-4">
                                <svg className="w-6 h-6 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                            </div>
                            <h3 className="text-white font-black uppercase tracking-wide mb-2">Instalador Homologado Detectado</h3>
                            <p className="text-sm text-white/60 mb-6 leading-relaxed">
                                Este instalador ya pertenece a la red de Instaladores homologados por <span className="text-white font-bold">BROKERGY</span>. 
                                <br/><br/>
                                ¿Quieres añadirlo a tu red de instaladores de confianza?
                            </p>
                            <div className="flex gap-3">
                                <button
                                    onClick={() => setOfferAssocData(null)}
                                    className="flex-1 px-4 py-2.5 rounded-xl border border-white/10 text-white/40 text-xs font-black uppercase tracking-widest hover:bg-white/5 transition-all"
                                >
                                    No, cancelar
                                </button>
                                <button
                                    onClick={handleConfirmAssociation}
                                    disabled={loading}
                                    className="flex-1 px-4 py-2.5 rounded-xl bg-blue-500 text-white text-xs font-black uppercase tracking-widest hover:bg-blue-600 transition-all shadow-lg shadow-blue-500/20 disabled:opacity-50"
                                >
                                    {loading ? 'VINCULANDO...' : 'SÍ, AÑADIR'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}
            </div>

            <CertificadorResumenModal
                isOpen={showResumenCert}
                onClose={() => setShowResumenCert(false)}
                prescriptorId={p?.id_empresa}
                certificadorNombre={p?.razon_social || p?.acronimo}
            />
        </div>
    );
}
