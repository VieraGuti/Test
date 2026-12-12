import { normalizeText } from './utils.js';
import { parsePeopleQuote, parseWhatsAppDateQuery, parseWhatsAppTimeQuery } from './whatsapp-intelligence.js';

const ISSUE_LABELS = {
  purchase_issue: 'COMPRA / COBRO',
  refund: 'DEVOLUCIÓN / ANULACIÓN',
  lost_property: 'OBJETO PERDIDO',
  complaint: 'RECLAMACIÓN',
  accessibility: 'ACCESIBILIDAD',
  payment_methods: 'MÉTODOS DE PAGO',
  outside_food: 'NORMA / COMIDA EXTERNA',
  groups: 'GRUPO / RESERVA',
  human: 'ATENCIÓN PERSONAL'
};

export function analyzeCustomerTone(rawText='') {
  const t = normalizeText(rawText);
  const urgent = /\b(?:urgente|urgencia|ahora mismo|ya mismo|empieza en|empieza ya|en 5 min|en 10 min|en 15 min|no puedo entrar|me han cobrado|me cobraron|doble cobro|pago duplicado)\b/.test(t);
  const upset = /\b(?:enfadad|cabread|fatal|vergonz|estafa|mierda|joder|pesimo|pésimo|horrible|mal servicio|reclamacion|reclamación)\b/.test(t);
  const positive = /\b(?:gracias|genial|perfecto|estupendo|bien|guay)\b/.test(t) && !upset;
  return {
    sentiment: upset ? 'upset' : positive ? 'positive' : 'neutral',
    urgency: urgent ? 'high' : upset ? 'medium' : 'normal'
  };
}

export function extractCaseFacts(rawText='') {
  const text = String(rawText || '');
  const normalized = normalizeText(text);
  const email = text.match(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/i)?.[0] || null;
  const amountMatch = text.match(/(?:€\s*(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*€)/i);
  const amount = amountMatch ? Number(String(amountMatch[1] || amountMatch[2]).replace(',', '.')) : null;
  const orderRef = text.match(/\b(?:pedido|reserva|ticket|localizador|ref(?:erencia)?)\s*[:#-]?\s*([A-Z0-9-]{4,})\b/i)?.[1] || null;
  const people = parsePeopleQuote(text);
  const date = parseWhatsAppDateQuery(text);
  const time = parseWhatsAppTimeQuery(text);
  const explicitProblem = normalized.replace(/\s+/g, ' ').trim().slice(0, 300);
  return {
    email, amount, orderRef,
    adults: people.adults,
    children: people.children,
    ages: people.ages || [],
    dateKeys: date.dateKeys || [],
    dateLabel: date.label || '',
    requestedMinutes: time.minutes,
    timeMode: time.mode,
    explicitProblem
  };
}

export function buildTurnDecision({ rawText='', intent='unknown', movie=null, ctx={}, dateQuery=null, timeQuery=null }={}) {
  const tone = analyzeCustomerTone(rawText);
  let confidence = 0.42;
  const reasons = [];
  if (intent && intent !== 'unknown') { confidence += 0.24; reasons.push('intent'); }
  if (movie) { confidence += 0.18; reasons.push('movie'); }
  if (dateQuery?.explicit) { confidence += 0.08; reasons.push('date'); }
  if (timeQuery?.minutes != null) { confidence += 0.06; reasons.push('time'); }
  if (!movie && ctx?.lastMovieKey && /^(?:y\b|esa\b|la misma\b|la de antes\b)/i.test(String(rawText).trim())) {
    confidence += 0.06; reasons.push('context-ref');
  }
  if (intent === 'unknown') confidence -= 0.12;
  confidence = Math.max(0.05, Math.min(0.99, Number(confidence.toFixed(2))));

  let nextAction = 'answer';
  if (['purchase_issue','refund','lost_property','complaint','human'].includes(intent)) nextAction = 'handoff';
  else if (intent === 'showtimes' && !movie) nextAction = 'show_movies';
  else if (movie && timeQuery?.minutes != null) nextAction = 'resolve_session';
  else if (movie) nextAction = 'movie_details';
  else if (confidence < 0.35) nextAction = 'clarify';

  return { confidence, reasons, nextAction, ...tone };
}

export function mergeStructuredMemory(previous={}, turn={}) {
  const prev = previous && typeof previous === 'object' ? previous : {};
  const party = turn.party || prev.party || null;
  const facts = { ...(prev.caseFacts || {}), ...(turn.caseFacts || {}) };
  for (const key of Object.keys(facts)) {
    if (facts[key] == null || facts[key] === '' || (Array.isArray(facts[key]) && !facts[key].length)) delete facts[key];
  }
  return {
    version: 2,
    turnCount: Number(prev.turnCount || 0) + 1,
    goal: turn.goal || prev.goal || null,
    lastIntent: turn.intent || prev.lastIntent || 'unknown',
    movieKey: turn.movieKey || prev.movieKey || null,
    movieTitle: turn.movieTitle || prev.movieTitle || null,
    dateKeys: turn.dateKeys?.length ? turn.dateKeys : (prev.dateKeys || []),
    dateLabel: turn.dateLabel || prev.dateLabel || '',
    requestedMinutes: turn.requestedMinutes ?? prev.requestedMinutes ?? null,
    timeMode: turn.timeMode || prev.timeMode || null,
    party,
    sentiment: turn.sentiment || prev.sentiment || 'neutral',
    urgency: turn.urgency || prev.urgency || 'normal',
    confidence: turn.confidence ?? prev.confidence ?? null,
    nextAction: turn.nextAction || prev.nextAction || null,
    unknownStreak: turn.intent === 'unknown' ? Number(prev.unknownStreak || 0) + 1 : 0,
    caseFacts: facts,
    updatedAt: new Date().toISOString()
  };
}

export function handoffCategory(intent='human') {
  return ISSUE_LABELS[intent] || 'ATENCIÓN PERSONAL';
}

export function buildHandoffCase({ rawText='', intent='human', name='', phone='', ctx={}, movie=null, confidence=null }={}) {
  const facts = { ...(ctx?.memory?.caseFacts || {}), ...extractCaseFacts(rawText) };
  const tone = analyzeCustomerTone(rawText);
  const priority = tone.urgency === 'high' || intent === 'purchase_issue' ? 'high' : tone.sentiment === 'upset' || intent === 'complaint' ? 'medium' : 'normal';
  const category = handoffCategory(intent);
  const minute = facts.requestedMinutes ?? ctx.requestedMinutes ?? ctx.memory?.requestedMinutes ?? null;
  const hhmm = minute == null ? null : `${String(Math.floor(minute / 60)).padStart(2,'0')}:${String(minute % 60).padStart(2,'0')}`;
  const movieTitle = movie?.title || ctx?.memory?.movieTitle || null;
  return {
    category,
    priority,
    sentiment: tone.sentiment,
    urgency: tone.urgency,
    confidence,
    name: name || 'Cliente',
    phone,
    movieTitle,
    dateLabel: facts.dateLabel || ctx.dateLabel || ctx.memory?.dateLabel || null,
    requestedTime: hhmm,
    email: facts.email || null,
    amount: Number.isFinite(facts.amount) ? facts.amount : null,
    orderRef: facts.orderRef || null,
    summary: String(rawText || '').replace(/\s+/g,' ').trim().slice(0, 500),
    facts
  };
}

export function goalFromIntent(intent='unknown') {
  if (['showtimes','live','premieres','recommendation','trailer'].includes(intent)) return 'choose_movie';
  if (['prices','combos','visit_plan','birthdays'].includes(intent)) return 'plan_visit';
  if (['purchase_issue','refund'].includes(intent)) return 'resolve_purchase';
  if (['lost_property','complaint','human','accessibility','payment_methods','outside_food','groups'].includes(intent)) return 'staff_help';
  return null;
}

export function gapClusterSignature(rawText='', kind='unknown') {
  const t = normalizeText(rawText)
    .replace(/\b\d{1,2}[:.]\d{2}\b/g, '<hora>')
    .replace(/\b\d+(?:[.,]\d+)?\s*€?/g, '<num>')
    .replace(/[^a-z0-9ñ<> ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = t.split(' ').filter(w => w.length > 2 && !['para','pero','como','esta','este','esto','tengo','quiero','puedo','puede'].includes(w));
  return `${kind}:${words.slice(0, 8).sort().join('|')}`.slice(0, 180);
}
