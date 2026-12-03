// CalculatorForm v2.2 - Dynamic Aerotermia Integration (2026-03-27)
import React, { useEffect, useRef, useState } from 'react';
import axios from 'axios';

const norm = s => (s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
import { SectionCard, Button, Input, Label, Select, Divider } from './UIComponents';
import {
    getUByYear,
    getVentanaYACHByYear,
    TYPE_DEFAULTS,
    BOILER_EFFICIENCIES,
    FUEL_PRICES,
    AEROTHERMIA_MODELS,
    FACTORES_PASO,
    getScopFromModel,
    getScopSeason,
    getScopAcsFromModel,
    calculateRes080FromEmissions,
    climaScopForzado,
    scopsParaClima,
    zoneClimateSeason,
    CLIMA_SCOP,
} from '../logic/calculation';
import { PROVINCE_CLIMATE_MAP } from '../data/provinceMapping';
// El SECTOR decide la ficha, y con ella cómo se reparte el ahorro. La derivación
// es la misma que aplica el backend al guardar (utils/fichas.detectPrograma).
import { fichaDesdeInputs, SECTORES, fichaColor } from '../../expedientes/logic/expedienteTaxonomia';
import { ACS_METHOD, resolveDacs } from '../../expedientes/logic/demandaAcs';
// El OBJETO de la simulación: una vivienda o el EDIFICIO completo.
import { pctDeComision, comisionDePct } from '../logic/comisionPartner';
import { HIBRIDACION_PROPUESTA, modoHibridacionPropuesta } from '../logic/hibridacionPropuesta';
import { NotaTitular } from './partner/NotaTitular';
import { PresupuestoPartner } from './partner/PresupuestoPartner';
import { esBloque, TIPO_INMUEBLE, clasificarTipoEdificio, etiquetaTipoEdificio, avisoTipoEdificio, IRPF_EDIFICIO_REQUISITO } from '../logic/tipoInmueble';
import { FV, FV_OPCIONES, normalizarFotovoltaica, potenciaTexto, etiquetaFotovoltaica } from '../../expedientes/logic/fotovoltaica';
import { normalizarAiresOportunidad, MAX_AIRES } from '../../expedientes/logic/confirmacionCliente';
import { produceAcs, litrosAcsCatalogo, esConjuntoAcs } from '../../expedientes/logic/acsCatalogo';
// Caldera de combustible SÓLIDO: carbón o biomasa se ELIGE (decide el aviso del IRPF).
import { COMBUSTIBLES_SOLIDOS, combustibleSolidoElegido, esFilaSolida } from '../logic/irpfBiomasa';
import { opcionDeEquipo, BUSCAR_EQUIPO } from '../../expedientes/logic/aerotermiaOpciones';
import SearchableSelect from '../../../components/SearchableSelect';
import LeerPlacaModal from './LeerPlacaModal';
import { useAuth } from '../../../context/AuthContext';
import { getRoleFlags } from '../../../utils/roleFlags';
import { SuperficieCalefaccion } from './SuperficieCalefaccion';
import CeeUploadModal from '../../cee/CeeUploadModal';
import CeeRealModal from './CeeRealModal';
import { ceeAportadoUsado } from '../logic/avisoCeeInicial';
import { seedCalculoRealReforma, ceesCargadosReforma } from '../logic/ceeSeed';
export function CalculatorForm({
    inputs,
    onInputChange,
    onCalculate,
    result,
    showBrokergy,
    demandMode,
    onDemandModeChange,
    xmlDemandData,
    onOpenEmisionesTable,
    dbModels = [],
    // El «Editar» de la ficha del PARTNER (03/12/2026) abre SOLO un trozo del
    // formulario: 'vivienda' | 'caldera' | 'instala' | 'presupuesto'. Sin él, todo.
    seccion = null
}) {
    const { user } = useAuth();
    const isAdmin = user?.rol?.toUpperCase() === 'ADMIN';
    // El PARTNER (instalador/distribuidor) ve la oportunidad SIMPLIFICADA (Fran,
    // 16/11/2026): sin «Envolvente térmica» —la decide el CEE, no él— y con la
    // superficie calefactada explicada y con candado. El equipo interno, todo.
    const esPartner = !getRoleFlags(user).isStaff;
    // Con `seccion`, solo se pinta ese trozo, ya desplegado y sin su cabecera plegable.
    const verSec = (k) => !seccion || seccion === k;
    const abiertoEdificio = seccion ? true : inputs.showBuildingData;
    const abiertoInstalaciones = seccion ? true : inputs.showInstalaciones;
    const abiertoEconomico = seccion ? true : inputs.showEconomicData;

    // El coste del informe de verificación es para CASOS PUNTUALES: la pantalla de
    // siempre no lleva ese campo, y por eso nace plegado. Si la oportunidad ya trae un
    // importe, se abre sola — un dato guardado no puede quedar escondido detrás de un
    // clic que nadie sabe que hay que dar.
    const [verifAbierto, setVerifAbierto] = useState(false);
    const [showCeeLoad, setShowCeeLoad] = useState(false);
    // Popup del «Cálculo real» de un RES080 (los dos certificados).
    const [showCeeReal, setShowCeeReal] = useState(false);
    const calculoReal = demandMode === 'manual' || demandMode === 'real';

    // ── Comisión por defecto del partner ────────────────────────────────────
    // Al seleccionar un prescriptor que la tiene activada en su ficha, la
    // simulación arranca ya con su comisión, descontada del CLIENTE. A partir de
    // ahí manda el usuario: puede quitarla o cambiar el importe, y no se le
    // vuelve a imponer mientras siga el mismo prescriptor (por eso el ref).
    // Si se pactó en %, se traduce con el precio que se le ofrece al CLIENTE en
    // ESTA simulación (logic/comisionPartner.js).
    const comisionAplicadaRef = useRef(null);
    // Una oportunidad GUARDADA llega con su comisión ya decidida, y abrirla no es
    // elegir partner: imponerle aquí la de la ficha pisaba la guardada y cambiaba
    // el bono del cliente (26RES060_OP264: 30 €/MWh guardados → 20 al abrirla, y
    // el bono de 2.017 € a 2.305 €, distinto del que ya tenía el instalador).
    // Al cargarse una oportunidad, su partner cuenta como ya aplicado; cambiarlo
    // después sí trae la comisión del nuevo.
    const oppCargadaRef = useRef(null);
    useEffect(() => {
        const pid = inputs?.prescriptor_id;
        const opId = inputs?.id_oportunidad || null;
        if (opId && oppCargadaRef.current !== opId) {
            oppCargadaRef.current = opId;
            comisionAplicadaRef.current = pid || null;
            return;
        }
        if (!pid) { comisionAplicadaRef.current = null; return; }
        if (comisionAplicadaRef.current === pid) return;
        comisionAplicadaRef.current = pid;

        let cancelado = false;
        axios.get(`/api/prescriptores/${pid}`)
            .then(r => {
                const p = r.data || {};
                const valor = parseFloat(p.comision_valor) || 0;
                if (cancelado || !p.comision_activa || valor <= 0) return;
                onInputChange(prev => {
                    const eurMwh = p.comision_tipo === 'pct'
                        ? comisionDePct(valor, prev.caePriceClient)
                        : valor;
                    if (!eurMwh) return prev;
                    return { ...prev, includeCommission: true, caePricePrescriptor: eurMwh, prescriptorMode: 'client' };
                });
            })
            .catch(() => { /* sin comisión por defecto: se sigue como siempre */ });
        return () => { cancelado = true; };
    }, [inputs?.prescriptor_id, inputs?.id_oportunidad]);

    // "Por emisiones" pone el modo y abre el modal de desglose RES080 (que vive en
    // ResultsPanel, elevado a CalculatorView) donde se editan emisiones/combustible.
    const openEmisionesTable = () => {
        onInputChange(prev => ({ ...prev, manualCeeMode: 'emisiones' }));
        if (onOpenEmisionesTable) onOpenEmisionesTable();
    };

    // Cálculo Real (RES060, sin reforma): cargar el CEE por fichero rellena demanda +
    // superficie y guarda `cee_previo` (habilita la comparativa "con tu CEE vs estimado").
    // La superficie del CEE SIEMPRE sustituye a la anterior (aunque ya hubiera una estimada
    // del precálculo/catastro): en este modo el cálculo debe usar la real, no la estimada.
    // Se guarda en un campo dedicado (manualSuperficie) para no pisar la superficie de
    // catastro que sigue viva si el usuario vuelve a "Cálculo Estimado".
    const applyCeePrevio = (data) => {
        const dem = Number(data?.demandas?.calefaccion_kwh_m2_ano);
        const sup = Number(data?.superficie_habitable_m2);
        const rc = data?.referencia_catastral;
        const dir = data?.identificacion?.direccion;
        onInputChange(prev => ({
            ...prev,
            cee_previo: data,
            ...(isFinite(dem) && dem > 0 ? { manualDemand: dem } : {}),
            ...(isFinite(sup) && sup > 0 ? { manualSuperficie: sup } : {}),
            ...(rc && !prev.refCatastral ? { refCatastral: rc } : {}),
            ...(dir && !prev.direccion ? { direccion: dir } : {}),
        }));
    };


    const formatDisplay = (value) => {
        if (value === '' || value === null || value === undefined) return '';

        const valStr = String(value);

        // Estado transitorio: el usuario está escribiendo un decimal (ej: "13832,")
        if (valStr.endsWith(',')) {
            const intPart = valStr.slice(0, -1);
            // Añadir separadores de miles a la parte entera
            const formatted = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
            return formatted + ',';
        }

        // Si el estado es un número real (lo más común después de confirmar)
        if (typeof value === 'number') {
            const intPart = Math.trunc(value);
            const decPart = value - intPart;

            const formattedInt = intPart.toLocaleString('es-ES').replace(/\./g, '.');
            if (decPart !== 0) {
                // Mostrar los decimales tal cual existen en el número
                const decStr = String(value).split('.')[1] || '';
                return formattedInt + ',' + decStr;
            }
            return formattedInt;
        }

        // Si es string con coma (ej: "13832,72") ya normalizado parcialmente
        if (valStr.includes(',')) {
            const [intPart, decPart] = valStr.split(',');
            const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
            return formattedInt + ',' + decPart;
        }

        // Número como string sin coma
        const [intPart, decPart] = valStr.split('.');
        const formattedInt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
        if (decPart !== undefined) {
            return formattedInt + ',' + decPart;
        }
        return formattedInt;
    };
    const [presupuestoDraft, setPresupuestoDraft] = useState(null);
    const [presupuestoEnvDraft, setPresupuestoEnvDraft] = useState(null);
    const [presupuestoFvDraft, setPresupuestoFvDraft] = useState(null);

    const parseAmount = (str) => {
        if (str === '' || str === null || str === undefined) return 0;
        let s = String(str).trim().replace(/[^0-9.,]/g, '');
        if (!s) return 0;
        if (s.includes(',')) {
            const afterComma = s.slice(s.lastIndexOf(',') + 1);
            if (/^\d{3}$/.test(afterComma)) {
                // "150,000" → coma + exactamente 3 dígitos → separador de miles
                s = s.replace(/[.,]/g, '');
            } else {
                // Coma = decimal, puntos = miles
                s = s.replace(/\./g, '').replace(',', '.');
            }
        } else {
            const parts = s.split('.');
            if (parts.length > 2) {
                s = s.replace(/\./g, '');
            } else if (parts.length === 2 && parts[1].length === 3) {
                // "150.000" → punto + 3 dígitos → miles
                s = s.replace('.', '');
            }
            // Punto con 1 o 2 dígitos → decimal (ej: "15.5", "15.50")
        }
        const num = parseFloat(s);
        return isNaN(num) ? 0 : num;
    };

    const [dirtyUWall, setDirtyUWall] = useState(() => {
        if (!inputs.anio || !inputs.uMuro) return false;
        const defaults = getUByYear(inputs.anio, inputs.zona, inputs);
        return inputs.uMuro !== defaults.wall;
    });
    const [dirtyURoof, setDirtyURoof] = useState(() => {
        if (!inputs.anio || !inputs.uCubierta) return false;
        const defaults = getUByYear(inputs.anio, inputs.zona, inputs);
        return inputs.uCubierta !== defaults.roof;
    });
    const [dirtyVentana, setDirtyVentana] = useState(() => {
        if (!inputs.anio || !inputs.ventanaU) return false;
        const defaults = getVentanaYACHByYear(inputs.anio, inputs.zona);
        return inputs.ventanaU !== defaults.ventanaU;
    });
    const [dirtyAch, setDirtyAch] = useState(() => {
        if (!inputs.anio || !inputs.ach) return false;
        const defaults = getVentanaYACHByYear(inputs.anio, inputs.zona);
        return inputs.ach !== defaults.ach;
    });

    const [dirtyScopHeating, setDirtyScopHeating] = useState(() => {
        return !!inputs.isPersistent;
    });
    const [dirtyScopAcs, setDirtyScopAcs] = useState(() => {
        return !!inputs.isPersistent;
    });
    // dirty para potenciaBomba: si la oportunidad viene de BD, respetar el valor guardado
    // y no auto-sobrescribirlo cuando dbModels se cargue async.
    const [dirtyPotenciaBomba, setDirtyPotenciaBomba] = useState(() => {
        return !!inputs.isPersistent;
    });

    // Actualizar Eficiencia si cambia la zona o el emisor
    useEffect(() => {
        const modelId = inputs.aerothermiaModel;
        if (!modelId || modelId === 'custom') return;

        let selectedModel = dbModels.find(m => String(m.id) === String(modelId));
        if (!selectedModel) selectedModel = AEROTHERMIA_MODELS.find(m => m.id === modelId);

        if (selectedModel) {
            const temp = inputs.emitterType === 'radiadores_convencionales' ? 55 : (inputs.emitterType === 'radiadores_baja_temp' ? 45 : 35);
            // El clima del SCOP elegido en una hibridación (null = el de la zona).
            const clima = climaScopForzado(inputs);
            const newScop = getScopFromModel(selectedModel, inputs.zona, temp, 'ficha', clima);
            const power = parseFloat(selectedModel.potencia_calefaccion) || parseFloat(selectedModel.potencia_nominal_35) || 0;

            const updates = {};
            // La temporada de la que sale el SCOP viaja con él: el Cb de la RES093 usa
            // las horas equivalentes de esa misma temporada, y el expediente la hereda.
            const newSeason = getScopSeason(selectedModel, inputs.zona, temp, 'ficha', clima);
            if (newSeason !== inputs.scopTemporada) updates.scopTemporada = newSeason;
            if (!dirtyScopHeating && newScop !== inputs.scopHeating) updates.scopHeating = newScop;
            if (!dirtyPotenciaBomba && power > 0 && power !== inputs.potenciaBomba) updates.potenciaBomba = power;

            // Gestionar SCOP ACS
            if (!dirtyScopAcs) {
                if (!inputs.changeAcs) {
                    // ACS Integrado: usar el mismo modelo
                    const newScopAcs = getScopAcsFromModel(selectedModel, inputs.zona, 'ficha', clima);
                    if (newScopAcs !== inputs.scopAcs) updates.scopAcs = newScopAcs;
                } else {
                    // ACS Dedicado: usar el modelo de ACS específico
                    const modelIdAcs = inputs.aerothermiaModelAcs;
                    if (modelIdAcs && modelIdAcs !== 'custom') {
                        const selectedModelAcs = dbModels.find(m => String(m.id) === String(modelIdAcs));
                        if (selectedModelAcs) {
                            const newScopAcs = getScopAcsFromModel(selectedModelAcs, inputs.zona, 'ficha', clima);
                            if (newScopAcs !== inputs.scopAcs) updates.scopAcs = newScopAcs;
                        }
                    }
                }
            }

            if (Object.keys(updates).length > 0) {
                onInputChange(prev => ({ ...prev, ...updates }));
            }
        }
    }, [inputs.zona, inputs.emitterType, inputs.aerothermiaModel, inputs.aerothermiaModelAcs, inputs.changeAcs, dbModels, inputs.hibridacion, inputs.scopClima, dirtyScopHeating, dirtyScopAcs, dirtyPotenciaBomba]);

    // ── Clima del SCOP en una HIBRIDACIÓN (botón «Clima del SCOP») ───────────────
    // Cambiar de clima es una decisión EXPLÍCITA: los SCOP se vuelven a sacar del
    // catálogo aunque se hubieran tocado a mano (el efecto de arriba respeta lo
    // tecleado y no los movería en una oportunidad ya guardada). También al apagar la
    // hibridación con el medio elegido: sin hibridación vuelve lo de siempre. No se
    // dispara al abrir la oportunidad (ref con el valor de partida).
    const climaForzado = climaScopForzado(inputs);
    const climaPrevio = useRef(climaForzado);
    useEffect(() => {
        if (climaPrevio.current === climaForzado) return;
        climaPrevio.current = climaForzado;
        const modelo = dbModels.find(m => String(m.id) === String(inputs.aerothermiaModel));
        if (!modelo) return;
        const idAcs = inputs.changeAcs ? inputs.aerothermiaModelAcs : inputs.aerothermiaModel;
        const modeloAcs = dbModels.find(m => String(m.id) === String(idAcs)) || null;
        const temp = inputs.emitterType === 'radiadores_convencionales' ? 55 : (inputs.emitterType === 'radiadores_baja_temp' ? 45 : 35);
        const s = scopsParaClima({ modelo, modeloAcs, zona: inputs.zona, temp, clima: climaForzado });
        onInputChange(prev => ({
            ...prev,
            scopHeating: s.scopHeating,
            scopTemporada: s.scopTemporada,
            ...(s.scopAcs != null ? { scopAcs: s.scopAcs } : {}),
        }));
    }, [climaForzado]); // eslint-disable-line react-hooks/exhaustive-deps
    const [isPriceLocked, setIsPriceLocked] = useState(true);

    // Estado local para el filtro de marcas
    const [selectedMarca, setSelectedMarca] = useState('');

    // Estado local para el filtro de marcas de ACS
    const [selectedMarcaAcs, setSelectedMarcaAcs] = useState('');

    // Sincronizar marca seleccionada con el modelo inicial si existe
    useEffect(() => {
        if (inputs.aerothermiaModel && inputs.aerothermiaModel !== 'custom' && !selectedMarca) {
            const currentModel = dbModels.find(m => String(m.id) === String(inputs.aerothermiaModel)) || 
                               AEROTHERMIA_MODELS.find(m => m.id === inputs.aerothermiaModel);
            if (currentModel) {
                setSelectedMarca(currentModel.marca || 'GENÉRICO');
            }
        }
        
        if (inputs.aerothermiaModelAcs && inputs.aerothermiaModelAcs !== 'custom' && !selectedMarcaAcs) {
            const currentModelAcs = dbModels.find(m => String(m.id) === String(inputs.aerothermiaModelAcs));
            if (currentModelAcs) {
                setSelectedMarcaAcs(currentModelAcs.marca);
            }
        }
    }, [inputs.aerothermiaModel, inputs.aerothermiaModelAcs, dbModels]);

    // Estados para dropdowns de marcas
    const [isBrandDropdownOpen, setIsBrandDropdownOpen] = useState(false);
    const [brandSearchTerm, setBrandSearchTerm] = useState('');
    const brandRef = React.useRef(null);

    const [isBrandAcsDropdownOpen, setIsBrandAcsDropdownOpen] = useState(false);
    const [brandAcsSearchTerm, setBrandAcsSearchTerm] = useState('');
    const brandAcsRef = React.useRef(null);

    // Popup SCOP para marca personalizada
    const [showScopPopup, setShowScopPopup] = useState(false);
    const [showScopAcsPopup, setShowScopAcsPopup] = useState(false);
    const CUSTOM_MARCA = '__OTRA__';

    // Cerrar dropdowns al hacer click fuera
    useEffect(() => {
        function handleClickOutside(event) {
            if (brandRef.current && !brandRef.current.contains(event.target)) {
                setIsBrandDropdownOpen(false);
            }
            if (brandAcsRef.current && !brandAcsRef.current.contains(event.target)) {
                setIsBrandAcsDropdownOpen(false);
            }
        }
        if (isBrandDropdownOpen || isBrandAcsDropdownOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, [isBrandDropdownOpen, isBrandAcsDropdownOpen]);

    // Extraer marcas únicas con su logo (usamos Map para preservar logos y unicidad)
    const marcasDisponibles = React.useMemo(() => {
        const brandsMap = new Map();
        
        // De la base de datos
        dbModels.forEach(m => {
            if (m.marca && !brandsMap.has(m.marca)) {
                brandsMap.set(m.marca, m.logo_marca);
            }
        });
        
        // Genéricos
        if (!brandsMap.has('GENÉRICO')) {
            brandsMap.set('GENÉRICO', null);
        }
        
        // Convertir a lista y ordenar
        return Array.from(brandsMap.entries())
            .map(([nombre, logo]) => ({ nombre, logo }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre));
    }, [dbModels]);

    // Marcas específicamente para ACS
    const marcasAcsDisponibles = React.useMemo(() => {
        const brandsMap = new Map();
        dbModels.forEach(m => {
            // Qué equipo puede dar ACS lo decide `produceAcs` (logic/acsCatalogo.js),
            // la MISMA función que filtra el desplegable del expediente. Este criterio
            // estaba escrito aquí aparte y admitía equipos con depósito pero sin ningún
            // dato de ACS, cuyo SCOP acaba cayendo al 3,0 por defecto de
            // `getScopAcsFromModel`. Dos criterios para lo mismo acaban ofreciendo
            // cosas distintas en la propuesta y en el expediente.
            if (m.marca && produceAcs(m, inputs.zona) && !brandsMap.has(m.marca)) {
                brandsMap.set(m.marca, m.logo_marca);
            }
        });
        return Array.from(brandsMap.entries())
            .map(([nombre, logo]) => ({ nombre, logo }))
            .sort((a, b) => a.nombre.localeCompare(b.nombre));
    }, [dbModels, inputs.zona]);

    const filteredMarcas = marcasDisponibles.filter(m =>
        norm(m.nombre).includes(norm(brandSearchTerm))
    );

    const filteredMarcasAcs = marcasAcsDisponibles.filter(m =>
        norm(m.nombre).includes(norm(brandAcsSearchTerm))
    );

    const activeBrandLogo = marcasDisponibles.find(m => m.nombre === selectedMarca)?.logo;
    const activeBrandAcsLogo = marcasAcsDisponibles.find(m => m.nombre === selectedMarcaAcs)?.logo;

    // ── Leer la placa del equipo ya instalado ────────────────────────────────
    // Con la etiqueta delante, reconocer el equipo entre los 490 del catálogo es
    // inmediato; a ojo es imposible. Solo lo ve el STAFF: detrás hay una llamada
    // de pago a un LLM, y la ruta lo repite (`staffOnly`).
    const [leyendoPlaca, setLeyendoPlaca] = useState(false);

    /**
     * Aplica el equipo que dice la placa.
     *
     * REGLA — se aplica por el MISMO camino que elegirlo a mano: se fija la marca
     * y se selecciona el modelo, y de ahí el SCOP sale de `getScopFromModel` como
     * en el desplegable. Si esto calculara su propio SCOP, un equipo entrado por
     * la placa y otro elegido a dedo darían números distintos.
     */
    const aplicarModeloLeido = (modelo, unidades) => {
        if (!modelo?.id) return;
        setSelectedMarca(modelo.marca || '');

        const emisor = inputs.emitterType || 'radiadores_convencionales';
        const temp = emisor === 'radiadores_convencionales' ? 55 : (emisor === 'radiadores_baja_temp' ? 45 : 35);
        const enCatalogo = dbModels.find(m => String(m.id) === String(modelo.id)) || modelo;

        setDirtyScopHeating(false);
        setDirtyScopAcs(false);
        setDirtyPotenciaBomba(false);
        setShowScopPopup(false);

        onInputChange(prev => ({
            ...prev,
            aerothermiaModel: String(modelo.id),
            customModelName: '',
            scopHeating: getScopFromModel(enCatalogo, prev.zona, temp, 'ficha', climaScopForzado(prev)),
            scopTemporada: getScopSeason(enCatalogo, prev.zona, temp, 'ficha', climaScopForzado(prev)),
            scopAcs: getScopAcsFromModel(enCatalogo, prev.zona, 'ficha', climaScopForzado(prev)),
            potenciaBomba: enCatalogo.potencia_calefaccion || prev.potenciaBomba || 0,
            // La lectura se guarda con la oportunidad para que el EXPEDIENTE nazca
            // con el nº de serie —el dato que imprimen el CIFO, el Anexo I y la
            // memoria RITE, y que hoy se teclea a mano mirando la foto—. Solo
            // metadatos: la foto no se guarda en ninguna parte (regla 21).
            placa_ocr: {
                at: new Date().toISOString(),
                exterior: unidades?.exterior || null,
                interior: unidades?.interior || null,
            },
        }));
        setLeyendoPlaca(false);
    };

    // ── Los equipos que se OFRECEN, con la referencia de su placa a la vista ──
    // Cómo se nombra cada uno es fuente única (logic/aerotermiaOpciones.js): el
    // mismo equipo tiene que leerse igual aquí y en el expediente.
    const modelOptionsCal = React.useMemo(
        () => dbModels.filter(m => m.marca === selectedMarca).map(opcionDeEquipo),
        [dbModels, selectedMarca]
    );

    // En ACS solo se ofrece lo que puede justificar un SCOP_dhw (`produceAcs`),
    // pero lo YA guardado no se esconde nunca aunque el filtro lo dejara fuera:
    // el desplegable se quedaría en blanco y el siguiente guardado borraría un
    // equipo que alguien eligió. Mismo criterio que el expediente.
    const modelOptionsAcs = React.useMemo(() => {
        const ofrecidos = dbModels.filter(m => m.marca === selectedMarcaAcs && produceAcs(m, inputs.zona));
        const elegido = inputs.aerothermiaModelAcs && inputs.aerothermiaModelAcs !== 'custom'
            ? dbModels.find(m => String(m.id) === String(inputs.aerothermiaModelAcs))
            : null;
        const lista = (elegido && !ofrecidos.some(m => String(m.id) === String(elegido.id)))
            ? [elegido, ...ofrecidos]
            : ofrecidos;
        return lista.map(opcionDeEquipo);
    }, [dbModels, selectedMarcaAcs, inputs.zona, inputs.aerothermiaModelAcs]);


    useEffect(() => {
        if (!inputs.anio) return;

        const defaultsU = getUByYear(inputs.anio, inputs.zona, inputs);
        const defaultsVentanaAch = getVentanaYACHByYear(inputs.anio, inputs.zona);
        let updates = {};

        // Actualizar valores si no han sido editados manualmente (dirty)
        // O si el valor actual no coincide con el del año (para permitir el reset automático)
        if (!dirtyUWall && inputs.uMuro !== defaultsU.wall) {
            updates.uMuro = defaultsU.wall;
        }
        if (!dirtyURoof && inputs.uCubierta !== defaultsU.roof) {
            updates.uCubierta = defaultsU.roof;
        }
        if (!dirtyVentana && inputs.ventanaU !== defaultsVentanaAch.ventanaU) {
            updates.ventanaU = defaultsVentanaAch.ventanaU;
        }
        if (!dirtyAch && inputs.ach !== defaultsVentanaAch.ach) {
            updates.ach = defaultsVentanaAch.ach;
        }

        if (Object.keys(updates).length > 0) {
            onInputChange(prev => ({ ...prev, ...updates }));
        }
    }, [inputs.anio, inputs.zona, dirtyUWall, dirtyURoof, dirtyVentana, dirtyAch, inputs.uMuro, inputs.uCubierta, inputs.ventanaU, inputs.ach]);

    const handleTypeChange = (t) => {
        const defs = TYPE_DEFAULTS[t];
        onInputChange(prev => {
            const updates = {
                tipo: t,
                gla: defs.defaultGla
            };

            if (t === 'unifamiliar') {
                updates.fachadas = 4;
                updates.sueloTipo = 'terreno';
            } else if (t === 'hilera') {
                updates.fachadas = 2;
                updates.sueloTipo = 'terreno';
            } else if (t === 'piso') {
                updates.fachadas = 1;
                if (prev.subtipo === 'bajo') updates.sueloTipo = 'garaje';
                else updates.sueloTipo = 'vivienda';
            }
            return { ...prev, ...updates };
        });
    };

    const handleChange = (field, value) => {
        onInputChange(prev => {
            const updates = { [field]: value };

            // If user manually changes province, auto-detect the climate zone
            if (field === 'provincia' && PROVINCE_CLIMATE_MAP[value]) {
                updates.zona = PROVINCE_CLIMATE_MAP[value].zone;
            }

            return { ...prev, ...updates };
        });
    };

    // Smart handler para permitir punto y coma en decimales sin "cosas raras"
    const handleSmartNumberChange = (field, rawValue) => {
        // Si está vacío, limpiar
        if (rawValue === '' || rawValue === null || rawValue === undefined) {
            onInputChange(prev => ({ ...prev, [field]: '' }));
            return;
        }

        const valStr = String(rawValue);

        // Si el usuario está en medio de escribir un decimal (termina en ',' o '.'),
        // guardar como string para que formatDisplay lo muestre con la coma al final
        if (valStr.endsWith(',') || valStr.endsWith('.')) {
            // Normalizamos a coma al final (siempre mostramos coma en ES)
            const normalized = valStr.slice(0, -1) + ',';
            onInputChange(prev => ({ ...prev, [field]: normalized }));
            return;
        }

        // Parsear el valor a número JS real
        let parseStr = valStr;
        if (parseStr.includes(',')) {
            // Coma = decimal, puntos = miles
            parseStr = parseStr.replace(/\./g, '').replace(',', '.');
        } else {
            const dotCount = (parseStr.match(/\./g) || []).length;
            if (dotCount > 1) {
                parseStr = parseStr.replace(/\./g, '');
            } else if (dotCount === 1) {
                const parts = parseStr.split('.');
                if (parts[1] && parts[1].length === 3) {
                    parseStr = parseStr.replace('.', '');
                }
            }
        }

        // Validar que sea numérico
        if (!/^\d*\.?\d*$/.test(parseStr)) return;

        const num = parseFloat(parseStr);
        onInputChange(prev => ({ ...prev, [field]: isNaN(num) ? '' : num }));
    };

    const toggleIVA = (checked) => {
        // Aplica/quita IVA (x1.21) tanto al presupuesto de aerotermia como al de fotovoltaica
        const convert = (val) => {
            const current = parseFloat(val) || 0;
            const next = checked ? current * 1.21 : current / 1.21;
            return parseFloat(next.toFixed(2)); // Redondear a 2 decimales para evitar 1209.999999
        };
        onInputChange(prev => ({
            ...prev,
            includeIVA: checked,
            presupuesto: convert(prev.presupuesto),
            presupuestoFotovoltaica: convert(prev.presupuestoFotovoltaica)
        }));
    };

    // ── Sector y ficha ────────────────────────────────────────────────────────
    // El sector lo declara quien simula (la calculadora nació residencial, así que
    // ése es el valor por defecto) y de él sale la ficha, con el MISMO criterio que
    // aplica el backend al guardar la oportunidad.
    const sectorActual = inputs.sector || SECTORES.RESIDENCIAL;
    const esTerciario = sectorActual === SECTORES.TERCIARIO;
    const fichaActual = fichaDesdeInputs(inputs);

    // ── Objeto de la actuación: vivienda o EDIFICIO completo ────────────────
    // Un bloque con caldera centralizada es la MISMA ficha RES060 ("sustitución de la
    // caldera de combustión en un EDIFICIO de uso residencial privado […] para
    // calefacción Y/O agua caliente sanitaria"), pero la demanda y la superficie salen
    // del certificado del edificio y la actuación puede alcanzar solo el ACS.
    const bloque = esBloque(inputs);
    const ceeBaseForm = inputs.xmlDemandDataFinal?.demandaCalefaccion ? inputs.xmlDemandDataFinal : (xmlDemandData || inputs.xmlDemandData || null);
    const supCeeForm = parseFloat(ceeBaseForm?.superficieHabitable) || parseFloat(inputs.manualSuperficie) || 0;
    // La MISMA resolución que aplica el cálculo (y que el expediente): enseñar aquí una
    // cifra calculada de otra manera sería enseñar una que luego no sale en la propuesta.
    const dacsForm = bloque
        ? resolveDacs(
            {
                acs_method: inputs.acsMethod === ACS_METHOD.CTE ? ACS_METHOD.XML : inputs.acsMethod,
                dacs_manual: inputs.dacsManual,
                // Los dos certificados: la demanda de ACS manda la del INICIAL
                // (`baseAcs`), igual que en el cálculo y en el expediente.
                cee_inicial: xmlDemandData || inputs.xmlDemandData || null,
                cee_final: inputs.xmlDemandDataFinal || null,
            },
            { demandaACS: ceeBaseForm?.demandaACS, superficieHabitable: supCeeForm },
          )
        : null;
    const avisoCeeTipo = avisoTipoEdificio(inputs, ceeBaseForm);
    const tipoCeeDeclarado = etiquetaTipoEdificio(ceeBaseForm?.tipoEdificio);

    const marcarObjeto = (tipoObjeto) => onInputChange(prev => ({
        ...prev,
        tipoInmueble: tipoObjeto,
        ...(tipoObjeto === TIPO_INMUEBLE.BLOQUE ? {
            // La RES080 es rehabilitación de la envolvente de una vivienda: no es lo que
            // se está simulando aquí, y dejarla activa mezclaría dos fichas.
            isReforma: false,
            reformaType: 'none',
            // La demanda de un edificio NO se estima por envolvente: la da su certificado.
            demandMode: 'manual',
            // La fórmula del CTE por habitaciones describe UNA vivienda.
            acsMethod: prev.acsMethod === ACS_METHOD.MANUAL ? ACS_METHOD.MANUAL : ACS_METHOD.XML,
            // La obra es de la comunidad: nunca es un piso con participación parcial.
            tipo: 'unifamiliar',
            participation: 100,
        } : {
            // Al volver a VIVIENDA se sueltan las dos decisiones que solo tienen sentido
            // en un edificio; lo demás (superficie, CEE cargado) se conserva.
            changeHeating: true,
            numViviendas: 0,
        }),
    }));

    return (
        <>
        <SectionCard className="h-full">
            {/* SECTOR — su propia fila, ANTES del título.
                Primero se dice de qué edificio es y luego se ajustan los parámetros:
                el sector decide la ficha, y la ficha decide la fórmula del ahorro.
                No va dentro del encabezado a propósito: ahí es `justify-between` y
                la tarjeta mide ~589px, así que estos tres controles dejaban el
                título en 115px y lo partían en tres líneas.
                Solo lo ve el STAFF: un partner no elige sector. */}
            {showBrokergy && (
                <div className="flex flex-wrap items-center gap-2 mb-4 p-1.5 border border-white/5 bg-slate-900/50 rounded-xl shadow-inner">
                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-500 px-2">Sector</span>
                    {[
                        { id: SECTORES.RESIDENCIAL, label: 'Residencial', title: 'Vivienda — RES060 · RES093 · RES080' },
                        { id: SECTORES.TERCIARIO, label: 'Terciario', title: 'Hoteles, residencias, gimnasios, centros educativos, oficinas… — TER100 · TER173' },
                    ].map(opt => (
                        <button
                            key={opt.id}
                            type="button"
                            title={opt.title}
                            onClick={() => onInputChange(prev => ({
                                ...prev,
                                sector: opt.id,
                                ...(opt.id === SECTORES.TERCIARIO ? { isReforma: false, reformaType: 'none' } : {}),
                            }))}
                            className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors border ${
                                sectorActual === opt.id
                                    ? 'bg-white/10 border-white/20 text-white'
                                    : 'bg-transparent border-transparent text-slate-500 hover:text-white'
                            }`}
                        >
                            {opt.label}
                        </button>
                    ))}
                    {/* OBJETO de la actuación. Solo en residencial: en terciario el
                        edificio completo ya es lo normal (TER100) y su alcance y su
                        D_ACS se piden en su propio bloque. */}
                    {!esTerciario && (
                        <>
                            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500 px-2 border-l border-white/10">Objeto</span>
                            {[
                                { id: TIPO_INMUEBLE.VIVIENDA, label: 'Vivienda', title: 'Una vivienda: unifamiliar o piso' },
                                { id: TIPO_INMUEBLE.BLOQUE, label: 'Edificio completo', title: 'Bloque de viviendas con instalación centralizada — un solo CAE para la comunidad de propietarios' },
                            ].map(opt => (
                                <button
                                    key={opt.id}
                                    type="button"
                                    title={opt.title}
                                    onClick={() => marcarObjeto(opt.id)}
                                    className={`px-3 py-1.5 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors border ${
                                        (bloque ? TIPO_INMUEBLE.BLOQUE : TIPO_INMUEBLE.VIVIENDA) === opt.id
                                            ? 'bg-white/10 border-white/20 text-white'
                                            : 'bg-transparent border-transparent text-slate-500 hover:text-white'
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </>
                    )}
                    <span className="ml-auto flex items-center gap-2 pr-1">
                        <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">Ficha</span>
                        <span
                            title="Ficha que se aplicará al guardar la oportunidad. Sale del sector + hibridación + reforma."
                            className={`px-2 py-1 rounded text-[10px] font-black tracking-wider border ${fichaColor(fichaActual).badge}`}
                        >
                            {fichaActual}
                        </span>
                    </span>
                </div>
            )}

            {/* EDIFICIO COMPLETO — lo que un bloque tiene y una vivienda no.
                Va ARRIBA, pegado al conmutador que acaba de marcarse, porque decide de
                dónde sale la demanda: con la calefacción fuera del alcance, la mitad de
                los campos de más abajo (envolvente, fachadas, patios) dejan de pintar
                nada en el resultado y no puede descubrirse al final. */}
            {bloque && verSec('vivienda') && (
                <div className="animate-scale-in p-4 mb-5 bg-amber-500/5 border border-amber-500/20 rounded-2xl space-y-4">
                    <div className="flex items-center justify-between flex-wrap gap-2">
                        <Label className="text-[9px] text-amber-400/80 font-black uppercase tracking-widest">
                            Edificio completo · comunidad de propietarios
                        </Label>
                        <div className="flex items-center gap-3">
                            <span className="text-[9px] text-slate-500 uppercase tracking-wider">
                                RES060 · "caldera de combustión en un edificio […] para calefacción y/o ACS"
                            </span>
                            {/* Salida del modo bloque SIEMPRE a la vista: el conmutador
                                Vivienda/Edificio vive en la fila del sector, que solo ve un
                                ADMIN — un TRABAJADOR que llegue aquí por error se quedaría
                                encerrado en una simulación de edificio. */}
                            <button
                                type="button"
                                onClick={() => marcarObjeto(TIPO_INMUEBLE.VIVIENDA)}
                                className="text-[9px] font-black uppercase tracking-wider text-slate-500 hover:text-white underline underline-offset-2 transition-colors"
                                title="Volver a simular una sola vivienda"
                            >
                                Es una sola vivienda
                            </button>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-end gap-4">
                        <div>
                            <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Viviendas del edificio</Label>
                            <Input
                                type="number"
                                // Lee `numOwners`, que es el campo que de verdad usa el cálculo y
                                // que también se edita en Datos Económicos: leyendo `numViviendas`
                                // los dos controles del MISMO dato podrían enseñar cifras distintas.
                                value={inputs.numOwners > 1 ? inputs.numOwners : (inputs.numViviendas || '')}
                                onChange={e => {
                                    const v = e.target.value;
                                    // El nº de viviendas ES el nº de propietarios entre los que se
                                    // reparte la deducción del IRPF.
                                    onInputChange(prev => ({ ...prev, numViviendas: v, numOwners: parseInt(v, 10) || 1 }));
                                }}
                                placeholder="85"
                                className="w-28 text-xs"
                            />
                        </div>
                        <div className="text-[11px] text-slate-400 leading-relaxed">
                            <span className="block">
                                Superficie útil del certificado:{' '}
                                <strong className="text-white">{supCeeForm > 0 ? `${supCeeForm.toLocaleString('es-ES')} m²` : '—'}</strong>
                            </span>
                            {tipoCeeDeclarado && (
                                <span className="block text-slate-500">El CEE cargado declara: {tipoCeeDeclarado}</span>
                            )}
                        </div>
                    </div>

                    {/* ALCANCE. En una vivienda no es una pregunta — la actuación ES cambiar
                        la caldera —; en un bloque la centralizada puede dar solo el ACS. */}
                    <div className="space-y-2 pt-1 border-t border-white/5">
                        <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Qué da la caldera centralizada que se sustituye</Label>
                        <label className="flex items-center gap-3 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={inputs.changeHeating !== false}
                                onChange={e => handleChange('changeHeating', e.target.checked)}
                                className="w-4 h-4 accent-amber-500"
                            />
                            <span className="text-xs font-bold text-slate-300">Calefacción</span>
                            <span className="text-[10px] text-slate-500">— desmárcalo si cada vivienda tiene la suya</span>
                        </label>
                        <label className="flex items-center gap-3 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={!!inputs.changeAcs}
                                onChange={e => handleChange('changeAcs', e.target.checked)}
                                className="w-4 h-4 accent-amber-500"
                            />
                            <span className="text-xs font-bold text-slate-300">Agua caliente sanitaria (ACS)</span>
                        </label>
                        {inputs.changeHeating === false && !inputs.changeAcs && (
                            <p className="text-[11px] text-red-400/90 font-bold">
                                Sin calefacción ni ACS en el alcance no hay actuación que certificar: el ahorro sale 0.
                            </p>
                        )}
                    </div>

                    {/* D_ACS — el MISMO criterio que el expediente (demandaAcs.js). El modo
                        CTE no se ofrece: su fórmula es por dormitorios de UNA vivienda. */}
                    {inputs.changeAcs && (
                        <div className="space-y-2 pt-1 border-t border-white/5">
                            <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Demanda anual de ACS del edificio (D<sub>ACS</sub>)</Label>
                            <div className="flex flex-wrap items-center gap-2">
                                {[
                                    { id: ACS_METHOD.XML, label: 'Del CEE', title: 'Del certificado del edificio: demanda de ACS (kWh/m²·año) × superficie útil' },
                                    { id: ACS_METHOD.MANUAL, label: 'A mano', title: 'kWh/año del proyecto o de la memoria de la instalación' },
                                ].map(opt => (
                                    <button
                                        key={opt.id}
                                        type="button"
                                        title={opt.title}
                                        onClick={() => handleChange('acsMethod', opt.id)}
                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
                                            (inputs.acsMethod === ACS_METHOD.MANUAL ? ACS_METHOD.MANUAL : ACS_METHOD.XML) === opt.id
                                                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                                                : 'bg-slate-900/40 border-slate-700/50 text-slate-500 hover:text-white'
                                        }`}
                                    >
                                        {opt.label}
                                    </button>
                                ))}
                                {inputs.acsMethod === ACS_METHOD.MANUAL && (
                                    <Input
                                        type="number"
                                        value={inputs.dacsManual || ''}
                                        onChange={e => handleChange('dacsManual', e.target.value)}
                                        placeholder="kWh/año"
                                        className="w-32 text-xs"
                                    />
                                )}
                                {dacsForm?.value > 0 && (
                                    <span className="text-[11px] text-emerald-300 font-bold">
                                        = {Math.round(dacsForm.value).toLocaleString('es-ES')} kWh/año
                                        {dacsForm.mode === ACS_METHOD.XML && dacsForm.dacsPorM2 > 0 && (
                                            <span className="text-slate-500 font-normal">
                                                {' '}({dacsForm.dacsPorM2.toLocaleString('es-ES')} kWh/m²·año × {supCeeForm.toLocaleString('es-ES')} m²)
                                            </span>
                                        )}
                                    </span>
                                )}
                            </div>
                            {inputs.acsMethod !== ACS_METHOD.MANUAL && !(dacsForm?.value > 0) && (
                                <p className="text-[11px] text-amber-400/90">
                                    Carga el <strong>.xml</strong> del certificado del edificio: la demanda de ACS solo está ahí
                                    (el PDF del CEE no la imprime, así que el lector de PDF no puede sacarla). Sin ella, el ahorro de ACS sale 0.
                                </p>
                            )}
                        </div>
                    )}

                    {/* Que el certificado sea de otra cosa no lo decide la app: se avisa. */}
                    {avisoCeeTipo && (
                        <p className="text-[11px] text-red-400/90 font-bold pt-1 border-t border-white/5">{avisoCeeTipo}</p>
                    )}

                    {/* La deducción del 60 % no es automática y la propuesta la presenta como
                        una cifra firme: de qué depende tiene que estar a la vista de quien
                        la envía, no solo en la cabeza de quien la programó. */}
                    {inputs.includeIrpf !== false && (
                        <p className="text-[11px] text-slate-400 leading-relaxed pt-1 border-t border-white/5">
                            <strong className="text-slate-300">Deducción del IRPF al 60 %</strong> (obras en el edificio),
                            repartida entre {parseInt(inputs.numOwners, 10) || 1} propietario{(parseInt(inputs.numOwners, 10) || 1) === 1 ? '' : 's'}.
                            {' '}{IRPF_EDIFICIO_REQUISITO}
                        </p>
                    )}
                </div>
            )}

            {verSec('instala') && (
            <div className={`flex items-center mb-6 ${esPartner ? 'justify-end' : 'justify-between'}`}>
                {/* Del partner, el titular lo pone su tarjeta (`CorregirDatosPartner`). */}
                {!esPartner && (
                    <div>
                        <h2 className="text-2xl font-bold text-white mb-1">Cálculo de Eficiencia</h2>
                        <p className="text-sm text-slate-400">Personaliza los parámetros técnicos</p>
                    </div>
                )}
                {/* Reforma. En TERCIARIO se deshabilita: la RES080 es
                    "rehabilitación profunda de edificios de VIVIENDAS" y no existe en
                    el terciario, así que al marcar Terciario se apaga y el botón se
                    deshabilita — en vez de dejar elegir una combinación imposible. */}
                <div className="flex items-center gap-2 border border-white/5 bg-slate-900/50 rounded-xl p-1 shadow-inner">
                    <button
                        disabled={esTerciario}
                        onClick={() => onInputChange(prev => ({ ...prev, isReforma: !prev.isReforma, reformaType: !prev.isReforma ? 'estimated' : 'none', comparativaReforma: true }))}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-lg border transition-colors ${
                            esTerciario
                                ? 'bg-slate-900 border-slate-800 text-slate-600 cursor-not-allowed'
                                : inputs.isReforma
                                ? 'bg-purple-500/20 border-purple-500/50 text-purple-300 shadow-[0_0_15px_rgba(168,85,247,0.2)]'
                                : 'bg-slate-800 border-slate-700 text-slate-400 hover:text-white hover:border-slate-500'
                        }`}
                        title={esTerciario
                            ? 'La RES080 es rehabilitación profunda de edificios de VIVIENDAS: no aplica en el sector terciario.'
                            : 'Activar o desactivar Reforma Integral (RES080)'}
                    >
                        <svg className="w-5 h-5 flex-shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                        </svg>
                        <span className="text-sm font-semibold">{esPartner && seccion
                            ? (inputs.isReforma ? 'Con reforma (ventanas, aislamiento…)' : 'Añadir reforma (ventanas, aislamiento…)')
                            : (inputs.isReforma ? 'Reforma Activada' : 'Modo Reforma')}</span>
                    </button>
                    
                    {inputs.isReforma && (
                        <label className="flex items-center gap-2 px-3 py-1 cursor-pointer group border-l border-white/10 pl-4 animate-fade-in" title="Mostrar en PDF tabla comparativa vs solo Aerotermia">
                            <div className="relative flex items-center justify-center">
                                <input 
                                    type="checkbox" 
                                    checked={inputs.comparativaReforma !== false} 
                                    onChange={e => onInputChange(prev => ({ ...prev, comparativaReforma: e.target.checked }))} 
                                    className="sr-only"
                                />
                                <div className={`w-8 h-4 rounded-full transition-colors border border-orange-500 ${inputs.comparativaReforma !== false ? 'bg-orange-500' : 'bg-transparent'}`}></div>
                                <div className={`absolute w-3 h-3 rounded-full transition-transform shadow-sm ${inputs.comparativaReforma !== false ? 'bg-white translate-x-2' : 'bg-orange-500 -translate-x-2'}`}></div>
                            </div>
                            <span className={`text-[9px] font-black tracking-widest uppercase transition-colors ${inputs.comparativaReforma !== false ? 'text-cyan-400' : 'text-slate-500'}`}>
                                {esPartner && seccion
                                    ? (inputs.comparativaReforma !== false ? 'Comparar con solo aerotermia' : 'Solo la reforma')
                                    : (inputs.comparativaReforma !== false ? 'Comparativa PDF' : 'Solo Reforma PDF')}
                            </span>
                        </label>
                    )}
                </div>
            </div>
            )}
            {/* ===== TOGGLE MODO DEMANDA: Estimado / Real / Manual ===== */}
            {verSec('vivienda') && (
            <div className="mb-6">
                    <div className="flex bg-slate-900/60 p-1 rounded-xl border border-slate-800/50 shadow-inner">
                        <button
                            onClick={() => onDemandModeChange('estimated')}
                            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all duration-300 ${
                                demandMode === 'estimated'
                                    ? 'bg-gradient-to-r from-cyan-500 to-blue-600 text-white shadow-lg shadow-cyan-500/20'
                                    : 'text-slate-500 hover:text-slate-300'
                            }`}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                            </svg>
                            {esPartner && seccion ? 'Calculado por la casa' : 'Cálculo Estimado'}
                        </button>
                        {/* «Cálculo real»: en RES060 es el modo 'manual' (demanda + superficie del
                            CEE). En REFORMA es UNA pestaña que abre el popup de los dos
                            certificados (CeeRealModal); por debajo queda en 'real' (los dos .xml
                            con energía final) o en 'manual' (tabla de emisiones), según lo
                            que se suba — ceeSeed.seedCalculoRealReforma. */}
                        <button
                            onClick={() => (inputs.isReforma ? setShowCeeReal(true) : onDemandModeChange('manual'))}
                            className={`flex-1 flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg text-[10px] font-black uppercase tracking-widest transition-all duration-300 ${
                                calculoReal
                                    ? 'bg-gradient-to-r from-amber-500 to-orange-600 text-white shadow-lg shadow-amber-500/20'
                                    : 'text-slate-500 hover:text-slate-300'
                            }`}
                        >
                            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                            </svg>
                            {esPartner && seccion ? 'Con su certificado (CEE)' : 'Cálculo Real'}
                        </button>
                    </div>
                    {esPartner && seccion && (
                        <p className="po-sec-ayuda">
                            {calculoReal
                                ? 'Las cuentas salen de la demanda del certificado energético de la vivienda.'
                                : 'Las cuentas salen de la superficie, el año y la zona. Si la vivienda tiene certificado energético, elige «Con su certificado»: el bono sale con sus datos reales.'}
                        </p>
                    )}

                    {/* REFORMA · Cálculo real: qué certificados mandan y por qué vía sale el ahorro. */}
                    {inputs.isReforma && calculoReal && (() => {
                        const { inicial: cIni, final: cFin, propio } = ceesCargadosReforma(inputs);
                        const porEnergiaFinal = demandMode === 'real'
                            && !!inputs.xmlDemandData?.energiaFinalVectores && !!inputs.xmlDemandDataFinal?.energiaFinalVectores;
                        const fila = (rotulo, c, extra) => (
                            <div className="flex items-center justify-between gap-3 text-[11px]">
                                <span className="text-slate-400 font-bold uppercase tracking-widest text-[9px]">{rotulo}</span>
                                <span className={c ? 'text-slate-200 font-bold' : 'text-slate-500'}>
                                    {c ? `${c.source === 'ocr' ? 'PDF/foto (OCR)' : '.xml'}${extra ? ` · ${extra}` : ''}` : 'sin cargar — se estima'}
                                </span>
                            </div>
                        );
                        return (
                            <div className="mt-3 p-4 rounded-xl bg-slate-900/60 border border-amber-500/20 space-y-2">
                                {fila('CEE inicial', cIni, propio ? 'nuestro' : 'aportado por el cliente')}
                                {fila('CEE final', cFin)}
                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-2 border-t border-white/5">
                                    <span className={`text-[10px] font-black uppercase tracking-widest ${porEnergiaFinal ? 'text-emerald-400' : 'text-amber-400'}`}>
                                        {porEnergiaFinal ? 'Ahorro por la energía final de cada .xml' : 'Ahorro por emisiones (tabla)'}
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setShowCeeReal(true)}
                                        className="self-start sm:self-auto text-[10px] font-black text-amber-300 hover:text-amber-200 uppercase tracking-widest"
                                    >
                                        Cambiar certificados
                                    </button>
                                </div>
                            </div>
                        );
                    })()}

                    {/* CÁLCULO REAL en RES060: demanda + superficie del CEE (situación real), unificado
                        en un único modo. Cargando un CEE nuevo se puede sustituir el ya cargado. */}
                    {demandMode === 'manual' && !inputs.isReforma && (
                        <div className="mt-4 p-4 bg-amber-500/5 border border-amber-500/20 rounded-xl animate-fade-in space-y-4">
                            <div className="flex flex-col sm:flex-row sm:items-center gap-4 flex-wrap">
                                <div className="flex items-center gap-2 text-amber-400 text-[10px] font-black uppercase tracking-widest shrink-0">
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                    </svg>
                                    Demanda de calefacción
                                </div>
                                <div className="relative group w-48">
                                    <Input
                                        id="manualDemand"
                                        type="text"
                                        inputMode="decimal"
                                        className="bg-slate-900 border-amber-500/30 h-10 text-[15px] font-mono font-bold text-amber-300 pr-14 focus:border-amber-500/60 transition-all text-center"
                                        placeholder="209,4"
                                        value={formatDisplay(inputs.manualDemand)}
                                        onChange={e => handleSmartNumberChange('manualDemand', e.target.value)}
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[8px] font-black text-amber-500/50 uppercase pointer-events-none text-right flex flex-col items-end leading-tight">
                                        <span>kWh/m²</span>
                                        <span>año</span>
                                    </div>
                                </div>

                                <div className="flex items-center gap-2 text-amber-400 text-[10px] font-black uppercase tracking-widest shrink-0">
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 21V7a1 1 0 011-1h5V3l7 4v14M4 21h16M4 21v-4a1 1 0 011-1h4a1 1 0 011 1v4" />
                                    </svg>
                                    Superficie
                                </div>
                                <div className="relative group w-40">
                                    <Input
                                        id="manualSuperficie"
                                        type="text"
                                        inputMode="decimal"
                                        className="bg-slate-900 border-amber-500/30 h-10 text-[15px] font-mono font-bold text-amber-300 pr-10 focus:border-amber-500/60 transition-all text-center"
                                        placeholder="120"
                                        value={formatDisplay(inputs.manualSuperficie)}
                                        onChange={e => handleSmartNumberChange('manualSuperficie', e.target.value)}
                                    />
                                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[8px] font-black text-amber-500/50 uppercase pointer-events-none">
                                        m²
                                    </div>
                                </div>
                            </div>
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                                <p className="text-[9px] text-slate-500 leading-relaxed">
                                    Demanda y superficie de la situación real (CEE). El cálculo usa SIEMPRE esta superficie, no la estimada. Cárgalo directamente y lo leemos por ti, o edítalos a mano.
                                </p>
                                <button
                                    type="button"
                                    onClick={() => setShowCeeLoad(true)}
                                    className="self-start sm:self-auto shrink-0 flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-black uppercase tracking-widest transition-all active:scale-95"
                                >
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.9A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12" /></svg>
                                    {inputs.cee_previo ? 'Sustituir CEE' : 'Cargar CEE'}
                                </button>
                            </div>
                        </div>
                    )}

                    {/* REGLA 256: el CEE que aportó el cliente, ¿es el CEE inicial del expediente?
                        Marcado, no se le hace otro ni se le piden fachada, patios ni vídeo, sino el
                        registro, el .xml y la etiqueta (propuesta, acuse y checklist). Sin tocarla,
                        decide el criterio automático (`ceeAportadoUsado`). */}
                    {inputs.cee_previo && inputs.cee_previo.origen !== 'brokergy' && !esPartner && (() => {
                        const valido = !!ceeAportadoUsado(inputs);
                        const manual = typeof inputs.cee_aportado_valido === 'boolean';
                        return (
                            <label className={`mt-4 flex items-start gap-3 p-4 rounded-xl border cursor-pointer transition-all ${valido ? 'bg-emerald-500/10 border-emerald-500/40' : 'bg-slate-900/60 border-slate-700'}`}>
                                <input
                                    type="checkbox"
                                    className="mt-0.5 w-4 h-4 accent-emerald-500 shrink-0"
                                    checked={valido}
                                    onChange={e => handleChange('cee_aportado_valido', e.target.checked)}
                                />
                                <span className="flex flex-col gap-1">
                                    <span className={`text-[11px] font-black uppercase tracking-widest ${valido ? 'text-emerald-400' : 'text-slate-300'}`}>
                                        CEE del cliente válido: es el CEE inicial
                                    </span>
                                    <span className="text-[10px] text-slate-500 leading-relaxed">
                                        {valido
                                            ? 'No hacemos otro: al aceptar no se encarga ni se le piden fotos ni vídeo para el CEE, solo el registro, el .xml y la etiqueta (del inicial y del final).'
                                            : 'Hacemos un CEE nuevo: al aceptar se encarga y se le piden las fotos y el vídeo de la vivienda.'}
                                        {!manual && ' (Lo decide la app; márcalo o desmárcalo para fijarlo.)'}
                                    </span>
                                </span>
                            </label>
                        );
                    })()}

                    {/* Con la energía final de los dos .xml no hay combustible que elegir: cada
                        vector viene nombrado y en kWh (calculation.js, metodoForzado 'energia_final'). */}
                    {demandMode === 'real' && inputs.isReforma && inputs.reformaType !== 'none'
                        && !(inputs.xmlDemandData?.energiaFinalVectores && inputs.xmlDemandDataFinal?.energiaFinalVectores) && (
                        <div className="mt-4 p-5 bg-slate-900/80 border border-cyan-500/30 rounded-xl animate-scale-in">
                            <h3 className="text-sm font-bold text-cyan-400 uppercase tracking-wider mb-4 flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z" />
                                </svg>
                                Factores de Paso (Combustibles)
                            </h3>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                                {/* ACS */}
                                <div className="space-y-3 p-3 bg-slate-950/50 rounded-lg border border-slate-800">
                                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest text-center border-b border-slate-800 pb-2">ACS</h4>
                                    <div>
                                        <Label className="text-[10px] text-emerald-400">Combustible Inicial</Label>
                                        <Select value={inputs.combustibleAcsInicial} onChange={e => handleChange('combustibleAcsInicial', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                    <div>
                                        <Label className="text-[10px] text-cyan-400">Combustible Final</Label>
                                        <Select value={inputs.combustibleAcsFinal} onChange={e => handleChange('combustibleAcsFinal', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                </div>
                                {/* Calefacción */}
                                <div className="space-y-3 p-3 bg-slate-950/50 rounded-lg border border-slate-800">
                                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest text-center border-b border-slate-800 pb-2">Calefacción</h4>
                                    <div>
                                        <Label className="text-[10px] text-emerald-400">Combustible Inicial</Label>
                                        <Select value={inputs.combustibleCalefaccionInicial} onChange={e => handleChange('combustibleCalefaccionInicial', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                    <div>
                                        <Label className="text-[10px] text-cyan-400">Combustible Final</Label>
                                        <Select value={inputs.combustibleCalefaccionFinal} onChange={e => handleChange('combustibleCalefaccionFinal', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                </div>
                                {/* Refrigeración */}
                                <div className="space-y-3 p-3 bg-slate-950/50 rounded-lg border border-slate-800">
                                    <h4 className="text-xs font-black text-slate-500 uppercase tracking-widest text-center border-b border-slate-800 pb-2">Refrigeración</h4>
                                    <div>
                                        <Label className="text-[10px] text-emerald-400">Combustible Inicial</Label>
                                        <Select value={inputs.combustibleRefrigeracionInicial} onChange={e => handleChange('combustibleRefrigeracionInicial', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                    <div>
                                        <Label className="text-[10px] text-cyan-400">Combustible Final</Label>
                                        <Select value={inputs.combustibleRefrigeracionFinal} onChange={e => handleChange('combustibleRefrigeracionFinal', e.target.value)} className="text-xs py-1 h-8 mt-1">
                                            {Object.keys(FACTORES_PASO).map(k => <option key={k} value={k}>{k}</option>)}
                                        </Select>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}


                </div>
            )}

            {/* El modal XML fue movido al final del componente para soportar doble carga */}

            {/* SECCIÓN ESTIMACIÓN REFORMA (MANUAL O ESTIMADO) - Mostrar calderas y mejoras si es estimado o manual */}
            {verSec('caldera') && inputs.isReforma && (inputs.reformaType === 'estimated' || demandMode === 'manual') && demandMode !== 'real' && (
                <div className="bg-orange-500/5 border border-orange-500/10 rounded-3xl p-6 mb-8 animate-in fade-in slide-in-from-top-4 duration-500">
                    <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 bg-orange-500/20 rounded-xl flex items-center justify-center border border-orange-500/30">
                                <svg className="w-5 h-5 text-orange-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                </svg>
                            </div>
                            <div>
                                <h4 className="text-sm font-black text-white uppercase tracking-wider">Configuración de Reforma Estimada</h4>
                                <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">Sistemas actuales y mejoras propuestas (RES080)</p>
                            </div>
                        </div>

                        {demandMode === 'manual' && inputs.manualCeeMode !== 'emisiones' && (
                            <div className="flex items-center gap-4 bg-slate-950/40 p-2 pl-4 rounded-2xl border border-white/5 shadow-inner">
                                <div className="flex flex-col">
                                    <div className="flex items-center gap-2 text-amber-400 text-[10px] font-black uppercase tracking-widest mb-1">
                                        <svg className="w-3 h-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                                        </svg>
                                        Demanda de Calefacción (CEE)
                                    </div>
                                    <div className="relative group min-w-[120px]">
                                        <Input
                                            id="manualDemand"
                                            type="text"
                                            inputMode="decimal"
                                            className="bg-slate-900 border-white/10 h-10 text-[15px] font-mono font-bold text-amber-300 pr-12 group-hover:border-amber-500/50 transition-all text-center"
                                            placeholder="209,4"
                                            value={formatDisplay(inputs.manualDemand)}
                                            onChange={e => handleSmartNumberChange('manualDemand', e.target.value)}
                                        />
                                        <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[8px] font-black text-amber-500/40 uppercase pointer-events-none text-right flex flex-col items-end">
                                            <span>kWh/m²</span>
                                            <span>año</span>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* RESUMEN POR EMISIONES (CEE aportado + reforma → siempre por emisiones del CEE) */}
                    {demandMode === 'manual' && (() => {
                        const supIni = inputs.manualSupInicial || inputs.superficieCalefactable || inputs.superficie;
                        const supFin = inputs.manualSupFinal || supIni;
                        const r = calculateRes080FromEmissions({
                            emiAcsIni: inputs.manualEmisionesAcsInicial, emiAcsFin: inputs.manualEmisionesAcsFinal,
                            emiCalIni: inputs.manualEmisionesCalefaccionInicial, emiCalFin: inputs.manualEmisionesCalefaccionFinal,
                            emiRefIni: inputs.manualEmisionesRefrigeracionInicial, emiRefFin: inputs.manualEmisionesRefrigeracionFinal,
                            combAcsInicial: inputs.combustibleAcsInicial, combAcsFinal: inputs.combustibleAcsFinal,
                            combCalefaccionInicial: inputs.combustibleCalefaccionInicial, combCalefaccionFinal: inputs.combustibleCalefaccionFinal,
                            combRefrigeracionInicial: inputs.combustibleRefrigeracionInicial, combRefrigeracionFinal: inputs.combustibleRefrigeracionFinal,
                            superficieInicial: supIni, superficieFinal: supFin
                        });
                        const ahorroMwh = r ? (r.ahorroEnergiaFinalTotal / 1000) : 0;
                        const tieneDatos = ahorroMwh > 0;
                        const mismaSup = String(supIni) === String(supFin);
                        return (
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-5 rounded-2xl bg-gradient-to-r from-orange-500/10 via-orange-500/[0.03] to-transparent border border-orange-500/20">
                                <div className="flex items-center gap-4">
                                    <div className="w-11 h-11 rounded-2xl bg-orange-500/20 border border-orange-500/30 flex items-center justify-center text-orange-300 text-xl">📊</div>
                                    <div>
                                        <p className="text-[11px] font-black text-orange-300 uppercase tracking-widest">Cálculo por emisiones (CEE)</p>
                                        {tieneDatos ? (
                                            <p className="text-[11px] text-slate-300 mt-0.5">
                                                Ahorro <span className="font-mono font-black text-white">{formatDisplay(ahorroMwh.toFixed(2))}</span> MWh/año
                                                <span className="text-slate-500"> · Superficie </span>
                                                {mismaSup ? (
                                                    <><span className="font-mono font-bold text-orange-200">{formatDisplay(supIni) || '—'}</span> m²</>
                                                ) : (
                                                    <><span className="font-mono font-bold text-emerald-300">{formatDisplay(supIni) || '—'}</span><span className="text-slate-500"> → </span><span className="font-mono font-bold text-cyan-300">{formatDisplay(supFin) || '—'}</span> m²</>
                                                )}
                                            </p>
                                        ) : (
                                            <p className="text-[11px] text-slate-500 mt-0.5">Aún sin datos. Abre la tabla e introduce las emisiones del CEE.</p>
                                        )}
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={openEmisionesTable}
                                    className="shrink-0 flex items-center gap-2 px-5 py-3 rounded-xl bg-orange-500 hover:bg-orange-400 text-bkg-deep text-[11px] font-black uppercase tracking-widest shadow-lg shadow-orange-500/20 transition-all active:scale-95"
                                >
                                    <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                                    </svg>
                                    {tieneDatos ? 'Editar tabla' : 'Abrir tabla'}
                                </button>
                            </div>
                        );
                    })()}

                    {(demandMode !== 'manual') && (
                    <div className="space-y-6">
                        {/* Situación Inicial - Fila Superior 3 columnas */}
                        <div>
                            <h5 className="text-[10px] font-black text-orange-400/60 uppercase tracking-[0.2em] mb-4 flex items-center gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-orange-500/50"></span>
                                Situación Inicial
                            </h5>
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                                <div className="space-y-2">
                                    <Label htmlFor="boiler-acs" className={`text-[11px] font-bold ${!inputs.boilerAcsType ? 'text-red-400 underline decoration-red-400/50' : 'text-slate-400'}`}>Caldera ACS *</Label>
                                    <Select
                                        id="boiler-acs"
                                        value={inputs.boilerAcsType}
                                        onChange={e => handleChange('boilerAcsType', e.target.value)}
                                        className={`bg-slate-950/50 border-white/10 h-11 transition-all ${!inputs.boilerAcsType ? 'border-red-500/50 bg-red-500/[0.02]' : ''}`}
                                    >
                                        <option value="">Seleccionar caldera...</option>
                                        <option value="Termo">Termo</option>
                                        <option value="Gasoil">Gasoil</option>
                                        <option value="Gas">Gas</option>
                                        <option value="Carbon">Carbón</option>
                                        <option value="Butano">Butano (GLP)</option>
                                        <option value="Propano">Propano</option>
                                        <option value="BIOMASA">BIOMASA</option>
                                    </Select>
                                    {!inputs.boilerAcsType && (
                                        <p className="text-[9px] text-red-500/70 font-black uppercase tracking-tighter animate-pulse">Obligatorio: Selecciona Termo o Butano</p>
                                    )}
                                </div>

                                <div className="space-y-2">
                                    <Label htmlFor="boiler-heating" className="text-[11px] font-bold text-slate-400">Caldera Calefacción</Label>
                                    <Select
                                        id="boiler-heating"
                                        value={inputs.boilerHeatingType}
                                        onChange={e => handleChange('boilerHeatingType', e.target.value)}
                                        className="bg-slate-950/50 border-white/10 h-11"
                                    >
                                        <option value="No tiene Calefacción">No tiene Calefacción</option>
                                        <option value="Termo">Radiadores eléctricos</option>
                                        <option value="Gasoil">Gasoil</option>
                                        <option value="Gas">Gas</option>
                                        <option value="Carbon">Carbón</option>
                                        <option value="Butano">Butano (GLP)</option>
                                        <option value="Propano">Propano</option>
                                        <option value="BIOMASA">BIOMASA</option>
                                    </Select>
                                </div>

                                {inputs.boilerHeatingType !== 'No tiene Calefacción' && inputs.boilerHeatingType !== 'Termo' && (
                                    <div className="space-y-2">
                                        <Label htmlFor="insulation-state" className="text-[11px] font-bold text-slate-400">Aislamiento de la caldera</Label>
                                        <Select
                                            id="insulation-state"
                                            value={inputs.insulationState}
                                            onChange={e => handleChange('insulationState', e.target.value)}
                                            className="bg-slate-950/50 border-white/10 h-11"
                                        >
                                            <option value="sin_aislamiento">Sin aislamiento</option>
                                            <option value="antigua_mal_aislamiento">Antigua con mal aislamiento</option>
                                            <option value="antigua_aislamiento_medio">Antigua aislamiento medio</option>
                                            <option value="bien_aislada">Bien aislada y mantenida</option>
                                        </Select>
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Mejoras de Envolvente - Fila Inferior 4 columnas */}
                        <div>
                            <h5 className="text-[10px] font-black text-orange-400/60 uppercase tracking-[0.2em] mb-4 flex items-center gap-2">
                                <span className="w-1.5 h-1.5 rounded-full bg-orange-500/50"></span>
                                Mejoras de Envolvente
                            </h5>
                            <div className="bg-slate-950/40 border border-white/5 rounded-2xl p-4 shadow-inner">
                                <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                                    {[
                                        { id: 'reformaVentanas', label: 'Ventanas' },
                                        { id: 'reformaCubierta', label: 'Cubierta' },
                                        { id: 'reformaSuelo', label: 'Suelo' },
                                        { id: 'reformaParedes', label: 'Fachada' }
                                    ].map(item => (
                                        <label key={item.id} className="flex items-center gap-3 cursor-pointer group p-2 rounded-xl hover:bg-white/[0.04] transition-all bg-white/[0.01] border border-white/[0.02]">
                                            <div className="relative flex items-center">
                                                <input 
                                                    type="checkbox" 
                                                    checked={inputs[item.id]}
                                                    onChange={e => handleChange(item.id, e.target.checked)}
                                                    className="peer sr-only"
                                                />
                                                <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white shadow-sm"></div>
                                            </div>
                                            <span className="text-[11px] font-bold text-slate-400 group-hover:text-white transition-colors">{item.label}</span>
                                        </label>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                    )}
                </div>
            )}

            <div className="space-y-4">
                {/* Datos del edificio - COLAPSABLE (oculto en modo REAL) */}
                {/* PESTAÑAS EDIFICIO Y ENVOLVENTE OCULTAS EN MODO MANUAL */}
            {demandMode !== 'manual' && (
                <>
                {verSec('vivienda') && demandMode !== 'real' && inputs.reformaType !== 'onlyReforma' && (
                <div className={`relative rounded-2xl bg-slate-900/40 border border-slate-800/50 ${abiertoEdificio ? 'z-10 overflow-visible' : 'z-0 overflow-hidden'} transition-all duration-300`}>
                    {!seccion && <button
                        onClick={() => onInputChange(prev => ({ ...prev, showBuildingData: !prev.showBuildingData }))}
                        className="w-full p-4 flex flex-col gap-2 hover:bg-slate-800/30 transition-colors text-left"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold text-lime-400 uppercase tracking-wider flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                </svg>
                                Datos del edificio
                            </h3>
                            <div className="flex items-center gap-3">
                                {inputs.showBuildingData ? (
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Cerrar edición</span>
                                ) : (
                                    <span className="text-[10px] font-bold text-orange-500 uppercase tracking-widest">Modificar datos</span>
                                )}
                                <svg
                                    className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${inputs.showBuildingData ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {!inputs.showBuildingData && (
                            <div className="flex flex-wrap gap-2 animate-fade-in">
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium">
                                    {inputs.anio < 1900 ? 'Ant. 1900' : inputs.anio}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium">
                                    Útil: {inputs.superficie} m² | Calef: {inputs.superficieCalefactable} m²
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium capitalize">
                                    {inputs.tipo === 'unifamiliar' ? 'Unifamiliar' : inputs.tipo === 'piso' ? 'Piso' : 'Adosada'}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium uppercase">
                                    Zona {inputs.zona}
                                </span>
                                {/* Con el panel plegado, el chip es lo único que dice que la
                                    vivienda YA genera: es dato del CEE y no puede vivir solo
                                    dentro de un desplegable cerrado. */}
                                {normalizarFotovoltaica(inputs.fotovoltaica).estado === FV.SI && (
                                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-[11px] text-amber-300 font-medium border border-amber-500/30">
                                        ☀️ FV {potenciaTexto(inputs.fotovoltaica) || 'sin potencia'}
                                    </span>
                                )}
                                {/* Lo mismo con los aires: el CEE inicial los declara. */}
                                {normalizarAiresOportunidad(inputs.aires)?.tiene && (
                                    <span className="px-2 py-0.5 rounded bg-sky-500/15 text-[11px] text-sky-300 font-medium border border-sky-500/30">
                                        ❄️ {normalizarAiresOportunidad(inputs.aires).num
                                            ? `${normalizarAiresOportunidad(inputs.aires).num} A/A` : 'A/A'}
                                    </span>
                                )}
                            </div>
                        )}
                    </button>}

                    {abiertoEdificio && (
                        <div className="p-4 pt-0 border-t border-slate-800/30 animate-scale-in">
                            <div className="pt-4 space-y-4">
                                {/* Ubicación y Año - REJILLA 4 COLUMNAS */}
                                <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                                    <div className="md:col-span-2">
                                        <Label htmlFor="provincia">Provincia</Label>
                                        <Select
                                            id="provincia"
                                            value={inputs.provincia || ''}
                                            onChange={e => handleChange('provincia', e.target.value)}
                                        >
                                            <option value="">Seleccionar (Opcional)</option>
                                            {Object.entries(PROVINCE_CLIMATE_MAP)
                                                .sort((a, b) => a[1].name.localeCompare(b[1].name))
                                                .map(([code, data]) => (
                                                    <option key={code} value={code}>{data.name}</option>
                                                ))}
                                        </Select>
                                    </div>
                                    <div>
                                        <Label htmlFor="zona">Zona climática</Label>
                                        <Select
                                            id="zona"
                                            value={inputs.zona}
                                            onChange={e => handleChange('zona', e.target.value)}
                                        >
                                            {['A3', 'A4', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3', 'E1'].map(z => (
                                                <option key={z} value={z}>{z}</option>
                                            ))}
                                        </Select>
                                    </div>
                                    <div>
                                        <Label htmlFor="anio">Año de const.</Label>
                                        <Select
                                            id="anio"
                                            value={inputs.anio < 1900 ? 1899 : inputs.anio}
                                            onChange={e => {
                                                handleChange('anio', parseInt(e.target.value));
                                                // Resetear dirty flags para permitir recalcular transmitancias según el nuevo año
                                                setDirtyUWall(false);
                                                setDirtyURoof(false);
                                                setDirtyVentana(false);
                                                setDirtyAch(false);
                                            }}
                                        >
                                            {Array.from({ length: 2025 - 1900 + 1 }, (_, i) => 2025 - i).map(y => (
                                                <option key={y} value={y}>{y}</option>
                                            ))}
                                            <option value={1899}>Anterior a 1900</option>
                                        </Select>
                                    </div>
                                </div>

                                {/* Placas solares YA instaladas (no las de esta obra).
                                    Es un dato del edificio: viene contestado desde la
                                    captación y viaja al expediente, donde el CEE lo
                                    necesita. No entra en el cálculo. */}
                                {(() => {
                                    const fv = normalizarFotovoltaica(inputs.fotovoltaica);
                                    const setFv = (patch) => handleChange(
                                        'fotovoltaica',
                                        normalizarFotovoltaica({ ...fv, ...patch })
                                    );
                                    return (
                                        <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 space-y-2">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <Label>☀️ Placas solares ya instaladas</Label>
                                                <span className="text-[10px] text-slate-500">{etiquetaFotovoltaica(fv)}</span>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                                {FV_OPCIONES.map(o => (
                                                    <button
                                                        key={o.value}
                                                        type="button"
                                                        onClick={() => setFv({ estado: fv.estado === o.value ? null : o.value })}
                                                        className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold text-left transition-all ${
                                                            fv.estado === o.value
                                                                ? 'bg-amber-500/15 text-amber-300 border-amber-500/50'
                                                                : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-white hover:border-slate-500'
                                                        }`}
                                                    >
                                                        <span className="mr-1">{o.icon}</span>{o.corto}
                                                    </button>
                                                ))}
                                            </div>
                                            {fv.estado === FV.SI && (
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="number"
                                                        min="0"
                                                        step="0.1"
                                                        placeholder="Potencia instalada"
                                                        value={fv.potencia_kwp ?? ''}
                                                        onChange={e => setFv({
                                                            potencia_kwp: e.target.value === ''
                                                                ? null
                                                                : Number(String(e.target.value).replace(',', '.')),
                                                        })}
                                                        className="flex-1 min-w-0 bg-slate-800 border border-slate-700 focus:border-amber-500/60 rounded-lg px-3 py-2 text-white text-sm outline-none"
                                                    />
                                                    <span className="text-slate-400 text-xs font-bold shrink-0">kWp</span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}

                                {/* Aire acondicionado que YA tiene la vivienda: la misma
                                    pregunta que el cuestionario de la aceptación, apuntada
                                    por nosotros. No entra en el cálculo; viaja al
                                    expediente y al CEE inicial (regla 72: se QUEDAN como
                                    equipos de refrigeración existentes). Lo que diga el
                                    cliente al aceptar manda (`conAiresDeOportunidad`). */}
                                {(() => {
                                    const aires = normalizarAiresOportunidad(inputs.aires);
                                    const setAires = (patch) => {
                                        const v = { tiene: aires?.tiene ?? null, num: aires?.num ?? null, ...patch };
                                        handleChange('aires', v.tiene === null ? null : { tiene: v.tiene, num: v.tiene ? v.num : null });
                                    };
                                    const opciones = [
                                        { value: true, icon: '❄️', corto: 'Sí, tiene aire acondicionado' },
                                        { value: false, icon: '🚫', corto: 'No tiene' },
                                    ];
                                    const etiqueta = aires == null ? 'Sin contestar'
                                        : !aires.tiene ? 'No tiene'
                                        : aires.num ? `${aires.num} ${aires.num === 1 ? 'aparato' : 'aparatos'}` : 'Sí · ¿cuántos?';
                                    return (
                                        <div className="rounded-lg border border-slate-800 bg-slate-900/40 p-3 space-y-2">
                                            <div className="flex items-center justify-between gap-2 flex-wrap">
                                                <Label>❄️ Aire acondicionado</Label>
                                                <span className="text-[10px] text-slate-500">{etiqueta}</span>
                                            </div>
                                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                {opciones.map(o => (
                                                    <button
                                                        key={String(o.value)}
                                                        type="button"
                                                        onClick={() => setAires({ tiene: aires?.tiene === o.value ? null : o.value })}
                                                        className={`px-2 py-1.5 rounded-lg border text-[11px] font-bold text-left transition-all ${
                                                            aires?.tiene === o.value
                                                                ? 'bg-sky-500/15 text-sky-300 border-sky-500/50'
                                                                : 'bg-slate-800/50 text-slate-400 border-slate-700 hover:text-white hover:border-slate-500'
                                                        }`}
                                                    >
                                                        <span className="mr-1">{o.icon}</span>{o.corto}
                                                    </button>
                                                ))}
                                            </div>
                                            {aires?.tiene === true && (
                                                <div className="flex items-center gap-2">
                                                    <input
                                                        type="number"
                                                        min="1"
                                                        max={MAX_AIRES}
                                                        step="1"
                                                        placeholder="Nº de aparatos"
                                                        value={aires.num ?? ''}
                                                        onChange={e => setAires({
                                                            num: e.target.value === '' ? null : Math.round(Number(e.target.value)) || null,
                                                        })}
                                                        className="flex-1 min-w-0 bg-slate-800 border border-slate-700 focus:border-sky-500/60 rounded-lg px-3 py-2 text-white text-sm outline-none"
                                                    />
                                                    <span className="text-slate-400 text-xs font-bold shrink-0">aparatos</span>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}

                                {/* Métricas - REJILLA 4 COLUMNAS */}
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div>
                                        <Label htmlFor="superficie">Sup. útil (m²)</Label>
                                        <Input
                                            id="superficie"
                                            type="text"
                                            inputMode="decimal"
                                            min={20}
                                            value={formatDisplay(inputs.superficie)}
                                            onChange={e => {
                                                const val = e.target.value;
                                                handleSmartNumberChange('superficie', val);
                                                if (!inputs.superficieCalefactable || inputs.superficieCalefactable === inputs.superficie) {
                                                    handleSmartNumberChange('superficieCalefactable', val);
                                                }
                                            }}
                                        />
                                    </div>
                                    {/* Con su (i) y su candado: por debajo de la útil, la ayuda
                                        baja y el partner lo confirma (logic/superficieCalefaccion.js). */}
                                    <SuperficieCalefaccion
                                        inputs={inputs}
                                        onInputChange={onInputChange}
                                        onNumero={handleSmartNumberChange}
                                        formatDisplay={formatDisplay}
                                        esPartner={esPartner}
                                        usuario={user}
                                    />
                                    <div>
                                        <Label htmlFor="plantas">Plantas</Label>
                                        <Input
                                            id="plantas"
                                            type="text"
                                            inputMode="decimal"
                                            min={1}
                                            value={inputs.plantas}
                                            onChange={e => handleSmartNumberChange('plantas', e.target.value)}
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="altura">Altura (m)</Label>
                                        <Input
                                            id="altura"
                                            type="text"
                                            inputMode="decimal"
                                            step={0.05}
                                            value={formatDisplay(inputs.altura)}
                                            onChange={e => handleSmartNumberChange('altura', e.target.value)}
                                        />
                                    </div>
                                </div>

                                {/* Tipología - REJILLA COMPACTA */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    <div>
                                        <Label htmlFor="tipo">Tipo de vivienda</Label>
                                        <Select
                                            id="tipo"
                                            value={inputs.tipo}
                                            onChange={e => handleTypeChange(e.target.value)}
                                        >
                                            <option value="unifamiliar">Unifamiliar</option>
                                            <option value="hilera">Adosada en hilera</option>
                                            <option value="piso">Piso / División Horizontal</option>
                                        </Select>
                                    </div>
                                    {inputs.tipo === 'piso' && (
                                        <div>
                                            <Label htmlFor="subtipo">Posición en edificio</Label>
                                            <Select
                                                id="subtipo"
                                                value={inputs.subtipo}
                                                onChange={e => handleChange('subtipo', e.target.value)}
                                            >
                                                <option value="intermedio">Piso intermedio</option>
                                                <option value="atico">Ático (cubierta exp.)</option>
                                                <option value="bajo">Planta baja (local inf.)</option>
                                                <option value="bajo_terreno">Planta baja (terreno)</option>
                                            </Select>
                                        </div>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
                )}

                {demandMode === 'estimated' && !esPartner && !seccion && <Divider />}

                {/* Envolvente térmica - COLAPSABLE (oculto en modo REAL, y al PARTNER:
                    las transmitancias las fija el CEE, no quien da de alta) */}
                {demandMode === 'estimated' && inputs.reformaType !== 'onlyReforma' && !esPartner && !seccion && (
                <div className={`relative rounded-2xl bg-slate-900/40 border border-slate-800/50 ${inputs.showEnvolvente ? 'z-10 overflow-visible' : 'z-0 overflow-hidden'} transition-all duration-300`}>
                    <button
                        onClick={() => onInputChange(prev => ({ ...prev, showEnvolvente: !prev.showEnvolvente }))}
                        className="w-full p-4 flex flex-col gap-2 hover:bg-slate-800/30 transition-colors text-left"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold text-lime-400 uppercase tracking-wider flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 11H5m14 0a2 2 0 012 2v6a2 2 0 01-2 2H5a2 2 0 01-2-2v-6a2 2 0 012-2m14 0V9a2 2 0 00-2-2M5 11V9a2 2 0 012-2m0 0V5a2 2 0 012-2h6a2 2 0 012 2v2M7 7h10" />
                                </svg>
                                Envolvente térmica
                            </h3>
                            <div className="flex items-center gap-3">
                                {inputs.showEnvolvente ? (
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Cerrar edición</span>
                                ) : (
                                    <span className="text-[10px] font-bold text-orange-500 uppercase tracking-widest">Modificar datos</span>
                                )}
                                <svg
                                    className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${inputs.showEnvolvente ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {!inputs.showEnvolvente && (
                            <div className="flex flex-wrap gap-2 animate-fade-in">
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium">
                                    U Muro: {inputs.uMuro}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium">
                                    U Cubierta: {inputs.uCubierta}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium whitespace-nowrap overflow-hidden text-ellipsis max-w-[150px]">
                                    Ventana: {inputs.ventanaU}
                                </span>
                            </div>
                        )}
                    </button>

                    {inputs.showEnvolvente && (
                        <div className="p-4 pt-0 border-t border-slate-800/30 animate-scale-in">
                            <div className="pt-4 space-y-4">
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div>
                                        <Label htmlFor="uMuro">U Muros</Label>
                                        <Input
                                            id="uMuro"
                                            type="text"
                                            inputMode="decimal"
                                            step={0.01}
                                            value={formatDisplay(inputs.uMuro)}
                                            onChange={e => {
                                                handleSmartNumberChange('uMuro', e.target.value);
                                                setDirtyUWall(true);
                                            }}
                                            className={!dirtyUWall ? 'text-cyan-400 font-bold' : ''}
                                        />
                                    </div>
                                    <div>
                                        <Label htmlFor="uCubierta">U Cubierta</Label>
                                        <Input
                                            id="uCubierta"
                                            type="text"
                                            inputMode="decimal"
                                            step={0.01}
                                            value={formatDisplay(inputs.uCubierta)}
                                            onChange={e => {
                                                handleSmartNumberChange('uCubierta', e.target.value);
                                                setDirtyURoof(true);
                                            }}
                                            className={!dirtyURoof ? 'text-cyan-400 font-bold' : ''}
                                        />
                                    </div>
                                    <div className="col-span-1">
                                        <Label htmlFor="ach">ACH</Label>
                                        <Input
                                            id="ach"
                                            type="text"
                                            inputMode="decimal"
                                            step={0.01}
                                            value={formatDisplay(inputs.ach)}
                                            onChange={e => {
                                                handleSmartNumberChange('ach', e.target.value);
                                                setDirtyAch(true);
                                            }}
                                            className={!dirtyAch ? 'text-cyan-400 font-bold' : ''}
                                        />
                                    </div>
                                    <div className="col-span-2 md:col-span-1">
                                        <Label htmlFor="ventana">U Ventana</Label>
                                        <Select
                                            id="ventana"
                                            value={inputs.ventanaU}
                                            onChange={e => {
                                                handleChange('ventanaU', parseFloat(e.target.value));
                                                setDirtyVentana(true);
                                            }}
                                            className={!dirtyVentana ? 'text-cyan-400 font-bold' : ''}
                                        >
                                            <option value="5">U=5.0 (Alum.)</option>
                                            <option value="3">U=3.0 (Dbl. Ant.)</option>
                                            <option value="2">U=2.0 (RPT)</option>
                                            <option value="1.4">U=1.4 (B. Emis.)</option>
                                            <option value="1.1">U=1.1 (Triple)</option>
                                        </Select>
                                    </div>
                                </div>

                                {/* Advanced Section - Integrated and Compacted */}
                                <div className="mt-4 pt-4 border-t border-slate-800/30">
                                    <h4 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-4 flex items-center gap-2">
                                        <svg className="w-3 h-3 text-cyan-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37a1.724 1.724 0 002.572-1.065z" />
                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                        </svg>
                                        Parámetros de cálculo (GEOMETRÍA)
                                    </h4>
                                    
                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                        <div>
                                            <Label htmlFor="gla">% Huecos</Label>
                                            <Input
                                                id="gla"
                                                type="text"
                                                inputMode="decimal"
                                                value={formatDisplay(inputs.gla)}
                                                onChange={e => handleSmartNumberChange('gla', e.target.value)}
                                            />
                                        </div>
                                        <div>
                                            <Label htmlFor="fachadas">Fachadas exp.</Label>
                                            <Input
                                                id="fachadas"
                                                type="number"
                                                min={0}
                                                max={4}
                                                value={inputs.fachadas}
                                                onChange={e => handleChange('fachadas', parseFloat(e.target.value))}
                                            />
                                        </div>
                                        <div>
                                            <Label htmlFor="patios">Patios int.</Label>
                                            <Input
                                                id="patios"
                                                type="number"
                                                min={0}
                                                value={inputs.patios}
                                                onChange={e => handleChange('patios', parseFloat(e.target.value))}
                                            />
                                        </div>
                                        <div>
                                            <Label htmlFor="orientacion">Orientación</Label>
                                            <Select
                                                id="orientacion"
                                                value={inputs.orientacion}
                                                onChange={e => handleChange('orientacion', e.target.value)}
                                            >
                                                {['media', 'N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'].map(o => (
                                                    <option key={o} value={o}>{o === 'media' ? 'Media' : o}</option>
                                                ))}
                                            </Select>
                                        </div>
                                    </div>

                                    <div className="mt-3">
                                        <Label htmlFor="sueloTipo">Tipo de suelo</Label>
                                        <Select
                                            id="sueloTipo"
                                            value={inputs.sueloTipo}
                                            onChange={e => handleChange('sueloTipo', e.target.value)}
                                        >
                                            <option value="terreno">Contacto con terreno</option>
                                            <option value="garaje">Sobre garaje no calefactado</option>
                                            <option value="vivienda">Entre viviendas</option>
                                        </Select>
                                    </div>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
                
                {/* FIN PESTAÑAS EDIFICIO Y ENVOLVENTE */}
                </>
            )}

                {/* Dividers condicionales para un flujo limpio */}
                {!seccion && !(inputs.isReforma && demandMode === 'real') && inputs.reformaType !== 'onlyReforma' && <Divider />}

                {/* Instalaciones y Mejoras - COLAPSABLE */}
                {(verSec('caldera') || verSec('instala')) && inputs.reformaType !== 'onlyReforma' && !(inputs.isReforma && demandMode === 'real') && (
                <div className={`relative rounded-2xl bg-slate-900/40 border border-slate-800/50 ${abiertoInstalaciones ? 'z-10 overflow-visible' : 'z-0 overflow-hidden'} transition-all duration-300`}>
                    {!seccion && <button
                        onClick={() => onInputChange(prev => ({ ...prev, showInstalaciones: !prev.showInstalaciones }))}
                        className="w-full p-4 flex flex-col gap-2 hover:bg-slate-800/30 transition-colors text-left"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold text-lime-400 uppercase tracking-wider flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37a1.724 1.724 0 002.572-1.065z" />
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                                </svg>
                                Instalaciones y Mejoras
                            </h3>
                            <div className="flex items-center gap-3">
                                {inputs.showInstalaciones ? (
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Cerrar edición</span>
                                ) : (
                                    <span className="text-[10px] font-bold text-orange-500 uppercase tracking-widest">Modificar datos</span>
                                )}
                                <svg
                                    className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${inputs.showInstalaciones ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {!inputs.showInstalaciones && (() => {
                            const selectedModelData = dbModels.find(m => String(m.id) === String(inputs.aerothermiaModel)) || 
                                                      AEROTHERMIA_MODELS.find(m => m.id === inputs.aerothermiaModel);
                            
                            const selectedAcsModelData = dbModels.find(m => String(m.id) === String(inputs.aerothermiaModelAcs));

                            const newEquipmentLabel = selectedModelData 
                                ? `${selectedModelData.marca} ${selectedModelData.modelo_comercial || selectedModelData.label || ''}`.trim()
                                : null;
                            
                            const newAcsLabel = (inputs.changeAcs && selectedAcsModelData)
                                ? `ACS: ${selectedAcsModelData.marca} ${selectedAcsModelData.modelo_comercial || selectedAcsModelData.label || ''}`.trim()
                                : null;

                            const existingBoilerLabel = BOILER_EFFICIENCIES.find(b => b.id === inputs.boilerId)?.label || 'Caldera no seleccionada';

                            return (
                                <div className="flex flex-wrap gap-2 animate-fade-in">
                                    {!inputs.isReforma && (
                                        <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium whitespace-nowrap overflow-hidden text-ellipsis max-w-full">
                                            {existingBoilerLabel}
                                        </span>
                                    )}
                                    {newEquipmentLabel && (
                                        <span className="px-2 py-0.5 rounded bg-brand/10 border border-brand/20 text-[11px] text-brand font-black whitespace-nowrap overflow-hidden text-ellipsis max-w-full uppercase">
                                            {newEquipmentLabel}
                                        </span>
                                    )}
                                    {newAcsLabel && (
                                        <span className="px-2 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20 text-[11px] text-cyan-400 font-black whitespace-nowrap overflow-hidden text-ellipsis max-w-full uppercase">
                                            {newAcsLabel}
                                        </span>
                                    )}
                                </div>
                            );
                        })()}
                    </button>}

                    {abiertoInstalaciones && (
                        <div className="p-4 pt-0 border-t border-slate-800/30 animate-scale-in">
                            <div className="pt-4 space-y-4">
                                {/* Calderas y Aerotermia - REJILLA COMPACTA */}
                                {/* LAYOUT MEJORADO - MINIMALISTA Y LIMPIO */}
                                <div className="space-y-6">
                                    {/* Fila 1: Caldera y Emisor */}
                                    {/* En reforma estimada, ocultamos solo el "Sistema anterior" (ya se define arriba) pero NO el emisor,
                                        porque el emisor (suelo radiante/radiadores) afecta al SCOP y debe poderse elegir en todos los modos. */}
                                    {verSec('caldera') && (
                                    <div className={`grid grid-cols-1 ${(inputs.isReforma && inputs.reformaType === 'estimated') ? '' : 'md:grid-cols-2'} gap-6`}>
                                        {!(inputs.isReforma && inputs.reformaType === 'estimated') && (
                                            <div className="space-y-1.5">
                                                <Label htmlFor="boilerId" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                    {esPartner && seccion ? 'Qué caldera tiene' : 'Sistema anterior'}
                                                </Label>
                                                <Select
                                                    id="boilerId"
                                                    value={inputs.boilerId}
                                                    onChange={e => {
                                                        const id = e.target.value;
                                                        const selected = BOILER_EFFICIENCIES.find(b => b.id === id);
                                                        if (selected) {
                                                            setIsPriceLocked(true);
                                                            onInputChange(prev => {
                                                                let fuelUpdate = {};
                                                                if (id.startsWith('gas_')) {
                                                                    fuelUpdate.fuelType = 'gas_natural';
                                                                    fuelUpdate.fuelPrice = FUEL_PRICES.gas_natural.price;
                                                                } else if (id.startsWith('oil_')) {
                                                                    fuelUpdate.fuelType = 'gasoleo';
                                                                    fuelUpdate.fuelPrice = FUEL_PRICES.gasoleo.price;
                                                                } else if (id.startsWith('solid_')) {
                                                                    // Lo ya ELEGIDO (carbón / leña / pellets) se conserva al
                                                                    // cambiar de fila sólida; sin elegir, carbón hasta que se elija.
                                                                    const elegido = combustibleSolidoElegido(prev) || 'carbon';
                                                                    fuelUpdate.fuelType = elegido;
                                                                    fuelUpdate.fuelPrice = FUEL_PRICES[elegido]?.price ?? FUEL_PRICES.carbon.price;
                                                                }
                                                                // Fuera de un sólido, lo elegido no aplica: no se queda colgado.
                                                                if (!id.startsWith('solid_')) fuelUpdate.combustibleSolido = null;

                                                                return {
                                                                    ...prev,
                                                                    boilerId: id,
                                                                    boilerEff: selected.value,
                                                                    ...fuelUpdate
                                                                };
                                                            });
                                                        }
                                                    }}
                                                    className="h-12 bg-slate-900/50 border-slate-700/50 focus:border-brand/50 rounded-xl"
                                                >
                                                    {BOILER_EFFICIENCIES.map((b) => (
                                                        <option key={b.id} value={b.id}>
                                                            {/* Al partner, sin rendimientos: la caldera como la reconoce. */}
                                                            {esPartner && seccion
                                                                ? (b.id === 'default' ? 'No lo sé (valor por defecto)' : b.label)
                                                                : `${b.label} (${(b.value * 100).toFixed(0)}%)`}
                                                        </option>
                                                    ))}
                                                </Select>
                                                {/* Lo leído de la PLACA en el alta («Nueva simulación»): de dónde sale
                                                    la fila, a la vista de quien la abre después (no hace falta abrir fotos). */}
                                                {inputs.placa_caldera && (inputs.placa_caldera.marca || inputs.placa_caldera.modelo || inputs.placa_caldera.potencia_kw) && (() => {
                                                    const pc = inputs.placa_caldera;
                                                    const partes = [
                                                        [pc.marca, pc.modelo].filter(Boolean).join(' '),
                                                        pc.potencia_kw ? `${String(pc.potencia_kw).replace('.', ',')} kW` : null,
                                                        pc.anio ? `${pc.anio}${pc.anio_tecleado ? ' (tecleado)' : ''}` : 'sin año',
                                                    ].filter(Boolean);
                                                    const dudosa = pc.veredicto && pc.veredicto !== 'ok';
                                                    return (
                                                        <p className={`mt-1 ml-1 text-[11px] leading-snug ${dudosa ? 'text-amber-300' : 'text-slate-400'}`}>
                                                            <span className="font-bold uppercase tracking-wider text-[9px] mr-1">De la placa:</span>
                                                            {partes.join(' · ')}
                                                            {dudosa && ' · foto a revisar'}
                                                        </p>
                                                    );
                                                })()}
                                                {/* Combustible SÓLIDO: la tabla no distingue carbón de biomasa y de eso
                                                    depende la deducción del IRPF (con biomasa exige placas). Se ELIGE y manda
                                                    sobre lo que dijeran el funnel o la placa (irpfBiomasa.js, 26RES060_OP403). */}
                                                {esFilaSolida(inputs.boilerId) && (() => {
                                                    const elegido = combustibleSolidoElegido(inputs);
                                                    return (
                                                        <div className="pt-1.5">
                                                            <Label htmlFor="combustibleSolido" className={`text-[10px] font-semibold uppercase tracking-wider ml-1 ${elegido ? 'text-slate-400' : 'text-amber-400'}`}>
                                                                ¿Carbón o biomasa?{!elegido && ' · sin elegir'}
                                                            </Label>
                                                            <Select
                                                                id="combustibleSolido"
                                                                value={elegido || ''}
                                                                onChange={e => {
                                                                    const c = e.target.value;
                                                                    if (!c) return;
                                                                    setIsPriceLocked(true);
                                                                    onInputChange(prev => ({
                                                                        ...prev,
                                                                        combustibleSolido: c,
                                                                        fuelType: c,
                                                                        fuelPrice: FUEL_PRICES[c]?.price ?? prev.fuelPrice,
                                                                    }));
                                                                }}
                                                                className={`h-10 bg-slate-900/50 rounded-xl ${elegido ? 'border-slate-700/50' : 'border-amber-500/70 text-amber-200'}`}
                                                            >
                                                                {!elegido && <option value="">— Elige el combustible —</option>}
                                                                {COMBUSTIBLES_SOLIDOS.map(c => (
                                                                    <option key={c.id} value={c.id}>{c.label}</option>
                                                                ))}
                                                            </Select>
                                                            <p className={`text-[10px] mt-1 ml-1 ${elegido ? 'text-slate-500' : 'text-amber-400/90'}`}>
                                                                {elegido === 'carbon'
                                                                    ? 'Carbón: es fósil, la deducción del IRPF no necesita placas.'
                                                                    : elegido
                                                                        ? 'Biomasa: la deducción del IRPF exige placas solares (la propuesta lo avisa).'
                                                                        : 'Decide la deducción del IRPF: con biomasa exige placas solares.'}
                                                            </p>
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        )}

                                        <div className="space-y-1.5">
                                            <Label htmlFor="emitterType" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                {esPartner && seccion ? 'Cómo calienta la casa' : 'Sistema de calefacción'}
                                            </Label>
                                            <Select
                                                id="emitterType"
                                                value={inputs.emitterType || 'radiadores_convencionales'}
                                                onChange={e => {
                                                    const type = e.target.value;
                                                    const currentModelId = inputs.aerothermiaModel || 'custom';
                                                    let selectedModel = dbModels.find(m => String(m.id) === String(currentModelId));
                                                    if (!selectedModel) selectedModel = AEROTHERMIA_MODELS.find(m => m.id === currentModelId);

                                                    let newScop = 3.2;
                                                    if (type === 'radiadores_baja_temp') newScop = 3.6;
                                                    if (type === 'suelo_radiante') newScop = 4.5;
                                                    // Sin modelo del catálogo no se puede acreditar la temporada.
                                                    let newScopTemporada = null;

                                                    if (selectedModel && currentModelId !== 'custom') {
                                                        const temp = type === 'radiadores_convencionales' ? 55 : (type === 'radiadores_baja_temp' ? 45 : 35);
                                                        newScop = getScopFromModel(selectedModel, inputs.zona, temp, 'ficha', climaScopForzado(inputs));
                                                        newScopTemporada = getScopSeason(selectedModel, inputs.zona, temp, 'ficha', climaScopForzado(inputs));
                                                    }

                                                    onInputChange(prev => ({
                                                        ...prev,
                                                        emitterType: type,
                                                        scopHeating: newScop,
                                                        scopTemporada: newScopTemporada
                                                    }));
                                                }}
                                                className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl"
                                            >
                                                <option value="suelo_radiante">Suelo radiante (35ºC)</option>
                                                <option value="radiadores_convencionales">Radiadores convencionales (55ºC)</option>
                                                {/* Compatibilidad: la opción "Fancoils/Baja Temperatura" se retiró del
                                                    funnel y del select, pero la mantenemos visible si una oportunidad
                                                    legacy ya tenía ese valor — así el técnico puede seguir editándola. */}
                                                {inputs.emitterType === 'radiadores_baja_temp' && (
                                                    <option value="radiadores_baja_temp">Fancoils o Baja Temperatura (45ºC) — legacy</option>
                                                )}
                                            </Select>
                                        </div>
                                    </div>
                                    )}

                                    {verSec('instala') && (<>
                                    {/* Fila 2: Marca y Modelo seleccionada */}
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <div className="space-y-1.5 relative" ref={brandRef}>
                                            <Label className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                {esPartner && seccion ? 'Marca de la aerotermia' : 'Marca nueva'}
                                            </Label>
                                            <div 
                                                className={`w-full h-12 px-4 bg-slate-900/50 border ${isBrandDropdownOpen ? 'border-brand' : 'border-slate-700/50'} rounded-xl text-white cursor-pointer transition-all flex items-center justify-between shadow-sm`}
                                                onClick={() => setIsBrandDropdownOpen(!isBrandDropdownOpen)}
                                            >
                                                <div className="flex items-center gap-3">
                                                    {activeBrandLogo && (
                                                        <img src={activeBrandLogo} alt="" className="w-5 h-5 object-contain brightness-110" />
                                                    )}
                                                    <span className={`text-sm font-medium ${selectedMarca ? 'text-white' : 'text-slate-500'}`}>
                                                        {selectedMarca === CUSTOM_MARCA ? '✏️ Otra marca' : (selectedMarca || 'Seleccionar marca...')}
                                                    </span>
                                                </div>
                                                <svg className={`w-4 h-4 text-slate-500 transition-transform ${isBrandDropdownOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                </svg>
                                            </div>

                                            {isBrandDropdownOpen && (
                                                <div className="absolute z-[250] left-0 right-0 mt-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden animate-in fade-in slide-in-from-top-2 duration-200">
                                                    <div className="p-3 border-b border-slate-700 bg-slate-800/30">
                                                        <input 
                                                            autoFocus
                                                            type="text" 
                                                            placeholder="Buscar marca..."
                                                            className="w-full bg-slate-950/50 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder:text-slate-600 focus:outline-none focus:border-brand/50 transition-all uppercase"
                                                            value={brandSearchTerm}
                                                            onChange={(e) => setBrandSearchTerm(e.target.value)}
                                                            onClick={(e) => e.stopPropagation()}
                                                        />
                                                    </div>

                                                    <div className="max-h-[240px] overflow-y-auto custom-scrollbar p-1">
                                                        {filteredMarcas.map(m => (
                                                            <div
                                                                key={m.nombre}
                                                                className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors hover:bg-white/5 ${selectedMarca === m.nombre ? 'bg-brand/10 text-brand' : 'text-slate-400'}`}
                                                                onClick={() => {
                                                                    setSelectedMarca(m.nombre);
                                                                    onInputChange(prev => ({ ...prev, aerothermiaModel: 'custom' }));
                                                                    setIsBrandDropdownOpen(false);
                                                                    setBrandSearchTerm('');
                                                                }}
                                                            >
                                                                {m.logo && (
                                                                    <img src={m.logo} alt="" className="w-6 h-6 object-contain bg-white/5 rounded p-1" />
                                                                )}
                                                                <span className="text-sm font-bold uppercase tracking-tight">{m.nombre}</span>
                                                            </div>
                                                        ))}
                                                        <div
                                                            className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors hover:bg-white/5 border-t border-slate-700/50 mt-1 pt-2 ${selectedMarca === CUSTOM_MARCA ? 'bg-brand/10 text-brand' : 'text-slate-400'}`}
                                                            onClick={() => {
                                                                setSelectedMarca(CUSTOM_MARCA);
                                                                onInputChange(prev => ({ ...prev, aerothermiaModel: 'custom', customBrandName: '', customModelName: '' }));
                                                                setIsBrandDropdownOpen(false);
                                                                setBrandSearchTerm('');
                                                                setShowScopPopup(true);
                                                            }}
                                                        >
                                                            <span className="text-sm font-bold uppercase tracking-tight">✏️ Otra marca (introducir manualmente)</span>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <div className="space-y-1.5">
                                            {/* El botón va junto al rótulo del desplegable: es donde
                                                se está cuando no se sabe cuál de los seis modelos
                                                iguales es el tuyo. */}
                                            {showBrokergy && (
                                                <button
                                                    type="button"
                                                    onClick={() => setLeyendoPlaca(true)}
                                                    className="float-right text-[11px] font-bold text-brand hover:text-brand/80 mr-1"
                                                    title="Sube la foto de la etiqueta del aparato y la app dice qué equipo es"
                                                >
                                                    ✨ Leer la placa
                                                </button>
                                            )}
                                            <Label htmlFor="aerothermiaModel" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                {selectedMarca === CUSTOM_MARCA ? 'Marca / Modelo' : (esPartner && seccion ? 'Modelo' : 'Modelo seleccionado')}
                                            </Label>
                                            {selectedMarca === CUSTOM_MARCA ? (
                                                <div className="flex gap-2">
                                                    <Input
                                                        type="text"
                                                        placeholder="Marca..."
                                                        value={inputs.customBrandName || ''}
                                                        onChange={e => onInputChange(prev => ({ ...prev, customBrandName: e.target.value }))}
                                                        className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl flex-1 no-uppercase"
                                                    />
                                                    <Input
                                                        type="text"
                                                        placeholder="Modelo..."
                                                        value={inputs.customModelName || ''}
                                                        onChange={e => onInputChange(prev => ({ ...prev, customModelName: e.target.value }))}
                                                        className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl flex-1 no-uppercase"
                                                    />
                                                </div>
                                            ) : (
                                                <div className="space-y-2">
                                                    <SearchableSelect
                                                        id="aerothermiaModel"
                                                        showAvatar={false}
                                                        triggerClassName="h-12 rounded-xl"
                                                        searchPlaceholder={BUSCAR_EQUIPO}
                                                        placeholder={selectedMarca ? '— Seleccionar modelo —' : '— Elige marca primero —'}
                                                        disabled={!selectedMarca}
                                                        value={inputs.aerothermiaModel && inputs.aerothermiaModel !== 'custom' ? String(inputs.aerothermiaModel) : ''}
                                                        options={modelOptionsCal}
                                                        onChange={v => {
                                                            // Vaciar la seleccion vuelve a "introducir manualmente", que
                                                            // es lo que hacia el <option value="custom"> de antes.
                                                            const modelId = v || 'custom';
                                                            let selectedModel = dbModels.find(m => String(m.id) === String(modelId));
                                                            if (!selectedModel) selectedModel = AEROTHERMIA_MODELS.find(m => m.id === modelId);

                                                            const currentEmitter = inputs.emitterType || 'radiadores_convencionales';
                                                            let updates = { aerothermiaModel: modelId, customModelName: '' };

                                                            if (selectedModel && modelId !== 'custom') {
                                                                const temp = currentEmitter === 'radiadores_convencionales' ? 55 : (currentEmitter === 'radiadores_baja_temp' ? 45 : 35);
                                                                updates.scopHeating = getScopFromModel(selectedModel, inputs.zona, temp, 'ficha', climaScopForzado(inputs));
                                                                updates.scopTemporada = getScopSeason(selectedModel, inputs.zona, temp, 'ficha', climaScopForzado(inputs));
                                                                updates.scopAcs = getScopAcsFromModel(selectedModel, inputs.zona, 'ficha', climaScopForzado(inputs));
                                                                updates.potenciaBomba = selectedModel.potencia_calefaccion || selectedModel.potencia_nominal_35 || 0;
                                                                setDirtyScopHeating(false);
                                                                setDirtyScopAcs(false);
                                                                setDirtyPotenciaBomba(false);
                                                                setShowScopPopup(false);
                                                            } else if (modelId === 'custom') {
                                                                setShowScopPopup(true);
                                                            }
                                                            onInputChange(prev => ({ ...prev, ...updates }));
                                                        }}
                                                    />
                                                    {inputs.aerothermiaModel === 'custom' && (
                                                        <Input
                                                            type="text"
                                                            placeholder="Nombre del modelo..."
                                                            value={inputs.customModelName || ''}
                                                            onChange={e => onInputChange(prev => ({ ...prev, customModelName: e.target.value }))}
                                                            className="h-10 bg-slate-900/50 border-slate-700/50 rounded-xl no-uppercase text-sm"
                                                        />
                                                    )}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Fila 3: SCOP y Toggles */}
                                    <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-end pb-2">
                                        <div className="space-y-1.5">
                                            <Label htmlFor="scopHeating" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                {esPartner && seccion ? 'Rendimiento (SCOP, sale del modelo)' : 'Rendimiento (SCOP)'}
                                            </Label>
                                            <Input
                                                id="scopHeating"
                                                type="text"
                                                inputMode="decimal"
                                                value={formatDisplay(inputs.scopHeating)}
                                                onChange={e => {
                                                    handleSmartNumberChange('scopHeating', e.target.value);
                                                    setDirtyScopHeating(true);
                                                }}
                                                className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl text-center font-mono text-lg font-bold text-brand"
                                            />
                                        </div>

                                        {/* SCOP Popup — marca personalizada */}
                                        {showScopPopup && (
                                            <div className="md:col-span-3 animate-in fade-in duration-200">
                                                <div className="p-4 bg-brand/5 border border-brand/30 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                                    <div>
                                                        <p className="text-sm font-semibold text-white">¿Conoces el valor del SCOP?</p>
                                                        <p className="text-xs text-slate-400 mt-0.5">Si no lo conoces aplicaremos SCOP = 4 (valor conservador)</p>
                                                    </div>
                                                    <div className="flex gap-2 shrink-0">
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowScopPopup(false)}
                                                            className="px-4 py-2 rounded-lg border border-brand/50 text-brand text-xs font-bold uppercase tracking-wider hover:bg-brand/10 transition-colors"
                                                        >
                                                            Sí, lo introduzco
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                onInputChange(prev => ({ ...prev, scopHeating: 4 }));
                                                                setDirtyScopHeating(true);
                                                                setShowScopPopup(false);
                                                            }}
                                                            className="px-4 py-2 rounded-lg bg-brand text-slate-900 text-xs font-bold uppercase tracking-wider hover:bg-brand/90 transition-colors"
                                                        >
                                                            No, usar SCOP 4
                                                        </button>
                                                    </div>
                                                </div>
                                            </div>
                                        )}

                                        <div className="md:col-span-2 flex gap-3 h-12">
                                            <button 
                                                type="button"
                                                onClick={() => handleChange('changeAcs', !inputs.changeAcs)}
                                                className={`flex-1 rounded-xl font-bold text-xs uppercase tracking-widest transition-all border-2 
                                                    ${inputs.changeAcs 
                                                        ? 'bg-cyan-500/10 border-cyan-500 text-cyan-400 shadow-[0_0_15px_rgba(6,182,212,0.2)]' 
                                                        : 'bg-slate-900/30 border-slate-700/50 text-slate-500 hover:border-slate-600'}`}
                                            >
                                                Incluir ACS
                                            </button>
                                            <button 
                                                type="button"
                                                onClick={() => handleChange('hibridacion', !inputs.hibridacion)}
                                                className={`flex-1 rounded-xl font-bold text-xs uppercase tracking-widest transition-all border-2 
                                                    ${inputs.hibridacion 
                                                        ? 'bg-brand/10 border-brand text-brand shadow-[0_0_15px_rgba(245,158,11,0.2)]' 
                                                        : 'bg-slate-900/30 border-slate-700/50 text-slate-500 hover:border-slate-600'}`}
                                            >
                                                Hibridación
                                            </button>
                                        </div>
                                    </div>
                                    </>)}
                                </div>

                                {verSec('instala') && (<>
                                    {/* ── SECTOR TERCIARIO ─────────────────────────────
                                        Lo que las fichas TER100/TER173 piden y el
                                        residencial no tiene: el ALCANCE (la actuación
                                        puede no tocar la calefacción), la D_ACS —que en
                                        un hotel va por plaza o la da el proyecto, no la
                                        fórmula del CTE por dormitorios— y el
                                        calentamiento de PISCINA, que es el tercer
                                        sumando del ahorro. */}
                                    {esTerciario && (
                                        <div className="animate-scale-in p-4 bg-cyan-500/5 border border-cyan-500/20 rounded-2xl space-y-4 mb-4">
                                            <div className="flex items-center justify-between">
                                                <Label className="text-[9px] text-cyan-400/80 font-black uppercase tracking-widest">Alcance de la actuación · sector terciario</Label>
                                                <span className="text-[9px] text-slate-500 uppercase tracking-wider">AE = AE<sub>C</sub> + AE<sub>ACS</sub> + AE<sub>CAP</sub></span>
                                            </div>

                                            {/* Alcance de la CALEFACCIÓN. En el residencial no es una
                                                pregunta: la actuación ES cambiar la caldera. */}
                                            <label className="flex items-center gap-3 cursor-pointer">
                                                <input
                                                    type="checkbox"
                                                    checked={inputs.changeHeating !== false}
                                                    onChange={e => handleChange('changeHeating', e.target.checked)}
                                                    className="w-4 h-4 accent-cyan-500"
                                                />
                                                <span className="text-xs font-bold text-slate-300">La actuación alcanza la CALEFACCIÓN</span>
                                                <span className="text-[10px] text-slate-500">— desmárcalo si solo se actúa sobre el ACS o la piscina</span>
                                            </label>

                                            {/* D_ACS — el mismo criterio que el expediente (demandaAcs.js). */}
                                            {inputs.changeAcs && (
                                                <div className="space-y-2 pt-1 border-t border-white/5">
                                                    <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">Demanda anual de ACS (D<sub>ACS</sub>)</Label>
                                                    <div className="flex flex-wrap items-center gap-2">
                                                        {[
                                                            { id: ACS_METHOD.XML, label: 'Del CEE', title: 'Del certificado cargado: demanda de ACS (kWh/m²·año) × superficie útil' },
                                                            { id: ACS_METHOD.CTE, label: 'CTE', title: 'Anejo F del CTE por nº de habitaciones. Pensado para vivienda: en terciario rara vez encaja' },
                                                            { id: ACS_METHOD.MANUAL, label: 'A mano', title: 'kWh/año del proyecto o por plaza/servicio. Es el modo normal en terciario' },
                                                        ].map(opt => (
                                                            <button
                                                                key={opt.id}
                                                                type="button"
                                                                title={opt.title}
                                                                onClick={() => handleChange('acsMethod', opt.id)}
                                                                className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-colors ${
                                                                    (inputs.acsMethod || ACS_METHOD.CTE) === opt.id
                                                                        ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-300'
                                                                        : 'bg-slate-900/40 border-slate-700/50 text-slate-500 hover:text-white'
                                                                }`}
                                                            >
                                                                {opt.label}
                                                            </button>
                                                        ))}
                                                        {(inputs.acsMethod || ACS_METHOD.CTE) === ACS_METHOD.MANUAL && (
                                                            <Input
                                                                type="number"
                                                                value={inputs.dacsManual || ''}
                                                                onChange={e => handleChange('dacsManual', e.target.value)}
                                                                placeholder="kWh/año"
                                                                className="w-32 text-xs"
                                                            />
                                                        )}
                                                        {(inputs.acsMethod || ACS_METHOD.CTE) === ACS_METHOD.CTE && (
                                                            <Input
                                                                type="number"
                                                                value={inputs.numRooms ?? 4}
                                                                onChange={e => handleChange('numRooms', e.target.value)}
                                                                placeholder="habitaciones"
                                                                className="w-32 text-xs"
                                                            />
                                                        )}
                                                    </div>
                                                    {(inputs.acsMethod || ACS_METHOD.CTE) === ACS_METHOD.XML && !xmlDemandData && (
                                                        <p className="text-[10px] text-amber-400/80">Aún no hay CEE cargado: sin él la demanda de ACS del certificado sale 0.</p>
                                                    )}
                                                </div>
                                            )}

                                            {/* PISCINA — el tercer sumando. Casi nunca aplica, por eso nace apagado. */}
                                            <div className="space-y-2 pt-1 border-t border-white/5">
                                                <label className="flex items-center gap-3 cursor-pointer">
                                                    <input
                                                        type="checkbox"
                                                        checked={inputs.piscinaActiva === true}
                                                        onChange={e => handleChange('piscinaActiva', e.target.checked)}
                                                        className="w-4 h-4 accent-sky-500"
                                                    />
                                                    <span className="text-xs font-bold text-slate-300">Calentamiento de agua de PISCINA</span>
                                                    <span className="text-[10px] text-slate-500">— tercer sumando del ahorro. Casi nunca aplica</span>
                                                </label>
                                                {inputs.piscinaActiva && (
                                                    <div className="grid grid-cols-2 gap-3 pl-7">
                                                        <div>
                                                            <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest">D<sub>CAP</sub> (kWh/año)</Label>
                                                            <Input
                                                                type="number"
                                                                value={inputs.dcap || ''}
                                                                onChange={e => handleChange('dcap', e.target.value)}
                                                                placeholder="kWh/año"
                                                                className="text-xs"
                                                            />
                                                        </div>
                                                        <div>
                                                            <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest" title="No sale del catálogo: se toma de la ficha técnica del equipo de piscina (Anexo III de la ficha)">
                                                                SCOP<sub>pwh</sub>
                                                            </Label>
                                                            <Input
                                                                type="number"
                                                                step="0.01"
                                                                value={inputs.scopPool || ''}
                                                                onChange={e => handleChange('scopPool', e.target.value)}
                                                                placeholder="de la ficha técnica"
                                                                className="text-xs"
                                                            />
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}

                                    {inputs.hibridacion && (
                                        <div className="animate-scale-in p-4 bg-brand/5 border border-brand/20 rounded-2xl space-y-4 mb-4 relative overflow-hidden">
                                            <div className="absolute top-0 right-0 p-4 opacity-[0.03] pointer-events-none">
                                            <svg className="w-20 h-20" fill="currentColor" viewBox="0 0 24 24">
                                                <path d="M12 2L2 7l10 5 10-5-10-5zM2 17l10 5 10-5M2 12l10 5 10-5" />
                                            </svg>
                                        </div>
                                        {/* Método de cálculo del Cb: la cobertura puede referirse a la
                                            potencia de diseño (demanda/horas eq.) o a la potencia nominal
                                            de la caldera existente. La tabla del Anexo III es la misma. */}
                                        <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                                            <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest shrink-0">Base del % de cobertura</Label>
                                            <div className="flex gap-1.5 p-1 bg-slate-950/50 border border-brand/20 rounded-xl">
                                                {[
                                                    { id: 'demanda', label: 'Demanda de calefacción' },
                                                    { id: 'caldera', label: 'Potencia de la caldera' },
                                                ].map(opt => (
                                                    <button
                                                        key={opt.id}
                                                        type="button"
                                                        onClick={() => handleChange('hibridacionMetodo', opt.id)}
                                                        className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border
                                                            ${(inputs.hibridacionMetodo || 'demanda') === opt.id
                                                                ? 'bg-brand text-bkg-deep border-brand'
                                                                : 'text-slate-500 border-transparent hover:text-white'}`}
                                                    >
                                                        {opt.label}
                                                    </button>
                                                ))}
                                            </div>
                                            {/* Las DOS hipótesis manteniendo la caldera, elija lo que elija
                                                arriba: van al cliente en un mensaje aparte con la propuesta
                                                (logic/hibridacionPropuesta.js). */}
                                            {!inputs.isReforma && result?.hipotesisHibridacion?.demanda && (
                                                <span className="text-[10px] font-bold text-slate-400 tabular-nums" title="Se le avisa al cliente en un mensaje aparte al enviar la propuesta">
                                                    Hipótesis 1 (demanda) <span className="text-white">{Math.round(result.hipotesisHibridacion.demanda.caeBonus).toLocaleString('es-ES')} €</span>
                                                    {' · '}Hipótesis 2 (P. caldera){' '}
                                                    {result.hipotesisHibridacion.caldera
                                                        ? <span className="text-amber-400">{Math.round(result.hipotesisHibridacion.caldera.caeBonus).toLocaleString('es-ES')} €</span>
                                                        : <span className="text-amber-400">falta la potencia de la caldera</span>}
                                                </span>
                                            )}
                                        </div>

                                        {/* Clima en el que se DECLARA el SCOP. En una hibridación el
                                            cálido no siempre gana: su SCOP es más alto, pero sus horas
                                            suben la carga de diseño y bajan el C_b. Se elige aquí, viaja
                                            al expediente (instalacion.scop_clima) y con el medio TODO
                                            —calefacción, ACS, C_b, CIFO— sale en clima medio. Solo en
                                            zona cálida: en E1 ya es el medio. */}
                                        {zoneClimateSeason(inputs.zona) === CLIMA_SCOP.CALIDO && (
                                            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                                                <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest shrink-0">Clima del SCOP</Label>
                                                <div className="flex gap-1.5 p-1 bg-slate-950/50 border border-brand/20 rounded-xl">
                                                    {[
                                                        { id: CLIMA_SCOP.CALIDO, label: 'Clima cálido', hint: 'el de la zona: SCOP más alto, C_b con 1.336 h' },
                                                        { id: CLIMA_SCOP.MEDIO, label: 'Clima medio', hint: 'SCOP más bajo, pero C_b con 2.066 h; el Anexo III lo admite siempre' },
                                                    ].map(opt => (
                                                        <button
                                                            key={opt.id}
                                                            type="button"
                                                            title={opt.hint}
                                                            onClick={() => handleChange('scopClima', opt.id === CLIMA_SCOP.MEDIO ? CLIMA_SCOP.MEDIO : null)}
                                                            className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border
                                                                ${(climaForzado || CLIMA_SCOP.CALIDO) === opt.id
                                                                    ? 'bg-brand text-bkg-deep border-brand'
                                                                    : 'text-slate-500 border-transparent hover:text-white'}`}
                                                        >
                                                            {opt.label}
                                                        </button>
                                                    ))}
                                                </div>
                                                {result?.comparativaClima && (
                                                    <span className="text-[10px] font-bold text-slate-400 tabular-nums" title="Calculado con los SCOP del catálogo de cada clima">
                                                        {[CLIMA_SCOP.CALIDO, CLIMA_SCOP.MEDIO].map((c, i) => {
                                                            const v = result.comparativaClima[c];
                                                            if (!v) return null;
                                                            const otro = result.comparativaClima[c === CLIMA_SCOP.CALIDO ? CLIMA_SCOP.MEDIO : CLIMA_SCOP.CALIDO];
                                                            const gana = otro && v.caeBonus > otro.caeBonus;
                                                            return (
                                                                <React.Fragment key={c}>
                                                                    {i > 0 && ' · '}
                                                                    {c === CLIMA_SCOP.CALIDO ? 'Cálido' : 'Medio'}{' '}
                                                                    <span className={gana ? 'text-emerald-400' : 'text-white'}>{Math.round(v.caeBonus).toLocaleString('es-ES')} €</span>
                                                                    <span className="text-slate-500"> (SCOP {String(v.scopHeating).replace('.', ',')} · C_b {(v.cb * 100).toFixed(1).replace('.', ',')} %)</span>
                                                                </React.Fragment>
                                                            );
                                                        })}
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        {/* Qué precio va como PRINCIPAL en la propuesta; el otro se cita
                                            al lado en color (logic/hibridacionPropuesta.js). No mueve el
                                            cálculo ni la ficha: solo cómo se presenta. */}
                                        {!inputs.isReforma && (
                                            <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                                                <Label className="text-[9px] text-slate-500 font-bold uppercase tracking-widest shrink-0">Precio en la propuesta</Label>
                                                <div className="flex gap-1.5 p-1 bg-slate-950/50 border border-brand/20 rounded-xl">
                                                    {[
                                                        { id: HIBRIDACION_PROPUESTA.MANTIENE, label: 'Manteniendo la caldera', hint: 'y en verde cuánto más si la retira' },
                                                        { id: HIBRIDACION_PROPUESTA.RETIRA, label: 'Retirando la caldera', hint: 'y en rojo cuánto menos si la mantiene' },
                                                    ].map(opt => (
                                                        <button
                                                            key={opt.id}
                                                            type="button"
                                                            title={`Precio principal ${opt.label.toLowerCase()} ${opt.hint}`}
                                                            onClick={() => handleChange('hibridacionPropuesta', opt.id)}
                                                            className={`px-3 py-1.5 rounded-lg text-[10px] font-black uppercase tracking-wider transition-all border
                                                                ${modoHibridacionPropuesta(inputs) === opt.id
                                                                    ? 'bg-brand text-bkg-deep border-brand'
                                                                    : 'text-slate-500 border-transparent hover:text-white'}`}
                                                        >
                                                            {opt.label}
                                                        </button>
                                                    ))}
                                                </div>
                                                {result?.financialsSinCaldera && result?.financials && (
                                                    <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                                                        Con caldera <span className="text-white">{Math.round(result.financials.caeBonus).toLocaleString('es-ES')} €</span>
                                                        {' · '}sin caldera <span className="text-emerald-400">{Math.round(result.financialsSinCaldera.caeBonus).toLocaleString('es-ES')} €</span>
                                                    </span>
                                                )}
                                            </div>
                                        )}

                                        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
                                            <div className="min-w-[140px]">
                                                <div className="flex items-center gap-2 mb-3">
                                                    <div className="w-2 h-2 rounded-full bg-brand shadow-[0_0_8px_rgba(255,160,0,0.5)] animate-pulse" />
                                                    {/* El C_b es de la ficha que toque: RES093 en el residencial y TER173 en el
                                                        terciario. Rotularlo siempre "RES093" mandaba a leer el anexo de
                                                        una ficha que no es la del expediente. */}
                                                    <h4 className="text-[10px] font-black text-brand uppercase tracking-widest">Cálculo {esTerciario ? 'TER173' : 'RES093'}</h4>
                                                </div>
                                                <div className="flex gap-3">
                                                    <div className="flex-1">
                                                        <Label htmlFor="potenciaBomba" className="text-[9px] text-slate-500 mb-1 font-bold">POTENCIA BdC (kW)</Label>
                                                        <Input
                                                            id="potenciaBomba"
                                                            type="text"
                                                            inputMode="decimal"
                                                            value={formatDisplay(inputs.potenciaBomba)}
                                                            onChange={e => {
                                                                handleSmartNumberChange('potenciaBomba', e.target.value);
                                                                setDirtyPotenciaBomba(true);
                                                            }}
                                                            className="h-9 text-sm bg-slate-950/50 border-brand/30 focus:border-brand font-mono font-bold"
                                                        />
                                                    </div>
                                                    {/* Siempre a la vista: con «Demanda» no mueve el C_b, pero
                                                        da la hipótesis 2 que se le avisa al cliente. Sin teclear,
                                                        la de la placa. */}
                                                    <div className="flex-1 animate-fade-in">
                                                        <Label htmlFor="potenciaCaldera" className="text-[9px] text-slate-500 mb-1 font-bold">P. CALDERA (kW)</Label>
                                                        <Input
                                                            id="potenciaCaldera"
                                                            type="text"
                                                            inputMode="decimal"
                                                            value={formatDisplay(inputs.potenciaCaldera)}
                                                            placeholder={inputs.placa_caldera?.potencia_kw ? `${String(inputs.placa_caldera.potencia_kw).replace('.', ',')} (placa)` : ''}
                                                            onChange={e => handleSmartNumberChange('potenciaCaldera', e.target.value)}
                                                            className="h-9 text-sm bg-slate-950/50 border-brand/30 focus:border-brand font-mono font-bold"
                                                        />
                                                    </div>
                                                </div>
                                            </div>

                                            {result?.hybridization && isAdmin && (
                                                <div className="flex-1 w-full grid grid-cols-2 lg:grid-cols-4 gap-4 px-5 py-4 bg-bkg-deep border border-brand/20 rounded-xl shadow-inner-lg">
                                                    {result.hybridization.method === 'caldera' ? (
                                                        <div className="lg:col-span-2">
                                                            <p className="text-[7px] font-bold text-slate-500 uppercase tracking-widest mb-1.5 line-clamp-1">P. Caldera existente</p>
                                                            <p className="text-sm font-black text-white leading-none tabular-nums">{result.hybridization.boilerPower.toFixed(2)} <span className="text-[8px] text-white/30">kW</span></p>
                                                        </div>
                                                    ) : (
                                                        <>
                                                    <div>
                                                        {/* H_HE: horas anuales equivalentes en modo activo — Rgto. (UE) 813/2013 */}
                                                        <p className="text-[7px] font-bold text-slate-500 uppercase tracking-widest mb-1.5 line-clamp-1">H(HE) modo activo</p>
                                                        <p className="text-sm font-black text-white">{result.hybridization.hHE} <span className="text-[8px] text-white/30">h</span></p>
                                                    </div>
                                                    <div>
                                                        <p className="text-[7px] font-bold text-slate-500 uppercase tracking-widest mb-1.5 line-clamp-1">P. Diseño</p>
                                                        <p className="text-sm font-black text-white leading-none tabular-nums">{result.hybridization.pDesign.toFixed(2)} <span className="text-[8px] text-white/30">kW</span></p>
                                                    </div>
                                                        </>
                                                    )}
                                                    <div>
                                                        <p className="text-[7px] font-bold text-slate-400/60 uppercase tracking-widest mb-1.5 line-clamp-1">% Cobertura</p>
                                                        <div className="flex items-end gap-1 leading-none">
                                                            <p className="text-sm font-black text-brand-300 tabular-nums">{(result.hybridization.coverage * 100).toFixed(1)}%</p>
                                                            {result.hybridization.coverage < 0.20 && (
                                                                <span className="text-[7px] text-red-500 font-bold mb-0.5 animate-pulse">MIN 20%</span>
                                                            )}
                                                        </div>
                                                    </div>
                                                    <div className="relative group/cb">
                                                        <p className="text-[7px] font-bold text-white/30 uppercase tracking-widest mb-1.5 flex items-center gap-1.5 cursor-help">
                                                            Coef. CB
                                                            <svg className="w-2.5 h-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                            </svg>
                                                        </p>
                                                        <p className="text-lg font-black text-brand leading-none tabular-nums">{(result.hybridization.cb * 100).toFixed(2)}%</p>
                                                        
                                                        {/* Tooltip simple para el Coeficiente */}
                                                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 p-2 bg-slate-900 border border-slate-700 rounded-lg text-[9px] text-white/60 w-32 opacity-0 group-hover/cb:opacity-100 transition-opacity pointer-events-none z-10 shadow-xl">
                                                            Interpolado según tabla de bivalencia Anexo III.
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {inputs.changeAcs && (
                                    <div className="mt-8 pt-8 border-t border-slate-800 animate-in fade-in duration-500">
                                        <div className="text-xs font-black text-cyan-500 uppercase tracking-[.25em] mb-6 flex items-center gap-4">
                                            <span className="shrink-0">Configuración ACS</span>
                                            <div className="h-px w-full bg-gradient-to-r from-cyan-500/50 to-transparent" />
                                        </div>
                                        
                                        <div className="space-y-6">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                                <div className="space-y-1.5 relative" ref={brandAcsRef}>
                                                    <Label className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                        Marca ACS
                                                    </Label>
                                                    <div 
                                                        className={`w-full h-12 px-4 bg-slate-900/50 border ${isBrandAcsDropdownOpen ? 'border-brand' : 'border-slate-700/50'} rounded-xl text-white cursor-pointer transition-all flex items-center justify-between shadow-sm`}
                                                        onClick={() => setIsBrandAcsDropdownOpen(!isBrandAcsDropdownOpen)}
                                                    >
                                                        <div className="flex items-center gap-3">
                                                            {activeBrandAcsLogo && (
                                                                <img src={activeBrandAcsLogo} alt="" className="w-5 h-5 object-contain brightness-110" />
                                                            )}
                                                            <span className={`text-sm font-medium ${selectedMarcaAcs ? 'text-white' : 'text-slate-500'}`}>
                                                                {selectedMarcaAcs === CUSTOM_MARCA ? '✏️ Otra marca' : (selectedMarcaAcs || 'Seleccionar marca...')}
                                                            </span>
                                                        </div>
                                                        <svg className={`w-4 h-4 text-slate-500 transition-transform ${isBrandAcsDropdownOpen ? 'rotate-180' : ''}`} fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                                        </svg>
                                                    </div>

                                                    {isBrandAcsDropdownOpen && (
                                                        <div className="absolute z-[250] left-0 right-0 mt-2 bg-slate-900 border border-slate-700 rounded-xl shadow-2xl overflow-hidden">
                                                            <div className="p-3 border-b border-slate-700 bg-slate-800/30">
                                                                <input 
                                                                    autoFocus
                                                                    type="text" 
                                                                    placeholder="Buscar marca..."
                                                                    className="w-full bg-slate-950/50 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white focus:outline-none focus:border-brand/50 uppercase"
                                                                    value={brandAcsSearchTerm}
                                                                    onChange={(e) => setBrandAcsSearchTerm(e.target.value)}
                                                                    onClick={(e) => e.stopPropagation()}
                                                                />
                                                            </div>
                                                            <div className="max-h-[200px] overflow-y-auto custom-scrollbar p-1">
                                                                {filteredMarcasAcs.map(m => (
                                                                    <div
                                                                        key={m.nombre}
                                                                        className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer hover:bg-white/5 ${selectedMarcaAcs === m.nombre ? 'text-brand' : 'text-slate-400'}`}
                                                                        onClick={() => {
                                                                            setSelectedMarcaAcs(m.nombre);
                                                                            onInputChange(prev => ({ ...prev, aerothermiaModelAcs: 'custom' }));
                                                                            setIsBrandAcsDropdownOpen(false);
                                                                            setBrandAcsSearchTerm('');
                                                                        }}
                                                                    >
                                                                        {m.logo && <img src={m.logo} alt="" className="w-6 h-6 object-contain rounded bg-white/5 p-1" />}
                                                                        <span className="text-sm font-bold uppercase tracking-tight">{m.nombre}</span>
                                                                    </div>
                                                                ))}
                                                                <div
                                                                    className={`flex items-center gap-3 p-3 rounded-lg cursor-pointer transition-colors hover:bg-white/5 border-t border-slate-700/50 mt-1 pt-2 ${selectedMarcaAcs === CUSTOM_MARCA ? 'bg-brand/10 text-brand' : 'text-slate-400'}`}
                                                                    onClick={() => {
                                                                        setSelectedMarcaAcs(CUSTOM_MARCA);
                                                                        onInputChange(prev => ({ ...prev, aerothermiaModelAcs: 'custom', customBrandAcsName: '', customModelAcsName: '' }));
                                                                        setIsBrandAcsDropdownOpen(false);
                                                                        setBrandAcsSearchTerm('');
                                                                        setShowScopAcsPopup(true);
                                                                    }}
                                                                >
                                                                    <span className="text-sm font-bold uppercase tracking-tight">✏️ Otra marca (introducir manualmente)</span>
                                                                </div>
                                                            </div>
                                                        </div>
                                                    )}
                                                </div>

                                                <div className="space-y-1.5">
                                                    <Label htmlFor="aerothermiaModelAcs" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                        {selectedMarcaAcs === CUSTOM_MARCA ? 'Marca / Modelo ACS' : 'Modelo ACS'}
                                                    </Label>
                                                    {selectedMarcaAcs === CUSTOM_MARCA ? (
                                                        <div className="flex gap-2">
                                                            <Input
                                                                type="text"
                                                                placeholder="Marca..."
                                                                value={inputs.customBrandAcsName || ''}
                                                                onChange={e => onInputChange(prev => ({ ...prev, customBrandAcsName: e.target.value }))}
                                                                className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl flex-1 no-uppercase"
                                                            />
                                                            <Input
                                                                type="text"
                                                                placeholder="Modelo..."
                                                                value={inputs.customModelAcsName || ''}
                                                                onChange={e => onInputChange(prev => ({ ...prev, customModelAcsName: e.target.value }))}
                                                                className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl flex-1 no-uppercase"
                                                            />
                                                        </div>
                                                    ) : (
                                                        <div className="space-y-2">
                                                            <SearchableSelect
                                                                id="aerothermiaModelAcs"
                                                                showAvatar={false}
                                                                triggerClassName="h-12 rounded-xl"
                                                                searchPlaceholder={BUSCAR_EQUIPO}
                                                                placeholder={selectedMarcaAcs ? '— Seleccionar modelo ACS —' : '— Elige marca primero —'}
                                                                disabled={!selectedMarcaAcs}
                                                                value={inputs.aerothermiaModelAcs && inputs.aerothermiaModelAcs !== 'custom' ? String(inputs.aerothermiaModelAcs) : ''}
                                                                options={modelOptionsAcs}
                                                                onChange={v => {
                                                                    const modelId = v || 'custom';
                                                                    let selectedModel = dbModels.find(m => String(m.id) === String(modelId));
                                                                    let updates = { aerothermiaModelAcs: modelId, customModelAcsName: '' };
                                                                    if (selectedModel && modelId !== 'custom') {
                                                                        updates.scopAcs = getScopAcsFromModel(selectedModel, inputs.zona, 'ficha', climaScopForzado(inputs));
                                                                        setDirtyScopAcs(false);
                                                                        setShowScopAcsPopup(false);
                                                                    } else if (modelId === 'custom') {
                                                                        setShowScopAcsPopup(true);
                                                                    }
                                                                    onInputChange(prev => ({ ...prev, ...updates }));
                                                                }}
                                                            />
                                                            {inputs.aerothermiaModelAcs === 'custom' && (
                                                                <Input
                                                                    type="text"
                                                                    placeholder="Nombre del modelo ACS..."
                                                                    value={inputs.customModelAcsName || ''}
                                                                    onChange={e => onInputChange(prev => ({ ...prev, customModelAcsName: e.target.value }))}
                                                                    className="h-10 bg-slate-900/50 border-slate-700/50 rounded-xl no-uppercase text-sm"
                                                                />
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* SCOP ACS Popup — marca personalizada */}
                                            {showScopAcsPopup && (
                                                <div className="animate-in fade-in duration-200">
                                                    <div className="p-4 bg-cyan-500/5 border border-cyan-500/30 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                                                        <div>
                                                            <p className="text-sm font-semibold text-white">¿Conoces el SCOP para ACS?</p>
                                                            <p className="text-xs text-slate-400 mt-0.5">Si no lo conoces aplicaremos SCOP ACS = 4 (valor conservador)</p>
                                                        </div>
                                                        <div className="flex gap-2 shrink-0">
                                                            <button
                                                                type="button"
                                                                onClick={() => setShowScopAcsPopup(false)}
                                                                className="px-4 py-2 rounded-lg border border-cyan-500/50 text-cyan-400 text-xs font-bold uppercase tracking-wider hover:bg-cyan-500/10 transition-colors"
                                                            >
                                                                Sí, lo introduzco
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    onInputChange(prev => ({ ...prev, scopAcs: 4 }));
                                                                    setDirtyScopAcs(true);
                                                                    setShowScopAcsPopup(false);
                                                                }}
                                                                className="px-4 py-2 rounded-lg bg-cyan-500 text-slate-900 text-xs font-bold uppercase tracking-wider hover:bg-cyan-400 transition-colors"
                                                            >
                                                                No, usar SCOP 4
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}

                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 items-center">
                                                <div className="space-y-1.5">
                                                    <Label htmlFor="scopAcs" className="text-xs font-semibold text-slate-400 uppercase tracking-wider ml-1">
                                                        {esPartner && seccion ? 'Rendimiento del agua caliente' : 'Rendimiento ACS'}
                                                    </Label>
                                                    <Input
                                                        id="scopAcs"
                                                        type="text"
                                                        inputMode="decimal"
                                                        value={formatDisplay(inputs.scopAcs)}
                                                        onChange={e => {
                                                            handleSmartNumberChange('scopAcs', e.target.value);
                                                            setDirtyScopAcs(true);
                                                        }}
                                                        className="h-12 bg-slate-900/50 border-slate-700/50 rounded-xl text-center font-mono text-lg font-bold text-cyan-400"
                                                    />
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                )}
                                </>)}
                            </div>
                        </div>
                    )}
                </div>
            )}
                {!seccion && <Divider />}

                {/* Datos Económicos - COLAPSABLE */}
                {verSec('presupuesto') && (
                <div className="rounded-2xl bg-slate-900/40 border border-slate-800/50 overflow-hidden transition-all duration-300">
                    {!seccion && <button
                        onClick={() => onInputChange(prev => ({ ...prev, showEconomicData: !prev.showEconomicData }))}
                        className="w-full p-4 flex flex-col gap-2 hover:bg-slate-800/30 transition-colors text-left"
                    >
                        <div className="flex items-center justify-between">
                            <h3 className="text-sm font-bold text-lime-400 uppercase tracking-wider flex items-center gap-2">
                                <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                </svg>
                                Datos Económicos
                            </h3>
                            <div className="flex items-center gap-3">
                                {inputs.showEconomicData ? (
                                    <span className="text-[10px] font-bold text-slate-500 uppercase tracking-widest">Cerrar edición</span>
                                ) : (
                                    <span className="text-[10px] font-bold text-orange-500 uppercase tracking-widest">Modificar datos</span>
                                )}
                                <svg
                                    className={`w-4 h-4 text-slate-400 transition-transform duration-300 ${inputs.showEconomicData ? 'rotate-180' : ''}`}
                                    fill="none"
                                    viewBox="0 0 24 24"
                                    stroke="currentColor"
                                >
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
                                </svg>
                            </div>
                        </div>

                        {!inputs.showEconomicData && (
                            <div className="flex flex-wrap gap-2 animate-fade-in">
                                {/* La marca de estimado va en el resumen PLEGADO: es donde se
                                    mira antes de enviar una propuesta, y desplegado el aviso
                                    llegaría tarde. Se levanta sola al teclear un presupuesto. */}
                                <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${inputs.presupuestoEstimado ? 'bg-orange-500/15 text-orange-300' : 'bg-slate-800 text-slate-300'}`}>
                                    Presupuesto: {formatDisplay(inputs.presupuesto)} €{inputs.presupuestoEstimado ? ' · ESTIMADO' : ''}
                                </span>
                                {parseFloat(inputs.presupuestoFotovoltaica) > 0 && (
                                    <span className="px-2 py-0.5 rounded bg-amber-500/15 text-[11px] text-amber-300 font-medium">
                                        Fotovoltaica: {formatDisplay(inputs.presupuestoFotovoltaica)} €
                                    </span>
                                )}
                                {inputs.includeAnnualSavings && (
                                    <span className="px-2 py-0.5 rounded bg-slate-800 text-[11px] text-slate-300 font-medium whitespace-nowrap overflow-hidden text-ellipsis max-w-full">
                                        Ahorro activado ({FUEL_PRICES[inputs.fuelType]?.label})
                                    </span>
                                )}
                            </div>
                        )}
                    </button>}

                    {abiertoEconomico && (
                        <div className="p-4 pt-0 border-t border-slate-800/30 animate-scale-in">
                            <div className="pt-4 space-y-6">
                                {/* El PARTNER, en la ventana de «Editar», ve cuatro preguntas en claro
                                    (`PresupuestoPartner`) en vez de las cajas del CRM; escriben los
                                    mismos campos. Ver «Editar en cada dato» (regla 217). */}
                                {esPartner && seccion ? (
                                    <PresupuestoPartner
                                        inputs={inputs}
                                        onInputChange={onInputChange}
                                        toggleIVA={toggleIVA}
                                        formatDisplay={formatDisplay}
                                        parseAmount={parseAmount}
                                    />
                                ) : (<>
                                {/* Subsección Presupuesto y Propietarios */}
                                <div className="p-4 rounded-xl bg-slate-950/40 border border-white/5 space-y-4">
                                    <div className="flex items-center justify-between mb-2">
                                        <div className="flex items-center gap-2">
                                            <div className="w-1 h-3 bg-lime-500 rounded-full"></div>
                                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Presupuesto y Configuración</span>
                                        </div>
                                        <div className="flex items-center gap-4 flex-wrap justify-end">
                                            {/* Precio CAE y ahorro en la PROPUESTA (26RES060_OP381, 01/12/2026): bajo el
                                                bono, «Ahorro estimado: X MWh · precio ofertado: Y €/MWh (estimados)».
                                                Solo el equipo interno. Ver regla 251 de propuesta. */}
                                            {!esPartner && (
                                            <label className="flex items-center gap-2 cursor-pointer group" title="Imprime en la propuesta, bajo el bono, el ahorro estimado en MWh y el precio ofertado por MWh, siempre como estimados.">
                                                <span className={`text-[10px] font-bold uppercase tracking-wider transition-colors ${inputs.mostrarPrecioCae ? 'text-orange-400' : 'text-slate-500'}`}>
                                                    Precio CAE y ahorro
                                                </span>
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.mostrarPrecioCae === true || inputs.mostrarPrecioCae === 'true'}
                                                        onChange={e => handleChange('mostrarPrecioCae', e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                            )}
                                            {/* Oculta el coste de la obra en la PROPUESTA (no en el cálculo).
                                                Para cuando aún no hay presupuesto o la obra ya está hecha y
                                                solo se quiere enseñar la ayuda a la que se puede optar. */}
                                            <label className="flex items-center gap-2 cursor-pointer group" title="Oculta el importe de la obra en la propuesta: solo se muestra la ayuda. Útil si aún no hay presupuesto o la obra ya está ejecutada.">
                                                <span className={`text-[10px] font-bold uppercase tracking-wider transition-colors ${inputs.hideBudget ? 'text-orange-400' : 'text-slate-500'}`}>
                                                    Ocultar coste obra
                                                </span>
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.hideBudget || false}
                                                        onChange={e => handleChange('hideBudget', e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                            <label className="flex items-center gap-2 cursor-pointer group">
                                                <span className={`text-[10px] font-bold uppercase tracking-wider transition-colors ${inputs.includeIVA ? 'text-lime-400' : 'text-slate-500'}`}>
                                                    {inputs.includeIVA ? 'IVA Incluido' : 'Sin IVA'}
                                                </span>
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.includeIVA || false}
                                                        onChange={e => toggleIVA(e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                        </div>
                                    </div>

                                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                                        <div>
                                            <Label htmlFor="presupuesto" className="flex items-center gap-1.5 whitespace-nowrap">
                                                <svg className="w-3 h-3 text-lime-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 9V7a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2m2 4h10a2 2 0 002-2v-6a2 2 0 00-2-2H9a2 2 0 00-2 2v6a2 2 0 002 2zm7-5a2 2 0 11-4 0 2 2 0 014 0z" />
                                                </svg>
                                                P. Aerotermia (€)
                                            </Label>
                                            <Input
                                                id="presupuesto"
                                                type="text"
                                                inputMode="decimal"
                                                min={0}
                                                value={presupuestoDraft !== null ? presupuestoDraft : formatDisplay(inputs.presupuesto)}
                                                onFocus={() => setPresupuestoDraft(inputs.presupuesto ? String(inputs.presupuesto) : '')}
                                                onChange={e => {
                                                    const raw = e.target.value;
                                                    setPresupuestoDraft(raw);
                                                    const num = parseAmount(raw);
                                                    onInputChange(prev => ({ ...prev, presupuesto: num, presupuestoEstimado: false }));
                                                }}
                                                onBlur={() => {
                                                    const num = parseAmount(presupuestoDraft ?? '');
                                                    onInputChange(prev => ({ ...prev, presupuesto: num, presupuestoEstimado: false }));
                                                    setPresupuestoDraft(null);
                                                }}
                                                className="bg-slate-900/60 border-slate-700/50 focus:border-lime-500/50"
                                            />
                                        </div>
                                        <div>
                                            <Label htmlFor="presupuestoFotovoltaica" className="flex items-center gap-1.5 whitespace-nowrap">
                                                <svg className="w-3 h-3 text-amber-400/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 3v1m0 16v1m9-9h-1M4 12H3m15.364 6.364l-.707-.707M6.343 6.343l-.707-.707m12.728 0l-.707.707M6.343 17.657l-.707.707M16 12a4 4 0 11-8 0 4 4 0 018 0z" />
                                                </svg>
                                                P. Fotovoltaica (€)
                                            </Label>
                                            <Input
                                                id="presupuestoFotovoltaica"
                                                type="text"
                                                inputMode="decimal"
                                                min={0}
                                                value={presupuestoFvDraft !== null ? presupuestoFvDraft : formatDisplay(inputs.presupuestoFotovoltaica)}
                                                onFocus={() => setPresupuestoFvDraft(inputs.presupuestoFotovoltaica ? String(inputs.presupuestoFotovoltaica) : '')}
                                                onChange={e => {
                                                    const raw = e.target.value;
                                                    setPresupuestoFvDraft(raw);
                                                    const num = parseAmount(raw);
                                                    onInputChange(prev => ({ ...prev, presupuestoFotovoltaica: num, presupuestoEstimado: false }));
                                                }}
                                                onBlur={() => {
                                                    const num = parseAmount(presupuestoFvDraft ?? '');
                                                    onInputChange(prev => ({ ...prev, presupuestoFotovoltaica: num, presupuestoEstimado: false }));
                                                    setPresupuestoFvDraft(null);
                                                }}
                                                placeholder="0"
                                                className="bg-slate-900/60 border-slate-700/50 focus:border-amber-400/50"
                                            />
                                        </div>
                                        {inputs.isReforma && (
                                            <div className="animate-fade-in">
                                                <Label htmlFor="presupuestoEnvolvente" className="flex items-center gap-1.5 whitespace-nowrap">
                                                    <svg className="w-3 h-3 text-cyan-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                                    </svg>
                                                    P. Reforma (€)
                                                </Label>
                                                <Input
                                                    id="presupuestoEnvolvente"
                                                    type="text"
                                                    inputMode="decimal"
                                                    min={0}
                                                    value={presupuestoEnvDraft !== null ? presupuestoEnvDraft : formatDisplay(inputs.presupuestoEnvolvente)}
                                                    onFocus={() => setPresupuestoEnvDraft(inputs.presupuestoEnvolvente ? String(inputs.presupuestoEnvolvente) : '')}
                                                    onChange={e => {
                                                        const raw = e.target.value;
                                                        setPresupuestoEnvDraft(raw);
                                                        const num = parseAmount(raw);
                                                        onInputChange(prev => ({ ...prev, presupuestoEnvolvente: num, presupuestoEstimado: false }));
                                                    }}
                                                    onBlur={() => {
                                                        const num = parseAmount(presupuestoEnvDraft ?? '');
                                                        onInputChange(prev => ({ ...prev, presupuestoEnvolvente: num, presupuestoEstimado: false }));
                                                        setPresupuestoEnvDraft(null);
                                                    }}
                                                    className="bg-slate-900/60 border-slate-700/50 focus:border-cyan-500/50"
                                                />
                                            </div>
                                        )}
                                        <div>
                                            <Label htmlFor="numOwners" className="flex items-center gap-1.5">
                                                <svg className="w-3 h-3 text-lime-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0zm6 3a2 2 0 11-4 0 2 2 0 014 0zM7 10a2 2 0 11-4 0 2 2 0 014 0z" />
                                                </svg>
                                                Propietarios
                                            </Label>
                                            <Input
                                                id="numOwners"
                                                type="number"
                                                min={1}
                                                max={10}
                                                step={1}
                                                value={inputs.numOwners || 1}
                                                onChange={e => handleChange('numOwners', parseInt(e.target.value) || 1)}
                                                className="bg-slate-900/60 border-slate-700/50 focus:border-lime-500/50"
                                            />
                                        </div>
                                        {showBrokergy && (
                                            <div className="animate-fade-in">
                                                <Label htmlFor="caePriceClient" className="flex items-center gap-1.5 whitespace-nowrap">
                                                    <svg className="w-3 h-3 text-lime-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                                                    </svg>
                                                    {inputs.isReforma ? 'CAE RES060 (€/MWh)' : 'CAE (€/MWh)'}
                                                </Label>
                                                <Input
                                                    id="caePriceClient"
                                                    type="number"
                                                    inputMode="decimal"
                                                    min={0}
                                                    value={inputs.caePriceClient}
                                                    onChange={e => handleChange('caePriceClient', parseFloat(e.target.value) || 0)}
                                                    placeholder="Ej: 95"
                                                    className="bg-slate-900/60 border-slate-700/50 focus:border-lime-500/50"
                                                />
                                            </div>
                                        )}
                                        {/* Con la reforma, la opción RES080 lleva SU precio (calculation.js,
                                            `precioCaeRes080`): sin teclear, el mismo que el RES060. */}
                                        {showBrokergy && inputs.isReforma && (
                                            <div className="animate-fade-in">
                                                <Label htmlFor="caePriceClientRes080" className="flex items-center gap-1.5 whitespace-nowrap">
                                                    <svg className="w-3 h-3 text-cyan-500/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                                                    </svg>
                                                    CAE RES080 (€/MWh)
                                                </Label>
                                                <Input
                                                    id="caePriceClientRes080"
                                                    type="number"
                                                    inputMode="decimal"
                                                    min={0}
                                                    value={inputs.caePriceClientRes080 ?? inputs.caePriceClient}
                                                    onChange={e => handleChange('caePriceClientRes080', parseFloat(e.target.value) || 0)}
                                                    placeholder="Ej: 95"
                                                    className="bg-slate-900/60 border-slate-700/50 focus:border-cyan-500/50"
                                                />
                                            </div>
                                        )}
                                        {/* La vía del FACTOR MULTIPLICADOR lleva SU precio (calculation.js,
                                            `precioCaeFm`): sin teclear, el mismo que el general. Solo ADMIN,
                                            como toda la vía FM (regla 155); el backend lo quita a los demás. */}
                                        {showBrokergy && isAdmin && result?.res060fc?.normativa && (
                                            <div className="animate-fade-in">
                                                <Label htmlFor="caePriceClientFm" className="flex items-center gap-1.5 whitespace-nowrap" title="Precio CAE al cliente si se pide por la ficha del factor multiplicador. Sin teclear, el mismo que el general.">
                                                    <svg className="w-3 h-3 text-violet-400/80" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 7h8m0 0v8m0-8l-8 8-4-4-6 6" />
                                                    </svg>
                                                    CAE {result.res060fc.ficha || 'FM'} (€/MWh)
                                                </Label>
                                                <Input
                                                    id="caePriceClientFm"
                                                    type="number"
                                                    inputMode="decimal"
                                                    min={0}
                                                    value={inputs.caePriceClientFm ?? inputs.caePriceClient}
                                                    onChange={e => handleChange('caePriceClientFm', parseFloat(e.target.value) || 0)}
                                                    placeholder="Ej: 95"
                                                    className="bg-slate-900/60 border-slate-700/50 focus:border-violet-500/50"
                                                />
                                            </div>
                                        )}
                                    </div>
                                </div>

                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    {/* Sección Impacto Fiscal del CAE - SOLO PARTICULARES */}
                                    {(inputs.titularType === 'particular' || !inputs.titularType) && (
                                        <div className={`p-4 rounded-xl bg-gradient-to-br from-pink-900/20 to-rose-900/20 border border-pink-500/20 flex flex-col justify-between${esPartner ? ' md:col-span-2' : ''}`}>
                                            <div className="flex items-center justify-between mb-3 group relative">
                                                <h4 className="text-[10px] font-bold text-pink-400 uppercase tracking-wider flex items-center gap-2">
                                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                    </svg>
                                                    {esPartner ? 'Titular de la vivienda' : 'IRPF del CAE'}
                                                </h4>
                                                {/* El partner no aplica la tributación del bono (es cosa de la renta de
                                                    su cliente): ve qué cambia según el titular, en la nota de abajo. */}
                                                {!esPartner && (<>
                                                <label className="flex items-center gap-2 cursor-pointer">
                                                    <div className="relative flex items-center">
                                                        <input
                                                            type="checkbox"
                                                            className="peer sr-only"
                                                            checked={inputs.aplicarIrpfCae === true || inputs.aplicarIrpfCae === 'true'}
                                                            onChange={e => handleChange('aplicarIrpfCae', e.target.checked)}
                                                        />
                                                        <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                    </div>
                                                </label>
                                                
                                                {/* Tooltip ganancia patrimonial */}
                                                <div className="absolute top-full left-0 mt-2 p-2 bg-slate-900 border border-slate-700 rounded-lg text-[9px] text-white/70 w-full opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none z-10 shadow-xl hidden lg:block">
                                                    Tributación del ingreso CAE como ganancia patrimonial en IRPF (base del ahorro).
                                                </div>
                                                </>)}
                                            </div>

                                            <div className="flex items-center justify-between gap-3 relative z-0">
                                                <Label htmlFor="titularType" className="text-[10px] font-bold text-slate-400">{esPartner ? '¿A nombre de quién está?' : 'Titular:'}</Label>
                                                <Select
                                                    id="titularType"
                                                    value={inputs.titularType || 'particular'}
                                                    onChange={e => {
                                                        const val = e.target.value;
                                                        handleChange('titularType', val);
                                                        // IRPF sobre CAE: desactivado por defecto. Solo el no-particular lo fuerza a OFF.
                                                        // Para particular NO se auto-activa — el admin lo activa manualmente si procede.
                                                        if(val !== 'particular') {
                                                            handleChange('aplicarIrpfCae', false);
                                                        }
                                                    }}
                                                    className="bg-slate-900/60 border-pink-500/30 focus:border-pink-500 text-xs h-8 flex-1"
                                                >
                                                    <option value="particular">Particular</option>
                                                    <option value="autonomo">Autónomo</option>
                                                    <option value="empresa">Empresa</option>
                                                </Select>
                                            </div>
                                            {esPartner && <NotaTitular tipo="particular" />}
                                        </div>
                                    )}

                                    {/* Titular Type Selector - SOLO PARA NO PARTICULARES (Para que no desaparezca el selector principal) */}
                                    {inputs.titularType && inputs.titularType !== 'particular' && (
                                        <div className={`p-4 rounded-xl bg-slate-800/40 border border-slate-700/50 flex flex-col justify-center${esPartner ? ' md:col-span-3' : ''}`}>
                                            <div className="flex items-center justify-between gap-3">
                                                <Label htmlFor="titularType" className="text-[10px] font-bold text-slate-400">{esPartner ? '¿A nombre de quién está?' : 'Titular:'}</Label>
                                                <Select
                                                        id="titularType"
                                                        value={inputs.titularType}
                                                        onChange={e => {
                                                            const val = e.target.value;
                                                            handleChange('titularType', val);
                                                            if(val !== 'particular') {
                                                                handleChange('aplicarIrpfCae', false);
                                                                handleChange('includeIrpf', false);
                                                            } else {
                                                                // IRPF sobre CAE NO se auto-activa (desactivado por defecto)
                                                                handleChange('includeIrpf', true);
                                                            }
                                                        }}
                                                        className="bg-slate-900/60 border-slate-700/50 focus:border-brand text-xs h-8 flex-1"
                                                    >
                                                        <option value="particular">Particular</option>
                                                        <option value="autonomo">Autónomo</option>
                                                        <option value="empresa">Empresa</option>
                                                </Select>
                                            </div>
                                            {esPartner && <NotaTitular tipo={inputs.titularType} />}
                                        </div>
                                    )}

                                    {/* Sección Deducción IRPF (Rehabilitación) - SOLO PARTICULARES */}
                                    {(inputs.titularType === 'particular' || !inputs.titularType) && (
                                        <div className="p-4 rounded-xl bg-gradient-to-br from-indigo-900/20 to-blue-900/20 border border-indigo-500/20 flex flex-col justify-between">
                                            <div className="flex items-center justify-between mb-3">
                                                <h4 className="text-[10px] font-bold text-indigo-400 uppercase tracking-wider flex items-center gap-2">
                                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                    </svg>
                                                    Deducción Obra
                                                </h4>
                                                <label className="flex items-center gap-2 cursor-pointer group">
                                                    <div className="relative flex items-center">
                                                        <input
                                                            type="checkbox"
                                                            className="peer sr-only"
                                                            checked={inputs.includeIrpf}
                                                            onChange={e => handleChange('includeIrpf', e.target.checked)}
                                                        />
                                                        <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div className="text-[9px] text-slate-500 leading-tight">
                                                Deducción IRPF (hasta 60%) s/ coste elegible rehab. energética.
                                            </div>
                                        </div>
                                    )}

                                    {/* Sección Descuento Certificados. Del partner NO (Fran, 17/11/2026:
                                        «el formulario de esta gente debe ser muy simple»): asumir el
                                        coste de los certificados lo decide Brokergy. */}
                                    {!esPartner && (
                                    <div className="p-4 rounded-xl bg-gradient-to-br from-amber-900/20 to-orange-900/20 border border-amber-500/20 flex flex-col justify-between">
                                        <div className="flex items-center justify-between mb-3">
                                            <h4 className="text-[10px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-2">
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                Dto. Certificados
                                            </h4>
                                            <label className="flex items-center gap-2 cursor-pointer group">
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.discountCertificates}
                                                        onChange={e => handleChange('discountCertificates', e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                        </div>
                                        <div className="text-[9px] text-slate-500 leading-tight">
                                            Asumir coste de certificados energéticos.
                                        </div>
                                    </div>
                                    )}

                                    {/* Perfil exigente (solo ADMIN): la propuesta lleva el
                                        compromiso de cesión en exclusiva y la compensación del
                                        40 % del bono si se va con otro gestor tras la visita
                                        (logic/cifrasPropuesta.js · penalizacionReforzada). */}
                                    {isAdmin && (
                                        <div className="p-4 rounded-xl bg-gradient-to-br from-rose-900/20 to-red-900/20 border border-rose-500/20 flex flex-col justify-between">
                                            <div className="flex items-center justify-between mb-3">
                                                <h4 className="text-[10px] font-bold text-rose-400 uppercase tracking-wider flex items-center gap-2">
                                                    <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
                                                    </svg>
                                                    Perfil exigente
                                                </h4>
                                                <label className="flex items-center gap-2 cursor-pointer group">
                                                    <div className="relative flex items-center">
                                                        <input
                                                            type="checkbox"
                                                            className="peer sr-only"
                                                            checked={!!inputs.condicionesReforzadas}
                                                            onChange={e => handleChange('condicionesReforzadas', e.target.checked)}
                                                        />
                                                        <div className="w-8 h-4 bg-transparent rounded-full peer border border-rose-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-rose-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-rose-500 peer-checked:after:bg-white"></div>
                                                    </div>
                                                </label>
                                            </div>
                                            <div className="text-[9px] text-slate-500 leading-tight">
                                                Cesión en exclusiva al aceptar · 40 % del bono si se va con otro gestor tras la visita.
                                            </div>
                                        </div>
                                    )}
                                </div>
                                
                                {(!inputs.titularType || inputs.titularType === 'particular') && (inputs.aplicarIrpfCae === true || inputs.aplicarIrpfCae === 'true') && (
                                    <div className="mt-2 text-[10px] text-pink-400/80 italic font-medium px-2 border-l border-pink-500/30">
                                        * El ingreso por CAE puede tributar en IRPF como ganancia patrimonial; este cálculo es estimativo y progresivo por tramos.
                                    </div>
                                )}
                                </>)}

                                    {/* Sección Legalización. Del partner NO (17/11/2026): la
                                        legalización la presupuesta y tramita Brokergy. */}
                                    {!esPartner && (
                                    <div className={`p-4 rounded-xl bg-gradient-to-br from-amber-900/10 to-orange-900/10 border border-amber-500/10 transition-all duration-300 ${inputs.includeLegalization ? 'sm:col-span-2' : ''}`}>
                                        <div className="flex items-center justify-between">
                                            <h4 className="text-[10px] font-bold text-amber-400 uppercase tracking-wider flex items-center gap-2">
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                                                </svg>
                                                Tramitación Legalización
                                            </h4>
                                            <label className="flex items-center gap-2 cursor-pointer group">
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.includeLegalization}
                                                        onChange={e => handleChange('includeLegalization', e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                        </div>

                                        {inputs.includeLegalization && (
                                            <div className="mt-4 pt-4 border-t border-amber-500/10 space-y-4 animate-fade-in text-sm">
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                    <div className="space-y-1.5">
                                                        <Label htmlFor="legalizationPrice" className="text-[10px] text-amber-400/70 font-bold uppercase tracking-widest">Importe Legalización (€)</Label>
                                                        <Input
                                                            id="legalizationPrice"
                                                            type="text"
                                                            inputMode="decimal"
                                                            value={formatDisplay(inputs.legalizationPrice)}
                                                            onChange={e => handleSmartNumberChange('legalizationPrice', e.target.value)}
                                                            className="bg-slate-950/40 border-amber-500/20 focus:border-amber-500/50 h-9 font-mono text-amber-50"
                                                        />
                                                    </div>
                                                    <div className="flex flex-col justify-end pb-1.5">
                                                        <label className="flex items-center gap-2 cursor-pointer group">
                                                            <div className="relative flex items-center">
                                                                <input
                                                                    type="checkbox"
                                                                    className="peer sr-only"
                                                                    checked={inputs.installerNoCard}
                                                                    onChange={e => handleChange('installerNoCard', e.target.checked)}
                                                                />
                                                                <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                            </div>
                                                            <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest group-hover:text-amber-400 transition-colors">
                                                                INSTALADOR SIN CARNET (+100€)
                                                            </span>
                                                        </label>
                                                    </div>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    )}

                                    {/* Sección Ahorro Anual */}
                                    <div className={`p-4 rounded-xl bg-gradient-to-br from-emerald-900/20 to-cyan-900/20 border border-emerald-500/20 ${inputs.includeAnnualSavings ? 'sm:col-span-2' : ''}`}>
                                        <div className="flex items-center justify-between">
                                            <h4 className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider flex items-center gap-2">
                                                <svg className="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                </svg>
                                                {esPartner && seccion ? 'Enseñar en la propuesta lo que ahorra al año' : 'Ahorro Anual'}
                                            </h4>
                                            <label className="flex items-center gap-2 cursor-pointer group">
                                                <div className="relative flex items-center">
                                                    <input
                                                        type="checkbox"
                                                        className="peer sr-only"
                                                        checked={inputs.includeAnnualSavings}
                                                        onChange={e => handleChange('includeAnnualSavings', e.target.checked)}
                                                    />
                                                    <div className="w-8 h-4 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-3 after:w-3 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                </div>
                                            </label>
                                        </div>

                                        {inputs.includeAnnualSavings && (
                                            <div className="animate-fade-in space-y-4 mt-4 pt-4 border-t border-emerald-500/10">
                                                {/* Toggle Modo Teórico / Real */}
                                                <div className="flex bg-slate-900/60 p-1 rounded-lg border border-white/5 mb-4">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleChange('savingsMode', 'theoretical')}
                                                        className={`flex-1 py-1 px-2 rounded-md text-[9px] font-bold uppercase tracking-wider transition-all ${inputs.savingsMode === 'theoretical'
                                                            ? 'bg-emerald-600 text-white shadow-lg'
                                                            : 'text-slate-400 hover:text-white'
                                                            }`}
                                                    >
                                                        {esPartner && seccion ? 'Calculado' : 'Teórico'}
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleChange('savingsMode', 'real')}
                                                        className={`flex-1 py-1 px-2 rounded-md text-[9px] font-bold uppercase tracking-wider transition-all ${inputs.savingsMode === 'real'
                                                            ? 'bg-amber-600 text-white shadow-lg'
                                                            : 'text-slate-400 hover:text-white'
                                                            }`}
                                                    >
                                                        {esPartner && seccion ? 'Con lo que gasta hoy' : 'Real'}
                                                    </button>
                                                </div>

                                                {/* Selector Combustible */}
                                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                                    <div>
                                                        <Label htmlFor="fuelType" className="flex items-center gap-1.5 text-[10px]">
                                                            <svg className="w-3 h-3 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 21V5a2 2 0 00-2-2H7a2 2 0 00-2 2v16m14 0h2m-2 0h-5m-9 0H3m2 0h5M9 7h1m-1 4h1m4-4h1m-1 4h1m-5 10v-5a1 1 0 011-1h2a1 1 0 011 1v5m-4 0h4" />
                                                            </svg>
                                                            Combustible actual
                                                        </Label>
                                                        <Select
                                                            id="fuelType"
                                                            value={inputs.fuelType}
                                                            onChange={e => {
                                                                const type = e.target.value;
                                                                const defaultPrice = FUEL_PRICES[type]?.price || 0;
                                                                setIsPriceLocked(true);
                                                                onInputChange(prev => ({
                                                                    ...prev,
                                                                    fuelType: type,
                                                                    fuelPrice: defaultPrice,
                                                                    // Con una caldera sólida, elegir aquí carbón/leña/pellets
                                                                    // es lo mismo que en «¿Carbón o biomasa?».
                                                                    ...(esFilaSolida(prev.boilerId) && COMBUSTIBLES_SOLIDOS.some(c => c.id === type)
                                                                        ? { combustibleSolido: type } : {}),
                                                                }));
                                                            }}
                                                            className="bg-slate-900/60 border-slate-700/50 focus:border-emerald-500/50 h-8 text-xs"
                                                        >
                                                            {Object.entries(FUEL_PRICES).map(([key, val]) => (
                                                                <option key={key} value={key}>{val.label}</option>
                                                            ))}
                                                        </Select>
                                                    </div>
                                                    <div>
                                                        <Label htmlFor="fuelPrice" className="flex items-center gap-1.5 text-[10px]">
                                                            <svg className="w-3 h-3 text-emerald-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                                                            </svg>
                                                            Precio (€/kWh)
                                                        </Label>
                                                        <div className="relative group">
                                                            <Input
                                                                id="fuelPrice"
                                                                type="text"
                                                                inputMode="decimal"
                                                                step={0.001}
                                                                min={0}
                                                                value={formatDisplay(inputs.fuelPrice)}
                                                                onChange={e => handleSmartNumberChange('fuelPrice', e.target.value)}
                                                                disabled={isPriceLocked}
                                                                className={`h-8 text-xs ${isPriceLocked ? 'opacity-60 bg-slate-900/50 cursor-not-allowed border-slate-800' : 'bg-slate-900/60 border-emerald-500/50'}`}
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={() => setIsPriceLocked(!isPriceLocked)}
                                                                className="absolute right-1 top-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded bg-slate-800/80 text-[8px] font-bold uppercase tracking-wider text-emerald-400 hover:text-emerald-300 transition-all border border-white/5"
                                                            >
                                                                {isPriceLocked ? 'Cambiar' : 'Bloquear'}
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>

                                                {/* Input Gasto Real (solo visible en modo real) */}
                                                {inputs.savingsMode === 'real' && (
                                                    <div className="animate-fade-in space-y-2">
                                                        <Label htmlFor="gastoAnualReal" className="flex items-center gap-1.5 text-[10px]">
                                                            <svg className="w-3 h-3 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                                                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 7h6m0 10v-3m-3 3h.01M9 17h.01M9 14h.01M12 14h.01M15 11h.01M12 11h.01M9 11h.01M7 21h10a2 2 0 002-2V5a2 2 0 00-2-2H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                                                            </svg>
                                                            Gasto anual estimado (€)
                                                        </Label>
                                                        <Input
                                                            id="gastoAnualReal"
                                                            type="text"
                                                            inputMode="decimal"
                                                            min={0}
                                                            placeholder="Ej: 2.500"
                                                            value={formatDisplay(inputs.gastoAnualReal)}
                                                            onChange={e => handleSmartNumberChange('gastoAnualReal', e.target.value)}
                                                            className="bg-slate-900/60 border-slate-700/50 focus:border-amber-500/50 h-8 text-xs"
                                                        />
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </div>

                                {/* INTERNAL: Brokergy Profit (Solo si el toggle está activo) */}
                                {showBrokergy && result && (
                                    <div className="p-5 rounded-2xl bg-slate-900/80 border-2 border-orange-500/40 flex flex-col gap-4 shadow-[0_0_20px_rgba(249,115,22,0.1)] animate-scale-in relative overflow-hidden">
                                        <div className="absolute top-0 right-0 w-40 h-40 bg-orange-500/10 rounded-full blur-[80px] -mr-20 -mt-20"></div>
                                        <div className="absolute bottom-0 left-0 w-32 h-32 bg-orange-600/5 rounded-full blur-[60px] -ml-16 -mb-16"></div>

                                        <div className="relative">
                                            <div className="flex items-center gap-2 mb-4 pb-2 border-b border-white/10">
                                                <div className="w-2 h-2 rounded-full bg-orange-500 shadow-[0_0_8px_rgba(249,115,22,0.8)] animate-pulse"></div>
                                                <span className="text-orange-500 text-[10px] font-black uppercase tracking-[0.2em]">Configuración y Margen Brokergy</span>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 mb-6">
                                                <div className="space-y-2">
                                                    <Label htmlFor="private-cae-so">Precio CAE S.O. (€/MWh)</Label>
                                                    <Input
                                                        id="private-cae-so"
                                                        type="number"
                                                        className="bg-slate-950/80 border-orange-500/40 text-orange-100 focus:border-orange-500 focus:ring-orange-500/20"
                                                        value={inputs.caePriceSO}
                                                        onChange={e => handleChange('caePriceSO', parseFloat(e.target.value) || 0)}
                                                    />
                                                </div>

                                                {/* COSTE DEL INFORME DE VERIFICACIÓN.
                                                    No es un coste nuestro: lo paga el Sujeto Obligado
                                                    (misma regla que en el lote). Se teclea aquí porque
                                                    repercutido sobre el ahorro dice lo que le sale a ÉL
                                                    el MWh, y con la equivalencia financiera, hasta dónde
                                                    se le puede pedir por este expediente.

                                                    Nace PLEGADO: es para casos puntuales, y un campo más
                                                    en la fila del precio del S.O. cambiaría la pantalla
                                                    de todas las oportunidades para lo que se usa en unas
                                                    pocas. */}
                                                {(verifAbierto || Number(inputs.costeVerificacion) > 0) ? (
                                                    <div className="space-y-2 animate-fade-in">
                                                        <div className="flex items-center justify-between gap-2">
                                                            <Label htmlFor="private-coste-verif">
                                                                Informe de verificación (€)
                                                            </Label>
                                                            {/* Quitarlo BORRA el importe: dejar el campo a la
                                                                vista con un valor suelto invitaría a creer que
                                                                sigue contando cuando ya no se ve. */}
                                                            <button
                                                                type="button"
                                                                onClick={() => { setVerifAbierto(false); handleChange('costeVerificacion', 0); }}
                                                                className="text-slate-600 hover:text-orange-400 text-[10px] font-black uppercase tracking-wider transition-colors"
                                                                title="Quitar el coste de verificación de esta simulación"
                                                            >
                                                                Quitar
                                                            </button>
                                                        </div>
                                                        <Input
                                                            id="private-coste-verif"
                                                            type="number"
                                                            min="0"
                                                            placeholder="0"
                                                            autoFocus={verifAbierto}
                                                            className="bg-slate-950/80 border-orange-500/40 text-orange-100 focus:border-orange-500 focus:ring-orange-500/20"
                                                            value={inputs.costeVerificacion || ''}
                                                            onChange={e => handleChange('costeVerificacion', parseFloat(e.target.value) || 0)}
                                                        />
                                                    </div>
                                                ) : (
                                                    <div className="flex flex-col justify-end pb-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => setVerifAbierto(true)}
                                                            className="text-left text-[10px] font-black uppercase tracking-[0.1em] text-slate-500 hover:text-orange-400 transition-colors"
                                                            title="Qué le costaría al Sujeto Obligado este expediente, con la verificación repercutida"
                                                        >
                                                            + Coste de verificación
                                                        </button>
                                                    </div>
                                                )}

                                                <div className="flex flex-col justify-end pb-1.5">
                                                    <label className="flex items-center gap-3 cursor-pointer group">
                                                        <div className="relative flex items-center">
                                                            <input
                                                                type="checkbox"
                                                                className="peer sr-only"
                                                                checked={inputs.includeItp}
                                                                onChange={e => handleChange('includeItp', e.target.checked)}
                                                            />
                                                            <div className="w-9 h-5 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                        </div>
                                                        <span className="text-[10px] font-black uppercase tracking-[0.1em] text-slate-400 group-hover:text-orange-400 transition-colors">
                                                            ¿Reducir ITP?
                                                            {inputs.includeItp && (
                                                                <span className="ml-1 text-orange-500 font-mono">({inputs.itpPercent}%)</span>
                                                            )}
                                                        </span>
                                                    </label>
                                                </div>

                                                <div className="flex flex-col justify-end pb-1.5">
                                                    <label className="flex items-center gap-3 cursor-pointer group">
                                                        <div className="relative flex items-center">
                                                            <input
                                                                type="checkbox"
                                                                className="peer sr-only"
                                                                checked={inputs.includeCommission}
                                                                onChange={e => handleChange('includeCommission', e.target.checked)}
                                                            />
                                                            <div className="w-9 h-5 bg-transparent rounded-full peer border border-orange-500 peer-checked:after:translate-x-full after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-orange-500 after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-orange-500 peer-checked:after:bg-white"></div>
                                                        </div>
                                                        <span className="text-[10px] font-black uppercase tracking-[0.1em] text-slate-400 group-hover:text-orange-400 transition-colors">
                                                            ¿Incluir Comisión?
                                                        </span>
                                                    </label>
                                                </div>
                                            </div>

                                            {inputs.includeItp && (
                                                <div className="animate-fade-in space-y-2 mb-6 p-4 rounded-xl bg-slate-950/40 border border-orange-500/20">
                                                    <Label htmlFor="private-itp-percent">Porcentaje de ITP (%)</Label>
                                                    <Input
                                                        id="private-itp-percent"
                                                        type="number"
                                                        step="1"
                                                        max="100"
                                                        min="0"
                                                        className="bg-slate-900 border-orange-500/40 text-orange-100 focus:border-orange-500 h-9"
                                                        value={inputs.itpPercent}
                                                        onChange={e => handleChange('itpPercent', parseFloat(e.target.value) || 0)}
                                                    />
                                                </div>
                                            )}

                                            {inputs.includeCommission && (
                                                <div className="animate-fade-in space-y-6 mb-6 p-4 rounded-xl bg-slate-950/40 border border-orange-500/20">
                                                    {/* La comisión se pacta de las dos maneras: unos partners la
                                                        piden en €/MWh y otros como un % de LO QUE SE LE OFRECE
                                                        AL CLIENTE (su precio CAE, antes de restarle la comisión).
                                                        Se guarda SIEMPRE en €/MWh (es lo que consume el cálculo);
                                                        el % es solo otra forma de teclear lo mismo, y por eso al
                                                        escribir en un lado se recalcula el otro. Fuente única del
                                                        criterio: logic/comisionPartner.js. */}
                                                    {(() => {
                                                        const precioCliente = parseFloat(inputs.caePriceClient) || 0;
                                                        const comision = parseFloat(inputs.caePricePrescriptor) || 0;
                                                        const pct = pctDeComision(comision, precioCliente);
                                                        return (
                                                            <div className="grid grid-cols-2 gap-3">
                                                                <div className="space-y-2">
                                                                    <Label htmlFor="private-cae-prescriptor">Comisión Prescriptor (€/MWh)</Label>
                                                                    <Input
                                                                        id="private-cae-prescriptor"
                                                                        type="number"
                                                                        className="bg-slate-900 border-orange-500/40 text-orange-100 focus:border-orange-500 h-9"
                                                                        value={inputs.caePricePrescriptor}
                                                                        onChange={e => handleChange('caePricePrescriptor', parseFloat(e.target.value) || 0)}
                                                                    />
                                                                </div>
                                                                <div className="space-y-2">
                                                                    <Label htmlFor="private-cae-prescriptor-pct">
                                                                        Comisión (%) <span className="text-slate-500 font-normal normal-case">s/ {precioCliente || '—'} €/MWh cliente</span>
                                                                    </Label>
                                                                    <Input
                                                                        id="private-cae-prescriptor-pct"
                                                                        type="number"
                                                                        step="0.1"
                                                                        min="0"
                                                                        disabled={precioCliente <= 0}
                                                                        title={precioCliente > 0 ? 'Porcentaje sobre el precio CAE que se le ofrece al cliente' : 'Introduce antes el precio CAE del cliente'}
                                                                        className="bg-slate-900 border-orange-500/40 text-orange-100 focus:border-orange-500 h-9 disabled:opacity-40"
                                                                        value={pct || (comision ? 0 : '')}
                                                                        onChange={e => {
                                                                            handleChange('caePricePrescriptor', comisionDePct(e.target.value, precioCliente));
                                                                        }}
                                                                    />
                                                                </div>
                                                            </div>
                                                        );
                                                    })()}

                                                    <div className="space-y-3">
                                                        <Label>Restar la comisión del prescriptor de:</Label>
                                                        <div className="flex bg-slate-950/80 rounded-xl p-1.5 border border-slate-700 min-h-[52px] shadow-inner">
                                                            <button
                                                                type="button"
                                                                onClick={() => handleChange('prescriptorMode', 'client')}
                                                                className={`flex-1 text-[11px] font-black uppercase tracking-wider rounded-lg transition-all duration-300 ${inputs.prescriptorMode === 'client' ? 'bg-orange-600 text-white shadow-[0_0_15px_rgba(234,88,12,0.4)]' : 'text-slate-500 hover:text-orange-400 hover:bg-white/5'}`}
                                                            >
                                                                Cliente
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleChange('prescriptorMode', 'brokergy')}
                                                                className={`flex-1 text-[11px] font-black uppercase tracking-wider rounded-lg transition-all duration-300 ${inputs.prescriptorMode === 'brokergy' ? 'bg-orange-600 text-white shadow-[0_0_15px_rgba(234,88,12,0.4)]' : 'text-slate-500 hover:text-orange-400 hover:bg-white/5'}`}
                                                            >
                                                                Brokergy
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => handleChange('prescriptorMode', 'both')}
                                                                className={`flex-1 text-[11px] font-black uppercase tracking-wider rounded-lg transition-all duration-300 ${inputs.prescriptorMode === 'both' ? 'bg-orange-600 text-white shadow-[0_0_15px_rgba(234,88,12,0.4)]' : 'text-slate-500 hover:text-orange-400 hover:bg-white/5'}`}
                                                            >
                                                                Ambos
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                             <div className="flex flex-col gap-1.5 p-4 bg-orange-500/10 rounded-2xl border border-orange-500/30 shadow-[inset_0_0_20px_rgba(249,115,22,0.05)]">
                                                {/* BENEFICIO NETO */}
                                                {!result.financialsRes080 ? (
                                                    <div className="flex justify-between items-center gap-4">
                                                        <span className="text-orange-400/70 text-[10px] font-bold uppercase tracking-wider leading-tight">Beneficio Brokergy Neto</span>
                                                        <span className="text-orange-500 font-mono font-black text-2xl sm:text-3xl whitespace-nowrap drop-shadow-[0_0_10px_rgba(249,115,22,0.3)]">
                                                            {formatDisplay(result.financials.profitBrokergy?.toFixed(2))} €
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-2">
                                                        <span className="text-orange-400/70 text-[9px] font-black uppercase tracking-[0.2em] block mb-1">Beneficio Brokergy Neto</span>
                                                        <div className="flex justify-between items-center gap-4 py-1.5 border-b border-orange-500/10">
                                                            <span className="text-orange-300/40 text-[10px] font-bold uppercase tracking-wider">Aero (RES060)</span>
                                                            <span className="text-orange-500 font-mono font-black text-xl whitespace-nowrap">
                                                                {formatDisplay(result.financials.profitBrokergy?.toFixed(2))} €
                                                            </span>
                                                        </div>
                                                        <div className="flex justify-between items-center gap-4 py-1.5">
                                                            <span className="text-cyan-400/60 text-[10px] font-bold uppercase tracking-wider font-black">Reforma (RES080)</span>
                                                            <span className="text-orange-500 font-mono font-black text-xl whitespace-nowrap">
                                                                {formatDisplay(result.financialsRes080.profitBrokergy?.toFixed(2))} €
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}

                                                {/* PAGO PRESCRIPTOR */}
                                                {!result.financialsRes080 ? (
                                                    <div className="flex justify-between items-center py-2 border-t border-orange-500/20 mt-1 gap-4">
                                                        <span className="text-orange-300/60 text-[10px] font-bold uppercase tracking-wider">Pago a Prescriptor</span>
                                                        <span className="text-orange-400 font-mono font-bold text-base sm:text-lg whitespace-nowrap">
                                                            {formatDisplay((result.totalPrescriptor || result.financials.totalPrescriptor)?.toFixed(2))} €
                                                        </span>
                                                    </div>
                                                ) : (
                                                    <div className="space-y-1.5 pt-2 border-t border-orange-500/20 mt-1">
                                                        <div className="flex justify-between items-center gap-4">
                                                            <span className="text-orange-300/40 text-[9px] font-bold uppercase tracking-wider">Pago Prescr. RES060</span>
                                                            <span className="text-orange-400 font-mono font-bold text-sm whitespace-nowrap">
                                                                {formatDisplay((result.financials.totalPrescriptor)?.toFixed(2))} €
                                                            </span>
                                                        </div>
                                                        <div className="flex justify-between items-center gap-4">
                                                            <span className="text-orange-300/40 text-[9px] font-bold uppercase tracking-wider">Pago Prescr. RES080</span>
                                                            <span className="text-orange-400 font-mono font-bold text-sm whitespace-nowrap">
                                                                {formatDisplay((result.financialsRes080.totalPrescriptor)?.toFixed(2))} €
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}

                                                {/* ITP RETENCIÓN */}
                                                {result.financials.includeItp && (
                                                    <div className="flex justify-between items-center py-2 border-t border-orange-500/20 mt-1 gap-4">
                                                        <span className="text-orange-300/60 text-[10px] font-bold uppercase tracking-wider flex items-center gap-1">
                                                            Retención ITP 
                                                            <span className="bg-orange-500/20 text-orange-400 px-1.5 py-0.5 rounded text-[8px] border border-orange-500/30">
                                                                {result.financials.itpPercent}%
                                                            </span>
                                                        </span>
                                                        <div className="text-right">
                                                            {result.financialsRes080 ? (
                                                                <div className="flex flex-col items-end">
                                                                    <span className="text-red-400/60 font-mono font-bold text-[10px] whitespace-nowrap leading-none">- {formatDisplay(result.financials.itpCost?.toFixed(2))} € (060)</span>
                                                                    <span className="text-red-400/90 font-mono font-black text-xs whitespace-nowrap mt-1">- {formatDisplay(result.financialsRes080.itpCost?.toFixed(2))} € (080)</span>
                                                                </div>
                                                            ) : (
                                                                <span className="text-red-400/80 font-mono font-bold text-base sm:text-lg whitespace-nowrap">
                                                                    - {formatDisplay(result.financials.itpCost?.toFixed(2))} €
                                                                </span>
                                                            )}
                                                        </div>
                                                    </div>
                                                )}

                                                <div className="flex justify-start text-[10px] text-orange-500/40 font-bold uppercase tracking-widest mt-1">
                                                    <span>Margen Neto: {result.financials.caePriceBrokergy.toLocaleString('es-ES', { maximumFractionDigits: 0 })} €/MWh</span>
                                                </div>

                                                {/* LO QUE LE CUESTA AL SUJETO OBLIGADO.
                                                    Solo aparece con un coste de verificación tecleado: sin
                                                    él estas tres cifras serían el precio del S.O. repetido
                                                    tres veces, y una fila que sale siempre y nunca dice
                                                    nada es la que se deja de leer. */}
                                                {result.financials.costeVerificacion > 0 && (
                                                    <div className="mt-3 pt-3 border-t border-orange-500/20 space-y-1.5 animate-fade-in">
                                                        <div className="flex items-center justify-between gap-3">
                                                            <span className="text-orange-300/60 text-[9px] font-black uppercase tracking-[0.15em]">Le cuesta al S.O.</span>
                                                            <span className="text-orange-200 font-mono font-black text-sm whitespace-nowrap">
                                                                {result.financials.costeSoMwh.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh
                                                            </span>
                                                        </div>
                                                        <div className="flex items-center justify-between gap-3">
                                                            <span className="text-slate-500 text-[9px] font-bold uppercase tracking-wider">
                                                                Verificación repercutida
                                                            </span>
                                                            <span className="text-slate-400 font-mono text-[11px] whitespace-nowrap">
                                                                {result.financials.costeVerificacion.toLocaleString('es-ES', { maximumFractionDigits: 2 })} € ÷ {result.financials.savingsMwh.toLocaleString('es-ES', { maximumFractionDigits: 2 })} MWh = {result.financials.costeVerifMwh.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh
                                                            </span>
                                                        </div>
                                                        {/* El TECHO: por encima de la equivalencia financiera
                                                            al S.O. le sale más barato pagar al FNEE. */}
                                                        <div className="flex items-center justify-between gap-3 pt-1.5 border-t border-orange-500/10">
                                                            <span className="text-emerald-400/70 text-[9px] font-black uppercase tracking-[0.15em]">
                                                                Máximo que se le puede pedir
                                                            </span>
                                                            <span className={`font-mono font-black text-sm whitespace-nowrap ${
                                                                result.financials.ahorroSoMwh >= 0 ? 'text-emerald-400' : 'text-red-400'
                                                            }`}>
                                                                {result.financials.techoPrecioSo.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh
                                                            </span>
                                                        </div>
                                                        <p className={`text-[10px] leading-snug ${result.financials.ahorroSoMwh >= 0 ? 'text-slate-500' : 'text-red-400/90 font-bold'}`}>
                                                            {result.financials.ahorroSoMwh >= 0 ? (
                                                                <>
                                                                    Con {parseFloat(inputs.caePriceSO || 0).toLocaleString('es-ES')} €/MWh se ahorra{' '}
                                                                    <strong className="text-emerald-400/90">
                                                                        {result.financials.ahorroSoMwh.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh
                                                                    </strong>{' '}
                                                                    ({Math.round(result.financials.ahorroSoPct)} %) frente a los{' '}
                                                                    {result.financials.equivalenciaFinanciera.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh
                                                                    {' '}de la equivalencia financiera — son{' '}
                                                                    {Math.round(result.financials.ahorroSoTotal).toLocaleString('es-ES')} € en este expediente.
                                                                </>
                                                            ) : (
                                                                <>
                                                                    A {parseFloat(inputs.caePriceSO || 0).toLocaleString('es-ES')} €/MWh le sale MÁS CARO que
                                                                    pagar al FNEE ({result.financials.equivalenciaFinanciera.toLocaleString('es-ES', { maximumFractionDigits: 2 })} €/MWh):
                                                                    con esta verificación no compraría el expediente.
                                                                </>
                                                            )}
                                                        </p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    )}
                </div>
                )}
            </div>
        </SectionCard>


        {/* CÁLCULO REAL de un RES080: los dos certificados en un popup (ceeSeed.seedCalculoRealReforma) */}
        {inputs.isReforma && (() => {
            const ya = ceesCargadosReforma(inputs);
            return (
                <CeeRealModal
                    isOpen={showCeeReal}
                    onClose={() => setShowCeeReal(false)}
                    inicial={ya.inicial}
                    final={ya.final}
                    propio={ya.propio}
                    onConfirm={(sel) => {
                        onInputChange(prev => ({ ...prev, ...seedCalculoRealReforma({ ...sel, inputs: prev }) }));
                        setShowCeeReal(false);
                    }}
                />
            );
        })()}

        {/* CARGA DE CEE (Cálculo Real RES060): popup que lee XML/PDF/fotos */}
        <CeeUploadModal
            isOpen={showCeeLoad}
            onClose={() => setShowCeeLoad(false)}
            title={inputs.cee_previo ? 'Sustituir CEE' : 'Cargar CEE'}
            subtitle="Sube el CEE del cliente (.xml exacto, o PDF/fotos con OCR). Rellenaremos la demanda de calefacción y la superficie, y guardaremos sus datos para la comparativa."
            onLoaded={(data) => { applyCeePrevio(data); setShowCeeLoad(false); }}
        />

        {leyendoPlaca && (
            <LeerPlacaModal
                onClose={() => setLeyendoPlaca(false)}
                onElegir={aplicarModeloLeido}
            />
        )}
        </>
    );
}
