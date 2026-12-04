import React, { useState, useEffect, useLayoutEffect, useCallback, useMemo, useRef } from 'react';
import axios from 'axios';
import { useAuth } from '../../../context/AuthContext';
import { ComisionistaDeOportunidad } from '../../comisionistas/ComisionistaSelector';
import { ComercialDeObra } from '../../comisionistas/ComercialDeObra';
import { useModal } from '../../../context/ModalContext';
import { CeeModule } from '../components/CeeModule';

import { InstalacionModule } from '../components/InstalacionModule';
import { EquipoInfoModal } from '../components/EquipoInfoModal';
import { LeerPlacasModal } from '../components/LeerPlacasModal';
import { EnvolventeModule } from '../components/EnvolventeModule';
import { SubvencionesModule } from '../components/SubvencionesModule';
import { leerSubvenciones } from '../logic/subvenciones';
import { DocumentacionModule } from '../components/DocumentacionModule';
import { ViaFmPanel } from '../components/ViaFmPanel';
import { ChecklistModule } from '../components/ChecklistModule';
import { EconomicoModule } from '../components/EconomicoModule';
import { ResumenEconomicoExpediente } from '../components/ResumenEconomicoExpediente';
import {
    calculateSavings,
    calculateFinancials,
    calculateRes080,
    calculateRes080FromEmissions,
    calculateRes080Simplificado,
    calculateRes080SimplificadoFromXml,
    calculateHybridization,
    resolveHybridInputs,
    climaScopForzado,
    zoneClimateSeason,
    CLIMA_SCOP,
    BOILER_EFFICIENCIES
} from '../../calculator/logic/calculation';
import { entradasFmClima } from '../../calculator/logic/climaFm';
import { getEmitterTemp } from '../logic/cifoDoc';
import { calculateRes060FC, contextoCalderaFc, tramiteFc, esEmisorAireAire } from '../../calculator/logic/res060fc';
import { calculateRes080FM } from '../../calculator/logic/res080fm';
import { calcCifo } from '../logic/calcCifo';
import { acsComputaAhorro } from '../logic/aerotermiaUnits';
import { entradasFmExpediente } from '../logic/fmExpediente';
import { ceeBaseDocumento } from '../logic/ceeFases';
import { resolveDacs } from '../logic/demandaAcs';
import { deriveTerciarioVars, TERCIARIO_PRECIOS } from '../logic/terciario';
import { CAE_PRECIO_CLIENTE_ANTERIOR, precioSelladoRes080, etaAcsExistente } from '../../calculator/logic/calculation';
import { propuestaGuardada } from '../logic/propuestaGuardada';
import { computeExpedienteFinancials } from '../logic/expedienteFinancials';
import { driveFolderLink } from '../../../utils/driveFolder';
import { SeguimientoModule } from '../components/SeguimientoModule';
import { ComunicacionesCertificador } from '../components/ComunicacionesCertificador';
import { HistorialModal } from '../../../components/HistorialModal';
import RechazoExpedienteModal from '../components/RechazoExpedienteModal';
import EstadoRechazado from '../components/EstadoRechazado';
import { ESTADO_RECHAZADO, esRechazado } from '../logic/rechazoExpediente';
import { IncidenciasModal } from '../components/IncidenciasModal';
import { AnexoFotograficoModal } from '../components/AnexoFotograficoModal';
import { DocsAdminModal } from '../../calculator/components/DocsAdminModal';
import { ClienteDetailModal } from '../../clientes/components/ClienteDetailModal';
import { LoteDetailModal } from '../../lotes/components/LoteDetailModal';
import { PrescriptorDetailModal } from '../../admin/views/PrescriptorDetailModal';
import { FechasPrevistasEjecucion } from '../components/FechasPrevistasEjecucion';
import { LogoEmpresa } from '../../../components/LogoEmpresa';
import SearchableSelect from '../../../components/SearchableSelect';
import { nombrePartner, tipoEmpresaLabel } from '../../../utils/tiposEmpresa';
import { AvisoFotosWhatsapp } from '../../whatsapp/components/AvisoFotosWhatsapp';
import { EnlacesInmueble } from '../../../components/EnlacesInmueble';

// Pausa de inactividad antes de persistir los cambios de "Instalación". Los
// campos de texto emiten en cada pulsación: sin este margen saldría un PUT
// (con su recarga del expediente) por letra tecleada.
const INST_AUTOSAVE_MS = 900;

// Indicador discreto que sustituye al botón "Guardar Datos" en los módulos que
// autoguardan. Ver el modelo C en DocumentacionModule.
function AutoSaveHint({ saving }) {
    return (
        <span className={`flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest transition-colors ${saving ? 'text-orange-400' : 'text-white/25'}`}>
            {saving ? (
                <>
                    <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24">
                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                    </svg>
                    Guardando…
                </>
            ) : (
                <>
                    <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                    </svg>
                    Guardado automático
                </>
            )}
        </span>
    );
}

// ⚠️ Esta lista TIENE que contener todos los estados que escribe el backend.
// El <select> del detalle y el de la lista muestran `expediente.estado`: si el
// valor no está entre las <option>, el navegador pinta la PRIMERA opción, así
// que un expediente en 'REVISADO Y LISTO (FINAL)' aparentaba estar en
// 'PTE. CEE INICIAL' — y encima no se contaba en ningún chip del resumen.
// Fuente de los estados que escribe el servidor: backend/utils/expedienteEstados.js
// (mantener ambas en sintonía, junto con FASES de dashboard/logic/dashboardAgg.js).
export const EXPEDIENTE_ESTADOS = [
    'PTE. CEE INICIAL',
    'EN CERTIFICADOR CEE INICIAL',
    'EN TRABAJO (CEE INICIAL)',
    'PENDIENTE REVISIÓN (INICIAL)',
    'REVISADO Y LISTO (INICIAL)',
    'PTE. FIN OBRA',
    'PTE. CEE FINAL',
    'EN CERTIFICADOR CEE FINAL',
    'EN TRABAJO (CEE FINAL)',
    'PENDIENTE REVISIÓN (FINAL)',
    'REVISADO Y LISTO (FINAL)',
    // Toda la zona de documentación es UN solo estado. 'PTE FIRMA ANEXOS',
    // 'PTE. CIFO BROKERGY' y 'PTE FIRMA CIFO' se han retirado del desplegable:
    // fingían ser fases sucesivas de algo que pasa en paralelo, así que nunca se
    // sabía cuál marcar (en toda la historia se usaron 0, 1 y 1 veces). El detalle
    // de quién tiene qué lo dan las PISTAS del módulo "Barrido · Qué falta".
    'PTE FIN EXPTE',
    // Revisión INTERNA nuestra: lo hemos repasado y falta algo. Va antes de
    // DOC. COMPLETA porque es justo lo que impide darlo por completo.
    'REQUERIMIENTO BROKERGY',
    'DOC. COMPLETA',
    'DOC. COMPLETA APPSHEET',
    'PENDIENTE REVISAR EXPTE',
    'ENVIADO A VERIFICADOR',
    'REQUERIMIENTO VERIFICADOR',
    'PTE. SUBIDA MITECO',
    'SUBIDO A MITECO',
    'REQUERIMIENTO G.A.',
    'CAE EMITIDO – PTE PAGO BROKERGY',
    'PTE. PAGO BROKERGY A CLIENTE',
    'FINALIZADO',
    // Terminal como FINALIZADO, pero es una SALIDA desde cualquier estado, no un
    // paso más: elegirlo abre el modal de rechazo (quién, por qué) en vez de
    // guardarse directo. Ver logic/rechazoExpediente.js.
    'RECHAZADO'
];

// ─── Iconos de los módulos ────────────────────────────────────────────────────
// Fuente única: los pintan la barra de pestañas y la cabecera del módulo abierto,
// así que no se duplican los `d` de los SVG en dos sitios.
const MODULE_ICONS = {
    checklist: ['M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01'],
    seguimiento: ['M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4'],
    cee: ['M9 12l2 2 4-4M7.835 4.697a3.42 3.42 0 001.946-.806 3.42 3.42 0 014.438 0 3.42 3.42 0 001.946.806 3.42 3.42 0 013.138 3.138 3.42 3.42 0 00.806 1.946 3.42 3.42 0 010 4.438 3.42 3.42 0 00-.806 1.946 3.42 3.42 0 01-3.138 3.138 3.42 3.42 0 00-1.946.806 3.42 3.42 0 01-4.438 0 3.42 3.42 0 00-1.946-.806 3.42 3.42 0 01-3.138-3.138 3.42 3.42 0 00-.806-1.946 3.42 3.42 0 010-4.438 3.42 3.42 0 00.806-1.946 3.42 3.42 0 013.138-3.138z'],
    instalacion: [
        'M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z',
        'M15 12a3 3 0 11-6 0 3 3 0 016 0z'
    ],
    envolvente: ['M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4'],
    documentacion: ['M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z'],
    viafm: ['M6 18L18 6M8 8h.01M16 16h.01M9 8a1 1 0 11-2 0 1 1 0 012 0zm8 8a1 1 0 11-2 0 1 1 0 012 0z'],
    economico: ['M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z'],
};

function ModuleIcon({ id, className = 'w-4 h-4' }) {
    const paths = MODULE_ICONS[id] || [];
    return (
        <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor">
            {paths.map((d, i) => (
                <path key={i} strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
            ))}
        </svg>
    );
}

// ─── Barra de pestañas de los módulos ─────────────────────────────────────────
// Va PEGADA arriba (sticky) y es la forma de moverse entre módulos. Con el
// acordeón clásico había que recorrer un módulo entero —Documentación mide varios
// miles de píxeles— solo para alcanzar la cabecera del siguiente o cerrarlo.
// Se queda justo debajo del panel económico: su altura se mide en vivo y viaja en
// la variable CSS --exp-sum-h (0 cuando no hay panel, p. ej. para no-ADMIN).
const ModuleTabs = React.forwardRef(function ModuleTabs({ tabs, active, onSelect }, ref) {
    const handleKeyDown = (e) => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
        e.preventDefault();
        const i = tabs.findIndex(t => t.id === active);
        const delta = e.key === 'ArrowRight' ? 1 : -1;
        const next = tabs[((i < 0 ? 0 : i + delta) + tabs.length) % tabs.length];
        if (next) onSelect(next.id);
    };
    return (
        <div
            ref={ref}
            className="sticky top-14 md:top-[var(--exp-sum-h,0px)] z-[90] scroll-mt-14 md:scroll-mt-[var(--exp-sum-h,0px)] -mx-6 sm:-mx-8 lg:-mx-10 px-6 sm:px-8 lg:px-10 py-2 mb-3 max-md:-mx-3 max-md:px-3 bg-bkg-base/85 backdrop-blur-xl border-y border-white/[0.06]"
        >
            <div
                role="tablist"
                aria-label="Módulos del expediente"
                onKeyDown={handleKeyDown}
                className="flex items-center gap-1.5 overflow-x-auto scrollbar-hide"
            >
                {tabs.map(t => {
                    const isActive = t.id === active;
                    return (
                        <button
                            key={t.id}
                            role="tab"
                            aria-selected={isActive}
                            onClick={() => onSelect(isActive ? null : t.id)}
                            title={isActive ? `${t.full || t.label} (clic para cerrar)` : (t.full || t.label)}
                            className={`shrink-0 flex items-center gap-2 px-3 py-2 rounded-xl border transition-all ${
                                isActive
                                    ? 'bg-brand/15 border-brand/40 text-brand'
                                    : 'bg-white/[0.02] border-white/[0.06] text-white/40 hover:text-white hover:bg-white/[0.06]'
                            }`}
                        >
                            <ModuleIcon id={t.id} className="w-3.5 h-3.5 shrink-0" />
                            <span className="text-[10px] font-black uppercase tracking-widest whitespace-nowrap">{t.label}</span>
                            {t.badge != null && (
                                <span className={`min-w-[16px] h-[16px] px-1 flex items-center justify-center rounded-full text-[9px] font-black ${t.badgeClass || 'bg-white/10 text-white/60'}`}>
                                    {t.badge}
                                </span>
                            )}
                        </button>
                    );
                })}
            </div>
        </div>
    );
});

// ─── Módulo abierto ───────────────────────────────────────────────────────────
// Solo se pinta el módulo activo: los demás viven en la barra de pestañas, no
// como cabeceras apiladas. Su cabecera queda pegada bajo la barra para tener
// siempre a mano las acciones del módulo (Guardar, fechas previstas, cerrar).
function ModuleSection({ id, title, activeSection, onToggle, children, badge, headerAction, leftAction }) {
    const isOpen = activeSection === id;
    if (!isOpen) return null;
    return (
        <div className="border border-white/[0.06] rounded-2xl">
            <div className="sticky top-[calc(3.5rem_+_var(--exp-tabs-h,0px))] md:top-[calc(var(--exp-sum-h,0px)_+_var(--exp-tabs-h,0px))] z-[80] flex items-center bg-bkg-surface/95 backdrop-blur-xl border-b border-white/5 pr-6 rounded-t-2xl transition-all duration-300 max-md:pr-1">
                {leftAction && (
                    <div className="pl-6">
                        {leftAction}
                    </div>
                )}
                <button
                    onClick={() => onToggle(null)}
                    className="flex-1 min-w-0 flex items-center justify-between px-6 py-4 hover:bg-bkg-hover transition-colors text-left rounded-tl-2xl max-md:px-4 max-md:py-3"
                >
                    <div className="flex items-center gap-3 min-w-0 max-md:gap-2">
                        <span className="text-white/50 shrink-0"><ModuleIcon id={id} /></span>
                        <span className="text-sm font-black text-white uppercase tracking-wider max-md:text-[11px] max-md:truncate">{title}</span>
                        {badge && (
                            <span className="text-xs text-brand/80 bg-brand/10 px-2 py-0.5 rounded font-bold shrink-0 max-md:text-[9px]">{badge}</span>
                        )}
                    </div>
                </button>
                {headerAction}
                <button
                    onClick={() => onToggle(null)}
                    className="p-2 text-white/30 hover:text-white transition-colors"
                    title="Cerrar módulo"
                >
                    <svg className="w-4 h-4 rotate-180" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                    </svg>
                </button>
            </div>
            <div className="p-6 max-md:p-3 bg-bkg-base/40 rounded-b-2xl">
                {children}
            </div>
        </div>
    );
}

// ─── Vista de Detalle ─────────────────────────────────────────────────────────
export function ExpedienteDetailView({ expedienteId, onBack, onNavigate, onOpenExpediente, initialFirmarDoc, onClearInitialFirmarDoc }) {
    const { showAlert, showConfirm } = useModal();
    const { user } = useAuth();
    const userRole = (user?.rol || '').toUpperCase();
    const userRoleId = user?.id_rol ? Number(user.id_rol) : null;
    const isCertificador = userRole === 'CERTIFICADOR' || userRoleId === 4;
    const isAdmin = userRole === 'ADMIN' || userRoleId === 1;
    // Equipo interno: opera el expediente (el TRABAJADOR también, sin ver margen).
    const isStaff = isAdmin || userRole === 'TRABAJADOR' || userRoleId === 8;

    const [expediente, setExpediente] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState(null);
    const [saving, setSaving] = useState(false);
    const [saveMsg, setSaveMsg] = useState(null);
    // Módulo abierto. Se recuerda durante la sesión: se trabaja "por tareas"
    // (revisar el CEE de varios expedientes seguidos, firmar documentación…), así
    // que al entrar en el siguiente expediente lo natural es caer en el mismo sitio.
    const [activeSection, setActiveSection] = useState(() => {
        try { return sessionStorage.getItem('brokergy-exp-tab') || 'checklist'; } catch { return 'checklist'; }
    });
    const [certificadores, setCertificadores] = useState([]);
    // Todos los partners: de aquí sale también el PRESCRIPTOR de la oportunidad
    // (de quién viene el expediente) sin pedir su ficha aparte.
    const [partners, setPartners] = useState([]);
    // Asignando el partner a una oportunidad que nació sin él (cabecera).
    const [asignandoPartner, setAsignandoPartner] = useState(false);
    // La FICHA del partner, abierta desde su chip de la cabecera (staff). Se trae
    // ENTERA por id antes de abrirla: el modal hace `setP` con lo que recibe y con
    // media ficha guardaría nulos encima de los datos buenos (ver FirmantesEnvio).
    const [fichaPartner, setFichaPartner] = useState(null);
    const [abriendoPartner, setAbriendoPartner] = useState(false);
    const abrirFichaPartner = async (pres) => {
        if (abriendoPartner || !pres?.id_empresa) return;
        setAbriendoPartner(true);
        try {
            const { data } = await axios.get(`/api/prescriptores/${pres.id_empresa}`);
            if (data?.id_empresa) setFichaPartner(data);
            else throw new Error('ficha vacía');
        } catch {
            // Sin la ficha entera NO se abre (nada de abrirla a medias).
            showAlert('No se ha podido abrir la ficha del partner. Inténtalo en un momento.', 'Ficha del partner', 'warning');
        } finally {
            setAbriendoPartner(false);
        }
    };

    // Estado "Live" para monitorización en tiempo real sin guardar
    const [liveCee, setLiveCee] = useState(null);
    const [liveInst, setLiveInst] = useState(null);
    const [infoEquipo, setInfoEquipo] = useState(false);
    const [leerPlacas, setLeerPlacas] = useState(false);
    const [liveDoc, setLiveDoc] = useState(null);
    // Los datos de la vía FM ya GUARDADOS por su panel (`{ id, datos }`): el cálculo FM
    // los lee de aquí antes que de la copia hidratada, que no se entera de lo que
    // escribe `PUT /:id/via-fm/datos` (el vulnerable × 1,5, los kWh simulados).
    const [viaFmVivo, setViaFmVivo] = useState(null);
    const [liveSeguimiento, setLiveSeguimiento] = useState(null);
    const [showQuickNote, setShowQuickNote] = useState(false);
    const [showIncidencias, setShowIncidencias] = useState(false);
    const [showFotos, setShowFotos] = useState(false);
    const [showClienteModal, setShowClienteModal] = useState(false);
    const [openLoteId, setOpenLoteId] = useState(null);
    const [localPrioridad, setLocalPrioridad] = useState('NORMAL');

    // ─── Deep-link de firma (?exp=…&firmar=cesion) ────────────────────────────
    // Llega desde el aviso de "falta tu firma en el Anexo de Cesión": al abrir el
    // expediente desplegamos Documentación y el módulo lanza solo el popup de
    // Autofirma sobre el documento. Es una orden de un solo uso: se limpia arriba
    // en cuanto se consume para que no vuelva a saltar en el siguiente expediente.
    const [autoFirmarDoc, setAutoFirmarDoc] = useState(null);
    useEffect(() => {
        if (!initialFirmarDoc || !expediente || isCertificador) return;
        setActiveSection('documentacion');
        setAutoFirmarDoc(initialFirmarDoc);
        onClearInitialFirmarDoc?.();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [initialFirmarDoc, expediente?.id, isCertificador]);

    // ─── Autoguardado de "Instalación" (modelo C) ─────────────────────────────
    // El módulo no tiene botón "Guardar": se persiste solo tras una pausa de
    // edición. La referencia de comparación es SIEMPRE el último payload ENVIADO,
    // nunca `expediente.instalacion`: el backend normaliza los strings a MAYÚSCULAS
    // (utils/normalization.js) y el módulo revierte `ccaa`/`tipo_emisor` al leerlos,
    // así que un diff contra lo que devuelve el servidor no se vaciaría jamás y el
    // autoguardado se quedaría en bucle.
    const instSavedRef = useRef(null);      // último `instalacion` dado por persistido
    const instTimerRef = useRef(null);      // temporizador del debounce
    const instHydratingRef = useRef(false); // la siguiente emisión viene de un fetch
    const instReadyRef = useRef(false);     // el módulo ya emitió su línea base

    // Carga de certificadores (utilizado en Header CEE y CeeModule)
    useEffect(() => {
        axios.get('/api/prescriptores')
            .then(res => {
                setPartners(res.data || []);
                const list = (res.data || []).filter(p => p.tipo_empresa === 'CERTIFICADOR' || p.tipo_empresa === 'OTRO');
                setCertificadores(list);
            })
            .catch(err => console.error('Error fetching certificadores:', err));
    }, []);

    const fetchExpediente = useCallback(async (silent = false) => {
        if (!silent) setLoading(true);
        setError(null);
        try {
            const { data } = await axios.get(`/api/expedientes/${expedienteId}`);
            setExpediente(data);
            setLocalPrioridad(data.prioridad || 'NORMAL');
            // Inicializar datos live. La bandera avisa al autoguardado de que la
            // próxima emisión de `liveInst` es una recarga, no una edición.
            instHydratingRef.current = true;
            setLiveCee(data.cee || {});
            setLiveInst(data.instalacion || {});
            setLiveDoc(data.documentacion || {});
            setLiveSeguimiento(data.seguimiento || {});
        } catch (err) {
            setError('No se pudo cargar el expediente.');
        } finally {
            if (!silent) setLoading(false);
        }
    }, [expedienteId]);

    useEffect(() => { fetchExpediente(); }, [fetchExpediente]);

    // Al entrar en un expediente, el contenedor <main> (scroll del layout) puede seguir
    // en la posición donde se dejó la lista — forzamos que la vista empiece arriba.
    const rootRef = useRef(null);
    const scrolledRef = useRef(null);
    useEffect(() => {
        if (!loading && expediente && scrolledRef.current !== expedienteId) {
            scrolledRef.current = expedienteId;
            rootRef.current?.scrollIntoView({ block: 'start' });
        }
    }, [expedienteId, loading, expediente]);

    // ─── Navegación por pestañas ──────────────────────────────────────────────
    // Qué módulos existen para ESTE expediente y ESTE rol. Misma condición que la
    // que decide si se pinta cada <ModuleSection>: si se toca una, tocar la otra.
    const moduleTabs = useMemo(() => {
        const num = expediente?.numero_expediente || '';
        return [
            { id: 'checklist',     label: 'Barrido',       full: 'Barrido · Qué falta',                  show: !isCertificador },
            { id: 'seguimiento',   label: 'Seguimiento',   full: 'Control de Seguimiento',               show: true },
            { id: 'cee',           label: 'CEE',           full: 'Certificado de Eficiencia Energética', show: true },
            { id: 'instalacion',   label: 'Instalación',   full: 'Instalación',                          show: true },
            { id: 'envolvente',    label: 'Envolvente',    full: 'Envolvente',                           show: num.includes('RES080') },
            { id: 'documentacion', label: 'Documentación', full: 'Documentación',                        show: !isCertificador },
            // Vía del factor multiplicador (BOE-A-2026-23367): solo RES060/RES093
            // (también los 26RES060FM_N) y solo el equipo interno (ruta staffOnly).
            { id: 'viafm',         label: 'Vía FM',        full: 'Vía del factor multiplicador',         show: isStaff && (num.includes('RES060') || num.includes('RES080') || num.includes('RES093')) },
            // Bono social y ayudas públicas: lo declara el titular en el Anexo I y
            // de ahí viaja a la solicitud de verificación. Oculto al certificador,
            // que no interviene en esa declaración.
            { id: 'subvenciones',  label: 'Subvenciones',  full: 'Bono social y ayudas públicas',        show: !isCertificador },
            { id: 'economico',     label: 'Económico',     full: 'Datos Económicos',                     show: isAdmin },
        ].filter(t => t.show);
    }, [expediente?.numero_expediente, isCertificador, isAdmin, isStaff]);

    // El módulo recordado de la sesión puede no existir aquí (Envolvente solo en
    // RES080, Económico solo ADMIN…): en ese caso se cae al primero disponible.
    useEffect(() => {
        if (!moduleTabs.length || !activeSection) return;
        if (!moduleTabs.some(t => t.id === activeSection)) setActiveSection(moduleTabs[0].id);
    }, [moduleTabs, activeSection]);

    const tabsAnchorRef = useRef(null);
    const selectSection = useCallback((id) => {
        setActiveSection(id);
        if (!id) return;
        try { sessionStorage.setItem('brokergy-exp-tab', id); } catch (e) { /* navegación privada */ }
        // Volver al principio del módulo recién abierto. El ancla es un div de
        // altura cero JUSTO antes de la barra: hacer scrollIntoView sobre la barra
        // (que es sticky) no movería nada cuando ya está pegada arriba.
        requestAnimationFrame(() => {
            tabsAnchorRef.current?.scrollIntoView({ block: 'start', behavior: 'smooth' });
        });
    }, []);

    // Alturas reales del panel económico y de la barra de pestañas, publicadas como
    // variables CSS para encadenar los `sticky` (barra bajo el panel, cabecera del
    // módulo bajo la barra) sin números mágicos.
    const summaryRef = useRef(null);
    const tabsRef = useRef(null);
    useLayoutEffect(() => {
        const root = rootRef.current;
        if (!root) return;
        const apply = () => {
            root.style.setProperty('--exp-sum-h', `${summaryRef.current?.offsetHeight || 0}px`);
            root.style.setProperty('--exp-tabs-h', `${tabsRef.current?.offsetHeight || 0}px`);
        };
        apply();
        const ro = new ResizeObserver(apply);
        if (summaryRef.current) ro.observe(summaryRef.current);
        if (tabsRef.current) ro.observe(tabsRef.current);
        return () => ro.disconnect();
    }, [loading, expedienteId, activeSection]);

    // `opts.silentOk` omite SOLO el aviso verde de éxito (los errores siempre se
    // ven). Lo usa el autoguardado: ese aviso es un bloque en flujo, y aparecer y
    // desaparecer en cada pausa de tecleo movía el formulario bajo el cursor.
    const handleSave = useCallback(async (patch, opts = {}) => {
        setSaving(true);
        setSaveMsg(null);
        try {
            await axios.put(`/api/expedientes/${expedienteId}`, patch);

            await fetchExpediente(true); // Re-fetch silencioso para no desmontar componentes

            if (!opts.silentOk) setSaveMsg({ type: 'ok', text: 'Guardado correctamente.' });
        } catch (err) {
            setSaveMsg({ type: 'error', text: err.response?.data?.error || 'Error al guardar.' });
        } finally {
            setSaving(false);
            setTimeout(() => {
                setSaveMsg(null);
            }, 2000);
        }
    }, [expedienteId, fetchExpediente]);

    // ── RECHAZADO: elegirlo en el selector no guarda nada todavía; abre el modal.
    // Cancelar lo deja todo como estaba (el <select> es controlado y vuelve solo).
    const [rechazoAbierto, setRechazoAbierto] = useState(false);
    const [reabriendo, setReabriendo] = useState(false);
    const cambiarEstado = useCallback((nuevo) => {
        if (nuevo === ESTADO_RECHAZADO) { setRechazoAbierto(true); return; }
        handleSave({ estado: nuevo });
    }, [handleSave]);
    const confirmarRechazo = useCallback(async (datos) => {
        await axios.post(`/api/expedientes/${expedienteId}/rechazar`, datos);
        setRechazoAbierto(false);
        await fetchExpediente(true);
    }, [expedienteId, fetchExpediente]);
    const reabrir = useCallback(async () => {
        const destino = expediente?.estado_previo_rechazo || 'PTE. CEE INICIAL';
        const ok = await showConfirm(
            `El expediente volverá a «${destino}», el estado en el que estaba al rechazarlo. El rechazo queda en el historial.`,
            'Reabrir expediente'
        );
        if (!ok) return;
        setReabriendo(true);
        try {
            await axios.post(`/api/expedientes/${expedienteId}/reabrir`);
            await fetchExpediente(true);
        } catch (err) {
            showAlert(err.response?.data?.error || 'No se pudo reabrir el expediente.', 'Reabrir', 'error');
        } finally {
            setReabriendo(false);
        }
    }, [expediente?.estado_previo_rechazo, expedienteId, fetchExpediente, showAlert, showConfirm]);

    // Al cambiar de expediente se descarta cualquier guardado en vuelo y se pierde
    // la línea base: el módulo volverá a emitirla al montarse con el nuevo.
    useEffect(() => {
        clearTimeout(instTimerRef.current);
        instSavedRef.current = null;
        instHydratingRef.current = false;
        instReadyRef.current = false;
    }, [expedienteId]);
    useEffect(() => () => clearTimeout(instTimerRef.current), []);

    // Persiste `instalacion` YA, sin esperar al debounce. Para las acciones
    // explícitas (confirmar precio CAE, ahorro verificado): sincroniza la
    // referencia para que el autoguardado no repita el mismo PUT un segundo después.
    const commitInst = useCallback((newInst) => {
        clearTimeout(instTimerRef.current);
        instSavedRef.current = newInst;
        setLiveInst(newInst);
        return handleSave({ instalacion: newInst });
    }, [handleSave]);

    // Autoguardado propiamente dicho. Solo reacciona a ediciones del usuario:
    // las recargas y la primera emisión del módulo únicamente fijan la referencia.
    useEffect(() => {
        if (isCertificador || !expedienteId || !liveInst) return;

        if (instHydratingRef.current) {
            instHydratingRef.current = false;
            instSavedRef.current = liveInst;
            return;
        }
        // Primera emisión del módulo: trae sus valores por defecto y normalizados
        // (`tipo_emisor` en minúsculas, `ccaa` con el casing del <select>…). Es la
        // línea base, no una edición — guardarla escribiría en CADA apertura.
        if (!instReadyRef.current) {
            instReadyRef.current = true;
            instSavedRef.current = liveInst;
            return;
        }
        if (JSON.stringify(liveInst) === JSON.stringify(instSavedRef.current)) return;

        const snapshot = liveInst;
        clearTimeout(instTimerRef.current);
        instTimerRef.current = setTimeout(() => {
            instSavedRef.current = snapshot;
            handleSave({ instalacion: snapshot }, { silentOk: true });
        }, INST_AUTOSAVE_MS);
    }, [liveInst, isCertificador, expedienteId, handleSave]);

    // ─── Abrir la carpeta LOCAL de Windows (solo ADMIN) ───────────────────────
    // Los navegadores bloquean abrir rutas file:// directamente desde una web, así
    // que: el backend reconstruye la ruta local (espejo de Drive para escritorio) y
    // lanzamos el protocolo personalizado "brokergylocal:" (registrado una vez con
    // brokergylocal_setup.reg → handler .vbs vía wscript, SIN consola). Abre el
    // Explorador directamente, sin modal. La ruta se copia al portapapeles en
    // silencio como respaldo. El path va en base64url (con padding '=') para evitar
    // problemas de espacios/acentos/barras en la URL del protocolo.
    const [localPathLoading, setLocalPathLoading] = useState(false);
    const handleOpenLocalFolder = useCallback(async () => {
        try {
            setLocalPathLoading(true);
            const { data } = await axios.get(`/api/expedientes/${expedienteId}/local-path`);
            const path = data?.path;
            if (!path) { showAlert('No se pudo obtener la ruta local del expediente.', 'Carpeta local', 'error'); return; }

            // Respaldo silencioso: copiar la ruta al portapapeles
            try { await navigator.clipboard.writeText(path); } catch (e) { /* contexto no seguro */ }

            // Abrir el Explorador vía protocolo brokergylocal: (directo, sin modal)
            const b64url = btoa(unescape(encodeURIComponent(path)))
                .replace(/\+/g, '-').replace(/\//g, '_');
            const a = document.createElement('a');
            a.href = `brokergylocal:${b64url}`;
            a.style.display = 'none';
            document.body.appendChild(a);
            a.click();
            a.remove();
        } catch (err) {
            const msg = err?.response?.data?.error || 'No se pudo resolver la ruta local.';
            showAlert(msg, 'Carpeta local', 'error');
        } finally {
            setLocalPathLoading(false);
        }
    }, [expedienteId, showAlert]);

    const handlePrioridadChange = async (newPrio) => {
        setLocalPrioridad(newPrio);
        try {
            await axios.patch(`/api/expedientes/${expedienteId}/prioridad`, { prioridad: newPrio });
        } catch (err) {
            console.error('[prioridad]', err.message);
        }
    };

    const handleCeeSave = useCallback((ceePatch) => {
        // Al guardar CEE, también persistimos las fechas en Documentación.
        // Devolvemos la promise para que CeeModule pueda esperar antes de notificar al certificador.
        const patch = {
            ...ceePatch,
            documentacion: {
                ...liveDoc,
                fecha_visita_cee_inicial: ceePatch.cee.fecha_visita_cee_inicial || liveDoc?.fecha_visita_cee_inicial,
                fecha_firma_cee_inicial: ceePatch.cee.fecha_firma_cee_inicial || liveDoc?.fecha_firma_cee_inicial,
                fecha_visita_cee_final: ceePatch.cee.fecha_visita_cee_final || liveDoc?.fecha_visita_cee_final,
                fecha_firma_cee_final: ceePatch.cee.fecha_firma_cee_final || liveDoc?.fecha_firma_cee_final,
            }
        };
        return handleSave(patch);
    }, [handleSave, liveDoc]);

    const handleCeeLiveUpdate = useCallback((newCee) => {
        setLiveCee(newCee);
        // Sincronizar fechas con Documentación si vienen del XML
        setLiveDoc(prev => ({
            ...prev,
            fecha_visita_cee_inicial: newCee.fecha_visita_cee_inicial || prev?.fecha_visita_cee_inicial,
            fecha_firma_cee_inicial: newCee.fecha_firma_cee_inicial || prev?.fecha_firma_cee_inicial,
            fecha_visita_cee_final: newCee.fecha_visita_cee_final || prev?.fecha_visita_cee_final,
            fecha_firma_cee_final: newCee.fecha_firma_cee_final || prev?.fecha_firma_cee_final,
        }));
    }, []);

    // Acepta un objeto con varias claves (`{ fecha_registro_cee_inicial, cee_inicial,
    // estado }`) y las reparte en UN ÚNICO guardado. Admite también la forma antigua
    // (key, value) por compatibilidad con las llamadas sueltas que aún existen.
    //
    // Es importante que sea un solo PUT: si se lanzan varios, cada uno se construye
    // desde la misma copia del expediente y se pisan entre sí.
    const handleCeeAutoStatus = useCallback((keyOrPatch, value) => {
        const patch = typeof keyOrPatch === 'object' && keyOrPatch !== null
            ? keyOrPatch
            : { [keyOrPatch]: value };

        const cambios = {};
        const seguimiento = {};
        const documentacion = {};

        for (const [key, val] of Object.entries(patch)) {
            if (key === 'estado') cambios.estado = val;
            // Bandera de control del PUT (no es un campo del expediente): decide si el
            // backend manda el aviso de "registro presentado" al staff. Ver el popup de
            // notificación en CeeDocumentsGrid.
            else if (key === 'notify_staff') cambios.notify_staff = val;
            // Claves fecha_* van a documentacion (ej: fecha_registro_cee_inicial).
            // Esto garantiza que los flags cee_ini/fin_registro_ok de la vista SQL
            // sean correctos.
            else if (key.startsWith('fecha_')) documentacion[key] = val;
            else seguimiento[key] = val;
        }

        if (Object.keys(seguimiento).length) {
            cambios.seguimiento = { ...expediente?.seguimiento, ...seguimiento };
        }
        if (Object.keys(documentacion).length) {
            cambios.documentacion = { ...expediente?.documentacion, ...documentacion };
        }

        if (Object.keys(cambios).length) handleSave(cambios);
    }, [handleSave, expediente?.seguimiento, expediente?.documentacion]);

    const handleQuickNoteSave = async (text) => {
        try {
            const usuarioName = user.rol_nombre === 'ADMIN' 
                ? 'ADMINISTRADOR' 
                : (user.acronimo || user.razon_social || 'PARTNER');

            const newEntry = {
                id: Date.now().toString() + '_quick',
                tipo: 'comentario',
                texto: text,
                fecha: new Date().toISOString(),
                usuario: usuarioName
            };

            const docObj = expediente.documentacion || {};
            const hist = docObj.historial || [];
            
            await handleSave({
                documentacion: {
                    ...docObj,
                    historial: [...hist, newEntry]
                }
            });
            setShowQuickNote(false);
        } catch (err) {
            console.error('Error saving quick note:', err);
        }
    };

    const [showProgramSelect, setShowProgramSelect] = useState(false);

    const handleMigrateProgram = async (targetProgram) => {
        const confirmed = await showConfirm(
            `¿Estás seguro de que deseas cambiar este expediente a ${targetProgram}?\n\nEste proceso:\n1. Generará un NUEVO número de expediente oficial.\n2. RENOMBRARÁ la carpeta en Google Drive.\n3. ACTUALIZARÁ la ficha técnica (hibridación/reforma) en la calculadora.`,
            'Cambiar Programa',
            'warning'
        );
        
        if (!confirmed) return;
        
        try {
            setSaving(true);
            const { data } = await axios.patch(`/api/expedientes/${expedienteId}/regenerar-numero`, { targetProgram });
            if (data.success) {
                await fetchExpediente();
                setShowProgramSelect(false);
                showAlert('El expediente ha sido migrado correctamente al nuevo programa.', 'Migración Exitosa', 'success');
            }
        } catch (err) {
            showAlert('Error al migrar programa: ' + (err.response?.data?.error || err.message), 'Error de Migración', 'error');
        } finally {
            setSaving(false);
        }
    };

    // ─── Autosave se ha desactivado para Instalación/Económico por petición del usuario (ahora manual) ───

    // Modelo del CATÁLOGO de la bomba, solo cuando la vigente va en clima MEDIO en una
    // zona cálida: la vía FM necesita su SCOP CÁLIDO (logic/climaFm.js).
    const instClima = liveInst || expediente?.instalacion || null;
    const zonaClima = expediente?.oportunidades?.datos_calculo?.zona || expediente?.oportunidades?.datos_calculo?.inputs?.zona || null;
    const idModeloFm = climaScopForzado(instClima || {}) === CLIMA_SCOP.MEDIO && zoneClimateSeason(zonaClima) === CLIMA_SCOP.CALIDO
        ? (instClima?.aerotermia_cal?.aerotermia_db_id ?? null)
        : null;
    const [modeloFm, setModeloFm] = useState(null);
    useEffect(() => {
        if (idModeloFm == null) { setModeloFm(null); return undefined; }
        let vivo = true;
        axios.get(`/api/aerotermia/${idModeloFm}`)
            .then((r) => { if (vivo) setModeloFm(r.data || null); })
            .catch(() => { if (vivo) setModeloFm(null); });
        return () => { vivo = false; };
    }, [idModeloFm]);

    // ─── Cálculo de resultados económicos en tiempo real ──────────────────────
    const calcResults = useMemo(() => {
        if (!expediente || !expediente.oportunidades) return null;
        
        const op = expediente.oportunidades;
        let ficha = op.ficha || 'RES060';
        
        if (expediente.numero_expediente && expediente.numero_expediente.includes('RES080')) {
            ficha = 'RES080';
        } else if (expediente.numero_expediente && expediente.numero_expediente.includes('RES093')) {
            ficha = 'RES093';
        } else if (expediente.numero_expediente && expediente.numero_expediente.includes('TER173')) {
            ficha = 'TER173';
        } else if (expediente.numero_expediente && expediente.numero_expediente.includes('TER100')) {
            ficha = 'TER100';
        }
        
        // PRIORIZAR ESTADO LIVE SOBRE EL DEL OBJETO EXPEDIENTE PERSISTIDO
        const cee = liveCee || expediente.cee || {};
        const inst = liveInst || expediente.instalacion || {};
        const opInputs = op.datos_calculo?.inputs || {};

        let savings = null;
        // Vía del factor multiplicador (RES060_FM / RES09x_FM): cálculo paralelo con
        // las variables REALES del expediente. Se rellena en la rama RES060/RES093.
        let res060fcRaw = null;
        let res060fcCtx = null;

        if (ficha === 'RES060' || ficha === 'RES093') {
            // Elegir el CEE que corresponde: si el CEE FINAL ya está cargado, su demanda
            // y superficie son las definitivas y mandan sobre el inicial (los documentos
            // —CIFO, fichas RES— ya usan el final, así que el panel debe reflejar el mismo).
            // Mientras no haya final, el inicial da el ahorro estimado.
            const { base: ceeBase } = ceeBaseDocumento(cee);
            const superficie = parseFloat(ceeBase.superficieHabitable) || parseFloat(op.datos_calculo?.surface) || 0;
            const q_net_heating = (parseFloat(ceeBase.demandaCalefaccion) || 0) * superficie || parseFloat(op.datos_calculo?.Q_net) || 0;

            // Demanda de ACS según el modo elegido (xml del CEE / CTE / manual).
            // Fuente única: logic/demandaAcs.js — la comparten los documentos y el backend.
            const dacs = resolveDacs(cee, ceeBase, { demandAcsFallback: op.datos_calculo?.demand_acs }).value;

            if (superficie > 0 && q_net_heating > 0) {
                const boilerEffId = inst.caldera_antigua_cal?.rendimiento_id || 'default';
                const boilerEffValue = BOILER_EFFICIENCIES.find(b => b.id === boilerEffId)?.value || 0.65;
                const scopHeating = parseFloat(inst.aerotermia_cal?.scop) || 3.2;
                const scopAcs = inst.misma_aerotermia_acs ? scopHeating : (parseFloat(inst.aerotermia_acs?.scop) || 2.5);
                // LOGICA HIBRIDACION
                let cb = 1;
                let hybridRes = null;
                const calcInputs = op.datos_calculo?.inputs || {};
                // El toggle explícito (activado/desactivado por el usuario) manda sobre el default de la ficha.
                // Solo si no hay toggle explícito guardado, RES093 activa hibridación por defecto.
                const hibridActive = (inst.hibridacion ?? calcInputs.hibridacion) ?? (ficha === 'RES093');
                if (hibridActive) {
                    hybridRes = calculateHybridization({
                        demandAnnual: q_net_heating,
                        zone: op.datos_calculo?.zona || 'D3',
                        ...resolveHybridInputs(inst, calcInputs, op.datos_calculo?.zona)
                    });
                    cb = hybridRes.cb;
                }

                // Fuente única (aerotermiaUnits.js): el mismo criterio que aplica el
                // backend al generar el CIFO, para que el ahorro no difiera.
                const changeAcsFlag = acsComputaAhorro(inst);

                savings = calculateSavings({
                    q_net_heating,
                    dacs: inst.cambio_acs !== false ? dacs : 0,
                    boilerEff: boilerEffValue,
                    acsEff: etaAcsExistente(inst, boilerEffValue).value,
                    scopHeating,
                    scopAcs,
                    cb,
                    changeAcs: changeAcsFlag
                });

                // ── Vía del FACTOR MULTIPLICADOR (Resolución publicada) con las variables reales ──
                // RES060_FM, o la RES09x_FM de la zona si hibrida. D_cal y S del CEE
                // POSTERIOR (el final; sin él, el inicial), mismo η y SCOP, sin tope de CEF,
                // y los avisos de elegibilidad con las fechas de la obra y la tramitación.
                const tipoFC = opInputs.tipo || (opInputs.housing_type === 'flat' ? 'piso' : 'unifamiliar');
                const fechasObra = calcCifo(liveDoc || expediente.documentacion || {});
                // Consumidor VULNERABLE (fichas -S, × 1,5): lo marca el alta con lo que
                // declaró el cliente al aceptar, o el equipo en la pestaña «Vía FM».
                const datosFmVia = (viaFmVivo?.id === expediente.id ? viaFmVivo.datos : null)
                    || (liveDoc || expediente.documentacion || {}).via_fm || {};
                // Por la FM, la calefacción en el clima de la ZONA aunque la vigente vaya en medio.
                const zonaFm = op.datos_calculo?.zona || opInputs.zona || cee.cee_inicial?.zonaClimatica;
                const fmClima = entradasFmClima({
                    src: { ...inst, hibridacion: hibridActive },
                    zona: zonaFm,
                    scopHeating,
                    hibridacion: hybridRes ? { coverage: hybridRes.coverage, refPower: hybridRes.refPower, cb: hybridRes.cb } : null,
                    hybridInputs: resolveHybridInputs(inst, calcInputs, op.datos_calculo?.zona),
                    demandAnnual: q_net_heating,
                    modelo: modeloFm && String(modeloFm.id) === String(inst.aerotermia_cal?.aerotermia_db_id) ? modeloFm : null,
                    temp: getEmitterTemp(inst.tipo_emisor),
                    metodoCal: inst.aerotermia_cal?.metodo_scop || 'ficha',
                });
                res060fcRaw = calculateRes060FC({
                    provinciaCode: opInputs.provincia || opInputs.provinceCode,
                    anio: opInputs.anio || op.datos_calculo?.anio,
                    tipo: tipoFC,
                    bloque: String(opInputs.tipoInmueble || '').toLowerCase() === 'bloque',
                    zona: op.datos_calculo?.zona || opInputs.zona || cee.cee_inicial?.zonaClimatica,
                    superficie,
                    boilerEff: boilerEffValue,
                    boilerId: boilerEffId,
                    scopHeating: fmClima.scopHeating,
                    scopAcs,
                    changeAcs: changeAcsFlag,
                    // Un bloque que solo cambia el ACS no entra en el FM (y no cuenta la calefacción).
                    changeHeating: inst.cambio_calefaccion !== false,
                    qCalefaccion: q_net_heating,
                    ceeFinal: cee.cee_final,
                    ceeInicial: cee.cee_inicial,
                    hibridacion: fmClima.hibridacion,
                    vulnerable: datosFmVia.vulnerable === true,
                    // La potencia solo rebaja la prudente si la caldera se QUEDA (doc. 3.b).
                    calderaQueda: datosFmVia.caldera_retirada === false,
                    // Lo mismo que `fmExpediente.js` (CIFO del servidor): el η del ACS
                    // existente, la potencia de la bomba y la temporada de su SCOP.
                    ...entradasFmExpediente({ inst, opInputs, calcInputs, zona: zonaFm, boilerEffValue, fmClima }),
                    contexto: {
                        ...contextoCalderaFc(opInputs, boilerEffId),
                        climaFm: fmClima.clima,
                        ceeFinal: cee.cee_final,
                        inicioObra: fechasObra.inicio,
                        finObra: fechasObra.fin,
                        tramite: tramiteFc(expediente.estado, expediente.lote_id),
                        aireAire: esEmisorAireAire(inst.tipo_emisor),
                    },
                });
                // Contexto para el popup de desglose (mismas unidades que la calculadora).
                res060fcCtx = { scopHeating: fmClima.scopHeating, scopAcs, changeAcs: changeAcsFlag, dacs };
            }
        } else if (ficha === 'TER100' || ficha === 'TER173') {
            // TERCIARIO: el ahorro se desglosa en AE_C (calefacción), AE_ACS y AE_CAP
            // (piscina), y la actuación puede alcanzar solo uno de los tres. En TER173
            // esa suma va además ponderada por el C_b (hibridación en paralelo). Toda
            // la derivación vive en logic/terciario.js, la misma que usan el CIFO, las
            // fichas oficiales y el backend.
            const ter = deriveTerciarioVars({ ...expediente, cee, instalacion: inst });
            if (ter.savingsKwh > 0) {
                savings = { ...ter.savings, terciario: ter };
            }
        } else if (ficha === 'RES080') {
            // Caso RES080: emisiones manuales (sin .xml) o XML Inicial vs Final.
            // El backend puede guardar cee_source en MAYÚSCULAS → comparar en minúsculas.
            const ceeSourceManual = String(cee.cee_source || '').toLowerCase() === 'manual';
            // Método SIMPLIFICADO: ahorro por VECTOR energético (consumo eléctrico / otros
            // combustibles), el único aplicable cuando un mismo uso mezcla dos generadores
            // de combustibles distintos. Mismo gotcha de MAYÚSCULAS que cee_source.
            const esSimplificado = String(cee.metodo_ahorro || '').toLowerCase() === 'simplificado';
            let res080 = null;
            if (ceeSourceManual && esSimplificado && cee.emisiones_manual) {
                const em = cee.emisiones_manual;
                const supFallback = cee.superficie_manual || op.datos_calculo?.surface;
                res080 = calculateRes080Simplificado({
                    emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
                    emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
                    combOtrosIni: cee.comb_otros_inicial,
                    combOtrosFin: cee.comb_otros_final,
                    superficieInicial: cee.superficie_manual_inicial || supFallback,
                    superficieFinal: cee.superficie_manual_final || cee.superficie_manual_inicial || supFallback
                });
            } else if (ceeSourceManual && cee.emisiones_manual) {
                const em = cee.emisiones_manual;
                const supFallback = cee.superficie_manual || op.datos_calculo?.surface;
                res080 = calculateRes080FromEmissions({
                    emiAcsIni: em.acs_ini, emiAcsFin: em.acs_fin,
                    emiCalIni: em.cal_ini, emiCalFin: em.cal_fin,
                    emiRefIni: em.ref_ini, emiRefFin: em.ref_fin,
                    combAcsInicial: cee.comb_acs_inicial,
                    combAcsFinal: cee.comb_acs_final,
                    combCalefaccionInicial: cee.comb_cal_inicial,
                    combCalefaccionFinal: cee.comb_cal_final,
                    combRefrigeracionInicial: cee.comb_ref_inicial,
                    combRefrigeracionFinal: cee.comb_ref_final,
                    superficieInicial: cee.superficie_manual_inicial || supFallback,
                    superficieFinal: cee.superficie_manual_final || cee.superficie_manual_inicial || supFallback,
                    // Con placas en algún CEE, sin la fotovoltaica (calculation.js, autoconsumoDeEmisiones).
                    emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
                    emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
                    combOtrosIni: cee.comb_otros_inicial, combOtrosFin: cee.comb_otros_final,
                });
            } else if (cee.cee_inicial && cee.cee_final && esSimplificado) {
                // Con los dos .xml el simplificado sale exacto: el reparto por vector lo
                // publica el propio certificado (<EmisionesCO2><ConsumoElectrico>/<ConsumoOtros>).
                res080 = calculateRes080SimplificadoFromXml({
                    xmlInicial: cee.cee_inicial,
                    xmlFinal: cee.cee_final,
                    xmlTextoInicial: cee.xml_inicial,
                    xmlTextoFinal: cee.xml_final,
                    combOtrosIni: cee.comb_otros_inicial,
                    combOtrosFin: cee.comb_otros_final,
                    superficieCustom: cee.superficie_custom
                });
            } else if (cee.cee_inicial && cee.cee_final) {
                res080 = calculateRes080({
                    xmlInicial: cee.cee_inicial,
                    xmlFinal: cee.cee_final,
                    xmlTextoInicial: cee.xml_inicial,
                    xmlTextoFinal: cee.xml_final,
                    combAcsInicial: cee.comb_acs_inicial,
                    combAcsFinal: cee.comb_acs_final,
                    combCalefaccionInicial: cee.comb_cal_inicial,
                    combCalefaccionFinal: cee.comb_cal_final,
                    combRefrigeracionInicial: cee.comb_ref_inicial,
                    combRefrigeracionFinal: cee.comb_ref_final,
                    superficieCustom: cee.superficie_custom
                });
            }
            if (res080) {
                savings = {
                    ...res080,
                    savingsKwh: res080.ahorroEnergiaFinalTotal // Normalizar nombre para Anexo A
                };
                // ── Vía FM del RES080 (RES080_FM): el MISMO ahorro × el cociente de los
                // CEE simulados (logic/res080fm.js). Va por el mismo hueco que la
                // RES060_FM, así que el Económico, el panel «Vía FM» y el Convenio FM
                // lo leen igual. Los simulados: sus kWh, de `documentacion.via_fm`;
                // sin ellos, estimados desde el previo y el posterior (y lo dice).
                const datosFm = (viaFmVivo?.id === expediente.id ? viaFmVivo.datos : null)
                    || (liveDoc || expediente.documentacion || {}).via_fm || {};
                const fechasObra = calcCifo(liveDoc || expediente.documentacion || {});
                res060fcRaw = calculateRes080FM({
                    res080,
                    ceeInicial: cee.cee_inicial,
                    ceeFinal: cee.cee_final,
                    efSimBC: datosFm.ef_sim_bc,
                    efSimRest: datosFm.ef_sim_rest,
                    tipo: opInputs.tipo || (opInputs.housing_type === 'flat' ? 'piso' : 'unifamiliar'),
                    bloque: String(opInputs.tipoInmueble || '').toLowerCase() === 'bloque',
                    contexto: {
                        ...contextoCalderaFc(opInputs, inst.caldera_antigua_cal?.rendimiento_id),
                        inicioObra: fechasObra.inicio,
                        finObra: fechasObra.fin,
                        tramite: tramiteFc(expediente.estado, expediente.lote_id),
                    },
                });
            }
        }

        if (!savings) return null;

        // 4. Ejecutar Cálculo Financiero (Bono CAE, IRPF, etc.)
        // El sector TERCIARIO (TER100 · TER173) tiene por titular una empresa o un
        // autónomo, así que no aplica ni la deducción de IRPF por obras en vivienda ni
        // la tributación del bono CAE como ganancia patrimonial (ambas son de personas
        // físicas).
        const esTerciario = ficha === 'TER100' || ficha === 'TER173';
        const overrides = inst.economico_override || {};
        // OJO: estos dos respaldos los usan TODAS las fichas, no solo el terciario.
        // El del terciario puede ser ya el precio nuevo (no hay expedientes TER
        // anteriores); el del resto tiene que seguir siendo el ANTERIOR, o un
        // expediente ya firmado cambiaría de bono porque hoy cambie la tarifa.
        // En un RES080 manda el precio de la opción REFORMA (calculation.js,
        // `precioSelladoRes080`); sin él, el sello general, como hasta ahora.
        const caePriceClientBase = overrides.cae_client_rate
            ?? ((ficha === 'RES080' ? precioSelladoRes080(opInputs) : parseFloat(opInputs.cae_client_rate))
                || (esTerciario ? TERCIARIO_PRECIOS.cliente : CAE_PRECIO_CLIENTE_ANTERIOR.estandar));
        const caePriceSOBase = overrides.cae_so_rate ?? (parseFloat(opInputs.cae_so_rate) || TERCIARIO_PRECIOS.sujetoObligado);
        const includeCommission = overrides.include_commission ?? !!opInputs.include_commission;
        const discountCertificates = overrides.discount_certificates ?? !!opInputs.discount_certificates;
        const includeLegalization = overrides.include_legalization ?? !!opInputs.include_legalization;
        const legalizationMode = overrides.legalization_mode ?? opInputs.legalization_mode ?? 'client';
        const certificatesCost = overrides.certificates_cost ?? opInputs.certificates_cost ?? 250;
        const presupuesto = overrides.presupuesto ?? (parseFloat(opInputs.presupuesto || opInputs.importe_total) || 0);

        // Argumentos económicos comunes (todo menos el VOLUMEN de ahorro, que puede
        // ser el ESTIMADO del CEE o el VERIFICADO por el verificador — ver abajo).
        const finArgs = {
            presupuesto,
            caePriceClient: caePriceClientBase,
            caePriceSO: caePriceSOBase,
            caePricePrescriptor: includeCommission ? (parseFloat(overrides.cae_prescriptor_rate ?? opInputs.caePricePrescriptor ?? opInputs.cae_prescriptor_rate) || 0) : 0,
            prescriptorMode: overrides.cae_prescriptor_mode ?? opInputs.cae_prescriptor_mode ?? opInputs.prescriptorMode ?? 'brokergy',
            tipo: opInputs.housing_type === 'flat' ? 'piso' : 'unifamiliar',
            participation: parseFloat(opInputs.irpf_participation) || 100,
            numOwners: parseInt(opInputs.irpf_num_owners) || 1,
            discountCertificates,
            certificatesCost,
            includeLegalization,
            legalizationMode,
            includeIrpf: !esTerciario,
            aplicarIrpfCae: !esTerciario,
            ...(esTerciario ? { titularType: 'empresa' } : {})
        };

        // Economía ESTIMADA (dinámica): se calcula con el ahorro del CEE, exactamente
        // como hasta ahora. Es read-only y se recalcula si cambia el CEE / SCOP / etc.
        const financials = calculateFinancials({ ...finArgs, savingsKwh: savings.savingsKwh || 0 });

        // ── Ahorro VERIFICADO (verificador, p. ej. Marwen) ───────────────────────
        // Campo MANUAL e independiente. NO sustituye al estimado: es un dato aparte
        // que persiste y sobre el que se calcula el pago real al cliente y el margen.
        const verif = inst.verificacion || {};
        const verifRaw = verif.ahorro_verificado_kwh;
        const ahorroVerificadoKwh = (verifRaw !== null && verifRaw !== undefined && verifRaw !== '')
            ? (parseFloat(verifRaw) || 0)
            : null;
        const financialsVerificado = ahorroVerificadoKwh != null
            ? calculateFinancials({ ...finArgs, savingsKwh: ahorroVerificadoKwh })
            : null;

        // ── Financieros de la ficha RES060FC (mismas reglas que el estimado) ──
        // Solo si hay cálculo válido (provincia disponible + Anexo IV con dato).
        let financialsRes060FC = null;
        if (res060fcRaw && res060fcRaw.cae > 0) {
            // La vía FM con SU precio si la oportunidad lo selló (`cae_client_rate_fm`,
            // solo cuando difiere del general); si no, el mismo que la vigente.
            // En un RES080 la vía FM va al precio de la REFORMA, que ya trae `finArgs`.
            const precioFmSellado = ficha === 'RES080' ? 0 : (parseFloat(opInputs.cae_client_rate_fm) || 0);
            financialsRes060FC = calculateFinancials({
                ...finArgs,
                ...(precioFmSellado > 0 ? { caePriceClient: precioFmSellado } : {}),
                savingsKwh: res060fcRaw.cae,
            });
        }

        return {
            ...savings,
            ...financials,
            // Guardar para uso en UI
            profit_neto: financials.profitBrokergy,
            // ── Verificación de ahorro (campo manual, mostrado junto al estimado) ──
            savingsKwhVerificado: ahorroVerificadoKwh,
            caeBonusVerificado: financialsVerificado ? financialsVerificado.caeBonus : null,
            profitBrokergyVerificado: financialsVerificado ? financialsVerificado.profitBrokergy : null,
            // ── Ficha RES060FC (propuesta de nueva normativa) ──
            res060fc: res060fcRaw,
            financialsRes060FC,
            res060fcInputs: res060fcCtx ? {
                scopHeating: res060fcCtx.scopHeating,
                scopAcs: res060fcCtx.scopAcs,
                changeAcs: res060fcCtx.changeAcs,
                dacs: res060fcCtx.dacs,
                caePriceClient: finArgs.caePriceClient,
            } : (res060fcRaw?.ficha === 'RES080_FM'
                // RES080_FM: va al precio de la opción RES080, el del Económico.
                ? { caePriceClient: finArgs.caePriceClient, caePriceClientRes080: finArgs.caePriceClient }
                : null),
        };
    }, [expediente, liveCee, liveInst, liveDoc, modeloFm, viaFmVivo]);

    // Mientras no haya CEE cargado el expediente no tiene ahorro propio, pero SÍ
    // hereda como supuesto la economía que se le presentó al cliente en la
    // oportunidad. Sirve para saber de qué ahorro disponemos antes de arrancar.
    //
    // Se toman los importes GUARDADOS, sin recalcular: los expedientes migrados de
    // AppSheet no traen `cae_client_rate` en inputs (su precio pactado real fue de
    // 52 a 80 €/MWh), así que un recálculo caería al default de 95 €/MWh e inflaría
    // la ayuda al cliente y el margen. Mismo criterio que la lista de expedientes
    // (`expedienteFinancials.estimadoGuardado`).
    //
    // Alimenta SOLO el panel de resumen. Los documentos oficiales (Anexo I, fichas
    // RES, CIFO) siguen recibiendo `calcResults`, para que ninguno pueda emitirse
    // con un ahorro supuesto en lugar del real del CEE.
    const resumenResults = useMemo(() => {
        if (calcResults) return calcResults;
        // En un RES080 la rama que se aceptó es la de la reforma, no la de solo
        // aerotermia: la elige propuestaGuardada.js (fuente única con el listado).
        const { financials: opFin, savings: opSav, savingsKwh: heredadoRaw } = propuestaGuardada(
            expediente?.oportunidades,
            (expediente?.numero_expediente || '').includes('RES080')
        );
        const heredadoKwh = parseFloat(heredadoRaw);
        if (!(heredadoKwh > 0)) return null;
        // Los financials antiguos no guardaban `finalPriceClient`; se deriva del
        // CAE pagado y el ahorro para no pintar un precio de 0 €/MWh.
        const precioImplicito = opFin.caeBonus > 0 ? opFin.caeBonus / (heredadoKwh / 1000) : 0;
        // El VERIFICADO sí se enseña: con él se le paga, y es la MISMA cuenta que leen
        // el formulario de cobro y la remesa (expedienteFinancials, rama sin CEE).
        const fv = computeExpedienteFinancials(expediente);
        const pactado = parseFloat(expediente?.instalacion?.economico_override?.cae_client_rate);
        return {
            ...opSav,
            ...opFin,
            savingsKwh: heredadoKwh,
            finalPriceClient: pactado > 0 ? pactado : (opFin.finalPriceClient ?? precioImplicito),
            profit_neto: opFin.profitBrokergy ?? 0,
            ahorroHeredado: true,
            savingsKwhVerificado: fv.savingsKwhVerificado,
            caeBonusVerificado: fv.caeVerificado,
            profitBrokergyVerificado: fv.profitVerificado
        };
    }, [calcResults, expediente]);

    const assignedCertificador = useMemo(() => {
        const id = liveCee?.certificador_id || expediente?.cee?.certificador_id;
        if (!id) return null;
        return (certificadores || []).find(c => String(c.id_empresa) === String(id));
    }, [liveCee, expediente, certificadores]);

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-screen">
                <div className="text-white/30 text-sm">Cargando expediente...</div>
            </div>
        );
    }

    if (error || !expediente) {
        return (
            <div className="p-8">
                <button onClick={onBack} className="text-white/40 hover:text-white text-sm mb-4 flex items-center gap-2">
                    <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                    </svg>
                    Volver
                </button>
                <p className="text-red-400">{error || 'Expediente no encontrado.'}</p>
            </div>
        );
    }

    const op = expediente.oportunidades || {};
    const cliente = expediente.clientes || {};

    // Incidencias detectadas (control de calidad — solo ADMIN). Viven en documentacion.incidencias[].
    const incidenciasList = expediente.documentacion?.incidencias || [];
    const incidenciasAbiertas = incidenciasList.filter(i => i.estado !== 'SUBSANADA').length;
    const incidenciasGraves = incidenciasList.filter(i => i.estado !== 'SUBSANADA' && i.severidad === 'GRAVE').length;

    // Detección robusta de programa basada en el Nº DE EXPEDIENTE (La verdad absoluta del programa)
    const numero = expediente.numero_expediente || '';
    const isHybrid = numero.includes('RES093');
    const isReforma = numero.includes('RES080');
    // Sector TERCIARIO (hoteles, residencias, gimnasios…), con el ahorro desglosado en
    // calefacción/ACS/piscina: TER100 sustituye la caldera y TER173 la hibrida.
    const isTer100 = numero.includes('TER100');
    const isTer173 = numero.includes('TER173');
    const isTerciario = isTer100 || isTer173;
    const isSustitucion = numero.includes('RES060');
    
    const opInputs = op.datos_calculo?.inputs || {};
    const opCalcResult = op.datos_calculo?.result || {};
    // La carpeta ha vivido en cuatro claves distintas de datos_calculo según la época:
    // se resuelven todas y el enlace se compone del id cuando no está guardado
    // (utils/driveFolder.js). Gatear solo por `datos_calculo.drive_folder_link` dejaba
    // sin botones "Drive" y "Carpeta Local" a expedientes cuya carpeta sí existe.
    const driveLink = driveFolderLink(op);

    // Propuesta económica original que se presentó al cliente en la oportunidad.
    // Estructura canónica: result.savings.* + result.financials.* (con fallback a campos planos),
    // salvo en un RES080, donde la rama aceptada es la de la reforma (propuestaGuardada.js).
    // Se pasa al resumen económico para compararla de un vistazo con los datos vivos del expediente.
    const proposalResults = (() => {
        const { financials: fin, savingsKwh: savKwh } = propuestaGuardada(op, isReforma);
        if (!opCalcResult.financials && !opCalcResult.financialsRes080 && !opCalcResult.savings && opCalcResult.caeBonus === undefined) return null;
        return {
            savingsKwh: savKwh ?? opCalcResult.savingsKwh ?? 0,
            caeBonus: fin.caeBonus ?? opCalcResult.caeBonus ?? 0,
            finalPriceClient: fin.finalPriceClient ?? opCalcResult.finalPriceClient ?? 0,
            profitBrokergy: fin.profitBrokergy ?? opCalcResult.profitBrokergy ?? 0,
        };
    })();

    return (
        <div ref={rootRef} className="p-6 sm:p-8 lg:p-10 min-h-full max-md:pb-24 max-md:px-3 max-md:pt-3">
            {/* Panel de Resumen Económico Sticky (Solo RES060) — ARRIBA DEL TODO.
                Va como primer elemento y con -mt para quedar pegado al borde superior;
                sticky top-0 lo mantiene fijo al hacer scroll. Importes = SOLO ADMIN. */}
            {resumenResults && isAdmin && (
                <div ref={summaryRef} className="sticky top-0 z-[100] -mt-6 sm:-mt-8 lg:-mt-10 -mx-6 sm:-mx-8 lg:-mx-10 px-6 sm:px-8 lg:px-10 py-3 md:py-2 bg-bkg-base/60 backdrop-blur-xl border-b border-white/[0.05] mb-6 md:mb-4 shadow-2xl max-md:fixed max-md:bottom-0 max-md:inset-x-0 max-md:top-auto max-md:mt-0 max-md:mx-0 max-md:px-3 max-md:py-2 max-md:mb-0 max-md:border-0 max-md:bg-transparent max-md:backdrop-blur-none max-md:shadow-none max-md:rounded-none">
                    <ResumenEconomicoExpediente
                        results={resumenResults}
                        proposal={proposalResults}
                        onLivePrice={(newPrice) => {
                            // Reflejo en vivo (sin persistir) mientras se edita el precio
                            // arriba: actualiza el cálculo y el módulo "Datos Económicos".
                            setLiveInst(prev => ({
                                ...(prev || {}),
                                economico_override: {
                                    ...(prev?.economico_override || {}),
                                    cae_client_rate: newPrice
                                }
                            }));
                        }}
                        onUpdatePrice={(newPrice) => {
                            // Confirmar = persistir en el expediente.
                            const base = liveInst || expediente.instalacion || {};
                            commitInst({
                                ...base,
                                economico_override: {
                                    ...(base.economico_override || {}),
                                    cae_client_rate: newPrice
                                }
                            });
                        }}
                        onLiveVerified={(val) => {
                            // Reflejo en vivo (sin persistir) del ahorro verificado mientras
                            // se edita: recalcula pago al cliente y margen al momento. El dato
                            // se introduce en kWh (= CAEs), tal cual lo da el verificador.
                            const kwh = (val === null || val === '' || isNaN(val)) ? null : Math.round(parseFloat(val));
                            setLiveInst(prev => {
                                const base = prev || expediente.instalacion || {};
                                return {
                                    ...base,
                                    verificacion: { ...(base.verificacion || {}), ahorro_verificado_kwh: kwh }
                                };
                            });
                        }}
                        onUpdateVerified={(val) => {
                            // Confirmar = persistir el ahorro VERIFICADO (campo manual e
                            // independiente del estimado), en kWh. Fuente del dato: verificador (Marwen).
                            const base = liveInst || expediente.instalacion || {};
                            const prevVerif = base.verificacion || {};
                            const kwh = (val === null || val === '' || isNaN(val)) ? null : Math.round(parseFloat(val));
                            commitInst({
                                ...base,
                                verificacion: {
                                    ...prevVerif,
                                    ahorro_verificado_kwh: kwh,
                                    fuente: 'MARWEN',
                                    fecha: new Date().toISOString(),
                                    registrado_por: user?.email || user?.nombre || null
                                }
                            });
                        }}
                    />
                </div>
            )}

            {/* Aviso de incidencias abiertas (solo ADMIN) */}
            {isAdmin && incidenciasAbiertas > 0 && (
                <button
                    onClick={() => setShowIncidencias(true)}
                    className={`w-full mb-4 flex items-center justify-between gap-3 px-4 py-3 rounded-xl border text-left transition-all ${
                        incidenciasGraves > 0
                            ? 'bg-red-500/10 border-red-500/40 shadow-[0_0_14px_rgba(239,68,68,0.25)] hover:bg-red-500/15'
                            : 'bg-amber-500/10 border-amber-500/40 shadow-[0_0_14px_rgba(245,158,11,0.18)] hover:bg-amber-500/15'
                    }`}
                >
                    <span className="flex items-center gap-3">
                        <svg className={`w-5 h-5 shrink-0 ${incidenciasGraves > 0 ? 'text-red-500 drop-shadow-[0_0_6px_rgba(239,68,68,0.85)]' : 'text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.7)]'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                        </svg>
                        <span className={`text-sm font-bold ${incidenciasGraves > 0 ? 'text-red-300' : 'text-amber-300'}`}>
                            {incidenciasGraves > 0
                                ? `${incidenciasGraves} incidencia${incidenciasGraves === 1 ? '' : 's'} GRAVE${incidenciasGraves === 1 ? '' : 'S'} sin subsanar`
                                : `${incidenciasAbiertas} incidencia${incidenciasAbiertas === 1 ? '' : 's'} leve${incidenciasAbiertas === 1 ? '' : 's'} pendiente${incidenciasAbiertas === 1 ? '' : 's'}`}
                            {incidenciasGraves > 0 && incidenciasAbiertas - incidenciasGraves > 0 && ` (+${incidenciasAbiertas - incidenciasGraves} leve${incidenciasAbiertas - incidenciasGraves === 1 ? '' : 's'})`}
                        </span>
                    </span>
                    <span className={`text-[10px] font-black uppercase tracking-widest px-3 py-1.5 rounded-lg border ${incidenciasGraves > 0 ? 'text-red-400 bg-red-500/15 border-red-500/40' : 'text-amber-400 bg-amber-500/15 border-amber-500/40'}`}>
                        Ver / Corregir
                    </span>
                </button>
            )}

            {/* Header / breadcrumb */}
            <div className="flex items-start justify-between gap-4 mb-4 flex-wrap">
                <div>
                    <button
                        onClick={onBack}
                        className="flex items-center gap-2 text-white/40 hover:text-white transition-colors group mb-3 max-md:py-2 max-md:-my-1"
                    >
                        <svg className="w-4 h-4 group-hover:-translate-x-1 transition-transform" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M10 19l-7-7m0 0l7-7m-7 7h18" />
                        </svg>
                        <span className="text-xs font-bold uppercase tracking-widest">Expedientes</span>
                    </button>

                    <div className="flex items-center gap-3 flex-wrap max-md:gap-2 max-md:w-full max-md:min-w-0">
                        {/* "Expediente" es redundante en un móvil: ya se ve dónde estás y
                            se come una línea entera del titular. */}
                        <h1 className="text-2xl font-black text-white uppercase tracking-tight max-md:hidden">
                            Expediente
                        </h1>
                        <span className="font-mono text-brand font-bold text-lg max-md:w-full max-md:text-sm max-md:leading-tight break-words min-w-0">
                            {expediente.numero_expediente || expediente.id_oportunidad_ref || op.id_oportunidad || '—'}
                            {cliente && (
                                <span className="max-md:hidden">
                                    {` - ${cliente.nombre_razon_social} ${cliente.apellidos || ''}`.toUpperCase()}
                                </span>
                            )}
                        </span>

                         {/* Selector de Estado Global */}
                         <div className="flex items-center gap-2 bg-white/[0.03] p-1 rounded-xl border border-white/[0.06] shadow-xl ml-2 max-md:ml-0 max-md:w-full max-md:min-w-0">
                              <div className="pl-3 text-white/20">
                                 <svg className="w-3 h-3" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                     <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                 </svg>
                              </div>
                              {esRechazado(expediente) ? (
                              <EstadoRechazado
                                 expediente={expediente}
                                 onReabrir={reabrir}
                                 reabriendo={reabriendo}
                                 puedeReabrir={isStaff}
                                 className="pr-1"
                              />
                              ) : (
                              <select
                                 value={expediente.estado || 'PTE. CEE INICIAL'}
                                 onChange={(e) => cambiarEstado(e.target.value)}
                                 className={`bg-transparent text-[10px] font-black uppercase tracking-widest focus:outline-none pr-4 py-1.5 appearance-none cursor-pointer transition-colors max-md:flex-1 max-md:min-w-0 max-md:w-full max-md:truncate ${
                                     expediente.estado === 'FINALIZADO' ? 'text-emerald-400' : 
                                     expediente.estado?.includes('REQUERIMIENTO') ? 'text-red-400' : 'text-brand'
                                 }`}
                              >
                                 {/* Red de seguridad: si el servidor escribe un estado que esta
                                     lista todavía no conoce, lo pintamos igualmente en vez de
                                     dejar que el <select> caiga a su primera opción y mienta. */}
                                 {expediente.estado && !EXPEDIENTE_ESTADOS.includes(expediente.estado) && (
                                     <option value={expediente.estado} className="bg-bkg-deep text-white">
                                         {expediente.estado}
                                     </option>
                                 )}
                                 {EXPEDIENTE_ESTADOS
                                     // Rechazar es cosa del equipo interno (la ruta es staffOnly).
                                     .filter(st => st !== ESTADO_RECHAZADO || isStaff)
                                     .map(st => (
                                     <option key={st} value={st} className="bg-bkg-deep text-white">
                                         {st}
                                     </option>
                                 ))}
                              </select>
                              )}
                         </div>
                         {rechazoAbierto && (
                            <RechazoExpedienteModal
                                expediente={expediente}
                                onCancel={() => setRechazoAbierto(false)}
                                onConfirm={confirmarRechazo}
                            />
                         )}

                         {/* Lote: chip clicable que abre el modal del lote */}
                         {expediente.lote && (
                            <button
                                type="button"
                                onClick={() => setOpenLoteId(expediente.lote.id)}
                                className="flex items-center gap-3 bg-white/[0.03] px-3 py-1.5 rounded-xl border border-white/[0.06] shadow-lg hover:bg-white/[0.06] hover:border-brand/30 transition-all group"
                                title="Ver lote"
                            >
                                <div className="text-left">
                                    <p className="text-[8px] uppercase tracking-widest font-black text-white/30">Lote</p>
                                    <p className="text-[11px] font-black text-white whitespace-nowrap group-hover:text-brand transition-colors">
                                        {expediente.lote.codigo || 'BORRADOR'}
                                        <span className="text-white/40 font-bold"> · {expediente.lote.estado}</span>
                                    </p>
                                </div>
                                <div className="h-6 w-px bg-white/10" />
                                <div className="text-left">
                                    <p className="text-[8px] uppercase tracking-widest font-black text-white/30">S.O. / Verificador</p>
                                    <p className="text-[11px] text-white/70 whitespace-nowrap">
                                        {expediente.lote.sujeto_obligado ? (expediente.lote.sujeto_obligado.acronimo || expediente.lote.sujeto_obligado.razon_social) : '—'}
                                        {' · '}
                                        {expediente.lote.verificador ? (expediente.lote.verificador.acronimo || expediente.lote.verificador.razon_social) : '—'}
                                    </p>
                                </div>
                            </button>
                         )}

                         {/* Botón de Nota Rápida. Abre el historial de la OPORTUNIDAD, que es
                             comercial (propuestas, importes): el certificador no lo ve, y el
                             backend ya no le sirve una oportunidad que no es suya. */}
                         {!isCertificador && (
                         <button
                            onClick={() => setShowQuickNote(true)}
                            className="p-2.5 rounded-xl bg-white/[0.03] border border-white/[0.06] text-white/30 hover:text-brand hover:border-brand/30 hover:bg-brand/5 transition-all shadow-lg group"
                            title="Añadir nota rápida"
                         >
                            <svg className="w-4 h-4 transition-transform group-hover:scale-110" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 8h10M7 12h4m1 8l-4-4H5a2 2 0 01-2-2V6a2 2 0 012-2h14a2 2 0 012 2v8a2 2 0 01-2 2h-3l-4 4z" />
                            </svg>
                         </button>
                         )}

                         {/* Botón de Incidencias (solo ADMIN). Rojo neón + badge si hay abiertas. */}
                         {isAdmin && (
                            <button
                               onClick={() => setShowIncidencias(true)}
                               className={`relative p-2.5 rounded-xl border transition-all shadow-lg group ${
                                   incidenciasGraves > 0
                                       ? 'bg-red-500/10 border-red-500/40 text-red-500 drop-shadow-[0_0_6px_rgba(239,68,68,0.85)] hover:bg-red-500/20'
                                       : incidenciasAbiertas > 0
                                           ? 'bg-amber-500/10 border-amber-500/40 text-amber-400 drop-shadow-[0_0_6px_rgba(245,158,11,0.7)] hover:bg-amber-500/20'
                                           : 'bg-white/[0.03] border-white/[0.06] text-white/30 hover:text-red-400 hover:border-red-500/30 hover:bg-red-500/5'
                               }`}
                               title={incidenciasAbiertas > 0 ? `${incidenciasAbiertas} incidencia(s) abierta(s)${incidenciasGraves > 0 ? ` · ${incidenciasGraves} grave(s)` : ''}` : 'Incidencias del expediente'}
                            >
                               <svg className="w-4 h-4 transition-transform group-hover:scale-110" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                   <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                               </svg>
                               {incidenciasAbiertas > 0 && (
                                   <span className={`absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center rounded-full text-white text-[10px] font-black ${
                                       incidenciasGraves > 0
                                           ? 'bg-red-500 shadow-[0_0_8px_rgba(239,68,68,0.9)]'
                                           : 'bg-amber-500 shadow-[0_0_8px_rgba(245,158,11,0.85)]'
                                   }`}>
                                       {incidenciasAbiertas}
                                   </span>
                               )}
                            </button>
                         )}

                        <div className="relative">
                            <button 
                                onClick={() => isAdmin && setShowProgramSelect(!showProgramSelect)}
                                className={`flex items-center gap-1 transition-all group ${isAdmin ? 'cursor-pointer' : 'cursor-default'}`}
                            >
                                {isHybrid ? (
                                    <span className="text-[10px] font-black text-indigo-400 bg-indigo-400/10 px-2.5 py-1 rounded uppercase tracking-wider border border-indigo-400/20 group-hover:border-indigo-400/40">RES093 — Hibridación</span>
                                ) : isReforma ? (
                                    <span className="text-[10px] font-black text-emerald-400 bg-emerald-400/10 px-2.5 py-1 rounded uppercase tracking-wider border border-emerald-500/20 group-hover:border-emerald-500/40">RES080 — Reforma</span>
                                ) : isTer173 ? (
                                    <span className="text-[10px] font-black text-cyan-400 bg-cyan-400/10 px-2.5 py-1 rounded uppercase tracking-wider border border-cyan-400/20 group-hover:border-cyan-400/40">TER173 — Hibridación terciario</span>
                                ) : isTer100 ? (
                                    <span className="text-[10px] font-black text-cyan-400 bg-cyan-400/10 px-2.5 py-1 rounded uppercase tracking-wider border border-cyan-400/20 group-hover:border-cyan-400/40">TER100 — Terciario</span>
                                ) : (
                                    <span className="text-[10px] font-black text-brand/80 bg-brand/10 px-2.5 py-1 rounded uppercase tracking-wider border border-brand/20 group-hover:border-brand/40">RES060 — Sustitución</span>
                                )}
                                
                                {user?.rol === 'ADMIN' && (
                                    <svg className={`w-3 h-3 text-white/20 group-hover:text-white/40 transition-transform ${showProgramSelect ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M19 9l-7 7-7-7" />
                                    </svg>
                                )}
                            </button>

                            {showProgramSelect && (
                                <>
                                    <div className="fixed inset-0 z-[110]" onClick={() => setShowProgramSelect(false)} />
                                    <div className="absolute top-full left-0 mt-2 w-64 bg-bkg-deep border border-white/10 rounded-xl shadow-2xl z-[120] overflow-hidden animate-in fade-in zoom-in duration-200">
                                        <div className="p-2 border-b border-white/5 bg-white/5">
                                            <p className="text-[10px] font-black text-white/30 uppercase tracking-widest px-2 py-1">Cambiar Programa a:</p>
                                        </div>
                                        <button 
                                            onClick={() => handleMigrateProgram('RES060')}
                                            className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 text-left transition-colors"
                                        >
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-brand uppercase tracking-wider">RES060</span>
                                                <span className="text-[10px] text-white/40 uppercase font-black">Sustitución Estándar</span>
                                            </div>
                                            {!isHybrid && !isReforma && !isTerciario && <div className="w-1.5 h-1.5 bg-brand rounded-full" />}
                                        </button>
                                        <button 
                                            onClick={() => handleMigrateProgram('RES080')}
                                            className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 text-left border-t border-white/5 transition-colors"
                                        >
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-emerald-400 uppercase tracking-wider">RES080</span>
                                                <span className="text-[10px] text-white/40 uppercase font-black">Reforma Energética</span>
                                            </div>
                                            {isReforma && <div className="w-1.5 h-1.5 bg-emerald-400 rounded-full" />}
                                        </button>
                                        <button 
                                            onClick={() => handleMigrateProgram('RES093')}
                                            className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 text-left border-t border-white/5 transition-colors"
                                        >
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-indigo-400 uppercase tracking-wider">RES093</span>
                                                <span className="text-[10px] text-white/40 uppercase font-black">Hibridación</span>
                                            </div>
                                            {isHybrid && <div className="w-1.5 h-1.5 bg-indigo-400 rounded-full" />}
                                        </button>
                                        <button
                                            onClick={() => handleMigrateProgram('TER100')}
                                            className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 text-left border-t border-white/5 transition-colors"
                                        >
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-cyan-400 uppercase tracking-wider">TER100</span>
                                                <span className="text-[10px] text-white/40 uppercase font-black">Terciario · sustitución (Calefacción · ACS · Piscina)</span>
                                            </div>
                                            {isTer100 && <div className="w-1.5 h-1.5 bg-cyan-400 rounded-full" />}
                                        </button>
                                        <button
                                            onClick={() => handleMigrateProgram('TER173')}
                                            className="w-full flex items-center justify-between px-4 py-3 hover:bg-white/5 text-left border-t border-white/5 transition-colors"
                                        >
                                            <div className="flex flex-col">
                                                <span className="text-xs font-bold text-cyan-400 uppercase tracking-wider">TER173</span>
                                                <span className="text-[10px] text-white/40 uppercase font-black">Terciario · hibridación (zona D1-D3)</span>
                                            </div>
                                            {isTer173 && <div className="w-1.5 h-1.5 bg-cyan-400 rounded-full" />}
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>

                    <div className="flex flex-col gap-1 mt-2">
                        {/* Nombre del Cliente */}
                        <div className="flex items-center gap-2 flex-wrap">
                            <button
                                onClick={() => !isCertificador && setShowClienteModal(true)}
                                className={`text-white transition-colors text-base font-black text-left ${isCertificador ? 'cursor-default' : 'hover:text-brand'}`}
                                title={isCertificador ? '' : 'Ver / editar ficha de cliente'}
                            >
                                {cliente.nombre_razon_social}
                                {cliente.apellidos && ` ${cliente.apellidos}`}
                            </button>
                            
                            {!isCertificador && (
                                <div className="flex items-center gap-2">
                                    <span className="text-white/20 text-xs">·</span>
                                    <button 
                                        onClick={() => !isCertificador && onNavigate?.('oportunidades', op, expediente.id)}
                                        className={`text-white/40 transition-colors text-xs font-mono font-bold ${isCertificador ? 'cursor-default' : 'hover:text-brand'}`}
                                        title={isCertificador ? '' : 'Ir a oportunidad'}
                                    >
                                        {op.id_oportunidad || 'OP—'}
                                        {op.referencia_cliente && (
                                            <span className="max-md:hidden">{` · ${op.referencia_cliente}`}</span>
                                        )}
                                    </button>
                                    <span className="text-white/20 text-xs">·</span>
                                    <span className="text-white/30 text-[10px] font-black uppercase tracking-wider">
                                        Creado: {expediente.created_at ? new Date(expediente.created_at).toLocaleDateString('es-ES') : '—'}
                                    </span>
                                </div>
                            )}

                            {/* Dónde está: la ficha del Catastro y la dirección de la vivienda en
                                Google Maps, los mismos iconos que en clientes. También para el
                                certificador, que es quien va a la visita. Sin dato, sin botón. */}
                            <EnlacesInmueble
                                soloIconos
                                rc={op.ref_catastral || opInputs.ref_catastral || opInputs.rc || expediente.instalacion?.ref_catastral || null}
                                direccion={(() => {
                                    // La dirección del Catastro ya suele traer CP y municipio
                                    // («… 02600 VILLARROBLEDO (ALBACETE)»): solo se añade lo que
                                    // falta, y la provincia si es un nombre y no su código («02»).
                                    const calle = String(opInputs.direccion || opInputs.address || '').trim();
                                    const muni = opInputs.municipio || cliente.municipio || '';
                                    const prov = opInputs.provincia || cliente.provincia || '';
                                    const tiene = (t) => t && calle.toUpperCase().includes(String(t).toUpperCase());
                                    return [
                                        calle,
                                        !tiene(muni) && [opInputs.cp || cliente.codigo_postal, muni].filter(Boolean).join(' '),
                                        !/^\d+$/.test(String(prov).trim()) && !tiene(prov) && prov,
                                    ].filter(Boolean).join(', ') || null;
                                })()}
                                className="ml-1"
                            />
                        </div>

                        {/* Dirección Housing (Vivienda) */}
                        <p className="text-[11px] text-white/50 font-bold uppercase tracking-widest leading-none mt-1">
                            {`${opInputs.direccion || opInputs.address || 'DIRECCIÓN NO DEFINIDA'}, ${opInputs.cp || cliente.codigo_postal || ''}, ${opInputs.municipio || cliente.municipio || ''} (${opInputs.provincia || cliente.provincia || ''})`.toUpperCase()}
                        </p>

                        {/* Contacto y DNI */}
                        <div className="flex items-center gap-4 flex-wrap mt-0.5">
                            {cliente.tlf && (
                                <span className="text-white/40 text-[11px] font-bold flex items-center gap-1.5">
                                    <svg className="w-3 h-3 text-brand/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 5a2 2 0 012-2h3.28a1 1 0 01.948.684l1.498 4.493a1 1 0 01-.502 1.21l-2.257 1.13a11.042 11.042 0 005.516 5.516l1.13-2.257a1 1 0 011.21-.502l4.493 1.498a1 1 0 01.684.949V19a2 2 0 01-2 2h-1C9.716 21 3 14.284 3 6V5z" />
                                    </svg>
                                    {cliente.tlf}
                                </span>
                            )}
                            {cliente.email && (
                                <span className="text-white/40 text-[11px] font-bold flex items-center gap-1.5">
                                    <svg className="w-3 h-3 text-brand/60" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" />
                                    </svg>
                                    {cliente.email}
                                </span>
                            )}
                            {cliente.dni && (
                                <span className="text-white/20 text-[10px] font-black uppercase tracking-widest leading-none">
                                    DNI: {cliente.dni}
                                </span>
                            )}
                        </div>
                    </div>
                </div>

                <div className="flex items-center gap-3 flex-wrap max-md:w-full">
                    {/* De quién viene: el prescriptor (partner) de la oportunidad, arriba a
                        la derecha y con el mismo chip que la oportunidad, para verlo de un
                        vistazo. Sin partner, «Directo». */}
                    {!isCertificador && (() => {
                        const pres = op.prescriptor_id
                            ? partners.find(p => String(p.id_empresa) === String(op.prescriptor_id))
                            : null;
                        if (op.prescriptor_id && !pres) return null; // la lista aún no ha llegado
                        // Sin partner y con permiso: en su sitio, un desplegable con buscador
                        // para ponérselo. Va por la MISMA ruta que el panel de oportunidades
                        // (`/asignar`, staffOnly) y escribe en la oportunidad, que es de donde
                        // lo leen el listado, los avisos al instalador y la propuesta.
                        if (!pres && isStaff && op.id_oportunidad) {
                            const opciones = partners
                                .filter(p => !['SUJETO_OBLIGADO', 'VERIFICADOR'].includes(String(p.tipo_empresa || '').toUpperCase()))
                                .map(p => {
                                    const { titulo, sub } = nombrePartner(p);
                                    return {
                                        value: p.id_empresa,
                                        label: titulo,
                                        sublabel: [tipoEmpresaLabel(p.tipo_empresa), sub].filter(Boolean).join(' · '),
                                        logo: p.logo_empresa,
                                        acronimo: p.acronimo,
                                    };
                                })
                                .sort((a, b) => a.label.localeCompare(b.label, 'es'));
                            const asignar = async (idEmpresa) => {
                                if (!idEmpresa || asignandoPartner) return;
                                const elegido = partners.find(p => String(p.id_empresa) === String(idEmpresa));
                                const nombre = elegido ? (elegido.acronimo || elegido.razon_social || nombrePartner(elegido).titulo) : 'BROKERGY';
                                setAsignandoPartner(true);
                                try {
                                    await axios.patch(`/api/oportunidades/${op.id_oportunidad}/asignar`, {
                                        prescriptor_id: idEmpresa,
                                        prescriptor_name: nombre,
                                    });
                                    setExpediente(prev => prev ? {
                                        ...prev,
                                        oportunidades: { ...(prev.oportunidades || {}), prescriptor_id: idEmpresa, prescriptor: nombre },
                                    } : prev);
                                } catch (err) {
                                    console.error('[Expediente] Error asignando partner:', err);
                                    showAlert('No se ha podido asignar el partner. Inténtalo de nuevo.', 'Error', 'error');
                                } finally {
                                    setAsignandoPartner(false);
                                }
                            };
                            return (
                                <div className="w-[260px] max-md:w-full" title="La oportunidad no tiene partner: elige de quién viene">
                                    <SearchableSelect
                                        value=""
                                        onChange={asignar}
                                        options={opciones}
                                        placeholder={asignandoPartner ? 'Asignando…' : 'Sin partner · asignar…'}
                                        searchPlaceholder="Buscar partner…"
                                        disabled={asignandoPartner}
                                        portal
                                        triggerClassName="!py-1.5 !text-xs !rounded-full !border-violet-500/30 !bg-violet-500/5"
                                    />
                                </div>
                            );
                        }
                        if (!pres) {
                            return (
                                <span
                                    className="flex items-center gap-2 px-3 py-1 rounded-full border border-white/10 bg-white/[0.03]"
                                    title="La oportunidad no tiene partner: cliente directo de BROKERGY"
                                >
                                    <span className="flex flex-col leading-tight">
                                        <span className="text-[8px] font-bold text-white/30 uppercase tracking-widest">Partner</span>
                                        <span className="text-[10px] font-bold text-white/60 uppercase tracking-wide">Directo · Brokergy</span>
                                    </span>
                                </span>
                            );
                        }
                        const { titulo, sub } = nombrePartner(pres);
                        const etiquetaPartner = `Prescriptor: ${[titulo, sub].filter(Boolean).join(' · ')} (${tipoEmpresaLabel(pres.tipo_empresa)})`;
                        const contenidoChip = (
                            <>
                                <LogoEmpresa p={pres} size={20} className="rounded-full" />
                                <span className="flex flex-col leading-tight min-w-0 text-left">
                                    <span className="text-[8px] font-bold text-violet-300/70 uppercase tracking-widest">
                                        {tipoEmpresaLabel(pres.tipo_empresa)}
                                    </span>
                                    <span className="text-[10px] font-bold text-violet-300 uppercase tracking-wide truncate">
                                        {titulo}
                                    </span>
                                </span>
                            </>
                        );
                        // El equipo interno salta a la FICHA del partner pulsando el
                        // chip (Fran, 04/12/2026: «un acceso más directo»). Un partner
                        // no: la ficha de otro no es suya.
                        if (!isStaff || !pres.id_empresa) {
                            return (
                                <span
                                    className="flex items-center gap-2 pl-1 pr-3 py-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 max-w-[260px]"
                                    title={etiquetaPartner}
                                >
                                    {contenidoChip}
                                </span>
                            );
                        }
                        return (
                            <button
                                type="button"
                                onClick={() => abrirFichaPartner(pres)}
                                disabled={abriendoPartner}
                                className="flex items-center gap-2 pl-1 pr-3 py-0.5 rounded-full border border-violet-500/30 bg-violet-500/10 max-w-[260px] hover:bg-violet-500/20 hover:border-violet-400/50 transition-colors cursor-pointer disabled:opacity-60 disabled:cursor-wait"
                                title={`${etiquetaPartner} — abrir su ficha`}
                                aria-label={`Abrir la ficha de ${titulo}`}
                            >
                                {contenidoChip}
                                {abriendoPartner && (
                                    <svg className="w-3 h-3 animate-spin text-violet-300 shrink-0" fill="none" viewBox="0 0 24 24" aria-hidden="true">
                                        <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                                        <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
                                    </svg>
                                )}
                            </button>
                        );
                    })()}
                    {/* La PERSONA que trajo la obra, aparte del partner (Juanma frente
                        a Rufino en LOS SIETE HERMANOS). Vive en la OPORTUNIDAD y se
                        guarda al momento por su ruta: no pasa por el autoguardado.
                        Solo equipo interno; el importe, solo ADMIN. */}
                    {isStaff && op.id_oportunidad && (
                        <ComisionistaDeOportunidad
                            idOportunidad={op.id_oportunidad}
                            prescriptorId={op.prescriptor_id}
                            prescriptores={partners}
                            isAdmin={isAdmin}
                            size="md"
                        />
                    )}
                    {/* COMERCIAL DE LA OBRA (regla 265): la persona del partner a la que le
                        llegan los avisos comerciales de esta obra. Lo marcan el equipo y el
                        propio partner; el certificador no (la oportunidad es comercial). */}
                    {!isCertificador && op.id_oportunidad && (
                        <ComercialDeObra
                            key={`${op.id_oportunidad}-${op.prescriptor_id || ''}`}
                            idOportunidad={op.id_oportunidad}
                            size="md"
                        />
                    )}
                    {/* Indicador de Sincronización (Autosave) */}
                    <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-white/5 border border-white/5">
                        {saving ? (
                            <>
                                <div className="w-2 h-2 bg-brand rounded-full animate-pulse" />
                                <span className="text-[10px] font-black text-brand uppercase tracking-widest">Sincronizando</span>
                            </>
                        ) : saveMsg?.type === 'ok' ? (
                            <>
                                <div className="w-2 h-2 bg-green-500 rounded-full" />
                                <span className="text-[10px] font-black text-green-400 uppercase tracking-widest">Guardado</span>
                            </>
                        ) : (
                            <>
                                <div className="w-2 h-2 bg-white/20 rounded-full" />
                                <span className="text-[10px] font-black text-white/20 uppercase tracking-widest">Al día</span>
                            </>
                        )}
                    </div>

                    {/* Selector de prioridad */}
                    {isAdmin ? (
                        <div className="flex items-center rounded-xl overflow-hidden border border-white/[0.08]" title="Prioridad del expediente">
                            {['NORMAL', 'ALTA', 'URGENTE'].map(p => (
                                <button
                                    key={p}
                                    onClick={() => handlePrioridadChange(p)}
                                    className={`px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest transition-all border-r border-white/[0.05] last:border-r-0 ${
                                        localPrioridad === p
                                            ? p === 'URGENTE' ? 'bg-red-500 text-white' :
                                              p === 'ALTA' ? 'bg-amber-500 text-black' :
                                              'bg-white/10 text-white/70'
                                            : 'text-white/20 hover:text-white/50 hover:bg-white/[0.03]'
                                    }`}
                                >
                                    {p === 'URGENTE' ? '⚠ ' : ''}{p}
                                </button>
                            ))}
                        </div>
                    ) : (localPrioridad !== 'NORMAL' && (
                        <span className={`px-3 py-1.5 rounded-xl text-[9px] font-black uppercase tracking-widest border ${
                            localPrioridad === 'URGENTE' ? 'bg-red-500/10 border-red-500/30 text-red-400' : 'bg-amber-500/10 border-amber-500/30 text-amber-400'
                        }`}>
                            {localPrioridad === 'URGENTE' ? '⚠ ' : '● '}{localPrioridad}
                        </span>
                    ))}

                    {/* Acceso Drive raíz (solo ADMIN) */}
                    {driveLink && isAdmin && (
                        <a
                            href={driveLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-cyan-500/30 text-cyan-400 text-xs font-bold hover:bg-cyan-500/10 transition-all"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                            </svg>
                            Drive
                        </a>
                    )}

                    {/* Acceso a la carpeta LOCAL de Windows (solo ADMIN) */}
                    {driveLink && isAdmin && (
                        <button
                            type="button"
                            onClick={handleOpenLocalFolder}
                            disabled={localPathLoading}
                            title="Abrir la carpeta del expediente en el Explorador de Windows (requiere instalar una vez brokergylocal_setup.reg)"
                            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-emerald-500/30 text-emerald-400 text-xs font-bold hover:bg-emerald-500/10 transition-all disabled:opacity-50 disabled:cursor-wait"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z" />
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 13l2 2 4-4" />
                            </svg>
                            {localPathLoading ? 'Abriendo…' : 'Carpeta Local'}
                        </button>
                    )}

                    {/* Acceso a la subcarpeta CEE (ADMIN + CERTIFICADOR) */}
                    {(isAdmin || isCertificador) && (liveCee?.cee_folder_link || expediente.cee?.cee_folder_link) && (
                        <a
                            href={liveCee?.cee_folder_link || expediente.cee?.cee_folder_link}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-amber-500/30 text-amber-400 text-xs font-bold hover:bg-amber-500/10 transition-all"
                            title="Carpeta '12. DOCUMENTOS PARA CEE' en Google Drive"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                            </svg>
                            Carpeta CEE
                        </a>
                    )}

                    {/* Fotos / Documentación — mismo popup que en la oportunidad */}
                    {op?.id_oportunidad && (
                        <button
                            type="button"
                            onClick={() => setShowFotos(true)}
                            className="flex items-center gap-2 px-4 py-2 rounded-xl border border-purple-500/30 text-purple-400 text-xs font-bold hover:bg-purple-500/10 transition-all"
                            title="Gestionar documentación fotográfica del expediente"
                        >
                            <span className="text-sm">📸</span>
                            Fotos
                            {/* Lo llegado por el WhatsApp del cliente sin colocar */}
                            <AvisoFotosWhatsapp oppId={op.id || op.id_oportunidad} />
                        </button>
                    )}
                </div>
            </div>

            {/* Toast de guardado */}
            {saveMsg && (
                <div className={`mb-4 px-4 py-3 rounded-xl text-sm font-semibold transition-all ${
                    saveMsg.type === 'ok'
                        ? 'bg-green-500/10 border border-green-500/20 text-green-400'
                        : 'bg-red-500/10 border border-red-500/20 text-red-400'
                }`}>
                    {saveMsg.text}
                </div>
            )}

            {/* Ancla de scroll: marca dónde EMPIEZA la barra de pestañas (que es
                sticky y por tanto no sirve como destino de scrollIntoView). */}
            <div ref={tabsAnchorRef} className="scroll-mt-14 md:scroll-mt-[var(--exp-sum-h,0px)]" />

            <ModuleTabs
                ref={tabsRef}
                tabs={moduleTabs}
                active={activeSection}
                onSelect={selectSection}
            />

            {/* Módulo abierto (uno cada vez; se elige en la barra de pestañas) */}
            <div className="space-y-3">

                {!isCertificador && (
                    <ModuleSection
                        id="checklist"
                        title="Barrido · Qué falta"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        badge="Pendientes"
                    >
                        <ChecklistModule expediente={expediente} onChanged={() => fetchExpediente(true)} />
                    </ModuleSection>
                )}

                <ModuleSection
                    id="seguimiento"
                    title="Control de Seguimiento"
                    activeSection={activeSection}
                    onToggle={setActiveSection}
                    badge="Roadmap"
                >
                    <SeguimientoModule 
                        expediente={expediente}
                        onSave={handleSave}
                        saving={saving}
                        readOnly={isCertificador}
                    />
                </ModuleSection>

                <ModuleSection
                    id="cee"
                    title="Certificado de Eficiencia Energética"
                    activeSection={activeSection}
                    onToggle={setActiveSection}
                    badge={expediente.cee?.tipo === 'xml' ? 'XML' : 'Aportado'}
                    headerAction={
                        <>
                            {/* La fecha prevista de inicio de obra es la que marca el plazo
                                real del CEE inicial: debe estar registrado antes. */}
                            <FechasPrevistasEjecucion
                                expediente={{ ...expediente, instalacion: liveInst || expediente.instalacion, seguimiento: liveSeguimiento || expediente.seguimiento }}
                                onSave={handleSave}
                                editable={isStaff}
                                saving={saving}
                            />
                            {assignedCertificador && (
                                <div className="hidden md:flex items-center gap-2 bg-white/[0.04] border border-white/10 px-3 py-1.5 rounded-xl ml-4 mr-2 group/cert">
                                    <svg className="w-3.5 h-3.5 text-white/30 group-hover/cert:text-brand transition-colors" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M16 7a4 4 0 11-8 0 4 4 0 018 0zM12 14a7 7 0 00-7 7h14a7 7 0 00-7-7z" />
                                    </svg>
                                    <span className="text-[10px] font-black text-white/40 uppercase tracking-widest group-hover/cert:text-white transition-colors">
                                        {assignedCertificador.razon_social || assignedCertificador.acronimo}
                                    </span>
                                </div>
                            )}
                        </>
                    }
                >
                    {/* La píldora de fechas previstas de la cabecera es `hidden md:flex`
                        (ahí no cabe en un móvil), y es la que fija el plazo del CEE
                        inicial. En móvil se repite aquí dentro, que es donde hay ancho. */}
                    <FechasPrevistasEjecucion
                        variant="inline"
                        expediente={{ ...expediente, instalacion: liveInst || expediente.instalacion, seguimiento: liveSeguimiento || expediente.seguimiento }}
                        onSave={handleSave}
                        editable={isStaff}
                        saving={saving}
                    />

                    <CeeModule
                        expediente={expediente}
                        instalacionViva={liveInst}
                        onSave={handleCeeSave}
                        onLiveUpdate={handleCeeLiveUpdate}
                        onRefresh={() => fetchExpediente(true)}
                        saving={saving}
                        certificadores={certificadores}
                        onAutoStatus={handleCeeAutoStatus}
                        onSaveInstalacion={(instalacion) => handleSave({ instalacion })}
                        onEditCliente={() => setShowClienteModal(true)}
                    />

                    {/* Comunicaciones con el certificador — dentro del bloque CEE,
                        ya que todo el flujo de notificación/revisión vive aquí. */}
                    <div className="mt-10 pt-8 border-t border-white/[0.06]">
                        <h3 className="text-xs font-black text-white uppercase tracking-widest border-l-2 border-brand pl-4 mb-5 flex items-center gap-2">
                            <svg className="w-4 h-4 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z" />
                            </svg>
                            Comunicaciones con el certificador
                        </h3>
                        <ComunicacionesCertificador expediente={expediente} />
                    </div>
                </ModuleSection>

                <ModuleSection
                    id="instalacion"
                    title="Instalación"
                    activeSection={activeSection}
                    onToggle={setActiveSection}
                    headerAction={
                        <div className="flex items-center gap-2">
                            {/* Leer las placas de las fotos. Va el PRIMERO porque es lo que se
                                hace al ABRIR un expediente con la obra ya ejecutada —rellenar
                                marca, modelo y sobre todo el nº de serie de la unidad exterior,
                                que va impreso en el CIFO y sin el que no se tramita la ayuda—,
                                mientras que «Info equipo» se consulta al final, ya con los datos
                                dentro. Lo ve TAMBIÉN el certificador: es quien tiene el aparato
                                delante, y su ruta se acota a los expedientes que tiene asignados
                                (antes iba oculto porque ese endpoint era staffOnly). */}
                            <button
                                type="button"
                                onClick={(e) => { e.stopPropagation(); setLeerPlacas(true); }}
                                title="Leer con IA las placas de la caldera y de la bomba de calor desde las fotos del expediente"
                                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest border bg-violet-500/10 text-violet-300 border-violet-400/30 hover:bg-violet-500/20 transition-colors"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 3v4M3 5h4M6 17v4m-2-2h4m5-16l2.286 6.857L21 12l-5.714 2.143L13 21l-2.286-6.857L5 12l5.714-2.143L13 3z" />
                                </svg>
                                <span className="hidden sm:inline">Leer placas</span>
                            </button>
                            {/* El CEE se teclea a mano en CE3X mirando esta pantalla, y sus
                                datos están repartidos por todo el expediente (el SEER ni
                                siquiera está aquí: vive en el catálogo del modelo). El popup
                                los reúne y deja copiar cada uno con un clic, que es lo que
                                evita la errata. Va en la CABECERA y no dentro del módulo
                                para no gastar una fila entera de pantalla en un solo botón. */}
                            <button
                                type="button"
                                onClick={() => setInfoEquipo(true)}
                                title="Datos del equipo para el Certificado de Eficiencia Energética (CE3X)"
                                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest border bg-brand/10 text-brand border-brand/25 hover:bg-brand/20 transition-colors"
                            >
                                <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                <span className="hidden sm:inline">Info equipo (CE3X)</span>
                            </button>
                            {!isCertificador && <AutoSaveHint saving={saving} />}
                        </div>
                    }
                >
                    {/* La `key` es el sello del lector de placas. `InstalacionModule`
                        guarda su propia copia del expediente y solo la resiembra
                        cuando cambia el ID (`useEffect([expediente?.id])`), así que
                        tras escribir desde fuera —el botón de las placas— recargar el
                        expediente NO bastaba: la pantalla seguía enseñando los huecos
                        recién rellenados y había que refrescar el navegador a mano.
                        Al cambiar el sello, React remonta el módulo con los datos
                        nuevos. Solo cambia cuando se aplica una lectura, así que no
                        interrumpe mientras se escribe. */}
                    <InstalacionModule
                        key={expediente?.instalacion?.placas_ocr?.at || 'instalacion'}
                        expediente={expediente}
                        onSave={handleSave}
                        onLiveUpdate={setLiveInst}
                        saving={saving}
                        readOnly={isCertificador}
                    />
                </ModuleSection>

                {isReforma && (
                    <ModuleSection
                        id="envolvente"
                        title="Envolvente"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        headerAction={
                            (JSON.stringify(liveDoc?.envolvente || {}) !== JSON.stringify(expediente.documentacion?.envolvente || {})) && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleSave({ documentacion: liveDoc });
                                    }}
                                    disabled={saving}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
                                        saving ? 'bg-orange-500/10 text-orange-500/50' : 'bg-orange-500 text-white hover:bg-orange-600 shadow-lg shadow-orange-500/20 active:scale-95 animate-in fade-in zoom-in duration-300'
                                    }`}
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                    </svg>
                                    {saving ? 'Guardando...' : 'Guardar Datos'}
                                </button>
                            )
                        }
                    >
                        <EnvolventeModule
                            expediente={expediente}
                            onSave={handleSave}
                            onLiveUpdate={setLiveDoc}
                            saving={saving}
                            readOnly={isCertificador}
                        />
                    </ModuleSection>
                )}

                {!isCertificador && (
                    <ModuleSection
                        id="documentacion"
                        title="Documentación"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        headerAction={
                            (JSON.stringify(liveDoc || {}) !== JSON.stringify(expediente.documentacion || {})) && (
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        handleSave({ documentacion: liveDoc });
                                    }}
                                    disabled={saving}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all ${
                                        saving ? 'bg-orange-500/10 text-orange-500/50' : 'bg-orange-500 text-white hover:bg-orange-600 shadow-lg shadow-orange-500/20 active:scale-95 animate-in fade-in zoom-in duration-300'
                                    }`}
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                    </svg>
                                    {saving ? 'Guardando...' : 'Guardar Datos'}
                                </button>
                            )
                        }
                    >
                        <DocumentacionModule
                            expediente={expediente}
                            onSave={handleSave}
                            onLiveUpdate={setLiveDoc}
                            saving={saving}
                            results={calcResults}
                            onEditCliente={() => setShowClienteModal(true)}
                            autoFirmarDoc={autoFirmarDoc}
                            onAutoFirmarDocDone={() => setAutoFirmarDoc(null)}
                            // Subsanar una incidencia desde su propio slot cambia
                            // `documentacion.incidencias[]`, así que hay que releer:
                            // el mismo refresco silencioso que usa IncidenciasModal.
                            onIncidenciasChanged={() => fetchExpediente(true)}
                        />
                    </ModuleSection>
                )}

                {isStaff && /RES060|RES080|RES093/.test(expediente.numero_expediente || '') && (
                    <ModuleSection
                        id="viafm"
                        title="Vía del factor multiplicador"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        badge={/FM_\d+$/.test(expediente.numero_expediente || '') ? 'VÍA FM' : null}
                    >
                        {/* Cambiar de vía RENUMERA: se relee el expediente entero. */}
                        <ViaFmPanel
                            expedienteId={expediente.id}
                            expediente={{ ...expediente, instalacion: liveInst || expediente.instalacion }}
                            results={calcResults}
                            onNumeroCambiado={() => fetchExpediente(true)}
                            onDatos={(datos) => setViaFmVivo({ id: expediente.id, datos })}
                        />
                    </ModuleSection>
                )}

                {/* Bono social y ayudas públicas: lo que el titular declara en el
                    Anexo A. Se guarda aquí una vez y lo leen el Anexo A, la
                    solicitud de verificación y el control de sobrefinanciación. */}
                {!isCertificador && (
                    <ModuleSection
                        id="subvenciones"
                        title="Subvenciones"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        badge={leerSubvenciones(expediente).solicitada ? 'AYUDA DECLARADA' : null}
                    >
                        <SubvencionesModule
                            expediente={expediente}
                            onSave={handleSave}
                            onLiveUpdate={setLiveDoc}
                            saving={saving}
                        />
                    </ModuleSection>
                )}

                {/* Datos Económicos (tarifas CAE, beneficio, presupuesto) = SOLO ADMIN. */}
                {isAdmin && (
                    <ModuleSection
                        id="economico"
                        title="Datos Económicos"
                        activeSection={activeSection}
                        onToggle={setActiveSection}
                        badge="CAE"
                        headerAction={<AutoSaveHint saving={saving} />}
                    >
                        <EconomicoModule
                            expediente={expediente}
                            liveInst={liveInst}
                            results={calcResults}
                            onSave={handleSave}
                            onLiveUpdate={setLiveInst}
                            saving={saving}
                        />
                    </ModuleSection>
                )}
            </div>

            <HistorialModal
                isOpen={showQuickNote}
                onClose={() => setShowQuickNote(false)}
                idOportunidad={expediente?.oportunidades?.id_oportunidad}
                referenciaCliente={expediente?.oportunidades?.referencia_cliente}
                expediente={expediente}
                incidenciasAbiertas={isAdmin ? incidenciasAbiertas : 0}
                onOpenIncidencias={isAdmin ? () => { setShowQuickNote(false); setShowIncidencias(true); } : undefined}
            />

            {isAdmin && (
                <IncidenciasModal
                    isOpen={showIncidencias}
                    onClose={() => setShowIncidencias(false)}
                    expedienteId={expediente?.id}
                    onChanged={() => fetchExpediente(true)}
                />
            )}

            {/* "Fotos" abre el GESTOR DE DOCUMENTACIÓN (decisión del usuario,
                2026-09-21). Abría el del Anexo Fotográfico, y ese gestor es para
                preparar ESE DOCUMENTO —ordenar, comentar, excluir del PDF—, no para
                trabajar con las fotos: quien pulsa "Fotos" viene a subir, revisar o
                pedir, y allí no estaban ni el buzón, ni pegar, ni "pedírsela al
                cliente", ni los dos bloques (certificado / expediente).
                El gestor del Anexo sigue vivo dentro del propio Anexo Fotográfico,
                que es de donde se llega a lo suyo. */}
            {showFotos && (
                <DocsAdminModal
                    isOpen={showFotos}
                    onClose={() => setShowFotos(false)}
                    idOportunidad={expediente?.oportunidad_id || expediente?.oportunidades?.id || expediente?.id_oportunidad_ref}
                />
            )}

            {showClienteModal && (
                <ClienteDetailModal
                    isOpen={true}
                    clienteId={cliente.id_cliente}
                    expedienteId={expediente.id}
                    justificanteLink={expediente?.documentacion?.justificante_titularidad_link || null}
                    catastroData={{
                        direccion: opInputs.direccion || opInputs.address || null,
                        municipio: opInputs.municipio || null,
                        provincia_cod: opInputs.provincia || null,
                        provincia_nombre: opInputs.provincia_nombre || null,
                        ccaa: opInputs.ccaa || null,
                        codigo_postal: opInputs.cp || opInputs.codigo_postal || null,
                        ref_catastral: op.ref_catastral || opInputs.ref_catastral || opInputs.rc || expediente.instalacion?.ref_catastral || null,
                    }}
                    onClose={() => setShowClienteModal(false)}
                    onUpdated={() => fetchExpediente(true)}
                    onCambio={() => fetchExpediente(true)}
                    onClienteSwapped={() => { setShowClienteModal(false); fetchExpediente(true); }}
                />
            )}

            {fichaPartner && (
                <PrescriptorDetailModal
                    isOpen
                    prescriptor={fichaPartner}
                    onClose={() => setFichaPartner(null)}
                    // El modal ya se queda con la ficha guardada (`setP`); aquí solo se
                    // relee el expediente, que pinta el nombre y el logo del partner.
                    onUpdated={() => fetchExpediente(true)}
                    // Abrir otro expediente del partner desde su ficha: el MISMO salto
                    // que el lote (no vuelve a cargar el que ya estás viendo).
                    onNavigate={(destino, params) => {
                        setFichaPartner(null);
                        const expId = params?.expediente_id;
                        if (destino === 'expedientes' && expId) {
                            if (expId === expedienteId) return;
                            if (onOpenExpediente) onOpenExpediente(expId);
                            else onNavigate?.('expedientes', { expediente_id: expId });
                            return;
                        }
                        onNavigate?.(destino, params);
                    }}
                />
            )}

            {openLoteId && (
                <LoteDetailModal
                    loteId={openLoteId}
                    soList={[]}
                    verList={[]}
                    onClose={() => setOpenLoteId(null)}
                    onChanged={() => fetchExpediente(true)}
                    // Pinchar un HERMANO de lote abre ESE expediente. Antes solo se
                    // cerraba el modal y te quedabas en el de partida, que se lee como
                    // un botón roto: el lote es justo desde donde se salta de uno a otro.
                    onNavigateExpediente={(expId) => {
                        setOpenLoteId(null);
                        if (!expId || expId === expedienteId) return;
                        if (onOpenExpediente) onOpenExpediente(expId);
                        else onNavigate?.('expedientes', { expediente_id: expId });
                    }}
                />
            )}

            {/* `liveInst`, no `expediente.instalacion`: el guardado del módulo es
                automático y se confirma un render más tarde. Copiar al CE3X un SCOP
                que ya se ha corregido en pantalla es justo el error que este popup
                viene a evitar. */}
            <EquipoInfoModal
                isOpen={infoEquipo}
                onClose={() => setInfoEquipo(false)}
                expediente={{ ...expediente, instalacion: liveInst || expediente.instalacion }}
            />

            {/* Escribe en Supabase por su propia ruta, así que al terminar hay que
                RECARGAR: el módulo de Instalación tiene su copia del expediente en
                estado y seguiría enseñando los huecos que se acaban de rellenar. */}
            <LeerPlacasModal
                isOpen={leerPlacas}
                onClose={() => setLeerPlacas(false)}
                expedienteId={expediente.id}
                numeroExpediente={expediente.numero_expediente}
                onAplicado={() => fetchExpediente(true)}
            />
        </div>
    );
}
