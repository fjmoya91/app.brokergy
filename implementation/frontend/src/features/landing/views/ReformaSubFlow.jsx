/**
 * ReformaSubFlow — sub-flujo del formulario /reforma.
 *
 * Se monta DESPUÉS de resolver el catastro (lo orquesta LandingFunnelView con
 * variant='reforma'). Pregunta primero el estado de la obra:
 *   - no_empezada → delega al funnel estándar existente (onNoEmpezada)
 *   - nueva       → mensaje "sin ayudas"
 *   - a_medias / ejecutada → flujo de Reforma (reutiliza pasos térmicos Step3/4/5
 *     + preguntas propias: elementos, facturas, fotos, certificados) → resumen de
 *     elegibilidad → contacto → resultado (con cálculo) o derivación a Brokergy.
 *
 * Reutiliza el MISMO motor de cálculo que el funnel estándar
 * (funnelToCalculatorInputs + computeFullCalculatorResult) para que el importe
 * que ve el cliente sea idéntico al de la calculadora interna.
 */

import React, { useState, useRef, useCallback, useEffect } from 'react';
import axios from 'axios';

import { IconCard } from '../components/IconCard';
import { StepLayout } from '../components/StepLayout';
import { DocsManager } from '../../docs/DocsManager';
import { esCaptadorDeLeads } from '../../../components/PrescriptorPicker';
import { useAuth } from '../../../context/AuthContext';
import { getRoleFlags } from '../../../utils/roleFlags';
import { Step3_EdadCaldera } from '../steps/Step3_EdadCaldera';
import { Step4_Emisores } from '../steps/Step4_Emisores';
import { Step5_ACS } from '../steps/Step5_ACS';
import { Step7_Gasto } from '../steps/Step7_Gasto';
import { Step8_Presupuesto } from '../steps/Step8_Presupuesto';
import { Step9_Contacto } from '../steps/Step9_Contacto';
import { StepDocsObra } from '../steps/StepDocsObra';
import { StepPlacaCaldera, PLACA_CALDERA_VACIA } from '../steps/StepPlacaCaldera';
import { inputsDesdeCalderaPlaca } from '../data/calderaDesdePlaca';
import { prepararImagenParaSubir } from '../../../utils/imageResize';
import { LandingResultView } from './LandingResultView';
import { LeadDeliveryView } from './LeadDeliveryView';
import { funnelToCalculatorInputs } from '../data/funnelToInputs';
import { aplicarEquipoInicial, docDelEquipo, docDelPresupuesto } from '../data/equipoInicial';
import { PRESUPUESTO_ESTIMADO_EUR } from '../../calculator/logic/presupuestoEstimado';
import { efficiencyFor, sugerirEdadDesdeRendimiento } from '../data/boilerMapping';
import { seedInputsFromCees, ceeCombustibleToFunnel } from '../../calculator/logic/ceeSeed';
import { avisosCee, demandaDeCalculo, demandaCal, esReformaSegunCee, rendimientoCalefaccion } from '../../cee/ceeAvisos';
import { computeFullCalculatorResult, computeLandingResult } from '../data/landingCalculation';
import { FV, FV_OPCIONES } from '../../expedientes/logic/fotovoltaica';
import { IconoFunnel } from '../components/IconosFunnel';
import { IconRadiador, IconSueloRadiante, IconAire } from '../../../components/IconosVivienda';

// Los MISMOS dibujos que la aceptación de la propuesta (/firma/:id) para los
// mismos conceptos: emisores, placas y aire acondicionado.
const ICONO_PLACAS = { [FV.SI]: 'placas', [FV.FUTURO]: 'placasFuturo', [FV.NO]: 'sinPlacas' };

const BOILER_COMBUSTIBLE = ['gas', 'gasoleo', 'carbon', 'biomasa'];

// Progreso aproximado por pantalla (0–1). Ausente = no mostrar barra (dead ends, result).
const SCREEN_PROGRESS = {
    estado: 0.07, tipo: 0.15,
    ejec_fecha: 0.22, ejec_terminada: 0.3,
    placa_caldera: 0.3, combustible: 0.3, edad: 0.4, emisores: 0.5, acs: 0.6,
    placas: 0.64,
    elementos: 0.68, aviso_no_cae: 0.68,
    facturas: 0.68, factura_fecha: 0.73, cee_previo: 0.76,
    fotos: 0.8, cee_ambos: 0.83,
    gasto: 0.86, fm_fecha: 0.84, hogar: 0.86, bono_social: 0.88, bono_fn: 0.9, docs_obra: 0.9, presupuesto: 0.92,
    // Atajo con certificados aportados: el resumen deja el recorrido casi hecho.
    cee_resumen: 0.55,
};

// Hitos de dinero que marcan el recorrido visual del formulario en móvil.
const MONEY_MILESTONES = [
    { emoji: '🪙', label: 'Inicio',     threshold: 0    },
    { emoji: '💵', label: 'Datos',      threshold: 0.28 },
    { emoji: '💰', label: 'Reforma',    threshold: 0.55 },
    { emoji: '💸', label: 'Ayudas',     threshold: 0.78 },
    { emoji: '🤑', label: 'Propuesta',  threshold: 0.92 },
];

export function ReformaSubFlow({ catastro, funnel, updateFunnel, partnerBranding, mode = 'public', obra = null, refEnlace = null, initialCeeData = null, equipoInicial = null, presupuestoInicial = null, onCreated, onNoEmpezada, onRestart }) {
    // Modo internal (partner/admin "nueva simulación"): mismas pantallas que el
    // flujo público pero con textos neutros (el partner pregunta por su cliente),
    // sin elementos comerciales y terminando en la pantalla de identificación de
    // la oportunidad en lugar de la entrega pública.
    const isInternal = mode === 'internal';
    // Helper de copy: t(textoPúblico, textoNeutroInternal)
    const t = (pub, int) => (isInternal ? int : pub);
    // La obra que el visitante eligió en brokergy.es/ayudas (o en la primera pantalla):
    // 'caldera' | 'reforma'. Con ella NO se pregunta «¿Qué mejora te interesa?»: es la
    // misma pregunta otra vez (Fran, 09/11/2026). El CRM no la trae y la sigue viendo.
    const obraFija = isInternal ? null : obra;
    const esCaldera = obraFija === 'caldera';

    // Usuario logueado (solo relevante en internal) — para permitir validar/borrar
    // fotos si es ADMIN en la pantalla de documentación.
    const { user } = useAuth();
    const isAdminUser = (user?.rol || user?.rol_nombre || '').toUpperCase() === 'ADMIN';
    // Un PARTNER (sesión que no es del equipo interno) no pasa por «Sube ahora las fotos
    // del antes»: repetía la caldera que acababa de fotografiar y pedía paredes que aún no
    // hacen falta (se piden al ACEPTAR, sin volver a pedir lo que ya está). Va directo a
    // la oportunidad cuando se han guardado sus ficheros (Fran, 16/11/2026, regla 217).
    const esPartner = isInternal && !!user && !getRoleFlags(user).isStaff;
    // Oportunidad recién creada en internal (para abrir su documentación in-situ).
    const [createdOpp, setCreatedOpp] = useState(null);

    // Un ADMIN no tiene prescriptor propio, así que la oportunidad que crea nacía sin
    // partner atribuido. Le dejamos elegir de quién viene el lead.
    const [prescriptores, setPrescriptores] = useState([]);
    useEffect(() => {
        if (!isInternal || !isAdminUser) return;
        axios.get('/api/prescriptores')
            .then(r => setPrescriptores(
                (r.data || [])
                    .filter(esCaptadorDeLeads)
                    .sort((a, b) => (a.razon_social || '').localeCompare(b.razon_social || ''))
            ))
            .catch(() => setPrescriptores([]));
    }, [isInternal, isAdminUser]);

    // ── Certificados aportados en la puerta previa (solo ADMIN) ─────────────
    // `initialCeeData` = { inicial, final }. Se admite también el objeto suelto de
    // versiones anteriores (un único CEE) para no romper una sesión a medias.
    const ceeIni = initialCeeData?.inicial || (initialCeeData?.demandas ? initialCeeData : null) || null;
    const ceeFin = initialCeeData?.final || null;
    const hayCee = !!(ceeIni || ceeFin);

    // Arranca preguntando el ESTADO de la obra (primera pregunta del funnel /reforma).
    // Si venimos con certificados, arranca confirmando lo que ya sabemos por ellos:
    // preguntar "¿en qué punto está la obra?" a quien acaba de aportar el certificado
    // POSTERIOR es hacerle teclear algo que el propio documento ya contesta.
    const [stack, setStack] = useState(hayCee ? ['cee_resumen'] : ['estado']);
    // Presupuesto / facturas leídos con OCR en la pantalla `docs_obra`. Se suben a
    // Drive en cuanto existe la oportunidad (subirDocsPendientes).
    // Con un equipo del Catálogo (app del instalador), su precio + IVA entra ya como
    // «importe a mano»: se cambia o se quita como cualquier otro (data/equipoInicial.js).
    const [docsObra, setDocsObra] = useState(() => {
        // Desde un PRESUPUESTO de la app del instalador, ese documento con sus importes de verdad.
        const d = !isInternal ? null : presupuestoInicial?.id ? docDelPresupuesto(presupuestoInicial) : docDelEquipo(equipoInicial);
        return d ? [d] : [];
    });
    // Las fotos de la caldera y su placa (pantalla `placa_caldera`, solo internal) y lo
    // que se leyó de ellas. Viven aquí y no en el paso para no perderlas al ir atrás;
    // se suben a sus apartados en cuanto existe la oportunidad (subirDocsPendientes).
    const [placaCaldera, setPlacaCaldera] = useState(PLACA_CALDERA_VACIA);
    // La caldera CONFIRMADA desde la placa ({ caldera, placa }): con ella se fijan la
    // fila de rendimiento, la potencia y `inputs.placa_caldera` al crear (doSubmitInternal).
    const [calderaPlaca, setCalderaPlaca] = useState(null);
    // Subida en curso de lo que se traía en la mano, y versión para recargar el gestor.
    const [subiendoDocs, setSubiendoDocs] = useState(false);
    const [docsVersion, setDocsVersion] = useState(0);
    const [noTieneState, setNoTieneState] = useState(null); // null | 'warning' | 'dead_end'
    // A dónde se sale de la pantalla de placas. Se pregunta desde DOS sitios
    // (el recorrido largo tras el ACS, y el atajo del resumen de certificados) y
    // cada uno continúa por donde le toca; con la pregunta en medio, el destino
    // deja de poder deducirse del propio funnel.
    const [trasPlacas, setTrasPlacas] = useState(null);
    const [contacto, setContacto] = useState({
        nombre: presupuestoInicial?.cliente?.nombre || '', apellidos: presupuestoInicial?.cliente?.apellidos || '',
        email: presupuestoInicial?.cliente?.email || '', tlf: presupuestoInicial?.cliente?.tlf || '', referenciaCliente: [presupuestoInicial?.cliente?.nombre, presupuestoInicial?.cliente?.apellidos].filter(Boolean).join(' '),
        titular_type: null, num_propietarios: null,
        timeline: null, rgpd_aceptado: false,
        consent_email: true, consent_whatsapp: true
    });
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState(null);
    const [leadResult, setLeadResult] = useState(null);
    const [submittedInputs, setSubmittedInputs] = useState(null);
    const [uploadLink, setUploadLink] = useState(null);

    // Para unificar con /calcula-tu-ayuda: canal de entrega elegido por el cliente
    // (array — ['whatsapp'], ['email'], ['whatsapp','email'], ['tecnico'])
    const [deliveryPreference, setDeliveryPreference] = useState([]);
    // Captura síncrona del resultado calculado en LeadDeliveryView antes del submit
    const deliverySummaryRef = useRef(null);

    // Ref al funnel para leer el valor más reciente dentro de onNext con delay.
    const funnelRef = useRef(funnel);
    funnelRef.current = funnel;

    const screen = stack[stack.length - 1];
    const push = useCallback((s) => { setStack(prev => [...prev, s]); window.scrollTo({ top: 0, behavior: 'smooth' }); }, []);
    const back = useCallback(() => { setStack(prev => prev.length > 1 ? prev.slice(0, -1) : prev); window.scrollTo({ top: 0, behavior: 'smooth' }); }, []);

    const ej = funnel.obra_estado === 'ejecutada';

    // La pregunta de placas se intercala SIEMPRE en el mismo sitio del recorrido
    // (cerrando el bloque de "cómo está hoy la vivienda") y devuelve el flujo a
    // donde iba. Así los dos caminos —el largo y el atajo de los certificados—
    // pasan por ella, y ninguna oportunidad nace sin el dato.
    const irAPlacas = useCallback((destino) => { setTrasPlacas(destino); push('placas'); }, [push]);

    // La caldera de hoy: en la «Nueva simulación» (internal) se empieza por sus FOTOS,
    // que contestan solas el combustible, la antigüedad y la condensación; quien no
    // tenga la foto cae a las preguntas de siempre. La web pública sigue preguntando.
    const irACaldera = () => push(isInternal ? 'placa_caldera' : 'combustible');

    // En modo internal saltamos la pregunta de gasto anual (el partner la afina
    // luego en la calculadora, igual que el funnel interno clásico) y en vez de
    // preguntar el presupuesto "a ojo" ofrecemos soltar el presupuesto/las facturas
    // y leerlos. El flujo PÚBLICO no cambia: ahí sigue el gasto y el Step8 de siempre.
    //
    // Desde el 09/11/2026 el flujo PÚBLICO tampoco pregunta el gasto anual (no mueve el
    // bono; el ahorro sale teórico) y, antes del presupuesto, pregunta lo que decide el
    // factor multiplicador: quién vive en la casa y el bono social (`hogar`).
    // Sin aerotermia en la obra no hay vía FM y no se pregunta nada de eso. Con la obra
    // ya empezada, primero CUÁNDO empezó: la vía FM es para obras desde el 22/03/2026.
    const tramoFinal = () => {
        if (isInternal) return 'docs_obra';
        const f = funnelRef.current;
        if (!f.reforma_elementos?.caldera) return 'presupuesto';
        if (f.obra_estado && f.obra_estado !== 'no_empezada') return 'fm_fecha';
        return 'hogar';
    };
    const gastoStep = tramoFinal;
    // Cierre del tramo económico en internal (tras fotos/cee_ambos).
    const presupuestoStep = tramoFinal;

    // «¿Qué mejora te interesa?» sin preguntarla, si la obra ya viene elegida. En la
    // reforma la aerotermia va marcada (es lo que dice su tarjeta) y en «¿Qué incluye
    // la obra?» se añaden ventanas, tejado o fachada.
    const irATipo = () => {
        if (!obraFija) { push('tipo'); return; }
        updateFunnel({
            isReforma: !esCaldera,
            reforma_elementos: { caldera: true, ventanas: false, cubierta: false, suelo: false, paredes: false, placas: false, aires: false },
            reforma_aires_count: null,
        });
        push('combustible');
    };

    // ---------- Elegibilidad (lenguaje claro, sin jerga) ----------
    const calc = () => {
        const c = funnel.combustible_actual;
        const esCombustible = BOILER_COMBUSTIBLE.includes(c);
        const esBiomasa = c === 'biomasa';
        const els = funnel.reforma_elementos || {};
        const cambioCaldera = !!els.caldera;
        const env = !!(els.ventanas || els.cubierta || els.paredes || els.suelo);
        const cee = ej ? funnel.reforma_cee_ambos === 'si' : funnel.reforma_cee_previo === 'si';

        // Aires AC: solo dan IRPF si hay ≥ 2 unidades instaladas
        const airesValidos = !!els.aires && (Number(funnel.reforma_aires_count) || 0) >= 2;
        // Placas solas: solo IRPF, nunca CAE
        const placasSolo = !!els.placas;

        // CAE solo se genera con cambio de caldera (aerotermia) o envolvente real
        const generaCae = cambioCaldera || env;

        const ayudaCaldera = esCombustible && cambioCaldera;
        let ayudaReforma = false, reformaRevisar = false;
        if (!ej) {
            if (funnel.reforma_facturas === 'no' || funnel.reforma_factura_fecha === 'menos1mes') ayudaReforma = env;
            else if (cee) reformaRevisar = env || cee;
        } else if (cee) reformaRevisar = true;

        // IRPF: aplica con cee, o si hay aires válidos (≥2) o placas (con sus condiciones)
        const irpfRevisar = cee || airesValidos || placasSolo;
        const ayudaBaja = !cambioCaldera;
        const elegible = ayudaCaldera || ayudaReforma || reformaRevisar || env || cee || airesValidos || placasSolo;
        return {
            esCombustible, esBiomasa, cambioCaldera, env, cee, ayudaCaldera, ayudaReforma, reformaRevisar,
            irpfRevisar, ayudaBaja, elegible, generaCae, airesValidos, placasSolo
        };
    };

    // Próxima pantalla "real" tras elementos según estado de la obra
    // - ejecutada → fotos
    // - a_medias → facturas
    // - no_empezada → directo a gasto (no hay facturas ni fotos previas relevantes)
    const nextAfterElementos = () => {
        if (funnel.obra_estado === 'no_empezada') return gastoStep();
        // Atajo del resumen de certificados: las fotos y los certificados ya están
        // contestados, así que de los elementos se va directo al dinero. Sin esto, el
        // atajo desembocaba otra vez en las dos preguntas que acababa de saltarse.
        if (ej && funnel.reforma_fotos && funnel.reforma_cee_ambos) return presupuestoStep();
        return ej ? 'fotos' : 'facturas';
    };

    // Handler de transición desde elementos: si la selección no genera CAE, mostrar aviso
    const goAfterElementos = () => {
        const els = funnel.reforma_elementos || {};
        const hayEnv = !!(els.ventanas || els.cubierta || els.paredes || els.suelo);
        // Con la reforma elegida en la web la aerotermia llega marcada y `isReforma` a
        // true; si al final no se toca la envolvente, es un cambio de caldera (RES060).
        if (obraFija && !funnel.reforma_sin_caldera && funnel.isReforma !== hayEnv) {
            updateFunnel({ isReforma: hayEnv });
            funnelRef.current = { ...funnelRef.current, isReforma: hayEnv };
        }
        const generaCae = !!els.caldera || hayEnv;
        const hayAlgoSoloIrpf = !!els.aires || !!els.placas;
        if (!generaCae && hayAlgoSoloIrpf) {
            push('aviso_no_cae');
        } else {
            push(nextAfterElementos());
        }
    };

    // ---------- Navegación combustible ----------
    const pickCombustible = (value) => {
        if (value === 'no_tiene') {
            if (!funnel.isReforma) {
                // Solo aerotermia + sin calefacción previa → requiere reforma integral
                setNoTieneState('warning');
                return;
            }
            updateFunnel({ combustible_actual: null, reforma_sin_caldera: true, edad_caldera: null, condensacion: null, emisor_tipo: 'radiadores_convencionales' });
            push('acs'); // sin caldera: salta edad y emisores
            return;
        }
        setNoTieneState(null);
        updateFunnel({ combustible_actual: value, reforma_sin_caldera: false, edad_caldera: null, condensacion: null });
        if (value === 'electrica') { push('emisores'); return; } // salta edad
        push('edad');
    };

    const toggleEl = (key) => {
        const next = { ...(funnel.reforma_elementos || {}), [key]: !funnel.reforma_elementos?.[key] };
        const env = !!(next.ventanas || next.cubierta || next.paredes || next.suelo);
        const updates = { reforma_elementos: next, isReforma: env };
        // Al desmarcar aires, resetear el contador. Al marcar, dejar a null para forzar elección.
        if (key === 'aires') updates.reforma_aires_count = null;
        updateFunnel(updates);
    };

    // ---------- Submit ----------
    const doSubmit = async () => {
        setSubmitting(true); setSubmitError(null);
        try {
            const fuerte = !!funnel.reforma_elementos?.caldera;
            const funnelConContacto = {
                ...funnel,
                titular_type: contacto.titular_type || 'particular',
                num_propietarios: contacto.num_propietarios || 1,
                timeline: contacto.timeline || 'explorando'
            };
            const calculatorInputs = funnelToCalculatorInputs(funnelConContacto, catastro, { mode: 'public' });
            let precomputedResult = null;
            try { precomputedResult = computeFullCalculatorResult(calculatorInputs); } catch (e) { /* noop */ }

            // En leads de reforma el admin los activa manualmente si los necesita,
            // igual que con las simulaciones internas (mode='internal').
            // Se fuerza DESPUÉS de calcular precomputedResult para que el cliente
            // vea el resultado completo; lo que se guarda en BD parte de cero.
            calculatorInputs.aplicarIrpfCae = false;
            calculatorInputs.includeAnnualSavings = false;

            // delivery_summary: captura síncrona desde LeadDeliveryView (ref) o fallback
            // al precomputedResult si no se capturó (no debería ocurrir).
            const ds = deliverySummaryRef.current || {};
            const delivery_summary = {
                cae:    ds.caeBonusNetoCliente || 0,
                irpf:   ds.irpfDeduction       || 0,
                neta:   ds.inversionNetaCliente || 0,
                ahorro: ds.ahorroAnualEur      || 0,
                // Para el copy del mensaje al cliente (ahorro cualitativo si es bajo)
                fuelLabel: ds.fuelLabel || null,
                co2:    ds.co2TonsAvoided || 0,
            };

            const payload = {
                provinceCode: String(catastro?.provinceCode || '').padStart(2, '0'),
                partner_slug: partnerBranding?.slug || null,
                turnstile_token: null,
                contacto,
                catastro: {
                    ref_catastral: catastro?.rc,
                    address: catastro?.address,
                    municipio: catastro?.municipality || catastro?.municipio,
                    codigo_postal: catastro?.postalCode || null
                },
                // `obra` (la tarjeta elegida) y `ref` (quién mandó el enlace) quedan en
                // `datos_calculo.landing_funnel`, con el resto de respuestas.
                funnel: { ...funnel, obra: obraFija, ref: refEnlace, timeline: contacto.timeline, titular_type: contacto.titular_type },
                calculatorInputs,
                precomputedResult,
                demandaCalefaccionPorM2: precomputedResult?.q_net || null,
                // Canal de entrega elegido por el cliente — mismo formato que /calcula-tu-ayuda
                delivery_preference: deliveryPreference.length ? deliveryPreference : ['tecnico'],
                delivery_summary,
                // Metadatos del flujo Reforma (para el panel admin / clasificación)
                origen: obraFija || 'reforma',
                reforma: {
                    obra_estado: funnel.obra_estado,
                    sin_caldera: !!funnel.reforma_sin_caldera,
                    facturas: funnel.reforma_facturas,
                    factura_fecha: funnel.reforma_factura_fecha,
                    cee_previo: funnel.reforma_cee_previo,
                    cee_ambos: funnel.reforma_cee_ambos,
                    fotos: funnel.reforma_fotos,
                    ejec_fecha: funnel.reforma_ejec_fecha,
                    elementos: funnel.reforma_elementos,
                    aires_count: funnel.reforma_aires_count,
                    via: fuerte ? 'aerotermia' : 'deduccion_irpf'
                }
            };

            const res = await axios.post('/api/landing/lead', payload);
            setLeadResult({ ...res.data, provincia: catastro?.province || null });
            setUploadLink(res.data?.upload_link || null);
            setSubmittedInputs(calculatorInputs);
            setSubmitting(false);
            // Siempre vamos a la pantalla unificada de resultado (igual que /calcula-tu-ayuda)
            push('result');
        } catch (err) {
            setSubmitError(err.response?.data?.error || 'No pudimos guardar tus datos. Inténtalo en un momento.');
            setSubmitting(false);
        }
    };

    // ---------- Subida de los ficheros que traíamos en la mano ----------
    // Los certificados los soltó el admin en la puerta previa y el presupuesto/las
    // facturas en `docs_obra`, pero hasta ahora no había oportunidad (ni carpeta de
    // Drive) donde ponerlos. Antes se DESCARTABAN: el admin arrastraba el PDF del CEE,
    // se leía por OCR y luego tenía que volver a subirlo a mano en la pantalla de
    // documentación. Se suben aquí, cada uno a su slot:
    //
    //   CEE inicial → DOC_CEE_EXISTENTE   ·   CEE final  → DOC_CEE_POSTERIOR
    //   presupuesto → DOC_PRESUPUESTO     ·   facturas   → DOC_FACTURAS ("5. FACTURAS")
    //
    // Va SECUENCIAL a propósito: el nombre de fichero de un slot múltiple se numera
    // contando lo que ya hay en Drive, y en paralelo dos subidas pueden calcular el
    // mismo índice y pisarse. Nunca lanza: subir documentación no puede tumbar la
    // creación de la oportunidad, que ya está hecha.
    //
    // Las fotos de la caldera y de su placa (pantalla `placa_caldera`) van también aquí:
    //   placa → FOTO_PLACA_CALDERA_ANTES (ENTERA: hay que poder leer el nº de serie)
    //   sala  → FOTO_CALDERA_ANTES (reducida, como las sube el gestor de documentación)
    // Se suben aunque luego se contestara «a mano»: la foto vale para el expediente.
    //
    // REGLA — va con el TOKEN de la oportunidad. La sesión solo le basta al equipo
    // interno; un PARTNER recibía un 403 y sus ficheros (presupuesto, facturas) se
    // perdían sin que nadie se enterara. El token lo devuelve la propia creación
    // (`upload_token`), así no hay una segunda petición que pueda generar otro distinto.
    const subirDocsPendientes = async (oportunidadUuid, token = null) => {
        const pendientes = [];
        if (ceeIni?._files?.length) ceeIni._files.forEach(f => pendientes.push({ slot: 'DOC_CEE_EXISTENTE', file: f }));
        if (ceeFin?._files?.length) ceeFin._files.forEach(f => pendientes.push({ slot: 'DOC_CEE_POSTERIOR', file: f }));
        docsObra.forEach(d => (d.files || []).forEach(f => pendientes.push({ slot: d.slot, file: f })));
        (placaCaldera.placa || []).forEach(f => pendientes.push({ slot: 'FOTO_PLACA_CALDERA_ANTES', file: f, fullRes: true }));
        (placaCaldera.sala || []).forEach(f => pendientes.push({ slot: 'FOTO_CALDERA_ANTES', file: f }));
        if (!pendientes.length) return;

        for (const { slot, file, fullRes } of pendientes) {
            try {
                const form = new FormData();
                form.append('file', (file.type || '').startsWith('image/')
                    ? await prepararImagenParaSubir(file, { fullRes: !!fullRes })
                    : file);
                await axios.post(`/api/public/reforma-docs/${oportunidadUuid}/${slot}`, form, {
                    headers: { 'Content-Type': 'multipart/form-data' },
                    ...(token ? { params: { token } } : {}),
                });
            } catch (e) {
                console.warn(`[ReformaSubFlow] no se pudo subir ${file.name} a ${slot}:`,
                    e?.response?.data?.error || e.message);
            }
        }
    };

    // ---------- Submit INTERNAL (partner/admin nueva simulación) ----------
    // Mismo payload que LandingFunnelView.handleSubmit (rama internal): crea la
    // oportunidad vía /api/oportunidades/internal-simulation y delega en onCreated
    // (que abre la calculadora con la oportunidad recién creada).
    const doSubmitInternal = async () => {
        setSubmitting(true); setSubmitError(null);
        try {
            const funnelConContacto = {
                ...funnel,
                titular_type: contacto.titular_type || 'particular',
                num_propietarios: contacto.num_propietarios || 1,
                timeline: contacto.timeline || 'explorando'
            };
            const calculatorInputs = funnelToCalculatorInputs(funnelConContacto, catastro, { mode: 'internal' });
            // El equipo elegido en el Catálogo: modelo, SCOP y potencia por el camino de la calculadora.
            if (equipoInicial?.id) {
                await aplicarEquipoInicial(calculatorInputs, equipoInicial, (id) => axios.get(`/api/aerotermia/${encodeURIComponent(id)}`).then(r => r.data));
            }
            // La caldera leída de su PLACA y confirmada en `placa_caldera`: la fila de
            // rendimiento por el año de la placa (regla 99, no por el «más de 20 años»),
            // la potencia y la placa entera, que el expediente hereda. Solo si no se
            // cambió luego a mano el combustible (se fue atrás y se contestó otra cosa).
            if (calderaPlaca && calderaPlaca.caldera?.funnel?.combustible_actual === funnel.combustible_actual) {
                Object.assign(calculatorInputs, inputsDesdeCalderaPlaca(calderaPlaca, funnelConContacto));
            }
            // Certificados aportados en la puerta (admin): la siembra completa —qué
            // demanda manda, qué columna de emisiones se rellena y con qué— vive en
            // `seedInputsFromCees` (ceeSeed.js). Aquí solo se aplica el parche, para que
            // esta vista y CalculatorView no puedan divergir. El pdfBase64 y los ficheros
            // NO viajan a la BD: van a Drive en subirDocsPendientes().
            if (ceeIni || ceeFin) {
                const { _files: _fi, ...ini } = ceeIni || {};
                const { _files: _ff, ...fin } = ceeFin || {};
                Object.assign(calculatorInputs, seedInputsFromCees({
                    inicial: ceeIni ? ini : null,
                    final: ceeFin ? fin : null,
                    inputs: calculatorInputs,
                }));
            }

            // Presupuesto / facturas leídos con OCR. Se guardan con la MISMA forma que
            // `expedientes.documentacion.facturas[]` para poder volcarlos tal cual al
            // aceptar, y con los equipos detectados para pre-rellenar Instalación.
            // Solo metadatos: ni un byte de PDF en el JSONB (regla 21).
            // `files_count` es lo que permite volver a casar cada documento leído con
            // los ficheros que subió: un mismo documento puede haber entrado como varias
            // fotos, así que el emparejamiento con reforma_uploads[slot] es secuencial
            // consumiendo tantas entradas como ficheros tuviera (ver expedienteService).
            const docsOcr = docsObra.length ? {
                documentos: docsObra.map(d => ({ ...d.doc, slot: d.slot, files_count: (d.files || []).length || 1 })),
                equipos: docsObra.flatMap(d => d.equipos || []),
                leido_at: new Date().toISOString(),
            } : null;

            let precomputedResult = null;
            let demandaCalefaccionPorM2 = null;
            try {
                precomputedResult = computeFullCalculatorResult(calculatorInputs);
                demandaCalefaccionPorM2 = precomputedResult?.q_net || null;
            } catch (e) { /* noop */ }

            const payload = {
                provinceCode: String(catastro?.provinceCode || '').padStart(2, '0'),
                partner_slug: partnerBranding?.slug || null,
                turnstile_token: null,
                delivery_preference: ['tecnico'],
                delivery_summary: null,
                contacto,
                // Atribución del lead elegida por el admin (null = BROKERGY).
                prescriptor_id: contacto.prescriptorId || null,
                catastro: {
                    ref_catastral: catastro?.rc,
                    address: catastro?.address,
                    municipio: catastro?.municipality || catastro?.municipio,
                    codigo_postal: catastro?.postalCode || null
                },
                funnel: { ...funnel, timeline: contacto.timeline, titular_type: contacto.titular_type },
                calculatorInputs,
                precomputedResult,
                demandaCalefaccionPorM2,
                docs_ocr: docsOcr
            };

            const res = await axios.post('/api/oportunidades/internal-simulation', payload);
            const uuidCreada = res.data?.oportunidad_uuid || res.data?.id;
            // PARTNER: se ESPERA a que suban sus fotos y su presupuesto (sin la pantalla de
            // fotos no habría dónde verlos a medias) y se abre la oportunidad. Un fallo de
            // subida no para el alta: se avisa en consola, como siempre, y el agente de la
            // aceptación pedirá lo que falte.
            if (esPartner) {
                if (uuidCreada) {
                    setSubiendoDocs(true);
                    try { await subirDocsPendientes(uuidCreada, res.data?.upload_token || null); }
                    finally { setSubiendoDocs(false); }
                }
                setSubmitting(false);
                if (onCreated) onCreated(res.data);
                return;
            }
            setSubmitting(false);
            // Los ficheros que traíamos en la mano (certificados, presupuesto, facturas)
            // se suben ahora, que ya hay carpeta de Drive. NO bloquea el paso a la
            // pantalla de fotos: si alguno falla, se ve ahí mismo como slot vacío.
            const uuid = res.data?.oportunidad_uuid || res.data?.id;
            if (uuid) {
                // La pantalla de fotos se pinta ya; al terminar la subida se vuelve a
                // cargar (`docsVersion`), o enseñaría vacías las fotos recién hechas.
                setSubiendoDocs(true);
                subirDocsPendientes(uuid, res.data?.upload_token || null)
                    .finally(() => { setSubiendoDocs(false); setDocsVersion(v => v + 1); });
            }
            // En vez de abrir la calculadora directamente, llevamos al instalador a
            // la pantalla de documentación (la misma del enlace) para que suba las
            // fotos del ANTES in-situ. El "Finalizar" de esa pantalla llama a onCreated.
            setCreatedOpp(res.data);
            push('docs_upload');
        } catch (err) {
            setSubmitError(err.response?.data?.error || 'No pudimos crear la simulación. Inténtalo de nuevo.');
            setSubmitting(false);
        }
    };

    // ---------- UI helpers ----------
    const BackBtn = () => {
        const progressPct = SCREEN_PROGRESS[screen];
        return (
            <>
                {!isInternal && progressPct != null && (
                    <div className="w-full max-w-2xl mx-auto mb-5 px-2">
                        <div className="flex items-center">
                            {MONEY_MILESTONES.map((m, i) => {
                                const next = MONEY_MILESTONES[i + 1];
                                const reached  = progressPct >= m.threshold;
                                const isActive = reached && (!next || progressPct < next.threshold);
                                const segPct   = next
                                    ? progressPct >= next.threshold ? 1
                                      : progressPct > m.threshold
                                        ? (progressPct - m.threshold) / (next.threshold - m.threshold)
                                        : 0
                                    : 0;
                                return (
                                    <React.Fragment key={i}>
                                        {/* Hito emoji */}
                                        <div
                                            className="flex-shrink-0 transition-all duration-500"
                                            style={{
                                                transform: isActive ? 'scale(1.75)' : reached ? 'scale(1)' : 'scale(0.7)',
                                                opacity: reached ? 1 : 0.25,
                                                filter: isActive
                                                    ? 'drop-shadow(0 0 7px rgba(251,191,36,0.95))'
                                                    : 'none',
                                            }}
                                        >
                                            <span className="text-lg leading-none select-none">{m.emoji}</span>
                                        </div>
                                        {/* Línea entre hitos */}
                                        {next && (
                                            <div className="flex-1 h-[3px] mx-2 bg-white/[0.08] rounded-full overflow-hidden">
                                                <div
                                                    className="h-full bg-gradient-to-r from-amber-500 to-amber-300 rounded-full transition-all duration-700 ease-out"
                                                    style={{ width: `${segPct * 100}%` }}
                                                />
                                            </div>
                                        )}
                                    </React.Fragment>
                                );
                            })}
                        </div>
                    </div>
                )}
                {stack.length > 1 && (
                    <button type="button" onClick={back}
                        className="flex items-center gap-2 text-white/40 hover:text-amber-400 transition-colors text-xs uppercase tracking-widest font-bold py-2 mb-4">
                        <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" /></svg>
                        Atrás
                    </button>
                )}
            </>
        );
    };

    const DeadEnd = ({ emoji, title, children, cta }) => (
        <div className="text-center max-w-xl mx-auto animate-fade-in">
            <div className="text-6xl mb-6">{emoji}</div>
            <h2 className="text-2xl md:text-3xl font-black text-white mb-4 tracking-tight">{title}</h2>
            <div className="text-white/60 text-sm md:text-base leading-relaxed space-y-3 mb-8">{children}</div>
            {cta || (
                <button onClick={onRestart} className="text-white/30 hover:text-white/70 text-[11px] font-black uppercase tracking-widest">← Empezar de nuevo</button>
            )}
        </div>
    );

    const primaryBtn = "w-full max-w-xs mx-auto block py-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-bkg-deep font-black uppercase tracking-widest text-sm shadow-lg shadow-amber-500/20 transition-all";

    // ============================================================
    // RENDER POR PANTALLA
    // ============================================================

    if (screen === 'result') {
        return (
            <LandingResultView
                leadResult={leadResult}
                funnel={funnel}
                contacto={contacto}
                partnerBranding={partnerBranding}
                calculatorInputs={submittedInputs}
                deliveryPreference={deliveryPreference}
            />
        );
    }

    // ---- INTERNAL: documentación in-situ (subir fotos del ANTES tras crear) ----
    // Reutiliza el MISMO componente que el enlace público (DocsManager). El
    // instalador, al terminar la toma de datos, sube aquí las fotos del antes.
    if (screen === 'docs_upload' && createdOpp) {
        const oppId = createdOpp.id_oportunidad || createdOpp.oportunidad_uuid;
        return (
            <div className="animate-fade-in max-w-2xl mx-auto">
                <div className="text-center mb-6">
                    <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 mb-3">
                        <span className="text-sm">✅</span>
                        <span className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">Oportunidad creada</span>
                    </div>
                    <h1 className="text-2xl md:text-3xl font-black text-white tracking-tight leading-tight">
                        Sube ahora las <span className="text-amber-400">fotos del antes</span>
                    </h1>
                    <p className="text-white/55 text-sm md:text-base mt-3 max-w-xl mx-auto">
                        Caldera actual y su placa, ventanas, fachada, un vídeo del recorrido… Las marcadas como obligatorias son imprescindibles para empezar el expediente.
                    </p>
                </div>

                {subiendoDocs && (
                    <div className="mb-4 flex items-center justify-center gap-3 px-4 py-3 rounded-2xl bg-amber-500/10 border border-amber-500/30">
                        <div className="relative w-4 h-4">
                            <div className="absolute inset-0 border-2 border-amber-500/20 rounded-full" />
                            <div className="absolute inset-0 border-2 border-transparent border-t-amber-400 rounded-full animate-spin" />
                        </div>
                        <span className="text-amber-200 text-[12.5px] font-bold">Guardando las fotos y documentos que ya habías puesto…</span>
                    </div>
                )}

                <DocsManager key={docsVersion} mode="admin" idOrUuid={oppId} embedded canValidate={isAdminUser} />

                <div className="mt-8 flex flex-col items-center gap-3">
                    <button onClick={() => { if (onCreated) onCreated(createdOpp); }} className={primaryBtn}>
                        Finalizar
                    </button>
                    <p className="text-white/35 text-xs text-center max-w-sm">
                        También puedes subir las fotos más tarde desde el enlace de documentación del expediente.
                    </p>
                </div>
            </div>
        );
    }

    // ---- Tipo de proyecto: aerotermia vs reforma integral ----
    if (screen === 'tipo') {
        const pickSoloAerotermia = () => {
            updateFunnel({
                isReforma: false,
                reforma_elementos: { caldera: true, ventanas: false, cubierta: false, suelo: false, paredes: false, placas: false, aires: false },
                reforma_aires_count: null,
                // obra_estado ya está fijado desde la pantalla de estado — no sobreescribir
            });
            irACaldera();
        };
        const pickIntegral = () => {
            updateFunnel({
                isReforma: true,
                reforma_elementos: { caldera: false, ventanas: false, cubierta: false, suelo: false, paredes: false, placas: false, aires: false },
                reforma_aires_count: null,
            });
            irACaldera();
        };
        return (
            <div className="animate-fade-in">
                <BackBtn />
                <div className="text-center mb-8">
                    <h1 className="text-3xl md:text-5xl font-black text-white tracking-tight leading-tight">
                        {ej
                            ? <>¿Qué {t('hiciste', 'se hizo')} en la <span className="text-amber-400">obra</span>?</>
                            : <>¿Qué mejora {t(<>te <span className="text-amber-400">interesa</span></>, <span className="text-amber-400">interesa</span>)}?</>}
                    </h1>
                    <p className="text-white/60 text-base md:text-lg mt-4 max-w-2xl mx-auto">
                        {ej
                            ? t('Cuéntanos qué incluiste en la reforma.', 'Indica qué incluyó la reforma.')
                            : t('Elige la opción que mejor describe lo que quieres hacer en tu vivienda.', 'Elige la opción que mejor describe la obra de la vivienda.')}
                    </p>
                </div>
                <div className="space-y-3 max-w-2xl mx-auto">
                    <IconCard
                        icon={<IconoFunnel n="aerotermia" />}
                        title={ej ? "Solo se cambió la caldera por aerotermia" : t("Solo cambiar mi caldera por aerotermia", "Solo cambio de caldera por aerotermia")}
                        subtitle={ej ? "Solo se sustituyó la caldera, sin más cambios en la vivienda." : t("Conservas el resto de tu vivienda como está y ganas eficiencia.", "Se conserva el resto de la vivienda; solo gana eficiencia.")}
                        onClick={pickSoloAerotermia}
                    />
                    <IconCard
                        icon={<IconoFunnel n="reformaIntegral" />}
                        title={ej ? "Reforma integral: aerotermia + aislamiento" : "Reforma integral: aerotermia + mejorar aislamiento"}
                        subtitle={ej ? "Se cambió la caldera y además se mejoró aislamiento, ventanas o fachada." : t("Cambias la caldera y, además, mejoras ventanas, fachada o cubierta.", "Cambio de caldera y, además, mejora de ventanas, fachada o cubierta.")}
                        onClick={pickIntegral}
                        badge="Mayor ayuda"
                    />
                </div>
            </div>
        );
    }

    // ---- Resumen de los certificados aportados (atajo del flujo interno) ----
    //
    // Con los dos certificados en la mano, el funnel largo pregunta ocho cosas que el
    // propio documento ya contesta. Aquí se dan por contestadas y se enseñan para
    // confirmar, y se piden EN LA MISMA PANTALLA las dos únicas que ningún CEE puede
    // responder. El recorrido queda en: este resumen → [elementos, si es RES080] →
    // presupuesto/facturas → identificación.
    //
    // Lo que el certificado SÍ contesta (y por qué):
    //   · estado de la obra  → si hay CEE POSTERIOR, la obra está hecha. No existe un
    //                          certificado final de una reforma sin ejecutar.
    //   · fecha de la obra   → la del propio certificado final.
    //   · ¿hay certificados? → los acabamos de leer.
    //   · combustible previo → `servicios.calefaccion.combustible` del CEE inicial.
    //   · rendimiento (η)    → `rendimiento_estacional_pct`, MEDIDO por el certificador
    //                          sobre esta instalación. Mejor que deducirlo de la edad.
    //   · RES060 vs RES080   → la demanda solo baja si se tocó la ENVOLVENTE; cambiar
    //                          el generador no la mueve (esReformaSegunCee).
    //
    // Lo que NO contesta y por eso sigue preguntándose:
    //   · el EMISOR, que fija la temperatura de impulsión y con ella el SCOP declarado.
    //   · si la aerotermia asume también el ACS: es una decisión, no un dato.
    if (screen === 'cee_resumen') {
        const calculo = demandaDeCalculo(ceeIni, ceeFin);
        const avisos = avisosCee(ceeIni, ceeFin);
        const combustible = ceeCombustibleToFunnel(
            ceeIni?.servicios?.calefaccion?.combustible || ceeFin?.servicios?.calefaccion?.combustible
        );
        const eff = rendimientoCalefaccion(ceeIni);
        const COMB_LABEL = { gas: 'Gas natural o butano', gasoleo: 'Gasóleo', electrica: 'Electricidad', carbon: 'Carbón', biomasa: 'Biomasa' };
        // El η del CEE elige la casilla de la tabla de calderas en vez de pisarla
        // (ver el comentario en ceeSeed.seedInputsFromCees). La eléctrica no tiene
        // casillas: su rendimiento es 1 sea cual sea la edad.
        const sugerido = combustible && combustible !== 'electrica'
            ? sugerirEdadDesdeRendimiento(combustible, eff)
            : null;
        const pideEdad = !!combustible && combustible !== 'electrica';
        const EDADES = [
            { v: '<10', label: 'Menos de 10 años' },
            { v: '10-20', label: 'Entre 10 y 20' },
            { v: '>20', label: 'Más de 20 años' },
        ];
        const edadElegida = funnel.edad_caldera || sugerido?.edad_caldera || null;
        const elegirEdad = (v) => updateFunnel({
            edad_caldera: v,
            // La condensación se infiere igual que hace Step3 cuando no la pregunta:
            // una caldera de más de 20 años no es de condensación.
            condensacion: v === '>20' ? 'no' : (sugerido?.edad_caldera === v ? sugerido.condensacion : 'no_se'),
        });
        const obraHecha = !!ceeFin;
        const esReforma = esReformaSegunCee(ceeIni, ceeFin);   // true | false | null
        // Sin los dos certificados no se puede decidir la ficha: se pregunta como siempre.
        const atajoCompleto = obraHecha && esReforma !== null;

        // ACS actual: del combustible que declara el CEE. Solo alimenta el modo
        // estimado del RES080, que con dos certificados no se usa (van por emisiones),
        // así que deducirlo aquí no compromete ningún número.
        const acsActual = (() => {
            const c = ceeCombustibleToFunnel(ceeIni?.servicios?.acs?.combustible);
            if (!c) return 'no_tengo';
            if (c === 'electrica') return 'termo';
            return c === combustible ? 'misma_caldera' : 'butano';
        })();

        // El emisor y el ACS solo se piden aquí cuando el atajo es completo. Si el
        // recorrido va a seguir por el funnel largo, esas dos preguntas llegan luego
        // en sus propias pantallas (`emisores` y `acs`) y pedirlas aquí sería pedirlas
        // dos veces.
        const listo = !atajoCompleto || (!!funnel.emisor_tipo && (funnel.incluir_acs === true || funnel.incluir_acs === false));

        const confirmar = () => {
            const updates = { boiler_acs_type: acsActual };
            // Si el admin no tocó la casilla de caldera, se guarda la que sugirió el
            // rendimiento del CEE (que es lo que está viendo marcado en pantalla).
            if (pideEdad && !funnel.edad_caldera && sugerido) {
                updates.edad_caldera = sugerido.edad_caldera;
                updates.condensacion = sugerido.condensacion;
            }
            if (combustible) {
                updates.combustible_actual = combustible;
                updates.reforma_sin_caldera = false;
            }
            if (obraHecha) {
                updates.obra_estado = 'ejecutada';
                updates.reforma_cee_ambos = 'si';
                updates.reforma_cee_previo = 'si';
                updates.reforma_fotos = 'si';   // se suben acto seguido, tras crear
                // Obra ya pagada: el gasto anual previo deja de tener sentido (lo mismo
                // que hace la pantalla cee_ambos cuando la obra está ejecutada).
                updates.gasto_anual_eur = 0;
            } else {
                updates.reforma_cee_previo = 'si';
            }
            if (esReforma !== null) {
                updates.isReforma = esReforma;
                updates.reforma_elementos = {
                    // La caldera se sustituye siempre: es la actuación de la que va todo
                    // esto, y el CEE inicial confirma que había un generador que cambiar.
                    caldera: true,
                    ventanas: false, cubierta: false, suelo: false, paredes: false,
                    placas: false, aires: false,
                };
            }
            updateFunnel(updates);

            // Sin CEE final no sabemos en qué punto está la obra: esa sí hay que
            // preguntarla. Con él: si tocó la envolvente hace falta saber QUÉ elementos
            // (de ahí salen los apartados de foto del expediente); si no, al dinero.
            if (!atajoCompleto) { push('estado'); return; }
            // El certificado no dice si hay placas, así que el atajo también pasa
            // por esa pregunta antes de seguir.
            irAPlacas(esReforma ? 'elementos' : 'docs_obra');
        };

        const Dato = ({ k, v, resaltado }) => (
            <div className="flex items-baseline justify-between gap-3 border-b border-white/[0.06] py-2">
                <span className="text-white/35 text-[10px] uppercase tracking-widest font-bold">{k}</span>
                <span className={`text-right truncate ${resaltado ? 'text-amber-400 font-bold' : 'text-white/75 text-sm'}`}>{v}</span>
            </div>
        );
        const Opt = ({ activo, onClick, children, sub }) => (
            <button
                type="button"
                onClick={onClick}
                className={`px-3 py-2.5 rounded-xl border-2 text-left transition-all ${
                    activo ? 'border-amber-400 bg-amber-500/10' : 'border-white/10 bg-white/[0.02] hover:border-white/25'
                }`}
            >
                <div className={`text-[12px] font-bold leading-tight ${activo ? 'text-amber-300' : 'text-white/80'}`}>{children}</div>
                {sub && <div className="text-white/35 text-[10px] mt-0.5 leading-tight">{sub}</div>}
            </button>
        );

        return (
            <div className="animate-fade-in max-w-2xl mx-auto">
                <div className="text-center mb-8">
                    <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 mb-4">
                        <span className="text-sm">📑</span>
                        <span className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">
                            {ceeIni && ceeFin ? 'Dos certificados leídos' : 'Certificado leído'}
                        </span>
                    </div>
                    <h1 className="text-3xl md:text-4xl font-black text-white tracking-tight leading-tight">
                        Esto es lo que <span className="text-amber-400">ya sabemos</span>
                    </h1>
                    <p className="text-white/55 text-sm md:text-base mt-3">
                        {atajoCompleto
                            ? 'Los certificados contestan casi todo. Solo faltan dos cosas que ningún CEE dice.'
                            : 'Damos por contestado lo que dicen los certificados; el resto se pregunta a continuación.'}
                    </p>
                </div>

                {avisos.filter(a => a.nivel !== 'info').length > 0 && (
                    <div className="space-y-2 mb-5">
                        {avisos.filter(a => a.nivel !== 'info').map(a => (
                            <div key={a.codigo} className={`rounded-2xl border px-4 py-3 ${
                                a.nivel === 'alto' ? 'bg-red-500/10 border-red-500/40 text-red-100' : 'bg-amber-500/10 border-amber-500/40 text-amber-100'
                            }`}>
                                <div className="font-bold text-sm">{a.nivel === 'alto' ? '⛔' : '⚠️'} {a.titulo}</div>
                                <p className="text-[12px] leading-relaxed opacity-85 mt-1">{a.detalle}</p>
                            </div>
                        ))}
                    </div>
                )}

                <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-5 py-4 mb-5">
                    <Dato k="Estado de la obra" v={obraHecha ? 'Ya ejecutada' : 'Por confirmar'} />
                    {esReforma !== null && (
                        <Dato
                            k="Tipo de actuación"
                            v={esReforma ? 'Reforma integral (RES080)' : 'Solo cambio de caldera (RES060)'}
                        />
                    )}
                    {combustible && <Dato k="Calefacción anterior" v={COMB_LABEL[combustible]} />}
                    {eff && <Dato k="Rendimiento que declara el CEE" v={`${Math.round(eff * 100)} %`} />}
                    {calculo.demanda > 0 && (
                        <Dato
                            k={`Demanda (CEE ${calculo.origen === 'final' ? 'final' : 'inicial'})`}
                            v={`${calculo.demanda} kWh/m²·año`}
                            resaltado
                        />
                    )}
                    {calculo.superficie > 0 && <Dato k="Superficie" v={`${calculo.superficie} m²`} />}
                    {ceeIni && ceeFin && demandaCal(ceeIni) > 0 && (
                        <Dato k="Demanda del CEE inicial" v={`${demandaCal(ceeIni)} kWh/m²·año`} />
                    )}
                </div>

                {/* Lo único que ningún certificado puede contestar */}
                {atajoCompleto && (
                <div className="rounded-2xl border-2 border-amber-500/30 bg-amber-500/[0.05] px-5 py-4 mb-5">
                    <div className="text-[10px] font-black uppercase tracking-widest text-amber-300/80 mb-3">
                        Esto no lo dice el certificado
                    </div>

                    <div className="mb-4">
                        <div className="text-white/70 text-[12px] font-bold mb-2">
                            ¿Qué calienta cada habitación?
                            <span className="text-white/30 font-normal"> — fija la temperatura de impulsión y con ella el SCOP</span>
                        </div>
                        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                            <Opt activo={funnel.emisor_tipo === 'radiadores_convencionales'} onClick={() => updateFunnel({ emisor_tipo: 'radiadores_convencionales' })} sub="55 °C"><span className="inline-flex items-center gap-1.5"><IconRadiador className="w-5 h-5 text-orange-400 shrink-0" />Radiadores</span></Opt>
                            <Opt activo={funnel.emisor_tipo === 'suelo_radiante'} onClick={() => updateFunnel({ emisor_tipo: 'suelo_radiante' })} sub="35 °C · ideal"><span className="inline-flex items-center gap-1.5"><IconSueloRadiante className="w-5 h-5 text-orange-400 shrink-0" />Suelo radiante</span></Opt>
                            <Opt activo={funnel.emisor_tipo === 'fancoils'} onClick={() => updateFunnel({ emisor_tipo: 'fancoils' })} sub="45 °C"><span className="inline-flex items-center gap-1.5"><IconAire className="w-5 h-5 text-sky-400 shrink-0" />Fancoils / split</span></Opt>
                        </div>
                    </div>

                    <div className="mb-4">
                        <div className="text-white/70 text-[12px] font-bold mb-2">
                            ¿La aerotermia da también el agua caliente?
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <Opt activo={funnel.incluir_acs === true} onClick={() => updateFunnel({ incluir_acs: true })} sub="Una máquina para todo">🚿 Sí, también el ACS</Opt>
                            <Opt activo={funnel.incluir_acs === false} onClick={() => updateFunnel({ incluir_acs: false })} sub="Se mantiene lo que hay">🔥 No, solo calefacción</Opt>
                        </div>
                    </div>

                    {pideEdad && (
                        <div>
                            <div className="text-white/70 text-[12px] font-bold mb-2">
                                Antigüedad de la caldera que se sustituyó
                                {sugerido && eff && (
                                    <span className="text-white/30 font-normal">
                                        {' '}— sugerida por el rendimiento del CEE ({Math.round(eff * 100)} %)
                                    </span>
                                )}
                            </div>
                            <div className="grid grid-cols-3 gap-2">
                                {EDADES.map(e => (
                                    <Opt
                                        key={e.v}
                                        activo={edadElegida === e.v}
                                        onClick={() => elegirEdad(e.v)}
                                        sub={`η ${Math.round(efficiencyFor(combustible, e.v, e.v === '>20' ? 'no' : 'no_se') * 100)} %`}
                                    >
                                        {e.label}
                                    </Opt>
                                ))}
                            </div>
                            {sugerido && sugerido.desvio > 0.08 && (
                                <p className="text-amber-300/70 text-[11px] mt-2 leading-relaxed">
                                    El CEE declara un {Math.round(eff * 100)} % y la casilla más cercana de nuestra tabla
                                    es el {Math.round(sugerido.boilerEff * 100)} %. Se usará la de la tabla: es la que el
                                    CIFO tendrá que reproducir después.
                                </p>
                            )}
                        </div>
                    )}
                </div>
                )}

                {ceeFin && (
                    <p className="text-white/40 text-[12px] leading-relaxed mb-6 px-1">
                        Como hay certificado posterior a la obra, el ahorro se calculará con <b className="text-white/70">su</b> demanda:
                        es la que la bomba de calor tiene que cubrir de verdad.
                    </p>
                )}

                <div className="flex flex-col items-center gap-3">
                    <button onClick={confirmar} disabled={!listo} className={`${primaryBtn} disabled:opacity-25 disabled:cursor-not-allowed`}>
                        {atajoCompleto
                            ? (esReforma ? 'Continuar — ¿qué incluyó la obra?' : 'Continuar al presupuesto')
                            : 'Es correcto, continuar'}
                    </button>
                    {!listo && (
                        <p className="text-white/25 text-[11px]">Elige el emisor y si la aerotermia da el agua caliente.</p>
                    )}
                    {atajoCompleto && (
                        <p className="text-white/25 text-[11px] text-center max-w-sm">
                            {esReforma
                                ? 'Después: qué incluyó la obra, el presupuesto o las facturas, y quién es el cliente.'
                                : 'Después solo quedan el presupuesto o las facturas y quién es el cliente.'}
                        </p>
                    )}
                    <button
                        onClick={() => push('estado')}
                        className="text-white/30 hover:text-white/70 text-[11px] font-black uppercase tracking-widest transition-colors"
                    >
                        Prefiero responder a mano
                    </button>
                </div>
            </div>
        );
    }

    // ---- INTERNAL: presupuesto / facturas de la obra leídos con OCR ----
    if (screen === 'docs_obra') {
        // REGLA — el dinero se pregunta UNA vez. Antes, sin documentos, se empujaba al
        // Step8 a volver a preguntar por el presupuesto para acabar estimando 15.000 €:
        // dos pantallas seguidas para la misma pregunta, y la segunda sin una tercera
        // respuesta que ofrecer. Ahora las tres salidas (documento · importe a mano ·
        // estimado) están en `docs_obra` y de ahí se va siempre a identificación.
        const alTerminar = (total) => {
            if (total > 0) {
                updateFunnel({ presupuesto_modo: 'documento', presupuesto_eur: Math.round(total) });
            } else {
                updateFunnel({ presupuesto_modo: 'no_se', presupuesto_eur: PRESUPUESTO_ESTIMADO_EUR });
            }
            push('identificacion');
        };
        return (<><BackBtn />{presupuestoInicial?.id ? <AvisoPresupuestoInicial presupuesto={presupuestoInicial} /> : equipoInicial?.id && <AvisoEquipoInicial equipo={equipoInicial} />}<StepDocsObra docs={docsObra} setDocs={setDocsObra} onNext={alTerminar} /></>);
    }

    if (screen === 'estado') {
        return (
            <div className="animate-fade-in">
                <BackBtn />
                <div className="text-center mb-10">
                    <h1 className="text-3xl md:text-5xl font-black text-white tracking-tight leading-tight">¿En qué punto está {t('tu', 'la')} <span className="text-amber-400">obra</span>?</h1>
                    <p className="text-white/60 text-base md:text-lg mt-4 max-w-2xl mx-auto">{t(esCaldera ? 'Cuéntanos si ya has cambiado la caldera. Sin compromiso.' : 'Cuéntanos cómo está la reforma. Sin compromiso.', 'Indica el estado de la reforma del cliente.')}</p>
                </div>
                <div className="space-y-3 max-w-2xl mx-auto">
                    {/* 'no_empezada' YA NO salta de URL — sigue el mismo flujo interno
                        para que el botón "Atrás" funcione. Las pantallas posteriores
                        (goAfterElementos) se saltan facturas/fotos cuando la obra
                        aún no se ha empezado. */}
                    <IconCard icon={<IconoFunnel n="plano" />} title={t('Aún no he empezado la obra', 'Aún no ha empezado la obra')} subtitle={t('Quiero saber qué ayudas tendría antes de empezar', 'Para saber qué ayudas tendría antes de empezar')}
                        onClick={() => { updateFunnel({ obra_estado: 'no_empezada' }); irATipo(); }} />
                    <IconCard icon={<IconoFunnel n="obraMedias" />} title="Obra a medias" subtitle={t(esCaldera ? 'Ya he empezado, pero la aerotermia no está terminada' : 'Ya he empezado la reforma pero no está terminada', 'Reforma empezada pero sin terminar')}
                        onClick={() => { updateFunnel({ obra_estado: 'a_medias' }); irATipo(); }} />
                    <IconCard icon={<IconoFunnel n="obraHecha" />} title="Obra ya ejecutada" subtitle={t(esCaldera ? 'La aerotermia ya está puesta y quiero ver si puedo conseguir ayudas' : 'La reforma ya está hecha y quiero ver si puedo conseguir ayudas', 'Reforma ya hecha; comprobar si hay ayudas posibles')}
                        onClick={() => { updateFunnel({ obra_estado: 'ejecutada' }); push('ejec_fecha'); }} />
                    <IconCard icon={<IconoFunnel n="obraNueva" />} title="Obra nueva" subtitle={t('Construyo una vivienda desde cero', 'Vivienda de nueva construcción desde cero')}
                        onClick={() => push('nueva_dead')} />
                </div>
            </div>
        );
    }

    if (screen === 'nueva_dead') {
        return <DeadEnd emoji="🏗️" title="La obra nueva no tiene ayudas">
            <p>Las viviendas de <strong className="text-white">nueva construcción</strong> no pueden acogerse a las ayudas por eficiencia energética. Estas ayudas exigen <strong className="text-white">sustituir o mejorar</strong> instalaciones que ya existían.</p>
            <div className="p-4 bg-white/[0.03] border border-white/10 rounded-2xl text-left text-sm">
                <p className="text-amber-300 font-bold mb-1">☀️ ¿Y las placas solares?</p>
                <p className="text-white/55">Las placas solares <strong className="text-white">no dan ayuda directa</strong>. Sólo dan derecho a <strong className="text-white">deducción en el IRPF</strong> (requiere certificados antes y después de las facturas).</p>
            </div>
        </DeadEnd>;
    }

    // ---- Obra ejecutada: fecha + terminada ----
    if (screen === 'ejec_fecha') {
        return (<><BackBtn /><StepLayout question="¿De cuándo es la factura de la obra?" subtitle="Sólo podemos gestionar obras facturadas desde enero de 2024 en adelante.">
            <IconCard icon={<IconoFunnel n="calendarioOk" />} title="Desde enero de 2024" subtitle="La factura es de 2024 en adelante" badge="OK"
                onClick={() => { updateFunnel({ reforma_ejec_fecha: 'desde2024' }); push('ejec_terminada'); }} />
            <IconCard icon={<IconoFunnel n="calendarioNo" />} title="Antes de enero de 2024" subtitle="La obra se facturó antes de esa fecha"
                onClick={() => { updateFunnel({ reforma_ejec_fecha: 'antes2024' }); push('block_fecha'); }} />
        </StepLayout></>);
    }
    if (screen === 'block_fecha') {
        return <DeadEnd emoji="⛔" title="Esa obra ya no se puede gestionar">
            <p>Lo sentimos. Las obras facturadas <strong className="text-white">antes de enero de 2024</strong> ya no pueden acogerse a estas ayudas y no podemos tramitarlas.</p>
        </DeadEnd>;
    }
    if (screen === 'ejec_terminada') {
        return (<><BackBtn /><StepLayout question="¿La obra está totalmente terminada?" subtitle={t('Si sólo tienes una factura parcial, en realidad es una obra a medias y la tratamos de otra forma.', 'Si solo hay una factura parcial, en realidad es una obra a medias y se trata de otra forma.')}>
            <IconCard icon={<IconoFunnel n="obraHecha" />} title="Sí, totalmente terminada" subtitle={esCaldera ? 'La aerotermia está puesta y facturada' : 'La reforma está acabada y facturada'}
                onClick={() => irATipo()} />
            <IconCard icon={<IconoFunnel n="obraMedias" />} title={t('Tengo factura parcial', 'Hay factura parcial')} subtitle="Aún queda obra por hacer"
                onClick={() => { updateFunnel({ obra_estado: 'a_medias' }); irATipo(); }} />
        </StepLayout></>);
    }

    // ---- INTERNAL: la caldera de hoy, desde las FOTOS de su placa ----
    // Contesta sola el combustible, la antigüedad y la condensación (y fija la fila
    // de rendimiento por el año de la placa). «Contestar a mano» → `combustible`.
    if (screen === 'placa_caldera') {
        return (<><BackBtn /><StepPlacaCaldera
            estado={placaCaldera}
            setEstado={setPlacaCaldera}
            ej={ej}
            onContinuar={({ caldera, placa }) => {
                setCalderaPlaca({ caldera, placa });
                updateFunnel({ ...caldera.funnel, reforma_sin_caldera: false, caldera_desde_placa: true });
                push('emisores');
            }}
            onSinFoto={() => {
                setCalderaPlaca(null);
                updateFunnel({ caldera_desde_placa: false });
                push('combustible');
            }}
        /></>);
    }

    // ---- TÉRMICO: combustible (Step2 + opción "sin caldera") ----
    if (screen === 'combustible') {
        const verbo = ej
            ? t('calentabas tu vivienda ANTES de la reforma', 'se calentaba la vivienda ANTES de la reforma')
            : t('se calienta hoy tu vivienda', 'se calienta hoy la vivienda');
        return (
            <>
                <BackBtn />
                <StepLayout question={`¿Con qué ${verbo}?`} subtitle={t('Esto nos ayuda a calcular cuánto puedes ahorrar.', 'Esto ayuda a calcular cuánto se puede ahorrar.')}>

                    <IconCard icon={<IconoFunnel n="gas" />} title="Gas natural o butano" subtitle="Caldera de gas (la más común en España)" selected={funnel.combustible_actual === 'gas'} onClick={() => pickCombustible('gas')} />
                    <IconCard icon={<IconoFunnel n="gasoleo" />} title="Gasóleo / Diésel" subtitle="Caldera con depósito de combustible líquido" selected={funnel.combustible_actual === 'gasoleo'} onClick={() => pickCombustible('gasoleo')} />
                    <IconCard icon={<IconoFunnel n="electricidad" />} title="Electricidad" subtitle="Radiadores eléctricos o caldera eléctrica" selected={funnel.combustible_actual === 'electrica'} onClick={() => pickCombustible('electrica')} />
                    <IconCard icon={<IconoFunnel n="carbon" />} title="Carbón" subtitle="Estufa o caldera de carbón" selected={funnel.combustible_actual === 'carbon'} onClick={() => pickCombustible('carbon')} />
                    <IconCard icon={<IconoFunnel n="biomasa" />} title="Biomasa" subtitle="Pellets, leña o hueso de aceituna" selected={funnel.combustible_actual === 'biomasa'} onClick={() => pickCombustible('biomasa')} />
                    <IconCard icon={<IconoFunnel n="ninguno" />} title={ej ? 'No tenía caldera de calefacción' : t('No tengo caldera de calefacción', 'No tiene caldera de calefacción')} subtitle="No hay/había sistema central de calefacción" selected={funnel.reforma_sin_caldera} onClick={() => pickCombustible('no_tiene')} />
                </StepLayout>

                {noTieneState && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center px-4"
                         style={{ background: 'var(--reforma-glass)', backdropFilter: 'blur(6px)' }}>
                        <div className="w-full max-w-sm rounded-3xl p-6 animate-fade-in shadow-2xl shadow-amber-900/40"
                             style={{ background: 'var(--reforma-amber-panel)', border: '1px solid rgba(245,158,11,0.35)' }}>
                            {noTieneState === 'warning' ? (
                                <>
                                    <div className="flex items-start gap-3 mb-5 p-4 rounded-2xl"
                                         style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)' }}>
                                        <span className="text-xl flex-shrink-0">⚠️</span>
                                        <div>
                                            <div className="text-amber-300 font-black text-sm mb-1">
                                                Esto requiere Reforma integral
                                            </div>
                                            <p className="text-white/60 text-xs leading-relaxed">
                                                Las ayudas CAE requieren{' '}
                                                <strong className="text-white/90">sustituir una calefacción existente</strong>.
                                                Sin sistema previo, solo son accesibles si también se mejora
                                                la envolvente (ventanas, aislamiento, fachada…).
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex flex-col gap-3">
                                        <button
                                            className="w-full py-4 rounded-2xl bg-gradient-to-r from-amber-500 to-amber-400 hover:from-amber-400 hover:to-amber-300 text-slate-900 font-black uppercase tracking-widest text-sm shadow-lg shadow-amber-500/20 transition-all"
                                            onClick={() => {
                                                updateFunnel({
                                                    isReforma: true,
                                                    combustible_actual: null,
                                                    reforma_sin_caldera: true,
                                                    edad_caldera: null,
                                                    condensacion: null,
                                                    emisor_tipo: 'radiadores_convencionales',
                                                    reforma_elementos: { caldera: true, ventanas: false, cubierta: false, suelo: false, paredes: false, placas: false, aires: false }
                                                });
                                                setNoTieneState(null);
                                                push('acs');
                                            }}>
                                            🏗️ Continuar como Reforma integral
                                        </button>
                                        <button
                                            className="w-full py-3 rounded-2xl border text-white/50 hover:text-white/80 font-bold text-sm transition-all"
                                            style={{ background: 'rgba(255,255,255,0.03)', borderColor: 'rgba(255,255,255,0.08)' }}
                                            onClick={() => setNoTieneState('dead_end')}>
                                            No vamos a hacer reforma
                                        </button>
                                        <div className="text-center pt-1">
                                            <button
                                                className="text-white/25 hover:text-white/55 text-[11px] font-black uppercase tracking-widest transition-colors"
                                                onClick={() => setNoTieneState(null)}>
                                                ← Atrás
                                            </button>
                                        </div>
                                    </div>
                                </>
                            ) : (
                                <>
                                    <div className="text-center mb-6">
                                        <div className="text-5xl mb-4">😔</div>
                                        <h3 className="text-white font-black text-xl mb-3 tracking-tight leading-tight">
                                            Sin reforma no podemos tramitarlo
                                        </h3>
                                        <div className="text-white/55 text-sm leading-relaxed space-y-3">
                                            <p>
                                                Las ayudas CAE exigen{' '}
                                                <strong className="text-white/90">sustituir un sistema de calefacción ya existente</strong>.
                                                Sin calefacción previa, el programa solo cubre la instalación
                                                si va acompañada de mejoras en la envolvente del edificio.
                                            </p>
                                            <p>
                                                Si en algún momento decides hacer esas mejoras,{' '}
                                                <strong className="text-amber-400">podremos tramitar la ayuda</strong>.
                                            </p>
                                        </div>
                                    </div>
                                    <div className="text-center">
                                        <button
                                            className="text-white/25 hover:text-white/55 text-[11px] font-black uppercase tracking-widest transition-colors"
                                            onClick={() => setNoTieneState(null)}>
                                            ← Cambiar mi respuesta
                                        </button>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                )}
            </>
        );
    }

    // ---- TÉRMICO: edad caldera (Step3 reutilizado) ----
    if (screen === 'edad') {
        return (<><BackBtn /><Step3_EdadCaldera funnel={funnel} updateFunnel={updateFunnel} onNext={() => push('emisores')} isInternal={isInternal} /></>);
    }
    // ---- TÉRMICO: emisores (Step4 reutilizado) ----
    if (screen === 'emisores') {
        return (<><BackBtn /><Step4_Emisores funnel={funnel} updateFunnel={updateFunnel} onNext={() => push('acs')} isInternal={isInternal} /></>);
    }
    // ---- TÉRMICO: ACS (Step5 reutilizado) ----
    if (screen === 'acs') {
        const nextAfterAcs = () => {
            if (funnel.isReforma) { irAPlacas('elementos'); return; }
            // Obra ejecutada (terminada): SIEMPRE exigimos fotos del ANTES, incluso
            // para solo cambio de caldera. Sin fotos del estado anterior no hay ayuda
            // posible — el gasto (gasto_anual_eur) se fija a 0 más adelante en cee_ambos.
            if (ej) { irAPlacas('fotos'); return; }
            irAPlacas(gastoStep());
        };
        return (<><BackBtn /><Step5_ACS funnel={funnel} updateFunnel={updateFunnel} onNext={nextAfterAcs} isInternal={isInternal} /></>);
    }

    // ---- Placas solares YA INSTALADAS (no las de esta obra) ----
    // Va aquí, cerrando el bloque de "cómo está hoy la vivienda" (caldera →
    // emisores → ACS → generación propia) y antes de hablar de la obra: es un
    // dato del inmueble, no de la actuación.
    if (screen === 'placas') {
        const estado = funnel.placas_estado;
        const kwp = funnel.placas_kwp;
        const nose = !!funnel.placas_kwp_nose;
        // Con placas puestas hace falta una respuesta a la potencia: la cifra o un
        // "no la sé" dicho a propósito. Sin esa segunda salida, quien no la sepa
        // teclea cualquier número con tal de pasar de pantalla.
        const potenciaOk = estado !== FV.SI || nose || Number(kwp) > 0;

        const elegir = (v) => updateFunnel(
            v === FV.SI
                ? { placas_estado: v }
                : { placas_estado: v, placas_kwp: null, placas_kwp_nose: false }
        );

        return (<><BackBtn />
            <StepLayout
                question={t('¿Tienes placas solares fotovoltaicas?', '¿La vivienda tiene placas fotovoltaicas?')}
                // Dos pantallas antes se ha preguntado por las placas solares TÉRMICAS
                // (las del agua caliente). Sin decir cuáles son éstas, quien tenga las
                // otras contesta que sí y el certificado declara una generación
                // eléctrica que no existe.
                subtitle={t(
                    'Las que producen ELECTRICIDAD, no las del agua caliente. Nos referimos a las que ya están puestas en la vivienda, no a las de esta obra: hacen falta para el certificado de eficiencia energética.',
                    'Autoconsumo eléctrico YA instalado (no las térmicas de ACS ni las de esta actuación). Se declara en el certificado de eficiencia energética.'
                )}
                onContinue={() => push(trasPlacas || gastoStep())}
                canContinue={!!estado && potenciaOk}
            >
                {FV_OPCIONES.map(o => (
                    <React.Fragment key={o.value}>
                        <IconCard
                            icon={<IconoFunnel n={ICONO_PLACAS[o.value]} />}
                            title={t(o.label, o.corto)}
                            subtitle={o.sub}
                            selected={estado === o.value}
                            onClick={() => elegir(o.value)}
                        />
                        {/* Sub-pregunta inline, mismo patrón que el contador de aires:
                            la potencia solo se pide debajo de la opción que la pide. */}
                        {o.value === FV.SI && estado === FV.SI && (
                            <div className="ml-2 -mt-1 mb-1 p-4 rounded-2xl border-2 border-amber-400/30 bg-amber-400/[0.05] animate-fade-in">
                                <p className="text-[10px] font-black uppercase tracking-widest text-amber-300/80 mb-3">
                                    {t('¿Qué potencia tienes instalada?', 'Potencia instalada')}
                                </p>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        min="0"
                                        step="0.1"
                                        placeholder="Ej. 3,5"
                                        value={kwp ?? ''}
                                        onChange={e => {
                                            const v = e.target.value;
                                            updateFunnel({
                                                placas_kwp: v === '' ? null : Number(String(v).replace(',', '.')),
                                                placas_kwp_nose: false,
                                            });
                                        }}
                                        className="flex-1 min-w-0 bg-white/[0.06] border-2 border-white/10 focus:border-amber-400 rounded-xl px-4 py-3 text-white text-lg font-bold transition-all outline-none"
                                    />
                                    <span className="text-white/50 text-sm font-black shrink-0">kWp</span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => updateFunnel({ placas_kwp: null, placas_kwp_nose: !nose })}
                                    className={`mt-3 w-full py-2.5 rounded-xl border-2 text-xs font-black uppercase tracking-widest transition-all ${
                                        nose
                                            ? 'border-amber-400 bg-amber-400/15 text-amber-200'
                                            : 'border-white/10 bg-white/[0.03] text-white/50 hover:border-amber-400/40'
                                    }`}
                                >
                                    {t('No lo sé ahora mismo', 'No consta la potencia')}
                                </button>
                                <p className="mt-3 text-[11px] text-white/40 leading-snug">
                                    {t(
                                        'Suele venir en la factura de la instalación o en el boletín eléctrico. Si no la encuentras, no pasa nada: la comprobamos nosotros.',
                                        'Viene en la factura de la instalación o en el boletín. Se puede completar luego en el expediente.'
                                    )}
                                </p>
                            </div>
                        )}
                    </React.Fragment>
                ))}
            </StepLayout></>);
    }

    // ---- Elementos a incluir (multi) ----
    if (screen === 'elementos') {
        const els = funnel.reforma_elementos || {};
        const hayEnv = els.ventanas || els.cubierta || els.paredes || els.suelo;
        const any = els.caldera || hayEnv || els.placas || els.aires;
        // Validación: si solo aires marcados, requerir ≥ 2 unidades para poder continuar
        const airesOk = !els.aires || (funnel.reforma_aires_count != null);
        const canContinue = any && airesOk;

        return (<><BackBtn />
            <StepLayout
                question={ej ? '¿Qué incluyó la reforma?' : t('¿Qué quieres incluir en la ayuda?', '¿Qué incluye la ayuda?')}
                subtitle={t('Marca todos los elementos en los que se actúa. Puedes elegir varios.', 'Marca todos los elementos en los que se actúa. Se pueden elegir varios.')}
                onContinue={goAfterElementos}
                canContinue={canContinue}
            >
                <IconCard icon={<IconoFunnel n="aerotermia" />} title="Cambio de caldera por aerotermia" subtitle={ej ? 'Se sustituyó la caldera' : 'Sustituir la caldera actual'} selected={!!els.caldera} onClick={() => toggleEl('caldera')} badge="Mayor ayuda" />
                <IconCard icon={<IconoFunnel n="aire" />} title="Instalar aires acondicionados" subtitle="Bombas de calor (split, multi-split, conductos)" selected={!!els.aires} onClick={() => toggleEl('aires')} />

                {/* Sub-pregunta inline: cuántas unidades. Solo visible si 'aires' está marcado */}
                {els.aires && (
                    <div className="ml-2 -mt-1 mb-1 p-4 rounded-2xl border-2 border-blue-400/30 bg-blue-400/[0.05] animate-fade-in">
                        <p className="text-[10px] font-black uppercase tracking-widest text-blue-300/80 mb-3">
                            {t('¿Cuántas unidades vas a instalar?', '¿Cuántas unidades se instalan?')}
                        </p>
                        <div className="grid grid-cols-4 gap-2">
                            {[1, 2, 3, 4].map(n => (
                                <button
                                    key={n}
                                    type="button"
                                    onClick={() => updateFunnel({ reforma_aires_count: n })}
                                    className={`py-2.5 rounded-xl border-2 font-black text-base transition-all ${
                                        funnel.reforma_aires_count === n
                                            ? 'border-blue-400 bg-blue-400/15 text-blue-200'
                                            : 'border-white/10 bg-white/[0.03] text-white/60 hover:border-blue-400/40'
                                    }`}
                                >
                                    {n === 4 ? '4+' : n}
                                </button>
                            ))}
                        </div>
                        {/* Aviso si selecciona 1 unidad: no acceso a IRPF */}
                        {funnel.reforma_aires_count === 1 && (
                            <p className="mt-3 text-[11px] text-amber-300/80 leading-snug">
                                ⚠️ Para optar a la <strong>deducción IRPF</strong> con aires acondicionados son necesarias <strong>como mínimo 2 unidades</strong>. Con 1 sola unidad no se accede a la deducción.
                            </p>
                        )}
                    </div>
                )}

                <IconCard icon={<IconoFunnel n="ventana" />} title="Ventanas" subtitle="Cambio de ventanas por modelos más eficientes" selected={!!els.ventanas} onClick={() => toggleEl('ventanas')} />
                <IconCard icon={<IconoFunnel n="cubierta" />} title="Cubierta / tejado" subtitle="Aislamiento del techo o tejado" selected={!!els.cubierta} onClick={() => toggleEl('cubierta')} />
                <IconCard icon={<IconoFunnel n="fachada" />} title="Fachada (paredes exteriores)" subtitle="SATE, trasdosado o aislamiento de fachada" selected={!!els.paredes} onClick={() => toggleEl('paredes')} />
                <IconCard icon={<IconoFunnel n="sueloAislamiento" />} title="Suelo" subtitle="Aislamiento del suelo de la vivienda" selected={!!els.suelo} onClick={() => toggleEl('suelo')} />
                <IconCard icon={<IconoFunnel n="placas" />} title="Placas solares" subtitle="Autoconsumo fotovoltaico" selected={!!els.placas} onClick={() => toggleEl('placas')} />

                {!isInternal && !els.caldera && any && (
                    <div className="p-5 bg-gradient-to-r from-amber-500/15 to-amber-400/5 border-2 border-amber-400/30 rounded-2xl animate-fade-in">
                        <div className="flex gap-3"><span className="text-2xl shrink-0">💡</span><div>
                            <div className="text-amber-300 font-black text-sm mb-1">¿Y la aerotermia?</div>
                            <p className="text-white/70 text-xs leading-relaxed">Donde de verdad se consigue la <strong className="text-white">mayor ayuda</strong> es <strong className="text-amber-300">cambiando la caldera por aerotermia</strong>. Si solo mejoras el aislamiento, las ayudas son bastante más bajas. Te recomendamos incluirla.</p>
                        </div></div>
                    </div>
                )}
            </StepLayout></>);
    }

    // ---- Aviso intermedio: selección no genera CAE (solo aires/placas sin envolvente ni caldera) ----
    if (screen === 'aviso_no_cae') {
        const els = funnel.reforma_elementos || {};
        const soloAires = !!els.aires && !els.placas;
        const soloPlacas = !!els.placas && !els.aires;
        const ambos = !!els.aires && !!els.placas;
        const titulo = t('Tu selección no genera Bono CAE', 'La selección no genera Bono CAE');
        return (
            <div className="animate-fade-in max-w-2xl mx-auto">
                <BackBtn />
                <div className="text-center mb-6">
                    <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 mb-3">
                        <span className="text-sm">💡</span>
                        <span className="text-[10px] font-black uppercase tracking-[0.18em] text-amber-300">Aviso importante</span>
                    </div>
                    <h2 className="text-2xl md:text-3xl font-black text-white tracking-tight leading-tight">{titulo}</h2>
                    <p className="text-white/55 text-sm md:text-base mt-3 max-w-xl mx-auto">
                        {t('Lo que has marcado solo da derecho a deducción en el IRPF, no a Bono CAE.', 'Lo seleccionado solo da derecho a deducción en el IRPF, no a Bono CAE.')}
                    </p>
                </div>

                {/* Explicación según selección */}
                <div className="space-y-3 mb-6">
                    {soloPlacas && (
                        <div className="p-4 rounded-2xl border-2 border-amber-400/30 bg-amber-400/[0.05]">
                            <p className="text-amber-300 font-black text-sm mb-1">☀️ Placas solares por sí solas</p>
                            <p className="text-white/70 text-xs leading-relaxed">
                                Actualmente <strong className="text-white">no generan Bono CAE</strong>. Solo dan derecho a <strong className="text-white">deducción IRPF</strong> del 60% (hasta 9.000€) con certificados antes y después.
                            </p>
                        </div>
                    )}
                    {soloAires && (
                        <div className="p-4 rounded-2xl border-2 border-blue-400/30 bg-blue-400/[0.05]">
                            <p className="text-blue-300 font-black text-sm mb-1">❄️ Aires acondicionados por sí solos</p>
                            <p className="text-white/70 text-xs leading-relaxed">
                                No generan Bono CAE. Solo dan derecho a <strong className="text-white">deducción IRPF</strong> con un mínimo de <strong>2 unidades instaladas</strong>.
                                {funnel.reforma_aires_count === 1 && <> Y {t('tú has marcado solo 1', 'solo hay 1 marcada')}, así que de momento <strong className="text-amber-300">no {t('podrías', 'se podría')} acoger{t('te', '')} ni siquiera a la deducción</strong>.</>}
                            </p>
                        </div>
                    )}
                    {ambos && (
                        <div className="p-4 rounded-2xl border-2 border-blue-400/30 bg-blue-400/[0.05]">
                            <p className="text-blue-300 font-black text-sm mb-1">☀️❄️ Placas + aires acondicionados</p>
                            <p className="text-white/70 text-xs leading-relaxed">
                                Solo dan derecho a <strong className="text-white">deducción IRPF</strong> (no Bono CAE). Los aires necesitan mínimo <strong>2 unidades</strong> y las placas requieren certificados antes y después.
                            </p>
                        </div>
                    )}

                    {/* Sugerencia: añadir envolvente o caldera */}
                    <div className="p-4 rounded-2xl border-2 border-emerald-400/30 bg-emerald-400/[0.05]">
                        <p className="text-emerald-300 font-black text-sm mb-1">🎯 Para acceder al Bono CAE</p>
                        <p className="text-white/70 text-xs leading-relaxed">
                            Necesitas incluir además <strong className="text-white">cambio de caldera por aerotermia</strong> y/o <strong className="text-white">mejora de la envolvente</strong> (ventanas, cubierta, fachada, suelo). Con eso sí accedes al bono y a deducciones combinadas.
                        </p>
                    </div>
                </div>

                {/* Acciones */}
                <div className="space-y-2.5">
                    <button
                        type="button"
                        onClick={() => back()}
                        className="w-full py-4 rounded-2xl bg-gradient-to-r from-emerald-500 to-emerald-400 hover:from-emerald-400 hover:to-emerald-300 text-bkg-deep font-black uppercase tracking-widest text-sm shadow-lg shadow-emerald-500/20 transition-all"
                    >
                        Volver y añadir más elementos
                    </button>
                    <button
                        type="button"
                        onClick={() => push(nextAfterElementos())}
                        className="w-full py-3.5 rounded-2xl bg-white/[0.04] hover:bg-white/[0.07] border border-white/10 text-white/70 hover:text-white font-bold uppercase tracking-widest text-xs transition-all"
                    >
                        Continuar solo con la deducción IRPF
                    </button>
                </div>
            </div>
        );
    }

    // ---- A medias: facturas ----
    if (screen === 'facturas') {
        return (<><BackBtn /><StepLayout question={t('¿Ya tienes facturas emitidas de la reforma?', '¿Ya hay facturas emitidas de la reforma?')} subtitle={t('Es clave: si ya hay facturas, cambia qué ayudas podemos tramitar.', 'Es clave: si ya hay facturas, cambia qué ayudas se pueden tramitar.')}>
            <IconCard icon={<IconoFunnel n="factura" />} title={t('Sí, ya tengo facturas', 'Sí, ya hay facturas')} subtitle="Hay trabajos ya facturados" onClick={() => { updateFunnel({ reforma_facturas: 'si' }); push('factura_fecha'); }} />
            <IconCard icon={<IconoFunnel n="facturaPendiente" />} title="No, todavía no" subtitle="Aún no se ha facturado nada de la reforma" onClick={() => { updateFunnel({ reforma_facturas: 'no' }); push('fotos'); }} />
        </StepLayout></>);
    }
    if (screen === 'factura_fecha') {
        return (<><BackBtn /><StepLayout question="¿De cuándo es la factura más antigua?" subtitle="Si tiene menos de un mes, todavía podríamos tramitar la reforma completa.">
            <IconCard icon={<IconoFunnel n="calendarioOk" />} title="Menos de 1 mes" subtitle="Todavía estaríamos a tiempo" badge="OK" onClick={() => { updateFunnel({ reforma_factura_fecha: 'menos1mes' }); push('fotos'); }} />
            <IconCard icon={<IconoFunnel n="calendarioReloj" />} title="Más de 1 mes" subtitle="La factura es más antigua" onClick={() => { updateFunnel({ reforma_factura_fecha: 'mas1mes' }); push('cee_previo'); }} />
        </StepLayout></>);
    }
    if (screen === 'cee_previo') {
        return (<><BackBtn /><StepLayout question={t('¿Tienes Certificado de Eficiencia Energética previo?', '¿Hay Certificado de Eficiencia Energética previo?')} subtitle={t('Tiene que estar registrado en tu Comunidad Autónoma y ser anterior a la reforma. Es lo que permite tramitar la reforma completa cuando ya hay facturas.', 'Tiene que estar registrado en la Comunidad Autónoma y ser anterior a la reforma. Es lo que permite tramitar la reforma completa cuando ya hay facturas.')}>
            <IconCard icon={<IconoFunnel n="certificado" />} title={t('Sí, lo tengo registrado', 'Sí, está registrado')} subtitle="Lo revisamos para confirmar" onClick={() => { updateFunnel({ reforma_cee_previo: 'si' }); push('fotos'); }} />
            <IconCard icon={<IconoFunnel n="ninguno" />} title={t('No tengo', 'No hay')} subtitle={t('Aún podríamos ayudarte con el cambio de caldera', 'Aún se podría tramitar el cambio de caldera')} onClick={() => { updateFunnel({ reforma_cee_previo: 'no' }); push('fotos'); }} />
            <IconCard icon={<IconoFunnel n="noSe" />} title="No lo sé" subtitle={t('No estoy seguro de si lo tengo o está registrado', 'No se sabe si existe o está registrado')} onClick={() => { updateFunnel({ reforma_cee_previo: 'nose' }); push('fotos'); }} />
        </StepLayout></>);
    }

    // ---- Fotos (gate) ----
    if (screen === 'fotos') {
        return (<><BackBtn /><StepLayout
            question={t('¿Tienes fotos de ANTES de la reforma?', '¿Hay fotos de ANTES de la reforma?')}
            subtitle="Imprescindible: hacen falta fotos del estado anterior (caldera antigua y su placa, ventanas viejas, etc.) de todo lo que entre en la ayuda. Sin fotos del ANTES no se puede justificar la reforma y no hay ayuda posible.">
            {/* Con obra ejecutada toca preguntar por los certificados… salvo que ya los
                hayamos leído en la puerta previa: `reforma_cee_ambos` ya está contestado
                y volver a preguntarlo es el clásico "¿tienes CEE?" a quien acaba de
                soltar el PDF del CEE. */}
            <IconCard icon={<IconoFunnel n="camara" />} title="Sí, las tengo" subtitle="Fotos del estado anterior (caldera, placa, ventanas…)" onClick={() => {
                updateFunnel({ reforma_fotos: 'si' });
                if (!ej) { push(gastoStep()); return; }
                push(funnel.reforma_cee_ambos ? presupuestoStep() : 'cee_ambos');
            }} />
            <IconCard icon={<IconoFunnel n="ninguno" />} title="No las tengo y no las puedo conseguir" subtitle="Sin fotos del ANTES no se pueden tramitar las ayudas" onClick={() => { updateFunnel({ reforma_fotos: 'no' }); push('block_fotos'); }} />
        </StepLayout></>);
    }
    if (screen === 'block_fotos') {
        return <DeadEnd emoji="🙈" title="Sin fotos no podemos justificar la reforma"
            cta={<button onClick={onRestart} className={primaryBtn}>Empezar de nuevo</button>}>
            <p>Sin fotografías del estado anterior <strong className="text-white">no podemos justificar la reforma</strong> y, por tanto, {t('no podrías obtener la ayuda', 'no se podría obtener la ayuda')}.</p>
            <p>{t(<>Te recomendamos <strong className="text-amber-400">encarecidamente que busques</strong> a ver si las encuentras (móvil viejo, álbumes, mensajes…). Si aparecen, vuelve a rellenar el formulario.</>, <>Conviene <strong className="text-amber-400">revisar a fondo</strong> si existen (móvil viejo, álbumes, mensajes…). Si aparecen, se puede volver a rellenar el formulario.</>)}</p>
        </DeadEnd>;
    }
    if (screen === 'cee_ambos') {
        const afterCee = (val) => {
            updateFunnel({ reforma_cee_ambos: val, ...(ej ? { gasto_anual_eur: 0 } : {}) });
            push(ej ? presupuestoStep() : gastoStep());
        };
        return (<><BackBtn /><StepLayout question={t('¿Tienes certificados de eficiencia energética?', '¿Hay certificados de eficiencia energética?')} subtitle="Para valorar la reforma completa y la deducción de IRPF necesitamos certificado previo (registrado) y posterior a la reforma.">
            <IconCard icon={<IconoFunnel n="certificado" />} title={t('Sí, tengo ambos (antes y después)', 'Sí, ambos (antes y después)')} subtitle="Registrados — los revisamos" onClick={() => afterCee('si')} />
            <IconCard icon={<IconoFunnel n="documento" />} title="No / sólo uno" subtitle={t('Valoramos las vías posibles al revisar tu caso', 'Se valoran las vías posibles al revisar el caso')} onClick={() => afterCee('no')} />
        </StepLayout></>);
    }

    // ───────────────────────────────────────────────────────────────────────
    // CIERRE UNIFICADO con /calcula-tu-ayuda
    // Sustituye la antigua pantalla "¡Buenas noticias!" + contacto + confirm_dedu.
    // Flujo nuevo: gasto → presupuesto → delivery (LeadDeliveryView con 3 CTAs)
    // → submit → result (LandingResultView con métricas + CTA subida docs).
    // ───────────────────────────────────────────────────────────────────────

    // ───────────────────────────────────────────────────────────────────────
    // Lo que decide el FACTOR MULTIPLICADOR (BOE-A-2026-23367), solo en el flujo
    // público y solo con aerotermia en la obra (2026-11-09). Una pregunta por
    // pantalla y sin jerga: al cliente nunca se le dice «consumidor vulnerable».
    //   · fm_fecha     → la vía FM es para obras iniciadas desde el 22/03/2026.
    //   · hogar        → exige vivienda habitual (facturas de luz del invierno).
    //   · bono_social  → la sube ×1,5 (ficha «-S»)… salvo si se lo dieron SOLO por
    //     familia numerosa (bono_fn), que no cuenta como vulnerable.
    // Las respuestas viajan en `landing_funnel` y el servidor calcula `via_fm`.
    // ───────────────────────────────────────────────────────────────────────
    const conCombustibleFm = ['gas', 'gasoleo'].includes(funnel.combustible_actual);

    if (screen === 'fm_fecha') {
        const elegir = (v) => { updateFunnel({ obra_inicio_fm: v }); push('hogar'); };
        return (<><BackBtn /><StepLayout question="¿Cuándo empezó la obra?"
            subtitle="Hay una ayuda más alta para las obras empezadas desde el 22 de marzo de 2026. Vale la fecha de la primera factura o del contrato.">
            <IconCard icon={<IconoFunnel n="calendarioOk" />} title="Desde el 22 de marzo de 2026" subtitle="La primera factura o el contrato son de esa fecha o después"
                selected={funnel.obra_inicio_fm === 'desde'} onClick={() => elegir('desde')} />
            <IconCard icon={<IconoFunnel n="calendarioReloj" />} title="Antes del 22 de marzo de 2026" subtitle="Sigue habiendo ayuda: la de siempre"
                selected={funnel.obra_inicio_fm === 'antes'} onClick={() => elegir('antes')} />
            <IconCard icon={<IconoFunnel n="noSe" />} title="No lo sé" subtitle="Lo miramos con las facturas"
                selected={funnel.obra_inicio_fm === 'no_se'} onClick={() => elegir('no_se')} />
        </StepLayout></>);
    }

    if (screen === 'hogar') {
        const elegir = (v) => {
            const vive = v === 'propia' || v === 'otra';
            const preguntaBono = vive && conCombustibleFm && funnelRef.current.obra_inicio_fm !== 'antes';
            updateFunnel(preguntaBono
                ? { vivienda_habitual: v }
                : { vivienda_habitual: v, bono_social: null, bono_social_solo_fn: null });
            push(preguntaBono ? 'bono_social' : 'presupuesto');
        };
        return (<><BackBtn /><StepLayout question="¿Vive alguien en la casa todo el año?"
            subtitle="La ayuda más alta es para la vivienda en la que se vive. Se demuestra con las facturas de la luz (o del gas) del invierno.">
            <IconCard icon={<IconoFunnel n="casa" />} title="Sí, es mi vivienda habitual" subtitle="Vivo en ella todo el año"
                selected={funnel.vivienda_habitual === 'propia'} onClick={() => elegir('propia')} />
            <IconCard icon={<IconoFunnel n="casaOtra" />} title="Sí, vive otra persona" subtitle="Alquilada o de un familiar, todo el año"
                selected={funnel.vivienda_habitual === 'otra'} onClick={() => elegir('otra')} />
            <IconCard icon={<IconoFunnel n="casaVacia" />} title="No, es una segunda residencia" subtitle="Se usa en verano o algunos fines de semana"
                selected={funnel.vivienda_habitual === 'segunda'} onClick={() => elegir('segunda')} />
        </StepLayout></>);
    }

    if (screen === 'bono_social') {
        const otra = funnel.vivienda_habitual === 'otra';
        const elegir = (v) => {
            updateFunnel(v === 'si' ? { bono_social: v } : { bono_social: v, bono_social_solo_fn: null });
            push(v === 'si' ? 'bono_fn' : 'presupuesto');
        };
        return (<><BackBtn /><StepLayout
            question={otra ? '¿Quien vive en la casa tiene el bono social de la luz?' : '¿En casa tenéis el bono social de la luz?'}
            subtitle="Es el descuento que algunas familias tienen en la factura de la luz. Con él, la ayuda puede ser más alta.">
            <IconCard icon={<IconoFunnel n="factura" />} title={otra ? 'Sí, lo tiene' : 'Sí, lo tenemos'} subtitle="Sale en la factura de la luz"
                selected={funnel.bono_social === 'si'} onClick={() => elegir('si')} />
            <IconCard icon={<IconoFunnel n="ninguno" />} title="No" subtitle={otra ? 'No lo tiene' : 'No lo tenemos'}
                selected={funnel.bono_social === 'no'} onClick={() => elegir('no')} />
            <IconCard icon={<IconoFunnel n="noSe" />} title="No lo sé" subtitle="Lo miramos con la factura de la luz"
                selected={funnel.bono_social === 'no_se'} onClick={() => elegir('no_se')} />
        </StepLayout></>);
    }

    if (screen === 'bono_fn') {
        const elegir = (v) => { updateFunnel({ bono_social_solo_fn: v }); push('presupuesto'); };
        return (<><BackBtn /><StepLayout question="¿Os lo dieron solo por ser familia numerosa?"
            subtitle="Si es solo por eso, la ayuda no cambia. Si fue por los ingresos de la casa, puede subir.">
            <IconCard icon={<IconoFunnel n="documento" />} title="Sí, solo por ser familia numerosa" subtitle="Sin tener en cuenta los ingresos"
                selected={funnel.bono_social_solo_fn === true} onClick={() => elegir(true)} />
            <IconCard icon={<IconoFunnel n="factura" />} title="No, por los ingresos u otro motivo" subtitle="Ingresos de la casa, pensión mínima, ingreso mínimo vital…"
                selected={funnel.bono_social_solo_fn === false} onClick={() => elegir(false)} />
            <IconCard icon={<IconoFunnel n="noSe" />} title="No lo sé" subtitle="Lo miramos con la resolución del bono"
                selected={funnel.bono_social_solo_fn === 'no_se'} onClick={() => elegir('no_se')} />
        </StepLayout></>);
    }

    // ---- Gasto anual (Step7 reutilizado) ----
    if (screen === 'gasto') {
        return (<><BackBtn /><Step7_Gasto funnel={funnel} updateFunnel={updateFunnel} onNext={() => push('presupuesto')} /></>);
    }

    // ---- Presupuesto (Step8 reutilizado) ----
    if (screen === 'presupuesto') {
        // Internal → identificación de la oportunidad. Público → entrega (delivery).
        const onPresupuestoNext = () => push(isInternal ? 'identificacion' : 'delivery');
        return (<><BackBtn /><Step8_Presupuesto funnel={funnel} updateFunnel={updateFunnel} onNext={onPresupuestoNext} hideInstalador isInternal={isInternal} /></>);
    }

    // ---- INTERNAL: identificación de la oportunidad (cierre del flujo del partner) ----
    // Misma pantalla "¿Cómo identificas esta oportunidad?" del funnel interno clásico.
    // Al confirmar, crea la oportunidad y abre la calculadora (onCreated).
    if (screen === 'identificacion') {
        return (
            <>
                <BackBtn />
                <Step9_Contacto
                    funnel={funnel} updateFunnel={updateFunnel}
                    contacto={contacto} setContacto={setContacto}
                    onSubmit={doSubmitInternal}
                    submitting={submitting}
                    submitError={submitError}
                    mode="internal"
                    prescriptores={isAdminUser ? prescriptores : null}
                />
                {esPartner && subiendoDocs && (
                    <p role="status" className="mt-4 text-center text-[13px] font-bold text-amber-300">
                        Guardando las fotos y el presupuesto…
                    </p>
                )}
            </>
        );
    }

    // ---- Delivery: resultado + 3 CTAs (WhatsApp / email / técnico) ----
    if (screen === 'delivery') {
        return (
            <LeadDeliveryView
                funnel={funnel}
                catastro={catastro}
                contacto={contacto}
                setContacto={setContacto}
                deliveryPreference={deliveryPreference}
                setDeliveryPreference={setDeliveryPreference}
                onCaptureSummary={r => { deliverySummaryRef.current = r; }}
                onSubmit={doSubmit}
                onBack={() => back()}
                submitting={submitting}
                submitError={submitError}
                partnerBranding={partnerBranding}
                origen={funnel.isReforma ? 'reforma' : 'aerotermia'}
            />
        );
    }

    return null;
}

/** El equipo que viene del Catálogo de la app del instalador, a la vista: qué es y de dónde sale la cifra. */
export function AvisoEquipoInicial({ equipo }) {
    const p = Number(equipo?.precio_sin_iva);
    const precio = Number.isFinite(p) && p > 0 ? `${Math.round(p).toLocaleString('es-ES')} € sin IVA` : null;
    return (
        <div className="max-w-xl mx-auto mb-4 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3 text-sm text-white/80 leading-relaxed">
            <b className="text-amber-300">Equipo del catálogo:</b> {[equipo.marca, equipo.nombre].filter(Boolean).join(' ')}.
            {precio ? <> Su precio ({precio}{equipo.origen === 'tarifa' ? ', el de la tarifa' : ', el tuyo'}) va como presupuesto con el IVA al 21 %: cámbialo si la obra lleva más cosas.</>
                : <> Aún no tiene precio: pon el presupuesto de la obra.</>}
        </div>
    );
}

/** El PRESUPUESTO hecho en la app del instalador, a la vista: de dónde salen el cliente, el equipo y el importe. */
export function AvisoPresupuestoInicial({ presupuesto: p }) {
    const total = Number(p?.total_con_iva);
    const equipo = [p?.equipo?.marca, p?.equipo?.modelo].filter(Boolean).join(' ');
    return (
        <div className="max-w-xl mx-auto mb-4 rounded-2xl border border-amber-400/30 bg-amber-400/[0.06] px-4 py-3 text-sm text-white/80 leading-relaxed">
            <b className="text-amber-300">Desde tu presupuesto {p?.numero || ''}:</b>{' '}
            {[equipo || null, Number.isFinite(total) && total > 0 ? `${total.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} € con IVA` : null].filter(Boolean).join(' · ')}.
            {' '}Elige la vivienda de verdad en el Catastro: la dirección que da el cliente suele bailar de número.
        </div>
    );
}
