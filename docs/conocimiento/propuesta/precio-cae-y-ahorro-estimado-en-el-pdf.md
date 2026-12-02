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

### El factor multiplicador, también con su ahorro y su precio

Fran, 01/12/2026, tras la primera prueba: «el factor multiplicador donde aparezcan los precios al que
se le paga, que es lo que quiere el cliente». Con el mismo interruptor, la vía FM lleva su ahorro y su
€/MWh, sacados de SUS financieros (`financialsRes060FC` o `financialsRes080FM`, con `caePriceClientFm`):
- portada, bajo la línea del FM: «Por esa vía: ahorro de X MWh a Y €/MWh (estimados)»;
- hoja 2, en cada tarjeta (vía actual y FM) o en cada celda de la tabla con dos opciones: «Ahorro de
  X MWh a Y €/MWh (estimados)»;
- el mensaje aparte del FM (`lineaFactorCorreccion`, parámetro `precios`): «En cifras estimadas: por la
  vía actual, un ahorro de X MWh a Y €/MWh; con el factor multiplicador, X' MWh a Y' €/MWh».

El formato lo da `precioCae(fin)` de `logic/avisoFc.js`, el mismo para el PDF y el mensaje. Medido en
OP381: a la hoja 2 le quedan 25 px.

El resto de la hoja del FM ([la-hoja-del-factor-multiplicador.md](docs/conocimiento/propuesta/la-hoja-del-factor-multiplicador.md),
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
