/**
 * El ASISTENTE de la envolvente — lo que hace el NAVEGADOR (puro, sin React).
 *
 * Tres pasos, y Claude solo está en el del medio:
 *
 *   1. `resumenCompacto` — el plano en pocas líneas, con los nombres que la
 *      persona ve en pantalla (FBE1, V3, Z1, los ids de las medidas). Es lo
 *      ÚNICO que viaja a Claude: el trabajo entero son cientos de miles de
 *      tokens; esto, uno o dos mil.
 *   2. El backend le pasa el resumen y lo dicho a Claude, que devuelve
 *      OPERACIONES (`services/asistenteEnvolvente.js`).
 *   3. `validarOperaciones` — casa cada nombre con su pared, hueco, zona o
 *      medida de VERDAD y escribe en palabras lo que va a cambiar («V3: FBE1 →
 *      FBE3 · marco Metálico sin RPT → PVC»). Lo que no casa NO se aplica: se
 *      dice. Con el «Sí», `transformarMuros` / `zonasAjustadas` /
 *      `medidasCambiadas` lo aplican con las mismas reglas que los botones
 *      (`mudarHueco`, la carpintería de `ponCarpinteria`, `reclasifica`…).
 *
 * Nada de aquí escribe: devuelve el estado nuevo y lo pone la ventana.
 */
import { MARCOS, VIDRIOS, carpinteriaDe, leerPorcMarco, rotuloMarco, rotuloVidrio } from './ventanasVivienda.js';
import { mudarHueco } from './huecosEnParedes.js';
import { direccionDominante, rumboHaciaFuera, centroDePlanta } from './pizarra.js';
import { tipoDe, admiteHuecos, esFuera } from './tiposPared.js';
import { nombreDe, rumboDe, nuevoUid, inicialDe, esNombrePropio } from './senalado.js';
import { RUMBOS } from './geometriaPlano.js';
import { ETIQUETA_USO_ZONA } from './zonasFuera.js';
import { nombresHumanosParedes, nombreHumanoHueco } from './nombresHumanos.js';

//: Lo que le falta a una zona hasta el borde por debajo de esto es el grosor del
//: trazo, no un trozo de planta.
const HOLGURA_RUIDO_M = 0.5;

const f1 = (n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(1) : '?');
const f2 = (n) => (Number.isFinite(Number(n)) ? Number(n).toFixed(2) : '?');
const sinTildes = (s) => String(s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '');
const norm = (s) => sinTildes(s).toUpperCase().replace(/[\s_\-.]+/g, '');

//: Lo que se puede decir de una pared. «A un local» es la partición con espacio
//: no habitable (el garaje).
const TIPOS = { FACHADA: 'FACHADA', EXTERIOR: 'FACHADA', MEDIANERA: 'MEDIANERA', VECINO: 'MEDIANERA',
                PARTICION: 'PARTICION_VERTICAL', PARTICIONVERTICAL: 'PARTICION_VERTICAL',
                LOCAL: 'PARTICION_VERTICAL' };
const ROTULO_TIPO = { FACHADA: 'al exterior', MEDIANERA: 'al vecino', PARTICION_VERTICAL: 'a un local' };

//: Cómo se DICE un marco o un vidrio. El dictado escribe «PC» por PVC.
const ALIAS_MARCO = { PVC: 'PVC', PC: 'PVC', PCE: 'PVC', PEPEC: 'PVC', PECE: 'PVC', MADERA: 'Madera',
                      ALUMINIO: 'Metálico sin RPT', METALICO: 'Metálico sin RPT',
                      METALICOSINRPT: 'Metálico sin RPT', ALUMINIOSINRPT: 'Metálico sin RPT',
                      METALICOCONRPT: 'Metálico con RPT', ALUMINIOCONRPT: 'Metálico con RPT',
                      RPT: 'Metálico con RPT', ROTURA: 'Metálico con RPT' };
const ALIAS_VIDRIO = { SIMPLE: 'Simple', DOBLE: 'Doble', CLIMALIT: 'Doble',
                       DOBLEBAJOEMISIVO: 'Doble bajo emisivo', BAJOEMISIVO: 'Doble bajo emisivo' };

function marcoDe(x) {
    if (!x) return null;
    const n = norm(x);
    return MARCOS.find(m => norm(m.id) === n || norm(m.rotulo) === n)?.id || ALIAS_MARCO[n] || null;
}
function vidrioDe(x) {
    if (!x) return null;
    const n = norm(x);
    return VIDRIOS.find(v => norm(v.id) === n || norm(v.rotulo) === n)?.id || ALIAS_VIDRIO[n] || null;
}

// ─── 1. El RESUMEN ────────────────────────────────────────────────────────────

/** Las plantas del plano con su etiqueta corta (P0, P1…), de abajo arriba. */
export function etiquetasPlantas(plantas) {
    return [...(plantas || [])]
        .sort((a, b) => (a.nivel ?? 0) - (b.nivel ?? 0))
        .map((p, i) => ({ id: p.id, nivel: p.nivel, nombre: p.nombre || `Planta ${p.nivel}`,
                          etiqueta: `P${i}`, muros: p.muros || [] }));
}

/**
 * El sistema de ejes del EDIFICIO en una planta (las casas van a escuadra) y lo
 * que ocupa: la caja de sus paredes en esos ejes. Cada lado de la caja lleva el
 * rumbo al que da (N, S, E, O), que es como lo dice una persona.
 */
function marcoDePlanta(murosPlanta) {
    const d = direccionDominante(murosPlanta);
    const c = Math.cos(d), s = Math.sin(d);
    const aU = (x, y) => x * c + y * s;
    const aV = (x, y) => -x * s + y * c;
    let caja = null;
    for (const m of murosPlanta || []) {
        for (const [x, y] of m.svg || []) caja = crece(caja, aU(x, y), aV(x, y));
    }
    // El lienzo va con la Y hacia ABAJO (sur): el norte es -y.
    const rumbo = (vx, vy) => {
        const az = ((Math.atan2(vx, -vy) * 180) / Math.PI + 360) % 360;
        return ['N', 'E', 'S', 'O'][Math.round(az / 90) % 4];
    };
    const lados = { umax: rumbo(c, s), umin: rumbo(-c, -s), vmax: rumbo(-s, c), vmin: rumbo(s, -c) };
    return { d, c, s, aU, aV, caja, lados,
             deUV: (u, v) => [u * c - v * s, u * s + v * c] };
}

function crece(caja, u, v) {
    if (!caja) return { umin: u, umax: u, vmin: v, vmax: v };
    return { umin: Math.min(caja.umin, u), umax: Math.max(caja.umax, u),
             vmin: Math.min(caja.vmin, v), vmax: Math.max(caja.vmax, v) };
}

/** Del mundo (EPSG:25830) al lienzo de ahora, y al revés. `t` = `lienzoAMundo(georef)`. */
const alLienzo = (t) => ([X, Y]) => [X - t.dx, t.y0 - Y];
const alMundo = (t) => ([x, y]) => [Math.round((x + t.dx) * 100) / 100, Math.round((t.y0 - y) * 100) / 100];

/** Lo que le FALTA a cada lado de una zona para llegar al borde de su planta, por rumbo. */
export function holgurasDeZona(zona, murosPlanta, t) {
    if (!t || !(zona?.poligono || []).length) return null;
    const mp = marcoDePlanta(murosPlanta);
    if (!mp.caja) return null;
    let cz = null;
    for (const p of zona.poligono.map(alLienzo(t))) cz = crece(cz, mp.aU(...p), mp.aV(...p));
    const falta = {
        [mp.lados.umax]: mp.caja.umax - cz.umax, [mp.lados.umin]: cz.umin - mp.caja.umin,
        [mp.lados.vmax]: mp.caja.vmax - cz.vmax, [mp.lados.vmin]: cz.vmin - mp.caja.vmin,
    };
    return { mp, cz, falta };
}

function textoHueco(h, defecto) {
    const c = carpinteriaDe(h, defecto);
    const partes = [c.marco];
    if (!c.opaca) partes.push(c.vidrio);
    if (c.persiana) partes.push('persiana');
    if (h.cambia) partes.push('CAMBIA');
    const medida = `${f2(h.ancho)}×${f2(h.alto)}${h.estado !== 'medido' ? '?' : ''}`;
    return `${h.nombre} ${h.tipo === 'puerta' ? 'puerta' : 'ventana'} ${medida} ${partes.join('/')}`
        + (c.porcPropio ? ` marco${c.porc_marco}%` : '');
}

/**
 * El plano en pocas líneas. `?` detrás de una medida = sin confirmar.
 *
 * `ctx`: { plantas (las de `usePlanoEnvolvente`), muros, zonas (`zonasFuera`),
 * t (`lienzoAMundo(georef)`), catalogo (`ficha.medidas`), elegidas, fase,
 * defecto (`huecosDefecto(ajustes)`) }.
 */
export function resumenCompacto(ctx) {
    const { plantas, muros = {}, zonas = [], t, catalogo = [], elegidas = null,
            fase = 'inicial', defecto } = ctx || {};
    const pls = etiquetasPlantas(plantas);
    const lineas = [];
    //: El nombre de PERSONA de cada pared («Fachada norte 2»), el MISMO que se
    //: lee en la vista sencilla: viaja como alias para que «la fachada norte» se
    //: entienda. Las operaciones siguen viajando con el código (2026-11-30).
    const alias = nombresDe(ctx);
    lineas.push(`PLANTAS: ${pls.map(p => `${p.etiqueta} «${p.nombre}»`).join(' · ') || '—'}`);
    lineas.push('PAREDES (código «nombre de persona» tipo rumbo largo planta: huecos; ? = medida sin confirmar; entrada = la de la puerta de entrada)');
    for (const p of pls) {
        for (const base of p.muros) {
            const m = muros[base.id] || base;
            const huecos = (m.huecos || []).map(h => textoHueco(h, defecto));
            const humano = alias.get(m.id);
            lineas.push(`${nombreDe(m)}${humano && humano !== nombreDe(m) ? ` «${humano}»` : ''}`
                + ` ${tipoDe(m) || '?'} ${rumboDe(m) || '—'} ${f2(m.largo)}m ${p.etiqueta}`
                + `${ctx.entrada && ctx.entrada === m.id ? ' entrada' : ''}`
                + `${esFuera(m) ? ' apartada' : ''}${m.cambia ? ' CAMBIA' : ''}`
                + `: ${huecos.length ? huecos.join('; ') : '—'}`);
        }
    }
    lineas.push('ZONAS (lo que no es vivienda dentro de una planta)');
    if (!zonas.length) lineas.push('— ninguna');
    zonas.forEach((z, i) => {
        const pl = pls.find(p => p.id === z.planta) || pls.find(p => p.nivel === z.nivel);
        const hz = holgurasDeZona(z, pl?.muros || [], t);
        // Menos de medio metro es el trazo, no un hueco: se dice 0 (si no,
        // «hasta el final» se pregunta por un lado al que le faltan 0,3 m).
        const falta = hz ? Object.entries(hz.falta).map(([k, v]) => `${k} ${f1(v < HOLGURA_RUIDO_M ? 0 : v)} m`).join(' · ') : '?';
        const caja = hz ? `${f1(hz.cz.umax - hz.cz.umin)}×${f1(hz.cz.vmax - hz.cz.vmin)}` : '?';
        lineas.push(`Z${i + 1} ${z.uso} ${pl?.etiqueta || `nivel ${z.nivel}`} ${f1(z.area_m2)}m² caja ${caja} m`
            + ` · le falta hasta el borde de la planta: ${falta}`);
    });
    lineas.push(`MEDIDAS DE MEJORA (fase ${fase}; [x] puesta, [ ] no)`);
    const marcadas = elegidas || catalogo.filter(m => m.porDefecto).map(m => m.id);
    for (const m of catalogo) {
        lineas.push(`${m.disponible === false ? '(no disponible)' : marcadas.includes(m.id) ? '[x]' : '[ ]'}`
            + ` ${m.id} «${m.titulo}»${m.disponible === false && m.motivo ? `: ${m.motivo}` : ''}`);
    }
    if (!catalogo.length) lineas.push('— sin catálogo todavía');
    lineas.push(`VALORES: marco = ${MARCOS.map(m => m.id).join(' | ')} · vidrio = ${VIDRIOS.map(v => v.id).join(' | ')}`
        + ` · rumbo = ${RUMBOS.join(' ')} · tipo de pared = FACHADA | MEDIANERA | PARTICION`);
    // La que tiene abierta: «esta pared», «aquí».
    if (ctx.sel && muros[ctx.sel]) lineas.push(`PARED SELECCIONADA: ${nombreDe(muros[ctx.sel])}`);
    return lineas.join('\n');
}

/**
 * Frases de EJEMPLO para el panel, hechas con los nombres de ESTE plano: quien
 * no sabe qué se le puede decir pulsa una, la retoca y le da a «Ver». Si hay una
 * pared abierta, hablan de ella.
 */
export function ejemplosPara(ctx) {
    if (ctx?.persona) return ejemplosDePersona(ctx);
    const { muros = {}, zonas = [], sel, catalogo = [], elegidas = null } = ctx || {};
    const m = sel ? muros[sel] : null;
    const out = [];
    if (m) {
        const n = nombreDe(m);
        if ((m.huecos || []).some(h => h.tipo === 'ventana')) out.push(`Las ventanas de ${n} son de PVC con persiana`);
        else if (admiteHuecos(m) && Number(m.largo) >= 2) out.push(`En ${n} falta una ventana de 1,20 × 1,10`);
        out.push(tipoDe(m) === 'FACHADA' ? `${n} da al vecino: es medianera` : `${n} da a la cochera, sin calefacción`);
    } else {
        const con = Object.values(muros).find(x => (x.huecos || []).some(h => h.tipo === 'ventana'));
        const v = con?.huecos.find(h => h.tipo === 'ventana');
        const otra = Object.values(muros).find(x => x !== con && admiteHuecos(x));
        if (v && otra) out.push(`La ${v.nombre} no va en ${nombreDe(con)} sino en ${nombreDe(otra)}, y es de PVC`);
    }
    const z = zonas[0];
    out.push(z ? `El ${String(ETIQUETA_USO_ZONA[z.uso] || z.uso).toLowerCase()} llega hasta el fondo de la casa`
               : 'Hay un garaje en la planta baja, pegado al sur, de 5 m de fondo');
    const puestas = elegidas || catalogo.filter(x => x.porDefecto).map(x => x.id);
    const falta = catalogo.find(x => x.disponible !== false && !puestas.includes(x.id));
    if (falta) out.push(`Pon también la medida de ${String(falta.titulo).toLowerCase()}`);
    return out.slice(0, 4);
}

// ─── NOMBRES DE PERSONA (2026-11-30, vista sencilla) ─────────────────────────
//
// En la vista sencilla las paredes se leen «Fachada norte», «Medianera este 2»
// (`nombresHumanos.js`) y así se dicen. El resumen los lleva como ALIAS junto al
// código, `buscaPared` los casa —también «esta pared» (= la elegida), «la de la
// entrada / la fachada de la calle» (= la de la puerta de entrada) y «la pared
// del garaje» (= la que da a un local)— y los pasos se enseñan con ellos. Las
// OPERACIONES siguen viajando con el CÓDIGO: es el que va al `.cex`.

/** id → nombre de persona: el que trae `ctx.nombres` (el de la pantalla) o el mismo cálculo. */
export function nombresDe(ctx) {
    if (ctx?.nombres instanceof Map) return ctx.nombres;
    return nombresHumanosParedes(Object.values(ctx?.muros || {}));
}

/** El nombre de persona en mitad de una frase: «la fachada norte» (el puesto a mano, tal cual). */
function enFrase(m, alias) {
    const n = alias.get(m.id) || nombreDe(m);
    return esNombrePropio(m) ? n : n.charAt(0).toLowerCase() + n.slice(1);
}
const mayuscula = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/** Los ejemplos de la vista sencilla: con nombres de persona y la frase de RECUENTO. */
function ejemplosDePersona(ctx) {
    const { muros = {}, zonas = [], sel, catalogo = [], elegidas = null, entrada = null } = ctx || {};
    const alias = nombresDe(ctx);
    const m = sel ? muros[sel] : null;
    const out = [];
    const ventanasDe = (x) => (x.huecos || []).filter(h => h.tipo === 'ventana').length;
    const nVentanas = (n) => (n === 1 ? 'una ventana' : `${n} ventanas`);
    if (m) {
        const n = enFrase(m, alias);
        if (ventanasDe(m)) out.push(`Las ventanas de la ${n} son de PVC con persiana`);
        if (admiteHuecos(m) && Number(m.largo) >= 2) out.push(`Esta pared tiene ${nVentanas(ventanasDe(m) + 1)}`);
        out.push(tipoDe(m) === 'FACHADA' ? `La ${n} da al vecino: es medianera` : `La ${n} da a la cochera, sin calefacción`);
    } else {
        const lista = Object.values(muros);
        const con = lista.find(x => ventanasDe(x));
        const v = con?.huecos.find(h => h.tipo === 'ventana');
        const otra = lista.find(x => x !== con && admiteHuecos(x));
        if (v && otra) {
            out.push(`La ${nombreHumanoHueco(v).toLowerCase()} no va en la ${enFrase(con, alias)} sino en la ${enFrase(otra, alias)}`);
        }
        const ent = entrada && muros[entrada];
        const cuenta = ent && admiteHuecos(ent) && Number(ent.largo) >= 2 ? ent
            : lista.find(x => admiteHuecos(x) && Number(x.largo) >= 3);
        if (cuenta) {
            out.push(`${cuenta === ent ? 'La fachada de la entrada' : `La ${enFrase(cuenta, alias)}`} tiene ${nVentanas(ventanasDe(cuenta) + 1)}`);
        }
    }
    const z = zonas[0];
    out.push(z ? `El ${String(ETIQUETA_USO_ZONA[z.uso] || z.uso).toLowerCase()} llega hasta el fondo de la casa`
               : 'Hay un garaje en la planta baja, pegado al sur, de 5 m de fondo');
    const puestas = elegidas || catalogo.filter(x => x.porDefecto).map(x => x.id);
    const falta = catalogo.find(x => x.disponible !== false && !puestas.includes(x.id));
    if (falta) out.push(`Pon también la medida de ${String(falta.titulo).toLowerCase()}`);
    return out.slice(0, 4);
}

//: Lo que se dice delante del nombre y no cuenta: «en la fachada norte».
const ARTICULOS = /^(?:(?:en|de|a|para|sobre|con)\s+)?(?:(?:la|el|las|los|lo)\s+)?/;

/**
 * Las paredes que encajan con lo DICHO a la manera de una persona, o `null` si
 * no suena a eso (entonces manda el código). Devuelve { ids, como }.
 */
export function paredesDichas(dicho, ctx) {
    const muros = ctx?.muros || {};
    const t = llano(dicho).replace(/[«»"'.,;:¿?!¡]/g, ' ').replace(/\s+/g, ' ').trim().replace(ARTICULOS, '');
    if (!t) return null;
    const todos = Object.values(muros);
    // «Esta pared», «aquí», «la seleccionada»: la que tiene abierta.
    if (/^(esta|este|aqui|esta pared|esta fachada|esta medianera|este muro|pared seleccionada|seleccionada|la seleccionada)$/.test(t)) {
        return { ids: ctx?.sel && muros[ctx.sel] ? [ctx.sel] : [], como: 'la pared elegida' };
    }
    // «La de la entrada», «la fachada de la calle», «la fachada principal».
    if (/entrada|fachada principal|(fachada|pared|muro) (de|a|que da a) (la )?calle/.test(t)) {
        return { ids: ctx?.entrada && muros[ctx.entrada] ? [ctx.entrada] : [], como: 'la pared de la entrada' };
    }
    // Por su nombre de persona, el de la pantalla.
    const alias = nombresDe(ctx);
    const porNombre = (n) => todos.filter(m => llano(alias.get(m.id) || '') === n);
    let ids = porNombre(t).map(m => m.id);
    // «Fachada norte 1» es la que se lee «Fachada norte».
    if (!ids.length && / 1$/.test(t)) ids = porNombre(t.replace(/ 1$/, '')).map(m => m.id);
    if (ids.length) {
        // La misma en dos plantas: la de la planta que se está mirando.
        if (ids.length > 1 && ctx?.planta) {
            const aqui = ids.filter(id => muros[id]?.planta === ctx.planta);
            if (aqui.length === 1) return { ids: aqui, como: 'la de la planta que se ve' };
        }
        return { ids, como: 'por su nombre' };
    }
    // «La pared del garaje», «la que da a la cochera»: las que dan a un local.
    if (/garaje|cochera|trastero|local/.test(t) && /pared|muro|tabique|medianera|fachada|la que da|^(del?|al?) /.test(`${t} `)) {
        const locales = todos.filter(m => tipoDe(m) === 'PARTICION_VERTICAL' || m.como_particion);
        const aqui = ctx?.planta ? locales.filter(m => m.planta === ctx.planta) : [];
        return { ids: (aqui.length === 1 ? aqui : locales).map(m => m.id), como: 'la pared del garaje o local' };
    }
    return null;
}

/** Cómo se enseña una pared en una opción: «Fachada norte (FBN1)». */
function rotuloOpcion(m, alias) {
    const h = alias.get(m.id);
    return h && h !== nombreDe(m) ? `${h} (${nombreDe(m)})` : nombreDe(m);
}

/**
 * Las OPCIONES de una pregunta, para contestarla con un botón: las paredes y
 * los huecos del plano que nombra, o los lados («¿el este o el norte?»). Menos
 * de dos opciones = se contesta escribiendo.
 */
export function opcionesDePregunta(pregunta, ctx) {
    const muros = ctx?.muros || {};
    const alias = nombresDe(ctx);
    const P = String(pregunta || '');
    const sale = (code) => new RegExp(`(^|[^A-Za-z0-9])${code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9]|$)`, 'i').test(P);
    const out = [];
    const vistos = new Set();
    const todos = Object.values(muros);
    // Paredes: por su código o por su nombre de persona, en el orden en que salen.
    const conSitio = todos.map((m) => {
        const code = nombreDe(m);
        let i = sale(code) ? P.toUpperCase().indexOf(code.toUpperCase()) : -1;
        const h = alias.get(m.id);
        if (i < 0 && h && llano(P).includes(llano(h)) && !todos.some(o => o !== m && llano(alias.get(o.id) || '').startsWith(`${llano(h)} `) && llano(P).includes(llano(alias.get(o.id))))) {
            i = llano(P).indexOf(llano(h));
        }
        return { m, i };
    }).filter(x => x.i >= 0).sort((a, b) => a.i - b.i);
    for (const { m } of conSitio) {
        if (vistos.has(m.id)) continue;
        vistos.add(m.id);
        out.push({ valor: nombreDe(m), texto: rotuloOpcion(m, alias) });
    }
    // Huecos.
    if (out.length < 2) {
        for (const m of todos) {
            for (const h of m.huecos || []) {
                if (h.nombre && sale(h.nombre) && !vistos.has(h.nombre)) {
                    vistos.add(h.nombre);
                    out.push({ valor: h.nombre, texto: `${nombreHumanoHueco(h)} (${h.nombre})`, i: P.indexOf(h.nombre) });
                }
            }
        }
        out.sort((a, b) => (a.i ?? 0) - (b.i ?? 0));
    }
    // Lados de la planta.
    if (out.length < 2) {
        out.length = 0;
        const L = llano(P);
        for (const [palabra, r] of [['norte', 'norte'], ['sur', 'sur'], ['este', 'este'], ['oeste', 'oeste']]) {
            const i = L.search(new RegExp(`\\b(el|al|del|por el) ${palabra}\\b`));
            if (i >= 0) out.push({ valor: `Por el ${r}`, texto: `Por el ${r}`, i });
        }
        out.sort((a, b) => a.i - b.i);
    }
    return out.length >= 2 ? out.slice(0, 4).map(({ valor, texto }) => ({ valor, texto })) : [];
}

/**
 * Lo que la persona ha DICHO con nombre de persona y encaja con dos o más
 * paredes («la fachada norte» con una en cada planta, «la pared del garaje» con
 * dos): como `paredesAmbiguas`, pero con sus OPCIONES para contestar con un clic.
 */
export function dudasDeParedes(texto, ctx) {
    const alias = nombresDe(ctx);
    const L = llano(texto);
    const dudas = [];
    const vistos = new Set();
    const frases = L.match(/\b(fachada|medianera|pared a local)( (norte|sur|este|oeste|noreste|noroeste|sureste|suroeste))?( \d+)?\b|\b(pared|muro|tabique) (del?|al?|que da a la|que da al) (garaje|cochera|trastero|local)\b/g) || [];
    for (const f of frases) {
        if (vistos.has(f)) continue;
        vistos.add(f);
        const r = paredesDichas(f, ctx);
        if (!r || r.ids.length < 2) continue;
        const ms = r.ids.map(id => ctx.muros[id]);
        dudas.push({ dicho: f, opciones: ms.map(m => ({ valor: nombreDe(m), texto: rotuloOpcion(m, alias) })) });
    }
    return dudas;
}

/**
 * El texto de un paso con NOMBRES DE PERSONA («Ventana 3: Fachada este →
 * Fachada norte»): se cambia cada código de pared por su nombre y cada hueco
 * por «Ventana 3». `antes` y `despues` son los muros de antes y de después de
 * aplicar: un cambio de tipo cambia el código (MBE1 → FBE1).
 */
export function textoDePersona(texto, antes, despues, ctx = {}, paso = null) {
    const dic = new Map();
    // Primero las paredes del PROPIO paso: dos paredes pueden acabar con el
    // mismo código (una medianera que pasa a fachada) y el paso dice cuál es.
    const aliasAntes = nombresDe({ ...ctx, muros: antes });
    const aliasDespues = nombresDe({ ...ctx, nombres: null, muros: despues });
    const pon = (mapa, al, id) => {
        const m = mapa?.[id];
        const code = m && nombreDe(m);
        if (code && !dic.has(code) && al.get(id) && al.get(id) !== code) dic.set(code, al.get(id));
    };
    if (paso) {
        pon(antes, aliasAntes, paso.origen || (paso.op === 'cambiar_pared' ? paso.pared : null));
        pon(despues, aliasDespues, paso.destino || paso.pared);
    }
    for (const mapa of [antes, despues]) {
        const alias = nombresDe({ ...ctx, nombres: mapa === antes ? ctx.nombres : null, muros: mapa });
        for (const m of Object.values(mapa || {})) {
            const code = nombreDe(m);
            if (code && !dic.has(code) && alias.get(m.id) && alias.get(m.id) !== code) dic.set(code, alias.get(m.id));
        }
    }
    let t = String(texto || '');
    // «Nueva ventana V2 en FBE1» → «Ventana 2 nueva en …».
    t = t.replace(/^Nueva (ventana|puerta) ([VPL]\d+)/, (_, tipo, n) => `${nombreHumanoHueco(n)} nueva`);
    const codigos = [...dic.keys()].sort((a, b) => b.length - a.length);
    if (codigos.length) {
        const esc = codigos.map(c => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const re = new RegExp(`(^|[^A-Za-z0-9«])(${esc.join('|')})(?![A-Za-z0-9»])`, 'g');
        t = t.replace(re, (_, pre, c) => `${pre}${dic.get(c)}`);
    }
    t = t.replace(/(^|[^A-Za-z0-9«])([VPL]\d+)(?![A-Za-z0-9»])/g, (_, pre, n) => `${pre}${nombreHumanoHueco(n)}`);
    return mayuscula(t);
}

/** La pared a la que lleva un paso de la conversación (para «ir a ella»). */
export function paredDePaso(p) {
    if (!p) return null;
    return p.destino || p.pared || null;
}

/**
 * Lo que un aplicado ha TOCADO, para resaltarlo en el plano: las paredes (por
 * id) y los huecos (por `uid`). Las zonas y las medidas no son de una pared.
 */
export function tocadoPorPasos(pasos) {
    const paredes = new Set();
    const huecos = new Set();
    for (const p of pasos || []) {
        if (p.op === 'mover_hueco') { paredes.add(p.origen); paredes.add(p.destino); huecos.add(p.uid); }
        else if (p.op === 'cambiar_hueco' || p.op === 'quitar_hueco') { paredes.add(p.pared); if (p.op === 'cambiar_hueco') huecos.add(p.uid); }
        else if (p.op === 'anadir_hueco') { paredes.add(p.pared); if (p.hueco?.uid) huecos.add(p.hueco.uid); }
        else if (p.op === 'cambiar_pared') paredes.add(p.pared);
    }
    paredes.delete(undefined); huecos.delete(undefined);
    return { paredes: [...paredes], huecos: [...huecos] };
}

// ─── 2. VALIDAR: de nombres a cosas, y en palabras ────────────────────────────

/**
 * Busca una pared por como la dicen. Exacto, o la única que encaja «FB3» ≈ FBE3;
 * y, si no es un código, por su nombre de PERSONA («la fachada norte», «esta
 * pared», «la de la entrada»), con `ctx` (`paredesDichas`).
 */
function buscaPared(muros, dicho, ctx = null) {
    const r = buscaParedPorCodigo(muros, dicho);
    if (!r.error || !ctx || /puede ser/.test(r.error) || r.error === 'falta la pared') return r;
    const d = paredesDichas(dicho, { ...ctx, muros });
    if (!d) return r;
    if (d.ids.length === 1) return { m: muros[d.ids[0]], aprox: true };
    if (!d.ids.length) return { error: `no sé cuál es ${d.como} («${dicho}»)` };
    return { error: `«${dicho}» puede ser ${d.ids.map(id => nombreDe(muros[id])).join(' o ')}`,
             opciones: d.ids };
}

function buscaParedPorCodigo(muros, dicho) {
    const n = norm(dicho);
    if (!n) return { error: 'falta la pared' };
    const todos = Object.values(muros || {});
    const exacta = todos.filter(m => norm(nombreDe(m)) === n || norm(m.id) === n);
    if (exacta.length === 1) return { m: exacta[0] };
    // «FB3» → empieza por FB y acaba en 3 (FBE3, FBS3…).
    const r = /^([A-Z]+?)(\d+)$/.exec(n);
    if (r) {
        const parecidas = todos.filter((m) => {
            const k = norm(nombreDe(m));
            return k.startsWith(r[1]) && k.endsWith(r[2]) && /^[A-Z]+\d+$/.test(k)
                && k.replace(/\d+$/, '').length <= r[1].length + 1;
        });
        if (parecidas.length === 1) return { m: parecidas[0], aprox: true };
        if (parecidas.length > 1) {
            return { error: `«${dicho}» puede ser ${parecidas.map(nombreDe).join(' o ')}` };
        }
    }
    // «E3» o «N1» (rumbo y número, sin las dos letras de delante) = FBE3, FBN1:
    // así lo dice quien lee el plano en voz alta.
    if (/^[NSEO]{1,2}\d+$/.test(n)) {
        const cola = todos.filter(m => norm(nombreDe(m)).length === n.length + 2 && norm(nombreDe(m)).endsWith(n));
        if (cola.length === 1) return { m: cola[0], aprox: true };
        if (cola.length > 1) return { error: `«${dicho}» puede ser ${cola.map(nombreDe).join(' o ')}` };
    }
    return { error: `no hay ninguna pared «${dicho}»` };
}

/**
 * ¿Ha PEDIDO volver a escribir el `.cex`? («…y genera el CEE», «regenéralo»,
 * «vuelve a generar el certificado»). Solo así el asistente lo genera sin el
 * botón: escribir en Drive no se hace por suponer.
 */
export function pideGenerar(texto) {
    const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return /\b(re)?gener(a|ar|alo|amelo|elo|e)\b|\bvuelve a generar|\bhaz (el|un) (cee|cex|certificado)/.test(t);
}

/**
 * ¿Ha pedido dejarlo LISTO PARA FIRMAR? («déjalo listo para firmar», «dale el
 * visto bueno»). Es el visto bueno de BROKERGY (`vistoBueno.dar`): generar si
 * hace falta, calificar en el PC y entregarlo al certificador. Solo el equipo y
 * en una obra de la app; quien lo monta decide si se ofrece (`puedeListo`).
 */
export function pideListo(texto) {
    const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    return /\blisto para (firmar|la firma)\b|\bvisto bueno\b|\bdeja(lo|la|melo|mela)? listo\b|\bpara que (lo )?firme\b/.test(t);
}

//: Las órdenes y el relleno que las acompaña: lo que queda al quitarlos es lo
//: que hay que CORREGIR. «Genéralo y déjalo listo para firmar» no deja nada;
//: «PVBS1 da al sur y genéralo» deja «pvbs1 al sur».
const ORDENES = /\b(re)?gener(a|ar|alo|amelo|elo|e)\b|\bvuelve a generar(lo)?\b|\bhaz (el|un) (cee|cex|certificado)\b|\b(deja(lo|la|melo|mela)? )?listo( para (firmar|la firma))?\b|\bvisto bueno\b|\bpara que (lo )?firme\b/g;
const RELLENO = new Set(('y e el la lo los le de del un una ya ahora otra vez nuevo cee cex certificado '
    + 'fichero archivo por favor porfa vale ok venga todo dale da dame si con su mismo pues entonces asi '
    + 'esto eso este esta tal como').split(' '));

/**
 * ¿Es SOLO una orden (generar, dejarlo listo), sin nada que corregir? Entonces
 * no hace falta preguntarle a Claude: no hay operaciones que sacar, y antes se
 * quedaba en nada —sin pasos no se generaba— (2026-10-30).
 */
export function soloOrden(texto) {
    if (!pideGenerar(texto) && !pideListo(texto)) return false;
    const t = String(texto || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
        .replace(ORDENES, ' ').replace(/[^a-z0-9ñ]+/g, ' ').trim();
    return t.split(' ').filter(w => w && !RELLENO.has(w)).length === 0;
}

/**
 * Las paredes que la persona ha DICHO de forma que encajan con dos o más
 * («FB1» con FBE1 y FBO1). El modelo a veces elige una sin preguntar: aquí se
 * dice cuál ha elegido, para que se vea antes del «Sí». Lista de textos.
 */
export function paredesAmbiguas(texto, muros) {
    const avisos = [];
    const vistos = new Set();
    for (const t of String(texto || '').toUpperCase().match(/\b[A-Z]{1,4}\s?\d{1,2}\b/g) || []) {
        const dicho = t.replace(/\s/g, '');
        if (vistos.has(dicho) || /^[VPZ]\d/.test(dicho)) continue;   // huecos y zonas, no
        vistos.add(dicho);
        const r = buscaPared(muros, dicho);
        if (r.error && /puede ser/.test(r.error)) avisos.push(`Has dicho «${dicho}»: ${r.error.replace(/^«[^»]+» /, '')}. Mira que sea la que querías.`);
    }
    return avisos;
}

function buscaHueco(muros, dicho) {
    const n = norm(dicho);
    const hallados = [];
    for (const m of Object.values(muros || {})) {
        (m.huecos || []).forEach((h, i) => { if (norm(h.nombre) === n) hallados.push({ m, i, h }); });
    }
    if (hallados.length === 1) return hallados[0];
    if (hallados.length > 1) return { error: `hay ${hallados.length} huecos «${dicho}»` };
    return { error: `no hay ningún hueco «${dicho}»` };
}

/**
 * Un hueco que va a una medianera o una partición la PASA a muro exterior
 * (2026-10-28, FBE3 «al vecino» que daba al patio): quien dice que ahí hay una
 * ventana está diciendo que esa pared da afuera. Devuelve el paso
 * `cambiar_pared` (con el rumbo hacia fuera de su planta si no lo tenía) y el
 * mapa ya cambiado, o `{ error }` si la pared está apartada.
 */
function pasaAExterior(mapa, m, plantas) {
    if (esFuera(m)) return { error: `${nombreDe(m)} está apartada de la envolvente: no admite ventanas.` };
    const cambios = { tipo: 'FACHADA' };
    if (!rumboDe({ ...m, tipo_manual: 'FACHADA' })) {
        const r = rumboHaciaFueraDe(mapa, m, plantas);
        if (r) cambios.rumbo = r;
    }
    const paso = { op: 'cambiar_pared', pared: m.id, cambios,
                   texto: `${nombreDe(m)}: ${ROTULO_TIPO[tipoDe(m)] || tipoDe(m)} → al exterior (lleva ventanas o puertas)`
                       + (cambios.rumbo ? ` · da al ${cambios.rumbo}` : '') };
    const nuevo = transformarMuros(mapa, [paso]);
    return { paso, mapa: nuevo, m: nuevo[m.id] };
}

/** Hacia dónde da una pared que pasa a exterior: el lado de fuera de su planta. */
function rumboHaciaFueraDe(mapa, m, plantas) {
    const pl = (plantas || []).find(p => (p.muros || []).some(b => b.id === m.id));
    const svg = (pl?.muros || []).find(b => b.id === m.id)?.svg || m.svg;
    if (!svg) return null;
    return rumboHaciaFuera(svg, centroDePlanta((pl?.muros || []).map(b => ({ ...(mapa[b.id] || b), svg: b.svg }))));
}

const numero = (x, min, max) => (Number.isFinite(Number(x)) && Number(x) > min && Number(x) <= max ? Number(x) : null);

/**
 * Casa las operaciones con el plano. Devuelve
 *   { pasos: [{ op, texto, ... resuelto }], errores: [texto] }
 * Solo lo que casa entra en `pasos`; el resto va a `errores` y no se aplica.
 */
export function validarOperaciones(operaciones, ctx) {
    const { muros = {}, zonas = [], catalogo = [], elegidas = null, defecto, plantas } = ctx || {};
    const pasos = [];
    const errores = [];
    //: Lo que se aplica pero conviene mirar antes del «Sí».
    const avisos = [];
    // Se valida sobre una COPIA que va avanzando: «mueve la V3 a la FBE3 y ponle
    // PVC» son dos pasos sobre el mismo hueco, y el segundo lo busca donde lo
    // ha dejado el primero.
    let mapa = muros;
    const pls = etiquetasPlantas(plantas);
    const marcadas = new Set(elegidas || catalogo.filter(m => m.porDefecto).map(m => m.id));
    //: Una pared dicha que encaja con dos o más: la pregunta, con sus opciones.
    const dudas = [];
    const alias = nombresDe(ctx);
    const duda = (r, dicho) => {
        if (r?.opciones?.length > 1) {
            dudas.push({ dicho, opciones: r.opciones.map(id => ({ valor: nombreDe(mapa[id]), texto: rotuloOpcion(mapa[id], alias) })) });
        }
    };

    for (const op of operaciones || []) {
        switch (op.op) {
        case 'mover_hueco': {
            const h = buscaHueco(mapa, op.hueco);
            const d = buscaPared(mapa, op.pared, ctx);
            duda(d, op.pared);
            if (h.error || d.error) { errores.push(`Mover ${op.hueco || '?'}: ${h.error || d.error}.`); break; }
            if (h.m.id === d.m.id) { errores.push(`${h.h.nombre} ya está en ${nombreDe(d.m)}.`); break; }
            if (!admiteHuecos(d.m)) {
                const x = pasaAExterior(mapa, d.m, plantas);
                if (x.error) { errores.push(x.error); break; }
                pasos.push(x.paso); mapa = x.mapa; d.m = x.m;
            }
            pasos.push({ op: 'mover_hueco', origen: h.m.id, uid: h.h.uid, destino: d.m.id,
                         texto: `${h.h.nombre}: ${nombreDe(h.m)} → ${nombreDe(d.m)}${d.aprox ? ` (has dicho «${op.pared}»)` : ''}` });
            mapa = mudarHueco(mapa, h.m.id, h.i, d.m.id);
            noCabe(mapa, d.m.id, avisos);
            break;
        }
        case 'cambiar_hueco': {
            const h = buscaHueco(mapa, op.hueco);
            if (h.error) { errores.push(`Cambiar ${op.hueco || '?'}: ${h.error}.`); break; }
            const antes = carpinteriaDe(h.h, defecto);
            const cambios = {};
            const partes = [];
            if (op.marco) {
                const mc = marcoDe(op.marco);
                if (!mc) errores.push(`${h.h.nombre}: no conozco el marco «${op.marco}».`);
                else if (mc !== antes.marco) { cambios.marco = mc; partes.push(`marco ${rotuloMarco(antes.marco)} → ${rotuloMarco(mc)}`); }
            }
            if (op.vidrio) {
                const vd = vidrioDe(op.vidrio);
                if (!vd) errores.push(`${h.h.nombre}: no conozco el vidrio «${op.vidrio}».`);
                else if (vd !== antes.vidrio) { cambios.vidrio = vd; partes.push(`vidrio ${rotuloVidrio(antes.vidrio)} → ${rotuloVidrio(vd)}`); }
            }
            if (typeof op.persiana === 'boolean' && op.persiana !== antes.persiana) {
                cambios.persiana = op.persiana; partes.push(op.persiana ? 'con persiana' : 'sin persiana');
            }
            if (typeof op.cambia === 'boolean' && op.cambia !== !!h.h.cambia) {
                cambios.cambia = op.cambia; partes.push(op.cambia ? 'se sustituye (CAMBIA)' : 'no se sustituye');
            }
            const ancho = op.ancho !== undefined ? numero(op.ancho, 0, 20) : undefined;
            const alto = op.alto !== undefined ? numero(op.alto, 0, 10) : undefined;
            if (ancho === null || alto === null) errores.push(`${h.h.nombre}: la medida no es válida.`);
            if (ancho && ancho !== Number(h.h.ancho)) { cambios.ancho = ancho; partes.push(`ancho ${f2(h.h.ancho)} → ${f2(ancho)} m`); }
            if (alto && alto !== Number(h.h.alto)) { cambios.alto = alto; partes.push(`alto ${f2(h.h.alto)} → ${f2(alto)} m`); }
            if (op.porc_marco !== undefined) {
                const pm = leerPorcMarco(op.porc_marco);
                if (pm === null) errores.push(`${h.h.nombre}: el % de marco no es válido.`);
                else if (pm !== antes.porc_marco) { cambios.porc_marco = pm; partes.push(`marco ${antes.porc_marco} % → ${pm} %`); }
            }
            if (op.tipo && ['ventana', 'puerta'].includes(String(op.tipo).toLowerCase())
                && String(op.tipo).toLowerCase() !== h.h.tipo) {
                cambios.tipo = String(op.tipo).toLowerCase(); partes.push(`${h.h.tipo} → ${cambios.tipo}`);
            }
            if (!partes.length) { errores.push(`${h.h.nombre}: ya está así, no cambia nada.`); break; }
            pasos.push({ op: 'cambiar_hueco', pared: h.m.id, uid: h.h.uid, cambios,
                         texto: `${h.h.nombre} (${nombreDe(h.m)}): ${partes.join(' · ')}` });
            mapa = { ...mapa, [h.m.id]: { ...h.m, huecos: h.m.huecos.map(x => (x.uid === h.h.uid ? { ...x, ...cambios } : x)) } };
            if (cambios.ancho) noCabe(mapa, h.m.id, avisos);
            break;
        }
        case 'anadir_hueco': {
            const d = buscaPared(mapa, op.pared, ctx);
            duda(d, op.pared);
            if (d.error) { errores.push(`Añadir: ${d.error}.`); break; }
            if (!admiteHuecos(d.m)) {
                const x = pasaAExterior(mapa, d.m, plantas);
                if (x.error) { errores.push(x.error); break; }
                pasos.push(x.paso); mapa = x.mapa; d.m = x.m;
            }
            const tipo = String(op.tipo || 'ventana').toLowerCase() === 'puerta' ? 'puerta' : 'ventana';
            const ancho = numero(op.ancho, 0, 20);
            const alto = numero(op.alto, 0, 10);
            const marco = marcoDe(op.marco);
            const vidrio = vidrioDe(op.vidrio);
            const nombre = nombreLibre(mapa, tipo === 'puerta' ? 'P' : 'V');
            const hueco = {
                uid: nuevoUid(), nombre, tipo,
                ancho: ancho ?? (tipo === 'puerta' ? 0.9 : 1.3), alto: alto ?? (tipo === 'puerta' ? 2.1 : 1.3),
                estado: ancho && alto ? 'medido' : 'dudoso',
                por_que: ancho && alto ? 'dicho al asistente' : 'añadido por el asistente: falta la medida real',
                ...(marco ? { marco } : {}), ...(vidrio ? { vidrio } : {}),
                ...(typeof op.persiana === 'boolean' ? { persiana: op.persiana } : {}),
                ...(leerPorcMarco(op.porc_marco) !== null ? { porc_marco: leerPorcMarco(op.porc_marco) } : {}),
            };
            pasos.push({ op: 'anadir_hueco', pared: d.m.id, hueco,
                         texto: `Nueva ${tipo} ${nombre} en ${nombreDe(d.m)}: ${f2(hueco.ancho)}×${f2(hueco.alto)} m`
                             + `${hueco.estado === 'dudoso' ? ' (medida por confirmar)' : ''}`
                             + `${marco ? ` · ${rotuloMarco(marco)}` : ''}${vidrio ? ` · ${rotuloVidrio(vidrio)}` : ''}` });
            mapa = { ...mapa, [d.m.id]: { ...d.m, huecos: [...(d.m.huecos || []), hueco] } };
            noCabe(mapa, d.m.id, avisos);
            break;
        }
        case 'quitar_hueco': {
            const h = buscaHueco(mapa, op.hueco);
            if (h.error) { errores.push(`Quitar ${op.hueco || '?'}: ${h.error}.`); break; }
            pasos.push({ op: 'quitar_hueco', pared: h.m.id, uid: h.h.uid,
                         texto: `Quitar ${h.h.nombre} de ${nombreDe(h.m)}` });
            mapa = { ...mapa, [h.m.id]: { ...h.m, huecos: h.m.huecos.filter(x => x.uid !== h.h.uid) } };
            break;
        }
        case 'cambiar_pared': {
            const d = buscaPared(mapa, op.pared, ctx);
            duda(d, op.pared);
            if (d.error) { errores.push(`Pared: ${d.error}.`); break; }
            const m = d.m;
            const cambios = {};
            const partes = [];
            if (op.tipo) {
                const t = TIPOS[norm(op.tipo)];
                if (!t) errores.push(`${nombreDe(m)}: no sé qué es «${op.tipo}».`);
                else if (t !== tipoDe(m)) {
                    cambios.tipo = t; partes.push(`${ROTULO_TIPO[tipoDe(m)] || tipoDe(m)} → ${ROTULO_TIPO[t]}`);
                    if (t !== 'FACHADA' && (m.huecos || []).length) {
                        errores.push(`${nombreDe(m)} tiene ${m.huecos.length} hueco(s): al dejar de dar al exterior hay que moverlos o quitarlos.`);
                    }
                }
            }
            if (op.rumbo) {
                const r = norm(op.rumbo).replace(/^W/, 'O');
                if (!RUMBOS.includes(r)) errores.push(`${nombreDe(m)}: «${op.rumbo}» no es un rumbo.`);
                else if (r !== rumboDe(m)) { cambios.rumbo = r; partes.push(`da al ${r}`); }
            }
            if (typeof op.apartar === 'boolean' && op.apartar !== !!m.excluida) {
                cambios.apartar = op.apartar; partes.push(op.apartar ? 'se aparta de la envolvente' : 'vuelve a la envolvente');
            }
            if (op.u !== undefined) {
                const u = numero(op.u, 0, 10);
                if (u === null) errores.push(`${nombreDe(m)}: la U no es válida.`);
                else { cambios.u = u; partes.push(`U = ${f2(u)} W/m²K`); }
            }
            if (typeof op.cambia === 'boolean' && op.cambia !== !!m.cambia) {
                cambios.cambia = op.cambia; partes.push(op.cambia ? 'se reforma (CAMBIA)' : 'no se reforma');
            }
            if (!partes.length) break;
            if (cambios.tipo === 'FACHADA' && !rumboDe({ ...m, tipo_manual: 'FACHADA' }) && !cambios.rumbo) {
                // El de fuera de la planta, como la pizarra; si no sale, se pregunta.
                const r = rumboHaciaFueraDe(mapa, m, plantas);
                if (r) { cambios.rumbo = r; partes.push(`da al ${r}`); }
                else errores.push(`${nombreDe(m)}: al pasarla al exterior hay que decir hacia dónde da.`);
            }
            const paso = { op: 'cambiar_pared', pared: m.id, cambios, texto: `${nombreDe(m)}: ${partes.join(' · ')}` };
            pasos.push(paso);
            mapa = transformarMuros(mapa, [paso]);
            break;
        }
        case 'ajustar_zona': {
            const k = Number(String(op.zona || '').replace(/\D/g, '')) - 1;
            const z = zonas[k];
            if (!z) { errores.push(`No hay ninguna zona «${op.zona}».`); break; }
            const pl = pls.find(p => p.id === z.planta) || pls.find(p => p.nivel === z.nivel);
            const hz = holgurasDeZona(z, pl?.muros || [], ctx.t);
            if (!hz) { errores.push(`Z${k + 1}: no se puede situar (falta la georreferencia del plano).`); break; }
            const lado = Object.entries(hz.mp.lados).find(([, r]) => r === op.lado)?.[0];
            if (!lado) { errores.push(`Z${k + 1}: «${op.lado}» no es un lado de la planta.`); break; }
            const caja = { ...hz.cz };
            const signo = lado.endsWith('max') ? 1 : -1;
            const eje = lado.slice(0, 1);
            if (op.hasta_borde) caja[lado] = hz.mp.caja[lado];
            else if (Number.isFinite(Number(op.metros)) && Number(op.metros) !== 0) caja[lado] += signo * Number(op.metros);
            else { errores.push(`Z${k + 1}: falta hasta dónde (hasta el borde o cuántos metros).`); break; }
            if (caja[`${eje}max`] - caja[`${eje}min`] < 0.5) { errores.push(`Z${k + 1}: se quedaría sin ancho.`); break; }
            const antes = (hz.cz.umax - hz.cz.umin) * (hz.cz.vmax - hz.cz.vmin);
            const despues = (caja.umax - caja.umin) * (caja.vmax - caja.vmin);
            // Una zona dibujada que no era un rectángulo se rehace como su caja.
            const eraRect = Math.abs(areaMundo(z.poligono) - antes) <= 0.03 * antes;
            const rect = [[caja.umin, caja.vmin], [caja.umax, caja.vmin], [caja.umax, caja.vmax], [caja.umin, caja.vmax]]
                .map(([u, v]) => alMundo(ctx.t)(hz.mp.deUV(u, v)));
            const tragadas = paredesDentro(pl?.muros || [], mapa, hz.mp, caja);
            if (tragadas.length) avisos.push(`Z${k + 1} quedaría encima de ${tragadas.join(', ')}: al volver a medir esos huecos se quedan sin pared.`);
            pasos.push({ op: 'ajustar_zona', indice: k,
                         zona: { ...z, poligono: rect, area_m2: Math.round(despues * 10) / 10 },
                         texto: `Z${k + 1} ${ETIQUETA_USO_ZONA[z.uso] || z.uso} (${pl?.nombre || ''}): por el ${op.lado} `
                             + (op.hasta_borde ? 'hasta el borde de la planta' : `${Number(op.metros) > 0 ? '+' : ''}${f1(op.metros)} m`)
                             + ` · caja ${f1(antes)} → ${f1(despues)} m² (los m² de verdad los pone el motor al volver a medir)`
                             + (eraRect ? '' : ' · se rehace como rectángulo') });
            break;
        }
        case 'nueva_zona': {
            const n = norm(op.planta);
            const pl = pls.find(p => norm(p.etiqueta) === n || norm(p.nombre) === n)
                || (pls.length === 1 ? pls[0] : null);
            if (!pl) { errores.push(`Nueva zona: no sé en qué planta («${op.planta || '?'}»).`); break; }
            const mp = marcoDePlanta(pl.muros);
            const lado = Object.entries(mp.lados).find(([, r]) => r === op.lado)?.[0];
            const fondo = numero(op.fondo, 0.5, 100);
            if (!mp.caja || !ctx.t) { errores.push('Nueva zona: falta la georreferencia del plano.'); break; }
            if (!lado) { errores.push(`Nueva zona: «${op.lado}» no es un lado de la planta.`); break; }
            if (!fondo) { errores.push('Nueva zona: falta el fondo en metros.'); break; }
            const caja = { ...mp.caja };
            const eje = lado.slice(0, 1);
            if (lado.endsWith('max')) caja[`${eje}min`] = caja[lado] - fondo;
            else caja[`${eje}max`] = caja[lado] + fondo;
            if (caja[`${eje}max`] - caja[`${eje}min`] >= mp.caja[`${eje}max`] - mp.caja[`${eje}min`] - 0.5) {
                errores.push(`Nueva zona: con ${f1(fondo)} m ocuparía la planta entera.`); break;
            }
            const uso = ['GARAJE', 'ALMACEN', 'ESPACIO NO HABITABLE', 'PORCHE'].includes(op.uso) ? op.uso : 'GARAJE';
            const area = (caja.umax - caja.umin) * (caja.vmax - caja.vmin);
            const rect = [[caja.umin, caja.vmin], [caja.umax, caja.vmin], [caja.umax, caja.vmax], [caja.umin, caja.vmax]]
                .map(([u, v]) => alMundo(ctx.t)(mp.deUV(u, v)));
            const tragadas = paredesDentro(pl.muros, mapa, mp, caja);
            if (tragadas.length) avisos.push(`La zona nueva quedaría encima de ${tragadas.join(', ')}: al volver a medir esos huecos se quedan sin pared.`);
            pasos.push({ op: 'nueva_zona', zona: { nivel: pl.nivel, planta: pl.id, uso, poligono: rect,
                                                   area_m2: Math.round(area * 10) / 10 },
                         texto: `${ETIQUETA_USO_ZONA[uso] || uso} nuevo en ${pl.nombre}: pegado al ${op.lado}, `
                             + `${f1(fondo)} m de fondo y todo el ancho (≈ ${f1(area)} m²; los m² los pone el motor)` });
            break;
        }
        case 'quitar_zona': {
            const k = Number(String(op.zona || '').replace(/\D/g, '')) - 1;
            const z = zonas[k];
            if (!z) { errores.push(`No hay ninguna zona «${op.zona}».`); break; }
            pasos.push({ op: 'quitar_zona', indice: k,
                         texto: `Quitar Z${k + 1} ${ETIQUETA_USO_ZONA[z.uso] || z.uso}: vuelve a contar como vivienda` });
            break;
        }
        case 'medidas': {
            const poner = (op.poner || []).filter(Boolean);
            const quitar = (op.quitar || []).filter(Boolean);
            const partes = [];
            const ids = new Set(marcadas);
            for (const dicho of poner) {
                const m = buscaMedida(catalogo, dicho);
                if (!m) { errores.push(`No hay ninguna medida «${dicho}».`); continue; }
                if (m.disponible === false) { errores.push(`«${m.titulo}» no se puede poner: ${m.motivo || 'no procede'}.`); continue; }
                if (!ids.has(m.id)) { ids.add(m.id); partes.push(`+ ${m.titulo}`); }
            }
            for (const dicho of quitar) {
                const m = buscaMedida(catalogo, dicho);
                if (!m) { errores.push(`No hay ninguna medida «${dicho}».`); continue; }
                if (ids.delete(m.id)) partes.push(`− ${m.titulo}`);
            }
            if (!partes.length) break;
            pasos.push({ op: 'medidas', fase: op.fase || ctx.fase || 'inicial', elegidas: [...ids],
                         texto: `Medidas de mejora (${op.fase || ctx.fase || 'inicial'}): ${partes.join(' · ')}` });
            marcadas.clear(); for (const id of ids) marcadas.add(id);
            break;
        }
        default:
            errores.push(`No sé hacer «${op.op}».`);
        }
    }
    // Cada paso, también en palabras de PERSONA (la vista sencilla enseña ese y
    // el código en pequeño). `texto` sigue siendo el de siempre.
    for (const p of pasos) p.textoPersona = textoDePersona(p.texto, muros, mapa, ctx || {}, p);
    return { pasos, errores, avisos, dudas };
}

const llano = (t) => sinTildes(t).toLowerCase().trim();

/**
 * La medida del catálogo que se ha NOMBRADO: por su id, por su título o por su
 * nombre de calle. El modelo a veces devuelve «Autoconsumo» o «Aerotermia» en
 * vez de `autoconsumo` (medido el 28/10/2026 con «pon las placas y quita la
 * bomba de calor»): eso no es un error de quien habla.
 */
export function buscaMedida(catalogo = [], dicho) {
    const d = llano(dicho);
    if (!d) return null;
    const exacta = catalogo.find(x => llano(x.id) === d || llano(x.titulo) === d);
    if (exacta) return exacta;
    const calle = /placa|panel|fotovolt|autoconsumo|solar/.test(d)
        ? (/aeroterm|bomba/.test(d) ? 'aerotermia_fv' : 'autoconsumo')
        : /aeroterm|bomba de calor/.test(d) ? 'aerotermia' : null;
    return (calle && catalogo.find(x => x.id === calle))
        || catalogo.find(x => d.length > 3 && llano(x.titulo).includes(d)) || null;
}

/** Si los huecos de una pared ya no caben a lo largo de ella, se dice (no se impide: el largo puede estar mal). */
function noCabe(mapa, id, avisos) {
    const m = mapa[id];
    const largo = Number(m?.largo);
    if (!(largo > 0)) return;
    const suma = (m.huecos || []).reduce((a, h) => a + (Number(h.ancho) || 0) * (Number(h.multiplicador) || 1), 0);
    if (suma > largo + 0.05) avisos.push(`${nombreDe(m)} mide ${f2(largo)} m y sus huecos sumarían ${f2(suma)} m de ancho: no caben. Mira que sea esa pared.`);
}

/**
 * Las paredes CON HUECOS que quedarían dentro de una caja (u, v) de la planta, o
 * en su borde:
 * al volver a medir con la zona, el motor las quita y sus huecos se quedan sin
 * pared. Se dice antes del «Sí», no después.
 */
function paredesDentro(murosPlanta, mapa, mp, caja, tol = 0.3) {
    // Con el BORDE: una fachada sobre la que se apoya la zona pasa a ser suya.
    const dentro = (u, v) => u >= caja.umin - tol && u <= caja.umax + tol && v >= caja.vmin - tol && v <= caja.vmax + tol;
    return (murosPlanta || [])
        .filter(b => (b.svg || []).length && b.svg.every(([x, y]) => dentro(mp.aU(x, y), mp.aV(x, y))))
        .map(b => mapa[b.id] || b)
        .filter(m => (m.huecos || []).length)
        .map(m => `${nombreDe(m)} (${m.huecos.length} hueco${m.huecos.length > 1 ? 's' : ''})`);
}

function areaMundo(pts) {
    let a = 0;
    for (let i = 0; i < (pts || []).length; i++) {
        const [x1, y1] = pts[i], [x2, y2] = pts[(i + 1) % pts.length];
        a += x1 * y2 - x2 * y1;
    }
    return Math.abs(a) / 2;
}

function nombreLibre(muros, letra) {
    const usados = new Set(Object.values(muros || {}).flatMap(m => (m.huecos || []).map(h => h.nombre)));
    let n = 1;
    while (usados.has(`${letra}${n}`)) n++;
    return `${letra}${n}`;
}

// ─── 3. APLICAR (con el «Sí») ─────────────────────────────────────────────────

/**
 * El mapa de muros con los pasos de huecos y paredes aplicados, EN ORDEN. Se
 * busca cada hueco por su `uid`, nunca por el índice: un paso anterior lo puede
 * haber movido. Las mismas reglas que los botones: `mudarHueco` para mudar,
 * la carpintería como `ponCarpinteria` («no cambia» = sin la clave), tocar una
 * medida la CONFIRMA, y reclasificar no pisa un nombre puesto a mano.
 */
export function transformarMuros(muros, pasos) {
    let v = muros;
    for (const p of pasos || []) {
        if (p.op === 'mover_hueco') {
            const i = (v[p.origen]?.huecos || []).findIndex(h => h.uid === p.uid);
            if (i >= 0) v = mudarHueco(v, p.origen, i, p.destino);
            continue;
        }
        if (p.op === 'cambiar_hueco') {
            const m = Object.values(v).find(x => (x.huecos || []).some(h => h.uid === p.uid));
            if (!m) continue;
            v = { ...v, [m.id]: { ...m, huecos: m.huecos.map((h) => {
                if (h.uid !== p.uid) return h;
                const n = { ...h };
                for (const [k, x] of Object.entries(p.cambios)) {
                    if (k === 'cambia' && !x) delete n.cambia; else n[k] = x;
                }
                if ('ancho' in p.cambios || 'alto' in p.cambios) {
                    n.estado = 'medido'; n.por_que = 'dicho al asistente';
                }
                return n;
            }) } };
            continue;
        }
        if (p.op === 'anadir_hueco') {
            const m = v[p.pared];
            if (m) v = { ...v, [p.pared]: { ...m, huecos: [...(m.huecos || []), p.hueco] } };
            continue;
        }
        if (p.op === 'quitar_hueco') {
            const m = Object.values(v).find(x => (x.huecos || []).some(h => h.uid === p.uid));
            if (m) v = { ...v, [m.id]: { ...m, huecos: m.huecos.filter(h => h.uid !== p.uid) } };
            continue;
        }
        if (p.op === 'cambiar_pared') {
            const m = v[p.pared];
            if (!m) continue;
            const n = { ...m };
            const c = p.cambios;
            if (c.tipo) {
                // Como `reclasifica`: el nombre cambia de inicial (FBE1 → PBE1)
                // salvo que alguien le pusiera uno a mano.
                const tipoManual = c.tipo === m.tipo ? null : c.tipo;
                n.tipo_manual = tipoManual;
                const auto = inicialDe(m.id, tipoManual || m.tipo);
                const suyo = m.nombre_manual && m.nombre_manual !== inicialDe(m.id, tipoDe(m));
                n.nombre_manual = suyo ? m.nombre_manual : (auto === m.id ? null : auto);
            }
            if (c.rumbo) n.orientacion_manual = c.rumbo;
            if ('apartar' in c) n.excluida = !!c.apartar;
            if ('u' in c) n.u_manual = c.u;
            if ('cambia' in c) n.cambia = !!c.cambia;
            v = { ...v, [p.pared]: n };
        }
    }
    return v;
}

/** Las zonas con los ajustes puestos, o `null` si ningún paso toca zonas. */
export function zonasAjustadas(zonas, pasos) {
    const de = (pasos || []).filter(p => ['ajustar_zona', 'nueva_zona', 'quitar_zona'].includes(p.op));
    if (!de.length) return null;
    // Los índices son los de las zonas de ANTES: se quitan al final.
    const n = [...(zonas || [])];
    const fuera = new Set();
    for (const p of de) {
        if (p.op === 'ajustar_zona') n[p.indice] = p.zona;
        else if (p.op === 'quitar_zona') fuera.add(p.indice);
    }
    return [...n.filter((_, i) => !fuera.has(i)),
            ...de.filter(p => p.op === 'nueva_zona').map(p => p.zona)];
}

/** La elección de medidas de la última operación de medidas, o `null`. */
export function medidasCambiadas(pasos) {
    const de = (pasos || []).filter(p => p.op === 'medidas');
    return de.length ? de[de.length - 1] : null;
}

/** ¿Hay algo que aplicar en el plano (sin contar zonas ni medidas)? */
export const tocaMuros = (pasos) => (pasos || []).some(p => !['ajustar_zona', 'nueva_zona', 'quitar_zona', 'medidas'].includes(p.op));

// ─── Los TOPES, vistos desde el navegador (2026-11-30) ──────────────────────
//
// El servidor manda (services/asistenteEnvolventeTopes.js); aquí solo se ahorra
// una petición que de todas formas se rechazaría, y se dice lo que queda.

//: Lo más largo que se le puede decir de una vez (ASISTENTE_ENV_MAX_CHARS en el servidor).
export const MAX_CHARS_FRASE = 600;
//: Desde cuántas peticiones restantes se le dice al certificador lo que le queda.
export const AVISO_CUPO_DESDE = 20;
//: Los códigos con los que el servidor dice que el asistente no contesta (por ahora).
export const CODIGOS_AGOTADO = ['ASISTENTE_CUPO_DIA', 'ASISTENTE_CUPO_HORA', 'ASISTENTE_ENV_TOPE_MES'];

/** Lo que impide mandar una frase sin preguntar a nadie, o null. */
export function problemaDeFrase(texto, max = MAX_CHARS_FRASE) {
    const t = String(texto ?? '').trim();
    if (!t) return null;   // vacía: el botón ya está apagado
    if (!/\p{L}/u.test(t)) return 'Eso no se entiende: dime con palabras qué quieres cambiar del plano.';
    if (t.length > max) {
        return `Es demasiado largo para el asistente (${t.length} caracteres; como mucho ${max}). `
             + 'Dilo en frases más cortas, una cosa cada vez.';
    }
    return null;
}

/** «Te quedan 12 peticiones hoy», solo cuando queda poco; null si no hay que decirlo. */
export function textoCupo(cupo, desde = AVISO_CUPO_DESDE) {
    const n = Number(cupo?.restantes);
    if (!cupo || !Number.isFinite(n) || n > desde || n <= 0) return null;
    return n === 1 ? 'Te queda 1 petición hoy' : `Te quedan ${n} peticiones hoy`;
}

/**
 * El asistente no contesta por un tope: el aviso ámbar (con lo que dijo el
 * servidor) y hasta cuándo, o null si ese error no es de topes.
 * `tipo`: 'texto' (no se puede escribir) o 'voz' (solo el micrófono).
 */
export function agotadoDe(datos, tipo = 'texto', ahora = Date.now()) {
    if (!datos || !CODIGOS_AGOTADO.includes(datos.code)) return null;
    const s = Number(datos.reintentar_en_s);
    return {
        tipo, code: datos.code, texto: datos.error || 'El asistente no está disponible ahora.',
        //: Pasada la hora se vuelve a intentar solo; lo del día y el mes, al recargar.
        hasta: datos.code === 'ASISTENTE_CUPO_HORA' && Number.isFinite(s) && s > 0 ? ahora + s * 1000 : null,
    };
}
