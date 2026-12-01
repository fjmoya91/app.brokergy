<!-- conocimiento · área: propuesta · las rutas de los enlaces son relativas a la raíz del repo -->

## El precio CAE y el ahorro estimado, bajo el bono de la propuesta (2026-12-01)

**Caso:** 26RES060_OP381 (Madridejos). El cliente quería ver en la propuesta solo lo que va a cobrar
por los CAE, con el ahorro y el precio al que se le paga, sin la deducción del IRPF. Aportó su propio
CEE, así que la gestión de 250 € se le quitó («Dto. certificados»).

Fran: «que si habilitamos una opción aparezca el precio ofertado por el CAE y el ahorro estimado, y
siempre poner estimado».

### El interruptor «Precio CAE y ahorro»

En la calculadora, «Datos económicos», junto a «Ocultar coste obra». Solo lo ve el equipo interno.
Se guarda en `inputs.mostrarPrecioCae` con el resto de la simulación.

Encendido, bajo «Bono Energético CAE» de la tabla (aerotermia y reforma), una línea pequeña:
«Ahorro estimado: X MWh · precio ofertado: Y €/MWh (estimados)», con «+ IVA» si el titular es
empresa o autónomo y el IVA va incluido.

**REGLA — el ahorro y el precio que se imprimen son los MISMOS números de los que sale el bono**
(`savingsMwh` y `finalPriceClient` de `calculateFinancials`), y van siempre con la palabra
«estimados». El MWh va a dos decimales, así que el producto puede no cuadrar al euro con el bono:
por eso no se escribe como una multiplicación.

### El factor multiplicador

No hace falta nada nuevo: la hoja del FM ([la-hoja-del-factor-multiplicador.md](docs/conocimiento/propuesta/la-hoja-del-factor-multiplicador.md),
regla 203) ya da las dos cifras, el calendario (solicitud desde el 15/01/2027, plazo hasta el
31/12/2027), el cupo y los requisitos, y se apaga con «Factor M.» (203.b). El precio de la vía FM es
su propia casilla, `caePriceClientFm` (regla 155).

### Por script

`alta_oportunidad.js recalcular <OP>` admite:
- `--cee-cliente si|no`: calcula con la demanda y la superficie del CEE del cliente, ya sembrado en
  `manualDemand` (`demandMode: 'manual'`, el «Cálculo real» de la calculadora), o con la estimación.
- `--precio-fm N`: el €/MWh al cliente de la vía FM (`caePriceClientFm`; imprime el beneficio de las
  dos vías para fijarlo).
- `--propuesta irpf=no,dto-certificados=si,precio-cae=si,fm=si,ocultar-obra=si,comision=no`: lista
  cerrada → `includeIrpf`, `discountCertificates`, `mostrarPrecioCae`, `fm_en_propuesta`, `hideBudget`,
  `includeCommission`.

En seco por defecto; con `--escribir` lo guarda como el resto de `recalcular`, con su línea en el
historial.

### OP381

CEE del cliente (JCCM, CE3X 3.2): 117,8 kWh/m² × 144,6 m². Sin comisión del instalador (todo al
cliente), gestión 0 €, IRPF fuera, coste de obra oculto. Con SO a 160 €/MWh:
- Vía vigente: 20,15 MWh × 100 €/MWh = **2.015 €**.
- Vía FM: 47,48 MWh × 112 €/MWh = **5.318 €** (precio fijado para dejar unos 2.000 € de beneficio).
