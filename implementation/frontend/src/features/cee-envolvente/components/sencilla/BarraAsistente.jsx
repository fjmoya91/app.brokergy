import { AlertTriangle, ArrowUp, Check, ChevronDown, Loader2, Mic, RotateCcw, Sparkles, Square, X } from 'lucide-react';
import { ejemplosPara, paredDePaso } from '../../logic/asistenteEnvolvente';
import { MAX_REINTENTOS_SOLOS } from '../../logic/arreglarGenerar';
import { puedeHablar, TEXTO_SI, useAsistenteEnvolvente } from '../../logic/useAsistenteEnvolvente';
import { codigosQueSeFueron, conComaDecimal, diccionarioNombres, textoConNombres } from '../../logic/nombresHumanos';
import { CONTROL, CONTROL_NEUTRO, CONTROL_PRINCIPAL, FLOTANTE } from './estilo';

// ─────────────────────────────────────────────────────────────────────────────
// El ASISTENTE de la vista sencilla: una barra FIJA al pie del lienzo (2026-11-30).
//
// REGLA (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md):
// caja de texto y micrófono SIEMPRE a la vista; Intro envía; la conversación se
// despliega HACIA ARRIBA sobre el lienzo en una hoja compacta y se pliega con un
// clic o con Esc sin perderla. Es el MISMO asistente que la ventana emergente de
// la vista completa: su estado es `useAsistenteEnvolvente`, y aquí solo se pinta,
// con nombres de PERSONA («Ventana 3: Fachada este → Fachada norte», el código en
// pequeño), cada paso lleva a su pared y las preguntas se contestan con botones.
// La tecla «A» enfoca la caja (el mismo evento que abría la emergente).
// ─────────────────────────────────────────────────────────────────────────────

const NOMBRE_RUMBO = { N: 'Norte', NE: 'Noreste', E: 'Este', SE: 'Sureste',
                       S: 'Sur', SO: 'Suroeste', O: 'Oeste', NO: 'Noroeste' };
const AVISO = 'text-amber-300';

//: `compacta` (MÓVIL): caja de 44 px, una pista corta y sin la tecla «A».
export function BarraAsistente({ asistente = null, onIrAPared = null, compacta = false }) {
    // Sin plano no hay asistente, pero la barra se ve (apagada): ningún hook
    // depende de eso, así que el hook se llama siempre con lo que haya.
    const props = asistente || VACIO;
    const a = useAsistenteEnvolvente(props);
    const { abierto, setAbierto, texto, setTexto, oyendo, pidiendo, aplicando, transcribiendo, fallo, chat,
            ultimo, ocupadoTodo, haciendo, caja, fin, dictar, preguntar } = a;
    const apagada = !asistente;
    const vacia = !texto.trim();
    // Los topes (solo al certificador de la app): sin peticiones de texto no se
    // manda nada; la caja sigue, y se dice que puede seguir con los botones.
    const sinTexto = a.agotado?.tipo === 'texto';
    // Lo que hay pendiente en la conversación, para avisarlo con la hoja plegada.
    const pendiente = ultimo && ultimo.quien === 'ia'
        && (ultimo.estado === 'propuesto' || ultimo.estado === 'esperando' || (ultimo.pregunta && ultimo.estado === 'respuesta'));
    const ver = abierto && !apagada && !asistente.oculto;

    const estadoCaja = oyendo === 'dictado' ? 'Te escucho… habla y pulsa el cuadrado al terminar'
        : oyendo === 'grabando' ? 'Grabando… pulsa el cuadrado al terminar'
        : transcribiendo ? 'Pasando la voz a texto…' : null;

    return (
        <div data-ayuda="asistente" className="relative z-30 shrink-0">
            {ver && (
                <Conversacion a={a} props={props} onIrAPared={asistente?.onIrAPared || onIrAPared} />
            )}
            {a.agotado && !apagada && <AvisoAgotado agotado={a.agotado} />}
            <div className={`flex min-h-[52px] items-center gap-2 border-t py-2 transition-colors ${compacta ? 'px-2' : 'px-3'} ${
                oyendo ? 'border-red-400/60 bg-red-500/[0.08]' : 'border-white/[0.07] bg-bkg-surface'}`}>
                <button type="button" onClick={() => setAbierto(v => !v)} disabled={apagada}
                        aria-label={abierto ? 'Plegar la conversación' : 'Ver la conversación'}
                        aria-expanded={abierto}
                        title={abierto ? 'Plegar (Esc)' : 'Ver la conversación'}
                        className={`${CONTROL} relative h-9 w-9 shrink-0 text-brand hover:bg-white/[0.06]`}>
                    {haciendo ? <Loader2 size={18} aria-hidden="true" className="animate-spin" />
                        : abierto ? <ChevronDown size={18} aria-hidden="true" /> : <Sparkles size={18} aria-hidden="true" />}
                    {!abierto && pendiente && (
                        <span className="absolute right-1 top-1 h-2.5 w-2.5 rounded-full border-2 border-bkg-surface bg-amber-400" />
                    )}
                </button>
                <div className="relative min-w-0 flex-1">
                    {/* `case-sensitive`: index.css pone TODO textarea en mayúsculas. */}
                    <textarea ref={caja} value={texto} rows={1} disabled={apagada || aplicando}
                              onChange={e => setTexto(e.target.value)}
                              onFocus={() => { if (!abierto) setAbierto(true); }}
                              onKeyDown={(e) => {
                                  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); preguntar(); }
                              }}
                              aria-label="Dile al asistente qué hay que cambiar"
                              //: En el móvil caben unos 200 px: un texto más largo parte
                              //: en dos líneas y la segunda asoma cortada bajo la primera.
                              placeholder={compacta
                                  ? (apagada ? 'Aún no hay plano' : sinTexto ? 'No disponible ahora'
                                      : a.esperaRespuesta ? 'Tu respuesta…' : 'Dile qué cambiar…')
                                  : apagada ? 'El asistente sale cuando el plano esté traído'
                                  : sinTexto ? 'El asistente no está disponible ahora: sigue con los botones del plano'
                                  : a.esperaRespuesta ? 'Tu respuesta…'
                                  : 'Dile qué hay que cambiar: «la fachada norte tiene 2 ventanas»'}
                              className={`case-sensitive block max-h-24 w-full resize-none rounded-lg border bg-black/20
                                          px-3 text-[13px] leading-snug text-white placeholder:text-white/40
                                          focus:outline-none disabled:opacity-50 ${compacta
                                              ? 'h-11 py-[11px] pr-3' : 'h-9 py-[7px] pr-10'} ${oyendo
                                              ? 'border-red-400/60' : 'border-white/10 focus:border-brand/60'}`} />
                    {!texto && !oyendo && !apagada && !compacta && (
                        <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border
                                        border-white/15 px-1.5 text-[12px] text-white/40">A</kbd>
                    )}
                </div>
                {estadoCaja && (
                    <span role="status" className="hidden shrink-0 items-center gap-1.5 text-[12px] text-red-300 xl:flex">
                        <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />{estadoCaja}
                    </span>
                )}
                {/* Lo que le queda hoy, con discreción y solo cuando queda poco. */}
                {a.avisoCupo && !estadoCaja && (
                    <span role="status" className="hidden shrink-0 text-[12px] text-white/50 md:inline">{a.avisoCupo}</span>
                )}
                {puedeHablar && (
                    <button type="button" onClick={dictar} disabled={apagada || pidiendo || aplicando}
                            aria-label={oyendo ? 'Parar el micrófono' : 'Decírselo de viva voz'}
                            aria-pressed={!!oyendo}
                            title={oyendo ? 'Parar' : 'Hablar'}
                            className={oyendo
                                ? `${CONTROL} h-9 w-9 shrink-0 animate-pulse border border-red-400/70 bg-red-500/20 text-red-200`
                                : `${CONTROL_NEUTRO} h-9 w-9 shrink-0 px-0`}>
                        {oyendo ? <Square size={14} aria-hidden="true" fill="currentColor" /> : <Mic size={16} aria-hidden="true" />}
                    </button>
                )}
                <button type="button" onClick={() => preguntar()} disabled={apagada || vacia || ocupadoTodo || sinTexto}
                        aria-label="Enviar" title="Enviar (Intro)"
                        className={`${CONTROL_PRINCIPAL} h-9 w-9 shrink-0 px-0`}>
                    {pidiendo ? <Loader2 size={16} aria-hidden="true" className="animate-spin" /> : <ArrowUp size={16} aria-hidden="true" />}
                </button>
            </div>
            {/* El estado del micrófono, también en pantallas estrechas y para quien lee la pantalla. */}
            {estadoCaja && (
                <p className="absolute -top-8 left-14 rounded-md bg-red-600 px-2 py-1 text-[12px] font-semibold text-white xl:hidden">
                    {estadoCaja}
                </p>
            )}
            {fallo && !ver && (
                <p className={`absolute -top-8 right-3 max-w-[70%] truncate rounded-md ${FLOTANTE} px-2 py-1 text-[12px] ${AVISO}`}>
                    {fallo}
                </p>
            )}
        </div>
    );
}

const VACIO = { urlAsistente: null, urlVoz: null, contexto: () => ({}), onAplicar: async () => ({}) };

const hora = (ms) => new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

/** Un tope ha parado al asistente: amable, en ámbar, con lo que puede hacer y cuándo vuelve. */
export function AvisoAgotado({ agotado, className = '' }) {
    return (
        <div role="status"
             className={`flex items-start gap-2 border-t border-amber-400/30 bg-amber-400/[0.08] px-3 py-1.5 text-[12px] leading-snug text-amber-200 ${className}`}>
            <AlertTriangle size={14} aria-hidden="true" className="mt-px shrink-0" />
            <span className="min-w-0">
                {agotado.texto}
                {agotado.hasta ? ` Vuelve hacia las ${hora(agotado.hasta)}.` : ''}
            </span>
        </div>
    );
}

/** La hoja de la conversación, desplegada HACIA ARRIBA sobre el lienzo. */
function Conversacion({ a, props, onIrAPared }) {
    const { setAbierto, setTexto, chat, ultimo, ocupadoTodo, haciendo, fallo, fin, caja, directo, cambiarDirecto,
            aplicar, elegirOpcion, elegirRumbo, seguirTrasFallo, ir, deshacer, nueva, decirNo } = a;
    const { puedeGenerar = true, puedeListo = false, onDeshacer = null, onIr = null, contexto } = props;
    const ctxVivo = contexto() || {};
    const ctx = !chat.length ? ctxVivo : null;
    const ejemplos = ctx ? ejemplosPara({ ...ctx, persona: true }) : [];
    // Claude contesta con los códigos (FBE1, V3): AL PINTAR se cambian por el
    // nombre de persona de este plano. Lo que viaja no cambia.
    const nuevos = chat.flatMap(m => (m.pasos || []).map(p => p.hueco?.nombre || p.nombre)).filter(Boolean);
    const dic = diccionarioNombres(ctxVivo.muros || {}, ctxVivo.nombres || null, nuevos);
    const di = (t) => textoConNombres(t, dic);
    const ponEjemplo = (f) => { setTexto(f); caja.current?.focus(); };

    return (
        <div role="dialog" aria-label="Conversación con el asistente"
             className={`${FLOTANTE} absolute bottom-full left-3 mb-2 flex max-h-[min(420px,58vh)] w-[min(600px,calc(100%-24px))] flex-col overflow-hidden`}>
            <div className="flex items-center gap-2 border-b border-white/[0.07] px-3 py-2">
                <Sparkles size={16} aria-hidden="true" className="shrink-0 text-brand" />
                <p className="min-w-0 flex-1 truncate text-[13px] font-semibold text-white/85">
                    Asistente
                    <span className="ml-2 font-normal text-white/50">
                        {haciendo || a.avisoCupo || 'corrige el plano con tus palabras, o por voz'}
                    </span>
                </p>
                {chat.length > 0 && (
                    <button type="button" onClick={nueva} className={`${CONTROL} h-8 px-2 text-[12px] text-white/60 hover:text-white`}>
                        Empezar de nuevo
                    </button>
                )}
                <button type="button" onClick={() => setAbierto(false)} aria-label="Plegar la conversación" title="Plegar (Esc)"
                        className={`${CONTROL} h-8 w-8 text-white/60 hover:text-white`}>
                    <X size={16} aria-hidden="true" />
                </button>
            </div>

            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2.5">
                {!chat.length && (
                    <div>
                        <p className="text-[13px] leading-snug text-white/65">
                            Dímelo como se lo dirías a alguien en la obra. Lo que esté claro lo hago y te dejo
                            «Deshacer»; si dudo, te pregunto. Para volver a escribir el certificado, «…y genera el CEE».
                        </p>
                        <p className="mt-2.5 text-[12px] text-white/45">Prueba con:</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                            {ejemplos.map(f => (
                                <button key={f} type="button" onClick={() => ponEjemplo(f)}
                                        className="rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-left
                                                   text-[13px] leading-snug text-white/75 hover:border-brand/50 hover:text-white">
                                    {f}
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                {chat.map(m => (m.quien === 'yo' ? (
                    <div key={m.id} className="ml-10 rounded-lg rounded-br-sm bg-brand/15 px-3 py-1.5 text-[13px] leading-snug text-white/90">
                        {m.texto}
                    </div>
                ) : m.tipo === 'incidencia' ? (
                    <Fallo key={m.id} m={m} di={di} ultima={m === ultimo} ocupado={ocupadoTodo}
                           onRumbo={(clave, r) => elegirRumbo(m, clave, r)}
                           onSeguir={(objetivo) => seguirTrasFallo(m, objetivo)}
                           onIr={onIr ? ir : null}
                           onDeshacer={onDeshacer ? () => deshacer(m) : null} />
                ) : (
                    <Respuesta key={m.id} m={m} di={di} ultima={m === ultimo} ocupado={ocupadoTodo}
                               puedeGenerar={puedeGenerar} puedeListo={puedeListo} onIrAPared={onIrAPared}
                               onSi={(objetivo) => aplicar(m, objetivo)} onNo={() => decirNo(m)}
                               onOpcion={(v) => elegirOpcion(m, v)}
                               onDeshacer={onDeshacer ? () => deshacer(m) : null} />
                )))}
                {haciendo && (
                    <p className="flex items-center gap-2 text-[13px] text-white/60" role="status">
                        <Loader2 size={14} aria-hidden="true" className="shrink-0 animate-spin text-brand" />
                        {haciendo}
                    </p>
                )}
                {fallo && <p className={`flex gap-1.5 text-[13px] leading-snug ${AVISO}`}><Aviso />{di(fallo)}</p>}
                <div ref={fin} />
            </div>

            <label className="flex cursor-pointer items-center gap-2 border-t border-white/[0.07] px-3 py-1.5 text-[12px] text-white/50">
                <input type="checkbox" checked={directo} onChange={e => cambiarDirecto(e.target.checked)}
                       className="h-3.5 w-3.5 accent-[var(--brand-primary)]" />
                Hacerlo directamente si está claro (si no, te pido el «Sí»)
            </label>
        </div>
    );
}

const Aviso = () => <AlertTriangle size={14} aria-hidden="true" className="mt-0.5 shrink-0" />;

/** Un paso, con nombres de persona y el código en pequeño; pulsarlo lleva a su pared. */
function Paso({ p, hecho, tachado, onIrAPared }) {
    const pared = paredDePaso(p);
    // UNA línea: lo que se hace con nombres de persona y números con coma; los
    // códigos (los del `.cex`), en pequeño al final.
    const persona = conComaDecimal(p.textoPersona || p.texto);
    const codigos = codigosQueSeFueron(p.texto, persona);
    const cuerpo = (
        <>
            {hecho ? <Check size={14} aria-hidden="true" className="mt-0.5 shrink-0 text-emerald-400" />
                : <span className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-white/40" />}
            <span className="min-w-0">
                {persona}
                {codigos.length > 0 && (
                    <span className="ml-1.5 whitespace-nowrap text-[12px] text-white/40" title="Código en el certificado">
                        {codigos.join(' · ')}
                    </span>
                )}
            </span>
        </>
    );
    const clase = `flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-[13px] leading-snug ${
        tachado ? 'bg-black/10 text-white/40 line-through' : 'bg-black/20 text-white/85'}`;
    return onIrAPared && pared ? (
        <li>
            <button type="button" onClick={() => onIrAPared(pared)} title="Ir a esa pared"
                    className={`${clase} hover:bg-black/30 focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand`}>
                {cuerpo}
            </button>
        </li>
    ) : <li className={clase}>{cuerpo}</li>;
}

/** Lo que contestó el asistente: qué ha entendido, los pasos, los avisos y las preguntas. */
function Respuesta({ m, di, ultima, ocupado, puedeGenerar, puedeListo, onIrAPared, onSi, onNo, onOpcion, onDeshacer }) {
    const hecho = m.estado === 'hecho';
    const tachado = m.estado === 'no' || m.estado === 'deshecho';
    const conOpciones = ultima && (m.opciones || []).length > 1 && (m.estado === 'respuesta' || m.estado === 'propuesto');
    return (
        <div className="mr-6 space-y-1.5 rounded-lg rounded-bl-sm border border-white/[0.07] bg-white/[0.03] px-3 py-2">
            {m.entendido && <p className="text-[13px] leading-snug text-white/70">{di(m.entendido)}</p>}
            {m.pasos.length > 0 && (
                <ul className="space-y-1">
                    {m.pasos.map((p, i) => <Paso key={i} p={p} hecho={hecho && !m.sinMedir} tachado={tachado} onIrAPared={onIrAPared} />)}
                </ul>
            )}
            {[...m.errores, ...m.avisos].map((e, i) => (
                <p key={i} className={`flex gap-1.5 text-[13px] leading-snug ${AVISO}`}><Aviso />{di(e)}</p>
            ))}
            {!m.seguro && m.pasos.length > 0 && m.estado === 'propuesto' && (
                <p className={`flex gap-1.5 text-[13px] leading-snug ${AVISO}`}><Aviso />Ha tenido que suponer algo: míralo bien antes de aplicarlo.</p>
            )}
            {m.pregunta && (
                <p className="rounded-md border border-amber-400/40 bg-amber-400/[0.08] px-2 py-1.5 text-[13px] leading-snug text-white/90">
                    {di(m.pregunta)}
                </p>
            )}
            {conOpciones && (
                <div className="flex flex-wrap items-center gap-1.5">
                    {!m.pregunta && m.preguntaOpciones && <span className="text-[12px] text-white/55">{di(m.preguntaOpciones)}</span>}
                    {m.opciones.map(o => (
                        <button key={o.valor} type="button" onClick={() => onOpcion(o.valor)} disabled={ocupado}
                                className={`${CONTROL_NEUTRO} h-8`}>
                            {di(o.texto)}
                        </button>
                    ))}
                </div>
            )}
            {m.nota && m.estado === 'propuesto' && <p className="text-[12px] text-white/50">{di(m.nota)}</p>}

            {m.estado === 'propuesto' && ultima && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button type="button" onClick={() => onSi(null)} disabled={ocupado} className={`${CONTROL_PRINCIPAL} h-8`}>
                        Sí, aplicar
                    </button>
                    {puedeGenerar && (
                        <button type="button" onClick={() => onSi('generar')} disabled={ocupado} className={`${CONTROL_NEUTRO} h-8`}>
                            {TEXTO_SI.generar}
                        </button>
                    )}
                    {puedeListo && (
                        <button type="button" onClick={() => onSi('listo')} disabled={ocupado} className={`${CONTROL_NEUTRO} h-8`}>
                            {TEXTO_SI.listo}
                        </button>
                    )}
                    <button type="button" onClick={onNo} disabled={ocupado} className={`${CONTROL} h-8 px-2 text-white/55 hover:text-white`}>
                        No
                    </button>
                </div>
            )}
            <EnQueHaQuedado m={m} ultima={ultima} ocupado={ocupado} onDeshacer={onDeshacer} />
            {m.estado === 'no' && m.pasos.length > 0 && <p className="text-[12px] text-white/45">No se ha aplicado.</p>}
        </div>
    );
}

/** En qué ha quedado lo aplicado: hecho, sin poder medir, o deshecho. */
function EnQueHaQuedado({ m, ultima, ocupado, onDeshacer }) {
    const hecho = m.estado === 'hecho';
    const r = m.resultado;
    return (
        <>
            {m.estado === 'aplicando' && m.objetivo === 'listo' && (
                <p className="text-[13px] text-white/55">Generando el .cex y dando el visto bueno…</p>
            )}
            {hecho && m.sinMedir && (
                <p className={`flex gap-1.5 text-[13px] leading-snug ${AVISO}`}><Aviso />
                    No se ha podido volver a medir el edificio con la zona nueva: el plano sigue con las de
                    antes{m.pidioGenerar ? ' y el .cex no se ha escrito' : ''}. Dale a «Deshacer» o vuelve a pedirlo.
                </p>
            )}
            {hecho && (
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-emerald-300">
                    {!m.sinMedir && !(m.listo && r) && (
                        <span className="inline-flex items-center gap-1"><Check size={14} aria-hidden="true" />
                            Hecho{m.generar ? '; el certificado se vuelve a escribir' : ''}.</span>
                    )}
                    {ultima && onDeshacer && m.pasos.length > 0 && (
                        <button type="button" onClick={onDeshacer} disabled={ocupado} className={`${CONTROL_NEUTRO} h-8`}>
                            <RotateCcw size={14} aria-hidden="true" />Deshacer
                        </button>
                    )}
                </div>
            )}
            {hecho && m.listo && r && (
                <p className={`flex gap-1.5 text-[13px] font-semibold leading-snug ${r.tono === 'ok'
                    ? 'text-emerald-300' : r.tono === 'error' ? 'text-red-300' : AVISO}`}>
                    {r.tono === 'ok' ? <Check size={14} aria-hidden="true" className="mt-0.5 shrink-0" /> : <Aviso />}
                    {r.texto}{r.noGenerado ? ' Te digo abajo qué hay que arreglar.' : ''}
                </p>
            )}
            {m.estado === 'deshecho' && (
                <p className="text-[13px] text-white/50">
                    Deshecho: el plano está como antes.{m.generar || m.listo ? ' El .cex ya se había escrito: vuelve a generarlo.' : ''}
                </p>
            )}
        </>
    );
}

/** El `.cex` NO ha salido (regla 188): el motivo y cómo se arregla. */
function Fallo({ m, di, ultima, ocupado, onRumbo, onSeguir, onIr, onDeshacer }) {
    const vivo = ultima && m.estado === 'esperando';
    const faltan = m.preguntas.filter(p => !m.respuestas[p.clave]).length;
    const seguir = m.objetivo === 'listo'
        ? (m.preguntas.length ? 'Sí: aplicar y dejarlo listo para firmar' : 'Ya está: dejarlo listo para firmar')
        : (m.preguntas.length ? 'Sí: aplicar y volver a generar' : 'Ya está: volver a generar');
    return (
        <div className="mr-6 space-y-2 rounded-lg rounded-bl-sm border border-amber-400/40 bg-amber-400/[0.06] px-3 py-2">
            <p className={`flex gap-1.5 text-[13px] font-semibold ${AVISO}`}><Aviso />
                No se ha podido {m.objetivo === 'listo' ? 'generar el .cex para el visto bueno' : 'generar el .cex'}
            </p>
            <p className="text-[12px] leading-snug text-white/55">{m.error}</p>
            {m.preguntas.length > 0 && (
                <div className="space-y-1.5">
                    <p className="text-[13px] leading-snug text-white/70">
                        {m.preguntas.length === 1 ? 'Esta fachada no tiene rumbo' : `Estas ${m.preguntas.length} fachadas no tienen rumbo`}:
                        dime hacia dónde da{m.preguntas.length === 1 ? '' : ' cada una'}.
                    </p>
                    {m.preguntas.map(p => (
                        <div key={p.clave} className="flex flex-wrap items-center gap-1.5 rounded-md bg-black/20 px-2 py-1.5">
                            <span className="min-w-[4.5rem] text-[13px] font-semibold text-white/85">
                                {di(p.pared)}
                                {di(p.pared) !== p.pared && <span className="ml-1.5 text-[12px] font-normal text-white/40">{p.pared}</span>}
                            </span>
                            {p.opciones.map(r => (
                                <button key={r} type="button" disabled={!vivo || ocupado} onClick={() => onRumbo(p.clave, r)}
                                        aria-pressed={m.respuestas[p.clave] === r}
                                        className={`${m.respuestas[p.clave] === r ? CONTROL_PRINCIPAL : CONTROL_NEUTRO} h-8`}>
                                    {NOMBRE_RUMBO[r] || r}
                                </button>
                            ))}
                            {onIr && p.ir && (
                                <button type="button" onClick={() => onIr({ ir: p.ir })}
                                        className="ml-auto text-[12px] text-brand underline decoration-dotted">
                                    Ver en el plano
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}
            {m.otros.length > 0 && (
                <div className="space-y-1">
                    {m.otros.map(o => (
                        <div key={o.clave} className="flex items-start gap-2 rounded-md bg-black/20 px-2 py-1.5">
                            <div className="min-w-0 flex-1">
                                <p className="text-[13px] leading-snug text-white/85">{di(o.texto)}</p>
                                {o.detalle && <p className="text-[12px] leading-snug text-white/45">{di(o.detalle)}</p>}
                            </div>
                            {onIr && o.ir && (
                                <button type="button" onClick={() => onIr(o)} className={`${CONTROL_NEUTRO} h-8`}>Ir</button>
                            )}
                        </div>
                    ))}
                </div>
            )}
            {!m.preguntas.length && !m.otros.length && (
                <p className="text-[13px] leading-snug text-white/60">
                    {m.agotado
                        ? `Ya he probado a arreglarlo solo ${MAX_REINTENTOS_SOLOS} veces y el motor sigue diciendo que no: dime con tus palabras qué hay que cambiar.`
                        : 'El plano no dice qué lo para: le pregunto al asistente cómo arreglarlo.'}
                </p>
            )}
            {m.errores.map((e, i) => <p key={i} className={`flex gap-1.5 text-[13px] leading-snug ${AVISO}`}><Aviso />{di(e)}</p>)}
            {m.pasos.length > 0 && m.estado !== 'esperando' && (
                <ul className="space-y-1">
                    {m.pasos.map((p, i) => <Paso key={i} p={p} hecho={m.estado === 'hecho'} tachado={m.estado === 'deshecho'} />)}
                </ul>
            )}
            {vivo && (m.preguntas.length > 0 || m.otros.length > 0) && (
                <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <button type="button" onClick={() => onSeguir(m.objetivo)} disabled={ocupado || faltan > 0}
                            className={`${CONTROL_PRINCIPAL} h-8`}>
                        {seguir}
                    </button>
                    {m.preguntas.length > 0 && (
                        <button type="button" onClick={() => onSeguir(null)} disabled={ocupado || faltan > 0}
                                className={`${CONTROL} h-8 px-2 text-white/55 hover:text-white`}>
                            Solo aplicar
                        </button>
                    )}
                    {faltan > 0 && <span className="text-[12px] text-white/45">{faltan === 1 ? 'Falta 1 por contestar' : `Faltan ${faltan} por contestar`}</span>}
                </div>
            )}
            <EnQueHaQuedado m={m} ultima={ultima} ocupado={ocupado} onDeshacer={onDeshacer} />
        </div>
    );
}

