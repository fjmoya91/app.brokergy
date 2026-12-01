import { useCallback, useEffect, useState } from 'react';
import { ThemeToggle } from '../../../components/ThemeToggle';
import axios from 'axios';
import { EnvolventeView } from './EnvolventeView';
import { PestanasCe3x } from '../components/PestanasCe3x';
import { buildInstalacionAddress } from '../../expedientes/utils/docGenerators';
import { EnlacesInmueble } from '../../../components/EnlacesInmueble';
import { esCeeDirecto, esOportunidad, esExt, ORIGEN, ORIGEN_DESCONOCIDO } from '../logic/apiEnvolvente';
import { abrirCarpetaLocal } from '../../../utils/carpetaLocal';
import { useAuth } from '../../../context/AuthContext';
import { quienMira } from '../logic/quienMira';
import { ceeDirectoComoExpediente } from '../logic/ceeDirecto';
import { oportunidadComoExpediente } from '../logic/oportunidad';
import { certappObraComoExpediente } from '../logic/certappObra';
import { elegirVista, tituloPestana, useVistaSencilla } from '../logic/vistaEnvolvente';
import { BarraSuperior } from '../components/sencilla/BarraSuperior';
import { Carril } from '../components/sencilla/Carril';
import { ArrowLeft, ExternalLink, FolderOpen } from 'lucide-react';
import { CONTROL_NEUTRO } from '../components/sencilla/estilo';

// ─────────────────────────────────────────────────────────────────────────────
// La envolvente en su PROPIA VENTANA (`/envolvente/:expedienteId`).
//
// POR QUÉ NO ES UN POPUP: sobre el plano se pasa un rato largo —las ventanas y
// las puertas se ponen una a una— y a mitad hace falta mirar otra cosa del
// expediente: qué dice la instalación, el teléfono del cliente, el CEE
// anterior. Con un modal, eso obliga a cerrar y perder el sitio. En una
// pestaña aparte se consulta la app al lado y aquí no se mueve nada.
//
// Es una ruta INTERNA, no pública: exige sesión igual que el expediente. Si se
// abre sin sesión, sale el login de siempre y al entrar se aterriza aquí.
//
// La monta TAMBIÉN la app de certificadores (cee.brokergy.es,
// `/obra/:id/envolvente?origen=ext`, `EnvolventeCertapp`) para la obra de un
// certificador EXTERNO: la fila se ADAPTA (`certappObraComoExpediente`) y a él
// no se le enseña nada interno de BROKERGY (`quienMira`). `volverA` lo pone
// quien la monta allí: el enlace de vuelta a SU ficha de obra.
// ─────────────────────────────────────────────────────────────────────────────

/**
 * La obra de la app de certificadores. El certificador la pide por SU ruta
 * (`/api/certapp/obras/:id`, lo ajeno es 404); un ADMIN de BROKERGY sin cuenta de
 * certificador —o mirando la obra de otro— no pasa ese guardián y entra por la
 * del admin.
 */
async function cargarObraExt(obraId, esStaff) {
    const id = encodeURIComponent(obraId);
    try {
        const { data } = await axios.get(`/api/certapp/obras/${id}`);
        if (data?.obra) return data.obra;
        throw Object.assign(new Error('La respuesta no trae la obra.'), { sinObra: true });
    } catch (e) {
        const st = e.response?.status;
        if (!esStaff || !(st === 403 || st === 404)) throw e;
        const { data } = await axios.get(`/api/certapp-admin/obras/${id}`);
        const obra = data?.obra || (data?.id ? data : null);
        if (!obra) throw e;
        return obra;
    }
}

export function EnvolventeVentana({ expedienteId, volverA = null }) {
    const [expediente, setExpediente] = useState(null);
    //: Con un `?origen=` que no se conoce no se carga NADA (`apiEnvolvente.js`):
    //: tomarlo por el CAE escribiría el trabajo en otro negocio.
    const [error, setError] = useState(() => (ORIGEN ? null
        : `Esta ventana se ha abierto con un origen que no se conoce («${ORIGEN_DESCONOCIDO}»). `
          + 'Vuelve a abrirla desde el botón CE3X de su ficha.'));
    const [aviso, setAviso] = useState(null);
    // Los apartados de CE3X y a dónde lleva cada uno. Se pintan aquí —pegados a
    // la cabecera, como en CE3X— pero lo que dicen y lo que hacen solo se sabe
    // dentro de la vista: son la ficha y el plano.
    const [barra, setBarra] = useState(null);
    const [abriendo, setAbriendo] = useState(false);
    //: La carpeta LOCAL es del equipo interno: su ruta la sirve una ruta
    //: `staffOnly` y al CERTIFICADOR no se le ofrece (le daria un 403 y ademas
    //: no es su sitio — el trabaja contra la carpeta que se le comparte).
    //: En la app de certificadores `useAuth()` lo da `EnvolventeCertapp`, con
    //: un usuario compatible: el certificador externo no es ningún rol del CRM.
    const { user } = useAuth();
    const { isStaff: esStaff, isAdmin: esAdmin, veInterno } = quienMira(user);

    // Lo que MIDE la cabecera pegajosa (cabecera + barra de apartados). Lo que
    // se pega debajo —el panel de la pared— lo lee de `--alto-cabecera` en vez
    // de llevar un número escrito: la cabecera es `flex-wrap` y en una pantalla
    // estrecha parte en dos renglones (y el logo o los botones cambian). Un
    // número fijo se descuadraba justo ahí y el panel se metía debajo de las
    // pestañas. Es un ref de función con limpieza (React 19), y por eso va
    // aquí arriba, antes de los `return` de «cargando» (regla 62).
    const [altoCabecera, setAltoCabecera] = useState(120);
    const medirCabecera = useCallback((el) => {
        if (!el || typeof ResizeObserver === 'undefined') return undefined;
        const ro = new ResizeObserver(() => {
            const h = Math.round(el.getBoundingClientRect().height);
            if (h > 0) setAltoCabecera(h);
        });
        ro.observe(el);
        return () => ro.disconnect();
    }, []);
    //: La VISTA SENCILLA (`?vista=nueva`, la de por defecto por debajo de
    //: 1024 px): otro marco para la misma vista. Por encima de los `return` de
    //: «cargando» (regla 62).
    const sencilla = useVistaSencilla();

    // El Explorador de Windows, en la carpeta de ESTE expediente: es de donde se
    // arrastra el `.cex` a CE3X y donde se sueltan las fotos. Salir de la ventana
    // a buscarla en el expediente pierde el sitio del plano, que es justo lo que
    // esta pantalla viene a evitar. Funciona en los dos negocios: cada uno tiene
    // su propia ruta, que es la que sabe donde vive su carpeta.
    const irALaCarpeta = async () => {
        setAbriendo(true);
        // La de una oportunidad se pide por su `id_oportunidad` (es lo que
        // entiende su ruta), que es además lo que lleva esta dirección.
        const base = esOportunidad ? '/api/oportunidades'
            : esCeeDirecto ? '/api/cee-directos' : '/api/expedientes';
        const r = await abrirCarpetaLocal(`${base}/${encodeURIComponent(expedienteId)}/local-path`);
        if (!r.ok) setAviso(r.error);
        setAbriendo(false);
    };

    // De qué NEGOCIO es lo dice la dirección de esta ventana (`?cee=1`), no una
    // suposición sobre la fila: son dos tablas y el mismo UUID no vale en las
    // dos, así que un id de CEE directo pedido a `/api/expedientes` es un 404 —
    // que es literalmente lo que se veía aquí.
    //
    // La fila del CEE directo se ADAPTA a la forma del expediente con la MISMA
    // función que usa el backend para componer la ficha del `.cex`: con dos
    // adaptadores, la dirección que se enseña y la que se escribe en el fichero
    // saldrían de sitios distintos.
    useEffect(() => {
        let vivo = true;
        if (!ORIGEN) return undefined;
        // La OBRA de un certificador externo (app de certificadores): un CEE
        // suelto de alcance único, adaptado con el MISMO adaptador que usa el
        // backend para componer el `.cex`.
        if (esExt) {
            cargarObraExt(expedienteId, esStaff)
                .then(obra => { if (vivo) setExpediente(certappObraComoExpediente(obra)); })
                .catch(e => {
                    if (vivo) setError(e.response?.status === 404
                        ? 'Esa obra no existe o no es tuya.'
                        : (e.response?.data?.error || 'No se ha podido abrir la obra.'));
                });
            return () => { vivo = false; };
        }
        // Una OPORTUNIDAD (se abre desde la calculadora). Si ya se aceptó, su
        // envolvente vive en el EXPEDIENTE —se le volcó al nacer— y esta ventana
        // salta allí: seguir escribiendo en la oportunidad dejaría dos
        // envolventes del mismo edificio.
        if (esOportunidad) {
            axios.get(`/api/cee-envolvente/${encodeURIComponent(expedienteId)}/oportunidad`)
                .then(({ data }) => {
                    if (!vivo) return;
                    if (data?.expediente?.id) {
                        window.location.replace(`/envolvente/${data.expediente.id}`);
                        return;
                    }
                    setExpediente(oportunidadComoExpediente(data.oportunidad,
                                                            { cliente: data.cliente }));
                })
                .catch(e => {
                    if (vivo) setError(e.response?.status === 404
                        ? 'Esa oportunidad no existe.'
                        : (e.response?.data?.error || 'No se ha podido abrir la oportunidad.'));
                });
            return () => { vivo = false; };
        }
        axios.get(esCeeDirecto
                    ? `/api/cee-directos/${expedienteId}`
                    : `/api/expedientes/${expedienteId}`)
            .then(({ data }) => {
                if (!vivo) return;
                setExpediente(esCeeDirecto ? ceeDirectoComoExpediente(data) : data);
            })
            .catch(e => {
                if (vivo) setError(e.response?.status === 404
                    ? (esCeeDirecto ? 'Ese encargo de CEE no existe.'
                                    : 'Ese expediente no existe.')
                    : (e.response?.data?.error || 'No se ha podido abrir el expediente.'));
            });
        return () => { vivo = false; };
    }, [expedienteId, esStaff]);

    // El título de la pestaña dice DE QUÉ expediente es: con dos o tres
    // abiertas, «BROKERGY» en todas no distingue ninguna.
    useEffect(() => {
        //: En la app de certificadores se deja el título que tenía (es otra app,
        //: con su nombre); en el CRM, el de siempre.
        //: En la VISTA SENCILLA, la casa: «C/ San Luis 44 · Certificado» (es lo
        //: que se reconoce entre varias pestañas, también en la de certificadores).
        const antes = document.title;
        if (expediente && sencilla) {
            document.title = tituloPestana((buildInstalacionAddress(expediente) || {}).calle,
                                           expediente.numero_expediente);
        } else if (expediente?.numero_expediente) {
            document.title = `Envolvente · ${expediente.numero_expediente}`;
        }
        return () => { document.title = esExt ? antes : 'BROKERGY · Ingeniería Energética'; };
    }, [expediente, sencilla]);

    // El icono de la pestaña, también el de CE3X: con el expediente abierto en
    // una pestaña y la envolvente en otra, el favicon es lo que las distingue
    // antes que el título, que se corta.
    useEffect(() => {
        const icono = document.querySelector("link[rel~='icon']");
        if (!icono) return;
        const antes = icono.getAttribute('href');
        icono.setAttribute('href', '/logo-ce3x.svg');
        return () => icono.setAttribute('href', antes);
    }, []);

    if (error) {
        return (
            <Centro>
                <p className="text-sm text-red-300">{error}</p>
            </Centro>
        );
    }
    if (!expediente) {
        return (
            <Centro>
                <p className="animate-pulse text-xs font-bold uppercase tracking-widest text-brand">
                    {esExt ? 'Cargando la obra…' : 'Cargando el expediente…'}
                </p>
            </Centro>
        );
    }

    // DÓNDE está el inmueble, con su referencia: de aquí salen el subtítulo y los
    // dos enlaces. Es la fuente única de la dirección de instalación, que NO es
    // el domicilio del cliente.
    const donde = buildInstalacionAddress(expediente) || {};

    // QUÉ ANCHO. La envolvente es un PLANO: a 1920 px, limitada a 1400, sobraban
    // 500 px a los lados mientras las dos plantas se apretaban en 470 px cada
    // una y sus barras de botones desbordaban. Las demás ventanas son
    // FORMULARIOS de CE3X, y a todo el ancho se leen peor (renglones de dos
    // metros, etiqueta a un lado y valor al otro): se quedan como estaban.
    // Sin barra todavía (midiendo, «Traer la envolvente») se está en la envolvente.
    const anchoPlano = !barra?.activa || barra.activa === 'envolvente';

    //: Lo que se ENLAZA desde la cabecera: la ficha de vuelta en el CRM, o la
    //: obra en la app de certificadores (nunca el CRM).
    const vuelta = esExt
        ? (volverA?.href ? { href: volverA.href, texto: volverA.texto || '← Volver a la obra' } : null)
        : { href: esOportunidad
                ? `/?op=${encodeURIComponent(expediente.id_oportunidad || expedienteId)}`
                : esCeeDirecto ? `/?tab=cee-directos&cee=${expedienteId}`
                : `/?tab=expedientes&exp=${expedienteId}`,
            texto: esOportunidad ? 'Ver la oportunidad' : esCeeDirecto ? 'Ver el encargo' : 'Ver el expediente' };
    const conCarpeta = veInterno && !esExt && (!esOportunidad || esAdmin);

    // ── Las DOS vistas, con `EnvolventeView` en el MISMO sitio del árbol ────
    // (logic/vistaEnvolvente.js). Lo que cambia de una a otra es el marco: la
    // cabecera (hijo 0) y lo que rodea al `<main>`; la vista va siempre en
    // `div[1] > main > [1]`, así que al pulsar el conmutador React NO la desmonta
    // y no se pierde nada —ni el plano, ni el deshacer, ni lo que se estaba
    // guardando— y no hace falta recargar.
    //: Lo que en la vista completa son dos bandas fijas sobre el plano va
    //: donde importa en la sencilla: junto al botón que escribe el certificado.
    const nota = !sencilla ? null : esOportunidad ? (
            <p className="rounded-lg border border-sky-500/30 bg-sky-500/10 px-3 py-2 text-[13px] leading-snug text-sky-200">
                Es todavía una oportunidad sin aceptar: lo que señales se guarda en ella y pasa al
                expediente al aceptarla.
            </p>
        ) : esExt ? (
            <p className="rounded-lg border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-[13px] leading-snug text-amber-100">
                Lo que cambies a mano en CE3X no vuelve a esta pantalla: corrígelo aquí y vuelve a
                actualizar el certificado.
            </p>
        ) : null;
    const marcoSencilla = (
        <BarraSuperior titulo={cabecera(expediente).titulo} subtitulo={cabecera(expediente).subtitulo}
                       aviso={aviso} barra={barra}
                       textoAvanzada={esExt ? 'Vista avanzada (más herramientas)' : 'Vista avanzada'}>
            {conCarpeta && (
                <button type="button" onClick={irALaCarpeta} disabled={abriendo}
                        aria-label="Abrir la carpeta local"
                        title="Abrir en el Explorador la carpeta de este expediente"
                        className={`${CONTROL_NEUTRO} shrink-0`}>
                    <FolderOpen size={16} aria-hidden="true" />
                </button>
            )}
            {!esExt && <ThemeToggle collapsed className="!h-9 !w-9 shrink-0" />}
            {vuelta && (
                <a href={vuelta.href} className={`${CONTROL_NEUTRO} shrink-0`} title={vuelta.texto}
                   aria-label={vuelta.texto.replace(/^← /, '')}>
                    {esExt ? <ArrowLeft size={16} aria-hidden="true" />
                           : <ExternalLink size={16} aria-hidden="true" />}
                    {/* `texto-menu`: en el «⋯» del móvil se lee el texto. */}
                    <span className="texto-menu hidden 2xl:inline">{vuelta.texto.replace(/^← /, '')}</span>
                </a>
            )}
        </BarraSuperior>
    );

    return (
        // `dvh`: en el móvil, el alto que se VE (sin la barra del navegador).
        <div className={sencilla ? 'flex h-[100dvh] flex-col overflow-hidden bg-bkg-base text-white'
                                 : 'min-h-screen bg-bkg-base text-white'}
             style={sencilla ? undefined : { '--alto-cabecera': `${altoCabecera}px` }}>
            {sencilla ? marcoSencilla : (<>
            {/* La cabecera y la barra de apartados van JUNTAS y pegadas arriba:
                así la barra no necesita saber lo que mide la cabecera, que es
                el número mágico que se descuadra en cuanto alguien cambia el
                logo. Lo que se pega DEBAJO de las dos lo lee de
                `--alto-cabecera`, que se mide aquí.

                ⚠️ Para que `sticky` pegue, ningún antepasado puede ser una caja
                con scroll propio: el envoltorio de `App.jsx` tenía
                `overflow-x-hidden` —que obliga a `overflow-y: auto`— y la
                cabecera y el panel de la pared se iban con la página. En esta
                ruta lleva `overflow-x-clip`, que recorta igual sin crear esa caja. */}
            <div ref={medirCabecera} className="sticky top-0 z-10">
                <header className="flex flex-wrap items-center gap-x-3 gap-y-2
                                   border-b border-white/[0.07] bg-bkg-deep/95 px-5 py-3
                                   backdrop-blur">
                    <img src="/logo-ce3x.svg" alt="CE3X" className="h-9 w-9 shrink-0" />
                    {/* El título ENCOGE (y se corta con «…») antes de que la
                        cabecera parta en dos renglones: a 1024 px (tablet
                        apaisada) «Ver el expediente» caía solo a una segunda
                        línea y la cabecera pasaba de 119 a 160 px, que se le
                        quitaban al plano. `basis-0` + `flex-1` hace que la línea
                        se reparta contando con lo mínimo del título, no con su
                        dirección entera; por debajo de ese mínimo, parte igual. */}
                    <div className="min-w-[10rem] flex-1 basis-0">
                        <h1 className="truncate text-sm font-black uppercase tracking-widest">
                            Envolvente térmica
                        </h1>
                        <p className="truncate text-[11px] text-white/40">
                            {subtitulo(expediente)}
                        </p>
                    </div>

                    {/* La referencia y sus dos enlaces, los mismos que la ficha
                        técnica de la oportunidad. Aquí se está midiendo ESTE
                        inmueble: comprobar en Catastro lo que Catastro dice de
                        él —y ver dónde cae— es parte del trabajo, y salir de la
                        ventana a buscarlo pierde el sitio del plano.

                        La referencia va seleccionable y solo en pantallas
                        anchas: en una estrecha empuja fuera los botones, que es
                        lo que de verdad se pulsa. */}
                    {/* La referencia y sus dos enlaces van en UN grupo, y el
                        `ml-auto` es del grupo y no de la referencia: ella se
                        esconde por debajo de 1536 px —en una pantalla estrecha
                        empuja fuera los botones, que es lo que de verdad se
                        pulsa— y con el margen puesto en ella, al ocultarse se
                        llevaba por delante el alineado a la derecha de TODA la
                        cabecera. */}
                    <div className="ml-auto flex items-center gap-2">
                        {donde.refCatastral && (
                            <code className="hidden shrink-0 select-all rounded-lg border
                                             border-white/10 bg-white/[0.04] px-2.5 py-2
                                             font-mono text-[11px] font-bold tracking-tight
                                             text-white/70 2xl:inline-block">
                                {donde.refCatastral}
                            </code>
                        )}
                        {/* ⚠️ `buildInstalacionAddress` devuelve un OBJETO y la
                            dirección entera es su campo `full`: pasándole el
                            objeto, Maps se abría buscando "[object Object]". */}
                        <EnlacesInmueble compacto rc={donde.refCatastral}
                                         direccion={donde.full} />
                    </div>

                    {aviso && (
                        <span className="truncate text-[11px] text-emerald-300">
                            {aviso}
                        </span>
                    )}
                    {/* El selector de tema. Esta ventana no es el
                        `DashboardLayout` —es propia—, así que no heredaba el del
                        sidebar: para ver la app en claro había que salir. Y es
                        justo aquí donde se mira el contraste, con el plano
                        delante. */}
                    {/* La de una oportunidad la sirve una ruta de ADMIN. La obra de
                        un certificador externo no tiene carpeta local (su Drive
                        es SUYO, compartido con su email). */}
                    {veInterno && !esExt && (!esOportunidad || esAdmin) && (
                        <button onClick={irALaCarpeta} disabled={abriendo}
                                title="Abrir en el Explorador la carpeta de este expediente"
                                className="shrink-0 rounded-lg border border-white/10 px-3 py-2
                                           text-[10px] font-black uppercase tracking-widest
                                           text-white/45 disabled:opacity-40
                                           hover:border-white/30 hover:text-white">
                            {abriendo ? 'Abriendo…' : '📁 Carpeta local'}
                        </button>
                    )}
                    {/* La app de certificadores va SIEMPRE en claro (estilo
                        «carta de pago», `certificadores.html`) y no monta el
                        proveedor del tema: el botón no haría nada. */}
                    {/* El CONMUTADOR a la vista sencilla (logic/vistaEnvolvente.js):
                        al momento, sin recargar ni perder nada. A cualquier ancho:
                        desde el 30/11/2026 la sencilla también se pinta en
                        tableta y móvil. */}
                    <button type="button" onClick={() => elegirVista('nueva')}
                            title="Cambiar a la vista sencilla: el plano grande, una planta cada vez y el asistente abajo"
                            className="shrink-0 rounded-lg border border-brand/40 px-3 py-2 text-[10px]
                                       font-black uppercase tracking-widest text-brand
                                       hover:border-brand hover:bg-brand/10">
                        Vista sencilla
                    </button>
                    {!esExt && <ThemeToggle collapsed className="!h-9 !w-9" />}
                    {/* En la app de certificadores, de vuelta a SU ficha de obra
                        (lo decide quien monta la ventana allí); nunca al CRM. */}
                    {esExt ? (volverA?.href && (
                        <a href={volverA.href}
                           className="shrink-0 rounded-lg border border-white/10
                                      px-3 py-2 text-[10px] font-black uppercase tracking-widest
                                      text-white/45 hover:border-white/30 hover:text-white">
                            {volverA.texto || '← Volver a la obra'}
                        </a>
                    )) : (
                    /* ⚠ El deep-link de un CEE directo es `?cee=`, no `?exp=`:
                        son dos tablas y el mismo UUID no vale en las dos, así
                        que el enlace equivocado no lleva a otro expediente —
                        no lleva a ninguno. */
                    <a href={esOportunidad
                                ? `/?op=${encodeURIComponent(expediente.id_oportunidad || expedienteId)}`
                                : esCeeDirecto
                                ? `/?tab=cee-directos&cee=${expedienteId}`
                                : `/?tab=expedientes&exp=${expedienteId}`}
                       className="shrink-0 rounded-lg border border-white/10
                                  px-3 py-2 text-[10px] font-black uppercase tracking-widest
                                  text-white/45 hover:border-white/30 hover:text-white">
                        {esOportunidad ? 'Ver la oportunidad ↗'
                            : esCeeDirecto ? 'Ver el encargo ↗' : 'Ver el expediente ↗'}
                    </a>
                    )}
                </header>
                <PestanasCe3x {...(barra || {})} />
            </div>
            </>)}

            {/* `contents` en la completa: esta caja no existe para la maqueta
                (el `<main>` queda como antes, hijo del marco); en la sencilla
                es la fila carril + lienzo. */}
            <div className={sencilla ? 'flex min-h-0 flex-1' : 'contents'}>
            {sencilla ? <Carril barra={barra} /> : null}
            <main className={sencilla ? 'min-h-0 min-w-0 flex-1 overflow-auto'
                                      : `mx-auto px-5 py-5 ${anchoPlano ? 'max-w-[1880px]' : 'max-w-[1400px]'}`}>
                {/* Qué pasa con lo que se hace aquí: sin esto, trabajar sobre una
                    oportunidad parece trabajar en el aire. En la sencilla va
                    junto a «Actualizar certificado» (`nota`). Las dos bandas se
                    excluyen: van en UN hueco, para que la vista siga en el
                    segundo. */}
                {sencilla ? null : esOportunidad ? (
                    <div className="mb-4 rounded-xl border border-sky-500/30 bg-sky-500/10
                                    px-4 py-3 text-[12px] leading-snug text-sky-200">
                        <b>Oportunidad todavía sin aceptar.</b> Todo lo que señales aquí —la
                        entrada, las ventanas, las fotos de cada pared— se guarda en la
                        oportunidad y <b>pasa al expediente al aceptarla</b>, para seguir
                        donde lo dejes. El <b>.cex</b> ya se puede generar: sale con el número
                        de la oportunidad y sin técnico, y al aceptarla se regenera desde el
                        expediente.
                    </div>
                ) : esExt ? (
                    /* La obra de un certificador externo: la envolvente es la
                       RECETA del .cex, y lo que se toque a mano en CE3X se queda
                       en el fichero (docs/conocimiento/certificadores-app). */
                    <div className="mb-4 rounded-xl border border-amber-400/30 bg-amber-400/10
                                    px-4 py-3 text-[12px] leading-snug text-amber-100">
                        <b>Lo que cambies a mano en el .cex con CE3X no vuelve a esta ventana.</b>{' '}
                        Si algo no está bien, corrígelo aquí —las paredes, las ventanas, las
                        instalaciones— y vuelve a generar el .cex: si lo corriges solo en CE3X,
                        al generarlo de nuevo desde aquí se pierde.
                    </div>
                ) : null}
                <EnvolventeView expediente={expediente} onAviso={setAviso}
                                onPestanas={setBarra} notaActualizar={nota} />
            </main>
            </div>
        </div>
    );
}

/**
 * De qué obra es esta pantalla: el expediente, el titular y DÓNDE está.
 *
 * La dirección es la que hace falta en el sitio: con dos o tres ventanas
 * abiertas, «26RES060_186 · ISAAC PLIEGO» no dice cuál es la casa que se tiene
 * delante, y es lo primero que se comprueba al llegar a una visita.
 *
 * Sale de `buildInstalacionAddress`, que es la fuente única de la dirección de
 * INSTALACIÓN en toda la app —no la del cliente, que puede ser otra (regla del
 * CIFO y del Anexo Fotográfico)—.
 */
function subtitulo(expediente) {
    const cliente = expediente.cliente?.nombre_razon_social
        || expediente.clientes?.nombre_razon_social;
    const dir = buildInstalacionAddress(expediente) || {};
    // Cuando la «calle» ya es la dirección entera (lo que guarda la simulación:
    // «CL SAN LUIS 44 13610 CAMPO DE CRIPTANA (CIUDAD REAL)»), el municipio ya
    // va dentro y repetirlo detrás solo alarga la línea.
    const yaLoLleva = dir.municipio
        && String(dir.calle || '').toUpperCase().includes(String(dir.municipio).toUpperCase());
    const sitio = [dir.calle, yaLoLleva ? null : dir.municipio].filter(Boolean).join(', ');
    return [expediente.numero_expediente, cliente, sitio].filter(Boolean).join(' · ');
}

/**
 * La barra de la VISTA SENCILLA dice primero DÓNDE (la dirección de la obra, que
 * es lo que se reconoce) y debajo «nº · titular». Mismas fuentes que `subtitulo`.
 */
function cabecera(expediente) {
    const cliente = expediente.cliente?.nombre_razon_social
        || expediente.clientes?.nombre_razon_social;
    const dir = buildInstalacionAddress(expediente) || {};
    const yaLoLleva = dir.municipio
        && String(dir.calle || '').toUpperCase().includes(String(dir.municipio).toUpperCase());
    const sitio = [dir.calle, yaLoLleva ? null : dir.municipio].filter(Boolean).join(', ');
    const numero = expediente.numero_expediente;
    return {
        titulo: sitio || numero || 'Envolvente térmica',
        subtitulo: [sitio ? numero : null, cliente].filter(Boolean).join(' · '),
    };
}

function Centro({ children }) {
    return (
        <div className="flex min-h-screen items-center justify-center bg-bkg-base">{children}</div>
    );
}

export default EnvolventeVentana;
