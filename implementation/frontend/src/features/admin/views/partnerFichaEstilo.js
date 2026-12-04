// La FICHA DEL PARTNER en crema (regla 164: Fran lo pidió el 04/12/2026, «con el
// nuevo kit de marca… coge como referencia el de los lotes»). Se monta junto al
// CSS `.fx-` de facturacion/estilo.jsx y al `.lt-` de la ficha del lote; aquí va
// solo lo propio, con prefijo `.pt-`.
// Ver docs/conocimiento/clientes/la-ficha-del-partner-en-crema.md.

export const CSS_PT = `
/* ═══ Ficha del partner · prefijo .pt- ═══ */
.pt-cab{display:flex;align-items:flex-start;gap:14px;margin-top:10px}
.pt-cab .lt-logo{width:64px;height:64px;border-radius:18px;position:relative}
.pt-cab .lt-logo img{width:100%;height:100%;object-fit:contain;padding:6px;background:#fff}
.pt-cab .lt-logo b{font:700 24px/1 var(--display);color:var(--tinta);letter-spacing:.02em}
.pt-cab .lt-logo.pt-logo-edit{cursor:pointer;border-color:var(--naranja)}
.pt-logo-tapa{position:absolute;inset:0;display:grid;place-items:center;background:rgba(20,17,17,.55);color:#fff;font:800 10px var(--texto);letter-spacing:.1em;text-transform:uppercase;opacity:0;transition:opacity .15s}
.pt-cab .lt-logo:hover .pt-logo-tapa{opacity:1}
.pt-cab-txt{min-width:0;flex:1}
.pt-cab-txt .lt-tit{margin-top:0;font-size:34px}
@container fx (min-width:700px){.pt-cab-txt .lt-tit{font-size:44px}}
@container fx (max-width:479px){.pt-cab .lt-logo{width:52px;height:52px;border-radius:14px}.pt-cab-txt .lt-tit{font-size:28px}}

/* el acceso a la app: interruptor encendido/apagado */
.pt-acceso{appearance:none;display:inline-flex;align-items:center;gap:10px;min-height:40px;padding:4px 14px 4px 5px;border-radius:999px;border:1.5px solid var(--linea2);background:#fff;cursor:pointer;font:inherit;color:var(--tinta);text-align:left}
.pt-acceso[aria-pressed="true"]{border-color:rgba(177,209,62,.7);background:#f4f8e8}
.pt-acceso:disabled{opacity:.55;cursor:wait}
.pt-acceso-riel{position:relative;flex:none;width:44px;height:26px;border-radius:999px;background:var(--linea2);transition:background .2s}
.pt-acceso[aria-pressed="true"] .pt-acceso-riel{background:var(--lima)}
.pt-acceso-riel i{position:absolute;top:3px;left:3px;width:20px;height:20px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.25);transition:transform .2s}
.pt-acceso[aria-pressed="true"] .pt-acceso-riel i{transform:translateX(18px)}
.pt-acceso b{display:block;font-size:13px;font-weight:700;line-height:1.15}
.pt-acceso small{display:block;font-size:11.5px;color:var(--gris);line-height:1.2}
.pt-guardado{font-size:13px;font-weight:700;color:var(--verde-txt)}

/* lo pendiente, agrupado por bloque del radar */
/* minmax(0,1fr) y min-width:0: sin ellos la fila mide lo que la lista de números
   (nowrap) y en el móvil se sale por la derecha en vez de cortarse con «…». */
.pt-bloques{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.pt-bloques > li{min-width:0}
.pt-bloque{appearance:none;width:100%;min-width:0;display:flex;align-items:center;gap:12px;padding:12px 14px;border-radius:18px;border:1px solid var(--linea);background:#fff;box-shadow:var(--sombra-baja);cursor:pointer;font:inherit;color:inherit;text-align:left}
.pt-bloque:hover{border-color:var(--linea2)}
.pt-bloque-e{flex:none;width:36px;height:36px;border-radius:12px;display:grid;place-items:center;background:var(--crema);font-size:18px}
.pt-bloque-t{flex:1;min-width:0}
.pt-bloque-t b{display:block;font-size:14.5px;font-weight:700;line-height:1.25}
.pt-bloque-t small{display:block;margin-top:2px;font-size:12.5px;color:var(--gris);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.pt-bloque-n{flex:none;font:700 24px/1 var(--display)}
.pt-bloque-v{flex:none}

/* filtros de la pestaña Expedientes: una fila por criterio, con su rótulo */
.pt-filtro{margin-top:12px}
.pt-filtro > span{display:block;font-size:11px;font-weight:800;letter-spacing:.11em;text-transform:uppercase;color:var(--gris)}
.pt-filtro .fx-chips{margin-top:6px}
.pt-barra{display:flex;flex-wrap:wrap;align-items:center;gap:8px 12px;margin-top:14px}
.pt-barra .fx-buscar{flex:1 1 260px}
.pt-cuenta{font-size:13px;color:var(--gris)}
.pt-cuenta b{color:var(--tinta)}

/* cada expediente: lo que le falta, en chips */
.pt-radar{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
.pt-radar .fx-chip{text-transform:none;letter-spacing:0;font-size:12px;height:auto;min-height:24px;white-space:normal}
.pt-papel{font-size:11px;font-weight:800;letter-spacing:.08em;text-transform:uppercase;color:var(--gris)}
.pt-exp-acc{flex-wrap:wrap;justify-content:flex-end}
@container fx (max-width:519px){.pt-exp-acc{flex-direction:row!important;width:100%;justify-content:flex-start}.lt-exp.pt-exp{flex-direction:column;align-items:stretch}}

/* el diálogo de «Pedir lo que falta» */
.pt-dlg p{margin:0 0 10px;font-size:14px;line-height:1.5;color:#2b2d31}
.pt-dlg ul{margin:0 0 12px;padding-left:18px;font-size:13.5px;line-height:1.5;color:#2b2d31}
.pt-dlg .fx-campo{margin-top:6px}
`;
