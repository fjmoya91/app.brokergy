<!-- conocimiento · área: infra · las rutas de los enlaces son relativas a la raíz del repo -->

## El formulario de contacto de brokergy.es llega por correo a info@ (2026-12-04)

Fran (04/12/2026): «que se añada un formulario de contacto en la web si no lo tiene, que nos llegue a
info@brokergy.es». La web (repo `brokergy-web`, Astro estático) no tiene servidor, así que lo manda
la app: `POST /api/public/contacto` → [routes/publicContacto.js](implementation/backend/routes/publicContacto.js)
→ `emailService.sendMail` a `CONTACTO_WEB_DESTINO` (por defecto `info@brokergy.es`), con
`replyTo` = el correo del cliente si lo ha dejado. Se eligió la app y no un servicio de terceros
(Formspree y similares) para que los datos no salgan a nadie más.

- **No se guarda nada**: ni base de datos ni cookies. El correo es el único sitio donde quedan los datos
  (así lo dice la política de privacidad de la web, `/privacidad/#formulario`).
- **Antispam sin terceros**: campo trampa `web` y tiempo mínimo `t` ≥ 3 s desde que se pinta el
  formulario; a un robot se le contesta `{ok:true}` sin enviar nada. Límite 5/hora por IP y 60/hora en
  total (en memoria; la IP no se guarda con el mensaje).
- **CORS** ([utils/corsOrigenes.js](implementation/backend/utils/corsOrigenes.js)): a brokergy.es y www
  se les abre SOLO `POST` a la ruta exacta `/api/public/contacto`, sin credenciales; el resto sigue
  igual (GET/HEAD al marketplace). Prueba: `node implementation/backend/scripts/test_cors_web.js`.
- Los mensajes de error van en castellano y la web los enseña tal cual; si la API no contesta, la web
  dice «No se ha podido enviar. Escríbenos a info@brokergy.es.».
