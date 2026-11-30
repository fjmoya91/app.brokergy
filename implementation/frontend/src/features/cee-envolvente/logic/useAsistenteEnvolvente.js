// ─────────────────────────────────────────────────────────────────────────────
// El ESTADO del asistente de la envolvente, sacado a un hook (2026-11-30).
//
// Lo usan los DOS pintados del mismo asistente: la ventana emergente de la vista
// completa (`components/AsistenteEnvolvente.jsx`) y la barra al pie del lienzo de
// la vista sencilla (`components/sencilla/BarraAsistente.jsx`). Aquí vive TODO lo
// que no es pintar: la conversación, enviar, la voz (Web Speech o grabar y que lo
// transcriba el servidor), validar lo que propone Claude, aplicar lo claro, el
// «Sí/No», deshacer, el arranque solo ante un 422 del motor (regla 188), las
// órdenes sueltas («genéralo», «déjalo listo») y «ocupado / trabajando».
//
// Las reglas son las de siempre (regla 180, `el-asistente-de-la-envolvente.md`):
//   · a Claude solo va el RESUMEN que compone el navegador (`resumenCompacto`),
//     nunca la conversación entera;
//   · Claude PROPONE y el navegador VALIDA (`validarOperaciones`): lo que no casa
//     no se aplica y se dice; lo que se rompe se dice ANTES;
//   · lo CLARO se aplica sin «Sí» (todo casa, sin avisos, seguro y sin pregunta)
//     y queda «Deshacer»; lo dudoso espera al «Sí»;
//   · aplicar y generar van por ESTADO (lo hace la ventana: `onAplicar`), y
//     «Hecho» solo cuando está hecho.
//
// Lo nuevo de la vista sencilla, que la emergente no pinta (y por eso sigue
// igual): cada respuesta lleva `pedido` (lo que se dijo) y, si hay que elegir,
// `opciones` para contestar con un botón (`elegirOpcion`).
// ─────────────────────────────────────────────────────────────────────────────
import { useEffect, useRef, useState } from 'react';
import axios from 'axios';
import { postEnvolvente } from './pedirEnvolvente';
import { agotadoDe, dudasDeParedes, opcionesDePregunta, paredesAmbiguas, pideGenerar, pideListo, problemaDeFrase,
         resumenCompacto, soloOrden, textoCupo, validarOperaciones } from './asistenteEnvolvente';
import { MAX_REINTENTOS_SOLOS, operacionesDeRumbos, textoDelFallo } from './arreglarGenerar';
import { EVENTO_ABRIR_ASISTENTE } from './atajosPared';

export const Reconocedor = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition || null) : null;
export const puedeGrabar = typeof window !== 'undefined' && !!window.MediaRecorder
    && !!navigator.mediaDevices?.getUserMedia;
//: ¿Se puede hablarle? Dictado del navegador, o grabar y transcribir en el servidor.
export const puedeHablar = !!(Reconocedor || puedeGrabar);

const CLAVE_DIRECTO = 'envolvente:asistente-directo';
const leerDirecto = () => {
    try { return localStorage.getItem(CLAVE_DIRECTO) !== 'no'; } catch { return true; }
};

//: Una propuesta o un arreglo que se quedó sin contestar, al decir otra cosa, se descarta.
const descartar = (c) => c.map(m => (m.estado === 'propuesto' || m.estado === 'esperando' ? { ...m, estado: 'no' } : m));
//: Lo que se ha pedido además de corregir: volver a escribir el .cex o dejarlo listo para firmar.
export const TEXTO_SI = { generar: 'Sí, y generar el CEE', listo: 'Sí, y dejarlo listo para firmar' };

/**
 * `contexto()` da lo que hace falta para el resumen y para validar, en el momento
 * de preguntar (no al pintar). `onAplicar(pasos, { generar, listo, fase })` lo
 * aplica la ventana y resuelve al ACABAR (`{ medido, listo }`), y `onDeshacer()`
 * vuelve a como estaba antes del último aplicado. `trabajando` es lo que la
 * ventana está haciendo. `incidencia`: el `.cex` no ha salido; `onIr(item)` lleva
 * a lo que hay que arreglar. `esMovil()`: al ir a algo, el panel se aparta.
 */
export function useAsistenteEnvolvente({ urlAsistente, urlVoz, contexto, onAplicar, onDeshacer = null,
                                         puedeGenerar = true, puedeListo = false, ocupado = false,
                                         trabajando = null, incidencia = null, onIr = null,
                                         esMovil = () => typeof window !== 'undefined' && window.innerWidth < 768 }) {
    const [abierto, setAbierto] = useState(false);
    const [directo, setDirecto] = useState(leerDirecto);
    const [texto, setTexto] = useState('');
    const [oyendo, setOyendo] = useState(null);       // 'dictado' | 'grabando' | null
    const [pidiendo, setPidiendo] = useState(false);
    const [aplicando, setAplicando] = useState(false);
    const [transcribiendo, setTranscribiendo] = useState(false);
    const [fallo, setFallo] = useState(null);
    //: Los topes (2026-11-30): lo que le queda hoy al certificador de la app (el
    //: servidor solo lo manda en `origen=ext`; al equipo, nada) y, si un tope lo
    //: ha parado, el aviso ámbar: `{ tipo: 'texto'|'voz', code, texto, hasta }`.
    const [cupo, setCupo] = useState(null);
    const [agotado, setAgotado] = useState(null);
    //: Lo de la hora se levanta solo cuando pasa.
    useEffect(() => {
        if (!agotado?.hasta) return undefined;
        const id = setTimeout(() => setAgotado(null), Math.max(0, agotado.hasta - Date.now()));
        return () => clearTimeout(id);
    }, [agotado]);
    //: Un error del servidor: si es de un tope, va al aviso de topes, no a «fallo».
    const deTope = (datos, tipo) => {
        if (datos?.cupo) setCupo(datos.cupo);
        const ag = agotadoDe(datos, tipo);
        if (ag) setAgotado(ag);
        return !!ag;
    };
    //: La conversación, solo para enseñarla: a Claude no viaja.
    //: { id, quien: 'yo', texto } | { id, quien: 'ia', entendido, pasos, errores,
    //:   avisos, seguro, pregunta, opciones, pedido, coste, modelo, estado, objetivo,
    //:   nota, resultado } | { id, quien: 'ia', tipo: 'incidencia', error, preguntas, … }
    //: estado: 'propuesto' · 'esperando' · 'aplicando' · 'hecho' · 'no' · 'deshecho' · 'respuesta'
    const [chat, setChat] = useState([]);
    const nId = useRef(0);
    const nuevoId = () => { nId.current += 1; return nId.current; };
    const rec = useRef(null);
    const grabadora = useRef(null);
    //: Si el asistente PREGUNTÓ: lo que se le había pedido, su pregunta y lo que
    //: se quería hacer después. Lo que se escriba después es la respuesta.
    const preguntaPrevia = useRef(null);   // { pedido, pregunta, objetivo }
    //: El motivo de un fallo que hay que preguntarle a Claude, a la espera de que
    //: acabe lo que se esté haciendo.
    const [porPreguntar, setPorPreguntar] = useState(null);   // { texto, objetivo }
    const incidenciaVista = useRef(null);
    const caja = useRef(null);
    const fin = useRef(null);

    // Al desmontar, que no se quede el micrófono abierto.
    useEffect(() => () => {
        try { rec.current?.abort?.(); } catch { /* ya parado */ }
        try { grabadora.current?.stream?.getTracks?.().forEach(t => t.stop()); } catch { /* idem */ }
    }, []);
    useEffect(() => { fin.current?.scrollIntoView({ block: 'end', behavior: 'smooth' }); }, [chat, pidiendo, abierto]);
    useEffect(() => { if (abierto) caja.current?.focus(); }, [abierto]);
    // La tecla «A» del plano (`logic/atajosPared.js`) lo abre y pone el cursor en la caja.
    useEffect(() => {
        const abrir = () => { setAbierto(true); setTimeout(() => caja.current?.focus(), 0); };
        window.addEventListener(EVENTO_ABRIR_ASISTENTE, abrir);
        return () => window.removeEventListener(EVENTO_ABRIR_ASISTENTE, abrir);
    }, []);
    useEffect(() => {
        if (!abierto) return undefined;
        const tecla = (e) => { if (e.key === 'Escape') setAbierto(false); };
        window.addEventListener('keydown', tecla);
        return () => window.removeEventListener('keydown', tecla);
    }, [abierto]);

    // El `.cex` no ha salido: se abre y dice qué hay que arreglar (regla 188).
    useEffect(() => {
        if (!incidencia?.id || incidenciaVista.current === incidencia.id) return;
        incidenciaVista.current = incidencia.id;
        const preguntas = incidencia.preguntas || [];
        const otros = incidencia.otros || [];
        const nada = !preguntas.length && !otros.length;
        const agotado = nada && (incidencia.intento || 0) >= MAX_REINTENTOS_SOLOS;
        setAbierto(true);
        setFallo(null);
        preguntaPrevia.current = null;
        setChat(c => [...descartar(c), {
            id: nuevoId(), quien: 'ia', tipo: 'incidencia', error: incidencia.error, preguntas, otros,
            objetivo: incidencia.objetivo, fase: incidencia.fase, respuestas: {}, agotado,
            pasos: [], errores: [], avisos: [], seguro: true, estado: nada ? 'respuesta' : 'esperando',
        }]);
        if (nada && !agotado) setPorPreguntar({ texto: textoDelFallo(incidencia.error), objetivo: incidencia.objetivo });
    }, [incidencia?.id]);   // eslint-disable-line react-hooks/exhaustive-deps

    // Lo que hay que preguntarle a Claude por un fallo, en cuanto la ventana acaba.
    useEffect(() => {
        if (!porPreguntar || pidiendo || aplicando || ocupado) return;
        const p = porPreguntar;
        setPorPreguntar(null);
        preguntar(p.texto, { objetivo: p.objetivo });
    }, [porPreguntar, pidiendo, aplicando, ocupado]);   // eslint-disable-line react-hooks/exhaustive-deps

    function cambiarDirecto(v) {
        setDirecto(v);
        try { localStorage.setItem(CLAVE_DIRECTO, v ? 'si' : 'no'); } catch { /* sin almacenamiento */ }
    }

    function dictar() {
        if (oyendo) { parar(); return; }
        setFallo(null);
        if (Reconocedor) {
            const r = new Reconocedor();
            r.lang = 'es-ES';
            r.interimResults = true;
            r.continuous = true;
            const base = texto ? `${texto.trim()} ` : '';
            r.onresult = (ev) => {
                let dicho = '';
                for (let i = 0; i < ev.results.length; i++) dicho += ev.results[i][0].transcript;
                setTexto(base + dicho.trim());
            };
            r.onerror = (ev) => {
                if (ev.error !== 'aborted' && ev.error !== 'no-speech') {
                    setFallo(ev.error === 'not-allowed'
                        ? 'El navegador no deja usar el micrófono: dale permiso en el candado de la barra de direcciones.'
                        : `El dictado ha fallado (${ev.error}).`);
                }
            };
            r.onend = () => setOyendo(null);
            rec.current = r;
            r.start();
            setOyendo('dictado');
            return;
        }
        if (puedeGrabar) grabar();
        else setFallo('Este navegador no deja dictar: escríbelo.');
    }

    async function grabar() {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mr = new MediaRecorder(stream);
            const trozos = [];
            mr.ondataavailable = (e) => { if (e.data?.size) trozos.push(e.data); };
            mr.onstop = async () => {
                stream.getTracks().forEach(t => t.stop());
                setOyendo(null);
                const blob = new Blob(trozos, { type: mr.mimeType || 'audio/webm' });
                if (!blob.size) return;
                setPidiendo(true); setTranscribiendo(true);
                try {
                    const fd = new FormData();
                    fd.append('audio', blob, 'voz.webm');
                    const { data } = await axios.post(urlVoz, fd);
                    if (data.cupo) setCupo(data.cupo);
                    setTexto(t => (t ? `${t.trim()} ` : '') + (data.texto || ''));
                } catch (e) {
                    if (deTope(e.response?.data, 'voz')) return;
                    setFallo(e.response?.data?.error || 'No se ha podido transcribir el audio: escríbelo.');
                } finally { setPidiendo(false); setTranscribiendo(false); }
            };
            mr.stream = stream;
            grabadora.current = mr;
            mr.start();
            setOyendo('grabando');
        } catch {
            setFallo('El navegador no deja usar el micrófono: dale permiso, o escríbelo.');
        }
    }

    function parar() {
        try { rec.current?.stop?.(); } catch { /* ya parado */ }
        try { if (grabadora.current?.state === 'recording') grabadora.current.stop(); } catch { /* idem */ }
    }

    const cambia = (id, cambio) => setChat(c => c.map(m => (m.id === id ? { ...m, ...cambio } : m)));

    //: «Hecho» solo cuando ESTÁ hecho. `objetivo`: null (solo aplicar) · 'generar' · 'listo'.
    async function aplicar(msg, objetivo = null) {
        setAplicando(true); setFallo(null);
        const antes = msg.estado;
        cambia(msg.id, { estado: 'aplicando' });
        try {
            const r = (await onAplicar(msg.pasos, { generar: objetivo === 'generar', listo: objetivo === 'listo',
                                                    fase: msg.fase || null })) || {};
            cambia(msg.id, { estado: 'hecho', generar: objetivo === 'generar' && r.medido !== false,
                             pidioGenerar: !!objetivo, listo: objetivo === 'listo', resultado: r.listo || null,
                             sinMedir: r.medido === false });
            preguntaPrevia.current = null;
        } catch (e) {
            cambia(msg.id, { estado: antes });
            setFallo(e.mensaje || e.message || 'No se ha podido aplicar.');
        } finally { setAplicando(false); }
    }

    //: Una ORDEN sin nada que cambiar en el plano: generar o dejarlo listo.
    async function ordenar(objetivo, msg = null) {
        const m = msg || {
            id: nuevoId(), quien: 'ia', pasos: [], errores: [], avisos: [], seguro: true, objetivo,
            estado: 'respuesta',
            entendido: objetivo === 'listo'
                ? 'Lo genero si hace falta y le doy el visto bueno: queda listo para firmar.'
                : 'Vuelvo a escribir el .cex con lo que hay en el plano.',
        };
        if (!msg) setChat(c => [...c, m]);
        await aplicar(m, objetivo);
    }

    //: `dado`: un texto que no ha escrito la persona (el motivo de un fallo del
    //: generar), con lo que se estaba haciendo (`objetivo`).
    async function preguntar(dado = null, { objetivo: objetivoDado = null } = {}) {
        // Un clic en «Enviar» pasa el evento: eso no es un texto.
        const deVerdad = typeof dado === 'string' ? dado : null;
        const dicho = String(deVerdad ?? texto).trim();
        if (!dicho || pidiendo || aplicando) return;
        if (oyendo) parar();
        setFallo(null);
        // Lo que el servidor rechazaría igual (sin letras, demasiado largo) no
        // sale; y con un tope agotado, tampoco: se repite el aviso. El texto se
        // queda en la caja para poder acortarlo.
        if (!deVerdad) {
            const problema = problemaDeFrase(dicho);
            if (problema) { setFallo(problema); return; }
        }
        // Una orden sola («genéralo») no pasa por Claude: esa sí se hace.
        const esOrden = !deVerdad && soloOrden(dicho) && (pideGenerar(dicho) || pideListo(dicho));
        if (!esOrden && agotado?.tipo === 'texto' && (!agotado.hasta || agotado.hasta > Date.now())) {
            setFallo(agotado.texto);
            return;
        }
        const objetivoDe = (t) => (puedeListo && pideListo(t) ? 'listo' : puedeGenerar && pideGenerar(t) ? 'generar' : null);
        const orden = !deVerdad && objetivoDe(dicho) && soloOrden(dicho) ? objetivoDe(dicho) : null;
        const previa = deVerdad || orden ? null : preguntaPrevia.current;
        const pedido = previa ? `${previa.pedido} — ${dicho}` : dicho;
        const objetivo = objetivoDado || orden || previa?.objetivo || objetivoDe(pedido);
        setChat(c => [...descartar(c), ...(deVerdad ? [] : [{ id: nuevoId(), quien: 'yo', texto: dicho }])]);
        if (!deVerdad) setTexto('');
        if (orden) {
            if (ocupado) { setFallo('Espera a que acabe lo que se está haciendo y vuelve a pedírmelo.'); return; }
            preguntaPrevia.current = null;
            await ordenar(orden);
            return;
        }
        setPidiendo(true);
        try {
            const ctx = contexto();
            const resumen = resumenCompacto(ctx);
            const conPregunta = previa
                ? `LO QUE PIDIÓ: «${previa.pedido}»
TU PREGUNTA: «${previa.pregunta}»
SU RESPUESTA: ${dicho}`
                : dicho;
            let data = await postEnvolvente(urlAsistente, { texto: conPregunta, resumen },
                                            { haciendo: 'preguntar al asistente', repetible: true });
            if (data.cupo) setCupo(data.cupo);
            let v = validarOperaciones(data.operaciones, ctx);
            let coste = data.coste_usd || 0;
            // Nada de lo propuesto casa con el plano y no pregunta: UNA vuelta más.
            if (!v.pasos.length && v.errores.length && !data.pregunta) {
                data = await postEnvolvente(urlAsistente,
                    { texto: conPregunta, resumen, reintento: v.errores.join(' ') },
                    { haciendo: 'preguntar al asistente', repetible: true });
                if (data.cupo) setCupo(data.cupo);
                v = validarOperaciones(data.operaciones, ctx);
                coste += data.coste_usd || 0;
            }
            preguntaPrevia.current = data.pregunta && !v.pasos.length
                ? { pedido, pregunta: data.pregunta, objetivo } : null;
            // Lo dicho con un nombre que encaja con dos paredes: se avisa, con
            // las opciones, aunque el modelo eligiera una.
            const dudasDichas = v.pasos.length ? dudasDeParedes(dicho, ctx) : [];
            const avisos = v.pasos.length
                ? [...v.avisos, ...paredesAmbiguas(dicho, ctx.muros),
                   ...dudasDichas.map(d => `Has dicho «${d.dicho}»: puede ser ${d.opciones.map(o => o.texto).join(' o ')}. Mira que sea la que querías.`)]
                : [];
            const seguro = data.seguro !== false;
            const claro = v.pasos.length > 0 && !v.errores.length && !avisos.length && seguro && !data.pregunta;
            const ahora = claro && directo && !ocupado;
            // Para contestar con un clic: las opciones de su pregunta, o las de
            // una pared que encaja con dos.
            const duda = (v.dudas || [])[0] || dudasDichas[0] || null;
            const opciones = data.pregunta && !v.pasos.length ? opcionesDePregunta(data.pregunta, ctx)
                : duda ? duda.opciones : [];
            const msg = {
                id: nuevoId(), quien: 'ia', entendido: data.entendido, pasos: v.pasos, errores: v.errores, avisos,
                seguro, pregunta: data.pregunta, coste, modelo: data.modelo, objetivo, pedido,
                opciones, preguntaOpciones: data.pregunta && !v.pasos.length ? data.pregunta
                    : duda ? `¿Cuál es «${duda.dicho}»?` : null,
                estado: v.pasos.length ? 'propuesto' : 'respuesta',
                nota: objetivo && !ahora && v.pasos.length ? `Has pedido ${objetivo === 'listo'
                    ? 'dejarlo listo para firmar' : 'generar'}: dale a «${TEXTO_SI[objetivo]}».` : null,
            };
            setChat(c => [...c, msg]);
            if (ahora) await aplicar(msg, objetivo);
            else if (!deVerdad && objetivo && !v.pasos.length && !v.errores.length && !data.pregunta && !ocupado) {
                await ordenar(objetivo, msg);
            }
        } catch (e) {
            // Un tope: el aviso de topes (ámbar, con cuándo vuelve), y lo dicho a
            // la caja otra vez para no perderlo.
            if (deTope(e.datos, 'texto')) { if (!deVerdad) setTexto(dicho); }
            else setFallo(e.mensaje || e.message || 'No se ha podido preguntar al asistente.');
        } finally {
            setPidiendo(false);
        }
    }

    //: Contestar con un BOTÓN: la opción viaja como la respuesta a su pregunta
    //: (con lo que se había pedido delante, como si se hubiera escrito).
    async function elegirOpcion(msg, valor) {
        if (!msg?.preguntaOpciones || pidiendo || aplicando) return;
        if (!preguntaPrevia.current || msg.pasos.length) {
            preguntaPrevia.current = { pedido: msg.pedido, pregunta: msg.preguntaOpciones, objetivo: msg.objetivo };
        }
        cambia(msg.id, { estado: msg.estado === 'propuesto' ? 'no' : msg.estado, opcionElegida: valor });
        setTexto(valor);
        // El estado del texto llega en el pintado siguiente: se pasa por un
        // efecto para que `preguntar` lo lea (y la previa viaje con él).
        setEnviarYa(v => v + 1);
    }
    const [enviarYa, setEnviarYa] = useState(0);
    useEffect(() => { if (enviarYa) preguntar(); }, [enviarYa]);   // eslint-disable-line react-hooks/exhaustive-deps

    //: Las preguntas de un fallo: cada rumbo, con un clic (otro clic lo quita).
    function elegirRumbo(msg, clave, rumbo) {
        const r = { ...msg.respuestas };
        if (r[clave] === rumbo) delete r[clave]; else r[clave] = rumbo;
        cambia(msg.id, { respuestas: r, errores: [] });
    }

    //: Con los rumbos contestados: se aplican como las operaciones de siempre y
    //: se retoma lo que se estaba haciendo.
    async function seguirTrasFallo(msg, objetivo) {
        const v = validarOperaciones(operacionesDeRumbos(msg.preguntas, msg.respuestas), contexto());
        if (v.errores.length) { cambia(msg.id, { errores: v.errores }); return; }
        const conPasos = { ...msg, pasos: v.pasos };
        cambia(msg.id, { pasos: v.pasos });
        await aplicar(conPasos, objetivo);
    }

    function ir(item) {
        if (!onIr || !item) return;
        onIr(item);
        // En el móvil el asistente ocupa la pantalla: se aparta para que se vea.
        if (esMovil()) setAbierto(false);
    }

    async function deshacer(msg) {
        if (!onDeshacer) return;
        setAplicando(true); setFallo(null);
        try {
            await onDeshacer();
            cambia(msg.id, { estado: 'deshecho' });
        } catch (e) {
            setFallo(e.mensaje || e.message || 'No se ha podido deshacer.');
        } finally { setAplicando(false); }
    }

    function nueva() { setChat([]); preguntaPrevia.current = null; setFallo(null); }
    function decirNo(msg) { cambia(msg.id, { estado: 'no' }); preguntaPrevia.current = null; }

    const ocupadoTodo = pidiendo || aplicando || ocupado;
    const ultimo = chat[chat.length - 1];
    //: Lo que está haciendo, dicho: medir y escribir el .cex tardan.
    const haciendo = transcribiendo ? 'Pasando la voz a texto…' : pidiendo ? 'Mirando el plano…'
        : trabajando || (aplicando ? 'Aplicando en el plano…' : null);

    return {
        abierto, setAbierto, directo, cambiarDirecto, texto, setTexto, oyendo, pidiendo, aplicando,
        transcribiendo, fallo, chat, ultimo, ocupadoTodo, haciendo, caja, fin,
        esperaRespuesta: !!preguntaPrevia.current,
        //: Los topes: lo que queda (solo cuando queda poco) y el aviso de agotado.
        cupo, agotado, avisoCupo: agotado ? null : textoCupo(cupo),
        dictar, parar, preguntar, aplicar, elegirOpcion, elegirRumbo, seguirTrasFallo, ir, deshacer,
        nueva, decirNo,
    };
}
