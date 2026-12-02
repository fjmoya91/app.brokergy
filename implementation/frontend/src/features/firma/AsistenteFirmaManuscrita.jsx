import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import axios from 'axios';
import SignaturePad from './SignaturePad';
import FirmarConMovil from './FirmarConMovil';
import LectorDocumento from './LectorDocumento';
import { firmarYEscanear, comprimirImagen, cargarPdf, resolverCaja } from './escaneado';
import { cajaConvenioCedente, anexoISignBoxCedente, cajaFirmaFmPt } from '../expedientes/logic/signBoxes';

/**
 * Firmar los anexos A MANO, con el dedo, desde el propio móvil.
 *
 * Sustituye al recorrido de "descárgalo, imprímelo, fírmalo, escanéalo y
 * súbelo", que sigue estando (hay quien lo tiene ya firmado en papel) pero que
 * pide una impresora y un escáner para devolver dos folios.
 *
 * El recorrido es el mismo que se haría con los papeles delante y en ese orden:
 *
 *   preparar → [leer · firmar · revisar] × documento → DNI delante → DNI detrás → enviar
 *
 * REGLA — se LEE antes de firmar, y hay que llegar al final. El convenio dice
 * "habiendo leído por sí mismos y hallándose conformes": un botón de firmar
 * activo desde el primer instante convierte esa frase en mentira. Es también lo
 * único que separa esto de un clic de aceptación.
 *
 * REGLA — el orden es CESIÓN primero y Anexo I después, el mismo en el que se
 * mandan y se nombran en todos los mensajes. Y son DOS firmas, no una firma
 * reutilizada: se firma cada documento, como en papel.
 *
 * REGLA — cada documento se cierra ANTES de pasar al siguiente. Al aceptar la
 * firma se estampa y se escanea ahí mismo (`firmarYEscanear`), y lo que se
 * enseña es el resultado de verdad, no una simulación: si se dejara todo para
 * el final, un fallo al componer aparecería después de que el cliente diera por
 * hecho que había terminado.
 */

/** `data:image/png;base64,…` → Blob PNG (null si no lo es). */
function pngDeDataUrl(url) {
    try {
        const m = /^data:image\/png;base64,(.+)$/.exec(String(url || ''));
        if (!m) return null;
        const bin = atob(m[1]);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new Blob([bytes], { type: 'image/png' });
    } catch { return null; }
}

const PAPEL = 'bg-bkg-surface border border-white/[0.06] rounded-[2rem]';
const BOTON = 'w-full py-4 bg-gradient-to-r from-brand to-brand-700 hover:from-brand-400 hover:to-brand-600 text-bkg-deep font-black rounded-xl transition-all shadow-lg shadow-brand/20 disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-3 text-sm uppercase tracking-widest';

const Icono = ({ d, className = 'w-5 h-5', w = 2 }) => (
    <svg className={className} fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={w}>
        <path strokeLinecap="round" strokeLinejoin="round" d={d} />
    </svg>
);
const D_FLECHA = 'M14 5l7 7m0 0l-7 7m7-7H3';
const D_OK = 'M5 13l4 4L19 7';
const D_CAMARA = 'M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z M15 13a3 3 0 11-6 0 3 3 0 016 0z';
const D_GIRAR = 'M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15';

const Cargando = ({ texto }) => (
    <div className="flex flex-col items-center gap-3 py-10">
        <svg className="w-8 h-8 animate-spin text-brand" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
        <p className="text-white/40 text-xs font-black uppercase tracking-widest text-center">{texto}</p>
    </div>
);

const Aviso = ({ children }) => (
    <div className="p-3 bg-red-500/10 border border-red-500/20 rounded-xl text-red-400 text-[12px] font-medium flex gap-2 items-start">
        <Icono d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{children}</span>
    </div>
);

// ── Una cara del DNI ─────────────────────────────────────────────────────────
//
// `capture="environment"` abre la cámara TRASERA en el móvil y no estorba en el
// ordenador, donde el navegador lo ignora y enseña el selector de archivos.
function CapturaDni({ titulo, ayuda, valor, onElegir, onQuitar }) {
    const ref = useRef();
    const [preparando, setPreparando] = useState(false);

    /**
     * La foto se encoge AL ELEGIRLA, no al enviarla: así lo que se ve en la
     * vista previa es exactamente lo que va a viajar, y si la compresión la
     * hubiera dejado ilegible se repite ahí mismo, no después de enviarla.
     */
    const elegir = async (f) => {
        setPreparando(true);
        try { onElegir(await comprimirImagen(f)); }
        finally { setPreparando(false); }
    };
    // Un `objectURL` y no un data URL: la foto de un móvil son varios MB y
    // pasarla a base64 para enseñarla la duplica en memoria sin ninguna falta.
    const vista = useMemo(() => (valor ? URL.createObjectURL(valor) : null), [valor]);
    useEffect(() => () => { if (vista) URL.revokeObjectURL(vista); }, [vista]);

    return (
        <div className="space-y-3">
            <input ref={ref} type="file" accept="image/*" capture="environment" className="hidden"
                onChange={e => { const f = e.target.files?.[0]; if (f) elegir(f); e.target.value = ''; }} />
            {vista ? (
                <>
                    <div className="rounded-2xl overflow-hidden border border-white/10 bg-black/40">
                        <img src={vista} alt={titulo} className="w-full h-auto max-h-[45vh] object-contain" />
                    </div>
                    <p className="text-white/45 text-[12px] text-center leading-snug">
                        ¿Se leen bien todos los datos? Si ha salido movida o con brillos, vuelve a hacerla.
                    </p>
                    <button onClick={onQuitar}
                        className="w-full py-3 rounded-xl border border-white/10 bg-white/[0.02] text-white/60 text-[11px] font-black uppercase tracking-widest">
                        Repetir la foto
                    </button>
                </>
            ) : (
                <>
                    <button onClick={() => ref.current?.click()} disabled={preparando}
                        className="w-full rounded-2xl border-2 border-dashed border-white/10 hover:border-brand/40 hover:bg-brand/5 transition-all py-10 flex flex-col items-center gap-3 disabled:opacity-50">
                        {preparando ? (
                            <>
                                <svg className="w-8 h-8 animate-spin text-brand" fill="none" viewBox="0 0 24 24"><circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" /><path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" /></svg>
                                <span className="text-[11px] font-black uppercase tracking-widest text-white/60">Preparando la foto…</span>
                            </>
                        ) : (
                            <>
                                <Icono d={D_CAMARA} className="w-9 h-9 text-brand" w={1.6} />
                                <span className="text-[11px] font-black uppercase tracking-widest text-white/60">Hacer la foto</span>
                            </>
                        )}
                    </button>
                    <p className="text-white/35 text-[12px] leading-snug text-center">{ayuda}</p>
                </>
            )}
        </div>
    );
}

// ─────────────────────────────────────────────────────────────────────────────

/**
 * `config` (opcional) reutiliza el asistente para OTROS papeles que firma el cliente
 * con el mismo recorrido — los del registro del CEE en su comunidad (regla 255,
 * `FirmarRegistroCeeView`) —, sin un flujo paralelo:
 *   - docs        [{ which, label, corto, boxDe, fichero, campo, firmantes: 1 }] (memoizado)
 *   - urlDoc(d)   de dónde se baja cada documento
 *   - urlEnviar   adónde se mandan los firmados y el DNI (mismos campos `dni_*`)
 *   - dniYaEsta   el expediente ya tiene el DNI: no se vuelve a pedir
 *   - textoDni    por qué se pide el DNI
 *   - intro       el texto de la preparación
 * Sin `config`, el de siempre: Convenio de Cesión + Anexo I (+ documentos FM).
 */
export function AsistenteFirmaManuscrita({ expedienteId, info, apiUrl, onHecho, onSalir, config = null }) {
    // El orden es el de siempre: primero el Convenio, después el Anexo I.
    // Va en un `useMemo` porque entra en las dependencias de `abrirDocumento`:
    // un array nuevo en cada render dejaría ese callback sin estabilidad ninguna.
    // VARIOS CEDENTES (logic/cedentes.js): firman TODOS los que pagan la obra,
    // cada uno en su casilla del convenio y en su propio Anexo I, y cada uno
    // aporta su DNI. Con uno solo, todo es exactamente lo de siempre.
    const cedentes = useMemo(() => (Array.isArray(info?.cedentes) && info.cedentes.length ? info.cedentes : [{ nombre: '' }]), [info?.cedentes]);
    const nCed = cedentes.length;
    const varios = nCed > 1;
    // Vía FM (26RES060FM_N): el «Anexo I» es el ANEXO A, y detrás van los
    // documentos que genera la app (informado F/G, oferta de mantenimiento,
    // Anexo B). Esos los firma UNA persona, el titular: `firmantes: 1`.
    const nombreAnexo = info?.anexo_a ? 'Anexo A' : 'Anexo I';
    const fmFirmar = info?.fm_firmar;
    const docsAnexos = useMemo(() => {
        const lista = [];
        if (info?.anexo_cesion_disponible) lista.push({ which: 'cesion', label: 'Convenio de Cesión de Ahorros', corto: 'Cesión de Ahorros', boxDe: (i) => cajaConvenioCedente(i), fichero: `${info.numero_expediente} - Anexo Cesion_fdo.pdf`, campo: 'anexo_cesion' });
        if (info?.anexo_i_disponible) lista.push({ which: 'anexo_i', label: `${nombreAnexo} · Declaración Responsable`, corto: nombreAnexo, boxDe: (i) => anexoISignBoxCedente(i, nCed), fichero: `${info.numero_expediente} - ${nombreAnexo}_fdo.pdf`, campo: 'anexo_i' });
        for (const d of (Array.isArray(fmFirmar) ? fmFirmar : [])) {
            // `decision`: la oferta de mantenimiento, en la versión con la casilla que
            // el cliente ha marcado en la página (`?decision=`, 30/11/2026).
            lista.push({ which: d.key, label: d.label, corto: d.corto, boxDe: () => cajaFirmaFmPt(1), fichero: `${info.numero_expediente} - ${d.corto}_fdo.pdf`, campo: `fm_${d.key}`, firmantes: 1, fm: true, q: d.decision ? `?decision=${d.decision}` : '' });
        }
        return lista;
    }, [info?.anexo_cesion_disponible, info?.anexo_i_disponible, info?.numero_expediente, nCed, nombreAnexo, fmFirmar]);
    const docs = config?.docs || docsAnexos;
    const urlDoc = useCallback((d) => (config?.urlDoc
        ? config.urlDoc(d)
        : `${apiUrl}/anexos-upload/${expedienteId}/descargar/${d.which}${d.q || ''}`), [config, apiUrl, expedienteId]);
    // ¿Se puede enviar sin pedir el DNI? Con `config`, si el expediente ya lo tiene;
    // si no, solo documentos de la vía FM con el DNI ya subido (lo exige el Convenio
    // a mano, que esta vez no va).
    const sinDni = config ? !!config.dniYaEsta : (docs.every(d => d.fm) && !!info?.dni_subido);
    const firmantesDe = (d) => d?.firmantes || nCed;

    // preparar | leer | movil | firmar | componiendo | revisar | dni_frontal | dni_trasero | enviando
    const [paso, setPaso] = useState('preparar');
    const [idx, setIdx] = useState(0);
    const [buffer, setBuffer] = useState(null);
    // El recuadro de ESTE PDF, ya resuelto: del Anexo I depende del formato del
    // impreso, y de su tamaño sale el grosor con el que se pinta la firma.
    const [cajas, setCajas] = useState([]);           // una por cedente, ya resueltas
    const [firmante, setFirmante] = useState(0);     // a quién le toca firmar ESTE documento
    const [tintas, setTintas] = useState([]);        // las firmas de ESTE documento, por cedente
    const cajaFirma = cajas[firmante] || null;
    const [cargando, setCargando] = useState(false);
    const [leido, setLeido] = useState(false);
    const [progreso, setProgreso] = useState(null);
    const [firmados, setFirmados] = useState({});   // { cesion: {blob, vista}, anexo_i: {...} }
    // El DNI de CADA cedente: { frontal, trasero, pdf } por índice.
    const [dnis, setDnis] = useState([]);
    const [dniIdx, setDniIdx] = useState(0);
    const dniActual = dnis[dniIdx] || {};
    const dniFrontal = dniActual.frontal || null;
    const dniTrasero = dniActual.trasero || null;
    const dniPdf = dniActual.pdf || null;
    const ponDni = (k) => (v) => setDnis(prev => { const c = [...prev]; c[dniIdx] = { ...(c[dniIdx] || {}), [k]: v }; return c; });
    const setDniFrontal = ponDni('frontal');
    const setDniTrasero = ponDni('trasero');
    const setDniPdf = ponDni('pdf');
    const nombreCed = (i) => cedentes[i]?.nombre || '';
    const [error, setError] = useState(null);
    const [vertical, setVertical] = useState(false);
    const [firmarIgual, setFirmarIgual] = useState(false);
    const pdfRef = useRef(null);
    // El trazo de cada firmante (PNG transparente y recortado de `ink.js`), el
    // último que aceptó: viaja con el envío para guardarlo y poder reutilizarlo
    // ante un requerimiento sin volver a pedir la firma (regla 258).
    const trazosRef = useRef([]);

    const doc = docs[idx] || null;

    /**
     * ¿Se firma con el dedo o con un ratón?
     *
     * De aquí sale por dónde se entra a firmar: con un dedo delante, la hoja se
     * abre directamente; con un ratón, primero se ofrece pasar la firma al móvil
     * —una firma trazada con el ratón sale rígida y no se parece a la de nadie—.
     * Se mira el PUNTERO, no el ancho: un portátil táctil de 15" firma con el
     * dedo perfectamente, y un móvil conectado a un monitor sigue siendo un móvil.
     */
    const tactil = useMemo(() => {
        try { return window.matchMedia('(pointer: coarse)').matches; } catch { return false; }
    }, []);

    /**
     * Se mira la FORMA de la pantalla, no la orientación del aparato: una tableta
     * de pie es más ancha que muchos móviles tumbados, y ahí no hay nada que
     * pedirle a nadie.
     */
    useEffect(() => {
        const mirar = () => setVertical(window.innerHeight > window.innerWidth);
        mirar();
        window.addEventListener('resize', mirar);
        window.addEventListener('orientationchange', mirar);
        return () => {
            window.removeEventListener('resize', mirar);
            window.removeEventListener('orientationchange', mirar);
        };
    }, []);

    // Descarga el borrador del documento en curso. El ArrayBuffer se guarda
    // aparte del estado porque hay que reutilizarlo intacto al escanear.
    const abrirDocumento = useCallback(async (n) => {
        const d = docs[n];
        if (!d) return;
        setCargando(true); setError(null); setLeido(false);
        try {
            const { data } = await axios.get(urlDoc(d), { responseType: 'arraybuffer' });
            pdfRef.current = data;
            // Se abre aquí, donde el cliente ya está esperando, y no al firmar:
            // al pulsar "Firmar" la hoja tiene que salir al instante.
            const nf = d.firmantes || nCed;
            let resueltas = Array.from({ length: nf }, (_, i) => d.boxDe(i));
            try {
                const pdf = await cargarPdf(data);
                resueltas = [];
                for (let i = 0; i < nf; i++) resueltas.push(await resolverCaja(pdf, d.boxDe(i)));
                try { pdf.destroy(); } catch { /* da igual */ }
            } catch { /* se queda con lo declarado; `firmarYEscanear` lo resolverá */ }
            setCajas(resueltas);
            setFirmante(0);
            setTintas([]);
            setBuffer(data);
            setIdx(n);
            setPaso('leer');
        } catch (e) {
            setError(e.response?.status === 409
                ? 'Este documento se está corrigiendo. Te avisaremos en cuanto esté la versión buena.'
                : 'No se ha podido abrir el documento. Comprueba la conexión e inténtalo otra vez.');
        } finally {
            setCargando(false);
        }
    }, [urlDoc, docs, nCed]);

    // Con un dedo delante se va derecho a la hoja; con un ratón se ofrece antes
    // pasar la firma al móvil, que es lo que de verdad se parece a su firma.
    const irAFirmar = () => { setFirmarIgual(false); setPaso(tactil ? 'firmar' : 'movil'); };
    // Desde la revisión, "volver a firmar" empieza otra vez por el primero.
    const volverAFirmar = () => { setFirmante(0); setTintas([]); irAFirmar(); };

    // Firma aceptada: se estampa y se escanea ESE documento, ahí mismo.
    const alFirmar = async (ink) => {
        const nuevas = [...tintas];
        nuevas[firmante] = ink.dataUrl;
        setTintas(nuevas);
        trazosRef.current[firmante] = ink.dataUrl;
        // Con varios cedentes, cada uno firma su casilla; el documento se compone
        // UNA vez, cuando ha firmado el último (escanearlo tras cada firma lo
        // rasterizaría dos veces).
        if (firmante + 1 < firmantesDe(doc)) {
            setFirmante(firmante + 1);
            setPaso('turno');
            return;
        }
        setPaso('componiendo'); setError(null); setProgreso({ hecha: 0, total: 0 });
        try {
            const { blob, vista } = await firmarYEscanear(pdfRef.current, {
                firmas: nuevas.map((f, i) => ({ firma: f, box: cajas[i] || doc.boxDe(i) })),
                onProgreso: (hecha, total) => setProgreso({ hecha, total }),
            });
            setFirmados(prev => ({ ...prev, [doc.which]: { blob, vista, nombre: doc.fichero, campo: doc.campo } }));
            setPaso('revisar');
        } catch (e) {
            console.error('[firma manuscrita]', e);
            setError('No se ha podido preparar el documento firmado. Vuelve a intentarlo.');
            setFirmante(0); setTintas([]);
            setPaso('firmar');
        } finally {
            setProgreso(null);
        }
    };

    const continuarTrasRevisar = () => {
        if (idx + 1 < docs.length) { abrirDocumento(idx + 1); return; }
        if (sinDni) { enviar(); return; }
        setDniIdx(0);
        setPaso('dni_frontal');
    };
    // Tras el DNI de un cedente, el del siguiente; tras el último, enviar.
    const trasDni = () => {
        if (dniIdx + 1 < nCed) { setDniIdx(dniIdx + 1); setPaso('dni_frontal'); return; }
        enviar();
    };

    const enviar = async () => {
        setPaso('enviando'); setError(null);
        try {
            const form = new FormData();
            for (const d of docs) {
                const f = firmados[d.which];
                if (f) form.append(d.campo, f.blob, f.nombre);
            }
            form.append('cesion_firma', 'manuscrita');
            // Lo que marcó en la oferta de mantenimiento (la versión que ha firmado).
            if (info?.mantenimiento_decision && docs.some(d => d.q && firmados[d.which])) {
                form.append('mantenimiento_decision', info.mantenimiento_decision);
            }
            // Deja constancia de que la firma se trazó AQUÍ, sobre el borrador que
            // servimos, y no es el escaneo de un papel que anduvo por ahí.
            form.append('firma_origen', 'asistente');
            // El trazo de cada firmante, para guardarlo (regla 258). El registro del
            // CEE solo admite el del titular.
            const maxPng = config ? 1 : 5;
            trazosRef.current.slice(0, maxPng).forEach((url, i) => {
                const png = pngDeDataUrl(url);
                if (png) form.append(i ? `firma_png_${i}` : 'firma_png', png, 'firma.png');
            });
            // El del titular con los nombres de siempre; los demás, con su índice.
            for (let i = 0; i < nCed; i++) {
                const dd = dnis[i] || {};
                const suf = i === 0 ? '' : `_${i}`;
                if (dd.pdf) form.append(`dni_pdf${suf}`, dd.pdf);
                else {
                    if (dd.frontal) form.append(`dni_frontal${suf}`, dd.frontal);
                    if (dd.trasero) form.append(`dni_trasero${suf}`, dd.trasero);
                }
            }
            await axios.post(config?.urlEnviar || `${apiUrl}/anexos-upload/${expedienteId}`, form, { headers: { 'Content-Type': 'multipart/form-data' } });
            onHecho();
        } catch (e) {
            setError(e.response?.data?.error || 'No se ha podido enviar. Comprueba la conexión e inténtalo otra vez.');
            setPaso('dni_trasero');
        }
    };

    // ── La hoja de firma ocupa la pantalla entera: va fuera de la tarjeta ────
    if (paso === 'firmar') {
        return (
            <>
                <SignaturePad
                    titulo={varios && firmantesDe(doc) > 1 ? `${doc?.corto} · firma de ${nombreCed(firmante)}` : doc?.corto}
                    caja={cajaFirma}
                    textoAceptar="Usar esta firma"
                    onCancel={() => setPaso('leer')}
                    onAccept={alFirmar}
                />
                {/* En horizontal se tiene toda la pantalla para firmar y la firma
                    sale mucho mejor. Con salida discreta: con el bloqueo de
                    rotación puesto, encerrar al firmante sería peor.

                    Portaleado por lo mismo que el propio `SignaturePad` (regla
                    29.b): dentro de la tarjeta de `/firmar-anexos`, que lleva
                    `backdrop-blur`, un `fixed` se recorta a esa caja y el aviso
                    saldría metido en un recuadro de 200 px. */}
                {tactil && vertical && !firmarIgual && createPortal(
                    <div className="fixed inset-0 z-[80] bg-bkg-deep/95 backdrop-blur text-white flex flex-col items-center justify-center gap-6 p-8 text-center">
                        <Icono d={D_GIRAR} className="w-16 h-16 text-brand animate-pulse" w={1.5} />
                        <div>
                            <h2 className="text-xl font-black uppercase tracking-widest">Gira el teléfono</h2>
                            <p className="text-sm text-white/50 mt-2 max-w-xs leading-relaxed">
                                En horizontal tienes toda la pantalla para firmar, y la firma sale mucho mejor.
                            </p>
                        </div>
                        <button onClick={() => setFirmarIgual(true)} className="text-[11px] text-white/35 underline underline-offset-4 font-bold uppercase tracking-widest">
                            Firmar así igualmente
                        </button>
                    </div>,
                    document.body,
                )}
            </>
        );
    }

    const paso1 = docs.length ? `${idx + 1} de ${docs.length}` : '';

    return (
        <div className="space-y-5 animate-fade-in">
            {/* Cabecera del asistente: dónde estoy y cómo salgo. */}
            <div className="flex items-center justify-between gap-3">
                {onSalir ? (
                    <button onClick={onSalir} className="text-[11px] text-white/40 hover:text-white/70 font-black uppercase tracking-widest">
                        ← Otra forma de firmar
                    </button>
                ) : <span />}
                {paso !== 'preparar' && doc && ['leer', 'movil', 'componiendo', 'revisar'].includes(paso) && (
                    <span className="text-[10px] font-black uppercase tracking-[0.15em] text-brand/70">Documento {paso1}</span>
                )}
            </div>

            {error && <Aviso>{error}</Aviso>}

            {/* ── Preparación ──────────────────────────────────────────────── */}
            {paso === 'preparar' && (
                <div className="space-y-5">
                    <div>
                        <h2 className="text-lg font-black text-white uppercase tracking-widest">Firma desde aquí mismo</h2>
                        <p className="text-white/50 text-sm leading-relaxed mt-2">
                            {config?.intro || 'No hace falta impresora ni escáner: lees los documentos, los firmas con el dedo y nos mandas la foto de tu DNI. Son unos tres minutos.'}
                        </p>
                    </div>
                    <div className="rounded-2xl border border-brand/20 bg-brand/[0.05] p-5 space-y-3">
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand">Ten a mano</p>
                        {[
                            sinDni ? null : varios
                                ? ['Los DNI de todos', `Firmáis ${cedentes.map(c => c.nombre).filter(Boolean).join(' y ')}: cada uno en su casilla, y después una foto de cada DNI por delante y por detrás. En PDF también vale.`]
                                : ['Tu DNI', 'Vas a hacerle una foto por delante y otra por detrás. Si lo tienes en PDF, también vale.'],
                            ['Un rato tranquilo', `Vas a firmar ${docs.length === 1 ? 'un documento' : `${['dos', 'tres', 'cuatro', 'cinco', 'seis'][docs.length - 2] || docs.length} documentos`} y conviene leerlos antes.`],
                            ['El dedo o el lápiz', 'Se firma en la pantalla, como en el datáfono de una tienda. Se puede repetir las veces que haga falta.'],
                        ].filter(Boolean).map(([t, d]) => (
                            <div key={t} className="flex gap-3">
                                <Icono d={D_OK} className="w-4 h-4 text-brand shrink-0 mt-0.5" w={3} />
                                <div>
                                    <p className="text-white text-[13px] font-bold">{t}</p>
                                    <p className="text-white/40 text-[12px] leading-snug">{d}</p>
                                </div>
                            </div>
                        ))}
                    </div>
                    <button className={BOTON} disabled={!docs.length || cargando} onClick={() => abrirDocumento(0)}>
                        {cargando ? 'Abriendo…' : <>Empezar<Icono d={D_FLECHA} w={3} /></>}
                    </button>
                    {!docs.length && <p className="text-[12px] text-white/40 text-center">Todavía no hay documentos disponibles para firmar.</p>}
                </div>
            )}

            {/* ── Leer el documento ────────────────────────────────────────
                A PANTALLA COMPLETA (`LectorDocumento`, portaleado): encajado en
                la tarjeta, en un móvil el cuerpo del texto quedaba a unos 6 px y
                no se leía — y leerlo es justo lo que se le está pidiendo. */}
            {paso === 'leer' && doc && (cargando || !buffer ? (
                <Cargando texto="Abriendo el documento…" />
            ) : (
                <LectorDocumento
                    buffer={buffer}
                    titulo={doc.label}
                    urlDescarga={urlDoc(doc)}
                    onLeido={() => setLeido(true)}
                    onCerrar={() => setPaso(idx > 0 ? 'revisar' : 'preparar')}
                    pie={<>
                        <button className={BOTON} disabled={!leido} onClick={irAFirmar}>
                            {leido ? <>Firmar este documento<Icono d={D_FLECHA} w={3} /></> : 'Pásalo hasta el final para firmar'}
                        </button>
                        {!leido && (
                            <p className="text-[11px] text-white/35 text-center leading-snug">
                                Al firmar declaras haberlo leído, así que te pedimos que lo pases hasta la última página.
                            </p>
                        )}
                    </>}
                />
            ))}

            {/* ── Pasar la firma al móvil (solo con ratón delante) ─────────── */}
            {paso === 'movil' && doc && (
                <FirmarConMovil
                    apiUrl={apiUrl}
                    etiqueta={varios ? `${doc.label} · firma de ${nombreCed(firmante)}` : doc.label}
                    caja={cajaFirma}
                    onFirma={alFirmar}
                    onRaton={() => setPaso('firmar')}
                />
            )}

            {/* ── Cambio de turno: firma el siguiente cedente ─────────────────── */}
            {paso === 'turno' && doc && (
                <div className={`${PAPEL} p-6 space-y-4 text-center`}>
                    <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand">Firma {firmante + 1} de {firmantesDe(doc)}</p>
                    <h2 className="text-lg font-black text-white">Ahora firma {nombreCed(firmante)}</h2>
                    <p className="text-white/70 text-[13px] leading-relaxed">
                        El {doc.label} lo firmáis todos los que pagáis la obra. Pásale el teléfono (o el ratón) a {nombreCed(firmante)} para que firme en su casilla.
                    </p>
                    <button className={BOTON} onClick={irAFirmar}>Firmar ({nombreCed(firmante)})<Icono d={D_FLECHA} w={3} /></button>
                </div>
            )}

            {/* ── Estampando y escaneando ──────────────────────────────────── */}
            {paso === 'componiendo' && (
                <div className={`${PAPEL} p-8`}>
                    <Cargando texto={progreso?.total ? `Preparando tu documento firmado · ${progreso.hecha} de ${progreso.total}` : 'Preparando tu documento firmado…'} />
                    <p className="text-white/35 text-[12px] text-center leading-snug">No cierres esta pantalla. Tarda unos segundos.</p>
                </div>
            )}

            {/* ── Revisar cómo ha quedado ──────────────────────────────────── */}
            {paso === 'revisar' && doc && firmados[doc.which] && (
                <div className="space-y-4">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand">Así queda tu firma</p>
                        <h2 className="text-base font-black text-white mt-1">{doc.label}</h2>
                    </div>
                    <div className="rounded-xl overflow-hidden bg-white border border-white/10">
                        <img src={firmados[doc.which].vista} alt="Documento firmado" className="w-full h-auto" />
                    </div>
                    <button className={BOTON} onClick={continuarTrasRevisar}>
                        {idx + 1 < docs.length ? <>Continuar con el siguiente<Icono d={D_FLECHA} w={3} /></> : sinDni ? <>Enviar<Icono d={D_FLECHA} w={3} /></> : <>Continuar con el DNI<Icono d={D_FLECHA} w={3} /></>}
                    </button>
                    <button onClick={volverAFirmar}
                        className="w-full py-3 rounded-xl border border-white/10 bg-white/[0.02] text-white/60 text-[11px] font-black uppercase tracking-widest">
                        Volver a firmar{varios ? ' (todos)' : ''}
                    </button>
                </div>
            )}

            {/* ── DNI ──────────────────────────────────────────────────────── */}
            {(paso === 'dni_frontal' || paso === 'dni_trasero') && (
                <div className="space-y-4">
                    <div>
                        <p className="text-[10px] font-black uppercase tracking-[0.2em] text-brand">
                            {(varios ? `DNI de ${nombreCed(dniIdx)} (${dniIdx + 1} de ${nCed})` : 'Tu DNI') + (dniPdf ? ' · en PDF' : paso === 'dni_frontal' ? ' · por delante' : ' · por detrás')}
                        </p>
                        <h2 className="text-base font-black text-white mt-1">
                            {dniPdf ? 'Ya lo tenemos' : paso === 'dni_frontal' ? 'La cara de la foto' : 'La cara de atrás'}
                        </h2>
                        <p className="text-white/45 text-[12px] leading-snug mt-2">
                            {config?.textoDni || 'Se adjunta al Convenio de Cesión: es lo que identifica a quien firma ante el verificador.'}
                        </p>
                    </div>

                    {/* Las dos vías se excluyen: enseñar la cámara junto al PDF ya
                        elegido hace dudar de si además hay que hacer las fotos. */}
                    {dniPdf ? (
                        <>
                            <div className="rounded-2xl border border-brand/30 bg-brand/[0.06] p-5 flex gap-3 items-center">
                                <Icono d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" className="w-7 h-7 text-brand shrink-0" w={1.7} />
                                <div className="min-w-0">
                                    <p className="text-white text-[13px] font-bold truncate">{dniPdf.name}</p>
                                    <p className="text-white/40 text-[12px]">{(dniPdf.size / 1024).toFixed(0)} KB · nos vale por las dos caras</p>
                                </div>
                            </div>
                            <button className={BOTON} onClick={trasDni}>{dniIdx + 1 < nCed ? 'Siguiente DNI' : 'Enviar todo'}<Icono d={D_FLECHA} w={3} /></button>
                            <button onClick={() => setDniPdf(null)}
                                className="w-full py-3 rounded-xl border border-white/10 bg-white/[0.02] text-white/60 text-[11px] font-black uppercase tracking-widest">
                                Prefiero hacer las fotos
                            </button>
                        </>
                    ) : paso === 'dni_frontal' ? (
                        <>
                            <CapturaDni titulo="DNI por delante" valor={dniFrontal}
                                ayuda="Ponlo sobre una superficie lisa, sin brillos y que se lea el número entero."
                                onElegir={setDniFrontal} onQuitar={() => setDniFrontal(null)} />
                            <button className={BOTON} disabled={!dniFrontal} onClick={() => setPaso('dni_trasero')}>
                                Continuar<Icono d={D_FLECHA} w={3} />
                            </button>
                            {/* Quien ya tiene su DNI escaneado no debería tener que
                                volver a fotografiarlo, y ese PDF suele traer las dos
                                caras. Se ofrece solo aquí: a la segunda foto, quien
                                iba a usar el PDF ya lo ha usado. */}
                            <label className="block rounded-2xl border border-white/[0.06] bg-white/[0.02] p-4 cursor-pointer hover:border-white/15 transition-all">
                                <input type="file" accept="application/pdf" className="hidden"
                                    onChange={e => { const f = e.target.files?.[0]; if (f) setDniPdf(f); e.target.value = ''; }} />
                                <p className="text-[11px] font-black uppercase tracking-widest text-white/50">¿Lo tienes en PDF?</p>
                                <p className="text-white/35 text-[12px] leading-snug mt-1">Súbelo y nos vale por las dos caras: no hace falta que hagas fotos.</p>
                            </label>
                        </>
                    ) : (
                        <>
                            <CapturaDni titulo="DNI por detrás" valor={dniTrasero}
                                ayuda="La cara de atrás, con la banda de letras y números."
                                onElegir={setDniTrasero} onQuitar={() => setDniTrasero(null)} />
                            <button className={BOTON} disabled={!dniTrasero} onClick={trasDni}>
                                {dniIdx + 1 < nCed ? 'Siguiente DNI' : 'Enviar todo'}<Icono d={D_FLECHA} w={3} />
                            </button>
                            <button onClick={() => setPaso('dni_frontal')}
                                className="w-full py-3 rounded-xl border border-white/10 bg-white/[0.02] text-white/60 text-[11px] font-black uppercase tracking-widest">
                                ← Volver a la cara de delante
                            </button>
                        </>
                    )}
                </div>
            )}

            {paso === 'enviando' && (
                <div className={`${PAPEL} p-8`}>
                    <Cargando texto="Enviando tus documentos firmados…" />
                </div>
            )}
        </div>
    );
}

export default AsistenteFirmaManuscrita;
