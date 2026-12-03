<!-- conocimiento · área: cee · las rutas de los enlaces son relativas a la raíz del repo -->
> Forma parte de «PRESENTAR el CEE en el Registro — el borrador (2026-09-15)»; la introducción y el resto, en esta misma carpeta.

### PRESENTAR el CEE en la COMUNITAT VALENCIANA — skill `presentar-cee-valencia` (2026-12-01)

Preparada para el CEE inicial de **26RES060_291** (Requena, Valencia), la primera obra de la casa en
la Comunitat. Sale del manual oficial del IVACE («Manual básico para la inspección de expedientes de
registro — edificios existentes», octubre 2026, en `gcee.aven.es/images/documentacion/`), de sus
FAQ y del propio portal, mirado el 01/12/2026. **Primer registro real: 02/12/2026**, 26RES060_291,
código **E2026VF120725**, tasa 10,19 € (operación 26152120725, Redsys + ID Check); lo que salió
distinto de lo previsto está corregido en la skill y abajo. Los pasos, en
[skills/presentar-cee-valencia/SKILL.md](skills/presentar-cee-valencia/SKILL.md).

| Qué | Dónde |
|---|---|
| Órgano | IVACE+i Energía (Decreto 39/2015 del Consell; RD 390/2021) |
| Portal público | `gcee.aven.es` (consulta pública de CEE y de técnicos, documentación, tasas) |
| Parte privada | `sgcee.aven.es/SigenerVS/Acceso` → «Acceso Agentes y Organismos…» → Cl@ve |
| Entrada | Cl@ve → «Acceso DNIe / Certificado electrónico» (IdP `AFIRMA`): certificado por TLS, selector nativo de Chrome |
| Tasa | Ley 20/2017, art. 21: vivienda 10,19 € (actualización 5,10 €); se paga DENTRO del portal, con tarjeta, al validar |
| Plazo | Un mes desde la fecha de emisión del CEE |
| Lo que devuelve | Documento de registro, justificante de la tasa, etiqueta y el CEE con código de registro |

**REGLA — en Valencia el técnico solo presenta con la DELEGACIÓN del propietario y su DNI.** El
expediente tiene un GESTOR (rellena datos generales y agentes, valida y paga) y un TÉCNICO (sube el
`.xml`, el `.cex` y el PDF en «3. Calificación»). El gestor es el propietario o quien él delegue: sin
el modelo oficial de delegación firmado y la copia de su DNI, Fran puede subir la calificación pero
no validar ni pagar, y el registro no se cierra. Se pide al propietario con el PDF ya relleno (se hace
con `pdf-lib` sobre los campos del modelo oficial) y con el «sí» para ese envío. Con varios inmuebles
del mismo propietario vale una sola, con la lista de referencias catastrales.

**REGLA — pagar ES registrar.** El expediente se valida solo al cobrarse la tasa: el «sí» del usuario
se pide antes, por expediente e importe, como en las otras comunidades.

**REGLA — el técnico tiene que estar dado de alta y validado en el registro.** Usuario («Mis Datos
Personales») y técnico certificador; con domicilio fiscal fuera de la Comunitat, el alta de técnico
se hace en el Registro Administrativo Centralizado del MITECO. Sin eso no se le puede asignar como
técnico en «2. Agentes».

**REGLA — la entrada por Cl@ve abre el selector de certificados de Chrome**, igual que la de Madrid:
la pestaña se queda en `pasarela.clave.gob.es/Proxy2/ServiceRedirect` (comprobado el 01/12/2026). Se
resuelve con `AutoSelectCertificateForUrls` (`auto_certificado_chrome.ps1`, con el «sí» del usuario
porque cambia el navegador) para el dominio de AFIRMA, que se apuntará la primera vez.

**El caso de 26RES060_291 (01/12/2026): dos fechas para el mismo CEE.** En la carpeta, el `.xml`,
el PDF y el `_fdo` eran del 10/11/2026 (firmado ese día); en la app constaba un `.xml` del 25/11,
cuyo fichero estaba en la papelera de Drive, con la MISMA demanda (186,21 / 18,95 kWh/m²). Fran
eligió el del 10/11, así que el plazo de registro acaba el **10/12/2026**. La app se alineó con
`cee_inicial.js cargar … --xml … --forzar --escribir` (firma y visita → 10/11) y `cee_files`
pasó a los ficheros de la carpeta. Lo que manda para presentar es la CARPETA; la fecha, Fran.

**REGLA — en Valencia el propietario firma DOS papeles, la delegación y el ACTA DE VISITA, y se
le piden juntos.** El acta (modelo `gcee.aven.es/images/documentacion/ACTA DE VISITA.pdf`, art. 6.5
RD 390/2021) declara que el técnico visitó el inmueble el día de `<Visita>` del `.xml`; la firman el
propietario y el técnico, y es documento OBLIGATORIO de «3. Calificación». No estaba en el manual que
se leyó para hacer la skill: salió en el portal el 01/12/2026 con 26RES060_291, que se quedó con el
`.xml`, el `.cex` y el CEE subidos esperando el acta.

**REGLA — en el portal manda el certificado con el que se entra, y hacen falta los DOS.** El
personal de Fran entra como TÉCNICO: pestañas 1 a 3 (la 3, la calificación, solo la toca él). El de
representante entra como la cuenta de la empresa, el GESTOR: es el único que **valida y paga** en la
pestaña 4 (26RES060_291: como técnico no dejaba; con el de la empresa, sí). Chrome guarda el
certificado elegido y la sesión de Cl@ve hasta que se cierra entero, así que entre uno y otro se
cambia la política (`-Huella`) y se reinicia Chrome (y si hace falta, `cookies_clave.py` borra las
cookies de Cl@ve). El recibo sale a nombre de la razón social del CIF que entra. El dominio
que pide el certificado es `pasarela-ident.clave.gob.es` (política `AutoSelectCertificateForUrls`,
`auto_certificado_chrome.ps1 -Sedes`, puesta el 01/12/2026). Las ventanas de subida se abren fuera
del grupo de pestañas de la extensión: se abre su URL (`DocumentoCargar.aspx?ob=…&id=<certificado>`)
en una pestaña del grupo; los detalles, en la skill.

**REGLA — antes de abrir un expediente se mira si el inmueble ya tiene un CEE registrado.** Si lo
tiene, es una ACTUALIZACIÓN (otra tasa, 5,10 €), no un alta.

**REGLA — los informes del IVACE se bajan por el PUENTE DE DRIVE.** El Chrome de la extensión no
descarga: `navigate` al PDF, blob, `<a download>`, un receptor en 127.0.0.1 (lo corta «Local Network
Access») y el portapapeles (congeló la pestaña) fallaron el 02/12/2026. Funciona
[ivace_puente_drive.cjs](implementation/backend/scripts/presentar_cee/ivace_puente_drive.cjs): abre
sesiones de subida «resumable» de Drive con `Origin: https://sgcee.aven.es` (Google responde con CORS
a esa página), la página baja cada informe con su sesión y hace PUT del Blob, y el script los baja al
PC y los borra de Drive. Los cuatro están en `sgcee.aven.es/sigenervs/informes/` (`Registro.aspx`,
`ReciboTasa.aspx`, `Etiqueta.aspx`, `Certificado.aspx`). Tras Redsys se pierde la sesión del portal:
se entra otra vez y se busca con «Existente» + el código. La pasarela de la tasa (`tasaV2.aspx?id=`)
se abre en una pestaña, no en la ventana emergente.

**REGLA — en la carpeta, `_reg` y nunca `_REG`.** Drive busca por nombre sin distinguir mayúsculas:
subir el CEE con código como `… – CEE INICIAL_REG.pdf` archivó en OLD el justificante
`… – CEE INICIAL_reg.pdf` (26RES060_291). La etiqueta va a `…_etq.pdf` (su casilla) y la tasa a
`… – TASA.pdf`.

**REGLA — en Valencia, el CEE que vale es el que DEVUELVE el IVACE, y va a la casilla PDF FIRMADO.**
Fran, 03/12/2026 (26RES060_291): «el CEE que daremos por bueno es ese que aparece, el que lleva los
logos del IVACE arriba». Es el informe `Certificado.aspx` del portal: el mismo certificado con la
cabecera de la Generalitat / IVACE y el «Código E2026VF…» del registro. Entra en la app con
`subirDevueltoInterno(…, { tipo: 'cee_registrado' })` (o `subirCae` con `slot: 'pdf'`): queda como
`{nº} – CEE INICIAL_fdo.pdf`, el `_fdo` que firmó el técnico pasa a OLD y la casilla vuelve a ámbar
(se valida en la app). No se deja una segunda copia «CON CÓDIGO DE REGISTRO» en la carpeta: la
carpeta viaja entera por email al cliente y saldría dos veces. Lo que se manda al cliente, al lote o
al verificador como CEE es ese.

**REGLA — los papeles del propietario no son el PDF FIRMADO del CEE.** La app reconoce las casillas
por el final del nombre (`matchSlot` de `ceeUploadService`), y `{nº} - ACTA DE VISITA IVACE_fdo.pdf`
se tomaba por el PDF FIRMADO: en 26RES060_291 la casilla apuntaba al ACTA, no al CEE (03/12/2026).
Desde ese día `matchSlot` deja fuera la delegación, el acta, el Anexo II de la Junta y la
representación de la JCCM aunque acaben en `_fdo.pdf`. En 26RES060_291 se renombraron además a
`… - DELEGACION REGISTRO CEE IVACE FIRMADA.pdf` y `… - ACTA DE VISITA IVACE FIRMADA.pdf` (mismo id,
los enlaces de `registro_ccaa` siguen valiendo).

**La fecha del documento de registro va EN LETRA** («Valencia, a miércoles, 2 de diciembre de
2026.») y lo que trae en cifras es la de la DESCARGA. El lector la lee desde el 02/12/2026: ver
[la-fecha-de-registro-del-cee-se-lee-del-justificante.md](docs/conocimiento/cee/la-fecha-de-registro-del-cee-se-lee-del-justificante.md).
