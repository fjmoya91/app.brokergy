import React, { useRef, useState, useEffect, useLayoutEffect, useCallback, useMemo } from 'react';
import axios from 'axios';
import { useModal } from '../../../context/ModalContext';
import { useAuth } from '../../../context/AuthContext';
import AppConfirm from '../../../components/AppConfirm';
import { EnviarPropuestaModal } from './EnviarPropuestaModal';
import { computeCeeComparison } from '../logic/ceeComparison';
import { esPresupuestoEstimado, avisoPresupuestoEstimado, lineaPresupuestoEstimado } from '../logic/presupuestoEstimado';
import { avisarIrpfBiomasa, avisoIrpfBiomasa, lineaIrpfBiomasa } from '../logic/irpfBiomasa';
import { lecturaAPresupuesto, HUECOS_PRESUPUESTO, CAMPOS_PRESUPUESTO, huecoDe, huecoActivo } from '../logic/presupuestoLeido';
// Aviso del factor de corrección (ficha RES060FC en consulta pública): decide si
// procede ofrecerlo y redacta el párrafo. Fuente única — ver `logic/avisoFc.js`.
import { estadoFc, lineaFactorCorreccion, precioCae } from '../logic/avisoFc';
// La hoja del FACTOR MULTIPLICADOR (hoja 2): las dos cifras, calendario, requisitos.
import { fmPropuesta, textosHojaFm, acsFaltaParaFm, NOTA_ACS_SIN_FM, lineaAcsSinFm, fmEsPrincipal } from '../logic/fmPropuesta';
import { notaIrpfBono, filaBonoIrpf, filaImpuestoIrpf } from '../logic/notaIrpfBono';
// El consentimiento del IRPF de la vía del factor multiplicador (punto 12 de su
// ficha): el MISMO texto que firma el cliente en el Convenio. Solo en los FM.
import { NOTA_FM_PROPUESTA, lineaConsentimientoFm } from '../../expedientes/logic/viaFm.js';
// El aviso de que el CEE Inicial lo presentamos NOSOTROS y de que la obra no
// se factura hasta un mensaje nuevo confirmándolo. Fuente única — ver
// `logic/avisoCeeInicial.js`. Va SIEMPRE, no depende de ningún caso.
import { lineaAvisoCeeInicial, ceeAportadoUsado } from '../logic/avisoCeeInicial';
import { opcionesHibridacion, resultParaPropuesta, lineaTablaHibridacion, avisoHibridacion, mensajeHibridacion, hipotesisHibridacion, mensajeHipotesisHibridacion } from '../logic/hibridacionPropuesta';
import { comisionEurMwh, pctDeComision, lineaComisionPartner } from '../logic/comisionPartner';
import { cifrasPropuesta, costesServicio, penalizacionReforzada, PENALIZACION_REFORZADA_PCT } from '../logic/cifrasPropuesta';
// El enlace para ACEPTAR va en un mensaje aparte, después del PDF — ver
// `logic/mensajeAceptacion.js`.
import { lineaEnlaceDebajo, mensajeAceptacion, esB2B } from '../logic/mensajeAceptacion';
import { mensajeSinIrpf, propuestaSinIrpf } from '../logic/mensajeSinIrpf';
import { getRoleFlags } from '../../../utils/roleFlags';
import { postEmail } from '../../../utils/emailFallback';
// Los nombres se guardan en MAYÚSCULAS (el formulario las fuerza): en el saludo
// se escriben bien. FUENTE ÚNICA con el resto de mensajes de la app.
import { nombreSaludo } from '../../../utils/nombres.js';
import { tipoEmpresaLabel } from '../../../utils/tiposEmpresa';
// A QUIÉN de la empresa se le manda. La MISMA fuente que usan los popups del
// expediente (CIFO, RITE, solicitar lo que falta): un partner tiene comercial y
// técnico, y la propuesta es asunto COMERCIAL. Aquí solo se listaba una persona
// —la del desvío de notificaciones— y el resto de la ficha no se podía elegir.
import { instaladorContacts, defaultContactIds, conComercialDeObra } from '../../expedientes/utils/docContacts';
import { useComercialDeObraId } from '../../comisionistas/ComercialDeObra';
// Las @font-face auto-alojadas: la MISMA función que usa el CIFO, para que los
// dos documentos carguen sus tipografías por el mismo camino.
import { buildFontFaces, FUENTE_PROPUESTA } from '../../expedientes/logic/fuentesDoc';

const APP_URL = import.meta.env.VITE_APP_URL || window.location.origin;
// `datos_calculo` guarda booleanos como cadena ("false"): leído a pelo, `!!"false"` es true.
const cierto = (v) => v === true || v === 'true' || v === 1 || v === '1';

// Logo circular de Brokergy del co-branding de la portada — el mismo que usan el
// resto de documentos generados (res080Doc.js, CertificadoRes080Modal.jsx).
const BROKERGY_LOGO_PATH = '/logo-brokergy-circular.png';
// Logotipo horizontal de la cabecera de cada hoja (estilo «carta de pago»).
const BROKERGY_MARCA_PATH = '/logo_brokergy_dark.png';

// ─── La tipografía de la propuesta se sirve DESDE LA PROPIA APP ──────────────
//
// Iba con un <link> a fonts.googleapis.com. El PDF lo rasteriza Puppeteer en el
// servidor, abriendo y cerrando un Chrome en CADA documento (sin caché entre
// uno y otro), así que cada propuesta volvía a descargar Inter de Google y el
// documento dependía de que esa descarga llegase a tiempo.
//
// Cuando no llegaba, el resultado no era "parecido": el contenedor solo tiene
// fonts-liberation, y ahí `fc-match sans-serif` devuelve **Liberation MONO** —
// ninguna de las familias del respaldo (Arial, Roboto, Noto Sans…) está
// instalada. La propuesta salía ENTERA en Courier. Reproducido el 15/09/2026
// quitando el <link>: idéntico al PDF que recibió el cliente.
//
// Se auto-alojan, exactamente como ya hacía el CIFO (misma función, mismos
// nombres de fichero en /public/fonts): el contenedor las pide a
// `https://app.brokergy.es/fonts/…`, que es su propio nginx — 93 ms medidos y
// sin depender de Google.
//
// Las MISMAS caras se declaran en la vista previa del popup, fuera del nodo que
// se exporta: sin ellas el CRM solo tiene el Inter de Google y los titulares en
// Antonio salían en la letra de reserva (y el ajuste medía otra portada).
const CARAS_PROPUESTA = buildFontFaces(APP_URL, FUENTE_PROPUESTA);
const FUENTES_PROPUESTA = `<style>${CARAS_PROPUESTA}</style>`;

const baseCss = `
        .prop-wrapper {
            transform-origin: top center;
            /* Se aplicará scale mediante style inline */
        }

        /* Estilo «carta de pago» (regla 164): papel crema, tarjetas blancas, tinta
           casi negra, cifras y titulares en Antonio, UNA cifra protagonista, el
           degradado naranja → verde solo como filete y UNA palabra en lima por
           titular. Los avisos, en ámbar; nunca en rojo. */
        .prop-wrapper-inner {
            --crema: #faf9f7;
            --tinta: #141111;
            --gris: #55585f;
            --gris2: #6b6e76;
            --linea: rgba(20,17,17,.08);
            --linea2: rgba(20,17,17,.14);
            --naranja: #ffa000;
            --naranja-txt: #b33a0a;
            --verde: #b1d13e;
            --verde-txt: #4d6b0f;
            --verde-suave: rgba(177,209,62,.16);
            --lima: #c7f601;
            --filete: linear-gradient(90deg, #fca508 0%, #f5c53f 30%, #eee475 55%, #c7d54c 78%, #b5cf38 100%);
            --ambar-bg: #fff7e6;
            --ambar-borde: #f6dca4;
            --ambar-txt: #5c4100;
            --display: 'Antonio', 'Inter', Impact, sans-serif;

            color-scheme: light;
            font-family: 'Inter', ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif;
            color: var(--tinta);
            background: #d9d6d0;
            -webkit-font-smoothing: antialiased;
            line-height: 1.5;
            text-align: left;
            width: 794px; /* Ancho fijo A4 a 96 DPI */
            margin: 0 auto;
        }

        .prop-wrapper-inner * {
            box-sizing: border-box;
        }

        .prop-page {
            width: 794px; /* Cambiado de 210mm a px para escalado preciso */
            height: 1123px; /* Cambiado de 297mm a px */
            margin: 0 auto;
            background: var(--crema);
            color: var(--tinta);
            position: relative;
            overflow: hidden;
            page-break-after: always;
            break-after: page;
            box-shadow: 0 4px 40px rgba(0,0,0,0.12);
            margin-bottom: 24px;
        }

        .prop-page:first-child { margin-top: 24px; }
        .prop-page:last-child { page-break-after: avoid; break-after: avoid; }
        /* Caja de contenido de cada página. 48px = margen del diseño original. */
        .prop-pb { position: relative; padding: 0 48px; }

        /* ── Huecos elásticos de la portada ─────────────────────────────────
           La portada es una hoja A4 de altura FIJA con contenido muy variable.
           Estos son los espacios que se estiran o encogen para que el contenido
           llene la hoja exactamente (ver ajustarPortada): son MÁRGENES, así que
           al tocarlos no cambia la altura intrínseca de nada y la cuenta sale
           clavada a la primera medición. El valor de aquí es el de reposo. */
        .prop-page {
            --e-top: 12px;
            --e-h1sub: 7px;
            --e-cobrand: 10px;
            --e-kpis: 12px;
            --e-meta: 10px;
            --e-sec: 11px;
            --e-nsm: 6px;
            --e-row: 7px;
            --e-cta: 13px;
        }

        /* Lo que va en Antonio: cifras y titulares. */
        .prop-h1, .prop-h2, .prop-h3, .prop-stitle, .prop-importe, .prop-hip-v, .prop-cta h3,
        .prop-at, .prop-ej-row b, .prop-pn, .prop-dph b, .prop-cnet-v, .prop-copromo-v span, .prop-cl h4 .n {
            font-family: var(--display); font-weight: 700; letter-spacing: -0.005em;
        }
        .prop-mark { display: inline; line-height: 1.02; background: var(--lima); padding: 0 .12em; border-radius: 5px; -webkit-box-decoration-break: clone; box-decoration-break: clone; }
        .prop-card { background: #fff; border: 1px solid var(--linea); border-radius: 22px; box-shadow: 0 1px 2px rgba(20,17,17,.04), 0 8px 24px -12px rgba(20,17,17,.10); position: relative; overflow: hidden; }
        .prop-card > .f { position: absolute; top: 0; left: 0; right: 0; height: 5px; background: var(--filete); }
        .prop-eyebrow { font-size: 9.5px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--naranja-txt); }

        /* ── Filete y cabecera ──────────────────────────────────────────────── */
        .prop-filete { height: 5px; background: var(--filete); }
        .prop-halo { position: absolute; inset: 0 0 auto 0; height: 420px; pointer-events: none;
            background: radial-gradient(55% 60% at 30% 0%, rgba(255,160,0,.09), transparent 70%), radial-gradient(40% 50% at 92% 8%, rgba(199,246,1,.10), transparent 70%); }
        /* Regla 5: la cabecera es CSS Grid, no Flexbox. */
        .prop-bar { position: relative; display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 16px; padding: 16px 48px 0; }
        .prop-bar-slim { padding-top: 18px; }
        .prop-logo { height: 28px; width: auto; display: block; }
        .prop-bar-slim .prop-logo { height: 22px; }
        .prop-bar-meta { text-align: right; }
        .prop-exp { display: inline-block; font: 600 11px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: var(--tinta); background: #fff; border: 1px solid var(--linea2); border-radius: 999px; padding: 7px 11px; letter-spacing: .02em; }
        .prop-bar-fecha { font-size: 9.5px; color: var(--gris2); margin-top: 6px; line-height: 1.45; }
        .prop-bar-fecha b { color: var(--tinta); font-weight: 700; }

        /* ── Portada ────────────────────────────────────────────────────────── */
        .prop-h1 { font-size: 30px; line-height: 1.08; margin: 6px 0 0; padding: 0; color: var(--tinta); }
        .prop-h1sub { font-size: 11.5px; color: var(--gris); margin-top: var(--e-h1sub); }
        /* Foto oficial de fachada del Catastro, junto al titular. Es lo primero que
           el cliente reconoce —su casa— y de paso confirma que la referencia
           catastral con la que se ha calculado es la suya.

           La caja va ABSOLUTA y anclada arriba/abajo del bloque de texto, no como
           columna de un flex: así toma exactamente su altura sin poder aumentarla
           y la portada no crece ni un pixel. Se recorta (object-fit: cover)
           porque el Catastro devuelve fotos de proporción muy variable y una banda
           blanca al lado del titular canta más que un recorte. */
        .prop-head { position: relative; }
        .prop-head-txt { padding-right: 232px; }
        .prop-headshot { position: absolute; top: 0; right: 0; bottom: 0; width: 212px; border-radius: 18px; overflow: hidden; border: 1px solid var(--linea); background: #fff; box-shadow: 0 8px 24px -14px rgba(20,17,17,.25); }
        .prop-headshot img { width: 100%; height: 100%; object-fit: cover; display: block; }
        /* Bloque del desglose económico, separado de la ficha de datos. */
        .prop-sec { margin-top: var(--e-sec); }

        /* La cifra protagonista: la ayuda total, y a su lado de dónde sale. */
        .prop-hero { margin-top: var(--e-kpis); display: grid; grid-template-columns: 1.2fr 1fr; }
        .prop-hero.uno { grid-template-columns: 1fr; }
        .prop-hero > .f { height: 6px; }
        .prop-hero-a { padding: 16px 22px 13px; }
        .prop-importe { font-size: 60px; line-height: .95; margin: 8px 0 0; display: flex; align-items: baseline; white-space: nowrap; color: var(--tinta); }
        .prop-importe small { font-size: 29px; margin-left: 6px; }
        .prop-hero-des { margin-top: 8px; display: flex; flex-wrap: wrap; gap: 6px; }
        .prop-hero-n { margin-top: 8px; font-size: 10.5px; color: var(--gris); }
        .prop-chip { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 999px; font-size: 10px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; white-space: nowrap; }
        .prop-chip-verde { background: var(--verde-suave); color: var(--verde-txt); }
        .prop-chip-crema { background: var(--crema); color: var(--tinta); border: 1px solid var(--linea); }
        .prop-hero-b { padding: 16px 22px 10px; border-left: 1px solid var(--linea); background: linear-gradient(180deg, #fff, #fffdf8); }
        .prop-hip-v { font-size: 36px; line-height: 1; margin-top: 10px; color: var(--verde-txt); white-space: nowrap; }
        .prop-dl { margin: 0; }
        .prop-dl > div { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; padding: 7px 0; border-bottom: 1px solid var(--linea); font-size: 12px; }
        .prop-dl > div:first-child { padding-top: 2px; }
        .prop-dl > div:last-child { border-bottom: 0; }
        .prop-dl > div.pct { display: block; }
        .prop-dl > div.pct > div { display: flex; justify-content: space-between; align-items: baseline; gap: 12px; }
        .prop-dl dt { color: var(--gris); }
        .prop-dl dd { margin: 0; font-weight: 700; font-variant-numeric: tabular-nums; white-space: nowrap; }
        .prop-dl .pct dd { color: var(--verde-txt); }
        .prop-barra { height: 8px; border-radius: 99px; background: #efede9; overflow: hidden; margin: 7px 0 4px; }
        .prop-barra i { display: block; height: 100%; border-radius: 99px; background: var(--verde); }
        .prop-neta dd { font-size: 18px; font-weight: 800; }

        /* Co-branding con el instalador/prescriptor. El logo del partner va suelto
           sobre la tarjeta porque no controlamos lo que sube (PNG transparente,
           logo oscuro, logo con fondo propio). El nombre se escribe SIEMPRE: hay
           instaladores sin logo subido y el chip vacío no decía con quién se colabora. */
        .prop-cobrand { margin-top: var(--e-cobrand); padding: 8px 18px; display: flex; align-items: center; gap: 16px; }
        .prop-cobrand-logo { width: 54px; height: 54px; flex: none; border-radius: 50%; overflow: hidden; box-shadow: 0 2px 8px -2px rgba(20,17,17,.18); }
        .prop-cobrand-logo img { width: 100%; height: 100%; object-fit: contain; display: block; }
        .prop-cobrand-x { font-size: 18px; color: rgba(20,17,17,.25); flex: none; }
        .prop-cochip { width: 120px; height: 54px; flex: none; display: flex; align-items: center; justify-content: center; }
        .prop-cochip img { max-width: 120px; max-height: 54px; object-fit: contain; display: block; }
        .prop-cobrand-txt { flex: 1; min-width: 0; }
        .prop-cobrand-name { font-size: 15px; font-weight: 800; line-height: 1.2; text-transform: uppercase; letter-spacing: -0.1px; }
        .prop-cobrand-sub { font-size: 10px; color: var(--gris); margin-top: 3px; line-height: 1.45; }
        /* Sin instalador asociado la tarjeta no se queda coja: capta uno. */
        .prop-cobrand-cta { flex: 1; min-width: 0; }
        .prop-cobrand-cta .t { font-size: 12.5px; font-weight: 700; margin: 0 0 3px; }
        .prop-cobrand-cta .d { font-size: 9.5px; color: var(--gris); line-height: 1.5; margin: 0; }
        .prop-cobrand-cta .d + .d { margin-top: 3px; }
        .prop-cobrand-cta .d b { color: var(--tinta); font-weight: 700; }
        .prop-cobrand-cta a { color: var(--naranja-txt); font-weight: 600; text-decoration: none; }
        /* Bonificación de los servicios: dentro de la tarjeta del colaborador, o en
           su propia franja si no hay colaborador. */
        .prop-copromo { margin-top: 7px; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 6px 12px; border-radius: 12px; background: var(--verde-suave); }
        .prop-copromo-t { font-size: 9.5px; font-weight: 800; color: var(--verde-txt); text-transform: uppercase; letter-spacing: .08em; display: flex; align-items: center; gap: 6px; }
        .prop-copromo-d { font-size: 10px; color: var(--gris); margin-top: 1px; line-height: 1.35; }
        .prop-copromo-v { text-align: right; white-space: nowrap; line-height: 1; flex: none; }
        .prop-copromo-v s { display: block; font-size: 10px; color: var(--gris2); margin-bottom: 2px; }
        .prop-copromo-v span { font-size: 24px; color: var(--verde-txt); }
        .prop-promo { margin-top: 8px; display: flex; align-items: center; gap: 14px; padding: 10px 18px; border-radius: 18px; background: var(--verde-suave); }
        .prop-promo-txt { flex: 1; min-width: 0; }
        .prop-promo-t { font-size: 10.5px; font-weight: 800; color: var(--verde-txt); text-transform: uppercase; letter-spacing: .06em; }
        .prop-promo-d { font-size: 10px; color: var(--gris); margin-top: 2px; line-height: 1.4; }

        /* Chapa "presupuesto estimado" de la portada, junto a la cifra. */
        .prop-estbadge { margin-top: 8px; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 10px; border-radius: 999px; background: var(--ambar-bg); border: 1px solid var(--ambar-borde); color: #7a4b00; font-size: 9.5px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; }

        /* Cabecera de datos: cliente · referencia catastral · dirección */
        .prop-meta { display: grid; grid-template-columns: 1fr 1.35fr 2.4fr; gap: 18px; margin-top: var(--e-meta); padding: 0 4px; }
        .prop-meta-l { font-size: 8.5px; text-transform: uppercase; letter-spacing: .13em; color: var(--gris2); font-weight: 800; }
        .prop-meta-v { font-weight: 600; font-size: 11.5px; line-height: 1.35; margin-top: 2px; overflow-wrap: break-word; }
        .prop-meta-v.mono { font: 600 11px/1.35 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }

        /* ── Secciones numeradas ────────────────────────────────────────────── */
        .prop-stag { display: flex; align-items: center; gap: 8px; }
        .prop-sn { width: 20px; height: 20px; border-radius: 7px; background: var(--tinta); color: #fff; display: inline-grid; place-items: center; font-size: 10px; font-weight: 800; line-height: 1; flex: none; }
        .prop-st { font-size: 9.5px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--naranja-txt); }
        .prop-st.ver { color: var(--verde-txt); }
        .prop-stitle { font-size: 22px; line-height: 1.05; margin: 3px 0 0; color: var(--tinta); }
        .prop-sintro { color: var(--gris); font-size: 10.5px; margin: 2px 0 7px; line-height: 1.55; padding: 0; }

        /* ── Tabla de desglose económico ────────────────────────────────────── */
        .prop-ftable { background: #fff; border: 1px solid var(--linea); border-radius: 22px; box-shadow: 0 1px 2px rgba(20,17,17,.04), 0 8px 24px -12px rgba(20,17,17,.10); overflow: hidden; padding-top: 4px; }
        .prop-ftable-title { font-size: 9.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .1em; margin-bottom: 7px; padding-left: 4px; display: flex; align-items: center; gap: 7px; min-height: 26px; line-height: 1.2; }
        .prop-ftable-title i { width: 12px; height: 12px; border-radius: 4px; display: inline-block; flex: none; }
        .prop-fgrid { display: flex; gap: 14px; align-items: flex-start; }
        .prop-fcol { flex: 1; min-width: 0; }
        .prop-fth { display: flex; justify-content: space-between; padding: 5px 22px 4px; }
        .prop-fth span { font-size: 8.5px; font-weight: 800; letter-spacing: .13em; text-transform: uppercase; color: var(--gris2); }
        .prop-ftr { display: flex; justify-content: space-between; align-items: center; gap: 14px; padding: var(--e-row) 22px; border-top: 1px solid var(--linea); }
        .prop-fcol .prop-ftr, .prop-fcol .prop-fth, .prop-fcol .prop-ftaids, .prop-fcol .prop-ftpct, .prop-fcol .prop-ftfin { padding-left: 16px; padding-right: 16px; }
        .prop-ftr .prop-fl { font-size: 12px; color: #3b3e45; }
        .prop-ftr .prop-fl small { color: var(--gris2); font-size: 10px; }
        .prop-ftr .prop-fl small.est { color: var(--naranja-txt); font-weight: 800; }
        .prop-ftr .prop-fl small.cee { color: var(--naranja-txt); font-weight: 700; }
        .prop-ftr .prop-fl small.mas { color: var(--verde-txt); font-weight: 800; }
        .prop-ftr .prop-fl small.menos { color: var(--naranja-txt); font-weight: 800; }
        .prop-ftr .prop-fl small.irpf { color: var(--ambar-txt); font-weight: 700; }
        .prop-ftr .prop-fv { font-weight: 700; font-size: 14px; text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .prop-ftr .prop-fv.grn { color: var(--verde-txt); }
        /* Resumen dentro de la tabla. La ayuda total y el % cubierto solo se usan
           en la comparativa a dos columnas: en la propuesta de una sola opción ya
           los dice la cifra protagonista de arriba, y la tabla cierra con la
           inversión neta. */
        .prop-ftaids, .prop-ftpct, .prop-ftfin { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 8px 22px; border-top: 1px solid var(--linea); }
        .prop-ftaids, .prop-ftfin { background: var(--crema); }
        .prop-ftpct { background: var(--verde-suave); }
        .prop-ftaids .prop-fl, .prop-ftpct .prop-fl, .prop-ftfin .prop-fl { font-size: 10px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: var(--tinta); }
        .prop-ftpct .prop-fl, .prop-ftpct .prop-fv { color: var(--verde-txt); }
        .prop-ftaids .prop-fv, .prop-ftpct .prop-fv { font-size: 15px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }
        .prop-ftfin .prop-fv { font-size: 17px; font-weight: 800; white-space: nowrap; font-variant-numeric: tabular-nums; }

        /* Avisos bajo la tabla: en ámbar lo que ACOTA lo que la propuesta afirma
           (presupuesto estimado, biomasa, retirar la caldera); en verde lo que
           AÑADE una ventaja (la deducción sin coste de obra, mantener la caldera). */
        .prop-ambar { margin-top: 8px; display: grid; grid-template-columns: auto 1fr; gap: 12px; padding: 10px 14px; border-radius: 16px; background: var(--ambar-bg); border: 1px solid var(--ambar-borde); }
        .prop-ambar-ico { width: 34px; height: 34px; border-radius: 11px; display: grid; place-items: center; background: #ffe9bd; color: #7a4b00; }
        .prop-ambar h4 { margin: 1px 0 3px; padding: 0; font-size: 11.5px; font-weight: 700; color: #3d2a00; }
        .prop-ambar p { margin: 0; padding: 0; font-size: 9.5px; line-height: 1.45; color: var(--ambar-txt); }
        .prop-ambar p + p { margin-top: 3px; }
        .prop-ambar strong { color: #3d2a00; }
        .prop-ambar.ver { background: #f6f9ea; border-color: rgba(177,209,62,.45); }
        .prop-ambar.ver .prop-ambar-ico { background: var(--verde-suave); color: var(--verde-txt); }
        .prop-ambar.ver h4, .prop-ambar.ver strong { color: var(--tinta); }
        .prop-ambar.ver p { color: var(--gris); }
        .prop-nsm { margin-top: var(--e-nsm); padding: 0 4px; display: flex; flex-direction: column; gap: 1px; }
        .prop-nsm p { font-size: 8.5px; color: var(--gris2); line-height: 1.5; margin: 0; }
        .prop-nsm p b { color: var(--gris); }
        .prop-nsm p.cee { background: var(--ambar-bg); border-left: 3px solid var(--naranja); padding: 6px 10px; border-radius: 8px; color: var(--ambar-txt); margin-bottom: 3px; }
        .prop-avl { font-size: 8.5px; color: var(--gris2); margin-top: 1px; }

        /* ── Llamada a la acción (pie de portada y de condiciones) ──────────── */
        .prop-cta { position: absolute; left: 48px; right: 48px; bottom: 20px; }
        .prop-cta.legal { bottom: 26px; }
        .prop-cta .prop-card { display: grid; grid-template-columns: 1fr auto; align-items: center; gap: 6px 18px; padding: calc(var(--e-cta) + 2px) 20px calc(var(--e-cta) - 2px); }
        .prop-cta h3 { font-size: 20px; line-height: 1.05; margin: 0; padding: 0; color: var(--tinta); }
        .prop-csub { font-size: 9.5px; color: var(--gris); margin: 3px 0 0; padding: 0; }
        .prop-cta-btn { display: inline-flex; align-items: center; gap: 10px; min-height: 44px; padding: 0 16px 0 20px; border-radius: 14px; background: var(--naranja); color: #08090c; font-weight: 700; font-size: 13.5px; text-decoration: none; white-space: nowrap; box-shadow: 0 1px 0 rgba(255,255,255,.35) inset, 0 10px 22px -10px rgba(255,160,0,.75); }
        .prop-cfn { grid-column: 1 / -1; font-size: 8.5px; color: var(--gris2); margin: 0; padding-top: 7px; border-top: 1px solid var(--linea); line-height: 1.45; }
        .prop-cfn strong { color: var(--tinta); }
        .prop-cfn a { color: var(--naranja-txt); font-weight: 600; text-decoration: none; }
        .prop-legal { position: absolute; left: 0; right: 0; bottom: 8px; font-size: 8px; color: var(--gris2); text-align: center; letter-spacing: .14em; text-transform: uppercase; font-weight: 700; }

        .prop-mfoot { position: absolute; left: 48px; right: 48px; bottom: 0; padding: 9px 0 12px; display: flex; justify-content: space-between; gap: 16px; font-size: 8px; color: var(--gris2); border-top: 1px solid var(--linea); }
        .prop-mfoot a { color: inherit; text-decoration: none; }
        .prop-mfoot a.m { color: var(--naranja-txt); font-weight: 600; }

        /* ── Hojas interiores ───────────────────────────────────────────────── */
        .prop-h2 { font-size: 28px; line-height: 1.08; margin: 2px 0 4px; color: var(--tinta); }
        .prop-h3 { font-size: 23px; line-height: 1.08; margin: 3px 0 5px; color: var(--tinta); }
        .prop-sdiv { height: 1px; background: var(--linea); margin: 9px 0 8px; }
        .prop-tile { flex: none; width: 36px; height: 36px; border-radius: 12px; display: grid; place-items: center; }
        .prop-tile.crema { background: var(--crema); border: 1px solid var(--linea); color: var(--tinta); }
        .prop-tile.nar { background: rgba(255,160,0,.14); color: var(--naranja-txt); }
        .prop-tile.ver { background: var(--verde-suave); color: var(--verde-txt); }
        .prop-tile.lim { background: var(--lima); color: var(--tinta); }
        .prop-tile.s { width: 30px; height: 30px; border-radius: 10px; }
        .prop-ebox { display: grid; grid-template-columns: auto 1fr; gap: 14px; padding: 10px 18px; margin-top: 6px; }
        .prop-ebox > .f { height: 4px; }
        .prop-ebox h4 { margin: 2px 0 4px; padding: 0; font-size: 13px; font-weight: 700; }
        .prop-ebox p { margin: 0; padding: 0; font-size: 10px; color: var(--gris); line-height: 1.55; }
        .prop-ebox p + p { margin-top: 5px; }
        .prop-ebox strong { color: var(--tinta); }

        .prop-agrid { display: grid; grid-template-columns: repeat(4, 1fr); gap: 9px; margin-top: 7px; }
        .prop-ac { padding: 9px 12px; display: grid; grid-template-columns: auto 1fr; gap: 3px 10px; align-items: center; }
        .prop-ac .prop-tile { width: 32px; height: 32px; border-radius: 10px; }
        .prop-at { font-size: 16px; line-height: 1.05; }
        .prop-as { grid-column: 1 / -1; font-size: 9px; color: var(--gris); line-height: 1.4; margin-top: 5px; }

        /* IRPF: requisitos a la izquierda, ejemplo de prorrateo a la derecha */
        .prop-irpf { display: grid; grid-template-columns: 1.55fr 1fr; gap: 10px; margin-top: 7px; align-items: stretch; }
        .prop-req { padding: 12px 18px; }
        .prop-req h4 { margin: 0 0 5px; padding: 0; font-size: 10px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; }
        .prop-req p { margin: 0; padding: 0; font-size: 10px; color: var(--gris); line-height: 1.55; }
        .prop-req p + p { margin-top: 6px; padding-top: 6px; border-top: 1px solid var(--linea); }
        .prop-req strong { color: var(--tinta); }
        .prop-req a { display: inline-block; margin-top: 7px; font-size: 9.5px; font-weight: 700; color: var(--verde-txt); text-decoration: underline; text-underline-offset: 3px; text-decoration-color: rgba(77,107,15,.35); }
        .prop-ej { padding: 14px 18px; display: flex; flex-direction: column; }
        .prop-ej-t { font-size: 9.5px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; color: var(--gris2); }
        .prop-ej-rows { margin-top: 10px; display: flex; flex-direction: column; gap: 6px; }
        .prop-ej-row { display: flex; justify-content: space-between; align-items: baseline; padding: 9px 14px; border-radius: 14px; background: var(--verde-suave); }
        .prop-ej-row span { font-size: 11px; font-weight: 600; color: var(--verde-txt); }
        .prop-ej-row b { font-size: 26px; line-height: 1; color: var(--verde-txt); }
        .prop-ej-rows.varios .prop-ej-row { padding: 6px 14px; }
        .prop-ej-rows.varios .prop-ej-row b { font-size: 20px; }
        .prop-ej-n { margin: auto 0 0; padding-top: 8px; font-size: 9px; color: var(--gris2); line-height: 1.45; }

        /* Proceso en 7 pasos */
        .prop-pasos { margin-top: 7px; padding: 11px 14px 9px; }
        .prop-pasos-track { position: absolute; left: 44px; right: 44px; top: 31px; height: 4px; border-radius: 99px; background: var(--filete); }
        .prop-srow { position: relative; display: grid; grid-template-columns: repeat(7, 1fr); gap: 6px; text-align: center; }
        .prop-pn { width: 36px; height: 36px; margin: 0 auto; border-radius: 50%; background: #fff; border: 2px solid var(--tinta); display: grid; place-items: center; font-size: 15px; color: var(--tinta); line-height: 1; }
        .prop-ps:last-child .prop-pn { background: var(--lima); }
        .prop-pt { font-size: 9.5px; font-weight: 800; letter-spacing: .06em; text-transform: uppercase; margin-top: 8px; }
        .prop-pd { font-size: 9px; color: var(--gris); line-height: 1.35; margin-top: 2px; }

        /* ── Checklist de documentación ─────────────────────────────────────── */
        .prop-dcols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; align-items: start; margin-top: 18px; }
        .prop-dcol { padding: 20px; }
        .prop-dcol > .f { height: 4px; background: var(--naranja); }
        .prop-dcol.gr > .f { background: var(--verde); }
        .prop-dph { display: flex; align-items: center; gap: 8px; }
        .prop-dph b { font-size: 20px; line-height: 1; }
        .prop-dintro { font-size: 10px; color: var(--gris); margin: 7px 0 0; line-height: 1.5; }
        .prop-dgt { display: flex; align-items: center; gap: 7px; font-size: 9px; font-weight: 800; color: var(--gris); text-transform: uppercase; letter-spacing: .1em; margin: 18px 0 9px; }
        .prop-dgt svg { color: var(--naranja-txt); flex: none; }
        .prop-dcol.gr .prop-dgt svg { color: var(--verde-txt); }
        /* .prop-dlist y no .prop-dl: ese nombre es la lista de cifras de la portada. */
        .prop-dlist { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
        .prop-dlist li { font-size: 10.5px; color: #3b3e45; padding: 0 0 0 19px; position: relative; line-height: 1.45; }
        .prop-dlist li::before { content: ''; position: absolute; left: 0; top: 2px; width: 11px; height: 11px; border: 1.5px solid rgba(20,17,17,.28); border-radius: 4px; background: #fff; }
        .prop-dlist li.s { padding-left: 34px; font-size: 10px; color: var(--gris); }
        .prop-dlist li.s::before { left: 19px; top: 5px; width: 6px; height: 6px; border: 0; border-radius: 50%; background: rgba(20,17,17,.22); }
        .prop-dsend { margin-top: 20px; padding: 14px 15px; border-radius: 16px; background: var(--crema); border: 1px solid var(--linea); }
        .prop-dsend p { margin: 0; padding: 0; }
        .prop-dsend .t { margin: 0 0 4px; font-size: 11.5px; font-weight: 700; display: flex; align-items: center; gap: 7px; }
        .prop-dsend .d { font-size: 9.5px; color: var(--gris); line-height: 1.5; }
        .prop-dsend .d strong { color: var(--tinta); }
        .prop-dsend-btn { margin-top: 11px; display: flex; align-items: center; justify-content: center; gap: 9px; min-height: 42px; border-radius: 14px; background: var(--naranja); color: #08090c; font-weight: 700; font-size: 12.5px; text-decoration: none; box-shadow: 0 1px 0 rgba(255,255,255,.35) inset, 0 10px 22px -12px rgba(255,160,0,.75); }
        .prop-prueba { margin-top: 14px; display: grid; grid-template-columns: auto 1fr; gap: 14px; align-items: center; padding: 14px 18px; border-radius: 18px; background: #fff; border: 1px solid var(--linea); }
        .prop-prueba .t { margin: 0 0 3px; font-size: 12.5px; font-weight: 700; }
        .prop-prueba .d { margin: 0; font-size: 10px; color: var(--gris); line-height: 1.55; }
        .prop-prueba .d strong { color: var(--tinta); }

        /* ── Hoja del FACTOR MULTIPLICADOR (logic/fmPropuesta.js) ── */
        .prop-fmcmp { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; margin-top: 8px; }
        .prop-fmc { padding: 14px 20px 12px; }
        .prop-fmc.vig { background: var(--crema); box-shadow: none; }
        .prop-fmc .prop-importe { font-size: 42px; margin-top: 6px; }
        .prop-fmc .prop-importe small { font-size: 21px; }
        .prop-fmc .prop-importe small.pre { margin: 0 6px 0 0; }
        .prop-fmc-n { margin-top: 9px; font-size: 10px; color: var(--gris); line-height: 1.45; }
        .prop-fmc-n b { color: var(--tinta); }
        .prop-fmc-p { margin-top: 3px; font-size: 9.5px; color: var(--gris); line-height: 1.35; }
        .prop-fmc-chips { margin-top: 9px; display: flex; gap: 6px; flex-wrap: wrap; }
        .prop-fmtab { margin-top: 8px; padding: 10px 18px 6px; }
        .prop-fmtab > .f { height: 4px; }
        .prop-fmtab-h, .prop-fmtab-r { display: grid; grid-template-columns: 1.3fr 1fr 1.3fr; gap: 10px; align-items: center; }
        .prop-fmtab-h { font-size: 9px; font-weight: 800; letter-spacing: .08em; text-transform: uppercase; color: var(--gris); padding: 4px 0 8px; border-bottom: 1px solid var(--linea); }
        .prop-fmtab-h small { font-size: 8.5px; font-weight: 600; letter-spacing: 0; text-transform: none; color: var(--gris2); }
        .prop-fmtab-r { padding: 9px 0; border-bottom: 1px solid var(--linea); font-size: 12px; }
        .prop-fmtab-r:last-child { border-bottom: 0; }
        .prop-fmtab-r b { font-size: 17px; }
        .prop-fmtab-r small { color: var(--verde-txt); font-weight: 800; font-size: 10px; }
        .prop-fmnota { margin: 7px 2px 0; font-size: 9.5px; color: var(--gris2); line-height: 1.45; }
        .prop-fmh3 { font-size: 17px; margin: 12px 0 0; }
        .prop-fmcal .prop-srow { grid-template-columns: repeat(5, 1fr); }
        .prop-fmcal .prop-pasos-track { left: 70px; right: 70px; }
        .prop-fmcuando { font-size: 9.5px; font-weight: 700; color: var(--naranja-txt); margin-top: 2px; }
        /* Dos columnas que se rellenan solas: en rejilla, cada fila se estiraba a la
           tarjeta más alta y se perdían ~40 px en una hoja de alto fijo. */
        .prop-fmreq { column-count: 2; column-gap: 8px; margin-top: 7px; }
        .prop-fmreq > .prop-card { display: block; break-inside: avoid; margin-bottom: 8px; padding: 10px 14px; border-radius: 16px; }
        .prop-fmreq h5 { display: flex; align-items: center; gap: 6px; margin: 0 0 4px; padding: 0; font-size: 11px; font-weight: 700; color: var(--tinta); }
        .prop-fmreq h5 svg { color: var(--verde-txt); flex: none; }
        .prop-fmreq p { margin: 0; padding: 0; font-size: 9.5px; line-height: 1.45; color: var(--gris); }
        .prop-fm .prop-ambar { margin-top: 8px; }
        .prop-fm .prop-fmreq + .prop-ambar { margin-top: 0; }

        /* ── Cláusulas ──────────────────────────────────────────────────────── */
        .prop-cl { padding: 10px 18px; margin-top: 6px; border-radius: 18px; }
        .prop-cl h4 { margin: 0 0 4px; padding: 0; font-size: 10px; font-weight: 800; letter-spacing: .1em; text-transform: uppercase; display: flex; align-items: center; gap: 8px; }
        .prop-cl h4 .n { font-size: 15px; letter-spacing: 0; color: var(--naranja-txt); }
        .prop-cl p { margin: 0; padding: 0; font-size: 10.5px; color: var(--gris); line-height: 1.55; }
        .prop-cl p strong { color: var(--tinta); }
        .prop-cl.amb { background: var(--ambar-bg); border-color: var(--ambar-borde); box-shadow: none; }
        .prop-cl.amb h4 { color: #3d2a00; }
        .prop-cl.amb h4 .n { color: #7a4b00; }
        .prop-cl.amb p { color: var(--ambar-txt); }
        .prop-cl2 { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
        .prop-cgrid { margin-top: 9px; border: 1px solid var(--linea); border-radius: 14px; overflow: hidden; }
        .prop-crow { display: flex; justify-content: space-between; gap: 16px; padding: 5px 14px; font-size: 10.5px; border-top: 1px solid var(--linea); color: #3b3e45; }
        .prop-crow:first-child { border-top: 0; }
        .prop-crow strong { white-space: nowrap; color: var(--tinta); font-variant-numeric: tabular-nums; }
        .prop-crow.chead { background: var(--crema); font-size: 8.5px; font-weight: 800; color: var(--gris2); text-transform: uppercase; letter-spacing: .12em; padding: 6px 14px; }
        .prop-crow.cpromo { background: var(--verde-suave); color: var(--verde-txt); font-weight: 700; }
        .prop-crow.cpromo span { display: inline-flex; align-items: center; gap: 6px; }
        .prop-crow.cpromo strong { color: var(--verde-txt); }
        .prop-crow.ctot { background: var(--crema); font-weight: 700; color: var(--tinta); }
        .prop-crow.ctot span:last-child { white-space: nowrap; }
        .prop-cnet { margin-top: 7px; display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 7px 16px; border-radius: 14px; background: var(--verde-suave); }
        .prop-cnet-l { font-size: 11px; font-weight: 700; color: var(--verde-txt); }
        .prop-cnet-v { font-size: 25px; color: var(--verde-txt); line-height: 1; white-space: nowrap; }
        /* Comparativa: los dos netos en paralelo. Uno debajo del otro se comía
           la holgura que tiene esta página y desbordaba sobre el pie. */
        .prop-cnet2 { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 7px; }
        .prop-cnet2 .prop-cnet { margin-top: 0; flex-direction: column; align-items: flex-start; gap: 3px; padding: 7px 14px; }
        .prop-cnet2 .prop-cnet-l { font-size: 9.5px; }
        .prop-cnet2 .prop-cnet-v { font-size: 21px; }
        .prop-cnote { margin: 5px 0 0; font-size: 9px; color: var(--gris2); }
        .prop-pen { margin-top: 8px; display: flex; justify-content: space-between; align-items: center; padding: 8px 14px; border-radius: 12px; background: #fff; border: 1px solid var(--ambar-borde); font-size: 10.5px; font-weight: 700; color: #3d2a00; }
        .prop-pen b { font-size: 13px; white-space: nowrap; }
        .prop-pen.pr { margin-top: 5px; padding: 6px 12px; gap: 12px; }
        .prop-pen.pr span { font-weight: 600; line-height: 1.35; }
        /* Cierre de la propuesta: solo texto. Sin rúbrica, sin sello y sin nº de
           colegiado (Fran, 25/10/2026): en una oferta no se firma, una firma
           real en un PDF que se reenvía se puede copiar, y el colegiado es de
           los documentos técnicos (y certifican también otros técnicos). */
        .prop-firma { margin-top: 10px; padding: 10px 4px 0; border-top: 1px solid var(--linea); }
        .prop-firma p { font-size: 10.5px; color: var(--gris); line-height: 1.55; margin: 0; }
        .prop-firma b { display: block; font-size: 13px; font-weight: 700; margin-top: 6px; }
        .prop-firma b i { font-style: normal; font-weight: 500; color: var(--gris); }
        .prop-firma span { display: block; font-size: 10.5px; color: var(--gris); line-height: 1.4; margin-top: 1px; }

        /* ── Portada compacta ───────────────────────────────────────────────
           La portada es una página de altura FIJA cuyo contenido varía mucho:
           fotovoltaica, ITP, impuestos del CAE, un propietario o cuatro, la
           comparativa de CEE, las dos columnas de la comparativa de reforma y
           la tabla de ahorro anual. Cuando el contenido no cabe se aplica esta
           variante (ver el ajuste de la portada), que aprieta el interlineado sin tocar
           la jerarquía ni recortar información. */
        /* Último recurso, solo si estirar/encoger los huecos no basta: baja el
           reposo de cada hueco y aprieta tipografías. Hace falta para la
           comparativa a dos columnas con ahorro anual. */
        .prop-compact {
            --e-top: 8px;
            --e-h1sub: 5px;
            --e-cobrand: 7px;
            --e-kpis: 8px;
            --e-meta: 7px;
            --e-sec: 8px;
            --e-nsm: 4px;
            --e-row: 5px;
            --e-cta: 10px;
        }
        .prop-compact .prop-h1 { font-size: 26px; }
        .prop-compact .prop-h1sub { font-size: 10.5px; }
        .prop-compact .prop-head-txt { padding-right: 200px; }
        .prop-compact .prop-headshot { width: 184px; }
        .prop-compact .prop-hero-a { padding: 12px 20px 10px; }
        .prop-compact .prop-hero-b { padding: 12px 20px 8px; }
        .prop-compact .prop-importe { font-size: 50px; }
        .prop-compact .prop-importe small { font-size: 25px; }
        .prop-compact .prop-hip-v { font-size: 30px; }
        .prop-compact .prop-dl > div { padding: 5px 0; font-size: 11.5px; }
        .prop-compact .prop-neta dd { font-size: 16px; }
        .prop-compact .prop-cobrand { padding: 6px 16px; gap: 12px; }
        .prop-compact .prop-cobrand-logo { width: 44px; height: 44px; }
        .prop-compact .prop-cochip { width: 100px; height: 44px; }
        .prop-compact .prop-cochip img { max-width: 100px; max-height: 44px; }
        .prop-compact .prop-cobrand-name { font-size: 13.5px; }
        .prop-compact .prop-cobrand-sub { font-size: 9.5px; margin-top: 2px; }
        .prop-compact .prop-cobrand-cta .t { font-size: 11.5px; margin-bottom: 2px; }
        .prop-compact .prop-cobrand-cta .d { font-size: 9px; line-height: 1.4; }
        .prop-compact .prop-cobrand-cta .d + .d { margin-top: 2px; }
        .prop-compact .prop-copromo { margin-top: 5px; padding: 4px 12px; }
        .prop-compact .prop-stitle { font-size: 19px; }
        .prop-compact .prop-sintro { font-size: 10px; margin: 2px 0 5px; line-height: 1.45; }
        .prop-compact .prop-ftable-title { min-height: 20px; margin-bottom: 5px; }
        .prop-compact .prop-ftr .prop-fl { font-size: 11.5px; }
        .prop-compact .prop-ftr .prop-fv { font-size: 13.5px; }
        .prop-compact .prop-ftaids, .prop-compact .prop-ftpct, .prop-compact .prop-ftfin { padding-top: 6px; padding-bottom: 6px; }
        .prop-compact .prop-ftfin .prop-fv { font-size: 15.5px; }
        .prop-compact .prop-nsm p { font-size: 8px; line-height: 1.4; }
        .prop-compact .prop-cta h3 { font-size: 18px; }
        .prop-compact .prop-csub { font-size: 9px; }
        .prop-compact .prop-cta-btn { min-height: 40px; font-size: 13px; }
        .prop-compact .prop-cfn { padding-top: 5px; }
        /* Los recuadros de texto largo bajo la tabla (presupuesto estimado,
           biomasa, hibridación e hipótesis del IRPF) son lo que más pesa en las
           portadas que no caben: en compacto se aprietan como el resto antes de
           tener que recurrir al zoom. */
        .prop-compact .prop-ambar { margin-top: 6px; padding: 8px 12px; gap: 10px; }
        .prop-compact .prop-ambar-ico { width: 28px; height: 28px; border-radius: 9px; }
        .prop-compact .prop-ambar h4 { font-size: 10.5px; margin-bottom: 2px; }
        .prop-compact .prop-ambar p { font-size: 9px; line-height: 1.4; }

        /* En pantalla las páginas se separan 24px y llevan sombra para que se lean
           como hojas sueltas. Al imprimir (puppeteer usa media print) esos márgenes
           sobran: los 24px de la última hoja empujaban una página EN BLANCO al final
           del PDF que se envía al cliente. */
        @media print {
            .prop-page { margin: 0 !important; box-shadow: none !important; }
        }
    `;


// Iconos de trazo del documento (24×24, sin emojis: en el PDF un emoji depende de
// la fuente de color que tenga el Chrome del servidor).
const TRAZOS = {
    aviso: <><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" /></>,
    bombilla: <><path d="M9 18h6M10 21h4" /><path d="M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3z" /></>,
    regalo: <path d="M20 12v8H4v-8M2 7h20v5H2zM12 22V7M12 7H7.5a2.5 2.5 0 1 1 0-5C11 2 12 7 12 7zM12 7h4.5a2.5 2.5 0 1 0 0-5C13 2 12 7 12 7z" />,
    flecha: <path d="M5 12h14M13 6l6 6-6 6" />,
    rayo: <path d="M13 2L4 14h7l-1 8 9-12h-7z" />,
    escudo: <><path d="M12 3l7 3v6c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V6z" /><path d="M8.5 12l2.5 2.5 4.5-5" /></>,
    copa: <><path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0z" /><path d="M17 5h3a3 3 0 0 1-3 4M7 5H4a3 3 0 0 0 3 4" /></>,
    reloj: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    lapiz: <><path d="M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16z" /><path d="M13.5 6.5l4 4" /></>,
    diana: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>,
    casa: <><path d="M3 11l9-7 9 7" /><path d="M5 9.5V20h14V9.5" /></>,
    check: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    regla: <path d="M3 21L21 3M3 21h7M3 21v-7M8 16l2 2M12 12l2 2M16 8l2 2" />,
    ventana: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M12 4v16M3 12h18" /></>,
    mas: <path d="M12 5v14M5 12h14" />,
    camara: <><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></>,
    documento: <><path d="M6 3h8l4 4v14H6z" /><path d="M14 3v4h4M9 12h6M9 16h6" /></>,
    subir: <><path d="M12 16V4M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></>,
};
const Ico = ({ n, s = 18, w = 2 }) => (
    <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={w} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{TRAZOS[n]}</svg>
);

// Logo reducido e incrustado en base64. Puppeteer monta el PDF sin base URL (una
// ruta relativa no resolvería) y el original pesa decenas de KB: a tamaño de
// impresión (2×) son unos pocos, y el HTML se guarda en `html_propuesta`.
const logoReducido = async (ruta, ancho) => {
    const bmp = await createImageBitmap(await (await fetch(ruta)).blob());
    const c = document.createElement('canvas');
    c.width = ancho;
    c.height = Math.round(bmp.height * ancho / bmp.width);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
};

const formatNumber = (val) => {
    const num = typeof val === 'number' ? val : parseFloat(val);
    if (num === null || num === undefined || isNaN(num)) return '0';
    return new Intl.NumberFormat('es-ES', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 0,
        useGrouping: true
    }).format(Math.round(num));
};

// El backend guarda el presupuesto en Drive con este nombre exacto y versiona el
// anterior añadiéndole "_old" (ver POST /api/oportunidades/:id/anexos).
const BUDGET_LABEL = 'PRESUPUESTO DE LA INSTALACIÓN';

// En una reforma la obra la presupuestan partidas distintas (a menudo gremios
// distintos): la aerotermia por un lado, las placas por otro y cada mejora de
// envolvente por otro. Cada una tiene su propio hueco, y su fichero se distingue
// por el sufijo. AEROTERMIA conserva el nombre de siempre para no romper lo ya
// subido. La lista es la de logic/presupuestoLeido.js, que además dice a qué
// campo de Datos Económicos va el importe de cada hueco.
const BUDGET_SLOTS = HUECOS_PRESUPUESTO;
const budgetFileLabel = (slot) => (!slot || slot === 'AEROTERMIA') ? BUDGET_LABEL : `${BUDGET_LABEL}_${slot}`;

const stripExt = (name) => (name || '').replace(/\.[^.]+$/, '').trim();
// Devuelve el slot al que pertenece un fichero de Drive, o null si no es presupuesto.
const budgetSlotOfFileName = (name) => {
    const n = stripExt(name).toUpperCase();
    if (n === BUDGET_LABEL) return 'AEROTERMIA';
    const s = BUDGET_SLOTS.find(x => x.key !== 'AEROTERMIA' && n === `${BUDGET_LABEL}_${x.key}`);
    return s ? s.key : null;
};
const isBudgetFileName = (name) => !!budgetSlotOfFileName(name);
// Cubre tanto "…INSTALACIÓN_old" como "…INSTALACIÓN_VENTANAS_old".
const isBudgetOldFileName = (name) => {
    const n = stripExt(name).toUpperCase();
    return n.startsWith(BUDGET_LABEL) && n.endsWith('_OLD');
};

// Acuse de la lectura del presupuesto de aerotermia: qué se ha escrito en la
// oportunidad, si ha quedado guardado y lo que no se ha tocado. Va fuera del
// componente para no remontarse en cada render (la lectura tarda segundos).
// Un autoguardado sin acuse no se distingue de no guardar: por eso dice las dos cosas.
function AvisoLecturaPresupuesto({ lectura, guardado, onDeshacer, onCerrar, flotante = false }) {
    if (!lectura) return null;
    const { estado, titular, avisos = [], extras = [], destino = 'Datos Económicos', texto } = lectura;
    const tono = estado === 'hecho' ? 'border-emerald-500/30 bg-emerald-500/[0.06]'
        : estado === 'error' ? 'border-amber-500/40 bg-amber-500/[0.07]'
        : 'border-white/10 bg-white/[0.03]';
    return (
        <div className={`rounded-2xl border p-4 text-left ${tono} ${flotante ? 'shadow-2xl backdrop-blur-xl bg-bkg-surface/95' : ''}`}>
            <div className="flex items-start gap-3">
                <div className="shrink-0 mt-0.5">
                    {estado === 'leyendo' ? (
                        <div className="w-4 h-4 border-2 border-brand/20 border-t-brand rounded-full animate-spin" />
                    ) : estado === 'hecho' ? (
                        <span className="text-emerald-400 text-sm font-black">✓</span>
                    ) : estado === 'error' ? (
                        <span className="text-amber-400 text-sm font-black">⚠</span>
                    ) : (
                        <span className="text-white/40 text-sm font-black">·</span>
                    )}
                </div>
                <div className="flex-1 min-w-0">
                    <p className="text-[12px] font-bold text-white/85 leading-snug">
                        {estado === 'leyendo' ? (texto || 'Leyendo el importe del presupuesto…') : titular}
                    </p>
                    {estado === 'leyendo' && (
                        <p className="text-[11px] text-white/40 mt-1">Se escribirá en Datos Económicos → {destino} en cuanto se lea.</p>
                    )}
                    {estado === 'hecho' && extras.length > 0 && (
                        <p className="text-[11px] text-white/55 mt-1">{extras.join(' · ')}</p>
                    )}
                    {estado === 'hecho' && (
                        <p className={`text-[11px] mt-1 font-semibold ${guardado === 'error' ? 'text-amber-400' : 'text-white/45'}`}>
                            {guardado === 'guardando' ? 'Guardando en la oportunidad…'
                                : guardado === 'ok' ? 'Guardado en la oportunidad.'
                                : guardado === 'error' ? 'No se ha podido guardar: guarda la oportunidad desde la calculadora antes de enviar.'
                                : 'Leído del presupuesto adjunto.'}
                        </p>
                    )}
                    {avisos.map((a, i) => (
                        <p key={i} className="text-[11px] text-amber-300/90 mt-1 leading-snug">{a}</p>
                    ))}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    {estado === 'hecho' && onDeshacer && (
                        <button onClick={onDeshacer}
                            className="px-2.5 py-1 text-[10px] font-black uppercase tracking-wider text-white/50 hover:text-white hover:bg-white/5 rounded-lg transition-all"
                            title="Volver a los importes que había antes de leer el presupuesto">
                            Deshacer
                        </button>
                    )}
                    {estado !== 'leyendo' && onCerrar && (
                        <button onClick={onCerrar} className="p-1 text-white/25 hover:text-white transition-colors" title="Cerrar">
                            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
}

// Estado de partida del ajuste de la portada (ver `fit` dentro del componente).
const FIT_INICIAL = { pass: 0, compact: false, vars: null, reposo: null, zoom: null, zoomOk: null, zoomKo: null, listo: false };

export function ProposalModal({ isOpen, onClose, result: resultCalculo, inputs, onInputChange, onSaveRequest, onPresupuestoLeido, guardadoPresupuestoLeido }) {
    // Con hibridación y «Retirando la caldera», los financieros SIN caldera pasan a
    // ser los de la propuesta entera (tabla, indicadores, cláusula y mensaje); la
    // otra cifra se cita al lado (logic/hibridacionPropuesta.js).
    const result = useMemo(
        () => resultParaPropuesta(resultCalculo, inputs),
        [resultCalculo, inputs]
    );
    const opHibrida = useMemo(() => opcionesHibridacion(resultCalculo, inputs), [resultCalculo, inputs]);
    // Manteniendo la caldera, el bono por el criterio que defendemos y por el de la
    // potencia de la caldera: va en el recuadro y en un mensaje APARTE.
    const hipHibrida = useMemo(() => hipotesisHibridacion(resultCalculo, inputs), [resultCalculo, inputs]);
    const { showAlert, showConfirm } = useModal();
    const { user } = useAuth();
    const proposalRef = useRef(null);
    const containerRef = useRef(null);
    const page1Ref = useRef(null);
    // ── Ajuste de la portada ────────────────────────────────────────────────
    // Hoja A4 de altura FIJA con contenido muy variable (filas opcionales de la
    // tabla, co-branding, comparativa a dos columnas, ahorro anual). Se mide en
    // reposo y se reparte la diferencia entre unos pocos huecos elásticos, de
    // forma que el contenido llene la hoja exactamente: ni desborda sobre el pie
    // negro ni deja un agujero blanco encima.
    //
    // Antes esto era un interruptor "compacto" que recortaba ~226px de golpe: una
    // propuesta que se pasaba por 2px se llevaba el paquete entero y acababa con
    // 224px en blanco al final. El compacto sigue existiendo, pero solo como
    // último recurso cuando estirar/encoger no alcanza.
    //
    // `pass` cuenta las pasadas de medición y `listo` cierra el ajuste. Nunca
    // vuelve atrás, así que no hay bucle de medición. Los estilos van en el DOM,
    // de modo que el PDF y la vista web heredan exactamente la misma portada.
    //
    // `zoom` es el TERCER escalón, cuando ni los huecos ni el compacto bastan
    // (ver más abajo). Sin él la portada se rendía y el texto se quedaba debajo
    // del pie negro: medido el 28/09/2026 sobre las propuestas ya enviadas,
    // 26RES060_OP208 perdía bajo el pie TODAS sus notas y el aviso de
    // presupuesto estimado, y así le llegó al cliente en la vista web.
    const [fit, setFit] = useState(FIT_INICIAL);
    const [fontsReady, setFontsReady] = useState(false);
    const [brokergyLogo, setBrokergyLogo] = useState(`${APP_URL}${BROKERGY_LOGO_PATH}`);
    const [brokergyMarca, setBrokergyMarca] = useState(`${APP_URL}${BROKERGY_MARCA_PATH}`);
    // Foto oficial de FACHADA del Catastro (API RecuperarFotoFachada, vía proxy).
    // Muchas viviendas no la tienen registrada: el hueco no se reserva, si no llega
    // la portada queda exactamente como estaba.
    const [fachadaFoto, setFachadaFoto] = useState(null);
    // Enlace público de subida (/subir-docs/:uuid?token=) — el MISMO que se le
    // manda al cliente por WhatsApp para pedirle las fotos.
    const [uploadLink, setUploadLink] = useState(null);
    const [generating, setGenerating] = useState(false);
    const [savingToDrive, setSavingToDrive] = useState(false);
    const [copiedLink, setCopiedLink] = useState(null);   // null | 'ok' | 'registrado' | 'sin-registrar' | 'fail'
    const [registrandoEnlace, setRegistrandoEnlace] = useState(false);
    const [scale, setScale] = useState(1);
    // Zoom MANUAL, solo para la previsualización en móvil. La escala automática hace
    // que la A4 (794px) quepa en la pantalla, pero en un móvil de 375px eso es un 42%:
    // se ve la página entera y no se lee ni un número. Con esto se puede ampliar y
    // desplazar, que es como se revisa de verdad una propuesta desde el teléfono.
    const [zoomManual, setZoomManual] = useState(1);
    const [sendingEmail, setSendingEmail] = useState(false);
    const [sendingWhatsapp, setSendingWhatsapp] = useState(false);
    const [confirmConfig, setConfirmConfig] = useState(null);
    const [recipientChoice, setRecipientChoice] = useState(false);
    const [waStep, setWaStep] = useState(0);          // 0=selección, 1=preview/edición
    const [waMessages, setWaMessages] = useState({}); // { mode: texto editado }
    const [waActiveTab, setWaActiveTab] = useState(null);

    // -- ANEXOS STATE --
    const [isAnexosOpen, setIsAnexosOpen] = useState(false);
    const [anexoPosition, setAnexoPosition] = useState('after');
    const [attachments, setAttachments] = useState([]);
    const [loadingAnnexes, setLoadingAnnexes] = useState(false);
    const [isGlobalDragging, setIsGlobalDragging] = useState(false);
    // Qué hueco de presupuesto tiene el fichero encima (o null). Uno por partida.
    const [budgetDragSlot, setBudgetDragSlot] = useState(null);
    const [draggedIndex, setDraggedIndex] = useState(null);

    // Lectura del PRESUPUESTO recién adjuntado en cualquier hueco: su importe se
    // vuelca a SU campo de "Datos Económicos" (ver logic/presupuestoLeido.js).
    // Solo staff: el lector es una llamada de pago y su ruta es `staffOnly`, igual
    // que en la toma de datos.
    // { estado: 'leyendo'|'hecho'|'igual'|'error'|'deshecho', destino, titular, avisos, extras, antes, hueco }
    const [lecturaPres, setLecturaPres] = useState(null);
    // Las lecturas tardan ~10 s y se aplican desde cierres de entonces: se leen
    // inputs y adjuntos de refs. `inputsRef` se adelanta con cada parche aplicado
    // (el render que lo trae llega después), y las aplicaciones van EN COLA: dos
    // presupuestos de la reforma soltados seguidos tienen que sumarse, no pisarse.
    const parcheVivoRef = useRef(null);
    const inputsRef = useRef(inputs);
    inputsRef.current = { ...inputs, ...(parcheVivoRef.current || {}) };
    const attachmentsRef = useRef([]);
    attachmentsRef.current = attachments;
    const colaLecturasRef = useRef(Promise.resolve());
    const puedeLeerPresupuesto = !!onPresupuestoLeido && getRoleFlags(user).isStaff && !!inputs?.id_oportunidad;

    // Cargar anexos desde Drive al abrir el modal
    useEffect(() => {
        const fetchAnnexes = async () => {
            if (!isOpen || !inputs?.id_oportunidad) return;

            setLoadingAnnexes(true);
            try {
                // 1. Obtener lista de archivos en la carpeta "0. PRESUPUESTO"
                const driveFolderId = inputs?.drive_folder_id;
                const resp = await axios.get(`/api/oportunidades/${inputs.id_oportunidad || 'unknown'}/anexos${driveFolderId ? `?driveFolderId=${driveFolderId}` : ''}`);
                // El backend versiona el presupuesto anterior como "..._old.pdf" y lo deja
                // en la misma carpeta: no es un anexo, no debe entrar en la propuesta.
                const driveFiles = (resp.data || []).filter(f => f.name !== 'test.txt' && !isBudgetOldFileName(f.name));

                if (driveFiles && driveFiles.length > 0) {
                    const loadedAttachments = [];

                    for (const file of driveFiles) {
                        // 2. Descargar contenido de cada archivo
                        const fileResp = await axios.get(`/api/oportunidades/${inputs.id_oportunidad}/anexos/${file.id}`, { responseType: 'arraybuffer' });
                        const blob = new Blob([fileResp.data], { type: file.mimeType });

                        const reader = new FileReader();
                        const dataUrl = await new Promise((resolve) => {
                            reader.onloadend = () => resolve(reader.result);
                            reader.readAsDataURL(blob);
                        });

                        const isPdf = file.mimeType === 'application/pdf';
                        let finalData = [dataUrl];

                        if (isPdf) {
                            finalData = await convertPdfToImages(dataUrl);
                        }

                        // El presupuesto llega de Drive con su nombre de fichero
                        // ("PRESUPUESTO DE LA INSTALACIÓN.pdf"): hay que reconocerlo para
                        // que caiga en su slot y no en "otros anexos".
                        const budgetSlot = budgetSlotOfFileName(file.name);
                        const isBudget = !!budgetSlot;

                        loadedAttachments.push({
                            id: file.id,
                            label: isBudget ? budgetFileLabel(budgetSlot) : file.name,
                            file: { name: file.name, data: finalData, type: file.mimeType },
                            isDrive: true,
                            isBudget,
                            budgetSlot,
                            isOther: !isBudget
                        });
                    }

                    // El presupuesto va siempre el primero (portada).
                    // Presupuestos delante, y entre ellos en el orden de las partidas.
                    const ordenSlot = a => (a.isBudget ? BUDGET_SLOTS.findIndex(x => x.key === a.budgetSlot) : 99);
                    loadedAttachments.sort((a, b) => ordenSlot(a) - ordenSlot(b));
                    setAttachments(loadedAttachments);
                }
            } catch (err) {
                console.error('Error cargando anexos desde Drive:', err);
            } finally {
                setLoadingAnnexes(false);
            }
        };

        fetchAnnexes();
    }, [isOpen, inputs?.id_oportunidad]);

    const displayId = inputs?.id_oportunidad || 'Simulación';
    // Para URLs seguras y no predecibles, usamos el UUID de la base de datos si existe
    const urlId = inputs?.id_uuid || displayId;

    // Estado para cachear datos del partner al abrir el modal
    const [partnerInfo, setPartnerInfo] = useState(null);
    const [instaladorInfo, setInstaladorInfo] = useState(null);
    const [clienteInfo, setClienteInfo] = useState(null);
    // Se incrementa al cerrar la ficha de un contacto editada desde el popup de
    // envío: releer sus datos es lo que hace que el canal (email/WhatsApp) se
    // encienda solo en cuanto se rellenan, sin cerrar y volver a abrir.
    const [contactosRefresh, setContactosRefresh] = useState(0);
    // El COMERCIAL de esta obra (regla 265): la persona del partner a la que le
    // llegan sus avisos comerciales. Viene marcada en el popup de envío.
    const comercialObraId = useComercialDeObraId(inputs?.id_oportunidad, !!isOpen);
    const [recipientSelections, setRecipientSelections] = useState(new Set());
    const [emailChoice, setEmailChoice] = useState(false);
    const [enviarOpen, setEnviarOpen] = useState(false); // popup unificado de envío (homogéneo con anexos)
    const [includeCeeComp, setIncludeCeeComp] = useState(true); // incluir la comparativa CEE en PDF + mensaje
    // El FACTOR MULTIPLICADOR en la propuesta: ENCENDIDO por defecto desde el
    // 08/11/2026 (Fran, 26RES060_OP376: «a partir de ahora las propuestas deben ir
    // acompañadas del cálculo con FM»). Solo sale si procede (`estadoFc`).
    // REGLA — es UN interruptor y se decide ANTES de enviar (Fran, 11/11/2026,
    // 26RES060_OP377: «debe ser un botón previo»): «Factor M.» de la barra de la
    // vista previa. Apagado, la propuesta no dice NADA del multiplicador —ni la
    // línea de la fila del bono, ni la hoja 2, ni el mensaje aparte—, como si no
    // existiera. Se GUARDA en la oportunidad (`inputs.fm_en_propuesta`, por su ruta)
    // para que reabrirla, copiar el enlace o reenviarla no lo vuelva a poner. El
    // conmutador del popup de envío es el MISMO. Con la vía FM ya elegida
    // (`inputs.ruta_fm`) no se apaga: esa propuesta va por el FM.
    const [includeFc, setIncludeFcState] = useState(inputs?.fm_en_propuesta !== false);
    useEffect(() => {
        if (isOpen) setIncludeFcState(inputs?.fm_en_propuesta !== false);
    }, [isOpen, inputs?.fm_en_propuesta]);
    const [guardandoFm, setGuardandoFm] = useState(false);
    const setIncludeFc = useCallback(async (valor) => {
        const next = !!(typeof valor === 'function' ? valor(includeFc) : valor);
        if (next === includeFc) return;
        if (!next && cierto(inputs?.ruta_fm)) {
            showAlert('Esta oportunidad ya va por la vía del FACTOR MULTIPLICADOR («Vía de tramitación» de la calculadora): la propuesta tiene que contarlo. Para ocultarlo, vuelve antes a la vía vigente.', 'Factor multiplicador', 'warning');
            return;
        }
        const antes = includeFc;
        setIncludeFcState(next);
        if (onInputChange) onInputChange((prev) => ({ ...prev, fm_en_propuesta: next }));
        // Simulación aún sin guardar: viaja en sus inputs y se guarda con ella.
        if (!inputs?.id_oportunidad) return;
        setGuardandoFm(true);
        try {
            await axios.post(`/api/oportunidades/${encodeURIComponent(inputs.id_oportunidad)}/fm-en-propuesta`, { mostrar: next });
        } catch (err) {
            setIncludeFcState(antes);
            if (onInputChange) onInputChange((prev) => ({ ...prev, fm_en_propuesta: antes }));
            showAlert(`No se ha podido guardar: ${err.response?.data?.error || err.message}`, 'Factor multiplicador', 'error');
        } finally {
            setGuardandoFm(false);
        }
    }, [includeFc, inputs?.ruta_fm, inputs?.id_oportunidad, onInputChange, showAlert]);
    const [emailSelections, setEmailSelections] = useState(new Set());
    const [manualContact, setManualContact] = useState({ name: '', phone: '', email: '' });

    // ── Versión de la propuesta ─────────────────────────────────────────────
    // La marca va IMPRESA en el documento, no solo en el nombre del fichero: el
    // nombre del adjunto se pierde en cuanto el cliente lo abre, y dos PDFs con
    // cifras distintas encima de la mesa son indistinguibles sin ella. La v1 no
    // se marca — un documento que solo ha salido una vez no necesita disclaimer.
    const [versionInfo, setVersionInfo] = useState(null);   // { versiones, siguiente, vigente }
    useEffect(() => {
        if (!isOpen || !inputs?.id_oportunidad) { setVersionInfo(null); return; }
        let vivo = true;
        axios.get(`/api/oportunidades/${inputs.id_oportunidad}/propuesta/versiones`)
            .then(r => { if (vivo) setVersionInfo(r.data || null); })
            .catch(() => { if (vivo) setVersionInfo(null); });
        return () => { vivo = false; };
    }, [isOpen, inputs?.id_oportunidad]);

    // La que se imprimirá si se envía ahora mismo.
    const versionActual = versionInfo?.siguiente || 1;
    const marcaVersion = versionActual > 1 ? `Versión ${versionActual}` : null;


    // ── A QUIÉN nos dirigimos dentro de un partner/instalador ────────────────
    // La empresa no se saluda por su razón social ("¡Hola REFRIGERACIÓN RUIZ, SL!"):
    // se saluda al interlocutor dado de alta en `contactos_notificacion` (o al
    // contacto principal espejado en `nombre_contacto`). Es independiente del
    // toggle `contacto_notificaciones_activas`, que solo decide a qué email/tlf
    // se DIRIGEN los envíos, no cómo se llama a la persona.
    const contactoNotificacion = (p) => {
        const arr = Array.isArray(p?.contactos_notificacion) ? p.contactos_notificacion : [];
        const first = arr.find(c => (c?.nombre || '').trim());
        return (first?.nombre || p?.nombre_contacto || '').trim() || null;
    };

    // Cargar datos del partner cuando el modal se abre y hay prescriptor_id
    useEffect(() => {
        if (!isOpen) { setPartnerInfo(null); return; }
        // Varios instaladores pueden pedir la misma obra: la propuesta lleva la
        // marca (co-branding y fila PARTNER) del elegido en la calculadora.
        const partnerId = inputs?.partner_propuesta_id || inputs?.prescriptor_id;
        if (!partnerId) { setPartnerInfo(null); return; }

        axios.get(`/api/prescriptores/${partnerId}`)
            .then(res => {
                const p = res.data;
                const useContact = p.contacto_notificaciones_activas === true || p.contacto_notificaciones_activas === 'true';
                const org = p.acronimo || p.razon_social || 'Partner';
                const info = {
                    // `name` = a quién se saluda: el interlocutor si lo hay, si no la empresa.
                    name: contactoNotificacion(p) || org,
                    org,
                    phone: useContact ? (p.tlf_contacto || p.tlf) : (p.tlf || p.telefono || (Array.isArray(p.usuarios) ? p.usuarios[0]?.tlf : p.usuarios?.tlf) || null),
                    email: useContact ? (p.email_contacto || p.email) : (p.email || (Array.isArray(p.usuarios) ? p.usuarios[0]?.email : p.usuarios?.email) || null),
                    redirectionActive: useContact,
                    // Co-branding: siempre la EMPRESA, nunca el nombre del contacto
                    brand: p.acronimo || p.razon_social || null,
                    logo: p.logo_empresa || null,
                    cif: p.cif || null,
                    tipo: p.tipo_empresa || null,
                    // La ficha ENTERA: de ella salen las personas a las que se
                    // puede escribir (`instaladorContacts`). Sin esto, el popup
                    // solo conocía el contacto que resolvía el desvío.
                    ficha: p,
                };
                console.log('[PARTNER-DEBUG] Raw Data:', p);
                console.log('[PARTNER-DEBUG] Redirección activa:', useContact);
                console.log('[PARTNER-DEBUG] Final Info:', info);
                setPartnerInfo(info);
            })
            .catch(err => {
                console.warn('[PARTNER] No se pudo cargar partner por ID, intentando listado:', err.message);
                // Fallback: listar todos
                axios.get('/api/prescriptores')
                    .then(res2 => {
                        const found = res2.data?.find(p => p.id_empresa === partnerId || String(p.id_empresa) === String(partnerId));
                        if (found) {
                            const useContact = found.contacto_notificaciones_activas === true || found.contacto_notificaciones_activas === 'true';
                            setPartnerInfo({
                                name: contactoNotificacion(found) || found.acronimo || found.razon_social || 'Partner',
                                org: found.acronimo || found.razon_social || 'Partner',
                                phone: useContact ? (found.tlf_contacto || found.tlf) : (found.tlf || found.telefono || (Array.isArray(found.usuarios) ? found.usuarios[0]?.tlf : found.usuarios?.tlf) || null),
                                email: useContact ? (found.email_contacto || found.email) : (found.email || (Array.isArray(found.usuarios) ? found.usuarios[0]?.email : found.usuarios?.email) || null),
                                redirectionActive: useContact,
                                brand: found.acronimo || found.razon_social || null,
                                logo: found.logo_empresa || null,
                                cif: found.cif || null,
                                tipo: found.tipo_empresa || null,
                                ficha: found,
                            });
                            console.log('[PARTNER] Cargado desde listado:', found.acronimo || found.razon_social);
                        } else {
                            setPartnerInfo({ name: 'Partner', phone: null });
                        }
                    })
                    .catch(() => setPartnerInfo({ name: 'Partner', phone: null }));
            });
    }, [isOpen, inputs?.prescriptor_id, inputs?.partner_propuesta_id, contactosRefresh]);

    useEffect(() => {
        if (!isOpen) { setInstaladorInfo(null); return; }
        const instId = inputs?.instalador_asociado_id;
        if (!instId) { setInstaladorInfo(null); return; }
        axios.get(`/api/prescriptores/${instId}`)
            .then(res => {
                const p = res.data;
                const uc = p.contacto_notificaciones_activas === true || p.contacto_notificaciones_activas === 'true';
                setInstaladorInfo({
                    name: contactoNotificacion(p) || p.acronimo || p.razon_social || 'Instalador',
                    org: p.acronimo || p.razon_social || 'Instalador',
                    phone: uc ? (p.tlf_contacto || p.tlf || p.telefono || null) : (p.tlf || p.telefono || null),
                    email: uc ? (p.email_contacto || p.email || null) : (p.email || null),
                    brand: p.acronimo || p.razon_social || null,
                    logo: p.logo_empresa || null,
                    cif: p.cif || null,
                    tipo: p.tipo_empresa || null,
                    ficha: p,
                });
            })
            .catch(() => setInstaladorInfo({ name: 'Instalador', phone: null, email: null }));
    }, [isOpen, inputs?.instalador_asociado_id, contactosRefresh]);

    // Co-branding de la propuesta: manda el instalador (es quien está delante del cliente);
    // si no hay, el prescriptor que originó la oportunidad.
    // Brokergy es un prescriptor más en la tabla (y tiene logo), pero no colabora consigo misma:
    // si el partner es Brokergy —o no hay partner— la propuesta sale como siempre, sin co-branding.
    const cobrand = useMemo(() => {
        const esBrokergy = (p) => {
            const cif = String(p?.cif || '').replace(/[\s.-]/g, '').toUpperCase();
            if (cif === 'B19350222') return true;
            return String(p?.brand || '').toLowerCase().includes('brokergy');
        };
        for (const src of [instaladorInfo, partnerInfo]) {
            if (!src || esBrokergy(src)) continue;
            if (src.logo || src.brand) {
                // No todo prescriptor con el que se co-marca ejecuta la obra: hay
                // distribuidores y otros colaboradores. Llamar "instalador" a quien
                // no lo es queda mal delante del cliente, así que solo se dice
                // cuando viene por el vínculo de instalador o su ficha lo declara.
                const esInstalador = src === instaladorInfo
                    || String(src.tipo || '').toUpperCase() === 'INSTALADOR';
                return { logo: src.logo || null, name: src.brand || null, esInstalador };
            }
        }
        return null;
    }, [instaladorInfo, partnerInfo]);

    useEffect(() => {
        if (!isOpen) { setClienteInfo(null); return; }
        const name = inputs?.referenciaCliente || 'Cliente';
        if (!inputs?.cliente_id) {
            const phoneFromInputs = inputs?.tlf_contacto || inputs?.tlf || inputs?.telefono || null;
            setClienteInfo({ name, phone: phoneFromInputs });
            return;
        }
        axios.get(`/api/clientes/${inputs.cliente_id}`)
            .then(res => {
                const c = res.data;
                const uc = c.notificaciones_contacto_activas === true;
                const redirigido = uc && !!(c.persona_contacto_tlf || c.persona_contacto_email);
                // A una EMPRESA se la saluda por su PERSONA (la de contacto o el
                // representante legal), nunca por la razón social (Fran, 10/11/2026,
                // 26TER100_OP389: «¡Hola Autoservicio!»). Sin persona, «¡Hola!».
                // `saludo` es solo para el texto; `name` sigue siendo el rótulo.
                const personaEmpresa = c.es_empresa === true
                    ? (c.persona_contacto_nombre || c.representante_nombre || '')
                    : null;
                setClienteInfo({
                    name: (uc && c.persona_contacto_nombre) ? c.persona_contacto_nombre : (c.nombre_razon_social || name),
                    saludo: (uc && c.persona_contacto_nombre) ? c.persona_contacto_nombre : personaEmpresa,
                    phone: (uc && c.persona_contacto_tlf) ? c.persona_contacto_tlf : (c.tlf || c.telefono || null),
                    email: (uc && c.persona_contacto_email) ? c.persona_contacto_email : (c.email || null),
                    // Con los avisos desviados a otra persona (a menudo el propio
                    // instalador), el TITULAR sigue pudiendo recibir la propuesta:
                    // hay instaladores que la quieren ver primero y, con su OK,
                    // piden que se la mandemos nosotros al cliente.
                    redirigido,
                    titular: redirigido ? {
                        name: c.nombre_razon_social || name,
                        saludo: c.es_empresa === true ? (c.representante_nombre || '') : null,
                        phone: c.tlf || c.telefono || null,
                        email: c.email || null,
                    } : null,
                });

            })
            .catch(() => setClienteInfo({ name, phone: inputs?.tlf_contacto || inputs?.tlf || inputs?.telefono || null }));
    }, [isOpen, inputs?.cliente_id, inputs?.tlf_contacto, inputs?.tlf, inputs?.telefono, inputs?.referenciaCliente, contactosRefresh]);

    // Ajustar la escala de la vista previa para que quepa en el ancho disponible
    useEffect(() => {
        if (!isOpen) return;

        const updateScale = () => {
            if (containerRef.current) {
                // El ancho fijo de nuestro diseño de página A4 es approx 794px (210mm a 96dpi) 
                // pero a efectos prácticos podemos usar ofsetWidth del prop-wrapper o constante
                const pagePixelWidth = 794;
                // Restamos un poco de padding al contenedor para que no pegue a los bordes
                const availableWidth = containerRef.current.clientWidth - 32;

                if (availableWidth < pagePixelWidth) {
                    setScale(availableWidth / pagePixelWidth);
                } else {
                    setScale(1);
                }
            }
        };

        // Ejecutar inicialmente y en cada resize
        updateScale();
        // Un pequeño timeout para asegurar que el DOM ha renderizado el contenedor
        setTimeout(updateScale, 50);

        window.addEventListener('resize', updateScale);
        return () => window.removeEventListener('resize', updateScale);
    }, [isOpen, attachments.length]);

    // El PDF lo monta puppeteer en el backend a partir del HTML suelto, sin base
    // URL: una ruta relativa no resolvería. Se incrustan los logos en base64,
    // reducidos a su tamaño de impresión, y si la descarga falla se queda la URL
    // absoluta (lo que hacen los demás documentos).
    useEffect(() => {
        if (!isOpen) return;
        let cancelado = false;
        (async () => {
            for (const [ruta, ancho, poner] of [[BROKERGY_LOGO_PATH, 160, setBrokergyLogo], [BROKERGY_MARCA_PATH, 320, setBrokergyMarca]]) {
                try {
                    const dataUrl = await logoReducido(ruta, ancho);
                    if (!cancelado && dataUrl.startsWith('data:image')) poner(dataUrl);
                } catch (_) { /* se queda la URL absoluta */ }
            }
        })();
        return () => { cancelado = true; };
    }, [isOpen]);

    // Foto de fachada del Catastro para la portada. Se descarga por el proxy propio
    // (/api/catastro/image/:rc) y se incrusta en base64 por el mismo motivo que el
    // logo: puppeteer monta el PDF sin base URL y una ruta relativa no resolvería.
    //
    // Se REESCALA antes de incrustarla (máx 480px de ancho, JPEG 0,72): el original
    // del Catastro llega a 400 KB y ese HTML se guarda en `html_propuesta`, que ya
    // pesa 353 KB de media. A 218px de caja no se nota, y lo que se ahorra es peso
    // en la base de datos y en el adjunto que viaja al cliente.
    useEffect(() => {
        const rc = String(inputs?.rc || '').replace(/[^A-Za-z0-9]/g, '');
        if (!isOpen || rc.length < 14) { setFachadaFoto(null); return; }
        let cancelado = false;
        (async () => {
            try {
                const resp = await fetch(`/api/catastro/image/${rc}`);
                if (!resp.ok) return;                       // 404: sin foto registrada
                const blob = await resp.blob();
                if (!blob.type.startsWith('image/')) return;
                const bitmap = await createImageBitmap(blob);
                // Catastro sirve fotos ROTAS y de algunas solo se rescata la
                // miniatura de su EXIF, que a veces son 160×120. En la ficha
                // catastral basta para reconocer la casa; en la portada de una
                // propuesta que lee el cliente, estirada a 218 px, se ve peor
                // que el hueco que deja no ponerla.
                if (bitmap.width < 400) return;
                const MAX = 480;
                const escala = Math.min(1, MAX / bitmap.width);
                const canvas = document.createElement('canvas');
                canvas.width = Math.round(bitmap.width * escala);
                canvas.height = Math.round(bitmap.height * escala);
                canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
                const dataUrl = canvas.toDataURL('image/jpeg', 0.72);
                if (!cancelado && dataUrl.startsWith('data:image')) setFachadaFoto(dataUrl);
            } catch (_) { /* sin foto: la portada se queda como estaba */ }
        })();
        return () => { cancelado = true; };
    }, [isOpen, inputs?.rc]);

    // Enlace de subida para el botón de la página de documentación. Una simulación
    // sin guardar no tiene oportunidad —ni token—, así que el botón no sale.
    useEffect(() => {
        if (!isOpen || !inputs?.id_oportunidad) { setUploadLink(null); return; }
        let cancelado = false;
        axios.get(`/api/oportunidades/${inputs.id_oportunidad}/upload-link`)
            .then(r => { if (!cancelado) setUploadLink(r.data?.upload_link || null); })
            .catch(() => { if (!cancelado) setUploadLink(null); });
        return () => { cancelado = true; };
    }, [isOpen, inputs?.id_oportunidad]);

    // Medir antes de que las webfonts estén listas da métricas de la tipografía
    // de reserva y decide el ajuste sobre una portada que no es la definitiva.
    // `fonts.ready` solo espera a las que ya se están descargando: Antonio e Inter
    // se piden explícitamente para no medir antes de que empiecen.
    useEffect(() => {
        if (!isOpen) return;
        let cancelado = false;
        const listo = () => { if (!cancelado) setFontsReady(true); };
        if (document.fonts?.load) {
            Promise.all(['700 20px Antonio', '400 12px Inter', '700 12px Inter'].map(f => document.fonts.load(f)))
                .then(() => document.fonts.ready).then(listo).catch(listo);
        } else listo();
        return () => { cancelado = true; };
    }, [isOpen]);

    // Vuelta a reposo cuando cambia lo que ocupa la portada, para no arrastrar el
    // ajuste calculado para otra propuesta.
    // `marcaVersion` entra en las dependencias porque llega por fetch, DESPUÉS
    // de que el ajuste haya convergido: añade una línea a la cabecera y sin
    // rearmar el cálculo la portada se desbordaría por debajo del pie negro.
    // `fachadaFoto` igual: llega del Catastro y estrecha el titular.
    // Y los importes: al leer el presupuesto adjunto cambia la cifra, puede
    // aparecer la fila de fotovoltaica y desaparece el recuadro de "presupuesto
    // estimado" — la portada cambia de alto con la vista previa ya abierta.
    useLayoutEffect(() => {
        setFit(FIT_INICIAL);
    }, [isOpen, includeCeeComp, cobrand, marcaVersion, fachadaFoto, result?.discountCertificates,
        inputs?.presupuesto, inputs?.presupuestoFotovoltaica, inputs?.presupuestoEnvolvente, inputs?.presupuestoEstimado]);

    // Huecos que se estiran o encogen, en orden de aparición. `encoge` es la
    // fracción del valor de reposo que se puede quitar; `estira`, los píxeles
    // que se pueden añadir. `filas` marca el que se aplica al padding vertical
    // de cada fila de tabla (arriba y abajo).
    const HUECOS = [
        { v: '--e-top', encoge: 0.35, estira: 40 },
        { v: '--e-h1sub', encoge: 0.40, estira: 10 },
        { v: '--e-cobrand', encoge: 0.40, estira: 30 },
        { v: '--e-kpis', encoge: 0.40, estira: 26 },
        { v: '--e-meta', encoge: 0.40, estira: 24 },
        { v: '--e-sec', encoge: 0.40, estira: 26 },
        { v: '--e-nsm', encoge: 0.40, estira: 20 },
        { v: '--e-row', encoge: 0.35, estira: 16, filas: true },
        // El pie negro también respira: se come parte del hueco de abajo.
        { v: '--e-cta', encoge: 0.25, estira: 34, doble: true },
    ];
    // El contenido nunca roza el pie negro. Y no son 10 px sino 24 porque esto se
    // mide con la tipografía de ESTE navegador, y el Chrome del servidor que
    // imprime el PDF pinta el texto algo más ancho: medido en 26RES060_OP230, la
    // hoja sale ~14 px más alta allí. Con 10 px, la fila de fotovoltaica bastaba
    // para que el final de la tabla se metiera bajo el pie en el PDF. El servidor
    // lo vuelve a comprobar de todos modos (pdfService.encajarPortadas).
    const AIRE = 24;
    const TOLERANCIA = 14;    // sobra aceptable: por debajo, se da por bueno
    const MAX_PASADAS = 4;
    // Tercer escalón: `zoom` sobre el cuerpo de la hoja, lo mismo que ya hacía el
    // servidor al imprimir (pdfService.encajarPortadas). Reduce todo el cuerpo en
    // la misma proporción, así que no se pierde ni una línea y conserva el ancho.
    // Se hace AQUÍ y no solo en el servidor porque la vista previa y la vista web
    // que abre el cliente desde el enlace no pasan por el servidor: allí se veía
    // cortado aunque el PDF saliera bien. El suelo solo está para no dejar un
    // cuerpo ilegible si algún día entra algo desmesurado: sobre las propuestas
    // que se cortaban, el peor caso (26RES060_OP208) queda en 0,906.
    const ZOOM_MIN = 0.72;
    const MAX_PASADAS_ZOOM = 7;

    // Se mide en píxeles de maquetación (offsetTop / offsetHeight, no
    // getBoundingClientRect) porque la vista previa va dentro de un
    // `transform: scale()` y el rect vendría escalado.
    //
    // ITERATIVO a propósito, en vez de resolver la ecuación de una vez: en la
    // comparativa a dos columnas las filas de las DOS tablas cambian de alto
    // pero solo manda la columna más alta, así que un cálculo directo se pasa o
    // se queda corto. Medir → corregir → volver a medir no necesita saber nada
    // de la maquetación. Converge en 2-3 pasadas y está topado por MAX_PASADAS.
    useLayoutEffect(() => {
        if (!isOpen || !fontsReady || fit.listo) return;
        const page = page1Ref.current;
        const body = page?.querySelector('.prop-pb');
        const cta = page?.querySelector('.prop-cta');
        if (!body || !cta) return;

        const cerrar = () => setFit(prev => ({ ...prev, listo: true }));

        // Medida con el zoom puesto. Con `zoom` en el cuerpo, offsetHeight no dice
        // de forma fiable cuánto ocupa en la hoja (depende de la versión del
        // navegador), así que se usan los rectángulos pintados y se deshace la
        // escala de la vista previa (`transform: scale`) con la del propio folio,
        // que mide 1123 de maquetación.
        const medirPintado = () => {
            const escala = page.getBoundingClientRect().height / (page.offsetHeight || 1123) || 1;
            const b = body.getBoundingClientRect();
            const c = cta.getBoundingClientRect();
            return { alto: b.height / escala, libre: (c.top - b.top) / escala - AIRE };
        };
        // Zoom que haría caber el cuerpo, partiendo del que tiene ahora. El alto
        // escala casi en proporción al zoom; lo que no, lo corrige la pasada
        // siguiente, que vuelve a medir con el texto ya repartido en líneas.
        const zoomProporcional = (zActual, m) => {
            const z = Math.floor((zActual * (m.libre / m.alto) - 0.003) * 1000) / 1000;
            return Math.max(ZOOM_MIN, Math.min(zActual - 0.005, z));
        };
        // Entrada al escalón 3 desde los huecos: con zoom 1 no cabe.
        const aZoom = () => {
            const m = medirPintado();
            if (m.alto <= m.libre) { cerrar(); return; }
            setFit(prev => ({ ...prev, pass: prev.pass + 1, zoom: zoomProporcional(1, m), zoomOk: null, zoomKo: 1 }));
        };

        // ── Escalón 3: ya hay zoom. Se busca el MAYOR que cabe, por bisección
        // entre el mayor que ya ha cabido (`zoomOk`) y el menor que no (`zoomKo`).
        // La proporción sola se pasa de frenada —al reducir, el texto gana
        // caracteres por línea y se come renglones enteros— y dejaba la hoja con
        // un hueco blanco encima del pie y el texto más pequeño de lo necesario.
        if (fit.zoom) {
            const m = medirPintado();
            const cabe = m.alto <= m.libre;
            const ok = cabe ? Math.max(fit.zoomOk || 0, fit.zoom) : fit.zoomOk;
            const ko = cabe ? (fit.zoomKo ?? 1) : Math.min(fit.zoomKo ?? 1, fit.zoom);
            const agotado = fit.pass >= MAX_PASADAS + MAX_PASADAS_ZOOM;
            if (ok) {
                const afinado = ko - ok < 0.01 || (cabe && m.libre - m.alto <= TOLERANCIA);
                if (afinado || agotado) {
                    // Se queda el mayor que ha cabido; si el que está puesto no es
                    // ése, se vuelve a él (ya se midió: no hace falta otra pasada).
                    setFit(prev => ({ ...prev, zoom: ok, zoomOk: ok, zoomKo: ko, listo: true }));
                    return;
                }
                const z = Math.round(((ok + ko) / 2) * 1000) / 1000;
                setFit(prev => ({ ...prev, pass: prev.pass + 1, zoom: z, zoomOk: ok, zoomKo: ko }));
                return;
            }
            // Todavía no ha cabido con ninguno.
            if (fit.zoom <= ZOOM_MIN || agotado) {
                console.warn(`[Propuesta] La portada no cabe ni con zoom ${fit.zoom}: sobran ${Math.round(m.alto - m.libre)} px.`);
                cerrar();
                return;
            }
            setFit(prev => ({ ...prev, pass: prev.pass + 1, zoom: zoomProporcional(fit.zoom, m), zoomKo: ko }));
            return;
        }

        const sobra = cta.offsetTop - (body.offsetTop + body.offsetHeight) - AIRE;
        // Una portada que CABE no se toca: se queda exactamente como está. El
        // ajuste existe para rescatar la que se sale (muchas filas), no para
        // repartir el aire de la que ya va bien.
        //
        // La excepción es haber tenido que escalar al compacto: ése aprieta de
        // golpe y se pasa de frenada (medido: -93px de partida acababan en 136px
        // de hueco). Ahí sí se devuelve el sobrante a los huecos.
        if (sobra >= 0 && (!fit.compact || sobra <= TOLERANCIA)) {
            cerrar();
            return;
        }
        // Se acabaron las pasadas de huecos: si aún se sale, al zoom.
        if (fit.pass >= MAX_PASADAS) {
            if (sobra < 0) aZoom();
            else cerrar();
            return;
        }

        const estilo = getComputedStyle(page);
        const leer = () => Object.fromEntries(HUECOS.map(h => [h.v, parseFloat(estilo.getPropertyValue(h.v)) || 0]));
        const actual = leer();
        // El reposo se congela en la primera pasada: los topes son absolutos y
        // no se recalculan sobre unos valores ya movidos.
        const reposo = fit.reposo || actual;
        const nFilas = page.querySelectorAll('.prop-ftr').length;
        const veces = h => (h.filas ? nFilas * 2 : h.doble ? 2 : 1);
        const holgura = h => sobra >= 0
            ? (reposo[h.v] + h.estira) - actual[h.v]          // cuánto queda por estirar
            : actual[h.v] - reposo[h.v] * (1 - h.encoge);     // cuánto queda por encoger

        const margen = HUECOS.reduce((a, h) => a + Math.max(0, holgura(h)) * veces(h), 0);
        // Si apretando los huecos NO se llega, se escala ya al compacto en vez de
        // gastar pasadas en un apretón que no basta. El umbral no puede ser 0: el
        // redondeo a una décima deja una holgura residual de céntimas que,
        // multiplicada por las filas, nunca baja de cero — y el compacto no
        // llegaba a entrar nunca (medido: se quedaba a -197px de la comparativa
        // cargada). `vars: null` es imprescindible al escalar: los valores inline
        // ganan a las variables que redefine .prop-compact y lo dejarían sin efecto.
        if (margen < 1 || (sobra < 0 && -sobra > margen)) {
            if (sobra < 0 && !fit.compact) { setFit({ ...FIT_INICIAL, pass: fit.pass + 1, compact: true }); return; }
            if (sobra >= 0) { cerrar(); return; }
            // Ya en compacto y sin nada que apretar: al zoom.
            if (margen < 1) { aZoom(); return; }
            // En compacto apretar no basta, pero algo da: se aprieta del todo
            // (t = 1 abajo) y lo que falte lo pone el zoom en la pasada
            // siguiente. Así el zoom necesario es el menor posible.
        }

        const t = Math.min(1, Math.abs(sobra) / margen);
        const vars = {};
        for (const h of HUECOS) {
            const delta = Math.max(0, holgura(h)) * t * (sobra >= 0 ? 1 : -1);
            vars[h.v] = `${Math.round((actual[h.v] + delta) * 10) / 10}px`;
        }
        setFit(prev => ({ ...prev, pass: prev.pass + 1, vars, reposo }));
    });

    // -- ANEXOS LOGIC --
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

    const convertPdfToImages = async (dataUrl) => {
        try {
            console.log("[PDF] Iniciando conversión de PDF a imágenes...");
            const pdfjs = await loadPdfJs();
            
            // Convertir dataURL a Uint8Array para mayor compatibilidad con todas las versiones de PDF.js
            const base64 = dataUrl.split(',')[1];
            const binaryStr = atob(base64);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i++) {
                bytes[i] = binaryStr.charCodeAt(i);
            }
            
            const loadingTask = pdfjs.getDocument({ data: bytes });
            const pdf = await loadingTask.promise;
            const images = [];
            
            console.log(`[PDF] Documento cargado. Páginas: ${pdf.numPages}`);
            
            for (let i = 1; i <= pdf.numPages; i++) {
                const page = await pdf.getPage(i);
                // Usamos un factor de escala 2 para buena calidad en el PDF final
                const viewport = page.getViewport({ scale: 2 });
                const canvas = document.createElement('canvas');
                const context = canvas.getContext('2d');
                canvas.height = viewport.height;
                canvas.width = viewport.width;
                
                await page.render({ canvasContext: context, viewport }).promise;
                images.push(canvas.toDataURL('image/jpeg', 0.85)); // Un poco más de calidad
            }
            console.log("[PDF] Conversión completada con éxito.");
            return images;
        } catch (error) {
            console.error('[PDF] Error convirtiendo PDF:', error);
            return [];
        }
    };

    // Descarga un anexo ya guardado en Drive y lo convierte en páginas para la
    // vista previa. Drive es la fuente de verdad cuando la conversión local falla.
    const fetchDrivePages = async (fileId, mimeType) => {
        try {
            const fileResp = await axios.get(`/api/oportunidades/${inputs.id_oportunidad}/anexos/${fileId}`, { responseType: 'arraybuffer' });
            const blob = new Blob([fileResp.data], { type: mimeType });
            const dataUrl = await new Promise((resolve) => {
                const r = new FileReader();
                r.onloadend = () => resolve(r.result);
                r.readAsDataURL(blob);
            });
            return mimeType === 'application/pdf' ? await convertPdfToImages(dataUrl) : [dataUrl];
        } catch (err) {
            console.error('[Anexos] No se pudo reconstruir la vista previa desde Drive:', err);
            return [];
        }
    };

    // Lee el importe del presupuesto con el MISMO lector que la toma de datos
    // (`/api/factura-ocr/extract`). Nunca lanza: un fallo de lectura no puede
    // impedir adjuntar el documento, solo deja la cifra para teclearla.
    const leerPresupuesto = async (file) => {
        try {
            const form = new FormData();
            form.append('files', file);
            form.append('tipo', 'presupuesto');
            const { data } = await axios.post('/api/factura-ocr/extract', form, {
                headers: { 'Content-Type': 'multipart/form-data' },
                timeout: 120000,
            });
            return data;
        } catch (err) {
            return { error: err?.response?.data?.error || err?.message || 'Error desconocido' };
        }
    };

    // Un presupuesto que YA estaba adjunto (en Drive) y nunca se leyó: se baja y
    // se lee igual que uno recién soltado.
    const leerAdjuntoDeDrive = async (adj) => {
        try {
            const resp = await axios.get(`/api/oportunidades/${inputs.id_oportunidad}/anexos/${adj.id}`, { responseType: 'arraybuffer' });
            const nombre = adj.file?.name || 'presupuesto.pdf';
            return await leerPresupuesto(new File([resp.data], nombre, { type: adj.file?.type || 'application/pdf' }));
        } catch (err) {
            return { error: err?.message || 'No se pudo bajar de Drive' };
        }
    };

    // Vuelca lo leído a la oportunidad, con los inputs de AHORA (la lectura tarda
    // unos segundos). Va en cola: cada aplicación parte de la anterior.
    const aplicarLecturaPresupuesto = (data, hueco) => {
        colaLecturasRef.current = colaLecturasRef.current
            .then(() => aplicarLecturaAhora(data, hueco))
            .catch(err => console.error('[Presupuesto leído]', err));
        return colaLecturasRef.current;
    };

    const aplicarLecturaAhora = async (data, hueco) => {
        const h = huecoDe(hueco);
        const destino = CAMPOS_PRESUPUESTO[h.campo].etiqueta;
        if (!data || data.error) {
            setLecturaPres({
                estado: 'error', hueco: h.key, destino,
                titular: `No se ha podido leer el importe del presupuesto de ${h.label.toLowerCase()}.`,
                avisos: [data?.error, `Ponlo a mano en Datos Económicos → ${destino}.`].filter(Boolean),
            });
            return;
        }

        // Huecos con presupuesto adjunto ahora mismo (el propio siempre: puede no
        // haberse pintado aún en la lista).
        const adjuntos = (attachmentsRef.current || []).filter(a => a.isBudget);
        const huecosConAdjunto = [...new Set([...adjuntos.map(a => a.budgetSlot || 'AEROTERMIA'), h.key])];

        // P. Reforma es la SUMA de los presupuestos de la reforma: los que ya
        // estaban adjuntos y nunca se leyeron se leen ahora, o la suma los perdería.
        const otras = {};
        if (h.campo === 'envolvente') {
            const memoria = inputsRef.current?.presupuestos_leidos || {};
            const pendientes = adjuntos.filter(a => {
                const k = a.budgetSlot || 'AEROTERMIA';
                const x = huecoDe(k);
                return k !== h.key && x.campo === 'envolvente' && huecoActivo(x, inputsRef.current) && !memoria[k] && a.id;
            });
            if (pendientes.length) {
                setLecturaPres({ estado: 'leyendo', hueco: h.key, destino, texto: `Leyendo también ${pendientes.map(a => huecoDe(a.budgetSlot).label.toLowerCase()).join(', ')} para sumar P. Reforma…` });
                const leidas = await Promise.all(pendientes.map(leerAdjuntoDeDrive));
                pendientes.forEach((a, i) => { if (!leidas[i]?.error) otras[a.budgetSlot] = leidas[i]; });
            }
        }

        const r = lecturaAPresupuesto(data, inputsRef.current, { hueco: h.key, huecosConAdjunto, otras });
        if (!r.patch) { setLecturaPres({ estado: 'error', hueco: h.key, destino, titular: r.titular, avisos: r.avisos }); return; }

        // Adelanta el parche a los inputs que verá la siguiente lectura de la cola.
        parcheVivoRef.current = { ...(parcheVivoRef.current || {}), ...r.patch };
        inputsRef.current = { ...inputsRef.current, ...r.patch };
        // Con las cifras iguales se guarda igual la huella (sin línea en el
        // historial): P. Reforma la necesita para sumar después.
        onPresupuestoLeido(r.patch, r.nota);
        setLecturaPres(r.igual
            ? { estado: 'igual', hueco: h.key, destino, titular: r.titular, avisos: r.avisos }
            : { estado: 'hecho', hueco: h.key, destino, titular: r.titular, avisos: r.avisos, extras: r.extras, antes: r.antes });
    };

    // Vuelve a los valores de antes de la lectura (y lo deja escrito en el historial).
    const deshacerLecturaPresupuesto = () => {
        const a = lecturaPres?.antes;
        if (!a || !onPresupuestoLeido) return;
        const h = huecoDe(lecturaPres.hueco);
        const vuelven = Object.values(CAMPOS_PRESUPUESTO)
            .filter(c => a[c.input] !== undefined)
            .map(c => `${c.etiqueta} ${formatNumber(a[c.input])} €`)
            .join(' · ');
        parcheVivoRef.current = { ...(parcheVivoRef.current || {}), ...a };
        inputsRef.current = { ...inputsRef.current, ...a };
        onPresupuestoLeido(a, `↩ Deshecha la lectura del presupuesto de ${h.label.toLowerCase()}: vuelve ${vuelven}`);
        setLecturaPres({ estado: 'deshecho', hueco: h.key, titular: `Deshecho: vuelve ${vuelven}.`, avisos: [] });
    };

    const handleFileChange = async (targetIdOrIndex, file, isOther = false, isBudget = false, budgetSlot = null) => {
        if (!file) return;
        // El presupuesto se lee a la vez que se sube: son dos cosas independientes
        // y leerlo después alargaría la espera lo que tarda Drive. Lo leído solo se
        // aplica si el fichero llegó a guardarse.
        const huecoLeido = isBudget ? (budgetSlot || 'AEROTERMIA') : null;
        const leerEste = !!huecoLeido && puedeLeerPresupuesto;
        const lectura = leerEste ? leerPresupuesto(file) : null;
        if (leerEste) setLecturaPres({ estado: 'leyendo', hueco: huecoLeido, destino: CAMPOS_PRESUPUESTO[huecoDe(huecoLeido).campo].etiqueta });
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onload = async (rev) => {
                const dataUrl = rev.target.result;
                const isPdf = file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf');
                const isImage = file.type.startsWith('image/');
                
                setGenerating(true);
                try {
                    // 1. Subir a Drive primero para persistencia
                    const uploadResp = await axios.post(`/api/oportunidades/${inputs.id_oportunidad || 'unknown'}/anexos`, {
                        fileName: file.name,
                        mimeType: file.type,
                        base64: dataUrl,
                        driveFolderId: inputs?.drive_folder_id,
                        isBudget,
                        budgetSlot: isBudget ? (budgetSlot || 'AEROTERMIA') : null
                    });

                    if (!uploadResp.data.success) throw new Error("Error al subir a Drive");

                    const driveFile = uploadResp.data.file;

                    // 2. Procesar para vista previa.
                    // OJO: el dataUrl local sigue siendo el ORIGINAL. Si era una imagen,
                    // el backend la convirtió a PDF, pero aquí todavía es un JPG/PNG: pasarlo
                    // por pdf.js reventaba y devolvía [] en silencio, así que el anexo se
                    // añadía con 0 páginas y no salía en la propuesta pese a estar en Drive.
                    // Una imagen ya es una "página": se usa tal cual.
                    let finalData = [dataUrl];
                    if (isPdf) {
                        finalData = await convertPdfToImages(dataUrl);
                    }

                    // Red de seguridad: si la rasterización falla (p.ej. pdf.js no cargó
                    // desde el CDN), reconstruimos las páginas desde el fichero ya
                    // guardado en Drive antes que dejar el anexo vacío.
                    if (!finalData.length && !isImage) {
                        finalData = await fetchDrivePages(driveFile.id, driveFile.mimeType);
                    }
                    if (!finalData.length) {
                        throw new Error('No se pudo generar la vista previa del documento.');
                    }

                    const newAttachment = {
                        id: driveFile.id,
                        label: isBudget ? budgetFileLabel(budgetSlot) : file.name,
                        file: { name: driveFile.name, data: finalData, type: driveFile.mimeType },
                        isOther: !isBudget,
                        isDrive: true,
                        isBudget,
                        budgetSlot: isBudget ? (budgetSlot || 'AEROTERMIA') : null
                    };

                    setAttachments(prev => {
                        // Solo sustituye el presupuesto DE SU PARTIDA: subir el de
                        // ventanas no puede llevarse por delante el de aerotermia.
                        const slot = budgetSlot || 'AEROTERMIA';
                        const filtered = isBudget
                            ? prev.filter(a => !(a.isBudget && (a.budgetSlot || 'AEROTERMIA') === slot))
                            : [...prev];
                        // Los presupuestos van delante (portada), los demás detrás.
                        return isBudget ? [newAttachment, ...filtered] : [...filtered, newAttachment];
                    });

                    if (lectura) lectura.then(data => aplicarLecturaPresupuesto(data, huecoLeido));
                } catch (err) {
                    console.error("Error subiendo anexo:", err);
                    const errorMessage = err.response?.data?.message || err.response?.data?.error || err.message || "Error desconocido";
                    // Sin fichero guardado no hay presupuesto adjunto: lo leído no se aplica.
                    if (lectura) setLecturaPres(null);
                    alert(`Error al subir el anexo: ${errorMessage}`);
                } finally {
                    setGenerating(false);
                    resolve();
                }
            };
            reader.readAsDataURL(file);
        });
    };

    const removeAttachment = async (index) => {
        const item = attachments[index];
        if (item && item.isDrive && item.id) {
            try {
                if (!item.id.toString().startsWith('temp_')) {
                    await axios.delete(`/api/oportunidades/${inputs.id_oportunidad}/anexos/${item.id}`);
                    console.log(`[Anexos] Archivo ${item.id} eliminado de Drive.`);
                }
            } catch (err) {
                console.error("Error al eliminar anexo de Drive:", err);
                alert("No se pudo eliminar el archivo de la nube, pero se quitará de la vista previa.");
            }
        }
        setAttachments(prev => prev.filter((_, i) => i !== index));
    };

    const reorderAttachments = (dragIdx, dropIdx) => {
        if (dragIdx === dropIdx) return;
        setAttachments(prev => {
            const copy = [...prev];
            const [moved] = copy.splice(dragIdx, 1);
            copy.splice(dropIdx, 0, moved);
            return copy;
        });
    };

    // Partidas con hueco propio de presupuesto: la aerotermia siempre, y cada
    // mejora de envolvente que esté activada en la reforma.
    const budgetSlotsActivos = useMemo(
        () => BUDGET_SLOTS.filter(s => !s.input || !!inputs?.[s.input]),
        [inputs?.reformaVentanas, inputs?.reformaCubierta, inputs?.reformaSuelo, inputs?.reformaParedes]
    );

    const AnexosModal = () => {
        const budgetDe = (slot) => attachments.find(a => a.isBudget && (a.budgetSlot || 'AEROTERMIA') === slot);
        const otherAttachments = attachments.filter(a => !a.isBudget);

        // Un hueco por partida: arrastrar o pulsar, y si ya hay fichero se
        // sustituye solo el de esa partida.
        const ZonaPresupuesto = ({ slot, label }) => {
            const adjunto = budgetDe(slot);
            const arrastrando = budgetDragSlot === slot;
            const elegir = () => {
                const input = document.createElement('input');
                input.type = 'file';
                input.accept = 'image/*,.pdf';
                input.onchange = (e) => handleFileChange(null, e.target.files[0], false, true, slot);
                input.click();
            };
            const dnd = {
                onDragOver: (e) => { e.preventDefault(); setBudgetDragSlot(slot); },
                onDragEnter: (e) => { e.preventDefault(); setBudgetDragSlot(slot); },
                onDragLeave: (e) => { e.preventDefault(); setBudgetDragSlot(s => (s === slot ? null : s)); },
                onDrop: (e) => {
                    e.preventDefault();
                    setBudgetDragSlot(null);
                    if (e.dataTransfer.files?.length > 0) handleFileChange(null, e.dataTransfer.files[0], false, true, slot);
                },
            };

            if (adjunto) {
                return (
                    <div {...dnd}
                        title={`Arrastra un PDF o imagen aquí para sustituir el presupuesto de ${label}`}
                        className={`group flex items-center justify-between p-4 rounded-2xl border transition-all duration-300 ${arrastrando ? 'bg-brand/10 border-brand' : 'bg-brand/5 border-brand/30'}`}>
                        <div className="flex items-center gap-4 pointer-events-none">
                            <div className="w-10 h-10 rounded-xl bg-brand/20 flex items-center justify-center text-brand shrink-0">
                                <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" /></svg>
                            </div>
                            <div className="flex flex-col gap-0.5 min-w-0">
                                <span className="text-[11px] font-black uppercase tracking-wider text-brand">{label}</span>
                                <span className="text-[9px] text-white/40 font-bold uppercase truncate">{adjunto.file.name}</span>
                            </div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                            <button onClick={elegir}
                                className="p-2 text-white/20 hover:text-white hover:bg-white/5 rounded-lg transition-all" title="Sustituir presupuesto">
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" /></svg>
                            </button>
                            <button onClick={() => removeAttachment(attachments.indexOf(adjunto))} className="p-2 text-red-500/40 hover:text-red-500 hover:bg-red-500/10 rounded-lg transition-all" title="Quitar">
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg>
                            </button>
                        </div>
                    </div>
                );
            }

            return (
                <button onClick={elegir} {...dnd}
                    className={`w-full p-5 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-1.5 transition-all group ${arrastrando ? 'border-brand bg-brand/5 scale-[1.02]' : 'border-white/5 bg-white/[0.02] hover:bg-brand/5 hover:border-brand/40'}`}>
                    <div className={`w-10 h-10 rounded-full flex items-center justify-center transition-all pointer-events-none ${arrastrando ? 'bg-brand/20' : 'bg-white/5 group-hover:bg-brand/20'}`}>
                        <svg className={`w-5 h-5 ${arrastrando ? 'text-brand' : 'text-white/20 group-hover:text-brand'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 4v16m8-8H4"/></svg>
                    </div>
                    <span className="text-[10px] font-black uppercase tracking-widest text-white/50 group-hover:text-white/80 pointer-events-none">{label}</span>
                    <span className="text-[9px] font-bold uppercase tracking-wider text-white/25 group-hover:text-white/40 pointer-events-none">
                        {arrastrando ? 'Suelta aquí' : 'Arrastra o pulsa'}
                    </span>
                </button>
            );
        };

        return (
            <div className="fixed inset-0 z-[300] flex items-center justify-center bg-black/95 backdrop-blur-xl" onClick={() => setIsAnexosOpen(false)}>
                <div className="bg-[#16181D] border border-white/10 rounded-3xl w-full max-w-2xl overflow-hidden shadow-[0_30px_60px_-15px_rgba(0,0,0,0.5)]"
                    onClick={e => e.stopPropagation()}>
                    <div className="px-8 py-5 border-b border-white/10 flex justify-between items-center bg-white/[0.02]">
                        <div className="flex items-center gap-3">
                            <div className="w-8 h-8 rounded-lg bg-brand/20 flex items-center justify-center">
                                <svg className="w-5 h-5 text-brand" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" /></svg>
                            </div>
                            <h3 className="text-white font-bold uppercase tracking-[0.2em] text-xs">Añadir Anexos</h3>
                        </div>
                        <button onClick={() => setIsAnexosOpen(false)} className="text-white/20 hover:text-white transition-colors"><svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/></svg></button>
                    </div>
                    
                    <div className="px-8 py-6 border-b border-white/10 bg-white/[0.01]">
                        <p className="text-white/50 text-sm mb-4">¿Dónde quieres situar los anexos?</p>
                        <div className="flex gap-4">
                            <label className={`flex-1 flex flex-col items-center gap-2 p-4 rounded-xl border cursor-pointer transition-all ${anexoPosition === 'before' ? 'border-brand bg-brand/10' : 'border-white/10 hover:border-white/30'}`}>
                                <input type="radio" name="position" className="hidden" checked={anexoPosition === 'before'} onChange={() => setAnexoPosition('before')} />
                                <span className={`text-sm font-bold ${anexoPosition === 'before' ? 'text-brand' : 'text-white/70'}`}>Antes de la Propuesta</span>
                                <span className="text-xs text-white/30 text-center">Útil para colocar el presupuesto como portada.</span>
                            </label>
                            <label className={`flex-1 flex flex-col items-center gap-2 p-4 rounded-xl border cursor-pointer transition-all ${anexoPosition === 'after' ? 'border-brand bg-brand/10' : 'border-white/10 hover:border-white/30'}`}>
                                <input type="radio" name="position" className="hidden" checked={anexoPosition === 'after'} onChange={() => setAnexoPosition('after')} />
                                <span className={`text-sm font-bold ${anexoPosition === 'after' ? 'text-brand' : 'text-white/70'}`}>Después de la Propuesta</span>
                                <span className="text-xs text-white/30 text-center">Útil para adjuntar documentación técnica al final.</span>
                            </label>
                        </div>
                    </div>

                    <div className="p-8 grid gap-4 max-h-[50vh] overflow-y-auto custom-scrollbar bg-gradient-to-b from-transparent to-black/20">
                        
                        {/* SECCIÓN PRESUPUESTO */}
                        <div className="mb-4">
                            <p className="text-white/30 text-[10px] uppercase font-bold tracking-widest mb-3">
                                {budgetSlotsActivos.length > 1 ? "Presupuestos del Instalador (por partida)" : "Presupuesto del Instalador"}
                            </p>
                            <div className={budgetSlotsActivos.length > 1 ? "grid grid-cols-1 sm:grid-cols-2 gap-3" : ""}>
                                {budgetSlotsActivos.map(s => (
                                    <ZonaPresupuesto key={s.key} slot={s.key} label={s.label} />
                                ))}
                            </div>
                            {lecturaPres && (
                                <div className="mt-3">
                                    <AvisoLecturaPresupuesto
                                        lectura={lecturaPres}
                                        guardado={guardadoPresupuestoLeido}
                                        onDeshacer={deshacerLecturaPresupuesto}
                                        onCerrar={() => setLecturaPres(null)}
                                    />
                                </div>
                            )}
                            {puedeLeerPresupuesto && !lecturaPres && (
                                <p className="mt-2 text-[10px] text-white/30">
                                    Al adjuntar un presupuesto se lee su importe y se escribe en Datos Económicos: Aerotermia → P. Aerotermia · Placas solares → P. Fotovoltaica{budgetSlotsActivos.some(s => huecoDe(s.key).campo === 'envolvente') ? ' · los de la reforma, sumados → P. Reforma' : ''}.
                                </p>
                            )}
                        </div>

                        <div className="w-full h-px bg-white/5 my-2" />

                        <p className="text-white/30 text-[10px] uppercase font-bold tracking-widest mb-2">Otros Anexos (Documentación Técnica, etc.)</p>
                        
                        {otherAttachments.map((item, idx) => {
                            const globalIdx = attachments.indexOf(item);
                            return (
                                <div key={item.id} 
                                    draggable
                                    onDragStart={() => setDraggedIndex(globalIdx)}
                                    onDragOver={(e) => { 
                                        e.preventDefault(); 
                                        e.currentTarget.style.backgroundColor = 'rgba(255, 255, 255, 0.08)'; 
                                    }}
                                    onDragLeave={(e) => { e.currentTarget.style.backgroundColor = ''; }}
                                    onDrop={(e) => { 
                                        e.preventDefault(); 
                                        e.currentTarget.style.backgroundColor = '';
                                        if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                                            handleFileChange(null, e.dataTransfer.files[0], true);
                                        } else {
                                            reorderAttachments(draggedIndex, globalIdx); 
                                        }
                                    }}
                                    className={`group flex items-center justify-between p-4 bg-white/[0.03] rounded-2xl border transition-all duration-300 ${draggedIndex === globalIdx ? 'opacity-30' : 'opacity-100'} border-white/10 hover:border-white/20`}>
                                    
                                    <div className="flex items-center gap-4">
                                        <div className="cursor-grab active:cursor-grabbing text-white/5 hover:text-white/20 transition-colors">
                                            <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M7 2a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 2zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 7 14zm6-12a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 2zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 8zm0 6a2 2 0 1 0 .001 4.001A2 2 0 0 0 13 14z" /></svg>
                                        </div>

                                        <div className="flex flex-col gap-1">
                                            <span className="text-[11px] font-bold uppercase tracking-wider text-white/70">{item.label}</span>
                                            <span className="text-[9px] text-white/30 font-bold flex items-center gap-1.5">
                                                {item.file.name} ({item.file.data.length} pág)
                                            </span>
                                        </div>
                                    </div>

                                    <button onClick={() => removeAttachment(globalIdx)} className="p-2.5 text-white/10 hover:text-red-500 hover:bg-red-500/10 rounded-xl transition-all"><svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"/></svg></button>
                                </div>
                            );
                        })}
                        
                        <div className="mt-4 flex flex-col items-center gap-4">
                            <div 
                                onDragOver={e => { e.preventDefault(); setIsGlobalDragging(true); }}
                                onDragLeave={() => setIsGlobalDragging(false)}
                                onDrop={e => {
                                    e.preventDefault();
                                    setIsGlobalDragging(false);
                                    if (e.dataTransfer.files.length > 0) {
                                        handleFileChange(null, e.dataTransfer.files[0], true);
                                    }
                                }}
                                className={`w-full py-8 border-2 border-dashed rounded-2xl flex flex-col items-center justify-center gap-2 transition-all ${isGlobalDragging ? 'border-brand bg-brand/5 scale-[1.02]' : 'border-white/5 bg-white/[0.01]'}`}
                            >
                                <svg className={`w-8 h-8 transition-transform ${isGlobalDragging ? 'scale-110 text-brand' : 'text-white/10'}`} fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"/></svg>
                                <p className="text-[10px] font-black uppercase tracking-widest text-white/20">Suelta otros archivos PDF/JPG aquí para anexar</p>
                            </div>

                            <button 
                                onClick={() => {
                                    const input = document.createElement('input');
                                    input.type = 'file';
                                    input.accept = 'image/*,.pdf';
                                    input.onchange = (e) => handleFileChange(null, e.target.files[0], true);
                                    input.click();
                                }}
                                className="flex items-center gap-2 px-6 py-3 bg-white/5 hover:bg-white/10 border border-white/10 text-white/50 text-[10px] font-black rounded-2xl transition-all uppercase tracking-[0.2em] shadow-xl"
                            >
                                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M12 4v16m8-8H4"/></svg>
                                Explorar Otros Archivos
                            </button>
                        </div>
                    </div>
                    
                    <div className="p-6 bg-black/40 flex justify-end gap-3">
                        <button onClick={() => setIsAnexosOpen(false)} className="px-10 py-3 bg-brand text-black text-[11px] font-black rounded-2xl uppercase tracking-[0.2em] shadow-[0_10px_20px_-5px_rgba(242,166,64,0.3)] hover:scale-105 active:scale-95 transition-all">Aceptar</button>
                    </div>
                </div>
            </div>
        );
    };

    const renderAnexos = () => {
        if (!attachments || attachments.length === 0) return null;
        
        return attachments.map((item, itemIdx) => {
            if (!item.file || !item.file.data || !Array.isArray(item.file.data)) return null;
            
            return item.file.data.map((pageData, pIdx) => (
                <div 
                    key={`anexo-${itemIdx}-${pIdx}`} 
                    className="prop-page" 
                    style={{ 
                        padding: 0, 
                        margin: '0 auto 24px', 
                        position: 'relative', 
                        display: 'flex', 
                        alignItems: 'center', 
                        justifyContent: 'center', 
                        background: '#FFFFFF',
                        width: '794px',
                        height: '1123px',
                        overflow: 'hidden'
                    }}
                >
                    {/* Imagen del anexo */}
                    <img 
                        src={pageData} 
                        style={{ 
                            width: '100%', 
                            height: '100%', 
                            objectFit: 'contain',
                            display: 'block'
                        }} 
                        alt={`Anexo ${item.label} Pág ${pIdx + 1}`} 
                        onError={(e) => {
                            e.target.style.display = 'none';
                            e.target.parentElement.innerHTML += '<div style="color:red;font-weight:bold;">Error al cargar imagen de anexo</div>';
                        }}
                    />
                    
                    {/* Indicador de página (opcional, igual que el resto de la propuesta) */}
                    <div style={{ position: 'absolute', bottom: '30px', right: '44px', fontSize: '10px', color: '#999', fontWeight: 'bold' }}>
                        Documentación Adjunta • {item.label}
                    </div>
                </div>
            ));
        });
    };

    const proceedWithSend = useCallback(async (toPhoneInput, mode = 'CLIENTE', targetNameOverride = '') => {
        const toPhoneRaw = String(toPhoneInput || '');
        console.log('[WA-DEBUG] En función proceedWithSend para:', toPhoneRaw);
        
        setConfirmConfig({ 
            title: 'Preparando envío...', 
            message: `Generando propuesta en PDF y comprobando conexión para ${toPhoneRaw}. Por favor, espera...`, 
            confirmText: null, 
            cancelText: null 
        });

        setSendingWhatsapp(true);
        try {
            // 1. Limpiar y validar teléfono
            const toPhone = toPhoneRaw.replace(/[^0-9]/g, '');
            console.log('[WA-DEBUG] Teléfono limpio y listo:', toPhone);
            
            if (!toPhone || toPhone.length < 9) {
                 console.error('[WA-DEBUG] Teléfono inválido detectado:', toPhone);
                 setConfirmConfig({ 
                     title: 'Teléfono inválido', 
                     message: `❌ El número "${toPhoneRaw}" no es válido para WhatsApp.`, 
                     confirmText: 'Entendido', 
                     onConfirm: () => setConfirmConfig(null) 
                 });
                 setSendingWhatsapp(false);
                 return;
            }

            const targetName = targetNameOverride || inputs.referenciaCliente || (mode === 'PARTNER' ? 'Partner' : 'Cliente');
            try {
                const st = await axios.get('/api/whatsapp/status');
                if (!st.data?.ready) {
                    setConfirmConfig({ 
                        title: 'WhatsApp desconectado', 
                        message: `❌ WhatsApp no está conectado (estado: ${st.data?.state || 'desconocido'}).\n\n¿Quieres que intente conectar ahora?`, 
                        confirmText: 'Sí, conectar', 
                        cancelText: 'Cerrar',
                        onConfirm: async () => {
                            try {
                                setConfirmConfig({ title: 'Conectando...', message: 'Iniciando servicio de WhatsApp. Por favor, espera mientras establecemos el vínculo...', confirmText: null, cancelText: null });
                                await axios.post('/api/whatsapp/connect');
                                
                                // Iniciar bucle de comprobación (polling)
                                let attempts = 0;
                                let isConnected = false;
                                while (attempts < 8 && !isConnected) {
                                    await new Promise(r => setTimeout(r, 2500));
                                    try {
                                        const check = await axios.get('/api/whatsapp/status');
                                        if (check.data?.ready) {
                                            isConnected = true;
                                        }
                                        console.log(`[WA-POLL] Intento ${attempts + 1}: ${check.data?.state}`);
                                    } catch (e) {
                                        console.warn('[WA-POLL] Error en verificación intermedia');
                                    }
                                    attempts++;
                                }

                                if (isConnected) {
                                    setConfirmConfig({ 
                                        title: '¡WhatsApp Conectado!', 
                                        message: '✅ El servicio ya está activo y listo. Ya puedes realizar envíos de forma normal.\n\n¿Quieres continuar con el envío de esta propuesta?', 
                                        confirmText: 'Sí, enviar ahora', 
                                        cancelText: 'Cerrar',
                                        onConfirm: () => proceedWithSend(toPhoneRaw, mode, targetNameOverride) 
                                    });
                                } else {
                                    setConfirmConfig({ 
                                        title: 'Sigue desconectado', 
                                        message: 'No hemos podido confirmar la conexión automática. Por favor, ve a la sección de WhatsApp y escanea el código QR si es necesario.', 
                                        confirmText: 'Ir a WhatsApp', 
                                        onConfirm: () => { window.location.href = '/notificaciones'; },
                                        cancelText: 'Cerrar'
                                    });
                                }
                            } catch (err) {
                                console.error('[WA-DEBUG] Error reconectando:', err);
                                setConfirmConfig({ 
                                    title: 'Error de conexión', 
                                    message: `❌ No se pudo iniciar el servicio: ${err.response?.data?.error || err.message}`, 
                                    confirmText: 'Aceptar', 
                                    onConfirm: () => setConfirmConfig(null) 
                                });
                            }
                        }
                    });
                    setSendingWhatsapp(false);
                    return;
                }
            } catch (e) {
                setConfirmConfig({ 
                    title: 'Servicio no disponible', 
                    message: "❌ No se puede contactar con el servicio de WhatsApp. Revisa que estés logueado con permisos suficientes y el backend esté activo.", 
                    confirmText: 'Cerrar', 
                    onConfirm: () => setConfirmConfig(null) 
                });
                setSendingWhatsapp(false);
                return;
            }

            const element = proposalRef.current;
            if (!element) {
                // Reintentar hasta 10 veces con 200ms de espera (el modal puede tardar en renderizar)
                let retries = 0;
                while (!proposalRef.current && retries < 10) {
                    await new Promise(r => setTimeout(r, 200));
                    retries++;
                }
                if (!proposalRef.current) {
                    setConfirmConfig({ title: 'Error', message: "❌ No se encontró la propuesta en el DOM. Cierra y vuelve a abrir el modal.", confirmText: 'Aceptar', onConfirm: () => setConfirmConfig(null) });
                    setSendingWhatsapp(false);
                    return;
                }
            }
            const elForHtml = proposalRef.current;

            const fullHtml = `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="UTF-8">
                    ${FUENTES_PROPUESTA}
                    <style>
                        ${baseCss}
                        body { margin: 0; padding: 0; background: white; }
                        * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    </style>
                </head>
                <body>
                    <div class="prop-wrapper-inner">
                        ${elForHtml.innerHTML}
                    </div>
                </body>
                </html>
            `;

            const pdfResp = await axios.post('/api/pdf/generate', { html: fullHtml }, { timeout: 90000 });
            const pdfBase64 = pdfResp.data?.pdf;
            if (!pdfBase64) throw new Error(pdfResp.data?.message || 'No se pudo generar el PDF');

            setConfirmConfig({ title: 'Enviando...', message: `PDF generado con éxito. Entregando a WhatsApp para el número ${toPhone}...`, confirmText: null, cancelText: null });

            const f = result || {};
            const fAero = cifrasPropuesta(f.financials) || {};
            const fReforma = cifrasPropuesta(f.financialsRes080) || {};
            
            const firstName = nombreSaludo(targetName);
            const saludo = firstName ? `¡Hola ${firstName}!` : '¡Hola!';
            
            // Flags de tipo de propuesta
            const isReforma = !!inputs?.isReforma;
            const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;
            const isBoth = isReforma && inputs?.comparativaReforma !== false;

            let caption = '';
            
            if (mode === 'PARTNER') {
                const partnerName = targetNameOverride || 'Partner';
                const clientNameForPartner = inputs.referenciaCliente || 'cliente';
                const fName = nombreSaludo(partnerName) || 'compañeros';

                if (isOnlyReforma) {
                    caption = `¡Hola ${fName}!\n\nTe adjunto la propuesta de ayudas diseñada para vuestro cliente ${clientNameForPartner} (Exp. ${displayId}), donde detallamos los ahorros y subvenciones que puede obtener por Reforma Energética:\n\n🔹 *A modo resumen:*\n\n*Bono Energético:* Gracias al ahorro energético que se produciría en la vivienda tras la reforma, el cliente podría obtener una ayuda de *${formatNumber(Math.round(fReforma.caeBonus || 0))} €* gestionada a través de BROKERGY.\n\nAdemás, si el cliente es propietario y tiene retenciones, puede acogerse a las deducciones en el IRPF por rehabilitación siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*. (Nosotros nos encargamos de toda la justificación técnica necesaria para que pueda solicitarlas con seguridad).\n\n💡 *Resumen total de las ayudas:* El cliente podría recuperar hasta *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €* de su inversión en la reforma energética.\n\nPara avanzar con el proceso, los pasos serían:\n\n• Aceptar el presupuesto de instalación.\n• Aceptar la propuesta técnica adjunta en PDF.\n\nEl cliente puede firmar la aceptación pulsando en el botón *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* del PDF o directamente aquí:\n🔗 ${APP_URL}/firma/${urlId}\n\nQuedo a vuestra disposición para cualquier duda.\n\nUn saludo,\nFran Moya · BROKERGY`;
                } else if (isBoth) {
                    caption = `¡Hola ${fName}!\n\nTe adjunto la simulación de las ayudas para el proyecto de ${clientNameForPartner} (Exp. ${displayId}), presentando las siguientes opciones para su caso:\n\n🔹 *Opción 1: Instalando solo aerotermia*\nEl cliente podría obtener una ayuda directa de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY. Si sumamos las deducciones del IRPF (*${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*), podría alcanzar un total de hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €*.\n\n🔹 *Opción 2: Aerotermia junto con mejora de la envolvente*\nEn este caso, la ayuda del Bono Energético BROKERGY asciende a *${formatNumber(Math.round(fReforma.caeBonus || 0))} €*. Sumando las deducciones del IRPF (*${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*), el total para el cliente podría llegar hasta los *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €*.\n\nTe recordamos que para acogerse a las deducciones del IRPF el cliente debe ser propietario de la vivienda y contar con retenciones aplicables. Por nuestra parte, dejaremos toda la parte técnica preparada para que las pueda solicitar fácilmente.\n\nPara avanzar con el proceso, los pasos serían:\n\n• Aceptar vuestro presupuesto de instalación.\n• Aceptar la propuesta técnica que adjuntamos en PDF.\n\nEl cliente puede firmar la aceptación pulsando en el botón *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* del PDF o bien a través de este enlace:\n🔗 ${APP_URL}/firma/${urlId}\n\nQuedo a vuestra disposición para cualquier duda o aclaración.\n\nUn saludo,\nFran Moya · BROKERGY`;
                } else {
                    caption = `¡Hola ${fName}!\n\nTe adjunto la simulación de las ayudas para el expediente de ${clientNameForPartner} (Exp. ${displayId}), presentando las siguientes opciones para su caso:\n\n🔹 *A modo resumen:*\n\n*Opción 1:* Instalando el sistema de aerotermia, el cliente podría obtener una ayuda de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY.\n\nAdemás, si el cliente es propietario y tiene retenciones, puede acogerse a las deducciones en el IRPF siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*. (Nosotros dejaremos toda la parte técnica preparada para que las pueda solicitar).\n\n💡 *Resumen total de las ayudas:* El cliente podría obtener hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €* combinando ambas opciones.\n\nPara avanzar, los siguientes pasos serían:\n\n• Aceptar el presupuesto del instalador.\n• Aceptar la propuesta que adjuntamos en PDF.\n\nEl cliente puede aceptar la propuesta pulsando sobre el botón *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* en el PDF o bien accediendo a:\n🔗 ${APP_URL}/firma/${urlId}\n\nQuedo a vuestra disposición para cualquier duda o aclaración.\n\nUn saludo,\nFran Moya · BROKERGY`;
                }
            } else {
                if (isOnlyReforma) {
                    // CASE 1: SOLO REFORMA ENERGÉTICA (RES080)
                    caption = 
`${saludo}

Tal y como acordamos, te adjunto la simulación de las ayudas para tu expediente de Reforma Energética (Nº ${displayId}), donde detallamos los ahorros y subvenciones que puedes obtener:

🔹 *A modo resumen:*

*Bono Energético:* Gracias al ahorro energético que se produciría en tu vivienda tras la reforma, podrías obtener una ayuda de *${formatNumber(Math.round(fReforma.caeBonus || 0))} €* gestionada a través de BROKERGY.

Además, si eres propietario y tienes retenciones, puedes acogerte a las deducciones en el IRPF por rehabilitación siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*. (Nosotros nos encargamos de toda la justificación técnica necesaria para que puedas solicitarlas con seguridad).

💡 *Resumen total de las ayudas:* Podrías recuperar hasta *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €* de tu inversión en la reforma energética.

Siguientes pasos:

• Revisar y aceptar la propuesta técnica adjunta en PDF.
• Es vital emitir y registrar el Certificado Energético Inicial antes de que pagues ninguna factura de la obra para no perder el derecho a las deducciones fiscales.

Puedes firmar la aceptación pulsando en el botón del PDF *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* o directamente aquí: ${APP_URL}/firma/${urlId}

Quedo a tu disposición para cualquier duda.

Un saludo, Fran Moya

BROKERGY — Ingeniería Energética`;

            } else if (isBoth) {
                // CASE 2: COMPARATIVA (AEROTERMIA VS REFORMA) - TEXTO SOLICITADO POR USUARIO
                const bonoAero = Math.round(fAero.caeBonus || 0);
                const irpfAero = Math.round(fAero.irpfDeduction || 0);
                const totalAero = Math.round(fAero.totalAyuda || 0);
                
                const bonoReforma = Math.round(fReforma.caeBonus || 0);
                const irpfReforma = Math.round(fReforma.irpfDeduction || 0);
                const totalReforma = Math.round(fReforma.totalAyuda || 0);

                caption = 
`${saludo}

Tal y como acordamos, te adjunto la simulación de las ayudas para tu proyecto, presentando las siguientes opciones:

🔹 *Opción 1: Instalando solo aerotermia*
Podrías obtener una ayuda directa de *${formatNumber(bonoAero)} €* gracias al Bono Energético BROKERGY. Si sumamos las deducciones del IRPF (*${formatNumber(irpfAero)} €*), podrías alcanzar un total de hasta *${formatNumber(totalAero)} €*.

🔹 *Opción 2: Aerotermia junto con mejora de la envolvente (cambio de ventanas y/o aislamiento en muros o cubierta)*
En este caso, la ayuda del Bono Energético BROKERGY asciende a *${formatNumber(bonoReforma)} €*. Sumando las deducciones del IRPF (*${formatNumber(irpfReforma)} €*), el total podría llegar hasta los *${formatNumber(totalReforma)} €*.

Te recordamos que para acogerte a las deducciones del IRPF debes ser propietario de la vivienda y contar con retenciones aplicables, y que la normativa debe seguir vigente. Por nuestra parte, dejaremos toda la parte técnica preparada para que las puedas solicitar fácilmente.

Para avanzar con el proceso, los pasos serían:

• Aceptar el presupuesto del instalador.
• Aceptar la propuesta que te adjuntamos en PDF.

Puedes aceptar el presupuesto pulsando sobre el botón *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* en el PDF adjunto, o bien accediendo directamente desde aquí:
🔗 ${APP_URL}/firma/${urlId}

Quedo a tu disposición para cualquier duda o aclaración.

Un saludo,

Fran Moya
BROKERGY | Ingeniería Energética
https://brokergy.es/`;

            } else {
                // CASE 3: SOLO AEROTERMIA (Original)
                caption = 
`${saludo}

Tal y como acordamos, te adjunto la simulación de las ayudas para tu expediente (Nº ${displayId}), presentando las siguientes opciones para tu caso:

🔹 *A modo resumen:*

*Opción 1:* Instalando el sistema de aerotermia, podrías obtener una ayuda de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY.

Además, si eres propietario y tienes retenciones, puedes acogerte a las deducciones en el IRPF siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*. (Nosotros dejaremos toda la parte técnica preparada para que las puedas solicitar).

💡 *Resumen total de las ayudas:* Podrías obtener hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €* combinando ambas opciones.

En caso de conformidad, los siguientes pasos serían:

• Aceptar el presupuesto al instalador (si no lo has aceptado ya)
• Aceptar la propuesta que te adjuntamos en PDF.

El presupuesto lo puedes aceptar pulsando sobre el botón del PDF *“✍️ FIRMAR Y ACEPTAR PROPUESTA”* o bien directamente accediendo a ${APP_URL}/firma/${urlId}

Quedo a tu disposición para cualquier duda o aclaración.

Un saludo, Fran Moya

BROKERGY — Especialistas en Eficiencia Energética


info@brokergy.es · 623 926 179`;
                }
            }

            const baseFileName = inputs?.id_oportunidad || inputs?.rc || 'Propuesta';
            const safeName = baseFileName.toString().replace(/[^a-zA-Z0-9_\-]/g, '_');
            const filename = `Propuesta_Brokergy_${safeName}.pdf`;

            console.log('[WA-DEBUG] Intentando POST a /api/whatsapp/send-media para', toPhone);
            const sendResp = await axios.post('/api/whatsapp/send-media', {
                phone: toPhone,
                caption,
                media: { base64: pdfBase64, filename, mimetype: 'application/pdf' },
                asDocument: true,
            });

            console.log('[WA-DEBUG] Respuesta recibida:', sendResp.data);

            if (sendResp.data?.ok) {
                // AUTOMATIZACIÓN: Cambiar estado a ENVIADA al enviar por WhatsApp
                try {
                    await axios.patch(`/api/oportunidades/${inputs.id_oportunidad}/estado`, { nuevo_estado: 'ENVIADA', porEnvio: true });
                    console.log(`[StatusUpdate] Oportunidad ${inputs.id_oportunidad} marcada como ENVIADA automáticamente.`);
                } catch (stErr) {
                    console.error('Error actualizando estado automático (WA):', stErr);
                }

                setConfirmConfig({ title: 'Enviado', message: `✅ Propuesta enviada correctamente a ${toPhone}`, confirmText: 'Genial', onConfirm: () => setConfirmConfig(null) });
            } else {
                throw new Error(sendResp.data?.error || 'Respuesta inesperada del servidor');
            }
        } catch (error) {
            console.error('[WA] Error sending WhatsApp:', error);
            setConfirmConfig({ title: 'Error', message: "❌ Error al enviar por WhatsApp: " + (error.response?.data?.error || error.message), confirmText: 'Aceptar', onConfirm: () => setConfirmConfig(null) });
        } finally {
            setSendingWhatsapp(false);
        }
    }, [inputs, result, displayId, urlId, proposalRef]);

    // Comparativa "con tu CEE vs. CEE nuevo BROKERGY" — solo si el cliente aportó CEE.
    const ceeComparisonRaw = useMemo(() => (inputs?.cee_previo ? computeCeeComparison(inputs) : null), [inputs]);

    // Si el CEE aportado y uno nuevo dan EL MISMO bono no hay nada que elegir, y
    // sacar la comparativa ("Con tu CEE: 1.795 € · con un CEE nuevo: 1.795 €")
    // solo confunde. Pasa cuando el certificado aportado arroja prácticamente
    // las mismas emisiones que nuestra estimación. A partir de aquí la propuesta
    // y los mensajes usan esta versión filtrada, no la cruda.
    const ceeComparison = useMemo(() => {
        if (!ceeComparisonRaw) return null;
        const conCee = Math.round(ceeComparisonRaw.conCee?.cae || 0);
        const nuevo = Math.round(ceeComparisonRaw.ceeNuevo?.cae || 0);
        return conCee === nuevo ? null : ceeComparisonRaw;
    }, [ceeComparisonRaw]);

    /**
     * ¿Esta propuesta se ha calculado con el presupuesto de REFERENCIA (15.000 €)?
     *
     * Se resuelve UNA vez y lo consumen las cuatro superficies del documento: la
     * chapa de la portada, la fila de inversión de la tabla, el recuadro de aviso,
     * la nota al pie y el mensaje de envío. Con la comprobación repetida en cada
     * sitio, la propuesta podía salir marcada y el WhatsApp que la acompaña no.
     *
     * Con "ocultar coste de obra" NO se avisa: ahí el presupuesto no aparece por
     * ninguna parte y ya hay una nota que lo explica; dos avisos sobre lo mismo se
     * contradicen a ojos de quien los lee.
     *
     * `conIrpf` decide si se habla o no de la deducción: es lo ÚNICO que el
     * presupuesto mueve, y sin deducción en juego advertir de su efecto es ruido
     * sobre la única cifra que sí es firme.
     */
    const presInfo = useMemo(() => {
        if (inputs?.hideBudget || !esPresupuestoEstimado(inputs)) {
            return { estimado: false, conIrpf: false, importe: 0 };
        }
        const soloReforma = !!inputs?.isReforma && inputs?.comparativaReforma === false;
        const fin = (soloReforma ? result?.financialsRes080 : result?.financials) || result?.financials || {};
        return {
            estimado: true,
            conIrpf: (fin.irpfCap || 0) > 0,
            importe: fin.presupuesto || 0,
        };
    }, [inputs, result]);

    /**
     * Caldera de BIOMASA sin placas: la deducción del IRPF no se puede aplicar (no se
     * reduce la primaria no renovable) y el bono CAE sí. Se resuelve UNA vez para el
     * recuadro del documento y el mensaje de envío, como `presInfo`. Fuente única:
     * logic/irpfBiomasa.js.
     */
    const irpfBiomasa = useMemo(() => {
        const conIrpf = (result?.financials?.irpfCap || 0) > 0 || (result?.financialsRes080?.irpfCap || 0) > 0;
        return avisarIrpfBiomasa(inputs, { conIrpf });
    }, [inputs, result]);

    /**
     * ¿Esta propuesta mejoraría con la ficha revisada (factor de corrección)?
     *
     * Trae las dos cifras y cuánto sube, o el MOTIVO por el que no se puede
     * ofrecer. El motivo viaja hasta el popup a propósito: un control que
     * desaparece sin decir nada no se distingue de uno roto.
     *
     * `fcVisible` gatea a STAFF el bloque entero: es normativa en consulta
     * pública y un partner no puede anunciar importes de una ficha que no existe.
     */
    const fcEstado = useMemo(() => estadoFc(result, inputs), [result, inputs]);
    const fcVisible = getRoleFlags(user).isStaff;
    const fcInfo = fcEstado.procede ? fcEstado : null;
    // La HOJA del factor multiplicador (logic/fmPropuesta.js): va en TODA propuesta
    // en la que alguna opción sube por esa vía (Fran, 09/11/2026), detrás de la
    // portada. Como el párrafo del mensaje, solo la genera el equipo interno, y
    // con «Factor M.» apagado no va (`includeFc`, arriba).
    const fmBase = useMemo(() => {
        if (!fcVisible) return null;
        const d = fmPropuesta(result, inputs);
        return d.procede ? d : null;
    }, [fcVisible, result, inputs]);
    // La cifra PRINCIPAL (Fran, 01/12/2026, OP381): la del FM si la obra ya cumple lo
    // que pide su ficha (logic/fmPropuesta.js `fmEsPrincipal`); la vigente, en pequeño.
    const hojaFm = useMemo(() => {
        if (!(fmBase && includeFc)) return null;
        const principalFm = fmEsPrincipal(fmBase, inputs);
        return { ...fmBase, principalFm, txt: textosHojaFm(fmBase, { principal: !!principalFm }) };
    }, [fmBase, includeFc, inputs]);
    // Los financieros que se IMPRIMEN como cifra de la propuesta: los de la vía FM
    // cuando es la principal, los vigentes si no. `clave`: 'aero' | 'reforma'.
    const viaFmPrincipal = hojaFm?.principalFm?.clave || null;
    const finPrincipal = useCallback((r, clave) => {
        if (clave === 'reforma') return viaFmPrincipal === 'reforma' && r?.financialsRes080FM ? r.financialsRes080FM : r?.financialsRes080;
        return viaFmPrincipal === 'aero' && r?.financialsRes060FC ? r.financialsRes060FC : r?.financials;
    }, [viaFmPrincipal]);
    // ¿Hay algo del FM que enseñar? Es lo que hace aparecer el botón «Factor M.».
    const fmOfrecible = fcVisible && !!(fmBase || fcInfo);

    const buildCaptionBase = useCallback((mode, targetName, opts = {}) => {
        // EMPRESA: se saluda a su persona (contacto o representante legal), nunca a
        // la razón social; sin persona, «¡Hola!» (Fran, 10/11/2026, 26TER100_OP389).
        const saludoEmpresa = mode === 'TITULAR' ? clienteInfo?.titular?.saludo
            : mode === 'CLIENTE' ? clienteInfo?.saludo : null;
        if (saludoEmpresa != null) targetName = saludoEmpresa;
        const f = result || {};
        const fAero = cifrasPropuesta(finPrincipal(f, 'aero')) || {};
        const fReforma = cifrasPropuesta(finPrincipal(f, 'reforma')) || {};
        const isReforma = !!inputs?.isReforma;
        const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;
        const isBoth = isReforma && inputs?.comparativaReforma !== false;
        // El ENLACE para aceptar ya no va aquí: sale en un mensaje aparte
        // (`buildAceptacion`, abajo), y en su sitio el texto avisa de que está
        // debajo. A mitad de este mensaje no lo veía nadie.
        const enlaceDebajo = lineaEnlaceDebajo({ b2b: esB2B(mode) });
        // Hibridación: la otra cifra (caldera retirada / mantenida) y qué es retirarla.
        const hib = (!isReforma && opHibrida) ? `\n\n${mensajeHibridacion(opHibrida, { b2b: esB2B(mode) })}` : '';
        // Si la oportunidad viene de un instalador (o de otro colaborador), el
        // cliente la recibe EN COLABORACIÓN con él, no «tal y como acordamos»:
        // quien habló con el cliente fue el instalador, no nosotros. Solo al
        // propio titular: si los avisos del cliente van a otra persona (casi
        // siempre ese mismo instalador), a ella se le sigue escribiendo como antes.
        const alTitular = mode === 'TITULAR' || (mode === 'CLIENTE' && !clienteInfo?.redirigido);
        const apertura = (alTitular && cobrand?.name)
            ? `En colaboración con ${cobrand.name}, te adjuntamos`
            : 'Tal y como acordamos, te adjunto';

        // ── SIN DEDUCCIÓN DEL IRPF (empresa, terciario o 0 €): el bono y los pasos,
        // sin «si eres propietario y tienes retenciones… 0 €» ni «combinando ambas
        // opciones» (Fran, 10/11/2026, 26TER100_OP389). logic/mensajeSinIrpf.js.
        const casoCee = !!(opts.cee && ceeComparison);
        const irpfsPresentados = casoCee ? [ceeComparison.irpf]
            : isOnlyReforma ? [fReforma.irpfDeduction]
                : isBoth ? [fAero.irpfDeduction, fReforma.irpfDeduction]
                    : [fAero.irpfDeduction];
        if (propuestaSinIrpf(irpfsPresentados)) {
            const b2b = esB2B(mode);
            const nombre = nombreSaludo(targetName);
            return mensajeSinIrpf({
                b2b,
                caso: casoCee ? 'cee' : isOnlyReforma ? 'reforma' : isBoth ? 'dos' : 'aero',
                saludo: nombre ? `¡Hola ${nombre}!` : (b2b ? '¡Hola compañeros!' : '¡Hola!'),
                apertura,
                numero: displayId,
                cliente: inputs?.referenciaCliente || 'el cliente',
                bono: isOnlyReforma ? fReforma.caeBonus : fAero.caeBonus,
                bonoAero: fAero.caeBonus,
                bonoReforma: fReforma.caeBonus,
                conCee: ceeComparison?.conCee?.cae,
                ceeNuevo: ceeComparison?.ceeNuevo?.cae,
                hib,
                enlaceDebajo,
                terciario: String(inputs?.sector || '').trim().toLowerCase() === 'terciario',
                vigente: viaFmPrincipal && !casoCee ? Math.round(cifrasPropuesta(viaFmPrincipal === 'reforma' ? f.financialsRes080 : f.financials)?.caeBonus || 0) : 0,
            });
        }

        // ── VARIANTE "CEE APORTADO": comparativa con tu CEE vs. un CEE nuevo BROKERGY ──
        if (opts.cee && ceeComparison) {
            const conCee = Math.round(ceeComparison.conCee?.cae || 0);
            const ceeNuevo = Math.round(ceeComparison.ceeNuevo?.cae || 0);
            const irpf = Math.round(ceeComparison.irpf || 0);
            const conCeeTotal = Math.round(ceeComparison.conCee?.total || 0);
            const ceeNuevoTotal = Math.round(ceeComparison.ceeNuevo?.total || 0);
            const explica = 'El Bono Energético CAE se calcula sobre el ahorro de energía que refleja el Certificado de Eficiencia Energética (CEE) inicial. Con el CEE que ya se tiene se parte de sus valores; si emitimos nosotros un CEE inicial nuevo antes de la obra, reflejamos el estado real de partida de la vivienda, lo que puede aumentar el ahorro certificado y, por tanto, el bono. La deducción del IRPF es la misma en ambos casos.';
            if (mode === 'PARTNER' || mode === 'INSTALADOR') {
                const clientNameForPartner = inputs?.referenciaCliente || 'cliente';
                const pName = nombreSaludo(targetName) || 'compañeros';
                return `¡Hola ${pName}!\n\nTe adjunto la simulación de las ayudas para ${clientNameForPartner} (Exp. ${displayId}). Como el cliente ya cuenta con un CEE inicial, hay dos opciones y decide él:\n\n🔹 *Opción A — Con el CEE aportado:*\nBono Energético CAE de *${formatNumber(conCee)} €*.\n\n🔹 *Opción B — Emitiendo un CEE inicial nuevo (BROKERGY):*\nBono Energético CAE de *${formatNumber(ceeNuevo)} €*.\n\n_¿Por qué la diferencia?_ ${explica}\n\nAdemás, si el cliente es propietario y tiene retenciones aplicables (y la normativa sigue vigente), puede acogerse a las deducciones del IRPF; el importe estimado sería de *${formatNumber(irpf)} €*, igual en ambas opciones. Dejaremos toda la parte técnica preparada.\n\n💡 *Total de ayudas (bono + IRPF):*\n• Con su CEE: *${formatNumber(conCeeTotal)} €*\n• Con un CEE nuevo: *${formatNumber(ceeNuevoTotal)} €*\n\nPara avanzar, los pasos serían:\n\n• Aceptar el presupuesto de instalación.\n• Indicarnos si usamos el CEE existente o hacemos uno nuevo.\n• Aceptar la propuesta adjunta en PDF.\n\n${enlaceDebajo}\n\nQuedo a vuestra disposición para cualquier duda.\n\nUn saludo,\nFran Moya · BROKERGY`;
            }
            const firstName = nombreSaludo(targetName);
            const saludo = firstName ? `¡Hola ${firstName}!` : '¡Hola!';
            return `${saludo}\n\n${apertura} la simulación de las ayudas para tu expediente (Nº ${displayId}). Como ya cuentas con un Certificado de Eficiencia Energética (CEE) inicial, te presento *dos opciones* para que elijas la que prefieras:\n\n🔹 *Opción A — Usando el CEE que nos has aportado:*\nEl Bono Energético CAE sería de *${formatNumber(conCee)} €*.\n\n🔹 *Opción B — Emitiendo nosotros un CEE inicial nuevo:*\nEl Bono Energético CAE sería de *${formatNumber(ceeNuevo)} €* gracias al Bono Energético BROKERGY.\n\n_¿Por qué la diferencia?_ ${explica.replace('ya se tiene', 'nos aportas').replace('la vivienda', 'tu vivienda')} *Tú eliges* qué opción usar.\n\nAdemás, si eres propietario y tienes retenciones (y la normativa sigue vigente), puedes acogerte a las deducciones en el IRPF; el importe estimado sería de *${formatNumber(irpf)} €*, *el mismo en ambas opciones*. Dejaremos toda la parte técnica preparada para que las puedas solicitar.\n\n💡 *Resumen total de las ayudas (bono + IRPF):*\n• Con tu CEE: *${formatNumber(conCeeTotal)} €*\n• Con un CEE nuevo: *${formatNumber(ceeNuevoTotal)} €*\n\nEn caso de conformidad, los siguientes pasos serían:\n\n• Aceptar el presupuesto al instalador (si no lo has aceptado ya).\n• Indicarnos si usamos el CEE existente o hacemos uno nuevo.\n• Aceptar la propuesta que te adjuntamos en PDF.\n\n${enlaceDebajo}\n\nQuedo a tu disposición para cualquier duda o aclaración.\n\nUn saludo, Fran Moya\n\nBROKERGY — Especialistas en Eficiencia Energética\n\n\ninfo@brokergy.es · 623 926 179`;
        }

        if (mode === 'PARTNER' || mode === 'INSTALADOR') {
            const clientNameForPartner = inputs?.referenciaCliente || 'cliente';
            const fName = nombreSaludo(targetName) || 'compañeros';
            if (isOnlyReforma) {
                return `¡Hola ${fName}!\n\nTe adjunto la propuesta de ayudas diseñada para vuestro cliente ${clientNameForPartner} (Exp. ${displayId}), donde detallamos los ahorros y subvenciones que puede obtener por Reforma Energética:\n\n🔹 *A modo resumen:*\n\n*Bono Energético:* Gracias al ahorro energético que se produciría en la vivienda tras la reforma, el cliente podría obtener una ayuda de *${formatNumber(Math.round(fReforma.caeBonus || 0))} €* gestionada a través de BROKERGY.\n\nAdemás, si el cliente es propietario y tiene retenciones, puede acogerse a las deducciones en el IRPF por rehabilitación siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*. (Nosotros nos encargamos de toda la justificación técnica necesaria para que pueda solicitarlas con seguridad).\n\n💡 *Resumen total de las ayudas:* El cliente podría recuperar hasta *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €* de su inversión en la reforma energética.\n\nPara avanzar con el proceso, los pasos serían:\n\n• Aceptar el presupuesto de instalación.\n• Aceptar la propuesta técnica adjunta en PDF.\n\n${enlaceDebajo}\n\nQuedo a vuestra disposición para cualquier duda.\n\nUn saludo,\nFran Moya · BROKERGY`;
            } else if (isBoth) {
                return `¡Hola ${fName}!\n\nTe adjunto la simulación de las ayudas para el proyecto de ${clientNameForPartner} (Exp. ${displayId}), presentando las siguientes opciones para su caso:\n\n🔹 *Opción 1: Instalando solo aerotermia*\nEl cliente podría obtener una ayuda directa de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY. Si sumamos las deducciones del IRPF (*${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*), podría alcanzar un total de hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €*.\n\n🔹 *Opción 2: Aerotermia junto con mejora de la envolvente*\nEn este caso, la ayuda del Bono Energético BROKERGY asciende a *${formatNumber(Math.round(fReforma.caeBonus || 0))} €*. Sumando las deducciones del IRPF (*${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*), el total para el cliente podría llegar hasta los *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €*.\n\nTe recordamos que para acogerse a las deducciones del IRPF el cliente debe ser propietario de la vivienda y contar con retenciones aplicables. Por nuestra parte, dejaremos toda la parte técnica preparada para que las pueda solicitar fácilmente.\n\nPara avanzar con el proceso, los pasos serían:\n\n• Aceptar vuestro presupuesto de instalación.\n• Aceptar la propuesta técnica que adjuntamos en PDF.\n\n${enlaceDebajo}\n\nQuedo a vuestra disposición para cualquier duda o aclaración.\n\nUn saludo,\nFran Moya · BROKERGY`;
            } else {
                return `¡Hola ${fName}!\n\nTe adjunto la simulación de las ayudas para el expediente de ${clientNameForPartner} (Exp. ${displayId}), presentando las siguientes opciones para su caso:\n\n🔹 *A modo resumen:*\n\n*Opción 1:* Instalando el sistema de aerotermia, el cliente podría obtener una ayuda de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY.\n\nAdemás, si el cliente es propietario y tiene retenciones, puede acogerse a las deducciones en el IRPF siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*. (Nosotros dejaremos toda la parte técnica preparada para que las pueda solicitar).${hib}\n\n💡 *Resumen total de las ayudas:* El cliente podría obtener hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €* combinando ambas opciones.\n\nPara avanzar, los siguientes pasos serían:\n\n• Aceptar el presupuesto del instalador.\n• Aceptar la propuesta que adjuntamos en PDF.\n\n${enlaceDebajo}\n\nQuedo a vuestra disposición para cualquier duda o aclaración.\n\nUn saludo,\nFran Moya · BROKERGY`;
            }
        } else {
            // CLIENTE
            const firstName = nombreSaludo(targetName);
            const saludo = firstName ? `¡Hola ${firstName}!` : '¡Hola!';
            if (isOnlyReforma) {
                return `${saludo}\n\n${apertura} la simulación de las ayudas para tu expediente de Reforma Energética (Nº ${displayId}), donde detallamos los ahorros y subvenciones que puedes obtener:\n\n🔹 *A modo resumen:*\n\n*Bono Energético:* Gracias al ahorro energético que se produciría en tu vivienda tras la reforma, podrías obtener una ayuda de *${formatNumber(Math.round(fReforma.caeBonus || 0))} €* gestionada a través de BROKERGY.\n\nAdemás, si eres propietario y tienes retenciones, puedes acogerte a las deducciones en el IRPF por rehabilitación siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fReforma.irpfDeduction || 0))} €*. (Nosotros nos encargamos de toda la justificación técnica necesaria para que puedas solicitarlas con seguridad).\n\n💡 *Resumen total de las ayudas:* Podrías recuperar hasta *${formatNumber(Math.round(fReforma.totalAyuda || 0))} €* de tu inversión en la reforma energética.\n\nSiguientes pasos:\n\n• Revisar y aceptar la propuesta técnica adjunta en PDF.\n\n${enlaceDebajo}\n\nQuedo a tu disposición para cualquier duda.\n\nUn saludo, Fran Moya\n\nBROKERGY — Ingeniería Energética`;
            } else if (isBoth) {
                const bonoAero = Math.round(fAero.caeBonus || 0);
                const irpfAero = Math.round(fAero.irpfDeduction || 0);
                const totalAero = Math.round(fAero.totalAyuda || 0);
                const bonoReforma = Math.round(fReforma.caeBonus || 0);
                const irpfReforma = Math.round(fReforma.irpfDeduction || 0);
                const totalReforma = Math.round(fReforma.totalAyuda || 0);
                return `${saludo}\n\n${apertura} la simulación de las ayudas para tu proyecto, presentando las siguientes opciones:\n\n🔹 *Opción 1: Instalando solo aerotermia*\nPodrías obtener una ayuda directa de *${formatNumber(bonoAero)} €* gracias al Bono Energético BROKERGY. Si sumamos las deducciones del IRPF (*${formatNumber(irpfAero)} €*), podrías alcanzar un total de hasta *${formatNumber(totalAero)} €*.\n\n🔹 *Opción 2: Aerotermia junto con mejora de la envolvente (cambio de ventanas y/o aislamiento en muros o cubierta)*\nEn este caso, la ayuda del Bono Energético BROKERGY asciende a *${formatNumber(bonoReforma)} €*. Sumando las deducciones del IRPF (*${formatNumber(irpfReforma)} €*), el total podría llegar hasta los *${formatNumber(totalReforma)} €*.\n\nTe recordamos que para acogerte a las deducciones del IRPF debes ser propietario de la vivienda y contar con retenciones aplicables, y que la normativa debe seguir vigente. Por nuestra parte, dejaremos toda la parte técnica preparada para que las puedas solicitar fácilmente.\n\nPara avanzar con el proceso, los pasos serían:\n\n• Aceptar el presupuesto del instalador.\n• Aceptar la propuesta que te adjuntamos en PDF.\n\n${enlaceDebajo}\n\nQuedo a tu disposición para cualquier duda o aclaración.\n\nUn saludo,\n\nFran Moya\nBROKERGY | Ingeniería Energética\nhttps://brokergy.es/`;
            } else {
                return `${saludo}\n\n${apertura} la simulación de las ayudas para tu expediente (Nº ${displayId}), presentando las siguientes opciones para tu caso:\n\n🔹 *A modo resumen:*\n\n*Opción 1:* Instalando el sistema de aerotermia, podrías obtener una ayuda de *${formatNumber(Math.round(fAero.caeBonus || 0))} €* gracias al Bono Energético BROKERGY.\n\nAdemás, si eres propietario y tienes retenciones, puedes acogerte a las deducciones en el IRPF siempre que estén vigentes. El importe estimado de estas sería de *${formatNumber(Math.round(fAero.irpfDeduction || 0))} €*. (Nosotros dejaremos toda la parte técnica preparada para que las puedas solicitar).${hib}\n\n💡 *Resumen total de las ayudas:* Podrías obtener hasta *${formatNumber(Math.round(fAero.totalAyuda || 0))} €* combinando ambas opciones.\n\nEn caso de conformidad, los siguientes pasos serían:\n\n• Aceptar el presupuesto al instalador (si no lo has aceptado ya)\n• Aceptar la propuesta que te adjuntamos en PDF.\n\n${enlaceDebajo}\n\nQuedo a tu disposición para cualquier duda o aclaración.\n\nUn saludo, Fran Moya\n\nBROKERGY — Especialistas en Eficiencia Energética\n\n\ninfo@brokergy.es · 623 926 179`;
            }
        }
    }, [inputs, result, displayId, ceeComparison, cobrand, clienteInfo, opHibrida, finPrincipal, viaFmPrincipal]);

    /**
     * El SEGUNDO mensaje: el enlace para aceptar la propuesta, solo. Por
     * WhatsApp sale después del PDF —es lo último que queda en el chat—; en el
     * email no hace falta, porque el correo ya lleva el botón «Aceptar y firmar».
     * Al partner se le escribe en tercera persona para que pueda reenviárselo
     * al cliente tal cual.
     */
    const buildAceptacion = useCallback((mode) => mensajeAceptacion({
        url: `${APP_URL}/firma/${urlId}`,
        b2b: esB2B(mode),
    }), [urlId]);

    /**
     * Qué comisión le toca al partner en CADA opción que se le presenta al
     * cliente. Sale de los mismos financieros que las cifras del mensaje
     * (`totalPrescriptor` = MWh × €/MWh), así que no puede contradecir el panel de
     * margen. En la variante del CEE aportado no hay financieros por opción, pero
     * sí el ahorro de cada una, y la comisión es ese ahorro × €/MWh.
     *
     * Al partner solo le llegan el IMPORTE y su % — nunca los MWh ni los €/MWh
     * (ver `lineaComisionPartner`).
     */
    const opcionesComision = useCallback((opts = {}) => {
        const eurMwh = comisionEurMwh(inputs);
        if (eurMwh <= 0) return { pct: 0, opciones: [] };
        const pct = pctDeComision(eurMwh, inputs?.caePriceClient);
        const fAero = cifrasPropuesta(result?.financials) || {};
        const fReforma = cifrasPropuesta(result?.financialsRes080) || {};
        const isReforma = !!inputs?.isReforma;
        const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;
        const isBoth = isReforma && inputs?.comparativaReforma !== false;
        const op = (etiqueta, f) => ({ etiqueta, importe: f?.totalPrescriptor || 0 });

        let opciones;
        if (opts.cee && ceeComparison) {
            const kwhNuevo = ceeComparison.ceeNuevo?.ahorroKwh || 0;
            const kwhCee = ceeComparison.conCee?.ahorroKwh ?? kwhNuevo;
            const a = { etiqueta: 'Con el CEE aportado', importe: (kwhCee / 1000) * eurMwh };
            const b = { etiqueta: 'Emitiendo un CEE inicial nuevo', importe: (kwhNuevo / 1000) * eurMwh };
            opciones = Math.round(a.importe) === Math.round(b.importe) ? [b] : [a, b];
        } else if (isOnlyReforma) {
            opciones = [op(null, fReforma)];
        } else if (isBoth) {
            opciones = [op('Opción 1 — solo aerotermia', fAero), op('Opción 2 — aerotermia + envolvente', fReforma)];
        } else {
            opciones = [op(null, fAero)];
        }
        return { pct, opciones };
    }, [inputs, result, ceeComparison]);

    /**
     * El mensaje de envío, con los avisos fijos PEGADOS al final.
     *
     * Se añaden fuera de las quince ramas de `buildCaptionBase` (cliente/partner/
     * instalador × aerotermia/reforma/comparativa × con CEE aportado) porque cada
     * aviso es el mismo en todas y repetirlo quince veces es garantizar que un día
     * falte en una. Van al final y no al principio: primero la propuesta, después
     * sus matices.
     *
     * Sigue siendo editable en el popup de envío: `buildCaption` solo compone el
     * borrador, y el texto que de verdad sale es el que quede en la caja.
     *
     * El aviso del CEE Inicial (`lineaAvisoCeeInicial`) va SIEMPRE, en todos los
     * casos: quién lo presenta y que la obra no se factura hasta un mensaje nuevo
     * confirmándolo. Es el primero de los tres porque es la única advertencia que
     * no depende de ningún caso particular — las otras dos matizan una cifra.
     *
     * Lo mismo con el aviso del FACTOR DE CORRECCIÓN (`opts.fc`, que enciende el
     * toggle del popup de envío): un párrafo, al final, fuera de las quince ramas.
     * Va DESPUÉS del de presupuesto estimado a propósito — aquél matiza la cifra
     * que se ofrece y éste habla de una cifra futura que todavía no existe.
     */
    const buildCaption = useCallback((mode, targetName, opts = {}) => {
        let txt = buildCaptionBase(mode, targetName, opts) || '';
        if (!txt) return txt;
        // La COMISIÓN, solo al PARTNER (el prescriptor, que es a quien se le paga) y
        // solo si esta simulación la lleva. Nunca al INSTALADOR asociado cuando es
        // otra empresa, ni al cliente: es el margen de un tercero. Va la primera de
        // las notas porque es lo que el partner busca en el mensaje; las otras son
        // matices de la cifra del cliente.
        // Con la propuesta preparada para OTRO instalador que pide la misma obra
        // (`partner_propuesta_id`), la comisión de la simulación es la pactada
        // con el 1º: a este no se le dice.
        if (mode === 'PARTNER' && !inputs?.partner_propuesta_id) {
            const linea = lineaComisionPartner(opcionesComision(opts));
            if (linea) txt = `${txt}\n\n${linea}`;
        }
        // Con el CEE que aportó el cliente (y la propuesta calculada con él), en vez del
        // «de presentar el CEE nos encargamos nosotros», la referencia a su CEE (01/12/2026).
        txt = `${txt}\n\n${lineaAvisoCeeInicial({
            tuteo: mode !== 'PARTNER' && mode !== 'INSTALADOR',
            ceeAportado: opts.cee && ceeComparison ? null : ceeAportadoUsado(inputs),
        })}`;
        if (presInfo.estimado) {
            const nota = lineaPresupuestoEstimado({
                conIrpf: presInfo.conIrpf,
                tuteo: true,
                importe: presInfo.importe,
            });
            txt = `${txt}\n\n⚠️ *Importante — el presupuesto de la obra es estimado.* ${nota}`;
        }
        // El FACTOR MULTIPLICADOR ya no va aquí: sale en un MENSAJE APARTE, el
        // último (`mensajeFm` → `buildAvisoFinal`). Fran, 09/11/2026: la nota del
        // cambio de normativa, «por fuera». Ver la-hoja-del-factor-multiplicador.md.
        return txt;
    }, [buildCaptionBase, presInfo, opcionesComision, inputs, ceeComparison]);

    /**
     * El mensaje APARTE del factor multiplicador (Fran, 09/11/2026: «la nota
     * aclaratoria del cambio de normativa […] en un mensaje por fuera»). La
     * propuesta habla de la cifra firme; esto, de una cifra futura con su cupo y su
     * calendario, y mezclado en el texto largo se leía como parte de la oferta.
     *
     * Lleva el párrafo del FM (`opts.fc`, el conmutador del popup) y el
     * consentimiento del IRPF (punto 12 de su ficha; texto de expedientes/logic/viaFm.js,
     * el mismo que firma en el Convenio), que también sale solo si la propuesta ya va
     * por esa vía. Por WhatsApp, la última burbuja; en el email, al final del cuerpo.
     */
    const mensajeFm = useCallback((mode, { fc = includeFc } = {}) => {
        const tuteoFm = mode !== 'PARTNER' && mode !== 'INSTALADOR';
        const avisoFm = !!(fc && fcInfo);
        const rutaFm = cierto(inputs?.ruta_fm);
        // Sin ACS y con «Factor M.» apagado: el aviso del ACS, sin cifras (30/11/2026).
        const acsSolo = !avisoFm && fcVisible && acsFaltaParaFm(fcInfo);
        if (!avisoFm && !rutaFm) return acsSolo ? lineaAcsSinFm({ tuteo: tuteoFm }) : null;
        const partes = [];
        if (acsSolo) partes.push(lineaAcsSinFm({ tuteo: tuteoFm }));
        if (avisoFm) {
            partes.push(lineaFactorCorreccion({
                actual: fcInfo.actual,
                fc: fcInfo.fc,
                dosOpciones: fcInfo.dosOpciones,
                acs: fcInfo.acs,
                ficha: fcInfo.ficha,
                estimada: fcInfo.estimada,
                vulnerable: fcInfo.vulnerable,
                // El PDF lleva su hoja 2 siempre que procede (logic/fmPropuesta.js).
                hoja: !!hojaFm,
                tuteo: tuteoFm,
                // La FM es la cifra de la propuesta: el aviso explica por qué, no «podría ser mayor».
                principal: !!viaFmPrincipal,
                // Al cliente final, la versión corta (01/12/2026, OP381); el largo, al instalador.
                breve: !!viaFmPrincipal && tuteoFm,
                // «Precio CAE y ahorro» (regla 251): el ahorro y el €/MWh de las dos vías.
                precios: cierto(inputs?.mostrarPrecioCae) ? (() => {
                    const r080 = String(fcInfo.ficha || '').startsWith('RES080');
                    return {
                        actual: precioCae(r080 ? result?.financialsRes080 : result?.financials),
                        fm: precioCae(r080 ? result?.financialsRes080FM : result?.financialsRes060FC),
                    };
                })() : null,
            }));
        }
        // La versión corta del cliente ya lleva el consentimiento como uno de sus puntos.
        if (!(avisoFm && viaFmPrincipal && tuteoFm)) partes.push(lineaConsentimientoFm({ tuteo: tuteoFm, trasAviso: avisoFm }));
        return partes.join('\n\n');
    }, [fcInfo, fcVisible, inputs, result, includeFc, hojaFm, viaFmPrincipal]);

    // El aviso de BIOMASA no va dentro del texto largo: sale como ÚLTIMO mensaje
    // (WhatsApp: burbuja aparte tras el enlace; email: al final del cuerpo), para
    // que no se pierda — decisión del usuario, 2026-10-10. Por el mismo camino, las
    // DOS hipótesis del bono manteniendo la caldera (2026-10-21): si coinciden las
    // dos, en la misma burbuja.
    // Y el del FACTOR MULTIPLICADOR (09/11/2026), el primero de la burbuja: es lo
    // que más se va a leer. `opts.fc` es el conmutador del popup; sin él, el estado
    // de aquí (envío directo, `sendToMultiple`).
    const buildAvisoFinal = useCallback((mode, opts = {}) => [
        mensajeFm(mode, opts),
        hipHibrida ? mensajeHipotesisHibridacion(hipHibrida, { b2b: esB2B(mode) }) : null,
        irpfBiomasa ? lineaIrpfBiomasa() : null,
    ].filter(Boolean).join('\n\n') || null, [mensajeFm, hipHibrida, irpfBiomasa]);

    const sendToMultiple = useCallback(async (selectedModes, customMessages = {}) => {
        setRecipientChoice(false);
        setSendingWhatsapp(true);

        // 1. Resolver datos de cada destinatario
        setConfirmConfig({ title: 'Preparando...', message: 'Resolviendo datos de contacto...', confirmText: null, cancelText: null });
        const recipients = [];
        for (const mode of selectedModes) {
            let phone = null, name = '';
            if (mode === 'CLIENTE') {
                if (clienteInfo) {
                    phone = clienteInfo.phone; name = clienteInfo.name;
                } else {
                    name = inputs?.referenciaCliente || 'Cliente';
                    if (inputs?.cliente_id) {
                        try {
                            const r = await axios.get(`/api/clientes/${inputs.cliente_id}`);
                            const c = r.data;
                            const uc = c.notificaciones_contacto_activas === true;
                            name = (uc && c.persona_contacto_nombre) ? c.persona_contacto_nombre : (c.nombre_razon_social || name);
                            phone = (uc && c.persona_contacto_tlf) ? c.persona_contacto_tlf : (c.tlf || c.telefono || null);
                        } catch (e) { console.warn('[WA] No se pudo obtener teléfono del cliente'); }
                    }
                    if (!phone) phone = inputs?.tlf_contacto || inputs?.tlf || inputs?.telefono || null;
                }
            } else if (mode === 'PARTNER') {
                if (partnerInfo) {
                    name = partnerInfo.name; phone = partnerInfo.phone;
                } else {
                    const pid = inputs?.partner_propuesta_id || inputs?.prescriptor_id;
                    if (pid) {
                        try {
                            const r = await axios.get(`/api/prescriptores/${pid}`);
                            const p = r.data;
                            const uc = p.contacto_notificaciones_activas === true;
                            name = uc ? (p.nombre_contacto || p.acronimo || p.razon_social) : (p.acronimo || p.razon_social || 'Partner');
                            phone = uc ? (p.tlf_contacto || p.tlf) : (p.tlf || p.telefono || null);
                        } catch (e) { console.warn('[WA] No se pudo obtener teléfono del partner'); }
                    }
                }
            } else if (mode === 'INSTALADOR') {
                if (instaladorInfo) {
                    name = instaladorInfo.name; phone = instaladorInfo.phone;
                } else {
                    const iid = inputs?.instalador_asociado_id;
                    if (iid) {
                        try {
                            const r = await axios.get(`/api/prescriptores/${iid}`);
                            const p = r.data;
                            const uc = p.contacto_notificaciones_activas === true || p.contacto_notificaciones_activas === 'true';
                            name = uc ? (p.nombre_contacto || p.acronimo || p.razon_social || 'Instalador') : (p.acronimo || p.razon_social || 'Instalador');
                            phone = uc ? (p.tlf_contacto || p.tlf || p.telefono || null) : (p.tlf || p.telefono || null);
                        } catch (e) { console.warn('[WA] No se pudo obtener teléfono del instalador'); }
                    }
                }
            } else if (mode === 'OTRO') {
                name = manualContact.name || 'Otro contacto';
                phone = manualContact.phone || null;
            }
            recipients.push({ phone, mode, name });

        }

        // 2. Validar teléfonos
        const missing = recipients.filter(r => !r.phone || String(r.phone).replace(/\D/g, '').length < 9);
        if (missing.length > 0) {
            const msgList = missing.map(r => `• ${r.name || r.mode}: sin teléfono registrado`).join('\n');
            setConfirmConfig({ title: 'Faltan teléfonos', message: `❌ No se puede enviar a:\n${msgList}`, confirmText: 'Aceptar', onConfirm: () => { setConfirmConfig(null); setSendingWhatsapp(false); } });
            return;
        }

        // 3. Verificar estado de WhatsApp
        try {
            const st = await axios.get('/api/whatsapp/status');
            if (!st.data?.ready) {
                setConfirmConfig({ title: 'WhatsApp desconectado', message: `❌ WhatsApp no está conectado (estado: ${st.data?.state || 'desconocido'}).`, confirmText: 'Cerrar', onConfirm: () => { setConfirmConfig(null); setSendingWhatsapp(false); } });
                return;
            }
        } catch (e) {
            setConfirmConfig({ title: 'Servicio no disponible', message: '❌ No se puede contactar con el servicio de WhatsApp.', confirmText: 'Cerrar', onConfirm: () => { setConfirmConfig(null); setSendingWhatsapp(false); } });
            return;
        }

        // 4. Generar PDF una sola vez
        setConfirmConfig({ title: 'Generando PDF...', message: 'Preparando la propuesta para enviar...', confirmText: null, cancelText: null });
        let pdfBase64;
        try {
            let retries = 0;
            while (!proposalRef.current && retries < 10) { await new Promise(r => setTimeout(r, 200)); retries++; }
            const el = proposalRef.current;
            if (!el) throw new Error('No se puede acceder al contenido de la propuesta.');
            const fullHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8">${FUENTES_PROPUESTA}<style>${baseCss} body{margin:0;padding:0;background:white}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}</style></head><body><div class="prop-wrapper-inner">${el.innerHTML}</div></body></html>`;
            const r = await axios.post('/api/pdf/generate', { html: fullHtml }, { timeout: 90000 });
            pdfBase64 = r.data?.pdf;
            if (!pdfBase64) throw new Error(r.data?.message || 'No se pudo generar el PDF');
        } catch (e) {
            setConfirmConfig({ title: 'Error al generar PDF', message: '❌ ' + e.message, confirmText: 'Aceptar', onConfirm: () => { setConfirmConfig(null); setSendingWhatsapp(false); } });
            return;
        }

        const baseFileName = inputs?.id_oportunidad || inputs?.rc || 'Propuesta';
        const filename = `Propuesta_Brokergy_${baseFileName.toString().replace(/[^a-zA-Z0-9_\-]/g, '_')}.pdf`;

        // 5. Enviar a cada destinatario con su mensaje personalizado
        const results = [];
        for (let i = 0; i < recipients.length; i++) {
            const { phone, mode, name } = recipients[i];
            const toPhone = String(phone).replace(/[^0-9]/g, '');
            const caption = customMessages[mode] || buildCaption(mode, name);
            setConfirmConfig({ title: `Enviando ${i + 1}/${recipients.length}...`, message: `Entregando a ${name} (${toPhone})...`, confirmText: null, cancelText: null });
            try {
                const r = await axios.post('/api/whatsapp/send-media', { phone: toPhone, caption, media: { base64: pdfBase64, filename, mimetype: 'application/pdf' }, asDocument: true, textoDespues: [buildAceptacion(mode), buildAvisoFinal(mode)].filter(Boolean) });
                results.push({ name, ok: r.data?.ok === true && r.data?.despues?.ok !== false });
            } catch (e) {
                results.push({ name, ok: false, error: e.response?.data?.error || e.message });
            }
        }

        // 6. ENVIADA con cualquier envío que salga bien, también solo al instalador (2026-10-14)
        if (results.some(r => r.ok)) {
            try {
                await axios.patch(`/api/oportunidades/${inputs.id_oportunidad}/estado`, { nuevo_estado: 'ENVIADA', porEnvio: true });
            } catch (e) { console.warn('[WA] No se pudo actualizar estado:', e.message); }
        }

        // 6. Log manual recipient in history
        if (selectedModes.includes('OTRO')) {
            const manualResult = results.find(r => r.mode === 'OTRO');
            if (manualResult?.ok) {
                try {
                    await axios.post(`/api/oportunidades/${inputs.id_oportunidad}/comentarios`, {
                        comentario: `[SISTEMA] Propuesta enviada por WhatsApp a contacto manual: ${manualContact.name || 'Sin nombre'} (${manualContact.phone})`
                    });
                } catch (e) { console.warn('[WA] No se pudo registrar en historial'); }
            }
        }


        // 7. Mostrar resultado final
        const allOk = results.every(r => r.ok);
        const summary = results.map(r => `${r.ok ? '✅' : '❌'} ${r.name}${!r.ok && r.error ? ': ' + r.error : ''}`).join('\n');
        setConfirmConfig({ title: allOk ? '¡Propuesta enviada!' : 'Resultado del envío', message: summary, confirmText: 'Aceptar', onConfirm: () => setConfirmConfig(null) });
        setSendingWhatsapp(false);
    }, [buildCaption, buildAceptacion, buildAvisoFinal, inputs, proposalRef, partnerInfo, instaladorInfo, clienteInfo]);

    const handleSendByWhatsapp = () => {
        setSendingWhatsapp(false);
        setRecipientSelections(new Set());
        setWaStep(0);
        setWaMessages({});
        setWaActiveTab(null);
        setRecipientChoice(true);
    };

    // ── Datos para el popup unificado de envío (EnviarPropuestaModal) ──────────
    // `entidad` es la ficha que hay que abrir para CORREGIR los datos de contacto
    // sin salir del popup de envío: pasa a menudo que la propuesta está lista y el
    // cliente no tiene ni email ni teléfono guardados, y hasta ahora había que
    // cerrar, ir a su ficha, volver y rehacer el mensaje.
    // ¿El partner que trajo la oportunidad ES el instalador asociado? En 32
    // oportunidades el `prescriptor_id` y el `instalador_asociado_id` son el
    // MISMO id, así que la lista de destinatarios pintaba dos tarjetas de la
    // misma empresa —mismo nombre, mismo teléfono, mismo email— y marcar las dos
    // le mandaba la propuesta por duplicado a la misma persona.
    const partnerPropuestaId = inputs?.partner_propuesta_id || inputs?.prescriptor_id || null;
    const mismoPartnerEInstalador = !!partnerPropuestaId
        && String(partnerPropuestaId) === String(inputs?.instalador_asociado_id || '');

    // ── A QUIÉN de la empresa ────────────────────────────────────────────────
    // Un partner no es un buzón: tiene personas dadas de alta, y la propuesta es
    // asunto COMERCIAL (regla del reparto comercial/técnico). Se ofrecen TODAS
    // —incluido el canal general de la empresa— y viene marcada la que le toca;
    // antes solo se listaba la que resolvía el desvío de notificaciones, así que
    // el compañero con el que se lleva la obra no se podía elegir sin salir a su
    // ficha. `ficha` viaja para poder advertir del desvío al canal general.
    const personasDe = (info) => {
        // Con el comercial de la obra marcado, viene él solo (su id es único: en
        // la ficha de otra empresa no casa con nadie).
        const ficha = conComercialDeObra(info?.ficha, comercialObraId);
        if (!ficha) return {};
        const personas = instaladorContacts(ficha);
        if (personas.length < 1) return {};
        return { ficha, personas, defaultIds: defaultContactIds('instalador', null, ficha, 'comercial') };
    };

    const propCandidates = (() => {
        const list = [{
            mode: 'CLIENTE',
            label: clienteInfo?.name || inputs?.referenciaCliente || 'Cliente',
            sublabel: 'Cliente',
            email: clienteInfo?.email || inputs?.email_contacto || inputs?.email || '',
            phone: clienteInfo?.phone || inputs?.tlf_contacto || inputs?.tlf || inputs?.telefono || '',
            entidad: inputs?.cliente_id ? { tipo: 'cliente', id: inputs.cliente_id } : null,
        }];
        // El TITULAR, aparte, cuando los avisos del cliente van a otra persona.
        // Sin esta fila, la propuesta solo podía ir a quien recibe los avisos
        // (medido en 26RES060_OP264: «JESÚS · CLIENTE», el instalador, y el
        // titular FRANCISCO no aparecía). Solo si tiene un dato distinto: si su
        // teléfono y su email son los mismos, sería la misma persona dos veces.
        const tit = clienteInfo?.titular;
        if (tit && ((tit.phone && tit.phone !== clienteInfo.phone) || (tit.email && tit.email !== clienteInfo.email))) {
            list.push({
                mode: 'TITULAR',
                label: tit.name,
                sublabel: 'Titular',
                email: tit.email || '',
                phone: tit.phone || '',
                entidad: inputs?.cliente_id ? { tipo: 'cliente', id: inputs.cliente_id } : null,
            });
        }
        // `label` = la persona a la que se escribe (interlocutor de notificaciones);
        // `org` = la empresa, que se muestra debajo para no perder de vista quién es.
        // La chapa dice lo que ES el partner (su `tipo_empresa`), no "Distribuidor"
        // a secas: de las 202 oportunidades con prescriptor, 179 son de un
        // INSTALADOR — el rótulo fijo estaba mal casi siempre.
        if (partnerInfo) list.push({ mode: 'PARTNER', label: partnerInfo.name || tipoEmpresaLabel(partnerInfo.tipo), sublabel: tipoEmpresaLabel(partnerInfo.tipo), org: partnerInfo.org || '', email: partnerInfo.email || '', phone: partnerInfo.phone || '',
            ...personasDe(partnerInfo),
            entidad: partnerPropuestaId ? { tipo: 'prescriptor', id: partnerPropuestaId } : null });
        // El instalador asociado solo es OTRA fila si es OTRA empresa. En 32
        // oportunidades el partner Y el instalador son el mismo id: salían dos
        // tarjetas con el mismo nombre, el mismo teléfono y el mismo email, y
        // marcar las dos le mandaba la propuesta dos veces a la misma persona.
        if (instaladorInfo && !mismoPartnerEInstalador) list.push({ mode: 'INSTALADOR', label: instaladorInfo.name || 'Instalador', sublabel: tipoEmpresaLabel(instaladorInfo.tipo, 'Instalador'), org: instaladorInfo.org || '', email: instaladorInfo.email || '', phone: instaladorInfo.phone || '',
            ...personasDe(instaladorInfo),
            entidad: inputs?.instalador_asociado_id ? { tipo: 'prescriptor', id: inputs.instalador_asociado_id } : null });
        return list;
    })();

    const getProposalPdfHtml = () => {
        const el = proposalRef.current;
        if (!el) return '';
        return `<!DOCTYPE html><html><head><meta charset="UTF-8">${FUENTES_PROPUESTA}<style>${baseCss} body{margin:0;padding:0;background:white}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}</style></head><body><div class="prop-wrapper-inner">${el.innerHTML}</div></body></html>`;
    };
    const getProposalEmailHtml = () => {
        const el = proposalRef.current;
        if (!el) return '';
        return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">${FUENTES_PROPUESTA}<style>${baseCss} body{margin:0;padding:0;background:#e5e7eb;display:flex;justify-content:center;align-items:flex-start;min-height:100vh;font-family:'Inter',sans-serif;}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}.web-document-container{width:100%;min-height:1123px;background:white;margin:0;}@media screen{.web-document-container{max-width:794px;margin:40px auto;box-shadow:0 20px 25px -5px rgba(0,0,0,.1);border-radius:8px;overflow:hidden;}}@media print{body{background:white;display:block;}.web-document-container{margin:0;max-width:100%;width:100%;border-radius:0;}}</style></head><body><div class="web-document-container"><div class="prop-wrapper-inner">${el.innerHTML}</div></div></body></html>`;
    };
    const buildPropSummaryData = (mode) => {
        const f = result || {};
        const fAero = cifrasPropuesta(finPrincipal(f, 'aero')) || {};
        const f80 = cifrasPropuesta(f.financialsRes080) || {};
        const isReforma = !!inputs?.isReforma;
        const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;
        const isBoth = isReforma && inputs?.comparativaReforma !== false;
        const isB2B = mode === 'PARTNER' || mode === 'INSTALADOR';
        const clienteName = clienteInfo?.name || inputs?.referenciaCliente || '';
        return {
            id: displayId, urlId, mode,
            clienteName: isB2B ? clienteName : undefined,
            isReforma, isOnlyReforma, isBoth,
            caeBonus: `${formatNumber(Math.round(fAero.caeBonus || 0))} €`,
            irpfDeduction: `${formatNumber(Math.round(fAero.irpfDeduction || 0))} €`,
            totalAyuda: `${formatNumber(Math.round(fAero.totalAyuda || 0))} €`,
            fAero: { caeBonus: `${formatNumber(Math.round(fAero.caeBonus || 0))} €`, irpfDeduction: `${formatNumber(Math.round(fAero.irpfDeduction || 0))} €`, totalAyuda: `${formatNumber(Math.round(fAero.totalAyuda || 0))} €` },
            f80: isReforma ? { caeBonus: `${formatNumber(Math.round(f80.caeBonus || 0))} €`, irpfDeduction: `${formatNumber(Math.round(f80.irpfDeduction || 0))} €`, totalAyuda: `${formatNumber(Math.round(f80.totalAyuda || 0))} €` } : null,
            htmlTable: ''
        };
    };

    if (!isOpen || !result || !result.financials) return null;

    const handleDownloadPdf = async () => {
        setGenerating(true);
        try {
            const element = proposalRef.current;
            if (!element) {
                console.error("No se encontró el elemento de la propuesta.");
                return;
            }

            // Construir documento HTML completo autónomo con estilos base robustos
            const fullHtml = `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="UTF-8">
                    ${FUENTES_PROPUESTA}
                    <style>
                        ${baseCss}
                        body { margin: 0; padding: 0; background: white; }
                        * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    </style>
                </head>
                <body>
                    <div class="prop-wrapper-inner">
                        ${proposalRef.current.innerHTML}
                    </div>
                </body>
                </html>
            `;

            // Enviar al backend para generar PDF con Puppeteer
            const response = await axios.post('/api/pdf/generate',
                { html: fullHtml },
                { timeout: 90000 } // Más tiempo para evitar timeouts
            );

            if (!response.data || (!response.data.pdf && !response.data.error)) {
                throw new Error("Respuesta inválida del servidor.");
            }

            const { pdf: pdfBase64, error: serverError, message: serverMessage } = response.data;

            if (serverError || !pdfBase64) {
                throw new Error(serverMessage || 'Error desconocido en el servidor');
            }

            // Decodificar base64 a Blob
            const binaryStr = atob(pdfBase64);
            const bytes = new Uint8Array(binaryStr.length);
            for (let i = 0; i < binaryStr.length; i++) bytes[i] = binaryStr.charCodeAt(i);
            const blob = new Blob([bytes], { type: 'application/pdf' });

            // Descargar el PDF recibido
            const baseFileName = inputs?.id_oportunidad || inputs?.rc || 'Simulacion';
            const safeName = baseFileName.toString().replace(/[^a-zA-Z0-9_\-]/g, '_');
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `Propuesta_Brokergy_${safeName}.pdf`;
            document.body.appendChild(link);
            link.click();
            document.body.removeChild(link);
            window.URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Crash in handleDownloadPdf:', error);
            const msg = error.response?.data?.message || error.message || 'Error desconocido';
            setConfirmConfig({ title: 'Error', message: `❌ Error al generar el PDF: ${msg}`, confirmText: 'Aceptar', onConfirm: () => setConfirmConfig(null) });
        } finally {
            setGenerating(false);
        }
    };

    // Las cifras IMPRESAS: cada total es la suma de lo que se ve (cifrasPropuesta.js).
    const f = cifrasPropuesta(finPrincipal(result, 'aero'));
    const discountCerts = result.discountCertificates || false;
    const date = new Date();
    const formattedDate = date.toLocaleDateString('es-ES');

    const validUntilDate = new Date();
    validUntilDate.setMonth(validUntilDate.getMonth() + 2);
    const formattedValidDate = validUntilDate.toLocaleDateString('es-ES');

    const totalPages = 4 + attachments.reduce((acc, a) => acc + (a.file?.data?.length || 0), 0);

    const f80 = cifrasPropuesta(finPrincipal(result, 'reforma'));
    const isReforma = !!inputs?.isReforma;
    const isBoth = isReforma && inputs?.comparativaReforma !== false;
    const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;

    // Lo que cuestan nuestros servicios: el MISMO importe en la tabla de la
    // portada, en la cláusula 2 y en el Convenio de Cesión (`caeMaintenanceCost`).
    // Con «Descuento Certificados» y un colaborador, la bonificación es suya.
    const servicio = costesServicio({ fin: isOnlyReforma ? (f80 || f) : f, descuentoCertificados: discountCerts, colaborador: cobrand?.name || null });
    const fmtEur2 = (v) => `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(v)} €`;

    // El neto de la cláusula 2 sale del MISMO bono que se imprime en la portada.
    // Leía siempre `result.financials` (la rama de aerotermia), así que en una
    // propuesta de SOLO reforma imprimía el bono de la otra opción: 2.330 € de
    // neto frente a los 1.795 € de la tabla, y el cliente llamaba preguntando
    // cuál era el bueno (26RES080_OP46).
    const caeNetoDe = (fin) => Math.max(0, (fin?.caeBonus || 0) - (fin?.caeMaintenanceCost || 0));
    const caeNeto = caeNetoDe(isOnlyReforma ? (f80 || f) : f);

    // «Perfil exigente»: compromiso de cesión en exclusiva (cláusula 3) y la
    // compensación del 40 % del bono (cláusula 4), en euros. La MISMA cifra que se
    // sella con la versión (utils/importesPropuesta.js) y que acepta en /firma.
    const reforzadas = inputs?.condicionesReforzadas === true;
    const penReforzada = reforzadas ? penalizacionReforzada((isOnlyReforma ? (f80 || f) : f)?.caeBonus) : null;
    const penReforzadaRef = reforzadas && isBoth && f80 ? penalizacionReforzada(f80.caeBonus) : null;
    // Con el punto de los miles también en 4 cifras («1.069,00 €», como en /firma).
    const fmtEurMil = (v) => `${new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always' }).format(v)} €`;

    // Etiquetas de IVA. Para empresa/autónomo en modo "Sin IVA" las cifras van en neto,
    // así que el presupuesto y el CAE deben rotularse como "(IVA NO INCLUIDO)".
    const ivaSuffix = (fin) => {
        const esEmpresa = fin && !fin.isParticular && fin.titularType !== 'particular';
        if (esEmpresa && !fin.includeIVA) return <small>(IVA NO INCLUIDO)</small>;
        return <small>(IVA INC.)</small>;
    };
    // El CAE solo lleva etiqueta cuando hay IVA en juego (empresa/autónomo).
    const ivaSuffixCae = (fin) => {
        const esEmpresa = fin && !fin.isParticular && fin.titularType !== 'particular';
        if (!esEmpresa) return '';
        return fin.includeIVA ? <small>(IVA INC.)</small> : <small>(IVA NO INCLUIDO)</small>;
    };
    // Annual savings data
    const annualSavings = result.annualSavings;
    const payback = result.payback;
    const showAnnualSavings = result.includeAnnualSavings && annualSavings;

    // URL de firma sin protocolo: en el pie del CTA se lee, no se pulsa.
    const signUrlPlain = `${APP_URL}/firma/${urlId}`.replace(/^https?:\/\//, '');

    // Propuesta SIN coste de obra: cuando aún no hay presupuesto, o la obra ya
    // está ejecutada y solo se quiere enseñar la ayuda a la que se puede optar.
    // El Bono CAE se calcula sobre el ahorro de energía certificado, así que no
    // depende del presupuesto y se puede dar cerrado; la deducción del IRPF sí
    // depende de él, y por eso pasa de cifra a hipótesis.
    const hideBudget = !!inputs?.hideBudget;

    const presEstimado = presInfo.estimado;
    const presConIrpf = presInfo.conIrpf;
    const avisoPres = presEstimado
        ? avisoPresupuestoEstimado({ conIrpf: presConIrpf, importe: presInfo.importe })
        : null;
    const avisoBiomasa = irpfBiomasa ? avisoIrpfBiomasa() : null;
    // Vía del FACTOR MULTIPLICADOR elegida (`inputs.ruta_fm`, la sella el expediente
    // al cambiar de vía): la nota del consentimiento del IRPF (punto 12 de la ficha).
    // Va en las NOTAS de la portada, que se ajusta sola (regla 31), y no en la hoja 4,
    // que es de alto fijo. También en las de solo reforma desde la RES080_FM (09/11/2026).
    // Con la hoja del FM ya lo dice «Sus firmas»: la nota sobra.
    const notaFm = cierto(inputs?.ruta_fm) && !hojaFm;
    // Precio CAE y ahorro bajo el bono (26RES060_OP381, regla 251): los MISMOS números
    // de los que sale el bono, y siempre «estimados». No es una multiplicación: el MWh
    // va a dos decimales y el producto podría no cuadrar al euro.
    const mostrarPrecioCae = cierto(inputs?.mostrarPrecioCae);
    const lineaPrecioCae = (fin, pre = '') => {
        const p = mostrarPrecioCae ? precioCae(fin) : null;
        return p ? `${pre}Ahorro estimado: ${p.mwh} · precio ofertado: ${p.precio} (estimados)` : null;
    };
    // Y lo mismo de la vía FM (Fran, 01/12/2026: «el factor multiplicador donde
    // aparezcan los precios al que se le paga»): sus financieros, no los de la vigente.
    const finFm = (clave) => (clave === 'reforma' ? result?.financialsRes080FM : result?.financialsRes060FC);
    const finVig = (clave) => (clave === 'reforma' ? result?.financialsRes080 : result?.financials);
    // La vía que va en PEQUEÑO bajo el bono: la FM, o la vigente si la FM es la principal.
    const viaOtra = (clave) => (viaFmPrincipal === clave ? finVig(clave) : finFm(clave));
    const precioCorto = (fin) => {
        const p = mostrarPrecioCae ? precioCae(fin) : null;
        return p ? `${p.mwh} a ${p.precio} (estimados)` : null;
    };
    // Sin ACS y sin la hoja del FM: la nota del ACS (30/11/2026, logic/fmPropuesta.js).
    const notaAcs = !hojaFm && fcVisible && acsFaltaParaFm(fcInfo);
    // La letra pequeña del IRPF del bono, con su asterisco en la fila del bono
    // (30/11/2026, logic/notaIrpfBono.js). Particulares residenciales.
    const notaIrpf = notaIrpfBono({
        opciones: isOnlyReforma ? [{ fin: f80 }]
            : isBoth ? [{ fin: f, nombre: 'opción 1' }, { fin: f80, nombre: 'opción 2' }]
                : [{ fin: f }],
        terciario: String(inputs?.sector || '').trim().toLowerCase() === 'terciario',
    });
    // La NOTA 2 de la portada (01/12/2026): la cita la fila del bono (impuesto sin
    // descontar) o la de impuestos (descontado). Va siempre la segunda.
    const N_IRPF = 2;
    const lineaIrpfBono = (fin) => (notaIrpf && fin && !(Number(fin.irpfCaeAmount) > 0) ? filaBonoIrpf(N_IRPF) : null);
    const lineaIrpfImpuesto = (fin) => (notaIrpf && fin && Number(fin.irpfCaeAmount) > 0 ? filaImpuestoIrpf(fin, N_IRPF) : null);
    // La línea de la fila del bono de cada tabla de la portada, si esa opción sube por FM.
    const fmAero = hojaFm?.opciones.find((o) => o.clave === 'aero') || null;
    const fmReforma = hojaFm?.opciones.find((o) => o.clave === 'reforma') || null;
    // Con la hoja del FM, las interiores corren una página.
    const pFm = hojaFm ? 1 : 0;
    const lineaHibrida = lineaTablaHibridacion(opHibrida);
    const avisoHibrida = avisoHibridacion(opHibrida, hipHibrida);

    // La cifra protagonista de la portada: la ayuda total, y a su lado de dónde
    // sale (inversión · % cubierto · inversión neta). Solo se pinta cuando hay UNA
    // opción: en la comparativa a dos columnas esos tres datos siguen viviendo en
    // el pie de cada tabla, que es donde se comparan.
    const renderHero = (fin) => {
        if (!fin) return null;

        // Sin coste de obra no hay "% cubierto" ni "inversión neta" que enseñar:
        // los dos se calculan sobre el presupuesto. Queda el bono, que es la cifra
        // de la propuesta, y la deducción como horquilla.
        if (hideBudget) {
            const conIrpf = fin.irpfCap > 0;
            return (
                <div className={`prop-card prop-hero${conIrpf ? '' : ' uno'}`}>
                    <div className="f"></div>
                    <div className="prop-hero-a">
                        <div className="prop-eyebrow">Bono Energético CAE{viaFmPrincipal ? ' · vía factor multiplicador' : ''}</div>
                        <div className="prop-importe">{formatNumber(fin.caeBonus)}<small>€</small></div>
                        <div className="prop-hero-n">{viaFmPrincipal ? 'Ayuda estimada para su actuación · se pide desde el 15/01/2027' : `Ayuda estimada para su actuación${notaIrpf ? ` · tributa en su IRPF (nota ${N_IRPF})` : ''}`}</div>
                    </div>
                    {conIrpf && (
                        <div className="prop-hero-b">
                            <div className="prop-eyebrow" style={{ color: 'var(--verde-txt)' }}>Deducción en el IRPF</div>
                            <div className="prop-hip-v">hasta {formatNumber(fin.irpfCap)} €</div>
                            <div className="prop-hero-n">Por propietario · sujeta a requisitos</div>
                        </div>
                    )}
                </div>
            );
        }

        const inversion = (fin.presupuesto || 0) + (fin.presupuestoFotovoltaica || 0);
        const irpfTotal = fin.irpfCap > 0
            ? (fin.irpfDeductionPerOwner || fin.irpfDeduction || 0) * Math.max(1, fin.numOwners || 1)
            : 0;
        const pct = Math.max(0, Math.min(100, Math.round(fin.porcentajeCubierto || 0)));
        const esEmpresa = !fin.isParticular && fin.titularType !== 'particular';

        return (
            <div className="prop-card prop-hero">
                <div className="f"></div>
                <div className="prop-hero-a">
                    <div className="prop-eyebrow">Ayuda total estimada{viaFmPrincipal ? ' · vía factor multiplicador' : ''}</div>
                    <div className="prop-importe">{formatNumber(fin.totalBeneficioFiscal || fin.totalAyuda)}<small>€</small></div>
                    {/* Con impuestos por el cobro del CAE, la ayuda total suma el CAE
                        NETO: el desglose tiene que sumar lo mismo que la cifra. */}
                    <div className="prop-hero-des">
                        <span className="prop-chip prop-chip-verde">{fin.irpfCaeAmount > 0 ? `CAE neto ${formatNumber(fin.caeNeto)} €` : `Bono CAE ${formatNumber(fin.caeBonus)} €`}</span>
                        {irpfTotal > 0 && <span className="prop-chip prop-chip-crema">+ IRPF {formatNumber(irpfTotal)} €</span>}
                    </div>
                </div>
                <div className="prop-hero-b">
                    <dl className="prop-dl">
                        <div><dt>Inversión ({esEmpresa && !fin.includeIVA ? 'sin IVA' : 'IVA incl.'})</dt><dd>{formatNumber(inversion)} €</dd></div>
                        <div className="pct">
                            <div><dt>Cubierto por las ayudas</dt><dd>{formatNumber(pct)} %</dd></div>
                            <div className="prop-barra"><i style={{ width: `${pct}%` }}></i></div>
                        </div>
                        <div className="prop-neta"><dt>Inversión neta final</dt><dd>{formatNumber(fin.costeFinal)} €</dd></div>
                    </dl>
                </div>
            </div>
        );
    };

    // Llamada a la acción con el botón de firma. Se repite en portada y en
    // condiciones; en condiciones lleva debajo la línea legal de la empresa.
    const renderCta = (legal = null) => (
        <>
            <div className={`prop-cta${legal ? ' legal' : ''}`}>
                <div className="prop-card">
                    <div className="f"></div>
                    <div>
                        <h3>¿Listo para empezar a ahorrar?</h3>
                        <p className="prop-csub">Acepte esta propuesta y comenzaremos a trabajar en su expediente de inmediato.</p>
                    </div>
                    <a href={`${APP_URL}/firma/${urlId}`} target="_blank" rel="noopener noreferrer" className="prop-cta-btn">
                        Firmar y aceptar la propuesta <Ico n="flecha" w={2.4} />
                    </a>
                    <p className="prop-cfn">
                        Al pulsar se abre un <strong>formulario online seguro</strong> para completar sus datos y firmar · <a href={`${APP_URL}/firma/${urlId}`} target="_blank" rel="noopener noreferrer">{signUrlPlain}</a> · Al firmar, acepta las condiciones descritas en este documento.
                    </p>
                </div>
            </div>
            {legal && <div className="prop-legal">{legal}</div>}
        </>
    );

    // Cabecera de las hojas interiores: logotipo y nº de propuesta con la página.
    const renderBarra = (pagina) => (
        <>
            <div className="prop-filete"></div>
            <div className="prop-bar prop-bar-slim">
                <img className="prop-logo" src={brokergyMarca} alt="BROKERGY" />
                <div className="prop-bar-meta"><span className="prop-exp">{displayId}{marcaVersion ? ` · v${versionActual}` : ''} · Página {pagina}</span></div>
            </div>
        </>
    );

    // Pie de página corrido (páginas sin CTA).
    const renderFoot = () => (
        <div className="prop-mfoot">
            <span>BROKERGY — Soluciones Sostenibles para Eficiencia Energética, S.L.{cobrand?.name ? ` · en colaboración con ${cobrand.name}` : ''}</span>
            <span><a className="m" href="mailto:info@brokergy.es">info@brokergy.es</a> · <a href="tel:623926179">623 926 179</a> · <a href="https://www.brokergy.es">brokergy.es</a></span>
        </div>
    );

    // Hoja 2 cuando alguna opción sube por la vía del FACTOR MULTIPLICADOR: las dos
    // cifras, el calendario, lo que tiene que conseguir y lo que arriesga. Cifras y
    // textos: logic/fmPropuesta.js. Hoja de ALTO FIJO: si se le añade algo, se mide.
    const renderHojaFm = () => {
        const t = hojaFm.txt;
        const varias = hojaFm.opciones.length > 1;
        const eur = (o, v) => `${o.estimada && v === o.fm ? '≈ ' : ''}${formatNumber(v)} €`;
        return (
            <div className="prop-page prop-fm">
                {renderBarra(2)}
                <div className="prop-pb" style={{ paddingTop: '16px' }}>
                    <div className="prop-stag"><span className="prop-sn">+</span><span className="prop-st ver">Nueva normativa · factor multiplicador</span></div>
                    <h2 className="prop-h2">{t.titularPre} <span className="prop-mark">{t.titular}</span></h2>
                    <p className="prop-sintro">{t.intro}</p>

                    {varias ? (
                        <div className="prop-card prop-fmtab">
                            <div className="f"></div>
                            <div className="prop-fmtab-h"><span>Opción</span><span>Vía actual<br /><small>se pide ya · importe firme</small></span><span>Factor multiplicador<br /><small>desde el 15/01/2027 · estimado</small></span></div>
                            {hojaFm.opciones.map((o) => (
                                <div key={o.clave} className="prop-fmtab-r">
                                    <span>{o.titulo}{o.sinAcs && <><br /><small>sin ACS · con el factor, añadiendo el ACS</small></>}</span>
                                    <span>{formatNumber(o.actual)} €{precioCorto(finVig(o.clave)) && <><br /><small>{precioCorto(finVig(o.clave))}</small></>}</span>
                                    <span><b>{eur(o, o.fm)}</b><small> +{formatNumber(o.extra)} €</small>{precioCorto(finFm(o.clave)) && <><br /><small>{precioCorto(finFm(o.clave))}</small></>}</span>
                                </div>
                            ))}
                        </div>
                    ) : (() => {
                        const o = hojaFm.principal;
                        return (
                            <div className="prop-fmcmp">
                                <div className="prop-card prop-fmc vig">
                                    <div className="prop-eyebrow" style={{ color: 'var(--gris)' }}>{t.tarjetaActual.rotulo}</div>
                                    <div className="prop-importe">{formatNumber(o.actual)}<small>€</small></div>
                                    {precioCorto(finVig(o.clave)) && <div className="prop-fmc-p">Ahorro de {precioCorto(finVig(o.clave))}</div>}
                                    <div className="prop-fmc-n"><b>{t.tarjetaActual.b}</b> {t.tarjetaActual.resto}</div>
                                </div>
                                <div className="prop-card prop-fmc">
                                    <div className="f"></div>
                                    <div className="prop-eyebrow">{t.tarjetaFm.rotulo}</div>
                                    <div className="prop-importe">{o.estimada && <small className="pre">≈</small>}{formatNumber(o.fm)}<small>€</small></div>
                                    {precioCorto(finFm(o.clave)) && <div className="prop-fmc-p">Ahorro de {precioCorto(finFm(o.clave))}</div>}
                                    <div className="prop-fmc-chips">
                                        <span className="prop-chip prop-chip-verde">+ {formatNumber(o.extra)} €{t.acs?.vecesTxt ? ` · ${t.acs.vecesTxt}` : ''}</span>
                                        {!t.tarjetaFm.sinChipFecha && <span className="prop-chip prop-chip-crema">Se pide desde el 15/01/2027</span>}
                                    </div>
                                    <div className="prop-fmc-n"><b>{t.tarjetaFm.b}</b> {t.tarjetaFm.resto}</div>
                                </div>
                            </div>
                        );
                    })()}
                    <p className="prop-fmnota">{t.noDoble}</p>

                    <h3 className="prop-h3 prop-fmh3">Cuándo se pide</h3>
                    <div className="prop-card prop-pasos prop-fmcal">
                        <div className="prop-pasos-track"></div>
                        <div className="prop-srow">
                            {t.calendario.map((c, i) => (
                                <div key={c.que} className="prop-ps">
                                    <div className="prop-pn">{String(i + 1).padStart(2, '0')}</div>
                                    <div className="prop-pt">{c.que}</div>
                                    <div className="prop-fmcuando">{c.cuando}</div>
                                    <div className="prop-pd">{c.d}</div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <h3 className="prop-h3 prop-fmh3">Qué hace falta para ir por esta vía</h3>
                    <div className="prop-fmreq">
                        {t.requisitos.map((r) => (
                            <div key={r.t} className="prop-card">
                                <h5><Ico n="check" s={13} w={2.6} />{r.t}</h5>
                                <p>{r.d}</p>
                            </div>
                        ))}
                    </div>

                    <div className="prop-ambar">
                        <div className="prop-ambar-ico"><Ico n="aviso" w={2.2} /></div>
                        <div>
                            <h4>Lo que debe saber antes de decidir</h4>
                            {t.riesgos.map((r) => <p key={r}>{r}</p>)}
                        </div>
                    </div>
                    <div className="prop-ambar ver">
                        <div className="prop-ambar-ico"><Ico n="bombilla" w={2.2} /></div>
                        <div>
                            <h4>¿Por qué vía vamos?</h4>
                            <p>{t.decision}</p>
                        </div>
                    </div>
                </div>
                {renderFoot()}
            </div>
        );
    };

    const handleSendByEmail = () => {
        setSendingEmail(false);
        setEmailSelections(new Set());
        setEmailChoice(true);
    };

    // ⚠ Sin `useCallback`: este es el ÚNICO hook que quedaba por debajo del
    // `return` de «el popup está cerrado», y un hook ahí cambia el número de
    // hooks entre dos renders (React #310, pantalla en blanco). Envolverlo no
    // aportaba nada — solo se usa desde un `onClick={() => …}`, donde su
    // identidad da igual— y subirlo tampoco: lee media docena de cosas que se
    // declaran más abajo.
    const sendEmailToMultiple = async (selectedModes) => {
        setEmailChoice(false);
        setSendingEmail(true);

        // 1. Resolver destinatarios
        setConfirmConfig({ title: 'Preparando...', message: 'Resolviendo datos de contacto...', confirmText: null, cancelText: null });
        const recipients = [];
        for (const mode of selectedModes) {
            let email = null, name = '';
            if (mode === 'CLIENTE') {
                email = clienteInfo?.email || inputs?.email_contacto || inputs?.email || null;
                name = clienteInfo?.name || inputs?.referenciaCliente || 'Cliente';
                if (!email && inputs?.cliente_id) {
                    try {
                        const r = await axios.get(`/api/clientes/${inputs.cliente_id}`);
                        const c = r.data;
                        const uc = c.notificaciones_contacto_activas === true;
                        name = (uc && c.persona_contacto_nombre) ? c.persona_contacto_nombre : (c.nombre_razon_social || name);
                        email = (uc && c.persona_contacto_email) ? c.persona_contacto_email : (c.email || null);
                    } catch (e) { console.warn('[Email] No se pudo obtener email del cliente'); }
                }

            } else if (mode === 'PARTNER') {
                email = partnerInfo?.email || null;
                name = partnerInfo?.name || 'Partner';
                const pidEmail = inputs?.partner_propuesta_id || inputs?.prescriptor_id;
                if (!email && pidEmail) {
                    try {
                        const r = await axios.get(`/api/prescriptores/${pidEmail}`);
                        const uc = r.data.contacto_notificaciones_activas === true;
                        name = uc ? (r.data.nombre_contacto || r.data.acronimo || r.data.razon_social) : (r.data.acronimo || r.data.razon_social || 'Partner');
                        email = uc ? (r.data.email_contacto || r.data.email) : (r.data.email || null);
                    } catch (e) { console.warn('[Email] No se pudo obtener email del partner'); }
                }
            } else if (mode === 'INSTALADOR') {
                email = instaladorInfo?.email || null;
                name = instaladorInfo?.name || 'Instalador';
                if (!email && inputs?.instalador_asociado_id) {
                    try {
                        const r = await axios.get(`/api/prescriptores/${inputs.instalador_asociado_id}`);
                        name = r.data.acronimo || r.data.razon_social || 'Instalador';
                        email = r.data.email || null;
                    } catch (e) { console.warn('[Email] No se pudo obtener email del instalador'); }
                }
            } else if (mode === 'OTRO') {
                name = manualContact.name || 'Otro contacto';
                email = manualContact.email || null;
            }
            recipients.push({ email, mode, name });

        }

        // 2. Validar emails
        const missing = recipients.filter(r => !r.email || !r.email.includes('@'));
        if (missing.length > 0) {
            const msgList = missing.map(r => `• ${r.name || r.mode}: sin email registrado`).join('\n');
            setConfirmConfig({ title: 'Faltan emails', message: `❌ No se puede enviar a:\n${msgList}`, confirmText: 'Aceptar', onConfirm: () => { setConfirmConfig(null); setSendingEmail(false); } });
            return;
        }

        // 3. Generar HTML de la propuesta (una vez)
        const element = proposalRef.current;
        if (!element) { setConfirmConfig({ title: 'Error', message: '❌ No se puede acceder al contenido de la propuesta.', confirmText: 'Aceptar', onConfirm: () => { setConfirmConfig(null); setSendingEmail(false); } }); return; }
        const fullHtml = `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1.0">${FUENTES_PROPUESTA}<style>${baseCss} body{margin:0;padding:0;background:#e5e7eb;display:flex;justify-content:center;align-items:flex-start;min-height:100vh;font-family:'Inter',sans-serif;}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}.web-document-container{width:100%;min-height:1123px;background:white;margin:0;}@media screen{.web-document-container{max-width:794px;margin:40px auto;box-shadow:0 20px 25px -5px rgba(0,0,0,.1);border-radius:8px;overflow:hidden;}}@media print{body{background:white;display:block;}.web-document-container{margin:0;max-width:100%;width:100%;border-radius:0;}}</style></head><body><div class="web-document-container"><div class="prop-wrapper-inner">${element.innerHTML}</div></div></body></html>`;

        const f = result || {};
        const fAero = cifrasPropuesta(finPrincipal(f, 'aero')) || {};
        const f80 = cifrasPropuesta(f.financialsRes080) || {};
        const isReforma = !!inputs?.isReforma;
        const isOnlyReforma = isReforma && inputs?.comparativaReforma === false;
        const isBoth = isReforma && inputs?.comparativaReforma !== false;
        const clienteName = clienteInfo?.name || inputs?.referenciaCliente || '';

        // 4. Enviar a cada destinatario
        const results = [];
        for (let i = 0; i < recipients.length; i++) {
            const { email, mode, name } = recipients[i];
            const isB2B = mode === 'PARTNER' || mode === 'INSTALADOR';
            setConfirmConfig({ title: `Enviando ${i + 1}/${recipients.length}...`, message: `Enviando a ${name} (${email})...`, confirmText: null, cancelText: null });
            try {
                const summaryData = {
                    id: displayId, urlId,
                    mode,
                    clienteName: isB2B ? clienteName : undefined,
                    isReforma, isOnlyReforma, isBoth,
                    caeBonus: `${formatNumber(Math.round(fAero.caeBonus || 0))} €`,
                    irpfDeduction: `${formatNumber(Math.round(fAero.irpfDeduction || 0))} €`,
                    totalAyuda: `${formatNumber(Math.round(fAero.totalAyuda || 0))} €`,
                    fAero: { caeBonus: `${formatNumber(Math.round(fAero.caeBonus || 0))} €`, irpfDeduction: `${formatNumber(Math.round(fAero.irpfDeduction || 0))} €`, totalAyuda: `${formatNumber(Math.round(fAero.totalAyuda || 0))} €` },
                    f80: isReforma ? { caeBonus: `${formatNumber(Math.round(f80.caeBonus || 0))} €`, irpfDeduction: `${formatNumber(Math.round(f80.irpfDeduction || 0))} €`, totalAyuda: `${formatNumber(Math.round(f80.totalAyuda || 0))} €` } : null,
                    htmlTable: ''
                };
                const r = await postEmail('/api/pdf/send-proposal', { html: fullHtml, to: email, userName: name, summaryData }, undefined, { timeout: 90000 });
                results.push({ name, ok: r.data?.success === true });
            } catch (e) {
                results.push({ name, ok: false, error: e.response?.data?.message || e.message });
            }
        }

        // 5. ENVIADA con cualquier envío que salga bien, también solo al instalador (2026-10-14)
        if (results.some(r => r.ok)) {
            try { await axios.patch(`/api/oportunidades/${inputs.id_oportunidad}/estado`, { nuevo_estado: 'ENVIADA', porEnvio: true }); } catch (e) { console.warn('[Email] No se pudo actualizar estado'); }
        }

        // 6. Log manual recipient in history
        if (selectedModes.includes('OTRO')) {
            const manualResult = results.find(r => r.name === (manualContact.name || 'Otro contacto'));
            if (manualResult?.ok) {
                try {
                    await axios.post(`/api/oportunidades/${inputs.id_oportunidad}/comentarios`, {
                        comentario: `[SISTEMA] Propuesta enviada por Email a contacto manual: ${manualContact.name || 'Sin nombre'} (${manualContact.email})`
                    });
                } catch (e) { console.warn('[Email] No se pudo registrar en historial'); }
            }
        }


        const allOk = results.every(r => r.ok);
        const summary = results.map(r => `${r.ok ? '✅' : '❌'} ${r.name}${!r.ok && r.error ? ': ' + r.error : ''}`).join('\n');
        setConfirmConfig({ title: allOk ? '¡Correos enviados!' : 'Resultado del envío', message: summary, confirmText: 'Aceptar', onConfirm: () => setConfirmConfig(null) });
        setSendingEmail(false);
    };



    // ── Copiar el enlace de aceptación ──────────────────────────────────────
    // El acuse va EN EL PROPIO BOTÓN y no en un popup: es una acción de un
    // segundo, y un modal para decir "copiado" obliga a cerrarlo antes de poder
    // pegar el enlace donde ibas.
    //
    // `navigator.clipboard` no existe fuera de contexto seguro (http:// que no
    // sea localhost), así que hay un plan B con textarea + execCommand: sin él
    // el botón se queda mudo y parece roto en vez de haber fallado.
    const handleCopySignUrl = async () => {
        const url = `${APP_URL}/firma/${urlId}`;
        let ok = false;
        try {
            await navigator.clipboard.writeText(url);
            ok = true;
        } catch {
            try {
                const ta = document.createElement('textarea');
                ta.value = url;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                ok = document.execCommand('copy');
                document.body.removeChild(ta);
            } catch { ok = false; }
        }
        setCopiedLink(ok ? 'ok' : 'fail');
        if (!ok) {
            // Si no se pudo copiar, se enseña el enlace para poder copiarlo a
            // mano: quedarse sin el enlace Y sin poder verlo es lo peor posible.
            showAlert(`No se ha podido copiar automáticamente. Este es el enlace:\n\n${url}`, 'Copia el enlace a mano', 'warning');
            setTimeout(() => setCopiedLink(null), 2600);
            return;
        }

        // ── Copiar el enlace ES ENTREGAR la propuesta ───────────────────────
        // Lo que hay al otro lado es el formulario de aceptación: en cuanto el
        // cliente lo firma, la oportunidad pasa a ACEPTADA y nace el expediente.
        // Si copiar no dejara rastro, tendríamos una propuesta aceptada de la
        // que no existe copia, la oportunidad habría saltado de "PTE ENVIAR" a
        // ACEPTADA sin pasar por ENVIADA, y el enlace serviría una vista web
        // vieja o ninguna. Así que hace lo mismo que un envío salvo mandar el
        // mensaje: archiva su versión, guarda la vista web y pasa a ENVIADA.
        //
        // Va DESPUÉS de copiar y sin bloquear: `navigator.clipboard` necesita el
        // gesto del usuario, y esperar a la red antes de escribir el portapapeles
        // lo pierde en algunos navegadores.
        if (!inputs?.id_oportunidad) return;
        setRegistrandoEnlace(true);
        try {
            const reg = await axios.post(`/api/oportunidades/${inputs.id_oportunidad}/propuesta/version`, {
                html: getProposalPdfHtml(),
                htmlWeb: getProposalEmailHtml(),
                marcarEnviada: true,
                destinatarios: [],
                canales: ['enlace'],
                versionImpresa: versionActual,
                result,
                inputs,
            }, { timeout: 120000 });

            const v = reg.data?.version;
            if (v) {
                await axios.patch(`/api/oportunidades/${inputs.id_oportunidad}/propuesta/version/${v}`, {
                    envios: [{ channel: 'enlace', status: 'ok', text: 'enlace copiado' }],
                    cambios: reg.data?.cambios || '',
                }).catch(() => { });
                // Mismo camino que el envío: es la ruta que además mueve la
                // carpeta de Drive al estado que toca.
                await axios.patch(`/api/oportunidades/${inputs.id_oportunidad}/estado`, { nuevo_estado: 'ENVIADA', porEnvio: true }).catch(() => { });
                setVersionInfo(prev => ({
                    ...(prev || {}),
                    versiones: [...(prev?.versiones || []), { v, fecha: new Date().toISOString(), canales: ['enlace'] }],
                    vigente: { v, fecha: new Date().toISOString(), canales: ['enlace'] },
                    siguiente: v + 1,
                }));
                setCopiedLink('registrado');
            }
        } catch (e) {
            // El enlace YA está en el portapapeles: el fallo del registro no
            // puede presentarse como si no se hubiera copiado.
            setCopiedLink('sin-registrar');
            console.error('[propuesta] no se pudo registrar la entrega por enlace:', e.message);
        } finally {
            setRegistrandoEnlace(false);
            setTimeout(() => setCopiedLink(null), 4000);
        }
    };

    const handleSaveToDrive = async () => {
        if (!inputs.id_oportunidad || !inputs.drive_folder_id) {
            const confirmed = await showConfirm(
                "Para guardar en Google Drive, primero debes guardar el expediente del cliente en el sistema. ¿Deseas guardarlo ahora?",
                'Expediente no Guardado',
                'warning'
            );
            if (confirmed) {
                onSaveRequest();
            }
            return;
        }

        setSavingToDrive(true);
        try {
            const fullHtml = `
                <!DOCTYPE html>
                <html>
                <head>
                    <meta charset="UTF-8">
                    ${FUENTES_PROPUESTA}
                    <style>
                        ${baseCss}
                        body { margin: 0; padding: 0; background: white; }
                        * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
                    </style>
                </head>
                <body>
                    <div class="prop-wrapper-inner">
                        ${proposalRef.current.innerHTML}
                    </div>
                </body>
                </html>
            `;

            // BORRADOR, no versión: guardar no es enviar, y el contador de
            // versiones tiene que seguir significando "lo que ha visto el
            // cliente". Se reemplaza a sí mismo — antes cada pulsación dejaba
            // otra copia con el mismo nombre (Drive lo permite) y en la carpeta
            // quedaban PDFs indistinguibles entre sí.
            const response = await axios.post(
                `/api/oportunidades/${inputs.id_oportunidad}/propuesta/borrador`,
                { html: fullHtml },
                { timeout: 90000 }
            );

            if (response.data.success) {
                showAlert(`La propuesta se ha guardado como borrador en "${response.data.subcarpeta}" dentro de la carpeta del cliente. Reemplaza al borrador anterior: las versiones enviadas se archivan aparte al enviarlas.`, "Guardado en Drive", "success");
            } else {
                throw new Error(response.data.message || "Respuesta fallida del servidor");
            }
        } catch (err) {
            console.error('Error saving to Drive:', err);
            const msg = err.response?.data?.message || err.message || 'Error desconocido';
            showAlert("No se pudo guardar la propuesta en Drive: " + msg, "Error de Guardado", "error");
        } finally {
            setSavingToDrive(false);
        }
    };


    return (
        // Sin cierre al clicar fuera: los popups hijos (envío, anexos, WhatsApp) se
        // montan DENTRO de este backdrop, así que cualquier clic dentro de ellos
        // burbujeaba hasta aquí y cerraba la vista previa entera. Solo cierran la X
        // y el botón Cerrar (mismo criterio que clientes/partners y los modales de envío).
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4 bg-bkg-deep/60 backdrop-blur-md animate-fade-in">
            <div className="bg-bkg-surface/95 backdrop-blur-2xl rounded-2xl max-w-6xl w-full h-[92vh] flex flex-col overflow-hidden border border-white/10 shadow-3xl relative">

                <div className="flex flex-wrap justify-between items-center gap-3 p-5 max-md:p-4 bg-white/[0.03] border-b border-white/[0.08] backdrop-blur-md">
                    <h3 className="text-white font-black text-base sm:text-xl flex items-center gap-3 tracking-tight">
                        <div className="w-10 h-10 rounded-xl bg-brand/10 flex items-center justify-center border border-brand/20 max-md:hidden">
                            <span className="text-brand text-xl">📄</span>
                        </div>
                        Vista Previa de Propuesta
                    </h3>
                    <div className="flex flex-wrap gap-2 sm:gap-3 justify-end max-md:w-full">
                        {/* Comparativa de CEE: se decide aquí, viéndola. Ocupa dos
                            líneas en la tabla más un párrafo en las notas, así que
                            en una propuesta cargada es lo primero que se quita.
                            Solo sale si hay comparativa que ofrecer (si el CEE
                            aportado y uno nuevo dan lo mismo, ni aparece). */}
                        {ceeComparison && (
                            <button
                                onClick={() => setIncludeCeeComp(v => !v)}
                                title={includeCeeComp
                                    ? 'Quitar de la propuesta la comparativa "con tu CEE / con un CEE nuevo"'
                                    : 'Mostrar en la propuesta la comparativa "con tu CEE / con un CEE nuevo"'}
                                className={`h-12 px-3 flex items-center gap-2 rounded-2xl border transition-all shrink-0 active:scale-95 ${
                                    includeCeeComp
                                        ? 'text-brand border-brand/40 bg-brand/10 hover:bg-brand/20'
                                        : 'text-white/30 border-transparent hover:text-white/60 hover:bg-white/5 hover:border-white/10'
                                }`}
                            >
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
                                    {includeCeeComp
                                        ? <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                        : <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.477 0-8.268-2.943-9.542-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.542 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />}
                                </svg>
                                <span className="text-[10px] font-black uppercase tracking-wider whitespace-nowrap max-md:hidden">Opción CEE</span>
                            </button>
                        )}

                        {/* FACTOR MULTIPLICADOR: se decide AQUÍ, viéndolo, antes de
                            enviar (Fran, 11/11/2026). Apagado, la propuesta no dice
                            nada del FM (línea del bono, hoja 2 y mensaje aparte) y
                            queda guardado en la oportunidad. Solo el equipo interno,
                            y solo si hay FM que ofrecer. */}
                        {fmOfrecible && (
                            <button
                                onClick={() => setIncludeFc(v => !v)}
                                disabled={guardandoFm}
                                title={cierto(inputs?.ruta_fm)
                                    ? 'Esta oportunidad va por la vía del factor multiplicador: la propuesta lo cuenta siempre.'
                                    : includeFc
                                        ? 'Quitar de la propuesta el factor multiplicador: la línea de la fila del bono, la hoja 2 y el mensaje aparte. Queda guardado en la oportunidad.'
                                        : 'La propuesta NO dice nada del factor multiplicador. Pulsa para volver a incluirlo (línea del bono, hoja 2 y mensaje aparte).'}
                                className={`h-12 px-3 flex items-center gap-2 rounded-2xl border transition-all shrink-0 active:scale-95 disabled:opacity-60 ${
                                    includeFc
                                        ? 'text-violet-300 border-violet-400/40 bg-violet-500/10 hover:bg-violet-500/20'
                                        : 'text-amber-300/80 border-amber-400/30 bg-amber-400/5 hover:bg-amber-400/10'
                                }`}
                            >
                                {guardandoFm ? (
                                    <div className="w-5 h-5 border-2 border-violet-300/20 border-t-violet-300 rounded-full animate-spin" />
                                ) : (
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
                                        {includeFc
                                            ? <path strokeLinecap="round" strokeLinejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                                            : <path strokeLinecap="round" strokeLinejoin="round" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.477 0-8.268-2.943-9.542-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l3.59 3.59m0 0A9.953 9.953 0 0112 5c4.478 0 8.268 2.943 9.542 7a10.025 10.025 0 01-4.132 5.411m0 0L21 21" />}
                                    </svg>
                                )}
                                <span className="text-[10px] font-black uppercase tracking-wider whitespace-nowrap max-md:hidden">
                                    {includeFc ? 'Factor M.' : 'Sin factor M.'}
                                </span>
                            </button>
                        )}

                        {/* Botón COPIAR ENLACE DE ACEPTACIÓN */}
                        {/* El MISMO enlace que va dentro del mensaje de envío
                            (`signUrlPlain`), para pasárselo al cliente por donde
                            estés hablando con él sin mandarle el mensaje entero.
                            No sustituye al envío: ese sella la versión y marca la
                            oportunidad como ENVIADA — copiar el enlace no hace ni
                            una cosa ni la otra.

                            ADMIN-only, igual que el botón de ENVIAR de esta misma
                            barra: pasarle el enlace al cliente es ponerle la
                            propuesta en la mano, así que no puede tener menos
                            control que mandársela por correo. */}
                        {user?.rol === 'ADMIN' && (
                        <button
                            onClick={handleCopySignUrl}
                            disabled={registrandoEnlace}
                            title="Copiar el enlace de aceptación para pasárselo al cliente. Queda registrado como entrega: archiva su versión y marca la oportunidad como ENVIADA."
                            className={`h-12 px-3 flex items-center gap-2 rounded-2xl border transition-all shrink-0 active:scale-95 ${
                                copiedLink === 'ok' || copiedLink === 'registrado' ? 'text-green-400 border-green-400/40 bg-green-400/10'
                                : copiedLink === 'fail' ? 'text-red-400 border-red-400/40 bg-red-400/10'
                                : copiedLink === 'sin-registrar' ? 'text-amber-400 border-amber-400/40 bg-amber-400/10'
                                : 'text-white/40 border-transparent hover:text-brand hover:bg-white/5 hover:border-white/10'}`}
                        >
                            {registrandoEnlace ? (
                                <div className="w-5 h-5 border-2 border-brand/20 border-t-brand rounded-full animate-spin" />
                            ) : (copiedLink === 'ok' || copiedLink === 'registrado') ? (
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.5}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                                </svg>
                            ) : (
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.6}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 010 5.656l-3 3a4 4 0 01-5.656-5.656l1.5-1.5M10.172 13.828a4 4 0 010-5.656l3-3a4 4 0 015.656 5.656l-1.5 1.5" />
                                </svg>
                            )}
                            {/* El acuse dice si además quedó REGISTRADO: el enlace
                                lleva a la aceptación, así que saber que la entrega
                                consta es tan importante como saber que se copió. */}
                            <span className="text-[10px] font-black uppercase tracking-wider whitespace-nowrap max-md:hidden">
                                {registrandoEnlace ? 'Registrando…'
                                    : copiedLink === 'registrado' ? `¡Copiado! · v${versionInfo?.vigente?.v || ''} registrada`
                                    : copiedLink === 'ok' ? '¡Copiado!'
                                    : copiedLink === 'sin-registrar' ? 'Copiado · sin registrar'
                                    : copiedLink === 'fail' ? 'No se pudo'
                                    : 'Copiar enlace'}
                            </span>
                        </button>
                        )}

                        {/* Botón AÑADIR ANEXOS */}
                        <button
                            onClick={() => setIsAnexosOpen(true)}
                            title="Añadir presupuesto u otros anexos"
                            className="text-white/40 hover:text-brand w-12 h-12 flex items-center justify-center transition-all hover:bg-white/5 rounded-2xl border border-transparent hover:border-white/10 shrink-0 group active:scale-90 relative"
                        >
                            <svg className="w-8 h-8 transition-transform group-hover:scale-110" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.2}>
                                <path strokeLinecap="round" strokeLinejoin="round" d="M15.172 7l-6.586 6.586a2 2 0 102.828 2.828l6.414-6.586a4 4 0 00-5.656-5.656l-6.415 6.585a6 6 0 108.486 8.486L20.5 13" />
                            </svg>
                            {attachments.length > 0 && (
                                <div className="absolute top-1 right-0 w-4 h-4 bg-brand text-black text-[9px] font-black rounded-full flex items-center justify-center shadow-md">
                                    {attachments.length}
                                </div>
                            )}
                        </button>

                        {/* Botón ENVIAR (unificado: Email + WhatsApp) — solo ADMIN */}
                        {user?.rol === 'ADMIN' && (
                        <button
                            data-robot="abrir-envio"
                            onClick={() => setEnviarOpen(true)}
                            title="Enviar propuesta al cliente (Email / WhatsApp)"
                            className="text-white/40 hover:text-brand w-12 h-12 flex items-center justify-center transition-all hover:bg-white/5 rounded-2xl border border-transparent hover:border-white/10 shrink-0 group active:scale-90"
                        >
                            <div className="relative flex items-center justify-center group-hover:drop-shadow-[0_0_8px_rgba(255,109,0,0.3)]">
                                <svg className="w-8 h-8 transition-transform group-hover:rotate-12 group-hover:-translate-y-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.4}>
                                    <path strokeLinecap="round" strokeLinejoin="round" d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8" />
                                </svg>
                                <div className="absolute top-0 -right-0.5 w-2.5 h-2.5 bg-brand rounded-full border border-dark animate-pulse shadow-[0_0_6px_rgba(255,109,0,0.5)]" />
                            </div>
                        </button>
                        )}

                        {/* Botón ARCHIVAR EN DRIVE (Carpeta + Flecha) - Solo ADMIN */}
                        {user?.rol === 'ADMIN' && (
                            <button
                                onClick={handleSaveToDrive}
                                disabled={savingToDrive}
                                title="Guardar propuesta en la carpeta Drive del cliente"
                                className="text-white/40 hover:text-brand w-12 h-12 flex items-center justify-center transition-all hover:bg-white/5 rounded-2xl border border-transparent hover:border-white/10 shrink-0 group active:scale-90"
                            >
                                {savingToDrive ? (
                                    <div className="w-6 h-6 border-2 border-brand/20 border-t-brand rounded-full animate-spin" />
                                ) : (
                                    <div className="relative flex items-center justify-center group-hover:drop-shadow-[0_0_8px_rgba(255,109,0,0.3)]">
                                        {/* Icono de Carpeta */}
                                        <svg className="w-9 h-9 transition-transform group-hover:-translate-y-0.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={1.2}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z" />
                                        </svg>
                                        {/* Flecha de descarga */}
                                        <div className="absolute inset-0 flex items-center justify-center pt-2">
                                            <svg className="w-3.5 h-3.5 text-brand animate-bounce-subtle" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                                <path strokeLinecap="round" strokeLinejoin="round" d="M12 5v13m0 0l-4-4m4 4l4-4" />
                                            </svg>
                                        </div>
                                    </div>
                                )}
                            </button>
                        )}

                        <button
                            onClick={handleDownloadPdf}
                            disabled={generating}
                            className="bg-brand hover:scale-105 active:scale-95 text-black font-black px-5 sm:px-8 py-2.5 rounded-xl transition-all flex items-center gap-2 disabled:opacity-50 shadow-lg shadow-brand/20 max-md:flex-1 max-md:justify-center"
                        >
                            {generating ? 'Generando...' : 'Descargar PDF'}
                            {!generating && (
                                <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4" />
                                </svg>
                            )}
                        </button>
                        <button
                            onClick={onClose}
                            className="text-white/20 hover:text-white p-3 rounded-full hover:bg-white/5 border border-white/0 hover:border-white/10 transition-all"
                        >
                            <svg className="w-6 h-6" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M6 18L18 6M6 6l12 12" />
                            </svg>
                        </button>
                    </div>
                </div>

                <div ref={containerRef} className="flex-1 overflow-auto bg-neutral-900/50 p-4 sm:p-12 flex justify-center custom-scrollbar relative">

                    {/* Zoom de la vista previa — solo móvil. Flotante y abajo a la
                        derecha para no tapar el documento ni la barra de acciones. */}
                    <div className="md:hidden fixed bottom-24 right-4 z-30 flex flex-col gap-1 rounded-2xl border border-white/10 bg-black/70 backdrop-blur p-1 shadow-2xl">
                        <button onClick={() => setZoomManual(z => Math.min(4, +(z + 0.5).toFixed(2)))}
                            aria-label="Ampliar" className="w-11 h-11 rounded-xl text-white/70 active:bg-white/10 text-xl font-black leading-none">+</button>
                        <button onClick={() => setZoomManual(1)}
                            aria-label="Ajustar a la pantalla"
                            className={`w-11 h-9 rounded-xl text-[9px] font-black uppercase tracking-wider ${zoomManual === 1 ? 'text-white/30' : 'text-brand'}`}>
                            {Math.round(scale * zoomManual * 100)}%
                        </button>
                        <button onClick={() => setZoomManual(z => Math.max(1, +(z - 0.5).toFixed(2)))}
                            aria-label="Reducir" className="w-11 h-11 rounded-xl text-white/70 active:bg-white/10 text-xl font-black leading-none">−</button>
                    </div>

                    <div className="prop-wrapper" style={{ transform: `scale(${scale * zoomManual})`, transformOrigin: 'top center', marginBottom: (scale * zoomManual) < 1 ? `-${1123 * totalPages * (1 - scale * zoomManual)}px` : '0', height: `${1123 * totalPages + 100}px` }}>
                        <style dangerouslySetInnerHTML={{ __html: CARAS_PROPUESTA }} />
                        <div ref={proposalRef} className="prop-wrapper-inner" style={{ fontFamily: 'var(--font-family)' }}>
                            <style dangerouslySetInnerHTML={{ __html: baseCss }} />

                            {anexoPosition === 'before' && renderAnexos()}

                            {/* <!-- PAGINA 1 --> */}
                            <div ref={page1Ref} className={`prop-page${fit.compact ? ' prop-compact' : ''}`} style={fit.vars || undefined}>
                                <div className="prop-filete"></div>
                                <div className="prop-halo"></div>
                                <div className="prop-bar">
                                    <img className="prop-logo" src={brokergyMarca} alt="BROKERGY" />
                                    <div className="prop-bar-meta">
                                        <span className="prop-exp">Propuesta Nº {displayId}{marcaVersion ? ` · v${versionActual}` : ''}</span>
                                        <div className="prop-bar-fecha"><b>{formattedDate}</b> · válida hasta <b>{formattedValidDate}</b>{marcaVersion && ' · esta versión anula y sustituye a las anteriores'}</div>
                                    </div>
                                </div>

                                <div className="prop-pb" style={fit.zoom ? { paddingTop: 'var(--e-top)', zoom: fit.zoom } : { paddingTop: 'var(--e-top)' }}>
                                    {/* Sin foto de fachada el titular va suelto, exactamente como
                                        siempre: no se envuelve en la fila ni se reserva el hueco. */}
                                    {fachadaFoto ? (
                                        <div className="prop-head">
                                            <div className="prop-head-txt">
                                                <div className="prop-eyebrow">Propuesta de Bono Energético CAE</div>
                                                <h2 className="prop-h1">Propuesta de <span className="prop-mark">Bono Energético CAE</span> y servicios de eficiencia energética</h2>
                                                <div className="prop-h1sub">Resumen personalizado de ayudas, subvenciones y deducciones fiscales</div>
                                            </div>
                                            <div className="prop-headshot"><img src={fachadaFoto} alt="Fachada del inmueble" /></div>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="prop-eyebrow">Propuesta de Bono Energético CAE</div>
                                            <h2 className="prop-h1">Propuesta de <span className="prop-mark">Bono Energético CAE</span> y servicios de eficiencia energética</h2>
                                            <div className="prop-h1sub">Resumen personalizado de ayudas, subvenciones y deducciones fiscales</div>
                                        </>
                                    )}

                                    {/* La cifra protagonista va ANTES del colaborador: es lo
                                        que el cliente viene a leer. En la comparativa a dos
                                        columnas no hay un único "total": las cifras se quedan
                                        en el pie de cada tabla para poder compararlas. */}
                                    {!isBoth && renderHero(isOnlyReforma ? f80 : f)}

                                    {/* La chapa va JUNTO a la cifra: la inversión neta y el
                                        "% cubierto" salen del presupuesto, y es ahí donde se
                                        leen como cerrados. */}
                                    {presEstimado && (
                                        <div className="prop-estbadge">
                                            <Ico n="aviso" s={13} w={2.4} /> Presupuesto estimado — propuesta provisional
                                        </div>
                                    )}

                                    {/* Con instalador asociado la tarjeta es de co-branding; sin él, el
                                        hueco se usa para captarlo. La obra la ejecuta un instalador sí o
                                        sí, y cuanto antes hable con nosotros menos se atasca el CAE. */}
                                    <div className="prop-card prop-cobrand">
                                        <div className="prop-cobrand-logo"><img src={brokergyLogo} alt="BROKERGY" /></div>
                                        {cobrand ? (
                                            <>
                                                <div className="prop-cobrand-x">×</div>
                                                {cobrand.logo && <div className="prop-cochip"><img src={cobrand.logo} alt={cobrand.name || ''} /></div>}
                                                <div className="prop-cobrand-txt">
                                                    {cobrand.name && <div className="prop-cobrand-name">{cobrand.name}</div>}
                                                    <div className="prop-cobrand-sub">{cobrand.esInstalador ? 'Instalador colaborador' : 'Colaborador'} de la red BROKERGY · propuesta conjunta</div>
                                                    {/* La bonificación va DENTRO de la tarjeta del colaborador: es
                                                        lo que la colaboración le da al cliente. */}
                                                    {servicio.gratis && (
                                                        <div className="prop-copromo">
                                                            <div>
                                                                <div className="prop-copromo-t"><Ico n="regalo" s={13} w={2.4} />Ventaja por esta colaboración</div>
                                                                <div className="prop-copromo-d">Certificados energéticos, tasas y gestión del CAE</div>
                                                            </div>
                                                            <div className="prop-copromo-v"><s>{fmtEur2(servicio.tarifa)}</s><span>0 €</span></div>
                                                        </div>
                                                    )}
                                                </div>
                                            </>
                                        ) : (
                                            <div className="prop-cobrand-cta">
                                                <p className="t">¿Ya tiene instalador para la obra?</p>
                                                <p className="d"><b>Si aún no lo tiene</b>, encuéntrelo en nuestro Escaparate de Instaladores: profesionales que ya trabajan con BROKERGY y conocen el procedimiento del CAE — <a href="https://instaladores.brokergy.es/escaparate" target="_blank" rel="noopener noreferrer">instaladores.brokergy.es/escaparate</a></p>
                                                <p className="d"><b>Si ya cuenta con uno</b>, dígale que contacte con nosotros antes de empezar la obra: coordinamos con él la documentación técnica desde el primer día para que todo salga bien y su ayuda llegue completa.</p>
                                            </div>
                                        )}
                                    </div>

                                    {/* Sin colaborador la promoción no tiene tarjeta donde ir: va
                                        en su propia franja, debajo. */}
                                    {servicio.gratis && !cobrand && (
                                        <div className="prop-promo">
                                            <div className="prop-tile ver s"><Ico n="regalo" s={16} /></div>
                                            <div className="prop-promo-txt">
                                                <div className="prop-promo-t">{servicio.promocion}</div>
                                                <div className="prop-promo-d">Le hacemos sin coste los certificados energéticos inicial y final, sus tasas de registro y toda la gestión del Bono CAE.</div>
                                            </div>
                                            <div className="prop-copromo-v"><s>{fmtEur2(servicio.tarifa)}</s><span>0 €</span></div>
                                        </div>
                                    )}

                                    <div className="prop-meta">
                                        <div><div className="prop-meta-l">Cliente</div><div className="prop-meta-v">{inputs?.referenciaCliente || 'Sin Asignar'}</div></div>
                                        <div><div className="prop-meta-l">Ref. catastral</div><div className="prop-meta-v mono">{inputs?.rc || 'MANUAL'}</div></div>
                                        <div><div className="prop-meta-l">Dirección</div><div className="prop-meta-v">{inputs?.direccion || inputs?.address || '---'}</div></div>
                                    </div>

                                    <div className="prop-sec">
                                    <div className="prop-stag"><span className="prop-sn">1</span><span className="prop-st">Desglose</span></div>
                                    <h3 className="prop-stitle">Análisis de subvenciones y deducciones</h3>
                                    <p className="prop-sintro">
                                        {hideBudget
                                            ? 'Hemos analizado su actuación de mejora energética y calculado la ayuda a la que puede optar. El Bono Energético CAE se calcula sobre el ahorro de energía certificado, no sobre el coste de la obra, por eso podemos darle el importe con independencia del presupuesto.'
                                            : isBoth
                                                ? 'Hemos comparado su inversión actual en aerotermia frente a una reforma energética integral. Aquí tiene el desglose de ambas opciones:'
                                                : isReforma
                                                    ? 'Hemos analizado su proyecto de reforma energética y calculado las ayudas máximas a las que puede acceder. Este es el desglose personalizado de su propuesta.'
                                                    : 'Hemos analizado su proyecto de mejora energética y calculado las ayudas máximas a las que puede acceder. Este es el desglose personalizado de su propuesta.'
                                        }
                                    </p>

                                    <div id="proposal-financial-capture" className={isBoth ? 'prop-fgrid' : ''}>
                                        {/* TABLA 1: AEROTERMIA (Siempre que no sea OnlyReforma) */}
                                        {!isOnlyReforma && (
                                            <div className={isBoth ? 'prop-fcol' : ''}>
                                                {isBoth && <div className="prop-ftable-title"><i style={{ background: 'var(--naranja)' }}></i> Opción 1: Aerotermia</div>}
                                                    <div className="prop-ftable">
                                                        <div className="prop-fth"><span>Concepto</span><span>Importe</span></div>
                                                        {!hideBudget && <div className="prop-ftr"><span className="prop-fl">Inversión sustitución de caldera por aerotermia {ivaSuffix(f)}{presEstimado && <small className="est"> (ESTIMADA)</small>}</span><span className="prop-fv">{formatNumber(f.presupuesto)} €</span></div>}
                                                        {!hideBudget && f.presupuestoFotovoltaica > 0 && (
                                                            <div className="prop-ftr"><span className="prop-fl">Instalación fotovoltaica {ivaSuffix(f)}</span><span className="prop-fv">{formatNumber(f.presupuestoFotovoltaica)} €</span></div>
                                                        )}
                                                        <div className="prop-ftr"><span className="prop-fl">Bono Energético CAE <small>(Ingreso Bruto){viaFmPrincipal === 'aero' ? ' · vía factor multiplicador' : ''}</small> {ivaSuffixCae(f)}{ceeComparison && includeCeeComp && !inputs?.isReforma && (<><br /><small className="cee">Con tu CEE: {formatNumber(Math.round(ceeComparison.conCee.cae))} € · con un CEE nuevo BROKERGY: {formatNumber(Math.round(ceeComparison.ceeNuevo.cae))} € (tú eliges)</small></>)}{lineaHibrida && (<><br /><small className={lineaHibrida.tono === 'mas' ? 'mas' : 'menos'}>{lineaHibrida.texto}</small></>)}{lineaPrecioCae(f) && (<><br /><small className="cee">{lineaPrecioCae(f)}</small></>)}{lineaIrpfBono(f) && (<><br /><small className="irpf">{lineaIrpfBono(f)}</small></>)}{fmAero && (<><br /><small className="mas">{hojaFm.txt.linea(fmAero)}</small></>)}{fmAero && precioCorto(viaOtra('aero')) && (<><br /><small className="mas">Por esa vía: ahorro de {precioCorto(viaOtra('aero'))}</small></>)}</span><span className="prop-fv grn">{hideBudget ? '' : '– '}{formatNumber(f.caeBonus)} €</span></div>

                                                        {f.irpfCaeAmount > 0 && (
                                                            <div className="prop-ftr">
                                                                <span className="prop-fl">Impuestos aplicables por cobro de ayuda CAE <small>(Estimado)</small>{lineaIrpfImpuesto(f) && (<><br /><small className="irpf">{lineaIrpfImpuesto(f)}</small></>)}</span>
                                                                <span className="prop-fv">+ {formatNumber(f.irpfCaeAmount)} €</span>
                                                            </div>
                                                        )}

                                                    {f.caeMaintenanceCost > 0 && (
                                                        <div className="prop-ftr">
                                                            <span className="prop-fl">Honorarios BROKERGY <small>(nada por adelantado · se descuentan del bono una vez cobrada la ayuda)</small></span>
                                                            <span className="prop-fv">+ {formatNumber(f.caeMaintenanceCost)} €</span>
                                                        </div>
                                                    )}

                                                    {f.itpCost > 0 && (
                                                        <div className="prop-ftr">
                                                            <span className="prop-fl">Ajuste Fiscal: Notaría e ITP</span>
                                                            <span className="prop-fv">+ {formatNumber(f.itpCost)} €</span>
                                                        </div>
                                                    )}

                                                    {!hideBudget && f.irpfCap > 0 && Array.from({ length: Math.max(1, f.numOwners || 1) }).map((_, index) => (
                                                        <div key={`owner-${index}`} className="prop-ftr">
                                                            <span className="prop-fl">Deducción en el IRPF Propietario {index + 1} <small>({f.irpfRate}%, Límite {formatNumber(f.irpfCap)} €)</small></span>
                                                            <span className="prop-fv grn">– {formatNumber(f.irpfDeductionPerOwner || f.irpfDeduction)} €</span>
                                                        </div>
                                                    ))}

                                                    {/* Los totales CIERRAN la tabla en todas las propuestas: una
                                                        tabla que termina en la deducción se lee como cortada
                                                        (petición del 24/09/2026). Con una sola opción la ayuda
                                                        total y el % cubierto ya son la cifra protagonista de
                                                        arriba, así que cierra la inversión neta; en la
                                                        comparativa van los tres, que es donde se comparan. */}
                                                    {!hideBudget && (
                                                        <>
                                                            {isBoth && (
                                                                <>
                                                                    <div className="prop-ftaids">
                                                                        <span className="prop-fl">Ayuda total estimada</span>
                                                                        <span className="prop-fv">{formatNumber(f.totalBeneficioFiscal || f.totalAyuda)} €</span>
                                                                    </div>
                                                                    <div className="prop-ftpct">
                                                                        <span className="prop-fl">% cubierto por las ayudas</span>
                                                                        <span className="prop-fv">{formatNumber(f.porcentajeCubierto)}%</span>
                                                                    </div>
                                                                </>
                                                            )}
                                                            <div className="prop-ftfin">
                                                                <span className="prop-fl">Inversión neta final</span>
                                                                <span className="prop-fv">{formatNumber(f.costeFinal)} €</span>
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {/* TABLA 2: REFORMA (Si es Both o OnlyReforma) */}
                                        {(isBoth || isOnlyReforma) && f80 && (
                                            <div className={isBoth ? 'prop-fcol' : ''}>
                                                {isBoth && <div className="prop-ftable-title"><i style={{ background: 'var(--verde)' }}></i> Opción 2: Aerotermia + reforma</div>}
                                                    <div className="prop-ftable">
                                                        <div className="prop-fth"><span>Concepto</span><span>Importe</span></div>
                                                        {!hideBudget && <div className="prop-ftr"><span className="prop-fl">Inversión Reforma de Vivienda + Aerotermia {ivaSuffix(f80)}{presEstimado && <small className="est"> (ESTIMADA)</small>}</span><span className="prop-fv">{formatNumber(f80.presupuesto)} €</span></div>}
                                                        {!hideBudget && f80.presupuestoFotovoltaica > 0 && (
                                                            <div className="prop-ftr"><span className="prop-fl">Instalación fotovoltaica {ivaSuffix(f80)}</span><span className="prop-fv">{formatNumber(f80.presupuestoFotovoltaica)} €</span></div>
                                                        )}
                                                        <div className="prop-ftr"><span className="prop-fl">Bono Energético CAE <small>(Ingreso Bruto){viaFmPrincipal === 'reforma' ? ' · vía factor multiplicador' : ''}</small> {ivaSuffixCae(f80)}{ceeComparison && includeCeeComp && inputs?.isReforma && (<><br /><small className="cee">Con tu CEE: {formatNumber(Math.round(ceeComparison.conCee.cae))} € · con un CEE nuevo BROKERGY: {formatNumber(Math.round(ceeComparison.ceeNuevo.cae))} € (tú eliges)</small></>)}{lineaPrecioCae(f80) && (<><br /><small className="cee">{lineaPrecioCae(f80)}</small></>)}{lineaIrpfBono(f80) && (<><br /><small className="irpf">{lineaIrpfBono(f80)}</small></>)}{fmReforma && (<><br /><small className="mas">{hojaFm.txt.linea(fmReforma)}</small></>)}{fmReforma && precioCorto(viaOtra('reforma')) && (<><br /><small className="mas">Por esa vía: ahorro de {precioCorto(viaOtra('reforma'))}</small></>)}</span><span className="prop-fv grn">{hideBudget ? '' : '– '}{formatNumber(f80.caeBonus)} €</span></div>

                                                        {f80.irpfCaeAmount > 0 && (
                                                            <div className="prop-ftr">
                                                                <span className="prop-fl">Impuestos aplicables por cobro de ayuda CAE <small>(Estimado)</small>{lineaIrpfImpuesto(f80) && (<><br /><small className="irpf">{lineaIrpfImpuesto(f80)}</small></>)}</span>
                                                                <span className="prop-fv">+ {formatNumber(f80.irpfCaeAmount)} €</span>
                                                            </div>
                                                        )}

                                                    {f80.caeMaintenanceCost > 0 && (
                                                        <div className="prop-ftr">
                                                            <span className="prop-fl">Honorarios BROKERGY <small>(nada por adelantado · se descuentan del bono una vez cobrada la ayuda)</small></span>
                                                            <span className="prop-fv">+ {formatNumber(f80.caeMaintenanceCost)} €</span>
                                                        </div>
                                                    )}

                                                    {f80.itpCost > 0 && (
                                                        <div className="prop-ftr">
                                                            <span className="prop-fl">Ajuste Fiscal: Notaría e ITP</span>
                                                            <span className="prop-fv">+ {formatNumber(f80.itpCost)} €</span>
                                                        </div>
                                                    )}

                                                    {!hideBudget && f80.irpfCap > 0 && Array.from({ length: Math.max(1, f80.numOwners || 1) }).map((_, index) => (
                                                        <div key={`owner80-${index}`} className="prop-ftr">
                                                            <span className="prop-fl">Deducción en el IRPF Propietario {index + 1} <small>({f80.irpfRate}%, Límite {formatNumber(f80.irpfCap)} €)</small></span>
                                                            <span className="prop-fv grn">– {formatNumber(f80.irpfDeductionPerOwner || f80.irpfDeduction)} €</span>
                                                        </div>
                                                    ))}

                                                    {!hideBudget && (
                                                        <>
                                                            {isBoth && (
                                                                <>
                                                                    <div className="prop-ftaids">
                                                                        <span className="prop-fl">Ayuda total estimada</span>
                                                                        <span className="prop-fv">{formatNumber(f80.totalBeneficioFiscal || f80.totalAyuda)} €</span>
                                                                    </div>
                                                                    <div className="prop-ftpct">
                                                                        <span className="prop-fl">% cubierto por las ayudas</span>
                                                                        <span className="prop-fv">{formatNumber(f80.porcentajeCubierto)}%</span>
                                                                    </div>
                                                                </>
                                                            )}
                                                            <div className="prop-ftfin">
                                                                <span className="prop-fl">Inversión neta final</span>
                                                                <span className="prop-fv">{formatNumber(f80.costeFinal)} €</span>
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                    {/* Sin coste de obra la deducción no se puede cifrar: depende del
                                        importe de la obra y de tener un CEE previo. Se explica la
                                        horquilla en vez de dar un número que no podríamos sostener. */}
                                    {hideBudget && f.irpfCap > 0 && (
                                        <div className="prop-ambar ver">
                                            <div className="prop-ambar-ico"><Ico n="mas" w={2.4} /></div>
                                            <div>
                                                <h4>Además: deducción en el IRPF de hasta {formatNumber(f.irpfCap)} € por propietario</h4>
                                                <p>Como contribuyente del IRPF puede deducirse hasta el {f.irpfRate}% de la inversión en rehabilitación energética, con un máximo de <strong>{formatNumber(f.irpfCap)} € por cada propietario</strong> de la vivienda.</p>
                                                <p>No podemos concretar el importe en esta propuesta porque depende de dos cosas: de que exista un <strong>Certificado de Eficiencia Energética realizado y registrado ANTES de las obras</strong> y del <strong>importe final de la obra</strong>. En cuanto tengamos el presupuesto se lo calculamos exactamente.</p>
                                            </div>
                                        </div>
                                    )}

                                    {/* Presupuesto estimado: se explica DEBAJO de la tabla, que es
                                        donde acaba de leerse la inversión neta. El recuadro dice las
                                        tres cosas que hacen falta para decidir: con qué se ha
                                        calculado, qué NO cambia (el bono CAE) y qué sí (la deducción,
                                        y solo si la hay). */}
                                    {avisoPres && (
                                        <div className="prop-ambar">
                                            <div className="prop-ambar-ico"><Ico n="aviso" w={2.2} /></div>
                                            <div>
                                                <h4>{avisoPres.titulo} — propuesta provisional</h4>
                                                {avisoPres.parrafos.map((p, i) => <p key={i}>{p}</p>)}
                                            </div>
                                        </div>
                                    )}

                                    {/* Biomasa sin placas: la deducción del IRPF de la tabla queda
                                        condicionada a tenerlas; el bono CAE, no. */}
                                    {avisoBiomasa && (
                                        <div className="prop-ambar">
                                            <div className="prop-ambar-ico"><Ico n="aviso" w={2.2} /></div>
                                            <div>
                                                <h4>{avisoBiomasa.titulo}</h4>
                                                {avisoBiomasa.parrafos.map((p, i) => <p key={i}>{p}</p>)}
                                            </div>
                                        </div>
                                    )}

                                    {/* Hibridación: las dos cifras (caldera retirada / mantenida)
                                        y qué significa retirarla de verdad. */}
                                    {avisoHibrida && (
                                        <div className={`prop-ambar${opHibrida?.retira ? '' : ' ver'}`}>
                                            <div className="prop-ambar-ico"><Ico n={opHibrida?.retira ? 'aviso' : 'bombilla'} w={2.2} /></div>
                                            <div>
                                                <h4>{avisoHibrida.titulo}</h4>
                                                {avisoHibrida.parrafos.map((p, i) => <p key={i}>{p}</p>)}
                                            </div>
                                        </div>
                                    )}

                                    <div className="prop-nsm">
                                        {ceeComparison && includeCeeComp && (
                                            <p className="cee"><b>OPCIÓN CEE:</b> Has aportado un CEE inicial. Según cuál usemos, el Bono Energético y la ayuda total serían: <b>con tu CEE</b> {formatNumber(Math.round(ceeComparison.conCee.cae))} € de bono (ayuda total {formatNumber(Math.round(ceeComparison.conCee.total))} €); <b>con un CEE nuevo BROKERGY</b> {formatNumber(Math.round(ceeComparison.ceeNuevo.cae))} € de bono (ayuda total {formatNumber(Math.round(ceeComparison.ceeNuevo.total))} €). La deducción del IRPF es la misma en ambos casos. Elegirás qué CEE usar al aceptar la propuesta.</p>
                                        )}
                                        {/* Las notas se numeran SOLAS. Escritas a mano, la del coste de
                                            obra y la del ahorro anual eran las dos "NOTA 3" y podían
                                            salir juntas: dos notas con el mismo número en un documento
                                            que revisa un tercero. */}
                                        {[
                                            'La ayuda Bono Energético CAE está garantizada por Brokergy. El importe es una estimación técnica que se ajustará tras emitir los CEE inicial y final.',
                                            // NOTA 2, siempre la segunda: la citan la fila del bono y la hoja 4.
                                            notaIrpf ? notaIrpf.texto : null,
                                            f.irpfCap > 0 ? 'Las deducciones en el IRPF no suponen un descuento directo, sino un derecho a deducción en la renta. El ahorro dependerá de la situación fiscal del contribuyente.' : null,
                                            hideBudget ? 'Esta propuesta no recoge el coste de la obra. El importe del Bono Energético CAE no depende de él, así que se mantiene sea cual sea el presupuesto final de la instalación.' : null,
                                            // El presupuesto ESTIMADO ya no lleva nota al pie: la
                                            // decía palabra por palabra el recuadro que hay justo
                                            // encima, y esas dos líneas repetidas eran parte de lo
                                            // que empujaba las notas debajo del pie.
                                            showAnnualSavings ? 'El análisis de ahorro anual es un cálculo teórico basado en datos climáticos zonales. Los resultados reales dependerán de los hábitos de uso.' : null,
                                            notaFm ? NOTA_FM_PROPUESTA : null,
                                            notaAcs ? NOTA_ACS_SIN_FM : null,
                                        ].filter(Boolean).map((txt, i) => (
                                            <p key={i}><b>Nota {i + 1}:</b> {txt}</p>
                                        ))}
                                        <div className="prop-avl">Aviso: los cálculos son estimaciones teóricas. Los consumos reales pueden variar.</div>
                                    </div>

                                    {showAnnualSavings && (
                                        <div className="prop-ftable" style={{ marginTop: '10px' }}>
                                            <div className="prop-fth"><span>Análisis de ahorro y rentabilidad</span><span>Importe</span></div>
                                            <div className="prop-ftr"><span className="prop-fl">Gasto aproximado actual con {annualSavings.fuelLabel}</span><span className="prop-fv">{formatNumber(Math.round(annualSavings.costeActual))} €/año</span></div>
                                            <div className="prop-ftr"><span className="prop-fl">Gasto estimado con Aerotermia</span><span className="prop-fv grn">{formatNumber(Math.round(annualSavings.costeNuevo))} €/año</span></div>
                                            <div className="prop-ftpct"><span className="prop-fl">Ahorro económico anual</span><span className="prop-fv">{formatNumber(Math.round(annualSavings.ahorroAnual))} €</span></div>
                                            {payback && payback.paybackYears < 100 && (
                                                <div className="prop-ftfin"><span className="prop-fl">Plazo de amortización de la inversión</span><span className="prop-fv">{formatNumber(payback.paybackYears)} años</span></div>
                                            )}
                                        </div>
                                    )}
                                    </div>
                                </div>
                                {renderCta()}
                            </div>

                            {/* <!-- HOJA DEL FACTOR MULTIPLICADOR (solo si alguna opción sube) --> */}
                            {hojaFm && renderHojaFm()}

                            {/* <!-- PAGINA 2 --> */}
                            <div className="prop-page">
                                {renderBarra(2 + pFm)}
                                <div className="prop-pb" style={{ paddingTop: '16px' }}>
                                    <div className="prop-stag"><span className="prop-sn">2</span><span className="prop-st">Bono Energético CAE</span></div>
                                    <h2 className="prop-h2">¿Qué son los Certificados de <span className="prop-mark">Ahorro</span> Energético?</h2>
                                    <p className="prop-sintro">Los CAE son un mecanismo regulado por el Ministerio para la Transición Ecológica y el Reto Demográfico (Real Decreto 36/2023) que premia económicamente las acciones de eficiencia energética realizadas en hogares y negocios.</p>

                                    <div className="prop-card prop-ebox">
                                        <div className="prop-tile crema"><Ico n="rayo" s={19} /></div>
                                        <div>
                                            <h4>¿Cómo funcionan?</h4>
                                            <p>Cuando usted realiza una mejora que ahorra energía en su vivienda — como sustituir una caldera antigua por aerotermia, mejorar el aislamiento o cambiar ventanas — ese ahorro se puede cuantificar y convertir en un beneficio económico real a través de los Certificados de Ahorro Energético, dentro de un sistema oficial respaldado por el Gobierno de España.</p>
                                            <p>Las grandes empresas energéticas (llamadas "sujetos obligados") están obligadas por ley a comprar estos certificados. Sin embargo, <strong>solo adquieren CAE en grandes volúmenes</strong> y no negocian directamente con particulares. Además, el proceso requiere documentación técnica especializada, emisión de facturas específicas y una gestión administrativa compleja.</p>
                                        </div>
                                    </div>

                                    <div className="prop-card prop-ebox">
                                        <div className="f"></div>
                                        <div className="prop-tile nar"><Ico n="escudo" s={19} /></div>
                                        <div>
                                            <h4>¿Por qué elegirnos? La solución BROKERGY</h4>
                                            <p>BROKERGY actúa como su intermediario especializado. Agrupamos su expediente con otros similares para crear paquetes atractivos para los grandes compradores, gestionamos toda la documentación técnica y administrativa, y negociamos directamente con los sujetos obligados para obtener el máximo precio por sus certificados.</p>
                                            <p><strong>Usted no tiene que preocuparse de nada:</strong> nosotros nos encargamos de todo el proceso de principio a fin, y usted solo necesita firmar dos documentos. Sin papeleo, sin complicaciones, y con la garantía de cobro.</p>
                                        </div>
                                    </div>

                                    <div className="prop-agrid">
                                        <div className="prop-card prop-ac"><div className="prop-tile ver"><Ico n="copa" s={17} /></div><div className="prop-at">100% de éxito</div><div className="prop-as">Todos los expedientes tramitados resueltos favorablemente</div></div>
                                        <div className="prop-card prop-ac"><div className="prop-tile crema"><Ico n="reloj" s={17} /></div><div className="prop-at">Cobro 3-9 meses</div><div className="prop-as">Pago íntegro en plazo garantizado</div></div>
                                        <div className="prop-card prop-ac"><div className="prop-tile crema"><Ico n="lapiz" s={17} /></div><div className="prop-at">Solo 2 firmas</div><div className="prop-as">Mínima participación por su parte</div></div>
                                        <div className="prop-card prop-ac"><div className="prop-tile nar"><Ico n="diana" s={17} /></div><div className="prop-at">Sin adelantos</div><div className="prop-as">Cobramos a éxito del expediente</div></div>
                                    </div>

                                    {f.irpfCap > 0 && (
                                        <>
                                            <div className="prop-sdiv"></div>

                                            <div className="prop-stag"><span className="prop-sn">3</span><span className="prop-st ver">Ahorro adicional</span></div>
                                            <h3 className="prop-h3">Deducciones en el IRPF — hasta un 60%</h3>
                                            <p className="prop-sintro" style={{ marginBottom: 0 }}>Además del Bono Energético, como contribuyente del IRPF puede deducirse hasta el 60% de la inversión (límite 9.000 €) en su declaración de la renta.</p>
                                            <div className="prop-irpf">
                                                <div className="prop-card prop-req">
                                                    <h4>Requisitos principales</h4>
                                                    <p>Ser contribuyente del IRPF. Disponer de CEE antes y después de la actuación. No pagar en efectivo. Declarar en el ejercicio de la obra (ej: obras 2026 → renta 2027). Máximo deducible por año: 3.000 €; el exceso se prorratea en años siguientes.</p>
                                                    <p><strong>Ámbito subjetivo:</strong> Únicamente podrán aplicar la deducción los contribuyentes <strong>propietarios</strong> de las viviendas. Quedan excluidos nudos propietarios, usufructuarios y arrendatarios.</p>
                                                    <a href="https://sede.agenciatributaria.gob.es/Sede/ayuda/manuales-videos-folletos/manuales-practicos/irpf-2025/c16-deducciones-generales-cuota/deducciones-obras-mejora-eficiencia-energetica-viviendas/obras-rehabilitacion-energetica-edificios.html" target="_blank" rel="noopener noreferrer">
                                                        Ampliar información en la Sede Electrónica de la Agencia Tributaria →
                                                    </a>
                                                </div>

                                                {(() => {
                                                    // Sin coste de obra no se puede dar la deducción calculada (sale del
                                                    // presupuesto): el ejemplo se plantea sobre el máximo deducible.
                                                    const deduction = hideBudget ? f.irpfCap : (f.irpfDeductionPerOwner || f.irpfDeduction);
                                                    const maxPerYear = 3000;
                                                    const baseYear = new Date().getFullYear() + 1;
                                                    const years = [];
                                                    let remaining = deduction;
                                                    while (remaining > 0 && years.length < 3) {
                                                        const amount = Math.min(remaining, maxPerYear);
                                                        years.push({ year: baseYear + years.length, amount });
                                                        remaining -= amount;
                                                    }
                                                    const prorrateo = deduction > maxPerYear;
                                                    return (
                                                        <div className="prop-card prop-ej">
                                                            <div className="prop-ej-t">{hideBudget ? `Ejemplo con la deducción máxima (${formatNumber(deduction)} €)` : `${prorrateo ? 'Ejemplo de prorrateo' : 'Ejemplo'} · deducción de ${formatNumber(deduction)} €`}</div>
                                                            <div className={`prop-ej-rows${prorrateo ? ' varios' : ''}`}>
                                                                {(prorrateo ? years : [{ year: baseYear, amount: deduction }]).map(y => (
                                                                    <div key={y.year} className="prop-ej-row"><span>Renta {y.year}</span><b>{formatNumber(y.amount)} €</b></div>
                                                                ))}
                                                            </div>
                                                            {prorrateo && <p className="prop-ej-n">Cuando la vivienda es de propiedad compartida, los límites se aplican por contribuyente, pudiendo duplicarse la ayuda.</p>}
                                                        </div>
                                                    );
                                                })()}
                                            </div>
                                        </>
                                    )}

                                    <div className="prop-sdiv"></div>

                                    <div className="prop-stag"><span className="prop-sn">{f.irpfCap > 0 ? '4' : '3'}</span><span className="prop-st">Proceso</span></div>
                                    <h3 className="prop-h3">Pasos para obtener su Bono Energético</h3>
                                    <div className="prop-card prop-pasos">
                                        <div className="prop-pasos-track"></div>
                                        <div className="prop-srow">
                                            <div className="prop-ps"><div className="prop-pn">01</div><div className="prop-pt">CEE Inicial</div><div className="prop-pd">Certificado antes de obra</div></div>
                                            <div className="prop-ps"><div className="prop-pn">02</div><div className="prop-pt">Reforma</div><div className="prop-pd">Mejora energética</div></div>
                                            <div className="prop-ps"><div className="prop-pn">03</div><div className="prop-pt">CEE Final</div><div className="prop-pd">Certificado posterior</div></div>
                                            <div className="prop-ps"><div className="prop-pn">04</div><div className="prop-pt">Facturas</div><div className="prop-pd">Recopilar facturas</div></div>
                                            <div className="prop-ps"><div className="prop-pn">05</div><div className="prop-pt">Expediente</div><div className="prop-pd">Tramitación CAE</div></div>
                                            <div className="prop-ps"><div className="prop-pn">06</div><div className="prop-pt">Justificación</div><div className="prop-pd">Verificación técnica</div></div>
                                            <div className="prop-ps"><div className="prop-pn">07</div><div className="prop-pt">Cobro</div><div className="prop-pd">Recepción importe</div></div>
                                        </div>
                                    </div>
                                </div>
                                {renderFoot()}
                            </div>

                            {/* <!-- PAGINA 3 --> */}
                            <div className="prop-page">
                                {renderBarra(3 + pFm)}
                                <div className="prop-pb" style={{ paddingTop: '16px' }}>
                                    <div className="prop-stag"><span className="prop-sn">5</span><span className="prop-st">Documentación</span></div>
                                    <h2 className="prop-h2">¿Qué debe <span className="prop-mark">preparar</span> para continuar?</h2>
                                    <p className="prop-sintro" style={{ marginBottom: 0 }}>Para agilizar la tramitación, necesitaremos la siguiente documentación. Puede enviarla por email o WhatsApp.</p>
                                    <div className="prop-dcols">
                                        <div className="prop-card prop-dcol">
                                            <div className="f"></div>
                                            <div className="prop-dph"><span className="prop-tile nar s"><Ico n="casa" s={16} w={2.2} /></span><b>Antes de la obra</b></div>

                                            <div className="prop-dgt"><Ico n="regla" s={14} w={2.2} />Documentación técnica de la vivienda</div>
                                            <ul className="prop-dlist">
                                                <li>Planos (si existen) o croquis de la vivienda</li>
                                                <li>Fotografías de la caldera existente:</li>
                                                <li className="s">Vista general instalada</li>
                                                <li className="s">Placa de características totalmente legible</li>
                                                <li className="s">Si no está instalada: fotos del hueco donde estaba</li>
                                                <li>Fotografías del sistema de emisión:</li>
                                                <li className="s">Radiadores (al menos uno por estancia)</li>
                                                <li className="s">Suelo radiante (foto del cuadro/colector)</li>
                                            </ul>

                                            <div className="prop-dgt"><Ico n="ventana" s={14} w={2.2} />Documentación de envolvente</div>
                                            <ul className="prop-dlist">
                                                <li>Vídeo recorriendo la vivienda mostrando:</li>
                                                <li className="s">Ventanas, puertas y accesos a exteriores</li>
                                                <li className="s">Estancias y distribución general</li>
                                                <li>Fotos de todas las paredes exteriores (incl. patios):</li>
                                                <li className="s">Ventanas y puertas</li>
                                                <li className="s">Cerramientos singulares</li>
                                            </ul>

                                            <div className="prop-dgt"><Ico n="mas" s={14} w={2.4} />Mejoras que pueden aumentar la ayuda</div>
                                            <ul className="prop-dlist">
                                                <li>Si valora mejorar ventanas o añadir aislamiento:</li>
                                                <li className="s">Fotografías y/o vídeos de los elementos a sustituir</li>
                                                <li className="s">Presupuestos disponibles (ventanas, aislamiento…)</li>
                                            </ul>
                                        </div>
                                        <div className="prop-card prop-dcol gr">
                                            <div className="f"></div>
                                            <div className="prop-dph"><span className="prop-tile ver s"><Ico n="check" s={16} w={2.4} /></span><b>Después de la obra</b></div>
                                            <p className="prop-dintro">Una vez finalizada la instalación, debemos justificar técnicamente la actuación y emitir el CEE Final.</p>

                                            <div className="prop-dgt"><Ico n="camara" s={14} w={2.2} />Documentación fotográfica</div>
                                            <ul className="prop-dlist">
                                                <li>Fotos del desmontaje de la caldera antigua</li>
                                                <li>Fotos de la caldera antigua ya desmontada</li>
                                                <li>Fotos de la unidad exterior nueva:</li>
                                                <li className="s">Vista general instalada</li>
                                                <li className="s">Placa de características visible y legible</li>
                                                <li>Fotos de la unidad interior de ACS y/o depósitos de inercia, con sus placas identificativas</li>
                                            </ul>

                                            <div className="prop-dgt"><Ico n="documento" s={14} w={2.2} />Documentación obligatoria</div>
                                            <ul className="prop-dlist">
                                                <li>Todas las facturas de la instalación (materiales + mano de obra)</li>
                                                <li>Certificado RITE de la instalación térmica</li>
                                                <li>Si existen depósitos ACS, buffer o kits hidráulicos externos: fotos y placas identificativas</li>
                                            </ul>

                                            <div className="prop-dsend">
                                                <p className="t"><Ico n="subir" s={15} w={2.2} />¿Cómo enviar la documentación?</p>
                                                {uploadLink ? (
                                                    <p className="d">Lo más cómodo es subirla desde su enlace privado: la recibimos al instante y verá qué le falta en cada momento. También puede enviarla a <strong>info@brokergy.es</strong> o por WhatsApp al <strong>623 926 179</strong>. No es necesario enviarla toda de una vez.</p>
                                                ) : (
                                                    <p className="d">Puede enviar toda la documentación a <strong>info@brokergy.es</strong> o por WhatsApp al <strong>623 926 179</strong>. No es necesario enviarla toda de una vez; puede ir recopilándola progresivamente.</p>
                                                )}
                                                {/* Mismo enlace que se le manda por WhatsApp para pedirle las fotos
                                                    (/subir-docs/:uuid?token=). Sin oportunidad guardada no hay token:
                                                    entonces la caja se queda solo con email y teléfono. No se
                                                    imprime la URL debajo, como sí hace el CTA de firma: esta
                                                    lleva un token de 32 caracteres que nadie va a teclear. */}
                                                {uploadLink && (
                                                    <a href={uploadLink} target="_blank" rel="noopener noreferrer" className="prop-dsend-btn">
                                                        Subir mi documentación <Ico n="flecha" s={16} w={2.4} />
                                                    </a>
                                                )}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="prop-ambar" style={{ marginTop: '18px', padding: '14px 18px' }}>
                                        <div className="prop-ambar-ico"><Ico n="aviso" w={2.2} /></div>
                                        <div>
                                            <h4>Recomendaciones para evitar retrasos en el expediente</h4>
                                            <p>Las placas de características deben ser completamente legibles. Las fotos deben hacerse con buena luz y evitando reflejos. Si la caldera antigua se retira antes de contactarnos, es imprescindible documentar bien el hueco donde estaba ubicada. Se debe comprobar que el modelo de aerotermia coincide exactamente con el presupuesto inicial, ya que afecta directamente al cálculo del CAE.</p>
                                        </div>
                                    </div>

                                    <div className="prop-prueba">
                                        <div className="prop-tile lim" style={{ width: '40px', height: '40px' }}><Ico n="bombilla" s={19} /></div>
                                        <div>
                                            <p className="t">¿Sabía que puede aumentar considerablemente su ayuda?</p>
                                            <p className="d">Si además de la aerotermia tiene previsto mejorar las ventanas o el aislamiento térmico de su vivienda, el ahorro energético certificado será mayor, lo que se traduce en un <strong>importe CAE significativamente superior</strong>. Consúltenos sin compromiso y le realizaremos una nueva simulación incluyendo estas mejoras.</p>
                                        </div>
                                    </div>
                                </div>
                                {renderFoot()}
                            </div>

                            {/* <!-- PAGINA 4 --> */}
                            <div className="prop-page">
                                {renderBarra(4 + pFm)}
                                <div className="prop-pb" style={{ paddingTop: '16px' }}>
                                    <div className="prop-stag"><span className="prop-sn">6</span><span className="prop-st">Condiciones</span></div>
                                    <h2 className="prop-h2">Condiciones del acuerdo y <span className="prop-mark">costes</span> del servicio</h2>

                                    <div className="prop-card prop-cl">
                                        <h4><span className="n">01</span>Objeto del acuerdo</h4>
                                        <p>BROKERGY se compromete a realizar los Certificados de Eficiencia Energética (inicial y final) y a gestionar íntegramente el expediente del Certificado de Ahorro Energético (CAE) asociado a la actuación de mejora energética del cliente.</p>
                                    </div>

                                    <div className="prop-card prop-cl">
                                        <h4><span className="n">02</span>Cobro a éxito y coste de nuestros servicios</h4>
                                        {/* La MISMA cifra que la tabla de la portada y que el Convenio
                                            de Cesión (`caeMaintenanceCost`): antes aquí salían 220 +
                                            32,78 € «+ IVA» mientras la portada y el convenio decían 250 €. */}
                                        <p>{servicio.gratis
                                            ? <>El cliente no paga nada por nuestros servicios, ni por adelantado ni al final: {servicio.porColaboracion ? <>gracias a la colaboración con <strong>{cobrand.name}</strong>, BROKERGY</> : 'BROKERGY'} asume íntegramente su coste y el cliente recibe el Bono Energético CAE completo.</>
                                            : 'El cliente no realiza ningún pago anticipado. El coste de nuestros servicios se descuenta del Bono Energético CAE, una vez resuelto favorablemente:'}</p>
                                        <div className="prop-cgrid">
                                            <div className="prop-crow chead"><span>Servicio</span><span>Tarifa</span></div>
                                            {servicio.lineas.map(l => (
                                                <div key={l.clave} className="prop-crow"><span>{l.concepto}</span><strong>{fmtEur2(l.importe)}</strong></div>
                                            ))}
                                            <div className="prop-crow cpromo"><span><Ico n="regalo" s={13} w={2.4} />{servicio.promocion}</span><strong>– {fmtEur2(servicio.descuento)}</strong></div>
                                            <div className="prop-crow ctot"><span>{servicio.gratis ? 'Coste de nuestros servicios para el cliente' : 'Honorarios BROKERGY a descontar del Bono Energético CAE'}</span><span>{fmtEur2(servicio.aPagar)}</span></div>
                                        </div>
                                        {/* En la comparativa hay DOS bonos: un único neto no diría de
                                            cuál de las dos opciones es. */}
                                        {isBoth && f80 ? (
                                            <div className="prop-cnet2">
                                                <div className="prop-cnet">
                                                    <span className="prop-cnet-l">Neto opción 1: Aerotermia</span>
                                                    <span className="prop-cnet-v">{formatNumber(caeNetoDe(f))} €*</span>
                                                </div>
                                                <div className="prop-cnet">
                                                    <span className="prop-cnet-l">Neto opción 2: Aerotermia + Reforma</span>
                                                    <span className="prop-cnet-v">{formatNumber(caeNetoDe(f80))} €*</span>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="prop-cnet">
                                                <span className="prop-cnet-l">Importe CAE neto que recibirá el cliente{viaFmPrincipal ? ' (vía factor multiplicador)' : ''}</span>
                                                <span className="prop-cnet-v">{formatNumber(caeNeto)} €*</span>
                                            </div>
                                        )}
                                        <p className="prop-cnote">* Importe estimado: {servicio.gratis ? 'el Bono Energético CAE íntegro, sin ningún descuento' : `el Bono Energético CAE menos ${fmtEur2(servicio.aPagar)} de nuestros servicios`}. Tarifa de los servicios sin IVA.{notaIrpf ? ` Es la cifra que cobra: después tributa en su IRPF como ganancia patrimonial (nota ${N_IRPF} de la portada).` : ''}</p>
                                    </div>

                                    {reforzadas ? (<>
                                        {/* «Perfil exigente»: el compromiso se cierra AL ACEPTAR, donde
                                            el cliente solo ve el dinero neto; el convenio (con los kWh y
                                            el precio unitario) llega después. Texto revisable por el
                                            asesor: docs/conocimiento/propuesta/condiciones-reforzadas-perfil-exigente.md */}
                                        {/* UNA tarjeta para el compromiso y su compensación: en dos,
                                            la hoja 4 (alto fijo) se comía el pie. Medido el 05/11/2026. */}
                                        <div className="prop-card prop-cl amb">
                                            <h4><span className="n">03</span>Cesión en exclusiva y compensación</h4>
                                            <p>Al aceptar, el cliente cede a BROKERGY <strong>en exclusiva</strong> el ahorro de esta actuación y firmará el Convenio de Cesión, a cambio del Bono CAE de esta propuesta (ajustado al ahorro verificado). Los CEE de BROKERGY son inseparables de la promoción y BROKERGY los adelanta sin coste: hecha la visita del CEE, y salvo causa imputable a BROKERGY, el cliente abonará en 15 días naturales, como liquidación anticipada de los daños (art. 1152 CC):</p>
                                            <div className="prop-pen pr">
                                                <span>a) Si tramita el ahorro con otra empresa o no firma el Convenio: {PENALIZACION_REFORZADA_PCT} % del bono (mín. {fmtEur2(servicio.tarifa)}){penReforzadaRef != null ? ' · opción 1 / 2' : ''}</span>
                                                <b>{penReforzadaRef != null ? `${fmtEurMil(penReforzada)} / ${fmtEurMil(penReforzadaRef)}` : fmtEurMil(penReforzada)} + IVA</b>
                                            </div>
                                            <div className="prop-pen pr">
                                                <span>b) Si no sigue adelante o no aporta la documentación pedida por escrito en 30 días: la tarifa (cl. 2)</span>
                                                <b>{fmtEur2(servicio.tarifa)} + IVA</b>
                                            </div>
                                            <p className="prop-cnote">Desistimiento: 14 días naturales desde la aceptación, sin coste (ver las condiciones que se aceptan).</p>
                                        </div>
                                    </>) : (<>
                                    <div className="prop-card prop-cl">
                                        <h4><span className="n">03</span>Vinculación de servicios</h4>
                                        <p>La presente propuesta forma parte de una promoción vinculada a la realización de los CEE necesarios para la tramitación del expediente CAE. Los certificados emitidos por BROKERGY forman parte inseparable del mismo.</p>
                                    </div>

                                    <div className="prop-card prop-cl amb">
                                        <h4><span className="n">04</span>Penalización por incumplimiento</h4>
                                        {/* La tarifa ya va desglosada en la cláusula 2: aquí se cita
                                            su total, no se repiten sus tres líneas. */}
                                        <p>Si los CEE son realizados por BROKERGY pero no se utilizan para gestionar el expediente CAE a través de BROKERGY —por causas ajenas a esta—, el cliente abonará en un máximo de 15 días naturales, en concepto de compensación, la tarifa completa de los servicios sin bonificación (desglosada en la cláusula 2):</p>
                                        <div className="prop-pen"><span>Total penalización</span><b>{fmtEur2(servicio.tarifa)} + IVA</b></div>
                                    </div>
                                    </>)}

                                    <div className="prop-cl2">
                                        <div className="prop-card prop-cl">
                                            <h4><span className="n">{reforzadas ? '04' : '05'}</span>Vigencia de la oferta</h4>
                                            <p>Propuesta válida <strong>2 meses</strong> desde la fecha de emisión. El importe estimado del Bono Energético CAE se mantendrá hasta diciembre de 2026. Transcurrido el plazo sin aceptación expresa, la propuesta quedará sin efecto.</p>
                                        </div>

                                        <div className="prop-card prop-cl">
                                            <h4><span className="n">{reforzadas ? '05' : '06'}</span>Protección de datos</h4>
                                            <p>BROKERGY tratará los datos personales conforme al RGPD y la LO 3/2018 exclusivamente para la gestión del expediente CAE. Derechos: info@brokergy.es.</p>
                                        </div>
                                    </div>

                                    {/* Cierre solo de texto: sin rúbrica, sin sello y sin nº de
                                        colegiado (Fran, 25/10/2026). */}
                                    <div className="prop-firma">
                                        <p>Quedo a su disposición para cualquier duda.</p>
                                        <b>Fran Moya <i>· CEO de BROKERGY</i></b>
                                        <span>623 926 179 · info@brokergy.es</span>
                                    </div>
                                </div>

                                {renderCta(<>© {new Date().getFullYear()} BROKERGY — Soluciones Sostenibles para Eficiencia Energética, S.L. · CIF: B19350222</>)}
                            </div>

                            {anexoPosition === 'after' && renderAnexos()}
                        </div>
                    </div>
                </div>
            </div>
            <AppConfirm 
                isOpen={!!confirmConfig}
                {...confirmConfig}
                onCancel={confirmConfig?.onCancel || (() => setConfirmConfig(null))}
            />

            {/* POPUP WHATSAPP — 2 pasos: selección de destinatarios + preview/edición del mensaje */}
            {recipientChoice && (() => {
                const IcoWA = () => <svg className="w-5 h-5" fill="currentColor" viewBox="0 0 24 24"><path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51a12.8 12.8 0 0 0-.57-.01c-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 0 1-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 0 1-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 0 1 2.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0 0 12.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 0 0 5.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 0 0-3.48-8.413z" /></svg>;

                const toggleMode = (mode) => {
                    setRecipientSelections(prev => {
                        const next = new Set(prev);
                        next.has(mode) ? next.delete(mode) : next.add(mode);
                        return next;
                    });
                };

                const options = [
                    { mode: 'CLIENTE',    label: 'Cliente',    sublabel: clienteInfo?.name || inputs?.referenciaCliente || null, phone: clienteInfo?.phone || null },
                    ...(partnerInfo    ? [{ mode: 'PARTNER',    label: tipoEmpresaLabel(partnerInfo.tipo), sublabel: partnerInfo.name,    phone: partnerInfo.phone }]    : []),
                    ...(instaladorInfo && !mismoPartnerEInstalador ? [{ mode: 'INSTALADOR', label: tipoEmpresaLabel(instaladorInfo.tipo, 'Instalador'), sublabel: instaladorInfo.name, phone: instaladorInfo.phone }] : []),
                    { mode: 'OTRO', label: 'Otro contacto', sublabel: manualContact.name || 'Introducir manualmente', phone: manualContact.phone || null },
                ];

                const nSelected = recipientSelections.size;

                // --- Paso 0: selección ---
                if (waStep === 0) {
                    const goToPreview = () => {
                        const msgs = {};
                        for (const mode of recipientSelections) {
                            const opt = options.find(o => o.mode === mode);
                            msgs[mode] = buildCaption(mode, opt?.sublabel || '');
                        }
                        setWaMessages(msgs);
                        setWaActiveTab(Array.from(recipientSelections)[0]);
                        setWaStep(1);
                    };

                    return (
                        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-sm" onClick={() => setRecipientChoice(false)}>
                            <div className="w-full max-w-sm sm:max-w-lg bg-[#1c1e26] border border-white/15 rounded-2xl shadow-2xl overflow-hidden" onClick={e => e.stopPropagation()}>
                                {/* Header */}
                                <div className="flex items-center gap-3 px-5 py-4 border-b border-white/10">
                                    <div className="w-9 h-9 rounded-full bg-[#25D366]/20 flex items-center justify-center text-[#25D366] border border-[#25D366]/20 shrink-0"><IcoWA /></div>
                                    <div className="flex-1 min-w-0">
                                        <p className="text-white font-black text-sm leading-tight">Enviar propuesta por WhatsApp</p>
                                        <p className="text-white/40 text-xs mt-0.5">Paso 1 de 2 · Selecciona destinatario(s)</p>
                                    </div>
                                    <button onClick={() => setRecipientChoice(false)} className="text-white/30 hover:text-white transition-colors shrink-0">
                                        <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/></svg>
                                    </button>
                                </div>

                                {/* Destinatarios */}
                                <div className="p-5 space-y-2">
                                    {options.map(opt => {
                                        const checked = recipientSelections.has(opt.mode);
                                        return (
                                            <button key={opt.mode} onClick={() => toggleMode(opt.mode)}
                                                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border-2 transition-all text-left ${checked ? 'border-[#25D366]/70 bg-[#25D366]/10' : 'border-white/10 bg-white/[0.03] hover:border-white/20'}`}>
                                                <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center shrink-0 transition-all ${checked ? 'bg-[#25D366] border-[#25D366]' : 'border-white/25'}`}>
                                                    {checked && <svg className="w-3 h-3 text-black" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7"/></svg>}
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <p className="text-[10px] font-black uppercase tracking-widest text-white/35">{opt.label}</p>
                                                    <p className="text-sm font-bold text-white truncate">{opt.sublabel || '—'}</p>
                                                    {opt.mode !== 'OTRO' && (opt.phone
                                                        ? <p className="text-[11px] text-white/40 font-mono mt-0.5">{opt.phone}</p>
                                                        : <p className="text-[11px] text-red-400/70 mt-0.5">Sin teléfono registrado</p>)}
                                                </div>
                                            </button>
                                        );
                                    })}

                                    {/* Campos manuales para OTRO */}
                                    {recipientSelections.has('OTRO') && (
                                        <div className="p-4 bg-white/5 border border-white/10 rounded-xl space-y-3">
                                            <div>
                                                <label className="block text-[10px] font-black uppercase tracking-widest text-white/40 mb-1">Nombre</label>
                                                <input type="text" placeholder="Nombre del contacto…"
                                                    className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:border-[#25D366]/50 outline-none"
                                                    value={manualContact.name}
                                                    onChange={e => setManualContact(prev => ({ ...prev, name: e.target.value.toUpperCase() }))} />
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-black uppercase tracking-widest text-white/40 mb-1">Teléfono WhatsApp</label>
                                                <input type="text" placeholder="600000000"
                                                    className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white font-mono focus:border-[#25D366]/50 outline-none"
                                                    value={manualContact.phone}
                                                    onChange={e => setManualContact(prev => ({ ...prev, phone: e.target.value }))} />
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* Footer */}
                                <div className="px-5 pb-5 flex flex-col gap-2">
                                    <button onClick={goToPreview} disabled={nSelected === 0}
                                        className="w-full py-3 rounded-xl font-black text-sm uppercase tracking-wider transition-all bg-[#25D366] hover:bg-[#1eb554] text-black disabled:opacity-30 disabled:cursor-not-allowed flex items-center justify-center gap-2 shadow-lg shadow-[#25D366]/15">
                                        {nSelected === 0 ? 'Selecciona al menos uno' : <>Continuar <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7"/></svg></>}
                                    </button>
                                    <button onClick={() => setRecipientChoice(false)} className="w-full py-2 text-white/35 hover:text-white text-xs font-bold uppercase tracking-widest transition-colors">Cancelar</button>
                                </div>
                            </div>
                        </div>
                    );
                }

                // --- Paso 1: preview/edición del mensaje ---
                const selectedOpts = options.filter(o => recipientSelections.has(o.mode));
                const activeMsg = waMessages[waActiveTab] ?? '';

                return (
                    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-3 sm:p-6 bg-black/80 backdrop-blur-sm">
                        <div className="w-full max-w-sm sm:max-w-xl bg-[#1c1e26] border border-white/15 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]" onClick={e => e.stopPropagation()}>
                            {/* Header */}
                            <div className="flex items-center gap-3 px-5 py-4 border-b border-white/10 shrink-0">
                                <div className="w-9 h-9 rounded-full bg-[#25D366]/20 flex items-center justify-center text-[#25D366] border border-[#25D366]/20 shrink-0"><IcoWA /></div>
                                <div className="flex-1 min-w-0">
                                    <p className="text-white font-black text-sm leading-tight">Previsualización del mensaje</p>
                                    <p className="text-white/40 text-xs mt-0.5">Paso 2 de 2 · Edita si es necesario y envía</p>
                                </div>
                                <button onClick={() => setRecipientChoice(false)} className="text-white/30 hover:text-white transition-colors shrink-0">
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12"/></svg>
                                </button>
                            </div>

                            {/* Tabs (solo si hay >1 destinatario) */}
                            {selectedOpts.length > 1 && (
                                <div className="flex gap-1 px-5 pt-3 pb-0 border-b border-white/10 shrink-0 overflow-x-auto">
                                    {selectedOpts.map(opt => (
                                        <button key={opt.mode} onClick={() => setWaActiveTab(opt.mode)}
                                            className={`px-3 py-2 text-[10px] font-black uppercase tracking-widest rounded-t-lg whitespace-nowrap transition-all border-b-2 ${waActiveTab === opt.mode ? 'border-[#25D366] text-[#25D366] bg-[#25D366]/10' : 'border-transparent text-white/40 hover:text-white/70'}`}>
                                            {opt.label}
                                            {opt.phone ? '' : ' ⚠️'}
                                        </button>
                                    ))}
                                </div>
                            )}

                            {/* Info del destinatario activo */}
                            {(() => {
                                const activeOpt = selectedOpts.find(o => o.mode === waActiveTab);
                                if (!activeOpt) return null;
                                return (
                                    <div className="px-5 pt-3 pb-0 shrink-0">
                                        <div className="flex items-center gap-2 px-3 py-2 bg-white/[0.04] border border-white/10 rounded-lg">
                                            <span className="text-[10px] font-black uppercase tracking-widest text-white/35">{activeOpt.label}:</span>
                                            <span className="text-sm font-bold text-white truncate">{activeOpt.sublabel}</span>
                                            {activeOpt.phone
                                                ? <span className="text-xs text-white/40 font-mono ml-auto shrink-0">{activeOpt.phone}</span>
                                                : <span className="text-xs text-red-400/80 ml-auto shrink-0">Sin teléfono</span>}
                                        </div>
                                    </div>
                                );
                            })()}

                            {/* Textarea editable */}
                            <div className="p-5 flex-1 overflow-y-auto min-h-0">
                                <label className="block text-[10px] font-black uppercase tracking-widest text-white/35 mb-2">Mensaje (editable)</label>
                                <textarea
                                    value={activeMsg}
                                    onChange={e => setWaMessages(prev => ({ ...prev, [waActiveTab]: e.target.value }))}
                                    rows={14}
                                    className="case-sensitive w-full bg-white/[0.04] border border-white/10 focus:border-[#25D366]/50 rounded-xl px-4 py-3 text-white text-sm leading-relaxed outline-none resize-none transition-colors"
                                />
                                {selectedOpts.length > 1 && (
                                    <p className="text-white/30 text-[10px] mt-2">Cada destinatario recibirá su propio mensaje personalizado.</p>
                                )}
                            </div>

                            {/* Footer */}
                            <div className="px-5 pb-5 flex flex-col gap-2 shrink-0 border-t border-white/10 pt-4">
                                <button onClick={() => sendToMultiple(Array.from(recipientSelections), waMessages)}
                                    className="w-full py-3 rounded-xl font-black text-sm uppercase tracking-wider transition-all bg-[#25D366] hover:bg-[#1eb554] text-black flex items-center justify-center gap-2 shadow-lg shadow-[#25D366]/15">
                                    <IcoWA />
                                    {`Enviar a ${nSelected} destinatario${nSelected > 1 ? 's' : ''}`}
                                </button>
                                <button onClick={() => setWaStep(0)} className="w-full py-2 text-white/35 hover:text-white text-xs font-bold uppercase tracking-widest transition-colors flex items-center justify-center gap-1">
                                    <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7"/></svg>
                                    Atrás
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}
            
            {/* POPUP DE SELECCIÓN DE DESTINATARIOS EMAIL (multi-select) */}
            {emailChoice && (() => {
                const toggleMode = (mode) => {
                    setEmailSelections(prev => {
                        const next = new Set(prev);
                        next.has(mode) ? next.delete(mode) : next.add(mode);
                        return next;
                    });
                };
                const options = [
                    { mode: 'CLIENTE', label: 'CLIENTE', sublabel: clienteInfo?.name || inputs?.referenciaCliente || null, contact: clienteInfo?.email || null, color: 'bg-primary-600/20 border-primary-500/40 hover:border-primary-500', checkColor: 'bg-primary-500' },
                    ...(partnerInfo ? [{ mode: 'PARTNER', label: tipoEmpresaLabel(partnerInfo.tipo).toUpperCase(), sublabel: partnerInfo.name, contact: partnerInfo.email, color: 'bg-blue-500/10 border-blue-500/30 hover:border-blue-500', checkColor: 'bg-blue-500' }] : []),
                    ...(instaladorInfo && !mismoPartnerEInstalador ? [{ mode: 'INSTALADOR', label: tipoEmpresaLabel(instaladorInfo.tipo, 'Instalador').toUpperCase(), sublabel: instaladorInfo.name, contact: instaladorInfo.email, color: 'bg-amber-500/10 border-amber-500/30 hover:border-amber-500', checkColor: 'bg-amber-500' }] : []),
                    { mode: 'OTRO', label: 'OTRO CONTACTO', sublabel: manualContact.name || 'Introducir manualmente', contact: manualContact.email || null, color: 'bg-slate-700/30 border-white/10 hover:border-white/30', checkColor: 'bg-slate-400' }
                ];

                const nSelected = emailSelections.size;
                return (
                    <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4 bg-black/80 backdrop-blur-sm animate-fade-in" onClick={(e) => e.stopPropagation()}>
                        <div className="glass-card max-w-sm w-full p-7 border border-white/20 shadow-2xl bg-[#1c1e26] animate-scale-in rounded-[20px]">
                            <div className="flex items-center gap-3 mb-5">
                                <div className="w-10 h-10 rounded-full bg-blue-500/20 flex items-center justify-center text-blue-400 border border-blue-500/30 shrink-0">
                                    <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z" /></svg>
                                </div>
                                <div>
                                    <h3 className="text-lg font-bold text-white leading-tight">Enviar Propuesta por Email</h3>
                                    <p className="text-white/50 text-xs">Selecciona uno o varios destinatarios</p>
                                </div>
                            </div>

                            <div className="flex flex-col gap-2.5 mb-5">
                                {options.map(opt => {
                                    const checked = emailSelections.has(opt.mode);
                                    return (
                                        <button
                                            key={opt.mode}
                                            onClick={() => toggleMode(opt.mode)}
                                            className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl border transition-all text-left ${opt.color} ${checked ? 'ring-1 ring-white/20' : ''}`}
                                        >
                                            <div className={`w-5 h-5 rounded flex items-center justify-center border-2 shrink-0 transition-all ${checked ? `${opt.checkColor} border-transparent` : 'border-white/30 bg-transparent'}`}>
                                                {checked && <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" /></svg>}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <div className="text-xs font-black uppercase tracking-widest text-white/50">{opt.label}</div>
                                                {opt.sublabel && <div className="text-sm font-bold text-white truncate">{opt.sublabel}</div>}
                                                {opt.mode !== 'OTRO' && (opt.contact
                                                    ? <div className="text-[11px] text-white/40 truncate">{opt.contact}</div>
                                                    : <div className="text-[11px] text-red-400/80">Sin email</div>)}
                                            </div>
                                        </button>
                                    );
                                })}

                                {emailSelections.has('OTRO') && (
                                    <div className="animate-fade-in p-4 bg-white/5 border border-white/10 rounded-xl space-y-3 mt-1">
                                        <div>
                                            <label className="block text-[10px] font-black uppercase tracking-widest text-white/40 mb-1">Nombre</label>
                                            <input 
                                                type="text" 
                                                placeholder="Nombre del contacto..."
                                                className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:border-brand/50 outline-none"
                                                value={manualContact.name}
                                                onChange={e => setManualContact(prev => ({ ...prev, name: e.target.value.toUpperCase() }))}
                                            />
                                        </div>
                                        <div>
                                            <label className="block text-[10px] font-black uppercase tracking-widest text-white/40 mb-1">Email</label>
                                            <input 
                                                type="email" 
                                                placeholder="email@ejemplo.com"
                                                className="w-full bg-black/20 border border-white/10 rounded-lg px-3 py-2 text-sm text-white focus:border-brand/50 outline-none"
                                                value={manualContact.email}
                                                onChange={e => setManualContact(prev => ({ ...prev, email: e.target.value.toLowerCase() }))}
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>


                            <button
                                onClick={() => sendEmailToMultiple(Array.from(emailSelections))}
                                disabled={nSelected === 0}
                                className="w-full py-3 rounded-xl font-black text-sm uppercase tracking-wider transition-all mb-2 bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-30 disabled:cursor-not-allowed shadow-lg shadow-blue-500/20"
                            >
                                {nSelected === 0 ? 'Selecciona al menos uno' : `Enviar a ${nSelected} destinatario${nSelected > 1 ? 's' : ''}`}
                            </button>
                            <button onClick={() => setEmailChoice(false)} className="w-full py-2 text-white/40 hover:text-white text-xs font-semibold tracking-wide transition-colors">
                                CANCELAR
                            </button>
                        </div>
                    </div>
                );
            })()}

            {/* Modal de Gestión de Anexos */}
            {isAnexosOpen && <AnexosModal />}

            {/* La lectura del presupuesto tarda unos segundos y es normal cerrar
                Anexos antes de que acabe: el acuse sigue a la vista, abajo, para
                que se sepa qué cifra se ha escrito en la oportunidad. */}
            {!isAnexosOpen && lecturaPres && (
                <div className="fixed bottom-6 right-6 z-[250] w-[min(420px,calc(100vw-32px))] animate-fade-in">
                    <AvisoLecturaPresupuesto
                        flotante
                        lectura={lecturaPres}
                        guardado={guardadoPresupuestoLeido}
                        onDeshacer={deshacerLecturaPresupuesto}
                        onCerrar={() => setLecturaPres(null)}
                    />
                </div>
            )}

            {/* Popup unificado de envío de la propuesta (homogéneo con anexos / certificador) */}
            <EnviarPropuestaModal
                isOpen={enviarOpen}
                onClose={() => setEnviarOpen(false)}
                numexpte={displayId}
                candidates={propCandidates}
                // Tras corregir la ficha de un contacto desde el propio envío, se
                // releen sus datos: el canal se enciende solo si ya hay email o
                // teléfono, sin cerrar el popup ni rehacer el mensaje.
                onContactoActualizado={() => setContactosRefresh(n => n + 1)}
                buildDefaultMessage={buildCaption}
                buildAcceptMessage={buildAceptacion}
                buildAvisoFinal={buildAvisoFinal}
                getPdfHtml={getProposalPdfHtml}
                getEmailHtml={getProposalEmailHtml}
                buildSummaryData={buildPropSummaryData}
                expedienteId={inputs?.id_oportunidad}
                versionInfo={versionInfo}
                onVersionRegistrada={(info) => setVersionInfo(prev => ({
                    ...(prev || {}),
                    versiones: [...(prev?.versiones || []), info],
                    vigente: info,
                    siguiente: (info?.v || 0) + 1,
                }))}
                proposalResult={result}
                proposalInputs={inputs}
                ceeComparisonAvailable={!!ceeComparison}
                includeCee={includeCeeComp}
                onIncludeCeeChange={setIncludeCeeComp}
                fcVisible={fcVisible}
                fcEstado={fcEstado}
                includeFc={includeFc}
                onIncludeFcChange={setIncludeFc}
            />
        </div>
    );
}
