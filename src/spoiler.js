import { normalizeText } from './utils.js';

/*
 * El detector está pensado para proteger conversaciones de cine sin convertir
 * cualquier palabra como "muere" o "final" en un falso positivo.
 *
 * Hay tres grupos:
 *  - STRONG: revelaciones suficientemente explícitas para moderarse incluso
 *    si el mensaje no menciona una película concreta.
 *  - CONTEXTUAL: hechos argumentales que solo cuentan como spoiler cuando la
 *    conversación está claramente hablando de una película.
 *  - SAFE: expresiones normales que contienen palabras sensibles pero no
 *    revelan trama.
 */

const STRONG = [
  /\b(?:el|la) asesino(?:a)? es\s+[^?!.]{2,}\b/,
  /\b(?:el|la) culpable es\s+[^?!.]{2,}\b/,
  /\bal final\s+(?:muere|matan|mato|asesinan|sobrevive|revive|resucita|traiciona|gana|pierde|era|es)\b/,
  /\bel final (?:revela|muestra|confirma)\b/,
  /\b(?:todo|al final) era (?:un )?sue(?:n|ñ)o\b/,
  /\bescena post\s?creditos?\b.*\b(?:sale|aparece|revela|muestra|confirma)\b/,
  /\bpost\s?creditos?\b.*\b(?:sale|aparece|revela|muestra|confirma)\b/,
  /\b(?:resulta que|se descubre que|se revela que)\b.*\b(?:muere|matan|es|era|traiciona|sobrevive|padre|madre|hermano|hermana|hijo|hija|asesino|culpable)\b/
];

const CONTEXTUAL = [
  /\b(?:muere|murio|matan|mato|asesinan|asesino|sobrevive|revive|resucita)\b/,
  /\b(?:lo|la|le) (?:matan|mata|disparan|apuñalan|traicionan)\b/,
  /\b(?:villano|culpable|asesino|traidor)\b.*\b(?:es|era)\b/,
  /\b(?:es|era) (?:su )?(?:padre|madre|hermano|hermana|hijo|hija)\b/,
  /\b(?:traiciona|traiciono) a\b/,
  /\b(?:pierde|gana)\b.*\b(?:al final|la pelea|la batalla)\b/,
  /\b(?:final|ending)\b.*\b(?:es|fue|revela|muestra|termina|acaba)\b/,
  /\b(?:le corta|le rompe|le dispara|le apuñala|lo apuñala|la apuñala)\b/,
  /\b(?:se sacrifica|sacrifica su vida|se casa|se divorcian)\b/,
  /\b(?:era un sue(?:n|ñ)o|todo era un sue(?:n|ñ)o|era imaginario)\b/,
  /\b(?:muero|morir|muerte)\b/
];

const SAFE = [
  /\bme muero de risa\b/,
  /\bme mato de risa\b/,
  /\bme mata de risa\b/,
  /\bme muero de (?:hambre|sue(?:n|ñ)o|calor|frio|vergüenza|verguenza)\b/,
  /\bme muero por verla\b/,
  /\bmuero de ganas\b/,
  /\bme muero de ganas\b/,
  /\bsin spoilers?\b/,
  /\bno (?:me )?(?:digas|cuentes) (?:si|quien|quién|como|cómo).*\b(?:muere|matan|final|acaba)\b/,
  /\bno quiero saber (?:si|quien|quién|como|cómo).*\b(?:muere|matan|final|acaba)\b/
];

const GENERIC_QUESTION = [
  /^(?:quien|quién|alguien|alguno|alguna)\b.*\b(?:muere|matan|sobrevive)\b.*\??$/,
  /^(?:muere|matan|sobrevive) alguien\??$/,
  /^(?:hay|tiene) escena post\s?creditos?\??$/,
  /^como termina\??$/,
  /^que pasa al final\??$/
];

function clean(content = '') {
  return normalizeText(content)
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function looksLikeGenericQuestion(text) {
  const withoutMarks = text.replace(/[¿?]/g, '').trim();
  if (!text.includes('?') && !/^¿/.test(String(text))) return false;
  return GENERIC_QUESTION.some(re => re.test(withoutMarks));
}

export function spoilerSignals(content) {
  const normalized = clean(content);

  if (!normalized) {
    return {
      strong: false,
      contextual: false,
      safe: true,
      question: false,
      normalized
    };
  }

  const safe = SAFE.some(re => re.test(normalized));
  const question = looksLikeGenericQuestion(normalized);

  return {
    strong: !safe && STRONG.some(re => re.test(normalized)),
    contextual: !safe && !question && CONTEXTUAL.some(re => re.test(normalized)),
    safe,
    question,
    normalized
  };
}

export function detectSpoiler({
  content,
  movieMention = false,
  recentMovieContext = false,
  repliedMovieContext = false
}) {
  const signals = spoilerSignals(content);
  const hasMovieContext = Boolean(movieMention || recentMovieContext || repliedMovieContext);

  if (signals.strong) {
    return {
      isSpoiler: true,
      confidence: 'alta',
      reason: 'revelación argumental explícita'
    };
  }

  if (signals.contextual && hasMovieContext) {
    return {
      isSpoiler: true,
      confidence: 'alta',
      reason: 'evento argumental dentro de contexto de película'
    };
  }

  return {
    isSpoiler: false,
    confidence: hasMovieContext && signals.contextual ? 'media' : 'baja',
    reason: null
  };
}
