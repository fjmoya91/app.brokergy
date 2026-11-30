/**
 * La LETRA PEQUEÑA del IRPF del bono en la portada de la propuesta (Fran,
 * 30/11/2026, tras la reunión con el verificador): «la propuesta ya sí que debería
 * llevar alguna letra pequeña diciendo que está sujeto al incremento del bien
 * patrimonial, y como ya lo tenemos calculado, que se muestre […] con un asterisco
 * o algo así en pequeño. A no ser que activemos el toggle: ahí, como siempre».
 *
 * REGLA — toda propuesta de un PARTICULAR (residencial) lleva el asterisco en la
 * fila del bono y la nota al pie: el bono es un incremento patrimonial que tributa
 * en su IRPF. Con el conmutador «IRPF del CAE» APAGADO la nota da la cifra (la
 * misma escala que la tabla, `calcularIrpfGananciaPatrimonial`, sobre el bono
 * bruto: el criterio de la app); ENCENDIDO, la tabla ya resta el impuesto y la nota
 * solo lo dice. Empresas y terciario, nada: tributan por su impuesto de sociedades
 * o su actividad, y la cifra sería otra.
 *
 * La FM lo exige además como consentimiento firmado (punto 12 de la ficha; va en
 * el Convenio, `viaFm.textoConsentimientoFm`): esto es la información previa, en
 * todas las propuestas, vaya o no por la FM.
 */
import { calcularIrpfGananciaPatrimonial } from './calculation.js';

const fmt = (n) => new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 0, maximumFractionDigits: 0, useGrouping: true,
}).format(Math.round(Number(n) || 0));

const esParticular = (fin) => !!fin && (fin.isParticular === true || fin.titularType === 'particular');

/** El impuesto del bono de una opción: el de la tabla si está, o el estimado. */
export function irpfDelBono(fin) {
    if (!esParticular(fin)) return 0;
    const enTabla = Math.round(Number(fin.irpfCaeAmount) || 0);
    if (enTabla > 0) return enTabla;
    return Math.round(calcularIrpfGananciaPatrimonial(Number(fin.caeBonus) || 0));
}

/**
 * @param {object}  o
 * @param {Array<{fin:object, nombre?:string}>} o.opciones  Las tablas de la portada, en orden.
 * @param {boolean} o.terciario  Sector terciario: no se escribe.
 * @returns {{ texto:string, enTabla:boolean }|null}
 */
export function notaIrpfBono({ opciones = [], terciario = false } = {}) {
    if (terciario) return null;
    const ops = opciones.filter((o) => o?.fin && esParticular(o.fin) && Math.round(Number(o.fin.caeBonus) || 0) > 0);
    if (!ops.length) return null;
    const base = 'El Bono Energético CAE es un incremento patrimonial que tributa en el IRPF de quien lo cobra (ganancia patrimonial, en la base del ahorro; DGT V2137-25)';
    const enTabla = ops.every((o) => Math.round(Number(o.fin.irpfCaeAmount) || 0) > 0);
    if (enTabla) return { texto: `${base}: el impuesto estimado ya figura en la tabla.`, enTabla: true };
    const cifras = ops.map((o) => ({ nombre: o.nombre || null, eur: irpfDelBono(o.fin) }));
    const varias = cifras.length > 1 && cifras.some((c) => c.nombre);
    const cuanto = varias
        ? cifras.map((c) => `unos ${fmt(c.eur)} € ${c.nombre ? `en la ${c.nombre}` : ''}`.trim()).join(' y ')
        : `unos ${fmt(cifras[0].eur)} €`;
    return {
        texto: `${base}. ${varias ? 'Con estos importes' : 'Con este importe'}, el impuesto estimado sería de ${cuanto} (19 % hasta 6.000 €, 21 % de 6.000 a 50.000 €), según la situación fiscal de cada contribuyente.`,
        enTabla: false,
    };
}
