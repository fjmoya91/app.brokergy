<!-- conocimiento · área: instalador-rite · las rutas de los enlaces son relativas a la raíz del repo -->

### Con suelo radiante la Memoria RITE lleva calefacción y refrigeración, y el emisor es el que confirmó el cliente (2026-12-02)

26RES060_328 (Almudena, Madridejos; instalador Luis Gil-Ortega), 02/12/2026. Pasaron dos cosas.

**1. La memoria salió con radiadores.** El expediente tenía `instalacion.tipo_emisor =
radiadores_convencionales`, el que pone la app cuando nadie lo declara. Pero Almudena había marcado
«suelo» al aceptar (`instalacion.confirmacion_cliente.emisor`), y nadie lo aplicó. Se generó la
memoria con radiadores en todas las estancias y el instalador tuvo que contestar «la instalación es
de suelo radiante». El SCOP también estaba mal: 4,07 (a 55 °C) en vez de 5,75 (a 35 °C).

**2. Al mandarle la corregida se le preguntó si daba frío.** «Si la instalación no va a dar frío,
dímelo y lo quito». Contestó «también da frío». Fran: «cuando sea suelo radiante debe cubrir
calefacción y refrigeración. Esas cosas las deberías tener ya anotadas».

**REGLA — con suelo radiante, la Memoria RITE y el borrador del certificado declaran CALEFACCIÓN y
REFRIGERACIÓN, siempre, y no se le pregunta al instalador.**

- El suelo radiante refresca en verano. Lo mismo vale para splits y conductos, que climatizan.
- Con radiadores no hay modo frío, aunque el equipo sea reversible.
- La potencia de frío es la `potencia_frigorifica` del MODELO en el catálogo. Si falta, `memoria-rite/check` la pide en `potencias`. Se saca de su ficha, nunca del instalador.
- Lo decide `emisorLlevaFrio` / `EMISORES_CON_FRIO` en [utils/riteValidation.js](implementation/backend/utils/riteValidation.js) y su espejo `_EMISORES_FRIO` en `implementation/rite-generator/lib/supabase_client.py`.
- Va en la misma línea que la medida de mejora del CEE (regla 72): un emisor que da frío es `mixto3`.

**REGLA — antes de generar la Memoria RITE, el emisor del expediente es el que CONFIRMÓ el cliente.**
Si `instalacion.confirmacion_cliente.emisor` no coincide con `instalacion.tipo_emisor`, se aplica
primero, como hace la pantalla con `handleTipoEmisorChange`:

- se cambia el emisor;
- se recalcula el SCOP de calefacción a la temperatura del emisor nuevo: suelo 35 °C, radiadores 55 °C (regla 8);
- el SCOP del ACS se queda como estaba (regla 49).

Después se genera la memoria. Un emisor que el instalador corrige después también manda: se
cambia en el expediente y se regenera.

**Lo que se le manda al instalador** con la memoria es para que la revise y la presente. No se le
pregunta lo que decide la casa (el frío del suelo radiante) ni se le pide que revise «los
radiadores» si el emisor no está confirmado.

Tras tocarlo: generar la memoria de una obra con suelo radiante (26RES060_328) y comprobar en el
borrador «Calefacción» y «Refrigeración» marcadas y el FRÍO del catálogo (8,2 kW). Después,
`node implementation/backend/scripts/test_locales_rite.mjs`.
