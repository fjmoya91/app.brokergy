// La hoja del FACTOR MULTIPLICADOR de la propuesta (calculator/logic/fmPropuesta.js)
// y el párrafo del mensaje (avisoFc.js) en RES060, RES09x y RES080.
// node implementation/backend/scripts/test_fm_propuesta.mjs
import { fmPropuesta, textosHojaFm, fichaVigenteDe, cifrasSinAcs, ROTULO_SIN_ACS, ROTULO_CON_ACS } from '../../frontend/src/features/calculator/logic/fmPropuesta.js';
import { estadoFc, lineaFactorCorreccion } from '../../frontend/src/features/calculator/logic/avisoFc.js';
import { esVulnerableFm } from '../../frontend/src/features/calculator/logic/viaFm.js';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);

let fallos = 0;
const ok = (c, m) => { console.log(`${c ? '✓' : '✗'} ${m}`); if (!c) fallos++; };

const fm060 = { ficha: 'RES060_FM', cae: 50000, elegible: true, avisos: [] };
const fm093 = { ficha: 'RES093_FM', cae: 56220, elegible: true, avisos: [] };
const fm080 = { ficha: 'RES080_FM', cae: 90000, elegible: true, estimada: true, avisos: [] };
const aero = (fc) => ({ res060fc: fc, financials: { caeBonus: 3603 }, financialsRes060FC: { caeBonus: 6184 } });
const reforma = { res080fm: fm080, financialsRes080: { caeBonus: 8000 }, financialsRes080FM: { caeBonus: 11500 } };

// 1) Aerotermia sola (RES060): una opción, la de la RES060_FM.
let d = fmPropuesta(aero(fm060), { tipo: 'unifamiliar', zona: 'C3' });
ok(d.procede && d.opciones.length === 1 && d.principal.ficha === 'RES060_FM', 'RES060: una opción con la RES060_FM');
ok(d.principal.actual === 3603 && d.principal.fm === 6184 && d.principal.extra === 2581, 'RES060: 3.603 → 6.184 (+2.581)');
let t = textosHojaFm(d);
ok(t.titular === '6.184 €', 'titular con la cifra FM');
ok(t.calendario.length === 5 && t.calendario[1].cuando === '15/01/2027', 'calendario: se pide desde el 15/01/2027');
ok(t.calendario[2].cuando === 'Antes del 01/12/2027', 'facturas antes del 01/12/2027');
ok(!t.requisitos.some((r) => /F o G/.test(r.t)), 'zona C: sin el aviso F/G');
ok(t.riesgos.some((r) => /3\.603 €/.test(r)) && /3\.603 €/.test(t.decision), 'la cifra firme se repite en riesgos y decisión');
ok(/página 2/.test(t.linea(d.principal)), 'línea de la portada remite a la página 2');

// 2) Hibridación en D (RES093): la RES093_FM, requisito en paralelo y F/G.
d = fmPropuesta(aero(fm093), { tipo: 'unifamiliar', zona: 'D3' });
t = textosHojaFm(d);
ok(d.hibridacion && d.principal.fichaVigente === 'RES093', 'RES093: hibridación, vigente RES093');
ok(t.requisitos.some((r) => /paralelo/.test(r.t)) && !t.requisitos.some((r) => /F o G/.test(r.t)), 'RES093 en D: paralelo y SIN el documento F/G');
ok(t.requisitos.some((r) => /boletín de baja tensión y/.test(r.d)), 'RES093: el boletín de BT, sin condición');
ok(textosHojaFm(fmPropuesta(aero(fm060), { tipo: 'unifamiliar', zona: 'D3' })).requisitos.some((r) => /F o G/.test(r.t)), 'RES060 en D: con el documento F/G');

// 3) Solo reforma (RES080): la RES080_FM, estimada, nunca la RES060_FM.
const soloRef = { isReforma: true, comparativaReforma: false, tipo: 'unifamiliar', zona: 'D2' };
d = fmPropuesta({ ...reforma, ...aero(fm060) }, soloRef);
ok(d.opciones.length === 1 && d.principal.ficha === 'RES080_FM', 'solo reforma: RES080_FM, sin la RES060_FM');
t = textosHojaFm(d);
ok(t.titular === 'unos 11.500 €' && /simulados/.test(t.riesgos[0]), 'RES080 estimada: «unos» y el riesgo lo dice');
ok(t.requisitos.some((r) => /cuatro certificados/.test(r.d)) && !t.requisitos.some((r) => /F o G/.test(r.t)), 'RES080: cuatro CEE; F/G solo con aerotermia');
ok(!t.requisitos.some((r) => /IRPF|mantenimiento/.test(r.d)), 'RES080: sin cláusula del IRPF ni oferta de mantenimiento');
const e080 = estadoFc({ ...reforma }, soloRef);
ok(e080.procede && e080.ficha === 'RES080_FM' && e080.estimada, 'estadoFc de una solo reforma: RES080_FM');
const msg = lineaFactorCorreccion({ ...e080, actual: e080.actual, fc: e080.fc });
ok(/de la reforma/.test(msg) && /estimación/.test(msg) && /rehabilitación/.test(msg), 'el mensaje habla de la reforma y de la estimación');

// 4) Comparativa aerotermia + reforma: las dos opciones, principal la mayor.
d = fmPropuesta({ ...reforma, ...aero(fm060) }, { isReforma: true, tipo: 'piso', zona: 'C2' });
ok(d.opciones.length === 2 && d.principal.clave === 'reforma', 'dos opciones: aerotermia y reforma; principal la mayor');
ok(d.opciones[0].titulo === 'Opción 1: Aerotermia', 'con su título');

// 5) No sube o lo impide algo: no hay hoja.
d = fmPropuesta({ res060fc: fm060, financials: { caeBonus: 7000 }, financialsRes060FC: { caeBonus: 6184 } }, {});
ok(!d.procede && /NO sube/.test(d.motivo) && textosHojaFm(d) === null, 'si el FM no sube: sin hoja y con motivo');
const bloq = { ...fm060, elegible: false, avisos: [{ tono: 'bloquea', texto: 'Caldera de biomasa' }] };
ok(!fmPropuesta(aero(bloq), {}).procede, 'si algo lo impide: sin hoja');
// Terciario (TER100/TER173, 26TER100_OP389, 10/11/2026): nada del FM, aunque haya cifra
// guardada y salga mayor (propuesta cargada de la BD con un `res060fc` antiguo).
const ter = fmPropuesta(aero(fm060), { sector: 'terciario', tipo: 'unifamiliar', zona: 'C3' });
ok(!ter.procede && /terciario/.test(ter.motivo) && textosHojaFm(ter) === null, 'terciario: sin hoja ni línea del FM');
ok(!estadoFc(aero(fm060), { sector: 'TERCIARIO' }).procede, 'terciario: sin párrafo FM en el mensaje (también en mayúsculas)');
{
    const { contextoCalderaFc, calculateRes060FM } = await import('../../frontend/src/features/calculator/logic/res060fc.js');
    const ctx = contextoCalderaFc({ sector: 'terciario', boilerId: 'oil_85_97' });
    ok(ctx.terciario === true && contextoCalderaFc({ boilerId: 'oil_85_97' }).terciario === false, 'contexto: marca el terciario');
    const r = calculateRes060FM({ provinciaCode: '13', anio: 1990, tipo: 'unifamiliar', zona: 'D3', superficie: 120, boilerEff: 0.85, boilerId: 'oil_85_97', scopHeating: 3.2, scopAcs: 3, changeAcs: true, qCalefaccion: 12000, contexto: ctx });
    ok(r && r.elegible === false && r.avisos.some((a) => a.tono === 'bloquea' && /TERCIARIO/.test(a.texto)), 'motor: terciario bloquea el FM');
}
ok(fichaVigenteDe('RES091_FM') === 'RES093' && fichaVigenteDe('RES080_FM') === 'RES080', 'ficha vigente de cada FM');

// 6) Consumidor vulnerable (09/11/2026): ficha -S, × 1,5, tarjeta y cifra sin acreditarlo.
const bonoLuz = (fn) => ({ bono_social: { respuesta: 'electrico', tipo: 'vulnerable', familia_numerosa: fn } });
ok(esVulnerableFm({ confirmacion_cliente: bonoLuz(false) }) === true, 'vulnerable: bono de la luz y no familia numerosa, declarado al aceptar');
ok(esVulnerableFm({ confirmacion_cliente: bonoLuz(true) }) === false, 'familia numerosa con el bono de vulnerable: NO (falta la renta)');
ok(esVulnerableFm({ vulnerable: false, confirmacion_cliente: bonoLuz(false) }) === false, 'el «No» del equipo manda sobre lo declarado');
ok(esVulnerableFm({ vulnerable: true }) === true && esVulnerableFm({}) === false, 'el «Sí» del equipo basta; sin nada, no');
const fm060S = { ficha: 'RES060_FM-S', cae: 75000, elegible: true, avisos: [] };
const aeroS = { res060fc: fm060S, financials: { caeBonus: 3603 }, financialsRes060FC: { caeBonus: 7500, finalPriceClient: 100, isParticular: true, legalizationCost: 0 } };
const eS = estadoFc(aeroS, {});
ok(eS.procede && eS.vulnerable === true, 'estadoFc: la ficha -S es vulnerable');
d = fmPropuesta(aeroS, { tipo: 'unifamiliar', zona: 'D3' });
t = textosHojaFm(d);
ok(d.vulnerable && d.principal.sinVulnerable === 5000, 'sin acreditarlo: 75.000 / 1,5 kWh a 100 €/MWh = 5.000 €');
ok(/por 3 la cifra actual/.test(t.noDoble) && /por 3/.test(t.noDoble), 'unifamiliar vulnerable: «por 3» y la intro lo dice');
ok(t.requisitos.some((r) => /vulnerable/.test(r.t) && /Anexo B/.test(r.d) && /unos 5\.000 €/.test(r.d)), 'tarjeta del consumidor vulnerable con la cifra sin acreditarlo');
ok(!textosHojaFm(fmPropuesta(aero(fm060), { zona: 'D3' })).requisitos.some((r) => /vulnerable/.test(r.t)), 'sin vulnerable: sin tarjeta');
const mS = lineaFactorCorreccion({ ...eS, hoja: true });
ok(/1,5 de consumidor vulnerable/.test(mS) && /página 2/.test(mS), 'mensaje: dice el × 1,5 y remite a la página 2');
ok(!/vulnerable|página 2/.test(lineaFactorCorreccion({ actual: 1000, fc: 4000 })), 'sin vulnerable ni hoja: el párrafo de siempre');

// 8) SIN ACS (Fran, 24/11/2026): dos cifras rotuladas y la recomendación de añadirlo;
//    con ACS, una sola como siempre. Y `via_fm` las guarda para el contestador.
const fmSinAcs = { ...fm060, acsSupuesto: true };
d = fmPropuesta({ res060fc: fmSinAcs, financials: { caeBonus: 3000 }, financialsRes060FC: { caeBonus: 6500 } }, { tipo: 'unifamiliar', zona: 'C3' });
t = textosHojaFm(d);
ok(d.sinAcs && d.principal.sinAcs, 'sin ACS: la opción lo marca');
ok(cifrasSinAcs(d.principal)?.mas === 3500 && cifrasSinAcs(d.principal).vecesTxt === 'más del doble', 'sin ACS: 3.000 → 6.500, 3.500 € más, más del doble');
ok(t.tarjetaActual.rotulo === ROTULO_SIN_ACS && /aerotermo o acumulador de ACS/.test(t.tarjetaFm.rotulo) && /Recomendado/.test(t.tarjetaFm.b), 'sin ACS: las dos tarjetas rotuladas y la de ACS recomendada');
ok(/Con el ACS incluido/.test(t.titularPre) && /recomendamos/.test(t.decision) && /3\.500 €/.test(t.decision), 'sin ACS: titular y decisión recomiendan el ACS');
ok(/sin ACS/.test(t.linea(d.principal)) && /3\.500 € más/.test(t.linea(d.principal)), 'sin ACS: la línea de la portada da las dos');
ok(t.requisitos.some((r) => /aerotermo o un acumulador de ACS/.test(r.d)), 'sin ACS: el requisito dice qué añadir');
const mAcs = lineaFactorCorreccion({ ...estadoFc({ res060fc: fmSinAcs, financials: { caeBonus: 3000 }, financialsRes060FC: { caeBonus: 6500 } }, {}), tuteo: false });
ok(/Tal como viene el presupuesto, sin ACS: \*3\.000 €\*/.test(mAcs) && /acumulador de ACS: unos \*6\.500 €\* \(\*3\.500 € más\*, más del doble\)/.test(mAcs), 'mensaje sin ACS: las dos cifras');
ok(/Os recomendamos darle al cliente el presupuesto con el ACS incluido/.test(mAcs), 'mensaje al instalador: recomienda darlo con ACS');
ok(/El importe firme de esta propuesta es el de \*3\.000 €\*/.test(mAcs), 'mensaje sin ACS: la firme sigue siendo la de sin ACS');
// Con ACS: una sola cifra, sin rótulos de ACS.
d = fmPropuesta(aero(fm060), { tipo: 'unifamiliar', zona: 'C3' });
t = textosHojaFm(d);
ok(!d.sinAcs && !t.acs && t.tarjetaActual.rotulo === 'Vía actual' && t.titularPre === 'Su bono puede llegar a', 'con ACS: una cifra, como siempre');
ok(!/ACS: \*/.test(lineaFactorCorreccion({ actual: 3603, fc: 6184 })), 'con ACS: el mensaje de siempre');
// via_fm v5: las cifras sin/con ACS, solo sin ACS y elegible.
const { resumenViaFm } = await import('../../frontend/src/features/calculator/logic/viaFm.js');
const { FM_NORMATIVA } = await import('../../frontend/src/features/calculator/logic/res060fc.js');
const resAcs = { res060fc: { ...fmSinAcs, normativa: FM_NORMATIVA }, savings: { savingsKwh: 30000 }, financials: { caeBonus: 3000 }, financialsRes060FC: { caeBonus: 6500 } };
const v = resumenViaFm(resAcs, { caePriceClient: 100 }, { hoy: '2026-11-24' });
ok(v.v === 5 && v.acs === 'supuesto' && v.sin_acs_eur === 3000 && v.con_acs_eur === 6500 && v.acs_mas_eur === 3500 && v.acs_veces === 2.17, 'via_fm v5: sin_acs_eur, con_acs_eur, acs_mas_eur, acs_veces');
const vCon = resumenViaFm({ ...resAcs, res060fc: { ...fm060, normativa: FM_NORMATIVA } }, { caePriceClient: 100 }, { hoy: '2026-11-24' });
ok(!('acs_mas_eur' in vCon), 'via_fm con ACS: sin esos campos');
const vBloq = resumenViaFm({ ...resAcs, res060fc: { ...fmSinAcs, normativa: FM_NORMATIVA, elegible: false, avisos: [{ tono: 'bloquea', texto: 'sólido' }] } }, {}, { hoy: '2026-11-24' });
ok(!('acs_mas_eur' in vBloq), 'via_fm no elegible: sin esos campos');

// 7) La siembra del expediente con el conmutador de la oportunidad.
const { semillaBonoSocial } = require('../services/expedienteService.js');
const sOp = await semillaBonoSocial(null, 'RES060', { vulnerableOp: true });
ok(sOp.via_fm?.vulnerable === true && /equipo/.test(sOp.via_fm.por), 'el Sí de la oportunidad siembra vulnerable en el expediente');
const sNo = await semillaBonoSocial(bonoLuz(false), 'RES060', { vulnerableOp: false });
ok(!sNo.via_fm && sNo.subvenciones?.bono_social, 'el No de la oportunidad no siembra el × 1,5 (el Anexo I sí)');
ok(!(await semillaBonoSocial(null, 'RES080', { vulnerableOp: true })).via_fm, 'RES080: nunca -S');

// 8) Sin ACS, la propuesta lo avisa (30/11/2026: «sin ACS no hay FM», Marwen) — sin nombrar el FM.
const { acsFaltaParaFm, NOTA_ACS_SIN_FM, lineaAcsSinFm } = await import('../../frontend/src/features/calculator/logic/fmPropuesta.js');
ok(acsFaltaParaFm({ procede: true, acs: 'supuesto' }) && acsFaltaParaFm({ procede: true, acs: 'sin_scop' }), 'sin ACS en el presupuesto (supuesto / sin SCOP) → se avisa');
ok(!acsFaltaParaFm({ procede: true, acs: null }) && !acsFaltaParaFm({ procede: false, acs: 'supuesto' }) && !acsFaltaParaFm(null), 'con ACS, o sin FM que ofrecer, no');
const textosAcs = [NOTA_ACS_SIN_FM, lineaAcsSinFm({ tuteo: true }), lineaAcsSinFm({ tuteo: false })];
ok(textosAcs.every((s) => /aerotermo/.test(s) && /misma bomba/.test(s) && /podría ser mayor/.test(s)), 'el aviso dice lo de Fran: aerotermo o la misma bomba → la ayuda podría ser mayor');
ok(textosAcs.every((s) => !/multiplicador|15\/01\/2027|\d+[.,]?\d* ?€/i.test(s)), 'sin nombrar el FM, su fecha ni cifras («Factor M.» apagado = como si no existiese)');
ok(textosAcs.every((s) => !/\p{Extended_Pictographic}/u.test(s)), 'sin emojis');

// 9) La letra pequeña del IRPF del bono, en todas las propuestas de particular (30/11/2026).
const { notaIrpfBono } = await import('../../frontend/src/features/calculator/logic/notaIrpfBono.js');
const part = (caeBonus, irpfCaeAmount = 0) => ({ isParticular: true, caeBonus, irpfCaeAmount });
let n = notaIrpfBono({ opciones: [{ fin: part(3200) }] });
ok(n && !n.enTabla && /ganancia patrimonial/.test(n.texto) && /unos 608 €/.test(n.texto) && /con este importe/.test(n.texto) && /No está descontado/.test(n.texto) && /No es una subvención/.test(n.texto), 'toggle apagado: 3.200 € → «unos 608 €»');
n = notaIrpfBono({ opciones: [{ fin: part(9000), nombre: 'opción 1' }, { fin: part(8000), nombre: 'opción 2' }] });
ok(n && /unos 1\.770 € en la opción 1 y unos 1\.560 € en la opción 2/.test(n.texto) && /con estos importes/.test(n.texto), 'dos opciones: una cifra por opción');
n = notaIrpfBono({ opciones: [{ fin: part(3200, 608) }] });
ok(n?.enTabla && /ya figura en la tabla/.test(n.texto) && !/608/.test(n.texto), 'toggle encendido: la cifra va en la tabla y la nota solo lo dice');
ok(notaIrpfBono({ opciones: [{ fin: { isParticular: false, caeBonus: 5000 } }] }) === null, 'empresa: sin nota');
ok(notaIrpfBono({ opciones: [{ fin: part(5000) }], terciario: true }) === null, 'terciario: sin nota');
ok(notaIrpfBono({ opciones: [{ fin: part(0) }] }) === null, 'bono 0: sin nota');

// Nota 2 del IRPF (rediseño, 01/12/2026): la fila del bono y la de impuestos la citan.
const nIrpf = await import('../../frontend/src/features/calculator/logic/notaIrpfBono.js');
ok(nIrpf.filaBonoIrpf(2) === 'Tributa en su IRPF como ganancia patrimonial · no está descontado (nota 2)', 'fila del bono: cita la nota 2');
ok(/^19 % en la base/.test(nIrpf.filaImpuestoIrpf({ caeBonus: 3000 }, 2)) && /^19 % y 21 %/.test(nIrpf.filaImpuestoIrpf({ caeBonus: 9000 }, 2)), 'fila de impuestos: 19 % (y 21 % por encima de 6.000 €)');

// «Precio CAE y ahorro» (regla 251, 26RES060_OP381): las dos vías con su ahorro y su €/MWh.
{
    const { precioCae } = await import('../../frontend/src/features/calculator/logic/avisoFc.js');
    const a = precioCae({ savingsMwh: 20.1512, finalPriceClient: 100 });
    const f = precioCae({ savingsMwh: 47.481, finalPriceClient: 112.5, isParticular: false, includeIVA: true });
    ok(a.mwh === '20,15 MWh' && a.precio === '100 €/MWh', 'precioCae: MWh a 2 decimales y precio entero');
    ok(f.precio === '112,50 €/MWh + IVA', 'precioCae: decimales e IVA de empresa');
    ok(precioCae({ savingsMwh: 0 }) === null, 'precioCae: sin ahorro, nada');
    const m = lineaFactorCorreccion({ actual: 2015, fc: 5318, precios: { actual: a, fm: f } });
    ok(/vía actual, un ahorro de \*20,15 MWh\* a \*100 €\/MWh\*; con el factor multiplicador, \*47,48 MWh\*/.test(m), 'mensaje FM con las dos vías en cifras');
    ok(!/En cifras/.test(lineaFactorCorreccion({ actual: 2015, fc: 5318 })), 'sin precios: el mensaje de siempre');
}

// La FM como cifra PRINCIPAL (Fran, 01/12/2026, OP381).
{
    const { fmEsPrincipal } = await import('../../frontend/src/features/calculator/logic/fmPropuesta.js');
    const op = (x = {}) => ({ clave: 'aero', actual: 2015, fm: 5318, sinAcs: false, estimada: false, vulnerable: false, ...x });
    const fm = (...o) => ({ procede: o.length > 0, opciones: o, principal: o[0] });
    ok(fmEsPrincipal(fm(op()))?.fm === 5318, 'principal: una opción que cumple → la FM');
    ok(fmEsPrincipal(fm(op({ sinAcs: true }))) === null, 'principal: sin ACS → la vigente');
    ok(fmEsPrincipal(fm(op({ estimada: true }))) === null, 'principal: cifra estimada → la vigente');
    ok(fmEsPrincipal(fm(op({ vulnerable: true }))) === null, 'principal: vulnerable sin acreditar → la vigente');
    ok(fmEsPrincipal(fm(op(), op({ clave: 'reforma' }))) === null, 'principal: dos opciones → la vigente');
    ok(fmEsPrincipal(fm(op()), { via_principal: 'vigente' }) === null, 'principal: forzada a vigente');
    ok(fmEsPrincipal(fm(op({ sinAcs: true })), { via_principal: 'fm' })?.fm === 5318, 'principal: forzada a FM');
    // Solo cambiando una caldera de gasóleo o gas (Fran, 02/12/2026).
    ok(fmEsPrincipal(fm(op()), { boilerId: 'electric' }) === null, 'principal: caldera eléctrica → la vigente');
    ok(fmEsPrincipal(fm(op()), { boilerHeatingType: 'Electricidad' }) === null, 'principal: calefacción eléctrica (tipo) → la vigente');
    ok(fmEsPrincipal(fm(op()), { boilerId: 'sin_calefaccion' }) === null, 'principal: sin caldera → la vigente');
    ok(fmEsPrincipal(fm(op()), { boilerHeatingType: 'Biomasa' }) === null, 'principal: biomasa → la vigente');
    ok(fmEsPrincipal(fm(op()), { boilerHeatingType: 'Gasóleo' })?.fm === 5318, 'principal: gasóleo con ACS → la FM');
    ok(fmEsPrincipal(fm(op()), { boilerHeatingType: 'Gas Natural' })?.fm === 5318, 'principal: gas con ACS → la FM');
    ok(fmEsPrincipal(fm(op({ clave: 'reforma' })), { boilerId: 'electric' })?.fm === 5318, 'principal: RES080_FM no mira la caldera');
    ok(fmEsPrincipal(fm(op()), { boilerId: 'electric', via_principal: 'fm' })?.fm === 5318, 'principal: eléctrica forzada a FM');
    const t = textosHojaFm(fm(op()), { principal: true });
    ok(/La cifra de esta propuesta/.test(t.tarjetaFm.b) && /Si no entra/.test(t.tarjetaActual.b), 'hoja 2: las tarjetas dicen cuál es la cifra');
    ok(/va por la vía actual: 2\.015 €/.test(t.linea(op())), 'portada: la vigente en pequeño bajo la FM');
    const m = lineaFactorCorreccion({ actual: 2015, fc: 5318, principal: true });
    ok(/Por qué tu bono es de 5\.318 €/.test(m) && /cobras \*2\.015 €\*\. No se suman/.test(m) && !/importe firme/.test(m), 'mensaje FM principal: por qué y la otra cifra');

    // Al cliente final, la versión CORTA (Fran, 01/12/2026, OP381): lo que nos cubre, sin el resto.
    const precios = { actual: { mwh: '20,15 MWh', precio: '100 €/MWh' }, fm: { mwh: '47,48 MWh', precio: '112 €/MWh' } };
    const b = lineaFactorCorreccion({ actual: 2015, fc: 5318, principal: true, breve: true, hoja: true, precios });
    ok(/Tu bono de 5\.318 €, por la vía del factor multiplicador/.test(b) && /47,48 MWh\* a \*112 €\/MWh/.test(b), 'breve: la cifra FM y su precio');
    ok(/no está garantizada/.test(b) && /cobras \*2\.015 €\* \(20,15 MWh a 100 €\/MWh\)/.test(b) && /no se suman/.test(b), 'breve: sin garantía, la vigente y que no se suman');
    ok(/15 de enero de 2027/.test(b) && /1 de diciembre de 2027/.test(b) && /vivienda habitual/.test(b), 'breve: calendario, facturas y vivienda habitual');
    ok(!/tributa/.test(b), 'breve con la hoja 2: lo del IRPF ya va en «Sus firmas»');
    const sinHoja = lineaFactorCorreccion({ actual: 2015, fc: 5318, principal: true, breve: true, hoja: false });
    ok(/tributa en tu IRPF/.test(sinHoja) && /cómo funcione la bomba de calor/.test(sinHoja), 'breve sin la hoja 2: lo que firma en el Convenio');
    ok(!/22 de marzo/.test(b) && b.length < m.length + 200, 'breve: sin las actuaciones desde el 22/03');
    ok(lineaFactorCorreccion({ actual: 2015, fc: 5318, principal: false, breve: true }) === lineaFactorCorreccion({ actual: 2015, fc: 5318 }), 'breve solo con la FM principal');
}

// 8) El CEE que APORTÓ el cliente (Fran, 01/12/2026, OP381): en vez de «de presentar el
//    CEE nos encargamos nosotros», se le nombra el suyo.
{
    const { ceeAportadoUsado, lineaAvisoCeeInicial } = await import('../../frontend/src/features/calculator/logic/avisoCeeInicial.js');
    const cee = { source: 'ocr', fecha_certificado: '2026-10-06' };
    ok(ceeAportadoUsado({ cee_previo: cee, demandMode: 'manual' })?.fecha === '06/10/2026', 'CEE aportado y usado: su fecha');
    ok(ceeAportadoUsado({ cee_previo: cee, demandMode: 'estimated' }) === null, 'CEE aportado en comparativa: el aviso de siempre');
    ok(ceeAportadoUsado({ cee_previo: { ...cee, origen: 'brokergy' }, demandMode: 'manual' }) === null, 'CEE propio: el aviso de siempre');
    ok(ceeAportadoUsado({}) === null, 'sin CEE: el aviso de siempre');
    const c = lineaAvisoCeeInicial({ tuteo: true, ceeAportado: { fecha: '06/10/2026' } });
    ok(/el que nos has aportado, de fecha 06\/10\/2026/.test(c) && !/nos encargamos nosotros/.test(c), 'cliente: nombra su CEE, sin «nos encargamos»');
    ok(/aportó el cliente/.test(lineaAvisoCeeInicial({ tuteo: false, ceeAportado: { fecha: null } })), 'instalador: el CEE que aportó el cliente');
    ok(/nos encargamos nosotros/.test(lineaAvisoCeeInicial({ tuteo: true })), 'sin CEE aportado: el aviso de siempre');

    // Regla 256: el backend (aceptación, checklist) decide lo MISMO que la propuesta.
    const { ceeAportadoDe } = require('../utils/ceeAportado.js');
    const casos = [
        { cee_previo: cee, demandMode: 'manual' },
        { cee_previo: cee, demandMode: 'estimated' },
        { cee_previo: { ...cee, origen: 'brokergy' }, demandMode: 'manual' },
        { cee_previo: { source: 'ocr' } },
        {},
        { cee_previo: cee, demandMode: 'estimated', cee_aportado_valido: true },
        { cee_previo: cee, demandMode: 'manual', cee_aportado_valido: false },
        { cee_aportado_valido: true },
    ];
    ok(casos.every((inputs) => JSON.stringify(ceeAportadoDe({ inputs })) === JSON.stringify(ceeAportadoUsado(inputs))),
        'backend y propuesta: mismo criterio de CEE aportado (8 casos)');
    ok(ceeAportadoUsado({ cee_previo: cee, demandMode: 'estimated', cee_aportado_valido: true })?.fecha === '06/10/2026', 'casilla «CEE válido» marcada: manda aunque sea comparativa');
    ok(ceeAportadoUsado({ cee_previo: cee, demandMode: 'manual', cee_aportado_valido: false }) === null, 'casilla «CEE válido» desmarcada: se hace uno nuevo');
    ok(ceeAportadoDe({ inputs: { cee_previo: cee, demandMode: 'manual', cee_aportado_valido: false }, cee_decision: 'usar_cee_aportado' }) === null, 'la casilla manda sobre cee_decision');
    ok(ceeAportadoDe({ inputs: { cee_previo: cee, demandMode: 'estimated' }, cee_decision: 'usar_cee_aportado' })?.fecha === '06/10/2026', 'decisión explícita «usar»: manda');
    ok(ceeAportadoDe({ inputs: { cee_previo: cee, demandMode: 'manual' }, cee_decision: 'calcular_cee_nuevo' }) === null, 'decisión explícita «nuevo»: manda');

    // El acuse con el CEE aportado: ni fachadas ni vídeo, sí registro/XML/etiqueta.
    const em = require('../services/emailService.js');
    const ac = em.documentacionCeeAportadoTexto(true, { hay: true, esCaldera: true });
    ok(/registro/.test(ac.ahora) && /\.xml/.test(ac.ahora) && /etiqueta/.test(ac.ahora), 'acuse: registro, .xml y etiqueta del inicial');
    ok(!/fachada|vídeo|video/i.test(ac.ahora + ac.despues), 'acuse: sin fachadas ni vídeo');
    ok(/CEE final/.test(ac.despues) && /placa/.test(ac.despues), 'acuse: al terminar, el CEE final y las placas');
    ok(/de fecha 06\/10\/2026/.test(em.introCeeAportado(true, { fecha: '06/10/2026' })), 'acuse: nombra la fecha de su CEE');

    // Y la lista del enlace: fuera el material de captación, dentro lo del expediente.
    const ru = require('../services/reformaUploadService.js');
    const dcAp = { estado: 'ACEPTADA', inputs: { cee_previo: cee, demandMode: 'manual' } };
    const sl = ru.buildDocChecklist(dcAp);
    const k = (key) => sl.find((s) => s.key === key);
    ok(!k('FOTO_FACHADA_PRINCIPAL') && !k('VIDEO_VIVIENDA') && !k('DOC_PLANOS') && !k('FOTO_PATIOS_INTERIORES'), 'checklist: sin fachadas, patios, vídeo ni planos');
    ok(k('DOC_CEE_EXISTENTE')?.required && k('DOC_CEE_EXISTENTE')?.destino === 'EXPEDIENTE', 'checklist: el CEE inicial, obligatorio y del expediente');
    ok(k('DOC_CEE_POSTERIOR')?.required && !k('DOC_CEE_POSTERIOR')?.prescindible, 'checklist: el CEE final, obligatorio');
    const slRegistrado = ru.buildDocChecklist({ ...dcAp, cee_inicial_registrado: true });
    ok(slRegistrado.some((s) => s.key === 'DOC_CEE_EXISTENTE'), 'checklist: registrado, el CEE aportado sigue (se pide su registro)');
    const slExpNo = ru.buildDocChecklist({ ...dcAp, alcance: { cee_aportado: false } });
    ok(slExpNo.some((s) => s.key === 'FOTO_FACHADA_PRINCIPAL'), 'checklist: si el expediente dice que no, manda el expediente');
    ok(ru.buildDocChecklist({ estado: 'ACEPTADA', inputs: {} }).some((s) => s.key === 'FOTO_FACHADA_PRINCIPAL'), 'checklist: sin CEE aportado, lo de siempre');
}

console.log(fallos ? `\n${fallos} fallo(s)` : '\n✓ todo correcto');
process.exit(fallos ? 1 : 0);
