/**
 * La CIFRA PRINCIPAL de la propuesta: la vía vigente o la del factor multiplicador
 * (Fran, 01/12/2026, rediseño validado en Claude Design, caso 26RES060_OP381).
 *
 * REGLA — la propuesta lleva UNA cifra principal y la otra en pequeño, y NUNCA se
 * suman (regla 155). Con la FM como principal, la tabla de la portada, la cifra
 * protagonista, el neto de la hoja 4, el mensaje y lo que se SELLA con la versión
 * (`importesPropuesta.js` lee `result.financials`) son los de la FM; la vigente va
 * en un recuadro ámbar con las fechas de la FM («si al final no se cumple… vía
 * vigente: X €. No se suman»).
 *
 * QUIÉN LA ELIGE (provisional, 01/12/2026): la vía que el equipo ha elegido con el
 * conmutador «Vía de tramitación» (`inputs.ruta_fm`, regla 200; el servidor ya
 * comprobó que es elegible). El prototipo propone que la decida sola «lo aportado»
 * (inercia del fabricante, la bomba cubre toda la calefacción…), con «Automática ·
 * Vigente · FM» para forzarla; esa lógica es de la sesión de OP381 y está pendiente
 * de decidir con Fran si «se tramita por» sigue SIEMPRE a la cifra principal. Hasta
 * entonces, la cifra principal y la vía de tramitación son la MISMA cosa.
 *
 * Solo aerotermia (RES060_FM / RES09x_FM): la reforma tiene su propia hoja del FM
 * (RES080_FM) y no se toca aquí.
 */
import { FM_PRESENTACION_DESDE, FM_PRESENTACION_HASTA, FM_PRESENTACION_HASTA_CCPP } from './res060fc.js';
import { esBloque } from './tipoInmueble.js';

const cierto = (v) => v === true || v === 'true';

const eur2 = (n) => new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: 'always',
}).format(Number(n) || 0);
const eur0 = (n) => new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 0, maximumFractionDigits: 0, useGrouping: 'always',
}).format(Math.round(Number(n) || 0));

/** '2027-01-15' → '15/01/2027'. */
const ddmmaaaa = (iso) => String(iso).split('-').reverse().join('/');

/** 'fm' o 'vigente'. */
export function cifraPrincipal(result, inputs = {}) {
    if (!cierto(inputs?.ruta_fm) || cierto(inputs?.isReforma)) return 'vigente';
    const fm = result?.financialsRes060FC;
    if (!(Number(fm?.caeBonus) > 0)) return 'vigente';
    return 'fm';
}

/**
 * El `result` que pinta la propuesta. Con la FM como principal, sus financieros pasan
 * a ser los de la propuesta entera y los de la vigente se guardan en
 * `financialsVigente` para citarlos. Sin FM, el mismo objeto.
 */
export function resultConCifraPrincipal(result, inputs = {}) {
    if (cifraPrincipal(result, inputs) !== 'fm') return result;
    return {
        ...result,
        financials: result.financialsRes060FC,
        financialsVigente: result.financials,
        cifraPrincipal: 'fm',
    };
}

/** Las fechas de solicitud de la FM: del 15/01/2027 al 31/12/2027 (28/02/2028 en comunidades). */
export function plazoFm(inputs = {}) {
    return {
        desde: ddmmaaaa(FM_PRESENTACION_DESDE),
        hasta: ddmmaaaa(esBloque(inputs) ? FM_PRESENTACION_HASTA_CCPP : FM_PRESENTACION_HASTA),
    };
}

const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
const fechaLarga = (dmy, conAnio = true) => {
    const [d, m, a] = dmy.split('/');
    return `${Number(d)} de ${MESES[Number(m) - 1]}${conAnio ? ` de ${a}` : ''}`;
};

/**
 * El recuadro ÁMBAR de la portada con la FM como cifra principal.
 * @param {object} o
 * @param {object} o.fm        financieros de la FM (los de la tabla)
 * @param {object} o.vigente   financieros de la vía vigente
 * @param {string} o.ficha     'RES060_FM' | 'RES093_FM'…
 * @param {boolean} o.conObra  la propuesta enseña el coste de la obra
 * @param {string|null} o.lineaPrecioVigente  «Ahorro estimado… (estimados)» de la vigente, si se enseña
 * @param {object} o.inputs
 */
export function recuadroFmPrincipal({ fm, vigente, ficha = 'RES060_FM', conObra = true, lineaPrecioVigente = null, inputs = {} }) {
    const p = plazoFm(inputs);
    const mismoAnio = p.desde.slice(-4) === p.hasta.slice(-4);
    const costeVig = conObra && Number.isFinite(Number(vigente?.costeFinal))
        ? ` y la inversión neta final quedaría en ${eur2(vigente.costeFinal)} €`
        : '';
    return {
        titulo: `Por la vía del factor multiplicador: se solicita del ${fechaLarga(p.desde, !mismoAnio)} al ${fechaLarga(p.hasta)}`,
        parrafos: [
            `La cifra de la tabla sale de la ficha del factor multiplicador (${ficha}, BOE de 7/11/2026), porque su obra cumple lo que exige. Las solicitudes se atienden por orden de presentación hasta agotar un cupo (valen las obras iniciadas desde el 22/03/2026); requisitos en la página 2.`,
            `Si al final no se cumple algún requisito o se agota el cupo, el expediente va por la vía vigente: ${eur2(vigente?.caeBonus)} € de bono${costeVig}.${lineaPrecioVigente ? ` ${lineaPrecioVigente}.` : ''} No se suman: es una cifra u otra.`,
        ],
        // Para resaltar en negrita en el PDF.
        fuerte: `Si al final no se cumple algún requisito o se agota el cupo, el expediente va por la vía vigente: ${eur2(vigente?.caeBonus)} € de bono`,
        fm: Number(fm?.caeBonus) || 0,
    };
}

/**
 * El mensaje APARTE (el último) con la FM como principal, sin emojis ni presentarse.
 * Texto validado en el prototipo (01/12/2026).
 */
export function lineaFmPrincipal({ fm, vigente, inputs = {}, tuteo = true }) {
    const p = plazoFm(inputs);
    const te = tuteo ? 'te corresponden' : 'le corresponden';
    const irias = tuteo ? 'irías' : 'iría';
    return `Por la vía del factor multiplicador ${te} unos ${eur0(fm)} € (estimado). Se solicita del ${p.desde} al ${p.hasta}, por orden de presentación y con cupo. Si al final no se cumple algún requisito, ${irias} por la vía vigente: ${eur0(vigente)} €. No se suman.`;
}
