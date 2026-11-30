# ⛔ Con la obra ya FACTURADA: el CEE inicial, firmado ANTES de la factura

**Regla de Fran (06/11/2026), para SIEMPRE.** Si el expediente ya tiene una factura de la obra, el CEE
inicial no se FIRMA ni se PRESENTA sin comprobar antes que va firmado **y visitado** ANTES de esa
factura y con el **mes para registrarlo** todavía abierto. El CEE inicial es la situación de partida:
un inicial firmado hoy de una obra facturada la semana pasada no se sostiene ante el verificador.
Vale también aunque el usuario diga «firma», «presenta» o «doy por válido».

**30/11/2026, Fran: «esto es muy importante», y a fuego: LO ÚNICO QUE DELIMITA ES LA FACTURA
DEFINITIVA.**
1. **Solo la factura DEFINITIVA.** La obra se puede empezar antes del CEE. Las **fotos** de la
   instalación ya montada **NO cuentan** («por tener las fotos no pasa nada… lo que delimita es la factura. Si hay una factura no se puede hacer nada»). Una factura de **anticipo** o de acopio de
   material **tampoco** («las facturas de anticipo sí se permiten, lo que no la definitiva»).
2. **Con factura definitiva, hay 30 días hacia atrás para firmar.** La normativa deja firmar el CEE
   hasta un mes antes de presentarlo. Así que, al GENERAR un CEE inicial que aún no está firmado, la
   fecha de visita y de firma se **echa hacia atrás** lo que haga falta, como mucho 30 días desde hoy,
   para que quede ANTES de la factura definitiva. **Y se le NOTIFICA a Fran.** No se espera a que lo
   pare `presentar`.
3. **Al PRESENTAR, salta el AVISO**: si hay una factura de por medio, se revisa que el CEE esté firmado
   antes. Si no lo está, se le dice que hay que **modificar la fecha y volver a firmarlo**.

**Por qué se avisa aunque para el CAE no sea grave: el IRPF del cliente** (Fran, 15/11/2026). La deducción por obras de eficiencia energética (DA 50ª LIRPF) mide la mejora con el CEE **expedido antes del inicio de las obras**; con un inicial posterior a la primera factura el cliente puede perder la deducción (hasta el 60 %). Para el verificador del CAE es como mucho LEVE; para el cliente, no. Por eso la parada se mantiene: es el AVISO que protege la deducción del cliente, y la fecha la decide Fran.

## La comprobación

- **Fecha de obra** = la de la PRIMERA factura DEFINITIVA que computa para el CAE (no las de placas
  fuera del alcance). **Nada más** (Fran, 30/11/2026): ni las fotos de la instalación montada, ni una
  factura de ANTICIPO o de acopio de material. Los scripts de la regla 199, donde existen, cuentan
  además las de anticipo, el inicio de actuación del CIFO y las pruebas del RITE: si el ⛔ sale solo por
  una de esas, dilo y no se re-fecha.
- **Vale** si la firma y la visita son ANTERIORES a esa fecha (el mismo día no vale), la visita no es
  posterior a la firma y hoy no han pasado 30 días desde la firma.
- **Ventana de firma posible hoy**: de «hoy − 30 días» al día antes de la fecha de obra. Si la factura
  es de hace más de un mes, **no hay ninguna**: para firmar antes habría que haberlo presentado ya.

No se calcula a mano: lo dicen los scripts, con la ventana y una propuesta.

- `presentar_cee.js pendientes`: bloque «CON LA OBRA YA FACTURADA», ✓ o ⛔ por expediente.
- `presentar_cee.js preparar <nº>`: el ⛔ va el primero de los avisos y el plan queda **NO LISTO**.
- `firmar_cee.js <nº>`: en un CEE inicial de expediente, **no firma** y dice lo mismo.

## Al GENERAR el CEE inicial (aún sin firmar): se echa la fecha atrás y se NOTIFICA

(Fran, 30/11/2026.) Antes de escribir el plan, mira si hay factura DEFINITIVA. Las fotos de la
instalación montada no cambian nada.

- **Con factura definitiva y una ventana posible**: pon la firma y la visita dentro de la ventana, el
  mismo día las dos. Usa la propuesta de `cee_inicial.js fechas <nº> --firma <hoy>` (en seco) o, si ese
  subcomando no existe donde corres, el día ANTERIOR a esa factura, siempre que no sea anterior a
  «hoy − 30 días». Escríbelo con `fechas … --escribir` si existe; si no, en `"fechas"` del
  plan, que solo vale si el expediente no tiene ya las suyas.
- **Y NOTIFÍCALO**, en el informe y en el mensaje a Fran, en una línea con ⚠:
  «⚠ Fecha de visita y firma echadas atrás al DD/MM: la factura definitiva es del DD/MM. Hay que
  presentarlo antes del DD/MM (un mes desde la firma).»
- **Sin ventana** (la factura definitiva es de hace más de un mes): no hay fecha que valga. No lo
  generes con una fecha inventada. Para y díselo a Fran: el CEE inicial irá posterior a la obra, que
  para el CAE es LEVE, pero el cliente puede perder la deducción del IRPF.

## Si sale ⛔ con el CEE ya FIRMADO: se PARA y se le pregunta a Fran

Se le enseña lo que dice el script: la factura y su fecha, la firma y la visita del CEE, la ventana
y la propuesta, o que no hay fecha posible, y que hay que **modificar la fecha y volver a firmarlo**.
**Decide él.** Un CEE ya firmado nunca se re-fecha por iniciativa propia, ni en el asistente del
WhatsApp/PC, ni para «no dejarlo atascado». Lo que sí se hace solo es lo de la sección anterior: fechar
bien uno que todavía no está firmado, y avisar.

Con su «sí» a UNA fecha (la propuesta u otra dentro de la ventana):

```bash
cd implementation/backend
node scripts/cee_inicial.js fechas <nº> --firma AAAA-MM-DD [--visita AAAA-MM-DD]             # en seco: la comprueba
node scripts/cee_inicial.js fechas <nº> --firma AAAA-MM-DD [--visita AAAA-MM-DD] --escribir # la pone en el expediente
node scripts/cee_inicial.js calificar <nº> --escribir      # rehace el .cex desde la receta, con esas fechas
node scripts/cee_inicial.js listo <nº> --escribir          # --forzar si ya había un _fdo.pdf (hay que volver a firmar)
node scripts/firmar_cee.js <nº> --escribir
node scripts/presentar_cee.js preparar <nº>                # tiene que decir LISTO
```

- La visita, por defecto, el mismo día que la firma; nunca después.
- **Poner la fecha en el `plan.json` de `aplicar` no basta** si el expediente ya tiene una: las del
  expediente mandan (la receta solo rellena las que faltan). Por eso existe `fechas`.
- `fechas` no toca un inicial ya REGISTRADO.

## `--factura-revisada`

Lo aceptan `preparar`, `firmar_cee.js` y `fechas`: cambia el ⛔ por un aviso, sin esconder el
problema. **Solo con el «sí» explícito de Fran para ESE expediente** (por ejemplo, una factura de
material que él da por buena). Nunca para desatascar.

Documento: `docs/conocimiento/cee/presentar-el-cee-en-el-registro-el-borrador/con-la-obra-ya-facturada-el-cee-inicial-antes-de-la-factura.md`
(regla 199 de `.claude/rules/cee.md`).
