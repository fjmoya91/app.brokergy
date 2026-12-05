// ─────────────────────────────────────────────────────────────────────────────
// Piel «carta de pago» (regla 164) de la OPORTUNIDAD vista por el EQUIPO. Prefijo
// `.oe-`. Desde el 03/12/2026 es la MISMA página que la del partner (`.po-`,
// estiloOportunidadPartner.js; Fran: «sobre eso trabaja, para que sea homogéneo»):
// cabecera con la dirección y los cuatro pasos, el bono y su tarjeta de al lado,
// las cuentas del cliente, «Siguiente paso» con UNA acción naranja. Lo que es solo
// del equipo (qué ve el cliente, la tramitación, el margen) va debajo, con los
// mismos tokens.
//
// Las cifras del cliente (y el margen, solo ADMIN) se quedan A LA VISTA:
//   · ≥ 1280 px: la columna derecha (`.oe-a-lado`) es sticky dentro del <main>;
//   · 768–1279 px: una barra pegada abajo (`.oe-barra-pc`, sticky en el flujo);
//   · < 768 px: una barra fija sobre la barra de pestañas (`.oe-barra-movil`,
//     con portal a <body>, regla 29.b).
// Las dos barras se esconden mientras la tarjeta del bono (`#oe-cifras`) se ve.
// ─────────────────────────────────────────────────────────────────────────────

// El papel crema de la página del equipo (la raíz de CalculatorView y el banco).
// El filete va de FONDO, no con overflow ni ::before: un overflow en un antepasado
// rompería el sticky de la columna derecha.
//
// `.oe-acc-sitio` es el hueco de la barra de ACCESOS (04/12/2026): hijo directo de
// `.oe-pagina`, sticky arriba del <main> y con el papel de fondo a todo el ancho
// (márgenes negativos = el padding de la página), para que lo que pasa por debajo
// no asome. Va aquí y no en `CSS_OPORTUNIDAD_EQUIPO` porque está fuera de `.oe`.
// En el móvil (<768 px) el <main> de DashboardLayout lleva arriba su propia barra
// sticky de 56 px (`h-14`, z-30, hamburguesa + logo): la de accesos se pega DEBAJO
// (`top:56px`) y por debajo de ella en z, para que al final de la página se vaya por detrás.
export const CSS_PAGINA_EQUIPO = `.oe-pagina{position:relative;background:linear-gradient(90deg,#fca508 0%,#f5c53f 30%,#eee475 55%,#c7d54c 78%,#b5cf38 100%) top/100% 4px no-repeat,#faf9f7;border-radius:28px;padding:22px 18px 24px;color-scheme:light;box-shadow:0 24px 60px -30px rgba(0,0,0,.6)}
.oe-acc-sitio{position:sticky;top:0;z-index:40;container-type:inline-size;margin:0 -18px 12px;padding:8px 18px;background:#faf9f7}
.oe-acc-sitio:empty{display:none}
@media(max-width:767.98px){.oe-acc-sitio{top:56px;z-index:29}}
@media(min-width:768px){.oe-pagina{padding:30px 34px 34px}.oe-acc-sitio{margin:0 -34px 14px;padding:8px 34px}}`;

export const CSS_OPORTUNIDAD_EQUIPO = `
@font-face{font-family:'Antonio';font-style:normal;font-weight:700;font-display:swap;src:url('/fonts/Antonio-700-latin.woff2') format('woff2')}
.oe{--crema:#faf9f7;--tinta:#141111;--gris:#55585f;--linea:rgba(20,17,17,.08);--naranja:#ffa000;--naranja-txt:#b33a0a;--lima:#c7f601;--verde:#4d6b0f;
  --filete:linear-gradient(90deg,#fca508 0%,#f5c53f 30%,#eee475 55%,#c7d54c 78%,#b5cf38 100%);
  color-scheme:light;color:var(--tinta);font-family:'Inter',system-ui,sans-serif;font-size:14px;line-height:1.5}
.oe *{box-sizing:border-box}
:where(.oe) p,:where(.oe) h1,:where(.oe) h2,:where(.oe) ul,:where(.oe) ol{margin:0}

/* ── La rejilla de la página ── */
.oe-layout{display:grid;grid-template-columns:minmax(0,1fr);gap:14px;align-items:start}
.oe-layout>*{min-width:0}
.oe-a-panel,.oe-a-lado{display:flex;flex-direction:column;gap:14px}
@media(min-width:1280px){
  .oe-layout{grid-template-columns:minmax(0,1fr) 340px;column-gap:20px}
  .oe-a-cab{grid-column:1/-1}
  /* top: por debajo de la barra de ACCESOS (.oe-acc-sitio, ~72 px), que también es sticky. */
  .oe-a-lado{grid-column:2;grid-row:2 / span 3;position:sticky;top:84px;align-self:start;max-height:calc(100vh - 100px);overflow:auto;overscroll-behavior:contain;scrollbar-width:thin;padding-bottom:2px}
  .oe-a-panel{grid-column:1;grid-row:2}
  .oe-a-form{grid-column:1;grid-row:3}
  .oe-a-res{grid-column:1;grid-row:4}
}

/* ── Cabecera: lo mismo que la del partner ── */
.oe-eti{font-size:10.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--gris)}
.oe-cab{display:flex;flex-wrap:wrap;align-items:flex-start;justify-content:space-between;gap:12px}
.oe-h1{margin-top:4px!important;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:clamp(28px,6vw,40px);line-height:1.12;color:var(--tinta)}
.oe-mark{background:linear-gradient(transparent 58%,var(--lima) 58%,var(--lima) 92%,transparent 92%);padding:0 .08em}
.oe-ref{margin-top:4px!important;color:var(--gris);font-size:14.5px}
.oe-chips{display:flex;gap:6px;flex-wrap:wrap;align-items:center}
.oe-chip{padding:6px 10px;border-radius:999px;font-size:11px;font-weight:700;letter-spacing:.03em;background:#fff;border:1px solid var(--linea);color:var(--tinta)}
.oe-barras{display:flex;gap:4px;list-style:none;margin:18px 0 0!important;padding:0}
.oe-barras li{flex:1;min-width:0;font-size:11px;font-weight:600;color:var(--gris);line-height:1.25}
.oe-barras li span{display:block;height:6px;border-radius:999px;background:rgba(20,17,17,.1);margin-bottom:6px}
.oe-barras li.hecho span{background:#6b8f12}
.oe-barras li.ahora{color:var(--tinta);font-weight:800}
.oe-barras li.ahora span{background:var(--tinta)}
.oe-guardar{margin-top:14px;display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;padding:10px 12px 10px 16px;border-radius:16px;background:#fff3d6;border:1px solid #f0d08a;color:#5c4100;font-size:13px;font-weight:600}
.oe-guardar .oe-btn2{border-color:#e0b24a}

/* ── Tarjetas ── */
.oe-card{position:relative;background:#fff;border-radius:24px;border:1px solid rgba(20,17,17,.06);box-shadow:0 12px 32px -18px rgba(20,17,17,.18);padding:22px 20px}
.oe-cifra{margin-top:8px!important;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:clamp(52px,12vw,64px);line-height:1;font-variant-numeric:tabular-nums;color:var(--tinta)}
.oe-cifra-2{font-size:clamp(40px,9vw,52px)}
.oe-cifra-sub{margin-top:8px!important;font-size:12.5px;color:var(--gris)}
.oe-otra{margin-top:6px!important;font-size:13px;color:var(--gris)}
.oe-otra b{color:var(--tinta)}
.oe-link{position:relative;display:inline;background:none;border:0;padding:0;font:inherit;font-weight:700;color:var(--naranja-txt);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
/* Zona táctil de 44 px sin cambiar cómo se ve el enlace. */
.oe-link::after{content:'';position:absolute;inset:-12px -4px}

/* Las cifras de la columna derecha, una por fila */
.oe-datos{margin-top:14px!important;list-style:none;padding:0;display:flex;flex-direction:column}
.oe-datos li{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:9px 0;border-top:1px solid var(--linea);font-size:13px}
.oe-datos li>span{color:var(--gris);min-width:0}
.oe-datos li small{display:block;font-size:11.5px;color:var(--gris)}
.oe-datos li b{flex:none;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:22px;line-height:1.1;font-variant-numeric:tabular-nums;text-align:right}
/* El margen (solo ADMIN): en tinta, como lo demás; el candado dice que es solo tuyo.
   En naranja oscuro se leía como un aviso en rojo (regla 164: avisos en ámbar, nunca en rojo). */
.oe-datos li.margen>span{display:inline-flex;align-items:center;gap:6px;color:var(--tinta);font-weight:700}
.oe-datos li.margen>span svg{color:var(--gris)}
.oe-datos li.ahorro b{font-family:'Inter',system-ui,sans-serif;font-size:13px;font-weight:700}

/* El bono y lo que va a su lado, en dos tarjetas paralelas (como la del partner) */
.oe-par{display:grid;grid-template-columns:1fr;gap:14px}
@media(min-width:700px){.oe-par{grid-template-columns:1fr 1fr}.oe-par.solo{grid-template-columns:1fr}}
.oe-par>*{min-width:0}

/* La vía del factor multiplicador */
.oe-fm{border-radius:24px;background:#f4f9e6;border:1px solid #dbe9b4;padding:22px 20px 18px;display:flex;flex-direction:column;gap:8px}
.oe-fm.apagado{background:#fffaf0;border-color:#f6dca4}
.oe-fm-cab{display:flex;align-items:center;justify-content:space-between;gap:8px}
.oe-fm-eti{font-size:10.5px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--verde)}
.oe-fm.apagado .oe-fm-eti{color:#5c4100}
.oe-x{padding:3px 9px;border-radius:999px;background:var(--tinta);color:var(--lima);font-size:11px;font-weight:800;white-space:nowrap}
.oe-fm-cifra{margin-top:2px!important;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:clamp(44px,10vw,60px);line-height:1;font-variant-numeric:tabular-nums}
.oe-fm-cifra small{display:block;margin-bottom:4px;font-family:'Inter',system-ui,sans-serif;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--verde)}
.oe-fm-enlugar{font-weight:700;font-size:14px}
.oe-fm .t{font-size:12.5px;color:#3f4a1f}
.oe-fm.apagado .t{color:#5c4100}
.oe-fm-pie{margin-top:auto;padding-top:6px;display:flex;flex-direction:column;gap:6px}
.oe-req{margin:0!important;padding:0 0 0 18px;font-size:12.5px;color:#3f4a1f;display:flex;flex-direction:column;gap:3px}

/* Las cuentas del cliente */
.oe-cuentas ul{list-style:none;margin:8px 0 0!important;padding:0}
.oe-cuentas li{display:flex;justify-content:space-between;align-items:baseline;gap:12px;padding:7px 0;font-size:13.5px}
.oe-cuentas li+li{border-top:1px dashed rgba(20,17,17,.08)}
.oe-cuentas li span{color:var(--gris);min-width:0}
.oe-cuentas li small{font-size:12px;color:var(--gris)}
.oe-cuentas li b{font-variant-numeric:tabular-nums;white-space:nowrap;font-weight:700}
.oe-cuentas li.obra span{color:var(--tinta);font-weight:600}
/* El total, en caja de tinta con la cifra en lima: como «La obra le queda en» del partner */
.oe-total{margin-top:10px;padding:14px 18px;border-radius:16px;background:var(--tinta);color:#fff;display:flex;justify-content:space-between;align-items:center;gap:12px}
.oe-total span{font-weight:700;font-size:13.5px;min-width:0}
.oe-total small{display:block;margin-top:2px;font-weight:500;font-size:12px;color:rgba(255,255,255,.72)}
.oe-total strong{flex:none;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:32px;line-height:1;font-variant-numeric:tabular-nums;color:var(--lima)}

/* ── «Siguiente paso»: UNA acción naranja; aceptar, en tinta ── */
.oe-accion-t{margin-top:6px!important;font-size:15px;font-weight:700;line-height:1.35}
.oe-btn{min-height:54px;width:100%;display:flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:16px;background:var(--naranja);color:#08090c;font:inherit;font-size:15.5px;font-weight:700;cursor:pointer;padding:0 20px;box-shadow:0 10px 22px -10px rgba(255,160,0,.75)}
.oe-btn:hover{background:#ffb02e}
.oe-btn-aceptar{min-height:54px;width:100%;display:flex;align-items:center;justify-content:center;gap:8px;border:0;border-radius:16px;background:var(--tinta);color:#fff;font:inherit;font-size:15.5px;font-weight:700;cursor:pointer;padding:0 20px}
.oe-btn-aceptar:hover{background:#2c2828}
.oe-btn-aceptar:disabled{opacity:.55;cursor:not-allowed}
.oe-btn-aceptar svg{color:var(--lima)}
.oe-btn2{min-height:44px;display:inline-flex;align-items:center;justify-content:center;border-radius:14px;background:#fff;border:1px solid rgba(20,17,17,.14);color:var(--tinta);font:inherit;font-weight:700;font-size:13px;cursor:pointer;padding:0 14px}
.oe-btn2:hover{border-color:var(--tinta)}
.oe-sec{display:flex;flex-wrap:wrap;justify-content:center;gap:0 16px;margin-top:6px}
.oe-sec button{min-height:44px;background:none;border:0;padding:0 4px;font:inherit;font-size:13px;font-weight:600;color:var(--gris);cursor:pointer;text-decoration:underline;text-decoration-color:rgba(20,17,17,.2);text-underline-offset:3px}
.oe-sec button:hover{color:var(--tinta)}

/* ── «Qué ve el cliente en la propuesta» ── */
.oe-h2{font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:24px;line-height:1.15;color:var(--tinta)}
.oe-grupo{padding:14px 0 4px}
.oe-fila{display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:16px;align-items:center;padding:10px 0;border-top:1px solid var(--linea)}
.oe-fila-t{font-size:14px;font-weight:700}
.oe-fila-d{font-size:12.5px;color:var(--gris);line-height:1.4}
.oe-sw{position:relative;width:50px;height:30px;border-radius:999px;border:0;padding:0;cursor:pointer;background:#e3e0da;transition:background .15s}
.oe-sw span{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(20,17,17,.25);transition:left .15s}
.oe-sw.on{background:var(--naranja)}
.oe-sw.on span{left:23px}
.oe-sw:disabled{cursor:not-allowed;opacity:.55}
.oe-sw::after{content:'';position:absolute;inset:-7px -2px}
.oe-portada{margin-top:12px!important;padding:12px 14px;border-radius:16px;background:#f4f2ee;font-size:13px;color:#33363c}
.oe-portada b{color:var(--tinta)}

/* ── La tramitación: cifra principal y vía ── */
.oe-tram{display:flex;flex-direction:column;gap:8px;padding:18px 20px}
.oe-tram-fila{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.oe-tram-sep{padding-top:12px;margin-top:4px;border-top:1px solid var(--linea)}
.oe-tram-t{font-size:13.5px;font-weight:700}
.oe-seg{display:inline-flex;gap:2px;padding:3px;border-radius:13px;background:#f1efea}
.oe-seg span{min-height:34px;display:inline-flex;align-items:center;padding:0 12px;border-radius:11px;font-size:12.5px;font-weight:700;color:var(--gris)}
.oe-seg span.on,.oe-seg button.on{background:#fff;color:var(--tinta);box-shadow:0 1px 2px rgba(20,17,17,.12)}
.oe-seg button{min-height:36px;padding:0 12px;border:0;border-radius:11px;background:transparent;font:inherit;font-size:12.5px;font-weight:700;color:var(--gris);cursor:pointer}
.oe-seg button:hover:not(.on):not(:disabled){color:var(--tinta)}
.oe-seg button:disabled{cursor:not-allowed;opacity:.55}

/* ── El margen, plegado (solo ADMIN) ── */
.oe-margen-card{padding:16px 20px}
.oe-margen-cab{display:flex;align-items:center;gap:12px;flex-wrap:wrap;width:100%;min-height:44px;background:none;border:0;padding:0;color:inherit;cursor:pointer;text-align:left;font:inherit}
.oe-margen-t{font-size:15px;font-weight:800}
.oe-margen-d{font-size:13px;color:var(--gris)}
.oe-margen-cifra{margin-left:auto;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:24px;color:var(--tinta);font-variant-numeric:tabular-nums}
.oe-margen-ab{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:700;color:var(--naranja-txt)}
.oe-margen-cuerpo{margin-top:14px;padding-top:14px;border-top:1px solid var(--linea);display:flex;flex-direction:column;gap:14px}
.oe-margen-campos{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}
.oe-campo{display:flex;flex-direction:column;gap:6px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--gris)}
.oe-inp{position:relative;display:block}
.oe-inp input{width:100%;min-height:44px;border-radius:12px;border:1px solid rgba(20,17,17,.14);background:#fff;color:var(--tinta);font:inherit;font-size:16px;font-weight:600;letter-spacing:0;text-transform:none;padding:0 64px 0 12px}
.oe-inp em{position:absolute;right:12px;top:13px;font-style:normal;font-size:12px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--gris)}
.oe-margen-res{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;font-size:13px;color:var(--gris)}
.oe-margen-res b{color:var(--tinta);font-variant-numeric:tabular-nums}
.oe-naranja{color:var(--naranja-txt)!important}

/* ── Notas y avisos ── */
.oe-nota{font-size:12.5px;color:var(--gris)}
.oe-card>.oe-nota{margin-top:10px!important}
.oe-aviso{font-size:12.5px;color:#5c4100;background:#fff3d6;border:1px solid #f0d08a;border-radius:12px;padding:8px 10px}
.oe-card>.oe-aviso{margin-top:10px!important}

/* ── La barra de ACCESOS, fija arriba (dentro de .oe-acc-sitio, sticky) ──
   Arriba del todo es una fila de botones sobre el papel; al bajar (.pegada) se vuelve
   tarjeta blanca con sombra y a la izquierda aparecen el nº y la dirección. */
.oe-acc{display:flex;align-items:center;gap:12px;min-height:56px;padding:5px 6px 5px 14px;border:1px solid transparent;border-radius:18px;background:transparent;transition:background .2s,box-shadow .2s,border-color .2s}
.oe-acc.pegada{background:#fff;border-color:var(--linea);box-shadow:0 16px 32px -20px rgba(20,17,17,.5)}
.oe-acc-id{flex:1;min-width:0;display:flex;align-items:center;gap:10px;opacity:0;transform:translateY(4px);transition:opacity .2s,transform .2s;pointer-events:none}
.oe-acc.pegada .oe-acc-id{opacity:1;transform:none;pointer-events:auto}
.oe-acc-id .oe-chip{flex:none;padding:4px 9px;font-size:10.5px}
.oe-acc-dir{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:19px;line-height:1.2;color:var(--tinta)}
.oe-acc-btns{flex:none;display:flex;align-items:center;gap:2px;margin-left:auto}
.oe-acc-b{min-height:44px;display:inline-flex;align-items:center;justify-content:center;gap:7px;padding:0 11px;border:1px solid transparent;border-radius:12px;background:transparent;color:var(--tinta);font:inherit;font-size:13px;font-weight:600;line-height:1.1;white-space:nowrap;cursor:pointer;text-decoration:none}
.oe-acc-b:hover:not(:disabled){background:#efece6}
.oe-acc-b:disabled{opacity:.55;cursor:wait}
.oe-acc-b svg{flex:none;color:#3d4047}
.oe-acc-b.guardar{background:#fff3d6;border-color:#f0d08a;color:#5c4100;font-weight:700}
.oe-acc-b.guardar svg{color:#8a5a00}
.oe-acc-b.guardar:hover{background:#ffeab8}
.oe-acc-ce3x{position:relative;display:inline-flex;flex:none}
.oe-acc-ce3x img{display:block;width:18px;height:18px}
.oe-acc-ce3x i{position:absolute;right:-9px;top:-8px;font-size:11px;font-style:normal;line-height:1}
.oe-acc-b.trabajando .oe-acc-ce3x i{animation:oe-acc-pulso 1.2s ease-in-out infinite}
@keyframes oe-acc-pulso{50%{opacity:.3}}
.oe-acc-ia{flex:none;display:inline-flex;align-items:center;justify-content:center;min-width:22px;height:18px;padding:0 4px;border-radius:6px;background:var(--tinta);color:var(--lima);font-size:10px;font-weight:800;letter-spacing:.04em}
/* Menos ancho: el rótulo debajo del icono, en pequeño. */
@container (max-width:900px){
  .oe-acc{gap:8px}
  .oe-acc-b{flex-direction:column;gap:3px;min-width:52px;padding:4px 6px;font-size:10.5px}
  .oe-acc-dir{font-size:17px}
}
/* El móvil: sin el nº ni la dirección, los botones a todo el ancho (y, si no caben, se desliza).
   «Guardar cambios» pasa el PRIMERO: al final quedaba fuera, detrás del deslizamiento, y es
   el botón que más importa cuando sale. */
@container (max-width:560px){
  .oe-acc{padding:4px;min-height:0}
  .oe-acc-id{display:none}
  .oe-acc-btns{flex:1;min-width:0;justify-content:space-between;overflow-x:auto;scrollbar-width:none}
  .oe-acc-btns::-webkit-scrollbar{display:none}
  .oe-acc-b{flex:1 0 auto;min-width:48px;padding:4px 4px}
  .oe-acc-b.guardar{order:-1}
}
@media(max-width:767.98px){.oe-acc-b.solo-pc{display:none}}

/* ── Las cifras A LA VISTA mientras se baja por el formulario ── */
.oe-barra-pc,.oe-barra-movil{transition:opacity .2s,transform .2s}
.oe-barra-pc.oculta,.oe-barra-movil.oculta{opacity:0;transform:translateY(12px);visibility:hidden;pointer-events:none;transition:opacity .2s,transform .2s,visibility 0s .2s}
.oe-pill{display:flex;align-items:center;gap:6px 18px;background:var(--tinta);color:#fff;border-radius:20px;box-shadow:0 18px 40px -16px rgba(20,17,17,.55)}
.oe-pill-dato{display:flex;flex-direction:column;min-width:0;line-height:1.1}
.oe-pill-dato small{font-size:10px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:rgba(255,255,255,.62);white-space:nowrap}
.oe-pill-dato b{font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:24px;font-variant-numeric:tabular-nums;white-space:nowrap}
.oe-pill-dato.bono b{color:var(--lima)}
.oe-pill-dato.margen small{display:inline-flex;align-items:center;gap:4px;color:var(--naranja)}
.oe-pill-dato.margen b{color:var(--naranja)}
.oe-barra-pc{display:none}
@media(min-width:768px) and (max-width:1279.98px){
  .oe-barra-pc{display:block;position:sticky;bottom:12px;z-index:30;margin-top:14px}
  .oe-barra-pc .oe-pill{padding:10px 10px 10px 22px}
  .oe-barra-pc .oe-btn{width:auto;min-height:48px;margin-left:auto;font-size:14.5px}
}
.oe-barra-movil{position:fixed;left:0;right:0;bottom:var(--barra-movil,0px);z-index:100;padding:10px 12px max(12px,env(safe-area-inset-bottom));background:linear-gradient(180deg,rgba(250,249,247,0) 0%,#faf9f7 30%)}
.oe-barra-movil .oe-pill{padding:8px 8px 8px 16px;gap:4px 14px}
.oe-barra-movil .oe-pill-dato b{font-size:20px}
.oe-barra-movil .oe-pill-dato small{font-size:9.5px;letter-spacing:.1em}
.oe-ir{flex:none;margin-left:auto;width:48px;height:48px;border-radius:999px;border:0;background:var(--naranja);color:#08090c;display:inline-flex;align-items:center;justify-content:center;cursor:pointer}
@media(min-width:768px){.oe-barra-movil{display:none}}
@media(max-width:767.98px){.oe-con-barra{padding-bottom:110px!important}}
/* La mascota del asistente sube por encima de la barra en vez de taparla. */
@media(max-width:767.98px){html:has(.oe-barra-movil:not(.oculta)) .asistente-boton{translate:0 -76px}}
@media(min-width:768px) and (max-width:1279.98px){html:has(.oe-barra-pc:not(.oculta)) .asistente-boton{translate:0 -84px}}

.oe-acc-b:focus-visible,.oe-btn:focus-visible,.oe-btn2:focus-visible,.oe-btn-aceptar:focus-visible,.oe-ir:focus-visible,.oe-sw:focus-visible,.oe-link:focus-visible,.oe-margen-cab:focus-visible,.oe-sec button:focus-visible,.oe-seg button:focus-visible{outline:3px solid var(--naranja);outline-offset:2px}

@media(max-width:600px){.oe-card{padding:18px 16px}.oe-h2{font-size:22px}.oe-total strong{font-size:28px}}
@media (prefers-reduced-motion:reduce){.oe *,.oe{transition-duration:.01ms!important;animation-duration:.01ms!important}}
`;
