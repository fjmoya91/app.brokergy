# Al aceptar, el cliente nuevo se crea sin id (2026-12-01)

Regla 253 de `.claude/rules/oportunidades.md`.

## Qué pasaba

Cuando un cliente que aún no tenía ficha aceptaba la propuesta desde su enlace, `POST /api/public/aceptar/:id`
([routes/public.js](implementation/backend/routes/public.js)) lo daba de alta con `id_cliente: 'CL' + 6 cifras al azar`.
La columna `clientes.id_cliente` es `uuid` con valor por defecto: Postgres rechazaba el insert
(`22P02 invalid input syntax for type uuid`). El error solo se escribía en el log y la aceptación seguía:

- la oportunidad quedaba ACEPTADA, pero sin `cliente_id`;
- `createExpediente` no generaba el expediente;
- el DNI, el email y el IBAN que había tecleado el cliente no se guardaban en ningún sitio.

Detectado el 01/12/2026 con 26RES060_OP45 (Ignacio Matamoros, El Bonillo). Ese día había tres casos más: OP11 (Elpidio, hoy
26RES060_326), OP184 y una oportunidad antigua de migración. Ignacio y Elpidio se arreglaron a mano, creando el cliente
por las rutas de la app y vinculándolo. Reproducido en seco el mismo día: el insert con `'CL999999'` falla y no escribe
nada.

## Cómo queda

**REGLA — el cliente nuevo se inserta sin `id_cliente`: lo pone la BD, como en cualquier otra alta
(`routes/clientes.js`, `ceeOfertaService.js`).**

**REGLA — si el alta del cliente falla, la aceptación se PARA antes de marcar ACEPTADA** y responde 500 con
«No hemos podido guardar tus datos…». La página de aceptación (`AceptarPropuestaView.jsx`) enseña ese texto y el cliente
reintenta con sus datos aún escritos. Es mejor que una aceptación a medias, que nadie ve hasta que el expediente no
aparece.

## Lo que queda por hacer a mano

A los clientes que aceptaron antes del arreglo hay que pedirles otra vez el DNI, el email y el IBAN, o volver a mandarles
el enlace de aceptación cuando el arreglo esté desplegado.
