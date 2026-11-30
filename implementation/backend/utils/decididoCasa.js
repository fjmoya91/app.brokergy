// Lo que la CASA ya tiene decidido y el contestador contesta sin pasárselo a Fran (26/11/2026).
//
// El contestador escalaba por «PRECIO» o «SIN_DATOS» preguntas que Fran ya había contestado una vez
// (C1113: cuánto cuesta la gestión, decidido el 25/11/2026). Una decisión de Fran entra AQUÍ, en una
// línea, con la fecha y el caso: la leen los dos cerebros (el rápido no la marca «de Fran» y el
// investigador la contesta). Lo que aún no está decidido NO entra. Las cinco primeras las decidió Fran
// el 27/11/2026, y la de las llamadas y la de empezar la obra el 30/11
// (docs/conocimiento/whatsapp/el-contestador-contesta-como-fran.md).
// Las de normativa, IRPF y trámites van en docs/conocimiento/consultas/, no aquí: esto es lo de la
// casa (precios nuestros, cómo trabajamos).
//
// El repo es público: nada de importes de un cliente, nombres, teléfonos ni cuentas.

const DECIDIDO = [
    {
        tema: 'cuánto cuesta la gestión de BROKERGY',
        respuesta: 'son 250 €, a éxito: de inicio no paga nada y se descuentan de la ayuda cuando la vaya a recibir',
        matiz: 'a veces, por una promoción o por colaborar con un instalador, se le descuenta el 100 %, pero no siempre: no lo ofrezcas tú; si pregunta por un descuento o una promoción, eso sí es de Fran ("PRECIO")',
        desde: '2026-11-27', caso: 'C1113 · Fran, 27/11/2026: «hasta nuevo aviso, de momento lo haremos así»',
    },
    {
        tema: 'si nuestra gestión (la tramitación de las ayudas) va incluida en el presupuesto del instalador',
        respuesta: 'no, no va incluida en su presupuesto: es la gestión de BROKERGY, 250 € a éxito que se descuentan de la ayuda',
        desde: '2026-11-27', caso: 'C868, C870',
    },
    {
        tema: 'si hay fecha límite para las facturas de la obra',
        respuesta: 'para aplicar la deducción del IRPF en la declaración que se presenta en 2027 (la del ejercicio 2026), las facturas, a ser posible, antes de que acabe 2026; si no, la deducción va a la declaración que se presenta en 2028 (ejercicio 2027), sin problema',
        matiz: 'eso vale tal cual para la deducción del 60 % (vivienda unifamiliar o edificio completo, prorrogada para obras pagadas hasta el 31/12/2027); la del 20 % y la del 40 % (piso) solo están prorrogadas para obras pagadas hasta el 31/12/2026: si su obra es de esas, dile que lo pague y facture antes de fin de año y pon en "aviso": «fecha de facturas: deducción del 20/40 %, ojo con pasarse a 2027»',
        desde: '2026-11-27', caso: 'C826',
    },
    {
        tema: 'si la factura de la instalación se puede pagar en varias veces',
        respuesta: 'sí, se puede pagar en varias veces',
        desde: '2026-11-27', caso: 'C946',
    },
    {
        tema: 'cómo factura el fabricante (de ventanas u otro) la parte que cobra antes, el 50 %',
        respuesta: 'como una factura de acopio de material, igual que la que hacen algunos instaladores: con un concepto como «acopio de material», «compra de material» o algo similar',
        desde: '2026-11-27', caso: 'C1126, C1175 (26RES080_104)',
    },
    {
        tema: 'quien pide que le llames, si te puede llamar o «dame un toque»',
        respuesta: 'contéstale corto, con tus palabras, que te llame cuando quiera y que si no se lo puedes coger le devuelves tú la llamada (sin fórmula fija y sin decir cuándo); si además pregunta algo que se puede contestar, contéstalo también',
        matiz: 'en "aviso": «quiere hablar por teléfono», para que Fran sepa que le van a llamar o que tiene una llamada que devolver',
        desde: '2026-11-30', caso: 'C1393, C1400 · Fran: «que me llame y, si no le puedo atender, le devuelvo la llamada»',
    },
    {
        tema: 'si puede empezar ya la obra',
        respuesta: 'sí, puede empezar; lo que marca el momento es la factura: hasta que no le avisemos de que el certificado energético inicial está presentado, que no le emitan la factura definitiva; una de anticipo (o de acopio de material) sí se puede. Con el certificado inicial ya REGISTRADO: sí, ya puede empezar y facturar',
        desde: '2026-11-30', caso: 'Fran, 30/11/2026: «la obra la pueden empezar, pero lo que delimita es la factura»; «las facturas de anticipo sí se permiten, lo que no la definitiva»',
    },
];

/** El bloque para el prompt (vacío si no hay nada). Pura. */
function paraPrompt(lista = DECIDIDO) {
    if (!lista.length) return '';
    return [
        'LO QUE LA CASA YA TIENE DECIDIDO (es la respuesta de Fran: contéstalo tú, no es «de Fran» ni «PRECIO»):',
        ...lista.map(x => `· ${x.tema}: ${x.respuesta}${x.matiz ? ` (${x.matiz})` : ''}.`),
    ].join('\n');
}

module.exports = { DECIDIDO, paraPrompt };
