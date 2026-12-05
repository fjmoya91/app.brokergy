import React, { useRef, useState, useCallback, useEffect } from 'react';
import axios from 'axios';
import confetti from 'canvas-confetti';
import { useAuth } from '../../../context/AuthContext';
import { useModal } from '../../../context/ModalContext';
import { BOILER_EFFICIENCIES, redondeaScop } from '../../calculator/logic/calculation';
import { buildInstalacionAddress, empresaInstaladora, empresasActuacion } from '../utils/docGenerators';
import { calcCifo } from '../logic/calcCifo';
import { esTermoElectrico, esAcumuladorAcs } from '../logic/aerotermiaUnits';
// Qué fichas técnicas lleva ESTE expediente: una por MODELO distinto de bomba de
// calor, no una por hueco. FUENTE ÚNICA con las rutas y con cifoService.
import { instaladorContacts, defaultContactIds, avisoReparto, priorizarPorRol,
    contactosDeLaActuacion, defaultContactIdsActuacion } from '../utils/docContacts';
import { ContactoPickRow, NotaVariosDestinatarios } from './ContactoPickRow';
import { resolveFichaSlots, ftAttachmentSlots, ftSlotId, ftTypeFromSlotId } from '../logic/fichasTecnicas';
import { GuardarEnCatalogoGate } from '../../ventanas/components/GuardarEnCatalogoGate';
// La ficha del catálogo cuando son VARIOS papeles (ficha + EPREL + etiqueta).
import ConsolidarFichaModal from './ConsolidarFichaModal';
import { puedeConsolidar, resumenPartes } from '../logic/fichaConsolidable';
import { postEmail } from '../../../utils/emailFallback';
// Canal de envío de la barra inferior — COMPARTIDO con los otros popups de envío.
import { CanalChip, avisoCanales } from '../../../components/CanalChip';
// FUENTE ÚNICA del documento CIFO (derivación + HTML + CSS). El mismo módulo lo
// consume el backend (cifoService.js) por import() dinámico, así que el PDF sale
// idéntico por app y por generación automática. NO dupliques la maquetación aquí.
import { deriveCifoData, buildCifoHtml, buildDocCss, formatDateSpanish, EMITTER_OPTIONS } from '../logic/cifoDoc';
import { useInerciaCatalogo } from '../utils/useInerciaCatalogo';
import { aplicaInerciaFm, inerciaFm, ORIGEN_CARTA_INERCIA } from '../logic/inerciaFm';
// Orden de los anexos + páginas excluidas de cada uno (documentacion.cifo_annex_prefs).
import {
    readAnnexPrefs, orderAttachments, orderFromAttachments,
    excludedPagesFor, prepareAnnexAttachments, buildAnnexPayload, formatPageRanges
} from '../logic/annexPrefs';
import AnexoPaginasModal from './AnexoPaginasModal';
// Qué le falta al INSTALADOR y con qué texto se le pide. FUENTE ÚNICA con el
// popup de la Memoria RITE, con la ruta de envío y con la página pública.
import { estadoInstalador, mensajeInstalador, enlaceInstalador,
    opcionesFirmanteCifo, firmanteCifoRol } from '../logic/instaladorPendientes';
import { DocsInstaladorPicker } from './DocsInstaladorPicker';
// La placa de la unidad exterior que justifica el COP del Anexo VI (SCOP_dhw).
import { usePlacaScopAcs } from '../logic/usePlacaScopAcs';
import { PlacaScopAcsBanda } from './PlacaScopAcsBanda';
// Quién firma cada documento, y poder arreglarlo sin salir del envío.
import { FirmantesEnvio } from './FirmantesEnvio';
// Revisar lo que se manda sin salir del envío, y pedir aquí lo que le falta a la
// Memoria RITE. El visor es el mismo que el del envío de anexos del cliente.
import { VisorDocumentosEnvio } from './VisorDocumentosEnvio';
import { RiteDatosPendientes } from './RiteDatosPendientes';

const APP_BASE_URL = 'https://app.brokergy.es';

// Origen de la app para servir assets (foto de portada, fuentes) con URL ABSOLUTA
// — Puppeteer (backend) renderiza con `setContent` (base about:blank), así que las
// rutas relativas no cargan. Mismo patrón que CertificadoRes080Modal/docGenerators.
const APP_URL = import.meta.env.VITE_APP_URL || (typeof window !== 'undefined' ? window.location.origin : '');

// IMPORTANTE: este documento lo firma la EMPRESA INSTALADORA (representante legal
// o autónomo), nunca Brokergy. Por eso, a diferencia del Certificado RES080, aquí
// NO debe aparecer el logo/wordmark/tagline/contacto de Brokergy en ninguna página
// (cabecera, pie, portada). La identidad que se muestra en la portada es la de la
// empresa instaladora (mismos datos que la tabla "Datos de la empresa instaladora").

// `rechazo` ({ motivo, label }): el modal se ha abierto desde el rechazo del CIFO
// firmado, para regenerarlo y reenviarlo corregido. Añade la plantilla de mensaje
// "Corrección" y el aviso de cabecera con el motivo. Mientras el CIFO esté rechazado
// y sin reenviar, el backend NO sirve el borrador en /subir-cifo (rechazoBorrador en
// utils/docValidacion): la única salida es corregir, regenerar y volver a enviar.
export function CertificadoCifoModal({ isOpen, onClose, expediente, results, rechazo = null, attachments: externalAttachments, onAttachmentsChange, onSaveDrive, onSaveFichaLink, onSaveExtraAnnexes, onSaveAnnexPrefs, onMarkSent, onSaveDocFields }) {
    const { user } = useAuth();
    const { showConfirm } = useModal();
    // Vía FM (RES060FM): la hoja de inercia imprime el mínimo del fabricante con su
    // fuente, que está en el catálogo (logic/inerciaFm.js).
    const inerciaCatalogo = useInerciaCatalogo(expediente?.numero_expediente, expediente?.instalacion);
    const resultsCifo = inerciaCatalogo ? { ...(results || {}), inerciaCatalogo } : results;
    const containerRef = useRef(null);
    const [generating, setGenerating] = useState(false);
    const [savingDrive, setSavingDrive] = useState(false);
    const [sendingEmail, setSendingEmail] = useState(false);
    const [sendingWhatsapp, setSendingWhatsapp] = useState(false);
    const [scale, setScale] = useState(1);

    // ── Envío del CIFO al instalador (contacto + plantilla + Email/WhatsApp) ──
    const [sendOpen, setSendOpen] = useState(false);
    // Ficha del instalador reléida tras editarla desde el propio envío. El
    // documento se genera con el `expediente` que llegó por prop, así que sin
    // esto el PDF saldría con el firmante VIEJO: se inyecta abajo (expedienteDoc).
    const [presRefrescada, setPresRefrescada] = useState(null);
    const [waReady, setWaReady] = useState(null);                 // null = sin comprobar
    // El estado de WhatsApp se consultaba UNA vez, al abrir el popup. La sesión
    // del servidor se cae y vuelve sola (cada deploy la reinicia y tarda unos
    // minutos), así que el canal se quedaba muerto hasta cerrar y reabrir, con
    // WhatsApp ya disponible. Se reintenta SOLO mientras conste caído.
    useEffect(() => {
        if (!sendOpen || waReady !== false) return;
        const t = setInterval(() => {
            axios.get('/api/whatsapp/status')
                .then(r => { if (r.data?.ready) setWaReady(true); })
                .catch(() => { });
        }, 10000);
        return () => clearInterval(t);
    }, [sendOpen, waReady]);
    const [selectedIds, setSelectedIds] = useState([]);          // varios destinatarios
    // Cuál de las DOS empresas firma el CIFO en este envío. `null` = lo que tenga
    // sellado el expediente (o la habilitada, que es el comportamiento de siempre).
    const [firmanteRolSel, setFirmanteRolSel] = useState(null);
    const [manualContact, setManualContact] = useState({ name: '', phone: '', email: '' });
    const [templateKey, setTemplateKey] = useState('primera');   // 'primera' | 'requerimiento' | 'correccion'
    const [sendMessage, setSendMessage] = useState('');
    const [sendStatus, setSendStatus] = useState(null);          // { ok, text }
    const [channels, setChannels] = useState({ email: true, whatsapp: true }); // canales elegidos en el popup
    const [sendPhase, setSendPhase] = useState(null);            // null | 'sending' | 'done' → overlay de envío
    const [sendResults, setSendResults] = useState([]);          // [{ channel, status: 'ok'|'fail'|'unavailable', text }]
    // Qué se manda en este envío: el CIFO y, si también nos falta, la
    // documentación RITE. `riteBloqueo` explica por qué NO se puede ofrecer.
    const [sendDocsSel, setSendDocsSel] = useState(['cifo']);
    const [riteBloqueo, setRiteBloqueo] = useState('Comprobando…');
    // Lo que el /check dice que le falta a la Memoria RITE: se PIDE en el propio
    // envío (RiteDatosPendientes) en vez de mandar a Documentación.
    const [riteCheck, setRiteCheck] = useState(null);
    // Visor de lo que sale: null | 'cifo' | 'rite_borrador' | 'rite_memoria'.
    const [verDoc, setVerDoc] = useState(null);
    // La documentación RITE para VERLA: la MISMA llamada que la genera para el
    // envío (/memoria-rite/files, sin tocar Drive ni BD). Se pide al abrir el
    // visor y se olvida en cuanto cambia algo que la memoria imprime.
    const [riteFiles, setRiteFiles] = useState({ estado: 'idle', files: [], error: '' });
    // Empresa con VARIOS técnicos habilitados: cuál firma la memoria de ESTE
    // expediente (null = el de por defecto). Mismo guardado que el popup RITE.
    const [tecnicoRiteDni, setTecnicoRiteDni] = useState(expediente?.documentacion?.memoria_rite_tecnico?.dni || null);
    const [guardandoTecnico, setGuardandoTecnico] = useState(false);
    const elegirTecnicoRite = async (dni) => {
        const antes = tecnicoRiteDni;
        setTecnicoRiteDni(dni);
        setGuardandoTecnico(true);
        try {
            await axios.put(`/api/expedientes/${expediente.id}/memoria-rite/tecnico`, { dni });
            setRiteFiles({ estado: 'idle', files: [], error: '' });
        } catch {
            setTecnicoRiteDni(antes);
        } finally {
            setGuardandoTecnico(false);
        }
    };

    // El padre ahora pasa siempre los attachments fijos en su state efímero;
    // mantenemos el fallback por si llegan vacíos.
    const attachments = externalAttachments || ftAttachmentSlots(expediente?.instalacion);
    // IMPORTANTE: pasamos el updater function tal cual al setter del padre
    // (que es un useState setter y sabe encadenarlos). Si resolvieramos aquí
    // con `newVal(attachments)` se introduciría un stale closure: cuando dos
    // updates async corren en paralelo (loadFichaSlot 'cal' + 'acs'), el
    // segundo leería el `attachments` del render previo (sin el cambio del
    // primero) y solo se conservaría el último.
    const setAttachments = (newVal) => {
        if (onAttachmentsChange) onAttachmentsChange(newVal);
    };

    const [isAnexosOpen, setIsAnexosOpen] = useState(false);
    const [loadingFichas, setLoadingFichas] = useState({ cal: false, acs: false });
    const [resyncingType, setResyncingType] = useState(null);
    // Puerta de "guardar también en el catálogo" antes de subir una ficha a un
    // hueco fijo. Guarda el fichero elegido hasta que se contesta.
    const [fichaPendiente, setFichaPendiente] = useState(null);   // { slotId, file }

    const [uploadingExtra, setUploadingExtra] = useState(false);
    const [extraProgress, setExtraProgress] = useState({ done: 0, total: 0 });
    const [draggedId, setDraggedId] = useState(null);
    const [isGlobalDragging, setIsGlobalDragging] = useState(false);

    // Orden de los anexos + páginas excluidas de cada uno. Se persisten en
    // documentacion.cifo_annex_prefs, así que valen igual para la descarga, el
    // guardado en Drive, el envío al instalador y la generación automática (MCP).
    const [annexPrefs, setAnnexPrefs] = useState(() => readAnnexPrefs(expediente?.documentacion));
    const [pagesModalFor, setPagesModalFor] = useState(null);   // id del slot con el selector de páginas abierto
    // "Esto que ya has dado por bueno, guárdalo como LA ficha del modelo".
    const [consolidarAbierto, setConsolidarAbierto] = useState(false);

    // Solo re-leemos de BD al ABRIR: mientras el modal está abierto manda el estado
    // local (cada guardado del expediente dispara un refetch que, si llegase tarde,
    // desharía visualmente el último cambio de orden).
    useEffect(() => {
        if (isOpen) setAnnexPrefs(readAnnexPrefs(expediente?.documentacion));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, expediente?.id]);

    // Carga PDF.js (CDN) sólo cuando hace falta para renderizar el preview.
    // El resultado de la conversión NO se persiste ni se envía al backend
    // (el backend concatena los PDFs vectoriales originales con pdf-lib).
    const loadPdfJs = () => {
        if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
        return new Promise((resolve) => {
            const script = document.createElement('script');
            script.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js';
            script.onload = () => {
                window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
                resolve(window.pdfjsLib);
            };
            document.head.appendChild(script);
        });
    };

    const renderPdfBufferToImages = async (arrayBuffer) => {
        try {
            const pdfjs = await loadPdfJs();
            const loadingTask = pdfjs.getDocument({ data: new Uint8Array(arrayBuffer) });
            const pdf = await loadingTask.promise;
            const images = [];
            for (let i = 1; i <= pdf.numPages; i++) {
                const page = await pdf.getPage(i);
                const viewport = page.getViewport({ scale: 1.5 });
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');
                canvas.height = viewport.height;
                canvas.width = viewport.width;
                await page.render({ canvasContext: ctx, viewport }).promise;
                images.push(canvas.toDataURL('image/jpeg', 0.7));
            }
            return images;
        } catch (e) {
            console.warn('[CIFO preview] No se pudo renderizar el PDF para preview:', e.message);
            return [];
        }
    };

    // Construye un slot a partir de los metadatos devueltos por el backend.
    const makeSlotFile = ({ driveId, link, fileName, source, label, partes }) => ({
        driveId,
        link,
        name: fileName || label || 'Ficha técnica',
        source, // 'drive' | 'model_copy' | 'manual_upload'
        // Qué trae dentro la ficha del modelo cuando es un CONJUNTO (ficha del
        // fabricante + EPREL + etiqueta). Solo viene cuando el fichero ACABA de
        // copiarse del catálogo: sobre uno adoptado de la carpeta no se afirma.
        partes: partes || null,
    });

    const setSlot = (slotId, updater) => {
        setAttachments(prev => prev.map(a => a.id === slotId ? { ...a, ...updater(a) } : a));
    };

    // Descarga el PDF del slot en binario y lo rasteriza a imágenes para el
    // preview HTML. Async y no bloqueante: el slot se muestra listo en cuanto
    // hay metadatos, las páginas del preview llegan después.
    const hydrateSlotPreview = async (slotId, type) => {
        try {
            const res = await axios.get(`/api/expedientes/${expediente.id}/fichas-tecnicas/${type}`, {
                responseType: 'arraybuffer',
                validateStatus: s => s === 200
            });
            const images = await renderPdfBufferToImages(res.data);
            if (images.length === 0) return;
            setSlot(slotId, prev => ({ file: { ...(prev.file || {}), previewPages: images } }));
        } catch (e) {
            console.warn(`[CIFO preview] hydrate ${type} falló:`, e.message);
        }
    };

    // Intenta obtener metadatos de la ficha del expediente. Si 404, dispara
    // auto-copy desde el modelo y vuelve a intentar. Si tampoco hay modelo
    // o ficha en BD, marca el slot como missing con razón clara.
    const loadFichaSlot = useCallback(async (type) => {
        if (!expediente?.id) return;
        const slotId = ftSlotId(type);
        setLoadingFichas(p => ({ ...p, [type]: true }));
        try {
            const infoUrl = `/api/expedientes/${expediente.id}/fichas-tecnicas/${type}?info=1`;
            const res = await axios.get(infoUrl, { validateStatus: s => s === 200 || s === 404 });

            if (res.status === 200) {
                setSlot(slotId, () => ({
                    file: makeSlotFile({ driveId: res.data.driveId, link: res.data.link, fileName: res.data.fileName, source: 'drive' }),
                    missing: false, missingReason: null, missingModel: null
                }));
                hydrateSlotPreview(slotId, type);
                return;
            }

            // 404 → intentar auto-copy desde el modelo
            const copyRes = await axios.post(
                `/api/expedientes/${expediente.id}/fichas-tecnicas/auto-copy`,
                { type },
                { validateStatus: s => s === 200 || s === 400 || s === 404 }
            );
            if (copyRes.status === 200) {
                if (onSaveFichaLink) onSaveFichaLink(type, copyRes.data.link, copyRes.data.driveId);
                setSlot(slotId, () => ({
                    file: makeSlotFile({ driveId: copyRes.data.driveId, link: copyRes.data.link, fileName: null, source: 'model_copy', partes: copyRes.data.partes }),
                    missing: false, missingReason: null, missingModel: null
                }));
                hydrateSlotPreview(slotId, type);
            } else {
                setSlot(slotId, () => ({
                    file: null,
                    missing: true,
                    missingReason: copyRes.data?.error || 'unknown',
                    missingModel: copyRes.data?.model || null
                }));
            }
        } catch (err) {
            console.error(`[CIFO] loadFichaSlot(${type}) error:`, err);
            setSlot(slotId, () => ({ file: null, missing: true, missingReason: 'network_error' }));
        } finally {
            setLoadingFichas(p => ({ ...p, [type]: false }));
        }
    }, [expediente?.id, onSaveFichaLink]);

    const handleResync = async (type) => {
        if (!expediente?.id) return;
        const slotId = ftSlotId(type);
        setResyncingType(type);
        try {
            const copyRes = await axios.post(
                `/api/expedientes/${expediente.id}/fichas-tecnicas/auto-copy`,
                { type, force: true },
                { validateStatus: s => s === 200 || s === 400 || s === 404 }
            );
            if (copyRes.status === 200) {
                if (onSaveFichaLink) onSaveFichaLink(type, copyRes.data.link, copyRes.data.driveId);
                setSlot(slotId, () => ({
                    file: makeSlotFile({ driveId: copyRes.data.driveId, link: copyRes.data.link, fileName: null, source: 'model_copy', partes: copyRes.data.partes }),
                    missing: false, missingReason: null, missingModel: null
                }));
                hydrateSlotPreview(slotId, type);
            } else {
                setSlot(slotId, () => ({
                    file: null,
                    missing: true,
                    missingReason: copyRes.data?.error || 'unknown',
                    missingModel: copyRes.data?.model || null
                }));
            }
        } catch (err) {
            console.error(`[CIFO] resync(${type}) error:`, err);
        } finally {
            setResyncingType(null);
        }
    };

    // Subida manual a un slot fijo (cal/acs): sube a Drive con nombre canónico
    // vía POST /fichas-tecnicas/upload, luego recarga el slot por info=1.
    // Elegir el fichero NO lo sube todavía: si el hueco tiene un modelo del
    // catálogo detrás, primero se pregunta si la ficha se guarda también allí
    // (ver GuardarEnCatalogoGate). Sin modelo no hay a quién guardársela y se
    // sube directo: preguntar algo que no se puede contestar es un clic de peaje.
    const handleManualFixedUpload = (slotId, file) => {
        if (!file || !expediente?.id) return;
        const slot = resolveFichaSlots(expediente?.instalacion).find(s => s.id === slotId);
        if (slot?.modelId) { setFichaPendiente({ slotId, file, slot }); return; }
        return subirFichaFija(slotId, file);
    };

    const subirFichaFija = async (slotId, file, catalogo = null) => {
        if (!file || !expediente?.id) return;
        const type = ftTypeFromSlotId(slotId);
        if (!type) return;
        setLoadingFichas(p => ({ ...p, [type]: true }));
        try {
            // Convertimos el File a buffer en cliente para reaprovecharlo en el
            // preview (evita una segunda descarga del PDF que acabamos de subir).
            const arrayBuffer = await file.arrayBuffer();
            const base64 = arrayBufferToBase64(arrayBuffer);
            const { data } = await axios.post(`/api/expedientes/${expediente.id}/fichas-tecnicas/upload`, {
                base64, type, numexpte: expediente.numero_expediente,
                guardarEnCatalogo: !!catalogo?.guardarEnCatalogo,
                sustituirEnCatalogo: !!catalogo?.sustituirEnCatalogo,
            });
            if (onSaveFichaLink) onSaveFichaLink(type, data.link, data.driveId);
            if (catalogo?.guardarEnCatalogo && data.catalogo && !data.catalogo.ok) {
                alert(`⚠ La ficha se ha subido al expediente, pero NO se ha guardado en el catálogo (${data.catalogo.motivo}).`);
            }
            const previewPages = await renderPdfBufferToImages(arrayBuffer);
            setSlot(slotId, () => ({
                file: { ...makeSlotFile({ driveId: data.driveId, link: data.link, fileName: file.name, source: 'manual_upload' }), previewPages },
                missing: false, missingReason: null, missingModel: null
            }));
        } catch (err) {
            console.error('[CIFO] manualFixedUpload error:', err);
            alert('❌ Error al subir la ficha: ' + (err.response?.data?.error || err.message));
        } finally {
            setLoadingFichas(p => ({ ...p, [type]: false }));
        }
    };

    // Subida de un anexo "extra" (no es ficha cal/acs). Se persiste en
    // documentacion.cifo_extra_annexes vía POST /anexos-cifo/upload.
    const handleManualExtraUpload = async (file) => {
        if (!file || !expediente?.id) return;
        setUploadingExtra(true);
        try {
            const arrayBuffer = await file.arrayBuffer();
            const base64 = arrayBufferToBase64(arrayBuffer);
            const { data } = await axios.post(`/api/expedientes/${expediente.id}/anexos-cifo/upload`, {
                base64, fileName: file.name, label: file.name
            });
            const previewPages = await renderPdfBufferToImages(arrayBuffer);
            setAttachments(prev => [...prev, {
                id: `extra_${data.driveId}`,
                label: data.label,
                isExtra: true,
                file: { ...makeSlotFile({ driveId: data.driveId, link: data.link, fileName: data.fileName, source: 'manual_upload' }), previewPages }
            }]);
            if (onSaveExtraAnnexes) onSaveExtraAnnexes('add', { driveId: data.driveId, link: data.link, fileName: data.fileName, label: data.label });
        } catch (err) {
            console.error('[CIFO] manualExtraUpload error:', err);
            alert('❌ Error al subir el anexo: ' + (err.response?.data?.error || err.message));
        } finally {
            setUploadingExtra(false);
        }
    };

    // Sube VARIOS anexos extra de una tacada (arrastre múltiple o selección
    // múltiple en el explorador). En SERIE: cada subida persiste la lista de
    // anexos del expediente, dos a la vez se pisarían.
    const handleManualExtraUploads = async (fileList) => {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        for (let i = 0; i < files.length; i++) {
            setExtraProgress({ done: i, total: files.length });
            await handleManualExtraUpload(files[i]);
        }
        setExtraProgress({ done: 0, total: 0 });
    };

    const openExtraFilePicker = () => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.pdf';
        input.multiple = true;
        input.onchange = (e) => handleManualExtraUploads(e.target.files);
        input.click();
    };

    // Con varios ficheros en cola, `uploadingExtra` baja a false entre uno y otro:
    // esto mantiene el estado "subiendo" durante toda la tanda.
    const bulkUploading = uploadingExtra || extraProgress.total > 0;

    // ¿El arrastre trae ficheros del sistema? Si no, es un reordenado interno
    // de la lista y el cuadro no debe reaccionar como zona de subida.
    const dragHasFiles = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');

    // Soltar en CUALQUIER punto del cuadro de anexos = anexar los ficheros.
    const handleBoxDragOver = (e) => { if (!dragHasFiles(e)) return; e.preventDefault(); setIsGlobalDragging(true); };
    const handleBoxDragLeave = (e) => { if (e.currentTarget.contains(e.relatedTarget)) return; setIsGlobalDragging(false); };
    const handleBoxDrop = (e) => {
        if (!dragHasFiles(e)) return;
        e.preventDefault();
        setIsGlobalDragging(false);
        handleManualExtraUploads(e.dataTransfer.files);
    };

    const arrayBufferToBase64 = (arrayBuffer) => {
        const bytes = new Uint8Array(arrayBuffer);
        // En lotes para no saturar el call stack con PDFs grandes
        let binary = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(binary);
    };

    // Por ITEM, nunca por índice: la lista que se pinta va filtrada (el slot de ACS
    // se oculta si no se toca el ACS) y ordenada por prefs, así que el índice de
    // pantalla no coincide con el del array del padre.
    const removeAttachment = async (item) => {
        if (!item) return;
        if (item.required) {
            // Slot fijo: limpiamos el archivo localmente (no borramos de Drive)
            setAttachments(prev => prev.map(a => a.id === item.id ? { ...a, file: null, missing: false } : a));
            return;
        }
        // Anexo extra: borrar del backend + Drive
        if (item.file?.driveId && expediente?.id) {
            try {
                await axios.delete(`/api/expedientes/${expediente.id}/anexos-cifo/${item.file.driveId}`);
                if (onSaveExtraAnnexes) onSaveExtraAnnexes('remove', { driveId: item.file.driveId });
            } catch (err) {
                console.error('[CIFO] delete extra annex error:', err);
                alert('❌ Error al eliminar el anexo');
                return;
            }
        }
        setAttachments(prev => prev.filter(a => a.id !== item.id));
    };

    // Escritura ATÓMICA por endpoint propio (RPC cifo_annex_prefs_set): el
    // autoguardado del expediente reenvía `documentacion` entera y pisaría estas
    // claves, por eso están protegidas en el PUT (utils/mergeDocumentacion.js).
    const persistAnnexPrefs = async (next) => {
        setAnnexPrefs(next);
        if (onSaveAnnexPrefs) onSaveAnnexPrefs(next);
        if (!expediente?.id) return;
        try {
            await axios.put(`/api/expedientes/${expediente.id}/anexos-cifo/prefs`, next);
        } catch (err) {
            console.error('[CIFO] guardar preferencias de anexos falló:', err);
            alert('❌ No se pudo guardar el orden / recorte de los anexos.');
        }
    };

    // El backend ya lo ha escrito TODO (catálogo, slots, anexos retirados y
    // preferencias saneadas). Aquí solo se refleja, sin volver a persistir nada:
    // dos escrituras de lo mismo acaban divergiendo. Viene UN grupo por equipo.
    const aplicarConsolidacion = (r) => {
        const retirados = new Set(r.retirados || []);
        const porSlot = new Map((r.grupos || []).map(g => [g.slotId, g]));
        setAttachments(prev => prev
            .filter(a => !(a.isExtra && retirados.has(a.file?.driveId)))
            .map(a => {
                const g = porSlot.get(a.id);
                if (!g) return a;
                return {
                    ...a,
                    file: makeSlotFile({
                        driveId: g.driveId, link: g.link, fileName: g.fileName, source: 'model_copy',
                        partes: { paginas: g.paginas, piezas: g.partes },
                    }),
                    missing: false, missingReason: null, missingModel: null,
                };
            }));
        (r.grupos || []).forEach(g => onSaveFichaLink && onSaveFichaLink(g.type, g.link, g.driveId));
        (r.retirados || []).forEach(driveId => onSaveExtraAnnexes && onSaveExtraAnnexes('remove', { driveId }));
        if (r.prefs) {
            setAnnexPrefs(r.prefs);
            if (onSaveAnnexPrefs) onSaveAnnexPrefs(r.prefs);
        }
        // El fichero de cada hueco es OTRO (otro driveId): sin rehidratar, el
        // preview seguiría enseñando las páginas de la ficha anterior.
        (r.grupos || []).forEach(g => hydrateSlotPreview(g.slotId, g.type));
        // Un equipo que no se pudo guardar NO se traga: el catálogo de los otros ya
        // está escrito y hay que saber cuál falta por hacer.
        if ((r.fallidos || []).length > 0) {
            alert('⚠ No se pudo guardar la ficha de: '
                + r.fallidos.map(f => f.type).join(', ')
                + '. Las demás sí se han guardado.');
        }
    };

    const updateScale = useCallback(() => {
        if (!containerRef.current) return;
        const avail = containerRef.current.clientWidth - 48;
        setScale(avail < 794 ? avail / 794 : 1);
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        updateScale();
        const t = setTimeout(updateScale, 80);
        window.addEventListener('resize', updateScale);
        return () => { clearTimeout(t); window.removeEventListener('resize', updateScale); };
    }, [isOpen, updateScale]);

    // Carga automática de fichas técnicas al abrir el modal.
    useEffect(() => {
        if (!isOpen || !expediente?.id) return;
        // Un hueco por MODELO distinto: la cascada con equipos distintos carga la
        // ficha de cada uno, y el equipo que resuelve calefacción y ACS carga una
        // sola (antes se copiaba la misma dos veces y el PDF la llevaba repetida).
        resolveFichaSlots(expediente.instalacion).forEach(s => loadFichaSlot(s.type));

        // Hidratar el preview de los anexos extra que ya venían persistidos.
        // Para los extras descargamos el PDF de Drive vía el endpoint que sirve
        // ficheros (no hay endpoint dedicado para extras — usamos el de Drive
        // directo a través del backend; si no, podemos usar el iframe con link).
        // Por ahora rasterizamos descargando vía files.get autenticado del backend.
        const extras = (attachments || []).filter(a => a.isExtra && a.file?.driveId && !a.file.previewPages);
        extras.forEach(async (extra) => {
            try {
                const res = await axios.get(`/api/expedientes/${expediente.id}/anexos-cifo/${extra.file.driveId}/content`, {
                    responseType: 'arraybuffer',
                    validateStatus: s => s === 200
                });
                const imgs = await renderPdfBufferToImages(res.data);
                if (imgs.length > 0) {
                    setAttachments(prev => prev.map(a => a.id === extra.id
                        ? { ...a, file: { ...a.file, previewPages: imgs } }
                        : a));
                }
            } catch (e) {
                console.warn('[CIFO preview] extra hydrate falló:', extra.id, e.message);
            }
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, expediente?.id]);

    // La CARTA del fabricante sobre la inercia (Panasonic, Aquarea K, L, M y N; Fran,
    // 01/12/2026; «se aportará siempre», 05/12/2026): un CIFO FM de un modelo que la tiene
    // en el catálogo la lleva anexa, con o sin depósito. Al abrirse, el backend la copia
    // a la carpeta del expediente y la registra (idempotente); aquí se suma a los anexos
    // con su preview. Con otro equipo, `anexoInerciaVigente` la deja fuera (DocumentacionModule).
    const cartaPedida = useRef(null);
    useEffect(() => {
        if (!isOpen || !expediente?.id || !inerciaCatalogo) return;
        if (!aplicaInerciaFm(expediente.numero_expediente)) return;
        const fi = inerciaFm(expediente.instalacion || {}, inerciaCatalogo);
        const tiene = (expediente.documentacion?.cifo_extra_annexes || []).filter(e => e?.origen === ORIGEN_CARTA_INERCIA);
        const faltan = (fi.cartas || []).filter(c => !tiene.some(e => String(e.aerotermia_id) === String(c.id)));
        const clave = `${expediente.id}:${faltan.map(c => c.id).join(',')}`;
        if (!faltan.length || cartaPedida.current === clave) return;
        cartaPedida.current = clave;
        (async () => {
            try {
                const { data } = await axios.post(`/api/expedientes/${expediente.id}/anexos-cifo/inercia-fabricante`);
                for (const annex of (data?.cartas || [])) {
                    if (tiene.some(e => e.driveId === annex.driveId)) continue;
                    let previewPages;
                    try {
                        const res = await axios.get(`/api/expedientes/${expediente.id}/anexos-cifo/${annex.driveId}/content`, { responseType: 'arraybuffer', validateStatus: s => s === 200 });
                        previewPages = await renderPdfBufferToImages(res.data);
                    } catch (_) { /* sin preview: el PDF la lleva igual */ }
                    setAttachments(prev => prev.some(a => a.id === `extra_${annex.driveId}`) ? prev : [...prev, {
                        id: `extra_${annex.driveId}`, label: annex.label, isExtra: true,
                        file: { ...makeSlotFile({ driveId: annex.driveId, link: annex.link, fileName: annex.fileName, source: 'drive' }), ...(previewPages?.length ? { previewPages } : {}) },
                    }]);
                    if (onSaveExtraAnnexes) onSaveExtraAnnexes('add', annex);
                }
                for (const w of (data?.warnings || [])) console.warn('[CIFO] carta de inercia:', w);
            } catch (e) {
                console.warn('[CIFO] carta de inercia del fabricante:', e.message);
            }
        })();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, expediente?.id, inerciaCatalogo, expediente?.instalacion?.inercia_modo]);

    // La PLACA que justifica el COP del Anexo VI. Carga, elección y subida en
    // `PlacaScopAcs.jsx`, COMPARTIDO con el popup del Certificado RES080.
    const { placa: placaAcs, cargando: placaCargando, subiendo: placaSubiendo,
            elegir: elegirPlaca, subir: subirPlaca, recortar: recortarPlaca } = usePlacaScopAcs(expediente, isOpen);

    if (!isOpen || !expediente) return null;

    // ── DATA EXTRACTION ───────────────────────────────────────────────
    const op = expediente.oportunidades || {};
    const opInputs = op.datos_calculo || {};
    const inst = expediente.instalacion || {};
    const doc = expediente.documentacion || {};
    // Qué le falta al instalador además de este CIFO (fuente única).
    const estadoInst = estadoInstalador(doc);
    const cee = expediente.cee || {};
    const loc = expediente.ubicacion || {};
    const cli = expediente.clientes || expediente.cliente || {};
    // Empresa instaladora del certificado: el instalador habilitado que firma si
    // el asignado no lo está (ver `empresaInstaladora`).
    // Expediente con el que se GENERA el documento. Si se acaba de editar la ficha
    // del instalador, se usa la versión nueva — en el campo que corresponda:
    // sustituir `prescriptores_firmante` cuando no había delegación haría que
    // `empresasActuacion` creyera que la hay y el CIFO sacaría el bloque de dos
    // empresas (regla 26.b).
    const expedienteDoc = presRefrescada
        ? (expediente?.prescriptores_firmante
            ? { ...expediente, prescriptores_firmante: presRefrescada }
            : { ...expediente, prescriptores: presRefrescada })
        : expediente;
    const pres = empresaInstaladora(expedienteDoc);
    // LAS DOS empresas de la actuación. Con delegación, el CIFO lo puede firmar
    // cualquiera de ellas y se ELIGE aquí (su recuadro va en blanco, así que el
    // documento no cambia); sin delegación, `opcionesCifoFirma` viene vacío y el
    // popup se comporta exactamente como antes.
    const empresasAct = empresasActuacion(expedienteDoc);
    const opcionesCifoFirma = opcionesFirmanteCifo(empresasAct);
    const firmanteRol = firmanteCifoRol(empresasAct, firmanteRolSel ?? doc.cert_cifo_firmante_rol);
    const presFirmaCifo = (opcionesCifoFirma.find(o => o.rol === firmanteRol) || {}).pres || pres;
    // Quién firmará la Memoria RITE si se manda de paso (MISMA comprobación que
    // el popup del RITE: las dos superficies no pueden decir cosas distintas).
    // ⚠️ VA DESPUÉS de `pres`: leerlo antes es un TDZ que revienta el modal entero
    // con "Cannot access 'pres' before initialization" — y minificado ni siquiera
    // dice `pres`. `const` no se iza como `var`.
    const presFirmanteRite = expediente?.prescriptores_firmante || pres;

    const zoneStr = (op.datos_calculo?.zona || 'D3').toUpperCase();
    const zoneLabel = [
        'A3', 'A4', 'B3', 'B4', 'C1', 'C2', 'C3', 'C4', 'D1', 'D2', 'D3'
    ].includes(zoneStr) ? 'Cálido' : (zoneStr === 'E1' ? 'Medio' : 'Cálido');

    const numexpte = expediente.numero_expediente || '';
    const facturasList = (doc.facturas || []).map(f => f.numero_factura).filter(Boolean).join(', ') || '—';

    // Recalculado en vivo (igual que DocumentacionModule): el campo persistido
    // documentacion.fecha_inicio_cifo/fecha_fin_cifo puede quedar desfasado.
    const cifoDatesCert = calcCifo(doc);
    const fechaInicio = formatDateSpanish(cifoDatesCert.inicio || doc.fecha_inicio_cifo || doc.fecha_visita_cee_inicial);
    const fechaFin = formatDateSpanish(cifoDatesCert.fin || doc.fecha_fin_cifo || doc.fecha_firma_cee_final);

    // Vía FM (26RES060FM_N · 26RES093FM_N): el certificado sale como SU ficha FM y
    // con la cifra FM (cifoDoc.js → `data.fm`). Lo que impide generarlo se enseña
    // arriba, en la banda de la vía FM.
    const fmCifo = deriveCifoData({ expediente: expedienteDoc, results: resultsCifo }).fm;

    // Métricas para Header
    const kwhCabecera = fmCifo ? (fmCifo.res?.cae || 0) : (results?.savingsKwh || 0);
    const eurCabecera = fmCifo && results?.financialsRes060FC?.caeBonus > 0
        ? results.financialsRes060FC.caeBonus
        : kwhCabecera * (results?.price_kwh || 0.10);
    const aeKwh = Math.round(kwhCabecera).toLocaleString('es-ES');
    const beneficioStr = Math.round(eurCabecera).toLocaleString('es-ES');

    // La demanda y la superficie NO se resuelven aquí: las decide ceeBaseDocumento
    // dentro de deriveCifoData (cifoDoc.js), que es lo que este modal renderiza.
    // Había una copia que leía `cee.cee_final` a pelo y que ya no la leía nadie.

    // La D_ACS no se calcula aquí: la resuelve deriveCifoData (cifoDoc.js), que es
    // lo que este modal renderiza. Había una copia de la fórmula que solo entendía
    // 'xml' y 'cte' y que ya no la leía nadie.

    // Identificación Actuación (Location) — dirección de la INSTALACIÓN (vivienda
    // del Catastro/oportunidad), NUNCA el domicilio del cliente.
    const instAddr = buildInstalacionAddress(expediente);
    const locFullDir = instAddr.full || '—';
    const PROV_CCAA = {
        '04':'Andalucía','11':'Andalucía','14':'Andalucía','18':'Andalucía',
        '21':'Andalucía','23':'Andalucía','29':'Andalucía','41':'Andalucía',
        '22':'Aragón','44':'Aragón','50':'Aragón','33':'Asturias','07':'Islas Baleares',
        '35':'Canarias','38':'Canarias','39':'Cantabria','02':'Castilla-La Mancha',
        '13':'Castilla-La Mancha','16':'Castilla-La Mancha','19':'Castilla-La Mancha',
        '45':'Castilla-La Mancha','05':'Castilla y León','09':'Castilla y León',
        '24':'Castilla y León','34':'Castilla y León','37':'Castilla y León',
        '40':'Castilla y León','42':'Castilla y León','47':'Castilla y León',
        '49':'Castilla y León','08':'Cataluña','17':'Cataluña','25':'Cataluña',
        '43':'Cataluña','51':'Ceuta', '03':'Comunidad Valenciana','12':'Comunidad Valenciana',
        '46':'Comunidad Valenciana','06':'Extremadura','10':'Extremadura','15':'Galicia',
        '27':'Galicia','32':'Galicia','36':'Galicia','26':'La Rioja','28':'Comunidad de Madrid',
        '52':'Melilla','30':'Región de Murcia','31':'Navarra','01':'País Vasco','20':'País Vasco','48':'País Vasco',
    };

    const cp = instAddr.cp || opInputs.ccaa_cp || opInputs.cp || '';
    const provCode = cp ? String(cp).substring(0, 2).padStart(2, '0') : '';

    const locCA = (
        instAddr.ccaa ||
        (provCode ? PROV_CCAA[provCode] : '') ||
        '—'
    ).toUpperCase();
    const locRefCat = instAddr.refCatastral || '—';
    const locUtmX = inst.coord_x || loc.coord_x || opInputs.coordX || opInputs.coord_x || '—';
    const locUtmY = inst.coord_y || loc.coord_y || opInputs.coordY || opInputs.coord_y || '—';

    // Propietario (Client)
    const cliNombre = (cli.nombre_razon_social || cli.nombre || '—') + (cli.apellidos ? ` ${cli.apellidos}` : '');
    const cliNif = cli.nif || cli.dni || '—';
    const cliDir = `${cli.direccion || ''}, ${cli.codigo_postal || ''} ${cli.municipio || ''} (${cli.provincia || ''})`;
    const cliTlf = cli.tlf || cli.telefono || opInputs?.phone || '—';

    // Caldera Antigua Calefaccion
    const calExMarca = inst.caldera_antigua_cal?.marca || '—';
    const calExMod = inst.caldera_antigua_cal?.modelo || '—';
    const calExSerie = inst.caldera_antigua_cal?.numero_serie || '—';
    const boilerEffId = inst.caldera_antigua_cal?.rendimiento_id || 'default';
    const boilerEffEntry = BOILER_EFFICIENCIES.find(b => b.id === boilerEffId);
    
    const calExTipo = boilerEffEntry?.label || '—'; 
    const calExComb = calExTipo.split(',')[0] || '—'; 
    
    const etaBoiler = boilerEffEntry?.value || 0.92;
    const etaStr = etaBoiler.toFixed(2).replace('.', ',');

    // Aerotermia Calefaccion (3)
    const calNuMarca = inst.aerotermia_cal?.marca || '—';
    const calNuSerieEx = inst.aerotermia_cal?.numero_serie || inst.aerotermia_cal?.n_serie_ext || '—';
    const scopCalRaw = redondeaScop(inst.aerotermia_cal?.scop) || 0;
    const scopCalStr = scopCalRaw ? scopCalRaw.toFixed(2).replace('.', ',') : '—';

    // ACS
    const tieneAcs = inst.cambio_acs !== false;
    const acsExMarca = inst.caldera_antigua_acs?.marca || calExMarca;
    const acsExMod = inst.caldera_antigua_acs?.modelo || calExMod;
    const acsExSerie = inst.caldera_antigua_acs?.numero_serie || inst.caldera_antigua_acs?.n_serie || '—';
    
    const acsEffId = inst.caldera_antigua_acs?.rendimiento_id || boilerEffId;
    const acsEffEntry = BOILER_EFFICIENCIES.find(b => b.id === acsEffId);
    const acsExTipo = acsEffEntry?.label || calExTipo;
    const acsExComb = acsExTipo.split(',')[0] || '—';

    const acsNuMarca = tieneAcs ? (inst.misma_aerotermia_acs ? calNuMarca : inst.aerotermia_acs?.marca || '—') : '—';
    const acsNuSerieEx = tieneAcs ? (inst.misma_aerotermia_acs ? calNuSerieEx : inst.aerotermia_acs?.numero_serie || inst.aerotermia_acs?.n_serie_ext || '—') : '—';
    const scopAcsRaw = tieneAcs ? (redondeaScop(inst.misma_aerotermia_acs ? inst.aerotermia_cal?.scop : inst.aerotermia_acs?.scop || 0) || 0) : 0;
    const scopAcsStr = tieneAcs ? (scopAcsRaw ? scopAcsRaw.toFixed(2).replace('.', ',') : '—') : 'no aplica';

    // ACS como depósito acumulador (toggle "Es acumulador" en Instalación):
    // el depósito lo calienta la BdC de calefacción, no hay equipo de ACS con
    // serie propia → el CIFO imprime "Acumulador ACS" y "no aplica" en el serie.
    const acsAero = inst.misma_aerotermia_acs ? inst.aerotermia_cal : inst.aerotermia_acs;
    const acsEsAcumulador = tieneAcs && esAcumuladorAcs(acsAero);
    // Termo eléctrico (efecto Joule): no es aerotermia → no hay ficha técnica que
    // adjuntar como justificación del SCOP, así que su slot de anexo no se pide.
    const acsEsTermo = tieneAcs && esTermoElectrico(acsAero);

    // Ahorro Total
    const aeRaw = results?.savingsKwh || 0;
    const aeKwhVal = aeRaw ? Math.round(aeRaw).toLocaleString('es-ES') : '—';

    // EMPRESA INSTALADORA
    const empNombre = pres.razon_social || pres.nombre || '—';
    const empCif    = pres.cif || '—';
    const empDir    = pres.direccion || '—';
    const empCp     = pres.codigo_postal || '—';
    const empMun    = pres.municipio || '—';
    const empProv   = pres.provincia || '—';
    const empCargo  = pres.es_autonomo ? 'Trabajador autónomo' : 'Representante legal';
    const empEmail  = pres.email || '';
    const empResponsable = [pres.nombre_responsable, pres.apellidos_responsable].filter(Boolean).join(' ') || empNombre;
    const emiLabel  = EMITTER_OPTIONS.find(o => o.value === inst.tipo_emisor)?.label || '—';
    const metodoCal = inst.aerotermia_cal?.metodo_scop || 'ficha';
    const metodoAcs = inst.aerotermia_acs?.metodo_scop || 'ficha';

    // Los datos de hibridación (Cb, cobertura, potencias) los deriva la FUENTE
    // ÚNICA cifoDoc.js → deriveCifoData; no se recalculan aquí.

    const missingReasonText = (item) => {
        switch (item.missingReason) {
            case 'no_model': return '⚠ Selecciona un modelo de aerotermia en Instalación';
            case 'no_ficha_in_db': return `⚠ El modelo "${item.missingModel || '?'}" no tiene ficha técnica en la BD`;
            case 'bad_ficha_url': return '⚠ La URL de la ficha del modelo no es válida';
            case 'external_fetch_failed': return '⚠ No se pudo descargar la ficha externa del fabricante — súbela manualmente';
            case 'external_not_pdf': return '⚠ La ficha del fabricante no es un PDF (es una web) — súbela manualmente';
            case 'model_not_found': return '⚠ El modelo no existe en la BD';
            case 'no_drive_folder': return '⚠ La oportunidad no tiene carpeta de Drive';
            case 'network_error': return '⚠ Error de red — reintenta';
            default: return '⚠ Sube manualmente o re-sincroniza';
        }
    };

    const sourceBadge = (source) => {
        if (source === 'drive') return { text: 'Drive del expediente', tone: 'emerald' };
        if (source === 'model_copy') return { text: 'Copiada del modelo', tone: 'sky' };
        if (source === 'manual_upload') return { text: 'Subida manual', tone: 'amber' };
        return { text: 'Drive', tone: 'emerald' };
    };

    // ── Anexos: orden y recorte de páginas ───────────────────────────────────
    // Lista completa en el orden en que saldrá en el PDF, y la filtrada que se
    // pinta (el slot de ACS se oculta si no se actúa sobre ACS).
    // Los huecos de ficha que ESTE expediente pide. Lo que no está en la lista no
    // se enseña ni viaja al PDF: un hueco heredado del estado anterior (p. ej. el
    // de ACS cuando lo resuelve el mismo equipo) desaparece en vez de duplicar.
    const fichaSlotIds = new Set(resolveFichaSlots(inst).map(s => s.id));
    const docAttachments = attachments.filter(a => a.isExtra || fichaSlotIds.has(a.id));
    const orderedAttachments = orderAttachments(docAttachments, annexPrefs);

    // Coloca `fromId` en el sitio de `toId` y guarda el orden resultante.
    const applyMove = (fromId, toId) => {
        if (!fromId || !toId || fromId === toId) return;
        const list = [...orderedAttachments];
        const from = list.findIndex(a => a.id === fromId);
        const to = list.findIndex(a => a.id === toId);
        if (from < 0 || to < 0) return;
        const [moved] = list.splice(from, 1);
        const anchor = list.findIndex(a => a.id === toId);
        list.splice(from < to ? anchor + 1 : anchor, 0, moved);
        persistAnnexPrefs({ ...annexPrefs, order: orderFromAttachments(list) });
    };

    // Sube (-1) o baja (+1) un puesto respecto a la fila vecina VISIBLE.
    const moveAttachment = (id, dir) => {
        const idx = orderedAttachments.findIndex(a => a.id === id);
        const target = orderedAttachments[idx + dir];
        if (idx < 0 || !target) return;
        applyMove(id, target.id);
    };

    // Reordenar arrastrando: por ID, no por índice (la lista va filtrada).
    const dropAttachment = (dropId) => applyMove(draggedId, dropId);

    // Guarda las páginas excluidas de un anexo (clave = driveId: el recorte es de
    // ESE PDF, si se re-sincroniza la ficha el fichero nuevo entra completo).
    const saveExcludedPages = async (driveId, pages) => {
        const excluded = { ...(annexPrefs.excluded || {}) };
        if (pages.length > 0) excluded[driveId] = pages;
        else delete excluded[driveId];
        await persistAnnexPrefs({ ...annexPrefs, excluded });
        setPagesModalFor(null);
    };

    // Texto de estado del recorte: "8 de 30 págs" / "Todas las páginas".
    const pagesLabel = (item) => {
        const total = item.file?.previewPages?.length || 0;
        const excluded = excludedPagesFor(annexPrefs, item.file?.driveId);
        if (excluded.length === 0) return total ? `${total} págs` : 'Páginas';
        return total ? `${total - excluded.length} de ${total} págs` : `Quitadas ${formatPageRanges(excluded)}`;
    };

    const AnexosModal = () => (
        <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/95 backdrop-blur-xl"
             onClick={() => setIsAnexosOpen(false)}
             /* Soltar FUERA del cuadro no debe hacer que el navegador abra el PDF */
             onDragOver={e => e.preventDefault()}
             onDrop={e => e.preventDefault()}>
            <div className={`relative bg-[#16181D] border rounded-3xl w-full max-w-2xl overflow-hidden shadow-[0_30px_60px_-15px_rgba(0,0,0,0.5)] transition-colors ${isGlobalDragging ? 'border-brand' : 'border-white/10'}`}
                 onClick={e => e.stopPropagation()}
                 onDragOver={handleBoxDragOver}
                 onDragLeave={handleBoxDragLeave}
                 onDrop={handleBoxDrop}>
                {/* Soltar en cualquier punto del cuadro anexa: el overlay es solo
                    visual (pointer-events-none) para no robar el drop a las filas. */}
                {isGlobalDragging && (
                    <div className="pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-black/80 backdrop-blur-sm">
                        <svg className="w-12 h-12 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/></svg>
                        <p className="text-[11px] font-black uppercase tracking-[0.2em] text-brand">Suelta aquí los PDFs</p>
                        <p className="text-[10px] text-white/40">Puedes soltar varios a la vez</p>
                    </div>
                )}
                <div className="px-8 py-5 border-b border-white/10 flex justify-between items-center bg-white/[0.02]">
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-brand/20 flex items-center justify-center">
                            <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" /></svg>
                        </div>
                        <h3 className="text-white font-bold uppercase tracking-[0.2em] text-xs">Gestión de Anexos {numexpte.match(/(?:RES|TER|IND)\d+/)?.[0] || 'RES060'}</h3>
                    </div>
                    <button onClick={() => setIsAnexosOpen(false)} className="text-white/20 hover:text-white transition-colors"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/></svg></button>
                </div>

                <div className="p-8 grid gap-4 max-h-[65vh] overflow-y-auto custom-scrollbar bg-gradient-to-b from-transparent to-black/20">
                    <p className="text-white/30 text-[10px] uppercase font-bold tracking-widest mb-2">Las fichas técnicas se concatenan al PDF automáticamente desde Drive</p>
                    <p className="text-white/20 text-[10px] -mt-2 mb-2">Con ↑ ↓ (o arrastrando) cambias el orden en el que salen. Con el botón de páginas eliges cuáles de ese PDF se anexan. Puedes soltar PDFs —varios a la vez— en cualquier punto de este cuadro. Todo queda guardado en el expediente.</p>

                    {orderedAttachments.map((item, idx) => {
                        const type = ftTypeFromSlotId(item.id);
                        const isLoading = type && loadingFichas[type];
                        const isResyncing = type && resyncingType === type;
                        const badge = item.file ? sourceBadge(item.file.source) : null;
                        const excluded = excludedPagesFor(annexPrefs, item.file?.driveId);
                        return (
                            <div key={item.id}
                                 draggable={!isLoading && !isResyncing}
                                 onDragStart={() => setDraggedId(item.id)}
                                 onDragEnd={() => setDraggedId(null)}
                                 onDragOver={(e) => {
                                     // La fila manda sobre el cuadro: soltar sobre un slot
                                     // fijo lo rellena a él, no lo anexa como extra.
                                     e.preventDefault();
                                     e.stopPropagation();
                                     setIsGlobalDragging(false);
                                     e.currentTarget.style.backgroundColor = 'rgba(242, 166, 64, 0.1)';
                                 }}
                                 onDragLeave={(e) => { e.currentTarget.style.backgroundColor = ''; }}
                                 onDrop={(e) => {
                                     e.preventDefault();
                                     e.stopPropagation();
                                     e.currentTarget.style.backgroundColor = '';
                                     const files = Array.from(e.dataTransfer.files || []);
                                     if (files.length > 0) {
                                         // En un slot fijo el primero va al slot y el resto se anexan.
                                         if (item.required) {
                                             handleManualFixedUpload(item.id, files[0]);
                                             handleManualExtraUploads(files.slice(1));
                                         } else {
                                             handleManualExtraUploads(files);
                                         }
                                     } else {
                                         dropAttachment(item.id);
                                     }
                                     setDraggedId(null);
                                 }}
                                 className={`group flex items-center justify-between p-4 bg-white/[0.03] rounded-2xl border transition-all duration-300 ${draggedId === item.id ? 'opacity-30' : 'opacity-100'} ${item.file ? 'border-white/10 hover:border-brand/40' : item.missing ? 'border-amber-400/30 border-dashed hover:border-amber-400/60' : 'border-white/5 border-dashed hover:border-white/20'}`}>

                                <div className="flex items-center gap-4 min-w-0">
                                    {/* Subir/bajar: el orden se guarda en el expediente y manda en el PDF */}
                                    <div className="flex flex-col gap-0.5 shrink-0">
                                        <button onClick={() => moveAttachment(item.id, -1)} disabled={idx === 0}
                                                title="Subir un puesto"
                                                className="p-1 rounded-md text-white/25 hover:text-brand hover:bg-white/5 transition-all disabled:opacity-10 disabled:hover:bg-transparent disabled:hover:text-white/25">
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 15l7-7 7 7"/></svg>
                                        </button>
                                        <button onClick={() => moveAttachment(item.id, 1)} disabled={idx === orderedAttachments.length - 1}
                                                title="Bajar un puesto"
                                                className="p-1 rounded-md text-white/25 hover:text-brand hover:bg-white/5 transition-all disabled:opacity-10 disabled:hover:bg-transparent disabled:hover:text-white/25">
                                            <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M19 9l-7 7-7-7"/></svg>
                                        </button>
                                    </div>
                                    <div className="cursor-grab active:cursor-grabbing text-white/5 hover:text-white/20 transition-colors shrink-0">
                                        <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M7 2a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 2zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 14zm6-12a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 2zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 14z" /></svg>
                                    </div>

                                    <div className="flex flex-col gap-1 min-w-0">
                                        <span className={`text-[11px] font-black uppercase tracking-wider ${item.file ? 'text-white/80' : 'text-white/20'} truncate`}>{item.label}</span>
                                        {/* Con varias fichas del mismo bloque hay que poder saber cuál es cuál
                                            de un vistazo: "Ud. 1 y Ud. 3" es lo que las distingue. */}
                                        {item.detalle && (
                                            <span className="text-[9px] text-white/30 font-bold uppercase tracking-wider">{item.detalle}</span>
                                        )}
                                        {isLoading || isResyncing ? (
                                            <span className="text-[10px] text-white/40 flex items-center gap-1.5">
                                                <svg className="w-3 h-3 animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                                                {isResyncing ? 'Re-sincronizando…' : 'Cargando desde Drive…'}
                                            </span>
                                        ) : item.file ? (
                                            <div className="flex flex-col gap-0.5 min-w-0">
                                                <a href={item.file.link} target="_blank" rel="noreferrer" className="text-[10px] text-brand font-bold flex items-center gap-1.5 hover:text-brand/70 transition-colors truncate">
                                                    <svg className="w-3 h-3 shrink-0" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd"/></svg>
                                                    <span className="truncate">{item.file.name}</span>
                                                </a>
                                                {badge && (
                                                    <span className={`text-[9px] text-${badge.tone}-400/70 font-bold uppercase tracking-wider`}>✓ {badge.text}</span>
                                                )}
                                                {/* La ficha del modelo ya viene UNIDA (ficha + EPREL + etiqueta).
                                                    Decirlo evita el viaje de abrir el PDF a comprobar si el EPREL
                                                    está dentro — que es lo que lleva a subirlo otra vez. */}
                                                {resumenPartes(item.file.partes) && (
                                                    <span className="text-[9px] text-sky-300/60 font-bold uppercase tracking-wider">📎 {resumenPartes(item.file.partes)}</span>
                                                )}
                                                {excluded.length > 0 && (
                                                    <span className="text-[9px] text-red-400/80 font-bold uppercase tracking-wider">✂ No se anexan las págs {formatPageRanges(excluded)}</span>
                                                )}
                                            </div>
                                        ) : item.missing ? (
                                            <span className="text-[10px] text-amber-400/80 font-bold">{missingReasonText(item)}</span>
                                        ) : (
                                            <span className="text-[10px] text-white/10 italic">Sin ficha</span>
                                        )}
                                    </div>
                                </div>

                                <div className="flex gap-2 shrink-0">
                                    {item.file && !isLoading && !isResyncing && (
                                        <button
                                            onClick={() => setPagesModalFor(item.id)}
                                            title="Elegir qué páginas de este anexo salen en el certificado"
                                            className={`px-3 py-2.5 rounded-xl border text-[10px] font-black uppercase tracking-wider transition-all ${excluded.length > 0 ? 'text-red-300 border-red-400/40 bg-red-500/10 hover:bg-red-500/20' : 'text-white/40 border-white/10 bg-white/5 hover:text-brand hover:border-brand/40'}`}
                                        >
                                            {pagesLabel(item)}
                                        </button>
                                    )}
                                    {type && (item.file || item.missing) && !isLoading && (
                                        <button
                                            onClick={() => handleResync(type)}
                                            disabled={isResyncing}
                                            title="Re-sincronizar desde el modelo de aerotermia"
                                            className="p-2.5 text-sky-400/60 hover:text-sky-300 hover:bg-sky-500/10 rounded-xl transition-all disabled:opacity-30"
                                        >
                                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
                                        </button>
                                    )}
                                    {item.file && (
                                        <button onClick={() => removeAttachment(item)} title={item.required ? 'Quitar del slot' : 'Eliminar del Drive'} className="p-2.5 text-red-500/50 hover:text-red-500 hover:bg-red-500/10 rounded-xl transition-all"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>
                                    )}
                                    {!item.file && !isLoading && (
                                        <label className="p-2.5 bg-white/5 text-white/40 border border-white/10 rounded-xl cursor-pointer hover:bg-brand hover:text-black hover:border-brand transition-all shadow-xl">
                                            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4"/></svg>
                                            <input type="file" className="hidden" accept=".pdf" onChange={(e) => {
                                                const f = e.target.files[0];
                                                if (!f) return;
                                                if (item.required) handleManualFixedUpload(item.id, f);
                                                else handleManualExtraUpload(f);
                                            }} />
                                        </label>
                                    )}
                                </div>
                            </div>
                        );
                    })}

                    <div className="mt-4 flex flex-col items-center gap-4">
                        <div
                            className={`w-full py-8 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-all ${isGlobalDragging ? 'border-brand bg-brand/5 scale-[1.02]' : 'border-white/5 bg-white/[0.01]'}`}
                        >
                            {bulkUploading ? (
                                <svg className="w-8 h-8 text-brand animate-spin" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"/></svg>
                            ) : (
                                <svg className={`w-8 h-8 transition-transform ${isGlobalDragging ? 'scale-110 text-brand' : 'text-white/10'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/></svg>
                            )}
                            <p className="text-[10px] font-black uppercase tracking-widest text-white/20">
                                {bulkUploading
                                    ? (extraProgress.total > 1 ? `Subiendo ${extraProgress.done + 1} de ${extraProgress.total}…` : 'Subiendo…')
                                    : 'Suelta aquí uno o varios PDFs para anexarlos'}
                            </p>
                        </div>

                        <button
                            onClick={openExtraFilePicker}
                            disabled={bulkUploading}
                            className="flex items-center gap-2 px-6 py-3 bg-white/5 hover:bg-brand hover:text-black border border-white/10 hover:border-brand text-white/50 text-[10px] font-black rounded-2xl transition-all uppercase tracking-[0.2em] shadow-xl disabled:opacity-30"
                        >
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4"/></svg>
                            Explorar Archivos
                        </button>

                        {/* El círculo que cierra la ficha incompleta: lo que se acaba de
                            montar a mano se guarda como LA ficha del modelo, y el
                            siguiente expediente con ese equipo ya la trae unida. */}
                        {puedeConsolidar(orderedAttachments, annexPrefs, resolveFichaSlots(inst)) && (
                            <div className="w-full rounded-2xl border border-sky-400/25 bg-sky-400/[0.05] p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                                <p className="text-[10px] text-white/45 leading-snug flex-1">
                                    ¿La ficha de algún equipo ya está como debe —con su EPREL, su etiqueta y sin las
                                    páginas que sobran—? Guárdala así en el catálogo y los próximos expedientes con
                                    ese modelo la traerán ya hecha. Cada equipo lleva la suya.
                                </p>
                                <button
                                    onClick={() => setConsolidarAbierto(true)}
                                    className="shrink-0 px-5 py-2.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/30 border border-sky-400/40 text-sky-200 text-[10px] font-black uppercase tracking-[0.15em] transition-all active:scale-95"
                                >
                                    Guardar como ficha del modelo
                                </button>
                            </div>
                        )}
                    </div>
                </div>

                <div className="p-6 bg-black/40 flex justify-end">
                    <button
                        onClick={() => setIsAnexosOpen(false)}
                        className="px-10 py-3 bg-brand text-black text-[11px] font-black rounded-2xl uppercase tracking-[0.2em] shadow-[0_10px_20px_-5px_rgba(242,166,64,0.3)] hover:scale-105 active:scale-95 transition-all"
                    >
                        Cerrar
                    </button>
                </div>
            </div>
        </div>
    );

    // ── HTML GENERATION ──────────────────────────────────────────────
    // `withAnnexPreview`: cuando true, añade páginas-imagen del PDF para que
    // se vean en el preview del modal. Cuando false (default), solo la portada
    // ANEXOS — el backend concatena los PDFs vectoriales con pdf-lib en las
    // llamadas que lo consumen (/api/pdf/generate y save-to-drive).
    // buildHtml delega en la FUENTE ÚNICA (cifoDoc.js). El backend usa el mismo
    // builder → el PDF sale idéntico por app y por generación automática.
    // Los anexos van ya ordenados y con las páginas excluidas fuera del preview,
    // para que lo que se ve en el modal sea exactamente lo que se descarga.
    const buildHtml = ({ withAnnexPreview = false } = {}) =>
        buildCifoHtml({
            data: deriveCifoData({ expediente: expedienteDoc, results: resultsCifo }),
            appUrl: APP_URL,
            attachments: prepareAnnexAttachments(docAttachments, annexPrefs),
            withAnnexPreview,
            // Solo lleva `src` cuando el SCOP_dhw va por el Anexo VI y hay foto de
            // la placa en Drive; en cualquier otro caso el documento no cambia.
            placaAcs,
        });

    // Anexos a concatenar al PDF principal: driveId + páginas a omitir, en el
    // orden final. Lo consumen /api/pdf/generate y save-to-drive. El ENVÍO ya no
    // rasteriza otra vez: el adjunto se descarga del propio borrador de Drive, que
    // es exactamente el PDF que el instalador va a firmar (ver /instalador/enviar).
    const getAnnexPayload = () => buildAnnexPayload(docAttachments, annexPrefs);


    const handleDownloadPdf = async () => {
        setGenerating(true);
        try {
            const { data } = await axios.post('/api/pdf/generate', { html: buildHtml(), annexes: getAnnexPayload() });
            const bytes = new Uint8Array(atob(data.pdf).split('').map(c => c.charCodeAt(0)));
            const blob = new Blob([bytes], { type: 'application/pdf' });
            const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
            a.download = `${numexpte || 'DRAFT'} - Certificado_CIFO.pdf`; a.click();
        } catch { alert('Error al generar el PDF.'); }
        finally { setGenerating(false); }
    };

    // Guarda ESTA versión del CIFO en "6. ANEXOS CAE" y enlaza el borrador del
    // expediente. FUENTE ÚNICA del guardado: la usan el botón de la nube y el envío.
    // El instalador NO firma el PDF que le llega adjunto: firma el que le sirve su
    // enlace público desde `cert_cifo_drive_link` (ver GET /api/public/cifo-upload/
    // :id/pdf). Si al enviar no se re-guarda, firma la versión anterior.
    // `replaceExisting`: el borrador previo se archiva en OLD — Drive admite dos
    // ficheros con el mismo nombre en la carpeta y entonces no se sabe cuál se firma.
    const saveDraftToDrive = async () => {
        const folderId = op.drive_folder_id || op.datos_calculo?.drive_folder_id || op.datos_calculo?.inputs?.drive_folder_id;
        if (!folderId) throw new Error('El expediente no tiene carpeta de Drive.');
        const { data } = await axios.post('/api/pdf/save-to-drive', {
            html: buildHtml(), folderId, fileName: `${numexpte || 'DRAFT'} - Certificado CIFO`, subfolderName: '6. ANEXOS CAE',
            annexes: getAnnexPayload(), replaceExisting: true
        });
        if (!data?.driveLink) throw new Error('Drive no devolvió el enlace del CIFO.');
        if (onSaveDrive) onSaveDrive(data.driveLink);
        return data.driveLink;
    };

    const handleSaveToDrive = async () => {
        setSavingDrive(true);
        try {
            await saveDraftToDrive();
            alert('✅ Guardado en Drive (carpeta 6. ANEXOS CAE)');
        } catch (e) { alert('Error al guardar en Drive. ' + (e.response?.data?.message || e.message || '')); }
        finally { setSavingDrive(false); }
    };

    // ── ENVÍO AL INSTALADOR ──────────────────────────────────────────────────
    // Dirección de la instalación (Catastro/oportunidad) y enlace único de subida
    // del CIFO firmado. Reutiliza `instAddr` calculado arriba (NO el del cliente).
    const instAddrText  = instAddr.full || '';
    // window.location.origin: en local apunta a localhost (testeable) y en producción
    // a app.brokergy.es (correcto para el instalador real). Antes iba hardcodeado a
    // prod, por lo que al enviar desde local el visor de firma no aparecía.
    // Enlace ÚNICO del instalador: enseña TODO lo que le queda en esta obra
    // (firmar el CIFO, devolver el RITE). Con un enlace por tarea, el instalador
    // abría el primero y de lo otro no se enteraba nadie.
    const uploadLink    = enlaceInstalador(typeof window !== 'undefined' ? window.location.origin : APP_BASE_URL, expediente.id);

    // A quién se le puede mandar esto. Fuente única con el backend
    // (services/notifyContacts) y con el popup del RITE: si divergieran, un popup
    // ofrecería un teléfono y el otro otro. El CIFO lo FIRMA el técnico.
    const ROL = 'tecnico';
    // Con DOS empresas la lista trae los contactos de las dos, rotulados: si solo
    // saliera la de quien firma, no se le podría mandar el enlace al otro — y en
    // el mismo mensaje puede ir la Memoria RITE, que firma siempre la habilitada.
    const instContacts = opcionesCifoFirma.length
        ? contactosDeLaActuacion(empresasAct)
        : instaladorContacts(pres);
    const phoneValid = (ph) => (ph || '').replace(/[^0-9]/g, '').length >= 9;

    const resolveContact = (id) => {
        if (id === 'otro') return { id: 'otro', label: (manualContact.name || '').trim() || 'Otro contacto', phone: (manualContact.phone || '').trim(), email: (manualContact.email || '').trim() };
        return instContacts.find(c => c.id === id) || { id, label: 'Contacto', phone: '', email: '' };
    };
    // El del ROL primero: es el `to` del correo y quien tiene que firmar.
    const selectedContacts = priorizarPorRol(selectedIds.map(resolveContact), ROL);

    // El TEXTO no se escribe aquí: sale de la fuente única (instaladorPendientes),
    // la misma que usa el popup del RITE y el email del backend. Tres plantillas:
    // primera solicitud de firma - reenvío por requerimiento - reenvío porque
    // NOSOTROS rechazamos el CIFO firmado (el instalador recibe el mismo
    // certificado por segunda vez y tiene que saber por qué y cuál vale).
    const buildCifoMessage = (tplKey, contactName, docKeys = sendDocsSel) => mensajeInstalador({
        docs: docKeys, saludo: contactName || '', numexpte,
        clienteNombre: cliNombre, direccion: instAddrText, enlace: uploadLink,
        plantilla: tplKey, motivo: rechazo?.motivo || '',
    });

    const openSendModal = async () => {
        // Por defecto: si la redirección está activa, todos los contactos de
        // notificación; si no, el representante (o el primero disponible). Con dos
        // empresas, los de la que FIRMA (los de la otra se pueden marcar a mano).
        const defIds = opcionesCifoFirma.length
            ? defaultContactIdsActuacion(empresasAct, firmanteRol, ROL)
            : defaultContactIds('instalador', null, pres, ROL);
        const sel = instContacts.filter(c => defIds.includes(c.id));
        // Si venimos de rechazar el CIFO firmado, la plantilla es la de corrección.
        // Si no, y ya hubo un firmado previo, lo más probable es un requerimiento.
        const defaultTpl = rechazo ? 'correccion' : (doc.cert_cifo_signed_link ? 'requerimiento' : 'primera');
        setSelectedIds(defIds);
        setTemplateKey(defaultTpl);
        setSendMessage(buildCifoMessage(defaultTpl, (sel[0]?.saludo || sel[0]?.label) || empResponsable));
        setChannels({
            email: sel.some(c => c.email),
            whatsapp: sel.some(c => phoneValid(c.phone)),
        });
        setSendStatus(null);
        setSendPhase(null);
        setSendResults([]);
        setWaReady(null);
        setSendDocsSel(['cifo']);
        setRiteBloqueo('Comprobando…');
        setRiteCheck(null);
        setVerDoc(null);
        setRiteFiles({ estado: 'idle', files: [], error: '' });
        setSendOpen(true);
        try {
            const st = await axios.get('/api/whatsapp/status');
            setWaReady(!!st.data?.ready);
        } catch { setWaReady(false); }

        if (await comprobarRite()) {
            setSendDocsSel(['cifo', 'rite']);
            setSendMessage(buildCifoMessage(defaultTpl, (sel[0]?.saludo || sel[0]?.label) || empResponsable, ['cifo', 'rite']));
        }
    };

    // Que la Memoria RITE se pueda mandar de paso NO es solo que falte: hay que
    // poder generarla sin huecos. La validación es la MISMA que la del popup de
    // generación (GET /memoria-rite/check, fuente única en utils/riteValidation).
    // Si le faltan datos, se PIDEN en el propio envío (RiteDatosPendientes) en vez
    // de mandar a Documentación. Devuelve true si ya se puede mandar.
    const comprobarRite = async () => {
        if (!estadoInst.pendientes.includes('rite')) { setRiteBloqueo('Ya la tenemos'); setRiteCheck(null); return false; }
        try {
            const { data } = await axios.get(`/api/expedientes/${expediente.id}/memoria-rite/check`);
            const faltan = (data?.missing?.length ? data.missing.length : 0)
                + (data?.potencias?.length ? data.potencias.length : 0)
                + (data?.situadoEn ? 1 : 0) + (data?.fechaPruebas ? 1 : 0);
            if (faltan) {
                setRiteCheck(data);
                setRiteBloqueo('Le faltan datos — complétalos aquí abajo');
                return false;
            }
            setRiteCheck(null);
            setRiteBloqueo(null);
            return true;
        } catch {
            setRiteCheck(null);
            setRiteBloqueo('No se ha podido comprobar - mándala desde Documentación');
            return false;
        }
    };

    // Tras guardar en el popup lo que faltaba: se vuelve a comprobar y, si ya se
    // puede, la documentación RITE entra en el envío y el mensaje lo anuncia.
    const riteResuelto = async () => {
        setRiteFiles({ estado: 'idle', files: [], error: '' });
        if (await comprobarRite()) {
            setSendDocsSel(prev => {
                const next = ['cifo', 'rite'].filter(x => x === 'rite' || prev.includes(x));
                setSendMessage(buildCifoMessage(templateKey, (selectedContacts[0]?.saludo || selectedContacts[0]?.label) || empResponsable, next));
                return next;
            });
        }
    };

    // La documentación RITE para el VISOR: la misma generación que el envío.
    const cargarRiteFiles = async () => {
        if (riteFiles.estado === 'cargando' || riteFiles.estado === 'ok') return;
        setRiteFiles({ estado: 'cargando', files: [], error: '' });
        try {
            const { data } = await axios.post(`/api/expedientes/${expediente.id}/memoria-rite/files`);
            setRiteFiles({ estado: 'ok', files: data?.files || [], error: '' });
        } catch (e) {
            setRiteFiles({ estado: 'error', files: [], error: e.response?.data?.error || e.message || 'No se pudo generar la documentación RITE' });
        }
    };

    // Abrir el visor en un documento. 'rite' abre la primera de sus pestañas.
    const abrirVisor = (k) => {
        const clave = k === 'rite' ? 'rite_borrador' : k;
        if (clave.startsWith('rite')) cargarRiteFiles();
        else if (!riteBloqueo) cargarRiteFiles();   // de paso: para pasar a su pestaña sin esperar
        setVerDoc(clave);
    };

    // Al marcar/desmarcar un contacto o cambiar de plantilla regeneramos el mensaje
    // (el saludo usa el nombre del PRIMER destinatario marcado).
    const pickContact = (id) => {
        setSelectedIds(prev => {
            const next = prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id];
            const firstLabel = next.length ? resolveContact(next[0]).label : empResponsable;
            setSendMessage(buildCifoMessage(templateKey, firstLabel));
            return next;
        });
    };
    const pickTemplate = (key) => {
        setTemplateKey(key);
        setSendMessage(buildCifoMessage(key, (selectedContacts[0]?.saludo || selectedContacts[0]?.label) || empResponsable));
    };
    // Cambiar de empresa firmante re-marca los destinatarios con los SUYOS y
    // rehace el saludo: elegir que firma una y mandarle el enlace a la otra es
    // justo el descuadre que este selector viene a evitar. Lo ya marcado a mano
    // de la otra empresa se conserva — puede haber que avisar a las dos.
    const pickFirmante = (rol) => {
        if (rol === firmanteRol) return;
        setFirmanteRolSel(rol);
        const nuevos = defaultContactIdsActuacion(empresasAct, rol, ROL);
        const previos = defaultContactIdsActuacion(empresasAct, firmanteRol, ROL);
        setSelectedIds(prev => {
            // Se quitan los que estaban puestos por DEFECTO (no los marcados a mano).
            const conservados = prev.filter(id => !previos.includes(id));
            const next = [...nuevos, ...conservados.filter(id => !nuevos.includes(id))];
            const first = next.length ? resolveContact(next[0]) : null;
            setSendMessage(buildCifoMessage(templateKey, (first?.saludo || first?.label) || empResponsable));
            setChannels({
                email: next.some(id => resolveContact(id).email),
                whatsapp: next.some(id => phoneValid(resolveContact(id).phone)),
            });
            return next;
        });
    };
    // Marcar/desmarcar el RITE rehace el cuerpo del mensaje: uno que anuncia dos
    // documentos y solo lleva uno deja al instalador buscando lo que no llegó.
    const pickDoc = (k) => setSendDocsSel(prev => {
        const next = prev.includes(k) ? prev.filter(x => x !== k) : [...prev, k];
        const ordered = ['cifo', 'rite'].filter(x => next.includes(x));
        if (ordered.length) setSendMessage(buildCifoMessage(templateKey, (selectedContacts[0]?.saludo || selectedContacts[0]?.label) || empResponsable, ordered));
        return ordered;
    });

    const toggleChannel = (ch) => setChannels(prev => ({ ...prev, [ch]: !prev[ch] }));

    // Disponibilidad de cada canal entre los contactos seleccionados.
    const contactPhoneValid = selectedContacts.some(c => phoneValid(c.phone));
    const canEmail = selectedContacts.some(c => c.email);
    const canWhatsapp = contactPhoneValid && waReady !== false;
    const willEmail = channels.email && canEmail;
    const willWhatsapp = channels.whatsapp && canWhatsapp;
    const nEmail = selectedContacts.filter(c => c.email).length;
    const nPhone = selectedContacts.filter(c => phoneValid(c.phone)).length;
    const sending = sendingEmail || sendingWhatsapp;
    // Por qué no se puede enviar (null = se puede). FUENTE ÚNICA con los demás
    // popups de envío: un botón apagado sin explicación se lee como una avería.
    const avisoCanal = avisoCanales({
        nDest: selectedContacts.length, canEmail, hayTelefono: contactPhoneValid,
        waReady, willEmail, willWhatsapp,
    });

    // Lluvia de "papeles/documentos" al completar el envío: usamos emojis de
    // documento como formas de confeti (shapeFromText). Caída suave tipo papel.
    // Respeta prefers-reduced-motion (mismo patrón que LandingResultView).
    const fireSuccessConfetti = () => {
        if (typeof window === 'undefined') return;
        if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
        const scalar = 3.6;
        let shapes;
        try {
            shapes = ['📄', '📃', '📑', '📋'].map(text => confetti.shapeFromText({ text, scalar }));
        } catch { shapes = undefined; } // fallback a confeti clásico si la versión no soporta shapeFromText
        const burst = (x, delay = 0) => setTimeout(() => {
            confetti({
                particleCount: 22,
                spread: 65,
                startVelocity: 34,
                gravity: 0.8,
                decay: 0.92,
                ticks: 220,
                scalar,
                origin: { x, y: 0.5 },
                zIndex: 10000,
                disableForReducedMotion: true,
                ...(shapes ? { shapes, flat: true } : { colors: ['#f2a640', '#34d399', '#fcd34d', '#ffffff'] }),
            });
        }, delay);
        burst(0.2, 0); burst(0.8, 140); burst(0.5, 300);
    };

    // Cierra el overlay + el popup de envío + el modal del CIFO → vuelve al expediente.
    const exitToExpediente = () => {
        setSendPhase(null);
        setSendOpen(false);
        if (onClose) onClose();
    };

    // Orquestador único: manda a TODOS los destinatarios marcados, por los canales
    // elegidos, LO QUE ESTÉ MARCADO (el CIFO y, si también nos falta, la
    // documentación RITE). El montaje de adjuntos y el envío los hace el backend
    // en /instalador/enviar, que es la MISMA ruta por la que entra el popup del
    // RITE: así los dos caminos mandan el mismo paquete y el mismo enlace.
    const doSend = async () => {
        const doEmail = willEmail;
        const doWa = willWhatsapp;
        const docsEnviar = sendDocsSel.filter(k => k !== 'rite' || !riteBloqueo);
        if (!docsEnviar.length) { setSendStatus({ ok: false, text: 'Selecciona al menos un documento.' }); return; }
        if (!selectedContacts.length) { setSendStatus({ ok: false, text: 'Selecciona al menos un destinatario.' }); return; }
        if (!doEmail && !doWa) { setSendStatus({ ok: false, text: 'Selecciona al menos un canal disponible.' }); return; }
        setSendStatus(null);
        setSendResults([]);
        setSendPhase('sending');

        // ANTES de enviar nada: el borrador de Drive tiene que ser ESTA versión.
        // El mensaje lleva el enlace de firma, y esa página sirve el PDF de
        // `cert_cifo_drive_link` - no el adjunto. Sin este guardado, el instalador
        // abre el enlace y firma el CIFO anterior (el que había en el slot).
        // Si falla, NO se envia: mandar el enlace sabiendo que sirve otro documento
        // es peor que no mandarlo (regla 24).
        let cifoDriveLink = null;
        if (docsEnviar.includes('cifo')) {
            try {
                cifoDriveLink = await saveDraftToDrive();
            } catch (e) {
                setSendPhase(null);
                setSendStatus({ ok: false, text: `No se ha enviado: no se pudo guardar esta versión del CIFO en Drive (${e.response?.data?.message || e.message}). El enlace de firma habría servido la versión anterior.` });
                return;
            }
        }

        if (doEmail) setSendingEmail(true);
        if (doWa) setSendingWhatsapp(true);

        const recipients = selectedContacts.map(c => ({
            nombre: c.label,
            email: doEmail ? (c.email || '') : '',
            phone: doWa ? (c.phone || '') : '',
        }));
        const chans = [doEmail && 'email', doWa && 'whatsapp'].filter(Boolean);

        let data = null, reqError = null;
        try {
            // postEmail: si el buzón principal ha agotado su cuota diaria, ofrece
            // reenviar desde el alternativo (utils/emailFallback).
            const resp = await postEmail(`/api/expedientes/${expediente.id}/instalador/enviar`, {
                docs: docsEnviar, channels: chans, message: sendMessage, recipients,
                cifoDriveLink, plantilla: templateKey,
                // A cuál de las dos empresas se le pide la firma del CIFO. El
                // backend lo sella y lo escribe en el historial; sin delegación no
                // hay elección y no se manda nada.
                firmanteCifo: opcionesCifoFirma.length ? firmanteRol : null,
            }, showConfirm);
            data = resp.data;
        } catch (err) {
            reqError = err.response?.data?.error || err.response?.data?.message || err.message;
        }
        setSendingEmail(false);
        setSendingWhatsapp(false);

        // Aplanar a filas (destinatario × canal); el backend devuelve `results` en
        // el mismo orden que `recipients`.
        const results = [];
        const byIdx = data?.results || [];
        selectedContacts.forEach((c, idx) => {
            const r = byIdx[idx] || {};
            if (doEmail && c.email) {
                if (reqError) results.push({ channel: 'email', status: 'fail', text: `${c.label}: ${reqError}` });
                else results.push({ channel: 'email', status: r.email?.ok ? 'ok' : 'fail', text: r.email?.ok ? `${c.label} → ${r.email.to}` : `${c.label}: ${r.email?.error || 'no enviado'}` });
            }
            if (doWa && phoneValid(c.phone)) {
                if (reqError) results.push({ channel: 'whatsapp', status: 'fail', text: `${c.label}: ${reqError}` });
                else results.push({ channel: 'whatsapp', status: r.whatsapp?.ok ? 'ok' : 'fail', text: r.whatsapp?.ok ? `${c.label} → ${r.whatsapp.phone}` : `${c.label}: ${r.whatsapp?.error || 'no enviado'}` });
            }
        });

        // Si llegó por al menos un canal, se sella la fecha de envío de CADA
        // documento que ha viajado (cert_cifo_sent_at y/o borrador_cert_sent_at).
        // El módulo de lifecycle cuenta esos campos en docs_enviados_total.
        const anyOk = results.some(r => r.status === 'ok');
        if (anyOk && onMarkSent) onMarkSent(docsEnviar);
        setSendResults(results);
        setSendStatus({ ok: anyOk, text: results.map(r => `${r.status === 'ok' ? '✓' : '✕'} ${r.text}`).join('   ') });
        setSendPhase('done');
        if (anyOk) fireSuccessConfetti();
    };

    const Spinner = () => (
        <svg className="animate-spin h-4 w-4 text-current" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
            <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
            <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
        </svg>
    );

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center bg-black/80 backdrop-blur-sm" onClick={onClose}>
            <div className="bg-[#0F1013] border border-white/[0.07] rounded-2xl shadow-2xl flex flex-col overflow-hidden" 
                 style={{ width: '98vw', maxWidth: 1020, height: '96vh' }} onClick={e => e.stopPropagation()}>
                
                {/* ── Toolbar ── */}
                <div className="flex-shrink-0 flex items-center justify-between px-5 py-3 border-b border-white/[0.07]">
                    <div className="flex items-center gap-3">
                        <button onClick={onClose} className="text-white/30 hover:text-white transition-colors p-1"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/></svg></button>
                        <div className="border-l border-white/10 pl-3">
                            <h2 className="text-sm font-black text-white tracking-wider uppercase">Certificado CIFO</h2>
                            <p className="text-white/30 text-xs mt-0.5">{numexpte}</p>
                        </div>
                    </div>

                    <div className="flex items-center gap-3">
                        {/* Métricas rápidas */}
                        <div className="hidden sm:flex items-center gap-4 mr-3 pr-3 border-r border-white/10">
                            <div className="text-center">
                                <div className="text-brand font-black text-sm">{aeKwh} kWh</div>
                                <div className="text-white/25 text-[10px] uppercase tracking-wider">Ahorro</div>
                            </div>
                            <div className="text-center">
                                <div className="text-amber-400 font-black text-sm">{beneficioStr} €</div>
                                <div className="text-white/25 text-[10px] uppercase tracking-wider">Bono CAE</div>
                            </div>
                        </div>

                        <button onClick={() => setIsAnexosOpen(true)} className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-white/50 text-xs font-bold hover:text-brand hover:border-brand/30 transition-all">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4"/></svg>
                            Gestionar Anexos
                        </button>
                        {user?.rol?.toUpperCase() === 'ADMIN' && (
                            <button
                                onClick={handleSaveToDrive}
                                disabled={savingDrive || generating || sendingEmail || sendingWhatsapp}
                                title="Subir a Drive"
                                className="text-white/40 hover:text-blue-400 w-10 h-10 flex items-center justify-center transition-all hover:bg-white/5 rounded-xl border border-transparent hover:border-white/10 shrink-0 active:scale-95 disabled:opacity-20"
                            >
                                {savingDrive ? (
                                    <div className="w-5 h-5 border-2 border-blue-400/20 border-t-blue-400 rounded-full animate-spin" />
                                ) : (
                                    <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/>
                                    </svg>
                                )}
                            </button>
                        )}

                        {/* Botón ENVIAR (Email / WhatsApp / ambos — se elige en el popup) */}
                        <button
                            onClick={openSendModal}
                            disabled={sendingEmail || sendingWhatsapp || generating || savingDrive}
                            title="Enviar al instalador"
                            className="flex items-center gap-2 px-4 py-2 rounded-xl bg-white/[0.03] border border-white/10 text-white/50 text-xs font-bold hover:text-brand hover:border-brand/30 transition-all disabled:opacity-30"
                        >
                            {(sendingEmail || sendingWhatsapp) ? (
                                <div className="w-4 h-4 border-2 border-brand/20 border-t-brand rounded-full animate-spin" />
                            ) : (
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                                </svg>
                            )}
                            Enviar
                        </button>

                        <button onClick={handleDownloadPdf} disabled={generating || savingDrive || sendingEmail || sendingWhatsapp} 
                                className="flex items-center gap-2 px-5 py-2 bg-brand text-black text-xs font-black rounded-xl uppercase tracking-wider hover:brightness-110 active:scale-95 transition-all disabled:opacity-30">
                            {generating ? <Spinner /> : <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 10v6m0 0l-3-3m3 3l3-3m2 8H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>}
                            {generating ? 'Generando...' : 'Descargar PDF'}
                        </button>
                    </div>
                </div>

                {/* Se ha llegado aquí rechazando el CIFO firmado: qué falló y qué toca.
                    Mientras no se reenvíe, /subir-cifo no le sirve nada al instalador. */}
                {rechazo && (
                    <div className="flex-shrink-0 px-5 py-3 bg-red-500/[0.07] border-b border-red-500/20 flex items-start gap-2.5">
                        <svg className="w-4 h-4 text-red-400 shrink-0 mt-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
                        <p className="text-[11px] text-red-200 leading-snug">
                            <span className="font-black uppercase tracking-wider">CIFO rechazado</span> — {rechazo.motivo}
                            <span className="block text-red-200/60 mt-0.5">Corrige los datos del expediente, <span className="font-bold">sube el certificado corregido a Drive</span> y pulsa Enviar: hasta entonces el enlace de firma del instalador está bloqueado.</span>
                        </p>
                    </div>
                )}

                {/* Vía FM: el CIFO sale como la ficha FM. Lo que lo hace inválido
                    (bloqueos) y lo que conviene mirar (avisos), los mismos que pararían
                    la generación automática (cifoService.buildValidation). */}
                {fmCifo && (fmCifo.bloqueos.length > 0 || fmCifo.avisos.length > 0) && (
                    <div className={`flex-shrink-0 px-5 py-3 border-b flex items-start gap-2.5 ${fmCifo.bloqueos.length ? 'bg-red-500/[0.07] border-red-500/20' : 'bg-amber-500/[0.06] border-amber-500/20'}`}>
                        <svg className={`w-4 h-4 shrink-0 mt-0.5 ${fmCifo.bloqueos.length ? 'text-red-400' : 'text-amber-400'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" /></svg>
                        <div className={`text-[11px] leading-snug ${fmCifo.bloqueos.length ? 'text-red-200' : 'text-amber-200'}`}>
                            <span className="font-black uppercase tracking-wider">Ficha {fmCifo.codigo}</span>
                            {fmCifo.bloqueos.length > 0 && <span> — este certificado no vale todavía como ficha FM:</span>}
                            <ul className="mt-1 space-y-0.5 list-disc pl-4">
                                {fmCifo.bloqueos.map((t) => <li key={`b-${t}`}>{t}</li>)}
                                {fmCifo.avisos.map((t) => <li key={`a-${t}`} className="text-amber-200/80">{t}</li>)}
                            </ul>
                        </div>
                    </div>
                )}

                <PlacaScopAcsBanda
                    placa={placaAcs} cargando={placaCargando} subiendo={placaSubiendo}
                    onElegir={elegirPlaca} onSubir={subirPlaca} onRecortar={recortarPlaca}
                />

                {/* CONTENT PREVIEW */}
                <div ref={containerRef} className="flex-1 overflow-auto bg-[#16181D] py-8 px-4 text-center">
                    <div className="inline-block text-left" 
                         style={{ transform: `scale(${scale})`, transformOrigin: 'top center', width: 794, flexShrink: 0 }}>
                        <style dangerouslySetInnerHTML={{ __html: buildDocCss(APP_URL) }} />
                        <div className="doc-wrap" dangerouslySetInnerHTML={{ __html: buildHtml({ withAnnexPreview: true }) }} />
                    </div>
                </div>

                {isAnexosOpen && <AnexosModal />}

            {/* Se monta FUERA de AnexosModal: ése es una función que se recrea en
                cada render, y dentro de él este popup perdería su estado (el
                marcado de piezas) en cuanto se rasterizara una página. */}
            {consolidarAbierto && (
                <ConsolidarFichaModal
                    expediente={expediente}
                    attachments={orderedAttachments}
                    annexPrefs={annexPrefs}
                    slots={resolveFichaSlots(inst)}
                    onHecho={aplicarConsolidacion}
                    onClose={() => setConsolidarAbierto(false)}
                />
            )}

            {/* "Esta ficha, ¿la guardo también en el catálogo?" — se pregunta al
                elegir el fichero, no después: es la única ocasión en la que quien
                la acaba de buscar sabe si es la buena. */}
            {fichaPendiente && (
                <GuardarEnCatalogoGate
                    slot={fichaPendiente.slot}
                    nombreFichero={fichaPendiente.file?.name}
                    onCancelar={() => setFichaPendiente(null)}
                    onConfirmar={(opts) => {
                        const p = fichaPendiente;
                        setFichaPendiente(null);
                        subirFichaFija(p.slotId, p.file, opts);
                    }}
                />
            )}


                {/* Selector de páginas del anexo (recorte guardado en el expediente) */}
                <AnexoPaginasModal
                    isOpen={!!pagesModalFor}
                    annex={orderedAttachments.find(a => a.id === pagesModalFor) || null}
                    excludedPages={excludedPagesFor(annexPrefs, orderedAttachments.find(a => a.id === pagesModalFor)?.file?.driveId)}
                    onSave={(pages) => {
                        const annex = orderedAttachments.find(a => a.id === pagesModalFor);
                        if (annex?.file?.driveId) return saveExcludedPages(annex.file.driveId, pages);
                        setPagesModalFor(null);
                    }}
                    onClose={() => setPagesModalFor(null)}
                />

                {/* ── MODAL ENVÍO AL INSTALADOR (contacto + plantilla + canal) ── */}
                {sendOpen && (
                    <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/80 backdrop-blur-sm p-4">
                        <div className="bg-[#0F1013] border border-white/[0.07] rounded-2xl shadow-2xl w-full max-w-lg md:max-w-3xl overflow-hidden" onClick={e => e.stopPropagation()}>
                            {/* Header */}
                            <div className="px-6 py-5 border-b border-white/[0.07] bg-brand/5 flex items-center justify-between">
                                <div>
                                    <h2 className="text-lg font-black uppercase tracking-tight text-white">Enviar al instalador</h2>
                                    <p className="text-[10px] text-white/40 font-bold uppercase tracking-widest mt-0.5">
                                        {sendDocsSel.includes('rite') && !riteBloqueo ? 'CIFO + RITE' : 'Documento a firmar'} · {numexpte}
                                    </p>
                                </div>
                                <button onClick={() => setSendOpen(false)} className="text-white/30 hover:text-white transition-colors">
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                                </button>
                            </div>

                            <div className="px-6 py-5 space-y-5 max-h-[74vh] overflow-y-auto custom-scrollbar">
                                {/* Qué se manda. Si además nos falta el RITE, se ofrece
                                    mandarlo aquí mismo: al instalador le llegaban dos
                                    avisos distintos para dos tareas que hace del tirón. */}
                                <DocsInstaladorPicker
                                    origen="cifo"
                                    docs={sendDocsSel}
                                    bloqueos={riteBloqueo ? { rite: riteBloqueo } : {}}
                                    pendientes={estadoInst.pendientes}
                                    onToggle={pickDoc}
                                    onVer={abrirVisor}
                                />

                                {/* Si a la Memoria RITE le falta algo, se pide AQUÍ y al
                                    guardarlo entra en el envío. La `key` remonta el bloque
                                    con cada comprobación nueva (sus campos nacen de ella). */}
                                {riteCheck && (
                                    <RiteDatosPendientes
                                        key={JSON.stringify(riteCheck)}
                                        check={riteCheck}
                                        onGuardarDoc={onSaveDocFields}
                                        onResuelto={riteResuelto}
                                    />
                                )}

                                {/* Quién firma CADA documento de los que se mandan. No
                                    es la misma persona: el CIFO lo firma quien representa
                                    a la empresa y la memoria quien está habilitado ante
                                    Industria (puede ser un técnico con su carné). Si no
                                    consta, se pide ahí mismo. */}
                                <FirmantesEnvio
                                    docs={sendDocsSel.filter(k => k !== 'rite' || !riteBloqueo)}
                                    pres={presFirmanteRite}
                                    onFichaActualizada={(fresca) => {
                                        setPresRefrescada(fresca);
                                        // La memoria imprime al firmante: la que se vio ya no vale.
                                        setRiteFiles({ estado: 'idle', files: [], error: '' });
                                    }}
                                    opcionesCifo={opcionesCifoFirma}
                                    firmanteCifo={firmanteRol}
                                    onFirmanteCifo={pickFirmante}
                                    tecnicoRiteDni={tecnicoRiteDni}
                                    onTecnicoRite={elegirTecnicoRite}
                                    guardandoTecnico={guardandoTecnico}
                                />

                                {/* Destinatario(s) — se puede marcar más de uno */}
                                <div>
                                    <label className="block text-[9px] font-black text-white/30 uppercase tracking-[0.2em] mb-2">Destinatarios <span className="text-white/20 normal-case tracking-normal font-bold">· puedes marcar varios</span></label>
                                    <div className="space-y-2">
                                        {instContacts.map(c => (
                                            <ContactoPickRow key={c.id} contacto={c} rol={ROL}
                                                on={selectedIds.includes(c.id)} onClick={() => pickContact(c.id)} />
                                        ))}
                                        <NotaVariosDestinatarios seleccionados={selectedContacts} email={channels.email} whatsapp={channels.whatsapp} rol={ROL} />
                                        {/* Sin técnico marcado en su ficha se envía igual, pero se DICE. */}
                                        {selectedContacts.some(c => c.general) && avisoReparto(pres, ROL, { general: true }) && (
                                            <p className="text-[11px] text-amber-300/80 bg-amber-500/5 border border-amber-500/20 rounded-xl p-2.5 leading-relaxed">
                                                ⚠️ {avisoReparto(pres, ROL, { general: true })}
                                            </p>
                                        )}
                                        {/* Otro contacto manual */}
                                        <button type="button" onClick={() => pickContact('otro')}
                                            className={`w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-all ${selectedIds.includes('otro') ? 'border-brand/50 bg-brand/5' : 'border-white/10 bg-white/[0.02] hover:border-white/20'}`}>
                                            <span className={`w-4 h-4 rounded border-2 flex items-center justify-center shrink-0 ${selectedIds.includes('otro') ? 'border-brand bg-brand' : 'border-white/20'}`}>
                                                {selectedIds.includes('otro') && <svg className="w-3 h-3 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}><path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" /></svg>}
                                            </span>
                                            <span className="text-sm font-bold text-white">Otro contacto…</span>
                                        </button>
                                        {selectedIds.includes('otro') && (
                                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pl-7">
                                                <input value={manualContact.name} onChange={e => { const v = e.target.value; setManualContact(m => ({ ...m, name: v })); setSendMessage(buildCifoMessage(templateKey, v)); }} placeholder="Nombre" className="w-full min-w-0 bg-bkg-elevated border border-white/5 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-brand/40 transition-all" />
                                                <input value={manualContact.phone} onChange={e => setManualContact(m => ({ ...m, phone: e.target.value }))} placeholder="Teléfono" className="w-full min-w-0 bg-bkg-elevated border border-white/5 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-brand/40 transition-all" />
                                                <input type="email" value={manualContact.email} onChange={e => setManualContact(m => ({ ...m, email: e.target.value }))} placeholder="Email" className="w-full min-w-0 no-uppercase bg-bkg-elevated border border-white/5 rounded-lg px-3 py-2 text-white text-xs focus:outline-none focus:border-brand/40 transition-all" />
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* Plantilla + mensaje */}
                                <div>
                                    <label className="block text-[9px] font-black text-white/30 uppercase tracking-[0.2em] mb-2">Mensaje (email / WhatsApp)</label>
                                    <div className="flex gap-2 mb-3">
                                        <button type="button" onClick={() => pickTemplate('primera')}
                                            className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${templateKey === 'primera' ? 'border-brand/50 bg-brand/10 text-brand' : 'border-white/10 text-white/40 hover:text-white'}`}>
                                            Primera firma
                                        </button>
                                        <button type="button" onClick={() => pickTemplate('requerimiento')}
                                            className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${templateKey === 'requerimiento' ? 'border-amber-400/50 bg-amber-400/10 text-amber-400' : 'border-white/10 text-white/40 hover:text-white'}`}>
                                            Requerimiento
                                        </button>
                                        {/* Solo cuando venimos de rechazar el CIFO: la plantilla explica
                                            el motivo y que el certificado anterior queda anulado. */}
                                        {rechazo && (
                                            <button type="button" onClick={() => pickTemplate('correccion')}
                                                className={`flex-1 py-2 rounded-lg text-[10px] font-black uppercase tracking-wider border transition-all ${templateKey === 'correccion' ? 'border-red-400/50 bg-red-400/10 text-red-300' : 'border-white/10 text-white/40 hover:text-white'}`}>
                                                Corrección
                                            </button>
                                        )}
                                    </div>
                                    <textarea
                                        value={sendMessage}
                                        onChange={e => setSendMessage(e.target.value)}
                                        rows={10}
                                        className="w-full no-uppercase bg-bkg-elevated border border-white/5 rounded-xl px-4 py-3 text-white text-[12px] leading-relaxed focus:outline-none focus:border-brand/40 transition-all resize-y"
                                    />
                                    <p className="text-[10px] text-white/30 mt-2">🔗 El mensaje incluye el enlace único para subir el CIFO firmado.</p>
                                    {/* Lo que va a pasar además de mandar el mensaje: el firmado que
                                        guardamos deja de contar. Hay que decirlo — es lo que hace que
                                        el enlace vuelva a pedir la firma en vez de decirle al
                                        instalador que no queda nada pendiente. */}
                                    {sendDocsSel.includes('cifo') && estadoInst.cifo.firmado && (
                                        <p className="text-[10px] text-amber-400/70 mt-1.5 leading-relaxed">
                                            ⚠ Ya tenemos un CIFO firmado de este expediente. Al enviar, esa firma queda
                                            <strong className="text-amber-300"> anulada</strong> y el enlace le volverá a pedir
                                            la firma del documento actual.
                                        </p>
                                    )}
                                </div>

                                {sendStatus && (
                                    <p className={`text-[11px] ${sendStatus.ok ? 'text-emerald-400' : 'text-red-400'}`}>
                                        {sendStatus.ok ? '✅' : '❌'} {sendStatus.text}
                                    </p>
                                )}
                            </div>

                            {/* Footer — los canales viven AQUÍ, pegados a ENVIAR: es la
                                última decisión y la única que habilita el botón, y al
                                final de un cuerpo largo no se veían. */}
                            <div className="px-5 py-3.5 bg-white/[0.02] border-t border-white/[0.07] flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                                <div className="flex items-center gap-2">
                                    <CanalChip
                                        canal="email" nombre="Email"
                                        activo={willEmail} disponible={canEmail}
                                        detalle={`${nEmail} con email`} motivo="sin email"
                                        onClick={() => toggleChannel('email')}
                                    />
                                    <CanalChip
                                        canal="whatsapp" nombre="WhatsApp"
                                        activo={willWhatsapp} disponible={contactPhoneValid && waReady !== false}
                                        detalle={`${nPhone} con teléfono`}
                                        motivo={!contactPhoneValid ? 'sin teléfono' : 'no conectado'}
                                        onClick={() => toggleChannel('whatsapp')}
                                    />
                                </div>
                                <div className="flex items-center gap-2.5 shrink-0">
                                    <span className={`text-[9px] font-bold uppercase tracking-widest whitespace-nowrap ${avisoCanal ? 'text-amber-400/80' : 'text-white/25'}`}>
                                        {avisoCanal || `${selectedContacts.length} dest.`}
                                    </span>
                                    <button onClick={() => setSendOpen(false)} className="px-4 py-2.5 rounded-xl border border-white/10 text-white/50 text-[10px] font-black uppercase tracking-widest hover:text-white hover:border-white/30 transition-all">
                                        Cerrar
                                    </button>
                                    <button onClick={doSend} disabled={sending || (!willEmail && !willWhatsapp)}
                                        title={avisoCanal || 'Enviar'}
                                        className="flex-1 sm:flex-none flex items-center justify-center gap-2 px-6 py-2.5 rounded-xl bg-brand text-black text-[11px] font-black uppercase tracking-widest hover:brightness-110 active:scale-95 disabled:opacity-30 disabled:cursor-not-allowed transition-all">
                                        {sending
                                            ? <svg className="w-4 h-4 animate-spin" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z" /></svg>
                                            : <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2}><path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>}
                                        {sending ? 'Enviando…' : 'Enviar'}
                                    </button>
                                </div>
                            </div>
                        </div>

                        {/* ── VISOR: lo que va a salir, sin salir del envío ──────
                            El CIFO sale de buildHtml + anexos, lo MISMO que se guarda
                            en Drive al enviar (y que sirve el enlace de firma). La
                            documentación RITE, de /memoria-rite/files, la MISMA
                            generación que adjunta /instalador/enviar. */}
                        {verDoc && (() => {
                            const U = (f) => (f?.name || '').toUpperCase();
                            const rf = riteFiles.files || [];
                            const borrador = rf.find(f => U(f).includes('BORRADOR_CERTIFICADO'));
                            const memoriaPdf = rf.find(f => U(f).includes('MEMORIA_RITE') && U(f).endsWith('.PDF'));
                            const memoriaDocx = rf.find(f => U(f).endsWith('.DOCX'));
                            const riteSale = sendDocsSel.includes('rite') ? 'sale' : 'fuera';
                            const cargandoRite = riteFiles.estado === 'idle' || riteFiles.estado === 'cargando';
                            const falloRite = riteFiles.estado === 'error' ? riteFiles.error : '';
                            const pdfDe = (f, nombre) => cargandoRite || falloRite ? {}
                                : f && U(f).endsWith('.PDF') ? { pdf: f.base64 }
                                    : { sinVista: `El servicio RITE no ha devuelto ${nombre} en PDF.` };
                            const docsVisor = [
                                {
                                    key: 'cifo', grupo: 'cifo', titulo: 'Certificado CIFO',
                                    estado: sendDocsSel.includes('cifo') ? 'sale' : 'fuera',
                                    fuente: { html: buildHtml(), annexes: getAnnexPayload() },
                                },
                                ...(riteBloqueo ? [] : [
                                    {
                                        key: 'rite_borrador', grupo: 'rite', titulo: 'Borrador certificado RITE', estado: riteSale,
                                        pendiente: cargandoRite, fallo: falloRite, ...pdfDe(borrador, 'el borrador del certificado'),
                                        aviso: 'Es el borrador para copiar en la plataforma de Industria: lo registra el instalador.',
                                    },
                                    {
                                        key: 'rite_memoria', grupo: 'rite', titulo: 'Memoria RITE', estado: riteSale,
                                        pendiente: cargandoRite, fallo: falloRite, ...pdfDe(memoriaPdf, 'la memoria'),
                                        aviso: memoriaDocx ? 'La memoria va también en Word, para que la pueda editar antes de firmarla.' : null,
                                        descargas: memoriaDocx ? [{ nombre: memoriaDocx.name, base64: memoriaDocx.base64, mimetype: memoriaDocx.mimetype, etiqueta: 'Descargar el Word' }] : [],
                                    },
                                ]),
                            ];
                            return (
                                <VisorDocumentosEnvio
                                    docs={docsVisor}
                                    activo={verDoc}
                                    onActivo={(k) => { if (k.startsWith('rite')) cargarRiteFiles(); setVerDoc(k); }}
                                    onClose={() => setVerDoc(null)}
                                    onToggle={pickDoc}
                                />
                            );
                        })()}
                    </div>
                )}

                {/* ── OVERLAY DE ENVÍO (wow): enviando → enviado, estado por canal ── */}
                {sendPhase && (() => {
                    const anyOk = sendResults.some(r => r.status === 'ok');
                    const hasFail = sendResults.some(r => r.status === 'fail');
                    const hasUnavail = sendResults.some(r => r.status === 'unavailable');
                    const allGood = anyOk && !hasFail && !hasUnavail;
                    const done = sendPhase === 'done';
                    const tone = !done ? 'brand' : (allGood ? 'emerald' : (anyOk ? 'amber' : 'red'));
                    const glow = { brand: 'bg-brand/20', emerald: 'bg-emerald-500/25', amber: 'bg-amber-500/20', red: 'bg-red-500/20' }[tone];
                    const chMeta = {
                        email:    { name: 'Email',    path: 'M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z' },
                        whatsapp: { name: 'WhatsApp', path: 'M12 2a10 10 0 00-8.94 14.46L2 22l5.7-1.5A10 10 0 1012 2z' },
                    };
                    const statusMeta = {
                        ok:          { color: 'emerald', label: 'Enviado',       icon: 'M5 13l4 4L19 7' },
                        fail:        { color: 'red',     label: 'Error',         icon: 'M6 18L18 6M6 6l12 12' },
                        unavailable: { color: 'amber',   label: 'No disponible', icon: 'M12 9v2m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z' },
                    };
                    return (
                        <div className="fixed inset-0 z-[400] flex items-center justify-center bg-black/85 backdrop-blur-md p-4 animate-fade-in">
                            <div className="relative w-full max-w-md bg-[#0F1013] border border-white/10 rounded-3xl shadow-2xl overflow-hidden animate-scale-in">
                                <div className={`absolute -top-28 left-1/2 -translate-x-1/2 w-80 h-80 rounded-full blur-3xl pointer-events-none ${glow}`} />
                                <div className="relative px-8 py-9 flex flex-col items-center text-center">
                                    {!done ? (
                                        <>
                                            <div className="relative w-24 h-24 mb-6 flex items-center justify-center">
                                                <span className="absolute inset-0 rounded-full bg-brand/20 animate-ping" />
                                                <span className="absolute inset-4 rounded-full bg-brand/20 animate-ping" style={{ animationDelay: '0.5s' }} />
                                                <div className="relative w-16 h-16 rounded-full bg-brand/15 border border-brand/40 flex items-center justify-center">
                                                    <svg className="w-8 h-8 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.8} style={{ animation: 'float 1.8s ease-in-out infinite' }}><path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" /></svg>
                                                </div>
                                            </div>
                                            <h3 className="text-xl font-black uppercase tracking-tight text-white">Enviando CIFO…</h3>
                                            <p className="text-white/40 text-[10px] font-bold uppercase tracking-[0.2em] mt-1">{numexpte}</p>
                                            <div className="mt-6 w-full space-y-2">
                                                {willEmail && (
                                                    <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/10">
                                                        <svg className="w-4 h-4 animate-spin text-brand shrink-0" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z" /></svg>
                                                        <span className="text-[11px] font-bold text-white/70 uppercase tracking-wider">Enviando email…</span>
                                                    </div>
                                                )}
                                                {willWhatsapp && (
                                                    <div className="flex items-center gap-3 px-4 py-2.5 rounded-xl bg-white/[0.03] border border-white/10">
                                                        <svg className="w-4 h-4 animate-spin text-emerald-400 shrink-0" viewBox="0 0 24 24" fill="none"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.4 0 0 5.4 0 12h4z" /></svg>
                                                        <span className="text-[11px] font-bold text-white/70 uppercase tracking-wider">Enviando WhatsApp…</span>
                                                    </div>
                                                )}
                                            </div>
                                            <p className="mt-6 text-[10px] text-white/25 uppercase tracking-widest font-bold">No cierres esta ventana</p>
                                        </>
                                    ) : (
                                        <>
                                            <div className="relative w-24 h-24 mb-6 flex items-center justify-center">
                                                <span className={`absolute inset-0 rounded-full animate-ping ${tone === 'emerald' ? 'bg-emerald-500/20' : tone === 'amber' ? 'bg-amber-500/20' : 'bg-red-500/20'}`} />
                                                <div className={`relative w-20 h-20 rounded-full flex items-center justify-center border-2 ${tone === 'emerald' ? 'bg-emerald-500/15 border-emerald-400/50 text-emerald-400' : tone === 'amber' ? 'bg-amber-500/15 border-amber-400/50 text-amber-400' : 'bg-red-500/15 border-red-400/50 text-red-400'}`}>
                                                    <svg className="w-10 h-10 animate-scale-in" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d={anyOk ? 'M5 13l4 4L19 7' : 'M6 18L18 6M6 6l12 12'} /></svg>
                                                </div>
                                            </div>
                                            <h3 className="text-xl font-black uppercase tracking-tight text-white">{allGood ? '¡CIFO enviado!' : anyOk ? 'Enviado parcialmente' : 'No se pudo enviar'}</h3>
                                            <p className="text-white/40 text-[10px] font-bold uppercase tracking-[0.2em] mt-1">{numexpte}</p>
                                            <div className="mt-6 w-full space-y-2">
                                                {sendResults.map((r, i) => {
                                                    const cm = chMeta[r.channel]; const sm = statusMeta[r.status];
                                                    return (
                                                        <div key={i} className={`flex items-center gap-3 px-4 py-3 rounded-xl border ${sm.color === 'emerald' ? 'bg-emerald-500/[0.06] border-emerald-400/25' : sm.color === 'amber' ? 'bg-amber-500/[0.06] border-amber-400/25' : 'bg-red-500/[0.06] border-red-400/25'}`}>
                                                            <svg className="w-5 h-5 text-white/50 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.7}><path strokeLinecap="round" strokeLinejoin="round" d={cm.path} /></svg>
                                                            <div className="min-w-0 flex-1 text-left">
                                                                <div className="text-[11px] font-black uppercase tracking-wider text-white">{cm.name}</div>
                                                                <div className="text-[10px] text-white/45 truncate">{r.text}</div>
                                                            </div>
                                                            <span className={`flex items-center gap-1 text-[9px] font-black uppercase tracking-wider shrink-0 ${sm.color === 'emerald' ? 'text-emerald-400' : sm.color === 'amber' ? 'text-amber-400' : 'text-red-400'}`}>
                                                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}><path strokeLinecap="round" strokeLinejoin="round" d={sm.icon} /></svg>
                                                                {sm.label}
                                                            </span>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                            <div className="mt-7 w-full flex flex-col gap-2">
                                                <button onClick={exitToExpediente} className="w-full py-3 rounded-xl bg-brand text-black text-[11px] font-black uppercase tracking-widest hover:brightness-110 active:scale-95 transition-all">
                                                    Volver al expediente
                                                </button>
                                                <button onClick={() => setSendPhase(null)} className="w-full py-2.5 rounded-xl border border-white/10 text-white/40 text-[10px] font-black uppercase tracking-widest hover:text-white hover:border-white/30 transition-all">
                                                    Seguir aquí
                                                </button>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>
                        </div>
                    );
                })()}
            </div>
        </div>
    );
}
