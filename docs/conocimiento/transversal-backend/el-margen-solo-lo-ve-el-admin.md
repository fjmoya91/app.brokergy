# El margen de Brokergy solo lo ve el ADMIN (2026-12-02)

Fran, 02/12/2026, al revisar el rediseño de la oportunidad: «El rol trabajador no debe ver el margen, ni
tampoco el distribuidor, ni el instalador. O sea, eso es solo de administrador. Es muy importante».

**El margen** es lo que gana Brokergy y lo que lo deja calcular: el precio al Sujeto Obligado
(`caePriceSO`, `cae_so_rate`), la comisión del partner (`caePricePrescriptor`, `prescriptorMode`…), el
beneficio (`profitBrokergy`, `totalPrescriptor`) y la comparativa de las dos vías (`via_fm`). El bono
del cliente, el presupuesto y el ahorro NO son margen: los ven todos los que ven la obra.

## Dónde se corta

**REGLA — el backend no le manda el margen a quien no es ADMIN; la pantalla lo esconde además, pero la
pantalla no es el control.**

En el servidor (lo que manda), con [utils/financialScrub.js](implementation/backend/utils/financialScrub.js):

| Ruta | Corte |
|---|---|
| `GET /api/oportunidades` y `/:id` | `isNonAdmin(req) ? capaComisionista(stripPartnerMargin(o)) : o` |
| Expedientes | `scrubExpedienteForUser`: el TRABAJADOR sin `stripBrokergyMargin`; partner y certificador, además sin financieros |
| Lotes | `scrubLoteForUser`: sin oferta, coste de verificación, factura al S.O. ni precio de referencia |
| `GET /api/clientes/:id` | **desde el 02/12/2026**, `stripDatosCalculoMargin` en el `datos_calculo` de cada oportunidad vinculada |
| App del instalador, marketplace | listas blancas de campos |

La ficha del cliente era el agujero: mandaba el `datos_calculo` ENTERO de cada oportunidad del cliente
(precio al S.O., beneficio, `via_fm`) a cualquier rol con acceso a ese cliente, trabajador o partner.

En la pantalla, `canSeeMargin` de [utils/roleFlags.js](implementation/frontend/src/utils/roleFlags.js)
(solo ADMIN). Sin el precio al S.O., el navegador del TRABAJADOR calculaba el beneficio con el precio
**por defecto** (160 €/MWh) y lo pintaba como si fuera bueno. Desde el 02/12/2026 se esconde también en:

- el listado de expedientes: la tarjeta «Beneficio Potencial» y el ▲ de cada tarjeta móvil
  ([ExpedientesView.jsx](implementation/frontend/src/features/expedientes/views/ExpedientesView.jsx));
- la columna «⚡ € ▲» (la ve el TRABAJADOR: se queda con el ahorro y el bono;
  [expedientesColumnas.jsx](implementation/frontend/src/features/expedientes/logic/expedientesColumnas.jsx));
- la línea «Ganancia Brokergy» del desglose FM (`Res060FCModal`, prop `verMargen`, oculta por defecto;
  en la calculadora, `showBrokergy && ADMIN`, igual que el panel del equipo).

Ya eran solo de ADMIN: el resumen y el módulo económico del expediente, el panel de la oportunidad del
equipo (`verMargen`), el cuadro de mando, el margen de los lotes y el modo «brokergy» del panel de
administración.

Pruebas: `node implementation/backend/scripts/test_rutas_partner.js` (la ficha del cliente: el partner
no recibe `caePriceSO` ni `profitBrokergy`, y sí el bono; el ADMIN, todo).

⚠️ Pendiente, aparte: `GET /api/clientes/:id` enseña a un partner TODAS las oportunidades del cliente,
también las de otro partner (filtra solo por `cliente_id`). Ya sin margen, pero no son suyas (regla 102).
