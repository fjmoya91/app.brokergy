---
name: auditar-expediente
description: "Audita un expediente CAE de BROKERGY antes de enviarlo a verificación: matriz de cruces, patrones del verificador, firmas, Supabase y slots; registra incidencias y da veredicto APTO/NO APTO."
---

# Auditar expediente CAE (control de calidad antes de verificación)

Revisa una actuación CAE y devuelve un informe de incidencias clasificadas (ERROR/WARNING/OK/INFO/N/A)
con su acción correctiva, las registra en el MCP de incidencias, y dictamina si es apta para enviar.

**Referencias maestras:** `05. PRODUCCIÓN\00. AUDITOR CAE\MANUAL DE AUDITOR CAE - BROKERGY.md` (detalle) y `MAPA_DE_DATOS_CAE.md` (campo↔documento). Ante duda fina, consúltalas.
- Proyecto Supabase: `app.brokergy` → project_id `okfeopwetlxdffrsbfqw`.
- MCP de incidencias: `registrar_incidencia` (alta), `registrar_incidencias` (alta en bloque), `editar_incidencia` (reclasificar), `eliminar_incidencia` (borrar la que ya no aplica), `get_expediente` (estado/idempotencia), `list_pending`, `get_summary`.
- MCP Supabase (`execute_sql`) y Drive (`search_files`, `read_file_content`). El de Drive solo lee/copia; NO mueve ni borra → lo desordenado se reporta, no se "limpia".

## Principios
- **El CIFO es la fuente de la verdad** para equipos, SCOP, fechas y comparativa. El catálogo (`aerotermia_db_id`) no sustituye al CIFO.
- **Independencia**: cada actuación se audita sola (carpeta, ficha e informe propios; no se agregan datos entre actuaciones del mismo cliente).
- **No corregir**: auditar solo lee, clasifica y registra. Lo no verificable por falta de evidencia → INFO, no ERROR.
- **El punto de corte de la auditoría es el envío al Sujeto Obligado.** Lo que por diseño ocurre DESPUÉS de ese envío no es una incidencia grave, es el siguiente paso del flujo.

## Severidades (mapeo con el MCP)
- **ERROR → GRAVE**: inexactitud importante / incoherencia entre documentos / bloqueante.
- **WARNING → LEVE**: riesgo, mejora o tarea pendiente que no impide dar el expediente por válido.
- **OK / INFO / N/A**: correcto / no concluyente (falta evidencia) / no aplica.
- Cálculo y variables (AETOTAL, SCOP, SCOPdhw, Dcal, DACS, S, ηi) → coincidencia EXACTA **entre CIFO, Ficha RES060/080 y solicitud de verificación**, discrepancia = ERROR. Identificadores (catastral, nº serie, NIF, marca/modelo, importes, fechas) → idénticos o ERROR. Direcciones postales → WARNING. Equivalencias de formato (SCOP % vs decimal) → OK con nota.
- ⚠️ **El Anexo de Cesión NO entra en ese cruce al kWh.** Su ahorro es una ESTIMACIÓN comercial firmada antes de cerrar el cálculo (el propio documento dice "se ha estimado un ahorro de…") y los verificadores lo dan por bueno. Que no cuadre al kWh ni al céntimo con el CIFO **NO es incidencia**: ni GRAVE ni LEVE, y no se menciona en el informe. Solo se reporta si cambia el **titular/cedente, la referencia catastral, las UTM, el precio €/kWh pactado o la vida útil**, o si el ahorro estimado se desvía tanto que la contraprestación deja de tener sentido comercial (criterio: >10 %).

### Qué NO es GRAVE (no bloquea el veredicto)
GRAVE se reserva para lo que está **mal, incoherente o ausente cuando ya debería estar**. No para pasos posteriores del flujo ni para refuerzos opcionales:
- **Ficha RES060 / RES080 sin generar o sin firmar → NO es incidencia: ni GRAVE ni LEVE, y no se menciona en el informe ni en la tabla final** (Fran, 03/11/2026, 26RES060_158; antes era LEVE). La ficha se genera **después** de la auditoría, cuando el expediente ya está completo y auditado, y se remite al **Sujeto Obligado para su firma**: es el paso siguiente, no un defecto del expediente. `ficha_res060_signed_link = null` o `ficha_res_generada = false` no se registran ni se listan como pendiente. Lo único que se audita de la ficha es que, **si ya existe**, cuadre con el CIFO (patrones 8, 9 y 10).
- Documentos de refuerzo probatorio que no exige la ficha ni el convenio (nota simple registral, certificación catastral, certificado de titularidad bancaria, fotos adicionales) → **LEVE**, aunque los recomiende un anexo propio.
- Literales, rótulos o nombres de plantilla mal puestos en documentos ya firmados (p. ej. un anexo fotográfico que rotula "ventanas" una puerta) → **LEVE** con acción de regenerar y volver a firmar. Solo sube a GRAVE si el literal contradice un DATO de cálculo o de identificación (importe, superficie, nº de serie, referencia catastral).
- **Ahorro del Anexo de Cesión distinto al del CIFO → NO es incidencia** (es una estimación firmada antes del cálculo definitivo). Ver el criterio completo en Severidades.
- Estados de la app desactualizados (`estado_relleno` en `revisar` sobre algo que ya está resuelto) → LEVE con la acción de ponerlo en `ok`.
- **RES060 (y TER100, desde el 04/11/2026): el CEE final NO se corrige aunque no coincida con los cálculos** (Fran, 01/11/2026, LOTE-2026-015 [el 016 hasta el 03/11]; TER100: 25TER100_2). Un SCOP distinto del del CIFO, el modelo escrito de otra forma o unas placas declaradas **no son incidencia**: ni GRAVE ni LEVE, y no se le pide nada al certificador. Del CEE solo cuentan **Dcal**, **S** y los **litros/día**, estos últimos solo si la demanda de ACS del XML inicial y la del final no coinciden. En **RES080 sí es GRAVE**, porque ahí el ahorro sale de la diferencia entre los dos CEE. Ver la matriz de cruces (punto 4, SCOP calefacción) y `docs/conocimiento/lotes/auditar-los-cee-res060-frente-a-res080.md`.
- **Anexo Fotográfico firmado por el INSTALADOR en vez de por BROKERGY → no es incidencia, si es el instalador DE ESA OBRA** (Fran, 05/11/2026): se compara el firmante con el instalador del CIFO. Un certificado de OTRA empresa SÍ es incidencia: en 26RES060_208 lo firmó Saneamientos Ernesto siendo el instalador GONZAGARRI, se dio por bueno y Marwen lo levantó (LOTE-2026-017, inexactitud nº 2). Es GRAVE también si no lo firma nadie. Ver `docs/conocimiento/documentacion-fotos/el-anexo-fotografico-lo-firma-brokergy-sin-ventanas.md`.
- **RES060: CEE inicial registrado después del inicio de la obra, o sin registrar → no es incidencia.** Lo que cuenta es la fecha de **visita y firma** del CEE inicial (patrón 11).
- **CEE inicial (visita, firma o registro) posterior al inicio de la obra o a las pruebas RITE → NO es GRAVE; como mucho LEVE** (Fran, 08/11/2026, LOTE-2026-019: 26RES060_96 y _112). No bloquea el APTO ni obliga a regenerar el CIFO ni a rectificar el RITE; si hace falta, se explica en el escrito aclaratorio del lote. **Pero se AVISA siempre en el informe, por el IRPF del cliente**: la deducción de la DA 50ª LIRPF exige el CEE inicial expedido antes del inicio de las obras, y con uno posterior el cliente puede perderla (Fran, 15/11/2026). Se escribe la línea «⚠ IRPF: CEE inicial posterior a la primera factura (dd/mm) — el cliente puede perder la deducción».

### Qué NO es incidencia: no se registra ni se pide (Fran, 26/10/2026, 26RES060_186)
No se piden más cosas de las que se necesitan para justificar lo que entra en el ahorro:
- **Carné RITE del técnico firmante vacío («--»)**: no se le pide al instalador. El nº de carné **se saca de las MEMORIAS TÉCNICAS RITE** de esa empresa en otros expedientes (en su carpeta «7. LEGALIZACION RITE»: «D/Dña. … instalador/a con carné: NNN»; los certificados de eDICE lo traen siempre como «--», ahí no está), se guarda en su ficha (`PATCH /api/prescriptores/<id>/firmantes` con `tecnico_firmante_carnet_rite`) y se regeneran la Memoria RITE, el borrador y el CIFO. Solo si ninguna memoria lo trae se pregunta. (J.PORRERO-HIJOS: el carné del técnico estaba en las memorias de 26RES060_141 y _152.)
- **Caldera desmontada**: una foto con la caldera **desconectada** (humos sueltos, separada de la pared) vale para `FOTO_CALDERA_DESMONTADA`, aunque siga en el cuarto. No se pide la del hueco vacío. Y si en el sitio de la caldera está ya el equipo nuevo (mismo rincón que la foto del antes, sin caldera ni chimenea), esa foto vale como caldera desmontada aunque sea la misma del equipo nuevo (Fran, 27/10/2026, 26RES060_221). **Vale cualquier equipo nuevo, también el ACUMULADOR o depósito de ACS** puesto donde estaba la caldera: si ahí está el acumulador, la caldera claramente no está. Antes de registrar «falta la caldera desmontada», **compara el sitio de `FOTO_CALDERA_ANTES` con las fotos del DESPUÉS** (unidad interior, acumulador, depósito). Una foto rotulada «retirada» que aún enseña la caldera no anula a las otras (Fran, 04/11/2026, 25TER100_2: se registró LEVE por error).
- **ACS fuera del alcance** (`cambio_acs=false`, p. ej. un termo eléctrico): solo se justifica la calefacción. Ni placa, ni marca/modelo, ni fotos del equipo de ACS; que el CIFO diga «no aplica» basta.

## Entrada
Expediente por `numero_expediente` (ej. `25RES060_61`) o `drive_folder_id`. Si no se deduce, confirma RES060 (solo aerotermia) o RES080 (envolvente + instalaciones térmicas).

## Procedimiento

### 1. Comprobar salud del MCP de incidencias
Antes de empezar el alta, llama a `get_summary` (o `get_expediente`). Si responde "Session terminated"/"sesión expiró" → el MCP está caído: avisa de que hay que reconectarlo (claude.ai → Conectores → MCP BROKERGY → Desconectar → Conectar) y **no pierdas los hallazgos**: vuélcalos a `INCIDENCIAS_<num>_pendientes.md` en la carpeta del expediente para registrarlos cuando vuelva.

### 2. Resolver y leer estado
Lee el expediente en Supabase (cliente, instalador FK, equipos, `documentacion`, `seguimiento.estado_relleno`). Si hay campos en `pendiente`/`revisar`, **comprueba si siguen vigentes**: muchos quedan colgados de auditorías anteriores y ya están resueltos. Un `revisar` obsoleto se reporta como LEVE con la acción de actualizarlo; solo bloquea el APTO si el dato sigue realmente sin resolver.

### 3. Localizar documentos y leer el CIFO (versión correcta)
- **FUENTE CANÓNICA = la carpeta cuyo nombre TERMINA en "EXPEDIENTE CAE"** (sea `10. EXPEDIENTE CAE` o `<nº> - EXPEDIENTE CAE`): ahí debe estar todo completo y actualizado. Si hay varias, usa la que contenga la documentación real y más reciente; si está vacía/incompleta, cae a las subcarpetas numeradas.
- ⚠️ **Coge SIEMPRE la versión FIRMADA más reciente de cada documento, sobre todo el CIFO.** Si hay varias (`_pte`, `_fdo`, `_rev1`, `_rev2`…), elige la de **fecha de modificación más nueva entre las firmadas** (rev más alta, `_fdo` > `_pte`). **Auditar un CIFO viejo es un fallo**: arrastra SCOP/series/datos caducados. Nunca uses un `_pte` si existe una firmada.
- **Lee el CIFO completo** (Anexo I + FT). Aplica OCR a escaneados (Anexo cesión y Anexo I suelen serlo); nunca des un dato por "no encontrado" sin OCR.
- Aunque el CIFO sea el correcto, **puede traer un SCOP u otro dato mal**: contrasta SCOP/marca/modelo/serie con **fotos de placas** + **FT**, y comprueba que **estén TODAS las facturas**.

### 4. Matriz de Cruces (el 80% del valor)
- **Ref. catastral**: CIFO↔CEE↔cesión↔Anexo I↔catastro → ERROR
- **UTM**: cesión↔CIFO↔RITE↔catastro → ERROR. Excepción: diferencias < ~15 m sobre la MISMA parcela catastral (típico cuando el RITE trae las UTM de la JCCM y el CIFO las de Catastro) → WARNING con nota del origen del dato.
- **Marca/modelo aerotermia**: CIFO↔FT↔foto placa↔Anexo I → ERROR
- **Nº serie equipos**: CIFO↔informe fotográfico↔Anexo I → ERROR. ⚠️ **Serie ACS ≠ serie unidad exterior de calefacción** (el CIFO da las dos por separado, aunque sean misma marca/modelo).
  - **Assert duro:** `select numero_expediente from expedientes where id=:exp_id and instalacion->>'cambio_acs'='true' and instalacion->'aerotermia_acs'->>'numero_serie' = instalacion->'aerotermia_cal'->>'numero_serie';` debe dar **0 filas**. Si devuelve el expediente → la serie ACS está copiada de la de calefacción = ERROR/GRAVE (caso real 25RES060_57). Contrasta la serie ACS con la factura/placa del equipo o depósito ACS del informe fotográfico.
  - ⚠️ **ACS por la MISMA aerotermia + acumulador separado** (p.ej. SHP M PRO 010 + acumulador LAGO 100): NO es un termo independiente con modelo propio. `aerotermia_acs.aerotermia_db_id` apunta a la MISMA aerotermia de calefacción, `metodo_scop='independiente'` (Anexo VI/Caso 3) y SCOPdhw = COP_A7/55 × Fc (en **TER100/TER173**, × **0,9** fijo, no el Fc de la zona: un SCOPdhw de terciario calculado con 1,113 es ERROR). La serie del "equipo ACS" del CIFO es la del acumulador (distinta de la U. exterior). Caso real 25RES060_68.
  - ✅ **Interacumulador EXISTENTE sin placa legible → NO es incidencia** (Fran, 30/11/2026, 26RES060_253). El depósito que ya había y se reutiliza (`aerotermia_acs.acumulador_existente = true`, tipo «Acumulador»): el CIFO pone «Interacumulador existente» y **NO LEGIBLE** en la marca, el modelo o la serie que no se lean; el Anexo I **no** lleva su línea (no es un equipo que se instale) y la factura lo **conecta**, no lo suministra. Eso es lo correcto: no se pide su serie, no se marca el CIFO↔Anexo I como descuadre ni se cuenta «NO LEGIBLE» como serie repetida. Sí es incidencia: un depósito NUEVO (comprado, en la factura) marcado como existente para no pedirle la placa, o «NO LEGIBLE» en la serie de la bomba de calor.
- **SCOP calefacción**: CIFO↔Ficha↔FT (a Tª correcta: 35 suelo radiante / 55 radiadores) → ERROR
  - **SCOP del CEE FINAL ≠ SCOP del CIFO — depende de la ficha (Fran, 15/10/2026):** el rendimiento estacional (%) que declara el XML del CEE final para la aerotermia, frente al SCOP del CIFO (equivalencia % ↔ decimal = OK).
    - **RES060 → NO es incidencia (desde el 01/11/2026; antes era LEVE).** El ahorro sale de la fórmula del CIFO (`Dcal × S × (1/ηi − 1/SCOP)`) y el SCOP del CEE final no entra en él. **El CEE final de un RES060 no se cambia**: ni se registra incidencia ni se pide al certificador. Lo mismo vale para cualquier otro parámetro de las instalaciones del final (modelo, placas, rendimientos). (25RES060_79: 4,74 vs 4,47 y 26RES060_100: 4,84 vs 4,72 se registraron GRAVE el 14/10/2026, antes de este criterio.)
    - **RES080 → ERROR/GRAVE.** El ahorro sale de la diferencia entre el CEE inicial y el final (por uso o por vector), así que otro SCOP en el final cambia el ahorro declarado. Acción: corregir el `.cex` del final con el SCOP del CIFO, recalcular y volver a registrar; si cambia el ahorro, reemitir CIFO y ficha.
    - **TER100 → igual que RES060: NO es incidencia** (Fran, 04/11/2026, 25TER100_2: CEE final con 4,55 frente a 4,30 del CIFO). La TER100 es un clon de la RES060 en terciario: el ahorro sale de la fórmula del CIFO (`AE_C + AE_ACS + AE_CAP`) y el SCOP del CEE final no entra. El final no se cambia ni se pide al certificador.
    - Las demás fichas (RES093, TER173) siguen como ERROR mientras no se decida otra cosa.
- **SCOPdhw**: CIFO↔Ficha↔Anexo IV/VI ficha RES060 → ERROR
- **Tª impulsión↔emisor** (35 suelo radiante / 55 radiadores, verificado con RITE/factura) → ERROR
- **Dcal**: CIFO↔CEE → ERROR · **DACS**: CIFO↔Ficha↔solicitud iguales y calculadas con el criterio del punto siguiente → ERROR
- **DACS — criterio de los VERIFICADORES (19/10/2026, sustituye al del 17/09/2026):** con el ACS en alcance, la DACS se calcula con los **LITROS/DÍA que declara el CEE** («Demanda diaria de ACS a 60°», `<DemandaDiariaACS>` en el XML; en el PDF, apartado *Instalaciones de Agua Caliente Sanitaria*): `DACS = L/D · 0,001162 · 365 · 46` **sin N_P** (modo **L/D** de la app; el CIFO dice que sale del certificado). Motivo: con los MISMOS litros/día, CE3X 2.3 y 3.x dan demandas por m² distintas (26RES060_113: 112 l/día y 13,23 frente a 22,90 kWh/m²·año), así que la cifra estable es la de los litros.
  - Compara la demanda de ACS (kWh/m²·año) del CEE inicial y del final (`Demanda/EdificioObjeto/ACS` en CE3X 2.3, `Indicadores/Demanda/Acs` en 3.x). **Si difieren (> 2 %)**, la DACS tiene que ir por L/D: CIFO, Ficha o solicitud con la DACS por m² del XML (inicial o final) o por dormitorios (CTE) → **ERROR/GRAVE**: pasar el expediente a L/D, regenerar CIFO, Anexo I, Convenio y ficha, y volver a firmarlos (el ahorro cambia). **Si coinciden**, la DACS por XML del inicial × S sigue valiendo: no se cambia.
  - Expedientes creados desde el 19/10/2026: van por defecto en L/D; otro método → WARNING (pregunta por qué).
  - Los litros salen del CEE **inicial**; si no los trae, del final. Litros distintos en los dos CEE → **WARNING** (el técnico tiene que igualarlos). CIFO en L/D cuyos litros no coinciden con los del CEE → **ERROR**. Sin XML, los litros se leen en el PDF del CEE (apartado *Instalaciones de Agua Caliente Sanitaria*): en L/D el XML no se exige (patrón 11).
  - En la app: `node implementation/backend/scripts/dacs_litros_pendientes.mjs` (en seco) lista los pendientes que hay que pasar a L/D.
- **AETOTAL**: **Ficha↔CIFO↔solicitud de verificación → ERROR** (los tres, al kWh, patrón 10). El **Anexo de Cesión queda FUERA** de este cruce: su ahorro es estimado y no tiene que cuadrar al kWh (ver Severidades).
- **Inversión (Σ facturas s/IVA)**: facturas↔ficha↔solicitud → ERROR
- **Fechas inicio/fin** (regla, Fran 16/11/2026: inicio = lo PRIMERO entre las facturas de la obra —también un anticipo o el material; no las que no son de la obra, como una bancada— y las pruebas RITE; fin = lo ÚLTIMO de las mismas) → ERROR
- **Identidad cliente** (nombre+NIF): cesión↔CIFO↔Anexo I↔factura↔RITE↔titularidad. El titular = cedente (el contacto no es titular) → ERROR
- **No sobrefinanciación** (CAE + subvención ≤ inversión) → WARNING · **Dirección postal** → WARNING · **Vida útil 15 / CNAE** (RES060→4322, RES080→4121) → WARNING
- **S (superficie)**: usa SIEMPRE la `SuperficieHabitable` de los XML del CEE, no la de catastro. Comprueba que `consumo total (kWh/año) = consumo (kWh/m²·año) × S` en el CIFO.

### 5. Patrones de fallo del verificador (cazar siempre)
**Los 6 clásicos:** 1. Fecha inicio distinta de lo primero entre la primera factura y las pruebas RITE, o fin anterior a la última factura o a las pruebas (patrón 20). 2. SCOPcal no justificado / falta Tª impulsión. 3. Inversión ≠ ficha/anexo/solicitud. 4. Falta XML demanda ACS si el CIFO lo exige. 5. SCOPcal de la FT sin condiciones de cálculo. 6. SCOPdhw no según Anexo IV/VI ficha RES060.

**Los 7 nuevos — lecciones del requerimiento Marwen CAE-1602 / LOTE-2026-004 (10/08/2026):**

7. **Placa de caldera ilegible o ausente → ERROR (no LEVE).** El ηi solo se sostiene con la placa de características. "Defecto de forma" = foto borrosa, cortada, sin marca/modelo/potencia legibles o con el modelo deducido. Abre la foto y **léela tú**: si tú no puedes, el verificador tampoco. Aplica también a la caldera que **se mantiene** en hibridación (RES09x). Sin placa: exige ficha técnica/homologación del fabricante + declaración responsable del titular. **Y la foto de la caldera INSTALADA en su sala** (`FOTO_CALDERA_ANTES`, regla 162, 23/10/2026): clara, no demasiado cerca, la caldera entera y su emplazamiento (el cuarto, tuberías, salida de humos). Un primer plano del frontal no prueba que estuviera montada ni dónde → **ERROR**, igual que la placa.
8. **SCOPdhw ficha ≠ SCOPdhw CIFO → ERROR.** Cruza SIEMPRE los dos documentos campo a campo (no solo el CIFO). Y si `cambio_acs=false`, ambos deben decir "no aplica": copiar el SCOP de calefacción en el hueco de ACS es el fallo típico de plantilla (caso 26RES060_105: ficha 3,70 / CIFO 2,86).
9. **Fechas inicio y fin: ficha = CIFO = solicitud de verificación.** No basta con que la ficha y el CIFO cuadren entre sí — el trío tiene que ser idéntico (caso 26RES093_3: CIFO 29/04 vs ficha y solicitud 23/04).
10. **Inversión: cuadrar las TRES cifras** — Σ facturas s/IVA = importe de la ficha = importe de la solicitud de verificación del lote. El verificador las suma y las compara. Si hay partidas no elegibles, deja escrito qué se excluyó y por qué (caso 26RES080_53: 37.745,20 / 38.038,87 / 39.726,41 €). Ojo: una partida de un servicio sin ahorro declarado NO es «no elegible»; computa (patrón 21).
11. **CEE inicial previo a la obra: depende de la ficha** (Fran, 01/11/2026, 26RES060_156).
    - **Cuenta la fecha de VISITA y de FIRMA del CEE inicial, no la de REGISTRO.** El certificado existe desde que el técnico lo firma. Visita o firma posteriores al inicio de la actuación o a las pruebas RITE → **WARNING/LEVE** como mucho, en cualquier ficha (Fran, 08/11/2026; antes era GRAVE): no bloquea el APTO y se explica en el escrito aclaratorio del lote.
    - **RES080 → además hace falta el JUSTIFICANTE DE REGISTRO** en el órgano de la CCAA (punto 7 de la ficha).
      - Sin justificante (`cee_ini_registro_ok=false` o `seguimiento_cee_inicial != 'REGISTRADO'`) → **ERROR/GRAVE**.
      - Registro **posterior al inicio**, con la visita anterior → **válido, se defiende**. El RD 390/2021 da un mes desde la firma para registrar (Fran, 05/11/2026, 26RES080_44: firma 15/04, inicio 27/04, registro 13/05).
        - Dentro del mes → no es incidencia; se explica en el escrito aclaratorio del lote.
        - A más de un mes de la firma → LEVE.
    - **RES060 → el registro NO limita.** Se puede presentar con el CEE final registrado y un CEE inicial **sin registrar**. Un registro posterior al inicio de la obra, o que no haya registro, **no es incidencia**. (26RES060_156 se dio NO APTO por esto el 31/10/2026 y era APTO.)
    - **Los .XML del CEE inicial y final solo se exigen cuando el ACS se justifica con el XML** (Fran, 30/10/2026, LOTE-2026-016 [el 015 hasta el 03/11]): `cee.acs_method='xml'` y `instalacion.cambio_acs=true`. Entonces faltar en «EXPEDIENTE CAE» → **ERROR/GRAVE** (es la prueba de la DACS). Por dormitorios (CTE), por litros/día o con el ACS fuera de alcance, que falten **no es incidencia**: ni se registra ni se pide. Sin método guardado, se exigen. El paquete del verificador aplica el mismo criterio (`acsPorXml` en `envioGestorService.js`).
12. **Anexo de cesión / Anexo I sin firma o con firmante o beneficiario equivocado → ERROR.** Abre el PDF y comprueba que hay panel de firmas (o firma manuscrita + DNI de ambos), que el beneficiario/propietario inicial del ahorro es el titular real y que coincide con el Anexo I del listado de cesión del lote. Un anexo generado y no firmado que se cuela en el lote tumba la actuación entera.
13. **RES09x — `Cb` calculado con `th` de RES220/RES230 → ERROR AUTOMÁTICO.** Esa columna se titula *"Horas en calefacción anuales (th)"* y sus notas 3 y 4 dicen *"Solo a efecto informativo del dato utilizado para el cálculo de Dcal"*: es la duración de la temporada, no horas equivalentes. El método correcto es el **Reglamento (UE) 813/2013, Anexo III, punto 4.c)**: `Pdesignh = QH / HHE`, con **HHE = 2.066 h (clima medio) / 2.465 h (frío) / 1.336 h (cálido)** — usando el clima en que la FT declara el SCOP adoptado. **Asserts:** (a) `Pdesignh / S` entre 50 y 120 W/m² (S = la del CEE, la de la ficha); (b) `Cb` entre 0,70 y 0,90 — un Cb > 0,95 deja a la caldera < 5 % de la energía y eso no es una hibridación; (c) el clima del SCOP y el de las HHE deben ser el MISMO. Ver detalle en `generar-anexo-cifo`. *Caso 26RES093_3: 0,972 declarado → 0,812 corregido.*
14. **Clima del SCOP: contrasta la nota al pie de la ficha técnica.** El CIFO suele imprimir "Condiciones equivalentes en calefacción: Cálido" por plantilla, mientras la FT declara el SCOP en *"condiciones climáticas promedio"*. Discrepancia FT↔CIFO en el clima = ERROR: arrastra el SCOP y, en RES09x, también las horas equivalentes.
15. **Presupuestos anteriores al CEE inicial.** Si el presupuesto es anterior a la visita/firma del CEE inicial (en RES080, también a su registro) y NO lleva fecha ni firma de aceptación, **no lo trates como "presupuesto aceptado"** y **mantén la carpeta `0. PRESUPUESTO` FUERA de la carpeta "EXPEDIENTE CAE"**. Si se cuela en el lote, el verificador puede tomar esa fecha como inicio de obra y concluir que el CEE inicial se hizo con la obra empezada. → WARNING con la acción de no aportarlo (caso 26RES080_47: presupuestos 19-20/05 vs CEE inicial 18/06).
16. **Reparto de facturas entre cotitulares (proindiviso).** Cuando el instalador factura la actuación dividida entre varios cotitulares para que cada uno se deduzca su parte en el IRPF: carga **TODAS** las facturas como inversión, exige **autorización firmada por todos los cotitulares** designando perceptor único + copia de sus NIF, y añade al PDF de facturas una **nota explicativa** de que el reparto es solo fiscal y que ni la actuación ni el ahorro se fraccionan. La acreditación registral/catastral de la cotitularidad es **refuerzo (LEVE)**, no requisito. Comprueba la no sobrefinanciación contra la suma de las 8 (o N) facturas, no contra la parte del titular.
17. **DACS con las demandas de ACS de los dos CEE distintas y SIN ir por litros/día → ERROR.** Marwen levantaba la DACS del CEE final como inexactitud importante (CAE-1712 nº7, CAE-1713 nº3 y nº6) y desde el 19/10/2026 los verificadores piden, en ese caso, calcularla con los litros/día que declara el certificado (modo L/D). Compara siempre la demanda de ACS de los dos CEE (criterio completo en el punto 4).

**Lecciones del informe de inexactitudes Marwen CAE-2035 / LOTE-2026-015 (09/11/2026)** — detalle, casos y cómo se piden: [comun/fotos-unidad-exterior-y-caldera-desmontada.md](comun/fotos-unidad-exterior-y-caldera-desmontada.md):

18. **Otros aparatos en la foto de la UNIDAD EXTERIOR.** Abre `FOTO_UNIDAD_EXTERIOR` y mira si salen splits u otras unidades exteriores junto a la bomba de calor (26RES060_157: dos splits al lado y el CEE con un 0 % refrigerado → «no queda justificada la situación anterior»).
    - Si dan servicio a la vivienda y el CEE inicial no tiene refrigeración → **ERROR**: se corrige el CEE.
    - Si dan servicio a espacios no habitables que el CEE deja fuera → **WARNING**: comentario en el Anexo Fotográfico que lo diga, o una foto nueva encuadrada solo con la bomba de calor.
    - Sin saber a qué dan servicio → **WARNING**, y se pide la foto encuadrada.
19. **Desmontaje de la caldera que no se ve claro → ERROR.** `FOTO_CALDERA_DESMONTADA` tiene que demostrar, sin duda, que la caldera ya no está en su sitio (nº1, en tres expedientes del mismo lote). Vale:
    - el hueco desde el mismo ángulo que `FOTO_CALDERA_ANTES`, con referencias reconocibles (pared, azulejo, suelo, soporte, tomas taponadas);
    - el equipo nuevo en ese mismo sitio;
    - la caldera ya desmontada con su placa legible y el mismo nº de fabricación que la del antes.

    Y además, el **comentario del apartado** en el Anexo (`anexo_comentarios.FOTO_CALDERA_DESMONTADA`), con los números de foto con los que se compara. Sin comentario, o con un trozo de pared sin referencias → ERROR. Si el comentario dice que **se reformó la vivienda entera** → ERROR: se dice «se reformó el cuarto de calderas», o el verificador lee un RES080.

**Lecciones del informe de inexactitudes Marwen CAE-2078 / LOTE-2026-019 (12/11/2026).** El detalle, los casos y cómo se contestó están en [comun/fechas-inversion-y-scop-justificados.md](comun/fechas-inversion-y-scop-justificados.md).

20. **Fecha de inicio POSTERIOR a la PRIMERA factura → ERROR**, aunque esa factura sea de acopio de material o un anticipo: es el «primer compromiso en firme» del RD 36/2023. El inicio es lo primero entre esa factura y las pruebas RITE.
    - Hay que mirar cómo se llegó al inicio. Una factura con `motivo_no_inicio` (MATERIAL / ANTICIPO) o un `fecha_inicio_cifo_manual` que lo retrasa → **ERROR**: se quita la marca, se recalcula y se rehacen el CIFO, la Ficha RES y el Anexo I.
    - Casos: 26RES060_114 (declarado el 27/07, acopio del 24/05) y 26RES060_180 (declarado el 29/10, anticipo del 14/09).
    - **Un ALBARÁN citado en una factura también abre** (Fran, 20/11/2026): si su fecha es la primera de todas, el inicio es la del albarán (fijado con `fecha_inicio_cifo_manual` y su aclaración en «Hitos»). Un `fecha_inicio_cifo_manual` que ADELANTA el inicio a un albarán es correcto, no un ERROR. Caso: 26RES060_188 (albarán Hidrofil del 24/09).
    - **Unas pruebas RITE anteriores a la primera factura SÍ abren la actuación** (Fran, 16/11/2026: «la primera de todas las facturas relacionadas con esto, la bancada no, o el RITE si lo hay»). El 15/11 se dijo lo contrario y se corrigió al día siguiente: un CIFO que declara de inicio esas pruebas está BIEN. Una factura que no es de la obra (la bancada del 26RES060_150) no abre.
    - Un CEE inicial posterior a esa primera factura **NO es GRAVE**, como mucho LEVE (Fran, 15/11/2026, igual que el patrón 11): no bloquea el APTO, no se retrasa el inicio para taparlo y, si hace falta, se explica en el escrito aclaratorio del lote.
21. **Inversión que deja fuera una partida de las facturas → ERROR.** El verificador suma las facturas partida por partida, y una partida de un servicio sin ahorro declarado también computa.
    - Caso: 26RES060_114, un vaso de expansión de ACS de 41,30 € fuera; se aceptó la cifra del verificador.
    - Solo se excluye algo ajeno a la actuación, con el «sí» de Fran y escrito.
22. **SCOPcal declarado que NO está escrito en ninguna ficha anexa → ERROR.** Si la ficha comercial trae otro número (típico: el SCOP a 35 °C o en clima medio, cuando se declara a 55 °C en cálido por llevar radiadores), falta la ficha de producto 811/2013 o el EPREL con el ηs,h que se usa.
    - Caso: 26RES060_121, Dual Clima 19HT, ficha comercial 4,64 a 35 °C frente a 4,38 a 55 °C cálido.
    - Abre el PDF de fichas técnicas del CIFO y busca el ηs,h que da el SCOP declarado. Si no está, se añade esa página.
23. **SCOPdhw sacado de la tabla comercial, o EPREL con OTRO nombre de modelo sin prueba de equivalencia → ERROR.**
    - El SCOPdhw es ηwh en clima cálido del EPREL × 2,5.
    - Si el modelo comercial no coincide con el del EPREL, tiene que ir anexa la etiqueta energética del modelo comercial, con los mismos datos que el registro.
    - Caso: 26RES060_181, Legato CHWSG200CNMREP = Climer EH200P 444, 3,18 y no 3,55.
24. **CEE final sin etiqueta en el paquete → LEVE si está inscrito.** Se aporta el justificante de registro y se pide la etiqueta a la JCCM. Sin justificante de registro → ERROR. Caso: 26RES060_228.

### 6. Firmas y subvenciones
Firmante correcto por documento (Ficha = rep. legal SO · Anexo I cesión = BROKERGY + rep. legal SO · Anexo cesión = BROKERGY + cliente · Informe fotográfico = BROKERGY · Anexo I actuación = CLIENTE · CIFO = rep. legal instalador, con certificado de REPRESENTANTE si es sociedad · RITE = instalador). Firmante incorrecto = ERROR; PDF aplanado no validable = INFO. No sobrefinanciación; si el Anexo I marca subvención → exigir justificante de registro.
- **CIFO de una SOCIEDAD firmado con certificado PERSONAL → ERROR/GRAVE** (Fran, 04/11/2026: el verificador lo levantó en J.PORRERO-HIJOS, S.L.). Si quien tiene que firmar el CIFO es una persona jurídica (CIF por letra: S.L., S.A., S.Coop.…), lo firma su **representante legal con el certificado de REPRESENTANTE** —el que dice `(R: <CIF de esa empresa>)`—, nunca el certificado personal del administrador ni del técnico, aunque sea la misma persona. Un **autónomo** sí firma con su personal. Con delegación RITE, el CIF que cuenta es el de la empresa a la que se le pidió la firma (`cert_cifo_firmante_rol`; sin sello, vale cualquiera de las dos). No se mira a ojo en el visor: se lee del certificado con
  ```bash
  node implementation/backend/scripts/auditar_firma_cifo.js --expte=NNN
  ```
  `MAL` → GRAVE, con la acción **volver a pedir la firma del CIFO** al instalador por el popup «Enviar al instalador» (modo requerimiento: anula la firma anterior) indicándole que firme con el certificado de representante de la empresa. `¿?` (manuscrito o aplanado) → se mira a mano. El Certificado RES080 lo firma BROKERGY y el script exige `R: B19350222`.
- **Excepción RES080 con dirección facultativa:** si el CIFO se emite como certificado final de obra del **técnico redactor de BROKERGY** y el propio documento identifica a la empresa instaladora y declara que es ella quien suscribe el certificado RITE, no es un ERROR automático → **LEVE**, con la acción de confirmar el criterio con el Sujeto Obligado antes de cerrar el lote.
- Firma manuscrita: exige foto del DNI de **ambos** firmantes dentro del mismo PDF. Si están → OK; si falta uno → LEVE.

### 7. Checklist de DATOS y SLOTS en Supabase (verificar siempre)
- **Slots de documentos enlazados** (o la app los da por no cargados): `anexo_i_signed_link`, `anexo_cesion_signed_link`, `cert_rite_signed_link`, `anexo_fotografico_signed_link`, `cert_cifo_signed_link`, `ft_aerotermia_cal_link`, `ft_aerotermia_acs_link`, `justificante_titularidad_link`, y **cada `facturas[].drive_link`**. Slot NULL con PDF existente → WARNING; sin documento → ERROR/pendiente.
- **`ficha_res060_signed_link` es la excepción:** NULL → **no es incidencia** (ni LEVE ni informativo; no se menciona). La ficha se genera después de la auditoría y se manda a firmar al Sujeto Obligado.
- **Instalador en las FK reales**: `expedientes.instalador_asociado_id` Y `oportunidades.instalador_asociado_id` (no solo el JSON). NULL → ERROR.
- **Certificador: se mira en `expedientes.cee->>'certificador_id'`** (el selector «Certs. energéticos» del módulo CEE), **NO** en `oportunidades.certificador_asociado_id`, que es un campo antiguo que casi nadie rellena (24 de 364 el 04/11/2026). Con `cee.certificador_id` puesto, el certificador está asignado: **no es incidencia** (25TER100_2: se registró como LEVE por error).
- **Bloque ACS vs CIFO**: modelo, `numero_serie` (≠ el de calefacción), SCOPdhw y `metodo_scop` (VI=independiente / IV=conjunto) coinciden con el CIFO/FT. Catálogo que no cuadra → ERROR (fila de catálogo mal).
- **Caldera antigua**: `rendimiento_id` coherente con la placa (combustible, año, **condensación/sin condensación**). Mal puesta → ERROR (cambia ηi y AETOTAL).
- **Facturas**: todas las que existan, archivadas y enlazadas. Falta de una existente → ERROR/GRAVE.
- **RES080**: transmitancias U (ventanas/muros/cubierta/suelo) CEE inicial↔final↔CIFO RES080 (ERROR si no cuadran); fotos antes/después; m² coherentes; FT del material con U declarada.

### 8. Registrar incidencias + veredicto
- **Antes del veredicto, corre los asserts duros** (mínimo: serie ACS ≠ serie calefacción del punto 4). Cualquier assert que falle = ERROR/GRAVE automático aunque el resto cuadre.
- **Limpia antes de registrar.** Llama a `listar_incidencias` y revisa las abiertas una a una: las que ya estén resueltas o hayan quedado obsoletas se **eliminan** (`eliminar_incidencia`) o se reformulan (`editar_incidencia`) — no se dejan acumulando ruido. Reclasifica con `editar_incidencia` en vez de borrar y volver a crear cuando solo cambie la severidad o el texto.
- Por cada hallazgo ERROR/WARNING → `registrar_incidencia` (o `registrar_incidencias` en bloque) con `numero`, `texto` (qué está mal + acción), `severidad` GRAVE/LEVE, `procedencia=AGENTE_IA`. **Idempotencia**: `get_expediente` antes para no duplicar abiertas; si `get_expediente` no responde, no registres a ciegas y deja el fichero de pendientes.
- **Veredicto — el corte es el envío al Sujeto Obligado:**
  - **APTO (listo para enviar al SO y a verificación)** si **0 GRAVE** y ningún dato del expediente queda sin resolver. **La Ficha RES060/080 pendiente de generar o de firma del SO NO impide el APTO y tampoco se lista como LEVE ni como «qué falta»: no cuenta.** Los LEVE se listan como tareas antes/durante el envío, pero no bloquean.
  - **NO APTO** si hay algún GRAVE. Lista priorizada, GRAVE primero, cada uno con su acción correctiva.
  - Di siempre explícitamente qué falta para el envío al SO y qué queda para después.
- **APTO no es DOC. COMPLETA.** Con un APTO, *propones* pasarlo. Solo si Fran lo pide («pásalo a DOC.
  COMPLETA», «valídalo todo») se hace, y entonces **primero se VALIDA cada documento firmado** (el ✓ de
  la app, que los copia a «10. EXPEDIENTE CAE») y **después** se cambia el estado. Pasos y campos:
  [comun/pasar-a-doc-completa.md](comun/pasar-a-doc-completa.md) (regla 196).
- **Revisión de la revisión**: tras subsanación, vuelve solo sobre lo marcado y confirma (la incidencia la cierra el usuario en la app).

### Salida: el registro vivo es la app (informe Excel/PDF = OPCIONAL, solo bajo petición)
La **fuente de verdad operativa** son las incidencias registradas en el MCP/app (se ven en rojo/ámbar y se cierran allí) + el veredicto en el chat. **NO generes** el informe Excel/PDF por defecto: duplica la información y puede quedar desactualizado respecto a la app.
- Genera el informe Excel+PDF **solo si el usuario lo pide explícitamente** (p.ej. "genérame el PDF/Excel del informe", "necesito el informe para enviar a X"). Casos típicos: handoff externo (verificador, Sujeto Obligado) o snapshot/archivo a una fecha.
- Cuando se pida: usa la plantilla `00. AUDITOR CAE\PLANTILLA_Informe_Auditoria_CAE.xlsx`, hojas **Checklist** [Cód./Categoría/Control/Doc./Estado/Detalle/Acción] + **Datos extraídos** + **Resumen** (conteo ERROR/WARNING/OK y veredicto), y un **PDF** resumen accionable con ERROR primero. Guárdalo en la carpeta del expediente (`01. BROKERGY-APP EXPEDIENTES\...\<expediente>`), sustituyendo el informe previo si lo hay, y avísalo.

## Reglas no negociables
- No corregir datos (eso es rellenar): solo leer, clasificar y registrar.
- Trabaja desde la carpeta que acaba en "EXPEDIENTE CAE" y audita SIEMPRE la versión FIRMADA más reciente del CIFO (rev más alta, `_fdo`>`_pte`, por fecha). Auditar una versión vieja = fallo.
- El CIFO manda sobre el catálogo. ACS ≠ calefacción (serie/modelo/SCOP propios). Condensación por el modelo real. Contrasta SCOP/modelos con fotos + FT y confirma que estén todas las facturas.
- **Lo que cuadra al kWh es CIFO = Ficha RES060/080 = solicitud de verificación.** El Anexo de Cesión lleva un ahorro ESTIMADO: no se cruza al kWh y su desviación no se reporta.
- **DACS por LITROS/DÍA del CEE** (verificadores, 19/10/2026). Demandas de ACS distintas en el CEE inicial y el final → la DACS va por L/D (litros del inicial · 0,001162 · 365 · 46); por m² o por dormitorios → ERROR. Iguales → vale la del XML inicial × S. Nuevos expedientes: L/D por defecto.
- **APTO = 0 GRAVE.** Exige datos correctos y coherentes, slots enlazados, instalador en FK y facturas completas — **pero NO exige la Ficha RES060/080**, que se genera después y la firma el Sujeto Obligado. No inventes bloqueos con pasos que van después del envío al SO.
- Antes de dictaminar, **limpia las incidencias obsoletas** del expediente. Una lista de incidencias que no refleja la realidad vale menos que ninguna.
- ERROR→GRAVE, WARNING→LEVE. **Procedencia:** `AGENTE_IA` si el hallazgo es tuyo; `VERIFICACION` si trasladas un requerimiento del organismo verificador; `GESTOR_AUTONOMICO` si viene de la CCAA. Al trasladar un requerimiento externo: **una incidencia por punto** (nunca agrupes), encabezada con `[VERIFICACIÓN <organismo> · <cód. expte> · Inexactitud nº<n> (importante/no importante) · <fecha> · Act.<n>]`, y mapea *inexactitud importante → GRAVE* / *no importante → LEVE*. Usa `registrar_incidencias` (plural) para el alta en bloque. Si el informe afecta a varias actuaciones del mismo lote, **replica el punto en cada expediente afectado** (el nº de "actuación relacionada" del informe se resuelve con el Plan de Verificación).
- Comprobar salud del MCP antes de registrar; si está caído, volcar a fichero de pendientes.
- **Salida = app + chat.** El informe Excel/PDF NO es automático: solo se genera si el usuario lo pide. Las incidencias en la app son el registro único; el chat lleva el veredicto y la lista priorizada.
- CNAE: RES060→4322, RES080→4121. Intermediario: Soluciones Sostenibles para Eficiencia Energética, SL.