<!-- conocimiento · área: propuesta · las rutas de los enlaces son relativas a la raíz del repo -->

## La cifra principal (FM o vigente) y la NOTA 2 del IRPF en la propuesta (2026-12-01)

**Caso:** 26RES060_OP381 (Madridejos). Fran validó el 01/12/2026 en Claude Design el rediseño de la
portada y de la pantalla de la oportunidad
([prototipo](https://claude.ai/artifact/PW5fhkdrQiMv57GsQvgMdi)). Lo de la pantalla está en
«La oportunidad del EQUIPO, en crema» (área transversal-frontend, `estilo-carta-de-pago…`).

### UNA cifra principal, y la otra en un recuadro

**REGLA — la propuesta lleva UNA cifra principal; con la vía FM elegida es la de la FM, y la vigente va
en un recuadro ámbar con las fechas de la FM. Nunca se suman** (regla 155).

Fuente única: [logic/cifraPrincipal.js](implementation/frontend/src/features/calculator/logic/cifraPrincipal.js).
`cifraPrincipal(result, inputs)` da `'fm'` con `inputs.ruta_fm` (la vía elegida con «Vía de
tramitación», regla 200), sin reforma y con cifra FM; si no, `'vigente'`.
`resultConCifraPrincipal` cambia `result.financials` por los de la FM y guarda los de la vigente en
`financialsVigente`.

Con la FM como principal sale todo de la FM, porque `ProposalModal` pinta con ese `result`:
- la tabla de la portada, con «· vía factor multiplicador» en la fila del bono;
- la cifra protagonista, con el chip negro «Vía factor multiplicador»;
- el neto de la hoja 4;
- el mensaje aparte del envío (`lineaFmPrincipal`, sin emojis ni presentarse);
- los importes SELLADOS en la versión. `importesPropuesta.js` lee `result.financials` y la ruta de la
  versión recibe ese `result`, así que lo sellado es lo impreso (regla 25).

La hoja 2 y su aviso siguen comparando con la vigente: parten de `resultBase`, el `result` de antes del
cambio.

El recuadro (`recuadroFmPrincipal`):
- título: «Por la vía del factor multiplicador: se solicita del 15 de enero al 31 de diciembre de 2027»
  (en comunidades, hasta el 28/02/2028);
- un párrafo sobre la ficha y el cupo, que remite a la página 2;
- otro: «Si al final no se cumple algún requisito o se agota el cupo, el expediente va por la vía
  vigente: X € de bono y la inversión neta final quedaría en Y €. No se suman: es una cifra u otra».

Con «Precio CAE y ahorro» encendido, el recuadro lleva también el ahorro y el precio de la vigente.
Sin coste de obra, no lleva la inversión neta.

**Provisional:** quién decide la cifra principal. Hoy es la vía elegida a mano (`ruta_fm`). El
prototipo propone que la decida sola «lo aportado» (la inercia del fabricante, que la bomba cubra toda
la calefacción…), con «Automática · Vigente · FM» para forzarla. Esa lógica es de la sesión de la
OP381 y está pendiente de decidir con Fran. Hasta entonces, la cifra principal y la vía de tramitación
son la MISMA cosa, y la pantalla lo dice: «Al aceptar, se tramita por… (sigue a la cifra principal)».

### La letra pequeña del IRPF pasa a ser la NOTA 2

**REGLA — en toda propuesta de un particular residencial con bono, la letra pequeña del IRPF es la
NOTA 2 de la portada, y la fila que toca la cita.**

Sustituye al «(*)» del 30/11/2026. Fuente:
[logic/notaIrpfBono.js](implementation/frontend/src/features/calculator/logic/notaIrpfBono.js).

- **IRPF sin descontar** (lo normal): bajo «Bono Energético CAE», en ámbar, «Tributa en su IRPF como
  ganancia patrimonial · no está descontado (nota 2)» (`filaBonoIrpf`).
- **IRPF descontado** (`aplicarIrpfCae`): bajo «Impuestos aplicables…», «19 % en la base del ahorro,
  como ganancia patrimonial (nota 2)», o «19 % y 21 %» con un bono de más de 6.000 €
  (`filaImpuestoIrpf`).
- **La nota 2** dice que tributa en el IRPF del titular como ganancia patrimonial, en la base del ahorro
  (19 % hasta 6.000 €; 21 % de 6.000 € a 50.000 €), en la renta del año del cobro. Sin descontar, da
  la cifra estimada («con este importe, el impuesto estimado sería de unos X €»). Descontada, dice que
  ya figura en la tabla. Siempre termina con «No es una subvención: no reduce la deducción del IRPF
  por la obra».

Empresa, terciario o bono de 0 €: ni nota ni fila, como antes.

### El aviso del IRPF junto al neto de la hoja 4

En la hoja 4, la nota del «Importe CAE neto que recibirá el cliente» añade: «Es la cifra que cobra:
después tributa en su IRPF como ganancia patrimonial (nota 2 de la portada).» Con la FM como principal,
el rótulo lleva «(vía factor multiplicador)».

### Lo medido

Medido el 01/12/2026 en la vista previa (banco `alta-partner-prueba.html?vista=propuesta`: unifamiliar
D3, 15.000 €, cálculo de la app). Es el margen hasta el pie, con la misma cuenta de
`revisar_portadas_propuestas.js`; «c» es la portada en compacto. Ninguna variante necesitó zoom.

| Variante | Portada | Hoja 4 (neto) |
|---|---|---|
| Vigente, sin precio | 46 px | 151 px |
| Vigente, precio e IRPF descontado | 24 px | 151 px |
| FM principal y precio | 25 px c | 151 px |
| FM principal, precio e IRPF descontado | 25 px c | 151 px |
| Sin coste de obra, sin FM | 43 px | 151 px |

Las cuentas cuadran (regla 156). Con la FM principal e IRPF descontado:
15.000 − 2.963 + 563 + 250 − 9.000 = 3.850 €. El recuadro da la vigente aparte: 1.519 € de bono,
inversión neta 5.020 €.

Tras tocarlo: `node implementation/backend/scripts/test_fm_propuesta.mjs`, `test_cifras_propuesta.mjs`
y `test_importes_propuesta.js`. Después, medir la portada en el banco (`&ruta=fm&precio=1&irpf=1` es
la más llena).
