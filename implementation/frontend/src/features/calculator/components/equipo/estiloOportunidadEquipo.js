// ─────────────────────────────────────────────────────────────────────────────
// Piel «carta de pago» (regla 164) de la OPORTUNIDAD vista por el EQUIPO (Fran,
// 01/12/2026, rediseño validado en Claude Design). Prefijo `.oe-`. Los mismos
// tokens que la del partner (`.po-`, estiloOportunidadPartner.js): crema, tinta,
// Antonio 700 en las cifras, UNA acción naranja, avisos en ámbar.
// ─────────────────────────────────────────────────────────────────────────────
export const CSS_OPORTUNIDAD_EQUIPO = `
@font-face{font-family:'Antonio';font-style:normal;font-weight:700;font-display:swap;src:url('/fonts/Antonio-700-latin.woff2') format('woff2')}
.oe{--crema:#faf9f7;--tinta:#141111;--gris:#55585f;--linea:rgba(20,17,17,.07);--naranja:#ffa000;--naranja-txt:#b33a0a;--lima:#c7f601;
  --filete:linear-gradient(90deg,#fca508 0%,#f5c53f 30%,#eee475 55%,#c7d54c 78%,#b5cf38 100%);
  color-scheme:light;color:var(--tinta);font-family:'Inter',system-ui,sans-serif;font-size:14px;line-height:1.5;margin:0 0 24px;display:flex;flex-direction:column;gap:14px}
.oe *{box-sizing:border-box}
.oe p{margin:0}
.oe-card{position:relative;background:#fff;border-radius:24px;border:1px solid rgba(20,17,17,.06);box-shadow:0 12px 32px -18px rgba(20,17,17,.18);padding:20px 22px;overflow:hidden}
.oe-filete{position:absolute;left:0;right:0;top:0;height:4px;background:var(--filete)}
.oe-eti{font-size:10.5px;font-weight:800;letter-spacing:.14em;text-transform:uppercase;color:var(--gris)}
.oe-eti-ico{display:flex;align-items:center;gap:6px}
.oe-cifras{display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px}
.oe-k{padding:16px 18px 14px}
.oe-cifra{margin-top:4px!important;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:36px;line-height:1.05;font-variant-numeric:tabular-nums;color:var(--tinta)}
.oe-cifra small{font-size:18px}
.oe-cifra-g{font-size:56px;line-height:1}
.oe-margen{color:var(--naranja-txt)}
.oe-sub{font-size:12.5px;color:var(--gris);margin-top:2px!important}
.oe-sub b{color:var(--tinta)}
.oe-link{background:none;border:0;padding:0;font:inherit;font-weight:700;color:var(--naranja-txt);text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.oe-grid{display:grid;grid-template-columns:1fr;gap:14px;align-items:start}
@media(min-width:1100px){.oe-grid{grid-template-columns:minmax(0,1.55fr) minmax(320px,1fr)}}
.oe-col{display:flex;flex-direction:column;gap:14px;min-width:0}
.oe-h2{margin:0;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:24px;line-height:1.15;color:var(--tinta)}
.oe-mark{background:linear-gradient(transparent 58%,var(--lima) 58%,var(--lima) 92%,transparent 92%);padding:0 .08em}
.oe-paso-cab{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:10px;margin-bottom:4px}
.oe-acc{display:flex;gap:8px;flex-wrap:wrap}
.oe-btn{min-height:44px;display:inline-flex;align-items:center;gap:8px;border:0;border-radius:14px;background:var(--naranja);color:#08090c;font:inherit;font-size:14px;font-weight:700;cursor:pointer;padding:0 18px;box-shadow:0 10px 22px -10px rgba(255,160,0,.75)}
.oe-btn:hover{background:#ffb02e}
.oe-btn2{min-height:44px;display:inline-flex;align-items:center;border-radius:14px;background:#fff;border:1px solid rgba(20,17,17,.14);color:var(--tinta);font:inherit;font-weight:700;font-size:13.5px;cursor:pointer;padding:0 16px}
.oe-btn:focus-visible,.oe-btn2:focus-visible,.oe-sw:focus-visible,.oe-link:focus-visible,.oe-margen-cab:focus-visible{outline:3px solid var(--naranja);outline-offset:2px}
.oe-grupo{padding:12px 0 4px}
.oe-fila{display:grid;grid-template-columns:minmax(0,1fr) 52px;gap:16px;align-items:center;padding:10px 0;border-top:1px solid var(--linea)}
.oe-fila-t{font-size:14px;font-weight:700}
.oe-fila-d{font-size:12.5px;color:var(--gris);line-height:1.4}
.oe-sw{position:relative;width:50px;height:30px;border-radius:999px;border:0;padding:0;cursor:pointer;background:#e3e0da;transition:background .15s}
.oe-sw span{position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(20,17,17,.25);transition:left .15s}
.oe-sw.on{background:var(--naranja)}
.oe-sw.on span{left:23px}
.oe-sw:disabled{cursor:not-allowed;opacity:.55}
/* Zona táctil de 44 px en el móvil sin cambiar cómo se ven (interruptor de 30 px, enlaces de 19 px). */
.oe-sw::after{content:'';position:absolute;inset:-7px -2px}
.oe-link{position:relative}
.oe-link::after{content:'';position:absolute;inset:-12px -4px}
.oe-portada{margin-top:12px!important;padding:12px 14px;border-radius:16px;background:#f4f2ee;font-size:13px;color:#33363c}
.oe-portada b{color:var(--tinta)}
.oe-margen-card{padding:16px 22px}
.oe-margen-cab{display:flex;align-items:center;gap:12px;flex-wrap:wrap;width:100%;background:none;border:0;padding:0;color:inherit;cursor:pointer;text-align:left;font:inherit}
.oe-margen-t{font-size:15px;font-weight:800}
.oe-margen-d{font-size:13px;color:var(--gris)}
.oe-margen-cifra{margin-left:auto;font-family:'Antonio','Inter',Impact,sans-serif;font-weight:700;font-size:24px;color:var(--naranja-txt);font-variant-numeric:tabular-nums}
.oe-margen-ab{display:inline-flex;align-items:center;gap:4px;font-size:13px;font-weight:700;color:var(--naranja-txt)}
.oe-margen-cuerpo{margin-top:14px;padding-top:14px;border-top:1px solid var(--linea);display:flex;flex-direction:column;gap:14px}
.oe-margen-campos{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:14px}
.oe-campo{display:flex;flex-direction:column;gap:6px;font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--gris)}
.oe-inp{position:relative;display:block}
.oe-inp input{width:100%;min-height:44px;border-radius:12px;border:1px solid rgba(20,17,17,.14);background:#fff;color:var(--tinta);font:inherit;font-size:15px;font-weight:600;letter-spacing:0;text-transform:none;padding:0 64px 0 12px}
.oe-inp em{position:absolute;right:12px;top:13px;font-style:normal;font-size:12px;font-weight:600;letter-spacing:0;text-transform:none;color:var(--gris)}
.oe-margen-res{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px;font-size:13px;color:var(--gris)}
.oe-margen-res b{color:var(--tinta);font-variant-numeric:tabular-nums}
.oe-naranja{color:var(--naranja-txt)!important}
.oe-nota{font-size:12.5px;color:var(--gris)}
.oe-irpf{margin-top:8px!important;font-size:12.5px;font-weight:600;color:#5c4100;background:#fff3d6;border:1px solid #f0d08a;border-radius:12px;padding:8px 10px}
.oe-vias{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:14px}
.oe-via{border:1px solid var(--linea);border-radius:16px;padding:12px 14px;display:flex;flex-direction:column;gap:2px}
.oe-via b{font-family:'Antonio','Inter',Impact,sans-serif;font-size:26px;line-height:1.1;font-variant-numeric:tabular-nums}
.oe-via small{font-size:11.5px;color:var(--gris);line-height:1.35}
.oe-via.on{background:var(--tinta);border-color:var(--tinta);color:#fff}
.oe-via.on .oe-eti,.oe-via.on small{color:rgba(255,255,255,.72)}
.oe-via.on b{color:var(--lima)}
.oe-via.off b{color:var(--gris)}
.oe-aviso{margin-top:10px!important;font-size:12.5px;color:#5c4100;background:#fff3d6;border:1px solid #f0d08a;border-radius:12px;padding:8px 10px}
.oe-req{margin:10px 0 0;padding:0 0 0 18px;font-size:12.5px;color:#33363c;display:flex;flex-direction:column;gap:4px}
.oe-card>.oe-nota{margin-top:10px!important}
.oe-tram{display:flex;flex-direction:column;gap:8px;padding:16px 18px}
.oe-tram-fila{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.oe-tram-sep{padding-top:12px;margin-top:4px;border-top:1px solid #ece8e1}
.oe-tram .oe-nota,.oe-tram .oe-aviso{margin-top:0!important}
.oe-tram-t{font-size:13px;font-weight:700}
.oe-seg{display:inline-flex;gap:2px;padding:3px;border-radius:13px;background:#f1efea}
.oe-seg span{min-height:34px;display:inline-flex;align-items:center;padding:0 12px;border-radius:11px;font-size:12.5px;font-weight:700;color:var(--gris)}
.oe-seg span.on,.oe-seg button.on{background:#fff;color:var(--tinta);box-shadow:0 1px 2px rgba(20,17,17,.12)}
.oe-seg button{min-height:36px;padding:0 12px;border:0;border-radius:11px;background:transparent;font:inherit;font-size:12.5px;font-weight:700;color:var(--gris);cursor:pointer}
.oe-seg button:hover:not(.on):not(:disabled){color:var(--tinta)}
.oe-seg button:disabled{cursor:not-allowed;opacity:.55}
.oe-seg button:focus-visible{outline:3px solid var(--naranja);outline-offset:1px}
@media(max-width:600px){.oe-card{padding:16px}.oe-cifra-g{font-size:46px}.oe-vias{grid-template-columns:1fr}
  .oe-cifras{grid-template-columns:1fr 1fr;gap:8px}.oe-k{padding:12px 12px 10px}.oe-k .oe-cifra{font-size:26px}.oe-k .oe-cifra small{font-size:13px}.oe-k .oe-eti{font-size:9.5px;letter-spacing:.1em}.oe-k .oe-sub{font-size:11.5px}}
`;
