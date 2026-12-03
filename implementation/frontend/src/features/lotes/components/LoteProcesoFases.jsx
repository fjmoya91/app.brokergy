import { useEffect, useMemo, useRef, useState } from 'react';
import axios from 'axios';
import { useModal } from '../../../context/ModalContext';
import { analizarProceso, SLOTS } from '../logic/loteProceso';
import { computeLoteEco } from '../logic/loteEco';
import { EnviarDocLoteModal } from './EnviarDocLoteModal';
import { AhorrosVerificadosModal } from './AhorrosVerificadosModal';
import { FirmadosSoModal } from './FirmadosSoModal';
import SendActionOverlay from '../../../components/SendActionOverlay';
import { CobroClientesPanel } from './CobroClientesPanel';
import { SolicitudEmisionModal } from './SolicitudEmisionModal';
import { BecaeEnVivo } from './BecaeEnVivo';
import { Ico } from '../../facturacion/estilo';

// El candado de «aún no le toca» (trazo 24×24, como los iconos de facturacion/estilo).
const ICO_CANDADO = 'M7 11V8a5 5 0 0 1 10 0v3 M5 11h14v10H5z';
const ICO_SUBIR = 'M12 20V9m-5 5 5-5 5 5M5 4h14';

// ─────────────────────────────────────────────────────────────────────────────
// El proceso del lote, por FASES, en el orden real del trámite. Sustituye a los
// dos bloques sueltos de antes ("Documentos del lote" + "Acciones"), que obligaban
// a saber de memoria qué iba antes de qué.
//
// Cada fase muestra sus documentos, sus acciones y —si aún no toca— el motivo por
// el que está bloqueada. Los documentos y el estado del lote los manda el backend
// (services/loteDocs.js); aquí solo se pintan. Ver logic/loteProceso.js.
// ─────────────────────────────────────────────────────────────────────────────

const fileToBase64 = (file) => new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = reject;
    r.readAsDataURL(file);
});

const fmtFecha = (iso) => {
    if (!iso) return null;
    try { return new Date(iso).toLocaleDateString('es-ES'); } catch { return null; }
};

const eur = (n) => (Number(n) || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 });

// El ciclo de un documento tiene CUATRO estados, y cada uno su color, para saber de
// un vistazo si la pelota está en nuestro tejado o en el del S.O./verificador:
//   BORRADOR (gris)   · generado o subido, todavía no ha salido
//   ENVIADO  (ámbar)  · salió al S.O./verificador — esperando respuesta
//   RECIBIDO (azul)   · ha vuelto firmado, PENDIENTE DE REVISAR
//   OK       (verde)  · revisado y dado por bueno por un ADMIN
// Desde el 12/11/2026 con las fichas de color de la casa (`.fx-chip-*`, papel crema:
// loteFichaEstilo.js). El «recibido» pasa del cian al azul pizarra: sobre crema es
// el que se lee como «hay algo nuevo que mirar».
const ESTADOS_DOC = {
    ok:       { label: 'OK',       cls: 'fx-chip-ok' },
    recibido: { label: 'Por revisar', cls: 'fx-chip-pizarra' },
    enviado:  { label: 'Enviado',  cls: 'fx-chip-ambar' },
    borrador: { label: 'Borrador', cls: 'fx-chip-borde' },
};

export const estadoDeDoc = (doc) => {
    if (!doc) return 'borrador';
    if (doc.validado_at) return 'ok';
    if (doc.signed_link) return 'recibido';
    if (doc.sent_at) return 'enviado';
    return 'borrador';
};

// Un papel que llega de FUERA y no se firma (plan, informes, dictamen, certificado
// CAE) no es un "borrador": está recibido y guardado, y no le queda ningún paso.
const GUARDADO = { label: 'Guardado', cls: 'fx-chip-ok' };

// El icono de un documento, en una baldosa del color de su estado.
const TONO_ICONO = {
    ok: 'fx-tile-verde', recibido: 'lt-tile-azul', enviado: 'fx-tile-ambar',
    borrador: 'fx-tile-crema', falta: 'fx-tile-ambar', vacio: 'fx-tile-gris',
};
const IconoDoc = ({ tono = 'borrador', mas = false }) => (
    <span className={`fx-tile ${TONO_ICONO[tono] || TONO_ICONO.borrador}`}>
        <Ico n={mas ? 'mas' : 'pdf'} size={18} />
    </span>
);

const EstadoPill = ({ doc }) => {
    const estado = estadoDeDoc(doc);
    const cfg = SLOTS[doc?.tipo];
    const e = (estado === 'borrador' && cfg && !cfg.firmable && !cfg.importe) ? GUARDADO : ESTADOS_DOC[estado];
    return <span className={`fx-chip ${e.cls}`}>{e.label}</span>;
};

// Documentos que pueden volver firmados (los que salen a firmar).
const TIPOS_FIRMABLES = ['solicitud_verificacion', 'anexo_i_listado', 'ficha_res', 'oferta_verificacion'];
const esFirmable = (doc) => TIPOS_FIRMABLES.includes(doc?.tipo);

// Fila de un documento. Cuando ha vuelto firmado, el firmado se pinta como una
// SUBFILA propia: son dos cosas distintas (lo que mandamos y lo que nos
// devolvieron) y antes se confundían en un solo enlace.
const Fila = ({ doc, acciones = null, onBorrar = null, onSubirFirmado = null, onValidar = null,
    onMarcarPagada = null, onJustificantePago = null, onReemplazar = null, ocupado = false, children = null }) => {
    const fecha = fmtFecha(doc.sent_at) || fmtFecha(doc.uploaded_at);
    const estado = estadoDeDoc(doc);
    return (
        <div className={`lt-doc ${estado === 'ok' ? 'lt-doc-ok' : estado === 'recibido' ? 'lt-doc-recibido' : ''}`}>
            <div className="lt-doc-fila">
                <IconoDoc tono={estado} />
                <div className="lt-doc-txt">
                    <b>{doc.label || doc.file_name}</b>
                    <small>
                        {[doc.sent_at ? `Enviado el ${fecha}` : (fecha ? `Subido el ${fecha}` : null),
                          doc.importe ? eur(doc.importe) : null].filter(Boolean).join(' · ') || '—'}
                    </small>
                    {/* Lo que se le RECLAMÓ al S.O. sobre este documento. Va aquí y no
                        solo en el cuadro de mando porque es donde se mira la factura:
                        sin esta línea, un pago ya pedido no se distinguía de uno que
                        nunca salió. Una vez COBRADA pierde el ámbar de "pendiente":
                        pasa a ser el historial de cómo se llegó a cobrar. */}
                    {doc.pago_solicitado_at && (
                        <small className={doc.pagado_at ? '' : 'lt-ambar-txt'}>
                            Pago pedido el {fmtFecha(doc.pago_solicitado_at)}
                            {doc.pago_solicitado_to ? ` a ${doc.pago_solicitado_to}` : ''}
                            {Number(doc.pago_solicitado_veces) > 1 ? ` · ${doc.pago_solicitado_veces} veces` : ''}
                        </small>
                    )}
                </div>
                <div className="lt-doc-der">
                    <EstadoPill doc={doc} />
                    {/* Columnas FIJAS (Ver · sustituir · quitar): en todas las filas los
                        botones caen en el mismo sitio, falte el que falte. */}
                    <div className="lt-doc-btns">
                    {doc.draft_link && (
                        <a href={doc.draft_link} target="_blank" rel="noopener noreferrer" className="fx-btn fx-btn-sec fx-btn-peq lt-c-ver">Ver</a>
                    )}
                    {/* Reemplazar es gestionar ESTE documento, así que va en su fila y
                        no como un botón suelto de la fase. */}
                    {onReemplazar && (
                        <label title="Sustituir por otro PDF" aria-label="Sustituir por otro PDF"
                            className="fx-ico-btn lt-subir lt-c-rep" aria-disabled={ocupado || undefined}>
                            <Ico n="reintentar" size={18} />
                            <input type="file" accept="application/pdf" disabled={ocupado}
                                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onReemplazar(f); }} />
                        </label>
                    )}
                    {onBorrar && (
                        <button type="button" onClick={onBorrar} title="Quitar del lote" aria-label="Quitar del lote" className="fx-ico-btn lt-c-del">
                            <Ico n="x" size={18} />
                        </button>
                    )}
                    </div>
                </div>
            </div>

            {/* Lo que la app ha LEÍDO de este documento (ahorros, nº de dictamen,
                códigos CAE…) va pegado a él: es su gestión, no una tarea de la fase. */}
            {children && <div className="lt-doc-extra">{children}</div>}

            {/* Lo que nos han DEVUELTO firmado, en su propia línea. */}
            {doc.signed_link && (
                <div className={`lt-doc-sub ${estado === 'ok' ? 'lt-doc-sub-ok' : 'lt-doc-sub-azul'}`}>
                    <b>Firmado recibido</b>
                    <span>{fmtFecha(doc.signed_at) || ''}</span>
                    <a href={doc.signed_link} target="_blank" rel="noopener noreferrer" className="fx-btn fx-btn-sec fx-btn-peq">Abrir</a>
                    {/* Sustituir el firmado es gestión DE ESTE firmado: va en su línea. */}
                    {onSubirFirmado && (
                        <label title="Sustituir el firmado por otro PDF" className="fx-link lt-subir" aria-disabled={ocupado || undefined}>
                            Sustituir
                            <input type="file" accept="application/pdf" disabled={ocupado}
                                onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onSubirFirmado(f); }} />
                        </label>
                    )}
                    <div style={{ flex: 1 }} />
                    {doc.validado_at ? (
                        <span>
                            <b>OK</b>{doc.validado_por ? ` · ${doc.validado_por}` : ''}
                            {onValidar && (
                                <button type="button" onClick={() => onValidar(false)} disabled={ocupado} className="fx-link" style={{ marginLeft: 8 }}>quitar</button>
                            )}
                        </span>
                    ) : onValidar ? (
                        <button type="button" onClick={() => onValidar(true)} disabled={ocupado} className="fx-btn fx-btn-pri fx-btn-peq">
                            <Ico n="check" size={16} />Dar por bueno
                        </button>
                    ) : null}
                </div>
            )}

            {/* El COBRO de una factura, en su propia línea. Es el final de su vida
                —subida → remitida → reclamada → PAGADA—: una factura ya cobrada no
                puede seguir figurando como pendiente. El justificante vive con el
                resto del papeleo del lote, no en un correo. */}
            {doc.pagado_at && (
                <div className="lt-doc-sub lt-doc-sub-ok">
                    <b>Pagada</b>
                    <span>{fmtFecha(doc.pagado_at)}</span>
                    {doc.pago_justificante_link ? (
                        <a href={doc.pago_justificante_link} target="_blank" rel="noopener noreferrer" className="fx-btn fx-btn-sec fx-btn-peq">
                            Ver justificante
                        </a>
                    ) : onJustificantePago ? (
                        <BotonSubir disabled={ocupado} onFile={onJustificantePago}>
                            {ocupado ? 'Subiendo…' : 'Subir el justificante de pago'}
                        </BotonSubir>
                    ) : null}
                    <div style={{ flex: 1 }} />
                    {doc.pago_justificante_link && onJustificantePago && (
                        <BotonSubir disabled={ocupado} onFile={onJustificantePago}>
                            {ocupado ? 'Subiendo…' : 'Reemplazar'}
                        </BotonSubir>
                    )}
                    {onMarcarPagada && (
                        <button type="button" onClick={() => onMarcarPagada(false)} disabled={ocupado} className="fx-link">quitar</button>
                    )}
                </div>
            )}

            {(acciones || (onSubirFirmado && !doc.signed_link) || (!doc.pagado_at && (onMarcarPagada || onJustificantePago))) && (
                <div className="lt-doc-acc">
                    {onSubirFirmado && !doc.signed_link && (
                        <BotonSubir disabled={ocupado} onFile={onSubirFirmado}>Subir el firmado</BotonSubir>
                    )}
                    {/* Dos caminos al mismo sitio: con el justificante delante se
                        sube (y eso ya la da por pagada — el papel es la prueba), y
                        sin él se puede marcar igual, que es lo que pasa cuando el
                        S.O. avisa del pago antes de mandar el resguardo. */}
                    {!doc.pagado_at && onJustificantePago && (
                        <BotonSubir disabled={ocupado} onFile={onJustificantePago} destacado>
                            {ocupado ? 'Subiendo…' : 'Subir el justificante de pago'}
                        </BotonSubir>
                    )}
                    {!doc.pagado_at && onMarcarPagada && (
                        <button type="button" onClick={() => onMarcarPagada(true)} disabled={ocupado} className="fx-btn fx-btn-sec fx-btn-peq">
                            <Ico n="euro" size={16} />Marcar pagada
                        </button>
                    )}
                    {acciones}
                </div>
            )}
        </div>
    );
};

// Botón-etiqueta para subir un PDF a un slot. `destacado` = la acción principal
// (naranja): es lo que hay que traer AHORA.
const BotonSubir = ({ children, disabled, onFile, destacado = false }) => (
    <label className={`fx-btn ${destacado ? 'fx-btn-pri' : 'fx-btn-sec'} fx-btn-peq lt-subir`} aria-disabled={disabled || undefined}>
        <Ico d={ICO_SUBIR} size={16} />{children}
        <input type="file" accept="application/pdf" disabled={disabled}
            onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onFile(f); }} />
    </label>
);

// ─── Arrastrar los firmados: TODO el bloque de la fase es zona de suelta ─────
//
// Con una cajita punteada hay que apuntar, y lo que se arrastra aquí viene de
// una descarga de seis PDF: se suelta en el sitio donde se está mirando, que es
// la fase entera. Y se avisa ANTES de llegar — en cuanto el ratón entra en la
// ventana con ficheros, las fases que aceptan suelta se marcan; sin eso hay que
// adivinar dónde vale soltar y el intento acaba en el escritorio.
//
// `arrastrando` cambia DOS veces por arrastre (al empezar y al acabar); el
// resaltado de la fase concreta se hace tocando las clases del propio nodo, sin
// estado de React: `Fase` se recrea en cada render del padre, así que un
// `useState` dentro la remontaría a mitad de arrastre y el navegador cancelaría
// el hover.
function useArrastreDeFicheros() {
    const [arrastrando, setArrastrando] = useState(false);
    useEffect(() => {
        let t = null;
        const conFicheros = (e) => Array.from(e.dataTransfer?.types || []).includes('Files');
        const mover = (e) => {
            // Sin `preventDefault` el navegador NO deja soltar; y si se suelta
            // fuera de una zona, ABRE el PDF y se pierde lo que hubiera en
            // pantalla. Va a nivel de ventana y solo mientras este panel está
            // montado: las demás zonas de la app siguen recibiendo su evento —
            // esto corre después, en burbuja, y solo evita la navegación.
            e.preventDefault();
            if (!conFicheros(e)) return;
            setArrastrando(true);
            clearTimeout(t);
            // `dragover` se repite mientras se arrastra. Si deja de llegar, el
            // arrastre salió de la ventana: no hay un evento fiable para eso.
            t = setTimeout(() => setArrastrando(false), 220);
        };
        const fin = (e) => { if (e.type === 'drop') e.preventDefault(); clearTimeout(t); setArrastrando(false); };
        window.addEventListener('dragover', mover);
        window.addEventListener('drop', fin);
        window.addEventListener('dragend', fin);
        return () => {
            clearTimeout(t);
            window.removeEventListener('dragover', mover);
            window.removeEventListener('drop', fin);
            window.removeEventListener('dragend', fin);
        };
    }, []);
    return arrastrando;
}

// Clase del resaltado de la fase (o la fila) que tiene el puntero encima.
const RESALTE = ['lt-resalte'];

const pdfsDe = (lista) => Array.from(lista || []).filter(f => /\.pdf$/i.test(f.name));

// La pista dentro de la fase: dice que se puede arrastrar y, pulsándola, abre el
// selector — arrastrar no siempre es posible (un adjunto que solo se puede
// descargar, un portátil con panel táctil).
const PistaSuelta = ({ arrastrando, texto, onFiles }) => (
    <label className={`lt-pista lt-subir ${arrastrando ? 'lt-pista-activa' : ''}`}>
        <Ico n="abajo" size={18} />
        <span>{arrastrando ? 'Suéltalos en cualquier parte de este paso' : texto}</span>
        <u>o elígelos</u>
        <input type="file" accept="application/pdf" multiple
            onChange={(e) => { const fs = pdfsDe(e.target.files); e.target.value = ''; if (fs.length) onFiles(fs); }} />
    </label>
);

// Botón de acción de una fase (abre un modal del lote). `tono`: 'pri' = la acción
// principal del paso (naranja, UNA), 'amber' = algo que repara (requerimiento),
// el resto, secundario.
const BotonAccion = ({ children, onClick, disabled, title, tono = 'sec' }) => (
    <button type="button" onClick={onClick} disabled={disabled} title={title}
        className={`fx-btn ${tono === 'pri' ? 'fx-btn-pri' : 'fx-btn-sec'} fx-btn-peq`}>
        {tono === 'amber' && <Ico n="alerta" size={16} />}
        {children}
    </button>
);

// Botón pequeño para una acción SOBRE un documento (enviarlo, reenviarlo). Va en
// la fila del documento, con el mismo tamaño que "Subir firmado" o "Dar por bueno".
const BotonFila = ({ children, onClick, disabled, title, pri = false }) => (
    <button type="button" onClick={onClick} disabled={disabled} title={title}
        className={`fx-btn ${pri ? 'fx-btn-pri' : 'fx-btn-sec'} fx-btn-peq`}>
        {children}
    </button>
);

// ─── Un documento que el trámite ESPERA y todavía no está ────────────────────
// Cada documento esperado tiene su fila esté o no esté: si falta, la fila es un
// hueco punteado con su botón de subir, y se le puede soltar el PDF encima. Al
// subirlo, el hueco pasa a ser la fila del documento en el mismo sitio.
//
// `requerido` cuenta como "falta" en la cabecera de la fase; `opcional` dice que
// puede no llegar nunca (inexactitudes, requerimientos); sin ninguno de los dos,
// es un papel que llega pero del que no depende el siguiente paso.
// `onFile` null = no se sube: se genera con una acción de la fase (y lo dice `hint`).
const Hueco = ({ label, hint = null, requerido = false, opcional = false, siguiente = false,
    ocupado = false, textoOcupado = 'Subiendo…', arrastrando = false, onFile = null,
    compacto = false, textoBoton = 'Subir PDF', children = null }) => {
    const dnd = onFile ? {
        // La suelta sobre la FILA gana a la de la fase (que es para los firmados):
        // aquí se sabe exactamente qué documento es.
        onDragOver: (e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.classList.add(...RESALTE); },
        onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove(...RESALTE); },
        onDrop: (e) => {
            e.preventDefault(); e.stopPropagation();
            e.currentTarget.classList.remove(...RESALTE);
            const f = pdfsDe(e.dataTransfer?.files)[0];
            if (f && !ocupado) onFile(f);
        },
    } : {};
    const estado = requerido
        ? { t: 'Falta', c: siguiente ? 'fx-chip-ambar' : 'fx-chip-gris' }
        : opcional ? { t: 'Opcional', c: 'fx-chip-borde' } : { t: 'Pendiente', c: 'fx-chip-gris' };
    if (compacto) {
        return (
            <div {...dnd} className="lt-hueco lt-hueco-peq">
                {/* Mismo esqueleto que las demás filas (icono · texto · chip · botones),
                    solo que más bajo: así no descuadra la columna. */}
                <div className="lt-doc-fila">
                    <IconoDoc tono="vacio" mas />
                    <div className="lt-doc-txt"><b>{label}</b></div>
                    <div className="lt-doc-der">
                        <span className={`fx-chip ${estado.c}`}>{estado.t}</span>
                        <div className="lt-doc-btns">
                            {onFile && (
                                <BotonSubir disabled={ocupado} onFile={onFile}>{ocupado ? textoOcupado : textoBoton}</BotonSubir>
                            )}
                        </div>
                    </div>
                </div>
            </div>
        );
    }
    return (
        <div {...dnd} className={`lt-hueco ${siguiente ? 'lt-hueco-sig' : ''}`}>
            <div className="lt-doc-fila">
                <IconoDoc tono={siguiente ? 'falta' : 'vacio'} mas />
                <div className="lt-doc-txt">
                    <b>{label}</b>
                    {hint && <small>{arrastrando && onFile ? 'Suéltalo aquí' : hint}</small>}
                </div>
                <div className="lt-doc-der">
                    <span className={`fx-chip ${estado.c}`}>{estado.t}</span>
                    <div className="lt-doc-btns">
                    {onFile && (
                        <BotonSubir disabled={ocupado} onFile={onFile} destacado={siguiente}>
                            {ocupado ? textoOcupado : textoBoton}
                        </BotonSubir>
                    )}
                    </div>
                </div>
            </div>
            {children && <div className="lt-doc-acc">{children}</div>}
        </div>
    );
};

// ─── Un aviso NO se repite por actuación ─────────────────────────────────────
// El informe del paquete son cinco actuaciones con los MISMOS avisos, así que
// listándolos uno por uno salían quince líneas de las que trece decían lo mismo
// —y enterraban las cinco que se ha venido a leer, con el botón de cerrar al
// final de todo—. Se agrupa por el TEXTO del aviso y se dice DÓNDE pasa.
//
// `mensajesDe(a)` devuelve los mensajes de una actuación; `total` es cuántas se
// han armado, para poder decir "en las 5" en vez de enumerarlas todas — que es
// el caso normal y el que más ruido hacía.
function agruparPorMensaje(actuaciones, mensajesDe, total) {
    const porTexto = new Map();
    for (const a of (actuaciones || [])) {
        for (const m of (mensajesDe(a) || [])) {
            if (!porTexto.has(m)) porTexto.set(m, []);
            porTexto.get(m).push(a.n);
        }
    }
    return [...porTexto.entries()].map(([mensaje, enes]) => {
        const donde = (total > 1 && enes.length >= total)
            ? `en las ${total} actuaciones`
            : `en ${enes.sort((x, y) => x - y).map(n => `E${n}`).join(', ')}`;
        return { texto: `${mensaje} · ${donde}` };
    });
}

// `faseAbrir` = { n, k }: la ficha pide abrir la fase n (al pulsar un paso de la
// cabecera o «Lo siguiente»); `k` cambia en cada petición.
export function LoteProcesoFases({ lote, onChanged, canSeeMargin = false, acciones = {}, faseAbrir = null }) {
    const { showConfirm, showAlert } = useModal();
    const [subiendo, setSubiendo] = useState(null);   // slot en curso
    const [error, setError] = useState('');
    const [docAEnviar, setDocAEnviar] = useState(null);   // documento que se está mandando al S.O.
    const [importeFactura, setImporteFactura] = useState('');
    // Lo leído del informe o del dictamen, a la espera de que alguien lo revise.
    // `modo` dice cuál de los dos, que es lo único que cambia en el modal.
    const [propuestaAhorros, setPropuestaAhorros] = useState(null);
    const [modoRevision, setModoRevision] = useState('informe');
    const [leyendoInforme, setLeyendoInforme] = useState(false);
    const [leyendoDictamen, setLeyendoDictamen] = useState(false);
    const [leyendoInex, setLeyendoInex] = useState(null);      // key del informe de inexactitudes
    const [preparandoReq, setPreparandoReq] = useState(null);  // ronda del requerimiento
    const [generandoAnexos, setGenerandoAnexos] = useState(false);
    // Popup que pregunta a nombre de qué apoderado sale la solicitud de emisión.
    const [eligiendoFirmante, setEligiendoFirmante] = useState(false);
    // Los PDF que acaba de soltar el usuario, a la espera de que el modal los
    // analice. Se guardan los File tal cual: el modal los sube dos veces (analizar
    // y aplicar) y así no hay que volver a pedirlos.
    const [firmadosSueltos, setFirmadosSueltos] = useState(null);
    // ¿Se está arrastrando algo sobre la ventana? Para marcar las fases que
    // aceptan suelta antes de que el puntero llegue a ellas.
    const arrastrando = useArrastreDeFicheros();
    // Destino ya decidido (se entra por el botón de una fila, no arrastrando).
    const [asignacionInicial, setAsignacionInicial] = useState(null);
    // Overlay ESTÁNDAR mientras se lee un PDF y para contar cómo ha ido. Leer un
    // informe tarda entre 6 y 14 segundos: sin él, el usuario pulsa y no pasa nada
    // visible, así que vuelve a pulsar. Nunca un showAlert pelado (ver el estándar
    // en components/SendActionOverlay.jsx).
    const [lectura, setLectura] = useState(null);
    // Acordeón: UNA fase abierta a la vez. undefined = la que toca (la actual);
    // null = todas plegadas; un número = la que se abrió a mano.
    const [faseAbierta, setFaseAbierta] = useState(undefined);
    // Al abrir una fase a mano se lleva a la vista; al montar, no.
    const refsFase = useRef({});
    const faseALaVista = useRef(null);
    useEffect(() => {
        const n = faseALaVista.current;
        if (n == null) return;
        faseALaVista.current = null;
        refsFase.current[n]?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, [faseAbierta]);
    useEffect(() => {
        if (!faseAbrir?.n) return;
        faseALaVista.current = faseAbrir.n;
        setFaseAbierta(faseAbrir.n);
    }, [faseAbrir?.k]); // eslint-disable-line react-hooks/exhaustive-deps


    const p = useMemo(() => analizarProceso(lote), [lote]);

    // Cuántos expedientes tienen ya su ahorro VERIFICADO. Es lo que decide si el
    // lote puede pasar a pagar al cliente, así que se dice en la propia fase en
    // vez de descubrirse al intentar cambiar el estado y comerse un error.
    const verif = useMemo(() => {
        const eco = computeLoteEco(lote);
        return { n: eco.nVerif || 0, total: eco.nTotal || 0, completo: !!eco.fullyVerif };
    }, [lote]);

    // Lo que la operación le cuesta al SUJETO OBLIGADO en €/MWh: la verificación que
    // paga él (importe de la factura del verificador) MÁS lo que nos paga a nosotros
    // (oferta del lote). No entra en nuestro margen — no es un coste de Brokergy.
    const costeSo = useMemo(() => {
        const importe = Number(p.facturaVerificador?.importe) || 0;
        if (!importe) return null;
        const eco = computeLoteEco(lote);
        // Si todos los expedientes tienen ahorro verificado se usa ese, que es el que
        // de verdad se factura; si no, el estimado (y se avisa de que lo es).
        const mwh = eco.fullyVerif && eco.ahorroMwhVerif > 0 ? eco.ahorroMwhVerif : eco.ahorroMwh;
        if (!(mwh > 0)) return null;
        const verifMwh = importe / mwh;
        const nuestro = eco.ofertaLote;
        return {
            importe, mwh, verifMwh, nuestro,
            total: nuestro != null ? verifMwh + nuestro : null,
            estimado: !(eco.fullyVerif && eco.ahorroMwhVerif > 0),
        };
    }, [lote, p.facturaVerificador]);

    // ── Subida genérica a un slot ─────────────────────────────────────────────
    const subir = async (slot, file, extra = {}) => {
        if (!file) return null;
        if (file.type !== 'application/pdf') { setError('El fichero debe ser un PDF.'); return null; }
        setError('');
        setSubiendo(slot);
        try {
            const base64 = await fileToBase64(file);
            const { data } = await axios.post(`/api/lotes/${lote.id}/documentos/${slot}`, {
                base64, fileName: file.name, ...extra,
            });
            if (onChanged) onChanged();
            return data || null;
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo subir el documento.');
            return null;
        } finally {
            setSubiendo(null);
        }
    };

    // ── El PDF que nos devuelven FIRMADO, de cualquier documento del lote ─────
    // Vale para el Anexo I, las fichas, la solicitud o la oferta: da igual que el
    // S.O. haya firmado por el enlace o nos lo mande por email, acaba en el mismo
    // sitio (mismo endpoint que la firma pública).
    // Subir el firmado de UNA fila entra por el MISMO sitio que soltarlos todos:
    // así la comprobación de la firma y el `_fdo` no dependen de por dónde hayas
    // entrado. La diferencia es que aquí el documento ya se sabe —lo dice la
    // fila—, así que va asignado de partida y no hay nada que emparejar.
    const subirFirmado = (docKey, file) => {
        if (!file) return;
        if (file.type !== 'application/pdf') { setError('El fichero firmado debe ser un PDF.'); return; }
        setError('');
        setAsignacionInicial({ [file.name]: docKey });
        setFirmadosSueltos([file]);
    };

    // Visto bueno del ADMIN: que vuelva firmado no quiere decir que esté bien.
    const validar = async (docKey, ok) => {
        setError('');
        setSubiendo(docKey);
        try {
            await axios.post(`/api/lotes/${lote.id}/documentos/${docKey}/validar`, { ok });
            if (onChanged) onChanged();
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo marcar el documento.');
        } finally {
            setSubiendo(null);
        }
    };

    // ── El COBRO de una factura del lote ──────────────────────────────────────
    // "Pagada" es el último sello de la vida de una factura y faltaba: sin él, una
    // ya cobrada seguía figurando como pendiente y el botón del cuadro de mando se
    // la volvía a reclamar al S.O. — reclamarle a quien ya pagó.
    const marcarPagada = async (docKey, ok) => {
        if (!ok) {
            const conf = await showConfirm(
                'Se retirará la marca de PAGADA. Si hay justificante de pago subido, se archivará en la subcarpeta OLD de Drive (no se borra).',
                'Quitar la marca de pagada', 'warning');
            if (!conf) return;
        }
        setError('');
        setSubiendo(docKey);
        try {
            await axios.post(`/api/lotes/${lote.id}/documentos/${docKey}/pago`, { pagado: ok });
            if (onChanged) onChanged();
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo registrar el pago.');
        } finally { setSubiendo(null); }
    };

    // El justificante ES la prueba del cobro, así que subirlo da la factura por
    // pagada: pedir además que se pulse la casilla deja el papel dentro y la marca
    // sin poner. Mismo criterio que el justificante de registro del MITECO.
    const subirJustificantePago = async (docKey, file) => {
        if (!file) return;
        if (file.type !== 'application/pdf') { setError('El justificante de pago debe ser un PDF.'); return; }
        setError('');
        setSubiendo(docKey);
        try {
            const base64 = await fileToBase64(file);
            await axios.post(`/api/lotes/${lote.id}/documentos/${docKey}/pago`, {
                pagado: true, base64, fileName: file.name,
            });
            if (onChanged) onChanged();
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo subir el justificante de pago.');
        } finally { setSubiendo(null); }
    };

    // Props comunes de una fila de documento (firmado + visto bueno cuando aplica).
    // El cobro solo se ofrece sobre FACTURAS y solo al ADMIN: es dinero, y el
    // backend lo repite (la ruta es adminOnly).
    const propsFila = (d) => {
        const esFactura = !!SLOTS[d.tipo]?.importe;
        return {
            ocupado: subiendo === d.key,
            onSubirFirmado: esFirmable(d) ? (f) => subirFirmado(d.key, f) : null,
            onValidar: (canSeeMargin && d.signed_link) ? (ok) => validar(d.key, ok) : null,
            onBorrar: (SLOTS[d.tipo] && !d.signed_link) ? () => borrar(d) : null,
            // Sustituir el PDF: solo en los que se SUBEN y son uno por lote (los
            // múltiples se añaden; los generados se rehacen desde su acción).
            onReemplazar: (SLOTS[d.tipo] && !SLOTS[d.tipo].multiple) ? (f) => reemplazar(d, f) : null,
            onMarcarPagada: (canSeeMargin && esFactura) ? (ok) => marcarPagada(d.key, ok) : null,
            onJustificantePago: (canSeeMargin && esFactura) ? (f) => subirJustificantePago(d.key, f) : null,
        };
    };

    const borrar = async (doc) => {
        const ok = await showConfirm(`¿Quitar "${doc.label || doc.file_name}" del lote?\n\nSe borra también de la carpeta de Drive.`, 'Quitar documento', 'warning');
        if (!ok) return;
        setError('');
        try {
            await axios.delete(`/api/lotes/${lote.id}/documentos/${doc.key}`);
            if (onChanged) onChanged();
        } catch (err) {
            setError(err.response?.data?.error || 'No se pudo borrar el documento.');
        }
    };

    // Fase 1 — al subir la solicitud, el paso siguiente es SIEMPRE generar el Anexo I.
    const subirSolicitud = async (file) => {
        const r = await subir('solicitud_verificacion', file);
        if (!r?.documento) return;
        const seguir = await showConfirm(
            'Solicitud de verificación guardada en el lote.\n\n¿Generamos ahora el Anexo I y las fichas RES para mandárselos al Sujeto Obligado? La solicitud irá ya incluida.',
            'Solicitud subida', 'success'
        );
        if (seguir && acciones.abrirAnexo) acciones.abrirAnexo();
    };

    // Fase 1 — la solicitud llega de beCAE (sola al consultar o con el botón): se
    // pregunta si se manda ya al S.O. o se revisa antes. «Sí» abre el MISMO envío de
    // siempre (Anexo I + fichas, con la solicitud incluida); nada sale sin ese clic.
    const proponerEnvioSo = async () => {
        const seguir = await showConfirm(
            'Ya está en el lote la solicitud de beCAE, la del verificador.\n\n¿La enviamos ahora al Sujeto Obligado con el Anexo I y las fichas para que los firme, o prefieres revisarla antes?',
            'Solicitud traída de beCAE', 'success', { confirmar: 'Sí, enviarla al S.O.', cancelar: 'Revisarla antes' }
        );
        if (seguir && acciones.abrirAnexo) acciones.abrirAnexo();
    };

    // Fase 3 — al subir la oferta, el paso siguiente es mandarla al S.O. a firmar.
    const subirOferta = async (file) => {
        const r = await subir('oferta_verificacion', file);
        if (!r?.documento) return;
        const enviar = await showConfirm(
            'La oferta de verificación ya está guardada en la carpeta del lote.\n\n¿La enviamos ahora al Sujeto Obligado para que la firme?'
            // Con varios lotes en marcha, mandarlas de una en una son cuatro correos
            // iguales el mismo día — la forma de que no conteste a ninguno. Se dice
            // aquí, que es donde se está decidiendo, y no en una ayuda que nadie abre.
            + '\n\nCon varios lotes en marcha se mandan todas en un solo correo desde el resumen de'
            + ' Lotes: \u201c\u2709 Pedir la firma de las ofertas\u201d.',
            'Oferta subida', 'success',
            // Las palabras de la DECISIÓN, no "Aceptar / Cancelar": aquí *Cancelar*
            // se lee como deshacer la subida —que es justo lo que no hace— y quien
            // quería mandarlas juntas no encontraba dónde decir que no.
            { confirmar: '✉ Enviarla ahora al S.O.', cancelar: 'Ahora no · las mando juntas' }
        );
        if (enviar) setDocAEnviar(r.documento);
    };

    // Fase 4 — la factura del verificador trae su importe, y el importe SE LEE.
    //
    // Antes había que teclearlo en un campo antes de soltar el PDF, y si se te
    // olvidaba (que es lo normal: sueltas el fichero y ya está) la factura
    // quedaba guardada sin importe y el resumen seguía sin saber lo que le cuesta
    // la verificación al S.O. Ahora el backend lo lee de la propia factura —su
    // BASE IMPONIBLE— y lo escribe también en el coste de verificación del lote,
    // que es de donde sale el €/MWh. El campo sigue estando para forzarlo a mano.
    const subirFacturaVerificador = async (file) => {
        const imp = Number(String(importeFactura).replace(',', '.'));
        // El overlay se abre ANTES de la petición: la lectura tarda unos segundos y
        // sin señal el usuario cree que no ha pasado nada y vuelve a soltar el PDF.
        const leemos = !(Number.isFinite(imp) && imp > 0);
        if (leemos) setLectura({ phase: 'sending', sendingTitle: 'Leyendo la factura…', subtitle: 'Su importe y a qué lote corresponde' });
        const r = await subir('factura_verificador', file, leemos ? {} : { importe: imp });
        if (!r?.documento) { setLectura(null); return; }
        const doc = r.documento;
        setImporteFactura('');
        if (!(doc.importe > 0)) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'Sin importe',
                errorText: (r.ocr?.leido === false
                    ? `La factura está guardada, pero no se ha podido leer su importe (${r.ocr.error || 'error de lectura'}).`
                    : 'La factura está guardada, pero no se ha podido leer ningún importe en ella.')
                    + ' Escríbelo en el campo "Importe €" y vuelve a subirla: sin él no se puede calcular a cuánto le sale el €/MWh al Sujeto Obligado.',
            });
        } else if (r.ocr?.leido) {
            // Lo leído se enseña con su número de factura para poder cotejarlo de un
            // vistazo, y con los avisos de que la factura no sea de este lote.
            setLectura({
                phase: 'done', ok: !r.ocr.avisos?.length,
                okTitle: 'Importe leído', errorTitle: 'Revisa la factura',
                subtitle: `Factura ${doc.numero_factura || 'del verificador'}${doc.fecha_factura ? ` · ${doc.fecha_factura}` : ''}`,
                items: [
                    `Base imponible ${Number(doc.importe).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}`,
                    ...(r.ocr.total ? [`Total con IVA ${Number(r.ocr.total).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' })}`] : []),
                    'Registrado como coste de verificación del lote',
                ],
                errorText: r.ocr.avisos?.length ? r.ocr.avisos.join(' · ') : null,
            });
        } else setLectura(null);
        // El verificador se la emite AL S.O., así que se la remitimos nosotros.
        const enviar = await showConfirm(
            'Factura del verificador guardada en el lote.\n\n¿Se la enviamos por email al Sujeto Obligado? Es a él a quien se la emite el verificador.',
            'Factura subida', 'success'
        );
        if (enviar) setDocAEnviar(r.documento);
    };

    // ── Fase 4 · el informe de verificación trae el AHORRO VERIFICADO ─────────
    // Es el número sobre el que se factura al S.O. y sobre el que se le paga al
    // cliente. Se lee al subirlo: lo que casa sin duda se GUARDA SOLO (regla 226,
    // 18/11/2026) y solo lo demás pasa por la revisión.
    const subirInforme = async (file) => {
        setLectura({
            phase: 'sending', sendingTitle: 'Analizando el informe…',
            subtitle: 'Leyendo el ahorro y la inversión de cada actuación',
        });
        const r = await subir('informe_verificacion', file);
        if (!r?.documento) { setLectura(null); return; }
        const a = r.ahorros;
        if (a?.leido && a.aplicados_solos?.length) {
            // Desde el 18/11/2026 (regla 226) lo que casa sin duda se guarda SOLO:
            // se enseña lo guardado, los MENORES que lo declarado (se deciden al
            // pagar, fase 7) y, si queda algo, el paso a su revisión.
            const kwhT = (n) => `${Number(n || 0).toLocaleString('es-ES')} kWh`;
            const eurT = (n) => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
            const menores = new Map((a.menores || []).map(m => [m.expediente_id, m]));
            const revisar = a.por_revisar || [];
            if (onChanged) onChanged();
            setLectura({
                phase: 'done', ok: !revisar.length && !menores.size,
                okTitle: 'Ahorros verificados guardados', errorTitle: 'Ahorros guardados: mira los avisos',
                subtitle: `${a.aplicados_solos.length} expediente${a.aplicados_solos.length === 1 ? '' : 's'} con su ahorro verificado`,
                items: [
                    ...a.aplicados_solos.map(x => {
                        const m = menores.get(x.expediente_id);
                        return m
                            ? { texto: `${x.numero_expediente} · ${kwhT(x.ahorro_kwh)} — menor que lo declarado (${kwhT(m.kwh_declarado)}): ${eurT(m.diferencia)} menos de bono. Se decide al pagar.`, tono: 'aviso' }
                            : `${x.numero_expediente} · ${kwhT(x.ahorro_kwh)}`;
                    }),
                    ...((a.ya_estaban || []).length ? [{ texto: `Ya estaban: ${a.ya_estaban.join(', ')}`, tono: 'info' }] : []),
                    ...(revisar.length ? [{ texto: `Por revisar: ${revisar.map(f => f.numero_expediente || f.expediente_leido || `actuación ${f.orden ?? '?'}`).join(', ')}`, tono: 'aviso' }] : []),
                    ...(r.avisado?.length ? [{ texto: 'Avisado a Fran por WhatsApp y email', tono: 'info' }] : []),
                ],
                errorText: a.motivo_revisar || null,
                accion: revisar.length
                    ? { etiqueta: `Revisar ${revisar.length === 1 ? 'el que falta' : `los ${revisar.length} que faltan`}`, onClick: () => {
                        setLectura(null); setModoRevision('informe');
                        setPropuestaAhorros({ ...a, filas: revisar });
                    } }
                    : null,
            });
        } else if (a?.leido) {
            // Nada se ha podido guardar solo: del overlay se pasa DIRECTO a la
            // revisión (un "listo" que hay que cerrar sería un clic de peaje).
            setLectura(null);
            setModoRevision('informe');
            setPropuestaAhorros(a);
        } else {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se ha podido leer',
                subtitle: 'El informe está guardado en el lote',
                errorText: `No se han podido leer los ahorros verificados${r.ahorros?.error ? ` (${r.ahorros.error})` : ''}. `
                    + 'Puedes volver a intentarlo con "Leer los ahorros del informe", o escribirlos a mano en cada expediente.',
            });
        }
    };

    // Releer el informe que YA está subido: los lotes anteriores a esto lo tienen
    // guardado y nunca se leyó, y siempre se puede querer volver a mirarlo.
    const releerInforme = async () => {
        setError('');
        setLeyendoInforme(true);
        setLectura({
            phase: 'sending', sendingTitle: 'Analizando el informe…',
            subtitle: 'Leyendo el ahorro y la inversión de cada actuación',
        });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/ahorros-verificados/leer`);
            setLectura(null);
            setModoRevision('informe');
            setPropuestaAhorros(data);
        } catch (err) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se ha podido leer',
                errorText: err.response?.data?.error || 'No se pudo leer el informe de verificación.',
            });
        } finally {
            setLeyendoInforme(false);
        }
    };

    // ── Fase 4 · el INFORME DE INEXACTITUDES se convierte en incidencias ─────
    // Cada inexactitud pasa a ser una incidencia del expediente de cada actuación
    // que cita, colgada de su documento (backend: services/inexactitudesLote.js).
    // Se subsanan desde el visor de cada documento, y al subsanarlas lo corregido
    // va solo a la carpeta "{n}. REQUERIMIENTO" del lote.
    const resultadoInexactitudes = (r, error = null) => {
        if (!r?.leido) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se ha podido leer',
                subtitle: 'El informe está guardado en el lote',
                errorText: `No se han podido leer las inexactitudes${(error || r?.error) ? ` (${error || r.error})` : ''}. `
                    + 'Puedes volver a intentarlo con "Registrar incidencias" en su fila.',
            });
            return;
        }
        const t = r.totales || {};
        const cambios = (x) => [
            x.nuevas ? `${x.nuevas} nueva${x.nuevas === 1 ? '' : 's'}` : null,
            x.reabiertas ? `${x.reabiertas} reabierta${x.reabiertas === 1 ? '' : 's'}` : null,
            x.cerradas ? `${x.cerradas} cerrada${x.cerradas === 1 ? '' : 's'} por el verificador` : null,
            x.movidas ? `${x.movidas} pasa${x.movidas === 1 ? '' : 'n'} a esta ronda` : null,
        ].filter(Boolean).join(', ') || 'ya estaban registradas';
        setLectura({
            phase: 'done', ok: true,
            okTitle: (t.nuevas || t.reabiertas) ? 'Incidencias registradas' : 'Sin cambios',
            subtitle: `${r.items?.length || 0} inexactitud${r.items?.length === 1 ? '' : 'es'}${r.expediente_cae ? ` · ${r.expediente_cae}` : ''}${r.fecha ? ` · ${r.fecha}` : ''}`,
            items: [
                ...(r.porExpediente || []).map(x => ({
                    texto: `${x.numero_expediente}${x.actuacion ? ` (E${x.actuacion})` : ''} · nº ${x.inexactitudes.join(', ')} → ${cambios(x)}`,
                    tono: 'ok',
                })),
                ...(r.sin_casar || []).map(s => ({ texto: `Inexactitud nº${s.n}: ${s.motivo}`, tono: 'aviso' })),
                { texto: `Se subsanan en el visor de cada documento del expediente; lo corregido va a «${r.carpeta}».`, tono: 'info' },
            ],
        });
    };

    const subirInexactitudes = async (file) => {
        setLectura({ phase: 'sending', sendingTitle: 'Leyendo las inexactitudes…', subtitle: 'Cada una irá como incidencia a su expediente' });
        const r = await subir('informe_inexactitudes', file);
        if (!r?.documento) { setLectura(null); return; }
        resultadoInexactitudes(r.inexactitudes);
    };

    const releerInexactitudes = async (d) => {
        setError('');
        setLeyendoInex(d.key);
        setLectura({ phase: 'sending', sendingTitle: 'Leyendo las inexactitudes…', subtitle: 'Cada una irá como incidencia a su expediente' });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/documentos/${d.key}/inexactitudes`);
            resultadoInexactitudes(data);
            if (onChanged) onChanged();
        } catch (err) {
            resultadoInexactitudes(null, err.response?.data?.error || 'No se pudo leer el informe.');
        } finally { setLeyendoInex(null); }
    };

    // Deja "{n}. REQUERIMIENTO" lista para contestar y dice lo que falta.
    const prepararRequerimiento = async (ronda) => {
        setError('');
        setPreparandoReq(ronda);
        setLectura({ phase: 'sending', sendingTitle: 'Preparando la respuesta…', subtitle: `Copiando lo corregido a «${ronda}. REQUERIMIENTO»` });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/requerimiento/${ronda}/carpeta`);
            const nuevos = (data.copiados || []).filter(c => !c.yaEstaba);
            const pend = data.pendientes || [];
            setLectura({
                phase: 'done', ok: true,
                okTitle: pend.length ? 'Faltan incidencias por subsanar' : 'Respuesta preparada',
                subtitle: `«${data.carpeta?.nombre}» · ${(data.ficheros || []).length} documento${(data.ficheros || []).length === 1 ? '' : 's'}`,
                items: [
                    ...nuevos.map(c => ({ texto: `Copiado: ${c.nombre}`, tono: 'ok' })),
                    ...(nuevos.length ? [] : [{ texto: 'Nada nuevo que copiar: lo corregido ya estaba en la carpeta.', tono: 'info' }]),
                    ...(data.zip ? [{ texto: `${data.zip.nombre} (${data.zip.ficheros} documentos)`, tono: 'ok' }] : []),
                    ...(data.omitidos || []).map(o => ({ texto: `${o.etiqueta}: ${o.motivo}`, tono: 'aviso' })),
                    ...pend.map(p => ({ texto: `Sigue abierta en ${p.numero_expediente}: inexactitud nº${p.n}`, tono: 'aviso' })),
                ],
                accion: data.carpeta?.link
                    ? { etiqueta: 'Abrir la carpeta', onClick: () => window.open(data.carpeta.link, '_blank', 'noopener') }
                    : null,
            });
        } catch (err) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se pudo preparar',
                errorText: err.response?.data?.error || 'Error al preparar la carpeta del requerimiento.',
            });
        } finally { setPreparandoReq(null); }
    };

    // ── Fase 5 · el CERTIFICADO CAE trae el rango de códigos emitidos ─────────
    // Con él se hace la factura de Brokergy al S.O.: se lee al subirlo y la
    // factura los trae ya puestos.
    const subirCertificadoCae = async (file) => {
        setLectura({
            phase: 'sending', sendingTitle: 'Leyendo el certificado CAE…',
            subtitle: 'El rango de códigos emitidos y cuántos son',
        });
        const r = await subir('certificado_cae', file);
        if (!r?.documento) { setLectura(null); return; }
        const c = r.cae?.cae;
        const abrirFactura = (canSeeMargin && acciones.abrirFactura && lote?.sujeto_obligado_id)
            ? { etiqueta: 'Hacer la factura al S.O.', onClick: () => { setLectura(null); acciones.abrirFactura(); } }
            : null;
        if (r.cae?.leido && c) {
            setLectura({
                phase: 'done', ok: !c.avisos?.length,
                okTitle: 'CAE emitidos', errorTitle: 'Revisa los códigos',
                subtitle: [c.titular, c.fecha_resolucion].filter(Boolean).join(' · ') || 'Certificado guardado en el lote',
                items: [
                    `Desde ${c.cae_inicial}`,
                    `Hasta ${c.cae_final}`,
                    ...(c.total ? [`${Number(c.total).toLocaleString('es-ES')} CAE emitidos`] : []),
                    { texto: 'Se usarán en la factura de Brokergy al S.O.', tono: 'info' },
                ],
                errorText: c.avisos?.length ? c.avisos.join(' · ') : null,
                accion: abrirFactura,
            });
        } else {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se han podido leer los códigos',
                subtitle: 'El certificado está guardado en el lote',
                errorText: `No se ha podido leer el rango de códigos${r.cae?.error ? ` (${r.cae.error})` : ''}. `
                    + 'Al abrir la factura se puede volver a intentar, o escribirlos a mano.',
                accion: abrirFactura,
            });
        }
    };

    // ── Fase 4 · el DICTAMEN trae los datos DEFINITIVOS ───────────────────────
    // Su nº y su fecha identifican la verificación de cara al futuro, y su tabla
    // fija la inversión que manda sobre la declarada al principio: en un
    // requerimiento puede haberse corregido.
    const subirDictamen = async (file) => {
        setLectura({
            phase: 'sending', sendingTitle: 'Analizando el dictamen…',
            subtitle: 'Leyendo su número, su fecha y las cifras definitivas',
        });
        const r = await subir('dictamen_favorable', file);
        if (!r?.documento) { setLectura(null); return; }
        if (r.dictamen?.leido) {
            const d = r.dictamen.dictamen || {};
            // Lo normal es que el dictamen repita las cifras del informe, que ya se
            // registraron al subirlo. Entonces no hay nada que revisar: se sella su
            // nº y su fecha (lo hace el backend) y se dice que cuadra. Abrir una
            // pantalla para confirmar lo que ya consta es un paso de más.
            if (r.dictamen.sinCambios) {
                setLectura({
                    phase: 'done', ok: true, okTitle: 'Dictamen registrado',
                    subtitle: [d.numero_dictamen, d.fecha_emision].filter(Boolean).join(' · '),
                    items: [
                        ...(d.total_kwh != null ? [`Ahorro dictaminado ${Number(d.total_kwh).toLocaleString('es-ES')} kWh`] : []),
                        'Sus cifras coinciden con las de los expedientes',
                        'No hay nada que revisar',
                    ],
                });
            } else {
                setLectura(null);
                setModoRevision('dictamen');
                setPropuestaAhorros(r.dictamen);
            }
        } else {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se ha podido leer',
                subtitle: 'El dictamen está guardado en el lote',
                errorText: `No se ha podido leer${r.dictamen?.error ? ` (${r.dictamen.error})` : ''}. `
                    + 'Puedes volver a intentarlo con "Leer el dictamen".',
            });
        }
    };

    const releerDictamen = async () => {
        setError('');
        setLeyendoDictamen(true);
        setLectura({
            phase: 'sending', sendingTitle: 'Analizando el dictamen…',
            subtitle: 'Leyendo su número, su fecha y las cifras definitivas',
        });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/dictamen/leer`);
            // Al releerlo a mano SÍ se enseña siempre: se ha pedido verlo.
            setLectura(null);
            setModoRevision('dictamen');
            setPropuestaAhorros(data);
        } catch (err) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se ha podido leer',
                errorText: err.response?.data?.error || 'No se pudo leer el dictamen.',
            });
        } finally {
            setLeyendoDictamen(false);
        }
    };

    // ── Fase 5 · el papeleo que se sube al MITECO ─────────────────────────────
    // Dos cosas de un solo gesto: el ANEXO de cada expediente —el impreso que va
    // dentro de su ZIP "ActuacionE{n}"— y la SOLICITUD DE EMISIÓN, que es la
    // carátula del envío y va una por lote. Se generan JUNTOS porque salen de los
    // mismos datos y tienen que casar entre sí: la fila E3 de la solicitud es el
    // expediente cuyo anexo se llama AnexoE3. Los dos rellenan el formulario
    // OFICIAL, no una copia.
    // ── El PAQUETE de cada actuación: renombrar a "E{n}-…" y zipear ──────────
    // Dos gestos, y el primero es COMPROBAR. Generar sin mirar deja un paquete
    // incompleto que se presenta igual de bien que uno completo, y el requerimiento
    // llega tres semanas después; por eso se enseña primero qué falta y en qué
    // expediente, y solo entonces se ofrece generar.
    const [paquete, setPaquete] = useState(null);   // informe del último dryRun
    const [modoPaquete, setModoPaquete] = useState('expediente');
    // Qué modos se han GENERADO ya en esta sesión: `{ expediente: 3, gestor: 0 }`.
    // Con esto el botón deja de invitar a generar lo que acaba de generarse y pasa a
    // decir "volver a generar" —preguntando—, en vez de rehacer 120 MB en silencio
    // porque el botón siguiera ahí igual que antes.
    const [generado, setGenerado] = useState({});
    // La cancelación va por REF, no por estado: el bucle es una función que corre
    // fuera del render y leería el valor del render en que arrancó.
    const cancelarRef = useRef(false);
    const [cancelPedida, setCancelPedida] = useState(false);

    const pedirPaquete = async (modo, dryRun = true) => {
        setError('');
        setModoPaquete(modo);
        setLectura({
            phase: 'sending',
            sendingTitle: 'Comprobando el paquete…',
            subtitle: 'Buscando los documentos de cada actuación',
            icon: 'read',
        });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/paquete-actuaciones`, { modo, dryRun });
            setPaquete(data);
            // Comprobar de nuevo es volver a mirar cómo está el expediente, así que a
            // partir de aquí generar ya no es "otra vez": es generar lo comprobado.
            setGenerado(g => ({ ...g, [modo]: 0 }));
            const completas = data.actuaciones.filter(a => a.ok);
            const listas = completas.length;
            // La comprobación ya no es del todo "en seco": si un hueco de ficha
            // técnica se puede resolver desde el catálogo, se resuelve aquí — es
            // idempotente y es lo mismo que haría abrir el certificado. Decirlo
            // importa, porque el subtítulo prometía que no se tocaba nada.
            const enlazadas = data.actuaciones.some(a => (a.avisos_ficha || []).some(t => /copiada|se ha enlazado/.test(t)));
            setLectura({
                phase: 'done',
                ok: completas.length > 0 && !data.bloqueados.length,
                okTitle: data.bloqueados.length ? 'Faltan documentos' : `${completas.length} actuaciones listas`,
                errorTitle: completas.length ? 'Faltan documentos' : 'No se puede armar ningún paquete',
                subtitle: enlazadas
                    ? 'No se ha armado ningún ZIP · solo se han enlazado fichas técnicas que faltaban'
                    : 'Nada se ha escrito todavía en Drive',
                items: [
                    ...completas.map(a => ({
                        texto: `E${a.n} · ${a.numero_expediente} — ${a.n_ficheros} documentos`,
                    })),
                    // Lo de las fichas técnicas se dice de TODAS las actuaciones, no
                    // solo de las completas: cuando bloquea es justo cuando hace falta
                    // saber POR QUÉ, y el motivo siempre es el mismo —el modelo no
                    // está elegido del catálogo, o está sin ficha—.
                    ...agruparPorMensaje(data.actuaciones, a => a.avisos_ficha || [], data.actuaciones.length)
                        .map(g => ({ texto: g.texto, tono: 'aviso' })),
                    // Lo que la app no tiene APUNTADO se dice aunque el paquete salga:
                    // hoy funciona porque alguien dejó una copia en la carpeta, y el
                    // lote que viene detrás no la va a tener.
                    ...agruparPorMensaje(completas, a => a.piezas
                        .filter(x => x.estado === 'manual' || x.estado === 'drive')
                        .map(x => `${x.etiqueta}: sale de un fichero suelto en Drive, no consta en el expediente`), listas)
                        .map(g => ({ texto: g.texto, tono: 'aviso' })),
                    ...agruparPorMensaje(completas, a => a.faltan_leves.map(f => `Sin ${f} — no bloquea`), listas)
                        .map(g => ({ texto: g.texto, tono: 'aviso' })),
                    // Lo que no procede se DICE con el motivo —un documento del índice
                    // que desaparece sin explicación se lee como un olvido— pero en
                    // GRIS y en una sola línea: no es un hallazgo, es lo esperado.
                    ...agruparPorMensaje(completas, a => a.no_proceden || [], listas)
                        .map(g => ({ texto: g.texto, tono: 'info' })),
                ],
                // El paso siguiente obvio va EN el popup. Comprobar y generar son dos
                // gestos a propósito (regla 40), pero eso no obliga a cerrar y volver
                // a buscar el botón en la pantalla de detrás.
                accion: listas > 0 ? {
                    etiqueta: `📦 Generar ${listas} ZIP${modo === 'gestor' ? ' para el gestor' : ' en los expedientes'}`,
                    // Tras generar, el popup se sustituye por el del resultado, así que
                    // aquí no hace falta la variante de "volver a generar".
                    // La lista de actuaciones viaja EN el closure, no se lee del
                    // estado: `setPaquete` acaba de llamarse y el `paquete` de este
                    // render sigue siendo el anterior.
                    onClick: () => generarPaquete(modo, completas),
                } : null,
                errorText: data.bloqueados.length ? data.bloqueados.join('\n') : null,
            });
        } catch (err) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se pudo comprobar el paquete',
                errorText: err.response?.data?.error || 'La comprobación no llegó a terminar.',
            });
        }
    };

    // ── Generar: UNA petición por actuación ──────────────────────────────────
    // Las cinco de un tirón son varios minutos (≈18 ficheros por actuación que se
    // bajan de Drive, se copian con su nombre del índice y se comprimen) y eso NO
    // cabe en los 120 s del proxy: la respuesta se cortaba y la pantalla decía "no
    // se pudo preparar el paquete" mientras el servidor seguía escribiendo los ZIP
    // y los terminaba — daba por fallido un trabajo hecho, que es el peor error que
    // puede cometer una pantalla. De una en una, cada petición dura lo que dura su
    // actuación, se puede decir por dónde va, y si una se cae las demás quedan.
    // Un clic que no hace NADA es el peor final posible: no se distingue de un botón
    // roto y lleva a pulsar otra vez, que aquí significa rehacer 120 MB. Cualquier
    // cosa que reviente dentro sale en el overlay con su mensaje.
    const generarPaquete = (modo, actuaciones) => generarPaqueteInterno(modo, actuaciones).catch(err => {
        console.error('[paquete] generar:', err);
        setLectura({
            phase: 'done', ok: false,
            errorTitle: 'No se pudo arrancar la generación',
            errorText: err?.message || String(err),
        });
    });

    const generarPaqueteInterno = async (modo, actuaciones) => {
        const cola = (actuaciones || []).filter(a => a && a.ok);
        if (!cola.length) return;

        // Volver a generar NO se hace en silencio: son ~120 MB que se rehacen y unos
        // minutos de espera, y el botón se queda igual que antes de haber generado.
        // Si ya se generó en esta sesión, se pregunta.
        //
        // ⚠️ DOS COSAS QUE DEJABAN EL BOTÓN MUDO (medido el 10/09/2026, "le doy a
        // generar y no hace nada"):
        //
        //  1. El texto interpolaba una variable NL que no existe en este módulo:
        //     evaluarlo lanzaba un ReferenceError DENTRO de un `async` cuya promesa
        //     nadie escucha, así que el clic no hacía absolutamente nada — ni
        //     preguntaba, ni generaba, ni daba error. Los saltos de línea van
        //     literales.
        //  2. El popup de confirmación lo pinta `ModalContext` DENTRO de `#root`,
        //     mientras que `SendActionOverlay` se portalea a `document.body` (regla
        //     29.b). Como el portal es hermano posterior de `#root`, tapa la
        //     confirmación por mucho z-index que ésta lleve: se quedaba esperando un
        //     "sí" a una pregunta invisible. Por eso el overlay se RETIRA antes de
        //     preguntar y se REPONE si la respuesta es que no — quien venía de
        //     comprobar no pierde el informe que estaba leyendo.
        if (generado[modo]) {
            const informe = lectura;
            setLectura(null);
            const otraVez = await showConfirm(
                `Este paquete ya se generó hace un momento (${generado[modo]} actuaciones).\n\n`
                + 'Volver a generarlo rehace las carpetas E{n} y sus ZIP con lo que haya AHORA en el expediente.'
                + ' Tarda unos minutos y no aporta nada si no has cambiado ningún documento desde entonces.',
                'Volver a generar el paquete', 'warning',
                { confirmar: '↻ Sí, volver a generarlo', cancelar: 'No, déjalo como está' });
            if (!otraVez) { setLectura(informe); return; }
        }

        setError('');
        setModoPaquete(modo);
        cancelarRef.current = false;
        setCancelPedida(false);
        const hechas = [];
        const fallidas = [];
        let destino = '';
        let cancelado = false;
        const pedirCancelar = () => { cancelarRef.current = true; setCancelPedida(true); };
        for (let i = 0; i < cola.length; i++) {
            // Se comprueba ENTRE actuaciones: lo que ya está pedido al servidor sigue
            // su curso —cortarlo dejaría una carpeta a medio copiar—, así que la
            // cancelación surte efecto al acabar la que esté en marcha. El botón lo
            // dice para no prometer un corte inmediato que no existe.
            if (cancelarRef.current) { cancelado = true; break; }
            const a = cola[i];
            setLectura({
                phase: 'sending',
                sendingTitle: `Renombrando y comprimiendo… ${i + 1} de ${cola.length}`,
                subtitle: `E${a.n} · ${a.numero_expediente}`,
                icon: 'upload',
                cancelar: {
                    etiqueta: 'Parar aquí',
                    aviso: 'Se para al terminar esta actuación. Las ya generadas se quedan.',
                    onClick: pedirCancelar,
                },
            });
            try {
                const { data } = await axios.post(`/api/lotes/${lote.id}/paquete-actuaciones`,
                    { modo, dryRun: false, soloActuacion: a.n });
                destino = data.destino?.nombre || destino;
                const r = (data.actuaciones || [])[0];
                if (r && r.ok) hechas.push(r);
                else fallidas.push(`E${a.n} · ${a.numero_expediente}: ${(data.bloqueados || []).join(' · ') || 'no se pudo armar'}`);
            } catch (err) {
                fallidas.push(`E${a.n} · ${a.numero_expediente}: ${err.response?.data?.error
                    || 'la petición no llegó a terminar — mira su carpeta en Drive antes de repetirla'}`);
            }
        }
        const quedan = cola.slice(hechas.length + fallidas.length);
        // El botón solo pasa a "volver a generar" si la tanda salió ENTERA. Tras un
        // parón o un fallo, lo que hay que hacer es terminar el trabajo, y ahí el
        // botón tiene que seguir invitando a generar sin preguntar nada — rehacer una
        // actuación que ya está es idempotente y cuesta un minuto; quedarse a medias
        // porque el botón pide confirmación es peor.
        if (!cancelado && !fallidas.length && hechas.length) {
            setGenerado(g => ({ ...g, [modo]: hechas.length }));
        }
        setCancelPedida(false);
        setLectura({
            phase: 'done',
            ok: hechas.length > 0,
            okTitle: cancelado
                ? `Parado · ${hechas.length} de ${cola.length} generados`
                : (fallidas.length
                    ? `${hechas.length} de ${cola.length} paquetes generados`
                    : `${hechas.length} paquetes generados`),
            errorTitle: cancelado ? 'Parado antes de generar nada' : 'No se pudo generar ningún paquete',
            subtitle: `${lote?.codigo} · ${destino}`,
            items: [
                ...hechas.map(r => ({
                    texto: `E${r.n} · ${r.numero_expediente} — ${r.n_ficheros} documentos`
                        + (r.zip ? ` → ${r.zip.nombre}` : ''),
                })),
                // Lo que ha fallado va EN la lista y en ámbar, no escondido en el
                // texto de error: aquí lo demás SÍ se ha generado.
                ...fallidas.map(t => ({ texto: t, tono: 'aviso' })),
                // Y lo que se quedó sin hacer al parar, en gris: sin esto, "parado" no
                // dice QUÉ falta y hay que ir a Drive a contarlo.
                ...(quedan.length ? [{
                    texto: `Sin generar: ${quedan.map(a => `E${a.n}`).join(', ')} — vuelve a darle para hacerlas`,
                    tono: 'info',
                }] : []),
            ],
            errorText: hechas.length ? null : fallidas.join('\n'),
        });
        if (onChanged) onChanged();
    };

    // `rep`: el apoderado elegido en el popup ({ nombre, nif }); el servidor lo
    // coteja con la ficha del S.O. antes de imprimirlo en la solicitud.
    const generarAnexos = async (rep = null) => {
        setEligiendoFirmante(false);
        setError('');
        setGenerandoAnexos(true);
        setLectura({
            phase: 'sending', sendingTitle: 'Generando el papeleo del MITECO…',
            subtitle: `La solicitud de emisión${rep?.nombre ? ` a nombre de ${rep.nombre}` : ''} y un anexo por expediente`,
        });
        try {
            const { data } = await axios.post(`/api/lotes/${lote.id}/anexos-actuacion`, rep?.nif ? { rep_nif: rep.nif } : {});
            const n = data.generados?.length || 0;
            const mal = data.incompletos || [];
            const sol = data.solicitud;
            setLectura({
                phase: 'done', ok: n > 0 && !mal.length,
                okTitle: sol ? 'Solicitud y anexos generados' : 'Anexos generados',
                errorTitle: mal.length ? 'Faltan datos' : 'No se generó ninguno',
                // Dónde ha quedado cada cosa: la solicitud en la documentación del
                // lote y cada anexo en la carpeta "E{n}" de SU expediente, junto al
                // resto de adjuntos de esa actuación.
                subtitle: `${lote?.codigo} · la solicitud en la documentación del lote, cada anexo en su carpeta E{n}`,
                items: [
                    ...(sol ? [`Solicitud de emisión · ${sol.n_actuaciones} actuaciones · ${Number(sol.ahorro_total).toLocaleString('es-ES')} kWh`
                        + (sol.representante ? ` · a nombre de ${sol.representante} (${sol.representante_dni})` : '')] : []),
                    ...(data.generados?.map(g => `E${g.n_actuacion} · ${g.numero_expediente} (${g.ficha})`) || []),
                ],
                // Lo que falta se dice por expediente y con nombre: es lo que hay
                // que ir a rellenar, y un "faltan datos" a secas no lleva a ninguna
                // parte. Si la carátula no ha salido, se dice por qué aunque los
                // anexos sí estén: sin ella no se puede presentar nada.
                errorText: [
                    mal.length ? mal.map(m => `${m.numero_expediente}: falta ${m.faltan.join(', ')}`).join(' · ') : null,
                    data.solicitud_error ? `Solicitud de emisión: ${data.solicitud_error}` : null,
                ].filter(Boolean).join('  ·  ') || null,
            });
            if (onChanged) onChanged();
        } catch (err) {
            setLectura({
                phase: 'done', ok: false, errorTitle: 'No se pudieron generar',
                errorText: err.response?.data?.error || 'Error al generar los anexos de actuación.',
            });
        } finally {
            setGenerandoAnexos(false);
        }
    };

    // ── Subir a un slot, sea desde su hueco o para sustituirlo ───────────────
    // Cada documento con lectura propia (solicitud, oferta, informe, dictamen,
    // factura, certificado CAE) entra por SU función, que lee el PDF y propone el
    // paso siguiente; el resto, por la subida genérica.
    const SUBIDA_PROPIA = {
        solicitud_verificacion: subirSolicitud,
        oferta_verificacion: subirOferta,
        informe_verificacion: subirInforme,
        informe_inexactitudes: subirInexactitudes,
        dictamen_favorable: subirDictamen,
        factura_verificador: subirFacturaVerificador,
        certificado_cae: subirCertificadoCae,
    };
    const subirSlot = (slot, file) => (SUBIDA_PROPIA[slot] || ((f) => subir(slot, f)))(file);

    // Sustituir un documento que ya salió (o volvió firmado) empieza de cero: el
    // backend reescribe la entrada sin envío ni firmado. Se pregunta antes.
    async function reemplazar(d, file) {
        if (d.sent_at || d.signed_link) {
            const ok = await showConfirm(
                `"${d.label || d.file_name}" ya se ${d.signed_link ? 'envió y volvió firmado' : 'envió'}.\n\n`
                + 'Al sustituirlo por otro PDF empieza de cero: se pierde el registro del envío'
                + (d.signed_link ? ' y el firmado' : '') + '.',
                'Sustituir documento', 'warning');
            if (!ok) return;
        }
        subirSlot(d.tipo, file);
    }

    // Texto del botón mientras se sube: los que se LEEN tardan más y lo dicen.
    const TEXTO_SUBIENDO = {
        informe_verificacion: 'Leyendo…', dictamen_favorable: 'Leyendo…',
        factura_verificador: 'Leyendo…', certificado_cae: 'Leyendo…',
    };

    // Un documento ESPERADO: su fila si está, su hueco si falta. Se llama como
    // función y no como <Componente/>: definido aquí dentro, React lo tomaría por
    // un componente nuevo en cada render y desmontaría lo que lleva dentro (el
    // campo del importe perdía el foco a cada tecla).
    const docEsperado = ({ slot, doc, hint = null, requerido = false, opcional = false, siguiente = false,
        extra = null, accionesDoc = null, enHueco = null, label = null }) => (
        doc
            ? <Fila key={doc.key} doc={doc} {...propsFila(doc)} acciones={accionesDoc}>{extra}</Fila>
            : (
                <Hueco key={`hueco_${slot}`} label={label || SLOTS[slot]?.label || slot} hint={hint}
                    requerido={requerido} opcional={opcional} siguiente={siguiente}
                    ocupado={subiendo === slot} textoOcupado={TEXTO_SUBIENDO[slot] || 'Subiendo…'}
                    arrastrando={arrastrando} onFile={(f) => subirSlot(slot, f)}>
                    {enHueco}
                </Hueco>
            )
    );

    // ── Una fase ──────────────────────────────────────────────────────────────
    // Dos zonas, y no se mezclan:
    //   · QUÉ HACER — lo que se pulsa para avanzar el trámite (generar, comprobar,
    //     mandar a firmar). Botones llenos.
    //   · DOCUMENTOS — los papeles que la fase espera, estén o no. Lo que se hace
    //     CON un documento (verlo, sustituirlo, subir su firmado, darle el OK,
    //     marcarlo pagado, releerlo) va en SU fila.
    //
    // ACORDEÓN: solo una fase abierta (de entrada, la actual); abrir otra pliega la
    // anterior y la trae a la vista. Plegada sigue diciendo lo suyo (cuántos
    // documentos, si falta alguno, si hay algo por revisar o pendiente). El plegado
    // es solo VISUAL: los lotes viejos traen firmados de fuera y hay que llegar a
    // ellos, y la fase entera acepta la suelta también plegada.
    //
    // Se llama como función (no <Fase/>) por lo mismo que `docEsperado`.
    const faseBloque = ({ f, pendiente = false, soltar = null, pista = null, tareas = null,
        docs = null, nota = null, faltan = 0 }) => {
        const esActual = p.faseActual === f.n;
        const bloqueada = !!f.bloqueo && !f.hecha;
        const porRevisar = (f.docs || []).filter(d => d?.signed_link && !d?.validado_at).length;
        // Lo pendiente (fase 4: el ahorro verificado o la factura del verificador) y
        // un firmado "por revisar" NO la abren: se anuncian en la línea plegada.
        const abierta = (faseAbierta === undefined ? faseAuto : faseAbierta) === f.n;
        // La fase ENTERA recibe los firmados (también plegada). Las filas-hueco
        // capturan su propia suelta antes que ella.
        const dnd = soltar ? {
            onDragOver: (e) => { e.preventDefault(); e.currentTarget.classList.add(...RESALTE); },
            onDragLeave: (e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.classList.remove(...RESALTE);
            },
            onDrop: (e) => {
                e.preventDefault();
                e.currentTarget.classList.remove(...RESALTE);
                const fs = pdfsDe(e.dataTransfer?.files);
                if (fs.length) soltar(fs);
            },
        } : {};
        const tareasVisibles = (tareas || []).filter(Boolean);
        const docsVisibles = (docs || []).filter(Boolean);
        return (
            <section key={`fase_${f.n}`} {...dnd} ref={el => { refsFase.current[f.n] = el; }}
                className={`lt-fase ${soltar && arrastrando ? 'lt-fase-suelta' : f.hecha ? 'lt-fase-hecha' : esActual ? 'lt-fase-actual' : ''} ${bloqueada ? 'lt-fase-bloq' : ''}`}>
                <button type="button" className="lt-fase-cab"
                    onClick={() => {
                        if (!abierta) faseALaVista.current = f.n;
                        setFaseAbierta(abierta ? null : f.n);
                    }}
                    aria-expanded={abierta}>
                    <span className="lt-bola">{f.hecha ? <Ico n="check" size={15} sw={2.6} /> : f.n}</span>
                    <span className="lt-fase-tit">{f.titulo}</span>
                    <span className="lt-fase-chips">
                        {porRevisar > 0 && <span className="fx-chip fx-chip-pizarra">{porRevisar} por revisar</span>}
                        {!abierta && faltan > 0 && !bloqueada && <span className="fx-chip fx-chip-ambar">Falta{faltan > 1 ? 'n' : ''} {faltan}</span>}
                        {!abierta && pendiente && !(faltan > 0) && <span className="fx-chip fx-chip-ambar">Pendiente</span>}
                        {soltar && arrastrando && <span className="fx-chip fx-chip-tinta">Suelta aquí</span>}
                        {esActual && !(soltar && arrastrando) && <span className="fx-chip fx-chip-tinta">Ahora</span>}
                        {f.hecha && !esActual && <span className="fx-chip fx-chip-ok">Hecho</span>}
                        {bloqueada && <span className="fx-chip fx-chip-gris" title="Aún no le toca"><Ico d={ICO_CANDADO} />Aún no</span>}
                        {!abierta && (f.docs || []).length > 0 && !bloqueada && !f.hecha && (
                            <span className="fx-chip fx-chip-borde">{f.docs.length} doc.</span>
                        )}
                    </span>
                    <Ico n="abajo" size={18} className="lt-flecha" />
                </button>
                {!abierta ? null : (
                <div className="lt-fase-cuerpo">
                    {/* El aviso de "aún no toca" NO impide actuar: los lotes de antes
                        de la app traen documentos de fuera y hay que poder
                        registrarlos igual. Se avisa, no se bloquea. */}
                    {bloqueada && (
                        <p className="lt-bloqueo">
                            <Ico d={ICO_CANDADO} size={16} />
                            <span>{f.bloqueo} Puedes registrar documentos igualmente.</span>
                        </p>
                    )}
                    {tareasVisibles.length > 0 && (
                        <div>
                            <p className="lt-sec">Qué hacer</p>
                            <div className="lt-tareas">{tareasVisibles}</div>
                        </div>
                    )}
                    {docsVisibles.length > 0 && (
                        <div>
                            <p className="lt-sec">Documentos</p>
                            <div className="lt-docs">{docsVisibles}</div>
                        </div>
                    )}
                    {nota}
                    {soltar && pista && (
                        <PistaSuelta arrastrando={arrastrando} texto={pista} onFiles={soltar} />
                    )}
                </div>
                )}
            </section>
        );
    };

    const [f1, f2, f3, f4, f5, f6, f7] = p.fases;
    // La fase que se abre de entrada: la actual; con todo hecho, la 4 si le queda
    // el ahorro verificado o la factura del verificador.
    const pendiente4 = canSeeMargin && (!verif.completo || !p.facturaVerificador);
    const faseAuto = p.faseActual ?? (pendiente4 ? 4 : null);
    const nExps = (lote?.expedientes || []).length;
    const api = lote?.verificacion_api || null;
    // El primer documento que falta de la fase EN CURSO se marca en ámbar: es lo
    // que hay que traer ahora. Esperados: [slot, doc, requerido].
    const siguienteDe = (f, lista) => (p.faseActual === f.n ? lista.find(([, doc, req]) => req && !doc)?.[0] : null);
    const faltanDe = (lista) => lista.filter(([, doc, req]) => req && !doc).length;
    const esp4 = [
        ['informe_verificacion', p.informeVerificacion, true],
        ['dictamen_favorable', p.dictamen, true],
        ...(canSeeMargin ? [['factura_verificador', p.facturaVerificador, true]] : []),
    ];
    const esp5 = [
        ['justificante_miteco', p.justificanteMiteco, true],
        ['certificado_cae', p.certificadoCae, true],
    ];
    // Con inexactitudes abiertas y sin informe, lo que toca es CONTESTARLAS (como dice
    // «Lo siguiente» del Resumen): el naranja va a «Preparar N. REQUERIMIENTO» de la
    // última ronda, no a subir un informe que aún no existe.
    const contestar = p.inexactitudes.length > 0 && !p.informeVerificacion;
    const rondaUltima = contestar ? Math.max(...p.inexactitudes.map(d => Number(String(d.key).split('_').pop()) || 1)) : null;
    const sig4 = contestar ? null : siguienteDe(f4, esp4);
    const sig5 = siguienteDe(f5, esp5);

    // "Comprobar → Generar ZIP" del paquete de actuaciones: sale en la fase 3 (para
    // beCAE) y en la 5 (para el MITECO). Es el mismo gesto. `modo` null = el último
    // que se comprobó.
    const generarZip = (modo, sufijo) => {
        if (!(paquete && paquete.dryRun && (modo == null || paquete.modo === modo)
            && paquete.actuaciones.some(a => a.ok))) return null;
        const m = modo || modoPaquete;
        const listas = paquete.actuaciones.filter(a => a.ok);
        return (
            <BotonAccion key={`zip_${m}`} tono={generado[m] ? 'sec' : 'pri'}
                onClick={() => generarPaquete(m, listas)}>
                {generado[m] ? `Volver a generar los ${generado[m]} ZIP` : `Generar ${listas.length} ZIP${sufijo}`}
            </BotonAccion>
        );
    };

    return (
        <div>
            {/* La carpeta local y la de Drive van en la cabecera de la ficha. */}
            <div className="lt-fases-cab">
                <p><b>{p.fases.filter(x => x.hecha).length} de {p.fases.length}</b> pasos hechos · se abre el que toca; pulsa otro para verlo.</p>
            </div>

            {/* beCAE en vivo (API de Marwen v1.6.0): en qué está el lote en el
                verificador y el paso que toca, sin entrar en su web. Solo con
                Marwen: con otro verificador no hay API a la que preguntar. */}
            {(api || /marwen/i.test(`${lote?.verificador?.razon_social || ''} ${lote?.verificador?.acronimo || ''}`)) && (
                <div style={{ marginBottom: 12 }}>
                    <BecaeEnVivo lote={lote} p={p} onChanged={onChanged} onTraerOferta={subirOferta} onSolicitudTraida={proponerEnvioSo} />
                </div>
            )}

            {/* 1 · Solicitud al verificador.
                Lo que se archiva aquí es el BORRADOR: la firma el S.O. en el paso 2,
                junto al Anexo I. La FIRMADA vuelve con las demás y se suelta igual
                (misma comprobación de firma, mismo `_fdo`): el destino lo decide el
                nombre del PDF, no el sitio donde se soltó. */}
            {faseBloque({
                f: f1,
                // Mientras no esté la del verificador, lo que se suelta aquí ES esa
                // solicitud; ya subida, lo que vuelve es la firmada por el S.O.
                soltar: !p.solicitudOk
                    ? (fs) => subirSolicitud(fs[0])
                    : (!p.solicitud.signed_link ? setFirmadosSueltos : null),
                pista: !p.solicitudOk
                    ? 'Arrastra aquí la solicitud descargada de la web del verificador'
                    : 'Arrastra aquí la solicitud que devuelva firmada el S.O.',
                faltan: p.solicitudOk ? 0 : 1,
                tareas: [
                    <BotonAccion key="sol" onClick={acciones.abrirSolicitud} disabled={!nExps} tono={!p.solicitud && !api ? 'pri' : 'sec'}
                        title={!nExps ? 'El lote no tiene expedientes' : 'Genera el formulario de solicitud'}>
                        {p.solicitud || api ? 'Volver a generar la solicitud' : 'Generar la solicitud'}
                    </BotonAccion>,
                ],
                docs: [
                    docEsperado({
                        slot: 'solicitud_verificacion', doc: p.solicitud, requerido: true,
                        siguiente: p.faseActual === 1,
                        label: 'Solicitud de Verificación (descargada del verificador)',
                        hint: 'Enviada por API, se trae sola de beCAE (o con «Traer la solicitud de beCAE», arriba). Si no, descárgala de su web y súbela aquí. La firma el S.O. en el paso 2. La que genera la app no vale.',
                        // La que compuso la app se queda como referencia, pero NO
                        // sirve para mandar a firmar: se dice en su fila y se pide la
                        // buena en el mismo sitio.
                        accionesDoc: p.solicitud && !p.solicitudOk ? (
                            <>
                                <span className="lt-msg lt-msg-ambar">
                                    Esta es la que generó la app y no vale para el S.O.
                                </span>
                                <BotonSubir disabled={subiendo === 'solicitud_verificacion'} onFile={subirSolicitud} destacado>
                                    {subiendo === 'solicitud_verificacion' ? 'Subiendo…' : 'Subir la descargada del verificador'}
                                </BotonSubir>
                            </>
                        ) : null,
                        // Lo enviado por API: el nº de solicitud que devuelve Marwen es
                        // la referencia con la que se habla del lote (y con la que
                        // vuelve firmada: "Solicitud-0035-S06_fdo.pdf").
                        extra: api ? (
                            <div className="lt-dato lt-dato-ok">
                                <b>Enviada por API</b>
                                {api.num_solicitud && <span className="fx-mono">nº {api.num_solicitud}</span>}
                                <span>
                                    {[fmtFecha(api.enviado_at), api.n_actuaciones ? `${api.n_actuaciones} actuaciones` : null,
                                      api.enviado_por].filter(Boolean).join(' · ')}
                                </span>
                            </div>
                        ) : null,
                    }),
                ],
            })}

            {/* 2 · Firma del Sujeto Obligado: el Anexo I y las fichas los GENERA la
                app (no se suben), así que su hueco solo dice con qué se generan. */}
            {faseBloque({
                f: f2,
                soltar: p.soEnviado && !p.soFirmado ? setFirmadosSueltos : null,
                pista: 'Arrastra aquí los PDF firmados que devuelva el S.O., todos a la vez',
                tareas: [
                    // Sin la solicitud DESCARGADA DEL VERIFICADOR no se manda nada al
                    // S.O.: es uno de los papeles que firma en esta ronda.
                    <BotonAccion key="anexo" onClick={acciones.abrirAnexo} disabled={!nExps || !p.solicitudOk} tono={!p.soEnviado && p.solicitudOk ? 'pri' : 'sec'}
                        title={!p.solicitudOk ? 'Sube antes, en el paso 1, la Solicitud de Verificación descargada de la web del verificador' : ''}>
                        {p.soEnviado ? 'Reenviar el Anexo I y las fichas al S.O.' : 'Preparar y enviar el Anexo I y las fichas al S.O.'}
                    </BotonAccion>,
                    p.soEnviado ? (
                        <BotonAccion key="req" onClick={acciones.abrirRequerimiento} tono="amber">
                            Requerimiento · volver a pedir la firma
                        </BotonAccion>
                    ) : null,
                ],
                docs: (p.anexo || p.fichas.length)
                    ? [p.anexo, ...p.fichas].filter(Boolean).map(d => <Fila key={d.key} doc={d} {...propsFila(d)} />)
                    : [<Hueco key="hueco_anexo" label="Anexo I (Cesión S.O.) y fichas RES"
                        hint="Se generan con «Preparar y enviar Anexo I y fichas». Cuando vuelvan firmados, suéltalos en este bloque." />],
                nota: p.soEnviado && !p.soFirmado
                    ? <p className="lt-nota">Enviado. Esperando la firma del Sujeto Obligado.</p> : null,
            })}

            {/* 3 · Oferta de verificación.
                La suelta de la fase tiene DOS significados según el estado: sin
                oferta, lo que llega es la del verificador; mandada a firmar, lo que
                vuelve es la FIRMADA por el S.O. (entra por el camino de los
                firmados y se le leen las firmas). Subida y sin enviar no se acepta
                suelta: sería un reemplazo silencioso de la que se va a mandar.

                El ZIP para beCAE se arma aquí: es lo que se sube al verificador y de
                lo que sale la oferta. Es el MISMO paquete que luego va al MITECO. */}
            {faseBloque({
                f: f3,
                soltar: !p.oferta
                    ? (fs) => subirOferta(fs[0])
                    : (p.ofertaEnviada && !p.ofertaFirmada ? setFirmadosSueltos : null),
                pista: p.oferta ? 'Arrastra aquí la oferta que devuelva firmada el S.O.' : null,
                faltan: p.oferta ? 0 : 1,
                tareas: canSeeMargin ? [
                    <BotonAccion key="pq" onClick={() => pedirPaquete('expediente', true)}>
                        Comprobar el paquete E1-E5 para beCAE
                    </BotonAccion>,
                    generarZip('expediente', ' en los expedientes'),
                ] : null,
                docs: [
                    docEsperado({
                        slot: 'oferta_verificacion', doc: p.oferta, requerido: true,
                        siguiente: p.faseActual === 3,
                        hint: 'La manda el verificador. Después se envía al S.O. para que la firme.',
                        accionesDoc: p.oferta && !p.ofertaFirmada ? (
                            <BotonFila onClick={() => setDocAEnviar(p.oferta)} pri={!p.ofertaEnviada}>
                                {p.ofertaEnviada ? 'Reenviar para firma' : 'Enviar al S.O. para que la firme'}
                            </BotonFila>
                        ) : null,
                    }),
                ],
            })}

            {/* 4 · Verificación. Sigue "pendiente" mientras falte el ahorro
                verificado de algún expediente o la factura del verificador: el
                papeleo puede estar completo y quedar lo que desbloquea el pago.
                Lo que se LEE de cada documento (ahorros, nº de dictamen) va en su
                fila, con su botón de volver a leerlo. */}
            {faseBloque({
                f: f4,
                pendiente: pendiente4,
                faltan: faltanDe(esp4),
                docs: [
                    // Lo primero que manda el verificador con la oferta aceptada.
                    docEsperado({
                        slot: 'plan_verificacion', doc: p.planVerificacion,
                        hint: 'Lo manda el verificador al aceptar la oferta.',
                    }),
                    // Cada informe, con lo que se ha registrado de él y el botón que
                    // arma la carpeta de la respuesta ("{n}. REQUERIMIENTO").
                    ...p.inexactitudes.map(d => {
                        const ronda = Number(String(d.key).split('_').pop()) || 1;
                        const leido = d.inexactitudes;
                        return (
                            <Fila key={d.key} doc={d} {...propsFila(d)}>
                                <div className={`lt-dato ${leido ? '' : 'lt-dato-ambar'}`}>
                                    <b>
                                            {leido
                                                ? `${leido.items?.length || 0} inexactitud${leido.items?.length === 1 ? '' : 'es'} → incidencias en sus expedientes`
                                                : 'Sin registrar como incidencias'}
                                    </b>
                                    <span className="lt-empuja">
                                        <BotonFila onClick={() => releerInexactitudes(d)} disabled={!!leyendoInex}
                                            title="Leer el informe y registrar cada inexactitud como incidencia de su expediente (no duplica)">
                                            {leyendoInex === d.key ? 'Leyendo…' : (leido ? 'Volver a leer' : 'Registrar las incidencias')}
                                        </BotonFila>
                                        <BotonFila onClick={() => prepararRequerimiento(ronda)} disabled={!!preparandoReq} pri={ronda === rondaUltima}
                                            title={`Copiar lo ya corregido a «${ronda}. REQUERIMIENTO», hacer el ZIP y decir qué falta`}>
                                            {preparandoReq === ronda ? 'Preparando…' : `Preparar ${ronda}. REQUERIMIENTO`}
                                        </BotonFila>
                                    </span>
                                    {((leido?.items || []).length > 0 || (leido?.sin_casar || []).length > 0) && (
                                        <ul className="lt-dato-lista" style={{ flexBasis: '100%' }}>
                                            {(leido?.items || []).map(it => (
                                                <li key={it.n}>
                                                    <b>nº{it.n}</b>
                                                    {it.actuaciones ? <> · act. {it.actuaciones}</> : null}
                                                    {' · '}{it.hecho}
                                                </li>
                                            ))}
                                            {(leido?.sin_casar || []).map(s => (
                                                <li key={`sc_${s.n}`} className="lt-ambar-txt">nº{s.n}: {s.motivo}</li>
                                            ))}
                                        </ul>
                                    )}
                                </div>
                            </Fila>
                        );
                    }),
                    <Hueco key="hueco_inex" compacto={p.inexactitudes.length > 0} opcional
                        label={p.inexactitudes.length ? 'Otro informe de inexactitudes' : 'Informe de inexactitudes'}
                        hint="Solo si el verificador detecta inexactitudes. Puede haber varios. Cada una se registra como incidencia de su expediente."
                        textoBoton={p.inexactitudes.length ? 'Añadir' : 'Subir PDF'}
                        ocupado={subiendo === 'informe_inexactitudes'} arrastrando={arrastrando}
                        onFile={subirInexactitudes} />,
                    docEsperado({
                        slot: 'informe_verificacion', doc: p.informeVerificacion, requerido: true,
                        siguiente: sig4 === 'informe_verificacion',
                        hint: canSeeMargin
                            ? 'Al subirlo se leen el ahorro y la inversión verificados de cada expediente.'
                            : null,
                        // El ahorro VERIFICADO: con él se factura al S.O. y se paga al
                        // cliente, y sin él el lote no puede pasar a pagar.
                        extra: canSeeMargin ? (
                            <div className={`lt-dato ${verif.completo ? 'lt-dato-ok' : 'lt-dato-ambar'}`}>
                                <b>
                                    {verif.completo
                                        ? `Ahorro verificado en los ${verif.total} expedientes ✓`
                                        : `Ahorro verificado en ${verif.n} de ${verif.total} expedientes`}
                                </b>
                                {!verif.completo && <span>Sin él no se puede pagar al cliente.</span>}
                                <span className="lt-empuja">
                                    <BotonFila onClick={releerInforme} disabled={leyendoInforme} pri={!verif.completo}>
                                        {leyendoInforme ? 'Leyendo…' : (verif.completo ? 'Volver a leer' : 'Leer los ahorros')}
                                    </BotonFila>
                                </span>
                            </div>
                        ) : null,
                        // Sin informe, se avisa igual: enterarse al cambiar el estado
                        // es enterarse tarde.
                        enHueco: canSeeMargin && !verif.completo ? (
                            <span className="lt-ayuda lt-ambar-txt">
                                Ahorro verificado en {verif.n} de {verif.total} expedientes · sin él no se puede pagar al cliente
                            </span>
                        ) : null,
                    }),
                    docEsperado({
                        slot: 'dictamen_favorable', doc: p.dictamen, requerido: true,
                        siguiente: sig4 === 'dictamen_favorable',
                        hint: 'Al subirlo se leen su nº, su fecha y la inversión definitiva.',
                        extra: canSeeMargin && p.dictamen ? (
                            <div className="lt-dato">
                                <b>
                                    {p.dictamen.dictamen?.numero_dictamen
                                        ? `Nº ${p.dictamen.dictamen.numero_dictamen}${p.dictamen.dictamen.fecha_emision ? ` · ${p.dictamen.dictamen.fecha_emision}` : ''}`
                                        : 'Sin leer'}
                                </b>
                                <span>Nº, fecha e inversión definitiva de cada expediente.</span>
                                <span className="lt-empuja">
                                    <BotonFila onClick={releerDictamen} disabled={leyendoDictamen}>
                                        {leyendoDictamen ? 'Leyendo…'
                                            : (p.dictamen.dictamen?.numero_dictamen ? 'Volver a leer' : 'Leer el dictamen')}
                                    </BotonFila>
                                </span>
                            </div>
                        ) : null,
                    }),
                    // La que el VERIFICADOR emite al S.O. (no la nuestra). Su importe
                    // es precio de venta → solo ADMIN. Se lee del PDF; el campo queda
                    // para forzarlo cuando el papel no se deje leer.
                    canSeeMargin ? docEsperado({
                        slot: 'factura_verificador', doc: p.facturaVerificador, requerido: true,
                        siguiente: sig4 === 'factura_verificador',
                        hint: 'La que el verificador emite al S.O. (no la nuestra). Su importe se lee del PDF.',
                        accionesDoc: p.facturaVerificador && !p.facturaVerificador.sent_at ? (
                            <BotonFila onClick={() => setDocAEnviar(p.facturaVerificador)} pri>Remitir al S.O.</BotonFila>
                        ) : null,
                        enHueco: (
                            <>
                                <input value={importeFactura} onChange={e => setImporteFactura(e.target.value)}
                                    placeholder="Importe € (opcional)" inputMode="decimal"
                                    title="Solo si quieres forzar el importe. Si lo dejas vacío se lee de la factura."
                                    className="fx-input fx-num lt-input-peq" />
                                <span className="lt-ayuda">Solo para forzarlo; si lo dejas vacío se lee de la factura.</span>
                            </>
                        ),
                    }) : null,
                ],
                nota: p.verificado
                    ? <p className="lt-nota lt-ok-txt">Verificación favorable · informe y dictamen recibidos.</p> : null,
            })}

            {/* 5 · Presentación a MITECO y resolución de la Gestora de Ahorros.
                Qué hacer: el papeleo que se GENERA (solicitud de emisión + anexos,
                que salen juntos para que no se contradigan) y el paquete de cada
                actuación, que se COMPRUEBA antes de generar. Documentos: lo que
                vuelve del MITECO. */}
            {faseBloque({
                f: f5,
                faltan: faltanDe(esp5),
                tareas: canSeeMargin ? [
                    <BotonAccion key="anx" onClick={() => setEligiendoFirmante(true)} disabled={generandoAnexos} tono={!p.justificanteMiteco && p.verificado ? 'pri' : 'sec'}>
                        {generandoAnexos ? 'Generando…' : 'Generar la solicitud y los anexos'}
                    </BotonAccion>,
                    <BotonAccion key="pq5" onClick={() => pedirPaquete('expediente', true)}>
                        Comprobar el paquete E1-E5
                    </BotonAccion>,
                    p.dictamen ? (
                        <BotonAccion key="gestor" onClick={() => pedirPaquete('gestor', true)}
                            title="Añade el dictamen favorable y los escritos del lote">
                            Comprobar el envío al gestor
                        </BotonAccion>
                    ) : null,
                    generarZip(null, modoPaquete === 'gestor' ? ' para el gestor' : ' en los expedientes'),
                ] : null,
                docs: [
                    docEsperado({
                        slot: 'justificante_miteco', doc: p.justificanteMiteco, requerido: true,
                        siguiente: sig5 === 'justificante_miteco',
                        hint: 'El resguardo de la subida a MITECO.',
                    }),
                    ...p.requerimientosGa.map(d => <Fila key={d.key} doc={d} {...propsFila(d)} />),
                    <Hueco key="hueco_ga" compacto={p.requerimientosGa.length > 0} opcional
                        label={p.requerimientosGa.length ? '+ Otro requerimiento de la G.A.' : 'Requerimiento de la G.A.'}
                        hint="Solo si la Gestora de Ahorros pide algo. Puede haber varios."
                        textoBoton={p.requerimientosGa.length ? 'Añadir' : 'Subir PDF'}
                        ocupado={subiendo === 'requerimiento_ga'} arrastrando={arrastrando}
                        onFile={(f) => subir('requerimiento_ga', f)} />,
                    docEsperado({
                        slot: 'certificado_cae', doc: p.certificadoCae, requerido: true,
                        siguiente: sig5 === 'certificado_cae',
                        hint: 'La resolución de emisión. Al subirlo se leen los códigos CAE para la factura.',
                        extra: p.certificadoCae?.cae?.cae_inicial ? (
                            <p className="lt-dato lt-dato-ok">
                                <b className="fx-mono">{p.certificadoCae.cae.cae_inicial} → {p.certificadoCae.cae.cae_final}</b>
                                {p.certificadoCae.cae.total ? ` · ${Number(p.certificadoCae.cae.total).toLocaleString('es-ES')} CAE` : ''}
                            </p>
                        ) : null,
                    }),
                ],
                nota: p.certificadoCae
                    ? <p className="lt-nota lt-ok-txt">CAE emitido · pendiente del pago del S.O. a Brokergy.</p>
                    : (p.justificanteMiteco
                        ? <p className="lt-nota">Presentado al MITECO · esperando la resolución.</p> : null),
            })}

            {/* 6 · La factura de Brokergy al S.O. por la venta de CAEs. NO es la del
                verificador (fase 4). Es margen: solo ADMIN. Se GENERA, no se sube. */}
            {canSeeMargin && faseBloque({
                f: f6,
                tareas: [
                    <BotonAccion key="fac" onClick={acciones.abrirFactura} disabled={!lote?.sujeto_obligado_id} tono={!p.facturaSo?.numero && p.caeEmitido ? 'pri' : 'sec'}
                        title={!lote?.sujeto_obligado_id ? 'Asigna primero el Sujeto Obligado' : ''}>
                        {p.facturaSo?.numero ? `Abrir la factura ${p.facturaSo.numero}` : 'Generar la factura de Brokergy al S.O.'}
                    </BotonAccion>,
                ],
                docs: [
                    p.facturaSo?.drive_link ? (
                        <Fila key="factura_so" doc={{
                            // El cobro se marca en el Resumen; aquí solo se dice.
                            label: `Factura de Brokergy al S.O. ${p.facturaSo.numero || ''}`.trim()
                                + (p.facturaSo.estado === 'PAGADA' ? ` · ✓ cobrada${p.facturaSo.fecha_cobro ? ` el ${p.facturaSo.fecha_cobro}` : ''}`
                                    : p.facturaSo.vencimiento ? ` · vence el ${p.facturaSo.vencimiento}` : ''),
                            draft_link: p.facturaSo.drive_link,
                            uploaded_at: p.facturaSo.fecha,
                        }} />
                    ) : (
                        <Hueco key="hueco_factura_so" label="Factura de Brokergy al S.O." requerido
                            hint="Se genera con el botón de arriba, con los códigos del certificado CAE." />
                    ),
                ],
            })}

            {/* 7 · Pago a los clientes. El S.O. ya nos ha pagado: antes de cada
                transferencia se le pide al cliente que confirme su cuenta (y cómo
                quiere liquidar la gestión). Lo ve todo el equipo; los importes y
                el IBAN entero, solo el ADMIN. */}
            {faseBloque({
                f: f7,
                // Antes de emitirse el CAE no hay nada que mirar aquí (y cada lectura
                // carga los expedientes enteros): basta el aviso de "aún no toca".
                nota: p.caeEmitido ? (
                    // Panel aún pintado con Tailwind oscuro: la «piel» lo pasa a crema.
                    <div className="lt-piel" key={`cobro_${lote?.id}`}>
                        <CobroClientesPanel lote={lote} activo={p.pagoCliente}
                            canSeeMargin={canSeeMargin} onChanged={onChanged} />
                    </div>
                ) : null,
            })}

            {error && <p className="lt-msg lt-msg-ambar" style={{ marginTop: 12 }} role="alert">{error}</p>}

            {docAEnviar && (
                <EnviarDocLoteModal
                    lote={lote}
                    doc={docAEnviar}
                    onClose={() => setDocAEnviar(null)}
                    onSent={() => { if (onChanged) onChanged(); }}
                />
            )}

            {eligiendoFirmante && (
                <SolicitudEmisionModal lote={lote} onClose={() => setEligiendoFirmante(false)} onGenerar={generarAnexos} />
            )}

            {/* Overlay ESTÁNDAR de la app mientras se lee un PDF: leer un informe
                tarda entre 6 y 14 s y sin señal el usuario vuelve a pulsar. Se usa
                el mismo de los envíos (icono 'read': la lupa recorre la hoja). */}
            {/* Casi todo lo que abre este overlay es una LECTURA de un PDF; el
                paquete de actuaciones sí ESCRIBE ficheros y lo dice con su icono. */}
            <SendActionOverlay
                icon={lectura?.icon || 'read'}
                phase={lectura?.phase || null}
                ok={!!lectura?.ok}
                subtitle={lectura?.subtitle}
                items={lectura?.items || []}
                errorText={lectura?.errorText}
                sendingTitle={lectura?.sendingTitle || 'Analizando el documento…'}
                okTitle={lectura?.okTitle}
                errorTitle={lectura?.errorTitle}
                accion={lectura?.accion || null}
                cancelar={lectura?.cancelar ? { ...lectura.cancelar, pedida: cancelPedida } : null}
                onClose={() => setLectura(null)}
            />

            {firmadosSueltos && (
                <FirmadosSoModal
                    lote={lote}
                    ficheros={firmadosSueltos}
                    asignacionInicial={asignacionInicial}
                    onChanged={() => { if (onChanged) onChanged(); }}
                    onClose={() => { setFirmadosSueltos(null); setAsignacionInicial(null); }}
                />
            )}

            {propuestaAhorros && (
                <AhorrosVerificadosModal
                    lote={lote}
                    propuesta={propuestaAhorros}
                    modo={modoRevision}
                    onClose={() => setPropuestaAhorros(null)}
                    onAplicado={() => { if (onChanged) onChanged(); }}
                />
            )}
        </div>
    );
}

export default LoteProcesoFases;
