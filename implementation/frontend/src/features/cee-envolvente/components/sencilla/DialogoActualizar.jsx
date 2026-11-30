import { useState } from 'react';
import { ChevronDown, CircleAlert, CircleCheckBig, ExternalLink, History, RefreshCw } from 'lucide-react';
import { CONTROL_NEUTRO, CONTROL_PRINCIPAL } from './estilo';

//: Las VERSIONES del certificado (30/11/2026, lo pidió Fran): antes de pulsar,
//: lo que cambia respecto a la versión escrita; después, «Versión N guardada»; y
//: plegado, el historial. (docs/conocimiento/envolvente-ce3x/las-versiones-del-certificado.md)

/** «Lo que cambia respecto a la versión 2», calculado en el navegador. */
function CambiosAntes({ n, cambios }) {
    if (!n || !cambios) return null;
    if (!cambios.total) {
        return (
            <p className="flex items-start gap-1.5 text-[13px] leading-snug text-white/60">
                <History size={16} aria-hidden="true" className="mt-px shrink-0" />
                No hay cambios desde la versión {n}: si actualizas, la {n + 1} saldrá igual.
            </p>
        );
    }
    return (
        <section className="flex flex-col gap-1.5">
            <h3 className="flex items-center gap-1.5 text-[13px] font-semibold text-white/85">
                <History size={16} aria-hidden="true" className="shrink-0" />
                Lo que cambia respecto a la versión {n} ({cambios.total})
            </h3>
            <ul className="flex flex-col gap-1 rounded-lg border border-sky-400/25 bg-sky-400/[0.05] p-3">
                {cambios.lineas.map((l, i) => (
                    <li key={i} className="flex gap-1.5 text-[13px] leading-snug text-white/75">
                        <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-sky-300" />
                        <span className="min-w-0">{l}</span>
                    </li>
                ))}
            </ul>
        </section>
    );
}

/** El historial, plegado: de la más nueva a la más antigua. */
function Versiones({ lista }) {
    const [abierto, setAbierto] = useState(false);
    if (!lista?.length) return null;
    const orden = [...lista].sort((a, b) => (b.n || 0) - (a.n || 0));
    return (
        <section className="flex flex-col gap-2 border-t border-white/[0.07] pt-3">
            <button type="button" onClick={() => setAbierto(v => !v)} aria-expanded={abierto}
                    className="inline-flex h-8 items-center gap-1.5 self-start rounded-lg px-1 text-[13px]
                               font-semibold text-white/70 hover:text-white
                               focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                <ChevronDown size={16} aria-hidden="true"
                             className={`transition-transform ${abierto ? 'rotate-180' : ''}`} />
                Versiones ({orden.length}) · las anteriores están en la carpeta OLD
            </button>
            {abierto && (
                <ol className="flex flex-col gap-2 pl-1">
                    {orden.map((v, i) => (
                        <li key={v.n} className="rounded-lg border border-white/10 bg-white/[0.02] p-2.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px]">
                                <span className="font-semibold text-white">Versión {v.n}</span>
                                {i === 0 && <span className="rounded bg-emerald-400/15 px-1.5 text-[12px] text-emerald-300">vigente</span>}
                                <span className="text-white/55">{cuando(v.at) || 'fecha desconocida'}{v.quien ? ` · ${v.quien}` : ''}</span>
                                {(v.link_archivado || (i === 0 && v.link_vigente)) && (
                                    <a href={v.link_archivado || v.link_vigente} target="_blank" rel="noreferrer"
                                       className="ml-auto inline-flex items-center gap-1 text-[12px] text-white/60 hover:text-white">
                                        <ExternalLink size={14} aria-hidden="true" />Abrir
                                    </a>
                                )}
                            </div>
                            {Array.isArray(v.cambios) ? (
                                v.cambios.length ? (
                                    <ul className="mt-1 flex flex-col gap-0.5">
                                        {v.cambios.map((c, k) => (
                                            <li key={k} className="text-[12px] leading-snug text-white/65">· {c}</li>
                                        ))}
                                    </ul>
                                ) : <p className="mt-1 text-[12px] text-white/50">Sin cambios respecto a la anterior.</p>
                            ) : (
                                <p className="mt-1 text-[12px] text-white/45">
                                    {v.sin_detalle || v.n > 1 ? 'No consta qué cambió.' : 'Primera versión.'}
                                </p>
                            )}
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}

// ─────────────────────────────────────────────────────────────────────────────
// «ACTUALIZAR CERTIFICADO» en la vista sencilla: lo que hay dentro de la hoja.
//
// Es el generar de siempre —las MISMAS funciones (`onGenerar` = `pedirGenerar`,
// con sus preguntas previas, su popup y su sello)— dicho para quien lo abre por
// primera vez: arriba, en una frase, qué va a pasar; la acción principal clara
// (una obra de un solo certificado, UN botón; un expediente con inicial y final,
// las dos opciones explicadas); debajo, lo que conviene mirar antes; y PLEGADO en
// «Opciones», la versión de CE3X y el tipo de edificio. Nada de «sello», «skill»,
// «_REVISAR» ni «.cex» en lo que se lee: «certificado» o «fichero para CE3X».
// (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md)
// ─────────────────────────────────────────────────────────────────────────────

const cuando = (at) => (at
    ? new Date(at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' }) : null);

/** El estado de UN certificado en palabras, de su sello (regla 139). */
function estadoEnPalabras(estado, huella) {
    const s = estado?.sello;
    if (!s) return { tono: 'text-white/55', Icono: CircleAlert, texto: 'Todavía no se ha escrito.' };
    const fecha = cuando(s.at);
    const desde = fecha ? ` Última vez: ${fecha}.` : '';
    if (estado.falta) {
        return { tono: 'text-red-300', Icono: CircleAlert,
                 texto: `Ya no está en la carpeta de la obra: hay que volver a escribirlo.${desde}` };
    }
    if (estado.tocado) {
        return { tono: 'text-amber-300', Icono: CircleAlert,
                 texto: `Alguien lo ha cambiado a mano en CE3X después de escribirlo: al actualizar se pierde ese cambio.${desde}` };
    }
    if (huella && s.huella && huella !== s.huella) {
        return { tono: 'text-amber-300', Icono: CircleAlert,
                 texto: `Hay cambios en pantalla que aún no están en el certificado.${desde}` };
    }
    return { tono: 'text-emerald-400', Icono: CircleCheckBig,
             texto: `Al día con lo que hay en pantalla.${desde}` };
}

function Estado({ estado, huella }) {
    const e = estadoEnPalabras(estado, huella);
    return (
        <p className={`flex items-start gap-1.5 text-[13px] leading-snug ${e.tono}`}>
            <e.Icono size={16} aria-hidden="true" className="mt-px shrink-0" />{e.texto}
        </p>
    );
}

/**
 * @param {object}   p
 * @param {boolean}  p.dosFases      expediente con certificado inicial y final
 * @param {object}   p.estados       `{ inicial, final }` del sello de cada uno
 * @param {string}   p.faseVista     la fase cuya huella es `huella`
 * @param {string}   p.huella        lo que hay en pantalla (para «hay cambios»)
 * @param {boolean}  p.puede         hay entrada: se puede escribir
 * @param {Function} p.onGenerar     (fase) => …  el `pedirGenerar` de siempre
 * @param {object}   [p.tocado]      `{ texto, onSi, onNo }` si el de Drive se tocó a mano
 * @param {object}   [p.guardado]    lo último escrito (`{ link, version_ce3x, reemplazado }`)
 * @param {string[]} [p.avisos]      lo que conviene mirar antes
 * @param {*}        [p.opciones]    versión de CE3X y tipo de edificio (plegado)
 * @param {*}        [p.extra]       el visto bueno de una obra de la app (si toca)
 * @param {object}   [p.cambiosAhora] lo que cambia respecto a la versión escrita
 *                                   (`cambiosEntre` de `logic/versionesCex.js`)
 * @param {object[]} [p.versiones]   el historial de la fase que se ve (`estado-cex`)
 */
export function DialogoActualizar({ dosFases, estados = {}, faseVista = 'inicial', huella = null,
                                    puede, generando, generandoFase, onGenerar, tocado = null,
                                    guardado = null, avisos = [], opciones = null, extra = null,
                                    cambiosAhora = null, versiones = [] }) {
    const [verOpciones, setVerOpciones] = useState(false);
    const versionActual = estados[faseVista]?.sello?.version || null;
    const vGuardada = guardado?.version || null;
    const yaHay = !!(estados.inicial?.sello || (dosFases && estados.final?.sello));
    const motivo = !puede ? 'Antes, pulsa en el plano la pared por la que se entra a la vivienda.' : null;

    const boton = (fase, texto, principal) => (
        <button type="button" onClick={() => onGenerar(fase)} disabled={!puede || generando}
                className={`${principal ? CONTROL_PRINCIPAL : `${CONTROL_NEUTRO} border-brand/50 text-brand`} shrink-0`}>
            <RefreshCw size={16} aria-hidden="true" className={generandoFase === fase ? 'animate-spin' : ''} />
            {generandoFase === fase ? 'Actualizando…' : texto}
        </button>
    );

    return (
        <div className="flex flex-col gap-4">
            <p className="text-[15px] leading-snug text-white">
                {yaHay ? 'Se vuelve a escribir el certificado con lo que hay en pantalla; tarda un minuto.'
                       : 'Se escribe el certificado con lo que hay en pantalla; tarda un minuto.'}
                <span className="block pt-1 text-[13px] text-white/55">
                    Se guarda en la carpeta de la obra, listo para abrirlo con CE3X y comprobarlo.
                    {versionActual
                        ? ` Será la versión ${versionActual + 1}; la ${versionActual} no se borra: queda en la carpeta OLD.`
                        : ' El anterior no se borra: se archiva.'}
                </span>
            </p>

            {tocado && (
                <div className="flex flex-col gap-2 rounded-lg border border-amber-400/40 bg-amber-400/[0.07] p-3">
                    <p className="text-[13px] leading-snug text-amber-200">{tocado.texto}</p>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={tocado.onSi} className={CONTROL_PRINCIPAL}>
                            Actualizar igualmente
                        </button>
                        <button type="button" onClick={tocado.onNo} className={CONTROL_NEUTRO}>
                            No, lo dejo como está
                        </button>
                    </div>
                </div>
            )}

            {dosFases ? (
                <div className="grid gap-3 sm:grid-cols-2">
                    {[{ fase: 'inicial', titulo: 'Certificado inicial', cual: 'Con la caldera actual, la que se va a quitar.' },
                      { fase: 'final', titulo: 'Certificado final', cual: 'Con el equipo nuevo. Se hace a partir del inicial.' }]
                        .map(o => (
                            <div key={o.fase} className="flex flex-col gap-2 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                                <p className="text-[15px] font-semibold text-white">{o.titulo}</p>
                                <p className="text-[13px] leading-snug text-white/60">{o.cual}</p>
                                <Estado estado={estados[o.fase]} huella={o.fase === faseVista ? huella : null} />
                                <div className="mt-auto pt-1">
                                    {boton(o.fase, `Actualizar el ${o.fase}`, o.fase === faseVista)}
                                </div>
                            </div>
                        ))}
                </div>
            ) : (
                <div className="flex flex-wrap items-center gap-3 rounded-xl border border-white/10 bg-white/[0.02] p-3">
                    {/* Un solo certificado es el INICIAL (como el botón de siempre). */}
                    <div className="min-w-0 flex-1">
                        <Estado estado={estados.inicial} huella={faseVista === 'inicial' ? huella : null} />
                    </div>
                    {boton('inicial', 'Actualizar certificado', true)}
                </div>
            )}
            {motivo && <p className="text-[13px] text-amber-300">{motivo}</p>}

            {!guardado && <CambiosAntes n={versionActual} cambios={cambiosAhora} />}

            {guardado && (
                <div className="flex flex-col gap-2 rounded-lg border border-emerald-400/30 bg-emerald-400/[0.06] p-3">
                    <div className="flex flex-wrap items-center gap-2">
                        <CircleCheckBig size={16} aria-hidden="true" className="shrink-0 text-emerald-400" />
                        <p className="min-w-0 flex-1 text-[13px] leading-snug text-white/80">
                            {vGuardada?.n ? <b className="text-white">Versión {vGuardada.n} guardada. </b> : 'Hecho: '}
                            el fichero para CE3X está en la carpeta de la obra
                            {vGuardada?.anterior ? ` (la versión ${vGuardada.anterior} queda en la carpeta OLD)`
                                : (guardado.reemplazado || guardado.archivado) ? ' (el anterior se ha archivado)' : ''}.
                            Ábrelo con{guardado.version_ce3x ? ` CE3X ${guardado.version_ce3x}` : ' CE3X'}, compruébalo y
                            guárdalo desde allí.
                        </p>
                        {guardado.link && (
                            <a href={guardado.link} target="_blank" rel="noreferrer" className={CONTROL_NEUTRO}>
                                <ExternalLink size={16} aria-hidden="true" />Abrir
                            </a>
                        )}
                    </div>
                    {vGuardada?.anterior && Array.isArray(vGuardada.cambios) && (
                        vGuardada.cambios.length ? (
                            <div className="pl-6">
                                <p className="text-[13px] font-semibold text-white/80">
                                    Lo que cambia respecto a la versión {vGuardada.anterior}:
                                </p>
                                <ul className="mt-1 flex flex-col gap-0.5">
                                    {vGuardada.cambios.map((c, i) => (
                                        <li key={i} className="text-[13px] leading-snug text-white/70">· {c}</li>
                                    ))}
                                </ul>
                            </div>
                        ) : (
                            <p className="pl-6 text-[13px] text-white/60">
                                Sin cambios respecto a la versión {vGuardada.anterior}.
                            </p>
                        )
                    )}
                </div>
            )}

            {extra}

            {!!avisos.length && (
                <section className="flex flex-col gap-1.5">
                    <h3 className="text-[13px] font-semibold text-white/80">
                        Lo que conviene mirar antes ({avisos.length})
                    </h3>
                    <ul className="flex flex-col gap-1 rounded-lg border border-amber-400/25 bg-amber-400/[0.05] p-3">
                        {avisos.map((a, i) => (
                            <li key={i} className="flex gap-1.5 text-[13px] leading-snug text-white/75">
                                <span aria-hidden="true" className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-amber-400" />
                                <span className="min-w-0">{a}</span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}

            <Versiones lista={versiones} />

            {opciones && (
                <section className="flex flex-col gap-2 border-t border-white/[0.07] pt-3">
                    <button type="button" onClick={() => setVerOpciones(v => !v)} aria-expanded={verOpciones}
                            className="inline-flex h-8 items-center gap-1.5 self-start rounded-lg px-1 text-[13px]
                                       font-semibold text-white/70 hover:text-white
                                       focus-visible:outline focus-visible:outline-2 focus-visible:outline-brand">
                        <ChevronDown size={16} aria-hidden="true"
                                     className={`transition-transform ${verOpciones ? 'rotate-180' : ''}`} />
                        Opciones: versión de CE3X y tipo de edificio
                    </button>
                    {verOpciones && <div className="flex flex-col gap-3 pl-1">{opciones}</div>}
                </section>
            )}
        </div>
    );
}
