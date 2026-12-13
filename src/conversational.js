// Respuestas conversacionales (QA en vivo v2.29, 2026-12-13).
// Risas, insultos al bot y seguimientos cortos («¿y comida?») se trataban
// como títulos de película. Nunca deben llegar a la ruta de estrenos.
import { normalizeCasualQuery } from './whatsapp-intelligence.js';

const t = raw => normalizeCasualQuery(raw || '').replace(/[¿?¡!.,;:]+/g, ' ').replace(/\s+/g, ' ').trim();

/** Risas / reacciones textuales / acuses cortos. */
export function laughterAnswer(rawText) {
  const raw = String(rawText || '').trim();
  const s = t(rawText).replace(/[!?.¡¿,;:]+/g, ' ').replace(/\s+/g, ' ').trim();
  const laugh = /^(?:(?:ja|je|ji|jo|ju|ha|he|hi|ho|hu)+[aeiou]*|xd+|xdd+|lol|lmao|ajaja\w*|muero|memuero|querisa)$/.test(s.replace(/ /g, ''))
    || /^(?:jaja|jeje|jiji|jojo|haha|hehe)\w*$/.test(s);
  const emojiOnly = raw.length > 0 && !/[a-z0-9áéíóúñ]/i.test(raw)
    && /[\u{1F600}-\u{1F64F}\u{1F923}\u{1F602}\u{2764}\u{1F44D}\u{1F44F}]/u.test(raw);
  const ack = /^(?:ok|vale|ah vale|ah ok|vale vale|ok ok|de acuerdo|perfecto|genial|bien|bueno|claro|entendido|listo)$/.test(s);
  if (laugh || emojiOnly) return '😄 ¡Me alegro! ¿En qué más puedo ayudarle?';
  if (ack) return 'Perfecto 👍 ¿Necesita algo más?';
  return null;
}

const INSULT = /\b(?:retrasad\w*|tont\w*|inutil\w*|idiota\w*|imbecil\w*|estupid\w*|subnormal\w*|gilipollas|capullo|mierda|asco|basura|incompetente\w*|no sirves|no vales|eres un desastre|que mal lo haces|no entiendes nada|no te enteras)\b/;

/** Insulto dirigido al bot: desescalar, nunca título ni devolver insulto. */
export function botInsultAnswer(rawText) {
  const s = t(rawText);
  if (!INSULT.test(s)) return null;
  // «sois unos ladrones, menudos precios» lo trata insultPriceAnswer (precios).
  if (/\b(?:ladron\w*|precios?|caro|carisimo)\b/.test(s) && !/\b(?:eres|sois|tu|tú)\b/.test(s)) return null;
  return 'Perdone, tiene razón en que no le he ayudado bien. Soy un asistente automático y a veces me equivoco. Dígame qué necesita —cartelera, precios, cumpleaños— o le paso con el personal para que le atiendan directamente.';
}

const DOMAIN_FOLLOWUP = /^(?:y|e)\s+(?:la\s+|el\s+|las\s+|los\s+)?(comida|bebida|bebidas|palomitas|cotufas|refresco|refrescos|agua|cerveza|snacks?|chuches|golosinas|merienda|tarta|pastel|bizcocho|parking|aparcamiento|precio|precios|entradas?|bar|taquilla)\s*\??$/;

/**
 * Seguimiento corto «¿y comida?» tras tarta/comida de fuera.
 * También sin contexto: es una duda de política, no un título.
 */
export function domainFollowupAnswer(rawText) {
  const s = t(rawText).trim();
  const m = s.match(DOMAIN_FOLLOWUP);
  if (!m) return null;
  const noun = m[1];
  if (['tarta', 'pastel', 'bizcocho'].includes(noun)) {
    return '🎂 Sí, la *tarta de fuera* para el cumpleaños sí puede traerla sin problema.';
  }
  if (['palomitas', 'cotufas'].includes(noun)) {
    return '🍿 Las palomitas son del bar del cine; por norma de la casa no se entra con comida o bebida de fuera. Si es por alergia o comida de bebé, se lo confirma el personal.';
  }
  if (['parking', 'aparcamiento'].includes(noun)) {
    return '🚗 El parking son *3 horas gratis* con su entrada de cine, validando en taquilla.';
  }
  if (['precio', 'precios', 'entrada', 'entradas'].includes(noun)) return null; // lo resuelve precios
  if (['bar', 'taquilla'].includes(noun)) return null; // horarios: otra ruta
  // comida, bebida, refresco, agua, cerveza, snacks, chuches, merienda…
  return '🍿 Por norma de la casa no se entra con *comida o bebida de fuera*; tenemos bar con palomitas, refrescos y combos. La excepción es la *tarta de cumpleaños*, que sí puede traerla. Si es por una necesidad especial (alergias, comida de bebé), se lo confirma directamente el personal.';
}

/** ¿Es una frase conversacional que jamás debe buscarse como película? */
export function isConversationalFragment(rawText) {
  return Boolean(laughterAnswer(rawText) || botInsultAnswer(rawText) || domainFollowupAnswer(rawText));
}
