import { normalizeCasualQuery } from '../whatsapp-intelligence.js';

const KNOWLEDGE_RULES = [
  { kind:'director', patterns:[/\b(?:quien|quién|kien)\s+(?:la\s+|lo\s+)?dirige\b/, /\b(?:director|directora|direccion|dirección)\s+(?:de|es)\b/] },
  { kind:'cast', patterns:[/\b(?:quien|quién|kien)\s+(?:sale|actua|actúa|aparece)\b/, /\b(?:actores|actor|actrices|actriz|reparto|cast)\b/] },
  { kind:'duration', patterns:[/\b(?:cuanto|cuánto|q|que|qué)\s+dura\b/, /\b(?:duracion|duración|minutos dura|dura mucho)\b/] },
  { kind:'synopsis', patterns:[/\b(?:de que va|de qué va|sinopsis|sobre que va|sobre qué va|de que trata|de qué trata|trama)\b/] },
  { kind:'age', patterns:[/\b(?:clasificacion|clasificación|edad recomendada|para que edad|para qué edad|que edad|qué edad)\b/] },
  { kind:'kids', patterns:[/\b(?:es|esta|está|seria|sería)\b.{0,20}\b(?:para|apta para|bien para)\b.{0,12}\b(?:ninos|niños|ninas|niñas|peques|crios|críos)\b/, /\b(?:puede verla|pueden verla)\b.{0,12}\b(?:un nino|un niño|una nina|una niña|ninos|niños)\b/] },
  { kind:'postcredits', patterns:[/\b(?:postcreditos|postcréditos|post creditos|post créditos|postcredits|post-credits|midcredits|mid-credits)\b/, /\b(?:escena|algo)\b.{0,20}\b(?:despues|después|durante|al final)\b.{0,12}\bcreditos\b/, /\b(?:me quedo|me tengo que quedar|tengo que quedarme|hay que quedarse|hay que esperar|me espero)\b.{0,28}\bcreditos\b/] },
  { kind:'is_sequel', patterns:[/\b(?:es secuela|es continuacion|es continuación|continua a|continúa a|que va antes|qué va antes|hay que ver otra antes|tengo que ver otra antes)\b/] },
  { kind:'has_sequel', patterns:[/\b(?:tiene secuela|tendra secuela|tendrá secuela|hay continuacion|hay continuación|tiene continuacion|tiene continuación|habra otra|habrá otra)\b/] },
  { kind:'saga', patterns:[/\b(?:saga|franquicia|universo|coleccion|colección|serie de peliculas|serie de películas)\b/] },
  { kind:'genre', patterns:[/\b(?:genero|género|que tipo de peli|qué tipo de peli|de que genero|de qué género)\b/] },
  { kind:'country', patterns:[/\b(?:de que pais|de qué país|pais de origen|país de origen|de donde es la peli|de dónde es la peli)\b/] },
  { kind:'year', patterns:[/\b(?:de que ano|de qué año|que ano es|qué año es|ano de la pelicula|año de la película)\b/] },
  { kind:'rating', patterns:[/\b(?:que nota tiene|qué nota tiene|puntuacion|puntuación|valoracion|valoración|nota en tmdb)\b/] }
];

const STRIP_PATTERNS = [
  /\b(?:quien|quién|kien)\s+(?:la\s+|lo\s+)?(?:dirige|sale|actua|actúa|aparece)\b/gi,
  /\b(?:director|directora|direccion|dirección|actores|actor|actrices|actriz|reparto|cast)\s*(?:de|es)?\b/gi,
  /\b(?:cuanto|cuánto|q|que|qué)\s+dura\b/gi,
  /\b(?:duracion|duración)\s*(?:de)?\b/gi,
  /\b(?:de que va|de qué va|sobre que va|sobre qué va|de que trata|de qué trata|sinopsis|trama)\s*(?:de)?\b/gi,
  /\b(?:clasificacion|clasificación|edad recomendada|para que edad|para qué edad|que edad|qué edad)\s*(?:de)?\b/gi,
  /\b(?:es|esta|está|seria|sería)\s+(?:para|apta para|bien para)\s+(?:ninos|niños|ninas|niñas|peques|crios|críos)\b/gi,
  /\b(?:postcreditos|postcréditos|post creditos|post créditos|postcredits|post-credits|midcredits|mid-credits)\b/gi,
  /\b(?:tiene|hay)\s+(?:escena|algo)\s+(?:despues|después|durante|al final)\s+(?:de los\s+)?creditos\b/gi,
  /\b(?:es secuela|es continuacion|es continuación|continua a|continúa a|que va antes|qué va antes|hay que ver otra antes|tengo que ver otra antes)\b/gi,
  /\b(?:tiene secuela|tendra secuela|tendrá secuela|hay continuacion|hay continuación|tiene continuacion|tiene continuación|habra otra|habrá otra)\b/gi,
  /\b(?:saga|franquicia|universo|coleccion|colección|serie de peliculas|serie de películas)\s*(?:de|es)?\b/gi,
  /\b(?:genero|género|de que genero|de qué género|que tipo de peli|qué tipo de peli)\s*(?:de|es)?\b/gi,
  /\b(?:de que pais|de qué país|pais de origen|país de origen|de donde es la peli|de dónde es la peli)\s*(?:de)?\b/gi,
  /\b(?:de que ano|de qué año|que ano es|qué año es|ano de la pelicula|año de la película)\s*(?:de)?\b/gi,
  /\b(?:que nota tiene|qué nota tiene|puntuacion|puntuación|valoracion|valoración|nota en tmdb)\s*(?:de)?\b/gi,
  /\b(?:sin spoilers?|sin spoiler|no me cuentes nada|sin decirme que pasa|sin decirme qué pasa)\b/gi
];

const PRONOUN_ONLY = /^(?:y\s+)?(?:esa|ese|esta|este|la|el|esa peli|esa pelicula|esa película|la peli|la pelicula|la película|la misma|esa misma|esta misma|de esa|de esta)?$/i;

export function detectMovieKnowledgeQuestions(rawText='') {
  const t=normalizeCasualQuery(rawText);
  if(!t) return [];
  const found=[];
  for(const rule of KNOWLEDGE_RULES) {
    if(rule.patterns.some(pattern=>pattern.test(t))) found.push(rule.kind);
  }
  return [...new Set(found)];
}

export function isMovieKnowledgeQuestion(rawText='') {
  return detectMovieKnowledgeQuestions(rawText).length>0;
}

export function extractMovieKnowledgeTitle(rawText='', { fallback='' }={}) {
  let value=String(rawText||'').trim();
  if(!value) return String(fallback||'').trim();
  for(const pattern of STRIP_PATTERNS) value=value.replace(pattern,' ');
  value=value
    .replace(/[¿?¡!]+/g,' ')
    .replace(/\b(?:y|entonces|oye|bro|porfa|por favor|xfa|pls|please)\b/gi,' ')
    .replace(/\b(?:la|el|esa|ese|esta|este)\s+(?:peli|pelicula|película|movie|film)\b/gi,' ')
    .replace(/\b(?:peli|pelicula|película|movie|film)\s+(?:de)?\b/gi,' ')
    .replace(/^\s*(?:(?:que|qué|es|tiene|hay|sobre|de)\s+)+/i,' ')
    .replace(/\s+(?:que|qué|es|tiene|hay)\s*$/i,' ')
    .replace(/\s+/g,' ')
    .trim()
    .replace(/^[,.:;\-–—\s]+|[,.:;\-–—\s]+$/g,'');

  if(!value || PRONOUN_ONLY.test(value) || /^(?:y|esa|ese|esta|este|la|el|tiene|hay|es|que|qué|de|sobre)$/i.test(value)) return String(fallback||'').trim();
  return value;
}

export function knowledgeQuestionLabel(kind) {
  return ({
    director:'director', cast:'reparto', duration:'duración', synopsis:'sinopsis', age:'clasificación por edad', kids:'edad',
    postcredits:'postcréditos', is_sequel:'secuela', has_sequel:'continuación', saga:'saga', genre:'género', country:'país', year:'año', rating:'valoración'
  })[kind] || kind;
}
