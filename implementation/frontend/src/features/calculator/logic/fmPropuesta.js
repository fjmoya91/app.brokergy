/**
 * La hoja del FACTOR MULTIPLICADOR de la PROPUESTA (BOE-A-2026-23367): las dos
 * cifras de cada opción, el calendario, lo que tiene que conseguir el cliente y lo
 * que arriesga. Fuente única de las cifras y de los textos; `ProposalModal` solo
 * los pinta (hoja 2 y una línea en la fila del bono de la portada).
 *
 * Fran, 09/11/2026: «cuando demos la propuesta, quiero que demos el ejemplo con el
 * cálculo actual y con el factor multiplicador, y que quede claro que sería
 * solicitando a partir de enero […] una página más explicando cómo funciona el
 * factor multiplicador y qué tienen que conseguir […] tanto en RES060, RES093,
 * RES080, todos».
 *
 * REGLA — cada opción con SU ficha FM y las mismas condiciones que el párrafo del
 * mensaje (`avisoFc.estadoFc` / `estadoFm080`): solo si el FM sale MAYOR y nada lo
 * impide. Aerotermia → RES060_FM o la RES09x_FM de su zona; reforma → RES080_FM.
 *
 * REGLA — la cifra firme es la de la vía actual y la hoja lo dice; la del FM es una
 * posibilidad (cupo, requisitos, se pide desde el 15/01/2027) y lo dice también. Si
 * la vía FM no sale, se tramita por la actual con el MISMO Convenio (ficha principal
 * FM y subsidiaria la general, regla 200.d de documentos): el cliente no pierde la
 * ayuda, solo la espera.
 *
 * REGLA — lo que se le pide al CLIENTE es lo suyo (vivienda habitual, firmas, fechas
 * de las facturas); lo del instalador y los certificados se dicen en una línea:
 * los coordinamos nosotros. Nunca se le cuenta la fórmula ni los códigos internos.
 *
 * Detalle: docs/conocimiento/propuesta/la-hoja-del-factor-multiplicador.md
 */
import { estadoFc, estadoFm080 } from './avisoFc.js';
import {
    FM_INICIO_ACTUACIONES, FM_FIN_FACTURAS, FM_FIN_FACTURAS_CCPP,
    FM_PRESENTACION_DESDE, FM_PRESENTACION_HASTA, FM_PRESENTACION_HASTA_CCPP, tipologiaFM,
    contextoCalderaFc,
} from './res060fc.js';
import { esBloque } from './tipoInmueble.js';
import { bonoConKwh } from './viaFm.js';

const cierto = (v) => v === true || v === 'true' || v === 1 || v === '1';
const fechaEs = (iso) => String(iso || '').slice(0, 10).split('-').reverse().join('/');
// Día siguiente a una fecha ISO («anteriores al …»).
const diaSiguiente = (iso) => {
    const d = new Date(`${iso}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
};
const fmt = (n) => new Intl.NumberFormat('es-ES', {
    minimumFractionDigits: 0, maximumFractionDigits: 0, useGrouping: true,
}).format(Math.round(Number(n) || 0));
// El factor: «2», «2,5», «3,75» (con el × 1,5 de vulnerable).
const fmtFactor = (n) => new Intl.NumberFormat('es-ES', { minimumFractionDigits: 0, maximumFractionDigits: 2 }).format(n);

/** El código de la ficha vigente que corresponde a una ficha FM. */
export function fichaVigenteDe(fichaFm) {
    const f = String(fichaFm || '');
    if (f.startsWith('RES080')) return 'RES080';
    if (/^RES09\d/.test(f)) return 'RES093';
    return 'RES060';
}

/**
 * Las opciones de la propuesta que mejoran por la vía FM.
 *
 * @returns {{ procede:boolean, motivo:(string|null), opciones:Array<{
 *     clave:'aero'|'reforma', titulo:(string|null), ficha:string, fichaVigente:string,
 *     actual:number, fm:number, extra:number, veces:number, estimada:boolean,
 *     acs:(string|null) }>, principal:(object|null), reforma:boolean,
 *     hibridacion:boolean, comunidad:boolean, zonaFria:boolean, factor:number }}
 */
export function fmPropuesta(result, inputs = {}) {
    const isReforma = cierto(inputs?.isReforma);
    const soloReforma = isReforma && inputs?.comparativaReforma === false;
    const dos = isReforma && !soloReforma;
    const opciones = [];
    const motivos = [];

    const anadir = (clave, titulo, e) => {
        if (!e?.procede) { if (e?.motivo) motivos.push(e.motivo); return; }
        opciones.push({
            clave,
            titulo,
            ficha: e.ficha,
            fichaVigente: fichaVigenteDe(e.ficha),
            actual: e.actual,
            fm: e.fc,
            extra: e.extra,
            veces: e.actual > 0 ? e.fc / e.actual : 0,
            estimada: !!e.estimada,
            acs: e.acs || null,
            // La simulación NO lleva el ACS (Fran, 24/11/2026): la cifra de la vía
            // actual es «tal como viene el presupuesto, sin ACS» y la FM es «añadiendo
            // un aerotermo o acumulador de ACS». Sin ACS por la bomba no hay FM.
            sinAcs: e.acs === 'supuesto' || e.acs === 'sin_scop',
            // Consumidor vulnerable (ficha -S, × 1,5) y lo que saldría SIN acreditarlo:
            // el mismo cálculo FM sin el × 1,5 (el ahorro es lineal en el factor).
            vulnerable: !!e.vulnerable,
            sinVulnerable: e.vulnerable && result?.financialsRes060FC && result?.res060fc?.cae > 0
                ? Math.round(bonoConKwh(result.financialsRes060FC, result.res060fc.cae / 1.5))
                : null,
        });
    };

    if (soloReforma) {
        anadir('reforma', null, estadoFm080(result));
    } else {
        // `estadoFc` con aerotermia es la Opción 1 (o la única): la RES060_FM / RES09x_FM.
        anadir('aero', dos ? 'Opción 1: Aerotermia' : null, estadoFc(result, inputs));
        if (dos) anadir('reforma', 'Opción 2: Aerotermia + reforma', estadoFm080(result));
    }

    const principal = opciones.reduce((m, o) => (!m || o.fm > m.fm ? o : m), null);
    const zona = String(inputs?.zona || '').trim().toUpperCase().charAt(0);
    const bloque = esBloque(inputs);
    return {
        procede: opciones.length > 0,
        motivo: opciones.length ? null : (motivos[0] || null),
        opciones,
        principal,
        reforma: opciones.some((o) => o.clave === 'reforma'),
        aero: opciones.some((o) => o.clave === 'aero'),
        hibridacion: opciones.some((o) => /^RES09\d/.test(o.ficha)),
        comunidad: bloque,
        zonaFria: zona === 'D' || zona === 'E',
        factor: tipologiaFM({ tipo: inputs?.tipo, bloque }).fm,
        vulnerable: opciones.some((o) => o.vulnerable),
        sinAcs: opciones.some((o) => o.clave === 'aero' && o.sinAcs),
    };
}

/**
 * ¿Va la propuesta con la cifra del FM como PRINCIPAL? (Fran, 01/12/2026,
 * 26RES060_OP381: «si con lo aportado se cumple el FM, la cifra principal es la
 * FM y la vigente en pequeño»; «se le da el valor con FM al cliente»).
 *
 * REGLA — automática: SÍ cuando hay UNA sola opción que sube por FM, la obra ya
 * cumple lo que la ficha pide (el ACS por la bomba: `sinAcs` falso; con aerotermia,
 * cambia una caldera de gasóleo o gas: `motivoVigente`), la cifra no
 * es una estimación (RES080_FM sin sus CEE simulados) y no depende de acreditar el
 * consumidor vulnerable. Con dos opciones (aerotermia y reforma) la portada sigue
 * con la vigente. `inputs.via_principal` = 'fm' | 'vigente' la fuerza (por script;
 * la pantalla, en la fase 2 del rediseño).
 *
 * Devuelve la opción (de `fm.opciones`) que va de principal, o null.
 */
export function fmEsPrincipal(fm, inputs = {}) {
    if (!fm?.procede || fm.opciones.length !== 1) return null;
    const o = fm.opciones[0];
    const forzada = String(inputs?.via_principal || '').toLowerCase();
    if (forzada === 'vigente') return null;
    if (forzada === 'fm') return o;
    return motivoVigente(o, inputs) ? null : o;
}

/**
 * Por qué la regla automática deja la VIGENTE de principal, o null si sale la FM.
 *
 * REGLA — con aerotermia, la FM solo va de principal si la obra cambia una caldera
 * de GASÓLEO o de GAS (Fran, 02/12/2026: «si se aporta un presupuesto en el que
 * lleva ACS, podría optarse ya directamente la vía FM. Y claro, tiene que ser un
 * cambio de caldera de gasoil o de gas»). La eléctrica la admite la ficha pero el
 * cuerpo de la Resolución habla de fósiles (solo un aviso en `res060fc.js`): no se
 * promete de principal. Sin caldera o de sólido ya la bloquea el motor.
 */
export function motivoVigente(o, inputs = {}) {
    if (!o) return 'no hay opción por el factor multiplicador';
    if (o.sinAcs) return 'falta el ACS por la aerotermia';
    if (o.clave === 'aero') {
        const c = contextoCalderaFc(inputs);
        if (c.sinCalefaccion || c.solido || c.combustible !== 'fosil') {
            return c.combustible === 'electrica' ? 'la caldera es eléctrica, no de gasóleo o gas' : 'no cambia una caldera de gasóleo o gas';
        }
    }
    if (o.estimada) return 'la cifra FM aún es estimada';
    if (o.vulnerable) return 'falta acreditar el consumidor vulnerable';
    return null;
}

/**
 * La cifra principal TAL COMO LA IMPRIME la propuesta del equipo, para la pantalla
 * de la oportunidad (rediseño, 02/12/2026): `fmEsPrincipal` sobre `fmPropuesta`, y
 * nada con «Factor M.» apagado (`inputs.fm_en_propuesta === false`, el `includeFc`
 * de ProposalModal). Así la pantalla y el PDF dan la MISMA cifra. Opción o null.
 */
export function principalFmPropuesta(result, inputs = {}) {
    if (!result || inputs?.fm_en_propuesta === false) return null;
    const fm = fmPropuesta(result, inputs);
    return fm.procede ? fmEsPrincipal(fm, inputs) : null;
}

/** Las fechas de solicitud de la vía FM: del 15/01/2027 al 31/12/2027 (28/02/2028 en comunidades). */
export function plazoFm(inputs = {}) {
    return {
        desde: fechaEs(FM_PRESENTACION_DESDE),
        hasta: fechaEs(esBloque(inputs) ? FM_PRESENTACION_HASTA_CCPP : FM_PRESENTACION_HASTA),
    };
}

/**
 * Las DOS cifras de una propuesta SIN ACS (Fran, 24/11/2026: «si no se tiene en cuenta
 * un aerotermo o un acumulador de ACS, tanto; y si se tiene en cuenta, cuánto»).
 *
 * REGLA — sin ACS en el presupuesto, la propuesta da DOS cifras rotuladas y recomienda
 * la segunda: «Tal como viene el presupuesto, sin ACS» (la vía actual: sin ACS por la
 * bomba no hay FM, lectura prudente del apartado 1 de la ficha) y «Añadiendo un
 * aerotermo o acumulador de ACS» (la FM con el ACS supuesto, `acsSupuesto` del motor),
 * con lo que sube. La misma cuenta en la hoja 2, la fila del bono de la portada, el
 * mensaje aparte (`lineaFactorCorreccion`) y `datos_calculo.via_fm` (`acs_mas_eur`).
 * Con ACS, una sola cifra como siempre: devuelve null.
 */
export function cifrasSinAcs(o) {
    if (!o?.sinAcs || !(o.fm > o.actual)) return null;
    const veces = o.actual > 0 ? o.fm / o.actual : 0;
    return {
        sinAcs: o.actual,
        conAcs: o.fm,
        mas: o.fm - o.actual,
        veces,
        // «más del doble» solo si lo es: Fran lo dice así, y la cifra tiene que respaldarlo.
        vecesTxt: veces >= 2 ? 'más del doble' : null,
    };
}

export const ROTULO_SIN_ACS = 'Tal como viene el presupuesto, sin ACS';
export const ROTULO_CON_ACS = 'Añadiendo un aerotermo o acumulador de ACS';

/**
 * SIN ACS y con «Factor M.» APAGADO (Fran, 30/11/2026, tras la reunión con el
 * verificador: «sin ACS no hay FM»): «cuando le enviamos la propuesta, decirle, ojo,
 * que si se pone un aerotermo o con la misma bomba de calor se suministra ACS, la
 * ayuda podría ser mayor. Esto es importante».
 *
 * REGLA — una propuesta cuyo presupuesto no lleva el ACS, y en la que el FM sí
 * subiría con él (`estadoFc().acs` 'supuesto' o 'sin_scop'), lo AVISA siempre: con la
 * hoja del FM encendida ya lo dicen sus dos cifras; apagada, una nota en la portada y
 * una línea en el mensaje, SIN cifras (apagarla es no anunciar importes del FM).
 *
 * REGLA — el aviso NO nombra el factor multiplicador ni su fecha: solo sale con
 * «Factor M.» apagado, y apagado es «como si no existiese el FM» (Fran, 11/11/2026).
 * Dice lo que pidió Fran y nada más: con el ACS, la ayuda podría ser mayor.
 */
export const acsFaltaParaFm = (estado) => !!estado?.procede && (estado.acs === 'supuesto' || estado.acs === 'sin_scop');

export const NOTA_ACS_SIN_FM = 'Su presupuesto no incluye el agua caliente sanitaria (ACS). Si se instala un aerotermo, o la misma bomba de calor da también el agua caliente, la ayuda podría ser mayor. Consúltenos.';

/** La línea del mensaje de envío, en sus dos registros (sin emojis: va por WhatsApp). */
export function lineaAcsSinFm({ tuteo = true } = {}) {
    return tuteo
        ? '*Ojo con el agua caliente.* Tu presupuesto no incluye el agua caliente sanitaria (ACS). Si se pone un aerotermo, o la misma bomba de calor da también el agua caliente, la ayuda podría ser mayor. Pídele a tu instalador el presupuesto con el ACS y te lo recalculamos.'
        : '*Ojo con el agua caliente.* El presupuesto no incluye el agua caliente sanitaria (ACS). Si se pone un aerotermo, o la misma bomba de calor da también el agua caliente, la ayuda del cliente podría ser mayor. Pasadnos el presupuesto con el ACS y os lo recalculamos.';
}

/**
 * Los textos de la hoja, ya resueltos para ESTA propuesta. Al cliente se le habla
 * de usted, como en el resto del PDF.
 */
export function textosHojaFm(fm, { principal = false } = {}) {
    if (!fm?.procede) return null;
    const p = fm.principal;
    const finFact = fm.comunidad ? FM_FIN_FACTURAS_CCPP : FM_FIN_FACTURAS;
    const finPres = fm.comunidad ? FM_PRESENTACION_HASTA_CCPP : FM_PRESENTACION_HASTA;
    const aprox = p.estimada ? 'unos ' : '';
    const soloReforma = fm.reforma && !fm.aero;

    const intro = soloReforma
        ? `El BOE del 7 de noviembre de 2026 publicó una resolución del Ministerio para la Transición Ecológica (BOE-A-2026-23367) que multiplica el ahorro que se reconoce a la bomba de calor en una rehabilitación energética: por 2 en una vivienda unifamiliar, por 2,5 en un piso y por 3 en un edificio con calefacción central. Le explicamos qué supone para su reforma, cuándo se pide y qué hace falta.`
        : `El BOE del 7 de noviembre de 2026 publicó una resolución del Ministerio para la Transición Ecológica (BOE-A-2026-23367) que multiplica el ahorro que se reconoce al sustituir una caldera por una bomba de calor: por 2 en una vivienda unifamiliar, por 2,5 en un piso y por 3 en un edificio con calefacción central. Le explicamos qué supone para su actuación, cuándo se pide y qué hace falta.`;

    // Por qué no sale el doble exacto: lo que se multiplica es OTRO cálculo.
    const noDoble = soloReforma
        ? 'No es el doble de la cifra actual: el factor solo se aplica a la parte del ahorro que viene de la bomba de calor.'
        : `No es multiplicar por ${fmtFactor(fm.factor * (fm.vulnerable ? 1.5 : 1))} la cifra actual: la nueva ficha calcula el ahorro con otra fórmula y, sobre ese resultado, aplica el factor.`;

    const calendario = [
        { cuando: `Desde el ${fechaEs(FM_INICIO_ACTUACIONES)}`, que: 'Obra', d: 'Puede hacerla ya: valen las obras iniciadas desde esa fecha' },
        { cuando: fechaEs(FM_PRESENTACION_DESDE), que: 'Solicitud', d: 'Se abre la presentación por esta vía' },
        { cuando: `Antes del ${fechaEs(diaSiguiente(finFact))}`, que: 'Facturas', d: 'Fecha límite de las facturas de la obra' },
        { cuando: `Hasta el ${fechaEs(finPres)}`, que: 'Plazo', d: 'Último día para presentarla' },
        { cuando: 'Tras resolver', que: 'Cobro', d: 'El pago llega cuando se resuelve el expediente' },
    ];

    const requisitos = [];
    requisitos.push({
        t: 'Que sea su vivienda habitual',
        d: 'Las facturas de la luz (o del combustible) del 1 de noviembre al 31 de marzo del invierno anterior a la obra, seguidas, con el CUPS, la misma dirección que el Catastro y más de 75 kWh al mes de media. También vale la curva de consumo horario firmada por la distribuidora.',
    });
    if (fm.aero) {
        const acs = fm.opciones.find((o) => o.clave === 'aero')?.acs;
        const faltaAcs = acs === 'supuesto' || acs === 'sin_scop'
            ? ` Su presupuesto no la incluye: hay que añadir un aerotermo o un acumulador de ACS${acs === 'supuesto' ? ' (ya contado arriba)' : ''}.`
            : '';
        requisitos.push({
            t: fm.hibridacion ? 'Bomba de calor en paralelo con la caldera' : 'Aerotermia para calefacción y agua caliente',
            d: (fm.hibridacion
                ? 'La bomba de calor trabaja a la vez que la caldera, que se queda de apoyo, y da también el agua caliente sanitaria (ACS).'
                : 'La bomba de calor tiene que ser hidrónica (aire-agua) y cubrir la calefacción y el agua caliente sanitaria (ACS).') + faltaAcs,
        });
    }
    if (fm.reforma) {
        requisitos.push({
            t: 'Reforma y bomba de calor a la vez',
            d: 'La obra tiene que mejorar la envolvente (aislamiento, ventanas…) y sustituir la caldera por la bomba de calor. Hacen falta cuatro certificados energéticos: el previo (antes de empezar la obra) y el posterior, los dos registrados, y dos simulados. Los hacemos nosotros.',
        });
    }
    // Consumidor vulnerable (09/11/2026): lo que tiene que ACREDITAR y lo que saldría
    // sin acreditarlo, para que la cifra grande no se lea como segura.
    const vul = fm.opciones.find((o) => o.vulnerable);
    if (vul) {
        requisitos.push({
            t: 'Consumidor vulnerable (× 1,5)',
            d: `La cifra lleva el × 1,5. Hace falta la factura de la luz con el bono social a su nombre, el Anexo B, el empadronamiento y la nota simple o el alquiler.${vul.sinVulnerable ? ` Sin acreditarlo: unos ${fmt(vul.sinVulnerable)} €.` : ''}`,
        });
    }
    // Con la tarjeta del vulnerable la hoja no cabe (alto fijo, medido 09/11/2026 en
    // 26RES060_OP383: pisaba 9 px). Las fechas ya están en el calendario: la de las
    // facturas pasa a una frase dentro de «Lo del instalador».
    const fechasFact = `Facturas con fecha posterior al ${fechaEs(FM_INICIO_ACTUACIONES)} y anterior al ${fechaEs(diaSiguiente(finFact))}, con el número de serie de los equipos.`;
    if (!vul) requisitos.push({ t: 'Fechas y facturas', d: fechasFact });
    // El consentimiento del IRPF (punto 12) y la oferta de mantenimiento (punto 8) son de
    // las fichas de la bomba (RES060_FM, RES09x_FM); la RES080_FM no los pide.
    requisitos.push({
        t: 'Sus firmas',
        d: fm.aero
            ? 'El Anexo A (declaración de las ayudas que haya pedido) y el Convenio de Cesión, en el que acepta que el bono es un aumento patrimonial que tributa en su IRPF y que el ahorro depende del funcionamiento de la bomba de calor. Y la oferta de mantenimiento de 2 años del instalador, aceptándola o no.'
            : 'El Anexo A (declaración de las ayudas que haya pedido) y el Convenio de Cesión.',
    });
    // El documento de la calificación F o G (punto 13) solo lo pide la sustitución
    // (RES060_FM / RES062_FM) en las zonas D y E; las hibridaciones no.
    if (fm.aero && !fm.hibridacion && fm.zonaFria) {
        requisitos.push({
            t: 'Si el certificado sale F o G',
            d: 'En su zona climática, con una calificación F o G hay que firmar que le hemos informado de que, por el aislamiento de la vivienda, la bomba de calor podría rendir menos de lo previsto.',
        });
    }
    requisitos.push({
        t: 'Lo del instalador y los certificados',
        d: fm.reforma && !fm.aero
            ? 'El certificado del director de la obra y la puesta en servicio de la instalación. Lo coordinamos nosotros.'
            : fm.hibridacion
                ? 'El certificado de la instalación, la puesta en servicio, el boletín de baja tensión y el certificado energético posterior registrado. Lo coordinamos nosotros.'
                : 'El certificado de la instalación, la puesta en servicio y el certificado energético posterior registrado (el boletín de baja tensión solo si hay que modificar la instalación eléctrica). Lo coordinamos nosotros.',
    });
    if (vul) {
        const inst = requisitos[requisitos.length - 1];
        inst.t = 'Facturas, instalador y certificados';
        inst.d = `Facturas anteriores al ${fechaEs(diaSiguiente(finFact))} con el número de serie de los equipos. ${inst.d}`;
    }

    const riesgos = [
        'No está garantizado: hay un cupo (el 15 % de la obligación de ahorro de 2026) que se reparte por orden de resolución, y requisitos propios.',
        principal
            ? `Si no entra o no se cumple algún requisito, se tramita por la vía actual con el mismo Convenio y cobra ${fmt(p.actual)} €: no pierde la ayuda.`
            : `Si no entra o no se cumple algún requisito, se tramita por la vía actual con el mismo Convenio y cobra los ${fmt(p.actual)} € de esta propuesta: no pierde la ayuda.`,
        'Se cobra más tarde: no se puede presentar antes del 15 de enero de 2027 y el pago llega cuando se resuelve.',
    ];
    if (p.estimada) {
        riesgos.unshift('La cifra es una estimación: se afina con dos certificados energéticos simulados que hacemos nosotros.');
    }

    // Sin ACS (24/11/2026): las dos cifras con su rótulo y la recomendación de añadirlo.
    const dosAcs = cifrasSinAcs(p);
    const decision = principal && !dosAcs
        ? `Su obra cumple lo que exige esta vía, así que la cifra de esta propuesta es la del factor multiplicador. Antes de presentar el expediente le confirmaremos por qué vía va. Si prefiere cobrar antes, se presenta ya por la vía actual, por ${fmt(p.actual)} €.`
        : dosAcs
        ? `Le recomendamos pedir el presupuesto con el ACS incluido: son unos ${fmt(dosAcs.mas)} € más de bono. Puede aceptar esta propuesta igual y antes de presentar el expediente le confirmaremos por qué vía va. Sin el ACS, se presenta por la vía actual, por ${fmt(p.actual)} €.`
        : `Usted decide. Puede aceptar esta propuesta igual: la obra y casi toda la documentación son las mismas, y antes de presentar el expediente le confirmaremos por qué vía va. Si prefiere cobrar antes, se presenta ya por la vía actual, por ${fmt(p.actual)} €.`;

    return {
        principal,
        titular: `${aprox}${fmt(p.fm)} €`,
        // El titular de la hoja: con la cifra FM dice de qué depende si falta el ACS.
        titularPre: dosAcs ? 'Con el ACS incluido, su bono puede llegar a' : 'Su bono puede llegar a',
        // Las dos tarjetas de cifras (una opción): rótulo y nota de cada una.
        acs: dosAcs,
        // `b` va en negrita y `resto` detrás.
        tarjetaActual: dosAcs
            ? { rotulo: ROTULO_SIN_ACS, b: 'Vía actual: se puede pedir ya.', resto: 'Sin el agua caliente por la aerotermia no se puede pedir el factor multiplicador.' }
            : principal
                ? { rotulo: 'Vía actual', b: 'Si no entra en el cupo', resto: 'o falla algún requisito: se cobra esta cifra. No se suman.' }
                : { rotulo: 'Vía actual', b: 'Se puede pedir ya.', resto: 'Es el importe firme de esta propuesta.' },
        // Alto fijo (medido en 26RES060_OP346, D3): el rótulo largo partía en dos líneas
        // y la hoja pisaba el pie 19 px. En la tarjeta, el corto; el largo, en el resto.
        tarjetaFm: dosAcs
            ? { rotulo: 'Con aerotermo o acumulador de ACS', b: 'Recomendado.', resto: 'Se pide desde el 15/01/2027; estimado y sujeto a cupo.', sinChipFecha: true }
            : principal
                ? { rotulo: 'Con el factor multiplicador', b: 'La cifra de esta propuesta.', resto: 'Estimada y sujeta a cupo: ver los riesgos más abajo.' }
                : { rotulo: 'Con el factor multiplicador', b: 'Estimado', resto: 'y sujeto a cupo: ver los riesgos más abajo.' },
        intro,
        noDoble,
        calendario,
        requisitos,
        riesgos,
        decision,
        // La línea de la fila del bono de la portada, por opción.
        linea: (o) => {
            const a = cifrasSinAcs(o);
            if (principal && !a) return `Por la vía del factor multiplicador: se pide del 15/01/2027 al ${fechaEs(finPres)}, por orden y con cupo. Si no entra o falla algún requisito, va por la vía actual: ${fmt(o.actual)} € (no se suman; ver página 2)`;
            return a
                ? `Esta cifra es sin ACS. ${ROTULO_CON_ACS}, con el factor multiplicador (desde el 15/01/2027): ${fmt(o.fm)} €, ${fmt(a.mas)} € más (ver página 2)`
                : `Con el factor multiplicador, pidiéndolo desde el 15/01/2027: ${o.estimada ? '≈ ' : ''}${fmt(o.fm)} € (ver página 2)`;
        },
    };
}
