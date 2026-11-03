/**
 * ceeOcrService — Extracción de datos de un Certificado de Eficiencia Energética (CEE)
 * a partir de su PDF (o imágenes unidas en PDF), usando un LLM multimodal.
 *
 * Proveedor conmutable por env `CEE_OCR_PROVIDER` (gemini | openai). Por defecto gemini.
 *   - gemini: Gemini 2.5 Flash vía generativelanguage API (PDF nativo + responseSchema).
 *             Requiere GEMINI_API_KEY (+ opcional GEMINI_MODEL).
 *   - openai: GPT-4.1-mini (Responses API con input_file). Requiere OPENAI_API_KEY
 *             (+ opcional OPENAI_MODEL). [Implementado como alternativa; probado: gemini.]
 *
 * El prompt localiza los datos por ETIQUETAS ANCLA (no por número de página, que varía
 * según el nº de huecos/cerramientos de cada vivienda). Validado 100% contra CEE real.
 */

const { PDFDocument } = require('pdf-lib');
const { ajustesGemini } = require('../utils/geminiAjustes');

const PROVIDER = (process.env.CEE_OCR_PROVIDER || 'gemini').toLowerCase();
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const OPENAI_MODEL = process.env.OPENAI_MODEL || 'gpt-4.1-mini';

// Reintentos con backoff ante errores TRANSITORIOS del proveedor (rate limit / modelo
// sobrecargado). El free tier de Gemini devuelve 503 "high demand" con cierta frecuencia
// bajo carga — sin esto, cada pico obligaba al usuario a repetir la subida a mano.
const RETRYABLE_STATUS = new Set([429, 500, 503]);
const MAX_RETRIES = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ─────────────────────────────────────────────────────────────────────────────
// RAZONAMIENTO DEL MODELO — DESACTIVADO, MEDIDO SOBRE CEE REALES (2026-08-05)
//
// Gemini 2.5 trae "thinking" con presupuesto DINÁMICO por defecto. Aquí NO se
// desbocaba como en el OCR de facturas (10,6 s frente a 250 s: el esquema del CEE
// son 21 campos planos, no un array de líneas que haya que clasificar una a una),
// pero tampoco aportaba nada. A/B sobre 3 CEE reales (RES060 inicial, RES060
// final y RES080), 63 comparaciones de campo:
//
//   · con razonamiento: 10,6 s de media
//   · sin razonamiento:  2,9 s de media
//   · UNA sola diferencia: demandas.refrigeracion_kwh_m2_ano → 21,3 vs 21,31
//
// ⚠️ Esa diferencia NO acredita que una variante lea mejor que la otra: repitiendo
// la MISMA lectura sin razonar salen unas veces 21,3 y otras 21,31, así que el
// campo es inestable en los dos modos (temperature 0 no garantiza determinismo).
// Lo que sí está establecido es que apagar el razonamiento es 3,5× más rápido y
// no degrada la extracción — leer un CEE es localizar campos rotulados, no razonar.
//
// La causa de fondo de ese vaivén es del PROMPT, no del razonamiento: el CEE trae
// los DOS números —21,3 es el valor REDONDEADO de la etiqueta energética y 21,31 el
// de la fila "Demanda [kWh/m² año]", que es el que pide el campo— y nada le dice al
// modelo cuál mandar. Si algún día importa la precisión de ese campo, se arregla
// anclando el prompt a la fila, no tocando el presupuesto de razonamiento.
const THINKING_BUDGET = Number.isFinite(Number(process.env.CEE_OCR_THINKING_BUDGET))
  ? Number(process.env.CEE_OCR_THINKING_BUDGET)
  : 0;

// Tope de tiempo TOTAL (reintentos incluidos), por DEBAJO del proxy_read_timeout
// de nginx (120 s): un cuelgue del proveedor tiene que dar un error legible, no un
// 504 opaco con el backend trabajando por detrás. Mismo criterio que en
// facturaOcrService, donde ese 504 fue justo el fallo que hubo que diagnosticar.
const DEADLINE_MS = Number(process.env.CEE_OCR_TIMEOUT_MS) || 100_000;

/** fetch con presupuesto de tiempo GLOBAL compartido por todos los reintentos. */
async function fetchConPlazo(url, opts, restanteMs) {
  const agotado = () => {
    const err = new Error(`La lectura superó el plazo de ${Math.round(DEADLINE_MS / 1000)}s.`);
    err.status = 504;
    return err;
  };
  if (restanteMs <= 0) throw agotado();
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), restanteMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (e) {
    if (e.name === 'AbortError') throw agotado();
    throw e;
  } finally {
    clearTimeout(t);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Prompt de extracción (validado contra CEE real, procedimiento CEXv2.x / CE3X)
// ─────────────────────────────────────────────────────────────────────────────
const EXTRACTION_PROMPT = `Eres un extractor de datos de Certificados de Eficiencia Energética de Edificios (CEE) de España (procedimiento CEXv2.x / CE3X). Te doy el PDF de un CEE. Extrae EXACTAMENTE los siguientes datos y devuélvelos en JSON según el esquema.

REGLAS CRÍTICAS:
- Localiza los datos por sus ETIQUETAS, NO por el número de página (el maquetado varía según el nº de cerramientos/huecos).
- Devuelve los números como decimales con punto (ej. 6.84). Si en el PDF hay coma decimal, conviértela a punto.
- Si un valor no existe o aparece como "-", devuelve null.
- No inventes valores.

QUÉ EXTRAER Y DÓNDE:
- referencia_catastral: la "Ref. Catastral" / "Referencia/s catastral/es" (cabecera o identificación del edificio).
- identificacion: dirección, municipio, provincia, código postal (cp) y "Zona climática".
- fecha_certificado: la "Fecha" del certificado (formato YYYY-MM-DD).
- fecha_visita: "Fecha de realización de la visita del técnico certificador" (Anexo IV) en YYYY-MM-DD.
- superficie_habitable_m2: la superficie sobre la que van los kWh/m² del certificado (Anexo I, apartado SUPERFICIE). En CE3X 2.3 es "Superficie habitable [m²]". En CE3X 3.x (certificados con "Superficie útil (RD 390/2021)") es la fila "Superficie para el cálculo de indicadores de consumo (CTE DB-HE)", NUNCA la "Superficie útil (RD 390/2021)", que es administrativa y puede ser el doble.
- demandas.calefaccion_kwh_m2_ano: "Demanda de calefacción [kWh/m² año]" (Anexo II, calificación parcial de la demanda).
- demandas.refrigeracion_kwh_m2_ano: "Demanda de refrigeración [kWh/m² año]".
- emisiones.calefaccion / acs / refrigeracion: "Emisiones calefacción/ACS/refrigeración [kgCO2/m² año]" (Anexo II, calificación en EMISIONES). OJO: son las EMISIONES (kgCO2/m² año), NO la energía primaria (kWh/m² año).
- emisiones.consumo_electrico_m2 y emisiones.consumo_otros_m2: en el MISMO apartado de calificación en emisiones, DEBAJO del cuadro de indicadores, hay una tabla pequeña de dos filas con las cabeceras "kgCO2/m² año" y "kgCO2/año":
    · fila "Emisiones CO2 por consumo eléctrico"    → consumo_electrico_m2
    · fila "Emisiones CO2 por otros combustibles"   → consumo_otros_m2
  Coge SIEMPRE el valor de la columna "kgCO2/m² año" (el primero), NUNCA el de la columna "kgCO2/año" (el absoluto, que es mucho mayor). Si esa tabla no aparece, devuelve null en los dos.
- energia_primaria_no_renovable.consumo_global_kwh_m2_ano y energia_primaria_no_renovable.calificacion_global: el CONSUMO GLOBAL DE ENERGÍA PRIMARIA NO RENOVABLE [kWh/m² año] del edificio y su LETRA. Está en dos sitios y dicen lo mismo: en la primera página, "CALIFICACIÓN ENERGÉTICA OBTENIDA", columna "CONSUMO DE ENERGÍA PRIMARIA NO RENOVABLE [kWh/m² año]" (la flecha con el valor y la letra, p.ej. "281.7 E"); y en el Anexo II, apartado "CALIFICACIÓN ENERGÉTICA DEL EDIFICIO EN CONSUMO DE ENERGÍA PRIMARIA NO RENOVABLE", INDICADOR GLOBAL ("Consumo global de energía primaria no renovable"). Devuelve el número en consumo_global_kwh_m2_ano (281.7) y la letra sola, en mayúscula, en calificacion_global ("E").
    OJO: NO es la columna de EMISIONES (kgCO2/m² año), que va justo al lado y tiene otra letra; y NO son los indicadores PARCIALES de calefacción, ACS o refrigeración: es el GLOBAL.
- acs_litros_dia: "Demanda diaria de ACS a 60° (litros/día)" (Instalaciones de Agua Caliente Sanitaria, Anexo I).
- servicios.calefaccion / acs / refrigeracion: para cada servicio, del generador correspondiente (Generadores de calefacción, Generadores de refrigeración, Instalaciones de ACS) extrae:
    - combustible: el "Tipo de Energía" (ej. "Electricidad", "Gas natural", "Gasóleo C", "GLP", "Biomasa"...).
    - rendimiento_estacional_pct: el "Rendimiento Estacional [%]" (ej. 623.0). Es un porcentaje, devuélvelo tal cual (623.0, no 6.23).
  Si un servicio no tiene generador (p.ej. no hay refrigeración), pon combustible y rendimiento a null.
- certificador: el bloque "DATOS DEL TÉCNICO CERTIFICADOR" / "DATOS DEL/LA TÉCNICO/A CERTIFICADOR/A" (en CE3X 3.x, Anexo V "TÉCNICO CERTIFICADOR", al final; en CE3X 2.3, en la primera página). Extrae nombre ("Nombre y Apellidos"), nif ("NIF/NIE" o "NIF" de la persona), razon_social, titulacion ("Titulación habilitante"), email ("Correo electrónico" / "E-mail"), telefono, direccion ("Domicilio"), municipio, provincia y codigo_postal. Cópialos tal cual; lo que no aparezca, null.
- combustible_otros_detectado: recorre TODOS los generadores del apartado de instalaciones térmicas (calefacción, ACS y refrigeración, incluidos los que comparten fila como "Calefacción y ACS") y mira su "Tipo de Energía". Si entre todos ellos hay EXACTAMENTE UN tipo de energía que no sea electricidad (p.ej. solo "Gasóleo-C", o solo "Gas Natural", o solo "Biomasa"), devuelve ese combustible. Si no hay ninguno no eléctrico, o si hay DOS O MÁS distintos, devuelve null.`;

// ─────────────────────────────────────────────────────────────────────────────
// Esquema de salida (subset OpenAPI que acepta Gemini responseSchema)
// ─────────────────────────────────────────────────────────────────────────────
const _serv = {
  type: 'OBJECT',
  properties: {
    combustible: { type: 'STRING', nullable: true },
    rendimiento_estacional_pct: { type: 'NUMBER', nullable: true },
  },
};
const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    referencia_catastral: { type: 'STRING', nullable: true },
    identificacion: {
      type: 'OBJECT',
      properties: {
        direccion: { type: 'STRING', nullable: true },
        municipio: { type: 'STRING', nullable: true },
        provincia: { type: 'STRING', nullable: true },
        cp: { type: 'STRING', nullable: true },
        zona_climatica: { type: 'STRING', nullable: true },
      },
    },
    fecha_certificado: { type: 'STRING', nullable: true },
    fecha_visita: { type: 'STRING', nullable: true },
    superficie_habitable_m2: { type: 'NUMBER', nullable: true },
    demandas: {
      type: 'OBJECT',
      properties: {
        calefaccion_kwh_m2_ano: { type: 'NUMBER', nullable: true },
        refrigeracion_kwh_m2_ano: { type: 'NUMBER', nullable: true },
      },
    },
    emisiones: {
      type: 'OBJECT',
      properties: {
        calefaccion: { type: 'NUMBER', nullable: true },
        acs: { type: 'NUMBER', nullable: true },
        refrigeracion: { type: 'NUMBER', nullable: true },
        // Totales del edificio por VECTOR energético (no por uso). Alimentan el método
        // SIMPLIFICADO de ahorro RES080, el único aplicable cuando un mismo uso mezcla
        // dos generadores de combustibles distintos. Ver calculateRes080Simplificado.
        consumo_electrico_m2: { type: 'NUMBER', nullable: true },
        consumo_otros_m2: { type: 'NUMBER', nullable: true },
      },
    },
    // El indicador del que dependen las deducciones del IRPF (ahorro ≥30 % o
    // letra A/B). Antes no se leía y un CEE cargado por PDF no servía para esa
    // comprobación, aunque el certificado lo imprime en su primera página.
    energia_primaria_no_renovable: {
      type: 'OBJECT',
      properties: {
        consumo_global_kwh_m2_ano: { type: 'NUMBER', nullable: true },
        calificacion_global: { type: 'STRING', nullable: true, enum: ['A', 'B', 'C', 'D', 'E', 'F', 'G'] },
      },
    },
    acs_litros_dia: { type: 'NUMBER', nullable: true },
    servicios: {
      type: 'OBJECT',
      properties: { calefaccion: _serv, acs: _serv, refrigeracion: _serv },
    },
    // Único combustible no eléctrico del edificio, o null si hay ninguno o varios.
    // Null es la señal de que el método simplificado NO aplica (ver el prompt).
    combustible_otros_detectado: { type: 'STRING', nullable: true },
    // Quién firmó el CEE (01/12/2026, Fran, 26RES060_OP381): si es de otro certificador,
    // se apunta en `certapp_captacion` para ofrecerle la app (services/certappCaptacion.js).
    certificador: {
      type: 'OBJECT',
      nullable: true,
      properties: {
        nombre: { type: 'STRING', nullable: true },
        nif: { type: 'STRING', nullable: true },
        razon_social: { type: 'STRING', nullable: true },
        titulacion: { type: 'STRING', nullable: true },
        email: { type: 'STRING', nullable: true },
        telefono: { type: 'STRING', nullable: true },
        direccion: { type: 'STRING', nullable: true },
        municipio: { type: 'STRING', nullable: true },
        provincia: { type: 'STRING', nullable: true },
        codigo_postal: { type: 'STRING', nullable: true },
      },
    },
  },
};

// ─────────────────────────────────────────────────────────────────────────────
// Utilidades PDF: unir imágenes en un único PDF (una por página)
// pdf-lib solo embebe JPG y PNG: detectamos por bytes mágicos y omitimos el resto.
// ─────────────────────────────────────────────────────────────────────────────
async function imagesToPdf(images) {
  const pdfDoc = await PDFDocument.create();
  let added = 0, skipped = 0;
  for (const buffer of images) {
    try {
      const isPng = buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
      const isJpg = buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
      let img;
      if (isPng) img = await pdfDoc.embedPng(buffer);
      else if (isJpg) img = await pdfDoc.embedJpg(buffer);
      else { skipped++; continue; }
      const { width, height } = img.scale(1);
      const page = pdfDoc.addPage([width, height]);
      page.drawImage(img, { x: 0, y: 0, width, height });
      added++;
    } catch (e) {
      console.warn('[ceeOcr] no se pudo embeber una imagen:', e.message);
      skipped++;
    }
  }
  const pdf = Buffer.from(await pdfDoc.save());
  return { pdf, added, skipped };
}

/**
 * Normaliza una lista de ficheros subidos (multer) a un único PDF listo para OCR.
 * - Si hay ≥1 PDF, usa el primero tal cual.
 * - Si no, une todas las imágenes en un PDF (una por página).
 * @param {Array<{buffer:Buffer, mimetype:string, originalname:string}>} files
 * @returns {Promise<{pdf:Buffer, source:'pdf'|'images', added:number, skipped:number}>}
 */
async function normalizeToPdf(files) {
  if (!files || files.length === 0) throw new Error('No se recibió ningún fichero.');

  const isPdf = (f) => (f.mimetype === 'application/pdf') || /\.pdf$/i.test(f.originalname || '');
  const pdfFile = files.find(isPdf);
  if (pdfFile) {
    return { pdf: pdfFile.buffer, source: 'pdf', added: 1, skipped: 0 };
  }

  const images = files
    .filter((f) => (f.mimetype || '').startsWith('image/') || /\.(jpe?g|png)$/i.test(f.originalname || ''))
    .map((f) => f.buffer);
  if (images.length === 0) {
    throw new Error('Los ficheros no son PDF ni imágenes JPG/PNG embebibles.');
  }
  const { pdf, added, skipped } = await imagesToPdf(images);
  if (added === 0) throw new Error('No se pudo convertir ninguna imagen a PDF (formatos no soportados, p.ej. HEIC).');
  return { pdf, source: 'images', added, skipped };
}

// ─────────────────────────────────────────────────────────────────────────────
// Adaptador Gemini
// ─────────────────────────────────────────────────────────────────────────────
async function extractWithGemini(pdfBuffer) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('Falta GEMINI_API_KEY en el entorno.');

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;
  const body = {
    contents: [{
      role: 'user',
      parts: [
        { text: EXTRACTION_PROMPT },
        { inline_data: { mime_type: 'application/pdf', data: pdfBuffer.toString('base64') } },
      ],
    }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: GEMINI_SCHEMA,
      // Sin razonamiento: ver THINKING_BUDGET arriba (10,6 s → 2,9 s, y más fiel).
      ...ajustesGemini(GEMINI_MODEL, { pensamiento: THINKING_BUDGET, temperatura: 0 }),
    },
  };

  const t0 = Date.now();
  const finPlazo = t0 + DEADLINE_MS;
  let res, text;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    res = await fetchConPlazo(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify(body),
    }, finPlazo - Date.now());
    text = await res.text();
    if (res.ok) break;
    if (!RETRYABLE_STATUS.has(res.status) || attempt === MAX_RETRIES) break;
    const waitMs = Math.round(900 * 2 ** attempt + Math.random() * 300);
    if (Date.now() + waitMs >= finPlazo) break;   // no dormir fuera de plazo
    console.warn(`[ceeOcr] Gemini ${res.status} (intento ${attempt + 1}/${MAX_RETRIES + 1}), reintentando en ${waitMs}ms…`);
    await sleep(waitMs);
  }
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text)?.error?.message || msg; } catch { /* noop */ }
    const err = new Error(`Gemini ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Respuesta de Gemini no es JSON.'); }
  // Un repunte de `pensados` avisa de que el modelo ha vuelto a razonar.
  const u = data?.usageMetadata || {};
  console.log(`[ceeOcr] Gemini ${GEMINI_MODEL} ${((Date.now() - t0) / 1000).toFixed(1)}s · tokens entrada=${u.promptTokenCount ?? '?'} pensados=${u.thoughtsTokenCount ?? 0} salida=${u.candidatesTokenCount ?? '?'}`);
  const out = data?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!out) throw new Error('Gemini no devolvió contenido extraído.');
  return JSON.parse(out);
}

// ─────────────────────────────────────────────────────────────────────────────
// Adaptador OpenAI (alternativa conmutable). Responses API con input_file (PDF base64).
// ─────────────────────────────────────────────────────────────────────────────
async function extractWithOpenAI(pdfBuffer) {
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) throw new Error('Falta OPENAI_API_KEY en el entorno.');

  const payload = JSON.stringify({
    model: OPENAI_MODEL,
    temperature: 0,
    input: [{
      role: 'user',
      content: [
        { type: 'input_text', text: EXTRACTION_PROMPT + '\n\nDevuelve SOLO el JSON, sin texto adicional.' },
        { type: 'input_file', filename: 'cee.pdf', file_data: `data:application/pdf;base64,${pdfBuffer.toString('base64')}` },
      ],
    }],
  });

  let res, text;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    res = await fetch('https://api.openai.com/v1/responses', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
      body: payload,
    });
    text = await res.text();
    if (res.ok) break;
    if (!RETRYABLE_STATUS.has(res.status) || attempt === MAX_RETRIES) break;
    const waitMs = Math.round(900 * 2 ** attempt + Math.random() * 300);
    console.warn(`[ceeOcr] OpenAI ${res.status} (intento ${attempt + 1}/${MAX_RETRIES + 1}), reintentando en ${waitMs}ms…`);
    await sleep(waitMs);
  }
  if (!res.ok) {
    let msg = text.slice(0, 300);
    try { msg = JSON.parse(text)?.error?.message || msg; } catch { /* noop */ }
    const err = new Error(`OpenAI ${res.status}: ${msg}`);
    err.status = res.status;
    throw err;
  }
  const data = JSON.parse(text);
  // Responses API: output_text agregado, o recorrer output[].content[].text
  let out = data.output_text;
  if (!out && Array.isArray(data.output)) {
    out = data.output.flatMap((o) => (o.content || [])).map((c) => c.text).filter(Boolean).join('');
  }
  if (!out) throw new Error('OpenAI no devolvió contenido extraído.');
  out = out.trim().replace(/^```json\s*/i, '').replace(/```$/, '').trim();
  return JSON.parse(out);
}

/**
 * Extrae los datos del CEE a partir del buffer de un PDF.
 * @param {Buffer} pdfBuffer
 * @returns {Promise<object>} JSON estructurado (ver GEMINI_SCHEMA)
 */
async function extractCeeFromPdf(pdfBuffer) {
  if (!pdfBuffer || pdfBuffer.length === 0) throw new Error('PDF vacío.');
  if (PROVIDER === 'openai') return extractWithOpenAI(pdfBuffer);
  return extractWithGemini(pdfBuffer);
}

module.exports = {
  PROVIDER,
  normalizeToPdf,
  imagesToPdf,
  extractCeeFromPdf,
};
