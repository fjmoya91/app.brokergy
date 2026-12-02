// ─── bandejaWhatsapp.js ──────────────────────────────────────────────────────
// ¿Este último mensaje PIDE respuesta? Puro: se prueba desde Node
// (`node scripts/test_agenda_whatsapp.js`).
//
// Medido el 13/10/2026 en la bandeja real: de 117 chats «sin contestar» más de
// 2 h, la cabeza de la lista eran «De acuerdo, muchas gracias», «Perfecto»,
// «muchas gracias Fran»… Son el cierre de una conversación: no esperan nada.
// Se apartan (no se esconden: un «gracias» puede ir con una foto que sí hay que
// mirar, y por eso solo cuentan los mensajes de TEXTO cortos y sin pregunta).
// ─────────────────────────────────────────────────────────────────────────────

const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Palabras de cortesía y acuse. Un mensaje es «de cortesía» si, quitando estas
// palabras, signos y emojis, no queda NADA más que un nombre corto.
const CORTESIA = [
    'ok', 'okey', 'okay', 'vale', 'valee', 'perfecto', 'perfect', 'genial', 'estupendo', 'fenomenal', 'guay',
    'gracias', 'muchas', 'mil', 'muchisimas', 'grasias', 'thanks', 'de', 'acuerdo', 'entendido', 'recibido',
    'un', 'saludo', 'saludos', 'abrazo', 'igualmente', 'buenas', 'noches', 'buen', 'dia', 'finde', 'fin', 'semana',
    'bien', 'muy', 'si', 'claro', 'nada', 'a', 'ti', 'usted', 'vosotros', 'hasta', 'luego', 'pronto', 'manana',
    'listo', 'hecho', 'ya', 'esta', 'apuntado', 'visto', 'oki', 'okis', 'bueno', 'pues', 'y', 'por', 'todo', 'tu', 'te',
];
const CORTESIA_SET = new Set(CORTESIA);
// Frases ENTERAS de cierre que se quitan antes de mirar palabra a palabra (01/12/2026: el contestador
// llamaba al modelo para callar «Okk · Lo que necesites me dices» o «quedo a la espera, gracias»).
// Van como frase y no como palabras sueltas: «me», «lo» o «que» sueltos harían cortesía un «me lo mandas».
// «me dices» / «me avisas» solo cuentan DETRÁS de un ofrecimiento («lo que necesites me dices»,
// «cualquier cosa me avisas»): sueltos («ya me dices algo», «me avisas cuando lo tengas») puede estar
// esperando respuesta nuestra, y eso lo decide el modelo.
const FRASES_CORTESIA = /\b(?:quedo|quedamos|estoy|estamos) a (?:la|tu|vuestra) (?:espera|disposicion)\b|\b(?:lo que (?:necesites|necesiteis|haga falta)|cualquier cosa)(?: (?:ya )?me (?:dices|decis|avisas|avisais|comentas))?\b|\ba tu disposicion\b/g;

/**
 * true si el mensaje NO pide respuesta: un sticker, una reacción, o un texto
 * corto sin pregunta hecho solo de cortesía («Perfecto», «muchas gracias Fran»).
 */
function esCortesia({ tipo, texto }) {
    if (tipo === 'sticker' || tipo === 'reaction') return true;
    if (tipo !== 'chat') return false;
    const t = String(texto || '').trim();
    if (!t || t.length > 60 || t.includes('?') || t.includes('¿')) return false;
    // «Okkk», «geniaaaal», «valeee»: las letras repetidas de más se quedan en una.
    const palabras = norm(t).replace(/[\p{Extended_Pictographic}‍️]/gu, ' ').replace(/[^a-z\s]/g, ' ')
        .replace(/([a-z])\1{2,}/g, '$1').replace(/\bokk\b/g, 'ok')
        .replace(FRASES_CORTESIA, ' ').split(/\s+/).filter(Boolean);
    if (!palabras.length) return true;    // solo emojis («👍», «🙏»)
    const resto = palabras.filter(w => !CORTESIA_SET.has(w));
    // Se admite UNA palabra suelta que no es de cortesía: el nombre («gracias Fran»).
    return resto.length === 0 || (resto.length === 1 && palabras.length >= 2);
}

module.exports = { esCortesia };
