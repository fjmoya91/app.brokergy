/**
 * InteresFmView — /fm/:expedienteId?token=   (regla 267)
 *
 * El formulario que le cuenta al CLIENTE que ha salido el FACTOR MULTIPLICADOR
 * (RES060_FM, BOE-A-2026-23367): que su ayuda puede subir HASTA una cifra, qué
 * pide de más (lo suyo, uno a uno; lo técnico, «lo hacemos nosotros») y si le
 * interesa. Con el «sí»: si tiene las facturas de la luz del invierno, la oferta
 * de mantenimiento (por defecto NO, se firma igual) y un comentario; después, el
 * botón para subir las facturas (`subida_url`, ?need=FM_VIVIENDA_HABITUAL) y, si
 * el expediente ya es FM, el de firmar el convenio y el Anexo A.
 *
 * Lo que dice sale del backend (`requisitosClienteFm` de utils/viaFm.js): el panel
 * y esta página cuentan lo mismo. Nunca margen ni la cifra al S.O.
 *
 * DISEÑO: estilo «carta de pago» (regla 164), prefijo `.fm-`. Móvil primero.
 *
 * /fm/demo — con datos de MENTIRA, sin llamar a la API.
 */

import React, { useState, useEffect } from 'react';
import axios from 'axios';

const API = '/api/public';
const DEMO = 'demo';

const REQUISITOS_DEMO = {
    tuyos: [
        { key: 'FM_VIVIENDA_HABITUAL', titulo: 'Que sea tu vivienda habitual', texto: 'Se demuestra con las facturas de la luz del invierno anterior a la obra (o las del gas, si te calientas con gas): todas las del 1 de noviembre al 31 de marzo, sin que falte ninguna y todas del mismo suministro, con el CUPS (el código que empieza por ES) y la dirección de la casa.' },
        { key: 'FM_CONVENIO', titulo: 'Firmar el convenio nuevo y el Anexo A', texto: 'Te lo preparamos nosotros y se firma desde el móvil. Recoge que la ayuda tributa en el IRPF como la de ahora y que, si por lo que sea no se pudiera pedir por esta vía, se pide por la de siempre sin firmar nada más.' },
        { key: 'FM_OFERTA_MANTENIMIENTO', titulo: 'Firmar la oferta de mantenimiento de 2 años', texto: 'La norma obliga a que te la ofrezcan, pero no a contratarla: tu máquina es nueva y tiene garantía. Se firma igual, marcando si la contratas o no.' },
    ],
    nuestros: [
        { key: 'FM_TECNICO', titulo: 'Lo técnico lo hacemos nosotros con tu instalador', texto: 'El certificado de la instalación (con el agua mínima del circuito), las facturas con el número de serie de la máquina, el registro de la instalación y el certificado energético final. Tú no tienes que hacer nada de esto.' },
        { key: 'FM_PLAZO', titulo: 'Cuándo se pide y cuándo se cobra', texto: 'Por esta vía solo se puede pedir a partir del 15 de enero de 2027, por orden y con un cupo limitado, así que se cobra más tarde que por la vía de ahora. Si no entrara, se pide por la de siempre y cobras lo de ahora.' },
    ],
};

const vistaDemo = () => ({
    numero: '26RES060_000',
    nombre: 'María',
    hasta_eur: 6200,
    mejora_eur: 2100,
    requisitos: REQUISITOS_DEMO,
    video_url: null,
    respuesta: null,
    subida_url: null,
    firma_url: null,
    ya_fm: false,
});

/** 6200 → «6.200 €» (a mano: es-ES no agrupa los números de 4 cifras). */
const eurEntero = (n) => `${String(Math.round(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, '.')} €`;

const esVideoIncrustable = (u) => /youtube\.com|youtu\.be|vimeo\.com|drive\.google\.com/.test(String(u || ''));

/* ── Estilos: el registro de la carta de pago (copiado de RecibidoCobroView, .rc- → .fm-) ── */

const CSS = `
@font-face{font-family:'Antonio';font-style:normal;font-weight:700;font-display:swap;src:url('/fonts/Antonio-700-latin.woff2') format('woff2')}
.fm{--crema:#faf9f7;--tinta:#141111;--gris:#55585f;--gris2:#6b6e76;--linea:rgba(20,17,17,.08);--naranja:#ffa000;--naranja-txt:#b33a0a;--verde:#b1d13e;--verde-txt:#4d6b0f;--lima:#c7f601;
  --filete:linear-gradient(90deg,#fca508 0%,#f5c53f 30%,#eee475 55%,#c7d54c 78%,#b5cf38 100%);
  color-scheme:light;min-height:100vh;min-height:100dvh;background:var(--crema);color:var(--tinta);
  font-family:'Inter',-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;-webkit-font-smoothing:antialiased;
  position:relative;overflow-x:hidden}
.fm *{box-sizing:border-box}
.fm-filete-top{height:4px;background:var(--filete)}
.fm-halo{position:absolute;inset:0 0 auto 0;height:520px;pointer-events:none;
  background:radial-gradient(60% 55% at 50% 0%,rgba(255,160,0,.10),transparent 70%),radial-gradient(40% 40% at 85% 10%,rgba(199,246,1,.10),transparent 70%)}
.fm-col{position:relative;max-width:440px;margin:0 auto;padding:18px 16px calc(36px + env(safe-area-inset-bottom))}
.fm-head{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:6px 2px 22px}
.fm-logo{height:26px;width:auto;display:block}
.fm-exp{font:600 11.5px/1 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;color:var(--gris);background:#fff;border:1px solid var(--linea);border-radius:999px;padding:7px 10px;letter-spacing:.02em}
.fm-hola{font-size:15px;color:var(--gris);margin:8px 0 0}
.fm-stack > .fm-hola + *{margin-top:12px}
.fm-hola b{color:var(--tinta);font-weight:600}
.fm-card{background:#fff;border:1px solid var(--linea);border-radius:24px;box-shadow:0 1px 2px rgba(20,17,17,.04),0 8px 24px -12px rgba(20,17,17,.10);position:relative;overflow:hidden}
.fm-stack > * + *{margin-top:14px}
.fm-pad{padding:22px 20px}
.fm-eyebrow{font-size:11px;font-weight:800;letter-spacing:.13em;text-transform:uppercase;color:var(--naranja-txt)}
.fm-chip{display:inline-flex;align-items:center;gap:6px;height:26px;padding:0 10px 0 8px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase}
.fm-chip-verde{background:rgba(177,209,62,.18);color:var(--verde-txt)}
.fm-chip-lima{background:var(--lima);color:var(--tinta);padding:0 10px}
.fm-display{font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;letter-spacing:-.005em;color:var(--tinta)}
.fm-importe{font-size:76px;line-height:.95;margin:14px 0 0;display:flex;align-items:baseline;white-space:nowrap}
.fm-cent{font-size:36px;margin-left:2px}
.fm-meta{margin:12px 0 0;font-size:14px;color:var(--gris);line-height:1.5}
.fm-meta b{color:var(--tinta);font-weight:600}
.fm-filas{margin:16px 0 0;border-top:1px solid var(--linea)}
.fm-fila{display:flex;justify-content:space-between;gap:12px;padding:11px 0;border-bottom:1px solid var(--linea);font-size:14px}
.fm-fila:last-child{border-bottom:0}
.fm-fila dt{color:var(--gris)}
.fm-fila dd{margin:0;font-weight:600;text-align:right;font-variant-numeric:tabular-nums}
.fm-filete{height:6px;background:var(--filete)}
.fm-pregunta{padding:22px 20px 20px;border-top:1px solid var(--linea);background:linear-gradient(180deg,#fff, #fffdf8)}
.fm-h1{font-size:42px;line-height:1.2;margin:0}
.fm-h2{font-size:30px;line-height:1.05;margin:0}
.fm-h3{font-size:24px;line-height:1.08;margin:0}
.fm-mark{display:inline-block;line-height:1.02;background:var(--lima);padding:.04em .1em 0;border-radius:5px;white-space:nowrap;-webkit-box-decoration-break:clone;box-decoration-break:clone}
.fm-sub{font-size:15px;line-height:1.55;color:var(--gris);margin:10px 0 0}
.fm-btns{display:grid;gap:10px;margin-top:18px}
.fm-btn{appearance:none;-webkit-tap-highlight-color:transparent;display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:56px;padding:0 20px;border-radius:16px;border:0;cursor:pointer;
  font:700 16.5px/1.2 'Inter',sans-serif;text-decoration:none;transition:transform .12s ease,box-shadow .2s ease,background-color .2s ease,filter .2s ease}
.fm-btn:active{transform:scale(.98)}
.fm-btn:disabled{opacity:.55;cursor:default;transform:none}
.fm-btn:focus-visible,.fm-link:focus-visible{outline:3px solid var(--tinta);outline-offset:3px}
.fm-btn-pri{background:var(--naranja);color:#08090c;box-shadow:0 1px 0 rgba(255,255,255,.35) inset,0 10px 22px -10px rgba(255,160,0,.75)}
.fm-btn-pri:hover{filter:brightness(1.04)}
.fm-btn-sec{background:#fff;color:var(--tinta);border:1.5px solid rgba(20,17,17,.14);min-height:52px;font-size:15.5px}
.fm-btn-sec:hover{border-color:rgba(20,17,17,.3)}
.fm-btn-tinta{background:var(--tinta);color:#fff;min-height:54px;font-size:15.5px}
.fm-btn-tinta:hover{background:#2a2626}
.fm-link{appearance:none;background:none;border:0;cursor:pointer;min-height:44px;padding:0 4px;font:600 14.5px 'Inter',sans-serif;color:var(--tinta);text-decoration:underline;text-underline-offset:3px;text-decoration-color:rgba(20,17,17,.3);border-radius:8px}
.fm-link:disabled{opacity:.55}
.fm-nota{font-size:13px;color:var(--gris2);text-align:center;margin:12px 0 0;line-height:1.5}
/* confirmado */
.fm-ok{display:flex;align-items:center;gap:16px}
.fm-ok-txt{min-width:0}
.fm-ok-tit{font-size:34px;line-height:1;margin:10px 0 0;white-space:nowrap}
.fm-ok-tit2{display:block;font-size:24px;line-height:1.15;margin-top:4px}
.fm-ok-sub{font-size:13.5px;color:var(--gris);margin:6px 0 0}
.fm-check{flex:none;width:60px;height:60px}
.fm-check circle{fill:rgba(177,209,62,.16);stroke:var(--verde);stroke-width:3;stroke-dasharray:102;stroke-dashoffset:102;animation:fm-draw .6s cubic-bezier(.65,0,.45,1) .1s forwards;transform:rotate(-90deg);transform-origin:center}
.fm-check path{fill:none;stroke:var(--verde-txt);stroke-width:4;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:100;stroke-dashoffset:100;animation:fm-draw .38s cubic-bezier(.65,0,.45,1) .62s forwards}
.fm-check svg{display:block;animation:fm-pop .45s cubic-bezier(.2,1.4,.4,1) .55s both}
/* reseña */
.fm-res-top{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px}
.fm-stars{display:flex;gap:3px;color:var(--naranja)}
.fm-cuerpo{font-size:15.5px;line-height:1.6;color:#3b3e45;margin:12px 0 0}
.fm-prueba{display:flex;align-items:center;gap:12px;margin:16px 0 0;padding:12px 14px;border-radius:16px;background:var(--crema);border:1px solid var(--linea);font-size:14px;line-height:1.45;color:#3b3e45}
.fm-prueba b{color:var(--tinta);font-weight:700}
.fm-prueba-ico{flex:none;width:36px;height:36px;border-radius:12px;display:grid;place-items:center;background:rgba(177,209,62,.2);color:var(--verde-txt)}
.fm-res-pie{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px}
.fm-res-pie span{font-size:13px;color:var(--gris2)}
.fm-gracias{display:flex;align-items:flex-start;gap:14px;margin-top:2px}
.fm-gracias-ico{flex:none;width:48px;height:48px;border-radius:16px;display:grid;place-items:center;background:rgba(177,209,62,.2);color:var(--verde-txt)}
.fm-gracias p{margin:0;font-size:15px;color:var(--gris);line-height:1.5}
/* todavía no */
.fm-ambar{margin-top:2px;padding:16px;border-radius:18px;background:#fff7e6;border:1px solid #f6dca4}
.fm-ambar-top{display:flex;gap:12px;align-items:flex-start}
.fm-ambar-ico{flex:none;width:40px;height:40px;border-radius:12px;display:grid;place-items:center;background:#ffe9bd;color:#7a4b00}
.fm-ambar h2{margin:2px 0 0;font-size:16px;font-weight:700;color:#3d2a00}
.fm-ambar p{margin:6px 0 0;font-size:14.5px;line-height:1.55;color:#5c4100}
/* documentación */
.fm-doc-top{display:flex;gap:14px;align-items:center}
.fm-doc-ico{flex:none;width:48px;height:48px;border-radius:16px;display:grid;place-items:center;background:var(--crema);border:1px solid var(--linea);color:var(--tinta)}
.fm-lista{list-style:none;padding:0;margin:16px 0 0;display:grid;gap:10px}
.fm-lista li{display:flex;align-items:center;gap:10px;font-size:14.5px;color:#3b3e45}
.fm-lista svg{flex:none;color:var(--verde-txt)}
/* firma */
.fm-firma{display:flex;align-items:center;gap:14px;margin:28px 4px 0;padding-top:22px;border-top:1px solid var(--linea)}
.fm-sello{flex:none;width:52px;height:52px;border-radius:50%;box-shadow:0 2px 8px -2px rgba(20,17,17,.18);background:#fff}
.fm-firma b{display:block;font-size:15px;font-weight:700}
.fm-firma span{display:block;font-size:12.5px;color:var(--gris);margin-top:2px;line-height:1.4}
.fm-firma span + span{margin-top:0}
.fm-pie{text-align:center;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:var(--gris2);margin:22px 0 0;font-weight:700}
/* esqueleto */
.fm-sk{background:linear-gradient(90deg,#efede9 0%,#f7f5f2 50%,#efede9 100%);background-size:200% 100%;animation:fm-shim 1.3s linear infinite;border-radius:24px}
.fm-spin{animation:fm-rot .8s linear infinite}
/* entradas */
.fm-in{animation:fm-up .55s cubic-bezier(.2,.8,.2,1) both}
@keyframes fm-up{from{opacity:0;transform:translateY(12px)}to{opacity:1;transform:none}}
@keyframes fm-draw{to{stroke-dashoffset:0}}
@keyframes fm-pop{0%{transform:scale(1)}50%{transform:scale(1.08)}100%{transform:scale(1)}}
@keyframes fm-shim{to{background-position:-200% 0}}
@keyframes fm-rot{to{transform:rotate(360deg)}}
@media (max-width:360px){.fm-importe{font-size:64px}.fm-cent{font-size:30px}.fm-h1{font-size:34px}.fm-h2{font-size:27px}}
@media (min-width:768px){.fm-col{padding-top:40px}.fm-pad{padding:26px 26px}.fm-pregunta{padding:24px 26px 24px}}
@media (prefers-reduced-motion:reduce){
  .fm-in,.fm-check svg,.fm-sk,.fm-spin{animation:none}
  .fm-check circle,.fm-check path{animation:none;stroke-dashoffset:0}
  .fm-btn{transition:none}
}
/* Lo propio de esta página */
.fm-req{list-style:none;margin:14px 0 0;padding:0}
.fm-req li{display:flex;gap:12px;padding:12px 0;border-top:1px solid var(--linea)}
.fm-req li:first-child{border-top:0;padding-top:4px}
.fm-req-n{flex:none;width:26px;height:26px;border-radius:50%;background:var(--tinta);color:#fff;font:800 12.5px/26px Inter,system-ui,sans-serif;text-align:center}
.fm-req-n.fm-nos{background:var(--verde);color:var(--tinta)}
.fm-req b{display:block;font-size:15.5px;line-height:1.3;margin-bottom:3px}
.fm-req p{margin:0;font-size:14px;line-height:1.5;color:var(--gris)}
.fm-opcs{display:grid;gap:8px;margin-top:10px}
.fm-opc{display:flex;align-items:center;gap:12px;width:100%;min-height:52px;padding:12px 14px;border-radius:14px;border:1.5px solid rgba(20,17,17,.14);background:#fff;color:var(--tinta);font:600 15px/1.3 Inter,system-ui,sans-serif;text-align:left;cursor:pointer}
.fm-opc[aria-checked="true"]{border-color:var(--naranja);background:#fff8ea}
.fm-opc-bola{flex:none;width:20px;height:20px;border-radius:50%;border:2px solid rgba(20,17,17,.3);display:grid;place-items:center}
.fm-opc[aria-checked="true"] .fm-opc-bola{border-color:var(--naranja)}
.fm-opc[aria-checked="true"] .fm-opc-bola::after{content:"";width:10px;height:10px;border-radius:50%;background:var(--naranja)}
.fm-opc small{display:block;font-weight:500;font-size:13px;color:var(--gris2);margin-top:2px}
.fm-preg{font:700 16px/1.35 Inter,system-ui,sans-serif;margin:20px 0 0}
.fm-preg:first-child{margin-top:0}
.fm-ayuda{font-size:13.5px;line-height:1.5;color:var(--gris);margin:4px 0 0}
.fm-texto{width:100%;box-sizing:border-box;margin-top:10px;min-height:84px;padding:12px 14px;border-radius:14px;border:1.5px solid rgba(20,17,17,.14);font:500 15px/1.45 Inter,system-ui,sans-serif;color:var(--tinta);background:#fff;resize:vertical}
.fm-texto:focus,.fm-opc:focus-visible{outline:2px solid var(--naranja);outline-offset:2px}
.fm-video{margin-top:14px;border-radius:16px;overflow:hidden;background:#000;aspect-ratio:9/16;max-height:70vh;width:100%}
.fm-video video,.fm-video iframe{width:100%;height:100%;border:0;display:block}
.fm-pasos{list-style:none;margin:16px 0 0;padding:0;counter-reset:p}
.fm-pasos li{padding:14px 0;border-top:1px solid var(--linea)}
.fm-pasos li:first-child{border-top:0}
.fm-pasos b{display:block;font-size:15.5px;margin-bottom:4px}
.fm-pasos p{margin:0 0 10px;font-size:14px;line-height:1.5;color:var(--gris)}
`;

/* ── Iconos (trazo, 24×24) ─────────────────────────────────────────────────── */

const Ico = ({ d, size = 20, sw = 2, children, ...p }) => (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...p}>
        {d ? <path d={d} /> : children}
    </svg>
);
const IcoFlecha = (p) => <Ico d="M5 12h14M13 6l6 6-6 6" {...p} />;
const IcoSubir = (p) => <Ico {...p}><path d="M12 16V4" /><path d="M7 9l5-5 5 5" /><path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" /></Ico>;
const IcoFirma = (p) => <Ico {...p}><path d="M4 19c3-1 4-6 6-6s1 4 3 4 2-3 4-3 2 2 3 2" /><path d="M15 4l5 5-8 8H7v-5z" /></Ico>;
const IcoAlerta = (p) => <Ico {...p}><circle cx="12" cy="12" r="9" /><path d="M12 8v5M12 16.5v.01" /></Ico>;
const Spinner = () => (
    <svg className="fm-spin" width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity=".25" strokeWidth="3" />
        <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
);
const CheckDibujado = () => (
    <div className="fm-check">
        <svg viewBox="0 0 60 60" width="60" height="60" aria-hidden="true">
            <circle cx="30" cy="30" r="26.5" pathLength="100" />
            <path d="M19 31l7.5 7.5L42 23" pathLength="100" />
        </svg>
    </div>
);

/* ── Piezas ────────────────────────────────────────────────────────────────── */

function Marco({ children, numero }) {
    return (
        <div className="fm">
            <style>{CSS}</style>
            <div className="fm-filete-top" />
            <div className="fm-halo" />
            <main className="fm-col">
                <header className="fm-head">
                    <img className="fm-logo" src="/logo_brokergy_dark.png" alt="BROKERGY · Ingeniería Energética" width="130" height="26" />
                    {numero && <span className="fm-exp" aria-label={`Expediente ${numero}`}>{numero}</span>}
                </header>
                {children}
            </main>
        </div>
    );
}

function Firma() {
    return (
        <footer>
            <div className="fm-firma">
                <img className="fm-sello" src="/logo-brokergy-circular.png" alt="" width="52" height="52" />
                <div>
                    <b>Fran Moya</b>
                    <span>CEO de BROKERGY</span>
                    <span>Ingeniero colegiado nº 1779 · COGITI</span>
                </div>
            </div>
            <p className="fm-pie">BROKERGY · Ingeniería Energética</p>
        </footer>
    );
}

function Opcion({ marcada, onClick, children, detalle }) {
    return (
        <button type="button" role="radio" aria-checked={marcada} className="fm-opc" onClick={onClick}>
            <span className="fm-opc-bola" />
            <span>{children}{detalle && <small>{detalle}</small>}</span>
        </button>
    );
}

function ListaRequisitos({ items, nuestros }) {
    return (
        <ul className="fm-req">
            {items.map((r, i) => (
                <li key={r.key}>
                    <span className={`fm-req-n${nuestros ? ' fm-nos' : ''}`}>{i + 1}</span>
                    <div><b>{r.titulo}</b><p>{r.texto}</p></div>
                </li>
            ))}
        </ul>
    );
}

/* ── Página ────────────────────────────────────────────────────────────────── */

export function InteresFmView({ expedienteId, token }) {
    const demo = expedienteId === DEMO;
    // MODO PRUEBA (utils/fmPrueba.js del backend): enseña la obra real y no guarda nada.
    const [prueba] = useState(() => {
        try { return new URLSearchParams(window.location.search).get('prueba') || null; } catch { return null; }
    });
    const [info, setInfo] = useState(null);
    const [error, setError] = useState(null);
    const [paso, setPaso] = useState(null); // null | 'si' (rellenando el «sí»)
    const [facturas, setFacturas] = useState(null);
    const [mantenimiento, setMantenimiento] = useState('no');
    const [comentario, setComentario] = useState('');
    const [enviando, setEnviando] = useState(false);
    const [fallo, setFallo] = useState(null);

    // La página es CLARA aunque la app sea oscura (mismo gesto que la carta de pago).
    useEffect(() => {
        const b = document.body;
        const prev = { bg: b.style.background, color: b.style.color, cs: b.style.colorScheme };
        b.style.background = '#faf9f7';
        b.style.color = '#141111';
        b.style.colorScheme = 'light';
        let meta = document.querySelector('meta[name="theme-color"]');
        const prevMeta = meta?.getAttribute('content');
        if (meta) meta.setAttribute('content', '#faf9f7');
        return () => {
            b.style.background = prev.bg;
            b.style.color = prev.color;
            b.style.colorScheme = prev.cs;
            if (meta && prevMeta != null) meta.setAttribute('content', prevMeta);
        };
    }, []);

    useEffect(() => {
        if (demo) { setInfo(vistaDemo()); return; }
        axios.get(`${API}/fm-interes/${expedienteId}`, { params: prueba ? { token, prueba } : { token } })
            .then((r) => setInfo(r.data))
            .catch((e) => setError(e.response?.data?.error || 'No hemos podido abrir esta página. Prueba en unos minutos.'));
    }, [demo, expedienteId, token, prueba]);

    // Con el «sí», el backend prepara el Anexo A y el Convenio en segundo plano
    // (services/fmAnexosAuto.js) y se los manda por WhatsApp. La página pregunta
    // cada 4 s, hasta 2 minutos, y en cuanto están enseña «Firmar ahora». En la
    // prueba y en /fm/demo se simula: no hay nada que esperar.
    const preparando = !!info?.anexos_preparando;
    const simulado = demo || !!info?.prueba;
    useEffect(() => {
        if (!preparando) return undefined;
        if (simulado) {
            const t = setTimeout(() => setInfo((v) => (v ? { ...v, anexos_preparando: false, firma_url: '#prueba' } : v)), 2500);
            return () => clearTimeout(t);
        }
        let vivo = true;
        let vueltas = 0;
        let t = null;
        const mirar = async () => {
            vueltas += 1;
            try {
                const r = await axios.get(`${API}/fm-interes/${expedienteId}`, { params: { token } });
                if (!vivo) return;
                if (r.data?.firma_url || !r.data?.anexos_preparando) { setInfo(r.data); return; }
            } catch { /* se vuelve a probar */ }
            if (!vivo) return;
            if (vueltas >= 30) { setInfo((v) => (v ? { ...v, anexos_preparando: false } : v)); return; }
            t = setTimeout(mirar, 4000);
        };
        t = setTimeout(mirar, 4000);
        return () => { vivo = false; clearTimeout(t); };
    }, [preparando, simulado, expedienteId, token]);

    const tieneMantenimiento = !!info?.requisitos?.tuyos?.some((r) => r.key === 'FM_OFERTA_MANTENIMIENTO');

    const responder = async (interesa) => {
        if (interesa && !facturas) { setFallo('Dinos si tienes las facturas de la luz (o del gas) del invierno.'); return; }
        setFallo(null);
        setEnviando(true);
        const cuerpo = { token, interesa, facturas: interesa ? facturas : null, mantenimiento: interesa ? mantenimiento : null, comentario, ...(prueba ? { prueba } : {}) };
        try {
            if (demo) {
                await new Promise((r) => setTimeout(r, 450));
                setInfo((v) => ({
                    ...v,
                    respuesta: { interesa, facturas: cuerpo.facturas, mantenimiento: cuerpo.mantenimiento, comentario: comentario || null, at: new Date().toISOString() },
                    subida_url: interesa ? '#prueba' : null,
                    anexos_preparando: !!interesa,
                }));
            } else {
                const r = await axios.post(`${API}/fm-interes/${expedienteId}`, cuerpo);
                setInfo(r.data);
            }
            setPaso(null);
            window.scrollTo?.({ top: 0, behavior: 'smooth' });
        } catch (e) {
            setFallo(e.response?.data?.error || 'No hemos podido guardar tu respuesta. Prueba en unos minutos.');
        } finally {
            setEnviando(false);
        }
    };

    const cambiarDeIdea = () => {
        setInfo((v) => ({ ...v, respuesta: null }));
        setPaso(null);
    };

    if (error) {
        return (
            <Marco>
                <section className="fm-card fm-pad fm-in" role="alert">
                    <div className="fm-ambar-top">
                        <span className="fm-ambar-ico" style={{ background: '#fde8e6', color: '#9b1c1c' }}><IcoAlerta size={22} /></span>
                    </div>
                    <h1 className="fm-display fm-h2" style={{ marginTop: 14 }}>Algo no ha ido bien</h1>
                    <p className="fm-sub">{error}</p>
                    <p className="fm-sub">Si el enlace te lo hemos mandado por WhatsApp, contéstanos por ahí y te lo reenviamos.</p>
                </section>
                <Firma />
            </Marco>
        );
    }

    if (!info) {
        return (
            <Marco>
                <div className="fm-stack" aria-busy="true">
                    <div className="fm-sk" style={{ height: 18, width: '40%' }} />
                    <div className="fm-sk" style={{ height: 420 }} />
                    <div className="fm-sk" style={{ height: 180 }} />
                </div>
            </Marco>
        );
    }

    const resp = info.respuesta;
    const tuyos = info.requisitos?.tuyos || [];
    const nuestros = info.requisitos?.nuestros || [];
    const hasta = Number(info.hasta_eur) || 0;
    const mejora = Number(info.mejora_eur) || 0;
    const facturasTexto = {
        si: 'Ya las tienes: súbelas aquí, en PDF o en foto, todas las del 1 de noviembre al 31 de marzo.',
        buscar: 'Se descargan de la web o la app de tu compañía de la luz. Cuando las tengas, súbelas aquí.',
        no: 'Pídeselas a tu compañía de la luz (en su web o su app salen todas). Cuando las tengas, súbelas aquí.',
    };

    // «Lo siguiente»: firmar va PRIMERO en cuanto se puede (o se está preparando) y
    // es la acción naranja; subir las facturas queda debajo, en tinta (regla 164:
    // una sola acción naranja por tarjeta). Un «#prueba» enseña el botón sin abrir nada.
    const firmaPrimero = !!(info.firma_url || preparando);
    const botonInerte = (clase, icono, texto, nota) => (
        <>
            <span className={`fm-btn ${clase}`} aria-disabled="true" style={{ opacity: 0.6, cursor: 'default' }}>{icono} {texto}</span>
            <p className="fm-nota">{nota}</p>
        </>
    );
    const claseFacturas = firmaPrimero ? 'fm-btn-tinta' : 'fm-btn-pri';
    const pasoFacturas = tuyos.some((r) => r.key === 'FM_VIVIENDA_HABITUAL') && (
        <li key="facturas">
            <b>Sube las facturas de la luz (o del gas) del invierno</b>
            <p>{facturasTexto[resp?.facturas] || facturasTexto.si}</p>
            {info.subida_url === '#prueba'
                ? botonInerte(claseFacturas, <IcoSubir />, 'Subir las facturas', 'En la prueba este botón no abre la subida real.')
                : info.subida_url
                ? <a className={`fm-btn ${claseFacturas}`} href={info.subida_url}><IcoSubir /> Subir las facturas</a>
                : <p className="fm-nota">En un momento te mandamos el enlace para subirlas.</p>}
        </li>
    );
    const pasoFirma = (
        <li key="firma">
            <b>Firma el convenio nuevo y el Anexo A</b>
            {preparando ? (
                <>
                    <p>Los estamos preparando con los datos de tu obra. Es un momento.</p>
                    <span className="fm-btn fm-btn-pri" role="status" aria-disabled="true" style={{ opacity: 0.75, cursor: 'default' }}><Spinner /> Preparando…</span>
                </>
            ) : info.firma_url ? (
                <>
                    <p>Desde el móvil, en dos minutos. Te los mandamos también por WhatsApp, para que los tengas.</p>
                    {info.firma_url === '#prueba'
                        ? botonInerte('fm-btn-pri', <IcoFirma />, 'Firmar ahora', 'En la prueba este botón no abre la firma real.')
                        : <a className="fm-btn fm-btn-pri" href={info.firma_url}><IcoFirma /> Firmar ahora</a>}
                </>
            ) : (
                <p>Te los preparamos y te avisamos por WhatsApp cuando estén listos para firmar desde el móvil.</p>
            )}
        </li>
    );

    return (
        <Marco numero={info.numero}>
            <div className="fm-stack">
                {info.prueba && (
                    <p role="status" style={{ margin: 0, padding: '10px 14px', borderRadius: 14, background: '#fff4d6', color: '#7a4b00', fontSize: 13.5, fontWeight: 600, lineHeight: 1.45 }}>
                        MODO PRUEBA · Es lo que vería el cliente, pero no se guarda nada y no le llega nada.
                    </p>
                )}
                {/* 0 · Al contestar, el resultado va ARRIBA del todo: es lo primero que ve al volver a la página */}
                {(resp?.interesa === true || info.ya_fm) && (
                    <section className="fm-card fm-pad fm-in">
                        {resp?.interesa === true && (
                            <div className="fm-ok">
                                <CheckDibujado />
                                <div className="fm-ok-txt">
                                    <h2 className="fm-display fm-ok-tit">¡Hecho!</h2>
                                    <span className="fm-display fm-ok-tit2">Nos ponemos con ello.</span>
                                </div>
                            </div>
                        )}
                        <p className="fm-eyebrow" style={{ marginTop: resp?.interesa ? 18 : 0 }}>Lo siguiente</p>
                        <ol className="fm-pasos">
                            {firmaPrimero ? <>{pasoFirma}{pasoFacturas}</> : <>{pasoFacturas}{pasoFirma}</>}
                        </ol>
                        {resp?.interesa === true && !info.ya_fm && (
                            <button type="button" className="fm-link" onClick={cambiarDeIdea}>¿Has cambiado de idea?</button>
                        )}
                    </section>
                )}

                {resp?.interesa === false && !info.ya_fm && (
                    <section className="fm-card fm-pad fm-in">
                        <div className="fm-ok">
                            <CheckDibujado />
                            <div className="fm-ok-txt">
                                <h2 className="fm-display fm-ok-tit">Entendido</h2>
                                <span className="fm-display fm-ok-tit2">Seguimos por la vía de ahora.</span>
                            </div>
                        </div>
                        <p className="fm-sub" style={{ textAlign: 'center' }}>No tienes que hacer nada: tu expediente sigue igual que estaba.</p>
                        <div className="fm-btns">
                            <button type="button" className="fm-btn fm-btn-sec" onClick={cambiarDeIdea}>¿Has cambiado de idea?</button>
                        </div>
                    </section>
                )}

                {/* 1 · La noticia y la cifra */}
                <section className="fm-card fm-pad fm-in">
                    <p className="fm-eyebrow">Normativa nueva · factor multiplicador</p>
                    {info.nombre && <p className="fm-hola">Hola, {info.nombre}:</p>}
                    <h1 className="fm-display fm-h1">Tu ayuda puede <span className="fm-mark">subir</span></h1>
                    <p className="fm-sub">
                        {info.ya_fm
                            ? 'Tu expediente ya va por la vía nueva del factor multiplicador, que premia las bombas de calor que más ahorran. Si se consigue, tu ayuda puede llegar hasta:'
                            : 'Ha salido una normativa nueva, el «factor multiplicador», que premia las bombas de calor que más ahorran. Hemos revisado tu obra y encaja: por esta vía tu ayuda puede llegar hasta:'}
                    </p>
                    {hasta > 0 && (
                        <p className="fm-display fm-importe" style={{ marginTop: 14 }}>
                            {eurEntero(hasta).replace(' €', '')}<span className="fm-cent"> €</span>
                        </p>
                    )}
                    {mejora > 0 && <p className="fm-meta"><span className="fm-chip fm-chip-verde">{eurEntero(mejora)} más que por la vía de ahora</span></p>}
                    <p className="fm-nota">Es un máximo, no una cifra cerrada: la final depende del ahorro que se verifique. A cambio, pide algunas cosas más, que te contamos aquí abajo.</p>
                </section>

                {info.video_url && (
                    <section className="fm-card fm-pad fm-in">
                        <p className="fm-eyebrow">En cuatro minutos</p>
                        <h2 className="fm-display fm-h3">Te lo contamos en vídeo</h2>
                        <div className="fm-video">
                            {esVideoIncrustable(info.video_url)
                                ? <iframe src={info.video_url} title="El factor multiplicador, explicado en vídeo" allow="autoplay; encrypted-media; picture-in-picture" allowFullScreen />
                                : <video src={info.video_url} controls playsInline preload="metadata" />}
                        </div>
                    </section>
                )}

                {/* 2 · Lo que pide */}
                <section className="fm-card fm-pad fm-in">
                    <p className="fm-eyebrow">Lo que te toca a ti</p>
                    <h2 className="fm-display fm-h3">{tuyos.length === 1 ? 'Una cosa' : `${tuyos.length} cosas`}, y te ayudamos en todas</h2>
                    <ListaRequisitos items={tuyos} />
                </section>
                <section className="fm-card fm-pad fm-in">
                    <p className="fm-eyebrow">Lo que hacemos nosotros</p>
                    <h2 className="fm-display fm-h3">El resto, de nuestra cuenta</h2>
                    <ListaRequisitos items={nuestros} nuestros />
                </section>

                {/* 3 · La pregunta (lo que toca después va arriba, en el 0) */}
                {!resp && !info.ya_fm && (
                    <section className="fm-card fm-pad fm-in" aria-labelledby="fm-preg">
                        <p className="fm-eyebrow">Tú decides</p>
                        <h2 id="fm-preg" className="fm-display fm-h2">¿Te interesa?</h2>
                        {paso !== 'si' ? (
                            <>
                                <p className="fm-sub">Si nos dices que sí, lo preparamos todo. Si prefieres no complicarte, seguimos por la vía de ahora y no tienes que hacer nada.</p>
                                <div className="fm-btns">
                                    <button type="button" className="fm-btn fm-btn-pri" onClick={() => setPaso('si')}>Sí, me interesa <IcoFlecha /></button>
                                    <button type="button" className="fm-btn fm-btn-sec" disabled={enviando} onClick={() => responder(false)}>
                                        {enviando ? <Spinner /> : 'No, sigo con la vía de ahora'}
                                    </button>
                                </div>
                            </>
                        ) : (
                            <div style={{ marginTop: 16 }}>
                                <p className="fm-preg">¿Tienes las facturas de la luz del 1 de noviembre al 31 de marzo pasados?</p>
                                <p className="fm-ayuda">Las de la casa de la obra, todas, con el CUPS (el código que empieza por ES) y la dirección. Si te calientas con gas, también valen las del gas.</p>
                                <div className="fm-opcs" role="radiogroup" aria-label="Facturas de la luz o del gas">
                                    <Opcion marcada={facturas === 'si'} onClick={() => setFacturas('si')}>Sí, las tengo</Opcion>
                                    <Opcion marcada={facturas === 'buscar'} onClick={() => setFacturas('buscar')} detalle="En la web o la app de tu compañía salen todas">Las busco</Opcion>
                                    <Opcion marcada={facturas === 'no'} onClick={() => setFacturas('no')} detalle="Te decimos cómo pedírselas a tu compañía">No las tengo</Opcion>
                                </div>

                                {tieneMantenimiento && (
                                    <>
                                        <p className="fm-preg">La oferta de mantenimiento de 2 años</p>
                                        <p className="fm-ayuda">La norma obliga a ofrecértela, no a contratarla: tu máquina es nueva y tiene garantía. Se firma igual, marques lo que marques.</p>
                                        <div className="fm-opcs" role="radiogroup" aria-label="Oferta de mantenimiento">
                                            <Opcion marcada={mantenimiento === 'no'} onClick={() => setMantenimiento('no')} detalle="Lo normal">No la contrato</Opcion>
                                            <Opcion marcada={mantenimiento === 'si'} onClick={() => setMantenimiento('si')} detalle="Te pasamos las condiciones">Sí, me interesa</Opcion>
                                        </div>
                                    </>
                                )}

                                <p className="fm-preg">¿Algo que quieras contarnos? <span style={{ fontWeight: 500, color: 'var(--gris2)' }}>(opcional)</span></p>
                                <textarea className="fm-texto" maxLength={500} value={comentario} onChange={(e) => setComentario(e.target.value)} placeholder="Una duda, un teléfono mejor para llamarte…" />

                                {fallo && <p className="fm-nota" role="alert" style={{ color: 'var(--naranja-txt)' }}>{fallo}</p>}
                                <div className="fm-btns">
                                    <button type="button" className="fm-btn fm-btn-pri" disabled={enviando} onClick={() => responder(true)}>
                                        {enviando ? <><Spinner /> Enviando…</> : <>Enviar mi respuesta <IcoFlecha /></>}
                                    </button>
                                    <button type="button" className="fm-link" onClick={() => setPaso(null)}>Volver</button>
                                </div>
                            </div>
                        )}
                        {fallo && paso !== 'si' && <p className="fm-nota" role="alert" style={{ color: 'var(--naranja-txt)' }}>{fallo}</p>}
                    </section>
                )}

                <Firma />
            </div>
        </Marco>
    );
}

export default InteresFmView;
