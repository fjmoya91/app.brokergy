<!-- conocimiento · área: propuesta · las rutas de los enlaces son relativas a la raíz del repo -->

## La NOTA 2 del IRPF en la propuesta (2026-12-01)

**Caso:** 26RES060_OP381 (Madridejos). Fran validó el 01/12/2026 en Claude Design la v2 del rediseño
([prototipo](https://claude.ai/artifact/PW5fhkdrQiMv57GsQvgMdi)): el PDF se queda como estaba, con tres
añadidos. Son la FM sí/no, el precio pagado sí/no y que el bono TRIBUTA en el IRPF. Lo de la pantalla
está en «La oportunidad del EQUIPO, en crema» (área transversal-frontend, `estilo-carta-de-pago…`).

**La cifra principal (FM o vigente) NO es de este documento.** La decide `fmEsPrincipal` (regla 252,
«La hoja del FACTOR MULTIPLICADOR en la propuesta»). La fase 2 del rediseño tenía una versión propia
(`cifraPrincipal.js`, disparada por la vía de tramitación elegida a mano, con un recuadro ámbar). Se
descartó el 02/12/2026 al fusionar con main: manda la de la regla 252, que decide sola con lo aportado.
La pantalla del equipo la enseña igual y deja forzarla («Auto · Vigente · FM», `inputs.via_principal`).

### La letra pequeña del IRPF es la NOTA 2

**REGLA — en toda propuesta de un particular residencial con bono, la letra pequeña del IRPF es la
NOTA 2 de la portada, y la fila que toca la cita.**

Sustituye al «(*)» del 30/11/2026. Fuente:
[logic/notaIrpfBono.js](implementation/frontend/src/features/calculator/logic/notaIrpfBono.js).

- **IRPF sin descontar** (lo normal): bajo «Bono Energético CAE», en ámbar, «Tributa en su IRPF como
  ganancia patrimonial · no está descontado (nota 2)» (`filaBonoIrpf`).
- **IRPF descontado** (`aplicarIrpfCae`): bajo «Impuestos aplicables…», «19 % en la base del ahorro,
  como ganancia patrimonial (nota 2)», o «19 % y 21 %» con un bono de más de 6.000 €
  (`filaImpuestoIrpf`).
- **La nota 2** dice que el bono tributa en el IRPF del titular como ganancia patrimonial:
  - va en la base del ahorro (19 % hasta 6.000 €; 21 % de 6.000 € a 50.000 €), en la renta del año del
    cobro;
  - sin descontar, da la cifra estimada («con este importe, el impuesto estimado sería de unos X €»);
  - descontada, dice que ya figura en la tabla;
  - siempre termina con «No es una subvención: no reduce la deducción del IRPF por la obra».

Empresa, terciario o bono de 0 €: ni nota ni fila, como antes.

### El aviso del IRPF junto al neto de la hoja 4

En la hoja 4, la nota del «Importe CAE neto que recibirá el cliente» añade: «Es la cifra que cobra:
después tributa en su IRPF como ganancia patrimonial (nota 2 de la portada).»

### Lo medido

Ver la tabla de la portada en «La oportunidad del EQUIPO, en crema» y la medición del 02/12/2026 tras
la fusión. Las cuentas cuadran (regla 156).

Tras tocarlo: `node implementation/backend/scripts/test_fm_propuesta.mjs` (los dos casos de `nIrpf`),
`test_cifras_propuesta.mjs` y `test_importes_propuesta.js`. Después, medir la portada en el banco
`alta-partner-prueba.html?vista=propuesta&precio=1&irpf=1`, la más llena.
