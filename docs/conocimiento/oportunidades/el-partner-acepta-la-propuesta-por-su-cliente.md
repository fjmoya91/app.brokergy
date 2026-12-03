# El PARTNER acepta la propuesta por su cliente (2026-12-03)

Regla 263 de `.claude/rules/oportunidades.md`.

## Qué se pidió

Un partner preguntó si podía aceptar él la propuesta y rellenar los datos del cliente: muchos clientes
le dicen «sí» de palabra o por teléfono y luego no abren el enlace. Fran (03/12/2026): un botón grande
«Aceptar», arriba a la derecha en la página de la oportunidad del partner, y otro en su listado, que
lleven **al mismo formulario que rellena el cliente**, «como si el cliente fuese el que respondiese él
mismo». Y la otra opción, la de siempre: volver a mandársela al cliente para que la acepte él.

## Cómo queda

- **En la oportunidad del partner** ([ResumenOportunidadPartner.jsx](implementation/frontend/src/features/calculator/components/partner/ResumenOportunidadPartner.jsx)),
  en la tarjeta «Siguiente paso», encima de la acción naranja: «Aceptar la propuesta», en tinta oscura con
  la palomita en lima (la tarjeta conserva UNA sola acción naranja, regla 164). Sale mientras no hay
  expediente ni está ACEPTADA, y con cambios sin guardar se desactiva («Guarda antes los cambios»): el
  formulario lee lo GUARDADO.
- **En el listado** ([AdminPanelView.jsx](implementation/frontend/src/features/admin/views/AdminPanelView.jsx)),
  un botón «Aceptar» en la fila (escritorio y móvil), **solo para el partner** (`!isStaff`) y solo si la
  oportunidad no tiene expediente ni está ACEPTADA/FINALIZADO. El equipo interno no lo ve: tiene el
  desplegable de estado.
- Los dos abren el MISMO popup ([AceptarPorPartnerModal.jsx](implementation/frontend/src/features/calculator/components/partner/AceptarPorPartnerModal.jsx),
  portaleado a `body`, piel `.po-`) con dos caminos:
  1. **«La acepto yo, con los datos del cliente»**: abre en otra pestaña `/firma/<uuid>?partner=1`, el
     formulario del cliente sin una sola diferencia salvo un aviso arriba («Estás aceptando en nombre de
     tu cliente. Rellena SUS datos…»). Si el navegador bloquea la pestaña, se abre en la misma.
  2. **«Que la acepte el cliente»**: en la oportunidad, el envío de la propuesta de siempre
     (`onAccion('pdf')`); en el listado, abre la oportunidad para enviarla desde allí.
  Y «Copiar el enlace de aceptación», por si se lo manda él por WhatsApp.

## Quién la ha aceptado: lo dice la SESIÓN, no el formulario

**REGLA — que la aceptó el partner lo decide el backend por la sesión verificada, nunca un texto del
formulario.** `?partner=1` solo hace que la página mande `en_nombre_del_cliente=1`; `POST
/api/public/aceptar/:id` ([routes/public.js](implementation/backend/routes/public.js)) identifica al
usuario con `identificarSinBloquear` (el `requireAuth` de siempre, pero sin cortar nunca: un token
caducado o ausente deja `req.user = null` y la aceptación sigue como la de un cliente). Solo si las dos
cosas se dan —la marca y una sesión válida— se sella:

- la firma del historial: «Aceptada por {persona} ({empresa}) en nombre del cliente ({cliente})», en vez
  de «Firma Cliente (…)», y `aceptada_por_partner` en la entrada;
- el sello de la aceptación (`sellarAceptacion`, `aceptadoPor`) con ese mismo texto;
- el aviso de administración por WhatsApp: «🤝 Rellenada por el partner: … (en nombre del cliente)».
  El cliente NO ha visto el formulario, y conviene saberlo antes de escribirle.

Sin sesión, la marca se ignora: un cliente que abre un enlace con `?partner=1` acepta como siempre.

**REGLA — la ruta sigue siendo pública a propósito.** El cliente acepta sin cuenta; la identificación
del partner es solo para el sello. No cambia lo que el partner puede ver ni tocar (reglas 6 y 102).

## El porqué de cada decisión

- **El mismo formulario, no uno del partner**: lo que se pide al aceptar (titular, DNI, cuenta, a quién
  avisamos, emisores/placas/aires, condiciones) es lo mismo lo rellene quien lo rellene, y dos
  formularios acabarían pidiendo cosas distintas.
- **Con el visto bueno del cliente**: el popup lo recuerda. Aceptar abre su expediente y le escribimos
  para pedirle lo que falte; si no lo sabía, la primera noticia es un WhatsApp nuestro.
- **El botón oscuro y no naranja**: en esa tarjeta el naranja es «Ver y enviar la propuesta» (o «Subir
  fotos» con la revisión pedida). Dos naranjas = ninguna acción principal.

Banco sin sesión: `/alta-partner-prueba.html?vista=oportunidad` (el popup y el camino «que la acepte el
cliente», que sale por consola como `[banco] acción pdf`). El formulario con `?partner=1` necesita una
oportunidad real: **local escribe en PRODUCCIÓN**, no se envía una aceptación para probarlo.
