/**
 * Construye la PLANTILLA rellenable del «Anexo V · Modelo de representación en el
 * procedimiento de inscripción de CEE» de la JCCM (SIACI SJM3), regla 255.
 *
 * El modelo oficial es un .DOC (SJM3_31223.DOC) sin campos: se pasa a PDF con Word
 * (Letter, 612×792) y este script le añade los campos de formulario en las rayas
 * MEDIDAS con mupdf (02/12/2026). Así el relleno va por el mismo `generarPdf` que el
 * resto de comunidades (rellena y aplana).
 *
 * Lo único que se rehace es el BLOQUE DE LA FIRMA: en el modelo, «En ___ a __ de ___
 * de __» tiene rayas de 3-6 letras (no cabe un municipio) y no deja hueco entre la
 * fecha y el «Fdo.:». Se tapa en blanco y se redibuja: la fecha en una línea entera,
 * un recuadro para la firma con el dedo (`CAJAS_REGISTRO_CCAA.representacion` en el
 * frontend) y «Fdo.: nombre» + «(la persona representada)» debajo.
 *
 *   node scripts/plantilla_jccm_representacion.js <representacion.pdf> [salida.pdf]
 *
 * Si la Junta cambia el modelo: convertir el nuevo .DOC, volver a medir y cambiar
 * las coordenadas de aquí (y la caja del frontend si se mueve la firma).
 */
const fs = require('fs');
const path = require('path');
const { PDFDocument, StandardFonts, rgb, TextAlignment } = require('pdf-lib');

const ALTO = 792;
// Coordenadas MEDIDAS con origen ARRIBA-izquierda (las de mupdf): y es la raya.
const TEXTOS = [
    // [campo, x0, x1, yRaya]
    ['PROP_NOMBRE', 148, 391, 168],
    ['PROP_NIF', 445, 529, 168],
    ['EMP_CIF', 463, 544, 219],
    ['EMP_RAZON', 184, 544, 232.5],
    ['PROP_PROMOTORA', 237, 544, 264],
    ['AUT_NOMBRE', 148, 391, 330],
    ['AUT_NIF', 445, 529, 330],
    ['EDI_DENOMINACION', 203, 529, 572],
    ['EDI_DIRECCION', 203, 529, 589.6],
    ['EDI_RC', 203, 529, 607.6],
];
const CASILLAS = [
    // [campo, x0, y0, x1, y1] (la casilla impresa)
    ['CHK_EMPRESA', 86.2, 207.3, 96.5, 217.6],
    ['CHK_PROPIETARIO', 86.2, 239.8, 96.5, 250.1],
    ['CHK_TECNICO', 86.2, 374.9, 96.5, 385.3],
    ['CHK_OTRA_PERSONA', 86.2, 395.4, 96.5, 405.8],
    ['CHK_ENCOMENDADA', 86.2, 416, 96.5, 426.3],
    ['CHK_EDIFICIO', 86.2, 530.2, 96.5, 540.6],
    ['CHK_CUALQUIERA', 86.2, 621.8, 96.5, 632.1],
];

// El bloque de la firma, rehecho (arriba-izquierda).
const BLOQUE = { tapar: [95, 655, 525, 722], fecha: 662, firma: [215, 670, 400, 730], fdo: 742, representada: 756 };

async function main() {
    const [, , origen, salida = path.join(__dirname, '..', 'assets', 'registro-cee', 'jccm_representacion.pdf')] = process.argv;
    if (!origen) throw new Error('Uso: node scripts/plantilla_jccm_representacion.js <representacion.pdf> [salida.pdf]');
    const pdf = await PDFDocument.load(fs.readFileSync(origen));
    const pag = pdf.getPage(0);
    const { height } = pag.getSize();
    if (Math.abs(height - ALTO) > 1) throw new Error(`Esperaba una hoja Letter de ${ALTO} pt de alto y mide ${height}: ¿otro modelo?`);
    const helv = await pdf.embedFont(StandardFonts.Helvetica);
    const helvO = await pdf.embedFont(StandardFonts.HelveticaOblique);
    const y = (top) => ALTO - top;
    const form = pdf.getForm();

    for (const [nombre, x0, x1, raya] of TEXTOS) {
        const f = form.createTextField(nombre);
        f.addToPage(pag, { x: x0, y: y(raya) + 1, width: x1 - x0, height: 11, borderWidth: 0, font: helv });
        f.setFontSize(9);
    }
    for (const [nombre, x0, y0, x1, y1] of CASILLAS) {
        const c = form.createCheckBox(nombre);
        c.addToPage(pag, { x: x0 + 1, y: y(y1) + 1, width: x1 - x0 - 2, height: y1 - y0 - 2, borderWidth: 0 });
    }

    // Bloque de la firma: se tapa el original y se redibuja.
    const [tx0, ty0, tx1, ty1] = BLOQUE.tapar;
    pag.drawRectangle({ x: tx0, y: y(ty1), width: tx1 - tx0, height: ty1 - ty0, color: rgb(1, 1, 1) });
    const fecha = form.createTextField('FECHA');
    fecha.addToPage(pag, { x: 110, y: y(BLOQUE.fecha) - 2, width: 400, height: 13, borderWidth: 0, font: helv });
    fecha.setAlignment(TextAlignment.Center);
    fecha.setFontSize(10.5);
    // BLOQUE.firma queda en blanco: ahí estampa el navegador (sin marco, como el resto).
    const fdo = form.createTextField('FDO');
    fdo.addToPage(pag, { x: 110, y: y(BLOQUE.fdo) - 2, width: 400, height: 13, borderWidth: 0, font: helv });
    fdo.setAlignment(TextAlignment.Center);
    fdo.setFontSize(10.5);
    const rep = '(la persona representada)';
    pag.drawText(rep, { x: 306 - helvO.widthOfTextAtSize(rep, 10.5) / 2, y: y(BLOQUE.representada) - 2, size: 10.5, font: helvO });

    form.updateFieldAppearances(helv);
    fs.writeFileSync(salida, await pdf.save());
    console.log('Plantilla:', salida, '·', form.getFields().length, 'campos');
}

main().catch(e => { console.error(e.message); process.exit(1); });
