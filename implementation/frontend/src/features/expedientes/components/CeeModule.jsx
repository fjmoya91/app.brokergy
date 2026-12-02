import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import { parseCeeXml } from '../../calculator/logic/xmlCeeParser';
import { FACTORES_PASO, calculateRes080, calculateRes080FromEmissions, calculateRes080Simplificado, calculateRes080SimplificadoFromXml, combustiblesNoElectricos } from '../../calculator/logic/calculation';
import { ceeToColumn } from '../../calculator/logic/ceeSeed';
import { esperaVistoBueno } from '../logic/seguimientoTime';
import CeeUploadModal from '../../cee/CeeUploadModal';
import { ceeToXmlShape } from '../../cee/ceeExtract';
import { EfficiencyTable, CATEGORIES_SIMPLIFICADO } from '../../calculator/components/EfficiencyTable';
import { CoberturaGeneradores } from '../../calculator/components/CoberturaGeneradores';
import { CeeDocumentsGrid } from './CeeDocumentsGrid';
import { AvisoIrpfEpnr } from './AvisoIrpfEpnr';
import { CeeAnteriorCliente } from './CeeAnteriorCliente';
import { GuiaIrpfBoton } from './GuiaIrpfModal';
import { ConfirmadoPorCliente } from './ConfirmadoPorCliente';
import { TecnicoPicker } from './TecnicoPicker';
import { EncargoCertificadorModal } from './EncargoCertificadorModal';
import { AgenteIaEstado } from './AgenteIaEstado';
import { useBotonCe3x } from '../../cee-ia/useBotonCe3x';
import { esAgenteIa } from '../../../utils/agenteIa';
import { Ce3xAyudasModal } from './Ce3xAyudasModal';
import { BorradorCeeModal } from './BorradorCeeModal';
import { RegistroCcaaModal } from './RegistroCcaaModal';
import { SendActionOverlay } from '../../../components/SendActionOverlay';
import { createPortal } from 'react-dom';
import { telefonoDe, emailDe } from '../../../utils/contactoPrescriptor';
import { MensajeEditable } from './MensajeEditable';
import { buildCertApproveMessage } from '../logic/certMessages';
import { demandaPropuesta, compararDemanda, esperaDemandaMenor } from '../logic/demandaPropuesta';
import { DemandaPropuestaPanel } from './DemandaPropuestaInfo';
import { fireSuccessConfetti } from '../utils/successConfetti';
// Canal de envío de la barra inferior — COMPARTIDO con los popups de envío.
import { CanalChip } from '../../../components/CanalChip';
import { useAuth } from '../../../context/AuthContext';
import { getRoleFlags } from '../../../utils/roleFlags';
import RevisionCeeModal from './RevisionCeeModal';
import CeeFinalDesdeMedidaModal from './CeeFinalDesdeMedidaModal';
import { getFicha } from '../logic/expedienteTaxonomia';
import { ajusteAcsLitros, documentoAcsHecho } from '../logic/demandaAcs';

// ─── Componentes de Celda ──────────────────────────────────────────────────
function TableCell({ value, onChange, readOnly, type = 'number', highlight = false }) {
    if (readOnly) {
        return (
            <div className={`px-4 py-3 text-[13px] flex items-center h-full min-h-[44px] ${highlight ? 'font-black text-brand' : 'text-white/60'}`}>
                {value ?? '—'}
            </div>
        );
    }

    return (
        <div className="px-2 py-1.5 h-full flex items-center">
            <input
                type={type}
                value={value ?? ''}
                onChange={e => onChange(e.target.value)}
                step="any"
                className={`w-full bg-white/[0.03] border border-white/10 rounded-lg px-3 py-1.5 text-white text-sm focus:outline-none focus:border-brand/40 transition-all ${
                    highlight ? 'font-bold text-brand border-brand/20 bg-brand/[0.02]' : ''
                }`}
            />
        </div>
    );
}

function TableHeader({ label, ceeType, required, onOpenModal, editMode, filename }) {
    const [isDragging, setIsDragging] = useState(false);

    return (
        <div 
            className={`flex flex-col gap-2 p-4 border-l border-white/[0.06] transition-all relative ${
                isDragging ? 'bg-brand/5' : ''
            }`}
            onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={e => {
                e.preventDefault();
                setIsDragging(false);
                if (editMode && ceeType === 'xml') onOpenModal();
            }}
        >
            <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-black uppercase tracking-[0.2em] text-white/30">{label}</span>
                {required && <span className="text-[9px] text-red-400/60 uppercase font-bold px-1.5 py-0.5 bg-red-400/5 rounded">Obligatorio</span>}
            </div>

            <div className="flex items-center gap-3">
                {filename ? (
                    <div className="flex items-center gap-2 text-green-400 bg-green-400/10 px-2 py-1.5 rounded-lg border border-green-400/30 max-w-full overflow-hidden shadow-sm">
                        <svg className="w-3.5 h-3.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                        </svg>
                        <span className="text-[11px] font-bold truncate tracking-tight">{filename}</span>
                    </div>
                ) : (
                    ceeType === 'xml' && !editMode && (
                        <span className="text-[11px] text-white/20 italic ml-1">Pendiente</span>
                    )
                )}

                {editMode && ceeType === 'xml' && (
                    <button
                        onClick={onOpenModal}
                        className={`flex items-center gap-2 px-3 py-2 rounded-xl border text-[11px] font-black uppercase tracking-wider transition-all shadow-lg ${
                            filename 
                                ? 'border-white/10 text-white/40 hover:text-white hover:border-white/20 bg-white/[0.02]' 
                                : 'border-brand/40 text-brand hover:bg-brand hover:text-bkg-deep bg-brand/5 shadow-brand/10'
                        }`}
                    >
                        <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" />
                        </svg>
                        {filename ? 'Reemplazar' : 'Subir XML'}
                    </button>
                )}
            </div>
        </div>
    );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

// El certificador de la CASA (CIF de Brokergy): lo que él sube lo presentamos
// nosotros mismos, sin un técnico de fuera esperando nuestro visto bueno. Mismo
// criterio que `esDeBrokergy` del backend (ceeFirmaService): por el CIF —de la
// persona o de su empresa—, nunca por el nombre, que se edita.
const CIF_BROKERGY = 'B19350222';
function esCertificadorDeLaCasa(cert) {
    const limpio = (v) => String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return !!cert && (limpio(cert.empresa_cif) === CIF_BROKERGY || limpio(cert.cif) === CIF_BROKERGY);
}

// El backend normalizeData guarda todos los strings en MAYÚSCULAS.
// Esta función devuelve la clave correcta de FACTORES_PASO (case-insensitive).
function normalizeCombKey(val) {
    if (!val) return null;
    if (FACTORES_PASO[val] !== undefined) return val;
    const lower = val.toLowerCase();
    return Object.keys(FACTORES_PASO).find(k => k.toLowerCase() === lower) || null;
}

// ─── Componente Principal ─────────────────────────────────────────────────────
// `apiBase` — de qué negocio es este CEE. Por defecto, el expediente CAE de
// siempre (`/api/expedientes`), así que TODO lo existente sigue igual sin tocar
// una sola llamada. La pestaña de CEE contratados sueltos monta este mismo
// módulo con `/api/cee-directos`, que expone los mismos endpoints sobre su
// propia tabla. Es lo ÚNICO que separa a los dos: el módulo no sabe —ni le hace
// falta— en cuál de los dos negocios está.
// `msgCtx` — de qué negocio es este expediente, para los mensajes al técnico:
// { deepLink: 'exp'|'cee', cae: true|false, faseLabel }. Sin él manda el CAE, que
// es el comportamiento de siempre. Importa porque `?exp=` y `?cee=` son TABLAS
// distintas: mandar el enlace equivocado le abre al técnico una pestaña donde su
// expediente no existe.
export function CeeModule({ expediente, instalacionViva = null, onSave, onLiveUpdate, onRefresh, saving, certificadores = [], onAutoStatus, onEditCliente, apiBase = '/api/expedientes', secciones = ['inicial', 'final'], msgCtx = {} }) {
    const isReforma = expediente?.oportunidades?.ficha === 'RES080' || expediente?.cee?.is_reforma;
    // De dónde salen las cifras del CEE (del .xml o a mano) y con qué método se
    // calcula el ahorro es cosa NUESTRA: decide lo que acaban diciendo el CIFO y
    // la ficha, que firmamos nosotros. El técnico entra aquí a subir su
    // certificado y a mirar los datos, no a cambiar cómo se calculan.
    const { user } = useAuth();
    const { isCertificador, isStaff } = getRoleFlags(user);

    const [local, setLocal] = useState(() => {
        const saved = expediente?.cee || {};
        return {
            tipo: 'xml',
            is_reforma: isReforma,
            cee_inicial: null,
            cee_final: null,
            acs_method: 'xml',
            num_rooms: 4,
            // D_ACS en kWh/año introducida a mano (solo modo 'manual', ficha TER100).
            dacs_manual: null,
            // Litros/día a 60 °C que declara el certificado (solo modo 'litros').
            dacs_litros_dia: null,
            certificador_id: null,
            // Los comb_* (acs/cal/ref · inicial/final) se inicializan más abajo, en el
            // bloque de normalización (tras ...saved), con su mismo valor por defecto.
            // No declararlos aquí evita claves duplicadas en el literal.
            cee_files: {
                inicial: { pdf: null, xml: null, cex: null, registro: null, etiqueta: null, otros: [] },
                final: { pdf: null, xml: null, cex: null, registro: null, etiqueta: null, otros: [] }
            },
            ...saved,
            // Normalizar combustibles que el backend pudo haber guardado en MAYÚSCULAS
            comb_acs_inicial: normalizeCombKey(saved.comb_acs_inicial) || 'Gasoleo Calefacción',
            comb_acs_final:   normalizeCombKey(saved.comb_acs_final)   || 'Electricidad peninsular',
            comb_cal_inicial: normalizeCombKey(saved.comb_cal_inicial) || 'Gasoleo Calefacción',
            comb_cal_final:   normalizeCombKey(saved.comb_cal_final)   || 'Electricidad peninsular',
            comb_ref_inicial: normalizeCombKey(saved.comb_ref_inicial) || 'Electricidad peninsular',
            comb_ref_final:   normalizeCombKey(saved.comb_ref_final)   || 'Electricidad peninsular',
            // Fuente del cálculo RES080: 'xml' (desde .xml) | 'manual' (emisiones a mano).
            // El backend puede haber guardado el string en MAYÚSCULAS → comparar en minúsculas.
            cee_source: (String(saved.cee_source || '').toLowerCase() === 'manual') ? 'manual' : 'xml',
            emisiones_manual: saved.emisiones_manual || { acs_ini: '', acs_fin: '', cal_ini: '', cal_fin: '', ref_ini: '', ref_fin: '' },
            // Método del ahorro RES080: 'detallado' (por uso) | 'simplificado' (por vector
            // energético: consumo eléctrico / otros combustibles). El simplificado es el único
            // aplicable cuando un mismo uso mezcla dos generadores de combustibles distintos.
            // Mismo gotcha de MAYÚSCULAS que cee_source → comparar en minúsculas.
            metodo_ahorro: (String(saved.metodo_ahorro || '').toLowerCase() === 'simplificado') ? 'simplificado' : 'detallado',
            comb_otros_inicial: normalizeCombKey(saved.comb_otros_inicial) || '',
            comb_otros_final:   normalizeCombKey(saved.comb_otros_final)   || '',
            // Superficie inicial y final (pueden diferir; CEEs de técnicos distintos).
            // Compat: si había una sola `superficie_manual`, se usa para ambas.
            superficie_manual: saved.superficie_manual ?? '',
            superficie_manual_inicial: saved.superficie_manual_inicial ?? saved.superficie_manual ?? '',
            superficie_manual_final: saved.superficie_manual_final ?? saved.superficie_manual ?? '',
        };
    });

    const [showXmlModal, setShowXmlModal] = useState(false);
    const [xmlError, setXmlError] = useState(null);
    const [xmlFinalError, setXmlFinalError] = useState(null);
    // Carga de CEE por fichero (XML/OCR) para el modo manual: 'inicial' | 'final' | null.
    const [ceeLoadTarget, setCeeLoadTarget] = useState(null);
    // Encargo de UN solo certificado (CEE directo de alcance ÚNICO): la fase que
    // aquí se llama "inicial" es el CEE de este encargo, no el de antes de nada.
    const unaFase = !secciones.includes('final');
    // Caja de herramientas del certificador (textos fijos de CE3X).
    const [ayudasCe3x, setAyudasCe3x] = useState(false);
    const [registroCcaa, setRegistroCcaa] = useState(false);
    // ¿La comunidad de la INSTALACIÓN pide papeles del propietario para registrar
    // el CEE? (regla 255). Solo para enseñar el botón: quién, qué y a quién lo
    // decide el backend (`utils/registroCeeCcaa.js`), que lo vuelve a mirar.
    const pideRegistroCcaa = (() => {
        const inst = expediente?.instalacion || {};
        const cli = expediente?.clientes || {};
        const misma = !(inst.misma_direccion === false || String(inst.misma_direccion ?? '').toUpperCase() === 'NO');
        const cp = String((misma && cli.codigo_postal) || inst.codigo_postal || '').trim();
        const prov = String((misma && cli.provincia) || inst.provincia || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
        if (/^\d{5}$/.test(cp)) return ['03', '12', '46', '04', '11', '14', '18', '21', '23', '29', '41'].includes(cp.slice(0, 2));
        return /ALICANTE|ALACANT|CASTELL|VALENCIA|ALMERIA|CADIZ|CORDOBA|GRANADA|HUELVA|JAEN|MALAGA|SEVILLA/.test(prov);
    })();
    // El borrador para presentar el CEE en el Registro, abierto DIRECTAMENTE desde
    // la barra del módulo (también se llega desde Ayudas CE3X).
    const [presentarCee, setPresentarCee] = useState(false);
    // El visto bueno del certificador de la CASA, en marcha o hecho (overlay).
    const [vbCasa, setVbCasa] = useState(null);
    // La rejilla del CEE, para que el borrador de presentación pueda subir por
    // ella el justificante de registro y el recibo de la tasa: tienen que hacer
    // lo MISMO que si se soltaran en su casilla. Solo se monta una de las dos
    // rejillas a la vez (RES080 o el resto), así que comparten la misma ref.
    const gridRef = useRef(null);
    /**
     * La envolvente se abre en una VENTANA PROPIA, no en un modal: sobre el
     * plano se pasa un rato largo y a mitad hace falta mirar otra cosa del
     * expediente. Con un modal hay que cerrar y perder el sitio.
     *
     * `noopener` porque la pestaña nueva no necesita nada de esta, y sin él
     * comparte proceso: un tirón allí frena el expediente de aquí.
     */
    const abrirEnvolvente = (id) => {
        if (!id) return;
        // De qué NEGOCIO es lo dice el `apiBase`, que ya lo sabe: el módulo CEE
        // se monta igual sobre el expediente CAE y sobre un CEE contratado
        // suelto. Viaja en la URL porque son dos tablas y el mismo UUID no vale
        // en las dos — sin esto la ventana pedía el encargo a `/api/expedientes`
        // y contestaba «ese expediente no existe».
        const cee = String(apiBase || '').includes('cee-directos') ? '?origen=cee' : '';
        window.open(`/envolvente/${id}${cee}`, `envolvente-${id}`, 'noopener');
    };
    // El botón CE3X pregunta antes cómo hacer el CEE inicial: con IA (la cola
    // del PC) o a mano en la envolvente; si la IA ya lo hizo, abre la envolvente.
    // Solo el equipo interno: cuesta dinero de la API y lo decide Brokergy.
    const ce3x = useBotonCe3x({
        negocio: String(apiBase || '').includes('cee-directos') ? 'cee' : 'cae',
        id: expediente?.id || null,
        activo: isStaff,
        abrirEnvolvente: () => abrirEnvolvente(expediente?.id),
    });
    const [isDragging, setIsDragging] = useState(false);
    const [isDraggingFinal, setIsDraggingFinal] = useState(false);
    // Autoguardado: el módulo siempre está editable, sin botón "Editar Módulo".
    const editMode = true;
    const [xmlWarning, setXmlWarning] = useState(null);

    // ─── Popup de notificación al certificador ─────────────────────────────
    // El formulario, el aviso al cliente y el envío viven en
    // `EncargoCertificadorModal` (compartido con la pestaña Seguimiento).
    const [showCertPopup, setShowCertPopup] = useState(false);
    const savedCertId = useRef(expediente?.cee?.certificador_id || null);

    // ─── Estado para popup de validación (approve-cee) ─────────────────────
    const [showApprovePopup, setShowApprovePopup] = useState(false);
    //: La REVISIÓN del CEE del técnico (informe antes del visto bueno). Solo en
    //: el CAE: la ruta vive en `/api/expedientes` y en un CEE directo no hay
    //: medida de mejora que revisar.
    const [revisionFase, setRevisionFase] = useState(null);
    const puedeRevisar = !String(apiBase || '').includes('cee-directos');
    //: GENERAR el CEE final desde la medida de mejora del inicial del técnico
    //: (`services/cee/ceeFinalDesdeMedida.js`). De momento RES060 y RES093: en
    //: un RES080 la medida toca la envolvente y es la segunda fase.
    const [generarFinal, setGenerarFinal] = useState(false);
    const puedeGenerarFinal = puedeRevisar && ['RES060', 'RES093'].includes(getFicha(expediente || {}));
    // La revisión PREVIA que ve el técnico al subir (su parte de la misma
    // revisión de la lupa). No refresca el expediente: el popup donde sale
    // vive en la rejilla y un refresco lo desmontaría a media lectura.
    const preRevision = (fase) => axios
        .post(`${apiBase}/${expediente.id}/pre-revision-cee?fase=${fase}`)
        .then((r) => r.data);
    const [approveLoading, setApproveLoading] = useState(false);
    const [approveResult, setApproveResult] = useState(null);
    const [approveMessage, setApproveMessage] = useState('');
    const [approvePendingPhase, setApprovePendingPhase] = useState(null);
    const [approveChannels, setApproveChannels] = useState(['email']);
    const [approveAttachFiles, setApproveAttachFiles] = useState(false);
    // El borrador de presentación viaja MARCADO por defecto: el visto bueno es
    // justo el momento en que el certificador puede presentar, y esa hoja es lo
    // que evita que teclee a mano el NIF o la referencia catastral.
    const [approveBorrador, setApproveBorrador] = useState(true);
    // Y guardarlo en la carpeta de Drive de la fase: para quien presenta abriendo
    // la carpeta y no el correo. Mismo criterio que el popup de la rejilla.
    const [approveBorradorDrive, setApproveBorradorDrive] = useState(true);
    // La fecha con la que se le pide firmar. Sale del propio certificado (la de
    // emisión del .xml) porque es la que el Registro espera ver en la firma.
    // Editable: hay expedientes donde se pacta otra.
    const [approveFechaFirma, setApproveFechaFirma] = useState('');
    // Prioridad del visto bueno: 'normal' | 'urgent'. En urgente el mensaje lleva 🚨
    // y el email sale marcado como urgente (mismo criterio que el popup de notificar).
    const [approvePriority, setApprovePriority] = useState('normal');
    // Nota adicional: texto libre que se añade al final del mensaje (WhatsApp y email)
    // sin tocar la plantilla, para poder restaurarla sin perder la nota.
    const [approveNota, setApproveNota] = useState('');
    // Enlaces (descarga carpeta CEE + subida del CEE registrado) que el backend
    // añadirá al mensaje. Se muestran en el preview para que el admin los vea.
    const [approveLinks, setApproveLinks] = useState(null);

    // Notificar al padre de cambios en tiempo real
    useEffect(() => {
        if (onLiveUpdate) onLiveUpdate(local);
    }, [local, onLiveUpdate]);

    const handleXmlInicial = (parsed) => {
        if (!parsed) return;
        setLocal(p => ({ 
            ...p, 
            cee_inicial: parsed,
            comb_acs_inicial: parsed.combustibleACS || p.comb_acs_inicial,
            comb_cal_inicial: parsed.combustibleCalefaccion || p.comb_cal_inicial
        }));
    };

    const handleXmlFinal = (parsed) => {
        if (!parsed) return;
        setLocal(p => ({ 
            ...p, 
            cee_final: parsed,
            comb_acs_final: parsed.combustibleACS || p.comb_acs_final,
            comb_cal_final: parsed.combustibleCalefaccion || p.comb_cal_final
        }));
    };

    // Marcador estable en el texto de la incidencia: es lo que permite no volver a
    // abrirla si ya está registrada (el certificador puede resubir el .xml varias
    // veces mientras corrige).
    const MARCA_INC_DEMANDA = '[CEE-DEMANDA]';

    /**
     * Registra como incidencia GRAVE que la demanda de calefacción del CEE final no
     * coincide con la del inicial. El popup solo avisa en el momento y se cierra
     * clicando fuera: sin esto, quien no estuviera delante no se entera nunca y el
     * expediente viaja al verificador con dos certificados que se contradicen.
     * Best-effort: si falla, el aviso visual ya ha salido y no se bloquea nada.
     */
    const registrarIncidenciaDemanda = async (iniValue, finValue) => {
        if (!expediente?.id) return;
        const yaAbierta = (expediente?.documentacion?.incidencias || []).some(
            i => i.estado === 'ABIERTA' && String(i.texto || '').includes(MARCA_INC_DEMANDA)
        );
        if (yaAbierta) return;
        const diff = Math.abs(iniValue - finValue);
        const pct = iniValue > 0 ? Math.round((diff / iniValue) * 1000) / 10 : 0;
        try {
            await axios.post(`${apiBase}/${expediente.id}/incidencias`, {
                texto: `${MARCA_INC_DEMANDA} La demanda de calefacción del CEE FINAL no coincide con la del INICIAL: `
                    + `${iniValue.toLocaleString('es-ES')} kWh/año en el inicial frente a ${finValue.toLocaleString('es-ES')} kWh/año en el final `
                    + `(${diff.toLocaleString('es-ES')} kWh/año, ${pct} %). `
                    + `En esta ficha la actuación es sustituir el generador y la envolvente no se toca, así que la demanda debe ser la misma. `
                    + `Detectado automáticamente al subir el .xml del CEE final.`,
                procedencia: 'AGENTE_IA',
                severidad: 'GRAVE',
            });
        } catch (err) {
            console.warn('[incidencia demanda CEE] no se pudo registrar:', err.message);
        }
    };

    // Criterio de los verificadores (19/10/2026): la D_ACS sale de los LITROS/DÍA
    // que declara el certificado. Al cargar uno se copian a la casilla L/D y el
    // método pasa a L/D solo, salvo con el CIFO ya generado o enviado, donde solo
    // cambia si las dos demandas de ACS difieren (ver `ajusteAcsLitros`). Fuera de
    // la reforma: el RES080 no usa la D_ACS del Anejo F.
    const conLitrosAcs = (next) => {
        if (isReforma) return next;
        const ajuste = ajusteAcsLitros(next, { documentoHecho: documentoAcsHecho(expediente?.documentacion) });
        return ajuste ? { ...next, ...ajuste } : next;
    };

    const processXmlFile = (file, isFinal = false) => {
        if (!file) return;
        if (!file.name.toLowerCase().endsWith('.xml')) {
            isFinal ? setXmlFinalError('Archivo .xml no válido') : setXmlError('Archivo .xml no válido');
            return;
        }

        isFinal ? setXmlFinalError(null) : setXmlError(null);
        const reader = new FileReader();
        reader.onload = (e) => {
            try {
                const xmlContent = e.target.result;
                const parsed = parseCeeXml(xmlContent);
                parsed._fileName = file.name;
                const nextLocal = conLitrosAcs({
                    ...local,
                    [isFinal ? 'xml_final' : 'xml_inicial']: xmlContent,
                    [isFinal ? 'cee_final' : 'cee_inicial']: parsed,
                    [isFinal ? 'fecha_visita_cee_final' : 'fecha_visita_cee_inicial']: parsed.fechaVisita || local[isFinal ? 'fecha_visita_cee_final' : 'fecha_visita_cee_inicial'],
                    [isFinal ? 'fecha_firma_cee_final' : 'fecha_firma_cee_inicial']: parsed.fechaFirma || local[isFinal ? 'fecha_firma_cee_final' : 'fecha_firma_cee_inicial'],
                    [isFinal ? 'comb_acs_final' : 'comb_acs_inicial']: parsed.combustibleACS || local[isFinal ? 'comb_acs_final' : 'comb_acs_inicial'],
                    [isFinal ? 'comb_cal_final' : 'comb_cal_inicial']: parsed.combustibleCalefaccion || local[isFinal ? 'comb_cal_final' : 'comb_cal_inicial'],
                });
                setLocal(nextLocal);
                onSave({ cee: nextLocal });

                // ─── Validación contra propuesta comercial ──────────────────
                const dc = expediente?.oportunidades?.datos_calculo || {};
                const opResult = dc.result || {};

                // Lo que se simuló al vender el bono. MISMA fuente y MISMO criterio que
                // el botón ⓘ de la rejilla (demandaPropuesta.js): demanda por m² y
                // superficie por separado, y los totales como cifra de control. Antes
                // este popup comparaba solo totales y podía callarse en un certificado
                // que el botón sí marcaba en rojo — dos veredictos sobre lo mismo.
                const propDemanda = demandaPropuesta(expediente);
                const cmpPropuesta = compararDemanda(parsed, propDemanda, {
                    // En el CEE final de un RES080 la demanda DEBE haber bajado: allí
                    // el aviso salta cuando NO baja (ver esperaDemandaMenor).
                    esperaMenor: esperaDemandaMenor(propDemanda, { section: isFinal ? 'final' : 'inicial', esReforma: isReforma }),
                });
                const avisoPropuesta = cmpPropuesta?.alerta
                    ? { type: 'propuesta', cmp: cmpPropuesta, prop: propDemanda, section: isFinal ? 'final' : 'inicial' }
                    : null;

                if (!isFinal) {
                    // El CEE inicial se cruza siempre con la propuesta, sea la ficha que
                    // sea: en un RES080 el ahorro no sale de la demanda, pero una
                    // superficie menor sigue delatando que el certificado puede no ser de
                    // esta vivienda (el propio aviso lo matiza).
                    setXmlWarning(avisoPropuesta);
                } else if (isFinal && isReforma && (nextLocal.cee_inicial || local.cee_inicial)) {
                    // RES080: El ahorro certificado debe igualar o superar el simulado
                    try {
                        const res080 = calculateRes080({
                            xmlInicial: nextLocal.cee_inicial || local.cee_inicial,
                            xmlFinal: parsed,
                            combAcsInicial: nextLocal.comb_acs_inicial,
                            combAcsFinal: nextLocal.comb_acs_final,
                            combCalefaccionInicial: nextLocal.comb_cal_inicial,
                            combCalefaccionFinal: nextLocal.comb_cal_final,
                            combRefrigeracionInicial: nextLocal.comb_ref_inicial,
                            combRefrigeracionFinal: nextLocal.comb_ref_final,
                        });
                        const xmlAhorro = parseFloat(res080?.ahorroEnergiaFinalTotal) || 0;
                        const proposalAhorro = parseFloat(opResult.res080?.ahorroEnergiaFinalTotal) || 0;

                        if (xmlAhorro > 0 && proposalAhorro > 0 && xmlAhorro <= proposalAhorro) {
                            setXmlWarning({
                                type: 'ahorro',
                                xmlValue: Math.round(xmlAhorro),
                                proposalValue: Math.round(proposalAhorro),
                                diff: Math.round(proposalAhorro - xmlAhorro),
                            });
                        } else {
                            // Sin déficit de ahorro, aún puede haber descuadre de demanda o
                            // superficie con la propuesta: se cae al aviso general.
                            setXmlWarning(avisoPropuesta);
                        }
                    } catch (_) {
                        setXmlWarning(avisoPropuesta);
                    }
                } else if (isFinal && !isReforma) {
                    // RES060/RES093: comprobar que la demanda del CEE final coincida con la del inicial
                    const ceeIni = nextLocal.cee_inicial || local.cee_inicial;
                    if (ceeIni) {
                        const iniSup = parseFloat(ceeIni.superficieHabitable) || 0;
                        const finSup = parseFloat(parsed.superficieHabitable) || 0;
                        const iniDemanda = (parseFloat(ceeIni.demandaCalefaccion) || 0) * iniSup;
                        const finDemanda = (parseFloat(parsed.demandaCalefaccion) || 0) * finSup;
                        // Tolerancia del 2% — diferencias pequeñas son por redondeo en el .cex
                        if (iniDemanda > 0 && finDemanda > 0 && Math.abs(iniDemanda - finDemanda) > iniDemanda * 0.02) {
                            setXmlWarning({
                                type: 'demanda_mismatch',
                                iniValue: Math.round(iniDemanda),
                                finValue: Math.round(finDemanda),
                            });
                            registrarIncidenciaDemanda(Math.round(iniDemanda), Math.round(finDemanda));
                        } else {
                            setXmlWarning(avisoPropuesta);
                        }
                    } else {
                        setXmlWarning(avisoPropuesta);
                    }
                } else {
                    setXmlWarning(avisoPropuesta);
                }
            } catch (err) {
                isFinal ? setXmlFinalError(err.message) : setXmlError(err.message);
            }
        };
        reader.readAsText(file, 'UTF-8');
    };

    // Cambio de certificador: si se ELIGE uno, abre el popup de notificación
    // (asignar + avisar) en vez de guardar a secas.
    //
    // ⚠️ El popup se abre SIEMPRE que se elija un técnico, aunque sea el mismo que
    // ya constaba. Antes se comparaba con `savedCertId` y eso rompía el caso más
    // común de todos: se le asigna a A, A no puede, se pone "sin asignar" y se
    // vuelve a A —o se pasa a B y luego se vuelve a A—. Como `savedCertId` seguía
    // valiendo A, no saltaba el popup y NADIE se enteraba del encargo. Reasignar
    // es justo cuando hay que avisar, no cuando hay que callarse.
    //
    // Quitar el técnico (dejarlo sin asignar) sí guarda directo: no hay a quién
    // escribir.
    const handleCertificadorChange = (v) => {
        const newCertId = v || null;
        const nextLocal = { ...local, certificador_id: newCertId };
        setLocal(nextLocal);
        if (newCertId) {
            setShowCertPopup(true);
        } else {
            onSave({ cee: nextLocal });
        }
    };

    /**
     * Cierra el popup del certificador.
     *
     * Si se cierra SIN confirmar (la X, "Cerrar", o pulsando fuera), hay que
     * DESHACER la elección: el desplegable ya muestra al técnico nuevo pero no se
     * ha guardado nada, así que la pantalla estaría diciendo que el expediente es
     * de alguien a quien nadie ha asignado. Se vuelve al que consta en el
     * expediente, que es la única fuente fiable — el `ref` puede quedarse viejo
     * tras un refetch.
     */
    const cerrarCertPopup = (confirmado = false) => {
        if (!confirmado) {
            const guardado = expediente?.cee?.certificador_id || null;
            if ((local.certificador_id || null) !== guardado) {
                setLocal(p => ({ ...p, certificador_id: guardado }));
            }
        }
        setShowCertPopup(false);
    };

    // Nombre del cliente y enlace a la carpeta CEE, para prerellenar el mensaje de visto bueno
    // (mismos fallbacks que el popup de notificar y que el backend).
    const clienteNombre = (() => {
        const c = expediente?.clientes;
        const full = c ? `${c.nombre_razon_social || ''} ${c.apellidos || ''}`.trim() : '';
        return full || expediente?.oportunidades?.referencia_cliente || '';
    })();
    const ceeFolderLink = expediente?.cee?.cee_folder_link || null;
    const numExp = expediente?.numero_expediente || 'S-EXP';
    // Deep-link al expediente para incrustarlo en los mensajes al certificador.
    const expedienteId = expediente?.id || null;

    // Abre el popup de "Validar" prerellenando el mensaje editable de visto bueno.
    const openApprovePopup = (phase) => {
        const section = phase === 'final' ? 'final' : 'inicial';
        setApprovePendingPhase(phase);
        setApproveChannels(['email']);
        setApproveAttachFiles(false);
        setApproveBorradorDrive(true);
        setApproveNota('');
        setApprovePriority('normal');
        // La fecha con la que se le pide firmar: la de emisión del propio
        // certificado, que es la que el Registro espera ver en la firma. Sale del
        // .xml y se puede cambiar antes de enviar.
        setApproveFechaFirma(
            local?.[`fecha_firma_cee_${section}`]
            || local?.[`cee_${section}`]?.fechaFirma
            || ''
        );
        setApproveMessage(buildCertApproveMessage(section, selectedCertName, clienteNombre, numExp, ceeFolderLink, expedienteId, 'normal'));
        setApproveResult(null);
        setApproveLinks(null);
        // Cargar los enlaces reales (descarga + subida) para mostrarlos en el preview.
        if (expediente?.id) {
            axios.get(`${apiBase}/${expediente.id}/approve-cee-links?phase=${section}`)
                .then(r => setApproveLinks(r.data))
                .catch(() => setApproveLinks(null));
        }
        setShowApprovePopup(true);
    };

    // Plantilla de visto bueno para la prioridad indicada (normal / urgente).
    const approveTemplateFor = (prio) => buildCertApproveMessage(
        approvePendingPhase === 'final' ? 'final' : 'inicial',
        selectedCertName, clienteNombre, numExp, ceeFolderLink, expedienteId, prio
    );

    // Cambio de prioridad: regenera SIEMPRE la plantilla de esa prioridad (mismo
    // criterio que el selector de tipo de mensaje del grid). Intentar "preservar la
    // edición" dejaba el texto en la plantilla anterior, que es justo lo que no
    // queremos al pulsar "Urgente". Lo escrito en "Nota adicional" no se toca.
    const changeApprovePriority = (prio) => {
        setApprovePriority(prio);
        setApproveMessage(approveTemplateFor(prio));
    };

    // Visto bueno enviado DIRECTAMENTE desde el popup de la campana (sin abrir el popup
    // dedicado de Validar). Parametriza approve-cee con fase/canales/mensaje editado y
    // devuelve la respuesta para que el grid muestre el estado real por canal.
    const submitApprove = async (phase, channels, customMessage, attachFiles = false, opts = {}) => {
        if (!expediente?.id) throw new Error('Expediente no disponible');
        const { data } = await axios.post(`${apiBase}/${expediente.id}/approve-cee`, {
            phase,
            sendEmail: channels.includes('email'),
            sendWhatsApp: channels.includes('whatsapp'),
            customMessage: (customMessage || '').trim() || null,
            attachFiles: !!attachFiles && channels.includes('email'),
            // El borrador de presentación y la fecha de firma son del visto bueno,
            // no del popup: los pide el mismo `approve-cee` se entre por la campana
            // del grid o por el popup dedicado de Validar.
            adjuntarBorrador: opts.adjuntarBorrador !== false,
            guardarBorradorDrive: opts.guardarBorradorDrive === true,
            fechaFirma: opts.fechaFirma || null,
        });
        fireSuccessConfetti();
        if (onRefresh) onRefresh();
        return data;
    };

    // ¿La fase espera nuestro visto bueno? Mismo criterio que el botón «Validar»
    // de la rejilla (una sola función).
    const pendienteVistoBueno = (fase) => esperaVistoBueno(expediente, fase);

    // Visto bueno SIN aviso al técnico: es el de la casa y escribirse a uno mismo
    // no lo lee nadie. El borrador sí se deja en Drive, como en el visto bueno de
    // siempre, y el servidor pasa el `_REVISAR` a su nombre definitivo.
    const validarSinAviso = async (fase, nota) => {
        if (!expediente?.id) throw new Error('Expediente no disponible');
        const { data } = await axios.post(`${apiBase}/${expediente.id}/approve-cee`, {
            phase: fase === 'final' ? 'final' : 'inicial',
            sendEmail: false,
            sendWhatsApp: false,
            adjuntarBorrador: false,
            guardarBorradorDrive: true,
            notaAdicional: `Sin aviso al técnico (certificador de la casa). ${nota || ''}`.trim(),
        });
        // Sin confeti propio: lo lanza el overlay del resultado.
        if (onRefresh) onRefresh();
        return data;
    };

    // El botón «Validar»: con un técnico de fuera, el visto bueno de siempre (le
    // llega a él con el borrador). Con el de la CASA, el visto bueno directo, sin
    // mensaje (sería a uno mismo) y sin encargo a nadie: desde el 25/10/2026 Eva ya
    // no presenta, y con el visto bueno ya se puede presentar (lo hace la casa).
    const abrirValidar = async (phase) => {
        if (!isCertificador && esCertificadorDeLaCasa(selectedCert)) {
            const fase = phase === 'final' ? 'final' : 'inicial';
            setVbCasa({ phase: 'sending', fase });
            try {
                const data = await validarSinAviso(fase);
                const c = data?.canonico;
                const items = [
                    ...(c?.promovidos || []).map(t => ({ texto: t, tono: 'ok' })),
                    ...(c?.archivados?.length ? [{ texto: `A OLD: ${c.archivados.join(' · ')}`, tono: 'info' }] : []),
                    ...(c?.cargaXml?.cargado ? [{ texto: 'XML cargado en la app', tono: 'ok' }] : []),
                    ...(c?.avisos || []).map(t => ({ texto: t, tono: 'aviso' })),
                    { texto: 'Listo para presentar: lo firma y lo presenta la casa', tono: 'info' },
                ];
                setVbCasa({ phase: 'done', ok: true, fase, items });
            } catch (err) {
                setVbCasa({ phase: 'done', ok: false, fase, error: err.response?.data?.error || err.message });
            }
            return;
        }
        openApprovePopup(phase);
    };

    const handleApproveConfirm = async () => {
        if (!expediente?.id || !approvePendingPhase) return;
        setApproveLoading(true);
        try {
            const { data } = await axios.post(`${apiBase}/${expediente.id}/approve-cee`, {
                phase: approvePendingPhase,
                sendEmail: approveChannels.includes('email'),
                sendWhatsApp: approveChannels.includes('whatsapp'),
                customMessage: approveMessage.trim() || null,
                notaAdicional: approveNota.trim() || null,
                attachFiles: approveAttachFiles && approveChannels.includes('email'),
                adjuntarBorrador: approveBorrador,
                guardarBorradorDrive: approveBorradorDrive,
                fechaFirma: approveFechaFirma || null,
                priority: approvePriority
            });
            const phaseLabel = approvePendingPhase === 'final' ? 'CEE Final' : 'CEE Inicial';
            // Feedback real por canal (el backend devuelve el estado de cada envío).
            const parts = [];
            if (approveChannels.includes('email')) parts.push(data.emailSent ? '✉️ Email enviado' : '✉️ Email NO enviado');
            if (approveChannels.includes('whatsapp')) {
                if (data.whatsAppSent) parts.push(data.waReason === 'encolado' ? '💬 WhatsApp encolado (se enviará al reconectar)' : '💬 WhatsApp enviado');
                else parts.push(data.waReason === 'sin_telefono' ? '💬 WhatsApp NO enviado (certificador sin teléfono)' : '💬 WhatsApp NO enviado');
            }
            if (approveBorradorDrive && data.borradorDrive) {
                parts.push(data.borradorDrive.guardado
                    ? '📁 Borrador guardado en Drive'
                    : `📁 Borrador NO guardado en Drive${data.borradorDrive.motivo ? ` (${data.borradorDrive.motivo})` : ''}`);
            }
            setApproveResult({
                type: 'ok',
                text: `${phaseLabel} validado. ${parts.join(' · ')}`
            });
            fireSuccessConfetti();
            if (onRefresh) onRefresh();
        } catch (err) {
            setApproveResult({ type: 'error', text: err.response?.data?.error || 'Error al aprobar el CEE' });
        } finally {
            setApproveLoading(false);
        }
    };

    // Fuente manual (sin .xml): comparar en minúsculas por la normalización del backend.
    const isManualSource = String(local.cee_source || '').toLowerCase() === 'manual';

    // Método del ahorro: por USO (detallado) o por VECTOR energético (simplificado).
    const elegidoSimplificado = String(local.metodo_ahorro || '').toLowerCase() === 'simplificado';

    const res080Data = (() => {
        if (!isReforma) return null;
        if (isManualSource && elegidoSimplificado) {
            const em = local.emisiones_manual || {};
            const supFallback = local.superficie_manual || expediente?.oportunidades?.datos_calculo?.surface;
            return calculateRes080Simplificado({
                emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
                emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
                combOtrosIni: local.comb_otros_inicial,
                combOtrosFin: local.comb_otros_final,
                superficieInicial: local.superficie_manual_inicial || supFallback,
                superficieFinal: local.superficie_manual_final || local.superficie_manual_inicial || supFallback
            });
        }
        if (isManualSource) {
            const em = local.emisiones_manual || {};
            const supFallback = local.superficie_manual || expediente?.oportunidades?.datos_calculo?.surface;
            return calculateRes080FromEmissions({
                emiAcsIni: em.acs_ini, emiAcsFin: em.acs_fin,
                emiCalIni: em.cal_ini, emiCalFin: em.cal_fin,
                emiRefIni: em.ref_ini, emiRefFin: em.ref_fin,
                combAcsInicial: local.comb_acs_inicial,
                combAcsFinal: local.comb_acs_final,
                combCalefaccionInicial: local.comb_cal_inicial,
                combCalefaccionFinal: local.comb_cal_final,
                combRefrigeracionInicial: local.comb_ref_inicial,
                combRefrigeracionFinal: local.comb_ref_final,
                superficieInicial: local.superficie_manual_inicial || supFallback,
                superficieFinal: local.superficie_manual_final || local.superficie_manual_inicial || supFallback,
                // Con placas en algún CEE, sin la fotovoltaica (calculation.js, autoconsumoDeEmisiones).
                emiElecIni: em.electrico_ini, emiElecFin: em.electrico_fin,
                emiOtrosIni: em.otros_ini, emiOtrosFin: em.otros_fin,
                combOtrosIni: local.comb_otros_inicial, combOtrosFin: local.comb_otros_final,
            });
        }
        if (local.cee_inicial && local.cee_final) {
            // Con los dos .xml, el simplificado sale EXACTO: el propio certificado publica
            // el reparto por vector en <EmisionesCO2><ConsumoElectrico>/<ConsumoOtros>.
            // Con la energía final en los dos, calculateRes080 la lee sola y lo dice
            // (`metodoForzado: 'energia_final'`), elija lo que elija el selector.
            const conEnergiaFinal = !!(local.cee_inicial.energiaFinalVectores && local.cee_final.energiaFinalVectores);
            if (elegidoSimplificado && !conEnergiaFinal) {
                return calculateRes080SimplificadoFromXml({
                    xmlInicial: local.cee_inicial,
                    xmlFinal: local.cee_final,
                    xmlTextoInicial: local.xml_inicial,
                    xmlTextoFinal: local.xml_final,
                    combOtrosIni: local.comb_otros_inicial,
                    combOtrosFin: local.comb_otros_final,
                    superficieCustom: local.superficie_custom,
                });
            }
            return calculateRes080({
                xmlInicial: local.cee_inicial,
                xmlFinal: local.cee_final,
                xmlTextoInicial: local.xml_inicial,
                xmlTextoFinal: local.xml_final,
                combAcsInicial: local.comb_acs_inicial,
                combAcsFinal: local.comb_acs_final,
                combCalefaccionInicial: local.comb_cal_inicial,
                combCalefaccionFinal: local.comb_cal_final,
                combRefrigeracionInicial: local.comb_ref_inicial,
                combRefrigeracionFinal: local.comb_ref_final
            });
        }
        return null;
    })();
    // Con PLACAS en algún CEE el ahorro sale POR VECTOR aunque se haya elegido «por uso»
    // (calculation.js, autoconsumoDeXml / autoconsumoDeEmisiones): se pinta y se dice así.
    const forzadoPorPlacas = res080Data?.metodoForzado === 'autoconsumo';
    // Con los DOS .xml declarando la energía final, el ahorro es esa energía y no hay
    // método que elegir (calculation.js, calculateRes080 — 26RES080_OP86).
    const forzadoEnergiaFinal = res080Data?.metodoForzado === 'energia_final';
    const esSimplificado = elegidoSimplificado || forzadoPorPlacas || forzadoEnergiaFinal;

    // Mostrar con coma decimal (ES). Normalizar lo tecleado a coma.
    const ceeComma = (v) => (v === '' || v === null || v === undefined) ? '' : String(v).replace('.', ',');
    const ceeNormComma = (s) => (String(s).includes(',') ? String(s) : String(s).replace('.', ','));

    // Draft crudo para los inputs de emisiones (modo manual): lo que se teclea, sin
    // recalcular, para que el input no pelee con el re-render del motor (con coma decimal).
    // Las claves del draft son las mismas `type` que usa EfficiencyTable en sus onChange,
    // así que cada método declara las suyas: acs/cal/ref (detallado) o electrico/otros
    // (simplificado). Ambas viven en el MISMO `emisiones_manual`, con prefijos distintos:
    // cambiar de método y volver no puede borrar lo ya tecleado en el otro.
    const emissionDraft = esSimplificado ? {
        electrico: { ini: ceeComma(local.emisiones_manual?.electrico_ini), fin: ceeComma(local.emisiones_manual?.electrico_fin) },
        otros: { ini: ceeComma(local.emisiones_manual?.otros_ini), fin: ceeComma(local.emisiones_manual?.otros_fin) },
    } : {
        acs: { ini: ceeComma(local.emisiones_manual?.acs_ini), fin: ceeComma(local.emisiones_manual?.acs_fin) },
        cal: { ini: ceeComma(local.emisiones_manual?.cal_ini), fin: ceeComma(local.emisiones_manual?.cal_fin) },
        ref: { ini: ceeComma(local.emisiones_manual?.ref_ini), fin: ceeComma(local.emisiones_manual?.ref_fin) },
    };

    // type ∈ 'acs'|'cal'|'ref' (detallado) o 'electrico'|'otros' (simplificado)
    const handleEmissionChange = (type, isFinal, value) => {
        const key = `${type}_${isFinal ? 'fin' : 'ini'}`;
        const nextLocal = {
            ...local,
            emisiones_manual: { ...(local.emisiones_manual || {}), [key]: ceeNormComma(value) },
        };
        setLocal(nextLocal);
        onSave({ cee: nextLocal });
    };

    // Superficie inicial/final (modo manual), editable desde la fila de la tabla.
    const handleSuperficieChange = (isFinal, value) => {
        const key = isFinal ? 'superficie_manual_final' : 'superficie_manual_inicial';
        const nextLocal = { ...local, [key]: ceeNormComma(value) };
        setLocal(nextLocal);
        onSave({ cee: nextLocal });
    };
    const supDraft = {
        ini: ceeComma(local.superficie_manual_inicial),
        fin: ceeComma(local.superficie_manual_final),
    };

    // ¿La energía final se LEE del certificado (<EnergiaFinalVectores>) o se reconstruye
    // dividiendo emisiones entre su factor de paso?
    const esDeclarada = res080Data?.fuenteDatos === 'energia_final_declarada';
    // La restricción de "un único combustible no eléctrico" es de la vía por EMISIONES:
    // allí «otros combustibles» es UNA cifra de CO₂ que hay que dividir por UN factor.
    // Leyendo la energía final cada vector viene por separado y en kWh, así que sumar dos
    // combustibles es legítimo y no hay nada que avisar.
    const mezclaCombustibles = esDeclarada ? null : combustiblesNoElectricos({
        acs: local.comb_acs_inicial, cal: local.comb_cal_inicial, ref: local.comb_ref_inicial,
    });
    // Con .xml pero SIN energía final declarada, las emisiones salen del certificado pero el
    // COMBUSTIBLE no siempre: si el XML declara dos no eléctricos, `combustibleOtros` viene
    // null y no hay factor que aplicar. Se avisa y se elige en la fila «Otros combustibles».
    const faltaCombOtros = esSimplificado && !isManualSource && !esDeclarada
        && !(local.comb_otros_inicial || local.cee_inicial?.combustibleOtros)
        && Number(local.cee_inicial?.emisionesConsumoOtros) > 0;

    // Cargar un CEE por fichero (XML exacto u OCR IA) y volcarlo a la columna (inicial/final)
    // del expediente.
    //
    // RES060/RES093 (sin reforma): CeeDocumentsGrid lee `cee_inicial`/`cee_final` con la
    // MISMA forma que produce parseCeeXml() — así que aquí reproducimos EXACTAMENTE ese
    // efecto (demanda, superficie, combustible, fechas) como si se hubiera subido el .xml.
    //
    // RES080 (reforma): la tabla es de emisiones (emisiones_manual/comb_*/superficie_manual_*),
    // así que seguimos el flujo previo. Si la otra columna venía de un XML cargado, migramos
    // SUS emisiones a manual para no perderla (el path manual solo lee emisiones_manual).
    const applyCeeToExpediente = (data, target, meta = {}) => {
        // El CEE que el cliente trae de ANTES (otro técnico), en un encargo de un
        // solo certificado: va APARTE, nunca a una fase. Ver CeeAnteriorCliente.
        if (target === 'anterior') {
            const nextLocal = {
                ...local,
                cee_anterior: {
                    ...ceeToXmlShape(data),
                    _origen: data?.source || null,
                    _fichero: meta.fileNames?.[0] || null,
                    _cargado_at: new Date().toISOString(),
                },
            };
            setLocal(nextLocal);
            onSave({ cee: nextLocal });
            return;
        }
        const isFinal = target === 'final';

        if (!isReforma) {
            const xmlShaped = ceeToXmlShape(data);
            const nextLocal = conLitrosAcs({
                ...local,
                [isFinal ? 'cee_final' : 'cee_inicial']: xmlShaped,
                [isFinal ? 'fecha_visita_cee_final' : 'fecha_visita_cee_inicial']: xmlShaped.fechaVisita || local[isFinal ? 'fecha_visita_cee_final' : 'fecha_visita_cee_inicial'],
                [isFinal ? 'fecha_firma_cee_final' : 'fecha_firma_cee_inicial']: xmlShaped.fechaFirma || local[isFinal ? 'fecha_firma_cee_final' : 'fecha_firma_cee_inicial'],
                [isFinal ? 'comb_acs_final' : 'comb_acs_inicial']: xmlShaped.combustibleACS || local[isFinal ? 'comb_acs_final' : 'comb_acs_inicial'],
                [isFinal ? 'comb_cal_final' : 'comb_cal_inicial']: xmlShaped.combustibleCalefaccion || local[isFinal ? 'comb_cal_final' : 'comb_cal_inicial'],
            });
            setLocal(nextLocal);
            onSave({ cee: nextLocal });
            return;
        }

        const has = (v) => v !== undefined && v !== '' && v !== null;
        const em = { ...(local.emisiones_manual || {}) };
        const next = { ...local, cee_source: 'manual' };

        // Vuelca los valores de una columna (obj con emiAcs/emiCal/emiRef/combAcs/... /sup) al
        // lado 'ini'|'fin'. Solo escribe lo que tenga valor; refrigeración vacía → electricidad.
        const setCol = (col, side) => {
            if (!col) return;
            const sufComb = side === 'fin' ? 'final' : 'inicial';
            if (has(col.emiAcs)) em[`acs_${side}`] = ceeComma(col.emiAcs);
            if (has(col.emiCal)) em[`cal_${side}`] = ceeComma(col.emiCal);
            if (has(col.emiRef)) em[`ref_${side}`] = ceeComma(col.emiRef);
            next[`comb_acs_${sufComb}`] = col.combAcs || 'Gas Natural';
            next[`comb_cal_${sufComb}`] = col.combCal || 'Gas Natural';
            next[`comb_ref_${sufComb}`] = col.combRef || 'Electricidad peninsular';
            if (has(col.sup)) next[`superficie_manual_${sufComb}`] = ceeComma(col.sup);
            // Celdas del método SIMPLIFICADO (solo llegan por OCR: el .xml no publica el
            // reparto por vector). Se vuelcan siempre, esté activo el método o no — así el
            // dato está listo si luego se cambia de método.
            if (has(col.emiElec)) em[`electrico_${side}`] = ceeComma(col.emiElec);
            if (has(col.emiOtros)) em[`otros_${side}`] = ceeComma(col.emiOtros);
            if (has(col.combOtros)) next[`comb_otros_${sufComb}`] = col.combOtros;
        };
        // Emisiones de una columna a partir de un objeto XML ya cargado (parseCeeXml).
        const colFromXml = (xmlObj) => xmlObj ? {
            emiAcs: xmlObj.emisionesACS, emiCal: xmlObj.emisionesCalefaccion, emiRef: xmlObj.emisionesRefrigeracion,
            combAcs: xmlObj.combustibleACS, combCal: xmlObj.combustibleCalefaccion, combRef: xmlObj.combustibleRefrigeracion,
            sup: xmlObj.superficieHabitable,
        } : null;

        // Columna cargada (nueva).
        const c = ceeToColumn(data);
        setCol(c, isFinal ? 'fin' : 'ini');

        // Otra columna: si aún no tiene emisiones manuales pero había un XML, migrarlo.
        const otherSide = isFinal ? 'ini' : 'fin';
        const otherHasManual = ['acs', 'cal', 'ref'].some(k => has(em[`${k}_${otherSide}`]));
        if (!otherHasManual) {
            setCol(colFromXml(isFinal ? local.cee_inicial : local.cee_final), otherSide);
        }

        next.emisiones_manual = em;
        setLocal(next);
        onSave({ cee: next });
    };

    const renderRes060 = () => (
        <div className="space-y-8">
            <CeeDocumentsGrid
                ref={gridRef}
                apiBase={apiBase}
                secciones={secciones}
                expediente={expediente}
                onEditCliente={onEditCliente}
                certName={selectedCertName}
                ceeFiles={local.cee_files}
                onFilesChange={(newFiles, extraPatch) => {
                    setLocal(current => {
                        const nextFiles = typeof newFiles === 'function' ? newFiles(current.cee_files) : newFiles;
                        // extraPatch: cambios en el resto de `cee` que deben viajar en el
                        // MISMO guardado que los ficheros (p. ej. limpiar docs_validados al
                        // re-subir). Por onManualUpdate se perderían: ese usa el `local` del
                        // render, que aún no tiene los cee_files nuevos.
                        const patch = typeof extraPatch === 'function' ? extraPatch(current) : extraPatch;
                        const nextLocal = { ...current, ...(patch || {}), cee_files: nextFiles };
                        onSave({ cee: nextLocal });
                        return nextLocal;
                    });
                }}
                editMode={editMode}
                onXmlUploaded={(file, isFinal) => processXmlFile(file, isFinal)}
                demands={{
                    inicial: local.cee_inicial,
                    final: local.cee_final
                }}
                acsMethod={local.acs_method}
                numRooms={local.num_rooms}
                dacsManual={local.dacs_manual}
                dacsLitrosDia={local.dacs_litros_dia}
                onManualUpdate={(patch) => {
                    const nextLocal = { ...local, ...patch };
                    setLocal(nextLocal);
                    onSave({ cee: nextLocal });
                }}
                onAutoStatus={onAutoStatus}
                onForceNotify={async (phase, channels, template, customMessage, extra = {}) => {
                    if (!local.certificador_id) {
                        alert('Asigna primero un certificador');
                        return;
                    }
                    try {
                        const { data } = await axios.post(`${apiBase}/${expediente.id}/notify-certificador`, {
                            certificador_id: local.certificador_id,
                            sendEmail: channels.includes('email'),
                            sendWhatsApp: channels.includes('whatsapp'),
                            phase,
                            template,
                            // Dos ejes: qué esperamos (emisión/registro) y con qué tono.
                            espera: extra.espera || null,
                            tono: extra.tono || null,
                            dias: extra.dias ?? null,
                            customMessage: (customMessage || '').trim() || null,
                            priority: (extra.tono === 'urgent' || template === 'urgent') ? 'urgent' : 'normal'
                        });
                        // Éxito = confeti de papeles (efecto homogéneo con el envío de anexos).
                        fireSuccessConfetti();
                        // Solo interrumpimos con un aviso si algún canal no salió limpio.
                        const issues = [];
                        if (channels.includes('email') && !data.emailSent) issues.push('✉️ Email NO enviado');
                        if (channels.includes('whatsapp')) {
                            if (data.channels?.some(c => c.includes('encolado'))) issues.push('💬 WhatsApp encolado: se enviará cuando WhatsApp esté conectado.');
                            else if (!data.whatsAppSent) issues.push('💬 WhatsApp NO enviado (revisa el teléfono del certificador).');
                        }
                        if (issues.length) setTimeout(() => alert(issues.join('\n')), 600);
                        if (onRefresh) onRefresh();
                    } catch (err) {
                        alert(err.response?.data?.error || 'Error al notificar al certificador');
                    }
                }}
                onNotifyReview={async (phase, opts = {}) => {
                    try {
                        await axios.post(`${apiBase}/${expediente.id}/notify-review`, {
                            phase,
                            priority: opts.priority || 'normal',
                            techMessage: opts.techMessage || null,
                        });
                        alert(opts.priority === 'urgent'
                            ? '🚨 Revisión URGENTE solicitada. Brokergy ha sido avisado.'
                            : 'Revisión solicitada correctamente. Brokergy ha sido avisado.');
                        if (onRefresh) onRefresh();
                    } catch (err) {
                        alert(err.response?.data?.error || 'Error al solicitar revisión');
                    }
                }}
                onApproveCee={abrirValidar}
                onApproveSend={submitApprove}
                onRevisarCee={puedeRevisar ? setRevisionFase : null}
                onPreRevision={puedeRevisar ? preRevision : null}
                onGenerarFinal={puedeGenerarFinal ? () => setGenerarFinal(true) : null}
                // El .xml crudo de cada fase (del estado VIVO: el del expediente va
                // un refetch por detrás) → la etiqueta CE3X 2.3 / 3.1 de la rejilla.
                xmlTextos={{ inicial: local.xml_inicial || null, final: local.xml_final || null }}
                // «Presentar en el Registro» sale en la FASE que toca, no en la barra.
                onPresentar={!isCertificador ? (fase) => setPresentarCee(fase) : null}
                presentaLaCasa={esCertificadorDeLaCasa(selectedCert)}
            />

            {/* Cargar CEE por fichero (XML exacto u OCR IA) — alternativa a subir el .xml o
                editar a mano. Rellena cee_inicial/cee_final tal cual lo haría un .xml real. */}
            <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                <div className="flex items-center gap-2 text-slate-300 text-[10px] font-black uppercase tracking-widest shrink-0">
                    <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.9A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
                    Cargar CEE por fichero
                </div>
                <p className="text-[10px] text-slate-500 leading-relaxed flex-1">
                    {unaFase ? (
                        <>Sube el CEE de este encargo si solo tienes el PDF (<b className="text-slate-300">.xml exacto</b>, o <b className="text-slate-300">PDF/fotos con OCR</b>), o el <b className="text-slate-300">CEE que el cliente tenía de antes</b> (de otro técnico) para comparar el consumo de energía primaria no renovable — la deducción del IRPF.</>
                    ) : (
                        <>Sube el CEE de una columna (<b className="text-slate-300">.xml exacto</b>, o <b className="text-slate-300">PDF/fotos con OCR</b>) y rellenamos demanda de calefacción, superficie y combustible. Útil si solo tienes el PDF.</>
                    )}
                </p>
                <div className="flex gap-2 shrink-0 max-md:flex-wrap">
                    <button
                        type="button"
                        onClick={() => {
                            // En un encargo de UN solo CEE la fase "inicial" es el de ESTE
                            // encargo: cargar ahí el certificado de antes del cliente
                            // pisaba sus datos sin decir nada. Con el .xml ya subido, se
                            // pregunta antes.
                            if (unaFase && (local.xml_inicial || local.cee_files?.inicial?.xml)
                                && !window.confirm('Este encargo ya tiene el .xml de su CEE. Cargar aquí otro fichero SUSTITUYE sus datos (demanda, superficie, fechas).\n\nSi lo que tienes es el CEE de ANTES del cliente (de otro técnico), cárgalo con «CEE anterior del cliente».\n\n¿Sustituir los datos del CEE de este encargo?')) return;
                            setCeeLoadTarget('inicial');
                        }}
                        className="flex items-center gap-2 px-3 py-2 max-md:flex-1 max-md:justify-center max-md:py-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
                    >
                        <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                        {unaFase ? 'CEE de este encargo' : 'CEE inicial'}
                    </button>
                    {unaFase && (
                    <button
                        type="button"
                        onClick={() => setCeeLoadTarget('anterior')}
                        className="flex items-center gap-2 px-3 py-2 max-md:flex-1 max-md:justify-center max-md:py-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
                    >
                        <svg className="w-3.5 h-3.5 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                        CEE anterior del cliente
                    </button>
                    )}
                    {secciones.includes('final') && (
                    <button
                        type="button"
                        onClick={() => setCeeLoadTarget('final')}
                        className="flex items-center gap-2 px-3 py-2 max-md:flex-1 max-md:justify-center max-md:py-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
                    >
                        <svg className="w-3.5 h-3.5 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                        CEE final
                    </button>
                    )}
                </div>
            </div>
        </div>
    );

    const renderRes080 = () => (
        <div className="space-y-8">
            <CeeDocumentsGrid
                ref={gridRef}
                apiBase={apiBase}
                secciones={secciones}
                expediente={expediente}
                onEditCliente={onEditCliente}
                certName={selectedCertName}
                ceeFiles={local.cee_files}
                onFilesChange={(newFiles, extraPatch) => {
                    setLocal(current => {
                        const nextFiles = typeof newFiles === 'function' ? newFiles(current.cee_files) : newFiles;
                        // extraPatch: cambios en el resto de `cee` que deben viajar en el
                        // MISMO guardado que los ficheros (p. ej. limpiar docs_validados al
                        // re-subir). Por onManualUpdate se perderían: ese usa el `local` del
                        // render, que aún no tiene los cee_files nuevos.
                        const patch = typeof extraPatch === 'function' ? extraPatch(current) : extraPatch;
                        const nextLocal = { ...current, ...(patch || {}), cee_files: nextFiles };
                        onSave({ cee: nextLocal });
                        return nextLocal;
                    });
                }}
                editMode={editMode}
                onXmlUploaded={(file, isFinal) => processXmlFile(file, isFinal)}
                demands={{
                    inicial: local.cee_inicial,
                    final: local.cee_final
                }}
                acsMethod={local.acs_method}
                numRooms={local.num_rooms}
                dacsManual={local.dacs_manual}
                dacsLitrosDia={local.dacs_litros_dia}
                onManualUpdate={(patch) => {
                    const nextLocal = { ...local, ...patch };
                    setLocal(nextLocal);
                    onSave({ cee: nextLocal });
                }}
                onAutoStatus={onAutoStatus}
                onForceNotify={async (phase, channels, template, customMessage, extra = {}) => {
                    if (!local.certificador_id) {
                        alert('Asigna primero un certificador');
                        return;
                    }
                    try {
                        const { data } = await axios.post(`${apiBase}/${expediente.id}/notify-certificador`, {
                            certificador_id: local.certificador_id,
                            sendEmail: channels.includes('email'),
                            sendWhatsApp: channels.includes('whatsapp'),
                            phase,
                            template,
                            // Dos ejes: qué esperamos (emisión/registro) y con qué tono.
                            espera: extra.espera || null,
                            tono: extra.tono || null,
                            dias: extra.dias ?? null,
                            customMessage: (customMessage || '').trim() || null,
                            priority: (extra.tono === 'urgent' || template === 'urgent') ? 'urgent' : 'normal'
                        });
                        // Éxito = confeti de papeles (efecto homogéneo con el envío de anexos).
                        fireSuccessConfetti();
                        // Solo interrumpimos con un aviso si algún canal no salió limpio.
                        const issues = [];
                        if (channels.includes('email') && !data.emailSent) issues.push('✉️ Email NO enviado');
                        if (channels.includes('whatsapp')) {
                            if (data.channels?.some(c => c.includes('encolado'))) issues.push('💬 WhatsApp encolado: se enviará cuando WhatsApp esté conectado.');
                            else if (!data.whatsAppSent) issues.push('💬 WhatsApp NO enviado (revisa el teléfono del certificador).');
                        }
                        if (issues.length) setTimeout(() => alert(issues.join('\n')), 600);
                        if (onRefresh) onRefresh();
                    } catch (err) {
                        alert(err.response?.data?.error || 'Error al notificar al certificador');
                    }
                }}
                onNotifyReview={async (phase, opts = {}) => {
                    try {
                        await axios.post(`${apiBase}/${expediente.id}/notify-review`, {
                            phase,
                            priority: opts.priority || 'normal',
                            techMessage: opts.techMessage || null,
                        });
                        alert(opts.priority === 'urgent'
                            ? '🚨 Revisión URGENTE solicitada. Brokergy ha sido avisado.'
                            : 'Revisión solicitada correctamente. Brokergy ha sido avisado.');
                        if (onRefresh) onRefresh();
                    } catch (err) {
                        alert(err.response?.data?.error || 'Error al solicitar revisión');
                    }
                }}
                onApproveCee={abrirValidar}
                onApproveSend={submitApprove}
                onRevisarCee={puedeRevisar ? setRevisionFase : null}
                onPreRevision={puedeRevisar ? preRevision : null}
                // El .xml crudo de cada fase (del estado VIVO: el del expediente va
                // un refetch por detrás) → la etiqueta CE3X 2.3 / 3.1 de la rejilla.
                xmlTextos={{ inicial: local.xml_inicial || null, final: local.xml_final || null }}
                // «Presentar en el Registro» sale en la FASE que toca, no en la barra.
                onPresentar={!isCertificador ? (fase) => setPresentarCee(fase) : null}
                presentaLaCasa={esCertificadorDeLaCasa(selectedCert)}
            />

            {/* En modo MANUAL (sin .xml): aviso de que todo (incluida la superficie) se edita en la tabla */}
            {isManualSource && (
                <div className="bg-amber-500/5 border border-amber-500/20 rounded-2xl p-4 flex items-center gap-3">
                    <div className="flex items-center gap-2 text-amber-400 text-[10px] font-black uppercase tracking-widest shrink-0">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                        </svg>
                        CEE Manual (sin XML)
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed">
                        Edita en la tabla la <b className="text-slate-300">superficie</b> (inicial/final, pueden diferir entre CEEs), el <b className="text-slate-300">combustible</b> y las <b className="text-slate-300">emisiones</b> de CO₂ de cada consumo; el consumo y el ahorro se recalculan con el factor de paso.
                    </p>
                </div>
            )}

            {/* Cargar CEE por fichero (XML exacto u OCR IA) — disponible en cualquier modo.
                Al cargar, la tabla pasa a modo manual (editable) y la otra columna se conserva. */}
            {isReforma && (
                <div className="bg-white/[0.02] border border-white/10 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                    <div className="flex items-center gap-2 text-slate-300 text-[10px] font-black uppercase tracking-widest shrink-0">
                        <svg className="w-4 h-4 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.9A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
                        Cargar CEE por fichero
                    </div>
                    <p className="text-[10px] text-slate-500 leading-relaxed flex-1">
                        Sube el CEE de una columna (<b className="text-slate-300">.xml exacto</b>, o <b className="text-slate-300">PDF/fotos con OCR</b>) y rellenamos emisiones, combustible y superficie. Útil si solo tienes el PDF.
                    </p>
                    <div className="flex gap-2 shrink-0">
                        <button
                            type="button"
                            onClick={() => setCeeLoadTarget('inicial')}
                            className="flex items-center gap-2 px-3 py-2 max-md:flex-1 max-md:justify-center max-md:py-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
                        >
                            <svg className="w-3.5 h-3.5 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                            CEE inicial
                        </button>
                        {secciones.includes('final') && (
                        <button
                            type="button"
                            onClick={() => setCeeLoadTarget('final')}
                            className="flex items-center gap-2 px-3 py-2 max-md:flex-1 max-md:justify-center max-md:py-3.5 rounded-lg bg-white/5 hover:bg-white/10 border border-white/10 text-white text-[9px] font-black uppercase tracking-widest transition-all active:scale-95"
                        >
                            <svg className="w-3.5 h-3.5 text-cyan-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4" /></svg>
                            CEE final
                        </button>
                        )}
                    </div>
                </div>
            )}

            {res080Data ? (
                <div className="bg-slate-900 border border-white/10 rounded-[2rem] p-8 shadow-2xl overflow-hidden">
                    <h4 className="text-sm font-black text-white uppercase tracking-widest mb-8 flex items-center gap-2">
                        <span className="w-2 h-2 bg-brand rounded-full" /> Resultados Comparativos
                    </h4>
                    {forzadoPorPlacas && (
                        <div className="-mt-4 mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                            <div className="text-[10px] font-black text-amber-300 uppercase tracking-widest mb-1">☀️ Con placas solares: la fotovoltaica no cuenta</div>
                            <p className="text-[11px] text-white/50 leading-relaxed">
                                El CEE {res080Data.autoconsumoM2?.inicial > 0 && res080Data.autoconsumoM2?.final > 0 ? 'inicial y el final declaran'
                                    : res080Data.autoconsumoM2?.inicial > 0 ? 'inicial declara' : 'final declara'} electricidad
                                autoconsumida ({[res080Data.autoconsumoM2?.inicial, res080Data.autoconsumoM2?.final]
                                    .filter(v => v > 0).map(v => `${String(v).replace('.', ',')} kWh/m²·año`).join(' · ')}),
                                que CE3X resta del total del vector eléctrico. Aquí <b className="text-white/70">no se resta</b>: el
                                vector eléctrico va en bruto (la suma de sus usos), porque la fotovoltaica no es ahorro de
                                energía final (Directiva (UE) 2023/1791, anexo V; Recomendación (UE) 2024/1590, apartado 7.8).
                                El Certificado RES080 lo explica.
                            </p>
                        </div>
                    )}
                    {esSimplificado && (
                        <p className="-mt-5 mb-6 text-[11px] text-white/40 leading-relaxed">
                            {esDeclarada ? (
                                <>Método <b className="text-white/70">simplificado</b>: se lee la <b className="text-white/70">energía
                                final que declara el propio certificado</b> por vector energético (<i>EnergiaFinalVectores</i> del
                                .xml). No se estima nada — el ahorro es la diferencia entre los kWh del CEE anterior y el
                                posterior. Vectores con consumo:{' '}
                                <b className="text-white/70">{(res080Data?.vectores?.inicial || []).map(v => v.nombre).join(' · ') || '—'}</b>.</>
                            ) : (
                                <>Método <b className="text-white/70">simplificado</b>: el ahorro sale de las emisiones globales del
                                edificio que declara el CEE, separadas en <b className="text-white/70">consumo eléctrico</b> y
                                <b className="text-white/70"> otros combustibles</b>, divididas por su factor de paso. Se usa cuando
                                un mismo servicio tiene dos generadores y el certificado no dice qué parte consume cada uno. Solo
                                vale si en todo el edificio hay un único combustible no eléctrico.</>
                            )}
                        </p>
                    )}
                    {faltaCombOtros && (
                        <div className="-mt-2 mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                            <div className="text-[10px] font-black text-amber-300 uppercase tracking-widest mb-1">⚠️ Falta saber qué combustible es</div>
                            <p className="text-[11px] text-white/50 leading-relaxed">
                                El certificado declara emisiones por otros combustibles, pero no un único combustible no
                                eléctrico del que deducirlas. Elígelo en la fila <b className="text-white/70">«Otros
                                combustibles»</b> de la tabla: sin él no hay factor de paso que aplicar y ese consumo
                                cuenta como cero.
                            </p>
                        </div>
                    )}
                    {/* Aviso (no bloquea): con dos combustibles no eléctricos distintos, la fila
                        "otros combustibles" del CEE suma dos factores de paso y no se puede deshacer. */}
                    {esSimplificado && mezclaCombustibles?.mixto && (
                        <div className="-mt-2 mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                            <div className="text-[10px] font-black text-amber-300 uppercase tracking-widest mb-1">⚠️ Más de un combustible no eléctrico</div>
                            <p className="text-[11px] text-white/50 leading-relaxed">
                                En los usos ya cargados aparecen <b className="text-white/70">{mezclaCombustibles.lista.join(' y ')}</b>.
                                Compruébalo antes de dar el ahorro por bueno: si de verdad solo hay uno, corrige el combustible del otro uso.
                            </p>
                        </div>
                    )}
                    <EfficiencyTable
                        res080={res080Data}
                        editable={editMode}
                        categories={esSimplificado ? CATEGORIES_SIMPLIFICADO : undefined}
                        onFuelChange={(type, isFinal, value) => {
                            // 'otros' (simplificado) → comb_otros_*; el resto → comb_acs/cal/ref_*.
                            const key = `comb_${type}_${isFinal ? 'final' : 'inicial'}`;
                            const nextLocal = { ...local, [key]: value };
                            setLocal(nextLocal);
                            onSave({ cee: nextLocal });
                        }}
                        onEmissionChange={isManualSource ? handleEmissionChange : undefined}
                        emissionDraft={isManualSource ? emissionDraft : undefined}
                        superficieDraft={isManualSource ? supDraft : undefined}
                        onSuperficieChange={isManualSource ? handleSuperficieChange : undefined}
                    />
                    {/* Por uso y por vector: qué cubre cada generador y el sistema ficticio por defecto */}
                    {res080Data?.cobertura && <CoberturaGeneradores res080={res080Data} />}
                </div>
            ) : (
                <div className="p-20 text-center bg-white/[0.01] border border-dashed border-white/10 rounded-[3rem] max-md:p-8 max-md:rounded-2xl">
                    <p className="text-white/20 font-black uppercase tracking-widest text-xs">
                        {isManualSource ? 'Activa "Editar Módulo" e introduce las emisiones del CEE' : 'Sube los archivos XML para ver resultados'}
                    </p>
                </div>
            )}
        </div>
    );

    // Nombre y contacto del certificador seleccionado, para los popups.
    const selectedCert = certificadores.find(c => String(c.id_empresa) === String(local.certificador_id)) || null;
    const selectedCertName = selectedCert ? (selectedCert.razon_social || selectedCert.acronimo) : '';
    const selectedCertTel = telefonoDe(selectedCert);
    const selectedCertEmail = emailDe(selectedCert);

    return (
        <div className="space-y-6">
            {generarFinal && (
                <CeeFinalDesdeMedidaModal
                    expediente={expediente}
                    apiBase={apiBase}
                    onClose={() => setGenerarFinal(false)}
                />
            )}
            {revisionFase && (
                <RevisionCeeModal
                    expediente={expediente}
                    fase={revisionFase}
                    apiBase={apiBase}
                    onClose={() => setRevisionFase(null)}
                    onRefresh={onRefresh}
                    // El visto bueno solo si la fase lo espera: un CEE ya
                    // validado o registrado se puede revisar, no volver a validar.
                    onApprove={pendienteVistoBueno(revisionFase)
                        ? (f) => { setRevisionFase(null); abrirValidar(f); }
                        : undefined}
                />
            )}

            {/* ─── Popup de validación CEE (approve-cee) ─────────────────── */}
            {showApprovePopup && (
                <div className="fixed inset-0 z-[500] flex items-center justify-center bg-black/70 backdrop-blur-sm animate-fade-in max-md:items-end" onClick={() => { if (!approveLoading) setShowApprovePopup(false); }}>
                    <div className="bg-bkg-deep border border-white/10 rounded-2xl p-6 max-w-md md:max-w-3xl w-full mx-4 shadow-2xl max-h-[90vh] overflow-y-auto custom-scrollbar max-md:mx-0 max-md:p-0 max-md:rounded-b-none max-md:rounded-t-3xl max-md:max-h-[92dvh] max-md:flex max-md:flex-col max-md:overflow-hidden" onClick={e => e.stopPropagation()}>
                        {approveResult ? (
                            <div className="text-center py-4 max-md:px-5 max-md:py-8">
                                <div className={`w-14 h-14 rounded-full flex items-center justify-center mx-auto mb-4 border ${approveResult.type === 'ok' ? 'bg-emerald-500/20 border-emerald-500/30' : 'bg-red-500/20 border-red-500/30'}`}>
                                    {approveResult.type === 'ok' ? (
                                        <svg className="w-7 h-7 text-emerald-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" /></svg>
                                    ) : (
                                        <svg className="w-7 h-7 text-red-400" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                    )}
                                </div>
                                <p className={`text-sm font-bold ${approveResult.type === 'ok' ? 'text-emerald-400' : 'text-red-400'}`}>{approveResult.text}</p>
                                <button onClick={() => setShowApprovePopup(false)} className="mt-4 px-6 py-2 bg-white/5 border border-white/10 rounded-xl text-white/60 text-xs font-black uppercase hover:text-white transition-all">Cerrar</button>
                            </div>
                        ) : (
                            <>
                                <div className="flex items-center gap-3 mb-5 max-md:shrink-0 max-md:mb-0 max-md:px-5 max-md:pt-4 max-md:pb-3 max-md:border-b max-md:border-white/[0.06]">
                                    <div className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${approvePriority === 'urgent' ? 'bg-red-500/20' : 'bg-emerald-500/20'}`}>
                                        <svg className={`w-5 h-5 ${approvePriority === 'urgent' ? 'text-red-400' : 'text-emerald-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" /></svg>
                                    </div>
                                    <div>
                                        <h4 className="text-sm font-black text-white uppercase tracking-widest">
                                            Validar {approvePendingPhase === 'final' ? 'CEE Final' : 'CEE Inicial'}
                                            {approvePriority === 'urgent' && <span className="text-red-400"> · 🚨 Urgente</span>}
                                        </h4>
                                        <p className="text-[10px] text-white/40">
                                            {approvePriority === 'urgent'
                                                ? 'Luz verde con petición de registro URGENTE en Industria'
                                                : 'El certificador recibirá luz verde para registrar en Industria'}
                                        </p>
                                    </div>
                                </div>

                                <div className="max-md:flex-1 max-md:overflow-y-auto max-md:overscroll-contain max-md:px-5 max-md:py-4">
                                {/* El AGENTE IA no firma ni registra: el visto bueno le llegaría a
                                    nadie. Se dice ANTES de pulsar, con lo que hay que hacer. */}
                                {esAgenteIa(selectedCert) && (
                                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2.5 mb-4 text-[11px] text-amber-300 leading-snug">
                                        🤖 El certificador asignado es el <strong>Agente IA</strong>, que no firma ni registra: a él no le llega
                                        nada. Asigna antes el técnico que lo firma y lo presenta en Industria.
                                    </div>
                                )}
                                {/* Prioridad: en urgente el mensaje lleva 🚨 y el email sale marcado. */}
                                <p className="text-[9px] font-black text-white/30 uppercase tracking-widest mb-2">Prioridad</p>
                                <div className="flex gap-2 mb-5">
                                    <button
                                        type="button"
                                        onClick={() => changeApprovePriority('normal')}
                                        disabled={approveLoading}
                                        className={`flex-1 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all border ${
                                            approvePriority === 'normal'
                                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                                : 'border-white/5 text-white/20 hover:text-white/40'
                                        }`}
                                    >✅ Normal</button>
                                    <button
                                        type="button"
                                        onClick={() => changeApprovePriority('urgent')}
                                        disabled={approveLoading}
                                        className={`flex-1 py-2.5 rounded-xl text-[9px] font-black uppercase tracking-widest transition-all border ${
                                            approvePriority === 'urgent'
                                                ? 'bg-red-500/10 border-red-500/40 text-red-400'
                                                : 'border-white/5 text-white/20 hover:text-white/40'
                                        }`}
                                    >🚨 Urgente</button>
                                </div>

                                {/* Los CANALES ya no están aquí: viven en la barra inferior,
                                    pegados al botón de validar. Eran lo primero del cuerpo y
                                    el botón lo último, así que había que recorrer el popup
                                    entero —mensaje incluido— para ver con qué se enviaba. */}

                                {/* Con qué fecha tiene que firmar. Va ARRIBA, antes de los
                                    adjuntos y del mensaje: es el dato que se equivoca y el
                                    que hay que mirar antes de mandar nada. Autofirma sella
                                    con el reloj del ordenador de quien firma, así que la app
                                    no puede imponerla — solo pedirla aquí y comprobarla
                                    cuando el documento vuelva. */}
                                <div className="mb-5 px-3 py-3 rounded-xl bg-white/[0.03] border border-white/10">
                                    <label className="block text-[9px] font-black text-white/30 uppercase tracking-widest mb-1.5">
                                        Fecha con la que debe firmar
                                    </label>
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <input
                                            type="date"
                                            value={approveFechaFirma || ''}
                                            onChange={e => setApproveFechaFirma(e.target.value)}
                                            disabled={approveLoading}
                                            className="px-3 py-2 rounded-lg bg-white/5 border border-white/10 text-white text-[13px] focus:border-brand/50 outline-none"
                                        />
                                        <span className="text-[10px] text-white/35 normal-case leading-snug flex-1 min-w-[200px]">
                                            Sale del propio certificado. Va en el aviso, y cuando nos devuelva
                                            el PDF firmado se comprueba que la firma lleve esta fecha.
                                        </span>
                                    </div>
                                </div>

                                {/* Lo que viaja con el aviso (solo con email) y lo que se deja
                                    en la carpeta de Drive (con cualquier canal). */}
                                <div className="space-y-2 mb-5">
                                {approveChannels.includes('email') && (<>
                                        <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer hover:border-emerald-500/30 transition-colors">
                                            <input
                                                type="checkbox"
                                                checked={approveAttachFiles}
                                                onChange={e => setApproveAttachFiles(e.target.checked)}
                                                disabled={approveLoading}
                                                className="mt-0.5 w-4 h-4 accent-emerald-500 shrink-0"
                                            />
                                            <span className="text-[10px] text-white/60 leading-snug normal-case">
                                                <b className="text-white/80">Adjuntar los archivos del CEE al email</b> (además del enlace de descarga).
                                            </span>
                                        </label>
                                        {/* Va aquí porque es el momento en que el certificador puede
                                            presentar. Fuera de Castilla-La Mancha no hay borrador y el
                                            correo sale igual, sin adjunto y sin fallar. */}
                                        <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer hover:border-emerald-500/30 transition-colors">
                                            <input
                                                type="checkbox"
                                                checked={approveBorrador}
                                                onChange={e => setApproveBorrador(e.target.checked)}
                                                disabled={approveLoading}
                                                className="mt-0.5 w-4 h-4 accent-emerald-500 shrink-0"
                                            />
                                            <span className="text-[10px] text-white/60 leading-snug normal-case">
                                                <b className="text-white/80">Adjuntar el borrador de presentación</b> — qué va en cada
                                                casilla del formulario del Registro. Solo para Castilla-La Mancha.
                                            </span>
                                        </label>
                                </>)}
                                        {/* Fuera del bloque del email: quien presenta abriendo la
                                            carpeta lo necesita aunque no salga ningún correo. */}
                                        <label className="flex items-start gap-2.5 px-3 py-2.5 rounded-xl bg-white/[0.03] border border-white/10 cursor-pointer hover:border-emerald-500/30 transition-colors">
                                            <input
                                                type="checkbox"
                                                checked={approveBorradorDrive}
                                                onChange={e => setApproveBorradorDrive(e.target.checked)}
                                                disabled={approveLoading}
                                                className="mt-0.5 w-4 h-4 accent-emerald-500 shrink-0"
                                            />
                                            <span className="text-[10px] text-white/60 leading-snug normal-case">
                                                <b className="text-white/80">Guardar el borrador en Drive</b> — en la carpeta del
                                                {approvePendingPhase === 'final' ? ' CEE final' : ' CEE inicial'}, junto a los ficheros
                                                que se anexan: para presentarlo con solo abrir la carpeta. Si ya había uno, se sustituye.
                                            </span>
                                        </label>
                                </div>

                                {/* Mensaje editable (homogéneo con el popup de notificar) */}
                                <div className="flex items-center justify-between mb-2">
                                    <p className="text-[9px] font-black text-white/30 uppercase tracking-widest">Mensaje al certificador</p>
                                    <button
                                        type="button"
                                        onClick={() => setApproveMessage(approveTemplateFor(approvePriority))}
                                        disabled={approveLoading}
                                        className="text-[9px] font-black uppercase tracking-widest text-white/30 hover:text-emerald-400 transition-colors disabled:opacity-40"
                                        title="Restaurar el texto por defecto"
                                    >↺ Restaurar plantilla</button>
                                </div>
                                <MensajeEditable
                                    value={approveMessage}
                                    onChange={setApproveMessage}
                                    disabled={approveLoading}
                                    placeholder="Escribe el mensaje que se enviará al certificador…"
                                    rows={9}
                                    maxLength={2000}
                                    focusClass="focus:border-emerald-500/40"
                                    className="mb-1"
                                />
                                <div className="flex items-center justify-between mb-4">
                                    <p className="text-[9px] text-white/25 leading-snug">
                                        Puedes editarlo libremente.{approveChannels.includes('email') ? ' El email mantiene la cabecera de marca y los botones de acceso.' : ''}
                                    </p>
                                    <p className="text-[9px] text-white/20 shrink-0 ml-3">{approveMessage.length}/2000</p>
                                </div>

                                {/* Nota adicional: va aparte de la plantilla para que
                                    "Restaurar plantilla" no se la lleve por delante. */}
                                <p className="text-[9px] font-black text-white/30 uppercase tracking-widest mb-2">Nota adicional (opcional)</p>
                                <textarea
                                    value={approveNota}
                                    onChange={e => setApproveNota(e.target.value)}
                                    disabled={approveLoading}
                                    placeholder="Cualquier aclaración para este envío concreto. Se añade al final del mensaje, en WhatsApp y en el email."
                                    rows={3}
                                    maxLength={1000}
                                    className="w-full bg-black/30 border border-white/10 rounded-xl p-3 text-sm leading-relaxed text-white normal-case placeholder:text-white/20 focus:outline-none focus:border-emerald-500/40 resize-none mb-1"
                                />
                                <div className="flex items-center justify-end mb-4">
                                    <p className="text-[9px] text-white/20 shrink-0">{approveNota.length}/1000</p>
                                </div>

                                {/* Enlaces que se AÑADEN automáticamente al final del mensaje. */}
                                <div className="mb-5 px-3 py-3 rounded-xl bg-emerald-500/[0.04] border border-emerald-500/20">
                                    <p className="text-[9px] font-black text-emerald-400/80 uppercase tracking-widest mb-2">Se añadirán al mensaje automáticamente</p>
                                    <div className="space-y-2">
                                        <div className="flex items-start gap-2">
                                            <span className="text-sm leading-none mt-0.5">📥</span>
                                            <div className="min-w-0 flex-1">
                                                <p className="text-[10px] text-white/70 font-bold normal-case">Descargar el CEE para presentarlo</p>
                                                {approveLinks?.presentFolderLink
                                                    ? <a href={approveLinks.presentFolderLink} target="_blank" rel="noopener noreferrer" className="text-[9px] text-brand/80 hover:text-brand break-all">{approveLinks.presentFolderLink}</a>
                                                    : <p className="text-[9px] text-white/25">{approveLinks ? 'La carpeta CEE aún no existe (se creará al enviar).' : 'Cargando enlace…'}</p>}
                                            </div>
                                        </div>
                                        <div className="flex items-start gap-2">
                                            <span className="text-sm leading-none mt-0.5">📤</span>
                                            <div className="min-w-0 flex-1">
                                                <p className="text-[10px] text-white/70 font-bold normal-case">Subir el CEE registrado (etiqueta + justificante)</p>
                                                {approveLinks?.ceeUploadLink
                                                    ? <a href={approveLinks.ceeUploadLink} target="_blank" rel="noopener noreferrer" className="text-[9px] text-brand/80 hover:text-brand break-all">{approveLinks.ceeUploadLink}</a>
                                                    : <p className="text-[9px] text-white/25">Cargando enlace…</p>}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                </div>

                                {/* Barra inferior: los canales, y pegado a ellos lo único
                                    irreversible. El email y el teléfono a los que va el
                                    mensaje se leen DENTRO de la píldora del canal —
                                    comprobarlos es justo lo que se hace antes de pulsar. */}
                                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between max-md:shrink-0 max-md:px-5 max-md:pt-3 max-md:border-t max-md:border-white/[0.06] max-md:pb-[calc(1rem+env(safe-area-inset-bottom))]">
                                    <div className="flex items-center gap-2">
                                        <CanalChip
                                            canal="email" nombre="Email"
                                            activo={approveChannels.includes('email')}
                                            disponible={!!selectedCertEmail}
                                            detalle={selectedCertEmail}
                                            motivo="no consta en su ficha"
                                            bloqueado={approveLoading}
                                            onClick={() => setApproveChannels(prev => prev.includes('email') ? prev.filter(c => c !== 'email') : [...prev, 'email'])}
                                        />
                                        <CanalChip
                                            canal="whatsapp" nombre="WhatsApp"
                                            activo={approveChannels.includes('whatsapp')}
                                            disponible={!!selectedCertTel}
                                            detalle={selectedCertTel}
                                            motivo="no consta en su ficha"
                                            bloqueado={approveLoading}
                                            onClick={() => setApproveChannels(prev => prev.includes('whatsapp') ? prev.filter(c => c !== 'whatsapp') : [...prev, 'whatsapp'])}
                                        />
                                    </div>
                                    <div className="flex gap-3 shrink-0">
                                    {/* Sin email NI teléfono no hay nada que marcar: hay que
                                        decirlo, porque el botón solo sabe pedir un canal. */}
                                    {!selectedCertEmail && !selectedCertTel && (
                                        <span className="self-center text-[9px] font-bold uppercase tracking-widest text-amber-400/80 whitespace-nowrap">Sin email ni teléfono</span>
                                    )}
                                    <button
                                        onClick={() => setShowApprovePopup(false)}
                                        disabled={approveLoading}
                                        className="flex-1 sm:flex-none px-4 py-2.5 max-md:py-3.5 rounded-xl border border-white/10 text-white/50 text-[11px] font-black uppercase tracking-widest hover:text-white hover:border-white/20 transition-all"
                                    >Cancelar</button>
                                    <button
                                        onClick={handleApproveConfirm}
                                        disabled={approveLoading || approveChannels.length === 0}
                                        className={`flex-1 sm:flex-none px-5 py-2.5 text-[11px] font-black uppercase tracking-widest rounded-xl shadow-lg transition-all active:scale-95 disabled:opacity-50 flex items-center justify-center gap-2 ${
                                            approvePriority === 'urgent'
                                                ? 'bg-red-500 text-white shadow-red-500/30'
                                                : 'bg-emerald-500 text-black shadow-emerald-500/20'
                                        }`}
                                    >
                                        {approveLoading ? (
                                            <><div className="w-4 h-4 border-2 border-black/20 border-t-black rounded-full animate-spin" />Validando...</>
                                        ) : (approveChannels.length === 0
                                            ? 'Selecciona un canal'
                                            /* Los canales ya se leen en las píldoras de arriba —
                                               repetirlos aquí ("Email + WhatsApp") es lo que
                                               desbordaba el botón. */
                                            : (approvePriority === 'urgent' ? '🚨 Validar URGENTE' : '✅ Validar y enviar'))}
                                    </button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                </div>
            )}

            {/* ─── Popup de notificación al certificador ───────────────────
                Componente COMPARTIDO con la pestaña Seguimiento: el encargo que sale
                desde la cola de trabajo es el mismo que sale desde aquí. */}
            {showCertPopup && selectedCert && (
                <EncargoCertificadorModal
                    key={selectedCert.id_empresa}
                    expedienteId={expedienteId}
                    numExp={numExp}
                    clienteNombre={clienteNombre}
                    ceeFolderLink={ceeFolderLink}
                    certificador={selectedCert}
                    certAnterior={expediente?.cee?.certificador_id || null}
                    apiBase={apiBase}
                    msgCtx={msgCtx}
                    onAntesDeEnviar={async () => {
                        // Persistir el resto del CEE (XML, fechas, ACS…). El certificador
                        // lo persiste el propio endpoint de notificación.
                        await onSave({ cee: local });
                        savedCertId.current = local.certificador_id;
                    }}
                    onHecho={() => { if (onRefresh) onRefresh(); }}
                    onCerrar={cerrarCertPopup}
                />
            )}
            {/* Cabecera. En MÓVIL se apila y el selector de técnico sube a lo primero
                (`max-md:order-first`): en una sola fila quedaba empujado fuera de la
                pantalla por el título y los grupos de pestañas, y el módulo recorta,
                así que asignar certificador desde el teléfono era imposible. El
                escritorio no cambia: todas las reglas móviles van en `max-md:`. */}
            <div className="flex items-center justify-between flex-wrap gap-4 max-md:flex-col max-md:items-stretch max-md:gap-3">
                <div className="flex items-center gap-5 max-md:flex-col max-md:items-stretch max-md:gap-3 max-md:min-w-0">
                    <h3 className="text-xs font-black text-white uppercase tracking-widest border-l-2 border-brand pl-4">Certs. Energéticos</h3>
                    {!isReforma && !isCertificador && (
                        <div className="flex items-center gap-1 bg-white/[0.03] p-1 rounded-xl border border-white/[0.06] max-md:w-full">
                            {['xml', 'aportado'].map(t => (
                                <button
                                    key={t}
                                    onClick={() => {
                                        const nextLocal = { ...local, tipo: t };
                                        setLocal(nextLocal);
                                        onSave({ cee: nextLocal });
                                    }}
                                    className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all cursor-pointer max-md:flex-1 max-md:py-3.5 max-md:text-[10px] ${
                                        local.tipo === t ? 'bg-brand text-black' : 'text-white/30'
                                    }`}
                                >
                                    {t === 'xml' ? 'Auto XML' : 'Manual'}
                                </button>
                            ))}
                        </div>
                    )}
                    {/* Reforma RES080: fuente del cálculo — desde .xml o emisiones a mano */}
                    {isReforma && !isCertificador && (
                        <div className="flex items-center gap-1 bg-white/[0.03] p-1 rounded-xl border border-white/[0.06] max-md:w-full">
                            {[{ id: 'xml', label: 'Auto XML' }, { id: 'manual', label: 'Manual' }].map(t => (
                                <button
                                    key={t.id}
                                    onClick={() => {
                                        const nextLocal = { ...local, cee_source: t.id };
                                        setLocal(nextLocal);
                                        onSave({ cee: nextLocal });
                                    }}
                                    className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all cursor-pointer max-md:flex-1 max-md:py-3.5 max-md:text-[10px] ${
                                        (String(local.cee_source || '').toLowerCase() === t.id) ? 'bg-brand text-black' : 'text-white/30'
                                    }`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                    )}
                    {/* Reforma RES080: MÉTODO del ahorro — por uso (detallado) o por vector
                        energético (simplificado). El simplificado es el único que se puede
                        aplicar cuando un mismo uso mezcla dos generadores de combustibles
                        distintos y el CEE no dice qué porcentaje es cada uno. Vale con .xml y
                        a mano: el reparto por vector lo publica el propio XML. Con los dos
                        .xml declarando la energía final no hay nada que elegir. */}
                    {isReforma && !isCertificador && forzadoEnergiaFinal && (
                        <div className="px-4 py-2 rounded-xl bg-white/[0.03] border border-white/[0.06] text-[9px] font-black uppercase tracking-widest text-brand max-md:w-full max-md:text-center"
                            title="Con los dos .xml el ahorro es la energía final que declara cada certificado (EnergiaFinalVectores)">
                            Energía final del .xml
                        </div>
                    )}
                    {isReforma && !isCertificador && !forzadoEnergiaFinal && (
                        <div className="flex items-center gap-1 bg-white/[0.03] p-1 rounded-xl border border-white/[0.06] max-md:w-full">
                            {[{ id: 'detallado', label: 'Por uso' }, { id: 'simplificado', label: 'Por vector' }].map(t => (
                                <button
                                    key={t.id}
                                    onClick={() => {
                                        const nextLocal = { ...local, metodo_ahorro: t.id };
                                        setLocal(nextLocal);
                                        onSave({ cee: nextLocal });
                                    }}
                                    className={`px-4 py-2 rounded-lg text-[9px] font-black uppercase tracking-widest transition-all cursor-pointer max-md:flex-1 max-md:py-3.5 max-md:text-[10px] ${
                                        (String(local.metodo_ahorro || 'detallado').toLowerCase() === t.id) ? 'bg-brand text-black' : 'text-white/30'
                                    }`}
                                >
                                    {t.label}
                                </button>
                            ))}
                        </div>
                    )}
                    <div className="max-md:order-first max-md:w-full">
                        <TecnicoPicker
                            certificadores={certificadores}
                            value={local.certificador_id || ''}
                            onChange={handleCertificadorChange}
                            permiteVaciar={!isCertificador}
                        />
                    </div>
                    {/* Caja de herramientas del certificador: los textos que se
                        teclean siempre igual en CE3X. Va aquí, junto al técnico,
                        porque ésta es la barra desde la que se gobierna su
                        trabajo; en la cabecera del acordeón competiría con el
                        estado del certificado y las fechas previstas. */}
                    <button
                        type="button"
                        onClick={() => setAyudasCe3x(true)}
                        title="Textos listos para copiar en CE3X"
                        className="flex items-center gap-2 px-3 py-2 rounded-xl border border-white/[0.06] bg-white/[0.03] text-[9px] font-black uppercase tracking-widest text-white/40 hover:text-brand hover:border-brand/40 transition-colors max-md:w-full max-md:justify-center max-md:py-3.5 max-md:text-[10px]"
                    >
                        <span>🧰</span>
                        <span>Ayudas CE3X</span>
                    </button>
                    {/* Valencia y Andalucía piden papeles del PROPIETARIO para
                        registrar el CEE (regla 255): el enlace de firma con el móvil. */}
                    {isStaff && apiBase === '/api/expedientes' && pideRegistroCcaa && (
                        <button
                            type="button"
                            onClick={() => setRegistroCcaa(true)}
                            title="Enviar el enlace para que el propietario firme los papeles del registro del CEE"
                            className="flex items-center gap-2 px-3 py-2 rounded-xl border border-white/[0.06] bg-white/[0.03] text-[9px] font-black uppercase tracking-widest text-white/40 hover:text-brand hover:border-brand/40 transition-colors max-md:w-full max-md:justify-center max-md:py-3.5 max-md:text-[10px]"
                        >
                            <span>✍</span>
                            <span>Firmas registro CEE</span>
                        </button>
                    )}
                    {/* De la referencia catastral al .cex con la envolvente ya
                        puesta. Va en ventana porque dentro hay planos: en la
                        columna del modulo no se distingue una pared de otra. */}
                    <button
                        type="button"
                        onClick={isStaff ? ce3x.onClick : () => abrirEnvolvente(expediente?.id)}
                        title={ce3x.trabajando ? `IA: ${ce3x.rotulo}`
                            : ce3x.hechoPorIa ? 'Generado con IA · abre la envolvente (se abre en otra pestaña)'
                                : isStaff ? 'Hacer el CEE inicial: con IA o en la envolvente'
                                    : 'Abrir la envolvente y generar el .cex (se abre en otra pestaña)'}
                        className="relative flex items-center gap-2 px-3 py-2 rounded-xl border border-brand/40 bg-brand/10 text-[9px] font-black uppercase tracking-widest text-brand hover:bg-brand hover:text-black transition-colors max-md:w-full max-md:justify-center max-md:py-3.5 max-md:text-[10px]"
                    >
                        {/* El logo de CE3X: es la herramienta que se va a abrir, y
                            con él el botón se reconoce sin leerlo. No se tiñe con
                            el hover —lleva sus colores— y por eso va aparte del
                            texto, que sí cambia. */}
                        <img src="/logo-ce3x.svg" alt="" aria-hidden="true"
                             className="h-5 w-5 shrink-0" />
                        <span>CE3X</span>
                        {/* La IA trabajando en este CEE: se ve sin abrir nada. */}
                        {ce3x.trabajando && (
                            <span className="flex items-center gap-1 normal-case tracking-normal text-violet-200">
                                <span className="h-1.5 w-1.5 rounded-full bg-violet-300 animate-pulse" aria-hidden />IA
                            </span>
                        )}
                    </button>
                    {/* Hecho por la IA: el botón abre la envolvente; aquí se ve
                        cuándo y se puede rehacer. */}
                    {isStaff && ce3x.hechoPorIa && !ce3x.trabajando && (
                        <button type="button" onClick={ce3x.abrirMenu}
                            title="Este CEE lo generó la IA: ver cuándo, o rehacerlo"
                            className="flex items-center gap-1.5 px-2.5 py-2 rounded-xl border border-violet-400/40 bg-violet-400/10 text-[9px] font-black uppercase tracking-widest text-violet-200 hover:bg-violet-400/20 transition-colors max-md:w-full max-md:justify-center max-md:py-3.5">
                            <span aria-hidden>🤖</span><span>Hecho con IA</span>
                        </button>
                    )}
                    {ce3x.modal}
                    {/* «Presentar CEE» ya NO vive aquí: salía siempre, también con el
                        certificado sin hacer o ya inscrito. Ahora es una tarea en la FILA
                        de la fase que toca presentar (entregado + visto bueno, sin
                        registrar), y desaparece al registrarse. Sigue además dentro de
                        Ayudas CE3X para abrirlo en cualquier momento. */}
                </div>
                {saving && (
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/30">Guardando…</span>
                )}
            </div>

            {/* En qué va el AGENTE IA: la barra dice a quién está encargado; esto,
                si está HECHO (encargado · en ello · borrador listo, con su .cex). */}
            {!isCertificador && (
                <AgenteIaEstado expediente={expediente} certificador={selectedCert} secciones={secciones} />
            )}

            {/* Lo que el cliente confirmó al aceptar: es lo que el CEE inicial tiene
                que recoger como existente (aires, placas) y el emisor real. */}
            <ConfirmadoPorCliente confirmacion={(instalacionViva || expediente?.instalacion)?.confirmacion_cliente
                || expediente?.oportunidades?.datos_calculo?.confirmacion_cliente || null} />

            {isReforma ? renderRes080() : renderRes060()}

            {/* ¿Los dos certificados valen para la deducción del IRPF? Solo tiene
                sentido con las DOS fases: sin el CEE de después no hay nada que
                comparar. En un CEE directo de alcance ÚNICO `secciones` no trae
                'final' y el recuadro no se pinta. */}
            {secciones.includes('inicial') && secciones.includes('final') && (
                <div className="mt-8">
                    <AvisoIrpfEpnr cee={local} />
                    {/* Certificados + guía de la Renta al cliente, de un botón. Solo el
                        equipo interno: lleva importes y le escribe al cliente. */}
                    {isStaff && <GuiaIrpfBoton expediente={expediente} apiBase={apiBase} onEnviado={onRefresh} />}
                </div>
            )}

            {/* En un CEE directo de UN solo certificado el "antes" no es una fase:
                es el CEE que trajo el cliente, de otro técnico. Solo se pinta si
                se ha cargado — la mayoría de estos encargos son compraventas y
                alquileres, donde no hay nada que comparar. */}
            {unaFase && local.cee_anterior && (
                <div className="mt-8">
                    <CeeAnteriorCliente
                        cee={local}
                        accion={isStaff ? <GuiaIrpfBoton expediente={expediente} apiBase={apiBase} onEnviado={onRefresh} /> : null}
                        onCargar={() => setCeeLoadTarget('anterior')}
                        onQuitar={() => {
                            if (!window.confirm('¿Quitar el CEE anterior del cliente? Solo se deja de comparar: no toca el CEE de este encargo.')) return;
                            const nextLocal = { ...local, cee_anterior: null };
                            setLocal(nextLocal);
                            onSave({ cee: nextLocal });
                        }}
                    />
                </div>
            )}

            {/* La medida de mejora se REDACTA con los datos del equipo, así que el
                popup necesita el expediente con su instalación VIVA (`instalacionViva`):
                el autoguardado del detalle se confirma un render más tarde, y copiar
                al CE3X un SCOP desfasado es justo lo que esto viene a evitar. */}
            <RegistroCcaaModal isOpen={registroCcaa} onClose={() => setRegistroCcaa(false)} expediente={expediente} />
            <Ce3xAyudasModal
                isOpen={ayudasCe3x}
                onClose={() => setAyudasCe3x(false)}
                expediente={instalacionViva ? { ...expediente, instalacion: instalacionViva } : expediente}
                apiBase={apiBase}
                fasesCee={secciones}
                gridRef={gridRef}
                // El borrador de presentación es del equipo interno: al certificador
                // le llega en PDF con el visto bueno, que es el momento en el que
                // puede presentar. Su ruta es staffOnly y aquí solo daría un 403.
                permiteBorrador={!isCertificador}
            />

            {/* El MISMO popup que se abre desde Ayudas CE3X, portaleado a body: el
                módulo vive dentro de tarjetas con backdrop-filter y un `fixed` se
                anclaría a ellas (mismo motivo que SendActionOverlay). */}
            {presentarCee && !isCertificador && createPortal(
                <BorradorCeeModal
                    isOpen
                    onClose={() => setPresentarCee(false)}
                    expedienteId={expediente?.id}
                    apiBase={apiBase}
                    fases={secciones}
                    faseInicial={typeof presentarCee === 'string' ? presentarCee : null}
                    gridRef={gridRef}
                />,
                document.body
            )}

            <SendActionOverlay
                phase={vbCasa?.phase || null}
                ok={!!vbCasa?.ok}
                icon="upload"
                subtitle={vbCasa ? `${expediente?.numero_expediente || ''} · CEE ${vbCasa.fase === 'final' ? 'final' : 'inicial'}` : ''}
                sendingTitle="Dando el visto bueno…"
                okTitle="Visto bueno dado"
                errorTitle="No se pudo dar el visto bueno"
                items={vbCasa?.items || []}
                errorText={vbCasa?.error || ''}
                onClose={() => setVbCasa(null)}
            />

            {/* Modal de carga de CEE (XML exacto u OCR IA) — compartido entre RES060/RES093 y
                RES080, disparado por ceeLoadTarget desde cualquiera de los dos render paths. */}
            <CeeUploadModal
                isOpen={!!ceeLoadTarget}
                onClose={() => setCeeLoadTarget(null)}
                title={ceeLoadTarget === 'final' ? 'Cargar CEE final'
                    : ceeLoadTarget === 'anterior' ? 'Cargar CEE anterior del cliente'
                    : unaFase ? 'Cargar el CEE de este encargo' : 'Cargar CEE inicial'}
                subtitle={ceeLoadTarget === 'anterior'
                    ? 'Sube el CEE que el cliente tenía de ANTES de la obra, hecho por otro técnico (.xml exacto, o PDF/fotos con OCR). No toca el CEE de este encargo: solo se usa para comparar el consumo de energía primaria no renovable (deducción del IRPF).'
                    : isReforma
                    ? 'Sube el CEE (.xml exacto, o PDF/fotos con OCR). Rellenaremos las emisiones, el combustible y la superficie de esta columna.'
                    : 'Sube el CEE (.xml exacto, o PDF/fotos con OCR). Rellenaremos la demanda de calefacción, la superficie y el combustible de esta columna, igual que si subieras el .xml.'}
                onLoaded={(data, meta) => { applyCeeToExpediente(data, ceeLoadTarget, meta); setCeeLoadTarget(null); }}
            />

            {/* showXmlModal is now handled inside CeeDocumentsGrid via sub-components or direct upload logic */}

            {/* ─── Modal de validación XML ─────────────────────────────────── */}
            {xmlWarning && (
                <div className="fixed inset-0 z-[600] flex items-center justify-center bg-black/70 backdrop-blur-sm animate-fade-in" onClick={() => setXmlWarning(null)}>
                    {/* El desglose de 'propuesta' son tres columnas (rótulo · oportunidad ·
                        certificado): en los 384 px de `max-w-sm` los números se parten. */}
                    <div className={`bg-[#0d1117] border border-amber-500/20 rounded-2xl p-6 w-full mx-4 shadow-2xl ${xmlWarning.type === 'propuesta' ? 'max-w-md' : 'max-w-sm'}`} onClick={e => e.stopPropagation()}>
                        <div className="flex flex-col items-center gap-3 mb-5">
                            <div className="w-14 h-14 rounded-full bg-amber-500/10 border border-amber-500/30 flex items-center justify-center">
                                <svg className="w-7 h-7 text-amber-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
                                </svg>
                            </div>
                            <div className="text-center">
                                <h4 className="text-sm font-black text-white uppercase tracking-widest">
                                    {xmlWarning.type === 'propuesta'
                                        ? (xmlWarning.cmp.esperaMenor && xmlWarning.cmp.demanda.alerta ? 'La demanda no ha bajado'
                                            : xmlWarning.cmp.demanda.alerta && xmlWarning.cmp.superficie.alerta ? 'Demanda y superficie por debajo'
                                            : xmlWarning.cmp.demanda.alerta ? 'Demanda por debajo de la propuesta'
                                            : 'Superficie por debajo de la propuesta') :
                                     xmlWarning.type === 'ahorro' ? 'Ahorro Inferior al Simulado' :
                                     'Demanda CEE Inicial ≠ Final'}
                                </h4>
                                <p className="text-[10px] text-white/35 mt-1">
                                    {xmlWarning.type === 'demanda_mismatch'
                                        ? 'En RES060/RES093 la demanda de calefacción debe ser idéntica en ambos certificados'
                                        : 'El certificado no respalda los valores comerciales'}
                                </p>
                            </div>
                        </div>

                        {/* El desglose del tipo 'propuesta' es EL MISMO componente que
                            enseña el botón ⓘ de la rejilla: demanda por m², superficie y
                            los totales. Dos redacciones distintas del mismo descuadre
                            acabarían diciendo cosas diferentes. */}
                        {xmlWarning.type === 'propuesta' && (
                            <div className="bg-white/[0.03] border border-white/[0.06] rounded-xl p-3 mb-4">
                                <DemandaPropuestaPanel
                                    cmp={xmlWarning.cmp}
                                    prop={xmlWarning.prop}
                                    section={xmlWarning.section}
                                    esReforma={isReforma}
                                    cabecera={false}
                                />
                            </div>
                        )}

                        {xmlWarning.type !== 'propuesta' && (
                        <div className="bg-white/[0.03] border border-white/[0.06] rounded-xl overflow-hidden mb-4">
                            {xmlWarning.type === 'demanda_mismatch' ? (
                                <>
                                    <div className="grid grid-cols-2 divide-x divide-white/[0.06]">
                                        <div className="p-4 text-center">
                                            <p className="text-[9px] font-black text-white/30 uppercase tracking-widest mb-1">CEE Inicial</p>
                                            <p className="text-xl font-black text-white">{xmlWarning.iniValue.toLocaleString('es-ES')}</p>
                                            <p className="text-[9px] text-white/25 mt-0.5">kWh/año</p>
                                        </div>
                                        <div className="p-4 text-center">
                                            <p className="text-[9px] font-black text-amber-400/60 uppercase tracking-widest mb-1">CEE Final</p>
                                            <p className="text-xl font-black text-amber-400">{xmlWarning.finValue.toLocaleString('es-ES')}</p>
                                            <p className="text-[9px] text-amber-400/40 mt-0.5">kWh/año</p>
                                        </div>
                                    </div>
                                    <div className="px-4 py-2 border-t border-white/[0.04] bg-amber-500/5 text-center">
                                        <span className="text-[10px] font-bold text-amber-400">
                                            Diferencia: {Math.abs(xmlWarning.iniValue - xmlWarning.finValue).toLocaleString('es-ES')} kWh/año
                                        </span>
                                    </div>
                                    {/* El popup se cierra clicando fuera: si no quedara registrado,
                                        quien no estuviera delante no se enteraría nunca. */}
                                    <div className="px-4 py-2 border-t border-white/[0.04] text-center">
                                        <span className="text-[9px] text-white/30 normal-case">
                                            Queda registrado como incidencia GRAVE en el expediente.
                                        </span>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div className="grid grid-cols-2 divide-x divide-white/[0.06]">
                                        <div className="p-4 text-center">
                                            <p className="text-[9px] font-black text-white/30 uppercase tracking-widest mb-1">Valor Propuesta</p>
                                            <p className="text-xl font-black text-white">{xmlWarning.proposalValue.toLocaleString('es-ES')}</p>
                                            <p className="text-[9px] text-white/25 mt-0.5">kWh/año</p>
                                        </div>
                                        <div className="p-4 text-center">
                                            <p className="text-[9px] font-black text-amber-400/60 uppercase tracking-widest mb-1">Valor Certificado</p>
                                            <p className="text-xl font-black text-amber-400">{xmlWarning.xmlValue.toLocaleString('es-ES')}</p>
                                            <p className="text-[9px] text-amber-400/40 mt-0.5">kWh/año</p>
                                        </div>
                                    </div>
                                    <div className="px-4 py-2 border-t border-white/[0.04] bg-amber-500/5 text-center">
                                        <span className="text-[10px] font-bold text-amber-400">
                                            Déficit: −{Math.abs(xmlWarning.proposalValue - xmlWarning.xmlValue).toLocaleString('es-ES')} kWh/año
                                        </span>
                                    </div>
                                </>
                            )}
                        </div>
                        )}

                        {xmlWarning.type !== 'propuesta' && (
                        <p className="text-[11px] text-white/45 text-center mb-5 leading-relaxed">
                            {xmlWarning.type === 'ahorro'
                                ? 'El ahorro real certificado debe igualar o superar el simulado en la propuesta. Confirma los datos con el técnico certificador.'
                                : 'La demanda del CEE final debe coincidir con la del inicial para que el Bono CAE sea correcto. Comprueba con el certificador que no haya habido modificaciones de la envolvente.'}
                        </p>
                        )}

                        <button
                            onClick={() => setXmlWarning(null)}
                            className="w-full py-3 bg-amber-500/10 border border-amber-500/30 text-amber-400 text-[11px] font-black uppercase tracking-widest rounded-xl hover:bg-amber-500/20 transition-all"
                        >
                            Entendido · Continuar bajo mi responsabilidad
                        </button>
                    </div>
                </div>
            )}
        </div>
    );
}
