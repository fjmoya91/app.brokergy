// ─────────────────────────────────────────────────────────────────────────────
// El SISTEMA VISUAL de la vista sencilla de la envolvente.
//
// REGLA (docs/conocimiento/envolvente-ce3x/la-vista-sencilla-para-retocar.md):
// cuatro tamaños de letra (12 · 13 · 15 · 18 px; nada por debajo de 12), frases
// en minúscula con mayúscula inicial (sin MAYÚSCULAS con tracking), iconos SOLO
// de `lucide-react`, controles de 32–36 px, y un color por tipo de pared que es
// EL MISMO en el plano, en las fichas y en la leyenda (los de `PlanoPlanta`).
// Los colores son los tokens de `index.css`: valen en claro y en oscuro.
// ─────────────────────────────────────────────────────────────────────────────

import { COLOR_HUECO, COLOR_TIPO } from '../PlanoPlanta';

export { COLOR_HUECO, COLOR_TIPO };

//: Los cuatro tamaños de letra. No hay otro.
export const LETRA = {
    pie: 'text-[12px]',
    base: 'text-[13px]',
    titulo: 'text-[15px]',
    grande: 'text-[18px]',
};

//: Las medidas fijas del marco (px).
export const MARCO = { barra: 56, carril: 56, panel: 340, asistente: 52 };

//: Un control: 32–36 px, con sus estados (hover, activo, foco). En el MÓVIL
//: (< 768 px) crece a 44 px como mínimo: lo hace la clase `ctl` (`CSS_SENCILLA`),
//: así vale también donde el control lleva su propio alto (`h-8`).
export const CONTROL = 'ctl inline-flex h-9 min-w-9 items-center justify-center gap-1.5 rounded-lg '
    + 'text-[13px] font-semibold transition-colors '
    + 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-brand '
    + 'disabled:cursor-not-allowed disabled:opacity-40';
export const CONTROL_NEUTRO = `${CONTROL} border border-white/10 bg-bkg-surface/95 px-2.5 text-white/75 `
    + 'hover:border-white/30 hover:text-white';
export const CONTROL_ACTIVO = `${CONTROL} border border-brand bg-brand/15 px-2.5 text-brand`;
export const CONTROL_PRINCIPAL = `${CONTROL} bg-brand px-3.5 text-black hover:brightness-110`;

//: Lo que flota sobre el lienzo: superficie opaca, borde y sombra.
export const FLOTANTE = 'rounded-xl border border-white/10 bg-bkg-surface/95 shadow-lg backdrop-blur';

//: El color de cada tipo de pared, con su nombre de persona (leyenda y fichas).
export const LEYENDA_TIPOS = [
    { id: 'FACHADA', texto: 'Da a la calle', color: COLOR_TIPO.FACHADA },
    { id: 'MEDIANERA', texto: 'Da al vecino', color: COLOR_TIPO.MEDIANERA },
    { id: 'PARTICION_VERTICAL', texto: 'Da a un local', color: COLOR_TIPO.PARTICION_VERTICAL },
    { id: 'ventana', texto: 'Ventana', color: COLOR_HUECO.ventana },
    { id: 'puerta', texto: 'Puerta', color: COLOR_HUECO.puerta },
];

//: Lo que se monta DENTRO de la vista sencilla y viene de la vista completa
//: (los paneles de `PanelesFicha.jsx`, las piezas de `PanelPared`): se lleva a
//: los cuatro tamaños y a frases normales sin tocar esos ficheros por dentro.
//: Va acotado a `.env-sencilla`: la vista completa no cambia ni un píxel.
//: Las tres últimas: en los formularios de dos columnas (Equipos, Datos) el
//: «deshacer» de un desplegable largo pisaba el rótulo de la columna de al
//: lado; ahora el desplegable se ajusta a su columna y el «deshacer» baja.
export const CSS_SENCILLA = `
.env-sencilla [class*="text-[9"], .env-sencilla [class*="text-[10"],
.env-sencilla [class*="text-[11"], .env-sencilla .text-xs,
.env-sencilla [class*="text-[12."] { font-size: 12px !important; line-height: 1.4; }
.env-sencilla [class*="text-[13."] { font-size: 13px !important; }
.env-sencilla .text-sm { font-size: 13px !important; }
.env-sencilla .uppercase { text-transform: none !important; }
.env-sencilla [class*="tracking-"] { letter-spacing: normal !important; }
.env-sencilla svg text { letter-spacing: normal; }
.env-sencilla dl dt.w-44 { width: 9rem; }
.env-sencilla dl dd.min-w-0 { flex: 1 1 0%; flex-wrap: wrap; row-gap: 2px; }
.env-sencilla dl dd.min-w-0 > select { min-width: 0; max-width: 100%; }
@media (max-width: 767.98px) {
  .ctl { min-height: 44px !important; min-width: 44px; }
  .env-sencilla input:not([type=checkbox]):not([type=radio]), .env-sencilla select { min-height: 44px; }
}
`;
