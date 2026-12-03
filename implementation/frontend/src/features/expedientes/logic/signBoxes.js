// ============================================================
// signBoxes.js — Recuadros de firma EXACTOS por tipo de documento.
//
// Coordenadas en puntos PDF (origen abajo-izquierda), extraídas de PDFs de
// referencia marcados a mano por el usuario (carpeta `plantillas/CUADRO FIRMA`,
// 2026-07-08) leyendo la anotación "Square" roja con PyMuPDF. Para RES080/RES093
// (sin referencia directa) se derivaron localizando el texto ancla "Firma
// electrónica" en un PDF generado de prueba y aplicando el mismo offset
// anchor→caja medido en la referencia real de RES060 (misma tabla/CSS).
//
// Al pasar `fixedBox` a FirmarConCertificadoModal, el recuadro se sitúa YA
// (sin escanear texto) y el botón "Firmar con Autofirma" queda activo desde el
// primer instante — un solo click. Si el documento cambia de plantilla, estas
// coordenadas hay que re-derivarlas (ver plantillas/CUADRO FIRMA).
//
// `page` es 1-based (misma convención que initialPage/signatureAnchor).
//
// Los decimales de aquí son informativos: Autofirma exige ENTEROS en las coordenadas
// (las lee con Integer.parseInt y, si falla, firma en invisible), así que
// FirmarConCertificadoModal las redondea hacia fuera antes de mandarlas.
// ============================================================

export const SIGN_BOXES = {
    // Certificado CIFO (RES060), firma del instalador — SubirCifoView.jsx.
    cifo_res060: { page: 2, llx: 318.92, lly: 87.40, urx: 545.74, ury: 147.94 },

    // Anexo I (individual, cliente) — FirmarAnexosView.jsx.
    //
    // Hay DOS: el impreso OFICIAL del Ministerio (4 páginas, la firma en la 4ª) y la
    // maqueta anterior (3 páginas). Se elige por el nº de páginas del PDF que se está
    // firmando — ver `anexoISignBox()` — porque en Drive conviven los dos: un
    // expediente puede tener un borrador del formato viejo esperando firma, y ahí la
    // caja nueva pondría la rúbrica en una página que no existe.
    //
    // La OFICIAL sale del campo de firma de la propia plantilla
    // (`plantillas/Anexo I de las fichas_DR subvenciones.pdf`), medido con PyMuPDF.
    anexo_i_oficial: { page: 4, llx: 122.10, lly: 352.08, urx: 390.31, ury: 399.49 },
    anexo_i: { page: 3, llx: 57.10, lly: 80.20, urx: 284.57, ury: 155.74 },

    // ANEXO A oficial (03/12/2026): el impreso que sustituye al Anexo I. 3 páginas,
    // firma en la 3ª, en el hueco entre la línea de la fecha (y≈367) y el "Fdo.:"
    // (y≈297). Medido con PyMuPDF sobre plantillas/AnexoADeclaracionResponsable.pdf.
    // Tiene las MISMAS 3 hojas que la maqueta vieja del Anexo I: se distinguen por
    // quién produjo el PDF (`oficial`: lo rellenó pdf-lib), ver `anexoISignBox()`.
    anexo_a_oficial: { page: 3, llx: 116, lly: 300, urx: 396, ury: 360 },

    // Anexo de Cesión de Ahorros — las DOS columnas de `.conv-sign-grid` (docGenerators.js).
    // Coordenadas medidas sobre un PDF generado real (25RES080_25, 2026-07-27) con PyMuPDF:
    // el `.conv-sign-box` de cada columna ocupa y[51.4, 175.2] pt, y las columnas van de
    // x[27.0, 285.8] y x[309.8, 568.5] (2 columnas iguales, gap 32px, padding 36px sobre
    // 794px de ancho → 0.75 pt/px). Aquí se recortan hacia dentro para no pisar los bordes.
    //   _cesion            = columna izquierda, EL CEDENTE  → la firma el cliente.
    //   _cesion_cesionario = columna derecha,   EL CESIONARIO → la contrafirma de Brokergy.
    anexo_cesion: { page: 2, llx: 27, lly: 52, urx: 285, ury: 175 },
    anexo_cesion_cesionario: { page: 2, llx: 310, lly: 52, urx: 568, ury: 175 },

    // Anexo Fotográfico — la caja "FIRMA DEL ANEXO FOTOGRÁFICO" de la PORTADA
    // (anexoFotograficoDoc.js). La portada es siempre la página 1 y `.af-firma`
    // va anclada al fondo (`margin-top:auto`), así que la caja no se mueve por
    // muchas actuaciones que liste el índice — medido con Puppeteer (A4, margen
    // 0, 96 dpi) con 1 y con 8 actuaciones: idéntica en las dos.
    //   `.af-firma-box` ocupa x[56.68, 538.58] · y[73.60, 186.98] pt; aquí se
    // recorta a su área interior (padding 6mm/9mm) y a la MITAD DERECHA, que es
    // la que queda libre: el rótulo "FIRMADO POR" vive arriba a la izquierda.
    anexo_fotografico: { page: 1, llx: 276, lly: 91, urx: 513, ury: 170 },

    // Anexo I · Listado Cesión (LOTE) — página 1, apaisada. DOS firmas:
    //   _proveedor = columna izquierda (EL PROVEEDOR / BROKERGY), la firma Brokergy antes de enviar.
    //   (por defecto)= columna derecha (el S.O.), la firma el Sujeto Obligado.
    // El bloque de firmas va ANCLADO al pie de la hoja con un hueco fijo bajo cada
    // rótulo (anexoListadoHtml.js), así que la casilla no se mueve con el nº de filas.
    // Medido el 12/11/2026 con 1, 5 y 10 actuaciones: rótulos en y 117–124 pt
    // («BROKERGY», la 2ª línea del Proveedor, en 110), centrados en x 233,5
    // (PROVEEDOR) y 606,5 (S.O.); el hueco llega hasta y 39. Antes iba en y 188–269,
    // que en un lote de 10 caía ENCIMA de las filas 8 y 9 (LOTE-2026-018). La casilla
    // nueva también cae en blanco en los PDF de la maqueta anterior (la de 10 filas
    // se firmó en y 39–105). Tras tocarlo: `node implementation/backend/scripts/check_anexo_listado_firmas.mjs`.
    anexo_i_listado: { page: 1, llx: 504, lly: 42, urx: 710, ury: 106 },
    anexo_i_listado_proveedor: { page: 1, llx: 131, lly: 42, urx: 337, ury: 106 },

    // Fichas RES/TER del lote (firma el S.O.) — una por tipo de ficha.
    //
    // Las _oficial salen del CAMPO DE FIRMA de la propia plantilla del Ministerio
    // (`plantillas/Ficha RES0xx.pdf`), leído con PyMuPDF: son las coordenadas que el
    // impreso reserva para la firma, no una estimación. Las otras son las de la
    // maqueta anterior y siguen vivas para los borradores que ya estén en Drive.
    // Se elige por el nº de páginas del PDF (ver `fichaSignBox`).
    ficha_res060_oficial: { page: 3, llx: 258.33, lly: 680.80, urx: 516.99, ury: 709.39 },
    ficha_res080_oficial: { page: 2, llx: 220.01, lly: 493.32, urx: 517.29, ury: 513.19 },
    ficha_res093_oficial: { page: 3, llx: 258.31, lly: 599.35, urx: 517.10, ury: 627.80 },
    ficha_ter100_oficial: { page: 4, llx: 229.48, lly: 220.69, urx: 516.96, ury: 240.52 },
    // TER173: la tabla de fechas y representante NO cae en la misma página que la
    // del resultado (que es la 4), sino en la 5 — al contrario que en la TER100.
    // Aquí no hay maqueta clásica: esta ficha nació con el impreso ya publicado
    // como formulario, así que no existen borradores del formato anterior.
    ficha_ter173_oficial: { page: 5, llx: 258.35, lly: 619.13, urx: 516.96, ury: 647.59 },

    ficha_res060: { page: 3, llx: 254.12, lly: 709.20, urx: 518.90, ury: 729.20 },
    ficha_res080: { page: 2, llx: 254.12, lly: 523.20, urx: 518.90, ury: 543.20 }, // derivada
    ficha_res093: { page: 3, llx: 254.12, lly: 709.20, urx: 518.90, ury: 729.20 }, // idéntica a RES060
    // TER100: la ficha del terciario tiene tres apartados de cálculo (uno por
    // servicio) y ocupa 5 páginas, con la tabla del representante en la PÁGINA 4.
    // Coordenadas medidas con PyMuPDF sobre el PDF que genera fichaTer100Html.js
    // (localizando "Firma electrónica" y las verticales de su fila): la celda del
    // valor va de x=230 a x=520 y la fila ocupa y[276..297] en coordenadas PDF.
    // Se recorta un punto hacia dentro para no pisar los bordes.
    ficha_ter100: { page: 4, llx: 232, lly: 278, urx: 518, ury: 295 },

    // Solicitud de Verificación (LOTE, PDF subido) — plantilla externa, página fija
    // en la referencia dada; puede variar si cambia el formato del verificador.
    solicitud_verificacion: { page: 12, llx: 145.46, lly: 450.00, urx: 348.72, ury: 528.20 },
};

// ─── El CEE que emite CE3X ───────────────────────────────────────────────────
//
// ⚠️ AQUÍ NO VALE UNA CAJA FIJA, y no es una opinión: está medido. El PDF lo
// genera CE3X (ReportLab, 7 páginas) y su rótulo «Firma del técnico certificador»
// SE MUEVE según cuántas líneas ocupe el párrafo de encima —que depende del
// nombre y la dirección—. Medido sobre dos certificados reales:
//
//   26RES060_186 · rótulo lly=155 ury=165 · firma puesta a mano (212,165)-(382,230)
//   26RES060_187 · rótulo lly=165 ury=175 · firma puesta a mano (212,178)-(379,236)
//
// Diez puntos de diferencia. Una caja fija dejaría la rúbrica pisando el rótulo en
// unos certificados y flotando en otros, y nadie se enteraría.
//
// Por eso se ancla AL TEXTO, con `^above` (el recuadro va ENCIMA del rótulo, que
// es donde lo pone hoy el certificador a mano). La caja medida se apoya sobre el
// borde superior del rótulo y va centrada sobre él: ~170 pt de ancho por ~65 de
// alto, con el rótulo en x 234-362 (centro 298) en los dos certificados.
export const CEE_SIGN_ANCHOR = ['firma del tecnico certificador^above'];

// Lo medido en las firmas que ya existen, para poder centrar la caja sobre el
// rótulo en vez de dejarla colgando a su derecha.
export const CEE_SIGN_CAJA = { ancho: 170, alto: 65 };

/**
 * La caja de una ficha ('RES060'|'RES080'|'RES093'|'TER100'|'TER173').
 *
 * Devuelve una FUNCIÓN del nº de páginas del PDF que se va a firmar, porque en
 * Drive conviven los dos formatos del mismo documento: el impreso OFICIAL del
 * Ministerio y la maqueta anterior. Firmar un borrador viejo con la caja del nuevo
 * (o al revés) deja la rúbrica en el sitio equivocado — y en TER100, en una página
 * que no existe. `FirmarConCertificadoModal` acepta `fixedBox` como función.
 *
 * En las fichas el nº de páginas NO distingue —los dos formatos tienen las mismas—,
 * así que se mira quién produjo el PDF: el impreso oficial se rellena con pdf-lib y
 * la maqueta la rasteriza Chrome. Lo resuelve `FirmarConCertificadoModal`, que pasa
 * `oficial` ya calculado.
 */
export function fichaSignBox(fichaCode) {
    const cod = String(fichaCode || '').toLowerCase();
    const oficial = SIGN_BOXES[`ficha_${cod}_oficial`];
    const clasica = SIGN_BOXES[`ficha_${cod}`] || null;
    if (!oficial) return clasica;
    return (info) => ((info && info.oficial ? oficial : clasica) || oficial);
}

// ── Documentos de la VÍA DEL FACTOR MULTIPLICADOR (2026-11-07) ───────────────
// Los genera logic/documentosFm.js: hojas A4 de ALTO FIJO (794 × 1122 px, con
// `overflow:hidden`) y la casilla de firma en una posición FIJA de la última hoja,
// como la hoja de firmas del convenio. Las dos caras usan ESTA geometría: el HTML
// coloca la casilla en px y la firma (Autofirma y a mano) la lee en pt. El Anexo A
// (el Anexo I nuevo) son DOS hojas por cedente y firma en la segunda; los otros
// cuatro, una hoja.
export const FIRMA_FM = {
    left: 404, top: 832, width: 326, height: 144,
    escala: 0.75, altoPt: 841.89,
};

/** La casilla de firma de un documento FM en la hoja `page` (1 = la primera), en pt. */
export function cajaFirmaFmPt(page = 1) {
    const g = FIRMA_FM;
    return {
        page,
        llx: Math.round(g.left * g.escala + 2),
        urx: Math.round((g.left + g.width) * g.escala - 2),
        ury: Math.round(g.altoPt - g.top * g.escala - 2),
        lly: Math.round(g.altoPt - (g.top + g.height) * g.escala + 2),
    };
}

/** Páginas por cedente de la maqueta HTML del Anexo A de la vía FM (ya no se genera). */
export const PAGINAS_ANEXO_A = 2;
/** Páginas por cedente del impreso OFICIAL del Anexo A (el que se genera desde el 03/12/2026). */
export const PAGINAS_ANEXO_A_OFICIAL = 3;

/**
 * Dónde firma el PROPIETARIO los papeles del registro del CEE en su comunidad
 * (regla 255), en pt. Medidos sobre las plantillas de
 * `backend/assets/registro-cee/`: la delegación, en el hueco del campo de firma
 * digital que se retira (`Firma18`); el acta, encima de «PROPIETARIO/PROMOTOR»
 * (la columna de al lado lleva impresa la del técnico, `CAJA_TECNICO_ACTA` del
 * backend); el Anexo II de la Junta, en la hoja 2, entre «LA PERSONA SOLICITANTE»
 * y el «Fdo.»; el Anexo V de la JCCM (representación), en el bloque de firma que
 * redibuja `scripts/plantilla_jccm_representacion.js` (entre la fecha y el «Fdo.»).
 * Si un organismo cambia su modelo, se mide otra vez aquí y en
 * `utils/registroCeeCcaa.js`.
 */
export const CAJAS_REGISTRO_CCAA = {
    delegacion: { page: 1, llx: 82, lly: 130, urx: 241, ury: 228 },
    acta: { page: 1, llx: 82, lly: 74, urx: 282, ury: 160 },
    anexo_ii: { page: 2, llx: 213, lly: 188, urx: 451, ury: 234 },
    representacion: { page: 1, llx: 215, lly: 62, urx: 400, ury: 122 },
};

/**
 * La caja del Anexo A/I. En Drive conviven cuatro formatos, que viajan por el MISMO
 * hueco (`anexo_i_*`):
 *   · Anexo A oficial (el actual): 3 hojas, rellenado por pdf-lib → `info.oficial`.
 *   · Anexo I oficial (hasta el 03/12/2026): 4 hojas, firma en la 4ª.
 *   · Maqueta vieja del Anexo I: 3 hojas, impresa por Chrome (no `oficial`).
 *   · Anexo A HTML de la vía FM: 2 hojas, firma en la 2ª.
 * `oficial` lo calcula quien firma con el Producer del PDF (/pdf-lib/), que
 * Autofirma conserva al firmar. Con solo un número (sin `oficial`), 3 hojas se
 * leen como la maqueta vieja, como siempre.
 */
export function anexoISignBox(info) {
    const paginas = typeof info === 'number' ? info : (info?.numPaginas || 0);
    const oficial = typeof info === 'object' && !!info?.oficial;
    if (paginas === PAGINAS_ANEXO_A) return cajaFirmaFmPt(PAGINAS_ANEXO_A);
    if (paginas === PAGINAS_ANEXO_A_OFICIAL && oficial) return SIGN_BOXES.anexo_a_oficial;
    return paginas >= 4 ? SIGN_BOXES.anexo_i_oficial : SIGN_BOXES.anexo_i;
}

// ── VARIOS CEDENTES (2026-10-06) ─────────────────────────────────────────────
// Con más de un cedente (copropietarios que pagan la obra, logic/cedentes.js) el
// Convenio de Cesión lleva una TERCERA hoja solo de firmas, con las casillas en
// posiciones FIJAS: así la caja de cada firmante se calcula, no se mide, y las
// dos primeras hojas —medidas al píxel para el caso de un cedente— no se tocan.
//
// La geometría la usan los DOS lados: el HTML del convenio (docGenerators.js,
// que coloca las casillas con `position:absolute` en px) y la firma (Autofirma y
// la firma a mano, en pt). Una sola fuente o la rúbrica cae fuera de su casilla.
//
// Casilla 0 = el CESIONARIO (siempre la primera: su posición no depende de
// cuántos cedentes haya, y la contrafirma no necesita saberlo). Casillas 1..n =
// los cedentes en el orden de `cedentesDe` (el titular primero).
export const CONVENIO_FIRMAS = {
    pagina: 3,
    x0: 36, ancho: 345, gap: 32,   // dos columnas sobre 794 px (padding 36)
    top0: 345, paso: 252, alto: 165,
    // 794 px de hoja → 595,28 pt de A4: 0,75 pt/px. Alto de la hoja en pt.
    escala: 0.75, altoPt: 841.89,
};

/** La casilla `i` de la hoja de firmas, en px desde la esquina superior izquierda. */
export function casillaFirmaConvenioPx(i) {
    const g = CONVENIO_FIRMAS;
    const col = i % 2, fila = Math.floor(i / 2);
    return { left: g.x0 + col * (g.ancho + g.gap), top: g.top0 + fila * g.paso, width: g.ancho, height: g.alto };
}

/**
 * En qué hoja van las firmas de un convenio de `paginas` hojas. Tres es lo normal
 * con varios cedentes (con uno son dos, también en la vía FM desde el 30/11/2026). CUATRO solo lo tiene el convenio FM con
 * varios cedentes (la tabla de las dos fichas no cabe en tres: docGenerators,
 * `cuatroHojas`), y ahí las firmas son la cuarta. Con CINCO o más es un firmado a
 * mano con los DNI montados detrás (dniAnexo.buildCesionManuscrita, ≥ 2 hojas):
 * se queda en la 3, como hasta ahora.
 */
export const paginaFirmasConvenio = (paginas) => (paginas === 4 ? 4 : CONVENIO_FIRMAS.pagina);

/** La misma casilla en coordenadas de PDF (pt, origen abajo a la izquierda), recortada 2 pt hacia dentro. */
export function casillaFirmaConvenioPt(i, pagina = CONVENIO_FIRMAS.pagina) {
    const g = CONVENIO_FIRMAS;
    const c = casillaFirmaConvenioPx(i);
    return {
        page: pagina,
        llx: c.left * g.escala + 2,
        urx: (c.left + c.width) * g.escala - 2,
        ury: g.altoPt - c.top * g.escala - 2,
        lly: g.altoPt - (c.top + c.height) * g.escala + 2,
    };
}

/**
 * Dónde firma el cedente `i` (0 = el titular) del convenio. Con 2 hojas es el
 * convenio de UN cedente y vale la casilla de siempre; con 3, la de la hoja de
 * firmas. Devuelve una FUNCIÓN porque se decide con el PDF delante (`fixedBox`).
 */
export const cajaConvenioCedente = (i = 0) => (info) => {
    const paginas = typeof info === 'number' ? info : (info?.numPaginas || 0);
    if (paginas >= CONVENIO_FIRMAS.pagina) return casillaFirmaConvenioPt(i + 1, paginaFirmasConvenio(paginas));
    return i === 0 ? SIGN_BOXES.anexo_cesion : null;
};

/** Dónde contrafirma BROKERGY el convenio (1 o varios cedentes). */
export const cajaConvenioCesionario = (info) => {
    const paginas = typeof info === 'number' ? info : (info?.numPaginas || 0);
    return paginas >= CONVENIO_FIRMAS.pagina ? casillaFirmaConvenioPt(0, paginaFirmasConvenio(paginas)) : SIGN_BOXES.anexo_cesion_cesionario;
};

/**
 * Dónde firma el cedente `i` su Anexo A/I cuando hay `n` cedentes: el PDF lleva un
 * impreso por cedente, uno detrás de otro (3 hojas el Anexo A oficial, 4 el Anexo
 * I oficial, 3 la maqueta, 2 el A de la vía FM). Con n conocido no hay ambigüedad
 * (12 hojas son 3 oficiales o 4 maquetas); 3n se reparte por `oficial`.
 */
export const anexoISignBoxCedente = (i = 0, n = 1) => (info) => {
    if (n <= 1) return anexoISignBox(info);
    const paginas = typeof info === 'number' ? info : (info?.numPaginas || 0);
    const esA = typeof info === 'object' && !!info?.oficial;
    // Anexo A FM: 2 hojas por cedente (2n no coincide con 3n ni con 4n para n ≥ 1).
    if (paginas === PAGINAS_ANEXO_A * n) return cajaFirmaFmPt(PAGINAS_ANEXO_A * (i + 1));
    if (paginas === PAGINAS_ANEXO_A_OFICIAL * n && esA) {
        return { ...SIGN_BOXES.anexo_a_oficial, page: PAGINAS_ANEXO_A_OFICIAL * (i + 1) };
    }
    const oficial = paginas === 4 * n || (paginas !== 3 * n && paginas >= 4 * n);
    return oficial
        ? { ...SIGN_BOXES.anexo_i_oficial, page: 4 * (i + 1) }
        : { ...SIGN_BOXES.anexo_i, page: 3 * (i + 1) };
};
